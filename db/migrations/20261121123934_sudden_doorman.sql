CREATE TABLE `campaign_payee` (
	`address` text NOT NULL,
	`campaignId` text NOT NULL,
	`label` text NOT NULL,
	FOREIGN KEY (`campaignId`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_payee_unique` ON `campaign_payee` (`campaignId`,`address`);--> statement-breakpoint
CREATE TABLE `campaign_update` (
	`at` integer NOT NULL,
	`body` text NOT NULL,
	`campaignId` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`photo` text,
	`txHashes` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`campaignId`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `campaign_update_campaign_at_idx` ON `campaign_update` (`campaignId`,`at`);--> statement-breakpoint
ALTER TABLE `campaign` ADD `deadline` integer;--> statement-breakpoint
ALTER TABLE `campaign` ADD `goalDrops` integer;--> statement-breakpoint
ALTER TABLE `campaign` ADD `lat` real;--> statement-breakpoint
ALTER TABLE `campaign` ADD `lng` real;--> statement-breakpoint
ALTER TABLE `campaign` ADD `photo` text;--> statement-breakpoint
ALTER TABLE `campaign` ADD `place` text;--> statement-breakpoint
ALTER TABLE `campaign` ADD `purpose` text;--> statement-breakpoint
ALTER TABLE `campaign` ADD `url` text;