-- 509: Advanced Flock Costing -- foundation guarantees.
-- Self-contained: BEGIN ... ROLLBACK, so even a bare run leaves nothing behind.
BEGIN;
DO $$
DECLARE
    v_farm    text;
    v_other   text;
    v_b1      integer;
    v_b2      integer;
    v_ob      integer;
    v_eid     integer;
    v_id      integer;
    v_id2     integer;
    v_n       bigint;
    v_x       numeric;
    v_y       numeric;
    v_s       jsonb;
    v_pl0     text;
    v_pl1     text;
    v_biz0    text;
    v_biz1    text;
    v_src0    text;
    v_src1    text;
    v_ok      boolean;
    r         record;
BEGIN
    -- the poultry company with the most production records and at least two batches, and another company
    SELECT p.farmid INTO v_farm FROM productionrecords p
    WHERE (SELECT count(*) FROM mainflockbatch b WHERE b.farmid = p.farmid) >= 2
    GROUP BY p.farmid ORDER BY count(*) DESC LIMIT 1;
    IF v_farm IS NULL THEN RAISE EXCEPTION 'FAIL 509.0: no poultry company with two batches to test on'; END IF;
    SELECT b.farmid, b.batchid INTO v_other, v_ob FROM mainflockbatch b WHERE b.farmid <> v_farm LIMIT 1;
    SELECT batchid INTO v_b1 FROM mainflockbatch WHERE farmid = v_farm ORDER BY startdate DESC, batchid DESC LIMIT 1;
    SELECT batchid INTO v_b2 FROM mainflockbatch WHERE farmid = v_farm AND batchid <> v_b1 ORDER BY startdate DESC, batchid DESC LIMIT 1;

    SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) INTO v_pl0
    FROM sppoultryreport_pllines(v_farm, DATE '2000-01-01', current_date) l;
    SELECT string_agg(t || '=' || n, ',' ORDER BY t) INTO v_biz0 FROM (
        SELECT 'expense' t, count(*) n FROM expense UNION ALL SELECT 'cash', count(*) FROM poultrycashtransactions
        UNION ALL SELECT 'payments', count(*) FROM poultrypayments UNION ALL SELECT 'stock', count(*) FROM poultrystocktransactions
        UNION ALL SELECT 'records', count(*) FROM productionrecords UNION ALL SELECT 'sales', count(*) FROM sale
        UNION ALL SELECT 'saleline', count(*) FROM saleline UNION ALL SELECT 'rmusage', count(*) FROM poultryrawmaterialusage) x;

    -- 1. Test 1/20: OFF by default. A company may have switched it on since install
    -- (the demo company has), so test the default on a clean slate: this check's
    -- own company loses any settings row inside the rolled-back transaction.
    DELETE FROM poultryadvcostsettings WHERE farmid::text = v_farm;
    IF (fnpoultryadvcost_settingsjson(v_farm) ->> 'enabled')::boolean THEN RAISE EXCEPTION 'FAIL 509.1: default is not OFF'; END IF;
    IF NOT (fnpoultryadvcost_settingsjson(v_farm) ->> 'isDefault')::boolean THEN RAISE EXCEPTION 'FAIL 509.1: no settings row should read as default'; END IF;
    RAISE NOTICE 'ok 509.1 Advanced Flock Costing is OFF for every company by default';

    -- 2. while OFF, no allocation can be recorded
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod)
    SELECT v_farm::uuid, e.userid, current_date, 'Electricity', '509 check shared electricity', 50000, 'Cash'
    FROM expense e WHERE e.userid IS NOT NULL ORDER BY (e.farmid::text = v_farm) DESC LIMIT 1
    RETURNING expenseid INTO v_eid;
    BEGIN
        PERFORM sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, 'Allocate', 'Percentage', 'UserDefined',
            jsonb_build_array(jsonb_build_object('batchId', v_b1, 'amount', 35000)), NULL, NULL, true, '509check');
        RAISE EXCEPTION 'FAIL 509.2: an allocation was recorded while the feature is OFF';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok 509.2 nothing can be allocated while the feature is OFF';

    PERFORM sppoultryadvcost_settingssave(v_farm, '{"enabled": true}'::jsonb, '509check');
    IF NOT fnpoultryadvcost_isenabled(v_farm) THEN RAISE EXCEPTION 'FAIL 509.2: could not switch on'; END IF;

    -- 3. the shared expense is an eligible, Unallocated source; feed purchases never are
    SELECT * INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_eid, 0);
    IF NOT FOUND OR NOT r.eligible OR r.attributionstatus <> 'Unallocated' OR r.costcategory NOT IN ('Utilities', 'Overhead') THEN
        RAISE EXCEPTION 'FAIL 509.3: shared electricity is % / % / %', r.eligible, r.attributionstatus, r.costcategory;
    END IF;
    SELECT count(*) INTO v_n FROM fnpoultryadvcost_sources(v_farm, DATE '2000-01-01', current_date) s
    JOIN expense e ON e.expenseid = s.sourceid AND s.sourcetype = 'Expense'
    WHERE s.eligible AND e.sourcetype IN ('PoultryRawMaterialPurchase', 'PoultryFeedConsumption', 'PoultryMedicationConsumption', 'MainFlockBatch');
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 509.3: % purchase / consumption / bird-payment expense(s) are eligible sources', v_n; END IF;
    RAISE NOTICE 'ok 509.3 a shared expense is Unallocated; purchase, consumption and bird-payment expenses are never sources (Test 8/14)';

    -- 4. reconciliation: feed consumed = production records exactly; every expense row appears once
    SELECT COALESCE(SUM(amount), 0) INTO v_x FROM fnpoultryadvcost_sources(v_farm, current_date - 365, current_date) WHERE sourcetype = 'ProductionFeed';
    SELECT COALESCE(SUM(ROUND(COALESCE(r2.totalfeedcost, 0), 2)), 0) INTO v_y FROM productionrecords r2 JOIN flock f ON f.flockid = r2.flockid AND f.farmid = v_farm
    WHERE r2.farmid = v_farm AND r2.date >= current_date - 365 AND r2.date < current_date + 1;
    IF v_x <> v_y THEN RAISE EXCEPTION 'FAIL 509.4: feed sources % <> production records %', v_x, v_y; END IF;
    SELECT COALESCE(SUM(amount), 0), count(*) INTO v_x, v_n FROM fnpoultryadvcost_sources(v_farm, current_date - 365, current_date) WHERE sourcetype = 'Expense';
    SELECT COALESCE(SUM(amount), 0) INTO v_y FROM fnpoultrypl_expenselines(v_farm, current_date - 365, current_date) WHERE amount <> 0;
    IF v_x <> v_y THEN RAISE EXCEPTION 'FAIL 509.4: expense sources % <> P&L expense lines %', v_x, v_y; END IF;
    RAISE NOTICE 'ok 509.4 feed sources equal production-record feed cost; every expense line appears once (% rows)', v_n;

    -- 5. Test 5: a 60/40 allocation reconciles to the source
    v_id := sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, 'Allocate', 'Percentage', 'UserDefined',
        jsonb_build_array(jsonb_build_object('batchId', v_b1, 'amount', 30000, 'pct', 60),
                          jsonb_build_object('batchId', v_b2, 'amount', 20000, 'pct', 40)), NULL, NULL, true, '509check');
    SELECT * INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_eid, 0);
    IF r.attributionstatus <> 'Allocated' OR r.allocatedamount <> 50000 OR r.unallocatedamount <> 0 THEN
        RAISE EXCEPTION 'FAIL 509.5: % allocated % unallocated %', r.attributionstatus, r.allocatedamount, r.unallocatedamount;
    END IF;
    RAISE NOTICE 'ok 509.5 60/40 split: 30,000 + 20,000 = 50,000, nothing left unallocated';

    -- 6. Test 6: an explicit approved allocation is not replaced by a later system suggestion
    v_id2 := sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, 'Allocate', 'BirdDays', 'SystemEstimated',
        jsonb_build_array(jsonb_build_object('batchId', v_b1, 'amount', 25000),
                          jsonb_build_object('batchId', v_b2, 'amount', 25000)), '{"note":"test"}'::jsonb, NULL, false, '509check');
    SELECT * INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_eid, 0);
    IF r.decisionid <> v_id OR r.attribution <> 'UserDefined' THEN
        RAISE EXCEPTION 'FAIL 509.6: a suggestion displaced the farmer''s allocation (% / %)', r.decisionid, r.attribution;
    END IF;
    SELECT (SELECT SUM(amount) FROM poultryadvcostallocationlines WHERE decisionid = v_id AND batchid = v_b1) INTO v_x;
    IF v_x <> 30000 THEN RAISE EXCEPTION 'FAIL 509.6: batch A now %', v_x; END IF;
    RAISE NOTICE 'ok 509.6 the farmer''s 60/40 stays in force; the 50/50 suggestion waits for review';

    -- 7. over-allocation, wrong sign, another company's batch and Exclude without reason are refused
    FOR r IN SELECT * FROM (VALUES
        ('over',  jsonb_build_array(jsonb_build_object('batchId', v_b1, 'amount', 40000), jsonb_build_object('batchId', v_b2, 'amount', 20000)), 'Allocate', NULL::text),
        ('sign',  jsonb_build_array(jsonb_build_object('batchId', v_b1, 'amount', -100)), 'Allocate', NULL),
        ('other', jsonb_build_array(jsonb_build_object('batchId', COALESCE(v_ob, -1), 'amount', 100)), 'Allocate', NULL),
        ('excl',  '[]'::jsonb, 'Exclude', '')) AS t(k, lines, dec, reason)
    LOOP
        BEGIN
            PERFORM sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, r.dec, 'Manual', 'UserDefined', r.lines, NULL, r.reason, true, '509check');
            RAISE EXCEPTION 'FAIL 509.7: case % was accepted', r.k;
        EXCEPTION WHEN raise_exception OR check_violation THEN
            IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        END;
    END LOOP;
    RAISE NOTICE 'ok 509.7 over-allocation, wrong sign, another company''s batch (Test 18) and a reasonless exclusion are refused';

    -- 8. an approved allocation cannot be edited or deleted; approving the suggestion supersedes it
    BEGIN
        UPDATE poultryadvcostallocationlines SET amount = 1 WHERE decisionid = v_id;
        RAISE EXCEPTION 'FAIL 509.8: an approved line was edited';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    BEGIN
        DELETE FROM poultryadvcostdecisions WHERE decisionid = v_id;
        RAISE EXCEPTION 'FAIL 509.8: an approved decision was deleted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    PERFORM sppoultryadvcost_decisionreview(v_farm, v_id2, true, 'agreed', '509check');
    SELECT count(*) INTO v_n FROM poultryadvcostdecisions WHERE farmid = v_farm AND sourcetype = 'Expense' AND sourceid = v_eid AND status = 'Approved';
    IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 509.8: % approved decisions', v_n; END IF;
    IF (SELECT status FROM poultryadvcostdecisions WHERE decisionid = v_id) <> 'Superseded'
       OR (SELECT supersededbyid FROM poultryadvcostdecisions WHERE decisionid = v_id) <> v_id2 THEN
        RAISE EXCEPTION 'FAIL 509.8: the old decision was not superseded by the new one';
    END IF;
    RAISE NOTICE 'ok 509.8 approved allocations are frozen; a correction supersedes and keeps the history';

    -- 9. Test 19: when the source changes, the allocation stops counting and asks for review
    UPDATE expense SET amount = 60000 WHERE expenseid = v_eid;
    SELECT * INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_eid, 0);
    IF r.attributionstatus <> 'NeedsReview' OR r.allocatedamount <> 0 OR r.unallocatedamount <> 60000 THEN
        RAISE EXCEPTION 'FAIL 509.9: changed source shows % / % / %', r.attributionstatus, r.allocatedamount, r.unallocatedamount;
    END IF;
    DELETE FROM expense WHERE expenseid = v_eid;
    SELECT count(*) INTO v_n FROM fnpoultryadvcost_orphandecisions(v_farm) WHERE sourceid = v_eid;
    IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL 509.9: deleted source not reported as orphan'; END IF;
    RAISE NOTICE 'ok 509.9 a changed source needs review and counts nothing; a deleted source is reported';

    -- 10. Test 16: reading twice gives the same answer
    SELECT md5(string_agg(s::text, '|' ORDER BY s::text)) INTO v_src0 FROM fnpoultryadvcost_sources(v_farm, current_date - 365, current_date) s;
    SELECT md5(string_agg(s::text, '|' ORDER BY s::text)) INTO v_src1 FROM fnpoultryadvcost_sources(v_farm, current_date - 365, current_date) s;
    IF v_src0 IS DISTINCT FROM v_src1 THEN RAISE EXCEPTION 'FAIL 509.10: two reads differ'; END IF;
    RAISE NOTICE 'ok 509.10 the source reader is deterministic';

    -- 11. direct attribution: every production-record source names the flock's own batch
    SELECT count(*) INTO v_n FROM fnpoultryadvcost_sources(v_farm, current_date - 365, current_date) s
    JOIN flock f ON f.flockid = s.directflockid
    WHERE s.sourcetype IN ('ProductionFeed', 'ProductionMedication') AND (s.directbatchid IS DISTINCT FROM f.batchid OR s.attributionstatus <> 'Direct');
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 509.11: % production source(s) not directly attributed to the flock''s batch', v_n; END IF;
    RAISE NOTICE 'ok 509.11 feed / medication on a flock is attributed to that flock''s batch automatically (Example A)';

    -- 12. laying start: stated wins, broilers refused, before flock start refused
    SELECT f.flockid INTO v_id FROM flock f WHERE f.farmid = v_farm AND COALESCE(f.flocktype, 'Layer') = 'Layer' AND NOT f.isdeleted AND f.closeddate IS NULL LIMIT 1;
    IF v_id IS NOT NULL THEN
        PERFORM sppoultryadvcost_layingstartsave(v_farm, v_id, (SELECT startdate + 140 FROM flock WHERE flockid = v_id), true, 'Breed guide week 20', '509check');
        SELECT basis = 'StatedEstimate' INTO v_ok FROM fnpoultryadvcost_layingstart(v_farm) WHERE flockid = v_id;
        IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 509.12: stated laying start not used'; END IF;
        BEGIN
            PERFORM sppoultryadvcost_layingstartsave(v_farm, v_id, (SELECT startdate - 1 FROM flock WHERE flockid = v_id), false, NULL, '509check');
            RAISE EXCEPTION 'FAIL 509.12: laying before the flock started was accepted';
        EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        END;
    END IF;
    RAISE NOTICE 'ok 509.12 a stated laying start wins and impossible dates are refused';

    -- 13. participation: switching a batch off is reported, and SelectedBatches excludes old batches
    PERFORM sppoultryadvcost_batchparticipationsave(v_farm, v_b1, false, 'not analysed', '509check');
    SELECT NOT participates INTO v_ok FROM fnpoultryadvcost_batchparticipation(v_farm) WHERE batchid = v_b1;
    IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 509.13: batch switch-off ignored'; END IF;
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"participationScope": "SelectedBatches", "newBatchesDefault": false}'::jsonb, '509check');
    SELECT NOT participates INTO v_ok FROM fnpoultryadvcost_batchparticipation(v_farm) WHERE batchid = v_b2;
    IF NOT v_ok THEN RAISE EXCEPTION 'FAIL 509.13: an unselected batch participates'; END IF;
    RAISE NOTICE 'ok 509.13 batch participation follows the switch and the company scope (Test 12)';

    -- 14. Test 2/15/17: the Standard P&L and every business table are untouched by all of the above
    SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) INTO v_pl1
    FROM sppoultryreport_pllines(v_farm, DATE '2000-01-01', current_date) l;
    IF v_pl0 IS DISTINCT FROM v_pl1 THEN RAISE EXCEPTION 'FAIL 509.14: the Standard P&L changed'; END IF;
    SELECT string_agg(t || '=' || n, ',' ORDER BY t) INTO v_biz1 FROM (
        SELECT 'expense' t, count(*) n FROM expense UNION ALL SELECT 'cash', count(*) FROM poultrycashtransactions
        UNION ALL SELECT 'payments', count(*) FROM poultrypayments UNION ALL SELECT 'stock', count(*) FROM poultrystocktransactions
        UNION ALL SELECT 'records', count(*) FROM productionrecords UNION ALL SELECT 'sales', count(*) FROM sale
        UNION ALL SELECT 'saleline', count(*) FROM saleline UNION ALL SELECT 'rmusage', count(*) FROM poultryrawmaterialusage) x;
    IF v_biz0 IS DISTINCT FROM v_biz1 THEN RAISE EXCEPTION 'FAIL 509.14: business rows moved (% -> %)', v_biz0, v_biz1; END IF;
    RAISE NOTICE 'ok 509.14 Standard P&L identical and no expense, cash, payment, stock, record or sale row written';

    -- 15. the JSON endpoints answer
    v_s := sppoultryadvcost_sourcesjson(v_farm, current_date - 90, current_date);
    IF jsonb_typeof(v_s -> 'rows') <> 'array' OR jsonb_typeof(v_s -> 'summary') <> 'array' THEN RAISE EXCEPTION 'FAIL 509.15: sources json'; END IF;
    v_s := sppoultryadvcost_batchesjson(v_farm);
    IF jsonb_array_length(v_s -> 'batches') < 2 THEN RAISE EXCEPTION 'FAIL 509.15: batches json'; END IF;
    RAISE NOTICE 'ok 509.15 sources and batches JSON answer';

    RAISE NOTICE 'poultry 509: all checks passed';
END
$$;
ROLLBACK;
