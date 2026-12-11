CREATE TABLE `rlusd_flow` (
	`campaignId` text NOT NULL,
	`counterparty` text NOT NULL,
	`date` integer,
	`direction` text NOT NULL,
	`hash` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`ledger` integer NOT NULL,
	`message` text,
	`micro` integer NOT NULL,
	FOREIGN KEY (`campaignId`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `rlusd_flow_campaign_ledger_idx` ON `rlusd_flow` (`campaignId`,`ledger`,`id`);--> statement-breakpoint
ALTER TABLE `campaign_ledger` ADD `rlusdGifts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `campaign_ledger` ADD `rlusdMicro` integer DEFAULT 0 NOT NULL;