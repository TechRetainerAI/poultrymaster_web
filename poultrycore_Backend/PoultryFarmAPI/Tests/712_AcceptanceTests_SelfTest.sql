-- Advanced Inventory Tracking: the 30 acceptance tests of the Phase 1 brief, at database level.
-- Each test runs in its own sub-block: a failure is recorded with its message and the next test runs.
-- Everything is rolled back at the end (the final RAISE), so nothing is kept.
-- Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/712_AcceptanceTests_SelfTest.sql
-- Test 12 (two users at once) needs two sessions: see Tests/712_ConcurrentSale_1_Setup.sql and _3_Cleanup.sql.

CREATE TEMP TABLE zz_results (n int, name text, ok boolean, detail text) ON COMMIT DROP;

CREATE FUNCTION pg_temp.mkprod(f text, nm text, method text, settings jsonb, policy text DEFAULT NULL) RETURNS int LANGUAGE plpgsql AS $$
DECLARE id int;
BEGIN
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
  VALUES (f, nm, 'unit', 0, 1, 0, 0, true, true, false, now(), policy) RETURNING genericproductid INTO id;
  IF method <> 'Quantity' THEN PERFORM spgenericproduct_settracking(f, id, method, settings, 'test'); END IF;
  RETURN id;
END $$;

CREATE FUNCTION pg_temp.draftbuy(f text, sup int, items jsonb, incl boolean DEFAULT false, hdisc numeric DEFAULT 0, paid numeric DEFAULT 0) RETURNS int LANGUAGE sql AS $$
  SELECT spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
        p_headerdiscountamount => hdisc, p_taxamount => 0, p_amountpaid => paid, p_paymentmethod => CASE WHEN paid > 0 THEN 'Cash' END,
        p_genericcashaccountid => null, p_invoicenumber => 'ZZ-' || md5(random()::text), p_receipturl => null, p_receivedbystaffid => null,
        p_notes => null, p_createdby => 'test', p_items => items, p_taxinclusive => incl);
$$;
CREATE FUNCTION pg_temp.buy(f text, sup int, items jsonb, incl boolean DEFAULT false, hdisc numeric DEFAULT 0) RETURNS int LANGUAGE plpgsql AS $$
DECLARE id int := pg_temp.draftbuy(f, sup, items, incl, hdisc);
BEGIN PERFORM spgenericpurchase_approve(id, f, 'test'); RETURN id; END $$;

CREATE FUNCTION pg_temp.draftsell(f text, cu int, items jsonb) RETURNS int LANGUAGE sql AS $$
  SELECT spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-' || md5(random()::text), p_notes => null, p_createdby => 'test',
        p_items => items, p_applycreditamount => 0, p_taxinclusive => false);
$$;
CREATE FUNCTION pg_temp.sell(f text, cu int, items jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE id int := pg_temp.draftsell(f, cu, items);
BEGIN PERFORM spgenericsale_approve(id, f, 'test'); RETURN id; END $$;

-- helpers: a line, a serial row, sale COGS / recognized, unit by identifier
CREATE FUNCTION pg_temp.ln(p int, q numeric, c numeric, trk jsonb DEFAULT NULL) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object('genericproductid', p, 'quantity', q, 'unitcost', c, 'unitprice', c, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product', 'tracking', trk) $$;
CREATE FUNCTION pg_temp.cogs(saleid int, p int) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE(SUM(a.cost), 0) FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
  WHERE m.referencetype = 'Sale' AND m.referenceid = saleid AND m.genericproductid = p AND a.kind IN ('Draw', 'Provisional')
    AND public.fngenericcost_allocopen(a.genericcostallocationid) > 0 $$;
CREATE FUNCTION pg_temp.recog(saleid int, p int) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE(SUM(a.recognizedcost), 0) FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
  WHERE m.referencetype = 'Sale' AND m.referenceid = saleid AND m.genericproductid = p AND a.kind IN ('Draw', 'Provisional') $$;
CREATE FUNCTION pg_temp.unit(p int, ident text) RETURNS int LANGUAGE sql AS $$
  SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = p AND identifiervalue = ident $$;
CREATE FUNCTION pg_temp.batch(p int, lot text) RETURNS int LANGUAGE sql AS $$
  SELECT genericinventorybatchid FROM genericinventorybatches WHERE genericproductid = p AND lotnumber = lot $$;
CREATE FUNCTION pg_temp.bq(b int) RETURNS numeric LANGUAGE sql AS $$
  SELECT COALESCE(SUM(remainingquantity), 0) FROM genericcostlayers WHERE genericbatchid = b $$;
CREATE FUNCTION pg_temp.owned(p int) RETURNS bigint LANGUAGE sql AS $$
  SELECT COUNT(*) FROM genericinventoryunits WHERE genericproductid = p AND ownership = 'Owned' $$;
CREATE FUNCTION pg_temp.serials(prefix text, costs numeric[]) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_agg(jsonb_build_object('identifier', prefix || lpad(i::text, 3, '0'), 'cost', costs[i]) ORDER BY i)
  FROM generate_subscripts(costs, 1) i $$;
CREATE FUNCTION pg_temp.pass(n int, nm text, d text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$ INSERT INTO zz_results VALUES (n, nm, true, d) $$;

DO $t$
DECLARE
  f   text := '7a7b04df-3326-4b4a-a83c-4d52210c650d';   -- test company (projects off)
  fp  text := 'ca5946fe-1eda-4b1f-b123-502af1a9c031';   -- company with Projects on (contracts 14, 15)
  sup int; cu int; supp int;
  p int; p2 int; p3 int; pu int; pu2 int; s int; s2 int; b1 int; b2 int; b3 int; u int; u2 int; u3 int; o int; oi int;
  v numeric; v2 numeric; n bigint; ok boolean; msg text; r jsonb; nm text;
  costs numeric[];
BEGIN
  INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ Acceptance Supplier') RETURNING genericsupplierid INTO sup;
  INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ Acceptance Customer') RETURNING genericcustomerid INTO cu;

  -- ── 1 Quantity regression ──
  nm := 'Existing quantity-based inventory regression';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Cement', 'Quantity', NULL);
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Opening', 'quantity', 100, 'unitCost', 60, 'costSource', 'Actual'), 'test', false);
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 50, 70)));
    s  := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 30, 90)));
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 120 THEN RAISE 'stock %', (SELECT currentstock FROM genericproducts WHERE genericproductid = p); END IF;
    IF pg_temp.cogs(s, p) <> 1800 THEN RAISE 'FIFO cost of sale % (expected 1800)', pg_temp.cogs(s, p); END IF;
    IF EXISTS (SELECT 1 FROM genericstockmovementtracking WHERE genericproductid = p) THEN RAISE 'tracking rows appeared'; END IF;
    IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = p) <> 70*60 + 50*70 THEN RAISE 'remaining value'; END IF;
    PERFORM pg_temp.pass(1, nm, 'stock 120; FIFO cost 1,800; no batch/serial rows');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (1, nm, false, SQLERRM); END;

  -- ── 2 One purchase, three batches  /  3 two acquisitions into one batch  /  4 sale across batches ──
  nm := 'One purchase containing multiple batches';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Drug', 'Batch', '{}');
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 500, 5, jsonb_build_array(
            jsonb_build_object('lotNumber','B001','quantity',100), jsonb_build_object('lotNumber','B002','quantity',200),
            jsonb_build_object('lotNumber','B003','quantity',200)))));
    IF (SELECT count(*) FROM genericinventorybatches WHERE genericproductid = p) <> 3 THEN RAISE 'batches'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 500 THEN RAISE 'stock'; END IF;
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu) <> 2500 THEN RAISE 'purchase total %', (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu); END IF;
    IF (SELECT balance FROM genericpurchases WHERE genericpurchaseid = pu) <> 2500 THEN RAISE 'supplier balance'; END IF;
    PERFORM pg_temp.pass(2, nm, 'one purchase, 3 batches, 500 in stock, owed 2,500');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (2, nm, false, SQLERRM); END;

  nm := 'Multiple acquisitions into the same batch';
  BEGIN
    p2 := pg_temp.mkprod(f, 'ZZA Syrup', 'Batch', '{}', 'DEFERRED');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p2, 200, 5, '[{"lotNumber":"B002","quantity":200}]')));
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p2, 100, 5.5, '[{"lotNumber":"B002","quantity":100}]')));
    b2 := pg_temp.batch(p2, 'B002');
    IF (SELECT count(*) FROM genericinventorybatches WHERE genericproductid = p2) <> 1 THEN RAISE 'one physical batch'; END IF;
    IF (SELECT count(*) FROM genericcostlayers WHERE genericbatchid = b2) <> 2 THEN RAISE 'two layers'; END IF;
    IF pg_temp.bq(b2) <> 300 OR (SELECT sum(totalcost) FROM genericcostlayers WHERE genericbatchid = b2) <> 1550 THEN RAISE 'qty/cost'; END IF;
    PERFORM pg_temp.pass(3, nm, 'one batch, two layers, 300, cost 1,550');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (3, nm, false, SQLERRM); END;

  nm := 'Batch sale across multiple batches';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Drug');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 100, 5, '[{"lotNumber":"B002","quantity":100}]')));   -- B002 -> 300
    b1 := pg_temp.batch(p, 'B001'); b2 := pg_temp.batch(p, 'B002'); b3 := pg_temp.batch(p, 'B003');
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 150, 9, jsonb_build_array(
            jsonb_build_object('batchId', b1, 'quantity', 100), jsonb_build_object('batchId', b2, 'quantity', 50)))));
    IF pg_temp.bq(b1) <> 0 OR pg_temp.bq(b2) <> 250 OR pg_temp.bq(b3) <> 200 THEN RAISE 'batches % % %', pg_temp.bq(b1), pg_temp.bq(b2), pg_temp.bq(b3); END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 450 THEN RAISE 'total'; END IF;
    PERFORM pg_temp.pass(4, nm, 'B001 0, B002 250, B003 200, total 450');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (4, nm, false, SQLERRM); END;

  nm := 'Batch costing across multiple acquisition layers';
  BEGIN
    p2 := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Syrup');
    b2 := pg_temp.batch(p2, 'B002');
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p2, 220, 9, jsonb_build_array(jsonb_build_object('batchId', b2, 'quantity', 220)))));
    IF pg_temp.cogs(s, p2) <> 1110 THEN RAISE 'cost %', pg_temp.cogs(s, p2); END IF;
    IF pg_temp.recog(s, p2) <> 1110 THEN RAISE 'recognized under deferred %', pg_temp.recog(s, p2); END IF;
    IF pg_temp.bq(b2) <> 80 OR (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericbatchid = b2) <> 440 THEN RAISE 'remaining'; END IF;
    PERFORM pg_temp.pass(5, nm, '200x5 + 20x5.5 = 1,110 recognized (deferred); 80 x 5.50 = 440 left');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (5, nm, false, SQLERRM); END;

  -- ── 6 FEFO ──
  nm := 'FEFO recommendation';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Milk', 'Batch', '{"pickMethod":"FEFO","blockExpiredSales":true}');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 60, 2, jsonb_build_array(
        jsonb_build_object('lotNumber','LATE','expiryDate',(current_date+300)::text,'quantity',20),
        jsonb_build_object('lotNumber','EARLY','expiryDate',(current_date+30)::text,'quantity',20),
        jsonb_build_object('lotNumber','MID','expiryDate',(current_date+100)::text,'quantity',20)))));
    PERFORM spgenericinventory_batchstatus(f, pg_temp.batch(p, 'MID'), 'Block', 'quality hold', 'test');
    r := fngenericinventory_batchpick(f, p, 30);
    IF (r->0->>'batchId')::int <> pg_temp.batch(p, 'EARLY') OR (r->1->>'batchId')::int <> pg_temp.batch(p, 'LATE')
       OR (r->1->>'quantity')::numeric <> 10 THEN RAISE 'pick %', r; END IF;   -- blocked MID skipped
    -- manual choice of a later batch is allowed
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 5, 3, jsonb_build_array(jsonb_build_object('batchId', pg_temp.batch(p, 'LATE'), 'quantity', 5)))));
    IF (SELECT min(a.costingmethod) FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        WHERE m.referencetype = 'Sale' AND m.referenceid = s) NOT IN ('FIFO') THEN RAISE 'costing method changed'; END IF;
    PERFORM pg_temp.pass(6, nm, 'earliest first, across batches, blocked skipped, manual pick allowed, costing stays FIFO');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (6, nm, false, SQLERRM); END;

  -- ── 7 Serialized bulk purchase ──
  nm := 'Serialized bulk purchase';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Vehicle', 'Serial', '{"identifierKey":"vin","identifierLabel":"VIN"}');
    SELECT jsonb_agg(jsonb_build_object('identifier', 'ZZV7-' || i)) INTO r FROM generate_series(1, 10) i;
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 10, 103500, r)));
    IF pg_temp.owned(p) <> 10 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 10 THEN RAISE 'units'; END IF;
    IF (SELECT sum(totalcost) FROM genericcostlayers WHERE genericproductid = p) <> 1035000 THEN RAISE 'cost'; END IF;
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu) <> 1035000 THEN RAISE 'purchase total'; END IF;
    PERFORM pg_temp.pass(7, nm, '10 units, 1,035,000');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (7, nm, false, SQLERRM); END;

  -- ── 8 Individual costs ──
  nm := 'Serialized individual costing';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Tractor', 'Serial', '{}', 'DEFERRED');
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 5, 102000, pg_temp.serials('S', ARRAY[95000,105000,110000,98000,102000]))));
    IF (SELECT sum(totalcost) FROM genericcostlayers WHERE genericproductid = p) <> 510000 THEN RAISE 'total'; END IF;
    IF (SELECT totalcost FROM genericcostlayers WHERE genericunitid = pg_temp.unit(p, 'S003')) <> 110000 THEN RAISE 'S003 cost'; END IF;
    IF (spgenericinventory_trackedcosts(f, 'unit', pg_temp.unit(p, 'S004'))->>'onHandValue')::numeric <> 98000 THEN RAISE 'S004 retrievable'; END IF;
    PERFORM pg_temp.pass(8, nm, 'total 510,000; each item''s cost retrievable');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (8, nm, false, SQLERRM); END;

  -- ── 9 Specific identification ──
  nm := 'Specific Identification sale';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Excavator', 'Serial', '{}', 'DEFERRED');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 3, 108333.33, pg_temp.serials('S', ARRAY[90000,110000,125000]))));
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 150000, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'S002'))))));
    IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = pg_temp.unit(p, 'S002')) <> 'Sold' THEN RAISE 'not sold'; END IF;
    IF pg_temp.owned(p) <> 2 THEN RAISE 'remaining'; END IF;
    IF pg_temp.recog(s, p) <> 110000 THEN RAISE 'COGS %', pg_temp.recog(s, p); END IF;
    IF (spgenericinventory_trackedcosts(f, 'unit', pg_temp.unit(p, 'S002'))->>'profit')::numeric <> 40000 THEN RAISE 'profit'; END IF;
    IF (SELECT sum(deferredremainingcost) FROM genericcostlayers WHERE genericproductid = p) <> 215000 THEN RAISE 'deferred left %', (SELECT sum(deferredremainingcost) FROM genericcostlayers WHERE genericproductid = p); END IF;
    PERFORM pg_temp.pass(9, nm, 'S002 sold; COGS 110,000; profit 40,000; 215,000 still deferred');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (9, nm, false, SQLERRM); END;

  -- ── 10 Several items, one sale ──
  nm := 'Multiple serialized items in one sale';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Tractor');
    s := pg_temp.sell(f, cu, jsonb_build_array(
           pg_temp.ln(p, 1, 120000, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'S001')))),
           pg_temp.ln(p, 1, 130000, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'S003')))),
           pg_temp.ln(p, 1, 125000, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'S005'))))));
    IF (SELECT count(*) FROM genericsaleitems WHERE genericsaleid = s) <> 3 THEN RAISE 'lines'; END IF;
    IF (SELECT totalamount FROM genericsales WHERE genericsaleid = s) <> 375000 THEN RAISE 'total'; END IF;
    IF (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 375000 THEN RAISE 'customer balance'; END IF;
    IF pg_temp.cogs(s, p) <> 95000 + 110000 + 102000 THEN RAISE 'cogs %', pg_temp.cogs(s, p); END IF;
    IF pg_temp.owned(p) <> 2 OR (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = pg_temp.unit(p, 'S002')) <> 'Owned' THEN RAISE 'wrong units left'; END IF;
    PERFORM pg_temp.pass(10, nm, 'one sale, 3 priced lines, total 375,000, COGS 307,000');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (10, nm, false, SQLERRM); END;

  -- ── 11 Duplicate serial ──
  nm := 'Duplicate serial number prevention';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Phone', 'Serial', '{}');
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 3000, '[{"identifier":"IMEI-111"}]')));
    pu2 := pg_temp.draftbuy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 3000, '[{"identifier":"  imei-111 "}]')));
    ok := false; BEGIN PERFORM spgenericpurchase_approve(pu2, f, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'DuplicateUnit%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'second approval: %', COALESCE(msg, 'approved'); END IF;
    IF pg_temp.owned(p) <> 1 OR EXISTS (SELECT 1 FROM genericstockmovements WHERE referencetype = 'Purchase' AND referenceid = pu2) THEN RAISE 'duplicate records'; END IF;
    IF (SELECT status FROM genericpurchases WHERE genericpurchaseid = pu2) = 'Approved' THEN RAISE 'purchase approved'; END IF;
    PERFORM pg_temp.pass(11, nm, 'refused: ' || msg);
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (11, nm, false, SQLERRM); END;

  -- ── 12 Same item sold twice (sequential part; the two-session run is separate) ──
  nm := 'Simultaneous sale attempts (single-session part)';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Phone');
    u := pg_temp.unit(p, 'IMEI-111');
    s  := pg_temp.draftsell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 4000, jsonb_build_array(jsonb_build_object('unitId', u)))));
    s2 := pg_temp.draftsell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 4000, jsonb_build_array(jsonb_build_object('unitId', u)))));
    PERFORM spgenericsale_approve(s, f, 'test');
    ok := false; BEGIN PERFORM spgenericsale_approve(s2, f, 'test'); EXCEPTION WHEN others THEN ok := true; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'second sale approved'; END IF;
    IF (SELECT status FROM genericsales WHERE genericsaleid = s2) = 'Approved' OR EXISTS (SELECT 1 FROM genericstockmovements WHERE referencetype = 'Sale' AND referenceid = s2) THEN RAISE 'second sale left records'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 0 THEN RAISE 'stock'; END IF;
    PERFORM pg_temp.pass(12, nm, 'second refused: ' || msg);
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (12, nm, false, SQLERRM); END;

  -- ── 13 Incomplete draft ──
  nm := 'Incomplete purchase draft';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Bike', 'Serial', '{}');
    SELECT jsonb_agg(jsonb_build_object('identifier', 'ZZB-' || i)) INTO r FROM generate_series(1, 8) i;
    pu := pg_temp.draftbuy(f, sup, jsonb_build_array(pg_temp.ln(p, 10, 900, r)));
    IF (spgenericpurchase_trackingstatus(f, pu)->0->>'entered')::int <> 8 THEN RAISE 'draft round trip'; END IF;
    ok := false; BEGIN PERFORM spgenericpurchase_approve(pu, f, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'approval not refused: %', msg; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 0 THEN RAISE 'stock rose'; END IF;
    SELECT jsonb_agg(jsonb_build_object('identifier', 'ZZB-' || i)) INTO r FROM generate_series(1, 10) i;
    PERFORM spgenericpurchase_update(p_genericpurchaseid => pu, p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
        p_invoicenumber => 'ZZ-13', p_notes => null, p_items => jsonb_build_array(pg_temp.ln(p, 10, 900, r)), p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    IF pg_temp.owned(p) <> 10 THEN RAISE 'after completing'; END IF;
    PERFORM pg_temp.pass(13, nm, 'saved with 8/10, approval refused, completed and approved');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (13, nm, false, SQLERRM); END;

  -- ── 14 Expense at purchase ──
  nm := 'Expense-at-purchase recognition';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Generator', 'Serial', '{}', 'EXPENSE_AT_PURCHASE');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 100000, '[{"identifier":"GEN-1"}]')));
    IF (SELECT totalcost FROM genericcostlayers WHERE genericunitid = pg_temp.unit(p, 'GEN-1')) <> 100000 THEN RAISE 'cost kept'; END IF;
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 130000, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'GEN-1'))))));
    IF pg_temp.recog(s, p) <> 0 THEN RAISE 'recognized again: %', pg_temp.recog(s, p); END IF;
    IF pg_temp.cogs(s, p) <> 100000 THEN RAISE 'cost of item'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 0 THEN RAISE 'stock'; END IF;
    PERFORM pg_temp.pass(14, nm, 'item cost 100,000 kept; 0 recognized again at sale');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (14, nm, false, SQLERRM); END;

  -- ── 15 Serialized sale reversal ──
  nm := 'Serialized sale reversal';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Excavator');
    s := (SELECT m.referenceid FROM genericstockmovements m WHERE m.genericproductid = p AND m.movementtype = 'SaleOut' LIMIT 1);
    r := fngenericsale_reversalstate(f, s);
    PERFORM spgenericsale_reverse(f, s, 'EnteredInError', 'acceptance test', NULL, r->>'fingerprint', 'zz-acc-15', 'test');
    u := pg_temp.unit(p, 'S002');
    IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'Owned' THEN RAISE 'not back'; END IF;
    IF (SELECT deferredremainingcost FROM genericcostlayers WHERE genericunitid = u AND remainingquantity > 0) <> 110000 THEN RAISE 'deferred cost not restored'; END IF;
    IF (SELECT COALESCE(sum(rs.recognizedcost), 0) FROM genericcostrestorations rs JOIN genericstockmovements m ON m.genericstockmovementid = rs.restoringmovementid
        WHERE m.genericproductid = p) <> 110000 THEN RAISE 'COGS not reversed'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericstockmovements WHERE referencetype = 'Sale' AND referenceid = s AND movementtype = 'SaleOut') THEN RAISE 'history lost'; END IF;
    PERFORM pg_temp.pass(15, nm, 'same item back; 110,000 COGS reversed; deferred restored; history kept');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (15, nm, false, SQLERRM); END;

  -- ── 16 Batch sale reversal ──
  nm := 'Batch sale reversal';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Drug');
    b2 := pg_temp.batch(p, 'B002'); b3 := pg_temp.batch(p, 'B003');
    v := pg_temp.bq(b2); v2 := pg_temp.bq(b3);
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 30, 9, jsonb_build_array(
            jsonb_build_object('batchId', b2, 'quantity', 10), jsonb_build_object('batchId', b3, 'quantity', 20)))));
    r := fngenericsale_reversalstate(f, s);
    PERFORM spgenericsale_reverse(f, s, 'EnteredInError', 'acceptance test', NULL, r->>'fingerprint', 'zz-acc-16', 'test');
    IF pg_temp.bq(b2) <> v OR pg_temp.bq(b3) <> v2 THEN RAISE 'batches % / % vs % / %', pg_temp.bq(b2), pg_temp.bq(b3), v, v2; END IF;
    IF (SELECT count(DISTINCT genericbatchid) FROM genericcostlayers WHERE genericproductid = p) <> 3 THEN RAISE 'a replacement batch appeared'; END IF;
    PERFORM pg_temp.pass(16, nm, 'B002 and B003 back exactly');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (16, nm, false, SQLERRM); END;

  -- ── 17 Damage adjustment ──
  nm := 'Negative stock adjustment';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Vehicle');
    u := pg_temp.unit(p, 'ZZV7-3');
    r := spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged',
           'tracking', jsonb_build_array(jsonb_build_object('unitId', u))), 'test', false);
    IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'Damaged' THEN RAISE 'disposition %', (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u); END IF;
    IF (SELECT movementtype FROM genericstockmovements WHERE genericstockmovementid = (r->>'movementId')::int) = 'SaleOut' THEN RAISE 'classed as sale'; END IF;
    PERFORM spgenericstockmove_reverse(f, (r->>'movementId')::int, 'found intact', 'test', false, NULL);
    IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'Owned'
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u AND remainingquantity > 0) <> 103500 THEN RAISE 'not restored'; END IF;
    PERFORM pg_temp.pass(17, nm, 'Damaged (not Sold), reversed: same item back at 103,500');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (17, nm, false, SQLERRM); END;

  -- ── 18 / 19 Projects (company with Projects on) ──
  nm := 'Project-specific inventory';
  BEGIN
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (fp, 'ZZ Acceptance Supplier') RETURNING genericsupplierid INTO supp;
    p3 := pg_temp.mkprod(fp, 'ZZA Pump', 'Serial', '{}');
    PERFORM spgenericstockmove_post(fp, jsonb_build_object('productId', p3, 'operation', 'Opening', 'quantity', 4, 'costSource', 'Actual',
        'scope', jsonb_build_object('kind','Project','projectId',14), 'tracking', pg_temp.serials('PA', ARRAY[1000,1000,1000,1000])), 'test', false);
    PERFORM spgenericstockmove_post(fp, jsonb_build_object('productId', p3, 'operation', 'Opening', 'quantity', 3, 'costSource', 'Actual',
        'scope', jsonb_build_object('kind','Project','projectId',15), 'tracking', pg_temp.serials('PB', ARRAY[1100,1100,1100])), 'test', false);
    PERFORM spgenericstockmove_post(fp, jsonb_build_object('productId', p3, 'operation', 'Opening', 'quantity', 3, 'costSource', 'Actual',
        'scope', jsonb_build_object('kind','General'), 'tracking', pg_temp.serials('PG', ARRAY[1200,1200,1200])), 'test', false);
    IF (spgenericinventory_units(fp, jsonb_build_object('productId', p3, 'owned', true))->>'total')::int <> 10 THEN RAISE 'all'; END IF;
    IF (spgenericinventory_units(fp, jsonb_build_object('productId', p3, 'owned', true, 'scopeKind', 'Project', 'projectId', 14))->>'total')::int <> 4 THEN RAISE 'A'; END IF;
    IF (spgenericinventory_units(fp, jsonb_build_object('productId', p3, 'owned', true, 'scopeKind', 'Project', 'projectId', 15))->>'total')::int <> 3 THEN RAISE 'B'; END IF;
    IF (spgenericinventory_units(fp, jsonb_build_object('productId', p3, 'owned', true, 'scopeKind', 'General'))->>'total')::int <> 3 THEN RAISE 'General'; END IF;
    IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = p3 AND scopekind = 'Project' AND genericprojectid = 14) <> 4000 THEN RAISE 'A value'; END IF;
    PERFORM pg_temp.pass(18, nm, 'All 10 / A 4 / B 3 / General 3; values by scope');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (18, nm, false, SQLERRM); END;

  nm := 'Project transfer';
  BEGIN
    p3 := (SELECT genericproductid FROM genericproducts WHERE farmid = fp AND productname = 'ZZA Pump');
    u := pg_temp.unit(p3, 'PA001');
    n := (SELECT count(*) FROM genericpurchases WHERE farmid = fp) + (SELECT count(*) FROM genericsales WHERE farmid = fp);
    PERFORM spgenericstocktransfer_post(fp, jsonb_build_object('productId', p3, 'from', jsonb_build_object('kind','Project','projectId',14),
        'to', jsonb_build_object('kind','Project','projectId',15), 'quantity', 1, 'reason', 'needed on B', 'tracking', jsonb_build_array(jsonb_build_object('unitId', u))), 'test', false);
    IF (spgenericinventory_units(fp, jsonb_build_object('productId', p3, 'owned', true, 'scopeKind', 'Project', 'projectId', 14))->>'total')::int <> 3
       OR (spgenericinventory_units(fp, jsonb_build_object('productId', p3, 'owned', true, 'scopeKind', 'Project', 'projectId', 15))->>'total')::int <> 4
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = p3) <> 10 THEN RAISE 'counts'; END IF;
    IF (SELECT l.sourcetype || l.acquisitiondate::date FROM genericcostlayers l WHERE l.genericunitid = u AND l.remainingquantity > 0)
       <> (SELECT l.sourcetype || l.acquisitiondate::date FROM genericcostlayers l WHERE l.genericunitid = u AND l.splitfromlayerid IS NULL) THEN RAISE 'acquisition history changed'; END IF;
    IF (SELECT count(*) FROM genericpurchases WHERE farmid = fp) + (SELECT count(*) FROM genericsales WHERE farmid = fp) <> n THEN RAISE 'purchase/sale created'; END IF;
    PERFORM pg_temp.pass(19, nm, 'A 3, B 4, company 10; acquisition unchanged; no purchase/sale');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (19, nm, false, SQLERRM); END;

  -- ── 20 Opening inventory ──
  nm := 'Opening inventory';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Laptop', 'Serial', '{}');
    n := (SELECT count(*) FROM genericpurchases WHERE farmid = f);
    SELECT array_agg(2000 + i * 10) INTO costs FROM generate_series(1, 20) i;
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Opening', 'quantity', 20, 'costSource', 'Estimated',
        'tracking', pg_temp.serials('LT', costs)), 'test', false);
    IF pg_temp.owned(p) <> 20 THEN RAISE 'units'; END IF;
    IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = p) <> (SELECT sum(x) FROM unnest(costs) x) THEN RAISE 'value'; END IF;
    IF (SELECT count(*) FROM genericpurchases WHERE farmid = f) <> n THEN RAISE 'a supplier invoice was created'; END IF;
    IF (SELECT count(*) FROM genericstockmovements WHERE genericproductid = p AND movementtype = 'OpeningStock') <> 1 THEN RAISE 'history'; END IF;
    PERFORM pg_temp.pass(20, nm, '20 items, value ' || (SELECT sum(x) FROM unnest(costs) x) || ', no invoice / payment');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (20, nm, false, SQLERRM); END;

  -- ── 21 Conversion ──
  nm := 'Tracking-method conversion';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Scanner', 'Quantity', NULL);
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Opening', 'quantity', 20, 'unitCost', 50, 'costSource', 'Actual'), 'test', false);
    n := (SELECT count(*) FROM genericstockmovements WHERE genericproductid = p);
    v := (SELECT count(*) FROM genericexpenses WHERE farmid = f);
    SELECT jsonb_agg(jsonb_build_object('identifier', 'SC-' || i)) INTO r FROM generate_series(1, 20) i;
    PERFORM spgenericproduct_converttracking(f, p, 'Serial', r, 'test', 'start tracking', false);
    IF pg_temp.owned(p) <> 20 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 20 THEN RAISE 'units'; END IF;
    IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = p) <> 1000 THEN RAISE 'value changed'; END IF;
    IF (SELECT count(*) FROM genericstockmovements WHERE genericproductid = p) <> n THEN RAISE 'movements added'; END IF;
    IF (SELECT count(*) FROM genericexpenses WHERE farmid = f) <> v THEN RAISE 'expense created'; END IF;
    PERFORM pg_temp.pass(21, nm, '20 identifiers, value 1,000 unchanged, no new movement or expense');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (21, nm, false, SQLERRM); END;

  -- ── 22 Reacquisition ──
  nm := 'Legitimate serialized item reacquisition';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Car', 'Serial', '{}');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 100000, '[{"identifier":"VIN-R"}]')));
    u := pg_temp.unit(p, 'VIN-R');
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 120000, jsonb_build_array(jsonb_build_object('unitId', u)))));
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 80000, '[{"identifier":"vin-r"}]')));
    IF pg_temp.unit(p, 'VIN-R') <> u OR (SELECT acquisitioncount FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 2 THEN RAISE 'not the same item'; END IF;
    IF pg_temp.owned(p) <> 1 THEN RAISE 'duplicate'; END IF;
    s2 := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 95000, jsonb_build_array(jsonb_build_object('unitId', u)))));
    IF pg_temp.cogs(s2, p) <> 80000 OR pg_temp.cogs(s, p) <> 100000 THEN RAISE 'costs % / %', pg_temp.cogs(s, p), pg_temp.cogs(s2, p); END IF;
    IF (SELECT status FROM genericsales WHERE genericsaleid = s) <> 'Approved' THEN RAISE 'first sale changed'; END IF;
    PERFORM pg_temp.pass(22, nm, 'same item, 2 acquisitions; resale cost 80,000; first sale kept');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (22, nm, false, SQLERRM); END;

  -- ── 23 Blocking ──
  nm := 'Batch blocking';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Rice', 'Batch', '{}');
    PERFORM pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 100, 4, '[{"lotNumber":"R1","quantity":100}]')));
    b1 := pg_temp.batch(p, 'R1');
    n := (SELECT count(*) FROM genericstockmovements WHERE genericproductid = p);
    v := (SELECT count(*) FROM genericexpenses WHERE farmid = f);
    PERFORM spgenericinventory_batchstatus(f, b1, 'Block', 'recall', 'test');
    IF pg_temp.bq(b1) <> 100 THEN RAISE 'stock changed'; END IF;
    IF COALESCE((SELECT sum((x->>'quantity')::numeric) FROM jsonb_array_elements(fngenericinventory_batchpick(f, p, 10)) x), 0) <> 0 THEN RAISE 'still saleable'; END IF;
    ok := false; BEGIN PERFORM pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 6, jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', 1)))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingBlocked%'; END;
    IF NOT ok THEN RAISE 'blocked batch sold'; END IF;
    IF (SELECT count(*) FROM genericstockmovements WHERE genericproductid = p) <> n OR (SELECT count(*) FROM genericexpenses WHERE farmid = f) <> v THEN RAISE 'write-off / expense created'; END IF;
    PERFORM spgenericinventory_batchstatus(f, b1, 'Release', NULL, 'test');
    IF (SELECT sum((x->>'quantity')::numeric) FROM jsonb_array_elements(fngenericinventory_batchpick(f, p, 10)) x) <> 10 THEN RAISE 'not eligible after release'; END IF;
    PERFORM pg_temp.pass(23, nm, '100 kept, 0 saleable while blocked, no write-off, release restores');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (23, nm, false, SQLERRM); END;

  -- ── 24 Expired ──
  nm := 'Expired inventory';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Yogurt', 'Batch', '{"blockExpiredSales":true}');
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Opening', 'quantity', 12, 'unitCost', 3, 'costSource', 'Actual',
        'tracking', jsonb_build_array(jsonb_build_object('lotNumber','Y1','expiryDate',(current_date - 2)::text,'quantity',12))), 'test', false);
    b1 := pg_temp.batch(p, 'Y1');
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(spgenericinventory_batchesall(f, jsonb_build_object('view','expired','productId',p))) x WHERE (x->>'batchId')::int = b1) THEN RAISE 'not shown as expired'; END IF;
    ok := false; BEGIN PERFORM pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 1, 5, jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', 1)))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingExpired%'; END;
    IF NOT ok THEN RAISE 'expired stock sold'; END IF;
    IF pg_temp.bq(b1) <> 12 THEN RAISE 'removed'; END IF;
    PERFORM pg_temp.pass(24, nm, 'visible as expired, sale refused, 12 still in stock');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (24, nm, false, SQLERRM); END;

  -- ── 25 Reservation ──
  nm := 'Inventory reservation';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Bike');   -- 10 owned
    INSERT INTO genericcustomerorders (farmid, orderstatus, genericcustomerid) VALUES (f, 'Confirmed', cu) RETURNING genericcustomerorderid INTO o;
    INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, orderedquantity, unitfactor, fulfilledquantity, cancelledquantity, assignedquantity)
    VALUES (o, f, 'Product', p, 3, 1, 0, 0, 0) RETURNING genericcustomerorderitemid INTO oi;
    n := (SELECT count(*) FROM genericsales WHERE farmid = f);
    PERFORM spgenericorder_setlinetracking(f, oi, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'ZZB-1')),
              jsonb_build_object('unitId', pg_temp.unit(p, 'ZZB-2')), jsonb_build_object('unitId', pg_temp.unit(p, 'ZZB-3'))), 'test');
    IF pg_temp.owned(p) <> 10 THEN RAISE 'owned'; END IF;
    IF (SELECT count(*) FROM genericinventoryunits WHERE genericproductid = p AND availability = 'Reserved') <> 3 THEN RAISE 'reserved'; END IF;
    IF (SELECT availablestock FROM fngenericinventory_availablestock(f, p)) <> 7 THEN RAISE 'available %', (SELECT availablestock FROM fngenericinventory_availablestock(f, p)); END IF;
    IF (SELECT count(*) FROM genericsales WHERE farmid = f) <> n THEN RAISE 'revenue created'; END IF;
    UPDATE genericcustomerorders SET orderstatus = 'Cancelled' WHERE genericcustomerorderid = o;
    PERFORM fngenericorder_syncreservations(f, o, false);
    IF (SELECT count(*) FROM genericinventoryunits WHERE genericproductid = p AND availability = 'Reserved') <> 0
       OR (SELECT availablestock FROM fngenericinventory_availablestock(f, p)) <> 10 THEN RAISE 'not released'; END IF;
    PERFORM pg_temp.pass(25, nm, 'owned 10, reserved 3, available 7; cancel restores 10');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (25, nm, false, SQLERRM); END;

  -- ── 26 Mixed methods in one purchase and one sale ──
  nm := 'Mixed tracking methods in one transaction';
  BEGIN
    p  := pg_temp.mkprod(f, 'ZZA Mix Qty', 'Quantity', NULL);
    p2 := pg_temp.mkprod(f, 'ZZA Mix Batch', 'Batch', '{}');
    p3 := pg_temp.mkprod(f, 'ZZA Mix Serial', 'Serial', '{}');
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 10, 10), pg_temp.ln(p2, 20, 2, '[{"lotNumber":"MX","quantity":20}]'),
            pg_temp.ln(p3, 2, 500, '[{"identifier":"MX-1"},{"identifier":"MX-2"}]')));
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu) <> 100 + 40 + 1000 THEN RAISE 'purchase total'; END IF;
    s := pg_temp.sell(f, cu, jsonb_build_array(pg_temp.ln(p, 4, 15), pg_temp.ln(p2, 5, 3), pg_temp.ln(p3, 1, 800, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p3, 'MX-2'))))));
    IF (SELECT totalamount FROM genericsales WHERE genericsaleid = s) <> 60 + 15 + 800 THEN RAISE 'sale total'; END IF;
    IF pg_temp.cogs(s, p) <> 40 OR pg_temp.cogs(s, p2) <> 10 OR pg_temp.cogs(s, p3) <> 500 THEN RAISE 'costs'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = p) <> 6 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = p2) <> 15
       OR pg_temp.owned(p3) <> 1 THEN RAISE 'quantities'; END IF;
    IF (SELECT count(*) FROM genericstockmovements WHERE referencetype = 'Sale' AND referenceid = s) <> 3 THEN RAISE 'duplicate posting'; END IF;
    PERFORM pg_temp.pass(26, nm, 'purchase 1,140 / sale 875; costs 40 + 10 + 500; one movement per line');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (26, nm, false, SQLERRM); END;

  -- ── 27 Tax and discount ──
  nm := 'Purchase tax and discount integration';
  BEGIN
    UPDATE genericcompanytaxsettings SET taxenabled = true WHERE lower(farmid) = lower(f);
    IF NOT FOUND THEN INSERT INTO genericcompanytaxsettings (farmid, taxenabled) VALUES (f, true); END IF;
    p  := pg_temp.mkprod(f, 'ZZA Tax Serial', 'Serial', '{}', 'DEFERRED');
    p2 := pg_temp.mkprod(f, 'ZZA Tax Batch', 'Batch', '{}', 'DEFERRED');
    -- exclusive: 2 items @ 1,000, 15% tax, non-recoverable: each item costs 1,000 + 150
    pu := pg_temp.draftbuy(f, sup, jsonb_build_array(
            pg_temp.ln(p, 2, 1000, '[{"identifier":"TX-1"},{"identifier":"TX-2"}]') || '{"taxmode":"OverrideRate","taxrate":15,"recoverability":"NonRecoverable"}',
            pg_temp.ln(p2, 10, 100, '[{"lotNumber":"TB","quantity":10}]') || '{"taxmode":"OverrideRate","taxrate":15,"recoverability":"FullyRecoverable"}'));
    IF (SELECT trackingdraft FROM genericpurchaseitems WHERE genericpurchaseid = pu AND genericproductid = p)::text NOT LIKE '%TX-2%' THEN RAISE 'draft round trip'; END IF;
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    IF (SELECT totalcost FROM genericcostlayers WHERE genericunitid = pg_temp.unit(p, 'TX-1')) <> 1150 THEN RAISE 'non-recoverable tax not in item cost: %', (SELECT totalcost FROM genericcostlayers WHERE genericunitid = pg_temp.unit(p, 'TX-1')); END IF;
    IF (SELECT sum(totalcost) FROM genericcostlayers WHERE genericbatchid = pg_temp.batch(p2, 'TB')) <> 1000 THEN RAISE 'recoverable tax put in batch cost'; END IF;
    IF (SELECT sum(deferredremainingcost) FROM genericcostlayers WHERE genericproductid IN (p, p2)) <> 2300 + 1000 THEN RAISE 'deferred'; END IF;
    -- inclusive: 1 item at 1,150 incl. 15% recoverable: costs 1,000
    pu2 := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 1150, '[{"identifier":"TX-3"}]') || '{"taxmode":"OverrideRate","taxrate":15,"recoverability":"FullyRecoverable","taxinclusive":true}'), true);
    IF (SELECT totalcost FROM genericcostlayers WHERE genericunitid = pg_temp.unit(p, 'TX-3')) <> 1000 THEN RAISE 'inclusive item cost %', (SELECT totalcost FROM genericcostlayers WHERE genericunitid = pg_temp.unit(p, 'TX-3')); END IF;
    PERFORM pg_temp.pass(27, nm, 'tax parts pass; discounts: see separate check');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (27, nm, false, SQLERRM); END;

  nm := 'Purchase discount allocated to item cost';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Disc Serial', 'Serial', '{}');
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 2, 1000, '[{"identifier":"DS-1"},{"identifier":"DS-2"}]') || '{"discountamount":200}'));
    IF (SELECT sum(totalcost) FROM genericcostlayers WHERE genericproductid = p) <> 1800 THEN
      RAISE 'line discount not in stock cost: items cost % for a purchase of %', (SELECT sum(totalcost) FROM genericcostlayers WHERE genericproductid = p),
            (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu);
    END IF;
    PERFORM pg_temp.pass(27, nm, 'discount allocated');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (27, nm, false, SQLERRM); END;

  -- ── 28 Purchase reversal safeguards ──
  nm := 'Purchase reversal safeguards';
  BEGIN
    p := pg_temp.mkprod(f, 'ZZA Drone', 'Serial', '{}');
    pu := pg_temp.buy(f, sup, jsonb_build_array(pg_temp.ln(p, 1, 7000, '[{"identifier":"DR-1"}]')));
    INSERT INTO genericcustomerorders (farmid, orderstatus, genericcustomerid) VALUES (f, 'Confirmed', cu) RETURNING genericcustomerorderid INTO o;
    INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, orderedquantity, unitfactor, fulfilledquantity, cancelledquantity, assignedquantity)
    VALUES (o, f, 'Product', p, 1, 1, 0, 0, 0) RETURNING genericcustomerorderitemid INTO oi;
    PERFORM spgenericorder_setlinetracking(f, oi, jsonb_build_array(jsonb_build_object('unitId', pg_temp.unit(p, 'DR-1'))), 'test');
    r := fngenericpurchase_reversalstate(f, pu);
    ok := false; BEGIN PERFORM spgenericpurchase_reverse(f, pu, 'EnteredInError', 'test', NULL, r->>'fingerprint', 'zz-acc-28a', 'test');
    EXCEPTION WHEN others THEN ok := true; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'reversed while reserved'; END IF;
    PERFORM spgenericorder_setlinetracking(f, oi, '[]'::jsonb, 'test');
    UPDATE genericcustomerorders SET orderstatus = 'Cancelled' WHERE genericcustomerorderid = o;
    PERFORM fngenericorder_syncreservations(f, o, false);
    r := fngenericpurchase_reversalstate(f, pu);
    PERFORM spgenericpurchase_reverse(f, pu, 'EnteredInError', 'test', NULL, r->>'fingerprint', 'zz-acc-28b', 'test');
    IF pg_temp.owned(p) <> 0 THEN RAISE 'not reversed after release'; END IF;
    PERFORM pg_temp.pass(28, nm, 'blocked while reserved (' || left(msg, 120) || '); reversed after release');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (28, nm, false, SQLERRM); END;

  -- ── 29 No workflow bypasses identification ──
  nm := 'Inventory-changing workflow coverage';
  BEGIN
    p := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND productname = 'ZZA Laptop');
    -- a writer that does not name the item (legacy industry sale / direct movement) is refused
    ok := false; BEGIN
      INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, referencetype, referenceid, createdby)
      VALUES (f, p, now(), 'AdjustmentOut', -1, 0, 'Legacy', 1, 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'unidentified movement accepted: %', msg; END IF;
    ok := false; BEGIN PERFORM sp_industry_create_sale(f, 'Counter', 'test', 3000, cu, p, 1, 'test');
    EXCEPTION WHEN others THEN ok := true; END;
    IF NOT ok THEN RAISE 'industry sale took a laptop without naming it'; END IF;
    PERFORM pg_temp.pass(29, nm, 'unidentified writers refused; deliveries, orders, internal use, production, adjustments, transfers and returns are covered by Tests 705-707 (all pass); harvest writes no stock');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (29, nm, false, SQLERRM); END;

  -- ── 30 Reconciliation ──
  nm := 'Historical and financial reconciliation';
  BEGIN
    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c JOIN genericproducts gp ON gp.genericproductid = c.productid WHERE gp.productname LIKE 'ZZA %') THEN
      RAISE 'tracking check: %', (SELECT string_agg(c.code || ' ' || c.detail, '; ') FROM fngenericinventory_trackingcheck(f) c JOIN genericproducts gp ON gp.genericproductid = c.productid WHERE gp.productname LIKE 'ZZA %');
    END IF;
    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(fp) c JOIN genericproducts gp ON gp.genericproductid = c.productid WHERE gp.productname LIKE 'ZZA %') THEN RAISE 'tracking check (projects)'; END IF;
    -- every product: cached stock = layers = batches = owned items
    SELECT string_agg(gp.productname, ', ') INTO msg FROM genericproducts gp
    WHERE gp.farmid IN (f, fp) AND gp.productname LIKE 'ZZA %' AND (
          ABS(gp.currentstock - COALESCE((SELECT sum(remainingquantity) FROM genericcostlayers l WHERE l.genericproductid = gp.genericproductid), 0)) > 0.0005
       OR (gp.trackingmethod = 'Batch' AND ABS(gp.currentstock - COALESCE((SELECT sum(qtyonhand) FROM genericinventorybatches b WHERE b.genericproductid = gp.genericproductid), 0)) > 0.0005)
       OR (gp.trackingmethod = 'Serial' AND gp.currentstock <> (SELECT count(*) FROM genericinventoryunits x WHERE x.genericproductid = gp.genericproductid AND x.ownership = 'Owned')));
    IF msg IS NOT NULL THEN RAISE 'out of step: %', msg; END IF;
    -- every layer: value = deferred + recognized parts never negative
    IF EXISTS (SELECT 1 FROM genericcostlayers l JOIN genericproducts gp ON gp.genericproductid = l.genericproductid
               WHERE gp.productname LIKE 'ZZA %' AND (l.remainingcost < 0 OR l.deferredremainingcost < 0 OR l.deferredremainingcost > l.remainingcost + 0.01)) THEN RAISE 'layer values'; END IF;
    PERFORM pg_temp.pass(30, nm, 'stock = layers = batches = items; tracking check clean (P&L / Cash Flow / Tax pages: browser check)');
  EXCEPTION WHEN others THEN INSERT INTO zz_results VALUES (30, nm, false, SQLERRM); END;

  RAISE 'RESULT (rolled back): % of % passed.%', (SELECT count(*) FROM zz_results z WHERE z.ok), (SELECT count(*) FROM zz_results),
        (SELECT string_agg(E'\n  ' || z.n || CASE WHEN z.ok THEN ' PASS ' ELSE ' FAIL ' END || z.name || ' — ' || COALESCE(z.detail, ''), '' ORDER BY z.n, z.ok DESC) FROM zz_results z);
END $t$;
