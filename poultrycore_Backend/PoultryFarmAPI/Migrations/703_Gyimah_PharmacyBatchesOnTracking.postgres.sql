-- 703: The pharmacy batch screens run on the tracking engine.
--
-- 702 moved every item with pharmacy batches to Batch tracking. From here the
-- pharmacy functions read and write genericinventorybatches; the old
-- genericproductbatches table is history only (its triggers stand aside for
-- tracked items since 701). Function names and JSON shapes are unchanged, so
-- the pharmacy pages keep working; batch ids are now genericinventorybatchid.
--
-- Also: stock adjustments learn a trackingdetail (which batch / items), used by
-- both the legacy approve path and the Stock Movements path (fngenericstockadj_apply).
--
-- No BEGIN/COMMIT (RunMigration wraps the file). Safe to run twice.

ALTER TABLE genericstockadjustments ADD COLUMN IF NOT EXISTS trackingdetail jsonb;

CREATE OR REPLACE FUNCTION public.spgenericstockadjustment_approve(p_genericstockadjustmentid integer, p_farmid text, p_approvedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_productid      integer;
    v_adjustmenttype text;
    v_qtymagnitude   numeric;
    v_reason         text;
    v_locationid     integer;
    v_date           timestamp;
    v_status         text;
    v_trackinventory boolean;
    v_costprice      numeric;
    v_signedqty      numeric;
    v_movementtype   text;
    v_op             text;
    v_mid            integer;
BEGIN
    IF EXISTS (
        SELECT 1 FROM genericstockadjustments a
        WHERE  a.genericstockadjustmentid = p_genericstockadjustmentid
           AND a.farmid = p_farmid AND a.status = 'Approved') THEN
        RETURN;
    END IF;

    SELECT a.operation INTO v_op FROM genericstockadjustments a
    WHERE  a.genericstockadjustmentid = p_genericstockadjustmentid AND a.farmid = p_farmid;
    IF v_op IS NOT NULL THEN
        PERFORM public.fngenericstockadj_apply(p_farmid, p_genericstockadjustmentid, p_approvedby);
        RETURN;
    END IF;

    SELECT a.genericproductid, a.adjustmenttype, a.quantity, a.reason,
           a.inventorylocationid, a.adjustmentdate, a.status,
           p.trackinventory, p.costprice
    INTO   v_productid, v_adjustmenttype, v_qtymagnitude, v_reason,
           v_locationid, v_date, v_status,
           v_trackinventory, v_costprice
    FROM   genericstockadjustments a
    INNER  JOIN genericproducts p ON p.genericproductid = a.genericproductid
    WHERE  a.genericstockadjustmentid = p_genericstockadjustmentid AND a.farmid = p_farmid
    LIMIT  1;

    IF v_productid IS NULL THEN
        RAISE EXCEPTION 'Stock adjustment % not found.', p_genericstockadjustmentid;
    END IF;
    IF v_status NOT IN ('Draft', 'Submitted') THEN
        RAISE EXCEPTION 'Stock adjustment cannot be approved from status %.', v_status;
    END IF;
    IF v_trackinventory = FALSE THEN
        RAISE EXCEPTION 'Cannot adjust stock on a product where TrackInventory = 0.';
    END IF;

    v_signedqty    := CASE WHEN v_adjustmenttype = 'Increase' THEN  v_qtymagnitude ELSE -v_qtymagnitude END;
    v_movementtype := CASE WHEN v_adjustmenttype = 'Increase' THEN 'AdjustmentIn' ELSE 'AdjustmentOut' END;

    UPDATE genericstockadjustments a
    SET    status = 'Approved', approvedby = p_approvedby,
           approvedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE  a.genericstockadjustmentid = p_genericstockadjustmentid AND a.farmid = p_farmid;

    INSERT INTO genericstockmovements (
        farmid, genericproductid, inventorylocationid, movementdate, movementtype,
        quantity, unitcost, totalcostvalue, referencetype, referenceid, reason,
        createdby, approvedby, approvedat, trackingdetail
    )
    VALUES (
        p_farmid, v_productid, v_locationid, v_date, v_movementtype,
        v_signedqty, v_costprice, v_costprice * ABS(v_signedqty), 'Adjustment',
        p_genericstockadjustmentid, v_reason,
        p_approvedby, p_approvedby, (now() at time zone 'utc'),
        (SELECT a.trackingdetail FROM genericstockadjustments a WHERE a.genericstockadjustmentid = p_genericstockadjustmentid)
    )
    RETURNING genericstockmovementid INTO v_mid;

    UPDATE genericproducts p
    SET    currentstock = p.currentstock + v_signedqty,
           updatedat = (now() at time zone 'utc')
    WHERE  p.genericproductid = v_productid AND p.farmid = p_farmid;

    UPDATE genericstockadjustments SET movementid = v_mid WHERE genericstockadjustmentid = p_genericstockadjustmentid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fngenericstockadj_apply(p_farmid text, p_adjid integer, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$

DECLARE

    a        genericstockadjustments%ROWTYPE;

    v_stock  numeric;

    v_track  boolean;

    v_signed numeric;

    v_type   text;

    v_mid    integer;

    v_cost   numeric;

    v_have   numeric;

    v_ckind  text;

    v_cproj  integer;

BEGIN

    SELECT * INTO a FROM genericstockadjustments

    WHERE  genericstockadjustmentid = p_adjid AND farmid = p_farmid FOR UPDATE;

    IF NOT FOUND THEN RAISE EXCEPTION 'Stock movement % not found.', p_adjid USING ERRCODE = 'P0001'; END IF;

    IF a.status NOT IN ('Draft', 'Submitted') THEN

        RAISE EXCEPTION 'This movement is already %.', lower(a.status) USING ERRCODE = 'P0001';

    END IF;



    SELECT COALESCE(p.currentstock, 0), p.trackinventory INTO v_stock, v_track FROM genericproducts p

    WHERE  p.genericproductid = a.genericproductid AND p.farmid = p_farmid FOR UPDATE;

    IF v_track = FALSE THEN

        RAISE EXCEPTION 'This item does not track stock.' USING ERRCODE = 'P0001';

    END IF;



    -- 703: a count cannot say which batch / item differs
    IF a.operation = 'Count' AND public.fngenericinventory_method(p_farmid, a.genericproductid) <> 'Quantity' THEN
        RAISE EXCEPTION 'TrackingRequired: This item is tracked by batch or by individual item. Record the difference as an addition or a removal and choose the batch or items.'
            USING ERRCODE = 'P0001';
    END IF;
    IF a.operation = 'Count' THEN

        -- re-measured NOW: approving an older count uses today's recorded stock.

        v_signed := a.countedquantity - v_stock;

        IF ABS(v_signed) < 0.0005 THEN

            RAISE EXCEPTION 'NoDifference: The counted quantity (%) now equals the recorded stock. No movement is needed.',

                trim(to_char(a.countedquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';

        END IF;

        IF sign(v_signed) <> public.fngenericstockadj_reasondirection(a.reasoncode) THEN

            RAISE EXCEPTION 'StockChanged: The recorded stock changed since this count was entered (now %, counted %). Enter the count again.',

                trim(to_char(v_stock, 'FM999999990.###')), trim(to_char(a.countedquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';

        END IF;

    ELSE

        v_signed := CASE WHEN a.adjustmenttype = 'Increase' THEN a.quantity ELSE -a.quantity END;

    END IF;

    IF v_signed < 0 AND -v_signed > v_stock + 0.0005 THEN

        RAISE EXCEPTION 'Only % in stock; cannot remove %.',

            trim(to_char(v_stock, 'FM999999990.###')), trim(to_char(-v_signed, 'FM999999990.###')) USING ERRCODE = 'P0001';

    END IF;



    -- 587: a removal from one scope only takes that scope's stock.

    IF v_signed < 0 AND a.sourcelayers IS NULL AND a.scopekind IN ('General', 'Project', 'Unassigned') THEN

        v_ckind := a.scopekind; v_cproj := a.genericprojectid;

        v_have := public.fngenericstock_scopeqty(p_farmid, a.genericproductid, v_ckind, v_cproj);

        IF -v_signed > v_have + 0.0005 THEN

            RAISE EXCEPTION 'ScopeShort: % has only % of this item, so % cannot be removed from it. Stock by scope: %. Transfer stock to it first, or remove from "All projects".',

                public.fngenericscope_label(p_farmid, v_ckind, v_cproj), trim(to_char(v_have, 'FM999999990.###')),

                trim(to_char(-v_signed, 'FM999999990.###')),

                COALESCE(public.fngenericstock_scopesummary(p_farmid, a.genericproductid), 'none on record')

                USING ERRCODE = 'P0001';

        END IF;

    END IF;



    v_type := CASE WHEN a.operation = 'Opening' THEN 'OpeningStock'

                   WHEN v_signed > 0 THEN 'AdjustmentIn' ELSE 'AdjustmentOut' END;



    -- movement first, product stock after (the batch trigger reads stock-before).

    INSERT INTO genericstockmovements (farmid, genericproductid, inventorylocationid, movementdate, movementtype,

                                       quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, notes,

                                       createdby, approvedby, approvedat, consumescopekind, consumeprojectid, trackingdetail)

    VALUES (p_farmid, a.genericproductid, a.inventorylocationid, a.adjustmentdate, v_type,

            v_signed, CASE WHEN v_signed > 0 THEN COALESCE(a.unitcost, 0) END,

            CASE WHEN v_signed > 0 THEN ROUND(COALESCE(a.unitcost, 0) * v_signed, 2) END,

            'Adjustment', a.genericstockadjustmentid, a.reason, a.notes,

            COALESCE(a.requestedby, p_by), p_by, (now() at time zone 'utc'), v_ckind, v_cproj, a.trackingdetail)

    RETURNING genericstockmovementid INTO v_mid;



    IF v_signed < 0 THEN

        -- the value removed is what the layers gave up, never the product price.

        SELECT COALESCE(SUM(x.cost), 0) INTO v_cost FROM genericcostallocations x WHERE x.consumermovementid = v_mid;

        UPDATE genericstockmovements SET totalcostvalue = v_cost, unitcost = ROUND(v_cost / -v_signed, 4)

        WHERE  genericstockmovementid = v_mid;

    ELSE

        UPDATE genericcostlayers l

        SET    costsource = a.costsource, needsvaluation = (a.costsource = 'Unknown'),

               recognitionstatus = COALESCE(a.recognitionstatus, 'NotRecognized')

        WHERE  l.sourcemovementid = v_mid;

    END IF;



    UPDATE genericproducts SET currentstock = COALESCE(currentstock, 0) + v_signed, updatedat = (now() at time zone 'utc')

    WHERE  genericproductid = a.genericproductid AND farmid = p_farmid;



    UPDATE genericstockadjustments

    SET    status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc'),

           movementid = v_mid, systemquantity = v_stock,

           quantity = ABS(v_signed), adjustmenttype = CASE WHEN v_signed > 0 THEN 'Increase' ELSE 'Decrease' END

    WHERE  genericstockadjustmentid = p_adjid;

    RETURN v_mid;

END $function$;

-- received = what came into the batch (its own acquisitions + pieces carved into it),
-- not pieces split off by a transfer (those keep the same batch on both sides)
CREATE OR REPLACE FUNCTION public.fngenericinventory_batchreceived(p_batchid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(l.originalquantity), 0)
    FROM genericcostlayers l
    LEFT JOIN genericcostlayers par ON par.genericcostlayerid = l.splitfromlayerid
    WHERE l.genericbatchid = p_batchid
      AND (l.splitfromlayerid IS NULL OR par.genericbatchid IS DISTINCT FROM l.genericbatchid);
$$;

CREATE OR REPLACE FUNCTION public.fngenericproductbatch_rows(p_farmid text, p_productid integer DEFAULT NULL::integer)
 RETURNS TABLE(genericproductbatchid integer, genericproductid integer, batchnumber text, expirydate date, receiveddate date,
               quantityreceived numeric, quantityremaining numeric, unitcost numeric, sourcetype text, genericpurchaseid integer, notes text)
 LANGUAGE sql STABLE
AS $function$
    SELECT b.genericinventorybatchid, b.genericproductid,
           CASE WHEN b.ispretracking THEN 'Unbatched (before tracking)' ELSE COALESCE(b.lotnumber, b.internalref) END,
           b.expirydate,
           COALESCE((SELECT MIN(l.acquisitiondate)::date FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid),
                    lg.receiveddate, b.createdat::date),
           -- a batch already used up before 702 keeps the pharmacy's own figure
           CASE WHEN public.fngenericinventory_batchreceived(b.genericinventorybatchid) = 0 AND lg.genericproductbatchid IS NOT NULL
                THEN lg.quantityreceived ELSE public.fngenericinventory_batchreceived(b.genericinventorybatchid) END,
           b.qtyonhand,
           (SELECT CASE WHEN SUM(l.remainingquantity) > 0 THEN ROUND(SUM(l.remainingcost) / SUM(l.remainingquantity), 4)
                        WHEN SUM(l.originalquantity) > 0 THEN ROUND(SUM(l.totalcost) / SUM(l.originalquantity), 4) END
            FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid
              AND (l.splitfromlayerid IS NULL OR l.remainingquantity > 0)),
           CASE WHEN b.sourcetype IN ('Purchase') OR (b.sourcetype = 'Pharmacy' AND b.sourceid IS NOT NULL) THEN 'Purchase' ELSE 'Manual' END,
           CASE WHEN b.sourcetype IN ('Purchase', 'Pharmacy') THEN b.sourceid END,
           b.notes
    FROM   genericinventorybatches b
    JOIN   genericproducts p ON p.genericproductid = b.genericproductid
    LEFT   JOIN genericproductbatches lg ON lg.genericproductbatchid = b.legacybatchid
    WHERE  b.farmid = p_farmid AND p.trackingmethod = 'Batch'
       AND (p_productid IS NULL OR b.genericproductid = p_productid);
$function$;

CREATE OR REPLACE FUNCTION public.fngenericbatch_conflict(p_farmid text, p_productid integer, p_batchnumber text, p_expirydate date, p_exceptbatchid integer DEFAULT NULL::integer)
 RETURNS text LANGUAGE sql STABLE
AS $function$
    SELECT 'Batch ' || b.lotnumber || ' of ' || p.productname || ' is already recorded with expiry '
           || COALESCE(to_char(b.expirydate, 'YYYY-MM-DD'), '(none)')
           || '. Pick that batch, or check the batch no. and expiry printed on the pack.'
    FROM genericinventorybatches b
    JOIN genericproducts p ON p.genericproductid = b.genericproductid
    WHERE b.farmid = p_farmid AND b.genericproductid = p_productid
      AND NULLIF(trim(p_batchnumber), '') IS NOT NULL
      AND lower(trim(b.lotnumber)) = lower(trim(p_batchnumber))
      AND b.expirydate IS DISTINCT FROM p_expirydate
      AND (p_exceptbatchid IS NULL OR b.genericinventorybatchid <> p_exceptbatchid)
    ORDER BY b.genericinventorybatchid
    LIMIT 1;
$function$;

-- Give stock that has no batch yet (the "before tracking" batch) its real batch.
-- Nothing moves and no money changes: the pieces are carved from that batch.
CREATE OR REPLACE FUNCTION public.spgenericproductbatch_add(p_farmid text, p_productid integer, p_batchnumber text, p_expirydate date,
    p_quantity numeric, p_unitcost numeric DEFAULT NULL::numeric, p_receiveddate date DEFAULT NULL::date,
    p_notes text DEFAULT NULL::text, p_by text DEFAULT NULL::text)
 RETURNS integer LANGUAGE plpgsql
AS $function$
DECLARE
    v_unit  text;
    v_pre   integer;
    v_free  numeric;
    v_bid   integer;
    v_need  numeric := p_quantity;
    v_l     record;
    v_take  numeric;
    v_why   text;
BEGIN
    SELECT COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit') INTO v_unit
    FROM genericproducts p WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.isdeleted = FALSE;
    IF v_unit IS NULL THEN RAISE EXCEPTION 'Product % was not found.', p_productid; END IF;
    IF public.fngenericinventory_method(p_farmid, p_productid) <> 'Batch' THEN
        RAISE EXCEPTION 'This item is not tracked by batch. Turn on batch tracking on the item first.';
    END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Enter the quantity in this batch.'; END IF;
    IF NULLIF(trim(p_batchnumber), '') IS NULL AND p_expirydate IS NULL THEN
        RAISE EXCEPTION 'Enter a batch number or an expiry date.';
    END IF;
    v_why := fngenericbatch_conflict(p_farmid, p_productid, p_batchnumber, p_expirydate, NULL);
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || p_farmid || ':' || p_productid));
    SELECT b.genericinventorybatchid, b.qtyonhand INTO v_pre, v_free FROM genericinventorybatches b
    WHERE b.farmid = p_farmid AND b.genericproductid = p_productid AND b.ispretracking FOR UPDATE;
    IF COALESCE(v_free, 0) < p_quantity - 0.0005 THEN
        RAISE EXCEPTION 'Only % % of this product have no batch yet. Stock that arrives on a purchase gets its batch on the purchase.',
            trim(to_char(COALESCE(v_free, 0), 'FM999999999990.###')), v_unit;
    END IF;

    v_bid := public.fngenericinventory_ensurebatch(p_farmid, p_productid,
        jsonb_build_object('lotNumber', NULLIF(trim(p_batchnumber), ''), 'expiryDate', p_expirydate, 'notes', p_notes),
        p_by, 'Manual', NULL);
    FOR v_l IN SELECT l.genericcostlayerid, l.remainingquantity FROM genericcostlayers l
               WHERE l.genericbatchid = v_pre AND l.remainingquantity > 0 ORDER BY l.acquisitiondate, l.genericcostlayerid LOOP
        EXIT WHEN v_need <= 0.0000005;
        v_take := LEAST(v_need, v_l.remainingquantity);
        PERFORM public.fngenericinventory_rebatch(v_l.genericcostlayerid, v_take, v_bid, p_by);
        v_need := v_need - v_take;
    END LOOP;
    UPDATE genericinventorybatches b
    SET qtyonhand = COALESCE((SELECT SUM(l.remainingquantity) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid), 0)
    WHERE b.genericinventorybatchid IN (v_pre, v_bid);
    RETURN v_bid;
END
$function$;

-- move p_qty of one open layer to another batch of the same item (a correction of
-- WHICH batch the stock is in; recorded in the tracking history, no movement)
CREATE OR REPLACE FUNCTION public.fngenericinventory_rebatch(p_layerid integer, p_qty numeric, p_tobatchid integer, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE l genericcostlayers%ROWTYPE; v_new integer;
BEGIN
    SELECT * INTO l FROM genericcostlayers WHERE genericcostlayerid = p_layerid FOR UPDATE;
    v_new := public.fngenericcost_carve(p_layerid, p_qty, p_tobatchid, NULL);
    INSERT INTO genericstockmovementtracking (farmid, genericstockmovementid, genericproductid, genericbatchid, genericunitid,
                                              genericcostlayerid, kind, quantity, cost)
    SELECT l.farmid, NULL, l.genericproductid, l.genericbatchid, NULL, l.genericcostlayerid, 'Rebatch', -p_qty,
           (SELECT totalcost FROM genericcostlayers WHERE genericcostlayerid = v_new)
    UNION ALL
    SELECT l.farmid, NULL, l.genericproductid, p_tobatchid, NULL, v_new, 'Rebatch', p_qty,
           (SELECT totalcost FROM genericcostlayers WHERE genericcostlayerid = v_new);
    INSERT INTO genericinventorybatchevents (farmid, genericinventorybatchid, action, details, createdby)
    VALUES (l.farmid, p_tobatchid, 'StockAssigned',
            jsonb_build_object('fromBatchId', l.genericbatchid, 'quantity', p_qty, 'layerId', v_new), p_by);
    RETURN v_new;
END $$;

-- Stock found on the shelf: an approved stock addition into a new / existing batch.
CREATE OR REPLACE FUNCTION public.spgenericproductbatch_receive(p_farmid text, p_productid integer, p_batchnumber text, p_expirydate date,
    p_quantity numeric, p_receiveddate date DEFAULT NULL::date, p_notes text DEFAULT NULL::text, p_by text DEFAULT NULL::text)
 RETURNS integer LANGUAGE plpgsql
AS $function$
DECLARE
    v_p     record;
    v_bn    text := NULLIF(trim(p_batchnumber), '');
    v_date  date := COALESCE(p_receiveddate, public.fncompany_businessdate(p_farmid::text));
    v_why   text;
    v_adjid integer;
    v_bid   integer;
BEGIN
    SELECT p.genericproductid, p.productname, COALESCE(p.trackinventory, TRUE) AS tracked, COALESCE(p.costprice, 0) AS costprice,
           COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit') AS unit, p.trackingmethod
    INTO v_p FROM genericproducts p
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.isdeleted = FALSE;
    IF v_p.genericproductid IS NULL THEN RAISE EXCEPTION 'Product % was not found.', p_productid; END IF;
    IF NOT v_p.tracked THEN RAISE EXCEPTION '% does not track stock.', v_p.productname; END IF;
    IF v_p.trackingmethod <> 'Batch' THEN
        RAISE EXCEPTION '% is not tracked by batch. Turn on batch tracking on the item first.', v_p.productname;
    END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Enter how many % you found on the shelf.', v_p.unit; END IF;
    IF p_expirydate IS NULL THEN RAISE EXCEPTION 'Enter the expiry date printed on the pack.'; END IF;
    IF v_date > public.fncompany_businessdate(p_farmid::text) THEN RAISE EXCEPTION 'The date cannot be in the future.'; END IF;

    IF v_bn IS NULL THEN
        v_bn := 'SHELF-' || to_char(v_date, 'YYYYMMDD') || '-' ||
                (SELECT COUNT(*) + 1 FROM genericinventorybatches b
                 WHERE b.farmid = p_farmid AND b.lotnumber LIKE 'SHELF-' || to_char(v_date, 'YYYYMMDD') || '-%')::text;
    END IF;
    v_why := fngenericbatch_conflict(p_farmid, p_productid, v_bn, p_expirydate, NULL);
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;
    v_bid := public.fngenericinventory_ensurebatch(p_farmid, p_productid,
        jsonb_build_object('lotNumber', v_bn, 'expiryDate', p_expirydate,
                           'notes', COALESCE(NULLIF(trim(p_notes), ''), 'Stock found on the shelf')), p_by, 'Adjustment', NULL);

    v_adjid := spgenericstockadjustment_insert(
        p_farmid, p_productid, 'Increase', p_quantity,
        '[Shelf stock] Batch ' || v_bn || ' (expiry ' || to_char(p_expirydate, 'YYYY-MM-DD') || ')'
            || CASE WHEN NULLIF(trim(p_notes), '') IS NOT NULL THEN ': ' || trim(p_notes) ELSE '' END,
        v_date::timestamp, NULL, p_by);
    UPDATE genericstockadjustments SET reasoncode = 'Found',
           trackingdetail = jsonb_build_array(jsonb_build_object('batchId', v_bid, 'quantity', p_quantity,
                                                                 'cost', ROUND(p_quantity * v_p.costprice, 2)))
    WHERE genericstockadjustmentid = v_adjid;
    UPDATE genericinventorybatches SET sourceid = v_adjid WHERE genericinventorybatchid = v_bid AND sourceid IS NULL;
    PERFORM spgenericstockadjustment_submit(v_adjid, p_farmid);
    PERFORM spgenericstockadjustment_approve(v_adjid, p_farmid, p_by);
    RETURN v_bid;
END
$function$;

-- Write off part of a batch (expired / damaged): an approved removal of exactly that batch.
CREATE OR REPLACE FUNCTION public.spgenericproductbatch_writeoff(p_farmid text, p_batchid integer, p_quantity numeric,
    p_reason text DEFAULT NULL::text, p_by text DEFAULT NULL::text)
 RETURNS integer LANGUAGE plpgsql
AS $function$
DECLARE
    v_b     record;
    v_adjid integer;
    v_kind  text;
    v_text  text;
BEGIN
    SELECT b.*, p.productname, COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit') AS baseunit
    INTO v_b
    FROM genericinventorybatches b
    JOIN genericproducts p ON p.genericproductid = b.genericproductid AND p.farmid = b.farmid
    WHERE b.genericinventorybatchid = p_batchid AND b.farmid = p_farmid
    FOR UPDATE OF b;
    IF v_b.genericinventorybatchid IS NULL THEN RAISE EXCEPTION 'Batch % was not found.', p_batchid; END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Enter the quantity to write off.'; END IF;
    IF p_quantity > v_b.qtyonhand + 0.0005 THEN
        RAISE EXCEPTION 'Only % % are left in this batch.', trim(to_char(v_b.qtyonhand, 'FM999999999990.###')), v_b.baseunit;
    END IF;

    v_kind := CASE WHEN v_b.expirydate IS NOT NULL AND v_b.expirydate < public.fncompany_businessdate(p_farmid::text) THEN 'Expired' ELSE 'Damage' END;
    v_text := '[' || v_kind || '] Batch ' || COALESCE(v_b.lotnumber, v_b.internalref)
              || CASE WHEN v_b.expirydate IS NOT NULL THEN ' (expiry ' || to_char(v_b.expirydate, 'YYYY-MM-DD') || ')' ELSE '' END
              || CASE WHEN NULLIF(trim(p_reason), '') IS NOT NULL THEN ': ' || trim(p_reason) ELSE '' END;

    v_adjid := spgenericstockadjustment_insert(p_farmid, v_b.genericproductid, 'Decrease', p_quantity, v_text,
                                               (now() AT TIME ZONE 'utc')::timestamp, NULL, p_by);
    UPDATE genericstockadjustments
    SET reasoncode = CASE v_kind WHEN 'Expired' THEN 'Expired' ELSE 'Damaged' END,
        trackingdetail = jsonb_build_array(jsonb_build_object('batchId', p_batchid, 'quantity', p_quantity))
    WHERE genericstockadjustmentid = v_adjid;
    INSERT INTO genericinventorybatchevents (farmid, genericinventorybatchid, action, reason, details, createdby)
    VALUES (p_farmid, p_batchid, 'WrittenOff', NULLIF(trim(p_reason), ''),
            jsonb_build_object('quantity', p_quantity, 'adjustmentId', v_adjid, 'kind', v_kind), p_by);
    PERFORM spgenericstockadjustment_submit(v_adjid, p_farmid);
    PERFORM spgenericstockadjustment_approve(v_adjid, p_farmid, p_by);
    RETURN v_adjid;
END
$function$;

CREATE OR REPLACE FUNCTION public.spgenericproductbatch_update(p_farmid text, p_batchid integer, p_batchnumber text, p_expirydate date,
    p_notes text DEFAULT NULL::text)
 RETURNS void LANGUAGE plpgsql
AS $function$
DECLARE
    b     genericinventorybatches%ROWTYPE;
    v_why text;
BEGIN
    SELECT * INTO b FROM genericinventorybatches x WHERE x.genericinventorybatchid = p_batchid AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Batch % was not found.', p_batchid; END IF;
    IF b.ispretracking THEN
        RAISE EXCEPTION 'This is the stock that had no batch when tracking started. Use "Add batch" to give part of it a batch number.';
    END IF;
    IF NULLIF(trim(p_batchnumber), '') IS NULL AND p_expirydate IS NULL THEN
        RAISE EXCEPTION 'Enter a batch number or an expiry date.';
    END IF;
    v_why := fngenericbatch_conflict(p_farmid, b.genericproductid, p_batchnumber, p_expirydate, p_batchid);
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;
    BEGIN
        UPDATE genericinventorybatches
        SET lotnumber = NULLIF(trim(p_batchnumber), ''), expirydate = p_expirydate,
            notes = NULLIF(trim(p_notes), ''), updatedat = now() AT TIME ZONE 'utc'
        WHERE genericinventorybatchid = p_batchid;
    EXCEPTION WHEN unique_violation THEN
        RAISE EXCEPTION 'Another batch of this item already has the number %.', trim(p_batchnumber);
    END;
    INSERT INTO genericinventorybatchevents (farmid, genericinventorybatchid, action, details, createdby)
    VALUES (p_farmid, p_batchid, 'Edited',
            jsonb_build_object('lotNumber', jsonb_build_array(b.lotnumber, NULLIF(trim(p_batchnumber), '')),
                               'expiryDate', jsonb_build_array(b.expirydate, p_expirydate)), NULL);
END
$function$;

-- A batch is deleted only if it never held stock; otherwise it stays as history.
CREATE OR REPLACE FUNCTION public.spgenericproductbatch_delete(p_farmid text, p_batchid integer)
 RETURNS void LANGUAGE plpgsql
AS $function$
BEGIN
    PERFORM 1 FROM genericinventorybatches b WHERE b.genericinventorybatchid = p_batchid AND b.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Batch % was not found.', p_batchid; END IF;
    IF EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericbatchid = p_batchid) THEN
        RAISE EXCEPTION 'This batch has stock history, so it is kept. Write off its stock, or reverse the purchase it came from.';
    END IF;
    DELETE FROM genericinventorybatchevents WHERE genericinventorybatchid = p_batchid;
    DELETE FROM genericinventorybatches WHERE genericinventorybatchid = p_batchid;
END
$function$;

-- pharmacy dashboard counters read the new batches
DO $$
DECLARE v_src text;
BEGIN
    SELECT pg_get_functiondef('spgenericpharmacy_dashboard'::regproc) INTO v_src;
    IF position('genericproductbatches' IN v_src) > 0 THEN
        v_src := replace(v_src, 'genericproductbatches b', 'genericinventorybatches b');
        v_src := replace(v_src, 'b.quantityremaining', 'b.qtyonhand');
        EXECUTE v_src;
    END IF;
END $$;
