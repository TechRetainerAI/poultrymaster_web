-- =============================================================================
-- Checks for 586 (partner profit shared on the NET result per scope; shared
-- company capacity under Consolidated; scope summary; four-section statement;
-- allocation runs Formal-only) through the LIVE partnership / sale / expense /
-- project functions, on fresh test companies. Self-contained: own
-- transaction, ROLLS BACK.
--
--  1 (spec 5/6) A 60/50, B 40/50. Monday +100,000, Tuesday -80,000 (General):
--    A 12,000, B 8,000 (not 20,000 / 0); positions profit 12,000, loss 0;
--    statement lists no calculated rows; a window on Tuesday only reports the
--    movement 12,000 - 60,000 without re-splitting; reconciliation difference 0
--  2 break-even: a further -20,000 brings both shares to 0
--  3 (spec 13/23/67) five scopes First +150,000, Second +100,000, Third
--    -200,000, Fourth -100,000, General -50,000; company -100,000:
--    Automatic + Independent: profitable 250,000, losses -350,000, eligible
--    250,000, reconciliation difference 0; partner A combined -25,000 yet
--    eligible 150,000 (spec 39)
--  4 (spec 35) A paid 10,000 from First: First share 90,000, distributed
--    10,000, remaining 80,000
--  5 Automatic + Consolidated: same P&L and shares, eligible 0, a payment
--    from First refused with the company-wide message; P&L unchanged
--  6 (spec 26/36/64/67) Formal + Independent (fresh company, same scopes):
--    eligible 0 before approval; First Contract preview 150,000 -> A 90,000 /
--    B 60,000 although the company is at -100,000; approved; eligible 150,000;
--    cash unchanged; an overlapping All Projects run leaves First out
--  7 Formal + Consolidated: approved First stays 150,000, eligible 0
--  8 (spec 20) limited company capacity 30,000 shared: A paid 25,000; B
--    refused 10,000 by the company capacity although B's own scopes allow it
--  9 (spec 31) Automatic: a new allocation run is refused
-- 10 (spec 7) MONTHLY settlement: +100,000 last month, -80,000 this month ->
--    A 60,000 - 40,000 = 20,000 (CUMULATIVE would give 12,000)
-- 11 (spec 14) an expense split 50/50 across two contracts counts half in each
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c586_company(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := gen_random_uuid()::text;
BEGIN
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, v, p_name, 'c586@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (v, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.c586_acct(f text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '586 Bank', 'Bank', 1000000, true) RETURNING genericcashaccountid;
$$;

CREATE FUNCTION pg_temp.c586_partner(f text, n text, d0 date) RETURNS integer LANGUAGE sql AS $$
    SELECT spgenericpartner_save(f, NULL, jsonb_build_object('name', n, 'joinedDate', d0), '586-check');
$$;

-- an approved agreement; pa/la = A's profit/loss units, pb/lb = B's (0 = not a party)
CREATE FUNCTION pg_temp.c586_agreement(f text, prj integer, a integer, pa numeric, la numeric, b integer, pb numeric, lb numeric,
                                       d0 date, period text DEFAULT NULL) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE ag integer; ln jsonb := '[]'::jsonb;
BEGIN
    IF pa > 0 OR la > 0 THEN ln := ln || jsonb_build_object('partnerId', a, 'profitUnits', pa, 'lossUnits', la); END IF;
    IF pb > 0 OR lb > 0 THEN ln := ln || jsonb_build_object('partnerId', b, 'profitUnits', pb, 'lossUnits', lb); END IF;
    IF prj IS NOT NULL THEN
        PERFORM spgenericpartner_saveproject(f, prj, jsonb_build_object('mode', 'Custom'), '586-check');
    END IF;
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '586 ' || COALESCE(prj::text, 'company'),
        'scope', CASE WHEN prj IS NULL THEN 'Company' ELSE 'Project' END, 'projectId', prj, 'method', 'Fixed',
        'effectiveFrom', d0, 'lines', ln), '586-check');
    IF period IS NOT NULL THEN
        PERFORM spgenericpartner_setagreementterms(f, ag, jsonb_build_object('settlementPeriod', period), '586-check');
    END IF;
    PERFORM spgenericpartner_approveagreement(f, ag, '586-check');
    RETURN ag;
END $$;

CREATE FUNCTION pg_temp.c586_project(f text, n text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, n, n || ' contract', 'Contract', 'Active', DATE '2026-01-01') RETURNING genericprojectid;
$$;

-- profit (+) as a sale, or cost (-) as an expense; prj NULL = General; p_split = second project 50/50
CREATE FUNCTION pg_temp.c586_result(f text, acct integer, d date, amt numeric, prj integer, p_split integer DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer; e integer; tag jsonb;
BEGIN
    tag := CASE WHEN p_split IS NOT NULL
                THEN jsonb_build_object('splits', jsonb_build_array(jsonb_build_object('projectId', prj, 'share', 0.5),
                                                                    jsonb_build_object('projectId', p_split, 'share', 0.5)))
                ELSE jsonb_build_object('projectId', prj, 'costClass', 'Direct') END;
    IF amt > 0 THEN
        INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
        VALUES (f, '586 Service ' || gen_random_uuid(), false, 0, true, 0, amt) RETURNING genericproductid INTO p;
        INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                                  totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
        VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, amt, amt, amt, 0, 'Cash', 0, '586-check')
        RETURNING genericsaleid INTO s;
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
        VALUES (s, f, 'Product', p, '586 sale', 1, amt, 1);
        PERFORM spgenericsale_approve(s, f, '586-check');
        IF prj IS NOT NULL THEN PERFORM spgenericproject_attach(f, 'Sale', s, tag, '586-check'); END IF;
    ELSE
        cat := spgenericexpensecategory_ensurenamed(f, '586 Costs', '586 check');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
        VALUES (f, d::timestamp, cat, '586 cost', -amt, 'NonCash', 'Approved', '586-check', -amt) RETURNING genericexpenseid INTO e;
        IF prj IS NOT NULL THEN PERFORM spgenericproject_attach(f, 'Expense', e, tag, '586-check'); END IF;
    END IF;
END $$;

CREATE FUNCTION pg_temp.c586_pay(f text, partner integer, amt numeric, acct integer, d date, prj integer) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE e integer;
BEGIN
    e := spgenericpartner_recordmovement(f, partner, 'ProfitDistribution', amt, acct, d::timestamp, 'Bank', NULL, '586 dist', FALSE, NULL, '586-check');
    IF prj IS NOT NULL THEN
        PERFORM spgenericproject_attach(f, 'OwnerEntry', e, jsonb_build_object('projectId', prj, 'costClass', 'Financing'), '586-check');
    END IF;
    PERFORM spgenericpartner_approvemovement(f, e, NULL, '586-check');
    RETURN e;
END $$;

CREATE FUNCTION pg_temp.c586_share(f text, partner integer, prj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(l.amount), 0) FROM fngenericpartner_liveshares(f) l
    WHERE l.partnerid = partner AND l.projectid IS NOT DISTINCT FROM prj;
$$;
CREATE FUNCTION pg_temp.c586_net(f text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(amount), 0) FROM fngenericpartner_dailyresult(f, DATE '2000-01-01', DATE '2100-12-31');
$$;
CREATE FUNCTION pg_temp.c586_cash(f text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(currentbalance), 0) FROM genericcashaccounts WHERE farmid = f;
$$;
CREATE FUNCTION pg_temp.c586_raises(sql text, needle text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE sql;
    RETURN FALSE;
EXCEPTION WHEN raise_exception THEN
    RETURN needle IS NULL OR position(lower(needle) IN lower(SQLERRM)) > 0;
END $$;

-- the five scopes of spec 13/23/67 on a fresh company; A/B profit 60/40, loss 50/50
CREATE FUNCTION pg_temp.c586_five(f text, d date, formal boolean) RETURNS integer[] LANGUAGE plpgsql AS $$
DECLARE a integer; b integer; acct integer; p1 integer; p2 integer; p3 integer; p4 integer;
BEGIN
    acct := pg_temp.c586_acct(f);
    a := pg_temp.c586_partner(f, '586 Partner A', d - 10);
    b := pg_temp.c586_partner(f, '586 Partner B', d - 10);
    IF formal THEN
        INSERT INTO genericpartnersharingmodes (farmid, mode, effectivefrom, reason, setby) VALUES (f, 'FORMAL', d - 10, '586 formal', '586-check');
    END IF;
    PERFORM pg_temp.c586_agreement(f, NULL, a, 60, 50, b, 40, 50, d - 10);
    p1 := pg_temp.c586_project(f, 'C586-FIRST');  p2 := pg_temp.c586_project(f, 'C586-SECOND');
    p3 := pg_temp.c586_project(f, 'C586-THIRD');  p4 := pg_temp.c586_project(f, 'C586-FOURTH');
    PERFORM pg_temp.c586_result(f, acct, d - 3, 150000, p1);
    PERFORM pg_temp.c586_result(f, acct, d - 3, 100000, p2);
    PERFORM pg_temp.c586_result(f, acct, d - 3, -200000, p3);
    PERFORM pg_temp.c586_result(f, acct, d - 3, -100000, p4);
    PERFORM pg_temp.c586_result(f, acct, d - 3, -50000, NULL);
    RETURN ARRAY[a, b, acct, p1, p2, p3, p4];
END $$;

DO $$
DECLARE
    f text; d date; a integer; b integer; acct integer; ids integer[]; p1 integer; p2 integer; p3 integer; p4 integer;
    j jsonb; c jsonb; v numeric; cash0 numeric; pnl numeric; e integer; ok boolean; st jsonb;
BEGIN
    -- 1 -----------------------------------------------------------------------
    f := pg_temp.c586_company('586 Net Sharing Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c586_acct(f);
    a := pg_temp.c586_partner(f, '586 Partner A', d - 10);
    b := pg_temp.c586_partner(f, '586 Partner B', d - 10);
    PERFORM pg_temp.c586_agreement(f, NULL, a, 60, 50, b, 40, 50, d - 10);
    PERFORM pg_temp.c586_result(f, acct, d - 2, 100000, NULL);
    PERFORM pg_temp.c586_result(f, acct, d - 1, -80000, NULL);
    IF pg_temp.c586_share(f, a, NULL) <> 12000 OR pg_temp.c586_share(f, b, NULL) <> 8000 THEN
        RAISE EXCEPTION 'FAIL 1: shares A % B % (expected 12000 / 8000)', pg_temp.c586_share(f, a, NULL), pg_temp.c586_share(f, b, NULL);
    END IF;
    IF (SELECT profitallocated FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a) <> 12000
       OR (SELECT lossallocated FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a) <> 0 THEN
        RAISE EXCEPTION 'FAIL 1: positions A profit % loss %',
            (SELECT profitallocated FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a),
            (SELECT lossallocated FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a);
    END IF;
    st := spgenericpartner_statement(f, a, 'all', NULL, NULL, NULL, NULL);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(st->'rows') x WHERE x->>'sourceType' = 'AutoShare')
       OR jsonb_array_length(spgenericpartner_transactions(f, 'all', NULL, NULL, NULL, a, NULL)) <> 0 THEN
        RAISE EXCEPTION 'FAIL 1: calculated rows still listed as partner transactions';
    END IF;
    IF (st->'summary'->>'calculatedShareToDate')::numeric <> 12000 OR (st->'summary'->>'closingPosition')::numeric <> 12000
       OR (st->>'reconciliationDifference')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 1: statement summary %', st->'summary';
    END IF;
    st := spgenericpartner_statement(f, a, 'all', NULL, d - 1, d - 1, NULL);     -- Tuesday only
    IF (st->'summary'->>'openingPosition')::numeric <> 60000 OR (st->'summary'->>'calculatedShare')::numeric <> -48000
       OR (st->'summary'->>'closingPosition')::numeric <> 12000 OR (st->>'reconciliationDifference')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 1: Tuesday window opening % movement % closing %', st->'summary'->>'openingPosition',
            st->'summary'->>'calculatedShare', st->'summary'->>'closingPosition';
    END IF;
    RAISE NOTICE 'ok 1  net 20,000 shared 12,000 / 8,000 (not 20,000 / 0); no calculated rows in statements; window = closing - opening';

    -- 2 -----------------------------------------------------------------------
    PERFORM pg_temp.c586_result(f, acct, d, -20000, NULL);
    IF pg_temp.c586_share(f, a, NULL) <> 0 OR pg_temp.c586_share(f, b, NULL) <> 0 THEN
        RAISE EXCEPTION 'FAIL 2: break-even shares A % B %', pg_temp.c586_share(f, a, NULL), pg_temp.c586_share(f, b, NULL);
    END IF;
    RAISE NOTICE 'ok 2  break-even: both shares 0';

    -- 3 -----------------------------------------------------------------------
    f := pg_temp.c586_company('586 Five Scopes Auto Co');
    d := fncompany_businessdate(f);
    ids := pg_temp.c586_five(f, d, FALSE); a := ids[1]; b := ids[2]; acct := ids[3]; p1 := ids[4]; p2 := ids[5]; p3 := ids[6]; p4 := ids[7];
    j := spgenericpartner_scopesummary(f, NULL); c := j->'company';
    IF (c->>'netPnl')::numeric <> -100000 OR (c->>'profitableScopes')::numeric <> 250000 OR (c->>'lossScopes')::numeric <> -350000
       OR (c->>'eligible')::numeric <> 250000 OR (c->>'eligibleIndependent')::numeric <> 250000 OR (c->>'eligibleConsolidated')::numeric <> 0
       OR (c->>'reconciliationDifference')::numeric <> 0 OR (c->>'unassigned')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 3: company %', c;
    END IF;
    IF jsonb_array_length(j->'scopes') <> 5
       OR (SELECT (x->>'netPnl')::numeric FROM jsonb_array_elements(j->'scopes') x WHERE (x->>'projectId')::int = p1) <> 150000 THEN
        RAISE EXCEPTION 'FAIL 3: scopes %', j->'scopes';
    END IF;
    IF pg_temp.c586_share(f, a, p1) <> 90000 OR pg_temp.c586_share(f, a, p3) <> -100000 OR pg_temp.c586_share(f, a, NULL) <> -25000 THEN
        RAISE EXCEPTION 'FAIL 3: A First % Third % General %', pg_temp.c586_share(f, a, p1), pg_temp.c586_share(f, a, p3), pg_temp.c586_share(f, a, NULL);
    END IF;
    IF (SELECT SUM(estimated) FROM fngenericpartner_scopes(f) WHERE partnerid = a) <> -25000
       OR (SELECT SUM(eligible) FROM fngenericpartner_scopes(f) WHERE partnerid = a) <> 150000 THEN
        RAISE EXCEPTION 'FAIL 3: A combined % eligible % (expected -25000 / 150000)',
            (SELECT SUM(estimated) FROM fngenericpartner_scopes(f) WHERE partnerid = a), (SELECT SUM(eligible) FROM fngenericpartner_scopes(f) WHERE partnerid = a);
    END IF;
    RAISE NOTICE 'ok 3  automatic + independent: company -100,000, profitable 250,000, losses -350,000, eligible 250,000; A combined -25,000 yet eligible 150,000';

    -- 4 -----------------------------------------------------------------------
    PERFORM pg_temp.c586_pay(f, a, 10000, acct, d, p1);
    IF (SELECT (s.estimated, s.netdistributed, s.eligible) FROM fngenericpartner_scopes(f) s WHERE s.partnerid = a AND s.projectid = p1)
       IS DISTINCT FROM (90000::numeric, 10000::numeric, 80000::numeric) THEN
        RAISE EXCEPTION 'FAIL 4: First for A %', (SELECT (s.estimated, s.netdistributed, s.eligible) FROM fngenericpartner_scopes(f) s WHERE s.partnerid = a AND s.projectid = p1);
    END IF;
    RAISE NOTICE 'ok 4  First Contract: A share 90,000, distributed 10,000, remaining 80,000';

    -- 5 -----------------------------------------------------------------------
    pnl := pg_temp.c586_net(f);
    INSERT INTO genericpartnerdistributionpolicy (farmid, basis, effectivefrom, reason, setby) VALUES (f, 'CONSOLIDATED', d, '586 check', '586-check');
    j := spgenericpartner_scopesummary(f, NULL); c := j->'company';
    IF (c->>'netPnl')::numeric <> -100000 OR (c->>'profitableScopes')::numeric <> 250000 OR (c->>'eligible')::numeric <> 0
       OR NOT (c->>'restricted')::boolean OR pg_temp.c586_share(f, a, p1) <> 90000 THEN
        RAISE EXCEPTION 'FAIL 5: company %', c;
    END IF;
    IF NOT pg_temp.c586_raises(format('SELECT pg_temp.c586_pay(%L, %s, 100, %s, %L, %s)', f, a, acct, d, p1), 'company as a whole') THEN
        RAISE EXCEPTION 'FAIL 5: consolidated company capacity did not stop a payment';
    END IF;
    IF pg_temp.c586_net(f) <> pnl THEN RAISE EXCEPTION 'FAIL 5: P&L moved'; END IF;
    RAISE NOTICE 'ok 5  automatic + consolidated: eligible 0, First still 90,000 for A, payment refused (company-wide); P&L unchanged';

    -- 6 -----------------------------------------------------------------------
    f := pg_temp.c586_company('586 Five Scopes Formal Co');
    d := fncompany_businessdate(f);
    ids := pg_temp.c586_five(f, d, TRUE); a := ids[1]; b := ids[2]; acct := ids[3]; p1 := ids[4];
    IF (spgenericpartner_scopesummary(f, NULL)->'company'->>'eligible')::numeric <> 0
       OR (spgenericpartner_scopesummary(f, NULL)->'company'->>'profitableScopes')::numeric <> 250000 THEN
        RAISE EXCEPTION 'FAIL 6: before approval %', spgenericpartner_scopesummary(f, NULL)->'company';
    END IF;
    j := spgenericpartner_previewallocation(f, jsonb_build_object('scope', 'Project', 'projectId', p1, 'from', d - 10, 'to', d));
    IF (j->>'recognised')::numeric <> 150000
       OR (SELECT (x->>'net')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = a) <> 90000
       OR (SELECT (x->>'net')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = b) <> 60000 THEN
        RAISE EXCEPTION 'FAIL 6: First Contract preview %', j - 'breakdown';
    END IF;
    cash0 := pg_temp.c586_cash(f);
    e := spgenericpartner_createallocation(f, jsonb_build_object('scope', 'Project', 'projectId', p1, 'from', d - 10, 'to', d), '586-check');
    PERFORM spgenericpartner_approveallocation(f, e, (SELECT previewhash FROM genericpartnerallocations WHERE genericpartnerallocationid = e), '586-check');
    c := spgenericpartner_scopesummary(f, NULL)->'company';
    IF (c->>'approved')::numeric <> 150000 OR (c->>'eligible')::numeric <> 150000 OR pg_temp.c586_cash(f) <> cash0 THEN
        RAISE EXCEPTION 'FAIL 6: after approval %, cash moved %', c, pg_temp.c586_cash(f) - cash0;
    END IF;
    j := spgenericpartner_previewallocation(f, jsonb_build_object('scope', 'Company', 'from', d - 10, 'to', d));
    IF (j->>'alreadyAllocated')::numeric <> 150000 OR (j->>'recognised')::numeric <> -250000 THEN
        RAISE EXCEPTION 'FAIL 6: all-projects run recognised % already % (expected -250000 / 150000)', j->>'recognised', j->>'alreadyAllocated';
    END IF;
    RAISE NOTICE 'ok 6  formal + independent: 0 before approval; First preview 150,000 -> 90,000 / 60,000; approved; eligible 150,000; no cash; not allocated twice';

    -- 7 -----------------------------------------------------------------------
    INSERT INTO genericpartnerdistributionpolicy (farmid, basis, effectivefrom, reason, setby) VALUES (f, 'CONSOLIDATED', d, '586 check', '586-check');
    c := spgenericpartner_scopesummary(f, NULL)->'company';
    IF (c->>'approved')::numeric <> 150000 OR (c->>'eligible')::numeric <> 0 OR (c->>'netPnl')::numeric <> -100000 THEN
        RAISE EXCEPTION 'FAIL 7: formal + consolidated %', c;
    END IF;
    IF NOT pg_temp.c586_raises(format('SELECT pg_temp.c586_pay(%L, %s, 1000, %s, %L, %s)', f, a, acct, d, p1), 'company as a whole') THEN
        RAISE EXCEPTION 'FAIL 7: payment not refused';
    END IF;
    RAISE NOTICE 'ok 7  formal + consolidated: approved First 150,000 visible, eligible 0, payment refused';

    -- 8 -----------------------------------------------------------------------
    -- No company agreement: General -30,000 is unassigned. First = A only,
    -- Second = B only, Third -120,000 = A/B 50/50. Company +30,000.
    f := pg_temp.c586_company('586 Shared Capacity Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c586_acct(f);
    a := pg_temp.c586_partner(f, '586 Partner A', d - 10);
    b := pg_temp.c586_partner(f, '586 Partner B', d - 10);
    p1 := pg_temp.c586_project(f, 'C586-ONE'); p2 := pg_temp.c586_project(f, 'C586-TWO'); p3 := pg_temp.c586_project(f, 'C586-THREE');
    PERFORM pg_temp.c586_agreement(f, p1, a, 100, 100, b, 0, 0, d - 10);
    PERFORM pg_temp.c586_agreement(f, p2, a, 0, 0, b, 100, 100, d - 10);
    PERFORM pg_temp.c586_agreement(f, p3, a, 50, 50, b, 50, 50, d - 10);
    PERFORM pg_temp.c586_result(f, acct, d - 3, 100000, p1);
    PERFORM pg_temp.c586_result(f, acct, d - 3, 80000, p2);
    PERFORM pg_temp.c586_result(f, acct, d - 3, -120000, p3);
    PERFORM pg_temp.c586_result(f, acct, d - 3, -30000, NULL);
    INSERT INTO genericpartnerdistributionpolicy (farmid, basis, effectivefrom, reason, setby) VALUES (f, 'CONSOLIDATED', d, '586 check', '586-check');
    c := spgenericpartner_scopesummary(f, NULL)->'company';
    IF (c->>'unassigned')::numeric <> -30000 OR (c->>'companyCapacity')::numeric <> 30000 OR (c->>'eligible')::numeric <> 30000
       OR (c->>'eligibleIndependent')::numeric <> 180000 THEN
        RAISE EXCEPTION 'FAIL 8: company %', c;
    END IF;
    PERFORM pg_temp.c586_pay(f, a, 25000, acct, d, p1);
    IF fngenericpartner_companycapacity(f) <> 5000 THEN RAISE EXCEPTION 'FAIL 8: capacity after paying A %', fngenericpartner_companycapacity(f); END IF;
    IF NOT pg_temp.c586_raises(format('SELECT pg_temp.c586_pay(%L, %s, 10000, %s, %L, %s)', f, b, acct, d, p2), 'company as a whole') THEN
        RAISE EXCEPTION 'FAIL 8: B''s payment above the shared capacity was not refused';
    END IF;
    PERFORM pg_temp.c586_pay(f, b, 5000, acct, d, p2);
    RAISE NOTICE 'ok 8  shared company capacity 30,000 (unassigned -30,000 counted): A 25,000 paid, B 10,000 refused, B 5,000 paid';

    -- 9 -----------------------------------------------------------------------
    IF NOT pg_temp.c586_raises(format('SELECT spgenericpartner_createallocation(%L, %L::jsonb, %L)', f,
              jsonb_build_object('scope', 'Project', 'projectId', p1, 'from', d - 10, 'to', d), '586-check'), 'automatic profit sharing') THEN
        RAISE EXCEPTION 'FAIL 9: an allocation run was created under Automatic sharing';
    END IF;
    RAISE NOTICE 'ok 9  automatic: a new allocation run is refused';

    -- 10 ----------------------------------------------------------------------
    f := pg_temp.c586_company('586 Monthly Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c586_acct(f);
    a := pg_temp.c586_partner(f, '586 Partner A', d - 70);
    b := pg_temp.c586_partner(f, '586 Partner B', d - 70);
    PERFORM pg_temp.c586_agreement(f, NULL, a, 60, 50, b, 40, 50, d - 70, 'MONTHLY');
    PERFORM pg_temp.c586_result(f, acct, (date_trunc('month', d) - interval '1 day')::date, 100000, NULL);
    PERFORM pg_temp.c586_result(f, acct, d, -80000, NULL);
    IF pg_temp.c586_share(f, a, NULL) <> 20000 OR pg_temp.c586_share(f, b, NULL) <> 0 THEN
        RAISE EXCEPTION 'FAIL 10: monthly A % B % (expected 20000 / 0)', pg_temp.c586_share(f, a, NULL), pg_temp.c586_share(f, b, NULL);
    END IF;
    RAISE NOTICE 'ok 10 monthly settlement: each month netted on its own (A 20,000, B 0)';

    -- 11 ----------------------------------------------------------------------
    f := pg_temp.c586_company('586 Split Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c586_acct(f);
    a := pg_temp.c586_partner(f, '586 Partner A', d - 10);
    b := pg_temp.c586_partner(f, '586 Partner B', d - 10);
    PERFORM pg_temp.c586_agreement(f, NULL, a, 50, 50, b, 50, 50, d - 10);
    p1 := pg_temp.c586_project(f, 'C586-S1'); p2 := pg_temp.c586_project(f, 'C586-S2');
    PERFORM pg_temp.c586_result(f, acct, d - 1, -10000, p1, p2);
    j := spgenericpartner_scopesummary(f, NULL);
    IF (SELECT (x->>'netPnl')::numeric FROM jsonb_array_elements(j->'scopes') x WHERE (x->>'projectId')::int = p1) <> -5000
       OR (SELECT (x->>'netPnl')::numeric FROM jsonb_array_elements(j->'scopes') x WHERE (x->>'projectId')::int = p2) <> -5000
       OR (j->'company'->>'netPnl')::numeric <> -10000 OR (j->'company'->>'reconciliationDifference')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 11: split %', j;
    END IF;
    RAISE NOTICE 'ok 11 a 10,000 expense split 50/50: -5,000 in each contract, -10,000 company, reconciled';

    RAISE NOTICE 'generic 586: all checks passed';
END $$;

ROLLBACK;
