import {
  type ActionRowBuilder,
  type ButtonBuilder,
  type Client,
  type GuildMember,
  time,
  TimestampStyles,
} from 'discord.js';
import { and, eq, lt, lte } from 'drizzle-orm';

import { buildSnoozeButtons } from '@/components/reminder.js';
import { MAX_MESSAGE_LENGTH } from '@/constants/discord.js';
import {
  CHECK_INTERVAL,
  LATE_THRESHOLD,
  MAX_PARALLEL_CHANNELS,
  RECURRENCE_LABELS,
  type ReminderRecurrence,
  RETRY_BASE_DELAY,
  RETRY_MAX_DELAY,
  RETRY_WINDOW,
  SNOOZE_WINDOW,
} from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { deliveredReminders, type Reminder, reminders } from '@/db/schema.js';
import { logger } from '@/logger/index.js';
import { canMemberWrite, fetchMember } from '@/utils/channels.js';
import { isTemporaryError } from '@/utils/errors.js';
import { startLoop } from '@/utils/loop.js';
import { truncateText } from '@/utils/messages.js';
import { createPool, type Pool } from '@/utils/pool.js';
import { nextOccurrence } from '@/utils/recurrence.js';

type Retry = {
  attempts: number;
  deliveredId: number;
  firstFailedAt: number;
  nextAttemptAt: number;
  // When the reminder was due; it may have been given a new time since.
  remindAt: number;
};

// Reminders whose delivery failed for a temporary reason, by reminder ID. Kept
// in memory only: after a restart they are simply tried again at once.
const retries = new Map<number, Retry>();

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
  {
    components,
    isLastAttempt,
    owner,
  }: {
    components: Array<ActionRowBuilder<ButtonBuilder>>;
    isLastAttempt: boolean;
    owner: GuildMember | undefined;
  },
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

  // Lets Discord drop a retry of a message it received although the request
  // failed.
  const nonce = `${reminder.id}-${Math.floor(reminder.remindAt.getTime() / 1_000)}`;

  let problem = "I couldn't post";

  if (reminder.guildId !== null) {
    try {
      const channel = await client.channels.fetch(reminder.channelId);

      // Reminders must not let people post where they cannot write (any more).
      const isAllowed =
        channel === null ||
        owner === undefined ||
        canMemberWrite(channel, owner);

      if (!isAllowed) {
        problem = "you can't write";
      } else if (channel?.isSendable()) {
        await channel.send({
          allowedMentions: { users: [reminder.userId] },
          components,
          content: buildContent(
            `🔔 <@${reminder.userId}> Reminder:\n`,
            reminder.message,
            `${late}${repeats}`,
          ),
          enforceNonce: true,
          nonce,
        });

        return;
      }
    } catch (error) {
      // The channel may work again soon, so try it again later.
      if (!isLastAttempt && isTemporaryError(error)) throw error;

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
      : `\n-# Sent here because ${problem} in <#${reminder.channelId}>.`;
  const user = await client.users.fetch(reminder.userId);

  await user.send({
    components,
    content: buildContent(
      '🔔 Reminder:\n',
      reminder.message,
      `${late}${repeats}${fallback}`,
    ),
    enforceNonce: true,
    nonce,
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

// Saves the reminder as delivered, so that it can be snoozed, and returns its
// ID. Retries reuse the same row, so that the buttons of a message that did
// arrive keep working; null means it was already snoozed, so it arrived.
const saveDelivered = (reminder: Reminder, retry: Retry | undefined) => {
  if (retry !== undefined) {
    const { changes } = db
      .update(deliveredReminders)
      .set({ deliveredAt: new Date() })
      .where(eq(deliveredReminders.id, retry.deliveredId))
      .run();

    return changes > 0 ? retry.deliveredId : null;
  }

  return db
    .insert(deliveredReminders)
    .values({
      channelId: reminder.channelId,
      guildId: reminder.guildId,
      message: reminder.message,
      userId: reminder.userId,
    })
    .returning({ id: deliveredReminders.id })
    .get().id;
};

// Whether the reminder has been failing for too long to try it again.
const isLastRetry = (retry: Retry | undefined) =>
  retry !== undefined && Date.now() - retry.firstFailedAt >= RETRY_WINDOW;

// Plans another attempt after a temporary failure, the last one at the end of
// the retry window.
const scheduleRetry = (
  reminder: Reminder,
  deliveredId: number,
  retry: Retry | undefined,
) => {
  const now = Date.now();
  const attempts = (retry?.attempts ?? 0) + 1;
  const firstFailedAt = retry?.firstFailedAt ?? now;

  retries.set(reminder.id, {
    attempts,
    deliveredId,
    firstFailedAt,
    nextAttemptAt: Math.min(
      now + Math.min(RETRY_BASE_DELAY * 2 ** (attempts - 1), RETRY_MAX_DELAY),
      firstFailedAt + RETRY_WINDOW,
    ),
    remindAt: reminder.remindAt.getTime(),
  });
};

const processReminder = async (
  client: Client,
  reminder: Reminder,
  owner: GuildMember | undefined,
) => {
  const retry = retries.get(reminder.id);
  const isLastAttempt = isLastRetry(retry);
  const deliveredId = saveDelivered(reminder, retry);

  if (deliveredId !== null) {
    try {
      await deliverReminder(client, reminder, {
        components: [buildSnoozeButtons(deliveredId)],
        isLastAttempt,
        owner,
      });
    } catch (error) {
      if (!isLastAttempt && isTemporaryError(error)) {
        scheduleRetry(reminder, deliveredId, retry);
        logger.warn(
          `Failed to send reminder ${reminder.id}, trying again later:`,
          error,
        );
        return;
      }

      logger.error(`Failed to send reminder ${reminder.id}:`, error);
      db.delete(deliveredReminders)
        .where(eq(deliveredReminders.id, deliveredId))
        .run();
    }
  }

  retries.delete(reminder.id);

  const remindAt =
    reminder.recurrence === null
      ? null
      : getNextRemindAt({ ...reminder, recurrence: reminder.recurrence });

  // Reminders given a new time while they were being sent keep it.
  const isUnchanged = and(
    eq(reminders.id, reminder.id),
    eq(reminders.remindAt, reminder.remindAt),
  );

  // One-off reminders, and repeats that cannot be rescheduled (which would
  // otherwise be sent again on every check), are removed.
  if (remindAt === null) {
    db.delete(reminders).where(isUnchanged).run();
  } else {
    db.update(reminders).set({ remindAt }).where(isUnchanged).run();
  }
};

// The member of the server that the reminder belongs to, null if they have left
// it, or undefined if it is not for a server or that cannot be found out.
const fetchOwner = async (
  client: Client,
  { guildId, id, userId }: Reminder,
) => {
  const guild = guildId === null ? undefined : client.guilds.cache.get(guildId);

  // Without the server, its members cannot be looked up.
  if (guild?.available !== true) return undefined;

  try {
    return await fetchMember(guild, userId);
  } catch (error) {
    // Better to send a reminder too many than to lose one.
    logger.warn(`Failed to look up the owner of reminder ${id}:`, error);

    return undefined;
  }
};

// Deletes a due reminder whose owner left, unless it was given a new time in
// the meantime.
const deleteDueReminder = ({ id, remindAt }: Reminder) => {
  const { changes } = db
    .delete(reminders)
    .where(and(eq(reminders.id, id), eq(reminders.remindAt, remindAt)))
    .run();
  retries.delete(id);

  if (changes > 0) {
    logger.info(`Deleted reminder ${id}, as its owner left the server`);
  }
};

// Sends the due reminders of one channel, one after another.
const processChannel = async (client: Client, dueReminders: Reminder[]) => {
  for (const dueReminder of dueReminders) {
    const { id } = dueReminder;

    try {
      const owner = await fetchOwner(client, dueReminder);

      if (owner === null) {
        deleteDueReminder(dueReminder);
        continue;
      }

      // It may have been changed or deleted while earlier ones were being sent.
      const reminder = db
        .select()
        .from(reminders)
        .where(and(eq(reminders.id, id), lte(reminders.remindAt, new Date())))
        .get();

      if (reminder === undefined) continue;

      await processReminder(client, reminder, owner);
    } catch (error) {
      logger.error(`Failed to process reminder ${id}:`, error);
    }
  }
};

// Starts sending the due reminders. Channels are handled side by side, so that
// a busy or slow one does not delay the others; ones still being handled since
// an earlier check are left to finish.
const processReminders = (client: Client, pool: Pool) => {
  const dueReminders = db
    .select()
    .from(reminders)
    .where(lte(reminders.remindAt, new Date()))
    .orderBy(reminders.remindAt)
    .all();

  // Forget retries of reminders that were deleted or given a new time.
  const dueTimes = new Map(
    dueReminders.map(({ id, remindAt }) => [id, remindAt.getTime()]),
  );

  for (const [id, { remindAt }] of retries) {
    if (dueTimes.get(id) !== remindAt) retries.delete(id);
  }

  const ready = dueReminders.filter(
    ({ id }) => (retries.get(id)?.nextAttemptAt ?? 0) <= Date.now(),
  );

  const byChannel = Map.groupBy(ready, ({ channelId }) => channelId);

  for (const [channelId, channelReminders] of byChannel) {
    pool.add(channelId, async () => processChannel(client, channelReminders));
  }

  // Delivered reminders can only be snoozed for a while.
  db.delete(deliveredReminders)
    .where(
      lt(deliveredReminders.deliveredAt, new Date(Date.now() - SNOOZE_WINDOW)),
    )
    .run();
};

export const startReminderScheduler = (client: Client) => {
  const pool = createPool(MAX_PARALLEL_CHANNELS, 'Failed to send reminders:');
  const stop = startLoop(
    () => {
      processReminders(client, pool);
    },
    CHECK_INTERVAL,
    'Failed to process reminders:',
  );

  return async () => {
    await stop();
    await pool.idle();
  };
};
