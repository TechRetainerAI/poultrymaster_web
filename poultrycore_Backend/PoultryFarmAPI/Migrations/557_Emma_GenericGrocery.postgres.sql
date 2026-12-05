-- ============================================================================
-- 557  Grocery shop / mini-mart industry features
--
-- Tables
--   genericgroceryexpirybatches       Batch / expiry tracking per product
--   genericgrocerypromotions          Promotions & deals
--   genericgrocerystocktakes          Stock take / physical count headers
--   genericgrocerystocktakeitems      Count lines per stock take
--   genericgroceryshrinkage           Shrinkage / loss log
--   genericgroceryreordertemplates    Quick reorder templates
--   genericgroceryreordertemplateitems Items per reorder template
-- ============================================================================

-- 1. Expiry batch tracking
CREATE TABLE IF NOT EXISTS genericgroceryexpirybatches (
    genericgroceryexpirybatchid SERIAL PRIMARY KEY,
    farmid                      VARCHAR(450) NOT NULL,
    genericproductid            INT          NOT NULL,
    productname                 VARCHAR(200) NULL,
    batchnumber                 VARCHAR(100) NULL,
    expirydate                  DATE         NOT NULL,
    quantity                    INT          NOT NULL DEFAULT 0,
    costprice                   NUMERIC(14,2) NOT NULL DEFAULT 0,
    status                      VARCHAR(20)  NOT NULL DEFAULT 'Active',
        -- Active, NearExpiry, Expired, WrittenOff
    receiveddate                DATE         NULL,
    supplierid                  INT          NULL,
    notes                       TEXT         NULL,
    isdeleted                   BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                   TIMESTAMPTZ  NULL,
    createdby                   VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_groceryexpiry_farmid ON genericgroceryexpirybatches (farmid);
CREATE INDEX IF NOT EXISTS ix_groceryexpiry_date ON genericgroceryexpirybatches (farmid, expirydate);
CREATE INDEX IF NOT EXISTS ix_groceryexpiry_product ON genericgroceryexpirybatches (farmid, genericproductid);

-- 2. Promotions
CREATE TABLE IF NOT EXISTS genericgrocerypromotions (
    genericgrocerypromotionid SERIAL PRIMARY KEY,
    farmid                    VARCHAR(450) NOT NULL,
    promotionname             VARCHAR(200) NOT NULL,
    promotiontype             VARCHAR(30)  NOT NULL DEFAULT 'PercentOff',
        -- PercentOff, FixedDiscount, BuyXGetY, BundleDeal
    discountpercent           NUMERIC(5,2) NOT NULL DEFAULT 0,
    discountamount            NUMERIC(14,2) NOT NULL DEFAULT 0,
    buyquantity               INT          NOT NULL DEFAULT 0,   -- for BuyXGetY: buy X
    getquantity               INT          NOT NULL DEFAULT 0,   -- for BuyXGetY: get Y free
    genericproductid          INT          NULL,                  -- applies to specific product
    categoryname              VARCHAR(100) NULL,                  -- or applies to category
    startdate                 DATE         NOT NULL DEFAULT CURRENT_DATE,
    enddate                   DATE         NULL,
    isactive                  BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted                 BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                 TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                 TIMESTAMPTZ  NULL,
    createdby                 VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_grocerypromos_farmid ON genericgrocerypromotions (farmid);
CREATE INDEX IF NOT EXISTS ix_grocerypromos_active ON genericgrocerypromotions (farmid, isactive, startdate, enddate);

-- 3. Stock take headers
CREATE TABLE IF NOT EXISTS genericgrocerystocktakes (
    genericgrocerystocktakeid SERIAL PRIMARY KEY,
    farmid                    VARCHAR(450) NOT NULL,
    takenumber                VARCHAR(50)  NULL,
    takedate                  DATE         NOT NULL DEFAULT CURRENT_DATE,
    status                    VARCHAR(20)  NOT NULL DEFAULT 'InProgress',
        -- InProgress, Completed, Cancelled
    totalitems                INT          NOT NULL DEFAULT 0,
    totalvariance             INT          NOT NULL DEFAULT 0,
    variancevalue             NUMERIC(14,2) NOT NULL DEFAULT 0,
    countedby                 VARCHAR(500) NULL,
    notes                     TEXT         NULL,
    isdeleted                 BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                 TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                 TIMESTAMPTZ  NULL,
    createdby                 VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_grocerystocktakes_farmid ON genericgrocerystocktakes (farmid);

-- 4. Stock take line items
CREATE TABLE IF NOT EXISTS genericgrocerystocktakeitems (
    genericgrocerystocktakeitemid SERIAL PRIMARY KEY,
    genericgrocerystocktakeid     INT          NOT NULL REFERENCES genericgrocerystocktakes(genericgrocerystocktakeid),
    farmid                        VARCHAR(450) NOT NULL,
    genericproductid              INT          NULL,
    productname                   VARCHAR(200) NOT NULL,
    systemqty                     INT          NOT NULL DEFAULT 0,
    countedqty                    INT          NOT NULL DEFAULT 0,
    variance                      INT          NOT NULL DEFAULT 0,
    unitcost                      NUMERIC(14,2) NOT NULL DEFAULT 0,
    variancevalue                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    isdeleted                     BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                     TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_grocerystocktakeitems_takeid ON genericgrocerystocktakeitems (genericgrocerystocktakeid);

-- 5. Shrinkage log
CREATE TABLE IF NOT EXISTS genericgroceryshrinkage (
    genericgroceryshrinkageid SERIAL PRIMARY KEY,
    farmid                    VARCHAR(450) NOT NULL,
    shrinkagedate             DATE         NOT NULL DEFAULT CURRENT_DATE,
    genericproductid          INT          NULL,
    productname               VARCHAR(200) NOT NULL,
    quantity                  INT          NOT NULL DEFAULT 1,
    unitcost                  NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcost                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    reason                    VARCHAR(30)  NOT NULL DEFAULT 'Expired',
        -- Expired, Damaged, Theft, Spoilage, Breakage, Other
    notes                     TEXT         NULL,
    isdeleted                 BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                 TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    createdby                 VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_groceryshrinkage_farmid ON genericgroceryshrinkage (farmid);
CREATE INDEX IF NOT EXISTS ix_groceryshrinkage_date ON genericgroceryshrinkage (farmid, shrinkagedate);

-- 6. Reorder templates
CREATE TABLE IF NOT EXISTS genericgroceryreordertemplates (
    genericgroceryreordertemplateid SERIAL PRIMARY KEY,
    farmid                          VARCHAR(450) NOT NULL,
    templatename                    VARCHAR(200) NOT NULL,
    supplierid                      INT          NULL,
    suppliername                    VARCHAR(200) NULL,
    frequency                       VARCHAR(20)  NOT NULL DEFAULT 'Weekly',
        -- Daily, Weekly, BiWeekly, Monthly
    lastused                        DATE         NULL,
    isactive                        BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted                       BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                       TIMESTAMPTZ  NULL
);
CREATE INDEX IF NOT EXISTS ix_groceryreordertemplates_farmid ON genericgroceryreordertemplates (farmid);

-- 7. Reorder template items
CREATE TABLE IF NOT EXISTS genericgroceryreordertemplateitems (
    genericgroceryreordertemplateitemid SERIAL PRIMARY KEY,
    genericgroceryreordertemplateid     INT          NOT NULL REFERENCES genericgroceryreordertemplates(genericgroceryreordertemplateid),
    farmid                              VARCHAR(450) NOT NULL,
    genericproductid                    INT          NULL,
    productname                         VARCHAR(200) NOT NULL,
    defaultqty                          INT          NOT NULL DEFAULT 1,
    unitcost                            NUMERIC(14,2) NOT NULL DEFAULT 0,
    isdeleted                           BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                           TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_groceryreorderitems_templateid ON genericgroceryreordertemplateitems (genericgroceryreordertemplateid);


-- ===================== NUMBER GENERATORS =====================

CREATE OR REPLACE FUNCTION fngrocery_next_take_number(p_farmid TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $fn$
DECLARE v_today TEXT := TO_CHAR(CURRENT_DATE, 'YYYYMMDD'); v_seq INT;
BEGIN
    SELECT COALESCE(MAX(CASE WHEN takenumber LIKE 'CNT-' || v_today || '-%' THEN NULLIF(SPLIT_PART(takenumber, '-', 3), '')::int ELSE 0 END), 0) + 1 INTO v_seq
    FROM genericgrocerystocktakes WHERE farmid = p_farmid AND takenumber LIKE 'CNT-' || v_today || '-%';
    RETURN 'CNT-' || v_today || '-' || LPAD(v_seq::text, 3, '0');
END $fn$;

-- ===================== STORED PROCEDURES =====================

-- EXPIRY BATCHES
CREATE OR REPLACE FUNCTION spgrocery_expiry_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    -- Auto-update statuses
    UPDATE genericgroceryexpirybatches SET status = 'Expired', updatedat = NOW()
    WHERE farmid = p_farmid AND status IN ('Active','NearExpiry') AND expirydate < CURRENT_DATE AND isdeleted = FALSE;
    UPDATE genericgroceryexpirybatches SET status = 'NearExpiry', updatedat = NOW()
    WHERE farmid = p_farmid AND status = 'Active' AND expirydate BETWEEN CURRENT_DATE AND CURRENT_DATE + 14 AND isdeleted = FALSE;

    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.expirydate ASC)
        FROM (
            SELECT b.*, p.productname AS "productNameLinked", s.suppliername AS "supplierName"
            FROM genericgroceryexpirybatches b
            LEFT JOIN genericproducts p ON p.genericproductid = b.genericproductid AND p.farmid = b.farmid
            LEFT JOIN genericsuppliers s ON s.genericsupplierid = b.supplierid AND s.farmid = b.farmid
            WHERE b.farmid = p_farmid AND b.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_expiry_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericgroceryexpirybatches SET
            genericproductid = (p_data->>'genericproductid')::int,
            productname  = p_data->>'productname',
            batchnumber  = p_data->>'batchnumber',
            expirydate   = COALESCE((p_data->>'expirydate')::date, expirydate),
            quantity     = COALESCE((p_data->>'quantity')::int, quantity),
            costprice    = COALESCE((p_data->>'costprice')::numeric, costprice),
            status       = COALESCE(p_data->>'status', status),
            notes        = p_data->>'notes',
            updatedat    = NOW()
        WHERE genericgroceryexpirybatchid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericgroceryexpirybatches (farmid, genericproductid, productname, batchnumber, expirydate, quantity, costprice, receiveddate, supplierid, notes, createdby)
        VALUES (p_farmid, (p_data->>'genericproductid')::int, p_data->>'productname', p_data->>'batchnumber',
                (p_data->>'expirydate')::date, COALESCE((p_data->>'quantity')::int, 0),
                COALESCE((p_data->>'costprice')::numeric, 0), (p_data->>'receiveddate')::date,
                (p_data->>'supplierid')::int, p_data->>'notes', p_by)
        RETURNING genericgroceryexpirybatchid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_expiry_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericgroceryexpirybatches SET isdeleted = TRUE, updatedat = NOW() WHERE genericgroceryexpirybatchid = p_id AND farmid = p_farmid; END $fn$;

-- PROMOTIONS
CREATE OR REPLACE FUNCTION spgrocery_promo_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.isactive DESC, r.startdate DESC)
        FROM (
            SELECT pr.*, p.productname AS "productNameLinked",
                   (pr.isactive AND pr.startdate <= CURRENT_DATE AND (pr.enddate IS NULL OR pr.enddate >= CURRENT_DATE)) AS "isCurrentlyActive"
            FROM genericgrocerypromotions pr
            LEFT JOIN genericproducts p ON p.genericproductid = pr.genericproductid AND p.farmid = pr.farmid
            WHERE pr.farmid = p_farmid AND pr.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_promo_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericgrocerypromotions SET
            promotionname   = COALESCE(p_data->>'promotionname', promotionname),
            promotiontype   = COALESCE(p_data->>'promotiontype', promotiontype),
            discountpercent = COALESCE((p_data->>'discountpercent')::numeric, discountpercent),
            discountamount  = COALESCE((p_data->>'discountamount')::numeric, discountamount),
            buyquantity     = COALESCE((p_data->>'buyquantity')::int, buyquantity),
            getquantity     = COALESCE((p_data->>'getquantity')::int, getquantity),
            genericproductid = (p_data->>'genericproductid')::int,
            categoryname    = p_data->>'categoryname',
            startdate       = COALESCE((p_data->>'startdate')::date, startdate),
            enddate         = (p_data->>'enddate')::date,
            isactive        = COALESCE((p_data->>'isactive')::boolean, isactive),
            updatedat       = NOW()
        WHERE genericgrocerypromotionid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericgrocerypromotions (farmid, promotionname, promotiontype, discountpercent, discountamount, buyquantity, getquantity, genericproductid, categoryname, startdate, enddate, createdby)
        VALUES (p_farmid, p_data->>'promotionname', COALESCE(p_data->>'promotiontype', 'PercentOff'),
                COALESCE((p_data->>'discountpercent')::numeric, 0), COALESCE((p_data->>'discountamount')::numeric, 0),
                COALESCE((p_data->>'buyquantity')::int, 0), COALESCE((p_data->>'getquantity')::int, 0),
                (p_data->>'genericproductid')::int, p_data->>'categoryname',
                COALESCE((p_data->>'startdate')::date, CURRENT_DATE), (p_data->>'enddate')::date, p_by)
        RETURNING genericgrocerypromotionid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_promo_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericgrocerypromotions SET isdeleted = TRUE, updatedat = NOW() WHERE genericgrocerypromotionid = p_id AND farmid = p_farmid; END $fn$;

-- STOCK TAKES
CREATE OR REPLACE FUNCTION spgrocery_stocktake_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.takedate DESC)
        FROM (
            SELECT st.*,
                   COALESCE((SELECT jsonb_agg(row_to_jsonb(si) ORDER BY si.productname)
                       FROM genericgrocerystocktakeitems si
                       WHERE si.genericgrocerystocktakeid = st.genericgrocerystocktakeid AND si.isdeleted = FALSE
                   ), '[]'::jsonb) AS items
            FROM genericgrocerystocktakes st
            WHERE st.farmid = p_farmid AND st.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_stocktake_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_num TEXT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericgrocerystocktakes SET
            status    = COALESCE(p_data->>'status', status),
            countedby = p_data->>'countedby',
            notes     = p_data->>'notes',
            updatedat = NOW()
        WHERE genericgrocerystocktakeid = p_id AND farmid = p_farmid;
        -- Recalculate
        UPDATE genericgrocerystocktakes SET
            totalitems    = COALESCE((SELECT COUNT(*) FROM genericgrocerystocktakeitems WHERE genericgrocerystocktakeid = p_id AND isdeleted = FALSE), 0),
            totalvariance = COALESCE((SELECT SUM(ABS(variance)) FROM genericgrocerystocktakeitems WHERE genericgrocerystocktakeid = p_id AND isdeleted = FALSE), 0),
            variancevalue = COALESCE((SELECT SUM(ABS(variancevalue)) FROM genericgrocerystocktakeitems WHERE genericgrocerystocktakeid = p_id AND isdeleted = FALSE), 0)
        WHERE genericgrocerystocktakeid = p_id;
        RETURN p_id;
    ELSE
        v_num := fngrocery_next_take_number(p_farmid);
        INSERT INTO genericgrocerystocktakes (farmid, takenumber, takedate, countedby, notes, createdby)
        VALUES (p_farmid, v_num, COALESCE((p_data->>'takedate')::date, CURRENT_DATE), p_data->>'countedby', p_data->>'notes', p_by)
        RETURNING genericgrocerystocktakeid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_stocktake_item_add(p_farmid TEXT, p_takeid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_var INT;
BEGIN
    v_var := COALESCE((p_data->>'countedqty')::int, 0) - COALESCE((p_data->>'systemqty')::int, 0);
    INSERT INTO genericgrocerystocktakeitems (genericgrocerystocktakeid, farmid, genericproductid, productname, systemqty, countedqty, variance, unitcost, variancevalue)
    VALUES (p_takeid, p_farmid, (p_data->>'genericproductid')::int, p_data->>'productname',
            COALESCE((p_data->>'systemqty')::int, 0), COALESCE((p_data->>'countedqty')::int, 0),
            v_var, COALESCE((p_data->>'unitcost')::numeric, 0), v_var * COALESCE((p_data->>'unitcost')::numeric, 0))
    RETURNING genericgrocerystocktakeitemid INTO v_id;
    -- Recalculate header
    UPDATE genericgrocerystocktakes SET
        totalitems = COALESCE((SELECT COUNT(*) FROM genericgrocerystocktakeitems WHERE genericgrocerystocktakeid = p_takeid AND isdeleted = FALSE), 0),
        totalvariance = COALESCE((SELECT SUM(ABS(variance)) FROM genericgrocerystocktakeitems WHERE genericgrocerystocktakeid = p_takeid AND isdeleted = FALSE), 0),
        variancevalue = COALESCE((SELECT SUM(ABS(variancevalue)) FROM genericgrocerystocktakeitems WHERE genericgrocerystocktakeid = p_takeid AND isdeleted = FALSE), 0),
        updatedat = NOW()
    WHERE genericgrocerystocktakeid = p_takeid;
    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_stocktake_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericgrocerystocktakes SET isdeleted = TRUE, updatedat = NOW() WHERE genericgrocerystocktakeid = p_id AND farmid = p_farmid; END $fn$;

-- SHRINKAGE
CREATE OR REPLACE FUNCTION spgrocery_shrinkage_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.shrinkagedate DESC, r.createdat DESC) FROM genericgroceryshrinkage r WHERE r.farmid = p_farmid AND r.isdeleted = FALSE), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_shrinkage_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericgroceryshrinkage SET productname = COALESCE(p_data->>'productname', productname), quantity = COALESCE((p_data->>'quantity')::int, quantity), unitcost = COALESCE((p_data->>'unitcost')::numeric, unitcost), totalcost = COALESCE((p_data->>'totalcost')::numeric, totalcost), reason = COALESCE(p_data->>'reason', reason), notes = p_data->>'notes' WHERE genericgroceryshrinkageid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericgroceryshrinkage (farmid, shrinkagedate, genericproductid, productname, quantity, unitcost, totalcost, reason, notes, createdby)
        VALUES (p_farmid, COALESCE((p_data->>'shrinkagedate')::date, CURRENT_DATE), (p_data->>'genericproductid')::int, p_data->>'productname', COALESCE((p_data->>'quantity')::int, 1), COALESCE((p_data->>'unitcost')::numeric, 0), COALESCE((p_data->>'totalcost')::numeric, 0), COALESCE(p_data->>'reason', 'Expired'), p_data->>'notes', p_by)
        RETURNING genericgroceryshrinkageid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_shrinkage_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericgroceryshrinkage SET isdeleted = TRUE WHERE genericgroceryshrinkageid = p_id AND farmid = p_farmid; END $fn$;

-- REORDER TEMPLATES
CREATE OR REPLACE FUNCTION spgrocery_reorder_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.templatename)
        FROM (
            SELECT rt.*,
                   COALESCE((SELECT jsonb_agg(row_to_jsonb(ri) ORDER BY ri.productname) FROM genericgroceryreordertemplateitems ri WHERE ri.genericgroceryreordertemplateid = rt.genericgroceryreordertemplateid AND ri.isdeleted = FALSE), '[]'::jsonb) AS items
            FROM genericgroceryreordertemplates rt
            WHERE rt.farmid = p_farmid AND rt.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_reorder_save(p_farmid TEXT, p_id INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericgroceryreordertemplates SET templatename = COALESCE(p_data->>'templatename', templatename), suppliername = p_data->>'suppliername', frequency = COALESCE(p_data->>'frequency', frequency), isactive = COALESCE((p_data->>'isactive')::boolean, isactive), updatedat = NOW()
        WHERE genericgroceryreordertemplateid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericgroceryreordertemplates (farmid, templatename, supplierid, suppliername, frequency)
        VALUES (p_farmid, p_data->>'templatename', (p_data->>'supplierid')::int, p_data->>'suppliername', COALESCE(p_data->>'frequency', 'Weekly'))
        RETURNING genericgroceryreordertemplateid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_reorder_item_add(p_farmid TEXT, p_templateid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    INSERT INTO genericgroceryreordertemplateitems (genericgroceryreordertemplateid, farmid, genericproductid, productname, defaultqty, unitcost)
    VALUES (p_templateid, p_farmid, (p_data->>'genericproductid')::int, p_data->>'productname', COALESCE((p_data->>'defaultqty')::int, 1), COALESCE((p_data->>'unitcost')::numeric, 0))
    RETURNING genericgroceryreordertemplateitemid INTO v_id;
    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_reorder_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericgroceryreordertemplates SET isdeleted = TRUE, updatedat = NOW() WHERE genericgroceryreordertemplateid = p_id AND farmid = p_farmid; END $fn$;

-- DASHBOARD & REPORTS
CREATE OR REPLACE FUNCTION spgrocery_dashboard(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'totalProducts', (SELECT COUNT(*) FROM genericproducts WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE),
        'expiringIn7Days', (SELECT COUNT(*) FROM genericgroceryexpirybatches WHERE farmid = p_farmid AND isdeleted = FALSE AND status IN ('Active','NearExpiry') AND expirydate BETWEEN CURRENT_DATE AND CURRENT_DATE + 7),
        'expiringIn14Days', (SELECT COUNT(*) FROM genericgroceryexpirybatches WHERE farmid = p_farmid AND isdeleted = FALSE AND status IN ('Active','NearExpiry') AND expirydate BETWEEN CURRENT_DATE AND CURRENT_DATE + 14),
        'expiredBatches', (SELECT COUNT(*) FROM genericgroceryexpirybatches WHERE farmid = p_farmid AND isdeleted = FALSE AND status = 'Expired'),
        'activePromos', (SELECT COUNT(*) FROM genericgrocerypromotions WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE AND startdate <= CURRENT_DATE AND (enddate IS NULL OR enddate >= CURRENT_DATE)),
        'monthlyShrinkage', COALESCE((SELECT SUM(totalcost) FROM genericgroceryshrinkage WHERE farmid = p_farmid AND isdeleted = FALSE AND shrinkagedate >= CURRENT_DATE - 30), 0),
        'monthlyShrinkageCount', (SELECT COUNT(*) FROM genericgroceryshrinkage WHERE farmid = p_farmid AND isdeleted = FALSE AND shrinkagedate >= CURRENT_DATE - 30),
        'lastStockTake', (SELECT MAX(takedate) FROM genericgrocerystocktakes WHERE farmid = p_farmid AND isdeleted = FALSE AND status = 'Completed'),
        'reorderTemplates', (SELECT COUNT(*) FROM genericgroceryreordertemplates WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE)
    );
END $fn$;

CREATE OR REPLACE FUNCTION spgrocery_report(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'shrinkageByReason', COALESCE((SELECT jsonb_agg(row_to_jsonb(r)) FROM (SELECT reason, SUM(quantity) AS qty, SUM(totalcost) AS cost FROM genericgroceryshrinkage WHERE farmid = p_farmid AND isdeleted = FALSE AND shrinkagedate BETWEEN p_from AND p_to GROUP BY reason ORDER BY cost DESC) r), '[]'::jsonb),
        'expiryByMonth', COALESCE((SELECT jsonb_agg(row_to_jsonb(r)) FROM (SELECT TO_CHAR(expirydate, 'YYYY-MM') AS month, COUNT(*) AS batches, SUM(quantity) AS qty FROM genericgroceryexpirybatches WHERE farmid = p_farmid AND isdeleted = FALSE AND expirydate BETWEEN p_from AND p_to + 90 GROUP BY TO_CHAR(expirydate, 'YYYY-MM') ORDER BY month) r), '[]'::jsonb),
        'stockTakeSummary', COALESCE((SELECT jsonb_agg(row_to_jsonb(r)) FROM (SELECT takenumber, takedate, totalitems, totalvariance, variancevalue, status FROM genericgrocerystocktakes WHERE farmid = p_farmid AND isdeleted = FALSE AND takedate BETWEEN p_from AND p_to ORDER BY takedate DESC) r), '[]'::jsonb),
        'totalShrinkageCost', COALESCE((SELECT SUM(totalcost) FROM genericgroceryshrinkage WHERE farmid = p_farmid AND isdeleted = FALSE AND shrinkagedate BETWEEN p_from AND p_to), 0),
        'totalShrinkageQty', COALESCE((SELECT SUM(quantity) FROM genericgroceryshrinkage WHERE farmid = p_farmid AND isdeleted = FALSE AND shrinkagedate BETWEEN p_from AND p_to), 0)
    );
END $fn$;

-- EXTRA CATEGORIES
CREATE OR REPLACE FUNCTION spgrocery_seed_extra_categories(p_farmid TEXT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES ('Wholesale Grocery Sales'), ('Delivery Income'), ('Loyalty Rewards')) v(name)
    WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories sc WHERE sc.farmid = p_farmid AND sc.name = v.name AND sc.isdeleted = FALSE);
    INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES ('Shrinkage & Theft'), ('Spoilage Write-offs'), ('Cold Storage / Refrigeration'), ('Pest Control'), ('Bags & Packaging')) v(name)
    WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories ec WHERE ec.farmid = p_farmid AND ec.name = v.name AND ec.isdeleted = FALSE);
END $fn$;

DO $$ DECLARE r RECORD; BEGIN
    FOR r IN SELECT farmid FROM genericcompanyprofiles WHERE genericindustrytemplate = 'Grocery'
    LOOP PERFORM spgrocery_seed_extra_categories(r.farmid); END LOOP;
END $$;
