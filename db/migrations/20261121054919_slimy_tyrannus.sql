CREATE TABLE `faucet_grant` (
	`address` text PRIMARY KEY NOT NULL,
	`grantedAt` integer NOT NULL,
	`hash` text
);
--> statement-breakpoint
CREATE INDEX `faucet_grant_at_idx` ON `faucet_grant` (`grantedAt`);