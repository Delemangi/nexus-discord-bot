import {
  ChannelType,
  Collection,
  DiscordAPIError,
  type Guild,
  type GuildMember,
  type Message,
  PermissionsBitField,
  type PermissionsString,
  type PrivateThreadChannel,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { MAX_TRANSCRIPT_MESSAGES } from '@/constants/tickets.js';
import { db } from '@/db/index.js';
import { guildConfig, tickets } from '@/db/schema.js';
import { TicketCloseButtonHandler } from '@/interaction-handlers/ticketCloseButton.js';
import { saveSettings } from '@/services/guildSettings.js';
import { getTranscriptProblem } from '@/services/serverStatus.js';
import {
  canCloseTicket,
  closeTicket,
  getOpenProblem,
  getTicket,
  openTicket,
} from '@/services/tickets.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

type Sent = {
  allowedMentions?: object;
  content: string;
  files?: Array<{ attachment: Buffer }>;
};

const EVERYONE = { id: 'g' };
const BOT = { id: 'bot' };
const DAY = new Date('2027-01-01T12:00:00Z');

const makeMessage = (id: number, text: string) =>
  ({
    attachments: new Collection(),
    author: { id: 'ana', username: 'ana' },
    cleanContent: text,
    createdAt: DAY,
    editedAt: null,
    id: String(id),
    stickers: new Collection(),
  }) as unknown as Message;

// A server with a channel for tickets, and one for transcripts that only staff
// can see.
const makeGuild = () => {
  const log: Sent[] = [];
  const threads = new Map<string, Record<string, unknown>>();
  const state = {
    failSend: false,
    memberPermissions: ['ViewChannel', 'SendMessagesInThreads'],
    messages: [] as Message[],
    publicLog: false,
  };
  const permissionsFor = (who: { id: string }) =>
    new PermissionsBitField(
      (who.id === BOT.id
        ? ['Administrator']
        : state.memberPermissions) as PermissionsString[],
    );
  const guild = {
    channels: {
      cache: new Map<string, object>(),
      fetch: (id: string) => {
        const thread = threads.get(id);

        return thread === undefined
          ? Promise.reject(
              new DiscordAPIError(
                { code: 10_003, message: 'Unknown Channel' },
                10_003,
                404,
                'GET',
                '',
                {},
              ),
            )
          : Promise.resolve(thread);
      },
    },
    id: 'g',
    members: { me: BOT },
    roles: { cache: new Map([['staff', { id: 'staff' }]]), everyone: EVERYONE },
  };
  const makeThread = (options: object) => {
    const id = `t${threads.size + 1}`;
    const sent: Sent[] = [];
    const thread: Record<string, unknown> = {
      ...options,
      delete: () => {
        threads.delete(id);
        return Promise.resolve();
      },
      edit: (changes: object) => {
        Object.assign(thread, changes);
        return Promise.resolve();
      },
      guild,
      id,
      isThread: () => true,
      locked: false,
      messages: {
        fetch: ({ before, limit }: { before?: string; limit: number }) => {
          const start =
            before === undefined
              ? 0
              : state.messages.findIndex(({ id: other }) => other === before) +
                1;
          const page = state.messages.slice(start, start + limit);

          return Promise.resolve(new Map(page.map((m) => [m.id, m])));
        },
      },
      permissionsFor,
      send: (message: Sent) => {
        if (state.failSend) return Promise.reject(new Error('no'));
        sent.push(message);
        return Promise.resolve();
      },
      sent,
    };
    threads.set(id, thread);

    return Promise.resolve(thread);
  };

  guild.channels.cache.set('help', {
    guild,
    id: 'help',
    permissionsFor,
    threads: { create: makeThread },
    type: ChannelType.GuildText,
  });
  guild.channels.cache.set('log', {
    guild,
    id: 'log',
    permissionsFor: (who: { id: string }) =>
      new PermissionsBitField(
        who.id === BOT.id || state.publicLog
          ? ['ViewChannel', 'SendMessages', 'AttachFiles']
          : [],
      ),
    send: (message: Sent) => {
      log.push(message);
      return Promise.resolve();
    },
    type: ChannelType.GuildText,
  });

  return { guild: guild as unknown as Guild, log, state, threads };
};

const makeMember = (id: string, roleIds: string[] = []) =>
  ({
    id,
    roles: { cache: new Map(roleIds.map((roleId) => [roleId, {}])) },
    user: { username: id },
  }) as unknown as GuildMember;

const ana = makeMember('ana');

const open = async (guild: Guild, member = ana) => {
  const result = await openTicket(guild, member, 'my question');
  assert.ok(result !== undefined);

  return result;
};

const close = async (
  threads: Map<string, Record<string, unknown>>,
  threadId: string,
) => {
  const said: string[] = [];
  const ticket = getTicket(threadId);
  assert.ok(ticket !== undefined);
  const isClosed = await closeTicket(
    threads.get(threadId) as unknown as PrivateThreadChannel,
    ticket,
    {
      announce: (text) => {
        said.push(text);
        return Promise.resolve();
      },
      closerId: 'mod',
    },
  );

  return { isClosed, said: said.join('\n') };
};

beforeEach(() => {
  db.delete(tickets).run();
  db.delete(guildConfig).run();
  saveSettings('g', { ticketChannelId: 'help', ticketRoleId: 'staff' });
});

test('opens one private thread for each person', async () => {
  const { guild, threads } = makeGuild();
  const [first, second] = await Promise.all([open(guild), open(guild)]);
  const other = await open(guild, makeMember('ben'));
  const thread = threads.get(first.threadId);

  assert.deepEqual(
    [first.isNew, second.isNew, other.isNew],
    [true, false, true],
  );
  assert.equal(first.threadId, second.threadId);
  assert.equal(threads.size, 2);
  assert.equal(thread?.['type'], ChannelType.PrivateThread);
  assert.equal(thread['invitable'], false);

  const [message] = thread['sent'] as Sent[];
  // Nobody that the text mentions is added.
  assert.deepEqual(message?.allowedMentions, {
    roles: ['staff'],
    users: ['ana'],
  });
  assert.ok(message.content.includes('my question'));
});

test('opens a new one when the thread was deleted or locked', async () => {
  const { guild, threads } = makeGuild();
  const first = await open(guild);
  threads.delete(first.threadId);
  const second = await open(guild);
  assert.equal(second.isNew, true);

  Object.assign(threads.get(second.threadId) ?? {}, { locked: true });
  const third = await open(guild);
  assert.equal(third.isNew, true);
  assert.equal(db.select().from(tickets).all().length, 1);
});

test('leaves nothing behind when opening fails', async () => {
  const { guild, state, threads } = makeGuild();
  state.failSend = true;

  await assert.rejects(openTicket(guild, ana, 'hi'));
  assert.equal(threads.size, 0);
  assert.equal(db.select().from(tickets).all().length, 0);
});

test('says when tickets cannot be opened', () => {
  const { guild, state } = makeGuild();
  assert.equal(getOpenProblem(guild, ana), undefined);

  state.memberPermissions = ['ViewChannel'];
  assert.ok(getOpenProblem(guild, ana)?.includes('cannot write'));

  saveSettings('g', { ticketChannelId: null });
  assert.ok(getOpenProblem(guild, ana)?.includes('do not work'));
});

test('lets only the opener and staff close a ticket', async () => {
  const { guild, state, threads } = makeGuild();
  const { threadId } = await open(guild);
  const ticket = getTicket(threadId);
  const thread = threads.get(threadId) as unknown as PrivateThreadChannel;
  assert.ok(ticket !== undefined);

  assert.equal(canCloseTicket(ticket, ana, thread), true);
  assert.equal(
    canCloseTicket(ticket, makeMember('mod', ['staff']), thread),
    true,
  );
  assert.equal(canCloseTicket(ticket, makeMember('eve'), thread), false);

  const replies: string[] = [];
  const run: unknown = Reflect.get(TicketCloseButtonHandler.prototype, 'run');
  assert.ok(typeof run === 'function');
  await Reflect.apply(run, {}, [
    {
      channel: thread,
      channelId: threadId,
      guild,
      inCachedGuild: () => true,
      member: makeMember('eve'),
      reply: ({ content }: Sent) => {
        replies.push(content);
      },
    },
  ]);
  assert.ok(replies[0]?.includes('Only staff'));
  assert.ok(getTicket(threadId) !== undefined);

  state.memberPermissions = ['ManageThreads'];
  assert.equal(canCloseTicket(ticket, makeMember('admin'), thread), true);
});

test('locks a closed ticket, and posts its conversation once', async () => {
  const { guild, log, state, threads } = makeGuild();
  saveSettings('g', { ticketTranscriptChannelId: 'log' });
  state.messages = Array.from({ length: 150 }, (_, index) =>
    makeMessage(150 - index, `message ${150 - index}.`),
  );
  const { threadId } = await open(guild);

  const [first, second] = await Promise.all([
    close(threads, threadId),
    close(threads, threadId),
  ]);
  const text = log[0]?.files?.[0]?.attachment.toString() ?? '';

  assert.deepEqual([first.isClosed, second.isClosed], [true, false]);
  assert.equal(log.length, 1);
  assert.ok(text.startsWith('[2027-01-01 12:00 UTC] ana (ana)\nmessage 1.'));
  assert.ok(text.endsWith('message 150.\n'));
  assert.ok(!text.includes('left out'));
  assert.equal(threads.get(threadId)?.['locked'], true);
  assert.equal(threads.get(threadId)?.['archived'], true);
  assert.equal(getTicket(threadId), undefined);
});

test('says when older messages are left out', async () => {
  const { guild, log, state, threads } = makeGuild();
  saveSettings('g', { ticketTranscriptChannelId: 'log' });
  const count = MAX_TRANSCRIPT_MESSAGES + 1;
  state.messages = Array.from({ length: count }, (_, index) =>
    makeMessage(count - index, `message ${count - index}.`),
  );
  const { threadId } = await open(guild);
  await close(threads, threadId);
  const text = log[0]?.files?.[0]?.attachment.toString() ?? '';

  assert.ok(text.startsWith('(Older messages are left out.)'));
  assert.ok(text.endsWith(`message ${count}.\n`));
});

test('never posts conversations where everyone can read them', async () => {
  const { guild, log, state, threads } = makeGuild();
  saveSettings('g', { ticketTranscriptChannelId: 'log' });
  assert.equal(getTranscriptProblem(guild, 'log'), undefined);

  // The channel became public after it was chosen.
  state.publicLog = true;
  const { threadId } = await open(guild);
  const { isClosed, said } = await close(threads, threadId);

  assert.ok(getTranscriptProblem(guild, 'log')?.includes('Everyone'));
  assert.equal(isClosed, true);
  assert.equal(log.length, 0);
  assert.ok(said.includes('could not post'));
});
