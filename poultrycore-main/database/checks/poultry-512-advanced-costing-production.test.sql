-- 512: Advanced Flock Costing -- batch production cost, pooled egg attribution, batch profit.
-- Self-contained: BEGIN ... ROLLBACK, on a SYNTHETIC company id so no real
-- sale or record flows through the test's egg pool.
BEGIN;
DO $$
DECLARE
    v_farm  text := 'afc512-' || gen_random_uuid()::text;
    v_user  text := 'afc512';
    v_ba    integer;
    v_bb    integer;
    v_fa    integer;
    v_fb    integer;
    v_j     jsonb;
    v_a     jsonb;
    v_b     jsonb;
    v_x     numeric;
    v_y     numeric;
    v_n     bigint;
    v_biz0  text;
    v_biz1  text;
BEGIN
    PERFORM sppoultryadvcost_establishmentpolicysave(v_farm,
        ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities', 'Overhead'], '512check');

    -- ---- Batch A: the spec's worked example
    INSERT INTO mainflockbatch (userid, farmid, batchcode, batchname, breed, numberofbirds, startdate, createddate, costperchick, totalcost, amountpaid, ishistorical)
    VALUES (v_user, v_farm, 'A', 'Batch A', 'Test', 1000, DATE '2024-01-01', now(), 240, 240000, 240000, true) RETURNING batchid INTO v_ba;
    INSERT INTO flock (userid, name, startdate, breed, quantity, active, farmid, datecreated, createdat, batchid, isdeleted, hasarrived, flocktype)
    VALUES (v_user, 'A1', DATE '2024-01-01', 'Test', 1000, true, v_farm, now(), now(), v_ba, false, true, 'Layer') RETURNING flockid INTO v_fa;
    INSERT INTO productionrecords (userid, farmid, createdby, ageinweeks, date, noofbirds, mortality, noofbirdsleft, feedkg, production9am, production12pm,
                                   production4pm, totalproduction, createdat, ageindays, sourcetype, mortalitydisposition, brokeneggdisposition, flockid,
                                   totalfeedcost, totalmedicationcost)
    VALUES (v_user, v_farm, '512check', 5, DATE '2024-02-01', 1000, 0, 1000, 0, 0, 0, 0, 0, now(), 31, 'ManualSingleFlock', 'Keep', 'Keep', v_fa, 100000, 15000),
           -- June: 60,000 saleable eggs; feed 40,000 and medication 2,000 eaten while laying
           (v_user, v_farm, '512check', 22, DATE '2024-06-01', 1000, 0, 1000, 0, 30000, 0, 0, 30000, now(), 152, 'ManualSingleFlock', 'Keep', 'Keep', v_fa, 40000, 2000),
           (v_user, v_farm, '512check', 22, DATE '2024-06-02', 1000, 0, 1000, 0, 30000, 0, 0, 30000, now(), 153, 'ManualSingleFlock', 'Keep', 'Keep', v_fa, 0, 0);
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Labour', 25000, DATE '2024-01-01', DATE '2024-05-31', 'Rearing labour', NULL, false, '512check');
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Overhead', 10000, DATE '2024-01-01', DATE '2024-05-31', 'Brooder power', NULL, false, '512check');
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Labour', 6000, DATE '2024-06-01', DATE '2024-06-30', 'June labour', NULL, false, '512check');
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_fa, NULL, 'Overhead', 3000, DATE '2024-06-01', DATE '2024-06-30', 'June overhead', NULL, false, '512check');
    PERFORM sppoultryadvcost_layingstartsave(v_farm, v_fa, DATE '2024-06-01', false, NULL, '512check');
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_fa, jsonb_build_object('productiveLifeMonths', 18, 'residualMethod', 'Stated', 'residualValue', 60000), '512check');

    -- ---- Batch B: a second laying batch, eggs in July only
    INSERT INTO mainflockbatch (userid, farmid, batchcode, batchname, breed, numberofbirds, startdate, createddate, costperchick, totalcost, amountpaid, ishistorical)
    VALUES (v_user, v_farm, 'B', 'Batch B', 'Test', 100, DATE '2024-01-01', now(), 0, 0, 0, true) RETURNING batchid INTO v_bb;
    INSERT INTO flock (userid, name, startdate, breed, quantity, active, farmid, datecreated, createdat, batchid, isdeleted, hasarrived, flocktype)
    VALUES (v_user, 'B1', DATE '2024-01-01', 'Test', 100, true, v_farm, now(), now(), v_bb, false, true, 'Layer') RETURNING flockid INTO v_fb;
    INSERT INTO productionrecords (userid, farmid, createdby, ageinweeks, date, noofbirds, mortality, noofbirdsleft, feedkg, production9am, production12pm,
                                   production4pm, totalproduction, createdat, ageindays, sourcetype, mortalitydisposition, brokeneggdisposition, flockid)
    VALUES (v_user, v_farm, '512check', 26, DATE '2024-07-01', 100, 0, 100, 0, 1000, 0, 0, 1000, now(), 182, 'ManualSingleFlock', 'Keep', 'Keep', v_fb);

    -- 1. Test 10: 40,000 + 2,000 + 6,000 + 3,000 + 18,333.33 = 69,333.33 for 60,000 saleable eggs
    v_j := sppoultryadvcost_batchprofitjson(v_farm, DATE '2024-06-01', DATE '2024-06-30');
    SELECT b INTO v_a FROM jsonb_array_elements(v_j -> 'batches') b WHERE (b ->> 'batchId')::int = v_ba;
    IF abs((v_a ->> 'productionCost')::numeric - 69333.33) > 0.01 THEN RAISE EXCEPTION 'FAIL 512.1: production cost %', v_a ->> 'productionCost'; END IF;
    IF (v_a ->> 'saleableEggs')::numeric <> 60000 THEN RAISE EXCEPTION 'FAIL 512.1: saleable %', v_a ->> 'saleableEggs'; END IF;
    IF (v_a ->> 'costPerCrate')::numeric <> ROUND(69333.33 / 60000 * (v_j ->> 'eggsPerCrate')::numeric, 2) THEN
        RAISE EXCEPTION 'FAIL 512.1: cost per crate % (eggs per crate %)', v_a ->> 'costPerCrate', v_j ->> 'eggsPerCrate';
    END IF;
    RAISE NOTICE 'ok 512.1 Batch A June: 69,333.33 for 60,000 eggs = % a crate of % (Test 10)', v_a ->> 'costPerCrate', v_j ->> 'eggsPerCrate';

    -- 2. production cost needs no sales: no egg sold yet = profit not yet available
    IF v_a ->> 'profitStatus' <> 'NotYetAvailable' OR v_a ->> 'productionCostStatus' <> 'Available' THEN
        RAISE EXCEPTION 'FAIL 512.2: status % / %', v_a ->> 'productionCostStatus', v_a ->> 'profitStatus';
    END IF;
    RAISE NOTICE 'ok 512.2 production cost available, realised profit "not yet available" (Part J.4)';

    -- ---- July sales from the pooled store
    INSERT INTO sale (userid, farmid, saledate, product, quantity, unitprice, totalamount, status, paid, amountpaid)
    VALUES (v_user, v_farm, DATE '2024-07-02', 'Fresh Eggs', 60500, 1, 60500, 'Posted', true, 60500);
    INSERT INTO sale (userid, farmid, saledate, product, quantity, unitprice, totalamount, flockid, status, paid, amountpaid)
    VALUES (v_user, v_farm, DATE '2024-07-03', 'Fresh Eggs', 300, 1.5, 450, v_fb, 'Posted', true, 450);
    INSERT INTO sale (userid, farmid, saledate, product, quantity, unitprice, totalamount, status, paid, amountpaid)
    VALUES (v_user, v_farm, DATE '2024-07-04', 'Fresh Eggs', 1000, 1, 1000, 'Posted', true, 1000);

    SELECT string_agg(t || '=' || n, ',' ORDER BY t) INTO v_biz0 FROM (
        SELECT 'expense' t, count(*) n FROM expense UNION ALL SELECT 'cash', count(*) FROM poultrycashtransactions
        UNION ALL SELECT 'stock', count(*) FROM poultrystocktransactions UNION ALL SELECT 'records', count(*) FROM productionrecords
        UNION ALL SELECT 'sales', count(*) FROM sale UNION ALL SELECT 'salelines', count(*) FROM saleline) x;

    -- 3. Test 11: July's untagged sale takes June's eggs first (all from A), not July's production mix (all B)
    v_j := sppoultryadvcost_batchprofitjson(v_farm, DATE '2024-07-01', DATE '2024-07-31');
    SELECT b INTO v_a FROM jsonb_array_elements(v_j -> 'batches') b WHERE (b ->> 'batchId')::int = v_ba;
    SELECT b INTO v_b FROM jsonb_array_elements(v_j -> 'batches') b WHERE (b ->> 'batchId')::int = v_bb;
    IF (v_a ->> 'eggsSoldEstimated')::numeric <> 60000 OR (v_b ->> 'eggsSoldEstimated')::numeric <> 700 THEN
        RAISE EXCEPTION 'FAIL 512.3: A % / B % estimated eggs', v_a ->> 'eggsSoldEstimated', v_b ->> 'eggsSoldEstimated';
    END IF;
    RAISE NOTICE 'ok 512.3 pooled sales: 60,000 of June''s A eggs sold first, then B (Test 11)';

    -- 4. a sale tagged to a flock is that batch's, actually
    IF (v_b ->> 'eggsSoldActual')::numeric <> 300 OR (v_b ->> 'eggRevenueActual')::numeric <> 450 THEN
        RAISE EXCEPTION 'FAIL 512.4: B actual % / %', v_b ->> 'eggsSoldActual', v_b ->> 'eggRevenueActual';
    END IF;
    RAISE NOTICE 'ok 512.4 the sale tagged to flock B1 is attributed to batch B as actual';

    -- 5. more sold than was laid: unattributed, never invented
    IF ((v_j -> 'unattributedEggSales') ->> 'eggs')::numeric <> 800 THEN
        RAISE EXCEPTION 'FAIL 512.5: unattributed %', v_j -> 'unattributedEggSales';
    END IF;
    RAISE NOTICE 'ok 512.5 800 eggs sold beyond recorded production stay unattributed';

    -- 6. no duplicate revenue: attributed + unattributed = the sales themselves
    SELECT COALESCE(SUM(totalamount), 0) INTO v_x FROM sale WHERE farmid = v_farm AND saledate BETWEEN DATE '2024-07-01' AND DATE '2024-07-31';
    SELECT COALESCE(SUM((b ->> 'eggRevenueActual')::numeric + (b ->> 'eggRevenueEstimated')::numeric), 0) + ((v_j -> 'unattributedEggSales') ->> 'revenue')::numeric
    INTO v_y FROM jsonb_array_elements(v_j -> 'batches') b;
    IF v_x <> v_y THEN RAISE EXCEPTION 'FAIL 512.6: sales % <> attributed + unattributed %', v_x, v_y; END IF;
    RAISE NOTICE 'ok 512.6 attributed + unattributed egg revenue = recorded sales (%) -- no duplicate revenue', v_x;

    -- 7. cost of eggs sold uses the cost of the month they were LAID (June: 69,333.33 for 60,000)
    IF abs((v_a ->> 'costOfEggsSold')::numeric - 69333.33) > 0.05 THEN RAISE EXCEPTION 'FAIL 512.7: A cost of eggs sold %', v_a ->> 'costOfEggsSold'; END IF;
    IF v_a ->> 'profitStatus' <> 'Estimated' THEN RAISE EXCEPTION 'FAIL 512.7: A profit status %', v_a ->> 'profitStatus'; END IF;
    RAISE NOTICE 'ok 512.7 A''s July cost of eggs sold = June''s production cost; profit labelled Estimated (pooled)';

    -- 8. egg inventory: nothing left after the sales
    SELECT COALESCE(SUM(eggs), 0) INTO v_x FROM fnpoultryadvcost_egginventory(v_farm, DATE '2024-07-31');
    IF v_x <> 0 THEN RAISE EXCEPTION 'FAIL 512.8: % eggs still in stock', v_x; END IF;
    SELECT COALESCE(SUM(eggs), 0) INTO v_x FROM fnpoultryadvcost_egginventory(v_farm, DATE '2024-06-30');
    IF v_x <> 60000 THEN RAISE EXCEPTION 'FAIL 512.8: June closing stock %', v_x; END IF;
    RAISE NOTICE 'ok 512.8 closing egg stock by batch: 60,000 at end of June, 0 at end of July';

    -- 9. reads wrote nothing; the same answer twice (Test 16)
    v_a := sppoultryadvcost_batchprofitjson(v_farm, DATE '2024-07-01', DATE '2024-07-31');
    IF v_a IS DISTINCT FROM v_j THEN RAISE EXCEPTION 'FAIL 512.9: two runs differ'; END IF;
    SELECT string_agg(t || '=' || n, ',' ORDER BY t) INTO v_biz1 FROM (
        SELECT 'expense' t, count(*) n FROM expense UNION ALL SELECT 'cash', count(*) FROM poultrycashtransactions
        UNION ALL SELECT 'stock', count(*) FROM poultrystocktransactions UNION ALL SELECT 'records', count(*) FROM productionrecords
        UNION ALL SELECT 'sales', count(*) FROM sale UNION ALL SELECT 'salelines', count(*) FROM saleline) x;
    IF v_biz0 IS DISTINCT FROM v_biz1 THEN RAISE EXCEPTION 'FAIL 512.9: business rows moved'; END IF;
    RAISE NOTICE 'ok 512.9 deterministic, and no business row written';

    RAISE NOTICE 'poultry 512: all checks passed';
END
$$;
ROLLBACK;
