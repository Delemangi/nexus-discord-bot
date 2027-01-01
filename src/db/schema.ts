import type { OverwriteType } from 'discord.js';

import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

import type { ModerationType } from '@/constants/moderation.js';
import type { ReminderRecurrence } from '@/constants/reminder.js';

export const reminders = sqliteTable('reminders', {
  channelId: text('channel_id').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  guildId: text('guild_id'),
  id: integer('id').primaryKey({ autoIncrement: true }),
  message: text('message').notNull(),
  // How the reminder repeats (see REMINDER_RECURRENCE); null for one-off.
  recurrence: text('recurrence').$type<ReminderRecurrence>(),
  // The first time a repeating reminder was due. Monthly repeats keep its day
  // of the month, so Jan 31 goes to Feb 28 and then back to Mar 31.
  recurrenceAnchor: integer('recurrence_anchor', { mode: 'timestamp' }),
  remindAt: integer('remind_at', { mode: 'timestamp' }).notNull(),
  // The timezone repeats keep their time of day in; null for the server's.
  timezone: text('timezone'),
  userId: text('user_id').notNull(),
});

export type NewReminder = typeof reminders.$inferInsert;
export type Reminder = typeof reminders.$inferSelect;

// Delivered reminders, kept for a while so that they can be snoozed.
export const deliveredReminders = sqliteTable('delivered_reminders', {
  channelId: text('channel_id').notNull(),
  deliveredAt: integer('delivered_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  guildId: text('guild_id'),
  id: integer('id').primaryKey({ autoIncrement: true }),
  message: text('message').notNull(),
  userId: text('user_id').notNull(),
});

export type DeliveredReminder = typeof deliveredReminders.$inferSelect;

export const guildConfig = sqliteTable('guild_config', {
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  guildId: text('guild_id').primaryKey(),
  // Where edited and deleted messages are posted; null for nowhere.
  messageLogChannelId: text('message_log_channel_id'),
  // Where moderation actions are posted; null for nowhere.
  modlogChannelId: text('modlog_channel_id'),
  starboardChannelId: text('starboard_channel_id'),
  // A Unicode emoji or a custom emoji as <:name:id>; null for ⭐.
  starboardEmoji: text('starboard_emoji'),
  starboardThreshold: integer('starboard_threshold').default(3),
  // The channel that tickets are private threads of; null for no tickets.
  ticketChannelId: text('ticket_channel_id'),
  // The role that answers tickets.
  ticketRoleId: text('ticket_role_id'),
  // Where the conversations of closed tickets are posted; null for nowhere.
  ticketTranscriptChannelId: text('ticket_transcript_channel_id'),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  // The voice channel that gives people their own; null for none.
  voiceHubChannelId: text('voice_hub_channel_id'),
});

export type GuildConfig = typeof guildConfig.$inferSelect;
export type NewGuildConfig = typeof guildConfig.$inferInsert;

export const starboardMessages = sqliteTable(
  'starboard_messages',
  {
    // Null for posts created before authors were recorded.
    authorId: text('author_id'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    // The emoji the post counts, kept when the server's emoji changes; null
    // for posts from before emojis were configurable (⭐).
    emoji: text('emoji'),
    guildId: text('guild_id').notNull(),
    id: integer('id').primaryKey({ autoIncrement: true }),
    originalChannelId: text('original_channel_id').notNull(),
    originalMessageId: text('original_message_id').notNull(),
    // The channel the post is in; null for posts from before it was recorded,
    // which are looked for in the current starboard channel.
    starboardChannelId: text('starboard_channel_id'),
    starboardMessageId: text('starboard_message_id').notNull(),
    starCount: integer('star_count').notNull().default(0),
  },
  (table) => [
    uniqueIndex('starboard_messages_guild_message_unique').on(
      table.guildId,
      table.originalMessageId,
    ),
  ],
);

export type NewStarboardMessage = typeof starboardMessages.$inferInsert;
export type StarboardMessage = typeof starboardMessages.$inferSelect;

export const lockdownSessions = sqliteTable('lockdown_sessions', {
  createdAt: integer('created_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  // When the lockdown ends by itself; null for only when deactivated.
  endsAt: integer('ends_at', { mode: 'timestamp' }),
  excludedCategories: text('excluded_categories', { mode: 'json' })
    .notNull()
    .$type<string[]>()
    .$defaultFn(() => []),
  excludedChannels: text('excluded_channels', { mode: 'json' })
    .notNull()
    .$type<string[]>()
    .$defaultFn(() => []),
  excludedRoles: text('excluded_roles', { mode: 'json' })
    .notNull()
    .$type<string[]>()
    .$defaultFn(() => []),
  guildId: text('guild_id').notNull().primaryKey(),
  reason: text('reason'),
  type: text('type').notNull(),
  userId: text('user_id').notNull(),
});

export type LockdownSession = typeof lockdownSessions.$inferSelect;
export type NewLockdownSession = typeof lockdownSessions.$inferInsert;

export const lockdownOverwrites = sqliteTable(
  'lockdown_overwrites',
  {
    allow: text('allow').notNull(),
    channelId: text('channel_id').notNull(),
    deny: text('deny').notNull(),
    guildId: text('guild_id')
      .notNull()
      .references(() => lockdownSessions.guildId, { onDelete: 'cascade' }),
    overwriteId: text('overwrite_id').notNull(),
    overwriteType: integer('overwrite_type').$type<OverwriteType>().notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.guildId, table.channelId, table.overwriteId],
    }),
  ],
);

export type LockdownOverwrite = typeof lockdownOverwrites.$inferSelect;
export type NewLockdownOverwrite = typeof lockdownOverwrites.$inferInsert;

export const userSettings = sqliteTable('user_settings', {
  timezone: text('timezone').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
  userId: text('user_id').primaryKey(),
});

export type UserSettings = typeof userSettings.$inferSelect;

// Warnings, and the timeouts, kicks and bans from servers' audit logs.
export const moderationActions = sqliteTable(
  'moderation_actions',
  {
    // The audit log entry it comes from, so that none is recorded twice; null
    // for warnings, which only the bot knows about.
    auditLogId: text('audit_log_id'),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    // When a timeout ends; null for other actions, or when not known.
    expiresAt: integer('expires_at', { mode: 'timestamp' }),
    guildId: text('guild_id').notNull(),
    id: integer('id').primaryKey({ autoIncrement: true }),
    // Null when nobody in particular did it, such as AutoMod.
    moderatorId: text('moderator_id'),
    reason: text('reason'),
    type: text('type').$type<ModerationType>().notNull(),
    userId: text('user_id').notNull(),
  },
  (table) => [
    uniqueIndex('moderation_actions_audit_log_unique').on(table.auditLogId),
    index('moderation_actions_guild_user').on(table.guildId, table.userId),
  ],
);

export type ModerationAction = typeof moderationActions.$inferSelect;
export type NewModerationAction = typeof moderationActions.$inferInsert;

// Voice channels that the bot made for someone, deleted once they are empty.
export const temporaryVoiceChannels = sqliteTable(
  'temporary_voice_channels',
  {
    channelId: text('channel_id').primaryKey(),
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    guildId: text('guild_id').notNull(),
    ownerId: text('owner_id').notNull(),
  },
  (table) => [
    index('temporary_voice_channels_guild_owner').on(
      table.guildId,
      table.ownerId,
    ),
  ],
);

export type TemporaryVoiceChannel = typeof temporaryVoiceChannels.$inferSelect;

// Open tickets. What is said in them is only on Discord.
export const tickets = sqliteTable(
  'tickets',
  {
    createdAt: integer('created_at', { mode: 'timestamp' })
      .notNull()
      .$defaultFn(() => new Date()),
    guildId: text('guild_id').notNull(),
    threadId: text('thread_id').primaryKey(),
    userId: text('user_id').notNull(),
  },
  (table) => [
    uniqueIndex('tickets_guild_user_unique').on(table.guildId, table.userId),
  ],
);

export type Ticket = typeof tickets.$inferSelect;

// Servers that the bot is no longer in, whose data is deleted after a while.
export const departedGuilds = sqliteTable('departed_guilds', {
  guildId: text('guild_id').primaryKey(),
  noticedAt: integer('noticed_at', { mode: 'timestamp' })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Channels (and their threads) whose messages never go on the starboard.
export const starboardIgnoredChannels = sqliteTable(
  'starboard_ignored_channels',
  {
    channelId: text('channel_id').notNull(),
    guildId: text('guild_id').notNull(),
  },
  (table) => [primaryKey({ columns: [table.guildId, table.channelId] })],
);
