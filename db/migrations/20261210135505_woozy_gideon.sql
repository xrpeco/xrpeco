CREATE TABLE `payment_channel_mark` (
	`channelId` text NOT NULL,
	`cumulativeDrops` text NOT NULL,
	`finalizedAt` integer,
	`network` text NOT NULL,
	`updatedAt` integer NOT NULL,
	PRIMARY KEY(`network`, `channelId`)
);
--> statement-breakpoint
CREATE TABLE `payment_invoice` (
	`claimedUntil` integer,
	`consumedAt` integer,
	`expiresAt` integer NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`requirements` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `payment_invoice_expiresAt_idx` ON `payment_invoice` (`expiresAt`);