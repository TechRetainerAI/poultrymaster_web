-- =============================================================================
-- Checks for 559 (Generic inventory cost as automatic NonCash Expenses rows,
-- Poultry 266's model) through the LIVE purchase / sale / reversal /
-- internal-use functions. Self-contained: own transaction, ROLLS BACK.
--
--  1 deferred purchase: its Expenses row is 0 and hidden from the list; cash
--    and the supplier balance are untouched
--  2 part-paid mixed purchase: the row = the expensed line only, "paid" scaled
--  3 sale of deferred stock: ONE NonCash cost row = the recognised cost; out of
--    Cash Flow and payables; the P&L COGS line is that row
--  4 sale of stock expensed at purchase: no cost row (never twice)
--  5 the cost row cannot be reversed or deleted by hand
--  6 the sale is reversed: its cost row is cancelled, COGS 0
--  7 a sale with no stock costed in yet (provisional, at cost price) is
--    trued up when the deferred purchase arrives -- the SAME row is updated
--  8 internal use posted after the cutover: no old full-cost row; one cost row
--    = the deferred cost; reversing the use cancels it
--  9 Financial Activity shows the sale's cost on the sale's own row
-- 10 P&L total = expensed purchases + cost rows (nothing counted twice)
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c559_buy(p_farm text, p_sup integer, p_acct integer, p_items jsonb, p_paid numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc')::timestamp, p_sup, NULL, 0, 0, p_paid,
                                     CASE WHEN p_paid > 0 THEN 'Cash' ELSE 'Credit' END,
                                     CASE WHEN p_paid > 0 THEN p_acct END, NULL, NULL, NULL, '559 check', '559-check', p_items);
    PERFORM spgenericpurchase_approve(v_id, p_farm, '559-check');
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c559_line(p_prod integer, p_qty numeric, p_cost numeric) RETURNS jsonb LANGUAGE sql AS $$
    SELECT jsonb_build_object('genericproductid', p_prod, 'description', '559 item', 'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1);
$$;

CREATE FUNCTION pg_temp.c559_sell(p_farm text, p_acct integer, p_prod integer, p_qty numeric, p_price numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (p_farm, now() AT TIME ZONE 'utc', 'Draft', NULL, p_acct, p_qty * p_price, p_qty * p_price, p_qty * p_price,
            0, 'Cash', 0, '559-check')
    RETURNING genericsaleid INTO v_id;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (v_id, p_farm, 'Product', p_prod, '559 check item', p_qty, p_price, 1);
    PERFORM spgenericsale_approve(v_id, p_farm, '559-check');
    RETURN v_id;
END $$;

-- the ACTIVE automatic row of one document
CREATE FUNCTION pg_temp.c559_costrow(p_farm text, p_src text, p_id integer) RETURNS genericexpenses LANGUAGE sql AS $$
    SELECT e.* FROM genericexpenses e
    WHERE e.farmid = p_farm AND e.sourcetype = p_src AND e.sourceid = p_id AND e.isdeleted = FALSE;
$$;
CREATE FUNCTION pg_temp.c559_pl(p_farm text, p_line text, p_keytype text, p_keyid integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(l.amount), 0) FROM fngenericpnl_lines(p_farm, DATE '2000-01-01', current_date + 1) l
    WHERE l.line = p_line
      AND ((l.keytype = p_keytype AND l.keyid = p_keyid)
           -- 608: a sale's cost row with a project / scope is keyed by its own expense row
           OR (p_keytype = 'Sale' AND l.keytype = 'Expense'
               AND l.keyid IN (SELECT e.genericexpenseid FROM genericexpenses e WHERE e.sourcetype = 'GenericSaleCost' AND e.sourceid = p_keyid)));
$$;

DO $$
DECLARE
    f text; acct integer; sup integer; p integer; q integer; pa integer; s integer; iu integer;
    r genericexpenses; v numeric; v2 numeric; n integer; pre jsonb;
    cash0 numeric; cash1 numeric; supbal0 numeric; supbal1 numeric; pl0 numeric; pl1 numeric;
BEGIN
    SELECT pu.farmid INTO f FROM genericpurchases pu GROUP BY pu.farmid ORDER BY count(*) DESC LIMIT 1;
    SELECT a.genericcashaccountid INTO acct FROM genericcashaccounts a WHERE a.farmid = f ORDER BY 1 LIMIT 1;
    IF acct IS NULL THEN RAISE EXCEPTION 'FAIL 0: test company has no cash account'; END IF;
    UPDATE genericcashaccounts SET currentbalance = currentbalance + 1000000 WHERE genericcashaccountid = acct;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '559 check supplier', 0) RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcostingsettings (farmid, recognitioncutover) VALUES (f, DATE '2000-01-01')
    ON CONFLICT (farmid) DO UPDATE SET recognitioncutover = DATE '2000-01-01', recognitionpolicy = 'EXPENSE_AT_PURCHASE',
                                       costingmethod = 'FIFO', allowpurchaseoverride = false;
    SELECT COALESCE(SUM(amount), 0) INTO pl0 FROM fngenericpnl_lines(f, DATE '2000-01-01', current_date + 1) WHERE section IN ('direct', 'operating');

    -- 1 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice, recognitionpolicy)
    VALUES (f, '559 Laptop', true, 0, true, 3200, 5000, 'DEFERRED') RETURNING genericproductid INTO p;
    SELECT currentbalance INTO cash0 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    pa := pg_temp.c559_buy(f, sup, acct, jsonb_build_array(pg_temp.c559_line(p, 3, 3500)), 10500);
    SELECT currentbalance INTO cash1 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    SELECT e.* INTO r FROM genericexpenses e JOIN genericpurchases pu ON pu.genericexpenseid = e.genericexpenseid
    WHERE pu.genericpurchaseid = pa;
    IF r.amount <> 0 OR cash0 - cash1 <> 10500 THEN
        RAISE EXCEPTION 'FAIL 1: purchase row % (expected 0) / cash out % (expected 10500)', r.amount, cash0 - cash1;
    END IF;
    IF EXISTS (SELECT 1 FROM spgenericexpense_getall(f, NULL, NULL, NULL) g WHERE g.genericexpenseid = r.genericexpenseid) THEN
        RAISE EXCEPTION 'FAIL 1: a 0 purchase row is still on the Expenses list';
    END IF;
    RAISE NOTICE 'ok 1  deferred purchase: Expenses row 0 and hidden, 10,500 cash still out';

    -- 2 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, recognitionpolicy)
    VALUES (f, '559 Expensed', true, 0, true, 40, 'EXPENSE_AT_PURCHASE') RETURNING genericproductid INTO q;
    SELECT currentbalance INTO supbal0 FROM genericsuppliers WHERE genericsupplierid = sup;
    pa := pg_temp.c559_buy(f, sup, acct, jsonb_build_array(pg_temp.c559_line(p, 2, 3500), pg_temp.c559_line(q, 25, 40)), 4000);
    SELECT currentbalance INTO supbal1 FROM genericsuppliers WHERE genericsupplierid = sup;
    SELECT e.* INTO r FROM genericexpenses e JOIN genericpurchases pu ON pu.genericexpenseid = e.genericexpenseid
    WHERE pu.genericpurchaseid = pa;
    IF r.amount <> 1000 OR r.amountpaid <> 500 OR r.paymentstatus <> 'PartiallyPaid' OR supbal1 - supbal0 <> 4000 THEN
        RAISE EXCEPTION 'FAIL 2: row %/% paid (%) supplier +% (expected 1000 / 500 PartiallyPaid / +4000)',
            r.amount, r.amountpaid, r.paymentstatus, supbal1 - supbal0;
    END IF;
    RAISE NOTICE 'ok 2  mixed part-paid purchase: row 1,000 (the expensed line), paid 500 of it, supplier still +4,000';

    -- 3 -----------------------------------------------------------------------
    s := pg_temp.c559_sell(f, acct, p, 4, 5000);
    r := pg_temp.c559_costrow(f, 'GenericSaleCost', s);
    IF r.genericexpenseid IS NULL OR r.amount <> 14000 OR r.paymentmethod <> 'NonCash' OR r.status <> 'Approved'
       OR r.paymentstatus <> 'NonCash' THEN
        RAISE EXCEPTION 'FAIL 3: sale cost row % / % / % (expected 14000 NonCash Approved)', r.amount, r.paymentmethod, r.status;
    END IF;
    SELECT COUNT(*) INTO n FROM genericexpenses e WHERE e.farmid = f AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = s;
    IF n <> 1 THEN RAISE EXCEPTION 'FAIL 3: % cost rows for one sale (expected 1)', n; END IF;
    IF EXISTS (SELECT 1 FROM spgenericcashflow_rows(f, NULL, NULL) c WHERE c.rowsource = 'Expense' AND c.sourcerowid = r.genericexpenseid)
       OR EXISTS (SELECT 1 FROM fngenericpayables(f) py WHERE py.documentid = r.genericexpenseid AND py.documenttype = 'Expense') THEN
        RAISE EXCEPTION 'FAIL 3: the cost row reached Cash Flow or payables';
    END IF;
    IF pg_temp.c559_pl(f, 'Cost of goods sold', 'Sale', s) <> 14000 THEN
        RAISE EXCEPTION 'FAIL 3: P&L COGS % (expected 14000)', pg_temp.c559_pl(f, 'Cost of goods sold', 'Sale', s);
    END IF;
    RAISE NOTICE 'ok 3  sale: one NonCash row of 14,000, not cash, not owed, and the P&L COGS line is that row';

    -- 4 -----------------------------------------------------------------------
    s := pg_temp.c559_sell(f, acct, q, 5, 100);
    IF pg_temp.c559_costrow(f, 'GenericSaleCost', s) IS NOT NULL AND (pg_temp.c559_costrow(f, 'GenericSaleCost', s)).genericexpenseid IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 4: stock expensed at purchase got a cost row on sale';
    END IF;
    RAISE NOTICE 'ok 4  stock expensed at purchase: no cost row when sold';

    -- 5 + 6 -------------------------------------------------------------------
    s := pg_temp.c559_sell(f, acct, p, 1, 5000);
    r := pg_temp.c559_costrow(f, 'GenericSaleCost', s);
    IF r.amount <> 3500 THEN RAISE EXCEPTION 'FAIL 5: cost row % (expected 3500)', r.amount; END IF;
    BEGIN
        PERFORM spgenericexpense_reverse(f, r.genericexpenseid, 'Other', 'try', '{}'::jsonb, NULL, '559-idem-x', '559-check');
        RAISE EXCEPTION 'FAIL 5: a cost row was reversed by hand';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM spgenericexpense_delete(r.genericexpenseid, f, 'try', '559-check');
        RAISE EXCEPTION 'FAIL 5: a cost row was deleted by hand';
    EXCEPTION WHEN OTHERS THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok 5  the cost row cannot be reversed or deleted by hand';

    pre := spgenericsale_reversalpreview(f, s);
    PERFORM spgenericsale_reverse(f, s, 'Customer returned goods', NULL, '{}'::jsonb, pre->>'fingerprint', '559-idem-1', '559-check');
    IF (pg_temp.c559_costrow(f, 'GenericSaleCost', s)).genericexpenseid IS NOT NULL OR pg_temp.c559_pl(f, 'Cost of goods sold', 'Sale', s) <> 0 THEN
        RAISE EXCEPTION 'FAIL 6: the reversed sale still has a cost row / COGS';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.sourcetype = 'GenericSaleCost' AND e.sourceid = s AND e.status = 'Cancelled') THEN
        RAISE EXCEPTION 'FAIL 6: the cancelled cost row is not kept';
    END IF;
    RAISE NOTICE 'ok 6  sale reversed: its cost row is cancelled (kept), COGS 0';

    -- 7 -----------------------------------------------------------------------
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice, recognitionpolicy)
    VALUES (f, '559 Backorder', true, 10, true, 100, 300, 'DEFERRED') RETURNING genericproductid INTO q;
    s := pg_temp.c559_sell(f, acct, q, 4, 300);
    v := (pg_temp.c559_costrow(f, 'GenericSaleCost', s)).amount;
    r := pg_temp.c559_costrow(f, 'GenericSaleCost', s);
    PERFORM pg_temp.c559_buy(f, sup, acct, jsonb_build_array(pg_temp.c559_line(q, 10, 120)), 1200);
    IF v <> 400 OR (pg_temp.c559_costrow(f, 'GenericSaleCost', s)).amount <> 480
       OR (pg_temp.c559_costrow(f, 'GenericSaleCost', s)).genericexpenseid <> r.genericexpenseid THEN
        RAISE EXCEPTION 'FAIL 7: provisional % then % (expected 400 then 480 on the same row)',
            v, (pg_temp.c559_costrow(f, 'GenericSaleCost', s)).amount;
    END IF;
    RAISE NOTICE 'ok 7  sold before costed: 400 at cost price, trued up to 480 on the same row when the stock arrived';

    -- 8 -----------------------------------------------------------------------
    iu := spgenericinternalusage_insert(f, (now() AT TIME ZONE 'utc')::timestamp, 'StaffWelfare', '559 check', NULL, NULL, NULL, NULL,
              json_build_array(json_build_object('genericProductId', p, 'entryQuantity', 1, 'entryUnitCost', 3500))::text, '559-check');
    PERFORM spgenericinternalusage_post(iu, f, '559-check');
    IF EXISTS (SELECT 1 FROM genericexpenses e WHERE e.farmid = f AND e.sourcetype = 'GenericInternalUsage' AND e.sourceid = iu) THEN
        RAISE EXCEPTION 'FAIL 8: internal use still wrote its old full-cost row';
    END IF;
    r := pg_temp.c559_costrow(f, 'GenericInternalUsageCost', iu);
    IF r.amount IS DISTINCT FROM 3500 OR pg_temp.c559_pl(f, 'Internal use (stock cost)', 'Expense', r.genericexpenseid) <> 3500 THEN
        RAISE EXCEPTION 'FAIL 8: internal use cost row % (expected 3500 on the P&L)', r.amount;
    END IF;
    PERFORM spgenericinternalusage_reverse(iu, f, 'mistake', '559-check');
    IF (pg_temp.c559_costrow(f, 'GenericInternalUsageCost', iu)).genericexpenseid IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 8: reversing the internal use left its cost row';
    END IF;
    RAISE NOTICE 'ok 8  internal use: one 3,500 cost row (no old full-cost row), cancelled when the use is reversed';

    -- 9 -----------------------------------------------------------------------
    SELECT s2.genericsaleid INTO s FROM genericsales s2 WHERE s2.farmid = f AND s2.createdby = '559-check' AND s2.status = 'Approved'
    AND EXISTS (SELECT 1 FROM genericsaleitems i WHERE i.genericsaleid = s2.genericsaleid AND i.genericproductid = p) ORDER BY 1 LIMIT 1;
    SELECT e.revenue, e.expense INTO v, v2 FROM fngenericfa_events(f, DATE '2000-01-01', current_date + 1) e
    WHERE e.eventkey = 'SaleRevenue:' || s;
    IF v <> 20000 OR v2 <> 14000 THEN
        RAISE EXCEPTION 'FAIL 9: Financial Activity sale row revenue % / cost % (expected 20000 / 14000)', v, v2;
    END IF;
    RAISE NOTICE 'ok 9  Financial Activity: the sale row shows 20,000 revenue and its 14,000 cost';

    -- 10 ----------------------------------------------------------------------
    SELECT COALESCE(SUM(amount), 0) INTO pl1 FROM fngenericpnl_lines(f, DATE '2000-01-01', current_date + 1) WHERE section IN ('direct', 'operating');
    -- purchases expensed: 0 + 1,000 (line q) + 0 (backorder deferred); cost rows: 14,000 + 480
    IF pl1 - pl0 <> 15480 THEN
        RAISE EXCEPTION 'FAIL 10: P&L costs moved by % (expected 15480 = 1000 expensed + 14000 + 480 cost rows)', pl1 - pl0;
    END IF;
    RAISE NOTICE 'ok 10 P&L = expensed purchases + cost rows, nothing twice';

    RAISE NOTICE 'generic 559: all checks passed';
END $$;

ROLLBACK;
