import { time, TimestampStyles } from 'discord.js';
import { eq } from 'drizzle-orm';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  MAX_REMINDERS_PER_USER,
  RECURRENCE_LABELS,
  type ReminderRecurrence,
} from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { type Reminder, reminders } from '@/db/schema.js';
import { getUserTimeZone } from '@/services/userSettings.js';
import { truncateText } from '@/utils/messages.js';
import { hasClockTime, parseReminderTime } from '@/utils/timezone.js';

export const getUserReminders = (userId: string) =>
  db
    .select()
    .from(reminders)
    .where(eq(reminders.userId, userId))
    .orderBy(reminders.remindAt)
    .all();

// Reads when to send a reminder, or explains why that is not possible.
export const readWhen = (when: string, timeZone: string | undefined) => {
  const date = parseReminderTime(when, new Date(), timeZone);

  if (date === null) {
    return {
      error: `❌ I couldn't understand "${when}". Try something like "in 2 hours", "tomorrow at 3pm", or "next monday".`,
    };
  }

  return date.getTime() <= Date.now()
    ? { error: '❌ The reminder time must be in the future.' }
    : { date };
};

// Confirms a new or changed reminder. `when` is the time as the user wrote it.
export const buildConfirmation = (
  { message, recurrence, remindAt }: Reminder,
  {
    intro,
    timeZone,
    when,
  }: {
    intro: string;
    timeZone: string | undefined;
    when: null | string;
  },
) => {
  const relative = time(remindAt, TimestampStyles.RelativeTime);
  const full = time(remindAt, TimestampStyles.LongDateShortTime);
  // Only clock times ("at 3pm") depend on the timezone, not "in 2 hours".
  const tip =
    timeZone === undefined && when !== null && hasClockTime(when)
      ? '\n-# Times are read in the server timezone. Set yours with `/reminder timezone`.'
      : '';
  const repeats =
    recurrence === null ? '' : `, then ${RECURRENCE_LABELS[recurrence]}`;
  const prefix = `✅ ${intro} ${relative} (${full})${repeats}:\n`;
  const quote = truncateText(
    `> ${message.replaceAll('\n', '\n> ')}`,
    MAX_MESSAGE_LENGTH - prefix.length - tip.length,
  );

  return `${prefix}${quote}${tip}`;
};

// Saves a new reminder, unless the time makes no sense or the user has too many.
// Returns what to tell the user either way.
export const createReminder = ({
  channelId,
  guildId,
  intro = "I'll remind you",
  message,
  recurrence,
  userId,
  when,
}: {
  channelId: string;
  // Null to send it in a DM.
  guildId: null | string;
  intro?: string;
  message: string;
  recurrence?: ReminderRecurrence | undefined;
  userId: string;
  when: string;
}): { content: string; isCreated: boolean } => {
  const timeZone = getUserTimeZone(userId);
  const { date, error } = readWhen(when, timeZone);

  if (date === undefined) return { content: error, isCreated: false };

  if (getUserReminders(userId).length >= MAX_REMINDERS_PER_USER) {
    return {
      content: `❌ You can have at most ${MAX_REMINDERS_PER_USER} reminders. Delete one with \`/reminder delete\` first.`,
      isCreated: false,
    };
  }

  const reminder = db
    .insert(reminders)
    .values({
      channelId,
      guildId,
      message,
      recurrence: recurrence ?? null,
      recurrenceAnchor: recurrence === undefined ? null : date,
      remindAt: date,
      timezone: timeZone ?? null,
      userId,
    })
    .returning()
    .get();

  return {
    content: buildConfirmation(reminder, { intro, timeZone, when }),
    isCreated: true,
  };
};
