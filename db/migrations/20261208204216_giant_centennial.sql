CREATE TABLE `relief_oracle` (
	`anchor` text,
	`attestation` text NOT NULL,
	`createdAt` integer NOT NULL,
	`event` text PRIMARY KEY NOT NULL,
	`ipfs` text,
	`sha256` text NOT NULL
);
