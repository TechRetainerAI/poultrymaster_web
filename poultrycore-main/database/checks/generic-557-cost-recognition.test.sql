-- =============================================================================
-- Checks for 557 + 558 (Generic cost recognition, Phase 2) -- the spec's
-- end-to-end acceptance scenario through the LIVE purchase / sale / reversal
-- functions. Self-contained: own transaction, ROLLS BACK.
--
--  1 FIFO, expense at purchase: buy 2 laptops @ 3,000 -> P&L purchases 6,000
--  2 product switched to DEFERRED: buy 3 @ 3,500 -> P&L purchases 0, deferred 10,500
--  3 sell 3 for 15,000: FIFO 2 x A + 1 x B = 9,500 allocated, only 3,500 new COGS,
--    2 left, 7,000 deferred left, analytical gross profit 5,500
--  4 Transaction Effects for the sale show the full breakdown
--  5 reverse the sale: draws restored, 6,000 purchase expense intact,
--    deferred back to 10,500, 5 laptops, sale off the P&L
--  6 LIFO: same purchases, sell 1 -> 3,500 recognised (FIFO would be 0)
--  7 HIFO: dearer deferred layer first even when older
--  8 deferred, part-paid purchase: cash out 30,000, supplier +70,000, P&L 0
--  9 deferred stock used internally -> recognised on the internal-use line
-- 10 purchase-line override (only when the company allows it)
-- 11 one purchase, one deferred line + one expensed line -> P&L = expensed line only
-- 12 before the cutover the P&L keeps the old figure (cost price COGS)
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.buy(p_farm text, p_sup integer, p_acct integer, p_items jsonb, p_paid numeric, p_approve boolean DEFAULT true)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc')::timestamp, p_sup, NULL, 0, 0, p_paid,
                                     CASE WHEN p_paid > 0 THEN 'Cash' ELSE 'Credit' END,
                                     CASE WHEN p_paid > 0 THEN p_acct END, NULL, NULL, NULL, '557 check', '557-check', p_items);
    IF p_approve THEN PERFORM spgenericpurchase_approve(v_id, p_farm, '557-check'); END IF;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.line(p_prod integer, p_qty numeric, p_cost numeric) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('genericproductid', p_prod, 'description', '557 item', 'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1);
$$;

CREATE FUNCTION pg_temp.sell(p_farm text, p_acct integer, p_prod integer, p_qty numeric, p_price numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (p_farm, now() AT TIME ZONE 'utc', 'Draft', NULL, p_acct, p_qty * p_price, p_qty * p_price, p_qty * p_price,
            0, 'Cash', 0, '557-check')
    RETURNING genericsaleid INTO v_id;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (v_id, p_farm, 'Product', p_prod, '557 check item', p_qty, p_price, 1);
    PERFORM spgenericsale_approve(v_id, p_farm, '557-check');
    RETURN v_id;
END $$;

-- P&L lines of one purchase / one sale / one product, all time.
CREATE FUNCTION pg_temp.pl_purchase(p_farm text, p_purchase integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(l.amount), 0) FROM fngenericpnl_lines(p_farm, DATE '2000-01-01', current_date + 1) l
    JOIN genericpurchases pu ON pu.genericexpenseid = l.keyid AND pu.genericpurchaseid = p_purchase
    WHERE l.line = 'Inventory purchases' AND l.keytype = 'Expense';
$$;
CREATE FUNCTION pg_temp.pl_cogs(p_farm text, p_sale integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(l.amount), 0) FROM fngenericpnl_lines(p_farm, DATE '2000-01-01', current_date + 1) l
    WHERE l.line = 'Cost of goods sold'
      AND ((l.keytype IN ('SaleProduct', 'Sale') AND l.keyid = p_sale)   -- 559: 'Sale' = the cost row
           -- 608: a cost row with a project / scope is keyed by its own expense row
           OR (l.keytype = 'Expense' AND l.keyid IN (SELECT e.genericexpenseid FROM genericexpenses e
                                                     WHERE e.sourcetype = 'GenericSaleCost' AND e.sourceid = p_sale)));
$$;
CREATE FUNCTION pg_temp.deferred_left(p_farm text, p_prod integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(deferredremainingcost), 0) FROM genericcostlayers WHERE farmid = p_farm AND genericproductid = p_prod;
$$;
CREATE FUNCTION pg_temp.qty_left(p_farm text, p_prod integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(remainingquantity), 0) FROM genericcostlayers WHERE farmid = p_farm AND genericproductid = p_prod;
$$;

DO $$
DECLARE
    f text; acct integer; sup integer; p integer; q integer;
    pa integer; pb integer; s integer; v numeric; v2 numeric; n integer; pre jsonb; rev integer;
    cash0 numeric; cash1 numeric; supbal0 numeric; supbal1 numeric;
BEGIN
    SELECT pu.farmid INTO f FROM genericpurchases pu GROUP BY pu.farmid ORDER BY count(*) DESC LIMIT 1;
    SELECT a.genericcashaccountid INTO acct FROM genericcashaccounts a WHERE a.farmid = f ORDER BY 1 LIMIT 1;
    IF acct IS NULL THEN RAISE EXCEPTION 'FAIL 0: test company has no cash account'; END IF;
    UPDATE genericcashaccounts SET currentbalance = currentbalance + 1000000 WHERE genericcashaccountid = acct;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '557 check supplier', 0) RETURNING genericsupplierid INTO sup;
    -- the new rules from the start of this test company's history
    INSERT INTO genericcostingsettings (farmid, recognitioncutover) VALUES (f, DATE '2000-01-01')
    ON CONFLICT (farmid) DO UPDATE SET recognitioncutover = DATE '2000-01-01', recognitionpolicy = 'EXPENSE_AT_PURCHASE',
                                       costingmethod = 'FIFO', allowpurchaseoverride = false;

    -- 1 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
    VALUES (f, '557 Laptop', true, 0, true, 3200, 5000) RETURNING genericproductid INTO p;
    pa := pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(p, 2, 3000)), 6000);
    IF pg_temp.pl_purchase(f, pa) <> 6000 THEN
        RAISE EXCEPTION 'FAIL 1: purchase A on the P&L = % (expected 6000)', pg_temp.pl_purchase(f, pa);
    END IF;
    RAISE NOTICE 'ok 1  expense at purchase: 2 laptops @ 3,000 put 6,000 on the P&L';

    -- 2 -----------------------------------------------------------------------
    PERFORM spgenericproduct_setrecognition(f, p, 'DEFERRED', '557-check', 'spec scenario');
    pb := pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(p, 3, 3500)), 10500);
    IF pg_temp.pl_purchase(f, pb) <> 0 OR pg_temp.deferred_left(f, p) <> 10500 THEN
        RAISE EXCEPTION 'FAIL 2: deferred purchase P&L % / deferred % (expected 0 / 10500)',
            pg_temp.pl_purchase(f, pb), pg_temp.deferred_left(f, p);
    END IF;
    IF (SELECT recognitionpolicy FROM genericcostlayers WHERE purchaseid = pa AND farmid = f) <> 'EXPENSE_AT_PURCHASE' THEN
        RAISE EXCEPTION 'FAIL 2: changing the product rewrote the earlier layer';
    END IF;
    RAISE NOTICE 'ok 2  deferred: 3 laptops @ 3,500 put 0 on the P&L, 10,500 deferred; earlier layer untouched';

    -- 3 -----------------------------------------------------------------------
    s := pg_temp.sell(f, acct, p, 3, 5000);
    SELECT SUM(a.cost), COUNT(*) INTO v, n FROM genericcostallocations a
    WHERE a.referencetype = 'Sale' AND a.referenceid = s AND a.kind = 'Draw';
    IF v <> 9500 OR n <> 2 THEN RAISE EXCEPTION 'FAIL 3: allocated % over % layers (expected 9500 over 2)', v, n; END IF;
    IF pg_temp.pl_cogs(f, s) <> 3500 THEN RAISE EXCEPTION 'FAIL 3: new COGS % (expected 3500)', pg_temp.pl_cogs(f, s); END IF;
    IF pg_temp.qty_left(f, p) <> 2 OR pg_temp.deferred_left(f, p) <> 7000 THEN
        RAISE EXCEPTION 'FAIL 3: left % laptops / % deferred (expected 2 / 7000)', pg_temp.qty_left(f, p), pg_temp.deferred_left(f, p);
    END IF;
    IF 15000 - v <> 5500 THEN RAISE EXCEPTION 'FAIL 3: analytical gross profit %', 15000 - v; END IF;
    RAISE NOTICE 'ok 3  sale: 9,500 allocated (2 x A + 1 x B), only 3,500 new COGS, 2 left, 7,000 deferred, gross profit 5,500';

    -- 4 -----------------------------------------------------------------------
    SELECT SUM(e.cost), SUM(e.recognizedcost), COUNT(*) INTO v, v2, n
    FROM spgenericcost_documenteffects(f, 'Sale', s) e WHERE e.effect = 'Draw';
    IF v <> 9500 OR v2 <> 3500 OR n <> 2 THEN
        RAISE EXCEPTION 'FAIL 4: effects show % allocated / % recognised over % rows', v, v2, n;
    END IF;
    RAISE NOTICE 'ok 4  Transaction Effects: two layers, 9,500 allocated, 3,500 recognised';

    -- 5 -----------------------------------------------------------------------
    pre := spgenericsale_reversalpreview(f, s);
    rev := spgenericsale_reverse(f, s, 'Customer returned goods', NULL, '{}'::jsonb, pre->>'fingerprint', '557-idem-1', '557-check');
    IF pg_temp.qty_left(f, p) <> 5 OR pg_temp.deferred_left(f, p) <> 10500 THEN
        RAISE EXCEPTION 'FAIL 5: after reversal % laptops / % deferred (expected 5 / 10500)', pg_temp.qty_left(f, p), pg_temp.deferred_left(f, p);
    END IF;
    IF pg_temp.pl_purchase(f, pa) <> 6000 THEN RAISE EXCEPTION 'FAIL 5: the original 6,000 purchase expense changed'; END IF;
    IF pg_temp.pl_cogs(f, s) <> 0 THEN RAISE EXCEPTION 'FAIL 5: a reversed sale still shows COGS'; END IF;
    IF (SELECT COUNT(*) FROM genericcostrestorations r JOIN genericcostallocations a USING (genericcostallocationid)
        WHERE a.referencetype = 'Sale' AND a.referenceid = s) <> 2 THEN
        RAISE EXCEPTION 'FAIL 5: both original draws were not restored';
    END IF;
    IF (SELECT SUM(r.recognizedcost) FROM genericcostrestorations r JOIN genericcostallocations a USING (genericcostallocationid)
        WHERE a.referencetype = 'Sale' AND a.referenceid = s) <> 3500 THEN
        RAISE EXCEPTION 'FAIL 5: the reversal did not take back exactly the 3,500 recognised';
    END IF;
    RAISE NOTICE 'ok 5  reversal: draws restored, 6,000 kept, 10,500 deferred again, 5 laptops';

    -- 6 LIFO ------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice, costingmethod)
    VALUES (f, '557 Laptop LIFO', true, 0, true, 0, 5000, 'LIFO') RETURNING genericproductid INTO q;
    PERFORM pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(q, 2, 3000)), 6000);
    PERFORM spgenericproduct_setrecognition(f, q, 'DEFERRED', '557-check');
    PERFORM pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(q, 3, 3500)), 10500);
    s := pg_temp.sell(f, acct, q, 1, 5000);
    IF pg_temp.pl_cogs(f, s) <> 3500 THEN RAISE EXCEPTION 'FAIL 6: LIFO recognised % (expected 3500)', pg_temp.pl_cogs(f, s); END IF;
    RAISE NOTICE 'ok 6  LIFO sells from the newest (deferred) layer: 3,500 recognised';

    -- 7 HIFO ------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice, costingmethod, recognitionpolicy)
    VALUES (f, '557 Laptop HIFO', true, 0, true, 0, 5000, 'HIFO', 'DEFERRED') RETURNING genericproductid INTO q;
    PERFORM pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(q, 2, 3500)), 7000);
    PERFORM pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(q, 3, 3000)), 9000);
    s := pg_temp.sell(f, acct, q, 1, 5000);
    IF pg_temp.pl_cogs(f, s) <> 3500 THEN RAISE EXCEPTION 'FAIL 7: HIFO recognised % (expected 3500)', pg_temp.pl_cogs(f, s); END IF;
    RAISE NOTICE 'ok 7  HIFO takes the dearer layer first';

    -- 8 deferred, part-paid ---------------------------------------------------
    SELECT currentbalance INTO cash0 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    SELECT currentbalance INTO supbal0 FROM genericsuppliers WHERE genericsupplierid = sup;
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy)
    VALUES (f, '557 Clothes', true, 0, true, 0, 'DEFERRED') RETURNING genericproductid INTO q;
    pa := pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(q, 100, 1000)), 30000);
    SELECT currentbalance INTO cash1 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    SELECT currentbalance INTO supbal1 FROM genericsuppliers WHERE genericsupplierid = sup;
    IF cash0 - cash1 <> 30000 OR supbal1 - supbal0 <> 70000 THEN
        RAISE EXCEPTION 'FAIL 8: cash out % / supplier balance +% (expected 30000 / 70000)', cash0 - cash1, supbal1 - supbal0;
    END IF;
    IF pg_temp.pl_purchase(f, pa) <> 0 OR pg_temp.deferred_left(f, q) <> 100000 THEN
        RAISE EXCEPTION 'FAIL 8: P&L % / deferred % (expected 0 / 100000)', pg_temp.pl_purchase(f, pa), pg_temp.deferred_left(f, q);
    END IF;
    RAISE NOTICE 'ok 8  deferred part-paid purchase: cash 30,000 out, supplier +70,000, P&L 0, 100,000 deferred';

    -- 9 internal use of deferred stock (continues 8) ---------------------------
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, referencetype, referenceid, reason)
    VALUES (f, q, now() AT TIME ZONE 'utc', 'InternalUseOut', -20, 'GenericInternalUsage', 955701, '557 check use');
    SELECT COALESCE(SUM(l.amount), 0) INTO v FROM fngenericpnl_lines(f, DATE '2000-01-01', current_date + 1) l
    WHERE l.line = 'Internal use (stock cost)'
      AND (l.productid = q OR l.keyid IN (SELECT e.genericexpenseid FROM genericexpenses e   -- 559: the cost row
                                          WHERE e.farmid = f AND e.sourcetype = 'GenericInternalUsageCost' AND e.sourceid = 955701));
    IF v <> 20000 OR pg_temp.deferred_left(f, q) <> 80000 THEN
        RAISE EXCEPTION 'FAIL 9: internal use recognised % / deferred left % (expected 20000 / 80000)', v, pg_temp.deferred_left(f, q);
    END IF;
    RAISE NOTICE 'ok 9  20 units used internally: 20,000 recognised, 80,000 still deferred';

    -- 10 purchase-line override ---------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice)
    VALUES (f, '557 Override item', true, 0, true, 0) RETURNING genericproductid INTO q;
    pa := pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(q, 4, 250)), 1000, false);
    BEGIN
        PERFORM spgenericpurchaseitem_setrecognition(f, pa, q, 'DEFERRED', '557-check');
        RAISE EXCEPTION 'FAIL 10: an override was accepted while the company does not allow it';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    UPDATE genericcostingsettings SET allowpurchaseoverride = true WHERE farmid = f;
    PERFORM spgenericpurchaseitem_setrecognition(f, pa, q, 'DEFERRED', '557-check');
    PERFORM spgenericpurchase_approve(pa, f, '557-check');
    IF (SELECT recognitionpolicy FROM genericcostlayers WHERE purchaseid = pa AND farmid = f) <> 'DEFERRED'
       OR pg_temp.pl_purchase(f, pa) <> 0 THEN
        RAISE EXCEPTION 'FAIL 10: the purchase-line override was not used';
    END IF;
    RAISE NOTICE 'ok 10 purchase-line override: refused until allowed, then the line is deferred';

    -- 11 mixed purchase -------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy)
    VALUES (f, '557 Mixed deferred', true, 0, true, 0, 'DEFERRED') RETURNING genericproductid INTO p;
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy)
    VALUES (f, '557 Mixed expensed', true, 0, true, 0, 'EXPENSE_AT_PURCHASE') RETURNING genericproductid INTO q;
    pa := pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(p, 10, 100), pg_temp.line(q, 5, 40)), 1200);
    IF pg_temp.pl_purchase(f, pa) <> 200 THEN
        RAISE EXCEPTION 'FAIL 11: mixed purchase on the P&L % (expected 200, the expensed line)', pg_temp.pl_purchase(f, pa);
    END IF;
    RAISE NOTICE 'ok 11 mixed purchase: only the expensed line (200) reaches the P&L';

    -- 12 before the cutover ---------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice, recognitionpolicy)
    VALUES (f, '557 Cutover item', true, 0, true, 3200, 5000, 'DEFERRED') RETURNING genericproductid INTO p;
    PERFORM pg_temp.buy(f, sup, acct, jsonb_build_array(pg_temp.line(p, 3, 3500)), 10500);
    s := pg_temp.sell(f, acct, p, 3, 5000);
    v := pg_temp.pl_cogs(f, s);
    UPDATE genericcostingsettings SET recognitioncutover = current_date + 1 WHERE farmid = f;
    v2 := pg_temp.pl_cogs(f, s);
    IF v <> 10500 OR v2 <> 9600 THEN
        RAISE EXCEPTION 'FAIL 12: COGS after cutover % (expected 10500) / before cutover % (expected 9600 at cost price)', v, v2;
    END IF;
    RAISE NOTICE 'ok 12 before the cutover the P&L keeps the old cost-price COGS';

    RAISE NOTICE 'generic 557: all checks passed';
END $$;

ROLLBACK;
