CREATE TABLE `relief_due` (
	`cancelAt` integer NOT NULL,
	`createHash` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE INDEX `relief_due_cancel_at_idx` ON `relief_due` (`cancelAt`);