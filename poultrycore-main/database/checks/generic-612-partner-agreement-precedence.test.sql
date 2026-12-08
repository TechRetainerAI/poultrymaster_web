-- =============================================================================
-- Checks for 612 (profit agreement precedence and filtering) through the LIVE
-- partnership / sale / expense / project functions, on fresh test companies.
-- Self-contained: own transaction, ROLLS BACK.
--
--  1 (spec 28) company 50/50; Contract 1 + 2 inherit; Contract 3 has its own
--    30/70 while its mode is still 'Inherit' (the dev bug); Contract 4 own
--    80/20 with mode 'Custom'; every scope +100,000 ->
--    General / C1 / C2 50,000 each, C3 30,000 / 70,000, C4 80,000 / 20,000,
--    company A 260,000 / B 240,000 = 500,000 (no scope counted twice)
--  2 Profit Sharing: C3 shows 30 / 70 from one Project agreement; General 50/50
--    from the company agreement; All Projects 'percentagesVary', byProjectNet
--    carries each scope's agreement and partner shares; positions (Partner
--    Accounts) agree with the shares; partner list for C3 shows 30 / 70
--  3 (spec 7) Profit Agreements filter: General = company versions only; C1 =
--    inherited company only (no C3 / C4); C3 = own, no C4; C4 = own, no C3;
--    All = everything; current first; sources CompanyDefault / InheritedCompany
--    / ProjectSpecific
--  4 (spec 19/28) a future company 60/40 version: General and C1 take it from
--    its date, C3 / C4 keep 30/70 and 80/20; earlier shares unchanged
--  5 (spec 14) profit 30/70 but loss 50/50: +100,000 -> 30,000 / 70,000; a
--    further -120,000 (net -20,000) -> -10,000 / -10,000
--  6 (spec 17) a project agreement from day X: before X the inherited company
--    50/50, from X the project 30/70 (Inherit AND Custom projects); the project
--    tab lists the company version as inherited Historical
--  7 (spec 20) four partners, project agreement A 40 / C 60: +100,000 -> A
--    40,000, C 60,000, B and D nothing; a non-participant in the agreement is
--    reported
--  8 drafts and future project agreements are not applied; a Custom project
--    with no agreement is 'agreement required' (unassigned, source None); a
--    'None' project with an own agreement stays on the company agreement
--  9 (spec 24) Formal: a C3 allocation preview uses 30/70; an approved run
--    keeps its ratios
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c612_company(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := gen_random_uuid()::text;
BEGIN
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, v, p_name, 'c612@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (v, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.c612_acct(f text) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '612 Bank', 'Bank', 1000000, true) RETURNING genericcashaccountid;
$$;

CREATE FUNCTION pg_temp.c612_partner(f text, n text, d0 date) RETURNS integer LANGUAGE sql AS $$
    SELECT spgenericpartner_save(f, NULL, jsonb_build_object('name', n, 'joinedDate', d0), '612-check');
$$;

CREATE FUNCTION pg_temp.c612_project(f text, n text, d0 date) RETURNS integer LANGUAGE sql AS $$
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, n, n || ' contract', 'Contract', 'Active', d0) RETURNING genericprojectid;
$$;

CREATE FUNCTION pg_temp.c612_mode(f text, prj integer, m text) RETURNS void LANGUAGE sql AS $$
    SELECT spgenericpartner_saveproject(f, prj, jsonb_build_object('mode', m), '612-check');
$$;

-- an agreement; p_lines = [[partnerId, profitUnits, lossUnits], ...]; approved unless p_approve is false
CREATE FUNCTION pg_temp.c612_agreement(f text, prj integer, p_lines integer[], d0 date, p_approve boolean DEFAULT true)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE ag integer; ln jsonb := '[]'::jsonb; i integer;
BEGIN
    FOR i IN 1 .. array_length(p_lines, 1) LOOP
        ln := ln || jsonb_build_object('partnerId', p_lines[i][1], 'profitUnits', p_lines[i][2], 'lossUnits', p_lines[i][3]);
    END LOOP;
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '612 ' || COALESCE(prj::text, 'company'),
        'scope', CASE WHEN prj IS NULL THEN 'Company' ELSE 'Project' END, 'projectId', prj, 'method', 'Fixed',
        'effectiveFrom', d0, 'lines', ln), '612-check');
    IF p_approve THEN PERFORM spgenericpartner_approveagreement(f, ag, '612-check'); END IF;
    RETURN ag;
END $$;

-- profit (+) as a sale, or cost (-) as an expense; prj NULL = General
CREATE FUNCTION pg_temp.c612_result(f text, acct integer, d date, amt numeric, prj integer) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer; e integer;
BEGIN
    IF amt > 0 THEN
        INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
        VALUES (f, '612 Service ' || gen_random_uuid(), false, 0, true, 0, amt) RETURNING genericproductid INTO p;
        INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                                  totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
        VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, amt, amt, amt, 0, 'Cash', 0, '612-check')
        RETURNING genericsaleid INTO s;
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
        VALUES (s, f, 'Product', p, '612 sale', 1, amt, 1);
        PERFORM spgenericsale_approve(s, f, '612-check');
        IF prj IS NOT NULL THEN
            PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', prj, 'costClass', 'Direct'), '612-check');
        END IF;
    ELSE
        cat := spgenericexpensecategory_ensurenamed(f, '612 Costs', '612 check');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
        VALUES (f, d::timestamp, cat, '612 cost', -amt, 'NonCash', 'Approved', '612-check', -amt) RETURNING genericexpenseid INTO e;
        IF prj IS NOT NULL THEN
            PERFORM spgenericproject_attach(f, 'Expense', e, jsonb_build_object('projectId', prj, 'costClass', 'Direct'), '612-check');
        END IF;
    END IF;
END $$;

-- live share of a partner in one scope (prj NULL = General), or the whole company (p_all)
CREATE FUNCTION pg_temp.c612_share(f text, partner integer, prj integer, p_all boolean DEFAULT false) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(l.amount), 0) FROM fngenericpartner_liveshares(f) l
    WHERE l.partnerid = partner AND (p_all OR l.projectid IS NOT DISTINCT FROM prj);
$$;

CREATE FUNCTION pg_temp.c612_tab(f text, sc text, prj integer) RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericpartner_agreementsfor(f, sc, prj);
$$;
-- agreement ids listed on a tab
CREATE FUNCTION pg_temp.c612_ids(j jsonb) RETURNS integer[] LANGUAGE sql AS $$
    SELECT COALESCE(array_agg((x->>'agreementId')::int ORDER BY o), '{}') FROM jsonb_array_elements(j->'agreements') WITH ORDINALITY t(x, o);
$$;

DO $$
DECLARE
    f text; d date; a integer; b integer; c integer; dd integer; acct integer;
    g0 integer; g1 integer; c1 integer; c2 integer; c3 integer; c4 integer; ag3 integer; ag4 integer;
    p integer; q integer; j jsonb; ids integer[]; v1 numeric; v2 numeric; e integer;
BEGIN
    -- 1 -----------------------------------------------------------------------
    f := pg_temp.c612_company('612 Precedence Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c612_acct(f);
    a := pg_temp.c612_partner(f, '612 Evans', d - 60);
    b := pg_temp.c612_partner(f, '612 Philip', d - 60);
    g0 := pg_temp.c612_agreement(f, NULL, ARRAY[[a, 50, 50], [b, 50, 50]], d - 60);   -- historical company version
    g1 := pg_temp.c612_agreement(f, NULL, ARRAY[[a, 50, 50], [b, 50, 50]], d - 40);   -- current (ends g0)
    c1 := pg_temp.c612_project(f, 'C612-1', d - 30); c2 := pg_temp.c612_project(f, 'C612-2', d - 30);
    c3 := pg_temp.c612_project(f, 'C612-3', d - 30); c4 := pg_temp.c612_project(f, 'C612-4', d - 30);
    ag3 := pg_temp.c612_agreement(f, c3, ARRAY[[a, 30, 30], [b, 70, 70]], d - 30);     -- mode left on Inherit
    PERFORM pg_temp.c612_mode(f, c4, 'Custom');
    ag4 := pg_temp.c612_agreement(f, c4, ARRAY[[a, 80, 80], [b, 20, 20]], d - 30);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, NULL);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c1);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c2);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c3);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c4);
    IF pg_temp.c612_share(f, a, NULL) <> 50000 OR pg_temp.c612_share(f, b, NULL) <> 50000
       OR pg_temp.c612_share(f, a, c1) <> 50000 OR pg_temp.c612_share(f, b, c1) <> 50000
       OR pg_temp.c612_share(f, a, c2) <> 50000 OR pg_temp.c612_share(f, b, c2) <> 50000 THEN
        RAISE EXCEPTION 'FAIL 1a: General/C1/C2 not 50/50: G % % C1 % % C2 % %', pg_temp.c612_share(f, a, NULL), pg_temp.c612_share(f, b, NULL),
            pg_temp.c612_share(f, a, c1), pg_temp.c612_share(f, b, c1), pg_temp.c612_share(f, a, c2), pg_temp.c612_share(f, b, c2);
    END IF;
    IF pg_temp.c612_share(f, a, c3) <> 30000 OR pg_temp.c612_share(f, b, c3) <> 70000 THEN
        RAISE EXCEPTION 'FAIL 1b: Contract 3 (own 30/70, mode Inherit) shared % / % -- the company agreement overrode it',
            pg_temp.c612_share(f, a, c3), pg_temp.c612_share(f, b, c3);
    END IF;
    IF pg_temp.c612_share(f, a, c4) <> 80000 OR pg_temp.c612_share(f, b, c4) <> 20000 THEN
        RAISE EXCEPTION 'FAIL 1c: Contract 4 (own 80/20) shared % / %', pg_temp.c612_share(f, a, c4), pg_temp.c612_share(f, b, c4);
    END IF;
    IF pg_temp.c612_share(f, a, NULL, true) <> 260000 OR pg_temp.c612_share(f, b, NULL, true) <> 240000 THEN
        RAISE EXCEPTION 'FAIL 1d: company A % B % (expected 260,000 / 240,000)', pg_temp.c612_share(f, a, NULL, true), pg_temp.c612_share(f, b, NULL, true);
    END IF;
    RAISE NOTICE 'ok 1  General/C1/C2 50/50, C3 30/70 (mode Inherit), C4 80/20; company 260,000 / 240,000 = 500,000';

    -- 2 -----------------------------------------------------------------------
    j := spgenericpartner_sharing(f, 'project', c3, NULL, NULL);
    IF (j->>'percentagesVary')::boolean OR jsonb_array_length(j->'agreements') <> 1
       OR (j->'agreements'->0->>'agreementId')::int <> ag3 OR j->'agreements'->0->>'scope' <> 'Project'
       OR (SELECT (x->>'profitPct')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = a) <> 30
       OR (SELECT (x->>'lossPct')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = b) <> 70
       OR (SELECT (x->>'estimated')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = a) <> 30000 THEN
        RAISE EXCEPTION 'FAIL 2a: C3 sharing % / %', j->'agreements', j->'partners';
    END IF;
    j := spgenericpartner_sharing(f, 'general', NULL, NULL, NULL);
    IF jsonb_array_length(j->'agreements') <> 1 OR (j->'agreements'->0->>'agreementId')::int <> g1
       OR (SELECT (x->>'profitPct')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = a) <> 50 THEN
        RAISE EXCEPTION 'FAIL 2b: General sharing %', j->'agreements';
    END IF;
    j := spgenericpartner_sharing(f, 'all', NULL, NULL, NULL);
    IF NOT (j->>'percentagesVary')::boolean
       OR (SELECT (x->>'estimated')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = a) <> 260000
       OR (SELECT (y->>'estimated')::numeric FROM jsonb_array_elements(j->'byProjectNet') x, jsonb_array_elements(x->'partners') y
           WHERE (x->>'projectId')::int = c3 AND (y->>'partnerId')::int = b) <> 70000
       OR (SELECT (x->'agreements'->0->>'agreementId')::int FROM jsonb_array_elements(j->'byProjectNet') x WHERE (x->>'projectId')::int = c4) <> ag4
       OR (SELECT (x->'agreements'->0->>'agreementId')::int FROM jsonb_array_elements(j->'byProjectNet') x WHERE x->>'projectId' IS NULL) <> g1 THEN
        RAISE EXCEPTION 'FAIL 2c: All Projects %', j->'byProjectNet';
    END IF;
    IF (SELECT profitallocated FROM fngenericpartner_positions(f, 'project', c3, NULL) WHERE partnerid = b) <> 70000
       OR (SELECT profitallocated FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a) <> 260000 THEN
        RAISE EXCEPTION 'FAIL 2d: positions C3 B % company A %',
            (SELECT profitallocated FROM fngenericpartner_positions(f, 'project', c3, NULL) WHERE partnerid = b),
            (SELECT profitallocated FROM fngenericpartner_positions(f, 'all', NULL, NULL) WHERE partnerid = a);
    END IF;
    j := spgenericpartner_list(f, 'project', c3, NULL);
    IF (j->>'agreementId')::int <> ag3
       OR (SELECT (x->>'profitPct')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = b) <> 70 THEN
        RAISE EXCEPTION 'FAIL 2e: partner list for C3 uses agreement % (expected %)', j->>'agreementId', ag3;
    END IF;
    IF (spgenericpartner_project(f, c3)->>'currentAgreementId')::int <> ag3
       OR (spgenericpartner_project(f, c1)->>'currentAgreementId')::int <> g1 THEN
        RAISE EXCEPTION 'FAIL 2f: project panel current C3 % C1 %', spgenericpartner_project(f, c3)->>'currentAgreementId',
            spgenericpartner_project(f, c1)->>'currentAgreementId';
    END IF;
    j := spgenericpartner_statement(f, b, 'project', c3, d - 60, d, NULL);
    IF (j->'summary'->>'calculatedShareToDate')::numeric <> 70000 THEN
        RAISE EXCEPTION 'FAIL 2g: Philip''s C3 statement calculated share % (expected 70,000)', j->'summary';
    END IF;
    RAISE NOTICE 'ok 2  sharing: C3 one project agreement 30/70; General 50/50; All varies, per-scope breakdown; positions, partner list, project panel, statement agree';

    -- 3 -----------------------------------------------------------------------
    j := pg_temp.c612_tab(f, 'general', NULL);
    IF pg_temp.c612_ids(j) <> ARRAY[g1, g0] OR j->>'currentSource' <> 'CompanyDefault' THEN
        RAISE EXCEPTION 'FAIL 3a: General lists % (%)', pg_temp.c612_ids(j), j->>'currentSource';
    END IF;
    j := pg_temp.c612_tab(f, 'project', c1);
    IF pg_temp.c612_ids(j) <> ARRAY[g1] OR j->>'currentSource' <> 'InheritedCompany'
       OR j->'agreements'->0->>'relation' <> 'Inherited' OR j->'agreements'->0->>'state' <> 'Current' THEN
        RAISE EXCEPTION 'FAIL 3b: Contract 1 lists % (%) -- g0 ended before C1 started, C3/C4 must not appear', pg_temp.c612_ids(j), j->'agreements';
    END IF;
    j := pg_temp.c612_tab(f, 'project', c3);
    IF pg_temp.c612_ids(j) <> ARRAY[ag3] OR j->>'currentSource' <> 'ProjectSpecific' OR j->'agreements'->0->>'relation' <> 'Own' THEN
        RAISE EXCEPTION 'FAIL 3c: Contract 3 lists % (%)', pg_temp.c612_ids(j), j->>'currentSource';
    END IF;
    j := pg_temp.c612_tab(f, 'project', c4);
    IF pg_temp.c612_ids(j) <> ARRAY[ag4] THEN RAISE EXCEPTION 'FAIL 3d: Contract 4 lists %', pg_temp.c612_ids(j); END IF;
    j := pg_temp.c612_tab(f, 'all', NULL);
    ids := pg_temp.c612_ids(j);
    IF NOT ids @> ARRAY[g0, g1, ag3, ag4] OR array_length(ids, 1) <> 4 OR ids[1] <> g1
       OR (SELECT count(*) FROM jsonb_array_elements(j->'agreements') x WHERE x->>'state' = 'Current') <> 3 THEN
        RAISE EXCEPTION 'FAIL 3e: All lists % %', ids, j->'agreements';
    END IF;
    RAISE NOTICE 'ok 3  filter: General = company versions; C1 = inherited only; C3 / C4 own only; All = all four, current first';

    -- 4 -----------------------------------------------------------------------
    v1 := pg_temp.c612_share(f, a, NULL, true);
    p := pg_temp.c612_agreement(f, NULL, ARRAY[[a, 60, 60], [b, 40, 40]], d + 5);
    IF pg_temp.c612_share(f, a, NULL, true) <> v1 THEN RAISE EXCEPTION 'FAIL 4a: a future version changed earlier shares'; END IF;
    IF fngenericpartner_sliceagreement(f, NULL, d + 6) <> p OR fngenericpartner_sliceagreement(f, c1, d + 6) <> p
       OR fngenericpartner_sliceagreement(f, c1, d) <> g1
       OR fngenericpartner_sliceagreement(f, c3, d + 6) <> ag3 OR fngenericpartner_sliceagreement(f, c4, d + 6) <> ag4 THEN
        RAISE EXCEPTION 'FAIL 4b: after the 60/40 version G % C1 % (today %) C3 % C4 %', fngenericpartner_sliceagreement(f, NULL, d + 6),
            fngenericpartner_sliceagreement(f, c1, d + 6), fngenericpartner_sliceagreement(f, c1, d),
            fngenericpartner_sliceagreement(f, c3, d + 6), fngenericpartner_sliceagreement(f, c4, d + 6);
    END IF;
    j := pg_temp.c612_tab(f, 'project', c1);
    IF pg_temp.c612_ids(j) <> ARRAY[g1, p] OR j->'agreements'->1->>'state' <> 'Upcoming' THEN
        RAISE EXCEPTION 'FAIL 4c: C1 after the future version %', j->'agreements';
    END IF;
    IF pg_temp.c612_ids(pg_temp.c612_tab(f, 'project', c3)) <> ARRAY[ag3] THEN
        RAISE EXCEPTION 'FAIL 4d: C3 lists the company''s future version %', pg_temp.c612_ids(pg_temp.c612_tab(f, 'project', c3));
    END IF;
    RAISE NOTICE 'ok 4  future 60/40: General and C1 from its date, C3 / C4 keep their own, earlier shares unchanged';

    -- 5 -----------------------------------------------------------------------
    f := pg_temp.c612_company('612 Loss Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c612_acct(f);
    a := pg_temp.c612_partner(f, '612 A', d - 60);
    b := pg_temp.c612_partner(f, '612 B', d - 60);
    PERFORM pg_temp.c612_agreement(f, NULL, ARRAY[[a, 50, 50], [b, 50, 50]], d - 60);
    c3 := pg_temp.c612_project(f, 'C612-L', d - 60);
    PERFORM pg_temp.c612_agreement(f, c3, ARRAY[[a, 30, 50], [b, 70, 50]], d - 60);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c3);
    IF pg_temp.c612_share(f, a, c3) <> 30000 OR pg_temp.c612_share(f, b, c3) <> 70000 THEN
        RAISE EXCEPTION 'FAIL 5a: profit % / %', pg_temp.c612_share(f, a, c3), pg_temp.c612_share(f, b, c3);
    END IF;
    PERFORM pg_temp.c612_result(f, acct, d - 10, -120000, c3);
    IF pg_temp.c612_share(f, a, c3) <> -10000 OR pg_temp.c612_share(f, b, c3) <> -10000 THEN
        RAISE EXCEPTION 'FAIL 5b: net loss 20,000 shared % / % (expected -10,000 each by the 50/50 loss ratio)',
            pg_temp.c612_share(f, a, c3), pg_temp.c612_share(f, b, c3);
    END IF;
    RAISE NOTICE 'ok 5  profit 30/70, loss 50/50: +100,000 -> 30,000 / 70,000; net -20,000 -> -10,000 each';

    -- 6 -----------------------------------------------------------------------
    c1 := pg_temp.c612_project(f, 'C612-H1', d - 60);      -- Inherit
    c2 := pg_temp.c612_project(f, 'C612-H2', d - 60);      -- Custom
    PERFORM pg_temp.c612_mode(f, c2, 'Custom');
    p := pg_temp.c612_agreement(f, c1, ARRAY[[a, 30, 30], [b, 70, 70]], d - 15);
    q := pg_temp.c612_agreement(f, c2, ARRAY[[a, 30, 30], [b, 70, 70]], d - 15);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c1);
    PERFORM pg_temp.c612_result(f, acct, d - 10, 100000, c1);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c2);
    PERFORM pg_temp.c612_result(f, acct, d - 10, 100000, c2);
    IF pg_temp.c612_share(f, a, c1) <> 80000 OR pg_temp.c612_share(f, b, c1) <> 120000
       OR pg_temp.c612_share(f, a, c2) <> 80000 OR pg_temp.c612_share(f, b, c2) <> 120000 THEN
        RAISE EXCEPTION 'FAIL 6a: before/after the project agreement: Inherit % / %, Custom % / % (expected 80,000 / 120,000)',
            pg_temp.c612_share(f, a, c1), pg_temp.c612_share(f, b, c1), pg_temp.c612_share(f, a, c2), pg_temp.c612_share(f, b, c2);
    END IF;
    j := pg_temp.c612_tab(f, 'project', c2);
    IF j->'agreements'->0->>'relation' <> 'Own' OR j->'agreements'->0->>'state' <> 'Current'
       OR j->'agreements'->1->>'relation' <> 'Inherited' OR j->'agreements'->1->>'state' <> 'Historical' THEN
        RAISE EXCEPTION 'FAIL 6b: project tab %', j->'agreements';
    END IF;
    RAISE NOTICE 'ok 6  before the project agreement the inherited 50/50, after it 30/70 (Inherit and Custom); company version shown as inherited history';

    -- 7 -----------------------------------------------------------------------
    f := pg_temp.c612_company('612 Four Partners Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c612_acct(f);
    a := pg_temp.c612_partner(f, '612 A', d - 60); b := pg_temp.c612_partner(f, '612 B', d - 60);
    c := pg_temp.c612_partner(f, '612 C', d - 60); dd := pg_temp.c612_partner(f, '612 D', d - 60);
    PERFORM pg_temp.c612_agreement(f, NULL, ARRAY[[a, 25, 25], [b, 25, 25], [c, 25, 25], [dd, 25, 25]], d - 60);
    c3 := pg_temp.c612_project(f, 'C612-P', d - 60);
    PERFORM spgenericpartner_saveproject(f, c3, jsonb_build_object('mode', 'Inherit', 'participants',
        jsonb_build_array(jsonb_build_object('partnerId', a), jsonb_build_object('partnerId', b))), '612-check');
    PERFORM pg_temp.c612_agreement(f, c3, ARRAY[[a, 40, 40], [c, 60, 60]], d - 60);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c3);
    IF pg_temp.c612_share(f, a, c3) <> 40000 OR pg_temp.c612_share(f, c, c3) <> 60000
       OR pg_temp.c612_share(f, b, c3) <> 0 OR pg_temp.c612_share(f, dd, c3) <> 0 THEN
        RAISE EXCEPTION 'FAIL 7a: A % B % C % D %', pg_temp.c612_share(f, a, c3), pg_temp.c612_share(f, b, c3),
            pg_temp.c612_share(f, c, c3), pg_temp.c612_share(f, dd, c3);
    END IF;
    j := pg_temp.c612_tab(f, 'project', c3);
    IF j->'agreements'->0->'notParticipating' <> '["612 C"]'::jsonb THEN
        RAISE EXCEPTION 'FAIL 7b: a non-participant in the agreement not reported: %', j->'agreements'->0->'notParticipating';
    END IF;
    RAISE NOTICE 'ok 7  agreement A 40 / C 60: A 40,000, C 60,000, B and D 0; C (not a participant) reported';

    -- 8 -----------------------------------------------------------------------
    f := pg_temp.c612_company('612 Edge Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c612_acct(f);
    a := pg_temp.c612_partner(f, '612 A', d - 60); b := pg_temp.c612_partner(f, '612 B', d - 60);
    g1 := pg_temp.c612_agreement(f, NULL, ARRAY[[a, 50, 50], [b, 50, 50]], d - 60);
    c1 := pg_temp.c612_project(f, 'C612-DRAFT', d - 60);
    p := pg_temp.c612_agreement(f, c1, ARRAY[[a, 90, 90], [b, 10, 10]], d - 60, false);           -- draft
    c2 := pg_temp.c612_project(f, 'C612-FUTURE', d - 60);
    PERFORM pg_temp.c612_agreement(f, c2, ARRAY[[a, 90, 90], [b, 10, 10]], d + 10);               -- future
    c3 := pg_temp.c612_project(f, 'C612-NEEDS', d - 60);
    PERFORM pg_temp.c612_mode(f, c3, 'Custom');                                                    -- no agreement
    c4 := pg_temp.c612_project(f, 'C612-NONE', d - 60);
    PERFORM pg_temp.c612_mode(f, c4, 'None');
    PERFORM pg_temp.c612_agreement(f, c4, ARRAY[[a, 90, 90], [b, 10, 10]], d - 60);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c1);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c2);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c3);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c4);
    IF pg_temp.c612_share(f, a, c1) <> 50000 OR pg_temp.c612_share(f, a, c2) <> 50000 OR pg_temp.c612_share(f, a, c4) <> 50000 THEN
        RAISE EXCEPTION 'FAIL 8a: draft % / future % / None % (expected the company 50,000 each)',
            pg_temp.c612_share(f, a, c1), pg_temp.c612_share(f, a, c2), pg_temp.c612_share(f, a, c4);
    END IF;
    IF pg_temp.c612_share(f, a, c3) <> 0 OR fngenericpartner_unassigned(f, 'project', c3, NULL) <> 100000
       OR pg_temp.c612_tab(f, 'project', c3)->>'currentSource' <> 'None' OR pg_temp.c612_ids(pg_temp.c612_tab(f, 'project', c3)) <> '{}' THEN
        RAISE EXCEPTION 'FAIL 8b: Custom without agreement: share %, unassigned %, tab %', pg_temp.c612_share(f, a, c3),
            fngenericpartner_unassigned(f, 'project', c3, NULL), pg_temp.c612_tab(f, 'project', c3);
    END IF;
    j := pg_temp.c612_tab(f, 'project', c1);
    IF pg_temp.c612_ids(j) <> ARRAY[g1, p] OR j->'agreements'->1->>'state' <> 'Pending' OR j->>'currentSource' <> 'InheritedCompany' THEN
        RAISE EXCEPTION 'FAIL 8c: draft project tab %', j;
    END IF;
    RAISE NOTICE 'ok 8  draft and future project agreements not applied; Custom without one = unassigned / None; None mode stays on the company';

    -- 9 -----------------------------------------------------------------------
    f := pg_temp.c612_company('612 Formal Co');
    d := fncompany_businessdate(f);
    acct := pg_temp.c612_acct(f);
    INSERT INTO genericpartnersharingmodes (farmid, mode, effectivefrom, reason, setby) VALUES (f, 'FORMAL', d - 60, '612 formal', '612-check');
    a := pg_temp.c612_partner(f, '612 A', d - 60); b := pg_temp.c612_partner(f, '612 B', d - 60);
    PERFORM pg_temp.c612_agreement(f, NULL, ARRAY[[a, 50, 50], [b, 50, 50]], d - 60);
    c3 := pg_temp.c612_project(f, 'C612-F', d - 60);
    PERFORM pg_temp.c612_agreement(f, c3, ARRAY[[a, 30, 30], [b, 70, 70]], d - 60);
    PERFORM pg_temp.c612_result(f, acct, d - 20, 100000, c3);
    j := spgenericpartner_previewallocation(f, jsonb_build_object('scope', 'Project', 'projectId', c3, 'from', d - 60, 'to', d));
    IF (SELECT (x->>'net')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = a) <> 30000
       OR (SELECT (x->>'net')::numeric FROM jsonb_array_elements(j->'partners') x WHERE (x->>'partnerId')::int = b) <> 70000 THEN
        RAISE EXCEPTION 'FAIL 9a: Formal preview %', j->'partners';
    END IF;
    e := spgenericpartner_createallocation(f, jsonb_build_object('scope', 'Project', 'projectId', c3, 'from', d - 60, 'to', d), '612-check');
    PERFORM spgenericpartner_approveallocation(f, e, (SELECT previewhash FROM genericpartnerallocations WHERE genericpartnerallocationid = e), '612-check');
    v1 := (spgenericpartner_sharing(f, 'project', c3, NULL, NULL)->'totals'->>'approved')::numeric;
    PERFORM pg_temp.c612_agreement(f, c3, ARRAY[[a, 50, 50], [b, 50, 50]], d - 5);              -- a later version
    v2 := (spgenericpartner_sharing(f, 'project', c3, NULL, NULL)->'totals'->>'approved')::numeric;
    IF v1 <> 100000 OR v2 <> v1 THEN RAISE EXCEPTION 'FAIL 9b: approved % then % after a new version', v1, v2; END IF;
    RAISE NOTICE 'ok 9  Formal: C3 preview 30,000 / 70,000; the approved run keeps its figures after a new version';

    RAISE NOTICE 'generic 612: all checks passed';
END $$;

ROLLBACK;
