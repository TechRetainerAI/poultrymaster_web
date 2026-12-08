-- =============================================================================
-- 614_Enock_GenericExpensePurchaseProducts.postgres.sql
--
-- Generic Expenses -> eye icon on an expense made by a purchase ("Made by a
-- purchase (only the part expensed at purchase)"): the popup now shows WHAT
-- was bought. spgenericexpense_getall does not return the expense's
-- sourceid, so this read-only function resolves it and returns the purchase
-- and its lines, with the part of each line this expense carries:
--   * a line of an item that does not track stock: all of it;
--   * a stock line: the line amount (after discounts) x the share of its cost
--     layers expensed when the purchase was approved, across every
--     piece the layer was later split into (transfers / 613 reassignments),
--     so the figure does not change when stock moves.
-- Read-only. Generic engine only. Needs 613 (fngenericpurchase_linelayers).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fngenericexpense_purchaseproducts(p_farmid text, p_expenseid integer)
RETURNS jsonb
LANGUAGE plpgsql STABLE AS $f$
DECLARE
    e  genericexpenses%ROWTYPE;
    pu genericpurchases%ROWTYPE;
BEGIN
    SELECT * INTO e FROM genericexpenses WHERE genericexpenseid = p_expenseid AND farmid = p_farmid;
    IF NOT FOUND OR e.sourcetype IS DISTINCT FROM 'Purchase' OR e.sourceid IS NULL THEN RETURN NULL; END IF;
    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = e.sourceid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;

    RETURN jsonb_build_object(
        'purchaseId',   pu.genericpurchaseid,
        'reference',    COALESCE(NULLIF(pu.invoicenumber, ''), 'Purchase #' || pu.genericpurchaseid),
        'purchaseDate', pu.purchasedate,
        'status',       pu.status,
        'supplier',     (SELECT s.suppliername FROM genericsuppliers s WHERE s.genericsupplierid = pu.genericsupplierid),
        'total',        pu.totalamount,
        'lines', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'lineId',            x.genericpurchaseitemid,
                       'productId',         x.genericproductid,
                       'product',           COALESCE(NULLIF(x.description, ''), x.productname),
                       'quantity',          x.quantity,
                       'unit',              COALESCE(NULLIF(x.purchaseunit, ''), x.unitofmeasure),
                       'unitCost',          x.unitcost,
                       'lineTotal',         x.linetotal,
                       'tracksStock',       x.trackinventory,
                       'recognitionPolicy', x.policy,
                       'expensed',          x.expensed)
                   ORDER BY x.genericpurchaseitemid)
            FROM (
                SELECT i.genericpurchaseitemid, i.genericproductid, i.description, p.productname, p.unitofmeasure,
                       i.quantity, i.purchaseunit, i.unitcost,
                       COALESCE(i.linetotal, i.quantity * i.unitcost - COALESCE(i.discountamount, 0)) AS linetotal,
                       COALESCE(p.trackinventory, false) AS trackinventory,
                       CASE WHEN NOT COALESCE(p.trackinventory, false) THEN 'EXPENSE_AT_PURCHASE'
                            ELSE (SELECT CASE WHEN count(DISTINCT l.recognitionpolicy) > 1 THEN 'MIXED' ELSE min(l.recognitionpolicy) END
                                  FROM public.fngenericpurchase_linelayers(p_farmid, pu.genericpurchaseid, i.genericpurchaseitemid) y
                                  JOIN genericcostlayers l ON l.genericcostlayerid = y.layerid) END AS policy,
                       CASE WHEN NOT COALESCE(p.trackinventory, false)
                            THEN COALESCE(i.linetotal, i.quantity * i.unitcost - COALESCE(i.discountamount, 0))
                            -- the line's own amount (after discounts) times the share of its stock
                            -- cost that was expensed at purchase
                            ELSE COALESCE((SELECT ROUND(COALESCE(i.linetotal, i.quantity * i.unitcost - COALESCE(i.discountamount, 0))
                                                        * SUM(l.totalcost - COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost, 0))
                                                        / NULLIF(SUM(l.totalcost), 0), 2)
                                           FROM public.fngenericpurchase_linelayers(p_farmid, pu.genericpurchaseid, i.genericpurchaseitemid) y
                                           JOIN genericcostlayers l ON l.genericcostlayerid = y.layerid), 0) END AS expensed
                FROM genericpurchaseitems i
                LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
                WHERE i.genericpurchaseid = pu.genericpurchaseid
            ) x), '[]'::jsonb));
END $f$;
