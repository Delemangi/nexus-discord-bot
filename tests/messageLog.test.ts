import {
  ChannelType,
  Collection,
  type Guild,
  type Message,
  OverwriteType,
  PermissionsBitField,
  type PermissionsString,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setImmediate } from 'node:timers/promises';

import {
  MAX_SINGLE_POSTS,
  MAX_WAITING_MESSAGES,
  MESSAGE_LOG_LIFETIME,
} from '@/constants/messageLog.js';
import { db } from '@/db/index.js';
import { guildConfig } from '@/db/schema.js';
import {
  logBulkDeletion,
  logDeletion,
  logEdit,
  rememberMessage,
  setMessageLogChannel,
} from '@/services/messageLog.js';
import { createMessageMemory } from '@/utils/messageMemory.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const ALL: PermissionsString[] = ['ViewChannel', 'SendMessages', 'AttachFiles'];

const makeRole = (id: string, names: PermissionsString[]) => ({
  id,
  permissions: new PermissionsBitField(names),
});

const EVERYONE = makeRole('everyone', ['ViewChannel']);
const STAFF = makeRole('staff', []);

const allow = (names: PermissionsString[]) => ({
  allow: new PermissionsBitField(names),
  deny: new PermissionsBitField(),
});
const HIDDEN = {
  allow: new PermissionsBitField(),
  deny: new PermissionsBitField(['ViewChannel']),
};

// A server with a log for staff, a channel for everyone, one that not even
// staff can see, and one that is age-restricted.
const makeGuild = () => {
  type Sent = {
    allowedMentions?: object;
    content: string;
    files?: Array<{ attachment: Buffer }>;
  };
  const sent: Sent[] = [];
  const state = { isPublic: false, wait: Promise.resolve() };
  const roles = {
    cache: new Collection([
      ['everyone', EVERYONE],
      ['staff', STAFF],
    ]),
    everyone: EVERYONE,
  };
  const channels = new Map<string, object>();
  const guild = {
    channels: { cache: channels },
    id: 'g',
    members: { me: {} },
    roles,
  } as unknown as Guild;
  const addChannel = (
    id: string,
    overwrites: Array<[string, object]>,
    options: object = {},
  ) => {
    channels.set(id, {
      guild,
      id,
      isThread: () => false,
      nsfw: false,
      permissionOverwrites: { cache: new Collection(overwrites) },
      type: ChannelType.GuildText,
      ...options,
    });
  };

  addChannel('chat', []);
  addChannel('other', []);
  addChannel('owners', [['everyone', HIDDEN]]);
  addChannel('nsfw', [], { nsfw: true });
  addChannel(
    'log',
    [
      ['everyone', HIDDEN],
      ['staff', allow(['ViewChannel'])],
    ],
    {
      permissionsFor: (who: unknown) =>
        new PermissionsBitField(who === EVERYONE && !state.isPublic ? [] : ALL),
      send: async (message: Sent) => {
        sent.push(message);
        await state.wait;
      },
    },
  );

  return { guild, sent, state };
};

const makeMessage = (guild: Guild, id: string, options: object = {}) =>
  ({
    attachments: new Collection(),
    author: { bot: false, id: 'ana', username: 'ana' },
    channel: { isThread: () => false, type: ChannelType.GuildText },
    channelId: 'chat',
    content: 'first',
    createdTimestamp: Date.now(),
    editedTimestamp: Date.now(),
    guild,
    id,
    messageSnapshots: new Collection(),
    partial: false,
    poll: null,
    stickers: new Collection(),
    system: false,
    url: `https://discord.com/channels/g/chat/${id}`,
    ...options,
  }) as unknown as Message;

// Until everything that can be posted now is.
const settle = async () => {
  for (let turn = 0; turn < 50; turn++) await setImmediate();
};

beforeEach(() => {
  setMessageLogChannel('g', null);
  db.delete(guildConfig).run();
  setMessageLogChannel('g', 'log');
});

test('shows what an edited message said, once for each edit', async () => {
  const { guild, sent } = makeGuild();
  rememberMessage(makeMessage(guild, '1'));

  // A link preview.
  logEdit(makeMessage(guild, '1'));
  logEdit(makeMessage(guild, '1', { content: 'a\nb' }));
  logEdit(makeMessage(guild, '1', { content: 'third' }));
  await settle();

  assert.equal(sent.length, 2);
  assert.ok(sent[0]?.content.includes('**Before**\n> first\n'));
  assert.ok(sent[0]?.content.endsWith('**After**\n> a\n> b'));
  assert.ok(sent[1]?.content.includes('**Before**\n> a\n> b'));
  assert.deepEqual(sent[0]?.allowedMentions, { parse: [] });
});

test('shows a deleted message once, with what else was in it', async () => {
  const { guild, sent } = makeGuild();
  const forward = makeMessage(guild, 'x', {
    attachments: new Collection([['f', { name: 'cat.png' }]]),
    content: '[a](https://a.example) [b](https://b.example)',
    stickers: new Collection([['s', { name: 'wave' }]]),
  });
  rememberMessage(
    makeMessage(guild, '2', {
      content: '',
      messageSnapshots: new Collection([['x', forward]]),
    }),
  );

  logDeletion(guild, '2');
  logDeletion(guild, '2');
  logDeletion(guild, 'unknown');
  await settle();

  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.content.includes('> Forwarded:'));
  assert.ok(sent[0]?.content.endsWith('> File: cat.png\n> Sticker: wave'));
  // The link does not hide where it goes.
  assert.ok(!sent[0]?.content.includes(']('));
});

test('puts long messages in a file', async () => {
  const { guild, sent } = makeGuild();
  const content = 'x'.repeat(4_000);
  rememberMessage(makeMessage(guild, '3', { content }));
  logDeletion(guild, '3');
  await settle();

  assert.ok((sent[0]?.content.length ?? 0) < 200);
  assert.ok(sent[0]?.files?.[0]?.attachment.toString().includes(content));
});

test('puts messages that were deleted together in one file', async () => {
  const { guild, sent } = makeGuild();
  const now = Date.now();
  rememberMessage(
    makeMessage(guild, '5', { content: 'later', createdTimestamp: now }),
  );
  rememberMessage(makeMessage(guild, '4', { createdTimestamp: now - 1_000 }));
  logBulkDeletion(guild, 'chat', ['5', '4', 'unknown']);
  await settle();
  const text = sent[0]?.files?.[0]?.attachment.toString() ?? '';

  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.content.includes('3 messages'));
  assert.ok(sent[0]?.content.includes('what 1 of them'));
  assert.ok(text.includes('first'));
  assert.ok(text.indexOf('first') < text.indexOf('later'));
});

test('leaves out what readers of the log may not see', async () => {
  const { guild, sent } = makeGuild();
  const options = [
    { author: { bot: true, id: 'b', username: 'b' } },
    { channel: { isThread: () => true, type: ChannelType.PrivateThread } },
    { channelId: 'log' },
    { channelId: 'owners' },
    { channelId: 'nsfw' },
    { channelId: 'deleted' },
    {
      channel: {
        isThread: () => true,
        parentId: 'owners',
        type: ChannelType.PublicThread,
      },
      channelId: 'thread',
    },
    { createdTimestamp: Date.now() - MESSAGE_LOG_LIFETIME },
  ];

  for (const [index, option] of options.entries()) {
    rememberMessage(makeMessage(guild, `6${index}`, option));
    logDeletion(guild, `6${index}`);
  }
  await settle();

  assert.equal(sent.length, 0);

  // Nor does any of them stop the next one.
  rememberMessage(makeMessage(guild, '69'));
  logDeletion(guild, '69');
  await settle();
  assert.equal(sent.length, 1);
});

test('forgets messages when the log is turned off or public', async () => {
  const { guild, sent, state } = makeGuild();
  rememberMessage(makeMessage(guild, '7'));
  rememberMessage(makeMessage(guild, '8'));

  // It became public after it was chosen.
  state.isPublic = true;
  logDeletion(guild, '7');
  logEdit(makeMessage(guild, '8', { content: 'secret' }));
  await settle();
  state.isPublic = false;
  logDeletion(guild, '8');

  rememberMessage(makeMessage(guild, '9'));
  setMessageLogChannel('g', null);
  setMessageLogChannel('g', 'log');
  logDeletion(guild, '9');
  await settle();

  assert.equal(sent.length, 0);
});

test('stops posting what still waits when the log is turned off', async () => {
  const { guild, sent, state } = makeGuild();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  state.wait = promise;

  for (const id of ['a', 'b', 'c']) {
    rememberMessage(makeMessage(guild, id));
    logDeletion(guild, id);
  }
  await settle();
  setMessageLogChannel('g', null);
  resolve(undefined);
  await settle();

  assert.equal(sent.length, 1);
});

test('posts many changes together, and loses none', async () => {
  const { guild, sent, state } = makeGuild();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  state.wait = promise;
  const ids = Array.from(
    { length: MAX_SINGLE_POSTS + 20 },
    (_, index) => `m${index}`,
  );

  rememberMessage(makeMessage(guild, 'first'));
  logDeletion(guild, 'first');
  await settle();

  for (const id of ids) {
    rememberMessage(makeMessage(guild, id, { content: `text of ${id}.` }));
    logDeletion(guild, id);
  }
  resolve(undefined);
  await settle();
  const text = sent[1]?.files?.[0]?.attachment.toString() ?? '';

  assert.equal(sent.length, 2);
  assert.ok(ids.every((id) => text.includes(`text of ${id}.`)));
});

test('groups changes by channel, and drops edits before deletions', async () => {
  const { guild, sent, state } = makeGuild();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  state.wait = promise;

  rememberMessage(makeMessage(guild, 'first'));
  logDeletion(guild, 'first');
  await settle();

  const places = [{ channelId: 'chat' }, { channelId: 'other' }];
  for (const [index, place] of places.entries()) {
    rememberMessage(makeMessage(guild, `e${index}`, place));
  }
  rememberMessage(
    makeMessage(guild, 'bad', { content: 'Deleted: [fake]\r\u{2028}After:' }),
  );
  logDeletion(guild, 'bad');

  // Edits of two channels in turn.
  for (let edit = 0; edit < MAX_WAITING_MESSAGES + 9; edit++) {
    const index = edit % places.length;
    logEdit(
      makeMessage(guild, `e${index}`, {
        ...places[index],
        content: `edit ${edit}`,
      }),
    );
  }
  resolve(undefined);
  await settle();
  const texts = sent.map(
    ({ files }) => files?.[0]?.attachment.toString() ?? '',
  );

  // The first one, a file for each channel, and the note.
  assert.equal(sent.length, 4);
  // What people write does not look like an entry of its own.
  assert.ok(
    texts.some((text) => text.includes('> Deleted: [fake]\n> \n> After:')),
  );
  assert.ok(sent.some(({ content }) => content.includes('10 more messages')));
});

test('checks again for changes that come while it checks', async () => {
  const { guild, sent } = makeGuild();
  const { promise, resolve } = Promise.withResolvers<null>();
  const channels = guild.channels.cache as unknown as Map<
    string,
    { permissionOverwrites: { cache: Collection<string, object> } }
  >;
  // Someone who has to be looked up, which takes a while.
  channels.get('log')?.permissionOverwrites.cache.set('cat', {
    ...allow(['ViewChannel']),
    id: 'cat',
    type: OverwriteType.Member,
  });
  Object.assign(guild.members, { fetch: async () => promise });

  for (const id of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
    rememberMessage(makeMessage(guild, id, { content: `text ${id}` }));
  }
  logDeletion(guild, 'a');
  await settle();

  // The channel becomes private in the meantime.
  channels.get('chat')?.permissionOverwrites.cache.set('everyone', HIDDEN);
  for (const id of ['b', 'c', 'd', 'e', 'f', 'g', 'h']) logDeletion(guild, id);
  resolve(null);
  await settle();

  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.content.includes('text a'));
});

test('limits how many messages wait, also of those deleted at once', async () => {
  const { guild, sent, state } = makeGuild();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  state.wait = promise;
  rememberMessage(makeMessage(guild, 'first'));
  logDeletion(guild, 'first');
  await settle();

  for (let batch = 0; batch <= MAX_WAITING_MESSAGES / 100; batch++) {
    const ids = Array.from({ length: 100 }, (_, index) => `${batch}-${index}`);
    for (const id of ids) rememberMessage(makeMessage(guild, id));
    logBulkDeletion(guild, 'chat', ids);
  }
  resolve(undefined);
  await settle();

  assert.ok(sent.some(({ content }) => content.includes('100 more messages')));
});

test('goes on after a post fails, without skipping the next one', async () => {
  const { guild, sent, state } = makeGuild();
  const { promise, reject } = Promise.withResolvers<undefined>();
  state.wait = promise;

  for (const id of ['a', 'b', 'c']) {
    rememberMessage(makeMessage(guild, id, { content: `text ${id}` }));
    logDeletion(guild, id);
  }
  await settle();
  state.wait = Promise.resolve();
  reject(new Error('no'));
  await settle();

  assert.equal(sent.length, 3);
  assert.ok(sent[1]?.content.includes('text b'));
});

test('forgets the oldest messages first, from the busiest server', () => {
  const memory = createMessageMemory(3, 4);
  const add = (guildId: string, id: string) => {
    memory.add(guildId, {
      authorId: 'a',
      authorName: 'a',
      channelId: 'c',
      id,
      sentAt: Date.now(),
      sourceId: 'c',
      text: id,
    });
  };

  add('quiet', 'q');
  for (const id of ['1', '2', '3', '4']) add('busy', id);
  assert.equal(memory.get('busy', '1'), undefined);
  assert.ok(memory.get('busy', '2') !== undefined);

  add('quiet', 'r');
  assert.equal(memory.get('busy', '2'), undefined);
  assert.ok(memory.get('quiet', 'q') !== undefined);

  memory.sweep((guildId) => guildId === 'busy');
  assert.equal(memory.get('quiet', 'q'), undefined);
  assert.ok(memory.get('busy', '4') !== undefined);

  // The count is right after all that: there is room for one more.
  add('quiet', 's');
  add('quiet', 't');
  assert.ok(memory.get('busy', '3') !== undefined);

  memory.removeGuild('quiet');
  for (const id of ['5', '6']) add('busy', id);
  assert.equal(memory.get('quiet', 's'), undefined);
  assert.ok(memory.get('busy', '6') !== undefined);
});
