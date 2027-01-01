import {
  AuditLogEvent,
  type GuildAuditLogsEntry,
  PermissionFlagsBits,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { HistoryCommand } from '@/commands/history.js';
import { WarnCommand } from '@/commands/warn.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { SELF_TIMEOUT_REASON } from '@/constants/timeout.js';
import { db } from '@/db/index.js';
import { guildConfig, moderationActions } from '@/db/schema.js';
import { ModerationAuditLogListener } from '@/listeners/moderationAuditLog.js';
import { getHistory, recordAction } from '@/services/moderation.js';
import { parseAuditLogEntry } from '@/utils/moderation.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const BAN_POST = /Ban.*<@u>.*by <@mod>[\s\S]*> spam/u;
const WARNED = /^⚠️ Warned .* \*\*1\*\* warning\./u;
const NOT_DELIVERED = /could not send them a DM/u;
const BELOW_YOURS = /below yours/u;
const DELETED_POST = /^🗑️ <@mod> deleted this warning:/u;
const NO_SUCH_WARNING = /no such warning/u;
const LAST_PAGE = /page 12 of 12/u;
const NOT_ALLOWED = /only delete warnings you gave/u;

const makeEntry = (values: object) =>
  ({
    action: AuditLogEvent.MemberBanAdd,
    changes: [],
    createdAt: new Date(1_700_000_000_000),
    executorId: 'mod',
    extra: null,
    id: '1',
    reason: 'spam',
    targetId: 'u',
    ...values,
  }) as unknown as GuildAuditLogsEntry;

const parse = (values: object) =>
  parseAuditLogEntry(makeEntry(values), 'g', 'bot');

const makeClient = (posts: string[]) => ({
  channels: {
    cache: new Map([
      [
        'log',
        {
          isSendable: () => true,
          send: ({ content }: { content: string }) => {
            posts.push(content);
          },
        },
      ],
    ]),
  },
  user: { id: 'bot' },
  users: { fetch: () => Promise.resolve({ username: 'someone' }) },
});

const call = async (method: unknown, ...values: unknown[]) => {
  assert.ok(typeof method === 'function');
  await Reflect.apply(method, {}, values);
};

const makeMember = (id: string, rank: number, canReceive = true) => ({
  guild: { name: 'Server', ownerId: 'owner' },
  id,
  roles: {
    highest: {
      comparePositionTo: (other: { rank: number }) => rank - other.rank,
      rank,
    },
  },
  send: () =>
    canReceive ? Promise.resolve() : Promise.reject(new Error('closed DMs')),
  user: { bot: false, tag: id },
});

const warn = async (member: null | object, posts: string[] = []) => {
  const replies: string[] = [];
  const reply = ({ content }: { content: string }) => {
    replies.push(content);
  };

  await call(Reflect.get(WarnCommand.prototype, 'chatInputRun'), {
    client: makeClient(posts),
    deferReply: () => Promise.resolve(),
    editReply: reply,
    guildId: 'g',
    inCachedGuild: () => true,
    member: makeMember('mod', 5),
    options: { getMember: () => member, getString: () => ' be\nnice ' },
    reply,
    user: { id: 'mod' },
  });

  return replies[0] ?? '';
};

const suggestWarnings = async (userId: string, isManager: boolean) => {
  const names: string[] = [];

  await call(Reflect.get(HistoryCommand.prototype, 'autocompleteRun'), {
    guild: { ownerId: 'owner' },
    guildId: 'g',
    memberPermissions: {
      has: (permission: bigint) =>
        isManager || permission === PermissionFlagsBits.ModerateMembers,
    },
    options: { get: () => ({ value: userId }), getFocused: () => '' },
    respond: (choices: Array<{ name: string }>) => {
      names.push(...choices.map(({ name }) => name));
    },
    user: { id: 'mod' },
  });

  return names;
};

const showHistory = async (
  warningId: null | number,
  {
    canReply = true,
    page = null,
    posts = [],
    userId = 'u',
  }: {
    canReply?: boolean;
    page?: null | number;
    posts?: string[];
    userId?: string;
  } = {},
) => {
  const replies: string[] = [];

  await call(Reflect.get(HistoryCommand.prototype, 'chatInputRun'), {
    client: makeClient(posts),
    deferReply: () => Promise.resolve(),
    editReply: ({ content }: { content: string }) => {
      if (!canReply) throw new Error('Discord is down');
      replies.push(content);
    },
    guild: {
      id: 'g',
      members: { me: { permissions: { has: () => false } } },
      ownerId: 'owner',
    },
    guildId: 'g',
    options: {
      getInteger: (name: string) => (name === 'page' ? page : warningId),
      getUser: () => ({ id: userId, tag: userId }),
    },
    reply: ({ content }: { content: string }) => {
      replies.push(content);
    },
    user: { id: 'mod' },
  });

  return replies[0] ?? '';
};

beforeEach(() => {
  db.delete(moderationActions).run();
  db.delete(guildConfig).run();
  db.insert(guildConfig).values({ guildId: 'g', modlogChannelId: 'log' }).run();
});

test('recognizes moderation actions in the audit log', () => {
  const until = '2030-01-01T00:00:00.000Z';
  const key = 'communication_disabled_until';
  const { MemberUpdate } = AuditLogEvent;

  assert.equal(parse({})?.type, 'ban');
  assert.equal(parse({ action: AuditLogEvent.MemberKick })?.type, 'kick');
  assert.equal(parse({ action: AuditLogEvent.MemberBanRemove })?.type, 'unban');

  const timeout = parse({
    action: MemberUpdate,
    changes: [{ key, new: until }],
  });
  assert.equal(timeout?.type, 'timeout');
  assert.equal(timeout.expiresAt?.toISOString(), until);
  assert.equal(
    parse({ action: MemberUpdate, changes: [{ key, old: until }] })?.type,
    'untimeout',
  );

  // A time in the past ends a timeout too.
  const past = '2020-01-01T00:00:00.000Z';
  assert.equal(
    parse({ action: MemberUpdate, changes: [{ key, new: past, old: until }] })
      ?.type,
    'untimeout',
  );

  const autoMod = parse({
    action: AuditLogEvent.AutoModerationUserCommunicationDisabled,
    executorId: 'u',
    extra: { autoModerationRuleName: 'Slurs' },
  });
  assert.equal(autoMod?.moderatorId, null);
  assert.equal(autoMod.reason, 'AutoMod: Slurs');
});

test('skips everything else in the audit log', () => {
  const { MemberUpdate } = AuditLogEvent;

  assert.equal(parse({ targetId: null }), undefined);
  assert.equal(parse({ action: AuditLogEvent.ChannelCreate }), undefined);
  assert.equal(
    parse({ action: MemberUpdate, changes: [{ key: 'nick', new: 'x' }] }),
    undefined,
  );
  // Timeouts people asked for themselves.
  assert.equal(
    parse({
      action: MemberUpdate,
      changes: [{ key: 'communication_disabled_until', new: '2030-01-01' }],
      executorId: 'bot',
      reason: SELF_TIMEOUT_REASON,
    }),
    undefined,
  );
});

test('records and posts a repeated audit log event once', async () => {
  const posts: string[] = [];
  const guild = { client: makeClient(posts), id: 'g' };
  const run: unknown = Reflect.get(ModerationAuditLogListener.prototype, 'run');

  await call(run, makeEntry({}), guild);
  await call(run, makeEntry({}), guild);

  assert.equal(getHistory('g', 'u').length, 1);
  assert.equal(posts.length, 1);
  assert.match(posts[0] ?? '', BAN_POST);
});

test('warns members and says when they cannot be told', async () => {
  const posts: string[] = [];

  assert.match(await warn(makeMember('u', 1), posts), WARNED);
  assert.equal(getHistory('g', 'u')[0]?.reason, 'be nice');
  assert.equal(posts.length, 1);
  assert.match(await warn(makeMember('v', 1, false)), NOT_DELIVERED);
  assert.equal(getHistory('g', 'v').length, 1);
});

test('refuses to warn members who are not below the moderator', async () => {
  assert.match(await warn(makeMember('u', 5)), BELOW_YOURS);
  assert.match(await warn(makeMember('owner', 1)), BELOW_YOURS);
  await warn(makeMember('mod', 5));
  await warn(null);

  assert.equal(db.select().from(moderationActions).all().length, 0);
});

test('deletes only warnings, of this server, by someone else', async () => {
  const base = { guildId: 'g', userId: 'u' };
  const warning = recordAction({
    ...base,
    moderatorId: 'mod',
    type: 'warning',
  });
  const other = recordAction({ ...base, moderatorId: 'x', type: 'warning' });
  // The moderator's own, so that only its type keeps it from being deleted.
  const ban = recordAction({ ...base, moderatorId: 'mod', type: 'ban' });
  const elsewhere = recordAction({ ...base, guildId: 'h', type: 'warning' });
  const own = recordAction({ ...base, type: 'warning', userId: 'mod' });
  assert.ok(warning);
  assert.ok(ban);
  assert.ok(elsewhere);
  assert.ok(own);
  assert.ok(other);
  const posts: string[] = [];

  assert.match(await showHistory(ban.id, { posts }), NO_SUCH_WARNING);
  assert.match(await showHistory(elsewhere.id, { posts }), NO_SUCH_WARNING);
  assert.match(await showHistory(other.id, { posts }), NOT_ALLOWED);
  assert.match(
    await showHistory(own.id, { posts, userId: 'mod' }),
    NOT_ALLOWED,
  );
  assert.equal(db.select().from(moderationActions).all().length, 5);
  assert.equal(posts.length, 0);

  // The deletion is posted even when the reply fails.
  await assert.rejects(showHistory(warning.id, { canReply: false, posts }));
  assert.equal(db.select().from(moderationActions).all().length, 4);
  assert.match(posts[0] ?? '', DELETED_POST);
});

test('suggests only warnings that the moderator can delete', async () => {
  const base = { guildId: 'g', type: 'warning', userId: 'u' } as const;
  const given = recordAction({ ...base, moderatorId: 'mod', reason: 'spam' });
  recordAction({ ...base, moderatorId: 'x', reason: 'spam' });
  recordAction({ ...base, moderatorId: 'x', userId: 'mod' });
  assert.ok(given);

  const names = await suggestWarnings('u', false);
  assert.equal(names.length, 1);
  assert.ok(names[0]?.startsWith(`#${given.id}, `));

  const allNames = await suggestWarnings('u', true);
  assert.equal(allNames.length, 2);

  const ownNames = await suggestWarnings('mod', true);
  assert.equal(ownNames.length, 0);
});

test('shows reasons without their formatting', async () => {
  recordAction({
    guildId: 'g',
    reason: '```code\n```',
    type: 'ban',
    userId: 'u',
  });

  const content = await showHistory(null);
  assert.ok(!content.includes('```'));
});

test('splits long histories into pages that fit in one message', async () => {
  const types = [
    'ban',
    'kick',
    'timeout',
    'untimeout',
    'unban',
    'warning',
  ] as const;

  for (let index = 0; index < 60; index++) {
    recordAction({
      expiresAt: new Date(),
      guildId: 'g',
      moderatorId: '123456789012345678',
      reason: '*'.repeat(512),
      type: types[index % types.length] ?? 'ban',
      userId: 'u',
    });
  }

  for (let page = 1; page <= 12; page++) {
    const content = await showHistory(null, { page });
    assert.ok(content.length <= MAX_MESSAGE_LENGTH, String(content.length));
  }

  // Pages past the end show the last one.
  assert.match(await showHistory(null, { page: 99 }), LAST_PAGE);
});
