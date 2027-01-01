import { type BaseInteraction, time, TimestampStyles } from 'discord.js';
import { eq } from 'drizzle-orm';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  MAX_REMINDERS_PER_USER,
  RECURRENCE_LABELS,
  type ReminderRecurrence,
} from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { type Reminder, reminders } from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { getUserTimeZone } from '@/services/userSettings.js';
import { canWrite } from '@/utils/channels.js';
import { GENERIC_ERROR } from '@/utils/errors.js';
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

const fail = (content: string) => ({ content, isCreated: false });

// Saves a new reminder, unless the time makes no sense or the user has too many.
// Returns what to tell the user either way.
export const createReminder = async (
  interaction: BaseInteraction,
  {
    message,
    recurrence,
    when,
  }: {
    message: string;
    recurrence?: ReminderRecurrence | undefined;
    when: string;
  },
): Promise<{ content: string; isCreated: boolean }> => {
  const { channelId, guildId, user } = interaction;

  if (channelId === null) return fail(GENERIC_ERROR);

  const timeZone = getUserTimeZone(user.id);
  const { date, error } = readWhen(when, timeZone);

  if (date === undefined) return fail(error);

  // Reminders must not let people post where they cannot write themselves.
  let isMovedToDm: boolean;

  try {
    isMovedToDm = guildId !== null && !(await canWrite(interaction));
  } catch (channelError) {
    logger.warn(`Failed to look up channel ${channelId}:`, channelError);

    return fail(GENERIC_ERROR);
  }

  if (getUserReminders(user.id).length >= MAX_REMINDERS_PER_USER) {
    return fail(
      `❌ You can have at most ${MAX_REMINDERS_PER_USER} reminders. Delete one with \`/reminder delete\` first.`,
    );
  }

  const reminder = db
    .insert(reminders)
    .values({
      channelId,
      // Reminders without a server are sent in a DM.
      guildId: isMovedToDm ? null : guildId,
      message,
      recurrence: recurrence ?? null,
      recurrenceAnchor: recurrence === undefined ? null : date,
      remindAt: date,
      timezone: timeZone ?? null,
      userId: user.id,
    })
    .returning()
    .get();

  const content = buildConfirmation(reminder, {
    intro: isMovedToDm
      ? "You can't write in this channel, so make sure you accept DMs from this server. I'll send you one"
      : "I'll remind you",
    timeZone,
    when,
  });

  return { content, isCreated: true };
};
