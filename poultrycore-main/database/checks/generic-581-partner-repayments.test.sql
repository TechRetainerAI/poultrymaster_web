-- =============================================================================
-- Checks for 581 (profit distribution repayments + reversals) through the LIVE
-- functions, on a fresh test company. Self-contained: own transaction, ROLLS
-- BACK. Two partners A / B, 50/50 profit and loss.
--
-- First Contract: profit 2,000, 1,000 paid to each, then 1,200 expenses
-- (earned 400, overdistributed 600 each).
--  1 (spec 37) the preview: suggested 600, cash +200, P&L 0, nothing written
--  2 (spec 33/170) A repays 200: net 800, overdistributed 400, cash +200 once,
--    P&L unchanged, original distribution kept, NOT a capital contribution
--  3 (spec 170) A repays 400 more: repaid 600, net 400, overdistributed 0,
--    cash +600 in total; both repayments kept
--  4 a further "overdistribution" repayment is refused (nothing left); a
--    voluntary return without a reason is refused; with a reason it is allowed
--    and restores eligibility exactly once
--  5 (spec 35/36) B has two distributions (First 1,000 + Third 500); one
--    receipt of 1,200 split across both -> ONE cash receipt; each scope gets
--    its own part (First / Third), not General; per-distribution caps hold
--  6 the same requestKey twice -> one repayment, cash once
--  7 (spec 171) Second Contract loss: paid 1,000, loss share -500; full
--    repayment of 1,000 -> overdistributed 0, economic loss 500 remains,
--    eligible 0
--  8 reversing a distribution that has repayments is refused; reversing the
--    repayment restores the overdistribution and takes the cash back out;
--    reversing it twice is refused
--  9 a repayment that a later distribution relied on cannot be reversed
-- 10 Contributions tab / Contribution Summary sources do not see repayments
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c581_company(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := gen_random_uuid()::text;
BEGIN
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, v, p_name, 'c581@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (v, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.c581_project(f text, n text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, n, n || ' contract', 'Contract', 'Active', DATE '2026-01-01') RETURNING genericprojectid;
$$;

CREATE FUNCTION pg_temp.c581_result(f text, acct integer, d date, amt numeric, prj integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer; e integer;
BEGIN
    IF amt > 0 THEN
        INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
        VALUES (f, '581 Service ' || gen_random_uuid(), false, 0, true, 0, amt) RETURNING genericproductid INTO p;
        INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                                  totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
        VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, amt, amt, amt, 0, 'Cash', 0, '581-check')
        RETURNING genericsaleid INTO s;
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
        VALUES (s, f, 'Product', p, '581 sale', 1, amt, 1);
        PERFORM spgenericsale_approve(s, f, '581-check');
        PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', prj), '581-check');
    ELSE
        cat := spgenericexpensecategory_ensurenamed(f, '581 Costs', '581 check');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
        VALUES (f, d::timestamp, cat, '581 cost', -amt, 'NonCash', 'Approved', '581-check', -amt) RETURNING genericexpenseid INTO e;
        PERFORM spgenericproject_attach(f, 'Expense', e, jsonb_build_object('projectId', prj, 'costClass', 'Direct'), '581-check');
    END IF;
END $$;

CREATE FUNCTION pg_temp.c581_pay(f text, partner integer, amt numeric, acct integer, d date, prj integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE e integer;
BEGIN
    e := spgenericpartner_recordmovement(f, partner, 'ProfitDistribution', amt, acct, d::timestamp, 'Bank', NULL, '581 dist', FALSE, NULL, '581-check');
    IF prj IS NOT NULL THEN
        PERFORM spgenericproject_attach(f, 'OwnerEntry', e, jsonb_build_object('projectId', prj, 'costClass', 'Financing'), '581-check');
    END IF;
    PERFORM spgenericpartner_approvemovement(f, e, NULL, '581-check');
    RETURN e;
END $$;

CREATE FUNCTION pg_temp.c581_s(f text, partner integer, prj integer)
RETURNS TABLE(earned numeric, gross numeric, repaid numeric, net numeric, u numeric, o numeric, l numeric, el numeric)
LANGUAGE sql AS $$
    SELECT s.earned, s.grossdistributed, s.repaid, s.netdistributed, s.undistributed, s.overdistributed, s.economicloss, s.eligible
    FROM fngenericpartner_scopes(f, NULL, NULL) s WHERE s.partnerid = partner AND s.projectid IS NOT DISTINCT FROM prj;
$$;
CREATE FUNCTION pg_temp.c581_cash(acct integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct;
$$;
CREATE FUNCTION pg_temp.c581_pnl(f text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(amount), 0) FROM fngenericpartner_dailyresult(f, DATE '2000-01-01', DATE '2100-12-31');
$$;
CREATE FUNCTION pg_temp.c581_repay(f text, partner integer, acct integer, d date, lines jsonb, kind text, reason text, rkey text)
RETURNS integer LANGUAGE sql AS $$
    SELECT spgenericpartner_recordrepayment(f, jsonb_build_object('partnerId', partner, 'cashAccountId', acct, 'date', d,
        'paymentMethod', 'Bank', 'lines', lines, 'kind', kind, 'reason', reason, 'requestKey', rkey), '581-check');
$$;

DO $$
DECLARE
    f text; a integer; b integer; ag integer; acct integer; d date; p1 integer; p2 integer; p3 integer;
    da integer; db integer; db3 integer; da2 integer; r1 integer; r2 integer; r3 integer; rv integer; rb integer; rk integer;
    r record; j jsonb; c0 numeric; pnl0 numeric; n0 bigint; ok boolean; cap0 numeric;
BEGIN
    f := pg_temp.c581_company('581 Repayment Co');
    d := fncompany_businessdate(f);
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '581 Bank', 'Bank', 100000, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '581 Partner A', 'joinedDate', d - 5), '581-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '581 Partner B', 'joinedDate', d - 5), '581-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '581 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d - 5, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 50, 'lossUnits', 50))), '581-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '581-check');
    PERFORM spgenericpartner_recordmovement(f, a, 'Contribution', 10000, acct, (d - 5)::timestamp, 'Bank', NULL, '581 capital', TRUE, NULL, '581-check');
    p1 := pg_temp.c581_project(f, 'C581-FIRST');
    p2 := pg_temp.c581_project(f, 'C581-SECOND');
    p3 := pg_temp.c581_project(f, 'C581-THIRD');
    PERFORM pg_temp.c581_result(f, acct, d, 2000, p1);
    PERFORM pg_temp.c581_result(f, acct, d, 1000, p3);
    da := pg_temp.c581_pay(f, a, 1000, acct, d, p1);
    db := pg_temp.c581_pay(f, b, 1000, acct, d, p1);
    db3 := pg_temp.c581_pay(f, b, 500, acct, d, p3);
    PERFORM pg_temp.c581_result(f, acct, d, -1200, p1);
    PERFORM pg_temp.c581_result(f, acct, d, -1000, p3);   -- Third: earned 0, B paid 500 -> overdistributed 500

    -- 1 -----------------------------------------------------------------------
    n0 := (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = f);
    j := spgenericpartner_repaymentpreview(f, jsonb_build_object('partnerId', a, 'cashAccountId', acct, 'amount', 200));
    IF NOT (j->>'ok')::boolean OR (j->>'suggested')::numeric <> 600 OR (j->>'cashIncrease')::numeric <> 200 OR (j->>'pnlImpact')::numeric <> 0
       OR (j->'scopes'->0->>'overdistributedAfter')::numeric <> 400
       OR (j->'cashAccount'->>'balanceAfter')::numeric <> pg_temp.c581_cash(acct) + 200 THEN
        RAISE EXCEPTION 'FAIL 1: preview %', j;
    END IF;
    IF (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = f) <> n0 THEN RAISE EXCEPTION 'FAIL 1: the preview wrote a row'; END IF;
    RAISE NOTICE 'ok 1  preview: suggested 600, cash +200, P&L 0, overdistributed 600 -> 400, nothing written';

    -- 2 -----------------------------------------------------------------------
    c0 := pg_temp.c581_cash(acct); pnl0 := pg_temp.c581_pnl(f);
    cap0 := (SELECT capitalbalance FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a);
    r1 := pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da, 'amount', 200)), 'Overdistribution', NULL, NULL);
    SELECT * INTO r FROM pg_temp.c581_s(f, a, p1);
    IF (r.earned, r.gross, r.repaid, r.net, r.o) <> (400::numeric, 1000::numeric, 200::numeric, 800::numeric, 400::numeric) THEN
        RAISE EXCEPTION 'FAIL 2: earned % gross % repaid % net % over %', r.earned, r.gross, r.repaid, r.net, r.o;
    END IF;
    IF pg_temp.c581_cash(acct) - c0 <> 200 OR pg_temp.c581_pnl(f) <> pnl0 THEN RAISE EXCEPTION 'FAIL 2: cash % P&L %', pg_temp.c581_cash(acct) - c0, pg_temp.c581_pnl(f) - pnl0; END IF;
    IF (SELECT count(*) FROM genericcashtransactions WHERE farmid = f AND sourceid = r1 AND sourcetype = 'GenericOwnerContribution') <> 1 THEN
        RAISE EXCEPTION 'FAIL 2: not exactly one cash receipt';
    END IF;
    IF (SELECT capitalbalance FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a) <> cap0 THEN
        RAISE EXCEPTION 'FAIL 2: the repayment changed capital';
    END IF;
    IF (SELECT amount FROM genericownercontributiondraws WHERE genericownerentryid = da) <> 1000 THEN RAISE EXCEPTION 'FAIL 2: distribution rewritten'; END IF;
    RAISE NOTICE 'ok 2  partial 200: net 800, overdistributed 400, cash +200 once, P&L and capital unchanged';

    -- 3 -----------------------------------------------------------------------
    r2 := pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da, 'amount', 400)), 'Overdistribution', NULL, NULL);
    SELECT * INTO r FROM pg_temp.c581_s(f, a, p1);
    IF (r.repaid, r.net, r.u, r.o, r.el) <> (600::numeric, 400::numeric, 0::numeric, 0::numeric, 0::numeric) OR pg_temp.c581_cash(acct) - c0 <> 600 THEN
        RAISE EXCEPTION 'FAIL 3: repaid % net % u % over % el %, cash %', r.repaid, r.net, r.u, r.o, r.el, pg_temp.c581_cash(acct) - c0;
    END IF;
    RAISE NOTICE 'ok 3  second 400: repaid 600, net 400, overdistributed 0, cash +600 in total';

    -- 4 -----------------------------------------------------------------------
    ok := false;
    BEGIN PERFORM pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da, 'amount', 100)), 'Overdistribution', NULL, NULL);
    EXCEPTION WHEN raise_exception THEN ok := position('voluntary return' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 4: a repayment above the overdistribution was accepted as one'; END IF;
    ok := false;
    BEGIN PERFORM pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da, 'amount', 100)), 'Voluntary', NULL, NULL);
    EXCEPTION WHEN raise_exception THEN ok := position('reason' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 4: a voluntary return without a reason was accepted'; END IF;
    rv := pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da, 'amount', 100)), 'Voluntary', 'Partner returned extra', NULL);
    SELECT * INTO r FROM pg_temp.c581_s(f, a, p1);
    IF r.u <> 100 OR r.el <> 100 THEN RAISE EXCEPTION 'FAIL 4: after voluntary 100 u % el % (expected 100/100)', r.u, r.el; END IF;
    RAISE NOTICE 'ok 4  excess refused as an overdistribution repayment; voluntary return needs a reason, then restores 100 once';

    -- 5 -----------------------------------------------------------------------
    c0 := pg_temp.c581_cash(acct);
    j := spgenericpartner_repaymentpreview(f, jsonb_build_object('partnerId', b, 'amount', 1200));
    IF (j->>'suggested')::numeric <> 1100 THEN RAISE EXCEPTION 'FAIL 5: suggested % (expected 600 + 500 = 1100)', j->>'suggested'; END IF;
    ok := false;
    BEGIN PERFORM pg_temp.c581_repay(f, b, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', db3, 'amount', 600)), 'Voluntary', 'too much', NULL);
    EXCEPTION WHEN raise_exception THEN ok := position('still unrepaid' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 5: repaying more than a distribution was accepted'; END IF;
    rb := pg_temp.c581_repay(f, b, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', db, 'amount', 600),
                                                             jsonb_build_object('distributionEntryId', db3, 'amount', 500)), 'Overdistribution', NULL, NULL);
    IF pg_temp.c581_cash(acct) - c0 <> 1100
       OR (SELECT count(*) FROM genericcashtransactions WHERE farmid = f AND sourceid = rb AND sourcetype = 'GenericOwnerContribution') <> 1 THEN
        RAISE EXCEPTION 'FAIL 5: cash % (expected one receipt of 1100)', pg_temp.c581_cash(acct) - c0;
    END IF;
    IF (SELECT repaid FROM pg_temp.c581_s(f, b, p1)) <> 600 OR (SELECT repaid FROM pg_temp.c581_s(f, b, p3)) <> 500
       OR COALESCE((SELECT repaid FROM pg_temp.c581_s(f, b, NULL)), 0) <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: scope attribution First % Third % General %', (SELECT repaid FROM pg_temp.c581_s(f, b, p1)),
            (SELECT repaid FROM pg_temp.c581_s(f, b, p3)), (SELECT repaid FROM pg_temp.c581_s(f, b, NULL));
    END IF;
    RAISE NOTICE 'ok 5  one receipt of 1,100 across two distributions: First 600, Third 500, General 0; caps held';

    -- 6 -----------------------------------------------------------------------
    PERFORM pg_temp.c581_result(f, acct, d, 2000, p2);
    da2 := pg_temp.c581_pay(f, a, 1000, acct, d, p2);
    PERFORM pg_temp.c581_pay(f, b, 1000, acct, d, p2);
    PERFORM pg_temp.c581_result(f, acct, d, -3000, p2);
    c0 := pg_temp.c581_cash(acct);
    rk := pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da2, 'amount', 300)), 'Overdistribution', NULL, '581-key-1');
    IF pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da2, 'amount', 300)), 'Overdistribution', NULL, '581-key-1') <> rk
       OR pg_temp.c581_cash(acct) - c0 <> 300 THEN
        RAISE EXCEPTION 'FAIL 6: a retried request posted twice (cash %)', pg_temp.c581_cash(acct) - c0;
    END IF;
    RAISE NOTICE 'ok 6  the same requestKey twice: one repayment, cash +300 once';

    -- 7 -----------------------------------------------------------------------
    r3 := pg_temp.c581_repay(f, a, acct, d, jsonb_build_array(jsonb_build_object('distributionEntryId', da2, 'amount', 700)), 'Overdistribution', NULL, NULL);
    SELECT * INTO r FROM pg_temp.c581_s(f, a, p2);
    IF (r.earned, r.net, r.o, r.l, r.el) <> (-500::numeric, 0::numeric, 0::numeric, 500::numeric, 0::numeric) THEN
        RAISE EXCEPTION 'FAIL 7: earned % net % over % loss % el % (expected -500/0/0/500/0)', r.earned, r.net, r.o, r.l, r.el;
    END IF;
    RAISE NOTICE 'ok 7  loss-making Second Contract fully repaid: overdistributed 0, economic loss 500 remains, eligible 0';

    -- 8 -----------------------------------------------------------------------
    ok := false;
    BEGIN PERFORM spgenericownerentry_reverse(f, da2, 'wrong', '581-check');
    EXCEPTION WHEN raise_exception THEN ok := position('Reverse those repayments first' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 8: a distribution with repayments was reversed'; END IF;
    c0 := pg_temp.c581_cash(acct);
    PERFORM spgenericpartner_reverserepayment(f, r3, 'Recorded twice', '581-check');
    SELECT * INTO r FROM pg_temp.c581_s(f, a, p2);
    IF r.o <> 700 OR pg_temp.c581_cash(acct) - c0 <> -700 THEN
        RAISE EXCEPTION 'FAIL 8: after reversal over % cash % (expected 700 / -700)', r.o, pg_temp.c581_cash(acct) - c0;
    END IF;
    ok := false;
    BEGIN PERFORM spgenericpartner_reverserepayment(f, r3, 'again', '581-check');
    EXCEPTION WHEN raise_exception THEN ok := position('already been reversed' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 8: a repayment was reversed twice'; END IF;
    IF (SELECT status FROM genericownercontributiondraws WHERE genericownerentryid = r3) <> 'Reversed' THEN RAISE EXCEPTION 'FAIL 8: history lost'; END IF;
    RAISE NOTICE 'ok 8  distribution with repayments not reversible; repayment reversal restores 700 overdistributed, cash -700; no double reversal';

    -- 9 -----------------------------------------------------------------------
    -- A's First Contract undistributed is 100 (voluntary return): pay it out, then try to reverse that return
    PERFORM pg_temp.c581_pay(f, a, 100, acct, d, p1);
    ok := false;
    BEGIN PERFORM spgenericpartner_reverserepayment(f, rv, 'test', '581-check');
    EXCEPTION WHEN raise_exception THEN ok := position('paid after this repayment' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 9: a repayment a later distribution relied on was reversed'; END IF;
    RAISE NOTICE 'ok 9  a repayment later relied on by a distribution cannot be reversed';

    -- 10 ----------------------------------------------------------------------
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(spgenericpartner_movements(f, 'all', NULL, NULL, NULL, 'in')) x
               WHERE x->>'movement' <> 'Contribution') THEN
        RAISE EXCEPTION 'FAIL 10: the contributions list shows a repayment';
    END IF;
    IF (SELECT contributed FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a) <> 10000 THEN
        RAISE EXCEPTION 'FAIL 10: contributed % (expected 10000: repayments are not capital)', (SELECT contributed FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a);
    END IF;
    RAISE NOTICE 'ok 10 repayments never appear as contributions';

    RAISE NOTICE 'generic 581: all checks passed';
END $$;

ROLLBACK;
