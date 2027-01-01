import {
  Client,
  DiscordAPIError,
  type Guild,
  HTTPError,
  OverwriteType,
} from 'discord.js';
import { getTableColumns, is } from 'drizzle-orm';
import { SQLiteTable } from 'drizzle-orm/sqlite-core';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { db } from '@/db/index.js';
import * as schema from '@/db/schema.js';
import { GuildJoinListener } from '@/listeners/guildJoin.js';
import { startGuildDataCleanup } from '@/services/guildData.js';
import { deleteUserData, exportUserData } from '@/services/userData.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const DAY = 24 * 60 * 60 * 1_000;

// Every table that has data of servers, also ones added later.
const guildTables = Object.values(schema).filter(
  (table) => is(table, SQLiteTable) && 'guildId' in getTableColumns(table),
) as Array<typeof schema.guildConfig>;

const guildsWithData = () =>
  guildTables.map((table) =>
    db
      .select({ guildId: table.guildId })
      .from(table)
      .all()
      .map(({ guildId }) => guildId),
  );

const addData = (guildId: string, userId = 'ana') => {
  const common = { channelId: `c-${guildId}-${userId}`, guildId, userId };
  const reminder = { ...common, message: 'hello', remindAt: new Date() };

  db.insert(schema.reminders).values(reminder).run();
  db.insert(schema.deliveredReminders).values(reminder).run();
  db.insert(schema.guildConfig).values({ guildId }).run();
  db.insert(schema.lockdownSessions)
    .values({ guildId, type: 'read-only', userId })
    .run();
  db.insert(schema.lockdownOverwrites)
    .values({
      allow: '0',
      channelId: 'c',
      deny: '0',
      guildId,
      overwriteId: 'o',
      overwriteType: OverwriteType.Role,
    })
    .run();
  db.insert(schema.moderationActions)
    .values([
      { guildId, moderatorId: 'mod', reason: 'spam', type: 'warning', userId },
      { guildId, moderatorId: 'mod', reason: 'secret', type: 'ban', userId },
    ])
    .run();
  db.insert(schema.starboardIgnoredChannels).values(common).run();
  db.insert(schema.starboardMessages)
    .values({
      authorId: userId,
      guildId,
      originalChannelId: 'c',
      originalMessageId: 'm',
      starboardMessageId: 's',
    })
    .run();
  db.insert(schema.temporaryVoiceChannels)
    .values({ ...common, ownerId: userId })
    .run();
  db.insert(schema.tickets)
    .values({ guildId, threadId: `t-${guildId}-${userId}`, userId })
    .run();
};

const notInGuild = () =>
  Promise.reject(
    new DiscordAPIError(
      { code: 10_004, message: 'Unknown Guild' },
      10_004,
      404,
      'GET',
      '',
      {},
    ),
  );

const cleanUpOnce = async (
  guildIds: string[],
  askDiscord: () => Promise<unknown> = notInGuild,
) => {
  const client = new Client({ intents: [] });
  for (const id of guildIds) {
    client.guilds.cache.set(id, { id } as unknown as Guild);
  }
  Reflect.set(client.guilds, 'fetch', askDiscord);
  await startGuildDataCleanup(client)();
  await client.destroy();
};

const departed = () => db.select().from(schema.departedGuilds).all();

beforeEach(() => {
  db.delete(schema.userSettings).run();
  for (const table of guildTables) db.delete(table).run();
});

test('deletes the data of a server 30 days after leaving it', async () => {
  addData('left');
  addData('joined');

  await cleanUpOnce(['joined']);
  assert.deepEqual(
    departed().map(({ guildId }) => guildId),
    ['left'],
  );
  // If this fails for a new table, add it to `addData`, so that the check below
  // covers it.
  for (const guildIds of guildsWithData()) {
    assert.ok(guildIds.includes('left'));
  }

  // It is not noticed again each time.
  const noticedAt = new Date(Date.now() - 31 * DAY);
  db.update(schema.departedGuilds).set({ noticedAt }).run();
  await cleanUpOnce(['joined']);

  assert.deepEqual(departed(), []);
  for (const guildIds of guildsWithData()) {
    assert.ok(!guildIds.includes('left'));
  }
  assert.equal(db.select().from(schema.lockdownOverwrites).all().length, 1);
  assert.equal(db.select().from(schema.moderationActions).all().length, 2);
});

test('keeps the data of a server that the bot is added back to', async () => {
  addData('back');
  db.insert(schema.departedGuilds)
    .values({ guildId: 'back', noticedAt: new Date(0) })
    .run();

  await cleanUpOnce(['back']);

  assert.deepEqual(departed(), []);
  assert.equal(db.select().from(schema.reminders).all().length, 1);
});

test('starts the 30 days again as soon as the bot is added back', () => {
  db.insert(schema.departedGuilds).values({ guildId: 'back' }).run();
  const run: unknown = Reflect.get(GuildJoinListener.prototype, 'run');
  assert.ok(typeof run === 'function');

  Reflect.apply(run, {}, [{ id: 'back' }]);

  assert.deepEqual(departed(), []);
});

test('deletes nothing unless Discord confirms that the bot left', async () => {
  addData('left');
  db.insert(schema.departedGuilds)
    .values({ guildId: 'left', noticedAt: new Date(0) })
    .run();

  // Discord is down.
  await cleanUpOnce([], () =>
    Promise.reject(new HTTPError(503, '', 'GET', '', {})),
  );
  assert.equal(departed().length, 1);

  // It is added back while Discord answers.
  await cleanUpOnce([], () => {
    db.delete(schema.departedGuilds).run();
    return notInGuild();
  });
  assert.equal(departed().length, 0);

  // The bot is in it after all.
  db.insert(schema.departedGuilds)
    .values({ guildId: 'left', noticedAt: new Date(0) })
    .run();
  await cleanUpOnce([], () => Promise.resolve({}));
  assert.equal(departed().length, 0);

  assert.equal(db.select().from(schema.reminders).all().length, 1);
});

test('keeps reminders from DMs', async () => {
  db.insert(schema.reminders)
    .values({
      channelId: 'dm',
      message: 'hello',
      remindAt: new Date(),
      userId: 'ana',
    })
    .run();

  await cleanUpOnce([]);

  assert.deepEqual(departed(), []);
  assert.equal(db.select().from(schema.reminders).all().length, 1);
});

test('exports only what someone may know about themselves', () => {
  addData('g1');
  addData('g2', 'ben');
  db.insert(schema.userSettings)
    .values({ timezone: 'Europe/Skopje', userId: 'ana' })
    .run();

  // Ana also moderated someone.
  db.insert(schema.moderationActions)
    .values({
      guildId: 'g1',
      moderatorId: 'ana',
      reason: 'secret',
      type: 'kick',
      userId: 'ben',
    })
    .run();

  db.insert(schema.lockdownOverwrites)
    .values(
      ['ana', 'ben'].map((overwriteId) => ({
        allow: '1',
        channelId: 'c',
        deny: '0',
        guildId: 'g1',
        overwriteId,
        overwriteType: OverwriteType.Member,
      })),
    )
    .run();

  const data = exportUserData('ana');
  const text = JSON.stringify(data);

  assert.equal(data.reminders.length, 1);
  assert.equal(data.deliveredReminders.length, 1);
  assert.equal(data.settings.length, 1);
  assert.equal(data.starboardPosts.length, 1);
  assert.equal(data.moderationActions.length, 2);
  assert.equal(data.moderationActionsTaken.length, 1);
  assert.equal(data.lockdowns.length, 1);
  assert.equal(data.lockdownPermissions.length, 1);
  assert.equal(data.temporaryVoiceChannels.length, 1);
  assert.equal(data.tickets.length, 1);
  assert.ok(text.includes('spam'));
  for (const hidden of ['secret', 'mod"', 'g2', 'ben']) {
    assert.ok(!text.includes(hidden));
  }
});

test("deletes someone's own data, but not that of servers or others", () => {
  addData('g1');
  addData('g2', 'ben');
  db.insert(schema.userSettings)
    .values([
      { timezone: 'UTC', userId: 'ana' },
      { timezone: 'UTC', userId: 'ben' },
    ])
    .run();

  deleteUserData('ana');

  for (const table of [
    schema.reminders,
    schema.deliveredReminders,
    schema.userSettings,
  ]) {
    assert.deepEqual(
      db
        .select({ userId: table.userId })
        .from(table)
        .all()
        .map(({ userId }) => userId),
      ['ben'],
    );
  }
  assert.equal(db.select().from(schema.moderationActions).all().length, 4);
});
