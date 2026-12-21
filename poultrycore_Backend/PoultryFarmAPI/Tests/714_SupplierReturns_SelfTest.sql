-- 714 self-test: returns to the supplier (quantity / serial / batch), money paths, undo, reserved items, race message.
-- Run: cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/714_SupplierReturns_SelfTest.sql
-- Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    sup int; cu int; pq int; ps int; pb int; pu int; pu2 int; pu3 int; s int; s2 int; u1 int; u2 int; u3 int; o int; oi int;
    r jsonb; rid int; v numeric; v2 numeric; ok boolean; msg text; e0 numeric; cash0 numeric; credit int;
BEGIN
    INSERT INTO genericsuppliers (farmid, suppliername) VALUES (f, 'ZZ 714 Supplier') RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername) VALUES (f, 'ZZ 714 Customer') RETURNING genericcustomerid INTO cu;

    -- R1 quantity, on credit: 100 @ 10 owed 1,000; 30 sold; 50 go back
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ 714 Cement', 'bag', 0, 15, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pq;
    pu := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => null, p_genericcashaccountid => null,
          p_invoicenumber => 'ZZ-714-1', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pq, 'quantity', 100, 'unitcost', 10, 'discountamount', 0, 'unitfactor', 1)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu, f, 'test');
    e0 := (SELECT e.amount FROM genericexpenses e JOIN genericpurchases p ON p.genericexpenseid = e.genericexpenseid WHERE p.genericpurchaseid = pu);
    s := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-714-S1', null, 'test',
          jsonb_build_array(jsonb_build_object('genericproductid', pq, 'quantity', 30, 'unitprice', 15, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product')), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    r := fngenericpurchase_returnable(f, pu);
    IF (r->'lines'->0->>'available')::numeric <> 70 THEN RAISE 'R1 available %', r->'lines'->0; END IF;
    ok := false; BEGIN PERFORM spgenericpurchase_return(f, pu, jsonb_build_object('reason', 'x', 'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'quantity', 71))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'ReturnShort%'; END;
    IF NOT ok THEN RAISE 'R1 over-return not refused'; END IF;
    r := spgenericpurchase_return(f, pu, jsonb_build_object('reason', 'wrong grade', 'requestKey', 'zz-714-r1',
            'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'quantity', 50))), 'test');
    rid := (r->>'returnId')::int;
    IF (r->>'amount')::numeric <> 500 OR (r->>'balanceReduced')::numeric <> 500 OR (r->>'credit')::numeric <> 0 THEN RAISE 'R1 money %', r; END IF;
    IF (SELECT balance FROM genericpurchases WHERE genericpurchaseid = pu) <> 500 THEN RAISE 'R1 owed'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = pq) <> 20 THEN RAISE 'R1 stock'; END IF;
    IF (SELECT sum(remainingquantity) FROM genericcostlayers WHERE genericproductid = pq) <> 20 THEN RAISE 'R1 layers'; END IF;
    IF EXISTS (SELECT 1 FROM genericcostallocations a JOIN genericsupplierreturnlines rl ON rl.movementid = a.consumermovementid
               WHERE rl.supplierreturnid = rid AND a.kind <> 'Retire') THEN RAISE 'R1 recognized as cost of sales'; END IF;
    v := (SELECT e.amount FROM genericexpenses e JOIN genericpurchases p ON p.genericexpenseid = e.genericexpenseid WHERE p.genericpurchaseid = pu);
    IF e0 - v <> 500 THEN RAISE 'R1 expense % -> %', e0, v; END IF;
    IF (spgenericpurchase_return(f, pu, jsonb_build_object('reason', 'again', 'requestKey', 'zz-714-r1', 'lines', '[]'::jsonb), 'test')->>'returnId')::int <> rid THEN
        RAISE 'R1 idempotent'; END IF;
    ok := false; BEGIN PERFORM spgenericpurchase_reverse(f, pu, 'EnteredInError', 'test', NULL, fngenericpurchase_reversalstate(f, pu)->>'fingerprint', 'zz-714-rev', 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%returned to the supplier%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'R1 full reversal not blocked: %', msg; END IF;

    -- R2 serial, paid in cash, deferred: S2 goes back as supplier credit, then the return is undone
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat, recognitionpolicy)
    VALUES (f, 'ZZ 714 Laptop', 'unit', 0, 1500, 0, 0, true, true, false, now(), 'DEFERRED') RETURNING genericproductid INTO ps;
    PERFORM spgenericproduct_settracking(f, ps, 'Serial', '{}', 'test', NULL);
    pu2 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 3000, p_paymentmethod => 'Cash', p_genericcashaccountid => acct,
          p_invoicenumber => 'ZZ-714-2', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', ps, 'quantity', 3, 'unitcost', 1000, 'discountamount', 0, 'unitfactor', 1,
                     'tracking', '[{"identifier":"L714-1","cost":900},{"identifier":"L714-2","cost":1100},{"identifier":"L714-3","cost":1000}]'::jsonb)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu2, f, 'test');
    u1 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'L714-1');
    u2 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'L714-2');
    u3 := (SELECT genericinventoryunitid FROM genericinventoryunits WHERE genericproductid = ps AND identifiervalue = 'L714-3');
    r := fngenericpurchase_returnable(f, pu2);
    ok := false; BEGIN PERFORM spgenericpurchase_return(f, pu2, jsonb_build_object('reason', 'x', 'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'quantity', 1))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingIncomplete%'; END;
    IF NOT ok THEN RAISE 'R2 serial without items accepted'; END IF;
    v := (SELECT sum(deferredremainingcost) FROM genericcostlayers WHERE genericproductid = ps);
    r := spgenericpurchase_return(f, pu2, jsonb_build_object('reason', 'faulty screen', 'handling', 'KeepAsCredit',
            'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'tracking', jsonb_build_array(jsonb_build_object('unitId', u2))))), 'test');
    rid := (r->>'returnId')::int; credit := (r->>'creditPaymentId')::int;
    -- the line's money is its share of what was paid (3 x 1,000 = 3,000), so one item is 1,000; the stock leaves at its own 1,100
    IF (r->>'amount')::numeric <> 1000 OR (r->>'credit')::numeric <> 1000 OR (r->>'balanceReduced')::numeric <> 0 THEN RAISE 'R2 money %', r; END IF;
    IF (SELECT ownership || '/' || disposition FROM genericinventoryunits WHERE genericinventoryunitid = u2) <> 'NotOwned/ReturnedToSupplier' THEN RAISE 'R2 unit state'; END IF;
    IF v - (SELECT sum(deferredremainingcost) FROM genericcostlayers WHERE genericproductid = ps) <> 1100 THEN RAISE 'R2 deferred'; END IF;
    IF (SELECT costamount FROM genericsupplierreturns WHERE supplierreturnid = rid) <> 1100 THEN RAISE 'R2 cost'; END IF;
    IF fngenericsupplierpayment_unapplied(f, credit) <> 1000 THEN RAISE 'R2 credit not available'; END IF;
    r := spgenericsupplierreturn_reverse(f, rid, 'supplier fixed it', 'test');
    IF r->>'status' <> 'Reversed' THEN RAISE 'R2 not reversed'; END IF;
    IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = u2) <> 'Owned'
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericunitid = u2 AND remainingquantity > 0) <> 1100
       OR (SELECT sum(deferredremainingcost) FROM genericcostlayers WHERE genericproductid = ps) <> v THEN RAISE 'R2 not restored exactly'; END IF;
    IF (SELECT status FROM genericsupplierpayments WHERE genericsupplierpaymentid = credit) <> 'Cancelled' THEN RAISE 'R2 credit not cancelled'; END IF;
    IF (SELECT currentstock FROM genericproducts WHERE genericproductid = ps) <> 3 THEN RAISE 'R2 stock'; END IF;

    -- R5 a reserved item cannot be written off or sent back
    INSERT INTO genericcustomerorders (farmid, orderstatus, genericcustomerid) VALUES (f, 'Confirmed', cu) RETURNING genericcustomerorderid INTO o;
    INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, orderedquantity, unitfactor, fulfilledquantity, cancelledquantity, assignedquantity)
    VALUES (o, f, 'Product', ps, 1, 1, 0, 0, 0) RETURNING genericcustomerorderitemid INTO oi;
    PERFORM spgenericorder_setlinetracking(f, oi, jsonb_build_array(jsonb_build_object('unitId', u3)), 'test');
    ok := false; BEGIN PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', ps, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged',
                                                    'tracking', jsonb_build_array(jsonb_build_object('unitId', u3))), 'test', false);
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingReserved%order #%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'R5 write-off of a reserved item: %', COALESCE(msg, 'allowed'); END IF;
    r := fngenericpurchase_returnable(f, pu2);
    ok := false; BEGIN PERFORM spgenericpurchase_return(f, pu2, jsonb_build_object('reason', 'x',
            'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'tracking', jsonb_build_array(jsonb_build_object('unitId', u3))))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingReserved%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'R5 return of a reserved item: %', COALESCE(msg, 'allowed'); END IF;

    -- R3 batch, paid, refunded into the cash account: 5 of lot A go back
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock, currentstock, trackinventory, isactive, isdeleted, createdat)
    VALUES (f, 'ZZ 714 Serum', 'vial', 0, 20, 0, 0, true, true, false, now()) RETURNING genericproductid INTO pb;
    PERFORM spgenericproduct_settracking(f, pb, 'Batch', '{}', 'test', NULL);
    pu3 := spgenericpurchase_insert(p_farmid => f, p_purchasedate => now()::timestamp, p_genericsupplierid => sup, p_branchid => null,
          p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 200, p_paymentmethod => 'Cash', p_genericcashaccountid => acct,
          p_invoicenumber => 'ZZ-714-3', p_receipturl => null, p_receivedbystaffid => null, p_notes => null, p_createdby => 'test',
          p_items => jsonb_build_array(jsonb_build_object('genericproductid', pb, 'quantity', 20, 'unitcost', 10, 'discountamount', 0, 'unitfactor', 1,
                     'tracking', '[{"lotNumber":"LA714","quantity":10},{"lotNumber":"LB714","quantity":10}]'::jsonb)),
          p_taxinclusive => false);
    PERFORM spgenericpurchase_approve(pu3, f, 'test');
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := fngenericpurchase_returnable(f, pu3);
    ok := false; BEGIN PERFORM spgenericpurchase_return(f, pu3, jsonb_build_object('reason', 'x', 'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'quantity', 5))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingRequired%'; END;
    IF NOT ok THEN RAISE 'R3 two batches but none named'; END IF;
    r := spgenericpurchase_return(f, pu3, jsonb_build_object('reason', 'cold chain broken', 'handling', 'Refund', 'cashAccountId', acct,
            'lines', jsonb_build_array(jsonb_build_object('itemId', (r->'lines'->0->>'itemId')::int, 'quantity', 5,
                     'tracking', jsonb_build_array(jsonb_build_object('batchId', (SELECT genericinventorybatchid FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'LA714'), 'quantity', 5))))), 'test');
    IF (r->>'refund')::numeric <> 50 OR (r->>'refundId') IS NULL THEN RAISE 'R3 refund %', r; END IF;
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) - cash0 <> 50 THEN RAISE 'R3 cash'; END IF;
    IF (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'LA714') <> 5
       OR (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'LB714') <> 10 THEN RAISE 'R3 batches'; END IF;
    r := spgenericsupplierreturn_reverse(f, (r->>'returnId')::int, 'refund was a mistake', 'test');
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0
       OR (SELECT qtyonhand FROM genericinventorybatches WHERE genericproductid = pb AND lotnumber = 'LA714') <> 10 THEN RAISE 'R3 undo'; END IF;

    -- R8 the second seller of the same item is told which item is gone
    s  := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-714-A', null, 'test',
            jsonb_build_array(jsonb_build_object('genericproductid', ps, 'quantity', 1, 'unitprice', 1500, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
                              'tracking', jsonb_build_array(jsonb_build_object('unitId', u1)))), 0, false);
    s2 := spgenericsale_insert(f, now()::timestamp, cu, null, 'Retail', null, null, 0, 0, 0, null, null, 'ZZ-714-B', null, 'test',
            jsonb_build_array(jsonb_build_object('genericproductid', ps, 'quantity', 1, 'unitprice', 1500, 'discountamount', 0, 'unitfactor', 1, 'itemtype', 'Product',
                              'tracking', jsonb_build_array(jsonb_build_object('unitId', u1)))), 0, false);
    PERFORM spgenericsale_approve(s, f, 'test');
    ok := false; BEGIN PERFORM spgenericsale_approve(s2, f, 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'TrackingShort%L714-1%'; msg := SQLERRM; END;
    IF NOT ok THEN RAISE 'R8 message: %', COALESCE(msg, 'approved'); END IF;

    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pq, ps, pb)) THEN
        RAISE 'check: %', (SELECT string_agg(code || ' ' || detail, '; ') FROM fngenericinventory_trackingcheck(f) c WHERE c.productid IN (pq, ps, pb));
    END IF;
    RAISE 'RESULT (rolled back): ALL 714 SUPPLIER RETURN TESTS PASSED';
END $t$;
