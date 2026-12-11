CREATE INDEX `ledger_flow_counterparty_dir_idx` ON `ledger_flow` (`counterparty`,`direction`);--> statement-breakpoint
CREATE INDEX `used_challenge_expires_idx` ON `used_challenge` (`expiresAt`);