-- =============================================================================
-- 675  Comprehensive fix for purchase approval errors.
--
--      Problems fixed:
--      1. genericexpensecategoryid NOT NULL — resolve from company categories
--      2. paymentstatus GENERATED ALWAYS — already removed by 674, confirmed
--      3. balance column — added by 671
--      4. Missing category: auto-create "Inventory Purchases" if none exists
--
--      The SP is rewritten in full so every column matches the current schema.
-- =============================================================================

-- Helper: resolve the company's expense category for purchase-generated expenses.
-- Uses "Inventory Purchases" if it exists, otherwise the first active category,
-- otherwise creates "Inventory Purchases" and returns its ID.
CREATE OR REPLACE FUNCTION fngeneric_purchaseexpensecategory(p_farmid TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    -- Prefer "Inventory Purchases"
    SELECT genericexpensecategoryid INTO v_id
    FROM genericexpensecategories
    WHERE farmid = p_farmid AND lower(name) = 'inventory purchases' AND isactive = TRUE AND isdeleted = FALSE
    LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;

    -- Fall back to first active category
    SELECT genericexpensecategoryid INTO v_id
    FROM genericexpensecategories
    WHERE farmid = p_farmid AND isactive = TRUE AND isdeleted = FALSE
    ORDER BY genericexpensecategoryid LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;

    -- Create one
    INSERT INTO genericexpensecategories (farmid, name, description, isactive, isdeleted, createdat)
    VALUES (p_farmid, 'Inventory Purchases', 'Auto-created for purchase-generated expenses', TRUE, FALSE, (now() AT TIME ZONE 'utc'))
    RETURNING genericexpensecategoryid INTO v_id;
    RETURN v_id;
END;
$$;

-- Rewrite spgenericpurchase_approve with all fixes
CREATE OR REPLACE FUNCTION spgenericpurchase_approve(
    p_genericpurchaseid integer, p_farmid text, p_approvedby text DEFAULT NULL
) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_status TEXT;
    v_supplierid INT;
    v_cashaccountid INT;
    v_amountpaid NUMERIC;
    v_balance NUMERIC;
    v_purchasedate TIMESTAMP;
    v_invoicenumber TEXT;
    v_totalamount NUMERIC;
    v_taxamount NUMERIC;
    v_cashnewbalance NUMERIC := NULL;
    v_cashallowneg BOOLEAN;
    v_cashcurrent NUMERIC;
    v_suppliernewbalance NUMERIC;
    v_expenseid INT;
    v_suppliername TEXT;
    v_autotax BOOLEAN := FALSE;
    v_total_recoverable NUMERIC := 0;
    v_total_nonrecoverable NUMERIC := 0;
    v_pretax_amount NUMERIC;
    v_catid INT;
BEGIN
    -- Idempotent
    IF EXISTS (SELECT 1 FROM genericpurchases pu WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid AND pu.status = 'Approved') THEN
        RETURN;
    END IF;

    SELECT pu.status, pu.genericsupplierid, pu.genericcashaccountid,
           pu.amountpaid, pu.balance, pu.purchasedate, pu.invoicenumber, pu.totalamount, pu.taxamount
    INTO v_status, v_supplierid, v_cashaccountid,
         v_amountpaid, v_balance, v_purchasedate, v_invoicenumber, v_totalamount, v_taxamount
    FROM genericpurchases pu
    WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid AND pu.isdeleted = FALSE LIMIT 1;

    IF v_status IS NULL THEN RAISE EXCEPTION 'Purchase % not found.', p_genericpurchaseid; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Purchase cannot be approved from status %.', v_status; END IF;
    IF (v_amountpaid > 0 AND v_cashaccountid IS NULL) THEN RAISE EXCEPTION 'AmountPaid > 0 but no cash account set.'; END IF;
    IF (v_balance > 0 AND v_supplierid IS NULL) THEN RAISE EXCEPTION 'Unpaid balance but no supplier attached.'; END IF;

    -- Check auto-tax
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    IF v_supplierid IS NOT NULL THEN
        SELECT s.suppliername INTO v_suppliername FROM genericsuppliers s WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid;
    END IF;

    -- Cash overdraft check
    IF (v_amountpaid > 0) THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_cashallowneg, v_cashcurrent
        FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid LIMIT 1;
        IF v_cashcurrent IS NULL THEN RAISE EXCEPTION 'Cash account not found.'; END IF;
        v_cashnewbalance := v_cashcurrent - v_amountpaid;
        IF (v_cashnewbalance < 0 AND v_cashallowneg = FALSE) THEN RAISE EXCEPTION 'Would push cash account negative.'; END IF;
    END IF;

    -- Calculate recoverable/non-recoverable totals
    IF v_autotax THEN
        SELECT COALESCE(SUM(COALESCE(i.RecoverableAmount, 0)), 0),
               COALESCE(SUM(COALESCE(i.NonRecoverableAmount, 0)), 0)
        INTO v_total_recoverable, v_total_nonrecoverable
        FROM GenericPurchaseItems i
        WHERE i.GenericPurchaseId = p_genericpurchaseid;
    END IF;

    v_pretax_amount := v_totalamount - COALESCE(v_taxamount, 0);

    -- Resolve expense category for this company
    v_catid := fngeneric_purchaseexpensecategory(p_farmid);

    -- Mark approved
    UPDATE genericpurchases pu SET status = 'Approved', approvedby = p_approvedby,
           approvedat = (now() AT TIME ZONE 'utc'), updatedat = (now() AT TIME ZONE 'utc')
    WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid;

    -- Inventory: stock in with TAX-ADJUSTED unit cost
    IF v_autotax THEN
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat)
        SELECT p_farmid, i.genericproductid, v_purchasedate, 'PurchaseIn',
               i.quantity * i.unitfactor,
               (i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0)) / NULLIF(i.quantity * i.unitfactor, 0),
               i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0),
               'Purchase', p_genericpurchaseid,
               'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text)
                   || CASE WHEN i.purchaseunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.purchaseunit || ')' ELSE '' END,
               p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc')
        FROM genericpurchaseitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericpurchaseid = p_genericpurchaseid AND p.trackinventory = TRUE;
    ELSE
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat)
        SELECT p_farmid, i.genericproductid, v_purchasedate, 'PurchaseIn',
               i.quantity * i.unitfactor, i.unitcost / i.unitfactor, i.unitcost * i.quantity,
               'Purchase', p_genericpurchaseid,
               'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text)
                   || CASE WHEN i.purchaseunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.purchaseunit || ')' ELSE '' END,
               p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc')
        FROM genericpurchaseitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericpurchaseid = p_genericpurchaseid AND p.trackinventory = TRUE;
    END IF;

    UPDATE genericproducts p SET currentstock = p.currentstock + x.qty, updatedat = (now() AT TIME ZONE 'utc')
    FROM (SELECT i.genericproductid, SUM(i.quantity * i.unitfactor) AS qty
          FROM genericpurchaseitems i WHERE i.genericpurchaseid = p_genericpurchaseid AND i.farmid = p_farmid GROUP BY i.genericproductid) x
    WHERE x.genericproductid = p.genericproductid AND p.trackinventory = TRUE AND p.farmid = p_farmid;

    -- Cash out
    IF (v_amountpaid > 0) THEN
        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_cashaccountid, v_purchasedate, 'CashOut', 'Purchase', p_genericpurchaseid, -v_amountpaid, v_cashnewbalance, 'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'));
        UPDATE genericcashaccounts ca SET currentbalance = v_cashnewbalance, updatedat = (now() AT TIME ZONE 'utc') WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid;
    END IF;

    -- Supplier ledger
    IF (v_balance > 0 AND v_supplierid IS NOT NULL) THEN
        SELECT s.currentbalance + v_balance INTO v_suppliernewbalance FROM genericsuppliers s WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid LIMIT 1;
        INSERT INTO genericsupplierledger (farmid, genericsupplierid, transactiondate, transactiontype, purchaseid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_supplierid, v_purchasedate, 'PurchaseCredit', p_genericpurchaseid, 0, v_balance, v_suppliernewbalance, 'Credit on purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby);
        UPDATE genericsuppliers s SET currentbalance = v_suppliernewbalance, updatedat = (now() AT TIME ZONE 'utc') WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid;
    END IF;

    -- Auto-create expense (675: include genericexpensecategoryid, exclude paymentstatus)
    IF v_autotax AND v_total_recoverable > 0 THEN
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, pretaxamount, taxamount, taxrate, taxmode, recoverability, recoverableamount, nonrecoverableamount, amountpaid, balance, paymentmethod, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate, v_catid,
                v_pretax_amount + v_total_nonrecoverable,
                v_pretax_amount,
                COALESCE(v_taxamount, 0), NULL, 'Auto', 'PartiallyRecoverable',
                v_total_recoverable, v_total_nonrecoverable,
                v_amountpaid, v_balance,
                CASE WHEN v_amountpaid > 0 THEN 'Cash' ELSE 'Credit' END,
                v_cashaccountid, v_supplierid,
                'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE(' — ' || v_suppliername, ''),
                'Auto-created from purchase approval', 'Approved', 'Purchase', p_genericpurchaseid,
                p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'))
        RETURNING genericexpenseid INTO v_expenseid;
    ELSE
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, amountpaid, balance, paymentmethod, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate, v_catid, COALESCE(v_totalamount, v_amountpaid + v_balance),
                v_amountpaid, v_balance,
                CASE WHEN v_amountpaid > 0 THEN 'Cash' ELSE 'Credit' END,
                v_cashaccountid, v_supplierid,
                'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE(' — ' || v_suppliername, ''),
                'Auto-created from purchase approval', 'Approved', 'Purchase', p_genericpurchaseid,
                p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'))
        RETURNING genericexpenseid INTO v_expenseid;
    END IF;

    UPDATE genericpurchases pu SET genericexpenseid = v_expenseid WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid;

    -- Supplier payment
    IF (v_amountpaid > 0 AND v_supplierid IS NOT NULL) THEN
        INSERT INTO genericsupplierpayments (farmid, genericsupplierid, paymentdate, amount, paymentmethod, genericcashaccountid, referenceno, notes, status, linkedpurchaseid, linkedexpenseid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_supplierid, v_purchasedate, v_amountpaid, 'Cash', v_cashaccountid, v_invoicenumber, 'Auto-created from purchase #' || p_genericpurchaseid::text, 'Approved', p_genericpurchaseid, v_expenseid, p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'));
    END IF;

    -- Tax financial recognition (630)
    IF v_autotax AND COALESCE(v_taxamount, 0) > 0 THEN
        -- Output tax / input tax entries in the tax ledger
        INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
        VALUES (p_farmid, v_purchasedate, 'InputTax', 'Purchase', p_genericpurchaseid, NULL, COALESCE(v_taxamount, 0), 0,
                'Purchase tax on ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, (now() AT TIME ZONE 'utc'));

        IF v_total_recoverable > 0 THEN
            INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
            VALUES (p_farmid, v_purchasedate, 'InputTaxCredit', 'Purchase', p_genericpurchaseid, NULL, v_total_recoverable, 0,
                    'Recoverable tax on ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, (now() AT TIME ZONE 'utc'));
        END IF;
    END IF;

    -- P&L recognition (519/526)
    INSERT INTO genericpnl (farmid, transactiondate, transactiontype, referencetype, referenceid, description, revenue, expense, createdby, createdat)
    VALUES (p_farmid, v_purchasedate, 'Purchase', 'Purchase', p_genericpurchaseid,
            'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE(' — ' || v_suppliername, ''),
            0, v_pretax_amount + v_total_nonrecoverable, p_approvedby, (now() AT TIME ZONE 'utc'));
END;
$$;
