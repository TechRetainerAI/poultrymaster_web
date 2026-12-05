-- ============================================================================
-- 555  Wholesaler / distributor industry features
--
-- Tables
--   genericwholesalerpricetiers       Tier definitions (Tier 1, Tier 2, etc.)
--   genericwholesalertierprices       Per-product price overrides per tier
--   genericwholesalerreturns          Goods return headers
--   genericwholesalerreturnitems      Line items on a return
--   genericwholesalerreps             Sales representatives
--   genericwholesalerterritories      Territories / zones
--   genericwholesalerloadouts         Van sales / load-out headers
--   genericwholesalerloadoutitems     Products loaded on a truck
--   genericwholesalerreorderrules     Reorder point rules per product
--
-- Every list function returns JSONB built in SQL.
-- ============================================================================

-- ===================== TABLES =====================

-- 1. Price tiers
CREATE TABLE IF NOT EXISTS genericwholesalerpricetiers (
    genericwholesalerpricetierId SERIAL PRIMARY KEY,
    farmid                       VARCHAR(450) NOT NULL,
    tiername                     VARCHAR(100) NOT NULL,       -- e.g. "Tier 1 - Premium", "Tier 2 - Standard"
    discountpercent              NUMERIC(5,2) NOT NULL DEFAULT 0,  -- default % off retail
    description                  TEXT         NULL,
    sortorder                    INT          NOT NULL DEFAULT 0,
    isdefault                    BOOLEAN      NOT NULL DEFAULT FALSE,
    isactive                     BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted                    BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                    TIMESTAMPTZ  NULL,
    CONSTRAINT uq_wholesaler_tier_name UNIQUE (farmid, tiername)
);
CREATE INDEX IF NOT EXISTS ix_wholesalertiers_farmid ON genericwholesalerpricetiers (farmid);

-- 2. Per-product tier prices (overrides the default discount)
CREATE TABLE IF NOT EXISTS genericwholesalertierprices (
    genericwholesalertierpriceId SERIAL PRIMARY KEY,
    farmid                       VARCHAR(450) NOT NULL,
    genericwholesalerpricetierId INT          NOT NULL REFERENCES genericwholesalerpricetiers(genericwholesalerpricetierId),
    genericproductid             INT          NOT NULL,
    tierprice                    NUMERIC(14,2) NOT NULL,      -- specific wholesale price for this product+tier
    minquantity                  INT          NOT NULL DEFAULT 1,  -- minimum qty to get this price
    isdeleted                    BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                    TIMESTAMPTZ  NULL,
    CONSTRAINT uq_wholesaler_tier_product UNIQUE (farmid, genericwholesalerpricetierId, genericproductid, minquantity)
);
CREATE INDEX IF NOT EXISTS ix_wholesalertierprices_tier ON genericwholesalertierprices (genericwholesalerpricetierId);

-- 3. Goods returns
CREATE TABLE IF NOT EXISTS genericwholesalerreturns (
    genericwholesalerreturnid SERIAL PRIMARY KEY,
    farmid                    VARCHAR(450) NOT NULL,
    returnnumber              VARCHAR(50)  NULL,
    customerid                INT          NULL,
    customername              VARCHAR(200) NULL,
    returndate                DATE         NOT NULL DEFAULT CURRENT_DATE,
    reason                    VARCHAR(50)  NOT NULL DEFAULT 'Damaged',
        -- Damaged, Expired, WrongItem, Overstocked, Defective, Other
    status                    VARCHAR(20)  NOT NULL DEFAULT 'Pending',
        -- Pending, Approved, Restocked, CreditIssued, Rejected
    totalvalue                NUMERIC(14,2) NOT NULL DEFAULT 0,
    creditnoteamount          NUMERIC(14,2) NOT NULL DEFAULT 0,
    restockcount              INT          NOT NULL DEFAULT 0,
    notes                     TEXT         NULL,
    approvedby                VARCHAR(450) NULL,
    isdeleted                 BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                 TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                 TIMESTAMPTZ  NULL,
    createdby                 VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_wholesalerreturns_farmid ON genericwholesalerreturns (farmid);
CREATE INDEX IF NOT EXISTS ix_wholesalerreturns_status ON genericwholesalerreturns (farmid, status);

-- 4. Return line items
CREATE TABLE IF NOT EXISTS genericwholesalerreturnitems (
    genericwholesalerreturnitemid SERIAL PRIMARY KEY,
    genericwholesalerreturnid     INT          NOT NULL REFERENCES genericwholesalerreturns(genericwholesalerreturnid),
    farmid                        VARCHAR(450) NOT NULL,
    genericproductid              INT          NULL,
    productname                   VARCHAR(200) NOT NULL,
    quantity                      INT          NOT NULL DEFAULT 1,
    unitprice                     NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalvalue                    NUMERIC(14,2) NOT NULL DEFAULT 0,
    condition                     VARCHAR(20)  NOT NULL DEFAULT 'Damaged',
        -- Good, Damaged, Expired, Defective
    action                        VARCHAR(20)  NOT NULL DEFAULT 'Credit',
        -- Restock, Credit, Dispose, Replace
    isdeleted                     BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_wholesalerreturnitems_returnid ON genericwholesalerreturnitems (genericwholesalerreturnid);

-- 5. Sales representatives
CREATE TABLE IF NOT EXISTS genericwholesalerreps (
    genericwholesalerrepid SERIAL PRIMARY KEY,
    farmid                 VARCHAR(450) NOT NULL,
    repname                VARCHAR(200) NOT NULL,
    phone                  VARCHAR(50)  NULL,
    email                  VARCHAR(200) NULL,
    territoryid            INT          NULL,
    commissionpercent      NUMERIC(5,2) NOT NULL DEFAULT 0,
    monthlytarget          NUMERIC(14,2) NOT NULL DEFAULT 0,
    isactive               BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted              BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat              TIMESTAMPTZ  NULL
);
CREATE INDEX IF NOT EXISTS ix_wholesalerreps_farmid ON genericwholesalerreps (farmid);

-- 6. Territories / zones
CREATE TABLE IF NOT EXISTS genericwholesalerterritories (
    genericwholesalerterritoryid SERIAL PRIMARY KEY,
    farmid                       VARCHAR(450) NOT NULL,
    territoryname                VARCHAR(200) NOT NULL,
    region                       VARCHAR(200) NULL,
    description                  TEXT         NULL,
    assignedrepid                INT          NULL,
    customercount                INT          NOT NULL DEFAULT 0,
    isactive                     BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted                    BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                    TIMESTAMPTZ  NULL
);
CREATE INDEX IF NOT EXISTS ix_wholesalerterritories_farmid ON genericwholesalerterritories (farmid);

-- 7. Load-out / van sales headers
CREATE TABLE IF NOT EXISTS genericwholesalerloadouts (
    genericwholesalerloadoutid SERIAL PRIMARY KEY,
    farmid                     VARCHAR(450) NOT NULL,
    loadoutnumber              VARCHAR(50)  NULL,
    loadoutdate                DATE         NOT NULL DEFAULT CURRENT_DATE,
    repid                      INT          NULL,
    repname                    VARCHAR(200) NULL,
    drivername                 VARCHAR(200) NULL,
    vehicleinfo                VARCHAR(200) NULL,
    status                     VARCHAR(20)  NOT NULL DEFAULT 'Loading',
        -- Loading, Dispatched, InProgress, Returned, Reconciled
    totalloaded                INT          NOT NULL DEFAULT 0,
    totalsold                  INT          NOT NULL DEFAULT 0,
    totalreturned              INT          NOT NULL DEFAULT 0,
    totalrevenue               NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcollected             NUMERIC(14,2) NOT NULL DEFAULT 0,
    notes                      TEXT         NULL,
    isdeleted                  BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                  TIMESTAMPTZ  NULL,
    createdby                  VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_wholesalerloadouts_farmid ON genericwholesalerloadouts (farmid);
CREATE INDEX IF NOT EXISTS ix_wholesalerloadouts_status ON genericwholesalerloadouts (farmid, status);

-- 8. Load-out line items
CREATE TABLE IF NOT EXISTS genericwholesalerloadoutitems (
    genericwholesalerloadoutitemid SERIAL PRIMARY KEY,
    genericwholesalerloadoutid     INT          NOT NULL REFERENCES genericwholesalerloadouts(genericwholesalerloadoutid),
    farmid                         VARCHAR(450) NOT NULL,
    genericproductid               INT          NULL,
    productname                    VARCHAR(200) NOT NULL,
    qtyloaded                      INT          NOT NULL DEFAULT 0,
    qtysold                        INT          NOT NULL DEFAULT 0,
    qtyreturned                    INT          NOT NULL DEFAULT 0,
    qtydamaged                     INT          NOT NULL DEFAULT 0,
    unitprice                      NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalrevenue                   NUMERIC(14,2) NOT NULL DEFAULT 0,
    isdeleted                      BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                      TIMESTAMPTZ  NULL
);
CREATE INDEX IF NOT EXISTS ix_wholesalerloadoutitems_loadoutid ON genericwholesalerloadoutitems (genericwholesalerloadoutid);

-- 9. Reorder rules
CREATE TABLE IF NOT EXISTS genericwholesalerreorderrules (
    genericwholesalerreorderruleid SERIAL PRIMARY KEY,
    farmid                         VARCHAR(450) NOT NULL,
    genericproductid               INT          NOT NULL,
    productname                    VARCHAR(200) NULL,
    reorderpoint                   INT          NOT NULL DEFAULT 10,
    reorderquantity                INT          NOT NULL DEFAULT 50,
    preferredsupplierid            INT          NULL,
    leadtimedays                   INT          NOT NULL DEFAULT 3,
    isactive                       BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted                      BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                      TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                      TIMESTAMPTZ  NULL,
    CONSTRAINT uq_wholesaler_reorder_product UNIQUE (farmid, genericproductid)
);
CREATE INDEX IF NOT EXISTS ix_wholesalerreorderrules_farmid ON genericwholesalerreorderrules (farmid);


-- ===================== RETURN NUMBER GENERATOR =====================

CREATE OR REPLACE FUNCTION fnwholesaler_next_return_number(p_farmid TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $fn$
DECLARE v_today TEXT := TO_CHAR(CURRENT_DATE, 'YYYYMMDD'); v_seq INT;
BEGIN
    SELECT COALESCE(MAX(
        CASE WHEN returnnumber LIKE 'RET-' || v_today || '-%'
             THEN NULLIF(SPLIT_PART(returnnumber, '-', 3), '')::int ELSE 0 END
    ), 0) + 1 INTO v_seq
    FROM genericwholesalerreturns WHERE farmid = p_farmid AND returnnumber LIKE 'RET-' || v_today || '-%';
    RETURN 'RET-' || v_today || '-' || LPAD(v_seq::text, 3, '0');
END $fn$;

-- Load-out number generator
CREATE OR REPLACE FUNCTION fnwholesaler_next_loadout_number(p_farmid TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $fn$
DECLARE v_today TEXT := TO_CHAR(CURRENT_DATE, 'YYYYMMDD'); v_seq INT;
BEGIN
    SELECT COALESCE(MAX(
        CASE WHEN loadoutnumber LIKE 'VAN-' || v_today || '-%'
             THEN NULLIF(SPLIT_PART(loadoutnumber, '-', 3), '')::int ELSE 0 END
    ), 0) + 1 INTO v_seq
    FROM genericwholesalerloadouts WHERE farmid = p_farmid AND loadoutnumber LIKE 'VAN-' || v_today || '-%';
    RETURN 'VAN-' || v_today || '-' || LPAD(v_seq::text, 3, '0');
END $fn$;


-- ===================== STORED PROCEDURES =====================

-- ============================================================
-- PRICE TIERS
-- ============================================================

CREATE OR REPLACE FUNCTION spwholesaler_tier_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.sortorder, r.tiername)
        FROM (
            SELECT t.*,
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(tp) ORDER BY tp.genericproductid, tp.minquantity)
                       FROM genericwholesalertierprices tp
                       WHERE tp.genericwholesalerpricetierId = t.genericwholesalerpricetierId AND tp.isdeleted = FALSE
                   ), '[]'::jsonb) AS prices
            FROM genericwholesalerpricetiers t
            WHERE t.farmid = p_farmid AND t.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_tier_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericwholesalerpricetiers SET
            tiername        = COALESCE(p_data->>'tiername', tiername),
            discountpercent = COALESCE((p_data->>'discountpercent')::numeric, discountpercent),
            description     = p_data->>'description',
            sortorder       = COALESCE((p_data->>'sortorder')::int, sortorder),
            isdefault       = COALESCE((p_data->>'isdefault')::boolean, isdefault),
            isactive        = COALESCE((p_data->>'isactive')::boolean, isactive),
            updatedat       = NOW()
        WHERE genericwholesalerpricetierId = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericwholesalerpricetiers (farmid, tiername, discountpercent, description, sortorder, isdefault, isactive)
        VALUES (p_farmid, p_data->>'tiername', COALESCE((p_data->>'discountpercent')::numeric, 0),
                p_data->>'description', COALESCE((p_data->>'sortorder')::int, 0),
                COALESCE((p_data->>'isdefault')::boolean, FALSE), TRUE)
        RETURNING genericwholesalerpricetierId INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_tier_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalerpricetiers SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalerpricetierId = p_id AND farmid = p_farmid;
END $fn$;

-- Tier price (per product override)
CREATE OR REPLACE FUNCTION spwholesaler_tierprice_save(p_farmid TEXT, p_tierid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    INSERT INTO genericwholesalertierprices (farmid, genericwholesalerpricetierId, genericproductid, tierprice, minquantity)
    VALUES (p_farmid, p_tierid, (p_data->>'genericproductid')::int,
            COALESCE((p_data->>'tierprice')::numeric, 0), COALESCE((p_data->>'minquantity')::int, 1))
    ON CONFLICT (farmid, genericwholesalerpricetierId, genericproductid, minquantity)
    DO UPDATE SET tierprice = EXCLUDED.tierprice, updatedat = NOW()
    RETURNING genericwholesalertierpriceId INTO v_id;
    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_tierprice_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalertierprices SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalertierpriceId = p_id AND farmid = p_farmid;
END $fn$;

-- Get price for a product+tier+qty (used at sale time)
CREATE OR REPLACE FUNCTION spwholesaler_get_price(p_farmid TEXT, p_tierid INT, p_productid INT, p_qty INT DEFAULT 1)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
DECLARE v_price NUMERIC; v_tier RECORD; v_product RECORD;
BEGIN
    SELECT * INTO v_tier FROM genericwholesalerpricetiers
    WHERE genericwholesalerpricetierId = p_tierid AND farmid = p_farmid AND isdeleted = FALSE;

    SELECT sellingprice, costprice, productname INTO v_product
    FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid;

    -- Try specific tier price (highest minquantity that qualifies)
    SELECT tierprice INTO v_price FROM genericwholesalertierprices
    WHERE genericwholesalerpricetierId = p_tierid AND genericproductid = p_productid
      AND farmid = p_farmid AND isdeleted = FALSE AND minquantity <= p_qty
    ORDER BY minquantity DESC LIMIT 1;

    -- Fallback: apply tier's default discount
    IF v_price IS NULL AND v_tier IS NOT NULL THEN
        v_price := v_product.sellingprice * (1 - v_tier.discountpercent / 100);
    END IF;

    IF v_price IS NULL THEN v_price := v_product.sellingprice; END IF;

    RETURN jsonb_build_object(
        'productid', p_productid, 'productname', v_product.productname,
        'retailprice', v_product.sellingprice, 'tierprice', ROUND(v_price, 2),
        'discount', ROUND(v_product.sellingprice - v_price, 2),
        'tierid', p_tierid, 'tiername', v_tier.tiername
    );
END $fn$;

-- ============================================================
-- GOODS RETURNS
-- ============================================================

CREATE OR REPLACE FUNCTION spwholesaler_return_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status WHEN 'Pending' THEN 1 WHEN 'Approved' THEN 2 ELSE 3 END,
            r.returndate DESC)
        FROM (
            SELECT rt.*,
                   c.customername AS "customerNameLinked",
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(ri) ORDER BY ri.createdat)
                       FROM genericwholesalerreturnitems ri
                       WHERE ri.genericwholesalerreturnid = rt.genericwholesalerreturnid AND ri.isdeleted = FALSE
                   ), '[]'::jsonb) AS items
            FROM genericwholesalerreturns rt
            LEFT JOIN genericcustomers c ON c.genericcustomerid = rt.customerid AND c.farmid = rt.farmid
            WHERE rt.farmid = p_farmid AND rt.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_return_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_num TEXT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericwholesalerreturns SET
            customerid       = (p_data->>'customerid')::int,
            customername     = p_data->>'customername',
            returndate       = COALESCE((p_data->>'returndate')::date, returndate),
            reason           = COALESCE(p_data->>'reason', reason),
            status           = COALESCE(p_data->>'status', status),
            creditnoteamount = COALESCE((p_data->>'creditnoteamount')::numeric, creditnoteamount),
            notes            = p_data->>'notes',
            approvedby       = CASE WHEN p_data->>'status' = 'Approved' THEN p_by ELSE approvedby END,
            updatedat        = NOW()
        WHERE genericwholesalerreturnid = p_id AND farmid = p_farmid;
        -- Recalculate totals
        UPDATE genericwholesalerreturns SET
            totalvalue = COALESCE((SELECT SUM(totalvalue) FROM genericwholesalerreturnitems WHERE genericwholesalerreturnid = p_id AND isdeleted = FALSE), 0),
            restockcount = COALESCE((SELECT SUM(quantity) FROM genericwholesalerreturnitems WHERE genericwholesalerreturnid = p_id AND isdeleted = FALSE AND action = 'Restock'), 0)
        WHERE genericwholesalerreturnid = p_id;
        RETURN p_id;
    ELSE
        v_num := fnwholesaler_next_return_number(p_farmid);
        INSERT INTO genericwholesalerreturns
            (farmid, returnnumber, customerid, customername, returndate, reason, status, notes, createdby)
        VALUES (p_farmid, v_num, (p_data->>'customerid')::int, p_data->>'customername',
                COALESCE((p_data->>'returndate')::date, CURRENT_DATE),
                COALESCE(p_data->>'reason', 'Damaged'), 'Pending', p_data->>'notes', p_by)
        RETURNING genericwholesalerreturnid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_return_item_add(p_farmid TEXT, p_returnid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_total NUMERIC;
BEGIN
    INSERT INTO genericwholesalerreturnitems
        (genericwholesalerreturnid, farmid, genericproductid, productname, quantity, unitprice, totalvalue, condition, action)
    VALUES (p_returnid, p_farmid, (p_data->>'genericproductid')::int, p_data->>'productname',
            COALESCE((p_data->>'quantity')::int, 1), COALESCE((p_data->>'unitprice')::numeric, 0),
            COALESCE((p_data->>'totalvalue')::numeric, 0),
            COALESCE(p_data->>'condition', 'Damaged'), COALESCE(p_data->>'action', 'Credit'))
    RETURNING genericwholesalerreturnitemid INTO v_id;

    -- Recalculate return totals
    UPDATE genericwholesalerreturns SET
        totalvalue = COALESCE((SELECT SUM(totalvalue) FROM genericwholesalerreturnitems WHERE genericwholesalerreturnid = p_returnid AND isdeleted = FALSE), 0),
        restockcount = COALESCE((SELECT SUM(quantity) FROM genericwholesalerreturnitems WHERE genericwholesalerreturnid = p_returnid AND isdeleted = FALSE AND action = 'Restock'), 0),
        updatedat = NOW()
    WHERE genericwholesalerreturnid = p_returnid;
    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_return_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalerreturns SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalerreturnid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- SALES REPS & TERRITORIES
-- ============================================================

CREATE OR REPLACE FUNCTION spwholesaler_rep_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.repname)
        FROM (
            SELECT rp.*,
                   t.territoryname AS "territoryName"
            FROM genericwholesalerreps rp
            LEFT JOIN genericwholesalerterritories t ON t.genericwholesalerterritoryid = rp.territoryid AND t.farmid = rp.farmid
            WHERE rp.farmid = p_farmid AND rp.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_rep_save(p_farmid TEXT, p_id INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericwholesalerreps SET
            repname           = COALESCE(p_data->>'repname', repname),
            phone             = p_data->>'phone',
            email             = p_data->>'email',
            territoryid       = (p_data->>'territoryid')::int,
            commissionpercent = COALESCE((p_data->>'commissionpercent')::numeric, commissionpercent),
            monthlytarget     = COALESCE((p_data->>'monthlytarget')::numeric, monthlytarget),
            isactive          = COALESCE((p_data->>'isactive')::boolean, isactive),
            updatedat         = NOW()
        WHERE genericwholesalerrepid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericwholesalerreps (farmid, repname, phone, email, territoryid, commissionpercent, monthlytarget)
        VALUES (p_farmid, p_data->>'repname', p_data->>'phone', p_data->>'email',
                (p_data->>'territoryid')::int, COALESCE((p_data->>'commissionpercent')::numeric, 0),
                COALESCE((p_data->>'monthlytarget')::numeric, 0))
        RETURNING genericwholesalerrepid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_rep_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalerreps SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalerrepid = p_id AND farmid = p_farmid;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_territory_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.territoryname)
        FROM (
            SELECT t.*,
                   rp.repname AS "assignedRepName"
            FROM genericwholesalerterritories t
            LEFT JOIN genericwholesalerreps rp ON rp.genericwholesalerrepid = t.assignedrepid AND rp.farmid = t.farmid
            WHERE t.farmid = p_farmid AND t.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_territory_save(p_farmid TEXT, p_id INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericwholesalerterritories SET
            territoryname = COALESCE(p_data->>'territoryname', territoryname),
            region        = p_data->>'region',
            description   = p_data->>'description',
            assignedrepid = (p_data->>'assignedrepid')::int,
            isactive      = COALESCE((p_data->>'isactive')::boolean, isactive),
            updatedat     = NOW()
        WHERE genericwholesalerterritoryid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericwholesalerterritories (farmid, territoryname, region, description, assignedrepid)
        VALUES (p_farmid, p_data->>'territoryname', p_data->>'region', p_data->>'description', (p_data->>'assignedrepid')::int)
        RETURNING genericwholesalerterritoryid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_territory_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalerterritories SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalerterritoryid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- LOAD-OUTS / VAN SALES
-- ============================================================

CREATE OR REPLACE FUNCTION spwholesaler_loadout_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status WHEN 'Loading' THEN 1 WHEN 'Dispatched' THEN 2 WHEN 'InProgress' THEN 3 ELSE 4 END,
            r.loadoutdate DESC)
        FROM (
            SELECT lo.*,
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(li) ORDER BY li.productname)
                       FROM genericwholesalerloadoutitems li
                       WHERE li.genericwholesalerloadoutid = lo.genericwholesalerloadoutid AND li.isdeleted = FALSE
                   ), '[]'::jsonb) AS items
            FROM genericwholesalerloadouts lo
            WHERE lo.farmid = p_farmid AND lo.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_loadout_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_num TEXT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericwholesalerloadouts SET
            repid        = (p_data->>'repid')::int,
            repname      = p_data->>'repname',
            drivername   = p_data->>'drivername',
            vehicleinfo  = p_data->>'vehicleinfo',
            status       = COALESCE(p_data->>'status', status),
            notes        = p_data->>'notes',
            updatedat    = NOW()
        WHERE genericwholesalerloadoutid = p_id AND farmid = p_farmid;
        -- Recalculate
        UPDATE genericwholesalerloadouts SET
            totalloaded   = COALESCE((SELECT SUM(qtyloaded) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_id AND isdeleted = FALSE), 0),
            totalsold     = COALESCE((SELECT SUM(qtysold) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_id AND isdeleted = FALSE), 0),
            totalreturned = COALESCE((SELECT SUM(qtyreturned + qtydamaged) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_id AND isdeleted = FALSE), 0),
            totalrevenue  = COALESCE((SELECT SUM(totalrevenue) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_id AND isdeleted = FALSE), 0)
        WHERE genericwholesalerloadoutid = p_id;
        RETURN p_id;
    ELSE
        v_num := fnwholesaler_next_loadout_number(p_farmid);
        INSERT INTO genericwholesalerloadouts
            (farmid, loadoutnumber, loadoutdate, repid, repname, drivername, vehicleinfo, status, notes, createdby)
        VALUES (p_farmid, v_num, COALESCE((p_data->>'loadoutdate')::date, CURRENT_DATE),
                (p_data->>'repid')::int, p_data->>'repname', p_data->>'drivername',
                p_data->>'vehicleinfo', 'Loading', p_data->>'notes', p_by)
        RETURNING genericwholesalerloadoutid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_loadout_item_save(p_farmid TEXT, p_loadoutid INT, p_itemid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_itemid IS NOT NULL AND p_itemid > 0 THEN
        UPDATE genericwholesalerloadoutitems SET
            qtysold     = COALESCE((p_data->>'qtysold')::int, qtysold),
            qtyreturned = COALESCE((p_data->>'qtyreturned')::int, qtyreturned),
            qtydamaged  = COALESCE((p_data->>'qtydamaged')::int, qtydamaged),
            totalrevenue = COALESCE((p_data->>'qtysold')::int, qtysold) * unitprice,
            updatedat   = NOW()
        WHERE genericwholesalerloadoutitemid = p_itemid AND farmid = p_farmid;
        v_id := p_itemid;
    ELSE
        INSERT INTO genericwholesalerloadoutitems
            (genericwholesalerloadoutid, farmid, genericproductid, productname, qtyloaded, unitprice)
        VALUES (p_loadoutid, p_farmid, (p_data->>'genericproductid')::int, p_data->>'productname',
                COALESCE((p_data->>'qtyloaded')::int, 0), COALESCE((p_data->>'unitprice')::numeric, 0))
        RETURNING genericwholesalerloadoutitemid INTO v_id;
    END IF;
    -- Recalculate loadout totals
    UPDATE genericwholesalerloadouts SET
        totalloaded   = COALESCE((SELECT SUM(qtyloaded) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_loadoutid AND isdeleted = FALSE), 0),
        totalsold     = COALESCE((SELECT SUM(qtysold) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_loadoutid AND isdeleted = FALSE), 0),
        totalreturned = COALESCE((SELECT SUM(qtyreturned + qtydamaged) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_loadoutid AND isdeleted = FALSE), 0),
        totalrevenue  = COALESCE((SELECT SUM(totalrevenue) FROM genericwholesalerloadoutitems WHERE genericwholesalerloadoutid = p_loadoutid AND isdeleted = FALSE), 0),
        updatedat = NOW()
    WHERE genericwholesalerloadoutid = p_loadoutid;
    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_loadout_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalerloadouts SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalerloadoutid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- REORDER RULES & SUGGESTIONS
-- ============================================================

CREATE OR REPLACE FUNCTION spwholesaler_reorder_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.needsreorder DESC, r.productname)
        FROM (
            SELECT rr.*,
                   p.productname, p.currentstock, p.sellingprice, p.costprice,
                   s.suppliername AS "supplierName",
                   (p.currentstock <= rr.reorderpoint) AS needsreorder
            FROM genericwholesalerreorderrules rr
            JOIN genericproducts p ON p.genericproductid = rr.genericproductid AND p.farmid = rr.farmid
            LEFT JOIN genericsuppliers s ON s.genericsupplierid = rr.preferredsupplierid AND s.farmid = rr.farmid
            WHERE rr.farmid = p_farmid AND rr.isdeleted = FALSE AND rr.isactive = TRUE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_reorder_save(p_farmid TEXT, p_id INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericwholesalerreorderrules SET
            reorderpoint      = COALESCE((p_data->>'reorderpoint')::int, reorderpoint),
            reorderquantity   = COALESCE((p_data->>'reorderquantity')::int, reorderquantity),
            preferredsupplierid = (p_data->>'preferredsupplierid')::int,
            leadtimedays      = COALESCE((p_data->>'leadtimedays')::int, leadtimedays),
            isactive          = COALESCE((p_data->>'isactive')::boolean, isactive),
            updatedat         = NOW()
        WHERE genericwholesalerreorderruleid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericwholesalerreorderrules (farmid, genericproductid, productname, reorderpoint, reorderquantity, preferredsupplierid, leadtimedays)
        VALUES (p_farmid, (p_data->>'genericproductid')::int, p_data->>'productname',
                COALESCE((p_data->>'reorderpoint')::int, 10), COALESCE((p_data->>'reorderquantity')::int, 50),
                (p_data->>'preferredsupplierid')::int, COALESCE((p_data->>'leadtimedays')::int, 3))
        ON CONFLICT (farmid, genericproductid) DO UPDATE SET
            reorderpoint = EXCLUDED.reorderpoint, reorderquantity = EXCLUDED.reorderquantity,
            preferredsupplierid = EXCLUDED.preferredsupplierid, leadtimedays = EXCLUDED.leadtimedays,
            productname = EXCLUDED.productname, isactive = TRUE, isdeleted = FALSE, updatedat = NOW()
        RETURNING genericwholesalerreorderruleid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_reorder_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericwholesalerreorderrules SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericwholesalerreorderruleid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- DASHBOARD & REPORTS
-- ============================================================

CREATE OR REPLACE FUNCTION spwholesaler_dashboard(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'totalCustomers', (SELECT COUNT(*) FROM genericcustomers WHERE farmid = p_farmid AND isdeleted = FALSE),
        'activeReps', (SELECT COUNT(*) FROM genericwholesalerreps WHERE farmid = p_farmid AND isactive = TRUE AND isdeleted = FALSE),
        'territories', (SELECT COUNT(*) FROM genericwholesalerterritories WHERE farmid = p_farmid AND isdeleted = FALSE),
        'priceTiers', (SELECT COUNT(*) FROM genericwholesalerpricetiers WHERE farmid = p_farmid AND isdeleted = FALSE),
        'pendingReturns', (SELECT COUNT(*) FROM genericwholesalerreturns WHERE farmid = p_farmid AND status = 'Pending' AND isdeleted = FALSE),
        'returnsValue', COALESCE((SELECT SUM(totalvalue) FROM genericwholesalerreturns WHERE farmid = p_farmid AND status = 'Pending' AND isdeleted = FALSE), 0),
        'activeLoadouts', (SELECT COUNT(*) FROM genericwholesalerloadouts WHERE farmid = p_farmid AND status IN ('Loading','Dispatched','InProgress') AND isdeleted = FALSE),
        'loadoutRevenue', COALESCE((SELECT SUM(totalrevenue) FROM genericwholesalerloadouts WHERE farmid = p_farmid AND isdeleted = FALSE AND loadoutdate >= CURRENT_DATE - 30), 0),
        'needsReorder', (SELECT COUNT(*) FROM genericwholesalerreorderrules rr JOIN genericproducts p ON p.genericproductid = rr.genericproductid AND p.farmid = rr.farmid WHERE rr.farmid = p_farmid AND rr.isdeleted = FALSE AND rr.isactive = TRUE AND p.currentstock <= rr.reorderpoint),
        'productCount', (SELECT COUNT(*) FROM genericproducts WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE)
    );
END $fn$;

CREATE OR REPLACE FUNCTION spwholesaler_report(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'returnsByReason', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r))
            FROM (SELECT reason, COUNT(*) AS count, COALESCE(SUM(totalvalue),0) AS value
                  FROM genericwholesalerreturns WHERE farmid = p_farmid AND isdeleted = FALSE AND returndate BETWEEN p_from AND p_to
                  GROUP BY reason ORDER BY value DESC) r
        ), '[]'::jsonb),
        'loadoutSummary', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r))
            FROM (SELECT loadoutnumber, loadoutdate, repname, totalloaded, totalsold, totalreturned, totalrevenue, status
                  FROM genericwholesalerloadouts WHERE farmid = p_farmid AND isdeleted = FALSE AND loadoutdate BETWEEN p_from AND p_to
                  ORDER BY loadoutdate DESC) r
        ), '[]'::jsonb),
        'topProducts', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r))
            FROM (SELECT li.productname, SUM(li.qtysold) AS totalsold, SUM(li.totalrevenue) AS revenue
                  FROM genericwholesalerloadoutitems li
                  JOIN genericwholesalerloadouts lo ON lo.genericwholesalerloadoutid = li.genericwholesalerloadoutid
                  WHERE li.farmid = p_farmid AND li.isdeleted = FALSE AND lo.loadoutdate BETWEEN p_from AND p_to
                  GROUP BY li.productname ORDER BY revenue DESC LIMIT 20) r
        ), '[]'::jsonb),
        'totalReturnsValue', COALESCE((SELECT SUM(totalvalue) FROM genericwholesalerreturns WHERE farmid = p_farmid AND isdeleted = FALSE AND returndate BETWEEN p_from AND p_to), 0),
        'totalLoadoutRevenue', COALESCE((SELECT SUM(totalrevenue) FROM genericwholesalerloadouts WHERE farmid = p_farmid AND isdeleted = FALSE AND loadoutdate BETWEEN p_from AND p_to), 0),
        'totalLoadouts', (SELECT COUNT(*) FROM genericwholesalerloadouts WHERE farmid = p_farmid AND isdeleted = FALSE AND loadoutdate BETWEEN p_from AND p_to),
        'totalReturns', (SELECT COUNT(*) FROM genericwholesalerreturns WHERE farmid = p_farmid AND isdeleted = FALSE AND returndate BETWEEN p_from AND p_to)
    );
END $fn$;

-- Customer history for wholesaler
CREATE OR REPLACE FUNCTION spwholesaler_customer_history(p_farmid TEXT, p_customerid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'returns', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.returndate DESC)
            FROM (SELECT rt.*, COALESCE((SELECT jsonb_agg(row_to_jsonb(ri)) FROM genericwholesalerreturnitems ri WHERE ri.genericwholesalerreturnid = rt.genericwholesalerreturnid AND ri.isdeleted = FALSE), '[]'::jsonb) AS items
                  FROM genericwholesalerreturns rt WHERE rt.farmid = p_farmid AND rt.customerid = p_customerid AND rt.isdeleted = FALSE) r
        ), '[]'::jsonb),
        'totalReturnsValue', COALESCE((SELECT SUM(totalvalue) FROM genericwholesalerreturns WHERE farmid = p_farmid AND customerid = p_customerid AND isdeleted = FALSE), 0),
        'returnCount', (SELECT COUNT(*) FROM genericwholesalerreturns WHERE farmid = p_farmid AND customerid = p_customerid AND isdeleted = FALSE)
    );
END $fn$;

-- ===================== EXTRA SEEDED CATEGORIES =====================

CREATE OR REPLACE FUNCTION spwholesaler_seed_extra_categories(p_farmid TEXT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES ('Van Sales Revenue'), ('Credit Sales'), ('COD Sales'), ('Returns Credit Notes'), ('Commission Earned')) v(name)
    WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories sc WHERE sc.farmid = p_farmid AND sc.name = v.name AND sc.isdeleted = FALSE);

    INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES ('Sales Rep Commissions'), ('Returns & Refunds'), ('Route Fuel Costs'), ('Goods Damage & Spoilage'), ('Credit Bad Debts')) v(name)
    WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories ec WHERE ec.farmid = p_farmid AND ec.name = v.name AND ec.isdeleted = FALSE);
END $fn$;

-- Seed for all existing Wholesaler farms
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT farmid FROM genericcompanyprofiles WHERE genericindustrytemplate = 'Wholesaler'
    LOOP PERFORM spwholesaler_seed_extra_categories(r.farmid); END LOOP;
END $$;
