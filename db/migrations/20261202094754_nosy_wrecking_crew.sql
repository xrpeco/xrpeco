-- void:allow-destructive
-- The two match tables are rebuilt to gain foreign keys. Both were empty in production when this was written; the
-- copy keeps every row anyway.
CREATE INDEX `oracle_snapshot_discarded_event_idx` ON `oracle_snapshot_discarded` (`event`);--> statement-breakpoint
CREATE INDEX `post_lat_lng_idx` ON `post` (`lat`,`lng`);--> statement-breakpoint
CREATE INDEX `push_subscription_remind_idx` ON `push_subscription` (`remindDay`,`endpoint`);--> statement-breakpoint
CREATE INDEX `register_binding_address_idx` ON `register_binding` (`address`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_match_escrow` (
	`campaign` text NOT NULL,
	`createdAt` integer NOT NULL,
	`escrow` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`campaign`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_match_escrow`("campaign", "createdAt", "escrow") SELECT "campaign", "createdAt", "escrow" FROM `match_escrow`;--> statement-breakpoint
DROP TABLE `match_escrow`;--> statement-breakpoint
ALTER TABLE `__new_match_escrow` RENAME TO `match_escrow`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `match_escrow_campaign_idx` ON `match_escrow` (`campaign`);--> statement-breakpoint
CREATE TABLE `__new_match_release` (
	`createdAt` integer NOT NULL,
	`escrow` text NOT NULL,
	`gift` text PRIMARY KEY NOT NULL,
	FOREIGN KEY (`escrow`) REFERENCES `match_escrow`(`escrow`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_match_release`("createdAt", "escrow", "gift") SELECT "createdAt", "escrow", "gift" FROM `match_release`;--> statement-breakpoint
DROP TABLE `match_release`;--> statement-breakpoint
ALTER TABLE `__new_match_release` RENAME TO `match_release`;--> statement-breakpoint
CREATE INDEX `match_release_escrow_idx` ON `match_release` (`escrow`);