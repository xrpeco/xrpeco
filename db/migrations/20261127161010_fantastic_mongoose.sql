ALTER TABLE `push_subscription` ADD `remindAmount` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `push_subscription` ADD `remindBoxes` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `push_subscription` ADD `remindDay` integer;