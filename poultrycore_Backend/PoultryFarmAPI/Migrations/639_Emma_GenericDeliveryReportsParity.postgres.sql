-- =============================================================================
-- 639  Generic Delivery Reports Parity + Driver Enhancements
--
-- New reports matching Water:
--   fngeneric_deliveryrun_report     – vehicle loadings + reconciliation status
--   fngeneric_driver_accountability  – driver performance with shortage history
--   fngeneric_driver_collection      – collections per driver (cash/MoMo/bank/credit)
--   fngeneric_vehicle_usage          – vehicle utilization analytics
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Delivery Run Report (matches Water's delivery-run-report)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_deliveryrun_report(p_farmid TEXT, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    loading_id INT, load_date DATE, driver_name VARCHAR, vehicle_name VARCHAR, route_name VARCHAR,
    items_loaded BIGINT, total_quantity_loaded DECIMAL, opening_cash DECIMAL, expected_sales DECIMAL,
    loading_status VARCHAR,
    return_id INT, return_date DATE, return_status VARCHAR,
    total_sold DECIMAL, total_returned DECIMAL, total_damaged DECIMAL, total_short DECIMAL,
    cash_collected DECIMAL, momo_collected DECIMAL, bank_collected DECIMAL, credit_sales DECIMAL,
    total_expenses DECIMAL, shortage DECIMAL, overage DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT l.GenericVehicleLoadingId, l.LoadDate::date, l.DriverName, l.VehicleName, l.RouteName,
           (SELECT COUNT(*) FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = l.GenericVehicleLoadingId),
           (SELECT COALESCE(SUM(i.QuantityLoaded), 0) FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = l.GenericVehicleLoadingId),
           l.OpeningCashWithDriver, l.TotalExpectedSales,
           l.Status,
           r.GenericDriverReturnId, r.ReturnDate::date, r.Status,
           COALESCE(r.TotalQuantitySold, 0), COALESCE(r.TotalQuantityReturned, 0),
           COALESCE(r.TotalQuantityDamaged, 0), COALESCE(r.TotalQuantityShort, 0),
           COALESCE(r.CashCollected, 0), COALESCE(r.MoMoCollected, 0),
           COALESCE(r.BankCollected, 0), COALESCE(r.CreditSalesAmount, 0),
           COALESCE(r.ApprovedDeliveryExpenses, 0), COALESCE(r.ShortageAmount, 0), COALESCE(r.OverageAmount, 0)
    FROM GenericVehicleLoadings l
    LEFT JOIN GenericDriverReturns r ON r.GenericVehicleLoadingId = l.GenericVehicleLoadingId AND r.Status <> 'Cancelled'
    WHERE lower(l.FarmId) = lower(p_farmid) AND l.Status <> 'Cancelled'
      AND (p_fromdate IS NULL OR l.LoadDate::date >= p_fromdate)
      AND (p_todate IS NULL OR l.LoadDate::date <= p_todate)
    ORDER BY l.LoadDate DESC;
$$;

-- ---------------------------------------------------------------------------
-- 2. Driver Accountability Report
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_driver_accountability(p_farmid TEXT, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    driver_id INT, driver_name VARCHAR,
    total_runs BIGINT, reconciled_runs BIGINT,
    total_loaded DECIMAL, total_sold DECIMAL, total_returned DECIMAL, total_damaged DECIMAL, total_short DECIMAL,
    sell_through_rate DECIMAL,
    total_cash DECIMAL, total_momo DECIMAL, total_bank DECIMAL, total_credit DECIMAL,
    total_collections DECIMAL, total_expenses DECIMAL,
    total_shortages DECIMAL, pending_shortages BIGINT,
    base_pay DECIMAL, commission_rate DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT d.genericdriverid, d.drivername,
           COUNT(DISTINCT l.GenericVehicleLoadingId),
           COUNT(DISTINCT CASE WHEN l.Status = 'Reconciled' THEN l.GenericVehicleLoadingId END),
           COALESCE(SUM(r.TotalQuantitySold + r.TotalQuantityReturned + r.TotalQuantityDamaged + r.TotalQuantityShort), 0),
           COALESCE(SUM(r.TotalQuantitySold), 0),
           COALESCE(SUM(r.TotalQuantityReturned), 0),
           COALESCE(SUM(r.TotalQuantityDamaged), 0),
           COALESCE(SUM(r.TotalQuantityShort), 0),
           CASE WHEN COALESCE(SUM(r.TotalQuantitySold + r.TotalQuantityReturned + r.TotalQuantityDamaged + r.TotalQuantityShort), 0) > 0
                THEN ROUND(COALESCE(SUM(r.TotalQuantitySold), 0) * 100.0 / NULLIF(SUM(r.TotalQuantitySold + r.TotalQuantityReturned + r.TotalQuantityDamaged + r.TotalQuantityShort), 0), 1)
                ELSE 0 END,
           COALESCE(SUM(r.CashCollected), 0),
           COALESCE(SUM(r.MoMoCollected), 0),
           COALESCE(SUM(r.BankCollected), 0),
           COALESCE(SUM(r.CreditSalesAmount), 0),
           COALESCE(SUM(r.CashCollected + r.MoMoCollected + r.BankCollected), 0),
           COALESCE(SUM(r.ApprovedDeliveryExpenses), 0),
           COALESCE(SUM(r.ShortageAmount), 0),
           (SELECT COUNT(*) FROM GenericDriverShortages s WHERE s.GenericDriverId = d.genericdriverid AND lower(s.FarmId) = lower(p_farmid) AND s.Status = 'Pending'),
           COALESCE(d.basepay, 0),
           COALESCE(d.commissionrate, 0)
    FROM GenericDrivers d
    LEFT JOIN GenericVehicleLoadings l ON l.GenericDriverId = d.genericdriverid AND lower(l.FarmId) = lower(p_farmid)
        AND l.Status <> 'Cancelled'
        AND (p_fromdate IS NULL OR l.LoadDate::date >= p_fromdate)
        AND (p_todate IS NULL OR l.LoadDate::date <= p_todate)
    LEFT JOIN GenericDriverReturns r ON r.GenericVehicleLoadingId = l.GenericVehicleLoadingId AND r.Status = 'Approved'
    WHERE lower(d.farmid) = lower(p_farmid) AND d.isactive = TRUE
    GROUP BY d.genericdriverid, d.drivername, d.basepay, d.commissionrate
    ORDER BY d.drivername;
$$;

-- ---------------------------------------------------------------------------
-- 3. Driver Collection Report
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_driver_collection(p_farmid TEXT, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    driver_name VARCHAR, return_date DATE,
    cash_collected DECIMAL, momo_collected DECIMAL, bank_collected DECIMAL,
    credit_sales DECIMAL, total_collection DECIMAL, expenses DECIMAL,
    net_cash DECIMAL, shortage DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT l.DriverName, r.ReturnDate::date,
           r.CashCollected, r.MoMoCollected, r.BankCollected,
           r.CreditSalesAmount,
           r.CashCollected + r.MoMoCollected + r.BankCollected,
           r.ApprovedDeliveryExpenses,
           r.CashCollected + r.MoMoCollected + r.BankCollected - r.ApprovedDeliveryExpenses,
           r.ShortageAmount
    FROM GenericDriverReturns r
    JOIN GenericVehicleLoadings l ON l.GenericVehicleLoadingId = r.GenericVehicleLoadingId
    WHERE lower(r.FarmId) = lower(p_farmid) AND r.Status = 'Approved'
      AND (p_fromdate IS NULL OR r.ReturnDate::date >= p_fromdate)
      AND (p_todate IS NULL OR r.ReturnDate::date <= p_todate)
    ORDER BY r.ReturnDate DESC;
$$;

-- ---------------------------------------------------------------------------
-- 4. Vehicle Usage Report
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_vehicle_usage(p_farmid TEXT, p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(
    vehicle_name VARCHAR, vehicle_type VARCHAR, registration VARCHAR,
    total_runs BIGINT, reconciled_runs BIGINT,
    total_loaded DECIMAL, total_sold DECIMAL,
    total_sales DECIMAL, total_expenses DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT v.VehicleName, v.VehicleType, v.RegistrationNumber,
           COUNT(DISTINCT l.GenericVehicleLoadingId),
           COUNT(DISTINCT CASE WHEN l.Status = 'Reconciled' THEN l.GenericVehicleLoadingId END),
           COALESCE(SUM(
               (SELECT SUM(i.QuantityLoaded) FROM GenericVehicleLoadingItems i WHERE i.GenericVehicleLoadingId = l.GenericVehicleLoadingId)
           ), 0),
           COALESCE(SUM(r.TotalQuantitySold), 0),
           COALESCE(SUM(r.CashCollected + r.MoMoCollected + r.BankCollected + r.CreditSalesAmount), 0),
           COALESCE(SUM(r.ApprovedDeliveryExpenses), 0)
    FROM GenericVehicles v
    LEFT JOIN GenericVehicleLoadings l ON l.GenericVehicleId = v.GenericVehicleId AND lower(l.FarmId) = lower(p_farmid)
        AND l.Status <> 'Cancelled'
        AND (p_fromdate IS NULL OR l.LoadDate::date >= p_fromdate)
        AND (p_todate IS NULL OR l.LoadDate::date <= p_todate)
    LEFT JOIN GenericDriverReturns r ON r.GenericVehicleLoadingId = l.GenericVehicleLoadingId AND r.Status = 'Approved'
    WHERE lower(v.FarmId) = lower(p_farmid) AND v.Status = 'Active'
    GROUP BY v.GenericVehicleId, v.VehicleName, v.VehicleType, v.RegistrationNumber
    ORDER BY v.VehicleName;
$$;
