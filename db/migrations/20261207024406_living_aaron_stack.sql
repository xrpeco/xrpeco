-- void:allow-destructive
-- A column rename: the rows stay.
ALTER TABLE `relief_reservation` RENAME COLUMN "govHash" TO "key";