-- void:allow-destructive
-- Nothing reads campaign_ledger by checkedAt: indexAll orders campaign LEFT JOIN campaign_ledger, which SQLite cannot
-- drive from the index, so the index only costs a write per indexed box.
DROP INDEX `campaign_ledger_checkedAt_idx`;
