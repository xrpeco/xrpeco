CREATE TABLE `campaign_ledger` (
	`averageDrops` integer DEFAULT 0 NOT NULL,
	`balanceDrops` integer DEFAULT 0 NOT NULL,
	`checkedAt` integer NOT NULL,
	`donors` integer DEFAULT 0 NOT NULL,
	`gifts` integer DEFAULT 0 NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`indexedLedger` integer DEFAULT 0 NOT NULL,
	`lastGiftAt` integer,
	`lastTx` text,
	`medianDrops` integer DEFAULT 0 NOT NULL,
	`paidOutDrops` integer DEFAULT 0 NOT NULL,
	`receivedDrops` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`id`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `ledger_flow` (
	`campaignId` text NOT NULL,
	`counterparty` text NOT NULL,
	`date` integer,
	`direction` text NOT NULL,
	`drops` integer NOT NULL,
	`hash` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`ledger` integer NOT NULL,
	`message` text,
	FOREIGN KEY (`campaignId`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ledger_flow_campaign_ledger_idx` ON `ledger_flow` (`campaignId`,`ledger`,`id`);--> statement-breakpoint
CREATE TABLE `news` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`notifiedAt` integer,
	`prefectures` text NOT NULL,
	`published` integer NOT NULL,
	`severity` integer NOT NULL,
	`summary` text NOT NULL,
	`title` text NOT NULL,
	`url` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `news_published_idx` ON `news` (`published`);--> statement-breakpoint
CREATE TABLE `push_subscription` (
	`auth` text NOT NULL,
	`createdAt` integer NOT NULL,
	`endpoint` text PRIMARY KEY NOT NULL,
	`p256dh` text NOT NULL,
	`prefectures` text NOT NULL
);
