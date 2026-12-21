-- 702: Converting an item that already holds stock to Batch or Serial tracking,
-- and absorbing the pharmacy batches (515–540) into the tracking engine.
--
-- A conversion moves no stock and no money. It carves the item's open cost layers
-- into pieces, one per batch quantity / per unit, each piece a child layer
-- (splitfromlayerid) that keeps the parent's date, cost, scope, recognition and
-- deferred share exactly. The parent is left with nothing open.
-- Nothing is invented: every batch / identifier comes from the user (or from the
-- pharmacy records); stock nobody can name goes to an "Unbatched (before
-- tracking)" batch, flagged ispretracking. Serial stock must be fully named.
--
-- No BEGIN/COMMIT (RunMigration wraps the file). Safe to run twice.

ALTER TABLE genericstockmovementtracking ALTER COLUMN genericstockmovementid DROP NOT NULL;
ALTER TABLE genericstockmovementtracking ADD COLUMN IF NOT EXISTS genericproducttrackinghistoryid integer;

-- the item's "before tracking" batch, created on first use
CREATE OR REPLACE FUNCTION public.fngenericinventory_pretrackingbatch(p_farmid text, p_productid integer, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    SELECT b.genericinventorybatchid INTO v_id FROM genericinventorybatches b
    WHERE b.farmid = p_farmid AND b.genericproductid = p_productid AND b.ispretracking
    ORDER BY b.genericinventorybatchid LIMIT 1;
    IF v_id IS NULL THEN
        INSERT INTO genericinventorybatches (farmid, genericproductid, internalref, notes, sourcetype, ispretracking, createdby)
        VALUES (p_farmid, p_productid, public.fngenericinventory_nextbatchref(p_farmid, p_productid),
                'Unbatched (before tracking): stock held before batch tracking started; no batch number is known.',
                'Conversion', true, p_by)
        RETURNING genericinventorybatchid INTO v_id;
        INSERT INTO genericinventorybatchevents (farmid, genericinventorybatchid, action, details, createdby)
        VALUES (p_farmid, v_id, 'Created', '{"source":"Conversion","pretracking":true}', p_by);
    END IF;
    RETURN v_id;
END $$;

-- Carve p_qty out of open layer p_layerid into a child piece owned by a batch / unit.
CREATE OR REPLACE FUNCTION public.fngenericcost_carve(p_layerid integer, p_qty numeric, p_batchid integer, p_unitid integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    l      genericcostlayers%ROWTYPE;
    v_all  boolean;
    v_cost numeric;
    v_def  numeric;
    v_odt  numeric;
    v_id   integer;
BEGIN
    SELECT * INTO l FROM genericcostlayers WHERE genericcostlayerid = p_layerid FOR UPDATE;
    IF p_qty > l.remainingquantity + 0.0000005 THEN
        RAISE EXCEPTION 'Layer #% has only %.', p_layerid, l.remainingquantity USING ERRCODE = 'P0001';
    END IF;
    v_all  := p_qty >= l.remainingquantity - 0.0000005;
    v_cost := CASE WHEN v_all THEN l.remainingcost ELSE ROUND(p_qty * l.unitcost, 2) END;
    v_def  := CASE WHEN v_all THEN l.deferredremainingcost ELSE public.fngenericcost_deferredshare(l, p_qty) END;
    v_odt  := CASE WHEN l.originaldeferredtotalcost IS NULL THEN NULL ELSE v_def END;
    INSERT INTO genericcostlayers (farmid, genericproductid, sourcemovementid, sourcetype, referencetype, referenceid, purchaseid,
                                   supplierid, acquisitiondate, originalquantity, remainingquantity, unitcost, totalcost,
                                   remainingcost, costbasis, recognitionpolicy, deferredtotalcost, deferredremainingcost,
                                   isbackfilled, recognitionstamped, originaldeferredtotalcost, currentrecognitionpolicy,
                                   lastrecognitionadjustmentid, costsource, needsvaluation, recognitionstatus,
                                   scopekind, genericprojectid, originalscopekind, originalprojectid, scopesource,
                                   splitfromlayerid, transferid, genericbatchid, genericunitid)
    VALUES (l.farmid, l.genericproductid, l.sourcemovementid, l.sourcetype, l.referencetype, l.referenceid, l.purchaseid,
            l.supplierid, l.acquisitiondate, p_qty, p_qty, l.unitcost, v_cost,
            v_cost, l.costbasis, l.recognitionpolicy, v_def, v_def,
            l.isbackfilled, l.recognitionstamped, v_odt, l.currentrecognitionpolicy,
            l.lastrecognitionadjustmentid, l.costsource, l.needsvaluation, l.recognitionstatus,
            l.scopekind, l.genericprojectid, l.originalscopekind, l.originalprojectid, l.scopesource,
            l.genericcostlayerid, NULL, p_batchid, p_unitid)
    RETURNING genericcostlayerid INTO v_id;
    UPDATE genericcostlayers
    SET remainingquantity     = CASE WHEN v_all THEN 0 ELSE remainingquantity - p_qty END,
        remainingcost         = CASE WHEN v_all THEN 0 ELSE remainingcost - v_cost END,
        deferredremainingcost = CASE WHEN v_all THEN 0 ELSE deferredremainingcost - v_def END
    WHERE genericcostlayerid = p_layerid;
    RETURN v_id;
END $$;

-- Convert an item's tracking method while it holds stock.
-- Batch:  p_assignments = [{"lotNumber":"B1","expiryDate":"..","quantity":120,"preferPurchaseId":15}, …]
--         (or {"batchId":..}); what is not assigned goes to the "before tracking" batch.
-- Serial: p_assignments = [{"identifier":"SN1","layerId":(optional)}, …] — exactly one per unit in stock.
-- p_preview = true validates and returns the plan without keeping anything.
CREATE OR REPLACE FUNCTION public.spgenericproduct_converttracking(
    p_farmid text, p_productid integer, p_method text, p_assignments jsonb, p_by text, p_reason text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    p        genericproducts%ROWTYPE;
    v_open   numeric;
    v_value  numeric;
    v_asg    jsonb := COALESCE(p_assignments, '[]'::jsonb);
    v_a      record;
    v_l      record;
    v_need   numeric;
    v_take   numeric;
    v_bid    integer;
    v_uid    integer;
    v_hist   integer;
    v_pieces jsonb := '[]'::jsonb;
    v_unass  numeric;
    v_after  numeric;
    v_layer  integer;
BEGIN
    IF p_method NOT IN ('Batch', 'Serial') THEN
        RAISE EXCEPTION 'Convert to Batch or Serial tracking.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || p_farmid || ':' || p_productid));
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item not found.' USING ERRCODE = 'P0001'; END IF;
    IF p.trackingmethod <> 'Quantity' THEN
        RAISE EXCEPTION 'ConvertBlocked: % is already tracked by %.', p.productname, lower(p.trackingmethod) USING ERRCODE = 'P0001';
    END IF;
    IF p.trackinventory = false THEN
        RAISE EXCEPTION 'ConvertBlocked: % does not track stock.', p.productname USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(l.remainingquantity), 0), COALESCE(SUM(l.remainingcost), 0) INTO v_open, v_value
    FROM genericcostlayers l WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0;

    IF ABS(v_open - COALESCE(p.currentstock, 0)) > 0.0005 THEN
        RAISE EXCEPTION 'ConvertBlocked: Recorded stock (%) does not match its cost history (%). Run "Reconcile stock" first.',
            trim(to_char(COALESCE(p.currentstock, 0), 'FM999999990.###')), trim(to_char(v_open, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericcostallocations a WHERE a.farmid = p_farmid AND a.genericproductid = p_productid
               AND a.kind = 'Provisional' AND public.fngenericcost_provisionalopen(a.genericcostallocationid) > 0.0005) THEN
        RAISE EXCEPTION 'ConvertBlocked: Some of % was sold before any cost was recorded. Record the missing purchase or opening stock first.',
            p.productname USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericinventoryreservations r WHERE r.farmid = p_farmid AND r.genericproductid = p_productid
               AND COALESCE(r.status, 'Active') = 'Active') THEN
        RAISE EXCEPTION 'ConvertBlocked: % has customer-order reservations. Fulfil or release them first.', p.productname USING ERRCODE = 'P0001';
    END IF;
    IF p_method = 'Serial' AND v_open <> trunc(v_open) THEN
        RAISE EXCEPTION 'ConvertBlocked: % holds % — individual tracking needs whole units.',
            p.productname, trim(to_char(v_open, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    IF p_method = 'Serial' AND jsonb_array_length(v_asg) <> v_open THEN
        RAISE EXCEPTION 'ConvertIncomplete: % has % in stock; % identifiers were given. Give one per item.',
            p.productname, trim(to_char(v_open, 'FM999999990.###')), jsonb_array_length(v_asg) USING ERRCODE = 'P0001';
    END IF;
    IF p_method = 'Batch' AND (SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) FROM jsonb_array_elements(v_asg) x) > v_open + 0.0005 THEN
        RAISE EXCEPTION 'ConvertInvalid: The batches add up to more than the % in stock.', trim(to_char(v_open, 'FM999999990.###'))
            USING ERRCODE = 'P0001';
    END IF;

    -- switch the method first so the batch / unit helpers read the new settings
    UPDATE genericproducts SET trackingmethod = p_method, updatedat = (now() AT TIME ZONE 'utc'), updatedby = p_by
    WHERE genericproductid = p_productid;
    INSERT INTO genericproducttrackinghistory (farmid, genericproductid, oldmethod, newmethod, reason, changedby)
    VALUES (p_farmid, p_productid, 'Quantity', p_method, COALESCE(p_reason, 'Converted with stock on hand'), p_by)
    RETURNING genericproducttrackinghistoryid INTO v_hist;

    FOR v_a IN SELECT x AS spec, ord FROM jsonb_array_elements(v_asg) WITH ORDINALITY AS t(x, ord) ORDER BY ord LOOP
        IF p_method = 'Batch' THEN
            v_bid  := public.fngenericinventory_ensurebatch(p_farmid, p_productid, v_a.spec, p_by, 'Conversion', v_hist);
            v_uid  := NULL;
            v_need := (v_a.spec->>'quantity')::numeric;
            IF v_need IS NULL OR v_need <= 0 THEN
                RAISE EXCEPTION 'ConvertInvalid: Batch line % needs a quantity.', v_a.ord USING ERRCODE = 'P0001';
            END IF;
        ELSE
            v_uid  := public.fngenericinventory_ensureunit(p_farmid, p_productid, v_a.spec, p_by);
            v_bid  := NULL;
            v_need := 1;
            IF EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericunitid = v_uid AND l.remainingquantity > 0) THEN
                RAISE EXCEPTION 'DuplicateUnit: % is listed twice.', public.fngenericinventory_unitlabel(v_uid) USING ERRCODE = 'P0001';
            END IF;
        END IF;
        -- preferred source first (the batch's own purchase / a named layer), then oldest stock
        FOR v_l IN
            SELECT l.genericcostlayerid, l.remainingquantity FROM genericcostlayers l
            WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0
              AND l.genericbatchid IS NULL AND l.genericunitid IS NULL
            ORDER BY (l.genericcostlayerid = NULLIF(v_a.spec->>'layerId', '')::integer) DESC NULLS LAST,
                     (l.purchaseid = NULLIF(v_a.spec->>'preferPurchaseId', '')::integer) DESC NULLS LAST,
                     l.acquisitiondate, l.genericcostlayerid
        LOOP
            EXIT WHEN v_need <= 0.0000005;
            v_take := LEAST(v_need, v_l.remainingquantity);
            v_layer := public.fngenericcost_carve(v_l.genericcostlayerid, v_take, v_bid, v_uid);
            v_pieces := v_pieces || jsonb_build_object('fromLayer', v_l.genericcostlayerid, 'layer', v_layer,
                                                       'batchId', v_bid, 'unitId', v_uid, 'quantity', v_take);
            v_need := v_need - v_take;
        END LOOP;
        IF v_need > 0.0000005 THEN
            RAISE EXCEPTION 'ConvertInvalid: Not enough stock is left for line %.', v_a.ord USING ERRCODE = 'P0001';
        END IF;
    END LOOP;

    -- whatever nobody named
    SELECT COALESCE(SUM(l.remainingquantity), 0) INTO v_unass FROM genericcostlayers l
    WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0
      AND l.genericbatchid IS NULL AND l.genericunitid IS NULL;
    IF v_unass > 0.0000005 THEN
        IF p_method = 'Serial' THEN
            RAISE EXCEPTION 'ConvertIncomplete: % in stock has no identifier.', trim(to_char(v_unass, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_bid := public.fngenericinventory_pretrackingbatch(p_farmid, p_productid, p_by);
        FOR v_l IN SELECT l.genericcostlayerid, l.remainingquantity FROM genericcostlayers l
                   WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0
                     AND l.genericbatchid IS NULL AND l.genericunitid IS NULL ORDER BY l.genericcostlayerid LOOP
            v_layer := public.fngenericcost_carve(v_l.genericcostlayerid, v_l.remainingquantity, v_bid, NULL);
            v_pieces := v_pieces || jsonb_build_object('fromLayer', v_l.genericcostlayerid, 'layer', v_layer,
                                                       'batchId', v_bid, 'quantity', v_l.remainingquantity, 'pretracking', true);
        END LOOP;
    END IF;

    -- record the carve in the tracking history (no movement: nothing physically moved)
    INSERT INTO genericstockmovementtracking (farmid, genericstockmovementid, genericproductid, genericbatchid, genericunitid,
                                              genericcostlayerid, kind, quantity, cost, genericproducttrackinghistoryid)
    SELECT p_farmid, NULL, p_productid, l.genericbatchid, l.genericunitid, l.genericcostlayerid, 'Convert', l.remainingquantity,
           l.remainingcost, v_hist
    FROM genericcostlayers l
    WHERE l.genericcostlayerid IN (SELECT (x->>'layer')::integer FROM jsonb_array_elements(v_pieces) x);

    UPDATE genericinventorybatches b
    SET qtyonhand = COALESCE((SELECT SUM(l.remainingquantity) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid), 0)
    WHERE b.farmid = p_farmid AND b.genericproductid = p_productid;
    UPDATE genericinventoryunits u
    SET ownership = 'Owned', physical = 'InStock', disposition = 'None', acquisitioncount = u.acquisitioncount + 1,
        currentlayerid = (SELECT l.genericcostlayerid FROM genericcostlayers l
                          WHERE l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0 LIMIT 1),
        updatedat = (now() AT TIME ZONE 'utc')
    WHERE u.farmid = p_farmid AND u.genericproductid = p_productid
      AND EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0)
      AND u.ownership = 'NotOwned';

    -- nothing financial may have changed
    SELECT COALESCE(SUM(l.remainingcost), 0) INTO v_after FROM genericcostlayers l
    WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0;
    IF ABS(v_after - v_value) > 0.005 THEN
        RAISE EXCEPTION 'Conversion would change the stock value (% → %); nothing was changed.', v_value, v_after USING ERRCODE = 'P0001';
    END IF;

    UPDATE genericproducttrackinghistory SET conversion = jsonb_build_object('pieces', v_pieces, 'quantity', v_open, 'value', v_value)
    WHERE genericproducttrackinghistoryid = v_hist;

    IF p_preview THEN
        RAISE EXCEPTION USING ERRCODE = 'GPRVW', MESSAGE = 'preview',
            DETAIL = jsonb_build_object('quantity', v_open, 'value', v_value, 'pieces', jsonb_array_length(v_pieces),
                                        'pretracking', COALESCE(v_unass, 0))::text;
    END IF;
    RETURN jsonb_build_object('historyId', v_hist, 'quantity', v_open, 'value', v_value, 'pieces', jsonb_array_length(v_pieces),
                              'unbatched', COALESCE(v_unass, 0));
END $$;

-- A stock-in that restores a draw made BEFORE the item was converted lands on
-- the parent layer, which has no batch / unit. Batch items put it in the
-- "before tracking" batch; Serial items cannot guess the identity.
CREATE OR REPLACE FUNCTION public.fngenericinventory_adoptrestored(p_m genericstockmovements)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_r   record;
    v_bid integer;
BEGIN
    FOR v_r IN
        SELECT l.genericcostlayerid, SUM(r.quantity) AS q
        FROM genericcostrestorations r JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
        WHERE r.restoringmovementid = p_m.genericstockmovementid AND l.genericbatchid IS NULL AND l.genericunitid IS NULL
        GROUP BY l.genericcostlayerid
    LOOP
        IF p_m.trackingmethod = 'Serial' OR public.fngenericinventory_method(p_m.farmid, p_m.genericproductid) = 'Serial' THEN
            RAISE EXCEPTION 'TrackingRequired: This stock left before the item was tracked individually, so the system cannot tell which item is coming back. Add it as a stock addition with its identifier instead.'
                USING ERRCODE = 'P0001';
        END IF;
        v_bid := public.fngenericinventory_pretrackingbatch(p_m.farmid, p_m.genericproductid, p_m.createdby);
        -- the restored quantity is on the parent: carve that much off into the batch
        PERFORM public.fngenericcost_carve(v_r.genericcostlayerid, LEAST(v_r.q, (SELECT remainingquantity FROM genericcostlayers
                                                                              WHERE genericcostlayerid = v_r.genericcostlayerid)), v_bid, NULL);
        INSERT INTO genericstockmovementtracking (farmid, genericstockmovementid, genericproductid, genericbatchid, genericunitid,
                                                  genericcostlayerid, kind, quantity, cost)
        VALUES (p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, v_bid, NULL, v_r.genericcostlayerid, 'Restore', v_r.q, 0);
    END LOOP;
END $$;

-- 701's tracked engine, with the pre-conversion restore handled
CREATE OR REPLACE FUNCTION public.fngenericcost_processtracked(p_m genericstockmovements, p_backfill boolean)
RETURNS text LANGUAGE plpgsql AS $$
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
        IF v_rows IS NOT NULL THEN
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
END $$;

-- ─── pharmacy absorption ────────────────────────────────────────────────────
-- Every item with pharmacy batches becomes Batch-tracked. Each pharmacy batch
-- becomes a physical batch (depleted ones too, for history); its remaining
-- quantity is carved from the item's layers, its own purchase's layer first.
DO $absorb$
DECLARE
    v_p    record;
    v_b    record;
    v_asg  jsonb;
    v_new  integer;
    v_rem  numeric;
BEGIN
    FOR v_p IN
        SELECT DISTINCT p.farmid::text AS farmid, p.genericproductid, p.productname, p.trackingmethod
        FROM genericproducts p
        WHERE EXISTS (SELECT 1 FROM genericproductbatches b WHERE b.genericproductid = p.genericproductid AND b.isdeleted = false)
          AND p.trackingmethod = 'Quantity' AND p.trackinventory = true
    LOOP
        SELECT COALESCE(SUM(b.quantityremaining), 0) INTO v_rem FROM genericproductbatches b
        WHERE b.genericproductid = v_p.genericproductid AND b.isdeleted = false;
        IF v_rem > (SELECT COALESCE(SUM(l.remainingquantity), 0) FROM genericcostlayers l
                    WHERE l.genericproductid = v_p.genericproductid AND l.remainingquantity > 0) + 0.0005 THEN
            RAISE NOTICE '702: % (#%) skipped — its batches hold more than its stock; left on quantity tracking.',
                v_p.productname, v_p.genericproductid;
            CONTINUE;
        END IF;

        v_asg := '[]'::jsonb;
        FOR v_b IN SELECT b.* FROM genericproductbatches b
                   WHERE b.genericproductid = v_p.genericproductid AND b.isdeleted = false
                   ORDER BY b.expirydate NULLS LAST, b.genericproductbatchid LOOP
            -- pharmacy batch numbers were free text; two rows may share one number with the same expiry
            IF v_b.quantityremaining > 0 THEN
                v_asg := v_asg || jsonb_build_object(
                    'lotNumber', NULLIF(btrim(v_b.batchnumber), ''), 'expiryDate', v_b.expirydate,
                    'quantity', v_b.quantityremaining, 'preferPurchaseId', v_b.genericpurchaseid,
                    'legacy', v_b.genericproductbatchid);
            END IF;
        END LOOP;

        PERFORM public.spgenericproduct_converttracking(v_p.farmid, v_p.genericproductid, 'Batch', v_asg,
                                                        'system', 'Pharmacy batches moved to batch tracking (702)', false);
        -- expiry dates mattered in the pharmacy; keep the safe default
        UPDATE genericproducttracking SET requireexpiry = true
        WHERE genericproductid = v_p.genericproductid;
        INSERT INTO genericproducttracking (genericproductid, farmid, requireexpiry, pickmethod)
        SELECT v_p.genericproductid, v_p.farmid, true, 'FEFO'
        WHERE NOT EXISTS (SELECT 1 FROM genericproducttracking t WHERE t.genericproductid = v_p.genericproductid);

        -- link each new batch to the pharmacy row it came from; keep depleted batches too
        FOR v_b IN SELECT b.* FROM genericproductbatches b
                   WHERE b.genericproductid = v_p.genericproductid AND b.isdeleted = false
                   ORDER BY b.genericproductbatchid LOOP
            SELECT x.genericinventorybatchid INTO v_new FROM genericinventorybatches x
            WHERE x.genericproductid = v_p.genericproductid AND x.legacybatchid IS NULL AND NOT x.ispretracking
              AND lower(COALESCE(x.lotnumber, '')) = lower(COALESCE(NULLIF(btrim(v_b.batchnumber), ''), ''))
              AND x.expirydate IS NOT DISTINCT FROM v_b.expirydate
            ORDER BY x.genericinventorybatchid LIMIT 1;
            IF v_new IS NULL AND v_b.quantityremaining = 0 THEN
                INSERT INTO genericinventorybatches (farmid, genericproductid, internalref, lotnumber, expirydate, sourcetype,
                                                     sourceid, legacybatchid, notes, createdby)
                VALUES (v_p.farmid, v_p.genericproductid, public.fngenericinventory_nextbatchref(v_p.farmid, v_p.genericproductid),
                        CASE WHEN EXISTS (SELECT 1 FROM genericinventorybatches y WHERE y.genericproductid = v_p.genericproductid
                                            AND lower(y.lotnumber) = lower(NULLIF(btrim(v_b.batchnumber), '')))
                             THEN NULL ELSE NULLIF(btrim(v_b.batchnumber), '') END,
                        v_b.expirydate, 'Pharmacy', v_b.genericpurchaseid, v_b.genericproductbatchid,
                        'Depleted pharmacy batch ' || COALESCE(v_b.batchnumber, '(no number)'), 'system');
            ELSIF v_new IS NOT NULL THEN
                UPDATE genericinventorybatches SET legacybatchid = v_b.genericproductbatchid, sourcetype = 'Pharmacy',
                       sourceid = v_b.genericpurchaseid
                WHERE genericinventorybatchid = v_new;
            END IF;
        END LOOP;
        RAISE NOTICE '702: % (#%) moved to batch tracking.', v_p.productname, v_p.genericproductid;
    END LOOP;
END $absorb$;
