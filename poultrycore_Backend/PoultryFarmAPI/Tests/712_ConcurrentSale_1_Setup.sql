-- Test 12 (two users sell the same item at once), step 1 of 3: COMMITS a test product, one item and two draft sales on the test company.
-- Step 2: in two psql sessions at the same time run: BEGIN; SELECT spgenericsale_approve(<s1>, '<farm>', 'A'); SELECT pg_sleep(3); COMMIT;  and the same for <s2>.
--   Expected: the second waits, then fails; one SaleOut, one allocation, item Sold. Step 3: 712_ConcurrentSale_3_Cleanup.sql (edit the ids).
DO $$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; p int; cu int; s1 int; s2 int; u int; it jsonb;
BEGIN
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Race Phone', 'unit', 0, 1, 0, 0, true, true, false, now()) RETURNING genericproductid INTO p;
  PERFORM spgenericproduct_settracking(f, p, 'Serial', '{}', 'race-test', NULL);
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Opening', 'quantity', 1, 'costSource', 'Actual',
          'tracking', '[{"identifier":"RACE-1","cost":500}]'::jsonb), 'race-test', false);
  u := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = p);
  INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ Race Customer') RETURNING genericcustomerid INTO cu;
  it := jsonb_build_array(jsonb_build_object('genericproductid', p, 'quantity', 1, 'unitprice', 800, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
          'tracking', jsonb_build_array(jsonb_build_object('unitId', u))));
  s1 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-RACE-A', null, 'race-test', it, 0, false);
  s2 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-RACE-B', null, 'race-test', it, 0, false);
  RAISE NOTICE 'IDS % % % % %', p, u, cu, s1, s2;
END $$;
