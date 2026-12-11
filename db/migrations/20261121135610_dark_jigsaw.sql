CREATE TABLE `news_feed` (
	`checkedAt` integer NOT NULL,
	`etag` text,
	`lastModified` text,
	`url` text PRIMARY KEY NOT NULL
);
