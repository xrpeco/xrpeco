CREATE TABLE `role_change` (
	`actorId` text NOT NULL,
	`after` text NOT NULL,
	`at` integer NOT NULL,
	`before` text NOT NULL,
	`id` text PRIMARY KEY NOT NULL,
	`targetId` text NOT NULL
);
