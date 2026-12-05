-- =============================================================================
-- Checks for 565 (Generic cost recognition adjustments) through the LIVE
-- purchase / sale / reversal functions. Self-contained: own transaction,
-- ROLLS BACK.
--
--  1 spec end-to-end (FIFO laptops): 10 x 5,000 expensed; 4 sold; convert the
--    remaining 6 to Deferred = -30,000 linked NonCash row; original 50,000 row
--    untouched; deferred 30,000; qty 6; cash, supplier, Cash Flow, payables
--    untouched; P&L "Inventory purchases" nets to 20,000; Financial Activity
--    non-cash event; purchase cannot be reversed while adjusted
--  2 sell 2 more: 10,000 newly recognised; sell the last 4: 20,000; total
--    recognised for the purchase = 50,000 exactly (never twice)
--  3 an adjustment whose stock has since moved cannot be reversed exactly
--  4 nothing sold: -50,000; exact reversal restores everything (+50,000 row,
--    deferred 0); reversing again changes nothing
--  5 Deferred -> Expense (scenario D): +30,000 now; later sales recognise 0
--  6 everything sold (scenario C): nothing to convert, explained
--  7 stale preview refused; same request key twice = one adjustment
--  8 effective date: not in the future, not before the stock last moved
--  9 mixed layers of one product: only the adjusted purchase changes; FIFO
--    sales recognise each layer's own remaining deferred cost
-- 10 deferred-cost reconciliation closes to the layers' deferred cost
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c565_buy(p_farm text, p_sup integer, p_acct integer, p_items jsonb, p_paid numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc')::timestamp - interval '1 day', p_sup, NULL, 0, 0, p_paid,
                                     CASE WHEN p_paid > 0 THEN 'Cash' ELSE 'Credit' END,
                                     CASE WHEN p_paid > 0 THEN p_acct END, NULL, NULL, NULL, '565 check', '565-check', p_items);
    PERFORM spgenericpurchase_approve(v_id, p_farm, '565-check');
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c565_line(p_prod integer, p_qty numeric, p_cost numeric) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('genericproductid', p_prod, 'description', '565 item', 'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1);
$$;

CREATE FUNCTION pg_temp.c565_sell(p_farm text, p_acct integer, p_prod integer, p_qty numeric, p_price numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (p_farm, now() AT TIME ZONE 'utc', 'Draft', NULL, p_acct, p_qty * p_price, p_qty * p_price, p_qty * p_price,
            0, 'Cash', 0, '565-check')
    RETURNING genericsaleid INTO v_id;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (v_id, p_farm, 'Product', p_prod, '565 check item', p_qty, p_price, 1);
    PERFORM spgenericsale_approve(v_id, p_farm, '565-check');
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c565_salecost(p_farm text, p_sale integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(e.amount), 0) FROM genericexpenses e
    WHERE e.farmid = p_farm AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = p_sale AND e.isdeleted = FALSE;
$$;

-- every expense row of one purchase: its own + its adjustments (+ reversals)
CREATE FUNCTION pg_temp.c565_purchaseexpense(p_farm text, p_pur integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE((SELECT e.amount FROM genericexpenses e JOIN genericpurchases pu ON pu.genericexpenseid = e.genericexpenseid
                     WHERE pu.genericpurchaseid = p_pur), 0)
         + COALESCE((SELECT SUM(e.amount) FROM genericexpenses e
                     JOIN genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = e.sourceid
                     WHERE e.farmid = p_farm AND fngenericcost_isadjustmentrow(e.sourcetype) AND NOT e.isdeleted
                       AND ad.purchaseid = p_pur), 0);
$$;

CREATE FUNCTION pg_temp.c565_eligible(p_farm text, p_pur integer, p_to text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(eligibleamount), 0) FROM fngenericcost_recognitionpreview(p_farm, p_pur, p_to) WHERE status = 'Eligible';
$$;

CREATE FUNCTION pg_temp.c565_adjust(p_farm text, p_pur integer, p_to text, p_key text DEFAULT NULL, p_expected numeric DEFAULT NULL,
                                    p_date date DEFAULT NULL)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericcost_recognitionadjust(p_farm, p_pur, NULL, p_to, 'REMAINING',
                                           COALESCE(p_date, fncompany_businessdate(p_farm)), '565 check', p_key, p_expected, false, '565-check');
$$;

CREATE FUNCTION pg_temp.c565_deferred(p_farm text, p_pur integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(deferredremainingcost), 0) FROM genericcostlayers WHERE farmid = p_farm AND purchaseid = p_pur;
$$;

DO $$
DECLARE
    f text; acct integer; sup integer; lap integer; prn integer; mix integer;
    pa integer; pb integer; pc integer; s integer; j jsonb; adj integer; n integer; v numeric; v2 numeric;
    cash0 numeric; cash1 numeric; sup0 numeric; sup1 numeric; e0 genericexpenses; ok boolean;
BEGIN
    SELECT pu.farmid INTO f FROM genericpurchases pu GROUP BY pu.farmid ORDER BY count(*) DESC LIMIT 1;
    SELECT a.genericcashaccountid INTO acct FROM genericcashaccounts a WHERE a.farmid = f ORDER BY 1 LIMIT 1;
    IF acct IS NULL THEN RAISE EXCEPTION 'FAIL 0: test company has no cash account'; END IF;
    UPDATE genericcashaccounts SET currentbalance = currentbalance + 10000000 WHERE genericcashaccountid = acct;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '565 check supplier', 0) RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcostingsettings (farmid, recognitioncutover) VALUES (f, DATE '2000-01-01')
    ON CONFLICT (farmid) DO UPDATE SET recognitioncutover = DATE '2000-01-01', recognitionpolicy = 'EXPENSE_AT_PURCHASE',
                                       costingmethod = 'FIFO', allowpurchaseoverride = false;

    -- 1 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice, recognitionpolicy, costingmethod)
    VALUES (f, '565 Laptop', true, 0, true, 5000, 8000, 'EXPENSE_AT_PURCHASE', 'FIFO') RETURNING genericproductid INTO lap;
    pa := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(lap, 10, 5000)), 50000);
    SELECT e.* INTO e0 FROM genericexpenses e JOIN genericpurchases pu ON pu.genericexpenseid = e.genericexpenseid WHERE pu.genericpurchaseid = pa;
    IF e0.amount <> 50000 THEN RAISE EXCEPTION 'FAIL 1: purchase expense % (expected 50000)', e0.amount; END IF;
    s := pg_temp.c565_sell(f, acct, lap, 4, 8000);
    IF pg_temp.c565_salecost(f, s) <> 0 THEN RAISE EXCEPTION 'FAIL 1: expensed stock sold made a cost row (twice)'; END IF;
    v := pg_temp.c565_eligible(f, pa, 'DEFERRED');
    IF v <> 30000 THEN RAISE EXCEPTION 'FAIL 1: eligible % (expected 30000)', v; END IF;

    SELECT currentbalance INTO cash0 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    SELECT currentbalance INTO sup0 FROM genericsuppliers WHERE genericsupplierid = sup;
    j := pg_temp.c565_adjust(f, pa, 'DEFERRED', '565-k1', 30000);
    adj := (j->>'adjustmentId')::int;
    SELECT currentbalance INTO cash1 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    SELECT currentbalance INTO sup1 FROM genericsuppliers WHERE genericsupplierid = sup;
    IF (j->>'amount')::numeric <> -30000 OR (j->>'deferredChange')::numeric <> 30000 THEN
        RAISE EXCEPTION 'FAIL 1: adjustment % / deferred % (expected -30000 / 30000)', j->>'amount', j->>'deferredChange';
    END IF;
    IF (SELECT amount FROM genericexpenses WHERE genericexpenseid = e0.genericexpenseid) <> 50000
       OR (SELECT status FROM genericpurchases WHERE genericpurchaseid = pa) <> 'Approved' THEN
        RAISE EXCEPTION 'FAIL 1: the original expense or the purchase changed';
    END IF;
    SELECT COUNT(*) INTO n FROM genericexpenses e WHERE e.farmid = f AND e.sourcetype = 'GenericCostRecognitionAdjustment'
      AND e.sourceid = adj AND e.amount = -30000 AND e.paymentmethod = 'NonCash' AND e.status = 'Approved'
      AND e.genericcashaccountid IS NULL AND e.genericexpensecategoryid = e0.genericexpensecategoryid;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1: expected one linked -30000 NonCash row in the original category'; END IF;
    IF cash1 <> cash0 OR sup1 <> sup0 THEN RAISE EXCEPTION 'FAIL 1: cash (%) or supplier (%) moved', cash1 - cash0, sup1 - sup0; END IF;
    IF pg_temp.c565_deferred(f, pa) <> 30000
       OR (SELECT remainingquantity FROM genericcostlayers WHERE purchaseid = pa) <> 6
       OR (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pa) <> 30000 THEN
        RAISE EXCEPTION 'FAIL 1: layer deferred % qty % cost %', pg_temp.c565_deferred(f, pa),
            (SELECT remainingquantity FROM genericcostlayers WHERE purchaseid = pa), (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pa);
    END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = lap) <> 6 THEN RAISE EXCEPTION 'FAIL 1: stock changed'; END IF;
    IF EXISTS (SELECT 1 FROM spgenericcashflow_rows(f, NULL, NULL) c WHERE c.rowsource = 'Expense'
               AND c.sourcerowid = (j->>'expenseId')::int)
       OR EXISTS (SELECT 1 FROM fngenericpayables(f) py WHERE py.documenttype = 'Expense' AND py.documentid = (j->>'expenseId')::int) THEN
        RAISE EXCEPTION 'FAIL 1: the adjustment reached Cash Flow or payables';
    END IF;
    SELECT COALESCE(SUM(l.amount), 0) INTO v FROM fngenericpnl_lines(f, DATE '2000-01-01', current_date + 1) l
    WHERE l.line = 'Inventory purchases' AND l.keytype = 'Expense' AND l.keyid IN (e0.genericexpenseid, (j->>'expenseId')::int);
    IF v <> 20000 THEN RAISE EXCEPTION 'FAIL 1: P&L Inventory purchases for the purchase % (expected 20000)', v; END IF;
    IF EXISTS (SELECT 1 FROM fngenericpnl_lines(f, DATE '2000-01-01', current_date + 1) l
               WHERE l.section IN ('revenue', 'operating') AND l.keytype = 'Expense' AND l.keyid = (j->>'expenseId')::int) THEN
        RAISE EXCEPTION 'FAIL 1: the adjustment landed in revenue or operating expenses';
    END IF;
    SELECT COUNT(*) INTO n FROM fngenericfa_events(f, DATE '2000-01-01', current_date + 1) x
    WHERE x.eventkey = 'CostRecognitionAdjustment:' || (j->>'expenseId') AND x.isnoncash AND x.moneyin = 0 AND x.moneyout = 0
      AND x.expense = -30000 AND x.type = 'Inventory cost recognition adjustment';
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1: Financial Activity event missing or not non-cash'; END IF;
    IF NOT (fngenericpurchase_reversalstate(f, pa)->'blockers') @> '[{"code":"RecognitionAdjusted"}]' THEN
        RAISE EXCEPTION 'FAIL 1: an adjusted purchase can still be reversed';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM spgenericexpense_getall(f, NULL, NULL, NULL) g WHERE g.genericexpenseid = (j->>'expenseId')::int) THEN
        RAISE EXCEPTION 'FAIL 1: the adjustment row is not on the Expenses list';
    END IF;
    RAISE NOTICE 'ok 1  4 of 10 sold, remaining 6 -> Deferred: -30,000 linked row, original 50,000 kept, P&L 20,000, no cash/supplier';

    -- 2 -----------------------------------------------------------------------
    s := pg_temp.c565_sell(f, acct, lap, 2, 8000);
    v := pg_temp.c565_salecost(f, s);
    IF v <> 10000 OR pg_temp.c565_deferred(f, pa) <> 20000 THEN
        RAISE EXCEPTION 'FAIL 2: sale of 2 recognised % (expected 10000), deferred left %', v, pg_temp.c565_deferred(f, pa);
    END IF;
    s := pg_temp.c565_sell(f, acct, lap, 4, 8000);
    v2 := pg_temp.c565_salecost(f, s);
    IF v2 <> 20000 OR pg_temp.c565_deferred(f, pa) <> 0 THEN RAISE EXCEPTION 'FAIL 2: last 4 recognised % (expected 20000)', v2; END IF;
    v := pg_temp.c565_purchaseexpense(f, pa) + 10000 + 20000;
    IF v <> 50000 THEN RAISE EXCEPTION 'FAIL 2: total recognised for the purchase % (expected exactly 50000)', v; END IF;
    RAISE NOTICE 'ok 2  later sales recognise 10,000 then 20,000; lifetime total = 50,000 exactly';

    -- 3 -----------------------------------------------------------------------
    ok := false;
    BEGIN
        PERFORM spgenericcost_recognitionadjustment_reverse(f, adj, '565 check', '565-check');
    EXCEPTION WHEN raise_exception THEN ok := position('cannot be reversed exactly' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 3: an adjustment whose stock was sold since was reversed'; END IF;
    RAISE NOTICE 'ok 3  reversal refused once the converted stock has been sold';

    -- 4 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy)
    VALUES (f, '565 Printer', true, 0, true, 5000, 'EXPENSE_AT_PURCHASE') RETURNING genericproductid INTO prn;
    pb := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(prn, 10, 5000)), 0);
    j := pg_temp.c565_adjust(f, pb, 'DEFERRED');
    IF (j->>'amount')::numeric <> -50000 OR pg_temp.c565_purchaseexpense(f, pb) <> 0 OR pg_temp.c565_deferred(f, pb) <> 50000 THEN
        RAISE EXCEPTION 'FAIL 4: full conversion % / net % / deferred %', j->>'amount', pg_temp.c565_purchaseexpense(f, pb), pg_temp.c565_deferred(f, pb);
    END IF;
    j := spgenericcost_recognitionadjustment_reverse(f, (j->>'adjustmentId')::int, '565 check', '565-check');
    IF j->>'status' <> 'Reversed' OR pg_temp.c565_purchaseexpense(f, pb) <> 50000 OR pg_temp.c565_deferred(f, pb) <> 0
       OR (SELECT currentrecognitionpolicy FROM genericcostlayers WHERE purchaseid = pb) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 4: after reversal status % net % deferred %', j->>'status', pg_temp.c565_purchaseexpense(f, pb), pg_temp.c565_deferred(f, pb);
    END IF;
    j := spgenericcost_recognitionadjustment_reverse(f, (j->>'adjustmentId')::int, '565 check', '565-check');
    SELECT COUNT(*) INTO n FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericCostRecognitionAdjustmentReversal'
      AND sourceid = (j->>'adjustmentId')::int;
    IF NOT (j ? 'duplicate') OR n <> 1 THEN RAISE EXCEPTION 'FAIL 4: second reversal posted again (% rows)', n; END IF;
    IF (fngenericpurchase_reversalstate(f, pb)->'blockers') @> '[{"code":"RecognitionAdjusted"}]' THEN
        RAISE EXCEPTION 'FAIL 4: purchase still blocked after its adjustment was reversed';
    END IF;
    RAISE NOTICE 'ok 4  nothing sold: -50,000, exact reversal restores 50,000 / deferred 0; a repeat reversal changes nothing';

    -- 5 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy)
    VALUES (f, '565 Deferred laptop', true, 0, true, 5000, 'DEFERRED') RETURNING genericproductid INTO prn;
    pc := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(prn, 10, 5000)), 0);
    s := pg_temp.c565_sell(f, acct, prn, 4, 8000);
    IF pg_temp.c565_salecost(f, s) <> 20000 THEN RAISE EXCEPTION 'FAIL 5: deferred sale recognised %', pg_temp.c565_salecost(f, s); END IF;
    j := pg_temp.c565_adjust(f, pc, 'EXPENSE_AT_PURCHASE');
    IF (j->>'amount')::numeric <> 30000 OR pg_temp.c565_deferred(f, pc) <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: to expense % (expected +30000), deferred %', j->>'amount', pg_temp.c565_deferred(f, pc);
    END IF;
    s := pg_temp.c565_sell(f, acct, prn, 2, 8000);
    IF pg_temp.c565_salecost(f, s) <> 0 THEN RAISE EXCEPTION 'FAIL 5: stock already expensed was recognised again (%)', pg_temp.c565_salecost(f, s); END IF;
    RAISE NOTICE 'ok 5  Deferred -> Expense: +30,000 now, the 20,000 already recognised kept, later sales add 0';

    -- 6 -----------------------------------------------------------------------
    IF EXISTS (SELECT 1 FROM fngenericcost_recognitionpreview(f, pa, 'DEFERRED') WHERE status <> 'NoRemaining') THEN
        RAISE EXCEPTION 'FAIL 6: a sold-out purchase is not NoRemaining';
    END IF;
    ok := false;
    BEGIN PERFORM pg_temp.c565_adjust(f, pa, 'DEFERRED');
    EXCEPTION WHEN raise_exception THEN ok := position('nothing remains to convert' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 6: a sold-out purchase was adjusted or not explained'; END IF;
    RAISE NOTICE 'ok 6  everything sold: nothing to convert, and the reason is given';

    -- 7 -----------------------------------------------------------------------
    pb := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(lap, 5, 5000)), 0);
    ok := false;
    BEGIN PERFORM pg_temp.c565_adjust(f, pb, 'DEFERRED', NULL, 99999);
    EXCEPTION WHEN raise_exception THEN ok := position('changed since the preview' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 7: a stale preview amount was posted'; END IF;
    j := pg_temp.c565_adjust(f, pb, 'DEFERRED', '565-k2', 25000);
    j := pg_temp.c565_adjust(f, pb, 'DEFERRED', '565-k2', 25000);
    SELECT COUNT(*) INTO n FROM genericcostrecognitionadjustments WHERE farmid = f AND requestkey = '565-k2';
    IF n <> 1 OR NOT (j ? 'duplicate') THEN RAISE EXCEPTION 'FAIL 7: the same request posted % times', n; END IF;
    RAISE NOTICE 'ok 7  stale preview refused; a repeated request posts once';

    -- 8 -----------------------------------------------------------------------
    pc := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(lap, 3, 5000)), 0);
    ok := false;
    BEGIN PERFORM pg_temp.c565_adjust(f, pc, 'DEFERRED', NULL, NULL, fncompany_businessdate(f) + 1);
    EXCEPTION WHEN raise_exception THEN ok := position('future' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 8: a future-dated adjustment was accepted'; END IF;
    ok := false;
    BEGIN PERFORM pg_temp.c565_adjust(f, pc, 'DEFERRED', NULL, NULL, DATE '2001-01-01');
    EXCEPTION WHEN raise_exception THEN ok := position('cannot be dated before' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 8: an adjustment dated before the stock last moved was accepted'; END IF;
    RAISE NOTICE 'ok 8  effective date: no future, not before the stock last moved';

    -- 9 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy, costingmethod)
    VALUES (f, '565 Mixed', true, 0, true, 3000, 'EXPENSE_AT_PURCHASE', 'FIFO') RETURNING genericproductid INTO mix;
    pa := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(mix, 2, 3000)), 0);   -- A expensed
    UPDATE genericproducts SET recognitionpolicy = 'DEFERRED' WHERE genericproductid = mix;
    pb := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(mix, 3, 3500)), 0);   -- B deferred
    UPDATE genericproducts SET recognitionpolicy = 'EXPENSE_AT_PURCHASE' WHERE genericproductid = mix;
    pc := pg_temp.c565_buy(f, sup, acct, jsonb_build_array(pg_temp.c565_line(mix, 4, 4000)), 0);   -- C expensed
    j := pg_temp.c565_adjust(f, pa, 'DEFERRED');                                                    -- A only
    IF (j->>'amount')::numeric <> -6000 OR pg_temp.c565_deferred(f, pb) <> 10500 OR pg_temp.c565_deferred(f, pc) <> 0 THEN
        RAISE EXCEPTION 'FAIL 9: A % / B deferred % / C deferred %', j->>'amount', pg_temp.c565_deferred(f, pb), pg_temp.c565_deferred(f, pc);
    END IF;
    s := pg_temp.c565_sell(f, acct, mix, 9, 6000);    -- FIFO: A 2 (6,000 deferred) + B 3 (10,500) + C 4 (0)
    IF pg_temp.c565_salecost(f, s) <> 16500 THEN
        RAISE EXCEPTION 'FAIL 9: mixed FIFO sale recognised % (expected 16500)', pg_temp.c565_salecost(f, s);
    END IF;
    RAISE NOTICE 'ok 9  mixed layers: only A changed; the FIFO sale recognised A 6,000 + B 10,500 + C 0';

    -- 10 ----------------------------------------------------------------------
    j := spgenericcost_deferredreconciliation(f, DATE '2000-01-01', fncompany_businessdate(f));
    IF ABS((j->>'closing')::numeric - (j->>'currentOnLayers')::numeric) > 0.05 THEN
        RAISE EXCEPTION 'FAIL 10: deferred reconciliation closes at % but the layers hold %', j->>'closing', j->>'currentOnLayers';
    END IF;
    RAISE NOTICE 'ok 10 deferred cost reconciliation closes to the layers (%)', j->>'closing';

    RAISE NOTICE 'generic 565: all checks passed';
END $$;

ROLLBACK;
