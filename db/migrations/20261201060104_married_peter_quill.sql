CREATE TABLE `oracle_snapshot_discarded` (
	`discardedAt` integer NOT NULL,
	`event` text NOT NULL,
	`finalizedAt` integer NOT NULL,
	`hash` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`json` text NOT NULL
);
