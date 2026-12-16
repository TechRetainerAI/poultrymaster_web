-- =============================================================================
-- 673  Fix: Tax calculation inconsistency across the transaction lifecycle.
--
--      Root cause: fngeneric_autotaxline's "auto" branch (line ~208) always
--      used the TAX PROFILE's inclusive flag (v_resolved.tax_inclusive),
--      ignoring p_linetaxinclusive — the per-transaction user toggle.
--      So saving a draft recalculated tax as if the user had chosen the
--      company/profile default, not what they actually selected.
--
--      Fix: In every branch, honour p_linetaxinclusive when provided.
--      The per-transaction toggle overrides the profile; the profile
--      overrides the company default.  This matches the frontend's
--      calculation and ensures tax figures are identical across
--      create → save draft → detail → edit → approve.
-- =============================================================================

CREATE OR REPLACE FUNCTION fngeneric_autotaxline(
    p_farmid TEXT,
    p_transactiontype VARCHAR,
    p_itemtype VARCHAR,
    p_itemid INT,
    p_taxableamount DECIMAL,
    p_linetaxmode VARCHAR DEFAULT NULL,
    p_linetaxrate DECIMAL DEFAULT NULL,
    p_linetaxamount DECIMAL DEFAULT NULL,
    p_linetaxinclusive BOOLEAN DEFAULT NULL
) RETURNS TABLE(
    out_taxmode VARCHAR,
    out_taxrate DECIMAL,
    out_taxamount DECIMAL,
    out_taxinclusive BOOLEAN,
    out_recoverability VARCHAR,
    out_recoverypercent DECIMAL,
    out_profileid INT
) LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_settings RECORD;
    v_resolved RECORD;
    v_rate DECIMAL;
    v_inclusive BOOLEAN;
    v_tax DECIMAL;
    v_roundrule VARCHAR := 'HalfUp';
BEGIN
    -- Check if tax is enabled
    SELECT * INTO v_settings FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    IF v_settings IS NULL OR NOT v_settings.TaxEnabled THEN
        RETURN QUERY SELECT 'None'::VARCHAR, 0::DECIMAL, 0::DECIMAL, FALSE, 'NotApplicable'::VARCHAR, 0::DECIMAL, NULL::INT;
        RETURN;
    END IF;

    v_roundrule := COALESCE(v_settings.TaxRoundingRule, 'HalfUp');

    -- Manual override: user provided exact amount — pass through
    IF p_linetaxmode = 'OverrideAmount' AND p_linetaxamount IS NOT NULL THEN
        RETURN QUERY SELECT 'OverrideAmount'::VARCHAR, COALESCE(p_linetaxrate, 0)::DECIMAL,
            p_linetaxamount, COALESCE(p_linetaxinclusive, FALSE),
            COALESCE(v_settings.DefaultRecoverability, 'FullyRecoverable')::VARCHAR,
            COALESCE(v_settings.DefaultRecoveryPercent, 100)::DECIMAL, NULL::INT;
        RETURN;
    END IF;

    -- Override rate: user provided rate, recalculate with THEIR inclusive flag
    IF p_linetaxmode = 'OverrideRate' AND p_linetaxrate IS NOT NULL THEN
        v_inclusive := COALESCE(p_linetaxinclusive, v_settings.DefaultPricingMethod = 'TaxInclusive');
        v_tax := fngeneric_calctax(p_taxableamount, p_linetaxrate, v_inclusive, v_roundrule);
        RETURN QUERY SELECT 'OverrideRate'::VARCHAR, p_linetaxrate, v_tax, v_inclusive,
            COALESCE(v_settings.DefaultRecoverability, 'FullyRecoverable')::VARCHAR,
            COALESCE(v_settings.DefaultRecoveryPercent, 100)::DECIMAL, NULL::INT;
        RETURN;
    END IF;

    -- Auto: resolve from configuration hierarchy
    SELECT * INTO v_resolved FROM fngeneric_resolvetax(p_farmid, p_transactiontype, p_itemtype, p_itemid);

    IF v_resolved IS NULL OR v_resolved.resolved_mode IN ('NotConfigured', 'Manual') THEN
        v_rate := COALESCE(p_linetaxrate, 0);
        v_inclusive := COALESCE(p_linetaxinclusive, FALSE);
        v_tax := CASE WHEN p_linetaxamount IS NOT NULL THEN p_linetaxamount
                      ELSE fngeneric_calctax(p_taxableamount, v_rate, v_inclusive, v_roundrule) END;
        RETURN QUERY SELECT COALESCE(v_resolved.resolved_mode, 'NotConfigured')::VARCHAR, v_rate, v_tax, v_inclusive,
            COALESCE(v_resolved.recoverability, 'FullyRecoverable')::VARCHAR,
            COALESCE(v_resolved.recovery_percent, 100)::DECIMAL,
            v_resolved.resolved_profile_id;
        RETURN;
    END IF;

    -- Use resolved config, BUT honour the per-transaction inclusive flag when provided
    v_rate := v_resolved.resolved_rate;
    -- 673 FIX: p_linetaxinclusive (per-sale/purchase toggle) overrides the profile's flag
    v_inclusive := COALESCE(p_linetaxinclusive, v_resolved.tax_inclusive);
    v_tax := fngeneric_calctax(p_taxableamount, v_rate, v_inclusive, v_roundrule);

    RETURN QUERY SELECT v_resolved.resolved_mode, v_rate, v_tax, v_inclusive,
        v_resolved.recoverability, v_resolved.recovery_percent,
        v_resolved.resolved_profile_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 2. Sale SPs: non-autotax ELSE branches must preserve tax data from items.
--    Previously the ELSE branch inserted items WITHOUT tax columns, losing
--    the frontend's calculated taxRate/taxAmount/taxInclusive.
-- ---------------------------------------------------------------------------

-- Fix spgenericsale_insert ELSE branch
-- (The function was last defined in 669; we re-create it here with the fix.)
CREATE OR REPLACE FUNCTION spgenericsale_insert(
    p_farmid TEXT, p_saledate TIMESTAMP DEFAULT NULL,
    p_genericcustomerid INT DEFAULT NULL, p_branchid INT DEFAULT NULL,
    p_salestype TEXT DEFAULT 'WalkInSale', p_saleschannel TEXT DEFAULT NULL,
    p_salespersonstaffid INT DEFAULT NULL, p_headerdiscountamount NUMERIC DEFAULT 0,
    p_taxamount NUMERIC DEFAULT 0, p_amountpaid NUMERIC DEFAULT 0,
    p_paymentmethod TEXT DEFAULT NULL, p_genericcashaccountid INT DEFAULT NULL,
    p_receiptnumber TEXT DEFAULT NULL, p_notes TEXT DEFAULT NULL,
    p_createdby TEXT DEFAULT NULL, p_items JSONB DEFAULT NULL,
    p_applycreditamount NUMERIC DEFAULT 0,
    p_taxinclusive BOOLEAN DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_saleid INT; v_subtotal NUMERIC := 0; v_total NUMERIC; v_balance NUMERIC;
    v_paymentstatus TEXT; v_saledate TIMESTAMP;
    v_autotax BOOLEAN := FALSE; v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
    v_inclusive BOOLEAN := FALSE;
BEGIN
    v_saledate := COALESCE(p_saledate, (now() AT TIME ZONE 'utc'));
    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive
      FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paymentstatus := CASE
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
        ELSE 'Partial' END;

    INSERT INTO GenericSales (FarmId, SaleDate, GenericCustomerId, BranchId, SalesType, SalesChannel, SalespersonStaffId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, ReceiptNumber, Status, Notes, CreatedBy, CreatedAt, ApplyCreditAmount)
    VALUES (p_farmid, v_saledate, p_genericcustomerid, p_branchid, p_salestype, p_saleschannel, p_salespersonstaffid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_receiptnumber, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'), COALESCE(p_applycreditamount, 0))
    RETURNING GenericSaleId INTO v_saleid;

    -- 673: BOTH branches now save tax columns so item tax data is never lost
    IF v_autotax THEN
        INSERT INTO GenericSaleItems (GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId, Description, Quantity, UnitPrice, DiscountAmount, CostAmount, Notes, SaleUnit, UnitFactor, TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_saleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX: include tax columns from the JSON items (previously dropped)
        INSERT INTO GenericSaleItems (GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId, Description, Quantity, UnitPrice, DiscountAmount, CostAmount, Notes, SaleUnit, UnitFactor, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_saleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN v_saleid;
END;
$$;

-- Fix spgenericsale_update ELSE branch
CREATE OR REPLACE FUNCTION public.spgenericsale_update(
    p_genericsaleid integer, p_farmid text,
    p_saledate timestamp without time zone DEFAULT NULL, p_genericcustomerid integer DEFAULT NULL,
    p_branchid integer DEFAULT NULL, p_salestype text DEFAULT 'WalkInSale', p_saleschannel text DEFAULT NULL,
    p_salespersonstaffid integer DEFAULT NULL, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0,
    p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL, p_genericcashaccountid integer DEFAULT NULL,
    p_receiptnumber text DEFAULT NULL, p_notes text DEFAULT NULL, p_updatedby text DEFAULT NULL,
    p_items jsonb DEFAULT NULL, p_applycreditamount numeric DEFAULT 0,
    p_taxinclusive BOOLEAN DEFAULT NULL)
 RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    v_status text; v_subtotal numeric; v_total numeric; v_balance numeric;
    v_paystatus text; v_autotax boolean := FALSE; v_linetaxtotal numeric := 0;
    v_headertax numeric; v_inclusive boolean := FALSE;
BEGIN
    SELECT gs.status INTO v_status FROM genericsales gs
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid AND gs.isdeleted = FALSE FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Sale #% was not found.', p_genericsaleid USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft sale can be edited; sale #% is %.', p_genericsaleid, v_status USING ERRCODE = 'P0001'; END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Sale must have at least one item.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN RAISE EXCEPTION 'Item quantity must be greater than zero.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitprice numeric) WHERE it.unitprice < 0) THEN RAISE EXCEPTION 'Item unit price cannot be negative.'; END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
      FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitprice numeric, discountamount numeric);

    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax; END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paystatus := CASE
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
        ELSE 'Partial' END;

    UPDATE genericsales gs SET saledate = COALESCE(p_saledate, gs.saledate), genericcustomerid = p_genericcustomerid,
        branchid = COALESCE(p_branchid, gs.branchid), salestype = COALESCE(p_salestype, gs.salestype),
        saleschannel = COALESCE(p_saleschannel, gs.saleschannel), salespersonstaffid = COALESCE(p_salespersonstaffid, gs.salespersonstaffid),
        subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
        taxamount = v_headertax, totalamount = v_total,
        amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
        paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
        receiptnumber = p_receiptnumber, notes = p_notes,
        applycreditamount = COALESCE(p_applycreditamount, 0), updatedat = (now() AT TIME ZONE 'utc')
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid;

    DELETE FROM genericsaleitems WHERE genericsaleid = p_genericsaleid AND farmid = p_farmid;

    IF v_autotax THEN
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, genericserviceid, description, quantity, unitprice, discountamount, costamount, notes, saleunit, unitfactor, taxmode, taxprofileid, taxrate, taxamount, taxinclusive)
        SELECT p_genericsaleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX: include tax columns from the JSON items
        INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, genericserviceid, description, quantity, unitprice, discountamount, costamount, notes, saleunit, unitfactor, taxrate, taxamount, taxinclusive)
        SELECT p_genericsaleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid, it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0), it.costamount, it.notes, NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN p_genericsaleid;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 3. Purchase SPs: same fix for non-autotax ELSE branches.
-- ---------------------------------------------------------------------------

-- Fix spgenericpurchase_insert ELSE branch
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
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor, TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX: include tax columns from the JSON items
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor, TaxRate, TaxAmount, TaxInclusive)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN v_purchaseid;
END;
$$;

-- Fix spgenericpurchase_update ELSE branch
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
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor, taxmode, taxprofileid, taxrate, taxamount, taxinclusive)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1), tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        -- 673 FIX: include tax columns
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor, taxrate, taxamount, taxinclusive)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean);
    END IF;

    RETURN p_genericpurchaseid;
END;
$$;
