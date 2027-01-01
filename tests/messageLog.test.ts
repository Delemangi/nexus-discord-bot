import {
  ChannelType,
  type Guild,
  type Message,
  PermissionsBitField,
  type PermissionsString,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import {
  MAX_PENDING_POSTS,
  MESSAGE_LOG_LIFETIME,
} from '@/constants/messageLog.js';
import { db } from '@/db/index.js';
import { guildConfig } from '@/db/schema.js';
import { saveSettings } from '@/services/guildSettings.js';
import {
  logBulkDeletion,
  logDeletion,
  logEdit,
  rememberMessage,
} from '@/services/messageLog.js';
import { createMessageMemory } from '@/utils/messageMemory.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const EVERYONE = { id: 'everyone' };
const ALL: PermissionsString[] = ['ViewChannel', 'SendMessages', 'AttachFiles'];

const makeGuild = () => {
  type Sent = {
    allowedMentions?: object;
    content: string;
    files?: Array<{ attachment: Buffer }>;
  };
  const sent: Sent[] = [];
  const state = { isPublic: false, wait: Promise.resolve() };
  const log = {
    id: 'log',
    permissionsFor: (who: unknown) =>
      new PermissionsBitField(who === EVERYONE && !state.isPublic ? [] : ALL),
    send: async (message: Sent) => {
      await state.wait;
      sent.push(message);
    },
    type: ChannelType.GuildText,
  };
  const guild = {
    channels: { cache: new Map([['log', log]]) },
    id: 'g',
    members: { me: {} },
    roles: { everyone: EVERYONE },
  } as unknown as Guild;

  return { guild, sent, state };
};

const makeMessage = (guild: Guild, id: string, options: object = {}) =>
  ({
    attachments: new Map(),
    author: { bot: false, id: 'ana', username: 'ana' },
    channel: { type: ChannelType.GuildText },
    channelId: 'chat',
    content: 'first',
    createdTimestamp: Date.now(),
    guild,
    id,
    partial: false,
    system: false,
    url: `https://discord.com/channels/g/chat/${id}`,
    ...options,
    ...('files' in options && {
      attachments: {
        map: (pick: (file: object) => string) =>
          (options.files as string[]).map((name) => pick({ name })),
      },
    }),
  }) as unknown as Message;

const noFiles = { files: [] as string[] };

beforeEach(() => {
  db.delete(guildConfig).run();
  saveSettings('g', { messageLogChannelId: 'log' });
});

test('shows what an edited message said, once for each edit', async () => {
  const { guild, sent } = makeGuild();
  rememberMessage(makeMessage(guild, '1', noFiles));

  // A link preview.
  await logEdit(makeMessage(guild, '1', noFiles));
  assert.equal(sent.length, 0);

  await logEdit(makeMessage(guild, '1', { content: 'a\nb', ...noFiles }));
  await logEdit(makeMessage(guild, '1', { content: 'third', ...noFiles }));

  assert.equal(sent.length, 2);
  assert.ok(sent[0]?.content.includes('**Before**\n> first\n'));
  assert.ok(sent[0]?.content.endsWith('**After**\n> a\n> b'));
  assert.ok(sent[1]?.content.includes('**Before**\n> a\n> b'));
  assert.deepEqual(sent[0]?.allowedMentions, { parse: [] });
});

test('shows a deleted message once, with the names of its files', async () => {
  const { guild, sent } = makeGuild();
  rememberMessage(makeMessage(guild, '2', { files: ['cat.png'] }));

  await logDeletion(guild, '2');
  await logDeletion(guild, '2');
  await logDeletion(guild, 'unknown');

  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.content.endsWith('> first\n> File: cat.png'));
});

test('puts long messages in a file', async () => {
  const { guild, sent } = makeGuild();
  const content = 'x'.repeat(4_000);
  rememberMessage(makeMessage(guild, '3', { content, ...noFiles }));
  await logDeletion(guild, '3');

  assert.ok((sent[0]?.content.length ?? 0) < 200);
  assert.equal(sent[0]?.files?.[0]?.attachment.toString(), `${content}\n`);
});

test('puts messages that were deleted together in one file', async () => {
  const { guild, sent } = makeGuild();
  const now = Date.now();
  rememberMessage(
    makeMessage(guild, '5', {
      content: 'later',
      createdTimestamp: now,
      ...noFiles,
    }),
  );
  rememberMessage(
    makeMessage(guild, '4', { createdTimestamp: now - 1_000, ...noFiles }),
  );
  await logBulkDeletion(guild, 'chat', ['5', '4', 'unknown']);
  const text = sent[0]?.files?.[0]?.attachment.toString() ?? '';

  assert.equal(sent.length, 1);
  assert.ok(sent[0]?.content.includes('3 messages'));
  assert.ok(sent[0]?.content.includes('what 1 of them'));
  assert.ok(text.indexOf('first') < text.indexOf('later'));
});

test('leaves out bots, private threads, and the log itself', async () => {
  const { guild, sent } = makeGuild();
  const options = [
    { author: { bot: true, id: 'b', username: 'b' } },
    { channel: { type: ChannelType.PrivateThread } },
    { channelId: 'log' },
    { createdTimestamp: Date.now() - MESSAGE_LOG_LIFETIME },
  ];

  for (const [index, option] of options.entries()) {
    rememberMessage(makeMessage(guild, `6${index}`, { ...option, ...noFiles }));
    await logDeletion(guild, `6${index}`);
  }

  assert.equal(sent.length, 0);
});

test('stays quiet when it is off, or everyone can see the channel', async () => {
  const { guild, sent, state } = makeGuild();
  rememberMessage(makeMessage(guild, '7', noFiles));
  rememberMessage(makeMessage(guild, '8', noFiles));

  // It became public after it was chosen.
  state.isPublic = true;
  await logDeletion(guild, '7');

  state.isPublic = false;
  saveSettings('g', { messageLogChannelId: null });
  await logDeletion(guild, '8');
  rememberMessage(makeMessage(guild, '9', noFiles));
  saveSettings('g', { messageLogChannelId: 'log' });
  await logDeletion(guild, '9');

  assert.equal(sent.length, 0);
});

test('counts changes instead when there are too many at once', async () => {
  const { guild, sent, state } = makeGuild();
  const { promise, resolve } = Promise.withResolvers<undefined>();
  state.wait = promise;
  const ids = Array.from(
    { length: MAX_PENDING_POSTS + 5 },
    (_, index) => `m${index}`,
  );
  for (const id of ids) rememberMessage(makeMessage(guild, id, noFiles));

  const all = Promise.all(ids.map(async (id) => logDeletion(guild, id)));
  resolve(undefined);
  await all;

  assert.equal(sent.length, MAX_PENDING_POSTS + 1);
  assert.ok(sent.at(-1)?.content.includes('5 more changes'));
});

test('forgets the oldest messages first, from the busiest server', () => {
  const memory = createMessageMemory(3, 4);
  const add = (guildId: string, id: string) => {
    memory.add(guildId, {
      authorId: 'a',
      authorName: 'a',
      channelId: 'c',
      content: id,
      files: [],
      id,
      sentAt: Date.now(),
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
});
