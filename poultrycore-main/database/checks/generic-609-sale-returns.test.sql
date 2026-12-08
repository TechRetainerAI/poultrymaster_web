-- =============================================================================
-- Checks for 609_Enock_GenericSaleReturns -- return items against the actual
-- sale line. Self-contained: own transaction, ROLLS BACK.
--
--  1 the spec example: laptops C1 3 @5,000 + C2 2 @5,500, header discount
--    1,000, tax 1,600; return 1 laptop sold from C2 -> C2 stock +1 at its
--    original cost (3,500), C1 untouched; revenue back 5,288.46 (5,500 less
--    its 211.54 discount share), tax 338.46, customer credited 5,626.92; C2
--    P&L revenue and cost both drop, C1's do not
--  2 preview leaves nothing; returning more than is left is refused
--  3 damaged: back into C2 and written off there (one C2 loss row)
--  4 walk-in refund from cash, once; more than was paid is refused
--  5 the sale cannot then be reversed whole
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c609_prod(p_farm text, p_name text, p_cost numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericproduct_insert(p_farmid => p_farm, p_productname => p_name, p_costprice => p_cost, p_sellingprice => 5000,
                                    p_openingstock => 0, p_createdby => '609-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = 'DEFERRED' WHERE genericproductid = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c609_buy(p_farm text, p_sup integer, p_prod integer, p_qty numeric, p_cost numeric, p_project integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc') - interval '1 day', p_sup, NULL, 0, 0, 0, 'Credit',
                                     NULL, NULL, NULL, NULL, '609 check', '609-check',
                                     jsonb_build_array(jsonb_build_object('genericproductid', p_prod, 'description', '609 item',
                                                                          'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(v_id, p_farm, '609-check');
    PERFORM spgenericproject_attach(p_farm, 'Purchase', v_id, jsonb_build_object('projectId', p_project), '609-check');
END $$;

CREATE FUNCTION pg_temp.c609_qty(p_farm text, p_prod integer, p_proj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT public.fngenericstock_scopeqty(p_farm, p_prod, 'Project', p_proj);
$$;

CREATE FUNCTION pg_temp.c609_pnl(p_farm text, p_proj integer, p_section text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(x.amount), 0) FROM fngenericproject_pnl(p_farm, current_date - 30, current_date + 1) x
    WHERE x.projectid = p_proj AND x.section = p_section;
$$;

CREATE FUNCTION pg_temp.c609_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '609 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

DO $$
DECLARE
    f text; sup integer; cust integer; c1 integer; c2 integer; acct integer;
    lap integer; s integer; w integer; r jsonb; it1 integer; it2 integer; v numeric; v0 numeric; n integer;
    bal0 numeric; cash0 numeric;
BEGIN
    SELECT pu.farmid INTO f FROM genericpurchases pu GROUP BY pu.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '609 check supplier', 0) RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername, paymenttermsdays, isactive, isdeleted)
    VALUES (f, '609 check customer', 30, true, false) RETURNING genericcustomerid INTO cust;
    PERFORM spgenericproject_save(f, '{"name": "609 Contract 1", "kind": "Contract"}'::jsonb, '609-check');
    PERFORM spgenericproject_save(f, '{"name": "609 Contract 2", "kind": "Contract"}'::jsonb, '609-check');
    SELECT genericprojectid INTO c1 FROM genericprojects WHERE farmid = f AND name = '609 Contract 1';
    SELECT genericprojectid INTO c2 FROM genericprojects WHERE farmid = f AND name = '609 Contract 2';
    SELECT genericcashaccountid INTO acct FROM genericcashaccounts WHERE farmid = f ORDER BY genericcashaccountid LIMIT 1;
    UPDATE genericcashaccounts SET allownegativebalance = true WHERE genericcashaccountid = acct;

    lap := pg_temp.c609_prod(f, '609 Laptop', 3000);
    PERFORM pg_temp.c609_buy(f, sup, lap, 10, 3000, c1);
    PERFORM pg_temp.c609_buy(f, sup, lap, 10, 3500, c2);

    -- ---- 1 the spec example
    s := spgenericsale_insert(f, (now() AT TIME ZONE 'utc'), cust, NULL, 'CreditSale', NULL, NULL, 1000, 1600, 0, NULL, NULL, NULL, '609', '609-check',
            jsonb_build_array(
                jsonb_build_object('itemtype', 'Product', 'genericproductid', lap, 'quantity', 3, 'unitprice', 5000, 'discountamount', 0, 'unitfactor', 1),
                jsonb_build_object('itemtype', 'Product', 'genericproductid', lap, 'quantity', 2, 'unitprice', 5500, 'discountamount', 0, 'unitfactor', 1)), 0);
    PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_array(jsonb_build_object('projectId', c1)), jsonb_build_array(jsonb_build_object('projectId', c2)))), '609-check');
    PERFORM spgenericsale_approve(s, f, '609-check');
    SELECT min(genericsaleitemid), max(genericsaleitemid) INTO it1, it2 FROM genericsaleitems WHERE genericsaleid = s;
    SELECT currentbalance INTO bal0 FROM genericcustomers WHERE genericcustomerid = cust;
    v0 := pg_temp.c609_pnl(f, c1, 'revenue');

    r := spgenericsale_return(f, s, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('saleItemId', it2, 'quantity', 1)),
                                                       'handling', 'Credit', 'reason', 'Customer changed mind'), '609-check');
    IF pg_temp.c609_qty(f, lap, c2) <> 9 OR pg_temp.c609_qty(f, lap, c1) <> 7 THEN
        RAISE EXCEPTION 'FAIL 1a: after the return C2 % (9) / C1 % (7)', pg_temp.c609_qty(f, lap, c2), pg_temp.c609_qty(f, lap, c1);
    END IF;
    IF (r->>'revenueAmount')::numeric <> 5288.46 OR (r->>'taxAmount')::numeric <> 338.46 OR (r->>'creditAmount')::numeric <> 5626.92 THEN
        RAISE EXCEPTION 'FAIL 1b: return money % / % / % (5,288.46 / 338.46 / 5,626.92)', r->>'revenueAmount', r->>'taxAmount', r->>'creditAmount';
    END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cust) <> bal0 - 5626.92 THEN
        RAISE EXCEPTION 'FAIL 1c: customer not credited 5,626.92';
    END IF;
    IF (SELECT amount FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND costscopekey = 'P:' || c2 AND NOT isdeleted) <> 3500
       OR (SELECT amount FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND costscopekey = 'P:' || c1 AND NOT isdeleted) <> 9000 THEN
        RAISE EXCEPTION 'FAIL 1d: cost of goods sold not 9,000 C1 / 3,500 C2 after returning one C2 laptop';
    END IF;
    SELECT COALESCE(SUM(x.amount), 0) INTO v FROM fngenericproject_pnl(f, current_date - 30, current_date + 1) x
    WHERE x.projectid = c2 AND x.keytype = 'SaleReturnLine';
    IF v <> -5288.46 OR pg_temp.c609_pnl(f, c1, 'revenue') <> v0 THEN
        RAISE EXCEPTION 'FAIL 1e: C2 returns revenue % (-5,288.46); C1 revenue moved % -> %', v, v0, pg_temp.c609_pnl(f, c1, 'revenue');
    END IF;
    RAISE NOTICE 'ok 1 a return goes back to the project it was sold from, at its own figures';

    -- ---- 2 preview, over-return
    SELECT count(*) INTO n FROM genericsalereturns WHERE genericsaleid = s;
    r := spgenericsale_return(f, s, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('saleItemId', it1, 'quantity', 1)),
                                                       'handling', 'Credit', 'reason', 'Preview only'), '609-check', true);
    IF (r->>'preview')::boolean IS NOT TRUE OR (SELECT count(*) FROM genericsalereturns WHERE genericsaleid = s) <> n
       OR pg_temp.c609_qty(f, lap, c1) <> 7 THEN
        RAISE EXCEPTION 'FAIL 2a: preview left something behind';
    END IF;
    IF NOT pg_temp.c609_fails(format($q$SELECT spgenericsale_return(%L, %s, '{"lines": [{"saleItemId": %s, "quantity": 2}], "handling": "Credit", "reason": "too many"}', '609-check')$q$, f, s, it2),
                              'ReturnTooMuch:%') THEN
        RAISE EXCEPTION 'FAIL 2b: returned more than was left on the line';
    END IF;
    RAISE NOTICE 'ok 2 preview is clean; a line cannot return more than it sold';

    -- ---- 3 damaged
    r := spgenericsale_return(f, s, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('saleItemId', it2, 'quantity', 1, 'condition', 'Damaged')),
                                                       'handling', 'Credit', 'reason', 'Arrived broken'), '609-check');
    IF pg_temp.c609_qty(f, lap, c2) <> 9
       OR NOT EXISTS (SELECT 1 FROM genericexpenses e JOIN genericstockadjustments a ON a.genericstockadjustmentid = e.sourceid
                      WHERE e.sourcetype = 'GenericStockLossCost' AND e.costscopekey = 'P:' || c2 AND NOT e.isdeleted AND e.amount = 3500
                        AND e.farmid = f AND e.createdat >= (now() AT TIME ZONE 'utc') - interval '1 minute') THEN
        RAISE EXCEPTION 'FAIL 3: damaged return not written off in C2 (C2 stock %)', pg_temp.c609_qty(f, lap, c2);
    END IF;
    RAISE NOTICE 'ok 3 a damaged return is a loss of its own project';

    -- ---- 4 walk-in refund
    w := spgenericsale_insert(f, (now() AT TIME ZONE 'utc'), NULL, NULL, 'WalkInSale', NULL, NULL, 0, 0, 10000, 'Cash', acct, NULL, '609 walk-in', '609-check',
            jsonb_build_array(jsonb_build_object('itemtype', 'Product', 'genericproductid', lap, 'quantity', 2, 'unitprice', 5000, 'discountamount', 0, 'unitfactor', 1)), 0);
    PERFORM spgenericproject_attach(f, 'Sale', w, jsonb_build_object('lines', jsonb_build_array(jsonb_build_array(jsonb_build_object('projectId', c1)))), '609-check');
    PERFORM spgenericsale_approve(w, f, '609-check');
    SELECT currentbalance INTO cash0 FROM genericcashaccounts WHERE genericcashaccountid = acct;
    IF NOT pg_temp.c609_fails(format($q$SELECT spgenericsale_return(%L, %s, '{"lines": [{"saleItemId": %s, "quantity": 1}], "handling": "Credit", "reason": "walk in"}', '609-check')$q$,
                                     f, w, (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = w)), '%walk-in%') THEN
        RAISE EXCEPTION 'FAIL 4a: a walk-in sale was credited to no one';
    END IF;
    r := spgenericsale_return(f, w, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('saleItemId', (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = w), 'quantity', 1)),
                                                       'handling', 'Refund', 'cashAccountId', acct, 'reason', 'Wrong model'), '609-check');
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 - 5000 THEN
        RAISE EXCEPTION 'FAIL 4b: refund did not pay 5,000 out once';
    END IF;
    RAISE NOTICE 'ok 4 a walk-in return is refunded from cash, once';

    -- ---- 5 no whole reversal after a return
    IF NOT pg_temp.c609_fails(format($q$SELECT spgenericsale_reverse(%L, %s, 'Wrong quantity', NULL, '{}', NULL, NULL, '609-check')$q$, f, s), '%SaleHasReturns%') THEN
        RAISE EXCEPTION 'FAIL 5: a sale with returns was reversed whole';
    END IF;
    RAISE NOTICE 'ok 5 a sale with returns is finished by returning the rest';

    RAISE NOTICE 'generic 609: all checks passed (5 groups)';
END $$;

ROLLBACK;
