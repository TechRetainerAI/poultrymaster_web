-- 731 self-test: quotations are listed, confirmed and cancelled. Run inside BEGIN ... ROLLBACK.
--  1 a saved quotation is listed with its cars and total, and posts nothing (car still available, no stock out)
--  2 cost is shown only to people allowed to see cost
--  3 confirming it makes it a sale (VS- number), the car is sold and it leaves the list
--  4 a cancelled quotation leaves the list and the car stays available
DO $t$
DECLARE f text; acc int; a jsonb; q jsonb; l jsonb; v1 int; v2 int; st text; k text := 'zz731-' || txid_current(); n0 int;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive) ORDER BY s2.farmid LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY genericcashaccountid LIMIT 1;
    n0 := jsonb_array_length(spgenericcar_quotes(f, true));
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ731 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', jsonb_build_array(
             jsonb_build_object('vin', 'ZZ731QTE000000001', 'cost', 20000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ731', 'model', 'Quoter', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase'),
             jsonb_build_object('vin', 'ZZ731QTE000000002', 'cost', 21000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ731', 'model', 'Quoter', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase'))), 'zz731');
    v1 := (a->'vehicles'->0->>'vehicleId')::int; v2 := (a->'vehicles'->1->>'vehicleId')::int;
    q := spgenericcar_sell(f, jsonb_build_object('quotation', true, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v1, 'price', 30000)),
           'buyer', jsonb_build_object('name', 'ZZ731 Buyer'), 'requestKey', k || 'q1'), 'zz731', true);
    l := spgenericcar_quotes(f, true);
    IF jsonb_array_length(l) <> n0 + 1 OR (l->0->>'saleId')::int <> (q->>'saleId')::int OR (l->0->>'total')::numeric <> 30000
       OR (l->0->'vehicles'->0->>'vehicleId')::int <> v1 OR l->0->>'quoteNumber' NOT LIKE 'VQ-%' THEN RAISE EXCEPTION 'FAIL 1: list %', l->0; END IF;
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v1;
    IF st <> 'Available' THEN RAISE EXCEPTION 'FAIL 1: quoted car is %', st; END IF;
    IF spgenericcar_quotes(f, false)->0->'vehicles'->0->>'cost' IS NOT NULL THEN RAISE EXCEPTION 'FAIL 2: cost shown without permission'; END IF;

    PERFORM spgenericcar_quote_confirm(f, (q->>'saleId')::int, jsonb_build_object('amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'requestKey', k || 'c'), 'zz731', false);
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v1;
    IF st <> 'SoldPendingDvla' OR (SELECT receiptnumber FROM genericsales WHERE genericsaleid = (q->>'saleId')::int) NOT LIKE 'VS-%'
       OR jsonb_array_length(spgenericcar_quotes(f, true)) <> n0 THEN RAISE EXCEPTION 'FAIL 3: car %, still listed %', st, jsonb_array_length(spgenericcar_quotes(f, true)); END IF;

    q := spgenericcar_sell(f, jsonb_build_object('quotation', true, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v2, 'price', 31000)),
           'buyer', jsonb_build_object('name', 'ZZ731 Buyer'), 'requestKey', k || 'q2'), 'zz731', true);
    PERFORM spgenericcar_quote_cancel(f, (q->>'saleId')::int, 'Buyer went elsewhere', 'zz731');
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v2;
    IF st <> 'Available' OR jsonb_array_length(spgenericcar_quotes(f, true)) <> n0 THEN RAISE EXCEPTION 'FAIL 4: car %', st; END IF;
    RAISE EXCEPTION 'RESULT (rolled back): 4/4 passed';
END
$t$;
