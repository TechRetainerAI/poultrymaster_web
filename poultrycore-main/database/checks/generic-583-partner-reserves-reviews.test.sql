-- =============================================================================
-- Checks for 583 (distribution policy, reserves, financial review) through the
-- LIVE functions on a fresh company. ROLLS BACK. Partners A / B 50/50.
--  1 (spec 61) company reserve 20%: First Contract 2,000 -> A earned 1,000,
--    reserve 200, eligible 800; 900 refused, 800 paid
--  2 (spec 62/63) costs of 200 later: earned 900, net 800, undistributed 100,
--    reserve 180 -> reserve SHORTFALL 80, overdistributed 0 (reported
--    separately, as an info alert, never as overdistribution)
--  3 precedence, never added together: project NONE beats company 20%;
--    project 10% -> reserve 10% (not 30%); an approved agreement's terms
--    cannot be changed, a draft's can
--  4 (spec 74) Completion-only project: eligible 0 until reviewed
--  5 review: open checklist blocks unless acknowledged; once settled, eligible
--    = undistributed; a second review is refused
--  6 a cost after the review raises one 'review-changed' alert; reopen (with a
--    reason) removes it and restricts again
--  7 policy: an unchanged save adds no row; a back-dated change is refused;
--    every change is audited
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c583_project(f text, n text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, n, n || ' contract', 'Contract', 'Active', DATE '2026-01-01') RETURNING genericprojectid;
$$;

CREATE FUNCTION pg_temp.c583_result(f text, acct integer, d date, amt numeric, prj integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer; e integer;
BEGIN
    IF amt > 0 THEN
        INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
        VALUES (f, '583 Service ' || gen_random_uuid(), false, 0, true, 0, amt) RETURNING genericproductid INTO p;
        INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                                  totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
        VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, amt, amt, amt, 0, 'Cash', 0, '583-check')
        RETURNING genericsaleid INTO s;
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
        VALUES (s, f, 'Product', p, '583 sale', 1, amt, 1);
        PERFORM spgenericsale_approve(s, f, '583-check');
        PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', prj), '583-check');
    ELSE
        cat := spgenericexpensecategory_ensurenamed(f, '583 Costs', '583 check');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
        VALUES (f, d::timestamp, cat, '583 cost', -amt, 'NonCash', 'Approved', '583-check', -amt) RETURNING genericexpenseid INTO e;
        PERFORM spgenericproject_attach(f, 'Expense', e, jsonb_build_object('projectId', prj, 'costClass', 'Direct'), '583-check');
    END IF;
END $$;

CREATE FUNCTION pg_temp.c583_pay(f text, partner integer, amt numeric, acct integer, d date, prj integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE e integer;
BEGIN
    e := spgenericpartner_recordmovement(f, partner, 'ProfitDistribution', amt, acct, d::timestamp, 'Bank', NULL, '583 dist', FALSE, NULL, '583-check');
    PERFORM spgenericproject_attach(f, 'OwnerEntry', e, jsonb_build_object('projectId', prj, 'costClass', 'Financing'), '583-check');
    PERFORM spgenericpartner_approvemovement(f, e, NULL, '583-check');
    RETURN e;
END $$;

CREATE FUNCTION pg_temp.c583_s(f text, partner integer, prj integer)
RETURNS TABLE(earned numeric, u numeric, o numeric, res numeric, sf numeric, el numeric, src text, restr text)
LANGUAGE sql AS $$
    SELECT s.earned, s.undistributed, s.overdistributed, s.reserverequired, s.reserveshortfall, s.eligible, s.reservesource, s.restriction
    FROM fngenericpartner_scopes(f, NULL, NULL) s WHERE s.partnerid = partner AND s.projectid IS NOT DISTINCT FROM prj;
$$;

DO $$
DECLARE
    f text; a integer; b integer; ag integer; ag2 integer; acct integer; d date; p1 integer; p2 integer; p3 integer;
    r record; ok boolean; v integer; n bigint; j jsonb;
BEGIN
    f := gen_random_uuid()::text;
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, f, '583 Reserve Co', 'c583@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (f, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    d := fncompany_businessdate(f);
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '583 Bank', 'Bank', 100000, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '583 Partner A', 'joinedDate', d - 20), '583-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '583 Partner B', 'joinedDate', d - 20), '583-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '583 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d - 20, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 50, 'lossUnits', 50))), '583-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '583-check');
    p1 := pg_temp.c583_project(f, 'C583-FIRST');
    p2 := pg_temp.c583_project(f, 'C583-SECOND');
    p3 := pg_temp.c583_project(f, 'C583-THIRD');

    -- 1 -----------------------------------------------------------------------
    PERFORM spgenericpartner_setpolicy(f, jsonb_build_object('reserveMode', 'PERCENT', 'reservePct', 20, 'reason', 'Keep 20% back'), '583-check');
    PERFORM pg_temp.c583_result(f, acct, d, 2000, p1);
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p1);
    IF (r.earned, r.res, r.el, r.src) <> (1000::numeric, 200::numeric, 800::numeric, 'Company'::text) THEN
        RAISE EXCEPTION 'FAIL 1: earned % reserve % el % source %', r.earned, r.res, r.el, r.src;
    END IF;
    ok := false;
    BEGIN PERFORM pg_temp.c583_pay(f, a, 900, acct, d, p1);
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 1: payment into the reserve accepted'; END IF;
    PERFORM pg_temp.c583_pay(f, a, 800, acct, d, p1);
    RAISE NOTICE 'ok 1  company reserve 20%%: earned 1,000, reserve 200, eligible 800; 900 refused, 800 paid';

    -- 2 -----------------------------------------------------------------------
    PERFORM pg_temp.c583_result(f, acct, d, -200, p1);
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p1);
    IF (r.earned, r.u, r.res, r.sf, r.o, r.el) <> (900::numeric, 100::numeric, 180::numeric, 80::numeric, 0::numeric, 0::numeric) THEN
        RAISE EXCEPTION 'FAIL 2: earned % u % reserve % shortfall % over % el %', r.earned, r.u, r.res, r.sf, r.o, r.el;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM fngenericpartner_alerts(f) x WHERE x.kind = 'reserve-shortfall' AND x.partnerid = a AND x.amount = 80)
       OR EXISTS (SELECT 1 FROM fngenericpartner_alerts(f) x WHERE x.kind = 'overdistributed') THEN
        RAISE EXCEPTION 'FAIL 2: alerts wrong';
    END IF;
    RAISE NOTICE 'ok 2  costs later: reserve shortfall 80, overdistributed 0 (separate, info alert only)';

    -- 3 -----------------------------------------------------------------------
    PERFORM pg_temp.c583_result(f, acct, d, 2000, p2);
    PERFORM spgenericpartner_setprojectreserve(f, p2, 'NONE', NULL, 'No reserve on this job', '583-check');
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p2);
    IF (r.res, r.el, r.src) <> (0::numeric, 1000::numeric, 'Project'::text) THEN RAISE EXCEPTION 'FAIL 3a: reserve % el % src %', r.res, r.el, r.src; END IF;
    PERFORM spgenericpartner_setprojectreserve(f, p2, 'PERCENT', 10, 'Small retention', '583-check');
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p2);
    IF (r.res, r.el) <> (100::numeric, 900::numeric) THEN RAISE EXCEPTION 'FAIL 3b: reserve % el % (expected 100/900, not 30%%)', r.res, r.el; END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_setagreementterms(f, ag, jsonb_build_object('reserveMode', 'PERCENT', 'reservePct', 50), '583-check');
    EXCEPTION WHEN raise_exception THEN ok := position('binding' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 3c: an approved agreement''s terms changed'; END IF;
    ag2 := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '583 Draft', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d, 'lines', jsonb_build_array(jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 50, 'lossUnits', 50))), '583-check');
    PERFORM spgenericpartner_setagreementterms(f, ag2, jsonb_build_object('reserveMode', 'PERCENT', 'reservePct', 50, 'allowOffsets', false), '583-check');
    IF (SELECT reservepct FROM genericpartneragreements WHERE genericpartneragreementid = ag2) <> 50 THEN RAISE EXCEPTION 'FAIL 3d: draft terms not saved'; END IF;
    RAISE NOTICE 'ok 3  project NONE / 10%% replaces company 20%% (never 30%%); approved agreement terms locked, draft editable';

    -- 4 -----------------------------------------------------------------------
    PERFORM pg_temp.c583_result(f, acct, d, 3000, p3);
    PERFORM spgenericpartner_setprojectreserve(f, p3, 'COMPLETION', NULL, 'Pay only when the job is closed', '583-check');
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p3);
    IF (r.earned, r.res, r.el, r.restr) <> (1500::numeric, 1500::numeric, 0::numeric, 'completion'::text) THEN
        RAISE EXCEPTION 'FAIL 4: earned % reserve % el % restriction %', r.earned, r.res, r.el, r.restr;
    END IF;
    RAISE NOTICE 'ok 4  completion-only: earned 1,500, eligible 0 until reviewed';

    -- 5 -----------------------------------------------------------------------
    INSERT INTO genericpartnerrecoveryrequests (farmid, requestnumber, genericpartnerid, genericprojectid, amount, requestdate, reason, status)
    VALUES (f, 'RCV-0583', a, p3, 1, d, 'open item for the checklist', 'Requested');
    ok := false;
    BEGIN PERFORM spgenericpartner_reviewscope(f, p3, '{}'::jsonb, '583-check');
    EXCEPTION WHEN raise_exception THEN ok := position('checklist' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 5: review with an open checklist item accepted'; END IF;
    v := spgenericpartner_reviewscope(f, p3, jsonb_build_object('acknowledgeOpen', true, 'notes', 'Job closed'), '583-check');
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p3);
    IF (r.res, r.el) <> (0::numeric, 1500::numeric) THEN RAISE EXCEPTION 'FAIL 5: after review reserve % el %', r.res, r.el; END IF;
    IF (SELECT (snapshot->>'netResult')::numeric FROM genericpartnerscopereviews WHERE genericpartnerscopereviewid = v) <> 3000 THEN
        RAISE EXCEPTION 'FAIL 5: snapshot result';
    END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_reviewscope(f, p3, jsonb_build_object('acknowledgeOpen', true), '583-check');
    EXCEPTION WHEN raise_exception THEN ok := position('already reviewed' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 5: reviewed twice'; END IF;
    RAISE NOTICE 'ok 5  open checklist blocks unless acknowledged; settled review frees 1,500; no second review';

    -- 6 -----------------------------------------------------------------------
    PERFORM pg_temp.c583_result(f, acct, d, -400, p3);
    IF (SELECT count(*) FROM fngenericpartner_alerts(f) x WHERE x.kind = 'review-changed' AND x.projectid = p3) <> 1 THEN
        RAISE EXCEPTION 'FAIL 6: review-changed alert missing';
    END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_reopenreview(f, p3, '', '583-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 6: reopened without a reason'; END IF;
    PERFORM spgenericpartner_reopenreview(f, p3, 'Late supplier invoice', '583-check');
    SELECT * INTO r FROM pg_temp.c583_s(f, a, p3);
    IF r.el <> 0 OR EXISTS (SELECT 1 FROM fngenericpartner_alerts(f) x WHERE x.kind = 'review-changed') THEN
        RAISE EXCEPTION 'FAIL 6: after reopen el % or alert remains', r.el;
    END IF;
    RAISE NOTICE 'ok 6  cost after review: one alert; reopen needs a reason, clears it, restricts again';

    -- 7 -----------------------------------------------------------------------
    n := (SELECT count(*) FROM genericpartnerdistributionpolicy WHERE farmid = f);
    PERFORM spgenericpartner_setpolicy(f, jsonb_build_object('reserveMode', 'PERCENT', 'reservePct', 20, 'reason', 'same'), '583-check');
    IF (SELECT count(*) FROM genericpartnerdistributionpolicy WHERE farmid = f) <> n THEN RAISE EXCEPTION 'FAIL 7: unchanged save added a row'; END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_setpolicy(f, jsonb_build_object('basis', 'CONSOLIDATED', 'effectiveFrom', d - 30, 'reason', 'x'), '583-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 7: back-dated policy accepted'; END IF;
    j := spgenericpartner_policyhistory(f);
    IF j->'current'->>'reserveMode' <> 'PERCENT' OR jsonb_array_length(j->'projects') <> 3 THEN RAISE EXCEPTION 'FAIL 7: history %', j; END IF;
    IF (SELECT count(*) FROM genericpartnerauditlog WHERE farmid = f
        AND action IN ('DistributionPolicyChanged', 'ProjectReserveChanged', 'FinancialReviewCompleted', 'FinancialReviewReopened')) <> 6 THEN
        RAISE EXCEPTION 'FAIL 7: audit rows %', (SELECT count(*) FROM genericpartnerauditlog WHERE farmid = f
            AND action IN ('DistributionPolicyChanged', 'ProjectReserveChanged', 'FinancialReviewCompleted', 'FinancialReviewReopened'));
    END IF;
    RAISE NOTICE 'ok 7  unchanged save is a no-op; back-dating refused; policy, reserve and review changes audited';

    RAISE NOTICE 'generic 583: all checks passed';
END $$;

ROLLBACK;
