import { eq } from 'drizzle-orm';

import { SNOOZE_WINDOW } from '@/constants/reminder.js';
import { db } from '@/db/index.js';
import { deliveredReminders, reminders } from '@/db/schema.js';

export type SnoozeResult =
  | { remindAt: Date; status: 'snoozed' }
  | { status: 'expired' }
  | { status: 'not-owner' };

// Turns a delivered reminder into a new one-off reminder `minutes` from now.
// Each delivered reminder can be snoozed once, and only by its owner.
export const snoozeDeliveredReminder = (
  deliveredId: number,
  userId: string,
  minutes: number,
): SnoozeResult => {
  const delivered = db
    .select()
    .from(deliveredReminders)
    .where(eq(deliveredReminders.id, deliveredId))
    .get();

  if (
    delivered === undefined ||
    Date.now() - delivered.deliveredAt.getTime() > SNOOZE_WINDOW
  ) {
    return { status: 'expired' };
  }

  if (delivered.userId !== userId) {
    return { status: 'not-owner' };
  }

  const remindAt = new Date(Date.now() + minutes * 60 * 1_000);

  db.transaction((tx) => {
    tx.insert(reminders)
      .values({
        channelId: delivered.channelId,
        guildId: delivered.guildId,
        message: delivered.message,
        remindAt,
        userId: delivered.userId,
      })
      .run();
    tx.delete(deliveredReminders)
      .where(eq(deliveredReminders.id, deliveredId))
      .run();
  });

  return { remindAt, status: 'snoozed' };
};
