import {
  type ActionRowBuilder,
  type ButtonBuilder,
  type Client,
  time,
  TimestampStyles,
} from 'discord.js';
import { eq, lt, lte } from 'drizzle-orm';

import { buildSnoozeButtons } from '@/components/reminder.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  CHECK_INTERVAL,
  LATE_THRESHOLD,
  RECURRENCE_LABELS,
  type ReminderRecurrence,
  SNOOZE_WINDOW,
} from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { deliveredReminders, type Reminder, reminders } from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { truncateText } from '@/utils/messages.js';
import { nextOccurrence } from '@/utils/recurrence.js';

// Builds the reminder message, cutting the quoted text so the whole message,
// prefix and notes included, fits within Discord's limit.
const buildContent = (prefix: string, text: string, notes: string) =>
  `${prefix}${truncateText(
    `> ${text.replaceAll('\n', '\n> ')}`,
    MAX_MESSAGE_LENGTH - prefix.length - notes.length,
  )}${notes}`;

const deliverReminder = async (
  client: Client,
  reminder: Reminder,
  components: Array<ActionRowBuilder<ButtonBuilder>>,
) => {
  // Reminders that come due while the bot is offline are sent late; say so.
  const late =
    Date.now() - reminder.remindAt.getTime() > LATE_THRESHOLD
      ? `\n-# Sent late: this was due ${time(reminder.remindAt, TimestampStyles.RelativeTime)}.`
      : '';
  const repeats =
    reminder.recurrence === null
      ? ''
      : `\n-# Repeats ${RECURRENCE_LABELS[reminder.recurrence]}.`;

  if (reminder.guildId !== null) {
    try {
      const channel = await client.channels.fetch(reminder.channelId);

      if (channel?.isSendable()) {
        await channel.send({
          allowedMentions: { users: [reminder.userId] },
          components,
          content: buildContent(
            `🔔 <@${reminder.userId}> Reminder:\n`,
            reminder.message,
            `${late}${repeats}`,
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
    components,
    content: buildContent(
      '🔔 Reminder:\n',
      reminder.message,
      `${late}${repeats}${fallback}`,
    ),
  });
};

// The next time a repeating reminder is due, or null if it cannot be worked
// out (for example, a timezone the runtime no longer knows).
const getNextRemindAt = (
  reminder: Reminder & { recurrence: ReminderRecurrence },
) => {
  try {
    return nextOccurrence(reminder, new Date());
  } catch (error) {
    logger.error(`Failed to reschedule reminder ${reminder.id}:`, error);
    return null;
  }
};

const processReminder = async (client: Client, reminder: Reminder) => {
  // Kept so that the delivered reminder can be snoozed.
  const delivered = db
    .insert(deliveredReminders)
    .values({
      channelId: reminder.channelId,
      guildId: reminder.guildId,
      message: reminder.message,
      userId: reminder.userId,
    })
    .returning({ id: deliveredReminders.id })
    .get();

  try {
    await deliverReminder(client, reminder, [buildSnoozeButtons(delivered.id)]);
  } catch (error) {
    logger.error(`Failed to send reminder ${reminder.id}:`, error);
    db.delete(deliveredReminders)
      .where(eq(deliveredReminders.id, delivered.id))
      .run();
  }

  const remindAt =
    reminder.recurrence === null
      ? null
      : getNextRemindAt({ ...reminder, recurrence: reminder.recurrence });

  // One-off reminders, and repeats that cannot be rescheduled (which would
  // otherwise be sent again on every check), are removed.
  if (remindAt === null) {
    db.delete(reminders).where(eq(reminders.id, reminder.id)).run();
  } else {
    db.update(reminders)
      .set({ remindAt })
      .where(eq(reminders.id, reminder.id))
      .run();
  }
};

const processReminders = async (client: Client) => {
  const dueReminders = await db
    .select()
    .from(reminders)
    .where(lte(reminders.remindAt, new Date()));

  try {
    for (const reminder of dueReminders) {
      await processReminder(client, reminder);
    }
  } finally {
    // Delivered reminders can only be snoozed for a while.
    db.delete(deliveredReminders)
      .where(
        lt(
          deliveredReminders.deliveredAt,
          new Date(Date.now() - SNOOZE_WINDOW),
        ),
      )
      .run();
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
