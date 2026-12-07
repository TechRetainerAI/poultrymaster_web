-- 599: Livestock stock is costed FIFO, and the Deferred Inventory Cost page
-- (poultry 288) reads it per purchase.
--
-- Until now stock going out took the AVERAGE cost of what was in stock (459).
-- Now each lot that came in (a purchase, opening stock, feed mixed, feed
-- collected, a count correction up) is used OLDEST FIRST, and every unit used,
-- sold, lost or used internally records which lot it came from:
--     livestockstockdraws (out movement -> in movement, quantity, cost)
--
-- HOW: fnlivestock_fiforecost(item) replays all of the item's live movements in
-- date order, rebuilds its draws and rewrites the cost of every movement out
-- (and the copies other tables keep: sale lines, daily-record lines, internal
-- use, the feed a mixing run produced -- whose cost follows its ingredients).
-- A trigger runs it whenever a movement is added or reversed, so a back-dated
-- entry or a reversal re-costs everything after it. Run for every item below,
-- so existing stock is FIFO from the start (past costs may change).
--
-- Stock value is still the sum of the movements' costs, so every page that
-- reads it (stock value, P&L, expenses, reports) is unchanged and now FIFO.
--
-- DEFERRED INVENTORY COST: what was bought and is not yet an expense, per
-- purchase: bought, used (expensed), still in stock (deferred), and how each
-- unit left. Safe to re-run.

BEGIN;

CREATE TABLE IF NOT EXISTS livestockstockdraws (
    drawid         serial PRIMARY KEY,
    farmid         text NOT NULL,
    itemid         integer NOT NULL REFERENCES livestockitems(itemid),
    outmovementid  integer NOT NULL REFERENCES livestockstockmovements(movementid),
    inmovementid   integer REFERENCES livestockstockmovements(movementid),   -- NULL: more went out than ever came in
    quantity       numeric(14,3) NOT NULL CHECK (quantity > 0),
    unitcost       numeric(14,4) NOT NULL,
    totalcost      numeric(14,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS ixlivestockstockdraws_item ON livestockstockdraws (itemid);
CREATE INDEX IF NOT EXISTS ixlivestockstockdraws_in ON livestockstockdraws (inmovementid);
CREATE INDEX IF NOT EXISTS ixlivestockstockdraws_out ON livestockstockdraws (outmovementid);

-- 464's closed-day lock now ignores a change of COST alone: FIFO re-costing
-- rewrites what past movements cost (derived, not entered). Anything a person
-- changes -- date, item, quantity, reversal -- is still locked.
DROP TRIGGER IF EXISTS trglivestockstockmovements_closedday ON livestockstockmovements;
CREATE TRIGGER trglivestockstockmovements_closedday
    BEFORE INSERT OR UPDATE OF movementdate, movementtype, quantity, itemid, groupid, reversedat, sourcetype, sourceid, farmid
    ON livestockstockmovements FOR EACH ROW EXECUTE FUNCTION trglivestock_closedday('movementdate');

-- Re-costs one item FIFO. Returns the feed runs whose ingredient costs changed
-- (their output is re-costed by fnlivestock_fiforecostchain).
CREATE OR REPLACE FUNCTION public.fnlivestock_fiforecost(p_itemid integer)
 RETURNS integer[] LANGUAGE plpgsql AS $f$
DECLARE
    v_ids integer[] := '{}'; v_rem numeric[] := '{}'; v_val numeric[] := '{}'; v_uc numeric[] := '{}';
    v_n integer := 0; v_i integer := 1; m record; v_need numeric; v_take numeric; v_cost numeric; v_part numeric;
    v_last numeric := 0; v_farm text; v_runs integer[] := '{}'; v_old numeric;
BEGIN
    SELECT farmid INTO v_farm FROM livestockitems WHERE itemid = p_itemid;
    DELETE FROM livestockstockdraws WHERE itemid = p_itemid;
    -- Lots, oldest first.
    FOR m IN SELECT movementid, quantity, totalcost FROM livestockstockmovements
             WHERE itemid = p_itemid AND reversedat IS NULL AND quantity > 0 ORDER BY movementdate, movementid LOOP
        v_n := v_n + 1;
        v_ids[v_n] := m.movementid; v_rem[v_n] := m.quantity; v_val[v_n] := m.totalcost;
        v_uc[v_n] := CASE WHEN m.quantity > 0 THEN m.totalcost / m.quantity ELSE 0 END;
    END LOOP;
    -- Movements out, oldest first, each drawing from the oldest lot left.
    FOR m IN SELECT movementid, quantity, totalcost, sourcetype, sourceid FROM livestockstockmovements
             WHERE itemid = p_itemid AND reversedat IS NULL AND quantity < 0 ORDER BY movementdate, movementid LOOP
        v_need := -m.quantity; v_cost := 0;
        WHILE v_need > 0 AND v_i <= v_n LOOP
            IF v_rem[v_i] <= 0 THEN v_i := v_i + 1; CONTINUE; END IF;
            v_take := LEAST(v_need, v_rem[v_i]);
            -- The last of a lot takes whatever value it has left, so rounding never strands value.
            v_part := CASE WHEN v_take = v_rem[v_i] THEN v_val[v_i] ELSE round(v_take * v_uc[v_i], 2) END;
            INSERT INTO livestockstockdraws (farmid, itemid, outmovementid, inmovementid, quantity, unitcost, totalcost)
            VALUES (v_farm, p_itemid, m.movementid, v_ids[v_i], v_take, round(v_uc[v_i], 4), v_part);
            v_rem[v_i] := v_rem[v_i] - v_take; v_val[v_i] := v_val[v_i] - v_part;
            v_last := v_uc[v_i];
            v_cost := v_cost + v_part; v_need := v_need - v_take;
        END LOOP;
        IF v_need > 0 THEN
            -- More out than ever came in (a back-dated entry): cost it at the last lot's price.
            INSERT INTO livestockstockdraws (farmid, itemid, outmovementid, inmovementid, quantity, unitcost, totalcost)
            VALUES (v_farm, p_itemid, m.movementid, NULL, v_need, round(v_last, 4), round(v_need * v_last, 2));
            v_cost := v_cost + round(v_need * v_last, 2);
        END IF;
        IF m.totalcost IS DISTINCT FROM -v_cost THEN
            UPDATE livestockstockmovements SET totalcost = -v_cost, unitcost = round(v_cost / -m.quantity, 4) WHERE movementid = m.movementid;
            IF m.sourcetype = 'FeedRun' THEN v_runs := array_append(v_runs, m.sourceid); END IF;
        END IF;
    END LOOP;

    -- Copies kept elsewhere.
    UPDATE livestockproductionlines l SET unitcost = mv.unitcost, totalcost = -mv.totalcost
    FROM livestockstockmovements mv
    WHERE mv.itemid = p_itemid AND l.stockmovementid = mv.movementid AND l.totalcost IS DISTINCT FROM -mv.totalcost;
    UPDATE livestockinternaluse u SET totalcost = -mv.totalcost
    FROM livestockstockmovements mv
    WHERE mv.itemid = p_itemid AND u.movementid = mv.movementid AND u.totalcost IS DISTINCT FROM -mv.totalcost;
    UPDATE livestocksalelines l SET costtotal = round(x.cost * l.quantity / NULLIF(x.qty, 0), 2)
    FROM (SELECT mv.sourceid AS saleid, -SUM(mv.totalcost) AS cost,
                 (SELECT SUM(sl.quantity) FROM livestocksalelines sl WHERE sl.saleid = mv.sourceid AND sl.itemid = p_itemid AND sl.linetype = 'Product') AS qty
          FROM livestockstockmovements mv
          WHERE mv.itemid = p_itemid AND mv.sourcetype = 'Sale' AND mv.reversedat IS NULL GROUP BY mv.sourceid) x
    WHERE l.saleid = x.saleid AND l.itemid = p_itemid AND l.linetype = 'Product'
      AND l.costtotal IS DISTINCT FROM round(x.cost * l.quantity / NULLIF(x.qty, 0), 2);
    RETURN v_runs;
END
$f$;

-- Re-costs an item and, through feed mixing, every item made from it.
CREATE OR REPLACE FUNCTION public.fnlivestock_fiforecostchain(p_itemid integer)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_queue integer[] := ARRAY[p_itemid]; v_done integer := 0; v_item integer; v_runs integer[]; v_run integer;
        v_out record; v_cost numeric;
BEGIN
    WHILE array_length(v_queue, 1) > 0 AND v_done < 50 LOOP
        v_item := v_queue[1]; v_queue := v_queue[2:]; v_done := v_done + 1;
        v_runs := fnlivestock_fiforecost(v_item);
        FOREACH v_run IN ARRAY COALESCE(v_runs, '{}') LOOP
            SELECT m.* INTO v_out FROM livestockstockmovements m
            WHERE m.sourcetype = 'FeedRun' AND m.sourceid = v_run AND m.movementtype = 'Produced' AND m.reversedat IS NULL
            ORDER BY m.movementid DESC LIMIT 1;
            CONTINUE WHEN NOT FOUND;
            SELECT -COALESCE(SUM(m.totalcost), 0) + COALESCE((SELECT othercost FROM livestockfeedruns WHERE runid = v_run), 0) INTO v_cost
            FROM livestockstockmovements m WHERE m.sourcetype = 'FeedRun' AND m.sourceid = v_run AND m.quantity < 0 AND m.reversedat IS NULL;
            IF round(v_cost, 2) IS DISTINCT FROM v_out.totalcost THEN
                UPDATE livestockstockmovements SET totalcost = round(v_cost, 2), unitcost = round(v_cost / v_out.quantity, 4)
                WHERE movementid = v_out.movementid;
                IF NOT v_out.itemid = ANY (v_queue) THEN v_queue := array_append(v_queue, v_out.itemid); END IF;
            END IF;
        END LOOP;
    END LOOP;
END
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_fifo_trg()
 RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM fnlivestock_fiforecostchain(NEW.itemid);
    RETURN NULL;
END
$f$;

DROP TRIGGER IF EXISTS trglivestockstockmovements_fifo_ins ON livestockstockmovements;
CREATE TRIGGER trglivestockstockmovements_fifo_ins AFTER INSERT ON livestockstockmovements
    FOR EACH ROW EXECUTE FUNCTION fnlivestock_fifo_trg();
DROP TRIGGER IF EXISTS trglivestockstockmovements_fifo_rev ON livestockstockmovements;
CREATE TRIGGER trglivestockstockmovements_fifo_rev AFTER UPDATE OF reversedat ON livestockstockmovements
    FOR EACH ROW WHEN (OLD.reversedat IS DISTINCT FROM NEW.reversedat) EXECUTE FUNCTION fnlivestock_fifo_trg();

-- Existing stock becomes FIFO now.
DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT itemid FROM livestockitems ORDER BY itemid LOOP
        PERFORM fnlivestock_fiforecostchain(r.itemid);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Deferred inventory cost, per lot (purchase first)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnlivestock_drawoutcome(p_sourcetype text, p_movementtype text)
 RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE
        WHEN p_movementtype = 'Loss' THEN 'Lost'
        WHEN p_movementtype = 'InternalUse' THEN 'Internal use'
        WHEN p_sourcetype = 'Sale' THEN 'Cost of sale'
        WHEN p_sourcetype = 'FeedRun' THEN 'Mixed into feed (still stock)'
        WHEN p_sourcetype IN ('ProductionRecord', 'TreatmentDay', 'HealthRecord', 'FeedDistribution') THEN 'Used on animals'
        WHEN p_movementtype = 'Adjustment' THEN 'Count correction'
        ELSE 'Used' END;
$f$;

-- One row per lot. p_filter: {scope: open|expensed|check|all, category, supplierId, search, from, to, purchasesOnly}
CREATE OR REPLACE FUNCTION public.splivestock_deferredcost(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH lots AS (
        SELECT m.movementid, m.itemid, i.name AS itemname, i.unit, i.category, m.movementdate, m.movementtype, m.sourcetype, m.sourceid,
               m.quantity, m.totalcost, m.unitcost, p.purchaseid, p.reference, p.supplierid, s.name AS suppliername,
               COALESCE((SELECT SUM(d.quantity) FROM livestockstockdraws d WHERE d.inmovementid = m.movementid), 0) AS drawnqty,
               COALESCE((SELECT SUM(d.totalcost) FROM livestockstockdraws d WHERE d.inmovementid = m.movementid), 0) AS drawncost,
               COALESCE((SELECT SUM(d.totalcost) FROM livestockstockdraws d JOIN livestockstockmovements o ON o.movementid = d.outmovementid
                         WHERE d.inmovementid = m.movementid AND o.sourcetype = 'FeedRun'), 0) AS mixedcost,
               EXISTS (SELECT 1 FROM livestockstockdraws d WHERE d.itemid = m.itemid AND d.inmovementid IS NULL) AS shortage
        FROM livestockstockmovements m
        JOIN livestockitems i ON i.itemid = m.itemid
        LEFT JOIN livestockpurchases p ON m.sourcetype = 'Purchase' AND p.purchaseid = m.sourceid
        LEFT JOIN supplier s ON s.supplierid = p.supplierid
        WHERE m.farmid = p_farmid AND m.reversedat IS NULL AND m.quantity > 0
          AND (NOT COALESCE((p_filter->>'purchasesOnly')::boolean, FALSE) OR m.sourcetype = 'Purchase')
          AND (NULLIF(p_filter->>'category', '') IS NULL OR i.category = p_filter->>'category')
          AND (NULLIF(p_filter->>'supplierId', '') IS NULL OR p.supplierid = (p_filter->>'supplierId')::int)
          AND (NULLIF(p_filter->>'from', '') IS NULL OR m.movementdate >= (p_filter->>'from')::date)
          AND (NULLIF(p_filter->>'to', '') IS NULL OR m.movementdate <= (p_filter->>'to')::date)
          AND (NULLIF(btrim(p_filter->>'search'), '') IS NULL OR i.name ILIKE '%' || btrim(p_filter->>'search') || '%'
               OR COALESCE(p.reference, '') ILIKE '%' || btrim(p_filter->>'search') || '%'
               OR COALESCE(s.name, '') ILIKE '%' || btrim(p_filter->>'search') || '%')
    ), rows AS (
        SELECT l.*, l.quantity - l.drawnqty AS remainingqty,
               -- Mixed into feed is still stock (in the feed made), not yet an expense.
               l.drawncost - l.mixedcost AS expensed, l.totalcost - l.drawncost + l.mixedcost AS deferred,
               CASE WHEN l.shortage THEN 'NeedsChecking'
                    WHEN l.quantity - l.drawnqty <= 0 AND l.mixedcost = 0 THEN 'FullyExpensed'
                    WHEN l.drawnqty > 0 THEN 'PartlyExpensed' ELSE 'Deferred' END AS status
        FROM lots l
    )
    SELECT jsonb_build_object(
        'summary', jsonb_build_object(
            'deferred', COALESCE((SELECT SUM(deferred) FROM rows), 0),
            'deferredCount', (SELECT count(*) FROM rows WHERE deferred > 0),
            'expensed', COALESCE((SELECT SUM(expensed) FROM rows), 0),
            'fullyExpensedCount', (SELECT count(*) FROM rows WHERE status = 'FullyExpensed'),
            'needsChecking', (SELECT count(*) FROM rows WHERE status = 'NeedsChecking'),
            'originalCost', COALESCE((SELECT SUM(totalcost) FROM rows), 0)),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'lotId', r.movementid, 'itemId', r.itemid, 'itemName', r.itemname, 'unit', r.unit, 'category', r.category,
            'source', CASE r.sourcetype WHEN 'Purchase' THEN 'Purchase' WHEN 'FeedRun' THEN 'Feed mixed'
                                         ELSE CASE r.movementtype WHEN 'Collected' THEN 'Collected' WHEN 'Opening' THEN 'Opening stock'
                                                                  WHEN 'Produced' THEN 'Produced' WHEN 'Adjustment' THEN 'Count correction' ELSE r.movementtype END END,
            'purchaseId', r.purchaseid, 'purchaseNumber', r.reference, 'supplierId', r.supplierid, 'supplierName', r.suppliername,
            'date', r.movementdate, 'quantity', r.quantity, 'remainingQuantity', r.remainingqty, 'unitCost', r.unitcost,
            'originalCost', r.totalcost, 'expensed', r.expensed, 'deferred', r.deferred, 'status', r.status,
            'draws', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'drawId', d.drawid, 'date', o.movementdate, 'source', COALESCE(o.sourcetype, o.movementtype), 'sourceId', o.sourceid,
                    'quantity', d.quantity, 'unitCost', d.unitcost, 'cost', d.totalcost,
                    'outcome', fnlivestock_drawoutcome(o.sourcetype, o.movementtype), 'notes', o.notes)
                    ORDER BY o.movementdate, o.movementid), '[]'::jsonb)
                FROM livestockstockdraws d JOIN livestockstockmovements o ON o.movementid = d.outmovementid
                WHERE d.inmovementid = r.movementid))
            ORDER BY r.movementdate DESC, r.movementid DESC)
            FROM rows r
            WHERE CASE COALESCE(NULLIF(p_filter->>'scope', ''), 'open')
                    WHEN 'open' THEN r.deferred > 0
                    WHEN 'expensed' THEN r.status = 'FullyExpensed'
                    WHEN 'check' THEN r.status = 'NeedsChecking'
                    ELSE TRUE END), '[]'::jsonb));
$f$;

DO $iam$
DECLARE v integer := 0;
BEGIN
    v := v + splivestock_iammirror('deferred-costs', 'deferred-costs', 'Finance', 'Deferred inventory cost',
            'Stock bought and not yet an expense, per purchase.', 88);
    RAISE NOTICE '599: % livestock permission key(s) added.', v;
END
$iam$;

COMMIT;
