-- 510: Advanced Flock Costing -- allocation engine guarantees.
-- Self-contained: BEGIN ... ROLLBACK, so even a bare run leaves nothing behind.
BEGIN;
DO $$
DECLARE
    v_farm   text;
    v_month  date;
    v_eid    integer;
    v_feid   integer;
    v_veid   integer;
    v_b1     integer;
    v_b2     integer;
    v_sug    jsonb;
    v_sug2   jsonb;
    v_res    jsonb;
    v_n      bigint;
    v_n2     bigint;
    v_x      numeric;
    v_y      numeric;
    v_plexp  numeric;
    v_pl0    text;
    v_pl1    text;
    v_staff  integer;
    v_rule   integer;
    v_ok     boolean;
    r        record;
BEGIN
    -- the company and month with the most flocks alive (bird-days need live birds in two batches)
    SELECT p.farmid, date_trunc('month', p.date)::date INTO v_farm, v_month
    FROM productionrecords p JOIN flock f ON f.flockid = p.flockid
    WHERE p.date < date_trunc('month', current_date)
    GROUP BY 1, 2 HAVING count(DISTINCT f.batchid) >= 2
    ORDER BY count(DISTINCT f.batchid) DESC, count(*) DESC LIMIT 1;
    IF v_farm IS NULL THEN RAISE EXCEPTION 'FAIL 510.0: no company with two batches producing in one month'; END IF;

    SELECT COALESCE(SUM(l.amount), 0) INTO v_plexp FROM sppoultryreport_pllines(v_farm, DATE '2000-01-01', current_date) l
    WHERE NOT l.isinformational AND l.section <> 'Revenue';
    SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) INTO v_pl0 FROM sppoultryreport_pllines(v_farm, DATE '2000-01-01', current_date) l
    WHERE l.section = 'Revenue' OR l.isinformational;
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"enabled": true, "allocationMode": "Assisted"}'::jsonb, '510check');

    -- shared electricity in that month
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod)
    SELECT v_farm::uuid, e.userid, v_month + 14, 'Electricity', '510 check electricity', 100000, 'Cash'
    FROM expense e WHERE e.userid IS NOT NULL ORDER BY (e.farmid::text = v_farm) DESC LIMIT 1
    RETURNING expenseid INTO v_eid;

    -- 1. bird-days: every flock's laying + rearing days fit inside the window, birds are never negative
    SELECT count(*) INTO v_n FROM fnpoultryadvcost_birddays(v_farm, v_month, (v_month + interval '1 month - 1 day')::date) b
    WHERE b.rearingdays < 0 OR b.layingdays < 0 OR b.daysinwindow > 31 OR b.avgbirds < 0
       OR b.rearingdays + b.layingdays <> b.daysinwindow;
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 510.1: % inconsistent bird-day row(s)', v_n; END IF;
    RAISE NOTICE 'ok 510.1 bird-days: rearing + laying days = days alive in the window, never negative';

    -- 2. Test 5 / Part F.8: electricity split by weighted bird-days, exact to the cent, proportional
    v_sug := fnpoultryadvcost_suggest(v_farm, 'Expense', v_eid, 0);
    IF v_sug ? 'noBasisReason' THEN RAISE EXCEPTION 'FAIL 510.2: no suggestion: %', v_sug ->> 'noBasisReason'; END IF;
    IF v_sug ->> 'method' <> 'WeightedBirdDays' THEN RAISE EXCEPTION 'FAIL 510.2: method %', v_sug ->> 'method'; END IF;
    SELECT SUM((l ->> 'amount')::numeric) INTO v_x FROM jsonb_array_elements(v_sug -> 'lines') l;
    IF v_x + (v_sug ->> 'unallocated')::numeric <> 100000 THEN RAISE EXCEPTION 'FAIL 510.2: lines % + unallocated % <> 100000', v_x, v_sug ->> 'unallocated'; END IF;
    -- only the share of flocks with no live batch (a reversed batch's flocks) may be left over
    SELECT COALESCE(SUM((m ->> 'share')::numeric), 0) INTO v_y FROM jsonb_array_elements(v_sug -> 'measures') m WHERE m ->> 'participates' IS NULL;
    IF (v_sug ->> 'unallocated')::numeric <> v_y THEN
        RAISE EXCEPTION 'FAIL 510.2: % left over with every batch analysed (flocks of missing batches: %)', v_sug ->> 'unallocated', v_y;
    END IF;
    SELECT count(*) INTO v_n FROM jsonb_array_elements(v_sug -> 'measures') m
    WHERE abs((m ->> 'share')::numeric - 100000 * (m ->> 'measure')::numeric / (v_sug ->> 'total')::numeric) > 0.02;
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 510.2: % share(s) not proportional to bird-days', v_n; END IF;
    RAISE NOTICE 'ok 510.2 shared electricity split by bird-days: proportional, sums exactly to 100,000 (% batches)', jsonb_array_length(v_sug -> 'lines');

    -- 3. stage weights are the farmer's: laying weight 0 = only rearing bird-days count, and vice versa
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"rearingWeight": 0, "layingWeight": 1}'::jsonb, '510check');
    v_sug2 := fnpoultryadvcost_suggest(v_farm, 'Expense', v_eid, 0);
    SELECT count(*) INTO v_n FROM jsonb_array_elements(COALESCE(v_sug2 -> 'measures', '[]'::jsonb)) m
    WHERE abs((m ->> 'measure')::numeric - (m ->> 'laying')::numeric) > 0.01;
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 510.3: rearing bird-days still weighted with weight 0'; END IF;
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"rearingWeight": 1, "layingWeight": 1}'::jsonb, '510check');
    RAISE NOTICE 'ok 510.3 stage weights change the split (Test 7: never a fixed headcount rule)';

    -- 4. Test 8: feed bought straight to expense in a month with NO recorded feed use -> no suggestion
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod)
    SELECT v_farm::uuid, e.userid, DATE '2001-01-15', 'Feed', '510 check feed', 5000, 'Cash'
    FROM expense e WHERE e.userid IS NOT NULL ORDER BY (e.farmid::text = v_farm) DESC LIMIT 1
    RETURNING expenseid INTO v_feid;
    SELECT costcategory INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_feid, 0);
    v_sug := fnpoultryadvcost_suggest(v_farm, 'Expense', v_feid, 0);
    IF NOT (v_sug ? 'noBasisReason') THEN RAISE EXCEPTION 'FAIL 510.4: feed with no recorded use was allocated: %', v_sug; END IF;
    RAISE NOTICE 'ok 510.4 feed with no recorded consumption gets no suggestion (purchase is not consumption)';

    -- 5. medication nobody is recorded as receiving -> no suggestion
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod)
    SELECT v_farm::uuid, e.userid, DATE '2001-01-15', 'Veterinary medication', '510 check vet', 3000, 'Cash'
    FROM expense e WHERE e.userid IS NOT NULL ORDER BY (e.farmid::text = v_farm) DESC LIMIT 1
    RETURNING expenseid INTO v_veid;
    v_sug := fnpoultryadvcost_suggest(v_farm, 'Expense', v_veid, 0);
    IF NOT (v_sug ? 'noBasisReason') THEN RAISE EXCEPTION 'FAIL 510.5: untraceable medication was allocated'; END IF;
    RAISE NOTICE 'ok 510.5 medication with no treatment record is not spread over every batch';

    -- 6. a non-analysed batch keeps its share at farm level
    v_sug := fnpoultryadvcost_suggest(v_farm, 'Expense', v_eid, 0);
    SELECT (m ->> 'batchId')::integer, (m ->> 'share')::numeric INTO v_b1, v_x
    FROM jsonb_array_elements(v_sug -> 'measures') m WHERE (m ->> 'participates')::boolean ORDER BY (m ->> 'share')::numeric DESC LIMIT 1;
    PERFORM sppoultryadvcost_batchparticipationsave(v_farm, v_b1, false, NULL, '510check');
    v_sug2 := fnpoultryadvcost_suggest(v_farm, 'Expense', v_eid, 0);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_sug2 -> 'lines') l WHERE (l ->> 'batchId')::integer = v_b1) THEN
        RAISE EXCEPTION 'FAIL 510.6: a non-analysed batch got a line';
    END IF;
    IF abs((v_sug2 ->> 'unallocated')::numeric - v_x - (v_sug ->> 'unallocated')::numeric) > 0.01 THEN
        RAISE EXCEPTION 'FAIL 510.6: unallocated % <> the non-analysed batch''s share %', v_sug2 ->> 'unallocated', v_x;
    END IF;
    PERFORM sppoultryadvcost_batchparticipationsave(v_farm, v_b1, NULL, NULL, '510check');
    RAISE NOTICE 'ok 510.6 a non-analysed batch''s share (%) stays unallocated instead of loading the others (Test 12)', v_x;

    -- 7. generate (Assisted): suggestions, never approvals; a second run adds nothing (Test 16)
    v_res := sppoultryadvcost_generate(v_farm, v_month, (v_month + interval '1 month - 1 day')::date, '510check');
    SELECT * INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_eid, 0);
    IF r.attributionstatus <> 'Suggested' THEN RAISE EXCEPTION 'FAIL 510.7: electricity is % after generate', r.attributionstatus; END IF;
    SELECT count(*) INTO v_n FROM poultryadvcostdecisions WHERE farmid = v_farm;
    IF (v_res ->> 'autoApproved')::int <> 0 THEN RAISE EXCEPTION 'FAIL 510.7: Assisted mode approved something'; END IF;
    PERFORM sppoultryadvcost_generate(v_farm, v_month, (v_month + interval '1 month - 1 day')::date, '510check');
    SELECT count(*) INTO v_n2 FROM poultryadvcostdecisions WHERE farmid = v_farm;
    IF v_n <> v_n2 THEN RAISE EXCEPTION 'FAIL 510.7: second run added % decision(s)', v_n2 - v_n; END IF;
    RAISE NOTICE 'ok 510.7 generate made % suggestion(s), approved none; running it again adds nothing', v_res ->> 'suggested';

    -- 8. Test 6: the farmer's own split stands; generate never touches it
    SELECT (l ->> 'batchId')::integer INTO v_b1 FROM jsonb_array_elements(v_sug -> 'lines') l LIMIT 1;
    SELECT (l ->> 'batchId')::integer INTO v_b2 FROM jsonb_array_elements(v_sug -> 'lines') l WHERE (l ->> 'batchId')::integer <> v_b1 LIMIT 1;
    PERFORM sppoultryadvcost_decisionsave(v_farm, 'Expense', v_eid, 0, 'Allocate', 'Percentage', 'UserDefined',
        jsonb_build_array(jsonb_build_object('batchId', v_b1, 'amount', 70000, 'pct', 70),
                          jsonb_build_object('batchId', v_b2, 'amount', 30000, 'pct', 30)), NULL, NULL, true, '510check');
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"allocationMode": "Automatic"}'::jsonb, '510check');
    v_rule := sppoultryadvcost_rulesave(v_farm, jsonb_build_object('name', 'Even split', 'costCategory', 'Utilities',
        'method', 'BirdDays', 'autoApply', true, 'effectiveFrom', DATE '2000-01-01'), '510check');
    PERFORM sppoultryadvcost_generate(v_farm, v_month, (v_month + interval '1 month - 1 day')::date, '510check');
    SELECT SUM(l.amount) INTO v_x FROM poultryadvcostdecisions d JOIN poultryadvcostallocationlines l ON l.decisionid = d.decisionid
    WHERE d.farmid = v_farm AND d.sourcetype = 'Expense' AND d.sourceid = v_eid AND d.status = 'Approved' AND l.batchid = v_b1;
    IF v_x <> 70000 THEN RAISE EXCEPTION 'FAIL 510.8: the farmer''s 70%% became %', v_x; END IF;
    RAISE NOTICE 'ok 510.8 an automatic rule never overrides the farmer''s 70/30 split';

    -- 9. Automatic + auto-apply rule: an unallocated cost is approved by the rule, marked as estimated
    INSERT INTO expense (farmid, userid, expensedate, category, description, amount, paymentmethod)
    SELECT v_farm::uuid, e.userid, v_month + 20, 'Water bill', '510 check water', 9999.99, 'Cash'
    FROM expense e WHERE e.userid IS NOT NULL ORDER BY (e.farmid::text = v_farm) DESC LIMIT 1
    RETURNING expenseid INTO v_veid;
    v_sug := fnpoultryadvcost_suggest(v_farm, 'Expense', v_veid, 0);   -- what the rule will do (missing-batch share stays out)
    PERFORM sppoultryadvcost_generate(v_farm, v_month, (v_month + interval '1 month - 1 day')::date, '510check');
    SELECT * INTO r FROM fnpoultryadvcost_source(v_farm, 'Expense', v_veid, 0);
    IF r.attributionstatus NOT IN ('Allocated', 'PartlyAllocated') OR r.attribution <> 'SystemEstimated'
       OR r.allocatedamount <> (v_sug ->> 'allocated')::numeric OR r.unallocatedamount <> (v_sug ->> 'unallocated')::numeric
       OR (r.attributionstatus = 'Allocated') <> ((v_sug ->> 'unallocated')::numeric = 0) THEN
        RAISE EXCEPTION 'FAIL 510.9: auto rule result % / % / %', r.attributionstatus, r.attribution, r.allocatedamount;
    END IF;
    RAISE NOTICE 'ok 510.9 Automatic mode + auto-apply rule approves the split, labelled system-estimated, to the cent';

    -- 10. Manual mode: no suggestions at all
    PERFORM sppoultryadvcost_settingssave(v_farm, '{"allocationMode": "Manual"}'::jsonb, '510check');
    BEGIN
        PERFORM sppoultryadvcost_generate(v_farm, v_month, v_month + 27, '510check');
        RAISE EXCEPTION 'FAIL 510.10: Manual mode generated suggestions';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok 510.10 Manual mode makes no suggestions';

    -- 11. staff assignment: never above 100%% of one person on any day
    SELECT poultrystaffid INTO v_staff FROM poultrystaff WHERE farmid = v_farm AND NOT COALESCE(isdeleted, false) LIMIT 1;
    IF v_staff IS NOT NULL THEN
        PERFORM sppoultryadvcost_staffassign(v_farm, v_staff, v_b1, NULL, 60, v_month, NULL, NULL, '510check');
        BEGIN
            PERFORM sppoultryadvcost_staffassign(v_farm, v_staff, v_b2, NULL, 50, v_month + 10, NULL, NULL, '510check');
            RAISE EXCEPTION 'FAIL 510.11: 110%% assignment accepted';
        EXCEPTION WHEN raise_exception THEN IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        END;
        PERFORM sppoultryadvcost_staffassign(v_farm, v_staff, v_b2, NULL, 40, v_month + 10, NULL, NULL, '510check');
        SELECT jsonb_array_length(s -> 'assignments') INTO v_n
        FROM jsonb_array_elements(sppoultryadvcost_staffjson(v_farm) -> 'staff') s WHERE (s ->> 'staffId')::int = v_staff;
        IF v_n <> 2 THEN RAISE EXCEPTION 'FAIL 510.11: % assignments listed', v_n; END IF;
    END IF;
    RAISE NOTICE 'ok 510.11 staff assignments add up to at most 100%% per person per day';

    -- 12. payroll: an approved run is split by assignment %; unassigned pay stays unallocated
    SELECT e.expenseid INTO v_eid FROM expense e
    JOIN poultrypayrollruns pr ON pr.poultrypayrollrunid = e.sourceid AND pr.farmid = v_farm
    WHERE e.farmid::text = v_farm AND e.sourcetype = 'Payroll'
      AND EXISTS (SELECT 1 FROM poultrypayrollitems i WHERE i.poultrypayrollrunid = pr.poultrypayrollrunid)
    ORDER BY e.expensedate DESC LIMIT 1;
    IF v_eid IS NOT NULL THEN
        v_sug := fnpoultryadvcost_suggest(v_farm, 'Expense', v_eid, 0);
        IF v_sug ->> 'method' IS DISTINCT FROM 'StaffAssignment' THEN RAISE EXCEPTION 'FAIL 510.12: payroll method %', v_sug ->> 'method'; END IF;
        IF NOT (v_sug ? 'noBasisReason') THEN
            SELECT SUM((l ->> 'amount')::numeric) INTO v_x FROM jsonb_array_elements(v_sug -> 'lines') l;
            SELECT amount INTO v_y FROM expense WHERE expenseid = v_eid;
            IF v_x > v_y + 0.005 THEN RAISE EXCEPTION 'FAIL 510.12: payroll split % exceeds the run %', v_x, v_y; END IF;
        END IF;
        RAISE NOTICE 'ok 510.12 payroll is split by staff assignment only (%)', COALESCE(v_sug ->> 'noBasisReason', (v_sug ->> 'allocated') || ' allocated');
    ELSE
        RAISE NOTICE 'ok 510.12 (no payroll run on this company to test)';
    END IF;

    -- 13. the Standard P&L moved by exactly the four test expenses this check entered, and by nothing the
    --     allocations did (revenue and informational lines identical)
    SELECT COALESCE(SUM(l.amount), 0) INTO v_x FROM sppoultryreport_pllines(v_farm, DATE '2000-01-01', current_date) l
    WHERE NOT l.isinformational AND l.section <> 'Revenue';
    IF v_x - v_plexp <> 100000 + 5000 + 3000 + 9999.99 THEN RAISE EXCEPTION 'FAIL 510.13: P&L expenses moved by % (expected 117999.99)', v_x - v_plexp; END IF;
    SELECT md5(string_agg(l::text, '|' ORDER BY l::text)) INTO v_pl1 FROM sppoultryreport_pllines(v_farm, DATE '2000-01-01', current_date) l
    WHERE l.section = 'Revenue' OR l.isinformational;
    IF v_pl0 IS DISTINCT FROM v_pl1 THEN RAISE EXCEPTION 'FAIL 510.13: revenue or informational P&L lines moved'; END IF;
    RAISE NOTICE 'ok 510.13 the P&L changed only by the test expenses themselves; allocations added nothing';

    RAISE NOTICE 'poultry 510: all checks passed';
END
$$;
ROLLBACK;
