-- =============================================================================
-- 652  Auto-fulfill customer orders when driver return is approved
--
-- When a delivery run is reconciled, automatically:
--   1. Mark all assigned orders as Delivered (based on return items)
--   2. Update order fulfillment quantities
--   3. Transition order status to Fulfilled/PartiallyFulfilled
--   4. Generate sales per customer order
-- =============================================================================

-- Update the approve-reconcile to auto-fulfill delivery assignments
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

    SELECT ca.GenericCashAccountId INTO v_cashaccountid
    FROM GenericCashAccounts ca WHERE lower(ca.FarmId) = lower(p_farmid) AND ca.IsActive = TRUE
    ORDER BY ca.GenericCashAccountId LIMIT 1;

    -- ===================== INVENTORY =====================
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

    -- ===================== AUTO-FULFILL DELIVERY ASSIGNMENTS =====================
    IF v_deliverytype IN ('CustomerOrder', 'Mixed') THEN
        -- Auto-mark all Assigned delivery assignments as Delivered
        -- Use the return items to determine what was sold vs returned
        FOR v_da IN
            SELECT da.* FROM GenericDeliveryAssignments da
            WHERE da.GenericVehicleLoadingId = v_loadingid AND lower(da.FarmId) = lower(p_farmid)
              AND da.AssignmentStatus IN ('Assigned', 'Loaded', 'OutForDelivery')
              AND da.GeneratedSaleId IS NULL
        LOOP
            -- Mark assignment items as delivered (full delivery by default)
            UPDATE GenericDeliveryAssignmentItems dai
            SET DeliveredQuantity = dai.AssignedQuantity, LoadedQuantity = dai.AssignedQuantity
            WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId
              AND dai.DeliveredQuantity = 0;

            -- Calculate delivered value
            DECLARE v_delivered_total DECIMAL;
            BEGIN
                SELECT COALESCE(SUM(dai.DeliveredQuantity * dai.UnitPrice), 0) INTO v_delivered_total
                FROM GenericDeliveryAssignmentItems dai WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;

                -- Update assignment status
                UPDATE GenericDeliveryAssignments SET
                    AssignmentStatus = 'Delivered',
                    DeliveryOutcome = 'Full',
                    ActualDeliveredValue = v_delivered_total,
                    ActualDeliveryDate = v_now,
                    FulfilledBy = p_approvedby, FulfilledAt = v_now
                WHERE GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;

                -- Update order item fulfilled quantities
                UPDATE GenericCustomerOrderItems oi
                SET FulfilledQuantity = FulfilledQuantity + dai.DeliveredQuantity
                FROM GenericDeliveryAssignmentItems dai
                WHERE dai.GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId
                  AND oi.GenericCustomerOrderId = v_da.GenericCustomerOrderId
                  AND lower(oi.FarmId) = lower(p_farmid)
                  AND oi.GenericProductId = dai.GenericProductId
                  AND dai.DeliveredQuantity > 0;

                -- Generate sale for this order
                DECLARE
                    v_order RECORD;
                    v_advance_to_apply DECIMAL;
                BEGIN
                    SELECT * INTO v_order FROM GenericCustomerOrders WHERE GenericCustomerOrderId = v_da.GenericCustomerOrderId;
                    v_advance_to_apply := LEAST(COALESCE(v_order.AdvancePaymentReceived, 0), v_delivered_total);

                    IF v_delivered_total > 0 THEN
                        INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, SalesType, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, Status, Notes, CreatedBy, ApprovedBy, ApprovedAt, CreatedAt)
                        VALUES (p_farmid, v_return.ReturnDate, v_order.GenericCustomerId, 'DeliverySale',
                            v_delivered_total, 0, 0, v_delivered_total,
                            v_advance_to_apply,
                            GREATEST(v_delivered_total - v_advance_to_apply, 0),
                            CASE WHEN v_delivered_total <= v_advance_to_apply THEN 'Paid' ELSE 'Partial' END,
                            'Cash', v_cashaccountid, 'Approved',
                            'Order delivery — Order #' || v_da.GenericCustomerOrderId || ' DR#' || p_id,
                            p_approvedby, p_approvedby, v_now, v_now)
                        RETURNING GenericSaleId INTO v_saleid;

                        UPDATE GenericDeliveryAssignments SET GeneratedSaleId = v_saleid
                        WHERE GenericDeliveryAssignmentId = v_da.GenericDeliveryAssignmentId;
                    END IF;
                END;

                -- Update order status
                UPDATE GenericCustomerOrders o SET
                    OrderStatus = CASE
                        WHEN (SELECT COALESCE(SUM(oi.FulfilledQuantity), 0) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
                             >= (SELECT COALESCE(SUM(oi.OrderedQuantity - oi.CancelledQuantity), 0) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
                        THEN 'Fulfilled'
                        ELSE 'PartiallyFulfilled'
                    END,
                    FulfillmentStatus = CASE
                        WHEN (SELECT COALESCE(SUM(oi.FulfilledQuantity), 0) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
                             >= (SELECT COALESCE(SUM(oi.OrderedQuantity - oi.CancelledQuantity), 0) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
                        THEN 'Fulfilled'
                        ELSE 'PartiallyFulfilled'
                    END,
                    FulfilledAt = CASE
                        WHEN (SELECT COALESCE(SUM(oi.FulfilledQuantity), 0) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
                             >= (SELECT COALESCE(SUM(oi.OrderedQuantity - oi.CancelledQuantity), 0) FROM GenericCustomerOrderItems oi WHERE oi.GenericCustomerOrderId = o.GenericCustomerOrderId)
                        THEN v_now ELSE o.FulfilledAt
                    END,
                    UpdatedAt = v_now
                WHERE o.GenericCustomerOrderId = v_da.GenericCustomerOrderId AND lower(o.FarmId) = lower(p_farmid);
            END;
        END LOOP;
    END IF;

    -- ===================== DIRECT SALES POSTING =====================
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
