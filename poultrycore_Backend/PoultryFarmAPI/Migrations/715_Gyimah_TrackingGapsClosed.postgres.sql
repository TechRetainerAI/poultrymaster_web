-- 715 (Gyimah): Advanced inventory tracking -- closing the Phase 1 gaps.
--
-- 1. Invoice documents list the batches (with expiry) or the identifiers of what each line sold
--    (spgenericinvoicedocument_getsalelines gains trackinglabels, the same labels as the sale page).
-- 2. Serialized items can come out of production: the record lists one identifier per item made
--    (spgenericproductionrecord_insert gains p_tracking). Batch output is unchanged.
-- 3. An order line of a batch-tracked item can reserve chosen batches ([{"batchId":4,"quantity":10}]).
--    The reserved quantity of a batch is held for that order: a sale, loading, write-off, transfer or
--    supplier return for anyone else can only take what is left of the batch, and automatic batch
--    picking skips it. The order's own sale / loading takes its reserved batches first.
-- 4. A driver return can say which items / batches came back (genericdriverreturnitems.trackingdraft);
--    those are put back into stock, and the rest of what was on the vehicle is what was sold.
--    Without a choice the old automatic behaviour is kept.

ALTER TABLE genericdriverreturnitems ADD COLUMN IF NOT EXISTS trackingdraft jsonb;
CREATE INDEX IF NOT EXISTS ix_genericinventoryreservations_batch
    ON genericinventoryreservations (genericbatchid) WHERE genericbatchid IS NOT NULL AND status = 'Active';

-- ─── 1. invoice lines carry the batch / identifier labels ───────────────────
DROP FUNCTION IF EXISTS public.spgenericinvoicedocument_getsalelines(text, integer);
CREATE FUNCTION public.spgenericinvoicedocument_getsalelines(p_farmid text, p_saleid integer)
 RETURNS TABLE(genericsaleitemid integer, itemtype text, genericproductid integer, genericserviceid integer, productname text, servicename text, description text, quantity numeric, unitname text, unitprice numeric, discountamount numeric, taxamount numeric, linetotal numeric, genericprojectid integer, trackinglabels jsonb)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT si.genericsaleitemid,
           si.itemtype::text,
           si.genericproductid, si.genericserviceid,
           pr.productname::text,
           sv.servicename::text,
           COALESCE(si.description, pr.productname, sv.servicename)::text,
           si.quantity,
           COALESCE(si.saleunit, 'unit')::text,
           si.unitprice, si.discountamount,
           0::numeric,
           si.linetotal,
           a.genericprojectid,
           CASE WHEN si.genericproductid IS NOT NULL AND pr.trackingmethod IN ('Batch', 'Serial')   -- 715
                THEN public.fngenericsale_linetrackinglabels(p_farmid, si.genericsaleitemid, si.trackingdraft) END
    FROM   genericsaleitems si
    LEFT   JOIN genericproducts pr ON pr.genericproductid = si.genericproductid
    LEFT   JOIN genericservices sv ON sv.genericserviceid = si.genericserviceid
    LEFT   JOIN genericprojectallocations a
           ON a.sourcetype = 'SaleLine'
           AND a.sourceid = si.genericsaleid
           AND a.sourcelineid = si.genericsaleitemid
           AND a.status = 'Active'
           AND a.farmid = p_farmid
    WHERE  si.genericsaleid = p_saleid
    AND    EXISTS (SELECT 1 FROM genericsales s
                   WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid)
    ORDER  BY si.genericsaleitemid;
$function$;

-- ─── 2. production: serialized output, one identifier per item ──────────────
DROP FUNCTION IF EXISTS public.spgenericproductionrecord_insert(text, integer, numeric, timestamp without time zone, numeric, text, text, text, text);
CREATE OR REPLACE FUNCTION public.spgenericproductionrecord_insert(p_farmid text, p_genericproductid integer, p_quantityproduced numeric, p_productiondate timestamp without time zone, p_unitcost numeric DEFAULT 0, p_batchnumber text DEFAULT NULL::text, p_materialsused text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_createdby text DEFAULT NULL::text, p_tracking jsonb DEFAULT NULL::jsonb)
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
  IF v_method = 'Serial' THEN   -- 715: each item made needs its identifier
    IF p_tracking IS NULL OR jsonb_typeof(p_tracking) <> 'array' OR jsonb_array_length(p_tracking) = 0 THEN
      RAISE EXCEPTION 'TrackingRequired: This item is tracked item by item. Enter the identifier of each item produced.'
        USING ERRCODE = 'P0001';
    END IF;
    IF p_quantityproduced <> trunc(p_quantityproduced) OR jsonb_array_length(p_tracking) <> p_quantityproduced THEN
      RAISE EXCEPTION 'TrackingIncomplete: % item(s) produced but % identifier(s) entered.',
        trim(to_char(p_quantityproduced, 'FM999999990.###')), jsonb_array_length(p_tracking) USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_tracking) x WHERE NULLIF(x->>'unitId', '') IS NOT NULL) THEN
      RAISE EXCEPTION 'TrackingInvalid: Produced items are new; enter their identifiers, not existing items.' USING ERRCODE = 'P0001';
    END IF;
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
  ELSIF v_method = 'Serial' THEN   -- 715: new items (or items made again), each at the unit cost
    v_trk := public.fngenericstockmove_tracking(p_farmid, p_genericproductid, 1, p_quantityproduced,
                 COALESCE(p_unitcost, 0), (SELECT jsonb_agg(x - 'cost') FROM jsonb_array_elements(p_tracking) x), p_createdby, NULL)->'rows';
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

-- ─── 3. batch reservations ─────────────────────────────────────────────────
-- quantity of a batch held by active reservations, leaving out those the movement may use
CREATE OR REPLACE FUNCTION public.fngenericinventory_batchreserved(p_batchid integer, p_orders integer[])
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(r.reservedquantity - r.releasedquantity), 0)
    FROM   genericinventoryreservations r
    WHERE  r.genericbatchid = p_batchid AND r.status = 'Active'
      AND  NOT (r.genericcustomerorderid = ANY (COALESCE(p_orders, '{}'::int[])));
$$;

-- the orders a movement serves (its sale's order, or the orders on the vehicle)
CREATE OR REPLACE FUNCTION public.fngenericinventory_movementorders(p_m genericstockmovements)
RETURNS integer[] LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN p_m.referencetype = 'Sale' THEN
            (SELECT array_agg(s.genericcustomerorderid) FROM genericsales s
             WHERE s.genericsaleid = p_m.referenceid AND s.genericcustomerorderid IS NOT NULL)
        WHEN p_m.referencetype = 'VehicleLoading' THEN
            (SELECT array_agg(DISTINCT a.genericcustomerorderid) FROM genericdeliveryassignments a
             WHERE a.genericvehicleloadingid = p_m.referenceid AND a.genericcustomerorderid IS NOT NULL)
    END;
$$;

-- FEFO / receipt-order proposal; quantities reserved for orders are not offered
CREATE OR REPLACE FUNCTION public.fngenericinventory_batchpick(p_farmid text, p_productid integer, p_qty numeric, p_scopekind text DEFAULT NULL::text, p_projectid integer DEFAULT NULL::integer, p_fallback boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    s      genericproducttracking := public.fngenericinventory_settings(p_farmid, p_productid);
    v_today date := public.fncompany_businessdate(p_farmid);
    v_left numeric := p_qty;
    v_out  jsonb := '[]'::jsonb;
    v_b    record;
    v_take numeric;
BEGIN
    FOR v_b IN
        SELECT t.* FROM (
            SELECT b.genericinventorybatchid AS bid, b.lotnumber, b.internalref, b.expirydate,
                   LEAST(SUM(l.remainingquantity),
                         b.qtyonhand - public.fngenericinventory_batchreserved(b.genericinventorybatchid, NULL)) AS avail,   -- 715
                   MIN(l.acquisitiondate) AS received
            FROM genericinventorybatches b
            JOIN genericcostlayers l ON l.genericbatchid = b.genericinventorybatchid AND l.remainingquantity > 0
            WHERE b.farmid = p_farmid AND b.genericproductid = p_productid AND b.status = 'Active'
              AND NOT (s.blockexpiredsales AND b.expirydate IS NOT NULL AND b.expirydate < v_today)
              AND (p_scopekind IS NULL
                   OR (l.scopekind = p_scopekind AND l.genericprojectid IS NOT DISTINCT FROM p_projectid)
                   OR (p_fallback AND l.scopekind = 'Unassigned'))
            GROUP BY b.genericinventorybatchid
        ) t
        WHERE t.avail > 0.0000005
        ORDER BY CASE WHEN s.pickmethod = 'FEFO' THEN t.expirydate END ASC NULLS LAST,
                 t.received ASC, t.bid ASC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_b.avail);
        v_out := v_out || jsonb_build_object('batchId', v_b.bid, 'quantity', v_take, 'lotNumber', COALESCE(v_b.lotnumber, v_b.internalref),
                                             'expiryDate', v_b.expirydate, 'available', v_b.avail);
        v_left := v_left - v_take;
    END LOOP;
    RETURN v_out;
END $function$;

-- the batches an order's own sale / loading takes: its reserved batches first, then the usual pick
CREATE OR REPLACE FUNCTION public.fngenericinventory_batchpickfor(p_farmid text, p_productid integer, p_qty numeric, p_scopekind text, p_projectid integer, p_fallback boolean, p_orders integer[])
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_left numeric := p_qty;
    v_out  jsonb := '[]'::jsonb;
    v_r    record;
    v_take numeric;
BEGIN
    IF p_orders IS NOT NULL AND array_length(p_orders, 1) > 0 THEN
        FOR v_r IN
            SELECT r.genericbatchid AS bid, SUM(r.reservedquantity - r.releasedquantity) AS q, MIN(b.qtyonhand) AS onhand
            FROM   genericinventoryreservations r
            JOIN   genericinventorybatches b ON b.genericinventorybatchid = r.genericbatchid
            WHERE  r.genericproductid = p_productid AND r.status = 'Active' AND r.genericbatchid IS NOT NULL
              AND  r.genericcustomerorderid = ANY (p_orders) AND b.status = 'Active'
            GROUP  BY r.genericbatchid ORDER BY MIN(r.genericinventoryreservationid)
        LOOP
            EXIT WHEN v_left <= 0.0000005;
            v_take := LEAST(v_left, v_r.q, v_r.onhand);
            CONTINUE WHEN v_take <= 0.0000005;
            v_out := v_out || jsonb_build_object('batchId', v_r.bid, 'quantity', v_take);
            v_left := v_left - v_take;
        END LOOP;
    END IF;
    IF v_left > 0.0000005 THEN
        v_out := v_out || COALESCE(public.fngenericinventory_batchpick(p_farmid, p_productid, v_left, p_scopekind, p_projectid, p_fallback), '[]'::jsonb);
    END IF;
    -- one row per batch
    RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object('batchId', bid, 'quantity', q) ORDER BY k), '[]'::jsonb)
            FROM (SELECT (x->>'batchId')::int AS bid, SUM((x->>'quantity')::numeric) AS q, MIN(ord) AS k
                  FROM jsonb_array_elements(v_out) WITH ORDINALITY AS t(x, ord) GROUP BY 1) z);
END $$;

-- chosen batches on order lines: reserve / release them (one reservation row per batch)
CREATE OR REPLACE FUNCTION public.fngenericorder_syncbatchreservations(p_farmid text, p_orderid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_o     record;
    v_i     record;
    v_d     record;
    v_r     record;
    v_live  boolean;
    v_cap   numeric;
    v_want  numeric;
    v_have  numeric;
    v_free  numeric;
    v_add   numeric;
    v_take  numeric;
    v_b     genericinventorybatches%ROWTYPE;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid);
    IF v_o IS NULL THEN RETURN; END IF;
    v_live := v_o.orderstatus NOT IN ('Draft', 'Cancelled', 'Closed', 'Fulfilled');

    FOR v_i IN
        SELECT oi.* FROM genericcustomerorderitems oi
        WHERE oi.genericcustomerorderid = p_orderid AND oi.genericproductid IS NOT NULL
          AND public.fngenericinventory_method(p_farmid, oi.genericproductid) = 'Batch'
          AND (jsonb_typeof(oi.trackingdraft) = 'array'
               OR EXISTS (SELECT 1 FROM genericinventoryreservations r WHERE r.genericcustomerorderitemid = oi.genericcustomerorderitemid
                          AND r.status = 'Active' AND r.genericbatchid IS NOT NULL))
    LOOP
        v_cap := CASE WHEN v_live THEN GREATEST(v_i.orderedquantity - v_i.fulfilledquantity - v_i.cancelledquantity - v_i.assignedquantity, 0)
                                       * COALESCE(NULLIF(v_i.unitfactor, 0), 1) ELSE 0 END;
        -- what each chosen batch should hold, in the order chosen, up to what the line still needs
        FOR v_d IN
            WITH d AS (
                SELECT NULLIF(x->>'batchId', '')::int AS bid, SUM(COALESCE(NULLIF(x->>'quantity', '')::numeric, 0)) AS q, MIN(ord) AS k
                FROM jsonb_array_elements(CASE WHEN jsonb_typeof(v_i.trackingdraft) = 'array' THEN v_i.trackingdraft ELSE '[]'::jsonb END)
                     WITH ORDINALITY AS t(x, ord)
                GROUP BY 1
            ), cur AS (
                SELECT r.genericbatchid AS bid, SUM(r.reservedquantity - r.releasedquantity) AS q
                FROM genericinventoryreservations r
                WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active' AND r.genericbatchid IS NOT NULL
                GROUP BY 1
            )
            SELECT COALESCE(d.bid, cur.bid) AS bid,
                   GREATEST(LEAST(COALESCE(d.q, 0), v_cap - COALESCE(SUM(d.q) OVER (ORDER BY d.k ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)), 0) AS want,
                   COALESCE(cur.q, 0) AS have
            FROM d FULL JOIN cur ON cur.bid = d.bid
            ORDER BY d.k NULLS LAST
        LOOP
            v_want := v_d.want; v_have := v_d.have;
            IF v_have > v_want + 0.0000005 THEN
                v_take := v_have - v_want;
                FOR v_r IN SELECT * FROM genericinventoryreservations r
                           WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.genericbatchid = v_d.bid AND r.status = 'Active'
                           ORDER BY r.genericinventoryreservationid DESC FOR UPDATE LOOP
                    EXIT WHEN v_take <= 0.0000005;
                    v_add := LEAST(v_take, v_r.reservedquantity - v_r.releasedquantity);
                    UPDATE genericinventoryreservations
                    SET releasedquantity = releasedquantity + v_add,
                        status = CASE WHEN reservedquantity - (releasedquantity + v_add) <= 0.0000005 THEN 'Released' ELSE 'Active' END,
                        releasedat = now()
                    WHERE genericinventoryreservationid = v_r.genericinventoryreservationid;
                    v_take := v_take - v_add;
                END LOOP;
            ELSIF v_want > v_have + 0.0000005 THEN
                SELECT * INTO v_b FROM genericinventorybatches b WHERE b.genericinventorybatchid = v_d.bid FOR UPDATE;
                IF NOT FOUND OR v_b.genericproductid <> v_i.genericproductid OR v_b.farmid <> v_o.farmid THEN
                    RAISE EXCEPTION 'TrackingInvalid: Batch #% is not this order line''s item.', v_d.bid USING ERRCODE = 'P0001';
                END IF;
                IF v_b.status = 'Blocked' THEN
                    RAISE EXCEPTION 'TrackingBlocked: % is blocked, so it cannot be reserved.', public.fngenericinventory_batchlabel(v_d.bid)
                        USING ERRCODE = 'P0001';
                END IF;
                v_free := v_b.qtyonhand - public.fngenericinventory_batchreserved(v_d.bid, ARRAY[p_orderid]) - v_have;
                v_add := v_want - v_have;
                IF v_add > v_free + 0.0000005 THEN
                    RAISE EXCEPTION 'TrackingShort: % has only % free to reserve; % asked.', initcap(public.fngenericinventory_batchlabel(v_d.bid)),
                        trim(to_char(GREATEST(v_free, 0), 'FM999999990.###')), trim(to_char(v_add, 'FM999999990.###')) USING ERRCODE = 'P0001';
                END IF;
                -- the batch takes the place of the line's plain quantity reservation (if any)
                v_take := v_add;
                FOR v_r IN SELECT * FROM genericinventoryreservations r
                           WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active'
                             AND r.genericbatchid IS NULL AND r.genericunitid IS NULL
                           ORDER BY r.genericinventoryreservationid DESC FOR UPDATE LOOP
                    EXIT WHEN v_take <= 0.0000005;
                    v_free := LEAST(v_take, v_r.reservedquantity - v_r.releasedquantity);
                    UPDATE genericinventoryreservations
                    SET releasedquantity = releasedquantity + v_free,
                        status = CASE WHEN reservedquantity - (releasedquantity + v_free) <= 0.0000005 THEN 'Released' ELSE 'Active' END,
                        releasedat = now()
                    WHERE genericinventoryreservationid = v_r.genericinventoryreservationid;
                    v_take := v_take - v_free;
                END LOOP;
                INSERT INTO genericinventoryreservations (farmid, genericcustomerorderid, genericcustomerorderitemid, genericproductid,
                                                          reservedquantity, genericprojectid, genericbatchid)
                VALUES (v_o.farmid, p_orderid, v_i.genericcustomerorderitemid, v_i.genericproductid, v_add, v_i.genericprojectid, v_d.bid);
            END IF;
        END LOOP;
    END LOOP;
END $$;

-- order lines: keep the named items (serial) or the chosen batches (batch)
CREATE OR REPLACE FUNCTION public.spgenericorder_setlinetracking(p_farmid text, p_orderitemid integer, p_tracking jsonb, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_i record;
    v_method text;
    v_sum numeric;
BEGIN
    SELECT oi.*, o.orderstatus INTO v_i FROM genericcustomerorderitems oi
    JOIN genericcustomerorders o ON o.genericcustomerorderid = oi.genericcustomerorderid
    WHERE oi.genericcustomerorderitemid = p_orderitemid AND lower(o.farmid) = lower(p_farmid)
    FOR UPDATE OF o;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order line not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_i.orderstatus IN ('Cancelled', 'Closed', 'Fulfilled') THEN
        RAISE EXCEPTION 'This order is %: its items cannot be changed.', lower(v_i.orderstatus) USING ERRCODE = 'P0001';
    END IF;
    v_method := public.fngenericinventory_method(p_farmid, v_i.genericproductid);
    IF v_method = 'Quantity' THEN
        RAISE EXCEPTION 'TrackingInvalid: Only batch or individually tracked items are chosen on an order line.' USING ERRCODE = 'P0001';
    END IF;
    IF v_method = 'Serial' THEN
        IF jsonb_typeof(p_tracking) = 'array'
           AND jsonb_array_length(p_tracking) > v_i.orderedquantity * COALESCE(NULLIF(v_i.unitfactor, 0), 1) THEN
            RAISE EXCEPTION 'TrackingInvalid: More items chosen than the line orders.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericcustomerorderitems
        SET trackingdraft = CASE WHEN jsonb_typeof(p_tracking) = 'array' AND jsonb_array_length(p_tracking) > 0
                                 THEN (SELECT jsonb_agg(jsonb_build_object('unitId', NULLIF(x->>'unitId', '')::int, 'quantity', 1))
                                       FROM jsonb_array_elements(p_tracking) x WHERE NULLIF(x->>'unitId', '') IS NOT NULL) END
        WHERE genericcustomerorderitemid = p_orderitemid;
    ELSE   -- 715: batches
        IF jsonb_typeof(p_tracking) = 'array' AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_tracking) x
                   WHERE NULLIF(x->>'batchId', '') IS NULL OR COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) <= 0) THEN
            RAISE EXCEPTION 'TrackingInvalid: Every batch row needs a batch and a quantity above 0.' USING ERRCODE = 'P0001';
        END IF;
        SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) INTO v_sum
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_tracking) = 'array' THEN p_tracking ELSE '[]'::jsonb END) x;
        IF v_sum > v_i.orderedquantity * COALESCE(NULLIF(v_i.unitfactor, 0), 1) + 0.0000005 THEN
            RAISE EXCEPTION 'TrackingInvalid: The batches chosen add up to more than the line orders.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericcustomerorderitems
        SET trackingdraft = CASE WHEN v_sum > 0
                                 THEN (SELECT jsonb_agg(jsonb_build_object('batchId', (x->>'batchId')::int, 'quantity', (x->>'quantity')::numeric))
                                       FROM jsonb_array_elements(p_tracking) x) END
        WHERE genericcustomerorderitemid = p_orderitemid;
    END IF;
    PERFORM public.fngenericorder_syncreservations(p_farmid, v_i.genericcustomerorderid, true);
    RETURN jsonb_build_object('orderItemId', p_orderitemid,
        'reserved', (SELECT COALESCE(jsonb_agg(CASE WHEN r.genericunitid IS NOT NULL
                         THEN jsonb_build_object('unitId', r.genericunitid, 'label', public.fngenericinventory_unitlabel(r.genericunitid))
                         ELSE jsonb_build_object('batchId', r.genericbatchid, 'label', public.fngenericinventory_batchlabel(r.genericbatchid),
                                                 'quantity', r.reservedquantity - r.releasedquantity) END
                         ORDER BY r.genericinventoryreservationid), '[]'::jsonb)
                     FROM genericinventoryreservations r
                     WHERE r.genericcustomerorderitemid = p_orderitemid AND r.status = 'Active'
                       AND (r.genericunitid IS NOT NULL OR r.genericbatchid IS NOT NULL)));
END $function$;

-- ─── 4. driver returns: which items / batches came back ─────────────────────
CREATE OR REPLACE FUNCTION public.spgenericdriverreturn_setlinetracking(p_farmid text, p_itemid integer, p_tracking jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_i      record;
    v_method text;
    v_back   numeric;
    v_sum    numeric;
    v_x      record;
BEGIN
    SELECT ri.*, r.status AS rstatus, r.genericvehicleloadingid AS loadingid INTO v_i
    FROM genericdriverreturnitems ri JOIN genericdriverreturns r ON r.genericdriverreturnid = ri.genericdriverreturnid
    WHERE ri.genericdriverreturnitemid = p_itemid AND lower(r.farmid) = lower(p_farmid)
    FOR UPDATE OF r;
    IF NOT FOUND THEN RAISE EXCEPTION 'Driver return line not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_i.rstatus <> 'Draft' THEN
        RAISE EXCEPTION 'This driver return is %; what came back can no longer be changed.', lower(v_i.rstatus) USING ERRCODE = 'P0001';
    END IF;
    v_method := public.fngenericinventory_method(p_farmid, v_i.genericproductid);
    IF v_method = 'Quantity' THEN
        RAISE EXCEPTION 'TrackingInvalid: Only batch or individually tracked items are chosen on a return line.' USING ERRCODE = 'P0001';
    END IF;
    -- what can have come back: everything loaded that the driver did not report sold
    v_back := COALESCE(v_i.quantityloaded, 0) - COALESCE(v_i.quantitysold, 0) - COALESCE(v_i.orderdelivered, 0);
    IF jsonb_typeof(p_tracking) <> 'array' OR jsonb_array_length(p_tracking) = 0 THEN
        UPDATE genericdriverreturnitems SET trackingdraft = NULL WHERE genericdriverreturnitemid = p_itemid;
        RETURN jsonb_build_object('itemId', p_itemid, 'tracking', '[]'::jsonb);
    END IF;
    -- every choice must be something this vehicle still carries
    FOR v_x IN SELECT x FROM jsonb_array_elements(p_tracking) x LOOP
        IF v_method = 'Serial' AND NOT EXISTS (
               SELECT 1 FROM genericstockmovementtracking t JOIN genericstockmovements m ON m.genericstockmovementid = t.genericstockmovementid
               WHERE m.referencetype = 'VehicleLoading' AND m.referenceid = v_i.loadingid AND m.genericproductid = v_i.genericproductid
                 AND t.genericunitid = NULLIF(v_x.x->>'unitId', '')::int
               GROUP BY t.genericunitid HAVING SUM(t.quantity) < 0) THEN
            RAISE EXCEPTION 'TrackingInvalid: % is not on this vehicle.', COALESCE(public.fngenericinventory_unitlabel(NULLIF(v_x.x->>'unitId', '')::int), 'That item')
                USING ERRCODE = 'P0001';
        END IF;
        IF v_method = 'Batch' AND COALESCE(NULLIF(v_x.x->>'quantity', '')::numeric, 0) > COALESCE((
               SELECT -SUM(t.quantity) FROM genericstockmovementtracking t JOIN genericstockmovements m ON m.genericstockmovementid = t.genericstockmovementid
               WHERE m.referencetype = 'VehicleLoading' AND m.referenceid = v_i.loadingid AND m.genericproductid = v_i.genericproductid
                 AND t.genericbatchid = NULLIF(v_x.x->>'batchId', '')::int), 0) + 0.0000005 THEN
            RAISE EXCEPTION 'TrackingInvalid: More of % chosen than is on this vehicle.',
                COALESCE(public.fngenericinventory_batchlabel(NULLIF(v_x.x->>'batchId', '')::int), 'that batch') USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    SELECT SUM(CASE WHEN v_method = 'Serial' THEN 1 ELSE COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) END) INTO v_sum
    FROM jsonb_array_elements(p_tracking) x;
    IF v_sum > v_back + 0.0005 THEN
        RAISE EXCEPTION 'TrackingInvalid: % chosen, but at most % can have come back.', trim(to_char(v_sum, 'FM999999990.###')),
            trim(to_char(v_back, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericdriverreturnitems
    SET trackingdraft = (SELECT jsonb_agg(CASE WHEN v_method = 'Serial'
                                               THEN jsonb_build_object('unitId', (x->>'unitId')::int, 'quantity', 1)
                                               ELSE jsonb_build_object('batchId', (x->>'batchId')::int, 'quantity', (x->>'quantity')::numeric) END)
                         FROM jsonb_array_elements(p_tracking) x)
    WHERE genericdriverreturnitemid = p_itemid;
    RETURN jsonb_build_object('itemId', p_itemid, 'tracking', (SELECT trackingdraft FROM genericdriverreturnitems WHERE genericdriverreturnitemid = p_itemid));
END $$;

-- what is on the vehicle and can be chosen as "came back"
CREATE OR REPLACE FUNCTION public.fngenericdelivery_onvehicle(p_farmid text, p_loadingid integer, p_productid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(CASE WHEN t.genericunitid IS NOT NULL
                                   THEN jsonb_build_object('unitId', t.genericunitid, 'label', public.fngenericinventory_unitlabel(t.genericunitid), 'quantity', 1)
                                   ELSE jsonb_build_object('batchId', t.genericbatchid, 'label', public.fngenericinventory_batchlabel(t.genericbatchid), 'quantity', t.q) END
                              ORDER BY t.genericbatchid, t.genericunitid), '[]'::jsonb)
    FROM (SELECT tr.genericbatchid, tr.genericunitid, -SUM(tr.quantity) AS q
          FROM genericstockmovementtracking tr JOIN genericstockmovements m ON m.genericstockmovementid = tr.genericstockmovementid
          WHERE m.farmid = p_farmid AND m.referencetype = 'VehicleLoading' AND m.referenceid = p_loadingid AND m.genericproductid = p_productid
          GROUP BY 1, 2 HAVING SUM(tr.quantity) < -0.0000005) t;
$$;

-- put-back: named items / batches come back exactly; the rest as before (newest draw first)
DROP FUNCTION IF EXISTS public.fngenericdelivery_putback(text, integer, integer, integer, numeric, text, timestamp without time zone, text, text, text);
CREATE OR REPLACE FUNCTION public.fngenericdelivery_putback(p_farmid text, p_loadingid integer, p_productid integer, p_projectid integer, p_qty numeric, p_type text, p_date timestamp without time zone, p_reason text, p_by text, p_purpose text DEFAULT NULL::text, p_tracking jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_left  NUMERIC := COALESCE(p_qty, 0);
    v_track BOOLEAN;
    v_cost  NUMERIC;
    v_farm  TEXT;
    v_r     RECORD;
    v_x     RECORD;
    v_open  NUMERIC;
    v_take  NUMERIC;
    v_want  NUMERIC;
    v_now   TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    IF v_left <= 0.0000005 THEN RETURN; END IF;
    SELECT p.trackinventory, p.costprice, p.farmid INTO v_track, v_cost, v_farm
    FROM genericproducts p WHERE p.genericproductid = p_productid AND lower(p.farmid) = lower(p_farmid) FOR UPDATE;
    IF NOT COALESCE(v_track, FALSE) THEN RETURN; END IF;

    -- 715: the items / batches the driver said came back, each from the draw that took it
    IF jsonb_typeof(p_tracking) = 'array' THEN
        FOR v_x IN SELECT NULLIF(x->>'unitId', '')::int AS uid, NULLIF(x->>'batchId', '')::int AS bid,
                          COALESCE(NULLIF(x->>'quantity', '')::numeric, 1) AS q
                   FROM jsonb_array_elements(p_tracking) x LOOP
            v_want := LEAST(v_x.q, v_left);
            FOR v_r IN
                SELECT a.consumermovementid AS mid, SUM(public.fngenericcost_allocopen(a.genericcostallocationid)) AS open
                FROM genericcostallocations a
                JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
                JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
                WHERE a.referencetype = 'VehicleLoading' AND a.referenceid = p_loadingid AND a.genericproductid = p_productid
                  AND a.kind = 'Draw' AND m.quantity < 0
                  AND (v_x.uid IS NULL OR l.genericunitid = v_x.uid) AND (v_x.bid IS NULL OR l.genericbatchid = v_x.bid)
                  AND (a.genericprojectid IS NOT DISTINCT FROM p_projectid
                       OR (NOT public.fngenericproject_enabled(p_farmid) AND p_projectid IS NULL))
                GROUP BY a.consumermovementid
                ORDER BY a.consumermovementid DESC
            LOOP
                EXIT WHEN v_want <= 0.0000005;
                CONTINUE WHEN v_r.open <= 0.0000005;
                v_take := LEAST(v_want, v_r.open);
                INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                                   referencetype, referenceid, reason, createdby, approvedby, approvedat, restoresmovementid, trackingdetail)
                VALUES (v_farm, p_productid, p_date, p_type, v_take, v_cost, 'VehicleLoading', p_loadingid,
                        left(p_reason, 250), p_by, p_by, v_now, v_r.mid,
                        jsonb_build_array(CASE WHEN v_x.uid IS NOT NULL THEN jsonb_build_object('unitId', v_x.uid, 'quantity', 1)
                                               ELSE jsonb_build_object('batchId', v_x.bid, 'quantity', v_take) END));
                v_want := v_want - v_take;
                v_left := v_left - v_take;
            END LOOP;
            -- an entry already back (the same list is offered to the order-goods put-back too) is skipped
        END LOOP;
    END IF;

    -- every draw this run made of the product for that project (the load, an
    -- edit, a reverse putting stock back on the vehicle), newest first
    FOR v_r IN
        SELECT a.consumermovementid AS mid, SUM(public.fngenericcost_allocopen(a.genericcostallocationid)) AS open
        FROM genericcostallocations a
        JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        WHERE a.referencetype = 'VehicleLoading' AND a.referenceid = p_loadingid AND a.genericproductid = p_productid
          AND a.kind IN ('Draw', 'Provisional') AND m.quantity < 0
          AND (a.genericprojectid IS NOT DISTINCT FROM p_projectid
               OR (NOT public.fngenericproject_enabled(p_farmid) AND p_projectid IS NULL))
        GROUP BY a.consumermovementid
        ORDER BY a.consumermovementid DESC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_open := v_r.open;
        CONTINUE WHEN v_open <= 0.0000005;
        v_take := LEAST(v_left, v_open);
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat, restoresmovementid)
        VALUES (v_farm, p_productid, p_date, p_type, v_take, v_cost, 'VehicleLoading', p_loadingid,
                left(p_reason, 250), p_by, p_by, v_now, v_r.mid);
        v_left := v_left - v_take;
    END LOOP;

    IF v_left > 0.0000005 THEN
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat)
        VALUES (v_farm, p_productid, p_date, p_type, v_left, v_cost, 'VehicleLoading', p_loadingid,
                left(p_reason, 250), p_by, p_by, v_now);
    END IF;

    UPDATE genericproducts SET currentstock = currentstock + p_qty, updatedat = v_now
    WHERE genericproductid = p_productid AND lower(farmid) = lower(p_farmid);
END $function$;


CREATE OR REPLACE FUNCTION public.fngenericinventory_checkout(p_m genericstockmovements, p_batchid integer, p_unitid integer, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    b   genericinventorybatches%ROWTYPE;
    u   genericinventoryunits%ROWTYPE;
    s   genericproducttracking;
    v_today date;
BEGIN
    IF p_unitid IS NOT NULL THEN
        SELECT * INTO u FROM genericinventoryunits x
        WHERE x.genericinventoryunitid = p_unitid AND x.farmid = p_m.farmid AND x.genericproductid = p_m.genericproductid
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'TrackingInvalid: Item #% does not belong to this product.', p_unitid USING ERRCODE = 'P0001';
        END IF;
        IF ABS(p_qty - 1) > 0.0000005 THEN
            RAISE EXCEPTION 'TrackingInvalid: An individually tracked item moves one at a time (% was given for %).',
                trim(to_char(p_qty, 'FM999999990.###')), public.fngenericinventory_unitlabel(p_unitid) USING ERRCODE = 'P0001';
        END IF;
        IF u.ownership <> 'Owned' OR u.physical <> 'InStock' THEN
            RAISE EXCEPTION 'TrackingShort: % is not in stock (%).', public.fngenericinventory_unitlabel(p_unitid),
                CASE WHEN u.physical = 'Loaded' THEN 'loaded for delivery' ELSE lower(COALESCE(NULLIF(u.disposition, 'None'), 'not owned')) END
                USING ERRCODE = 'P0001';
        END IF;
        IF public.fngenericinventory_isrelease(p_m) THEN
            IF u.availability = 'Unavailable' THEN
                RAISE EXCEPTION 'TrackingBlocked: % is marked unavailable (%).', public.fngenericinventory_unitlabel(p_unitid),
                    COALESCE(u.unavailablereason, 'not saleable') USING ERRCODE = 'P0001';
            END IF;
        END IF;
        -- 714: a reserved item leaves only for its own order; a write-off, transfer or return to the supplier waits
        IF u.availability = 'Reserved' AND p_m.reversesmovementid IS NULL
           AND NOT public.fngenericinventory_reservationallows(p_m, p_unitid) THEN
            RAISE EXCEPTION 'TrackingReserved: % is reserved for customer order %. Take it off the order first.',
                public.fngenericinventory_unitlabel(p_unitid),
                COALESCE((SELECT string_agg('#' || r.genericcustomerorderid, ', ') FROM genericinventoryreservations r
                          WHERE r.genericunitid = p_unitid AND r.status = 'Active'), '(another order)')
                USING ERRCODE = 'P0001';
        END IF;
        RETURN;
    END IF;

    SELECT * INTO b FROM genericinventorybatches x
    WHERE x.genericinventorybatchid = p_batchid AND x.farmid = p_m.farmid AND x.genericproductid = p_m.genericproductid
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'TrackingInvalid: Batch #% does not belong to this item.', p_batchid USING ERRCODE = 'P0001';
    END IF;
    IF public.fngenericinventory_isrelease(p_m) THEN
        IF b.status = 'Blocked' THEN
            RAISE EXCEPTION 'TrackingBlocked: % is blocked (%). Release it before selling or using it.',
                initcap(public.fngenericinventory_batchlabel(p_batchid)), COALESCE(b.blockreason, 'no reason given') USING ERRCODE = 'P0001';
        END IF;
        s := public.fngenericinventory_settings(p_m.farmid, p_m.genericproductid);
        v_today := public.fncompany_businessdate(p_m.farmid::text);
        IF s.blockexpiredsales AND b.expirydate IS NOT NULL AND b.expirydate < v_today THEN
            RAISE EXCEPTION 'TrackingExpired: % expired on %. Expired stock cannot be sold or used; write it off or return it to the supplier.',
                initcap(public.fngenericinventory_batchlabel(p_batchid)), to_char(b.expirydate, 'DD Mon YYYY') USING ERRCODE = 'P0001';
        END IF;
    END IF;
    -- 715: what a batch holds for other customers' orders stays for them
    IF p_m.reversesmovementid IS NULL AND p_m.restoresmovementid IS NULL
       AND p_qty > b.qtyonhand - public.fngenericinventory_batchreserved(p_batchid, public.fngenericinventory_movementorders(p_m)) + 0.0000005 THEN
        RAISE EXCEPTION 'TrackingReserved: % has % reserved for customer order %; only % can be taken.',
            initcap(public.fngenericinventory_batchlabel(p_batchid)),
            trim(to_char(public.fngenericinventory_batchreserved(p_batchid, public.fngenericinventory_movementorders(p_m)), 'FM999999990.###')),
            COALESCE((SELECT string_agg(DISTINCT '#' || r.genericcustomerorderid, ', ') FROM genericinventoryreservations r
                      WHERE r.genericbatchid = p_batchid AND r.status = 'Active'), ''),
            trim(to_char(GREATEST(b.qtyonhand - public.fngenericinventory_batchreserved(p_batchid, public.fngenericinventory_movementorders(p_m)), 0), 'FM999999990.###'))
            USING ERRCODE = 'P0001';
    END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericinventory_autotrack(p_farmid text, p_productid integer, p_qty numeric, p_scopekind text, p_projectid integer, p_fallback boolean, p_orders integer[], p_prefer jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_method text := public.fngenericinventory_method(p_farmid, p_productid);
    v_out    jsonb;
    v_name   text;
    v_have   numeric;
BEGIN
    IF v_method = 'Quantity' OR COALESCE(p_qty, 0) <= 0 THEN RETURN NULL; END IF;
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_productid;
    IF v_method = 'Batch' THEN
        v_out := public.fngenericinventory_batchpickfor(p_farmid, p_productid, p_qty, p_scopekind, p_projectid, COALESCE(p_fallback, false), p_orders);   -- 715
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
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericsale_linetracking(p_farmid text, p_itemid integer, p_scopekind text, p_projectid integer, p_fallback boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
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
        v_rows := public.fngenericinventory_batchpickfor(p_farmid, i.genericproductid, v_qty, p_scopekind, p_projectid, p_fallback,   -- 715: the order's batches first
                      (SELECT array_agg(sx.genericcustomerorderid) FROM genericsales sx
                       WHERE sx.genericsaleid = i.genericsaleid AND sx.genericcustomerorderid IS NOT NULL));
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
END $function$;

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
    PERFORM public.fngenericorder_syncbatchreservations(p_farmid, p_orderid);   -- 715
    PERFORM public.fngenericorder_freeunits(p_farmid, p_orderid);
    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
END $function$;

CREATE OR REPLACE FUNCTION public.spgenericdriverreturn_approvereconcile(p_farmid text, p_id integer, p_approvedby text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_return RECORD; v_loading RECORD; v_farm TEXT; v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_mode VARCHAR; v_bad TEXT; v_primary INT; v_saleid INT; v_paid NUMERIC; v_lines JSONB; v_cat INT; v_cs RECORD; v_ex RECORD;
    v_da RECORD; v_o RECORD; v_g RECORD; v_gross NUMERIC; v_hd NUMERIC; v_expid INT; v_acc INT; v_abal NUMERIC; v_has BOOLEAN;
BEGIN
    SELECT * INTO v_return FROM genericdriverreturns WHERE genericdriverreturnid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_return IS NULL THEN RAISE EXCEPTION 'Driver return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.status = 'Approved' THEN RETURN; END IF;   -- already reconciled (idempotent)
    IF v_return.status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft return can be approved (this one is %).', v_return.status USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_loading FROM genericvehicleloadings WHERE genericvehicleloadingid = v_return.genericvehicleloadingid FOR UPDATE;
    IF v_loading IS NULL THEN RAISE EXCEPTION 'The delivery run for this return no longer exists.' USING ERRCODE = 'P0001'; END IF;
    IF v_loading.status <> 'Loaded' THEN
        RAISE EXCEPTION 'The delivery run is % — only a Loaded run can be reconciled.', v_loading.status USING ERRCODE = 'P0001';
    END IF;
    v_farm := v_loading.farmid;
    v_mode := COALESCE(v_return.salespostingmode, 'OneCustomer');

    -- ===================== VALIDATION (with the live order outcomes) =====================
    SELECT string_agg(COALESCE(o.orderreference, '#' || o.genericcustomerorderid), ', ') INTO v_bad
    FROM genericdeliveryassignments da JOIN genericcustomerorders o ON o.genericcustomerorderid = da.genericcustomerorderid
    WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid AND da.assignmentstatus <> 'Cancelled'
      AND da.postedat IS NULL AND da.outcomerecordedat IS NULL;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Record what happened to every customer order first: %.', v_bad USING ERRCODE = 'P0001'; END IF;

    UPDATE genericdriverreturnitems ri SET orderdelivered = COALESCE(od.del, 0), orderreturned = COALESCE(od.ret, 0), orderdamaged = COALESCE(od.dmg, 0)
    FROM (SELECT ri2.genericdriverreturnitemid AS rid, x.del, x.ret, x.dmg
          FROM genericdriverreturnitems ri2
          LEFT JOIN (SELECT dai.genericproductid AS pid, dai.genericprojectid AS proj,
                            SUM(dai.deliveredquantity * dai.unitfactor) AS del, SUM(dai.returnedquantity * dai.unitfactor) AS ret,
                            SUM(dai.damagedquantity * dai.unitfactor) AS dmg
                     FROM genericdeliveryassignmentitems dai JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
                     WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL
                     GROUP BY 1, 2) x ON x.pid = ri2.genericproductid AND x.proj IS NOT DISTINCT FROM ri2.genericprojectid
          WHERE ri2.genericdriverreturnid = p_id) od
    WHERE ri.genericdriverreturnitemid = od.rid;

    SELECT string_agg(COALESCE(i.productname, 'Product #' || i.genericproductid), ', ') INTO v_bad
    FROM genericdriverreturnitems i WHERE i.genericdriverreturnid = p_id
      AND abs(i.quantitysold + i.quantityreturned + i.quantitydamaged + i.orderdelivered + i.orderreturned + i.orderdamaged - i.quantityloaded) > 0.0005;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Every product must balance (sold + returned + damaged, orders included, = loaded): %.', v_bad USING ERRCODE = 'P0001'; END IF;
    IF v_return.cashcollected < 0 OR v_return.momocollected < 0 OR v_return.bankcollected < 0 OR v_return.creditsalesamount < 0 THEN
        RAISE EXCEPTION 'Money amounts cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    v_has := EXISTS (SELECT 1 FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id AND quantitysold > 0);
    IF v_mode = 'Detailed' AND EXISTS (SELECT 1 FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id) THEN
        IF abs((SELECT COALESCE(SUM(cashpaid + momopaid + bankpaid + creditamount), 0) FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id)
               - (v_return.cashcollected + v_return.momocollected + v_return.bankcollected + v_return.creditsalesamount)) > 0.01 THEN
            RAISE EXCEPTION 'The customer breakdown does not add up to the money collected. Fix the breakdown or post as a summary.' USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id AND jsonb_array_length(COALESCE(items, '[]'::jsonb)) = 0) THEN
            RAISE EXCEPTION 'Each customer row needs the products it bought (or post the sales as a summary).' USING ERRCODE = 'P0001';
        END IF;
        SELECT string_agg(COALESCE(ri.productname, 'Product'), ', ') INTO v_bad
        FROM genericdriverreturnitems ri
        LEFT JOIN (SELECT (e->>'genericProductId')::int AS pid, NULLIF(e->>'genericProjectId', '')::int AS proj, SUM((e->>'quantity')::numeric) AS q
                   FROM genericdriverreturncustomersales cs, jsonb_array_elements(cs.items) e
                   WHERE cs.genericdriverreturnid = p_id GROUP BY 1, 2) x
               ON x.pid = ri.genericproductid AND (x.proj IS NOT DISTINCT FROM ri.genericprojectid
                   OR (x.proj IS NULL AND (SELECT COUNT(*) FROM genericdriverreturnitems r3 WHERE r3.genericdriverreturnid = p_id AND r3.genericproductid = ri.genericproductid) = 1))
        WHERE ri.genericdriverreturnid = p_id AND abs(COALESCE(x.q, 0) - ri.quantitysold) > 0.0005;
        IF v_bad IS NOT NULL THEN
            RAISE EXCEPTION 'The customer rows'' products must add up to what was sold: %.', v_bad USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF v_mode = 'OneCustomer' AND v_has THEN
        v_primary := v_return.primarycustomerid;
        IF v_primary IS NULL THEN RAISE EXCEPTION 'Pick the customer for "Post all sales to one customer" first.' USING ERRCODE = 'P0001'; END IF;
    ELSIF v_mode IN ('Summary', 'Detailed') THEN
        v_primary := COALESCE(v_return.primarycustomerid,
                     CASE WHEN v_return.creditsalesamount > 0 THEN fngenericcustomer_ensuredefault(v_farm, 'GeneralCredit')
                          ELSE fngenericcustomer_ensuredefault(v_farm, 'GeneralDelivery') END);
    END IF;

    -- ===================== RETURNED STOCK (direct + orders) =====================
    FOR v_g IN SELECT genericproductid AS pid, genericprojectid AS proj, quantityreturned AS dret, orderreturned AS oret, trackingdraft AS trk   -- 715
               FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id LOOP
        PERFORM fngenericdelivery_putback(v_farm, v_loading.genericvehicleloadingid, v_g.pid, v_g.proj, v_g.dret, 'ReturnIn', v_return.returndate,
            'Driver return #' || p_id || ' — returned from delivery #' || v_loading.genericvehicleloadingid, p_approvedby, 'Direct', v_g.trk);
        PERFORM fngenericdelivery_putback(v_farm, v_loading.genericvehicleloadingid, v_g.pid, v_g.proj, v_g.oret, 'ReturnIn', v_return.returndate,
            'Driver return #' || p_id || ' — order goods back from delivery #' || v_loading.genericvehicleloadingid, p_approvedby, 'Order', v_g.trk);
    END LOOP;

    -- ===================== CUSTOMER ORDERS: one sale per delivered order =====================
    FOR v_da IN SELECT da.* FROM genericdeliveryassignments da
                WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid AND da.assignmentstatus <> 'Cancelled'
                  AND da.postedat IS NULL ORDER BY da.deliverysequence, da.genericdeliveryassignmentid LOOP
        SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = v_da.genericcustomerorderid;
        SELECT jsonb_agg(jsonb_build_object(
                   'itemType', 'Product', 'genericProductId', dai.genericproductid, 'genericProjectId', dai.genericprojectid,
                   'description', COALESCE(oi.description, dai.productname), 'quantity', dai.deliveredquantity,
                   'saleUnit', oi.salesunit, 'unitFactor', dai.unitfactor, 'unitPrice', oi.agreedunitprice,
                   'discountAmount', v.discount, 'taxMode', 'OverrideRate', 'taxRate', COALESCE(oi.taxrate, 0),
                   'taxAmount', v.tax, 'taxInclusive', v_o.taxinclusive, 'purpose', 'Order') ORDER BY dai.genericdeliveryassignmentitemid)
        INTO v_lines
        FROM genericdeliveryassignmentitems dai
        JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = dai.genericcustomerorderitemid
        CROSS JOIN LATERAL fngenericorder_linevalue(v_farm, dai.genericcustomerorderitemid, dai.deliveredquantity) v
        WHERE dai.genericdeliveryassignmentid = v_da.genericdeliveryassignmentid AND dai.deliveredquantity > 0;

        v_saleid := NULL;
        IF v_lines IS NOT NULL THEN
            v_saleid := fngenericdelivery_postnormalsale(v_farm, v_loading.genericvehicleloadingid, p_id, v_o.genericcustomerid,
                COALESCE(v_da.actualdeliverydate::timestamp, v_return.returndate), v_lines, v_da.cashpaid, v_da.momopaid, v_da.bankpaid,
                v_o.genericcustomerorderid, v_da.genericdeliveryassignmentid, 0, v_o.taxinclusive,
                'Order ' || COALESCE(v_o.orderreference, '#' || v_o.genericcustomerorderid) || ' delivered — delivery #'
                    || v_loading.genericvehicleloadingid || ', return #' || p_id, p_approvedby);
        END IF;
        UPDATE genericdeliveryassignments SET generatedsaleid = v_saleid, postedat = now(), genericdriverreturnid = p_id
        WHERE genericdeliveryassignmentid = v_da.genericdeliveryassignmentid;
        PERFORM fngenericorder_refresh(v_farm, v_o.genericcustomerorderid);
        PERFORM fngenericorder_syncreservations(v_farm, v_o.genericcustomerorderid, TRUE);   -- what came back is held for the order again
    END LOOP;

    -- ===================== DIRECT SALES =====================
    IF v_has THEN
        IF v_mode = 'Detailed' AND EXISTS (SELECT 1 FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id) THEN
            FOR v_cs IN SELECT * FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id ORDER BY genericdriverreturncustomersaleid LOOP
                SELECT jsonb_agg(jsonb_build_object('itemType', 'Product', 'genericProductId', (e->>'genericProductId')::int,
                           'genericProjectId', COALESCE(NULLIF(e->>'genericProjectId', '')::int,
                               (SELECT MIN(ri.genericprojectid) FROM genericdriverreturnitems ri WHERE ri.genericdriverreturnid = p_id
                                  AND ri.genericproductid = (e->>'genericProductId')::int AND ri.quantitysold > 0)),
                           'quantity', (e->>'quantity')::numeric, 'unitFactor', 1, 'unitPrice', COALESCE((e->>'unitPrice')::numeric, 0),
                           'purpose', 'Direct')),
                       COALESCE(SUM(fngenericdelivery_directgross(v_farm, (e->>'genericProductId')::int,
                           COALESCE((e->>'quantity')::numeric, 0) * COALESCE((e->>'unitPrice')::numeric, 0))), 0)
                INTO v_lines, v_gross
                FROM jsonb_array_elements(v_cs.items) e WHERE COALESCE((e->>'quantity')::numeric, 0) > 0;
                v_paid := v_cs.cashpaid + v_cs.momopaid + v_cs.bankpaid;
                v_hd := GREATEST(v_gross - v_paid - v_cs.creditamount, 0);   -- money not accounted for is the driver's shortage, not the customer's debt
                v_saleid := fngenericdelivery_postnormalsale(v_farm, v_loading.genericvehicleloadingid, p_id,
                    COALESCE(v_cs.genericcustomerid, CASE WHEN v_cs.creditamount > 0 THEN fngenericcustomer_ensuredefault(v_farm, 'GeneralCredit') END),
                    v_return.returndate, v_lines, v_cs.cashpaid, v_cs.momopaid, v_cs.bankpaid, NULL, NULL, v_hd, NULL,
                    'Delivery sale — return #' || p_id || ', delivery #' || v_loading.genericvehicleloadingid || COALESCE(' — ' || v_cs.customerlabel, '')
                        || CASE WHEN v_hd > 0 THEN ' (' || v_hd || ' short — recorded on the driver)' ELSE '' END, p_approvedby);
                UPDATE genericdriverreturncustomersales SET generatedsaleid = v_saleid WHERE genericdriverreturncustomersaleid = v_cs.genericdriverreturncustomersaleid;
            END LOOP;
        ELSE
            SELECT jsonb_agg(jsonb_build_object('itemType', 'Product', 'genericProductId', i.genericproductid, 'genericProjectId', i.genericprojectid,
                       'quantity', i.quantitysold, 'unitFactor', 1, 'unitPrice', i.unitprice, 'purpose', 'Direct')),
                   COALESCE(SUM(fngenericdelivery_directgross(v_farm, i.genericproductid, i.quantitysold * i.unitprice)), 0)
            INTO v_lines, v_gross
            FROM genericdriverreturnitems i WHERE i.genericdriverreturnid = p_id AND i.quantitysold > 0;
            v_paid := v_return.cashcollected + v_return.momocollected + v_return.bankcollected;
            v_hd := GREATEST(v_gross - v_paid - v_return.creditsalesamount, 0);
            PERFORM fngenericdelivery_postnormalsale(v_farm, v_loading.genericvehicleloadingid, p_id, v_primary, v_return.returndate, v_lines,
                v_return.cashcollected, v_return.momocollected, v_return.bankcollected, NULL, NULL, v_hd, NULL,
                CASE WHEN v_mode = 'OneCustomer' THEN 'Delivery sale' ELSE 'Delivery sale (summary)' END
                    || ' — return #' || p_id || ', delivery #' || v_loading.genericvehicleloadingid
                    || CASE WHEN v_hd > 0 THEN ' (' || v_hd || ' short — recorded on the driver)' ELSE '' END, p_approvedby);
        END IF;
    END IF;

    -- ===================== DELIVERY EXPENSES (paid from the float = the Cash account) =====================
    IF EXISTS (SELECT 1 FROM genericdeliveryexpenses WHERE genericdriverreturnid = p_id AND isapproved AND amount > 0) THEN
        v_cat := spgenericexpensecategory_ensurenamed(v_farm, 'Delivery Expenses', 'Automatic: fuel, tolls, loading boys and other costs of delivery runs.');
        v_acc := fngenericdelivery_cashaccount(v_farm, 'Cash');
        FOR v_ex IN SELECT * FROM genericdeliveryexpenses WHERE genericdriverreturnid = p_id AND isapproved AND amount > 0 ORDER BY genericdeliveryexpenseid LOOP
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, amountpaid, balance, description,
                                         paymentmethod, status, sourcetype, sourceid, notes, genericcashaccountid,
                                         createdby, approvedby, approvedat, createdat, updatedat)
            VALUES (v_farm, v_return.returndate, v_cat, v_ex.amount, v_ex.amount, 0,
                    regexp_replace(v_ex.expensecategory, '([a-z])([A-Z])', '\1 \2', 'g') || ' — delivery #' || v_loading.genericvehicleloadingid
                        || COALESCE(' (' || v_loading.drivername || ')', '') || COALESCE(': ' || NULLIF(btrim(v_ex.description), ''), ''),
                    'Cash', 'Approved', 'DriverReturn', p_id,
                    'Paid from the driver''s float on delivery return #' || p_id || '.', v_acc,
                    p_approvedby, p_approvedby, v_now, v_now, v_now)
            RETURNING genericexpenseid INTO v_expid;
            IF v_acc IS NOT NULL THEN
                SELECT ca.currentbalance - v_ex.amount INTO v_abal FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_acc FOR UPDATE;
                INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                     amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
                VALUES (v_farm, v_acc, v_return.returndate, 'CashOut', 'Expense', v_expid, -v_ex.amount, v_abal,
                        'Delivery expense paid from the driver''s float — return #' || p_id, p_approvedby, p_approvedby, v_now);
                UPDATE genericcashaccounts SET currentbalance = v_abal, updatedat = v_now WHERE genericcashaccountid = v_acc;
            END IF;
        END LOOP;
    END IF;

    -- ===================== SHORTAGE =====================
    IF v_return.shortageamount > 0 THEN
        INSERT INTO genericdrivershortages (farmid, genericdriverid, genericvehicleloadingid, genericdriverreturnid, shortagedate,
            expectedamount, actualamount, shortageamount, notes, createdby)
        VALUES (v_farm, v_loading.genericdriverid, v_loading.genericvehicleloadingid, p_id, v_return.returndate::date,
            v_return.totalexpectedcash, v_return.totalaccountedfor, v_return.shortageamount, 'Auto-created from driver return #' || p_id, p_approvedby);
    END IF;

    UPDATE genericdriverreturns SET status = 'Approved', approvedby = p_approvedby, approvedat = now(), cancelledby = NULL, cancelledat = NULL
    WHERE genericdriverreturnid = p_id;
    UPDATE genericvehicleloadings SET status = 'Reconciled' WHERE genericvehicleloadingid = v_loading.genericvehicleloadingid;
END $function$;
