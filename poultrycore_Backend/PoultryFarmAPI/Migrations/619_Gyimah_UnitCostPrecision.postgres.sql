-- =============================================================================
-- 619_Gyimah_UnitCostPrecision.postgres.sql
--
-- Stock value lost money to rounding. A purchase of 7,000 kg for GHC 19,760
-- costs 2.822857/kg, but unitcost was numeric(14,2), so the lot was stored at
-- 2.82 and valued at 7,000 x 2.82 = GHC 19,740 -- GHC 20 short of what was
-- paid. Inventory value (fnpoultryinventoryvaluation = remaining x unitcost)
-- and the cost of feed drawn from a lot (unitcostatdraw) both inherited it.
--
-- 1. Unit-cost columns (poultry + water: purchases, usage draws, adjustments,
--    receipt lines) widen to numeric(18,6). Money totals stay at 2 decimals.
-- 2. The four functions that forced 2 decimals on a unit cost are patched:
--    the consume-batches draws (poultry + water) and the receipt landed-cost
--    unit (poultry + water).
-- 3. Existing purchase lots whose unit cost does not multiply back to what was
--    paid are corrected to totalcost / quantity. Past usage rows are left as
--    they are, so earlier months' costs do not move.
--
-- Safe to re-run.
-- =============================================================================

BEGIN;

-- ---- 1. columns --------------------------------------------------------------
ALTER TABLE poultryrawmaterialpurchases   ALTER COLUMN unitcost       TYPE numeric(18,6);
ALTER TABLE waterrawmaterialpurchases     ALTER COLUMN unitcost       TYPE numeric(18,6);
ALTER TABLE poultryrawmaterialusagebatch  ALTER COLUMN unitcostatdraw TYPE numeric(18,6);
ALTER TABLE waterrawmaterialusagebatch    ALTER COLUMN unitcostatdraw TYPE numeric(18,6);
ALTER TABLE poultryrawmaterialadjustments ALTER COLUMN unitcost       TYPE numeric(18,6);
ALTER TABLE waterrawmaterialadjustments   ALTER COLUMN unitcost       TYPE numeric(18,6);
ALTER TABLE poultrypurchasereceiptlines   ALTER COLUMN unitcost       TYPE numeric(18,6);
ALTER TABLE waterpurchasereceiptlines     ALTER COLUMN unitcost       TYPE numeric(18,6);

-- ---- 2. functions --------------------------------------------------------------
-- Each patch is a text replace on the live definition. A function that already
-- carries the new text is skipped; one that has neither stops the migration,
-- so a definition that drifted is never half-patched.
DO $$
DECLARE
    v_patch record;
    v_fn    record;
    v_def   text;
    v_new   text;
BEGIN
    FOR v_patch IN
        SELECT * FROM (VALUES
            ('sppoultryrawmaterialitem_consumebatches',
             'a.unitcost::numeric(14,2)',
             'a.unitcost::numeric(18,6)'),
            ('spwaterrawmaterialitem_consumebatches',
             '((e.value->>''unitcost'')::numeric)::numeric(14,2)',
             '((e.value->>''unitcost'')::numeric)::numeric(18,6)'),
            ('sppoultrypurchasereceipt_post',
             'round(l.linetotal / l.quantity, 2)',
             'round(l.linetotal / l.quantity, 6)'),
            ('spwaterpurchasereceipt_post',
             'round(l.linetotal / l.quantity, 2)',
             'round(l.linetotal / l.quantity, 6)')
        ) AS t(fname, oldtxt, newtxt)
    LOOP
        FOR v_fn IN
            SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.proname = v_patch.fname
        LOOP
            v_def := pg_get_functiondef(v_fn.oid);
            IF position(v_patch.oldtxt IN v_def) > 0 THEN
                v_new := replace(v_def, v_patch.oldtxt, v_patch.newtxt);
                -- the receipt functions hold the landed unit in a 2-decimal variable
                v_new := regexp_replace(v_new, '(\mv_unit\s+)numeric\(14,2\)', '\1numeric(18,6)');
                EXECUTE v_new;
                RAISE NOTICE 'patched %', v_fn.oid::regprocedure;
            ELSIF position(v_patch.newtxt IN v_def) > 0 THEN
                RAISE NOTICE 'already patched %', v_fn.oid::regprocedure;
            ELSE
                RAISE EXCEPTION '619: % does not contain the expected text "%"', v_fn.oid::regprocedure, v_patch.oldtxt;
            END IF;
        END LOOP;
        IF NOT FOUND THEN
            RAISE EXCEPTION '619: function % not found', v_patch.fname;
        END IF;
    END LOOP;
END $$;

-- ---- 3. correct existing lots ------------------------------------------------
-- The receipt locks refuse edits to a lot's cost; this correction only makes the
-- unit cost agree with the total already on the lot, so they are paused for it.
ALTER TABLE poultryrawmaterialpurchases DISABLE TRIGGER trg_poultryrmpurchase_receiptlock;
ALTER TABLE waterrawmaterialpurchases   DISABLE TRIGGER trg_waterrmpurchase_receiptlock;
ALTER TABLE waterrawmaterialpurchases   DISABLE TRIGGER trg_waterrmpurchase_reversedlock;

UPDATE poultryrawmaterialpurchases
SET    unitcost = round(totalcost / quantity, 6)
WHERE  quantity > 0 AND totalcost > 0
  AND  unitcost IS DISTINCT FROM round(totalcost / quantity, 6)
  AND  abs(quantity * unitcost - totalcost) >= 0.005;

UPDATE waterrawmaterialpurchases
SET    unitcost = round(totalcost / quantity, 6)
WHERE  quantity > 0 AND totalcost > 0
  AND  unitcost IS DISTINCT FROM round(totalcost / quantity, 6)
  AND  abs(quantity * unitcost - totalcost) >= 0.005;

-- Receipt lines are left alone: they keep the invoice price as typed, and the
-- lot carries the landed cost.

ALTER TABLE poultryrawmaterialpurchases ENABLE TRIGGER trg_poultryrmpurchase_receiptlock;
ALTER TABLE waterrawmaterialpurchases   ENABLE TRIGGER trg_waterrmpurchase_receiptlock;
ALTER TABLE waterrawmaterialpurchases   ENABLE TRIGGER trg_waterrmpurchase_reversedlock;

COMMIT;
