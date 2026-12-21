-- 720 self-test: tax on supplier credits, related expenses (profitability only), report lines.
-- Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/720_CreditTaxLinksReports_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    sup int; ship int; cu int; pc int; pt int; pu int; pu2 int; s int; cat int; u1 int; u2 int; u3 int; ic int; ic2 int; cr int; ex int;
    r jsonb; ok boolean; msg text; v numeric; today date := (now() AT TIME ZONE 'utc')::date;
BEGIN
    PERFORM spgenericinventorycostcategory_ensure(f);
    cat := (SELECT categoryid FROM genericinventorycostcategories WHERE farmid = f AND name = 'Clearing Charges');
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 720 Goods') RETURNING genericsupplierid INTO sup;
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 720 Agent') RETURNING genericsupplierid INTO ship;
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 720 Customer') RETURNING genericcustomerid INTO cu;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 720 Car', 'unit', 0, 9000, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO pc;
    PERFORM spgenericproduct_settracking(f, pc, 'Serial', '{}', 'test', NULL);
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-720-1', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pc, 'quantity', 3, 'unitcost', 5000, 'discountamount', 0, 'unitfactor', 1,
                     'tracking', '[{"identifier":"V720A","cost":4000},{"identifier":"V720B","cost":5000},{"identifier":"V720C","cost":6000}]'::jsonb)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    u1 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = pc AND identifiervalue = 'V720A');
    u2 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = pc AND identifiervalue = 'V720B');
    u3 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = pc AND identifiervalue = 'V720C');
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-720-S', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pc, 'quantity', 1, 'unitprice', 9000, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
                            'tracking', jsonb_build_array(jsonb_build_object('unitId', u1)))), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');

    -- tax on for this test (rolled back)
    IF EXISTS (SELECT 1 FROM genericcompanytaxsettings WHERE lower(farmid) = lower(f)) THEN
        UPDATE genericcompanytaxsettings SET taxenabled = true WHERE lower(farmid) = lower(f);
    ELSE
        INSERT INTO genericcompanytaxsettings (farmid, taxenabled) VALUES (f, true);
    END IF;

    -- T1 cost 301 + tax 30, fully claimable
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 301, 'taxAmount', 30,
            'recoverability', 'FullyRecoverable', 'allocationMethod', 'EqualPerTarget',
            'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', u1), jsonb_build_object('type', 'Unit', 'unitId', u2),
                                         jsonb_build_object('type', 'Unit', 'unitId', u3))), 'test');
    ic := (r->>'costId')::int;
    IF (SELECT sum(debitamount) FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = ic AND entrytype = 'InputTaxCredit' AND status = 'Active') <> 30
       OR (SELECT remaining FROM fngeneric_taxcredits(f) WHERE source_type = 'InventoryCost' AND source_id = ic) <> 30 THEN RAISE 'T1 tax credit'; END IF;

    -- T2 credit 30.10 + tax 3 -> claim-back 27, owed 331 - 33.10, car C 6100.34 - 10.04
    r := spgenericinventorycost_credit(f, ic, jsonb_build_object('amount', 30.10, 'taxAmount', 3, 'reason', 'overcharged'), 'test', true);
    IF (r->>'amount')::numeric <> 33.10 OR (r->>'stockCost')::numeric <> 30.10 OR (r->>'offOwed')::numeric <> 33.10 THEN RAISE 'T2 preview %', r; END IF;
    r := spgenericinventorycost_credit(f, ic, jsonb_build_object('amount', 30.10, 'taxAmount', 3, 'reason', 'overcharged'), 'test');
    cr := (r->>'costId')::int;
    IF (SELECT sum(debitamount) FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = ic AND entrytype = 'InputTaxCredit' AND status = 'Active') <> 27
       OR (SELECT sum(debitamount) FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = ic AND entrytype = 'InputTax' AND status = 'Active') <> 27 THEN
        RAISE 'T2 tax rows'; END IF;
    IF (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = ic) <> 297.90 THEN RAISE 'T2 owed'; END IF;
    IF (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u3 AND remainingquantity > 0) <> 6090.30 THEN RAISE 'T2 car C'; END IF;
    -- T3 more tax than is left is refused
    ok := false; BEGIN PERFORM spgenericinventorycost_credit(f, ic, jsonb_build_object('amount', 1, 'taxAmount', 28, 'reason', 'x'), 'test', true);
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CreditTax%27.00%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'T3: %', msg; END IF;
    -- T4 reversing the credit restores the claim-back
    PERFORM spgenericinventorycost_reverse(f, cr, jsonb_build_object('reason', 'entered twice'), 'test');
    IF (SELECT sum(debitamount) FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = ic AND entrytype = 'InputTaxCredit' AND status = 'Active') <> 30
       OR (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = ic) <> 331 THEN RAISE 'T4 restore'; END IF;
    -- T5 reversing the cost removes its tax rows
    PERFORM spgenericinventorycost_reverse(f, ic, jsonb_build_object('reason', 'wrong'), 'test');
    IF EXISTS (SELECT 1 FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = ic AND status = 'Active') THEN RAISE 'T5 tax left'; END IF;

    -- T6 partly claimable: 100 + 20 tax, 50% -> stock 110; credit 10 + 4 tax -> 2 off claim-back, 12 off stock, 14 off owed
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 720 Tiles', 'box', 0, 20, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO pt;
    pu2 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-720-2', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pt, 'quantity', 10, 'unitcost', 10, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu2, f, 'test');
    r := spgenericinventorycost_post(f, jsonb_build_object('costDate', today, 'categoryId', cat, 'supplierId', ship, 'amount', 100, 'taxAmount', 20,
            'recoverability', 'PartiallyRecoverable', 'recoveryPercent', 50, 'targets', jsonb_build_array(jsonb_build_object('type', 'Product', 'productId', pt))), 'test');
    ic2 := (r->>'costId')::int;
    IF (r->>'capital')::numeric <> 110 OR (r->>'recoverable')::numeric <> 10 THEN RAISE 'T6 cost %', r; END IF;
    r := spgenericinventorycost_credit(f, ic2, jsonb_build_object('amount', 10, 'taxAmount', 4, 'reason', 'part refund'), 'test');
    IF (SELECT sum(debitamount) FROM generictaxledger WHERE sourcetype = 'InventoryCost' AND sourceid = ic2 AND entrytype = 'InputTaxCredit' AND status = 'Active') <> 8 THEN RAISE 'T6 claim-back'; END IF;
    IF (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pu2) <> 198 THEN RAISE 'T6 stock %', (SELECT remainingcost FROM genericcostlayers WHERE purchaseid = pu2); END IF;
    IF (SELECT balance FROM fngenericpayables(f) b WHERE b.documenttype = 'InventoryCost' AND b.documentid = ic2) <> 106 THEN RAISE 'T6 owed'; END IF;

    -- T7 related expense: linked to car B for profitability, the P&L does not move
    ex := spgenericexpense_insert(p_farmid => f, p_expensedate => now()::timestamp,
          p_genericexpensecategoryid => (SELECT genericexpensecategoryid FROM genericexpensecategories WHERE farmid = f ORDER BY 1 LIMIT 1),
          p_description => 'ZZ 720 advert for V720B', p_amount => 150, p_paymentmethod => 'Cash', p_genericcashaccountid => acct,
          p_createdby => 'test', p_amountpaid => 150, p_taxamount => NULL::numeric, p_taxrate => NULL::numeric, p_genericproductioncycleid => NULL::int);
    PERFORM spgenericexpense_approve(ex, f, 'test');
    v := (SELECT sum(amount) FROM genericexpenses WHERE farmid = f AND NOT isdeleted);
    r := spgenericexpense_inventorylinks_set(f, ex, jsonb_build_array(jsonb_build_object('productId', pc, 'unitId', u2, 'share', 100)), 'test');
    IF jsonb_array_length(r) <> 1 OR (r->0->>'amount')::numeric <> 150 THEN RAISE 'T7 link %', r; END IF;
    IF (spgenericinventory_relatedexpenses(f, pc, NULL, u2)->>'total')::numeric <> 150 THEN RAISE 'T7 related'; END IF;
    IF (spgenericinventory_relatedexpenses(f, pc, NULL, u3)->>'total')::numeric <> 0 THEN RAISE 'T7 other car'; END IF;
    IF (SELECT sum(amount) FROM genericexpenses WHERE farmid = f AND NOT isdeleted) <> v
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u2 AND remainingquantity > 0) <> 5000 THEN RAISE 'T7 changed money'; END IF;
    ok := false; BEGIN PERFORM spgenericexpense_inventorylinks_set(f, ex, jsonb_build_array(jsonb_build_object('productId', pc, 'share', 70),
                                                                                     jsonb_build_object('productId', pt, 'share', 40)), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'LinkShare%'; END;
    IF NOT ok THEN RAISE 'T7 shares over 100'; END IF;
    PERFORM spgenericexpense_inventorylinks_set(f, ex, '[]'::jsonb, 'test');
    IF (spgenericinventory_relatedexpenses(f, pc, NULL, u2)->>'total')::numeric <> 0 THEN RAISE 'T7 unlink'; END IF;

    -- T8 report lines
    r := spgenericinventorycost_reportlines(f, today, today);
    IF (SELECT count(*) FROM jsonb_array_elements(r) x WHERE (x->>'costId')::int IN (ic, ic2, cr)) < 5 THEN RAISE 'T8 lines %', jsonb_array_length(r); END IF;
    IF (SELECT sum((x->>'amount')::numeric) FROM jsonb_array_elements(r) x WHERE x->>'status' = 'Approved' AND (x->>'productId')::int = pt) <> 98 THEN
        RAISE 'T8 tiles net'; END IF;

    RAISE 'RESULT (rolled back): ALL 720 TESTS PASSED';
END $t$;
