-- =============================================================================
-- 672  Fix: Purchase draft recalculates tax wrong — the SP always adds tax on
--      top (exclusive formula) regardless of the user's pricing-mode choice.
--      Same fix as 669 did for sales: add p_taxinclusive BOOLEAN so the
--      frontend's toggle overrides the company default.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. spgenericpurchase_insert — add p_taxinclusive, inclusive total logic
-- ---------------------------------------------------------------------------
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
      INTO v_autotax, v_inclusive
      FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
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

    IF v_inclusive THEN
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paymentstatus := CASE
        WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid'
        WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid'
        ELSE 'Partial' END;

    INSERT INTO GenericPurchases (FarmId, PurchaseDate, GenericSupplierId, BranchId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, InvoiceNumber, ReceiptUrl, ReceivedByStaffId, Status, Notes, CreatedBy, CreatedAt)
    VALUES (p_farmid, COALESCE(p_purchasedate, (now() AT TIME ZONE 'utc')), p_genericsupplierid, p_branchid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_invoicenumber, p_receipturl, p_receivedbystaffid, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'))
    RETURNING GenericPurchaseId INTO v_purchaseid;

    IF v_autotax THEN
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, CostAmount, Notes, PurchaseUnit, UnitFactor, TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.quantity * it.unitcost, it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, CostAmount, Notes, PurchaseUnit, UnitFactor)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.quantity * it.unitcost, it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric);
    END IF;

    RETURN v_purchaseid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. spgenericpurchase_update — add p_taxinclusive, inclusive total logic
-- ---------------------------------------------------------------------------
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

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Purchase must have at least one item.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN
        RAISE EXCEPTION 'Item quantity must be greater than zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitcost numeric) WHERE it.unitcost < 0) THEN
        RAISE EXCEPTION 'Item unit cost cannot be negative.';
    END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0)
      INTO v_subtotal FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitcost numeric, discountamount numeric);

    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive
      FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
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

    IF v_inclusive THEN
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paystatus := CASE WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid' WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid' ELSE 'Partial' END;

    UPDATE genericpurchases SET
        purchasedate = COALESCE(p_purchasedate, purchasedate),
        genericsupplierid = p_genericsupplierid,
        subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
        taxamount = v_headertax, totalamount = v_total,
        amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
        paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
        invoicenumber = p_invoicenumber, notes = p_notes,
        updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid;

    DELETE FROM genericpurchaseitems WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid;

    IF v_autotax THEN
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, costamount, notes, purchaseunit, unitfactor, taxmode, taxprofileid, taxrate, taxamount, taxinclusive)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.quantity * it.unitcost, it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, costamount, notes, purchaseunit, unitfactor)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.quantity * it.unitcost, it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric);
    END IF;

    RETURN p_genericpurchaseid;
END;
$$;
