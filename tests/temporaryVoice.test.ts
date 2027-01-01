import {
  ChannelType,
  Client,
  DiscordAPIError,
  Events,
  type Guild,
  HTTPError,
  OverwriteType,
  PermissionsBitField,
  type PermissionsString,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { db } from '@/db/index.js';
import {
  guildConfig,
  lockdownSessions,
  temporaryVoiceChannels,
} from '@/db/schema.js';
import { TemporaryVoiceListener } from '@/listeners/temporaryVoice.js';
import { startTemporaryVoiceCleanup } from '@/services/temporaryVoice.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

// A server whose voice channels and the people in them change like in Discord.
const makeGuild = ({
  allow = ['Connect'],
  deny = ['ViewChannel'],
}: { allow?: PermissionsString[]; deny?: PermissionsString[] } = {}) => {
  const channels = new Map<string, object>();
  const people = new Map<string, { channelId: string }>();
  const created: Array<{ name: string; permissionOverwrites: object[] }> = [];
  const run: unknown = Reflect.get(TemporaryVoiceListener.prototype, 'run');
  const options: {
    deleteError?: Error;
    memberPermissions: PermissionsString[];
    moveError?: Error;
    onClone: () => Promise<void> | void;
    onMoved: (id: string, channelId: string) => void;
  } = {
    memberPermissions: ['Connect', 'ViewChannel'],
    onClone: () => undefined,
    onMoved: () => undefined,
  };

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
        if (options.moveError) throw options.moveError;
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
          'MoveMembers',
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
      await options.onClone();
      created.push(values);
      const id = `new${created.length}`;
      channels.set(id, {
        id,
        permissionsFor: () =>
          new PermissionsBitField(options.memberPermissions),
        type: ChannelType.GuildVoice,
      });

      return { id };
    },
    guild,
    id: 'hub',
    parent: null,
    permissionOverwrites: {
      cache: [
        {
          allow: new PermissionsBitField(allow),
          deny: new PermissionsBitField(deny),
          id: 'g',
          type: OverwriteType.Role,
        },
      ],
    },
    permissionsFor: () => new PermissionsBitField(PermissionsBitField.All),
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
        id,
        member: { displayName: id, guild, id, user: { bot: id === 'bot' } },
      },
    ]);
    // For the bot to hear about moves it made.
    await sleep(20);
  };
  options.onMoved = (id, channelId) => {
    void move(id, channelId);
  };

  const client = new Client({ intents: [] });
  client.guilds.cache.set('g', guild as unknown as Guild);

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
  db.delete(lockdownSessions).run();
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

test('copies the permissions, and lets the owner manage it', async () => {
  const { created, move } = makeGuild();

  await move('ana', 'hub');

  assert.deepEqual(created[0]?.permissionOverwrites, [
    {
      allow: ['Connect'],
      deny: ['ViewChannel'],
      id: 'g',
      type: OverwriteType.Role,
    },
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
  const { channels, created, move, options, people } = makeGuild();
  options.moveError = new DiscordAPIError(
    { code: 40_032, message: 'Target user is not connected to voice.' },
    40_032,
    400,
    'PATCH',
    '',
    {},
  );

  await move('ana', 'hub');
  assert.ok(!channels.has('new1'));

  Reflect.deleteProperty(options, 'moveError');
  options.onClone = () => {
    people.delete('ben');
  };
  await move('ben', 'hub');
  assert.equal(created.length, 2);
  assert.ok(!channels.has('new2'));
  assert.deepEqual(tracked(), []);
});

test('keeps a channel when it is unclear whether its owner was moved', async () => {
  const { channels, move, options } = makeGuild();
  options.moveError = new HTTPError(504, '', 'PATCH', '', {});

  await move('ana', 'hub');
  assert.ok(channels.has('new1'));

  await move('ana', 'new1');
  await move('ana', null);
  assert.ok(!channels.has('new1'));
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

test('keeps trying to delete a channel', async () => {
  const { channels, client, options } = makeGuild();
  channels.set('empty', { manageable: false });
  track('empty');

  // Without the permission, and while Discord is down.
  await cleanUpOnce(client);
  assert.ok(channels.has('empty'));
  channels.set('empty', { manageable: true });
  options.deleteError = new HTTPError(503, '', 'DELETE', '', {});
  await cleanUpOnce(client);
  assert.deepEqual(tracked(), ['empty']);

  Reflect.deleteProperty(options, 'deleteError');
  await cleanUpOnce(client);
  assert.deepEqual(tracked(), []);
  assert.ok(!channels.has('empty'));
});

test('keeps the channel of an owner who rejoins the hub alone', async () => {
  const { created, move, people } = makeGuild();

  await move('ana', 'hub');
  await move('ana', 'hub');

  assert.equal(people.get('ana')?.channelId, 'new1');
  assert.equal(created.length, 1);
});

test('keeps a channel whose owner is on their way back', async () => {
  const { channels, move, people } = makeGuild();

  await move('ana', 'hub');
  await move('ben', 'new1');
  await Promise.all([move('ana', 'hub'), move('ben', null)]);

  assert.ok(channels.has('new1'));
  assert.equal(people.get('ana')?.channelId, 'new1');

  await move('ana', null);
  assert.ok(!channels.has('new1'));
});

test('keeps a channel that others visit before its owner is back', async () => {
  const { channels, move, options } = makeGuild();

  await move('ana', 'hub');
  // The bot does not hear yet that Ana was moved.
  options.onMoved = () => undefined;
  await move('ana', 'hub');
  await move('ben', 'new1');
  await move('ben', null);
  assert.ok(channels.has('new1'));

  await move('ana', 'new1');
  await move('ana', null);
  assert.ok(!channels.has('new1'));
});

test('makes no channel that would differ from the hub', async () => {
  // The bot is no admin, so it cannot set Manage Permissions.
  for (const permissions of [
    { deny: ['Speak'] },
    { allow: ['Speak'] },
    { deny: ['ManageRoles'] },
  ] satisfies Array<Parameters<typeof makeGuild>[0]>) {
    const { created, move } = makeGuild(permissions);

    await move('ana', 'hub');

    assert.equal(created.length, 0);
  }
});

test('does not move an owner into a channel they are locked out of', async () => {
  const { created, move, options, people } = makeGuild();

  await move('ana', 'hub');
  await move('ben', 'new1');
  options.memberPermissions = ['ViewChannel'];
  await move('ana', 'hub');

  assert.equal(people.get('ana')?.channelId, 'hub');
  assert.equal(created.length, 1);
});

test('deletes a channel that could not be saved', async () => {
  const { channels, created, move } = makeGuild();
  // Saving fails, as this ID is taken.
  track('new1');

  await move('ben', 'hub');

  assert.equal(created.length, 1);
  assert.ok(!channels.has('new1'));
});

test('saves a channel that is being made before shutting down', async () => {
  const { client, move, options } = makeGuild();
  const stop = startTemporaryVoiceCleanup(client);
  options.onClone = async () => {
    await sleep(20);
  };

  client.on(Events.VoiceStateUpdate, () => undefined);

  const join = move('ana', 'hub');
  await stop();

  assert.deepEqual(tracked(), ['new1']);
  // Later joins are not heard of.
  assert.equal(client.listenerCount(Events.VoiceStateUpdate), 0);
  await join;
});

test('makes no channels during a lockdown', async () => {
  const { created, move } = makeGuild();
  db.insert(lockdownSessions)
    .values({ guildId: 'g', type: 'read-only', userId: 'admin' })
    .run();

  await move('ana', 'hub');

  assert.equal(created.length, 0);
});
