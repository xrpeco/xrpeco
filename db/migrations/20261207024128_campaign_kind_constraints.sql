-- Enforces SONAE-only fields (condition, fulfillment, releasedAt, triggerNote) without rebuilding `campaign`:
-- on D1, DROP TABLE runs with foreign_keys=ON and would cascade-delete child tables (campaign_update, campaign_payee,
-- ledger_flow, rlusd_flow, campaign_ledger, match_escrow), as noted in 20261128085347_icy_warpath.sql.
CREATE TRIGGER `campaign_kind_check_insert` BEFORE INSERT ON `campaign`
WHEN (NEW.`kind` = 'SONAE' AND (NEW.`condition` IS NULL OR NEW.`fulfillment` IS NULL))
  OR (NEW.`kind` != 'SONAE' AND (NEW.`condition` IS NOT NULL OR NEW.`fulfillment` IS NOT NULL OR NEW.`releasedAt` IS NOT NULL OR NEW.`triggerNote` IS NOT NULL))
BEGIN
  SELECT RAISE(ABORT, 'campaign kind/SONAE fields constraint failed');
END;--> statement-breakpoint
CREATE TRIGGER `campaign_kind_check_update` BEFORE UPDATE ON `campaign`
WHEN (NEW.`kind` = 'SONAE' AND (NEW.`condition` IS NULL OR NEW.`fulfillment` IS NULL))
  OR (NEW.`kind` != 'SONAE' AND (NEW.`condition` IS NOT NULL OR NEW.`fulfillment` IS NOT NULL OR NEW.`releasedAt` IS NOT NULL OR NEW.`triggerNote` IS NOT NULL))
BEGIN
  SELECT RAISE(ABORT, 'campaign kind/SONAE fields constraint failed');
END;
