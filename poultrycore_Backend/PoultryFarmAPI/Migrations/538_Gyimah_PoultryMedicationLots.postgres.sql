-- =============================================================================
-- 538  Medications & Vaccinations, part 1: medicine lots, FEFO, lot disposal
-- =============================================================================
-- Medicines stay ordinary raw-material items. A PURCHASE is already a lot: it
-- carries its own remaining quantity, unit cost, deferred cost and pack size
-- (productionunitsperpurchaseunit, e.g. 1 bottle = 1000 ml). This migration
-- adds what a medicine lot needs on top of that, and nothing else:
--
--   * lot number, expiry date, storage location and a lot status
--     (Available / Quarantined / Recalled / Disposed) on poultryrawmaterialpurchases,
--     with an append-only event log;
--   * a FEFO draw method (earliest expiry first), set on medicine items;
--   * the draw engine (sppoultryrawmaterialitem_consumebatches) learns two
--     optional things, both off by default so every existing caller behaves
--     exactly as before:
--        p_asofdate  -> skip lots that were expired on that date or are
--                       Quarantined / Recalled / Disposed;
--        p_preferred -> draw these lots first ([{lot, qty}]).
--   * the production-record sync passes both for MEDICATION lines only:
--        - the record date, so expired / blocked lots are not used;
--        - the lots this record drew last time, so re-saving a record keeps
--          its medicine on the lots it really came from (and a lot quarantined
--          later does not push an old record onto a different lot);
--        - an optional "lotId" on a line, which the Medications page sends
--          when the farmer picks a specific lot.
--     Feed lines are untouched.
--   * disposing of part of a medicine lot (expired, broken, spoiled ...) goes
--     through the EXISTING Stock Movements post, and additionally takes the
--     quantity off that exact lot and recognises any still-deferred cost once.
--     Reversing the movement on Stock Movements puts it back (trigger).
--
-- Stock still leaves only through production-record medication lines and
-- Stock Movements. No second ledger, no second expense.
-- Idempotent; safe to re-run.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. What counts as a health product.
-- ---------------------------------------------------------------------------
-- Medication now also covers supplements and vitamins: they are given to birds
-- in water/feed and are recorded as medication lines. Disinfectants and other
-- biosecurity stock are health STOCK, but are never administered to birds.
CREATE OR REPLACE FUNCTION public.fnpoultry_ismedicationcategory(p_category text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(p_category ~* '(medic|vaccin|drug|supplement|vitamin)', FALSE);
$$;

CREATE OR REPLACE FUNCTION public.fnpoultry_ishealthstockcategory(p_category text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(p_category ~* '(medic|vaccin|drug|supplement|vitamin|disinfect|biosecur|sanitis|sanitiz)', FALSE);
$$;

-- ---------------------------------------------------------------------------
-- 2. Lot columns + event log.
-- ---------------------------------------------------------------------------
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS lotnumber        text;
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS expirydate       date;
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS storagelocation  text;
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS lotstatus        text NOT NULL DEFAULT 'Available';
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS lotstatusreason  text;
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS lotstatusby      text;
ALTER TABLE poultryrawmaterialpurchases ADD COLUMN IF NOT EXISTS lotstatusat      timestamp;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_poultryrawmaterialpurchases_lotstatus') THEN
        ALTER TABLE poultryrawmaterialpurchases ADD CONSTRAINT ck_poultryrawmaterialpurchases_lotstatus
            CHECK (lotstatus IN ('Available', 'Quarantined', 'Recalled', 'Disposed'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_poultryrmpurchases_item_expiry
    ON poultryrawmaterialpurchases (farmid, poultryrawmaterialitemid, expirydate)
    WHERE remainingquantity > 0;

CREATE TABLE IF NOT EXISTS poultryrawmateriallotevents (
    lotevent_id serial PRIMARY KEY,
    farmid                text      NOT NULL,
    poultryrawmaterialpurchaseid integer NOT NULL REFERENCES poultryrawmaterialpurchases (poultryrawmaterialpurchaseid),
    eventtype             text      NOT NULL CHECK (eventtype IN ('Details', 'Status', 'Disposal', 'DisposalReversed')),
    fromstatus            text,
    tostatus              text,
    detail                jsonb,
    reason                text,
    actor                 text,
    createdatutc          timestamp NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_poultryrmlotevents_lot ON poultryrawmateriallotevents (farmid, poultryrawmaterialpurchaseid);

CREATE OR REPLACE FUNCTION public.fnpoultryrmlotevents_noedit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Lot history is append-only.';
END $$;
DROP TRIGGER IF EXISTS trg_poultryrmlotevents_noedit ON poultryrawmateriallotevents;
CREATE TRIGGER trg_poultryrmlotevents_noedit BEFORE UPDATE OR DELETE ON poultryrawmateriallotevents
    FOR EACH ROW EXECUTE FUNCTION public.fnpoultryrmlotevents_noedit();

-- ---------------------------------------------------------------------------
-- 3. FEFO.
-- ---------------------------------------------------------------------------
ALTER TABLE poultryrawmaterialitems DROP CONSTRAINT IF EXISTS ck_poultryrawmaterialitems_usagemethod;
ALTER TABLE poultryrawmaterialitems ADD CONSTRAINT ck_poultryrawmaterialitems_usagemethod
    CHECK (usagemethod::text IN ('FIFO', 'LIFO', 'HIFO', 'FEFO'));

-- User decision (2026-12-01): medicine is drawn earliest-expiry-first. Lots
-- with no expiry recorded sort last and then by purchase date, so an item
-- whose lots have no expiry yet draws exactly as FIFO did.
UPDATE poultryrawmaterialitems i
SET    usagemethod = 'FEFO', updatedat = (now() at time zone 'utc')
WHERE  public.fnpoultry_ismedicationcategory(i.category) AND i.usagemethod = 'FIFO';

-- ---------------------------------------------------------------------------
-- 4. The draw engine.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.sppoultryrawmaterialitem_consumebatches(text, integer, integer, numeric);

CREATE OR REPLACE FUNCTION public.sppoultryrawmaterialitem_consumebatches(
    p_farmid     text,
    p_itemid     integer,
    p_usageid    integer,
    p_neededqty  numeric,
    p_asofdate   date  DEFAULT NULL,   -- 538: skip lots unusable on this date
    p_preferred  jsonb DEFAULT NULL)   -- 538: [{"lot": id, "qty": production units | null}], drawn first
RETURNS numeric
LANGUAGE plpgsql
AS $function$
DECLARE
    v_computedunitcost numeric := NULL;
    v_usagemethod text;
    v_totaldrawn numeric;
    v_itemname text;
    v_left numeric;
    v_pref record;
    v_lot record;
    v_avail numeric;
    v_defrem numeric;
    v_take numeric;
BEGIN
    IF p_neededqty IS NULL OR p_neededqty <= 0 THEN
        RETURN NULL;
    END IF;

    v_usagemethod := COALESCE((
        SELECT i.usagemethod FROM poultryrawmaterialitems i
        WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid
        LIMIT 1), 'FIFO');

    DROP TABLE IF EXISTS tmp_consume_draws;
    CREATE TEMP TABLE tmp_consume_draws (
        purchaseid integer,
        proddrawn numeric,
        purchasedrawn numeric,
        unitcost numeric,
        mult numeric,
        availprod numeric,
        deferredremaining numeric,
        deferreddrawn numeric
    ) ON COMMIT DROP;

    v_left := p_neededqty;

    -- 538. Phase 1: preferred lots, in the order given. A preferred lot is used
    -- whatever its status or expiry: it is either a lot this record already
    -- drew (history must not move), or a lot the farmer chose and the caller
    -- has already validated.
    IF p_preferred IS NOT NULL AND jsonb_typeof(p_preferred) = 'array' THEN
        FOR v_pref IN
            SELECT (e.value->>'lot')::int AS lot, NULLIF(e.value->>'qty', '')::numeric AS cap
            FROM jsonb_array_elements(p_preferred) WITH ORDINALITY AS e(value, ord)
            WHERE (e.value->>'lot') IS NOT NULL
            ORDER BY e.ord
        LOOP
            EXIT WHEN v_left <= 0.0000005;
            IF v_pref.cap IS NOT NULL AND v_pref.cap <= 0 THEN CONTINUE; END IF;

            SELECT p.poultryrawmaterialpurchaseid, p.remainingquantity, p.unitcost, p.deferredremainingcost,
                   COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1) AS mult
            INTO v_lot
            FROM poultryrawmaterialpurchases p
            WHERE p.poultryrawmaterialpurchaseid = v_pref.lot AND p.farmid = p_farmid
              AND p.poultryrawmaterialitemid = p_itemid AND p.remainingquantity > 0;
            CONTINUE WHEN v_lot.poultryrawmaterialpurchaseid IS NULL;

            v_avail := v_lot.remainingquantity * v_lot.mult
                       - COALESCE((SELECT sum(d.proddrawn) FROM tmp_consume_draws d WHERE d.purchaseid = v_lot.poultryrawmaterialpurchaseid), 0);
            v_defrem := v_lot.deferredremainingcost
                       - COALESCE((SELECT sum(d.deferreddrawn) FROM tmp_consume_draws d WHERE d.purchaseid = v_lot.poultryrawmaterialpurchaseid), 0);
            CONTINUE WHEN v_avail <= 0;

            v_take := LEAST(v_avail, v_left, COALESCE(v_pref.cap, v_left));
            INSERT INTO tmp_consume_draws (purchaseid, proddrawn, purchasedrawn, unitcost, mult, availprod, deferredremaining, deferreddrawn)
            VALUES (v_lot.poultryrawmaterialpurchaseid, v_take, v_take / v_lot.mult, v_lot.unitcost, v_lot.mult,
                    v_avail, v_defrem, ROUND(GREATEST(v_defrem, 0) * v_take / NULLIF(v_avail, 0), 2));
            v_left := v_left - v_take;
        END LOOP;
    END IF;

    -- Phase 2: the item's own order for whatever is still needed. Unchanged
    -- from 264 except (a) FEFO, (b) what phase 1 already took is not available
    -- again, (c) with p_asofdate, unusable lots are skipped.
    IF v_left > 0.0000005 THEN
        INSERT INTO tmp_consume_draws (purchaseid, proddrawn, purchasedrawn, unitcost, mult,
                                       availprod, deferredremaining, deferreddrawn)
        SELECT o.poultryrawmaterialpurchaseid,
               CASE WHEN o.runningtotal <= v_left THEN o.availprod ELSE v_left - (o.runningtotal - o.availprod) END,
               (CASE WHEN o.runningtotal <= v_left THEN o.availprod ELSE v_left - (o.runningtotal - o.availprod) END) / o.mult,
               o.unitcost, o.mult,
               o.availprod, o.deferredremainingcost,
               ROUND(
                 GREATEST(o.deferredremainingcost, 0)
                 * (CASE WHEN o.runningtotal <= v_left THEN o.availprod ELSE v_left - (o.runningtotal - o.availprod) END)
                 / NULLIF(o.availprod, 0)
               , 2)
        FROM (
            SELECT q.*,
                   SUM(q.availprod) OVER (
                       ORDER BY
                           CASE WHEN v_usagemethod = 'FEFO' THEN q.expirydate END ASC NULLS LAST,
                           CASE WHEN v_usagemethod IN ('FIFO', 'FEFO') THEN q.purchasedate END ASC,
                           CASE WHEN v_usagemethod = 'LIFO' THEN q.purchasedate END DESC,
                           CASE WHEN v_usagemethod = 'HIFO' THEN q.unitcost END DESC,
                           CASE WHEN v_usagemethod = 'LIFO' THEN q.poultryrawmaterialpurchaseid END DESC,
                           q.poultryrawmaterialpurchaseid ASC
                       ROWS UNBOUNDED PRECEDING) AS runningtotal
            FROM (
                SELECT p.poultryrawmaterialpurchaseid, p.unitcost, p.purchasedate, p.expirydate,
                       COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1) AS mult,
                       p.remainingquantity * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1)
                           - COALESCE(t.drawn, 0) AS availprod,
                       p.deferredremainingcost - COALESCE(t.defdrawn, 0) AS deferredremainingcost
                FROM poultryrawmaterialpurchases p
                LEFT JOIN (SELECT d.purchaseid, sum(d.proddrawn) AS drawn, sum(d.deferreddrawn) AS defdrawn
                           FROM tmp_consume_draws d GROUP BY d.purchaseid) t
                       ON t.purchaseid = p.poultryrawmaterialpurchaseid
                WHERE p.poultryrawmaterialitemid = p_itemid AND p.farmid = p_farmid AND p.remainingquantity > 0
                  AND (p_asofdate IS NULL
                       OR (COALESCE(p.lotstatus, 'Available') = 'Available'
                           AND (p.expirydate IS NULL OR p.expirydate >= p_asofdate)))
            ) q
            WHERE q.availprod > 0
        ) o
        WHERE o.runningtotal - o.availprod < v_left;
    END IF;

    v_totaldrawn := (SELECT COALESCE(SUM(d.proddrawn), 0) FROM tmp_consume_draws d);
    IF v_totaldrawn + 0.0005 < p_neededqty THEN
        SELECT i.itemname INTO v_itemname FROM poultryrawmaterialitems i
        WHERE i.poultryrawmaterialitemid = p_itemid
        LIMIT 1;
        IF p_asofdate IS NULL THEN
            RAISE EXCEPTION 'Not enough tracked batch stock for "%": need %, only % available across purchase batches.',
                COALESCE(v_itemname, 'item'), p_neededqty, v_totaldrawn;
        ELSE
            RAISE EXCEPTION 'Not enough tracked batch stock for "%": need %, only % available across purchase batches that are usable on % (expired, quarantined and recalled lots are not used).',
                COALESCE(v_itemname, 'item'), p_neededqty, trim_scale(v_totaldrawn), p_asofdate USING ERRCODE = 'P0003';
        END IF;
    END IF;

    -- A lot can appear in both phases: fold it into one draw before writing.
    DROP TABLE IF EXISTS tmp_consume_agg;
    CREATE TEMP TABLE tmp_consume_agg ON COMMIT DROP AS
    SELECT d.purchaseid, sum(d.proddrawn) AS proddrawn, sum(d.purchasedrawn) AS purchasedrawn,
           max(d.unitcost) AS unitcost, sum(COALESCE(d.deferreddrawn, 0)) AS deferreddrawn
    FROM tmp_consume_draws d
    WHERE d.proddrawn > 0
    GROUP BY d.purchaseid;

    UPDATE poultryrawmaterialpurchases p
    SET remainingquantity = p.remainingquantity - a.purchasedrawn,
        deferredremainingcost = GREATEST(p.deferredremainingcost - a.deferreddrawn, 0),
        updatedat = (now() at time zone 'utc')
    FROM tmp_consume_agg a
    WHERE a.purchaseid = p.poultryrawmaterialpurchaseid;

    UPDATE poultryrawmaterialpurchases p
    SET    deferredremainingcost = 0
    FROM   tmp_consume_agg a
    WHERE  a.purchaseid = p.poultryrawmaterialpurchaseid
      AND  p.remainingquantity <= 0.0005
      AND  p.deferredremainingcost <> 0;

    INSERT INTO poultryrawmaterialusagebatch (poultryrawmaterialusageid, poultryrawmaterialpurchaseid, quantitydrawn, unitcostatdraw, deferredcostdrawn)
    SELECT p_usageid, a.purchaseid, a.purchasedrawn, a.unitcost::numeric(14,2), a.deferreddrawn
    FROM tmp_consume_agg a;

    SELECT SUM(a.purchasedrawn * a.unitcost) / NULLIF(SUM(a.proddrawn), 0)
      INTO v_computedunitcost
    FROM tmp_consume_agg a;

    DROP TABLE IF EXISTS tmp_consume_draws;
    DROP TABLE IF EXISTS tmp_consume_agg;
    RETURN v_computedunitcost;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Production-record sync: medication lines draw by date, keep their lots,
--    and honour an optional lotId. Body is 272's, changes marked 538.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultryproductionrawmaterialsync(p_farmid text, p_productionid integer, p_feeditemid integer DEFAULT NULL::integer, p_feedqty numeric DEFAULT NULL::numeric, p_meditemid integer DEFAULT NULL::integer, p_medqty numeric DEFAULT NULL::numeric, p_createdby text DEFAULT NULL::text, p_medicationsjson text DEFAULT NULL::text, p_feedsjson text DEFAULT NULL::text, OUT computedfeedunitcost numeric, OUT computedtotalfeedcost numeric, OUT computedmedicationunitcost numeric, OUT computedtotalmedicationcost numeric)
 RETURNS record
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_recdate timestamp;
    v_ispurereversal boolean;
    v_feedtotalcost  numeric := 0;
    v_feedtotalqty   numeric := 0;
    v_appliedanyfeed boolean := FALSE;
    v_medtotalcost   numeric := 0;
    v_medtotalqty    numeric := 0;
    v_appliedanymed  boolean := FALSE;
    v_usageid        integer;
    v_lineunitcost   numeric;
    v_linetotal      numeric;
    v_linename       text;
    v_linedeferred   numeric(14,2);
    v_feeddeferred   numeric(14,2) := 0;
    v_meddeferred    numeric(14,2) := 0;
    v_rec            record;
    v_preferred      jsonb;          -- 538
BEGIN
    SELECT pr.date::timestamp INTO v_recdate
    FROM   productionrecords pr
    WHERE  pr.id = p_productionid AND pr.farmid = p_farmid;
    v_recdate := COALESCE(v_recdate, (now() at time zone 'utc'));

    computedfeedunitcost := NULL; computedtotalfeedcost := NULL;
    computedmedicationunitcost := NULL; computedtotalmedicationcost := NULL;

    DROP TABLE IF EXISTS tmp_prms_feedlines;
    CREATE TEMP TABLE tmp_prms_feedlines (seq integer, itemid integer, qty numeric) ON COMMIT DROP;
    IF (p_feedsjson IS NOT NULL AND length(p_feedsjson) > 0) THEN
        INSERT INTO tmp_prms_feedlines (seq, itemid, qty)
        SELECT row_number() OVER (ORDER BY x.ord), x.itemid, x.qty
        FROM (SELECT (e.value->>'itemId')::integer AS itemid,
                     (e.value->>'qty')::numeric(14,3) AS qty,
                     e.ord
              FROM jsonb_array_elements(p_feedsjson::jsonb) WITH ORDINALITY AS e(value, ord)) x
        WHERE x.itemid IS NOT NULL AND COALESCE(x.qty, 0) > 0;
    ELSIF (p_feeditemid IS NOT NULL AND COALESCE(p_feedqty, 0) > 0) THEN
        INSERT INTO tmp_prms_feedlines (seq, itemid, qty) VALUES (1, p_feeditemid, p_feedqty);
    END IF;

    DROP TABLE IF EXISTS tmp_prms_medlines;
    -- 538: lotid -- the lot the farmer picked on the Medications page.
    CREATE TEMP TABLE tmp_prms_medlines (seq integer, itemid integer, qty numeric, lotid integer) ON COMMIT DROP;
    IF (p_medicationsjson IS NOT NULL AND length(p_medicationsjson) > 0) THEN
        INSERT INTO tmp_prms_medlines (seq, itemid, qty, lotid)
        SELECT row_number() OVER (ORDER BY x.ord), x.itemid, x.qty, x.lotid
        FROM (SELECT (e.value->>'itemId')::integer AS itemid,
                     (e.value->>'qty')::numeric(14,3) AS qty,
                     NULLIF(e.value->>'lotId', '')::integer AS lotid,
                     e.ord
              FROM jsonb_array_elements(p_medicationsjson::jsonb) WITH ORDINALITY AS e(value, ord)) x
        WHERE x.itemid IS NOT NULL AND COALESCE(x.qty, 0) > 0;
    ELSIF (p_meditemid IS NOT NULL AND COALESCE(p_medqty, 0) > 0) THEN
        INSERT INTO tmp_prms_medlines (seq, itemid, qty) VALUES (1, p_meditemid, p_medqty);
    END IF;

    v_ispurereversal := (NOT EXISTS (SELECT 1 FROM tmp_prms_feedlines)
                         AND NOT EXISTS (SELECT 1 FROM tmp_prms_medlines));

    -- 538. The lots this record's medication drew last time, in production
    -- units, captured BEFORE they are restored. Re-applying draws these first.
    DROP TABLE IF EXISTS tmp_prms_medpool;
    CREATE TEMP TABLE tmp_prms_medpool ON COMMIT DROP AS
    SELECT u.poultryrawmaterialitemid AS itemid, b.poultryrawmaterialpurchaseid AS lot,
           SUM(b.quantitydrawn * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1)) AS qty,
           MIN(b.poultryrawmaterialusagebatchid) AS ord
    FROM poultryrawmaterialusagebatch b
    JOIN poultryrawmaterialusage u ON u.poultryrawmaterialusageid = b.poultryrawmaterialusageid
    JOIN poultryrawmaterialpurchases p ON p.poultryrawmaterialpurchaseid = b.poultryrawmaterialpurchaseid
    WHERE u.farmid = p_farmid AND u.productionrecordid = p_productionid AND u.isreversed = FALSE
      AND u.notes = 'Medication used in production'
    GROUP BY u.poultryrawmaterialitemid, b.poultryrawmaterialpurchaseid;

    PERFORM sppoultryconsumption_unrecognise(
        p_farmid, 'PoultryFeedConsumption', p_productionid, 'Feed Cost',
        'Reversal of feed consumption (record #' || p_productionid::text || ')', p_createdby);
    PERFORM sppoultryconsumption_unrecognise(
        p_farmid, 'PoultryMedicationConsumption', p_productionid, 'Medication',
        'Reversal of medication consumption (record #' || p_productionid::text || ')', p_createdby);

    DROP TABLE IF EXISTS tmp_prms_restore;
    CREATE TEMP TABLE tmp_prms_restore ON COMMIT DROP AS
    SELECT u.poultryrawmaterialitemid AS itemid, SUM(u.quantityused) AS qty
    FROM poultryrawmaterialusage u
    WHERE u.farmid = p_farmid AND u.productionrecordid = p_productionid AND u.isreversed = FALSE
    GROUP BY u.poultryrawmaterialitemid;

    UPDATE poultryrawmaterialpurchases p
    SET remainingquantity = p.remainingquantity + bb.qty,
        deferredremainingcost = LEAST(p.deferredremainingcost + bb.deferred, p.deferredtotalcost),
        updatedat = (now() at time zone 'utc')
    FROM (
        SELECT b.poultryrawmaterialpurchaseid AS purchaseid, SUM(b.quantitydrawn) AS qty,
               SUM(b.deferredcostdrawn) AS deferred
        FROM poultryrawmaterialusagebatch b
        JOIN poultryrawmaterialusage u ON u.poultryrawmaterialusageid = b.poultryrawmaterialusageid
        WHERE u.farmid = p_farmid AND u.productionrecordid = p_productionid AND u.isreversed = FALSE
        GROUP BY b.poultryrawmaterialpurchaseid
    ) bb
    WHERE bb.purchaseid = p.poultryrawmaterialpurchaseid;

    UPDATE poultryrawmaterialitems it
    SET currentquantity = it.currentquantity + r.qty,
        updatedat = (now() at time zone 'utc')
    FROM tmp_prms_restore r
    WHERE r.itemid = it.poultryrawmaterialitemid AND it.farmid = p_farmid;

    IF v_ispurereversal THEN
        UPDATE poultryrawmaterialusage u
        SET isreversed = TRUE, reversedat = (now() at time zone 'utc')
        WHERE u.farmid = p_farmid AND u.productionrecordid = p_productionid AND u.isreversed = FALSE;

        INSERT INTO poultryrawmaterialadjustments (farmid, poultryrawmaterialitemid, adjusteddate, quantity, movementtype, note, createdby)
        SELECT p_farmid, r.itemid, (now() at time zone 'utc'), r.qty, 'ProductionReversal',
               'Reversal of production consumption (record #' || p_productionid::text || ')', p_createdby
        FROM tmp_prms_restore r WHERE r.qty <> 0;
    ELSE
        DELETE FROM poultryrawmaterialusage u
        WHERE u.farmid = p_farmid AND u.productionrecordid = p_productionid AND u.isreversed = FALSE;
    END IF;

    DELETE FROM productionrecordfeeds f
    WHERE f.farmid = p_farmid AND f.productionrecordid = p_productionid;

    DELETE FROM productionrecordmedications m
    WHERE m.farmid = p_farmid AND m.productionrecordid = p_productionid;

    FOR v_rec IN SELECT fl.itemid, fl.qty FROM tmp_prms_feedlines fl ORDER BY fl.seq LOOP
        IF (v_rec.itemid IS NOT NULL AND v_rec.qty > 0) THEN
            v_lineunitcost := NULL;
            INSERT INTO poultryrawmaterialusage (farmid, poultryrawmaterialitemid, productionrecordid, quantityused, notes, createdby)
            VALUES (p_farmid, v_rec.itemid, p_productionid, v_rec.qty, 'Feed used in production', p_createdby)
            RETURNING poultryrawmaterialusageid INTO v_usageid;

            v_lineunitcost := sppoultryrawmaterialitem_consumebatches(p_farmid, v_rec.itemid, v_usageid, v_rec.qty);

            v_linedeferred := COALESCE((
                SELECT SUM(b.deferredcostdrawn) FROM poultryrawmaterialusagebatch b
                WHERE  b.poultryrawmaterialusageid = v_usageid), 0);
            v_feeddeferred := v_feeddeferred + v_linedeferred;

            UPDATE poultryrawmaterialitems it
            SET currentquantity = it.currentquantity - v_rec.qty,
                updatedat = (now() at time zone 'utc')
            WHERE it.poultryrawmaterialitemid = v_rec.itemid AND it.farmid = p_farmid;

            SELECT it.itemname INTO v_linename FROM poultryrawmaterialitems it
            WHERE it.poultryrawmaterialitemid = v_rec.itemid AND it.farmid = p_farmid;
            v_linetotal := (COALESCE(v_lineunitcost, 0) * v_rec.qty)::numeric(14,2);

            INSERT INTO productionrecordfeeds (farmid, productionrecordid, poultryrawmaterialitemid, itemname, quantityconsumed, unitcost, totalcost)
            VALUES (p_farmid, p_productionid, v_rec.itemid, v_linename, v_rec.qty, COALESCE(v_lineunitcost, 0), v_linetotal);

            v_feedtotalcost := v_feedtotalcost + v_linetotal;
            v_feedtotalqty  := v_feedtotalqty + v_rec.qty;
            v_appliedanyfeed := TRUE;
        END IF;
    END LOOP;

    IF v_appliedanyfeed THEN
        computedfeedunitcost := CASE WHEN v_feedtotalqty > 0 THEN v_feedtotalcost / v_feedtotalqty ELSE NULL END;
        computedtotalfeedcost := v_feedtotalcost;
    END IF;

    FOR v_rec IN SELECT ml.itemid, ml.qty, ml.lotid FROM tmp_prms_medlines ml ORDER BY ml.seq LOOP
        IF (v_rec.itemid IS NOT NULL AND v_rec.qty > 0) THEN
            v_lineunitcost := NULL;
            INSERT INTO poultryrawmaterialusage (farmid, poultryrawmaterialitemid, productionrecordid, quantityused, notes, createdby)
            VALUES (p_farmid, v_rec.itemid, p_productionid, v_rec.qty, 'Medication used in production', p_createdby)
            RETURNING poultryrawmaterialusageid INTO v_usageid;

            -- 538. Chosen lot first, then the lots this record held before,
            -- then the item's own order among lots usable on the record date.
            SELECT COALESCE(jsonb_agg(z.o ORDER BY z.k, z.ord), '[]'::jsonb) INTO v_preferred
            FROM (
                SELECT 0 AS k, 0 AS ord, jsonb_build_object('lot', v_rec.lotid, 'qty', NULL) AS o
                WHERE v_rec.lotid IS NOT NULL
                UNION ALL
                SELECT 1, mp.ord, jsonb_build_object('lot', mp.lot, 'qty', mp.qty)
                FROM tmp_prms_medpool mp
                WHERE mp.itemid = v_rec.itemid AND mp.qty > 0.0000005
            ) z;

            v_lineunitcost := sppoultryrawmaterialitem_consumebatches(
                p_farmid, v_rec.itemid, v_usageid, v_rec.qty, v_recdate::date, v_preferred);

            -- 538. What this line took from the old lots is no longer owed to
            -- the next line of the same item.
            UPDATE tmp_prms_medpool mp
            SET    qty = mp.qty - d.prod
            FROM  (SELECT b.poultryrawmaterialpurchaseid AS lot,
                          SUM(b.quantitydrawn * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1)) AS prod
                   FROM poultryrawmaterialusagebatch b
                   JOIN poultryrawmaterialpurchases p ON p.poultryrawmaterialpurchaseid = b.poultryrawmaterialpurchaseid
                   WHERE b.poultryrawmaterialusageid = v_usageid
                   GROUP BY b.poultryrawmaterialpurchaseid) d
            WHERE  mp.itemid = v_rec.itemid AND mp.lot = d.lot;

            v_linedeferred := COALESCE((
                SELECT SUM(b.deferredcostdrawn) FROM poultryrawmaterialusagebatch b
                WHERE  b.poultryrawmaterialusageid = v_usageid), 0);
            v_meddeferred := v_meddeferred + v_linedeferred;

            UPDATE poultryrawmaterialitems it
            SET currentquantity = it.currentquantity - v_rec.qty,
                updatedat = (now() at time zone 'utc')
            WHERE it.poultryrawmaterialitemid = v_rec.itemid AND it.farmid = p_farmid;

            SELECT it.itemname INTO v_linename FROM poultryrawmaterialitems it
            WHERE it.poultryrawmaterialitemid = v_rec.itemid AND it.farmid = p_farmid;
            v_linetotal := (COALESCE(v_lineunitcost, 0) * v_rec.qty)::numeric(14,2);

            INSERT INTO productionrecordmedications (farmid, productionrecordid, poultryrawmaterialitemid, itemname, quantityconsumed, unitcost, totalcost)
            VALUES (p_farmid, p_productionid, v_rec.itemid, v_linename, v_rec.qty, COALESCE(v_lineunitcost, 0), v_linetotal);

            v_medtotalcost := v_medtotalcost + v_linetotal;
            v_medtotalqty  := v_medtotalqty + v_rec.qty;
            v_appliedanymed := TRUE;
        END IF;
    END LOOP;

    IF v_appliedanymed THEN
        computedmedicationunitcost := CASE WHEN v_medtotalqty > 0 THEN v_medtotalcost / v_medtotalqty ELSE NULL END;
        computedtotalmedicationcost := v_medtotalcost;
    END IF;

    PERFORM sppoultryconsumption_recognise(
        p_farmid, 'PoultryFeedConsumption', p_productionid, 'Feed Cost',
        v_feeddeferred, v_recdate,
        'Feed consumed (production record #' || p_productionid::text || ')', p_createdby);

    PERFORM sppoultryconsumption_recognise(
        p_farmid, 'PoultryMedicationConsumption', p_productionid, 'Medication',
        v_meddeferred, v_recdate,
        'Medication consumed (production record #' || p_productionid::text || ')', p_createdby);
END;
$function$;

-- ---------------------------------------------------------------------------
-- 6. Medicine settings per farm (expiry warning window).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS poultrymedicationsettings (
    farmid             text PRIMARY KEY,
    expirywarningdays  integer NOT NULL DEFAULT 60 CHECK (expirywarningdays BETWEEN 1 AND 365),
    updatedby          text,
    updatedatutc       timestamp NOT NULL DEFAULT (now() at time zone 'utc')
);

CREATE OR REPLACE FUNCTION public.fnpoultrymedication_warndays(p_farmid text)
RETURNS integer LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.expirywarningdays FROM poultrymedicationsettings s WHERE s.farmid = p_farmid), 60);
$$;

CREATE OR REPLACE FUNCTION public.sppoultrymedication_savesettings(p_farmid text, p_expirywarningdays integer, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF p_expirywarningdays IS NULL OR p_expirywarningdays NOT BETWEEN 1 AND 365 THEN
        RAISE EXCEPTION 'The expiry warning must be between 1 and 365 days.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO poultrymedicationsettings (farmid, expirywarningdays, updatedby)
    VALUES (p_farmid, p_expirywarningdays, p_by)
    ON CONFLICT (farmid) DO UPDATE SET expirywarningdays = EXCLUDED.expirywarningdays,
        updatedby = EXCLUDED.updatedby, updatedatutc = (now() at time zone 'utc');
END $$;

-- ---------------------------------------------------------------------------
-- 7. Lots: list, details, status.
-- ---------------------------------------------------------------------------
-- The display state of a lot on a date. Expired is DERIVED from the date,
-- never stored, so nothing has to run at midnight.
CREATE OR REPLACE FUNCTION public.fnpoultrymedication_lotstate(p_status text, p_expiry date, p_remaining numeric, p_today date, p_warndays integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN COALESCE(p_status, 'Available') = 'Disposed' OR COALESCE(p_remaining, 0) <= 0.0005 THEN
             CASE WHEN COALESCE(p_status, 'Available') = 'Disposed' THEN 'Disposed' ELSE 'Used up' END
        WHEN p_status IN ('Quarantined', 'Recalled') THEN p_status
        WHEN p_expiry IS NOT NULL AND p_expiry < p_today THEN 'Expired'
        WHEN p_expiry IS NOT NULL AND p_expiry <= p_today + p_warndays THEN 'Expiring soon'
        ELSE 'Available' END;
$$;

CREATE OR REPLACE FUNCTION public.sppoultrymedication_lots(p_farmid text, p_itemid integer DEFAULT NULL, p_includeempty boolean DEFAULT FALSE)
RETURNS TABLE (
    lotid integer, itemid integer, itemname text, category text, unitofmeasure text, purchaseunit text,
    unitsperpack numeric, purchasedate date, suppliername text, lotnumber text, expirydate date,
    storagelocation text, lotstatus text, lotstatusreason text, state text, daystoexpiry integer,
    purchasedqty numeric, remainingqty numeric, unitcost numeric, remainingvalue numeric,
    deferredremainingcost numeric, costrecognitionmethod text, isreversed boolean)
LANGUAGE sql STABLE AS $$
    WITH ctx AS (SELECT public.fncompany_businessdate(p_farmid) AS today, public.fnpoultrymedication_warndays(p_farmid) AS warn)
    SELECT p.poultryrawmaterialpurchaseid, i.poultryrawmaterialitemid, i.itemname::text, i.category::text,
           i.unitofmeasure::text, COALESCE(NULLIF(p.productionunit, ''), i.purchaseunitofmeasure)::text,
           COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1),
           p.purchasedate::date, p.suppliername::text, p.lotnumber, p.expirydate, p.storagelocation,
           p.lotstatus, p.lotstatusreason,
           public.fnpoultrymedication_lotstate(p.lotstatus, p.expirydate, p.remainingquantity, ctx.today, ctx.warn),
           (p.expirydate - ctx.today),
           (p.quantity * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1))::numeric(18,4),
           (p.remainingquantity * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1))::numeric(18,4),
           (p.unitcost / COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1))::numeric(18,6),
           (p.remainingquantity * p.unitcost)::numeric(14,2),
           p.deferredremainingcost, p.costrecognitionmethod::text,
           (p.reversedat IS NOT NULL)
    FROM   poultryrawmaterialpurchases p
    JOIN   poultryrawmaterialitems i ON i.poultryrawmaterialitemid = p.poultryrawmaterialitemid AND i.farmid = p.farmid
    CROSS  JOIN ctx
    WHERE  p.farmid = p_farmid
      AND  public.fnpoultry_ishealthstockcategory(i.category)
      AND  (p_itemid IS NULL OR p.poultryrawmaterialitemid = p_itemid)
      AND  (p_includeempty OR p.remainingquantity > 0.0005)
    ORDER  BY i.itemname, p.expirydate NULLS LAST, p.purchasedate, p.poultryrawmaterialpurchaseid;
$$;

-- Lots a dose on p_date may use, in the order the engine would draw them.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_usablelots(p_farmid text, p_itemid integer, p_date date)
RETURNS TABLE (lotid integer, lotnumber text, expirydate date, purchasedate date, availableqty numeric,
               unitcost numeric, drawrank integer, issuggested boolean)
LANGUAGE sql STABLE AS $$
    WITH it AS (SELECT COALESCE(i.usagemethod, 'FIFO') AS m FROM poultryrawmaterialitems i
                WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid),
    l AS (
        SELECT p.poultryrawmaterialpurchaseid, p.lotnumber, p.expirydate, p.purchasedate::date AS pdate,
               (p.remainingquantity * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1))::numeric(18,4) AS avail,
               (p.unitcost / COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1))::numeric(18,6) AS uc,
               row_number() OVER (ORDER BY
                   CASE WHEN it.m = 'FEFO' THEN p.expirydate END ASC NULLS LAST,
                   CASE WHEN it.m IN ('FIFO', 'FEFO') THEN p.purchasedate END ASC,
                   CASE WHEN it.m = 'LIFO' THEN p.purchasedate END DESC,
                   CASE WHEN it.m = 'HIFO' THEN p.unitcost END DESC,
                   CASE WHEN it.m = 'LIFO' THEN p.poultryrawmaterialpurchaseid END DESC,
                   p.poultryrawmaterialpurchaseid)::int AS rk
        FROM poultryrawmaterialpurchases p CROSS JOIN it
        WHERE p.farmid = p_farmid AND p.poultryrawmaterialitemid = p_itemid AND p.remainingquantity > 0.0005
          AND p.lotstatus = 'Available' AND (p.expirydate IS NULL OR p.expirydate >= p_date)
    )
    SELECT l.poultryrawmaterialpurchaseid, l.lotnumber, l.expirydate, l.pdate, l.avail, l.uc, l.rk, (l.rk = 1)
    FROM l ORDER BY l.rk;
$$;

CREATE OR REPLACE FUNCTION public.sppoultrymedication_setlotdetails(
    p_farmid text, p_lotid integer, p_lotnumber text, p_expirydate date, p_storagelocation text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_p record;
BEGIN
    SELECT p.*, i.category INTO v_p
    FROM poultryrawmaterialpurchases p
    JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = p.poultryrawmaterialitemid
    WHERE p.poultryrawmaterialpurchaseid = p_lotid AND p.farmid = p_farmid FOR UPDATE OF p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lot not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF NOT public.fnpoultry_ishealthstockcategory(v_p.category) THEN
        RAISE EXCEPTION 'Lot details are kept for medicines, vaccines, supplements and disinfectants only.' USING ERRCODE = 'P0001';
    END IF;
    IF p_expirydate IS NOT NULL AND p_expirydate < v_p.purchasedate::date - 3650 THEN
        RAISE EXCEPTION 'That expiry date looks wrong.' USING ERRCODE = 'P0001';
    END IF;

    -- Metadata only: quantity, cost and value are never touched here.
    UPDATE poultryrawmaterialpurchases p
    SET lotnumber = NULLIF(btrim(p_lotnumber), ''), expirydate = p_expirydate,
        storagelocation = NULLIF(btrim(p_storagelocation), ''), updatedat = (now() at time zone 'utc')
    WHERE p.poultryrawmaterialpurchaseid = p_lotid;

    INSERT INTO poultryrawmateriallotevents (farmid, poultryrawmaterialpurchaseid, eventtype, detail, actor)
    VALUES (p_farmid, p_lotid, 'Details',
            jsonb_build_object('before', jsonb_build_object('lotNumber', v_p.lotnumber, 'expiryDate', v_p.expirydate, 'storageLocation', v_p.storagelocation),
                               'after',  jsonb_build_object('lotNumber', NULLIF(btrim(p_lotnumber), ''), 'expiryDate', p_expirydate, 'storageLocation', NULLIF(btrim(p_storagelocation), ''))),
            p_by);
END $$;

CREATE OR REPLACE FUNCTION public.sppoultrymedication_setlotstatus(p_farmid text, p_lotid integer, p_status text, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_p record;
    v_reason text := NULLIF(btrim(p_reason), '');
BEGIN
    IF p_status NOT IN ('Available', 'Quarantined', 'Recalled') THEN
        RAISE EXCEPTION 'A lot can be set to Available, Quarantined or Recalled. Disposal is recorded with Dispose.' USING ERRCODE = 'P0001';
    END IF;
    SELECT p.*, i.category INTO v_p
    FROM poultryrawmaterialpurchases p
    JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = p.poultryrawmaterialitemid
    WHERE p.poultryrawmaterialpurchaseid = p_lotid AND p.farmid = p_farmid FOR UPDATE OF p;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lot not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF NOT public.fnpoultry_ishealthstockcategory(v_p.category) THEN
        RAISE EXCEPTION 'Lot status is kept for medicines, vaccines, supplements and disinfectants only.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.lotstatus = 'Disposed' THEN
        RAISE EXCEPTION 'This lot has been disposed of. Reverse the disposal on Stock Movements to bring it back.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.lotstatus = p_status THEN
        RAISE EXCEPTION 'This lot is already %.', lower(p_status) USING ERRCODE = 'P0001';
    END IF;
    IF p_status <> 'Available' AND v_reason IS NULL THEN
        RAISE EXCEPTION 'Say why this lot is %.', lower(p_status) USING ERRCODE = 'P0001';
    END IF;

    UPDATE poultryrawmaterialpurchases p
    SET lotstatus = p_status, lotstatusreason = v_reason, lotstatusby = p_by,
        lotstatusat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE p.poultryrawmaterialpurchaseid = p_lotid;

    INSERT INTO poultryrawmateriallotevents (farmid, poultryrawmaterialpurchaseid, eventtype, fromstatus, tostatus, reason, actor)
    VALUES (p_farmid, p_lotid, 'Status', v_p.lotstatus, p_status, v_reason, p_by);
END $$;

-- ---------------------------------------------------------------------------
-- 8. Disposing of part of a lot.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS poultrymedicationlotdisposals (
    poultrymedicationlotdisposalid serial PRIMARY KEY,
    farmid               text    NOT NULL,
    movementid           integer NOT NULL UNIQUE,          -- poultrymanualstockmovements
    poultryrawmaterialpurchaseid integer NOT NULL REFERENCES poultryrawmaterialpurchases (poultryrawmaterialpurchaseid),
    poultryrawmaterialitemid     integer NOT NULL,
    disposalkind         text    NOT NULL,
    quantity             numeric(18,4) NOT NULL CHECK (quantity > 0),   -- production units
    purchasequantity     numeric(18,8) NOT NULL,                        -- what came off the lot
    value                numeric(14,2) NOT NULL DEFAULT 0,              -- at lot cost
    deferredcost         numeric(14,2) NOT NULL DEFAULT 0,              -- recognised now
    statusbefore         text    NOT NULL,
    disposeddate         date    NOT NULL,
    createdby            text,
    createdatutc         timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    reversedatutc        timestamp
);
CREATE INDEX IF NOT EXISTS ix_poultrymedlotdisposals_farm ON poultrymedicationlotdisposals (farmid, disposeddate);

-- What the farmer picks, and the Stock Movements reason it posts under.
CREATE OR REPLACE FUNCTION public.fnpoultrymedication_disposalkinds()
RETURNS TABLE (kind text, movementreason text) LANGUAGE sql IMMUTABLE AS $$
    VALUES ('Expired', 'Disposal'),
           ('Damaged or broken', 'Damage'),
           ('Spoiled in storage', 'Damage'),
           ('Cold-chain failure', 'Damage'),
           ('Unusable after mixing', 'Disposal'),
           ('Lost', 'Loss'),
           ('Other', 'Other');
$$;

CREATE OR REPLACE FUNCTION public.sppoultrymedication_disposelot(
    p_farmid text, p_lotid integer, p_quantity numeric, p_kind text, p_note text,
    p_date date, p_requestkey text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_p       record;
    v_reason  text;
    v_mult    numeric;
    v_avail   numeric;
    v_mv      jsonb;
    v_mvid    integer;
    v_pq      numeric;
    v_def     numeric(14,2);
    v_value   numeric(14,2);
    v_date    date := COALESCE(p_date, public.fncompany_businessdate(p_farmid));
    v_label   text;
BEGIN
    IF p_by IS NULL OR btrim(p_by) = '' THEN RAISE EXCEPTION 'The person recording is required.'; END IF;
    IF COALESCE(p_quantity, 0) <= 0 THEN RAISE EXCEPTION 'Enter the quantity being disposed of.' USING ERRCODE = 'P0001'; END IF;
    SELECT k.movementreason INTO v_reason FROM public.fnpoultrymedication_disposalkinds() k WHERE k.kind = p_kind;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Choose why the stock is being disposed of.' USING ERRCODE = 'P0001'; END IF;
    IF p_kind = 'Other' AND NULLIF(btrim(p_note), '') IS NULL THEN
        RAISE EXCEPTION 'Say what happened to the stock.' USING ERRCODE = 'P0001';
    END IF;

    -- Same request twice: hand back the first result.
    IF NULLIF(btrim(COALESCE(p_requestkey, '')), '') IS NOT NULL THEN
        SELECT m.movementid INTO v_mvid FROM poultrymanualstockmovements m
        WHERE m.farmid = p_farmid AND m.requestkey = btrim(p_requestkey);
        IF v_mvid IS NOT NULL THEN
            RETURN jsonb_build_object('movementId', v_mvid, 'repeated', TRUE);
        END IF;
    END IF;

    SELECT p.poultryrawmaterialitemid INTO v_p FROM poultryrawmaterialpurchases p
    WHERE p.poultryrawmaterialpurchaseid = p_lotid AND p.farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Lot not found for this company.' USING ERRCODE = 'P0001'; END IF;
    -- Serialise with every other draw of this medicine (campaigns, administrations).
    PERFORM pg_advisory_xact_lock(hashtext('poultry-medication:' || p_farmid || ':' || v_p.poultryrawmaterialitemid::text));

    SELECT p.*, i.itemname, i.category INTO v_p
    FROM poultryrawmaterialpurchases p
    JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = p.poultryrawmaterialitemid
    WHERE p.poultryrawmaterialpurchaseid = p_lotid AND p.farmid = p_farmid FOR UPDATE OF p;
    IF NOT public.fnpoultry_ishealthstockcategory(v_p.category) THEN
        RAISE EXCEPTION 'Only medicine, vaccine, supplement and disinfectant lots are disposed of here.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.reversedat IS NOT NULL THEN RAISE EXCEPTION 'This purchase was reversed.' USING ERRCODE = 'P0001'; END IF;
    IF v_date < v_p.purchasedate::date THEN
        RAISE EXCEPTION 'The lot was only received on %.', v_p.purchasedate::date USING ERRCODE = 'P0001';
    END IF;

    v_mult  := COALESCE(NULLIF(v_p.productionunitsperpurchaseunit, 0), 1);
    v_avail := v_p.remainingquantity * v_mult;
    IF p_quantity > v_avail + 0.0005 THEN
        RAISE EXCEPTION 'This lot has only % % left.', trim_scale(round(v_avail, 4)), COALESCE(v_p.productionunit, '') USING ERRCODE = 'P0003';
    END IF;

    v_pq  := LEAST(p_quantity / v_mult, v_p.remainingquantity);
    v_def := CASE WHEN p_quantity >= v_avail - 0.0005 THEN v_p.deferredremainingcost
                  ELSE ROUND(v_p.deferredremainingcost * p_quantity / NULLIF(v_avail, 0), 2) END;
    v_value := ROUND(v_pq * v_p.unitcost, 2);
    v_label := p_kind || COALESCE(' - ' || NULLIF(btrim(p_note), ''), '')
               || ' (lot ' || COALESCE(v_p.lotnumber, '#' || p_lotid::text) || ')';

    -- The existing Stock Movements post: on-hand, movement number, history.
    v_mv := public.sppoultrymanualmovement_post(
        p_farmid, NULL, v_p.poultryrawmaterialitemid, 'Decrease', p_quantity,
        v_p.unitcost / v_mult, NULL, NULL, v_date, v_reason, NULL, v_label,
        NULLIF(btrim(COALESCE(p_requestkey, '')), ''), p_by);
    v_mvid := (v_mv->>'movementId')::int;

    -- ...and the lot itself, which the movement alone would not touch.
    UPDATE poultryrawmaterialpurchases p
    SET remainingquantity     = GREATEST(p.remainingquantity - v_pq, 0),
        deferredremainingcost = GREATEST(p.deferredremainingcost - v_def, 0),
        lotstatus = CASE WHEN p.remainingquantity - v_pq <= 0.0005 THEN 'Disposed' ELSE p.lotstatus END,
        lotstatusreason = CASE WHEN p.remainingquantity - v_pq <= 0.0005 THEN v_label ELSE p.lotstatusreason END,
        lotstatusby = CASE WHEN p.remainingquantity - v_pq <= 0.0005 THEN p_by ELSE p.lotstatusby END,
        lotstatusat = CASE WHEN p.remainingquantity - v_pq <= 0.0005 THEN (now() at time zone 'utc') ELSE p.lotstatusat END,
        updatedat = (now() at time zone 'utc')
    WHERE p.poultryrawmaterialpurchaseid = p_lotid;

    INSERT INTO poultrymedicationlotdisposals (farmid, movementid, poultryrawmaterialpurchaseid, poultryrawmaterialitemid,
        disposalkind, quantity, purchasequantity, value, deferredcost, statusbefore, disposeddate, createdby)
    VALUES (p_farmid, v_mvid, p_lotid, v_p.poultryrawmaterialitemid, p_kind, p_quantity, v_pq, v_value, v_def,
            v_p.lotstatus, v_date, p_by);

    INSERT INTO poultryrawmateriallotevents (farmid, poultryrawmaterialpurchaseid, eventtype, fromstatus, tostatus, detail, reason, actor)
    VALUES (p_farmid, p_lotid, 'Disposal', v_p.lotstatus,
            CASE WHEN v_p.remainingquantity - v_pq <= 0.0005 THEN 'Disposed' ELSE v_p.lotstatus END,
            jsonb_build_object('movementId', v_mvid, 'movementNo', v_mv->>'movementNo', 'quantity', p_quantity, 'value', v_value),
            v_label, p_by);

    -- A lot expensed at purchase has nothing left to recognise; a deferred one
    -- is expensed now, once, for exactly the share that left. It is booked as
    -- medication consumption so every P&L / financial-activity reader already
    -- knows it; sourceid is MINUS the movement id so it can never collide with
    -- a production record id (the consumption rows' sourceid).
    PERFORM public.sppoultryconsumption_recognise(
        p_farmid, 'PoultryMedicationConsumption', -v_mvid, 'Medication', v_def, v_date::timestamp,
        'Medicine written off: ' || v_p.itemname || ' - ' || v_label || ' (' || (v_mv->>'movementNo') || ')', p_by);

    RETURN v_mv || jsonb_build_object('lotId', p_lotid, 'value', v_value, 'deferredRecognised', v_def);
END $$;

-- Reversing the movement on Stock Movements gives the lot its stock back.
CREATE OR REPLACE FUNCTION public.fnpoultrymedication_ondisposalreversed() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    d record;
BEGIN
    SELECT * INTO d FROM poultrymedicationlotdisposals x
    WHERE x.movementid = NEW.movementid AND x.reversedatutc IS NULL FOR UPDATE;
    IF NOT FOUND THEN RETURN NEW; END IF;

    UPDATE poultryrawmaterialpurchases p
    SET remainingquantity     = p.remainingquantity + d.purchasequantity,
        deferredremainingcost = LEAST(p.deferredremainingcost + d.deferredcost, p.deferredtotalcost),
        lotstatus = CASE WHEN p.lotstatus = 'Disposed' THEN d.statusbefore ELSE p.lotstatus END,
        updatedat = (now() at time zone 'utc')
    WHERE p.poultryrawmaterialpurchaseid = d.poultryrawmaterialpurchaseid;

    UPDATE poultrymedicationlotdisposals x SET reversedatutc = (now() at time zone 'utc')
    WHERE x.poultrymedicationlotdisposalid = d.poultrymedicationlotdisposalid;

    INSERT INTO poultryrawmateriallotevents (farmid, poultryrawmaterialpurchaseid, eventtype, tostatus, detail, reason, actor)
    VALUES (NEW.farmid, d.poultryrawmaterialpurchaseid, 'DisposalReversed', d.statusbefore,
            jsonb_build_object('movementId', NEW.movementid, 'quantity', d.quantity), NEW.reversalreason, NEW.reversedby);

    PERFORM public.sppoultryconsumption_unrecognise(
        NEW.farmid, 'PoultryMedicationConsumption', -NEW.movementid, 'Medication',
        'Reversal of medicine write-off (' || NEW.movementno || ')', NEW.reversedby);
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_poultrymedication_disposalreversed ON poultrymanualstockmovements;
CREATE TRIGGER trg_poultrymedication_disposalreversed
    AFTER UPDATE OF status ON poultrymanualstockmovements
    FOR EACH ROW WHEN (OLD.status = 'Posted' AND NEW.status = 'Reversed')
    EXECUTE FUNCTION public.fnpoultrymedication_ondisposalreversed();

COMMIT;
