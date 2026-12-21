-- 709 views / block-release / costs self-test. Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; cu int; pb int; ps int; b1 int; u1 int; s1 int; r jsonb; ok boolean; msg text; lst jsonb; row jsonb;
BEGIN
  INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ Recall Customer') RETURNING genericcustomerid INTO cu;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Syrup', 'bottle', 0, 12, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Phone', 'unit', 0, 3000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"expiryWarnDays":400}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"imei","identifierLabel":"IMEI"}', 'test');
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Opening', 'quantity', 10, 'unitCost', 5, 'costSource', 'Actual',
     'tracking', jsonb_build_array(jsonb_build_object('lotNumber','ZZS-1','expiryDate', (current_date + 100)::text,'quantity',10))), 'test', false);
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Opening', 'quantity', 1, 'costSource', 'Actual',
     'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZIMEI-1','cost',2000))), 'test', false);
  SELECT genericinventorybatchid INTO b1 FROM genericinventorybatches WHERE genericproductid = pb;
  SELECT genericinventoryunitid INTO u1 FROM genericinventoryunits WHERE genericproductid = ps;
  s1 := spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
        p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0,
        p_paymentmethod => null, p_genericcashaccountid => null, p_receiptnumber => 'ZZ-V1', p_notes => null, p_createdby => 'test',
        p_items => jsonb_build_array(
          jsonb_build_object('itemtype','Product','genericproductid', pb, 'quantity', 4, 'unitprice', 12, 'discountamount', 0, 'unitfactor', 1),
          jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 1, 'unitprice', 3000, 'discountamount', 0, 'unitfactor', 1,
            'tracking', jsonb_build_array(jsonb_build_object('unitId', u1)))),
        p_applycreditamount => 0, p_taxinclusive => false);
  PERFORM spgenericsale_approve(s1, f, 'test');

  -- V1: batch detail traces the recall to the customer
  r := spgenericinventory_batchdetail(f, b1);
  IF (r->>'qtyOnHand')::numeric <> 6 OR (r->>'qtyReceived')::numeric <> 10 THEN RAISE 'V1 qty %', r; END IF;
  IF (r->'customers'->0->>'customerId')::int <> cu OR (r->'customers'->0->>'quantity')::numeric <> 4 THEN RAISE 'V1 trace %', r->'customers'; END IF;
  -- V2: block (reason needed), the blocked batch cannot be sold, release
  ok := false; BEGIN PERFORM spgenericinventory_batchstatus(f, b1, 'Block', '', 'test'); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE 'V2 block without reason'; END IF;
  r := spgenericinventory_batchstatus(f, b1, 'Block', 'supplier recall', 'test');
  IF r->>'status' <> 'Blocked' OR r->'events'->0->>'action' NOT IN ('Blocked','Created') OR NOT (r->'events')::text LIKE '%supplier recall%' THEN RAISE 'V2 block %', r; END IF;
  IF jsonb_array_length(spgenericinventory_batchesall(f, jsonb_build_object('view','blocked','productId',pb))) <> 1 THEN RAISE 'V2 blocked list'; END IF;
  IF jsonb_array_length(spgenericinventory_batchesall(f, jsonb_build_object('view','expiring','productId',pb))) <> 1 THEN RAISE 'V2 expiring list'; END IF;
  r := spgenericinventory_batchstatus(f, b1, 'Release', NULL, 'test');
  IF r->>'status' <> 'Active' THEN RAISE 'V2 release'; END IF;
  -- V3: item detail + costs / profit
  r := spgenericinventory_unitdetail(f, u1);
  IF r->>'disposition' <> 'Sold' OR (r->'sales'->0->>'saleId')::int <> s1 THEN RAISE 'V3 unit %', r; END IF;
  IF r::text ILIKE '%2000%' THEN RAISE 'V3 unit detail shows cost'; END IF;
  r := spgenericinventory_trackedcosts(f, 'unit', u1);
  IF (r->>'costOfSales')::numeric <> 2000 OR (r->>'revenue')::numeric <> 3000 OR (r->>'profit')::numeric <> 1000 THEN RAISE 'V3 costs %', r; END IF;
  r := spgenericinventory_trackedcosts(f, 'batch', b1);
  IF (r->>'onHandValue')::numeric <> 30 OR (r->>'costOfSales')::numeric <> 20 OR (r->>'profit')::numeric <> 28 THEN RAISE 'V3 batch costs %', r; END IF;
  -- V4: the movement list shows which batch / item moved
  lst := spgenericstockmove_list(f, now()::timestamp - interval '1 day', NULL);
  SELECT x INTO row FROM jsonb_array_elements(lst) x WHERE (x->>'genericProductId')::int = ps AND x->>'movementType' = 'SaleOut';
  IF (row->'tracking'->>'count')::int <> 1 OR row->'tracking'->'rows'->0->>'label' NOT ILIKE '%ZZIMEI-1%' THEN RAISE 'V4 list %', row; END IF;
  SELECT x INTO row FROM jsonb_array_elements(lst) x WHERE (x->>'genericProductId')::int = pb AND x->>'movementType' = 'OpeningStock';
  IF (row->>'acquisitionValue')::numeric <> 50 THEN RAISE 'V4 opening value %', row->>'acquisitionValue'; END IF;
  RAISE 'RESULT (rolled back): ALL 709 VIEW TESTS PASSED';
END $t$;
