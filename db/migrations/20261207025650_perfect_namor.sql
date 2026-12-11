-- void:allow-destructive
-- Column renames: the rows stay.
ALTER TABLE `ledger_flow` RENAME COLUMN "date" TO "closedAt";--> statement-breakpoint
ALTER TABLE `rlusd_flow` RENAME COLUMN "date" TO "closedAt";