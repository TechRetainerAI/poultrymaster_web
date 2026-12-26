-- 724 self-test: vehicles as Generic serial items -- bulk buying, drafts, imports in transit,
-- partial receiving, the ordinary Record Purchase path, duplicates, idempotency, costs, stage
-- rules and connecting an old one-car product.
-- Run after 724: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/724_CarDealershipVehicles_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    r jsonb; r2 jsonb; pu int; m1 int; m2 int; sup int; n int; v int; v2 int; c1 int; c2 int; u int; lp int; val numeric; ok boolean; x jsonb;
BEGIN
    -- T1 bulk purchase: 3 cars, 2 models, ONE Generic purchase, approved, paid in part
    r := spgenericcar_acquire(f, jsonb_build_object(
        'requestKey', 'zz724-t1', 'supplier', jsonb_build_object('name', 'ZZ724 Auto Distributor'), 'acquisition', 'Distributor',
        'amountPaid', 50000, 'paymentMethod', 'Cash', 'cashAccountId', acct, 'approve', true, 'invoiceNumber', 'ZZ724-INV1',
        'vehicles', jsonb_build_array(
            jsonb_build_object('vin', 'ZZ724AAA000000001', 'cost', 100000, 'model', jsonb_build_object('make', 'Toyota', 'model', 'ZZCorolla', 'year', 2024, 'trim', 'LE'), 'colour', 'White', 'mileage', 10, 'askingPrice', 130000),
            jsonb_build_object('vin', 'ZZ724AAA000000002', 'cost', 102000, 'model', jsonb_build_object('make', 'Toyota', 'model', 'ZZCorolla', 'year', 2024, 'trim', 'LE'), 'colour', 'Black'),
            jsonb_build_object('vin', 'ZZ724BBB000000003', 'cost', 250000, 'model', jsonb_build_object('make', 'Toyota', 'model', 'ZZLandCruiser', 'year', 2023), 'stage', 'Available'))), 'test');
    pu := (r->>'purchaseId')::int;
    IF (SELECT count(*) FROM genericpurchases WHERE genericpurchaseid = pu AND status = 'Approved') <> 1 THEN RAISE 'T1 purchase not approved'; END IF;
    IF (SELECT count(*) FROM genericpurchaseitems WHERE genericpurchaseid = pu) <> 3 THEN RAISE 'T1 lines'; END IF;
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu) <> 452000 THEN RAISE 'T1 total %', (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = pu); END IF;
    m1 := (SELECT genericproductid FROM genericcarmodels WHERE farmid = f AND model = 'ZZCorolla');
    m2 := (SELECT genericproductid FROM genericcarmodels WHERE farmid = f AND model = 'ZZLandCruiser');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m1) <> 2 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m2) <> 1 THEN RAISE 'T1 stock'; END IF;
    IF (SELECT trackingmethod FROM genericproducts WHERE genericproductid = m1) <> 'Serial' THEN RAISE 'T1 tracking'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles v JOIN genericinventoryunits un ON un.genericinventoryunitid = v.genericinventoryunitid
        WHERE v.genericpurchaseid = pu AND un.ownership = 'Owned' AND un.physical = 'InStock') <> 3 THEN RAISE 'T1 linked units'; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE vin = 'ZZ724AAA000000001' AND farmid = f) <> 'Received'
       OR (SELECT status FROM genericcarvehicles WHERE vin = 'ZZ724BBB000000003' AND farmid = f) <> 'Available' THEN RAISE 'T1 stages'; END IF;
    IF (SELECT exteriorcolour || '/' || askingprice::int FROM genericcarvehicles WHERE vin = 'ZZ724AAA000000001' AND farmid = f) <> 'White/130000' THEN RAISE 'T1 details'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles WHERE genericpurchaseid = pu AND status = 'Draft') <> 0 THEN RAISE 'T1 drafts left'; END IF;
    IF (SELECT count(*) FROM genericcardvlasteps d JOIN genericcarvehicles v ON v.genericcarvehicleid = d.genericcarvehicleid WHERE v.genericpurchaseid = pu) = 0 THEN RAISE 'T1 dvla'; END IF;
    c1 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE vin = 'ZZ724AAA000000001' AND farmid = f);
    x := fngenericcar_unitcosts(f, (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = c1));
    IF (x->>'purchase')::numeric <> 100000 OR (x->>'complete')::numeric <> 100000 OR (x->>'held')::numeric <> 100000 THEN RAISE 'T1 costs %', x; END IF;
    IF ((spgenericcar_vehicle_get(f, c1, true))->>'landedCost')::numeric <> 100000 THEN RAISE 'T1 landed in get'; END IF;
    IF (spgenericcar_vehicle_get(f, c1, false))->>'landedCost' IS NOT NULL THEN RAISE 'T1 cost hidden'; END IF;
    RAISE NOTICE 'T1 bulk purchase: OK';

    -- T2 idempotency: same request key = same answer, no second purchase
    n := (SELECT count(*) FROM genericpurchases WHERE farmid = f);
    r2 := spgenericcar_acquire(f, jsonb_build_object('requestKey', 'zz724-t1', 'supplierId', 1, 'vehicles', jsonb_build_array(jsonb_build_object('vin', 'X', 'cost', 1))), 'test');
    IF NOT COALESCE((r2->>'duplicate')::boolean, false) OR (r2->>'purchaseId')::int <> pu OR (SELECT count(*) FROM genericpurchases WHERE farmid = f) <> n THEN RAISE 'T2 idempotency'; END IF;
    RAISE NOTICE 'T2 idempotency: OK';

    -- T3 duplicates refused: VIN in stock, VIN twice in one request
    ok := false;
    BEGIN PERFORM spgenericcar_acquire(f, jsonb_build_object('supplierId', (r->>'supplierId')::int, 'vehicles', jsonb_build_array(
            jsonb_build_object('vin', 'zz724aaa000000001', 'cost', 5, 'productId', m1))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarDuplicate:%in stock%'; END;
    IF NOT ok THEN RAISE 'T3 duplicate in stock not refused'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_acquire(f, jsonb_build_object('supplierId', (r->>'supplierId')::int, 'vehicles', jsonb_build_array(
            jsonb_build_object('vin', 'ZZ724DUP00000001', 'cost', 5, 'productId', m1), jsonb_build_object('vin', 'ZZ724DUP00000001', 'cost', 5, 'productId', m1))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%entered twice%'; END;
    IF NOT ok THEN RAISE 'T3 twice not refused'; END IF;
    RAISE NOTICE 'T3 duplicates: OK';

    -- T4 import: owned at once, physically in transit (cannot be sold or moved), partial receipt
    r := spgenericcar_acquire(f, jsonb_build_object('supplierId', (r->>'supplierId')::int, 'acquisition', 'Import', 'approve', true,
        'vehicles', jsonb_build_array(
            jsonb_build_object('vin', 'ZZ724IMP000000011', 'cost', 80000, 'productId', m1, 'foreignPrice', 5000, 'currency', 'usd', 'exchangeRate', 16),
            jsonb_build_object('vin', 'ZZ724IMP000000012', 'cost', 81000, 'productId', m1))), 'test');
    c1 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE vin = 'ZZ724IMP000000011' AND farmid = f);
    c2 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE vin = 'ZZ724IMP000000012' AND farmid = f);
    u := (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = c1);
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c1) <> 'InTransit' THEN RAISE 'T4 stage'; END IF;
    IF (SELECT ownership || '/' || physical FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'Owned/InTransit' THEN RAISE 'T4 unit state'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = m1) <> 4 THEN RAISE 'T4 owned stock'; END IF;
    IF (SELECT currency || ' ' || foreignprice::int || ' @' || exchangerate::int FROM genericcarvehicles WHERE genericcarvehicleid = c1) <> 'USD 5000 @16' THEN RAISE 'T4 currency info'; END IF;
    ok := false;
    BEGIN PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', m1, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged',
              'tracking', jsonb_build_array(jsonb_build_object('unitId', u))), 'test', false);
    EXCEPTION WHEN others THEN ok := true; END;
    IF NOT ok THEN RAISE 'T4 in-transit car could be moved out'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_receive(f, jsonb_build_object('vehicleIds', jsonb_build_array(c1), 'stage', 'Sold'), 'test');
    EXCEPTION WHEN others THEN ok := true; END;
    IF NOT ok THEN RAISE 'T4 bad receive stage accepted'; END IF;
    PERFORM spgenericcar_setstage(f, c1, 'AtPort', '{}'::jsonb, 'test');
    r2 := spgenericcar_receive(f, jsonb_build_object('vehicleIds', jsonb_build_array(c1), 'location', 'Yard B'), 'test');
    IF (r2->>'received')::int <> 1 THEN RAISE 'T4 receive count'; END IF;
    IF (SELECT physical FROM genericinventoryunits WHERE genericinventoryunitid = u) <> 'InStock' THEN RAISE 'T4 not in stock after receive'; END IF;
    IF (SELECT status || '/' || location FROM genericcarvehicles WHERE genericcarvehicleid = c1) <> 'Received/Yard B' THEN RAISE 'T4 received stage'; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c2) <> 'InTransit' THEN RAISE 'T4 partial: other car moved'; END IF;
    IF (SELECT count(*) FROM genericcarstagehistory WHERE genericcarvehicleid = c1) < 3 THEN RAISE 'T4 stage history'; END IF;
    RAISE NOTICE 'T4 import + partial receipt: OK';

    -- T5 shipment: two cars, ship arrives -> both at port
    v := spgenericcar_shipment_save(f, NULL, jsonb_build_object('vesselName', 'ZZ Vessel', 'blNumber', 'ZZBL724', 'eta', '2030-01-01',
            'vehicleIds', jsonb_build_array(c2)), 'test');
    PERFORM spgenericcar_shipment_setstage(f, v, 'AtPort', 'test');
    IF (SELECT status || '/' || blnumber FROM genericcarvehicles WHERE genericcarvehicleid = c2) <> 'AtPort/ZZBL724' THEN RAISE 'T5 shipment stage'; END IF;
    IF jsonb_array_length((SELECT x2->'vehicles' FROM jsonb_array_elements(spgenericcar_shipment_list(f)) x2 WHERE (x2->>'shipmentId')::int = v)) <> 1 THEN RAISE 'T5 list'; END IF;
    PERFORM spgenericcar_receive(f, jsonb_build_object('vehicleIds', jsonb_build_array(c2)), 'test');
    IF (SELECT arriveddate FROM genericcarshipments WHERE shipmentid = v) IS NULL THEN RAISE 'T5 shipment arrived'; END IF;
    RAISE NOTICE 'T5 shipment: OK';

    -- T6 draft purchase: cars visible as Draft, no stock; approval links them; stage change refused while draft
    r := spgenericcar_acquire(f, jsonb_build_object('supplierId', (r->>'supplierId')::int, 'approve', false,
        'vehicles', jsonb_build_array(jsonb_build_object('vin', 'ZZ724DRF000000021', 'cost', 90000, 'productId', m2, 'stage', 'InPrep'))), 'test');
    pu := (r->>'purchaseId')::int;
    v := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE vin = 'ZZ724DRF000000021' AND farmid = f);
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = v) <> 'Draft' OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m2) <> 1 THEN RAISE 'T6 draft'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_setstage(f, v, 'Available', '{}'::jsonb, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%draft purchase%'; END;
    IF NOT ok THEN RAISE 'T6 stage on draft allowed'; END IF;
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = v) <> 'InPrep'
       OR (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v) IS NULL
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = m2) <> 2 THEN RAISE 'T6 approve did not link'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles WHERE farmid = f AND upper(vin) = 'ZZ724DRF000000021' AND NOT isdeleted) <> 1 THEN RAISE 'T6 two records'; END IF;
    RAISE NOTICE 'T6 draft then approve: OK';

    -- T7 the ordinary Record Purchase page (no car page): the car record still appears, once
    sup := (r->>'supplierId')::int;
    pu := spgenericpurchase_insert(f, current_date, sup, NULL, 0, 0, 0, NULL, NULL, 'ZZ724-RP', NULL, NULL, NULL, 'test',
        jsonb_build_array(jsonb_build_object('genericproductid', m2, 'quantity', 1, 'unitcost', 240000,
            'tracking', jsonb_build_array(jsonb_build_object('identifier', 'ZZ724REC000000031', 'cost', 240000)))), false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    v := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE vin = 'ZZ724REC000000031' AND farmid = f);
    IF v IS NULL THEN RAISE 'T7 no car record'; END IF;
    IF (SELECT make || ' ' || model || ' ' || yearmade || ' ' || status FROM genericcarvehicles WHERE genericcarvehicleid = v) <> 'Toyota ZZLandCruiser 2023 Received' THEN RAISE 'T7 defaults'; END IF;
    IF (SELECT genericpurchaseid FROM genericcarvehicles WHERE genericcarvehicleid = v) <> pu THEN RAISE 'T7 purchase link'; END IF;
    RAISE NOTICE 'T7 Record Purchase path: OK';

    -- T8 guards: VIN edited on the car only through Correct identifier; a stock car cannot be deleted
    ok := false;
    BEGIN UPDATE genericcarvehicles SET vin = 'ZZ724CHANGED0001' WHERE genericcarvehicleid = v; EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarLinked:%'; END;
    IF NOT ok THEN RAISE 'T8 VIN edit allowed'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_vehicle_delete(f, v, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%cannot be deleted%'; END;
    IF NOT ok THEN RAISE 'T8 delete allowed'; END IF;
    -- an edit keeps the stock links and stage
    PERFORM spgenericcar_vehicle_save(f, v, (spgenericcar_vehicle_get(f, v, true) - 'genericProductId' - 'genericPurchaseId') || jsonb_build_object('exteriorColour', 'Grey', 'location', 'Showroom 2'), 'test');
    IF (SELECT exteriorcolour || '/' || location || '/' || genericpurchaseid || '/' || status FROM genericcarvehicles WHERE genericcarvehicleid = v)
       <> 'Grey/Showroom 2/' || pu || '/Received' THEN RAISE 'T8 edit'; END IF;
    RAISE NOTICE 'T8 guards: OK';

    -- T9 connect an old one-car product: same stock, same value, no new movement
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ724 2015 Honda Civic (old car)', 'unit', 0, 60000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO lp;
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', lp, 'operation', 'Opening', 'quantity', 1, 'unitCost', 45000, 'costSource', 'Actual'), 'test', false);
    INSERT INTO genericcarvehicles (farmid, genericproductid, stocknumber, vin, make, model, yearmade, condition, acquisition, status, createdby)
    VALUES (f, lp, 'ZZ724-OLD', 'ZZ724OLD000000041', 'Honda', 'Civic', 2015, 'GhanaUsed', 'LocalPurchase', 'Available', 'test') RETURNING genericcarvehicleid INTO v2;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(spgenericcar_legacy_list(f)) x2 WHERE (x2->>'vehicleId')::int = v2 AND x2->>'proposal' = 'Connect') THEN RAISE 'T9 proposal'; END IF;
    n := (SELECT count(*) FROM genericstockmovements WHERE genericproductid = lp);
    val := (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = lp);
    ok := false;
    BEGIN PERFORM spgenericcar_legacy_connect(f, v2, 'test', true); EXCEPTION WHEN SQLSTATE 'GPRVW' THEN ok := true; END;
    IF NOT ok OR (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v2) IS NOT NULL THEN RAISE 'T9 preview changed something'; END IF;
    PERFORM spgenericcar_legacy_connect(f, v2, 'test', false);
    IF (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v2) IS NULL THEN RAISE 'T9 not connected'; END IF;
    IF (SELECT count(*) FROM genericstockmovements WHERE genericproductid = lp) <> n OR (SELECT sum(remainingcost) FROM genericcostlayers WHERE genericproductid = lp AND remainingquantity > 0) <> val
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = lp) <> 1 THEN RAISE 'T9 money or stock changed'; END IF;
    IF (SELECT identifiervalue FROM genericinventoryunits WHERE genericinventoryunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v2)) <> 'ZZ724OLD000000041' THEN RAISE 'T9 VIN'; END IF;
    IF ((spgenericcar_vehicle_get(f, v2, true))->>'landedCost')::numeric <> 45000 THEN RAISE 'T9 cost after connect'; END IF;
    RAISE NOTICE 'T9 connect old car: OK';

    -- T10 module switch + settings
    IF NOT fngenericcar_enabled(f) THEN RAISE 'T10 enabled (cars exist)'; END IF;
    PERFORM spgenericcar_settings_save(f, '{"reservationDays":10,"enabled":false}', 'test');
    IF fngenericcar_enabled(f) OR (spgenericcar_settings_get(f)->>'reservationDays')::int <> 10 THEN RAISE 'T10 settings'; END IF;
    IF ((fngenericcar_openobligations(f))->>'carsInStock')::int < 7 THEN RAISE 'T10 open obligations'; END IF;
    RAISE NOTICE 'T10 switch: OK';

    -- the tracking check stays clean
    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) WHERE productid IN (m1, m2, lp)) THEN RAISE 'tracking check: %', (SELECT jsonb_agg(to_jsonb(t)) FROM fngenericinventory_trackingcheck(f) t WHERE productid IN (m1, m2, lp)); END IF;

    RAISE 'ALL 724 TESTS PASSED (rolled back)';
END $t$;
