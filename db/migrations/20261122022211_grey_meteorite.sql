CREATE INDEX `campaign_createdAt_idx` ON `campaign` (`createdAt`);--> statement-breakpoint
CREATE INDEX `campaign_prefecture_kind_idx` ON `campaign` (`prefecture`,`kind`);--> statement-breakpoint
CREATE INDEX `campaign_photo_idx` ON `campaign` (`photo`);--> statement-breakpoint
CREATE INDEX `campaign_update_photo_idx` ON `campaign_update` (`photo`);--> statement-breakpoint
CREATE INDEX `post_photo_idx` ON `post` (`photo`);