-- =============================================================================
-- Checks for 582 (repayment requests as a tracked obligation, cross-scope
-- offsets) through the LIVE functions on a fresh company. ROLLS BACK.
-- Partners A / B 50/50.  First: A overdistributed 600.  Second: A
-- overdistributed 1,000 (loss).  Third: A eligible 2,000.
--  1 (spec 47) a request moves nothing: no cash, owner money, P&L or
--    eligibility; asking for more than is overdistributed needs an
--    authorisation reference
--  2 status rules: Acknowledged; back to Draft refused; Authorized needs a
--    supporting reference
--  3 (spec 84) profit recovers but the AUTHORISED obligation is not cancelled
--    by it: undistributed +200, obligation 600, eligible 0
--  4 a repayment linked to the request settles it: Repaid, outstanding 0,
--    eligible 800; Resolve then closes it; a closed request cannot reopen
--  5 overdue requests raise one derived alert; Cancel needs a reason
--  6 (spec 94) offsets: refused by default; refused when an agreement forbids
--    them; allowed: Third -> Second 1,000 = Second overdistributed 0, Third
--    eligible 1,000, cash / P&L / owner money unchanged; above eligible refused
--  7 reversing the offset restores both scopes; twice is refused
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c582_project(f text, n text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, n, n || ' contract', 'Contract', 'Active', DATE '2026-01-01') RETURNING genericprojectid;
$$;

CREATE FUNCTION pg_temp.c582_result(f text, acct integer, d date, amt numeric, prj integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer; e integer;
BEGIN
    IF amt > 0 THEN
        INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
        VALUES (f, '582 Service ' || gen_random_uuid(), false, 0, true, 0, amt) RETURNING genericproductid INTO p;
        INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                                  totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
        VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, amt, amt, amt, 0, 'Cash', 0, '582-check')
        RETURNING genericsaleid INTO s;
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
        VALUES (s, f, 'Product', p, '582 sale', 1, amt, 1);
        PERFORM spgenericsale_approve(s, f, '582-check');
        PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', prj), '582-check');
    ELSE
        cat := spgenericexpensecategory_ensurenamed(f, '582 Costs', '582 check');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
        VALUES (f, d::timestamp, cat, '582 cost', -amt, 'NonCash', 'Approved', '582-check', -amt) RETURNING genericexpenseid INTO e;
        PERFORM spgenericproject_attach(f, 'Expense', e, jsonb_build_object('projectId', prj, 'costClass', 'Direct'), '582-check');
    END IF;
END $$;

CREATE FUNCTION pg_temp.c582_pay(f text, partner integer, amt numeric, acct integer, d date, prj integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE e integer;
BEGIN
    e := spgenericpartner_recordmovement(f, partner, 'ProfitDistribution', amt, acct, d::timestamp, 'Bank', NULL, '582 dist', FALSE, NULL, '582-check');
    PERFORM spgenericproject_attach(f, 'OwnerEntry', e, jsonb_build_object('projectId', prj, 'costClass', 'Financing'), '582-check');
    PERFORM spgenericpartner_approvemovement(f, e, NULL, '582-check');
    RETURN e;
END $$;

CREATE FUNCTION pg_temp.c582_s(f text, partner integer, prj integer)
RETURNS TABLE(u numeric, o numeric, obl numeric, asked numeric, el numeric)
LANGUAGE sql AS $$
    SELECT s.undistributed, s.overdistributed, s.obligation, s.requested, s.eligible
    FROM fngenericpartner_scopes(f, NULL, NULL) s WHERE s.partnerid = partner AND s.projectid IS NOT DISTINCT FROM prj;
$$;
CREATE FUNCTION pg_temp.c582_money(f text) RETURNS text LANGUAGE sql AS $$
    SELECT (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = f) || '/'
        || (SELECT count(*) FROM genericcashtransactions WHERE farmid = f) || '/'
        || (SELECT COALESCE(SUM(currentbalance), 0) FROM genericcashaccounts WHERE farmid = f) || '/'
        || (SELECT COALESCE(SUM(amount), 0) FROM fngenericpartner_dailyresult(f, DATE '2000-01-01', DATE '2100-12-31'));
$$;
CREATE FUNCTION pg_temp.c582_req(f text, id integer) RETURNS jsonb LANGUAGE sql AS $$
    SELECT fngenericpartner_requestjson(r) FROM genericpartnerrecoveryrequests r WHERE r.genericpartnerrecoveryrequestid = id;
$$;

DO $$
DECLARE
    f text; a integer; b integer; ag integer; acct integer; d date; p1 integer; p2 integer; p3 integer;
    da integer; rq integer; rq2 integer; rp integer; ofs integer; m0 text; r record; j jsonb; ok boolean;
BEGIN
    f := gen_random_uuid()::text;
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, f, '582 Recovery Co', 'c582@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (f, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    d := fncompany_businessdate(f);
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '582 Bank', 'Bank', 100000, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '582 Partner A', 'joinedDate', d - 20), '582-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '582 Partner B', 'joinedDate', d - 20), '582-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '582 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d - 20, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 50, 'lossUnits', 50))), '582-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '582-check');
    p1 := pg_temp.c582_project(f, 'C582-FIRST');
    p2 := pg_temp.c582_project(f, 'C582-SECOND');
    p3 := pg_temp.c582_project(f, 'C582-THIRD');
    PERFORM pg_temp.c582_result(f, acct, d, 2000, p1);
    da := pg_temp.c582_pay(f, a, 1000, acct, d, p1);
    PERFORM pg_temp.c582_pay(f, b, 1000, acct, d, p1);
    PERFORM pg_temp.c582_result(f, acct, d, -1200, p1);
    PERFORM pg_temp.c582_result(f, acct, d, 2000, p2);
    PERFORM pg_temp.c582_pay(f, a, 1000, acct, d, p2);
    PERFORM pg_temp.c582_result(f, acct, d, -3000, p2);
    PERFORM pg_temp.c582_result(f, acct, d, 4000, p3);

    -- 1 -----------------------------------------------------------------------
    m0 := pg_temp.c582_money(f);
    rq := spgenericpartner_saverecoveryrequest(f, NULL, jsonb_build_object('partnerId', a, 'projectId', p1, 'amount', 600,
        'reason', 'Costs revised after payout', 'distributions', jsonb_build_array(da), 'requestKey', '582-r1'), '582-check');
    IF spgenericpartner_saverecoveryrequest(f, NULL, jsonb_build_object('partnerId', a, 'projectId', p1, 'amount', 600,
        'reason', 'x', 'requestKey', '582-r1'), '582-check') <> rq THEN RAISE EXCEPTION 'FAIL 1: retried request created twice'; END IF;
    SELECT * INTO r FROM pg_temp.c582_s(f, a, p1);
    IF pg_temp.c582_money(f) <> m0 OR r.o <> 600 OR r.asked <> 600 OR r.obl <> 0 OR r.el <> 0 THEN
        RAISE EXCEPTION 'FAIL 1: money % -> %, over % asked % obligation % el %', m0, pg_temp.c582_money(f), r.o, r.asked, r.obl, r.el;
    END IF;
    IF pg_temp.c582_req(f, rq)->>'number' <> 'RCV-0001' OR pg_temp.c582_req(f, rq)->>'displayStatus' <> 'Requested' THEN
        RAISE EXCEPTION 'FAIL 1: request %', pg_temp.c582_req(f, rq);
    END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_saverecoveryrequest(f, NULL, jsonb_build_object('partnerId', a, 'projectId', p1, 'amount', 700, 'reason', 'x'), '582-check');
    EXCEPTION WHEN raise_exception THEN ok := position('authorisation reference' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 1: a request above the overdistribution was accepted without authority'; END IF;
    RAISE NOTICE 'ok 1  request RCV-0001 for 600: no cash, owner money or P&L; eligibility unchanged; excess needs an authorisation reference';

    -- 2 -----------------------------------------------------------------------
    PERFORM spgenericpartner_setrequeststatus(f, rq, 'Acknowledged', NULL, NULL, '582-check');
    ok := false;
    BEGIN PERFORM spgenericpartner_setrequeststatus(f, rq, 'Draft', NULL, NULL, '582-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 2: acknowledged -> draft accepted'; END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_setrequeststatus(f, rq, 'Authorized', 'Agreed', NULL, '582-check');
    EXCEPTION WHEN raise_exception THEN ok := position('agreement clause' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 2: authorised without a supporting reference'; END IF;
    PERFORM spgenericpartner_setrequeststatus(f, rq, 'Authorized', 'Partners meeting 7 Dec', 'Agreement clause 9.2', '582-check');
    IF (SELECT obl FROM pg_temp.c582_s(f, a, p1)) <> 600 THEN RAISE EXCEPTION 'FAIL 2: authorised obligation not 600'; END IF;
    RAISE NOTICE 'ok 2  acknowledged; draft refused; authorised only with a reference, obligation 600';

    -- 3 -----------------------------------------------------------------------
    PERFORM pg_temp.c582_result(f, acct, d, 1600, p1);     -- A earned 400 -> 1,200
    SELECT * INTO r FROM pg_temp.c582_s(f, a, p1);
    IF (r.u, r.o, r.obl, r.el) <> (200::numeric, 0::numeric, 600::numeric, 0::numeric)
       OR (SELECT status FROM genericpartnerrecoveryrequests WHERE genericpartnerrecoveryrequestid = rq) <> 'Authorized' THEN
        RAISE EXCEPTION 'FAIL 3: u % over % obligation % el % (expected 200/0/600/0, still Authorized)', r.u, r.o, r.obl, r.el;
    END IF;
    RAISE NOTICE 'ok 3  profit recovered (+200 undistributed) but the authorised obligation stands: eligible 0';

    -- 4 -----------------------------------------------------------------------
    j := spgenericpartner_repaymentpreview(f, jsonb_build_object('partnerId', a, 'recoveryRequestId', rq));
    IF NOT (j->>'ok')::boolean OR (j->>'suggested')::numeric <> 600 THEN RAISE EXCEPTION 'FAIL 4: preview %', j; END IF;
    rp := spgenericpartner_recordrepayment(f, jsonb_build_object('partnerId', a, 'recoveryRequestId', rq, 'cashAccountId', acct,
        'date', d, 'paymentMethod', 'Bank', 'lines', jsonb_build_array(jsonb_build_object('distributionEntryId', da, 'amount', 600))), '582-check');
    j := pg_temp.c582_req(f, rq);
    SELECT * INTO r FROM pg_temp.c582_s(f, a, p1);
    IF j->>'displayStatus' <> 'Repaid' OR (j->>'outstanding')::numeric <> 0 OR r.obl <> 0 OR r.el <> 800 THEN
        RAISE EXCEPTION 'FAIL 4: request % / % outstanding, obligation % el %', j->>'displayStatus', j->>'outstanding', r.obl, r.el;
    END IF;
    PERFORM spgenericpartner_setrequeststatus(f, rq, 'Resolved', 'Repaid in full', NULL, '582-check');
    ok := false;
    BEGIN PERFORM spgenericpartner_setrequeststatus(f, rq, 'Authorized', 'again', 'x', '582-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 4: a resolved request reopened'; END IF;
    RAISE NOTICE 'ok 4  linked repayment settles it: Repaid, outstanding 0, eligible 800; resolved stays closed';

    -- 5 -----------------------------------------------------------------------
    rq2 := spgenericpartner_saverecoveryrequest(f, NULL, jsonb_build_object('partnerId', a, 'projectId', p2, 'amount', 1000,
        'reason', 'Second Contract loss', 'requestDate', d - 10, 'dueDate', d - 1), '582-check');
    IF (SELECT count(*) FROM fngenericpartner_alerts(f) x WHERE x.kind = 'request-overdue') <> 1 THEN RAISE EXCEPTION 'FAIL 5: overdue alert count'; END IF;
    IF NOT (pg_temp.c582_req(f, rq2)->>'overdue')::boolean THEN RAISE EXCEPTION 'FAIL 5: not shown as overdue'; END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_setrequeststatus(f, rq2, 'Cancelled', NULL, NULL, '582-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 5: cancelled without a reason'; END IF;
    PERFORM spgenericpartner_setrequeststatus(f, rq2, 'Cancelled', 'Will use an offset', NULL, '582-check');
    IF EXISTS (SELECT 1 FROM fngenericpartner_alerts(f) x WHERE x.kind = 'request-overdue') THEN RAISE EXCEPTION 'FAIL 5: cancelled request still alerts'; END IF;
    RAISE NOTICE 'ok 5  overdue request: one alert; cancel needs a reason, then the alert goes';

    -- 6 -----------------------------------------------------------------------
    m0 := pg_temp.c582_money(f);
    ok := false;
    BEGIN PERFORM spgenericpartner_recordoffset(f, jsonb_build_object('partnerId', a, 'sourceProjectId', p3, 'destProjectId', p2, 'amount', 1000, 'reason', 'x'), '582-check');
    EXCEPTION WHEN raise_exception THEN ok := position('not permitted' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 6: offset allowed by default'; END IF;
    INSERT INTO genericpartnerdistributionpolicy (farmid, basis, allowoffsets, effectivefrom, reason, setby) VALUES (f, 'INDEPENDENT', TRUE, d, '582', '582-check');
    UPDATE genericpartneragreements SET allowoffsets = FALSE WHERE genericpartneragreementid = ag;
    ok := false;
    BEGIN PERFORM spgenericpartner_recordoffset(f, jsonb_build_object('partnerId', a, 'sourceProjectId', p3, 'destProjectId', p2, 'amount', 1000, 'reason', 'x'), '582-check');
    EXCEPTION WHEN raise_exception THEN ok := position('not permitted' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 6: offset allowed although the agreement forbids it'; END IF;
    UPDATE genericpartneragreements SET allowoffsets = NULL WHERE genericpartneragreementid = ag;
    ok := false;
    BEGIN PERFORM spgenericpartner_recordoffset(f, jsonb_build_object('partnerId', a, 'sourceProjectId', p1, 'destProjectId', p2, 'amount', 1000, 'reason', 'x'), '582-check');
    EXCEPTION WHEN raise_exception THEN ok := position('eligible earnings' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 6: offset above source eligibility accepted'; END IF;
    ofs := spgenericpartner_recordoffset(f, jsonb_build_object('partnerId', a, 'sourceProjectId', p3, 'destProjectId', p2, 'amount', 1000,
        'reason', 'Third Contract earnings cover Second', 'authorizationRef', 'Partners meeting'), '582-check');
    IF (SELECT o FROM pg_temp.c582_s(f, a, p2)) <> 0 OR (SELECT el FROM pg_temp.c582_s(f, a, p3)) <> 1000 OR pg_temp.c582_money(f) <> m0 THEN
        RAISE EXCEPTION 'FAIL 6: Second over % Third el % money % -> %', (SELECT o FROM pg_temp.c582_s(f, a, p2)), (SELECT el FROM pg_temp.c582_s(f, a, p3)), m0, pg_temp.c582_money(f);
    END IF;
    RAISE NOTICE 'ok 6  offsets off by default / forbidden by agreement / capped by eligibility; Third -> Second 1,000: no cash, P&L or owner money';

    -- 7 -----------------------------------------------------------------------
    PERFORM spgenericpartner_reverseoffset(f, ofs, 'Entered against the wrong contract', '582-check');
    IF (SELECT o FROM pg_temp.c582_s(f, a, p2)) <> 1000 OR (SELECT el FROM pg_temp.c582_s(f, a, p3)) <> 2000 THEN RAISE EXCEPTION 'FAIL 7: reversal did not restore'; END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_reverseoffset(f, ofs, 'again', '582-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 7: reversed twice'; END IF;
    RAISE NOTICE 'ok 7  offset reversal restores Second 1,000 overdistributed / Third 2,000 eligible; no double reversal';

    RAISE NOTICE 'generic 582: all checks passed';
END $$;

ROLLBACK;
