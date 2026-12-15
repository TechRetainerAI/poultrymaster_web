-- =============================================================================
-- 645  Order-aware delivery reconciliation + advance payments
--
-- Enhances the approve-reconcile SP to:
--   1. Generate per-customer sales from delivery assignments (not just customer breakdown)
--   2. Apply customer advance payments to generated sales
--   3. Update delivery assignments with generated sale IDs
--   4. Handle mixed delivery (order sales + direct sales in one return)
--
-- Also adds:
--   GenericCustomerOrders.AdvancePaymentReceived  - track actual advance received
--   spgenericcustomerorder_recordadvance          - record advance payment
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add advance tracking column
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericcustomerorders' AND column_name = 'advancepaymentreceived') THEN
        ALTER TABLE GenericCustomerOrders ADD COLUMN AdvancePaymentReceived DECIMAL(14,2) DEFAULT 0;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Record advance payment against an order
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcustomerorder_recordadvance(
    p_farmid TEXT, p_orderid INT, p_amount DECIMAL, p_paymentmethod VARCHAR, p_reference VARCHAR, p_recordedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_order RECORD;
    v_cashaccountid INT;
BEGIN
    SELECT * INTO v_order FROM GenericCustomerOrders WHERE GenericCustomerOrderId = p_orderid AND lower(FarmId) = lower(p_farmid);
    IF v_order IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;

    -- Update advance amount
    UPDATE GenericCustomerOrders SET
        AdvancePaymentReceived = COALESCE(AdvancePaymentReceived, 0) + p_amount,
        PaymentStatus = CASE
            WHEN COALESCE(AdvancePaymentReceived, 0) + p_amount >= TotalAmount THEN 'Paid'
            WHEN COALESCE(AdvancePaymentReceived, 0) + p_amount > 0 THEN 'AdvancePaid'
            ELSE PaymentStatus
        END,
        UpdatedAt = NOW()
    WHERE GenericCustomerOrderId = p_orderid AND lower(FarmId) = lower(p_farmid);

    -- Record cash transaction if cash account exists
    SELECT ca.GenericCashAccountId INTO v_cashaccountid
    FROM GenericCashAccounts ca WHERE lower(ca.FarmId) = lower(p_farmid) AND ca.IsActive = TRUE
    ORDER BY ca.GenericCashAccountId LIMIT 1;

    IF v_cashaccountid IS NOT NULL THEN
        INSERT INTO GenericCashTransactions (FarmId, GenericCashAccountId, TransactionDate, TransactionType, SourceType, SourceId, Amount, BalanceAfterTransaction, Description, CreatedBy, ApprovedBy, ApprovedAt)
        SELECT p_farmid, v_cashaccountid, NOW(), 'CashIn',
               'CustomerOrderAdvance', p_orderid, p_amount,
               ca.CurrentBalance + p_amount,
               'Customer advance — Order #' || p_orderid || COALESCE(' — ' || p_reference, ''),
               p_recordedby, p_recordedby, NOW()
        FROM GenericCashAccounts ca WHERE ca.GenericCashAccountId = v_cashaccountid AND lower(ca.FarmId) = lower(p_farmid);

        UPDATE GenericCashAccounts SET CurrentBalance = CurrentBalance + p_amount, UpdatedAt = NOW()
        WHERE GenericCashAccountId = v_cashaccountid AND lower(FarmId) = lower(p_farmid);
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Enhanced approve-reconcile: generate sales per delivery assignment
--    This REPLACES the 638 version to handle order-based delivery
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
    v_deliverytype VARCHAR;
    v_da RECORD;
BEGIN
    SELECT * INTO v_return FROM GenericDriverReturns WHERE GenericDriverReturnId = p_id AND lower(FarmId) = lower(p_farmid);
    IF v_return IS NULL THEN RAISE EXCEPTION 'Driver return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.Status <> 'Draft' THEN RAISE EXCEPTION 'Return can only be approved from Draft.' USING ERRCODE = 'P0001'; END IF;

    v_loadingid := v_return.GenericVehicleLoadingId;

    SELECT * INTO v_loading FROM GenericVehicleLoadings WHERE GenericVehicleLoadingId = v_loadingid AND lower(FarmId) = lower(p_farmid);
    v_driverid := v_loading.GenericDriverId;
    v_deliverytype := COALESCE(v_loading.DeliveryType, 'DirectSales');

    -- Get default cash account
    SELECT ca.GenericCashAccountId INTO v_cashaccountid
    FROM GenericCashAccounts ca WHERE lower(ca.FarmId) = lower(p_farmid) AND ca.IsActive = TRUE
    ORDER BY ca.GenericCashAccountId LIMIT 1;

    -- ===================== INVENTORY =====================
    -- Restore returned stock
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
    IF v_deliverytype IN ('CustomerOrder', 'Mixed') THEN
        -- Generate a sale per fulfilled delivery assignment
        FOR v_da IN
            SELECT da.* FROM GenericDeliveryAssignments da
            WHERE da.GenericVehicleLoadingId = v_loadingid AND lower(da.FarmId) = lower(p_farmid)
              AND da.AssignmentStatus IN ('Delivered', 'PartiallyDelivered')
              AND da.GeneratedSaleId IS NULL
        LOOP
            DECLARE
                v_order RECORD;
                v_delivered_total DECIMAL;
                v_advance_to_apply DECIMAL;
            BEGIN
                SELECT * INTO v_order FROM GenericCustomerOrders WHERE GenericCustomerOrderId = v_da.GenericCustomerOrderId;

                SELECT COALESCE(SUM(dai.DeliveredQuantity * dai.UnitPrice), 0) INTO v_delivered_total
                FROM GenericDeliveryAssignmentItems dai WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId AND dai.DeliveredQuantity > 0;

                -- Calculate advance to apply
                v_advance_to_apply := LEAST(COALESCE(v_order.AdvancePaymentReceived, 0), v_delivered_total);

                INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
                VALUES (p_farmid, v_return.ReturnDate, v_order.GenericCustomerId, 'DeliverySale',
                    v_delivered_total, 0, 0, v_delivered_total,
                    v_da.CustomerPaymentAmount + v_advance_to_apply,
                    GREATEST(v_delivered_total - v_da.CustomerPaymentAmount - v_advance_to_apply, 0),
                    CASE WHEN v_delivered_total <= v_da.CustomerPaymentAmount + v_advance_to_apply THEN 'Paid' ELSE 'Partial' END,
                    COALESCE(v_da.PaymentMethod, 'Cash'), v_cashaccountid, 'Approved',
                    'Order delivery sale — Order #' || v_da.GenericCustomerOrderId || ' DR#' || p_id,
                    p_approvedby, p_approvedby, v_now, v_now)
                RETURNING GenericSaleId INTO v_saleid;

                -- Link assignment to sale
                UPDATE GenericDeliveryAssignments SET GeneratedSaleId = v_saleid
                WHERE GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;

                -- Update order payment status
                UPDATE GenericCustomerOrders SET
                    PaymentStatus = CASE
                        WHEN v_delivered_total <= v_da.CustomerPaymentAmount + v_advance_to_apply THEN 'Paid'
                        WHEN v_da.CustomerPaymentAmount + v_advance_to_apply > 0 THEN 'PartiallyPaid'
                        ELSE PaymentStatus
                    END,
                    UpdatedAt = v_now
                WHERE GenericCustomerOrderId = v_da.GenericCustomerOrderId AND lower(FarmId) = lower(p_farmid);
            END;
        END LOOP;
    END IF;

    -- Direct sales posting (from customer breakdown — same as before)
    IF v_deliverytype IN ('DirectSales', 'Mixed') THEN
        IF v_return.SalesPostingMode = 'Detailed' THEN
            DECLARE v_cs RECORD;
            BEGIN
                FOR v_cs IN SELECT * FROM GenericDriverReturnCustomerSales WHERE GenericDriverReturnId = p_id LOOP
                    INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
                    VALUES (p_farmid, v_return.ReturnDate, v_cs.GenericCustomerId, 'DeliverySale',
                        v_cs.TotalAmount, 0, 0, v_cs.TotalAmount,
                        v_cs.CashPaid + v_cs.MoMoPaid + v_cs.BankPaid, v_cs.CreditAmount,
                        CASE WHEN v_cs.CreditAmount <= 0 THEN 'Paid' ELSE 'Partial' END,
                        'Cash', v_cashaccountid, 'Approved',
                        'Direct delivery sale — DR#' || p_id || COALESCE(' — ' || v_cs.CustomerLabel, ''),
                        p_approvedby, p_approvedby, v_now, v_now)
                    RETURNING GenericSaleId INTO v_saleid;

                    UPDATE GenericDriverReturnCustomerSales SET GeneratedSaleId = v_saleid WHERE GenericDriverReturnCustomerSaleId = v_cs.GenericDriverReturnCustomerSaleId;
                END LOOP;
            END;
        ELSE
            -- Summary/OneCustomer mode
            DECLARE v_sale_total DECIMAL;
            BEGIN
                v_sale_total := v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected + v_return.CreditSalesAmount;
                IF v_sale_total > 0 AND v_return.PrimaryCustomerId IS NOT NULL THEN
                    INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
                    VALUES (p_farmid, v_return.ReturnDate, v_return.PrimaryCustomerId, 'DeliverySale',
                        v_sale_total, 0, 0, v_sale_total,
                        v_return.CashCollected + v_return.MoMoCollected + v_return.BankCollected,
                        v_return.CreditSalesAmount,
                        CASE WHEN v_return.CreditSalesAmount <= 0 THEN 'Paid' ELSE 'Partial' END,
                        'Cash', v_cashaccountid, 'Approved',
                        'Delivery sale (summary) — DR#' || p_id,
                        p_approvedby, p_approvedby, v_now, v_now)
                    RETURNING GenericSaleId INTO v_saleid;
                END IF;
            END;
        END IF;
    END IF;

    -- ===================== CASH POSTING =====================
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
