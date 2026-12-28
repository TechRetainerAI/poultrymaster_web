-- 752: Stock value uses what the stock really cost, for every Generic item.
-- The Inventory value report, the balance sheet, the dashboard and the Inventory balance report valued stock as
-- quantity x the cost price typed on the product. An item saved with cost price 0 showed 0.00 after a purchase, and
-- shipping or duty added to a purchase never showed. They now use the cost held on the stock (genericcostlayers), the
-- same figure as the Items tab. Stock that no cost record explains still counts at the typed cost price.
-- Vehicle models are unchanged (736, 737). Idempotent. Needs 737 and 750. Only reads change.

CREATE OR REPLACE FUNCTION fngenericproduct_stockvalues(p_farmid text) RETURNS TABLE(genericproductid integer, heldqty numeric, stockvalue numeric)
LANGUAGE sql STABLE AS $f$
    SELECT p.genericproductid, p.currentstock::numeric,
           CASE WHEN l.q IS NULL THEN p.currentstock * p.costprice
                ELSE l.v + GREATEST(p.currentstock - l.q, 0) * p.costprice END
    FROM genericproducts p
    LEFT JOIN (SELECT c.genericproductid AS pid, sum(c.remainingquantity) AS q, sum(c.remainingcost) AS v
               FROM genericcostlayers c WHERE c.farmid = p_farmid AND c.remainingquantity > 0
               GROUP BY c.genericproductid) l ON l.pid = p.genericproductid
    WHERE p.farmid = p_farmid
$f$;

CREATE OR REPLACE FUNCTION pg_temp.patch752(p_fn text, p_old text, p_new text, p_times int) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text; n int;
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '752: % not found', p_fn; END IF;
    IF position(p_new IN v) > 0 THEN RETURN; END IF;
    n := (length(v) - length(replace(v, p_old, ''))) / length(p_old);
    IF n <> p_times THEN RAISE EXCEPTION '752: % is not the expected one (% matches): %', p_fn, n, left(p_old, 80); END IF;
    EXECUTE replace(v, p_old, p_new);
END $f$;

-- Inventory value report (the balance sheet reads rs1). The join and the column must change in one step.
DO $m$
DECLARE r record; v text; n text;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('spgenericreport_inventoryvalue_rs1', 'p', 2),
        ('spgenericreport_inventoryvalue_rs2', 'p', 1),
        ('spgenericreport_dashboard_rs1',      'pr', 1)) x(fn, a, times)
    LOOP
        SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = r.fn;
        IF v IS NULL THEN RAISE EXCEPTION '752: % not found', r.fn; END IF;
        CONTINUE WHEN position('fngenericproduct_stockvalues' IN v) > 0;
        n := format('COALESCE(cv.stockvalue, %1$s.currentstock * %1$s.costprice)', r.a);
        IF (length(v) - length(replace(v, n, ''))) / length(n) <> r.times THEN RAISE EXCEPTION '752: % is not the expected one', r.fn; END IF;
        v := replace(v, n, 'COALESCE(cv.stockvalue, sv.stockvalue)');
        n := format('ON cv.genericproductid = %s.genericproductid   -- 736', r.a);
        IF (length(v) - length(replace(v, n, ''))) / length(n) <> 1 THEN RAISE EXCEPTION '752: join not found in %', r.fn; END IF;
        v := replace(v, n, n || format(E'\n    LEFT   JOIN fngenericproduct_stockvalues(p_farmid) sv ON sv.genericproductid = %s.genericproductid   -- 752', r.a));
        EXECUTE v;
    END LOOP;
END $m$;

-- Inventory balance report: 737 already does this for vehicles through fngenericcar_modelcosts; other items now follow.
-- As before, a past period is valued at today's cost; with nothing in stock, at the typed cost price.
CREATE OR REPLACE FUNCTION fngenericproduct_modelcosts(p_farmid text) RETURNS TABLE(genericproductid integer, heldqty numeric, heldvalue numeric, unitcost numeric)
LANGUAGE sql STABLE AS $f$
    SELECT c.genericproductid, c.heldqty, c.heldvalue, c.unitcost FROM fngenericcar_modelcosts(p_farmid) c
    UNION ALL
    SELECT s.genericproductid, s.heldqty, s.stockvalue, CASE WHEN s.heldqty > 0 THEN s.stockvalue / s.heldqty ELSE p.costprice END
    FROM fngenericproduct_stockvalues(p_farmid) s
    JOIN genericproducts p ON p.genericproductid = s.genericproductid
    WHERE NOT EXISTS (SELECT 1 FROM genericcarmodels m WHERE m.genericproductid = s.genericproductid AND m.farmid = p_farmid)
$f$;

SELECT pg_temp.patch752('spgenericreport_inventorybalance', 'fngenericcar_modelcosts(p_farmid)', 'fngenericproduct_modelcosts(p_farmid)', 1);
