CREATE TABLE `oracle_snapshot` (
	`event` text PRIMARY KEY NOT NULL,
	`finalizedAt` integer NOT NULL,
	`hash` text NOT NULL,
	`json` text NOT NULL
);
