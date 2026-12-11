ALTER TABLE `campaign` ADD `closedAt` integer;--> statement-breakpoint
-- campaign.ownerId cascades, so deleting a user by any path (Better Auth's deleteUser, the admin plugin's removeUser,
-- a direct query) would erase their donation boxes and every ledger row indexed under them. Changing the foreign key
-- to RESTRICT means rebuilding `campaign`, and on D1 dropping the old table would run the cascade on its children. A
-- trigger refuses the delete instead. deleteUser hands a leaving organizer's closed boxes over first
-- (src/user/accountDeletion.ts); an open box keeps its owner.
CREATE TRIGGER `user_keeps_boxes` BEFORE DELETE ON `user`
WHEN EXISTS (SELECT 1 FROM `campaign` WHERE `ownerId` = OLD.`id`)
BEGIN
  SELECT RAISE(ABORT, 'user owns a donation box');
END;
