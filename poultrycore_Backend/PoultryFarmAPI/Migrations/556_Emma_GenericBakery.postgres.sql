-- ============================================================================
-- 556  Bakery industry features
--
-- Tables
--   genericbakeryrecipes             Recipe master (Bread, Cake, Pastry, etc.)
--   genericbakeryrecipeingredients   Ingredients per recipe (flour, sugar, etc.)
--   genericbakeryproduction          Daily production batches
--   genericbakerycustomorders        Custom cake/pastry orders
--   genericbakerywaste               Daily waste / write-off log
--
-- Every list function returns JSONB built in SQL.
-- ============================================================================

-- ===================== TABLES =====================

-- 1. Recipes
CREATE TABLE IF NOT EXISTS genericbakeryrecipes (
    genericbakeryrecipeid SERIAL PRIMARY KEY,
    farmid                VARCHAR(450) NOT NULL,
    recipename            VARCHAR(200) NOT NULL,
    category              VARCHAR(50)  NOT NULL DEFAULT 'Bread',
        -- Bread, Pastry, Cake, Pie, Cookie, Drink, Other
    yieldsquantity        INT          NOT NULL DEFAULT 1,
    yieldsunit            VARCHAR(50)  NOT NULL DEFAULT 'loaves',
    prepminutes           INT          NOT NULL DEFAULT 0,
    bakeminutes           INT          NOT NULL DEFAULT 0,
    totalcostperunbatch   NUMERIC(14,2) NOT NULL DEFAULT 0,
    costperunit           NUMERIC(14,2) NOT NULL DEFAULT 0,
    sellingprice          NUMERIC(14,2) NOT NULL DEFAULT 0,
    profitperunit         NUMERIC(14,2) NOT NULL DEFAULT 0,
    instructions          TEXT         NULL,
    isactive              BOOLEAN      NOT NULL DEFAULT TRUE,
    isdeleted             BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat             TIMESTAMPTZ  NULL,
    createdby             VARCHAR(450) NULL,
    CONSTRAINT uq_bakery_recipe_name UNIQUE (farmid, recipename)
);
CREATE INDEX IF NOT EXISTS ix_bakeryrecipes_farmid ON genericbakeryrecipes (farmid);

-- 2. Recipe ingredients
CREATE TABLE IF NOT EXISTS genericbakeryrecipeingredients (
    genericbakeryrecipeingredientid SERIAL PRIMARY KEY,
    genericbakeryrecipeid           INT          NOT NULL REFERENCES genericbakeryrecipes(genericbakeryrecipeid),
    farmid                          VARCHAR(450) NOT NULL,
    ingredientname                  VARCHAR(200) NOT NULL,
    genericproductid                INT          NULL,       -- link to inventory product
    quantity                        NUMERIC(14,3) NOT NULL DEFAULT 0,
    unit                            VARCHAR(50)  NOT NULL DEFAULT 'kg',
    unitcost                        NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcost                       NUMERIC(14,2) NOT NULL DEFAULT 0,
    isdeleted                       BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                       TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_bakeryingredients_recipeid ON genericbakeryrecipeingredients (genericbakeryrecipeid);

-- 3. Production batches
CREATE TABLE IF NOT EXISTS genericbakeryproduction (
    genericbakeryproductionid SERIAL PRIMARY KEY,
    farmid                    VARCHAR(450) NOT NULL,
    genericbakeryrecipeid     INT          NULL REFERENCES genericbakeryrecipes(genericbakeryrecipeid),
    batchnumber               VARCHAR(50)  NULL,
    recipename                VARCHAR(200) NOT NULL,
    productiondate            DATE         NOT NULL DEFAULT CURRENT_DATE,
    shiftname                 VARCHAR(50)  NULL,       -- Morning, Afternoon, Night
    plannedqty                INT          NOT NULL DEFAULT 0,
    actualqty                 INT          NOT NULL DEFAULT 0,
    wasteqty                  INT          NOT NULL DEFAULT 0,
    unitcost                  NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcost                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    status                    VARCHAR(20)  NOT NULL DEFAULT 'Planned',
        -- Planned, InProgress, Completed, Cancelled
    bakernames                VARCHAR(500) NULL,       -- who baked this batch
    notes                     TEXT         NULL,
    isdeleted                 BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                 TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                 TIMESTAMPTZ  NULL,
    createdby                 VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_bakeryproduction_farmid ON genericbakeryproduction (farmid);
CREATE INDEX IF NOT EXISTS ix_bakeryproduction_date ON genericbakeryproduction (farmid, productiondate);

-- 4. Custom orders
CREATE TABLE IF NOT EXISTS genericbakerycustomorders (
    genericbakerycustomorderid SERIAL PRIMARY KEY,
    farmid                     VARCHAR(450) NOT NULL,
    ordernumber                VARCHAR(50)  NULL,
    customerid                 INT          NULL,
    customername               VARCHAR(200) NOT NULL,
    customerphone              VARCHAR(50)  NULL,
    orderdate                  DATE         NOT NULL DEFAULT CURRENT_DATE,
    deliverydate               DATE         NULL,
    deliverytime               VARCHAR(50)  NULL,     -- e.g. "10:00 AM"
    productdescription         VARCHAR(500) NOT NULL, -- e.g. "3-tier wedding cake, red velvet"
    category                   VARCHAR(50)  NOT NULL DEFAULT 'Cake',
    quantity                   INT          NOT NULL DEFAULT 1,
    unitprice                  NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalprice                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    deposit                    NUMERIC(14,2) NOT NULL DEFAULT 0,
    balancedue                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    status                     VARCHAR(20)  NOT NULL DEFAULT 'Pending',
        -- Pending, Confirmed, InProduction, Ready, Delivered, Cancelled
    specialinstructions        TEXT         NULL,
    deliveryaddress            TEXT         NULL,
    notes                      TEXT         NULL,
    isdeleted                  BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                  TIMESTAMPTZ  NULL,
    createdby                  VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_bakerycustomorders_farmid ON genericbakerycustomorders (farmid);
CREATE INDEX IF NOT EXISTS ix_bakerycustomorders_status ON genericbakerycustomorders (farmid, status);
CREATE INDEX IF NOT EXISTS ix_bakerycustomorders_delivery ON genericbakerycustomorders (farmid, deliverydate);

-- 5. Waste log
CREATE TABLE IF NOT EXISTS genericbakerywaste (
    genericbakerywasteid SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    wastedate            DATE         NOT NULL DEFAULT CURRENT_DATE,
    genericproductid     INT          NULL,
    productname          VARCHAR(200) NOT NULL,
    quantity             INT          NOT NULL DEFAULT 1,
    unitcost             NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcost            NUMERIC(14,2) NOT NULL DEFAULT 0,
    reason               VARCHAR(50)  NOT NULL DEFAULT 'Stale',
        -- Stale, Damaged, Returned, Overproduced, Expired, Other
    notes                TEXT         NULL,
    isdeleted            BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    createdby            VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_bakerywaste_farmid ON genericbakerywaste (farmid);
CREATE INDEX IF NOT EXISTS ix_bakerywaste_date ON genericbakerywaste (farmid, wastedate);


-- ===================== NUMBER GENERATORS =====================

CREATE OR REPLACE FUNCTION fnbakery_next_batch_number(p_farmid TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $fn$
DECLARE v_today TEXT := TO_CHAR(CURRENT_DATE, 'YYYYMMDD'); v_seq INT;
BEGIN
    SELECT COALESCE(MAX(CASE WHEN batchnumber LIKE 'BAK-' || v_today || '-%' THEN NULLIF(SPLIT_PART(batchnumber, '-', 3), '')::int ELSE 0 END), 0) + 1 INTO v_seq
    FROM genericbakeryproduction WHERE farmid = p_farmid AND batchnumber LIKE 'BAK-' || v_today || '-%';
    RETURN 'BAK-' || v_today || '-' || LPAD(v_seq::text, 3, '0');
END $fn$;

CREATE OR REPLACE FUNCTION fnbakery_next_order_number(p_farmid TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $fn$
DECLARE v_today TEXT := TO_CHAR(CURRENT_DATE, 'YYYYMMDD'); v_seq INT;
BEGIN
    SELECT COALESCE(MAX(CASE WHEN ordernumber LIKE 'ORD-' || v_today || '-%' THEN NULLIF(SPLIT_PART(ordernumber, '-', 3), '')::int ELSE 0 END), 0) + 1 INTO v_seq
    FROM genericbakerycustomorders WHERE farmid = p_farmid AND ordernumber LIKE 'ORD-' || v_today || '-%';
    RETURN 'ORD-' || v_today || '-' || LPAD(v_seq::text, 3, '0');
END $fn$;


-- ===================== STORED PROCEDURES =====================

-- ============================================================
-- RECIPES
-- ============================================================

CREATE OR REPLACE FUNCTION spbakery_recipe_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.category, r.recipename)
        FROM (
            SELECT rc.*,
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(ri) ORDER BY ri.ingredientname)
                       FROM genericbakeryrecipeingredients ri
                       WHERE ri.genericbakeryrecipeid = rc.genericbakeryrecipeid AND ri.isdeleted = FALSE
                   ), '[]'::jsonb) AS ingredients
            FROM genericbakeryrecipes rc
            WHERE rc.farmid = p_farmid AND rc.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_recipe_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericbakeryrecipes SET
            recipename     = COALESCE(p_data->>'recipename', recipename),
            category       = COALESCE(p_data->>'category', category),
            yieldsquantity = COALESCE((p_data->>'yieldsquantity')::int, yieldsquantity),
            yieldsunit     = COALESCE(p_data->>'yieldsunit', yieldsunit),
            prepminutes    = COALESCE((p_data->>'prepminutes')::int, prepminutes),
            bakeminutes    = COALESCE((p_data->>'bakeminutes')::int, bakeminutes),
            sellingprice   = COALESCE((p_data->>'sellingprice')::numeric, sellingprice),
            instructions   = p_data->>'instructions',
            isactive       = COALESCE((p_data->>'isactive')::boolean, isactive),
            updatedat      = NOW()
        WHERE genericbakeryrecipeid = p_id AND farmid = p_farmid;
        -- Recalculate costs
        UPDATE genericbakeryrecipes SET
            totalcostperunbatch = COALESCE((SELECT SUM(totalcost) FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeid = p_id AND isdeleted = FALSE), 0),
            costperunit = CASE WHEN yieldsquantity > 0 THEN ROUND(COALESCE((SELECT SUM(totalcost) FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeid = p_id AND isdeleted = FALSE), 0) / yieldsquantity, 2) ELSE 0 END,
            profitperunit = sellingprice - CASE WHEN yieldsquantity > 0 THEN ROUND(COALESCE((SELECT SUM(totalcost) FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeid = p_id AND isdeleted = FALSE), 0) / yieldsquantity, 2) ELSE 0 END
        WHERE genericbakeryrecipeid = p_id;
        RETURN p_id;
    ELSE
        INSERT INTO genericbakeryrecipes (farmid, recipename, category, yieldsquantity, yieldsunit, prepminutes, bakeminutes, sellingprice, instructions, createdby)
        VALUES (p_farmid, p_data->>'recipename', COALESCE(p_data->>'category', 'Bread'),
                COALESCE((p_data->>'yieldsquantity')::int, 1), COALESCE(p_data->>'yieldsunit', 'loaves'),
                COALESCE((p_data->>'prepminutes')::int, 0), COALESCE((p_data->>'bakeminutes')::int, 0),
                COALESCE((p_data->>'sellingprice')::numeric, 0), p_data->>'instructions', p_by)
        RETURNING genericbakeryrecipeid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_recipe_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericbakeryrecipes SET isdeleted = TRUE, updatedat = NOW() WHERE genericbakeryrecipeid = p_id AND farmid = p_farmid; END $fn$;

-- Recipe ingredients
CREATE OR REPLACE FUNCTION spbakery_ingredient_save(p_farmid TEXT, p_recipeid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_total NUMERIC;
BEGIN
    INSERT INTO genericbakeryrecipeingredients (genericbakeryrecipeid, farmid, ingredientname, genericproductid, quantity, unit, unitcost, totalcost)
    VALUES (p_recipeid, p_farmid, p_data->>'ingredientname', (p_data->>'genericproductid')::int,
            COALESCE((p_data->>'quantity')::numeric, 0), COALESCE(p_data->>'unit', 'kg'),
            COALESCE((p_data->>'unitcost')::numeric, 0), COALESCE((p_data->>'totalcost')::numeric, 0))
    RETURNING genericbakeryrecipeingredientid INTO v_id;
    -- Recalculate recipe cost
    SELECT COALESCE(SUM(totalcost), 0) INTO v_total FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeid = p_recipeid AND isdeleted = FALSE;
    UPDATE genericbakeryrecipes SET
        totalcostperunbatch = v_total,
        costperunit = CASE WHEN yieldsquantity > 0 THEN ROUND(v_total / yieldsquantity, 2) ELSE 0 END,
        profitperunit = sellingprice - CASE WHEN yieldsquantity > 0 THEN ROUND(v_total / yieldsquantity, 2) ELSE 0 END,
        updatedat = NOW()
    WHERE genericbakeryrecipeid = p_recipeid;
    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_ingredient_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE v_recipeid INT;
BEGIN
    SELECT genericbakeryrecipeid INTO v_recipeid FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeingredientid = p_id AND farmid = p_farmid;
    UPDATE genericbakeryrecipeingredients SET isdeleted = TRUE WHERE genericbakeryrecipeingredientid = p_id AND farmid = p_farmid;
    IF v_recipeid IS NOT NULL THEN
        UPDATE genericbakeryrecipes SET
            totalcostperunbatch = COALESCE((SELECT SUM(totalcost) FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeid = v_recipeid AND isdeleted = FALSE), 0),
            costperunit = CASE WHEN yieldsquantity > 0 THEN ROUND(COALESCE((SELECT SUM(totalcost) FROM genericbakeryrecipeingredients WHERE genericbakeryrecipeid = v_recipeid AND isdeleted = FALSE), 0) / yieldsquantity, 2) ELSE 0 END,
            updatedat = NOW()
        WHERE genericbakeryrecipeid = v_recipeid;
        UPDATE genericbakeryrecipes SET profitperunit = sellingprice - costperunit WHERE genericbakeryrecipeid = v_recipeid;
    END IF;
END $fn$;

-- ============================================================
-- PRODUCTION BATCHES
-- ============================================================

CREATE OR REPLACE FUNCTION spbakery_production_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status WHEN 'InProgress' THEN 1 WHEN 'Planned' THEN 2 ELSE 3 END,
            r.productiondate DESC)
        FROM (
            SELECT pb.*, rc.category AS "recipeCategory"
            FROM genericbakeryproduction pb
            LEFT JOIN genericbakeryrecipes rc ON rc.genericbakeryrecipeid = pb.genericbakeryrecipeid AND rc.farmid = pb.farmid
            WHERE pb.farmid = p_farmid AND pb.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_production_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_num TEXT; v_recipe RECORD;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericbakeryproduction SET
            genericbakeryrecipeid = (p_data->>'genericbakeryrecipeid')::int,
            recipename     = COALESCE(p_data->>'recipename', recipename),
            productiondate = COALESCE((p_data->>'productiondate')::date, productiondate),
            shiftname      = p_data->>'shiftname',
            plannedqty     = COALESCE((p_data->>'plannedqty')::int, plannedqty),
            actualqty      = COALESCE((p_data->>'actualqty')::int, actualqty),
            wasteqty       = COALESCE((p_data->>'wasteqty')::int, wasteqty),
            status         = COALESCE(p_data->>'status', status),
            bakernames     = p_data->>'bakernames',
            notes          = p_data->>'notes',
            updatedat      = NOW()
        WHERE genericbakeryproductionid = p_id AND farmid = p_farmid;
        -- Recalculate cost from recipe
        SELECT costperunit INTO v_recipe FROM genericbakeryrecipes
        WHERE genericbakeryrecipeid = (SELECT genericbakeryrecipeid FROM genericbakeryproduction WHERE genericbakeryproductionid = p_id)
          AND farmid = p_farmid;
        IF v_recipe IS NOT NULL THEN
            UPDATE genericbakeryproduction SET
                unitcost = v_recipe.costperunit,
                totalcost = v_recipe.costperunit * COALESCE((p_data->>'actualqty')::int, actualqty)
            WHERE genericbakeryproductionid = p_id;
        END IF;
        RETURN p_id;
    ELSE
        v_num := fnbakery_next_batch_number(p_farmid);
        -- Get recipe cost
        SELECT costperunit INTO v_recipe FROM genericbakeryrecipes
        WHERE genericbakeryrecipeid = (p_data->>'genericbakeryrecipeid')::int AND farmid = p_farmid;

        INSERT INTO genericbakeryproduction
            (farmid, genericbakeryrecipeid, batchnumber, recipename, productiondate, shiftname,
             plannedqty, actualqty, wasteqty, unitcost, totalcost, status, bakernames, notes, createdby)
        VALUES (p_farmid, (p_data->>'genericbakeryrecipeid')::int, v_num,
                COALESCE(p_data->>'recipename', ''), COALESCE((p_data->>'productiondate')::date, CURRENT_DATE),
                p_data->>'shiftname', COALESCE((p_data->>'plannedqty')::int, 0), 0, 0,
                COALESCE(v_recipe.costperunit, 0), 0,
                COALESCE(p_data->>'status', 'Planned'), p_data->>'bakernames', p_data->>'notes', p_by)
        RETURNING genericbakeryproductionid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_production_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericbakeryproduction SET isdeleted = TRUE, updatedat = NOW() WHERE genericbakeryproductionid = p_id AND farmid = p_farmid; END $fn$;

-- ============================================================
-- CUSTOM ORDERS
-- ============================================================

CREATE OR REPLACE FUNCTION spbakery_order_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status WHEN 'Pending' THEN 1 WHEN 'Confirmed' THEN 2 WHEN 'InProduction' THEN 3 WHEN 'Ready' THEN 4 ELSE 5 END,
            r.deliverydate ASC NULLS LAST)
        FROM (
            SELECT co.*, c.customername AS "customerNameLinked"
            FROM genericbakerycustomorders co
            LEFT JOIN genericcustomers c ON c.genericcustomerid = co.customerid AND c.farmid = co.farmid
            WHERE co.farmid = p_farmid AND co.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_order_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_num TEXT; v_total NUMERIC; v_dep NUMERIC;
BEGIN
    v_total := COALESCE((p_data->>'quantity')::int, 1) * COALESCE((p_data->>'unitprice')::numeric, 0);
    v_dep := COALESCE((p_data->>'deposit')::numeric, 0);

    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericbakerycustomorders SET
            customerid          = (p_data->>'customerid')::int,
            customername        = COALESCE(p_data->>'customername', customername),
            customerphone       = p_data->>'customerphone',
            deliverydate        = (p_data->>'deliverydate')::date,
            deliverytime        = p_data->>'deliverytime',
            productdescription  = COALESCE(p_data->>'productdescription', productdescription),
            category            = COALESCE(p_data->>'category', category),
            quantity            = COALESCE((p_data->>'quantity')::int, quantity),
            unitprice           = COALESCE((p_data->>'unitprice')::numeric, unitprice),
            totalprice          = v_total,
            deposit             = v_dep,
            balancedue          = v_total - v_dep,
            status              = COALESCE(p_data->>'status', status),
            specialinstructions = p_data->>'specialinstructions',
            deliveryaddress     = p_data->>'deliveryaddress',
            notes               = p_data->>'notes',
            updatedat           = NOW()
        WHERE genericbakerycustomorderid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        v_num := fnbakery_next_order_number(p_farmid);
        INSERT INTO genericbakerycustomorders
            (farmid, ordernumber, customerid, customername, customerphone, orderdate, deliverydate, deliverytime,
             productdescription, category, quantity, unitprice, totalprice, deposit, balancedue,
             status, specialinstructions, deliveryaddress, notes, createdby)
        VALUES (p_farmid, v_num, (p_data->>'customerid')::int, p_data->>'customername', p_data->>'customerphone',
                COALESCE((p_data->>'orderdate')::date, CURRENT_DATE), (p_data->>'deliverydate')::date, p_data->>'deliverytime',
                p_data->>'productdescription', COALESCE(p_data->>'category', 'Cake'),
                COALESCE((p_data->>'quantity')::int, 1), COALESCE((p_data->>'unitprice')::numeric, 0),
                v_total, v_dep, v_total - v_dep,
                'Pending', p_data->>'specialinstructions', p_data->>'deliveryaddress', p_data->>'notes', p_by)
        RETURNING genericbakerycustomorderid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_order_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericbakerycustomorders SET isdeleted = TRUE, updatedat = NOW() WHERE genericbakerycustomorderid = p_id AND farmid = p_farmid; END $fn$;

-- ============================================================
-- WASTE LOG
-- ============================================================

CREATE OR REPLACE FUNCTION spbakery_waste_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.wastedate DESC, r.createdat DESC)
        FROM genericbakerywaste r
        WHERE r.farmid = p_farmid AND r.isdeleted = FALSE
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_waste_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericbakerywaste SET
            wastedate    = COALESCE((p_data->>'wastedate')::date, wastedate),
            productname  = COALESCE(p_data->>'productname', productname),
            quantity     = COALESCE((p_data->>'quantity')::int, quantity),
            unitcost     = COALESCE((p_data->>'unitcost')::numeric, unitcost),
            totalcost    = COALESCE((p_data->>'totalcost')::numeric, totalcost),
            reason       = COALESCE(p_data->>'reason', reason),
            notes        = p_data->>'notes'
        WHERE genericbakerywasteid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericbakerywaste (farmid, wastedate, genericproductid, productname, quantity, unitcost, totalcost, reason, notes, createdby)
        VALUES (p_farmid, COALESCE((p_data->>'wastedate')::date, CURRENT_DATE), (p_data->>'genericproductid')::int,
                p_data->>'productname', COALESCE((p_data->>'quantity')::int, 1),
                COALESCE((p_data->>'unitcost')::numeric, 0), COALESCE((p_data->>'totalcost')::numeric, 0),
                COALESCE(p_data->>'reason', 'Stale'), p_data->>'notes', p_by)
        RETURNING genericbakerywasteid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_waste_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN UPDATE genericbakerywaste SET isdeleted = TRUE WHERE genericbakerywasteid = p_id AND farmid = p_farmid; END $fn$;

-- ============================================================
-- DASHBOARD & REPORTS
-- ============================================================

CREATE OR REPLACE FUNCTION spbakery_dashboard(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'totalRecipes', (SELECT COUNT(*) FROM genericbakeryrecipes WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE),
        'todayBatches', (SELECT COUNT(*) FROM genericbakeryproduction WHERE farmid = p_farmid AND productiondate = CURRENT_DATE AND isdeleted = FALSE),
        'todayProduced', COALESCE((SELECT SUM(actualqty) FROM genericbakeryproduction WHERE farmid = p_farmid AND productiondate = CURRENT_DATE AND isdeleted = FALSE), 0),
        'todayWaste', COALESCE((SELECT SUM(quantity) FROM genericbakerywaste WHERE farmid = p_farmid AND wastedate = CURRENT_DATE AND isdeleted = FALSE), 0),
        'todayWasteCost', COALESCE((SELECT SUM(totalcost) FROM genericbakerywaste WHERE farmid = p_farmid AND wastedate = CURRENT_DATE AND isdeleted = FALSE), 0),
        'pendingOrders', (SELECT COUNT(*) FROM genericbakerycustomorders WHERE farmid = p_farmid AND status IN ('Pending','Confirmed','InProduction') AND isdeleted = FALSE),
        'todayDeliveries', (SELECT COUNT(*) FROM genericbakerycustomorders WHERE farmid = p_farmid AND deliverydate = CURRENT_DATE AND status NOT IN ('Delivered','Cancelled') AND isdeleted = FALSE),
        'orderRevenue', COALESCE((SELECT SUM(totalprice) FROM genericbakerycustomorders WHERE farmid = p_farmid AND status NOT IN ('Cancelled') AND isdeleted = FALSE), 0),
        'orderBalance', COALESCE((SELECT SUM(balancedue) FROM genericbakerycustomorders WHERE farmid = p_farmid AND status NOT IN ('Delivered','Cancelled') AND isdeleted = FALSE AND balancedue > 0), 0),
        'avgCostPerUnit', COALESCE((SELECT ROUND(AVG(costperunit), 2) FROM genericbakeryrecipes WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE AND costperunit > 0), 0),
        'avgProfitMargin', COALESCE((SELECT ROUND(AVG(CASE WHEN sellingprice > 0 THEN (profitperunit / sellingprice) * 100 ELSE 0 END), 1) FROM genericbakeryrecipes WHERE farmid = p_farmid AND isdeleted = FALSE AND isactive = TRUE AND sellingprice > 0), 0)
    );
END $fn$;

CREATE OR REPLACE FUNCTION spbakery_report(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'productionByRecipe', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r))
            FROM (SELECT recipename, SUM(actualqty) AS produced, SUM(wasteqty) AS wasted, SUM(totalcost) AS cost
                  FROM genericbakeryproduction WHERE farmid = p_farmid AND isdeleted = FALSE AND productiondate BETWEEN p_from AND p_to
                  GROUP BY recipename ORDER BY produced DESC) r
        ), '[]'::jsonb),
        'wasteByReason', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r))
            FROM (SELECT reason, SUM(quantity) AS qty, SUM(totalcost) AS cost
                  FROM genericbakerywaste WHERE farmid = p_farmid AND isdeleted = FALSE AND wastedate BETWEEN p_from AND p_to
                  GROUP BY reason ORDER BY cost DESC) r
        ), '[]'::jsonb),
        'ordersByStatus', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r))
            FROM (SELECT status, COUNT(*) AS count, COALESCE(SUM(totalprice),0) AS revenue
                  FROM genericbakerycustomorders WHERE farmid = p_farmid AND isdeleted = FALSE AND orderdate BETWEEN p_from AND p_to
                  GROUP BY status ORDER BY count DESC) r
        ), '[]'::jsonb),
        'totalProduced', COALESCE((SELECT SUM(actualqty) FROM genericbakeryproduction WHERE farmid = p_farmid AND isdeleted = FALSE AND productiondate BETWEEN p_from AND p_to), 0),
        'totalProductionCost', COALESCE((SELECT SUM(totalcost) FROM genericbakeryproduction WHERE farmid = p_farmid AND isdeleted = FALSE AND productiondate BETWEEN p_from AND p_to), 0),
        'totalWaste', COALESCE((SELECT SUM(quantity) FROM genericbakerywaste WHERE farmid = p_farmid AND isdeleted = FALSE AND wastedate BETWEEN p_from AND p_to), 0),
        'totalWasteCost', COALESCE((SELECT SUM(totalcost) FROM genericbakerywaste WHERE farmid = p_farmid AND isdeleted = FALSE AND wastedate BETWEEN p_from AND p_to), 0),
        'totalOrders', (SELECT COUNT(*) FROM genericbakerycustomorders WHERE farmid = p_farmid AND isdeleted = FALSE AND orderdate BETWEEN p_from AND p_to),
        'totalOrderRevenue', COALESCE((SELECT SUM(totalprice) FROM genericbakerycustomorders WHERE farmid = p_farmid AND isdeleted = FALSE AND status != 'Cancelled' AND orderdate BETWEEN p_from AND p_to), 0)
    );
END $fn$;

-- ===================== EXTRA SEEDED CATEGORIES =====================

CREATE OR REPLACE FUNCTION spbakery_seed_extra_categories(p_farmid TEXT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES ('Custom Order Revenue'), ('Delivery Fees'), ('Catering Income')) v(name)
    WHERE NOT EXISTS (SELECT 1 FROM genericservicecategories sc WHERE sc.farmid = p_farmid AND sc.name = v.name AND sc.isdeleted = FALSE);

    INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES ('Flour & Grains'), ('Sugar & Sweeteners'), ('Dairy & Eggs'), ('Yeast & Leavening'), ('Delivery Fuel')) v(name)
    WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories ec WHERE ec.farmid = p_farmid AND ec.name = v.name AND ec.isdeleted = FALSE);
END $fn$;

DO $$ DECLARE r RECORD; BEGIN
    FOR r IN SELECT farmid FROM genericcompanyprofiles WHERE genericindustrytemplate = 'Bakery'
    LOOP PERFORM spbakery_seed_extra_categories(r.farmid); END LOOP;
END $$;
