-- =============================================================================
-- Checks for 567 (partner profit-sharing modes, one calculation, eligibility
-- enforced) through the LIVE partnership / sale / distribution functions, on
-- two fresh test companies. Self-contained: own transaction, ROLLS BACK.
--
-- Spec scenario: A 100,000 / B 60,000 / C 40,000 capital, profit 50/30/20;
-- revenue 350,000 - costs 230,000 = 120,000 profit (60,000 on each of 2 days).
--
-- AUTOMATIC (company 1)
--  1 no allocation run: estimated shares 60,000 / 36,000 / 24,000 = eligible;
--    financial interest 160,000 / 96,000 / 64,000 (320,000)
--  2 distributions A 20,000 (direct) + B 10,000 (distribution run, paid):
--    eligible 40,000 / 26,000 / 24,000; interest 290,000; cash -30,000 once;
--    operating P&L still 120,000
--  3 a profit distribution above eligible is refused; a Drawing (advance)
--    with a reason is still allowed
--  4 the calculation and its reads move no money
-- FORMAL (company 2, formal from the start)
--  5 before any allocation: estimated 120,000, eligible 0, a distribution is
--    refused
--  6 allocation of day 1 (60,000) approved: approved 30,000 / 18,000 / 12,000;
--    no cash moved
--  7 distributions A 20,000 + B 10,000: eligible 10,000 / 8,000 / 12,000 =
--    30,000; estimated undistributed 90,000; formal 30,000; unallocated 60,000
--  8 a distribution run above eligible is refused at approval
--  9 day 1 profit falls by 10,000 after approval: drift -10,000 shown, the
--    approved run untouched, formal eligibility reduced by the overstatement
-- 10 switch to AUTOMATIC: eligible = estimated - distributed (80,000), never
--    estimated + approved; preview = result; no cash moved
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c567_company(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := gen_random_uuid()::text;
BEGIN
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, v, p_name, 'c567@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships) VALUES (v, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.c567_setup(f text, d0 date) RETURNS integer[] LANGUAGE plpgsql AS $$
DECLARE a integer; b integer; c integer; ag integer; acct integer;
BEGIN
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '567 Bank', 'Bank', 0, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '567 Partner A', 'joinedDate', d0), '567-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '567 Partner B', 'joinedDate', d0), '567-check');
    c := spgenericpartner_save(f, NULL, jsonb_build_object('name', '567 Partner C', 'joinedDate', d0), '567-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '567 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d0, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 30, 'lossUnits', 30),
            jsonb_build_object('partnerId', c, 'profitUnits', 20, 'lossUnits', 20))), '567-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '567-check');
    PERFORM spgenericpartner_recordmovement(f, a, 'Contribution', 100000, acct, d0::timestamp, 'Bank', NULL, '567 capital', TRUE, NULL, '567-check');
    PERFORM spgenericpartner_recordmovement(f, b, 'Contribution', 60000, acct, d0::timestamp, 'Bank', NULL, '567 capital', TRUE, NULL, '567-check');
    PERFORM spgenericpartner_recordmovement(f, c, 'Contribution', 40000, acct, d0::timestamp, 'Bank', NULL, '567 capital', TRUE, NULL, '567-check');
    RETURN ARRAY[a, b, c, acct];
END $$;

-- one day of trading: revenue 175,000, costs 115,000 (COGS-like 100,000 + other 15,000)
CREATE FUNCTION pg_temp.c567_trade(f text, acct integer, d date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer;
BEGIN
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
    VALUES (f, '567 Service ' || d, false, 0, true, 0, 175000) RETURNING genericproductid INTO p;
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, 175000, 175000, 175000, 0, 'Cash', 0, '567-check')
    RETURNING genericsaleid INTO s;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (s, f, 'Product', p, '567 sale', 1, 175000, 1);
    PERFORM spgenericsale_approve(s, f, '567-check');
    cat := spgenericexpensecategory_ensurenamed(f, '567 Costs', '567 check');
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
    VALUES (f, d::timestamp, cat, '567 cost of goods', 100000, 'NonCash', 'Approved', '567-check', 100000),
           (f, d::timestamp, cat, '567 other costs',    15000, 'NonCash', 'Approved', '567-check', 15000);
END $$;

CREATE FUNCTION pg_temp.c567_s(f text, p integer) RETURNS record LANGUAGE sql AS $$
    SELECT s.estimated, s.approved, s.distributed, s.eligible, s.estimatedundistributed, s.formalundistributed, s.unallocated, s.drift
    FROM fngenericpartner_sharing(f, 'all', NULL, NULL, NULL) s WHERE s.partnerid = p;
$$;
CREATE FUNCTION pg_temp.c567_sum(f text, col text) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE v numeric;
BEGIN
    EXECUTE format('SELECT COALESCE(SUM(%I), 0) FROM fngenericpartner_sharing($1, ''all'', NULL, NULL, NULL)', col) INTO v USING f;
    RETURN v;
END $$;
CREATE FUNCTION pg_temp.c567_el(f text, p integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT s.eligible FROM fngenericpartner_sharing(f, 'all', NULL, NULL, NULL) s WHERE s.partnerid = p;
$$;
CREATE FUNCTION pg_temp.c567_capital(f text, p integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT capitalbalance FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = p;
$$;
CREATE FUNCTION pg_temp.c567_cash(acct integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct;
$$;
CREATE FUNCTION pg_temp.c567_net(f text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(amount), 0) FROM fngenericpartner_dailyresult(f, DATE '2000-01-01', DATE '2100-12-31');
$$;

DO $$
DECLARE
    f text; g text; ids integer[]; a integer; b integer; c integer; acct integer;
    d0 date; d1 date; d2 date; ok boolean; v numeric; cash0 numeric; cash1 numeric; n0 integer; n1 integer;
    dist integer; alloc integer; j jsonb;
BEGIN
    -- ===================================================== AUTOMATIC ========
    f := pg_temp.c567_company('567 Automatic Co');
    d2 := fncompany_businessdate(f); d1 := d2 - 1; d0 := d2 - 2;
    ids := pg_temp.c567_setup(f, d0); a := ids[1]; b := ids[2]; c := ids[3]; acct := ids[4];
    PERFORM pg_temp.c567_trade(f, acct, d1);
    PERFORM pg_temp.c567_trade(f, acct, d2);
    IF pg_temp.c567_net(f) <> 120000 THEN RAISE EXCEPTION 'FAIL 0: test P&L is % (expected 120000)', pg_temp.c567_net(f); END IF;
    IF fngenericpartner_mode(f) <> 'AUTOMATIC' THEN RAISE EXCEPTION 'FAIL 0: default mode is not AUTOMATIC'; END IF;

    -- 1 -----------------------------------------------------------------------
    IF pg_temp.c567_el(f, a) <> 60000 OR pg_temp.c567_el(f, b) <> 36000 OR pg_temp.c567_el(f, c) <> 24000 THEN
        RAISE EXCEPTION 'FAIL 1: eligible % / % / % (expected 60000 / 36000 / 24000)',
            pg_temp.c567_el(f, a), pg_temp.c567_el(f, b), pg_temp.c567_el(f, c);
    END IF;
    IF pg_temp.c567_sum(f, 'estimated') <> 120000 OR pg_temp.c567_sum(f, 'approved') <> 0 THEN
        RAISE EXCEPTION 'FAIL 1: estimated % approved %', pg_temp.c567_sum(f, 'estimated'), pg_temp.c567_sum(f, 'approved');
    END IF;
    v := (SELECT SUM(pg_temp.c567_capital(f, x) + s.estimatedundistributed)
          FROM unnest(ARRAY[a, b, c]) x JOIN fngenericpartner_sharing(f) s ON s.partnerid = x);
    IF v <> 320000 OR pg_temp.c567_capital(f, a) + 60000 <> 160000 THEN RAISE EXCEPTION 'FAIL 1: financial interest % (expected 320000)', v; END IF;
    RAISE NOTICE 'ok 1  automatic, no allocation: 60,000 / 36,000 / 24,000 eligible; interest 320,000';

    -- 2 -----------------------------------------------------------------------
    cash0 := pg_temp.c567_cash(acct);
    PERFORM spgenericpartner_recordmovement(f, a, 'ProfitDistribution', 20000, acct, d2::timestamp, 'Bank', NULL, '567 dist', TRUE, NULL, '567-check');
    dist := spgenericpartner_createdistribution(f, jsonb_build_object('cashAccountId', acct, 'payDate', d2, 'paymentMethod', 'Bank',
        'lines', jsonb_build_array(jsonb_build_object('partnerId', b, 'amount', 10000))), '567-check');
    PERFORM spgenericpartner_approvedistribution(f, dist, '{}'::jsonb, '567-check');
    PERFORM spgenericpartner_paydistribution(f, dist, NULL, d2, '567-check');
    cash1 := pg_temp.c567_cash(acct);
    IF cash0 - cash1 <> 30000 THEN RAISE EXCEPTION 'FAIL 2: cash moved % (expected 30000 once)', cash0 - cash1; END IF;
    IF pg_temp.c567_el(f, a) <> 40000 OR pg_temp.c567_el(f, b) <> 26000 OR pg_temp.c567_el(f, c) <> 24000 THEN
        RAISE EXCEPTION 'FAIL 2: eligible % / % / % (expected 40000 / 26000 / 24000)',
            pg_temp.c567_el(f, a), pg_temp.c567_el(f, b), pg_temp.c567_el(f, c);
    END IF;
    v := (SELECT SUM(pg_temp.c567_capital(f, x) + s.estimatedundistributed)
          FROM unnest(ARRAY[a, b, c]) x JOIN fngenericpartner_sharing(f) s ON s.partnerid = x);
    IF v <> 290000 OR pg_temp.c567_net(f) <> 120000 THEN RAISE EXCEPTION 'FAIL 2: interest % (expected 290000), P&L %', v, pg_temp.c567_net(f); END IF;
    RAISE NOTICE 'ok 2  distributions 20,000 + 10,000: eligible 40,000 / 26,000 / 24,000, interest 290,000, cash -30,000 once, P&L 120,000';

    -- 3 -----------------------------------------------------------------------
    ok := false;
    BEGIN
        PERFORM spgenericpartner_recordmovement(f, c, 'ProfitDistribution', 50000, acct, d2::timestamp, 'Bank', NULL, '567 too much', TRUE, 'owner said so', '567-check');
    EXCEPTION WHEN raise_exception THEN ok := position('Only 24,000.00' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 3: a profit distribution above eligible (even with a reason) was accepted'; END IF;
    PERFORM spgenericpartner_recordmovement(f, c, 'Drawing', 30000, acct, d2::timestamp, 'Bank', NULL, '567 advance', TRUE, 'Advance agreed', '567-check');
    -- 580: eligibility never goes below 0; the signed deficit is "undistributed"
    IF pg_temp.c567_el(f, c) <> 0 OR (SELECT undistributed FROM fngenericpartner_sharing(f) WHERE partnerid = c) <> -6000 THEN
        RAISE EXCEPTION 'FAIL 3: after a 30,000 drawing C eligible % undistributed % (expected 0 / -6000)', pg_temp.c567_el(f, c),
            (SELECT undistributed FROM fngenericpartner_sharing(f) WHERE partnerid = c);
    END IF;
    RAISE NOTICE 'ok 3  distribution above eligible refused; a Drawing (advance) with a reason allowed (C undistributed -6,000, eligible 0)';

    -- 4 -----------------------------------------------------------------------
    SELECT count(*) INTO n0 FROM genericcashtransactions WHERE farmid = f;
    j := spgenericpartner_sharing(f); j := spgenericpartner_sharingmodepreview(f, 'FORMAL');
    SELECT count(*) INTO n1 FROM genericcashtransactions WHERE farmid = f;
    IF n0 <> n1 OR (j->'partners') IS NULL THEN RAISE EXCEPTION 'FAIL 4: reading shares wrote % cash rows', n1 - n0; END IF;
    RAISE NOTICE 'ok 4  the calculation is read-only (no cash or ledger rows)';

    -- ======================================================= FORMAL =========
    g := pg_temp.c567_company('567 Formal Co');
    ids := pg_temp.c567_setup(g, d0); a := ids[1]; b := ids[2]; c := ids[3]; acct := ids[4];
    INSERT INTO genericpartnersharingmodes (farmid, mode, effectivefrom, reason, setby) VALUES (g, 'FORMAL', d0, '567 formal from the start', '567-check');
    PERFORM pg_temp.c567_trade(g, acct, d1);
    PERFORM pg_temp.c567_trade(g, acct, d2);

    -- 5 -----------------------------------------------------------------------
    IF pg_temp.c567_sum(g, 'estimated') <> 120000 OR pg_temp.c567_sum(g, 'eligible') <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: estimated % eligible % (expected 120000 / 0)', pg_temp.c567_sum(g, 'estimated'), pg_temp.c567_sum(g, 'eligible');
    END IF;
    ok := false;
    BEGIN
        PERFORM spgenericpartner_recordmovement(g, a, 'ProfitDistribution', 1000, acct, d2::timestamp, 'Bank', NULL, '567', TRUE, NULL, '567-check');
    EXCEPTION WHEN raise_exception THEN ok := position('approve a profit allocation' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 5: formal mode paid unapproved profit'; END IF;
    RAISE NOTICE 'ok 5  formal, nothing approved: estimated 120,000, eligible 0, distribution refused';

    -- 6 -----------------------------------------------------------------------
    cash0 := pg_temp.c567_cash(acct);
    alloc := spgenericpartner_createallocation(g, jsonb_build_object('scope', 'Company', 'from', d1, 'to', d1), '567-check');
    PERFORM spgenericpartner_approveallocation(g, alloc, (SELECT previewhash FROM genericpartnerallocations WHERE genericpartnerallocationid = alloc), '567-check');
    IF (SELECT approved FROM fngenericpartner_sharing(g) WHERE partnerid = a) <> 30000
       OR (SELECT approved FROM fngenericpartner_sharing(g) WHERE partnerid = b) <> 18000
       OR (SELECT approved FROM fngenericpartner_sharing(g) WHERE partnerid = c) <> 12000
       OR pg_temp.c567_cash(acct) <> cash0 THEN
        RAISE EXCEPTION 'FAIL 6: approved % / % / %, cash moved %', (SELECT approved FROM fngenericpartner_sharing(g) WHERE partnerid = a),
            (SELECT approved FROM fngenericpartner_sharing(g) WHERE partnerid = b), (SELECT approved FROM fngenericpartner_sharing(g) WHERE partnerid = c),
            pg_temp.c567_cash(acct) - cash0;
    END IF;
    RAISE NOTICE 'ok 6  allocation of 60,000 approved: 30,000 / 18,000 / 12,000, no cash moved';

    -- 7 -----------------------------------------------------------------------
    PERFORM spgenericpartner_recordmovement(g, a, 'ProfitDistribution', 20000, acct, d2::timestamp, 'Bank', NULL, '567', TRUE, NULL, '567-check');
    PERFORM spgenericpartner_recordmovement(g, b, 'ProfitDistribution', 10000, acct, d2::timestamp, 'Bank', NULL, '567', TRUE, NULL, '567-check');
    IF pg_temp.c567_el(g, a) <> 10000 OR pg_temp.c567_el(g, b) <> 8000 OR pg_temp.c567_el(g, c) <> 12000 THEN
        RAISE EXCEPTION 'FAIL 7: eligible % / % / % (expected 10000 / 8000 / 12000)', pg_temp.c567_el(g, a), pg_temp.c567_el(g, b), pg_temp.c567_el(g, c);
    END IF;
    IF pg_temp.c567_sum(g, 'estimatedundistributed') <> 90000 OR pg_temp.c567_sum(g, 'formalundistributed') <> 30000
       OR pg_temp.c567_sum(g, 'unallocated') <> 60000 THEN
        RAISE EXCEPTION 'FAIL 7: estimated undistributed % formal % unallocated % (expected 90000 / 30000 / 60000)',
            pg_temp.c567_sum(g, 'estimatedundistributed'), pg_temp.c567_sum(g, 'formalundistributed'), pg_temp.c567_sum(g, 'unallocated');
    END IF;
    RAISE NOTICE 'ok 7  formal: eligible 10,000 / 8,000 / 12,000 = 30,000; undistributed 90,000 estimated / 30,000 approved; 60,000 unallocated';

    -- 8 -----------------------------------------------------------------------
    dist := spgenericpartner_createdistribution(g, jsonb_build_object('cashAccountId', acct, 'payDate', d2,
        'lines', jsonb_build_array(jsonb_build_object('partnerId', c, 'amount', 15000, 'excessReason', 'please'))), '567-check');
    ok := false;
    BEGIN PERFORM spgenericpartner_approvedistribution(g, dist, jsonb_build_object(c::text, 'please'), '567-check');
    EXCEPTION WHEN raise_exception THEN ok := position('more than the profit eligible' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 8: a distribution run above eligible was approved'; END IF;
    RAISE NOTICE 'ok 8  distribution run above eligible refused at approval (no reason override)';

    -- 9 -----------------------------------------------------------------------
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
    VALUES (g, d1::timestamp, spgenericexpensecategory_ensurenamed(g, '567 Costs', '567 check'), '567 late cost', 10000, 'NonCash', 'Approved', '567-check', 10000);
    IF pg_temp.c567_sum(g, 'drift') <> -10000 OR pg_temp.c567_sum(g, 'approved') <> 60000 THEN
        RAISE EXCEPTION 'FAIL 9: drift % approved % (expected -10000 / 60000)', pg_temp.c567_sum(g, 'drift'), pg_temp.c567_sum(g, 'approved');
    END IF;
    IF pg_temp.c567_el(g, a) <> 5000 OR pg_temp.c567_el(g, c) <> 10000 THEN
        RAISE EXCEPTION 'FAIL 9: eligible A % C % (expected 5000 / 10000: overstatement held back)', pg_temp.c567_el(g, a), pg_temp.c567_el(g, c);
    END IF;
    RAISE NOTICE 'ok 9  profit fell 10,000 after approval: drift -10,000 shown, run kept, formal eligibility reduced';

    -- 10 ----------------------------------------------------------------------
    j := spgenericpartner_sharingmodepreview(g, 'AUTOMATIC');
    cash0 := pg_temp.c567_cash(acct);
    PERFORM spgenericpartner_setsharingmode(g, 'AUTOMATIC', '567 check switch', '567-check');
    IF fngenericpartner_mode(g) <> 'AUTOMATIC' OR pg_temp.c567_cash(acct) <> cash0 THEN RAISE EXCEPTION 'FAIL 10: switch failed or moved cash'; END IF;
    -- estimated is now 110,000 (the late cost): A 55,000 - 20,000 = 35,000 ...
    IF pg_temp.c567_el(g, a) <> 35000 OR pg_temp.c567_el(g, b) <> 23000 OR pg_temp.c567_el(g, c) <> 22000 THEN
        RAISE EXCEPTION 'FAIL 10: eligible % / % / % (expected 35000 / 23000 / 22000)', pg_temp.c567_el(g, a), pg_temp.c567_el(g, b), pg_temp.c567_el(g, c);
    END IF;
    IF pg_temp.c567_sum(g, 'eligible') <> 80000 THEN RAISE EXCEPTION 'FAIL 10: total eligible % (expected 80000, never estimated + approved)', pg_temp.c567_sum(g, 'eligible'); END IF;
    IF (SELECT SUM((x->>'eligibleAfter')::numeric) FROM jsonb_array_elements(j->'partners') x) <> 80000 THEN
        RAISE EXCEPTION 'FAIL 10: the preview said % (the switch gave 80000)', (SELECT SUM((x->>'eligibleAfter')::numeric) FROM jsonb_array_elements(j->'partners') x);
    END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_setsharingmode(g, 'FORMAL', NULL, '567-check');
    EXCEPTION WHEN raise_exception THEN ok := position('reason' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 10: a mode change without a reason was accepted'; END IF;
    RAISE NOTICE 'ok 10 switched to automatic: eligible 80,000 = estimated - distributed (not + approved); preview matched; no cash';

    RAISE NOTICE 'generic 567: all checks passed';
END $$;

ROLLBACK;
