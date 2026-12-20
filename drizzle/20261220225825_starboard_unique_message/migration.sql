-- Remove duplicates left by the earlier race so the unique index can be created; keeps the oldest entry.
DELETE FROM `starboard_messages` WHERE `id` NOT IN (SELECT MIN(`id`) FROM `starboard_messages` GROUP BY `guild_id`, `original_message_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `starboard_messages_guild_message_unique` ON `starboard_messages` (`guild_id`,`original_message_id`);