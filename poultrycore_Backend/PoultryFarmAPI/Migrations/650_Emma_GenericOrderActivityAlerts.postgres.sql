-- =============================================================================
-- 650  Customer Order Activity Alerts
--
-- §126-127: Order and delivery notifications/reminders
-- Function that returns actionable alerts for the dashboard
-- =============================================================================

CREATE OR REPLACE FUNCTION fngenericcustomerorder_alerts(p_farmid TEXT)
RETURNS TABLE(
    AlertType VARCHAR,
    AlertMessage TEXT,
    Count BIGINT,
    Severity VARCHAR  -- info, warning, urgent
) LANGUAGE sql STABLE AS $$
    -- Unconfirmed orders (Draft for >24h)
    SELECT 'UnconfirmedOrders'::varchar,
           'Draft orders awaiting confirmation'::text,
           COUNT(*), 'info'::varchar
    FROM GenericCustomerOrders o
    WHERE lower(o.FarmId) = lower(p_farmid) AND o.OrderStatus = 'Draft'
      AND o.CreatedAt < NOW() - INTERVAL '24 hours'
    HAVING COUNT(*) > 0

    UNION ALL

    -- Overdue orders (past requested delivery date, not fulfilled)
    SELECT 'OverdueOrders',
           'Orders past requested delivery date',
           COUNT(*), 'urgent'
    FROM GenericCustomerOrders o
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND o.OrderStatus NOT IN ('Cancelled', 'Fulfilled')
      AND o.RequestedDeliveryDate < CURRENT_DATE
    HAVING COUNT(*) > 0

    UNION ALL

    -- Confirmed but unassigned orders
    SELECT 'UnassignedOrders',
           'Confirmed orders not assigned to any delivery run',
           COUNT(*), 'warning'
    FROM GenericCustomerOrders o
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND o.OrderStatus = 'Confirmed'
      AND o.GenericVehicleLoadingId IS NULL
    HAVING COUNT(*) > 0

    UNION ALL

    -- Partially fulfilled orders
    SELECT 'PartialOrders',
           'Orders partially fulfilled — remaining items need delivery',
           COUNT(*), 'warning'
    FROM GenericCustomerOrders o
    WHERE lower(o.FarmId) = lower(p_farmid)
      AND o.OrderStatus = 'PartiallyFulfilled'
    HAVING COUNT(*) > 0

    UNION ALL

    -- Delivery runs with pending reconciliation
    SELECT 'PendingReconciliation',
           'Delivery runs awaiting driver return reconciliation',
           COUNT(*), 'warning'
    FROM GenericVehicleLoadings l
    WHERE lower(l.FarmId) = lower(p_farmid)
      AND l.Status = 'Loaded'
      AND l.LoadDate < NOW() - INTERVAL '12 hours'
    HAVING COUNT(*) > 0

    UNION ALL

    -- Unresolved driver shortages
    SELECT 'UnresolvedShortages',
           'Driver cash shortages pending resolution',
           COUNT(*), 'urgent'
    FROM GenericDriverShortages s
    WHERE lower(s.FarmId) = lower(p_farmid) AND s.Status = 'Pending'
    HAVING COUNT(*) > 0

    ORDER BY 4, 1;  -- severity (urgent first), then alert type
$$;
