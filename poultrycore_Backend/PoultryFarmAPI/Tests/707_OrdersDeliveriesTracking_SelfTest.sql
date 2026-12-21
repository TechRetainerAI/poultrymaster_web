-- 707 orders / deliveries / internal use / production tracking self-test. Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; pb int; ps int; bEarly int; bLate int; u1 int; u2 int; u3 int;
        o1 int; oi1 int; o2 int; oi2 int; ld int; li int; mid int; r jsonb; ok boolean; msg text; sid int; iu int; iui int; prod int; v numeric; cu int;
BEGIN
  INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ Test Customer') RETURNING genericcustomerid INTO cu;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Juice', 'carton', 0, 20, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Scooter', 'unit', 0, 9000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"pickMethod":"FEFO"}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"serial","identifierLabel":"Chassis"}', 'test');
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Opening', 'quantity', 30, 'unitCost', 10, 'costSource', 'Actual',
     'tracking', jsonb_build_array(jsonb_build_object('lotNumber','ZZJ-LATE','expiryDate','2029-06-01','quantity',20),
                                   jsonb_build_object('lotNumber','ZZJ-EARLY','expiryDate','2028-01-01','quantity',10))), 'test', false);
  SELECT genericinventorybatchid INTO bEarly FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZJ-EARLY';
  SELECT genericinventorybatchid INTO bLate FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZJ-LATE';
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Opening', 'quantity', 3, 'costSource', 'Actual',
     'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZC-1','cost',5000), jsonb_build_object('identifier','ZZC-2','cost',5100),
                                   jsonb_build_object('identifier','ZZC-3','cost',5200))), 'test', false);
  SELECT genericinventoryunitid INTO u1 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZC-1';
  SELECT genericinventoryunitid INTO u2 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZC-2';
  SELECT genericinventoryunitid INTO u3 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZC-3';

  -- O1: an order reserves ZZC-2 by name; another order / a plain sale cannot take it
  INSERT INTO genericcustomerorders (farmid, orderstatus) VALUES (f, 'Confirmed') RETURNING genericcustomerorderid INTO o1;
  INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, orderedquantity, unitfactor, fulfilledquantity, cancelledquantity, assignedquantity)
  VALUES (o1, f, 'Product', ps, 1, 1, 0, 0, 0) RETURNING genericcustomerorderitemid INTO oi1;
  r := spgenericorder_setlinetracking(f, oi1, jsonb_build_array(jsonb_build_object('unitId', u2)), 'test');
  IF (SELECT availability FROM genericinventoryunits WHERE genericinventoryunitid = u2) <> 'Reserved' THEN RAISE 'O1 not reserved %', r; END IF;
  INSERT INTO genericcustomerorders (farmid, orderstatus) VALUES (f, 'Confirmed') RETURNING genericcustomerorderid INTO o2;
  INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, orderedquantity, unitfactor, fulfilledquantity, cancelledquantity, assignedquantity)
  VALUES (o2, f, 'Product', ps, 1, 1, 0, 0, 0) RETURNING genericcustomerorderitemid INTO oi2;
  ok := false; BEGIN PERFORM spgenericorder_setlinetracking(f, oi2, jsonb_build_array(jsonb_build_object('unitId', u2)), 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingReserved%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'O1 double reservation: %', msg; END IF;
  -- a sale outside the order cannot take it
  sid := spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-O1', p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 1, 'unitprice', 9000,
            'discountamount', 0, 'unitfactor', 1, 'tracking', jsonb_build_array(jsonb_build_object('unitId', u2)))),
        p_applycreditamount => 0, p_taxinclusive => false);
  ok := false; BEGIN PERFORM spgenericsale_approve(sid, f, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingReserved%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'O1 sale outside the order: %', msg; END IF;
  -- the same sale linked to the order goes through (then rolled back by the block below)
  UPDATE genericsales SET genericcustomerorderid = o1 WHERE genericsaleid = sid;
  BEGIN PERFORM spgenericsale_approve(sid, f, 'test'); RAISE 'undo'; EXCEPTION WHEN others THEN
    IF SQLERRM <> 'undo' THEN RAISE 'O1 order sale refused: %', SQLERRM; END IF; END;
  -- O2: taking the item off the order line frees it
  PERFORM spgenericorder_setlinetracking(f, oi1, '[]'::jsonb, 'test');
  IF (SELECT availability FROM genericinventoryunits WHERE genericinventoryunitid = u2) <> 'Available' THEN RAISE 'O2 not freed'; END IF;

  -- D1: a vehicle for order o2: the line names ZZC-3; juice follows FEFO (early batch first)
  INSERT INTO genericvehicleloadings (farmid) VALUES (f) RETURNING genericvehicleloadingid INTO ld;
  INSERT INTO genericvehicleloadingitems (genericvehicleloadingid, farmid, genericproductid, quantityloaded, trackingdraft)
  VALUES (ld, f, ps, 1, jsonb_build_array(jsonb_build_object('unitId', u3))) RETURNING genericvehicleloadingitemid INTO li;
  mid := fngenericdelivery_takeout(f, ld, ps, NULL, 1, now()::timestamp, 'test load', 'test');
  IF (SELECT physical FROM genericinventoryunits WHERE genericinventoryunitid = u3) <> 'Loaded' THEN RAISE 'D1 named item not loaded'; END IF;
  mid := fngenericdelivery_takeout(f, ld, pb, NULL, 12, now()::timestamp, 'test load', 'test');
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bEarly) <> 0
     OR (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bLate) <> 18 THEN RAISE 'D1 FEFO'; END IF;

  -- D2: the run sells the scooter and 8 juice; 4 juice come back
  sid := fngenericdelivery_postnormalsale(f, ld, NULL, NULL, now()::timestamp,
           jsonb_build_array(jsonb_build_object('genericProductId', ps, 'quantity', 1, 'unitPrice', 9000),
                             jsonb_build_object('genericProductId', pb, 'quantity', 8, 'unitPrice', 20)),
           0, 0, 0, NULL, NULL, 0, false, 'test', 'test');
  IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u3) <> 'Sold' THEN RAISE 'D2 scooter not sold'; END IF;
  IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'None' THEN RAISE 'D2 wrong scooter sold'; END IF;
  IF (SELECT sum(a.cost) FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
      WHERE m.referencetype = 'Sale' AND m.referenceid = sid AND m.genericproductid = ps AND a.kind IN ('Draw','Provisional')) <> 5200 THEN
    RAISE 'D2 scooter cost';
  END IF;
  PERFORM fngenericdelivery_putback(f, ld, pb, NULL, 4, 'TransferIn', now()::timestamp, 'returned', 'test', NULL);
  IF (SELECT currentstock FROM genericproducts WHERE genericproductid = pb) <> 22 THEN RAISE 'D2 juice stock'; END IF;
  IF (SELECT sum(qtyonhand) FROM genericinventorybatches WHERE genericproductid = pb) <> 22 THEN RAISE 'D2 juice batches'; END IF;

  -- I1: internal use of 2 juice follows FEFO; a scooter must be named
  INSERT INTO genericinternalusage (farmid, category, usagedate, status) VALUES (f, 'Other', now(), 'Draft') RETURNING genericinternalusageid INTO iu;
  INSERT INTO genericinternalusageitems (genericinternalusageid, farmid, genericproductid, entryquantity, stockquantity, unitsperentryunit, entryunitcost, unitcost, totalcost)
  VALUES (iu, f, ps, 1, 1, 1, 0, 0, 0) RETURNING genericinternalusageitemid INTO iui;
  ok := false; BEGIN PERFORM spgenericinternalusage_post(iu, f, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'I1 unnamed scooter: %', msg; END IF;
  PERFORM spgenericinternalusage_setlinetracking(f, iui, jsonb_build_array(jsonb_build_object('unitId', u1)));
  PERFORM spgenericinternalusage_post(iu, f, 'test');
  IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'Consumed' THEN
    RAISE 'I1 disposition %', (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u1);
  END IF;

  -- P1: production output goes into its batch
  prod := spgenericproductionrecord_insert(f, pb, 15, now()::timestamp, 6, 'ZZJ-PROD', NULL, NULL, 'test');
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZJ-PROD') <> 15 THEN RAISE 'P1 batch'; END IF;
  ok := false; BEGIN PERFORM spgenericproductionrecord_insert(f, ps, 1, now()::timestamp, 6, NULL, NULL, NULL, 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'P1 serial production: %', msg; END IF;

  IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps)) THEN
    RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps));
  END IF;
  RAISE 'RESULT (rolled back): ALL 707 ORDER/DELIVERY TESTS PASSED';
END $t$;
