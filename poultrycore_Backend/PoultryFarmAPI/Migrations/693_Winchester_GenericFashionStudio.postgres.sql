-- =============================================================================
-- 693_Winchester_GenericFashionStudio.postgres.sql
--
-- Generic "Tailor / fashion designer" (industry template Tailor): a fabric shop
-- that sells cloth by the yard or piece (Kente, lace, Ankara, suiting...) and a
-- sewing studio (measure, cut, sew, fit, alter, deliver). Built beside the
-- teammate pages from 562 (/generic-tailor-*), which stay as they are.
--
--   Fabrics      = Generic products counted in yards, marked in genericfashionfabrics,
--                  with their sale units (Piece = 12 yards, Strip...) and a price per
--                  unit in genericfashionfabricunits (also written to the Generic unit
--                  conversions, so Purchases and the till know them).
--   Sewing rates = Generic services (Kaba & Slit, Kaftan, Suit...) plus extras.
--   Measurements = genericfashionmeasurements: every re-measure is a new dated row,
--                  so the history is kept.
--   The order    = genericfashionorders: Fabric only / Sewing only (client's cloth) /
--                  Fabric + Sewing; stages PendingCut -> Cutting -> Sewing ->
--                  ReadyForFitting -> Alterations -> ReadyForPickup -> Delivered
--                  (or Cancelled), with its lines, payments and a who/when history.
--
-- Money goes through the normal Generic records, so the books stay one:
--   * placing the order = one Generic sale (channel "Fashion"), approved at once:
--     the fabric leaves stock and the income shows the same day; the deposit is the
--     amount paid with that sale (cash in, receipt).
--   * extra yards / trims / work added at a fitting = one more approved sale.
--   * later payments = Generic customer payments allocated to the order's sales.
--   * cancelling = the Generic sale reversal of each of the order's sales (stock
--     back; money kept as the client's credit or paid back).
--
-- Safe to run more than once. Every object name starts with genericfashion /
-- spgenericfashion / fngenericfashion.
-- =============================================================================

CREATE TABLE IF NOT EXISTS genericfashionsettings (
    farmid        TEXT PRIMARY KEY,
    orderprefix   TEXT NOT NULL DEFAULT 'FS',
    depositpct    NUMERIC(5,2) NOT NULL DEFAULT 50,
    fittingdays   INT NOT NULL DEFAULT 7,
    pickupdays    INT NOT NULL DEFAULT 14,
    measureunit   TEXT NOT NULL DEFAULT 'in',
    measurefields JSONB NOT NULL DEFAULT '["Bust / chest","Waist","Hips","Shoulder","Sleeve length","Round sleeve","Top length","Dress / skirt length","Trouser length","Thigh","Knee","Bottom (ankle)","Neck"]'::jsonb,
    ordernote     TEXT,
    updatedby     TEXT,
    updatedat     TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericfashionsettings_prefix CHECK (length(btrim(orderprefix)) BETWEEN 1 AND 8),
    CONSTRAINT ck_genericfashionsettings_dep    CHECK (depositpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericfashionsettings_days   CHECK (fittingdays BETWEEN 0 AND 365 AND pickupdays BETWEEN 0 AND 365),
    CONSTRAINT ck_genericfashionsettings_unit   CHECK (measureunit IN ('in', 'cm'))
);

-- A Generic product that is a fabric (its stock unit is the yard).
CREATE TABLE IF NOT EXISTS genericfashionfabrics (
    genericproductid INT PRIMARY KEY,
    farmid           TEXT NOT NULL,
    kind             TEXT NOT NULL DEFAULT 'Other',
    colour           TEXT,
    widthinches      NUMERIC(6,2),
    notes            TEXT,
    createdby        TEXT,
    createdat        TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedat        TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericfashionfabrics_farm ON genericfashionfabrics (farmid);

-- The ways a fabric is sold besides the yard: Piece = 12 yards, Half piece = 6...
CREATE TABLE IF NOT EXISTS genericfashionfabricunits (
    genericfashionfabricunitid SERIAL PRIMARY KEY,
    farmid           TEXT NOT NULL,
    genericproductid INT NOT NULL REFERENCES genericfashionfabrics (genericproductid) ON DELETE CASCADE,
    unitname         TEXT NOT NULL,
    yards            NUMERIC(14,3) NOT NULL,
    price            NUMERIC(14,2),
    CONSTRAINT ck_genericfashionfabricunits_yards CHECK (yards > 0),
    CONSTRAINT ck_genericfashionfabricunits_price CHECK (price IS NULL OR price >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericfashionfabricunits ON genericfashionfabricunits (genericproductid, lower(unitname));

CREATE TABLE IF NOT EXISTS genericfashionmeasurements (
    genericfashionmeasurementid SERIAL PRIMARY KEY,
    farmid            TEXT NOT NULL,
    genericcustomerid INT NOT NULL,
    title             TEXT,
    unit              TEXT NOT NULL DEFAULT 'in',
    measures          JSONB NOT NULL DEFAULT '{}'::jsonb,
    notes             TEXT,
    takenon           DATE NOT NULL,
    takenby           TEXT,
    createdat         TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericfashionmeasurements_unit CHECK (unit IN ('in', 'cm'))
);
CREATE INDEX IF NOT EXISTS ix_genericfashionmeasurements_customer ON genericfashionmeasurements (farmid, genericcustomerid, takenon DESC);

CREATE TABLE IF NOT EXISTS genericfashionorders (
    genericfashionorderid SERIAL PRIMARY KEY,
    farmid             TEXT NOT NULL,
    orderseq           INT NOT NULL,
    ordernumber        TEXT NOT NULL,
    genericcustomerid  INT,
    kind               TEXT NOT NULL,
    stage              TEXT NOT NULL,
    orderdate          DATE NOT NULL,
    fittingdate        DATE,
    pickupdate         DATE,
    genericstaffid     INT,
    measurementid      INT REFERENCES genericfashionmeasurements (genericfashionmeasurementid),
    stylename          TEXT,
    stylenotes         TEXT,
    photourl           TEXT,
    ownfabric          TEXT,
    genericsaleid      INT,
    deliveredat        TIMESTAMP,
    deliveredby        TEXT,
    cancelreason       TEXT,
    cancelledat        TIMESTAMP,
    stagechangedat     TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby          TEXT,
    createdat          TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedat          TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericfashionorders_kind  CHECK (kind IN ('Fabric', 'Sewing', 'Combo')),
    CONSTRAINT ck_genericfashionorders_stage CHECK (stage IN ('PendingCut', 'Cutting', 'Sewing', 'ReadyForFitting',
                                                              'Alterations', 'ReadyForPickup', 'Delivered', 'Cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericfashionorders_number ON genericfashionorders (farmid, orderseq);
CREATE INDEX IF NOT EXISTS ix_genericfashionorders_stage    ON genericfashionorders (farmid, stage);
CREATE INDEX IF NOT EXISTS ix_genericfashionorders_customer ON genericfashionorders (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericfashionorderlines (
    genericfashionorderlineid SERIAL PRIMARY KEY,
    genericfashionorderid     INT NOT NULL REFERENCES genericfashionorders (genericfashionorderid) ON DELETE CASCADE,
    farmid                    TEXT NOT NULL,
    linetype                  TEXT NOT NULL,
    genericproductid          INT,
    genericserviceid          INT,
    description               TEXT NOT NULL,
    quantity                  NUMERIC(14,3) NOT NULL,
    saleunit                  TEXT,
    unitfactor                NUMERIC(14,4) NOT NULL DEFAULT 1,
    unitprice                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    isextra                   BOOLEAN NOT NULL DEFAULT FALSE,
    genericsaleid             INT,
    createdby                 TEXT,
    createdat                 TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericfashionorderlines_type  CHECK (linetype IN ('Fabric', 'Trim', 'Sewing', 'Extra')),
    CONSTRAINT ck_genericfashionorderlines_qty   CHECK (quantity > 0 AND unitfactor > 0),
    CONSTRAINT ck_genericfashionorderlines_price CHECK (unitprice >= 0)
);
CREATE INDEX IF NOT EXISTS ix_genericfashionorderlines_order ON genericfashionorderlines (genericfashionorderid);

CREATE TABLE IF NOT EXISTS genericfashionorderpayments (
    genericfashionorderpaymentid SERIAL PRIMARY KEY,
    genericfashionorderid        INT NOT NULL REFERENCES genericfashionorders (genericfashionorderid),
    farmid                       TEXT NOT NULL,
    paymentid                    INT,
    kind                         TEXT NOT NULL,
    amount                       NUMERIC(14,2) NOT NULL,
    paymentmethod                TEXT,
    paymentdate                  DATE NOT NULL,
    reference                    TEXT,
    createdby                    TEXT,
    createdat                    TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericfashionorderpayments_kind CHECK (kind IN ('Deposit', 'Payment')),
    CONSTRAINT ck_genericfashionorderpayments_amt  CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS ix_genericfashionorderpayments_order ON genericfashionorderpayments (genericfashionorderid);

CREATE TABLE IF NOT EXISTS genericfashionorderhistory (
    genericfashionorderhistoryid SERIAL PRIMARY KEY,
    genericfashionorderid        INT NOT NULL REFERENCES genericfashionorders (genericfashionorderid) ON DELETE CASCADE,
    farmid                       TEXT NOT NULL,
    fromstage                    TEXT,
    tostage                      TEXT,
    note                         TEXT,
    changedby                    TEXT,
    changedat                    TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericfashionorderhistory_order ON genericfashionorderhistory (genericfashionorderid);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fngenericfashion_settings(p_farmid TEXT)
RETURNS genericfashionsettings LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT s FROM genericfashionsettings s WHERE s.farmid = p_farmid),
        ROW(p_farmid, 'FS', 50, 7, 14, 'in',
            '["Bust / chest","Waist","Hips","Shoulder","Sleeve length","Round sleeve","Top length","Dress / skirt length","Trouser length","Thigh","Knee","Bottom (ankle)","Neck"]'::jsonb,
            NULL, NULL, (now() at time zone 'utc'))::genericfashionsettings);
$$;

CREATE OR REPLACE FUNCTION fngenericfashion_staffname(p_farmid TEXT, p_staffid INT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, ''))
    FROM genericstaff st WHERE st.genericstaffid = p_staffid AND st.farmid = p_farmid;
$$;

-- Which stage an order may move to from where it is (the web keeps a copy in
-- lib/generic/fashion.ts: keep the two the same). Delivered and Cancelled have
-- their own steps (deliver / cancel).
CREATE OR REPLACE FUNCTION fngenericfashion_nextstages(p_stage TEXT)
RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_stage
        WHEN 'PendingCut'      THEN ARRAY['Cutting']
        WHEN 'Cutting'         THEN ARRAY['PendingCut', 'Sewing']
        WHEN 'Sewing'          THEN ARRAY['Cutting', 'ReadyForFitting', 'ReadyForPickup']
        WHEN 'ReadyForFitting' THEN ARRAY['Sewing', 'Alterations', 'ReadyForPickup']
        WHEN 'Alterations'     THEN ARRAY['ReadyForFitting', 'ReadyForPickup']
        WHEN 'ReadyForPickup'  THEN ARRAY['Alterations']
        ELSE ARRAY[]::text[] END;
$$;

CREATE OR REPLACE FUNCTION fngenericfashion_stagelabel(p_stage TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_stage
        WHEN 'PendingCut' THEN 'Pending cut' WHEN 'ReadyForFitting' THEN 'Ready for fitting'
        WHEN 'ReadyForPickup' THEN 'Ready for pickup' ELSE p_stage END;
$$;

-- The order's money, read from its Generic sales (a reversed sale counts nothing).
CREATE OR REPLACE FUNCTION fngenericfashion_ordertotals(p_farmid TEXT, p_orderid INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'total',   COALESCE(SUM(sa.totalamount), 0),
        'tax',     COALESCE(SUM(sa.taxamount), 0),
        'discount', COALESCE(SUM(sa.discountamount), 0),
        'paid',    COALESCE(SUM(sa.totalamount - sa.balance), 0),
        'balance', COALESCE(SUM(sa.balance), 0),
        'bills',   count(sa.genericsaleid))
    FROM genericsales sa
    WHERE sa.farmid = p_farmid AND sa.status = 'Approved'
      AND sa.genericsaleid IN (SELECT DISTINCT l.genericsaleid FROM genericfashionorderlines l
                                WHERE l.genericfashionorderid = p_orderid AND l.genericsaleid IS NOT NULL);
$$;

CREATE OR REPLACE FUNCTION fngenericfashion_log(p_farmid TEXT, p_orderid INT, p_from TEXT, p_to TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericfashionorderhistory (genericfashionorderid, farmid, fromstage, tostage, note, changedby)
    VALUES (p_orderid, p_farmid, p_from, p_to, NULLIF(btrim(p_note), ''), p_by);
$$;

CREATE OR REPLACE FUNCTION fngenericfashion_lockorder(p_farmid TEXT, p_orderid INT)
RETURNS genericfashionorders LANGUAGE plpgsql AS $$
DECLARE o genericfashionorders;
BEGIN
    SELECT * INTO o FROM genericfashionorders WHERE genericfashionorderid = p_orderid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Order not found.'; END IF;
    RETURN o;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericfashion_mustbeopen(o genericfashionorders)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF o.stage = 'Delivered' THEN RAISE EXCEPTION 'This order is delivered, so it can no longer change.'; END IF;
    IF o.stage = 'Cancelled' THEN RAISE EXCEPTION 'This order is cancelled.'; END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Settings and setup
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION spgenericfashion_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved',       EXISTS (SELECT 1 FROM genericfashionsettings x WHERE x.farmid = p_farmid),
        'orderPrefix', s.orderprefix, 'depositPct', s.depositpct, 'fittingDays', s.fittingdays,
        'pickupDays',  s.pickupdays, 'measureUnit', s.measureunit, 'measureFields', s.measurefields,
        'orderNote',   s.ordernote)
    FROM fngenericfashion_settings(p_farmid) s;
$$;

CREATE OR REPLACE FUNCTION spgenericfashion_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_fields JSONB := COALESCE(p_data->'measureFields', '[]'::jsonb);
    v_clean  JSONB;
    v_unit   TEXT := COALESCE(NULLIF(btrim(p_data->>'measureUnit'), ''), 'in');
BEGIN
    IF jsonb_typeof(v_fields) <> 'array' THEN RAISE EXCEPTION 'The measurement list must be a list of names.'; END IF;
    SELECT COALESCE(jsonb_agg(f ORDER BY ord), '[]'::jsonb) INTO v_clean FROM (
        SELECT DISTINCT ON (lower(btrim(x))) btrim(x) AS f, ord
        FROM jsonb_array_elements_text(v_fields) WITH ORDINALITY AS e(x, ord)
        WHERE NULLIF(btrim(x), '') IS NOT NULL
        ORDER BY lower(btrim(x)), ord) z;
    IF jsonb_array_length(v_clean) = 0 THEN RAISE EXCEPTION 'Keep at least one measurement in the list.'; END IF;
    IF v_unit NOT IN ('in', 'cm') THEN RAISE EXCEPTION 'Measure in inches (in) or centimetres (cm).'; END IF;
    INSERT INTO genericfashionsettings AS s (farmid, orderprefix, depositpct, fittingdays, pickupdays, measureunit,
        measurefields, ordernote, updatedby, updatedat)
    VALUES (p_farmid, upper(COALESCE(NULLIF(btrim(p_data->>'orderPrefix'), ''), 'FS')),
        COALESCE(NULLIF(p_data->>'depositPct', '')::numeric, 50),
        COALESCE(NULLIF(p_data->>'fittingDays', '')::int, 7), COALESCE(NULLIF(p_data->>'pickupDays', '')::int, 14),
        v_unit, v_clean, NULLIF(btrim(p_data->>'orderNote'), ''), p_by, (now() at time zone 'utc'))
    ON CONFLICT (farmid) DO UPDATE SET
        orderprefix = EXCLUDED.orderprefix, depositpct = EXCLUDED.depositpct, fittingdays = EXCLUDED.fittingdays,
        pickupdays = EXCLUDED.pickupdays, measureunit = EXCLUDED.measureunit, measurefields = EXCLUDED.measurefields,
        ordernote = EXCLUDED.ordernote, updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
END;
$$;

-- The Generic service the bill needs for work typed by hand ("Tailoring extra
-- work"), created once when missing.
CREATE OR REPLACE FUNCTION spgenericfashion_setup(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_extra INT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericfashion_setup:' || p_farmid));
    SELECT genericserviceid INTO v_extra FROM genericservices
     WHERE farmid = p_farmid AND NOT isdeleted AND lower(servicename) = 'tailoring extra work' ORDER BY genericserviceid LIMIT 1;
    IF v_extra IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit)
        VALUES (p_farmid, 'Tailoring extra work', 0, TRUE, FALSE, 'Extra work typed on an order (added by the fashion studio)', 'Per Job')
        RETURNING genericserviceid INTO v_extra;
    END IF;
    RETURN jsonb_build_object('extraServiceId', v_extra);
END;
$$;

-- ---------------------------------------------------------------------------
-- Fabrics
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fngenericfashion_fabricjson(p_farmid TEXT, p_productid INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'productId', p.genericproductid, 'name', p.productname, 'kind', f.kind, 'colour', f.colour,
        'widthInches', f.widthinches, 'notes', f.notes, 'imageUrl', p.imageurl,
        'pricePerYard', p.sellingprice, 'costPerYard', p.costprice, 'yardsInStock', p.currentstock,
        'minYards', p.minimumstockalert, 'isActive', p.isactive,
        'units', COALESCE((SELECT jsonb_agg(jsonb_build_object('unit', u.unitname, 'yards', u.yards,
                    'price', COALESCE(u.price, round(u.yards * p.sellingprice, 2))) ORDER BY u.yards)
                FROM genericfashionfabricunits u WHERE u.genericproductid = p.genericproductid), '[]'::jsonb))
    FROM genericfashionfabrics f JOIN genericproducts p ON p.genericproductid = f.genericproductid AND p.farmid = f.farmid
    WHERE f.genericproductid = p_productid AND f.farmid = p_farmid;
$$;

-- Everything the order screen picks from: fabrics, other stock items (trims),
-- sewing styles and extras (services), staff, cash accounts are read elsewhere.
CREATE OR REPLACE FUNCTION spgenericfashion_catalog(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'fabrics', COALESCE((SELECT jsonb_agg(fngenericfashion_fabricjson(p_farmid, f.genericproductid) ORDER BY p.productname)
                   FROM genericfashionfabrics f JOIN genericproducts p ON p.genericproductid = f.genericproductid
                   WHERE f.farmid = p_farmid AND NOT COALESCE(p.isdeleted, FALSE)), '[]'::jsonb),
        'trims', COALESCE((SELECT jsonb_agg(jsonb_build_object('productId', p.genericproductid, 'name', p.productname,
                    'unit', p.unitofmeasure, 'price', p.sellingprice, 'inStock', p.currentstock,
                    'trackInventory', p.trackinventory) ORDER BY p.productname)
                   FROM genericproducts p
                   WHERE p.farmid = p_farmid AND NOT COALESCE(p.isdeleted, FALSE) AND COALESCE(p.isactive, TRUE)
                     AND COALESCE(p.cansell, TRUE)
                     AND NOT EXISTS (SELECT 1 FROM genericfashionfabrics f WHERE f.genericproductid = p.genericproductid)), '[]'::jsonb),
        'styles', COALESCE((SELECT jsonb_agg(jsonb_build_object('serviceId', s.genericserviceid, 'name', s.servicename,
                    'price', s.defaultprice, 'unit', s.pricingunit) ORDER BY s.servicename)
                   FROM genericservices s
                   WHERE s.farmid = p_farmid AND NOT s.isdeleted AND COALESCE(s.isactive, TRUE)
                     AND lower(s.servicename) <> 'tailoring extra work'), '[]'::jsonb));
$$;

-- Add a fabric (new Generic product counted in yards) or change one.
-- p_data: productId (to change), name, kind, colour, widthInches, notes, pricePerYard,
--         costPerYard, openingYards (new only), minYards, units [{unit, yards, price}].
-- Returns the product id.
CREATE OR REPLACE FUNCTION spgenericfashion_fabric_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id    INT := NULLIF(p_data->>'productId', '')::int;
    v_name  TEXT := NULLIF(btrim(p_data->>'name'), '');
    v_price NUMERIC := COALESCE(NULLIF(p_data->>'pricePerYard', '')::numeric, 0);
    v_cost  NUMERIC := COALESCE(NULLIF(p_data->>'costPerYard', '')::numeric, 0);
    v_open  NUMERIC := COALESCE(NULLIF(p_data->>'openingYards', '')::numeric, 0);
    v_min   NUMERIC := COALESCE(NULLIF(p_data->>'minYards', '')::numeric, 0);
    v_units JSONB := COALESCE(p_data->'units', '[]'::jsonb);
    p       genericproducts;
    u       JSONB;
    v_unit  TEXT;
    v_yards NUMERIC;
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give the fabric a name, for example "Kente, gold and green".'; END IF;
    IF v_price < 0 OR v_cost < 0 OR v_open < 0 OR v_min < 0 THEN RAISE EXCEPTION 'Prices and yards cannot be negative.'; END IF;
    IF jsonb_typeof(v_units) <> 'array' THEN RAISE EXCEPTION 'The units must be a list.'; END IF;

    IF v_id IS NULL THEN
        IF EXISTS (SELECT 1 FROM genericproducts x WHERE x.farmid = p_farmid AND NOT COALESCE(x.isdeleted, FALSE)
                   AND lower(btrim(x.productname)) = lower(v_name)) THEN
            RAISE EXCEPTION 'An item called "%" already exists. Use another name, or open that one.', v_name;
        END IF;
        v_id := spgenericproduct_insert(
            p_farmid => p_farmid, p_productname => v_name, p_description => NULLIF(btrim(p_data->>'notes'), ''),
            p_unitofmeasure => 'Yard', p_purchaseunit => 'Yard', p_salesunit => 'Yard',
            p_costprice => v_cost, p_sellingprice => v_price, p_openingstock => v_open,
            p_minimumstockalert => v_min, p_trackinventory => TRUE, p_itemtype => 'Product',
            p_cansell => TRUE, p_notes => 'Fabric (fashion studio)', p_createdby => p_by,
            p_imageurl => NULLIF(p_data->>'imageUrl', ''));
        INSERT INTO genericfashionfabrics (genericproductid, farmid, kind, colour, widthinches, notes, createdby)
        VALUES (v_id, p_farmid, COALESCE(NULLIF(btrim(p_data->>'kind'), ''), 'Other'), NULLIF(btrim(p_data->>'colour'), ''),
            NULLIF(p_data->>'widthInches', '')::numeric, NULLIF(btrim(p_data->>'notes'), ''), p_by);
    ELSE
        SELECT * INTO p FROM genericproducts WHERE genericproductid = v_id AND farmid = p_farmid AND NOT COALESCE(isdeleted, FALSE) FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That item is not in this company''s list.'; END IF;
        IF lower(COALESCE(p.unitofmeasure, '')) NOT IN ('yard', 'yards', 'yd', 'yds') THEN
            RAISE EXCEPTION '"%" is counted in % , not in yards, so it cannot be a fabric here.', p.productname, COALESCE(p.unitofmeasure, 'no unit');
        END IF;
        UPDATE genericproducts SET productname = v_name, sellingprice = v_price, costprice = v_cost,
            minimumstockalert = v_min, imageurl = COALESCE(NULLIF(p_data->>'imageUrl', ''), imageurl),
            updatedat = (now() at time zone 'utc')
        WHERE genericproductid = v_id;
        INSERT INTO genericfashionfabrics AS f (genericproductid, farmid, kind, colour, widthinches, notes, createdby)
        VALUES (v_id, p_farmid, COALESCE(NULLIF(btrim(p_data->>'kind'), ''), 'Other'), NULLIF(btrim(p_data->>'colour'), ''),
            NULLIF(p_data->>'widthInches', '')::numeric, NULLIF(btrim(p_data->>'notes'), ''), p_by)
        ON CONFLICT (genericproductid) DO UPDATE SET kind = EXCLUDED.kind, colour = EXCLUDED.colour,
            widthinches = EXCLUDED.widthinches, notes = EXCLUDED.notes, updatedat = (now() at time zone 'utc');
    END IF;

    -- The units: replace the list; each one is also a Generic unit conversion.
    DELETE FROM genericfashionfabricunits WHERE genericproductid = v_id;
    FOR u IN SELECT * FROM jsonb_array_elements(v_units) LOOP
        v_unit := NULLIF(btrim(u->>'unit'), '');
        CONTINUE WHEN v_unit IS NULL;
        IF lower(v_unit) IN ('yard', 'yards', 'yd') THEN CONTINUE; END IF;
        v_yards := NULLIF(u->>'yards', '')::numeric;
        IF v_yards IS NULL OR v_yards <= 0 THEN RAISE EXCEPTION 'Say how many yards make one %.', v_unit; END IF;
        IF NULLIF(u->>'price', '')::numeric < 0 THEN RAISE EXCEPTION 'A price cannot be negative.'; END IF;
        INSERT INTO genericfashionfabricunits (farmid, genericproductid, unitname, yards, price)
        VALUES (p_farmid, v_id, v_unit, v_yards, NULLIF(u->>'price', '')::numeric)
        ON CONFLICT (genericproductid, lower(unitname)) DO UPDATE SET yards = EXCLUDED.yards, price = EXCLUDED.price;
        PERFORM spgenericuomconversion_upsert(p_farmid::varchar, v_id, v_unit::varchar, 'Yard'::varchar, v_yards);
    END LOOP;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Clients and measurements
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fngenericfashion_measurejson(m genericfashionmeasurements)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('measurementId', m.genericfashionmeasurementid, 'customerId', m.genericcustomerid,
        'title', m.title, 'unit', m.unit, 'measures', m.measures, 'notes', m.notes, 'takenOn', m.takenon,
        'takenBy', m.takenby, 'createdAt', m.createdat);
$$;

-- Every client with their latest measurement and their orders in progress.
CREATE OR REPLACE FUNCTION spgenericfashion_clients(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'customerId', c.genericcustomerid, 'name', c.customername, 'phone', c.phonenumber,
        'balance', c.currentbalance,
        'latest', (SELECT fngenericfashion_measurejson(m) FROM genericfashionmeasurements m
                   WHERE m.farmid = p_farmid AND m.genericcustomerid = c.genericcustomerid
                   ORDER BY m.takenon DESC, m.genericfashionmeasurementid DESC LIMIT 1),
        'measureCount', (SELECT count(*) FROM genericfashionmeasurements m WHERE m.farmid = p_farmid AND m.genericcustomerid = c.genericcustomerid),
        'openOrders', (SELECT count(*) FROM genericfashionorders o WHERE o.farmid = p_farmid AND o.genericcustomerid = c.genericcustomerid
                       AND o.stage NOT IN ('Delivered', 'Cancelled')))
        ORDER BY c.customername), '[]'::jsonb)
    FROM genericcustomers c
    WHERE c.farmid = p_farmid AND NOT COALESCE(c.isdeleted, FALSE);
$$;

-- A client's measurements, newest first (the history).
CREATE OR REPLACE FUNCTION spgenericfashion_measure_list(p_farmid TEXT, p_customerid INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericfashion_measurejson(m) ORDER BY m.takenon DESC, m.genericfashionmeasurementid DESC), '[]'::jsonb)
    FROM genericfashionmeasurements m WHERE m.farmid = p_farmid AND m.genericcustomerid = p_customerid;
$$;

-- Save a measurement. It is always a new dated row: an update never wipes the
-- older figures. p_data: customerId, title, unit, measures {name: number}, notes, takenOn.
CREATE OR REPLACE FUNCTION spgenericfashion_measure_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_cust  INT := NULLIF(p_data->>'customerId', '')::int;
    v_meas  JSONB := COALESCE(p_data->'measures', '{}'::jsonb);
    v_clean JSONB := '{}'::jsonb;
    k TEXT; v TEXT; n NUMERIC;
    v_id INT;
BEGIN
    IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM genericcustomers c WHERE c.genericcustomerid = v_cust AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the client.';
    END IF;
    IF jsonb_typeof(v_meas) <> 'object' THEN RAISE EXCEPTION 'The measurements are not in the right form.'; END IF;
    FOR k, v IN SELECT * FROM jsonb_each_text(v_meas) LOOP
        CONTINUE WHEN NULLIF(btrim(v), '') IS NULL;
        BEGIN n := btrim(v)::numeric;
        EXCEPTION WHEN others THEN RAISE EXCEPTION '"%" must be a number.', k;
        END;
        IF n < 0 OR n > 500 THEN RAISE EXCEPTION '"%" looks wrong (%).', k, n; END IF;
        v_clean := v_clean || jsonb_build_object(btrim(k), n);
    END LOOP;
    IF v_clean = '{}'::jsonb THEN RAISE EXCEPTION 'Enter at least one measurement.'; END IF;
    INSERT INTO genericfashionmeasurements (farmid, genericcustomerid, title, unit, measures, notes, takenon, takenby)
    VALUES (p_farmid, v_cust, NULLIF(btrim(p_data->>'title'), ''),
        COALESCE(NULLIF(p_data->>'unit', ''), (fngenericfashion_settings(p_farmid)).measureunit), v_clean,
        NULLIF(btrim(p_data->>'notes'), ''), COALESCE(NULLIF(p_data->>'takenOn', '')::date, fncompany_businessdate(p_farmid)), p_by)
    RETURNING genericfashionmeasurementid INTO v_id;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Orders
-- ---------------------------------------------------------------------------

-- Turn order lines (JSON) into checked rows + the Generic sale items.
-- p_lines: [{lineType, productId, serviceId, description, quantity, unit, unitPrice}].
-- Fabric = a fabric (yards, or one of its units); Trim = any other stock item
-- (its own unit); Sewing = a style from the service list; Extra = typed by hand.
-- Returns {items: [...sale items], rows: [...line rows]}.
CREATE OR REPLACE FUNCTION fngenericfashion_buildlines(p_farmid TEXT, p_lines JSONB, p_extraservice INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
    ln      JSONB;
    v_type  TEXT; v_prod INT; v_svc INT; v_desc TEXT; v_qty NUMERIC; v_unit TEXT; v_factor NUMERIC; v_price NUMERIC;
    p       genericproducts;
    sv      genericservices;
    fu      genericfashionfabricunits;
    v_items JSONB := '[]'::jsonb;
    v_rows  JSONB := '[]'::jsonb;
    v_need  JSONB := '{}'::jsonb;
    k TEXT; v TEXT;
BEGIN
    IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) = 0 THEN
        RAISE EXCEPTION 'Add at least one line to the order.';
    END IF;
    FOR ln IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
        v_type := COALESCE(NULLIF(ln->>'lineType', ''), 'Sewing');
        v_prod := NULLIF(ln->>'productId', '')::int;
        v_svc  := NULLIF(ln->>'serviceId', '')::int;
        v_desc := NULLIF(btrim(ln->>'description'), '');
        v_qty  := COALESCE(NULLIF(ln->>'quantity', '')::numeric, 1);
        v_unit := NULLIF(btrim(ln->>'unit'), '');
        v_factor := 1;
        v_price := NULLIF(ln->>'unitPrice', '')::numeric;
        IF v_type NOT IN ('Fabric', 'Trim', 'Sewing', 'Extra') THEN RAISE EXCEPTION 'Unknown line type "%".', v_type; END IF;
        IF v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero.'; END IF;
        IF v_price IS NOT NULL AND v_price < 0 THEN RAISE EXCEPTION 'A price cannot be negative.'; END IF;

        IF v_type IN ('Fabric', 'Trim') THEN
            SELECT * INTO p FROM genericproducts WHERE genericproductid = v_prod AND farmid = p_farmid AND NOT COALESCE(isdeleted, FALSE);
            IF NOT FOUND THEN RAISE EXCEPTION 'Choose the % from your stock list.', CASE WHEN v_type = 'Fabric' THEN 'fabric' ELSE 'item' END; END IF;
            IF v_type = 'Fabric' THEN
                IF NOT EXISTS (SELECT 1 FROM genericfashionfabrics f WHERE f.genericproductid = v_prod AND f.farmid = p_farmid) THEN
                    RAISE EXCEPTION '"%" is not set up as a fabric.', p.productname;
                END IF;
                IF v_unit IS NULL OR lower(v_unit) IN ('yard', 'yards', 'yd') THEN
                    v_unit := 'Yard'; v_factor := 1; v_price := COALESCE(v_price, p.sellingprice);
                ELSE
                    SELECT * INTO fu FROM genericfashionfabricunits u WHERE u.genericproductid = v_prod AND lower(u.unitname) = lower(v_unit);
                    IF NOT FOUND THEN RAISE EXCEPTION '"%" is not sold by the %.', p.productname, v_unit; END IF;
                    v_unit := fu.unitname; v_factor := fu.yards;
                    v_price := COALESCE(v_price, fu.price, round(fu.yards * p.sellingprice, 2));
                END IF;
            ELSE
                v_unit := COALESCE(p.unitofmeasure, v_unit); v_factor := 1; v_price := COALESCE(v_price, p.sellingprice, 0);
            END IF;
            v_desc := COALESCE(v_desc, p.productname);
            IF p.trackinventory THEN
                v_need := v_need || jsonb_build_object(v_prod::text, COALESCE((v_need->>(v_prod::text))::numeric, 0) + v_qty * v_factor);
            END IF;
            v_items := v_items || jsonb_build_array(jsonb_build_object(
                'itemtype', 'Product', 'genericproductid', v_prod, 'genericserviceid', NULL,
                'description', v_desc, 'quantity', v_qty, 'unitprice', round(v_price, 2), 'discountamount', 0,
                'costamount', NULL, 'notes', NULL, 'saleunit', v_unit, 'unitfactor', v_factor));
        ELSE
            IF v_type = 'Sewing' THEN
                SELECT * INTO sv FROM genericservices WHERE genericserviceid = v_svc AND farmid = p_farmid AND NOT isdeleted;
                IF NOT FOUND THEN RAISE EXCEPTION 'Choose the style from your sewing rates.'; END IF;
                v_desc := COALESCE(v_desc, sv.servicename); v_price := COALESCE(v_price, sv.defaultprice, 0);
            ELSE
                IF v_desc IS NULL THEN RAISE EXCEPTION 'Describe the extra work.'; END IF;
                v_svc := COALESCE(v_svc, p_extraservice);
                IF NOT EXISTS (SELECT 1 FROM genericservices s WHERE s.genericserviceid = v_svc AND s.farmid = p_farmid AND NOT s.isdeleted) THEN
                    RAISE EXCEPTION 'That extra is not in this company''s service list.';
                END IF;
                v_price := COALESCE(v_price, 0);
            END IF;
            v_unit := NULL; v_factor := 1; v_prod := NULL;
            v_items := v_items || jsonb_build_array(jsonb_build_object(
                'itemtype', 'Service', 'genericproductid', NULL, 'genericserviceid', v_svc,
                'description', v_desc, 'quantity', v_qty, 'unitprice', round(v_price, 2), 'discountamount', 0,
                'costamount', NULL, 'notes', NULL, 'saleunit', NULL, 'unitfactor', 1));
        END IF;
        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
            'lineType', v_type, 'productId', v_prod, 'serviceId', v_svc, 'description', v_desc,
            'quantity', v_qty, 'unit', v_unit, 'unitFactor', v_factor, 'unitPrice', round(v_price, 2)));
    END LOOP;

    -- Enough on the shelf? (said plainly before the sale's own check)
    FOR k, v IN SELECT * FROM jsonb_each_text(v_need) LOOP
        SELECT * INTO p FROM genericproducts WHERE genericproductid = k::int;
        IF COALESCE(p.currentstock, 0) < v::numeric THEN
            RAISE EXCEPTION 'Only % % of "%" left, and this order needs %.',
                trim(to_char(COALESCE(p.currentstock, 0), 'FM999999990.###')),
                CASE WHEN lower(COALESCE(p.unitofmeasure, '')) IN ('yard', 'yd') THEN 'yards' ELSE lower(COALESCE(p.unitofmeasure, 'units')) END,
                p.productname, trim(to_char(v::numeric, 'FM999999990.###'));
        END IF;
    END LOOP;
    RETURN jsonb_build_object('items', v_items, 'rows', v_rows);
END;
$$;

-- Bill lines as one approved Generic sale, write the order lines against it and
-- record the money taken with it. Returns the sale id.
CREATE OR REPLACE FUNCTION fngenericfashion_bill(p_farmid TEXT, o genericfashionorders, p_built JSONB, p_discount NUMERIC,
    p_paid NUMERIC, p_cashaccountid INT, p_method TEXT, p_reference TEXT, p_date DATE, p_isextra BOOLEAN,
    p_paykind TEXT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_sale  INT;
    v_total NUMERIC;
    v_pay   INT;
    r       JSONB;
BEGIN
    IF COALESCE(p_paid, 0) < 0 THEN RAISE EXCEPTION 'The amount paid cannot be negative.'; END IF;
    IF COALESCE(p_discount, 0) < 0 THEN RAISE EXCEPTION 'A discount cannot be negative.'; END IF;
    IF COALESCE(p_paid, 0) > 0 AND (p_cashaccountid IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts ca
            WHERE ca.genericcashaccountid = p_cashaccountid AND ca.farmid = p_farmid)) THEN
        RAISE EXCEPTION 'Choose where the money went (cash account).';
    END IF;
    v_sale := spgenericsale_insert(
        p_farmid => p_farmid, p_saledate => p_date::timestamp, p_genericcustomerid => o.genericcustomerid,
        p_salestype => CASE WHEN o.genericcustomerid IS NULL THEN 'WalkInSale' ELSE 'CustomerSale' END,
        p_saleschannel => 'Fashion', p_salespersonstaffid => o.genericstaffid,
        p_headerdiscountamount => COALESCE(p_discount, 0), p_taxamount => 0,
        p_amountpaid => COALESCE(p_paid, 0),
        p_paymentmethod => CASE WHEN COALESCE(p_paid, 0) > 0 THEN COALESCE(NULLIF(btrim(p_method), ''), 'Cash') ELSE 'Credit' END,
        p_genericcashaccountid => CASE WHEN COALESCE(p_paid, 0) > 0 THEN p_cashaccountid END,
        p_receiptnumber => o.ordernumber || CASE WHEN p_isextra THEN '-X' || (SELECT count(DISTINCT l.genericsaleid) FROM genericfashionorderlines l
                                                     WHERE l.genericfashionorderid = o.genericfashionorderid AND l.genericsaleid IS NOT NULL) ELSE '' END,
        p_notes => CASE WHEN p_isextra THEN 'Extras on order ' ELSE 'Fashion order ' END || o.ordernumber,
        p_createdby => p_by, p_items => p_built->'items', p_applycreditamount => 0, p_taxinclusive => NULL);
    SELECT totalamount INTO v_total FROM genericsales WHERE genericsaleid = v_sale;
    IF v_total <= 0 THEN RAISE EXCEPTION 'The order comes to nothing. Check the prices and the discount.'; END IF;
    IF COALESCE(p_paid, 0) > v_total THEN
        RAISE EXCEPTION 'The amount paid (%) is more than the bill (%).', trim(to_char(p_paid, 'FM999999990.00')), trim(to_char(v_total, 'FM999999990.00'));
    END IF;
    IF o.genericcustomerid IS NULL AND COALESCE(p_paid, 0) < v_total THEN
        RAISE EXCEPTION 'A walk-in with no client record pays in full (%). Or choose the client so they can owe.', trim(to_char(v_total, 'FM999999990.00'));
    END IF;
    PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);

    FOR r IN SELECT * FROM jsonb_array_elements(p_built->'rows') LOOP
        INSERT INTO genericfashionorderlines (genericfashionorderid, farmid, linetype, genericproductid, genericserviceid,
            description, quantity, saleunit, unitfactor, unitprice, isextra, genericsaleid, createdby)
        VALUES (o.genericfashionorderid, p_farmid, r->>'lineType', NULLIF(r->>'productId', '')::int, NULLIF(r->>'serviceId', '')::int,
            r->>'description', (r->>'quantity')::numeric, r->>'unit', (r->>'unitFactor')::numeric, (r->>'unitPrice')::numeric,
            p_isextra, v_sale, p_by);
    END LOOP;

    IF COALESCE(p_paid, 0) > 0 THEN
        SELECT cp.genericcustomerpaymentid INTO v_pay FROM genericcustomerpayments cp
         WHERE cp.linkedsaleid = v_sale AND cp.farmid = p_farmid ORDER BY cp.genericcustomerpaymentid DESC LIMIT 1;
        INSERT INTO genericfashionorderpayments (genericfashionorderid, farmid, paymentid, kind, amount, paymentmethod, paymentdate, reference, createdby)
        VALUES (o.genericfashionorderid, p_farmid, v_pay, p_paykind, round(p_paid, 2), COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
            p_date, NULLIF(btrim(p_reference), ''), p_by);
    END IF;
    RETURN v_sale;
END;
$$;

-- Place an order. p_data: customerId, kind (Fabric | Sewing | Combo), lines[], discount,
-- amountPaid, cashAccountId, method, reference, orderDate, fittingDate, pickupDate,
-- staffId, measurementId, styleName, styleNotes, photoUrl, ownFabric.
-- Fabric only is handed over at once (Delivered); sewing starts at "Pending cut".
-- Returns the order id.
CREATE OR REPLACE FUNCTION spgenericfashion_order_create(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    s       genericfashionsettings := fngenericfashion_settings(p_farmid);
    ids     JSONB := spgenericfashion_setup(p_farmid);
    v_cust  INT := NULLIF(p_data->>'customerId', '')::int;
    v_kind  TEXT := COALESCE(NULLIF(p_data->>'kind', ''), 'Combo');
    v_staff INT := NULLIF(p_data->>'staffId', '')::int;
    v_meas  INT := NULLIF(p_data->>'measurementId', '')::int;
    v_date  DATE := COALESCE(NULLIF(p_data->>'orderDate', '')::date, fncompany_businessdate(p_farmid));
    v_fit   DATE;
    v_pick  DATE;
    v_lines JSONB := COALESCE(p_data->'lines', '[]'::jsonb);
    v_built JSONB;
    v_types TEXT[];
    v_seq   INT;
    o       genericfashionorders;
    v_sale  INT;
BEGIN
    IF v_kind NOT IN ('Fabric', 'Sewing', 'Combo') THEN RAISE EXCEPTION 'The order is fabric only, sewing only, or fabric and sewing.'; END IF;
    IF v_cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcustomers c WHERE c.genericcustomerid = v_cust AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'That client is not in this company''s list.';
    END IF;
    IF v_kind <> 'Fabric' AND v_cust IS NULL THEN RAISE EXCEPTION 'Choose the client: a sewing order needs a name to call when it is ready.'; END IF;
    IF v_staff IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericstaff st WHERE st.genericstaffid = v_staff AND st.farmid = p_farmid AND NOT COALESCE(st.isdeleted, FALSE)) THEN
        RAISE EXCEPTION 'The tailor chosen is not one of this company''s staff.';
    END IF;
    IF v_meas IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericfashionmeasurements m WHERE m.genericfashionmeasurementid = v_meas
            AND m.farmid = p_farmid AND m.genericcustomerid = v_cust) THEN
        RAISE EXCEPTION 'Those measurements belong to another client.';
    END IF;
    IF jsonb_typeof(v_lines) <> 'array' THEN RAISE EXCEPTION 'Add at least one line to the order.'; END IF;
    SELECT array_agg(DISTINCT COALESCE(NULLIF(x->>'lineType', ''), 'Sewing')) INTO v_types FROM jsonb_array_elements(v_lines) x;
    IF v_kind = 'Fabric' AND v_types && ARRAY['Sewing', 'Extra'] THEN RAISE EXCEPTION 'A fabric-only order has no sewing. Choose "Fabric + sewing".'; END IF;
    IF v_kind = 'Fabric' AND NOT (v_types && ARRAY['Fabric']) THEN RAISE EXCEPTION 'Add the fabric being cut.'; END IF;
    IF v_kind = 'Sewing' AND v_types && ARRAY['Fabric'] THEN RAISE EXCEPTION 'The client brings their own cloth on a sewing-only order. Choose "Fabric + sewing" to sell them fabric.'; END IF;
    IF v_kind <> 'Fabric' AND NOT (v_types && ARRAY['Sewing']) THEN RAISE EXCEPTION 'Choose the style to sew.'; END IF;
    IF v_kind = 'Combo' AND NOT (v_types && ARRAY['Fabric']) THEN RAISE EXCEPTION 'Add the fabric from the shop, or choose "Sewing only".'; END IF;

    v_built := fngenericfashion_buildlines(p_farmid, v_lines, (ids->>'extraServiceId')::int);
    v_fit  := CASE WHEN v_kind = 'Fabric' THEN NULL ELSE COALESCE(NULLIF(p_data->>'fittingDate', '')::date, v_date + s.fittingdays) END;
    v_pick := CASE WHEN v_kind = 'Fabric' THEN v_date ELSE COALESCE(NULLIF(p_data->>'pickupDate', '')::date, v_date + s.pickupdays) END;
    IF v_fit IS NOT NULL AND v_fit < v_date THEN RAISE EXCEPTION 'The fitting cannot be before the order date.'; END IF;
    IF v_pick < v_date THEN RAISE EXCEPTION 'The pickup cannot be before the order date.'; END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericfashion_orderseq:' || p_farmid));
    SELECT COALESCE(max(orderseq), 0) + 1 INTO v_seq FROM genericfashionorders WHERE farmid = p_farmid;
    INSERT INTO genericfashionorders (farmid, orderseq, ordernumber, genericcustomerid, kind, stage, orderdate, fittingdate,
        pickupdate, genericstaffid, measurementid, stylename, stylenotes, photourl, ownfabric, deliveredat, deliveredby, createdby)
    VALUES (p_farmid, v_seq, s.orderprefix || '-' || lpad(v_seq::text, 4, '0'), v_cust, v_kind,
        CASE WHEN v_kind = 'Fabric' THEN 'Delivered' ELSE 'PendingCut' END, v_date, v_fit, v_pick, v_staff, v_meas,
        NULLIF(btrim(p_data->>'styleName'), ''), NULLIF(btrim(p_data->>'styleNotes'), ''), NULLIF(p_data->>'photoUrl', ''),
        CASE WHEN v_kind = 'Sewing' THEN NULLIF(btrim(p_data->>'ownFabric'), '') END,
        CASE WHEN v_kind = 'Fabric' THEN (now() at time zone 'utc') END, CASE WHEN v_kind = 'Fabric' THEN p_by END, p_by)
    RETURNING * INTO o;

    v_sale := fngenericfashion_bill(p_farmid, o, v_built, NULLIF(p_data->>'discount', '')::numeric,
        NULLIF(p_data->>'amountPaid', '')::numeric, NULLIF(p_data->>'cashAccountId', '')::int, p_data->>'method',
        p_data->>'reference', v_date, FALSE, CASE WHEN v_kind = 'Fabric' THEN 'Payment' ELSE 'Deposit' END, p_by);
    UPDATE genericfashionorders SET genericsaleid = v_sale WHERE genericfashionorderid = o.genericfashionorderid;
    PERFORM fngenericfashion_log(p_farmid, o.genericfashionorderid, NULL, o.stage,
        CASE WHEN v_kind = 'Fabric' THEN 'Fabric sold and handed over' ELSE 'Order taken' END, p_by);
    RETURN o.genericfashionorderid;
END;
$$;

-- One card of the board / list.
CREATE OR REPLACE FUNCTION fngenericfashion_ordercard(p_farmid TEXT, o genericfashionorders)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'orderId', o.genericfashionorderid, 'orderNumber', o.ordernumber, 'kind', o.kind, 'stage', o.stage,
        'orderDate', o.orderdate, 'fittingDate', o.fittingdate, 'pickupDate', o.pickupdate,
        'customerId', o.genericcustomerid, 'customerName', c.customername, 'customerPhone', c.phonenumber,
        'staffId', o.genericstaffid, 'staffName', fngenericfashion_staffname(p_farmid, o.genericstaffid),
        'styleName', o.stylename, 'hasPhoto', o.photourl IS NOT NULL,
        'summary', (SELECT string_agg(l.description || CASE WHEN l.linetype = 'Fabric'
                        THEN ' (' || trim(to_char(l.quantity, 'FM999999990.###')) || ' ' || lower(COALESCE(l.saleunit, 'yard')) || ')' ELSE '' END,
                        ', ' ORDER BY l.genericfashionorderlineid)
                    FROM genericfashionorderlines l WHERE l.genericfashionorderid = o.genericfashionorderid AND NOT l.isextra),
        'overdue', o.stage NOT IN ('Delivered', 'Cancelled') AND o.pickupdate < fncompany_businessdate(p_farmid),
        'totals', fngenericfashion_ordertotals(p_farmid, o.genericfashionorderid))
    FROM (SELECT 1) z
    LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid AND c.farmid = o.farmid;
$$;

-- The board: every order in progress, plus orders delivered or cancelled in the
-- last p_days days.
CREATE OR REPLACE FUNCTION spgenericfashion_order_list(p_farmid TEXT, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericfashion_ordercard(p_farmid, o) ORDER BY o.pickupdate NULLS LAST, o.orderseq), '[]'::jsonb)
    FROM genericfashionorders o
    WHERE o.farmid = p_farmid
      AND (o.stage NOT IN ('Delivered', 'Cancelled')
           OR o.updatedat >= (now() at time zone 'utc') - make_interval(days => GREATEST(COALESCE(p_days, 30), 0)));
$$;

CREATE OR REPLACE FUNCTION spgenericfashion_order_get(p_farmid TEXT, p_orderid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE o genericfashionorders;
BEGIN
    SELECT * INTO o FROM genericfashionorders WHERE genericfashionorderid = p_orderid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN fngenericfashion_ordercard(p_farmid, o) || jsonb_build_object(
        'styleNotes', o.stylenotes, 'photoUrl', o.photourl, 'ownFabric', o.ownfabric,
        'measurementId', o.measurementid,
        'measurement', (SELECT fngenericfashion_measurejson(m) FROM genericfashionmeasurements m WHERE m.genericfashionmeasurementid = o.measurementid),
        'deliveredAt', o.deliveredat, 'deliveredBy', o.deliveredby, 'cancelReason', o.cancelreason, 'cancelledAt', o.cancelledat,
        'createdBy', o.createdby, 'createdAt', o.createdat, 'saleId', o.genericsaleid,
        'nextStages', to_jsonb(fngenericfashion_nextstages(o.stage)),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'lineId', l.genericfashionorderlineid, 'lineType', l.linetype, 'productId', l.genericproductid,
                'serviceId', l.genericserviceid, 'description', l.description, 'quantity', l.quantity,
                'unit', l.saleunit, 'unitFactor', l.unitfactor, 'unitPrice', l.unitprice,
                'amount', round(l.quantity * l.unitprice, 2), 'isExtra', l.isextra, 'saleId', l.genericsaleid)
                ORDER BY l.genericfashionorderlineid)
            FROM genericfashionorderlines l WHERE l.genericfashionorderid = o.genericfashionorderid), '[]'::jsonb),
        'bills', COALESCE((SELECT jsonb_agg(jsonb_build_object('saleId', sa.genericsaleid, 'receiptNumber', sa.receiptnumber,
                'date', sa.saledate, 'total', sa.totalamount, 'tax', sa.taxamount, 'discount', sa.discountamount,
                'balance', sa.balance, 'status', sa.status) ORDER BY sa.genericsaleid)
            FROM genericsales sa WHERE sa.farmid = p_farmid AND sa.genericsaleid IN
                (SELECT DISTINCT l.genericsaleid FROM genericfashionorderlines l WHERE l.genericfashionorderid = o.genericfashionorderid)), '[]'::jsonb),
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pm.genericfashionorderpaymentid, 'paymentId', pm.paymentid,
                'kind', pm.kind, 'amount', pm.amount, 'method', pm.paymentmethod, 'date', pm.paymentdate,
                'reference', pm.reference, 'by', pm.createdby) ORDER BY pm.genericfashionorderpaymentid)
            FROM genericfashionorderpayments pm WHERE pm.genericfashionorderid = o.genericfashionorderid), '[]'::jsonb),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('from', h.fromstage, 'to', h.tostage, 'note', h.note,
                'by', h.changedby, 'at', h.changedat) ORDER BY h.genericfashionorderhistoryid)
            FROM genericfashionorderhistory h WHERE h.genericfashionorderid = o.genericfashionorderid), '[]'::jsonb));
END;
$$;

-- Change the ticket: tailor, dates, style, photo, measurements, client's cloth.
CREATE OR REPLACE FUNCTION spgenericfashion_order_update(p_farmid TEXT, p_orderid INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    o       genericfashionorders := fngenericfashion_lockorder(p_farmid, p_orderid);
    v_staff INT := CASE WHEN p_data ? 'staffId' THEN NULLIF(p_data->>'staffId', '')::int ELSE o.genericstaffid END;
    v_meas  INT := CASE WHEN p_data ? 'measurementId' THEN NULLIF(p_data->>'measurementId', '')::int ELSE o.measurementid END;
    v_fit   DATE := CASE WHEN p_data ? 'fittingDate' THEN NULLIF(p_data->>'fittingDate', '')::date ELSE o.fittingdate END;
    v_pick  DATE := CASE WHEN p_data ? 'pickupDate' THEN NULLIF(p_data->>'pickupDate', '')::date ELSE o.pickupdate END;
BEGIN
    PERFORM fngenericfashion_mustbeopen(o);
    IF v_staff IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericstaff st WHERE st.genericstaffid = v_staff AND st.farmid = p_farmid AND NOT COALESCE(st.isdeleted, FALSE)) THEN
        RAISE EXCEPTION 'The tailor chosen is not one of this company''s staff.';
    END IF;
    IF v_meas IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericfashionmeasurements m WHERE m.genericfashionmeasurementid = v_meas
            AND m.farmid = p_farmid AND m.genericcustomerid = o.genericcustomerid) THEN
        RAISE EXCEPTION 'Those measurements belong to another client.';
    END IF;
    IF v_fit IS NOT NULL AND v_fit < o.orderdate THEN RAISE EXCEPTION 'The fitting cannot be before the order date.'; END IF;
    IF v_pick IS NOT NULL AND v_pick < o.orderdate THEN RAISE EXCEPTION 'The pickup cannot be before the order date.'; END IF;
    UPDATE genericfashionorders SET genericstaffid = v_staff, measurementid = v_meas, fittingdate = v_fit, pickupdate = v_pick,
        stylename  = CASE WHEN p_data ? 'styleName'  THEN NULLIF(btrim(p_data->>'styleName'), '')  ELSE stylename END,
        stylenotes = CASE WHEN p_data ? 'styleNotes' THEN NULLIF(btrim(p_data->>'styleNotes'), '') ELSE stylenotes END,
        photourl   = CASE WHEN p_data ? 'photoUrl'   THEN NULLIF(p_data->>'photoUrl', '')           ELSE photourl END,
        ownfabric  = CASE WHEN p_data ? 'ownFabric'  THEN NULLIF(btrim(p_data->>'ownFabric'), '')  ELSE ownfabric END,
        updatedat = (now() at time zone 'utc')
    WHERE genericfashionorderid = p_orderid;
    IF v_staff IS DISTINCT FROM o.genericstaffid THEN
        PERFORM fngenericfashion_log(p_farmid, p_orderid, NULL, NULL,
            CASE WHEN v_staff IS NULL THEN 'Tailor taken off the order'
                 ELSE 'Given to ' || COALESCE(fngenericfashion_staffname(p_farmid, v_staff), 'staff') END, p_by);
    END IF;
    IF v_pick IS DISTINCT FROM o.pickupdate THEN
        PERFORM fngenericfashion_log(p_farmid, p_orderid, NULL, NULL,
            'Pickup moved to ' || COALESCE(to_char(v_pick, 'DD Mon YYYY'), 'no date'), p_by);
    END IF;
END;
$$;

-- Move the order through the workshop. Alterations needs a note (what to change).
CREATE OR REPLACE FUNCTION spgenericfashion_order_move(p_farmid TEXT, p_orderid INT, p_stage TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE o genericfashionorders := fngenericfashion_lockorder(p_farmid, p_orderid);
BEGIN
    PERFORM fngenericfashion_mustbeopen(o);
    IF p_stage = o.stage THEN RETURN; END IF;
    IF p_stage = 'Delivered' THEN RAISE EXCEPTION 'Use "Hand over" to deliver the order (it checks the balance).'; END IF;
    IF p_stage = 'Cancelled' THEN RAISE EXCEPTION 'Use "Cancel order" (it gives back the stock and the money).'; END IF;
    IF NOT (p_stage = ANY (fngenericfashion_nextstages(o.stage))) THEN
        RAISE EXCEPTION 'An order at "%" cannot go to "%".', fngenericfashion_stagelabel(o.stage), fngenericfashion_stagelabel(p_stage);
    END IF;
    IF p_stage = 'Alterations' AND NULLIF(btrim(p_note), '') IS NULL THEN
        RAISE EXCEPTION 'Write what needs adjusting.';
    END IF;
    UPDATE genericfashionorders SET stage = p_stage, stagechangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE genericfashionorderid = p_orderid;
    PERFORM fngenericfashion_log(p_farmid, p_orderid, o.stage, p_stage, p_note, p_by);
END;
$$;

-- Add extra yards, trims or work at a fitting: one more approved sale.
-- p_data: lines[], discount, amountPaid, cashAccountId, method, reference, note.
CREATE OR REPLACE FUNCTION spgenericfashion_order_extras(p_farmid TEXT, p_orderid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    o       genericfashionorders := fngenericfashion_lockorder(p_farmid, p_orderid);
    ids     JSONB := spgenericfashion_setup(p_farmid);
    v_built JSONB;
    v_sale  INT;
BEGIN
    PERFORM fngenericfashion_mustbeopen(o);
    v_built := fngenericfashion_buildlines(p_farmid, p_data->'lines', (ids->>'extraServiceId')::int);
    v_sale := fngenericfashion_bill(p_farmid, o, v_built, NULLIF(p_data->>'discount', '')::numeric,
        NULLIF(p_data->>'amountPaid', '')::numeric, NULLIF(p_data->>'cashAccountId', '')::int, p_data->>'method',
        p_data->>'reference', fncompany_businessdate(p_farmid), TRUE, 'Payment', p_by);
    UPDATE genericfashionorders SET updatedat = (now() at time zone 'utc') WHERE genericfashionorderid = p_orderid;
    PERFORM fngenericfashion_log(p_farmid, p_orderid, NULL, NULL,
        'Added: ' || (SELECT string_agg(l.description, ', ') FROM genericfashionorderlines l WHERE l.genericsaleid = v_sale)
        || ' (' || trim(to_char((SELECT totalamount FROM genericsales WHERE genericsaleid = v_sale), 'FM999999990.00')) || ')'
        || COALESCE('. ' || NULLIF(btrim(p_data->>'note'), ''), ''), p_by);
    RETURN v_sale;
END;
$$;

-- Take money on the order: a Generic customer payment shared over the order's
-- bills that are still owed, oldest first.
CREATE OR REPLACE FUNCTION spgenericfashion_order_pay(p_farmid TEXT, p_orderid INT, p_amount NUMERIC, p_method TEXT,
    p_date DATE, p_cashaccountid INT, p_reference TEXT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    o       genericfashionorders := fngenericfashion_lockorder(p_farmid, p_orderid);
    v_amt   NUMERIC := round(p_amount, 2);
    v_left  NUMERIC;
    v_owed  NUMERIC;
    v_alloc JSONB := '[]'::jsonb;
    v_pay   INT;
    b       RECORD;
BEGIN
    IF o.stage = 'Cancelled' THEN RAISE EXCEPTION 'This order is cancelled.'; END IF;
    IF o.genericcustomerid IS NULL THEN RAISE EXCEPTION 'This order was paid in full at the counter.'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.'; END IF;
    IF p_cashaccountid IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts ca WHERE ca.genericcashaccountid = p_cashaccountid AND ca.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose where the money went (cash account).';
    END IF;
    v_owed := (fngenericfashion_ordertotals(p_farmid, p_orderid)->>'balance')::numeric;
    IF v_owed <= 0 THEN RAISE EXCEPTION 'The order is already paid in full.'; END IF;
    IF v_amt > v_owed THEN RAISE EXCEPTION 'Only % is owed on this order.', trim(to_char(v_owed, 'FM999999990.00')); END IF;
    v_left := v_amt;
    FOR b IN SELECT sa.genericsaleid, sa.balance FROM genericsales sa
             WHERE sa.farmid = p_farmid AND sa.status = 'Approved' AND sa.balance > 0
               AND sa.genericsaleid IN (SELECT DISTINCT l.genericsaleid FROM genericfashionorderlines l WHERE l.genericfashionorderid = p_orderid)
             ORDER BY sa.genericsaleid LOOP
        EXIT WHEN v_left <= 0;
        v_alloc := v_alloc || jsonb_build_array(jsonb_build_object('saleid', b.genericsaleid, 'amount', LEAST(b.balance, v_left)));
        v_left := v_left - LEAST(b.balance, v_left);
    END LOOP;
    v_pay := spgenericcustomerpayment_record(
        p_farmid => p_farmid, p_customerid => o.genericcustomerid, p_amount => v_amt, p_allocations => v_alloc,
        p_paymentmethod => COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
        p_paymentdate => COALESCE(p_date, fncompany_businessdate(p_farmid))::timestamp,
        p_cashaccountid => p_cashaccountid, p_reference => NULLIF(btrim(p_reference), ''),
        p_notes => 'Payment on fashion order ' || o.ordernumber, p_createdby => p_by);
    INSERT INTO genericfashionorderpayments (genericfashionorderid, farmid, paymentid, kind, amount, paymentmethod, paymentdate, reference, createdby)
    VALUES (p_orderid, p_farmid, v_pay, 'Payment', v_amt, COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
        COALESCE(p_date, fncompany_businessdate(p_farmid)), NULLIF(btrim(p_reference), ''), p_by);
    UPDATE genericfashionorders SET updatedat = (now() at time zone 'utc') WHERE genericfashionorderid = p_orderid;
    PERFORM fngenericfashion_log(p_farmid, p_orderid, NULL, NULL,
        'Payment ' || trim(to_char(v_amt, 'FM999999990.00')) || ' (' || COALESCE(NULLIF(btrim(p_method), ''), 'Cash') || ')', p_by);
    RETURN v_pay;
END;
$$;

-- Hand the garment over. With money still owed it needs p_letowe (the client
-- owes it on their balance).
CREATE OR REPLACE FUNCTION spgenericfashion_order_deliver(p_farmid TEXT, p_orderid INT, p_note TEXT, p_letowe BOOLEAN, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    o      genericfashionorders := fngenericfashion_lockorder(p_farmid, p_orderid);
    v_owed NUMERIC;
BEGIN
    PERFORM fngenericfashion_mustbeopen(o);
    IF o.stage <> 'ReadyForPickup' THEN RAISE EXCEPTION 'Move the order to "Ready for pickup" first.'; END IF;
    v_owed := (fngenericfashion_ordertotals(p_farmid, p_orderid)->>'balance')::numeric;
    IF v_owed > 0 AND NOT COALESCE(p_letowe, FALSE) THEN
        RAISE EXCEPTION '% is still owed. Take the payment first, or tick "Let the client owe the rest".', trim(to_char(v_owed, 'FM999999990.00'));
    END IF;
    UPDATE genericfashionorders SET stage = 'Delivered', deliveredat = (now() at time zone 'utc'), deliveredby = p_by,
        stagechangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE genericfashionorderid = p_orderid;
    PERFORM fngenericfashion_log(p_farmid, p_orderid, o.stage, 'Delivered',
        concat_ws('. ', 'Handed over', CASE WHEN v_owed > 0 THEN trim(to_char(v_owed, 'FM999999990.00')) || ' left owing' END,
                  NULLIF(btrim(p_note), '')), p_by);
END;
$$;

-- Cancel an order not yet delivered: each of its bills is reversed the Generic
-- way (stock back on the shelf). Money taken stays as the client's credit, or with
-- p_refund it is paid back from the account it went into.
CREATE OR REPLACE FUNCTION spgenericfashion_order_cancel(p_farmid TEXT, p_orderid INT, p_reason TEXT, p_refund BOOLEAN, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    o        genericfashionorders := fngenericfashion_lockorder(p_farmid, p_orderid);
    b        RECORD;
    v_state  JSONB;
    v_handle JSONB;
    v_paid   NUMERIC;
BEGIN
    PERFORM fngenericfashion_mustbeopen(o);
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for cancelling.'; END IF;
    v_paid := (fngenericfashion_ordertotals(p_farmid, p_orderid)->>'paid')::numeric;
    FOR b IN SELECT sa.genericsaleid FROM genericsales sa
             WHERE sa.farmid = p_farmid AND sa.status = 'Approved'
               AND sa.genericsaleid IN (SELECT DISTINCT l.genericsaleid FROM genericfashionorderlines l WHERE l.genericfashionorderid = p_orderid)
             ORDER BY sa.genericsaleid DESC LOOP
        v_handle := '{}'::jsonb;
        IF COALESCE(p_refund, FALSE) THEN
            v_state := fngenericsale_reversalstate(p_farmid, b.genericsaleid);
            SELECT COALESCE(jsonb_object_agg(x->>'key', 'ReversePayment'), '{}'::jsonb) INTO v_handle
            FROM jsonb_array_elements(COALESCE(v_state->'payments', '[]'::jsonb)) x;
        END IF;
        PERFORM spgenericsale_reverse(p_farmid, b.genericsaleid, 'Other', 'Fashion order ' || o.ordernumber || ' cancelled: ' || btrim(p_reason),
            v_handle, NULL, NULL, p_by);
    END LOOP;
    UPDATE genericfashionorders SET stage = 'Cancelled', cancelreason = btrim(p_reason), cancelledat = (now() at time zone 'utc'),
        stagechangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE genericfashionorderid = p_orderid;
    PERFORM fngenericfashion_log(p_farmid, p_orderid, o.stage, 'Cancelled', btrim(p_reason)
        || CASE WHEN v_paid > 0 THEN '. ' || trim(to_char(v_paid, 'FM999999990.00'))
                || CASE WHEN COALESCE(p_refund, FALSE) THEN ' paid back' ELSE ' kept as the client''s credit' END ELSE '' END, p_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericfashion_reports(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH ot AS (
        SELECT o.*, fngenericfashion_ordertotals(p_farmid, o.genericfashionorderid) AS t
        FROM genericfashionorders o WHERE o.farmid = p_farmid
    ), placed AS (
        SELECT * FROM ot WHERE orderdate BETWEEN p_from AND p_to AND stage <> 'Cancelled'
    ), ln AS (
        SELECT l.*, o.orderdate FROM genericfashionorderlines l
        JOIN genericfashionorders o ON o.genericfashionorderid = l.genericfashionorderid
        JOIN genericsales sa ON sa.genericsaleid = l.genericsaleid AND sa.status = 'Approved'
        WHERE o.farmid = p_farmid AND sa.saledate::date BETWEEN p_from AND p_to
    )
    SELECT jsonb_build_object(
        'summary', jsonb_build_object(
            'placed',     (SELECT count(*) FROM placed),
            'fabricOnly', (SELECT count(*) FROM placed WHERE kind = 'Fabric'),
            'delivered',  (SELECT count(*) FROM ot WHERE stage = 'Delivered' AND kind <> 'Fabric' AND deliveredat::date BETWEEN p_from AND p_to),
            'cancelled',  (SELECT count(*) FROM ot WHERE stage = 'Cancelled' AND cancelledat::date BETWEEN p_from AND p_to),
            'inProgress', (SELECT count(*) FROM ot WHERE stage NOT IN ('Delivered', 'Cancelled')),
            'overdue',    (SELECT count(*) FROM ot WHERE stage NOT IN ('Delivered', 'Cancelled') AND pickupdate < fncompany_businessdate(p_farmid)),
            'billed',     (SELECT COALESCE(SUM(sa.totalamount), 0) FROM genericsales sa
                           WHERE sa.farmid = p_farmid AND sa.status = 'Approved' AND sa.saledate::date BETWEEN p_from AND p_to
                             AND sa.genericsaleid IN (SELECT l.genericsaleid FROM genericfashionorderlines l WHERE l.farmid = p_farmid)),
            'fabricSales', (SELECT COALESCE(round(SUM(quantity * unitprice), 2), 0) FROM ln WHERE linetype = 'Fabric'),
            'sewing',     (SELECT COALESCE(round(SUM(quantity * unitprice), 2), 0) FROM ln WHERE linetype IN ('Sewing', 'Extra')),
            'trims',      (SELECT COALESCE(round(SUM(quantity * unitprice), 2), 0) FROM ln WHERE linetype = 'Trim'),
            'yards',      (SELECT COALESCE(SUM(quantity * unitfactor), 0) FROM ln WHERE linetype = 'Fabric'),
            'owed',       (SELECT COALESCE(SUM((t->>'balance')::numeric), 0) FROM ot WHERE stage <> 'Cancelled')),
        'stages', (SELECT COALESCE(jsonb_object_agg(stage, n), '{}'::jsonb) FROM
                   (SELECT stage, count(*) AS n FROM ot WHERE stage NOT IN ('Delivered', 'Cancelled') GROUP BY stage) s),
        'fabrics', (SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'yards')::numeric DESC), '[]'::jsonb) FROM (
            SELECT jsonb_build_object('productId', ln.genericproductid, 'name', p.productname,
                     'yards', SUM(ln.quantity * ln.unitfactor), 'value', round(SUM(ln.quantity * ln.unitprice), 2),
                     'inStock', p.currentstock) AS x
            FROM ln LEFT JOIN genericproducts p ON p.genericproductid = ln.genericproductid
            WHERE ln.linetype = 'Fabric' GROUP BY ln.genericproductid, p.productname, p.currentstock) f),
        'styles', (SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'value')::numeric DESC), '[]'::jsonb) FROM (
            SELECT jsonb_build_object('description', description, 'pieces', SUM(quantity),
                     'value', round(SUM(quantity * unitprice), 2)) AS x
            FROM ln WHERE linetype IN ('Sewing', 'Extra') GROUP BY description) s),
        'tailors', (SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'delivered')::int DESC), '[]'::jsonb) FROM (
            SELECT jsonb_build_object('staffId', o.genericstaffid, 'name', fngenericfashion_staffname(p_farmid, o.genericstaffid),
                     'delivered', count(*) FILTER (WHERE o.stage = 'Delivered' AND o.deliveredat::date BETWEEN p_from AND p_to),
                     'inProgress', count(*) FILTER (WHERE o.stage NOT IN ('Delivered', 'Cancelled')),
                     'pieces', COALESCE(SUM((SELECT SUM(l.quantity) FROM genericfashionorderlines l
                                 WHERE l.genericfashionorderid = o.genericfashionorderid AND l.linetype = 'Sewing'))
                               FILTER (WHERE o.stage = 'Delivered' AND o.deliveredat::date BETWEEN p_from AND p_to), 0)) AS x
            FROM ot o WHERE o.genericstaffid IS NOT NULL AND o.kind <> 'Fabric' GROUP BY o.genericstaffid) t),
        'overdue', (SELECT COALESCE(jsonb_agg(jsonb_build_object('orderId', o.genericfashionorderid, 'orderNumber', o.ordernumber,
                     'customerName', c.customername, 'customerPhone', c.phonenumber, 'stage', o.stage,
                     'pickupDate', o.pickupdate, 'balance', (o.t->>'balance')::numeric) ORDER BY o.pickupdate), '[]'::jsonb)
                    FROM ot o LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid
                    WHERE o.stage NOT IN ('Delivered', 'Cancelled') AND o.pickupdate < fncompany_businessdate(p_farmid)),
        'balances', (SELECT COALESCE(jsonb_agg(jsonb_build_object('orderId', o.genericfashionorderid, 'orderNumber', o.ordernumber,
                     'customerName', c.customername, 'customerPhone', c.phonenumber, 'stage', o.stage,
                     'total', (o.t->>'total')::numeric, 'balance', (o.t->>'balance')::numeric) ORDER BY o.orderdate), '[]'::jsonb)
                    FROM ot o LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid
                    WHERE o.stage <> 'Cancelled' AND (o.t->>'balance')::numeric > 0));
$$;
