import {
  ChannelType,
  type Client,
  HTTPError,
  OverwriteType,
  PermissionsBitField,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { db } from '@/db/index.js';
import { guildConfig, temporaryVoiceChannels } from '@/db/schema.js';
import { TemporaryVoiceListener } from '@/listeners/temporaryVoice.js';
import { startTemporaryVoiceCleanup } from '@/services/temporaryVoice.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

// A server whose voice channels and the people in them change like in Discord.
const makeGuild = () => {
  const channels = new Map<string, object>();
  const people = new Map<string, { channelId: string }>();
  const created: Array<{ name: string; permissionOverwrites: object[] }> = [];
  const run: unknown = Reflect.get(TemporaryVoiceListener.prototype, 'run');
  const options: {
    canMove: boolean;
    deleteError?: Error;
    onMoved: (id: string, channelId: string) => void;
  } = { canMove: true, onMoved: () => undefined };

  const guild = {
    available: true,
    channels: {
      cache: channels,
      delete: async (id: string) => {
        await sleep(0);
        if (options.deleteError) throw options.deleteError;
        channels.delete(id);
      },
    },
    id: 'g',
    members: {
      edit: async (id: string, { channel }: { channel: string }) => {
        await sleep(0);
        if (!options.canMove) throw new Error('not connected');
        // The bot hears about the move after the request is done.
        setTimeout(() => {
          options.onMoved(id, channel);
        }, 5);
      },
      me: {
        permissions: new PermissionsBitField([
          'Connect',
          'ManageChannels',
          'ManageRoles',
          'ViewChannel',
        ]),
      },
    },
    voiceStates: {
      cache: {
        get: (id: string) => people.get(id),
        some: (check: (state: { channelId: string }) => boolean) =>
          people.values().some((state) => check(state)),
      },
    },
  };
  const hub = {
    clone: async (values: (typeof created)[number]) => {
      await sleep(0);
      created.push(values);
      const id = `new${created.length}`;
      channels.set(id, { id, type: ChannelType.GuildVoice });

      return { id };
    },
    guild,
    id: 'hub',
    permissionOverwrites: {
      cache: [
        {
          allow: new PermissionsBitField(['ManageRoles', 'Speak']),
          deny: new PermissionsBitField(['ViewChannel']),
          id: 'g',
          type: OverwriteType.Role,
        },
      ],
    },
    type: ChannelType.GuildVoice,
  };
  channels.set('hub', hub);

  // Someone joins, switches or leaves (null), and the bot hears about it.
  const move = async (id: string, channelId: null | string) => {
    const oldState = { channelId: people.get(id)?.channelId ?? null };

    if (channelId === null) people.delete(id);
    else people.set(id, { channelId });

    assert.ok(typeof run === 'function');
    await Reflect.apply(run, {}, [
      oldState,
      {
        channel: channelId === null ? null : channels.get(channelId),
        channelId,
        guild,
        member: { displayName: id, guild, id, user: { bot: id === 'bot' } },
      },
    ]);
    // For the bot to hear about moves it made.
    await sleep(20);
  };
  options.onMoved = (id, channelId) => {
    void move(id, channelId);
  };

  const client = {
    guilds: { cache: new Map([['g', guild]]) },
  } as unknown as Client;

  return { channels, client, created, guild, move, options, people };
};

const tracked = () =>
  db
    .select()
    .from(temporaryVoiceChannels)
    .all()
    .map(({ channelId }) => channelId);

const cleanUpOnce = async (client: Client) => {
  const stop = startTemporaryVoiceCleanup(client);
  await stop();
};

const track = (channelId: string, createdAt = new Date(0)) => {
  db.insert(temporaryVoiceChannels)
    .values({ channelId, createdAt, guildId: 'g', ownerId: 'ana' })
    .run();
};

beforeEach(() => {
  db.delete(temporaryVoiceChannels).run();
  db.delete(guildConfig).run();
  db.insert(guildConfig)
    .values({ guildId: 'g', voiceHubChannelId: 'hub' })
    .run();
});

test('gives someone their own channel until everyone has left', async () => {
  const { channels, created, move, people } = makeGuild();

  await move('ana', 'hub');
  assert.equal(people.get('ana')?.channelId, 'new1');
  assert.equal(created[0]?.name, "ana's channel");
  assert.deepEqual(tracked(), ['new1']);

  await move('ben', 'new1');
  await move('ana', null);
  assert.ok(channels.has('new1'));

  await move('ben', null);
  assert.ok(!channels.has('new1'));
  assert.deepEqual(tracked(), []);
});

test('copies the permissions it may set, and lets the owner manage it', async () => {
  const { created, move } = makeGuild();

  await move('ana', 'hub');

  assert.deepEqual(created[0]?.permissionOverwrites, [
    { allow: [], deny: ['ViewChannel'], id: 'g', type: OverwriteType.Role },
    {
      allow: ['ManageChannels'],
      deny: [],
      id: 'ana',
      type: OverwriteType.Member,
    },
  ]);
});

test('moves someone back to the channel they already have', async () => {
  const { created, move, people } = makeGuild();

  await move('ana', 'hub');
  await move('ben', 'new1');
  await move('ana', 'hub');

  assert.equal(people.get('ana')?.channelId, 'new1');
  assert.equal(created.length, 1);
});

test('ignores bots and other channels', async () => {
  const { channels, created, move } = makeGuild();
  channels.set('normal', { id: 'normal', type: ChannelType.GuildVoice });

  await move('bot', 'hub');
  await move('ana', 'normal');
  await move('ana', null);

  assert.equal(created.length, 0);
  assert.ok(channels.has('normal'));
});

test('deletes the channel when its owner leaves before being moved', async () => {
  const { channels, move, options } = makeGuild();
  options.canMove = false;

  await move('ana', 'hub');
  assert.ok(!channels.has('new1'));

  options.canMove = true;
  await Promise.all([move('ben', 'hub'), move('ben', null)]);
  assert.ok(!channels.has('new2'));
  assert.deepEqual(tracked(), []);
});

test('cleans up channels that were left while it was offline', async () => {
  const { channels, client, people } = makeGuild();
  for (const id of ['empty', 'used', 'fresh']) channels.set(id, { id });
  people.set('ben', { channelId: 'used' });
  track('empty');
  track('used');
  track('fresh', new Date());
  track('deleted');

  await cleanUpOnce(client);

  assert.deepEqual(channels.keys().toArray(), ['hub', 'used', 'fresh']);
  assert.deepEqual(new Set(tracked()), new Set(['fresh', 'used']));
});

test('tries again when Discord is down, but not when refused', async () => {
  const { channels, client, options } = makeGuild();
  channels.set('empty', {});
  track('empty');

  options.deleteError = new HTTPError(503, '', 'DELETE', '', {});
  await cleanUpOnce(client);
  assert.deepEqual(tracked(), ['empty']);

  options.deleteError = new HTTPError(403, '', 'DELETE', '', {});
  await cleanUpOnce(client);
  assert.deepEqual(tracked(), []);
});
