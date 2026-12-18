-- =============================================================================
-- 632  Generic Tax Returns & Filing Management
--
-- Tables:
--   GenericTaxReturns          – tax return periods with filing/payment status
--   GenericTaxReturnSnapshots  – frozen data snapshot when return is filed
--
-- Functions:
--   spgenerictaxreturn_*       – CRUD + filing workflow
--   fngeneric_taxreturndata    – compute return figures from tax ledger
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericTaxReturns
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxReturns (
    GenericTaxReturnId      SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    TaxAuthorityId          INT REFERENCES GenericTaxAuthorities(GenericTaxAuthorityId),
    TaxRegistrationId       INT REFERENCES GenericTaxRegistrations(GenericTaxRegistrationId),
    TaxType                 VARCHAR(60),
    PeriodStart             DATE NOT NULL,
    PeriodEnd               DATE NOT NULL,
    FilingDeadline          DATE,
    PaymentDeadline         DATE,
    -- Computed figures
    ReportableOutputTax     DECIMAL(14,2) DEFAULT 0,
    EligibleInputTax        DECIMAL(14,2) DEFAULT 0,
    OpeningCredits          DECIMAL(14,2) DEFAULT 0,
    Adjustments             DECIMAL(14,2) DEFAULT 0,
    NetDeclaredAmount       DECIMAL(14,2) DEFAULT 0,
    -- Filing
    FilingStatus            VARCHAR(30) DEFAULT 'Draft',  -- Draft,UnderReview,ReadyForFiling,Filed,AmendmentRequired,Amended
    FilingReference         VARCHAR(200),
    FiledDate               DATE,
    FiledBy                 TEXT,
    -- Payment
    PaymentStatus           VARCHAR(30) DEFAULT 'Unpaid',  -- Unpaid,PartiallyPaid,Paid,Overdue,CreditBalance
    TotalPaid               DECIMAL(14,2) DEFAULT 0,
    -- Meta
    Notes                   VARCHAR(1000),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ,
    UNIQUE(FarmId, TaxRegistrationId, PeriodStart, PeriodEnd)
);
CREATE INDEX IF NOT EXISTS ix_generictaxreturns_farm ON GenericTaxReturns(FarmId, PeriodStart);

-- ---------------------------------------------------------------------------
-- 2. GenericTaxReturnSnapshots (frozen at filing time)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxReturnSnapshots (
    GenericTaxReturnSnapshotId SERIAL PRIMARY KEY,
    GenericTaxReturnId      INT NOT NULL REFERENCES GenericTaxReturns(GenericTaxReturnId),
    FarmId                  TEXT NOT NULL,
    SnapshotDate            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    SnapshotData            JSONB NOT NULL,  -- full breakdown: sales, purchases, credits, adjustments
    SnapshotBy              TEXT,
    SnapshotReason          VARCHAR(200) DEFAULT 'Filed'
);

-- ---------------------------------------------------------------------------
-- 3. Compute return figures from actual data
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxreturndata(
    p_farmid TEXT, p_periodstart DATE, p_periodend DATE, p_registrationid INT DEFAULT NULL
) RETURNS TABLE(
    reportable_output_tax DECIMAL,
    eligible_input_tax DECIMAL,
    recoverable_tax DECIMAL,
    nonrecoverable_tax DECIMAL,
    net_liability DECIMAL,
    taxable_sales_count BIGINT,
    taxable_purchases_count BIGINT,
    total_taxable_sales DECIMAL,
    total_taxable_purchases DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT
        -- Output tax from sales
        COALESCE((SELECT SUM(COALESCE(i.taxamount, 0))
            FROM genericsales s JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
            WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved'
              AND s.saledate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0), 0),
        -- Eligible input tax (recoverable portion)
        COALESCE((SELECT SUM(COALESCE(i.recoverableamount, 0))
            FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
            WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
              AND p.purchasedate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0), 0),
        -- Total recoverable
        COALESCE((SELECT SUM(COALESCE(i.recoverableamount, 0))
            FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
            WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
              AND p.purchasedate::date BETWEEN p_periodstart AND p_periodend), 0),
        -- Total non-recoverable
        COALESCE((SELECT SUM(COALESCE(i.nonrecoverableamount, 0))
            FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
            WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
              AND p.purchasedate::date BETWEEN p_periodstart AND p_periodend), 0),
        -- Net liability (output - recoverable input)
        COALESCE((SELECT SUM(COALESCE(i.taxamount, 0))
            FROM genericsales s JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
            WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved'
              AND s.saledate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0), 0)
        - COALESCE((SELECT SUM(COALESCE(i.recoverableamount, 0))
            FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
            WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
              AND p.purchasedate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0), 0),
        -- Counts
        (SELECT COUNT(DISTINCT s.genericsaleid)
            FROM genericsales s JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
            WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved'
              AND s.saledate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0),
        (SELECT COUNT(DISTINCT p.genericpurchaseid)
            FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
            WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
              AND p.purchasedate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0),
        -- Totals
        COALESCE((SELECT SUM(i.linetotal)
            FROM genericsales s JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
            WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved'
              AND s.saledate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0), 0),
        COALESCE((SELECT SUM(i.linetotal)
            FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
            WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
              AND p.purchasedate::date BETWEEN p_periodstart AND p_periodend
              AND COALESCE(i.taxamount, 0) > 0), 0);
$$;

-- ---------------------------------------------------------------------------
-- 4. CRUD for tax returns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxreturn_getall(p_farmid TEXT)
RETURNS TABLE(
    GenericTaxReturnId INT, FarmId TEXT, TaxAuthorityId INT, AuthorityName VARCHAR,
    TaxRegistrationId INT, RegistrationNumber VARCHAR, TaxType VARCHAR,
    PeriodStart DATE, PeriodEnd DATE, FilingDeadline DATE, PaymentDeadline DATE,
    ReportableOutputTax DECIMAL, EligibleInputTax DECIMAL,
    OpeningCredits DECIMAL, Adjustments DECIMAL, NetDeclaredAmount DECIMAL,
    FilingStatus VARCHAR, FilingReference VARCHAR, FiledDate DATE, FiledBy TEXT,
    PaymentStatus VARCHAR, TotalPaid DECIMAL,
    Notes VARCHAR, CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT r.GenericTaxReturnId, r.FarmId, r.TaxAuthorityId, a.AuthorityName,
           r.TaxRegistrationId, reg.RegistrationNumber, r.TaxType,
           r.PeriodStart, r.PeriodEnd, r.FilingDeadline, r.PaymentDeadline,
           r.ReportableOutputTax, r.EligibleInputTax,
           r.OpeningCredits, r.Adjustments, r.NetDeclaredAmount,
           r.FilingStatus, r.FilingReference, r.FiledDate, r.FiledBy,
           r.PaymentStatus, r.TotalPaid,
           r.Notes, r.CreatedBy, r.CreatedAt, r.UpdatedAt
    FROM GenericTaxReturns r
    LEFT JOIN GenericTaxAuthorities a ON a.GenericTaxAuthorityId = r.TaxAuthorityId
    LEFT JOIN GenericTaxRegistrations reg ON reg.GenericTaxRegistrationId = r.TaxRegistrationId
    WHERE lower(r.FarmId) = lower(p_farmid)
    ORDER BY r.PeriodEnd DESC, r.GenericTaxReturnId DESC;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxreturn_upsert(
    p_farmid TEXT, p_id INT,
    p_taxauthorityid INT, p_taxregistrationid INT, p_taxtype VARCHAR,
    p_periodstart DATE, p_periodend DATE, p_filingdeadline DATE, p_paymentdeadline DATE,
    p_adjustments DECIMAL, p_openingcredits DECIMAL, p_notes VARCHAR, p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT; v_data RECORD;
BEGIN
    -- Auto-compute figures from actual transaction data
    SELECT * INTO v_data FROM fngeneric_taxreturndata(p_farmid, p_periodstart, p_periodend, p_taxregistrationid);

    IF p_id IS NOT NULL AND p_id > 0 THEN
        -- Cannot edit a filed return
        IF EXISTS (SELECT 1 FROM GenericTaxReturns WHERE GenericTaxReturnId = p_id AND FilingStatus = 'Filed') THEN
            RAISE EXCEPTION 'Cannot modify a filed tax return. Create an amendment instead.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE GenericTaxReturns SET
            TaxAuthorityId = p_taxauthorityid, TaxRegistrationId = p_taxregistrationid, TaxType = p_taxtype,
            PeriodStart = p_periodstart, PeriodEnd = p_periodend,
            FilingDeadline = p_filingdeadline, PaymentDeadline = p_paymentdeadline,
            ReportableOutputTax = v_data.reportable_output_tax,
            EligibleInputTax = v_data.eligible_input_tax,
            OpeningCredits = COALESCE(p_openingcredits, 0),
            Adjustments = COALESCE(p_adjustments, 0),
            NetDeclaredAmount = v_data.reportable_output_tax - v_data.eligible_input_tax - COALESCE(p_openingcredits, 0) + COALESCE(p_adjustments, 0),
            Notes = p_notes, UpdatedAt = NOW()
        WHERE GenericTaxReturnId = p_id AND lower(FarmId) = lower(p_farmid);
        RETURN p_id;
    ELSE
        INSERT INTO GenericTaxReturns (FarmId, TaxAuthorityId, TaxRegistrationId, TaxType,
            PeriodStart, PeriodEnd, FilingDeadline, PaymentDeadline,
            ReportableOutputTax, EligibleInputTax, OpeningCredits, Adjustments, NetDeclaredAmount,
            Notes, CreatedBy)
        VALUES (p_farmid, p_taxauthorityid, p_taxregistrationid, p_taxtype,
            p_periodstart, p_periodend, p_filingdeadline, p_paymentdeadline,
            v_data.reportable_output_tax, v_data.eligible_input_tax,
            COALESCE(p_openingcredits, 0), COALESCE(p_adjustments, 0),
            v_data.reportable_output_tax - v_data.eligible_input_tax - COALESCE(p_openingcredits, 0) + COALESCE(p_adjustments, 0),
            p_notes, p_createdby)
        RETURNING GenericTaxReturnId INTO v_id;
        RETURN v_id;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Mark a return as Filed (creates snapshot)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxreturn_file(
    p_farmid TEXT, p_id INT, p_filingreference VARCHAR, p_filedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_return RECORD; v_data RECORD; v_snapshot JSONB;
BEGIN
    SELECT * INTO v_return FROM GenericTaxReturns WHERE GenericTaxReturnId = p_id AND lower(FarmId) = lower(p_farmid);
    IF v_return IS NULL THEN RAISE EXCEPTION 'Tax return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.FilingStatus = 'Filed' THEN RAISE EXCEPTION 'Tax return is already filed.' USING ERRCODE = 'P0001'; END IF;

    -- Compute fresh figures
    SELECT * INTO v_data FROM fngeneric_taxreturndata(p_farmid, v_return.PeriodStart, v_return.PeriodEnd, v_return.TaxRegistrationId);

    -- Build snapshot
    v_snapshot := jsonb_build_object(
        'periodStart', v_return.PeriodStart,
        'periodEnd', v_return.PeriodEnd,
        'reportableOutputTax', v_data.reportable_output_tax,
        'eligibleInputTax', v_data.eligible_input_tax,
        'recoverableTax', v_data.recoverable_tax,
        'nonRecoverableTax', v_data.nonrecoverable_tax,
        'netLiability', v_data.net_liability,
        'openingCredits', v_return.OpeningCredits,
        'adjustments', v_return.Adjustments,
        'netDeclaredAmount', v_data.reportable_output_tax - v_data.eligible_input_tax - v_return.OpeningCredits + v_return.Adjustments,
        'taxableSalesCount', v_data.taxable_sales_count,
        'taxablePurchasesCount', v_data.taxable_purchases_count,
        'totalTaxableSales', v_data.total_taxable_sales,
        'totalTaxablePurchases', v_data.total_taxable_purchases,
        'filedAt', NOW(),
        'filedBy', p_filedby,
        'filingReference', p_filingreference
    );

    -- Save snapshot
    INSERT INTO GenericTaxReturnSnapshots (GenericTaxReturnId, FarmId, SnapshotData, SnapshotBy)
    VALUES (p_id, p_farmid, v_snapshot, p_filedby);

    -- Update return
    UPDATE GenericTaxReturns SET
        FilingStatus = 'Filed', FilingReference = p_filingreference,
        FiledDate = CURRENT_DATE, FiledBy = p_filedby,
        ReportableOutputTax = v_data.reportable_output_tax,
        EligibleInputTax = v_data.eligible_input_tax,
        NetDeclaredAmount = v_data.reportable_output_tax - v_data.eligible_input_tax - OpeningCredits + Adjustments,
        UpdatedAt = NOW()
    WHERE GenericTaxReturnId = p_id AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Update filing status
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxreturn_updatestatus(
    p_farmid TEXT, p_id INT, p_filingstatus VARCHAR, p_by TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE GenericTaxReturns SET FilingStatus = p_filingstatus, UpdatedAt = NOW()
    WHERE GenericTaxReturnId = p_id AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Get return data for preview/export
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxreturn_getdata(p_farmid TEXT, p_id INT)
RETURNS TABLE(
    return_id INT, period_start DATE, period_end DATE,
    authority_name VARCHAR, registration_number VARCHAR, tax_type VARCHAR,
    reportable_output_tax DECIMAL, eligible_input_tax DECIMAL,
    opening_credits DECIMAL, adjustments DECIMAL, net_declared DECIMAL,
    filing_status VARCHAR, filing_reference VARCHAR, filed_date DATE,
    payment_status VARCHAR, total_paid DECIMAL,
    taxable_sales_count BIGINT, taxable_purchases_count BIGINT,
    total_taxable_sales DECIMAL, total_taxable_purchases DECIMAL,
    recoverable_tax DECIMAL, nonrecoverable_tax DECIMAL,
    snapshot_data JSONB
) LANGUAGE sql STABLE AS $$
    SELECT r.GenericTaxReturnId, r.PeriodStart, r.PeriodEnd,
           a.AuthorityName, reg.RegistrationNumber, r.TaxType,
           r.ReportableOutputTax, r.EligibleInputTax,
           r.OpeningCredits, r.Adjustments, r.NetDeclaredAmount,
           r.FilingStatus, r.FilingReference, r.FiledDate,
           r.PaymentStatus, r.TotalPaid,
           d.taxable_sales_count, d.taxable_purchases_count,
           d.total_taxable_sales, d.total_taxable_purchases,
           d.recoverable_tax, d.nonrecoverable_tax,
           snap.SnapshotData
    FROM GenericTaxReturns r
    LEFT JOIN GenericTaxAuthorities a ON a.GenericTaxAuthorityId = r.TaxAuthorityId
    LEFT JOIN GenericTaxRegistrations reg ON reg.GenericTaxRegistrationId = r.TaxRegistrationId
    LEFT JOIN LATERAL fngeneric_taxreturndata(p_farmid, r.PeriodStart, r.PeriodEnd, r.TaxRegistrationId) d ON TRUE
    LEFT JOIN LATERAL (SELECT s.SnapshotData FROM GenericTaxReturnSnapshots s WHERE s.GenericTaxReturnId = r.GenericTaxReturnId ORDER BY s.SnapshotDate DESC LIMIT 1) snap ON TRUE
    WHERE r.GenericTaxReturnId = p_id AND lower(r.FarmId) = lower(p_farmid);
$$;
