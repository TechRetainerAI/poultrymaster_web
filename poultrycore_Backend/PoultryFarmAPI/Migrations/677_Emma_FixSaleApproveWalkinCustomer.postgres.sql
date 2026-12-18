-- =============================================================================
-- 677  Fix: Sale approval fails for walk-in sales with
--      'Key (genericcustomerid)=(0) is not present in table "genericcustomers"'
--
--      The customer payment INSERT used COALESCE(v_customerid, 0) which
--      turns a NULL walk-in customer into 0, violating the FK.
--      Fix: use v_customerid directly (the column is nullable).
-- =============================================================================

DO $fix$
DECLARE v_src text;
BEGIN
    SELECT prosrc INTO v_src FROM pg_proc WHERE proname = 'spgenericsale_approve';
    IF v_src IS NULL THEN RAISE NOTICE 'spgenericsale_approve not found'; RETURN; END IF;
    v_src := replace(v_src, 'COALESCE(v_customerid, 0)', 'v_customerid');
    EXECUTE 'CREATE OR REPLACE FUNCTION spgenericsale_approve(p_genericsaleid integer, p_farmid text, p_approvedby text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $func$' || v_src || '$func$';
END $fix$;
