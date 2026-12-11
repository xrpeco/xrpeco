-- void:allow-destructive
-- Renames news.published to publishedAt and recreates its index under the new column name.
ALTER TABLE `news` RENAME COLUMN "published" TO "publishedAt";--> statement-breakpoint
DROP INDEX `news_published_idx`;--> statement-breakpoint
CREATE INDEX `news_publishedAt_idx` ON `news` (`publishedAt`);