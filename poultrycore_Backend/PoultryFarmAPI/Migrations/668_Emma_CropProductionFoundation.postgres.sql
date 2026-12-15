-- =============================================================================
-- 668  Crop Production & Harvest Management — Foundation
--
-- Tables:
--   GenericFarms              – farm/plot locations
--   GenericFields             – subdivisions of a farm
--   GenericProductionCycles   – a specific crop growing activity
--   GenericProductionCosts    – expenses/materials attributed to a cycle
--   GenericProductionMaterials – inventory consumed in production
--
-- Enhancements:
--   GenericProduceHarvestLog  – add production cycle link, product link,
--                               costing method, inventory layer columns
--
-- Settings:
--   GenericModuleSettings.EnableCropProduction – optional toggle
--
-- Stored procedures for CRUD on all new tables.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0. Module setting
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericmodulesettings' AND column_name = 'enablecropproduction') THEN
        ALTER TABLE GenericModuleSettings ADD COLUMN EnableCropProduction BOOLEAN DEFAULT FALSE;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1. GenericFarms
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericFarms (
    GenericFarmId        SERIAL PRIMARY KEY,
    FarmId               TEXT NOT NULL,          -- company
    FarmName             VARCHAR(200) NOT NULL,
    Location             VARCHAR(500),
    FarmSize             NUMERIC(14,4),
    AreaUnit             VARCHAR(30) DEFAULT 'acres',
    Description          TEXT,
    IsActive             BOOLEAN DEFAULT TRUE,
    CreatedBy            TEXT,
    CreatedAt            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt            TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericfarms_farm ON GenericFarms(FarmId);

-- ---------------------------------------------------------------------------
-- 2. GenericFields (subdivisions of a farm)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericFields (
    GenericFieldId       SERIAL PRIMARY KEY,
    FarmId               TEXT NOT NULL,          -- company
    GenericFarmId        INT REFERENCES GenericFarms(GenericFarmId),
    FieldName            VARCHAR(200) NOT NULL,
    Location             VARCHAR(500),
    FieldSize            NUMERIC(14,4),
    AreaUnit             VARCHAR(30) DEFAULT 'acres',
    SoilType             VARCHAR(100),
    Description          TEXT,
    IsActive             BOOLEAN DEFAULT TRUE,
    CreatedBy            TEXT,
    CreatedAt            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt            TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericfields_farm ON GenericFields(FarmId);

-- ---------------------------------------------------------------------------
-- 3. GenericProductionCycles
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericProductionCycles (
    GenericProductionCycleId  SERIAL PRIMARY KEY,
    FarmId                    TEXT NOT NULL,
    CycleName                 VARCHAR(300) NOT NULL,
    GenericProductId          INT,                          -- the product being produced
    GenericFarmId             INT REFERENCES GenericFarms(GenericFarmId),
    GenericFieldId            INT REFERENCES GenericFields(GenericFieldId),
    GenericProjectId          INT,                          -- optional project link
    CropVariety               VARCHAR(200),
    HarvestMethod             VARCHAR(30) DEFAULT 'Single', -- Single, Multiple, Continuous
    ProductionStartDate       DATE,
    PlantingDate              DATE,
    ExpectedHarvestStartDate  DATE,
    ExpectedCompletionDate    DATE,
    ProductionArea            NUMERIC(14,4),
    AreaUnit                  VARCHAR(30) DEFAULT 'acres',
    ExpectedTotalYield        NUMERIC(14,4),
    YieldUnit                 VARCHAR(30) DEFAULT 'kg',
    EstimatedProductionBudget NUMERIC(14,2) DEFAULT 0,
    CostingMethod             VARCHAR(30) DEFAULT 'Automatic', -- Automatic, Manual, Estimated
    CostRecognitionPolicy     VARCHAR(30) DEFAULT 'ExpenseAsIncurred', -- ExpenseAsIncurred, DeferredProductionCost
    -- Continuous production periods
    ContinuousPeriodType      VARCHAR(30),                     -- Monthly, Quarterly, Seasonal, Custom
    -- Actual results
    ActualTotalYield          NUMERIC(14,4) DEFAULT 0,
    ActualTotalCost           NUMERIC(14,2) DEFAULT 0,
    CostPerUnit               NUMERIC(14,4) DEFAULT 0,
    -- Status
    Status                    VARCHAR(30) DEFAULT 'Draft',     -- Draft, Planned, Active, ReadyForHarvest, Harvesting, HarvestCompleted, ReconciliationRequired, Finalized, Suspended, Cancelled
    ResponsibleStaffId        INT,
    Notes                     TEXT,
    CreatedBy                 TEXT,
    CreatedAt                 TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt                 TIMESTAMPTZ,
    CompletedAt               TIMESTAMPTZ,
    FinalizedAt               TIMESTAMPTZ,
    FinalizedBy               TEXT
);
CREATE INDEX IF NOT EXISTS ix_genericproductioncycles_farm ON GenericProductionCycles(FarmId);
CREATE INDEX IF NOT EXISTS ix_genericproductioncycles_product ON GenericProductionCycles(FarmId, GenericProductId);
CREATE INDEX IF NOT EXISTS ix_genericproductioncycles_status ON GenericProductionCycles(FarmId, Status);

-- ---------------------------------------------------------------------------
-- 4. GenericProductionCosts (expenses/labour/overhead attributed to a cycle)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericProductionCosts (
    GenericProductionCostId    SERIAL PRIMARY KEY,
    FarmId                     TEXT NOT NULL,
    GenericProductionCycleId   INT NOT NULL REFERENCES GenericProductionCycles(GenericProductionCycleId),
    -- Source: the original transaction
    SourceType                 VARCHAR(30) NOT NULL,         -- Expense, Material, Labour, Payroll, Overhead, Manual
    SourceId                   INT,                          -- genericexpenseid, etc.
    SourceLineId               INT,
    -- Cost details
    Description                VARCHAR(500),
    CostCategory               VARCHAR(100),                 -- LandPreparation, Seeds, Fertilizer, Chemicals, Labour, Irrigation, Machinery, Harvesting, Other
    CostAmount                 NUMERIC(14,2) NOT NULL DEFAULT 0,
    AllocatedAmount            NUMERIC(14,2) NOT NULL DEFAULT 0,  -- portion attributed to this cycle
    AllocationMethod           VARCHAR(30) DEFAULT 'Direct',      -- Direct, Percentage, Acreage, LabourHours, Custom
    AllocationPercent          NUMERIC(8,4),
    -- Tax
    TaxAmount                  NUMERIC(14,2) DEFAULT 0,
    RecoverableTax             NUMERIC(14,2) DEFAULT 0,
    NonRecoverableTax          NUMERIC(14,2) DEFAULT 0,
    -- Recognition
    RecognitionStatus          VARCHAR(30) DEFAULT 'Incurred', -- Incurred, Deferred, PartiallyRecognized, FullyRecognized
    RecognizedAmount           NUMERIC(14,2) DEFAULT 0,
    DeferredAmount             NUMERIC(14,2) DEFAULT 0,
    -- Period (for continuous production)
    ProductionPeriodStart      DATE,
    ProductionPeriodEnd        DATE,
    CostDate                   DATE,
    -- Approval
    Status                     VARCHAR(20) DEFAULT 'Active',  -- Active, Reversed, Adjusted
    ApprovedBy                 TEXT,
    ApprovedAt                 TIMESTAMPTZ,
    CreatedBy                  TEXT,
    CreatedAt                  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt                  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericproductioncosts_cycle ON GenericProductionCosts(GenericProductionCycleId);
CREATE INDEX IF NOT EXISTS ix_genericproductioncosts_farm ON GenericProductionCosts(FarmId);
CREATE INDEX IF NOT EXISTS ix_genericproductioncosts_source ON GenericProductionCosts(FarmId, SourceType, SourceId);

-- ---------------------------------------------------------------------------
-- 5. GenericProductionMaterials (inventory consumed in production)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericProductionMaterials (
    GenericProductionMaterialId  SERIAL PRIMARY KEY,
    FarmId                       TEXT NOT NULL,
    GenericProductionCycleId     INT NOT NULL REFERENCES GenericProductionCycles(GenericProductionCycleId),
    GenericProductId             INT NOT NULL,
    GenericProjectId             INT,
    -- Quantity
    Quantity                     NUMERIC(14,4) NOT NULL,
    Unit                         VARCHAR(30) DEFAULT 'kg',
    UnitFactor                   NUMERIC(14,4) DEFAULT 1,
    -- Cost (from inventory layers)
    AcquisitionCost              NUMERIC(14,2) DEFAULT 0,
    PreviouslyExpensedAmount     NUMERIC(14,2) DEFAULT 0,
    DeferredAmount               NUMERIC(14,2) DEFAULT 0,
    -- Details
    UsageDate                    DATE,
    Purpose                      VARCHAR(200),
    Notes                        TEXT,
    -- Status
    Status                       VARCHAR(20) DEFAULT 'Draft', -- Draft, Approved, Reversed
    ApprovedBy                   TEXT,
    ApprovedAt                   TIMESTAMPTZ,
    CreatedBy                    TEXT,
    CreatedAt                    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt                    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericprodmaterials_cycle ON GenericProductionMaterials(GenericProductionCycleId);
CREATE INDEX IF NOT EXISTS ix_genericprodmaterials_farm ON GenericProductionMaterials(FarmId);

-- ---------------------------------------------------------------------------
-- 6. Enhance GenericProduceHarvestLog — add production cycle link
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericproduceharvestlog' AND column_name = 'genericproductioncycleid') THEN
        ALTER TABLE GenericProduceHarvestLog
            ADD COLUMN GenericProductionCycleId INT REFERENCES GenericProductionCycles(GenericProductionCycleId),
            ADD COLUMN GenericProductId INT,                     -- link to product catalog
            ADD COLUMN CostingMethod VARCHAR(30) DEFAULT 'Manual', -- Automatic, Manual, Estimated, Unknown
            ADD COLUMN CostStatus VARCHAR(30) DEFAULT 'Known',   -- Known, Provisional, Estimated, Unknown, Reconciled
            ADD COLUMN SaleableQuantity NUMERIC(14,4),
            ADD COLUMN RejectedQuantity NUMERIC(14,4) DEFAULT 0,
            ADD COLUMN GenericProjectId INT,
            ADD COLUMN GenericFarmId INT,
            ADD COLUMN GenericFieldId INT,
            ADD COLUMN HarvestReference VARCHAR(100),
            ADD COLUMN ResponsibleStaffId INT,
            ADD COLUMN InventoryLayerCreated BOOLEAN DEFAULT FALSE,
            ADD COLUMN ReconciliationAdjustment NUMERIC(14,2) DEFAULT 0,
            ADD COLUMN UpdatedAt TIMESTAMPTZ;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Add optional production cycle field to expenses
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericexpenses' AND column_name = 'genericproductioncycleid') THEN
        ALTER TABLE GenericExpenses
            ADD COLUMN GenericProductionCycleId INT REFERENCES GenericProductionCycles(GenericProductionCycleId),
            ADD COLUMN ProductionCostClassification VARCHAR(30); -- Direct, Shared, GeneralFarm, NotRelated, RequiresClassification
    END IF;
END $$;

-- ============================================================================
-- STORED PROCEDURES
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 8. Farms CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcropfarm_list(p_farmid TEXT)
RETURNS SETOF GenericFarms LANGUAGE sql STABLE AS $$
    SELECT * FROM GenericFarms WHERE FarmId = p_farmid ORDER BY FarmName;
$$;

CREATE OR REPLACE FUNCTION spcropfarm_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericFarms SET
            FarmName = COALESCE(p_data->>'farmName', FarmName),
            Location = p_data->>'location',
            FarmSize = (p_data->>'farmSize')::numeric,
            AreaUnit = COALESCE(p_data->>'areaUnit', 'acres'),
            Description = p_data->>'description',
            IsActive = COALESCE((p_data->>'isActive')::boolean, TRUE),
            UpdatedAt = NOW()
        WHERE GenericFarmId = p_id AND FarmId = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO GenericFarms (FarmId, FarmName, Location, FarmSize, AreaUnit, Description, IsActive, CreatedBy)
        VALUES (p_farmid, p_data->>'farmName', p_data->>'location', (p_data->>'farmSize')::numeric,
                COALESCE(p_data->>'areaUnit', 'acres'), p_data->>'description',
                COALESCE((p_data->>'isActive')::boolean, TRUE), p_by)
        RETURNING GenericFarmId INTO v_id;
        RETURN v_id;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION spcropfarm_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    -- Don't delete if used by production cycles
    IF EXISTS (SELECT 1 FROM GenericProductionCycles WHERE GenericFarmId = p_id AND FarmId = p_farmid) THEN
        RAISE EXCEPTION 'Cannot delete farm: it is used by production cycles.';
    END IF;
    DELETE FROM GenericFarms WHERE GenericFarmId = p_id AND FarmId = p_farmid;
END $$;

-- ---------------------------------------------------------------------------
-- 9. Fields CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcropfield_list(p_farmid TEXT)
RETURNS TABLE(
    GenericFieldId INT, FarmId TEXT, GenericFarmId INT, FarmName VARCHAR,
    FieldName VARCHAR, Location VARCHAR, FieldSize NUMERIC, AreaUnit VARCHAR,
    SoilType VARCHAR, Description TEXT, IsActive BOOLEAN, CreatedBy TEXT,
    CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT f.GenericFieldId, f.FarmId, f.GenericFarmId, fm.FarmName,
           f.FieldName, f.Location, f.FieldSize, f.AreaUnit,
           f.SoilType, f.Description, f.IsActive, f.CreatedBy,
           f.CreatedAt, f.UpdatedAt
    FROM GenericFields f
    LEFT JOIN GenericFarms fm ON fm.GenericFarmId = f.GenericFarmId
    WHERE f.FarmId = p_farmid
    ORDER BY f.FieldName;
$$;

CREATE OR REPLACE FUNCTION spcropfield_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericFields SET
            GenericFarmId = (p_data->>'genericFarmId')::int,
            FieldName = COALESCE(p_data->>'fieldName', FieldName),
            Location = p_data->>'location',
            FieldSize = (p_data->>'fieldSize')::numeric,
            AreaUnit = COALESCE(p_data->>'areaUnit', 'acres'),
            SoilType = p_data->>'soilType',
            Description = p_data->>'description',
            IsActive = COALESCE((p_data->>'isActive')::boolean, TRUE),
            UpdatedAt = NOW()
        WHERE GenericFieldId = p_id AND FarmId = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO GenericFields (FarmId, GenericFarmId, FieldName, Location, FieldSize, AreaUnit, SoilType, Description, IsActive, CreatedBy)
        VALUES (p_farmid, (p_data->>'genericFarmId')::int, p_data->>'fieldName', p_data->>'location',
                (p_data->>'fieldSize')::numeric, COALESCE(p_data->>'areaUnit', 'acres'),
                p_data->>'soilType', p_data->>'description',
                COALESCE((p_data->>'isActive')::boolean, TRUE), p_by)
        RETURNING GenericFieldId INTO v_id;
        RETURN v_id;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 10. Production Cycles CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcropcycle_list(p_farmid TEXT, p_status TEXT DEFAULT NULL)
RETURNS TABLE(
    GenericProductionCycleId INT, FarmId TEXT, CycleName VARCHAR,
    GenericProductId INT, ProductName VARCHAR,
    GenericFarmId INT, FarmName VARCHAR,
    GenericFieldId INT, FieldName VARCHAR,
    GenericProjectId INT,
    CropVariety VARCHAR, HarvestMethod VARCHAR,
    ProductionStartDate DATE, PlantingDate DATE,
    ExpectedHarvestStartDate DATE, ExpectedCompletionDate DATE,
    ProductionArea NUMERIC, AreaUnit VARCHAR,
    ExpectedTotalYield NUMERIC, YieldUnit VARCHAR,
    EstimatedProductionBudget NUMERIC,
    CostingMethod VARCHAR, CostRecognitionPolicy VARCHAR,
    ContinuousPeriodType VARCHAR,
    ActualTotalYield NUMERIC, ActualTotalCost NUMERIC, CostPerUnit NUMERIC,
    Status VARCHAR, ResponsibleStaffId INT, Notes TEXT,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ,
    CompletedAt TIMESTAMPTZ, FinalizedAt TIMESTAMPTZ, FinalizedBy TEXT,
    -- aggregates
    TotalCosts NUMERIC, TotalHarvested NUMERIC, HarvestCount INT
) LANGUAGE sql STABLE AS $$
    SELECT c.GenericProductionCycleId, c.FarmId, c.CycleName,
           c.GenericProductId, p.ProductName,
           c.GenericFarmId, fm.FarmName,
           c.GenericFieldId, fl.FieldName,
           c.GenericProjectId,
           c.CropVariety, c.HarvestMethod,
           c.ProductionStartDate, c.PlantingDate,
           c.ExpectedHarvestStartDate, c.ExpectedCompletionDate,
           c.ProductionArea, c.AreaUnit,
           c.ExpectedTotalYield, c.YieldUnit,
           c.EstimatedProductionBudget,
           c.CostingMethod, c.CostRecognitionPolicy,
           c.ContinuousPeriodType,
           c.ActualTotalYield, c.ActualTotalCost, c.CostPerUnit,
           c.Status, c.ResponsibleStaffId, c.Notes,
           c.CreatedBy, c.CreatedAt, c.UpdatedAt,
           c.CompletedAt, c.FinalizedAt, c.FinalizedBy,
           COALESCE((SELECT SUM(pc.AllocatedAmount) FROM GenericProductionCosts pc WHERE pc.GenericProductionCycleId = c.GenericProductionCycleId AND pc.Status = 'Active'), 0),
           COALESCE((SELECT SUM(h.Quantity) FROM GenericProduceHarvestLog h WHERE h.GenericProductionCycleId = c.GenericProductionCycleId), 0),
           COALESCE((SELECT COUNT(*) FROM GenericProduceHarvestLog h WHERE h.GenericProductionCycleId = c.GenericProductionCycleId), 0)::int
    FROM GenericProductionCycles c
    LEFT JOIN GenericProducts p ON p.GenericProductId = c.GenericProductId AND p.FarmId = c.FarmId
    LEFT JOIN GenericFarms fm ON fm.GenericFarmId = c.GenericFarmId
    LEFT JOIN GenericFields fl ON fl.GenericFieldId = c.GenericFieldId
    WHERE c.FarmId = p_farmid
      AND (p_status IS NULL OR c.Status = p_status)
    ORDER BY c.ProductionStartDate DESC NULLS LAST, c.GenericProductionCycleId DESC;
$$;

CREATE OR REPLACE FUNCTION spcropcycle_getbyid(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericProductionCycleId INT, FarmId TEXT, CycleName VARCHAR,
    GenericProductId INT, ProductName VARCHAR,
    GenericFarmId INT, FarmName VARCHAR,
    GenericFieldId INT, FieldName VARCHAR,
    GenericProjectId INT,
    CropVariety VARCHAR, HarvestMethod VARCHAR,
    ProductionStartDate DATE, PlantingDate DATE,
    ExpectedHarvestStartDate DATE, ExpectedCompletionDate DATE,
    ProductionArea NUMERIC, AreaUnit VARCHAR,
    ExpectedTotalYield NUMERIC, YieldUnit VARCHAR,
    EstimatedProductionBudget NUMERIC,
    CostingMethod VARCHAR, CostRecognitionPolicy VARCHAR,
    ContinuousPeriodType VARCHAR,
    ActualTotalYield NUMERIC, ActualTotalCost NUMERIC, CostPerUnit NUMERIC,
    Status VARCHAR, ResponsibleStaffId INT, Notes TEXT,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ,
    CompletedAt TIMESTAMPTZ, FinalizedAt TIMESTAMPTZ, FinalizedBy TEXT,
    TotalCosts NUMERIC, TotalHarvested NUMERIC, HarvestCount INT
) LANGUAGE sql STABLE AS $$
    SELECT c.GenericProductionCycleId, c.FarmId, c.CycleName,
           c.GenericProductId, p.ProductName,
           c.GenericFarmId, fm.FarmName,
           c.GenericFieldId, fl.FieldName,
           c.GenericProjectId,
           c.CropVariety, c.HarvestMethod,
           c.ProductionStartDate, c.PlantingDate,
           c.ExpectedHarvestStartDate, c.ExpectedCompletionDate,
           c.ProductionArea, c.AreaUnit,
           c.ExpectedTotalYield, c.YieldUnit,
           c.EstimatedProductionBudget,
           c.CostingMethod, c.CostRecognitionPolicy,
           c.ContinuousPeriodType,
           c.ActualTotalYield, c.ActualTotalCost, c.CostPerUnit,
           c.Status, c.ResponsibleStaffId, c.Notes,
           c.CreatedBy, c.CreatedAt, c.UpdatedAt,
           c.CompletedAt, c.FinalizedAt, c.FinalizedBy,
           COALESCE((SELECT SUM(pc.AllocatedAmount) FROM GenericProductionCosts pc WHERE pc.GenericProductionCycleId = c.GenericProductionCycleId AND pc.Status = 'Active'), 0),
           COALESCE((SELECT SUM(h.Quantity) FROM GenericProduceHarvestLog h WHERE h.GenericProductionCycleId = c.GenericProductionCycleId), 0),
           COALESCE((SELECT COUNT(*) FROM GenericProduceHarvestLog h WHERE h.GenericProductionCycleId = c.GenericProductionCycleId), 0)::int
    FROM GenericProductionCycles c
    LEFT JOIN GenericProducts p ON p.GenericProductId = c.GenericProductId AND p.FarmId = c.FarmId
    LEFT JOIN GenericFarms fm ON fm.GenericFarmId = c.GenericFarmId
    LEFT JOIN GenericFields fl ON fl.GenericFieldId = c.GenericFieldId
    WHERE c.FarmId = p_farmid AND c.GenericProductionCycleId = p_id;
$$;

CREATE OR REPLACE FUNCTION spcropcycle_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericProductionCycles SET
            CycleName = COALESCE(p_data->>'cycleName', CycleName),
            GenericProductId = (p_data->>'genericProductId')::int,
            GenericFarmId = (p_data->>'genericFarmId')::int,
            GenericFieldId = (p_data->>'genericFieldId')::int,
            GenericProjectId = (p_data->>'genericProjectId')::int,
            CropVariety = p_data->>'cropVariety',
            HarvestMethod = COALESCE(p_data->>'harvestMethod', 'Single'),
            ProductionStartDate = (p_data->>'productionStartDate')::date,
            PlantingDate = (p_data->>'plantingDate')::date,
            ExpectedHarvestStartDate = (p_data->>'expectedHarvestStartDate')::date,
            ExpectedCompletionDate = (p_data->>'expectedCompletionDate')::date,
            ProductionArea = (p_data->>'productionArea')::numeric,
            AreaUnit = COALESCE(p_data->>'areaUnit', 'acres'),
            ExpectedTotalYield = (p_data->>'expectedTotalYield')::numeric,
            YieldUnit = COALESCE(p_data->>'yieldUnit', 'kg'),
            EstimatedProductionBudget = COALESCE((p_data->>'estimatedProductionBudget')::numeric, 0),
            CostingMethod = COALESCE(p_data->>'costingMethod', 'Automatic'),
            CostRecognitionPolicy = COALESCE(p_data->>'costRecognitionPolicy', 'ExpenseAsIncurred'),
            ContinuousPeriodType = p_data->>'continuousPeriodType',
            ResponsibleStaffId = (p_data->>'responsibleStaffId')::int,
            Notes = p_data->>'notes',
            UpdatedAt = NOW()
        WHERE GenericProductionCycleId = p_id AND FarmId = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO GenericProductionCycles (
            FarmId, CycleName, GenericProductId, GenericFarmId, GenericFieldId, GenericProjectId,
            CropVariety, HarvestMethod, ProductionStartDate, PlantingDate,
            ExpectedHarvestStartDate, ExpectedCompletionDate,
            ProductionArea, AreaUnit, ExpectedTotalYield, YieldUnit,
            EstimatedProductionBudget, CostingMethod, CostRecognitionPolicy,
            ContinuousPeriodType, ResponsibleStaffId, Notes, Status, CreatedBy
        ) VALUES (
            p_farmid, p_data->>'cycleName', (p_data->>'genericProductId')::int,
            (p_data->>'genericFarmId')::int, (p_data->>'genericFieldId')::int,
            (p_data->>'genericProjectId')::int,
            p_data->>'cropVariety', COALESCE(p_data->>'harvestMethod', 'Single'),
            (p_data->>'productionStartDate')::date, (p_data->>'plantingDate')::date,
            (p_data->>'expectedHarvestStartDate')::date, (p_data->>'expectedCompletionDate')::date,
            (p_data->>'productionArea')::numeric, COALESCE(p_data->>'areaUnit', 'acres'),
            (p_data->>'expectedTotalYield')::numeric, COALESCE(p_data->>'yieldUnit', 'kg'),
            COALESCE((p_data->>'estimatedProductionBudget')::numeric, 0),
            COALESCE(p_data->>'costingMethod', 'Automatic'),
            COALESCE(p_data->>'costRecognitionPolicy', 'ExpenseAsIncurred'),
            p_data->>'continuousPeriodType',
            (p_data->>'responsibleStaffId')::int, p_data->>'notes',
            COALESCE(p_data->>'status', 'Draft'), p_by
        ) RETURNING GenericProductionCycleId INTO v_id;
        RETURN v_id;
    END IF;
END $$;

CREATE OR REPLACE FUNCTION spcropcycle_updatestatus(p_farmid TEXT, p_id INT, p_status TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE GenericProductionCycles SET
        Status = p_status,
        UpdatedAt = NOW(),
        CompletedAt = CASE WHEN p_status IN ('HarvestCompleted', 'Finalized') THEN COALESCE(CompletedAt, NOW()) ELSE CompletedAt END,
        FinalizedAt = CASE WHEN p_status = 'Finalized' THEN NOW() ELSE FinalizedAt END,
        FinalizedBy = CASE WHEN p_status = 'Finalized' THEN p_by ELSE FinalizedBy END
    WHERE GenericProductionCycleId = p_id AND FarmId = p_farmid;
END $$;

-- ---------------------------------------------------------------------------
-- 11. Production Costs CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcropcost_list(p_farmid TEXT, p_cycleid INT)
RETURNS SETOF GenericProductionCosts LANGUAGE sql STABLE AS $$
    SELECT * FROM GenericProductionCosts
    WHERE FarmId = p_farmid AND GenericProductionCycleId = p_cycleid AND Status = 'Active'
    ORDER BY CostDate DESC NULLS LAST, GenericProductionCostId DESC;
$$;

CREATE OR REPLACE FUNCTION spcropcost_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericProductionCosts SET
            Description = p_data->>'description',
            CostCategory = p_data->>'costCategory',
            CostAmount = COALESCE((p_data->>'costAmount')::numeric, 0),
            AllocatedAmount = COALESCE((p_data->>'allocatedAmount')::numeric, 0),
            AllocationMethod = COALESCE(p_data->>'allocationMethod', 'Direct'),
            AllocationPercent = (p_data->>'allocationPercent')::numeric,
            CostDate = (p_data->>'costDate')::date,
            ProductionPeriodStart = (p_data->>'productionPeriodStart')::date,
            ProductionPeriodEnd = (p_data->>'productionPeriodEnd')::date,
            UpdatedAt = NOW()
        WHERE GenericProductionCostId = p_id AND FarmId = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO GenericProductionCosts (
            FarmId, GenericProductionCycleId, SourceType, SourceId, SourceLineId,
            Description, CostCategory, CostAmount, AllocatedAmount,
            AllocationMethod, AllocationPercent, CostDate,
            ProductionPeriodStart, ProductionPeriodEnd, CreatedBy
        ) VALUES (
            p_farmid, (p_data->>'genericProductionCycleId')::int,
            COALESCE(p_data->>'sourceType', 'Manual'), (p_data->>'sourceId')::int, (p_data->>'sourceLineId')::int,
            p_data->>'description', p_data->>'costCategory',
            COALESCE((p_data->>'costAmount')::numeric, 0), COALESCE((p_data->>'allocatedAmount')::numeric, 0),
            COALESCE(p_data->>'allocationMethod', 'Direct'), (p_data->>'allocationPercent')::numeric,
            (p_data->>'costDate')::date,
            (p_data->>'productionPeriodStart')::date, (p_data->>'productionPeriodEnd')::date, p_by
        ) RETURNING GenericProductionCostId INTO v_id;
        -- Update cycle actual cost
        UPDATE GenericProductionCycles SET
            ActualTotalCost = COALESCE((SELECT SUM(AllocatedAmount) FROM GenericProductionCosts WHERE GenericProductionCycleId = (p_data->>'genericProductionCycleId')::int AND Status = 'Active'), 0),
            UpdatedAt = NOW()
        WHERE GenericProductionCycleId = (p_data->>'genericProductionCycleId')::int AND FarmId = p_farmid;
        RETURN v_id;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 12. Production Materials CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcropmaterial_list(p_farmid TEXT, p_cycleid INT)
RETURNS TABLE(
    GenericProductionMaterialId INT, FarmId TEXT, GenericProductionCycleId INT,
    GenericProductId INT, ProductName VARCHAR,
    GenericProjectId INT, Quantity NUMERIC, Unit VARCHAR, UnitFactor NUMERIC,
    AcquisitionCost NUMERIC, PreviouslyExpensedAmount NUMERIC, DeferredAmount NUMERIC,
    UsageDate DATE, Purpose VARCHAR, Notes TEXT,
    Status VARCHAR, ApprovedBy TEXT, ApprovedAt TIMESTAMPTZ,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT m.GenericProductionMaterialId, m.FarmId, m.GenericProductionCycleId,
           m.GenericProductId, p.ProductName,
           m.GenericProjectId, m.Quantity, m.Unit, m.UnitFactor,
           m.AcquisitionCost, m.PreviouslyExpensedAmount, m.DeferredAmount,
           m.UsageDate, m.Purpose, m.Notes,
           m.Status, m.ApprovedBy, m.ApprovedAt,
           m.CreatedBy, m.CreatedAt, m.UpdatedAt
    FROM GenericProductionMaterials m
    LEFT JOIN GenericProducts p ON p.GenericProductId = m.GenericProductId AND p.FarmId = m.FarmId
    WHERE m.FarmId = p_farmid AND m.GenericProductionCycleId = p_cycleid
    ORDER BY m.UsageDate DESC NULLS LAST, m.GenericProductionMaterialId DESC;
$$;

CREATE OR REPLACE FUNCTION spcropmaterial_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericProductionMaterials SET
            GenericProductId = COALESCE((p_data->>'genericProductId')::int, GenericProductId),
            Quantity = COALESCE((p_data->>'quantity')::numeric, Quantity),
            Unit = COALESCE(p_data->>'unit', Unit),
            UnitFactor = COALESCE((p_data->>'unitFactor')::numeric, 1),
            UsageDate = (p_data->>'usageDate')::date,
            Purpose = p_data->>'purpose',
            Notes = p_data->>'notes',
            UpdatedAt = NOW()
        WHERE GenericProductionMaterialId = p_id AND FarmId = p_farmid;
        RETURN p_id;
    ELSE
        INSERT INTO GenericProductionMaterials (
            FarmId, GenericProductionCycleId, GenericProductId, GenericProjectId,
            Quantity, Unit, UnitFactor, UsageDate, Purpose, Notes, CreatedBy
        ) VALUES (
            p_farmid, (p_data->>'genericProductionCycleId')::int,
            (p_data->>'genericProductId')::int, (p_data->>'genericProjectId')::int,
            COALESCE((p_data->>'quantity')::numeric, 0),
            COALESCE(p_data->>'unit', 'kg'), COALESCE((p_data->>'unitFactor')::numeric, 1),
            (p_data->>'usageDate')::date, p_data->>'purpose', p_data->>'notes', p_by
        ) RETURNING GenericProductionMaterialId INTO v_id;
        RETURN v_id;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 13. Production Overview Dashboard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcrop_dashboard(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        'activeCycles', (SELECT COUNT(*) FROM GenericProductionCycles WHERE FarmId = p_farmid AND Status IN ('Active', 'Harvesting', 'ReadyForHarvest')),
        'draftCycles', (SELECT COUNT(*) FROM GenericProductionCycles WHERE FarmId = p_farmid AND Status = 'Draft'),
        'completedCycles', (SELECT COUNT(*) FROM GenericProductionCycles WHERE FarmId = p_farmid AND Status IN ('HarvestCompleted', 'Finalized')),
        'totalProductionCost', COALESCE((SELECT SUM(AllocatedAmount) FROM GenericProductionCosts WHERE FarmId = p_farmid AND Status = 'Active'), 0),
        'totalHarvested', COALESCE((SELECT SUM(h.Quantity) FROM GenericProduceHarvestLog h WHERE h.FarmId = p_farmid AND h.GenericProductionCycleId IS NOT NULL), 0),
        'cyclesRequiringReconciliation', (SELECT COUNT(*) FROM GenericProductionCycles WHERE FarmId = p_farmid AND Status = 'ReconciliationRequired'),
        'unclassifiedCosts', COALESCE((SELECT SUM(Amount) FROM GenericExpenses WHERE FarmId = p_farmid AND GenericProductionCycleId IS NULL AND ProductionCostClassification = 'RequiresClassification' AND Status = 'Approved'), 0)
    ) INTO v_result;
    RETURN v_result;
END $$;

-- ---------------------------------------------------------------------------
-- 14. Update module settings GET to include new column
-- ---------------------------------------------------------------------------
-- The existing spgenericmodulesettings_get reads SELECT * so it already
-- picks up the new column automatically. No change needed.
