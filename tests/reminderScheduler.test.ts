import {
  type Client,
  DiscordAPIError,
  HTTPError,
  PermissionFlagsBits,
} from 'discord.js';
import { eq } from 'drizzle-orm';
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

import { db } from '@/db/index.js';
import {
  deliveredReminders,
  type NewReminder,
  reminders,
} from '@/db/schema.js';
import { startReminderScheduler } from '@/services/reminderScheduler.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const CANNOT_WRITE_NOTE = /because you can't write in <#c>/u;
const FALLBACK_NOTE = /couldn't post in <#gone>/u;
const QUOTED_LINES = /^🔔 <@u> Reminder:\n> a\n> a\n/u;
const LATE_NOTE = /Sent late/u;
const REPEATS_NOTE = /Repeats every day/u;

type Sent = { content: string; to: string };

const unknownChannel = () =>
  new DiscordAPIError(
    { code: 10_003, message: 'Unknown Channel' },
    10_003,
    404,
    'GET',
    '',
    {},
  );

const unknownMember = () =>
  new DiscordAPIError(
    { code: 10_007, message: 'Unknown Member' },
    10_007,
    404,
    'GET',
    '',
    {},
  );

const serverError = () =>
  new HTTPError(503, 'Service Unavailable', 'POST', '', {});

// Number of action rows sent with each message, in order.
const componentCounts: number[] = [];

// Fakes return plain values: the code under test awaits them either way.
const createClient = (
  sent: Sent[],
  options: {
    beforeSend?: (channelId: string) => Promise<void>;
    channelError?: () => Error;
    dmError?: () => Error;
    failingChannel?: string;
    isReadOnly?: boolean;
    memberError?: () => Error;
    onSend?: () => void;
    sendDelay?: number;
  } = {},
) =>
  ({
    channels: {
      fetch: (id: string) => {
        if (id === options.failingChannel) {
          throw (options.channelError ?? unknownChannel)();
        }

        return {
          isDMBased: () => false,
          isSendable: () => true,
          isThread: () => false,
          permissionsFor: () => ({
            has: (permission: bigint) =>
              options.isReadOnly !== true ||
              permission !== PermissionFlagsBits.SendMessages,
          }),
          send: async ({
            components,
            content,
          }: {
            components: unknown[];
            content: string;
          }) => {
            await sleep(options.sendDelay ?? 0);
            await options.beforeSend?.(id);
            options.onSend?.();
            sent.push({ content, to: `channel:${id}` });
            componentCounts.push(components.length);
          },
        };
      },
    },
    guilds: {
      cache: new Map([
        [
          'g',
          {
            available: true,
            members: {
              fetch: () => {
                if (options.memberError) throw options.memberError();

                return {};
              },
            },
          },
        ],
      ]),
    },
    users: {
      fetch: (id: string) => ({
        send: ({ content }: { content: string }) => {
          if (options.dmError) throw options.dmError();

          sent.push({ content, to: `dm:${id}` });
        },
      }),
    },
  }) as unknown as Client;

const addReminder = (values: Partial<NewReminder> = {}) => {
  db.insert(reminders)
    .values({
      channelId: 'c',
      guildId: 'g',
      message: 'hello',
      remindAt: new Date(Date.now() - 1_000),
      userId: 'u',
      ...values,
    })
    .run();
};

// Starting the scheduler runs one pass at once; stopping it waits for it.
const runOnce = async (client: Client) => {
  const stop = startReminderScheduler(client);
  await stop();
};

const onlySent = (sent: Sent[]) => {
  assert.equal(sent.length, 1);
  const [first] = sent;
  assert.ok(first);

  return first;
};

beforeEach(() => {
  db.delete(reminders).run();
  db.delete(deliveredReminders).run();
  componentCounts.length = 0;
});

test('sends due reminders once and deletes them', async () => {
  const sent: Sent[] = [];
  addReminder();
  addReminder({ remindAt: new Date(Date.now() + 60_000) });

  await runOnce(createClient(sent));

  assert.deepEqual(onlySent(sent), {
    content: '🔔 <@u> Reminder:\n> hello',
    to: 'channel:c',
  });
  assert.equal(db.select().from(reminders).all().length, 1);
});

test('deletes server reminders of people who left', async () => {
  const sent: Sent[] = [];
  addReminder();
  addReminder({ recurrence: 'daily', timezone: 'UTC' });
  addReminder({ guildId: null });

  await runOnce(createClient(sent, { memberError: unknownMember }));

  assert.equal(onlySent(sent).to, 'dm:u');
  assert.equal(db.select().from(reminders).all().length, 0);
});

test('keeps a new time given while the owner is looked up', async () => {
  const sent: Sent[] = [];
  addReminder();
  const memberError = () => {
    db.update(reminders)
      .set({ remindAt: new Date(Date.now() + 3_600_000) })
      .run();

    return unknownMember();
  };

  await runOnce(createClient(sent, { memberError }));

  assert.equal(sent.length, 0);
  assert.equal(db.select().from(reminders).all().length, 1);
});

test('still sends reminders when their owner cannot be looked up', async () => {
  const sent: Sent[] = [];
  addReminder();

  await runOnce(createClient(sent, { memberError: serverError }));

  assert.equal(onlySent(sent).to, 'channel:c');
});

test('stopping waits for a send in progress', async () => {
  const sent: Sent[] = [];
  addReminder();

  await runOnce(createClient(sent, { sendDelay: 200 }));

  onlySent(sent);
  assert.equal(db.select().from(reminders).all().length, 0);
});

test('falls back to a DM when the channel cannot be posted in', async () => {
  const sent: Sent[] = [];
  addReminder({ channelId: 'gone' });

  await runOnce(createClient(sent, { failingChannel: 'gone' }));

  const { content, to } = onlySent(sent);
  assert.equal(to, 'dm:u');
  assert.match(content, FALLBACK_NOTE);
});

test('quotes every line, notes late delivery and fits the message limit', async () => {
  const sent: Sent[] = [];
  addReminder({
    message: `${'a\n'.repeat(899)}a`,
    remindAt: new Date(Date.now() - 3_600_000),
  });

  await runOnce(createClient(sent));

  const { content } = onlySent(sent);
  assert.ok(content.length <= 2_000);
  assert.match(content, QUOTED_LINES);
  assert.match(content, LATE_NOTE);
});

test('sends to other channels while one is slow', async () => {
  const order: string[] = [];
  const sent: Sent[] = [];
  addReminder({ channelId: 'slow' });
  addReminder({ channelId: 'fast' });
  const client = createClient(sent, {
    beforeSend: async (id) => {
      order.push(`start ${id}`);
      await sleep(id === 'slow' ? 50 : 0);
      order.push(`end ${id}`);
    },
  });

  await runOnce(client);

  assert.deepEqual(order, ['start slow', 'start fast', 'end fast', 'end slow']);
  assert.equal(sent.length, 2);
});

test('keeps a delivered reminder for snoozing and offers snooze buttons', async () => {
  const sent: Sent[] = [];
  addReminder();

  await runOnce(createClient(sent));

  assert.deepEqual(componentCounts, [1]);
  assert.equal(db.select().from(deliveredReminders).all().length, 1);
});

test('reschedules repeating reminders instead of deleting them', async () => {
  const sent: Sent[] = [];
  // Timestamps are stored in whole seconds.
  const due = new Date(Math.floor(Date.now() / 1_000) * 1_000 - 1_000);
  addReminder({ recurrence: 'daily', remindAt: due, timezone: 'UTC' });

  await runOnce(createClient(sent));

  const [reminder] = db.select().from(reminders).all();
  assert.equal(
    reminder?.remindAt.getTime(),
    due.getTime() + 24 * 60 * 60 * 1_000,
  );
  assert.match(onlySent(sent).content, REPEATS_NOTE);
});

test('keeps a new time given while the reminder is being sent', async () => {
  const sent: Sent[] = [];
  const remindAt = new Date(Math.floor(Date.now() / 1_000) * 1_000 + 3_600_000);
  const onSend = () => {
    db.update(reminders).set({ remindAt }).run();
  };

  for (const recurrence of [null, 'daily'] as const) {
    addReminder({ recurrence, timezone: 'UTC' });
    await runOnce(createClient(sent, { onSend }));

    const [reminder] = db.select().from(reminders).all();
    assert.equal(reminder?.remindAt.getTime(), remindAt.getTime());
    db.delete(reminders).run();
  }

  assert.equal(sent.length, 2);
});

test('skips reminders moved or deleted while an earlier one is sent', async () => {
  const sent: Sent[] = [];
  const later = new Date(Date.now() + 3_600_000);
  addReminder({ message: 'first' });
  addReminder({ message: 'moved' });
  addReminder({ message: 'deleted' });
  const onSend = () => {
    db.update(reminders)
      .set({ remindAt: later })
      .where(eq(reminders.message, 'moved'))
      .run();
    db.delete(reminders).where(eq(reminders.message, 'deleted')).run();
  };

  await runOnce(createClient(sent, { onSend }));

  assert.ok(onlySent(sent).content.endsWith('first'));
  assert.deepEqual(
    db
      .select()
      .from(reminders)
      .all()
      .map(({ message }) => message),
    ['moved'],
  );
});

test('forgets the retry of a reminder given a new time', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const sent: Sent[] = [];
  addReminder();
  await runOnce(
    createClient(sent, { channelError: serverError, failingChannel: 'c' }),
  );

  // Due by the next check, long before the retry would be.
  db.update(reminders)
    .set({ message: 'changed', remindAt: new Date(Date.now() + 5_000) })
    .run();
  t.mock.timers.tick(10_000);
  await runOnce(createClient(sent));

  assert.ok(onlySent(sent).content.endsWith('changed'));
  assert.ok(
    db
      .select()
      .from(deliveredReminders)
      .all()
      .some(({ message }) => message === 'changed'),
  );
});

test('forgets delivered reminders once they can no longer be snoozed', async () => {
  db.insert(deliveredReminders)
    .values({
      channelId: 'c',
      deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1_000),
      message: 'old',
      userId: 'u',
    })
    .run();

  await runOnce(createClient([]));

  assert.equal(db.select().from(deliveredReminders).all().length, 0);
});

test('drops a repeat it cannot reschedule and still sends the rest', async () => {
  const sent: Sent[] = [];
  addReminder({
    message: 'broken',
    recurrence: 'daily',
    timezone: 'Mars/Base',
  });
  addReminder({ message: 'fine' });

  await runOnce(createClient(sent));

  assert.equal(sent.length, 2);
  assert.equal(db.select().from(reminders).all().length, 0);
});

test('tries again later after a temporary failure', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const sent: Sent[] = [];
  const failing = createClient(sent, {
    channelError: serverError,
    failingChannel: 'c',
  });
  const working = createClient(sent);
  addReminder();

  await runOnce(failing);
  // Too soon to try again.
  await runOnce(working);

  assert.equal(sent.length, 0);
  assert.equal(db.select().from(reminders).all().length, 1);

  t.mock.timers.tick(61_000);
  await runOnce(working);

  assert.equal(onlySent(sent).to, 'channel:c');
  assert.equal(db.select().from(reminders).all().length, 0);
  assert.equal(db.select().from(deliveredReminders).all().length, 1);
});

test('sends a DM once the channel has been failing for a day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const sent: Sent[] = [];
  const failing = createClient(sent, {
    channelError: serverError,
    failingChannel: 'gone',
  });
  addReminder({ channelId: 'gone' });

  await runOnce(failing);
  assert.equal(sent.length, 0);

  // Attempts just before the end of the day do not push the last one past it.
  t.mock.timers.tick(24 * 60 * 60 * 1_000 - 1_000);
  await runOnce(failing);
  assert.equal(sent.length, 0);

  t.mock.timers.tick(1_000);
  await runOnce(failing);

  const { content, to } = onlySent(sent);
  assert.equal(to, 'dm:u');
  assert.match(content, FALLBACK_NOTE);
  assert.equal(db.select().from(reminders).all().length, 0);
});

test('gives up on a reminder that keeps failing for a day', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });

  const failing = createClient([], {
    channelError: serverError,
    dmError: serverError,
    failingChannel: 'c',
  });
  addReminder();

  await runOnce(failing);
  assert.equal(db.select().from(reminders).all().length, 1);

  t.mock.timers.tick(24 * 60 * 60 * 1_000);
  await runOnce(failing);

  assert.equal(db.select().from(reminders).all().length, 0);
  assert.equal(db.select().from(deliveredReminders).all().length, 0);
});

test('sends a DM when the owner can no longer write in the channel', async () => {
  const sent: Sent[] = [];
  addReminder();

  await runOnce(createClient(sent, { isReadOnly: true }));

  const { content, to } = onlySent(sent);
  assert.equal(to, 'dm:u');
  assert.match(content, CANNOT_WRITE_NOTE);
});
