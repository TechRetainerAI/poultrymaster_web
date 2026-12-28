-- 752 self-test. Run inside BEGIN ... ROLLBACK after migration 752. Reads only.
DO $t$
DECLARE r record; a numeric; b numeric; c numeric; d numeric; n int := 0;
BEGIN
    FOR r IN SELECT DISTINCT p.farmid FROM genericproducts p WHERE NOT p.isdeleted AND p.trackinventory LOOP
        -- what is really held, worked out here on its own
        SELECT COALESCE(sum(CASE WHEN EXISTS (SELECT 1 FROM genericcarmodels m WHERE m.genericproductid = p.genericproductid AND m.farmid = p.farmid)
                   THEN (SELECT COALESCE(sum(l.deferredremainingcost), 0) FROM genericcostlayers l WHERE l.genericproductid = p.genericproductid AND l.farmid = p.farmid AND l.remainingquantity > 0)
                   ELSE (SELECT COALESCE(sum(l.remainingcost), 0) + GREATEST(p.currentstock - COALESCE(sum(l.remainingquantity), 0), 0) * p.costprice
                         FROM genericcostlayers l WHERE l.genericproductid = p.genericproductid AND l.farmid = p.farmid AND l.remainingquantity > 0) END), 0)
        INTO a FROM genericproducts p WHERE p.farmid = r.farmid AND NOT p.isdeleted AND p.trackinventory AND p.currentstock >= 0;
        CONTINUE WHEN EXISTS (SELECT 1 FROM genericproducts p WHERE p.farmid = r.farmid AND NOT p.isdeleted AND p.trackinventory AND p.currentstock < 0);
        SELECT totalcostvalue INTO b FROM spgenericreport_inventoryvalue_rs2(r.farmid);
        SELECT COALESCE(sum(totalcostvalue), 0) INTO c FROM spgenericreport_inventoryvalue_rs1(r.farmid);
        SELECT inventoryvalue INTO d FROM spgenericreport_dashboard_rs1(r.farmid);
        IF abs(a - b) > 0.01 OR abs(a - c) > 0.01 OR abs(a - d) > 0.01 THEN RAISE EXCEPTION 'FAIL % held % rs2 % rs1 % dashboard %', r.farmid, a, b, c, d; END IF;
        SELECT (x->>'amount')::numeric INTO d FROM jsonb_array_elements(spgenericreport_balancesheet(r.farmid)->'assets') x WHERE x->>'key' = 'stock';
        IF abs(a - d) > 0.01 THEN RAISE EXCEPTION 'FAIL % balance sheet % held %', r.farmid, d, a; END IF;
        -- the Inventory balance report agrees for every item whose movements add up to its stock
        IF EXISTS (SELECT 1 FROM spgenericreport_inventorybalance(r.farmid, DATE '1900-01-01', DATE '2999-01-01') i
                   JOIN fngenericproduct_modelcosts(r.farmid) m ON m.genericproductid = i."GenericProductId"
                   WHERE i."ClosingQty" = m.heldqty AND m.heldqty > 0 AND abs(i."InventoryValue" - m.heldvalue) > 0.01) THEN RAISE EXCEPTION 'FAIL % inventory balance', r.farmid; END IF;
        n := n + 1;
    END LOOP;
    IF n = 0 THEN RAISE EXCEPTION 'FAIL no company checked'; END IF;
    RAISE NOTICE '752 self-test PASSED for % companies', n;
END $t$;
