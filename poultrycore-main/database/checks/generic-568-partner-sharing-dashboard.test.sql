-- =============================================================================
-- Checks for 568 (Profit Sharing dashboard data) on a fresh test company,
-- spec scenario (50/30/20, 120,000 profit). Self-contained: ROLLS BACK.
--  1 one agreement: profit / loss percentages 50 / 30 / 20, not "varies"
--  2 the dashboard reconciles: sum of partner shares = net result (nothing
--    unassigned), per-project results add up to the net, monthly shares add
--    up to each partner's estimate
--  3 a second agreement version from today: percentages "vary" (null), both
--    agreements listed with their days
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c568_company(p_name text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE v text := gen_random_uuid()::text;
BEGIN
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, v, p_name, 'c567@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships) VALUES (v, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true;
    RETURN v;
END $$;

CREATE FUNCTION pg_temp.c568_setup(f text, d0 date) RETURNS integer[] LANGUAGE plpgsql AS $$
DECLARE a integer; b integer; c integer; ag integer; acct integer;
BEGIN
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '568 Bank', 'Bank', 0, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '568 Partner A', 'joinedDate', d0), '568-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '568 Partner B', 'joinedDate', d0), '568-check');
    c := spgenericpartner_save(f, NULL, jsonb_build_object('name', '568 Partner C', 'joinedDate', d0), '568-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '568 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d0, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 30, 'lossUnits', 30),
            jsonb_build_object('partnerId', c, 'profitUnits', 20, 'lossUnits', 20))), '568-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '568-check');
    PERFORM spgenericpartner_recordmovement(f, a, 'Contribution', 100000, acct, d0::timestamp, 'Bank', NULL, '568 capital', TRUE, NULL, '568-check');
    PERFORM spgenericpartner_recordmovement(f, b, 'Contribution', 60000, acct, d0::timestamp, 'Bank', NULL, '568 capital', TRUE, NULL, '568-check');
    PERFORM spgenericpartner_recordmovement(f, c, 'Contribution', 40000, acct, d0::timestamp, 'Bank', NULL, '568 capital', TRUE, NULL, '568-check');
    RETURN ARRAY[a, b, c, acct];
END $$;

-- one day of trading: revenue 175,000, costs 115,000 (COGS-like 100,000 + other 15,000)
CREATE FUNCTION pg_temp.c568_trade(f text, acct integer, d date) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p integer; s integer; cat integer;
BEGIN
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
    VALUES (f, '568 Service ' || d, false, 0, true, 0, 175000) RETURNING genericproductid INTO p;
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, 175000, 175000, 175000, 0, 'Cash', 0, '568-check')
    RETURNING genericsaleid INTO s;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (s, f, 'Product', p, '568 sale', 1, 175000, 1);
    PERFORM spgenericsale_approve(s, f, '568-check');
    cat := spgenericexpensecategory_ensurenamed(f, '568 Costs', '568 check');
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, createdby, amountpaid)
    VALUES (f, d::timestamp, cat, '568 cost of goods', 100000, 'NonCash', 'Approved', '568-check', 100000),
           (f, d::timestamp, cat, '568 other costs',    15000, 'NonCash', 'Approved', '568-check', 15000);
END $$;

DO $$
DECLARE f text; ids integer[]; d0 date; d1 date; d2 date; j jsonb; ag integer;
BEGIN
    f := pg_temp.c568_company('568 Dashboard Co');
    d2 := fncompany_businessdate(f); d1 := d2 - 1; d0 := d2 - 2;
    ids := pg_temp.c568_setup(f, d0);
    PERFORM pg_temp.c568_trade(f, ids[4], d1);
    PERFORM pg_temp.c568_trade(f, ids[4], d2);
    j := spgenericpartner_sharing(f);

    -- 1
    IF (j->>'percentagesVary')::boolean OR
       (SELECT string_agg((x->>'profitPct')::numeric::int::text || '/' || (x->>'lossPct')::numeric::int::text, ',' ORDER BY x->>'name')
        FROM jsonb_array_elements(j->'partners') x) <> '50/50,30/30,20/20' THEN
        RAISE EXCEPTION 'FAIL 1: percentages % (vary %)', (SELECT jsonb_agg(jsonb_build_array(x->>'name', x->'profitPct', x->'lossPct')) FROM jsonb_array_elements(j->'partners') x), j->'percentagesVary';
    END IF;
    RAISE NOTICE 'ok 1  one agreement: profit/loss 50/30/20';

    -- 2
    IF (j->>'netResult')::numeric <> 120000 OR (j->'totals'->>'estimated')::numeric <> 120000 OR (j->>'unassigned')::numeric <> 0
       OR (SELECT SUM((x->>'result')::numeric) FROM jsonb_array_elements(j->'byProjectNet') x) <> 120000
       OR (SELECT SUM((x->>'estimated')::numeric) FROM jsonb_array_elements(j->'monthly') x) <> 120000
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(j->'partners') p
                  WHERE (p->>'estimated')::numeric <> (SELECT COALESCE(SUM((m->>'estimated')::numeric), 0) FROM jsonb_array_elements(j->'monthly') m
                                                        WHERE (m->>'partnerId')::int = (p->>'partnerId')::int)) THEN
        RAISE EXCEPTION 'FAIL 2: net % estimated % unassigned % projects % monthly %', j->'netResult', j->'totals'->'estimated', j->'unassigned',
            (SELECT SUM((x->>'result')::numeric) FROM jsonb_array_elements(j->'byProjectNet') x),
            (SELECT SUM((x->>'estimated')::numeric) FROM jsonb_array_elements(j->'monthly') x);
    END IF;
    RAISE NOTICE 'ok 2  dashboard reconciles: shares = net 120,000, projects and months add up';

    -- 3
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '568 v2', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d2, 'supersedesId', (SELECT genericpartneragreementid FROM genericpartneragreements WHERE farmid = f AND status = 'Approved'),
        'lines', jsonb_build_array(jsonb_build_object('partnerId', ids[1], 'profitUnits', 40, 'lossUnits', 40),
                                   jsonb_build_object('partnerId', ids[2], 'profitUnits', 40, 'lossUnits', 40),
                                   jsonb_build_object('partnerId', ids[3], 'profitUnits', 20, 'lossUnits', 20))), '568-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '568-check');
    j := spgenericpartner_sharing(f);
    IF NOT (j->>'percentagesVary')::boolean OR jsonb_array_length(j->'agreements') <> 2
       OR EXISTS (SELECT 1 FROM jsonb_array_elements(j->'partners') x WHERE x->>'profitPct' IS NOT NULL)
       OR (j->'totals'->>'estimated')::numeric <> 120000 THEN
        RAISE EXCEPTION 'FAIL 3: vary % agreements % estimated %', j->'percentagesVary', jsonb_array_length(j->'agreements'), j->'totals'->'estimated';
    END IF;
    RAISE NOTICE 'ok 3  two agreement versions in the period: percentages shown as varying, both listed';

    RAISE NOTICE 'generic 568: all checks passed';
END $$;

ROLLBACK;
