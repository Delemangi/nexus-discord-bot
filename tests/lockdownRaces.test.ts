import {
  ChannelType,
  type Client,
  Collection,
  type Guild,
  type NonThreadGuildBasedChannel,
  OverwriteType,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { MAX_PARALLEL_ENDS } from '@/constants/lockdown.js';
import { db } from '@/db/index.js';
import {
  lockdownOverwrites,
  type LockdownSession,
  lockdownSessions,
} from '@/db/schema.js';
import { LockdownChannelCreateListener } from '@/listeners/lockdownChannelCreate.js';
import {
  endLockdown,
  startLockdownScheduler,
  withLockdownLock,
} from '@/services/lockdown.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const ADMIN = { id: 'admin', username: 'admin' };

const addLockdown = (
  guildId: string,
  { createdAt, endsAt = null }: { createdAt?: Date; endsAt?: Date | null } = {},
): LockdownSession => {
  const session = db
    .insert(lockdownSessions)
    .values({
      endsAt,
      guildId,
      type: 'no-access',
      userId: 'u',
      ...(createdAt !== undefined && { createdAt }),
    })
    .returning()
    .get();

  db.insert(lockdownOverwrites)
    .values({
      allow: '0',
      channelId: 'c',
      deny: '0',
      guildId,
      overwriteId: guildId,
      overwriteType: OverwriteType.Role,
    })
    .run();

  return session;
};

// A server with one channel, whose permissions take `delay` ms to restore.
const createGuild = (id: string, delay = 0) => {
  const channel = {
    id: 'c',
    permissionOverwrites: {
      cache: new Collection(),
      set: async () => sleep(delay),
    },
  };

  return {
    available: true,
    channels: {
      fetch: () => Promise.resolve(new Collection([['c', channel]])),
    },
    id,
    roles: { cache: new Collection(), everyone: { id } },
  } as unknown as Guild;
};

const activeGuildIds = () =>
  db
    .select()
    .from(lockdownSessions)
    .all()
    .map(({ guildId }) => guildId);

beforeEach(() => {
  db.delete(lockdownSessions).run();
});

test('does not end a lockdown that replaced the one that was due', async () => {
  const old = {
    createdAt: new Date(Date.now() - 3_600_000),
    endsAt: new Date(Date.now() - 1_000),
  };
  const slowIds = Array.from(
    { length: MAX_PARALLEL_ENDS },
    (_, index) => `slow${index}`,
  );

  for (const id of slowIds) addLockdown(id, old);

  const replaced = addLockdown('g', old);
  const guild = createGuild('g');
  const guilds = [...slowIds.map((id) => createGuild(id, 100)), guild];

  // The scheduler is busy with the other servers meanwhile.
  const stop = startLockdownScheduler({
    guilds: { cache: new Collection(guilds.map((entry) => [entry.id, entry])) },
    user: ADMIN,
  } as unknown as Client<true>);
  await endLockdown(guild, replaced, ADMIN);
  addLockdown('g');
  await stop();

  assert.deepEqual(activeGuildIds(), ['g']);
});

// Reports a new channel to the bot and tells whether the bot changed it.
const createChannel = async (guild: Guild, id = 'new') => {
  let isChanged = false;
  const channel = {
    client: { users: { fetch: () => Promise.resolve(ADMIN) } },
    guild,
    guildId: guild.id,
    id,
    parentId: null,
    permissionOverwrites: {
      cache: new Collection(),
      set: () => {
        isChanged = true;

        return Promise.resolve();
      },
    },
    type: ChannelType.GuildText,
  } as unknown as NonThreadGuildBasedChannel;
  const listener = Object.create(
    LockdownChannelCreateListener.prototype,
  ) as LockdownChannelCreateListener;

  await listener.run(channel);

  return isChanged;
};

test('does not lock channels created while a lockdown is ending', async () => {
  const guild = createGuild('g', 50);
  const session = addLockdown('g');

  const [, isChanged] = await Promise.all([
    endLockdown(guild, session, ADMIN),
    createChannel(guild),
  ]);

  assert.equal(isChanged, false);
  assert.deepEqual(activeGuildIds(), []);
});

test('locks new channels once, and only until the lockdown is over', async () => {
  const guild = createGuild('g');
  addLockdown('g', { endsAt: new Date(Date.now() + 60_000) });

  assert.equal(await createChannel(guild), true);
  // Already locked when the lockdown started.
  assert.equal(await createChannel(guild, 'c'), false);

  db.delete(lockdownSessions).run();
  addLockdown('g', { endsAt: new Date(Date.now() - 1_000) });

  assert.equal(await createChannel(guild), false);
});

test('runs changes of one server in order, also after a failure', async () => {
  const order: string[] = [];
  const failing = withLockdownLock('g', async () => {
    await sleep(20);
    order.push('first');
    throw new Error('failed');
  });
  const next = withLockdownLock('g', () => {
    order.push('second');

    return Promise.resolve();
  });
  const other = withLockdownLock('other', () => {
    order.push('other server');

    return Promise.resolve();
  });

  await assert.rejects(failing);
  await Promise.all([next, other]);

  assert.deepEqual(order, ['other server', 'first', 'second']);
});
