-- 730 self-test: "Buyer returns the car" end to end on fresh cars. Run inside BEGIN ... ROLLBACK.
--  1 a sold car returned with no condition goes back on sale (unit owned, available; car sale no longer active)
--  2 the buyer's payment becomes their credit; the car's cost comes back at the same amount
--  3 a released car needs afterRelease = true
--  4 'Damaged' brings the car back into stock at its cost but off sale (not written off)
--  6 an unknown condition is refused
--  5 reconcile shows no issues
DO $t$
DECLARE f text; acc int; a jsonb; s jsonb; r jsonb; v1 int; v2 int; st text; uo text; ua text; ud text; c1 numeric; k text := 'zz730-' || txid_current();
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive) ORDER BY s2.farmid LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY genericcashaccountid LIMIT 1;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ730 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', jsonb_build_array(
             jsonb_build_object('vin', 'ZZ730RET000000001', 'cost', 20000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ730', 'model', 'Returner', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase'),
             jsonb_build_object('vin', 'ZZ730RET000000002', 'cost', 21000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ730', 'model', 'Returner', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase'))), 'zz730');
    v1 := (a->'vehicles'->0->>'vehicleId')::int; v2 := (a->'vehicles'->1->>'vehicleId')::int;
    s := spgenericcar_sell(f, jsonb_build_object('vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v1, 'price', 30000)), 'buyer', jsonb_build_object('name', 'ZZ730 Buyer'),
           'amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'requestKey', k || 's1'), 'zz730', true);

    r := spgenericcar_customerreturn(f, v1, jsonb_build_object('reason', 'Changed mind'), 'zz730');
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v1;
    SELECT u.ownership, u.availability, u.disposition INTO uo, ua, ud FROM genericinventoryunits u JOIN genericcarvehicles v ON v.genericinventoryunitid = u.genericinventoryunitid WHERE v.genericcarvehicleid = v1;
    IF st <> 'Available' OR uo <> 'Owned' OR ua <> 'Available' OR ud <> 'None' THEN RAISE EXCEPTION 'FAIL 1: car %, unit % % %', st, uo, ua, ud; END IF;
    IF EXISTS (SELECT 1 FROM genericcarsales WHERE genericcarvehicleid = v1 AND status = 'Active') THEN RAISE EXCEPTION 'FAIL 1: car sale still active'; END IF;
    SELECT sum(remainingquantity * unitcost) INTO c1 FROM genericcostlayers WHERE genericunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v1);
    IF (r->>'creditAmount')::numeric <> 30000 OR COALESCE(c1, 0) <> 20000 THEN RAISE EXCEPTION 'FAIL 2: credit %, cost back %', r->>'creditAmount', c1; END IF;

    s := spgenericcar_sell(f, jsonb_build_object('vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v2, 'price', 30000)), 'buyer', jsonb_build_object('name', 'ZZ730 Buyer'),
           'amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'requestKey', k || 's2'), 'zz730', true);
    PERFORM spgenericcar_release(f, v2, '{}'::jsonb, 'zz730', true);
    BEGIN
        PERFORM spgenericcar_customerreturn(f, v2, jsonb_build_object('reason', 'Engine fault'), 'zz730');
        RAISE EXCEPTION 'FAIL 3: a released car came back without afterRelease';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CarReturn:%released%' THEN RAISE; END IF;
    END;
    r := spgenericcar_customerreturn(f, v2, jsonb_build_object('reason', 'Engine fault', 'condition', 'Damaged', 'afterRelease', true), 'zz730');
    SELECT u.availability INTO ua FROM genericinventoryunits u JOIN genericcarvehicles v ON v.genericinventoryunitid = u.genericinventoryunitid WHERE v.genericcarvehicleid = v2;
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v2;
    SELECT u.ownership INTO uo FROM genericinventoryunits u JOIN genericcarvehicles v ON v.genericinventoryunitid = u.genericinventoryunitid WHERE v.genericcarvehicleid = v2;
    SELECT sum(remainingquantity * unitcost) INTO c1 FROM genericcostlayers WHERE genericunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v2);
    IF ua <> 'Unavailable' OR st = 'WrittenOff' OR uo <> 'Owned' OR COALESCE(c1, 0) <> 21000 THEN
        RAISE EXCEPTION 'FAIL 4: damaged return: unit % %, car %, cost %', uo, ua, st, c1; END IF;
    BEGIN
        PERFORM spgenericcar_customerreturn(f, v2, jsonb_build_object('reason', 'x', 'condition', 'Smashed'), 'zz730');
        RAISE EXCEPTION 'FAIL 6: unknown condition accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CarReturn:%' THEN RAISE; END IF;
    END;

    IF jsonb_array_length(spgenericcar_reconcile(f)->'issues') > 0 THEN RAISE EXCEPTION 'FAIL 5: %', spgenericcar_reconcile(f); END IF;
    RAISE EXCEPTION 'RESULT (rolled back): 6/6 passed (damaged return: unit %, car %)', ua, st;
END
$t$;
