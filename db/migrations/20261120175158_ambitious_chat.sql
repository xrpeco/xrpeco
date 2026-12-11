-- void:allow-destructive
-- Drops the fate demo tables (Category, Comment, Event, EventAttendee, Post, _PostTags, Tag); xrp.eco has no use for their rows.
CREATE TABLE `anpi` (
	`address` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`message` text NOT NULL,
	`note` text NOT NULL,
	`publicKey` text NOT NULL,
	`signature` text NOT NULL,
	`status` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `campaign` (
	`account` text NOT NULL,
	`condition` text,
	`createdAt` integer NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`fulfillment` text,
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`ownerId` text NOT NULL,
	`prefecture` text,
	`releasedAt` integer,
	`title` text NOT NULL,
	`triggerNote` text,
	`voucherIssuanceId` text,
	FOREIGN KEY (`ownerId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_account_unique` ON `campaign` (`account`);--> statement-breakpoint
CREATE INDEX `campaign_ownerId_idx` ON `campaign` (`ownerId`);--> statement-breakpoint
DROP TABLE `Category`;--> statement-breakpoint
DROP TABLE `Comment`;--> statement-breakpoint
DROP TABLE `Event`;--> statement-breakpoint
DROP TABLE `EventAttendee`;--> statement-breakpoint
DROP TABLE `Post`;--> statement-breakpoint
DROP TABLE `_PostTags`;--> statement-breakpoint
DROP TABLE `Tag`;