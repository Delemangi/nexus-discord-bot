CREATE TABLE `temporary_voice_channels` (
	`channel_id` text PRIMARY KEY,
	`created_at` integer NOT NULL,
	`guild_id` text NOT NULL,
	`owner_id` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `guild_config` ADD `voice_hub_channel_id` text;--> statement-breakpoint
CREATE INDEX `temporary_voice_channels_guild_owner` ON `temporary_voice_channels` (`guild_id`,`owner_id`);