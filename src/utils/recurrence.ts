import {
  REMINDER_RECURRENCE,
  type ReminderRecurrence,
} from '@/constants/reminder.js';
import { getTimeZoneOffset } from '@/utils/timezone.js';

const DAY = 24 * 60 * 60 * 1_000;
const MINUTE = 60 * 1_000;

const serverTimeZone = () =>
  new Intl.DateTimeFormat().resolvedOptions().timeZone;

// The wall-clock time in a timezone, as a Date whose UTC fields hold it.
const toLocal = (date: Date, timeZone: string) =>
  new Date(date.getTime() + getTimeZoneOffset(timeZone, date) * MINUTE);

// The moment a wall-clock time (held in UTC fields) happens in a timezone.
const fromLocal = (local: Date, timeZone: string) => {
  const guess = new Date(
    local.getTime() - getTimeZoneOffset(timeZone, local) * MINUTE,
  );

  return new Date(
    local.getTime() - getTimeZoneOffset(timeZone, guess) * MINUTE,
  );
};

// The next month, on the given day of the month, or the last day of months
// that are shorter (31 -> Feb 28).
const addMonth = (local: Date, dayOfMonth: number) => {
  const next = new Date(local);

  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate();
  next.setUTCDate(Math.min(dayOfMonth, lastDay));

  return next;
};

const advance = (
  local: Date,
  recurrence: ReminderRecurrence,
  dayOfMonth: number,
) => {
  switch (recurrence) {
    case REMINDER_RECURRENCE.Daily:
      return new Date(local.getTime() + DAY);
    case REMINDER_RECURRENCE.Monthly:
      return addMonth(local, dayOfMonth);
    case REMINDER_RECURRENCE.Weekdays: {
      let next = new Date(local.getTime() + DAY);

      while (next.getUTCDay() === 0 || next.getUTCDay() === 6) {
        next = new Date(next.getTime() + DAY);
      }

      return next;
    }
    case REMINDER_RECURRENCE.Weekly:
      return new Date(local.getTime() + 7 * DAY);
    default:
      return new Date(local.getTime() + DAY);
  }
};

// The next time a repeating reminder is due after `now`, keeping its time of
// day in its timezone (or the server's) across daylight saving changes.
// Occurrences are counted from the first one, so a time moved by a clock change
// (2:30 on a day that skips from 2:00 to 3:00) does not move the ones after it.
// Occurrences missed while the bot was offline are skipped.
export const nextOccurrence = (
  {
    recurrence,
    recurrenceAnchor,
    remindAt,
    timezone,
  }: {
    recurrence: ReminderRecurrence;
    recurrenceAnchor: Date | null;
    remindAt: Date;
    timezone: null | string;
  },
  now: Date,
) => {
  const timeZone = timezone ?? serverTimeZone();
  let local = toLocal(recurrenceAnchor ?? remindAt, timeZone);
  const dayOfMonth = local.getUTCDate();
  let next = remindAt;

  while (next.getTime() <= now.getTime()) {
    local = advance(local, recurrence, dayOfMonth);

    // UTC offsets are under a day, so earlier times have certainly passed;
    // skipping their conversion keeps long-running reminders fast.
    if (local.getTime() > now.getTime() - DAY) {
      next = fromLocal(local, timeZone);
    }
  }

  return next;
};
