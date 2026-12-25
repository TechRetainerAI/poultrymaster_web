-- 736: Cars count at what they really cost in the stock value reports.
-- The balance sheet, the inventory value report and the dashboard valued stock as quantity x the cost price typed on
-- the product. A vehicle model has no typed cost price (every car has its own cost), so cars showed as 0.00 and the
-- balance sheet did not add up. Vehicle models now use the cost still held on their own cars. Other items: unchanged.
-- Idempotent. Needs 724 (genericcarmodels). Only reads change.

-- the cost still held in stock per vehicle model (0 when no car is left)
CREATE OR REPLACE FUNCTION fngenericcar_stockvalues(p_farmid text) RETURNS TABLE(genericproductid integer, stockvalue numeric)
LANGUAGE sql STABLE AS $f$
    SELECT m.genericproductid, COALESCE(sum(l.deferredremainingcost) FILTER (WHERE l.remainingquantity > 0), 0)
    FROM genericcarmodels m
    LEFT JOIN genericcostlayers l ON l.genericproductid = m.genericproductid AND l.farmid = m.farmid
    WHERE m.farmid = p_farmid
    GROUP BY m.genericproductid
$f$;

CREATE OR REPLACE FUNCTION pg_temp.patch736(p_fn text, p_old text, p_new text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '736: % not found', p_fn; END IF;
    IF position('fngenericcar_stockvalues' IN v) > 0 AND position(p_old IN v) = 0 THEN RETURN; END IF;
    IF position(p_old IN v) = 0 THEN RAISE EXCEPTION '736: anchor not found in %: %', p_fn, left(p_old, 80); END IF;
    EXECUTE replace(v, p_old, p_new);
END $f$;

SELECT pg_temp.patch736('spgenericreport_inventoryvalue_rs1', 'SUM(p.currentstock * p.costprice)', 'SUM(COALESCE(cv.stockvalue, p.currentstock * p.costprice))');
SELECT pg_temp.patch736('spgenericreport_inventoryvalue_rs1', 'p.genericproductcategoryid
    WHERE', 'p.genericproductcategoryid
    LEFT   JOIN fngenericcar_stockvalues(p_farmid) cv ON cv.genericproductid = p.genericproductid   -- 736
    WHERE');
SELECT pg_temp.patch736('spgenericreport_inventoryvalue_rs2', 'SUM(p.currentstock * p.costprice)', 'SUM(COALESCE(cv.stockvalue, p.currentstock * p.costprice))');
SELECT pg_temp.patch736('spgenericreport_inventoryvalue_rs2', 'FROM   genericproducts p
', 'FROM   genericproducts p LEFT JOIN fngenericcar_stockvalues(p_farmid) cv ON cv.genericproductid = p.genericproductid   -- 736
');
SELECT pg_temp.patch736('spgenericreport_dashboard_rs1', 'SELECT SUM(pr.currentstock * pr.costprice) FROM genericproducts pr
', 'SELECT SUM(COALESCE(cv.stockvalue, pr.currentstock * pr.costprice)) FROM genericproducts pr
        LEFT JOIN fngenericcar_stockvalues(p_farmid) cv ON cv.genericproductid = pr.genericproductid   -- 736
');
