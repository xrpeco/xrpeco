CREATE TABLE `match_escrow` (
	`campaign` text NOT NULL,
	`createdAt` integer NOT NULL,
	`escrow` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE INDEX `match_escrow_campaign_idx` ON `match_escrow` (`campaign`);--> statement-breakpoint
CREATE TABLE `match_release` (
	`createdAt` integer NOT NULL,
	`escrow` text NOT NULL,
	`gift` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE INDEX `match_release_escrow_idx` ON `match_release` (`escrow`);