-- 707 (Gyimah): Advanced inventory tracking, stage 5 -- orders, deliveries, internal use, production.
--
-- Orders: an order line may name the exact items it is for (genericcustomerorderitems.trackingdraft,
--   [{"unitId":7}] ...). Confirming the order reserves those items: one reservation row per item
--   (genericinventoryreservations.genericunitid) and the item shows "Reserved". A reserved item can
--   only leave stock for that order (its sale, or a vehicle carrying the order). Cancelling / closing
--   the order, or taking the item off the line, releases it. Batch items keep quantity reservations.
-- Deliveries: loading a vehicle takes out the batches / items named on the loading line
--   (genericvehicleloadingitems.trackingdraft), else items reserved for the run's orders first, then
--   the oldest; batches follow FEFO / receipt order. Items on a vehicle are "Loaded". Put-back
--   restores exactly what was taken, and the delivery sale sells exactly what came back for it.
-- Internal use: items name their batches / items (genericinternalusageitems.trackingdraft); a batch
--   item without a choice follows FEFO; a serialized item must be named.
-- Production: the output goes into a batch named by the record's batch number (or an automatic
--   reference). Serialized output is entered with Stock Movements, not production records.

ALTER TABLE genericinventoryreservations ADD COLUMN IF NOT EXISTS genericbatchid integer REFERENCES genericinventorybatches(genericinventorybatchid);
ALTER TABLE genericinventoryreservations ADD COLUMN IF NOT EXISTS genericunitid  integer REFERENCES genericinventoryunits(genericinventoryunitid);
CREATE INDEX IF NOT EXISTS ix_genericinventoryreservations_unit ON genericinventoryreservations (genericunitid) WHERE genericunitid IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventoryreservations_activeunit
    ON genericinventoryreservations (genericunitid) WHERE genericunitid IS NOT NULL AND status = 'Active';
ALTER TABLE genericcustomerorderitems  ADD COLUMN IF NOT EXISTS trackingdraft jsonb;
ALTER TABLE genericvehicleloadingitems ADD COLUMN IF NOT EXISTS trackingdraft jsonb;
ALTER TABLE genericinternalusageitems  ADD COLUMN IF NOT EXISTS trackingdraft jsonb;

-- ─── the batches / items an out-movement takes when nobody chose ───────────
-- Serial: preferred items, then items reserved for one of p_orders, then the oldest available.
-- Batch: FEFO / receipt order (fngenericinventory_batchpick). Raises TrackingShort when short.
CREATE OR REPLACE FUNCTION public.fngenericinventory_autotrack(
    p_farmid text, p_productid integer, p_qty numeric, p_scopekind text, p_projectid integer, p_fallback boolean,
    p_orders integer[], p_prefer jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_method text := public.fngenericinventory_method(p_farmid, p_productid);
    v_out    jsonb;
    v_name   text;
    v_have   numeric;
BEGIN
    IF v_method = 'Quantity' OR COALESCE(p_qty, 0) <= 0 THEN RETURN NULL; END IF;
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_productid;
    IF v_method = 'Batch' THEN
        v_out := public.fngenericinventory_batchpick(p_farmid, p_productid, p_qty, p_scopekind, p_projectid, COALESCE(p_fallback, false));
        SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) INTO v_have FROM jsonb_array_elements(v_out) x;
        IF v_have < p_qty - 0.0005 THEN
            RAISE EXCEPTION 'TrackingShort: % has only % available in usable batches; % needed.', v_name,
                trim(to_char(v_have, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        RETURN (SELECT jsonb_agg(jsonb_build_object('batchId', (x->>'batchId')::int, 'quantity', (x->>'quantity')::numeric)) FROM jsonb_array_elements(v_out) x);
    END IF;
    IF p_qty <> trunc(p_qty) THEN
        RAISE EXCEPTION 'TrackingInvalid: % is tracked item by item; the quantity must be a whole number.', v_name USING ERRCODE = 'P0001';
    END IF;
    SELECT jsonb_agg(jsonb_build_object('unitId', t.uid, 'quantity', 1) ORDER BY t.rk, t.acq, t.uid), COUNT(*)
    INTO   v_out, v_have
    FROM (
        SELECT u.genericinventoryunitid AS uid, MIN(l.acquisitiondate) AS acq,
               CASE WHEN p_prefer IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_prefer) x
                                                          WHERE NULLIF(x->>'unitId', '')::int = u.genericinventoryunitid) THEN 0
                    WHEN u.availability = 'Reserved' THEN 1 ELSE 2 END AS rk
        FROM   genericinventoryunits u
        JOIN   genericcostlayers l ON l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0
        WHERE  u.farmid = p_farmid AND u.genericproductid = p_productid
          AND  u.ownership = 'Owned' AND u.physical = 'InStock'
          AND  (u.availability = 'Available'
                OR (u.availability = 'Reserved' AND EXISTS (
                        SELECT 1 FROM genericinventoryreservations r
                        WHERE r.genericunitid = u.genericinventoryunitid AND r.status = 'Active'
                          AND r.genericcustomerorderid = ANY (COALESCE(p_orders, '{}'::int[])))))
          AND  (p_scopekind IS NULL OR p_fallback
                OR (l.scopekind = p_scopekind AND l.genericprojectid IS NOT DISTINCT FROM p_projectid))
        GROUP  BY u.genericinventoryunitid, u.availability
        ORDER  BY 3, 2, 1
        LIMIT  p_qty::int
    ) t;
    IF COALESCE(v_have, 0) < p_qty THEN
        RAISE EXCEPTION 'TrackingShort: Only % item(s) of % are available; % needed.', COALESCE(v_have, 0), v_name,
            trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    RETURN v_out;
END $$;

-- ─── a reserved item leaves stock only for its own order ───────────────────
CREATE OR REPLACE FUNCTION public.fngenericinventory_reservationallows(p_m genericstockmovements, p_unitid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM genericinventoryreservations r
        WHERE r.genericunitid = p_unitid AND r.status = 'Active'
          AND (   (p_m.referencetype = 'Sale' AND r.genericcustomerorderid =
                       (SELECT s.genericcustomerorderid FROM genericsales s WHERE s.genericsaleid = p_m.referenceid))
               OR (p_m.referencetype = 'VehicleLoading' AND r.genericcustomerorderid IN
                       (SELECT a.genericcustomerorderid FROM genericdeliveryassignments a WHERE a.genericvehicleloadingid = p_m.referenceid))))
       -- the order the item is reserved for no longer wants it (closed): not a block
       OR NOT EXISTS (SELECT 1 FROM genericinventoryreservations r WHERE r.genericunitid = p_unitid AND r.status = 'Active');
$$;

-- ─── named items on order lines: reserve / release them ────────────────────
CREATE OR REPLACE FUNCTION public.fngenericorder_syncunitreservations(p_farmid text, p_orderid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_o    record;
    v_i    record;
    v_u    record;
    v_live boolean;
    v_cap  numeric;
    v_have integer;
    v_q    record;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid);
    IF v_o IS NULL THEN RETURN; END IF;
    v_live := v_o.orderstatus NOT IN ('Draft', 'Cancelled', 'Closed', 'Fulfilled');

    -- release item reservations the order no longer asks for
    FOR v_u IN
        SELECT r.genericinventoryreservationid AS rid, r.genericunitid AS uid
        FROM   genericinventoryreservations r
        JOIN   genericcustomerorderitems oi ON oi.genericcustomerorderitemid = r.genericcustomerorderitemid
        WHERE  r.genericcustomerorderid = p_orderid AND r.status = 'Active' AND r.genericunitid IS NOT NULL
          AND  (NOT v_live
                OR GREATEST(oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity, 0) = 0
                OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(oi.trackingdraft, '[]'::jsonb)) x
                               WHERE NULLIF(x->>'unitId', '')::int = r.genericunitid))
        FOR UPDATE OF r
    LOOP
        UPDATE genericinventoryreservations SET releasedquantity = reservedquantity, status = 'Released', releasedat = now()
        WHERE genericinventoryreservationid = v_u.rid;
        UPDATE genericinventoryunits SET availability = 'Available', updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericinventoryunitid = v_u.uid AND availability = 'Reserved';
    END LOOP;
    IF NOT v_live THEN RETURN; END IF;

    FOR v_i IN
        SELECT oi.* FROM genericcustomerorderitems oi
        WHERE oi.genericcustomerorderid = p_orderid AND oi.genericproductid IS NOT NULL
          AND jsonb_typeof(oi.trackingdraft) = 'array' AND jsonb_array_length(oi.trackingdraft) > 0
          AND public.fngenericinventory_method(p_farmid, oi.genericproductid) = 'Serial'
    LOOP
        v_cap := GREATEST(v_i.orderedquantity - v_i.fulfilledquantity - v_i.cancelledquantity - v_i.assignedquantity, 0)
                 * COALESCE(NULLIF(v_i.unitfactor, 0), 1);
        SELECT COUNT(*) INTO v_have FROM genericinventoryreservations r
        WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active' AND r.genericunitid IS NOT NULL;
        FOR v_u IN
            SELECT u.* FROM jsonb_array_elements(v_i.trackingdraft) x
            JOIN   genericinventoryunits u ON u.genericinventoryunitid = NULLIF(x->>'unitId', '')::int
            WHERE  NOT EXISTS (SELECT 1 FROM genericinventoryreservations r
                               WHERE r.genericunitid = u.genericinventoryunitid AND r.status = 'Active'
                                 AND r.genericcustomerorderitemid = v_i.genericcustomerorderitemid)
            ORDER  BY u.genericinventoryunitid
        LOOP
            EXIT WHEN v_have >= v_cap;
            PERFORM 1 FROM genericinventoryunits WHERE genericinventoryunitid = v_u.genericinventoryunitid FOR UPDATE;
            IF v_u.genericproductid <> v_i.genericproductid OR v_u.farmid <> v_o.farmid THEN
                RAISE EXCEPTION 'TrackingInvalid: % is not this order line''s item.', public.fngenericinventory_unitlabel(v_u.genericinventoryunitid)
                    USING ERRCODE = 'P0001';
            END IF;
            IF v_u.ownership <> 'Owned' OR v_u.physical <> 'InStock' THEN
                RAISE EXCEPTION 'TrackingShort: % is not in stock, so it cannot be reserved.', public.fngenericinventory_unitlabel(v_u.genericinventoryunitid)
                    USING ERRCODE = 'P0001';
            END IF;
            IF v_u.availability = 'Unavailable' THEN
                RAISE EXCEPTION 'TrackingBlocked: % is marked unavailable (%).', public.fngenericinventory_unitlabel(v_u.genericinventoryunitid),
                    COALESCE(v_u.unavailablereason, 'not saleable') USING ERRCODE = 'P0001';
            END IF;
            IF v_u.availability = 'Reserved' THEN
                RAISE EXCEPTION 'TrackingReserved: % is already reserved for another order.', public.fngenericinventory_unitlabel(v_u.genericinventoryunitid)
                    USING ERRCODE = 'P0001';
            END IF;
            -- the item takes the place of one unit of the line's quantity reservation (if any)
            SELECT r.genericinventoryreservationid AS rid INTO v_q FROM genericinventoryreservations r
            WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active' AND r.genericunitid IS NULL
              AND r.reservedquantity - r.releasedquantity >= 1 - 0.0000005
            ORDER BY r.genericinventoryreservationid DESC LIMIT 1 FOR UPDATE;
            IF FOUND THEN
                UPDATE genericinventoryreservations
                SET releasedquantity = releasedquantity + 1,
                    status = CASE WHEN reservedquantity - (releasedquantity + 1) <= 0.0000005 THEN 'Released' ELSE 'Active' END,
                    releasedat = now()
                WHERE genericinventoryreservationid = v_q.rid;
            END IF;
            INSERT INTO genericinventoryreservations (farmid, genericcustomerorderid, genericcustomerorderitemid, genericproductid,
                                                      reservedquantity, genericprojectid, genericunitid)
            VALUES (v_o.farmid, p_orderid, v_i.genericcustomerorderitemid, v_i.genericproductid, 1, v_i.genericprojectid,
                    v_u.genericinventoryunitid);
            UPDATE genericinventoryunits SET availability = 'Reserved', updatedat = (now() AT TIME ZONE 'utc')
            WHERE genericinventoryunitid = v_u.genericinventoryunitid;
            v_have := v_have + 1;
        END LOOP;
    END LOOP;
END $$;

-- items whose every reservation has gone (released by the quantity sync, order fulfilled) are free again
CREATE OR REPLACE FUNCTION public.fngenericorder_freeunits(p_farmid text, p_orderid integer)
RETURNS void LANGUAGE sql AS $$
    UPDATE genericinventoryunits u SET availability = 'Available', updatedat = (now() AT TIME ZONE 'utc')
    WHERE u.availability = 'Reserved'
      AND u.genericinventoryunitid IN (SELECT r.genericunitid FROM genericinventoryreservations r
                                       WHERE r.genericcustomerorderid = p_orderid AND r.genericunitid IS NOT NULL)
      AND NOT EXISTS (SELECT 1 FROM genericinventoryreservations r WHERE r.genericunitid = u.genericinventoryunitid AND r.status = 'Active');
$$;

-- ─── order lines: keep / return the named items ────────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericorder_setlinetracking(p_farmid text, p_orderitemid integer, p_tracking jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_i record;
BEGIN
    SELECT oi.*, o.orderstatus INTO v_i FROM genericcustomerorderitems oi
    JOIN genericcustomerorders o ON o.genericcustomerorderid = oi.genericcustomerorderid
    WHERE oi.genericcustomerorderitemid = p_orderitemid AND lower(o.farmid) = lower(p_farmid)
    FOR UPDATE OF o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order line not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_i.orderstatus IN ('Cancelled', 'Closed', 'Fulfilled') THEN
        RAISE EXCEPTION 'This order is %: its items cannot be changed.', lower(v_i.orderstatus) USING ERRCODE = 'P0001';
    END IF;
    IF public.fngenericinventory_method(p_farmid, v_i.genericproductid) <> 'Serial' THEN
        RAISE EXCEPTION 'TrackingInvalid: Only individually tracked items are chosen on an order line.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(p_tracking) = 'array'
       AND jsonb_array_length(p_tracking) > v_i.orderedquantity * COALESCE(NULLIF(v_i.unitfactor, 0), 1) THEN
        RAISE EXCEPTION 'TrackingInvalid: More items chosen than the line orders.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericcustomerorderitems
    SET trackingdraft = CASE WHEN jsonb_typeof(p_tracking) = 'array' AND jsonb_array_length(p_tracking) > 0
                             THEN (SELECT jsonb_agg(jsonb_build_object('unitId', NULLIF(x->>'unitId', '')::int, 'quantity', 1))
                                   FROM jsonb_array_elements(p_tracking) x WHERE NULLIF(x->>'unitId', '') IS NOT NULL) END
    WHERE genericcustomerorderitemid = p_orderitemid;
    PERFORM public.fngenericorder_syncreservations(p_farmid, v_i.genericcustomerorderid, true);
    RETURN jsonb_build_object('orderItemId', p_orderitemid,
        'reserved', (SELECT COALESCE(jsonb_agg(jsonb_build_object('unitId', r.genericunitid,
                                                                  'label', public.fngenericinventory_unitlabel(r.genericunitid))), '[]'::jsonb)
                     FROM genericinventoryreservations r
                     WHERE r.genericcustomerorderitemid = p_orderitemid AND r.status = 'Active' AND r.genericunitid IS NOT NULL));
END $$;

-- ─── internal use and loading lines: keep the chosen batches / items ───────
CREATE OR REPLACE FUNCTION public.spgenericinternalusage_setlinetracking(p_farmid text, p_itemid integer, p_tracking jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE genericinternalusageitems i SET trackingdraft = CASE WHEN jsonb_typeof(p_tracking) = 'array' AND jsonb_array_length(p_tracking) > 0 THEN p_tracking END
    FROM genericinternalusage h
    WHERE i.genericinternalusageitemid = p_itemid AND h.genericinternalusageid = i.genericinternalusageid
      AND h.farmid = p_farmid AND COALESCE(h.status, 'Draft') <> 'Posted';
    IF NOT FOUND THEN RAISE EXCEPTION 'Internal use line not found, or already posted.' USING ERRCODE = 'P0001'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.spgenericvehicleloading_setlinetracking(p_farmid text, p_itemid integer, p_tracking jsonb)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    UPDATE genericvehicleloadingitems SET trackingdraft = CASE WHEN jsonb_typeof(p_tracking) = 'array' AND jsonb_array_length(p_tracking) > 0 THEN p_tracking END
    WHERE genericvehicleloadingitemid = p_itemid AND farmid = p_farmid AND transferoutmovementid IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Loading line not found, or already loaded.' USING ERRCODE = 'P0001'; END IF;
END $$;

-- ─── what a vehicle load takes ─────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fngenericdelivery_tracking(
    p_farmid text, p_loadingid integer, p_productid integer, p_projectid integer, p_qty numeric,
    p_scopekind text, p_scopeproject integer, p_fallback boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_method text := public.fngenericinventory_method(p_farmid, p_productid);
    v_draft  jsonb;
    v_sum    numeric;
    v_orders integer[];
BEGIN
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;
    SELECT jsonb_agg(x ORDER BY li.genericvehicleloadingitemid), SUM(COALESCE(NULLIF(x->>'quantity', '')::numeric, 1))
    INTO   v_draft, v_sum
    FROM   genericvehicleloadingitems li CROSS JOIN LATERAL jsonb_array_elements(li.trackingdraft) x
    WHERE  li.genericvehicleloadingid = p_loadingid AND li.genericproductid = p_productid
      AND  li.genericprojectid IS NOT DISTINCT FROM p_projectid AND jsonb_typeof(li.trackingdraft) = 'array'
      AND  (v_method = 'Batch' OR EXISTS (SELECT 1 FROM genericinventoryunits u
                                          WHERE u.genericinventoryunitid = NULLIF(x->>'unitId', '')::int AND u.physical = 'InStock'));
    IF v_method = 'Batch' AND v_draft IS NOT NULL AND ABS(v_sum - p_qty) <= 0.0005 THEN
        RETURN (SELECT jsonb_agg(jsonb_build_object('batchId', (x->>'batchId')::int, 'quantity', (x->>'quantity')::numeric)) FROM jsonb_array_elements(v_draft) x);
    END IF;
    SELECT array_agg(DISTINCT a.genericcustomerorderid) INTO v_orders
    FROM genericdeliveryassignments a WHERE a.genericvehicleloadingid = p_loadingid AND a.genericcustomerorderid IS NOT NULL;
    RETURN public.fngenericinventory_autotrack(p_farmid, p_productid, p_qty, p_scopekind, p_scopeproject, p_fallback,
                                               v_orders, CASE WHEN v_method = 'Serial' THEN v_draft END);
END $$;

-- ─── what an internal-use line takes ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fngenericinternalusage_tracking(p_farmid text, p_itemid integer, p_qty numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    i        genericinternalusageitems%ROWTYPE;
    v_method text;
    v_sum    numeric;
    v_name   text;
BEGIN
    SELECT * INTO i FROM genericinternalusageitems WHERE genericinternalusageitemid = p_itemid;
    v_method := public.fngenericinventory_method(p_farmid, i.genericproductid);
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = i.genericproductid;
    IF jsonb_typeof(i.trackingdraft) = 'array' AND jsonb_array_length(i.trackingdraft) > 0 THEN
        SELECT SUM(CASE WHEN v_method = 'Serial' THEN 1 ELSE NULLIF(x->>'quantity', '')::numeric END) INTO v_sum
        FROM jsonb_array_elements(i.trackingdraft) x;
        IF ABS(COALESCE(v_sum, 0) - p_qty) > 0.0005 THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — the batches / items chosen add up to %, the line uses %.', v_name,
                trim(to_char(COALESCE(v_sum, 0), 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        RETURN (SELECT jsonb_agg(CASE WHEN v_method = 'Serial' THEN jsonb_build_object('unitId', (x->>'unitId')::int, 'quantity', 1)
                                      ELSE jsonb_build_object('batchId', (x->>'batchId')::int, 'quantity', (x->>'quantity')::numeric) END)
                FROM jsonb_array_elements(i.trackingdraft) x);
    END IF;
    IF v_method = 'Serial' THEN
        RAISE EXCEPTION 'TrackingRequired: % is tracked item by item. Choose the items used on the internal use line.', v_name USING ERRCODE = 'P0001';
    END IF;
    RETURN public.fngenericinventory_autotrack(p_farmid, i.genericproductid, p_qty, NULL, NULL, true, NULL, NULL);
END $$;

-- ─── order reservations: named items ─
CREATE OR REPLACE FUNCTION public.fngenericorder_syncreservations(p_farmid text, p_orderid integer, p_allownew boolean)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_o RECORD; v_i RECORD; v_r RECORD;
    v_target NUMERIC; v_current NUMERIC; v_excess NUMERIC; v_take NUMERIC; v_free NUMERIC; v_add NUMERIC;
    v_reserve BOOLEAN;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid);
    IF v_o IS NULL THEN RETURN; END IF;
    SELECT COALESCE(s.reserveinventoryonconfirm, TRUE) INTO v_reserve
    FROM genericbusinesssettings s WHERE lower(s.farmid) = lower(p_farmid) ORDER BY s.genericbusinesssettingsid LIMIT 1;
    v_reserve := COALESCE(v_reserve, TRUE);

    FOR v_i IN
        SELECT oi.* FROM genericcustomerorderitems oi
        JOIN genericproducts p ON p.genericproductid = oi.genericproductid
        WHERE oi.genericcustomerorderid = p_orderid AND oi.itemtype = 'Product' AND oi.genericproductid IS NOT NULL
          AND p.trackinventory = TRUE
    LOOP
        v_target := CASE WHEN v_o.orderstatus IN ('Draft', 'Cancelled', 'Closed', 'Fulfilled') THEN 0
                         ELSE GREATEST(v_i.orderedquantity - v_i.fulfilledquantity - v_i.cancelledquantity - v_i.assignedquantity, 0)
                              * COALESCE(NULLIF(v_i.unitfactor, 0), 1) END;
        SELECT COALESCE(SUM(r.reservedquantity - r.releasedquantity), 0) INTO v_current
        FROM genericinventoryreservations r WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active';

        IF v_current > v_target + 0.0000005 THEN
            v_excess := v_current - v_target;
            FOR v_r IN SELECT * FROM genericinventoryreservations r
                       WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active'
                       ORDER BY r.genericinventoryreservationid DESC FOR UPDATE
            LOOP
                EXIT WHEN v_excess <= 0.0000005;
                v_take := LEAST(v_excess, v_r.reservedquantity - v_r.releasedquantity);
                UPDATE genericinventoryreservations SET
                    releasedquantity = releasedquantity + v_take,
                    status = CASE WHEN reservedquantity - (releasedquantity + v_take) <= 0.0000005 THEN 'Released' ELSE 'Active' END,
                    releasedat = now()
                WHERE genericinventoryreservationid = v_r.genericinventoryreservationid;
                v_excess := v_excess - v_take;
            END LOOP;
        ELSIF p_allownew AND v_reserve AND v_target > v_current + 0.0000005 THEN
            -- the product row is the lock loading and other orders take too
            PERFORM 1 FROM genericproducts p WHERE p.genericproductid = v_i.genericproductid FOR UPDATE;
            SELECT a.availablestock INTO v_free FROM fngenericinventory_availablestock(p_farmid, v_i.genericproductid) a;
            v_add := LEAST(v_target - v_current, GREATEST(COALESCE(v_free, 0), 0));
            IF v_add > 0.0000005 THEN
                INSERT INTO genericinventoryreservations (farmid, genericcustomerorderid, genericcustomerorderitemid,
                                                          genericproductid, reservedquantity, genericprojectid)
                VALUES (v_o.farmid, p_orderid, v_i.genericcustomerorderitemid, v_i.genericproductid, v_add, v_i.genericprojectid);
            END IF;
        END IF;
    END LOOP;
    -- 707: named items on the lines
    PERFORM public.fngenericorder_syncunitreservations(p_farmid, p_orderid);
    PERFORM public.fngenericorder_freeunits(p_farmid, p_orderid);
    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
END $function$;

-- ─── vehicle loading takes named / picked batches and items ─
CREATE OR REPLACE FUNCTION public.fngenericdelivery_takeout(p_farmid text, p_loadingid integer, p_productid integer, p_projectid integer, p_qty numeric, p_date timestamp without time zone, p_reason text, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_p   RECORD;
    v_sc  RECORD;
    v_mid INT;
    v_trk JSONB;   -- 707
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    IF COALESCE(p_qty, 0) <= 0.0000005 THEN RETURN NULL; END IF;
    SELECT * INTO v_p FROM genericproducts p WHERE p.genericproductid = p_productid AND lower(p.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_p IS NULL OR NOT COALESCE(v_p.trackinventory, FALSE) THEN RETURN NULL; END IF;
    IF v_p.currentstock < p_qty - 0.0000005 THEN
        RAISE EXCEPTION 'Not enough % in stock: % on hand, % needed.', v_p.productname,
            trim(to_char(v_p.currentstock, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_sc FROM fngenericdelivery_scope(p_farmid, p_projectid);
    v_trk := public.fngenericdelivery_tracking(p_farmid, p_loadingid, p_productid, p_projectid, p_qty,
                                               v_sc.scopekind, v_sc.projectid, COALESCE(v_sc.fallback, FALSE));
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                       referencetype, referenceid, reason, createdby, approvedby, approvedat,
                                       consumescopekind, consumeprojectid, consumefallback, trackingdetail)
    VALUES (v_p.farmid, p_productid, p_date, 'TransferOut', -p_qty, v_p.costprice, 'VehicleLoading', p_loadingid,
            left(p_reason, 250), p_by, p_by, v_now, v_sc.scopekind, v_sc.projectid, COALESCE(v_sc.fallback, FALSE), v_trk)
    RETURNING genericstockmovementid INTO v_mid;
    UPDATE genericproducts SET currentstock = currentstock - p_qty, updatedat = v_now WHERE genericproductid = p_productid;
    RETURN v_mid;
END $function$;

-- ─── delivery sale sells what came back ─
CREATE OR REPLACE FUNCTION public.fngenericdelivery_postnormalsale(p_farmid text, p_loadingid integer, p_returnid integer, p_customerid integer, p_date timestamp without time zone, p_lines jsonb, p_cash numeric, p_momo numeric, p_bank numeric, p_orderid integer, p_assignmentid integer, p_headerdiscount numeric, p_taxinclusive boolean, p_note text, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_now   TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_cust  INT := COALESCE(p_customerid, fngenericcustomer_ensuredefault(p_farmid, 'GeneralDelivery'));
    v_items JSONB; v_tax NUMERIC; v_saleid INT; v_g RECORD; v_it RECORD; v_ln JSONB;
    v_bal NUMERIC; v_take NUMERIC; v_extra NUMERIC; v_acc INT; v_payid INT; v_cbal NUMERIC; v_abal NUMERIC; m RECORD;
    v_pcash INT; v_pmomo INT; v_pbank INT;   -- 699: accounts picked on the order stop
    v_before INT; v_pool JSONB; v_fixed JSONB := '[]'::jsonb; v_e JSONB; v_need NUMERIC; v_trk JSONB; v_pr RECORD;   -- 707
BEGIN
    IF p_lines IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) e WHERE COALESCE((e->>'quantity')::numeric, 0) > 0) THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(MAX(genericstockmovementid), 0) INTO v_before FROM genericstockmovements;   -- 707
    -- 1. the goods come off the vehicle into the warehouse ledger on their own layers ...
    FOR v_g IN
        SELECT (e->>'genericProductId')::int AS pid, NULLIF(e->>'genericProjectId', '')::int AS proj, COALESCE(e->>'purpose', 'Direct') AS purpose,
               SUM((e->>'quantity')::numeric * COALESCE(NULLIF((e->>'unitFactor')::numeric, 0), 1)) AS qty
        FROM jsonb_array_elements(p_lines) e
        WHERE COALESCE(e->>'itemType', 'Product') = 'Product' AND (e->>'genericProductId') IS NOT NULL AND COALESCE((e->>'quantity')::numeric, 0) > 0
        GROUP BY 1, 2, 3
    LOOP
        PERFORM fngenericdelivery_putback(p_farmid, p_loadingid, v_g.pid, v_g.proj, v_g.qty, 'TransferIn', p_date,
            'Delivery #' || p_loadingid || ' — sold (return #' || p_returnid || ')', p_by, v_g.purpose);
    END LOOP;

    -- 2. ... and are sold from it by a normal sale (stock out, cost of goods, tax, customer ledger)
    SELECT jsonb_agg(jsonb_build_object(
               'itemtype', COALESCE(e->>'itemType', 'Product'), 'genericproductid', NULLIF(e->>'genericProductId', '')::int,
               'genericserviceid', NULLIF(e->>'genericServiceId', '')::int,
               'description', COALESCE(NULLIF(e->>'description', ''), p.productname),
               'quantity', (e->>'quantity')::numeric, 'unitprice', COALESCE((e->>'unitPrice')::numeric, 0),
               'discountamount', COALESCE((e->>'discountAmount')::numeric, 0), 'costamount', p.costprice,
               'notes', 'dl:' || n, 'saleunit', NULLIF(e->>'saleUnit', ''),
               'unitfactor', COALESCE(NULLIF((e->>'unitFactor')::numeric, 0), 1),
               'taxmode', NULLIF(e->>'taxMode', ''), 'taxrate', NULLIF(e->>'taxRate', '')::numeric,
               'taxamount', NULLIF(e->>'taxAmount', '')::numeric, 'taxinclusive', NULLIF(e->>'taxInclusive', '')::boolean) ORDER BY n),
           COALESCE(SUM(COALESCE((e->>'taxAmount')::numeric, 0)), 0)
    INTO v_items, v_tax
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(e, n)
    LEFT JOIN genericproducts p ON p.genericproductid = NULLIF(e->>'genericProductId', '')::int
    WHERE COALESCE((e->>'quantity')::numeric, 0) > 0;

    -- 707: tracked goods are sold exactly as they came back off the vehicle
    SELECT jsonb_agg(jsonb_build_object('pid', t.genericproductid, 'batchId', t.genericbatchid, 'unitId', t.genericunitid, 'q', t.q) ORDER BY t.genericproductid, t.k)
    INTO   v_pool
    FROM  (SELECT tr.genericproductid, tr.genericbatchid, tr.genericunitid, SUM(tr.quantity) AS q, MIN(tr.genericstockmovementtrackingid) AS k
           FROM   genericstockmovementtracking tr
           JOIN   genericstockmovements sm ON sm.genericstockmovementid = tr.genericstockmovementid
           WHERE  sm.genericstockmovementid > v_before AND sm.referencetype = 'VehicleLoading' AND sm.referenceid = p_loadingid
             AND  sm.quantity > 0 AND tr.quantity > 0
           GROUP  BY 1, 2, 3) t;
    IF v_pool IS NOT NULL THEN
        FOR v_e IN SELECT e FROM jsonb_array_elements(v_items) e LOOP
            v_trk := NULL;
            IF COALESCE(v_e->>'itemtype', 'Product') = 'Product' AND (v_e->>'genericproductid') IS NOT NULL
               AND public.fngenericinventory_method(p_farmid, (v_e->>'genericproductid')::int) <> 'Quantity' THEN
                v_need := (v_e->>'quantity')::numeric * COALESCE(NULLIF((v_e->>'unitfactor')::numeric, 0), 1);
                v_trk := '[]'::jsonb;
                FOR v_pr IN SELECT ord, x FROM jsonb_array_elements(v_pool) WITH ORDINALITY AS t(x, ord)
                            WHERE (x->>'pid')::int = (v_e->>'genericproductid')::int AND (x->>'q')::numeric > 0.0000005 ORDER BY ord LOOP
                    EXIT WHEN v_need <= 0.0000005;
                    v_trk := v_trk || CASE WHEN v_pr.x->>'unitId' IS NOT NULL
                                           THEN jsonb_build_object('unitId', (v_pr.x->>'unitId')::int, 'quantity', 1)
                                           ELSE jsonb_build_object('batchId', (v_pr.x->>'batchId')::int,
                                                                   'quantity', LEAST(v_need, (v_pr.x->>'q')::numeric)) END;
                    v_pool := jsonb_set(v_pool, ARRAY[(v_pr.ord - 1)::text, 'q'],
                                        to_jsonb((v_pr.x->>'q')::numeric - LEAST(v_need, (v_pr.x->>'q')::numeric)));
                    v_need := v_need - LEAST(v_need, (v_pr.x->>'q')::numeric);
                END LOOP;
                IF jsonb_array_length(v_trk) = 0 THEN v_trk := NULL; END IF;
            END IF;
            v_fixed := v_fixed || jsonb_build_array(v_e || jsonb_build_object('tracking', v_trk));
        END LOOP;
        v_items := v_fixed;
    END IF;

    v_saleid := spgenericsale_insert(p_farmid, p_date, v_cust, NULL, 'DeliverySale', 'Delivery', NULL,
                    GREATEST(COALESCE(p_headerdiscount, 0), 0), v_tax, 0, NULL, NULL, NULL, left(p_note, 500), p_by, v_items, 0, p_taxinclusive);

    IF public.fngenericproject_enabled(p_farmid) THEN
        FOR v_it IN SELECT i.genericsaleitemid, substring(i.notes FROM 4)::int AS n FROM genericsaleitems i
                    WHERE i.genericsaleid = v_saleid AND i.notes LIKE 'dl:%' LOOP
            SELECT e INTO v_ln FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(e, n) WHERE t.n = v_it.n;
            IF NULLIF(v_ln->>'genericProjectId', '') IS NOT NULL THEN
                PERFORM spgenericproject_allocate(p_farmid, 'SaleLine', v_saleid, v_it.genericsaleitemid,
                    jsonb_build_array(jsonb_build_object('projectId', (v_ln->>'genericProjectId')::int, 'share', 1)),
                    'Delivery sale', p_by);
            END IF;
        END LOOP;
    END IF;
    UPDATE genericsaleitems SET notes = NULL WHERE genericsaleid = v_saleid AND notes LIKE 'dl:%';
    UPDATE genericsales SET genericdriverreturnid = p_returnid, genericcustomerorderid = p_orderid, genericdeliveryassignmentid = p_assignmentid
    WHERE genericsaleid = v_saleid;

    PERFORM spgenericsale_approve(v_saleid, p_farmid, p_by);

    -- 3. the order's deposit first (no new money), then what was paid on delivery
    IF p_orderid IS NOT NULL THEN
        PERFORM fngenericorder_applydeposit(p_farmid, p_orderid, v_saleid, p_date, p_by);
    END IF;

    -- 699: the accounts chosen on the order stop (only if still active in this company)
    IF p_assignmentid IS NOT NULL THEN
        SELECT (SELECT ca.genericcashaccountid FROM genericcashaccounts ca WHERE ca.genericcashaccountid = da.cashaccountid
                   AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive),
               (SELECT ca.genericcashaccountid FROM genericcashaccounts ca WHERE ca.genericcashaccountid = da.momoaccountid
                   AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive),
               (SELECT ca.genericcashaccountid FROM genericcashaccounts ca WHERE ca.genericcashaccountid = da.bankaccountid
                   AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive)
        INTO v_pcash, v_pmomo, v_pbank
        FROM genericdeliveryassignments da WHERE da.genericdeliveryassignmentid = p_assignmentid;
    END IF;

    FOR m IN SELECT * FROM (VALUES (1, 'Cash', COALESCE(p_cash, 0)), (2, 'MoMo', COALESCE(p_momo, 0)), (3, 'Bank', COALESCE(p_bank, 0))) v(o, method, amount)
             WHERE v.amount > 0 ORDER BY v.o LOOP
        v_acc := COALESCE(CASE m.method WHEN 'Cash' THEN v_pcash WHEN 'MoMo' THEN v_pmomo ELSE v_pbank END,
                          fngenericdelivery_cashaccount(p_farmid, m.method));
        IF v_acc IS NULL THEN
            RAISE EXCEPTION 'Add an active cash account first: delivery collections need an account to go into.' USING ERRCODE = 'P0001';
        END IF;
        SELECT GREATEST(s.balance, 0) INTO v_bal FROM genericsales s WHERE s.genericsaleid = v_saleid FOR UPDATE;
        v_take := LEAST(m.amount, v_bal);
        v_extra := m.amount - v_take;
        IF v_take > 0 THEN
            INSERT INTO genericcustomerpayments (farmid, genericcustomerid, paymentdate, amount, paymentmethod, genericcashaccountid,
                                                 linkedsaleid, status, notes, createdby, approvedby, approvedat, createdat, sourcetype,
                                                 paymentgroupid, genericcustomerorderid)
            VALUES (p_farmid, v_cust, p_date, v_take, m.method, v_acc, v_saleid, 'Approved',
                    'Delivery return #' || p_returnid || ' — payment on sale #' || v_saleid, p_by, p_by, v_now, v_now, 'DeliveryReturn',
                    gen_random_uuid(), NULL)
            RETURNING genericcustomerpaymentid INTO v_payid;
            SELECT c.currentbalance - v_take INTO v_cbal FROM genericcustomers c WHERE c.genericcustomerid = v_cust FOR UPDATE;
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, paymentid,
                                               debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, v_cust, p_date, 'PaymentCredit', v_payid, 0, v_take, v_cbal,
                    'Payment on sale #' || v_saleid || ' (delivery return #' || p_returnid || ')', p_by);
            UPDATE genericcustomers SET currentbalance = v_cbal, updatedat = v_now WHERE genericcustomerid = v_cust;
            SELECT ca.currentbalance + v_take INTO v_abal FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_acc FOR UPDATE;
            INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                 amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
            VALUES (p_farmid, v_acc, p_date, 'CashIn', 'CustomerPayment', v_payid, v_take, v_abal,
                    m.method || ' collected on delivery — sale #' || v_saleid || ', return #' || p_returnid, p_by, p_by, v_now);
            UPDATE genericcashaccounts SET currentbalance = v_abal, updatedat = v_now WHERE genericcashaccountid = v_acc;
            UPDATE genericsales SET amountpaid = amountpaid + v_take, balance = GREATEST(balance - v_take, 0),
                   paymentstatus = CASE WHEN balance - v_take <= 0.004 THEN 'Paid' ELSE 'Partial' END, updatedat = v_now
            WHERE genericsaleid = v_saleid;
        END IF;
        IF v_extra > 0.004 THEN
            -- more than the sale: kept as the customer's credit (recorded once)
            PERFORM spgenericcustomerpayment_record(p_farmid, v_cust, v_extra, '[]'::jsonb, m.method, p_date, v_acc, NULL,
                'Paid over the sale on delivery return #' || p_returnid || ' (sale #' || v_saleid || ')', 'DeliveryReturn', p_by);
        END IF;
    END LOOP;
    RETURN v_saleid;
END $function$;

-- ─── internal use names batches / items ─
CREATE OR REPLACE FUNCTION public.spgenericinternalusage_post(p_genericinternalusageid integer, p_farmid text, p_postedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_total  numeric(14,2) := 0;
    v_net    numeric(14,3);
    v_delta  numeric(14,3);
    v_onhand numeric(14,3);
    v_catid  integer;
    v_ref    text;
    r        record;
BEGIN
    SELECT h.status, h.referenceno INTO v_status, v_ref FROM genericinternalusage h
    WHERE  h.genericinternalusageid = p_genericinternalusageid AND h.farmid = p_farmid;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Internal use record % not found.', p_genericinternalusageid;
    END IF;
    IF v_status = 'Posted' THEN RETURN; END IF;
    IF v_status NOT IN ('Draft', 'Reversed') THEN
        RAISE EXCEPTION 'Cannot post a % record.', v_status;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM genericinternalusageitems
                   WHERE genericinternalusageid = p_genericinternalusageid) THEN
        RAISE EXCEPTION 'Add at least one product before posting.';
    END IF;

    -- Fill any blank cost from the product's cost price.
    UPDATE genericinternalusageitems i
    SET    entryunitcost = public.fngenericproductentrycost(p_farmid, i.genericproductid)
    WHERE  i.genericinternalusageid = p_genericinternalusageid
      AND  i.entryunitcost = 0;

    UPDATE genericinternalusageitems
    SET    unitcost  = entryunitcost,          -- factor is always 1 here
           totalcost = ROUND(entryquantity * entryunitcost, 2)
    WHERE  genericinternalusageid = p_genericinternalusageid;

    -- Pre-flight against the ledger, which is the source of truth.
    FOR r IN SELECT i.*, p.productname
             FROM   genericinternalusageitems i
             LEFT   JOIN genericproducts p ON p.genericproductid = i.genericproductid
             WHERE  i.genericinternalusageid = p_genericinternalusageid
    LOOP
        SELECT COALESCE(SUM(m.quantity), 0) INTO v_onhand
        FROM   genericstockmovements m
        WHERE  m.farmid = p_farmid AND m.genericproductid = r.genericproductid;

        IF r.stockquantity > v_onhand THEN
            RAISE EXCEPTION 'Not enough %: % in stock, % needed.',
                COALESCE(r.productname, 'product ' || r.genericproductid), v_onhand, r.stockquantity;
        END IF;
    END LOOP;

    FOR r IN SELECT * FROM genericinternalusageitems
             WHERE genericinternalusageid = p_genericinternalusageid
    LOOP
        -- Migration 179's append-only delta rule, scoped on the generic ledger's
        -- (referencetype, referenceid) pair.
        SELECT COALESCE(SUM(m.quantity), 0) INTO v_net
        FROM   genericstockmovements m
        WHERE  m.farmid = p_farmid
          AND  m.referencetype = 'GenericInternalUsage'
          AND  m.referenceid = p_genericinternalusageid
          AND  m.genericproductid = r.genericproductid;

        v_delta := (-r.stockquantity) - v_net;

        IF v_delta <> 0 THEN
            -- InternalUseOut: reserved in migration 030 and in
            -- GenericStockMovementTypes, unimplemented until now.
            INSERT INTO genericstockmovements
                (farmid, genericproductid, movementdate, movementtype, quantity,
                 unitcost, totalcostvalue, referencetype, referenceid, reason,
                 createdby, approvedby, approvedat, createdat, trackingdetail)
            SELECT p_farmid, r.genericproductid, h.usagedate, 'InternalUseOut', v_delta,
                   NULLIF(r.entryunitcost, 0), ROUND(ABS(v_delta) * r.entryunitcost, 2),
                   'GenericInternalUsage', p_genericinternalusageid,
                   'Internal use ' || COALESCE(v_ref, '#' || p_genericinternalusageid::text),
                   p_postedby, p_postedby, (now() at time zone 'utc'), (now() at time zone 'utc'),
                   CASE WHEN v_delta < 0 THEN public.fngenericinternalusage_tracking(p_farmid, r.genericinternalusageitemid, -v_delta) END   -- 707
            FROM   genericinternalusage h
            WHERE  h.genericinternalusageid = p_genericinternalusageid;

            -- The denormalised cache every generic screen reads. Same signed
            -- delta, same shape as spgenericstockadjustment_approve.
            UPDATE genericproducts p
            SET    currentstock = p.currentstock + v_delta,
                   updatedat = (now() at time zone 'utc')
            WHERE  p.genericproductid = r.genericproductid AND p.farmid = p_farmid;
        END IF;
    END LOOP;

    SELECT COALESCE(SUM(totalcost), 0) INTO v_total
    FROM   genericinternalusageitems WHERE genericinternalusageid = p_genericinternalusageid;

    UPDATE genericinternalusage
    SET    status = 'Posted', totalcostvalue = v_total,
           postedby = p_postedby, postedat = (now() at time zone 'utc'),
           -- A re-post is not a reversed record (migration 219). The
           -- reversal survives in the ledger; the header is current state.
           reversedby = NULL, reversedat = NULL, reversalreason = NULL,
           updatedat = (now() at time zone 'utc')
    WHERE  genericinternalusageid = p_genericinternalusageid AND farmid = p_farmid;

    -- Linked non-cash expense: Credit, no cash account, already Approved. Generic
    -- debits cash only when an expense is approved through its own path, which we
    -- never call.
    -- 559: from the cutover the stock's cost reaches the Expenses page as the
    -- automatic 'GenericInternalUsageCost' row (deferred cost only), written by
    -- the stock trigger; this full-cost row is for earlier usage only.
    IF v_total > 0
       AND (SELECT h0.usagedate FROM genericinternalusage h0 WHERE h0.genericinternalusageid = p_genericinternalusageid)::date
           < public.fngenericcost_cutover(p_farmid)
       AND NOT EXISTS (
        SELECT 1 FROM genericexpenses e
        WHERE  e.farmid = p_farmid
          AND  e.sourcetype = 'GenericInternalUsage'
          AND  e.sourceid = p_genericinternalusageid
          AND  COALESCE(e.isdeleted, FALSE) = FALSE)
    THEN
        v_catid := public.spgenericexpensecategory_ensureinternaluse(p_farmid);

        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description,
                                     amount, paymentmethod, genericcashaccountid, status,
                                     notes, createdby, approvedby, approvedat,
                                     sourcetype, sourceid)
        SELECT p_farmid, h.usagedate, v_catid,
               'Internal use: ' || h.category || COALESCE(' - ' || h.recipientname, ''),
               v_total, 'Credit', NULL, 'Approved',
               'Non-cash: stock consumed internally (' || COALESCE(v_ref, '#' || h.genericinternalusageid::text) || ').',
               COALESCE(p_postedby, h.createdby), COALESCE(p_postedby, h.createdby),
               (now() at time zone 'utc'),
               'GenericInternalUsage', p_genericinternalusageid
        FROM   genericinternalusage h
        WHERE  h.genericinternalusageid = p_genericinternalusageid;
    END IF;
END;
$function$;

-- ─── production output batch ─
CREATE OR REPLACE FUNCTION public.spgenericproductionrecord_insert(p_farmid text, p_genericproductid integer, p_quantityproduced numeric, p_productiondate timestamp without time zone, p_unitcost numeric DEFAULT 0, p_batchnumber text DEFAULT NULL::text, p_materialsused text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_createdby text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
  v_id INT;
  v_totalcost NUMERIC;
  v_productcost NUMERIC;
  v_method TEXT := public.fngenericinventory_method(p_farmid, p_genericproductid);   -- 707
  v_batch  INT;
  v_trk    JSONB;
BEGIN
  IF v_method = 'Serial' THEN
    RAISE EXCEPTION 'TrackingRequired: This item is tracked item by item. Add produced items with Stock Movements (Add inventory), entering each item''s identifier.'
      USING ERRCODE = 'P0001';
  END IF;
  v_totalcost := p_quantityproduced * COALESCE(p_unitcost, 0);

  -- Get the product's current cost price for material cost tracking
  SELECT costprice INTO v_productcost
  FROM genericproducts
  WHERE genericproductid = p_genericproductid AND farmid = p_farmid;

  INSERT INTO genericproductionrecords (
    "FarmId", "GenericProductId", "QuantityProduced", "ProductionDate",
    "UnitCost", "TotalCost", "BatchNumber", "MaterialsUsed", "Notes",
    "Status", "CreatedBy", "CreatedAt",
    "MaterialCostPerUnit", "TotalMaterialCost", "CostTransferMethod"
  ) VALUES (
    p_farmid, p_genericproductid, p_quantityproduced, p_productiondate,
    p_unitcost, v_totalcost, p_batchnumber, p_materialsused, p_notes,
    'Posted', p_createdby, NOW(),
    COALESCE(p_unitcost, v_productcost, 0),
    COALESCE(p_unitcost, v_productcost, 0) * p_quantityproduced,
    'Exact'
  ) RETURNING "GenericProductionRecordId" INTO v_id;

  -- 707: the output goes into its batch (the batch number, or an automatic reference)
  IF v_method = 'Batch' THEN
    v_batch := public.fngenericinventory_ensurebatch(p_farmid, p_genericproductid,
                 jsonb_build_object('lotNumber', NULLIF(btrim(p_batchnumber), '')), p_createdby, 'Production', v_id);
    v_trk := jsonb_build_array(jsonb_build_object('batchId', v_batch, 'quantity', p_quantityproduced, 'cost', ROUND(v_totalcost, 4)));
  END IF;

  -- Stock movement (production increases stock)
  INSERT INTO genericstockmovements (
    farmid, genericproductid, movementdate, movementtype,
    quantity, unitcost, totalcostvalue, reason, notes,
    approvedat, createdat, trackingdetail
  ) VALUES (
    p_farmid, p_genericproductid, p_productiondate, 'Production',
    p_quantityproduced, p_unitcost, v_totalcost,
    'Production record #' || v_id,
    COALESCE(p_batchnumber, '') || CASE WHEN p_notes IS NOT NULL THEN ' - ' || p_notes ELSE '' END,
    NOW(), NOW(), v_trk
  );

  -- Update product current stock
  UPDATE genericproducts
  SET currentstock = currentstock + p_quantityproduced
  WHERE genericproductid = p_genericproductid AND farmid = p_farmid;

  RETURN v_id;
END;
$function$;
