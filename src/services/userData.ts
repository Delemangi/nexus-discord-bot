import { OverwriteType } from 'discord.js';
import { and, eq } from 'drizzle-orm';

import { MODERATION_TYPE } from '@/constants/moderation.js';
import { db } from '@/db/index.js';
import {
  deliveredReminders,
  lockdownOverwrites,
  lockdownSessions,
  moderationActions,
  reminders,
  starboardMessages,
  temporaryVoiceChannels,
  tickets,
  userSettings,
} from '@/db/schema.js';

// What is stored about someone, for them to read. Other people are left out, and
// so are the reasons of anything but warnings, which were not written for them.
export const exportUserData = (userId: string) => ({
  deliveredReminders: db
    .select()
    .from(deliveredReminders)
    .where(eq(deliveredReminders.userId, userId))
    .all(),
  // Their own permissions in channels, which the end of a lockdown restores.
  lockdownPermissions: db
    .select()
    .from(lockdownOverwrites)
    .where(
      and(
        eq(lockdownOverwrites.overwriteType, OverwriteType.Member),
        eq(lockdownOverwrites.overwriteId, userId),
      ),
    )
    .all(),
  lockdowns: db
    .select({
      createdAt: lockdownSessions.createdAt,
      endsAt: lockdownSessions.endsAt,
      guildId: lockdownSessions.guildId,
      reason: lockdownSessions.reason,
      type: lockdownSessions.type,
    })
    .from(lockdownSessions)
    .where(eq(lockdownSessions.userId, userId))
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
  moderationActionsTaken: db
    .select({
      createdAt: moderationActions.createdAt,
      guildId: moderationActions.guildId,
      type: moderationActions.type,
    })
    .from(moderationActions)
    .where(eq(moderationActions.moderatorId, userId))
    .all(),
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
  temporaryVoiceChannels: db
    .select()
    .from(temporaryVoiceChannels)
    .where(eq(temporaryVoiceChannels.ownerId, userId))
    .all(),
  tickets: db.select().from(tickets).where(eq(tickets.userId, userId)).all(),
});

// Deletes what belongs to someone themselves. The rest, such as their moderation
// history and starboard posts, belongs to the servers.
export const deleteUserData = (userId: string) => {
  db.transaction((tx) => {
    for (const table of [deliveredReminders, reminders, userSettings]) {
      tx.delete(table).where(eq(table.userId, userId)).run();
    }
  });
};
