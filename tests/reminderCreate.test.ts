import { HTTPError, PermissionFlagsBits } from 'discord.js';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { ReminderCommand } from '@/commands/reminder.js';
import { db } from '@/db/index.js';
import { reminders } from '@/db/schema.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const { ManageThreads, SendMessages, SendMessagesInThreads, ViewChannel } =
  PermissionFlagsBits;

const IN_CHANNEL = /^✅ I'll remind you/u;
const IN_DM = /^✅ You can't write in this channel/u;
const NOT_UNDERSTOOD = /^❌ I couldn't understand/u;
const TRY_AGAIN = /try again later/u;

const makeError = (status: number) => new HTTPError(status, '', 'GET', '', {});

const submit = async (
  values: object,
  permissions: bigint[],
  when = 'in 2 hours',
) => {
  const replies: string[] = [];
  const create: unknown = Reflect.get(
    ReminderCommand.prototype,
    'chatInputCreate',
  );
  assert.ok(typeof create === 'function');

  await Reflect.apply(create, {}, [
    {
      channel: { isThread: () => false },
      channelId: '2',
      guildId: '1',
      memberPermissions: {
        has: (permission: bigint) =>
          permission === ViewChannel || permissions.includes(permission),
      },
      options: {
        getString: (name: string) => ({ message: 'Reply', when })[name] ?? null,
      },
      reply: ({ content }: { content: string }) => {
        replies.push(content);
      },
      user: { id: 'u' },
      ...values,
    },
  ]);

  return replies[0] ?? '';
};

beforeEach(() => {
  db.delete(reminders).run();
});

test('creates a reminder in the channel', async () => {
  assert.match(await submit({}, [SendMessages]), IN_CHANNEL);

  const [reminder] = db.select().from(reminders).all();
  assert.equal(reminder?.message, 'Reply');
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
