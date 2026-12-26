-- 701 tracking engine self-test. Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/701_InventoryTrackingEngine_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; pb int; ps int; b2 int; u1 int; u2 int; u3 int; v numeric; r numeric; ok boolean;
BEGIN
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Paracetamol', 'pack', 0, 10, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Corolla', 'car', 0, 150000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"requireExpiry":true}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"vin","identifierLabel":"VIN","identifierScope":"Company"}', 'test');
  b2 := fngenericinventory_ensurebatch(f, pb, '{"lotNumber":"B002","expiryDate":"2027-08-01"}', 'test', 'Test', null);
  IF fngenericinventory_ensurebatch(f, pb, '{"lotNumber":"b002","expiryDate":"2027-08-01"}', 'test', 'Test', null) <> b2 THEN RAISE 'lot reuse failed'; END IF;
  INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, pb, now()-interval '2 day', 'OpeningStock', 200, 'TestIn', 1, jsonb_build_array(jsonb_build_object('batchId', b2, 'quantity', 200, 'cost', 1000))),
         (f, pb, now()-interval '1 day', 'OpeningStock', 100, 'TestIn', 2, jsonb_build_array(jsonb_build_object('batchId', b2, 'quantity', 100, 'cost', 550)));
  SELECT qtyonhand INTO v FROM genericinventorybatches WHERE genericinventorybatchid=b2;
  IF v <> 300 THEN RAISE 'T3 batch qty %', v; END IF;
  IF (SELECT count(*) FROM genericcostlayers WHERE genericbatchid=b2) <> 2 THEN RAISE 'T3 layers'; END IF;
  INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, pb, 'SaleOut', -220, 'TestSale', 1, jsonb_build_array(jsonb_build_object('batchId', b2, 'quantity', 220)));
  SELECT sum(cost) INTO v FROM genericcostallocations WHERE referencetype='TestSale' AND referenceid=1 AND genericproductid=pb;
  IF v <> 1110 THEN RAISE 'T5 cost %', v; END IF;
  SELECT sum(remainingcost), sum(remainingquantity) INTO v, r FROM genericcostlayers WHERE genericbatchid=b2;
  IF v <> 440 OR r <> 80 THEN RAISE 'T5 remaining % %', v, r; END IF;
  -- untracked removal is refused
  ok := false;
  BEGIN
    INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid)
    VALUES (f, pb, 'SaleOut', -5, 'TestSale', 2);
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; END;
  IF NOT ok THEN RAISE 'safety net failed'; END IF;
  -- reversal restores exact batch
  INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid)
  VALUES (f, pb, 'ReturnIn', 220, 'TestSale', 1);
  SELECT qtyonhand INTO v FROM genericinventorybatches WHERE genericinventorybatchid=b2;
  IF v <> 300 THEN RAISE 'T16 batch qty %', v; END IF;

  -- serial
  u1 := fngenericinventory_ensureunit(f, ps, '{"identifier":"VIN001"}', 'test');
  u2 := fngenericinventory_ensureunit(f, ps, '{"identifier":"vin 002"}', 'test');
  u3 := fngenericinventory_ensureunit(f, ps, '{"identifier":"VIN003"}', 'test');
  INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, ps, 'OpeningStock', 3, 'TestIn', 3, jsonb_build_array(
      jsonb_build_object('unitId', u1, 'quantity', 1, 'cost', 90000),
      jsonb_build_object('unitId', u2, 'quantity', 1, 'cost', 110000),
      jsonb_build_object('unitId', u3, 'quantity', 1, 'cost', 125000)));
  IF (SELECT count(*) FROM genericinventoryunits WHERE genericproductid=ps AND ownership='Owned') <> 3 THEN RAISE 'T8 owned'; END IF;
  INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, ps, 'SaleOut', -1, 'TestSale', 9, jsonb_build_array(jsonb_build_object('unitId', u2, 'quantity', 1)));
  SELECT sum(cost) INTO v FROM genericcostallocations WHERE referencetype='TestSale' AND referenceid=9;
  IF v <> 110000 THEN RAISE 'T9 cogs %', v; END IF;
  SELECT sum(remainingcost) INTO v FROM genericcostlayers WHERE genericproductid=ps;
  IF v <> 215000 THEN RAISE 'T9 remaining %', v; END IF;
  IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid=u2) <> 'Sold' THEN RAISE 'T9 sold flag'; END IF;
  -- duplicate active unit refused
  ok := false;
  BEGIN PERFORM fngenericinventory_ensureunit(f, ps, '{"identifier":"VIN001"}', 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'DuplicateUnit%'; END;
  IF NOT ok THEN RAISE 'T11 dup failed'; END IF;
  -- selling a sold unit refused
  ok := false;
  BEGIN
    INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid, trackingdetail)
    VALUES (f, ps, 'SaleOut', -1, 'TestSale', 10, jsonb_build_array(jsonb_build_object('unitId', u2, 'quantity', 1)));
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingShort%'; END;
  IF NOT ok THEN RAISE 'T12 double sale failed'; END IF;
  -- reacquisition reuses the identity (T22)
  IF fngenericinventory_ensureunit(f, ps, '{"identifier":"VIN002"}', 'test') <> u2 THEN RAISE 'T22 identity'; END IF;
  INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, ps, 'OpeningStock', 1, 'TestIn', 4, jsonb_build_array(jsonb_build_object('unitId', u2, 'quantity', 1, 'cost', 120000)));
  INSERT INTO genericstockmovements (farmid, genericproductid, movementtype, quantity, referencetype, referenceid, trackingdetail)
  VALUES (f, ps, 'SaleOut', -1, 'TestSale', 11, jsonb_build_array(jsonb_build_object('unitId', u2, 'quantity', 1)));
  SELECT sum(cost) INTO v FROM genericcostallocations WHERE referencetype='TestSale' AND referenceid=11;
  IF v <> 120000 THEN RAISE 'T22 resale cost %', v; END IF;
  IF (SELECT acquisitioncount FROM genericinventoryunits WHERE genericinventoryunitid=u2) <> 2 THEN RAISE 'T22 count'; END IF;
  UPDATE genericproducts SET currentstock = (SELECT sum(remainingquantity) FROM genericcostlayers l WHERE l.genericproductid=genericproducts.genericproductid) WHERE genericproductid IN (pb, ps);
  IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) WHERE productid IN (pb, ps)) THEN
     RAISE 'check: %', (SELECT string_agg(code||' '||detail, '; ') FROM fngenericinventory_trackingcheck(f) WHERE productid IN (pb,ps));
  END IF;
  RAISE 'RESULT (rolled back): ALL 701 ENGINE TESTS PASSED';
END $t$;
