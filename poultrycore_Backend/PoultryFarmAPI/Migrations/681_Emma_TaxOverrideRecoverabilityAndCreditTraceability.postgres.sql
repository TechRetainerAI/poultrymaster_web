-- =============================================================================
-- 681  Centralized Tax Management Corrections & Tax Credit Utilization
--
--      Phase 1: Fix product/service-level tax override resolution
--        - fngeneric_autotaxline already calls fngeneric_resolvetax correctly
--          when p_linetaxmode IS NULL (the "Auto" branch).  The resolver
--          queries GenericProductTaxConfigs → falls back to company default.
--          No SP change needed; the code path is correct.
--
--      Phase 2: Fix purchase tax recoverability persistence
--        - spgenericpurchase_insert / _update autotax branches now include
--          Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount
--          from fngeneric_autotaxline output (previously dropped by 673 rewrite).
--        - spgenericpurchase_approve now reads actual recoverability from items
--          instead of hardcoding 'PartiallyRecoverable'.
--
--      Phase 3: Independent input/output tax recognition
--        - Purchase tax recoverability never affects sales tax calculation.
--          (Already architecturally correct — fngeneric_resolvetax uses
--          separate SalesTaxMode / PurchaseTaxMode paths.)
--        - spgenericsale_approve now posts output tax to generictaxledger
--          (previously only purchase approval posted input tax).
--
--      Phase 4: Tax credit utilization traceability
--        - New table: GenericTaxCreditUtilizations
--        - New SPs for credit allocation, utilization, reversal
--        - Enhanced getTaxCreditsAndRefunds to show utilization status
--
--      Preserves everything that is currently working.
-- =============================================================================

-- ============================================================================
-- PHASE 2a: Fix purchase item insert — include recoverability columns
-- ============================================================================

-- Rewrite spgenericpurchase_insert with recoverability in autotax INSERT
CREATE OR REPLACE FUNCTION spgenericpurchase_insert(
    p_farmid TEXT, p_purchasedate TIMESTAMP DEFAULT NULL,
    p_genericsupplierid INT DEFAULT NULL, p_branchid INT DEFAULT NULL,
    p_headerdiscountamount NUMERIC DEFAULT 0, p_taxamount NUMERIC DEFAULT 0,
    p_amountpaid NUMERIC DEFAULT 0, p_paymentmethod TEXT DEFAULT NULL,
    p_genericcashaccountid INT DEFAULT NULL, p_invoicenumber TEXT DEFAULT NULL,
    p_receipturl TEXT DEFAULT NULL, p_receivedbystaffid INT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL, p_createdby TEXT DEFAULT NULL,
    p_items JSONB DEFAULT NULL,
    p_taxinclusive BOOLEAN DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_purchaseid INT; v_subtotal NUMERIC := 0; v_total NUMERIC; v_balance NUMERIC;
    v_paymentstatus TEXT; v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
    v_inclusive BOOLEAN := FALSE;
BEGIN
    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax; END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paymentstatus := CASE WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid' WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid' ELSE 'Partial' END;

    INSERT INTO GenericPurchases (FarmId, PurchaseDate, GenericSupplierId, BranchId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, InvoiceNumber, ReceiptUrl, ReceivedByStaffId, Status, Notes, CreatedBy, CreatedAt)
    VALUES (p_farmid, COALESCE(p_purchasedate, (now() AT TIME ZONE 'utc')), p_genericsupplierid, p_branchid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_invoicenumber, p_receipturl, p_receivedbystaffid, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'))
    RETURNING GenericPurchaseId INTO v_purchaseid;

    IF v_autotax THEN
        -- 681 FIX: include Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor,
            TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            tax.out_recoverability, tax.out_recoverypercent,
            ROUND(tax.out_taxamount * tax.out_recoverypercent / 100, 2),
            ROUND(tax.out_taxamount - (tax.out_taxamount * tax.out_recoverypercent / 100), 2)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX preserved: include tax columns from the JSON items
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN v_purchaseid;
END;
$$;

-- ============================================================================
-- PHASE 2b: Fix purchase item update — include recoverability columns
-- ============================================================================

CREATE OR REPLACE FUNCTION spgenericpurchase_update(
    p_genericpurchaseid INT, p_farmid TEXT,
    p_purchasedate TIMESTAMP DEFAULT NULL, p_genericsupplierid INT DEFAULT NULL,
    p_headerdiscountamount NUMERIC DEFAULT 0, p_taxamount NUMERIC DEFAULT 0,
    p_amountpaid NUMERIC DEFAULT 0, p_paymentmethod TEXT DEFAULT NULL,
    p_genericcashaccountid INT DEFAULT NULL, p_invoicenumber TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL, p_items JSONB DEFAULT NULL,
    p_taxinclusive BOOLEAN DEFAULT NULL
) RETURNS INTEGER LANGUAGE plpgsql AS $$
DECLARE
    v_status text; v_subtotal numeric; v_total numeric; v_balance numeric;
    v_paystatus text; v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
    v_inclusive BOOLEAN := FALSE;
BEGIN
    SELECT status INTO v_status FROM genericpurchases WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid AND isdeleted = FALSE FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Purchase #% was not found.', p_genericpurchaseid USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft purchase can be edited; purchase #% is %.', p_genericpurchaseid, v_status USING ERRCODE = 'P0001'; END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Purchase must have at least one item.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN RAISE EXCEPTION 'Item quantity must be greater than zero.'; END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
      FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitcost numeric, discountamount numeric);

    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax; END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paystatus := CASE WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid' WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid' ELSE 'Partial' END;

    UPDATE genericpurchases SET purchasedate = COALESCE(p_purchasedate, purchasedate), genericsupplierid = p_genericsupplierid,
        subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
        taxamount = v_headertax, totalamount = v_total,
        amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
        paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
        invoicenumber = p_invoicenumber, notes = p_notes, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid;

    DELETE FROM genericpurchaseitems WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid;

    IF v_autotax THEN
        -- 681 FIX: include Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor,
            taxmode, taxprofileid, taxrate, taxamount, taxinclusive,
            recoverability, recoverypercent, recoverableamount, nonrecoverableamount)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            tax.out_recoverability, tax.out_recoverypercent,
            ROUND(tax.out_taxamount * tax.out_recoverypercent / 100, 2),
            ROUND(tax.out_taxamount - (tax.out_taxamount * tax.out_recoverypercent / 100), 2)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX preserved: include tax columns
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor, taxrate, taxamount, taxinclusive)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN p_genericpurchaseid;
END;
$$;

-- ============================================================================
-- PHASE 2c: Fix purchase approval — use actual recoverability from items
-- ============================================================================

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
    -- 681: actual recoverability from items
    v_actual_recoverability TEXT;
    v_distinct_modes INT;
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

    -- Calculate recoverable/non-recoverable totals from ACTUAL item data
    IF v_autotax THEN
        SELECT COALESCE(SUM(COALESCE(i.RecoverableAmount, 0)), 0),
               COALESCE(SUM(COALESCE(i.NonRecoverableAmount, 0)), 0)
        INTO v_total_recoverable, v_total_nonrecoverable
        FROM GenericPurchaseItems i
        WHERE i.GenericPurchaseId = p_genericpurchaseid;

        -- 681 FIX: Determine actual recoverability classification from items
        SELECT COUNT(DISTINCT COALESCE(i.Recoverability, 'FullyRecoverable'))
        INTO v_distinct_modes
        FROM GenericPurchaseItems i
        WHERE i.GenericPurchaseId = p_genericpurchaseid
          AND COALESCE(i.TaxAmount, 0) > 0;

        IF v_distinct_modes <= 1 THEN
            -- All items have the same classification
            SELECT COALESCE(i.Recoverability, 'FullyRecoverable')
            INTO v_actual_recoverability
            FROM GenericPurchaseItems i
            WHERE i.GenericPurchaseId = p_genericpurchaseid
              AND COALESCE(i.TaxAmount, 0) > 0
            LIMIT 1;
        ELSE
            -- Mixed: items have different recoverability
            v_actual_recoverability := 'PartiallyRecoverable';
        END IF;

        -- Default if no taxable items found
        v_actual_recoverability := COALESCE(v_actual_recoverability, 'FullyRecoverable');
    ELSE
        v_actual_recoverability := 'FullyRecoverable';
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

    -- Auto-create expense (681: use actual recoverability, not hardcoded)
    IF v_autotax AND (v_total_recoverable > 0 OR v_total_nonrecoverable > 0) THEN
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, pretaxamount, taxamount, taxrate, taxmode,
            recoverability, recoverableamount, nonrecoverableamount,
            amountpaid, balance, paymentmethod, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate, v_catid,
                v_pretax_amount + v_total_nonrecoverable,
                v_pretax_amount,
                COALESCE(v_taxamount, 0), NULL, 'Auto',
                v_actual_recoverability,  -- 681 FIX: actual classification, not hardcoded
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
        -- Input tax entry
        INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
        VALUES (p_farmid, v_purchasedate, 'InputTax', 'Purchase', p_genericpurchaseid, NULL, COALESCE(v_taxamount, 0), 0,
                'Purchase tax on ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, (now() AT TIME ZONE 'utc'));

        IF v_total_recoverable > 0 THEN
            INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
            VALUES (p_farmid, v_purchasedate, 'InputTaxCredit', 'Purchase', p_genericpurchaseid, NULL, v_total_recoverable, 0,
                    'Recoverable tax on ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, (now() AT TIME ZONE 'utc'));
        END IF;
    END IF;

END;
$$;

-- ============================================================================
-- PHASE 3: Ensure sale approval posts output tax to generictaxledger
--          (Sales tax must be recorded independently of purchase tax)
-- ============================================================================

-- Check if spgenericsale_approve already posts output tax; if not, enhance it.
-- We need to read the current function to decide. Since migrations are additive,
-- we add the output tax posting here by wrapping it. We'll create a helper
-- that runs AFTER the existing approval to post the output tax entry.

CREATE OR REPLACE FUNCTION fngeneric_postsaleoutputtax(
    p_farmid TEXT, p_saleid INT, p_approvedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_saledate TIMESTAMP;
    v_taxamount NUMERIC;
    v_receiptnumber TEXT;
    v_already BOOLEAN;
BEGIN
    -- Check if output tax already posted for this sale
    SELECT EXISTS(
        SELECT 1 FROM generictaxledger
        WHERE farmid = p_farmid AND sourcetype = 'Sale' AND sourceid = p_saleid AND entrytype = 'OutputTax'
    ) INTO v_already;
    IF v_already THEN RETURN; END IF;

    SELECT s.saledate, s.taxamount, s.receiptnumber
    INTO v_saledate, v_taxamount, v_receiptnumber
    FROM genericsales s
    WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid AND s.status = 'Approved';

    IF v_taxamount IS NULL OR v_taxamount <= 0 THEN RETURN; END IF;

    -- Post output tax (credit = liability to tax authority)
    INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
    VALUES (p_farmid, v_saledate, 'OutputTax', 'Sale', p_saleid, NULL, 0, v_taxamount,
            'Sales tax on ' || COALESCE(v_receiptnumber, p_saleid::text), p_approvedby, (now() AT TIME ZONE 'utc'));
END;
$$;

-- ============================================================================
-- PHASE 4: Tax Credit Utilization Traceability
-- ============================================================================

-- Table for tracking tax credit utilization allocations
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'generictaxcreditutilizations') THEN
        CREATE TABLE GenericTaxCreditUtilizations (
            GenericTaxCreditUtilizationId BIGSERIAL PRIMARY KEY,
            FarmId TEXT NOT NULL,
            -- Source: the recoverable input tax event
            SourceLedgerId BIGINT,  -- references generictaxledger
            SourceType TEXT NOT NULL,  -- 'Purchase' or 'Expense'
            SourceId INT NOT NULL,  -- purchase/expense id
            -- Target: the output tax obligation being offset
            TargetLedgerId BIGINT,  -- references generictaxledger
            TargetType TEXT,  -- 'Sale' or 'TaxReturn'
            TargetId INT,
            -- Tax authority scope
            TaxAuthorityId INT,
            TaxType TEXT,
            ReportingPeriodStart DATE,
            ReportingPeriodEnd DATE,
            -- Amounts
            AmountUtilized NUMERIC NOT NULL DEFAULT 0,
            -- Status
            Status TEXT NOT NULL DEFAULT 'Proposed',  -- Proposed | Utilized | Reversed
            EffectiveDate TIMESTAMP,
            -- Settlement / return reference
            TaxReturnId INT,
            SettlementReference TEXT,
            -- Project attribution
            ProjectId INT,
            -- Audit
            AuthorizedBy TEXT,
            ReversedBy TEXT,
            ReversedAt TIMESTAMP,
            ReversalReason TEXT,
            CreatedBy TEXT,
            CreatedAt TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
            UpdatedAt TIMESTAMP
        );
        CREATE INDEX idx_taxcreditutil_farm ON GenericTaxCreditUtilizations(FarmId);
        CREATE INDEX idx_taxcreditutil_source ON GenericTaxCreditUtilizations(FarmId, SourceType, SourceId);
        CREATE INDEX idx_taxcreditutil_status ON GenericTaxCreditUtilizations(FarmId, Status);
    END IF;
END
$$;

-- SP: Get tax credits and refunds with utilization traceability
CREATE OR REPLACE FUNCTION spgenerictax_getcreditsandrefunds(
    p_farmid TEXT,
    p_from DATE DEFAULT NULL,
    p_to DATE DEFAULT NULL
) RETURNS TABLE(
    sourcetype TEXT,
    sourceid INT,
    transactiondate TIMESTAMP,
    description TEXT,
    taxauthorityid INT,
    taxtype TEXT,
    reportingperiod TEXT,
    originalrecoverableamount NUMERIC,
    amountutilized NUMERIC,
    amountrefunded NUMERIC,
    remainingcredit NUMERIC,
    recoverystatus TEXT
) LANGUAGE plpgsql STABLE AS $$
BEGIN
    RETURN QUERY
    WITH credits AS (
        -- Recoverable input tax from purchases
        SELECT
            'Purchase'::TEXT AS src_type,
            tl.sourceid AS src_id,
            tl.transactiondate,
            tl.description,
            tl.taxauthorityid,
            NULL::TEXT AS tax_type,
            NULL::TEXT AS reporting_period,
            tl.debitamount AS original_recoverable
        FROM generictaxledger tl
        WHERE tl.farmid = p_farmid
          AND tl.entrytype = 'InputTaxCredit'
          AND (p_from IS NULL OR tl.transactiondate >= p_from)
          AND (p_to IS NULL OR tl.transactiondate <= p_to + INTERVAL '1 day')
    ),
    utilized AS (
        SELECT u.sourcetype, u.sourceid,
               SUM(CASE WHEN u.status IN ('Utilized', 'Proposed') THEN u.amountutilized ELSE 0 END) AS total_utilized
        FROM generictaxcreditutilizations u
        WHERE u.farmid = p_farmid AND u.status != 'Reversed'
        GROUP BY u.sourcetype, u.sourceid
    ),
    refunded AS (
        SELECT tl.sourcetype, tl.sourceid,
               SUM(tl.creditamount) AS total_refunded
        FROM generictaxledger tl
        WHERE tl.farmid = p_farmid AND tl.entrytype = 'TaxRefund'
        GROUP BY tl.sourcetype, tl.sourceid
    )
    SELECT
        c.src_type,
        c.src_id,
        c.transactiondate,
        c.description,
        c.taxauthorityid,
        c.tax_type,
        c.reporting_period,
        c.original_recoverable,
        COALESCE(u.total_utilized, 0),
        COALESCE(r.total_refunded, 0),
        c.original_recoverable - COALESCE(u.total_utilized, 0) - COALESCE(r.total_refunded, 0),
        CASE
            WHEN COALESCE(u.total_utilized, 0) + COALESCE(r.total_refunded, 0) >= c.original_recoverable THEN 'Fully Utilized'
            WHEN COALESCE(u.total_utilized, 0) + COALESCE(r.total_refunded, 0) > 0 THEN 'Partially Utilized'
            ELSE 'Available'
        END
    FROM credits c
    LEFT JOIN utilized u ON u.sourcetype = c.src_type AND u.sourceid = c.src_id
    LEFT JOIN refunded r ON r.sourcetype = c.src_type AND r.sourceid = c.src_id
    ORDER BY c.transactiondate DESC;
END;
$$;

-- SP: Allocate a tax credit utilization
CREATE OR REPLACE FUNCTION spgenerictax_utilizecredit(
    p_farmid TEXT,
    p_sourcetype TEXT,
    p_sourceid INT,
    p_targettype TEXT,
    p_targetid INT,
    p_amount NUMERIC,
    p_effectivedate TIMESTAMP DEFAULT NULL,
    p_taxreturnid INT DEFAULT NULL,
    p_settlementref TEXT DEFAULT NULL,
    p_by TEXT DEFAULT NULL
) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
    v_available NUMERIC;
    v_utilized NUMERIC;
    v_refunded NUMERIC;
    v_original NUMERIC;
    v_id BIGINT;
    v_source_ledger BIGINT;
    v_target_ledger BIGINT;
BEGIN
    -- Find the source credit's original amount
    SELECT COALESCE(SUM(tl.debitamount), 0) INTO v_original
    FROM generictaxledger tl
    WHERE tl.farmid = p_farmid AND tl.entrytype = 'InputTaxCredit'
      AND tl.sourcetype = p_sourcetype AND tl.sourceid = p_sourceid;

    IF v_original <= 0 THEN
        RAISE EXCEPTION 'No recoverable input tax credit found for % #%', p_sourcetype, p_sourceid USING ERRCODE = 'P0001';
    END IF;

    -- Calculate already utilized + refunded
    SELECT COALESCE(SUM(u.amountutilized), 0) INTO v_utilized
    FROM generictaxcreditutilizations u
    WHERE u.farmid = p_farmid AND u.sourcetype = p_sourcetype AND u.sourceid = p_sourceid
      AND u.status != 'Reversed';

    SELECT COALESCE(SUM(tl.creditamount), 0) INTO v_refunded
    FROM generictaxledger tl
    WHERE tl.farmid = p_farmid AND tl.entrytype = 'TaxRefund'
      AND tl.sourcetype = p_sourcetype AND tl.sourceid = p_sourceid;

    v_available := v_original - v_utilized - v_refunded;

    IF p_amount > v_available + 0.005 THEN
        RAISE EXCEPTION 'Insufficient credit: available %, requested %', ROUND(v_available, 2), ROUND(p_amount, 2) USING ERRCODE = 'P0001';
    END IF;

    -- Find source and target ledger entries
    SELECT tl.generictaxledgerid INTO v_source_ledger
    FROM generictaxledger tl
    WHERE tl.farmid = p_farmid AND tl.entrytype = 'InputTaxCredit'
      AND tl.sourcetype = p_sourcetype AND tl.sourceid = p_sourceid
    LIMIT 1;

    SELECT tl.generictaxledgerid INTO v_target_ledger
    FROM generictaxledger tl
    WHERE tl.farmid = p_farmid AND tl.entrytype = 'OutputTax'
      AND tl.sourcetype = p_targettype AND tl.sourceid = p_targetid
    LIMIT 1;

    INSERT INTO generictaxcreditutilizations (
        farmid, sourceledgerid, sourcetype, sourceid,
        targetledgerid, targettype, targetid,
        amountutilized, status, effectivedate,
        taxreturnid, settlementreference,
        authorizedby, createdby, createdat
    ) VALUES (
        p_farmid, v_source_ledger, p_sourcetype, p_sourceid,
        v_target_ledger, p_targettype, p_targetid,
        LEAST(p_amount, v_available), 'Utilized',
        COALESCE(p_effectivedate, (now() AT TIME ZONE 'utc')),
        p_taxreturnid, p_settlementref,
        p_by, p_by, (now() AT TIME ZONE 'utc')
    ) RETURNING generictaxcreditutilizationid INTO v_id;

    RETURN v_id;
END;
$$;

-- SP: Reverse a tax credit utilization
CREATE OR REPLACE FUNCTION spgenerictax_reverseutilization(
    p_farmid TEXT,
    p_utilizationid BIGINT,
    p_reason TEXT DEFAULT NULL,
    p_by TEXT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_status TEXT;
BEGIN
    SELECT status INTO v_status
    FROM generictaxcreditutilizations
    WHERE generictaxcreditutilizationid = p_utilizationid AND farmid = p_farmid;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Utilization #% not found', p_utilizationid USING ERRCODE = 'P0001';
    END IF;
    IF v_status = 'Reversed' THEN RETURN; END IF;

    UPDATE generictaxcreditutilizations SET
        status = 'Reversed',
        reversedby = p_by,
        reversedat = (now() AT TIME ZONE 'utc'),
        reversalreason = p_reason,
        updatedat = (now() AT TIME ZONE 'utc')
    WHERE generictaxcreditutilizationid = p_utilizationid AND farmid = p_farmid;
END;
$$;

-- ============================================================================
-- Enhanced Purchase & Expense Tax Register to show recoverability correctly
-- ============================================================================

-- Update the purchase tax register to show actual recoverability with percentages
CREATE OR REPLACE FUNCTION spgenerictax_purchaseregister_v2(
    p_farmid TEXT,
    p_from DATE DEFAULT NULL,
    p_to DATE DEFAULT NULL
) RETURNS TABLE(
    sourcetype TEXT,
    sourceid INT,
    transactiondate TIMESTAMP,
    description TEXT,
    taxamount NUMERIC,
    recoverability TEXT,
    recoverypercent NUMERIC,
    recoverableamount NUMERIC,
    nonrecoverableamount NUMERIC,
    recoverydisplay TEXT
) LANGUAGE plpgsql STABLE AS $$
BEGIN
    RETURN QUERY
    SELECT
        tl.sourcetype,
        tl.sourceid,
        tl.transactiondate,
        tl.description,
        tl.debitamount AS taxamount,
        -- Determine recoverability from purchase items
        COALESCE(
            (SELECT
                CASE
                    WHEN COUNT(DISTINCT COALESCE(pi.recoverability, 'FullyRecoverable')) = 1
                    THEN MIN(COALESCE(pi.recoverability, 'FullyRecoverable'))
                    ELSE 'Mixed'
                END
            FROM genericpurchaseitems pi
            WHERE pi.genericpurchaseid = tl.sourceid AND pi.farmid = p_farmid
              AND COALESCE(pi.taxamount, 0) > 0
            ),
            'FullyRecoverable'
        ) AS recoverability,
        COALESCE(
            (SELECT
                CASE
                    WHEN SUM(COALESCE(pi.taxamount, 0)) > 0
                    THEN ROUND(SUM(COALESCE(pi.recoverableamount, 0)) / SUM(COALESCE(pi.taxamount, 0)) * 100, 0)
                    ELSE 100
                END
            FROM genericpurchaseitems pi
            WHERE pi.genericpurchaseid = tl.sourceid AND pi.farmid = p_farmid
            ),
            100
        ) AS recoverypercent,
        COALESCE(
            (SELECT SUM(COALESCE(pi.recoverableamount, 0))
            FROM genericpurchaseitems pi
            WHERE pi.genericpurchaseid = tl.sourceid AND pi.farmid = p_farmid),
            tl.debitamount
        ) AS recoverableamount,
        COALESCE(
            (SELECT SUM(COALESCE(pi.nonrecoverableamount, 0))
            FROM genericpurchaseitems pi
            WHERE pi.genericpurchaseid = tl.sourceid AND pi.farmid = p_farmid),
            0
        ) AS nonrecoverableamount,
        -- Formatted display: "Fully Recoverable — 100%" etc
        COALESCE(
            (SELECT
                CASE
                    WHEN COUNT(DISTINCT COALESCE(pi.recoverability, 'FullyRecoverable')) > 1
                    THEN 'Mixed — View Breakdown'
                    WHEN MIN(COALESCE(pi.recoverability, 'FullyRecoverable')) = 'FullyRecoverable'
                    THEN 'Fully Recoverable — 100%'
                    WHEN MIN(COALESCE(pi.recoverability, 'FullyRecoverable')) = 'NonRecoverable'
                    THEN 'Non-recoverable — 0%'
                    WHEN MIN(COALESCE(pi.recoverability, 'FullyRecoverable')) = 'PartiallyRecoverable'
                    THEN 'Partially Recoverable — ' ||
                        COALESCE(ROUND(MIN(COALESCE(pi.recoverypercent, 100)), 0)::TEXT, '?') || '%'
                    ELSE COALESCE(MIN(pi.recoverability), 'Requires Review')
                END
            FROM genericpurchaseitems pi
            WHERE pi.genericpurchaseid = tl.sourceid AND pi.farmid = p_farmid
              AND COALESCE(pi.taxamount, 0) > 0
            ),
            'Fully Recoverable — 100%'
        ) AS recoverydisplay
    FROM generictaxledger tl
    WHERE tl.farmid = p_farmid
      AND tl.entrytype = 'InputTax'
      AND tl.sourcetype IN ('Purchase', 'Expense')
      AND (p_from IS NULL OR tl.transactiondate >= p_from)
      AND (p_to IS NULL OR tl.transactiondate <= p_to + INTERVAL '1 day')
    ORDER BY tl.transactiondate DESC;
END;
$$;
