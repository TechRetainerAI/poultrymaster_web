-- 725 self-test: reservations, deposits (applied without a second receipt), refund / retain / keep,
-- the Car Sales Counter (several cars, quotations, part payment), floor price, release rules,
-- expiry, reversal, and the Cash Flow / Balance Sheet lines deposits rely on.
-- Run after 724 + 725. Ends with RAISE so nothing is kept.
DO $t$
DECLARE
    f text := '7a7b04df-3326-4b4a-a83c-4d52210c650d'; acct int := 230;
    r jsonb; sup int; m1 int; c1 int; c2 int; c3 int; c4 int; c5 int; u1 int; cu int; cu2 int; res int; s int; s2 int; ok boolean;
    cash0 numeric; cash1 numeric; v numeric; x jsonb; today date;
BEGIN
    today := fncompany_businessdate(f);
    PERFORM spgenericcar_settings_save(f, '{"enabled":true,"allowReservations":true,"allowDeposits":true,"allowPartialPayments":true,
        "releaseRequiresFullPayment":true,"releaseRequiresApproval":false,"requiredDocs":[],"enforceFloorPrice":true}', 'test');
    r := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ725 Distributor'), 'acquisition', 'Distributor',
        'vehicles', jsonb_build_array(
            jsonb_build_object('vin', 'ZZ725AAA000000001', 'cost', 100000, 'model', jsonb_build_object('make', 'Kia', 'model', 'ZZSportage', 'year', 2024), 'askingPrice', 140000, 'floorPrice', 120000, 'stage', 'Available'),
            jsonb_build_object('vin', 'ZZ725AAA000000002', 'cost', 100000, 'model', jsonb_build_object('make', 'Kia', 'model', 'ZZSportage', 'year', 2024), 'askingPrice', 140000, 'stage', 'Available'),
            jsonb_build_object('vin', 'ZZ725AAA000000003', 'cost', 90000,  'model', jsonb_build_object('make', 'Kia', 'model', 'ZZSportage', 'year', 2024), 'askingPrice', 135000, 'stage', 'Available'),
            jsonb_build_object('vin', 'ZZ725AAA000000004', 'cost', 90000,  'model', jsonb_build_object('make', 'Kia', 'model', 'ZZSportage', 'year', 2024), 'askingPrice', 135000, 'stage', 'Available'),
            jsonb_build_object('vin', 'ZZ725AAA000000005', 'cost', 80000,  'model', jsonb_build_object('make', 'Kia', 'model', 'ZZSportage', 'year', 2024), 'askingPrice', 125000, 'stage', 'InPrep'))), 'test');
    m1 := (SELECT genericproductid FROM genericcarmodels WHERE farmid = f AND model = 'ZZSportage');
    c1 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ725AAA000000001');
    c2 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ725AAA000000002');
    c3 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ725AAA000000003');
    c4 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ725AAA000000004');
    c5 := (SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = f AND vin = 'ZZ725AAA000000005');
    u1 := (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = c1);

    -- R1 reserve with a deposit: one cash receipt, held as the customer's credit, the car is held
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', c1, 'customer', jsonb_build_object('name', 'ZZ725 Buyer Ama', 'phone', '0240000725'),
        'agreedPrice', 130000, 'deposit', jsonb_build_object('amount', 20000, 'cashAccountId', acct, 'paymentMethod', 'MobileMoney')), 'test');
    res := (r->>'reservationId')::int; cu := (r->>'customerId')::int;
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 + 20000 THEN RAISE 'R1 cash'; END IF;
    IF fngenericcar_depositleft(res) <> 20000 THEN RAISE 'R1 credit'; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> -20000 THEN RAISE 'R1 customer balance'; END IF;
    IF (SELECT sourcetype FROM genericcustomerpayments p JOIN genericcarreservationpayments rp ON rp.genericcustomerpaymentid = p.genericcustomerpaymentid WHERE rp.reservationid = res) <> 'VehicleDeposit' THEN RAISE 'R1 source'; END IF;
    IF (SELECT availability FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'Reserved' OR (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c1) <> 'Reserved' THEN RAISE 'R1 hold'; END IF;
    -- not to another customer, not written off, not reserved twice
    cu2 := fngenericcar_ensurecustomer(f, NULL, '{"name":"ZZ725 Other Buyer"}', 'test');
    ok := false;
    BEGIN PERFORM spgenericcar_sell(f, jsonb_build_object('customerId', cu2, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c1, 'price', 140000))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarReserved:%'; END;
    IF NOT ok THEN RAISE 'R1 sold to another customer'; END IF;
    ok := false;
    BEGIN PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', m1, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged',
              'tracking', jsonb_build_array(jsonb_build_object('unitId', u1))), 'test', false);
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%reserved for%reservation RSV-%'; END;
    IF NOT ok THEN RAISE 'R1 reserved car written off'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_reserve(f, jsonb_build_object('vehicleId', c1, 'customerId', cu2), 'test'); EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarReserved:%'; END;
    IF NOT ok THEN RAISE 'R1 reserved twice'; END IF;
    -- a second deposit
    PERFORM spgenericcar_reservation_deposit(f, res, jsonb_build_object('amount', 5000, 'cashAccountId', acct), 'test');
    IF fngenericcar_depositpaid(res) <> 25000 THEN RAISE 'R1 second deposit'; END IF;
    RAISE NOTICE 'R1 reserve + deposit: OK';

    -- R2 sell the reserved car + another car in ONE sale: deposit applied, no second receipt
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericcar_sell(f, jsonb_build_object('requestKey', 'zz725-r2', 'customerId', cu, 'amountPaid', 100000, 'cashAccountId', acct, 'paymentMethod', 'Bank',
        'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c1, 'price', 130000), jsonb_build_object('vehicleId', c2, 'price', 138000, 'discount', 3000)),
        'commission', jsonb_build_object('agentName', 'ZZ725 Agent Kofi', 'type', 'Flat', 'amount', 2000)), 'test');
    s := (r->>'saleId')::int;
    IF (SELECT status FROM genericsales WHERE genericsaleid = s) <> 'Approved' THEN RAISE 'R2 not approved'; END IF;
    IF (SELECT count(*) FROM genericsaleitems WHERE genericsaleid = s) <> 2 THEN RAISE 'R2 lines'; END IF;
    IF (SELECT totalamount FROM genericsales WHERE genericsaleid = s) <> 265000 THEN RAISE 'R2 total %', (SELECT totalamount FROM genericsales WHERE genericsaleid = s); END IF;
    IF (r->>'depositApplied')::numeric <> 25000 OR (SELECT balance FROM genericsales WHERE genericsaleid = s) <> 140000 THEN RAISE 'R2 balance %', r; END IF;
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 + 100000 THEN RAISE 'R2 cash (deposit counted twice?)'; END IF;
    IF (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu) <> 140000 THEN RAISE 'R2 customer owes %', (SELECT currentbalance FROM genericcustomers WHERE genericcustomerid = cu); END IF;
    IF fngenericcar_depositleft(res) <> 0 OR (SELECT status FROM genericcarreservations WHERE reservationid = res) <> 'Converted' THEN RAISE 'R2 reservation'; END IF;
    IF (SELECT ownership || '/' || disposition FROM genericinventoryunits WHERE genericinventoryunitid = u1) <> 'NotOwned/Sold' THEN RAISE 'R2 unit'; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c1) <> 'SoldPendingDvla' OR (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c2) <> 'SoldPendingDvla' THEN RAISE 'R2 stages'; END IF;
    IF (SELECT count(*) FROM genericcarsales WHERE genericsaleid = s AND status = 'Active') <> 2 THEN RAISE 'R2 car sale rows'; END IF;
    IF (SELECT depositapplied FROM genericcarsales WHERE genericsaleid = s AND genericcarvehicleid = c1) <> 25000 THEN RAISE 'R2 deposit on car row'; END IF;
    IF (SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) WHERE section = 'revenue' AND ref IS NOT DISTINCT FROM (SELECT receiptnumber FROM genericsales WHERE genericsaleid = s)) IS DISTINCT FROM 265000
       AND (SELECT sum(amount) FROM fngenericpnl_lines(f, today, today) WHERE section = 'revenue' AND keyid = s) IS DISTINCT FROM 265000 THEN
        RAISE 'R2 revenue (one sale, deposit not income twice): %', (SELECT jsonb_agg(to_jsonb(p)) FROM fngenericpnl_lines(f, today, today) p WHERE section = 'revenue' AND (keyid = s OR ref = (SELECT receiptnumber FROM genericsales WHERE genericsaleid = s)));
    END IF;
    IF (SELECT commissionexpenseid FROM genericcarsales WHERE genericsaleid = s AND genericcarvehicleid = c1) IS NULL THEN RAISE 'R2 commission expense'; END IF;
    -- cash flow: the deposit receipts once (25,000), the sale payment once (100,000)
    v := (SELECT COALESCE(sum(amount), 0) FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) cf
          WHERE cf.flowgroup = 'OperatingIn' AND (cf.sourceid IN (SELECT genericcustomerpaymentid FROM genericcarreservationpayments WHERE reservationid = res)
                OR (cf.rowsource IN ('Receipt', 'SaleResidual') AND cf.sourceid IN (SELECT genericcustomerpaymentid FROM genericcustomerpayments WHERE linkedsaleid = s))
                OR (cf.rowsource = 'SaleResidual' AND cf.sourceid = s)));
    IF v <> 125000 THEN RAISE 'R2 cash flow in %', v; END IF;
    -- idempotent
    IF NOT ((spgenericcar_sell(f, jsonb_build_object('requestKey', 'zz725-r2', 'vehicles', '[{"vehicleId":1}]'), 'test'))->>'duplicate')::boolean THEN RAISE 'R2 duplicate'; END IF;
    RAISE NOTICE 'R2 sell reserved + second car, deposit applied: OK';

    -- R3 release rules: owed -> blocked; override needs permission + reason; paid -> released
    ok := false;
    BEGIN PERFORM spgenericcar_release(f, c1, '{}', 'test', false); EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%still owed%'; END;
    IF NOT ok THEN RAISE 'R3 released while owing'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_release(f, c1, '{"override":true,"overrideReason":"VIP"}', 'test', false); EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%allowed to override%'; END;
    IF NOT ok THEN RAISE 'R3 override without permission'; END IF;
    PERFORM spgenericcustomerpayment_record(f, cu, 140000, jsonb_build_array(jsonb_build_object('saleid', s, 'amount', 140000)), 'Bank', NULL, acct, 'ZZ725-BAL', NULL, 'CustomerBalances', 'test');
    r := spgenericcar_release(f, c1, '{"receivedBy":"Ama"}', 'test', false);
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c1) <> 'Delivered' OR (r->>'override')::boolean THEN RAISE 'R3 release'; END IF;
    ok := false;
    BEGIN PERFORM spgenericcar_release(f, c1, '{}', 'test', true); EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%already released%'; END;
    IF NOT ok THEN RAISE 'R3 released twice'; END IF;
    -- approval required
    PERFORM spgenericcar_settings_save(f, '{"releaseRequiresApproval":true}', 'test');
    ok := false;
    BEGIN PERFORM spgenericcar_release(f, c2, '{}', 'test', false); EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%not approved%'; END;
    IF NOT ok THEN RAISE 'R3 approval not required'; END IF;
    PERFORM spgenericcar_release_approve(f, c2, 'boss');
    PERFORM spgenericcar_release(f, c2, '{}', 'test', false);
    PERFORM spgenericcar_settings_save(f, '{"releaseRequiresApproval":false}', 'test');
    RAISE NOTICE 'R3 release controls: OK';

    -- R4 floor price, partial payment switch, quotation
    UPDATE genericcarvehicles SET floorprice = 110000 WHERE genericcarvehicleid = c3;
    ok := false;
    BEGIN PERFORM spgenericcar_sell(f, jsonb_build_object('customerId', cu2, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c3, 'price', 100000))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarPrice:%'; END;
    IF NOT ok THEN RAISE 'R4 below floor allowed'; END IF;
    PERFORM spgenericcar_settings_save(f, '{"allowPartialPayments":false}', 'test');
    ok := false;
    BEGIN PERFORM spgenericcar_sell(f, jsonb_build_object('customerId', cu2, 'amountPaid', 1000, 'cashAccountId', acct, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c3, 'price', 130000))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE '%Part payment is switched off%'; END;
    IF NOT ok THEN RAISE 'R4 part payment allowed'; END IF;
    PERFORM spgenericcar_settings_save(f, '{"allowPartialPayments":true}', 'test');
    -- below floor with the permission: allowed and recorded
    r := spgenericcar_sell(f, jsonb_build_object('customerId', cu2, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c3, 'price', 105000))), 'mgr', true);
    IF (SELECT pricebelowfloorby FROM genericcarsales WHERE genericsaleid = (r->>'saleId')::int) <> 'mgr' THEN RAISE 'R4 override not recorded'; END IF;
    s2 := (r->>'saleId')::int;
    -- quotation: a draft, no stock change; confirm = approved
    r := spgenericcar_sell(f, jsonb_build_object('customerId', cu2, 'quotation', true, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c4, 'price', 134000))), 'test');
    IF (SELECT status FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) <> 'Draft' OR (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c4) <> 'Available'
       OR (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = c4)) <> 'Owned' THEN RAISE 'R4 quote'; END IF;
    PERFORM spgenericcar_quote_confirm(f, (r->>'saleId')::int, jsonb_build_object('amountPaid', 134000, 'cashAccountId', acct), 'test');
    IF (SELECT status FROM genericsales WHERE genericsaleid = (r->>'saleId')::int) <> 'Approved' OR (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c4) <> 'SoldPendingDvla'
       OR (SELECT status FROM genericcarsales WHERE genericsaleid = (r->>'saleId')::int) <> 'Active' THEN RAISE 'R4 quote confirm'; END IF;
    -- a car in a stage not allowed for sale
    UPDATE genericcarvehicles SET status = 'InPrep' WHERE genericcarvehicleid = c5;
    PERFORM spgenericcar_settings_save(f, '{"sellStages":["Available"]}', 'test');
    ok := false;
    BEGIN PERFORM spgenericcar_sell(f, jsonb_build_object('customerId', cu2, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', c5, 'price', 125000))), 'test');
    EXCEPTION WHEN others THEN ok := SQLERRM LIKE 'CarNotSellable:%'; END;
    IF NOT ok THEN RAISE 'R4 InPrep sold'; END IF;
    PERFORM spgenericcar_settings_save(f, '{"sellStages":["Received","InPrep","Available"]}', 'test');
    RAISE NOTICE 'R4 floor price, part payment, quotation, sell stages: OK';

    -- R5 cancel with refund: cash out from this deposit, and Cash Flow shows it
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', c5, 'customerId', cu2, 'deposit', jsonb_build_object('amount', 10000, 'cashAccountId', acct)), 'test');
    res := (r->>'reservationId')::int;
    cash0 := (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct);
    r := spgenericcar_reservation_cancel(f, res, jsonb_build_object('handling', 'Refund', 'refundAmount', 6000, 'retainAmount', 3000, 'cashAccountId', acct, 'reason', 'Buyer changed mind'), 'test');
    IF (SELECT currentbalance FROM genericcashaccounts WHERE genericcashaccountid = acct) <> cash0 - 6000 THEN RAISE 'R5 refund cash'; END IF;
    IF fngenericcar_depositleft(res) <> 1000 OR (r->>'keptAsCredit')::numeric <> 1000 THEN RAISE 'R5 kept as credit %', r; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c5) <> 'InPrep'
       OR (SELECT availability FROM genericinventoryunits WHERE genericinventoryunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = c5)) <> 'Available' THEN RAISE 'R5 car not freed'; END IF;
    IF (SELECT totalamount || '/' || balance || '/' || status FROM genericsales WHERE genericsaleid = (r->>'retainedSaleId')::int) <> '3000.00/0.00/Approved' THEN RAISE 'R5 retained sale %', (SELECT totalamount || '/' || balance || '/' || status FROM genericsales WHERE genericsaleid = (r->>'retainedSaleId')::int); END IF;
    IF NOT EXISTS (SELECT 1 FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) cf WHERE cf.sourcetype = 'CreditRefund' AND cf.sourceid = (r->>'refundId')::int AND cf.amount = -6000) THEN
        RAISE 'R5 refund missing from cash flow';
    END IF;
    IF EXISTS (SELECT 1 FROM spgenericcashflow_rows(f, today::timestamp, (today + 1)::timestamp) cf WHERE cf.rowsource = 'SaleResidual' AND cf.sourceid = (r->>'retainedSaleId')::int AND cf.amount <> 0) THEN
        RAISE 'R5 retained deposit counted as new cash';
    END IF;
    -- balance sheet: held for customers = their unused credit
    x := spgenericreport_balancesheet(f);
    IF (SELECT (l->>'amount')::numeric FROM jsonb_array_elements(x->'liabilities') l WHERE l->>'key' = 'customerCredits')
       <> (SELECT sum("RemainingBalance") FROM genericcustomercredits WHERE "FarmId" = f AND "Status" = 'Active' AND "RemainingBalance" > 0) THEN
        RAISE 'R5 balance sheet customer credits %', x->'liabilities';
    END IF;
    RAISE NOTICE 'R5 cancel: refund + retain + keep, cash flow, balance sheet: OK';

    -- R6 expiry frees the car; the deposit stays as credit
    r := spgenericcar_reserve(f, jsonb_build_object('vehicleId', c5, 'customerId', cu2, 'expiryDate', (today - 1)::text,
        'deposit', jsonb_build_object('amount', 2000, 'cashAccountId', acct)), 'test');
    res := (r->>'reservationId')::int;
    PERFORM spgenericcar_reservation_list(f, NULL);
    IF (SELECT status FROM genericcarreservations WHERE reservationid = res) <> 'Expired' OR (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c5) = 'Reserved'
       OR fngenericcar_depositleft(res) <> 2000 THEN RAISE 'R6 expiry'; END IF;
    PERFORM spgenericcar_reservation_cancel(f, res, jsonb_build_object('handling', 'KeepAsCredit', 'reason', 'Expired'), 'test');
    IF (SELECT deposithandling FROM genericcarreservations WHERE reservationid = res) <> 'KeepAsCredit' THEN RAISE 'R6 handling'; END IF;
    RAISE NOTICE 'R6 expiry: OK';

    -- R7 reversing a car sale on the Generic page puts the car back and closes the car sale record
    x := fngenericsale_reversalstate(f, s2);
    PERFORM spgenericsale_reverse(f, s2, 'EnteredInError', '725 test', NULL, x->>'fingerprint', 'zz725-r7', 'test');
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c3) <> 'Available' OR (SELECT status FROM genericcarsales WHERE genericsaleid = s2) <> 'Void' THEN
        RAISE 'R7 reversal: car % carsale %', (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c3), (SELECT status FROM genericcarsales WHERE genericsaleid = s2);
    END IF;
    RAISE NOTICE 'R7 reversal: OK';

    IF EXISTS (SELECT 1 FROM fngenericinventory_trackingcheck(f) WHERE productid = m1) THEN RAISE 'tracking check'; END IF;
    RAISE 'ALL 725 TESTS PASSED (rolled back)';
END $t$;
