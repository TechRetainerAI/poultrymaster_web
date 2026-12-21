-- 722 self-test: variant performance (reconciles with the P&L) and exchanges.
-- Run after 721 + 722: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/722_VariantReportsExchange_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    sup int; cu int; aSize int; aColor int; polo int; vM int; vL int; vBlack int; vWhite int; mb int; lw int; pu int; s int; w int;
    r jsonb; rows jsonb; v numeric; v2 numeric; cash0 numeric; bal0 numeric; today date := (now() AT TIME ZONE 'utc')::date; it int; ok boolean;
BEGIN
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 722 Supplier') RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 722 Customer') RETURNING genericcustomerid INTO cu;
    aSize := (spgenericattribute_save(f, NULL, '{"name":"ZZ722 Size","values":[{"label":"Medium"},{"label":"Large"}]}', 'test')->>'attributeId')::int;
    aColor := (spgenericattribute_save(f, NULL, '{"name":"ZZ722 Color","values":[{"label":"Black"},{"label":"White"}]}', 'test')->>'attributeId')::int;
    SELECT valueid INTO vM FROM genericproductattributevalues WHERE attributeid = aSize AND label = 'Medium';
    SELECT valueid INTO vL FROM genericproductattributevalues WHERE attributeid = aSize AND label = 'Large';
    SELECT valueid INTO vBlack FROM genericproductattributevalues WHERE attributeid = aColor AND label = 'Black';
    SELECT valueid INTO vWhite FROM genericproductattributevalues WHERE attributeid = aColor AND label = 'White';
    polo := (spgenericfamily_save(f, NULL, jsonb_build_object('name', 'ZZ722 Shirt', 'attributes', jsonb_build_array(aSize, aColor),
             'defaults', jsonb_build_object('unit', 'piece', 'recognition', 'DEFERRED', 'salesTax', jsonb_build_object('mode', 'ZeroRated'),
                                            'purchaseTax', jsonb_build_object('mode', 'ZeroRated'))), 'test')->>'familyId')::int;
    PERFORM spgenericfamily_generate(f, polo, jsonb_build_object('combos', jsonb_build_array(
        jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vM), jsonb_build_object('attributeId', aColor, 'valueId', vBlack)), 'sku', 'ZZ722-MB', 'sellingPrice', 50),
        jsonb_build_object('values', jsonb_build_array(jsonb_build_object('attributeId', aSize, 'valueId', vL), jsonb_build_object('attributeId', aColor, 'valueId', vWhite)), 'sku', 'ZZ722-LW', 'sellingPrice', 60))), false, 'test');
    mb := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ722-MB');
    lw := (SELECT genericproductid FROM genericproducts WHERE farmid = f AND sku = 'ZZ722-LW');
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-722-1', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(
              jsonb_build_object('genericproductid', mb, 'quantity', 10, 'unitcost', 30, 'discountamount', 0, 'unitfactor', 1),
              jsonb_build_object('genericproductid', lw, 'quantity', 10, 'unitcost', 35, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');

    -- a customer buys 2 Medium Black (100), paid in full
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 100, 'Cash', acct, 'ZZ-722-S1', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', mb, 'quantity', 2, 'unitprice', 50, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    it := (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = s);

    -- E1 preview changes nothing
    r := spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Wrong size', 'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('genericproductid', lw, 'quantity', 1, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')),
            'amountPaid', 10, 'paymentMethod', 'Cash', 'cashAccountId', acct), 'test', true);
    IF (r->>'valueUsed')::numeric <> 50 OR r->>'method' <> 'RefundAndPay' OR (r->>'newSaleTotal')::numeric <> 60 OR NOT (r->>'preview')::boolean THEN RAISE 'E1 preview %', r; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = mb) <> 8 OR EXISTS (SELECT 1 FROM genericsaleexchanges WHERE originalsaleid = s) THEN RAISE 'E1 preview wrote'; END IF;

    -- E2 exchange one Medium Black for one Large White: 50 credit + 10 cash
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    bal0 := (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu);
    r := spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Wrong size', 'requestKey', 'zz-722-ex1',
            'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('genericproductid', lw, 'quantity', 1, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')),
            'amountPaid', 10, 'paymentMethod', 'Cash', 'cashAccountId', acct), 'test', false);
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = mb) <> 9 THEN RAISE 'E2 returned stock'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = lw) <> 9 THEN RAISE 'E2 replacement stock'; END IF;
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) - cash0 <> 10 THEN RAISE 'E2 cash'; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> bal0 THEN
        RAISE 'E2 customer balance % -> %', bal0, (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu); END IF;
    IF (SELECT status FROM genericsales WHERE genericsaleid = (r->>'newSaleId')::int) <> 'Approved'
       OR (SELECT paymentstatus FROM genericsales WHERE genericsaleid = (r->>'newSaleId')::int) <> 'Paid' THEN RAISE 'E2 new sale %', r; END IF;
    IF jsonb_array_length(spgenericsale_exchanges(f, s)) <> 1 OR jsonb_array_length(spgenericsale_exchanges(f, (r->>'newSaleId')::int)) <> 1 THEN RAISE 'E2 link'; END IF;
    -- the same request again does nothing more
    r := spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Wrong size', 'requestKey', 'zz-722-ex1',
            'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('genericproductid', lw, 'quantity', 1, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product'))), 'test', false);
    IF NOT COALESCE((r->>'duplicate')::boolean, false) OR (SELECT currentstock FROM genericproducts WHERE genericproductid = lw) <> 9 THEN RAISE 'E2 repeat'; END IF;
    -- paying more than is left is refused
    ok := false; BEGIN
        PERFORM spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Again', 'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('genericproductid', lw, 'quantity', 1, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')),
            'amountPaid', 40, 'paymentMethod', 'Cash', 'cashAccountId', acct), 'test', false);
    EXCEPTION WHEN OTHERS THEN ok := SQLERRM LIKE 'ExchangePaid:%'; END;
    IF NOT ok THEN RAISE 'E2 overpay allowed'; END IF;

    -- E3 walk-in: the 50 for the returned shirt pays most of the new one (60); 10 extra in cash
    w := spgenericsale_insert(f, now()::timestamp, NULL, null, 'WalkInSale', null, null, 0, 0, 50, 'Cash', acct, 'ZZ-722-W1', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', mb, 'quantity', 1, 'unitprice', 50, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(w, f, 'test');
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericsale_exchange(f, w, jsonb_build_object('reason', 'Colour', 'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = w), 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('genericproductid', lw, 'quantity', 1, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')),
            'amountPaid', 10, 'paymentMethod', 'Cash', 'cashAccountId', acct), 'test', false);
    IF (r->>'refunded')::numeric <> 0 OR (r->>'valueUsed')::numeric <> 50 OR (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) - cash0 <> 10 THEN RAISE 'E3 walk-in %', r; END IF;

    -- E4 a sale still owed: the returned value comes off the old debt, the new sale is owed as usual
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-722-S4', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', mb, 'quantity', 2, 'unitprice', 50, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    bal0 := (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu);
    r := spgenericsale_exchange(f, s, jsonb_build_object('reason', 'Wrong size', 'returnLines', jsonb_build_array(jsonb_build_object('saleItemId', (SELECT genericsaleitemid FROM genericsaleitems WHERE genericsaleid = s), 'quantity', 1)),
            'items', jsonb_build_array(jsonb_build_object('genericproductid', lw, 'quantity', 1, 'unitprice', 60, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product'))), 'test', false);
    IF r->>'method' <> 'OffOldDebt' OR (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 50
       OR (SELECT balance FROM genericsales WHERE genericsaleid = (r->>'newSaleId')::int) <> 60 THEN RAISE 'E4 %', r; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) - bal0 <> 10 THEN RAISE 'E4 customer owes %', (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) - bal0; END IF;
    -- E5 reversing the replacement sale puts its stock back like any sale
    PERFORM spgenericsale_reverse(f, (r->>'newSaleId')::int, 'EnteredInError', 'test', '{}'::jsonb, NULL, 'zz-722-rev', 'test');
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = lw) <> 8 THEN RAISE 'E5 reverse stock %', (SELECT currentstock FROM genericproducts WHERE genericproductid = lw); END IF;

    -- P1 performance rows add up to the P&L (Test 29): revenue and cost of goods sold
    rows := spgenericvariant_performance(f, today, today);
    v := (SELECT sum((x->>'netRevenue')::numeric) FROM jsonb_array_elements(rows) x);
    v2 := (SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) x WHERE x.section = 'revenue' AND x.line IN ('Sales', 'Sales returns'));
    IF abs(v - v2) > 0.05 THEN RAISE 'P1 revenue % vs P&L %', v, v2; END IF;
    v := (SELECT sum((x->>'cogs')::numeric) FROM jsonb_array_elements(rows) x);
    v2 := (SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) x WHERE x.section = 'direct' AND x.productid IS NOT NULL AND x.line <> 'Inventory purchases');
    IF abs(v - COALESCE(v2, 0)) > 0.05 THEN RAISE 'P1 cogs % vs P&L %', v, v2; END IF;
    -- the shirt family: 3 sold, 2 returned, 2 replacements sold
    -- sold: 2 + 1 + 2 Medium Black, 1 + 1 Large White (the reversed one is not counted); returned 3
    IF (SELECT sum((x->>'unitsSold')::numeric) FROM jsonb_array_elements(rows) x WHERE (x->>'familyId')::int = polo) <> 7
       OR (SELECT sum((x->>'unitsReturned')::numeric) FROM jsonb_array_elements(rows) x WHERE (x->>'familyId')::int = polo) <> 3 THEN
        RAISE 'P1 family units % %', (SELECT sum((x->>'unitsSold')::numeric) FROM jsonb_array_elements(rows) x WHERE (x->>'familyId')::int = polo),
            (SELECT sum((x->>'unitsReturned')::numeric) FROM jsonb_array_elements(rows) x WHERE (x->>'familyId')::int = polo); END IF;
    IF (SELECT (x->>'stock')::numeric FROM jsonb_array_elements(rows) x WHERE (x->>'productId')::int = lw) <> 8 THEN RAISE 'P1 stock'; END IF;
    -- P2 stock by project: General + each project = whole company
    v := (SELECT sum((x->>'stockValue')::numeric) FROM jsonb_array_elements(spgenericvariant_performance(f, today, today)) x);
    v2 := (SELECT sum((x->>'stockValue')::numeric) FROM jsonb_array_elements(spgenericvariant_performance(f, today, today, 0)) x)
        + COALESCE((SELECT sum((x->>'stockValue')::numeric) FROM genericprojects pr
                    CROSS JOIN LATERAL jsonb_array_elements(spgenericvariant_performance(f, today, today, pr.genericprojectid)) x
                    WHERE pr.farmid = f), 0);
    IF abs(v - v2) > 0.05 THEN RAISE 'P2 project stock % vs %', v, v2; END IF;

    RAISE EXCEPTION 'RESULT (rolled back): ALL 722 TESTS PASSED';
END $t$;
