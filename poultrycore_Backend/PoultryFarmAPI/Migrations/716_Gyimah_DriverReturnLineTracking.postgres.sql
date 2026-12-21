-- 716 (Gyimah): line tracking reads for driver returns (kind 'driver-return': which items / batches came back),
-- and order lines show how much of each chosen batch is held for the order.

CREATE OR REPLACE FUNCTION public.spgenericinventory_linetracking(p_farmid text, p_kind text, p_parentid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'lineId', l.lineid, 'productId', l.productid,
               'method', public.fngenericinventory_method(p_farmid, l.productid),
               'tracking', COALESCE((
                   SELECT jsonb_agg(CASE WHEN x->>'unitId' IS NOT NULL
                                         THEN jsonb_build_object('unitId', (x->>'unitId')::int, 'quantity', 1,
                                                                 'identifier', public.fngenericinventory_unitlabel((x->>'unitId')::int),
                                                                 'reserved', EXISTS (SELECT 1 FROM genericinventoryreservations r
                                                                                     WHERE r.genericunitid = (x->>'unitId')::int AND r.status = 'Active'
                                                                                       AND p_kind = 'order' AND r.genericcustomerorderitemid = l.lineid))
                                         ELSE jsonb_build_object('batchId', (x->>'batchId')::int, 'quantity', (x->>'quantity')::numeric,
                                                                 'label', public.fngenericinventory_batchlabel((x->>'batchId')::int),
                                                                 'reserved', COALESCE((SELECT SUM(r.reservedquantity - r.releasedquantity)   -- 716: held for the order
                                                                                       FROM genericinventoryreservations r
                                                                                       WHERE p_kind = 'order' AND r.genericcustomerorderitemid = l.lineid
                                                                                         AND r.genericbatchid = (x->>'batchId')::int AND r.status = 'Active'), 0)) END)
                   FROM jsonb_array_elements(l.draft) x), '[]'::jsonb)) ORDER BY l.lineid), '[]'::jsonb)
    FROM (
        SELECT oi.genericcustomerorderitemid AS lineid, oi.genericproductid AS productid, oi.trackingdraft AS draft
        FROM genericcustomerorderitems oi JOIN genericcustomerorders o ON o.genericcustomerorderid = oi.genericcustomerorderid
        WHERE p_kind = 'order' AND oi.genericcustomerorderid = p_parentid AND lower(o.farmid) = lower(p_farmid)
        UNION ALL
        SELECT li.genericvehicleloadingitemid, li.genericproductid, li.trackingdraft
        FROM genericvehicleloadingitems li
        WHERE p_kind = 'loading' AND li.genericvehicleloadingid = p_parentid AND li.farmid = p_farmid
        UNION ALL
        SELECT ui.genericinternalusageitemid, ui.genericproductid, ui.trackingdraft
        FROM genericinternalusageitems ui JOIN genericinternalusage h ON h.genericinternalusageid = ui.genericinternalusageid
        WHERE p_kind = 'internal-use' AND ui.genericinternalusageid = p_parentid AND h.farmid = p_farmid
        UNION ALL   -- 716: driver return lines -- what came back
        SELECT ri.genericdriverreturnitemid, ri.genericproductid, ri.trackingdraft
        FROM genericdriverreturnitems ri JOIN genericdriverreturns dr ON dr.genericdriverreturnid = ri.genericdriverreturnid
        WHERE p_kind = 'driver-return' AND ri.genericdriverreturnid = p_parentid AND lower(dr.farmid) = lower(p_farmid)
    ) l
    WHERE l.productid IS NOT NULL AND public.fngenericinventory_method(p_farmid, l.productid) <> 'Quantity';
$function$;
