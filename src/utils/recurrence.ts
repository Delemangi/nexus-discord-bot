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

const addMonth = (local: Date) => {
  const next = new Date(local);
  const day = local.getUTCDate();

  // Clamp to the last day of shorter months (Jan 31 -> Feb 28).
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const lastDay = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));

  return next;
};

const advance = (local: Date, recurrence: ReminderRecurrence) => {
  switch (recurrence) {
    case REMINDER_RECURRENCE.Daily:
      return new Date(local.getTime() + DAY);
    case REMINDER_RECURRENCE.Monthly:
      return addMonth(local);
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
// Occurrences missed while the bot was offline are skipped.
export const nextOccurrence = (
  {
    recurrence,
    remindAt,
    timezone,
  }: {
    recurrence: ReminderRecurrence;
    remindAt: Date;
    timezone: null | string;
  },
  now: Date,
) => {
  const timeZone = timezone ?? serverTimeZone();
  let local = toLocal(remindAt, timeZone);
  let next = remindAt;

  while (next.getTime() <= now.getTime()) {
    local = advance(local, recurrence);
    next = fromLocal(local, timeZone);
  }

  return next;
};
