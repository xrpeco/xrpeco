-- void:allow-destructive
-- Rebuilds match_release without its foreign key; the INSERT … SELECT below copies every row before the DROP.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_match_release` (
	`createdAt` integer NOT NULL,
	`escrow` text NOT NULL,
	`gift` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_match_release`("createdAt", "escrow", "gift") SELECT "createdAt", "escrow", "gift" FROM `match_release`;--> statement-breakpoint
DROP TABLE `match_release`;--> statement-breakpoint
ALTER TABLE `__new_match_release` RENAME TO `match_release`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `match_release_escrow_idx` ON `match_release` (`escrow`);