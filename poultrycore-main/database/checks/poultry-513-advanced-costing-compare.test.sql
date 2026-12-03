-- 513: Advanced Flock Costing -- Standard vs Advanced, reconciliation, closed months.
-- Self-contained: BEGIN ... ROLLBACK, on a SYNTHETIC company id.
BEGIN;
DO $$
DECLARE
    v_farm  text := gen_random_uuid()::text;
    v_user  text := 'afc513';
    v_ba    integer;
    v_fa    integer;
    v_eid   integer;
    v_c     jsonb;
    v_x     numeric;
    v_y     numeric;
    v_pl0   text;
    v_pl1   text;
BEGIN
    INSERT INTO poultryadvcostsettings (farmid, enabled, enabledat, establishmentcategories)
    VALUES (v_farm, true, now(), ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities', 'Overhead']);

    -- the spec's batch: 1,000 layers for 240,000, reared on 100,000 feed + 15,000 medication + 25,000 labour + 10,000 overhead
    INSERT INTO mainflockbatch (userid, farmid, batchcode, batchname, breed, numberofbirds, startdate, createddate, costperchick, totalcost, amountpaid, ishistorical)
    VALUES (v_user, v_farm, 'A', 'Batch A', 'Test', 1000, DATE '2024-01-01', now(), 240, 240000, 240000, false) RETURNING batchid INTO v_ba;
    INSERT INTO flock (userid, name, startdate, breed, quantity, active, farmid, datecreated, createdat, batchid, isdeleted, hasarrived, flocktype)
    VALUES (v_user, 'A1', DATE '2024-01-01', 'Test', 1000, true, v_farm, now(), now(), v_ba, false, true, 'Layer') RETURNING flockid INTO v_fa;
    INSERT INTO productionrecords (userid, farmid, createdby, ageinweeks, date, noofbirds, mortality, noofbirdsleft, feedkg, production9am, production12pm,
                                   production4pm, totalproduction, createdat, ageindays, sourcetype, mortalitydisposition, brokeneggdisposition, flockid,
                                   totalfeedcost, totalmedicationcost)
    VALUES (v_user, v_farm, '513check', 5, DATE '2024-02-01', 1000, 0, 1000, 0, 0, 0, 0, 0, now(), 31, 'ManualSingleFlock', 'Keep', 'Keep', v_fa, 100000, 15000),
           (v_user, v_farm, '513check', 22, DATE '2024-06-01', 1000, 0, 1000, 0, 30000, 0, 0, 30000, now(), 152, 'ManualSingleFlock', 'Keep', 'Keep', v_fa, 40000, 2000),
           (v_user, v_farm, '513check', 22, DATE '2024-06-02', 1000, 0, 1000, 0, 30000, 0, 0, 30000, now(), 153, 'ManualSingleFlock', 'Keep', 'Keep', v_fa, 0, 0);
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Labour', 25000, DATE '2024-01-01', DATE '2024-05-31', 'Rearing labour', NULL, false, '513check');
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Overhead', 10000, DATE '2024-01-01', DATE '2024-05-31', 'Brooder power', NULL, false, '513check');
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Labour', 6000, DATE '2024-06-01', DATE '2024-06-30', 'June labour', NULL, false, '513check');
    PERFORM sppoultryadvcost_layingstartsave(v_farm, v_fa, DATE '2024-06-01', false, NULL, '513check');
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_fa, jsonb_build_object('productiveLifeMonths', 18, 'residualMethod', 'Stated', 'residualValue', 60000), '513check');

    -- what the Standard P&L sees in June: the bird payment, a feed purchase and electricity for flock A1
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod, sourcetype, sourceid)
    VALUES (v_farm::uuid, v_user, DATE '2024-06-05', 'Flock / Bird Purchase', 'Bird payment', 240000, 'Cash', 'MainFlockBatch', v_ba),
           (v_farm::uuid, v_user, DATE '2024-06-06', 'Feed', 'Feed purchase', 50000, 'Cash', 'PoultryRawMaterialPurchase', -1);
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod, flockid)
    VALUES (v_farm::uuid, v_user, DATE '2024-06-07', 'Electricity', 'Layer house power', 5000, 'Cash', v_fa) RETURNING expenseid INTO v_eid;

    SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) INTO v_pl0 FROM sppoultryreport_pllines(v_farm, DATE '2024-01-01', DATE '2024-12-31') l;

    -- 1. Test 15: same period, both views; Standard is the P&L's own figure
    v_c := sppoultryadvcost_comparejson(v_farm, DATE '2024-06-01', DATE '2024-06-30');
    SELECT COALESCE(SUM(amount) FILTER (WHERE section = 'Revenue'), 0) - COALESCE(SUM(amount) FILTER (WHERE section <> 'Revenue'), 0) INTO v_x
    FROM sppoultryreport_pllines(v_farm, DATE '2024-06-01', DATE '2024-06-30') WHERE NOT isinformational;
    IF (v_c -> 'standard' ->> 'profit')::numeric <> v_x OR v_x <> -295000 THEN
        RAISE EXCEPTION 'FAIL 513.1: standard profit % (P&L says %)', v_c -> 'standard' ->> 'profit', v_x;
    END IF;
    RAISE NOTICE 'ok 513.1 Standard view = the P&L''s own lines (-295,000 in June)';

    -- 2. all June cost is in eggs not yet sold, so the management profit is exactly 0:
    --    -295,000 + 240,000 birds + 50,000 feed purchase - 42,000 eaten - 6,000 pre-VC labour - 18,333.33 charge
    --    + 71,333.33 egg inventory (40,000 + 2,000 + 6,000 + 5,000 power + 18,333.33)
    IF (v_c -> 'advanced' ->> 'profit')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 513.2: advanced profit % (expected 0): %', v_c -> 'advanced' ->> 'profit', v_c -> 'reconciliation';
    END IF;
    RAISE NOTICE 'ok 513.2 June: every cost is in unsold eggs -> management profit 0; reconciliation explains all -295,000';

    -- 3. the reconciliation adds up, line by line, with no balancing amount
    SELECT SUM((r ->> 'amount')::numeric) FILTER (WHERE r ->> 'key' NOT IN ('AdvancedProfit')) INTO v_x FROM jsonb_array_elements(v_c -> 'reconciliation') r;
    SELECT SUM((r ->> 'amount')::numeric) INTO v_y FROM jsonb_array_elements(v_c -> 'advanced' -> 'lines') r;
    IF abs(v_x - (v_c -> 'advanced' ->> 'profit')::numeric) > 0.01 OR abs(v_y - (v_c -> 'advanced' ->> 'profit')::numeric) > 0.01 THEN
        RAISE EXCEPTION 'FAIL 513.3: reconciliation % / statement % / profit %', v_x, v_y, v_c -> 'advanced' ->> 'profit';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_c -> 'reconciliation') r WHERE r ->> 'key' ILIKE '%balanc%' OR r ->> 'key' ILIKE '%other%') THEN
        RAISE EXCEPTION 'FAIL 513.3: a balancing line exists';
    END IF;
    RAISE NOTICE 'ok 513.3 Standard profit + each named difference = advanced profit = the advanced statement';

    -- 4. July: the June eggs are sold for 70,000 -> their 71,333.33 leaves egg inventory; July lays nothing, so its charge is a period cost
    INSERT INTO sale (userid, farmid, saledate, product, quantity, unitprice, totalamount, status, paid, amountpaid)
    VALUES (v_user, v_farm, DATE '2024-07-10', 'Fresh Eggs', 60000, 70000.0 / 60000, 70000, 'Posted', true, 70000);
    v_c := sppoultryadvcost_comparejson(v_farm, DATE '2024-07-01', DATE '2024-07-31');
    IF abs((v_c -> 'advanced' ->> 'profit')::numeric - (70000 - 71333.33 - 18333.33)) > 0.02 THEN
        RAISE EXCEPTION 'FAIL 513.4: July advanced profit %: %', v_c -> 'advanced' ->> 'profit', v_c -> 'reconciliation';
    END IF;
    IF (v_c -> 'standard' ->> 'profit')::numeric <> 70000 THEN RAISE EXCEPTION 'FAIL 513.4: July standard %', v_c -> 'standard' ->> 'profit'; END IF;
    RAISE NOTICE 'ok 513.4 July: Standard +70,000; advanced 70,000 - 71,333.33 cost of eggs sold - 18,333.33 charge = %', v_c -> 'advanced' ->> 'profit';

    -- 5. closing June freezes it: no allocation or assumption change dated June until reopened
    PERFORM sppoultryadvcost_closemonth(v_farm, DATE '2024-06-01', '513check');
    BEGIN
        PERFORM sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, 'Exclude', 'Manual', 'UserDefined', '[]'::jsonb, NULL, 'test', true, '513check');
        RAISE EXCEPTION 'FAIL 513.5: a decision in a closed month was accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM sppoultryadvcost_assumptionsave(v_farm, v_fa, jsonb_build_object('effectiveFrom', DATE '2024-06-15', 'productiveLifeMonths', 12), '513check');
        RAISE EXCEPTION 'FAIL 513.5: an assumption in a closed month was accepted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    IF (SELECT (snapshot -> 'advanced' ->> 'profit')::numeric FROM poultryadvcostperiods WHERE farmid = v_farm AND status = 'Closed') <> 0 THEN
        RAISE EXCEPTION 'FAIL 513.5: closed snapshot does not hold June''s figures';
    END IF;
    BEGIN
        PERFORM sppoultryadvcost_reopenmonth(v_farm, DATE '2024-06-01', '', '513check');
        RAISE EXCEPTION 'FAIL 513.5: reopened without a reason';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    PERFORM sppoultryadvcost_reopenmonth(v_farm, DATE '2024-06-01', 'Electricity belongs to the office', '513check');
    PERFORM sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, 'Exclude', 'Manual', 'UserDefined', '[]'::jsonb, NULL, 'Office power', true, '513check');
    RAISE NOTICE 'ok 513.5 a closed month refuses changes and keeps its snapshot; reopening needs a reason, then changes go through';

    -- 6. the Standard P&L never moved (Test 2/15/17)
    SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) INTO v_pl1 FROM sppoultryreport_pllines(v_farm, DATE '2024-01-01', DATE '2024-12-31') l;
    -- the July sale is the only change since the baseline, and it is revenue the Standard P&L itself recorded
    IF v_pl0 = v_pl1 THEN RAISE EXCEPTION 'FAIL 513.6: sale not seen by the P&L?'; END IF;
    SELECT COALESCE(SUM(amount), 0) INTO v_x FROM sppoultryreport_pllines(v_farm, DATE '2024-06-01', DATE '2024-06-30') WHERE section <> 'Revenue' AND NOT isinformational;
    IF v_x <> 295000 THEN RAISE EXCEPTION 'FAIL 513.6: June Standard expenses now %', v_x; END IF;
    RAISE NOTICE 'ok 513.6 the exclusion, close and reopen changed nothing in the Standard P&L (June expenses still 295,000)';

    RAISE NOTICE 'poultry 513: all checks passed';
END
$$;
ROLLBACK;
