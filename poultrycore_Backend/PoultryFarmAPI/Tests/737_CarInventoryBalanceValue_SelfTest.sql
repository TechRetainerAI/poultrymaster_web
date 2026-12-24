-- 737 self-test. Run inside BEGIN ... ROLLBACK after migration 737.
DO $t$
DECLARE r record; x record; n int := 0; m int := 0;
BEGIN
    FOR r IN SELECT DISTINCT farmid FROM genericcarmodels LOOP
        -- 1 cars: the same value as the cost held in stock
        FOR x IN SELECT b."ProductName" AS nm, b."InventoryValue" AS val, b."ClosingQty" AS q, c.* FROM spgenericreport_inventorybalance(r.farmid, '2000-01-01', '2099-01-01') b
                 JOIN fngenericcar_modelcosts(r.farmid) c ON c.genericproductid = b."GenericProductId" LOOP
            IF x.q = x.heldqty AND x.val <> x.heldvalue THEN RAISE EXCEPTION 'FAIL 1 %: % is not %', x.nm, x.val, x.heldvalue; END IF;
            IF x.q <> x.heldqty THEN RAISE NOTICE 'quantity differs % %: % and %', r.farmid, x.nm, x.q, x.heldqty; END IF;
            n := n + 1;
        END LOOP;
    END LOOP;
    -- 2 every other item, in every company: still quantity x cost price
    FOR r IN SELECT DISTINCT farmid FROM genericproducts WHERE NOT isdeleted AND trackinventory LOOP
        IF EXISTS (SELECT 1 FROM spgenericreport_inventorybalance(r.farmid, '2000-01-01', '2099-01-01') b JOIN genericproducts p ON p.genericproductid = b."GenericProductId"
                   WHERE NOT EXISTS (SELECT 1 FROM genericcarmodels c WHERE c.genericproductid = p.genericproductid)
                     AND (b."InventoryValue" IS DISTINCT FROM b."ClosingQty" * p.costprice OR b."UnitCost" IS DISTINCT FROM p.costprice)) THEN RAISE EXCEPTION 'FAIL 2 %', r.farmid; END IF;
        m := m + 1;
    END LOOP;
    RAISE EXCEPTION 'RESULT (rolled back): passed, % car models, % companies', n, m;
END $t$;
