-- =============================================================================
-- 647  Inventory Reservations + Order Editing + Delivery Closure
--
-- 1. GenericInventoryReservations table — track reserved stock per order item
-- 2. Enhanced confirm SP — reserves stock on confirmation
-- 3. Cancel SP enhancement — releases reservations
-- 4. Order update SP — edit draft/confirmed orders
-- 5. Delivery run closure validation SP
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericInventoryReservations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericInventoryReservations (
    GenericInventoryReservationId SERIAL PRIMARY KEY,
    FarmId                       TEXT NOT NULL,
    GenericCustomerOrderId       INT NOT NULL REFERENCES GenericCustomerOrders(GenericCustomerOrderId),
    GenericCustomerOrderItemId   INT NOT NULL REFERENCES GenericCustomerOrderItems(GenericCustomerOrderItemId) ON DELETE CASCADE,
    GenericProductId             INT NOT NULL,
    ReservedQuantity             DECIMAL(14,4) NOT NULL DEFAULT 0,
    ReleasedQuantity             DECIMAL(14,4) DEFAULT 0,
    Status                       VARCHAR(20) DEFAULT 'Active',  -- Active, Released, Converted
    GenericProjectId             INT,
    ReservedAt                   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ReleasedAt                   TIMESTAMPTZ,
    ConvertedAt                  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericinventoryreservations_order ON GenericInventoryReservations(GenericCustomerOrderId);
CREATE INDEX IF NOT EXISTS ix_genericinventoryreservations_product ON GenericInventoryReservations(GenericProductId, FarmId);

-- ---------------------------------------------------------------------------
-- 2. Enhanced confirm — reserves available stock
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericcustomerorder_confirm(text, int, text);

CREATE OR REPLACE FUNCTION spgenericcustomerorder_confirm(p_farmid TEXT, p_id INT, p_confirmedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_order RECORD;
    v_item RECORD;
    v_available DECIMAL;
    v_to_reserve DECIMAL;
BEGIN
    SELECT * INTO v_order FROM GenericCustomerOrders
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid);

    IF v_order IS NULL THEN
        RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001';
    END IF;
    IF v_order.OrderStatus <> 'Draft' THEN
        RAISE EXCEPTION 'Only Draft orders can be confirmed.' USING ERRCODE = 'P0001';
    END IF;

    -- Update status
    UPDATE GenericCustomerOrders SET
        OrderStatus = 'Confirmed', ConfirmedBy = p_confirmedby, ConfirmedAt = NOW(), UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid);

    -- Reserve stock for each product item
    FOR v_item IN
        SELECT oi.* FROM GenericCustomerOrderItems oi
        WHERE oi.GenericCustomerOrderId = p_id AND lower(oi.FarmId) = lower(p_farmid)
          AND oi.ItemType = 'Product' AND oi.GenericProductId IS NOT NULL
          AND oi.OrderedQuantity > 0
    LOOP
        -- Check available stock (current - already reserved)
        SELECT COALESCE(p.CurrentStock, 0) -
               COALESCE((SELECT SUM(r.ReservedQuantity - r.ReleasedQuantity)
                FROM GenericInventoryReservations r
                WHERE r.GenericProductId = v_item.GenericProductId
                  AND lower(r.FarmId) = lower(p_farmid)
                  AND r.Status = 'Active'), 0)
        INTO v_available
        FROM GenericProducts p
        WHERE p.GenericProductId = v_item.GenericProductId AND lower(p.FarmId) = lower(p_farmid);

        -- Reserve what's available (partial reservation OK)
        v_to_reserve := LEAST(v_item.OrderedQuantity, GREATEST(v_available, 0));

        IF v_to_reserve > 0 THEN
            INSERT INTO GenericInventoryReservations (
                FarmId, GenericCustomerOrderId, GenericCustomerOrderItemId,
                GenericProductId, ReservedQuantity, GenericProjectId
            ) VALUES (
                p_farmid, p_id, v_item.GenericCustomerOrderItemId,
                v_item.GenericProductId, v_to_reserve, v_item.GenericProjectId
            );

            -- Update the order item reserved qty
            UPDATE GenericCustomerOrderItems SET ReservedQuantity = v_to_reserve
            WHERE GenericCustomerOrderItemId = v_item.GenericCustomerOrderItemId;
        END IF;
    END LOOP;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Enhanced cancel — releases reservations
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericcustomerorder_cancel(text, int, varchar, text);

CREATE OR REPLACE FUNCTION spgenericcustomerorder_cancel(p_farmid TEXT, p_id INT, p_reason VARCHAR, p_cancelledby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM GenericCustomerOrders WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND OrderStatus = 'Fulfilled') THEN
        RAISE EXCEPTION 'Cannot cancel a fulfilled order.' USING ERRCODE = 'P0001';
    END IF;

    -- Release all active reservations
    UPDATE GenericInventoryReservations SET
        Status = 'Released', ReleasedQuantity = ReservedQuantity, ReleasedAt = NOW()
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND Status = 'Active';

    UPDATE GenericCustomerOrders SET
        OrderStatus = 'Cancelled', FulfillmentStatus = 'Cancelled',
        CancelledReason = p_reason, CancelledBy = p_cancelledby, CancelledAt = NOW(), UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid);

    UPDATE GenericCustomerOrderItems SET
        CancelledQuantity = OrderedQuantity - FulfilledQuantity, ReservedQuantity = 0
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND FulfilledQuantity < OrderedQuantity;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Order update SP — edit draft/confirmed orders
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_update(
    p_farmid TEXT, p_id INT,
    p_genericcustomerid INT, p_orderreference VARCHAR, p_customerporeference VARCHAR,
    p_billingaddress VARCHAR, p_deliveryaddress VARCHAR,
    p_contactperson VARCHAR, p_contactphone VARCHAR,
    p_requesteddeliverydate DATE, p_fulfillmentmethod VARCHAR,
    p_deliveryinstructions VARCHAR, p_paymentterms VARCHAR,
    p_genericprojectid INT, p_specialinstructions VARCHAR, p_internalnotes VARCHAR,
    p_updatedby TEXT, p_items JSONB
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_order RECORD;
    v_subtotal DECIMAL := 0;
    v_tax DECIMAL := 0;
    v_discount DECIMAL := 0;
    v_customername VARCHAR;
BEGIN
    SELECT * INTO v_order FROM GenericCustomerOrders
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid);

    IF v_order IS NULL THEN
        RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001';
    END IF;
    IF v_order.OrderStatus NOT IN ('Draft', 'Confirmed') THEN
        RAISE EXCEPTION 'Only Draft or Confirmed orders can be edited.' USING ERRCODE = 'P0001';
    END IF;

    -- Get customer name
    SELECT c.CustomerName INTO v_customername FROM GenericCustomers c
    WHERE c.GenericCustomerId = p_genericcustomerid AND lower(c.FarmId) = lower(p_farmid);

    -- Calculate totals
    SELECT COALESCE(SUM((it."orderedQuantity")::numeric * (it."agreedUnitPrice")::numeric - COALESCE((it."discountAmount")::numeric, 0)), 0),
           COALESCE(SUM(COALESCE((it."taxAmount")::numeric, 0)), 0),
           COALESCE(SUM(COALESCE((it."discountAmount")::numeric, 0)), 0)
    INTO v_subtotal, v_tax, v_discount
    FROM jsonb_to_recordset(p_items) AS it(
        "itemType" text, "genericProductId" int, "genericServiceId" int, "description" text,
        "orderedQuantity" numeric, "salesUnit" text, "unitFactor" numeric,
        "agreedUnitPrice" numeric, "discountAmount" numeric, "taxRate" numeric, "taxAmount" numeric,
        "genericProjectId" int, "notes" text
    );

    -- Update header
    UPDATE GenericCustomerOrders SET
        GenericCustomerId = p_genericcustomerid, CustomerName = v_customername,
        OrderReference = p_orderreference, CustomerPOReference = p_customerporeference,
        BillingAddress = p_billingaddress, DeliveryAddress = p_deliveryaddress,
        ContactPerson = p_contactperson, ContactPhone = p_contactphone,
        RequestedDeliveryDate = p_requesteddeliverydate, FulfillmentMethod = p_fulfillmentmethod,
        DeliveryInstructions = p_deliveryinstructions, PaymentTerms = p_paymentterms,
        GenericProjectId = p_genericprojectid, SpecialInstructions = p_specialinstructions,
        InternalNotes = p_internalnotes,
        SubtotalAmount = v_subtotal, DiscountAmount = v_discount, TaxAmount = v_tax,
        TotalAmount = v_subtotal + v_tax, UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid);

    -- Release existing reservations if Confirmed (will re-reserve after)
    IF v_order.OrderStatus = 'Confirmed' THEN
        UPDATE GenericInventoryReservations SET
            Status = 'Released', ReleasedQuantity = ReservedQuantity, ReleasedAt = NOW()
        WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND Status = 'Active';
    END IF;

    -- Delete existing items (only unfulfilled)
    DELETE FROM GenericCustomerOrderItems
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND FulfilledQuantity = 0;

    -- Insert new items
    INSERT INTO GenericCustomerOrderItems (
        GenericCustomerOrderId, FarmId, ItemType, GenericProductId, GenericServiceId,
        Description, OrderedQuantity, SalesUnit, UnitFactor, AgreedUnitPrice,
        DiscountAmount, TaxRate, TaxAmount, GenericProjectId, Notes
    )
    SELECT p_id, p_farmid, COALESCE(it."itemType", 'Product'),
           (it."genericProductId")::int, (it."genericServiceId")::int,
           COALESCE(it."description", p.ProductName, s.ServiceName),
           (it."orderedQuantity")::numeric, it."salesUnit",
           COALESCE((it."unitFactor")::numeric, 1),
           (it."agreedUnitPrice")::numeric, COALESCE((it."discountAmount")::numeric, 0),
           COALESCE((it."taxRate")::numeric, 0), COALESCE((it."taxAmount")::numeric, 0),
           (it."genericProjectId")::int, it."notes"
    FROM jsonb_to_recordset(p_items) AS it(
        "itemType" text, "genericProductId" int, "genericServiceId" int, "description" text,
        "orderedQuantity" numeric, "salesUnit" text, "unitFactor" numeric,
        "agreedUnitPrice" numeric, "discountAmount" numeric, "taxRate" numeric, "taxAmount" numeric,
        "genericProjectId" int, "notes" text
    )
    LEFT JOIN GenericProducts p ON p.GenericProductId = (it."genericProductId")::int AND lower(p.FarmId) = lower(p_farmid)
    LEFT JOIN GenericServices s ON s.GenericServiceId = (it."genericServiceId")::int AND lower(s.FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Get reservations for a product (available stock check)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericinventory_availablestock(p_farmid TEXT, p_productid INT)
RETURNS TABLE(
    CurrentStock DECIMAL, TotalReserved DECIMAL, AvailableStock DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT p.CurrentStock,
           COALESCE((SELECT SUM(r.ReservedQuantity - r.ReleasedQuantity)
                     FROM GenericInventoryReservations r
                     WHERE r.GenericProductId = p_productid AND lower(r.FarmId) = lower(p_farmid)
                       AND r.Status = 'Active'), 0),
           p.CurrentStock - COALESCE((SELECT SUM(r.ReservedQuantity - r.ReleasedQuantity)
                     FROM GenericInventoryReservations r
                     WHERE r.GenericProductId = p_productid AND lower(r.FarmId) = lower(p_farmid)
                       AND r.Status = 'Active'), 0)
    FROM GenericProducts p
    WHERE p.GenericProductId = p_productid AND lower(p.FarmId) = lower(p_farmid);
$$;

-- ---------------------------------------------------------------------------
-- 6. Delivery run closure validation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericdelivery_closurecheck(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(
    CanClose BOOLEAN,
    UnreconciledAssignments BIGINT,
    UnresolvedShortages BIGINT,
    PendingReturns BIGINT,
    TotalLoaded DECIMAL,
    TotalDelivered DECIMAL,
    TotalReturned DECIMAL,
    TotalLost DECIMAL,
    CashExpected DECIMAL,
    CashAccounted DECIMAL,
    Message TEXT
) LANGUAGE sql STABLE AS $$
    WITH assignments AS (
        SELECT da.* FROM GenericDeliveryAssignments da
        WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
    ),
    returns AS (
        SELECT r.* FROM GenericDriverReturns r
        WHERE r.GenericVehicleLoadingId = p_loadingid AND lower(r.FarmId) = lower(p_farmid)
    ),
    shortages AS (
        SELECT s.* FROM GenericDriverShortages s
        WHERE s.GenericVehicleLoadingId = p_loadingid AND lower(s.FarmId) = lower(p_farmid)
    )
    SELECT
        (SELECT COUNT(*) FROM assignments WHERE AssignmentStatus IN ('Assigned', 'Loaded', 'OutForDelivery')) = 0
        AND (SELECT COUNT(*) FROM returns WHERE Status = 'Draft') = 0
        AND (SELECT COUNT(*) FROM shortages WHERE Status = 'Pending') = 0,
        (SELECT COUNT(*) FROM assignments WHERE AssignmentStatus IN ('Assigned', 'Loaded', 'OutForDelivery')),
        (SELECT COUNT(*) FROM shortages WHERE Status = 'Pending'),
        (SELECT COUNT(*) FROM returns WHERE Status = 'Draft'),
        COALESCE((SELECT SUM(li.QuantityLoaded) FROM GenericVehicleLoadingItems li WHERE li.GenericVehicleLoadingId = p_loadingid), 0),
        COALESCE((SELECT SUM(ri.QuantitySold) FROM GenericDriverReturnItems ri
            JOIN GenericDriverReturns r ON r.GenericDriverReturnId = ri.GenericDriverReturnId
            WHERE r.GenericVehicleLoadingId = p_loadingid AND lower(r.FarmId) = lower(p_farmid) AND r.Status = 'Approved'), 0),
        COALESCE((SELECT SUM(ri.QuantityReturned) FROM GenericDriverReturnItems ri
            JOIN GenericDriverReturns r ON r.GenericDriverReturnId = ri.GenericDriverReturnId
            WHERE r.GenericVehicleLoadingId = p_loadingid AND lower(r.FarmId) = lower(p_farmid) AND r.Status = 'Approved'), 0),
        COALESCE((SELECT SUM(ri.QuantityDamaged) FROM GenericDriverReturnItems ri
            JOIN GenericDriverReturns r ON r.GenericDriverReturnId = ri.GenericDriverReturnId
            WHERE r.GenericVehicleLoadingId = p_loadingid AND lower(r.FarmId) = lower(p_farmid) AND r.Status = 'Approved'), 0),
        COALESCE((SELECT r.TotalExpectedCash FROM returns r WHERE r.Status = 'Approved' LIMIT 1), 0),
        COALESCE((SELECT r.TotalAccountedFor FROM returns r WHERE r.Status = 'Approved' LIMIT 1), 0),
        CASE
            WHEN (SELECT COUNT(*) FROM assignments WHERE AssignmentStatus IN ('Assigned', 'Loaded', 'OutForDelivery')) > 0
            THEN 'There are unreconciled delivery assignments.'
            WHEN (SELECT COUNT(*) FROM returns WHERE Status = 'Draft') > 0
            THEN 'There are draft driver returns pending approval.'
            WHEN (SELECT COUNT(*) FROM shortages WHERE Status = 'Pending') > 0
            THEN 'There are unresolved driver shortages.'
            ELSE 'Ready to close.'
        END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Get reservations summary per order
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericinventoryreservation_getbyorder(p_farmid TEXT, p_orderid INT)
RETURNS TABLE(
    GenericInventoryReservationId INT, GenericProductId INT, ProductName VARCHAR,
    ReservedQuantity DECIMAL, ReleasedQuantity DECIMAL, Status VARCHAR,
    ReservedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT r.GenericInventoryReservationId, r.GenericProductId,
           COALESCE(p.ProductName, 'Product #' || r.GenericProductId),
           r.ReservedQuantity, r.ReleasedQuantity, r.Status, r.ReservedAt
    FROM GenericInventoryReservations r
    LEFT JOIN GenericProducts p ON p.GenericProductId = r.GenericProductId AND lower(p.FarmId) = lower(r.FarmId)
    WHERE r.GenericCustomerOrderId = p_orderid AND lower(r.FarmId) = lower(p_farmid)
    ORDER BY r.ReservedAt;
$$;
