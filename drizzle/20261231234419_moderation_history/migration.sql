CREATE TABLE `moderation_actions` (
	`audit_log_id` text,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`guild_id` text NOT NULL,
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`moderator_id` text,
	`reason` text,
	`type` text NOT NULL,
	`user_id` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `guild_config` ADD `modlog_channel_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `moderation_actions_audit_log_unique` ON `moderation_actions` (`audit_log_id`);--> statement-breakpoint
CREATE INDEX `moderation_actions_guild_user` ON `moderation_actions` (`guild_id`,`user_id`);