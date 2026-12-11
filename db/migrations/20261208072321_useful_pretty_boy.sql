CREATE TABLE `staff_action` (
	`action` text NOT NULL,
	`actorId` text NOT NULL,
	`at` integer NOT NULL,
	`hashes` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`subject` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `relief_cosign` ADD `approvedBy` text;