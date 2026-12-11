CREATE TABLE `register_binding` (
	`address` text NOT NULL,
	`issuedAt` integer NOT NULL,
	`evidence` text,
	`method` text NOT NULL,
	`municipality` text NOT NULL,
	`pendingUntil` integer,
	`person` text PRIMARY KEY NOT NULL
);
