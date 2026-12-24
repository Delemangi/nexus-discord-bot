import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';

import { REMINDER_RECURRENCE } from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { deliveredReminders, reminders } from '@/db/schema.js';
import { snoozeDeliveredReminder } from '@/services/reminderSnooze.js';
import { nextOccurrence } from '@/utils/recurrence.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

const SKOPJE = 'Europe/Skopje';
// Friday 26 March 2027, 9:00 in Skopje (CET); DST starts on Sunday 28 March.
const FRIDAY_9AM = new Date('2027-03-26T08:00:00Z');

const nextAt = (
  recurrence: (typeof REMINDER_RECURRENCE)[keyof typeof REMINDER_RECURRENCE],
  remindAt: Date,
  now: Date,
) =>
  nextOccurrence(
    { recurrence, recurrenceAnchor: null, remindAt, timezone: SKOPJE },
    now,
  ).toISOString();

describe('nextOccurrence', () => {
  test('keeps the time of day across a DST change', () => {
    assert.equal(
      nextAt(
        REMINDER_RECURRENCE.Daily,
        FRIDAY_9AM,
        new Date('2027-03-27T09:00:00Z'),
      ),
      '2027-03-28T07:00:00.000Z',
    );
  });

  test('skips weekends for weekday reminders', () => {
    assert.equal(
      nextAt(REMINDER_RECURRENCE.Weekdays, FRIDAY_9AM, FRIDAY_9AM),
      '2027-03-29T07:00:00.000Z',
    );
  });

  test('repeats weekly and monthly, clamping to shorter months', () => {
    assert.equal(
      nextAt(REMINDER_RECURRENCE.Weekly, FRIDAY_9AM, FRIDAY_9AM),
      '2027-04-02T07:00:00.000Z',
    );

    const january31 = new Date('2027-01-31T08:00:00Z');

    assert.equal(
      nextAt(REMINDER_RECURRENCE.Monthly, january31, january31),
      '2027-02-28T08:00:00.000Z',
    );
  });

  test('returns to the anchor day after a shorter month', () => {
    const january31 = new Date('2027-01-31T08:00:00Z');

    assert.equal(
      nextOccurrence(
        {
          recurrence: REMINDER_RECURRENCE.Monthly,
          recurrenceAnchor: january31,
          remindAt: new Date('2027-02-28T08:00:00Z'),
          timezone: SKOPJE,
        },
        new Date('2027-02-28T08:00:00Z'),
      ).toISOString(),
      '2027-03-31T07:00:00.000Z',
    );
  });

  test('returns to its time after a day that skipped it', () => {
    // 2:30 does not exist in Skopje on 28 March 2027, so it is sent at 3:30.
    const anchor = new Date('2027-03-26T01:30:00Z');
    const moved = new Date('2027-03-28T01:30:00Z');

    assert.equal(
      nextOccurrence(
        {
          recurrence: REMINDER_RECURRENCE.Daily,
          recurrenceAnchor: anchor,
          remindAt: moved,
          timezone: SKOPJE,
        },
        moved,
      ).toISOString(),
      '2027-03-29T00:30:00.000Z',
    );
  });

  test('skips occurrences missed while offline', () => {
    assert.equal(
      nextAt(
        REMINDER_RECURRENCE.Daily,
        FRIDAY_9AM,
        new Date('2027-04-10T12:00:00Z'),
      ),
      '2027-04-11T07:00:00.000Z',
    );
  });
});

const deliver = () =>
  db
    .insert(deliveredReminders)
    .values({ channelId: 'c', guildId: 'g', message: 'stretch', userId: 'u' })
    .returning({ id: deliveredReminders.id })
    .get().id;

describe('snoozeDeliveredReminder', () => {
  beforeEach(() => {
    db.delete(reminders).run();
    db.delete(deliveredReminders).run();
  });

  test('creates a one-off reminder, once, for the owner only', () => {
    const id = deliver();

    assert.equal(
      snoozeDeliveredReminder(id, 'someone-else', 10).status,
      'not-owner',
    );

    const before = Date.now();
    const result = snoozeDeliveredReminder(id, 'u', 10);

    assert.ok(result.status === 'snoozed');
    assert.ok(result.remindAt.getTime() >= before + 10 * 60 * 1_000);
    assert.deepEqual(
      db
        .select({
          message: reminders.message,
          recurrence: reminders.recurrence,
        })
        .from(reminders)
        .all(),
      [{ message: 'stretch', recurrence: null }],
    );

    assert.equal(snoozeDeliveredReminder(id, 'u', 10).status, 'expired');
  });

  test('refuses reminders delivered too long ago', () => {
    const id = db
      .insert(deliveredReminders)
      .values({
        channelId: 'c',
        deliveredAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1_000),
        message: 'old',
        userId: 'u',
      })
      .returning({ id: deliveredReminders.id })
      .get().id;

    assert.equal(snoozeDeliveredReminder(id, 'u', 10).status, 'expired');
  });
});
