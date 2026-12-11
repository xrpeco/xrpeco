-- void:allow-destructive
-- Both are read from the ledger now. Checked on the deployed database before this ran: relief_due held 0 rows and no
-- campaign had a voucherIssuanceId (7 boxes, 2026-11-29).
DROP TABLE `relief_due`;--> statement-breakpoint
ALTER TABLE `campaign` DROP COLUMN `voucherIssuanceId`;