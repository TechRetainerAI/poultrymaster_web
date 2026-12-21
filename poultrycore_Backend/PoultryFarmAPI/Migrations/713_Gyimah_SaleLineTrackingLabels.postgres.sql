-- 713: a sale line says which batch (and expiry) or which item left: never the cost.
-- Approved lines read what actually went out (the SaleOut movement's tracking rows, linked by
-- genericsaleitemid, so an auto-picked FEFO batch shows too); a draft reads the picks entered.
-- spgenericsale_getbyid_rs2 gains one column, trackinglabels jsonb [{label, quantity, expiryDate, kind}].

CREATE OR REPLACE FUNCTION public.fngenericsale_linetrackinglabels(p_farmid text, p_itemid integer, p_draft jsonb)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH out_rows AS (
        SELECT t.genericbatchid, t.genericunitid, -SUM(t.quantity) AS qty
        FROM   genericstockmovements m
        JOIN   genericstockmovementtracking t ON t.genericstockmovementid = m.genericstockmovementid
        WHERE  m.farmid = p_farmid AND m.genericsaleitemid = p_itemid AND m.movementtype = 'SaleOut'
        GROUP  BY t.genericbatchid, t.genericunitid
    ), draft_rows AS (
        SELECT NULLIF(d->>'batchId', '')::int AS genericbatchid, NULLIF(d->>'unitId', '')::int AS genericunitid,
               COALESCE(NULLIF(d->>'quantity', '')::numeric, 1) AS qty, d->>'identifier' AS ident
        FROM   jsonb_array_elements(CASE WHEN jsonb_typeof(p_draft) = 'array' THEN p_draft ELSE '[]'::jsonb END) d
        WHERE  NOT EXISTS (SELECT 1 FROM out_rows)
    ), rows_ AS (
        SELECT genericbatchid, genericunitid, qty, NULL::text AS ident FROM out_rows
        UNION ALL SELECT genericbatchid, genericunitid, qty, ident FROM draft_rows
    )
    SELECT jsonb_agg(jsonb_build_object(
               'kind', CASE WHEN r.genericbatchid IS NOT NULL THEN 'batch' ELSE 'unit' END,
               'label', COALESCE(u.identifiervalue, b.lotnumber, b.internalref, r.ident, '—'),
               'quantity', r.qty,
               'expiryDate', b.expirydate)
             ORDER BY b.expirydate NULLS LAST, COALESCE(u.identifiervalue, b.lotnumber, b.internalref, r.ident))
    FROM   rows_ r
    LEFT   JOIN genericinventorybatches b ON b.genericinventorybatchid = r.genericbatchid AND b.farmid = p_farmid
    LEFT   JOIN genericinventoryunits   u ON u.genericinventoryunitid  = r.genericunitid  AND u.farmid = p_farmid;
$f$;

DROP FUNCTION IF EXISTS public.spgenericsale_getbyid_rs2(integer, text);
CREATE FUNCTION public.spgenericsale_getbyid_rs2(p_genericsaleid integer, p_farmid text)
 RETURNS TABLE(genericsaleitemid integer, genericsaleid integer, farmid text, itemtype character varying, genericproductid integer, genericserviceid integer, description character varying, quantity numeric, unitprice numeric, discountamount numeric, linetotal numeric, costamount numeric, notes character varying, saleunit character varying, unitfactor numeric, taxmode character varying, taxprofileid integer, taxrate numeric, taxamount numeric, taxinclusive boolean, trackingdraft jsonb, trackingmethod text, trackinglabels jsonb)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT i.GenericSaleItemId, i.GenericSaleId, i.FarmId,
           i.ItemType, i.GenericProductId, i.GenericServiceId,
           i.Description, i.Quantity, i.UnitPrice,
           i.DiscountAmount, i.LineTotal, i.CostAmount,
           i.Notes, i.SaleUnit, i.UnitFactor,
           COALESCE(i.TaxMode, 'Auto'), i.TaxProfileId,
           COALESCE(i.TaxRate, 0), COALESCE(i.TaxAmount, 0),
           COALESCE(i.TaxInclusive, FALSE),
           i.trackingdraft, COALESCE(i.trackingmethod, p.trackingmethod, 'Quantity')::text,
           CASE WHEN COALESCE(i.trackingmethod, p.trackingmethod, 'Quantity') IN ('Batch', 'Serial')
                THEN public.fngenericsale_linetrackinglabels(i.FarmId, i.GenericSaleItemId, i.trackingdraft) END
    FROM GenericSaleItems i
    LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
    WHERE i.GenericSaleId = p_genericsaleid AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericSaleItemId;
$function$;
