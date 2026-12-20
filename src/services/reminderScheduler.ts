import { type Client, time, TimestampStyles } from 'discord.js';
import { eq, lte } from 'drizzle-orm';

import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import { CHECK_INTERVAL, LATE_THRESHOLD } from '@/constants/reminder.js';
import { truncateText } from '@/utils/messages.js';

import { db } from '../db/index.js';
import { type Reminder, reminders } from '../db/schema.js';
import { logger } from '../logger/index.js';

// Builds the reminder message, cutting the quoted text so the whole message,
// prefix and notes included, fits within Discord's limit.
const buildContent = (prefix: string, text: string, notes: string) =>
  `${prefix}${truncateText(
    `> ${text.replaceAll('\n', '\n> ')}`,
    MAX_MESSAGE_LENGTH - prefix.length - notes.length,
  )}${notes}`;

const deliverReminder = async (client: Client, reminder: Reminder) => {
  // Reminders that come due while the bot is offline are sent late; say so.
  const late =
    Date.now() - reminder.remindAt.getTime() > LATE_THRESHOLD
      ? `\n-# Sent late: this was due ${time(reminder.remindAt, TimestampStyles.RelativeTime)}.`
      : '';

  if (reminder.guildId !== null) {
    try {
      const channel = await client.channels.fetch(reminder.channelId);

      if (channel?.isSendable()) {
        await channel.send({
          allowedMentions: { users: [reminder.userId] },
          content: buildContent(
            `🔔 <@${reminder.userId}> Reminder:\n`,
            reminder.message,
            late,
          ),
        });

        return;
      }
    } catch (error) {
      logger.warn(
        `Failed to send reminder ${reminder.id} in channel ${reminder.channelId}, falling back to DM:`,
        error,
      );
    }
  }

  // DM reminders, and channel reminders that can no longer be posted there.
  const fallback =
    reminder.guildId === null
      ? ''
      : `\n-# Sent here because I couldn't post in <#${reminder.channelId}>.`;
  const user = await client.users.fetch(reminder.userId);

  await user.send({
    content: buildContent(
      '🔔 Reminder:\n',
      reminder.message,
      `${late}${fallback}`,
    ),
  });
};

const processReminders = async (client: Client) => {
  const dueReminders = await db
    .select()
    .from(reminders)
    .where(lte(reminders.remindAt, new Date()));

  for (const reminder of dueReminders) {
    try {
      await deliverReminder(client, reminder);
    } catch (error) {
      logger.error(`Failed to send reminder ${reminder.id}:`, error);
    }

    await db.delete(reminders).where(eq(reminders.id, reminder.id));
  }
};

// Each run is scheduled only after the previous one finishes, so a slow run
// can never overlap the next one and send the same reminder twice.
// The returned function stops the scheduler and resolves once any run in
// progress has finished, so shutdown never interrupts a reminder mid-send.
export const startReminderScheduler = (client: Client) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let currentRun: Promise<void> = Promise.resolve();

  const tick = async () => {
    try {
      await processReminders(client);
    } catch (error) {
      logger.error('Failed to process reminders:', error);
    }

    if (!stopped) {
      timer = setTimeout(() => {
        currentRun = tick();
      }, CHECK_INTERVAL);
    }
  };

  currentRun = tick();

  return async () => {
    stopped = true;
    clearTimeout(timer);
    await currentRun;
  };
};
