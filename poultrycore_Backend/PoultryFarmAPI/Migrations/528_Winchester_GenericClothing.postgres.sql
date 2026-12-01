-- 528_Winchester_GenericClothing.postgres.sql
--
-- Clothing & shoe shop for Generic companies whose industry template is "Clothing"
-- (Ghana: new stock from wholesalers, and second-hand "bend-down / fose" stock that
-- arrives as a sealed Bill / Bale of 45-100 kg and is opened and sorted into pieces).
--
--  1. genericclothingsettings : whether the shop sells new stock, second-hand, or both.
--  2. genericclothingstyles   : a style ("Men's slim jeans") that groups its variants.
--  3. genericclothingitems    : clothing details on top of a Generic product: department,
--                               subtype, who it is for, grade, how it was acquired, size
--                               scale, size, colour, lowest price, and whether the product
--                               is a BALE (bought whole, opened later). Every size x colour
--                               variant is its own Generic product, so purchases, sales,
--                               POS, stock movements, losses, credit and the P&L work on
--                               clothing exactly as on any other product.
--  4. genericclothingbales (+ genericclothingbalepieces): opening a bale.
--       - The bale is bought on a normal Generic purchase as a product with unit "bale",
--         so supplier, cash, payables and the P&L "Inventory purchases" line already work.
--       - Opening takes 1 bale out of stock (movement TransferOut, reference BaleOpening)
--         and puts the sorted pieces in (TransferIn), sharing the bale's cost over them
--         (equally, or in proportion to their selling prices). Moving stock between
--         products changes no expense or income, so the P&L is not touched.
--       - Each piece's stock is a lot in genericproductbatches (515) numbered with the
--         bale code, so the 515 trigger keeps how much of each bale is left as pieces
--         sell (oldest stock first when there is no expiry). That gives each bale's
--         cost recovery.
--       - Rejects (torn, stained) are counted on the bale; they never entered stock.
--       - A bale can be reversed while none of its pieces has left stock.
--  5. spgenericclothing_report : sales and stock per clothing item for a period.
--  6. spgenericbusinesstemplate_apply_extended: + 'Clothing' (maps to Retail, seeds
--     clothing income and expense categories). Body is the LIVE body (identical to 362)
--     with only the marked "528" lines added.
--
-- No other existing function is changed. Safe to run twice. No BEGIN/COMMIT (RunMigration rule).

-- ---------------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericclothingsettings (
    farmid          VARCHAR(450) PRIMARY KEY,
    stockmode       VARCHAR(20)  NOT NULL DEFAULT 'Both',
    allowbelowcost  BOOLEAN      NOT NULL DEFAULT FALSE,
    slowdays        INT          NOT NULL DEFAULT 60,
    updatedby       TEXT NULL,
    updatedat       TIMESTAMP    NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    CONSTRAINT ck_genericclothingsettings_mode CHECK (stockmode IN ('Both', 'New', 'SecondHand')),
    CONSTRAINT ck_genericclothingsettings_slow CHECK (slowdays BETWEEN 7 AND 730)
);

-- ---------------------------------------------------------------------------
-- 2. Styles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericclothingstyles (
    genericclothingstyleid   SERIAL PRIMARY KEY,
    farmid                   VARCHAR(450) NOT NULL,
    stylename                VARCHAR(200) NOT NULL,
    department               VARCHAR(30)  NOT NULL DEFAULT 'Clothing',
    subtype                  VARCHAR(80)  NULL,
    demographic              VARCHAR(20)  NULL,
    grade                    VARCHAR(20)  NOT NULL DEFAULT 'New',
    acquisitionmode          VARCHAR(20)  NOT NULL DEFAULT 'New',
    sizescale                VARCHAR(30)  NULL,
    brand                    VARCHAR(100) NULL,
    genericproductcategoryid INT NULL,
    notes                    VARCHAR(1000) NULL,
    isdeleted                BOOLEAN NOT NULL DEFAULT FALSE,
    createdby                TEXT NULL,
    createdat                TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat                TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericclothingstyles_farm ON genericclothingstyles (farmid);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericclothingstyles_name
    ON genericclothingstyles (farmid, lower(stylename)) WHERE isdeleted = FALSE;

-- ---------------------------------------------------------------------------
-- 3. Clothing details on a product
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericclothingitems (
    genericproductid        INT PRIMARY KEY,
    farmid                  VARCHAR(450) NOT NULL,
    genericclothingstyleid  INT NULL REFERENCES genericclothingstyles (genericclothingstyleid),
    department              VARCHAR(30)  NOT NULL DEFAULT 'Clothing',
    subtype                 VARCHAR(80)  NULL,
    demographic             VARCHAR(20)  NULL,
    grade                   VARCHAR(20)  NOT NULL DEFAULT 'New',
    acquisitionmode         VARCHAR(20)  NOT NULL DEFAULT 'New',
    sizescale               VARCHAR(30)  NULL,
    size                    VARCHAR(30)  NULL,
    colour                  VARCHAR(40)  NULL,
    isbale                  BOOLEAN      NOT NULL DEFAULT FALSE,
    minimumprice            NUMERIC(18, 2) NULL,
    createdat               TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat               TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedby               TEXT NULL,
    CONSTRAINT ck_genericclothingitems_minprice CHECK (minimumprice IS NULL OR minimumprice >= 0)
);
CREATE INDEX IF NOT EXISTS ix_genericclothingitems_farm  ON genericclothingitems (farmid);
CREATE INDEX IF NOT EXISTS ix_genericclothingitems_style ON genericclothingitems (genericclothingstyleid);

-- One style never has two live variants of the same size and colour: checked in
-- spgenericclothing_style_save (an index cannot see that a product was deleted).

-- The allowed codes (one place, used by every save function).
CREATE OR REPLACE FUNCTION fngenericclothing_check(
    p_department TEXT, p_demographic TEXT, p_grade TEXT, p_acquisition TEXT)
RETURNS VOID LANGUAGE plpgsql IMMUTABLE AS $fn$
BEGIN
    IF p_department IS NULL OR p_department NOT IN ('Clothing', 'KidsBaby', 'Footwear', 'SlippersSandals', 'Accessories') THEN
        RAISE EXCEPTION 'Department must be Clothing, Kids & Baby Wear, Footwear, Slippers & Sandals or Accessories.';
    END IF;
    IF p_demographic IS NOT NULL AND p_demographic NOT IN ('Men', 'Women', 'UnisexAdult', 'BabyInfant', 'KidsYouth', 'UnisexKids') THEN
        RAISE EXCEPTION 'Who it is for must be Men, Women, Unisex adult, Baby / infant, Kids / youth or Unisex kids.';
    END IF;
    IF p_grade IS NULL OR p_grade NOT IN ('A', 'B', 'C', 'New', 'Ungraded') THEN
        RAISE EXCEPTION 'Grade must be A, B, C / Mixed, Brand new or Ungraded.';
    END IF;
    IF p_acquisition IS NULL OR p_acquisition NOT IN ('Bale', 'Loose', 'Pack', 'New') THEN
        RAISE EXCEPTION 'Source must be Full bill / bale, Loose pieces, Supplier pack or New / branded stock.';
    END IF;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Bales
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericclothingbales (
    genericclothingbaleid SERIAL PRIMARY KEY,
    farmid                VARCHAR(450) NOT NULL,
    balecode              VARCHAR(40)  NOT NULL,
    baleproductid         INT          NOT NULL,
    genericpurchaseid     INT          NULL,
    grade                 VARCHAR(20)  NOT NULL DEFAULT 'Ungraded',
    department            VARCHAR(30)  NULL,
    subtype               VARCHAR(80)  NULL,
    weightkg              NUMERIC(10, 2) NULL,
    balecost              NUMERIC(18, 2) NOT NULL DEFAULT 0,
    piecesgood            NUMERIC(18, 4) NOT NULL DEFAULT 0,
    piecesreject          NUMERIC(18, 4) NOT NULL DEFAULT 0,
    allocation            VARCHAR(20)  NOT NULL DEFAULT 'Equal',
    openeddate            DATE         NOT NULL DEFAULT CURRENT_DATE,
    status                VARCHAR(20)  NOT NULL DEFAULT 'Opened',
    notes                 VARCHAR(1000) NULL,
    createdby             TEXT NULL,
    createdat             TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reversedby            TEXT NULL,
    reversedat            TIMESTAMP NULL,
    CONSTRAINT ck_genericclothingbales_status CHECK (status IN ('Opened', 'Reversed')),
    CONSTRAINT ck_genericclothingbales_alloc  CHECK (allocation IN ('Equal', 'BySellingPrice')),
    CONSTRAINT ck_genericclothingbales_cost   CHECK (balecost >= 0),
    CONSTRAINT ck_genericclothingbales_weight CHECK (weightkg IS NULL OR weightkg > 0),
    CONSTRAINT ck_genericclothingbales_reject CHECK (piecesreject >= 0)
);
CREATE INDEX IF NOT EXISTS ix_genericclothingbales_farm ON genericclothingbales (farmid, openeddate);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericclothingbales_code
    ON genericclothingbales (farmid, lower(balecode)) WHERE status = 'Opened';

CREATE TABLE IF NOT EXISTS genericclothingbalepieces (
    genericclothingbalepieceid SERIAL PRIMARY KEY,
    genericclothingbaleid      INT NOT NULL REFERENCES genericclothingbales (genericclothingbaleid),
    farmid                     VARCHAR(450) NOT NULL,
    genericproductid           INT NOT NULL,
    quantity                   NUMERIC(18, 4) NOT NULL,
    unitcost                   NUMERIC(18, 4) NOT NULL DEFAULT 0,
    sellingprice               NUMERIC(18, 2) NULL,
    genericproductbatchid      INT NULL,
    CONSTRAINT ck_genericclothingbalepieces_qty CHECK (quantity > 0)
);
CREATE INDEX IF NOT EXISTS ix_genericclothingbalepieces_bale ON genericclothingbalepieces (genericclothingbaleid);

-- ===========================================================================
-- Settings functions
-- ===========================================================================
CREATE OR REPLACE FUNCTION spgenericclothing_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $fn$
    SELECT jsonb_build_object(
        'stockMode',      COALESCE(s.stockmode, 'Both'),
        'allowBelowCost', COALESCE(s.allowbelowcost, FALSE),
        'slowDays',       COALESCE(s.slowdays, 60),
        'saved',          s.farmid IS NOT NULL)
    FROM (SELECT 1) one
    LEFT JOIN genericclothingsettings s ON s.farmid = p_farmid;
$fn$;

CREATE OR REPLACE FUNCTION spgenericclothing_settings_save(
    p_farmid TEXT, p_stockmode TEXT, p_allowbelowcost BOOLEAN, p_slowdays INT DEFAULT 60, p_by TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    IF p_stockmode NOT IN ('Both', 'New', 'SecondHand') THEN
        RAISE EXCEPTION 'Stock must be Both, New or SecondHand.';
    END IF;
    IF COALESCE(p_slowdays, 60) NOT BETWEEN 7 AND 730 THEN
        RAISE EXCEPTION 'Slow stock days must be between 7 and 730.';
    END IF;
    INSERT INTO genericclothingsettings AS s (farmid, stockmode, allowbelowcost, slowdays, updatedby, updatedat)
    VALUES (p_farmid, p_stockmode, COALESCE(p_allowbelowcost, FALSE), COALESCE(p_slowdays, 60), p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE
        SET stockmode = EXCLUDED.stockmode, allowbelowcost = EXCLUDED.allowbelowcost,
            slowdays = EXCLUDED.slowdays, updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
END
$fn$;

-- ===========================================================================
-- Items (every sellable product, with clothing details when it has them)
-- ===========================================================================
CREATE OR REPLACE FUNCTION spgenericclothing_items_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $fn$
    SELECT COALESCE(jsonb_agg(x.j ORDER BY x.k), '[]'::jsonb)
    FROM (
        SELECT lower(COALESCE(st.stylename, p.productname)) || '|' || lower(COALESCE(ci.size, '')) || '|' || lower(COALESCE(ci.colour, '')) AS k,
               jsonb_build_object(
            'genericProductId',       p.genericproductid,
            'productName',            p.productname,
            'sku',                    p.sku,
            'barcode',                p.barcode,
            'categoryName',           c.name,
            'baseUnit',               COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'piece'),
            'sellingPrice',           COALESCE(p.sellingprice, 0),
            'costPrice',              COALESCE(p.costprice, 0),
            'currentStock',           COALESCE(p.currentstock, 0),
            'minimumStockAlert',      COALESCE(p.minimumstockalert, 0),
            'trackInventory',         COALESCE(p.trackinventory, TRUE),
            'isActive',               COALESCE(p.isactive, TRUE),
            'canSell',                COALESCE(p.cansell, TRUE),
            'imageUrl',               p.imageurl,
            'isClothing',             ci.genericproductid IS NOT NULL,
            'genericClothingStyleId', ci.genericclothingstyleid,
            'styleName',              st.stylename,
            'department',             ci.department,
            'subtype',                ci.subtype,
            'demographic',            ci.demographic,
            'grade',                  ci.grade,
            'acquisitionMode',        ci.acquisitionmode,
            'sizeScale',              ci.sizescale,
            'size',                   ci.size,
            'colour',                 ci.colour,
            'isBale',                 COALESCE(ci.isbale, FALSE),
            'minimumPrice',           ci.minimumprice
        ) AS j
        FROM genericproducts p
        LEFT JOIN genericproductcategories c ON c.genericproductcategoryid = p.genericproductcategoryid
        LEFT JOIN genericclothingitems ci ON ci.genericproductid = p.genericproductid AND ci.farmid = p_farmid
        LEFT JOIN genericclothingstyles st ON st.genericclothingstyleid = ci.genericclothingstyleid AND st.isdeleted = FALSE
        WHERE p.farmid = p_farmid AND p.isdeleted = FALSE
          AND COALESCE(p."ItemType", 'Product') <> 'SupplyItem'
    ) x;
$fn$;

-- Clothing details for one product (from the Products & Services form).
-- p_data: { department, subtype, demographic, grade, acquisitionMode, sizeScale, size, colour,
--           isBale, minimumPrice, genericClothingStyleId }
CREATE OR REPLACE FUNCTION spgenericclothing_item_save(p_farmid TEXT, p_productid INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE
    v_dep   TEXT := COALESCE(NULLIF(trim(p_data->>'department'), ''), 'Clothing');
    v_demo  TEXT := NULLIF(trim(p_data->>'demographic'), '');
    v_grade TEXT := COALESCE(NULLIF(trim(p_data->>'grade'), ''), 'New');
    v_acq   TEXT := COALESCE(NULLIF(trim(p_data->>'acquisitionMode'), ''), 'New');
    v_bale  BOOLEAN := COALESCE((p_data->>'isBale')::boolean, FALSE);
    v_min   NUMERIC := NULLIF(p_data->>'minimumPrice', '')::numeric;
    v_style INT := NULLIF(p_data->>'genericClothingStyleId', '')::int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericproducts p
                   WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.isdeleted = FALSE) THEN
        RAISE EXCEPTION 'Product % was not found.', p_productid;
    END IF;
    PERFORM fngenericclothing_check(v_dep, v_demo, v_grade, v_acq);
    IF v_min IS NOT NULL AND v_min < 0 THEN RAISE EXCEPTION 'The lowest price cannot be below zero.'; END IF;
    IF v_style IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM genericclothingstyles s
        WHERE s.genericclothingstyleid = v_style AND s.farmid = p_farmid AND s.isdeleted = FALSE) THEN
        RAISE EXCEPTION 'Style % was not found.', v_style;
    END IF;

    INSERT INTO genericclothingitems AS ci (genericproductid, farmid, genericclothingstyleid, department, subtype, demographic,
                                            grade, acquisitionmode, sizescale, size, colour, isbale, minimumprice, updatedby)
    VALUES (p_productid, p_farmid, v_style, v_dep, NULLIF(trim(p_data->>'subtype'), ''), v_demo, v_grade, v_acq,
            NULLIF(trim(p_data->>'sizeScale'), ''), NULLIF(trim(p_data->>'size'), ''), NULLIF(trim(p_data->>'colour'), ''),
            v_bale, v_min, p_by)
    ON CONFLICT (genericproductid) DO UPDATE
        SET genericclothingstyleid = CASE WHEN p_data ? 'genericClothingStyleId' THEN EXCLUDED.genericclothingstyleid
                                          ELSE ci.genericclothingstyleid END,
            department = EXCLUDED.department, subtype = EXCLUDED.subtype, demographic = EXCLUDED.demographic,
            grade = EXCLUDED.grade, acquisitionmode = EXCLUDED.acquisitionmode, sizescale = EXCLUDED.sizescale,
            size = EXCLUDED.size, colour = EXCLUDED.colour, isbale = EXCLUDED.isbale,
            minimumprice = EXCLUDED.minimumprice, updatedby = EXCLUDED.updatedby,
            updatedat = now() AT TIME ZONE 'utc';
END
$fn$;

-- ===========================================================================
-- Styles (a style + its size x colour variants)
-- ===========================================================================
CREATE OR REPLACE FUNCTION spgenericclothing_style_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $fn$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'genericClothingStyleId',   s.genericclothingstyleid,
        'styleName',                s.stylename,
        'department',               s.department,
        'subtype',                  s.subtype,
        'demographic',              s.demographic,
        'grade',                    s.grade,
        'acquisitionMode',          s.acquisitionmode,
        'sizeScale',                s.sizescale,
        'brand',                    s.brand,
        'genericProductCategoryId', s.genericproductcategoryid,
        'notes',                    s.notes,
        'variants', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'genericProductId', p.genericproductid,
                       'productName',      p.productname,
                       'size',             ci.size,
                       'colour',           ci.colour,
                       'sku',              p.sku,
                       'barcode',          p.barcode,
                       'sellingPrice',     COALESCE(p.sellingprice, 0),
                       'costPrice',        COALESCE(p.costprice, 0),
                       'minimumPrice',     ci.minimumprice,
                       'currentStock',     COALESCE(p.currentstock, 0),
                       'minimumStockAlert', COALESCE(p.minimumstockalert, 0),
                       'isActive',         COALESCE(p.isactive, TRUE))
                   ORDER BY ci.genericproductid)
            FROM genericclothingitems ci
            JOIN genericproducts p ON p.genericproductid = ci.genericproductid AND p.farmid = p_farmid AND p.isdeleted = FALSE
            WHERE ci.genericclothingstyleid = s.genericclothingstyleid), '[]'::jsonb)
    ) ORDER BY lower(s.stylename)), '[]'::jsonb)
    FROM genericclothingstyles s
    WHERE s.farmid = p_farmid AND s.isdeleted = FALSE;
$fn$;

-- Create or change a style and its variants. Returns the style id.
-- p_data: { styleName, department, subtype, demographic, grade, acquisitionMode, sizeScale, brand,
--           genericProductCategoryId, notes, unit,
--           variants: [ { genericProductId?, size, colour, sellingPrice, costPrice, minimumPrice,
--                         openingStock (new variants only), minimumStockAlert, sku, barcode } ] }
-- A variant with genericProductId is updated; one without becomes a new product. Variants
-- not in the list are left as they are (remove one from Products & Services).
CREATE OR REPLACE FUNCTION spgenericclothing_style_save(p_farmid TEXT, p_styleid INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_id    INT := p_styleid;
    v_name  TEXT := NULLIF(trim(p_data->>'styleName'), '');
    v_dep   TEXT := COALESCE(NULLIF(trim(p_data->>'department'), ''), 'Clothing');
    v_demo  TEXT := NULLIF(trim(p_data->>'demographic'), '');
    v_grade TEXT := COALESCE(NULLIF(trim(p_data->>'grade'), ''), 'New');
    v_acq   TEXT := COALESCE(NULLIF(trim(p_data->>'acquisitionMode'), ''), 'New');
    v_cat   INT  := NULLIF(p_data->>'genericProductCategoryId', '')::int;
    v_unit  TEXT;
    v_v     JSONB;
    v_pid   INT;
    v_size  TEXT;
    v_col   TEXT;
    v_pname TEXT;
    v_sell  NUMERIC;
    v_cost  NUMERIC;
    v_min   NUMERIC;
    v_open  NUMERIC;
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'Enter the style name.'; END IF;
    PERFORM fngenericclothing_check(v_dep, v_demo, v_grade, v_acq);
    v_unit := COALESCE(NULLIF(trim(p_data->>'unit'), ''), CASE WHEN v_dep IN ('Footwear', 'SlippersSandals') THEN 'pair' ELSE 'piece' END);

    IF v_id IS NULL THEN
        IF EXISTS (SELECT 1 FROM genericclothingstyles s
                   WHERE s.farmid = p_farmid AND lower(s.stylename) = lower(v_name) AND s.isdeleted = FALSE) THEN
            RAISE EXCEPTION 'A style called "%" already exists. Open it to add sizes or colours.', v_name;
        END IF;
        INSERT INTO genericclothingstyles (farmid, stylename, department, subtype, demographic, grade, acquisitionmode,
                                           sizescale, brand, genericproductcategoryid, notes, createdby)
        VALUES (p_farmid, v_name, v_dep, NULLIF(trim(p_data->>'subtype'), ''), v_demo, v_grade, v_acq,
                NULLIF(trim(p_data->>'sizeScale'), ''), NULLIF(trim(p_data->>'brand'), ''), v_cat,
                NULLIF(trim(p_data->>'notes'), ''), p_by)
        RETURNING genericclothingstyleid INTO v_id;
    ELSE
        IF NOT EXISTS (SELECT 1 FROM genericclothingstyles s
                       WHERE s.genericclothingstyleid = v_id AND s.farmid = p_farmid AND s.isdeleted = FALSE) THEN
            RAISE EXCEPTION 'Style % was not found.', v_id;
        END IF;
        IF EXISTS (SELECT 1 FROM genericclothingstyles s
                   WHERE s.farmid = p_farmid AND lower(s.stylename) = lower(v_name) AND s.isdeleted = FALSE
                     AND s.genericclothingstyleid <> v_id) THEN
            RAISE EXCEPTION 'Another style is already called "%".', v_name;
        END IF;
        UPDATE genericclothingstyles s
        SET stylename = v_name, department = v_dep, subtype = NULLIF(trim(p_data->>'subtype'), ''), demographic = v_demo,
            grade = v_grade, acquisitionmode = v_acq, sizescale = NULLIF(trim(p_data->>'sizeScale'), ''),
            brand = NULLIF(trim(p_data->>'brand'), ''), genericproductcategoryid = v_cat,
            notes = NULLIF(trim(p_data->>'notes'), ''), updatedat = now() AT TIME ZONE 'utc'
        WHERE s.genericclothingstyleid = v_id;
    END IF;

    FOR v_v IN SELECT value FROM jsonb_array_elements(COALESCE(p_data->'variants', '[]'::jsonb)) LOOP
        v_pid  := NULLIF(v_v->>'genericProductId', '')::int;
        v_size := NULLIF(trim(v_v->>'size'), '');
        v_col  := NULLIF(trim(v_v->>'colour'), '');
        v_sell := COALESCE(NULLIF(v_v->>'sellingPrice', '')::numeric, 0);
        v_cost := COALESCE(NULLIF(v_v->>'costPrice', '')::numeric, 0);
        v_min  := NULLIF(v_v->>'minimumPrice', '')::numeric;
        v_open := COALESCE(NULLIF(v_v->>'openingStock', '')::numeric, 0);
        IF v_sell < 0 OR v_cost < 0 OR COALESCE(v_min, 0) < 0 OR v_open < 0 THEN
            RAISE EXCEPTION 'Prices and opening stock cannot be below zero (% %).', COALESCE(v_size, ''), COALESCE(v_col, '');
        END IF;
        v_pname := v_name || CASE WHEN v_size IS NOT NULL OR v_col IS NOT NULL
                                  THEN ' - ' || concat_ws(' / ', v_size, v_col) ELSE '' END;

        IF v_pid IS NULL THEN
            IF EXISTS (SELECT 1 FROM genericclothingitems ci
                       JOIN genericproducts p ON p.genericproductid = ci.genericproductid AND p.isdeleted = FALSE
                       WHERE ci.genericclothingstyleid = v_id
                         AND lower(COALESCE(ci.size, '')) = lower(COALESCE(v_size, ''))
                         AND lower(COALESCE(ci.colour, '')) = lower(COALESCE(v_col, ''))) THEN
                RAISE EXCEPTION 'This style already has size "%" in colour "%".', COALESCE(v_size, '-'), COALESCE(v_col, '-');
            END IF;
            v_pid := spgenericproduct_insert(
                p_farmid                 => p_farmid,
                p_genericproductcategoryid => v_cat,
                p_productname            => v_pname,
                p_sku                    => NULLIF(trim(v_v->>'sku'), ''),
                p_barcode                => NULLIF(trim(v_v->>'barcode'), ''),
                p_description            => NULL,
                p_unitofmeasure          => v_unit,
                p_purchaseunit           => NULL,
                p_salesunit              => NULL,
                p_costprice              => v_cost,
                p_sellingprice           => v_sell,
                p_wholesaleprice         => NULL,
                p_retailprice            => NULL,
                p_openingstock           => v_open,
                p_minimumstockalert      => COALESCE(NULLIF(v_v->>'minimumStockAlert', '')::numeric, 0),
                p_trackinventory         => TRUE,
                p_supplierid             => NULL,
                p_itemtype               => 'Product',
                p_cansell                => TRUE,
                p_canuseinproduction     => FALSE,
                p_canuseinternally       => FALSE,
                p_isactive               => TRUE,
                p_notes                  => NULL,
                p_expirydate             => NULL,
                p_trackexpiry            => FALSE,
                p_createdby              => p_by,
                p_imageurl               => NULL);
        ELSE
            IF NOT EXISTS (SELECT 1 FROM genericproducts p
                           WHERE p.genericproductid = v_pid AND p.farmid = p_farmid AND p.isdeleted = FALSE) THEN
                RAISE EXCEPTION 'Product % was not found.', v_pid;
            END IF;
            IF EXISTS (SELECT 1 FROM genericclothingitems ci
                       JOIN genericproducts p ON p.genericproductid = ci.genericproductid AND p.isdeleted = FALSE
                       WHERE ci.genericclothingstyleid = v_id AND ci.genericproductid <> v_pid
                         AND lower(COALESCE(ci.size, '')) = lower(COALESCE(v_size, ''))
                         AND lower(COALESCE(ci.colour, '')) = lower(COALESCE(v_col, ''))) THEN
                RAISE EXCEPTION 'This style already has size "%" in colour "%".', COALESCE(v_size, '-'), COALESCE(v_col, '-');
            END IF;
            -- Opening stock is not changed here: stock after creation moves only through
            -- purchases, sales, bale opening and stock adjustments.
            UPDATE genericproducts p
            SET productname = v_pname, sellingprice = v_sell, costprice = v_cost,
                sku = NULLIF(trim(v_v->>'sku'), ''), barcode = NULLIF(trim(v_v->>'barcode'), ''),
                minimumstockalert = COALESCE(NULLIF(v_v->>'minimumStockAlert', '')::numeric, p.minimumstockalert),
                genericproductcategoryid = COALESCE(v_cat, p.genericproductcategoryid),
                updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
            WHERE p.genericproductid = v_pid AND p.farmid = p_farmid;
        END IF;

        INSERT INTO genericclothingitems AS ci (genericproductid, farmid, genericclothingstyleid, department, subtype, demographic,
                                                grade, acquisitionmode, sizescale, size, colour, isbale, minimumprice, updatedby)
        VALUES (v_pid, p_farmid, v_id, v_dep, NULLIF(trim(p_data->>'subtype'), ''), v_demo, v_grade, v_acq,
                NULLIF(trim(p_data->>'sizeScale'), ''), v_size, v_col, FALSE, v_min, p_by)
        ON CONFLICT (genericproductid) DO UPDATE
            SET genericclothingstyleid = EXCLUDED.genericclothingstyleid, size = EXCLUDED.size, colour = EXCLUDED.colour,
                minimumprice = EXCLUDED.minimumprice, updatedby = EXCLUDED.updatedby, updatedat = now() AT TIME ZONE 'utc';
    END LOOP;

    -- The style's details apply to all of its variants.
    UPDATE genericclothingitems ci
    SET department = v_dep, subtype = NULLIF(trim(p_data->>'subtype'), ''), demographic = v_demo, grade = v_grade,
        acquisitionmode = v_acq, sizescale = NULLIF(trim(p_data->>'sizeScale'), ''), updatedat = now() AT TIME ZONE 'utc'
    WHERE ci.genericclothingstyleid = v_id AND ci.farmid = p_farmid;

    RETURN v_id;
END
$fn$;

-- Remove a style. Its variants stay as ordinary products (they may have sales history);
-- they just stop being grouped.
CREATE OR REPLACE FUNCTION spgenericclothing_style_delete(p_farmid TEXT, p_styleid INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericclothingstyles s SET isdeleted = TRUE, updatedat = now() AT TIME ZONE 'utc'
    WHERE s.genericclothingstyleid = p_styleid AND s.farmid = p_farmid AND s.isdeleted = FALSE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Style % was not found.', p_styleid; END IF;
    UPDATE genericclothingitems ci SET genericclothingstyleid = NULL, updatedat = now() AT TIME ZONE 'utc'
    WHERE ci.genericclothingstyleid = p_styleid AND ci.farmid = p_farmid;
END
$fn$;

-- ===========================================================================
-- Bales
-- ===========================================================================
-- Average price each product actually sold for (base units), all time. Used to
-- estimate what a bale's sold pieces brought in.
CREATE OR REPLACE FUNCTION fngenericclothing_avgprice(p_farmid TEXT)
RETURNS TABLE (genericproductid INT, avgprice NUMERIC)
LANGUAGE sql STABLE AS $fn$
    SELECT i.genericproductid,
           SUM(COALESCE(i.linetotal, 0)) / NULLIF(SUM(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1)), 0)
    FROM genericsaleitems i
    JOIN genericsales s ON s.genericsaleid = i.genericsaleid AND s.farmid = p_farmid
    WHERE i.farmid = p_farmid AND i.genericproductid IS NOT NULL
      AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE
    GROUP BY i.genericproductid;
$fn$;

CREATE OR REPLACE FUNCTION spgenericclothingbale_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $fn$
    WITH ap AS (SELECT * FROM fngenericclothing_avgprice(p_farmid)),
    pc AS (
        SELECT bp.genericclothingbaleid,
               jsonb_agg(jsonb_build_object(
                   'genericProductId',  bp.genericproductid,
                   'productName',       p.productname,
                   'size',              ci.size,
                   'colour',            ci.colour,
                   'grade',             ci.grade,
                   'quantity',          bp.quantity,
                   'unitCost',          bp.unitcost,
                   'sellingPrice',      COALESCE(bp.sellingprice, p.sellingprice),
                   'quantityLeft',      COALESCE(b.quantityremaining, 0),
                   'quantityGone',      bp.quantity - COALESCE(b.quantityremaining, 0))
                   ORDER BY p.productname) AS pieces,
               SUM(bp.quantity - COALESCE(b.quantityremaining, 0)) AS gone,
               SUM(COALESCE(b.quantityremaining, 0)) AS left_,
               SUM((bp.quantity - COALESCE(b.quantityremaining, 0))
                   * COALESCE(ap.avgprice, bp.sellingprice, p.sellingprice, 0)) AS recovered,
               SUM(COALESCE(b.quantityremaining, 0) * COALESCE(bp.sellingprice, p.sellingprice, 0)) AS leftvalue
        FROM genericclothingbalepieces bp
        JOIN genericproducts p ON p.genericproductid = bp.genericproductid
        LEFT JOIN genericclothingitems ci ON ci.genericproductid = bp.genericproductid
        LEFT JOIN genericproductbatches b ON b.genericproductbatchid = bp.genericproductbatchid AND b.isdeleted = FALSE
        LEFT JOIN ap ON ap.genericproductid = bp.genericproductid
        WHERE bp.farmid = p_farmid
        GROUP BY bp.genericclothingbaleid
    )
    SELECT jsonb_build_object(
        'bales', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'genericClothingBaleId', bl.genericclothingbaleid,
                'baleCode',              bl.balecode,
                'baleProductId',         bl.baleproductid,
                'baleProductName',       bp.productname,
                'genericPurchaseId',     bl.genericpurchaseid,
                'invoiceNumber',         pu.invoicenumber,
                'grade',                 bl.grade,
                'department',            bl.department,
                'subtype',               bl.subtype,
                'weightKg',              bl.weightkg,
                'baleCost',              bl.balecost,
                'piecesGood',            bl.piecesgood,
                'piecesReject',          bl.piecesreject,
                'allocation',            bl.allocation,
                'openedDate',            bl.openeddate,
                'status',                bl.status,
                'notes',                 bl.notes,
                'createdBy',             bl.createdby,
                'piecesGone',            COALESCE(pc.gone, 0),
                'piecesLeft',            COALESCE(pc.left_, 0),
                'recovered',             ROUND(COALESCE(pc.recovered, 0), 2),
                'leftValue',             ROUND(COALESCE(pc.leftvalue, 0), 2),
                'pieces',                COALESCE(pc.pieces, '[]'::jsonb))
                ORDER BY bl.openeddate DESC, bl.genericclothingbaleid DESC)
            FROM genericclothingbales bl
            LEFT JOIN genericproducts bp ON bp.genericproductid = bl.baleproductid
            LEFT JOIN genericpurchases pu ON pu.genericpurchaseid = bl.genericpurchaseid AND pu.farmid = p_farmid
            LEFT JOIN pc ON pc.genericclothingbaleid = bl.genericclothingbaleid
            WHERE bl.farmid = p_farmid), '[]'::jsonb),
        -- Bale products with whole bales in stock, waiting to be opened.
        'waiting', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'genericProductId', p.genericproductid,
                'productName',      p.productname,
                'baseUnit',         COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'bale'),
                'currentStock',     COALESCE(p.currentstock, 0),
                'costPrice',        COALESCE(p.costprice, 0),
                'lastUnitCost',     lc.unitcost,
                'lastPurchaseId',   lc.genericpurchaseid,
                'lastInvoiceNumber', lc.invoicenumber,
                'grade',            ci.grade,
                'department',       ci.department,
                'subtype',          ci.subtype) ORDER BY p.productname)
            FROM genericproducts p
            JOIN genericclothingitems ci ON ci.genericproductid = p.genericproductid AND ci.isbale = TRUE
            LEFT JOIN LATERAL (
                SELECT gi.unitcost / COALESCE(NULLIF(gi.unitfactor, 0), 1) AS unitcost, pu.genericpurchaseid, pu.invoicenumber
                FROM genericpurchaseitems gi
                JOIN genericpurchases pu ON pu.genericpurchaseid = gi.genericpurchaseid AND pu.farmid = p_farmid
                WHERE gi.genericproductid = p.genericproductid AND gi.farmid = p_farmid
                  AND pu.status = 'Approved' AND COALESCE(pu.isdeleted, FALSE) = FALSE
                ORDER BY pu.purchasedate DESC, pu.genericpurchaseid DESC LIMIT 1) lc ON TRUE
            WHERE p.farmid = p_farmid AND p.isdeleted = FALSE AND COALESCE(p.currentstock, 0) >= 1), '[]'::jsonb)
    );
$fn$;

-- Open one bale. Returns the bale id.
-- p_data: { baleProductId, baleCode?, genericPurchaseId?, baleCost?, weightKg?, grade, department?, subtype?,
--           allocation: "Equal" | "BySellingPrice", openedDate?, rejects?, notes?,
--           pieces: [ { genericProductId, quantity, sellingPrice? } ] }
CREATE OR REPLACE FUNCTION spgenericclothingbale_open(p_farmid TEXT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_baleprod INT := NULLIF(p_data->>'baleProductId', '')::int;
    v_purch    INT := NULLIF(p_data->>'genericPurchaseId', '')::int;
    v_cost     NUMERIC := NULLIF(p_data->>'baleCost', '')::numeric;
    v_weight   NUMERIC := NULLIF(p_data->>'weightKg', '')::numeric;
    v_grade    TEXT := COALESCE(NULLIF(trim(p_data->>'grade'), ''), 'Ungraded');
    v_alloc    TEXT := COALESCE(NULLIF(trim(p_data->>'allocation'), ''), 'Equal');
    v_date     DATE := COALESCE(NULLIF(p_data->>'openedDate', '')::date, CURRENT_DATE);
    v_reject   NUMERIC := COALESCE(NULLIF(p_data->>'rejects', '')::numeric, 0);
    v_code     TEXT := NULLIF(trim(p_data->>'baleCode'), '');
    v_bp       RECORD;
    v_id       INT;
    v_good     NUMERIC;
    v_weightsum NUMERIC;
    v_piece    RECORD;
    v_unit     NUMERIC;
    v_batch    INT;
    v_ts       TIMESTAMP := v_date::timestamp + ((now() AT TIME ZONE 'utc')::time);
BEGIN
    IF v_baleprod IS NULL THEN RAISE EXCEPTION 'Choose the bale to open.'; END IF;
    IF v_alloc NOT IN ('Equal', 'BySellingPrice') THEN RAISE EXCEPTION 'Share the cost Equal or BySellingPrice.'; END IF;
    IF v_grade NOT IN ('A', 'B', 'C', 'New', 'Ungraded') THEN RAISE EXCEPTION 'Grade must be A, B, C / Mixed, Brand new or Ungraded.'; END IF;
    IF v_reject < 0 THEN RAISE EXCEPTION 'Rejects cannot be below zero.'; END IF;
    IF v_weight IS NOT NULL AND v_weight <= 0 THEN RAISE EXCEPTION 'The bale weight must be above zero.'; END IF;
    IF v_date > CURRENT_DATE + 1 THEN RAISE EXCEPTION 'The opening date cannot be in the future.'; END IF;

    SELECT p.genericproductid, p.productname, COALESCE(p.currentstock, 0) AS stock, COALESCE(p.costprice, 0) AS costprice,
           COALESCE(p.trackinventory, TRUE) AS tracked
    INTO v_bp
    FROM genericproducts p
    WHERE p.genericproductid = v_baleprod AND p.farmid = p_farmid AND p.isdeleted = FALSE
    FOR UPDATE;
    IF v_bp.genericproductid IS NULL THEN RAISE EXCEPTION 'Bale product % was not found.', v_baleprod; END IF;
    IF NOT v_bp.tracked THEN RAISE EXCEPTION 'The bale "%" does not track stock.', v_bp.productname; END IF;
    IF v_bp.stock < 1 THEN
        RAISE EXCEPTION 'There is no "%" bale in stock. Record the purchase of the bale first (Inventory & Purchases), then open it.', v_bp.productname;
    END IF;

    -- The bale's cost: what was typed, else its last approved purchase, else its cost price.
    IF v_cost IS NULL THEN
        SELECT gi.unitcost / COALESCE(NULLIF(gi.unitfactor, 0), 1), COALESCE(v_purch, pu.genericpurchaseid)
        INTO v_cost, v_purch
        FROM genericpurchaseitems gi
        JOIN genericpurchases pu ON pu.genericpurchaseid = gi.genericpurchaseid AND pu.farmid = p_farmid
        WHERE gi.genericproductid = v_baleprod AND gi.farmid = p_farmid
          AND pu.status = 'Approved' AND COALESCE(pu.isdeleted, FALSE) = FALSE
          AND (v_purch IS NULL OR pu.genericpurchaseid = v_purch)
        ORDER BY pu.purchasedate DESC, pu.genericpurchaseid DESC LIMIT 1;
        v_cost := COALESCE(v_cost, NULLIF(v_bp.costprice, 0), 0);
    END IF;
    IF v_cost < 0 THEN RAISE EXCEPTION 'The bale cost cannot be below zero.'; END IF;

    -- The pieces.
    CREATE TEMP TABLE IF NOT EXISTS tmp_genericclothingbale_pieces (
        n INT, genericproductid INT, quantity NUMERIC, sellingprice NUMERIC, unitcost NUMERIC) ON COMMIT DROP;
    DELETE FROM tmp_genericclothingbale_pieces;
    INSERT INTO tmp_genericclothingbale_pieces (n, genericproductid, quantity, sellingprice)
    SELECT ordinality, NULLIF(value->>'genericProductId', '')::int, NULLIF(value->>'quantity', '')::numeric,
           NULLIF(value->>'sellingPrice', '')::numeric
    FROM jsonb_array_elements(COALESCE(p_data->'pieces', '[]'::jsonb)) WITH ORDINALITY;

    IF NOT EXISTS (SELECT 1 FROM tmp_genericclothingbale_pieces) THEN
        RAISE EXCEPTION 'Add the pieces that came out of the bale.';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_genericclothingbale_pieces WHERE genericproductid IS NULL OR quantity IS NULL OR quantity <= 0) THEN
        RAISE EXCEPTION 'Every line needs an item and a quantity above zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_genericclothingbale_pieces WHERE sellingprice < 0) THEN
        RAISE EXCEPTION 'A selling price cannot be below zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_genericclothingbale_pieces WHERE genericproductid = v_baleprod) THEN
        RAISE EXCEPTION 'A bale cannot be one of its own pieces.';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_genericclothingbale_pieces t
               LEFT JOIN genericproducts p ON p.genericproductid = t.genericproductid AND p.farmid = p_farmid AND p.isdeleted = FALSE
               WHERE p.genericproductid IS NULL OR COALESCE(p.trackinventory, TRUE) = FALSE) THEN
        RAISE EXCEPTION 'Every piece must be a product of this business that tracks stock.';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_genericclothingbale_pieces GROUP BY genericproductid HAVING COUNT(*) > 1) THEN
        RAISE EXCEPTION 'The same item is on two lines; put its pieces on one line.';
    END IF;

    -- Selling price used for sharing the cost: the line's, else the product's.
    UPDATE tmp_genericclothingbale_pieces t SET sellingprice = COALESCE(t.sellingprice, p.sellingprice, 0)
    FROM genericproducts p WHERE p.genericproductid = t.genericproductid;

    SELECT SUM(quantity), SUM(quantity * sellingprice) INTO v_good, v_weightsum FROM tmp_genericclothingbale_pieces;
    IF v_alloc = 'BySellingPrice' AND COALESCE(v_weightsum, 0) > 0 THEN
        UPDATE tmp_genericclothingbale_pieces SET unitcost = ROUND(v_cost * sellingprice / v_weightsum, 4);
    ELSE
        UPDATE tmp_genericclothingbale_pieces SET unitcost = ROUND(v_cost / v_good, 4);
    END IF;

    IF v_code IS NULL THEN
        v_code := 'BALE-' || to_char(v_date, 'YYYYMMDD') || '-' ||
                  (SELECT COUNT(*) + 1 FROM genericclothingbales b WHERE b.farmid = p_farmid AND b.openeddate = v_date)::text;
    END IF;
    IF EXISTS (SELECT 1 FROM genericclothingbales b
               WHERE b.farmid = p_farmid AND lower(b.balecode) = lower(v_code) AND b.status = 'Opened') THEN
        RAISE EXCEPTION 'Bale code "%" is already used. Give this bale another code.', v_code;
    END IF;

    INSERT INTO genericclothingbales (farmid, balecode, baleproductid, genericpurchaseid, grade, department, subtype,
                                      weightkg, balecost, piecesgood, piecesreject, allocation, openeddate, notes, createdby)
    VALUES (p_farmid, v_code, v_baleprod, v_purch, v_grade,
            NULLIF(trim(p_data->>'department'), ''), NULLIF(trim(p_data->>'subtype'), ''),
            v_weight, ROUND(v_cost, 2), v_good, v_reject, v_alloc, v_date, NULLIF(trim(p_data->>'notes'), ''), p_by)
    RETURNING genericclothingbaleid INTO v_id;

    -- 1 bale out (movement first, then the stock figure: the 515 trigger reads the stock before).
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                       referencetype, referenceid, reason, createdby, approvedby, approvedat)
    VALUES (p_farmid, v_baleprod, v_ts, 'TransferOut', -1, v_cost, v_cost, 'BaleOpening', v_id,
            'Bale ' || v_code || ' opened into ' || trim(to_char(v_good, 'FM999999999990.###')) || ' pieces', p_by, p_by,
            now() AT TIME ZONE 'utc');
    UPDATE genericproducts p SET currentstock = p.currentstock - 1, updatedat = now() AT TIME ZONE 'utc'
    WHERE p.genericproductid = v_baleprod AND p.farmid = p_farmid;

    -- The pieces in, each as a lot numbered with the bale code.
    FOR v_piece IN SELECT * FROM tmp_genericclothingbale_pieces ORDER BY n LOOP
        INSERT INTO genericproductbatches (farmid, genericproductid, batchnumber, expirydate, quantityreceived, quantityremaining,
                                           unitcost, receiveddate, sourcetype, notes, createdby)
        VALUES (p_farmid, v_piece.genericproductid, v_code, NULL, v_piece.quantity, v_piece.quantity, v_piece.unitcost,
                v_date, 'Manual', 'From bale ' || v_code, p_by)
        RETURNING genericproductbatchid INTO v_batch;

        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_piece.genericproductid, v_ts, 'TransferIn', v_piece.quantity, v_piece.unitcost,
                ROUND(v_piece.unitcost * v_piece.quantity, 2), 'BaleOpening', v_id, 'From bale ' || v_code, p_by, p_by,
                now() AT TIME ZONE 'utc');

        -- Cost price becomes the average of the stock already there and these pieces.
        UPDATE genericproducts p
        SET costprice = CASE WHEN GREATEST(COALESCE(p.currentstock, 0), 0) + v_piece.quantity > 0
                             THEN ROUND((GREATEST(COALESCE(p.currentstock, 0), 0) * COALESCE(p.costprice, 0)
                                         + v_piece.quantity * v_piece.unitcost)
                                        / (GREATEST(COALESCE(p.currentstock, 0), 0) + v_piece.quantity), 4)
                             ELSE v_piece.unitcost END,
            sellingprice = CASE WHEN COALESCE(p.sellingprice, 0) = 0 AND v_piece.sellingprice > 0
                                THEN v_piece.sellingprice ELSE p.sellingprice END,
            currentstock = COALESCE(p.currentstock, 0) + v_piece.quantity,
            updatedat = now() AT TIME ZONE 'utc'
        WHERE p.genericproductid = v_piece.genericproductid AND p.farmid = p_farmid;

        INSERT INTO genericclothingbalepieces (genericclothingbaleid, farmid, genericproductid, quantity, unitcost, sellingprice,
                                               genericproductbatchid)
        VALUES (v_id, p_farmid, v_piece.genericproductid, v_piece.quantity, v_piece.unitcost, v_piece.sellingprice, v_batch);
    END LOOP;

    RETURN v_id;
END
$fn$;

-- Undo an opening (wrong pieces, wrong bale) while none of its pieces has left stock.
CREATE OR REPLACE FUNCTION spgenericclothingbale_reverse(p_farmid TEXT, p_baleid INT, p_by TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE
    v_b     RECORD;
    v_piece RECORD;
    v_ts    TIMESTAMP := now() AT TIME ZONE 'utc';
BEGIN
    SELECT * INTO v_b FROM genericclothingbales b
    WHERE b.genericclothingbaleid = p_baleid AND b.farmid = p_farmid
    FOR UPDATE;
    IF v_b.genericclothingbaleid IS NULL THEN RAISE EXCEPTION 'Bale % was not found.', p_baleid; END IF;
    IF v_b.status <> 'Opened' THEN RAISE EXCEPTION 'This bale opening was already reversed.'; END IF;

    IF EXISTS (SELECT 1 FROM genericclothingbalepieces bp
               LEFT JOIN genericproductbatches gb ON gb.genericproductbatchid = bp.genericproductbatchid
               WHERE bp.genericclothingbaleid = p_baleid
                 AND (gb.genericproductbatchid IS NULL OR gb.isdeleted OR gb.quantityremaining < bp.quantity)) THEN
        RAISE EXCEPTION 'Some pieces from bale % have already been sold or moved, so the opening cannot be reversed. Correct the stock with a stock adjustment instead.', v_b.balecode;
    END IF;

    FOR v_piece IN SELECT bp.* FROM genericclothingbalepieces bp WHERE bp.genericclothingbaleid = p_baleid LOOP
        -- Drop the lot first, so the movement out takes exactly these pieces (as stock with no lot).
        UPDATE genericproductbatches gb SET isdeleted = TRUE, updatedat = v_ts
        WHERE gb.genericproductbatchid = v_piece.genericproductbatchid;

        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_piece.genericproductid, v_ts, 'TransferOut', -v_piece.quantity, v_piece.unitcost,
                ROUND(v_piece.unitcost * v_piece.quantity, 2), 'BaleOpening', p_baleid,
                'Bale ' || v_b.balecode || ' opening reversed', p_by, p_by, v_ts);

        UPDATE genericproducts p
        SET costprice = CASE WHEN COALESCE(p.currentstock, 0) - v_piece.quantity > 0
                             THEN GREATEST(ROUND((COALESCE(p.currentstock, 0) * COALESCE(p.costprice, 0)
                                                  - v_piece.quantity * v_piece.unitcost)
                                                 / (COALESCE(p.currentstock, 0) - v_piece.quantity), 4), 0)
                             ELSE p.costprice END,
            currentstock = COALESCE(p.currentstock, 0) - v_piece.quantity,
            updatedat = v_ts
        WHERE p.genericproductid = v_piece.genericproductid AND p.farmid = p_farmid;
    END LOOP;

    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                       referencetype, referenceid, reason, createdby, approvedby, approvedat)
    VALUES (p_farmid, v_b.baleproductid, v_ts, 'TransferIn', 1, v_b.balecost, v_b.balecost, 'BaleOpening', p_baleid,
            'Bale ' || v_b.balecode || ' opening reversed', p_by, p_by, v_ts);
    UPDATE genericproducts p SET currentstock = COALESCE(p.currentstock, 0) + 1, updatedat = v_ts
    WHERE p.genericproductid = v_b.baleproductid AND p.farmid = p_farmid;

    UPDATE genericclothingbales b SET status = 'Reversed', reversedby = p_by, reversedat = v_ts
    WHERE b.genericclothingbaleid = p_baleid;
END
$fn$;

-- ===========================================================================
-- 5. Clothing report: one row per clothing item (not bales)
-- ===========================================================================
CREATE OR REPLACE FUNCTION spgenericclothing_report(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $fn$
    WITH sold AS (
        SELECT i.genericproductid,
               SUM(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1)) AS qty,
               SUM(COALESCE(i.linetotal, 0)) AS revenue
        FROM genericsaleitems i
        JOIN genericsales s ON s.genericsaleid = i.genericsaleid AND s.farmid = p_farmid
        WHERE i.farmid = p_farmid AND i.genericproductid IS NOT NULL
          AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE
          AND s.saledate::date BETWEEN p_from AND p_to
        GROUP BY i.genericproductid
    ), cost AS (
        SELECT m.genericproductid, SUM(ABS(COALESCE(m.totalcostvalue, m.unitcost * m.quantity))) AS cost
        FROM genericstockmovements m
        JOIN genericsales s ON s.genericsaleid = m.referenceid AND s.farmid = p_farmid
        WHERE m.farmid = p_farmid AND m.referencetype = 'Sale' AND m.movementtype = 'SaleOut'
          AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE
          AND s.saledate::date BETWEEN p_from AND p_to
        GROUP BY m.genericproductid
    ), lastsold AS (
        SELECT i.genericproductid, MAX(s.saledate) AS lastsoldat
        FROM genericsaleitems i
        JOIN genericsales s ON s.genericsaleid = i.genericsaleid AND s.farmid = p_farmid
        WHERE i.farmid = p_farmid AND i.genericproductid IS NOT NULL
          AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE
        GROUP BY i.genericproductid
    ), lastin AS (
        SELECT m.genericproductid, MAX(m.movementdate) AS lastinat
        FROM genericstockmovements m
        WHERE m.farmid = p_farmid AND m.quantity > 0
        GROUP BY m.genericproductid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'genericProductId', p.genericproductid,
        'productName',      p.productname,
        'styleName',        st.stylename,
        'department',       ci.department,
        'subtype',          ci.subtype,
        'demographic',      ci.demographic,
        'grade',            ci.grade,
        'acquisitionMode',  ci.acquisitionmode,
        'size',             ci.size,
        'colour',           ci.colour,
        'baseUnit',         COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'piece'),
        'qtySold',          COALESCE(sold.qty, 0),
        'revenue',          COALESCE(sold.revenue, 0),
        'cost',             COALESCE(cost.cost, COALESCE(sold.qty, 0) * COALESCE(p.costprice, 0)),
        'profit',           COALESCE(sold.revenue, 0) - COALESCE(cost.cost, COALESCE(sold.qty, 0) * COALESCE(p.costprice, 0)),
        'lastSoldAt',       lastsold.lastsoldat,
        'lastInAt',         lastin.lastinat,
        'currentStock',     COALESCE(p.currentstock, 0),
        'minimumStockAlert', COALESCE(p.minimumstockalert, 0),
        'stockValue',       GREATEST(COALESCE(p.currentstock, 0), 0) * COALESCE(p.costprice, 0),
        'sellingPrice',     COALESCE(p.sellingprice, 0)
    ) ORDER BY COALESCE(st.stylename, p.productname), ci.size, ci.colour), '[]'::jsonb)
    FROM genericproducts p
    JOIN genericclothingitems ci ON ci.genericproductid = p.genericproductid AND ci.farmid = p_farmid AND ci.isbale = FALSE
    LEFT JOIN genericclothingstyles st ON st.genericclothingstyleid = ci.genericclothingstyleid AND st.isdeleted = FALSE
    LEFT JOIN sold ON sold.genericproductid = p.genericproductid
    LEFT JOIN cost ON cost.genericproductid = p.genericproductid
    LEFT JOIN lastsold ON lastsold.genericproductid = p.genericproductid
    LEFT JOIN lastin ON lastin.genericproductid = p.genericproductid
    WHERE p.farmid = p_farmid AND p.isdeleted = FALSE;
$fn$;

-- ===========================================================================
-- 6. Business template: + Clothing (LIVE body of 362, only the "528" lines added)
-- ===========================================================================

CREATE OR REPLACE FUNCTION public.spgenericbusinesstemplate_apply_extended(p_farmid character varying, p_businesstemplate text, p_industrytemplate text, p_createdby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_base_industry TEXT;
    v_row RECORD;
BEGIN
    -- Map new industry templates to existing base templates
    v_base_industry := CASE p_industrytemplate
        WHEN 'ProduceSeller'   THEN 'Retail'
        WHEN 'Grocery'         THEN 'Retail'
        WHEN 'HardwareShop'    THEN 'Retail'
        WHEN 'ElectronicsShop' THEN 'Retail'
        WHEN 'Wholesaler'      THEN 'Retail'
        WHEN 'Bakery'          THEN 'Retail'
        WHEN 'CarDealership'   THEN 'Retail'
        WHEN 'Pharmacy'        THEN 'Retail'
        WHEN 'Clothing'        THEN 'Retail'   -- 528
        WHEN 'Barbershop'      THEN 'Other'
        WHEN 'Salon'           THEN 'Other'
        WHEN 'AutoRepair'      THEN 'Other'
        WHEN 'Tailor'          THEN 'Other'
        WHEN 'Laundry'         THEN 'Other'
        WHEN 'Freelancer'      THEN 'RetainerBusiness'
        ELSE p_industrytemplate
    END;

    -- Call the original SP with the mapped base industry
    PERFORM spgenericbusinesstemplate_apply(p_farmid, p_businesstemplate, v_base_industry, p_createdby);

    -- Update the actual industry template to the new one (the original set the base)
    UPDATE genericcompanyprofiles
    SET genericindustrytemplate = p_industrytemplate
    WHERE genericcompanyprofiles.farmid = p_farmid;

    -- Industry-specific INCOME categories
    IF p_industrytemplate = 'ProduceSeller' THEN
        FOR v_row IN SELECT unnest(ARRAY['Produce Sales','Yam Sales','Vegetable Sales','Fruit Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Grocery' THEN
        FOR v_row IN SELECT unnest(ARRAY['Grocery Sales','Provisions Sales','Beverage Sales','Household Items Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Barbershop' THEN
        FOR v_row IN SELECT unnest(ARRAY['Haircut Services','Beard & Shave Services','Product Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Salon' THEN
        FOR v_row IN SELECT unnest(ARRAY['Hair Services','Nail Services','Skincare Services','Beauty Product Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Pharmacy' THEN
        FOR v_row IN SELECT unnest(ARRAY['Prescription Medicine Sales','Over-the-Counter Sales','Health Products Sales','Medical Supplies Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Clothing' THEN   -- 528
        FOR v_row IN SELECT unnest(ARRAY['Clothing Sales','Footwear Sales','Kids & Baby Wear Sales','Accessories Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'HardwareShop' THEN
        FOR v_row IN SELECT unnest(ARRAY['Building Materials Sales','Electrical Supplies Sales','Plumbing Supplies Sales','Paint & Finishes Sales','Tools & Equipment Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'ElectronicsShop' THEN
        FOR v_row IN SELECT unnest(ARRAY['Phone Sales','Accessories Sales','Gadget Sales','Repair Services Income']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Wholesaler' THEN
        FOR v_row IN SELECT unnest(ARRAY['Wholesale Sales','Bulk Order Sales','Distribution Income','Retail Markup Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Bakery' THEN
        FOR v_row IN SELECT unnest(ARRAY['Bread Sales','Pastry Sales','Cake & Custom Orders','Wholesale Bakery Sales']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'CarDealership' THEN
        FOR v_row IN SELECT unnest(ARRAY['Vehicle Sales','Parts & Accessories Sales','Service & Repair Income','Finance & Insurance Income']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'AutoRepair' THEN
        FOR v_row IN SELECT unnest(ARRAY['Repair & Labour Income','Parts Sales','Diagnostic Services','Bodywork & Painting Income']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Tailor' THEN
        FOR v_row IN SELECT unnest(ARRAY['Custom Clothing Income','Alterations Income','Fabric Sales','Uniform Orders Income']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Laundry' THEN
        FOR v_row IN SELECT unnest(ARRAY['Washing Services','Dry Cleaning Services','Ironing Services','Special Items / Bulk Cleaning']) AS name
        LOOP
            INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    END IF;

    -- Industry-specific EXPENSE categories
    IF p_industrytemplate = 'ProduceSeller' THEN
        FOR v_row IN SELECT unnest(ARRAY['Spoilage & Waste','Transport to Market','Market Stall / Space Rent','Loading & Offloading']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Grocery' THEN
        FOR v_row IN SELECT unnest(ARRAY['Expired / Damaged Stock','Shop Rent','Shop Maintenance','Display & Shelving']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate IN ('Barbershop', 'Salon') THEN
        FOR v_row IN SELECT unnest(ARRAY['Shop Rent','Equipment & Tools','Supplies & Consumables','Shop Maintenance']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Pharmacy' THEN
        FOR v_row IN SELECT unnest(ARRAY['Shop Rent','Expired Medicine Disposal','Regulatory Fees & Licences','Cold Storage & Equipment']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Clothing' THEN   -- 528
        FOR v_row IN SELECT unnest(ARRAY['Shop Rent','Bale Transport & Loading','Hangers, Bags & Packaging','Washing, Ironing & Repairs','Market Tolls & Levies']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'HardwareShop' THEN
        FOR v_row IN SELECT unnest(ARRAY['Shop Rent','Warehouse Rent','Delivery & Transport','Breakage & Damage','Heavy Equipment Hire']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'ElectronicsShop' THEN
        FOR v_row IN SELECT unnest(ARRAY['Shop Rent','Warranty Claims & Returns','Display & Demo Units','Repair Parts & Tools','Shop Security']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Wholesaler' THEN
        FOR v_row IN SELECT unnest(ARRAY['Warehouse Rent','Delivery & Distribution','Loading & Offloading','Packaging Materials','Vehicle Maintenance']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Bakery' THEN
        FOR v_row IN SELECT unnest(ARRAY['Bakery Rent','Raw Ingredients','Packaging','Oven & Equipment Maintenance','Expired / Unsold Stock']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'CarDealership' THEN
        FOR v_row IN SELECT unnest(ARRAY['Showroom Rent','Vehicle Preparation & Cleaning','Vehicle Registration & Paperwork','Advertising & Marketing','Transport & Towing']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'AutoRepair' THEN
        FOR v_row IN SELECT unnest(ARRAY['Workshop Rent','Tools & Equipment','Spare Parts Purchases','Vehicle Towing','Waste Disposal (Oil, Tyres)']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Tailor' THEN
        FOR v_row IN SELECT unnest(ARRAY['Workshop Rent','Fabric & Materials','Thread & Accessories','Sewing Machine Maintenance','Pattern & Design Supplies']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    ELSIF p_industrytemplate = 'Laundry' THEN
        FOR v_row IN SELECT unnest(ARRAY['Shop Rent','Detergents & Chemicals','Water & Utilities','Machine Maintenance','Packaging & Hangers']) AS name
        LOOP
            INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
            SELECT p_farmid, v_row.name, TRUE, FALSE, NOW(), NOW()
            WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c WHERE c.farmid = p_farmid AND c.name = v_row.name);
        END LOOP;
    END IF;

    -- =====================================================================
    -- School: seed default classes (Ghanaian education system)
    -- =====================================================================
    IF p_industrytemplate = 'School' THEN
        FOR v_row IN
            SELECT * FROM (VALUES
                ('Creche / Nursery', 0),
                ('Kindergarten 1 (KG1)', 1),
                ('Kindergarten 2 (KG2)', 2),
                ('Primary 1', 3),
                ('Primary 2', 4),
                ('Primary 3', 5),
                ('Primary 4', 6),
                ('Primary 5', 7),
                ('Primary 6', 8),
                ('JHS 1', 9),
                ('JHS 2', 10),
                ('JHS 3', 11),
                ('SHS 1', 12),
                ('SHS 2', 13),
                ('SHS 3', 14)
            ) AS t(classname, classlevel)
        LOOP
            INSERT INTO genericclasses (farmid, classname, classlevel, isactive)
            SELECT p_farmid, v_row.classname, v_row.classlevel, TRUE
            WHERE NOT EXISTS (
                SELECT 1 FROM genericclasses c WHERE c.farmid = p_farmid AND c.classname = v_row.classname
            );
        END LOOP;
    END IF;
END;
$function$;
