ALTER TABLE `post` ADD `photo` text;--> statement-breakpoint
ALTER TABLE `post` ADD `prefecture` text;--> statement-breakpoint
CREATE INDEX `post_prefecture_at_idx` ON `post` (`prefecture`,`at`);