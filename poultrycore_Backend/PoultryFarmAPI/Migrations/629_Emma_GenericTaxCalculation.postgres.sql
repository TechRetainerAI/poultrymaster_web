-- =============================================================================
-- 629  Generic Tax Calculation — Line-Level Tax on Sales, Purchases, Expenses
--
-- Adds:
--   TaxMode, TaxRate, TaxAmount, TaxInclusive columns to sale/purchase items
--   TaxAmount, TaxRate, TaxMode, recoverability columns to expenses
--   GenericTransactionTaxComponents table for detailed audit
--   Updated insert/update SPs to auto-calculate line-level tax
--   Tax calculation helper function
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add tax columns to GenericSaleItems
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericsaleitems' AND column_name = 'taxmode') THEN
        ALTER TABLE GenericSaleItems
            ADD COLUMN TaxMode VARCHAR(30) DEFAULT 'Auto',
            ADD COLUMN TaxProfileId INT,
            ADD COLUMN TaxRate DECIMAL(8,4) DEFAULT 0,
            ADD COLUMN TaxAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN TaxInclusive BOOLEAN DEFAULT FALSE;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Add tax columns to GenericPurchaseItems
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericpurchaseitems' AND column_name = 'taxmode') THEN
        ALTER TABLE GenericPurchaseItems
            ADD COLUMN TaxMode VARCHAR(30) DEFAULT 'Auto',
            ADD COLUMN TaxProfileId INT,
            ADD COLUMN TaxRate DECIMAL(8,4) DEFAULT 0,
            ADD COLUMN TaxAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN TaxInclusive BOOLEAN DEFAULT FALSE,
            ADD COLUMN Recoverability VARCHAR(30) DEFAULT 'FullyRecoverable',
            ADD COLUMN RecoveryPercent DECIMAL(5,2) DEFAULT 100,
            ADD COLUMN RecoverableAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN NonRecoverableAmount DECIMAL(14,2) DEFAULT 0;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Add tax columns to GenericExpenses
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericexpenses' AND column_name = 'taxamount') THEN
        ALTER TABLE GenericExpenses
            ADD COLUMN TaxAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN TaxRate DECIMAL(8,4) DEFAULT 0,
            ADD COLUMN TaxMode VARCHAR(30) DEFAULT 'None',
            ADD COLUMN TaxInclusive BOOLEAN DEFAULT FALSE,
            ADD COLUMN TaxProfileId INT,
            ADD COLUMN Recoverability VARCHAR(30) DEFAULT 'NonRecoverable',
            ADD COLUMN RecoveryPercent DECIMAL(5,2) DEFAULT 0,
            ADD COLUMN RecoverableAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN NonRecoverableAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN PreTaxAmount DECIMAL(14,2);
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. GenericTransactionTaxComponents (detailed audit per line per component)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTransactionTaxComponents (
    GenericTransactionTaxComponentId BIGSERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    SourceType              VARCHAR(30) NOT NULL,  -- Sale, Purchase, Expense
    SourceId                INT NOT NULL,
    SourceLineId            INT,                    -- sale item / purchase item id
    GenericTaxProfileId     INT,
    GenericTaxProfileComponentId INT,
    ComponentName           VARCHAR(100),
    TaxRate                 DECIMAL(8,4) NOT NULL DEFAULT 0,
    TaxableAmount           DECIMAL(14,2) NOT NULL DEFAULT 0,
    TaxAmount               DECIMAL(14,2) NOT NULL DEFAULT 0,
    CalculationBasis        VARCHAR(30) DEFAULT 'Independent',
    TaxInclusive            BOOLEAN DEFAULT FALSE,
    Recoverability          VARCHAR(30) DEFAULT 'FullyRecoverable',
    RecoveryPercent         DECIMAL(5,2) DEFAULT 100,
    RecoverableAmount       DECIMAL(14,2) DEFAULT 0,
    NonRecoverableAmount    DECIMAL(14,2) DEFAULT 0,
    ProjectId               INT,
    TaxAuthorityId          INT,
    TaxRegistrationId       INT,
    TransactionDate         DATE,
    OverrideType            VARCHAR(30),  -- NULL=auto, Rate, Amount
    OverrideBy              TEXT,
    Status                  VARCHAR(20) DEFAULT 'Active',  -- Active, Reversed, Adjusted
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_generictxtaxcomp_source ON GenericTransactionTaxComponents(FarmId, SourceType, SourceId);
CREATE INDEX IF NOT EXISTS ix_generictxtaxcomp_farm_date ON GenericTransactionTaxComponents(FarmId, TransactionDate);

-- ---------------------------------------------------------------------------
-- 5. Tax calculation helper: calculates tax for a single line
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_calctax(
    p_taxableamount DECIMAL,
    p_taxrate DECIMAL,
    p_taxinclusive BOOLEAN,
    p_roundingrule VARCHAR DEFAULT 'HalfUp'
) RETURNS DECIMAL LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v_tax DECIMAL;
BEGIN
    IF p_taxrate IS NULL OR p_taxrate = 0 OR p_taxableamount IS NULL OR p_taxableamount = 0 THEN
        RETURN 0;
    END IF;

    IF COALESCE(p_taxinclusive, FALSE) THEN
        -- Tax-inclusive: price already contains tax
        -- tax = price - (price / (1 + rate/100))
        v_tax := p_taxableamount - (p_taxableamount / (1 + p_taxrate / 100));
    ELSE
        -- Tax-exclusive: tax is added on top
        v_tax := p_taxableamount * p_taxrate / 100;
    END IF;

    -- Rounding
    IF p_roundingrule = 'Down' THEN
        RETURN TRUNC(v_tax, 2);
    ELSIF p_roundingrule = 'Up' THEN
        RETURN CEIL(v_tax * 100) / 100;
    ELSE  -- HalfUp (default), HalfEven, HalfDown all round to 2dp
        RETURN ROUND(v_tax, 2);
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Auto-resolve and calculate tax for a sale/purchase line
-- Returns: taxmode, taxrate, taxamount, taxinclusive, recoverability, recoverypercent
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_autotaxline(
    p_farmid TEXT,
    p_transactiontype VARCHAR,  -- Sale, Purchase, Expense
    p_itemtype VARCHAR,         -- Product, Service
    p_itemid INT,
    p_taxableamount DECIMAL,
    p_linetaxmode VARCHAR DEFAULT NULL,      -- NULL=auto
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

    -- Manual override: user provided exact amount
    IF p_linetaxmode = 'OverrideAmount' AND p_linetaxamount IS NOT NULL THEN
        RETURN QUERY SELECT 'OverrideAmount'::VARCHAR, COALESCE(p_linetaxrate, 0)::DECIMAL,
            p_linetaxamount, COALESCE(p_linetaxinclusive, FALSE),
            COALESCE(v_settings.DefaultRecoverability, 'FullyRecoverable')::VARCHAR,
            COALESCE(v_settings.DefaultRecoveryPercent, 100)::DECIMAL, NULL::INT;
        RETURN;
    END IF;

    -- Override rate: user provided rate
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
        -- No config or manual mode - use whatever the user passed (possibly 0)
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

    -- Use resolved config
    v_rate := v_resolved.resolved_rate;
    v_inclusive := v_resolved.tax_inclusive;
    v_tax := fngeneric_calctax(p_taxableamount, v_rate, v_inclusive, v_roundrule);

    RETURN QUERY SELECT v_resolved.resolved_mode, v_rate, v_tax, v_inclusive,
        v_resolved.recoverability, v_resolved.recovery_percent,
        v_resolved.resolved_profile_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Recreate spgenericsale_insert with line-level tax support
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsale_insert(
    p_farmid TEXT,
    p_saledate TIMESTAMP DEFAULT NULL,
    p_genericcustomerid INT DEFAULT NULL,
    p_branchid INT DEFAULT NULL,
    p_salestype TEXT DEFAULT 'WalkInSale',
    p_saleschannel TEXT DEFAULT NULL,
    p_salespersonstaffid INT DEFAULT NULL,
    p_headerdiscountamount NUMERIC DEFAULT 0,
    p_taxamount NUMERIC DEFAULT 0,
    p_amountpaid NUMERIC DEFAULT 0,
    p_paymentmethod TEXT DEFAULT NULL,
    p_genericcashaccountid INT DEFAULT NULL,
    p_receiptnumber TEXT DEFAULT NULL,
    p_notes TEXT DEFAULT NULL,
    p_createdby TEXT DEFAULT NULL,
    p_items JSONB DEFAULT NULL,
    p_applycreditamount NUMERIC DEFAULT 0
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_saleid INT;
    v_subtotal NUMERIC := 0;
    v_total NUMERIC;
    v_balance NUMERIC;
    v_paymentstatus TEXT;
    v_saledate TIMESTAMP;
    v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0;
    v_headertax NUMERIC;
    v_rec RECORD;
BEGIN
    v_saledate := COALESCE(p_saledate, (now() AT TIME ZONE 'utc'));

    -- Check if auto-tax is enabled for this company
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    -- Calculate subtotal from items
    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(
        itemtype text, genericproductid integer, genericserviceid integer,
        description text, quantity numeric, unitprice numeric,
        discountamount numeric, costamount numeric, notes text,
        saleunit text, unitfactor numeric,
        taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean
    );

    -- If auto-tax enabled, calculate line taxes and sum them
    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(
            itemtype text, genericproductid integer, genericserviceid integer,
            description text, quantity numeric, unitprice numeric,
            discountamount numeric, costamount numeric, notes text,
            saleunit text, unitfactor numeric,
            taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean
        )
        CROSS JOIN LATERAL fngeneric_autotaxline(
            p_farmid, 'Sale',
            COALESCE(it.itemtype, 'Product'),
            COALESCE(it.genericproductid, it.genericserviceid),
            (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)),
            it.taxmode, it.taxrate, it.taxamount, it.taxinclusive
        ) AS tax;
        v_headertax := v_linetaxtotal;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paymentstatus := CASE
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
        WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
        ELSE 'Partial'
    END;

    -- Insert header
    INSERT INTO GenericSales (
        FarmId, SaleDate, GenericCustomerId, BranchId, SalesType, SalesChannel,
        SalespersonStaffId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount,
        AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId,
        ReceiptNumber, Status, Notes, CreatedBy, CreatedAt, ApplyCreditAmount
    ) VALUES (
        p_farmid, v_saledate, p_genericcustomerid, p_branchid, p_salestype, p_saleschannel,
        p_salespersonstaffid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total,
        COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus,
        p_paymentmethod, p_genericcashaccountid,
        p_receiptnumber, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'),
        COALESCE(p_applycreditamount, 0)
    ) RETURNING GenericSaleId INTO v_saleid;

    -- Insert items with tax
    IF v_autotax THEN
        INSERT INTO GenericSaleItems (
            GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId,
            Description, Quantity, UnitPrice, DiscountAmount, LineTotal,
            CostAmount, Notes, SaleUnit, UnitFactor,
            TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive
        )
        SELECT v_saleid, p_farmid,
            COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid,
            it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0),
            it.quantity * it.unitprice - COALESCE(it.discountamount, 0),
            it.costamount, it.notes,
            it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive
        FROM jsonb_to_recordset(p_items) AS it(
            itemtype text, genericproductid integer, genericserviceid integer,
            description text, quantity numeric, unitprice numeric,
            discountamount numeric, costamount numeric, notes text,
            saleunit text, unitfactor numeric,
            taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean
        )
        CROSS JOIN LATERAL fngeneric_autotaxline(
            p_farmid, 'Sale',
            COALESCE(it.itemtype, 'Product'),
            COALESCE(it.genericproductid, it.genericserviceid),
            (it.quantity * it.unitprice - COALESCE(it.discountamount, 0)),
            it.taxmode, it.taxrate, it.taxamount, it.taxinclusive
        ) AS tax;
    ELSE
        INSERT INTO GenericSaleItems (
            GenericSaleId, FarmId, ItemType, GenericProductId, GenericServiceId,
            Description, Quantity, UnitPrice, DiscountAmount, LineTotal,
            CostAmount, Notes, SaleUnit, UnitFactor
        )
        SELECT v_saleid, p_farmid,
            COALESCE(it.itemtype, 'Product'), it.genericproductid, it.genericserviceid,
            it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0),
            it.quantity * it.unitprice - COALESCE(it.discountamount, 0),
            it.costamount, it.notes,
            it.saleunit, COALESCE(NULLIF(it.unitfactor, 0), 1)
        FROM jsonb_to_recordset(p_items) AS it(
            itemtype text, genericproductid integer, genericserviceid integer,
            description text, quantity numeric, unitprice numeric,
            discountamount numeric, costamount numeric, notes text,
            saleunit text, unitfactor numeric
        );
    END IF;

    RETURN v_saleid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Recreate spgenericpurchase_insert with line-level tax support
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericpurchase_insert(
    p_farmid TEXT,
    p_purchasedate TIMESTAMP,
    p_genericsupplierid INT,
    p_branchid INT,
    p_headerdiscountamount NUMERIC,
    p_taxamount NUMERIC,
    p_amountpaid NUMERIC,
    p_paymentmethod TEXT,
    p_genericcashaccountid INT,
    p_invoicenumber TEXT,
    p_receipturl TEXT,
    p_receivedbystaffid INT,
    p_notes TEXT,
    p_createdby TEXT,
    p_items JSONB
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_purchaseid INT;
    v_subtotal NUMERIC := 0;
    v_total NUMERIC;
    v_balance NUMERIC;
    v_paymentstatus TEXT;
    v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0;
    v_headertax NUMERIC;
BEGIN
    -- Check if auto-tax is enabled
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    -- Calculate subtotal
    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(
        genericproductid integer, description text, quantity numeric,
        unitcost numeric, discountamount numeric, notes text,
        purchaseunit text, unitfactor numeric,
        taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean
    );

    -- Calculate line taxes if auto-tax enabled
    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(
            genericproductid integer, description text, quantity numeric,
            unitcost numeric, discountamount numeric, notes text,
            purchaseunit text, unitfactor numeric,
            taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean
        )
        CROSS JOIN LATERAL fngeneric_autotaxline(
            p_farmid, 'Purchase', 'Product', it.genericproductid,
            (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)),
            it.taxmode, it.taxrate, it.taxamount, it.taxinclusive
        ) AS tax;
        v_headertax := v_linetaxtotal;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paymentstatus := CASE
        WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid'
        WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid'
        ELSE 'Partial'
    END;

    -- Insert header
    INSERT INTO GenericPurchases (
        FarmId, PurchaseDate, GenericSupplierId, BranchId,
        SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount,
        AmountPaid, Balance, PaymentStatus, PaymentMethod,
        GenericCashAccountId, InvoiceNumber, ReceiptUrl,
        ReceivedByStaffId, Status, Notes, CreatedBy, CreatedAt
    ) VALUES (
        p_farmid, p_purchasedate, p_genericsupplierid, p_branchid,
        v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total,
        COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus,
        p_paymentmethod, p_genericcashaccountid, p_invoicenumber, p_receipturl,
        p_receivedbystaffid, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc')
    ) RETURNING GenericPurchaseId INTO v_purchaseid;

    -- Insert items with tax
    IF v_autotax THEN
        INSERT INTO GenericPurchaseItems (
            GenericPurchaseId, FarmId, GenericProductId,
            Description, Quantity, UnitCost, DiscountAmount, LineTotal,
            Notes, PurchaseUnit, UnitFactor,
            TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount
        )
        SELECT v_purchaseid, p_farmid, it.genericproductid,
            it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0),
            it.quantity * it.unitcost - COALESCE(it.discountamount, 0),
            it.notes,
            it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            tax.out_recoverability, tax.out_recoverypercent,
            ROUND(tax.out_taxamount * tax.out_recoverypercent / 100, 2),
            tax.out_taxamount - ROUND(tax.out_taxamount * tax.out_recoverypercent / 100, 2)
        FROM jsonb_to_recordset(p_items) AS it(
            genericproductid integer, description text, quantity numeric,
            unitcost numeric, discountamount numeric, notes text,
            purchaseunit text, unitfactor numeric,
            taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean
        )
        CROSS JOIN LATERAL fngeneric_autotaxline(
            p_farmid, 'Purchase', 'Product', it.genericproductid,
            (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)),
            it.taxmode, it.taxrate, it.taxamount, it.taxinclusive
        ) AS tax;
    ELSE
        INSERT INTO GenericPurchaseItems (
            GenericPurchaseId, FarmId, GenericProductId,
            Description, Quantity, UnitCost, DiscountAmount, LineTotal,
            Notes, PurchaseUnit, UnitFactor
        )
        SELECT v_purchaseid, p_farmid, it.genericproductid,
            it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0),
            it.quantity * it.unitcost - COALESCE(it.discountamount, 0),
            it.notes,
            it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1)
        FROM jsonb_to_recordset(p_items) AS it(
            genericproductid integer, description text, quantity numeric,
            unitcost numeric, discountamount numeric, notes text,
            purchaseunit text, unitfactor numeric
        );
    END IF;

    RETURN v_purchaseid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Update spgenericsale_getbyid_rs2 to include tax columns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsale_getbyid_rs2(p_genericsaleid INT, p_farmid TEXT)
RETURNS TABLE(
    GenericSaleItemId INT, GenericSaleId INT, FarmId TEXT,
    ItemType VARCHAR, GenericProductId INT, GenericServiceId INT,
    Description VARCHAR, Quantity NUMERIC, UnitPrice NUMERIC,
    DiscountAmount NUMERIC, LineTotal NUMERIC, CostAmount NUMERIC,
    Notes VARCHAR, SaleUnit VARCHAR, UnitFactor NUMERIC,
    TaxMode VARCHAR, TaxProfileId INT, TaxRate NUMERIC,
    TaxAmount NUMERIC, TaxInclusive BOOLEAN
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericSaleItemId, i.GenericSaleId, i.FarmId,
           i.ItemType, i.GenericProductId, i.GenericServiceId,
           i.Description, i.Quantity, i.UnitPrice,
           i.DiscountAmount, i.LineTotal, i.CostAmount,
           i.Notes, i.SaleUnit, i.UnitFactor,
           COALESCE(i.TaxMode, 'Auto'), i.TaxProfileId,
           COALESCE(i.TaxRate, 0), COALESCE(i.TaxAmount, 0),
           COALESCE(i.TaxInclusive, FALSE)
    FROM GenericSaleItems i
    WHERE i.GenericSaleId = p_genericsaleid AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericSaleItemId;
$$;

-- ---------------------------------------------------------------------------
-- 10. Update spgenericpurchase_getbyid result set 2 (items) to include tax
-- ---------------------------------------------------------------------------
-- Note: The purchase getbyid SP varies by migration version. We add a new
-- function that the service can call to get items with tax columns.
CREATE OR REPLACE FUNCTION spgenericpurchase_getitems(p_purchaseid INT, p_farmid TEXT)
RETURNS TABLE(
    GenericPurchaseItemId INT, GenericPurchaseId INT, FarmId TEXT,
    GenericProductId INT, Description VARCHAR,
    Quantity NUMERIC, UnitCost NUMERIC, DiscountAmount NUMERIC,
    LineTotal NUMERIC, Notes VARCHAR,
    PurchaseUnit VARCHAR, UnitFactor NUMERIC,
    TaxMode VARCHAR, TaxProfileId INT, TaxRate NUMERIC,
    TaxAmount NUMERIC, TaxInclusive BOOLEAN,
    Recoverability VARCHAR, RecoveryPercent NUMERIC,
    RecoverableAmount NUMERIC, NonRecoverableAmount NUMERIC
) LANGUAGE sql STABLE AS $$
    SELECT i.GenericPurchaseItemId, i.GenericPurchaseId, i.FarmId,
           i.GenericProductId, i.Description,
           i.Quantity, i.UnitCost, i.DiscountAmount,
           i.LineTotal, i.Notes,
           i.PurchaseUnit, i.UnitFactor,
           COALESCE(i.TaxMode, 'Auto'), i.TaxProfileId,
           COALESCE(i.TaxRate, 0), COALESCE(i.TaxAmount, 0),
           COALESCE(i.TaxInclusive, FALSE),
           COALESCE(i.Recoverability, 'FullyRecoverable'),
           COALESCE(i.RecoveryPercent, 100),
           COALESCE(i.RecoverableAmount, 0),
           COALESCE(i.NonRecoverableAmount, 0)
    FROM GenericPurchaseItems i
    WHERE i.GenericPurchaseId = p_purchaseid AND lower(i.FarmId) = lower(p_farmid)
    ORDER BY i.GenericPurchaseItemId;
$$;
