-- 701: Generic Advanced Inventory Tracking — foundation.
--
-- Three tracking methods on one engine:
--   Quantity  today's behaviour, untouched (the cost engine takes its old path).
--   Batch     stock is held in physical batches (genericinventorybatches).
--   Serial    every physical item is a unit (genericinventoryunits).
--
-- The cost layers stay the single source of truth. For a tracked product every
-- layer belongs to a batch or a unit (genericbatchid / genericunitid), so
--   batch on hand  = SUM(layer.remainingquantity) of that batch
--   unit owned     = the unit has a layer with remainingquantity > 0
--   product stock  = SUM over all layers  (= genericproducts.currentstock)
-- A physical batch is not a cost layer: one batch can hold many layers (one per
-- acquisition), and one purchase line can feed many batches.
--
-- A writer tells the engine WHICH batch / unit a movement touches through
-- genericstockmovements.trackingdetail (jsonb array, same INSERT):
--   [{"batchId":1,"quantity":100,"cost":500.00}, {"unitId":7,"quantity":1,"cost":110000}]
-- "cost" (total for the row) is read on stock-in only.
-- Rules for a tracked product (spgenericcost_processmovement → fngenericcost_processtracked):
--   in  + detail     one layer per row, at the row's cost
--   in  no detail    must be an exact restore of earlier draws (reversal / return / put-back)
--   out + detail     draws exactly those batches / units (Serial: Specific Identification)
--   out no detail    must retire the layers its own source created (purchase / production reversal)
-- Anything else raises TrackingRequired, so no old workflow can bypass tracking.
-- Every effect is written to genericstockmovementtracking (derived, for history).
--
-- No BEGIN/COMMIT (RunMigration wraps the file). Safe to run twice.

-- ─── 1. product configuration ───────────────────────────────────────────────
ALTER TABLE genericproducts ADD COLUMN IF NOT EXISTS trackingmethod text NOT NULL DEFAULT 'Quantity';
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericproducts_trackingmethod') THEN
        ALTER TABLE genericproducts ADD CONSTRAINT ck_genericproducts_trackingmethod
            CHECK (trackingmethod IN ('Quantity', 'Batch', 'Serial'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS genericproducttracking (
    genericproductid   integer PRIMARY KEY REFERENCES genericproducts(genericproductid),
    farmid             text    NOT NULL,
    -- batch / lot
    requirelotnumber   boolean NOT NULL DEFAULT false,
    requiremfgdate     boolean NOT NULL DEFAULT false,
    requireexpiry      boolean NOT NULL DEFAULT false,
    pickmethod         text    NOT NULL DEFAULT 'FEFO' CHECK (pickmethod IN ('FIFO', 'FEFO', 'Manual')),
    expirywarndays     integer NOT NULL DEFAULT 30 CHECK (expirywarndays >= 0),
    blockexpiredsales  boolean NOT NULL DEFAULT true,
    -- serialized
    identifierkey      text    NOT NULL DEFAULT 'serial',
    identifierlabel    text    NOT NULL DEFAULT 'Serial number',
    identifierscope    text    NOT NULL DEFAULT 'Product' CHECK (identifierscope IN ('Product', 'Company')),
    extraidentifiers   jsonb   NOT NULL DEFAULT '[]'::jsonb,   -- [{key,label,unique:true|false}]
    updatedby          text,
    updatedat          timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);

CREATE TABLE IF NOT EXISTS genericproducttrackinghistory (
    genericproducttrackinghistoryid serial PRIMARY KEY,
    farmid           text    NOT NULL,
    genericproductid integer NOT NULL REFERENCES genericproducts(genericproductid),
    oldmethod        text    NOT NULL,
    newmethod        text    NOT NULL,
    reason           text,
    conversion       jsonb,              -- what a conversion mapped (710)
    changedby        text,
    changedat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericproducttrackinghistory_product ON genericproducttrackinghistory (farmid, genericproductid);

-- ─── 2. physical identities ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS genericinventorybatches (
    genericinventorybatchid serial PRIMARY KEY,
    farmid           text    NOT NULL,
    genericproductid integer NOT NULL REFERENCES genericproducts(genericproductid),
    internalref      text    NOT NULL,            -- always present, B0001…
    lotnumber        text,                        -- manufacturer / supplier batch or lot number
    manufacturer     text,
    mfgdate          date,
    expirydate       date,
    status           text    NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Blocked')),
    blockreason      text,
    blockedby        text,
    blockedat        timestamp,
    sourcetype       text    NOT NULL DEFAULT 'Manual',   -- Purchase, Opening, Adjustment, Production, Conversion, Pharmacy
    sourceid         integer,
    ispretracking    boolean NOT NULL DEFAULT false,      -- stock that existed before tracking, no real batch known
    legacybatchid    integer,                             -- genericproductbatches row it was absorbed from (703)
    qtyonhand        numeric(18,6) NOT NULL DEFAULT 0,    -- cache of SUM(layers.remainingquantity)
    notes            text,
    createdby        text,
    createdat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventorybatches_ref ON genericinventorybatches (farmid, genericproductid, internalref);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventorybatches_lot ON genericinventorybatches
    (farmid, genericproductid, lower(COALESCE(manufacturer, '')), lower(lotnumber)) WHERE lotnumber IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericinventorybatches_product ON genericinventorybatches (farmid, genericproductid);
CREATE INDEX IF NOT EXISTS ix_genericinventorybatches_expiry ON genericinventorybatches (farmid, expirydate) WHERE qtyonhand > 0;

CREATE TABLE IF NOT EXISTS genericinventorybatchevents (
    genericinventorybatcheventid serial PRIMARY KEY,
    farmid      text    NOT NULL,
    genericinventorybatchid integer NOT NULL REFERENCES genericinventorybatches(genericinventorybatchid),
    action      text    NOT NULL,          -- Created, Edited, Blocked, Released
    reason      text,
    details     jsonb,
    createdby   text,
    createdat   timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericinventorybatchevents_batch ON genericinventorybatchevents (genericinventorybatchid);

CREATE TABLE IF NOT EXISTS genericinventoryunits (
    genericinventoryunitid serial PRIMARY KEY,
    farmid           text    NOT NULL,
    genericproductid integer NOT NULL REFERENCES genericproducts(genericproductid),
    identifierkey    text    NOT NULL,
    identifiervalue  text    NOT NULL,            -- primary identifier as entered
    internalref      text,                        -- internal stock number
    condition        text,
    notes            text,
    images           jsonb   NOT NULL DEFAULT '[]'::jsonb,
    -- separate state dimensions, never one overloaded status
    ownership        text    NOT NULL DEFAULT 'NotOwned' CHECK (ownership IN ('Owned', 'NotOwned')),
    physical         text    NOT NULL DEFAULT 'InStock'  CHECK (physical IN ('InStock', 'InTransit', 'Loaded', 'Gone')),
    availability     text    NOT NULL DEFAULT 'Available' CHECK (availability IN ('Available', 'Reserved', 'Unavailable')),
    disposition      text    NOT NULL DEFAULT 'None',  -- None, Sold, Consumed, Damaged, Lost, Expired, Removed, ReturnedToSupplier, Reversed
    unavailablereason text,
    currentlayerid   integer,
    lastmovementid   integer,
    acquisitioncount integer NOT NULL DEFAULT 0,
    createdby        text,
    createdat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericinventoryunits_product ON genericinventoryunits (farmid, genericproductid, ownership);

CREATE TABLE IF NOT EXISTS genericinventoryunitidentifiers (
    genericinventoryunitidentifierid serial PRIMARY KEY,
    farmid           text    NOT NULL,
    genericinventoryunitid integer NOT NULL REFERENCES genericinventoryunits(genericinventoryunitid),
    genericproductid integer NOT NULL,
    idkey            text    NOT NULL,
    idlabel          text,
    idvalue          text    NOT NULL,
    normvalue        text    NOT NULL,
    isprimary        boolean NOT NULL DEFAULT false,
    uniquescope      text    CHECK (uniquescope IN ('Product', 'Company'))   -- NULL = descriptive only
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventoryunitid_unitkey ON genericinventoryunitidentifiers (genericinventoryunitid, idkey);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventoryunitid_product ON genericinventoryunitidentifiers
    (farmid, genericproductid, idkey, normvalue) WHERE uniquescope = 'Product';
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventoryunitid_company ON genericinventoryunitidentifiers
    (farmid, idkey, normvalue) WHERE uniquescope = 'Company';
CREATE INDEX IF NOT EXISTS ix_genericinventoryunitid_search ON genericinventoryunitidentifiers (farmid, normvalue);

CREATE TABLE IF NOT EXISTS genericinventoryidentifiercorrections (
    genericinventoryidentifiercorrectionid serial PRIMARY KEY,
    farmid      text    NOT NULL,
    genericinventoryunitid integer NOT NULL REFERENCES genericinventoryunits(genericinventoryunitid),
    idkey       text    NOT NULL,
    oldvalue    text,
    newvalue    text    NOT NULL,
    reason      text    NOT NULL,
    changedby   text,
    changedat   timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);

-- ─── 3. layers and movements learn their batch / unit ───────────────────────
ALTER TABLE genericcostlayers ADD COLUMN IF NOT EXISTS genericbatchid integer REFERENCES genericinventorybatches(genericinventorybatchid);
ALTER TABLE genericcostlayers ADD COLUMN IF NOT EXISTS genericunitid  integer REFERENCES genericinventoryunits(genericinventoryunitid);
ALTER TABLE genericcostlayers ADD COLUMN IF NOT EXISTS sourcerow      integer NOT NULL DEFAULT 0;
DROP INDEX IF EXISTS ux_genericcostlayers_sourcemovement;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcostlayers_sourcemovementrow ON genericcostlayers (sourcemovementid, sourcerow)
    WHERE splitfromlayerid IS NULL;
CREATE INDEX IF NOT EXISTS ix_genericcostlayers_batch ON genericcostlayers (genericbatchid) WHERE genericbatchid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericcostlayers_unit  ON genericcostlayers (genericunitid)  WHERE genericunitid IS NOT NULL;

ALTER TABLE genericstockmovements ADD COLUMN IF NOT EXISTS trackingdetail jsonb;
ALTER TABLE genericstockmovements ADD COLUMN IF NOT EXISTS trackingmethod text;

CREATE TABLE IF NOT EXISTS genericstockmovementtracking (
    genericstockmovementtrackingid bigserial PRIMARY KEY,
    farmid           text    NOT NULL,
    genericstockmovementid integer NOT NULL,
    genericproductid integer NOT NULL,
    genericbatchid   integer,
    genericunitid    integer,
    genericcostlayerid integer,
    kind             text    NOT NULL,     -- In, Restore, Draw, Retire, Split
    quantity         numeric(18,6) NOT NULL,   -- signed: + in, - out
    cost             numeric(14,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_gsmt_movement ON genericstockmovementtracking (genericstockmovementid);
CREATE INDEX IF NOT EXISTS ix_gsmt_batch ON genericstockmovementtracking (genericbatchid) WHERE genericbatchid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_gsmt_unit  ON genericstockmovementtracking (genericunitid)  WHERE genericunitid IS NOT NULL;

-- the tracking method in force when the document was posted (history is never reinterpreted)
ALTER TABLE genericpurchaseitems ADD COLUMN IF NOT EXISTS trackingmethod text;
ALTER TABLE genericsaleitems     ADD COLUMN IF NOT EXISTS trackingmethod text;

-- ─── 4. helpers ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fngenericinventory_method(p_farmid text, p_productid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT p.trackingmethod FROM genericproducts p
                     WHERE p.genericproductid = p_productid AND p.farmid = p_farmid), 'Quantity');
$$;

CREATE OR REPLACE FUNCTION public.fngenericinventory_norm(p_value text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT upper(regexp_replace(btrim(COALESCE(p_value, '')), '\s+', '', 'g'));
$$;

CREATE OR REPLACE FUNCTION public.fngenericinventory_settings(p_farmid text, p_productid integer)
RETURNS genericproducttracking LANGUAGE plpgsql STABLE AS $$
DECLARE s genericproducttracking;
BEGIN
    SELECT * INTO s FROM genericproducttracking t WHERE t.genericproductid = p_productid AND t.farmid = p_farmid;
    IF NOT FOUND THEN
        s.genericproductid := p_productid; s.farmid := p_farmid;
        s.requirelotnumber := false; s.requiremfgdate := false; s.requireexpiry := false;
        s.pickmethod := 'FEFO'; s.expirywarndays := 30; s.blockexpiredsales := true;
        s.identifierkey := 'serial'; s.identifierlabel := 'Serial number'; s.identifierscope := 'Product';
        s.extraidentifiers := '[]'::jsonb;
    END IF;
    RETURN s;
END $$;

-- a readable name for a batch / unit in messages
CREATE OR REPLACE FUNCTION public.fngenericinventory_batchlabel(p_batchid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE('batch ' || b.lotnumber, 'batch ' || b.internalref)
    FROM genericinventorybatches b WHERE b.genericinventorybatchid = p_batchid;
$$;
CREATE OR REPLACE FUNCTION public.fngenericinventory_unitlabel(p_unitid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE(t.identifierlabel, u.identifierkey) || ' ' || u.identifiervalue
    FROM genericinventoryunits u
    LEFT JOIN genericproducttracking t ON t.genericproductid = u.genericproductid
    WHERE u.genericinventoryunitid = p_unitid;
$$;

CREATE OR REPLACE FUNCTION public.fngenericinventory_nextbatchref(p_farmid text, p_productid integer)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericbatchref:' || p_farmid || ':' || p_productid));
    SELECT COALESCE(MAX(NULLIF(substring(b.internalref FROM '^B([0-9]+)$'), '')::integer), 0) + 1 INTO v_n
    FROM genericinventorybatches b WHERE b.farmid = p_farmid AND b.genericproductid = p_productid;
    RETURN 'B' || lpad(v_n::text, 4, '0');
END $$;

-- Find or create a physical batch from a spec:
--   {"batchId":12}                                     an existing batch
--   {"lotNumber":"B002","manufacturer":"..","mfgDate":"2026-03-01","expiryDate":"2027-03-01","notes":".."}
-- An existing lot number is reused only when its dates agree (one physical batch, many acquisitions).
CREATE OR REPLACE FUNCTION public.fngenericinventory_ensurebatch(
    p_farmid text, p_productid integer, p_spec jsonb, p_by text, p_sourcetype text, p_sourceid integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    s      genericproducttracking := public.fngenericinventory_settings(p_farmid, p_productid);
    v_id   integer;
    v_lot  text := NULLIF(btrim(p_spec->>'lotNumber'), '');
    v_man  text := NULLIF(btrim(p_spec->>'manufacturer'), '');
    v_mfg  date := NULLIF(p_spec->>'mfgDate', '')::date;
    v_exp  date := NULLIF(p_spec->>'expiryDate', '')::date;
    b      genericinventorybatches%ROWTYPE;
BEGIN
    IF NULLIF(p_spec->>'batchId', '') IS NOT NULL THEN
        SELECT * INTO b FROM genericinventorybatches x
        WHERE x.genericinventorybatchid = (p_spec->>'batchId')::integer AND x.farmid = p_farmid AND x.genericproductid = p_productid;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'TrackingInvalid: Batch #% does not belong to this item.', p_spec->>'batchId' USING ERRCODE = 'P0001';
        END IF;
        RETURN b.genericinventorybatchid;
    END IF;

    IF v_lot IS NOT NULL THEN
        SELECT * INTO b FROM genericinventorybatches x
        WHERE x.farmid = p_farmid AND x.genericproductid = p_productid
          AND lower(x.lotnumber) = lower(v_lot) AND lower(COALESCE(x.manufacturer, '')) = lower(COALESCE(v_man, ''));
        IF FOUND THEN
            IF (v_exp IS NOT NULL AND b.expirydate IS NOT NULL AND v_exp <> b.expirydate)
               OR (v_mfg IS NOT NULL AND b.mfgdate IS NOT NULL AND v_mfg <> b.mfgdate) THEN
                RAISE EXCEPTION 'TrackingInvalid: Batch % already exists with %, not the dates entered. Use the existing batch or a different batch number.',
                    v_lot, concat_ws(', ', 'made ' || to_char(b.mfgdate, 'DD Mon YYYY'), 'expiring ' || to_char(b.expirydate, 'DD Mon YYYY'))
                    USING ERRCODE = 'P0001';
            END IF;
            -- fill dates the first acquisition did not know
            UPDATE genericinventorybatches SET expirydate = COALESCE(expirydate, v_exp), mfgdate = COALESCE(mfgdate, v_mfg),
                   updatedat = (now() AT TIME ZONE 'utc')
            WHERE genericinventorybatchid = b.genericinventorybatchid AND (expirydate IS NULL OR mfgdate IS NULL);
            RETURN b.genericinventorybatchid;
        END IF;
    END IF;

    IF s.requirelotnumber AND v_lot IS NULL THEN
        RAISE EXCEPTION 'TrackingIncomplete: This item needs a batch / lot number for every batch.' USING ERRCODE = 'P0001';
    END IF;
    IF s.requiremfgdate AND v_mfg IS NULL THEN
        RAISE EXCEPTION 'TrackingIncomplete: This item needs a manufacturing date for every batch.' USING ERRCODE = 'P0001';
    END IF;
    IF s.requireexpiry AND v_exp IS NULL THEN
        RAISE EXCEPTION 'TrackingIncomplete: This item needs an expiry date for every batch.' USING ERRCODE = 'P0001';
    END IF;
    IF v_mfg IS NOT NULL AND v_exp IS NOT NULL AND v_exp < v_mfg THEN
        RAISE EXCEPTION 'TrackingInvalid: Batch % expires before it was made.', COALESCE(v_lot, '(new)') USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO genericinventorybatches (farmid, genericproductid, internalref, lotnumber, manufacturer, mfgdate, expirydate,
                                         sourcetype, sourceid, notes, createdby)
    VALUES (p_farmid, p_productid, public.fngenericinventory_nextbatchref(p_farmid, p_productid), v_lot, v_man, v_mfg, v_exp,
            COALESCE(p_sourcetype, 'Manual'), p_sourceid, NULLIF(btrim(p_spec->>'notes'), ''), p_by)
    RETURNING genericinventorybatchid INTO v_id;
    INSERT INTO genericinventorybatchevents (farmid, genericinventorybatchid, action, details, createdby)
    VALUES (p_farmid, v_id, 'Created', jsonb_build_object('source', p_sourcetype, 'sourceId', p_sourceid), p_by);
    RETURN v_id;
END $$;

-- Find or create a serialized unit from a spec:
--   {"unitId":7}                                    an existing unit
--   {"identifier":"JTDBR32E…", "identifiers":{"imei2":"…"}, "internalRef":"..", "condition":"..", "notes":".."}
-- A unit that exists and is NOT owned is reused (the same item bought back: a new
-- acquisition on the same identity). One that is owned raises DuplicateUnit.
CREATE OR REPLACE FUNCTION public.fngenericinventory_ensureunit(
    p_farmid text, p_productid integer, p_spec jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    s       genericproducttracking := public.fngenericinventory_settings(p_farmid, p_productid);
    v_id    integer;
    v_val   text := NULLIF(btrim(p_spec->>'identifier'), '');
    v_norm  text;
    u       genericinventoryunits%ROWTYPE;
    v_x     record;
    v_def   jsonb;
    v_xval  text;
BEGIN
    IF NULLIF(p_spec->>'unitId', '') IS NOT NULL THEN
        SELECT * INTO u FROM genericinventoryunits x
        WHERE x.genericinventoryunitid = (p_spec->>'unitId')::integer AND x.farmid = p_farmid AND x.genericproductid = p_productid
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'TrackingInvalid: Item #% does not belong to this product.', p_spec->>'unitId' USING ERRCODE = 'P0001';
        END IF;
        RETURN u.genericinventoryunitid;
    END IF;
    IF v_val IS NULL THEN
        RAISE EXCEPTION 'TrackingIncomplete: Every item needs its % entered.', lower(s.identifierlabel) USING ERRCODE = 'P0001';
    END IF;
    v_norm := public.fngenericinventory_norm(v_val);

    SELECT u2.* INTO u FROM genericinventoryunitidentifiers i
    JOIN genericinventoryunits u2 ON u2.genericinventoryunitid = i.genericinventoryunitid
    WHERE i.farmid = p_farmid AND i.idkey = s.identifierkey AND i.normvalue = v_norm
      AND (i.uniquescope = 'Company' OR i.genericproductid = p_productid)
    ORDER BY (i.genericproductid = p_productid) DESC LIMIT 1
    FOR UPDATE OF u2;
    IF FOUND THEN
        IF u.genericproductid <> p_productid THEN
            RAISE EXCEPTION 'DuplicateUnit: % % is already recorded on another item.', s.identifierlabel, v_val USING ERRCODE = 'P0001';
        END IF;
        IF u.ownership = 'Owned' OR u.physical = 'Loaded' THEN
            RAISE EXCEPTION 'DuplicateUnit: % % is already in stock. The same item cannot be in stock twice.', s.identifierlabel, v_val
                USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericinventoryunits
        SET internalref = COALESCE(NULLIF(btrim(p_spec->>'internalRef'), ''), internalref),
            condition   = COALESCE(NULLIF(btrim(p_spec->>'condition'), ''), condition),
            notes       = COALESCE(NULLIF(btrim(p_spec->>'notes'), ''), notes),
            updatedat   = (now() AT TIME ZONE 'utc')
        WHERE genericinventoryunitid = u.genericinventoryunitid;
        RETURN u.genericinventoryunitid;
    END IF;

    INSERT INTO genericinventoryunits (farmid, genericproductid, identifierkey, identifiervalue, internalref, condition, notes, createdby)
    VALUES (p_farmid, p_productid, s.identifierkey, v_val, NULLIF(btrim(p_spec->>'internalRef'), ''),
            NULLIF(btrim(p_spec->>'condition'), ''), NULLIF(btrim(p_spec->>'notes'), ''), p_by)
    RETURNING genericinventoryunitid INTO v_id;
    INSERT INTO genericinventoryunitidentifiers (farmid, genericinventoryunitid, genericproductid, idkey, idlabel, idvalue, normvalue, isprimary, uniquescope)
    VALUES (p_farmid, v_id, p_productid, s.identifierkey, s.identifierlabel, v_val, v_norm, true, s.identifierscope);

    -- additional identifiers (IMEI 2, registration number, …)
    FOR v_x IN SELECT key, value FROM jsonb_each_text(COALESCE(p_spec->'identifiers', '{}'::jsonb)) LOOP
        v_xval := NULLIF(btrim(v_x.value), '');
        CONTINUE WHEN v_xval IS NULL OR v_x.key = s.identifierkey;
        SELECT d INTO v_def FROM jsonb_array_elements(s.extraidentifiers) d WHERE d->>'key' = v_x.key LIMIT 1;
        BEGIN
            INSERT INTO genericinventoryunitidentifiers (farmid, genericinventoryunitid, genericproductid, idkey, idlabel, idvalue, normvalue, isprimary, uniquescope)
            VALUES (p_farmid, v_id, p_productid, v_x.key, COALESCE(v_def->>'label', v_x.key), v_xval,
                    public.fngenericinventory_norm(v_xval), false,
                    CASE WHEN COALESCE((v_def->>'unique')::boolean, false) THEN s.identifierscope END);
        EXCEPTION WHEN unique_violation THEN
            RAISE EXCEPTION 'DuplicateUnit: % % is already recorded on another item.', COALESCE(v_def->>'label', v_x.key), v_xval
                USING ERRCODE = 'P0001';
        END;
    END LOOP;
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'DuplicateUnit: % % is already recorded.', s.identifierlabel, v_val USING ERRCODE = 'P0001';
END $$;

-- ─── 5. split pieces keep their identity (transfers, reassignments, conversions) ─
CREATE OR REPLACE FUNCTION public.fngenericcostlayer_identity_trg()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.splitfromlayerid IS NOT NULL AND NEW.genericbatchid IS NULL AND NEW.genericunitid IS NULL THEN
        SELECT l.genericbatchid, l.genericunitid INTO NEW.genericbatchid, NEW.genericunitid
        FROM genericcostlayers l WHERE l.genericcostlayerid = NEW.splitfromlayerid;
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericcostlayers_identity ON genericcostlayers;
CREATE TRIGGER trg_genericcostlayers_identity BEFORE INSERT ON genericcostlayers
    FOR EACH ROW EXECUTE FUNCTION public.fngenericcostlayer_identity_trg();

-- movement snapshot of the product's tracking method
CREATE OR REPLACE FUNCTION public.fngenericstockmovement_trackingmethod_trg()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.trackingmethod IS NULL THEN
        NEW.trackingmethod := public.fngenericinventory_method(NEW.farmid, NEW.genericproductid);
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericstockmovement_trackingmethod ON genericstockmovements;
CREATE TRIGGER trg_genericstockmovement_trackingmethod BEFORE INSERT ON genericstockmovements
    FOR EACH ROW EXECUTE FUNCTION public.fngenericstockmovement_trackingmethod_trg();

-- ─── 6. the tracked engine ──────────────────────────────────────────────────
-- one layer for one tracking row, at the row's exact cost
CREATE OR REPLACE FUNCTION public.fngenericcost_addlayertracked(
    p_m genericstockmovements, p_qty numeric, p_total numeric, p_batchid integer, p_unitid integer, p_row integer, p_backfill boolean)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_p        record;
    v_c        record;
    v_total    numeric;
    v_deferred numeric;
    v_supplier integer;
    v_id       integer;
BEGIN
    SELECT * INTO v_p FROM public.fngenericcost_layerpolicy(p_m);
    IF p_total IS NULL THEN
        SELECT * INTO v_c FROM public.fngenericcost_incost(p_m);
        v_total := ROUND(p_qty * v_c.unitcost, 2);
    ELSE
        v_total := ROUND(p_total, 2);
    END IF;
    IF v_total < 0 THEN
        RAISE EXCEPTION 'TrackingInvalid: A cost cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    v_deferred := ROUND(v_total * v_p.deferredfraction, 2);
    IF p_m.referencetype = 'Purchase' THEN
        SELECT pu.genericsupplierid INTO v_supplier FROM genericpurchases pu
        WHERE pu.genericpurchaseid = p_m.referenceid AND pu.farmid = p_m.farmid;
    END IF;
    INSERT INTO genericcostlayers (farmid, genericproductid, sourcemovementid, sourcetype, referencetype, referenceid,
                                   purchaseid, supplierid, acquisitiondate, originalquantity, remainingquantity,
                                   unitcost, totalcost, remainingcost, costbasis, isbackfilled,
                                   recognitionpolicy, deferredtotalcost, deferredremainingcost, recognitionstamped,
                                   genericbatchid, genericunitid, sourcerow)
    VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
            CASE WHEN p_m.referencetype = 'Purchase' THEN p_m.referenceid END, v_supplier, p_m.movementdate,
            p_qty, p_qty, ROUND(v_total / p_qty, 6), v_total, v_total,
            CASE WHEN v_total > 0 THEN 'Movement' ELSE 'Zero' END, p_backfill,
            v_p.policy, v_deferred, v_deferred, true, p_batchid, p_unitid, p_row)
    RETURNING genericcostlayerid INTO v_id;
    RETURN v_id;
END $$;

-- Draw p_qty from exactly one batch or one unit, inside the movement's scope.
-- Serial: Specific Identification (the unit's own layer). Batch: the batch's own
-- layers, ordered by the item's costing method (FIFO / LIFO / HIFO).
CREATE OR REPLACE FUNCTION public.fngenericcost_drawtracked(
    p_m genericstockmovements, p_qty numeric, p_batchid integer, p_unitid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_method text;
    v_left   numeric := p_qty;
    v_l      genericcostlayers%ROWTYPE;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_what   text;
BEGIN
    IF p_unitid IS NOT NULL THEN
        v_method := 'SPECIFIC';
        v_what   := public.fngenericinventory_unitlabel(p_unitid);
    ELSE
        v_method := public.fngenericcost_method(p_m.farmid, p_m.genericproductid);
        IF v_method NOT IN ('FIFO', 'LIFO', 'HIFO') THEN v_method := 'FIFO'; END IF;
        v_what   := public.fngenericinventory_batchlabel(p_batchid);
    END IF;

    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  ((p_unitid IS NOT NULL AND l.genericunitid = p_unitid) OR (p_unitid IS NULL AND l.genericbatchid = p_batchid))
          AND  (p_m.consumescopekind IS NULL
                OR (l.scopekind = p_m.consumescopekind AND l.genericprojectid IS NOT DISTINCT FROM p_m.consumeprojectid)
                OR (p_m.consumefallback AND l.scopekind = 'Unassigned'))
        ORDER  BY (p_m.consumefallback AND l.scopekind = 'Unassigned') ASC,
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
        IF p_m.consumescopekind IS NOT NULL THEN
            RAISE EXCEPTION 'ScopeShort: % has only % of % in %.',
                initcap(v_what), trim(to_char(p_qty - v_left, 'FM999999990.###')), v_what,
                public.fngenericscope_label(p_m.farmid, p_m.consumescopekind, p_m.consumeprojectid) USING ERRCODE = 'P0001';
        END IF;
        RAISE EXCEPTION 'TrackingShort: % has only % in stock, not %.',
            initcap(v_what), trim(to_char(p_qty - v_left, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###'))
            USING ERRCODE = 'P0001';
    END IF;
END $$;

-- movement types that put stock in front of a customer or into use: these may
-- not take blocked / expired batches or unavailable / reserved units.
CREATE OR REPLACE FUNCTION public.fngenericinventory_isrelease(p_m genericstockmovements)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT p_m.movementtype IN ('SaleOut', 'InternalUseOut')
        OR (p_m.movementtype = 'TransferOut' AND p_m.referencetype = 'VehicleLoading');
$$;

-- Hook for reservations (707 replaces this): may this movement take a reserved unit?
CREATE OR REPLACE FUNCTION public.fngenericinventory_reservationallows(p_m genericstockmovements, p_unitid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

-- validate one out-row before drawing it
CREATE OR REPLACE FUNCTION public.fngenericinventory_checkout(p_m genericstockmovements, p_batchid integer, p_unitid integer, p_qty numeric)
RETURNS void LANGUAGE plpgsql AS $$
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
            IF u.availability = 'Reserved' AND NOT public.fngenericinventory_reservationallows(p_m, p_unitid) THEN
                RAISE EXCEPTION 'TrackingReserved: % is reserved for another order.', public.fngenericinventory_unitlabel(p_unitid)
                    USING ERRCODE = 'P0001';
            END IF;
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
END $$;

-- Recompute batch caches and unit states after a movement, and write the derived
-- tracking rows. The cost records are the truth; this only reflects them.
CREATE OR REPLACE FUNCTION public.fngenericinventory_recordtracking(p_m genericstockmovements)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_r     record;
    v_reason text;
    v_disp  text;
BEGIN
    INSERT INTO genericstockmovementtracking (farmid, genericstockmovementid, genericproductid, genericbatchid, genericunitid,
                                              genericcostlayerid, kind, quantity, cost)
    SELECT p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, l.genericbatchid, l.genericunitid,
           l.genericcostlayerid, 'In', l.originalquantity, l.totalcost
    FROM genericcostlayers l WHERE l.sourcemovementid = p_m.genericstockmovementid AND l.splitfromlayerid IS NULL
    UNION ALL
    SELECT p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, l.genericbatchid, l.genericunitid,
           l.genericcostlayerid, 'Restore', r.quantity, r.cost
    FROM genericcostrestorations r JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
    WHERE r.restoringmovementid = p_m.genericstockmovementid
    UNION ALL
    SELECT p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, l.genericbatchid, l.genericunitid,
           l.genericcostlayerid, a.kind, -a.quantity, a.cost
    FROM genericcostallocations a JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    WHERE a.consumermovementid = p_m.genericstockmovementid AND a.kind IN ('Draw', 'Retire');

    -- batch caches
    UPDATE genericinventorybatches b
    SET    qtyonhand = COALESCE((SELECT SUM(l.remainingquantity) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid), 0),
           updatedat = (now() AT TIME ZONE 'utc')
    WHERE  b.genericinventorybatchid IN (SELECT t.genericbatchid FROM genericstockmovementtracking t
                                         WHERE t.genericstockmovementid = p_m.genericstockmovementid AND t.genericbatchid IS NOT NULL);

    -- unit states
    IF p_m.referencetype = 'Adjustment' THEN
        SELECT a.reasoncode INTO v_reason FROM genericstockadjustments a
        WHERE a.genericstockadjustmentid = p_m.referenceid AND a.farmid = p_m.farmid;
    END IF;
    v_disp := CASE
        WHEN p_m.movementtype = 'SaleOut'            THEN 'Sold'
        WHEN p_m.movementtype = 'InternalUseOut'     THEN 'Consumed'
        WHEN p_m.movementtype = 'PurchaseReversal'   THEN 'Reversed'
        WHEN p_m.movementtype = 'SupplierReturnOut'  THEN 'ReturnedToSupplier'
        WHEN p_m.movementtype IN ('AdjustmentOut', 'DamageOut', 'ExpiredOut') THEN
             CASE v_reason WHEN 'Damaged' THEN 'Damaged' WHEN 'Missing' THEN 'Lost' WHEN 'Theft' THEN 'Lost'
                           WHEN 'Expired' THEN 'Expired' ELSE 'Removed' END
        ELSE 'Removed' END;

    FOR v_r IN
        SELECT t.genericunitid AS uid, SUM(t.quantity) AS q
        FROM genericstockmovementtracking t
        WHERE t.genericstockmovementid = p_m.genericstockmovementid AND t.genericunitid IS NOT NULL
        GROUP BY t.genericunitid
    LOOP
        IF v_r.q > 0 THEN
            UPDATE genericinventoryunits u
            SET ownership = 'Owned', physical = 'InStock', disposition = 'None',
                -- stock coming back keeps an Unavailable flag only if a return said so (set by the writer)
                availability = CASE WHEN u.availability = 'Unavailable' AND p_m.movementtype = 'ReturnIn' THEN u.availability
                                    WHEN u.availability = 'Reserved' THEN u.availability ELSE 'Available' END,
                unavailablereason = CASE WHEN u.availability = 'Unavailable' AND p_m.movementtype = 'ReturnIn' THEN u.unavailablereason END,
                acquisitioncount = u.acquisitioncount + CASE WHEN p_m.movementtype IN ('PurchaseIn', 'OpeningStock', 'AdjustmentIn', 'Production')
                                                               AND p_m.reversesmovementid IS NULL AND p_m.restoresmovementid IS NULL
                                                              THEN 1 ELSE 0 END,
                currentlayerid = (SELECT l.genericcostlayerid FROM genericcostlayers l
                                  WHERE l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0
                                  ORDER BY l.genericcostlayerid DESC LIMIT 1),
                lastmovementid = p_m.genericstockmovementid, updatedat = (now() AT TIME ZONE 'utc')
            WHERE u.genericinventoryunitid = v_r.uid;
        ELSIF v_r.q < 0 THEN
            IF p_m.movementtype = 'TransferOut' AND p_m.referencetype = 'VehicleLoading' THEN
                -- loaded on a vehicle: still the company's, not on the shelf
                UPDATE genericinventoryunits u
                SET physical = 'Loaded', lastmovementid = p_m.genericstockmovementid, updatedat = (now() AT TIME ZONE 'utc')
                WHERE u.genericinventoryunitid = v_r.uid;
            ELSE
                UPDATE genericinventoryunits u
                SET ownership = 'NotOwned', physical = 'Gone', disposition = v_disp,
                    availability = 'Available', unavailablereason = NULL,
                    lastmovementid = p_m.genericstockmovementid, updatedat = (now() AT TIME ZONE 'utc')
                WHERE u.genericinventoryunitid = v_r.uid
                  AND NOT EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0);
            END IF;
        END IF;
    END LOOP;
END $$;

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

-- The engine entry point: tracked products branch off; Quantity products run the
-- 574 body unchanged (copied verbatim below the branch).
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

    -- 701: batch / serial tracked items
    IF COALESCE(m.trackingmethod, public.fngenericinventory_method(m.farmid, m.genericproductid)) <> 'Quantity' THEN
        v_action := public.fngenericcost_processtracked(m, p_backfill);
        INSERT INTO genericcostmovementlog (genericstockmovementid, farmid, action, isbackfill)
        VALUES (p_movementid, m.farmid, v_action, p_backfill);
        RETURN v_action;
    END IF;
    IF jsonb_typeof(m.trackingdetail) = 'array' AND jsonb_array_length(m.trackingdetail) > 0 THEN
        RAISE EXCEPTION 'TrackingInvalid: This item is tracked by quantity; batches or individual items cannot be given.'
            USING ERRCODE = 'P0001';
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

-- ─── 7. tracking configuration ──────────────────────────────────────────────
-- Saves the tracking method and its settings. The METHOD may change only while
-- the item has no stock, no open layers and no tracked history in flight; with
-- stock, the conversion (710) is the only route.
CREATE OR REPLACE FUNCTION public.spgenericproduct_settracking(
    p_farmid text, p_productid integer, p_method text, p_settings jsonb, p_by text, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    p       genericproducts%ROWTYPE;
    v_new   text := COALESCE(NULLIF(btrim(p_method), ''), 'Quantity');
    v_s     jsonb := COALESCE(p_settings, '{}'::jsonb);
    v_open  numeric;
    v_extra jsonb;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_new NOT IN ('Quantity', 'Batch', 'Serial') THEN
        RAISE EXCEPTION 'Unknown tracking method %.', v_new USING ERRCODE = 'P0001';
    END IF;
    IF v_new <> 'Quantity' AND p.trackinventory = false THEN
        RAISE EXCEPTION 'TrackingInvalid: Turn on stock tracking for this item before choosing batch or individual tracking.' USING ERRCODE = 'P0001';
    END IF;

    IF v_new <> p.trackingmethod THEN
        SELECT COALESCE(SUM(l.remainingquantity), 0) INTO v_open FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0;
        IF ABS(COALESCE(p.currentstock, 0)) > 0.0005 OR v_open > 0.0005 THEN
            RAISE EXCEPTION 'TrackingHasStock: % has % in stock. Use "Convert tracking" to give that stock its batches or identifiers, or change the method once the stock is zero.',
                p.productname, trim(to_char(GREATEST(COALESCE(p.currentstock, 0), v_open), 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericproductid = p_productid AND u.physical = 'Loaded') THEN
            RAISE EXCEPTION 'TrackingHasStock: Some of % is loaded on a delivery. Finish the delivery first.', p.productname USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericproducts SET trackingmethod = v_new, updatedat = (now() AT TIME ZONE 'utc'), updatedby = p_by
        WHERE genericproductid = p_productid;
        INSERT INTO genericproducttrackinghistory (farmid, genericproductid, oldmethod, newmethod, reason, changedby)
        VALUES (p_farmid, p_productid, p.trackingmethod, v_new, p_reason, p_by);
    END IF;

    v_extra := CASE WHEN jsonb_typeof(v_s->'extraIdentifiers') = 'array' THEN v_s->'extraIdentifiers' ELSE NULL END;
    INSERT INTO genericproducttracking AS t (genericproductid, farmid, requirelotnumber, requiremfgdate, requireexpiry, pickmethod,
                                             expirywarndays, blockexpiredsales, identifierkey, identifierlabel, identifierscope,
                                             extraidentifiers, updatedby)
    VALUES (p_productid, p_farmid,
            COALESCE((v_s->>'requireLotNumber')::boolean, false), COALESCE((v_s->>'requireMfgDate')::boolean, false),
            COALESCE((v_s->>'requireExpiry')::boolean, false), COALESCE(NULLIF(v_s->>'pickMethod', ''), 'FEFO'),
            COALESCE(NULLIF(v_s->>'expiryWarnDays', '')::integer, 30), COALESCE((v_s->>'blockExpiredSales')::boolean, true),
            COALESCE(NULLIF(lower(regexp_replace(btrim(v_s->>'identifierKey'), '[^A-Za-z0-9]+', '', 'g')), ''), 'serial'),
            COALESCE(NULLIF(btrim(v_s->>'identifierLabel'), ''), 'Serial number'),
            COALESCE(NULLIF(v_s->>'identifierScope', ''), 'Product'),
            COALESCE(v_extra, '[]'::jsonb), p_by)
    ON CONFLICT (genericproductid) DO UPDATE SET
        requirelotnumber  = COALESCE((v_s->>'requireLotNumber')::boolean, t.requirelotnumber),
        requiremfgdate    = COALESCE((v_s->>'requireMfgDate')::boolean, t.requiremfgdate),
        requireexpiry     = COALESCE((v_s->>'requireExpiry')::boolean, t.requireexpiry),
        pickmethod        = COALESCE(NULLIF(v_s->>'pickMethod', ''), t.pickmethod),
        expirywarndays    = COALESCE(NULLIF(v_s->>'expiryWarnDays', '')::integer, t.expirywarndays),
        blockexpiredsales = COALESCE((v_s->>'blockExpiredSales')::boolean, t.blockexpiredsales),
        -- the identifier key is fixed once items exist (it is part of their identity)
        identifierkey     = CASE WHEN EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericproductid = p_productid)
                                 THEN t.identifierkey
                                 ELSE COALESCE(NULLIF(lower(regexp_replace(btrim(v_s->>'identifierKey'), '[^A-Za-z0-9]+', '', 'g')), ''), t.identifierkey) END,
        identifierlabel   = COALESCE(NULLIF(btrim(v_s->>'identifierLabel'), ''), t.identifierlabel),
        identifierscope   = CASE WHEN EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericproductid = p_productid)
                                 THEN t.identifierscope ELSE COALESCE(NULLIF(v_s->>'identifierScope', ''), t.identifierscope) END,
        extraidentifiers  = COALESCE(v_extra, t.extraidentifiers),
        updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc');

    RETURN public.fngenericproduct_tracking(p_farmid, p_productid);
END $$;

CREATE OR REPLACE FUNCTION public.fngenericproduct_tracking(p_farmid text, p_productid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'productId', p.genericproductid,
        'method', p.trackingmethod,
        'requireLotNumber', s.requirelotnumber, 'requireMfgDate', s.requiremfgdate, 'requireExpiry', s.requireexpiry,
        'pickMethod', s.pickmethod, 'expiryWarnDays', s.expirywarndays, 'blockExpiredSales', s.blockexpiredsales,
        'identifierKey', s.identifierkey, 'identifierLabel', s.identifierlabel, 'identifierScope', s.identifierscope,
        'extraIdentifiers', s.extraidentifiers,
        'hasStock', COALESCE(p.currentstock, 0) <> 0,
        'hasUnits', EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericproductid = p.genericproductid))
    FROM genericproducts p
    CROSS JOIN LATERAL (SELECT (public.fngenericinventory_settings(p.farmid, p.genericproductid)).*) s
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid;
$$;

-- every product's tracking, for list pages (one call, merged in the API)
CREATE OR REPLACE FUNCTION public.spgenericproduct_trackingall(p_farmid text)
RETURNS TABLE (productid integer, method text, settings jsonb) LANGUAGE sql STABLE AS $$
    SELECT p.genericproductid, p.trackingmethod,
           CASE WHEN p.trackingmethod = 'Quantity' THEN NULL ELSE public.fngenericproduct_tracking(p_farmid, p.genericproductid) END
    FROM genericproducts p WHERE p.farmid = p_farmid AND COALESCE(p.isdeleted, false) = false;
$$;

-- ─── 8. reconciliation ──────────────────────────────────────────────────────
-- Returns one row per problem; no rows = consistent.
CREATE OR REPLACE FUNCTION public.fngenericinventory_trackingcheck(p_farmid text DEFAULT NULL)
RETURNS TABLE (farmid text, productid integer, code text, detail text) LANGUAGE sql STABLE AS $$
    -- tracked product whose open layers lack a batch / unit
    SELECT l.farmid, l.genericproductid, 'UntrackedLayer',
           'layer #' || l.genericcostlayerid || ' holds ' || l.remainingquantity || ' without a ' || lower(p.trackingmethod)
    FROM genericcostlayers l JOIN genericproducts p ON p.genericproductid = l.genericproductid
    WHERE (p_farmid IS NULL OR l.farmid = p_farmid) AND l.remainingquantity > 0
      AND ((p.trackingmethod = 'Batch' AND l.genericbatchid IS NULL) OR (p.trackingmethod = 'Serial' AND l.genericunitid IS NULL))
    UNION ALL
    -- batch cache disagrees with its layers
    SELECT b.farmid, b.genericproductid, 'BatchCache',
           b.internalref || ': cache ' || b.qtyonhand || ', layers ' || COALESCE(x.q, 0)
    FROM genericinventorybatches b
    LEFT JOIN LATERAL (SELECT SUM(l.remainingquantity) q FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid) x ON true
    WHERE (p_farmid IS NULL OR b.farmid = p_farmid) AND ABS(b.qtyonhand - COALESCE(x.q, 0)) > 0.0005
    UNION ALL
    -- unit owned flag disagrees with its layers, or a unit holds more than one
    SELECT u.farmid, u.genericproductid, 'UnitState',
           u.identifiervalue || ': ownership ' || u.ownership || ', open layer qty ' || COALESCE(x.q, 0)
    FROM genericinventoryunits u
    LEFT JOIN LATERAL (SELECT SUM(l.remainingquantity) q FROM genericcostlayers l WHERE l.genericunitid = u.genericinventoryunitid) x ON true
    WHERE (p_farmid IS NULL OR u.farmid = p_farmid)
      AND (COALESCE(x.q, 0) > 1.0000005 OR ((u.ownership = 'Owned') <> (COALESCE(x.q, 0) > 0.5)))
    UNION ALL
    -- product stock disagrees with its layers (tracked products only: quantity items may carry pre-costing history)
    SELECT p.farmid::text, p.genericproductid, 'AggregateStock',
           p.productname || ': stock ' || COALESCE(p.currentstock, 0) || ', layers ' || COALESCE(x.q, 0)
    FROM genericproducts p
    LEFT JOIN LATERAL (SELECT SUM(l.remainingquantity) q FROM genericcostlayers l WHERE l.genericproductid = p.genericproductid) x ON true
    WHERE (p_farmid IS NULL OR p.farmid = p_farmid) AND p.trackingmethod <> 'Quantity'
      AND ABS(COALESCE(p.currentstock, 0) - COALESCE(x.q, 0)) > 0.0005
    UNION ALL
    -- the same identifier active twice
    SELECT i.farmid, MIN(i.genericproductid), 'DuplicateIdentifier', i.idkey || ' ' || MIN(i.idvalue) || ' on ' || COUNT(*) || ' owned items'
    FROM genericinventoryunitidentifiers i JOIN genericinventoryunits u ON u.genericinventoryunitid = i.genericinventoryunitid
    WHERE (p_farmid IS NULL OR i.farmid = p_farmid) AND u.ownership = 'Owned' AND i.uniquescope IS NOT NULL
    GROUP BY i.farmid, i.idkey, i.normvalue, CASE WHEN i.uniquescope = 'Product' THEN i.genericproductid END
    HAVING COUNT(*) > 1
    UNION ALL
    -- provisional (unknown-cost) draws on tracked items
    SELECT a.farmid, a.genericproductid, 'ProvisionalDraw', 'allocation #' || a.genericcostallocationid
    FROM genericcostallocations a JOIN genericproducts p ON p.genericproductid = a.genericproductid
    WHERE (p_farmid IS NULL OR a.farmid = p_farmid) AND a.kind = 'Provisional' AND p.trackingmethod <> 'Quantity'
      AND public.fngenericcost_provisionalopen(a.genericcostallocationid) > 0.0005;
$$;

-- ─── 9. the pharmacy batch triggers stand aside for tracked items (703 absorbs them) ─
CREATE OR REPLACE FUNCTION public.fngenericstockmovement_batches_trg()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_stock    NUMERIC;
    v_earlier  NUMERIC;
    v_batchid  INT;
    v_expired  NUMERIC;
    v_name     TEXT;
    v_unit     TEXT;
    v_date     DATE;
BEGIN
    IF NEW.quantity IS NULL OR NEW.quantity >= 0 OR NEW.genericproductid IS NULL THEN
        RETURN NEW;
    END IF;
    -- 701: batch / serial items are handled by the tracking engine
    IF COALESCE(NEW.trackingmethod, public.fngenericinventory_method(NEW.farmid, NEW.genericproductid)) <> 'Quantity' THEN
        RETURN NEW;
    END IF;

    SELECT COALESCE(p.currentstock, 0), p.productname, COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit') || '(s)'
      INTO v_stock, v_name, v_unit
    FROM genericproducts p
    WHERE p.genericproductid = NEW.genericproductid AND p.farmid = NEW.farmid;
    SELECT COALESCE(SUM(m.quantity), 0) INTO v_earlier FROM genericstockmovements m
    WHERE m.farmid = NEW.farmid AND m.genericproductid = NEW.genericproductid
      AND m.referencetype IS NOT DISTINCT FROM NEW.referencetype
      AND m.referenceid IS NOT DISTINCT FROM NEW.referenceid
      AND m.genericstockmovementid < NEW.genericstockmovementid
      AND m.movementtype = NEW.movementtype;

    IF NEW.movementtype = 'SaleOut' THEN
        SELECT COALESCE(SUM(b.quantityremaining), 0), MIN(b.expirydate) INTO v_expired, v_date
        FROM genericproductbatches b
        WHERE b.farmid = NEW.farmid AND b.genericproductid = NEW.genericproductid
          AND b.isdeleted = FALSE AND b.quantityremaining > 0
          AND b.expirydate IS NOT NULL AND b.expirydate < public.fncompany_businessdate(NEW.farmid::text);
        IF v_expired > 0 AND -NEW.quantity > (COALESCE(v_stock, 0) + v_earlier) - v_expired THEN
            RAISE EXCEPTION 'Cannot sell % % of %: only % % are in date. % % expired (from %) and must be written off, not sold.',
                trim(to_char(-NEW.quantity, 'FM999999990.###')), v_unit, v_name,
                trim(to_char(GREATEST((COALESCE(v_stock, 0) + v_earlier) - v_expired, 0), 'FM999999990.###')), v_unit,
                trim(to_char(v_expired, 'FM999999990.###')), v_unit, to_char(v_date, 'DD Mon YYYY');
        END IF;
    END IF;

    IF NEW.referencetype = 'Adjustment' THEN
        SELECT w.genericproductbatchid INTO v_batchid FROM genericproductbatchwriteoffs w
        WHERE w.genericstockadjustmentid = NEW.referenceid AND w.farmid = NEW.farmid;
    END IF;

    PERFORM fngenericproductbatch_consume(
        NEW.farmid, NEW.genericproductid, -NEW.quantity, v_stock + v_earlier,
        CASE WHEN NEW.movementtype = 'PurchaseReversal' AND NEW.referencetype = 'Purchase' THEN NEW.referenceid END,
        v_batchid);
    RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.fngenericpurchase_batches_trg()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF NEW.status = 'Approved' AND OLD.status IS DISTINCT FROM 'Approved' THEN
        INSERT INTO genericproductbatches (farmid, genericproductid, batchnumber, expirydate, quantityreceived,
                                           quantityremaining, unitcost, receiveddate, sourcetype, genericpurchaseid,
                                           genericpurchaseitemid, createdby)
        SELECT NEW.farmid, gi.genericproductid, gi.batchnumber, gi.expirydate,
               gi.quantity * COALESCE(NULLIF(gi.unitfactor, 0), 1),
               gi.quantity * COALESCE(NULLIF(gi.unitfactor, 0), 1),
               gi.unitcost / COALESCE(NULLIF(gi.unitfactor, 0), 1),
               COALESCE(NEW.purchasedate::date, public.fncompany_businessdate(NEW.farmid::text)), 'Purchase', NEW.genericpurchaseid,
               gi.genericpurchaseitemid, NEW.approvedby
        FROM genericpurchaseitems gi
        JOIN genericproducts p ON p.genericproductid = gi.genericproductid AND p.farmid = NEW.farmid
        WHERE gi.genericpurchaseid = NEW.genericpurchaseid AND gi.farmid = NEW.farmid
          AND p.trackinventory = TRUE
          AND p.trackingmethod = 'Quantity'          -- 701: tracked items use the tracking engine
          AND gi.quantity > 0
          AND (gi.batchnumber IS NOT NULL OR gi.expirydate IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM genericproductbatches b
                          WHERE b.genericpurchaseitemid = gi.genericpurchaseitemid AND b.isdeleted = FALSE);
    ELSIF OLD.status = 'Approved' AND NEW.status IS DISTINCT FROM 'Approved' THEN
        UPDATE genericproductbatches b SET isdeleted = TRUE, updatedat = now() AT TIME ZONE 'utc'
        WHERE b.genericpurchaseid = NEW.genericpurchaseid AND b.farmid = NEW.farmid
          AND b.sourcetype = 'Purchase' AND b.isdeleted = FALSE;
    END IF;
    RETURN NEW;
END
$function$;
