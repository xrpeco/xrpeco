-- void:allow-destructive
-- A column rename: the rows stay.
ALTER TABLE `campaign` RENAME COLUMN "purpose" TO "beneficiary";