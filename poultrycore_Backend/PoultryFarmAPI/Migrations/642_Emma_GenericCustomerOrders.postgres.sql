-- =============================================================================
-- 642  Generic Customer Orders — Foundation
--
-- Tables:
--   GenericCustomerOrders      – order header
--   GenericCustomerOrderItems  – per-product/service lines
--
-- Independent of delivery: orders can be fulfilled by collection, delivery,
-- third-party, or service. Only delivery-assigned orders link to loadings.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericCustomerOrders (header)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericCustomerOrders (
    GenericCustomerOrderId  SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    OrderDate               TIMESTAMP NOT NULL DEFAULT NOW(),
    GenericCustomerId       INT,
    CustomerName            VARCHAR(200),
    OrderReference          VARCHAR(100),
    CustomerPOReference     VARCHAR(100),
    -- Addresses
    BillingAddress          VARCHAR(500),
    DeliveryAddress         VARCHAR(500),
    ContactPerson           VARCHAR(200),
    ContactPhone            VARCHAR(50),
    -- Delivery
    RequestedDeliveryDate   DATE,
    FulfillmentMethod       VARCHAR(40) DEFAULT 'CompanyDelivery', -- CompanyDelivery,CustomerCollection,ThirdParty,ServiceFulfillment,Other
    DeliveryInstructions    VARCHAR(1000),
    -- Financials
    SubtotalAmount          DECIMAL(14,2) DEFAULT 0,
    DiscountAmount          DECIMAL(14,2) DEFAULT 0,
    TaxAmount               DECIMAL(14,2) DEFAULT 0,
    TotalAmount             DECIMAL(14,2) DEFAULT 0,
    AdvancePaymentAmount    DECIMAL(14,2) DEFAULT 0,
    PaymentTerms            VARCHAR(100),
    -- Status
    OrderStatus             VARCHAR(30) DEFAULT 'Draft',  -- Draft,Confirmed,Processing,ReadyToLoad,OutForDelivery,PartiallyFulfilled,Fulfilled,Cancelled
    FulfillmentStatus       VARCHAR(30) DEFAULT 'Unfulfilled', -- Unfulfilled,PartiallyFulfilled,Fulfilled,Cancelled
    PaymentStatus           VARCHAR(30) DEFAULT 'Unpaid', -- Unpaid,AdvancePaid,PartiallyPaid,Paid
    -- Assignment
    GenericVehicleLoadingId INT,  -- assigned delivery run (NULL = not assigned)
    GenericDriverId         INT,
    GenericRouteId          INT,
    -- Project
    GenericProjectId        INT,
    -- Meta
    SpecialInstructions     VARCHAR(1000),
    InternalNotes           VARCHAR(1000),
    CancelledReason         VARCHAR(500),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ConfirmedBy             TEXT,
    ConfirmedAt             TIMESTAMPTZ,
    CancelledBy             TEXT,
    CancelledAt             TIMESTAMPTZ,
    FulfilledAt             TIMESTAMPTZ,
    UpdatedAt               TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_genericcustomerorders_farm ON GenericCustomerOrders(FarmId, OrderDate);
CREATE INDEX IF NOT EXISTS ix_genericcustomerorders_customer ON GenericCustomerOrders(GenericCustomerId);
CREATE INDEX IF NOT EXISTS ix_genericcustomerorders_status ON GenericCustomerOrders(FarmId, OrderStatus);

-- ---------------------------------------------------------------------------
-- 2. GenericCustomerOrderItems (per-product/service lines)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericCustomerOrderItems (
    GenericCustomerOrderItemId SERIAL PRIMARY KEY,
    GenericCustomerOrderId  INT NOT NULL REFERENCES GenericCustomerOrders(GenericCustomerOrderId) ON DELETE CASCADE,
    FarmId                  TEXT NOT NULL,
    ItemType                VARCHAR(10) DEFAULT 'Product',  -- Product, Service
    GenericProductId        INT,
    GenericServiceId        INT,
    Description             VARCHAR(500),
    OrderedQuantity         DECIMAL(14,4) NOT NULL DEFAULT 0,
    SalesUnit               VARCHAR(50),
    UnitFactor              DECIMAL(14,4) DEFAULT 1,
    AgreedUnitPrice         DECIMAL(14,4) NOT NULL DEFAULT 0,
    DiscountAmount          DECIMAL(14,2) DEFAULT 0,
    TaxRate                 DECIMAL(8,4) DEFAULT 0,
    TaxAmount               DECIMAL(14,2) DEFAULT 0,
    LineTotal               DECIMAL(14,2) GENERATED ALWAYS AS (OrderedQuantity * AgreedUnitPrice - DiscountAmount) STORED,
    -- Fulfillment tracking (derived from actual fulfillment records)
    ReservedQuantity        DECIMAL(14,4) DEFAULT 0,
    AssignedQuantity        DECIMAL(14,4) DEFAULT 0,
    LoadedQuantity          DECIMAL(14,4) DEFAULT 0,
    FulfilledQuantity       DECIMAL(14,4) DEFAULT 0,
    CancelledQuantity       DECIMAL(14,4) DEFAULT 0,
    -- Project
    GenericProjectId        INT,
    Notes                   VARCHAR(500)
);
CREATE INDEX IF NOT EXISTS ix_genericcustomerorderitems_order ON GenericCustomerOrderItems(GenericCustomerOrderId);

-- =============================================================================
-- STORED PROCEDURES
-- =============================================================================

-- ---------------------------------------------------------------------------
-- List all orders
-- ---------------------------------------------------------------------------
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
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, ConfirmedAt TIMESTAMPTZ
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
           o.CreatedBy, o.CreatedAt, o.ConfirmedAt
    FROM GenericCustomerOrders o
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND (p_orderstatus IS NULL OR o.OrderStatus = p_orderstatus)
      AND (p_customerid IS NULL OR o.GenericCustomerId = p_customerid)
      AND (p_fromdate IS NULL OR o.OrderDate::date >= p_fromdate)
      AND (p_todate IS NULL OR o.OrderDate::date <= p_todate)
    ORDER BY o.OrderDate DESC, o.GenericCustomerOrderId DESC;
$$;

-- ---------------------------------------------------------------------------
-- Get order by ID with items
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_getbyid(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericCustomerOrderId INT, FarmId TEXT, OrderDate TIMESTAMP,
    GenericCustomerId INT, CustomerName VARCHAR, OrderReference VARCHAR, CustomerPOReference VARCHAR,
    BillingAddress VARCHAR, DeliveryAddress VARCHAR, ContactPerson VARCHAR, ContactPhone VARCHAR,
    RequestedDeliveryDate DATE, FulfillmentMethod VARCHAR, DeliveryInstructions VARCHAR,
    SubtotalAmount DECIMAL, DiscountAmount DECIMAL, TaxAmount DECIMAL, TotalAmount DECIMAL,
    AdvancePaymentAmount DECIMAL, PaymentTerms VARCHAR,
    OrderStatus VARCHAR, FulfillmentStatus VARCHAR, PaymentStatus VARCHAR,
    GenericVehicleLoadingId INT, GenericDriverId INT, GenericRouteId INT, GenericProjectId INT,
    SpecialInstructions VARCHAR, InternalNotes VARCHAR, CancelledReason VARCHAR,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, ConfirmedBy TEXT, ConfirmedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT o.GenericCustomerOrderId, o.FarmId, o.OrderDate,
           o.GenericCustomerId, COALESCE(o.CustomerName, c.CustomerName),
           o.OrderReference, o.CustomerPOReference,
           o.BillingAddress, o.DeliveryAddress, o.ContactPerson, o.ContactPhone,
           o.RequestedDeliveryDate, o.FulfillmentMethod, o.DeliveryInstructions,
           o.SubtotalAmount, o.DiscountAmount, o.TaxAmount, o.TotalAmount,
           o.AdvancePaymentAmount, o.PaymentTerms,
           o.OrderStatus, o.FulfillmentStatus, o.PaymentStatus,
           o.GenericVehicleLoadingId, o.GenericDriverId, o.GenericRouteId, o.GenericProjectId,
           o.SpecialInstructions, o.InternalNotes, o.CancelledReason,
           o.CreatedBy, o.CreatedAt, o.ConfirmedBy, o.ConfirmedAt
    FROM GenericCustomerOrders o
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE o.GenericCustomerOrderId = p_id AND lower(o.FarmId) = lower(p_farmid);
$$;

CREATE OR REPLACE FUNCTION spgenericcustomerorder_getitems(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    GenericCustomerOrderItemId INT, GenericCustomerOrderId INT,
    ItemType VARCHAR, GenericProductId INT, GenericServiceId INT,
    Description VARCHAR, ProductName VARCHAR,
    OrderedQuantity DECIMAL, SalesUnit VARCHAR, UnitFactor DECIMAL,
    AgreedUnitPrice DECIMAL, DiscountAmount DECIMAL, TaxRate DECIMAL, TaxAmount DECIMAL,
    LineTotal DECIMAL,
    ReservedQuantity DECIMAL, AssignedQuantity DECIMAL, LoadedQuantity DECIMAL,
    FulfilledQuantity DECIMAL, CancelledQuantity DECIMAL,
    RemainingQuantity DECIMAL,
    GenericProjectId INT, Notes VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericCustomerOrderItemId, i.GenericCustomerOrderId,
           i.ItemType, i.GenericProductId, i.GenericServiceId,
           i.Description, COALESCE(i.Description, p.ProductName, s.ServiceName),
           i.OrderedQuantity, i.SalesUnit, i.UnitFactor,
           i.AgreedUnitPrice, i.DiscountAmount, i.TaxRate, i.TaxAmount,
           i.LineTotal,
           i.ReservedQuantity, i.AssignedQuantity, i.LoadedQuantity,
           i.FulfilledQuantity, i.CancelledQuantity,
           GREATEST(i.OrderedQuantity - i.FulfilledQuantity - i.CancelledQuantity, 0),
           i.GenericProjectId, i.Notes
    FROM GenericCustomerOrderItems i
    LEFT JOIN GenericProducts p ON p.GenericProductId = i.GenericProductId AND lower(p.FarmId) = lower(i.FarmId)
    LEFT JOIN GenericServices s ON s.GenericServiceId = i.GenericServiceId AND lower(s.FarmId) = lower(i.FarmId)
    WHERE i.GenericCustomerOrderId = p_id AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericCustomerOrderItemId;
$$;

-- ---------------------------------------------------------------------------
-- Create order with items
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_create(
    p_farmid TEXT, p_orderdate TIMESTAMP, p_genericcustomerid INT,
    p_orderreference VARCHAR, p_customerporeference VARCHAR,
    p_billingaddress VARCHAR, p_deliveryaddress VARCHAR,
    p_contactperson VARCHAR, p_contactphone VARCHAR,
    p_requesteddeliverydate DATE, p_fulfillmentmethod VARCHAR,
    p_deliveryinstructions VARCHAR, p_paymentterms VARCHAR,
    p_advancepayment DECIMAL, p_genericprojectid INT,
    p_specialinstructions VARCHAR, p_internalnotes VARCHAR,
    p_createdby TEXT, p_items JSONB
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id INT;
    v_subtotal DECIMAL := 0;
    v_tax DECIMAL := 0;
    v_discount DECIMAL := 0;
    v_customername VARCHAR;
BEGIN
    -- Get customer name
    SELECT c.CustomerName INTO v_customername FROM GenericCustomers c WHERE c.GenericCustomerId = p_genericcustomerid AND lower(c.FarmId) = lower(p_farmid);

    -- Calculate totals from items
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

    INSERT INTO GenericCustomerOrders (
        FarmId, OrderDate, GenericCustomerId, CustomerName, OrderReference, CustomerPOReference,
        BillingAddress, DeliveryAddress, ContactPerson, ContactPhone,
        RequestedDeliveryDate, FulfillmentMethod, DeliveryInstructions, PaymentTerms,
        SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AdvancePaymentAmount,
        GenericProjectId, SpecialInstructions, InternalNotes, CreatedBy
    ) VALUES (
        p_farmid, COALESCE(p_orderdate, NOW()), p_genericcustomerid, v_customername,
        p_orderreference, p_customerporeference,
        p_billingaddress, p_deliveryaddress, p_contactperson, p_contactphone,
        p_requesteddeliverydate, COALESCE(p_fulfillmentmethod, 'CompanyDelivery'),
        p_deliveryinstructions, p_paymentterms,
        v_subtotal, v_discount, v_tax, v_subtotal + v_tax,
        COALESCE(p_advancepayment, 0),
        p_genericprojectid, p_specialinstructions, p_internalnotes, p_createdby
    ) RETURNING GenericCustomerOrderId INTO v_id;

    -- Insert items
    INSERT INTO GenericCustomerOrderItems (
        GenericCustomerOrderId, FarmId, ItemType, GenericProductId, GenericServiceId,
        Description, OrderedQuantity, SalesUnit, UnitFactor, AgreedUnitPrice,
        DiscountAmount, TaxRate, TaxAmount, GenericProjectId, Notes
    )
    SELECT v_id, p_farmid, COALESCE(it."itemType", 'Product'),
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

    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Confirm order (Draft → Confirmed)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_confirm(p_farmid TEXT, p_id INT, p_confirmedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE GenericCustomerOrders SET OrderStatus = 'Confirmed', ConfirmedBy = p_confirmedby, ConfirmedAt = NOW(), UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND OrderStatus = 'Draft';
END;
$$;

-- ---------------------------------------------------------------------------
-- Cancel order
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_cancel(p_farmid TEXT, p_id INT, p_reason VARCHAR, p_cancelledby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM GenericCustomerOrders WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND OrderStatus IN ('Fulfilled')) THEN
        RAISE EXCEPTION 'Cannot cancel a fulfilled order.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE GenericCustomerOrders SET OrderStatus = 'Cancelled', FulfillmentStatus = 'Cancelled',
        CancelledReason = p_reason, CancelledBy = p_cancelledby, CancelledAt = NOW(), UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid);
    -- Cancel all unfulfilled items
    UPDATE GenericCustomerOrderItems SET CancelledQuantity = OrderedQuantity - FulfilledQuantity
    WHERE GenericCustomerOrderId = p_id AND lower(FarmId) = lower(p_farmid) AND FulfilledQuantity < OrderedQuantity;
END;
$$;

-- ---------------------------------------------------------------------------
-- Assign order to delivery run
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_assigntoloading(p_farmid TEXT, p_orderid INT, p_loadingid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE GenericCustomerOrders SET GenericVehicleLoadingId = p_loadingid, OrderStatus = 'ReadyToLoad', UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_orderid AND lower(FarmId) = lower(p_farmid)
      AND OrderStatus IN ('Confirmed', 'Processing', 'ReadyToLoad');
END;
$$;

-- ---------------------------------------------------------------------------
-- Order summary stats
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcustomerorder_summary(p_farmid TEXT)
RETURNS TABLE(
    pending_orders BIGINT, confirmed_orders BIGINT, ready_to_load BIGINT,
    out_for_delivery BIGINT, partially_fulfilled BIGINT, fulfilled_orders BIGINT,
    cancelled_orders BIGINT, outstanding_order_value DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT
        COUNT(*) FILTER (WHERE o.OrderStatus = 'Draft'),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'Confirmed'),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'ReadyToLoad'),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'OutForDelivery'),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'PartiallyFulfilled'),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'Fulfilled'),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'Cancelled'),
        COALESCE(SUM(o.TotalAmount) FILTER (WHERE o.OrderStatus NOT IN ('Cancelled', 'Fulfilled')), 0)
    FROM GenericCustomerOrders o
    WHERE lower(o.FarmId) = lower(p_farmid);
$$;
