-- 738: The Inventory balance report counts every stock movement.
-- "Other" listed four movement types, so reversed purchases, goods returned to a supplier and delivery loads were left
-- out and the closing quantity was too high (a reversed duplicate car still counted as 1 in stock). "Other" is now
-- every movement that has no column of its own. Idempotent. Only this report changes.
DO $m$
DECLARE v text; o text := $o$m.movementtype IN ('TransferIn','TransferOut','Reversal','OpeningStock')) AS other$o$;
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'spgenericreport_inventorybalance';
    IF v IS NULL THEN RAISE EXCEPTION '738: spgenericreport_inventorybalance not found'; END IF;
    IF position('-- 738' IN v) > 0 THEN RETURN; END IF;
    IF position(o IN v) = 0 THEN RAISE EXCEPTION '738: the report is not the expected one'; END IF;
    EXECUTE replace(v, o, $n$m.movementtype NOT IN ('PurchaseIn','Production','ReturnIn','SaleOut','InternalUseOut','DamageOut','ExpiredOut','AdjustmentIn','AdjustmentOut')) AS other   -- 738$n$);
END $m$;
