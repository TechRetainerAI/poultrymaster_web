-- =============================================================================
-- 607_Gyimah_CashAccountDeleteLikeWater.postgres.sql
--
-- Poultry and Generic "Remove account" now works like Water's
-- (spwatercashaccount_delete):
--   * an account nothing refers to is DELETED;
--   * an account with any history (transactions, transfers, payments,
--     expenses, payroll, loans, settings that point at it, ...) is made
--     INACTIVE instead, so those records stay intact.
-- Before this, both sides always made the account inactive.
--
-- Returns 'deleted' or 'deactivated', as Water's does. The return type changes
-- (void -> text), so the functions are dropped and recreated. No other
-- database function calls them; the API runs them with SELECT * and ignores
-- the result.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------- Poultry ----
DROP FUNCTION IF EXISTS public.sppoultrycashaccount_delete(integer, text);

CREATE FUNCTION public.sppoultrycashaccount_delete(p_poultrycashaccountid integer, p_farmid text)
RETURNS text
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id int := p_poultrycashaccountid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM poultrycashaccounts a
                   WHERE a.poultrycashaccountid = v_id AND a.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Cash account not found.';
    END IF;

    IF EXISTS (SELECT 1 FROM poultrycashtransactions x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrycashtransfers x WHERE x.frompoultrycashaccountid = v_id OR x.topoultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrycashreconciliations x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryemployeecredits x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryemployeeloans x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryemployeeloanrepayments x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryloans x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryloanpayments x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryownermoney x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrypayments x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrycustomerrefunds x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrysupplierpayments x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrysupplierrefunds x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrypayrollruns x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrypayrolltemplates x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrypurchasereceipts x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrypurchasereversalpayments x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultrybatchreversalpayments x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryrawmaterialpurchases x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryfeedproductionadditionalcosts x WHERE x.paidfromcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM poultryfeedproductionbatchlines x WHERE x.paidfromcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM mainflockbatch x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM expense x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM sale x WHERE x.poultrycashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM recurringexpensetemplates x WHERE x.module = 'poultry' AND x.cashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM recurringexpenseoccurrences x WHERE x.module = 'poultry' AND x.cashaccountid = v_id) THEN
        UPDATE poultrycashaccounts a
        SET    isactive = FALSE, updatedat = (now() at time zone 'utc')
        WHERE  a.poultrycashaccountid = v_id AND a.farmid = p_farmid;
        RETURN 'deactivated';
    END IF;

    DELETE FROM poultrycashaccounts a
    WHERE  a.poultrycashaccountid = v_id AND a.farmid = p_farmid;
    RETURN 'deleted';
END;
$function$;

-- ---------------------------------------------------------------- Generic ----
DROP FUNCTION IF EXISTS public.spgenericcashaccount_delete(integer, text);

CREATE FUNCTION public.spgenericcashaccount_delete(p_genericcashaccountid integer, p_farmid text)
RETURNS text
LANGUAGE plpgsql
AS $function$
DECLARE
    v_id int := p_genericcashaccountid;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcashaccounts a
                   WHERE a.genericcashaccountid = v_id AND a.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Cash account not found.';
    END IF;

    IF EXISTS (SELECT 1 FROM genericcashtransactions x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcashtransfers x WHERE x.fromgenericcashaccountid = v_id OR x.togenericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcashreconciliations x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcashpaymentallocations x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcashauditlog x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcashaccountdefaults x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericbusinesssettings x WHERE x.defaultexpensecashaccountid = v_id OR x.defaultcashaccountforpayments = v_id)
       OR EXISTS (SELECT 1 FROM genericemployeecredits x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericemployeeloans x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericemployeeloanrepayments x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcustomerpayments x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcustomercreditrefunds x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericsupplierpayments x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericsupplierrefunds x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericsales x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericpurchases x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericexpenses x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericrecurringexpenses x WHERE x.defaultcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericsubscriptions x WHERE x.defaultcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericstaff x WHERE x.defaultcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericstaffpayments x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericpayrollruns x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericpayrolltemplates x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcapitalassets x WHERE x.disposalcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericcapitalassetcosts x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericownercontributiondraws x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericpartnerdistributions x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM genericpartnerloans x WHERE x.genericcashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM recurringexpensetemplates x WHERE x.module = 'generic' AND x.cashaccountid = v_id)
       OR EXISTS (SELECT 1 FROM recurringexpenseoccurrences x WHERE x.module = 'generic' AND x.cashaccountid = v_id) THEN
        UPDATE genericcashaccounts a
        SET    isactive = FALSE, updatedat = (now() at time zone 'utc')
        WHERE  a.genericcashaccountid = v_id AND a.farmid = p_farmid;
        RETURN 'deactivated';
    END IF;

    DELETE FROM genericcashaccounts a
    WHERE  a.genericcashaccountid = v_id AND a.farmid = p_farmid;
    RETURN 'deleted';
END;
$function$;

COMMIT;
