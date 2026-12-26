-- 723_Gyimah_VariantTrackingProjects.postgres.sql
-- Phase 3 finish:
--   1. spgenericsale_soldtracking: for each line of a sale, the batches / serial
--      items it sold that have not come back yet -- the Exchange dialog lets the
--      user say which ones are coming back (and sells tracked replacements).
--   2. spgenericvariant_performance: the project filter now also splits returns
--      (by the sale line's project), purchases (by the purchase line's project),
--      extra inventory costs (by the stock they were added to) and related
--      expenses (by the expense's project split). Before, those were company-wide.
-- Plain functions only; no table changes.

-- share of one sale/purchase line for a project filter: NULL = whole company (1),
-- 0 = General (what no project holds), n = that project's share
CREATE OR REPLACE FUNCTION fngenericvariant_lineshare(p_farmid text, p_kind text, p_sourceid integer, p_lineid integer, p_projectid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN p_projectid IS NULL THEN 1::numeric
                WHEN p_projectid = 0 THEN GREATEST(1 - COALESCE((SELECT sum(a.share) FROM genericprojectallocations a
                                              WHERE a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = p_kind
                                                AND a.sourceid = p_sourceid AND a.sourcelineid = p_lineid), 0), 0)
                ELSE COALESCE((SELECT sum(a.share) FROM genericprojectallocations a
                               WHERE a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = p_kind
                                 AND a.sourceid = p_sourceid AND a.sourcelineid = p_lineid AND a.genericprojectid = p_projectid), 0) END;
$$;

-- share of one extra inventory cost on one product that sits with a project filter
CREATE OR REPLACE FUNCTION fngenericvariant_costshare(p_farmid text, p_costid integer, p_productid integer, p_projectid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    WITH ln AS (
        SELECT l.amount,
               CASE WHEN l.genericcostlayerid IS NOT NULL THEN
                        CASE WHEN p_projectid = 0 THEN CASE WHEN COALESCE(cl.scopekind, 'General') <> 'Project' THEN 1 ELSE 0 END
                             ELSE CASE WHEN cl.scopekind = 'Project' AND cl.genericprojectid = p_projectid THEN 1 ELSE 0 END END
                    WHEN l.genericpurchaseitemid IS NOT NULL THEN
                        fngenericvariant_lineshare(p_farmid, 'PurchaseLine', l.genericpurchaseid, l.genericpurchaseitemid, p_projectid)
                    ELSE CASE WHEN p_projectid = 0 THEN 1 ELSE 0 END END AS sh
        FROM genericinventorycostlines l
        LEFT JOIN genericcostlayers cl ON cl.genericcostlayerid = l.genericcostlayerid
        WHERE l.inventorycostid = p_costid AND l.genericproductid = p_productid AND l.farmid = p_farmid
    )
    SELECT CASE WHEN COALESCE(sum(abs(amount)), 0) = 0 THEN CASE WHEN p_projectid = 0 THEN 1 ELSE 0 END
                ELSE sum(abs(amount) * sh) / sum(abs(amount)) END FROM ln;
$$;

CREATE OR REPLACE FUNCTION spgenericvariant_performance(p_farmid text, p_from date, p_to date, p_projectid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE v_from date := COALESCE(p_from, '1900-01-01'::date); v_to date := COALESCE(p_to, (now() AT TIME ZONE 'utc')::date);
BEGIN
    RETURN (
    WITH sales AS (
        SELECT s.genericsaleid, s.saledate::date AS day, s.totalamount - COALESCE(s.taxamount, 0) AS revenue
        FROM genericsales s
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND NOT COALESCE(s.isdeleted, false)
          AND s.saledate >= v_from AND s.saledate < v_to + 1
    ), lines AS (
        SELECT i.genericsaleid, i.genericproductid, i.itemtype,
               i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1) AS baseqty,
               GREATEST(COALESCE(i.linetotal, 0) - CASE WHEN i.taxinclusive THEN COALESCE(i.taxamount, 0) ELSE 0 END, 0) AS net
        FROM genericsaleitems i JOIN sales s USING (genericsaleid)
    ), saletot AS (
        SELECT genericsaleid, sum(net) AS net FROM lines GROUP BY genericsaleid
    ), share AS (
        -- project share of each sale's product; whole company = 1
        SELECT l.genericsaleid, l.genericproductid,
               CASE WHEN p_projectid IS NULL THEN 1
                    WHEN p_projectid = 0 THEN 1 - COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                                           WHERE k.keytype = 'SaleProduct' AND k.keyid = l.genericsaleid AND k.productid = l.genericproductid), 0)
                    ELSE COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                   WHERE k.keytype = 'SaleProduct' AND k.keyid = l.genericsaleid AND k.productid = l.genericproductid
                                     AND k.projectid = p_projectid), 0) END AS share
        FROM (SELECT DISTINCT genericsaleid, genericproductid FROM lines WHERE itemtype = 'Product') l
    ), sold AS (
        SELECT l.genericproductid,
               sum(l.baseqty * sh.share) AS qty,
               sum(CASE WHEN st.net > 0 THEN s.revenue * l.net / st.net ELSE 0 END * sh.share) AS revenue,
               count(DISTINCT l.genericsaleid) FILTER (WHERE sh.share > 0) AS salecount,
               max(s.day) FILTER (WHERE sh.share > 0) AS lastsale
        FROM lines l JOIN sales s USING (genericsaleid) JOIN saletot st USING (genericsaleid)
        JOIN share sh ON sh.genericsaleid = l.genericsaleid AND sh.genericproductid = l.genericproductid
        WHERE l.itemtype = 'Product'
        GROUP BY l.genericproductid
    ), returned AS (
        -- 723: a return belongs to the project(s) of the sale line it came back from
        SELECT i.genericproductid,
               sum(rl.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1) * fngenericvariant_lineshare(p_farmid, 'SaleLine', r.genericsaleid, i.genericsaleitemid, p_projectid)) AS qty,
               sum(rl.revenueamount * fngenericvariant_lineshare(p_farmid, 'SaleLine', r.genericsaleid, i.genericsaleitemid, p_projectid)) AS revenue
        FROM genericsalereturnlines rl
        JOIN genericsalereturns r ON r.salereturnid = rl.salereturnid
        JOIN genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid
        JOIN genericsaleitems i ON i.genericsaleitemid = rl.genericsaleitemid
        WHERE r.farmid = p_farmid AND s.status = 'Approved' AND NOT COALESCE(s.isdeleted, false)
          AND r.returndate >= v_from AND r.returndate < v_to + 1 AND i.genericproductid IS NOT NULL
        GROUP BY i.genericproductid
    ), cogs AS (
        SELECT x.productid AS genericproductid,
               sum(x.amount * CASE WHEN p_projectid IS NULL THEN 1
                                   WHEN p_projectid = 0 THEN 1 - COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                        WHERE k.keytype = 'SaleProduct' AND k.keyid = x.keyid AND k.productid = x.productid), 0)
                                   ELSE COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                        WHERE k.keytype = 'SaleProduct' AND k.keyid = x.keyid AND k.productid = x.productid AND k.projectid = p_projectid), 0) END) AS cost
        FROM fngenericpnl_lines(p_farmid, v_from, v_to) x
        WHERE x.section = 'direct' AND x.productid IS NOT NULL AND x.line <> 'Inventory purchases'
        GROUP BY x.productid
    ), bought AS (
        -- 723: a purchase line counts for the project(s) it was bought for
        SELECT i.genericproductid,
               sum(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1) * fngenericvariant_lineshare(p_farmid, 'PurchaseLine', i.genericpurchaseid, i.genericpurchaseitemid, p_projectid)) AS qty,
               sum(i.linetotal * fngenericvariant_lineshare(p_farmid, 'PurchaseLine', i.genericpurchaseid, i.genericpurchaseitemid, p_projectid)) AS cost
        FROM genericpurchaseitems i JOIN genericpurchases pu ON pu.genericpurchaseid = i.genericpurchaseid
        WHERE pu.farmid = p_farmid AND pu.status = 'Approved' AND NOT COALESCE(pu.isdeleted, false)
          AND pu.purchasedate >= v_from AND pu.purchasedate < v_to + 1
        GROUP BY i.genericproductid
    ), landed AS (
        -- 723: an extra cost follows the stock it was added to (the layer's project,
        -- else the purchase line's project); company-wide is the report figure as before
        SELECT (x->>'productId')::integer AS genericproductid,
               sum((x->>'amount')::numeric * CASE WHEN p_projectid IS NULL THEN 1
                                                 ELSE fngenericvariant_costshare(p_farmid, (x->>'costId')::integer, (x->>'productId')::integer, p_projectid) END) AS amount
        FROM jsonb_array_elements(COALESCE(spgenericinventorycost_reportlines(p_farmid, v_from, v_to), '[]'::jsonb)) x
        WHERE x->>'status' = 'Approved'
        GROUP BY 1
    ), related AS (
        -- 723: a related expense counts for the project(s) the expense is split to
        SELECT l.productid AS genericproductid,
               sum(e.amount * l.share / 100.0 * CASE WHEN p_projectid IS NULL THEN 1
                    WHEN p_projectid = 0 THEN 1 - COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                                           WHERE k.keytype = 'Expense' AND k.keyid = e.genericexpenseid), 0)
                    ELSE COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                   WHERE k.keytype = 'Expense' AND k.keyid = e.genericexpenseid AND k.projectid = p_projectid), 0) END) AS amount
        FROM genericexpenseinventorylinks l JOIN genericexpenses e ON e.genericexpenseid = l.expenseid
        WHERE l.farmid = p_farmid AND NOT COALESCE(e.isdeleted, false) AND COALESCE(e.status, 'Approved') = 'Approved'
          AND e.expensedate >= v_from AND e.expensedate < v_to + 1
        GROUP BY l.productid
    ), stock AS (
        SELECT l.genericproductid, sum(l.remainingquantity) AS qty, sum(l.remainingcost) AS value,
               sum(COALESCE(l.deferredremainingcost, 0)) AS deferred, min(l.acquisitiondate) AS oldest
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.remainingquantity > 0
          AND (p_projectid IS NULL
               OR (p_projectid = 0 AND COALESCE(l.scopekind, 'General') <> 'Project')
               OR (l.scopekind = 'Project' AND l.genericprojectid = p_projectid))
        GROUP BY l.genericproductid
    ), prods AS (
        SELECT p.* FROM genericproducts p
        WHERE p.farmid = p_farmid AND p.isdeleted IS NOT TRUE AND COALESCE(p."ItemType", 'Product') <> 'Service'
          AND (p.genericproductfamilyid IS NOT NULL
               OR p.genericproductid IN (SELECT genericproductid FROM sold UNION SELECT genericproductid FROM stock
                                         UNION SELECT genericproductid FROM cogs UNION SELECT genericproductid FROM bought))
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', p.genericproductid, 'name', p.productname, 'sku', p.sku,
        'familyId', p.genericproductfamilyid, 'familyName', f.name, 'label', fngenericvariant_label(p.genericproductid),
        'values', CASE WHEN p.genericproductfamilyid IS NULL THEN '[]'::jsonb ELSE fngenericvariant_values(p.genericproductid) END,
        'categoryId', p.genericproductcategoryid, 'category', c.name, 'unit', p.unitofmeasure,
        'tracking', COALESCE(p.trackingmethod, 'Quantity'), 'isActive', p.isactive IS NOT FALSE,
        'unitsSold', round(COALESCE(so.qty, 0), 3), 'unitsReturned', round(COALESCE(re.qty, 0), 3),
        'salesCount', COALESCE(so.salecount, 0), 'lastSale', so.lastsale,
        'revenue', round(COALESCE(so.revenue, 0), 2), 'returns', round(COALESCE(re.revenue, 0), 2),
        'netRevenue', round(COALESCE(so.revenue, 0) - COALESCE(re.revenue, 0), 2),
        'cogs', round(COALESCE(cg.cost, 0), 2),
        'grossProfit', round(COALESCE(so.revenue, 0) - COALESCE(re.revenue, 0) - COALESCE(cg.cost, 0), 2),
        'boughtQty', round(COALESCE(bo.qty, 0), 3), 'boughtCost', round(COALESCE(bo.cost, 0), 2),
        'additionalCosts', round(COALESCE(la.amount, 0), 2), 'relatedExpenses', round(COALESCE(rx.amount, 0), 2),
        'stock', round(COALESCE(CASE WHEN p_projectid IS NULL THEN p.currentstock ELSE st.qty END, 0), 3),
        'stockValue', round(COALESCE(st.value, 0), 2), 'deferred', round(COALESCE(st.deferred, 0), 2),
        'oldestStock', st.oldest, 'reorderLevel', COALESCE(p.minimumstockalert, 0))
        ORDER BY COALESCE(f.name, p.productname), fngenericvariant_label(p.genericproductid), p.productname), '[]'::jsonb)
    FROM prods p
    LEFT JOIN genericproductfamilies f ON f.familyid = p.genericproductfamilyid
    LEFT JOIN genericproductcategories c ON c.genericproductcategoryid = p.genericproductcategoryid
    LEFT JOIN sold so ON so.genericproductid = p.genericproductid
    LEFT JOIN returned re ON re.genericproductid = p.genericproductid
    LEFT JOIN cogs cg ON cg.genericproductid = p.genericproductid
    LEFT JOIN bought bo ON bo.genericproductid = p.genericproductid
    LEFT JOIN landed la ON la.genericproductid = p.genericproductid
    LEFT JOIN related rx ON rx.genericproductid = p.genericproductid
    LEFT JOIN stock st ON st.genericproductid = p.genericproductid);
END $$;

-- the batches / serial items each line of a sale took out that have not come back
CREATE OR REPLACE FUNCTION spgenericsale_soldtracking(p_farmid text, p_saleid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH t AS (
        SELECT m.genericsaleitemid AS lineid, t.genericbatchid AS batchid, t.genericunitid AS unitid, sum(-t.quantity) AS qty
        FROM genericstockmovements m
        JOIN genericstockmovementtracking t ON t.genericstockmovementid = m.genericstockmovementid
        JOIN genericsales s ON s.genericsaleid = p_saleid AND s.farmid = p_farmid
        WHERE m.farmid = p_farmid AND m.referencetype = 'Sale' AND m.referenceid = p_saleid
          AND m.movementtype IN ('SaleOut', 'ReturnIn') AND m.genericsaleitemid IS NOT NULL
        GROUP BY 1, 2, 3
        HAVING sum(-t.quantity) > 0.0000005
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'saleItemId', i.genericsaleitemid, 'productId', i.genericproductid,
               'method', public.fngenericinventory_method(p_farmid, i.genericproductid),
               'unitFactor', COALESCE(NULLIF(i.unitfactor, 0), 1),
               'rows', (SELECT COALESCE(jsonb_agg(CASE WHEN t.unitid IS NOT NULL
                                    THEN jsonb_build_object('unitId', t.unitid, 'quantity', 1,
                                                            'identifier', public.fngenericinventory_unitlabel(t.unitid))
                                    ELSE jsonb_build_object('batchId', t.batchid, 'quantity', round(t.qty, 6),
                                                            'label', public.fngenericinventory_batchlabel(t.batchid),
                                                            'expiry', b.expirydate) END
                                    ORDER BY t.batchid, t.unitid), '[]'::jsonb)
                        FROM t LEFT JOIN genericinventorybatches b ON b.genericinventorybatchid = t.batchid
                        WHERE t.lineid = i.genericsaleitemid))
           ORDER BY i.genericsaleitemid), '[]'::jsonb)
    FROM genericsaleitems i JOIN genericsales s ON s.genericsaleid = i.genericsaleid
    WHERE i.genericsaleid = p_saleid AND s.farmid = p_farmid AND i.itemtype = 'Product' AND i.genericproductid IS NOT NULL
      AND public.fngenericinventory_method(p_farmid, i.genericproductid) <> 'Quantity';
$$;
