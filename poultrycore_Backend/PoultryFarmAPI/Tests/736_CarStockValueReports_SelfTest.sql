-- 736 self-test. Run inside BEGIN ... ROLLBACK after migration 736. No car event may add an unexplained amount to the balance sheet.
DO $t$
DECLARE f text; f2 text; r record; base numeric; s0 numeric; a jsonb; v int[]; sale jsonb; k text := 'zz736-' || txid_current(); n int := 0;
BEGIN
    SELECT s2.farmid INTO f FROM genericcarsettings s2 WHERE EXISTS (SELECT 1 FROM genericcashaccounts c WHERE c.farmid = s2.farmid AND c.isactive)
       AND EXISTS (SELECT 1 FROM genericmodulesettings m WHERE m.farmid = s2.farmid) ORDER BY s2.farmid DESC LIMIT 1;
    UPDATE genericcarsettings SET allowpartialpayments = true, vinstrict = false WHERE farmid = f;
    base := (spgenericreport_balancesheet(f)::jsonb->>'unexplained')::numeric;
    SELECT totalcostvalue INTO s0 FROM spgenericreport_inventoryvalue_rs2(f);

    a := spgenericcar_acquire(f, jsonb_build_object('supplier', jsonb_build_object('name', 'ZZ736 Supplier'), 'amountPaid', 0, 'requestKey', k || 'a',
           'vehicles', (SELECT jsonb_agg(jsonb_build_object('vin', 'ZZ736VAL0000000' || lpad(i::text, 2, '0'), 'cost', 20000, 'stage', 'Available', 'model', jsonb_build_object('make', 'ZZ736', 'model', 'Value', 'year', 2020),
                         'condition', 'GhanaUsed', 'acquisition', 'LocalPurchase')) FROM generate_series(1, 3) i)), 'zz736');
    SELECT array_agg((y->>'vehicleId')::int ORDER BY y->>'vin') INTO v FROM jsonb_array_elements(a->'vehicles') y;
    IF (SELECT totalcostvalue FROM spgenericreport_inventoryvalue_rs2(f)) - s0 <> 60000 THEN RAISE EXCEPTION 'FAIL 1 stock value after buying'; END IF;
    IF (spgenericreport_balancesheet(f)::jsonb->>'unexplained')::numeric <> base THEN RAISE EXCEPTION 'FAIL 1b unexplained after buying: % was %', spgenericreport_balancesheet(f)::jsonb->>'unexplained', base; END IF;
    n := n + 1;

    PERFORM spgenericinventorycostcategory_ensure(f);
    PERFORM spgenericinventorycost_post(f, jsonb_build_object('costDate', fncompany_businessdate(f), 'categoryId', (SELECT categoryid FROM genericinventorycostcategories WHERE farmid = f AND name = 'Shipping & Freight'),
        'supplierId', (SELECT genericsupplierid FROM genericpurchases WHERE genericpurchaseid = (a->>'purchaseId')::int), 'amount', 1000, 'allocationMethod', 'EqualPerTarget',
        'targets', jsonb_build_array(jsonb_build_object('type', 'Unit', 'unitId', (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v[1])))), 'zz736');
    IF (SELECT totalcostvalue FROM spgenericreport_inventoryvalue_rs2(f)) - s0 <> 61000 THEN RAISE EXCEPTION 'FAIL 2 stock value with a cost'; END IF;
    IF (spgenericreport_balancesheet(f)::jsonb->>'unexplained')::numeric <> base THEN RAISE EXCEPTION 'FAIL 2b unexplained after a cost'; END IF;
    n := n + 1;

    sale := spgenericcar_sell(f, jsonb_build_object('buyer', jsonb_build_object('name', 'ZZ736 Buyer'), 'requestKey', k || 's', 'vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v[1], 'price', 30000, 'taxMode', 'OverrideRate', 'taxRate', 0))), 'zz736', true);
    IF (SELECT totalcostvalue FROM spgenericreport_inventoryvalue_rs2(f)) - s0 <> 40000 THEN RAISE EXCEPTION 'FAIL 3 stock value after the sale'; END IF;
    IF (spgenericreport_balancesheet(f)::jsonb->>'unexplained')::numeric <> base THEN RAISE EXCEPTION 'FAIL 3b unexplained after the sale'; END IF;
    n := n + 1;

    PERFORM spgenericcar_customerreturn(f, v[1], jsonb_build_object('reason', 'test'), 'zz736');
    IF (SELECT totalcostvalue FROM spgenericreport_inventoryvalue_rs2(f)) - s0 <> 61000 THEN RAISE EXCEPTION 'FAIL 4 stock value after the car came back'; END IF;
    IF (spgenericreport_balancesheet(f)::jsonb->>'unexplained')::numeric <> base THEN RAISE EXCEPTION 'FAIL 4b unexplained after the return: % was %', spgenericreport_balancesheet(f)::jsonb->>'unexplained', base; END IF;
    n := n + 1;

    -- the report by category adds up to the total, and companies without cars keep their figure
    IF (SELECT sum(totalcostvalue) FROM spgenericreport_inventoryvalue_rs1(f)) <> (SELECT totalcostvalue FROM spgenericreport_inventoryvalue_rs2(f)) THEN RAISE EXCEPTION 'FAIL 5 rs1 and rs2'; END IF;
    FOR r IN SELECT p.farmid, sum(p.currentstock * p.costprice) val FROM genericproducts p WHERE NOT p.isdeleted AND p.trackinventory
              AND NOT EXISTS (SELECT 1 FROM genericcarmodels m WHERE m.farmid = p.farmid) GROUP BY 1 LOOP
        IF (SELECT totalcostvalue FROM spgenericreport_inventoryvalue_rs2(r.farmid)) IS DISTINCT FROM r.val THEN RAISE EXCEPTION 'FAIL 5b % changed', r.farmid; END IF;
    END LOOP;
    n := n + 1;
    RAISE EXCEPTION 'RESULT (rolled back): %/5 passed', n;
END $t$;
