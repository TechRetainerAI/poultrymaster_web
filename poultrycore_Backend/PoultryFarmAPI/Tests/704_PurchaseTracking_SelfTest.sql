-- 704 purchase tracking self-test. Run after 704: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/704_PurchaseTracking_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; sup int; pb int; ps int; pq int; pu int; pu2 int; pu3 int; pu4 int;
        v numeric; r numeric; n int; ok boolean; msg text; st jsonb; rev jsonb;
BEGIN
  INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ Test Supplier') RETURNING genericsupplierid INTO sup;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Amoxil', 'pack', 0, 10, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Hilux', 'car', 0, 150000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Cement', 'bag', 0, 90, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pq;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"requireExpiry":true}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"vin","identifierLabel":"VIN","identifierScope":"Company"}', 'test');

  -- P1: one line, two batches (Test 2/3): 300 packs @ 5.10 = 1530 -> 200 L1 + 100 L2, plus 50 bags of cement (quantity, unchanged)
  pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
        p_invoicenumber => 'ZZ-T1', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(
          jsonb_build_object('genericproductid', pb, 'quantity', 300, 'unitcost', 5.1, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('lotNumber','ZL1','expiryDate','2028-01-31','quantity',200),
                                          jsonb_build_object('lotNumber','ZL2','expiryDate','2028-06-30','quantity',100))),
          jsonb_build_object('genericproductid', pq, 'quantity', 50, 'unitcost', 80, 'discountamount', 0, 'unitfactor', 1)),
        p_taxinclusive => false);
  st := spgenericpurchase_trackingstatus(f, pu);
  IF (st->0->>'entered')::numeric <> 300 OR (st->0->>'required')::numeric <> 300 THEN RAISE 'status %', st; END IF;
  PERFORM spgenericpurchase_approve(pu, f, 'test');
  PERFORM spgenericpurchase_approve(pu, f, 'test');   -- idempotent
  SELECT count(*), sum(remainingcost), sum(remainingquantity) INTO n, v, r FROM genericcostlayers WHERE genericproductid = pb;
  IF n <> 2 OR v <> 1530 OR r <> 300 THEN RAISE 'P1 layers % % %', n, v, r; END IF;
  IF (SELECT count(*) FROM genericinventorybatches WHERE genericproductid = pb AND sourcetype = 'Purchase' AND sourceid = pu) <> 2 THEN RAISE 'P1 batches'; END IF;
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZL1') <> 200 THEN RAISE 'P1 ZL1'; END IF;
  IF (SELECT count(*) FROM genericstockmovements WHERE referencetype='Purchase' AND referenceid=pu AND sourcelineid IS NULL) > 0 THEN RAISE 'P1 sourcelineid'; END IF;
  IF (SELECT currentstock FROM genericproducts WHERE genericproductid = pq) <> 50 THEN RAISE 'P1 cement stock'; END IF;
  IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = pq) <> 4000 THEN RAISE 'P1 cement layer'; END IF;
  IF (SELECT trackingmethod FROM genericpurchaseitems WHERE genericpurchaseid = pu AND genericproductid = pb) <> 'Batch' THEN RAISE 'P1 snapshot'; END IF;

  -- P2: serial, own prices on one line (90k + 110k + 100k = 3 x 100k)
  pu2 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
        p_invoicenumber => 'ZZ-T2', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('genericproductid', ps, 'quantity', 3, 'unitcost', 100000, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZVIN-1','cost',90000),
                                          jsonb_build_object('identifier','ZZVIN-2','cost',110000),
                                          jsonb_build_object('identifier','ZZVIN-3','cost',100000,'identifiers',jsonb_build_object('reg','GR 1-26'))))),
        p_taxinclusive => false);
  PERFORM spgenericpurchase_approve(pu2, f, 'test');
  SELECT l.remainingcost INTO v FROM genericcostlayers l JOIN genericinventoryunits u ON u.genericinventoryunitid = l.genericunitid
  WHERE u.identifiervalue = 'ZZVIN-2' AND u.farmid = f;
  IF v <> 110000 THEN RAISE 'P2 unit cost %', v; END IF;
  IF (SELECT count(*) FROM genericinventoryunits WHERE genericproductid = ps AND ownership = 'Owned') <> 3 THEN RAISE 'P2 owned'; END IF;

  -- P3: incomplete serial line is saved as a draft but refused on approval
  pu3 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
        p_invoicenumber => 'ZZ-T3', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('genericproductid', ps, 'quantity', 3, 'unitcost', 100000, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZVIN-7'), jsonb_build_object('identifier','ZZVIN-8')))),
        p_taxinclusive => false);
  st := spgenericpurchase_trackingstatus(f, pu3);
  IF (st->0->>'entered')::int <> 2 THEN RAISE 'P3 status %', st; END IF;
  ok := false;
  BEGIN PERFORM spgenericpurchase_approve(pu3, f, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%2 of 3%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'P3 incomplete not refused: %', msg; END IF;
  IF (SELECT status FROM genericpurchases WHERE genericpurchaseid = pu3) <> 'Draft' THEN RAISE 'P3 status changed'; END IF;

  -- P4: an identifier already in stock is refused (Test 11), on update too
  PERFORM spgenericpurchase_update(p_genericpurchaseid => pu3, p_farmid => f, p_purchasedate => null, p_genericsupplierid => sup,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
        p_invoicenumber => 'ZZ-T3', p_notes => null,
        p_items => jsonb_build_array(jsonb_build_object('genericproductid', ps, 'quantity', 2, 'unitcost', 100000, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('identifier',' zzvin-1 '), jsonb_build_object('identifier','ZZVIN-8')))),
        p_taxinclusive => false);
  IF (SELECT jsonb_array_length(trackingdraft) FROM genericpurchaseitems WHERE genericpurchaseid = pu3) <> 2 THEN RAISE 'P4 update lost tracking'; END IF;
  IF (SELECT (x->>'blocking')::boolean FROM jsonb_array_elements(spgenericinventory_identifiercheck(f, ps, '["ZZVIN-1","nope"]')) x) IS NOT TRUE THEN
    RAISE 'P4 identifier check';
  END IF;
  ok := false; msg := 'approved without error';
  BEGIN PERFORM spgenericpurchase_approve(pu3, f, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'DuplicateUnit%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'P4 duplicate not refused: %', msg; END IF;

  -- P5: a batch line with no batch given, when the item requires an expiry, is refused
  pu4 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
        p_invoicenumber => 'ZZ-T4', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 10, 'unitcost', 5, 'discountamount', 0, 'unitfactor', 1)),
        p_taxinclusive => false);
  ok := false;
  BEGIN PERFORM spgenericpurchase_approve(pu4, f, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%expiry%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'P5 not refused: %', msg; END IF;
  -- the pharmacy picker fills it (one batch for the line)
  PERFORM spgenericpurchase_setbatches(f, pu4, jsonb_build_array(jsonb_build_object('genericProductId', pb, 'batchNumber', 'ZL1', 'expiryDate', '2028-01-31')));
  PERFORM spgenericpurchase_approve(pu4, f, 'test');
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZL1') <> 210 THEN RAISE 'P5 same batch, second acquisition'; END IF;
  IF (SELECT count(*) FROM genericcostlayers l JOIN genericinventorybatches b ON b.genericinventorybatchid = l.genericbatchid
      WHERE b.lotnumber = 'ZL1' AND b.genericproductid = pb) <> 2 THEN RAISE 'P5 one batch, two layers'; END IF;

  -- P6: reversing the serial purchase takes the cars back out; units no longer owned
  rev := fngenericpurchase_reversalstate(f, pu2);
  IF jsonb_array_length(rev->'blockers') > 0 THEN RAISE 'P6 blockers %', rev->'blockers'; END IF;
  PERFORM spgenericpurchase_reverse(f, pu2, 'EnteredInError', 'test', NULL, rev->>'fingerprint', 'zz-704-rev', 'test');
  IF (SELECT count(*) FROM genericinventoryunits WHERE genericproductid = ps AND ownership = 'Owned') <> 0 THEN RAISE 'P6 still owned'; END IF;
  IF (SELECT currentstock FROM genericproducts WHERE genericproductid = ps) <> 0 THEN RAISE 'P6 stock'; END IF;

  IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps, pq)) THEN
    RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps, pq));
  END IF;
  RAISE 'RESULT (rolled back): ALL 704 PURCHASE TESTS PASSED';
END $t$;
