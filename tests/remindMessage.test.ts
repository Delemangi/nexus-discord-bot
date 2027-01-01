import {
  ContextMenuCommandBuilder,
  HTTPError,
  PermissionFlagsBits,
} from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import type { buildRemindMessageModal } from '@/components/reminder.js';

import { RemindMessageCommand } from '@/commands/remind-message.js';
import { db } from '@/db/index.js';
import { reminders } from '@/db/schema.js';
import { RemindMessageModalHandler } from '@/interaction-handlers/remindMessageModal.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const { ManageThreads, SendMessages, SendMessagesInThreads, ViewChannel } =
  PermissionFlagsBits;

const SUGGESTION = /"value":"(?<value>[^"]*)"/u;
const IN_CHANNEL = /^✅ I'll remind you/u;
const IN_DM = /^✅ You can't write in this channel/u;
const NOT_UNDERSTOOD = /^❌ I couldn't understand[\s\S]*\n> Reply$/u;
const TRY_AGAIN = /try again later/u;

const makeError = (status: number) => new HTTPError(status, '', 'GET', '', {});

const call = async (method: unknown, self: object, ...values: unknown[]) => {
  assert.ok(typeof method === 'function');
  await Reflect.apply(method, self, values);
};

// The text that the form is filled in with for a message.
const getSuggestion = async (content: string) => {
  const texts: string[] = [];

  await call(
    Reflect.get(RemindMessageCommand.prototype, 'contextMenuRun'),
    {},
    {
      isMessageContextMenuCommand: () => true,
      showModal: (modal: ReturnType<typeof buildRemindMessageModal>) => {
        texts.push(JSON.stringify(modal.toJSON()));
      },
      targetMessage: { author: { displayName: 'Ana' }, content, id: '3' },
    },
  );

  const match = SUGGESTION.exec(texts[0] ?? '');

  return match?.groups?.['value'];
};

const submit = async (
  values: object,
  permissions: bigint[],
  when = 'in 2 hours',
) => {
  const replies: string[] = [];

  await call(
    Reflect.get(RemindMessageModalHandler.prototype, 'run'),
    {},
    {
      channel: { isThread: () => false },
      channelId: '2',
      fields: {
        getTextInputValue: (id: string) => (id === 'when' ? when : ' Reply '),
      },
      guildId: '1',
      memberPermissions: {
        has: (permission: bigint) =>
          permission === ViewChannel || permissions.includes(permission),
      },
      reply: ({ content }: { content: string }) => {
        replies.push(content);
      },
      user: { id: 'u' },
      ...values,
    },
    { messageId: '3' },
  );

  return replies[0] ?? '';
};

beforeEach(() => {
  db.delete(reminders).run();
});

test('suggests the text of the message', async () => {
  const long = await getSuggestion('x'.repeat(4_000));

  assert.equal(await getSuggestion('Hello\n  there'), 'Hello there');
  assert.equal(long?.length, 200);
  assert.equal(await getSuggestion(''), 'Message from Ana');
  assert.equal(await getSuggestion('It is ||me||'), 'Message from Ana');
});

test('creates a reminder with a link in the channel', async () => {
  assert.match(await submit({}, [SendMessages]), IN_CHANNEL);

  const [reminder] = db.select().from(reminders).all();
  assert.equal(reminder?.message, 'Reply https://discord.com/channels/1/2/3');
  assert.equal(reminder.guildId, '1');
  assert.equal(reminder.channelId, '2');
});

test('does not post in threads where the person cannot write', async () => {
  const permissions = [SendMessages, SendMessagesInThreads];
  const locked = { channel: { isThread: () => true, locked: true } };
  // Archived threads are not cached.
  const uncached = {
    channel: null,
    client: {
      channels: { fetch: () => Promise.resolve({ isThread: () => true }) },
    },
  };
  const hidden = {
    channel: null,
    client: { channels: { fetch: () => Promise.reject(makeError(403)) } },
  };

  const unreachable = {
    channel: null,
    client: { channels: { fetch: () => Promise.reject(makeError(503)) } },
  };

  assert.match(await submit(locked, permissions), IN_DM);
  assert.match(
    await submit(locked, [...permissions, ManageThreads]),
    IN_CHANNEL,
  );
  assert.match(await submit(uncached, [SendMessages]), IN_DM);
  assert.match(await submit(uncached, permissions), IN_CHANNEL);
  assert.match(await submit(hidden, permissions), IN_DM);

  // Nothing is saved when Discord cannot say what the channel is.
  const count = db.select().from(reminders).all().length;
  assert.match(await submit(unreachable, permissions), TRY_AGAIN);
  assert.equal(db.select().from(reminders).all().length, count);
});

test('shows its name in the menu as written', async () => {
  const names: string[] = [];

  await call(
    Reflect.get(RemindMessageCommand.prototype, 'registerApplicationCommands'),
    { name: 'remind me about this' },
    {
      registerContextMenuCommand: (
        build: (builder: ContextMenuCommandBuilder) => {
          toJSON: () => { name: string };
        },
      ) => {
        names.push(build(new ContextMenuCommandBuilder()).toJSON().name);
      },
    },
  );

  assert.deepEqual(names, ['Remind me about this']);
});

test('sends a DM to people who cannot write in the channel', async () => {
  const thread = { channel: { isThread: () => true } };

  assert.match(await submit({}, []), IN_DM);
  assert.match(await submit(thread, [SendMessages]), IN_DM);
  assert.match(await submit(thread, [SendMessagesInThreads]), IN_CHANNEL);
  assert.deepEqual(
    db
      .select()
      .from(reminders)
      .all()
      .map(({ guildId }) => guildId),
    [null, null, '1'],
  );
});

test('explains a time it does not understand', async () => {
  assert.match(await submit({}, [], 'banana'), NOT_UNDERSTOOD);
  assert.equal(db.select().from(reminders).all().length, 0);
});
