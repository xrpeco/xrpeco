-- void:allow-destructive
-- Better Auth stores these timestamps as milliseconds. Rows written earlier used unix seconds.
-- A value already in milliseconds is left alone, so this can run after either writer.
UPDATE `user` SET `createdAt` = `createdAt` * 1000 WHERE `createdAt` < 100000000000;
--> statement-breakpoint
UPDATE `user` SET `updatedAt` = `updatedAt` * 1000 WHERE `updatedAt` < 100000000000;
--> statement-breakpoint
UPDATE `user` SET `banExpires` = `banExpires` * 1000 WHERE `banExpires` < 100000000000;
--> statement-breakpoint
UPDATE `session` SET `createdAt` = `createdAt` * 1000 WHERE `createdAt` < 100000000000;
--> statement-breakpoint
UPDATE `session` SET `updatedAt` = `updatedAt` * 1000 WHERE `updatedAt` < 100000000000;
--> statement-breakpoint
UPDATE `session` SET `expiresAt` = `expiresAt` * 1000 WHERE `expiresAt` < 100000000000;
--> statement-breakpoint
UPDATE `account` SET `createdAt` = `createdAt` * 1000 WHERE `createdAt` < 100000000000;
--> statement-breakpoint
UPDATE `account` SET `updatedAt` = `updatedAt` * 1000 WHERE `updatedAt` < 100000000000;
--> statement-breakpoint
UPDATE `account` SET `accessTokenExpiresAt` = `accessTokenExpiresAt` * 1000 WHERE `accessTokenExpiresAt` < 100000000000;
--> statement-breakpoint
UPDATE `account` SET `refreshTokenExpiresAt` = `refreshTokenExpiresAt` * 1000 WHERE `refreshTokenExpiresAt` < 100000000000;
--> statement-breakpoint
UPDATE `verification` SET `createdAt` = `createdAt` * 1000 WHERE `createdAt` < 100000000000;
--> statement-breakpoint
UPDATE `verification` SET `updatedAt` = `updatedAt` * 1000 WHERE `updatedAt` < 100000000000;
--> statement-breakpoint
UPDATE `verification` SET `expiresAt` = `expiresAt` * 1000 WHERE `expiresAt` < 100000000000;
--> statement-breakpoint
UPDATE `passkey` SET `createdAt` = `createdAt` * 1000 WHERE `createdAt` < 100000000000;
--> statement-breakpoint
-- The checked-in snapshot already uses these names. The applied SQL still had the old ones,
-- plus a primary-key index and a `user.password` column Better Auth does not use.
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);
--> statement-breakpoint
DROP INDEX `user_email_key`;
--> statement-breakpoint
CREATE UNIQUE INDEX `user_username_unique` ON `user` (`username`);
--> statement-breakpoint
DROP INDEX `user_username_key`;
--> statement-breakpoint
CREATE UNIQUE INDEX `session_token_unique` ON `session` (`token`);
--> statement-breakpoint
DROP INDEX `session_token_key`;
--> statement-breakpoint
DROP INDEX `user_id_idx`;
--> statement-breakpoint
ALTER TABLE `user` DROP COLUMN `password`;
