-- 737: The Inventory balance report shows what cars really cost.
-- It used the cost price typed on the product, which a vehicle model does not have, so cars showed 0.00 (the tester's
-- "2 units with value GHS 0.00"). Vehicle models now use the cost held on the cars in stock. Like every other item, a
-- past period is valued at today's cost; when no car of the model is left, at what its cars cost on average.
-- Idempotent. Needs 736. Only this report changes.

CREATE OR REPLACE FUNCTION fngenericcar_modelcosts(p_farmid text) RETURNS TABLE(genericproductid integer, heldqty numeric, heldvalue numeric, unitcost numeric)
LANGUAGE sql STABLE AS $f$
    SELECT x.genericproductid, x.q, x.v,
           COALESCE(CASE WHEN x.q > 0 THEN x.v / x.q END, x.allcost / NULLIF(x.allqty, 0), 0)
    FROM (SELECT m.genericproductid,
                 COALESCE(sum(l.remainingquantity) FILTER (WHERE l.remainingquantity > 0), 0) AS q,
                 COALESCE(sum(l.deferredremainingcost) FILTER (WHERE l.remainingquantity > 0), 0) AS v,
                 sum(l.deferredtotalcost) AS allcost, sum(l.originalquantity) AS allqty
          FROM genericcarmodels m
          LEFT JOIN genericcostlayers l ON l.genericproductid = m.genericproductid AND l.farmid = m.farmid
          WHERE m.farmid = p_farmid
          GROUP BY m.genericproductid) x
$f$;

DO $m$
DECLARE v text; q text; o1 text; o2 text;
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'spgenericreport_inventorybalance';
    IF v IS NULL THEN RAISE EXCEPTION '737: spgenericreport_inventorybalance not found'; END IF;
    IF position('fngenericcar_modelcosts' IN v) > 0 THEN RETURN; END IF;
    q := '(COALESCE(mv.opening, 0) + COALESCE(mv.purchases, 0) + COALESCE(mv.prod_in, 0) + COALESCE(mv.returns_in, 0)
          - COALESCE(mv.sales, 0) - COALESCE(mv.internal_use, 0) - COALESCE(mv.damage, 0)
          + COALESCE(mv.adjustment, 0) + COALESCE(mv.other, 0))';
    o1 := '        p.costprice,
        ' || q || ' * p.costprice
';
    o2 := '    LEFT JOIN movements mv ON mv.genericproductid = p.genericproductid
';
    IF position(o1 IN v) = 0 OR position(o2 IN v) = 0 THEN RAISE EXCEPTION '737: the report is not the expected one'; END IF;
    v := replace(v, o1, '        CASE WHEN cc.genericproductid IS NULL THEN p.costprice ELSE ROUND(cc.unitcost, 2) END,   -- 737
        CASE WHEN cc.genericproductid IS NULL THEN ' || q || ' * p.costprice
             WHEN ' || q || ' = cc.heldqty THEN cc.heldvalue
             ELSE ROUND(' || q || ' * cc.unitcost, 2) END
');
    v := replace(v, o2, o2 || '    LEFT JOIN fngenericcar_modelcosts(p_farmid) cc ON cc.genericproductid = p.genericproductid
');
    EXECUTE v;
END $m$;
