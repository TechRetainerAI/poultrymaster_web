-- =============================================================================
-- 674  Fix: Purchase approval fails with
--      'cannot insert a non-DEFAULT value into column "paymentstatus"'
--
--      genericexpenses.paymentstatus is GENERATED ALWAYS (computed from
--      amountpaid vs amount). The approve SP tried to INSERT an explicit
--      value. Remove paymentstatus from both INSERT statements.
-- =============================================================================

-- Read the current function body from pg_proc, patch it, and re-create.
-- Simpler: just re-create the two INSERT statements in the approve function.

DO $fix$
DECLARE
    v_src text;
BEGIN
    -- Get current function source
    SELECT prosrc INTO v_src FROM pg_proc WHERE proname = 'spgenericpurchase_approve';
    IF v_src IS NULL THEN RAISE NOTICE 'spgenericpurchase_approve not found, skipping'; RETURN; END IF;

    -- Replace the autotax INSERT (line with pretaxamount)
    v_src := replace(v_src,
        'INSERT INTO genericexpenses (farmid, expensedate, amount, pretaxamount, taxamount, taxrate, taxmode, recoverability, recoverableamount, nonrecoverableamount, amountpaid, balance, paymentmethod, paymentstatus, genericcashaccountid',
        'INSERT INTO genericexpenses (farmid, expensedate, amount, pretaxamount, taxamount, taxrate, taxmode, recoverability, recoverableamount, nonrecoverableamount, amountpaid, balance, paymentmethod, genericcashaccountid');

    -- Remove the paymentstatus VALUE from autotax INSERT
    v_src := replace(v_src,
        E'CASE WHEN v_balance <= 0 THEN ''Paid'' WHEN v_amountpaid > 0 THEN ''PartiallyPaid'' ELSE ''Unpaid'' END,\n                v_cashaccountid, v_supplierid,\n                ''Purchase '' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE('' — '' || v_suppliername, ''''),\n                ''Auto-created from purchase approval''',
        E'v_cashaccountid, v_supplierid,\n                ''Purchase '' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE('' — '' || v_suppliername, ''''),\n                ''Auto-created from purchase approval''');

    -- Replace the legacy INSERT
    v_src := replace(v_src,
        'INSERT INTO genericexpenses (farmid, expensedate, amount, amountpaid, balance, paymentmethod, paymentstatus, genericcashaccountid',
        'INSERT INTO genericexpenses (farmid, expensedate, amount, amountpaid, balance, paymentmethod, genericcashaccountid');

    -- Remove the paymentstatus VALUE from legacy INSERT
    v_src := replace(v_src,
        E'CASE WHEN v_amountpaid > 0 THEN ''Cash'' ELSE ''Credit'' END,\n                CASE WHEN v_balance <= 0 THEN ''Paid'' WHEN v_amountpaid > 0 THEN ''PartiallyPaid'' ELSE ''Unpaid'' END,\n                v_cashaccountid, v_supplierid,\n                ''Purchase '' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE('' — '' || v_suppliername, ''''),\n                ''Auto-created from purchase approval''',
        E'CASE WHEN v_amountpaid > 0 THEN ''Cash'' ELSE ''Credit'' END,\n                v_cashaccountid, v_supplierid,\n                ''Purchase '' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE('' — '' || v_suppliername, ''''),\n                ''Auto-created from purchase approval''');

    -- Re-create the function
    EXECUTE 'CREATE OR REPLACE FUNCTION spgenericpurchase_approve(p_genericpurchaseid integer, p_farmid text, p_approvedby text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $func$' || v_src || '$func$';

    RAISE NOTICE 'spgenericpurchase_approve patched: removed paymentstatus from expense INSERTs';
END $fix$;
