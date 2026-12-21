-- 709 (Gyimah): Advanced inventory tracking, stage 6 -- views, traceability, block / release.
--
-- * spgenericinventory_batchstatus: block / release a batch (reason required to block), with an event row.
-- * spgenericinventory_batchdetail: one batch: its quantities, movements and the customers it went to
--   (recall / traceability). No costs.
-- * spgenericinventory_batchesall: every batch of the company (filter by item, status, expiry) -- the
--   batch balance / expiring / expired / blocked report.
-- * spgenericinventory_unitdetail: one item: identifiers, state, history, sales. No costs.
-- * spgenericinventory_unitcosts / spgenericinventory_batchcosts: acquisition layers, cost of sales and
--   profit (served only under inventory-tracking/costs, so only users with inventory costing see them).
-- * spgenericstockmove_list: a movement's value and cost source add up all of its layers (one per
--   batch / item; it read one) and every row says which batches / items moved ("tracking").

CREATE OR REPLACE FUNCTION public.spgenericinventory_batchstatus(p_farmid text, p_batchid integer, p_action text, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    b genericinventorybatches%ROWTYPE;
BEGIN
    SELECT * INTO b FROM genericinventorybatches WHERE genericinventorybatchid = p_batchid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Batch not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'Block' THEN
        IF b.status = 'Blocked' THEN RAISE EXCEPTION 'This batch is already blocked.' USING ERRCODE = 'P0001'; END IF;
        IF NULLIF(btrim(p_reason), '') IS NULL OR length(btrim(p_reason)) < 3 THEN
            RAISE EXCEPTION 'Give the reason the batch is blocked (recall, quality hold, damage ...).' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericinventorybatches SET status = 'Blocked', blockreason = left(btrim(p_reason), 400), blockedby = p_by,
               blockedat = (now() AT TIME ZONE 'utc'), updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericinventorybatchid = p_batchid;
    ELSIF p_action = 'Release' THEN
        IF b.status <> 'Blocked' THEN RAISE EXCEPTION 'This batch is not blocked.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericinventorybatches SET status = 'Active', blockreason = NULL, blockedby = NULL, blockedat = NULL,
               updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericinventorybatchid = p_batchid;
    ELSE
        RAISE EXCEPTION 'Choose Block or Release.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericinventorybatchevents (farmid, genericinventorybatchid, action, reason, details, createdby)
    VALUES (p_farmid, p_batchid, CASE p_action WHEN 'Block' THEN 'Blocked' ELSE 'Released' END, NULLIF(btrim(p_reason), ''),
            jsonb_build_object('previousStatus', b.status, 'previousReason', b.blockreason), p_by);
    RETURN public.spgenericinventory_batchdetail(p_farmid, p_batchid);
END $$;

-- a stock movement in words, for history lists
CREATE OR REPLACE FUNCTION public.fngenericinventory_movementlabel(m genericstockmovements)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN m.referencetype = 'Sale' THEN COALESCE('Sale ' || (SELECT NULLIF(s.receiptnumber, '') FROM genericsales s WHERE s.genericsaleid = m.referenceid), 'Sale #' || m.referenceid)
        WHEN m.referencetype = 'Purchase' THEN 'Purchase #' || m.referenceid
        WHEN m.referencetype = 'Adjustment' THEN public.fngenericstockadj_reference(m.referenceid)
        WHEN m.referencetype = 'StockTransfer' THEN public.fngenericstocktransfer_reference(m.referenceid)
        WHEN m.referencetype = 'VehicleLoading' THEN 'Delivery run #' || m.referenceid
        WHEN m.referencetype = 'GenericInternalUsage' THEN 'Internal use #' || m.referenceid
        ELSE COALESCE(m.reason, m.movementtype) END;
$$;

CREATE OR REPLACE FUNCTION public.spgenericinventory_batchdetail(p_farmid text, p_batchid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'batchId', b.genericinventorybatchid, 'productId', b.genericproductid, 'productName', p.productname,
        'unit', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
        'internalRef', b.internalref, 'lotNumber', b.lotnumber, 'manufacturer', b.manufacturer,
        'mfgDate', b.mfgdate, 'expiryDate', b.expirydate, 'status', b.status, 'blockReason', b.blockreason,
        'blockedBy', COALESCE(public.fngeneric_username(b.blockedby), b.blockedby), 'blockedAt', b.blockedat,
        'isPreTracking', b.ispretracking, 'notes', b.notes, 'createdAt', b.createdat,
        'qtyOnHand', COALESCE((SELECT SUM(l.remainingquantity) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid), 0),
        'qtyReceived', COALESCE((SELECT SUM(t.quantity) FROM genericstockmovementtracking t JOIN genericstockmovements m ON m.genericstockmovementid = t.genericstockmovementid
                                  WHERE t.genericbatchid = b.genericinventorybatchid AND t.quantity > 0 AND m.restoresmovementid IS NULL AND m.reversesmovementid IS NULL
                                    AND m.movementtype NOT IN ('TransferIn', 'ReturnIn')), 0),
        'expired', b.expirydate IS NOT NULL AND b.expirydate < public.fncompany_businessdate(p_farmid),
        'daysToExpiry', CASE WHEN b.expirydate IS NOT NULL THEN b.expirydate - public.fncompany_businessdate(p_farmid) END,
        'events', COALESCE((SELECT jsonb_agg(jsonb_build_object('action', e.action, 'reason', e.reason,
                                                               'by', COALESCE(public.fngeneric_username(e.createdby), e.createdby), 'at', e.createdat)
                                             ORDER BY e.createdat DESC)
                            FROM genericinventorybatchevents e WHERE e.genericinventorybatchid = b.genericinventorybatchid), '[]'::jsonb),
        'movements', COALESCE((SELECT jsonb_agg(jsonb_build_object('movementId', m.genericstockmovementid, 'date', m.movementdate,
                                                                  'type', m.movementtype, 'quantity', x.q, 'reference', public.fngenericinventory_movementlabel(m),
                                                                  'referenceType', m.referencetype, 'referenceId', m.referenceid)
                                                ORDER BY m.movementdate DESC, m.genericstockmovementid DESC)
                               FROM (SELECT t.genericstockmovementid AS mid, SUM(t.quantity) AS q FROM genericstockmovementtracking t
                                     WHERE t.genericbatchid = b.genericinventorybatchid GROUP BY 1) x
                               JOIN genericstockmovements m ON m.genericstockmovementid = x.mid
                               WHERE m.movementtype NOT IN ('ProjectTransfer', 'ProjectTransferReversal') OR x.q <> 0), '[]'::jsonb),
        -- traceability: who received goods from this batch (net of returns)
        'customers', COALESCE((SELECT jsonb_agg(jsonb_build_object('customerId', c.cid, 'customerName', c.cname, 'quantity', c.q,
                                                                  'sales', c.sales, 'lastDate', c.last) ORDER BY c.last DESC)
                               FROM (SELECT s.genericcustomerid AS cid, MAX(cu.customername) AS cname,
                                            SUM(-t.quantity) AS q, MAX(s.saledate) AS last,
                                            jsonb_agg(DISTINCT jsonb_build_object('saleId', s.genericsaleid, 'receiptNumber', s.receiptnumber)) AS sales
                                     FROM genericstockmovementtracking t
                                     JOIN genericstockmovements m ON m.genericstockmovementid = t.genericstockmovementid
                                     JOIN genericsales s ON s.genericsaleid = m.referenceid
                                     LEFT JOIN genericcustomers cu ON cu.genericcustomerid = s.genericcustomerid
                                     WHERE t.genericbatchid = b.genericinventorybatchid AND m.referencetype = 'Sale'
                                     GROUP BY s.genericcustomerid HAVING SUM(-t.quantity) > 0) c), '[]'::jsonb))
    FROM genericinventorybatches b JOIN genericproducts p ON p.genericproductid = b.genericproductid
    WHERE b.genericinventorybatchid = p_batchid AND b.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION public.spgenericinventory_batchesall(p_farmid text, p_filter jsonb)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH d AS (SELECT public.fncompany_businessdate(p_farmid) AS today),
    b AS (
        SELECT b.*, p.productname, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit,
               COALESCE(t.expirywarndays, 30) AS warn,
               COALESCE((SELECT SUM(l.remainingquantity) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid), 0) AS onhand
        FROM genericinventorybatches b
        JOIN genericproducts p ON p.genericproductid = b.genericproductid AND COALESCE(p.isdeleted, false) = false
        LEFT JOIN genericproducttracking t ON t.genericproductid = b.genericproductid
        WHERE b.farmid = p_farmid
          AND (NULLIF(p_filter->>'productId', '') IS NULL OR b.genericproductid = (p_filter->>'productId')::int)
          AND (NULLIF(btrim(p_filter->>'search'), '') IS NULL
               OR p.productname ILIKE '%' || btrim(p_filter->>'search') || '%'
               OR b.lotnumber ILIKE '%' || btrim(p_filter->>'search') || '%'
               OR b.internalref ILIKE '%' || btrim(p_filter->>'search') || '%')
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'batchId', b.genericinventorybatchid, 'productId', b.genericproductid, 'productName', b.productname, 'unit', b.unit,
               'internalRef', b.internalref, 'lotNumber', b.lotnumber, 'manufacturer', b.manufacturer,
               'mfgDate', b.mfgdate, 'expiryDate', b.expirydate, 'status', b.status, 'blockReason', b.blockreason,
               'qtyOnHand', b.onhand, 'isPreTracking', b.ispretracking,
               'expired', b.expirydate IS NOT NULL AND b.expirydate < d.today,
               'expiringSoon', b.expirydate IS NOT NULL AND b.expirydate >= d.today AND b.expirydate <= d.today + b.warn,
               'daysToExpiry', CASE WHEN b.expirydate IS NOT NULL THEN b.expirydate - d.today END)
           ORDER BY b.expirydate NULLS LAST, b.productname, b.genericinventorybatchid), '[]'::jsonb)
    FROM b, d
    WHERE (COALESCE((p_filter->>'includeEmpty')::boolean, false) OR b.onhand > 0)
      AND CASE COALESCE(NULLIF(p_filter->>'view', ''), 'all')
              WHEN 'expired'  THEN b.expirydate IS NOT NULL AND b.expirydate < d.today
              WHEN 'expiring' THEN b.expirydate IS NOT NULL AND b.expirydate >= d.today AND b.expirydate <= d.today + b.warn
              WHEN 'blocked'  THEN b.status = 'Blocked'
              ELSE true END;
$$;

CREATE OR REPLACE FUNCTION public.spgenericinventory_unitdetail(p_farmid text, p_unitid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'unitId', u.genericinventoryunitid, 'productId', u.genericproductid, 'productName', p.productname,
        'identifierLabel', COALESCE(t.identifierlabel, u.identifierkey), 'identifier', u.identifiervalue,
        'internalRef', u.internalref, 'condition', u.condition, 'notes', u.notes,
        'ownership', u.ownership, 'physical', u.physical, 'availability', u.availability, 'disposition', u.disposition,
        'unavailableReason', u.unavailablereason, 'acquisitionCount', u.acquisitioncount, 'createdAt', u.createdat,
        'scope', (SELECT public.fngenericscope_label(p_farmid, l.scopekind, l.genericprojectid) FROM genericcostlayers l
                  WHERE l.genericcostlayerid = u.currentlayerid AND l.remainingquantity > 0),
        'reservedFor', (SELECT jsonb_build_object('orderId', r.genericcustomerorderid) FROM genericinventoryreservations r
                        WHERE r.genericunitid = u.genericinventoryunitid AND r.status = 'Active' LIMIT 1),
        'identifiers', COALESCE((SELECT jsonb_agg(jsonb_build_object('key', i.idkey, 'label', i.idlabel, 'value', i.idvalue, 'primary', i.isprimary)
                                                  ORDER BY i.isprimary DESC, i.idlabel)
                                 FROM genericinventoryunitidentifiers i WHERE i.genericinventoryunitid = u.genericinventoryunitid), '[]'::jsonb),
        'movements', COALESCE((SELECT jsonb_agg(jsonb_build_object('movementId', m.genericstockmovementid, 'date', m.movementdate,
                                                                  'type', m.movementtype, 'quantity', x.q, 'reference', public.fngenericinventory_movementlabel(m),
                                                                  'referenceType', m.referencetype, 'referenceId', m.referenceid)
                                                ORDER BY m.movementdate DESC, m.genericstockmovementid DESC)
                               FROM (SELECT tr.genericstockmovementid AS mid, SUM(tr.quantity) AS q FROM genericstockmovementtracking tr
                                     WHERE tr.genericunitid = u.genericinventoryunitid GROUP BY 1) x
                               JOIN genericstockmovements m ON m.genericstockmovementid = x.mid), '[]'::jsonb),
        'sales', COALESCE((SELECT jsonb_agg(jsonb_build_object('saleId', s.genericsaleid, 'receiptNumber', s.receiptnumber, 'date', s.saledate,
                                                              'customerName', cu.customername, 'status', s.status) ORDER BY s.saledate DESC)
                           FROM (SELECT DISTINCT m.referenceid FROM genericstockmovementtracking tr
                                 JOIN genericstockmovements m ON m.genericstockmovementid = tr.genericstockmovementid
                                 WHERE tr.genericunitid = u.genericinventoryunitid AND m.referencetype = 'Sale' AND tr.quantity < 0) x
                           JOIN genericsales s ON s.genericsaleid = x.referenceid
                           LEFT JOIN genericcustomers cu ON cu.genericcustomerid = s.genericcustomerid), '[]'::jsonb),
        'corrections', COALESCE((SELECT jsonb_agg(to_jsonb(c) - 'farmid' ORDER BY c.changedat DESC)
                                 FROM genericinventoryidentifiercorrections c WHERE c.genericinventoryunitid = u.genericinventoryunitid), '[]'::jsonb))
    FROM genericinventoryunits u
    JOIN genericproducts p ON p.genericproductid = u.genericproductid
    LEFT JOIN genericproducttracking t ON t.genericproductid = u.genericproductid
    WHERE u.genericinventoryunitid = p_unitid AND u.farmid = p_farmid;
$$;

-- costs: acquisition layers, cost of sales, revenue and profit for one item / batch
CREATE OR REPLACE FUNCTION public.spgenericinventory_trackedcosts(p_farmid text, p_kind text, p_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH l AS (
        SELECT l.* FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND ((p_kind = 'unit' AND l.genericunitid = p_id) OR (p_kind = 'batch' AND l.genericbatchid = p_id))
    ), sold AS (
        SELECT a.consumermovementid AS mid, SUM(a.cost) AS cost, SUM(a.quantity) AS q
        FROM genericcostallocations a JOIN l ON l.genericcostlayerid = a.genericcostlayerid
        JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid AND m.referencetype = 'Sale'
        WHERE a.kind IN ('Draw', 'Provisional') AND public.fngenericcost_allocopen(a.genericcostallocationid) > 0.0000005
        GROUP BY 1
    ), rev AS (
        -- the sale line's net amount, shared by quantity when a line holds several items / batches
        SELECT sd.mid, sd.cost, sd.q, s.genericsaleid, s.receiptnumber, s.saledate,
               ROUND(COALESCE((SELECT SUM((si.quantity * si.unitprice - COALESCE(si.discountamount, 0))
                                          * sd.q / NULLIF(si.quantity * COALESCE(NULLIF(si.unitfactor, 0), 1), 0))
                               FROM genericsaleitems si
                               WHERE si.genericsaleid = s.genericsaleid AND si.genericproductid = m.genericproductid), 0), 2) AS revenue
        FROM sold sd JOIN genericstockmovements m ON m.genericstockmovementid = sd.mid
        JOIN genericsales s ON s.genericsaleid = m.referenceid
    )
    SELECT jsonb_build_object(
        'layers', COALESCE((SELECT jsonb_agg(jsonb_build_object('layerId', l.genericcostlayerid, 'source', l.sourcetype,
                                                               'label', public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL),
                                                               'date', l.acquisitiondate, 'quantity', l.originalquantity, 'remaining', l.remainingquantity,
                                                               'unitCost', l.unitcost, 'totalCost', l.totalcost, 'remainingCost', l.remainingcost,
                                                               'costSource', l.costsource, 'deferredRemaining', l.deferredremainingcost)
                                             ORDER BY l.acquisitiondate, l.genericcostlayerid) FROM l WHERE l.splitfromlayerid IS NULL OR l.transferid IS NOT NULL), '[]'::jsonb),
        'onHandValue', COALESCE((SELECT SUM(l.remainingcost) FROM l), 0),
        'sales', COALESCE((SELECT jsonb_agg(jsonb_build_object('saleId', r.genericsaleid, 'receiptNumber', r.receiptnumber, 'date', r.saledate,
                                                              'quantity', r.q, 'revenue', r.revenue, 'cost', r.cost, 'profit', r.revenue - r.cost)
                                            ORDER BY r.saledate) FROM rev r), '[]'::jsonb),
        'revenue', COALESCE((SELECT SUM(revenue) FROM rev), 0),
        'costOfSales', COALESCE((SELECT SUM(cost) FROM rev), 0),
        'profit', COALESCE((SELECT SUM(revenue - cost) FROM rev), 0));
$$;

-- ─── stock movements list: all layers + which batches / items ─
CREATE OR REPLACE FUNCTION public.spgenericstockmove_list(p_farmid text, p_fromdate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_todate timestamp without time zone DEFAULT NULL::timestamp without time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH mv AS (
        SELECT m.*, SUM(m.quantity) OVER (PARTITION BY m.genericproductid ORDER BY m.movementdate, m.genericstockmovementid) AS running
        FROM   genericstockmovements m WHERE m.farmid = p_farmid
    ), f AS (
        SELECT mv.* FROM mv
        WHERE (p_fromdate IS NULL OR mv.movementdate >= p_fromdate)
          AND (p_todate IS NULL OR mv.movementdate <= p_todate
               OR (p_todate = date_trunc('day', p_todate) AND mv.movementdate < p_todate + interval '1 day'))
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'genericStockMovementId', f.genericstockmovementid, 'genericProductId', f.genericproductid,
        'productName', p.productname, 'unitOfMeasure', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
        'movementDate', f.movementdate, 'createdAt', f.createdat, 'movementType', f.movementtype,
        'quantity', f.quantity, 'unitCost', f.unitcost, 'totalCostValue', f.totalcostvalue,
        'referenceType', f.referencetype, 'referenceId', f.referenceid,
        'reason', f.reason, 'notes', f.notes,
        'createdBy', COALESCE(public.fngeneric_username(f.createdby), f.createdby),
        'approvedBy', COALESCE(public.fngeneric_username(f.approvedby), f.approvedby),
        'runningBalance', f.running,
        'isManual', a.genericstockadjustmentid IS NOT NULL,
        -- 589: a transfer between projects (zero quantity: company stock unchanged)
        'isTransfer', tr.genericstocktransferid IS NOT NULL,
        'transferId', tr.genericstocktransferid,
        'transferFrom', CASE WHEN tr.genericstocktransferid IS NOT NULL THEN public.fngenericscope_label(p_farmid, tr.fromscopekind, tr.fromprojectid) END,
        'transferTo', CASE WHEN tr.genericstocktransferid IS NOT NULL THEN public.fngenericscope_label(p_farmid, tr.toscopekind, tr.toprojectid) END,
        'transferQuantity', tr.quantity,
        'adjustmentId', a.genericstockadjustmentid,
        'reference', CASE WHEN a.genericstockadjustmentid IS NOT NULL THEN public.fngenericstockadj_reference(a.genericstockadjustmentid)
                          WHEN tr.genericstocktransferid IS NOT NULL THEN public.fngenericstocktransfer_reference(tr.genericstocktransferid) END,
        'operation', a.operation, 'reasonCode', a.reasoncode,
        'reasonLabel', CASE WHEN a.reasoncode IS NOT NULL THEN public.fngenericstockadj_reasonlabel(a.reasoncode)
                            WHEN f.movementtype = 'ProjectTransfer' THEN 'Transfer between projects'
                            WHEN f.movementtype = 'ProjectTransferReversal' THEN 'Transfer reversed' END,
        'isCorrection', COALESCE(a.iscorrection, false),
        'reversesMovementId', f.reversesmovementid,
        'reversedByMovementId', rv.genericstockmovementid,
        'reversalReason', COALESCE(a.reversalreason, CASE WHEN f.movementtype = 'ProjectTransfer' THEN tr.reversalreason END),
        'status', CASE WHEN f.movementtype = 'ProjectTransferReversal' THEN 'Reversal'
                       WHEN f.movementtype = 'ProjectTransfer' THEN CASE WHEN tr.status = 'Reversed' THEN 'Reversed' ELSE 'Active' END
                       WHEN f.reversesmovementid IS NOT NULL THEN 'Reversal'
                       WHEN rv.genericstockmovementid IS NOT NULL THEN 'Reversed'
                       WHEN a.genericstockadjustmentid IS NOT NULL THEN 'Active' END,
        'acquisitionValue', COALESCE(tr.acquisitionvalue, al.cost, ly.totalcost, rs.cost),
        'recognizedExpense', COALESCE(al.rec, 0) - COALESCE(rs.rec, 0),
        'costSource', COALESCE(ly.costsource, al.costsource),
        'needsValuation', COALESCE(ly.needsvaluation, al.unknown, false),
        'recognitionStatus', ly.recognitionstatus,
        'scopes', COALESCE(sc.scopes, '[]'::jsonb),
        'tracking', CASE WHEN tk.n > 0 THEN jsonb_build_object('count', tk.n, 'rows', tk.rows) END)
        ORDER BY f.movementdate DESC, f.genericstockmovementid DESC), '[]'::jsonb)
    FROM   f
    JOIN   genericproducts p ON p.genericproductid = f.genericproductid
    LEFT   JOIN genericstockadjustments a ON f.referencetype = 'Adjustment' AND a.genericstockadjustmentid = f.referenceid AND a.farmid = p_farmid
    LEFT   JOIN genericstockmovements rv ON rv.reversesmovementid = f.genericstockmovementid
    LEFT   JOIN genericstocktransfers tr ON f.referencetype = 'StockTransfer' AND tr.genericstocktransferid = f.referenceid AND tr.farmid = p_farmid
    -- 589: the movement's own layer (a transfer's split-off pieces share its movement)
    -- 709: all of the movement's layers (one per batch / item for tracked stock)
    LEFT   JOIN LATERAL (SELECT SUM(l1.totalcost) AS totalcost, MIN(l1.costsource) AS costsource,
                                bool_or(l1.needsvaluation) AS needsvaluation, MIN(l1.recognitionstatus) AS recognitionstatus
                         FROM genericcostlayers l1
                         WHERE l1.sourcemovementid = f.genericstockmovementid AND l1.splitfromlayerid IS NULL
                         HAVING COUNT(*) > 0) ly ON f.movementtype NOT IN ('ProjectTransfer', 'ProjectTransferReversal')
    LEFT   JOIN LATERAL (SELECT COUNT(*) AS n,
                                jsonb_agg(jsonb_build_object('batchId', t.genericbatchid, 'unitId', t.genericunitid, 'quantity', t.q,
                                                             'label', COALESCE(public.fngenericinventory_unitlabel(t.genericunitid),
                                                                               public.fngenericinventory_batchlabel(t.genericbatchid)))
                                          ORDER BY t.genericbatchid, t.genericunitid) FILTER (WHERE t.rn <= 5) AS rows
                         FROM (SELECT x.genericbatchid, x.genericunitid, SUM(x.quantity) AS q,
                                      row_number() OVER (ORDER BY x.genericbatchid, x.genericunitid) AS rn
                               FROM genericstockmovementtracking x WHERE x.genericstockmovementid = f.genericstockmovementid
                               GROUP BY 1, 2 HAVING SUM(x.quantity) <> 0) t) tk ON TRUE
    LEFT   JOIN LATERAL (SELECT SUM(x.cost) AS cost, SUM(x.recognizedcost) AS rec,
                                MIN(xl.costsource) AS costsource, bool_or(xl.needsvaluation) AS unknown
                         FROM genericcostallocations x LEFT JOIN genericcostlayers xl ON xl.genericcostlayerid = x.genericcostlayerid
                         WHERE x.consumermovementid = f.genericstockmovementid AND x.kind IN ('Draw', 'Provisional', 'Retire')) al ON TRUE
    LEFT   JOIN LATERAL (SELECT SUM(r.cost) AS cost, SUM(r.recognizedcost) AS rec
                         FROM genericcostrestorations r WHERE r.restoringmovementid = f.genericstockmovementid) rs ON TRUE
    -- 587: which scopes this movement changed, and by how much (a movement
    -- touching three projects is one row with three parts, never three rows).
    LEFT   JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('scopeKind', z.k, 'projectId', z.p,
                                            'scope', public.fngenericscope_label(p_farmid, z.k, z.p),
                                            'quantity', z.q, 'value', z.v, 'recognized', z.r)
                         ORDER BY CASE z.k WHEN 'Project' THEN 1 WHEN 'General' THEN 2 ELSE 3 END, z.p) AS scopes
        FROM (SELECT y.k, y.p, SUM(y.q) AS q, SUM(y.v) AS v, SUM(y.r) AS r FROM (
                  SELECT l.originalscopekind AS k, l.originalprojectid AS p, l.originalquantity AS q, l.totalcost AS v, 0::numeric AS r
                  FROM genericcostlayers l WHERE l.sourcemovementid = f.genericstockmovementid AND l.splitfromlayerid IS NULL
                    AND f.movementtype NOT IN ('ProjectTransfer', 'ProjectTransferReversal')
                  UNION ALL
                  -- 589: a transfer takes from one scope and gives to another
                  SELECT CASE WHEN g.sgn < 0 THEN tr.fromscopekind ELSE tr.toscopekind END,
                         CASE WHEN g.sgn < 0 THEN tr.fromprojectid ELSE tr.toprojectid END,
                         g.sgn * tr.quantity, g.sgn * tr.acquisitionvalue, 0
                  FROM (VALUES (-1), (1)) g(sgn)
                  WHERE tr.genericstocktransferid IS NOT NULL AND f.movementtype = 'ProjectTransfer'
                  UNION ALL
                  SELECT CASE WHEN g.sgn < 0 THEN tr.toscopekind ELSE tr.fromscopekind END,
                         CASE WHEN g.sgn < 0 THEN tr.toprojectid ELSE tr.fromprojectid END,
                         g.sgn * tr.quantity, g.sgn * tr.acquisitionvalue, 0
                  FROM (VALUES (-1), (1)) g(sgn)
                  WHERE tr.genericstocktransferid IS NOT NULL AND f.movementtype = 'ProjectTransferReversal'
                  UNION ALL
                  SELECT x.scopekind, x.genericprojectid, -x.quantity, -x.cost, x.recognizedcost
                  FROM genericcostallocations x
                  WHERE x.consumermovementid = f.genericstockmovementid AND x.kind IN ('Draw', 'Provisional', 'Retire')
                  UNION ALL
                  SELECT oa.scopekind, oa.genericprojectid, r.quantity, r.cost, -r.recognizedcost
                  FROM genericcostrestorations r JOIN genericcostallocations oa ON oa.genericcostallocationid = r.genericcostallocationid
                  WHERE r.restoringmovementid = f.genericstockmovementid) y
              WHERE y.k IS NOT NULL
              GROUP BY 1, 2) z) sc ON TRUE;
$function$;
