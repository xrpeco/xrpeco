CREATE TABLE `oracle_draft` (
	`changedAt` integer NOT NULL,
	`changedBy` text NOT NULL,
	`draftedAt` integer NOT NULL,
	`event` text PRIMARY KEY NOT NULL,
	`json` text NOT NULL,
	`model` text NOT NULL,
	`quake` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `oracle_snapshot` ADD `approvedBy` text;--> statement-breakpoint
ALTER TABLE `oracle_snapshot` ADD `labelledBy` text;