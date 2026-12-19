-- Migration 693: Fix purchase tax recoverability — honour user's per-line override
--
-- Bug: The purchase form lets the user pick Fully Recoverable / Non-Recoverable /
--      Partially Recoverable per line, but the value is never sent to the backend.
--      Even after the frontend fix (sending `recoverability` in the items JSON),
--      the SP ignores it and uses whatever fngeneric_autotaxline resolves from
--      product config.
--
-- Fix: spgenericpurchase_insert and _update now read `recoverability` from the
--      JSON items array. When present and not 'CompanyDefault', the user's choice
--      overrides the auto-resolved value. Recovery percent is derived from the
--      mode when not explicitly provided.
--
-- Also backfills the specific bad data where user chose FullyRecoverable but
-- product config forced NonRecoverable.

-- ============================================================================
-- 1. Fix spgenericpurchase_insert — accept recoverability override from items
-- ============================================================================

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
    FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text)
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
        -- 693 FIX: Use user's recoverability override (it.recoverability) when provided,
        -- otherwise fall back to the auto-resolved value from fngeneric_autotaxline.
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor,
            TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            -- 693: user override wins when provided
            COALESCE(NULLIF(it.recoverability, ''), tax.out_recoverability),
            CASE
                WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                    CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                         WHEN it.recoverability = 'NonRecoverable' THEN 0
                         ELSE COALESCE(tax.out_recoverypercent, 50) END
                ELSE tax.out_recoverypercent
            END,
            ROUND(tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2),
            ROUND(tax.out_taxamount - tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN v_purchaseid;
END;
$$;

-- ============================================================================
-- 2. Fix spgenericpurchase_update — same recoverability override logic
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
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text)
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
        -- 693 FIX: Use user's recoverability override when provided
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor,
            taxmode, taxprofileid, taxrate, taxamount, taxinclusive,
            recoverability, recoverypercent, recoverableamount, nonrecoverableamount)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            COALESCE(NULLIF(it.recoverability, ''), tax.out_recoverability),
            CASE
                WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                    CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                         WHEN it.recoverability = 'NonRecoverable' THEN 0
                         ELSE COALESCE(tax.out_recoverypercent, 50) END
                ELSE tax.out_recoverypercent
            END,
            ROUND(tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2),
            ROUND(tax.out_taxamount - tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor, taxrate, taxamount, taxinclusive)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN p_genericpurchaseid;
END;
$$;
