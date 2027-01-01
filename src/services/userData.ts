import { eq } from 'drizzle-orm';

import { MODERATION_TYPE } from '@/constants/moderation.js';
import { db } from '@/db/index.js';
import {
  deliveredReminders,
  moderationActions,
  reminders,
  starboardMessages,
  userSettings,
} from '@/db/schema.js';

// What is stored about someone, for them to read. Who moderated them is left
// out, and so are reasons that they were not told.
export const exportUserData = (userId: string) => ({
  deliveredReminders: db
    .select()
    .from(deliveredReminders)
    .where(eq(deliveredReminders.userId, userId))
    .all(),
  moderationActions: db
    .select()
    .from(moderationActions)
    .where(eq(moderationActions.userId, userId))
    .all()
    .map(({ createdAt, expiresAt, guildId, reason, type }) => ({
      createdAt,
      expiresAt,
      guildId,
      type,
      ...(type === MODERATION_TYPE.WARNING && { reason }),
    })),
  reminders: db
    .select()
    .from(reminders)
    .where(eq(reminders.userId, userId))
    .all(),
  settings: db
    .select()
    .from(userSettings)
    .where(eq(userSettings.userId, userId))
    .all(),
  starboardPosts: db
    .select()
    .from(starboardMessages)
    .where(eq(starboardMessages.authorId, userId))
    .all(),
});

// Deletes what belongs to someone themselves. Their moderation history and
// starboard posts belong to the servers.
export const deleteUserData = (userId: string) => {
  db.transaction((tx) => {
    for (const table of [deliveredReminders, reminders, userSettings]) {
      tx.delete(table).where(eq(table.userId, userId)).run();
    }
  });
};
