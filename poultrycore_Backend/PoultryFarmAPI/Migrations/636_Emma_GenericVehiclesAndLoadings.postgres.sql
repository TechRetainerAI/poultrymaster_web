-- =============================================================================
-- 636  Generic Vehicles + Multi-Product Vehicle Loadings
--
-- Brings Generic delivery up to Water parity:
--   GenericVehicles         – dedicated vehicle fleet table
--   GenericVehicleLoadings  – loading header (driver, vehicle, route, opening cash)
--   GenericVehicleLoadingItems – per-product line items loaded
--   Enhanced GenericDrivers – add default vehicle/route, pay/commission
--
-- Preserves the existing GenericDeliveries table (old data intact).
-- New loadings use the multi-product model going forward.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericVehicles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericVehicles (
    GenericVehicleId        SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    VehicleName             VARCHAR(200) NOT NULL,
    VehicleType             VARCHAR(50) DEFAULT 'Truck', -- Truck,Van,Tricycle,Motorcycle,MotorKing,Bicycle,Other
    RegistrationNumber      VARCHAR(60),
    CapacityUnits           DECIMAL(14,2),
    CapacityDescription     VARCHAR(100),
    FuelType                VARCHAR(30),    -- Petrol,Diesel,Electric,None
    DefaultDriverId         INT,
    Status                  VARCHAR(30) DEFAULT 'Active', -- Active,Inactive,UnderMaintenance
    Notes                   VARCHAR(1000),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericvehicles_farm ON GenericVehicles(FarmId);

-- ---------------------------------------------------------------------------
-- 2. Enhance GenericDrivers — add default vehicle/route, pay/commission
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericdrivers' AND column_name = 'genericvehicleid') THEN
        ALTER TABLE GenericDrivers
            ADD COLUMN GenericVehicleId INT,
            ADD COLUMN GenericRouteId INT,
            ADD COLUMN BasePay DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN CommissionRate DECIMAL(8,4) DEFAULT 0,
            ADD COLUMN CommissionBasis VARCHAR(30) DEFAULT 'PerDelivery'; -- PerDelivery,PerUnit,PercentSales
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. GenericVehicleLoadings (header — matches Water's WaterVehicleLoadings)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericVehicleLoadings (
    GenericVehicleLoadingId SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    LoadDate                TIMESTAMP NOT NULL DEFAULT NOW(),
    GenericVehicleId        INT,
    GenericDriverId         INT,
    GenericRouteId          INT,
    DriverAssistantName     VARCHAR(200),
    OpeningCashWithDriver   DECIMAL(14,2) DEFAULT 0,
    TotalExpectedSales      DECIMAL(14,2) DEFAULT 0,
    Status                  VARCHAR(20) NOT NULL DEFAULT 'Draft', -- Draft,Loaded,Reconciled,Cancelled
    Notes                   VARCHAR(1000),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ApprovedBy              TEXT,
    ApprovedAt              TIMESTAMPTZ,
    CancelledBy             TEXT,
    CancelledAt             TIMESTAMPTZ,
    VoidedBy                TEXT,
    VoidedAt                TIMESTAMPTZ,
    -- Denormalized for display
    DriverName              VARCHAR(200),
    VehicleName             VARCHAR(200),
    RouteName               VARCHAR(200),
    VehicleRegistration     VARCHAR(60)
);
CREATE INDEX IF NOT EXISTS ix_genericvehicleloadings_farm ON GenericVehicleLoadings(FarmId, LoadDate);

-- ---------------------------------------------------------------------------
-- 4. GenericVehicleLoadingItems (per-product lines)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericVehicleLoadingItems (
    GenericVehicleLoadingItemId SERIAL PRIMARY KEY,
    GenericVehicleLoadingId INT NOT NULL REFERENCES GenericVehicleLoadings(GenericVehicleLoadingId) ON DELETE CASCADE,
    FarmId                  TEXT NOT NULL,
    GenericProductId        INT NOT NULL,
    ProductName             VARCHAR(200),
    QuantityLoaded          DECIMAL(14,4) NOT NULL DEFAULT 0,
    Unit                    VARCHAR(50),
    UnitPrice               DECIMAL(14,4) NOT NULL DEFAULT 0,
    ExpectedAmount          DECIMAL(14,2) GENERATED ALWAYS AS (QuantityLoaded * UnitPrice) STORED,
    Notes                   VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS ix_genericvehicleloadingitems_loading ON GenericVehicleLoadingItems(GenericVehicleLoadingId);

-- =============================================================================
-- STORED PROCEDURES
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Vehicles CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericvehicle_list(p_farmid TEXT)
RETURNS TABLE(
    GenericVehicleId INT, FarmId TEXT, VehicleName VARCHAR, VehicleType VARCHAR,
    RegistrationNumber VARCHAR, CapacityUnits DECIMAL, CapacityDescription VARCHAR,
    FuelType VARCHAR, DefaultDriverId INT, DefaultDriverName VARCHAR,
    Status VARCHAR, Notes VARCHAR, CreatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT v.GenericVehicleId, v.FarmId, v.VehicleName, v.VehicleType,
           v.RegistrationNumber, v.CapacityUnits, v.CapacityDescription,
           v.FuelType, v.DefaultDriverId, d.drivername,
           v.Status, v.Notes, v.CreatedAt
    FROM GenericVehicles v
    LEFT JOIN GenericDrivers d ON d.genericdriverid = v.DefaultDriverId AND lower(d.farmid) = lower(v.FarmId)
    WHERE lower(v.FarmId) = lower(p_farmid)
    ORDER BY v.VehicleName;
$$;

CREATE OR REPLACE FUNCTION spgenericvehicle_upsert(
    p_farmid TEXT, p_id INT, p_vehiclename VARCHAR, p_vehicletype VARCHAR,
    p_registrationnumber VARCHAR, p_capacityunits DECIMAL, p_capacitydescription VARCHAR,
    p_fueltype VARCHAR, p_defaultdriverid INT, p_status VARCHAR, p_notes VARCHAR, p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericVehicles SET VehicleName = p_vehiclename, VehicleType = p_vehicletype,
            RegistrationNumber = p_registrationnumber, CapacityUnits = p_capacityunits,
            CapacityDescription = p_capacitydescription, FuelType = p_fueltype,
            DefaultDriverId = p_defaultdriverid, Status = p_status, Notes = p_notes, UpdatedAt = NOW()
        WHERE GenericVehicleId = p_id AND lower(FarmId) = lower(p_farmid);
        RETURN p_id;
    ELSE
        INSERT INTO GenericVehicles (FarmId, VehicleName, VehicleType, RegistrationNumber,
            CapacityUnits, CapacityDescription, FuelType, DefaultDriverId, Status, Notes, CreatedBy)
        VALUES (p_farmid, p_vehiclename, p_vehicletype, p_registrationnumber,
            p_capacityunits, p_capacitydescription, p_fueltype, p_defaultdriverid, p_status, p_notes, p_createdby)
        RETURNING GenericVehicleId INTO v_id;
        RETURN v_id;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Vehicle Loadings CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericvehicleloading_getall(p_farmid TEXT, p_status TEXT DEFAULT NULL, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    GenericVehicleLoadingId INT, FarmId TEXT, LoadDate TIMESTAMP,
    GenericVehicleId INT, GenericDriverId INT, GenericRouteId INT,
    DriverAssistantName VARCHAR, OpeningCashWithDriver DECIMAL,
    TotalExpectedSales DECIMAL, Status VARCHAR, Notes VARCHAR,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, ApprovedBy TEXT, ApprovedAt TIMESTAMPTZ,
    DriverName VARCHAR, VehicleName VARCHAR, RouteName VARCHAR, VehicleRegistration VARCHAR,
    ItemCount BIGINT, TotalQuantityLoaded DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT l.GenericVehicleLoadingId, l.FarmId, l.LoadDate,
           l.GenericVehicleId, l.GenericDriverId, l.GenericRouteId,
           l.DriverAssistantName, l.OpeningCashWithDriver,
           l.TotalExpectedSales, l.Status, l.Notes,
           l.CreatedBy, l.CreatedAt, l.ApprovedBy, l.ApprovedAt,
           l.DriverName, l.VehicleName, l.RouteName, l.VehicleRegistration,
           (SELECT COUNT(*) FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = l.GenericVehicleLoadingId),
           (SELECT COALESCE(SUM(i.QuantityLoaded), 0) FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = l.GenericVehicleLoadingId)
    FROM GenericVehicleLoadings l
    WHERE lower(l.FarmId) = lower(p_farmid)
      AND (p_status IS NULL OR l.Status = p_status)
      AND (p_fromdate IS NULL OR l.LoadDate::date >= p_fromdate)
      AND (p_todate IS NULL OR l.LoadDate::date <= p_todate)
    ORDER BY l.LoadDate DESC, l.GenericVehicleLoadingId DESC;
$$;

CREATE OR REPLACE FUNCTION spgenericvehicleloading_getbyid(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericVehicleLoadingId INT, FarmId TEXT, LoadDate TIMESTAMP,
    GenericVehicleId INT, GenericDriverId INT, GenericRouteId INT,
    DriverAssistantName VARCHAR, OpeningCashWithDriver DECIMAL,
    TotalExpectedSales DECIMAL, Status VARCHAR, Notes VARCHAR,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, ApprovedBy TEXT, ApprovedAt TIMESTAMPTZ,
    DriverName VARCHAR, VehicleName VARCHAR, RouteName VARCHAR, VehicleRegistration VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT l.GenericVehicleLoadingId, l.FarmId, l.LoadDate,
           l.GenericVehicleId, l.GenericDriverId, l.GenericRouteId,
           l.DriverAssistantName, l.OpeningCashWithDriver,
           l.TotalExpectedSales, l.Status, l.Notes,
           l.CreatedBy, l.CreatedAt, l.ApprovedBy, l.ApprovedAt,
           l.DriverName, l.VehicleName, l.RouteName, l.VehicleRegistration
    FROM GenericVehicleLoadings l
    WHERE l.GenericVehicleLoadingId = p_id AND lower(l.FarmId) = lower(p_farmid);
$$;

CREATE OR REPLACE FUNCTION spgenericvehicleloading_getitems(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericVehicleLoadingItemId INT, GenericVehicleLoadingId INT, FarmId TEXT,
    GenericProductId INT, ProductName VARCHAR, QuantityLoaded DECIMAL,
    Unit VARCHAR, UnitPrice DECIMAL, ExpectedAmount DECIMAL, Notes VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericVehicleLoadingItemId, i.GenericVehicleLoadingId, i.FarmId,
           i.GenericProductId, COALESCE(i.ProductName, p.ProductName), i.QuantityLoaded,
           COALESCE(i.Unit, p.UnitOfMeasure), i.UnitPrice, i.ExpectedAmount, i.Notes
    FROM GenericVehicleLoadingItems i
    LEFT JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(i.FarmId)
    WHERE i.GenericVehicleLoadingId = p_id AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericVehicleLoadingItemId;
$$;

-- ---------------------------------------------------------------------------
-- Create a vehicle loading (Draft) with items
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericvehicleloading_create(
    p_farmid TEXT, p_loaddate TIMESTAMP, p_genericvehicleid INT, p_genericdriverid INT,
    p_genericrouteid INT, p_driverassistantname VARCHAR, p_openingcash DECIMAL,
    p_notes VARCHAR, p_createdby TEXT, p_items JSONB
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id INT;
    v_drivername VARCHAR; v_vehiclename VARCHAR; v_routename VARCHAR; v_vehreg VARCHAR;
    v_totalexpected DECIMAL := 0;
BEGIN
    -- Resolve names for display
    SELECT d.drivername INTO v_drivername FROM GenericDrivers d WHERE d.genericdriverid = p_genericdriverid AND lower(d.farmid) = lower(p_farmid);
    SELECT v.VehicleName, v.RegistrationNumber INTO v_vehiclename, v_vehreg FROM GenericVehicles v WHERE v.GenericVehicleId = p_genericvehicleid AND lower(v.FarmId) = lower(p_farmid);
    SELECT r.routename INTO v_routename FROM GenericRoutes r WHERE r.genericrouteid = p_genericrouteid AND lower(r.farmid) = lower(p_farmid);

    -- Calculate total expected sales
    SELECT COALESCE(SUM((it."quantityLoaded")::numeric * (it."unitPrice")::numeric), 0) INTO v_totalexpected
    FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "productName" text, "quantityLoaded" numeric, "unit" text, "unitPrice" numeric, "notes" text);

    -- Insert header
    INSERT INTO GenericVehicleLoadings (FarmId, LoadDate, GenericVehicleId, GenericDriverId, GenericRouteId,
        DriverAssistantName, OpeningCashWithDriver, TotalExpectedSales, Notes, CreatedBy,
        DriverName, VehicleName, RouteName, VehicleRegistration)
    VALUES (p_farmid, COALESCE(p_loaddate, NOW()), p_genericvehicleid, p_genericdriverid, p_genericrouteid,
        p_driverassistantname, COALESCE(p_openingcash, 0), v_totalexpected, p_notes, p_createdby,
        v_drivername, v_vehiclename, v_routename, v_vehreg)
    RETURNING GenericVehicleLoadingId INTO v_id;

    -- Insert items
    INSERT INTO GenericVehicleLoadingItems (GenericVehicleLoadingId, FarmId, GenericProductId, ProductName, QuantityLoaded, Unit, UnitPrice, Notes)
    SELECT v_id, p_farmid, (it."genericProductId")::int,
           COALESCE(it."productName", p.ProductName),
           (it."quantityLoaded")::numeric,
           COALESCE(it."unit", p.UnitOfMeasure),
           (it."unitPrice")::numeric,
           it."notes"
    FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "productName" text, "quantityLoaded" numeric, "unit" text, "unitPrice" numeric, "notes" text)
    LEFT JOIN GenericProducts p ON p.GenericProductId = (it."genericProductId")::int AND lower(p.FarmId) = lower(p_farmid);

    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Approve loading (Draft → Loaded) — deducts stock
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericvehicleloading_approve(p_farmid TEXT, p_id INT, p_approvedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_status TEXT; v_loaddate TIMESTAMP;
BEGIN
    SELECT l.Status, l.LoadDate INTO v_status, v_loaddate FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = p_id AND lower(l.FarmId) = lower(p_farmid);
    IF v_status IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Loading can only be approved from Draft status.' USING ERRCODE = 'P0001'; END IF;

    -- Check stock availability
    IF EXISTS (
        SELECT 1 FROM GenericVehicleLoadingItems i
        JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
        WHERE i.GenericVehicleLoadingId = p_id AND p.TrackInventory = TRUE
          AND p.CurrentStock < i.QuantityLoaded
    ) THEN
        RAISE EXCEPTION 'Insufficient stock for one or more products.' USING ERRCODE = 'P0001';
    END IF;

    -- Deduct stock
    INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
    SELECT p_farmid, i.GenericProductId, v_loaddate, 'TransferOut',
           -i.QuantityLoaded, i.UnitPrice,
           'VehicleLoading', p_id,
           'Loaded onto vehicle — Loading #' || p_id,
           p_approvedby, p_approvedby, NOW()
    FROM GenericVehicleLoadingItems i
    JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
    WHERE i.GenericVehicleLoadingId = p_id AND p.TrackInventory = TRUE;

    UPDATE GenericProducts p SET CurrentStock = p.CurrentStock - x.qty, UpdatedAt = NOW()
    FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty
          FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_id AND lower(i.FarmId) = lower(p_farmid)
          GROUP BY i.GenericProductId) x
    WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);

    -- Update status
    UPDATE GenericVehicleLoadings SET Status = 'Loaded', ApprovedBy = p_approvedby, ApprovedAt = NOW()
    WHERE GenericVehicleLoadingId = p_id AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- Void loading (Loaded → Cancelled) — restores stock
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericvehicleloading_void(p_farmid TEXT, p_id INT, p_voidedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_status TEXT; v_loaddate TIMESTAMP;
BEGIN
    SELECT l.Status, l.LoadDate INTO v_status, v_loaddate FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = p_id AND lower(l.FarmId) = lower(p_farmid);
    IF v_status IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_status NOT IN ('Draft', 'Loaded') THEN RAISE EXCEPTION 'Only Draft or Loaded loadings can be voided.' USING ERRCODE = 'P0001'; END IF;

    -- Restore stock if was Loaded
    IF v_status = 'Loaded' THEN
        INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
        SELECT p_farmid, i.GenericProductId, NOW(), 'TransferIn',
               i.QuantityLoaded, i.UnitPrice,
               'VehicleLoading', p_id,
               'Void loading — stock restored — Loading #' || p_id,
               p_voidedby, p_voidedby, NOW()
        FROM GenericVehicleLoadingItems i
        JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
        WHERE i.GenericVehicleLoadingId = p_id AND p.TrackInventory = TRUE;

        UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = NOW()
        FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty
              FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_id AND lower(i.FarmId) = lower(p_farmid)
              GROUP BY i.GenericProductId) x
        WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);
    END IF;

    UPDATE GenericVehicleLoadings SET Status = 'Cancelled', VoidedBy = p_voidedby, VoidedAt = NOW()
    WHERE GenericVehicleLoadingId = p_id AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- Reload (edit a Draft or Loaded loading — replace items)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericvehicleloading_reload(
    p_farmid TEXT, p_id INT, p_items JSONB, p_openingcash DECIMAL, p_notes VARCHAR, p_by TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_status TEXT; v_totalexpected DECIMAL;
BEGIN
    SELECT l.Status INTO v_status FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = p_id AND lower(l.FarmId) = lower(p_farmid);
    IF v_status IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_status NOT IN ('Draft', 'Loaded') THEN RAISE EXCEPTION 'Only Draft or Loaded loadings can be reloaded.' USING ERRCODE = 'P0001'; END IF;

    -- If Loaded, restore stock first
    IF v_status = 'Loaded' THEN
        UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = NOW()
        FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty
              FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_id AND lower(i.FarmId) = lower(p_farmid)
              GROUP BY i.GenericProductId) x
        WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);
    END IF;

    -- Replace items
    DELETE FROM GenericVehicleLoadingItems WHERE GenericVehicleLoadingId = p_id;

    INSERT INTO GenericVehicleLoadingItems (GenericVehicleLoadingId, FarmId, GenericProductId, ProductName, QuantityLoaded, Unit, UnitPrice, Notes)
    SELECT p_id, p_farmid, (it."genericProductId")::int,
           COALESCE(it."productName", p.ProductName), (it."quantityLoaded")::numeric,
           COALESCE(it."unit", p.UnitOfMeasure), (it."unitPrice")::numeric, it."notes"
    FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "productName" text, "quantityLoaded" numeric, "unit" text, "unitPrice" numeric, "notes" text)
    LEFT JOIN GenericProducts p ON p.GenericProductId = (it."genericProductId")::int AND lower(p.FarmId) = lower(p_farmid);

    -- Recalculate total
    SELECT COALESCE(SUM(i.QuantityLoaded * i.UnitPrice), 0) INTO v_totalexpected
    FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_id;

    UPDATE GenericVehicleLoadings SET TotalExpectedSales = v_totalexpected,
        OpeningCashWithDriver = COALESCE(p_openingcash, OpeningCashWithDriver),
        Notes = COALESCE(p_notes, Notes)
    WHERE GenericVehicleLoadingId = p_id AND lower(FarmId) = lower(p_farmid);

    -- If was Loaded, re-deduct stock with new items
    IF v_status = 'Loaded' THEN
        UPDATE GenericProducts p SET CurrentStock = p.CurrentStock - x.qty, UpdatedAt = NOW()
        FROM (SELECT i.GenericProductId, SUM(i.QuantityLoaded) AS qty
              FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = p_id AND lower(i.FarmId) = lower(p_farmid)
              GROUP BY i.GenericProductId) x
        WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);
    END IF;
END;
$$;
