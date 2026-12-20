-- 700: Generic purchase details show each line's Tax and Recoverability.
--
-- 629 added the line tax columns (taxmode, taxrate, taxamount, recoverability, ...)
-- to genericpurchaseitems and saves them, but spgenericpurchase_getbyid_rs2 (last
-- defined in 472) was never updated. The API reads those columns as optional, so
-- every line came back with tax 0 and no recoverability, and the purchase page
-- showed "—" in the Tax and Recoverability columns.
--
-- Fix: return the nine tax columns too. Read-only; no data changes.
-- Drop + create because the RETURNS TABLE shape changes.

DROP FUNCTION IF EXISTS public.spgenericpurchase_getbyid_rs2(integer, text);
CREATE FUNCTION public.spgenericpurchase_getbyid_rs2(p_genericpurchaseid integer, p_farmid text)
 RETURNS TABLE(genericpurchaseitemid integer, genericpurchaseid integer, farmid text, genericproductid integer,
               description text, quantity numeric, unitcost numeric, discountamount numeric, linetotal numeric,
               notes text, purchaseunit text, unitfactor numeric,
               taxmode text, taxprofileid integer, taxrate numeric, taxamount numeric, taxinclusive boolean,
               recoverability text, recoverypercent numeric, recoverableamount numeric, nonrecoverableamount numeric)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    SELECT i.genericpurchaseitemid, i.genericpurchaseid, i.farmid::text, i.genericproductid,
           i.description::text, i.quantity, i.unitcost, i.discountamount, i.linetotal, i.notes::text,
           i.purchaseunit::text, i.unitfactor,
           i.taxmode::text, i.taxprofileid, i.taxrate, i.taxamount, i.taxinclusive,
           i.recoverability::text, i.recoverypercent, i.recoverableamount, i.nonrecoverableamount
    FROM   genericpurchaseitems i
    WHERE  i.genericpurchaseid = p_genericpurchaseid AND i.farmid = p_farmid
    ORDER  BY i.genericpurchaseitemid;
END
$function$;
