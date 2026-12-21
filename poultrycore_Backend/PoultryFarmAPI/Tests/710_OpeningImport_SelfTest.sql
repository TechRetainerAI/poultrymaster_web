-- 710 opening import self-test. Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; pb int; ps int; pq int; r jsonb;
BEGIN
  INSERT INTO genericproducts (farmid, productname, sku, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Import Drops', 'ZZ-DROP', 'bottle', 0, 9, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Import Laptop', 'unit', 0, 9000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Import Nails', 'kg', 0, 9, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pq;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"serial","identifierLabel":"Serial"}', 'test');

  -- I1: a bad row (unknown item + duplicate serial) fails the whole file; nothing kept
  r := spgenericinventory_openingimport(f, jsonb_build_array(
         jsonb_build_object('row',2,'sku','zz-drop','lotNumber','ZZD-1','expiryDate','2028-01-01','quantity',30,'unitCost',2),
         jsonb_build_object('row',3,'product','zz import laptop','identifier','ZZL-1','cost',4000),
         jsonb_build_object('row',4,'product','ZZ Import Laptop','identifier','ZZL-1','cost',4100),
         jsonb_build_object('row',5,'product','No Such Thing','quantity',1)), 'test', false);
  IF (r->>'posted')::boolean OR jsonb_array_length(r->'errors') <> 2 THEN RAISE 'I1 %', r; END IF;
  IF EXISTS (SELECT 1 FROM genericinventorybatches WHERE genericproductid = pb) OR EXISTS (SELECT 1 FROM genericinventoryunits WHERE genericproductid = ps) THEN
    RAISE 'I1 something kept';
  END IF;

  -- I2: preview, then post
  r := spgenericinventory_openingimport(f, jsonb_build_array(
         jsonb_build_object('row',2,'sku','zz-drop','lotNumber','ZZD-1','expiryDate','2028-01-01','quantity',30,'unitCost',2),
         jsonb_build_object('row',3,'sku','ZZ-DROP','lotNumber','ZZD-2','expiryDate','2029-01-01','quantity',10,'unitCost',2.5),
         jsonb_build_object('row',4,'product','zz import laptop','identifier','ZZL-1','cost',4000),
         jsonb_build_object('row',5,'product','ZZ Import Laptop','identifier','ZZL-2','cost',4100,'condition','Used'),
         jsonb_build_object('row',6,'product','ZZ Import Nails','quantity',100,'unitCost',1.5)), 'test', true);
  IF NOT (r->>'ok')::boolean OR (r->>'posted')::boolean OR (r->>'value')::numeric <> 85 + 8100 + 150 THEN RAISE 'I2 preview %', r; END IF;
  IF EXISTS (SELECT 1 FROM genericinventoryunits WHERE genericproductid = ps) THEN RAISE 'I2 preview kept'; END IF;
  r := spgenericinventory_openingimport(f, jsonb_build_array(
         jsonb_build_object('row',2,'sku','zz-drop','lotNumber','ZZD-1','expiryDate','2028-01-01','quantity',30,'unitCost',2),
         jsonb_build_object('row',3,'sku','ZZ-DROP','lotNumber','ZZD-2','expiryDate','2029-01-01','quantity',10,'unitCost',2.5),
         jsonb_build_object('row',4,'product','zz import laptop','identifier','ZZL-1','cost',4000),
         jsonb_build_object('row',5,'product','ZZ Import Laptop','identifier','ZZL-2','cost',4100,'condition','Used'),
         jsonb_build_object('row',6,'product','ZZ Import Nails','quantity',100,'unitCost',1.5)), 'test', false);
  IF NOT (r->>'posted')::boolean THEN RAISE 'I2 post %', r; END IF;
  IF (SELECT currentstock FROM genericproducts WHERE genericproductid = pb) <> 40
     OR (SELECT currentstock FROM genericproducts WHERE genericproductid = ps) <> 2
     OR (SELECT currentstock FROM genericproducts WHERE genericproductid = pq) <> 100 THEN RAISE 'I2 stock'; END IF;
  IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = pb) <> 85 THEN RAISE 'I2 batch value'; END IF;
  IF (SELECT remainingcost FROM genericcostlayers l JOIN genericinventoryunits u ON u.genericinventoryunitid = l.genericunitid
      WHERE u.identifiervalue = 'ZZL-2' AND l.remainingquantity > 0) <> 4100 THEN RAISE 'I2 unit cost'; END IF;
  IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps, pq)) THEN RAISE 'I2 check'; END IF;
  RAISE 'RESULT (rolled back): ALL 710 IMPORT TESTS PASSED';
END $t$;
