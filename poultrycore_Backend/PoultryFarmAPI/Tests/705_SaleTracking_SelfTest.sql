-- 705 sale tracking self-test. Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; cu int; pb int; ps int; l1 int; l2 int; u1 int; u2 int; u3 int;
        s1 int; s2 int; s3 int; it int; v numeric; ok boolean; msg text; pk jsonb; r jsonb;
BEGIN
  INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ Test Customer') RETURNING genericcustomerid INTO cu;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Amoxil', 'pack', 0, 10, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Hilux', 'car', 0, 150000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"pickMethod":"FEFO"}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"vin","identifierLabel":"VIN"}', 'test');
  l1 := fngenericinventory_ensurebatch(f, pb, '{"lotNumber":"ZL1","expiryDate":"2028-01-31"}', 'test', 'Test', null);
  l2 := fngenericinventory_ensurebatch(f, pb, '{"lotNumber":"ZL2","expiryDate":"2027-06-30"}', 'test', 'Test', null);
  INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, pb, now()-interval '2 day', 'OpeningStock', 300, 'TestIn', 1, jsonb_build_array(
            jsonb_build_object('batchId', l1, 'quantity', 200, 'cost', 1000), jsonb_build_object('batchId', l2, 'quantity', 100, 'cost', 550)));
  u1 := fngenericinventory_ensureunit(f, ps, '{"identifier":"ZZV1"}', 'test');
  u2 := fngenericinventory_ensureunit(f, ps, '{"identifier":"ZZV2"}', 'test');
  u3 := fngenericinventory_ensureunit(f, ps, '{"identifier":"ZZV3"}', 'test');
  INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, ps, now()-interval '2 day', 'OpeningStock', 3, 'TestIn', 2, jsonb_build_array(
      jsonb_build_object('unitId', u1, 'quantity', 1, 'cost', 90000), jsonb_build_object('unitId', u2, 'quantity', 1, 'cost', 110000),
      jsonb_build_object('unitId', u3, 'quantity', 1, 'cost', 125000)));

  UPDATE genericproducts SET currentstock = CASE WHEN genericproductid = pb THEN 300 ELSE 3 END WHERE genericproductid IN (pb, ps);

  -- S1: FEFO suggestion, then a batch sale with no batch chosen takes the earliest expiry first
  pk := fngenericinventory_batchpick(f, pb, 120);
  IF (pk->0->>'batchId')::int <> l2 OR (pk->1->>'quantity')::numeric <> 20 THEN RAISE 'S1 pick %', pk; END IF;
  s1 := spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-S1', p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(
          jsonb_build_object('itemtype','Product','genericproductid', pb, 'quantity', 120, 'unitprice', 10, 'discountamount', 0, 'unitfactor', 1),
          jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 2, 'unitprice', 150000, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('unitId', u2), jsonb_build_object('identifier', 'zzv3')))),
        p_applycreditamount => 0, p_taxinclusive => false);
  PERFORM spgenericsale_approve(s1, f, 'test');
  SELECT sum(cost) INTO v FROM genericcostallocations WHERE referencetype='Sale' AND referenceid=s1 AND genericproductid=pb;
  IF v <> 650 THEN RAISE 'S1 batch cogs %', v; END IF;
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid=l2) <> 0 THEN RAISE 'S1 L2 left'; END IF;
  -- S2: specific identification
  SELECT sum(cost) INTO v FROM genericcostallocations WHERE referencetype='Sale' AND referenceid=s1 AND genericproductid=ps;
  IF v <> 235000 THEN RAISE 'S2 serial cogs %', v; END IF;
  IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid=u3) <> 'Sold' THEN RAISE 'S2 disposition'; END IF;
  IF (SELECT trackingmethod FROM genericsaleitems WHERE genericsaleid=s1 AND genericproductid=ps) <> 'Serial' THEN RAISE 'S2 snapshot'; END IF;

  -- S3: a sold car cannot be sold again; a blocked batch cannot be sold
  s2 := spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-S2', p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 1, 'unitprice', 150000, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('unitId', u2)))),
        p_applycreditamount => 0, p_taxinclusive => false);
  ok := false; msg := 'approved';
  BEGIN PERFORM spgenericsale_approve(s2, f, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingShort%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'S3 resale of sold unit: %', msg; END IF;
  UPDATE genericinventorybatches SET status='Blocked', blockreason='Recall' WHERE genericinventorybatchid=l1;
  s3 := spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-S3', p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('itemtype','Product','genericproductid', pb, 'quantity', 5, 'unitprice', 10, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('batchId', l1, 'quantity', 5)))),
        p_applycreditamount => 0, p_taxinclusive => false);
  ok := false; msg := 'approved';
  BEGIN PERFORM spgenericsale_approve(s3, f, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingBlocked%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'S3 blocked batch: %', msg; END IF;
  UPDATE genericinventorybatches SET status='Active', blockreason=NULL WHERE genericinventorybatchid=l1;

  -- S4: partial serial return must name the item; naming it restores that exact car at its own cost
  SELECT genericsaleitemid INTO it FROM genericsaleitems WHERE genericsaleid=s1 AND genericproductid=ps;
  ok := false; msg := 'returned';
  BEGIN PERFORM spgenericsale_return(f, s1, jsonb_build_object('reason','test','handling','Credit','lines',
        jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1))), 'test', false);
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'S4 unnamed partial return: %', msg; END IF;
  r := spgenericsale_return(f, s1, jsonb_build_object('reason','test','handling','Credit','lines',
        jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1, 'tracking', jsonb_build_array(jsonb_build_object('unitId', u3))))), 'test', false);
  IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid=u3) <> 'Owned' THEN RAISE 'S4 u3 not back'; END IF;
  IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid=u2) <> 'NotOwned' THEN RAISE 'S4 wrong unit back'; END IF;
  SELECT remainingcost INTO v FROM genericcostlayers WHERE genericunitid=u3 AND remainingquantity > 0;
  IF v <> 125000 THEN RAISE 'S4 u3 cost %', v; END IF;

  -- S5: batch return names its batch
  SELECT genericsaleitemid INTO it FROM genericsaleitems WHERE genericsaleid=s1 AND genericproductid=pb;
  r := spgenericsale_return(f, s1, jsonb_build_object('reason','test','handling','Credit','lines',
        jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 10, 'tracking', jsonb_build_array(jsonb_build_object('batchId', l2, 'quantity', 10))))), 'test', false);
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid=l2) <> 10 THEN RAISE 'S5 L2'; END IF;

  -- S6: Manual pick needs batches chosen
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"pickMethod":"Manual"}', 'test');
  ok := false; msg := 'approved';
  BEGIN PERFORM spgenericsale_approve(spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-S6', p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('itemtype','Product','genericproductid', pb, 'quantity', 1, 'unitprice', 10, 'discountamount', 0, 'unitfactor', 1)),
        p_applycreditamount => 0, p_taxinclusive => false), f, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'S6 manual: %', msg; END IF;

  IF (spgenericinventory_units(f, jsonb_build_object('productId', ps, 'available', true))->>'total')::int <> 2 THEN RAISE 'S7 unit search'; END IF;
  IF jsonb_array_length(spgenericinventory_batches(f, pb)) <> 2 THEN RAISE 'S7 batches list'; END IF;
  IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps)) THEN
    RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps));
  END IF;
  RAISE 'RESULT (rolled back): ALL 705 SALE TESTS PASSED';
END $t$;
