CREATE TABLE `tickets` (
	`created_at` integer NOT NULL,
	`guild_id` text NOT NULL,
	`thread_id` text PRIMARY KEY,
	`user_id` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `guild_config` ADD `ticket_channel_id` text;--> statement-breakpoint
ALTER TABLE `guild_config` ADD `ticket_role_id` text;--> statement-breakpoint
ALTER TABLE `guild_config` ADD `ticket_transcript_channel_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `tickets_guild_user_unique` ON `tickets` (`guild_id`,`user_id`);