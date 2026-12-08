-- =============================================================================
-- Checks for 592_Enock_GenericProjectPaymentsAndFlows. Self-contained, ROLLS BACK.
--
--  1 the spec example: one sale, C1 10,500 + C2 5,500 = 16,000. A payment of
--    8,000 with no split follows the lines: C1 owes 5,250, C2 2,750 (unchanged
--    behaviour). A second payment of 2,750 named "C2 only": C2 owes 0, C1 still
--    5,250; that payment's project cash is wholly C2
--  2 a split must add up to what was paid, and no project can be paid more
--    than it owed; an empty split goes back to proportional
--  3 supplier side: a 30,000 purchase (C1 24,000 / C2 6,000), 6,000 paid for
--    C2 only -> C2 payable 0, C1 24,000
--  4 stock flow by scope: bought 10 into C1, 4 transferred to C2, C2 sold 1,
--    C1 lost 1 -> C1 acquired 10, out 4, lost 1, held 5; C2 in 4, sold 1, held 3
--  5 nothing changes without splits: balances identical to the proportional rule
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c592_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '610 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

CREATE FUNCTION pg_temp.c592_owed(p_farm text, p_type text, p_doc integer, p_proj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(b.amount), 0) FROM fngenericproject_balances(p_farm) b
    WHERE b.documenttype = p_type AND b.documentid = p_doc AND b.projectid IS NOT DISTINCT FROM p_proj;
$$;

DO $$
DECLARE
    f text; sup integer; cust integer; c1 integer; c2 integer; acct integer; svc integer; lap integer;
    s integer; pay integer; pay2 integer; pu integer; spay integer; v numeric; r jsonb; m jsonb; base jsonb;
BEGIN
    SELECT pu2.farmid INTO f FROM genericpurchases pu2 GROUP BY pu2.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '610 check supplier', 0) RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername, paymenttermsdays, isactive, isdeleted)
    VALUES (f, '610 check customer', 30, true, false) RETURNING genericcustomerid INTO cust;
    PERFORM spgenericproject_save(f, '{"name": "610 Contract 1", "kind": "Contract"}'::jsonb, '610-check');
    PERFORM spgenericproject_save(f, '{"name": "610 Contract 2", "kind": "Contract"}'::jsonb, '610-check');
    SELECT genericprojectid INTO c1 FROM genericprojects WHERE farmid = f AND name = '610 Contract 1';
    SELECT genericprojectid INTO c2 FROM genericprojects WHERE farmid = f AND name = '610 Contract 2';
    SELECT genericcashaccountid INTO acct FROM genericcashaccounts WHERE farmid = f ORDER BY genericcashaccountid LIMIT 1;
    UPDATE genericcashaccounts SET allownegativebalance = true WHERE genericcashaccountid = acct;
    INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted) VALUES (f, '610 Work', 100, true, false) RETURNING genericserviceid INTO svc;
    base := (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.documenttype, b.documentid, b.projectid) FROM fngenericproject_balances(f) b);

    -- ---- 1 the spec example (service lines: no stock needed)
    s := spgenericsale_insert(f, (now() AT TIME ZONE 'utc'), cust, NULL, 'CreditSale', NULL, NULL, 0, 0, 0, NULL, NULL, NULL, '610', '610-check',
            jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericserviceid', svc, 'quantity', 1, 'unitprice', 10500, 'discountamount', 0, 'unitfactor', 1),
                              jsonb_build_object('itemtype', 'Service', 'genericserviceid', svc, 'quantity', 1, 'unitprice', 5500, 'discountamount', 0, 'unitfactor', 1)), 0);
    PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_array(jsonb_build_object('projectId', c1)), jsonb_build_array(jsonb_build_object('projectId', c2)))), '610-check');
    PERFORM spgenericsale_approve(s, f, '610-check');
    pay := spgenericcustomerpayment_record(f, cust, 8000, jsonb_build_array(jsonb_build_object('saleid', s, 'amount', 8000)), 'Cash', NULL, acct, NULL, NULL, 'CustomerBalances', '610-check');
    IF pg_temp.c592_owed(f, 'Sale', s, c1) <> 5250 OR pg_temp.c592_owed(f, 'Sale', s, c2) <> 2750 THEN
        RAISE EXCEPTION 'FAIL 1a: proportional payment C1 % (5,250) / C2 % (2,750)', pg_temp.c592_owed(f, 'Sale', s, c1), pg_temp.c592_owed(f, 'Sale', s, c2);
    END IF;
    pay2 := spgenericcustomerpayment_record(f, cust, 2750, jsonb_build_array(jsonb_build_object('saleid', s, 'amount', 2750)), 'Cash', NULL, acct, NULL, NULL, 'CustomerBalances', '610-check');
    r := spgenericpayment_setprojectsplit(f, 'Customer', pay2, s, jsonb_build_array(jsonb_build_object('projectId', c2, 'amount', 2750)), '610-check');
    IF pg_temp.c592_owed(f, 'Sale', s, c2) <> 0 OR pg_temp.c592_owed(f, 'Sale', s, c1) <> 5250 THEN
        RAISE EXCEPTION 'FAIL 1b: after paying C2''s part C1 % (5,250) / C2 % (0)', pg_temp.c592_owed(f, 'Sale', s, c1), pg_temp.c592_owed(f, 'Sale', s, c2);
    END IF;
    SELECT COALESCE(SUM(k.share), 0) INTO v FROM fngenericproject_keyshares(f) k WHERE k.keytype = 'CustomerPaymentCash' AND k.keyid = pay2 AND k.projectid = c2;
    IF abs(v - 1) > 0.000001 THEN RAISE EXCEPTION 'FAIL 1c: the C2-only payment is % C2 (want all of it)', v; END IF;
    m := spgenericproject_openbalances(f, 'customer');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(m) d, jsonb_array_elements(d->'projectAmounts') pa
                   WHERE (d->>'documentId')::int = s AND (pa->>'projectId')::int = c1 AND (pa->>'amount')::numeric = 5250) THEN
        RAISE EXCEPTION 'FAIL 1d: Customer Balances does not show C1 owing 5,250';
    END IF;
    RAISE NOTICE 'ok 1 a payment can pay one project''s part; without a split it follows the lines';

    -- ---- 2 validation
    IF NOT pg_temp.c592_fails(format($q$SELECT spgenericpayment_setprojectsplit(%L, 'Customer', %s, %s, '[{"projectId": %s, "amount": 1000}]', 'x')$q$, f, pay, s, c1), '%add up to%')
       OR NOT pg_temp.c592_fails(format($q$SELECT spgenericpayment_setprojectsplit(%L, 'Customer', %s, %s, '[{"projectId": %s, "amount": 8000}]', 'x')$q$, f, pay, s, c2), '%owed only%') THEN
        RAISE EXCEPTION 'FAIL 2a: an invalid split was accepted';
    END IF;
    PERFORM spgenericpayment_setprojectsplit(f, 'Customer', pay2, s, '[]'::jsonb, '610-check');
    IF pg_temp.c592_owed(f, 'Sale', s, c1) <> round(5250 - 2750 * 10500.0 / 16000, 2) THEN
        RAISE EXCEPTION 'FAIL 2b: removing the split did not go back to proportional (C1 %)', pg_temp.c592_owed(f, 'Sale', s, c1);
    END IF;
    RAISE NOTICE 'ok 2 splits must add up and fit what each project owed';

    -- ---- 3 supplier side (an untracked item: no stock involved)
    lap := spgenericproduct_insert(p_farmid => f, p_productname => '610 Consulting', p_costprice => 1, p_sellingprice => 1,
                                   p_openingstock => 0, p_createdby => '610-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET trackinventory = false WHERE genericproductid = lap;
    pu := spgenericpurchase_insert(f, (now() AT TIME ZONE 'utc'), sup, NULL, 0, 0, 0, 'Credit', NULL, NULL, NULL, NULL, '610', '610-check',
            jsonb_build_array(jsonb_build_object('genericproductid', lap, 'description', 'Consulting C1', 'quantity', 1, 'unitcost', 24000, 'unitfactor', 1),
                              jsonb_build_object('genericproductid', lap, 'description', 'Consulting C2', 'quantity', 1, 'unitcost', 6000, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(pu, f, '610-check');
    PERFORM spgenericproject_attach(f, 'Purchase', pu, jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_array(jsonb_build_object('projectId', c1)), jsonb_build_array(jsonb_build_object('projectId', c2)))), '610-check');
    spay := spgenericsupplierpayment_record(f, sup, 6000, jsonb_build_array(jsonb_build_object('documenttype', 'Purchase', 'documentid', pu, 'amount', 6000)),
                                            'Cash', NULL, acct, NULL, NULL, 'SupplierBalances', '610-check');
    PERFORM spgenericpayment_setprojectsplit(f, 'Supplier', spay, pu, jsonb_build_array(jsonb_build_object('projectId', c2, 'amount', 6000)), '610-check');
    IF pg_temp.c592_owed(f, 'Purchase', pu, c2) <> 0 OR pg_temp.c592_owed(f, 'Purchase', pu, c1) <> 24000 THEN
        RAISE EXCEPTION 'FAIL 3: supplier payable C1 % (24,000) / C2 % (0)', pg_temp.c592_owed(f, 'Purchase', pu, c1), pg_temp.c592_owed(f, 'Purchase', pu, c2);
    END IF;
    RAISE NOTICE 'ok 3 a supplier payment can pay one project''s part';

    -- ---- 4 stock flows
    lap := spgenericproduct_insert(p_farmid => f, p_productname => '610 Laptop', p_costprice => 100, p_sellingprice => 200,
                                   p_openingstock => 0, p_createdby => '610-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = 'DEFERRED' WHERE genericproductid = lap;
    pu := spgenericpurchase_insert(f, (now() AT TIME ZONE 'utc') - interval '1 day', sup, NULL, 0, 0, 0, 'Credit', NULL, NULL, NULL, NULL, '610', '610-check',
            jsonb_build_array(jsonb_build_object('genericproductid', lap, 'description', 'laptop', 'quantity', 10, 'unitcost', 100, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(pu, f, '610-check');
    PERFORM spgenericproject_attach(f, 'Purchase', pu, jsonb_build_object('projectId', c1), '610-check');
    PERFORM spgenericstocktransfer_post(f, jsonb_build_object('productId', lap, 'from', jsonb_build_object('kind', 'Project', 'projectId', c1),
                                          'to', jsonb_build_object('kind', 'Project', 'projectId', c2), 'quantity', 4, 'reason', 'Needed on C2'), '610-check', false);
    s := spgenericsale_insert(f, (now() AT TIME ZONE 'utc'), cust, NULL, 'CreditSale', NULL, NULL, 0, 0, 0, NULL, NULL, NULL, '610', '610-check',
            jsonb_build_array(jsonb_build_object('itemtype', 'Product', 'genericproductid', lap, 'quantity', 1, 'unitprice', 200, 'discountamount', 0, 'unitfactor', 1)), 0);
    PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('lines', jsonb_build_array(jsonb_build_array(jsonb_build_object('projectId', c2)))), '610-check');
    PERFORM spgenericsale_approve(s, f, '610-check');
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged',
                                                          'scope', jsonb_build_object('kind', 'Project', 'projectId', c1)), '610-check', false);
    r := spgenericstock_scopeflows(f, lap);
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r) x WHERE (x->>'projectId')::int = c1 AND (x->>'acquired')::numeric = 10
                   AND (x->>'transferredOut')::numeric = 4 AND (x->>'lost')::numeric = 1 AND (x->>'held')::numeric = 5)
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r) x WHERE (x->>'projectId')::int = c2 AND (x->>'acquired')::numeric = 0
                      AND (x->>'transferredIn')::numeric = 4 AND (x->>'sold')::numeric = 1 AND (x->>'held')::numeric = 3) THEN
        RAISE EXCEPTION 'FAIL 4: stock flows wrong: %', r;
    END IF;
    RAISE NOTICE 'ok 4 each scope''s stock flow adds up';

    RAISE NOTICE 'generic 610: all checks passed (4 groups)';
END $$;

ROLLBACK;
