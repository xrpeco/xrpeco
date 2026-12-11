CREATE TABLE `relief_cosign` (
	`account` text NOT NULL,
	`createdAt` integer NOT NULL,
	`createdBy` text NOT NULL,
	`expiresAt` integer NOT NULL,
	`householdId` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`proxy` text,
	`signers` text NOT NULL,
	`submittedHash` text,
	`txHash` text NOT NULL,
	`txJson` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `relief_cosign_account_idx` ON `relief_cosign` (`account`);