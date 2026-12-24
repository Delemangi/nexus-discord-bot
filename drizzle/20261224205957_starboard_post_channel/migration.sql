ALTER TABLE `starboard_messages` ADD `starboard_channel_id` text;--> statement-breakpoint
-- Assume existing posts are in the current starboard channel.
UPDATE `starboard_messages` SET `starboard_channel_id` = (SELECT `starboard_channel_id` FROM `guild_config` WHERE `guild_config`.`guild_id` = `starboard_messages`.`guild_id`);