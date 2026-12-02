-- 511: Advanced Flock Costing -- establishment cost and productive-life schedule.
-- Self-contained: BEGIN ... ROLLBACK. Builds its own batches / flocks / records
-- inside the transaction, so the figures are the spec's own worked examples.
BEGIN;
DO $$
DECLARE
    v_farm  text;
    v_user  text;
    v_b1    integer;
    v_b2    integer;
    v_f1    integer;
    v_f2a   integer;
    v_f2b   integer;
    v_x     numeric;
    v_y     numeric;
    v_z     numeric;
    v_n     bigint;
    v_biz0  text;
    v_biz1  text;
    r       record;
BEGIN
    SELECT p.farmid INTO v_farm FROM productionrecords p GROUP BY p.farmid ORDER BY count(*) DESC LIMIT 1;
    SELECT f.userid INTO v_user FROM flock f WHERE f.farmid = v_farm LIMIT 1;
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"enabled": true, "mortalityPolicy": "AbsorbNormalWriteOffExcess", "amortisationMethod": "StraightLine"}'::jsonb, '511check');
    PERFORM sppoultryadvcost_establishmentpolicysave(v_farm,
        ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities', 'Overhead'], '511check');

    -- ---- fixture: Batch A, one flock of 1,000 layers bought for 240,000
    INSERT INTO mainflockbatch (userid, farmid, batchcode, batchname, breed, numberofbirds, startdate, createddate,
                                costperchick, totalcost, amountpaid, ishistorical)
    VALUES (v_user, v_farm, 'AFC511-A', 'AFC check A', 'Test', 1000, DATE '2024-01-01', now(), 240, 240000, 240000, true)
    RETURNING batchid INTO v_b1;
    INSERT INTO flock (userid, name, startdate, breed, quantity, active, farmid, datecreated, createdat, batchid, isdeleted, hasarrived, flocktype)
    VALUES (v_user, 'AFC511 A1', DATE '2024-01-01', 'Test', 1000, true, v_farm, now(), now(), v_b1, false, true, 'Layer')
    RETURNING flockid INTO v_f1;
    -- rearing: 100,000 feed and 15,000 medication consumed (cost layers on the record)
    INSERT INTO productionrecords (userid, farmid, createdby, ageinweeks, date, noofbirds, mortality, noofbirdsleft, feedkg,
                                   production9am, production12pm, production4pm, totalproduction, createdat, ageindays, sourcetype,
                                   mortalitydisposition, brokeneggdisposition, flockid, totalfeedcost, totalmedicationcost)
    VALUES (v_user, v_farm, '511check', 5, DATE '2024-02-01', 1000, 0, 1000, 5000, 0, 0, 0, 0, now(), 31, 'ManualSingleFlock', 'Keep', 'Keep',
            v_f1, 100000, 15000);
    -- rearing labour and eligible overhead from before tracking (481 historical entries)
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_f1, NULL, 'Labour', 25000, DATE '2024-01-01', DATE '2024-05-31', 'Rearing labour', NULL, false, '511check');
    PERFORM sppoultryeggcost_historicaladd(v_farm, v_f1, NULL, 'Overhead', 10000, DATE '2024-01-01', DATE '2024-05-31', 'Brooder power', NULL, false, '511check');
    PERFORM sppoultryadvcost_layingstartsave(v_farm, v_f1, DATE '2024-06-01', false, NULL, '511check');

    SELECT string_agg(t || '=' || n, ',' ORDER BY t) INTO v_biz0 FROM (
        SELECT 'expense' t, count(*) n FROM expense UNION ALL SELECT 'cash', count(*) FROM poultrycashtransactions
        UNION ALL SELECT 'stock', count(*) FROM poultrystocktransactions UNION ALL SELECT 'records', count(*) FROM productionrecords
        UNION ALL SELECT 'sales', count(*) FROM sale UNION ALL SELECT 'payments', count(*) FROM poultrypayments) x;

    -- 1. Test 3: establishment cost = 240,000 + 100,000 + 15,000 + 25,000 + 10,000 = 390,000
    SELECT COALESCE(SUM(amount), 0) INTO v_x FROM fnpoultryadvcost_flocklines(v_farm, DATE '1900-01-01', DATE '2026-12-31')
    WHERE flockid = v_f1 AND stage = 'Establishment';
    IF v_x <> 390000 THEN RAISE EXCEPTION 'FAIL 511.1: establishment cost % <> 390000', v_x; END IF;
    RAISE NOTICE 'ok 511.1 establishment cost 390,000 (Test 3), built from the batch, two production records'' cost layers and two historical entries';

    -- 2. policy decides eligibility: overhead out of the policy leaves 380,000
    PERFORM sppoultryadvcost_establishmentpolicysave(v_farm,
        ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities'], '511check');
    SELECT COALESCE(SUM(amount) FILTER (WHERE stage = 'Establishment'), 0), COALESCE(SUM(amount) FILTER (WHERE stage = 'RearingNotEligible'), 0)
    INTO v_x, v_y FROM fnpoultryadvcost_flocklines(v_farm, DATE '1900-01-01', DATE '2026-12-31') WHERE flockid = v_f1;
    IF v_x <> 380000 OR v_y <> 10000 THEN RAISE EXCEPTION 'FAIL 511.2: % eligible / % not eligible', v_x, v_y; END IF;
    PERFORM sppoultryadvcost_establishmentpolicysave(v_farm,
        ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities', 'Overhead'], '511check');
    RAISE NOTICE 'ok 511.2 only the categories the company''s policy makes eligible enter the establishment cost';

    -- 3. Test 4: (390,000 - 60,000) / 18 = 18,333.33 a full month, from the laying start
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_f1, jsonb_build_object(
        'effectiveFrom', DATE '2024-06-01', 'productiveLifeMonths', 18, 'residualMethod', 'Stated', 'residualValue', 60000,
        'expectedMortalityPct', 0, 'isEstimate', true, 'reason', 'Breed guide'), '511check');
    SELECT charge INTO v_x FROM fnpoultryadvcost_flockschedule(v_farm, v_f1, DATE '2024-06-01', DATE '2024-07-31') WHERE month = DATE '2024-06-01';
    IF abs(v_x - 18333.33) > 0.01 THEN RAISE EXCEPTION 'FAIL 511.3: June charge %', v_x; END IF;
    SELECT charge INTO v_y FROM fnpoultryadvcost_flockschedule(v_farm, v_f1, DATE '2024-06-01', DATE '2024-07-31') WHERE month = DATE '2024-07-01';
    IF abs(v_y - 18333.33) > 0.01 THEN RAISE EXCEPTION 'FAIL 511.3: July (31 days) charge %', v_y; END IF;
    SELECT COALESCE(SUM(charge), 0) INTO v_x FROM fnpoultryadvcost_flockschedule(v_farm, v_f1, DATE '2024-01-01', DATE '2024-05-31') WHERE month IS NOT NULL;
    IF v_x <> 0 THEN RAISE EXCEPTION 'FAIL 511.3: % charged before laying started', v_x; END IF;
    RAISE NOTICE 'ok 511.3 18,333.33 every full month (30 or 31 days alike), nothing before laying (Test 4)';

    -- 4. after 18 months the carrying value has come down to the residual, and the 481 analyzer sees the same life
    SELECT cvclose INTO v_x FROM fnpoultryadvcost_flockschedule(v_farm, v_f1, DATE '2025-12-01', DATE '2025-12-31') WHERE month = DATE '2025-12-01';
    IF abs(v_x - 60000) > 0.05 THEN RAISE EXCEPTION 'FAIL 511.4: carrying value at end of life %', v_x; END IF;
    SELECT expectedlayingweeks INTO v_n FROM poultryeggcostflockassumptions WHERE farmid = v_farm AND flockid = v_f1;
    IF v_n <> 78 THEN RAISE EXCEPTION 'FAIL 511.4: analyzer laying weeks % (expected 78)', v_n; END IF;
    RAISE NOTICE 'ok 511.4 carrying value reaches the 60,000 residual at the end of the productive life; Egg Cost Analyzer shares the assumption';

    -- 5. Test 13: spent layers sold for 75,000 against 60,000 remaining carrying value -> 15,000 analytical gain; one sale, no second revenue
    INSERT INTO sale (userid, farmid, saledate, product, quantity, unitprice, totalamount, flockid, status, paid, amountpaid)
    VALUES (v_user, v_farm, DATE '2026-01-15', 'Spent layer birds', 1000, 75, 75000, v_f1, 'Posted', true, 75000);
    SELECT disposalcarrying, disposalproceeds, disposedbirds INTO r
    FROM fnpoultryadvcost_flockschedule(v_farm, v_f1, DATE '2026-01-01', DATE '2026-01-31') WHERE month = DATE '2026-01-01';
    IF abs(r.disposalcarrying - 60000) > 0.05 OR r.disposalproceeds <> 75000 OR r.disposedbirds <> 1000 THEN
        RAISE EXCEPTION 'FAIL 511.5: disposal carrying % proceeds % birds %', r.disposalcarrying, r.disposalproceeds, r.disposedbirds;
    END IF;
    RAISE NOTICE 'ok 511.5 spent-layer sale: proceeds 75,000 - carrying 60,000 = 15,000 gain (Test 13)';

    -- ---- fixture: Batch B, two flocks laying on different dates (Test 9)
    INSERT INTO mainflockbatch (userid, farmid, batchcode, batchname, breed, numberofbirds, startdate, createddate,
                                costperchick, totalcost, amountpaid, ishistorical)
    VALUES (v_user, v_farm, 'AFC511-B', 'AFC check B', 'Test', 200, DATE '2024-01-01', now(), 100, 20000, 20000, true)
    RETURNING batchid INTO v_b2;
    INSERT INTO flock (userid, name, startdate, breed, quantity, active, farmid, datecreated, createdat, batchid, isdeleted, hasarrived, flocktype)
    VALUES (v_user, 'AFC511 B1', DATE '2024-01-01', 'Test', 100, true, v_farm, now(), now(), v_b2, false, true, 'Layer')
    RETURNING flockid INTO v_f2a;
    INSERT INTO flock (userid, name, startdate, breed, quantity, active, farmid, datecreated, createdat, batchid, isdeleted, hasarrived, flocktype)
    VALUES (v_user, 'AFC511 B2', DATE '2024-01-01', 'Test', 100, true, v_farm, now(), now(), v_b2, false, true, 'Layer')
    RETURNING flockid INTO v_f2b;
    PERFORM sppoultryadvcost_layingstartsave(v_farm, v_f2a, DATE '2024-06-01', false, NULL, '511check');
    PERFORM sppoultryadvcost_layingstartsave(v_farm, v_f2b, DATE '2024-09-01', true, 'Moved to laying house in September', '511check');
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_f2a, jsonb_build_object('productiveLifeMonths', 10, 'expectedMortalityPct', 5), '511check');
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_f2b, jsonb_build_object('productiveLifeMonths', 10, 'expectedMortalityPct', 5), '511check');

    -- 6. bird cost shared by birds placed: 10,000 each
    SELECT SUM(amount) FILTER (WHERE flockid = v_f2a), SUM(amount) FILTER (WHERE flockid = v_f2b) INTO v_x, v_y
    FROM fnpoultryadvcost_flocklines(v_farm, DATE '1900-01-01', DATE '2026-12-31') WHERE batchid = v_b2 AND sourcetype = 'BirdAcquisition';
    IF v_x <> 10000 OR v_y <> 10000 THEN RAISE EXCEPTION 'FAIL 511.6: bird cost split % / %', v_x, v_y; END IF;
    RAISE NOTICE 'ok 511.6 a batch''s bird cost is shared by its flocks in proportion to birds placed';

    -- 7. Test 9: each flock's spreading starts at its own laying date
    SELECT COALESCE(SUM(charge), 0) INTO v_x FROM fnpoultryadvcost_flockschedule(v_farm, v_f2b, DATE '2024-06-01', DATE '2024-08-31') WHERE month IS NOT NULL;
    SELECT charge INTO v_y FROM fnpoultryadvcost_flockschedule(v_farm, v_f2b, DATE '2024-09-01', DATE '2024-09-30') WHERE month = DATE '2024-09-01';
    SELECT charge INTO v_z FROM fnpoultryadvcost_flockschedule(v_farm, v_f2a, DATE '2024-06-01', DATE '2024-06-30') WHERE month = DATE '2024-06-01';
    IF v_x <> 0 OR abs(v_y - 1000) > 0.01 OR abs(v_z - 1000) > 0.01 THEN
        RAISE EXCEPTION 'FAIL 511.7: B2 before Sept %, B2 Sept %, B1 June %', v_x, v_y, v_z;
    END IF;
    RAISE NOTICE 'ok 511.7 flock B1 is charged from June, B2 from September (10,000 / 10 months each) (Test 9)';

    -- 8. abnormal mortality: 20 of 100 die in month 2 with 5%% expected -> the excess is written off, never re-spread
    INSERT INTO productionrecords (userid, farmid, createdby, ageinweeks, date, noofbirds, mortality, noofbirdsleft, feedkg,
                                   production9am, production12pm, production4pm, totalproduction, createdat, ageindays, sourcetype,
                                   mortalitydisposition, brokeneggdisposition, flockid)
    VALUES (v_user, v_farm, '511check', 28, DATE '2024-07-10', 100, 20, 80, 0, 0, 0, 0, 0, now(), 191, 'ManualSingleFlock', 'Keep', 'Keep', v_f2a);
    SELECT abnormalbirds, normaldeaths, abnormalwriteoff INTO r
    FROM fnpoultryadvcost_flockschedule(v_farm, v_f2a, DATE '2024-07-01', DATE '2024-07-31') WHERE month = DATE '2024-07-01';
    IF r.abnormalbirds + r.normaldeaths <> 20 OR r.abnormalbirds < 18 OR r.abnormalwriteoff <= 0 THEN
        RAISE EXCEPTION 'FAIL 511.8: abnormal % normal % written off %', r.abnormalbirds, r.normaldeaths, r.abnormalwriteoff;
    END IF;
    RAISE NOTICE 'ok 511.8 20 deaths: % within expected mortality absorbed, % abnormal written off (%)', r.normaldeaths, r.abnormalbirds, r.abnormalwriteoff;

    -- 9. no double counting: establishment = spread + written off + released on disposal + closure + what is still carried
    FOR r IN SELECT f.flockid FROM flock f WHERE f.flockid IN (v_f1, v_f2a, v_f2b) LOOP
        SELECT MAX(cvopen) FILTER (WHERE month IS NULL),
               COALESCE(SUM(charge + abnormalwriteoff + disposalcarrying + closurewriteoff) FILTER (WHERE month IS NOT NULL), 0),
               (ARRAY_AGG(cvclose ORDER BY month DESC) FILTER (WHERE month IS NOT NULL))[1]
        INTO v_x, v_y, v_z
        FROM fnpoultryadvcost_flockschedule(v_farm, r.flockid, DATE '2024-01-01', DATE '2026-06-30');
        IF abs(v_x - v_y - v_z) > 0.10 THEN RAISE EXCEPTION 'FAIL 511.9: flock % pool % <> used % + carried %', r.flockid, v_x, v_y, v_z; END IF;
    END LOOP;
    RAISE NOTICE 'ok 511.9 every flock: establishment cost = charged + written off + disposed + carried (Test 14)';

    -- 10. a revision changes only the future: June-September charges of B1 are unchanged by an October revision
    SELECT SUM(charge) INTO v_x FROM fnpoultryadvcost_flockschedule(v_farm, v_f2a, DATE '2024-06-01', DATE '2024-09-30') WHERE month IS NOT NULL;
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_f2a, jsonb_build_object('effectiveFrom', DATE '2024-10-01', 'productiveLifeMonths', 14,
        'expectedMortalityPct', 5, 'reason', 'Laying well: keeping them longer'), '511check');
    SELECT SUM(charge) INTO v_y FROM fnpoultryadvcost_flockschedule(v_farm, v_f2a, DATE '2024-06-01', DATE '2024-09-30') WHERE month IS NOT NULL;
    SELECT charge INTO v_z FROM fnpoultryadvcost_flockschedule(v_farm, v_f2a, DATE '2024-10-01', DATE '2024-10-31') WHERE month = DATE '2024-10-01';
    SELECT cvopen INTO r FROM fnpoultryadvcost_flockschedule(v_farm, v_f2a, DATE '2024-10-01', DATE '2024-10-31') WHERE month = DATE '2024-10-01';
    IF v_x <> v_y THEN RAISE EXCEPTION 'FAIL 511.10: past charges moved % -> %', v_x, v_y; END IF;
    IF abs(v_z - r.cvopen / 10) > 0.02 THEN RAISE EXCEPTION 'FAIL 511.10: October charge % is not remaining value % over the 10 months left', v_z, r.cvopen; END IF;
    RAISE NOTICE 'ok 511.10 a revision re-spreads only what is left over the new remaining life; closed months keep their charge';

    -- 11. mid-life activation: an opening position fabricates no earlier charges
    PERFORM sppoultryadvcost_assumptionsave(v_farm, v_f2b, jsonb_build_object('kind', 'OpeningPosition', 'effectiveFrom', DATE '2024-12-01',
        'openingCarryingValue', 5000, 'productiveLifeMonths', 10, 'reason', 'Valued by the owner when costing started'), '511check');
    SELECT COALESCE(SUM(charge), 0) INTO v_x FROM fnpoultryadvcost_flockschedule(v_farm, v_f2b, DATE '2024-09-01', DATE '2024-11-30') WHERE month IS NOT NULL;
    SELECT cvopen INTO v_y FROM fnpoultryadvcost_flockschedule(v_farm, v_f2b, DATE '2024-12-01', DATE '2024-12-31') WHERE month = DATE '2024-12-01';
    IF v_x <> 0 OR v_y <> 5000 THEN RAISE EXCEPTION 'FAIL 511.11: before opening % / opening value %', v_x, v_y; END IF;
    RAISE NOTICE 'ok 511.11 opening position: nothing charged before it, carrying value starts at the stated 5,000';

    -- 12. reads wrote nothing
    PERFORM sppoultryadvcost_establishmentjson(v_farm, v_b1, DATE '2026-06-30');
    PERFORM * FROM fnpoultryadvcost_flockperiod(v_farm, DATE '2024-01-01', DATE '2024-12-31');
    SELECT string_agg(t || '=' || n, ',' ORDER BY t) INTO v_biz1 FROM (
        SELECT 'expense' t, count(*) n FROM expense UNION ALL SELECT 'cash', count(*) FROM poultrycashtransactions
        UNION ALL SELECT 'stock', count(*) FROM poultrystocktransactions UNION ALL SELECT 'records', count(*) FROM productionrecords
        UNION ALL SELECT 'sales', count(*) FROM sale UNION ALL SELECT 'payments', count(*) FROM poultrypayments) x;
    -- the check itself added one sale and one record after the baseline
    IF v_biz1 <> regexp_replace(regexp_replace(v_biz0, 'records=(\d+)', 'records=' || ((substring(v_biz0 from 'records=(\d+)'))::int + 1)),
                                'sales=(\d+)', 'sales=' || ((substring(v_biz0 from 'sales=(\d+)'))::int + 1)) THEN
        RAISE EXCEPTION 'FAIL 511.12: business rows moved (% -> %)', v_biz0, v_biz1;
    END IF;
    RAISE NOTICE 'ok 511.12 the schedule and reports wrote no expense, cash, stock, record, sale or payment row';

    RAISE NOTICE 'poultry 511: all checks passed';
END
$$;
ROLLBACK;
