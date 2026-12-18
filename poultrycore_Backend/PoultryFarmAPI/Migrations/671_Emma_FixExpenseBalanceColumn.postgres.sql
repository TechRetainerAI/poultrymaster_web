-- =============================================================================
-- 671  Fix: Purchase approval fails with
--      'column "balance" of relation "genericexpenses" does not exist'
--
--      Migration 630 rewrote spgenericpurchase_approve to INSERT into
--      genericexpenses with a "balance" column, but no migration ever added
--      that column to the table.  Add it now and backfill existing rows.
-- =============================================================================

DO $$ BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'genericexpenses' AND column_name = 'balance'
    ) THEN
        ALTER TABLE genericexpenses ADD COLUMN balance NUMERIC DEFAULT 0;
        -- Temporarily disable reversal lock trigger so backfill can update all rows
        ALTER TABLE genericexpenses DISABLE TRIGGER trg_genericexpense_reversedlock;
        UPDATE genericexpenses SET balance = COALESCE(amount, 0) - COALESCE(amountpaid, 0);
        ALTER TABLE genericexpenses ENABLE TRIGGER trg_genericexpense_reversedlock;
    END IF;
END $$;
