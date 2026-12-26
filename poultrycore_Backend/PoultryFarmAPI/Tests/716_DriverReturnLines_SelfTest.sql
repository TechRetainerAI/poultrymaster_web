-- 716 self-test: the driver-return line read lists what was chosen as "came back". Ends with RAISE so nothing is kept.
DO $t$
DECLARE f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; ps int; ld int; dr int; dri int; u int; r jsonb;
BEGIN
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ 716 Bike', 'unit', 0, 900, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
    PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{}', 'test');
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Opening', 'quantity', 2, 'costSource', 'Actual',
       'tracking', '[{"identifier":"ZZ716-1","cost":500},{"identifier":"ZZ716-2","cost":500}]'::jsonb), 'test', false);
    u := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZ716-2');
    INSERT INTO genericvehicleloadings (farmid) VALUES (f) RETURNING genericvehicleloadingid INTO ld;
    PERFORM fngenericdelivery_takeout(f, ld, ps, NULL, 2, now()::timestamp, 'test load', 'test');
    INSERT INTO genericdriverreturns (farmid, genericvehicleloadingid, returndate, status) VALUES (f, ld, now(), 'Draft') RETURNING genericdriverreturnid INTO dr;
    INSERT INTO genericdriverreturnitems (genericdriverreturnid, farmid, genericproductid, productname, quantityloaded, quantitysold, quantityreturned, quantitydamaged)
    VALUES (dr, f, ps, 'ZZ 716 Bike', 2, 1, 1, 0) RETURNING genericdriverreturnitemid INTO dri;
    PERFORM spgenericdriverreturn_setlinetracking(f, dri, jsonb_build_array(jsonb_build_object('unitId', u)));
    r := spgenericinventory_linetracking(f, 'driver-return', dr);
    IF (r->0->>'lineId')::int <> dri OR (r->0->'tracking'->0->>'unitId')::int <> u OR r->0->'tracking'->0->>'identifier' NOT LIKE '%ZZ716-2%' THEN
        RAISE 'line read %', r;
    END IF;
    RAISE 'RESULT (rolled back): ALL 716 TESTS PASSED';
END $t$;
