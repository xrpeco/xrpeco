-- void:allow-destructive
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_campaign_payee` (
	`address` text NOT NULL,
	`campaignId` text NOT NULL,
	`label` text NOT NULL,
	PRIMARY KEY(`campaignId`, `address`),
	FOREIGN KEY (`campaignId`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_campaign_payee`("address", "campaignId", "label") SELECT "address", "campaignId", "label" FROM `campaign_payee`;--> statement-breakpoint
DROP TABLE `campaign_payee`;--> statement-breakpoint
ALTER TABLE `__new_campaign_payee` RENAME TO `campaign_payee`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `campaign_payee_address_idx` ON `campaign_payee` (`address`);--> statement-breakpoint
CREATE INDEX `campaign_kind_releasedAt_idx` ON `campaign` (`kind`,`releasedAt`);--> statement-breakpoint
CREATE INDEX `campaign_ledger_checkedAt_idx` ON `campaign_ledger` (`checkedAt`);--> statement-breakpoint
CREATE INDEX `post_kind_at_idx` ON `post` (`kind`,`at`);