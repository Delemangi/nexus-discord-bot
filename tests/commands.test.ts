import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { AdminRemindersCommand } from '@/commands/admin-reminders.js';
import { LockdownCommand } from '@/commands/lockdown.js';
import { ReminderCommand } from '@/commands/reminder.js';
import { MAX_REMINDERS_PER_USER } from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { reminders } from '@/db/schema.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const LIMIT_REPLY = /^❌ You can have at most 50 reminders/u;
const DELETED_REPLY = /^✅ Deleted/u;

const reminder = {
  channelId: 'c',
  guildId: 'g',
  message: 'hello',
  remindAt: new Date(Date.now() + 3_600_000),
  userId: 'u',
};

// Runs a command method without a Sapphire client, returning its replies.
const run = async (method: unknown, interaction: object) => {
  assert.ok(typeof method === 'function');
  const replies: string[] = [];

  await Reflect.apply(method, {}, [
    {
      ...interaction,
      reply: ({ content }: { content: string }) => {
        replies.push(content);
      },
    },
  ]);

  return replies;
};

beforeEach(() => {
  db.delete(reminders).run();
});

test('limits how many reminders a user can have', async () => {
  for (let index = 1; index < MAX_REMINDERS_PER_USER; index++) {
    db.insert(reminders).values(reminder).run();
  }
  const interaction = {
    channel: { isThread: () => false },
    channelId: 'c',
    guildId: 'g',
    memberPermissions: { has: () => true },
    options: {
      getString: (name: string) =>
        ({ message: 'hello', when: 'in 2 hours' })[name] ?? null,
    },
    user: { id: 'u' },
  };
  const create: unknown = Reflect.get(
    ReminderCommand.prototype,
    'chatInputCreate',
  );

  await run(create, interaction);
  assert.equal(db.select().from(reminders).all().length, 50);

  const replies = await run(create, interaction);
  assert.match(replies[0] ?? '', LIMIT_REPLY);
  assert.equal(db.select().from(reminders).all().length, 50);
});

test('lets admins delete reminders of people who left', async () => {
  const { id } = db.insert(reminders).values(reminder).returning().get();

  const replies = await run(
    Reflect.get(AdminRemindersCommand.prototype, 'chatInputRun'),
    {
      // Members are not looked up, so people who left are found too.
      guild: { id: 'g' },
      options: {
        getInteger: () => id,
        getUser: () => ({ id: 'u', tag: 'user' }),
      },
    },
  );

  assert.match(replies[0] ?? '', DELETED_REPLY);
  assert.equal(db.select().from(reminders).all().length, 0);
});

test('keeps the lockdown reason when the prompt is closed', async () => {
  const handle: unknown = Reflect.get(
    LockdownCommand.prototype,
    'handleReasonButton',
  );
  assert.ok(typeof handle === 'function');
  const selections = { reason: 'raid' };
  const submit = async (answer: string | undefined) => {
    await Reflect.apply(
      handle,
      { promptReason: () => Promise.resolve(answer) },
      [{ isButton: () => true }, selections],
    );
  };

  await submit(undefined);
  assert.deepEqual(selections, { reason: 'raid' });

  await submit('spam');
  assert.deepEqual(selections, { reason: 'spam' });

  await submit('');
  assert.deepEqual(selections, {});
});
