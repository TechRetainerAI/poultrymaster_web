-- ============================================================================
-- 553  Electronics / phone shop industry features
--
-- Tables
--   genericelectronicsdevices        IMEI / serial-tracked devices
--   genericelectronicsrepairs        Repair job management
--   genericelectronicsrepairparts    Parts used per repair
--   genericelectronicswarranties     Warranty tracker per device
--   genericelectronicstradeins       Trade-in / used device intake
--   genericelectronicsinstallments   Installment / layaway payment plans
--   genericelectronicsinstallmentpayments  Payments against a plan
--
-- Every list function returns JSONB built in SQL so the C# service is thin.
-- ============================================================================

-- ===================== TABLES =====================

-- 1. Devices (IMEI / serial tracking)
CREATE TABLE IF NOT EXISTS genericelectronicsdevices (
    genericelectronicsdeviceid  SERIAL PRIMARY KEY,
    farmid                      VARCHAR(450) NOT NULL,
    genericproductid            INT          NULL,          -- link to genericproducts
    imei                        VARCHAR(20)  NULL,          -- primary IMEI
    imei2                       VARCHAR(20)  NULL,          -- dual-SIM second IMEI
    serialnumber                VARCHAR(100) NULL,
    devicename                  VARCHAR(200) NOT NULL,
    brand                       VARCHAR(100) NULL,
    model                       VARCHAR(100) NULL,
    color                       VARCHAR(50)  NULL,
    storage                     VARCHAR(50)  NULL,          -- e.g. "128GB"
    ram                         VARCHAR(50)  NULL,           -- e.g. "8GB"
    condition                   VARCHAR(20)  NOT NULL DEFAULT 'New',  -- New, Used, Refurbished, Faulty
    status                      VARCHAR(20)  NOT NULL DEFAULT 'InStock', -- InStock, Sold, Reserved, Returned, TradeIn
    costprice                   NUMERIC(14,2) NOT NULL DEFAULT 0,
    sellingprice                NUMERIC(14,2) NOT NULL DEFAULT 0,
    supplierid                  INT          NULL,          -- link to genericsuppliers
    customerid                  INT          NULL,          -- link to genericcustomers (if sold)
    saleid                      INT          NULL,          -- link to genericsales
    purchasedate                DATE         NULL,
    solddate                    DATE         NULL,
    notes                       TEXT         NULL,
    isdeleted                   BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                   TIMESTAMPTZ  NULL,
    createdby                   VARCHAR(450) NULL,
    CONSTRAINT uq_electronics_device_imei UNIQUE (farmid, imei) -- IMEI is unique per farm
);
CREATE INDEX IF NOT EXISTS ix_electronicsdevices_farmid ON genericelectronicsdevices (farmid);
CREATE INDEX IF NOT EXISTS ix_electronicsdevices_imei ON genericelectronicsdevices (imei) WHERE imei IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_electronicsdevices_serial ON genericelectronicsdevices (serialnumber) WHERE serialnumber IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_electronicsdevices_status ON genericelectronicsdevices (farmid, status);

-- 2. Repairs
CREATE TABLE IF NOT EXISTS genericelectronicsrepairs (
    genericelectronicsrepairid  SERIAL PRIMARY KEY,
    farmid                      VARCHAR(450) NOT NULL,
    customerid                  INT          NULL,          -- link to genericcustomers
    deviceid                    INT          NULL,          -- link to genericelectronicsdevices (if tracked)
    devicename                  VARCHAR(200) NOT NULL,      -- always store name (even if not in device registry)
    brand                       VARCHAR(100) NULL,
    model                       VARCHAR(100) NULL,
    imei                        VARCHAR(20)  NULL,
    faultdescription            TEXT         NOT NULL,
    diagnosis                   TEXT         NULL,
    status                      VARCHAR(20)  NOT NULL DEFAULT 'Received',
        -- Received, Diagnosing, AwaitingParts, Repairing, Ready, Collected, Cancelled
    priority                    VARCHAR(10)  NOT NULL DEFAULT 'Normal', -- Low, Normal, High, Urgent
    receiveddate                DATE         NOT NULL DEFAULT CURRENT_DATE,
    estimateddate               DATE         NULL,
    completeddate               DATE         NULL,
    collecteddate               DATE         NULL,
    labourcost                  NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalpartscost              NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcharge                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    amountpaid                  NUMERIC(14,2) NOT NULL DEFAULT 0,
    technicianname              VARCHAR(200) NULL,
    customername                VARCHAR(200) NULL,          -- quick name if no customer record
    customerphone               VARCHAR(50)  NULL,
    notes                       TEXT         NULL,
    isdeleted                   BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                   TIMESTAMPTZ  NULL,
    createdby                   VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_electronicsrepairs_farmid ON genericelectronicsrepairs (farmid);
CREATE INDEX IF NOT EXISTS ix_electronicsrepairs_status ON genericelectronicsrepairs (farmid, status);

-- 3. Repair parts used
CREATE TABLE IF NOT EXISTS genericelectronicsrepairparts (
    genericelectronicsrepairpartid SERIAL PRIMARY KEY,
    genericelectronicsrepairid     INT          NOT NULL REFERENCES genericelectronicsrepairs(genericelectronicsrepairid),
    farmid                         VARCHAR(450) NOT NULL,
    partname                       VARCHAR(200) NOT NULL,
    genericproductid               INT          NULL,       -- link to inventory product if tracked
    quantity                       INT          NOT NULL DEFAULT 1,
    unitcost                       NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalcost                      NUMERIC(14,2) NOT NULL DEFAULT 0,
    isdeleted                      BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_electronicsrepairparts_repairid ON genericelectronicsrepairparts (genericelectronicsrepairid);

-- 4. Warranties
CREATE TABLE IF NOT EXISTS genericelectronicswarranties (
    genericelectronicswarrantyid SERIAL PRIMARY KEY,
    farmid                       VARCHAR(450) NOT NULL,
    deviceid                     INT          NULL REFERENCES genericelectronicsdevices(genericelectronicsdeviceid),
    customerid                   INT          NULL,
    warrantytype                 VARCHAR(20)  NOT NULL DEFAULT 'Shop',  -- Shop, Supplier, Manufacturer
    startdate                    DATE         NOT NULL,
    enddate                      DATE         NOT NULL,
    status                       VARCHAR(20)  NOT NULL DEFAULT 'Active', -- Active, Expired, Claimed, Voided
    coveragenotes                TEXT         NULL,
    devicename                   VARCHAR(200) NULL,
    imei                         VARCHAR(20)  NULL,
    claimcount                   INT          NOT NULL DEFAULT 0,
    maxclaims                    INT          NOT NULL DEFAULT 1,
    isdeleted                    BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                    TIMESTAMPTZ  NULL,
    createdby                    VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_electronicswarranties_farmid ON genericelectronicswarranties (farmid);
CREATE INDEX IF NOT EXISTS ix_electronicswarranties_device ON genericelectronicswarranties (deviceid);
CREATE INDEX IF NOT EXISTS ix_electronicswarranties_enddate ON genericelectronicswarranties (farmid, enddate);

-- 5. Trade-ins
CREATE TABLE IF NOT EXISTS genericelectronicstradeins (
    genericelectronicstradeinid SERIAL PRIMARY KEY,
    farmid                      VARCHAR(450) NOT NULL,
    customerid                  INT          NULL,
    devicename                  VARCHAR(200) NOT NULL,
    brand                       VARCHAR(100) NULL,
    model                       VARCHAR(100) NULL,
    imei                        VARCHAR(20)  NULL,
    serialnumber                VARCHAR(100) NULL,
    storage                     VARCHAR(50)  NULL,
    conditiongrade              VARCHAR(20)  NOT NULL DEFAULT 'C', -- A, B, C, D, ForParts
    conditionnotes              TEXT         NULL,
    offeredprice                NUMERIC(14,2) NOT NULL DEFAULT 0,
    resaleprice                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    status                      VARCHAR(20)  NOT NULL DEFAULT 'Received',
        -- Received, Testing, Refurbishing, ForSale, Sold, Rejected
    receiveddate                DATE         NOT NULL DEFAULT CURRENT_DATE,
    solddate                    DATE         NULL,
    createddeviceid             INT          NULL,  -- link to device created from this trade-in
    customername                VARCHAR(200) NULL,
    customerphone               VARCHAR(50)  NULL,
    notes                       TEXT         NULL,
    isdeleted                   BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                   TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                   TIMESTAMPTZ  NULL,
    createdby                   VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_electronicstradeins_farmid ON genericelectronicstradeins (farmid);

-- 6. Installment plans
CREATE TABLE IF NOT EXISTS genericelectronicsinstallments (
    genericelectronicsinstallmentid SERIAL PRIMARY KEY,
    farmid                          VARCHAR(450) NOT NULL,
    customerid                      INT          NULL,
    deviceid                        INT          NULL REFERENCES genericelectronicsdevices(genericelectronicsdeviceid),
    saleid                          INT          NULL,
    customername                    VARCHAR(200) NULL,
    customerphone                   VARCHAR(50)  NULL,
    devicename                      VARCHAR(200) NOT NULL,
    totalprice                      NUMERIC(14,2) NOT NULL,
    downpayment                     NUMERIC(14,2) NOT NULL DEFAULT 0,
    balancedue                      NUMERIC(14,2) NOT NULL DEFAULT 0,
    totalpaid                       NUMERIC(14,2) NOT NULL DEFAULT 0,
    numberofinstallments            INT          NOT NULL DEFAULT 1,
    installmentamount               NUMERIC(14,2) NOT NULL DEFAULT 0,
    frequency                       VARCHAR(20)  NOT NULL DEFAULT 'Monthly', -- Weekly, BiWeekly, Monthly
    startdate                       DATE         NOT NULL DEFAULT CURRENT_DATE,
    nextduedate                     DATE         NULL,
    status                          VARCHAR(20)  NOT NULL DEFAULT 'Active',
        -- Active, Completed, Defaulted, Cancelled
    notes                           TEXT         NULL,
    isdeleted                       BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updatedat                       TIMESTAMPTZ  NULL,
    createdby                       VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_electronicsinstallments_farmid ON genericelectronicsinstallments (farmid);
CREATE INDEX IF NOT EXISTS ix_electronicsinstallments_status ON genericelectronicsinstallments (farmid, status);

-- 7. Installment payments
CREATE TABLE IF NOT EXISTS genericelectronicsinstallmentpayments (
    genericelectronicsinstallmentpaymentid SERIAL PRIMARY KEY,
    genericelectronicsinstallmentid        INT          NOT NULL REFERENCES genericelectronicsinstallments(genericelectronicsinstallmentid),
    farmid                                 VARCHAR(450) NOT NULL,
    amount                                 NUMERIC(14,2) NOT NULL,
    paymentdate                            DATE         NOT NULL DEFAULT CURRENT_DATE,
    paymentmethod                          VARCHAR(50)  NULL,     -- Cash, MobileMoney, BankTransfer, Card
    reference                              VARCHAR(200) NULL,
    notes                                  TEXT         NULL,
    isdeleted                              BOOLEAN      NOT NULL DEFAULT FALSE,
    createdat                              TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    createdby                              VARCHAR(450) NULL
);
CREATE INDEX IF NOT EXISTS ix_electronicsinstpayments_planid ON genericelectronicsinstallmentpayments (genericelectronicsinstallmentid);


-- ===================== STORED PROCEDURES =====================

-- ============================================================
-- DEVICES
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_device_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.createdat DESC)
        FROM (
            SELECT d.*,
                   c.customername AS "customerName",
                   s.suppliername AS "supplierName"
            FROM genericelectronicsdevices d
            LEFT JOIN genericcustomers c ON c.genericcustomerid = d.customerid AND c.farmid = d.farmid
            LEFT JOIN genericsuppliers s ON s.genericsupplierid = d.supplierid AND s.farmid = d.farmid
            WHERE d.farmid = p_farmid AND d.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_device_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN (
        SELECT row_to_jsonb(r)
        FROM (
            SELECT d.*,
                   c.customername AS "customerName",
                   s.suppliername AS "supplierName"
            FROM genericelectronicsdevices d
            LEFT JOIN genericcustomers c ON c.genericcustomerid = d.customerid AND c.farmid = d.farmid
            LEFT JOIN genericsuppliers s ON s.genericsupplierid = d.supplierid AND s.farmid = d.farmid
            WHERE d.farmid = p_farmid AND d.genericelectronicsdeviceid = p_id AND d.isdeleted = FALSE
        ) r
    );
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_device_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicsdevices SET
            genericproductid = (p_data->>'genericproductid')::int,
            imei             = p_data->>'imei',
            imei2            = p_data->>'imei2',
            serialnumber     = p_data->>'serialnumber',
            devicename       = p_data->>'devicename',
            brand            = p_data->>'brand',
            model            = p_data->>'model',
            color            = p_data->>'color',
            storage          = p_data->>'storage',
            ram              = p_data->>'ram',
            condition        = COALESCE(p_data->>'condition', 'New'),
            status           = COALESCE(p_data->>'status', 'InStock'),
            costprice        = COALESCE((p_data->>'costprice')::numeric, 0),
            sellingprice     = COALESCE((p_data->>'sellingprice')::numeric, 0),
            supplierid       = (p_data->>'supplierid')::int,
            customerid       = (p_data->>'customerid')::int,
            saleid           = (p_data->>'saleid')::int,
            purchasedate     = (p_data->>'purchasedate')::date,
            solddate         = (p_data->>'solddate')::date,
            notes            = p_data->>'notes',
            updatedat        = NOW()
        WHERE genericelectronicsdeviceid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericelectronicsdevices
            (farmid, genericproductid, imei, imei2, serialnumber, devicename, brand, model,
             color, storage, ram, condition, status, costprice, sellingprice,
             supplierid, customerid, saleid, purchasedate, solddate, notes, createdby)
        VALUES
            (p_farmid,
             (p_data->>'genericproductid')::int,
             p_data->>'imei', p_data->>'imei2', p_data->>'serialnumber',
             p_data->>'devicename', p_data->>'brand', p_data->>'model',
             p_data->>'color', p_data->>'storage', p_data->>'ram',
             COALESCE(p_data->>'condition', 'New'),
             COALESCE(p_data->>'status', 'InStock'),
             COALESCE((p_data->>'costprice')::numeric, 0),
             COALESCE((p_data->>'sellingprice')::numeric, 0),
             (p_data->>'supplierid')::int,
             (p_data->>'customerid')::int,
             (p_data->>'saleid')::int,
             (p_data->>'purchasedate')::date,
             (p_data->>'solddate')::date,
             p_data->>'notes', p_by)
        RETURNING genericelectronicsdeviceid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_device_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericelectronicsdevices SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericelectronicsdeviceid = p_id AND farmid = p_farmid;
END $fn$;

-- Search by IMEI
CREATE OR REPLACE FUNCTION spelectronics_device_search(p_farmid TEXT, p_query TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
DECLARE v_q TEXT := '%' || LOWER(COALESCE(p_query, '')) || '%';
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.createdat DESC)
        FROM (
            SELECT d.*,
                   c.customername AS "customerName",
                   s.suppliername AS "supplierName"
            FROM genericelectronicsdevices d
            LEFT JOIN genericcustomers c ON c.genericcustomerid = d.customerid AND c.farmid = d.farmid
            LEFT JOIN genericsuppliers s ON s.genericsupplierid = d.supplierid AND s.farmid = d.farmid
            WHERE d.farmid = p_farmid AND d.isdeleted = FALSE
              AND (LOWER(d.devicename) LIKE v_q
                OR LOWER(COALESCE(d.imei,'')) LIKE v_q
                OR LOWER(COALESCE(d.imei2,'')) LIKE v_q
                OR LOWER(COALESCE(d.serialnumber,'')) LIKE v_q
                OR LOWER(COALESCE(d.brand,'')) LIKE v_q
                OR LOWER(COALESCE(d.model,'')) LIKE v_q)
        ) r
    ), '[]'::jsonb);
END $fn$;

-- ============================================================
-- REPAIRS
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_repair_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status
                WHEN 'Received' THEN 1 WHEN 'Diagnosing' THEN 2
                WHEN 'AwaitingParts' THEN 3 WHEN 'Repairing' THEN 4
                WHEN 'Ready' THEN 5 ELSE 6 END,
            r.receiveddate DESC)
        FROM (
            SELECT rp.*,
                   c.customername AS "customerName",
                   c.phone AS "customerPhoneLinked",
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(pt) ORDER BY pt.createdat)
                       FROM genericelectronicsrepairparts pt
                       WHERE pt.genericelectronicsrepairid = rp.genericelectronicsrepairid
                         AND pt.isdeleted = FALSE
                   ), '[]'::jsonb) AS parts
            FROM genericelectronicsrepairs rp
            LEFT JOIN genericcustomers c ON c.genericcustomerid = rp.customerid AND c.farmid = rp.farmid
            WHERE rp.farmid = p_farmid AND rp.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_repair_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN (
        SELECT row_to_jsonb(r)
        FROM (
            SELECT rp.*,
                   c.customername AS "customerName",
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(pt) ORDER BY pt.createdat)
                       FROM genericelectronicsrepairparts pt
                       WHERE pt.genericelectronicsrepairid = rp.genericelectronicsrepairid
                         AND pt.isdeleted = FALSE
                   ), '[]'::jsonb) AS parts
            FROM genericelectronicsrepairs rp
            LEFT JOIN genericcustomers c ON c.genericcustomerid = rp.customerid AND c.farmid = rp.farmid
            WHERE rp.farmid = p_farmid AND rp.genericelectronicsrepairid = p_id AND rp.isdeleted = FALSE
        ) r
    );
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_repair_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicsrepairs SET
            customerid       = (p_data->>'customerid')::int,
            deviceid         = (p_data->>'deviceid')::int,
            devicename       = COALESCE(p_data->>'devicename', devicename),
            brand            = p_data->>'brand',
            model            = p_data->>'model',
            imei             = p_data->>'imei',
            faultdescription = COALESCE(p_data->>'faultdescription', faultdescription),
            diagnosis        = p_data->>'diagnosis',
            status           = COALESCE(p_data->>'status', status),
            priority         = COALESCE(p_data->>'priority', priority),
            estimateddate    = (p_data->>'estimateddate')::date,
            completeddate    = (p_data->>'completeddate')::date,
            collecteddate    = (p_data->>'collecteddate')::date,
            labourcost       = COALESCE((p_data->>'labourcost')::numeric, labourcost),
            totalcharge      = COALESCE((p_data->>'totalcharge')::numeric, totalcharge),
            amountpaid       = COALESCE((p_data->>'amountpaid')::numeric, amountpaid),
            technicianname   = p_data->>'technicianname',
            customername     = p_data->>'customername',
            customerphone    = p_data->>'customerphone',
            notes            = p_data->>'notes',
            updatedat        = NOW()
        WHERE genericelectronicsrepairid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericelectronicsrepairs
            (farmid, customerid, deviceid, devicename, brand, model, imei,
             faultdescription, diagnosis, status, priority, receiveddate,
             estimateddate, labourcost, totalcharge, amountpaid,
             technicianname, customername, customerphone, notes, createdby)
        VALUES
            (p_farmid,
             (p_data->>'customerid')::int,
             (p_data->>'deviceid')::int,
             p_data->>'devicename', p_data->>'brand', p_data->>'model', p_data->>'imei',
             p_data->>'faultdescription', p_data->>'diagnosis',
             COALESCE(p_data->>'status', 'Received'),
             COALESCE(p_data->>'priority', 'Normal'),
             COALESCE((p_data->>'receiveddate')::date, CURRENT_DATE),
             (p_data->>'estimateddate')::date,
             COALESCE((p_data->>'labourcost')::numeric, 0),
             COALESCE((p_data->>'totalcharge')::numeric, 0),
             COALESCE((p_data->>'amountpaid')::numeric, 0),
             p_data->>'technicianname', p_data->>'customername', p_data->>'customerphone',
             p_data->>'notes', p_by)
        RETURNING genericelectronicsrepairid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_repair_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericelectronicsrepairs SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericelectronicsrepairid = p_id AND farmid = p_farmid;
END $fn$;

-- Add / remove parts on a repair
CREATE OR REPLACE FUNCTION spelectronics_repair_part_save(p_farmid TEXT, p_repairid INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_total NUMERIC;
BEGIN
    INSERT INTO genericelectronicsrepairparts
        (genericelectronicsrepairid, farmid, partname, genericproductid, quantity, unitcost, totalcost)
    VALUES
        (p_repairid, p_farmid,
         p_data->>'partname',
         (p_data->>'genericproductid')::int,
         COALESCE((p_data->>'quantity')::int, 1),
         COALESCE((p_data->>'unitcost')::numeric, 0),
         COALESCE((p_data->>'totalcost')::numeric, 0))
    RETURNING genericelectronicsrepairpartid INTO v_id;

    -- Update total parts cost on the repair
    SELECT COALESCE(SUM(totalcost), 0) INTO v_total
    FROM genericelectronicsrepairparts
    WHERE genericelectronicsrepairid = p_repairid AND isdeleted = FALSE;

    UPDATE genericelectronicsrepairs SET totalpartscost = v_total, updatedat = NOW()
    WHERE genericelectronicsrepairid = p_repairid AND farmid = p_farmid;

    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_repair_part_delete(p_farmid TEXT, p_partid INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE v_repairid INT;
BEGIN
    SELECT genericelectronicsrepairid INTO v_repairid
    FROM genericelectronicsrepairparts WHERE genericelectronicsrepairpartid = p_partid AND farmid = p_farmid;

    UPDATE genericelectronicsrepairparts SET isdeleted = TRUE
    WHERE genericelectronicsrepairpartid = p_partid AND farmid = p_farmid;

    -- Recalculate total
    IF v_repairid IS NOT NULL THEN
        UPDATE genericelectronicsrepairs SET
            totalpartscost = COALESCE((
                SELECT SUM(totalcost) FROM genericelectronicsrepairparts
                WHERE genericelectronicsrepairid = v_repairid AND isdeleted = FALSE
            ), 0),
            updatedat = NOW()
        WHERE genericelectronicsrepairid = v_repairid AND farmid = p_farmid;
    END IF;
END $fn$;

-- ============================================================
-- WARRANTIES
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_warranty_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    -- Auto-expire overdue warranties
    UPDATE genericelectronicswarranties
    SET status = 'Expired', updatedat = NOW()
    WHERE farmid = p_farmid AND status = 'Active' AND enddate < CURRENT_DATE;

    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.enddate ASC)
        FROM (
            SELECT w.*,
                   d.devicename AS "linkedDeviceName",
                   d.imei AS "linkedImei",
                   c.customername AS "customerName"
            FROM genericelectronicswarranties w
            LEFT JOIN genericelectronicsdevices d ON d.genericelectronicsdeviceid = w.deviceid AND d.farmid = w.farmid
            LEFT JOIN genericcustomers c ON c.genericcustomerid = w.customerid AND c.farmid = w.farmid
            WHERE w.farmid = p_farmid AND w.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_warranty_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicswarranties SET
            deviceid       = (p_data->>'deviceid')::int,
            customerid     = (p_data->>'customerid')::int,
            warrantytype   = COALESCE(p_data->>'warrantytype', warrantytype),
            startdate      = COALESCE((p_data->>'startdate')::date, startdate),
            enddate        = COALESCE((p_data->>'enddate')::date, enddate),
            status         = COALESCE(p_data->>'status', status),
            coveragenotes  = p_data->>'coveragenotes',
            devicename     = p_data->>'devicename',
            imei           = p_data->>'imei',
            maxclaims      = COALESCE((p_data->>'maxclaims')::int, maxclaims),
            updatedat      = NOW()
        WHERE genericelectronicswarrantyid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericelectronicswarranties
            (farmid, deviceid, customerid, warrantytype, startdate, enddate,
             status, coveragenotes, devicename, imei, maxclaims, createdby)
        VALUES
            (p_farmid,
             (p_data->>'deviceid')::int, (p_data->>'customerid')::int,
             COALESCE(p_data->>'warrantytype', 'Shop'),
             COALESCE((p_data->>'startdate')::date, CURRENT_DATE),
             (p_data->>'enddate')::date,
             COALESCE(p_data->>'status', 'Active'),
             p_data->>'coveragenotes', p_data->>'devicename', p_data->>'imei',
             COALESCE((p_data->>'maxclaims')::int, 1), p_by)
        RETURNING genericelectronicswarrantyid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_warranty_claim(p_farmid TEXT, p_id INT, p_by TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericelectronicswarranties
    SET claimcount = claimcount + 1,
        status = CASE WHEN claimcount + 1 >= maxclaims THEN 'Claimed' ELSE status END,
        updatedat = NOW()
    WHERE genericelectronicswarrantyid = p_id AND farmid = p_farmid AND status = 'Active';
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_warranty_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericelectronicswarranties SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericelectronicswarrantyid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- TRADE-INS
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_tradein_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.receiveddate DESC)
        FROM (
            SELECT t.*,
                   c.customername AS "customerName"
            FROM genericelectronicstradeins t
            LEFT JOIN genericcustomers c ON c.genericcustomerid = t.customerid AND c.farmid = t.farmid
            WHERE t.farmid = p_farmid AND t.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_tradein_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicstradeins SET
            customerid     = (p_data->>'customerid')::int,
            devicename     = COALESCE(p_data->>'devicename', devicename),
            brand          = p_data->>'brand',
            model          = p_data->>'model',
            imei           = p_data->>'imei',
            serialnumber   = p_data->>'serialnumber',
            storage        = p_data->>'storage',
            conditiongrade = COALESCE(p_data->>'conditiongrade', conditiongrade),
            conditionnotes = p_data->>'conditionnotes',
            offeredprice   = COALESCE((p_data->>'offeredprice')::numeric, offeredprice),
            resaleprice    = COALESCE((p_data->>'resaleprice')::numeric, resaleprice),
            status         = COALESCE(p_data->>'status', status),
            solddate       = (p_data->>'solddate')::date,
            customername   = p_data->>'customername',
            customerphone  = p_data->>'customerphone',
            notes          = p_data->>'notes',
            updatedat      = NOW()
        WHERE genericelectronicstradeinid = p_id AND farmid = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO genericelectronicstradeins
            (farmid, customerid, devicename, brand, model, imei, serialnumber, storage,
             conditiongrade, conditionnotes, offeredprice, resaleprice, status,
             receiveddate, customername, customerphone, notes, createdby)
        VALUES
            (p_farmid,
             (p_data->>'customerid')::int,
             p_data->>'devicename', p_data->>'brand', p_data->>'model',
             p_data->>'imei', p_data->>'serialnumber', p_data->>'storage',
             COALESCE(p_data->>'conditiongrade', 'C'),
             p_data->>'conditionnotes',
             COALESCE((p_data->>'offeredprice')::numeric, 0),
             COALESCE((p_data->>'resaleprice')::numeric, 0),
             COALESCE(p_data->>'status', 'Received'),
             COALESCE((p_data->>'receiveddate')::date, CURRENT_DATE),
             p_data->>'customername', p_data->>'customerphone',
             p_data->>'notes', p_by)
        RETURNING genericelectronicstradeinid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_tradein_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericelectronicstradeins SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericelectronicstradeinid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- INSTALLMENTS
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_installment_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status WHEN 'Active' THEN 1 WHEN 'Defaulted' THEN 2 ELSE 3 END,
            r.nextduedate ASC NULLS LAST)
        FROM (
            SELECT i.*,
                   c.customername AS "customerName",
                   c.phone AS "customerPhoneLinked",
                   d.imei AS "deviceImei",
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(py) ORDER BY py.paymentdate DESC)
                       FROM genericelectronicsinstallmentpayments py
                       WHERE py.genericelectronicsinstallmentid = i.genericelectronicsinstallmentid
                         AND py.isdeleted = FALSE
                   ), '[]'::jsonb) AS payments
            FROM genericelectronicsinstallments i
            LEFT JOIN genericcustomers c ON c.genericcustomerid = i.customerid AND c.farmid = i.farmid
            LEFT JOIN genericelectronicsdevices d ON d.genericelectronicsdeviceid = i.deviceid AND d.farmid = i.farmid
            WHERE i.farmid = p_farmid AND i.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_installment_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_balance NUMERIC;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicsinstallments SET
            customerid           = (p_data->>'customerid')::int,
            deviceid             = (p_data->>'deviceid')::int,
            saleid               = (p_data->>'saleid')::int,
            customername         = p_data->>'customername',
            customerphone        = p_data->>'customerphone',
            devicename           = COALESCE(p_data->>'devicename', devicename),
            totalprice           = COALESCE((p_data->>'totalprice')::numeric, totalprice),
            downpayment          = COALESCE((p_data->>'downpayment')::numeric, downpayment),
            numberofinstallments = COALESCE((p_data->>'numberofinstallments')::int, numberofinstallments),
            frequency            = COALESCE(p_data->>'frequency', frequency),
            startdate            = COALESCE((p_data->>'startdate')::date, startdate),
            nextduedate          = (p_data->>'nextduedate')::date,
            status               = COALESCE(p_data->>'status', status),
            notes                = p_data->>'notes',
            updatedat            = NOW()
        WHERE genericelectronicsinstallmentid = p_id AND farmid = p_farmid;

        -- Recalculate
        SELECT totalprice - downpayment INTO v_balance
        FROM genericelectronicsinstallments WHERE genericelectronicsinstallmentid = p_id;

        UPDATE genericelectronicsinstallments SET
            balancedue = v_balance - COALESCE((
                SELECT SUM(amount) FROM genericelectronicsinstallmentpayments
                WHERE genericelectronicsinstallmentid = p_id AND isdeleted = FALSE
            ), 0),
            installmentamount = CASE WHEN numberofinstallments > 0 THEN v_balance / numberofinstallments ELSE v_balance END
        WHERE genericelectronicsinstallmentid = p_id;

        RETURN p_id;
    ELSE
        v_balance := COALESCE((p_data->>'totalprice')::numeric, 0) - COALESCE((p_data->>'downpayment')::numeric, 0);

        INSERT INTO genericelectronicsinstallments
            (farmid, customerid, deviceid, saleid, customername, customerphone, devicename,
             totalprice, downpayment, balancedue, totalpaid,
             numberofinstallments, installmentamount, frequency,
             startdate, nextduedate, status, notes, createdby)
        VALUES
            (p_farmid,
             (p_data->>'customerid')::int, (p_data->>'deviceid')::int, (p_data->>'saleid')::int,
             p_data->>'customername', p_data->>'customerphone', p_data->>'devicename',
             COALESCE((p_data->>'totalprice')::numeric, 0),
             COALESCE((p_data->>'downpayment')::numeric, 0),
             v_balance, COALESCE((p_data->>'downpayment')::numeric, 0),
             COALESCE((p_data->>'numberofinstallments')::int, 1),
             CASE WHEN COALESCE((p_data->>'numberofinstallments')::int, 1) > 0
                  THEN v_balance / COALESCE((p_data->>'numberofinstallments')::int, 1)
                  ELSE v_balance END,
             COALESCE(p_data->>'frequency', 'Monthly'),
             COALESCE((p_data->>'startdate')::date, CURRENT_DATE),
             (p_data->>'nextduedate')::date,
             COALESCE(p_data->>'status', 'Active'),
             p_data->>'notes', p_by)
        RETURNING genericelectronicsinstallmentid INTO v_id;
        RETURN v_id;
    END IF;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_installment_payment(p_farmid TEXT, p_installmentid INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_totalpaid NUMERIC; v_balance NUMERIC;
BEGIN
    INSERT INTO genericelectronicsinstallmentpayments
        (genericelectronicsinstallmentid, farmid, amount, paymentdate, paymentmethod, reference, notes, createdby)
    VALUES
        (p_installmentid, p_farmid,
         COALESCE((p_data->>'amount')::numeric, 0),
         COALESCE((p_data->>'paymentdate')::date, CURRENT_DATE),
         p_data->>'paymentmethod', p_data->>'reference', p_data->>'notes', p_by)
    RETURNING genericelectronicsinstallmentpaymentid INTO v_id;

    -- Recalculate totals
    SELECT COALESCE(SUM(amount), 0) INTO v_totalpaid
    FROM genericelectronicsinstallmentpayments
    WHERE genericelectronicsinstallmentid = p_installmentid AND isdeleted = FALSE;

    -- Include down payment in total paid
    SELECT (totalprice - downpayment) - v_totalpaid INTO v_balance
    FROM genericelectronicsinstallments WHERE genericelectronicsinstallmentid = p_installmentid;

    UPDATE genericelectronicsinstallments SET
        totalpaid = downpayment + v_totalpaid,
        balancedue = GREATEST(v_balance, 0),
        status = CASE WHEN v_balance <= 0 THEN 'Completed' ELSE status END,
        updatedat = NOW()
    WHERE genericelectronicsinstallmentid = p_installmentid AND farmid = p_farmid;

    RETURN v_id;
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_installment_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericelectronicsinstallments SET isdeleted = TRUE, updatedat = NOW()
    WHERE genericelectronicsinstallmentid = p_id AND farmid = p_farmid;
END $fn$;

-- ============================================================
-- DEVICE HISTORY (per customer)
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_customer_history(p_farmid TEXT, p_customerid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'devices', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(d) ORDER BY d.createdat DESC)
            FROM genericelectronicsdevices d
            WHERE d.farmid = p_farmid AND d.customerid = p_customerid AND d.isdeleted = FALSE
        ), '[]'::jsonb),
        'repairs', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.receiveddate DESC)
            FROM genericelectronicsrepairs r
            WHERE r.farmid = p_farmid AND r.customerid = p_customerid AND r.isdeleted = FALSE
        ), '[]'::jsonb),
        'warranties', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(w) ORDER BY w.enddate ASC)
            FROM genericelectronicswarranties w
            WHERE w.farmid = p_farmid AND w.customerid = p_customerid AND w.isdeleted = FALSE
        ), '[]'::jsonb),
        'tradeins', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(t) ORDER BY t.receiveddate DESC)
            FROM genericelectronicstradeins t
            WHERE t.farmid = p_farmid AND t.customerid = p_customerid AND t.isdeleted = FALSE
        ), '[]'::jsonb),
        'installments', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(i) ORDER BY i.startdate DESC)
            FROM genericelectronicsinstallments i
            WHERE i.farmid = p_farmid AND i.customerid = p_customerid AND i.isdeleted = FALSE
        ), '[]'::jsonb)
    );
END $fn$;

-- ============================================================
-- DASHBOARD / REPORT
-- ============================================================

CREATE OR REPLACE FUNCTION spelectronics_dashboard(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'devicesInStock', (SELECT COUNT(*) FROM genericelectronicsdevices WHERE farmid = p_farmid AND status = 'InStock' AND isdeleted = FALSE),
        'devicesSold', (SELECT COUNT(*) FROM genericelectronicsdevices WHERE farmid = p_farmid AND status = 'Sold' AND isdeleted = FALSE),
        'stockValue', COALESCE((SELECT SUM(costprice) FROM genericelectronicsdevices WHERE farmid = p_farmid AND status = 'InStock' AND isdeleted = FALSE), 0),
        'retailValue', COALESCE((SELECT SUM(sellingprice) FROM genericelectronicsdevices WHERE farmid = p_farmid AND status = 'InStock' AND isdeleted = FALSE), 0),
        'activeRepairs', (SELECT COUNT(*) FROM genericelectronicsrepairs WHERE farmid = p_farmid AND status NOT IN ('Collected','Cancelled') AND isdeleted = FALSE),
        'readyRepairs', (SELECT COUNT(*) FROM genericelectronicsrepairs WHERE farmid = p_farmid AND status = 'Ready' AND isdeleted = FALSE),
        'activeWarranties', (SELECT COUNT(*) FROM genericelectronicswarranties WHERE farmid = p_farmid AND status = 'Active' AND isdeleted = FALSE),
        'expiringWarranties', (SELECT COUNT(*) FROM genericelectronicswarranties WHERE farmid = p_farmid AND status = 'Active' AND enddate BETWEEN CURRENT_DATE AND CURRENT_DATE + 30 AND isdeleted = FALSE),
        'pendingTradeIns', (SELECT COUNT(*) FROM genericelectronicstradeins WHERE farmid = p_farmid AND status IN ('Received','Testing','Refurbishing') AND isdeleted = FALSE),
        'activeInstallments', (SELECT COUNT(*) FROM genericelectronicsinstallments WHERE farmid = p_farmid AND status = 'Active' AND isdeleted = FALSE),
        'overdueInstallments', (SELECT COUNT(*) FROM genericelectronicsinstallments WHERE farmid = p_farmid AND status = 'Active' AND nextduedate < CURRENT_DATE AND isdeleted = FALSE),
        'installmentBalance', COALESCE((SELECT SUM(balancedue) FROM genericelectronicsinstallments WHERE farmid = p_farmid AND status = 'Active' AND isdeleted = FALSE), 0)
    );
END $fn$;

CREATE OR REPLACE FUNCTION spelectronics_report(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN jsonb_build_object(
        'devicesSold', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.solddate DESC)
            FROM (
                SELECT d.devicename, d.brand, d.model, d.imei, d.costprice, d.sellingprice,
                       d.solddate, d.condition,
                       c.customername AS "customerName"
                FROM genericelectronicsdevices d
                LEFT JOIN genericcustomers c ON c.genericcustomerid = d.customerid AND c.farmid = d.farmid
                WHERE d.farmid = p_farmid AND d.status = 'Sold' AND d.isdeleted = FALSE
                  AND d.solddate BETWEEN p_from AND p_to
            ) r
        ), '[]'::jsonb),
        'repairsCompleted', COALESCE((
            SELECT jsonb_agg(row_to_jsonb(r) ORDER BY r.completeddate DESC)
            FROM (
                SELECT rp.devicename, rp.brand, rp.model, rp.labourcost, rp.totalpartscost,
                       rp.totalcharge, rp.amountpaid, rp.completeddate,
                       COALESCE(rp.customername, c.customername) AS "customerName"
                FROM genericelectronicsrepairs rp
                LEFT JOIN genericcustomers c ON c.genericcustomerid = rp.customerid AND c.farmid = rp.farmid
                WHERE rp.farmid = p_farmid AND rp.status IN ('Ready','Collected') AND rp.isdeleted = FALSE
                  AND rp.completeddate BETWEEN p_from AND p_to
            ) r
        ), '[]'::jsonb),
        'totalDeviceRevenue', COALESCE((
            SELECT SUM(sellingprice) FROM genericelectronicsdevices
            WHERE farmid = p_farmid AND status = 'Sold' AND isdeleted = FALSE
              AND solddate BETWEEN p_from AND p_to
        ), 0),
        'totalDeviceCost', COALESCE((
            SELECT SUM(costprice) FROM genericelectronicsdevices
            WHERE farmid = p_farmid AND status = 'Sold' AND isdeleted = FALSE
              AND solddate BETWEEN p_from AND p_to
        ), 0),
        'totalRepairRevenue', COALESCE((
            SELECT SUM(totalcharge) FROM genericelectronicsrepairs
            WHERE farmid = p_farmid AND status IN ('Ready','Collected') AND isdeleted = FALSE
              AND completeddate BETWEEN p_from AND p_to
        ), 0),
        'totalRepairCosts', COALESCE((
            SELECT SUM(labourcost + totalpartscost) FROM genericelectronicsrepairs
            WHERE farmid = p_farmid AND status IN ('Ready','Collected') AND isdeleted = FALSE
              AND completeddate BETWEEN p_from AND p_to
        ), 0),
        'installmentCollected', COALESCE((
            SELECT SUM(py.amount) FROM genericelectronicsinstallmentpayments py
            JOIN genericelectronicsinstallments i ON i.genericelectronicsinstallmentid = py.genericelectronicsinstallmentid
            WHERE py.farmid = p_farmid AND py.isdeleted = FALSE
              AND py.paymentdate BETWEEN p_from AND p_to
        ), 0)
    );
END $fn$;
