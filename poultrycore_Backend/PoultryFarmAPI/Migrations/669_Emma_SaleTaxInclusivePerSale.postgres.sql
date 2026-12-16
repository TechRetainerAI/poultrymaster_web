-- =============================================================================
-- 669  Fix: The per-sale tax-inclusive toggle was ignored — the SP always read
--      the company default from GenericCompanyTaxSettings.  Now both insert and
--      update accept p_taxinclusive BOOLEAN; when supplied it overrides the
--      company default so a user toggling "Tax included in price" on the sale
--      form gets the correct total (subtotal − discount, not + tax).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. spgenericsale_insert — add p_taxinclusive parameter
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
    -- Per-sale override: if the caller says inclusive/exclusive, use that
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        -- Fall back to manual tax when auto-resolved line taxes total to 0
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    -- Tax-inclusive: price already contains tax, don't add it on top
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
-- 2. spgenericsale_update — add p_taxinclusive parameter
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericsale_update(
    p_genericsaleid integer, p_farmid text,
    p_saledate timestamp without time zone DEFAULT NULL, p_genericcustomerid integer DEFAULT NULL,
    p_branchid integer DEFAULT NULL, p_salestype text DEFAULT 'WalkInSale', p_saleschannel text DEFAULT NULL,
    p_salespersonstaffid integer DEFAULT NULL, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0,
    p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL, p_genericcashaccountid integer DEFAULT NULL,
    p_receiptnumber text DEFAULT NULL, p_notes text DEFAULT NULL, p_updatedby text DEFAULT NULL,
    p_items jsonb DEFAULT NULL, p_applycreditamount numeric DEFAULT 0,
    p_taxinclusive BOOLEAN DEFAULT NULL)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status    text;
    v_subtotal  numeric;
    v_total     numeric;
    v_balance   numeric;
    v_paystatus text;
    v_autotax   boolean := FALSE;
    v_linetaxtotal numeric := 0;
    v_headertax numeric;
    v_inclusive  boolean := FALSE;
BEGIN
    SELECT gs.status INTO v_status
      FROM genericsales gs
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid AND gs.isdeleted = FALSE
       FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Sale #% was not found.', p_genericsaleid USING ERRCODE = 'P0001';
    END IF;
    IF v_status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a Draft sale can be edited; sale #% is %.', p_genericsaleid, v_status USING ERRCODE = 'P0001';
    END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Sale must have at least one item.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN
        RAISE EXCEPTION 'Item quantity must be greater than zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitprice numeric) WHERE it.unitprice < 0) THEN
        RAISE EXCEPTION 'Item unit price cannot be negative.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitfactor numeric)
               WHERE it.unitfactor IS NOT NULL AND it.unitfactor <= 0) THEN
        RAISE EXCEPTION 'Unit conversion factor must be greater than zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(itemtype text)
               WHERE it.itemtype NOT IN ('Product', 'Service')) THEN
        RAISE EXCEPTION 'Item type must be Product or Service.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer)
        WHERE (it.itemtype = 'Product' AND it.genericproductid IS NULL)
           OR (it.itemtype = 'Service' AND it.genericserviceid IS NULL)) THEN
        RAISE EXCEPTION 'Product items need GenericProductId; service items need GenericServiceId.';
    END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0)
      INTO v_subtotal
      FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitprice numeric, discountamount numeric);

    -- Autotax: same logic as insert, with fallback to manual tax
    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive
      FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    -- Per-sale override
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer, description text, quantity numeric, unitprice numeric, discountamount numeric, costamount numeric, notes text, saleunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    -- Tax-inclusive: price already contains tax, don't add on top
    IF v_inclusive THEN
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE
        v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paystatus :=
        CASE
            WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
            WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
            ELSE 'Partial'
        END;

    UPDATE genericsales gs
       SET saledate = COALESCE(p_saledate, gs.saledate),
           genericcustomerid = p_genericcustomerid,
           branchid = COALESCE(p_branchid, gs.branchid),
           salestype = COALESCE(p_salestype, gs.salestype),
           saleschannel = COALESCE(p_saleschannel, gs.saleschannel),
           salespersonstaffid = COALESCE(p_salespersonstaffid, gs.salespersonstaffid),
           subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
           taxamount = v_headertax, totalamount = v_total,
           amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
           paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
           receiptnumber = p_receiptnumber, notes = p_notes,
           applycreditamount = COALESCE(p_applycreditamount, 0),
           updatedat = (now() AT TIME ZONE 'utc')
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid;

    -- Replace items: a Draft has posted nothing.
    DELETE FROM genericsaleitems WHERE genericsaleid = p_genericsaleid AND farmid = p_farmid;

    IF v_autotax THEN
        INSERT INTO genericsaleitems (
            genericsaleid, farmid, itemtype, genericproductid, genericserviceid,
            description, quantity, unitprice, discountamount, costamount, notes,
            saleunit, unitfactor, taxmode, taxprofileid, taxrate, taxamount, taxinclusive
        )
        SELECT p_genericsaleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid,
               it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0),
               it.costamount, it.notes,
               NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1),
               tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM   jsonb_to_recordset(p_items) AS it(
                   itemtype text, genericproductid integer, genericserviceid integer,
                   description text, quantity numeric, unitprice numeric,
                   discountamount numeric, costamount numeric, notes text,
                   saleunit text, unitfactor numeric, taxmode text, taxrate numeric,
                   taxamount numeric, taxinclusive boolean)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(it.itemtype, 'Product'), COALESCE(it.genericproductid, it.genericserviceid), (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO genericsaleitems (
            genericsaleid, farmid, itemtype, genericproductid, genericserviceid,
            description, quantity, unitprice, discountamount, costamount, notes,
            saleunit, unitfactor
        )
        SELECT p_genericsaleid, p_farmid, COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid,
               it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0),
               it.costamount, it.notes,
               NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1)
        FROM   jsonb_to_recordset(p_items) AS it(
                   itemtype text, genericproductid integer, genericserviceid integer,
                   description text, quantity numeric, unitprice numeric,
                   discountamount numeric, costamount numeric, notes text,
                   saleunit text, unitfactor numeric);
    END IF;

    RETURN p_genericsaleid;
END
$function$;
