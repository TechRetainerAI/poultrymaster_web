-- =============================================================================
-- 653  Order delivery tracking — show driver, delivery run, delivery date
-- =============================================================================

-- Enhanced getall — add driver name, delivery date from assignments
DROP FUNCTION IF EXISTS spgenericcustomerorder_getall(text, text, int, date, date);

CREATE OR REPLACE FUNCTION spgenericcustomerorder_getall(
    p_farmid TEXT, p_orderstatus TEXT DEFAULT NULL, p_customerid INT DEFAULT NULL,
    p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL
) RETURNS TABLE(
    GenericCustomerOrderId INT, FarmId TEXT, OrderDate TIMESTAMP,
    GenericCustomerId INT, CustomerName VARCHAR, OrderReference VARCHAR,
    RequestedDeliveryDate DATE, FulfillmentMethod VARCHAR,
    SubtotalAmount DECIMAL, DiscountAmount DECIMAL, TaxAmount DECIMAL, TotalAmount DECIMAL,
    AdvancePaymentAmount DECIMAL,
    OrderStatus VARCHAR, FulfillmentStatus VARCHAR, PaymentStatus VARCHAR,
    GenericVehicleLoadingId INT, GenericProjectId INT,
    ItemCount BIGINT, TotalOrderedQuantity DECIMAL,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, ConfirmedAt TIMESTAMPTZ,
    DriverName VARCHAR, DeliveryDate TIMESTAMPTZ, DeliveryRunDate TIMESTAMP
) LANGUAGE sql STABLE AS $$
    SELECT o.GenericCustomerOrderId, o.FarmId, o.OrderDate,
           o.GenericCustomerId, COALESCE(o.CustomerName, c.CustomerName),
           o.OrderReference, o.RequestedDeliveryDate, o.FulfillmentMethod,
           o.SubtotalAmount, o.DiscountAmount, o.TaxAmount, o.TotalAmount,
           o.AdvancePaymentAmount,
           o.OrderStatus, o.FulfillmentStatus, o.PaymentStatus,
           o.GenericVehicleLoadingId, o.GenericProjectId,
           (SELECT COUNT(*) FROM GenericCustomerOrderItems i WHERE i.GenericCustomerOrderId = o.GenericCustomerOrderId),
           (SELECT COALESCE(SUM(i.OrderedQuantity), 0) FROM GenericCustomerOrderItems i WHERE i.GenericCustomerOrderId = o.GenericCustomerOrderId),
           o.CreatedBy, o.CreatedAt, o.ConfirmedAt,
           -- Delivery tracking
           (SELECT l.DriverName FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = o.GenericVehicleLoadingId LIMIT 1),
           (SELECT da.ActualDeliveryDate FROM GenericDeliveryAssignments da
            WHERE da.GenericCustomerOrderId = o.GenericCustomerOrderId AND da.AssignmentStatus IN ('Delivered', 'PartiallyDelivered')
            ORDER BY da.ActualDeliveryDate DESC LIMIT 1),
           (SELECT l.LoadDate FROM GenericVehicleLoadings l WHERE l.GenericVehicleLoadingId = o.GenericVehicleLoadingId LIMIT 1)
    FROM GenericCustomerOrders o
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND (p_orderstatus IS NULL OR o.OrderStatus = p_orderstatus)
      AND (p_customerid IS NULL OR o.GenericCustomerId = p_customerid)
      AND (p_fromdate IS NULL OR o.OrderDate::date >= p_fromdate)
      AND (p_todate IS NULL OR o.OrderDate::date <= p_todate)
    ORDER BY o.OrderDate DESC, o.GenericCustomerOrderId DESC;
$$;

-- Get delivery tracking info for a specific order
CREATE OR REPLACE FUNCTION spgenericcustomerorder_deliverytracking(p_farmid TEXT, p_orderid INT)
RETURNS TABLE(
    GenericDeliveryAssignmentId INT,
    GenericVehicleLoadingId INT,
    LoadDate TIMESTAMP,
    DriverName VARCHAR,
    VehicleName VARCHAR,
    RouteName VARCHAR,
    AssignmentStatus VARCHAR,
    DeliveryOutcome VARCHAR,
    ActualDeliveryDate TIMESTAMPTZ,
    RecipientName VARCHAR,
    PlannedOrderValue DECIMAL,
    ActualDeliveredValue DECIMAL,
    CustomerPaymentAmount DECIMAL,
    GeneratedSaleId INT,
    ItemCount BIGINT
) LANGUAGE sql STABLE AS $$
    SELECT da.GenericDeliveryAssignmentId,
           da.GenericVehicleLoadingId,
           l.LoadDate,
           l.DriverName,
           l.VehicleName,
           l.RouteName,
           da.AssignmentStatus,
           da.DeliveryOutcome,
           da.ActualDeliveryDate,
           da.RecipientName,
           da.PlannedOrderValue,
           da.ActualDeliveredValue,
           da.CustomerPaymentAmount,
           da.GeneratedSaleId,
           (SELECT COUNT(*) FROM GenericDeliveryAssignmentItems dai WHERE dai.GenericDeliveryAssignmentId = da.GenericDeliveryAssignmentId)
    FROM GenericDeliveryAssignments da
    JOIN GenericVehicleLoadings l ON l.GenericVehicleLoadingId = da.GenericVehicleLoadingId
    WHERE da.GenericCustomerOrderId = p_orderid AND lower(da.FarmId) = lower(p_farmid)
    ORDER BY da.AssignedAt DESC;
$$;
