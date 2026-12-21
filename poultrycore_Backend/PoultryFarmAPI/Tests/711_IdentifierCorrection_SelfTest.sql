-- 711 identifier correction self-test. Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; ps int; u1 int; u2 int; r jsonb; ok boolean; msg text;
BEGIN
  INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
  VALUES (f, 'ZZ Fix Car', 'unit', 0, 90000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
  PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"vin","identifierLabel":"VIN","extraIdentifiers":[{"key":"reg","label":"Registration","unique":true}]}', 'test');
  PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Opening', 'quantity', 2, 'costSource', 'Actual',
     'tracking', jsonb_build_array(jsonb_build_object('identifier','ZZVIN-OOPS','cost',70000), jsonb_build_object('identifier','ZZVIN-2','cost',71000))), 'test', false);
  SELECT genericinventoryunitid INTO u1 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZVIN-OOPS';
  SELECT genericinventoryunitid INTO u2 FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZVIN-2';

  -- C1: correct the VIN; same item, same cost, audit row kept
  r := spgenericinventory_correctidentifier(f, u1, NULL, 'ZZVIN-1', 'typo at receiving', 'test');
  IF r->>'identifier' <> 'ZZVIN-1' OR jsonb_array_length(r->'corrections') <> 1 THEN RAISE 'C1 %', r; END IF;
  IF (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u1 AND remainingquantity > 0) <> 70000 THEN RAISE 'C1 cost moved'; END IF;
  IF jsonb_array_length(spgenericinventory_identifiercheck(f, ps, '["ZZVIN-OOPS"]'::jsonb)) <> 0 THEN RAISE 'C1 old value still found'; END IF;
  -- C2: cannot take another item's VIN (any spacing / case)
  ok := false; BEGIN PERFORM spgenericinventory_correctidentifier(f, u1, NULL, ' zzvin-2 ', 'test clash', 'test');
  EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'DuplicateUnit%'; msg := SQLERRM; END;
  IF NOT ok THEN RAISE 'C2 %', msg; END IF;
  -- C3: add a registration, then clear it; the primary cannot be cleared; reason required
  r := spgenericinventory_correctidentifier(f, u2, 'reg', 'GR-1234-21', 'registered', 'test');
  IF NOT (r->'identifiers')::text LIKE '%GR-1234-21%' THEN RAISE 'C3 add %', r->'identifiers'; END IF;
  r := spgenericinventory_correctidentifier(f, u2, 'reg', '', 'wrong car', 'test');
  IF (r->'identifiers')::text LIKE '%GR-1234-21%' THEN RAISE 'C3 clear'; END IF;
  ok := false; BEGIN PERFORM spgenericinventory_correctidentifier(f, u2, NULL, '', 'clear vin', 'test'); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE 'C3 primary cleared'; END IF;
  ok := false; BEGIN PERFORM spgenericinventory_correctidentifier(f, u2, NULL, 'ZZVIN-9', '', 'test'); EXCEPTION WHEN others THEN ok := true; END;
  IF NOT ok THEN RAISE 'C3 no reason'; END IF;
  RAISE 'RESULT (rolled back): ALL 711 CORRECTION TESTS PASSED';
END $t$;
