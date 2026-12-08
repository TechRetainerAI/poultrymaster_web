-- 613_James_BillingTrialEndEmailFlag.postgres.sql
-- One-time "your trial has ended — subscribe" email (James, 2026-12-08).
-- A per-lapse dedup flag so the trial-ended email is sent once when an account
-- first becomes MustSubscribe; cleared again by SettleAsync on payment so a
-- future lapse notifies again. Idempotent.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'organizationbillingaccounts'
          AND column_name = 'mustsubscribenotifiedutc'
    ) THEN
        ALTER TABLE organizationbillingaccounts
            ADD COLUMN mustsubscribenotifiedutc timestamptz NULL;
    END IF;
END $$;
