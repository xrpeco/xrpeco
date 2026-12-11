-- The template migration 20260508120500_seed_void_demo.sql created these users with published passwords
-- (alex@example.com as admin). History can't be edited, so they are removed here. Children go first.
DELETE FROM `session` WHERE `userId` IN (SELECT `id` FROM `user` WHERE `email` IN ('alex@example.com', 'ari@nakazawa.dev', 'dina@nakazawa.dev', 'hana@nakazawa.dev', 'jamal@nakazawa.dev', 'kai@nakazawa.dev', 'lena@nakazawa.dev', 'mika@nakazawa.dev', 'noah@nakazawa.dev', 'sora@nakazawa.dev'));
--> statement-breakpoint
DELETE FROM `passkey` WHERE `userId` IN (SELECT `id` FROM `user` WHERE `email` IN ('alex@example.com', 'ari@nakazawa.dev', 'dina@nakazawa.dev', 'hana@nakazawa.dev', 'jamal@nakazawa.dev', 'kai@nakazawa.dev', 'lena@nakazawa.dev', 'mika@nakazawa.dev', 'noah@nakazawa.dev', 'sora@nakazawa.dev'));
--> statement-breakpoint
DELETE FROM `account` WHERE `userId` IN (SELECT `id` FROM `user` WHERE `email` IN ('alex@example.com', 'ari@nakazawa.dev', 'dina@nakazawa.dev', 'hana@nakazawa.dev', 'jamal@nakazawa.dev', 'kai@nakazawa.dev', 'lena@nakazawa.dev', 'mika@nakazawa.dev', 'noah@nakazawa.dev', 'sora@nakazawa.dev'));
--> statement-breakpoint
DELETE FROM `user` WHERE `email` IN ('alex@example.com', 'ari@nakazawa.dev', 'dina@nakazawa.dev', 'hana@nakazawa.dev', 'jamal@nakazawa.dev', 'kai@nakazawa.dev', 'lena@nakazawa.dev', 'mika@nakazawa.dev', 'noah@nakazawa.dev', 'sora@nakazawa.dev');
