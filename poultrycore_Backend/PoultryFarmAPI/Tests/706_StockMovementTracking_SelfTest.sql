-- 706 stock movement + transfer tracking self-test (a company with Projects on). Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '1dbdf69c-d256-4ea8-8bb7-a9aff3a0681c'; prj int := 13; pb int; ps int; b1 int; u1 int; u2 int;
        r jsonb; m1 int; m4 int; v numeric; ok boolean; msg text; st jsonb;
        g jsonb := '{"kind":"General"}';
BEGIN
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Rice', 'bag', 0, 10, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Test Generator', 'unit', 0, 150000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{}', 'test');
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"serial","identifierLabel":"Serial number"}', 'test');

  -- A0: a preview creates no item
  r := spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Opening', 'quantity', 1, 'scope', g,
         'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZG-PREV','cost',1000))), 'test', true);
  IF EXISTS (SELECT 1 FROM genericinventoryunits WHERE genericproductid = ps) THEN RAISE 'A0 preview kept an item'; END IF;

  -- A1: opening inventory of two generators at their own costs
  r := spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Opening', 'quantity', 2, 'scope', g, 'costSource', 'Estimated',
         'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZG-1','cost',80000), jsonb_build_object('identifier','ZZG-2','cost',95000))), 'test', false);
  m1 := (r->>'movementId')::int;
  SELECT sum(remainingcost) INTO v FROM genericcostlayers WHERE genericproductid = ps;
  IF v <> 175000 THEN RAISE 'A1 value %', v; END IF;
  SELECT genericinventoryunitid INTO u1 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZG-1';
  SELECT genericinventoryunitid INTO u2 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZG-2';
  IF (SELECT currentstock FROM genericproducts WHERE genericproductid = ps) <> 2 THEN RAISE 'A1 stock'; END IF;

  -- A2: found stock into a new batch at 4.00
  r := spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Add', 'quantity', 50, 'reasonCode', 'Found', 'unitCost', 4, 'scope', g,
         'tracking', jsonb_build_array(jsonb_build_object('lotNumber','ZZR1','expiryDate','2028-03-01','quantity',50))), 'test', false);
  SELECT genericinventorybatchid INTO b1 FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZR1';
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = b1) <> 50 THEN RAISE 'A2 batch'; END IF;
  IF (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericbatchid = b1) <> 200 THEN RAISE 'A2 value'; END IF;

  -- A3: damaged removal from that batch
  r := spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Remove', 'quantity', 10, 'reasonCode', 'Damaged',
         'tracking', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', 10))), 'test', false);
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = b1) <> 40 THEN RAISE 'A3 batch'; END IF;

  -- A4: a stolen generator is "Lost", not sold; reversing it puts back exactly that generator
  r := spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Theft',
         'tracking', jsonb_build_array(jsonb_build_object('identifier','zzg-1'))), 'test', false);
  m4 := (r->>'movementId')::int;
  IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'Lost' THEN RAISE 'A4 disposition'; END IF;
  -- the opening movement is now partly used: its reversal check says so (all layers counted)
  st := fngenericstockmove_reversalstate(f, m1);
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(st->'blockers') b WHERE b->>'code' = 'Consumed') THEN RAISE 'A4 reversal state %', st->'blockers'; END IF;
  r := spgenericstockmove_reverse(f, m4, 'found it', 'test', false, NULL);
  IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'Owned' THEN RAISE 'A4 not back'; END IF;
  IF (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u1 AND remainingquantity > 0) <> 80000 THEN RAISE 'A4 cost'; END IF;

  -- A5: a tracked item cannot be counted, split, or removed without saying which
  ok := false; BEGIN PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Count', 'countedQuantity', 30), 'test', false);
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingCount%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'A5 count: %', msg; END IF;
  ok := false; BEGIN PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged'), 'test', false);
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'A5 untracked removal: %', msg; END IF;

  -- A6: transfer one chosen generator to a project; it keeps its identity and cost
  r := spgenericstocktransfer_post(f, jsonb_build_object('productId', ps, 'from', g, 'to', jsonb_build_object('kind','Project','projectId', prj),
         'quantity', 1, 'reason', 'for the site', 'tracking', jsonb_build_array(jsonb_build_object('unitId', u2))), 'test', false);
  IF NOT EXISTS (SELECT 1 FROM genericcostlayers WHERE genericunitid = u2 AND remainingquantity > 0 AND scopekind = 'Project' AND genericprojectid = prj AND remainingcost = 95000) THEN
    RAISE 'A6 unit not in project';
  END IF;
  IF EXISTS (SELECT 1 FROM genericcostlayers WHERE genericunitid = u1 AND remainingquantity > 0 AND scopekind = 'Project') THEN RAISE 'A6 wrong unit moved'; END IF;
  ok := false; BEGIN PERFORM spgenericstocktransfer_post(f, jsonb_build_object('productId', ps, 'from', g, 'to', jsonb_build_object('kind','Project','projectId', prj),
         'quantity', 1, 'reason', 'no choice'), 'test', false);
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'A6 unchosen serial transfer: %', msg; END IF;
  -- a batch quantity moves with its batch
  r := spgenericstocktransfer_post(f, jsonb_build_object('productId', pb, 'from', g, 'to', jsonb_build_object('kind','Project','projectId', prj),
         'quantity', 15, 'reason', 'for the site', 'tracking', jsonb_build_array(jsonb_build_object('batchId', b1, 'quantity', 15))), 'test', false);
  IF (SELECT sum(remainingquantity) FROM genericcostlayers WHERE genericbatchid = b1 AND scopekind = 'Project') <> 15 THEN RAISE 'A6 batch transfer'; END IF;
  IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = b1) <> 40 THEN RAISE 'A6 batch total changed'; END IF;

  IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps)) THEN
    RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps));
  END IF;
  RAISE 'RESULT (rolled back): ALL 706 STOCK MOVEMENT TESTS PASSED';
END $t$;
