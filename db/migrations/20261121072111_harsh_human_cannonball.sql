ALTER TABLE `faucet_grant` ADD `client` text;--> statement-breakpoint
CREATE INDEX `faucet_grant_client_idx` ON `faucet_grant` (`client`,`grantedAt`);