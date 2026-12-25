import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

import { db } from '@/db/index.js';
import { type NewReminder, reminders } from '@/db/schema.js';
import { editReminder } from '@/services/reminderEdit.js';

import { requireTestDatabase } from './helpers.js';

requireTestDatabase();

// Timestamps are stored in whole seconds.
const inHours = (hours: number) =>
  new Date((Math.floor(Date.now() / 1_000) + hours * 3_600) * 1_000);

const addReminder = (values: Partial<NewReminder> = {}) =>
  db
    .insert(reminders)
    .values({
      channelId: 'c',
      message: 'hello',
      remindAt: inHours(1),
      timezone: 'UTC',
      userId: 'u',
      ...values,
    })
    .returning()
    .get();

const saved = () => db.select().from(reminders).get();

const user = { timeZone: 'Europe/Skopje', userId: 'u' };

beforeEach(() => {
  db.delete(reminders).run();
});

test('changes only what is given', () => {
  const reminder = addReminder({
    recurrence: 'monthly',
    recurrenceAnchor: inHours(-1_000),
  });

  const result = editReminder(
    { ...user, id: reminder.id },
    // Choosing the same repeat again does not restart it.
    { message: 'changed', recurrence: 'monthly' },
  );

  assert.equal(result.status, 'updated');
  assert.deepEqual(saved(), { ...reminder, message: 'changed' });
});

test('counts repeats from the new time, in the current timezone', () => {
  const reminder = addReminder({
    recurrence: 'daily',
    recurrenceAnchor: inHours(-100),
  });
  const remindAt = inHours(5);

  editReminder({ ...user, id: reminder.id }, { remindAt });

  assert.deepEqual(saved(), {
    ...reminder,
    recurrenceAnchor: remindAt,
    remindAt,
    timezone: 'Europe/Skopje',
  });
});

test('starts and stops repeating', () => {
  const { id, remindAt } = addReminder();

  editReminder({ ...user, id }, { recurrence: 'weekly' });
  assert.equal(saved()?.recurrence, 'weekly');
  assert.deepEqual(saved()?.recurrenceAnchor, remindAt);

  editReminder({ ...user, id }, { recurrence: null });
  assert.equal(saved()?.recurrence, null);
  assert.equal(saved()?.recurrenceAnchor, null);
});

test('refuses reminders of others and ones being sent', () => {
  const { id } = addReminder({ remindAt: inHours(-1) });

  assert.deepEqual(
    editReminder({ id, userId: 'other' }, { message: 'changed' }),
    { status: 'not-found' },
  );
  assert.deepEqual(editReminder({ ...user, id }, { message: 'changed' }), {
    status: 'due',
  });
  assert.equal(saved()?.message, 'hello');

  assert.equal(
    editReminder({ ...user, id }, { remindAt: inHours(1) }).status,
    'updated',
  );
});
