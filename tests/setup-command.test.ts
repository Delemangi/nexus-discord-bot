import {
  ChannelType,
  PermissionsBitField,
  type PermissionsString,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { SetupCommand } from '@/commands/setup.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { db } from '@/db/index.js';
import { guildConfig } from '@/db/schema.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const EVERYONE = { id: 'g' };

// Runs /setup in a server where the bot has these permissions everywhere.
const runSetup = async (names: PermissionsString[], channelIds: string[]) => {
  const permissions = new PermissionsBitField(names);
  const me = { permissions };
  const guild = {
    channels: { cache: new Map<string, object>() },
    emojis: { cache: new Map() },
    id: 'g',
    members: { me },
    roles: {
      cache: new Map([['staff', { mentionable: true }]]),
      everyone: EVERYONE,
    },
  };

  for (const id of channelIds) {
    guild.channels.cache.set(id, {
      guild,
      id,
      parent: null,
      permissionOverwrites: { cache: [] },
      permissionsFor: (who: unknown) =>
        who === EVERYONE ? new PermissionsBitField() : permissions,
      type: ChannelType.GuildVoice,
    });
  }

  const run: unknown = Reflect.get(SetupCommand.prototype, 'chatInputRun');
  assert.ok(typeof run === 'function');
  const replies: string[] = [];
  await Reflect.apply(run, {}, [
    {
      guild,
      reply: ({ content }: { content: string }) => {
        replies.push(content);
      },
    },
  ]);

  return replies.join('\n');
};

const count = (text: string, part: string) => text.split(part).length - 1;

beforeEach(() => {
  db.delete(guildConfig).run();
});

test('says how to set up what is off', async () => {
  const reply = await runSetup(['Administrator'], []);

  for (const command of [
    'starboard',
    'modlog',
    'message-log',
    'temporary-voice',
    'tickets',
  ]) {
    assert.ok(reply.includes(`\`/config ${command} channel\``));
  }
  assert.equal(count(reply, '❌'), 5);
  assert.equal(count(reply, '✅'), 1);
});

test('confirms what works, and finds deleted channels', async () => {
  const channels = {
    messageLogChannelId: 'staff-log',
    modlogChannelId: 'log',
    starboardChannelId: 'stars',
    ticketChannelId: 'help',
    ticketRoleId: 'staff',
    voiceHubChannelId: 'hub',
  };
  db.insert(guildConfig)
    .values({ guildId: 'g', ...channels })
    .run();

  const working = await runSetup(
    ['Administrator'],
    ['log', 'stars', 'hub', 'help', 'staff-log'],
  );
  assert.equal(count(working, '✅'), 6);

  const deleted = await runSetup(['Administrator'], []);
  assert.equal(count(deleted, 'was deleted'), 5);
});

test('lists missing permissions', async () => {
  db.insert(guildConfig)
    .values({
      guildId: 'g',
      modlogChannelId: 'log',
      starboardChannelId: 'stars',
      voiceHubChannelId: 'hub',
    })
    .run();

  const reply = await runSetup(['ViewChannel'], ['log', 'stars', 'hub']);

  for (const part of [
    'SendMessages',
    'AttachFiles',
    'EmbedLinks',
    'MoveMembers',
    'View Audit Log',
    '`/lockdown` (Administrator)',
    '`/purge` (ManageMessages, ReadMessageHistory)',
    '`/timeout` (ModerateMembers)',
  ]) {
    assert.ok(reply.includes(part), part);
  }
  assert.ok(!reply.includes('✅'));
  assert.ok(reply.length <= MAX_MESSAGE_LENGTH);
});

test('says what still works without Embed Links', async () => {
  db.insert(guildConfig)
    .values({ guildId: 'g', starboardChannelId: 'stars' })
    .run();

  const reply = await runSetup(
    ['ViewChannel', 'SendMessages', 'AttachFiles', 'ReadMessageHistory'],
    ['stars'],
  );

  assert.ok(reply.includes('except ones of bots with embeds'));
  assert.ok(!reply.includes('cannot post starred messages'));
});

test('finds a deleted starboard emoji', async () => {
  db.insert(guildConfig)
    .values({
      guildId: 'g',
      starboardChannelId: 'stars',
      starboardEmoji: '<:gold:123456789012345678>',
    })
    .run();

  const reply = await runSetup(['Administrator'], ['stars']);

  assert.ok(reply.includes('emoji was deleted'));
});
