-- =============================================================================
-- 574_Enock_GenericInventoryMovements
-- Generic only. Stock Movements: manual movements that know WHY stock moved,
-- what it was worth and how to undo it exactly.
--
-- Root cause fixed here: fngenericpurchase_reversalstate called a purchase
-- "sold or used" whenever ANY allocation touched its cost layer (and, before
-- that, whenever total stock was below the purchase quantity). A manual
-- adjustment that removed the purchased unit therefore looked like a sale and
-- blocked the reversal. Now the purchase's usage is read per consuming
-- document type (fngenericpurchase_usage) and the blocker names the real
-- documents (sale / manual adjustment / internal use / ...).
--
-- What this adds (built on the 555 cost engine, no second ledger):
--  * genericstockadjustments: operation (Add / Remove / Count / Opening),
--    reason code, counted qty, unit cost + cost source (Actual / Estimated /
--    ProductDefault / Unknown / Zero), recognition status for opening stock,
--    source-specific layers for corrections, request key, movement link and
--    reversal columns.
--  * genericstockmovements.reversesmovementid: a reversal is a NEW linked
--    movement with the SAME reference (Adjustment #n) as the original, so the
--    engine restores the exact layers the original drew (fngenericcost_restore)
--    or retires the exact layer the original created (fngenericcost_retire).
--    A unique index makes a second reversal impossible.
--  * corrections (Incorrect opening inventory / Recording error) remove stock
--    from CHOSEN opening/manual layers with no P&L (the entry was wrong, nothing
--    was lost); every other removal draws by FIFO/LIFO/HIFO and recognises the
--    deferred share as Stock losses, per layer.
--  * a reversed loss is NOT edited away: a separate NonCash row
--    'GenericStockLossCostReversal' (negative, dated the reversal day) offsets
--    it, so last month's P&L stays as it was.
--  * spgenericstockmove_post / _reverse run the real posting for the preview
--    and roll it back (SQLSTATE GPRVW), so the preview IS the posting logic; a
--    fingerprint makes the post refuse if the impact changed since the preview.
--  * optional approval (genericcostingsettings.requireadjustmentapproval,
--    default OFF): a pending movement changes nothing until approved, and the
--    approval re-runs the same posting (a count is recomputed then).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------
ALTER TABLE genericstockadjustments
    ADD COLUMN IF NOT EXISTS operation          text,      -- Add | Remove | Count | Opening; NULL = before 574
    ADD COLUMN IF NOT EXISTS reasoncode         text,
    ADD COLUMN IF NOT EXISTS countedquantity    numeric,
    ADD COLUMN IF NOT EXISTS systemquantity     numeric,   -- recorded stock when posted
    ADD COLUMN IF NOT EXISTS unitcost           numeric,
    ADD COLUMN IF NOT EXISTS costsource         text,      -- Actual | Estimated | ProductDefault | Unknown | Zero
    ADD COLUMN IF NOT EXISTS recognitionstatus  text,      -- NotRecognized | AlreadyRecognized | Unknown
    ADD COLUMN IF NOT EXISTS sourcelayers       jsonb,     -- [{layerId, quantity}] (corrections only)
    ADD COLUMN IF NOT EXISTS iscorrection       boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS requestkey         text,
    ADD COLUMN IF NOT EXISTS movementid         integer,
    ADD COLUMN IF NOT EXISTS reversalmovementid integer,
    ADD COLUMN IF NOT EXISTS reversedat         timestamp,
    ADD COLUMN IF NOT EXISTS reversedby         text,
    ADD COLUMN IF NOT EXISTS reversalreason     text;

CREATE UNIQUE INDEX IF NOT EXISTS ux_genericstockadjustments_requestkey
    ON genericstockadjustments (farmid, requestkey) WHERE requestkey IS NOT NULL;

ALTER TABLE genericstockmovements ADD COLUMN IF NOT EXISTS reversesmovementid integer;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericstockmovements_reverses
    ON genericstockmovements (reversesmovementid) WHERE reversesmovementid IS NOT NULL;

ALTER TABLE genericcostlayers
    ADD COLUMN IF NOT EXISTS costsource        text,
    ADD COLUMN IF NOT EXISTS needsvaluation    boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS recognitionstatus text;

CREATE INDEX IF NOT EXISTS ix_genericcostrestorations_restoring ON genericcostrestorations (restoringmovementid);

ALTER TABLE genericcostingsettings
    ADD COLUMN IF NOT EXISTS requireadjustmentapproval boolean NOT NULL DEFAULT false;

-- Backfill: the movement of every approved adjustment (one each before 574).
UPDATE genericstockadjustments a
SET    movementid = x.id
FROM  (SELECT m.referenceid, MIN(m.genericstockmovementid) AS id
       FROM   genericstockmovements m
       WHERE  m.referencetype = 'Adjustment' AND m.reversesmovementid IS NULL
       GROUP  BY m.referenceid) x
WHERE  x.referenceid = a.genericstockadjustmentid AND a.movementid IS NULL;

-- Backfill: where each existing layer's cost came from. Nothing is revalued.
UPDATE genericcostlayers l
SET    costsource = CASE
           WHEN l.costbasis = 'Zero'                                 THEN 'Unknown'
           WHEN l.referencetype = 'Purchase'                         THEN 'Actual'
           WHEN l.sourcetype IN ('OpeningStock', 'AdjustmentIn')     THEN 'ProductDefault'
           WHEN l.costbasis = 'ProductCostPrice'                     THEN 'ProductDefault'
           ELSE 'Recorded' END,
       needsvaluation = (l.costbasis = 'Zero' AND l.referencetype IS DISTINCT FROM 'Purchase')
WHERE  l.costsource IS NULL;

-- ---------------------------------------------------------------------------
-- 2. Cost engine: a layer from a 574 movement takes the cost the user chose
--    (0 is honoured for Unknown / Zero -- never silently the product price).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcost_incost(p_m genericstockmovements, OUT unitcost numeric, OUT costbasis text)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_costprice numeric;
    v_uc        numeric;
    v_src       text;
BEGIN
    -- 574: a manual movement carries its own cost decision.
    IF p_m.referencetype = 'Adjustment' AND p_m.referenceid IS NOT NULL AND p_m.reversesmovementid IS NULL THEN
        SELECT a.unitcost, a.costsource INTO v_uc, v_src FROM genericstockadjustments a
        WHERE  a.genericstockadjustmentid = p_m.referenceid AND a.farmid = p_m.farmid AND a.operation IS NOT NULL;
        IF v_src IS NOT NULL THEN
            unitcost  := COALESCE(v_uc, 0);
            costbasis := CASE WHEN v_src IN ('Unknown', 'Zero') THEN 'Zero' ELSE 'Movement' END;
            RETURN;
        END IF;
    END IF;
    -- Delivery rows carry the SELLING price in unitcost, never a cost.
    IF p_m.movementtype NOT IN ('Delivery Load', 'Delivery Return', 'Delivery Cancel') THEN
        IF COALESCE(ABS(p_m.totalcostvalue), 0) > 0 AND COALESCE(p_m.quantity, 0) <> 0 THEN
            unitcost := ABS(p_m.totalcostvalue) / ABS(p_m.quantity); costbasis := 'Movement'; RETURN;
        ELSIF COALESCE(p_m.unitcost, 0) > 0 THEN
            unitcost := p_m.unitcost; costbasis := 'Movement'; RETURN;
        END IF;
    END IF;
    SELECT p.costprice INTO v_costprice FROM genericproducts p
    WHERE p.genericproductid = p_m.genericproductid AND p.farmid = p_m.farmid;
    IF COALESCE(v_costprice, 0) > 0 THEN
        unitcost := v_costprice; costbasis := 'ProductCostPrice';
    ELSE
        unitcost := 0; costbasis := 'Zero';
    END IF;
END $function$;

-- Opening inventory whose cost the business ALREADY expensed in its own past
-- books: the layer is expense-at-purchase (0 deferred), so selling or losing it
-- never expenses it again. Everything else non-purchase stays DEFERRED (user
-- decision 2026-12-07: surplus / found stock as today).
CREATE OR REPLACE FUNCTION public.fngenericcost_layerpolicy(p_m genericstockmovements, OUT policy text, OUT deferredfraction numeric)
 RETURNS record
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_line text;
    v_cost numeric;
    v_def  numeric;
BEGIN
    deferredfraction := 1;
    IF p_m.movementtype = 'PurchaseIn' AND p_m.referencetype = 'Purchase' THEN
        SELECT MIN(i.recognitionpolicy) INTO v_line FROM genericpurchaseitems i
        WHERE i.genericpurchaseid = p_m.referenceid AND i.genericproductid = p_m.genericproductid;
        policy := COALESCE(v_line, public.fngenericcost_recognition(p_m.farmid, p_m.genericproductid));
    ELSIF p_m.referencetype = 'Adjustment' AND p_m.reversesmovementid IS NULL
          AND EXISTS (SELECT 1 FROM genericstockadjustments a
                      WHERE a.genericstockadjustmentid = p_m.referenceid AND a.farmid = p_m.farmid
                        AND a.recognitionstatus = 'AlreadyRecognized') THEN
        policy := 'EXPENSE_AT_PURCHASE';
    ELSIF p_m.movementtype = 'TransferIn' AND p_m.referencetype = 'BaleOpening' THEN
        SELECT SUM(a.cost), SUM(a.deferredcost) INTO v_cost, v_def FROM genericcostallocations a
        WHERE a.farmid = p_m.farmid AND a.referencetype = 'BaleOpening' AND a.referenceid = p_m.referenceid
          AND a.kind IN ('Draw', 'Provisional') AND a.movementtype = 'TransferOut';
        IF COALESCE(v_def, 0) > 0 THEN
            policy := 'DEFERRED';
            deferredfraction := LEAST(v_def / NULLIF(v_cost, 0), 1);
        ELSE
            policy := 'EXPENSE_AT_PURCHASE';
        END IF;
    ELSE
        policy := 'DEFERRED';
    END IF;
    IF policy = 'EXPENSE_AT_PURCHASE' THEN deferredfraction := 0; END IF;
END $function$;

-- Source-specific removal (corrections only): take exactly the chosen
-- quantities from exactly the chosen layers. A correction removes a wrong
-- entry: its deferred value leaves with NO P&L (recognizedcost 0).
CREATE OR REPLACE FUNCTION public.fngenericcost_drawlayers(p_m genericstockmovements, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_src   jsonb;
    v_corr  boolean;
    v_total numeric;
    v_s     record;
    v_l     genericcostlayers%ROWTYPE;
    v_take  numeric;
    v_cost  numeric;
    v_def   numeric;
BEGIN
    SELECT a.sourcelayers, a.iscorrection INTO v_src, v_corr FROM genericstockadjustments a
    WHERE  a.genericstockadjustmentid = p_m.referenceid AND a.farmid = p_m.farmid;
    SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) INTO v_total FROM jsonb_array_elements(v_src) x;
    IF ABS(v_total - p_qty) > 0.0005 THEN
        RAISE EXCEPTION 'The chosen stock sources add up to %, but the movement removes %.',
            trim(to_char(v_total, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    FOR v_s IN
        SELECT (x->>'layerId')::int AS lid, SUM((x->>'quantity')::numeric) AS q
        FROM   jsonb_array_elements(v_src) x GROUP BY 1 HAVING SUM((x->>'quantity')::numeric) > 0 ORDER BY 1
    LOOP
        SELECT * INTO v_l FROM genericcostlayers l
        WHERE  l.genericcostlayerid = v_s.lid AND l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Stock source #% does not belong to this item.', v_s.lid USING ERRCODE = 'P0001';
        END IF;
        IF v_s.q > v_l.remainingquantity + 0.0000005 THEN
            RAISE EXCEPTION '% has only % left, not %.',
                public.fngenericcost_label(v_l.sourcetype, v_l.referencetype, v_l.referenceid, NULL),
                trim(to_char(v_l.remainingquantity, 'FM999999990.###')), trim(to_char(v_s.q, 'FM999999990.###'))
                USING ERRCODE = 'P0001';
        END IF;
        v_take := v_s.q;
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost
                       ELSE ROUND(v_take * v_l.unitcost, 2) END;
        v_def  := public.fngenericcost_deferredshare(v_l, v_take);
        UPDATE genericcostlayers l
        SET    remainingquantity     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost         = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END,
               deferredremainingcost = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.deferredremainingcost - v_def END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Draw', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def,
                CASE WHEN v_corr THEN 0 ELSE v_def END, 'SOURCE', true);
    END LOOP;
END $function$;

-- Movement processor (555) + 574: source-specific draw; a reversal must undo
-- the original EXACTLY -- it never falls back to a new layer or a fresh draw.
CREATE OR REPLACE FUNCTION public.spgenericcost_processmovement(p_movementid integer, p_backfill boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    m        genericstockmovements%ROWTYPE;
    v_left   numeric;
    v_action text := 'None';
    v_prodno integer;
BEGIN
    SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = p_movementid;
    IF NOT FOUND THEN RETURN 'Missing'; END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || m.farmid || ':' || m.genericproductid));
    IF EXISTS (SELECT 1 FROM genericcostmovementlog g WHERE g.genericstockmovementid = p_movementid) THEN
        RETURN 'AlreadyProcessed';
    END IF;

    IF COALESCE(m.quantity, 0) > 0 THEN
        v_left := m.quantity;
        IF m.referencetype IS NOT NULL AND m.referenceid IS NOT NULL THEN
            v_left := public.fngenericcost_restore(m, v_left);
            IF v_left < m.quantity THEN v_action := 'Restore'; END IF;
        END IF;
        IF v_left > 0.0000005 THEN
            IF m.reversesmovementid IS NOT NULL AND NOT p_backfill THEN
                RAISE EXCEPTION 'This reversal cannot put the stock back exactly where it came from (% not traceable).',
                    trim(to_char(v_left, 'FM999999990.###')) USING ERRCODE = 'P0001';
            END IF;
            PERFORM public.fngenericcost_addlayer(m, v_left, p_backfill);
            v_action := CASE WHEN v_action = 'Restore' THEN 'Restore+Layer' ELSE 'Layer' END;
        END IF;

    ELSIF m.quantity < 0 THEN
        v_left := -m.quantity;
        IF m.movementtype = 'Reversal' AND m.reason ~ '^Reversal of production #[0-9]+' THEN
            v_prodno := substring(m.reason FROM '#([0-9]+)')::integer;
            v_left   := public.fngenericcost_retire(m, v_left, v_prodno);
            IF v_left < -m.quantity THEN v_action := 'Retire'; END IF;
        ELSIF m.referencetype IS NOT NULL AND m.referenceid IS NOT NULL THEN
            v_left := public.fngenericcost_retire(m, v_left, NULL);
            IF v_left < -m.quantity THEN v_action := 'Retire'; END IF;
        END IF;
        IF v_left > 0.0000005 THEN
            IF m.movementtype = 'PurchaseReversal' AND NOT p_backfill THEN
                RAISE EXCEPTION 'Some of the stock from purchase #% is no longer available (sold, adjusted or used), so it cannot be reversed.',
                    m.referenceid USING ERRCODE = 'P0001';
            END IF;
            IF m.reversesmovementid IS NOT NULL AND NOT p_backfill THEN
                RAISE EXCEPTION 'Part of the stock this movement added has already been used (% units), so it cannot be reversed exactly.',
                    trim(to_char(v_left, 'FM999999990.###')) USING ERRCODE = 'P0001';
            END IF;
            IF m.referencetype = 'Adjustment' AND m.reversesmovementid IS NULL
               AND EXISTS (SELECT 1 FROM genericstockadjustments a
                           WHERE a.genericstockadjustmentid = m.referenceid AND a.farmid = m.farmid AND a.sourcelayers IS NOT NULL) THEN
                PERFORM public.fngenericcost_drawlayers(m, v_left);
            ELSE
                PERFORM public.fngenericcost_draw(m, v_left);
            END IF;
            v_action := CASE WHEN v_action = 'Retire' THEN 'Retire+Draw' ELSE 'Draw' END;
        END IF;
    END IF;

    INSERT INTO genericcostmovementlog (genericstockmovementid, farmid, action, isbackfill)
    VALUES (p_movementid, m.farmid, v_action, p_backfill);
    RETURN v_action;
END $function$;

-- Restore (555) + 574: a restored draw gives back what THAT draw recognised
-- (a correction recognised 0, so restoring it recognises nothing back). For an
-- ordinary draw recognizedcost = deferredcost, so the result is unchanged.
CREATE OR REPLACE FUNCTION public.fngenericcost_restore(p_m genericstockmovements, p_qty numeric)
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

-- ---------------------------------------------------------------------------
-- 3. Stock-loss expense rows. A reversed manual removal keeps its original
--    loss row (dated the loss day) and gets an offsetting negative row
--    'GenericStockLossCostReversal' dated the reversal day: append-only, so a
--    closed month's P&L does not move.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcost_iscostrow(p_sourcetype text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT COALESCE(p_sourcetype, '') IN ('GenericSaleCost', 'GenericDeliveryCost', 'GenericInternalUsageCost',
                                          'GenericStockLossCost', 'GenericStockLossCostReversal', 'GenericStockCost');
$function$;

-- What the reversal movements of adjustment p_adjid gave back to the P&L
-- (only losses that themselves reached the P&L, i.e. from the cutover).
CREATE OR REPLACE FUNCTION public.fngenericcost_adjreversed(p_farmid text, p_adjid integer, OUT amount numeric, OUT reversedon timestamp)
 RETURNS record
 LANGUAGE sql
 STABLE
AS $function$
    SELECT ROUND(COALESCE(SUM(r.recognizedcost), 0), 2), MAX(rm.movementdate)
    FROM   genericcostrestorations r
    JOIN   genericcostallocations a  ON a.genericcostallocationid = r.genericcostallocationid
    JOIN   genericstockmovements om  ON om.genericstockmovementid = a.consumermovementid
    JOIN   genericstockmovements rm  ON rm.genericstockmovementid = r.restoringmovementid
    WHERE  a.farmid = p_farmid AND a.referencetype = 'Adjustment' AND a.referenceid = p_adjid
      AND  rm.reversesmovementid IS NOT NULL
      AND  om.movementdate::date >= public.fngenericcost_cutover(p_farmid);
$function$;

CREATE OR REPLACE FUNCTION public.spgenericcost_syncexpense(p_farmid text, p_sourcetype text, p_sourceid integer, p_by text DEFAULT NULL::text)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_cut    date := public.fngenericcost_cutover(p_farmid);
    v_target numeric;
    v_date   timestamp;
    v_rt     text;
    v_rid    integer;
    v_e      genericexpenses%ROWTYPE;
    v_cat    integer;
    v_label  text;
BEGIN
    IF p_sourcetype IS NULL OR p_sourceid IS NULL THEN RETURN 0; END IF;

    SELECT ROUND(COALESCE(SUM(x.amount), 0), 2), MIN(x.origindate), MIN(x.referencetype), MIN(x.referenceid)
    INTO   v_target, v_date, v_rt, v_rid
    FROM   public.fngenericcost_recognitionevents(p_farmid, p_sourcetype, p_sourceid) x
    WHERE  x.sourcetype = p_sourcetype AND x.sourceid = p_sourceid
      AND  x.origindate::date >= v_cut;

    -- 574: a reversal of a manual removal does not shrink the original loss
    -- row; spgenericcost_syncadjreversalexpense writes the offset instead.
    IF p_sourcetype = 'GenericStockLossCost' THEN
        v_target := v_target + (public.fngenericcost_adjreversed(p_farmid, p_sourceid)).amount;
    END IF;

    SELECT * INTO v_e FROM genericexpenses e
    WHERE  e.farmid = p_farmid AND e.sourcetype = p_sourcetype AND e.sourceid = p_sourceid AND e.isdeleted = FALSE
    FOR UPDATE;

    IF v_e.genericexpenseid IS NOT NULL THEN
        IF v_target = 0 THEN
            -- nothing of this document's stock cost is left on the P&L (all
            -- returned / reversed): the row goes, like the sale itself.
            UPDATE genericexpenses
            SET    isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc'),
                   notes = COALESCE(notes, '') || ' [stock returned -- no cost left]'
            WHERE  genericexpenseid = v_e.genericexpenseid;
        ELSIF v_e.amount IS DISTINCT FROM v_target THEN
            UPDATE genericexpenses
            SET    amount = v_target, amountpaid = v_target, updatedat = (now() at time zone 'utc')
            WHERE  genericexpenseid = v_e.genericexpenseid;
        END IF;
        RETURN v_target;
    END IF;

    IF v_target = 0 THEN RETURN 0; END IF;

    v_cat := CASE p_sourcetype
        WHEN 'GenericInternalUsageCost' THEN public.spgenericexpensecategory_ensureinternaluse(p_farmid)
        WHEN 'GenericStockLossCost' THEN public.spgenericexpensecategory_ensurenamed(p_farmid, 'Stock Losses & Adjustments',
             'Automatic: cost of stock lost, damaged or written off (deferred inventory).')
        WHEN 'GenericStockCost' THEN public.spgenericexpensecategory_ensurenamed(p_farmid, 'Stock Used',
             'Automatic: cost of stock used (deferred inventory).')
        ELSE public.spgenericexpensecategory_ensurenamed(p_farmid, 'Cost of Goods Sold',
             'Automatic: cost of the stock sold or delivered (deferred inventory).') END;
    v_label := public.fngenericcost_label(NULL, v_rt, v_rid, NULL);

    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                 genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                 sourcetype, sourceid, amountpaid, branchid)
    VALUES (p_farmid, v_date, v_cat,
            left(CASE p_sourcetype
                     WHEN 'GenericSaleCost'          THEN 'Cost of goods sold: '
                     WHEN 'GenericDeliveryCost'      THEN 'Cost of goods delivered: '
                     WHEN 'GenericInternalUsageCost' THEN 'Stock used internally: '
                     WHEN 'GenericStockLossCost'     THEN 'Stock lost / adjusted: '
                     ELSE 'Stock used: ' END || COALESCE(v_label, 'stock'), 500),
            v_target, 'NonCash', NULL, 'Approved',
            'Non-cash: cost of deferred stock reaching the P&L. Made automatically; changes with the document.',
            COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
            p_sourcetype, p_sourceid, v_target,
            CASE WHEN p_sourcetype = 'GenericSaleCost'
                 THEN (SELECT s.branchid FROM genericsales s WHERE s.genericsaleid = p_sourceid AND s.farmid = p_farmid) END);
    RETURN v_target;
END $function$;

CREATE OR REPLACE FUNCTION public.spgenericcost_syncadjreversalexpense(p_farmid text, p_adjid integer, p_by text DEFAULT NULL::text)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_r   record;
    v_e   genericexpenses%ROWTYPE;
    v_cat integer;
BEGIN
    SELECT * INTO v_r FROM public.fngenericcost_adjreversed(p_farmid, p_adjid);
    SELECT * INTO v_e FROM genericexpenses e
    WHERE  e.farmid = p_farmid AND e.sourcetype = 'GenericStockLossCostReversal' AND e.sourceid = p_adjid AND e.isdeleted = FALSE
    FOR UPDATE;
    IF v_e.genericexpenseid IS NOT NULL THEN
        IF v_r.amount = 0 THEN
            UPDATE genericexpenses SET isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc')
            WHERE genericexpenseid = v_e.genericexpenseid;
        ELSIF v_e.amount IS DISTINCT FROM -v_r.amount THEN
            UPDATE genericexpenses SET amount = -v_r.amount, amountpaid = -v_r.amount, updatedat = (now() at time zone 'utc')
            WHERE genericexpenseid = v_e.genericexpenseid;
        END IF;
        RETURN v_r.amount;
    END IF;
    IF v_r.amount = 0 THEN RETURN 0; END IF;
    v_cat := public.spgenericexpensecategory_ensurenamed(p_farmid, 'Stock Losses & Adjustments',
             'Automatic: cost of stock lost, damaged or written off (deferred inventory).');
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                 genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                 sourcetype, sourceid, amountpaid)
    VALUES (p_farmid, v_r.reversedon, v_cat,
            'Stock loss reversed: ' || public.fngenericcost_label(NULL, 'Adjustment', p_adjid, NULL),
            -v_r.amount, 'NonCash', NULL, 'Approved',
            'Non-cash: the manual stock movement was reversed and its stock put back into the layers it came from.',
            COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
            'GenericStockLossCostReversal', p_adjid, -v_r.amount);
    RETURN v_r.amount;
END $function$;

CREATE OR REPLACE FUNCTION public.spgenericcost_syncmovementexpenses(p_movementid integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    m   genericstockmovements%ROWTYPE;
    v_d record;
BEGIN
    SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = p_movementid;
    IF NOT FOUND THEN RETURN; END IF;
    FOR v_d IN
        SELECT DISTINCT x.src, x.srcid FROM (
            SELECT public.fngenericcost_expensesource(a.referencetype, a.referenceid) AS src,
                   CASE WHEN public.fngenericcost_expensesource(a.referencetype, a.referenceid) = 'GenericStockCost'
                        THEN COALESCE(o.consumermovementid, a.consumermovementid) ELSE a.referenceid END AS srcid
            FROM   genericcostallocations a
            LEFT   JOIN genericcostallocations o ON o.genericcostallocationid = a.settlesallocationid
            WHERE  a.consumermovementid = p_movementid AND a.kind IN ('Draw', 'Provisional', 'Settle')
            UNION
            SELECT public.fngenericcost_expensesource(a.referencetype, a.referenceid),
                   CASE WHEN public.fngenericcost_expensesource(a.referencetype, a.referenceid) = 'GenericStockCost'
                        THEN COALESCE(o.consumermovementid, a.consumermovementid) ELSE a.referenceid END
            FROM   genericcostrestorations r
            JOIN   genericcostallocations a ON a.genericcostallocationid = r.genericcostallocationid
            LEFT   JOIN genericcostallocations o ON o.genericcostallocationid = a.settlesallocationid
            WHERE  r.restoringmovementid = p_movementid) x
        WHERE x.src IS NOT NULL AND x.srcid IS NOT NULL
    LOOP
        PERFORM public.spgenericcost_syncexpense(m.farmid, v_d.src, v_d.srcid, COALESCE(m.approvedby, m.createdby));
    END LOOP;
    -- 574: the offset row of a reversed manual removal.
    IF m.reversesmovementid IS NOT NULL AND m.referencetype = 'Adjustment' THEN
        PERFORM public.spgenericcost_syncadjreversalexpense(m.farmid, m.referenceid, COALESCE(m.approvedby, m.createdby));
    END IF;
END $function$;

-- P&L and Financial Activity put the offset row on the same line as the loss.
DO $$
DECLARE
    v_name text;
    v_def  text;
    v_new  text;
BEGIN
    FOREACH v_name IN ARRAY ARRAY['fngenericpnl_lines', 'fngenericfa_events'] LOOP
        SELECT pg_get_functiondef(p.oid) INTO v_def FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname = v_name;
        IF v_def IS NULL THEN RAISE EXCEPTION '574: % not found', v_name; END IF;
        CONTINUE WHEN position('GenericStockLossCostReversal' IN v_def) > 0;   -- already patched
        v_new := regexp_replace(v_def,
                    'WHEN ''GenericStockLossCost''(\s+)THEN ''Stock losses & adjustments''',
                    'WHEN ''GenericStockLossCost''\1THEN ''Stock losses & adjustments'' WHEN ''GenericStockLossCostReversal'' THEN ''Stock losses & adjustments''');
        IF v_new = v_def THEN RAISE EXCEPTION '574: Stock losses mapping not found in %', v_name; END IF;
        EXECUTE v_new;
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Reasons
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericstockadj_reasonlabel(p_code text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT CASE p_code
        WHEN 'OpeningInventory' THEN 'Opening inventory'
        WHEN 'Damaged'          THEN 'Damaged inventory'
        WHEN 'Missing'          THEN 'Missing inventory'
        WHEN 'Theft'            THEN 'Theft'
        WHEN 'Expired'          THEN 'Expired inventory'
        WHEN 'CountShortage'    THEN 'Physical stock count shortage'
        WHEN 'CountSurplus'     THEN 'Physical stock count surplus'
        WHEN 'Found'            THEN 'Found inventory'
        WHEN 'IncorrectOpening' THEN 'Incorrect opening inventory'
        WHEN 'RecordingError'   THEN 'Inventory recording error'
        WHEN 'OtherCorrection'  THEN 'Other authorised correction'
        WHEN 'OtherAddition'    THEN 'Other authorised addition'
        ELSE p_code END;
$function$;

-- direction: -1 removal reasons, +1 addition reasons, 0 unknown.
CREATE OR REPLACE FUNCTION public.fngenericstockadj_reasondirection(p_code text)
 RETURNS integer
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT CASE
        WHEN p_code IN ('Damaged', 'Missing', 'Theft', 'Expired', 'CountShortage', 'IncorrectOpening', 'RecordingError', 'OtherCorrection') THEN -1
        WHEN p_code IN ('Found', 'CountSurplus', 'OtherAddition', 'OpeningInventory') THEN 1
        ELSE 0 END;
$function$;

CREATE OR REPLACE FUNCTION public.fngenericstockadj_reference(p_adjid integer)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT 'ADJ-' || lpad(p_adjid::text, 5, '0');
$function$;

-- ---------------------------------------------------------------------------
-- 5. The financial effect of one movement, read from what the engine stored.
--    Used by the preview, the posting result, the details view and reversal.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericstockmove_effects(p_farmid text, p_movementid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    m        record;
    v_rows   jsonb;
    v_tot    jsonb;
    v_before numeric;
BEGIN
    SELECT sm.*, p.productname, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   m
    FROM   genericstockmovements sm JOIN genericproducts p ON p.genericproductid = sm.genericproductid
    WHERE  sm.genericstockmovementid = p_movementid AND sm.farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT COALESCE(SUM(x.quantity), 0) INTO v_before FROM genericstockmovements x
    WHERE  x.farmid = p_farmid AND x.genericproductid = m.genericproductid
      AND  (x.movementdate, x.genericstockmovementid) < (m.movementdate, m.genericstockmovementid);

    WITH e AS (
        SELECT 1 AS ord, 'NewLayer'::text AS effect, l.genericcostlayerid AS layerid,
               public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) AS source,
               l.originalquantity AS qty, l.unitcost, l.totalcost AS cost, l.deferredtotalcost AS deferred,
               0::numeric AS recognized, COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy) AS policy,
               l.costsource, l.recognitionstatus, l.needsvaluation, l.acquisitiondate
        FROM   genericcostlayers l WHERE l.farmid = p_farmid AND l.sourcemovementid = p_movementid
        UNION ALL
        SELECT 2, a.kind, a.genericcostlayerid,
               CASE WHEN a.genericcostlayerid IS NULL THEN 'No stock layer (provisional cost)'
                    ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
               a.quantity, a.unitcost, a.cost, a.deferredcost, a.recognizedcost,
               COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy), l.costsource, l.recognitionstatus,
               COALESCE(l.needsvaluation, false), l.acquisitiondate
        FROM   genericcostallocations a LEFT JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
        WHERE  a.farmid = p_farmid AND a.consumermovementid = p_movementid
        UNION ALL
        SELECT 3, 'Restore', r.genericcostlayerid,
               CASE WHEN r.genericcostlayerid IS NULL THEN 'Provisional shortfall reduced'
                    ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
               r.quantity, CASE WHEN r.quantity > 0 THEN ROUND(r.cost / r.quantity, 4) END, r.cost, r.deferredcost,
               -r.recognizedcost, COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy), l.costsource, l.recognitionstatus,
               COALESCE(l.needsvaluation, false), l.acquisitiondate
        FROM   genericcostrestorations r LEFT JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
        WHERE  r.farmid = p_farmid AND r.restoringmovementid = p_movementid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'effect', e.effect, 'layerId', e.layerid, 'source', e.source, 'quantity', e.qty, 'unitCost', e.unitcost,
               'cost', e.cost, 'deferredCost', e.deferred, 'recognizedCost', e.recognized,
               'previouslyRecognized', CASE WHEN e.effect = 'NewLayer' THEN 0 ELSE GREATEST(e.cost - e.deferred, 0) END,
               'policy', e.policy, 'costSource', e.costsource, 'recognitionStatus', e.recognitionstatus,
               'needsValuation', e.needsvaluation, 'acquired', e.acquisitiondate)
               ORDER BY e.ord, e.acquisitiondate, e.layerid), '[]'::jsonb),
           jsonb_build_object(
               'acquisitionValue', COALESCE(SUM(e.cost) FILTER (WHERE e.effect <> 'Settle'), 0),
               'newlyRecognized',  COALESCE(SUM(e.recognized), 0),
               'previouslyRecognized', COALESCE(SUM(GREATEST(e.cost - e.deferred, 0)) FILTER (WHERE e.effect IN ('Draw', 'Retire', 'Restore')), 0),
               'deferredChange',   COALESCE(SUM(CASE WHEN e.effect IN ('NewLayer', 'Restore') THEN e.deferred
                                                     WHEN e.effect IN ('Draw', 'Retire') THEN -e.deferred ELSE 0 END), 0),
               'removedWithoutExpense', COALESCE(SUM(e.deferred - e.recognized) FILTER (WHERE e.effect = 'Draw'), 0),
               'unknownCost',  COALESCE(bool_or(e.needsvaluation OR e.costsource = 'Unknown'), false),
               'estimatedCost', COALESCE(bool_or(e.costsource IN ('Estimated', 'ProductDefault')), false),
               'provisional',  COALESCE(bool_or(e.effect = 'Provisional'), false))
    INTO   v_rows, v_tot
    FROM   e;

    RETURN jsonb_build_object(
        'movementId', m.genericstockmovementid, 'productId', m.genericproductid, 'productName', m.productname,
        'unit', m.unit, 'movementType', m.movementtype, 'quantity', m.quantity, 'movementDate', m.movementdate,
        'referenceType', m.referencetype, 'referenceId', m.referenceid, 'reversesMovementId', m.reversesmovementid,
        'balanceBefore', v_before, 'balanceAfter', v_before + m.quantity,
        'layers', v_rows,
        'plImpact', -(v_tot->>'newlyRecognized')::numeric,
        'cashImpact', 0, 'revenueImpact', 0,
        'fingerprint', md5(concat_ws('|', m.genericproductid, m.quantity, v_before,
                       (SELECT string_agg(concat_ws(':', x->>'effect', CASE WHEN x->>'effect' = 'NewLayer' THEN 'new' ELSE x->>'layerId' END,
                                                    x->>'quantity', x->>'cost', x->>'recognizedCost'), ',')
                        FROM jsonb_array_elements(v_rows) x))))
        || v_tot;
END $function$;

-- ---------------------------------------------------------------------------
-- 6. Post one adjustment row (Draft or Submitted) as a stock movement.
--    Called by the post (no approval) and by approve (approval on).
-- ---------------------------------------------------------------------------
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

    v_type := CASE WHEN a.operation = 'Opening' THEN 'OpeningStock'
                   WHEN v_signed > 0 THEN 'AdjustmentIn' ELSE 'AdjustmentOut' END;

    -- movement first, product stock after (the batch trigger reads stock-before).
    INSERT INTO genericstockmovements (farmid, genericproductid, inventorylocationid, movementdate, movementtype,
                                       quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, notes,
                                       createdby, approvedby, approvedat)
    VALUES (p_farmid, a.genericproductid, a.inventorylocationid, a.adjustmentdate, v_type,
            v_signed, CASE WHEN v_signed > 0 THEN COALESCE(a.unitcost, 0) END,
            CASE WHEN v_signed > 0 THEN ROUND(COALESCE(a.unitcost, 0) * v_signed, 2) END,
            'Adjustment', a.genericstockadjustmentid, a.reason, a.notes,
            COALESCE(a.requestedby, p_by), p_by, (now() at time zone 'utc'))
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

-- ---------------------------------------------------------------------------
-- 7. Record Manual Movement. p_preview runs the real posting and rolls it
--    back (SQLSTATE GPRVW), so the preview and the post never disagree.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericstockmove_post(p_farmid text, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_prod     integer := NULLIF(p_input->>'productId', '')::integer;
    v_op       text    := NULLIF(btrim(p_input->>'operation'), '');
    v_qty      numeric := NULLIF(p_input->>'quantity', '')::numeric;
    v_counted  numeric := NULLIF(p_input->>'countedQuantity', '')::numeric;
    v_expected numeric := NULLIF(p_input->>'expectedStock', '')::numeric;
    v_code     text    := NULLIF(btrim(p_input->>'reasonCode'), '');
    v_why      text    := NULLIF(btrim(p_input->>'reason'), '');
    v_notes    text    := NULLIF(btrim(p_input->>'notes'), '');
    v_dateraw  text    := NULLIF(btrim(p_input->>'date'), '');
    v_uc       numeric := NULLIF(p_input->>'unitCost', '')::numeric;
    v_csrc     text    := NULLIF(btrim(p_input->>'costSource'), '');
    v_recog    text    := NULLIF(btrim(p_input->>'recognitionStatus'), '');
    v_key      text    := NULLIF(btrim(p_input->>'requestKey'), '');
    v_fp       text    := NULLIF(btrim(p_input->>'expectedFingerprint'), '');
    v_sources  jsonb;
    v_date     timestamp;
    pr         record;
    v_dir      integer;
    v_corr     boolean := false;
    v_first    timestamp;
    v_approval boolean;
    v_adj      integer;
    v_mid      integer;
    v_res      jsonb;
    v_ex       genericstockadjustments%ROWTYPE;
    v_s        record;
    v_reason   text;
BEGIN
    -- the same request twice (double click, retried call): the same answer.
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT * INTO v_ex FROM genericstockadjustments WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN
            RETURN COALESCE(public.fngenericstockmove_effects(p_farmid, v_ex.movementid), '{}'::jsonb)
                   || jsonb_build_object('adjustmentId', v_ex.genericstockadjustmentid,
                                         'reference', public.fngenericstockadj_reference(v_ex.genericstockadjustmentid),
                                         'pending', v_ex.status = 'Submitted', 'duplicate', true, 'preview', false);
        END IF;
    END IF;

    IF v_prod IS NULL THEN RAISE EXCEPTION 'Choose an item.' USING ERRCODE = 'P0001'; END IF;
    SELECT p.genericproductid, p.productname, COALESCE(p.currentstock, 0) AS stock, p.trackinventory, p.costprice,
           COALESCE(p.isdeleted, false) AS isdeleted, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   pr
    FROM   genericproducts p WHERE p.genericproductid = v_prod AND p.farmid = p_farmid
    FOR UPDATE;
    IF NOT FOUND OR pr.isdeleted THEN RAISE EXCEPTION 'Item not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF pr.trackinventory = FALSE THEN RAISE EXCEPTION '% does not track stock.', pr.productname USING ERRCODE = 'P0001'; END IF;

    IF v_op IS NULL OR v_op NOT IN ('Add', 'Remove', 'Count', 'Opening') THEN
        RAISE EXCEPTION 'Choose Add inventory, Remove inventory, Set physical stock or Opening inventory.' USING ERRCODE = 'P0001';
    END IF;

    IF v_dateraw IS NOT NULL AND v_dateraw::date > (now() at time zone 'utc')::date + 1 THEN
        RAISE EXCEPTION 'A stock movement cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    -- business date: today = now (keeps the entry time); an earlier day = that day.
    v_date := CASE WHEN v_dateraw IS NULL OR v_dateraw::date >= (now() at time zone 'utc')::date
                   THEN (now() at time zone 'utc') ELSE v_dateraw::date::timestamp END;

    IF v_op = 'Count' THEN
        IF v_counted IS NULL OR v_counted < 0 THEN
            RAISE EXCEPTION 'Enter the quantity you counted (0 or more).' USING ERRCODE = 'P0001';
        END IF;
        IF v_expected IS NOT NULL AND ABS(v_expected - pr.stock) > 0.0005 THEN
            RAISE EXCEPTION 'StockChanged: The recorded stock of % changed from % to % while you were counting. Check the count against the new figure.',
                pr.productname, trim(to_char(v_expected, 'FM999999990.###')), trim(to_char(pr.stock, 'FM999999990.###'))
                USING ERRCODE = 'P0001';
        END IF;
        v_qty := v_counted - pr.stock;
        IF ABS(v_qty) < 0.0005 THEN
            RAISE EXCEPTION 'NoDifference: The count matches the recorded stock (%). No movement is needed.',
                trim(to_char(pr.stock, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_dir  := sign(v_qty)::integer;
        v_qty  := ABS(v_qty);
        v_code := COALESCE(v_code, CASE WHEN v_dir < 0 THEN 'CountShortage' ELSE 'CountSurplus' END);
    ELSE
        IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity greater than zero.' USING ERRCODE = 'P0001'; END IF;
        v_dir := CASE WHEN v_op = 'Remove' THEN -1 ELSE 1 END;
        IF v_op = 'Opening' THEN v_code := 'OpeningInventory'; END IF;
    END IF;

    IF v_code IS NULL THEN RAISE EXCEPTION 'Choose a reason for this movement.' USING ERRCODE = 'P0001'; END IF;
    IF public.fngenericstockadj_reasondirection(v_code) <> v_dir
       OR (v_code = 'OpeningInventory' AND v_op <> 'Opening') THEN
        RAISE EXCEPTION '"%" is not a reason for % stock.', public.fngenericstockadj_reasonlabel(v_code),
            CASE WHEN v_dir < 0 THEN 'removing' ELSE 'adding' END USING ERRCODE = 'P0001';
    END IF;
    IF v_code IN ('OtherCorrection', 'OtherAddition') AND (v_why IS NULL OR length(v_why) < 5) THEN
        RAISE EXCEPTION 'Explain this movement: "%" needs a written explanation.', public.fngenericstockadj_reasonlabel(v_code)
            USING ERRCODE = 'P0001';
    END IF;

    IF v_dir < 0 THEN
        IF v_qty > pr.stock + 0.0005 THEN
            RAISE EXCEPTION 'Only % % of % in stock; cannot remove %.', trim(to_char(pr.stock, 'FM999999990.###')), pr.unit,
                pr.productname, trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_corr := v_code IN ('IncorrectOpening', 'RecordingError');
        IF jsonb_typeof(p_input->'sourceLayers') = 'array' AND jsonb_array_length(p_input->'sourceLayers') > 0 THEN
            SELECT jsonb_agg(jsonb_build_object('layerId', (x->>'layerId')::int, 'quantity', (x->>'quantity')::numeric))
            INTO   v_sources
            FROM   jsonb_array_elements(p_input->'sourceLayers') x
            WHERE  COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) > 0;
        END IF;
        IF v_sources IS NOT NULL AND NOT v_corr THEN
            RAISE EXCEPTION 'Choosing the stock source is only for corrections (Incorrect opening inventory, Recording error). Other removals follow the costing method.'
                USING ERRCODE = 'P0001';
        END IF;
        IF v_corr AND v_sources IS NULL THEN
            RAISE EXCEPTION 'A correction must say which entry was wrong: choose the opening or manual stock it corrects.'
                USING ERRCODE = 'P0001';
        END IF;
        IF v_corr THEN
            FOR v_s IN
                SELECT (x->>'layerId')::int AS lid, (x->>'quantity')::numeric AS q, l.sourcetype, l.remainingquantity,
                       public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) AS label
                FROM   jsonb_array_elements(v_sources) x
                LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = (x->>'layerId')::int
                                               AND l.farmid = p_farmid AND l.genericproductid = v_prod
            LOOP
                IF v_s.sourcetype IS NULL THEN
                    RAISE EXCEPTION 'Stock source #% does not belong to this item.', v_s.lid USING ERRCODE = 'P0001';
                END IF;
                IF v_s.sourcetype NOT IN ('OpeningStock', 'AdjustmentIn')
                   OR (v_code = 'IncorrectOpening' AND v_s.sourcetype <> 'OpeningStock') THEN
                    RAISE EXCEPTION '% cannot be corrected here: %. A purchase is corrected by reversing the purchase, a sale by reversing the sale.',
                        v_s.label, CASE WHEN v_code = 'IncorrectOpening' THEN 'only opening inventory can be an incorrect opening'
                                        ELSE 'only opening or manually added stock can be a recording error' END
                        USING ERRCODE = 'P0001';
                END IF;
                IF v_s.q > v_s.remainingquantity + 0.0005 THEN
                    RAISE EXCEPTION '% has only % left. If the rest was already sold or used, that later activity must be corrected first.',
                        v_s.label, trim(to_char(v_s.remainingquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';
                END IF;
            END LOOP;
        END IF;
        v_uc := NULL; v_csrc := NULL; v_recog := NULL;
    ELSE
        -- valuation of the new stock: actual > estimate > product default > unknown.
        IF v_csrc IN ('Zero', 'Unknown') THEN
            v_uc := 0;
        ELSIF v_uc IS NOT NULL AND v_uc < 0 THEN
            RAISE EXCEPTION 'A unit cost cannot be negative.' USING ERRCODE = 'P0001';
        ELSIF v_uc IS NOT NULL AND v_uc > 0 THEN
            v_csrc := CASE WHEN v_csrc IN ('Actual', 'Estimated') THEN v_csrc ELSE 'Actual' END;
        ELSIF COALESCE(pr.costprice, 0) > 0 THEN
            v_uc := pr.costprice; v_csrc := 'ProductDefault';
        ELSE
            v_uc := 0; v_csrc := 'Unknown';
        END IF;
        IF v_op = 'Opening' THEN
            v_recog := COALESCE(v_recog, 'NotRecognized');
            IF v_recog NOT IN ('NotRecognized', 'AlreadyRecognized', 'Unknown') THEN
                RAISE EXCEPTION 'Choose whether this opening stock''s cost was already expensed.' USING ERRCODE = 'P0001';
            END IF;
            SELECT MIN(m.movementdate) INTO v_first FROM genericstockmovements m
            WHERE  m.farmid = p_farmid AND m.genericproductid = v_prod
              AND  m.movementtype <> 'OpeningStock' AND m.quantity <> 0;
            IF v_first IS NOT NULL AND v_date::date > v_first::date THEN
                RAISE EXCEPTION 'Opening inventory must be dated on or before %''s first activity (%). Stock found later is "Add inventory".',
                    pr.productname, to_char(v_first, 'DD Mon YYYY') USING ERRCODE = 'P0001';
            END IF;
        ELSE
            v_recog := 'NotRecognized';
        END IF;
    END IF;

    v_reason   := left(public.fngenericstockadj_reasonlabel(v_code) || COALESCE(': ' || v_why, ''), 400);
    v_approval := NOT p_preview AND COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s WHERE s.farmid = p_farmid), false);

    BEGIN
        INSERT INTO genericstockadjustments (farmid, genericproductid, adjustmentdate, adjustmenttype, quantity, reason, status,
                                             requestedby, notes, operation, reasoncode, countedquantity, systemquantity,
                                             unitcost, costsource, recognitionstatus, sourcelayers, iscorrection, requestkey)
        VALUES (p_farmid, v_prod, v_date, CASE WHEN v_dir > 0 THEN 'Increase' ELSE 'Decrease' END, v_qty, v_reason, 'Draft',
                p_by, v_notes, v_op, v_code, v_counted, pr.stock, v_uc, v_csrc, v_recog, v_sources, v_corr,
                CASE WHEN p_preview THEN NULL ELSE v_key END)
        RETURNING genericstockadjustmentid INTO v_adj;

        IF v_approval THEN
            UPDATE genericstockadjustments SET status = 'Submitted' WHERE genericstockadjustmentid = v_adj;
            v_res := jsonb_build_object('pending', true, 'adjustmentId', v_adj, 'reference', public.fngenericstockadj_reference(v_adj),
                                        'productId', v_prod, 'productName', pr.productname, 'unit', pr.unit,
                                        'quantity', v_dir * v_qty, 'currentStock', pr.stock);
        ELSE
            v_mid := public.fngenericstockadj_apply(p_farmid, v_adj, p_by);
            v_res := public.fngenericstockmove_effects(p_farmid, v_mid)
                     || jsonb_build_object('pending', false, 'adjustmentId', v_adj, 'reference', public.fngenericstockadj_reference(v_adj),
                                           'currentStock', pr.stock, 'resultingStock', pr.stock + v_dir * v_qty,
                                           'reasonCode', v_code, 'reasonLabel', public.fngenericstockadj_reasonlabel(v_code),
                                           'isCorrection', v_corr, 'costSource', v_csrc, 'recognitionStatus', v_recog,
                                           'unitCostUsed', v_uc);
        END IF;
        IF p_preview THEN
            RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW';
        END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'adjustmentId', NULL, 'reference', NULL, 'movementId', NULL,
                                           'approvalRequired', COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s
                                                                         WHERE s.farmid = p_farmid), false));
    END;

    IF v_fp IS NOT NULL AND NOT v_approval AND v_fp IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The stock or its costs changed since the preview. Review the new impact and post again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $function$;

-- Approval: rows from before 574 keep their old behaviour; 574 rows re-run
-- the same posting (quantities, sources and costs re-validated now).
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
        createdby, approvedby, approvedat
    )
    VALUES (
        p_farmid, v_productid, v_locationid, v_date, v_movementtype,
        v_signedqty, v_costprice, v_costprice * ABS(v_signedqty), 'Adjustment',
        p_genericstockadjustmentid, v_reason,
        p_approvedby, p_approvedby, (now() at time zone 'utc')
    )
    RETURNING genericstockmovementid INTO v_mid;

    UPDATE genericproducts p
    SET    currentstock = p.currentstock + v_signedqty,
           updatedat = (now() at time zone 'utc')
    WHERE  p.genericproductid = v_productid AND p.farmid = p_farmid;

    UPDATE genericstockadjustments SET movementid = v_mid WHERE genericstockadjustmentid = p_genericstockadjustmentid;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 8. What a consuming allocation was, in plain categories. A sale is "Sold";
--    nothing else is.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcost_consumptioncategory(p_movementtype text, p_referencetype text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
    SELECT CASE
        WHEN p_movementtype = 'PurchaseReversal'                 THEN 'PurchaseReversal'
        WHEN p_referencetype IN ('Sale', 'GenericDelivery')      THEN 'Sold'
        WHEN p_referencetype = 'Adjustment'                      THEN 'Adjustment'
        WHEN p_referencetype = 'GenericInternalUsage'            THEN 'InternalUse'
        WHEN p_movementtype IN ('Reversal', 'Production', 'ProductionOut') THEN 'Production'
        WHEN p_referencetype = 'BaleOpening'                     THEN 'Converted'
        ELSE 'Other' END;
$function$;

-- Every still-open use of one layer (net of returns / reversals), per document.
CREATE OR REPLACE FUNCTION public.fngenericcost_layeruses(p_layerid integer)
 RETURNS TABLE(category text, label text, movementid integer, movementdate timestamp without time zone,
               referencetype text, referenceid integer, grossquantity numeric, restoredquantity numeric, quantity numeric)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT public.fngenericcost_consumptioncategory(om.movementtype, o.referencetype),
           public.fngenericcost_label(om.movementtype, o.referencetype, o.referenceid, om.reason),
           om.genericstockmovementid, om.movementdate, o.referencetype, o.referenceid,
           SUM(a.quantity), SUM(COALESCE(r.qty, 0)), SUM(a.quantity - COALESCE(r.qty, 0))
    FROM   genericcostallocations a
    -- a Settle row consumed this layer for an earlier provisional draw: the
    -- document is the provisional one.
    JOIN   genericcostallocations o ON o.genericcostallocationid = CASE WHEN a.kind = 'Settle' THEN a.settlesallocationid
                                                                        ELSE a.genericcostallocationid END
    JOIN   genericstockmovements om ON om.genericstockmovementid = o.consumermovementid
    LEFT   JOIN LATERAL (SELECT SUM(x.quantity) AS qty FROM genericcostrestorations x
                         WHERE x.genericcostlayerid = a.genericcostlayerid
                           AND x.genericcostallocationid = o.genericcostallocationid) r ON TRUE
    WHERE  a.genericcostlayerid = p_layerid AND a.kind IN ('Draw', 'Retire', 'Settle')
    GROUP  BY 1, 2, 3, 4, 5, 6
    HAVING SUM(a.quantity) > 0.0000005;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Purchase inventory usage: what happened to the stock a purchase brought.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpurchase_usage(p_farmid text, p_purchaseid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH lay AS (
        SELECT l.* FROM genericcostlayers l
        WHERE  l.farmid = p_farmid AND l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid
          AND  l.sourcetype = 'PurchaseIn'
    ), uses AS (
        SELECT l.genericproductid, u.* FROM lay l CROSS JOIN LATERAL public.fngenericcost_layeruses(l.genericcostlayerid) u
    ), prod AS (
        SELECT l.genericproductid, p.productname, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit,
               SUM(l.originalquantity) AS purchased, SUM(l.remainingquantity) AS remaining
        FROM   lay l JOIN genericproducts p ON p.genericproductid = l.genericproductid
        GROUP  BY 1, 2, 3
    ), agg AS (
        SELECT pr.*,
               COALESCE((SELECT SUM(u.grossquantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'Sold'), 0) AS soldgross,
               COALESCE((SELECT SUM(u.restoredquantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'Sold'), 0) AS returned,
               COALESCE((SELECT SUM(u.quantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'Sold'), 0) AS sold,
               COALESCE((SELECT SUM(u.quantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'Adjustment'), 0) AS adjusted,
               COALESCE((SELECT SUM(u.quantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'InternalUse'), 0) AS internaluse,
               COALESCE((SELECT SUM(u.quantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'Production'), 0) AS production,
               COALESCE((SELECT SUM(u.quantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category = 'PurchaseReversal'), 0) AS reversed,
               COALESCE((SELECT SUM(u.quantity) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.category IN ('Converted', 'Other')), 0) AS other,
               (SELECT COUNT(DISTINCT u.category) FROM uses u WHERE u.genericproductid = pr.genericproductid AND u.quantity > 0.0005
                  AND u.category <> 'PurchaseReversal') AS kinds
        FROM   prod pr
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'productId', a.genericproductid, 'productName', a.productname, 'unit', a.unit,
               'purchased', a.purchased, 'remaining', a.remaining,
               'soldGross', a.soldgross, 'returnedByCustomers', a.returned, 'sold', a.sold,
               'adjusted', a.adjusted, 'internalUse', a.internaluse, 'production', a.production,
               'reversed', a.reversed, 'other', a.other,
               'consumedOtherThanSale', a.adjusted + a.internaluse + a.production + a.other,
               'status', CASE
                   WHEN a.reversed > 0.0005 THEN 'Reversed'
                   WHEN a.remaining >= a.purchased - 0.0005 THEN 'FullyAvailable'
                   WHEN a.kinds > 1 THEN 'ConsumedThroughMultipleActivities'
                   WHEN a.sold > 0.0005 AND a.remaining <= 0.0005 THEN 'FullySold'
                   WHEN a.sold > 0.0005 THEN 'PartiallySold'
                   WHEN a.adjusted > 0.0005 AND a.remaining <= 0.0005 THEN 'DepletedThroughAdjustment'
                   WHEN a.internaluse > 0.0005 AND a.remaining <= 0.0005 THEN 'ConsumedThroughInternalUse'
                   WHEN a.remaining <= 0.0005 THEN 'FullyConsumed'
                   ELSE 'PartiallyConsumed' END,
               'uses', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                            'category', u.category, 'label', u.label, 'movementId', u.movementid, 'date', u.movementdate,
                            'referenceType', u.referencetype, 'referenceId', u.referenceid,
                            'adjustmentReference', CASE WHEN u.referencetype = 'Adjustment' THEN public.fngenericstockadj_reference(u.referenceid) END,
                            'quantity', u.quantity, 'grossQuantity', u.grossquantity, 'restoredQuantity', u.restoredquantity)
                            ORDER BY u.movementdate, u.movementid)
                         FROM uses u WHERE u.genericproductid = a.genericproductid), '[]'::jsonb))
               ORDER BY a.productname), '[]'::jsonb)
    FROM agg a;
$function$;

-- Plain sentence for the reversal blocker: never "sold" unless it was sold.
CREATE OR REPLACE FUNCTION public.fngenericpurchase_usagemessage(p_usage jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
    WITH x AS (
        SELECT p_usage->>'productName' AS name, p_usage->>'unit' AS unit,
               (p_usage->>'sold')::numeric AS sold, (p_usage->>'adjusted')::numeric AS adj,
               (p_usage->>'internalUse')::numeric AS iu, (p_usage->>'production')::numeric AS prod,
               (p_usage->>'other')::numeric AS oth, (p_usage->>'purchased')::numeric AS purchased,
               (SELECT string_agg(DISTINCT COALESCE(u->>'adjustmentReference', u->>'label'), ', ')
                FROM jsonb_array_elements(p_usage->'uses') u
                WHERE (u->>'quantity')::numeric > 0.0005 AND u->>'category' <> 'PurchaseReversal') AS docs
    ), parts AS (
        SELECT x.*, array_remove(ARRAY[
                   CASE WHEN x.sold > 0.0005 THEN trim(to_char(x.sold, 'FM999999990.###')) || ' sold' END,
                   CASE WHEN x.adj  > 0.0005 THEN trim(to_char(x.adj,  'FM999999990.###')) || ' removed by manual stock adjustment' END,
                   CASE WHEN x.iu   > 0.0005 THEN trim(to_char(x.iu,   'FM999999990.###')) || ' used internally' END,
                   CASE WHEN x.prod > 0.0005 THEN trim(to_char(x.prod, 'FM999999990.###')) || ' used in production' END,
                   CASE WHEN x.oth  > 0.0005 THEN trim(to_char(x.oth,  'FM999999990.###')) || ' used otherwise' END], NULL) AS bits
        FROM x
    )
    SELECT CASE
        WHEN sold <= 0.0005 THEN
            format('%s: this purchase has not been sold. However, %s of its stock (%s %s) %s (%s). Review or reverse %s before reversing this purchase.',
                   name, CASE WHEN adj + iu + prod + oth >= purchased - 0.0005 THEN 'all' ELSE 'part' END,
                   trim(to_char(adj + iu + prod + oth, 'FM999999990.###')),
                   CASE WHEN adj + iu + prod + oth = 1 AND unit = 'units' THEN 'unit' ELSE unit END,
                   CASE WHEN cardinality(bits) = 1 THEN regexp_replace(bits[1], '^[0-9.]+ ', 'was ')
                        ELSE 'was consumed: ' || array_to_string(bits, ', ') END,
                   docs, CASE WHEN adj > 0.0005 AND iu + prod + oth <= 0.0005 THEN 'the adjustment on Stock Movements'
                              ELSE 'those records' END)
        ELSE
            format('%s: stock from this purchase is no longer all available -- %s (%s). Reverse those first, or keep the purchase.',
                   name, array_to_string(bits, ', '), docs)
        END
    FROM parts;
$function$;

-- Purchase reversal state (565 live body) + 574: usage-based blocker.
CREATE OR REPLACE FUNCTION public.fngenericpurchase_reversalstate(p_farmid text, p_purchaseid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    pu          record;
    v_supplier  text;
    v_acctname  text;
    v_blockers  jsonb := '[]'::jsonb;
    v_lines     jsonb := '[]'::jsonb;
    v_pays      jsonb := '[]'::jsonb;
    v_alloc     numeric(14,2);
    v_fromcred  numeric(14,2);
    v_upfront   numeric(14,2);
    v_stock     numeric := 0;
    v_r         record;
    v_ok        boolean;
    v_why       text;
    v_allowed   jsonb;
    v_names     text;
    v_count     integer;
    v_fp        text;
    v_usage     jsonb;   -- 574
    v_use       jsonb;
BEGIN
    SELECT p.* INTO pu FROM genericpurchases p
    WHERE  p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid AND NOT COALESCE(p.isdeleted, false);
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false, 'purchaseId', p_purchaseid, 'blockers',
            jsonb_build_array(jsonb_build_object('code', 'NotFound', 'message', 'Purchase not found for this company.')),
            'payments', '[]'::jsonb, 'lines', '[]'::jsonb, 'fingerprint', '');
    END IF;

    v_usage := public.fngenericpurchase_usage(p_farmid, p_purchaseid);   -- 574

    IF pu.genericsupplierid IS NOT NULL THEN
        SELECT s.suppliername INTO v_supplier FROM genericsuppliers s
        WHERE  s.genericsupplierid = pu.genericsupplierid AND s.farmid = p_farmid;
    END IF;
    IF pu.genericcashaccountid IS NOT NULL THEN
        SELECT a.accountname INTO v_acctname FROM genericcashaccounts a
        WHERE  a.genericcashaccountid = pu.genericcashaccountid AND a.farmid = p_farmid;
    END IF;

    -- ---- blockers: the purchase itself
    IF pu.purchasereversalid IS NOT NULL THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'AlreadyReversed', 'message', 'This purchase has already been reversed.');
    ELSIF pu.status = 'Draft' THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'Draft', 'message', 'This purchase is still a draft: nothing was posted. Cancel the draft instead.');
    ELSIF pu.status <> 'Approved' THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'NotApproved', 'message', format('Only an approved purchase can be reversed (this one is %s).', pu.status));
    END IF;
    -- 565: its cost recognition was adjusted; that adjustment goes first.
    IF EXISTS (SELECT 1 FROM genericcostrecognitionadjustments ad
               WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid AND ad.status = 'Posted') THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'RecognitionAdjusted', 'message',
            'This purchase''s cost recognition was adjusted (' ||
            (SELECT string_agg(ad.reference, ', ' ORDER BY ad.genericcostrecognitionadjustmentid) FROM genericcostrecognitionadjustments ad
             WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid AND ad.status = 'Posted') ||
            '). Reverse the adjustment first (Recognition adjustment history).');
    END IF;

    -- ---- stock: what the purchase put in, per product, and whether any is used
    FOR v_r IN
        WITH mine AS (
            SELECT m.genericproductid, SUM(m.quantity) AS qty
            FROM   genericstockmovements m
            WHERE  m.farmid = p_farmid AND m.referencetype = 'Purchase' AND m.referenceid = p_purchaseid
              AND  m.movementtype IN ('PurchaseIn', 'PurchaseReversal')
            GROUP  BY m.genericproductid
            HAVING SUM(m.quantity) > 0
        ), lot AS (
            SELECT l.genericproductid, MIN(l.lotstart) AS lotstart
            FROM   fngenericdeferred_lots(p_farmid) l
            WHERE  l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid
            GROUP  BY l.genericproductid
        ), drawn AS (
            SELECT d.genericproductid, SUM(d.quantity) AS qty
            FROM   fngenericdeferred_draws(p_farmid) d
            WHERE  d.genericproductid IN (SELECT genericproductid FROM mine)
            GROUP  BY d.genericproductid
        )
        SELECT mine.genericproductid, mine.qty, p.productname, p.currentstock,
               COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit,
               lot.lotstart, COALESCE(drawn.qty, 0) AS drawn
        FROM   mine
        JOIN   genericproducts p ON p.genericproductid = mine.genericproductid AND p.farmid = p_farmid
        LEFT   JOIN lot   ON lot.genericproductid   = mine.genericproductid
        LEFT   JOIN drawn ON drawn.genericproductid = mine.genericproductid
        ORDER  BY p.productname
    LOOP
        v_lines := v_lines || jsonb_build_object(
            'productId', v_r.genericproductid, 'name', v_r.productname, 'quantity', v_r.qty,
            'unit', v_r.unit, 'inStock', COALESCE(v_r.currentstock, 0));
        v_stock := v_stock + v_r.qty;
        -- 574: the purchase's own cost layer says what happened to ITS stock,
        -- per consuming document. Depleted is not sold: a manual adjustment,
        -- internal use or production is named as such.
        SELECT u INTO v_use FROM jsonb_array_elements(v_usage) u WHERE (u->>'productId')::int = v_r.genericproductid;
        IF v_use IS NOT NULL THEN
            IF pu.purchasereversalid IS NULL AND (v_use->>'remaining')::numeric < (v_use->>'purchased')::numeric - 0.0005 THEN
                v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid,
                    'message', public.fngenericpurchase_usagemessage(v_use), 'usage', v_use);
            END IF;
        -- no stored layer (should not happen after 555's backfill): the old checks.
        ELSIF COALESCE(v_r.currentstock, 0) < v_r.qty - 0.0005
           OR COALESCE(public.fngenericcost_sourceused(p_farmid, 'Purchase', p_purchaseid, v_r.genericproductid),
                       v_r.lotstart IS NOT NULL AND v_r.drawn > v_r.lotstart + 0.0005) THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid, 'message',
                format('%s: some of the stock from this purchase is no longer available (sold, adjusted or used).',
                       v_r.productname));
        END IF;
    END LOOP;

    -- ---- old Draft/Approve supplier payments linked to the purchase (no allocation rows)
    SELECT string_agg('#' || sp.genericsupplierpaymentid, ', ' ORDER BY sp.genericsupplierpaymentid) INTO v_names
    FROM   genericsupplierpayments sp
    WHERE  sp.farmid = p_farmid AND sp.linkedpurchaseid = p_purchaseid
      AND  sp.status = 'Approved' AND sp.sourcetype IS NULL
      AND  NOT public.fngenericpurchase_ismirrorpayment(sp.linkedpurchaseid, sp.linkedexpenseid);   -- 519: approve's own copy
    IF v_names IS NOT NULL THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'LegacyPayment', 'message',
            format('Supplier payment %s was made against this purchase the old way. Reverse it on Supplier Payments first.', v_names));
    END IF;

    -- ---- money: Supplier Payments applied here (not credit), one line per payment
    FOR v_r IN
        SELECT sp.genericsupplierpaymentid AS id, sp.amount, sp.paymentdate, sp.paymentmethod, sp.genericcashaccountid,
               a.accountname, COALESCE(NULLIF(btrim(sp.referenceno), ''), 'Supplier payment #' || sp.genericsupplierpaymentid) AS num,
               SUM(sa.amountapplied) AS applied,
               (SELECT COALESCE(SUM(o.amountapplied), 0) FROM supplierpaymentallocation o
                WHERE  o.farmid = p_farmid AND o.module = 'generic' AND o.paymentid = sp.genericsupplierpaymentid
                  AND  o.status = 'Posted' AND NOT (o.documenttype = 'Purchase' AND o.documentid = p_purchaseid AND NOT o.fromcredit)) AS elsewhere,
               EXISTS (SELECT 1 FROM genericsupplierrefundlines rl JOIN genericsupplierrefunds rf ON rf.refundid = rl.refundid
                       WHERE rl.farmid = p_farmid AND rl.genericsupplierpaymentid = sp.genericsupplierpaymentid AND rf.status = 'Posted') AS refunded
        FROM   supplierpaymentallocation sa
        JOIN   genericsupplierpayments sp ON sp.genericsupplierpaymentid = sa.paymentid AND sp.farmid = p_farmid
        LEFT   JOIN genericcashaccounts a ON a.genericcashaccountid = sp.genericcashaccountid
        WHERE  sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'Purchase'
          AND  sa.documentid = p_purchaseid AND sa.status = 'Posted' AND NOT sa.fromcredit
        GROUP  BY sp.genericsupplierpaymentid, sp.amount, sp.paymentdate, sp.paymentmethod, sp.genericcashaccountid, a.accountname, sp.referenceno
        ORDER  BY sp.genericsupplierpaymentid
    LOOP
        v_why := CASE
            WHEN v_r.elsewhere > 0 OR v_r.applied < v_r.amount - 0.005 THEN
                'This payment also paid other bills or left credit, so its share here becomes supplier credit. To get money back, reverse the payment itself on Supplier Payments.'
            WHEN v_r.refunded THEN
                'Part of this payment was already refunded, so its share here can only become supplier credit.'
            WHEN v_r.genericcashaccountid IS NULL THEN
                'This payment did not go through a cash account, so there is nothing to put back; it becomes supplier credit.'
            END;
        v_pays := v_pays || jsonb_build_object(
            'key', 'sp:' || v_r.id, 'source', 'SupplierPayment', 'paymentId', v_r.id, 'paymentNumbers', v_r.num,
            'allocated', v_r.applied, 'paymentDate', v_r.paymentdate, 'paymentMethod', v_r.paymentmethod,
            'cashAccountId', v_r.genericcashaccountid, 'cashAccountName', v_r.accountname,
            'allowed', CASE WHEN v_why IS NULL THEN '["KeepAsCredit","Refund"]'::jsonb ELSE '["KeepAsCredit"]'::jsonb END,
            'default', 'KeepAsCredit',
            'keepUnavailableReason', NULL, 'refundUnavailableReason', v_why, 'noCashNote', NULL);
    END LOOP;

    -- ---- money: paid when the purchase was entered (approval took it out of the account)
    SELECT COALESCE(SUM(sa.amountapplied) FILTER (WHERE NOT sa.fromcredit), 0),
           COALESCE(SUM(sa.amountapplied) FILTER (WHERE sa.fromcredit), 0)
    INTO   v_alloc, v_fromcred
    FROM   supplierpaymentallocation sa
    WHERE  sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'Purchase'
      AND  sa.documentid = p_purchaseid AND sa.status = 'Posted';
    v_upfront := GREATEST(ROUND(COALESCE(pu.amountpaid, 0) - v_alloc - v_fromcred, 2), 0);

    IF v_upfront > 0.004 AND pu.status = 'Approved' THEN
        v_allowed := CASE
            WHEN pu.genericsupplierid IS NULL THEN '["Refund"]'::jsonb
            WHEN pu.genericcashaccountid IS NULL THEN '["KeepAsCredit"]'::jsonb
            ELSE '["KeepAsCredit","Refund"]'::jsonb END;
        v_pays := jsonb_build_array(jsonb_build_object(
            'key', 'entry', 'source', 'PaidAtEntry', 'paymentId', NULL, 'paymentNumbers', 'Paid when the purchase was entered',
            'allocated', v_upfront, 'paymentDate', pu.purchasedate, 'paymentMethod', pu.paymentmethod,
            'cashAccountId', pu.genericcashaccountid, 'cashAccountName', v_acctname,
            'allowed', v_allowed,
            'default', CASE WHEN pu.genericsupplierid IS NULL THEN 'Refund' ELSE 'KeepAsCredit' END,
            'keepUnavailableReason', CASE WHEN pu.genericsupplierid IS NULL THEN 'This purchase has no supplier to hold the money as credit.' END,
            'refundUnavailableReason', CASE WHEN pu.genericcashaccountid IS NULL THEN 'This money did not go through a cash account.' END,
            'noCashNote', NULL)) || v_pays;
        IF pu.genericsupplierid IS NULL AND pu.genericcashaccountid IS NULL THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'NoCashAccount', 'message',
                'Money was paid on this purchase but it has neither a supplier to hold it as credit nor a cash account to refund it to.');
        END IF;
    END IF;

    SELECT count(*) INTO v_count FROM jsonb_array_elements(v_lines);
    v_fp := md5(concat_ws('|', pu.status, pu.amountpaid, pu.balance, pu.totalamount, pu.updatedat, pu.purchasereversalid,
                (SELECT string_agg(sa.allocationid || ':' || sa.status || ':' || sa.amountapplied, ',' ORDER BY sa.allocationid)
                 FROM supplierpaymentallocation sa WHERE sa.farmid = p_farmid AND sa.module = 'generic'
                   AND sa.documenttype = 'Purchase' AND sa.documentid = p_purchaseid),
                (SELECT string_agg((x->>'productId') || ':' || (x->>'inStock'), ',') FROM jsonb_array_elements(v_lines) x)));

    RETURN jsonb_build_object(
        'found', true, 'purchaseId', p_purchaseid, 'purchaseDate', pu.purchasedate,
        'itemName', CASE WHEN v_count = 0 THEN 'No stocked items'
                         WHEN v_count = 1 THEN v_lines->0->>'name'
                         ELSE v_count || ' items' END,
        'unit', CASE WHEN v_count = 1 THEN v_lines->0->>'unit' END,
        'quantity', v_stock, 'stockToRemove', v_stock, 'lines', v_lines,
        'supplierId', pu.genericsupplierid, 'supplierName', COALESCE(v_supplier, 'No supplier'),
        'total', COALESCE(pu.totalamount, 0), 'paid', COALESCE(pu.amountpaid, 0),
        'creditApplied', v_fromcred,
        'outstanding', GREATEST(COALESCE(pu.totalamount, 0) - COALESCE(pu.amountpaid, 0), 0),
        'deferred', false, 'costOnPl', false,
        'payments', v_pays,
        'supplierCreditNow', COALESCE((SELECT SUM(fngenericsupplierpayment_unapplied(p_farmid, sp.genericsupplierpaymentid))
                                       FROM genericsupplierpayments sp
                                       WHERE sp.farmid = p_farmid AND sp.genericsupplierid = pu.genericsupplierid), 0),
        'usage', v_usage,
        'blockers', v_blockers, 'fingerprint', v_fp);
END $function$;

-- ---------------------------------------------------------------------------
-- 10. Reverse Movement: eligibility, dependencies and the exact undo.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericstockmove_reversalstate(p_farmid text, p_movementid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    m        record;
    a        genericstockadjustments%ROWTYPE;
    l        genericcostlayers%ROWTYPE;
    v_block  jsonb := '[]'::jsonb;
    v_deps   jsonb := '[]'::jsonb;
    v_used   numeric;
    v_n      integer;
    v_refs   text;
    v_stock  numeric;
BEGIN
    SELECT sm.*, p.productname, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit, COALESCE(p.currentstock, 0) AS stock
    INTO   m
    FROM   genericstockmovements sm JOIN genericproducts p ON p.genericproductid = sm.genericproductid
    WHERE  sm.genericstockmovementid = p_movementid AND sm.farmid = p_farmid;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false, 'eligible', false,
            'blockers', jsonb_build_array(jsonb_build_object('code', 'NotFound', 'message', 'Stock movement not found for this company.')));
    END IF;
    v_stock := m.stock;

    IF m.referencetype = 'Adjustment' THEN
        SELECT * INTO a FROM genericstockadjustments x WHERE x.genericstockadjustmentid = m.referenceid AND x.farmid = p_farmid;
    END IF;

    IF m.reversesmovementid IS NOT NULL THEN
        v_block := v_block || jsonb_build_object('code', 'IsReversal', 'message',
            'This movement is itself a reversal. It cannot be reversed again; record a new movement if needed.');
    ELSIF a.genericstockadjustmentid IS NULL THEN
        v_block := v_block || jsonb_build_object('code', 'NotManual', 'message',
            CASE WHEN m.movementtype = 'OpeningStock'
                 THEN 'This opening stock was entered when the item was created. To correct it, use Remove inventory > Incorrect opening inventory and choose this opening stock.'
                 ELSE 'Only manual movements are reversed here. This one belongs to ' ||
                      COALESCE(public.fngenericcost_label(m.movementtype, m.referencetype, m.referenceid, m.reason), 'another record') ||
                      ': reverse that record instead.' END);
    ELSIF EXISTS (SELECT 1 FROM genericstockmovements r WHERE r.reversesmovementid = m.genericstockmovementid) THEN
        v_block := v_block || jsonb_build_object('code', 'AlreadyReversed', 'message', 'This movement has already been reversed.');
    ELSIF EXISTS (SELECT 1 FROM genericproductbatchwriteoffs w WHERE w.genericstockadjustmentid = a.genericstockadjustmentid AND w.farmid = p_farmid) THEN
        v_block := v_block || jsonb_build_object('code', 'BatchWriteOff', 'message',
            'This removal was a batch write-off. It is managed from the item''s batches, not reversed here.');
    ELSIF m.quantity > 0 THEN
        SELECT * INTO l FROM genericcostlayers x WHERE x.sourcemovementid = m.genericstockmovementid;
        IF l.genericcostlayerid IS NULL THEN
            v_block := v_block || jsonb_build_object('code', 'NoSource', 'message',
                'This older movement has no recorded stock layer, so it cannot be removed exactly. Record a Remove inventory movement instead.');
        ELSE
            v_used := l.originalquantity - l.remainingquantity;
            SELECT COALESCE(jsonb_agg(jsonb_build_object('category', u.category, 'label', u.label, 'movementId', u.movementid,
                                                         'date', u.movementdate, 'referenceType', u.referencetype, 'referenceId', u.referenceid,
                                                         'quantity', u.quantity) ORDER BY u.movementdate), '[]'::jsonb)
            INTO   v_deps
            FROM   public.fngenericcost_layeruses(l.genericcostlayerid) u WHERE u.quantity > 0.0000005;
            IF v_used > 0.0005 THEN
                v_block := v_block || jsonb_build_object('code', 'Consumed', 'message',
                    format('This inventory movement cannot currently be fully reversed because %s of its %s %s have been consumed by later transactions (%s). Reverse or correct those first.',
                           trim(to_char(v_used, 'FM999999990.###')), trim(to_char(l.originalquantity, 'FM999999990.###')), m.unit,
                           (SELECT string_agg(DISTINCT d->>'label', ', ') FROM jsonb_array_elements(v_deps) d)));
            END IF;
            IF l.remainingquantity > v_stock + 0.0005 THEN
                v_block := v_block || jsonb_build_object('code', 'StockShort', 'message',
                    format('Only %s %s in stock now; reversing would take %s.', trim(to_char(v_stock, 'FM999999990.###')), m.unit,
                           trim(to_char(l.remainingquantity, 'FM999999990.###'))));
            END IF;
        END IF;
    ELSIF m.quantity < 0 THEN
        SELECT COUNT(*) INTO v_n FROM genericcostallocations x WHERE x.consumermovementid = m.genericstockmovementid;
        IF v_n = 0 THEN
            v_block := v_block || jsonb_build_object('code', 'NoSource', 'message',
                'This older movement has no record of which stock it took, so it cannot be put back exactly. Record an Add inventory movement with the right cost instead.');
        ELSIF EXISTS (SELECT 1 FROM genericcostallocations x
                      WHERE x.consumermovementid = m.genericstockmovementid AND x.kind IN ('Draw', 'Provisional')
                        AND public.fngenericcost_allocopen(x.genericcostallocationid) < x.quantity - 0.0000005) THEN
            v_block := v_block || jsonb_build_object('code', 'PartlyRestored', 'message',
                'Part of this removal was already put back by another movement. It cannot be reversed again.');
        END IF;
        -- 565: a cost recognition adjustment changed one of the drawn layers
        -- after this movement; restoring would bring back an outdated status.
        SELECT string_agg(DISTINCT ad.reference, ', ') INTO v_refs
        FROM   genericcostallocations x
        JOIN   genericcostrecognitionadjustmentlines al ON al.genericcostlayerid = x.genericcostlayerid
        JOIN   genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
        WHERE  x.consumermovementid = m.genericstockmovementid AND ad.status = 'Posted' AND ad.createdat > m.createdat;
        IF v_refs IS NOT NULL THEN
            v_block := v_block || jsonb_build_object('code', 'RecognitionChanged', 'message',
                format('The cost recognition of the stock this movement removed was changed later (%s). Reverse that recognition adjustment first, then this movement.', v_refs));
        END IF;
    ELSE
        v_block := v_block || jsonb_build_object('code', 'Zero', 'message', 'This movement moved no stock.');
    END IF;

    RETURN jsonb_build_object(
        'found', true, 'eligible', jsonb_array_length(v_block) = 0,
        'movementId', m.genericstockmovementid, 'adjustmentId', a.genericstockadjustmentid,
        'reference', CASE WHEN a.genericstockadjustmentid IS NOT NULL THEN public.fngenericstockadj_reference(a.genericstockadjustmentid) END,
        'productId', m.genericproductid, 'productName', m.productname, 'unit', m.unit,
        'movementType', m.movementtype, 'operation', a.operation, 'reasonCode', a.reasoncode,
        'reasonLabel', public.fngenericstockadj_reasonlabel(a.reasoncode), 'reason', m.reason,
        'quantity', m.quantity, 'movementDate', m.movementdate,
        'currentStock', v_stock, 'quantityChange', -m.quantity, 'resultingStock', v_stock - m.quantity,
        'blockers', v_block, 'dependencies', v_deps);
END $function$;

CREATE OR REPLACE FUNCTION public.spgenericstockmove_reverse(p_farmid text, p_movementid integer, p_reason text, p_by text,
                                                            p_preview boolean DEFAULT false, p_expectedfingerprint text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    m      genericstockmovements%ROWTYPE;
    v_st   jsonb;
    v_mid  integer;
    v_res  jsonb;
    v_orig jsonb;
BEGIN
    SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = p_movementid AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stock movement not found for this company.' USING ERRCODE = 'P0001'; END IF;
    -- one reversal at a time per item; the unique index is the last word.
    PERFORM 1 FROM genericproducts WHERE genericproductid = m.genericproductid AND farmid = p_farmid FOR UPDATE;

    v_st := public.fngenericstockmove_reversalstate(p_farmid, p_movementid);
    IF NOT (v_st->>'eligible')::boolean THEN
        RAISE EXCEPTION '%', v_st->'blockers'->0->>'message' USING ERRCODE = 'P0001';
    END IF;
    IF NOT p_preview AND (p_reason IS NULL OR length(btrim(p_reason)) < 3) THEN
        RAISE EXCEPTION 'Give a reason for the reversal.' USING ERRCODE = 'P0001';
    END IF;
    v_orig := public.fngenericstockmove_effects(p_farmid, p_movementid);

    BEGIN
        -- same reference as the original: the engine restores the exact layers it
        -- drew (removal) or retires the exact layer it created (addition).
        INSERT INTO genericstockmovements (farmid, genericproductid, inventorylocationid, movementdate, movementtype,
                                           quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, notes,
                                           createdby, approvedby, approvedat, reversesmovementid)
        VALUES (p_farmid, m.genericproductid, m.inventorylocationid, (now() at time zone 'utc'),
                CASE WHEN m.quantity < 0 THEN 'AdjustmentIn' ELSE 'AdjustmentOut' END,
                -m.quantity, m.unitcost, m.totalcostvalue, m.referencetype, m.referenceid,
                left('Reversal of ' || public.fngenericstockadj_reference(m.referenceid) || ': ' || COALESCE(btrim(p_reason), 'preview'), 400),
                NULL, p_by, p_by, (now() at time zone 'utc'), m.genericstockmovementid)
        RETURNING genericstockmovementid INTO v_mid;

        UPDATE genericproducts SET currentstock = COALESCE(currentstock, 0) - m.quantity, updatedat = (now() at time zone 'utc')
        WHERE  genericproductid = m.genericproductid AND farmid = p_farmid;

        UPDATE genericstockadjustments
        SET    reversalmovementid = v_mid, reversedat = (now() at time zone 'utc'), reversedby = p_by,
               reversalreason = btrim(p_reason), updatedat = (now() at time zone 'utc')
        WHERE  genericstockadjustmentid = m.referenceid AND farmid = p_farmid;

        v_res := public.fngenericstockmove_effects(p_farmid, v_mid)
                 || jsonb_build_object('state', v_st, 'original', v_orig,
                                       'currentStock', (v_st->>'currentStock')::numeric,
                                       'resultingStock', (v_st->>'resultingStock')::numeric);
        IF p_preview THEN RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW'; END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'movementId', NULL);
    END;

    IF p_expectedfingerprint IS NOT NULL AND p_expectedfingerprint IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The stock or its costs changed since the preview. Review the new impact and reverse again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $function$;

-- ---------------------------------------------------------------------------
-- 11. Stock Movements page data.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericstockmove_list(p_farmid text, p_fromdate timestamp DEFAULT NULL, p_todate timestamp DEFAULT NULL)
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
        'adjustmentId', a.genericstockadjustmentid,
        'reference', CASE WHEN a.genericstockadjustmentid IS NOT NULL THEN public.fngenericstockadj_reference(a.genericstockadjustmentid) END,
        'operation', a.operation, 'reasonCode', a.reasoncode,
        'reasonLabel', CASE WHEN a.reasoncode IS NOT NULL THEN public.fngenericstockadj_reasonlabel(a.reasoncode) END,
        'isCorrection', COALESCE(a.iscorrection, false),
        'reversesMovementId', f.reversesmovementid,
        'reversedByMovementId', rv.genericstockmovementid,
        'reversalReason', a.reversalreason,
        'status', CASE WHEN f.reversesmovementid IS NOT NULL THEN 'Reversal'
                       WHEN rv.genericstockmovementid IS NOT NULL THEN 'Reversed'
                       WHEN a.genericstockadjustmentid IS NOT NULL THEN 'Active' END,
        'acquisitionValue', COALESCE(al.cost, ly.totalcost, rs.cost),
        'recognizedExpense', COALESCE(al.rec, 0) - COALESCE(rs.rec, 0),
        'costSource', COALESCE(ly.costsource, al.costsource),
        'needsValuation', COALESCE(ly.needsvaluation, al.unknown, false),
        'recognitionStatus', ly.recognitionstatus)
        ORDER BY f.movementdate DESC, f.genericstockmovementid DESC), '[]'::jsonb)
    FROM   f
    JOIN   genericproducts p ON p.genericproductid = f.genericproductid
    LEFT   JOIN genericstockadjustments a ON f.referencetype = 'Adjustment' AND a.genericstockadjustmentid = f.referenceid AND a.farmid = p_farmid
    LEFT   JOIN genericstockmovements rv ON rv.reversesmovementid = f.genericstockmovementid
    LEFT   JOIN genericcostlayers ly ON ly.sourcemovementid = f.genericstockmovementid
    LEFT   JOIN LATERAL (SELECT SUM(x.cost) AS cost, SUM(x.recognizedcost) AS rec,
                                MIN(xl.costsource) AS costsource, bool_or(xl.needsvaluation) AS unknown
                         FROM genericcostallocations x LEFT JOIN genericcostlayers xl ON xl.genericcostlayerid = x.genericcostlayerid
                         WHERE x.consumermovementid = f.genericstockmovementid AND x.kind IN ('Draw', 'Provisional', 'Retire')) al ON TRUE
    LEFT   JOIN LATERAL (SELECT SUM(r.cost) AS cost, SUM(r.recognizedcost) AS rec
                         FROM genericcostrestorations r WHERE r.restoringmovementid = f.genericstockmovementid) rs ON TRUE;
$function$;

-- Open stock layers of one item, for source-specific corrections.
CREATE OR REPLACE FUNCTION public.spgenericstockmove_sources(p_farmid text, p_productid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'layerId', l.genericcostlayerid,
        'source', public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, sm.reason),
        'sourceType', l.sourcetype, 'referenceType', l.referencetype, 'referenceId', l.referenceid,
        'acquired', l.acquisitiondate, 'original', l.originalquantity, 'remaining', l.remainingquantity,
        'unitCost', l.unitcost, 'remainingCost', l.remainingcost, 'deferredRemaining', l.deferredremainingcost,
        'costSource', l.costsource, 'needsValuation', l.needsvaluation,
        'policy', COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy), 'recognitionStatus', l.recognitionstatus,
        'correctableAsOpening', l.sourcetype = 'OpeningStock',
        'correctableAsRecordingError', l.sourcetype IN ('OpeningStock', 'AdjustmentIn'))
        ORDER BY l.acquisitiondate, l.genericcostlayerid), '[]'::jsonb)
    FROM   genericcostlayers l
    LEFT   JOIN genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
    WHERE  l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0.0000005;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericstockmove_detail(p_farmid text, p_movementid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT public.fngenericstockmove_effects(p_farmid, p_movementid)
           || jsonb_build_object('reversal', public.fngenericstockmove_reversalstate(p_farmid, p_movementid));
$function$;

-- Company setting: require approval for manual inventory adjustments.
CREATE OR REPLACE FUNCTION public.spgenericstockmove_settings_get(p_farmid text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT jsonb_build_object('requireApproval', COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s
                                                           WHERE s.farmid = p_farmid), false));
$function$;

CREATE OR REPLACE FUNCTION public.spgenericstockmove_settings_save(p_farmid text, p_requireapproval boolean, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
BEGIN
    INSERT INTO genericcostingsettings (farmid, costingmethod, updatedby, updatedat, requireadjustmentapproval)
    VALUES (p_farmid, 'FIFO', p_by, (now() at time zone 'utc'), COALESCE(p_requireapproval, false))
    ON CONFLICT (farmid) DO UPDATE
       SET requireadjustmentapproval = COALESCE(p_requireapproval, false), updatedby = p_by, updatedat = (now() at time zone 'utc');
    RETURN public.spgenericstockmove_settings_get(p_farmid);
END $function$;
