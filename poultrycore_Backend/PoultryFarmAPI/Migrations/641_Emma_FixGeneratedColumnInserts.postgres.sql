-- =============================================================================
-- 641  Fix: Remove LineTotal from INSERT statements
--      LineTotal is GENERATED ALWAYS — cannot be written to directly
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Fix spgenericsale_insert — remove LineTotal from item INSERTs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsale_insert(
    p_farmid TEXT, p_saledate TIMESTAMP DEFAULT NULL,
    p_genericcustomerid INT DEFAULT NULL, p_branchid INT DEFAULT NULL,
    p_salestype TEXT DEFAULT 'WalkInSale', p_saleschannel TEXT DEFAULT NULL,
    p_salespersonstaffid INT DEFAULT NULL, p_headerdiscountamount NUMERIC DEFAULT 0,
    p_taxamount NUMERIC DEFAULT 0, p_amountpaid NUMERIC DEFAULT 0,
    p_paymentmethod TEXT DEFAULT NULL, p_genericcashaccountid INT DEFAULT NULL,
    p_receiptnumber TEXT DEFAULT NULL, p_notes TEXT DEFAULT NULL,
    p_createdby TEXT DEFAULT NULL, p_items JSONB DEFAULT NULL,
    p_applycreditamount NUMERIC DEFAULT 0
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_saleid INT; v_subtotal NUMERIC := 0; v_total NUMERIC; v_balance NUMERIC;
    v_paymentstatus TEXT; v_saledate TIMESTAMP;
    v_autotax BOOLEAN := FALSE; v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
BEGIN
    v_saledate := COALESCE(p_saledate, (now() AT TIME ZONE 'utc'));
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := v_linetaxtotal;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paymentstatus := CASE
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
        ELSE 'Partial' END;

    INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, BranchId, SalesType, SalesChannel, SalespersonStaffId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, ReceiptNumber, Status, Notes, CreatedBy, CreatedAt, ApplyCreditAmount)
    VALUES (p_farmid, v_saledate, p_genericcustomerid, p_branchid, p_salestype, p_saleschannel, p_salespersonstaffid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_receiptnumber, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'), COALESCE(p_applycreditamount, 0))
    RETURNING GenericSaleId INTO v_saleid;

    -- Items WITHOUT LineTotal (it's GENERATED ALWAYS)
    IF v_autotax THEN
        INSERT INTO GenericSaleItems (GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId, Description, Quantity, UnitPrice, DiscountAmount, CostAmount, Notes, SaleUnit, UnitFactor, TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_saleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO GenericSaleItems (GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId, Description, Quantity, UnitPrice, DiscountAmount, CostAmount, Notes, SaleUnit, UnitFactor)
        SELECT v_saleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric);
    END IF;

    RETURN v_saleid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Fix spgenericpurchase_insert — remove LineTotal from item INSERTs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericpurchase_insert(
    p_farmid TEXT, p_purchasedate TIMESTAMP, p_genericsupplierid INT, p_branchid INT,
    p_headerdiscountamount NUMERIC, p_taxamount NUMERIC, p_amountpaid NUMERIC,
    p_paymentmethod TEXT, p_genericcashaccountid INT, p_invoicenumber TEXT,
    p_receipturl TEXT, p_receivedbystaffid INT, p_notes TEXT, p_createdby TEXT, p_items JSONB
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_purchaseid INT; v_subtotal NUMERIC := 0; v_total NUMERIC; v_balance NUMERIC;
    v_paymentstatus TEXT; v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
BEGIN
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := v_linetaxtotal;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paymentstatus := CASE WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid' WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid' ELSE 'Partial' END;

    INSERT INTO GenericPurchases (FarmId, PurchaseDate, GenericSupplierId, BranchId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, InvoiceNumber, ReceiptUrl, ReceivedByStaffId, Status, Notes, CreatedBy, CreatedAt)
    VALUES (p_farmid, p_purchasedate, p_genericsupplierid, p_branchid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_invoicenumber, p_receipturl, p_receivedbystaffid, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'))
    RETURNING GenericPurchaseId INTO v_purchaseid;

    -- Items WITHOUT LineTotal (it's GENERATED ALWAYS)
    IF v_autotax THEN
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor, TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive, Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            tax.out_recoverability, tax.out_recoverypercent,
            ROUND(tax.out_taxamount * tax.out_recoverypercent / 100, 2),
            tax.out_taxamount - ROUND(tax.out_taxamount * tax.out_recoverypercent / 100, 2)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric);
    END IF;

    RETURN v_purchaseid;
END;
$$;
