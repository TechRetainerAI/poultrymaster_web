-- =============================================================================
-- 634  Generic Tax Historical Reconciliation
--
-- Tables:
--   GenericTaxOpeningBalances     – opening tax liabilities/credits at cutover
--
-- Functions:
--   spgenerictaxopeningbalance_*  – CRUD for opening balances
--   fngeneric_historicaltaxscan   – scan existing transactions for unclassified tax
--   spgenerictax_linkpayment      – link existing expense/payment to tax liability
--   spgenerictax_classifyhistorical – classify historical purchase tax recoverability
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericTaxOpeningBalances
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxOpeningBalances (
    GenericTaxOpeningBalanceId SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    BalanceType             VARCHAR(30) NOT NULL,  -- Liability, Credit
    TaxAuthorityId          INT,
    TaxRegistrationId       INT,
    Amount                  DECIMAL(14,2) NOT NULL,
    EffectiveDate           DATE NOT NULL,
    Description             VARCHAR(500),
    SupportingDocument      VARCHAR(500),
    ReconciliationNotes     VARCHAR(1000),
    Status                  VARCHAR(20) DEFAULT 'Active',  -- Active, Superseded
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_generictaxopeningbalances_farm ON GenericTaxOpeningBalances(FarmId);

-- ---------------------------------------------------------------------------
-- 2. Opening Balance CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxopeningbalance_getall(p_farmid TEXT)
RETURNS TABLE(
    id INT, farmid TEXT, balance_type VARCHAR, amount DECIMAL,
    effective_date DATE, description VARCHAR, supporting_document VARCHAR,
    reconciliation_notes VARCHAR, status VARCHAR,
    authority_name VARCHAR, registration_number VARCHAR,
    created_by TEXT, created_at TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT ob.GenericTaxOpeningBalanceId, ob.FarmId, ob.BalanceType, ob.Amount,
           ob.EffectiveDate, ob.Description, ob.SupportingDocument,
           ob.ReconciliationNotes, ob.Status,
           a.AuthorityName, r.RegistrationNumber,
           ob.CreatedBy, ob.CreatedAt
    FROM GenericTaxOpeningBalances ob
    LEFT JOIN GenericTaxAuthorities a ON a.GenericTaxAuthorityId = ob.TaxAuthorityId
    LEFT JOIN GenericTaxRegistrations r ON r.GenericTaxRegistrationId = ob.TaxRegistrationId
    WHERE lower(ob.FarmId) = lower(p_farmid) AND ob.Status = 'Active'
    ORDER BY ob.EffectiveDate DESC;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxopeningbalance_upsert(
    p_farmid TEXT, p_id INT, p_balancetype VARCHAR, p_amount DECIMAL,
    p_effectivedate DATE, p_description VARCHAR, p_supportingdocument VARCHAR,
    p_reconciliationnotes VARCHAR, p_taxauthorityid INT, p_taxregistrationid INT,
    p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericTaxOpeningBalances SET
            BalanceType = p_balancetype, Amount = p_amount,
            EffectiveDate = p_effectivedate, Description = p_description,
            SupportingDocument = p_supportingdocument,
            ReconciliationNotes = p_reconciliationnotes,
            TaxAuthorityId = p_taxauthorityid, TaxRegistrationId = p_taxregistrationid,
            UpdatedAt = NOW()
        WHERE GenericTaxOpeningBalanceId = p_id AND lower(FarmId) = lower(p_farmid);
        v_id := p_id;
    ELSE
        INSERT INTO GenericTaxOpeningBalances (FarmId, BalanceType, Amount, EffectiveDate,
            Description, SupportingDocument, ReconciliationNotes,
            TaxAuthorityId, TaxRegistrationId, CreatedBy)
        VALUES (p_farmid, p_balancetype, p_amount, p_effectivedate,
            p_description, p_supportingdocument, p_reconciliationnotes,
            p_taxauthorityid, p_taxregistrationid, p_createdby)
        RETURNING GenericTaxOpeningBalanceId INTO v_id;
    END IF;

    -- Post opening balance to tax ledger
    DELETE FROM GenericTaxLedger WHERE FarmId = p_farmid AND SourceType = 'OpeningBalance' AND SourceId = v_id;
    INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
        TaxAuthorityId, TaxRegistrationId,
        DebitAmount, CreditAmount, Description, CreatedBy)
    VALUES (p_farmid, p_effectivedate,
        CASE WHEN p_balancetype = 'Liability' THEN 'OpeningLiability' ELSE 'OpeningCredit' END,
        'OpeningBalance', v_id, p_taxauthorityid, p_taxregistrationid,
        CASE WHEN p_balancetype = 'Liability' THEN p_amount ELSE 0 END,
        CASE WHEN p_balancetype = 'Credit' THEN p_amount ELSE 0 END,
        COALESCE(p_description, 'Opening tax ' || lower(p_balancetype)),
        p_createdby);

    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Scan historical transactions for unclassified tax
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_historicaltaxscan(p_farmid TEXT)
RETURNS TABLE(
    source_type VARCHAR, source_id INT, transaction_date DATE,
    reference VARCHAR, tax_amount DECIMAL, classification VARCHAR,
    has_line_tax BOOLEAN, description VARCHAR
) LANGUAGE sql STABLE AS $$
    -- Sales with header tax but no line-level tax
    SELECT 'Sale'::VARCHAR, s.genericsaleid, s.saledate::date,
           s.receiptnumber, s.taxamount,
           'HeaderOnly'::VARCHAR,
           EXISTS(SELECT 1 FROM genericsaleitems i WHERE i.genericsaleid = s.genericsaleid AND COALESCE(i.taxamount, 0) > 0),
           'Sale ' || COALESCE(s.receiptnumber, s.genericsaleid::text)
    FROM genericsales s
    WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved'
      AND COALESCE(s.taxamount, 0) > 0
      AND NOT EXISTS(SELECT 1 FROM GenericTransactionTaxComponents tc WHERE tc.SourceType = 'Sale' AND tc.SourceId = s.genericsaleid AND lower(tc.FarmId) = lower(p_farmid))

    UNION ALL

    -- Purchases with header tax but no line-level tax
    SELECT 'Purchase'::VARCHAR, p.genericpurchaseid, p.purchasedate::date,
           p.invoicenumber, p.taxamount,
           'RequiresReview'::VARCHAR,
           EXISTS(SELECT 1 FROM genericpurchaseitems i WHERE i.genericpurchaseid = p.genericpurchaseid AND COALESCE(i.taxamount, 0) > 0),
           'Purchase ' || COALESCE(p.invoicenumber, p.genericpurchaseid::text)
    FROM genericpurchases p
    WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved'
      AND COALESCE(p.taxamount, 0) > 0
      AND NOT EXISTS(SELECT 1 FROM GenericTransactionTaxComponents tc WHERE tc.SourceType = 'Purchase' AND tc.SourceId = p.genericpurchaseid AND lower(tc.FarmId) = lower(p_farmid))

    ORDER BY 3 DESC;
$$;

-- ---------------------------------------------------------------------------
-- 4. Classify historical purchase tax (set recoverability)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_classifyhistorical(
    p_farmid TEXT, p_sourcetype VARCHAR, p_sourceid INT,
    p_recoverability VARCHAR, p_recoverypercent DECIMAL,
    p_classifiedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_taxamount DECIMAL;
    v_recoverable DECIMAL;
    v_nonrecoverable DECIMAL;
    v_date DATE;
BEGIN
    IF p_sourcetype = 'Sale' THEN
        SELECT s.taxamount, s.saledate::date INTO v_taxamount, v_date
        FROM genericsales s WHERE s.genericsaleid = p_sourceid AND lower(s.farmid) = lower(p_farmid);

        -- Create tax component for the full sale tax
        INSERT INTO GenericTransactionTaxComponents (FarmId, SourceType, SourceId, ComponentName,
            TaxRate, TaxableAmount, TaxAmount, Recoverability, RecoveryPercent,
            RecoverableAmount, NonRecoverableAmount, TransactionDate, Status, OverrideType, OverrideBy)
        VALUES (p_farmid, 'Sale', p_sourceid, 'Historical',
            0, 0, v_taxamount, 'NotApplicable', 0, 0, 0,
            v_date, 'Active', 'HistoricalClassification', p_classifiedby);

        -- Post to tax ledger as output tax
        INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
            DebitAmount, CreditAmount, Description, CreatedBy)
        VALUES (p_farmid, v_date, 'OutputTax', 'Sale', p_sourceid,
            v_taxamount, 0,
            'Historical output tax classification — Sale #' || p_sourceid, p_classifiedby);

    ELSIF p_sourcetype = 'Purchase' THEN
        SELECT p.taxamount, p.purchasedate::date INTO v_taxamount, v_date
        FROM genericpurchases p WHERE p.genericpurchaseid = p_sourceid AND lower(p.farmid) = lower(p_farmid);

        v_recoverable := ROUND(v_taxamount * COALESCE(p_recoverypercent, 0) / 100, 2);
        v_nonrecoverable := v_taxamount - v_recoverable;

        -- Create tax component
        INSERT INTO GenericTransactionTaxComponents (FarmId, SourceType, SourceId, ComponentName,
            TaxRate, TaxableAmount, TaxAmount, Recoverability, RecoveryPercent,
            RecoverableAmount, NonRecoverableAmount, TransactionDate, Status, OverrideType, OverrideBy)
        VALUES (p_farmid, 'Purchase', p_sourceid, 'Historical',
            0, 0, v_taxamount, p_recoverability, COALESCE(p_recoverypercent, 0),
            v_recoverable, v_nonrecoverable,
            v_date, 'Active', 'HistoricalClassification', p_classifiedby);

        -- Post to tax ledger
        IF v_recoverable > 0 THEN
            INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
                DebitAmount, CreditAmount, Description, CreatedBy)
            VALUES (p_farmid, v_date, 'RecoverableTax', 'Purchase', p_sourceid,
                0, v_recoverable,
                'Historical recoverable tax — Purchase #' || p_sourceid, p_classifiedby);
        END IF;
        IF v_nonrecoverable > 0 THEN
            INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
                DebitAmount, CreditAmount, Description, CreatedBy)
            VALUES (p_farmid, v_date, 'NonRecoverableTax', 'Purchase', p_sourceid,
                0, 0,
                'Historical non-recoverable tax in cost — Purchase #' || p_sourceid, p_classifiedby);
        END IF;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Link existing payment to tax liability
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_linkpayment(
    p_farmid TEXT, p_expenseid INT, p_linkedby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_expense RECORD;
    v_paymentid INT;
BEGIN
    SELECT e.genericexpenseid, e.expensedate, e.amount, e.description,
           e.genericcashaccountid, e.paymentmethod
    INTO v_expense
    FROM genericexpenses e
    WHERE e.genericexpenseid = p_expenseid AND lower(e.farmid) = lower(p_farmid)
      AND e.status = 'Approved';

    IF v_expense IS NULL THEN
        RAISE EXCEPTION 'Expense not found or not approved.' USING ERRCODE = 'P0001';
    END IF;

    -- Create a tax payment record linked to this expense (no new cash movement)
    INSERT INTO GenericTaxPayments (FarmId, PaymentType, PaymentAmount, PaymentDate,
        PaymentMethod, GenericCashAccountId, Notes, CreatedBy)
    VALUES (p_farmid, 'Payment', v_expense.amount, v_expense.expensedate::date,
        v_expense.paymentmethod, v_expense.genericcashaccountid,
        'Linked from existing expense #' || p_expenseid || ': ' || COALESCE(v_expense.description, ''),
        p_linkedby)
    RETURNING GenericTaxPaymentId INTO v_paymentid;

    -- Post to tax ledger (no cash — it was already recorded)
    INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
        DebitAmount, CreditAmount, Description, CreatedBy)
    VALUES (p_farmid, v_expense.expensedate::date, 'TaxPayment', 'LinkedExpense', v_paymentid,
        0, v_expense.amount,
        'Historical tax payment linked from expense #' || p_expenseid, p_linkedby);

    RETURN v_paymentid;
END;
$$;
