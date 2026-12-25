import { and, eq } from 'drizzle-orm';

import type { ReminderRecurrence } from '@/constants/reminder.js';

import { db } from '@/db/index.js';
import { type Reminder, reminders } from '@/db/schema.js';

// What to change; anything left out stays as it is.
export type ReminderChanges = {
  message?: string;
  // Null to stop repeating.
  recurrence?: null | ReminderRecurrence;
  remindAt?: Date;
};

export type ReminderEditResult =
  | { reminder: Reminder; status: 'updated' }
  | { status: 'due' }
  | { status: 'not-found' };

// Changes a reminder of the user. `timeZone` is the user's current timezone,
// which a new time or repeat is kept in.
export const editReminder = (
  { id, timeZone, userId }: { id: number; timeZone?: string; userId: string },
  changes: ReminderChanges,
): ReminderEditResult => {
  const isOwnReminder = and(eq(reminders.id, id), eq(reminders.userId, userId));
  const current = db.select().from(reminders).where(isOwnReminder).get();

  if (current === undefined) return { status: 'not-found' };

  // It may be being sent right now, too late for other changes.
  if (
    changes.remindAt === undefined &&
    current.remindAt.getTime() <= Date.now()
  ) {
    return { status: 'due' };
  }

  const recurrence =
    changes.recurrence === undefined ? current.recurrence : changes.recurrence;
  const remindAt = changes.remindAt ?? current.remindAt;
  // Repeats are counted from their first time, so start again from the new one.
  const isRescheduled =
    changes.remindAt !== undefined || recurrence !== current.recurrence;

  const reminder = db
    .update(reminders)
    .set({
      message: changes.message ?? current.message,
      recurrence,
      remindAt,
      ...(isRescheduled && {
        recurrenceAnchor: recurrence === null ? null : remindAt,
        timezone: timeZone ?? null,
      }),
    })
    .where(isOwnReminder)
    .returning()
    .get();

  return reminder === undefined
    ? { status: 'not-found' }
    : { reminder, status: 'updated' };
};
