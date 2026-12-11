-- Reads every box's history again, so rows built under an older rule are replaced (docs/maintenance.md, "デプロイ前の確認").
--   vp exec void db execute --remote --file tools/reindex-ledger.sql
-- All statements run together: crons/ledger.ts refills ledger_flow, rlusd_flow and the totals from indexedLedger = 0.
DELETE FROM ledger_flow;
DELETE FROM rlusd_flow;
UPDATE campaign_ledger SET indexedLedger = 0, lastTx = NULL;
