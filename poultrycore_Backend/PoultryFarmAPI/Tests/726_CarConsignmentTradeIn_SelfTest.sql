-- 726 self-test: consignment (agency and principal, costs charged to the owner, settlement, return)
-- and trade-ins (non-cash settlement, kept out of Cash Flow, undo).
-- Run after 724-726. Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230; today date;
    r jsonb; cn int; cn2 int; cn3 int; vc int; cu int; s int; cash0 numeric; v numeric; ok boolean; x jsonb; c1 int; tid int; tcar int; m1 int;
    rev0 numeric; rev1 numeric;
BEGIN
    today := fncompany_businessdate(f);
    PERFORM spgenericcar_settings_save(f, '{"enabled":true,"allowPartialPayments":true,"requiredDocs":[]}', 'test');
    rev0 := COALESCE((SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) WHERE section = 'revenue'), 0);

    -- C1 agency: 10% commission, a 2,000 cost charged to the owner, sold for 100,000
    r := spgenericcar_consignment_receive(f, jsonb_build_object('owner', jsonb_build_object('name', 'ZZ726 Owner Yaw', 'phone', '0200726000'),
        'vehicle', jsonb_build_object('vin', 'ZZ726CON000000001', 'make', 'Honda', 'model', 'Accord', 'year', 2018, 'mileage', 80000),
        'treatment', 'Agency', 'commissionType', 'Percent', 'commissionRate', 10, 'minimumPrice', 90000, 'askingPrice', 105000, 'costResponsibility', 'Owner'), 'test');
    cn := (r->>'consignmentId')::int; vc := (r->>'vehicleId')::int;
    IF (SELECT ownership || '/' || status FROM genericcarvehicles WHERE genericcarvehicleid = vc) <> 'Consignment/Received'
       OR (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = vc) IS NOT NULL THEN RAISE 'C1 not the dealer''s stock'; END IF;
    PERFORM spgenericcar_consignment_addcost(f, cn, jsonb_build_object('amount', 2000, 'description', 'Polish and service', 'cashAccountId', acct), 'test');
    ok := false;
    BEGIN PERFORM spgenericcar_consignment_sell(f, cn, jsonb_build_object('price', 85000, 'buyer', jsonb_build_object('name', 'ZZ726 Buyer')), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarPrice:%minimum%'; END;
    IF NOT ok THEN RAISE 'C1 below owner minimum'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'X'), 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', vc, 'price', 100000))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%consignment car%'; END;
    IF NOT ok THEN RAISE 'C1 sold as own stock'; END IF;
    -- reserved with a deposit of 5,000 first
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', vc, 'customer', jsonb_build_object('name', 'ZZ726 Buyer Esi'), 'deposit', jsonb_build_object('amount', 5000, 'cashAccountId', acct)), 'test');
    cu := (r->>'customerId')::int;
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericcar_consignment_sell(f, cn, jsonb_build_object('price', 100000, 'amountPaid', 95000, 'cashAccountId', acct), 'test');
    s := (r->>'saleId')::int;
    IF (r#>>'{split,commission}')::numeric <> 10000 OR (r#>>'{split,recovered}')::numeric <> 2000 OR (r#>>'{split,ownerShare}')::numeric <> 88000 THEN RAISE 'C1 split %', r->'split'; END IF;
    IF (SELECT totalamount FROM genericsales WHERE genericsaleid = s) <> 12000 THEN RAISE 'C1 sale is commission + recovered only'; END IF;
    rev1 := COALESCE((SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) WHERE section = 'revenue'), 0);
    IF rev1 - rev0 <> 12000 THEN RAISE 'C1 revenue % (owner share must not be income)', rev1 - rev0; END IF;
    IF (r->>'buyerOwes')::numeric <> 0 THEN RAISE 'C1 buyer still owes %', r->>'buyerOwes'; END IF;
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 + 95000 THEN RAISE 'C1 cash'; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> 0 THEN RAISE 'C1 customer balance %', (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu); END IF;
    IF (SELECT balance FROM fngenericpayables(f) WHERE documenttype = 'SupplierDebt' AND documentid = (r->>'ownerDebtId')::int) <> 88000 THEN RAISE 'C1 owner payable'; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = vc) <> 'SoldPendingDvla' OR (SELECT status FROM genericcarconsignments WHERE consignmentid = cn) <> 'Sold' THEN RAISE 'C1 states'; END IF;
    -- settle the owner in two payments
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    PERFORM spgenericcar_consignment_settle(f, cn, jsonb_build_object('amount', 50000, 'cashAccountId', acct), 'test');
    r := spgenericcar_consignment_settle(f, cn, jsonb_build_object('cashAccountId', acct), 'test');
    IF (r->>'stillOwed')::numeric <> 0 OR (SELECT status FROM genericcarconsignments WHERE consignmentid = cn) <> 'Settled'
       OR (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 - 88000 THEN RAISE 'C1 settlement'; END IF;
    RAISE NOTICE 'C1 agency consignment: OK';

    -- C2 principal: owner wants 70,000; dealer sells for 80,000 = revenue 80,000, cost of sale 70,000
    r := spgenericcar_consignment_receive(f, jsonb_build_object('owner', jsonb_build_object('name', 'ZZ726 Owner Abena'),
        'vehicle', jsonb_build_object('vin', 'ZZ726CON000000002', 'make', 'Toyota', 'model', 'Camry', 'year', 2017),
        'treatment', 'Principal', 'commissionType', 'OwnerPrice', 'ownerPrice', 70000), 'test');
    cn2 := (r->>'consignmentId')::int;
    r := spgenericcar_consignment_sell(f, cn2, jsonb_build_object('price', 80000, 'buyer', jsonb_build_object('name', 'ZZ726 Buyer Kojo'), 'amountPaid', 80000, 'cashAccountId', acct), 'test');
    s := (r->>'saleId')::int;
    IF (SELECT totalamount FROM genericsales WHERE genericsaleid = s) <> 80000 THEN RAISE 'C2 sale'; END IF;
    IF (SELECT totalamount FROM genericpurchases WHERE genericpurchaseid = (r->>'purchaseId')::int) <> 70000 THEN RAISE 'C2 purchase'; END IF;
    IF (SELECT sum(cost) FROM genericcostallocations WHERE referencetype = 'Sale' AND referenceid = s) <> 70000 THEN RAISE 'C2 cost of sale'; END IF;
    PERFORM spgenericcar_consignment_settle(f, cn2, jsonb_build_object('cashAccountId', acct), 'test');
    IF (SELECT status FROM genericcarconsignments WHERE consignmentid = cn2) <> 'Settled' THEN RAISE 'C2 settle'; END IF;
    RAISE NOTICE 'C2 principal consignment: OK';

    -- C3 returned to the owner: the cost charged to them is billed (income recovered)
    r := spgenericcar_consignment_receive(f, jsonb_build_object('owner', jsonb_build_object('name', 'ZZ726 Owner Kwame'),
        'vehicle', jsonb_build_object('vin', 'ZZ726CON000000003', 'make', 'Ford', 'model', 'Ranger', 'year', 2016),
        'commissionType', 'Flat', 'commissionAmount', 5000, 'costResponsibility', 'Owner'), 'test');
    cn3 := (r->>'consignmentId')::int;
    PERFORM spgenericcar_consignment_addcost(f, cn3, jsonb_build_object('amount', 1500, 'cashAccountId', acct), 'test');
    r := spgenericcar_consignment_return(f, cn3, '{"reason":"Owner took it back"}', 'test');
    IF (r->>'billedToOwner')::numeric <> 1500 OR (SELECT balance FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) <> 1500 THEN RAISE 'C3 billed'; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = (SELECT genericcarvehicleid FROM genericcarconsignments WHERE consignmentid = cn3)) <> 'Returned' THEN RAISE 'C3 returned'; END IF;
    RAISE NOTICE 'C3 consignment returned: OK';

    -- T1 trade-in: sale 150,000, buyer's car worth 40,000, 60,000 cash; no cash for the trade-in
    r := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ726 Dist'), 'vehicles', jsonb_build_array(
        jsonb_build_object('vin', 'ZZ726OWN000000010', 'cost', 110000, 'model', jsonb_build_object('make', 'Hyundai', 'model', 'ZZTucson', 'year', 2024), 'stage', 'Available'))), 'test');
    c1 := (r#>>'{vehicles,0,vehicleId}')::int;
    m1 := (SELECT genericproductid FROM genericcarvehicles WHERE genericcarvehicleid = c1);
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ726 Trade Buyer'), 'amountPaid', 60000, 'cashAccountId', acct,
        'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c1, 'price', 150000)),
        'tradeIns', jsonb_build_array(jsonb_build_object('value', 40000, 'vehicle', jsonb_build_object('vin', 'ZZ726TRD000000011', 'mileage', 120000,
            'model', jsonb_build_object('make', 'Nissan', 'model', 'ZZAlmera', 'year', 2012))))), 'test');
    s := (r->>'saleId')::int;
    IF (r->>'balance')::numeric <> 50000 THEN RAISE 'T1 balance %', r->>'balance'; END IF;
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 + 60000 THEN RAISE 'T1 cash moved for the trade-in'; END IF;
    SELECT * INTO x FROM (SELECT to_jsonb(t) AS j FROM genericcartradeins t WHERE genericsaleid = s) q;
    tid := (x->>'tradeinid')::int; tcar := (x->>'genericcarvehicleid')::int;
    IF (SELECT status || '/' || acquisition FROM genericcarvehicles WHERE genericcarvehicleid = tcar) <> 'InPrep/TradeIn' THEN RAISE 'T1 trade-in car'; END IF;
    IF (SELECT balance FROM fngenericpayables(f) WHERE documenttype = 'Purchase' AND documentid = (x->>'genericpurchaseid')::int) IS DISTINCT FROM NULL
       AND (SELECT balance FROM fngenericpayables(f) WHERE documenttype = 'Purchase' AND documentid = (x->>'genericpurchaseid')::int) <> 0 THEN RAISE 'T1 trade-in purchase still owed'; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = (r->>'customerId')::int) <> 50000 THEN RAISE 'T1 customer owes'; END IF;
    -- cash flow ignores both offsets
    IF EXISTS (SELECT 1 FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) cf
               WHERE (cf.rowsource = 'Receipt' AND cf.sourceid = (x->>'customerpaymentid')::int)
                  OR (cf.sourcetype ILIKE '%supplier%' AND cf.sourceid = (x->>'supplierpaymentid')::int)) THEN RAISE 'T1 offset in cash flow'; END IF;
    v := (SELECT COALESCE(sum(amount), 0) FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) cf
          WHERE cf.rowsource IN ('Receipt', 'SaleResidual') AND (cf.sourceid = s OR cf.sourceid IN (SELECT genericcustomerpaymentid FROM genericcustomerpayments WHERE linkedsaleid = s)));
    IF v <> 60000 THEN RAISE 'T1 cash flow in for the sale %', v; END IF;
    -- the sale cannot be reversed while the trade-in stands
    ok := false;
    BEGIN PERFORM spgenericsale_reverse(f, s, 'EnteredInError', 't', NULL, (fngenericsale_reversalstate(f, s))->>'fingerprint', 'zz726-x', 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%trade-in%'; END;
    IF NOT ok THEN RAISE 'T1 reversal guard'; END IF;
    -- undo the trade-in: the buyer owes the 40,000 again, the trade-in car leaves stock
    PERFORM spgenericcar_tradein_reverse(f, tid, 'Valued wrongly', 'test');
    IF (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 90000 THEN RAISE 'T1 undo balance'; END IF;
    IF (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = tcar)) <> 'NotOwned' THEN RAISE 'T1 undo car'; END IF;
    RAISE NOTICE 'T1 trade-in: OK';

    RAISE 'ALL 726 TESTS PASSED (rolled back)';
END $t$;
