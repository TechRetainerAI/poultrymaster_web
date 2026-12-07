-- =============================================================================
-- Checks for 580 (partner overdistribution calculation, per scope, enforced)
-- through the LIVE partnership / sale / expense / project functions, on fresh
-- test companies. Self-contained: own transaction, ROLLS BACK.
--
-- Two partners A / B sharing profit and loss 50/50 (company agreement,
-- inherited by every contract).
--  1 (spec 14) First Contract profit 2,000; 1,000 paid to each from it:
--    earned 1,000, net 1,000, undistributed 0, overdistributed 0, eligible 0
--  2 (spec 15) +1,200 expenses: earned 400, undistributed -600,
--    overdistributed 600 each (1,200 total), eligible 0; NO row written by the
--    detection (owner money, cash, allocations unchanged); distributions kept
--  3 (spec 25/169) profit recovers 300 / 300 / 1,000 (per partner +150, +150,
--    +500... as company profit): undistributed -300, 0, +500; eligible 0, 0,
--    500; no recovery rows; history not deducted twice
--  4 (spec 16/171) Second Contract profit 2,000, 1,000 paid each, then 3,000
--    expenses: loss share -500, overdistributed 1,000, economic loss 500,
--    deficit 1,500 (not 1,500 "overdistributed")
--  5 (spec 20) a loss with no distribution is NOT overdistributed
--  6 (spec 51/172) Third Contract profit 4,000 (2,000 each), no distributions:
--    eligible 2,000 each, untouched by Second Contract's deficit (INDEPENDENT);
--    a payment tagged to Second Contract is refused with the overdistribution
--    message; one tagged to Third Contract is accepted
--  7 CONSOLIDATED (opt-in): the partner's company capacity caps Third
--    Contract; a payment above it is refused; P&L unchanged by everything
--  8 Formal mode (spec 135): approved 1,000, paid 1,000, revised 400 ->
--    approved stays 1,000, overdistributed 600, eligible 0
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c580_company(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := gen_random_uuid()::text;
BEGIN
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, v, p_name, 'c580@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (v, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.c580_setup(f text, d0 date) RETURNS integer[] LANGUAGE plpgsql AS $$
DECLARE a integer; b integer; ag integer; acct integer;
BEGIN
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '580 Bank', 'Bank', 100000, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '580 Partner A', 'joinedDate', d0), '580-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '580 Partner B', 'joinedDate', d0), '580-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '580 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d0, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 50, 'lossUnits', 50))), '580-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '580-check');
    PERFORM spgenericpartner_recordmovement(f, a, 'Contribution', 10000, acct, d0::timestamp, 'Bank', NULL, '580 capital', TRUE, NULL, '580-check');
    PERFORM spgenericpartner_recordmovement(f, b, 'Contribution', 10000, acct, d0::timestamp, 'Bank', NULL, '580 capital', TRUE, NULL, '580-check');
    RETURN ARRAY[a, b, acct];
END $$;

CREATE FUNCTION pg_temp.c580_project(f text, n text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, n, n || ' contract', 'Contract', 'Active', DATE '2026-01-01') RETURNING genericprojectid;
$$;

-- profit (+) as a sale, or cost (-) as an expense, tagged to a project
CREATE FUNCTION pg_temp.c580_result(f text, acct integer, d date, amt numeric, prj integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer; e integer;
BEGIN
    IF amt > 0 THEN
        INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
        VALUES (f, '580 Service ' || gen_random_uuid(), false, 0, true, 0, amt) RETURNING genericproductid INTO p;
        INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                                  totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
        VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, amt, amt, amt, 0, 'Cash', 0, '580-check')
        RETURNING genericsaleid INTO s;
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
        VALUES (s, f, 'Product', p, '580 sale', 1, amt, 1);
        PERFORM spgenericsale_approve(s, f, '580-check');
        PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', prj), '580-check');
    ELSE
        cat := spgenericexpensecategory_ensurenamed(f, '580 Costs', '580 check');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
        VALUES (f, d::timestamp, cat, '580 cost', -amt, 'NonCash', 'Approved', '580-check', -amt) RETURNING genericexpenseid INTO e;
        PERFORM spgenericproject_attach(f, 'Expense', e, jsonb_build_object('projectId', prj, 'costClass', 'Direct'), '580-check');
    END IF;
END $$;

-- a profit distribution tagged to a project (record draft -> tag -> approve, as the API does)
CREATE FUNCTION pg_temp.c580_pay(f text, partner integer, amt numeric, acct integer, d date, prj integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE e integer;
BEGIN
    e := spgenericpartner_recordmovement(f, partner, 'ProfitDistribution', amt, acct, d::timestamp, 'Bank', NULL, '580 dist', FALSE, NULL, '580-check');
    IF prj IS NOT NULL THEN
        PERFORM spgenericproject_attach(f, 'OwnerEntry', e, jsonb_build_object('projectId', prj, 'costClass', 'Financing'), '580-check');
    END IF;
    PERFORM spgenericpartner_approvemovement(f, e, NULL, '580-check');
    RETURN e;
END $$;

CREATE FUNCTION pg_temp.c580_s(f text, partner integer, prj integer)
RETURNS TABLE(earned numeric, net numeric, u numeric, o numeric, l numeric, def numeric, el numeric)
LANGUAGE sql AS $$
    SELECT s.earned, s.netdistributed, s.undistributed, s.overdistributed, s.economicloss, s.deficit, s.eligible
    FROM fngenericpartner_scopes(f, NULL, NULL) s WHERE s.partnerid = partner AND s.projectid IS NOT DISTINCT FROM prj;
$$;
CREATE FUNCTION pg_temp.c580_rows(f text) RETURNS bigint LANGUAGE sql AS $$
    SELECT (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = f)
         + (SELECT count(*) FROM genericcashtransactions WHERE farmid = f)
         + (SELECT count(*) FROM genericpartnerallocations WHERE farmid = f)
         + (SELECT count(*) FROM genericpartneradjustments WHERE farmid = f);
$$;
CREATE FUNCTION pg_temp.c580_net(f text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(amount), 0) FROM fngenericpartner_dailyresult(f, DATE '2000-01-01', DATE '2100-12-31');
$$;

DO $$
DECLARE
    f text; ids integer[]; a integer; b integer; acct integer; d date;
    p1 integer; p2 integer; p3 integer; r record; n0 bigint; ok boolean; v numeric; e integer; pnl numeric;
BEGIN
    f := pg_temp.c580_company('580 Overdistribution Co');
    d := fncompany_businessdate(f);
    ids := pg_temp.c580_setup(f, d - 5); a := ids[1]; b := ids[2]; acct := ids[3];
    p1 := pg_temp.c580_project(f, 'C580-FIRST');
    p2 := pg_temp.c580_project(f, 'C580-SECOND');
    p3 := pg_temp.c580_project(f, 'C580-THIRD');
    IF (fngenericpartner_policy(f)).basis <> 'INDEPENDENT' THEN RAISE EXCEPTION 'FAIL 0: default basis is not INDEPENDENT'; END IF;

    -- 1 -----------------------------------------------------------------------
    PERFORM pg_temp.c580_result(f, acct, d, 2000, p1);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p1);
    IF r.earned <> 1000 OR r.el <> 1000 THEN RAISE EXCEPTION 'FAIL 1: before paying earned % eligible % (expected 1000/1000)', r.earned, r.el; END IF;
    PERFORM pg_temp.c580_pay(f, a, 1000, acct, d, p1);
    PERFORM pg_temp.c580_pay(f, b, 1000, acct, d, p1);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p1);
    IF (r.earned, r.net, r.u, r.o, r.el) <> (1000::numeric, 1000::numeric, 0::numeric, 0::numeric, 0::numeric) THEN
        RAISE EXCEPTION 'FAIL 1: earned % net % undistributed % over % eligible %', r.earned, r.net, r.u, r.o, r.el;
    END IF;
    RAISE NOTICE 'ok 1  First Contract 2,000 profit, 1,000 paid each: undistributed 0, overdistributed 0, eligible 0';

    -- 2 -----------------------------------------------------------------------
    PERFORM pg_temp.c580_result(f, acct, d, -1200, p1);
    n0 := pg_temp.c580_rows(f);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p1);
    IF (r.earned, r.net, r.u, r.o, r.el) <> (400::numeric, 1000::numeric, -600::numeric, 600::numeric, 0::numeric) THEN
        RAISE EXCEPTION 'FAIL 2: earned % net % undistributed % over % eligible % (expected 400/1000/-600/600/0)', r.earned, r.net, r.u, r.o, r.el;
    END IF;
    v := (SELECT SUM(s.overdistributed) FROM fngenericpartner_scopes(f) s WHERE s.projectid = p1);
    IF v <> 1200 THEN RAISE EXCEPTION 'FAIL 2: total overdistributed % (expected 1200)', v; END IF;
    PERFORM spgenericpartner_recovery(f, 'all', NULL, NULL);
    IF pg_temp.c580_rows(f) <> n0 THEN RAISE EXCEPTION 'FAIL 2: detecting the overdistribution wrote % rows', pg_temp.c580_rows(f) - n0; END IF;
    IF (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = f AND partnermovement = 'ProfitDistribution' AND status = 'Posted') <> 2 THEN
        RAISE EXCEPTION 'FAIL 2: original distributions changed';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM fngenericpartner_alerts(f) x WHERE x.kind = 'overdistributed' AND x.partnerid = a AND x.projectid = p1 AND x.amount = 600) THEN
        RAISE EXCEPTION 'FAIL 2: no overdistribution alert for A on First Contract';
    END IF;
    RAISE NOTICE 'ok 2  +1,200 expenses: earned 400, undistributed -600, overdistributed 600 each (1,200), eligible 0; nothing written';

    -- 3 -----------------------------------------------------------------------
    PERFORM pg_temp.c580_result(f, acct, d, 600, p1);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p1);
    IF (r.earned, r.u, r.el) <> (700::numeric, -300::numeric, 0::numeric) THEN RAISE EXCEPTION 'FAIL 3a: earned % u % el %', r.earned, r.u, r.el; END IF;
    PERFORM pg_temp.c580_result(f, acct, d, 600, p1);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p1);
    IF (r.earned, r.u, r.o, r.el) <> (1000::numeric, 0::numeric, 0::numeric, 0::numeric) THEN RAISE EXCEPTION 'FAIL 3b: earned % u % o % el %', r.earned, r.u, r.o, r.el; END IF;
    PERFORM pg_temp.c580_result(f, acct, d, 1000, p1);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p1);
    IF (r.earned, r.net, r.u, r.el) <> (1500::numeric, 1000::numeric, 500::numeric, 500::numeric) THEN
        RAISE EXCEPTION 'FAIL 3c: earned % net % u % el % (expected 1500/1000/500/500: history not deducted twice)', r.earned, r.net, r.u, r.el;
    END IF;
    IF (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = f AND partnermovement = 'DistributionRepayment') <> 0
       OR EXISTS (SELECT 1 FROM genericpartneradjustments WHERE farmid = f) THEN
        RAISE EXCEPTION 'FAIL 3: recovery through future earnings wrote a row';
    END IF;
    RAISE NOTICE 'ok 3  recovery through future earnings: -600 -> -300 -> 0 -> +500, eligible 0 / 0 / 500, no rows written';

    -- 4 -----------------------------------------------------------------------
    PERFORM pg_temp.c580_result(f, acct, d, 2000, p2);
    PERFORM pg_temp.c580_pay(f, a, 1000, acct, d, p2);
    PERFORM pg_temp.c580_pay(f, b, 1000, acct, d, p2);
    PERFORM pg_temp.c580_result(f, acct, d, -3000, p2);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p2);
    IF (r.earned, r.net, r.o, r.l, r.def, r.el) <> (-500::numeric, 1000::numeric, 1000::numeric, 500::numeric, 1500::numeric, 0::numeric) THEN
        RAISE EXCEPTION 'FAIL 4: earned % net % over % loss % deficit % el % (expected -500/1000/1000/500/1500/0)', r.earned, r.net, r.o, r.l, r.def, r.el;
    END IF;
    RAISE NOTICE 'ok 4  Second Contract becomes a loss: loss share -500, overdistributed 1,000, economic loss 500, deficit 1,500';

    -- 5 -----------------------------------------------------------------------
    PERFORM pg_temp.c580_result(f, acct, d, -800, NULL);   -- General: a loss, nothing ever paid from it
    SELECT * INTO r FROM pg_temp.c580_s(f, a, NULL);
    IF (r.earned, r.o, r.l, r.el) <> (-400::numeric, 0::numeric, 400::numeric, 0::numeric) THEN
        RAISE EXCEPTION 'FAIL 5: General earned % over % loss % el % (expected -400/0/400/0)', r.earned, r.o, r.l, r.el;
    END IF;
    RAISE NOTICE 'ok 5  a loss with no distribution: economic loss 400, overdistributed 0';

    -- 6 -----------------------------------------------------------------------
    PERFORM pg_temp.c580_result(f, acct, d, 4000, p3);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p3);
    IF r.el <> 2000 THEN RAISE EXCEPTION 'FAIL 6: Third Contract eligible % (expected 2000, independent of Second Contract)', r.el; END IF;
    ok := false;
    BEGIN
        PERFORM pg_temp.c580_pay(f, a, 100, acct, d, p2);
    EXCEPTION WHEN raise_exception THEN
        ok := position('more profit from it than their current calculated earnings support' in SQLERRM) > 0;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 6: a payment from the overdistributed Second Contract was accepted (or the message is wrong)'; END IF;
    e := pg_temp.c580_pay(f, a, 1500, acct, d, p3);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p3);
    IF r.el <> 500 THEN RAISE EXCEPTION 'FAIL 6: Third Contract eligible after 1,500 paid % (expected 500)', r.el; END IF;
    RAISE NOTICE 'ok 6  independent: Third Contract eligible 2,000 despite Second''s deficit; Second refused, Third paid';

    -- 7 -----------------------------------------------------------------------
    pnl := pg_temp.c580_net(f);
    INSERT INTO genericpartnerdistributionpolicy (farmid, basis, effectivefrom, reason, setby) VALUES (f, 'CONSOLIDATED', d, '580 check', '580-check');
    -- A: General -400, First +500, Second -1,500, Third +500 => capacity 0
    v := (SELECT MAX(s.capacity) FROM fngenericpartner_scopes(f) s WHERE s.partnerid = a);
    SELECT * INTO r FROM pg_temp.c580_s(f, a, p3);
    IF v <> 0 OR r.el <> 0 THEN RAISE EXCEPTION 'FAIL 7: consolidated capacity % Third eligible % (expected 0/0)', v, r.el; END IF;
    ok := false;
    BEGIN
        PERFORM pg_temp.c580_pay(f, a, 100, acct, d, p3);
    EXCEPTION WHEN raise_exception THEN ok := TRUE;
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 7: consolidated capacity did not stop a payment'; END IF;
    IF pg_temp.c580_net(f) <> pnl THEN RAISE EXCEPTION 'FAIL 7: P&L moved'; END IF;
    RAISE NOTICE 'ok 7  consolidated: capacity 0 caps Third Contract, payment refused; P&L unchanged';

    -- 8 -----------------------------------------------------------------------
    f := pg_temp.c580_company('580 Formal Co');
    d := fncompany_businessdate(f);
    ids := pg_temp.c580_setup(f, d - 5); a := ids[1]; b := ids[2]; acct := ids[3];
    INSERT INTO genericpartnersharingmodes (farmid, mode, effectivefrom, reason, setby) VALUES (f, 'FORMAL', d - 5, '580 formal', '580-check');
    PERFORM pg_temp.c580_result(f, acct, d - 1, 2000, NULL);
    e := spgenericpartner_createallocation(f, jsonb_build_object('scope', 'Company', 'from', d - 1, 'to', d - 1), '580-check');
    PERFORM spgenericpartner_approveallocation(f, e, (SELECT previewhash FROM genericpartnerallocations WHERE genericpartnerallocationid = e), '580-check');
    PERFORM pg_temp.c580_pay(f, a, 1000, acct, d, NULL);
    PERFORM pg_temp.c580_result(f, acct, d - 1, -1200, NULL);    -- the approved day's profit falls
    SELECT s.approved, s.earned, s.overdistributed, s.eligible INTO r FROM fngenericpartner_scopes(f) s WHERE s.partnerid = a AND s.projectid IS NULL;
    IF r.approved <> 1000 OR r.earned <> 400 OR r.overdistributed <> 600 OR r.eligible <> 0 THEN
        RAISE EXCEPTION 'FAIL 8: approved % earned % over % eligible % (expected 1000/400/600/0)', r.approved, r.earned, r.overdistributed, r.eligible;
    END IF;
    RAISE NOTICE 'ok 8  formal: approved 1,000 kept, revised 400, overdistributed 600, eligible 0';

    RAISE NOTICE 'generic 580: all checks passed';
END $$;

ROLLBACK;
