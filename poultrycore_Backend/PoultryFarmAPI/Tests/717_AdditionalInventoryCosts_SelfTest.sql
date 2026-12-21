-- 717 self-test: additional inventory costs (landed cost).
-- Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/717_AdditionalInventoryCosts_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    sup int; ship int; cu int; pa int; pb int; pc int; pe int; pu int; pu2 int; pu3 int; pu4 int; s int; s2 int;
    cat int; ic int; ic2 int; cr int; ex int; u1 int; u2 int; u3 int; lay int;
    r jsonb; v numeric; v2 numeric; e0 numeric; cash0 numeric; ok boolean; msg text; today date := (now() AT TIME ZONE 'utc')::date;
BEGIN
    PERFORM spgenericinventorycostcategory_ensure(f);
    cat := (SELECT categoryid FROM genericinventorycostcategories WHERE farmid = f AND name = 'Shipping & Freight');
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 717 Goods Supplier') RETURNING genericsupplierid INTO sup;
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 717 Shipping Co') RETURNING genericsupplierid INTO ship;
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 717 Customer') RETURNING genericcustomerid INTO cu;

    -- L1 deferred stock, cost on all of it: 100 @ 10, shipping 200 by quantity -> 12 each
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 717 Tiles', 'box', 0, 20, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO pa;
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-717-1', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pa, 'quantity', 100, 'unitcost', 10, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    lay := (SELECT genericcostlayerid FROM genericcostlayers WHERE purchaseid = pu);
    e0 := (SELECT e.amount FROM genericexpenses e JOIN genericpurchases p ON p.genericexpenseid = e.genericexpenseid WHERE p.genericpurchaseid = pu);
    v := (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'Purchase' AND b.documentid = pu);

    -- preview first: nothing is written
    r := spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 200,
            'allocationMethod', 'ByQuantity', 'targets', jsonb_build_array(jsonb_build_object('type', 'PurchaseLine',
            'purchaseItemId', (SELECT genericpurchaseitemid FROM genericpurchaseitems WHERE genericpurchaseid = pu)))));
    IF (r->'totals'->>'deferredNow')::numeric <> 200 OR (r->>'unallocated')::numeric <> 0 THEN RAISE 'L1 preview %', r; END IF;
    IF (SELECT totalcost FROM genericcostlayers WHERE genericcostlayerid = lay) <> 1000 THEN RAISE 'L1 preview wrote'; END IF;

    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 200,
            'reference', 'BL-717', 'allocationMethod', 'ByQuantity', 'requestKey', 'zz-717-1',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Purchase', 'productId', pa) - 'type' || jsonb_build_object('type', 'Layer', 'layerId', lay))), 'test');
    ic := (r->>'costId')::int;
    IF r->>'number' NOT LIKE 'IC-%' OR r->>'state' <> 'Deferred' THEN RAISE 'L1 header %', r; END IF;
    IF (SELECT unitcost FROM genericcostlayers WHERE genericcostlayerid = lay) <> 12
       OR (SELECT deferredremainingcost FROM genericcostlayers WHERE genericcostlayerid = lay) <> 1200 THEN RAISE 'L1 layer'; END IF;
    IF (SELECT e.amount FROM genericexpenses e JOIN genericpurchases p ON p.genericexpenseid = e.genericexpenseid WHERE p.genericpurchaseid = pu) <> e0 THEN
        RAISE 'L1 purchase expense moved'; END IF;
    IF (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = ic) <> 200 THEN RAISE 'L1 not owed'; END IF;
    IF (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'Purchase' AND b.documentid = pu) <> v THEN RAISE 'L1 goods supplier changed'; END IF;
    IF EXISTS (SELECT 1 FROM genericexpenses WHERE farmid = f AND sourceid IN (SELECT eventid FROM genericinventorycostevents WHERE inventorycostid = ic)
               AND fngenericlandedcost_iscostrow(sourcetype) AND NOT isdeleted AND amount <> 0) THEN RAISE 'L1 expensed while all in stock'; END IF;
    -- same request again: same cost, nothing doubled
    IF (spgenericinventorycost_post(f, jsonb_build_object('requestKey', 'zz-717-1', 'costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 200,
            'targets', jsonb_build_array(jsonb_build_object('type', 'Layer', 'layerId', lay))), 'test')->>'costId')::int <> ic
       OR (SELECT totalcost FROM genericcostlayers WHERE genericcostlayerid = lay) <> 1200 THEN RAISE 'L1 idempotent'; END IF;
    -- a sale after the cost draws at the new cost
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-717-S1', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pa, 'quantity', 10, 'unitprice', 20, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    IF (SELECT sum(a.cost) FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        WHERE m.referencetype = 'Sale' AND m.referenceid = s) <> 120 THEN RAISE 'L1 sale cost'; END IF;

    -- L2 late cost: 30 of 100 already sold, cost 200 -> 60 to COGS now, 140 deferred
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 717 Paint', 'tin', 0, 20, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO pb;
    pu2 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-717-2', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 100, 'unitcost', 10, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu2, f, 'test');
    s2 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-717-S2', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 30, 'unitprice', 20, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s2, f, 'test');
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 200,
            'amountPaid', 50, 'cashAccountId', acct, 'paymentMethod', 'Cash', 'allocationMethod', 'ByQuantity',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Product', 'productId', pb))), 'test');
    ic2 := (r->>'costId')::int;
    IF r->>'state' <> 'PartiallyRecognized' OR (r->>'remainingDeferred')::numeric <> 140 OR (r->>'recognized')::numeric <> 60 THEN RAISE 'L2 state %', r; END IF;
    IF (SELECT sum(amount) FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericLandedSaleCost' AND NOT isdeleted
        AND sourceid = (r->'events'->0->>'eventId')::int) <> 60 THEN RAISE 'L2 COGS row'; END IF;
    IF (SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) x WHERE x.line = 'Cost of goods sold') IS NULL THEN RAISE 'L2 P&L line'; END IF;
    IF (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pu2) <> 840 THEN RAISE 'L2 layer'; END IF;
    IF cash0 - (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> 50 THEN RAISE 'L2 cash'; END IF;
    IF (r->>'balance')::numeric <> 150 THEN RAISE 'L2 balance %', r->>'balance'; END IF;
    -- returning sold stock after the cost: its share comes back to stock
    PERFORM spgenericsale_reverse(f, s2, 'EnteredInError', 'test', '{}'::jsonb, NULL, 'zz-717-rev2', 'test');
    IF (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pu2) <> 1200
       OR (SELECT remainingdeferred FROM fngenericlandedcost_coststate(ic2)) <> 200 THEN
        RAISE 'L2 restore % %', (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pu2), (SELECT remainingdeferred FROM fngenericlandedcost_coststate(ic2)); END IF;

    -- L3 reverse: stock cost back, the payment becomes supplier credit, nothing owed
    r := spgenericinventorycost_reverse(f, ic2, jsonb_build_object('reason', 'wrong invoice'), 'test');
    IF r->>'status' <> 'Reversed' THEN RAISE 'L3 status'; END IF;
    IF (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pu2) <> 1000 THEN RAISE 'L3 layer'; END IF;
    IF EXISTS (SELECT 1 FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = ic2) THEN RAISE 'L3 still payable'; END IF;
    IF (SELECT COALESCE(sum(amount), 0) FROM genericexpenses WHERE farmid = f AND NOT isdeleted AND fngenericlandedcost_iscostrow(sourcetype)
        AND sourceid IN (SELECT eventid FROM genericinventorycostevents WHERE inventorycostid = ic2)) <> 0 THEN RAISE 'L3 P&L not zero'; END IF;

    -- L4 serialised, equal per item, one already sold; tax recoverable
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 717 Car', 'unit', 0, 9000, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO pc;
    PERFORM spgenericproduct_settracking(f, pc, 'Serial', '{}', 'test', NULL);
    pu3 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-717-3', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pc, 'quantity', 3, 'unitcost', 5000, 'discountamount', 0, 'unitfactor', 1,
                     'tracking', '[{"identifier":"VIN717A","cost":4000},{"identifier":"VIN717B","cost":5000},{"identifier":"VIN717C","cost":6000}]'::jsonb)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu3, f, 'test');
    u1 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = pc AND identifiervalue = 'VIN717A');
    u2 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = pc AND identifiervalue = 'VIN717B');
    u3 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = pc AND identifiervalue = 'VIN717C');
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-717-S3', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pc, 'quantity', 1, 'unitprice', 9000, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
                            'tracking', jsonb_build_array(jsonb_build_object('unitId', u1)))), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 301, 'taxAmount', 30,
            'recoverability', 'FullyRecoverable', 'allocationMethod', 'EqualPerTarget',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u1), jsonb_build_object('type', 'Unit', 'unitId', u2),
                                         jsonb_build_object('type', 'Unit', 'unitId', u3))), 'test');
    IF (r->>'capital')::numeric <> 301 OR (r->>'total')::numeric <> 331 OR (r->>'balance')::numeric <> 331 THEN RAISE 'L4 money %', r; END IF;
    IF (SELECT string_agg((x->>'amount'), ',' ORDER BY (x->>'lineNumber')::int) FROM jsonb_array_elements(r->'lines') x) <> '100.33,100.33,100.34' THEN
        RAISE 'L4 rounding %', r->'lines'; END IF;
    IF (r->>'recognized')::numeric <> 100.33 THEN RAISE 'L4 sold car share %', r->>'recognized'; END IF;
    IF (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u3 AND remainingquantity > 0) <> 6100.34 THEN RAISE 'L4 car C cost'; END IF;
    -- tax rows only when tax is on for the company; never part of the stock cost
    IF EXISTS (SELECT 1 FROM genericcompanytaxsettings WHERE lower(farmid) = lower(f) AND taxenabled) THEN
        IF (SELECT sum(debitamount) FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = (r->>'costId')::int AND entrytype = 'InputTaxCredit') <> 30 THEN
            RAISE 'L4 tax credit'; END IF;
    END IF;
    cr := (r->>'costId')::int;

    -- L5 supplier credit of 30.10 on it: shared like the cost, first off what is owed
    r := spgenericinventorycost_credit(f, cr, jsonb_build_object('amount', 30.10, 'reason', 'overcharged'), 'test');
    IF r->>'kind' <> 'Credit' OR r->>'number' NOT LIKE 'ICN-%' THEN RAISE 'L5 credit %', r; END IF;
    IF (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = cr) <> 300.90 THEN
        RAISE 'L5 owed %', (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = cr); END IF;
    IF (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u3 AND remainingquantity > 0) <> 6090.30 THEN
        RAISE 'L5 car C cost %', (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u3 AND remainingquantity > 0); END IF;
    ok := false; BEGIN PERFORM spgenericinventorycost_reverse(f, cr, jsonb_build_object('reason', 'x'), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'HasCredits%'; END;
    IF NOT ok THEN RAISE 'L5 reverse with credit allowed'; END IF;
    PERFORM spgenericinventorycost_reverse(f, (r->>'costId')::int, jsonb_build_object('reason', 'credit entered twice'), 'test');
    IF (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = cr) <> 331
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u3 AND remainingquantity > 0) <> 6100.34 THEN RAISE 'L5 credit undo'; END IF;

    -- L6 validation
    ok := false; BEGIN PERFORM spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 100,
            'allocationMethod', 'ByQuantity', 'targets', jsonb_build_array(jsonb_build_object('type', 'Product', 'productId', pa), jsonb_build_object('type', 'Unit', 'unitId', u2))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'AllocationUnits%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'L6 units: %', msg; END IF;
    r := spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 100,
            'allocationMethod', 'ByValue', 'targets', jsonb_build_array(jsonb_build_object('type', 'Layer', 'layerId', lay), jsonb_build_object('type', 'Unit', 'unitId', u2))));
    IF (r->>'unallocated')::numeric <> 0 THEN RAISE 'L6 by value %', r; END IF;
    ok := false; BEGIN PERFORM spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 100,
            'allocationMethod', 'ManualAmount', 'targets', jsonb_build_array(jsonb_build_object('type', 'Layer', 'layerId', lay, 'manualAmount', 60),
                                                                            jsonb_build_object('type', 'Unit', 'unitId', u2, 'manualAmount', 30))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'AllocationTotal%10.00 left%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'L6 manual: %', msg; END IF;
    ok := false; BEGIN PERFORM spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 100,
            'allocationMethod', 'ByQuantity', 'targets', jsonb_build_array(jsonb_build_object('type', 'Layer', 'layerId', lay), jsonb_build_object('type', 'Product', 'productId', pa))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'AllocationOverlap%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'L6 overlap: %', msg; END IF;
    ok := false; BEGIN PERFORM spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'amount', 100,
            'targets', jsonb_build_array(jsonb_build_object('type', 'Layer', 'layerId', lay))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'Supplier%'; END;
    IF NOT ok THEN RAISE 'L6 supplier required'; END IF;

    -- L7 stock expensed when bought: the whole cost is expensed now, the stock cost does not rise twice
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 717 Nails', 'kg', 0, 5, 0, 0, true, true, false, now(), 'EXPENSE_AT_PURCHASE') RETURNING genericproductid INTO pe;
    pu4 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-717-4', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pe, 'quantity', 50, 'unitcost', 2, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu4, f, 'test');
    IF (SELECT recognitionpolicy FROM genericcostlayers WHERE purchaseid = pu4) = 'EXPENSE_AT_PURCHASE' THEN
        r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 25,
                'targets', jsonb_build_array(jsonb_build_object('type', 'Product', 'productId', pe))), 'test');
        IF (SELECT sum(amount) FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericLandedCost' AND NOT isdeleted
            AND sourceid = (r->'events'->0->>'eventId')::int) <> 25 THEN RAISE 'L7 expensed now'; END IF;
        IF (r->>'remainingDeferred')::numeric <> 0 THEN RAISE 'L7 deferred %', r->>'remainingDeferred'; END IF;
        ok := false; BEGIN PERFORM spgenericcost_recognitionadjust(f, pu4, NULL, 'DEFERRED', 'REMAINING', today, 'x', 'zz-717-cra', NULL, false, 'test');
        EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'HasAdditionalCosts%'; msg := SQLERRM; END;
        IF NOT ok THEN RAISE 'L7 conversion with additional cost: %', COALESCE(msg, 'allowed'); END IF;
    ELSE
        RAISE 'L7 setup: nails layer is %', (SELECT recognitionpolicy FROM genericcostlayers WHERE purchaseid = pu4);
    END IF;

    -- L8 existing expense moved into stock: P&L operating falls by the moved amount on the cost date
    ex := spgenericexpense_insert(p_farmid => f, p_expensedate => now()::timestamp,
          p_genericexpensecategoryid => (SELECT genericexpensecategoryid FROM genericexpensecategories WHERE farmid = f ORDER BY 1 LIMIT 1),
          p_genericsupplierid => ship, p_description => 'ZZ 717 freight paid earlier', p_amount => 80, p_paymentmethod => 'Cash',
          p_genericcashaccountid => acct, p_createdby => 'test', p_amountpaid => 80, p_taxamount => NULL::numeric, p_taxrate => NULL::numeric, p_genericproductioncycleid => NULL::int);
    PERFORM spgenericexpense_approve(ex, f, 'test');
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'sourceKind', 'ExistingExpense', 'sourceExpenseId', ex,
            'amount', 80, 'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u2))), 'test');
    IF (SELECT sum(amount) FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericLandedReclass' AND correctsexpenseid = ex AND NOT isdeleted) <> -80 THEN
        RAISE 'L8 reclass row'; END IF;
    IF (r->>'balance')::numeric <> 0 OR EXISTS (SELECT 1 FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = (r->>'costId')::int) THEN
        RAISE 'L8 owed twice'; END IF;
    ok := false; BEGIN PERFORM spgenericinventorycost_preview(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'sourceKind', 'ExistingExpense',
            'sourceExpenseId', ex, 'amount', 1, 'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u2))));
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'SourceExpenseFree%'; END;
    IF NOT ok THEN RAISE 'L8 expense used twice'; END IF;

    -- L9 lock date: nothing on or before it
    PERFORM spgenericbookslock_set(f, today - 1, 'month closed', 'test');
    ok := false; BEGIN PERFORM spgenericinventorycost_post(f, jsonb_build_object('costDate', today - 1, 'categoryId', cat, 'supplierId', ship, 'amount', 10,
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u2))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'PeriodLocked%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'L9 lock: %', msg; END IF;
    ok := false; BEGIN PERFORM spgenericexpense_insert(p_farmid => f, p_expensedate => (today - 1)::timestamp,
          p_genericexpensecategoryid => (SELECT genericexpensecategoryid FROM genericexpensecategories WHERE farmid = f ORDER BY 1 LIMIT 1),
          p_description => 'ZZ 717 back-dated', p_amount => 5, p_paymentmethod => 'Cash', p_genericcashaccountid => acct, p_createdby => 'test', p_amountpaid => 5, p_taxamount => NULL::numeric, p_taxrate => NULL::numeric, p_genericproductioncycleid => NULL::int);
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'PeriodLocked%'; END;
    IF NOT ok THEN RAISE 'L9 back-dated expense allowed'; END IF;
    PERFORM spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 10,
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u2))), 'test');

    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pa, pb, pc, pe)) THEN
        RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pa, pb, pc, pe));
    END IF;
    RAISE 'RESULT (rolled back): ALL 717 ADDITIONAL COST TESTS PASSED';
END $t$;
