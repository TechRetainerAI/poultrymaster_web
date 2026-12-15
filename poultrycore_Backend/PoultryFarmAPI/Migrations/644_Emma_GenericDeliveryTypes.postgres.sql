-- =============================================================================
-- 644  Generic Delivery Types + Order-Based Loading
--
-- Adds:
--   GenericVehicleLoadings.DeliveryType  — DirectSales | CustomerOrder | Mixed
--   GenericDeliveryAssignments           — link orders to delivery runs
--   GenericDeliveryAssignmentItems       — per-product assignment quantities
--   SPs for assignment CRUD, auto-aggregate loading, delivery type management
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add DeliveryType to GenericVehicleLoadings
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericvehicleloadings' AND column_name = 'deliverytype') THEN
        ALTER TABLE GenericVehicleLoadings
            ADD COLUMN DeliveryType VARCHAR(20) DEFAULT 'DirectSales'; -- DirectSales, CustomerOrder, Mixed
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. GenericDeliveryAssignments (order → delivery run link)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDeliveryAssignments (
    GenericDeliveryAssignmentId SERIAL PRIMARY KEY,
    FarmId                      TEXT NOT NULL,
    GenericVehicleLoadingId     INT NOT NULL REFERENCES GenericVehicleLoadings(GenericVehicleLoadingId),
    GenericCustomerOrderId     INT NOT NULL REFERENCES GenericCustomerOrders(GenericCustomerOrderId),
    -- Delivery info
    DeliverySequence           INT DEFAULT 0,
    DeliveryAddress            VARCHAR(500),
    ContactPerson              VARCHAR(200),
    ContactPhone               VARCHAR(50),
    DeliveryInstructions       VARCHAR(1000),
    -- Status
    AssignmentStatus           VARCHAR(30) DEFAULT 'Assigned', -- Assigned,Loaded,OutForDelivery,Delivered,PartiallyDelivered,Failed,Cancelled
    DeliveryOutcome            VARCHAR(30),  -- Full,Partial,Refused,Unavailable,Rescheduled,Damaged
    FailureReason              VARCHAR(500),
    -- Proof of delivery
    ActualDeliveryDate         TIMESTAMPTZ,
    RecipientName              VARCHAR(200),
    RecipientContact           VARCHAR(100),
    DriverNotes                VARCHAR(500),
    -- Financials
    PlannedOrderValue          DECIMAL(14,2) DEFAULT 0,
    ActualDeliveredValue       DECIMAL(14,2) DEFAULT 0,
    CustomerPaymentAmount      DECIMAL(14,2) DEFAULT 0,
    PaymentMethod              VARCHAR(30),
    -- Link to generated sale
    GeneratedSaleId            INT,
    -- Meta
    AssignedBy                 TEXT,
    AssignedAt                 TIMESTAMPTZ DEFAULT NOW(),
    FulfilledBy                TEXT,
    FulfilledAt                TIMESTAMPTZ,
    CreatedAt                  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_genericdeliveryassignments_loading ON GenericDeliveryAssignments(GenericVehicleLoadingId);
CREATE INDEX IF NOT EXISTS ix_genericdeliveryassignments_order ON GenericDeliveryAssignments(GenericCustomerOrderId);

-- ---------------------------------------------------------------------------
-- 3. GenericDeliveryAssignmentItems (per-product quantities per assignment)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDeliveryAssignmentItems (
    GenericDeliveryAssignmentItemId SERIAL PRIMARY KEY,
    GenericDeliveryAssignmentId INT NOT NULL REFERENCES GenericDeliveryAssignments(GenericDeliveryAssignmentId) ON DELETE CASCADE,
    FarmId                      TEXT NOT NULL,
    GenericProductId            INT,
    GenericServiceId            INT,
    ProductName                 VARCHAR(200),
    AssignedQuantity            DECIMAL(14,4) DEFAULT 0,
    LoadedQuantity              DECIMAL(14,4) DEFAULT 0,
    DeliveredQuantity           DECIMAL(14,4) DEFAULT 0,
    ReturnedQuantity            DECIMAL(14,4) DEFAULT 0,
    DamagedQuantity             DECIMAL(14,4) DEFAULT 0,
    UnitPrice                   DECIMAL(14,4) DEFAULT 0,
    GenericProjectId            INT,
    Notes                       VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS ix_genericdeliveryassignmentitems_assignment ON GenericDeliveryAssignmentItems(GenericDeliveryAssignmentId);

-- =============================================================================
-- STORED PROCEDURES
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Assign customer orders to a delivery run
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_assign(
    p_farmid TEXT, p_loadingid INT, p_orderids INT[], p_assignedby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_orderid INT;
    v_assignid INT;
    v_count INT := 0;
    v_deliverytype VARCHAR;
BEGIN
    -- Get current delivery type
    SELECT DeliveryType INTO v_deliverytype FROM GenericVehicleLoadings
    WHERE GenericVehicleLoadingId = p_loadingid AND lower(FarmId) = lower(p_farmid);

    IF v_deliverytype IS NULL THEN
        RAISE EXCEPTION 'Vehicle loading not found.' USING ERRCODE = 'P0001';
    END IF;

    -- If currently DirectSales and we're adding orders, upgrade to Mixed
    IF v_deliverytype = 'DirectSales' THEN
        UPDATE GenericVehicleLoadings SET DeliveryType = 'Mixed'
        WHERE GenericVehicleLoadingId = p_loadingid AND lower(FarmId) = lower(p_farmid);
    END IF;

    FOREACH v_orderid IN ARRAY p_orderids LOOP
        -- Skip if already assigned to this loading
        IF EXISTS (SELECT 1 FROM GenericDeliveryAssignments
            WHERE GenericVehicleLoadingId = p_loadingid AND GenericCustomerOrderId = v_orderid
            AND AssignmentStatus NOT IN ('Cancelled')) THEN
            CONTINUE;
        END IF;

        -- Create assignment header
        INSERT INTO GenericDeliveryAssignments (
            FarmId, GenericVehicleLoadingId, GenericCustomerOrderId,
            DeliverySequence, DeliveryAddress, ContactPerson, ContactPhone,
            DeliveryInstructions, PlannedOrderValue, AssignedBy
        )
        SELECT p_farmid, p_loadingid, o.GenericCustomerOrderId,
               v_count + 1,
               o.DeliveryAddress, o.ContactPerson, o.ContactPhone,
               o.DeliveryInstructions, o.TotalAmount, p_assignedby
        FROM GenericCustomerOrders o
        WHERE o.GenericCustomerOrderId = v_orderid AND lower(o.FarmId) = lower(p_farmid)
          AND o.OrderStatus IN ('Confirmed', 'Processing', 'ReadyToLoad')
        RETURNING GenericDeliveryAssignmentId INTO v_assignid;

        IF v_assignid IS NOT NULL THEN
            -- Create assignment items from order items (remaining unfulfilled quantities)
            INSERT INTO GenericDeliveryAssignmentItems (
                GenericDeliveryAssignmentId, FarmId, GenericProductId, GenericServiceId,
                ProductName, AssignedQuantity, UnitPrice, GenericProjectId
            )
            SELECT v_assignid, p_farmid, oi.GenericProductId, oi.GenericServiceId,
                   COALESCE(oi.Description, p.ProductName, s.ServiceName),
                   GREATEST(oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity, 0),
                   oi.AgreedUnitPrice, oi.GenericProjectId
            FROM GenericCustomerOrderItems oi
            LEFT JOIN GenericProducts p ON p.GenericProductId = oi.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
            LEFT JOIN GenericServices s ON s.GenericServiceId = oi.GenericServiceId AND lower(s.FarmId) = lower(p_farmid)
            WHERE oi.GenericCustomerOrderId = v_orderid AND lower(oi.FarmId) = lower(p_farmid)
              AND (oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity) > 0;

            -- Update order status
            UPDATE GenericCustomerOrders SET OrderStatus = 'ReadyToLoad',
                GenericVehicleLoadingId = p_loadingid, UpdatedAt = NOW()
            WHERE GenericCustomerOrderId = v_orderid AND lower(FarmId) = lower(p_farmid);

            -- Update order item assigned quantities
            UPDATE GenericCustomerOrderItems oi
            SET AssignedQuantity = AssignedQuantity + dai.AssignedQuantity
            FROM GenericDeliveryAssignmentItems dai
            JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = dai.GenericDeliveryAssignmentId
            WHERE da.GenericDeliveryAssignmentId = v_assignid
              AND oi.GenericCustomerOrderId = v_orderid
              AND lower(oi.FarmId) = lower(p_farmid)
              AND oi.GenericProductId = dai.GenericProductId;

            v_count := v_count + 1;
        END IF;
    END LOOP;

    RETURN v_count;
END;
$$;

-- ---------------------------------------------------------------------------
-- Get assignments for a delivery run
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_getbyloading(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(
    GenericDeliveryAssignmentId INT, FarmId TEXT,
    GenericVehicleLoadingId INT, GenericCustomerOrderId INT,
    DeliverySequence INT, DeliveryAddress VARCHAR,
    ContactPerson VARCHAR, ContactPhone VARCHAR, DeliveryInstructions VARCHAR,
    AssignmentStatus VARCHAR, DeliveryOutcome VARCHAR, FailureReason VARCHAR,
    PlannedOrderValue DECIMAL, ActualDeliveredValue DECIMAL,
    CustomerPaymentAmount DECIMAL, PaymentMethod VARCHAR,
    GeneratedSaleId INT,
    CustomerName VARCHAR, OrderReference VARCHAR,
    AssignedBy TEXT, AssignedAt TIMESTAMPTZ,
    ItemCount BIGINT, TotalAssignedQuantity DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT da.GenericDeliveryAssignmentId, da.FarmId,
           da.GenericVehicleLoadingId, da.GenericCustomerOrderId,
           da.DeliverySequence, da.DeliveryAddress,
           da.ContactPerson, da.ContactPhone, da.DeliveryInstructions,
           da.AssignmentStatus, da.DeliveryOutcome, da.FailureReason,
           da.PlannedOrderValue, da.ActualDeliveredValue,
           da.CustomerPaymentAmount, da.PaymentMethod,
           da.GeneratedSaleId,
           COALESCE(o.CustomerName, c.CustomerName),
           o.OrderReference,
           da.AssignedBy, da.AssignedAt,
           (SELECT COUNT(*) FROM GenericDeliveryAssignmentItems i WHERE i.GenericDeliveryAssignmentId = da.GenericDeliveryAssignmentId),
           (SELECT COALESCE(SUM(i.AssignedQuantity), 0) FROM GenericDeliveryAssignmentItems i WHERE i.GenericDeliveryAssignmentId = da.GenericDeliveryAssignmentId)
    FROM GenericDeliveryAssignments da
    JOIN GenericCustomerOrders o ON o.GenericCustomerOrderId = da.GenericCustomerOrderId
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
    ORDER BY da.DeliverySequence, da.GenericDeliveryAssignmentId;
$$;

-- ---------------------------------------------------------------------------
-- Get assignment items
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_getitems(p_farmid TEXT, p_assignmentid INT)
RETURNS TABLE(
    GenericDeliveryAssignmentItemId INT, GenericDeliveryAssignmentId INT,
    GenericProductId INT, GenericServiceId INT, ProductName VARCHAR,
    AssignedQuantity DECIMAL, LoadedQuantity DECIMAL,
    DeliveredQuantity DECIMAL, ReturnedQuantity DECIMAL, DamagedQuantity DECIMAL,
    UnitPrice DECIMAL, GenericProjectId INT, Notes VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericDeliveryAssignmentItemId, i.GenericDeliveryAssignmentId,
           i.GenericProductId, i.GenericServiceId,
           COALESCE(i.ProductName, p.ProductName),
           i.AssignedQuantity, i.LoadedQuantity,
           i.DeliveredQuantity, i.ReturnedQuantity, i.DamagedQuantity,
           i.UnitPrice, i.GenericProjectId, i.Notes
    FROM GenericDeliveryAssignmentItems i
    LEFT JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(i.FarmId)
    WHERE i.GenericDeliveryAssignmentId = p_assignmentid AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericDeliveryAssignmentItemId;
$$;

-- ---------------------------------------------------------------------------
-- Auto-aggregate loading requirements from assigned orders
-- Returns consolidated product quantities needed for the delivery run
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericdelivery_aggregateorderstock(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(
    GenericProductId INT, ProductName VARCHAR,
    TotalAssigned DECIMAL, CustomerCount BIGINT,
    UnitPrice DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericProductId,
           COALESCE(i.ProductName, p.ProductName),
           SUM(i.AssignedQuantity),
           COUNT(DISTINCT da.GenericCustomerOrderId),
           MAX(i.UnitPrice)
    FROM GenericDeliveryAssignmentItems i
    JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = i.GenericDeliveryAssignmentId
    LEFT JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
    WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
      AND da.AssignmentStatus NOT IN ('Cancelled')
      AND i.GenericProductId IS NOT NULL
    GROUP BY i.GenericProductId, COALESCE(i.ProductName, p.ProductName)
    ORDER BY COALESCE(i.ProductName, p.ProductName);
$$;

-- ---------------------------------------------------------------------------
-- Record fulfillment for a delivery assignment
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_fulfill(
    p_farmid TEXT, p_assignmentid INT,
    p_outcome VARCHAR,  -- Full, Partial, Refused, Unavailable, Rescheduled, Damaged
    p_recipientname VARCHAR, p_recipientcontact VARCHAR,
    p_drivernotes VARCHAR, p_fulfilledby TEXT,
    p_items JSONB  -- [{genericDeliveryAssignmentItemId, deliveredQuantity, returnedQuantity, damagedQuantity}]
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_assignment RECORD;
    v_total_delivered DECIMAL := 0;
    v_status VARCHAR;
BEGIN
    SELECT * INTO v_assignment FROM GenericDeliveryAssignments
    WHERE GenericDeliveryAssignmentId = p_assignmentid AND lower(FarmId) = lower(p_farmid);

    IF v_assignment IS NULL THEN
        RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001';
    END IF;

    -- Update item quantities
    UPDATE GenericDeliveryAssignmentItems dai
    SET DeliveredQuantity = COALESCE((it."deliveredQuantity")::numeric, 0),
        ReturnedQuantity = COALESCE((it."returnedQuantity")::numeric, 0),
        DamagedQuantity = COALESCE((it."damagedQuantity")::numeric, 0)
    FROM jsonb_to_recordset(p_items) AS it(
        "genericDeliveryAssignmentItemId" int,
        "deliveredQuantity" numeric, "returnedQuantity" numeric, "damagedQuantity" numeric
    )
    WHERE dai.GenericDeliveryAssignmentItemId = (it."genericDeliveryAssignmentItemId")::int
      AND dai.GenericDeliveryAssignmentId = p_assignmentid;

    -- Calculate delivered value
    SELECT COALESCE(SUM(dai.DeliveredQuantity * dai.UnitPrice), 0) INTO v_total_delivered
    FROM GenericDeliveryAssignmentItems dai WHERE dai.GenericDeliveryAssignmentId = p_assignmentid;

    -- Determine status
    v_status := CASE
        WHEN p_outcome IN ('Refused', 'Unavailable') THEN 'Failed'
        WHEN p_outcome = 'Rescheduled' THEN 'Assigned'
        WHEN p_outcome = 'Full' THEN 'Delivered'
        ELSE 'PartiallyDelivered'
    END;

    -- Update assignment
    UPDATE GenericDeliveryAssignments SET
        AssignmentStatus = v_status,
        DeliveryOutcome = p_outcome,
        ActualDeliveredValue = v_total_delivered,
        ActualDeliveryDate = NOW(),
        RecipientName = p_recipientname,
        RecipientContact = p_recipientcontact,
        DriverNotes = p_drivernotes,
        FulfilledBy = p_fulfilledby,
        FulfilledAt = NOW()
    WHERE GenericDeliveryAssignmentId = p_assignmentid AND lower(FarmId) = lower(p_farmid);

    -- Update order fulfillment quantities
    UPDATE GenericCustomerOrderItems oi
    SET FulfilledQuantity = FulfilledQuantity + dai.DeliveredQuantity
    FROM GenericDeliveryAssignmentItems dai
    JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = dai.GenericDeliveryAssignmentId
    WHERE da.GenericDeliveryAssignmentId = p_assignmentid
      AND oi.GenericCustomerOrderId = v_assignment.GenericCustomerOrderId
      AND lower(oi.FarmId) = lower(p_farmid)
      AND oi.GenericProductId = dai.GenericProductId
      AND dai.DeliveredQuantity > 0;

    -- Update order status based on total fulfillment
    UPDATE GenericCustomerOrders o
    SET OrderStatus = CASE
        WHEN (SELECT SUM(oi.FulfilledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
             >= (SELECT SUM(oi.OrderedQuantity - oi.CancelledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
        THEN 'Fulfilled'
        WHEN (SELECT SUM(oi.FulfilledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId) > 0
        THEN 'PartiallyFulfilled'
        ELSE o.OrderStatus
    END,
    FulfillmentStatus = CASE
        WHEN (SELECT SUM(oi.FulfilledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
             >= (SELECT SUM(oi.OrderedQuantity - oi.CancelledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
        THEN 'Fulfilled'
        WHEN (SELECT SUM(oi.FulfilledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId) > 0
        THEN 'PartiallyFulfilled'
        ELSE o.FulfillmentStatus
    END,
    FulfilledAt = CASE
        WHEN (SELECT SUM(oi.FulfilledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
             >= (SELECT SUM(oi.OrderedQuantity - oi.CancelledQuantity) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
        THEN NOW()
        ELSE o.FulfilledAt
    END,
    UpdatedAt = NOW()
    WHERE o.GenericCustomerOrderId = v_assignment.GenericCustomerOrderId AND lower(o.FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- Get eligible orders for assignment (Confirmed/Processing/ReadyToLoad with remaining qty)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_eligibleorders(p_farmid TEXT)
RETURNS TABLE(
    GenericCustomerOrderId INT, CustomerName VARCHAR, OrderReference VARCHAR,
    DeliveryAddress VARCHAR, ContactPerson VARCHAR, ContactPhone VARCHAR,
    RequestedDeliveryDate DATE, TotalAmount DECIMAL, AdvancePaymentAmount DECIMAL,
    OrderStatus VARCHAR, FulfillmentStatus VARCHAR,
    ItemCount BIGINT, RemainingQuantity DECIMAL,
    ExistingLoadingId INT
) LANGUAGE sql STABLE AS $$
    SELECT o.GenericCustomerOrderId,
           COALESCE(o.CustomerName, c.CustomerName),
           o.OrderReference, o.DeliveryAddress, o.ContactPerson, o.ContactPhone,
           o.RequestedDeliveryDate, o.TotalAmount, o.AdvancePaymentAmount,
           o.OrderStatus, o.FulfillmentStatus,
           (SELECT COUNT(*) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId
            AND (oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity) > 0),
           (SELECT COALESCE(SUM(GREATEST(oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity, 0)), 0)
            FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId),
           o.GenericVehicleLoadingId
    FROM GenericCustomerOrders o
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND o.OrderStatus IN ('Confirmed', 'Processing', 'ReadyToLoad', 'PartiallyFulfilled')
      AND (SELECT COALESCE(SUM(GREATEST(oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity, 0)), 0)
           FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId) > 0
    ORDER BY o.RequestedDeliveryDate NULLS LAST, o.OrderDate;
$$;
