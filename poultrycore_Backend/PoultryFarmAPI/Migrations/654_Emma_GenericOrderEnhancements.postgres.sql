-- =============================================================================
-- 654  Customer Order Enhancements
--
-- 1. GenericOrderActivityLog — timeline events per order
-- 2. GenericOrderNotes — internal comment thread
-- 3. Order settings: min order value, delivery slots
-- 4. Customer order history function
-- 5. Order aging report function
-- 6. Auto-log on status changes (trigger)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Order Activity Log (timeline)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericOrderActivityLog (
    GenericOrderActivityLogId SERIAL PRIMARY KEY,
    FarmId                     TEXT NOT NULL,
    GenericCustomerOrderId     INT NOT NULL REFERENCES GenericCustomerOrders(GenericCustomerOrderId) ON DELETE CASCADE,
    ActivityType               VARCHAR(50) NOT NULL, -- Created, Confirmed, PaymentReceived, AssignedToDelivery, OutForDelivery, Delivered, PartiallyDelivered, Fulfilled, Cancelled, Edited, NoteAdded
    ActivityDescription        TEXT,
    PerformedBy                TEXT,
    PerformedAt                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    Metadata                   JSONB  -- extra context (amount, driver, etc.)
);
CREATE INDEX IF NOT EXISTS ix_genericorderactivitylog_order ON GenericOrderActivityLog(GenericCustomerOrderId);

-- ---------------------------------------------------------------------------
-- 2. Order Notes (internal comments)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericOrderNotes (
    GenericOrderNoteId     SERIAL PRIMARY KEY,
    FarmId                 TEXT NOT NULL,
    GenericCustomerOrderId INT NOT NULL REFERENCES GenericCustomerOrders(GenericCustomerOrderId) ON DELETE CASCADE,
    NoteText               TEXT NOT NULL,
    CreatedBy              TEXT,
    CreatedAt              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_genericordernotes_order ON GenericOrderNotes(GenericCustomerOrderId);

-- ---------------------------------------------------------------------------
-- 3. Add delivery slot + min order settings to business settings
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericbusinesssettings' AND column_name = 'minimumordervalue') THEN
        ALTER TABLE GenericBusinessSettings
            ADD COLUMN MinimumOrderValue DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN EnableDeliverySlots BOOLEAN DEFAULT FALSE;
    END IF;
END $$;

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericcustomerorders' AND column_name = 'deliveryslot') THEN
        ALTER TABLE GenericCustomerOrders
            ADD COLUMN DeliverySlot VARCHAR(30); -- Morning, Afternoon, Evening
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Get order activity timeline
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericorderactivity_getbyorder(p_farmid TEXT, p_orderid INT)
RETURNS TABLE(
    GenericOrderActivityLogId INT, ActivityType VARCHAR,
    ActivityDescription TEXT, PerformedBy TEXT,
    PerformedAt TIMESTAMPTZ, Metadata JSONB
) LANGUAGE sql STABLE AS $$
    SELECT a.GenericOrderActivityLogId, a.ActivityType,
           a.ActivityDescription, a.PerformedBy,
           a.PerformedAt, a.Metadata
    FROM GenericOrderActivityLog a
    WHERE a.GenericCustomerOrderId = p_orderid AND lower(a.FarmId) = lower(p_farmid)
    ORDER BY a.PerformedAt ASC;
$$;

-- ---------------------------------------------------------------------------
-- 5. Add activity log entry
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericorderactivity_add(
    p_farmid TEXT, p_orderid INT, p_type VARCHAR, p_description TEXT, p_by TEXT, p_metadata JSONB DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    INSERT INTO GenericOrderActivityLog (FarmId, GenericCustomerOrderId, ActivityType, ActivityDescription, PerformedBy, Metadata)
    VALUES (p_farmid, p_orderid, p_type, p_description, p_by, p_metadata)
    RETURNING GenericOrderActivityLogId INTO v_id;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Get order notes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericordernote_getbyorder(p_farmid TEXT, p_orderid INT)
RETURNS TABLE(
    GenericOrderNoteId INT, NoteText TEXT, CreatedBy TEXT, CreatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT n.GenericOrderNoteId, n.NoteText, n.CreatedBy, n.CreatedAt
    FROM GenericOrderNotes n
    WHERE n.GenericCustomerOrderId = p_orderid AND lower(n.FarmId) = lower(p_farmid)
    ORDER BY n.CreatedAt DESC;
$$;

-- ---------------------------------------------------------------------------
-- 7. Add order note
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericordernote_add(p_farmid TEXT, p_orderid INT, p_text TEXT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    INSERT INTO GenericOrderNotes (FarmId, GenericCustomerOrderId, NoteText, CreatedBy)
    VALUES (p_farmid, p_orderid, p_text, p_by)
    RETURNING GenericOrderNoteId INTO v_id;
    -- Also log activity
    PERFORM spgenericorderactivity_add(p_farmid, p_orderid, 'NoteAdded', 'Note added', p_by, NULL);
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Customer order history (past orders for a customer)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcustomer_orderhistory(p_farmid TEXT, p_customerid INT)
RETURNS TABLE(
    TotalOrders BIGINT, TotalValue DECIMAL, TotalFulfilled BIGINT,
    AverageOrderValue DECIMAL, LastOrderDate TIMESTAMP, FirstOrderDate TIMESTAMP,
    TotalPaid DECIMAL, TotalOutstanding DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT
        COUNT(*),
        COALESCE(SUM(o.TotalAmount), 0),
        COUNT(*) FILTER (WHERE o.OrderStatus = 'Fulfilled'),
        CASE WHEN COUNT(*) > 0 THEN COALESCE(SUM(o.TotalAmount), 0) / COUNT(*) ELSE 0 END,
        MAX(o.OrderDate),
        MIN(o.OrderDate),
        COALESCE(SUM(o.AdvancePaymentReceived), 0),
        COALESCE(SUM(CASE WHEN o.PaymentStatus <> 'Paid' THEN o.TotalAmount - COALESCE(o.AdvancePaymentReceived, 0) ELSE 0 END), 0)
    FROM GenericCustomerOrders o
    WHERE lower(o.FarmId) = lower(p_farmid) AND o.GenericCustomerId = p_customerid
      AND o.OrderStatus <> 'Cancelled';
$$;

-- ---------------------------------------------------------------------------
-- 9. Order aging report
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcustomerorder_aging(p_farmid TEXT)
RETURNS TABLE(
    GenericCustomerOrderId INT, CustomerName VARCHAR, OrderReference VARCHAR,
    OrderDate TIMESTAMP, RequestedDeliveryDate DATE,
    TotalAmount DECIMAL, OrderStatus VARCHAR, FulfillmentStatus VARCHAR,
    DaysSinceOrder INT, DaysSinceRequested INT,
    AgeBucket VARCHAR  -- 0-7days, 8-14days, 15-30days, 30+days
) LANGUAGE sql STABLE AS $$
    SELECT o.GenericCustomerOrderId,
           COALESCE(o.CustomerName, c.CustomerName),
           o.OrderReference, o.OrderDate, o.RequestedDeliveryDate,
           o.TotalAmount, o.OrderStatus, o.FulfillmentStatus,
           (CURRENT_DATE - o.OrderDate::date),
           CASE WHEN o.RequestedDeliveryDate IS NOT NULL THEN (CURRENT_DATE - o.RequestedDeliveryDate) ELSE NULL END,
           CASE
               WHEN (CURRENT_DATE - o.OrderDate::date) <= 7 THEN '0-7 days'
               WHEN (CURRENT_DATE - o.OrderDate::date) <= 14 THEN '8-14 days'
               WHEN (CURRENT_DATE - o.OrderDate::date) <= 30 THEN '15-30 days'
               ELSE '30+ days'
           END
    FROM GenericCustomerOrders o
    LEFT JOIN GenericCustomers c ON c.GenericCustomerId = o.GenericCustomerId AND lower(c.FarmId) = lower(o.FarmId)
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND o.OrderStatus NOT IN ('Fulfilled', 'Cancelled')
    ORDER BY o.OrderDate ASC;
$$;

-- ---------------------------------------------------------------------------
-- 10. Auto-log "Created" for existing orders that have no activity yet
-- ---------------------------------------------------------------------------
INSERT INTO GenericOrderActivityLog (FarmId, GenericCustomerOrderId, ActivityType, ActivityDescription, PerformedBy, PerformedAt)
SELECT o.FarmId, o.GenericCustomerOrderId, 'Created', 'Order created', o.CreatedBy, o.CreatedAt
FROM GenericCustomerOrders o
WHERE NOT EXISTS (SELECT 1 FROM GenericOrderActivityLog a WHERE a.GenericCustomerOrderId = o.GenericCustomerOrderId);

-- Auto-log "Confirmed" for confirmed orders
INSERT INTO GenericOrderActivityLog (FarmId, GenericCustomerOrderId, ActivityType, ActivityDescription, PerformedBy, PerformedAt)
SELECT o.FarmId, o.GenericCustomerOrderId, 'Confirmed', 'Order confirmed', o.ConfirmedBy, COALESCE(o.ConfirmedAt, o.CreatedAt)
FROM GenericCustomerOrders o
WHERE o.OrderStatus IN ('Confirmed', 'ReadyToLoad', 'OutForDelivery', 'PartiallyFulfilled', 'Fulfilled')
  AND NOT EXISTS (SELECT 1 FROM GenericOrderActivityLog a WHERE a.GenericCustomerOrderId = o.GenericCustomerOrderId AND a.ActivityType = 'Confirmed');

-- Auto-log "PaymentReceived" for paid orders
INSERT INTO GenericOrderActivityLog (FarmId, GenericCustomerOrderId, ActivityType, ActivityDescription, PerformedBy, PerformedAt, Metadata)
SELECT o.FarmId, o.GenericCustomerOrderId, 'PaymentReceived',
       'Advance payment of ' || o.AdvancePaymentReceived || ' received',
       'System', o.UpdatedAt,
       jsonb_build_object('amount', o.AdvancePaymentReceived)
FROM GenericCustomerOrders o
WHERE COALESCE(o.AdvancePaymentReceived, 0) > 0
  AND NOT EXISTS (SELECT 1 FROM GenericOrderActivityLog a WHERE a.GenericCustomerOrderId = o.GenericCustomerOrderId AND a.ActivityType = 'PaymentReceived');

-- ---------------------------------------------------------------------------
-- 11. Update confirm SP to auto-log activity
-- ---------------------------------------------------------------------------
-- We enhance the existing confirm SP to add a log entry
CREATE OR REPLACE FUNCTION spgenericcustomerorder_confirm_with_log(p_farmid TEXT, p_id INT, p_confirmedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM spgenericcustomerorder_confirm(p_farmid, p_id, p_confirmedby);
    PERFORM spgenericorderactivity_add(p_farmid, p_id, 'Confirmed', 'Order confirmed', p_confirmedby, NULL);
END;
$$;

-- ---------------------------------------------------------------------------
-- 12. Update advance SP to auto-log activity
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_recordadvance_with_log(
    p_farmid TEXT, p_orderid INT, p_amount DECIMAL, p_paymentmethod VARCHAR, p_reference VARCHAR, p_recordedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM spgenericcustomerorder_recordadvance(p_farmid, p_orderid, p_amount, p_paymentmethod, p_reference, p_recordedby);
    PERFORM spgenericorderactivity_add(p_farmid, p_orderid, 'PaymentReceived',
        'Payment of ' || p_amount || ' received via ' || COALESCE(p_paymentmethod, 'Cash'),
        p_recordedby,
        jsonb_build_object('amount', p_amount, 'method', p_paymentmethod, 'reference', p_reference));
END;
$$;
