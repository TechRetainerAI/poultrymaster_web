-- =============================================================================
-- 557_Enock_GenericCostRecognition.postgres.sql
--
-- Generic Advanced Inventory Costing -- PHASE 2a: cost RECOGNITION on the
-- 555 cost layers. Changes no report by itself (558 wires the P&L).
--
-- Two policies, stamped on each LAYER when it is created and never re-read:
--   EXPENSE_AT_PURCHASE  the purchase is expensed when approved (today's
--                        behaviour); selling / using it later is analytical
--                        only -- never expensed again.
--   DEFERRED             no expense at purchase; the cost reaches the P&L
--                        when the stock is sold, used, lost or damaged.
--
-- Which policy a layer gets:
--   purchase   -> purchase-line override, else product, else company default
--                 (company default EXPENSE_AT_PURCHASE)
--   bale piece -> follows the bale it was opened from (clothing)
--   anything else (opening stock, stock adjustment in, production, stock
--   returned without a matching draw) -> DEFERRED: no expense ever recorded
--   it, so it is recognised when it leaves. This is exactly what today's P&L
--   already does for that stock (COGS at sale), so nothing is lost or doubled.
--
-- Deferred cost moves with the stock: a draw takes the layer's remaining
-- deferred cost pro rata (an emptied layer gives all of it), a restore puts
-- back exactly what that draw took, a retire removes it, a provisional draw is
-- recognised at its provisional cost and trued up when a real layer settles it.
-- Every allocation / restoration stores recognizedcost: what it puts on (or
-- takes off) the P&L. 558 reads those stored figures; nothing is recomputed.
--
-- Existing rows (555 backfill) are stamped once by the same rules, with
-- "purchase" meaning a purchase that has its P&L expense row (genericpurchases.
-- genericexpenseid); the 22 dev purchases from before that expense existed
-- never reached the P&L, so they are DEFERRED.
--
-- Idempotent.
-- =============================================================================

BEGIN;

-- ----------------------------------------------------------------- schema ---

ALTER TABLE public.genericcostingsettings ADD COLUMN IF NOT EXISTS recognitionpolicy text NOT NULL DEFAULT 'EXPENSE_AT_PURCHASE';
ALTER TABLE public.genericcostingsettings ADD COLUMN IF NOT EXISTS allowpurchaseoverride boolean NOT NULL DEFAULT false;
ALTER TABLE public.genericcostingsettings ADD COLUMN IF NOT EXISTS recognitioncutover date;
ALTER TABLE public.genericproducts        ADD COLUMN IF NOT EXISTS recognitionpolicy text;
ALTER TABLE public.genericpurchaseitems   ADD COLUMN IF NOT EXISTS recognitionpolicy text;
COMMENT ON COLUMN public.genericcostingsettings.recognitioncutover IS
    '557/558: the P&L applies the cost-recognition rules from this date; earlier days keep the old (525) figures. NULL = always.';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericcostingsettings_recognition') THEN
        ALTER TABLE public.genericcostingsettings ADD CONSTRAINT ck_genericcostingsettings_recognition
            CHECK (recognitionpolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericproducts_recognition') THEN
        ALTER TABLE public.genericproducts ADD CONSTRAINT ck_genericproducts_recognition
            CHECK (recognitionpolicy IS NULL OR recognitionpolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericpurchaseitems_recognition') THEN
        ALTER TABLE public.genericpurchaseitems ADD CONSTRAINT ck_genericpurchaseitems_recognition
            CHECK (recognitionpolicy IS NULL OR recognitionpolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED'));
    END IF;
END $$;

ALTER TABLE public.genericcostlayers       ADD COLUMN IF NOT EXISTS recognitionstamped boolean NOT NULL DEFAULT false;
ALTER TABLE public.genericcostallocations  ADD COLUMN IF NOT EXISTS recognizedcost numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.genericcostallocations  ADD COLUMN IF NOT EXISTS recognitionstamped boolean NOT NULL DEFAULT false;
ALTER TABLE public.genericcostrestorations ADD COLUMN IF NOT EXISTS deferredcost numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.genericcostrestorations ADD COLUMN IF NOT EXISTS recognizedcost numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE public.genericcostrestorations ADD COLUMN IF NOT EXISTS recognitionstamped boolean NOT NULL DEFAULT false;
ALTER TABLE public.genericcostingpolicylog ADD COLUMN IF NOT EXISTS field text NOT NULL DEFAULT 'CostingMethod';
ALTER TABLE public.genericcostingpolicylog DROP CONSTRAINT IF EXISTS genericcostingpolicylog_scope_check;
ALTER TABLE public.genericcostingpolicylog ADD CONSTRAINT genericcostingpolicylog_scope_check
    CHECK (scope IN ('Company', 'Product', 'PurchaseLine'));

-- ---------------------------------------------------------------- policy ---

CREATE OR REPLACE FUNCTION public.fngenericcost_recognition(p_farmid text, p_productid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT p.recognitionpolicy FROM genericproducts p WHERE p.genericproductid = p_productid AND p.farmid = p_farmid),
        (SELECT s.recognitionpolicy FROM genericcostingsettings s WHERE s.farmid = p_farmid),
        'EXPENSE_AT_PURCHASE');
$$;

-- The P&L applies the recognition rules from this date ('-infinity' = always).
CREATE OR REPLACE FUNCTION public.fngenericcost_cutover(p_farmid text)
RETURNS date LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.recognitioncutover FROM genericcostingsettings s WHERE s.farmid = p_farmid), '-infinity'::date);
$$;

-- Policy for a new layer (see header).
CREATE OR REPLACE FUNCTION public.fngenericcost_layerpolicy(p_m public.genericstockmovements, OUT policy text, OUT deferredfraction numeric)
LANGUAGE plpgsql STABLE AS $$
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
END $$;

-- Share of a layer's remaining deferred cost that goes with p_take units.
CREATE OR REPLACE FUNCTION public.fngenericcost_deferredshare(p_layer public.genericcostlayers, p_take numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN p_layer.deferredremainingcost <= 0 THEN 0
                WHEN p_take >= p_layer.remainingquantity - 0.0000005 THEN p_layer.deferredremainingcost
                ELSE ROUND(p_layer.deferredremainingcost * p_take / NULLIF(p_layer.remainingquantity, 0), 2) END;
$$;

-- ---------------------------------------------- engine (555 + recognition) ---

CREATE OR REPLACE FUNCTION public.fngenericcost_settle(p_m public.genericstockmovements, p_layerid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_layer genericcostlayers%ROWTYPE;
    v_p     record;
    v_take  numeric;
    v_cost  numeric;
    v_def   numeric;
BEGIN
    SELECT * INTO v_layer FROM genericcostlayers WHERE genericcostlayerid = p_layerid FOR UPDATE;
    FOR v_p IN
        SELECT a.genericcostallocationid, a.referencetype, a.referenceid, a.unitcost,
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
        v_def  := public.fngenericcost_deferredshare(v_layer, v_take);
        -- the provisional draw was recognised at its provisional cost; the real
        -- layer now supplies v_def, so the P&L moves by the difference.
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, settlesallocationid, quantity, unitcost, cost, deferredcost,
                                            recognizedcost, costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, v_p.referencetype, v_p.referenceid,
                'Settle', p_layerid, v_p.genericcostallocationid, v_take, v_layer.unitcost, v_cost, v_def,
                v_def - ROUND(v_take * v_p.unitcost, 2), NULL, true);
        v_layer.remainingquantity     := v_layer.remainingquantity - v_take;
        v_layer.remainingcost         := v_layer.remainingcost - v_cost;
        v_layer.deferredremainingcost := v_layer.deferredremainingcost - v_def;
        IF v_layer.remainingquantity <= 0.0000005 THEN
            v_layer.remainingquantity := 0; v_layer.remainingcost := 0; v_layer.deferredremainingcost := 0;
        END IF;
    END LOOP;
    UPDATE genericcostlayers SET remainingquantity = v_layer.remainingquantity, remainingcost = v_layer.remainingcost,
                                 deferredremainingcost = v_layer.deferredremainingcost
    WHERE genericcostlayerid = p_layerid;
END $$;

CREATE OR REPLACE FUNCTION public.fngenericcost_addlayer(p_m public.genericstockmovements, p_qty numeric, p_backfill boolean)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_c        record;
    v_p        record;
    v_total    numeric;
    v_deferred numeric;
    v_supplier integer;
    v_id       integer;
BEGIN
    SELECT * INTO v_c FROM public.fngenericcost_incost(p_m);
    SELECT * INTO v_p FROM public.fngenericcost_layerpolicy(p_m);
    v_total    := ROUND(p_qty * v_c.unitcost, 2);
    v_deferred := ROUND(v_total * v_p.deferredfraction, 2);
    IF p_m.referencetype = 'Purchase' THEN
        SELECT pu.genericsupplierid INTO v_supplier FROM genericpurchases pu
        WHERE pu.genericpurchaseid = p_m.referenceid AND pu.farmid = p_m.farmid;
    END IF;
    INSERT INTO genericcostlayers (farmid, genericproductid, sourcemovementid, sourcetype, referencetype, referenceid,
                                   purchaseid, supplierid, acquisitiondate, originalquantity, remainingquantity,
                                   unitcost, totalcost, remainingcost, costbasis, isbackfilled,
                                   recognitionpolicy, deferredtotalcost, deferredremainingcost, recognitionstamped)
    VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
            CASE WHEN p_m.referencetype = 'Purchase' THEN p_m.referenceid END, v_supplier, p_m.movementdate,
            p_qty, p_qty, v_c.unitcost, v_total, v_total, v_c.costbasis, p_backfill,
            v_p.policy, v_deferred, v_deferred, true)
    RETURNING genericcostlayerid INTO v_id;
    PERFORM public.fngenericcost_settle(p_m, v_id);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.fngenericcost_restore(p_m public.genericstockmovements, p_qty numeric)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_left   numeric := p_qty;
    v_a      record;
    v_s      record;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_open   numeric;
    v_unset  numeric;
    v_restc  numeric;
    v_restd  numeric;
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
            SELECT COALESCE(SUM(r.cost), 0), COALESCE(SUM(r.deferredcost), 0) INTO v_restc, v_restd
            FROM genericcostrestorations r WHERE r.genericcostallocationid = v_a.genericcostallocationid;
            IF v_take >= v_open - 0.0000005 THEN
                v_cost := v_a.cost - v_restc;
                v_def  := v_a.deferredcost - v_restd;
            ELSE
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                v_def  := ROUND(v_a.deferredcost * v_take / NULLIF(v_a.quantity, 0), 2);
            END IF;
            UPDATE genericcostlayers l
            SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                   remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                   deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
            WHERE  l.genericcostlayerid = v_a.genericcostlayerid;
            INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                 deferredcost, recognizedcost, recognitionstamped)
            VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_a.genericcostlayerid, v_take, v_cost,
                    v_def, v_def, true);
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
END $$;

CREATE OR REPLACE FUNCTION public.fngenericcost_retire(p_m public.genericstockmovements, p_qty numeric, p_productionno integer)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_left numeric := p_qty;
    v_l    genericcostlayers%ROWTYPE;
    v_take numeric;
    v_cost numeric;
    v_def  numeric;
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
        v_def  := public.fngenericcost_deferredshare(v_l, v_take);
        UPDATE genericcostlayers l
        SET    remainingquantity     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost         = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END,
               deferredremainingcost = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.deferredremainingcost - v_def END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        -- a source reversed at source (purchase / bale / production) is not a
        -- P&L event: recognizedcost 0.
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Retire', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, 0, NULL, true);
        v_left := v_left - v_take;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $$;

CREATE OR REPLACE FUNCTION public.fngenericcost_draw(p_m public.genericstockmovements, p_qty numeric)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_method text := public.fngenericcost_method(p_m.farmid, p_m.genericproductid);
    v_left   numeric := p_qty;
    v_l      genericcostlayers%ROWTYPE;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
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
                'Draw', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, v_def, v_method, true);
        v_left := v_left - v_take;
    END LOOP;

    IF v_left > 0.0000005 THEN
        SELECT COALESCE(p.costprice, 0) INTO v_price FROM genericproducts p
        WHERE p.genericproductid = p_m.genericproductid AND p.farmid = p_m.farmid;
        -- no layer at all: recognised at the provisional cost now, trued up by
        -- the layer that later settles it.
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Provisional', NULL, v_left, COALESCE(v_price, 0), ROUND(v_left * COALESCE(v_price, 0), 2), 0,
                ROUND(v_left * COALESCE(v_price, 0), 2), v_method, true);
    END IF;
END $$;

-- --------------------------------------------- stamp the 555 backfill once ---

-- layers: purchases WITH their P&L expense row were expensed at purchase;
-- purchases without one (older than that row) and every other source never
-- were, so they are DEFERRED. Bale pieces follow their bale (second pass).
UPDATE genericcostlayers l
SET    recognitionpolicy = CASE WHEN l.sourcetype = 'PurchaseIn' AND l.referencetype = 'Purchase'
                                     AND EXISTS (SELECT 1 FROM genericpurchases pu
                                                 WHERE pu.genericpurchaseid = l.referenceid AND pu.farmid = l.farmid
                                                   AND pu.genericexpenseid IS NOT NULL)
                                THEN 'EXPENSE_AT_PURCHASE' ELSE 'DEFERRED' END
WHERE  NOT l.recognitionstamped AND NOT (l.sourcetype = 'TransferIn' AND l.referencetype = 'BaleOpening');

UPDATE genericcostlayers l
SET    recognitionpolicy = COALESCE((
           SELECT bl.recognitionpolicy FROM genericcostallocations a
           JOIN   genericcostlayers bl ON bl.genericcostlayerid = a.genericcostlayerid
           WHERE  a.farmid = l.farmid AND a.referencetype = 'BaleOpening' AND a.referenceid = l.referenceid
             AND  a.movementtype = 'TransferOut' AND a.kind = 'Draw'
           ORDER  BY a.genericcostallocationid LIMIT 1), 'DEFERRED')
WHERE  NOT l.recognitionstamped AND l.sourcetype = 'TransferIn' AND l.referencetype = 'BaleOpening';

-- a DEFERRED layer's whole cost is deferred, so what is deferred and left is
-- exactly its cost and what is left.
UPDATE genericcostlayers l
SET    deferredtotalcost     = CASE WHEN l.recognitionpolicy = 'DEFERRED' THEN l.totalcost ELSE 0 END,
       deferredremainingcost = CASE WHEN l.recognitionpolicy = 'DEFERRED' THEN l.remainingcost ELSE 0 END,
       recognitionstamped    = true
WHERE  NOT l.recognitionstamped;

UPDATE genericcostallocations a
SET    deferredcost       = x.d,
       recognizedcost     = CASE a.kind
                                WHEN 'Draw'        THEN x.d
                                WHEN 'Provisional' THEN a.cost
                                WHEN 'Settle'      THEN x.d - ROUND(a.quantity * COALESCE(x.provunit, 0), 2)
                                ELSE 0 END,                                  -- Retire: not a P&L event
       recognitionstamped = true
FROM  (SELECT a2.genericcostallocationid AS id,
              CASE WHEN a2.kind = 'Provisional' THEN 0
                   WHEN l.recognitionpolicy = 'DEFERRED' THEN a2.cost ELSE 0 END AS d,
              pv.unitcost AS provunit
       FROM   genericcostallocations a2
       LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = a2.genericcostlayerid
       LEFT   JOIN genericcostallocations pv ON pv.genericcostallocationid = a2.settlesallocationid) x
WHERE  x.id = a.genericcostallocationid AND NOT a.recognitionstamped;

UPDATE genericcostrestorations r
SET    deferredcost   = CASE WHEN l.recognitionpolicy = 'DEFERRED' THEN r.cost ELSE 0 END,
       recognizedcost = CASE WHEN r.genericcostlayerid IS NULL THEN r.cost
                             WHEN l.recognitionpolicy = 'DEFERRED' THEN r.cost ELSE 0 END,
       recognitionstamped = true
FROM   genericcostrestorations r2
LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = r2.genericcostlayerid
WHERE  r2.genericcostrestorationid = r.genericcostrestorationid AND NOT r.recognitionstamped;

-- ------------------------------------------------------- settings + policy ---

DROP FUNCTION IF EXISTS public.spgenericcostingsettings_get(text);
CREATE FUNCTION public.spgenericcostingsettings_get(p_farmid text)
RETURNS TABLE(costingmethod text, isconfigured boolean, updatedby text, updatedat timestamp,
              recognitionpolicy text, allowpurchaseoverride boolean, recognitioncutover date)
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(s.costingmethod, 'FIFO'), s.farmid IS NOT NULL, s.updatedby, s.updatedat,
           COALESCE(s.recognitionpolicy, 'EXPENSE_AT_PURCHASE'), COALESCE(s.allowpurchaseoverride, false), s.recognitioncutover
    FROM   (SELECT 1) one
    LEFT   JOIN genericcostingsettings s ON s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcostrecognition_save(p_farmid text, p_policy text, p_allowpurchaseoverride boolean,
                                                                p_by text DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_old  text;
    v_oldo boolean;
BEGIN
    IF p_policy NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED') THEN
        RAISE EXCEPTION 'Cost recognition must be Expense at purchase or Deferred.' USING ERRCODE = 'P0001';
    END IF;
    SELECT s.recognitionpolicy, s.allowpurchaseoverride INTO v_old, v_oldo FROM genericcostingsettings s WHERE s.farmid = p_farmid;
    INSERT INTO genericcostingsettings (farmid, recognitionpolicy, allowpurchaseoverride, updatedby, updatedat)
    VALUES (p_farmid, p_policy, COALESCE(p_allowpurchaseoverride, false), p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE SET recognitionpolicy = EXCLUDED.recognitionpolicy,
                                       allowpurchaseoverride = EXCLUDED.allowpurchaseoverride,
                                       updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    IF v_old IS DISTINCT FROM p_policy THEN
        INSERT INTO genericcostingpolicylog (farmid, scope, field, oldmethod, newmethod, changedby, reason)
        VALUES (p_farmid, 'Company', 'Recognition', COALESCE(v_old, 'EXPENSE_AT_PURCHASE'), p_policy, p_by, p_reason);
    END IF;
    IF v_oldo IS DISTINCT FROM COALESCE(p_allowpurchaseoverride, false) THEN
        INSERT INTO genericcostingpolicylog (farmid, scope, field, oldmethod, newmethod, changedby, reason)
        VALUES (p_farmid, 'Company', 'PurchaseOverride', CASE WHEN COALESCE(v_oldo, false) THEN 'Allowed' ELSE 'Not allowed' END,
                CASE WHEN p_allowpurchaseoverride THEN 'Allowed' ELSE 'Not allowed' END, p_by, p_reason);
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.spgenericproduct_setrecognition(p_farmid text, p_productid integer, p_policy text,
                                                                  p_by text DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_new text := NULLIF(NULLIF(btrim(COALESCE(p_policy, '')), ''), 'DEFAULT');
    v_old text;
BEGIN
    IF v_new IS NOT NULL AND v_new NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED') THEN
        RAISE EXCEPTION 'Cost recognition must be Expense at purchase, Deferred or the company default.' USING ERRCODE = 'P0001';
    END IF;
    SELECT p.recognitionpolicy INTO v_old FROM genericproducts p
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Product not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_old IS NOT DISTINCT FROM v_new THEN RETURN; END IF;
    UPDATE genericproducts SET recognitionpolicy = v_new WHERE genericproductid = p_productid AND farmid = p_farmid;
    INSERT INTO genericcostingpolicylog (farmid, genericproductid, scope, field, oldmethod, newmethod, changedby, reason)
    VALUES (p_farmid, p_productid, 'Product', 'Recognition', v_old, v_new, p_by, p_reason);
END $$;

-- A purchase line's own policy: only on a Draft purchase, only when the
-- company allows overrides (the API also checks the caller's permission).
CREATE OR REPLACE FUNCTION public.spgenericpurchaseitem_setrecognition(p_farmid text, p_purchaseid integer, p_productid integer,
                                                                       p_policy text, p_by text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_new    text := NULLIF(NULLIF(btrim(COALESCE(p_policy, '')), ''), 'DEFAULT');
    v_status text;
    v_old    text;
BEGIN
    IF v_new IS NOT NULL AND v_new NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED') THEN
        RAISE EXCEPTION 'Cost recognition must be Expense at purchase, Deferred or the item''s own setting.' USING ERRCODE = 'P0001';
    END IF;
    SELECT pu.status INTO v_status FROM genericpurchases pu WHERE pu.genericpurchaseid = p_purchaseid AND pu.farmid = p_farmid;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Purchase not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a draft purchase can change how its cost is recognised.' USING ERRCODE = 'P0001';
    END IF;
    IF v_new IS NOT NULL AND NOT COALESCE((SELECT s.allowpurchaseoverride FROM genericcostingsettings s WHERE s.farmid = p_farmid), false) THEN
        RAISE EXCEPTION 'This company does not allow a purchase to override the item''s cost recognition.' USING ERRCODE = 'P0001';
    END IF;
    SELECT MIN(i.recognitionpolicy) INTO v_old FROM genericpurchaseitems i
    WHERE i.genericpurchaseid = p_purchaseid AND i.genericproductid = p_productid;
    UPDATE genericpurchaseitems i SET recognitionpolicy = v_new
    WHERE i.genericpurchaseid = p_purchaseid AND i.genericproductid = p_productid;
    IF v_old IS DISTINCT FROM v_new THEN
        INSERT INTO genericcostingpolicylog (farmid, genericproductid, scope, field, oldmethod, newmethod, changedby, reason)
        VALUES (p_farmid, p_productid, 'PurchaseLine', 'Recognition', v_old, v_new, p_by, 'Purchase #' || p_purchaseid);
    END IF;
END $$;

DROP FUNCTION IF EXISTS public.spgenericcost_productmethods(text);
CREATE FUNCTION public.spgenericcost_productmethods(p_farmid text)
RETURNS TABLE(genericproductid integer, costingmethod text, effectivemethod text, source text,
              recognitionpolicy text, effectiverecognition text, recognitionsource text)
LANGUAGE sql STABLE AS $$
    SELECT p.genericproductid, p.costingmethod,
           COALESCE(p.costingmethod, s.costingmethod, 'FIFO'),
           CASE WHEN p.costingmethod IS NOT NULL THEN 'Product' ELSE 'Company' END,
           p.recognitionpolicy,
           COALESCE(p.recognitionpolicy, s.recognitionpolicy, 'EXPENSE_AT_PURCHASE'),
           CASE WHEN p.recognitionpolicy IS NOT NULL THEN 'Product' ELSE 'Company' END
    FROM   genericproducts p
    LEFT   JOIN genericcostingsettings s ON s.farmid = p.farmid
    WHERE  p.farmid = p_farmid AND COALESCE(p.isdeleted, false) = false;
$$;

DROP FUNCTION IF EXISTS public.spgenericcost_policylog(text, integer);
CREATE FUNCTION public.spgenericcost_policylog(p_farmid text, p_productid integer DEFAULT NULL)
RETURNS TABLE(genericcostingpolicylogid integer, genericproductid integer, productname text, scope text, field text,
              oldmethod text, newmethod text, effectiveat timestamp, changedby text, reason text)
LANGUAGE sql STABLE AS $$
    SELECT g.genericcostingpolicylogid, g.genericproductid, p.productname::text, g.scope, g.field, g.oldmethod, g.newmethod,
           g.effectiveat, g.changedby, g.reason
    FROM   genericcostingpolicylog g
    LEFT   JOIN genericproducts p ON p.genericproductid = g.genericproductid AND p.farmid = g.farmid
    WHERE  g.farmid = p_farmid AND (p_productid IS NULL OR g.genericproductid = p_productid)
    ORDER  BY g.effectiveat DESC, g.genericcostingpolicylogid DESC;
$$;

-- Layers now carry their policy in the list.
DROP FUNCTION IF EXISTS public.spgenericcost_productlayers(text, integer);
CREATE FUNCTION public.spgenericcost_productlayers(p_farmid text, p_productid integer)
RETURNS TABLE(genericcostlayerid integer, source text, sourcetype text, referencetype text, referenceid integer,
              suppliername text, acquisitiondate timestamp, originalquantity numeric, remainingquantity numeric,
              unitcost numeric, totalcost numeric, remainingcost numeric, costbasis text, recognitionpolicy text,
              isbackfilled boolean, deferredtotalcost numeric, deferredremainingcost numeric)
LANGUAGE sql STABLE AS $$
    SELECT l.genericcostlayerid,
           public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, sm.reason),
           l.sourcetype, l.referencetype, l.referenceid,
           su.suppliername::text,
           l.acquisitiondate, l.originalquantity, l.remainingquantity, l.unitcost, l.totalcost, l.remainingcost,
           l.costbasis, l.recognitionpolicy, l.isbackfilled, l.deferredtotalcost, l.deferredremainingcost
    FROM   genericcostlayers l
    LEFT   JOIN genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
    LEFT   JOIN genericsuppliers su ON su.genericsupplierid = l.supplierid
    WHERE  l.farmid = p_farmid AND l.genericproductid = p_productid
    ORDER  BY l.acquisitiondate DESC, l.genericcostlayerid DESC;
$$;

DROP FUNCTION IF EXISTS public.spgenericcost_productconsumption(text, integer);
CREATE FUNCTION public.spgenericcost_productconsumption(p_farmid text, p_productid integer)
RETURNS TABLE(genericcostallocationid integer, consumermovementid integer, movementdate timestamp, movementtype text,
              document text, kind text, genericcostlayerid integer, layersource text, quantity numeric, unitcost numeric,
              cost numeric, restoredquantity numeric, restoredcost numeric, costingmethod text,
              deferredcost numeric, recognizedcost numeric, layerpolicy text)
LANGUAGE sql STABLE AS $$
    SELECT a.genericcostallocationid, a.consumermovementid, sm.movementdate, a.movementtype::text,
           public.fngenericcost_label(sm.movementtype, a.referencetype, a.referenceid, sm.reason),
           a.kind, a.genericcostlayerid,
           CASE WHEN a.genericcostlayerid IS NULL THEN 'Provisional (no stock layer)'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, lsm.reason) END,
           a.quantity, a.unitcost, a.cost,
           COALESCE(r.qty, 0), COALESCE(r.cost, 0), a.costingmethod,
           a.deferredcost, a.recognizedcost - COALESCE(r.rec, 0), l.recognitionpolicy
    FROM   genericcostallocations a
    JOIN   genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    LEFT   JOIN genericstockmovements lsm ON lsm.genericstockmovementid = l.sourcemovementid
    LEFT   JOIN LATERAL (SELECT SUM(x.quantity) AS qty, SUM(x.cost) AS cost, SUM(x.recognizedcost) AS rec
                         FROM genericcostrestorations x WHERE x.genericcostallocationid = a.genericcostallocationid) r ON TRUE
    WHERE  a.farmid = p_farmid AND a.genericproductid = p_productid
    ORDER  BY sm.movementdate DESC, a.genericcostallocationid DESC;
$$;

COMMIT;
