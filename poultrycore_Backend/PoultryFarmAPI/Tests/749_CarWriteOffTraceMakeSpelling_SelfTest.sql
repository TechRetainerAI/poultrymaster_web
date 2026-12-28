-- 749 self-test. Run inside BEGIN ... ROLLBACK after migration 749.
DO $t$
DECLARE f text; a jsonb; r jsonb; v int[]; k text := 'zz749-' || txid_current(); e record; c int; msg text;
BEGIN
    SELECT farmid INTO f FROM genericcarsettings WHERE EXISTS (SELECT 1 FROM genericcashaccounts q WHERE q.farmid = genericcarsettings.farmid AND q.isactive) ORDER BY farmid DESC LIMIT 1;
    UPDATE genericcarsettings SET vinstrict = false WHERE farmid = f;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ749 Supplier'), 'amountPaid', 0, 'requestKey', k,
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ749CAR0000000' || lpad(n::text, 2, '0'), 'cost', 20000, 'stage', 'Available',
                 'model', jsonb_build_object('make', CASE n WHEN 1 THEN 'Zzkia' WHEN 2 THEN 'ZZKIA ' ELSE ' zzkia' END, 'model', 'Rio', 'year', 2017 + n, 'trim', ' LX'), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM generate_series(1, 3) n)), 'zz749');
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;
    -- 1 one spelling, no stray spaces
    SELECT count(DISTINCT make) INTO c FROM genericcarvehicles WHERE genericcarvehicleid = ANY(v);
    IF c <> 1 OR EXISTS (SELECT 1 FROM genericcarvehicles WHERE genericcarvehicleid = ANY(v) AND (make <> btrim(make) OR trimlevel <> 'LX')) THEN
        RAISE EXCEPTION 'FAIL 1: % spellings', c; END IF;
    -- 2 the write-off expense names the car, the VIN and the reason; the amount is the car's cost
    r := spgenericcar_writeoff(f, v[1], '{"reasonCode":"Theft","reason":"Police report 12"}'::jsonb, 'zz749');
    SELECT * INTO e FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = (r->>'adjustmentId')::int AND NOT isdeleted;
    IF e.description IS NULL OR e.description NOT LIKE '%car CAR-% Rio LX, VIN ZZ749CAR000000001, Theft%Police report 12 (%adjustment%) -- %' OR e.amount <> 20000 THEN
        RAISE EXCEPTION 'FAIL 2: % / %', e.description, e.amount; END IF;
    -- 3 a car that cannot be sold cannot be reserved either
    PERFORM spgenericcar_setavailability(f, v[2], '{"unavailable":true,"reason":"Waiting for parts"}'::jsonb, 'zz749');
    BEGIN
        PERFORM spgenericcar_reserve(f, jsonb_build_object('vehicleId', v[2], 'customer', jsonb_build_object('name', 'ZZ749')), 'zz749');
        RAISE EXCEPTION 'FAIL 3: an unavailable car was reserved';
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; IF msg NOT LIKE '%unavailable (Waiting for parts)%' THEN RAISE; END IF; END;
    RAISE NOTICE '749 self-test: ALL 3 PASSED (farm %) | %', f, e.description;
END $t$;
