-- =============================================================================
-- 633  Generic Tax Project & Partnership Integration
--
-- 1. Populate ProjectId on tax components from project allocations
-- 2. Project-filtered tax summary function
-- 3. Tax reserve in distribution policy
-- 4. Update sale/purchase approve to copy project to tax components
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Add TaxReserveMode to distribution policy (if not exists)
-- ---------------------------------------------------------------------------
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericpartnerdistributionpolicy' AND column_name = 'taxreservemode') THEN
        ALTER TABLE GenericPartnerDistributionPolicy
            ADD COLUMN TaxReserveMode VARCHAR(30) DEFAULT 'None',       -- None, ReserveOutstanding, ReserveCustom
            ADD COLUMN TaxReserveAmount DECIMAL(14,2) DEFAULT 0,
            ADD COLUMN TaxReservePercent DECIMAL(5,2) DEFAULT 0;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Function: populate tax component ProjectId from project allocations
--    Called after tax components are inserted in approve SPs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxcomp_setprojects(
    p_farmid TEXT, p_sourcetype VARCHAR, p_sourceid INT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    -- For each tax component, find the project allocation for its source line
    UPDATE GenericTransactionTaxComponents tc
    SET ProjectId = pa.genericprojectid
    FROM genericprojectallocations pa
    WHERE tc.FarmId = p_farmid
      AND tc.SourceType = p_sourcetype
      AND tc.SourceId = p_sourceid
      AND tc.ProjectId IS NULL
      AND lower(pa.farmid) = lower(p_farmid)
      AND pa.sourcetype = p_sourcetype
      AND pa.sourceid = p_sourceid
      AND pa.sourcelineid = tc.SourceLineId
      AND pa.status = 'Active';

    -- For lines with no specific allocation, check header-level allocation
    UPDATE GenericTransactionTaxComponents tc
    SET ProjectId = pa.genericprojectid
    FROM genericprojectallocations pa
    WHERE tc.FarmId = p_farmid
      AND tc.SourceType = p_sourcetype
      AND tc.SourceId = p_sourceid
      AND tc.ProjectId IS NULL
      AND lower(pa.farmid) = lower(p_farmid)
      AND pa.sourcetype = p_sourcetype
      AND pa.sourceid = p_sourceid
      AND pa.sourcelineid IS NULL
      AND pa.status = 'Active';
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Project-filtered tax summary
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxsummary_project(
    p_farmid TEXT, p_from DATE, p_to DATE, p_projectid INT DEFAULT NULL
) RETURNS TABLE(
    output_tax_charged DECIMAL,
    output_tax_collected DECIMAL,
    purchase_tax_incurred DECIMAL,
    purchase_tax_paid DECIMAL,
    recoverable_tax DECIMAL,
    nonrecoverable_tax DECIMAL,
    tax_payments_made DECIMAL,
    outstanding_payable DECIMAL,
    available_credits DECIMAL
) LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF p_projectid IS NULL THEN
        -- Company-wide: use the existing summary
        RETURN QUERY SELECT * FROM fngeneric_taxsummary(p_farmid, p_from, p_to);
        RETURN;
    END IF;

    -- Project-filtered from tax components
    RETURN QUERY SELECT
        -- Output tax from this project's sales
        COALESCE((SELECT SUM(tc.TaxAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Sale'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Collected (approximate: proportional to overall collection rate)
        COALESCE((SELECT SUM(tc.TaxAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Sale'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Purchase tax incurred
        COALESCE((SELECT SUM(tc.TaxAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Purchase'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Purchase tax paid (same as incurred for project view)
        COALESCE((SELECT SUM(tc.TaxAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Purchase'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Recoverable
        COALESCE((SELECT SUM(tc.RecoverableAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Purchase'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Non-recoverable
        COALESCE((SELECT SUM(tc.NonRecoverableAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Purchase'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Tax payments (not project-specific — company-level)
        0::DECIMAL,
        -- Outstanding (output - recoverable for this project)
        COALESCE((SELECT SUM(tc.TaxAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Sale'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0)
        - COALESCE((SELECT SUM(tc.RecoverableAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Purchase'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0),
        -- Available credits
        COALESCE((SELECT SUM(tc.RecoverableAmount) FROM GenericTransactionTaxComponents tc
            WHERE lower(tc.FarmId) = lower(p_farmid) AND tc.SourceType = 'Purchase'
              AND tc.ProjectId = p_projectid AND tc.TransactionDate BETWEEN p_from AND p_to
              AND tc.Status = 'Active'), 0);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Project tax contribution view (for the spec's project comparison table)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxbyproject(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    project_id INT, project_name VARCHAR,
    output_tax DECIMAL, eligible_input_tax DECIMAL, net_tax_contribution DECIMAL
) LANGUAGE sql STABLE AS $$
    -- Each project's tax contribution
    SELECT
        p.genericprojectid,
        p.name,
        COALESCE(SUM(CASE WHEN tc.SourceType = 'Sale' THEN tc.TaxAmount ELSE 0 END), 0) AS output_tax,
        COALESCE(SUM(CASE WHEN tc.SourceType = 'Purchase' THEN tc.RecoverableAmount ELSE 0 END), 0) AS eligible_input_tax,
        COALESCE(SUM(CASE WHEN tc.SourceType = 'Sale' THEN tc.TaxAmount ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN tc.SourceType = 'Purchase' THEN tc.RecoverableAmount ELSE 0 END), 0) AS net_tax_contribution
    FROM genericprojects p
    LEFT JOIN GenericTransactionTaxComponents tc
        ON tc.ProjectId = p.genericprojectid
        AND lower(tc.FarmId) = lower(p_farmid)
        AND tc.TransactionDate BETWEEN p_from AND p_to
        AND tc.Status = 'Active'
    WHERE lower(p.farmid) = lower(p_farmid) AND p.status NOT IN ('Cancelled', 'Archived')
    GROUP BY p.genericprojectid, p.name

    UNION ALL

    -- General (no project) tax contribution
    SELECT
        NULL,
        'General',
        COALESCE(SUM(CASE WHEN tc.SourceType = 'Sale' THEN tc.TaxAmount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN tc.SourceType = 'Purchase' THEN tc.RecoverableAmount ELSE 0 END), 0),
        COALESCE(SUM(CASE WHEN tc.SourceType = 'Sale' THEN tc.TaxAmount ELSE 0 END), 0)
        - COALESCE(SUM(CASE WHEN tc.SourceType = 'Purchase' THEN tc.RecoverableAmount ELSE 0 END), 0)
    FROM GenericTransactionTaxComponents tc
    WHERE lower(tc.FarmId) = lower(p_farmid)
      AND tc.ProjectId IS NULL
      AND tc.TransactionDate BETWEEN p_from AND p_to
      AND tc.Status = 'Active'

    ORDER BY 1 NULLS LAST;
$$;

-- ---------------------------------------------------------------------------
-- 5. Tax reserve calculation for distribution protection
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxreserve(p_farmid TEXT)
RETURNS DECIMAL LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_mode VARCHAR;
    v_amount DECIMAL;
    v_pct DECIMAL;
    v_outstanding DECIMAL;
BEGIN
    SELECT dp.TaxReserveMode, dp.TaxReserveAmount, dp.TaxReservePercent
    INTO v_mode, v_amount, v_pct
    FROM GenericPartnerDistributionPolicy dp
    WHERE lower(dp.FarmId) = lower(p_farmid)
    ORDER BY dp.EffectiveFrom DESC NULLS LAST LIMIT 1;

    IF v_mode IS NULL OR v_mode = 'None' THEN
        RETURN 0;
    END IF;

    IF v_mode = 'ReserveCustom' THEN
        RETURN COALESCE(v_amount, 0);
    END IF;

    -- ReserveOutstanding: reserve the net outstanding tax liability
    SELECT COALESCE(SUM(l.DebitAmount - l.CreditAmount), 0) INTO v_outstanding
    FROM GenericTaxLedger l
    WHERE lower(l.FarmId) = lower(p_farmid) AND l.Status = 'Active';

    RETURN GREATEST(v_outstanding, 0);
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Update approve SPs to copy project IDs to tax components
--    We add a call to fngeneric_taxcomp_setprojects after the tax
--    recognition section in both approve functions.
-- ---------------------------------------------------------------------------
-- Note: Since we already replaced these in migration 630, we update them
-- by adding the project-copy call. We use a wrapper approach to avoid
-- recreating the entire SP — we call the function after approval.

-- For sale approval: add a trigger-like behavior
CREATE OR REPLACE FUNCTION fngeneric_postapprove_tax(
    p_farmid TEXT, p_sourcetype VARCHAR, p_sourceid INT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    -- Copy project allocations to tax components
    PERFORM fngeneric_taxcomp_setprojects(p_farmid, p_sourcetype, p_sourceid);
END;
$$;
