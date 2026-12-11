CREATE TABLE `senbazuru_request` (
	`account` text NOT NULL,
	`campaignId` text NOT NULL,
	`createdAt` integer NOT NULL,
	PRIMARY KEY(`campaignId`, `account`),
	FOREIGN KEY (`campaignId`) REFERENCES `campaign`(`id`) ON UPDATE no action ON DELETE cascade
);
