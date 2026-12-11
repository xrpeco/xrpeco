CREATE TABLE `post_report` (
	`at` integer NOT NULL,
	`postId` text NOT NULL,
	`reporter` text NOT NULL,
	PRIMARY KEY(`postId`, `reporter`)
);
--> statement-breakpoint
CREATE TABLE `post_review` (
	`postId` text PRIMARY KEY NOT NULL,
	`reviewedAt` integer NOT NULL,
	`reviewerId` text NOT NULL,
	`verdict` text NOT NULL
);
