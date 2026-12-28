-- 727 self-test: the 34 mandatory Phase 4 acceptance tests (Part 24), run against the Generic records.
-- Run after 724-727 inside BEGIN ... ROLLBACK (the run scripts do this). Ends with RAISE so nothing is kept.
-- Test 29 (two people selling the same car at the same moment) is also run with two real sessions by
-- Tests/727_CarConcurrency_Test.sh; here it is checked in sequence.

CREATE OR REPLACE FUNCTION pg_temp.zbuy(f text, p_vins text[], p_costs numeric[], p_model jsonb, p_extra jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v jsonb := '[]'::jsonb; i int;
BEGIN
    FOR i IN 1 .. array_length(p_vins, 1) LOOP
        v := v || (jsonb_build_object('vin', p_vins[i], 'cost', p_costs[i], 'stage', 'Available') ||
                   CASE WHEN p_model ? 'productId' THEN jsonb_build_object('productId', p_model->'productId') ELSE jsonb_build_object('model', p_model) END);
    END LOOP;
    RETURN spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ727 Motors Ltd')) || p_extra || jsonb_build_object('vehicles', v), 'test');
END $$;
CREATE OR REPLACE FUNCTION pg_temp.zcash() RETURNS numeric LANGUAGE sql AS $$ SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = 230 $$;
CREATE OR REPLACE FUNCTION pg_temp.zcar(p_vin text) RETURNS int LANGUAGE sql AS $$
    SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = '7a7b04df-3326-4b4a-a83c-4d52210c650d' AND vin = p_vin AND NOT isdeleted $$;
CREATE OR REPLACE FUNCTION pg_temp.zunit(p_vin text) RETURNS int LANGUAGE sql AS $$ SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = pg_temp.zcar(p_vin) $$;
CREATE OR REPLACE FUNCTION pg_temp.zrev(f text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(sum(amount), 0) FROM fngenericpnl_lines(f, fncompany_businessdate(f), fncompany_businessdate(f)) WHERE section = 'revenue' $$;
CREATE OR REPLACE FUNCTION pg_temp.zsell(f text, p_vin text, p_price numeric, p_paid numeric, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ727 Buyer ' || p_vin), 'amountPaid', p_paid, 'cashAccountId', 230,
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', pg_temp.zcar(p_vin), 'price', p_price))) || p_extra, 'test', false) $$;

DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230; today date; r jsonb; r2 jsonb; p jsonb; ok boolean; msg text;
    m1 int; m2 int; m3 int; mv1 int; mv2 int; fam int; aYr int; vLE int; vSE int; pu int; sup int; cash0 numeric; rev0 numeric; v numeric; n int;
    s int; s2 int; cu int; c int; c2 int; u int; cat int; ship int; prA int; prB int; res int; cn int; lay numeric; e0 numeric;
    passed int := 0; cashStart numeric; cfStart numeric;
BEGIN
    today := fncompany_businessdate(f);
    UPDATE genericcashaccounts SET currentbalance = currentbalance + 10000000 WHERE genericcashaccountid = acct;   -- test money (rolled back)
    cashStart := pg_temp.zcash();
    cfStart := (SELECT COALESCE(sum(amount), 0) FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) WHERE cashaccountid = acct AND NOT offledger);
    UPDATE genericmodulesettings SET enableprojects = true WHERE farmid = f;
    PERFORM spgenericcar_settings_save(f, '{"enabled":true,"allowPartialPayments":true,"requiredDocs":[],"releaseRequiresFullPayment":true}', 'test');
    PERFORM spgenericinventorycostcategory_ensure(f);
    cat := (SELECT categoryid FROM genericinventorycostcategories WHERE farmid = f AND name = 'Shipping & Freight');
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ727 Shipping Co') RETURNING genericsupplierid INTO ship;

    -- Test 1: one product, five uniquely identified vehicles
    r := pg_temp.zbuy(f, ARRAY['ZZ727A1V00000001','ZZ727A1V00000002','ZZ727A1V00000003','ZZ727A1V00000004','ZZ727A1V00000005'],
                      ARRAY[90000,90000,90000,90000,90000]::numeric[], '{"make":"ZZToyota","model":"Corolla727","year":2016,"trim":"LE"}');
    m1 := (SELECT genericproductid FROM genericcarvehicles WHERE genericcarvehicleid = pg_temp.zcar('ZZ727A1V00000001'));
    IF (SELECT count(DISTINCT genericproductid) FROM genericcarvehicles WHERE vin LIKE 'ZZ727A1V%' AND farmid = f) <> 1 THEN RAISE 'Test 1 products'; END IF;
    IF (SELECT count(DISTINCT genericinventoryunitid) FROM genericinventoryunits WHERE genericproductid = m1 AND ownership = 'Owned') <> 5 THEN RAISE 'Test 1 units'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m1) <> 5 OR (SELECT trackingmethod FROM genericproducts WHERE genericproductid = m1) <> 'Serial' THEN RAISE 'Test 1 stock'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 1 product + 5 vehicles: PASS';

    -- Test 2: Corolla parent with 2016 LE and 2018 SE variants
    r := spgenericattribute_save(f, NULL, '{"name":"ZZ727 Year and trim","values":[{"label":"2016 LE"},{"label":"2018 SE"}]}', 'test');
    aYr := (r->>'attributeId')::int;
    r := spgenericfamily_save(f, NULL, jsonb_build_object('name', 'ZZ727 Toyota Corolla', 'brand', 'Toyota', 'attributes', jsonb_build_array(aYr),
            'defaults', jsonb_build_object('unit', 'unit', 'recognition', 'DEFERRED')), 'test');
    fam := (r->>'familyId')::int;
    PERFORM spgenericfamily_generate(f, fam, jsonb_build_object('combos', jsonb_build_array(
        jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aYr, 'valueId', (SELECT valueid FROM genericproductattributevalues WHERE attributeid = aYr AND label = '2016 LE'))), 'sku', 'ZZ727-COR-16LE', 'costPrice', 0, 'sellingPrice', 150000),
        jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aYr, 'valueId', (SELECT valueid FROM genericproductattributevalues WHERE attributeid = aYr AND label = '2018 SE'))), 'sku', 'ZZ727-COR-18SE', 'costPrice', 0, 'sellingPrice', 190000))), false, 'test');
    vLE := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ727-COR-16LE');
    vSE := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ727-COR-18SE');
    PERFORM spgenericcar_model_ensure(f, jsonb_build_object('productId', vLE, 'make', 'Toyota', 'model', 'Corolla', 'year', 2016, 'trim', 'LE'), 'test');
    PERFORM spgenericcar_model_ensure(f, jsonb_build_object('productId', vSE, 'make', 'Toyota', 'model', 'Corolla', 'year', 2018, 'trim', 'SE'), 'test');
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A2LE0000001','ZZ727A2LE0000002'], ARRAY[100000,101000]::numeric[], jsonb_build_object('productId', vLE));
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A2SE0000001'], ARRAY[130000]::numeric[], jsonb_build_object('productId', vSE));
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = vLE) <> 2 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = vSE) <> 1 THEN RAISE 'Test 2 variant stock'; END IF;
    IF (SELECT (x->>'stock')::numeric FROM jsonb_array_elements(spgenericfamily_list(f, 'ZZ727 Toyota Corolla')) x WHERE (x->>'familyId')::int = fam) <> 3 THEN RAISE 'Test 2 parent summary'; END IF;
    IF EXISTS (SELECT 1 FROM genericproducts WHERE farmid = f AND productname = 'ZZ727 Toyota Corolla') THEN RAISE 'Test 2 parent product holds stock'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 2 variants: PASS';

    -- Test 3: ten vehicles at 103,500, paid in full
    cash0 := pg_temp.zcash();
    r := pg_temp.zbuy(f, ARRAY(SELECT 'ZZ727A3V' || lpad(i::text, 8, '0') FROM generate_series(1, 10) i), ARRAY(SELECT 103500::numeric FROM generate_series(1, 10)),
                      '{"make":"ZZNissan","model":"Navara727","year":2022}', jsonb_build_object('amountPaid', 1035000, 'cashAccountId', acct, 'paymentMethod', 'Bank'));
    pu := (r->>'purchaseId')::int; sup := (r->>'supplierId')::int;
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu) <> 1035000 THEN RAISE 'Test 3 total'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles WHERE genericpurchaseid = pu) <> 10 OR (SELECT count(DISTINCT genericinventoryunitid) FROM genericcarvehicles WHERE genericpurchaseid = pu) <> 10 THEN RAISE 'Test 3 units'; END IF;
    IF pg_temp.zcash() <> cash0 - 1035000 THEN RAISE 'Test 3 cash'; END IF;
    IF COALESCE((SELECT balance FROM fngenericpayables(f) WHERE documenttype = 'Purchase' AND documentid = pu), 0) <> 0 THEN RAISE 'Test 3 supplier balance'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 3 bulk acquisition: PASS';

    -- Test 4: three different costs
    r := pg_temp.zbuy(f, ARRAY['ZZ727A4V00000001','ZZ727A4V00000002','ZZ727A4V00000003'], ARRAY[95000,105000,110000]::numeric[], '{"make":"ZZHonda","model":"CRV727","year":2019}');
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = (r->>'purchaseId')::int) <> 310000 THEN RAISE 'Test 4 total'; END IF;
    IF (SELECT string_agg(totalcost::int::text, ',' ORDER BY totalcost) FROM genericcostlayers WHERE genericunitid IN (pg_temp.zunit('ZZ727A4V00000001'), pg_temp.zunit('ZZ727A4V00000002'), pg_temp.zunit('ZZ727A4V00000003'))) <> '95000,105000,110000' THEN RAISE 'Test 4 per-car cost'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 4 individual costs: PASS';

    -- Test 5: Buy / Receive a Car + Record Purchase
    m2 := (SELECT genericproductid FROM genericcarvehicles WHERE genericcarvehicleid = pg_temp.zcar('ZZ727A4V00000001'));
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A5V00000001'], ARRAY[99000]::numeric[], jsonb_build_object('productId', m2));
    pu := spgenericpurchase_insert(f, current_date, sup, NULL, 0, 0, 0, NULL, NULL, 'ZZ727-RP', NULL, NULL, NULL, 'test',
        jsonb_build_array(jsonb_build_object('genericproductid', m2, 'quantity', 1, 'unitcost', 98000,
            'tracking', jsonb_build_array(jsonb_build_object('identifier', 'ZZ727A5V00000002', 'cost', 98000)))), false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    IF pg_temp.zcar('ZZ727A5V00000001') IS NULL OR pg_temp.zcar('ZZ727A5V00000002') IS NULL THEN RAISE 'Test 5 vehicle stock'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles WHERE vin IN ('ZZ727A5V00000001','ZZ727A5V00000002') AND farmid = f) <> 2
       OR (SELECT count(*) FROM genericinventoryunits WHERE identifiervalue IN ('ZZ727A5V00000001','ZZ727A5V00000002') AND farmid = f) <> 2 THEN RAISE 'Test 5 duplicates'; END IF;
    IF (SELECT count(DISTINCT genericpurchaseid) FROM genericcarvehicles WHERE vin IN ('ZZ727A5V00000001','ZZ727A5V00000002') AND farmid = f) <> 2
       OR EXISTS (SELECT 1 FROM genericcarvehicles g JOIN genericpurchases pp ON pp.genericpurchaseid = g.genericpurchaseid
                  WHERE g.vin IN ('ZZ727A5V00000001','ZZ727A5V00000002') AND g.farmid = f AND pp.status <> 'Approved') THEN RAISE 'Test 5 purchases'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 5 two entry points: PASS';

    -- Test 6: ten imported in transit, receive six
    r := spgenericcar_acquire(f, jsonb_build_object('supplierId', sup, 'acquisition', 'Import', 'vehicles',
            (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ727A6V' || lpad(i::text, 8, '0'), 'cost', 70000, 'model', '{"make":"ZZKia","model":"Sportage727","year":2021}'::jsonb)) FROM generate_series(1, 10) i)), 'test');
    m3 := (SELECT genericproductid FROM genericcarvehicles WHERE genericcarvehicleid = pg_temp.zcar('ZZ727A6V00000001'));
    PERFORM spgenericcar_receive(f, jsonb_build_object('vehicleIds', (SELECT jsonb_agg(pg_temp.zcar('ZZ727A6V' || lpad(i::text, 8, '0'))) FROM generate_series(1, 6) i), 'stage', 'Available'), 'test');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m3) <> 10 THEN RAISE 'Test 6 owned'; END IF;
    IF (SELECT count(*) FILTER (WHERE physical = 'InTransit') || '/' || count(*) FILTER (WHERE physical <> 'InTransit') FROM genericinventoryunits WHERE genericproductid = m3) <> '4/6' THEN RAISE 'Test 6 physical'; END IF;
    IF (SELECT count(*) FROM genericpurchases WHERE genericpurchaseid IN (SELECT genericpurchaseid FROM genericcarvehicles WHERE vin LIKE 'ZZ727A6V%')) <> 1 THEN RAISE 'Test 6 purchases'; END IF;
    -- one purchase movement per car, none added by receiving
    IF (SELECT count(*) FROM genericstockmovements WHERE genericproductid = m3) <> 10 OR EXISTS (SELECT 1 FROM genericstockmovements WHERE genericproductid = m3 AND movementtype <> 'PurchaseIn') THEN RAISE 'Test 6 movements'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 6 import receipt: PASS';

    -- Test 7: 80,000 car + 40,000 additional costs
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A7V00000001'], ARRAY[80000]::numeric[], jsonb_build_object('productId', m1), jsonb_build_object('amountPaid', 80000, 'cashAccountId', acct));
    u := pg_temp.zunit('ZZ727A7V00000001');
    PERFORM spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 40000, 'allocationMethod', 'EqualPerTarget',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u))), 'test');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m1) <> 6 THEN RAISE 'Test 7 quantity'; END IF;
    IF ((fngenericcar_unitcosts(f, u))->>'complete')::numeric <> 120000 OR (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericunitid = u AND remainingquantity > 0) <> 120000 THEN RAISE 'Test 7 cost %', fngenericcar_unitcosts(f, u); END IF;
    passed := passed + 1; RAISE NOTICE 'Test 7 additional costs: PASS';

    -- Test 8: 50,000 shipping over five cars
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 50000, 'allocationMethod', 'EqualPerTarget',
            'targets', (SELECT jsonb_agg(jsonb_build_object('type', 'Unit', 'unitId', pg_temp.zunit('ZZ727A1V' || lpad(i::text, 8, '0')))) FROM generate_series(1, 5) i)), 'test');
    IF (SELECT string_agg((x->>'amount')::numeric::int::text, ',') FROM jsonb_array_elements(r->'lines') x) <> '10000,10000,10000,10000,10000' THEN RAISE 'Test 8 lines %', r->'lines'; END IF;
    IF (SELECT count(*) FROM genericinventorycosts WHERE inventorycostid = (r->>'costId')::int) <> 1 THEN RAISE 'Test 8 one record'; END IF;
    IF ((fngenericcar_unitcosts(f, pg_temp.zunit('ZZ727A1V00000003')))->>'complete')::numeric <> 100000 THEN RAISE 'Test 8 per car'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 8 shared shipment: PASS';

    -- Test 9 + Test 24 + Test 23: sell the 120,000 car for 150,000; 1,000 advertising; 2,000 commission
    c := pg_temp.zcar('ZZ727A7V00000001');
    e0 := (SELECT currentstock FROM genericproducts WHERE genericproductid = m1);
    r := spgenericcar_expense_add(f, jsonb_build_object('vehicleIds', jsonb_build_array(c), 'amount', 1000, 'costType', 'Advertising', 'description', 'Online listing', 'cashAccountId', acct), 'test');
    IF ((fngenericcar_unitcosts(f, u))->>'complete')::numeric <> 120000 THEN RAISE 'Test 23 carrying value changed'; END IF;
    IF (SELECT status FROM genericexpenses WHERE genericexpenseid = (r->>'expenseId')::int) <> 'Approved' THEN RAISE 'Test 23 expense'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 23 direct vehicle expense: PASS';
    rev0 := pg_temp.zrev(f); cash0 := pg_temp.zcash();
    r := pg_temp.zsell(f, 'ZZ727A7V00000001', 150000, 150000, '{"commission":{"agentName":"ZZ727 Agent","type":"Flat","amount":2000}}');
    s := (r->>'saleId')::int;
    IF (SELECT ownership || '/' || disposition FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'NotOwned/Sold' THEN RAISE 'Test 9 VIN'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m1) <> e0 - 1 THEN RAISE 'Test 9 stock'; END IF;
    p := fngenericcar_profit(f, c, true);
    IF (p->>'cogs')::numeric <> 120000 OR (p->>'grossProfit')::numeric <> 30000 THEN RAISE 'Test 9 %', p; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 9 specific sale: PASS';
    IF (p->>'revenue')::numeric <> 150000 OR (p->>'directExpenses')::numeric <> 1000 OR (p->>'commission')::numeric <> 2000 OR (p->>'profitAfterDirect')::numeric <> 27000 OR (p->>'marginPct')::numeric <> 20 THEN RAISE 'Test 24 %', p; END IF;
    IF pg_temp.zrev(f) - rev0 <> 150000 THEN RAISE 'Test 24 P&L revenue'; END IF;
    IF pg_temp.zcash() <> cash0 + 150000 THEN RAISE 'Test 24 cash in'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 24 complete vehicle profitability: PASS';

    -- Test 10: original cost expensed at purchase -> not expensed again at sale
    UPDATE genericproducts SET recognitionpolicy = 'EXPENSE_AT_PURCHASE' WHERE genericproductid = m2;
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A10V0000001'], ARRAY[60000]::numeric[], jsonb_build_object('productId', m2));
    e0 := (SELECT currentstock FROM genericproducts WHERE genericproductid = m2);
    PERFORM pg_temp.zsell(f, 'ZZ727A10V0000001', 75000, 75000);
    p := fngenericcar_profit(f, pg_temp.zcar('ZZ727A10V0000001'), true);
    IF (p->>'expensedBeforeSale')::numeric <> 60000 THEN RAISE 'Test 10 recognized again %', p; END IF;
    IF (SELECT sum(recognizedcost) FROM genericcostallocations WHERE genericcostlayerid IN (SELECT layerid FROM fngenericcar_unitlayers(pg_temp.zunit('ZZ727A10V0000001')))) <> 0 THEN RAISE 'Test 10 recognized cost'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m2) <> e0 - 1 THEN RAISE 'Test 10 quantity'; END IF;
    UPDATE genericproducts SET recognitionpolicy = 'DEFERRED' WHERE genericproductid = m2;
    passed := passed + 1; RAISE NOTICE 'Test 10 immediate recognition protection: PASS';

    -- Test 11: reserve without payment
    c := pg_temp.zcar('ZZ727A1V00000001'); cash0 := pg_temp.zcash(); rev0 := pg_temp.zrev(f); e0 := (SELECT currentstock FROM genericproducts WHERE genericproductid = m1);
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', c, 'customer', jsonb_build_object('name', 'ZZ727 Reserver Ama')), 'test', false);
    res := (r->>'reservationId')::int; cu := (r->>'customerId')::int;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c) <> 'Reserved' OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m1) <> e0
       OR pg_temp.zcash() <> cash0 OR pg_temp.zrev(f) <> rev0 THEN RAISE 'Test 11'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 11 reservation without payment: PASS';

    -- Test 12: 10,000 deposit
    PERFORM spgenericcar_reservation_deposit(f, res, jsonb_build_object('amount', 10000, 'cashAccountId', acct), 'test');
    IF pg_temp.zcash() <> cash0 + 10000 OR fngenericcar_depositleft(res) <> 10000 OR pg_temp.zrev(f) <> rev0 THEN RAISE 'Test 12'; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> -10000 THEN RAISE 'Test 12 credit'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 12 deposit: PASS';

    -- Test 13: sell for 150,000, apply 10,000, receive 140,000
    r := spgenericcar_sell(f, jsonb_build_object('reservationId', res, 'customerId', cu, 'amountPaid', 140000, 'cashAccountId', acct,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c, 'price', 150000))), 'test', false);
    s := (r->>'saleId')::int;
    IF pg_temp.zcash() <> cash0 + 150000 THEN RAISE 'Test 13 cash'; END IF;
    IF (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 0 OR (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> 0 THEN RAISE 'Test 13 balance'; END IF;
    IF (SELECT count(*) FROM genericcustomerpayments WHERE genericcustomerid = cu AND genericcashaccountid IS NOT NULL) <> 2 THEN RAISE 'Test 13 receipts'; END IF;
    IF ((fngenericcar_profit(f, c, true))->>'cogs')::numeric <> 100000 OR pg_temp.zrev(f) - rev0 <> 150000 THEN RAISE 'Test 13 sale/COGS %', fngenericcar_profit(f, c, true); END IF;
    passed := passed + 1; RAISE NOTICE 'Test 13 deposit application: PASS';

    -- Test 14: cancel a reservation, keep the deposit as credit (refund only when actually paid)
    c := pg_temp.zcar('ZZ727A1V00000002'); cash0 := pg_temp.zcash();
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', c, 'customer', jsonb_build_object('name', 'ZZ727 Reserver Kofi'), 'deposit', jsonb_build_object('amount', 5000, 'cashAccountId', acct)), 'test', false);
    res := (r->>'reservationId')::int;
    PERFORM spgenericcar_reservation_cancel(f, res, '{"handling":"KeepAsCredit","reason":"Changed mind"}', 'test');
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c) <> 'Available' OR (SELECT availability FROM genericinventoryunits WHERE genericinventoryunitid = pg_temp.zunit('ZZ727A1V00000002')) <> 'Available' THEN RAISE 'Test 14 availability'; END IF;
    IF pg_temp.zcash() <> cash0 + 5000 OR fngenericcar_depositleft(res) <> 5000 THEN RAISE 'Test 14 deposit traceable'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 14 reservation cancellation: PASS';

    -- Test 15: sell for 150,000, collect 100,000
    cash0 := pg_temp.zcash();
    r := pg_temp.zsell(f, 'ZZ727A1V00000003', 150000, 100000);
    s := (r->>'saleId')::int; cu := (r->>'customerId')::int;
    IF (SELECT status FROM genericsales WHERE genericsaleid = s) <> 'Approved' OR (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 50000
       OR (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> 50000 OR pg_temp.zcash() <> cash0 + 100000 THEN RAISE 'Test 15'; END IF;
    IF ((fngenericcar_profit(f, pg_temp.zcar('ZZ727A1V00000003'), true))->>'cogs')::numeric <> 100000 THEN RAISE 'Test 15 cost'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 15 partial payment: PASS';

    -- Test 16: release blocked while owing; override needs the permission; nothing posts twice
    c := pg_temp.zcar('ZZ727A1V00000003'); n := (SELECT count(*) FROM genericstockmovements WHERE genericproductid = m1);
    ok := false; BEGIN PERFORM spgenericcar_release(f, c, '{"receivedBy":"Buyer"}', 'test', false); EXCEPTION WHEN others THEN ok := SQLERRM ILIKE '%owe%' OR SQLERRM ILIKE '%balance%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'Test 16 not blocked: %', msg; END IF;
    ok := false; BEGIN PERFORM spgenericcar_release(f, c, '{"override":true,"overrideReason":"Bank letter","receivedBy":"Buyer"}', 'test', false); EXCEPTION WHEN others THEN ok := true; END;
    IF NOT ok THEN RAISE 'Test 16 override without permission'; END IF;
    PERFORM spgenericcar_release(f, c, '{"override":true,"overrideReason":"Bank letter","receivedBy":"Buyer"}', 'test', true);
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c) <> 'Delivered' OR (SELECT count(*) FROM genericstockmovements WHERE genericproductid = m1) <> n
       OR (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 50000 THEN RAISE 'Test 16 after release'; END IF;
    ok := false; BEGIN PERFORM spgenericcar_release(f, c, '{"receivedBy":"Buyer"}', 'test', true); EXCEPTION WHEN others THEN ok := true; END;
    IF NOT ok THEN RAISE 'Test 16 released twice'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 16 release controls: PASS';

    -- Test 17 + 18 + 19: consignment stock, agency sale 100,000 (10,000 commission), pay owner 40,000 of 90,000
    e0 := COALESCE((SELECT sum(remainingcost) FROM genericcostlayers WHERE farmid = f), 0); n := (SELECT count(*) FROM genericpurchases WHERE farmid = f);
    r := spgenericcar_consignment_receive(f, jsonb_build_object('owner', jsonb_build_object('name', 'ZZ727 Owner Esi', 'phone', '0244727000'),
            'vehicle', jsonb_build_object('vin', 'ZZ727CNS00000001', 'make', 'Lexus', 'model', 'RX', 'year', 2017), 'treatment', 'Agency',
            'commissionType', 'Flat', 'commissionAmount', 10000, 'askingPrice', 105000), 'test');
    cn := (r->>'consignmentId')::int; c2 := (r->>'vehicleId')::int;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements((spgenericcar_reports(f, 'consignmentstock', today, today))->'rows') x WHERE (x->>'consignmentId')::int = cn) THEN RAISE 'Test 17 list'; END IF;
    IF COALESCE((SELECT sum(remainingcost) FROM genericcostlayers WHERE farmid = f), 0) <> e0 OR (SELECT count(*) FROM genericpurchases WHERE farmid = f) <> n THEN RAISE 'Test 17 owned value / purchase'; END IF;
    IF (SELECT ownersupplierid FROM genericcarconsignments WHERE consignmentid = cn) IS NULL THEN RAISE 'Test 17 owner'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 17 consignment stock: PASS';
    cash0 := pg_temp.zcash(); rev0 := pg_temp.zrev(f);
    r := spgenericcar_consignment_sell(f, cn, jsonb_build_object('price', 100000, 'buyer', jsonb_build_object('name', 'ZZ727 Consign Buyer'), 'amountPaid', 100000, 'cashAccountId', acct), 'test');
    IF pg_temp.zcash() <> cash0 + 100000 OR pg_temp.zrev(f) - rev0 <> 10000 THEN RAISE 'Test 18 cash/revenue'; END IF;
    IF (SELECT balance FROM fngenericpayables(f) WHERE documenttype = 'SupplierDebt' AND documentid = (r->>'ownerDebtId')::int) <> 90000 THEN RAISE 'Test 18 owner obligation'; END IF;
    IF EXISTS (SELECT 1 FROM genericcostallocations WHERE referencetype = 'Sale' AND referenceid = (r->>'saleId')::int) THEN RAISE 'Test 18 COGS'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 18 agency consignment sale: PASS';
    cash0 := pg_temp.zcash();
    r2 := spgenericcar_consignment_settle(f, cn, jsonb_build_object('amount', 40000, 'cashAccountId', acct), 'test');
    IF (r2->>'stillOwed')::numeric <> 50000 OR pg_temp.zcash() <> cash0 - 40000 OR pg_temp.zrev(f) - rev0 <> 10000 THEN RAISE 'Test 19 %', r2; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 19 partial owner settlement: PASS';

    -- Test 20: return an unsold consignment car (no costs charged): nothing financial
    rev0 := pg_temp.zrev(f); cash0 := pg_temp.zcash(); n := (SELECT count(*) FROM genericsales WHERE farmid = f);
    r := spgenericcar_consignment_receive(f, jsonb_build_object('owner', jsonb_build_object('name', 'ZZ727 Owner Kwesi'),
            'vehicle', jsonb_build_object('vin', 'ZZ727CNS00000002', 'make', 'Mazda', 'model', 'CX5', 'year', 2018), 'commissionType', 'Percent', 'commissionRate', 8), 'test');
    PERFORM spgenericcar_consignment_return(f, (r->>'consignmentId')::int, '{"reason":"Owner sold it privately"}', 'test');
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = (r->>'vehicleId')::int) <> 'Returned' OR (SELECT status FROM genericcarconsignments WHERE consignmentid = (r->>'consignmentId')::int) <> 'Returned'
       OR pg_temp.zrev(f) <> rev0 OR pg_temp.zcash() <> cash0 OR (SELECT count(*) FROM genericsales WHERE farmid = f) <> n THEN RAISE 'Test 20'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 20 consignment return: PASS';

    -- Test 21: 150,000 sale, 50,000 trade-in, 100,000 cash
    cash0 := pg_temp.zcash();
    r := pg_temp.zsell(f, 'ZZ727A1V00000004', 150000, 100000, jsonb_build_object('tradeIns', jsonb_build_array(jsonb_build_object('value', 50000,
            'vehicle', jsonb_build_object('vin', 'ZZ727TRD00000001', 'model', '{"make":"ZZToyota","model":"Vitz727","year":2010}'::jsonb)))));
    s := (r->>'saleId')::int;
    IF (SELECT totalamount || '/' || balance FROM genericsales WHERE genericsaleid = s) <> '150000.00/0.00' THEN RAISE 'Test 21 sale %', (SELECT totalamount || '/' || balance FROM genericsales WHERE genericsaleid = s); END IF;
    IF pg_temp.zcash() <> cash0 + 100000 THEN RAISE 'Test 21 cash'; END IF;
    IF (SELECT acquisition || '/' || ownership FROM genericcarvehicles WHERE genericcarvehicleid = pg_temp.zcar('ZZ727TRD00000001')) <> 'TradeIn/Owned'
       OR (SELECT tradeinvehicleid FROM genericcarsales WHERE genericsaleid = s AND status = 'Active') <> pg_temp.zcar('ZZ727TRD00000001') THEN RAISE 'Test 21 trade-in car'; END IF;
    IF EXISTS (SELECT 1 FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) cf JOIN genericcartradeins t ON t.genericsaleid = s
               WHERE cf.rowsource = 'Receipt' AND cf.sourceid = t.customerpaymentid) THEN RAISE 'Test 21 offset in cash flow'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 21 trade-in: PASS';

    -- Test 22: late 12,000 shipping on the sold 120,000 car
    c := pg_temp.zcar('ZZ727A7V00000001'); u := pg_temp.zunit('ZZ727A7V00000001'); lay := (SELECT COALESCE(sum(remainingcost), 0) FROM genericcostlayers WHERE farmid = f);
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 12000, 'allocationMethod', 'EqualPerTarget',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u))), 'test');
    p := fngenericcar_profit(f, c, true);
    IF (r->>'recognized')::numeric <> 12000 OR (p->>'lateCosts')::numeric <> 12000 OR (p->>'grossProfit')::numeric <> 18000 OR (p->>'profitAfterDirect')::numeric <> 15000 THEN RAISE 'Test 22 rec=% late=% gp=% pad=%', r->>'recognized', p->>'lateCosts', p->>'grossProfit', p->>'profitAfterDirect'; END IF;
    IF (SELECT COALESCE(sum(remainingcost), 0) FROM genericcostlayers WHERE farmid = f) <> lay THEN RAISE 'Test 22 deferred asset created'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 22 late cost: PASS';

    -- Test 25: 4 under Contract A, 3 under Contract B, 3 General
    prA := spgenericproject_save(f, '{"name":"ZZ727 Contract A","kind":"Contract","status":"Active"}', 'test');
    prB := spgenericproject_save(f, '{"name":"ZZ727 Contract B","kind":"Contract","status":"Active"}', 'test');
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727P0000000A01','ZZ727P0000000A02','ZZ727P0000000A03','ZZ727P0000000A04'], ARRAY[120000,140000,100000,110000]::numeric[],
                         '{"make":"ZZFord","model":"Ranger727","year":2020}', jsonb_build_object('projects', jsonb_build_object('projectId', prA)));
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727P0000000B01','ZZ727P0000000B02','ZZ727P0000000B03'], ARRAY[200000,210000,220000]::numeric[],
                         '{"make":"ZZFord","model":"Ranger727","year":2020}', jsonb_build_object('projects', jsonb_build_object('projectId', prB)));
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727P0000000G01','ZZ727P0000000G02','ZZ727P0000000G03'], ARRAY[150000,150000,150000]::numeric[], '{"make":"ZZFord","model":"Ranger727","year":2020}');
    PERFORM pg_temp.zsell(f, 'ZZ727P0000000A01', 150000, 150000);
    IF (SELECT count(*) FROM jsonb_array_elements((spgenericcar_reports(f, 'stock', today, today, prA))->'rows')) <> 3
       OR (SELECT count(*) FROM jsonb_array_elements((spgenericcar_reports(f, 'stock', today, today, prB))->'rows')) <> 3 THEN RAISE 'Test 25 stock filter'; END IF;
    IF ((spgenericcar_reports(f, 'acquisitions', today, today, prA))->'totals'->>'completeCost')::numeric <> 470000
       OR ((spgenericcar_reports(f, 'stock', today, today, prA))->'totals'->>'stockValue')::numeric <> 350000 THEN RAISE 'Test 25 cost filter %', (spgenericcar_reports(f, 'acquisitions', today, today, prA))->'totals'; END IF;
    IF ((spgenericcar_reports(f, 'profitability', today, today, prA))->'totals'->>'grossProfit')::numeric <> 30000
       OR ((spgenericcar_reports(f, 'profitability', today, today, prB))->'totals'->>'count')::int <> 0 THEN RAISE 'Test 25 profit filter'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 25 project filtering: PASS';

    -- Test 26: move A02 from Contract A to Contract B
    c := pg_temp.zcar('ZZ727P0000000A02'); u := pg_temp.zunit('ZZ727P0000000A02'); cash0 := pg_temp.zcash(); n := (SELECT count(*) FROM genericpurchases WHERE farmid = f);
    PERFORM spgenericcar_transferproject(f, c, jsonb_build_object('toProjectId', prB, 'reason', 'Investor B took it'), 'test');
    IF NOT EXISTS (SELECT 1 FROM genericcostlayers WHERE genericunitid = u AND remainingquantity > 0 AND scopekind = 'Project' AND genericprojectid = prB AND remainingcost = 140000) THEN RAISE 'Test 26 layer'; END IF;
    IF pg_temp.zcash() <> cash0 OR (SELECT count(*) FROM genericpurchases WHERE farmid = f) <> n OR (SELECT genericpurchaseid FROM genericcarvehicles WHERE genericcarvehicleid = c) IS NULL THEN RAISE 'Test 26 side effects'; END IF;
    IF (SELECT count(*) FROM jsonb_array_elements((spgenericcar_reports(f, 'stock', today, today, prB))->'rows')) <> 4 THEN RAISE 'Test 26 report'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 26 project transfer: PASS';

    -- Test 27: sell then reverse
    c := pg_temp.zcar('ZZ727A1V00000005'); u := pg_temp.zunit('ZZ727A1V00000005');
    r := pg_temp.zsell(f, 'ZZ727A1V00000005', 140000, 0); s := (r->>'saleId')::int;
    PERFORM spgenericsale_reverse(f, s, 'EnteredInError', 'wrong car', NULL, (fngenericsale_reversalstate(f, s))->>'fingerprint', 'zz727-rev-27', 'test');
    IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'Owned' OR (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c) <> 'Available'
       OR pg_temp.zunit('ZZ727A1V00000005') <> u THEN RAISE 'Test 27 car back'; END IF;
    IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericunitid = u AND remainingquantity > 0) <> 100000 THEN RAISE 'Test 27 deferred cost'; END IF;
    IF (SELECT status FROM genericcarsales WHERE genericsaleid = s) <> 'Void' OR (SELECT salereversalid FROM genericsales WHERE genericsaleid = s) IS NULL THEN RAISE 'Test 27 history'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 27 sale reversal: PASS';

    -- Test 28: buy back the car sold in Test 15 (A1V3) at a new cost, resell at the new cost
    u := pg_temp.zunit('ZZ727A1V00000003'); c := pg_temp.zcar('ZZ727A1V00000003');
    -- A1V2 is still in stock: buying it again is refused
    ok := false; BEGIN PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A1V00000002'], ARRAY[1]::numeric[], jsonb_build_object('productId', m1)); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarDuplicate%'; END;
    IF NOT ok THEN RAISE 'Test 28 duplicate active stock allowed'; END IF;
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727A1V00000003'], ARRAY[90000]::numeric[], jsonb_build_object('productId', m1), '{"buyBack":true}');   -- 750: a buy-back is confirmed
    IF pg_temp.zunit('ZZ727A1V00000003') <> u OR (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'Owned'
       OR (SELECT acquisitioncount FROM genericinventoryunits WHERE genericinventoryunitid = u) < 2 THEN RAISE 'Test 28 identity'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ727A1V00000003' AND NOT isdeleted) <> 1 THEN RAISE 'Test 28 one record'; END IF;
    r := pg_temp.zsell(f, 'ZZ727A1V00000003', 110000, 110000);
    IF ((fngenericcar_profit(f, c, true))->>'cogs')::numeric <> 90000 THEN RAISE 'Test 28 new cost used %', fngenericcar_profit(f, c, true); END IF;
    passed := passed + 1; RAISE NOTICE 'Test 28 reacquisition: PASS';

    -- Test 29 (in sequence): the second sale of the same car fails and posts nothing
    n := (SELECT count(*) FROM genericsales WHERE farmid = f);
    ok := false; BEGIN PERFORM pg_temp.zsell(f, 'ZZ727A1V00000003', 111000, 0); EXCEPTION WHEN others THEN ok := true; END;
    IF NOT ok OR (SELECT count(*) FROM genericsales WHERE farmid = f) <> n THEN RAISE 'Test 29 second sale'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 29 duplicate sale (sequential; parallel run in 727_CarConcurrency_Test.sh): PASS';

    -- Test 30: connect an existing one-car product (same stock, value and movements)
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ727 2014 Toyota Camry (old car)', 'unit', 0, 70000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO mv1;
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', mv1, 'operation', 'Opening', 'quantity', 1, 'unitCost', 52000, 'costSource', 'Actual', 'scope', jsonb_build_object('kind', 'General')), 'test', false);
    INSERT INTO genericcarvehicles (farmid, genericproductid, stocknumber, vin, make, model, yearmade, condition, acquisition, status, createdby)
    VALUES (f, mv1, 'ZZ727-OLD', 'ZZ727OLD00000001', 'Toyota', 'Camry', 2014, 'GhanaUsed', 'LocalPurchase', 'Available', 'test') RETURNING genericcarvehicleid INTO c;
    n := (SELECT count(*) FROM genericstockmovements WHERE genericproductid = mv1); v := (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = mv1);
    PERFORM spgenericcar_legacy_connect(f, c, 'test', false);
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = mv1) <> 1 OR (SELECT count(*) FROM genericstockmovements WHERE genericproductid = mv1) <> n
       OR (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = mv1) <> v OR (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = c) IS NULL THEN RAISE 'Test 30'; END IF;
    IF ((spgenericcar_vehicle_get(f, c, true))->'unitDetail') IS NULL THEN RAISE 'Test 30 details'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 30 existing car connected: PASS';

    -- Test 31: projects, partnerships and orders off: the dealership still works end to end
    UPDATE genericmodulesettings SET enableprojects = false, enablepartnerships = false WHERE farmid = f;
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727M31V0000001'], ARRAY[50000]::numeric[], jsonb_build_object('productId', m1));
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', pg_temp.zcar('ZZ727M31V0000001'), 'customer', jsonb_build_object('name', 'ZZ727 Buyer 31'),
            'deposit', jsonb_build_object('amount', 1000, 'cashAccountId', acct)), 'test', false);
    r := spgenericcar_sell(f, jsonb_build_object('reservationId', (r->>'reservationId')::int, 'customerId', (r->>'customerId')::int, 'amountPaid', 59000, 'cashAccountId', acct,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', pg_temp.zcar('ZZ727M31V0000001'), 'price', 60000))), 'test', false);
    IF ((fngenericcar_profit(f, pg_temp.zcar('ZZ727M31V0000001'), true))->>'grossProfit')::numeric <> 10000 THEN RAISE 'Test 31'; END IF;
    UPDATE genericmodulesettings SET enableprojects = true WHERE farmid = f;
    passed := passed + 1; RAISE NOTICE 'Test 31 optional modules off: PASS';

    -- Test 32: switch the dealership off and on: nothing reposted, obligations still visible
    n := (SELECT count(*) FROM genericstockmovements WHERE farmid = f); v := (SELECT COALESCE(sum(remainingcost), 0) FROM genericcostlayers WHERE farmid = f);
    PERFORM spgenericcar_settings_save(f, '{"enabled":false}', 'test');
    PERFORM spgenericcar_settings_save(f, '{"enabled":true}', 'test');
    IF (SELECT count(*) FROM genericstockmovements WHERE farmid = f) <> n OR (SELECT COALESCE(sum(remainingcost), 0) FROM genericcostlayers WHERE farmid = f) <> v THEN RAISE 'Test 32 reposted'; END IF;
    IF NOT fngenericcar_enabled(f) OR ((spgenericcar_overview(f, today, today))->'balances'->>'ownerSettlementsDue')::numeric < 50000 THEN RAISE 'Test 32 obligations'; END IF;
    passed := passed + 1; RAISE NOTICE 'Test 32 disable / re-enable: PASS';

    -- Test 33: tax-inclusive, tax-exclusive and the product's own rate, all through the Generic tax engine
    INSERT INTO genericcompanytaxsettings (farmid, taxenabled, taxregistered, defaultpricingmethod, defaultrecoverability)
    VALUES (f, true, true, 'TaxExclusive', 'FullyRecoverable')
    ON CONFLICT DO NOTHING;
    UPDATE genericcompanytaxsettings SET taxenabled = true, taxregistered = true WHERE lower(farmid) = lower(f);
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    INSERT INTO genericproducttaxconfigs (farmid, genericproductid, salestaxmode, salescustomrate) VALUES (f, m3, 'CustomRate', 10)
    ON CONFLICT (farmid, genericproductid) DO UPDATE SET salestaxmode = 'CustomRate', salescustomrate = 10;
    PERFORM pg_temp.zbuy(f, ARRAY['ZZ727T33V0000001','ZZ727T33V0000002'], ARRAY[80000,80000]::numeric[], jsonb_build_object('productId', m1));
    rev0 := pg_temp.zrev(f);
    r := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ727 Tax Buyer'), 'taxInclusive', true,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', pg_temp.zcar('ZZ727T33V0000001'), 'price', 115000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', true))), 'test', false);
    r2 := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ727 Tax Buyer 2'),
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', pg_temp.zcar('ZZ727T33V0000002'), 'price', 100000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', false))), 'test', false);
    IF (SELECT round(taxamount) || '/' || round(totalamount) FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) <> '15000/115000' THEN
        RAISE 'Test 33 inclusive %', (SELECT row_to_json(x) FROM (SELECT totalamount, taxamount FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) x); END IF;
    IF (SELECT round(taxamount) || '/' || round(totalamount) FROM genericsales WHERE genericsaleid = (r2->>'saleId')::int) <> '15000/115000' THEN
        RAISE 'Test 33 exclusive %', (SELECT row_to_json(x) FROM (SELECT totalamount, taxamount FROM genericsales WHERE genericsaleid = (r2->>'saleId')::int) x); END IF;
    IF ((fngenericcar_profit(f, pg_temp.zcar('ZZ727T33V0000001'), true))->>'revenue')::numeric <> 100000 OR ((fngenericcar_profit(f, pg_temp.zcar('ZZ727T33V0000002'), true))->>'revenue')::numeric <> 100000 THEN RAISE 'Test 33 vehicle revenue'; END IF;
    IF pg_temp.zrev(f) - rev0 <> 200000 THEN RAISE 'Test 33 P&L revenue % ', pg_temp.zrev(f) - rev0; END IF;
    -- the product's own 10% applies when the line does not override it (a Kia from Test 6)
    r := pg_temp.zsell(f, 'ZZ727A6V00000001', 90000, 0);
    IF (SELECT round(taxamount) FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) <> 9000 THEN
        RAISE 'Test 33 product rate %', (SELECT row_to_json(x) FROM (SELECT totalamount, taxamount FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) x); END IF;
    passed := passed + 1; RAISE NOTICE 'Test 33 tax: PASS';

    -- Test 34: everything above reconciles
    IF EXISTS (SELECT 1 FROM fngenericcar_reconcile(f)) THEN RAISE 'Test 34 reconcile: %', (SELECT jsonb_agg(to_jsonb(x)) FROM fngenericcar_reconcile(f) x); END IF;
    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f)) THEN RAISE 'Test 34 tracking: %', (SELECT jsonb_agg(to_jsonb(x)) FROM fngenericinventory_trackingcheck(f) x); END IF;
    -- Cash Flow moved by exactly what the cash account moved during the whole run
    v := pg_temp.zcash() - cashStart;
    IF (SELECT COALESCE(sum(amount), 0) FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) WHERE cashaccountid = acct AND NOT offledger) - cfStart <> v THEN
        RAISE 'Test 34 cash flow % vs cash account %', (SELECT COALESCE(sum(amount), 0) FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) WHERE cashaccountid = acct AND NOT offledger) - cfStart, v;
    END IF;
    -- every car customer's ledger balance = what their sales and debts still owe minus credits held
    IF EXISTS (SELECT 1 FROM genericcustomers cu2 WHERE cu2.farmid = f AND cu2.customername LIKE 'ZZ727%'
               AND cu2.currentbalance <> COALESCE((SELECT sum(balance) FROM genericsales WHERE genericcustomerid = cu2.genericcustomerid AND status = 'Approved'), 0)
                                      + COALESCE((SELECT sum(fngenericcustomerdebt_balance(f, d.debtid)) FROM genericcustomerdebts d WHERE d.genericcustomerid = cu2.genericcustomerid), 0)
                                      - COALESCE((SELECT sum(cr."RemainingBalance") FROM genericcustomercredits cr WHERE cr."GenericCustomerId" = cu2.genericcustomerid AND cr."Status" = 'Active'), 0)) THEN
        RAISE 'Test 34 customer balances %', (SELECT jsonb_agg(customername) FROM genericcustomers cu2 WHERE cu2.farmid = f AND cu2.customername LIKE 'ZZ727%'
               AND cu2.currentbalance <> COALESCE((SELECT sum(balance) FROM genericsales WHERE genericcustomerid = cu2.genericcustomerid AND status = 'Approved'), 0)
                                      + COALESCE((SELECT sum(fngenericcustomerdebt_balance(f, d.debtid)) FROM genericcustomerdebts d WHERE d.genericcustomerid = cu2.genericcustomerid), 0)
                                      - COALESCE((SELECT sum(cr."RemainingBalance") FROM genericcustomercredits cr WHERE cr."GenericCustomerId" = cu2.genericcustomerid AND cr."Status" = 'Active'), 0));
    END IF;
    passed := passed + 1; RAISE NOTICE 'Test 34 reconciliation: PASS';

    RAISE 'ALL 727 ACCEPTANCE TESTS PASSED: % of 34 (rolled back)', passed;  -- Test 29 is also run with two real sessions by 727_CarConcurrency_Test.sh
END $t$;
