-- 705 (Gyimah): Advanced inventory tracking, stage 3 -- sales, picking and returns.
--
-- A sale line of a Batch or Serial item says what leaves (genericsaleitems.trackingdraft):
--   Batch:  [{"batchId":3,"quantity":20}, …]     none given: suggested by the item's pick
--                                                 method (earliest expiry / earliest received);
--                                                 "Manual" items must be picked by hand
--   Serial: [{"unitId":7}] or [{"identifier":"JTD…001"}] — exactly one per item sold
-- On approval it becomes the SaleOut's trackingdetail; the engine (701) checks
-- blocked / expired / reserved / not-in-stock and draws the exact layers
-- (specific identification for serial items).
--
-- Also:
--   * spgenericsale_insert / _update keep "tracking"; _getbyid_rs2 returns it.
--   * spgenericsale_approve: header + products locked, method snapshot, breakdown on the SaleOut.
--   * a return may name the batches / items coming back: they are restored exactly
--     (fngenericcost_restoretracked); a partial return of serial items must name them.
--   * reads for the forms: spgenericinventory_batches, fngenericinventory_batchpick,
--     spgenericinventory_units (paged search).

ALTER TABLE genericsaleitems ADD COLUMN IF NOT EXISTS trackingdraft jsonb;

-- ─── reads ──────────────────────────────────────────────────────────────────
-- one product's batches with what is on hand (and, from 707, reserved)
CREATE OR REPLACE FUNCTION public.spgenericinventory_batches(p_farmid text, p_productid integer, p_includeempty boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM public.fngenericinventory_settings(p_farmid, p_productid)),
         d AS (SELECT public.fncompany_businessdate(p_farmid) AS today)
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'batchId', b.genericinventorybatchid, 'productId', b.genericproductid, 'internalRef', b.internalref,
        'lotNumber', b.lotnumber, 'manufacturer', b.manufacturer, 'mfgDate', b.mfgdate, 'expiryDate', b.expirydate,
        'status', b.status, 'blockReason', b.blockreason,
        'qtyOnHand', b.qtyonhand, 'reserved', 0, 'available', CASE WHEN b.status = 'Active' THEN b.qtyonhand ELSE 0 END,
        'expired', b.expirydate IS NOT NULL AND b.expirydate < d.today,
        'expiringSoon', b.expirydate IS NOT NULL AND b.expirydate >= d.today AND b.expirydate <= d.today + s.expirywarndays,
        'daysToExpiry', CASE WHEN b.expirydate IS NOT NULL THEN b.expirydate - d.today END,
        'isPreTracking', b.ispretracking,
        'receivedAt', (SELECT MIN(l.acquisitiondate) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid))
        ORDER BY b.ispretracking, b.expirydate NULLS LAST, b.genericinventorybatchid), '[]'::jsonb)
    FROM genericinventorybatches b CROSS JOIN s CROSS JOIN d
    WHERE b.farmid = p_farmid AND b.genericproductid = p_productid AND (p_includeempty OR b.qtyonhand > 0);
$$;

-- Suggest which batches a quantity should come from, in the scope it is taken from.
-- FEFO: earliest expiry first (no expiry last); FIFO / Manual: earliest received first.
-- Ties: lower batch id. Blocked batches never; expired ones only when the item allows selling them.
CREATE OR REPLACE FUNCTION public.fngenericinventory_batchpick(
    p_farmid text, p_productid integer, p_qty numeric,
    p_scopekind text DEFAULT NULL, p_projectid integer DEFAULT NULL, p_fallback boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    s      genericproducttracking := public.fngenericinventory_settings(p_farmid, p_productid);
    v_today date := public.fncompany_businessdate(p_farmid);
    v_left numeric := p_qty;
    v_out  jsonb := '[]'::jsonb;
    v_b    record;
    v_take numeric;
BEGIN
    FOR v_b IN
        SELECT b.genericinventorybatchid AS bid, b.lotnumber, b.internalref, b.expirydate,
               SUM(l.remainingquantity) AS avail, MIN(l.acquisitiondate) AS received
        FROM genericinventorybatches b
        JOIN genericcostlayers l ON l.genericbatchid = b.genericinventorybatchid AND l.remainingquantity > 0
        WHERE b.farmid = p_farmid AND b.genericproductid = p_productid AND b.status = 'Active'
          AND NOT (s.blockexpiredsales AND b.expirydate IS NOT NULL AND b.expirydate < v_today)
          AND (p_scopekind IS NULL
               OR (l.scopekind = p_scopekind AND l.genericprojectid IS NOT DISTINCT FROM p_projectid)
               OR (p_fallback AND l.scopekind = 'Unassigned'))
        GROUP BY b.genericinventorybatchid
        ORDER BY CASE WHEN s.pickmethod = 'FEFO' THEN b.expirydate END ASC NULLS LAST,
                 MIN(l.acquisitiondate) ASC, b.genericinventorybatchid ASC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_b.avail);
        v_out := v_out || jsonb_build_object('batchId', v_b.bid, 'quantity', v_take, 'lotNumber', COALESCE(v_b.lotnumber, v_b.internalref),
                                             'expiryDate', v_b.expirydate, 'available', v_b.avail);
        v_left := v_left - v_take;
    END LOOP;
    RETURN v_out;
END $$;

-- paged search of individual items (sale pickers, item list). No cost here:
-- acquisition costs are served only by the costing routes.
CREATE OR REPLACE FUNCTION public.spgenericinventory_units(p_farmid text, p_filter jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_pid   integer := NULLIF(p_filter->>'productId', '')::integer;
    v_q     text := NULLIF(btrim(p_filter->>'search'), '');
    v_norm  text := public.fngenericinventory_norm(p_filter->>'search');
    v_avail boolean := COALESCE((p_filter->>'available')::boolean, false);
    v_owned boolean := COALESCE((p_filter->>'owned')::boolean, false);
    v_kind  text := NULLIF(p_filter->>'scopeKind', '');
    v_proj  integer := NULLIF(p_filter->>'projectId', '')::integer;
    v_size  integer := LEAST(GREATEST(COALESCE(NULLIF(p_filter->>'pageSize', '')::integer, 25), 1), 200);
    v_page  integer := GREATEST(COALESCE(NULLIF(p_filter->>'page', '')::integer, 0), 0);
    v_total integer;
    v_rows  jsonb;
BEGIN
    WITH u AS (
        SELECT u.*, l.scopekind, l.genericprojectid, p.productname,
               COALESCE(t.identifierlabel, u.identifierkey) AS idlabel
        FROM genericinventoryunits u
        JOIN genericproducts p ON p.genericproductid = u.genericproductid
        LEFT JOIN genericproducttracking t ON t.genericproductid = u.genericproductid
        LEFT JOIN genericcostlayers l ON l.genericcostlayerid = u.currentlayerid
        WHERE u.farmid = p_farmid
          AND (v_pid IS NULL OR u.genericproductid = v_pid)
          AND (NOT v_owned OR u.ownership = 'Owned')
          AND (NOT v_avail OR (u.ownership = 'Owned' AND u.physical = 'InStock' AND u.availability = 'Available'))
          AND (v_kind IS NULL OR (l.scopekind = v_kind AND l.genericprojectid IS NOT DISTINCT FROM v_proj))
          AND (v_q IS NULL
               OR EXISTS (SELECT 1 FROM genericinventoryunitidentifiers i
                          WHERE i.genericinventoryunitid = u.genericinventoryunitid AND i.normvalue LIKE '%' || v_norm || '%')
               OR u.internalref ILIKE '%' || v_q || '%' OR p.productname ILIKE '%' || v_q || '%')
    )
    SELECT (SELECT COUNT(*) FROM u),
           COALESCE((SELECT jsonb_agg(r ORDER BY r->>'identifier') FROM (
               SELECT jsonb_build_object(
                   'unitId', u.genericinventoryunitid, 'productId', u.genericproductid, 'productName', u.productname,
                   'identifierLabel', u.idlabel, 'identifier', u.identifiervalue,
                   'identifiers', COALESCE((SELECT jsonb_object_agg(i.idkey, i.idvalue) FROM genericinventoryunitidentifiers i
                                            WHERE i.genericinventoryunitid = u.genericinventoryunitid AND NOT i.isprimary), '{}'::jsonb),
                   'internalRef', u.internalref, 'condition', u.condition,
                   'ownership', u.ownership, 'physical', u.physical, 'availability', u.availability,
                   'disposition', NULLIF(u.disposition, 'None'),
                   'scope', CASE WHEN u.scopekind IS NULL THEN NULL ELSE public.fngenericscope_label(p_farmid, u.scopekind, u.genericprojectid) END,
                   'scopeKind', u.scopekind, 'projectId', u.genericprojectid,
                   'receivedAt', (SELECT MIN(l2.acquisitiondate) FROM genericcostlayers l2 WHERE l2.genericcostlayerid = u.currentlayerid)) AS r
               FROM u ORDER BY u.identifiervalue, u.genericinventoryunitid
               LIMIT v_size OFFSET v_page * v_size) x), '[]'::jsonb)
    INTO v_total, v_rows;
    RETURN jsonb_build_object('total', v_total, 'rows', v_rows);
END $$;

-- ─── a sale line's breakdown, made concrete (approval only) ────────────────
CREATE OR REPLACE FUNCTION public.fngenericsale_linetracking(
    p_farmid text, p_itemid integer, p_scopekind text, p_projectid integer, p_fallback boolean)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    i        genericsaleitems%ROWTYPE;
    v_method text;
    v_name   text;
    v_qty    numeric;
    v_rows   jsonb;
    v_out    jsonb := '[]'::jsonb;
    v_r      record;
    v_uid    integer;
    v_sum    numeric;
    s        genericproducttracking;
BEGIN
    SELECT * INTO i FROM genericsaleitems WHERE genericsaleitemid = p_itemid AND farmid = p_farmid;
    IF i.itemtype <> 'Product' OR i.genericproductid IS NULL THEN RETURN NULL; END IF;
    v_method := public.fngenericinventory_method(p_farmid, i.genericproductid);
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;
    s := public.fngenericinventory_settings(p_farmid, i.genericproductid);
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = i.genericproductid;
    v_qty  := i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1);
    v_rows := CASE WHEN jsonb_typeof(i.trackingdraft) = 'array' THEN i.trackingdraft ELSE '[]'::jsonb END;

    IF v_method = 'Serial' THEN
        IF v_qty <> trunc(v_qty) THEN
            RAISE EXCEPTION 'TrackingInvalid: % is sold item by item; the quantity must be a whole number.', v_name USING ERRCODE = 'P0001';
        END IF;
        IF jsonb_array_length(v_rows) <> v_qty THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — choose which % item% (% of % chosen).', v_name,
                trim(to_char(v_qty, 'FM999999990')), CASE WHEN v_qty = 1 THEN '' ELSE 's' END,
                jsonb_array_length(v_rows), trim(to_char(v_qty, 'FM999999990')) USING ERRCODE = 'P0001';
        END IF;
        FOR v_r IN SELECT x FROM jsonb_array_elements(v_rows) x LOOP
            v_uid := NULLIF(v_r.x->>'unitId', '')::integer;
            IF v_uid IS NULL AND NULLIF(btrim(v_r.x->>'identifier'), '') IS NOT NULL THEN
                -- scanned at the counter: the item of this product with that identifier
                SELECT i2.genericinventoryunitid INTO v_uid FROM genericinventoryunitidentifiers i2
                JOIN genericinventoryunits u ON u.genericinventoryunitid = i2.genericinventoryunitid
                WHERE i2.farmid = p_farmid AND i2.genericproductid = i.genericproductid
                  AND i2.normvalue = public.fngenericinventory_norm(v_r.x->>'identifier')
                ORDER BY (u.ownership = 'Owned') DESC LIMIT 1;
                IF v_uid IS NULL THEN
                    RAISE EXCEPTION 'TrackingInvalid: % — no item with % % is recorded.', v_name, lower(s.identifierlabel), v_r.x->>'identifier'
                        USING ERRCODE = 'P0001';
                END IF;
            END IF;
            IF v_uid IS NULL THEN
                RAISE EXCEPTION 'TrackingIncomplete: % — every item sold must be chosen.', v_name USING ERRCODE = 'P0001';
            END IF;
            v_out := v_out || jsonb_build_object('unitId', v_uid, 'quantity', 1);
        END LOOP;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x GROUP BY x->>'unitId' HAVING COUNT(*) > 1) THEN
            RAISE EXCEPTION 'TrackingInvalid: % — the same item is chosen twice.', v_name USING ERRCODE = 'P0001';
        END IF;
        RETURN v_out;
    END IF;

    -- Batch
    IF jsonb_array_length(v_rows) = 0 THEN
        IF s.pickmethod = 'Manual' THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — choose the batch% this sale takes from.', v_name,
                CASE WHEN v_qty > 1 THEN '(es)' ELSE '' END USING ERRCODE = 'P0001';
        END IF;
        v_rows := public.fngenericinventory_batchpick(p_farmid, i.genericproductid, v_qty, p_scopekind, p_projectid, p_fallback);
        SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) INTO v_sum FROM jsonb_array_elements(v_rows) x;
        IF v_sum < v_qty - 0.0000005 THEN
            RAISE EXCEPTION 'TrackingShort: % — only % can be sold from batches that are not blocked or expired, not %.', v_name,
                trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
    END IF;
    SELECT COALESCE(SUM(NULLIF(x->>'quantity', '')::numeric), 0) INTO v_sum FROM jsonb_array_elements(v_rows) x;
    IF ABS(v_sum - v_qty) > 0.0005 THEN
        RAISE EXCEPTION 'TrackingIncomplete: % — the batches chosen add up to %, the line sells %.', v_name,
            trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    FOR v_r IN SELECT NULLIF(x->>'batchId', '')::integer AS bid, SUM(NULLIF(x->>'quantity', '')::numeric) AS q
               FROM jsonb_array_elements(v_rows) x GROUP BY 1 ORDER BY 1 LOOP
        IF v_r.bid IS NULL OR COALESCE(v_r.q, 0) <= 0 THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — every batch row needs a batch and a quantity.', v_name USING ERRCODE = 'P0001';
        END IF;
        v_out := v_out || jsonb_build_object('batchId', v_r.bid, 'quantity', v_r.q);
    END LOOP;
    RETURN v_out;
END $$;

-- ─── restore exactly the batch / item named, from the movement being returned ─
-- (fngenericcost_restore with the allocations narrowed to one batch / unit)
CREATE OR REPLACE FUNCTION public.fngenericcost_restoretracked(p_m genericstockmovements, p_qty numeric, p_batchid integer, p_unitid integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_left   numeric := p_qty;
    v_a      record;
    v_s      record;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_rec    numeric;
    v_open   numeric;
    v_unset  numeric;
    v_restc  numeric;
    v_restd  numeric;
    v_restr  numeric;
BEGIN
    FOR v_a IN
        SELECT a.* FROM genericcostallocations a
        WHERE  a.farmid = p_m.farmid AND a.genericproductid = p_m.genericproductid
          AND  a.referencetype = p_m.referencetype AND a.referenceid = p_m.referenceid
          AND  a.kind IN ('Draw', 'Provisional')
          AND  (p_m.restoresmovementid IS NULL OR a.consumermovementid = p_m.restoresmovementid)   -- 609
          AND  a.kind = 'Draw'   -- 705: tracked stock is never drawn provisionally
          AND  EXISTS (SELECT 1 FROM genericcostlayers tl WHERE tl.genericcostlayerid = a.genericcostlayerid
                       AND (p_unitid IS NULL OR tl.genericunitid = p_unitid)
                       AND (p_batchid IS NULL OR tl.genericbatchid = p_batchid))
        ORDER  BY a.genericcostallocationid DESC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_open := public.fngenericcost_allocopen(v_a.genericcostallocationid);
        CONTINUE WHEN v_open <= 0.0000005;

        IF v_a.kind = 'Draw' THEN
            v_take := LEAST(v_left, v_open);
            SELECT COALESCE(SUM(r.cost), 0), COALESCE(SUM(r.deferredcost), 0), COALESCE(SUM(r.recognizedcost), 0)
            INTO v_restc, v_restd, v_restr
            FROM genericcostrestorations r WHERE r.genericcostallocationid = v_a.genericcostallocationid;
            IF v_take >= v_open - 0.0000005 THEN
                v_cost := v_a.cost - v_restc;
                v_def  := v_a.deferredcost - v_restd;
                v_rec  := v_a.recognizedcost - v_restr;
            ELSE
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                v_def  := ROUND(v_a.deferredcost * v_take / NULLIF(v_a.quantity, 0), 2);
                v_rec  := ROUND(v_a.recognizedcost * v_take / NULLIF(v_a.quantity, 0), 2);
            END IF;
            UPDATE genericcostlayers l
            SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                   remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                   deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
            WHERE  l.genericcostlayerid = v_a.genericcostlayerid;
            INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                 deferredcost, recognizedcost, recognitionstamped)
            VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_a.genericcostlayerid, v_take, v_cost,
                    v_def, COALESCE(v_rec, v_def), true);
            v_left := v_left - v_take;
        ELSE
            v_unset := LEAST(public.fngenericcost_provisionalopen(v_a.genericcostallocationid), v_open);
            IF v_unset > 0.0000005 THEN
                v_take := LEAST(v_left, v_unset);
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                     deferredcost, recognizedcost, recognitionstamped)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, NULL, v_take, v_cost, 0, v_cost, true);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END IF;
            FOR v_s IN
                SELECT s.* FROM genericcostallocations s
                WHERE s.settlesallocationid = v_a.genericcostallocationid AND s.kind = 'Settle'
                ORDER BY s.genericcostallocationid DESC
            LOOP
                EXIT WHEN v_left <= 0.0000005 OR v_open <= 0.0000005;
                v_take := v_s.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                                   WHERE r.genericcostallocationid = v_a.genericcostallocationid
                                                     AND r.genericcostlayerid = v_s.genericcostlayerid), 0);
                CONTINUE WHEN v_take <= 0.0000005;
                v_take := LEAST(v_take, v_left, v_open);
                v_cost := ROUND(v_take * v_s.unitcost, 2);
                v_def  := ROUND(v_s.deferredcost * v_take / NULLIF(v_s.quantity, 0), 2);
                UPDATE genericcostlayers l
                SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                       remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                       deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
                WHERE  l.genericcostlayerid = v_s.genericcostlayerid;
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                     deferredcost, recognizedcost, recognitionstamped)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_s.genericcostlayerid, v_take, v_cost,
                        v_def, v_def, true);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END LOOP;
        END IF;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $function$;

-- ─── the engine: an in-movement with a breakdown and restoresmovementid restores exactly ─
CREATE OR REPLACE FUNCTION public.fngenericcost_processtracked(p_m genericstockmovements, p_backfill boolean)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_method text := COALESCE(p_m.trackingmethod, public.fngenericinventory_method(p_m.farmid, p_m.genericproductid));
    v_rows   jsonb := CASE WHEN jsonb_typeof(p_m.trackingdetail) = 'array' AND jsonb_array_length(p_m.trackingdetail) > 0
                           THEN p_m.trackingdetail END;
    v_left   numeric;
    v_sum    numeric;
    v_row    record;
    v_action text := 'None';
    v_n      integer := 0;
    v_prodno integer;
    v_name   text;
BEGIN
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_m.genericproductid;

    IF v_rows IS NOT NULL THEN
        SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) INTO v_sum FROM jsonb_array_elements(v_rows) x;
        IF ABS(v_sum - ABS(p_m.quantity)) > 0.0005 THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — the batches / items given add up to %, but the movement is %.',
                v_name, trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(ABS(p_m.quantity), 'FM999999990.###'))
                USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) x
                   WHERE (x->>'quantity')::numeric <= 0
                      OR (v_method = 'Serial' AND NULLIF(x->>'unitId', '') IS NULL)
                      OR (v_method = 'Batch'  AND NULLIF(x->>'batchId', '') IS NULL)) THEN
            RAISE EXCEPTION 'TrackingInvalid: % is tracked by %; every line needs a % and a positive quantity.',
                v_name, lower(v_method), CASE v_method WHEN 'Serial' THEN 'specific item' ELSE 'batch' END USING ERRCODE = 'P0001';
        END IF;
        IF v_method = 'Serial' AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) x
                                           GROUP BY x->>'unitId' HAVING COUNT(*) > 1 OR SUM((x->>'quantity')::numeric) <> 1) THEN
            RAISE EXCEPTION 'TrackingInvalid: % — each item can appear once, with quantity 1.', v_name USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF p_m.quantity > 0 THEN
        IF v_rows IS NOT NULL AND p_m.restoresmovementid IS NOT NULL THEN
            -- 705: a return names the batches / items coming back: exactly those are restored
            FOR v_row IN
                SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                       SUM((x->>'quantity')::numeric) AS q
                FROM jsonb_array_elements(v_rows) x GROUP BY 1, 2 ORDER BY 1, 2
            LOOP
                v_left := public.fngenericcost_restoretracked(p_m, v_row.q, v_row.bid, v_row.uid);
                IF v_left > 0.0000005 THEN
                    RAISE EXCEPTION 'TrackingInvalid: % — % did not leave in the movement being returned (or is already back).',
                        v_name, COALESCE(public.fngenericinventory_unitlabel(v_row.uid), public.fngenericinventory_batchlabel(v_row.bid))
                        USING ERRCODE = 'P0001';
                END IF;
            END LOOP;
            v_action := 'Restore';
        ELSIF v_rows IS NOT NULL THEN
            FOR v_row IN
                SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                       (x->>'quantity')::numeric AS q, NULLIF(x->>'cost', '')::numeric AS c, ord
                FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(x, ord) ORDER BY ord
            LOOP
                IF v_row.uid IS NOT NULL THEN
                    PERFORM 1 FROM genericinventoryunits u
                    WHERE u.genericinventoryunitid = v_row.uid AND u.farmid = p_m.farmid AND u.genericproductid = p_m.genericproductid
                    FOR UPDATE;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'TrackingInvalid: Item #% does not belong to %.', v_row.uid, v_name USING ERRCODE = 'P0001';
                    END IF;
                    IF EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericunitid = v_row.uid AND l.remainingquantity > 0)
                       OR EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericinventoryunitid = v_row.uid AND u.physical = 'Loaded') THEN
                        RAISE EXCEPTION 'DuplicateUnit: % is already in stock. The same item cannot be in stock twice.',
                            public.fngenericinventory_unitlabel(v_row.uid) USING ERRCODE = 'P0001';
                    END IF;
                ELSE
                    PERFORM 1 FROM genericinventorybatches b
                    WHERE b.genericinventorybatchid = v_row.bid AND b.farmid = p_m.farmid AND b.genericproductid = p_m.genericproductid;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'TrackingInvalid: Batch #% does not belong to %.', v_row.bid, v_name USING ERRCODE = 'P0001';
                    END IF;
                END IF;
                v_n := v_n + 1;
                PERFORM public.fngenericcost_addlayertracked(p_m, v_row.q, v_row.c, v_row.bid, v_row.uid, v_n, p_backfill);
            END LOOP;
            v_action := 'Layer';
        ELSE
            v_left := p_m.quantity;
            IF p_m.referencetype IS NOT NULL AND p_m.referenceid IS NOT NULL THEN
                v_left := public.fngenericcost_restore(p_m, v_left);
                IF v_left < p_m.quantity THEN v_action := 'Restore'; END IF;
            END IF;
            IF v_left > 0.0000005 THEN
                RAISE EXCEPTION 'TrackingRequired: % is tracked by %. This movement adds % without saying which %.',
                    v_name, lower(v_method), trim(to_char(v_left, 'FM999999990.###')),
                    CASE v_method WHEN 'Serial' THEN 'items' ELSE 'batch' END USING ERRCODE = 'P0001';
            END IF;
            PERFORM public.fngenericinventory_adoptrestored(p_m);   -- 702
        END IF;

    ELSIF p_m.quantity < 0 THEN
        IF v_rows IS NOT NULL THEN
            FOR v_row IN
                SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                       SUM((x->>'quantity')::numeric) AS q
                FROM jsonb_array_elements(v_rows) x GROUP BY 1, 2 ORDER BY 1, 2
            LOOP
                PERFORM public.fngenericinventory_checkout(p_m, v_row.bid, v_row.uid, v_row.q);
                PERFORM public.fngenericcost_drawtracked(p_m, v_row.q, v_row.bid, v_row.uid);
            END LOOP;
            v_action := 'Draw';
        ELSE
            v_left := -p_m.quantity;
            IF p_m.movementtype = 'Reversal' AND p_m.reason ~ '^Reversal of production #[0-9]+' THEN
                v_prodno := substring(p_m.reason FROM '#([0-9]+)')::integer;
                v_left   := public.fngenericcost_retire(p_m, v_left, v_prodno);
            ELSIF p_m.referencetype IS NOT NULL AND p_m.referenceid IS NOT NULL THEN
                v_left := public.fngenericcost_retire(p_m, v_left, NULL);
            END IF;
            IF v_left < -p_m.quantity THEN v_action := 'Retire'; END IF;
            IF v_left > 0.0000005 THEN
                IF p_m.movementtype = 'PurchaseReversal' THEN
                    RAISE EXCEPTION 'Some of the stock from purchase #% is no longer available (sold, adjusted or used), so it cannot be reversed.',
                        p_m.referenceid USING ERRCODE = 'P0001';
                END IF;
                IF p_m.reversesmovementid IS NOT NULL THEN
                    RAISE EXCEPTION 'Part of the stock this movement added has already been used (% units), so it cannot be reversed exactly.',
                        trim(to_char(v_left, 'FM999999990.###')) USING ERRCODE = 'P0001';
                END IF;
                RAISE EXCEPTION 'TrackingRequired: % is tracked by %. This movement removes % without saying which %.',
                    v_name, lower(v_method), trim(to_char(v_left, 'FM999999990.###')),
                    CASE v_method WHEN 'Serial' THEN 'items' ELSE 'batch' END USING ERRCODE = 'P0001';
            END IF;
        END IF;
    END IF;

    PERFORM public.fngenericinventory_recordtracking(p_m);
    RETURN v_action;
END $function$;

-- ─── sale lines keep their "tracking" ─────────────────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericsale_insert(p_farmid text, p_saledate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_genericcustomerid integer DEFAULT NULL::integer, p_branchid integer DEFAULT NULL::integer, p_salestype text DEFAULT 'WalkInSale'::text, p_saleschannel text DEFAULT NULL::text, p_salespersonstaffid integer DEFAULT NULL::integer, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0, p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL::text, p_genericcashaccountid integer DEFAULT NULL::integer, p_receiptnumber text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_createdby text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_applycreditamount numeric DEFAULT 0, p_taxinclusive boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_saleid INT; v_subtotal NUMERIC := 0; v_total NUMERIC; v_balance NUMERIC;
    v_paymentstatus TEXT; v_saledate TIMESTAMP;
    v_autotax BOOLEAN := FALSE; v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
    v_inclusive BOOLEAN := FALSE;
BEGIN
    v_saledate := COALESCE(p_saledate, (now() AT TIME ZONE 'utc'));
    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive
      FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paymentstatus := CASE
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
        ELSE 'Partial' END;

    INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, BranchId, SalesType, SalesChannel, SalespersonStaffId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, ReceiptNumber, Status, Notes, CreatedBy, CreatedAt, ApplyCreditAmount)
    VALUES (p_farmid, v_saledate, p_genericcustomerid, p_branchid, p_salestype, p_saleschannel, p_salespersonstaffid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_receiptnumber, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'), COALESCE(p_applycreditamount, 0))
    RETURNING GenericSaleId INTO v_saleid;

    -- 673: BOTH branches now save tax columns so item tax data is never lost
    IF v_autotax THEN
        INSERT INTO GenericSaleItems (GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId, Description, Quantity, UnitPrice, DiscountAmount, CostAmount, Notes, SaleUnit, UnitFactor, TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive, TrackingDraft)
        SELECT v_saleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive, NULLIF(it.tracking, 'null'::jsonb)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX: include tax columns from the JSON items (previously dropped)
        INSERT INTO GenericSaleItems (GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId, Description, Quantity, UnitPrice, DiscountAmount, CostAmount, Notes, SaleUnit, UnitFactor, TaxRate, TaxAmount, TaxInclusive, TrackingDraft)
        SELECT v_saleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE), NULLIF(it.tracking, 'null'::jsonb)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb);
    END IF;

    RETURN v_saleid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericsale_update(p_genericsaleid integer, p_farmid text, p_saledate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_genericcustomerid integer DEFAULT NULL::integer, p_branchid integer DEFAULT NULL::integer, p_salestype text DEFAULT 'WalkInSale'::text, p_saleschannel text DEFAULT NULL::text, p_salespersonstaffid integer DEFAULT NULL::integer, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0, p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL::text, p_genericcashaccountid integer DEFAULT NULL::integer, p_receiptnumber text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_updatedby text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_applycreditamount numeric DEFAULT 0, p_taxinclusive boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text; v_subtotal numeric; v_total numeric; v_balance numeric;
    v_paystatus text; v_autotax boolean := FALSE; v_linetaxtotal numeric := 0;
    v_headertax numeric; v_inclusive boolean := FALSE;
BEGIN
    SELECT gs.status INTO v_status FROM genericsales gs
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid AND gs.isdeleted = FALSE FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Sale #% was not found.', p_genericsaleid USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft sale can be edited; sale #% is %.', p_genericsaleid, v_status USING ERRCODE = 'P0001'; END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Sale must have at least one item.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN RAISE EXCEPTION 'Item quantity must be greater than zero.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitprice numeric) WHERE it.unitprice < 0) THEN RAISE EXCEPTION 'Item unit price cannot be negative.'; END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
      FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitprice numeric, discountamount numeric);

    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax; END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paystatus := CASE
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
        ELSE 'Partial' END;

    UPDATE genericsales gs SET saledate = COALESCE(p_saledate, gs.saledate), genericcustomerid = p_genericcustomerid,
        branchid = COALESCE(p_branchid, gs.branchid), salestype = COALESCE(p_salestype, gs.salestype),
        saleschannel = COALESCE(p_saleschannel, gs.saleschannel), salespersonstaffid = COALESCE(p_salespersonstaffid, gs.salespersonstaffid),
        subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
        taxamount = v_headertax, totalamount = v_total,
        amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
        paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
        receiptnumber = p_receiptnumber, notes = p_notes,
        applycreditamount = COALESCE(p_applycreditamount, 0), updatedat = (now() AT TIME ZONE 'utc')
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid;

    DELETE FROM genericsaleitems WHERE genericsaleid = p_genericsaleid AND farmid = p_farmid;

    IF v_autotax THEN
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, genericserviceid, description, quantity, unitprice, discountamount, costamount, notes, saleunit, unitfactor, taxmode, taxprofileid, taxrate, taxamount, taxinclusive, trackingdraft)
        SELECT p_genericsaleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive, NULLIF(it.tracking, 'null'::jsonb)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX: include tax columns from the JSON items
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, genericserviceid, description, quantity, unitprice, discountamount, costamount, notes, saleunit, unitfactor, taxrate, taxamount, taxinclusive, trackingdraft)
        SELECT p_genericsaleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE), NULLIF(it.tracking, 'null'::jsonb)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb);
    END IF;

    RETURN p_genericsaleid;
END;
$function$;

DROP FUNCTION IF EXISTS public.spgenericsale_getbyid_rs2(integer, text);
CREATE OR REPLACE FUNCTION public.spgenericsale_getbyid_rs2(p_genericsaleid integer, p_farmid text)
 RETURNS TABLE(genericsaleitemid integer, genericsaleid integer, farmid text, itemtype character varying, genericproductid integer, genericserviceid integer, description character varying, quantity numeric, unitprice numeric, discountamount numeric, linetotal numeric, costamount numeric, notes character varying, saleunit character varying, unitfactor numeric, taxmode character varying, taxprofileid integer, taxrate numeric, taxamount numeric, taxinclusive boolean, trackingdraft jsonb, trackingmethod text)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT i.GenericSaleItemId, i.GenericSaleId, i.FarmId,
           i.ItemType, i.GenericProductId, i.GenericServiceId,
           i.Description, i.Quantity, i.UnitPrice,
           i.DiscountAmount, i.LineTotal, i.CostAmount,
           i.Notes, i.SaleUnit, i.UnitFactor,
           COALESCE(i.TaxMode, 'Auto'), i.TaxProfileId,
           COALESCE(i.TaxRate, 0), COALESCE(i.TaxAmount, 0),
           COALESCE(i.TaxInclusive, FALSE),
           i.trackingdraft, COALESCE(i.trackingmethod, p.trackingmethod, 'Quantity')::text
    FROM GenericSaleItems i
    LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
    WHERE i.GenericSaleId = p_genericsaleid AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericSaleItemId;
$function$;

-- ─── approval ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericsale_approve(p_genericsaleid integer, p_farmid text, p_approvedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status TEXT;
    v_customerid INT;
    v_cashaccountid INT;
    v_amountpaid NUMERIC;
    v_balance NUMERIC;
    v_totalamount NUMERIC;
    v_taxamount NUMERIC;
    v_saledate TIMESTAMP;
    v_receiptnumber TEXT;
    v_paymentmethod TEXT;
    v_applycreditamount NUMERIC;
    v_cashnewbalance NUMERIC := NULL;
    v_cashallowneg BOOLEAN;
    v_cashcurrent NUMERIC;
    v_customernewbalance NUMERIC;
    v_customerbalance NUMERIC;
    v_paymentid INT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_autotax BOOLEAN := FALSE;
BEGIN
    -- Idempotent
    IF EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid AND s.status = 'Approved') THEN
        RETURN;
    END IF;

    SELECT s.status, s.genericcustomerid, s.genericcashaccountid,
           s.amountpaid, s.balance, s.totalamount, s.taxamount, s.saledate,
           s.receiptnumber, s.paymentmethod, COALESCE(s.applycreditamount, 0)
    INTO   v_status, v_customerid, v_cashaccountid,
           v_amountpaid, v_balance, v_totalamount, v_taxamount, v_saledate,
           v_receiptnumber, v_paymentmethod, v_applycreditamount
    FROM   genericsales s
    WHERE  s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid AND s.isdeleted = FALSE
    FOR UPDATE;   -- 705: one approval at a time

    IF v_status IS NULL THEN RAISE EXCEPTION 'Sale % not found.', p_genericsaleid; END IF;
    IF v_status = 'Approved' THEN RETURN; END IF;   -- 705: approved by a concurrent call while we waited
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Sale cannot be approved from status %.', v_status; END IF;
    IF (v_amountpaid > 0 AND v_cashaccountid IS NULL) THEN RAISE EXCEPTION 'AmountPaid > 0 but no cash account set.'; END IF;

    v_balance := GREATEST(v_totalamount - v_amountpaid - v_applycreditamount, 0);
    IF (v_balance > 0 AND v_customerid IS NULL) THEN RAISE EXCEPTION 'Unpaid balance but no customer attached.'; END IF;

    -- Check auto-tax enabled
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    -- Credit pre-flight
    IF (v_applycreditamount > 0) THEN
        IF v_customerid IS NULL THEN RAISE EXCEPTION 'Cannot apply credit without a customer.'; END IF;
        SELECT c.currentbalance INTO v_customerbalance
        FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid FOR UPDATE;
        IF v_customerbalance IS NULL THEN RAISE EXCEPTION 'Customer not found.'; END IF;
        IF v_customerbalance >= 0 THEN RAISE EXCEPTION 'Customer has no credit (balance: %).', v_customerbalance; END IF;
        IF v_applycreditamount > ABS(v_customerbalance) THEN RAISE EXCEPTION 'Credit requested (%) exceeds available (%).', v_applycreditamount, ABS(v_customerbalance); END IF;
    END IF;

    -- 705: lock the stocked products in a fixed order (no oversell between two approvals)
    PERFORM 1 FROM genericproducts p
    WHERE p.farmid = p_farmid AND p.genericproductid IN (SELECT i.genericproductid FROM genericsaleitems i
                                                         WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product')
    ORDER BY p.genericproductid FOR UPDATE;
    UPDATE genericsaleitems i SET trackingmethod = p.trackingmethod
    FROM genericproducts p
    WHERE p.genericproductid = i.genericproductid AND p.farmid = p_farmid AND i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product';

    -- Stock pre-flight
    IF EXISTS (
        SELECT 1 FROM genericsaleitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND p.trackinventory = TRUE
          AND p.currentstock - (i.quantity * i.unitfactor) < 0
    ) THEN RAISE EXCEPTION 'Insufficient stock for one or more products.'; END IF;

    -- 608/678: every stock line sells its own project's stock (all lines together).
    PERFORM public.fngenericsale_scopecheck(p_farmid, p_genericsaleid);

    -- Cash pre-flight
    IF (v_amountpaid > 0) THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_cashallowneg, v_cashcurrent
        FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid LIMIT 1;
        IF v_cashcurrent IS NULL THEN RAISE EXCEPTION 'Cash account not found.'; END IF;
        v_cashnewbalance := v_cashcurrent + v_amountpaid;
    END IF;

    -- ===================== TRANSACTION BODY =====================

    -- 1. Mark approved
    UPDATE genericsales s SET status = 'Approved', approvedby = p_approvedby, approvedat = v_now, updatedat = v_now,
           balance = v_balance,
           paymentstatus = CASE WHEN (v_amountpaid + v_applycreditamount) >= v_totalamount THEN 'Paid'
                                WHEN (v_amountpaid + v_applycreditamount) > 0 THEN 'Partial' ELSE 'Unpaid' END
    WHERE s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid;

    -- 2. Stock out (base units)
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, unitsellingprice, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat,
        consumescopekind, consumeprojectid, consumefallback, genericsaleitemid, trackingdetail)
    SELECT p_farmid, i.genericproductid, v_saledate, 'SaleOut',
           -(i.quantity * i.unitfactor), p.costprice, i.unitprice / i.unitfactor, p.costprice * i.quantity * i.unitfactor,
           'Sale', p_genericsaleid,
           'Sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text)
               || CASE WHEN i.saleunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.saleunit || ')' ELSE '' END,
           p_approvedby, p_approvedby, v_now,
           sc.scopekind, sc.projectid, COALESCE(sc.fallback, false), i.genericsaleitemid,
           public.fngenericsale_linetracking(p_farmid, i.genericsaleitemid, sc.scopekind, sc.projectid, COALESCE(sc.fallback, false))   -- 705
    FROM genericsaleitems i
    CROSS JOIN LATERAL public.fngenericsale_linescope(p_farmid, p_genericsaleid, i.genericsaleitemid) sc
    INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
    WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND p.trackinventory = TRUE
    ORDER BY i.genericsaleitemid;

    UPDATE genericproducts p SET currentstock = p.currentstock - x.qty, updatedat = v_now
    FROM (SELECT i.genericproductid, SUM(i.quantity * i.unitfactor) AS qty
          FROM genericsaleitems i WHERE i.genericsaleid = p_genericsaleid AND i.farmid = p_farmid AND i.itemtype = 'Product' GROUP BY i.genericproductid) x
    WHERE x.genericproductid = p.genericproductid AND p.trackinventory = TRUE AND p.farmid = p_farmid;

    -- 3. Customer ledger: SaleDebit for GROSS invoice (including tax — customer owes full amount)
    IF (v_customerid IS NOT NULL AND v_totalamount > 0) THEN
        SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        v_customernewbalance := v_customerbalance + v_totalamount;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_customerid, v_saledate, 'SaleDebit', p_genericsaleid, v_totalamount, 0, v_customernewbalance, 'Sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
        UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
    END IF;

    -- 4. Customer payment
    IF (v_amountpaid > 0) THEN
        INSERT INTO genericcustomerpayments (farmid, genericcustomerid, paymentdate, amount, paymentmethod, genericcashaccountid, linkedsaleid, status, notes, createdby, paymentgroupid)
        VALUES (p_farmid, v_customerid, v_saledate, v_amountpaid, COALESCE(v_paymentmethod, 'Cash'), v_cashaccountid, p_genericsaleid, 'Approved', 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby, gen_random_uuid())
        RETURNING genericcustomerpaymentid INTO v_paymentid;

        IF (v_customerid IS NOT NULL) THEN
            SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
            v_customernewbalance := v_customerbalance - v_amountpaid;
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, paymentid, debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, v_customerid, v_saledate, 'PaymentCredit', v_paymentid, 0, v_amountpaid, v_customernewbalance, 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
            UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        END IF;

        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_cashaccountid, v_saledate, 'CashIn', 'CustomerPayment', v_paymentid, v_amountpaid, v_cashnewbalance, 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby, p_approvedby, v_now);
        UPDATE genericcashaccounts ca SET currentbalance = v_cashnewbalance, updatedat = v_now WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid;
    END IF;

    -- 5. Credit application
    IF (v_applycreditamount > 0 AND v_customerid IS NOT NULL) THEN
        -- 489/688: credit left by customer payments is used up, oldest first.
        PERFORM public.fngenericcustomercredit_consume(p_farmid, v_customerid, v_applycreditamount);
        SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        v_customernewbalance := v_customerbalance + v_applycreditamount;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_customerid, v_saledate, 'CreditApplied', p_genericsaleid, v_applycreditamount, 0, v_customernewbalance, 'Credit applied to sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
        UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        INSERT INTO genericcustomercreditapplications (farmid, genericcustomerid, genericsaleid, amountapplied, applicationdate, description, createdby)
        VALUES (p_farmid, v_customerid, p_genericsaleid, v_applycreditamount, v_saledate, 'Credit applied to sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
    END IF;

    -- ===================== TAX RECOGNITION (new for 630) =====================
    -- Persist output tax into the tax ledger when auto-tax is enabled
    IF v_autotax AND COALESCE(v_taxamount, 0) > 0 THEN
        -- Per-line tax components
        INSERT INTO GenericTransactionTaxComponents (
            FarmId, SourceType, SourceId, SourceLineId, GenericTaxProfileId,
            ComponentName, TaxRate, TaxableAmount, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount,
            TransactionDate, Status
        )
        SELECT p_farmid, 'Sale', p_genericsaleid, i.GenericSaleItemId, i.TaxProfileId,
               COALESCE(i.TaxMode, 'Auto'), COALESCE(i.TaxRate, 0),
               i.LineTotal, COALESCE(i.TaxAmount, 0), COALESCE(i.TaxInclusive, FALSE),
               'NotApplicable', 0, 0, 0,
               v_saledate::date, 'Active'
        FROM GenericSaleItems i
        WHERE i.GenericSaleId = p_genericsaleid AND COALESCE(i.TaxAmount, 0) > 0;

        -- Tax ledger: output tax liability
        INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId, DebitAmount, CreditAmount, TaxRate, Description, CreatedBy)
        VALUES (p_farmid, v_saledate::date, 'OutputTax', 'Sale', p_genericsaleid,
                v_taxamount, 0, NULL,
                'Output tax on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
    END IF;
END;
$function$;

-- what a return line brings back: the batches / items named, normalised; none named
-- is fine for batches (latest drawn first) and for returning every item still out,
-- but a partial return of serial items must say which ones
CREATE OR REPLACE FUNCTION public.fngenericsale_returntracking(
    p_farmid text, p_item genericsaleitems, p_qty numeric, p_returnable numeric, p_rows jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_method text;
    v_name   text;
    v_base   numeric := p_qty * COALESCE(NULLIF(p_item.unitfactor, 0), 1);
    v_sum    numeric;
    v_out    jsonb;
BEGIN
    IF p_item.itemtype <> 'Product' OR p_item.genericproductid IS NULL THEN RETURN NULL; END IF;
    v_method := public.fngenericinventory_method(p_farmid, p_item.genericproductid);
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_item.genericproductid;
    IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
        IF v_method = 'Serial' AND p_qty < p_returnable - 0.0000005 THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — say which of the items sold are coming back.', v_name USING ERRCODE = 'P0001';
        END IF;
        RETURN NULL;
    END IF;
    SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
               'batchId', NULLIF(x->>'batchId', '')::integer, 'unitId', NULLIF(x->>'unitId', '')::integer,
               'quantity', CASE WHEN v_method = 'Serial' THEN 1 ELSE NULLIF(x->>'quantity', '')::numeric END))),
           SUM(CASE WHEN v_method = 'Serial' THEN 1 ELSE NULLIF(x->>'quantity', '')::numeric END)
    INTO v_out, v_sum FROM jsonb_array_elements(p_rows) x;
    IF ABS(COALESCE(v_sum, 0) - v_base) > 0.0005 THEN
        RAISE EXCEPTION 'TrackingIncomplete: % — % returned, but the batches / items named add up to %.', v_name,
            trim(to_char(v_base, 'FM999999990.###')), trim(to_char(COALESCE(v_sum, 0), 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    RETURN v_out;
END $$;

-- ─── returns restore the batches / items named ──────────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericsale_return(p_farmid text, p_saleid integer, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    s        genericsales%ROWTYPE;
    v_id     integer;
    v_ln     record;
    v_i      genericsaleitems%ROWTYPE;
    v_qty    numeric;
    v_frac   numeric;
    v_la     numeric; v_hd numeric; v_rev numeric; v_tax numeric; v_cr numeric;
    v_trev   numeric := 0; v_ttax numeric := 0; v_tcr numeric := 0;
    v_handling text := COALESCE(NULLIF(p_input->>'handling', ''), 'Credit');
    v_acct   integer := NULLIF(p_input->>'cashAccountId', '')::int;
    v_reason text := btrim(COALESCE(p_input->>'reason', ''));
    v_date   timestamp := COALESCE(NULLIF(p_input->>'date', '')::timestamp, (now() AT TIME ZONE 'utc'));
    v_now    timestamp := (now() AT TIME ZONE 'utc');
    v_key    text := NULLIF(p_input->>'requestKey', '');
    v_out    integer; v_mv integer; v_bal numeric; v_paid numeric; v_tx integer;
    v_sc     record; v_loss integer[]; v_ref text; v_res jsonb; v_cust integer;
    v_mvrow  genericstockmovements%ROWTYPE;
BEGIN
    IF v_key IS NOT NULL THEN
        SELECT salereturnid INTO v_id FROM genericsalereturns WHERE farmid = p_farmid AND requestkey = v_key;
        IF v_id IS NOT NULL THEN RETURN public.fngenericsalereturn_detail(p_farmid, v_id) || '{"duplicate": true}'::jsonb; END IF;
    END IF;
    SELECT * INTO s FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid AND NOT COALESCE(isdeleted, false) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That sale was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF s.status <> 'Approved' THEN
        RAISE EXCEPTION 'Only an approved sale can take a return (this one is %).', s.status USING ERRCODE = 'P0001';
    END IF;
    IF length(v_reason) < 3 THEN RAISE EXCEPTION 'Give a reason for the return.' USING ERRCODE = 'P0001'; END IF;
    IF v_date::date > (now() AT TIME ZONE 'utc')::date THEN RAISE EXCEPTION 'A return cannot be dated in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_date::date < s.saledate::date THEN RAISE EXCEPTION 'A return cannot be dated before the sale.' USING ERRCODE = 'P0001'; END IF;
    IF v_handling NOT IN ('Credit', 'Refund') THEN RAISE EXCEPTION 'Choose Credit the customer or Refund the money.' USING ERRCODE = 'P0001'; END IF;
    IF v_handling = 'Credit' AND s.genericcustomerid IS NULL THEN
        RAISE EXCEPTION 'A walk-in sale has no customer account to credit: refund the money instead.' USING ERRCODE = 'P0001';
    END IF;
    IF v_handling = 'Refund' AND v_acct IS NULL THEN RAISE EXCEPTION 'Choose the cash account the refund is paid from.' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_typeof(p_input->'lines') <> 'array' OR jsonb_array_length(p_input->'lines') = 0 THEN
        RAISE EXCEPTION 'Choose at least one item to return.' USING ERRCODE = 'P0001';
    END IF;

    BEGIN
        INSERT INTO genericsalereturns (farmid, genericsaleid, returndate, handling, genericcashaccountid, revenueamount, taxamount,
                                        creditamount, reason, notes, requestkey, createdby)
        VALUES (p_farmid, p_saleid, v_date, v_handling, CASE WHEN v_handling = 'Refund' THEN v_acct END, 0, 0, 0,
                v_reason, NULLIF(btrim(p_input->>'notes'), ''), v_key, p_by)
        RETURNING salereturnid INTO v_id;
        v_ref := public.fngenericsalereturn_reference(v_id);

        FOR v_ln IN SELECT (x->>'saleItemId')::int AS itemid, (x->>'quantity')::numeric AS qty,
                           COALESCE(NULLIF(x->>'condition', ''), 'Resaleable') AS cond,
                           x->'tracking' AS trk   -- 705
                    FROM jsonb_array_elements(p_input->'lines') x
        LOOP
            CONTINUE WHEN COALESCE(v_ln.qty, 0) = 0;
            IF v_ln.qty < 0 THEN RAISE EXCEPTION 'A returned quantity cannot be negative.' USING ERRCODE = 'P0001'; END IF;
            SELECT * INTO v_i FROM genericsaleitems WHERE genericsaleitemid = v_ln.itemid AND genericsaleid = p_saleid;
            IF NOT FOUND THEN RAISE EXCEPTION 'That line is not on this sale.' USING ERRCODE = 'P0001'; END IF;
            SELECT v_i.quantity - COALESCE(SUM(rl.quantity), 0) INTO v_qty FROM genericsalereturnlines rl WHERE rl.genericsaleitemid = v_ln.itemid;
            IF v_ln.qty > v_qty + 0.0000005 THEN
                RAISE EXCEPTION 'ReturnTooMuch: only % of "%" can still be returned.', trim(to_char(v_qty, 'FM999999990.###')),
                    COALESCE(NULLIF(v_i.description, ''), 'this line') USING ERRCODE = 'P0001';
            END IF;
            IF v_ln.cond NOT IN ('Resaleable', 'Damaged') THEN RAISE EXCEPTION 'Condition must be Resaleable or Damaged.' USING ERRCODE = 'P0001'; END IF;

            -- money: the sale's own figures, shares by line amount
            v_frac := v_ln.qty / v_i.quantity;
            v_la   := round(v_i.linetotal * v_frac, 2);
            v_hd   := CASE WHEN s.subtotalamount <> 0 THEN round(COALESCE(s.discountamount, 0) * v_i.linetotal / s.subtotalamount * v_frac, 2) ELSE 0 END;
            v_tax  := CASE WHEN s.subtotalamount <> 0 THEN round(COALESCE(s.taxamount, 0) * v_i.linetotal / s.subtotalamount * v_frac, 2) ELSE 0 END;
            v_rev  := v_la - v_hd;
            v_cr   := v_rev + v_tax;
            v_trev := v_trev + v_rev; v_ttax := v_ttax + v_tax; v_tcr := v_tcr + v_cr;

            v_mv := NULL; v_loss := NULL;
            IF v_i.itemtype = 'Product' AND EXISTS (SELECT 1 FROM genericproducts p WHERE p.genericproductid = v_i.genericproductid AND p.trackinventory) THEN
                SELECT genericstockmovementid INTO v_out FROM genericstockmovements
                WHERE referencetype = 'Sale' AND referenceid = p_saleid AND movementtype = 'SaleOut' AND genericsaleitemid = v_ln.itemid
                ORDER BY genericstockmovementid LIMIT 1;
                INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, unitsellingprice,
                                                   totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat,
                                                   genericsaleitemid, restoresmovementid, trackingdetail)
                SELECT p_farmid, v_i.genericproductid, v_date, 'ReturnIn', v_ln.qty * COALESCE(v_i.unitfactor, 1),
                       o.unitcost, o.unitsellingprice, abs(COALESCE(o.totalcostvalue, 0)) * v_frac,
                       'Sale', p_saleid, v_ref || ': returned from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid),
                       p_by, p_by, v_now, v_ln.itemid, v_out,
                       public.fngenericsale_returntracking(p_farmid, v_i, v_ln.qty, v_qty, v_ln.trk)   -- 705
                FROM (SELECT v_out AS id) x LEFT JOIN genericstockmovements o ON o.genericstockmovementid = x.id
                RETURNING genericstockmovementid INTO v_mv;
                UPDATE genericproducts SET currentstock = currentstock + v_ln.qty * COALESCE(v_i.unitfactor, 1), updatedat = v_now
                WHERE genericproductid = v_i.genericproductid AND farmid = p_farmid;

                IF v_ln.cond = 'Damaged' THEN
                    -- back into its own project, then written off there
                    FOR v_sc IN
                        SELECT a.scopekind, a.genericprojectid, SUM(cr.quantity) AS q,
                               -- 705: a tracked item is written off as exactly the batches / items that came back
                               CASE WHEN public.fngenericinventory_method(p_farmid, v_i.genericproductid) <> 'Quantity' THEN
                                   (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object('batchId', z.b, 'unitId', z.u, 'quantity', z.q)))
                                    FROM (SELECT l2.genericbatchid AS b, l2.genericunitid AS u, SUM(cr2.quantity) AS q
                                          FROM genericcostrestorations cr2
                                          JOIN genericcostallocations a2 ON a2.genericcostallocationid = cr2.genericcostallocationid
                                          JOIN genericcostlayers l2 ON l2.genericcostlayerid = cr2.genericcostlayerid
                                          WHERE cr2.restoringmovementid = v_mv AND a2.scopekind = a.scopekind
                                            AND a2.genericprojectid IS NOT DISTINCT FROM a.genericprojectid
                                          GROUP BY 1, 2) z) END AS trk
                        FROM genericcostrestorations cr JOIN genericcostallocations a ON a.genericcostallocationid = cr.genericcostallocationid
                        WHERE cr.restoringmovementid = v_mv GROUP BY 1, 2
                    LOOP
                        v_res := public.spgenericstockmove_post(p_farmid, jsonb_build_object(
                                     'productId', v_i.genericproductid, 'operation', 'Remove', 'quantity', v_sc.q,
                                     'reasonCode', 'Damaged', 'date', v_date,
                                     'reason', v_ref || ': returned damaged',
                                     'notes', v_ref || ': returned damaged from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid),
                                     'scope', jsonb_build_object('kind', v_sc.scopekind, 'projectId', v_sc.genericprojectid),
                                     'tracking', v_sc.trk), p_by, false);
                        v_loss := array_append(v_loss, (v_res->>'movementId')::int);
                    END LOOP;
                END IF;
            END IF;

            INSERT INTO genericsalereturnlines (salereturnid, farmid, genericsaleid, genericsaleitemid, quantity, condition,
                                                lineamount, headerdiscount, revenueamount, taxamount, creditamount, movementid, lossmovementids)
            VALUES (v_id, p_farmid, p_saleid, v_ln.itemid, v_ln.qty, v_ln.cond, v_la, v_hd, v_rev, v_tax, v_cr, v_mv, v_loss);
        END LOOP;
        IF v_tcr = 0 AND NOT EXISTS (SELECT 1 FROM genericsalereturnlines WHERE salereturnid = v_id) THEN
            RAISE EXCEPTION 'Choose at least one item to return.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericsalereturns SET revenueamount = v_trev, taxamount = v_ttax, creditamount = v_tcr WHERE salereturnid = v_id;

        v_cust := s.genericcustomerid;
        IF v_handling = 'Credit' THEN
            -- the sale's open balance first; the rest is customer credit (ledger below)
            UPDATE genericsales SET balance = GREATEST(COALESCE(balance, 0) - v_tcr, 0),
                   paymentstatus = CASE WHEN GREATEST(COALESCE(balance, 0) - v_tcr, 0) = 0 THEN 'Paid' ELSE paymentstatus END,
                   updatedat = v_now
            WHERE genericsaleid = p_saleid;
            PERFORM fngenericcustomer_postledger(p_farmid, v_cust, 'SaleReturn', p_saleid, NULL, 0, v_tcr,
                v_ref || ': items returned from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid) || ' -- ' || v_reason, p_by);
        ELSE
            v_paid := GREATEST(s.totalamount - COALESCE(s.balance, 0), 0)
                    - COALESCE((SELECT SUM(r.creditamount) FROM genericsalereturns r
                                WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid AND r.handling = 'Refund' AND r.salereturnid <> v_id), 0);
            IF v_tcr > v_paid + 0.005 THEN
                RAISE EXCEPTION 'Only % was paid on this sale and not yet refunded; credit the customer for the rest.',
                    trim(to_char(GREATEST(v_paid, 0), 'FM999999990.00')) USING ERRCODE = 'P0001';
            END IF;
            SELECT a.currentbalance - v_tcr INTO v_bal FROM genericcashaccounts a
            WHERE a.genericcashaccountid = v_acct AND a.farmid = p_farmid FOR UPDATE;
            IF v_bal IS NULL THEN RAISE EXCEPTION 'That cash account was not found in this company.' USING ERRCODE = 'P0001'; END IF;
            -- same cash path as a sale reversal's money paid back
            INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                 amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
            VALUES (p_farmid, v_acct, v_date, 'CashOut', 'SaleReversal', p_saleid, -v_tcr, v_bal,
                    v_ref || ': refund for items returned from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid), p_by, p_by, v_now)
            RETURNING genericcashtransactionid INTO v_tx;
            UPDATE genericcashaccounts SET currentbalance = v_bal, updatedat = v_now WHERE genericcashaccountid = v_acct AND farmid = p_farmid;
            UPDATE genericsalereturns SET cashtransactionid = v_tx WHERE salereturnid = v_id;
            -- the customer's account (if any) sees the return and the refund: net zero
            PERFORM fngenericcustomer_postledger(p_farmid, v_cust, 'SaleReturn', p_saleid, NULL, 0, v_tcr,
                v_ref || ': items returned -- ' || v_reason, p_by);
            PERFORM fngenericcustomer_postledger(p_farmid, v_cust, 'SaleReturnRefund', p_saleid, NULL, v_tcr, 0,
                v_ref || ': money refunded', p_by);
        END IF;

        v_res := public.fngenericsalereturn_detail(p_farmid, v_id);
        IF p_preview THEN RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW'; END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'returnId', NULL, 'reference', NULL);
    END;
    RETURN v_res || jsonb_build_object('preview', false);
END $function$;
