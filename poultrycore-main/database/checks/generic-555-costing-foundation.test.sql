-- =============================================================================
-- Checks for 555_Enock_GenericCostingFoundation (Generic costing engine).
-- Self-contained: own transaction, ROLLS BACK. Test products are created in
-- Kwaku's Yam (1dbdf69c, a Generic dev company) with movements dated 2001 and
-- reference ids 9001xx that no real document uses.
--
--  1 FIFO: sell 1 of (2 @ 3,000 + 3 @ 3,500) costs 3,000, leaves 13,500
--  2 LIFO: same, costs 3,500, leaves 13,000
--  3 HIFO: highest unit cost first even when it is the OLDER layer
--  4 FIFO across layers: sell 3 = 2 x 3,000 + 1 x 3,500 = 9,500, leaves 2 / 7,000
--  5 sale reversal restores the exact layers, no new layer
--  6 partial return restores the latest draw first
--  7 fractional quantities and rounding
--  8 purchase reversal retires its own layer; refused once the layer is used;
--    fngenericcost_sourceused reports it
--  9 stock out with no layers -> provisional at cost price; next purchase
--    settles it; delivery return puts the settled stock back
-- 10 internal-use reversal restores (no new layer)
-- 11 production reversal retires the production layer by record number
-- 12 a method change never rewrites a posted allocation
-- 13 processing a movement twice changes nothing (idempotent)
-- 14 every product: cost layers == its stock movements
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.mv(p_farm text, p_prod integer, p_date timestamp, p_type text, p_qty numeric,
                           p_unit numeric, p_reftype text, p_refid integer, p_reason text DEFAULT NULL)
RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                       totalcostvalue, referencetype, referenceid, reason, createdat)
    VALUES (p_farm, p_prod, p_date, p_type, p_qty, p_unit,
            CASE WHEN p_unit IS NULL THEN NULL ELSE ROUND(p_qty * p_unit, 2) END,
            p_reftype, p_refid, p_reason, now())
    RETURNING genericstockmovementid;
$$;

CREATE FUNCTION pg_temp.prod(p_farm text, p_name text, p_costprice numeric DEFAULT 0)
RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericproducts (farmid, productname, costprice, currentstock)
    VALUES (p_farm, p_name, p_costprice, 0) RETURNING genericproductid;
$$;

CREATE FUNCTION pg_temp.remval(p_farm text, p_prod integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(remainingcost), 0) FROM genericcostlayers WHERE farmid = p_farm AND genericproductid = p_prod;
$$;
CREATE FUNCTION pg_temp.remqty(p_farm text, p_prod integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(remainingquantity), 0) FROM genericcostlayers WHERE farmid = p_farm AND genericproductid = p_prod;
$$;
CREATE FUNCTION pg_temp.drawcost(p_mid integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(cost), 0) FROM genericcostallocations WHERE consumermovementid = p_mid AND kind IN ('Draw', 'Provisional');
$$;

DO $$
DECLARE
    f   text := '1dbdf69c-d256-4ea8-8bb7-a9aff3a0681c';
    d1  timestamp := '2001-01-01 09:00';
    d2  timestamp := '2001-01-02 09:00';
    d3  timestamp := '2001-01-03 09:00';
    p   integer;
    m   integer;
    m2  integer;
    v   numeric;
    n   integer;
    ok  boolean;
    lay integer;
BEGIN
    -- 1 FIFO -----------------------------------------------------------------
    p := pg_temp.prod(f, '555 test laptop FIFO');
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 2, 3000, 'Purchase', 900101);
    PERFORM pg_temp.mv(f, p, d2, 'PurchaseIn', 3, 3500, 'Purchase', 900102);
    m := pg_temp.mv(f, p, d3, 'SaleOut', -1, NULL, 'Sale', 900111);
    IF pg_temp.drawcost(m) <> 3000 OR pg_temp.remval(f, p) <> 13500 THEN
        RAISE EXCEPTION 'FAIL 1: FIFO cost % / remaining % (expected 3000 / 13500)', pg_temp.drawcost(m), pg_temp.remval(f, p);
    END IF;
    RAISE NOTICE 'ok 1  FIFO sells the oldest laptop at 3,000; 13,500 left';

    -- 12 (uses test 1): changing the method never rewrites that draw
    PERFORM spgenericproduct_setcostingmethod(f, p, 'LIFO', 'test', '555 check');
    IF (SELECT costingmethod FROM genericcostallocations WHERE consumermovementid = m) <> 'FIFO'
       OR pg_temp.drawcost(m) <> 3000 THEN
        RAISE EXCEPTION 'FAIL 12: a method change rewrote a posted draw';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM genericcostingpolicylog WHERE farmid = f AND genericproductid = p AND newmethod = 'LIFO') THEN
        RAISE EXCEPTION 'FAIL 12: the method change was not audited';
    END IF;
    RAISE NOTICE 'ok 12 method change keeps posted draws and is audited';

    -- 2 LIFO -----------------------------------------------------------------
    p := pg_temp.prod(f, '555 test laptop LIFO');
    PERFORM spgenericproduct_setcostingmethod(f, p, 'LIFO', 'test');
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 2, 3000, 'Purchase', 900201);
    PERFORM pg_temp.mv(f, p, d2, 'PurchaseIn', 3, 3500, 'Purchase', 900202);
    m := pg_temp.mv(f, p, d3, 'SaleOut', -1, NULL, 'Sale', 900211);
    IF pg_temp.drawcost(m) <> 3500 OR pg_temp.remval(f, p) <> 13000 THEN
        RAISE EXCEPTION 'FAIL 2: LIFO cost % / remaining % (expected 3500 / 13000)', pg_temp.drawcost(m), pg_temp.remval(f, p);
    END IF;
    RAISE NOTICE 'ok 2  LIFO sells the newest laptop at 3,500; 13,000 left';

    -- 3 HIFO (older layer is the dearer one, so HIFO <> LIFO) -----------------
    p := pg_temp.prod(f, '555 test laptop HIFO');
    PERFORM spgenericproduct_setcostingmethod(f, p, 'HIFO', 'test');
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 2, 3500, 'Purchase', 900301);
    PERFORM pg_temp.mv(f, p, d2, 'PurchaseIn', 3, 3000, 'Purchase', 900302);
    m := pg_temp.mv(f, p, d3, 'SaleOut', -1, NULL, 'Sale', 900311);
    IF pg_temp.drawcost(m) <> 3500 THEN
        RAISE EXCEPTION 'FAIL 3: HIFO cost % (expected 3500 from the older, dearer layer)', pg_temp.drawcost(m);
    END IF;
    RAISE NOTICE 'ok 3  HIFO takes the highest unit cost first';

    -- 4 FIFO across layers + 5 full restore + 6 partial restore ---------------
    p := pg_temp.prod(f, '555 test laptop multi');
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 2, 3000, 'Purchase', 900401);
    PERFORM pg_temp.mv(f, p, d2, 'PurchaseIn', 3, 3500, 'Purchase', 900402);
    m := pg_temp.mv(f, p, d3, 'SaleOut', -3, NULL, 'Sale', 900411);
    SELECT count(*) INTO n FROM genericcostallocations WHERE consumermovementid = m AND kind = 'Draw';
    IF pg_temp.drawcost(m) <> 9500 OR n <> 2 OR pg_temp.remqty(f, p) <> 2 OR pg_temp.remval(f, p) <> 7000 THEN
        RAISE EXCEPTION 'FAIL 4: cost % over % layers, left % / % (expected 9500, 2, 2, 7000)',
            pg_temp.drawcost(m), n, pg_temp.remqty(f, p), pg_temp.remval(f, p);
    END IF;
    RAISE NOTICE 'ok 4  three laptops = 2 x 3,000 + 1 x 3,500 = 9,500; 2 left worth 7,000';

    SELECT count(*) INTO n FROM genericcostlayers WHERE farmid = f AND genericproductid = p;
    m2 := pg_temp.mv(f, p, d3, 'ReturnIn', 3, 9500.0 / 3, 'Sale', 900411);
    IF pg_temp.remqty(f, p) <> 5 OR pg_temp.remval(f, p) <> 16500
       OR (SELECT count(*) FROM genericcostlayers WHERE farmid = f AND genericproductid = p) <> n
       OR (SELECT remainingcost FROM genericcostlayers WHERE farmid = f AND genericproductid = p AND referenceid = 900401) <> 6000 THEN
        RAISE EXCEPTION 'FAIL 5: after reversal % units worth % (expected 5 / 16500, same layers, purchase A back to 6000)',
            pg_temp.remqty(f, p), pg_temp.remval(f, p);
    END IF;
    RAISE NOTICE 'ok 5  sale reversal puts the exact layers back (no new layer)';

    m := pg_temp.mv(f, p, d3, 'SaleOut', -3, NULL, 'Sale', 900412);
    m2 := pg_temp.mv(f, p, d3, 'ReturnIn', 1, 3500, 'Sale', 900412);
    IF (SELECT remainingquantity FROM genericcostlayers WHERE farmid = f AND genericproductid = p AND referenceid = 900402) <> 3
       OR (SELECT remainingquantity FROM genericcostlayers WHERE farmid = f AND genericproductid = p AND referenceid = 900401) <> 0 THEN
        RAISE EXCEPTION 'FAIL 6: partial return did not restore the latest draw first';
    END IF;
    RAISE NOTICE 'ok 6  partial return restores the latest draw first';

    -- 7 fractions -------------------------------------------------------------
    p := pg_temp.prod(f, '555 test flour kg');
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 10.5, 2.40, 'Purchase', 900701);
    m := pg_temp.mv(f, p, d2, 'InternalUseOut', -3.25, NULL, 'GenericInternalUsage', 900711);
    IF pg_temp.drawcost(m) <> 7.80 OR pg_temp.remqty(f, p) <> 7.25 OR pg_temp.remval(f, p) <> 17.40 THEN
        RAISE EXCEPTION 'FAIL 7: 3.25 kg cost % left % / % (expected 7.80, 7.25, 17.40)',
            pg_temp.drawcost(m), pg_temp.remqty(f, p), pg_temp.remval(f, p);
    END IF;
    RAISE NOTICE 'ok 7  fractional quantities cost and round correctly';

    -- 10 internal-use reversal (continues 7) ----------------------------------
    SELECT count(*) INTO n FROM genericcostlayers WHERE farmid = f AND genericproductid = p;
    PERFORM pg_temp.mv(f, p, d3, 'InternalUseOut', 3.25, 2.40, 'GenericInternalUsage', 900711);
    IF pg_temp.remqty(f, p) <> 10.5 OR pg_temp.remval(f, p) <> 25.20
       OR (SELECT count(*) FROM genericcostlayers WHERE farmid = f AND genericproductid = p) <> n THEN
        RAISE EXCEPTION 'FAIL 10: internal-use reversal made a new layer or lost cost';
    END IF;
    RAISE NOTICE 'ok 10 internal-use reversal restores the draw';

    -- 8 purchase reversal -----------------------------------------------------
    p := pg_temp.prod(f, '555 test reversal');
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 5, 10, 'Purchase', 900801);
    IF fngenericcost_sourceused(f, 'Purchase', 900801, p) IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'FAIL 8: an untouched purchase reported as used';
    END IF;
    m := pg_temp.mv(f, p, d2, 'PurchaseReversal', -5, 10, 'Purchase', 900801);
    IF pg_temp.remqty(f, p) <> 0 OR NOT EXISTS (SELECT 1 FROM genericcostallocations WHERE consumermovementid = m AND kind = 'Retire') THEN
        RAISE EXCEPTION 'FAIL 8: purchase reversal did not retire its layer';
    END IF;
    PERFORM pg_temp.mv(f, p, d1, 'PurchaseIn', 5, 10, 'Purchase', 900802);
    PERFORM pg_temp.mv(f, p, d2, 'SaleOut', -1, NULL, 'Sale', 900811);
    IF fngenericcost_sourceused(f, 'Purchase', 900802, p) IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'FAIL 8: a used purchase not reported as used';
    END IF;
    ok := false;
    BEGIN
        PERFORM pg_temp.mv(f, p, d3, 'PurchaseReversal', -5, 10, 'Purchase', 900802);
    EXCEPTION WHEN raise_exception THEN ok := true;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 8: reversing a used purchase was not refused'; END IF;
    RAISE NOTICE 'ok 8  purchase reversal retires its layer, refused once used';

    -- 9 provisional + settle + delivery return --------------------------------
    p := pg_temp.prod(f, '555 test provisional', 5);
    m := pg_temp.mv(f, p, d1, 'Delivery Load', -2, 99, 'GenericDelivery', 900911);   -- unitcost = SELLING price
    IF (SELECT kind FROM genericcostallocations WHERE consumermovementid = m) <> 'Provisional' OR pg_temp.drawcost(m) <> 10 THEN
        RAISE EXCEPTION 'FAIL 9: no layers should give a provisional draw at cost price 5 (got %)', pg_temp.drawcost(m);
    END IF;
    m2 := pg_temp.mv(f, p, d2, 'PurchaseIn', 5, 6, 'Purchase', 900901);
    SELECT genericcostlayerid INTO lay FROM genericcostlayers WHERE sourcemovementid = m2;
    IF pg_temp.remqty(f, p) <> 3
       OR NOT EXISTS (SELECT 1 FROM genericcostallocations WHERE kind = 'Settle' AND genericcostlayerid = lay AND quantity = 2) THEN
        RAISE EXCEPTION 'FAIL 9: the purchase did not settle the provisional 2 units (left %)', pg_temp.remqty(f, p);
    END IF;
    UPDATE genericproducts SET currentstock = 3 WHERE genericproductid = p;
    IF (SELECT status FROM spgenericcost_reconciliation(f) r WHERE r.genericproductid = p) <> 'OK' THEN
        RAISE EXCEPTION 'FAIL 9: reconciliation not OK after settlement';
    END IF;
    PERFORM pg_temp.mv(f, p, d3, 'Delivery Return', 2, NULL, 'GenericDelivery', 900911);
    IF pg_temp.remqty(f, p) <> 5 THEN
        RAISE EXCEPTION 'FAIL 9: delivery return did not put the settled stock back (left %)', pg_temp.remqty(f, p);
    END IF;
    RAISE NOTICE 'ok 9  provisional draw at cost price, settled by the next purchase, returned correctly';

    -- 11 production reversal --------------------------------------------------
    p := pg_temp.prod(f, '555 test bread');
    PERFORM pg_temp.mv(f, p, d1, 'Production', 4, 1.5, NULL, NULL, 'Production record #900111');
    m := pg_temp.mv(f, p, d2, 'Reversal', -4, 1.5, NULL, NULL, 'Reversal of production #900111');
    IF pg_temp.remqty(f, p) <> 0 OR (SELECT kind FROM genericcostallocations WHERE consumermovementid = m) <> 'Retire' THEN
        RAISE EXCEPTION 'FAIL 11: production reversal did not retire its layer';
    END IF;
    RAISE NOTICE 'ok 11 production reversal retires the production layer';

    -- 13 idempotent -----------------------------------------------------------
    SELECT count(*) INTO n FROM genericcostallocations;
    IF spgenericcost_processmovement(m) <> 'AlreadyProcessed'
       OR (SELECT count(*) FROM genericcostallocations) <> n THEN
        RAISE EXCEPTION 'FAIL 13: processing a movement twice changed something';
    END IF;
    RAISE NOTICE 'ok 13 processing a movement twice changes nothing';

    -- 14 every product: cost layers (less open provisional) = its stock
    -- movements. Compared with the MOVEMENTS, not genericproducts.currentstock:
    -- older check files (483, 485, 500) set currentstock directly without a
    -- movement to stage their scenarios, which the engine never sees.
    SELECT count(*) INTO n
    FROM  (SELECT m.farmid, m.genericproductid, SUM(m.quantity) AS moved
           FROM genericstockmovements m GROUP BY 1, 2) mv
    LEFT  JOIN (SELECT l.farmid, l.genericproductid, SUM(l.remainingquantity) AS qty
                FROM genericcostlayers l GROUP BY 1, 2) ly USING (farmid, genericproductid)
    LEFT  JOIN (SELECT a.farmid, a.genericproductid, SUM(fngenericcost_provisionalopen(a.genericcostallocationid)) AS qty
                FROM genericcostallocations a WHERE a.kind = 'Provisional' GROUP BY 1, 2) pv USING (farmid, genericproductid)
    WHERE ABS(mv.moved - (COALESCE(ly.qty, 0) - COALESCE(pv.qty, 0))) > 0.0005;
    IF n > 0 THEN
        RAISE EXCEPTION 'FAIL 14: % product(s) whose cost layers do not match their stock movements', n;
    END IF;
    RAISE NOTICE 'ok 14 every product: cost layers = stock movements';

    RAISE NOTICE 'generic 555: all checks passed';
END $$;

ROLLBACK;
