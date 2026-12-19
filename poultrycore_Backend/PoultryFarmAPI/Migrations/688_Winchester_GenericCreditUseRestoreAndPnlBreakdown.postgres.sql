-- =============================================================================
-- 688_Winchester_GenericCreditUseRestoreAndPnlBreakdown.postgres.sql
--
-- Two Generic money fixes found while testing the Cleaning service (Report 62).
--
-- 1. Credit applied on a sale uses up the client's credit records again.
--    489 added this to spgenericsale_approve: credit left by customer payments
--    (genericcustomercredits, ReferenceType 'CustomerPayment') is used up oldest
--    first by fngenericcustomercredit_consume. 630 and 677 (Emma) re-created
--    spgenericsale_approve without that call, so since about 11 Dec the credit
--    records stay "Active" with their full amount after being applied, and the
--    client looks as if they still have that credit to spend or refund.
--    Here: the one call is added back at the top of step "5. Credit application",
--    nothing else in the function changes. Skipped when the call is already there.
--
--    Repair: for every client whose credit was applied on or after 11 Dec, the
--    part that was not used up is used up now. It is the gap between what was
--    applied plus refunded and what the credit records show as used, and never
--    more than what was applied since 11 Dec.
--
-- 2. spgenericreport_pnl_breakdown failed with "column pr.netpay does not exist":
--    genericpayrollruns has totalnetpay (netpay is a column of the payroll items).
--    Only that word changes. Skipped when already fixed.
--
-- Safe to run more than once. No BEGIN/COMMIT (RunMigration wraps the file).
-- =============================================================================

DO $fix688$
DECLARE
    v_def  text;
    v_old  text;
    v_n    int;
    v_r    record;
    v_left numeric;
BEGIN
    IF to_regprocedure('public.fngenericcustomercredit_consume(text,integer,numeric)') IS NULL THEN
        RAISE EXCEPTION '688: fngenericcustomercredit_consume is missing (migration 489 first).';
    END IF;

    -- ---- 1. spgenericsale_approve: use the client's credit records up -------
    v_def := pg_get_functiondef('public.spgenericsale_approve(integer,text,text)'::regprocedure);
    IF position('fngenericcustomercredit_consume' IN v_def) = 0 THEN
        v_old := E'-- 5. Credit application\n    IF (v_applycreditamount > 0 AND v_customerid IS NOT NULL) THEN\n';
        v_n := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
        IF v_n <> 1 THEN
            RAISE EXCEPTION '688: spgenericsale_approve is not the expected shape (found the credit step % times).', v_n;
        END IF;
        EXECUTE replace(v_def, v_old, v_old ||
E'        -- 489/688: credit left by customer payments is used up, oldest first.\n'
 || E'        PERFORM public.fngenericcustomercredit_consume(p_farmid, v_customerid, v_applycreditamount);\n');
    END IF;

    -- ---- 1b. Repair what was applied since 11 Dec and not used up ---------
    FOR v_r IN
        WITH c AS (
            SELECT DISTINCT a.farmid, a.genericcustomerid
            FROM   genericcustomercreditapplications a
            WHERE  a.createdat >= '2026-12-11'
        )
        SELECT c.farmid, c.genericcustomerid,
               (SELECT COALESCE(SUM(a.amountapplied), 0) FROM genericcustomercreditapplications a
                 WHERE a.farmid = c.farmid AND a.genericcustomerid = c.genericcustomerid) AS applied_all,
               (SELECT COALESCE(SUM(a.amountapplied), 0) FROM genericcustomercreditapplications a
                 WHERE a.farmid = c.farmid AND a.genericcustomerid = c.genericcustomerid AND a.createdat >= '2026-12-11') AS applied_recent,
               (SELECT COALESCE(SUM(rf.amount), 0) FROM genericcustomercreditrefunds rf
                 WHERE rf.farmid = c.farmid AND rf.genericcustomerid = c.genericcustomerid) AS refunded,
               (SELECT COALESCE(SUM(cr."Amount" - cr."RemainingBalance"), 0) FROM genericcustomercredits cr
                 WHERE cr."FarmId" = c.farmid AND cr."GenericCustomerId" = c.genericcustomerid
                   AND cr."ReferenceType" = 'CustomerPayment') AS used
        FROM c
    LOOP
        v_left := LEAST(v_r.applied_all + v_r.refunded - v_r.used, v_r.applied_recent);
        IF v_left > 0 THEN
            PERFORM public.fngenericcustomercredit_consume(v_r.farmid, v_r.genericcustomerid, v_left);
        END IF;
    END LOOP;

    -- ---- 2. spgenericreport_pnl_breakdown: payroll runs' column ------------
    IF to_regproc('public.spgenericreport_pnl_breakdown') IS NOT NULL THEN
        v_def := pg_get_functiondef('public.spgenericreport_pnl_breakdown'::regproc);
        IF position('SUM(pr.netpay)' IN v_def) > 0 THEN
            EXECUTE replace(v_def, 'SUM(pr.netpay)', 'SUM(pr.totalnetpay)');
        END IF;
    END IF;
END;
$fix688$;
