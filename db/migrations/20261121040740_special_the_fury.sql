CREATE TABLE `post` (
	`address` text NOT NULL,
	`at` integer NOT NULL,
	`body` text NOT NULL,
	`createdAt` integer NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`lat` real,
	`lng` real,
	`message` text NOT NULL,
	`publicKey` text NOT NULL,
	`signature` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `post_at_idx` ON `post` (`at`);--> statement-breakpoint
CREATE INDEX `post_address_idx` ON `post` (`address`);