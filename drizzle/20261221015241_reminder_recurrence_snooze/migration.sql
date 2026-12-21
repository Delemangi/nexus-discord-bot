CREATE TABLE `delivered_reminders` (
	`channel_id` text NOT NULL,
	`delivered_at` integer NOT NULL,
	`guild_id` text,
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`message` text NOT NULL,
	`user_id` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `reminders` ADD `recurrence` text;--> statement-breakpoint
ALTER TABLE `reminders` ADD `recurrence_anchor` integer;--> statement-breakpoint
ALTER TABLE `reminders` ADD `timezone` text;