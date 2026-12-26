-- 732 self-test: a car quotation can only be confirmed on the Car Sales Counter. Run inside BEGIN ... ROLLBACK.
--  1 approving it from the Generic Sales path is refused, and nothing is sold
--  2 cancelling it from the Generic Sales path voids the car quotation too
--  3 confirming it on the counter still works
--  (ordinary Generic sales: covered by the 705 and 727 regression run)
DO $t$
DECLARE f text; acc int; a jsonb; q jsonb; v1 int; v2 int; st text; k text := 'zz732-' || txid_current(); ok boolean := false;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive) ORDER BY s2.farmid LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY genericcashaccountid LIMIT 1;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ732 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', jsonb_build_array(
             jsonb_build_object('vin', 'ZZ732QTE000000001', 'cost', 20000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ732', 'model', 'Guard', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase'),
             jsonb_build_object('vin', 'ZZ732QTE000000002', 'cost', 21000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ732', 'model', 'Guard', 'year', 2020), 'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase'))), 'zz732');
    v1 := (a->'vehicles'->0->>'vehicleId')::int; v2 := (a->'vehicles'->1->>'vehicleId')::int;

    q := spgenericcar_sell(f, jsonb_build_object('quotation', true, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v1, 'price', 30000)), 'buyer', jsonb_build_object('name', 'ZZ732 Buyer'), 'requestKey', k || 'q1'), 'zz732', true);
    BEGIN
        PERFORM spgenericsale_approve((q->>'saleId')::int, f, 'zz732');
    EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'CarQuote:%Car Sales Counter%';
    END;
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v1;
    IF NOT ok OR st <> 'Available' THEN RAISE EXCEPTION 'FAIL 1: refused %, car %', ok, st; END IF;

    PERFORM spgenericcar_quote_confirm(f, (q->>'saleId')::int, jsonb_build_object('amountPaid', 30000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'requestKey', k || 'c'), 'zz732', false);
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v1;
    IF st <> 'SoldPendingDvla' OR NOT EXISTS (SELECT 1 FROM genericcarsales WHERE genericsaleid = (q->>'saleId')::int AND status = 'Active') THEN RAISE EXCEPTION 'FAIL 3: car %', st; END IF;

    q := spgenericcar_sell(f, jsonb_build_object('quotation', true, 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v2, 'price', 31000)), 'buyer', jsonb_build_object('name', 'ZZ732 Buyer'), 'requestKey', k || 'q2'), 'zz732', true);
    PERFORM spgenericsale_cancel((q->>'saleId')::int, f, 'zz732', 'Not taken');
    IF EXISTS (SELECT 1 FROM genericcarsales WHERE genericsaleid = (q->>'saleId')::int AND status = 'Quote') OR jsonb_array_length(spgenericcar_quotes(f, true)) > 0 AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(spgenericcar_quotes(f, true)) e WHERE (e->>'saleId')::int = (q->>'saleId')::int) THEN RAISE EXCEPTION 'FAIL 2: quotation still open'; END IF;
    SELECT status INTO st FROM genericcarvehicles WHERE genericcarvehicleid = v2;
    IF st <> 'Available' THEN RAISE EXCEPTION 'FAIL 2: car %', st; END IF;
    RAISE EXCEPTION 'RESULT (rolled back): 3/3 passed (ordinary sales covered by the 727 acceptance tests)';
END
$t$;
