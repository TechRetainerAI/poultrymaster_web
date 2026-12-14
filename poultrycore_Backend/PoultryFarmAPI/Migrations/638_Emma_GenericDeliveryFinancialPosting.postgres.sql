-- =============================================================================
-- 638  Generic Delivery Financial Posting + Shortage Tracking
--
-- Tables:
--   GenericDriverShortages  – track driver cash shortages
--
-- Updates:
--   spgenericdriverreturn_approvereconcile – adds financial posting
--     (creates GenericSales, customer payments, cash transactions, expenses)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericDriverShortages
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericDriverShortages (
    GenericDriverShortageId  SERIAL PRIMARY KEY,
    FarmId                   TEXT NOT NULL,
    GenericDriverId          INT,
    GenericVehicleLoadingId  INT,
    GenericDriverReturnId    INT,
    ShortageDate             DATE NOT NULL,
    ExpectedAmount           DECIMAL(14,2) DEFAULT 0,
    ActualAmount             DECIMAL(14,2) DEFAULT 0,
    ShortageAmount           DECIMAL(14,2) DEFAULT 0,
    Status                   VARCHAR(20) DEFAULT 'Pending',  -- Pending, Approved, Deducted, Waived
    Reason                   VARCHAR(500),
    ResolvedBy               TEXT,
    ResolvedAt               TIMESTAMPTZ,
    Notes                    VARCHAR(1000),
    CreatedBy                TEXT,
    CreatedAt                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_genericdrivershortages_farm ON GenericDriverShortages(FarmId);

-- ---------------------------------------------------------------------------
-- 2. Shortage CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericdrivershortage_getall(p_farmid TEXT, p_status TEXT DEFAULT NULL)
RETURNS TABLE(
    GenericDriverShortageId INT, FarmId TEXT, GenericDriverId INT, DriverName VARCHAR,
    GenericVehicleLoadingId INT, GenericDriverReturnId INT,
    ShortageDate DATE, ExpectedAmount DECIMAL, ActualAmount DECIMAL, ShortageAmount DECIMAL,
    Status VARCHAR, Reason VARCHAR, ResolvedBy TEXT, ResolvedAt TIMESTAMPTZ,
    Notes VARCHAR, CreatedBy TEXT, CreatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT s.GenericDriverShortageId, s.FarmId, s.GenericDriverId, d.drivername,
           s.GenericVehicleLoadingId, s.GenericDriverReturnId,
           s.ShortageDate, s.ExpectedAmount, s.ActualAmount, s.ShortageAmount,
           s.Status, s.Reason, s.ResolvedBy, s.ResolvedAt,
           s.Notes, s.CreatedBy, s.CreatedAt
    FROM GenericDriverShortages s
    LEFT JOIN GenericDrivers d ON d.genericdriverid = s.GenericDriverId AND lower(d.farmid) = lower(s.FarmId)
    WHERE lower(s.FarmId) = lower(p_farmid)
      AND (p_status IS NULL OR s.Status = p_status)
    ORDER BY s.CreatedAt DESC;
$$;

CREATE OR REPLACE FUNCTION spgenericdrivershortage_resolve(
    p_farmid TEXT, p_id INT, p_status VARCHAR, p_reason VARCHAR, p_resolvedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE GenericDriverShortages SET Status = p_status, Reason = p_reason,
        ResolvedBy = p_resolvedby, ResolvedAt = NOW()
    WHERE GenericDriverShortageId = p_id AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Enhanced approve+reconcile with financial posting
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericdriverreturn_approvereconcile(text, int, text);

CREATE OR REPLACE FUNCTION spgenericdriverreturn_approvereconcile(
    p_farmid TEXT, p_id INT, p_approvedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_return RECORD;
    v_loadingid INT;
    v_driverid INT;
    v_loading RECORD;
    v_saleid INT;
    v_cashaccountid INT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    SELECT * INTO v_return FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);
    IF v_return IS NULL THEN RAISE EXCEPTION 'Driver return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.Status <> 'Draft' THEN RAISE EXCEPTION 'Return can only be approved from Draft.' USING ERRCODE = 'P0001'; END IF;

    v_loadingid := v_return.GenericVehicleLoadingId;

    SELECT * INTO v_loading FROM GenericVehicleLoadings WHERE GenericVehicleLoadingId = v_loadingid AND lower(FarmId) = lower(p_farmid);
    v_driverid := v_loading.GenericDriverId;

    -- Get default cash account
    SELECT ca.genericcashaccountid INTO v_cashaccountid
    FROM genericcashaccounts ca WHERE lower(ca.farmid) = lower(p_farmid) AND ca.isactive = TRUE
    ORDER BY ca.genericcashaccountid LIMIT 1;

    -- ===================== INVENTORY =====================
    -- Restore returned stock (returned products go back to warehouse)
    INSERT INTO GenericStockMovements (FarmId, GenericProductId, MovementDate, MovementType, Quantity, UnitCost, ReferenceType, ReferenceId, Reason, CreatedBy, ApprovedBy, ApprovedAt)
    SELECT p_farmid, i.GenericProductId, v_return.ReturnDate, 'ReturnIn',
           i.QuantityReturned, i.UnitPrice,
           'DriverReturn', p_id,
           'Returned from delivery — ' || COALESCE(i.ProductName, ''),
           p_approvedby, p_approvedby, v_now
    FROM GenericDriverReturnItems i
    WHERE i.GenericDriverReturnId = p_id AND i.QuantityReturned > 0;

    UPDATE GenericProducts p SET CurrentStock = p.CurrentStock + x.qty, UpdatedAt = v_now
    FROM (SELECT i.GenericProductId, SUM(i.QuantityReturned) AS qty
          FROM GenericDriverReturnItems i WHERE i.GenericDriverReturnId = p_id
          GROUP BY i.GenericProductId HAVING SUM(i.QuantityReturned) > 0) x
    WHERE x.GenericProductId = p.GenericProductId AND p.TrackInventory = TRUE AND lower(p.FarmId) = lower(p_farmid);

    -- ===================== SALES POSTING =====================
    -- Create a sale for each customer (Detailed mode) or one sale (Summary/OneCustomer)
    IF v_return.SalesPostingMode = 'Detailed' THEN
        -- Per-customer sales from customer breakdown
        DECLARE v_cs RECORD;
        BEGIN
            FOR v_cs IN SELECT * FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id LOOP
                INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
                VALUES (p_farmid, v_return.ReturnDate, v_cs.GenericCustomerId, 'DeliverySale',
                    v_cs.TotalAmount, 0, 0, v_cs.TotalAmount,
                    v_cs.CashPaid + v_cs.MoMoPaid + v_cs.BankPaid, v_cs.CreditAmount,
                    CASE WHEN v_cs.CreditAmount <= 0 THEN 'Paid' ELSE 'Partial' END,
                    'Cash', v_cashaccountid, 'Approved',
                    'Delivery sale — DR#' || p_id || COALESCE(' — ' || v_cs.CustomerLabel, ''),
                    p_approvedby, p_approvedby, v_now, v_now)
                RETURNING GenericSaleId INTO v_saleid;

                -- Link back
                UPDATE GenericDriverReturnCustomerSales SET GeneratedSaleId = v_saleid WHERE GenericDriverReturnCustomerSaleId = v_cs.GenericDriverReturnCustomerSaleId;
            END LOOP;
        END;
    ELSE
        -- Summary/OneCustomer: one sale for the total
        INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
        VALUES (p_farmid, v_return.ReturnDate, v_return.PrimaryCustomerId, 'DeliverySale',
            v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected + v_return.CreditSalesAmount,
            0, 0,
            v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected + v_return.CreditSalesAmount,
            v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected,
            v_return.CreditSalesAmount,
            CASE WHEN v_return.CreditSalesAmount <= 0 THEN 'Paid' ELSE 'Partial' END,
            'Cash', v_cashaccountid, 'Approved',
            'Delivery sale (summary) — DR#' || p_id,
            p_approvedby, p_approvedby, v_now, v_now)
        RETURNING GenericSaleId INTO v_saleid;
    END IF;

    -- ===================== CASH POSTING =====================
    -- Cash collected goes to cash account
    IF v_cashaccountid IS NOT NULL AND (v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected) > 0 THEN
        INSERT INTO GenericCashTransactions (FarmId, GenericCashAccountId, TransactionDate, TransactionType, SourceType, SourceId, Amount, BalanceAfterTransaction, Description, CreatedBy, ApprovedBy, ApprovedAt)
        SELECT p_farmid, v_cashaccountid, v_return.ReturnDate, 'CashIn',
               'DriverReturn', p_id,
               v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected,
               ca.CurrentBalance + v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected,
               'Delivery collections — DR#' || p_id,
               p_approvedby, p_approvedby, v_now
        FROM GenericCashAccounts ca WHERE ca.GenericCashAccountId = v_cashaccountid AND lower(ca.FarmId) = lower(p_farmid);

        UPDATE GenericCashAccounts SET CurrentBalance = CurrentBalance + v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected, UpdatedAt = v_now
        WHERE GenericCashAccountId = v_cashaccountid AND lower(FarmId) = lower(p_farmid);
    END IF;

    -- ===================== EXPENSES POSTING =====================
    -- Create expenses for delivery costs
    IF v_return.ApprovedDeliveryExpenses > 0 THEN
        INSERT INTO GenericExpenses (FarmId, ExpenseDate, GenericExpenseCategoryId, Amount, Description, PaymentMethod, Status, SourceType, SourceId, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt, UpdatedAt)
        VALUES (p_farmid, v_return.ReturnDate, NULL,
            v_return.ApprovedDeliveryExpenses,
            'Delivery expenses — DR#' || p_id || COALESCE(' — ' || v_loading.DriverName, ''),
            'Cash', 'Approved', 'DriverReturn', p_id,
            p_approvedby, p_approvedby, v_now, v_now, v_now);
    END IF;

    -- ===================== SHORTAGE TRACKING =====================
    IF v_return.ShortageAmount > 0 THEN
        INSERT INTO GenericDriverShortages (FarmId, GenericDriverId, GenericVehicleLoadingId, GenericDriverReturnId,
            ShortageDate, ExpectedAmount, ActualAmount, ShortageAmount, Notes, CreatedBy)
        VALUES (p_farmid, v_driverid, v_loadingid, p_id,
            v_return.ReturnDate::date, v_return.TotalExpectedCash, v_return.TotalAccountedFor,
            v_return.ShortageAmount,
            'Auto-created from driver return #' || p_id, p_approvedby);
    END IF;

    -- ===================== STATUS UPDATES =====================
    UPDATE GenericDriverReturns SET Status = 'Approved', ApprovedBy = p_approvedby, ApprovedAt = v_now
    WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);

    UPDATE GenericVehicleLoadings SET Status = 'Reconciled'
    WHERE GenericVehicleLoadingId = v_loadingid AND lower(FarmId) = lower(p_farmid);
END;
$$;
