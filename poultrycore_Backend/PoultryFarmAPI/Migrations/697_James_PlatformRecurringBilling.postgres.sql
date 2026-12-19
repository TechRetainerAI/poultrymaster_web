-- =============================================================================
-- 697  Recurring platform billing (Option B): saved card + scheduled off-session
--      auto-renewal, grace-then-block. Keeps our dynamic consolidated pricing —
--      the invoice is recomputed each period in the owner's currency, then the
--      saved card is charged off-session (in USD) by the renewal scheduler.
--
--      Additive + idempotent. Ships with the master switch OFF
--      (platformbillingsettings.autorenewenabled = 'false'); nothing auto-charges
--      until it is flipped on after end-to-end testing. Reuses the existing
--      externalcustomerid column for the Stripe customer id.
-- =============================================================================

BEGIN;

-- New columns on the billing account (each guarded, so re-running is safe).
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS autorenew              boolean   NOT NULL DEFAULT TRUE;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS externalpaymentmethodid text     NULL;  -- default saved card (Stripe pm_...)
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS cardbrand              text      NULL;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS cardlast4              text      NULL;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS cardexpmonth           int       NULL;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS cardexpyear            int       NULL;
-- Renewal attempt tracking (dunning state machine).
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS renewalattempts        int       NOT NULL DEFAULT 0;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS lastrenewalattemptutc  timestamp NULL;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS nextretryutc           timestamp NULL;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS graceendsutc           timestamp NULL;
ALTER TABLE organizationbillingaccounts ADD COLUMN IF NOT EXISTS lastrenewalerror       text      NULL;

-- Settings (master switch + dunning policy). INSERT only when missing, so an
-- admin's later edits are never overwritten by a re-run.
INSERT INTO platformbillingsettings (key, value, description) VALUES
    ('autorenewenabled', 'false', 'Master switch: when true, the renewal scheduler auto-charges saved cards for due accounts. Ships off until tested.'),
    ('graceperioddays',  '5',     'Days after a failed auto-renewal before the account is blocked (enforcement takes over).'),
    ('maxrenewalretries','3',     'How many times the renewal scheduler retries a declined card before giving up for the period.'),
    ('retrybackoffhours','24',    'Hours between auto-renewal retry attempts.')
ON CONFLICT (key) DO NOTHING;

COMMIT;
