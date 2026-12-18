-- =============================================================================
-- 648  Partial Order Assignment + Committed/Uncommitted Vehicle Stock
--
-- §32: Partial assignment — assign subset of order qty to a delivery run
-- §39-40: Track committed (order) vs uncommitted (direct sales) vehicle stock
-- §52: Direct sales stock sheet data
-- §65: Stock release on order cancellation after loading
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add partial assignment support to delivery assignment items
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericdeliveryassignmentitems' AND column_name = 'orderedquantity') THEN
        ALTER TABLE GenericDeliveryAssignmentItems ADD COLUMN OrderedQuantity DECIMAL(14,4) DEFAULT 0;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Enhanced assign — supports partial quantities
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericdeliveryassignment_assignpartial(text, int, int, jsonb, text);

CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_assignpartial(
    p_farmid TEXT, p_loadingid INT, p_orderid INT,
    p_items JSONB,  -- [{genericProductId, assignQuantity}] — if null, assign all remaining
    p_assignedby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_assignid INT;
    v_deliverytype VARCHAR;
BEGIN
    -- Get current delivery type
    SELECT DeliveryType INTO v_deliverytype FROM GenericVehicleLoadings
    WHERE GenericVehicleLoadingId = p_loadingid AND lower(FarmId) = lower(p_farmid);

    IF v_deliverytype IS NULL THEN
        RAISE EXCEPTION 'Vehicle loading not found.' USING ERRCODE = 'P0001';
    END IF;

    -- Upgrade to Mixed if needed
    IF v_deliverytype = 'DirectSales' THEN
        UPDATE GenericVehicleLoadings SET DeliveryType = 'Mixed'
        WHERE GenericVehicleLoadingId = p_loadingid AND lower(FarmId) = lower(p_farmid);
    END IF;

    -- Create assignment header
    INSERT INTO GenericDeliveryAssignments (
        FarmId, GenericVehicleLoadingId, GenericCustomerOrderId,
        DeliveryAddress, ContactPerson, ContactPhone,
        DeliveryInstructions, PlannedOrderValue, AssignedBy
    )
    SELECT p_farmid, p_loadingid, o.GenericCustomerOrderId,
           o.DeliveryAddress, o.ContactPerson, o.ContactPhone,
           o.DeliveryInstructions, 0, p_assignedby
    FROM GenericCustomerOrders o
    WHERE o.GenericCustomerOrderId = p_orderid AND lower(o.FarmId) = lower(p_farmid)
      AND o.OrderStatus IN ('Confirmed', 'Processing', 'ReadyToLoad', 'PartiallyFulfilled')
    RETURNING GenericDeliveryAssignmentId INTO v_assignid;

    IF v_assignid IS NULL THEN
        RAISE EXCEPTION 'Order not eligible for assignment.' USING ERRCODE = 'P0001';
    END IF;

    -- Insert assignment items with partial quantities
    IF p_items IS NOT NULL AND jsonb_array_length(p_items) > 0 THEN
        -- Partial: use specified quantities
        INSERT INTO GenericDeliveryAssignmentItems (
            GenericDeliveryAssignmentId, FarmId, GenericProductId, GenericServiceId,
            ProductName, OrderedQuantity, AssignedQuantity, UnitPrice, GenericProjectId
        )
        SELECT v_assignid, p_farmid, oi.GenericProductId, oi.GenericServiceId,
               COALESCE(oi.Description, p.ProductName),
               oi.OrderedQuantity,
               LEAST((pi."assignQuantity")::numeric, GREATEST(oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity, 0)),
               oi.AgreedUnitPrice, oi.GenericProjectId
        FROM jsonb_to_recordset(p_items) AS pi("genericProductId" int, "assignQuantity" numeric)
        JOIN GenericCustomerOrderItems oi ON oi.GenericProductId = (pi."genericProductId")::int
            AND oi.GenericCustomerOrderId = p_orderid AND lower(oi.FarmId) = lower(p_farmid)
        LEFT JOIN GenericProducts p ON p.GenericProductId = oi.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
        WHERE (pi."assignQuantity")::numeric > 0;
    ELSE
        -- Full: assign all remaining quantities
        INSERT INTO GenericDeliveryAssignmentItems (
            GenericDeliveryAssignmentId, FarmId, GenericProductId, GenericServiceId,
            ProductName, OrderedQuantity, AssignedQuantity, UnitPrice, GenericProjectId
        )
        SELECT v_assignid, p_farmid, oi.GenericProductId, oi.GenericServiceId,
               COALESCE(oi.Description, p.ProductName, s.ServiceName),
               oi.OrderedQuantity,
               GREATEST(oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity, 0),
               oi.AgreedUnitPrice, oi.GenericProjectId
        FROM GenericCustomerOrderItems oi
        LEFT JOIN GenericProducts p ON p.GenericProductId = oi.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
        LEFT JOIN GenericServices s ON s.GenericServiceId = oi.GenericServiceId AND lower(s.FarmId) = lower(p_farmid)
        WHERE oi.GenericCustomerOrderId = p_orderid AND lower(oi.FarmId) = lower(p_farmid)
          AND (oi.OrderedQuantity - oi.FulfilledQuantity - oi.CancelledQuantity) > 0;
    END IF;

    -- Update planned order value
    UPDATE GenericDeliveryAssignments SET
        PlannedOrderValue = COALESCE((SELECT SUM(dai.AssignedQuantity * dai.UnitPrice)
            FROM GenericDeliveryAssignmentItems dai WHERE dai.GenericDeliveryAssignmentId = v_assignid), 0)
    WHERE GenericDeliveryAssignmentId = v_assignid;

    -- Update order item assigned quantities
    UPDATE GenericCustomerOrderItems oi
    SET AssignedQuantity = oi.AssignedQuantity + dai.AssignedQuantity
    FROM GenericDeliveryAssignmentItems dai
    WHERE dai.GenericDeliveryAssignmentId = v_assignid
      AND oi.GenericCustomerOrderId = p_orderid
      AND lower(oi.FarmId) = lower(p_farmid)
      AND oi.GenericProductId = dai.GenericProductId;

    -- Update order status
    UPDATE GenericCustomerOrders SET OrderStatus = 'ReadyToLoad',
        GenericVehicleLoadingId = p_loadingid, UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_orderid AND lower(FarmId) = lower(p_farmid);

    -- Convert warehouse reservations to delivery commitments
    UPDATE GenericInventoryReservations SET Status = 'Converted', ConvertedAt = NOW()
    WHERE GenericCustomerOrderId = p_orderid AND lower(FarmId) = lower(p_farmid) AND Status = 'Active';

    RETURN v_assignid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Committed vs Uncommitted vehicle stock view
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericdelivery_vehiclestockbreakdown(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(
    GenericProductId INT, ProductName VARCHAR,
    TotalLoaded DECIMAL,
    CommittedToOrders DECIMAL,
    AvailableForDirectSales DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT li.GenericProductId,
           COALESCE(p.ProductName, 'Product #' || li.GenericProductId),
           SUM(li.QuantityLoaded),
           COALESCE((SELECT SUM(dai.AssignedQuantity)
                     FROM GenericDeliveryAssignmentItems dai
                     JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = dai.GenericDeliveryAssignmentId
                     WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
                       AND da.AssignmentStatus NOT IN ('Cancelled')
                       AND dai.GenericProductId = li.GenericProductId), 0),
           SUM(li.QuantityLoaded) - COALESCE((SELECT SUM(dai.AssignedQuantity)
                     FROM GenericDeliveryAssignmentItems dai
                     JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = dai.GenericDeliveryAssignmentId
                     WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
                       AND da.AssignmentStatus NOT IN ('Cancelled')
                       AND dai.GenericProductId = li.GenericProductId), 0)
    FROM GenericVehicleLoadingItems li
    LEFT JOIN GenericProducts p ON p.GenericProductId = li.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
    WHERE li.GenericVehicleLoadingId = p_loadingid
    GROUP BY li.GenericProductId, p.ProductName
    ORDER BY p.ProductName;
$$;

-- ---------------------------------------------------------------------------
-- 4. Cancel assignment (release stock back)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_cancel(
    p_farmid TEXT, p_assignmentid INT, p_cancelledby TEXT, p_releasetodirectsales BOOLEAN DEFAULT FALSE
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_assignment RECORD;
BEGIN
    SELECT * INTO v_assignment FROM GenericDeliveryAssignments
    WHERE GenericDeliveryAssignmentId = p_assignmentid AND lower(FarmId) = lower(p_farmid);

    IF v_assignment IS NULL THEN
        RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001';
    END IF;

    -- Mark assignment as cancelled
    UPDATE GenericDeliveryAssignments SET AssignmentStatus = 'Cancelled'
    WHERE GenericDeliveryAssignmentId = p_assignmentid;

    -- Reverse assigned quantities on order items
    UPDATE GenericCustomerOrderItems oi
    SET AssignedQuantity = GREATEST(oi.AssignedQuantity - dai.AssignedQuantity, 0)
    FROM GenericDeliveryAssignmentItems dai
    WHERE dai.GenericDeliveryAssignmentId = p_assignmentid
      AND oi.GenericCustomerOrderId = v_assignment.GenericCustomerOrderId
      AND lower(oi.FarmId) = lower(p_farmid)
      AND oi.GenericProductId = dai.GenericProductId;

    -- If not releasing to direct sales, the stock remains committed
    -- The order can be re-assigned to another delivery run
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Direct sales stock sheet data
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericdelivery_directsalessheet(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(
    GenericProductId INT, ProductName VARCHAR,
    AvailableQuantity DECIMAL, UnitPrice DECIMAL,
    ExpectedValue DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT vs.GenericProductId, vs.ProductName,
           vs.AvailableForDirectSales,
           COALESCE((SELECT MAX(li.UnitPrice) FROM GenericVehicleLoadingItems li
                     WHERE li.GenericVehicleLoadingId = p_loadingid AND li.GenericProductId = vs.GenericProductId), 0),
           vs.AvailableForDirectSales * COALESCE((SELECT MAX(li.UnitPrice) FROM GenericVehicleLoadingItems li
                     WHERE li.GenericVehicleLoadingId = p_loadingid AND li.GenericProductId = vs.GenericProductId), 0)
    FROM fngenericdelivery_vehiclestockbreakdown(p_farmid, p_loadingid) vs
    WHERE vs.AvailableForDirectSales > 0
    ORDER BY vs.ProductName;
$$;
