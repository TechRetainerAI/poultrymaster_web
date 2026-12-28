-- 747 self-test. Run inside BEGIN ... ROLLBACK after migration 747.
DO $t$
DECLARE f text; acc int; a jsonb; s jsonb; j jsonb; v int[]; k text := 'zz747-' || txid_current(); n int := 0; prof int; car genericcarvehicles; cu int; r record; cash0 numeric; m text; b1 numeric;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive)
       AND EXISTS (SELECT 1 FROM genericmodulesettings g WHERE g.farmid = s2.farmid) ORDER BY s2.farmid DESC LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY genericcashaccountid LIMIT 1;
    UPDATE genericcarsettings SET allowpartialpayments = true, vinstrict = false WHERE farmid = f;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ747 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ747CAR0000000' || lpad(i::text, 2, '0'), 'cost', 30000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ747', 'model', 'Tester', 'year', 2020),
                         'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase',
                         'owner', jsonb_build_object('name', 'Kofi Seller', 'phone', '0244000001', 'ghanaCard', 'gha-1', 'address', 'Accra'),
                         'papers', jsonb_build_object('hasVrc', true, 'hasTitle', false, 'roadworthyExpiry', '2027-05-01'))) FROM generate_series(1, 6) i)), 'zz747');
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;

    -- 1 a bought car keeps its seller and papers
    SELECT * INTO car FROM genericcarvehicles WHERE genericcarvehicleid = v[1];
    IF car.ownername IS DISTINCT FROM 'Kofi Seller' OR car.ownerphone <> '0244000001' OR car.ownerghanacard <> 'GHA-1' OR NOT car.hasvrc OR car.hastitle OR car.roadworthyexpiry <> '2027-05-01' THEN
        RAISE EXCEPTION 'FAIL 1: % % %', car.ownername, car.ownerghanacard, car.hasvrc; END IF;
    n := n + 1;

    -- 2 the tester's 9a: 45,000 sale, 15,000 trade-in, 30,000 paid = nothing owed, with tax off, inside the price, and on top
    INSERT INTO genericcompanytaxsettings (farmid, taxenabled) VALUES (f, false) ON CONFLICT DO NOTHING;
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    INSERT INTO generictaxprofiles (farmid, profilename, salesapplicable, isactive) VALUES (f, 'ZZ747 VAT', true, true) RETURNING generictaxprofileid INTO prof;
    INSERT INTO generictaxprofilecomponents (farmid, generictaxprofileid, componentname, taxrate, calculationorder, calculationbasis, isactive) VALUES (f, prof, 'VAT', 15, 1, 'Independent', true);
    UPDATE genericcompanytaxsettings SET taxenabled = true, defaultpricingmethod = 'TaxInclusive', defaultsalestaxprofileid = prof WHERE farmid = f;
    FOREACH m IN ARRAY ARRAY['off', 'inside', 'ontop'] LOOP
        UPDATE genericmodulesettings SET enabletax = (m <> 'off') WHERE farmid = f;
        SELECT currentbalance INTO cash0 FROM genericcashaccounts WHERE genericcashaccountid = acc;
        b1 := CASE m WHEN 'ontop' THEN 51750 ELSE 45000 END;
        s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || m, 'expectedTotal', b1, 'amountPaid', b1 - 15000, 'paymentMethod', 'Bank', 'cashAccountId', acc,
               'buyer', jsonb_build_object('name', 'ZZ747 Buyer ' || m, 'buyerName', 'ZZ747 Buyer ' || m, 'phone', '0244000099', 'buyerPhone', '0244000099', 'buyerGhanaCard', 'GHA-999', 'buyerAddress', 'Tema'),
               'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[CASE m WHEN 'off' THEN 1 WHEN 'inside' THEN 2 ELSE 3 END], 'price', 45000, 'taxInclusive', m <> 'ontop')),
               'tradeIns', jsonb_build_array(jsonb_build_object('value', 15000, 'vehicle', jsonb_build_object('vin', 'ZZ747TRADE00' || upper(m), 'model', jsonb_build_object('make', 'Nissan', 'model', 'ZZ747', 'year', 2018))
                    || CASE m WHEN 'ontop' THEN jsonb_build_object('owner', jsonb_build_object('name', 'Ama Other')) ELSE '{}'::jsonb END))), 'zz747', true);
        IF (s->>'balance')::numeric <> 0 OR (s->>'total')::numeric <> b1 THEN RAISE EXCEPTION 'FAIL 2 %: %', m, s; END IF;
        IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acc) - cash0 <> b1 - 15000 THEN RAISE EXCEPTION 'FAIL 2 %: cash moved for the trade-in', m; END IF;
        SELECT * INTO car FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ747TRADE00' || upper(m);
        IF m = 'ontop' THEN
            IF car.ownername <> 'Ama Other' OR car.ownerphone IS NOT NULL OR car.ownerghanacard IS NOT NULL THEN RAISE EXCEPTION 'FAIL 3b: another owner got the buyer''s details'; END IF;
        ELSIF car.ownername IS DISTINCT FROM 'ZZ747 Buyer ' || m OR car.ownerphone <> '0244000099' OR car.ownerghanacard <> 'GHA-999' OR car.owneraddress <> 'Tema' THEN
            RAISE EXCEPTION 'FAIL 3: trade-in owner %', car.ownername; END IF;
        j := spgenericcar_vehicle_get(f, car.genericcarvehicleid, true);
        IF j->>'purchaseInvoice' NOT LIKE 'TRADE-IN %' OR j#>>'{tradeInFrom,receiptNumber}' IS NULL OR (j#>>'{tradeInFrom,soldVehicleId}') IS NULL OR j->>'supplierName' IS NULL THEN
            RAISE EXCEPTION 'FAIL 4: % %', j->>'purchaseInvoice', j->'tradeInFrom'; END IF;
    END LOOP;
    UPDATE genericmodulesettings SET enabletax = false WHERE farmid = f;
    n := n + 3;

    -- 5 damaged return: the reason shows; the credit is listed once; it goes when used and never doubles an open debt
    s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || 'r', 'amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'buyer', jsonb_build_object('name', 'ZZ747 Return'),
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[4], 'price', 30000))), 'zz747', true);
    cu := (s->>'customerId')::int;
    IF EXISTS (SELECT 1 FROM spgenericcustomercredit_list(f) x WHERE x."GenericCustomerId" = cu) THEN RAISE EXCEPTION 'FAIL 5: credit before the return'; END IF;
    PERFORM spgenericcar_customerreturn(f, v[4], '{"reason":"buyer returned it","handling":"Credit","condition":"Damaged","damage":"scratch on door"}'::jsonb, 'zz747');
    j := spgenericcar_vehicle_get(f, v[4], true);
    IF j->>'unavailableReason' NOT LIKE '%buyer returned it%' OR j->>'damage' <> 'scratch on door' OR j->>'availability' <> 'Unavailable' THEN RAISE EXCEPTION 'FAIL 5b: %', j->>'unavailableReason'; END IF;
    SELECT count(*) c, sum(x."RemainingBalance") rem, min(x."CreditType") t INTO r FROM spgenericcustomercredit_list(f) x WHERE x."GenericCustomerId" = cu;
    IF r.c <> 1 OR r.rem <> 30000 OR r.t <> 'Return' THEN RAISE EXCEPTION 'FAIL 5c: % row(s), %', r.c, r.rem; END IF;
    -- a new unpaid sale to them does not eat the credit until it is applied
    PERFORM spgenericcar_sell(f, jsonb_build_object('requestKey', k || 'r2', 'customerId', cu, 'buyer', jsonb_build_object('name', 'ZZ747 Return'),
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[5], 'price', 10000))), 'zz747', true);
    IF (SELECT sum(x."RemainingBalance") FROM spgenericcustomercredit_list(f) x WHERE x."GenericCustomerId" = cu) <> 30000 THEN RAISE EXCEPTION 'FAIL 5d: the credit changed with an unpaid sale'; END IF;
    PERFORM spgenericcustomercreditrefund_create(f, cu, 12000, 'Cash', acc, 'test', 'zz747');
    IF (SELECT sum(x."RemainingBalance") FROM spgenericcustomercredit_list(f) x WHERE x."GenericCustomerId" = cu) <> 18000 THEN RAISE EXCEPTION 'FAIL 5e: a refund did not lower the credit'; END IF;
    PERFORM spgenericcar_setavailability(f, v[4], '{"unavailable":false}'::jsonb, 'zz747');
    IF spgenericcar_vehicle_get(f, v[4], true)->>'unavailableReason' IS NOT NULL THEN RAISE EXCEPTION 'FAIL 5f'; END IF;
    n := n + 1;
    -- 6 a return gives back exactly what was charged: tax inside the price, and tax on top; as credit and as a refund
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    FOREACH m IN ARRAY ARRAY['Credit/true', 'Refund/true', 'Credit/false', 'Refund/false'] LOOP
        b1 := CASE WHEN m LIKE '%true' THEN 30000 ELSE 34500 END;
        s := spgenericcar_sell(f, jsonb_build_object('requestKey', k || m, 'expectedTotal', b1, 'amountPaid', b1, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'buyer', jsonb_build_object('name', 'ZZ747 Tax ' || m),
               'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[6], 'price', 30000, 'taxInclusive', split_part(m, '/', 2)::boolean))), 'zz747', true);
        IF abs((fngenericsale_returnable(f, (s->>'saleId')::int)#>>'{lines,0,creditPerUnit}')::numeric - b1) > 0.01 THEN RAISE EXCEPTION 'FAIL 6 %: the return window shows another amount', m; END IF;
        PERFORM spgenericcar_customerreturn(f, v[6], jsonb_build_object('reason', 'tax test', 'handling', split_part(m, '/', 1), 'cashAccountId', acc, 'condition', 'Good', 'requestKey', k || 'ret' || m), 'zz747');
        SELECT x.revenueamount rev, x.taxamount tax, x.creditamount cr, g.totalamount tot, g.taxamount stax INTO r
        FROM genericsalereturns x JOIN genericsales g USING (genericsaleid) WHERE x.genericsaleid = (s->>'saleId')::int;
        IF r.cr <> b1 OR r.tax <> r.stax OR r.rev <> r.tot - r.stax THEN RAISE EXCEPTION 'FAIL 6 %: credited % (revenue %, tax %) for a sale of %', m, r.cr, r.rev, r.tax, r.tot; END IF;
        IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = (s->>'customerId')::int) <> (CASE WHEN m LIKE 'Credit%' THEN -b1 ELSE 0 END) THEN RAISE EXCEPTION 'FAIL 6 %: customer account', m; END IF;
    END LOOP;
    n := n + 1;
    RAISE NOTICE '747 self-test: ALL % PASSED (farm %)', n, f;
END $t$;
