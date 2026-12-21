-- 713 self-test: a FEFO auto-picked batch sale and a named serial sale show their labels; no cost in the output.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; p int; q int; cu int; s int; u int; r jsonb;
BEGIN
  INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 713 Customer') RETURNING genericcustomerid INTO cu;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ 713 Milk', 'unit', 0, 1, 0, 0, true, true, false, now()) RETURNING genericproductid INTO p;
  PERFORM spgenericproduct_settracking(f, p, 'Batch', '{"pickMethod":"FEFO"}', 'test', NULL);
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', p, 'operation', 'Opening', 'quantity', 20, 'unitCost', 2, 'costSource', 'Actual',
     'tracking', jsonb_build_array(jsonb_build_object('lotNumber','LATE','expiryDate',(current_date+90)::text,'quantity',10),
                                   jsonb_build_object('lotNumber','SOON','expiryDate',(current_date+10)::text,'quantity',10))), 'test', false);
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ 713 Phone', 'unit', 0, 1, 0, 0, true, true, false, now()) RETURNING genericproductid INTO q;
  PERFORM spgenericproduct_settracking(f, q, 'Serial', '{}', 'test', NULL);
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', q, 'operation', 'Opening', 'quantity', 1, 'costSource', 'Actual',
     'tracking', '[{"identifier":"L713-1","cost":900}]'::jsonb), 'test', false);
  u := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = q);
  s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-713', null, 'test',
     jsonb_build_array(jsonb_build_object('genericproductid', p, 'quantity', 12, 'unitprice', 3, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product'),
                       jsonb_build_object('genericproductid', q, 'quantity', 1, 'unitprice', 1200, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
                                          'tracking', jsonb_build_array(jsonb_build_object('unitId', u)))), 0, false);
  SELECT trackinglabels INTO r FROM spgenericsale_getbyid_rs2(s, f) WHERE genericproductid = q;
  IF r->0->>'label' <> 'L713-1' THEN RAISE 'draft label %', r; END IF;
  PERFORM spgenericsale_approve(s, f, 'test');
  SELECT trackinglabels INTO r FROM spgenericsale_getbyid_rs2(s, f) WHERE genericproductid = p;
  IF jsonb_array_length(r) <> 2 OR r->0->>'label' <> 'SOON' OR (r->0->>'quantity')::numeric <> 10 OR r->1->>'label' <> 'LATE' OR (r->1->>'quantity')::numeric <> 2 THEN RAISE 'batch labels %', r; END IF;
  IF r::text ILIKE '%cost%' THEN RAISE 'cost leaked'; END IF;
  SELECT trackinglabels INTO r FROM spgenericsale_getbyid_rs2(s, f) WHERE genericproductid = q;
  IF r->0->>'label' <> 'L713-1' OR r::text ILIKE '%900%' THEN RAISE 'unit label %', r; END IF;
  IF (SELECT trackinglabels FROM spgenericsale_getbyid_rs2(s, f) LIMIT 0) IS NOT NULL THEN NULL; END IF;
  RAISE 'RESULT (rolled back): ALL 713 LABEL TESTS PASSED';
END $t$;
