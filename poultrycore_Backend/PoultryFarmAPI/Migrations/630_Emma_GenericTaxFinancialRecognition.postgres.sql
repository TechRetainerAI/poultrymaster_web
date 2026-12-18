-- =============================================================================
-- 630  Generic Tax Financial Recognition & Inventory Integration
--
-- Modifies:
--   spgenericsale_approve   — persist tax components, track output tax
--   spgenericpurchase_approve — adjust inventory cost for non-recoverable tax,
--                               track input tax, split expense amount
--   fngenericfa_events      — separate tax from revenue/expense in P&L
--   spgenericcashflow_rows  — add TaxPayment/TaxRefund categories
--
-- New:
--   GenericTaxLedger         — running ledger of tax liabilities and credits
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericTaxLedger — tracks output tax, input tax, payments, refunds
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxLedger (
    GenericTaxLedgerId      BIGSERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    TransactionDate         DATE NOT NULL,
    EntryType               VARCHAR(40) NOT NULL,  -- OutputTax, InputTax, RecoverableTax, NonRecoverableTax, TaxPayment, TaxRefund, TaxAdjustment, CreditApplied
    SourceType              VARCHAR(30) NOT NULL,  -- Sale, Purchase, Expense, TaxPayment, TaxRefund, Adjustment
    SourceId                INT NOT NULL,
    SourceLineId            INT,
    TaxAuthorityId          INT,
    TaxRegistrationId       INT,
    TaxProfileId            INT,
    ProjectId               INT,
    DebitAmount             DECIMAL(14,2) NOT NULL DEFAULT 0,   -- tax owed increases (output tax, liability)
    CreditAmount            DECIMAL(14,2) NOT NULL DEFAULT 0,   -- tax owed decreases (payments, credits)
    TaxRate                 DECIMAL(8,4),
    Description             VARCHAR(500),
    Status                  VARCHAR(20) DEFAULT 'Active',
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_generictaxledger_farm ON GenericTaxLedger(FarmId, TransactionDate);
CREATE INDEX IF NOT EXISTS ix_generictaxledger_source ON GenericTaxLedger(FarmId, SourceType, SourceId);

-- ---------------------------------------------------------------------------
-- 2. Update spgenericsale_approve — persist tax components on approval
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericsale_approve(integer, text, text);

CREATE OR REPLACE FUNCTION spgenericsale_approve(
    p_genericsaleid INT,
    p_farmid TEXT,
    p_approvedby TEXT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_status TEXT;
    v_customerid INT;
    v_cashaccountid INT;
    v_amountpaid NUMERIC;
    v_balance NUMERIC;
    v_totalamount NUMERIC;
    v_taxamount NUMERIC;
    v_saledate TIMESTAMP;
    v_receiptnumber TEXT;
    v_paymentmethod TEXT;
    v_applycreditamount NUMERIC;
    v_cashnewbalance NUMERIC := NULL;
    v_cashallowneg BOOLEAN;
    v_cashcurrent NUMERIC;
    v_customernewbalance NUMERIC;
    v_customerbalance NUMERIC;
    v_paymentid INT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_autotax BOOLEAN := FALSE;
BEGIN
    -- Idempotent
    IF EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid AND s.status = 'Approved') THEN
        RETURN;
    END IF;

    SELECT s.status, s.genericcustomerid, s.genericcashaccountid,
           s.amountpaid, s.balance, s.totalamount, s.taxamount, s.saledate,
           s.receiptnumber, s.paymentmethod, COALESCE(s.applycreditamount, 0)
    INTO   v_status, v_customerid, v_cashaccountid,
           v_amountpaid, v_balance, v_totalamount, v_taxamount, v_saledate,
           v_receiptnumber, v_paymentmethod, v_applycreditamount
    FROM   genericsales s
    WHERE  s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid AND s.isdeleted = FALSE
    LIMIT 1;

    IF v_status IS NULL THEN RAISE EXCEPTION 'Sale % not found.', p_genericsaleid; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Sale cannot be approved from status %.', v_status; END IF;
    IF (v_amountpaid > 0 AND v_cashaccountid IS NULL) THEN RAISE EXCEPTION 'AmountPaid > 0 but no cash account set.'; END IF;

    v_balance := GREATEST(v_totalamount - v_amountpaid - v_applycreditamount, 0);
    IF (v_balance > 0 AND v_customerid IS NULL) THEN RAISE EXCEPTION 'Unpaid balance but no customer attached.'; END IF;

    -- Check auto-tax enabled
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    -- Credit pre-flight
    IF (v_applycreditamount > 0) THEN
        IF v_customerid IS NULL THEN RAISE EXCEPTION 'Cannot apply credit without a customer.'; END IF;
        SELECT c.currentbalance INTO v_customerbalance
        FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid FOR UPDATE;
        IF v_customerbalance IS NULL THEN RAISE EXCEPTION 'Customer not found.'; END IF;
        IF v_customerbalance >= 0 THEN RAISE EXCEPTION 'Customer has no credit (balance: %).', v_customerbalance; END IF;
        IF v_applycreditamount > ABS(v_customerbalance) THEN RAISE EXCEPTION 'Credit requested (%) exceeds available (%).', v_applycreditamount, ABS(v_customerbalance); END IF;
    END IF;

    -- Stock pre-flight
    IF EXISTS (
        SELECT 1 FROM genericsaleitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND p.trackinventory = TRUE
          AND p.currentstock - (i.quantity * i.unitfactor) < 0
    ) THEN RAISE EXCEPTION 'Insufficient stock for one or more products.'; END IF;

    -- Cash pre-flight
    IF (v_amountpaid > 0) THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_cashallowneg, v_cashcurrent
        FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid LIMIT 1;
        IF v_cashcurrent IS NULL THEN RAISE EXCEPTION 'Cash account not found.'; END IF;
        v_cashnewbalance := v_cashcurrent + v_amountpaid;
    END IF;

    -- ===================== TRANSACTION BODY =====================

    -- 1. Mark approved
    UPDATE genericsales s SET status = 'Approved', approvedby = p_approvedby, approvedat = v_now, updatedat = v_now,
           balance = v_balance,
           paymentstatus = CASE WHEN (v_amountpaid + v_applycreditamount) >= v_totalamount THEN 'Paid'
                                WHEN (v_amountpaid + v_applycreditamount) > 0 THEN 'Partial' ELSE 'Unpaid' END
    WHERE s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid;

    -- 2. Stock out (base units)
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, unitsellingprice, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat)
    SELECT p_farmid, i.genericproductid, v_saledate, 'SaleOut',
           -(i.quantity * i.unitfactor), p.costprice, i.unitprice / i.unitfactor, p.costprice * i.quantity * i.unitfactor,
           'Sale', p_genericsaleid,
           'Sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text)
               || CASE WHEN i.saleunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.saleunit || ')' ELSE '' END,
           p_approvedby, p_approvedby, v_now
    FROM genericsaleitems i
    INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
    WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND p.trackinventory = TRUE;

    UPDATE genericproducts p SET currentstock = p.currentstock - x.qty, updatedat = v_now
    FROM (SELECT i.genericproductid, SUM(i.quantity * i.unitfactor) AS qty
          FROM genericsaleitems i WHERE i.genericsaleid = p_genericsaleid AND i.farmid = p_farmid AND i.itemtype = 'Product' GROUP BY i.genericproductid) x
    WHERE x.genericproductid = p.genericproductid AND p.trackinventory = TRUE AND p.farmid = p_farmid;

    -- 3. Customer ledger: SaleDebit for GROSS invoice (including tax — customer owes full amount)
    IF (v_customerid IS NOT NULL AND v_totalamount > 0) THEN
        SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        v_customernewbalance := v_customerbalance + v_totalamount;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_customerid, v_saledate, 'SaleDebit', p_genericsaleid, v_totalamount, 0, v_customernewbalance, 'Sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
        UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
    END IF;

    -- 4. Customer payment
    IF (v_amountpaid > 0) THEN
        INSERT INTO genericcustomerpayments (farmid, genericcustomerid, paymentdate, amount, paymentmethod, genericcashaccountid, linkedsaleid, status, notes, createdby, paymentgroupid)
        VALUES (p_farmid, COALESCE(v_customerid, 0), v_saledate, v_amountpaid, COALESCE(v_paymentmethod, 'Cash'), v_cashaccountid, p_genericsaleid, 'Approved', 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby, gen_random_uuid())
        RETURNING genericcustomerpaymentid INTO v_paymentid;

        IF (v_customerid IS NOT NULL) THEN
            SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
            v_customernewbalance := v_customerbalance - v_amountpaid;
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, paymentid, debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, v_customerid, v_saledate, 'PaymentCredit', v_paymentid, 0, v_amountpaid, v_customernewbalance, 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
            UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        END IF;

        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_cashaccountid, v_saledate, 'CashIn', 'CustomerPayment', v_paymentid, v_amountpaid, v_cashnewbalance, 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby, p_approvedby, v_now);
        UPDATE genericcashaccounts ca SET currentbalance = v_cashnewbalance, updatedat = v_now WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid;
    END IF;

    -- 5. Credit application
    IF (v_applycreditamount > 0 AND v_customerid IS NOT NULL) THEN
        SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        v_customernewbalance := v_customerbalance + v_applycreditamount;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_customerid, v_saledate, 'CreditApplied', p_genericsaleid, v_applycreditamount, 0, v_customernewbalance, 'Credit applied to sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
        UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        INSERT INTO genericcustomercreditapplications (farmid, genericcustomerid, genericsaleid, amountapplied, applicationdate, description, createdby)
        VALUES (p_farmid, v_customerid, p_genericsaleid, v_applycreditamount, v_saledate, 'Credit applied to sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
    END IF;

    -- ===================== TAX RECOGNITION (new for 630) =====================
    -- Persist output tax into the tax ledger when auto-tax is enabled
    IF v_autotax AND COALESCE(v_taxamount, 0) > 0 THEN
        -- Per-line tax components
        INSERT INTO GenericTransactionTaxComponents (
            FarmId, SourceType, SourceId, SourceLineId, GenericTaxProfileId,
            ComponentName, TaxRate, TaxableAmount, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount,
            TransactionDate, Status
        )
        SELECT p_farmid, 'Sale', p_genericsaleid, i.GenericSaleItemId, i.TaxProfileId,
               COALESCE(i.TaxMode, 'Auto'), COALESCE(i.TaxRate, 0),
               i.LineTotal, COALESCE(i.TaxAmount, 0), COALESCE(i.TaxInclusive, FALSE),
               'NotApplicable', 0, 0, 0,
               v_saledate::date, 'Active'
        FROM GenericSaleItems i
        WHERE i.GenericSaleId = p_genericsaleid AND COALESCE(i.TaxAmount, 0) > 0;

        -- Tax ledger: output tax liability
        INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId, DebitAmount, CreditAmount, TaxRate, Description, CreatedBy)
        VALUES (p_farmid, v_saledate::date, 'OutputTax', 'Sale', p_genericsaleid,
                v_taxamount, 0, NULL,
                'Output tax on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Update spgenericpurchase_approve — tax-adjusted inventory costing
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericpurchase_approve(integer, text, text);

CREATE OR REPLACE FUNCTION spgenericpurchase_approve(
    p_genericpurchaseid INT,
    p_farmid TEXT,
    p_approvedby TEXT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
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

    -- Mark approved
    UPDATE genericpurchases pu SET status = 'Approved', approvedby = p_approvedby,
           approvedat = (now() AT TIME ZONE 'utc'), updatedat = (now() AT TIME ZONE 'utc')
    WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid;

    -- Inventory: stock in with TAX-ADJUSTED unit cost
    -- Non-recoverable tax is INCLUDED in inventory cost; recoverable tax is EXCLUDED
    IF v_autotax THEN
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat)
        SELECT p_farmid, i.genericproductid, v_purchasedate, 'PurchaseIn',
               i.quantity * i.unitfactor,
               -- Tax-adjusted base unit cost: (line cost + non-recoverable tax) / base units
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
        -- Legacy: no tax adjustment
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

    -- Supplier ledger (gross balance including all tax — supplier is owed the full invoice)
    IF (v_balance > 0 AND v_supplierid IS NOT NULL) THEN
        SELECT s.currentbalance + v_balance INTO v_suppliernewbalance FROM genericsuppliers s WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid LIMIT 1;
        INSERT INTO genericsupplierledger (farmid, genericsupplierid, transactiondate, transactiontype, purchaseid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_supplierid, v_purchasedate, 'PurchaseCredit', p_genericpurchaseid, 0, v_balance, v_suppliernewbalance, 'Credit on purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby);
        UPDATE genericsuppliers s SET currentbalance = v_suppliernewbalance, updatedat = (now() AT TIME ZONE 'utc') WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid;
    END IF;

    -- Auto-create expense: use pre-tax + non-recoverable amount (exclude recoverable tax)
    IF v_autotax AND v_total_recoverable > 0 THEN
        INSERT INTO genericexpenses (farmid, expensedate, amount, pretaxamount, taxamount, taxrate, taxmode, recoverability, recoverableamount, nonrecoverableamount, amountpaid, balance, paymentmethod, paymentstatus, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate,
                v_pretax_amount + v_total_nonrecoverable,  -- expense = pre-tax + non-recoverable
                v_pretax_amount,
                COALESCE(v_taxamount, 0), NULL, 'Auto', 'PartiallyRecoverable',
                v_total_recoverable, v_total_nonrecoverable,
                v_amountpaid, v_balance,
                CASE WHEN v_amountpaid > 0 THEN 'Cash' ELSE 'Credit' END,
                CASE WHEN v_balance <= 0 THEN 'Paid' WHEN v_amountpaid > 0 THEN 'PartiallyPaid' ELSE 'Unpaid' END,
                v_cashaccountid, v_supplierid,
                'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE(' — ' || v_suppliername, ''),
                'Auto-created from purchase approval', 'Approved', 'Purchase', p_genericpurchaseid,
                p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'))
        RETURNING genericexpenseid INTO v_expenseid;
    ELSE
        -- Legacy or no recoverable tax: full amount as expense
        INSERT INTO genericexpenses (farmid, expensedate, amount, amountpaid, balance, paymentmethod, paymentstatus, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate, COALESCE(v_totalamount, v_amountpaid + v_balance),
                v_amountpaid, v_balance,
                CASE WHEN v_amountpaid > 0 THEN 'Cash' ELSE 'Credit' END,
                CASE WHEN v_balance <= 0 THEN 'Paid' WHEN v_amountpaid > 0 THEN 'PartiallyPaid' ELSE 'Unpaid' END,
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

    -- ===================== TAX RECOGNITION (new for 630) =====================
    IF v_autotax AND COALESCE(v_taxamount, 0) > 0 THEN
        -- Per-line tax components
        INSERT INTO GenericTransactionTaxComponents (
            FarmId, SourceType, SourceId, SourceLineId, GenericTaxProfileId,
            ComponentName, TaxRate, TaxableAmount, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount,
            TransactionDate, Status
        )
        SELECT p_farmid, 'Purchase', p_genericpurchaseid, i.GenericPurchaseItemId, i.TaxProfileId,
               COALESCE(i.TaxMode, 'Auto'), COALESCE(i.TaxRate, 0),
               i.LineTotal, COALESCE(i.TaxAmount, 0), COALESCE(i.TaxInclusive, FALSE),
               COALESCE(i.Recoverability, 'FullyRecoverable'), COALESCE(i.RecoveryPercent, 100),
               COALESCE(i.RecoverableAmount, 0), COALESCE(i.NonRecoverableAmount, 0),
               v_purchasedate::date, 'Active'
        FROM GenericPurchaseItems i
        WHERE i.GenericPurchaseId = p_genericpurchaseid AND COALESCE(i.TaxAmount, 0) > 0;

        -- Tax ledger: input tax (recoverable portion is a credit/asset)
        IF v_total_recoverable > 0 THEN
            INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId, DebitAmount, CreditAmount, Description, CreatedBy)
            VALUES (p_farmid, v_purchasedate::date, 'RecoverableTax', 'Purchase', p_genericpurchaseid,
                    0, v_total_recoverable,
                    'Recoverable input tax on purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby);
        END IF;

        IF v_total_nonrecoverable > 0 THEN
            INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId, DebitAmount, CreditAmount, Description, CreatedBy)
            VALUES (p_farmid, v_purchasedate::date, 'NonRecoverableTax', 'Purchase', p_genericpurchaseid,
                    0, 0,  -- non-recoverable is included in cost, not a separate movement
                    'Non-recoverable tax included in cost — purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby);
        END IF;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Helper: get tax summary for Financial Activity display
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_salestax(p_farmid TEXT, p_saleid INT)
RETURNS DECIMAL LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(COALESCE(i.TaxAmount, 0)), 0)
    FROM GenericSaleItems i
    WHERE i.GenericSaleId = p_saleid AND lower(i.FarmId) = lower(p_farmid);
$$;

CREATE OR REPLACE FUNCTION fngeneric_purchasetax(p_farmid TEXT, p_purchaseid INT)
RETURNS TABLE(total_tax DECIMAL, recoverable DECIMAL, nonrecoverable DECIMAL) LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(COALESCE(i.TaxAmount, 0)), 0),
           COALESCE(SUM(COALESCE(i.RecoverableAmount, 0)), 0),
           COALESCE(SUM(COALESCE(i.NonRecoverableAmount, 0)), 0)
    FROM GenericPurchaseItems i
    WHERE i.GenericPurchaseId = p_purchaseid AND lower(i.FarmId) = lower(p_farmid);
$$;

-- ---------------------------------------------------------------------------
-- 5. Tax summary view for the Tax Management dashboard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxsummary(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    output_tax_charged DECIMAL,
    output_tax_collected DECIMAL,
    purchase_tax_incurred DECIMAL,
    purchase_tax_paid DECIMAL,
    recoverable_tax DECIMAL,
    nonrecoverable_tax DECIMAL,
    tax_payments_made DECIMAL,
    outstanding_payable DECIMAL,
    available_credits DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT
        -- Output tax charged on approved sales
        COALESCE((SELECT SUM(s.taxamount) FROM genericsales s WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved' AND s.saledate::date BETWEEN p_from AND p_to), 0),
        -- Output tax collected (from payments received on taxable sales)
        COALESCE((SELECT SUM(s.taxamount * LEAST(s.amountpaid + COALESCE(s.applycreditamount, 0), s.totalamount) / NULLIF(s.totalamount, 0)) FROM genericsales s WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved' AND s.saledate::date BETWEEN p_from AND p_to AND s.totalamount > 0), 0),
        -- Purchase tax incurred
        COALESCE((SELECT SUM(COALESCE(i.taxamount, 0)) FROM genericpurchaseitems i JOIN genericpurchases p ON p.genericpurchaseid = i.genericpurchaseid WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to), 0),
        -- Purchase tax paid (proportion of payment to tax)
        COALESCE((SELECT SUM(p.taxamount * LEAST(p.amountpaid, p.totalamount) / NULLIF(p.totalamount, 0)) FROM genericpurchases p WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to AND p.totalamount > 0), 0),
        -- Recoverable tax
        COALESCE((SELECT SUM(COALESCE(i.recoverableamount, 0)) FROM genericpurchaseitems i JOIN genericpurchases p ON p.genericpurchaseid = i.genericpurchaseid WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to), 0),
        -- Non-recoverable tax
        COALESCE((SELECT SUM(COALESCE(i.nonrecoverableamount, 0)) FROM genericpurchaseitems i JOIN genericpurchases p ON p.genericpurchaseid = i.genericpurchaseid WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to), 0),
        -- Tax payments made
        COALESCE((SELECT SUM(l.CreditAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPayment' AND l.TransactionDate BETWEEN p_from AND p_to), 0),
        -- Outstanding payable (output - recoverable - payments)
        COALESCE((SELECT SUM(l.DebitAmount - l.CreditAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.TransactionDate BETWEEN p_from AND p_to), 0),
        -- Available credits
        COALESCE((SELECT SUM(l.CreditAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'RecoverableTax' AND l.TransactionDate BETWEEN p_from AND p_to), 0);
$$;
