-- 723 self-test: exchanges of serial / batch items, the sold-items lookup, and the
-- variant report's project split (General + every project = whole company).
-- Run after 723: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/723_VariantTrackingProjects_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    cu int; pb int; ps int; l1 int; l2 int; u1 int; u2 int; u3 int; s int; it int; itb int; r jsonb; st jsonb; ok boolean; v numeric;
    pf text; pr record; c jsonb; g jsonb; k text; tot numeric; whole numeric;
BEGIN
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 723 Customer') RETURNING genericcustomerid INTO cu;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ723 Syrup', 'bottle', 0, 10, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ723 Phone', 'piece', 0, 1000, 0, 0, true, true, false, now()) RETURNING genericproductid INTO ps;
    PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{"pickMethod":"Manual"}', 'test');
    PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{"identifierKey":"imei","identifierLabel":"IMEI"}', 'test');
    l1 := fngenericinventory_ensurebatch(f, pb, '{"lotNumber":"Z723A","expiryDate":"2029-01-31"}', 'test', 'Test', null);
    l2 := fngenericinventory_ensurebatch(f, pb, '{"lotNumber":"Z723B","expiryDate":"2029-06-30"}', 'test', 'Test', null);
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, referencetype, referenceid, trackingdetail)
    VALUES (f, pb, now()-interval '2 day', 'OpeningStock', 100, 'TestIn', 1, jsonb_build_array(
              jsonb_build_object('batchId', l1, 'quantity', 50, 'cost', 250), jsonb_build_object('batchId', l2, 'quantity', 50, 'cost', 300)));
    u1 := fngenericinventory_ensureunit(f, ps, '{"identifier":"Z723-1"}', 'test');
    u2 := fngenericinventory_ensureunit(f, ps, '{"identifier":"Z723-2"}', 'test');
    u3 := fngenericinventory_ensureunit(f, ps, '{"identifier":"Z723-3"}', 'test');
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, referencetype, referenceid, trackingdetail)
    VALUES (f, ps, now()-interval '2 day', 'OpeningStock', 3, 'TestIn', 2, jsonb_build_array(
        jsonb_build_object('unitId', u1, 'quantity', 1, 'cost', 600), jsonb_build_object('unitId', u2, 'quantity', 1, 'cost', 650),
        jsonb_build_object('unitId', u3, 'quantity', 1, 'cost', 700)));
    UPDATE genericproducts SET currentstock = CASE WHEN genericproductid = pb THEN 100 ELSE 3 END WHERE genericproductid IN (pb, ps);

    -- a paid sale: phones Z723-1 + Z723-2 (2,000) and 20 syrup from batch A (200)
    s := spgenericsale_insert(p_farmid => f, p_saledate => now()::timestamp, p_genericcustomerid => cu, p_branchid => null, p_salestype => 'Retail',
          p_saleschannel => null, p_salespersonstaffid => null, p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 2200,
          p_paymentmethod => 'Cash', p_genericcashaccountid => acct, p_receiptnumber => 'ZZ-723-S1', p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(
            jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 2, 'unitprice', 1000, 'discountamount', 0, 'unitfactor', 1,
              'tracking', jsonb_build_array(jsonb_build_object('unitId', u1), jsonb_build_object('unitId', u2))),
            jsonb_build_object('itemtype','Product','genericproductid', pb, 'quantity', 20, 'unitprice', 10, 'discountamount', 0, 'unitfactor', 1,
              'tracking', jsonb_build_array(jsonb_build_object('batchId', l1, 'quantity', 20)))),
          p_applycreditamount => 0, p_taxinclusive => false);
    PERFORM spgenericsale_approve(s, f, 'test');
    it := (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = s AND genericproductid = ps);
    itb := (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = s AND genericproductid = pb);

    -- L1 the lookup lists the two phones and batch A x20
    st := spgenericsale_soldtracking(f, s);
    IF jsonb_array_length(st) <> 2 THEN RAISE 'L1 lines %', st; END IF;
    IF (SELECT jsonb_array_length(x->'rows') FROM jsonb_array_elements(st) x WHERE (x->>'saleItemId')::int = it) <> 2 THEN RAISE 'L1 units %', st; END IF;
    IF (SELECT (x->'rows'->0->>'quantity')::numeric FROM jsonb_array_elements(st) x WHERE (x->>'saleItemId')::int = itb) <> 20 THEN RAISE 'L1 batch %', st; END IF;

    -- X1 one phone back without saying which one is refused
    ok := false; BEGIN
        PERFORM spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Faulty',
            'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 1, 'unitprice', 1000, 'discountamount', 0, 'unitfactor', 1,
                     'tracking', jsonb_build_array(jsonb_build_object('unitId', u3))))), 'test', false);
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE 'TrackingIncomplete:%'; END;
    IF NOT ok THEN RAISE 'X1 untracked serial return allowed'; END IF;

    -- X2 phone Z723-2 comes back, Z723-3 goes out instead; 5 syrup from batch A swapped for 5 from batch B
    r := spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Faulty', 'requestKey', 'zz-723-x2', 'cashAccountId', acct, 'paymentMethod', 'Cash',
            'returnLines', jsonb_build_array(
                jsonb_build_object('saleItemId', it, 'quantity', 1, 'tracking', jsonb_build_array(jsonb_build_object('unitId', u2))),
                jsonb_build_object('saleItemId', itb, 'quantity', 5, 'tracking', jsonb_build_array(jsonb_build_object('batchId', l1, 'quantity', 5)))),
            'items', jsonb_build_array(
                jsonb_build_object('itemtype','Product','genericproductid', ps, 'quantity', 1, 'unitprice', 1000, 'discountamount', 0, 'unitfactor', 1,
                    'tracking', jsonb_build_array(jsonb_build_object('unitId', u3))),
                jsonb_build_object('itemtype','Product','genericproductid', pb, 'quantity', 5, 'unitprice', 10, 'discountamount', 0, 'unitfactor', 1,
                    'tracking', jsonb_build_array(jsonb_build_object('batchId', l2, 'quantity', 5))))), 'test', false);
    IF (r->>'valueUsed')::numeric <> 1050 OR (r->>'newSaleBalance')::numeric <> 0 THEN RAISE 'X2 money %', r; END IF;
    IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u2) = 'Sold' THEN RAISE 'X2 Z723-2 still sold'; END IF;
    IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u3) <> 'Sold' THEN RAISE 'X2 Z723-3 not sold'; END IF;
    IF (SELECT disposition FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'Sold' THEN RAISE 'X2 Z723-1 changed'; END IF;
    IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = l1) <> 35 THEN RAISE 'X2 batch A %', (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = l1); END IF;
    IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericinventorybatchid = l2) <> 45 THEN RAISE 'X2 batch B'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = ps) <> 1 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = pb) <> 80 THEN RAISE 'X2 stock'; END IF;
    -- the swapped phone costs its own price (specific identification): 700
    SELECT sum(cost) INTO v FROM genericcostallocations WHERE referencetype = 'Sale' AND referenceid = (r->>'newSaleId')::int AND genericproductid = ps;
    IF v <> 700 THEN RAISE 'X2 phone cost %', v; END IF;
    -- L2 only Z723-1 and 15 of batch A are still out on the original sale
    st := spgenericsale_soldtracking(f, s);
    IF (SELECT (x->'rows'->0->>'unitId')::int FROM jsonb_array_elements(st) x WHERE (x->>'saleItemId')::int = it) <> u1
       OR (SELECT jsonb_array_length(x->'rows') FROM jsonb_array_elements(st) x WHERE (x->>'saleItemId')::int = it) <> 1 THEN RAISE 'L2 units %', st; END IF;
    IF (SELECT (x->'rows'->0->>'quantity')::numeric FROM jsonb_array_elements(st) x WHERE (x->>'saleItemId')::int = itb) <> 15 THEN RAISE 'L2 batch %', st; END IF;
    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps)) THEN
        RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pb, ps));
    END IF;

    -- P1 report: for every farm with projects, General + each project = whole company
    FOR pf IN SELECT DISTINCT farmid FROM genericprojects LOOP
        c := spgenericvariant_performance(pf, NULL, NULL, NULL);
        FOREACH k IN ARRAY ARRAY['unitsReturned', 'returns', 'boughtQty', 'boughtCost', 'additionalCosts', 'relatedExpenses', 'netRevenue', 'stockValue'] LOOP
            SELECT COALESCE(sum((x->>k)::numeric), 0) INTO whole FROM jsonb_array_elements(c) x;
            SELECT COALESCE(sum((x->>k)::numeric), 0) INTO tot FROM jsonb_array_elements(spgenericvariant_performance(pf, NULL, NULL, 0)) x;
            FOR pr IN SELECT genericprojectid FROM genericprojects WHERE farmid = pf LOOP
                tot := tot + (SELECT COALESCE(sum((x->>k)::numeric), 0) FROM jsonb_array_elements(spgenericvariant_performance(pf, NULL, NULL, pr.genericprojectid)) x);
            END LOOP;
            IF abs(tot - whole) > 0.05 THEN RAISE 'P1 % %: projects % vs company %', pf, k, tot, whole; END IF;
        END LOOP;
    END LOOP;

    RAISE 'ALL 723 TESTS PASSED (rolled back)';
END $t$;
