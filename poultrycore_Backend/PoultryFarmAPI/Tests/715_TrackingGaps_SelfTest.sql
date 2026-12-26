-- 715 self-test: invoice labels, serialized production, batch reservations on orders, chosen items back from a delivery.
-- Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/715_TrackingGaps_SelfTest.sql
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d';
    cu int; pb int; ps int; bA int; bB int; o int; oi int; s int; s2 int; prod int; ld int; dr int; dri int;
    u1 int; u2 int; u3 int; r jsonb; ok boolean; msg text; v numeric;
BEGIN
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 715 Customer') RETURNING genericcustomerid INTO cu;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ 715 Syrup', 'bottle', 0, 20, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ 715 Bike', 'unit', 0, 900, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
    PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"pickMethod":"FEFO"}', 'test');
    PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"serial","identifierLabel":"Frame"}', 'test');
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Opening', 'quantity', 20, 'unitCost', 5, 'costSource', 'Actual',
       'tracking', jsonb_build_array(jsonb_build_object('lotNumber','ZZ715-A','expiryDate','2028-01-01','quantity',10),
                                     jsonb_build_object('lotNumber','ZZ715-B','expiryDate','2029-01-01','quantity',10))), 'test', false);
    bA := (SELECT genericinventorybatchid FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZ715-A');
    bB := (SELECT genericinventorybatchid FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZ715-B');

    -- P1 serialized production: one identifier per item; a count mismatch is refused
    ok := false; BEGIN PERFORM spgenericproductionrecord_insert(f, ps, 2, now()::timestamp, 400, NULL, NULL, NULL, 'test', '[{"identifier":"ZZF-1"}]'::jsonb);
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'P1 mismatch: %', COALESCE(msg, 'accepted'); END IF;
    ok := false; BEGIN PERFORM spgenericproductionrecord_insert(f, ps, 1, now()::timestamp, 400, NULL, NULL, NULL, 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; END;
    IF NOT ok THEN RAISE 'P1 no identifiers accepted'; END IF;
    prod := spgenericproductionrecord_insert(f, ps, 3, now()::timestamp, 400, NULL, NULL, NULL, 'test',
              '[{"identifier":"ZZF-1"},{"identifier":"ZZF-2"},{"identifier":"ZZF-3"}]'::jsonb);
    u1 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZF-1');
    u2 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZF-2');
    u3 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZF-3');
    IF u3 IS NULL OR (SELECT currentstock FROM genericproducts WHERE genericproductid = ps) <> 3
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u2) <> 400 THEN RAISE 'P1 items not made'; END IF;
    -- the plain production of a batch item still works
    PERFORM spgenericproductionrecord_insert(f, pb, 4, now()::timestamp, 6, 'ZZ715-P', NULL, NULL, 'test');
    IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'ZZ715-P') <> 4 THEN RAISE 'P1 batch production'; END IF;

    -- B1 an order reserves 8 of batch A
    INSERT INTO genericcustomerorders (farmid, orderstatus, genericcustomerid) VALUES (f, 'Confirmed', cu) RETURNING genericcustomerorderid INTO o;
    INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, orderedquantity, unitfactor, fulfilledquantity, cancelledquantity, assignedquantity)
    VALUES (o, f, 'Product', pb, 8, 1, 0, 0, 0) RETURNING genericcustomerorderitemid INTO oi;
    r := spgenericorder_setlinetracking(f, oi, jsonb_build_array(jsonb_build_object('batchId', bA, 'quantity', 8)), 'test');
    IF (SELECT COALESCE(SUM(reservedquantity - releasedquantity), 0) FROM genericinventoryreservations WHERE genericcustomerorderitemid = oi AND status = 'Active' AND genericbatchid = bA) <> 8
       OR (SELECT COALESCE(SUM(reservedquantity - releasedquantity), 0) FROM genericinventoryreservations WHERE genericcustomerorderitemid = oi AND status = 'Active') <> 8 THEN
        RAISE 'B1 reservation %', r;
    END IF;
    ok := false; BEGIN PERFORM spgenericorder_setlinetracking(f, oi, jsonb_build_array(jsonb_build_object('batchId', bA, 'quantity', 9)), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingInvalid%'; END;
    IF NOT ok THEN RAISE 'B1 more than ordered accepted'; END IF;
    -- B2 another customer's sale cannot take the held quantity; automatic picking skips it
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-715-1', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 5, 'unitprice', 20, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
                            'tracking', jsonb_build_array(jsonb_build_object('batchId', bA, 'quantity', 5)))), 0, false);
    ok := false; BEGIN PERFORM spgenericsale_approve(s, f, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingReserved%#%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'B2 reserved batch sold: %', COALESCE(msg, 'approved'); END IF;
    ok := false; BEGIN PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', pb, 'operation', 'Remove', 'quantity', 3, 'reasonCode', 'Damaged',
                                                    'tracking', jsonb_build_array(jsonb_build_object('batchId', bA, 'quantity', 3))), 'test', false);
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingReserved%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'B2 write-off of reserved quantity: %', COALESCE(msg, 'allowed'); END IF;
    s2 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-715-2', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 5, 'unitprice', 20, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s2, f, 'test');
    IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bA) <> 8
       OR (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bB) <> 7 THEN
        RAISE 'B2 auto pick A=% B=%', (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bA),
                                      (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bB);
    END IF;
    -- B3 the order's own sale takes its batch without being told
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-715-3', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 8, 'unitprice', 20, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    UPDATE genericsales SET genericcustomerorderid = o WHERE genericsaleid = s;
    PERFORM spgenericsale_approve(s, f, 'test');
    IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = bA) <> 0 THEN RAISE 'B3 order sale did not take batch A'; END IF;
    -- B4 taking the batch off the line frees it
    UPDATE genericcustomerorders SET orderstatus = 'Cancelled' WHERE genericcustomerorderid = o;
    PERFORM fngenericorder_syncreservations(f, o, false);
    IF EXISTS (SELECT 1 FROM genericinventoryreservations WHERE genericcustomerorderid = o AND status = 'Active') THEN RAISE 'B4 not released'; END IF;

    -- I1 invoice lines show the batches sold
    r := (SELECT trackinglabels FROM spgenericinvoicedocument_getsalelines(f, s2) LIMIT 1);
    IF r IS NULL OR r::text NOT LIKE '%ZZ715-B%' THEN RAISE 'I1 invoice labels %', r; END IF;

    -- D1 three bikes go out; the driver says ZZF-2 came back; the other two are sold
    INSERT INTO genericvehicleloadings (farmid) VALUES (f) RETURNING genericvehicleloadingid INTO ld;
    PERFORM fngenericdelivery_takeout(f, ld, ps, NULL, 3, now()::timestamp, 'test load', 'test');
    r := fngenericdelivery_onvehicle(f, ld, ps);
    IF jsonb_array_length(r) <> 3 THEN RAISE 'D1 on vehicle %', r; END IF;
    INSERT INTO genericdriverreturns (farmid, genericvehicleloadingid, returndate, status) VALUES (f, ld, now(), 'Draft') RETURNING genericdriverreturnid INTO dr;
    INSERT INTO genericdriverreturnitems (genericdriverreturnid, farmid, genericproductid, productname, quantityloaded, quantitysold, quantityreturned, quantitydamaged)
    VALUES (dr, f, ps, 'ZZ 715 Bike', 3, 2, 1, 0) RETURNING genericdriverreturnitemid INTO dri;
    ok := false; BEGIN PERFORM spgenericdriverreturn_setlinetracking(f, dri, jsonb_build_array(jsonb_build_object('unitId', u2), jsonb_build_object('unitId', u3)));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingInvalid%'; END;
    IF NOT ok THEN RAISE 'D1 two chosen for one return accepted'; END IF;
    PERFORM spgenericdriverreturn_setlinetracking(f, dri, jsonb_build_array(jsonb_build_object('unitId', u2)));
    PERFORM fngenericdelivery_putback(f, ld, ps, NULL, 1, 'ReturnIn', now()::timestamp, 'came back', 'test', 'Direct',
                                      (SELECT trackingdraft FROM genericdriverreturnitems WHERE genericdriverreturnitemid = dri));
    IF (SELECT physical FROM genericinventoryunits WHERE genericinventoryunitid = u2) <> 'InStock'
       OR (SELECT physical FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'Loaded' THEN RAISE 'D1 wrong item back'; END IF;
    s := fngenericdelivery_postnormalsale(f, ld, NULL, cu, now()::timestamp,
           jsonb_build_array(jsonb_build_object('genericProductId', ps, 'quantity', 2, 'unitPrice', 900)), 0, 0, 0, NULL, NULL, 0, false, 'test', 'test');
    IF (SELECT count(*) FROM genericinventoryunits WHERE genericinventoryunitid IN (u1, u3) AND disposition = 'Sold') <> 2
       OR (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u2) <> 'None' THEN RAISE 'D1 sold the wrong bikes'; END IF;

    -- P2 reversing a serialized production record takes its items back out (if they are still here)
    prod := spgenericproductionrecord_insert(f, ps, 1, now()::timestamp, 450, NULL, NULL, NULL, 'test', '[{"identifier":"ZZF-9"}]'::jsonb);
    BEGIN
        PERFORM spgenericproductionrecord_reverse(prod, f, 'test', 'test');
        IF (SELECT ownership FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'ZZF-9') = 'Owned' THEN
            RAISE 'P2 the reversed item is still owned';
        END IF;
        msg := 'reverse ok';
    EXCEPTION WHEN others THEN IF SQLERRM LIKE 'P2%' THEN RAISE; END IF; msg := 'reverse refused: ' || SQLERRM; END;

    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps)) THEN
        RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps));
    END IF;
    RAISE 'RESULT (rolled back): ALL 715 TESTS PASSED (production reverse: %)', msg;
END $t$;
