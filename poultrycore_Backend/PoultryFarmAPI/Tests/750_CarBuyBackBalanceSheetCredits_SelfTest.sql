-- 750 self-test. Run inside BEGIN ... ROLLBACK after migration 750.
CREATE OR REPLACE FUNCTION pg_temp.z750buy(f text, k text, p_vins text[], p_cost numeric, p_acc int, p_extra jsonb DEFAULT '{}') RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ750 Supplier'), 'amountPaid', p_cost * array_length(p_vins, 1), 'paymentMethod', 'Cash', 'cashAccountId', p_acc, 'requestKey', k,
        'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', x, 'cost', p_cost, 'stage', 'Available', 'askingPrice', 30000,
            'model', jsonb_build_object('make', 'ZZ750', 'model', 'Tester', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM unnest(p_vins) x)) || p_extra, 'zz750') $$;
CREATE OR REPLACE FUNCTION pg_temp.z750un(f text) RETURNS numeric LANGUAGE sql AS $$ SELECT (spgenericreport_balancesheet(f)->>'unexplained')::numeric $$;
DO $t$
DECLARE f text; acc int; a jsonb; r jsonb; v int[]; k text := 'zz750-' || txid_current(); un numeric; msg text; act text; pid int; sid int; c record; cat int; sup int; pl numeric; un2 numeric; rt numeric; dt date;
BEGIN
    SELECT s.farmid INTO f FROM genericcarsettings s WHERE EXISTS (SELECT 1 FROM genericcashaccounts q WHERE q.farmid = s.farmid AND q.isactive) ORDER BY s.farmid DESC LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY currentbalance DESC LIMIT 1;
    UPDATE genericcarsettings SET allowpartialpayments = true, vinstrict = false WHERE farmid = f;
    UPDATE genericcompanytaxsettings SET taxenabled = false WHERE farmid = f;
    dt := fncompany_businessdate(f);
    un := pg_temp.z750un(f);
    SELECT COALESCE(sum(x.totalretailvalue), 0) INTO rt FROM spgenericreport_inventoryvalue_rs2(f) x;
    a := pg_temp.z750buy(f, k || 'a', ARRAY['ZZ750CAR000000001', 'ZZ750CAR000000002'], 20000, acc);
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;
    IF pg_temp.z750un(f) <> un THEN RAISE EXCEPTION 'FAIL 1: buying moved the balance sheet by %', pg_temp.z750un(f) - un; END IF;
    -- 1 asking price is the retail value, under a named category
    IF (SELECT sum(x.totalretailvalue) FROM spgenericreport_inventoryvalue_rs2(f) x) - rt <> 60000
       OR NOT EXISTS (SELECT 1 FROM spgenericreport_inventoryvalue_rs1(f) x WHERE x.categoryname = 'Vehicles') THEN RAISE EXCEPTION 'FAIL 1: retail value'; END IF;
    -- 2 duty on a car still in stock stays in stock: no expense in profit and loss
    SELECT categoryid INTO cat FROM genericinventorycostcategories WHERE farmid = f ORDER BY categoryid LIMIT 1;
    SELECT genericsupplierid INTO sup FROM genericsuppliers WHERE farmid = f AND suppliername = 'ZZ750 Supplier';
    SELECT sum(amount) INTO pl FROM fngenericpnl_entries(f, '1900-01-01', current_date) WHERE section <> 'revenue';
    IF cat IS NOT NULL THEN
        PERFORM spgenericinventorycost_post(f, jsonb_build_object('costDate', dt, 'categoryId', cat, 'supplierId', sup, 'amount', 6000, 'allocationMethod', 'EqualPerTarget',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v[2])))), 'zz750');
        IF (SELECT sum(amount) FROM fngenericpnl_entries(f, '1900-01-01', current_date) WHERE section <> 'revenue') IS DISTINCT FROM pl THEN RAISE EXCEPTION 'FAIL 2: duty was expensed before the sale'; END IF;
        IF pg_temp.z750un(f) <> un THEN RAISE EXCEPTION 'FAIL 2: duty moved the balance sheet by %', pg_temp.z750un(f) - un; END IF;
    END IF;
    -- 3 a sold car: no stage, reservation, availability change or write-off; and it cannot be bought again before it is handed over
    r := spgenericcar_sell(f, jsonb_build_object('requestKey', k || 's', 'buyer', jsonb_build_object('name', 'ZZ750 Buyer', 'buyerName', 'ZZ750 Buyer', 'phone', '0244000750', 'buyerPhone', '0244000750'), 'saleDate', dt, 'amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc,
         'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[1], 'price', 30000))), 'zz750', true);
    sid := (r->>'saleId')::int;
    IF pg_temp.z750un(f) <> un THEN RAISE EXCEPTION 'FAIL 3: the sale moved the balance sheet by %', pg_temp.z750un(f) - un; END IF;
    FOREACH act IN ARRAY ARRAY['stage', 'reserve', 'unavailable', 'writeoff', 'buy'] LOOP
        msg := NULL;
        BEGIN
            CASE act
                WHEN 'stage' THEN PERFORM spgenericcar_setstage(f, v[1], 'InPrep', '{}'::jsonb, 'zz750');
                WHEN 'reserve' THEN PERFORM spgenericcar_reserve(f, jsonb_build_object('vehicleId', v[1], 'customer', jsonb_build_object('name', 'ZZ750 B')), 'zz750');
                WHEN 'unavailable' THEN PERFORM spgenericcar_setavailability(f, v[1], '{"unavailable":true,"reason":"test"}'::jsonb, 'zz750');
                WHEN 'writeoff' THEN PERFORM spgenericcar_writeoff(f, v[1], '{"reasonCode":"Theft","reason":"test"}'::jsonb, 'zz750');
                ELSE PERFORM pg_temp.z750buy(f, k || 'x', ARRAY['ZZ750CAR000000001'], 25000, acc, '{"buyBack":true}');
            END CASE;
            msg := 'ALLOWED';
        EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; END;
        IF msg !~ '^Car' THEN RAISE EXCEPTION 'FAIL 3: % on a sold car: %', act, msg; END IF;
    END LOOP;
    -- 4 handed over: buying it again (even written "VIN/...") asks first, then works
    UPDATE genericcarsales SET delivereddate = dt, releasedat = now() WHERE genericsaleid = sid;
    UPDATE genericcarvehicles SET status = 'Delivered' WHERE genericcarvehicleid = v[1];
    BEGIN PERFORM pg_temp.z750buy(f, k || 'y', ARRAY['VIN/ZZ750CAR000000001'], 25000, acc); msg := 'ALLOWED';
    EXCEPTION WHEN OTHERS THEN GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT; END;
    IF msg NOT LIKE '%to ZZ750 Buyer on %buying it back%' THEN RAISE EXCEPTION 'FAIL 4: %', msg; END IF;
    a := pg_temp.z750buy(f, k || 'z', ARRAY['VIN/ZZ750CAR000000001'], 25000, acc, '{"buyBack":true}');
    pid := (a->>'purchaseId')::int;
    r := fngenericcar_vehiclejson(f, v[1], true);
    IF (a#>>'{vehicles,0,vehicleId}')::int <> v[1] OR r->>'status' <> 'Available' OR (r->>'daysInStock')::int <> 0 THEN RAISE EXCEPTION 'FAIL 4: % %', a, r->>'daysInStock'; END IF;
    -- 5 that purchase reversed: sold to its buyer again, and the balance sheet agrees (the supplier holds the money)
    PERFORM spgenericpurchase_reverse(f, pid, 'EnteredInError', 'test', '{}'::jsonb, (fngenericpurchase_reversalstate(f, pid))->>'fingerprint', k || 'r', 'zz750');
    SELECT g.status, g.genericpurchaseid, u.disposition INTO c FROM genericcarvehicles g JOIN genericinventoryunits u USING (genericinventoryunitid) WHERE g.genericcarvehicleid = v[1];
    IF c.status <> 'Delivered' OR c.disposition <> 'Sold' OR c.genericpurchaseid = pid OR NOT fngenericcar_issold(f, v[1]) THEN RAISE EXCEPTION 'FAIL 5: %', c; END IF;
    un2 := pg_temp.z750un(f);
    IF un2 <> un THEN RAISE EXCEPTION 'FAIL 5: reversal moved the balance sheet by %', un2 - un; END IF;
    -- 6 the buyer returns it as a credit: owed to the buyer, so the balance sheet still agrees
    PERFORM spgenericcar_customerreturn(f, v[1], jsonb_build_object('reason', 'changed mind', 'handling', 'Credit', 'condition', 'Good', 'date', dt, 'afterRelease', true), 'zz750');
    IF pg_temp.z750un(f) <> un THEN RAISE EXCEPTION 'FAIL 6: the return moved the balance sheet by %', pg_temp.z750un(f) - un; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = v[1]) <> 'Available' THEN RAISE EXCEPTION 'FAIL 6: not back in stock'; END IF;
    RAISE NOTICE '750 self-test: ALL 6 PASSED (farm %, duty tested %)', f, cat IS NOT NULL;
END $t$;
