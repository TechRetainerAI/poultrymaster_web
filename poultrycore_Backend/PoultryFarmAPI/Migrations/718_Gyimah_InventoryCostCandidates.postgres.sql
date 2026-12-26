-- 718: what the Add Inventory Cost dialog can attach a cost to.
--   no product  -> the products that have stock acquisitions (searchable)
--   a product   -> its acquisitions (purchases, opening stock, production…),
--                  its batches and its individual items, each with what is
--                  still on hand, so the user picks exactly what the cost was for.
-- Read only. Cost figures are included: the dialog is behind generic.deferred-costs.

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_candidates(p_farmid text, p_productid integer DEFAULT NULL, p_search text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH q AS (SELECT NULLIF(btrim(COALESCE(p_search, '')), '') AS s),
    top AS (
        -- an acquisition: a layer that is not a piece split off another
        SELECT l.*, (SELECT COALESCE(SUM(x.remainingquantity), 0) FROM public.fngenericlandedcost_tree(l.genericcostlayerid) t
                     JOIN genericcostlayers x ON x.genericcostlayerid = t.layerid) AS onhand
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.splitfromlayerid IS NULL
          AND (p_productid IS NULL OR l.genericproductid = p_productid)
    )
    SELECT CASE WHEN p_productid IS NULL THEN
        jsonb_build_object('products', COALESCE((
            SELECT jsonb_agg(z ORDER BY z->>'name') FROM (
                SELECT jsonb_build_object('productId', p.genericproductid, 'name', p.productname,
                                          'unit', COALESCE(NULLIF(p.unitofmeasure, ''), 'unit'),
                                          'tracking', COALESCE(p.trackingmethod, 'Quantity'),
                                          'onHand', SUM(t.onhand), 'acquisitions', COUNT(*)) AS z
                FROM top t JOIN genericproducts p ON p.genericproductid = t.genericproductid, q
                WHERE NOT COALESCE(p.isdeleted, false)
                  AND (q.s IS NULL OR p.productname ILIKE '%' || q.s || '%' OR COALESCE(p.sku, '') ILIKE '%' || q.s || '%')
                GROUP BY p.genericproductid, p.productname, p.unitofmeasure, p.trackingmethod
                ORDER BY (SUM(t.onhand) > 0) DESC, p.productname
                LIMIT 50) x), '[]'::jsonb))
    ELSE (
        SELECT jsonb_build_object(
            'product', jsonb_build_object('productId', p.genericproductid, 'name', p.productname,
                                          'unit', COALESCE(NULLIF(p.unitofmeasure, ''), 'unit'),
                                          'tracking', COALESCE(p.trackingmethod, 'Quantity'),
                                          'onHand', (SELECT COALESCE(SUM(onhand), 0) FROM top)),
            'acquisitions', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                    'layerId', t.genericcostlayerid, 'sourceType', t.sourcetype, 'date', t.acquisitiondate,
                    'purchaseId', t.purchaseid, 'purchaseItemId', m.sourcelineid,
                    'invoice', COALESCE(NULLIF(pu.invoicenumber, ''), CASE WHEN t.purchaseid IS NOT NULL THEN '#' || t.purchaseid END),
                    'supplier', s.suppliername, 'quantity', t.originalquantity, 'onHand', t.onhand,
                    'unitCost', t.unitcost, 'totalCost', t.totalcost, 'policy', COALESCE(t.currentrecognitionpolicy, t.recognitionpolicy),
                    'batchId', t.genericbatchid, 'batch', COALESCE(b.lotnumber, b.internalref),
                    'unitId', t.genericunitid, 'identifier', u.identifiervalue)
                    ORDER BY t.acquisitiondate DESC NULLS LAST, t.genericcostlayerid DESC)
                FROM top t
                LEFT JOIN genericstockmovements m ON m.genericstockmovementid = t.sourcemovementid
                LEFT JOIN genericpurchases pu ON pu.genericpurchaseid = t.purchaseid
                LEFT JOIN genericsuppliers s ON s.genericsupplierid = COALESCE(t.supplierid, pu.genericsupplierid)
                LEFT JOIN genericinventorybatches b ON b.genericinventorybatchid = t.genericbatchid
                LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = t.genericunitid), '[]'::jsonb),
            'batches', COALESCE((
                SELECT jsonb_agg(jsonb_build_object('batchId', b.genericinventorybatchid, 'lot', COALESCE(b.lotnumber, b.internalref),
                                                    'expiry', b.expirydate, 'onHand', b.qtyonhand) ORDER BY b.genericinventorybatchid DESC)
                FROM genericinventorybatches b WHERE b.farmid = p_farmid AND b.genericproductid = p.genericproductid
                  AND EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid)), '[]'::jsonb),
            'units', COALESCE((
                SELECT jsonb_agg(z ORDER BY (z->>'owned')::boolean DESC, z->>'identifier') FROM (
                    SELECT jsonb_build_object('unitId', u.genericinventoryunitid, 'identifier', u.identifiervalue,
                                              'owned', u.ownership = 'Owned', 'disposition', u.disposition,
                                              'cost', (SELECT l.remainingcost FROM genericcostlayers l WHERE l.genericcostlayerid = u.currentlayerid)) AS z
                    FROM genericinventoryunits u, q
                    WHERE u.farmid = p_farmid AND u.genericproductid = p.genericproductid
                      AND (q.s IS NULL OR u.identifiervalue ILIKE '%' || q.s || '%')
                    LIMIT 200) x), '[]'::jsonb))
        FROM genericproducts p WHERE p.genericproductid = p_productid AND p.farmid = p_farmid)
    END;
$f$;
