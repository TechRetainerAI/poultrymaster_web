-- 733 self-test: tax-inclusive car lines without a sale-level flag. Run inside BEGIN ... ROLLBACK.
--  1 two cars at 30,000 with 15% included -> sale 60,000, tax 7,826.09 (or .08 by rounding), nothing left owing
--  2 two cars at 30,000 with 15% on top -> sale 69,000, tax 9,000
--  3 a mix of included and on-top lines is refused
DO $t$
DECLARE f text; acc int; a jsonb; s jsonb; v int[]; ok boolean := false; k text := 'zz733-' || txid_current(); rw record;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive) ORDER BY s2.farmid LIMIT 1;
    SELECT genericcashaccountid INTO acc FROM genericcashaccounts WHERE farmid = f AND isactive ORDER BY genericcashaccountid LIMIT 1;
    INSERT INTO genericcompanytaxsettings (farmid, taxenabled, taxregistered, defaultpricingmethod, defaultrecoverability) VALUES (f, true, true, 'TaxExclusive', 'FullyRecoverable') ON CONFLICT DO NOTHING;
    UPDATE genericcompanytaxsettings SET taxenabled = true, taxregistered = true, defaultpricingmethod = 'TaxExclusive' WHERE lower(farmid) = lower(f);
    UPDATE genericmodulesettings SET enabletax = true WHERE farmid = f;
    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ733 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ733TAX00000000' || i, 'cost', 20000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ733', 'model', 'Taxer', 'year', 2020),
                         'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM generate_series(1, 6) i)), 'zz733');
    SELECT array_agg((e->>'vehicleId')::int ORDER BY e->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') e;

    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ733 In'), 'amountPaid', 60000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'requestKey', k || 's1',
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[1], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', true),
                                         jsonb_build_object('vehicleId', v[2], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', true))), 'zz733', true);
    SELECT totalamount, taxamount, balance INTO rw FROM genericsales WHERE genericsaleid = (s->>'saleId')::int;
    IF rw.totalamount <> 60000 OR rw.taxamount NOT BETWEEN 7826.07 AND 7826.10 OR rw.balance <> 0 THEN RAISE EXCEPTION 'FAIL 1: total %, tax %, owed %', rw.totalamount, rw.taxamount, rw.balance; END IF;

    s := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ733 Out'), 'amountPaid', 69000, 'paymentMethod', 'Cash', 'cashAccountId', acc, 'requestKey', k || 's2',
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[3], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', false),
                                         jsonb_build_object('vehicleId', v[4], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', false))), 'zz733', true);
    SELECT totalamount, taxamount, balance INTO rw FROM genericsales WHERE genericsaleid = (s->>'saleId')::int;
    IF rw.totalamount <> 69000 OR rw.taxamount <> 9000 OR rw.balance <> 0 THEN RAISE EXCEPTION 'FAIL 2: total %, tax %, owed %', rw.totalamount, rw.taxamount, rw.balance; END IF;

    BEGIN
        PERFORM spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ733 Mix'), 'requestKey', k || 's3',
           'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[5], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', true),
                                         jsonb_build_object('vehicleId', v[6], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 15, 'taxInclusive', false))), 'zz733', true);
    EXCEPTION WHEN raise_exception THEN ok := SQLERRM LIKE 'CarSell:%separate sales%';
    END;
    IF NOT ok THEN RAISE EXCEPTION 'FAIL 3: a mixed sale was not refused'; END IF;
    RAISE EXCEPTION 'RESULT (rolled back): 3/3 passed';
END
$t$;
