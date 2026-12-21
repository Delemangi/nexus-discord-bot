CREATE TABLE `starboard_ignored_channels` (
	`channel_id` text NOT NULL,
	`guild_id` text NOT NULL,
	CONSTRAINT `starboard_ignored_channels_pk` PRIMARY KEY(`guild_id`, `channel_id`)
);
--> statement-breakpoint
ALTER TABLE `guild_config` ADD `starboard_emoji` text;--> statement-breakpoint
ALTER TABLE `starboard_messages` ADD `author_id` text;--> statement-breakpoint
ALTER TABLE `starboard_messages` ADD `emoji` text;