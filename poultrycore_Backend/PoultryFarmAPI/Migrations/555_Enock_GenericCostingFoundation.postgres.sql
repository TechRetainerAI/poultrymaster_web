-- =============================================================================
-- 555_Enock_GenericCostingFoundation.postgres.sql
--
-- Generic Advanced Inventory Costing -- PHASE 1: the costing foundation.
-- (Spec "VisibilityCore -- Generic Advanced Inventory Costing & Expense
-- Recognition Engine", 2026-12-04.) Poultry (sppoultryrawmaterialitem_
-- consumebatches, poultryrawmaterialusagebatch) is the REFERENCE only: nothing
-- here reads, calls or changes a Poultry object.
--
-- WHAT THIS DOES
--   * Stored cost layers (genericcostlayers): one per stock-in, with its
--     acquisition unit cost. Recognition columns exist for Phase 2 but every
--     layer is EXPENSE_AT_PURCHASE with nothing deferred -- Phase 1 changes no
--     P&L, Cash Flow, Financial Activity or supplier figure.
--   * Stored allocations (genericcostallocations): every stock-out records
--     which layers it drew, how much and at what cost, and the costing method
--     used. Never recomputed from today's settings.
--   * Costing method: company default (genericcostingsettings) or a product
--     override (genericproducts.costingmethod): FIFO | LIFO | HIFO.
--   * ONE engine, driven by an AFTER INSERT trigger on genericstockmovements,
--     so every writer (sale, internal use, adjustment, delivery, production,
--     purchase, clothing bale, reversals) is costed without rewriting them:
--       stock in  + same source drew earlier  -> RESTORE those exact draws
--       stock in  otherwise                    -> NEW LAYER
--       stock out + same source added earlier  -> RETIRE that source's layer
--                   (purchase reversal, bale reversal, production reversal)
--       stock out otherwise                    -> DRAW by the product's method
--   * Stock out beyond the layers (Generic lets a delivery load go negative):
--     a PROVISIONAL allocation at the product's cost price, flagged, SETTLED
--     against the next layer that arrives (so layers always match stock).
--   * Backfill: every existing movement is replayed in posting order through
--     the same engine (all companies start on FIFO = today's on-the-fly FIFO).
--     Re-runnable: a movement is processed once (genericcostmovementlog).
--   * Purchase reversal is blocked from the STORED layer (a LIFO/HIFO draw can
--     use a purchase the old recomputed FIFO thinks is untouched).
--
-- Deviations from the Poultry reference (Poultry defects NOT copied):
--   * HIFO compares cost per BASE unit (Poultry compares per purchase unit).
--   * Draws lock the product (advisory lock) and the layers (FOR UPDATE).
--   * A layer that is emptied releases exactly its remaining value (no drift).
--   * Stock that leaves by any route is drawn, so nothing is stranded.
--
-- Idempotent. Needs 500 (purchase reversal) for the guard patch.
-- =============================================================================

BEGIN;

-- ----------------------------------------------------------------- tables ---

CREATE TABLE IF NOT EXISTS public.genericcostingsettings (
    farmid        text PRIMARY KEY,
    costingmethod text NOT NULL DEFAULT 'FIFO'
                  CHECK (costingmethod IN ('FIFO', 'LIFO', 'HIFO')),
    updatedby     text,
    updatedat     timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
COMMENT ON TABLE public.genericcostingsettings IS
    '555: company default inventory costing method (Generic). No row = FIFO.';

ALTER TABLE public.genericproducts ADD COLUMN IF NOT EXISTS costingmethod text;
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericproducts_costingmethod') THEN
        ALTER TABLE public.genericproducts ADD CONSTRAINT ck_genericproducts_costingmethod
            CHECK (costingmethod IS NULL OR costingmethod IN ('FIFO', 'LIFO', 'HIFO'));
    END IF;
END $$;
COMMENT ON COLUMN public.genericproducts.costingmethod IS
    '555: product override of the company costing method; NULL = company default.';

CREATE TABLE IF NOT EXISTS public.genericcostingpolicylog (
    genericcostingpolicylogid serial PRIMARY KEY,
    farmid           text NOT NULL,
    genericproductid integer,
    scope            text NOT NULL CHECK (scope IN ('Company', 'Product')),
    oldmethod        text,
    newmethod        text,
    effectiveat      timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    changedby        text,
    reason           text
);
CREATE INDEX IF NOT EXISTS ix_genericcostingpolicylog_farm ON public.genericcostingpolicylog (farmid, effectiveat);

CREATE TABLE IF NOT EXISTS public.genericcostlayers (
    genericcostlayerid    serial PRIMARY KEY,
    farmid                text    NOT NULL,
    genericproductid      integer NOT NULL,
    sourcemovementid      integer NOT NULL UNIQUE,      -- the stock-in movement (no FK: movements are never deleted)
    sourcetype            text    NOT NULL,             -- its movementtype
    referencetype         text,
    referenceid           integer,
    purchaseid            integer,
    supplierid            integer,
    acquisitiondate       timestamp NOT NULL,
    originalquantity      numeric(18,6) NOT NULL CHECK (originalquantity > 0),
    remainingquantity     numeric(18,6) NOT NULL,
    unitcost              numeric(18,6) NOT NULL CHECK (unitcost >= 0),   -- per BASE unit
    totalcost             numeric(14,2) NOT NULL,
    remainingcost         numeric(14,2) NOT NULL,
    costbasis             text NOT NULL CHECK (costbasis IN ('Movement', 'ProductCostPrice', 'Zero')),
    recognitionpolicy     text NOT NULL DEFAULT 'EXPENSE_AT_PURCHASE'
                          CHECK (recognitionpolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED')),
    deferredtotalcost     numeric(14,2) NOT NULL DEFAULT 0,
    deferredremainingcost numeric(14,2) NOT NULL DEFAULT 0,
    isbackfilled          boolean NOT NULL DEFAULT false,
    createdat             timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    CONSTRAINT ck_genericcostlayers_remaining
        CHECK (remainingquantity >= 0 AND remainingquantity <= originalquantity + 0.000001)
);
CREATE INDEX IF NOT EXISTS ix_genericcostlayers_open
    ON public.genericcostlayers (farmid, genericproductid) WHERE remainingquantity > 0;
CREATE INDEX IF NOT EXISTS ix_genericcostlayers_ref
    ON public.genericcostlayers (farmid, referencetype, referenceid);
COMMENT ON TABLE public.genericcostlayers IS
    '555: Generic inventory cost layers -- one per stock-in movement, quantity in base units.';

CREATE TABLE IF NOT EXISTS public.genericcostallocations (
    genericcostallocationid serial PRIMARY KEY,
    farmid               text    NOT NULL,
    genericproductid     integer NOT NULL,
    consumermovementid   integer NOT NULL,              -- the stock-out (or the new layer's movement for Settle)
    movementtype         text,
    referencetype        text,
    referenceid          integer,
    kind                 text NOT NULL CHECK (kind IN ('Draw', 'Retire', 'Provisional', 'Settle')),
    genericcostlayerid   integer REFERENCES public.genericcostlayers (genericcostlayerid),
    settlesallocationid  integer REFERENCES public.genericcostallocations (genericcostallocationid),
    quantity             numeric(18,6) NOT NULL CHECK (quantity > 0),
    unitcost             numeric(18,6) NOT NULL,
    cost                 numeric(14,2) NOT NULL,
    deferredcost         numeric(14,2) NOT NULL DEFAULT 0,
    costingmethod        text,
    createdat            timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    CONSTRAINT ck_genericcostallocations_layer
        CHECK ((kind = 'Provisional') = (genericcostlayerid IS NULL))
);
CREATE INDEX IF NOT EXISTS ix_genericcostallocations_consumer ON public.genericcostallocations (consumermovementid);
CREATE INDEX IF NOT EXISTS ix_genericcostallocations_ref
    ON public.genericcostallocations (farmid, genericproductid, referencetype, referenceid);
CREATE INDEX IF NOT EXISTS ix_genericcostallocations_layer ON public.genericcostallocations (genericcostlayerid);
COMMENT ON TABLE public.genericcostallocations IS
    '555: which cost layers each stock-out used. Append-only; restorations are separate rows.';

CREATE TABLE IF NOT EXISTS public.genericcostrestorations (
    genericcostrestorationid serial PRIMARY KEY,
    farmid                   text    NOT NULL,
    genericcostallocationid  integer NOT NULL REFERENCES public.genericcostallocations (genericcostallocationid),
    restoringmovementid      integer NOT NULL,
    genericcostlayerid       integer REFERENCES public.genericcostlayers (genericcostlayerid),  -- NULL = an unsettled provisional shrank
    quantity                 numeric(18,6) NOT NULL CHECK (quantity > 0),
    cost                     numeric(14,2) NOT NULL,
    createdat                timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcostrestorations_alloc ON public.genericcostrestorations (genericcostallocationid);

CREATE TABLE IF NOT EXISTS public.genericcostmovementlog (
    genericstockmovementid integer PRIMARY KEY,
    farmid                 text NOT NULL,
    action                 text NOT NULL,
    isbackfill             boolean NOT NULL DEFAULT false,
    processedat            timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
COMMENT ON TABLE public.genericcostmovementlog IS
    '555: each stock movement the costing engine has processed (makes it idempotent).';

-- ---------------------------------------------------------------- helpers ---

CREATE OR REPLACE FUNCTION public.fngenericcost_method(p_farmid text, p_productid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT p.costingmethod FROM genericproducts p
         WHERE p.genericproductid = p_productid AND p.farmid = p_farmid),
        (SELECT s.costingmethod FROM genericcostingsettings s WHERE s.farmid = p_farmid),
        'FIFO');
$$;

-- What an allocation still has out (not yet put back by a restoration).
CREATE OR REPLACE FUNCTION public.fngenericcost_allocopen(p_allocationid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT a.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                  WHERE r.genericcostallocationid = a.genericcostallocationid), 0)
    FROM genericcostallocations a WHERE a.genericcostallocationid = p_allocationid;
$$;

-- A provisional allocation's quantity not yet covered by a real layer and not
-- yet returned: the stock deficit it stands for.
CREATE OR REPLACE FUNCTION public.fngenericcost_provisionalopen(p_allocationid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT a.quantity
         - COALESCE((SELECT SUM(s.quantity) FROM genericcostallocations s
                     WHERE s.settlesallocationid = a.genericcostallocationid AND s.kind = 'Settle'), 0)
         - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                     WHERE r.genericcostallocationid = a.genericcostallocationid AND r.genericcostlayerid IS NULL), 0)
    FROM genericcostallocations a WHERE a.genericcostallocationid = p_allocationid AND a.kind = 'Provisional';
$$;

-- Layer unit cost for a stock-in movement, per base unit, and how it was found.
CREATE OR REPLACE FUNCTION public.fngenericcost_incost(p_m public.genericstockmovements, OUT unitcost numeric, OUT costbasis text)
LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_costprice numeric;
BEGIN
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
END $$;

-- Settle outstanding provisional draws of a product against a new layer.
CREATE OR REPLACE FUNCTION public.fngenericcost_settle(p_m public.genericstockmovements, p_layerid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_layer genericcostlayers%ROWTYPE;
    v_p     record;
    v_take  numeric;
    v_cost  numeric;
BEGIN
    SELECT * INTO v_layer FROM genericcostlayers WHERE genericcostlayerid = p_layerid FOR UPDATE;
    FOR v_p IN
        SELECT a.genericcostallocationid, a.referencetype, a.referenceid,
               public.fngenericcost_provisionalopen(a.genericcostallocationid) AS open
        FROM   genericcostallocations a
        WHERE  a.farmid = p_m.farmid AND a.genericproductid = p_m.genericproductid AND a.kind = 'Provisional'
        ORDER  BY a.genericcostallocationid
    LOOP
        EXIT WHEN v_layer.remainingquantity <= 0.0000005;
        CONTINUE WHEN v_p.open <= 0.0000005;
        v_take := LEAST(v_p.open, v_layer.remainingquantity);
        v_cost := CASE WHEN v_take >= v_layer.remainingquantity - 0.0000005 THEN v_layer.remainingcost
                       ELSE ROUND(v_take * v_layer.unitcost, 2) END;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, settlesallocationid, quantity, unitcost, cost, costingmethod)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, v_p.referencetype, v_p.referenceid,
                'Settle', p_layerid, v_p.genericcostallocationid, v_take, v_layer.unitcost, v_cost, NULL);
        v_layer.remainingquantity := v_layer.remainingquantity - v_take;
        v_layer.remainingcost     := v_layer.remainingcost - v_cost;
        IF v_layer.remainingquantity <= 0.0000005 THEN v_layer.remainingquantity := 0; v_layer.remainingcost := 0; END IF;
    END LOOP;
    UPDATE genericcostlayers SET remainingquantity = v_layer.remainingquantity, remainingcost = v_layer.remainingcost
    WHERE genericcostlayerid = p_layerid;
END $$;

-- New layer from (part of) a stock-in movement.
CREATE OR REPLACE FUNCTION public.fngenericcost_addlayer(p_m public.genericstockmovements, p_qty numeric, p_backfill boolean)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_c        record;
    v_total    numeric;
    v_supplier integer;
    v_id       integer;
BEGIN
    SELECT * INTO v_c FROM public.fngenericcost_incost(p_m);
    v_total := ROUND(p_qty * v_c.unitcost, 2);
    IF p_m.referencetype = 'Purchase' THEN
        SELECT pu.genericsupplierid INTO v_supplier FROM genericpurchases pu
        WHERE pu.genericpurchaseid = p_m.referenceid AND pu.farmid = p_m.farmid;
    END IF;
    INSERT INTO genericcostlayers (farmid, genericproductid, sourcemovementid, sourcetype, referencetype, referenceid,
                                   purchaseid, supplierid, acquisitiondate, originalquantity, remainingquantity,
                                   unitcost, totalcost, remainingcost, costbasis, isbackfilled)
    VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
            CASE WHEN p_m.referencetype = 'Purchase' THEN p_m.referenceid END, v_supplier, p_m.movementdate,
            p_qty, p_qty, v_c.unitcost, v_total, v_total, v_c.costbasis, p_backfill)
    RETURNING genericcostlayerid INTO v_id;
    PERFORM public.fngenericcost_settle(p_m, v_id);
    RETURN v_id;
END $$;

-- Put back the draws an earlier stock-out of the SAME source made (latest
-- first). Returns the quantity that had nothing to restore.
CREATE OR REPLACE FUNCTION public.fngenericcost_restore(p_m public.genericstockmovements, p_qty numeric)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_left   numeric := p_qty;
    v_a      record;
    v_s      record;
    v_take   numeric;
    v_cost   numeric;
    v_open   numeric;
    v_unset  numeric;
    v_restc  numeric;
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
            SELECT COALESCE(SUM(r.cost), 0) INTO v_restc FROM genericcostrestorations r
            WHERE r.genericcostallocationid = v_a.genericcostallocationid;
            v_cost := CASE WHEN v_take >= v_open - 0.0000005 THEN v_a.cost - v_restc ELSE ROUND(v_take * v_a.unitcost, 2) END;
            UPDATE genericcostlayers l
            SET    remainingquantity = LEAST(l.remainingquantity + v_take, l.originalquantity),
                   remainingcost     = LEAST(l.remainingcost + v_cost, l.totalcost)
            WHERE  l.genericcostlayerid = v_a.genericcostlayerid;
            INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost)
            VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_a.genericcostlayerid, v_take, v_cost);
            v_left := v_left - v_take;
        ELSE
            -- Provisional: first the part no layer has covered yet (the deficit
            -- just shrinks), then the settled part goes back to the layer(s)
            -- that settled it, latest first.
            v_unset := LEAST(public.fngenericcost_provisionalopen(v_a.genericcostallocationid), v_open);
            IF v_unset > 0.0000005 THEN
                v_take := LEAST(v_left, v_unset);
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, NULL, v_take, ROUND(v_take * v_a.unitcost, 2));
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END IF;
            FOR v_s IN
                SELECT s.* FROM genericcostallocations s
                WHERE s.settlesallocationid = v_a.genericcostallocationid AND s.kind = 'Settle'
                ORDER BY s.genericcostallocationid DESC
            LOOP
                EXIT WHEN v_left <= 0.0000005 OR v_open <= 0.0000005;
                -- what of this settlement is still out
                v_take := v_s.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                                   WHERE r.genericcostallocationid = v_a.genericcostallocationid
                                                     AND r.genericcostlayerid = v_s.genericcostlayerid), 0);
                CONTINUE WHEN v_take <= 0.0000005;
                v_take := LEAST(v_take, v_left, v_open);
                v_cost := ROUND(v_take * v_s.unitcost, 2);
                UPDATE genericcostlayers l
                SET    remainingquantity = LEAST(l.remainingquantity + v_take, l.originalquantity),
                       remainingcost     = LEAST(l.remainingcost + v_cost, l.totalcost)
                WHERE  l.genericcostlayerid = v_s.genericcostlayerid;
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_s.genericcostlayerid, v_take, v_cost);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END LOOP;
        END IF;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $$;

-- Remove a source's own layer (purchase / bale / production reversal).
-- p_productionno set = match the production layer by its record number.
CREATE OR REPLACE FUNCTION public.fngenericcost_retire(p_m public.genericstockmovements, p_qty numeric, p_productionno integer)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_left numeric := p_qty;
    v_l    record;
    v_take numeric;
    v_cost numeric;
BEGIN
    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  sm.quantity > 0
          AND  ((p_productionno IS NOT NULL AND sm.movementtype = 'Production'
                 AND sm.reason = 'Production record #' || p_productionno)
             OR (p_productionno IS NULL AND l.referencetype = p_m.referencetype AND l.referenceid = p_m.referenceid))
        ORDER  BY l.genericcostlayerid
        FOR UPDATE OF l
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_l.remainingquantity);
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost
                       ELSE ROUND(v_take * v_l.unitcost, 2) END;
        UPDATE genericcostlayers l
        SET    remainingquantity = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, costingmethod)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Retire', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, NULL);
        v_left := v_left - v_take;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $$;

-- Draw a stock-out from the open layers by the product's costing method.
-- Layers acquired on or before the movement's date go first; anything beyond
-- the layers becomes a PROVISIONAL draw at the product's cost price.
CREATE OR REPLACE FUNCTION public.fngenericcost_draw(p_m public.genericstockmovements, p_qty numeric)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_method text := public.fngenericcost_method(p_m.farmid, p_m.genericproductid);
    v_left   numeric := p_qty;
    v_l      record;
    v_take   numeric;
    v_cost   numeric;
    v_price  numeric;
BEGIN
    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
        ORDER  BY (l.acquisitiondate > p_m.movementdate) ASC,
                  CASE WHEN v_method = 'FIFO' THEN l.acquisitiondate END ASC,
                  CASE WHEN v_method = 'LIFO' THEN l.acquisitiondate END DESC,
                  CASE WHEN v_method = 'HIFO' THEN l.unitcost END DESC,
                  CASE WHEN v_method = 'LIFO' THEN l.genericcostlayerid END DESC,
                  l.genericcostlayerid ASC
        FOR UPDATE
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_l.remainingquantity);
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost
                       ELSE ROUND(v_take * v_l.unitcost, 2) END;
        UPDATE genericcostlayers l
        SET    remainingquantity = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, costingmethod)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Draw', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_method);
        v_left := v_left - v_take;
    END LOOP;

    IF v_left > 0.0000005 THEN
        SELECT COALESCE(p.costprice, 0) INTO v_price FROM genericproducts p
        WHERE p.genericproductid = p_m.genericproductid AND p.farmid = p_m.farmid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, costingmethod)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Provisional', NULL, v_left, COALESCE(v_price, 0), ROUND(v_left * COALESCE(v_price, 0), 2), v_method);
    END IF;
END $$;

-- ------------------------------------------------------------------ engine ---

CREATE OR REPLACE FUNCTION public.spgenericcost_processmovement(p_movementid integer, p_backfill boolean DEFAULT false)
RETURNS text LANGUAGE plpgsql AS $$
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
                RAISE EXCEPTION 'Some of the stock from purchase #% has already been sold or used, so it cannot be reversed.',
                    m.referenceid USING ERRCODE = 'P0001';
            END IF;
            PERFORM public.fngenericcost_draw(m, v_left);
            v_action := CASE WHEN v_action = 'Retire' THEN 'Retire+Draw' ELSE 'Draw' END;
        END IF;
    END IF;

    INSERT INTO genericcostmovementlog (genericstockmovementid, farmid, action, isbackfill)
    VALUES (p_movementid, m.farmid, v_action, p_backfill);
    RETURN v_action;
END $$;

CREATE OR REPLACE FUNCTION public.fngenericcost_movement_trg()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM public.spgenericcost_processmovement(NEW.genericstockmovementid, false);
    RETURN NULL;
END $$;

-- Replay every not-yet-processed movement in posting order (re-runnable).
CREATE OR REPLACE FUNCTION public.spgenericcost_backfill(p_farmid text DEFAULT NULL)
RETURNS TABLE(farmid text, movements integer, layers integer, draws integer, provisionals integer)
LANGUAGE plpgsql AS $$
DECLARE
    v_m record;
BEGIN
    FOR v_m IN
        SELECT sm.genericstockmovementid FROM genericstockmovements sm
        WHERE  (p_farmid IS NULL OR sm.farmid = p_farmid)
          AND  NOT EXISTS (SELECT 1 FROM genericcostmovementlog g WHERE g.genericstockmovementid = sm.genericstockmovementid)
        ORDER  BY sm.genericstockmovementid
    LOOP
        PERFORM public.spgenericcost_processmovement(v_m.genericstockmovementid, true);
    END LOOP;

    RETURN QUERY
    SELECT g.farmid::text,
           COUNT(*)::integer,
           (SELECT COUNT(*) FROM genericcostlayers l WHERE l.farmid = g.farmid)::integer,
           (SELECT COUNT(*) FROM genericcostallocations a WHERE a.farmid = g.farmid AND a.kind = 'Draw')::integer,
           (SELECT COUNT(*) FROM genericcostallocations a WHERE a.farmid = g.farmid AND a.kind = 'Provisional')::integer
    FROM   genericcostmovementlog g
    WHERE  p_farmid IS NULL OR g.farmid = p_farmid
    GROUP  BY g.farmid
    ORDER  BY g.farmid;
END $$;

-- ------------------------------------------------------- settings + policy ---

CREATE OR REPLACE FUNCTION public.spgenericcostingsettings_get(p_farmid text)
RETURNS TABLE(costingmethod text, isconfigured boolean, updatedby text, updatedat timestamp)
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(s.costingmethod, 'FIFO'), s.farmid IS NOT NULL, s.updatedby, s.updatedat
    FROM   (SELECT 1) one
    LEFT   JOIN genericcostingsettings s ON s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcostingsettings_save(p_farmid text, p_costingmethod text, p_by text DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_old text;
BEGIN
    IF p_costingmethod NOT IN ('FIFO', 'LIFO', 'HIFO') THEN
        RAISE EXCEPTION 'Costing method must be FIFO, LIFO or HIFO.' USING ERRCODE = 'P0001';
    END IF;
    SELECT s.costingmethod INTO v_old FROM genericcostingsettings s WHERE s.farmid = p_farmid;
    INSERT INTO genericcostingsettings (farmid, costingmethod, updatedby, updatedat)
    VALUES (p_farmid, p_costingmethod, p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE SET costingmethod = EXCLUDED.costingmethod, updatedby = EXCLUDED.updatedby,
                                       updatedat = EXCLUDED.updatedat;
    IF v_old IS DISTINCT FROM p_costingmethod THEN
        INSERT INTO genericcostingpolicylog (farmid, scope, oldmethod, newmethod, changedby, reason)
        VALUES (p_farmid, 'Company', COALESCE(v_old, 'FIFO'), p_costingmethod, p_by, p_reason);
    END IF;
END $$;

-- p_costingmethod NULL (or 'DEFAULT') = follow the company default.
CREATE OR REPLACE FUNCTION public.spgenericproduct_setcostingmethod(p_farmid text, p_productid integer, p_costingmethod text,
                                                                    p_by text DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_new text := NULLIF(NULLIF(btrim(COALESCE(p_costingmethod, '')), ''), 'DEFAULT');
    v_old text;
BEGIN
    IF v_new IS NOT NULL AND v_new NOT IN ('FIFO', 'LIFO', 'HIFO') THEN
        RAISE EXCEPTION 'Costing method must be FIFO, LIFO, HIFO or the company default.' USING ERRCODE = 'P0001';
    END IF;
    SELECT p.costingmethod INTO v_old FROM genericproducts p
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Product not found for this company.' USING ERRCODE = 'P0001';
    END IF;
    IF v_old IS NOT DISTINCT FROM v_new THEN RETURN; END IF;
    UPDATE genericproducts SET costingmethod = v_new WHERE genericproductid = p_productid AND farmid = p_farmid;
    INSERT INTO genericcostingpolicylog (farmid, genericproductid, scope, oldmethod, newmethod, changedby, reason)
    VALUES (p_farmid, p_productid, 'Product', v_old, v_new, p_by, p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.spgenericcost_productmethods(p_farmid text)
RETURNS TABLE(genericproductid integer, costingmethod text, effectivemethod text, source text)
LANGUAGE sql STABLE AS $$
    SELECT p.genericproductid, p.costingmethod,
           COALESCE(p.costingmethod, s.costingmethod, 'FIFO'),
           CASE WHEN p.costingmethod IS NOT NULL THEN 'Product' ELSE 'Company' END
    FROM   genericproducts p
    LEFT   JOIN genericcostingsettings s ON s.farmid = p.farmid
    WHERE  p.farmid = p_farmid AND COALESCE(p.isdeleted, false) = false;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcost_policylog(p_farmid text, p_productid integer DEFAULT NULL)
RETURNS TABLE(genericcostingpolicylogid integer, genericproductid integer, productname text, scope text,
              oldmethod text, newmethod text, effectiveat timestamp, changedby text, reason text)
LANGUAGE sql STABLE AS $$
    SELECT g.genericcostingpolicylogid, g.genericproductid, p.productname::text, g.scope, g.oldmethod, g.newmethod,
           g.effectiveat, g.changedby, g.reason
    FROM   genericcostingpolicylog g
    LEFT   JOIN genericproducts p ON p.genericproductid = g.genericproductid AND p.farmid = g.farmid
    WHERE  g.farmid = p_farmid AND (p_productid IS NULL OR g.genericproductid = p_productid)
    ORDER  BY g.effectiveat DESC, g.genericcostingpolicylogid DESC;
$$;

-- ------------------------------------------------------------------- reads ---

-- A short, human label for the document behind a movement.
CREATE OR REPLACE FUNCTION public.fngenericcost_label(p_movementtype text, p_referencetype text, p_referenceid integer, p_reason text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN p_referencetype = 'Purchase' AND p_movementtype = 'PurchaseReversal' THEN 'Purchase #' || p_referenceid || ' reversed'
        WHEN p_referencetype = 'Purchase'             THEN 'Purchase #' || p_referenceid
        WHEN p_referencetype = 'Sale' AND p_movementtype = 'ReturnIn' THEN 'Sale #' || p_referenceid || ' returned'
        WHEN p_referencetype = 'Sale'                 THEN 'Sale #' || p_referenceid
        WHEN p_referencetype = 'GenericInternalUsage' THEN 'Internal use #' || p_referenceid
        WHEN p_referencetype = 'GenericDelivery'      THEN 'Delivery #' || p_referenceid
        WHEN p_referencetype = 'Adjustment'           THEN 'Stock adjustment #' || p_referenceid
        WHEN p_referencetype = 'BaleOpening'          THEN 'Bale opening #' || p_referenceid
        WHEN p_movementtype  = 'OpeningStock'         THEN 'Opening stock'
        WHEN p_movementtype IN ('Production', 'Reversal') THEN COALESCE(p_reason, p_movementtype)
        ELSE COALESCE(p_referencetype || ' #' || p_referenceid, p_reason, p_movementtype)
    END;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcost_productlayers(p_farmid text, p_productid integer)
RETURNS TABLE(genericcostlayerid integer, source text, sourcetype text, referencetype text, referenceid integer,
              suppliername text, acquisitiondate timestamp, originalquantity numeric, remainingquantity numeric,
              unitcost numeric, totalcost numeric, remainingcost numeric, costbasis text, recognitionpolicy text,
              isbackfilled boolean)
LANGUAGE sql STABLE AS $$
    SELECT l.genericcostlayerid,
           public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, sm.reason),
           l.sourcetype, l.referencetype, l.referenceid,
           su.suppliername::text,
           l.acquisitiondate, l.originalquantity, l.remainingquantity, l.unitcost, l.totalcost, l.remainingcost,
           l.costbasis, l.recognitionpolicy, l.isbackfilled
    FROM   genericcostlayers l
    LEFT   JOIN genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
    LEFT   JOIN genericsuppliers su ON su.genericsupplierid = l.supplierid
    WHERE  l.farmid = p_farmid AND l.genericproductid = p_productid
    ORDER  BY l.acquisitiondate DESC, l.genericcostlayerid DESC;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcost_productconsumption(p_farmid text, p_productid integer)
RETURNS TABLE(genericcostallocationid integer, consumermovementid integer, movementdate timestamp, movementtype text,
              document text, kind text, genericcostlayerid integer, layersource text, quantity numeric, unitcost numeric,
              cost numeric, restoredquantity numeric, restoredcost numeric, costingmethod text)
LANGUAGE sql STABLE AS $$
    SELECT a.genericcostallocationid, a.consumermovementid, sm.movementdate, a.movementtype::text,
           public.fngenericcost_label(sm.movementtype, a.referencetype, a.referenceid, sm.reason),
           a.kind, a.genericcostlayerid,
           CASE WHEN a.genericcostlayerid IS NULL THEN 'Provisional (no stock layer)'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, lsm.reason) END,
           a.quantity, a.unitcost, a.cost,
           COALESCE(r.qty, 0), COALESCE(r.cost, 0), a.costingmethod
    FROM   genericcostallocations a
    JOIN   genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    LEFT   JOIN genericstockmovements lsm ON lsm.genericstockmovementid = l.sourcemovementid
    LEFT   JOIN LATERAL (SELECT SUM(x.quantity) AS qty, SUM(x.cost) AS cost
                         FROM genericcostrestorations x WHERE x.genericcostallocationid = a.genericcostallocationid) r ON TRUE
    WHERE  a.farmid = p_farmid AND a.genericproductid = p_productid
    ORDER  BY sm.movementdate DESC, a.genericcostallocationid DESC;
$$;

-- Everything the engine did for ONE movement (foundation for Transaction Effects).
CREATE OR REPLACE FUNCTION public.spgenericcost_movementeffects(p_farmid text, p_movementid integer)
RETURNS TABLE(effect text, genericcostlayerid integer, layersource text, quantity numeric, unitcost numeric, cost numeric,
              costingmethod text)
LANGUAGE sql STABLE AS $$
    SELECT 'NewLayer', l.genericcostlayerid,
           public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL),
           l.originalquantity, l.unitcost, l.totalcost, NULL::text
    FROM   genericcostlayers l
    WHERE  l.farmid = p_farmid AND l.sourcemovementid = p_movementid
    UNION ALL
    SELECT a.kind, a.genericcostlayerid,
           CASE WHEN a.genericcostlayerid IS NULL THEN 'Provisional (no stock layer)'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
           a.quantity, a.unitcost, a.cost, a.costingmethod
    FROM   genericcostallocations a
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    WHERE  a.farmid = p_farmid AND a.consumermovementid = p_movementid
    UNION ALL
    SELECT 'Restore', r.genericcostlayerid,
           CASE WHEN r.genericcostlayerid IS NULL THEN 'Provisional deficit reduced'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
           r.quantity, CASE WHEN r.quantity > 0 THEN r.cost / r.quantity END, r.cost, NULL
    FROM   genericcostrestorations r
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
    WHERE  r.farmid = p_farmid AND r.restoringmovementid = p_movementid;
$$;

-- Per product: physical stock vs cost layers, operational value, review flags.
CREATE OR REPLACE FUNCTION public.spgenericcost_reconciliation(p_farmid text)
RETURNS TABLE(genericproductid integer, productname text, effectivemethod text, currentstock numeric,
              layerquantity numeric, provisionalopenquantity numeric, difference numeric, operationalvalue numeric,
              costpricevalue numeric, openlayers integer, uncertainlayers integer, status text, note text)
LANGUAGE sql STABLE AS $$
    WITH lay AS (
        SELECT l.genericproductid, SUM(l.remainingquantity) AS qty, SUM(l.remainingcost) AS val,
               COUNT(*) FILTER (WHERE l.remainingquantity > 0) AS openn,
               COUNT(*) FILTER (WHERE l.remainingquantity > 0 AND l.costbasis <> 'Movement') AS unsure
        FROM   genericcostlayers l WHERE l.farmid = p_farmid GROUP BY l.genericproductid
    ), prov AS (
        SELECT a.genericproductid, SUM(public.fngenericcost_provisionalopen(a.genericcostallocationid)) AS qty
        FROM   genericcostallocations a WHERE a.farmid = p_farmid AND a.kind = 'Provisional' GROUP BY a.genericproductid
    )
    SELECT p.genericproductid, p.productname::text,
           COALESCE(p.costingmethod, s.costingmethod, 'FIFO'),
           COALESCE(p.currentstock, 0),
           COALESCE(lay.qty, 0), COALESCE(prov.qty, 0),
           ROUND(COALESCE(p.currentstock, 0) - (COALESCE(lay.qty, 0) - COALESCE(prov.qty, 0)), 6),
           COALESCE(lay.val, 0),
           ROUND(COALESCE(p.currentstock, 0) * COALESCE(p.costprice, 0), 2),
           COALESCE(lay.openn, 0)::integer, COALESCE(lay.unsure, 0)::integer,
           CASE WHEN ABS(COALESCE(p.currentstock, 0) - (COALESCE(lay.qty, 0) - COALESCE(prov.qty, 0))) > 0.0005 THEN 'Mismatch'
                WHEN COALESCE(prov.qty, 0) > 0.0005 OR COALESCE(lay.unsure, 0) > 0 THEN 'Review'
                ELSE 'OK' END,
           CASE WHEN ABS(COALESCE(p.currentstock, 0) - (COALESCE(lay.qty, 0) - COALESCE(prov.qty, 0))) > 0.0005
                     THEN 'Stock on the product does not match its cost layers.'
                WHEN COALESCE(prov.qty, 0) > 0.0005
                     THEN 'Some stock left before any was costed in; it was costed provisionally at the product cost price.'
                WHEN COALESCE(lay.unsure, 0) > 0
                     THEN 'Some stock has no recorded acquisition cost; it uses the product cost price (or zero).'
           END
    FROM   genericproducts p
    LEFT   JOIN genericcostingsettings s ON s.farmid = p.farmid
    LEFT   JOIN lay  ON lay.genericproductid  = p.genericproductid
    LEFT   JOIN prov ON prov.genericproductid = p.genericproductid
    WHERE  p.farmid = p_farmid AND COALESCE(p.isdeleted, false) = false
      AND  (lay.genericproductid IS NOT NULL OR prov.genericproductid IS NOT NULL OR COALESCE(p.currentstock, 0) <> 0)
    ORDER  BY CASE WHEN ABS(COALESCE(p.currentstock, 0) - (COALESCE(lay.qty, 0) - COALESCE(prov.qty, 0))) > 0.0005 THEN 0
                   WHEN COALESCE(prov.qty, 0) > 0.0005 OR COALESCE(lay.unsure, 0) > 0 THEN 1 ELSE 2 END,
              p.productname;
$$;

-- Used by the purchase-reversal guard: NULL when the source has no layer,
-- otherwise whether any of it has left (true) or not (false).
CREATE OR REPLACE FUNCTION public.fngenericcost_sourceused(p_farmid text, p_referencetype text, p_referenceid integer, p_productid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT bool_or(l.remainingquantity < l.originalquantity - 0.0005)
    FROM   genericcostlayers l
    WHERE  l.farmid = p_farmid AND l.referencetype = p_referencetype AND l.referenceid = p_referenceid
      AND  l.genericproductid = p_productid;
$$;


-- ------------------------------------------------- purchase-reversal guard ---
-- Rebuilt from the LIVE body (pg_get_functiondef, dev 2026-12-04); only the
-- "stock used" condition changes.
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
BEGIN
    SELECT p.* INTO pu FROM genericpurchases p
    WHERE  p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid AND NOT COALESCE(p.isdeleted, false);
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false, 'purchaseId', p_purchaseid, 'blockers',
            jsonb_build_array(jsonb_build_object('code', 'NotFound', 'message', 'Purchase not found for this company.')),
            'payments', '[]'::jsonb, 'lines', '[]'::jsonb, 'fingerprint', '');
    END IF;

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
        IF COALESCE(v_r.currentstock, 0) < v_r.qty - 0.0005 THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid, 'message',
                format('%s: only %s %s left in stock, but this purchase added %s. Some of it has been sold or used.',
                       v_r.productname, trim(to_char(COALESCE(v_r.currentstock, 0), 'FM999999999990.###')), v_r.unit,
                       trim(to_char(v_r.qty, 'FM999999999990.###'))));
        -- 555: the purchase's STORED cost layer decides (a LIFO / HIFO draw can use
        -- it while the old recomputed FIFO thinks it is untouched); the old check
        -- only when the purchase has no layer.
        ELSIF COALESCE(public.fngenericcost_sourceused(p_farmid, 'Purchase', p_purchaseid, v_r.genericproductid),
                       v_r.lotstart IS NOT NULL AND v_r.drawn > v_r.lotstart + 0.0005) THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid, 'message',
                format('%s: some of the stock from this purchase has already been sold or used.',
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
        'blockers', v_blockers, 'fingerprint', v_fp);
END $function$;

-- --------------------------------------------------------------- backfill ---
-- Every company starts on FIFO (no settings row), which is what the old
-- recomputed FIFO assumed. Done BEFORE the trigger exists, so new movements
-- in this same transaction cannot interleave.

DROP TRIGGER IF EXISTS trg_genericstockmovement_cost ON public.genericstockmovements;
SELECT * FROM public.spgenericcost_backfill(NULL);

CREATE TRIGGER trg_genericstockmovement_cost
    AFTER INSERT ON public.genericstockmovements
    FOR EACH ROW EXECUTE FUNCTION public.fngenericcost_movement_trg();

COMMIT;
