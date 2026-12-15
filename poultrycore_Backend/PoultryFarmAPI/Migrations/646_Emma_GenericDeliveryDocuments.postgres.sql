-- =============================================================================
-- 646  Delivery Document Data Functions
--
-- Functions that return pre-joined data for printable documents:
--   fngenericorder_printdata          — Customer Order / Pro Forma print data
--   fngenericdelivery_loadingsheet    — Consolidated loading sheet
--   fngenericdelivery_manifest        — Delivery manifest (stop-by-stop)
--   fngenericdelivery_deliverynote    — Individual delivery note per assignment
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Customer Order print data (order + items + customer + company info)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericorder_printdata(p_farmid TEXT, p_orderid INT)
RETURNS TABLE(
    GenericCustomerOrderId INT, OrderDate TIMESTAMP, OrderReference VARCHAR,
    CustomerName VARCHAR, CustomerPhone VARCHAR, CustomerEmail VARCHAR, CustomerAddress VARCHAR,
    BillingAddress VARCHAR, DeliveryAddress VARCHAR,
    ContactPerson VARCHAR, ContactPhone VARCHAR,
    RequestedDeliveryDate DATE, FulfillmentMethod VARCHAR,
    DeliveryInstructions VARCHAR, SpecialInstructions VARCHAR,
    PaymentTerms VARCHAR,
    SubtotalAmount DECIMAL, DiscountAmount DECIMAL, TaxAmount DECIMAL, TotalAmount DECIMAL,
    AdvancePaymentAmount DECIMAL,
    OrderStatus VARCHAR, FulfillmentStatus VARCHAR, PaymentStatus VARCHAR,
    CreatedBy TEXT, ConfirmedBy TEXT, ConfirmedAt TIMESTAMPTZ,
    ItemsJson JSONB
) LANGUAGE sql STABLE AS $$
    SELECT o.GenericCustomerOrderId, o.OrderDate, o.OrderReference,
           COALESCE(o.CustomerName, c.CustomerName),
           c.PhoneNumber, c.Email, c.Address,
           o.BillingAddress, o.DeliveryAddress,
           o.ContactPerson, o.ContactPhone,
           o.RequestedDeliveryDate, o.FulfillmentMethod,
           o.DeliveryInstructions, o.SpecialInstructions,
           o.PaymentTerms,
           o.SubtotalAmount, o.DiscountAmount, o.TaxAmount, o.TotalAmount,
           o.AdvancePaymentAmount,
           o.OrderStatus, o.FulfillmentStatus, o.PaymentStatus,
           o.CreatedBy, o.ConfirmedBy, o.ConfirmedAt,
           (SELECT jsonb_agg(jsonb_build_object(
               'description', COALESCE(oi.Description, p.ProductName, s.ServiceName),
               'quantity', oi.OrderedQuantity,
               'unit', oi.SalesUnit,
               'unitPrice', oi.AgreedUnitPrice,
               'discount', oi.DiscountAmount,
               'taxRate', oi.TaxRate,
               'taxAmount', oi.TaxAmount,
               'lineTotal', oi.LineTotal
           ) ORDER BY oi.GenericCustomerOrderItemId)
           FROM GenericCustomerOrderItems oi
           LEFT JOIN GenericProducts p ON p.GenericProductId = oi.GenericProductId AND lower(p.FarmId) = lower(oi.FarmId)
           LEFT JOIN GenericServices s ON s.GenericServiceId = oi.GenericServiceId AND lower(s.FarmId) = lower(oi.FarmId)
           WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
    FROM GenericCustomerOrders o
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE o.GenericCustomerOrderId = p_orderid AND lower(o.FarmId) = lower(p_farmid);
$$;

-- ---------------------------------------------------------------------------
-- 2. Consolidated loading sheet (all products for a delivery run)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericdelivery_loadingsheet(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(
    GenericVehicleLoadingId INT, LoadDate TIMESTAMP,
    DriverName VARCHAR, VehicleName VARCHAR, VehicleRegistration VARCHAR,
    RouteName VARCHAR, DriverAssistantName VARCHAR,
    OpeningCashWithDriver DECIMAL, DeliveryType VARCHAR,
    -- Aggregated products
    ProductsJson JSONB,
    -- Customer orders summary
    OrdersJson JSONB,
    TotalOrderQuantity DECIMAL, TotalDirectQuantity DECIMAL,
    TotalOrderValue DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT l.GenericVehicleLoadingId, l.LoadDate,
           l.DriverName, l.VehicleName, l.VehicleRegistration,
           l.RouteName, l.DriverAssistantName,
           l.OpeningCashWithDriver, COALESCE(l.DeliveryType, 'DirectSales'),
           -- All loaded products
           (SELECT jsonb_agg(jsonb_build_object(
               'productName', COALESCE(li.ProductName, p.ProductName),
               'quantityLoaded', li.QuantityLoaded,
               'unit', li.Unit,
               'unitPrice', li.UnitPrice,
               'expectedAmount', li.QuantityLoaded * li.UnitPrice
           ) ORDER BY li.GenericVehicleLoadingItemId)
           FROM GenericVehicleLoadingItems li
           LEFT JOIN GenericProducts p ON p.GenericProductId = li.GenericProductId AND lower(p.FarmId) = lower(p_farmid)
           WHERE li.GenericVehicleLoadingId = p_loadingid),
           -- Customer orders assigned
           (SELECT jsonb_agg(jsonb_build_object(
               'customerName', COALESCE(o.CustomerName, c.CustomerName),
               'orderReference', o.OrderReference,
               'totalAmount', da.PlannedOrderValue,
               'deliveryAddress', da.DeliveryAddress
           ) ORDER BY da.DeliverySequence)
           FROM GenericDeliveryAssignments da
           JOIN GenericCustomerOrders o ON o.GenericCustomerOrderId = da.GenericCustomerOrderId
           LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
           WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
             AND da.AssignmentStatus <> 'Cancelled'),
           -- Totals
           COALESCE((SELECT SUM(dai.AssignedQuantity) FROM GenericDeliveryAssignmentItems dai
            JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = dai.GenericDeliveryAssignmentId
            WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
            AND da.AssignmentStatus <> 'Cancelled'), 0),
           COALESCE((SELECT SUM(li.QuantityLoaded) FROM GenericVehicleLoadingItems li WHERE li.GenericVehicleLoadingId = p_loadingid), 0)
           - COALESCE((SELECT SUM(dai.AssignedQuantity) FROM GenericDeliveryAssignmentItems dai
            JOIN GenericDeliveryAssignments da ON da.GenericDeliveryAssignmentId = dai.GenericDeliveryAssignmentId
            WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
            AND da.AssignmentStatus <> 'Cancelled'), 0),
           COALESCE((SELECT SUM(da.PlannedOrderValue) FROM GenericDeliveryAssignments da
            WHERE da.GenericVehicleLoadingId = p_loadingid AND lower(da.FarmId) = lower(p_farmid)
            AND da.AssignmentStatus <> 'Cancelled'), 0)
    FROM GenericVehicleLoadings l
    WHERE l.GenericVehicleLoadingId = p_loadingid AND lower(l.FarmId) = lower(p_farmid);
$$;
