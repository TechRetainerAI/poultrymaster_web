-- 735 self-test. Run inside BEGIN ... ROLLBACK after migration 735.
DO $t$
DECLARE f text; acc int; a jsonb; s jsonb; q jsonb; v int[]; k text := 'zz735-' || txid_current(); rw record; e text; j jsonb; n int := 0; prof int; pid int; q1 text; q2 text; r1 jsonb; r2 jsonb; cd jsonb; x int;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive)
       AND EXISTS (SELECT 1 FROM genericmodulesettings m WHERE m.farmid = s2.farmid) ORDER BY s2.farmid DESC LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY genericcashaccountid LIMIT 1;
    UPDATE genericcostingsettings SET recognitionpolicy = 'EXPENSE_AT_PURCHASE', deferextracosts = false WHERE farmid = f;
    UPDATE genericcarsettings SET allowpartialpayments = true, vinstrict = false WHERE farmid = f;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ735 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ735TAX0000000' || lpad(i::text, 2, '0'), 'cost', 20000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ735', 'model', 'Tester', 'year', 2020),
                         'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM generate_series(1, 12) i)), 'zz735');
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;

    -- 1 the same chassis number written another way
    FOREACH e IN ARRAY ARRAY['VIN ZZ735TAX000000001', 'vin: zz735tax000000001', 'Chassis No. ZZ735TAX000000001', 'ZZ735-TAX-000000001'] LOOP
        BEGIN
            PERFORM spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ735 Supplier'), 'requestKey', k || e,
                'vehicles', jsonb_build_array(jsonb_build_object('vin', e, 'cost', 1, 'model', jsonb_build_object('make', 'ZZ735', 'model', 'Tester', 'year', 2020)))), 'zz735');
            RAISE EXCEPTION 'FAIL 1: % was bought twice', e;
        EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CarDuplicate:%' THEN RAISE; END IF;
        END;
    END LOOP;
    BEGIN
        PERFORM spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ735 Supplier'), 'requestKey', k || 'tw',
            'vehicles', jsonb_build_array(jsonb_build_object('vin', 'ZZ735TWICE0000001', 'cost', 1, 'model', jsonb_build_object('make', 'ZZ735', 'model', 'Tester', 'year', 2020)),
                                          jsonb_build_object('vin', 'VIN ZZ735TWICE0000001', 'cost', 1, 'model', jsonb_build_object('make', 'ZZ735', 'model', 'Tester', 'year', 2020)))), 'zz735');
        RAISE EXCEPTION 'FAIL 1b: entered twice';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%entered twice on this purchase%' THEN RAISE; END IF;
    END;
    IF fngenericcar_cleanvin('VIN12345') <> 'VIN12345' OR fngenericcar_cleanvin('sv30-0169266') <> 'SV30-0169266' THEN RAISE EXCEPTION 'FAIL 1c: a real number was changed'; END IF;
    n := n + 1;

    -- 2 the cost waits in stock although the company expenses at purchase
    SELECT sum(l.remainingcost) c, sum(l.deferredremainingcost) d INTO rw FROM genericcostlayers l WHERE l.purchaseid = (a->>'purchaseId')::int;
    IF rw.c <> 240000 OR rw.d <> 240000 THEN RAISE EXCEPTION 'FAIL 2: cost %, waiting in stock %', rw.c, rw.d; END IF;
    n := n + 1;

    -- 3 Tax Management off = no tax; on again = as it was
    INSERT INTO genericcompanytaxsettings (farmid, taxenabled) VALUES (f, false) ON CONFLICT DO NOTHING;
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    INSERT INTO generictaxprofiles (farmid, profilename, salesapplicable, isactive) VALUES (f, 'ZZ735 VAT', true, true) RETURNING generictaxprofileid INTO prof;
    INSERT INTO generictaxprofilecomponents (farmid, generictaxprofileid, componentname, taxrate, calculationorder, calculationbasis, isactive) VALUES (f, prof, 'VAT', 15, 1, 'Independent', true);
    UPDATE genericcompanytaxsettings SET taxenabled = true, defaultpricingmethod = 'TaxInclusive', defaultsalestaxprofileid = prof WHERE farmid = f;
    UPDATE genericmodulesettings SET enabletax = false WHERE farmid = f;
    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Off'), 'requestKey', k || 's3', 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[1], 'price', 30000))), 'zz735', true);
    IF (SELECT totalamount <> 30000 OR taxamount <> 0 FROM genericsales WHERE genericsaleid = (s->>'saleId')::int) THEN RAISE EXCEPTION 'FAIL 3: tax charged while Tax Management is off'; END IF;
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    IF NOT (SELECT taxenabled FROM genericcompanytaxsettings WHERE farmid = f) THEN RAISE EXCEPTION 'FAIL 3b: tax did not come back on'; END IF;
    n := n + 1;

    -- 4 nothing said about tax: the company default inside the price, never on top; 0% typed = no tax
    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Def'), 'requestKey', k || 's4', 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[2], 'price', 30000))), 'zz735', true);
    SELECT totalamount t, taxamount x INTO rw FROM genericsales WHERE genericsaleid = (s->>'saleId')::int;
    IF rw.t <> 30000 OR rw.x <> 3913.04 THEN RAISE EXCEPTION 'FAIL 4: total %, tax %', rw.t, rw.x; END IF;
    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Zero'), 'requestKey', k || 's4b', 'expectedTotal', 30000,
         'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[3], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 0, 'taxInclusive', false))), 'zz735', true);
    SELECT totalamount t, taxamount x INTO rw FROM genericsales WHERE genericsaleid = (s->>'saleId')::int;
    IF rw.t <> 30000 OR rw.x <> 0 THEN RAISE EXCEPTION 'FAIL 4b: total %, tax %', rw.t, rw.x; END IF;
    n := n + 1;

    -- 5 the screen's total and the instalments must match; the money paid at the counter is the deposit
    BEGIN
        PERFORM spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Exp'), 'requestKey', k || 's5', 'expectedTotal', 30000,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[4], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', false))), 'zz735', true);
        RAISE EXCEPTION 'FAIL 5: a sale the screen did not show was saved';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CarSell: The sale comes to%' THEN RAISE; END IF;
    END;
    BEGIN
        PERFORM spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Ins'), 'requestKey', k || 's5b', 'paymentPlan', 'Instalment', 'amountPaid', 10000, 'cashAccountId', acc,
            'instalments', '[{"dueNo":1,"dueDate":"2027-01-24","amount":5333.33}]'::jsonb,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[4], 'price', 34500, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', true))), 'zz735', true);
        RAISE EXCEPTION 'FAIL 5b: instalments that do not add up were saved';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CarInstalments:%' THEN RAISE; END IF;
    END;
    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Ins'), 'requestKey', k || 's5c', 'paymentPlan', 'Instalment', 'amountPaid', 10000, 'cashAccountId', acc, 'expectedTotal', 34500,
            'instalments', '[{"dueNo":1,"dueDate":"2027-01-24","amount":14500},{"dueNo":2,"dueDate":"2027-02-24","amount":10000}]'::jsonb,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[4], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', false))), 'zz735', true);
    j := spgenericcar_vehicle_get(f, v[4], true)->'sale';
    IF (j->>'saleTotal')::numeric <> 34500 OR (j->>'taxAmount')::numeric <> 4500 OR (j->>'balance')::numeric <> 24500 OR (j->>'upfrontPaid')::numeric <> 10000 OR (j->>'profit')::numeric <> 10000 THEN
        RAISE EXCEPTION 'FAIL 5c: car page %', j - 'instalments'; END IF;
    n := n + 1;

    -- 6 quotation numbers are not reused; the sale keeps its quotation number; instalments follow what is owed
    q := spgenericcar_sell(f, jsonb_build_object('quotation', true, 'buyer', jsonb_build_object('name', 'ZZ735 Q'), 'requestKey', k || 'q1', 'paymentPlan', 'Instalment',
            'instalments', '[{"dueNo":1,"dueDate":"2027-01-24","amount":10000},{"dueNo":2,"dueDate":"2027-02-24","amount":20000}]'::jsonb,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[5], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 0))), 'zz735', true);
    q1 := q->>'receiptNumber';
    s := spgenericcar_quote_confirm(f, (q->>'saleId')::int, jsonb_build_object('amountPaid', 5000, 'cashAccountId', acc, 'requestKey', k || 'c1'), 'zz735', true);
    IF s->>'receiptNumber' NOT LIKE 'VS-%' OR (SELECT quotenumber FROM genericcarsales WHERE genericsaleid = (q->>'saleId')::int) <> q1 THEN RAISE EXCEPTION 'FAIL 6: % %', s, q1; END IF;
    IF (SELECT count(*) FROM genericsales WHERE farmid = f AND receiptnumber = s->>'receiptNumber') <> 1 THEN RAISE EXCEPTION 'FAIL 6: sale number % is used twice', s->>'receiptNumber'; END IF;
    IF (SELECT sum(i.amount) FROM genericcarinstalments i JOIN genericcarsales cs USING (genericcarsaleid) WHERE cs.genericsaleid = (q->>'saleId')::int) <> 25000 THEN RAISE EXCEPTION 'FAIL 6: instalments do not follow the balance'; END IF;
    q := spgenericcar_sell(f, jsonb_build_object('quotation', true, 'buyer', jsonb_build_object('name', 'ZZ735 Q'), 'requestKey', k || 'q2', 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[6], 'price', 30000))), 'zz735', true);
    IF substring(q->>'receiptNumber' FROM '[0-9]+$')::int <> substring(q1 FROM '[0-9]+$')::int + 1 THEN RAISE EXCEPTION 'FAIL 6b: % then %', q1, q->>'receiptNumber'; END IF;
    n := n + 1;

    -- 7 stages
    BEGIN
        PERFORM spgenericcar_setstage(f, v[7], 'Available', '{"date":"2026-12-24"}'::jsonb, 'zz735');
        RAISE EXCEPTION 'FAIL 7: moved to the same stage';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%already at this stage%' THEN RAISE; END IF;
    END;
    PERFORM spgenericcar_setstage(f, v[7], 'Clearing', jsonb_build_object('date', fncompany_businessdate(f), 'clearingAgent', 'ZZ Agent', 'icumsRef', 'C-1', 'note', 'papers in'), 'zz735');
    PERFORM spgenericcar_setstage(f, v[7], 'Clearing', '{"location":"ZZ terminal 3"}'::jsonb, 'zz735');
    j := spgenericcar_vehicle_get(f, v[7], true);
    IF j->>'clearingAgent' <> 'ZZ Agent' OR j->>'icumsRef' <> 'C-1' OR j->>'location' <> 'ZZ terminal 3' OR j#>>'{stages,-1,location}' <> 'ZZ terminal 3'
       OR j#>>'{stages,-2,note}' <> 'papers in' OR (j#>>'{stages,-2,date}')::date <> fncompany_businessdate(f) THEN RAISE EXCEPTION 'FAIL 7b: %', j->'stages'; END IF;
    n := n + 1;

    -- 8 a car with history is not deleted
    BEGIN PERFORM spgenericcar_vehicle_delete(f, v[8], 'zz735'); RAISE EXCEPTION 'FAIL 8: deleted';
    EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE 'CarDelete:%' THEN RAISE; END IF; END;
    n := n + 1;

    -- 9 two cars reserved for one customer on one sale, both deposits applied
    r1 := spgenericcar_reserve(f, jsonb_build_object('vehicleId', v[9], 'customer', jsonb_build_object('name', 'ZZ735 Two', 'phone', '0200000735'), 'agreedPrice', 30000, 'requestKey', k || 'r1',
              'deposit', jsonb_build_object('amount', 2000, 'cashAccountId', acc, 'paymentMethod', 'Cash')), 'zz735', true);
    r2 := spgenericcar_reserve(f, jsonb_build_object('vehicleId', v[10], 'customerId', r1->'customerId', 'agreedPrice', 25000, 'requestKey', k || 'r2',
              'deposit', jsonb_build_object('amount', 3000, 'cashAccountId', acc, 'paymentMethod', 'Cash')), 'zz735', true);
    s := spgenericcar_sell(f, jsonb_build_object('reservationId', r1->'reservationId', 'requestKey', k || 's9', 'expectedTotal', 55000,
            'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[9], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 0), jsonb_build_object('vehicleId', v[10], 'price', 25000, 'taxMode', 'OverrideRate', 'taxRate', 0))), 'zz735', true);
    IF (s->>'depositApplied')::numeric <> 5000 OR (s->>'balance')::numeric <> 50000 THEN RAISE EXCEPTION 'FAIL 9: %', s; END IF;
    j := spgenericcar_vehicle_get(f, v[9], true);
    IF jsonb_array_length(j#>'{release,warnings}') < 1 OR (j#>>'{sale,upfrontPaid}')::numeric <> 5000 OR (j#>>'{sale,carsOnSale}')::int <> 2 THEN RAISE EXCEPTION 'FAIL 9b: % %', j->'release', j->'sale'; END IF;
    n := n + 1;

    -- 10 a cost added after the sale says so only while the car is sold
    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ735 Late'), 'requestKey', k || 's10', 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[11], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 0))), 'zz735', true);
    PERFORM spgenericinventorycostcategory_ensure(f);
    PERFORM spgenericinventorycost_post(f, jsonb_build_object('costDate', fncompany_businessdate(f), 'categoryId', (SELECT categoryid FROM genericinventorycostcategories WHERE farmid = f AND name = 'Shipping & Freight'),
        'supplierId', (SELECT genericsupplierid FROM genericpurchases WHERE genericpurchaseid = (a->>'purchaseId')::int), 'amount', 500, 'allocationMethod', 'EqualPerTarget',
        'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v[11])))), 'zz735');
    IF NOT (spgenericcar_vehicle_get(f, v[11], true)#>>'{genericCosts,0,afterSale}')::boolean THEN RAISE EXCEPTION 'FAIL 10: a late cost is not marked'; END IF;
    PERFORM spgenericcar_customerreturn(f, v[11], jsonb_build_object('reason', 'test'), 'zz735');
    IF (spgenericcar_vehicle_get(f, v[11], true)#>>'{genericCosts,0,afterSale}')::boolean THEN RAISE EXCEPTION 'FAIL 10b: still marked after the car came back'; END IF;
    n := n + 1;
    RAISE EXCEPTION 'RESULT (rolled back): %/10 passed', n;
END
$t$;
