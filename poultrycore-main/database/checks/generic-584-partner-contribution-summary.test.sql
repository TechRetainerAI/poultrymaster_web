-- =============================================================================
-- Checks for 584 (Partner Contribution Summary) on a fresh company. ROLLS BACK.
--   A: 10,000 cash (General, 40 days ago); 6,000 cash split First 3,000 /
--      General 3,000 (5 days ago)
--   B: opening capital 2,000 (non-cash, 60 days ago); 4,000 cash to First
--      (5 days ago), then reversed
--  1 all time: cash 20,000, reversed 4,000, opening 2,000, net 18,000,
--    3 entries (the split one counted once), 2 partners; A 16,000, B 2,000
--  2 First Contract only: 3,000 (A's part) + 4,000 - 4,000 (B) = 3,000;
--    General only: 10,000 + 3,000 + 2,000 = 15,000
--  3 last 10 days: cash 10,000, reversed 4,000, no opening -> 6,000;
--    opening excluded on request -> all-time net 16,000
--  4 drill-down: the split entry's row carries both scopes; a partner filter
--    narrows everything; byMonth adds up to the net
--  5 repayments / withdrawals / loans never count as contributions
-- =============================================================================
BEGIN;

DO $$
DECLARE
    f text; a integer; b integer; acct integer; d date; p1 integer; e integer; eb integer; j jsonb; v numeric;
BEGIN
    f := gen_random_uuid()::text;
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, f, '584 Summary Co', 'c584@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (f, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    d := fncompany_businessdate(f);
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '584 Bank', 'Bank', 100000, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '584 Partner A', 'joinedDate', d - 90), '584-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '584 Partner B', 'joinedDate', d - 90), '584-check');
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, 'C584-FIRST', 'First contract', 'Contract', 'Active', d - 90) RETURNING genericprojectid INTO p1;

    INSERT INTO genericpartneropeningbalances (farmid, genericpartnerid, genericprojectid, cutoffdate, capitalamount, currentamount, createdby)
    VALUES (f, b, NULL, d - 60, 2000, 0, '584-check');
    PERFORM spgenericpartner_recordmovement(f, a, 'Contribution', 10000, acct, (d - 40)::timestamp, 'Bank', 'DEP-1', '584 capital', TRUE, NULL, '584-check');
    e := spgenericpartner_recordmovement(f, a, 'Contribution', 6000, acct, (d - 5)::timestamp, 'Cash', 'DEP-2', '584 split', FALSE, NULL, '584-check');
    PERFORM spgenericproject_attach(f, 'OwnerEntry', e, jsonb_build_object('splits', jsonb_build_array(
        jsonb_build_object('projectId', p1, 'amount', 3000, 'costClass', 'Financing'))), '584-check');
    PERFORM spgenericpartner_approvemovement(f, e, NULL, '584-check');
    eb := spgenericpartner_recordmovement(f, b, 'Contribution', 4000, acct, (d - 5)::timestamp, 'Bank', 'DEP-3', '584 b', FALSE, NULL, '584-check');
    PERFORM spgenericproject_attach(f, 'OwnerEntry', eb, jsonb_build_object('projectId', p1, 'costClass', 'Financing'), '584-check');
    PERFORM spgenericpartner_approvemovement(f, eb, NULL, '584-check');
    PERFORM spgenericownerentry_reverse(f, eb, 'Paid into the wrong company', '584-check');
    -- not contributions
    PERFORM spgenericpartner_recordmovement(f, a, 'CapitalWithdrawal', 500, acct, (d - 2)::timestamp, 'Bank', NULL, '584 w', TRUE, NULL, '584-check');

    -- 1 -----------------------------------------------------------------------
    j := spgenericpartner_contributionsummary(f);
    IF (j->'totals'->>'cashContributions')::numeric <> 20000 OR (j->'totals'->>'reversed')::numeric <> 4000
       OR (j->'totals'->>'openingCapital')::numeric <> 2000 OR (j->'totals'->>'netContributed')::numeric <> 18000
       OR (j->'totals'->>'entries')::int <> 3 OR (j->'totals'->>'partners')::int <> 2 THEN
        RAISE EXCEPTION 'FAIL 1: totals %', j->'totals';
    END IF;
    IF (SELECT (x->>'netContributed')::numeric FROM jsonb_array_elements(j->'byPartner') x WHERE (x->>'partnerId')::int = a) <> 16000
       OR (SELECT (x->>'netContributed')::numeric FROM jsonb_array_elements(j->'byPartner') x WHERE (x->>'partnerId')::int = b) <> 2000 THEN
        RAISE EXCEPTION 'FAIL 1: by partner %', j->'byPartner';
    END IF;
    RAISE NOTICE 'ok 1  all time: cash 20,000, reversed 4,000, opening 2,000, net 18,000; 3 entries, 2 partners; A 16,000 / B 2,000';

    -- 2 -----------------------------------------------------------------------
    j := spgenericpartner_contributionsummary(f, NULL, NULL, NULL, 'project', p1);
    IF (j->'totals'->>'netContributed')::numeric <> 3000 OR (j->'totals'->>'cashContributions')::numeric <> 7000 THEN
        RAISE EXCEPTION 'FAIL 2: First Contract %', j->'totals';
    END IF;
    j := spgenericpartner_contributionsummary(f, NULL, NULL, NULL, 'general', NULL);
    IF (j->'totals'->>'netContributed')::numeric <> 15000 THEN RAISE EXCEPTION 'FAIL 2: General %', j->'totals'; END IF;
    RAISE NOTICE 'ok 2  First Contract 3,000 (7,000 in, 4,000 reversed); General 15,000';

    -- 3 -----------------------------------------------------------------------
    j := spgenericpartner_contributionsummary(f, d - 10, NULL);
    IF (j->'totals'->>'netContributed')::numeric <> 6000 OR (j->'totals'->>'openingCapital')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 3: last 10 days %', j->'totals';
    END IF;
    j := spgenericpartner_contributionsummary(f, NULL, NULL, NULL, 'all', NULL, FALSE);
    IF (j->'totals'->>'netContributed')::numeric <> 16000 THEN RAISE EXCEPTION 'FAIL 3: without opening %', j->'totals'; END IF;
    RAISE NOTICE 'ok 3  last 10 days 6,000; opening excluded 16,000';

    -- 4 -----------------------------------------------------------------------
    j := spgenericpartner_contributionsummary(f, NULL, NULL, a);
    IF jsonb_array_length((SELECT x->'scopes' FROM jsonb_array_elements(j->'rows') x WHERE (x->>'entryId')::int = e AND x->>'kind' = 'Cash')) <> 2
       OR (SELECT (x->>'amount')::numeric FROM jsonb_array_elements(j->'rows') x WHERE (x->>'entryId')::int = e AND x->>'kind' = 'Cash') <> 6000 THEN
        RAISE EXCEPTION 'FAIL 4: split row %', j->'rows';
    END IF;
    IF (j->'totals'->>'netContributed')::numeric <> 16000 OR jsonb_array_length(j->'byPartner') <> 1 THEN RAISE EXCEPTION 'FAIL 4: partner filter'; END IF;
    SELECT SUM((m->>'net')::numeric) INTO v FROM jsonb_array_elements(spgenericpartner_contributionsummary(f)->'byMonth') m;
    IF v <> 18000 THEN RAISE EXCEPTION 'FAIL 4: months add to %', v; END IF;
    RAISE NOTICE 'ok 4  split entry shows both scopes; partner filter narrows; months add to 18,000';

    -- 5 -----------------------------------------------------------------------
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(spgenericpartner_contributionsummary(f)->'rows') x WHERE (x->>'amount')::numeric = 500) THEN
        RAISE EXCEPTION 'FAIL 5: a withdrawal appears';
    END IF;
    RAISE NOTICE 'ok 5  withdrawals (and repayments / loans by construction) never count';

    RAISE NOTICE 'generic 584: all checks passed';
END $$;

ROLLBACK;
