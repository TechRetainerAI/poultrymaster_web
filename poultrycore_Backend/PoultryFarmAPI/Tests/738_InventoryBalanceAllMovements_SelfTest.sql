-- 738 self-test. Run inside BEGIN ... ROLLBACK after migration 738. Closing stock = the item's stock, for every item of every company.
DO $t$
DECLARE r record; n int := 0; k int; c int := 0;
BEGIN
    FOR r IN SELECT DISTINCT farmid FROM genericproducts WHERE NOT isdeleted AND trackinventory LOOP
        IF EXISTS (SELECT 1 FROM spgenericreport_inventorybalance(r.farmid, '2000-01-01', '2099-01-01') b JOIN genericproducts p ON p.genericproductid = b."GenericProductId"
                   WHERE b."ClosingQty" IS DISTINCT FROM COALESCE(p.currentstock, 0)) THEN RAISE EXCEPTION 'FAIL closing stock %', r.farmid; END IF;
        IF EXISTS (SELECT 1 FROM spgenericreport_inventorybalance(r.farmid, '2000-01-01', '2099-01-01') b JOIN fngenericcar_modelcosts(r.farmid) m ON m.genericproductid = b."GenericProductId"
                   WHERE b."InventoryValue" <> m.heldvalue) THEN RAISE EXCEPTION 'FAIL car value %', r.farmid; END IF;
        SELECT count(*) INTO k FROM spgenericreport_inventorybalance(r.farmid, '2000-01-01', '2099-01-01'); n := n + k; c := c + 1;
    END LOOP;
    RAISE EXCEPTION 'RESULT (rolled back): passed, % items in % companies', n, c;
END $t$;
