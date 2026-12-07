-- =============================================================================
-- Checks for 585 (Interim / Final distribution runs) with 580's enforcement
-- (spec 81/82). Fresh company, ROLLS BACK. Partners A / B 50/50.
--  1 a run marked Final on an unreviewed project is refused at approval
--  2 after the project's financial review it approves and pays; the payment
--    carries classification Final
--  3 an Interim run (the default) needs no review; payment is Interim
--  4 the class cannot change once the run is approved; bad values refused
-- =============================================================================
BEGIN;

DO $$
DECLARE
    f text; a integer; b integer; ag integer; acct integer; d date; p1 integer; s integer; prod integer; dist integer; ok boolean;
BEGIN
    f := gen_random_uuid()::text;
    INSERT INTO farms (id, farmid, name, email, type) VALUES (gen_random_uuid()::text, f, '585 Class Co', 'c585@example.com', 'Generic');
    INSERT INTO genericmodulesettings (farmid, enablepartnerships, enableprojects) VALUES (f, true, true)
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = true, enableprojects = true;
    d := fncompany_businessdate(f);
    INSERT INTO genericcashaccounts (farmid, accountname, accounttype, currentbalance, isactive)
    VALUES (f, '585 Bank', 'Bank', 100000, true) RETURNING genericcashaccountid INTO acct;
    a := spgenericpartner_save(f, NULL, jsonb_build_object('name', '585 Partner A', 'joinedDate', d - 20), '585-check');
    b := spgenericpartner_save(f, NULL, jsonb_build_object('name', '585 Partner B', 'joinedDate', d - 20), '585-check');
    ag := spgenericpartner_saveagreement(f, NULL, jsonb_build_object('name', '585 Main', 'scope', 'Company', 'method', 'Fixed',
        'effectiveFrom', d - 20, 'lines', jsonb_build_array(
            jsonb_build_object('partnerId', a, 'profitUnits', 50, 'lossUnits', 50),
            jsonb_build_object('partnerId', b, 'profitUnits', 50, 'lossUnits', 50))), '585-check');
    PERFORM spgenericpartner_approveagreement(f, ag, '585-check');
    INSERT INTO genericprojects (farmid, projectnumber, name, kind, status, startdate)
    VALUES (f, 'C585', 'Class contract', 'Contract', 'Active', d - 20) RETURNING genericprojectid INTO p1;
    INSERT INTO genericproducts (farmid, productname, trackinventory, currentstock, isactive, costprice, sellingprice)
    VALUES (f, '585 Service', false, 0, true, 0, 4000) RETURNING genericproductid INTO prod;
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (f, d::timestamp + interval '10 hours', 'Draft', NULL, acct, 4000, 4000, 4000, 0, 'Cash', 0, '585-check') RETURNING genericsaleid INTO s;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (s, f, 'Product', prod, '585 sale', 1, 4000, 1);
    PERFORM spgenericsale_approve(s, f, '585-check');
    PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', p1), '585-check');

    -- 1 -----------------------------------------------------------------------
    dist := spgenericpartner_createdistribution(f, jsonb_build_object('cashAccountId', acct, 'payDate', d, 'paymentMethod', 'Bank',
        'projectId', p1, 'lines', jsonb_build_array(jsonb_build_object('partnerId', a, 'amount', 1000))), '585-check');
    PERFORM spgenericpartner_setdistributionclass(f, dist, 'final', '585-check');
    ok := false;
    BEGIN PERFORM spgenericpartner_approvedistribution(f, dist, '{}'::jsonb, '585-check');
    EXCEPTION WHEN raise_exception THEN ok := position('review' in lower(SQLERRM)) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 1: a Final run on an unreviewed project was approved'; END IF;
    RAISE NOTICE 'ok 1  Final on an unreviewed project refused';

    -- 2 -----------------------------------------------------------------------
    PERFORM spgenericpartner_reviewscope(f, p1, jsonb_build_object('acknowledgeOpen', true), '585-check');
    PERFORM spgenericpartner_approvedistribution(f, dist, '{}'::jsonb, '585-check');
    PERFORM spgenericpartner_paydistribution(f, dist, NULL, d, '585-check');
    IF (SELECT distributionclass FROM genericownercontributiondraws WHERE farmid = f AND partnermovement = 'ProfitDistribution' AND status = 'Posted') <> 'Final' THEN
        RAISE EXCEPTION 'FAIL 2: payment not marked Final';
    END IF;
    RAISE NOTICE 'ok 2  after review: approved, paid, payment marked Final';

    -- 3 / 4 -------------------------------------------------------------------
    ok := false;
    BEGIN PERFORM spgenericpartner_setdistributionclass(f, dist, 'Interim', '585-check');
    EXCEPTION WHEN raise_exception THEN ok := position('draft' in SQLERRM) > 0; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 4: class changed after approval'; END IF;
    PERFORM spgenericpartner_reopenreview(f, p1, 'More costs expected', '585-check');
    dist := spgenericpartner_createdistribution(f, jsonb_build_object('cashAccountId', acct, 'payDate', d, 'paymentMethod', 'Bank',
        'projectId', p1, 'lines', jsonb_build_array(jsonb_build_object('partnerId', b, 'amount', 500))), '585-check');
    ok := false;
    BEGIN PERFORM spgenericpartner_setdistributionclass(f, dist, 'Special', '585-check');
    EXCEPTION WHEN raise_exception THEN ok := TRUE; END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 4: bad class accepted'; END IF;
    PERFORM spgenericpartner_approvedistribution(f, dist, '{}'::jsonb, '585-check');
    PERFORM spgenericpartner_paydistribution(f, dist, NULL, d, '585-check');
    IF (SELECT distributionclass FROM genericownercontributiondraws WHERE farmid = f AND partnerid = b AND status = 'Posted' AND partnermovement = 'ProfitDistribution') <> 'Interim' THEN
        RAISE EXCEPTION 'FAIL 3: default payment not Interim';
    END IF;
    RAISE NOTICE 'ok 3  Interim (default) needs no review; payment marked Interim';
    RAISE NOTICE 'ok 4  class locked once approved; bad values refused';

    RAISE NOTICE 'generic 585: all checks passed';
END $$;

ROLLBACK;
