-- 620_James_BillingReminderOptOut.postgres.sql
-- Opt-out flag for the "trial ended — subscribe" reminder emails (James,
-- 2026-12-09). Reminders go out twice a day until an account pays; a customer
-- can unsubscribe via a login-free link, which sets this flag. Idempotent.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'organizationbillingaccounts'
          AND column_name = 'reminderoptout'
    ) THEN
        ALTER TABLE organizationbillingaccounts
            ADD COLUMN reminderoptout boolean NOT NULL DEFAULT false;
    END IF;
END $$;
