-- 748 self-test. Run inside BEGIN ... ROLLBACK after migration 748. Everything with the company's tax on and off.
DO $t$
DECLARE f text; acc int; a jsonb; j jsonb; x jsonb; r jsonb; v int[]; k text := 'zz748-' || txid_current(); prof int; m text; i int := 0; cid int; rid int; cash0 numeric; c record; g genericsales;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts q WHERE q.farmid = s2.farmid AND q.isactive)
       AND EXISTS (SELECT 1 FROM genericmodulesettings q WHERE q.farmid = s2.farmid) ORDER BY s2.farmid DESC LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY currentbalance DESC LIMIT 1;
    UPDATE genericcarsettings SET allowpartialpayments = true, vinstrict = false WHERE farmid = f;
    INSERT INTO genericcompanytaxsettings (farmid, taxenabled) VALUES (f, false) ON CONFLICT DO NOTHING;
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    INSERT INTO generictaxprofiles (farmid, profilename, salesapplicable, isactive) VALUES (f, 'ZZ748 VAT', true, true) RETURNING generictaxprofileid INTO prof;
    INSERT INTO generictaxprofilecomponents (farmid, generictaxprofileid, componentname, taxrate, calculationorder, calculationbasis, isactive) VALUES (f, prof, 'VAT', 15, 1, 'Independent', true);
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ748 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ748CAR0000000' || lpad(n::text, 2, '0'), 'cost', 20000, 'stage', 'Available',
                         'model', jsonb_build_object('make', 'ZZ748', 'model', 'Tester', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM generate_series(1, 2) n)), 'zz748');
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;

    FOREACH m IN ARRAY ARRAY['off', 'on'] LOOP
        i := i + 1;
        UPDATE genericcompanytaxsettings SET taxenabled = (m = 'on'), defaultpricingmethod = 'TaxExclusive', defaultsalestaxprofileid = prof WHERE farmid = f;
        UPDATE genericmodulesettings SET enabletax = (m = 'on') WHERE farmid = f;
        -- consignment: two costs charged to the owner, one we carry
        j := spgenericcar_consignment_receive(f, jsonb_build_object('requestKey', k || 'c' || m, 'vehicle', jsonb_build_object('vin', 'ZZ748CONS000000' || i::text || '0', 'make', 'ZZ748', 'model', 'Cons', 'year', 2019, 'condition', 'GhanaUsed', 'askingPrice', 50000),
               'owner', jsonb_build_object('name', 'ZZ748 Owner ' || m, 'phone', '0244000055'), 'treatment', 'Agency', 'commissionType', 'Percent', 'commissionRate', 10, 'costResponsibility', 'Dealer'), 'zz748');
        cid := (j->>'consignmentId')::int;
        PERFORM spgenericcar_consignment_addcost(f, cid, jsonb_build_object('amount', 700, 'description', 'Diagnostic scan', 'chargeToOwner', true, 'cashAccountId', acc), 'zz748');
        PERFORM spgenericcar_consignment_addcost(f, cid, jsonb_build_object('amount', 150, 'description', 'Towing', 'chargeToOwner', true, 'cashAccountId', acc), 'zz748');
        PERFORM spgenericcar_consignment_addcost(f, cid, jsonb_build_object('amount', 90, 'description', 'Washing', 'chargeToOwner', false, 'cashAccountId', acc), 'zz748');
        SELECT y INTO x FROM jsonb_array_elements(spgenericcar_consignment_list(f)) y WHERE (y->>'consignmentId')::int = cid;
        IF (x->>'ownerCostsDue')::numeric <> 850 OR x->'ownerBill' <> 'null'::jsonb THEN RAISE EXCEPTION 'FAIL 1 %: before return %', m, x; END IF;
        r := spgenericcar_consignment_return(f, cid, '{"reason":"unsold"}', 'zz748');
        SELECT * INTO g FROM genericsales WHERE genericsaleid = (r->>'saleId')::int;
        IF g.totalamount <> 850 OR g.balance <> 850 OR r->>'receiptNumber' IS DISTINCT FROM g.receiptnumber THEN RAISE EXCEPTION 'FAIL 2 %: billed % for costs of 850', m, g.totalamount; END IF;
        IF g.notes NOT LIKE '%Diagnostic scan, Towing%' OR (SELECT string_agg(description, '|' ORDER BY genericsaleitemid) FROM genericsaleitems WHERE genericsaleid = g.genericsaleid) NOT LIKE 'Diagnostic scan (CNS-%|Towing (CNS-%' THEN
            RAISE EXCEPTION 'FAIL 2b %: %', m, g.notes; END IF;
        SELECT y INTO x FROM jsonb_array_elements(spgenericcar_consignment_list(f)) y WHERE (y->>'consignmentId')::int = cid;
        IF (x->>'ownerCostsDue')::numeric <> 0 OR (x#>>'{ownerBill,balance}')::numeric <> 850 THEN RAISE EXCEPTION 'FAIL 3 %: after return %', m, x; END IF;

        -- reservation: 5,000 deposit; 2,000 retained, 1,800 refunded, 1,200 left as credit
        j := spgenericcar_reserve(f, jsonb_build_object('requestKey', k || 'r' || m, 'vehicleId', v[i], 'customer', jsonb_build_object('name', 'ZZ748 Cust ' || m), 'agreedPrice', 30000,
               'depositAmount', 5000, 'cashAccountId', acc, 'paymentMethod', 'Cash', 'deposit', jsonb_build_object('amount', 5000, 'cashAccountId', acc, 'paymentMethod', 'Cash')), 'zz748');
        rid := (j->>'reservationId')::int;
        SELECT currentbalance INTO cash0 FROM genericcashaccounts WHERE genericcashaccountid = acc;
        PERFORM spgenericcar_reservation_cancel(f, rid, jsonb_build_object('handling', 'Retain', 'reason', 'changed mind', 'refundAmount', 1800, 'retainAmount', 2000, 'cashAccountId', acc), 'zz748');
        IF cash0 - (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acc) <> 1800 THEN RAISE EXCEPTION 'FAIL 4 %: the refund did not leave the account', m; END IF;
        SELECT y INTO x FROM jsonb_array_elements(spgenericcar_reservation_list(f)) y WHERE (y->>'reservationId')::int = rid;
        IF (x->>'refundedAmount')::numeric <> 1800 OR (x->>'retainedAmount')::numeric <> 2000 OR (x->>'depositLeft')::numeric <> 1200 OR x->>'refundAccount' IS NULL OR x->>'retainedReceipt' IS NULL THEN RAISE EXCEPTION 'FAIL 5 %: %', m, x; END IF;
        SELECT * INTO c FROM spgenericcustomercredit_list(f) y WHERE y."GenericCustomerId" = (x->>'customerId')::int;
        IF c."CreditType" <> 'Deposit' OR c."RemainingBalance" <> 1200 OR c."Notes" NOT LIKE '%left after RSV-% was cancelled' THEN RAISE EXCEPTION 'FAIL 6 %: % %', m, c."CreditType", c."Notes"; END IF;
    END LOOP;
    RAISE NOTICE '748 self-test: ALL 6 PASSED, tax off and on (farm %)', f;
END $t$;
