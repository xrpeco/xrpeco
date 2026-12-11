-- void:allow-destructive
-- Rebuilds post_report and post_review with cascading foreign keys to post(id); removes any orphan rows first.
DELETE FROM `post_report` WHERE `postId` NOT IN (SELECT `id` FROM `post`);--> statement-breakpoint
DELETE FROM `post_review` WHERE `postId` NOT IN (SELECT `id` FROM `post`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_post_report` (
	`at` integer NOT NULL,
	`postId` text NOT NULL,
	`reporter` text NOT NULL,
	PRIMARY KEY(`postId`, `reporter`),
	FOREIGN KEY (`postId`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_post_report`("at", "postId", "reporter") SELECT "at", "postId", "reporter" FROM `post_report`;--> statement-breakpoint
DROP TABLE `post_report`;--> statement-breakpoint
ALTER TABLE `__new_post_report` RENAME TO `post_report`;--> statement-breakpoint
CREATE TABLE `__new_post_review` (
	`postId` text PRIMARY KEY NOT NULL,
	`reviewedAt` integer NOT NULL,
	`reviewerId` text NOT NULL,
	`verdict` text NOT NULL,
	FOREIGN KEY (`postId`) REFERENCES `post`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_post_review`("postId", "reviewedAt", "reviewerId", "verdict") SELECT "postId", "reviewedAt", "reviewerId", "verdict" FROM `post_review`;--> statement-breakpoint
DROP TABLE `post_review`;--> statement-breakpoint
ALTER TABLE `__new_post_review` RENAME TO `post_review`;--> statement-breakpoint
PRAGMA foreign_keys=ON;