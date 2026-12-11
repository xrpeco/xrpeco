-- void:allow-destructive
-- Renames campaign_update.at to createdAt and recreates its composite index under the new column name.
ALTER TABLE `campaign_update` RENAME COLUMN "at" TO "createdAt";--> statement-breakpoint
DROP INDEX `campaign_update_campaign_at_idx`;--> statement-breakpoint
CREATE INDEX `campaign_update_campaign_createdAt_idx` ON `campaign_update` (`campaignId`,`createdAt`);