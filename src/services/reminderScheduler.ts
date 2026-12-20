import type { Client } from 'discord.js';

import { eq, lte } from 'drizzle-orm';

import { CHECK_INTERVAL } from '@/constants/reminder.js';

import { db } from '../db/index.js';
import { reminders } from '../db/schema.js';
import { logger } from '../logger/index.js';

const processReminders = async (client: Client) => {
  const dueReminders = await db
    .select()
    .from(reminders)
    .where(lte(reminders.remindAt, new Date()));

  for (const reminder of dueReminders) {
    try {
      if (reminder.guildId === null) {
        const user = await client.users.fetch(reminder.userId);
        await user.send({ content: `🔔 Reminder:\n> ${reminder.message}` });
      } else {
        const channel = await client.channels.fetch(reminder.channelId);

        if (channel?.isSendable()) {
          await channel.send({
            allowedMentions: { users: [reminder.userId] },
            content: `🔔 <@${reminder.userId}> Reminder:\n> ${reminder.message}`,
          });
        }
      }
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
