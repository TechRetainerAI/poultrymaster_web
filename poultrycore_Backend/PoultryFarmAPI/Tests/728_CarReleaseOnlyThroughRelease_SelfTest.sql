-- 728 self-test: run inside BEGIN ... ROLLBACK after the migration. Uses the self-test company.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d';
    r jsonb; v_car int; v_cs int; v_ok boolean;
BEGIN
    UPDATE genericcashaccounts SET currentbalance = currentbalance + 1000000 WHERE genericcashaccountid = 230;
    r := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ728 Supplier'), 'vehicles', jsonb_build_array(
            jsonb_build_object('vin', 'ZZ728REL0000000001', 'cost', 30000, 'stage', 'Available',
                               'model', jsonb_build_object('make', 'ZZ728', 'model', 'Rel', 'year', 2021)))), 'zz728');
    v_car := (r#>>'{vehicles,0,vehicleId}')::int;
    -- sold, part paid: release is refused while money is owed
    r := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ728 Buyer'), 'amountPaid', 10000, 'cashAccountId', 230,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v_car, 'price', 40000))), 'zz728', false);
    SELECT genericcarsaleid INTO v_cs FROM genericcarsales WHERE genericcarvehicleid = v_car AND status = 'Active';

    -- 1. the older sale update can no longer hand the car over
    v_ok := false;
    BEGIN
        PERFORM spgenericcar_sale_update(f, v_cs, jsonb_build_object('deliveredDate', '2026-12-21', 'receivedBy', 'ZZ'), 'zz728');
    EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE 'CarRelease:%';
    END;
    IF NOT v_ok THEN RAISE EXCEPTION '728 T1 FAILED: sale update handed the car over'; END IF;
    IF (SELECT delivereddate FROM genericcarsales WHERE genericcarsaleid = v_cs) IS NOT NULL THEN RAISE EXCEPTION '728 T1 FAILED: delivered date set'; END IF;

    -- 2. other details still save
    PERFORM spgenericcar_sale_update(f, v_cs, jsonb_build_object('receivedBy', 'ZZ Receiver'), 'zz728');
    IF (SELECT receivedby FROM genericcarsales WHERE genericcarsaleid = v_cs) IS DISTINCT FROM 'ZZ Receiver' THEN RAISE EXCEPTION '728 T2 FAILED: details not saved'; END IF;

    -- 3. release still enforces the balance; an override without the right is refused
    v_ok := false;
    BEGIN PERFORM spgenericcar_release(f, v_car, '{}'::jsonb, 'zz728', false);
    EXCEPTION WHEN raise_exception THEN v_ok := SQLERRM LIKE 'CarRelease:%owed%';
    END;
    IF NOT v_ok THEN RAISE EXCEPTION '728 T3 FAILED: released with money owed'; END IF;

    -- 4. released with an allowed override and a reason
    r := spgenericcar_release(f, v_car, jsonb_build_object('override', true, 'overrideReason', 'Bank letter received', 'receivedBy', 'ZZ'), 'zz728', true);
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = v_car) <> 'Delivered' THEN RAISE EXCEPTION '728 T4 FAILED: not delivered'; END IF;

    RAISE EXCEPTION 'ALL 728 TESTS PASSED: 4 of 4 (rolled back)';
END
$t$;
