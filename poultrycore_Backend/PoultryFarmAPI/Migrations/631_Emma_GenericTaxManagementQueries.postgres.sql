-- =============================================================================
-- 631  Generic Tax Management Queries & Tax Payment Workflow
--
-- Functions:
--   fngeneric_salestaxregister   – Sales Taxes tab
--   fngeneric_purchasetaxregister – Purchase & Expense Taxes tab
--   fngeneric_taxliabilities     – Tax Liabilities tab
--   fngeneric_taxcredits         – Tax Credits & Refunds tab
--   fngeneric_taxpayments        – Tax Payments tab
--   fngeneric_taxhistory         – History tab
--   spgenerictaxpayment_record   – Record Tax Payment workflow
--   spgenerictaxrefund_record    – Record Tax Refund workflow
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericTaxPayments table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxPayments (
    GenericTaxPaymentId     SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    PaymentType             VARCHAR(20) NOT NULL DEFAULT 'Payment', -- Payment, Refund
    TaxAuthorityId          INT,
    TaxRegistrationId       INT,
    ReportingPeriodStart    DATE,
    ReportingPeriodEnd      DATE,
    PaymentAmount           DECIMAL(14,2) NOT NULL,
    PaymentDate             DATE NOT NULL,
    PaymentMethod           VARCHAR(40),
    GenericCashAccountId    INT,
    GovernmentReference     VARCHAR(200),
    GovernmentReceipt       VARCHAR(500),
    Notes                   VARCHAR(1000),
    Status                  VARCHAR(20) DEFAULT 'Approved',  -- Approved, Reversed
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ReversedBy              TEXT,
    ReversedAt              TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_generictaxpayments_farm ON GenericTaxPayments(FarmId, PaymentDate);

-- ---------------------------------------------------------------------------
-- 2. Sales Tax Register
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_salestaxregister(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    sale_id INT, sale_date DATE, receipt_number VARCHAR,
    customer_name VARCHAR, product_or_service VARCHAR,
    item_type VARCHAR, tax_rate DECIMAL, taxable_amount DECIMAL,
    tax_amount DECIMAL, tax_inclusive BOOLEAN,
    total_amount DECIMAL, payment_status VARCHAR, status VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT s.genericsaleid, s.saledate::date, s.receiptnumber,
           COALESCE(c.customername, 'Walk-in'),
           COALESCE(i.description, ''),
           i.itemtype,
           COALESCE(i.taxrate, 0),
           i.linetotal,
           COALESCE(i.taxamount, 0),
           COALESCE(i.taxinclusive, FALSE),
           i.linetotal + COALESCE(i.taxamount, 0),
           s.paymentstatus, s.status
    FROM genericsales s
    JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
    LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
    WHERE lower(s.farmid) = lower(p_farmid)
      AND s.status = 'Approved'
      AND COALESCE(i.taxamount, 0) > 0
      AND s.saledate::date BETWEEN p_from AND p_to
    ORDER BY s.saledate DESC, s.genericsaleid DESC, i.genericsaleitemid;
$$;

-- ---------------------------------------------------------------------------
-- 3. Purchase & Expense Tax Register
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_purchasetaxregister(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    source_type VARCHAR, source_id INT, transaction_date DATE,
    reference VARCHAR, supplier_name VARCHAR,
    product_or_expense VARCHAR,
    tax_rate DECIMAL, tax_amount DECIMAL,
    recoverable_amount DECIMAL, nonrecoverable_amount DECIMAL,
    recoverability VARCHAR, status VARCHAR
) LANGUAGE sql STABLE AS $$
    -- Purchase items with tax
    SELECT 'Purchase'::VARCHAR, p.genericpurchaseid, p.purchasedate::date,
           p.invoicenumber,
           COALESCE(sp.suppliername, ''),
           COALESCE(i.description, ''),
           COALESCE(i.taxrate, 0),
           COALESCE(i.taxamount, 0),
           COALESCE(i.recoverableamount, 0),
           COALESCE(i.nonrecoverableamount, 0),
           COALESCE(i.recoverability, 'FullyRecoverable'),
           p.status
    FROM genericpurchases p
    JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
    LEFT JOIN genericsuppliers sp ON sp.genericsupplierid = p.genericsupplierid
    WHERE lower(p.farmid) = lower(p_farmid)
      AND p.status = 'Approved'
      AND COALESCE(i.taxamount, 0) > 0
      AND p.purchasedate::date BETWEEN p_from AND p_to

    UNION ALL

    -- Direct expenses with tax
    SELECT 'Expense'::VARCHAR, e.genericexpenseid, e.expensedate::date,
           NULL,
           COALESCE(sp.suppliername, ''),
           COALESCE(e.description, ''),
           COALESCE(e.taxrate, 0),
           COALESCE(e.taxamount, 0),
           COALESCE(e.recoverableamount, 0),
           COALESCE(e.nonrecoverableamount, 0),
           COALESCE(e.recoverability, 'NonRecoverable'),
           e.status
    FROM genericexpenses e
    LEFT JOIN genericsuppliers sp ON sp.genericsupplierid = e.genericsupplierid
    WHERE lower(e.farmid) = lower(p_farmid)
      AND e.status = 'Approved'
      AND COALESCE(e.taxamount, 0) > 0
      AND e.sourcetype IS NULL  -- direct expenses only, not auto-created from purchases
      AND e.expensedate::date BETWEEN p_from AND p_to

    ORDER BY 3 DESC, 2 DESC;
$$;

-- ---------------------------------------------------------------------------
-- 4. Tax Liabilities (from tax ledger)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxliabilities(p_farmid TEXT)
RETURNS TABLE(
    entry_type VARCHAR, total_debit DECIMAL, total_credit DECIMAL,
    net_amount DECIMAL, record_count BIGINT
) LANGUAGE sql STABLE AS $$
    SELECT l.entrytype,
           SUM(l.debitamount),
           SUM(l.creditamount),
           SUM(l.debitamount) - SUM(l.creditamount),
           COUNT(*)
    FROM GenericTaxLedger l
    WHERE lower(l.farmid) = lower(p_farmid) AND l.status = 'Active'
    GROUP BY l.entrytype
    ORDER BY l.entrytype;
$$;

-- ---------------------------------------------------------------------------
-- 5. Tax Payments list
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxpayments(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    payment_id INT, payment_type VARCHAR, payment_date DATE,
    payment_amount DECIMAL, payment_method VARCHAR,
    authority_name VARCHAR, registration_number VARCHAR,
    government_reference VARCHAR, notes VARCHAR,
    status VARCHAR, created_by TEXT, created_at TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT tp.generictaxpaymentid, tp.paymenttype, tp.paymentdate,
           tp.paymentamount, tp.paymentmethod,
           a.authorityname, r.registrationnumber,
           tp.governmentreference, tp.notes,
           tp.status, tp.createdby, tp.createdat
    FROM GenericTaxPayments tp
    LEFT JOIN GenericTaxAuthorities a ON a.generictaxauthorityid = tp.taxauthorityid
    LEFT JOIN GenericTaxRegistrations r ON r.generictaxregistrationid = tp.taxregistrationid
    WHERE lower(tp.farmid) = lower(p_farmid)
      AND tp.paymentdate BETWEEN p_from AND p_to
    ORDER BY tp.paymentdate DESC, tp.generictaxpaymentid DESC;
$$;

-- ---------------------------------------------------------------------------
-- 6. Tax History (audit trail from tax ledger)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_taxhistory(p_farmid TEXT, p_from DATE, p_to DATE, p_limit INT DEFAULT 100)
RETURNS TABLE(
    ledger_id BIGINT, transaction_date DATE, entry_type VARCHAR,
    source_type VARCHAR, source_id INT,
    debit_amount DECIMAL, credit_amount DECIMAL,
    description VARCHAR, created_by TEXT, created_at TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT l.generictaxledgerid, l.transactiondate, l.entrytype,
           l.sourcetype, l.sourceid,
           l.debitamount, l.creditamount,
           l.description, l.createdby, l.createdat
    FROM GenericTaxLedger l
    WHERE lower(l.farmid) = lower(p_farmid)
      AND l.transactiondate BETWEEN p_from AND p_to
    ORDER BY l.createdat DESC, l.generictaxledgerid DESC
    LIMIT p_limit;
$$;

-- ---------------------------------------------------------------------------
-- 7. Record Tax Payment
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxpayment_record(
    p_farmid TEXT, p_paymenttype VARCHAR, p_taxauthorityid INT, p_taxregistrationid INT,
    p_periodstart DATE, p_periodend DATE, p_paymentamount DECIMAL,
    p_paymentdate DATE, p_paymentmethod VARCHAR, p_genericcashaccountid INT,
    p_governmentreference VARCHAR, p_notes VARCHAR, p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_paymentid INT;
    v_cashbalance NUMERIC;
    v_newbalance NUMERIC;
    v_allowneg BOOLEAN;
    v_sign INT;
BEGIN
    v_sign := CASE WHEN p_paymenttype = 'Refund' THEN 1 ELSE -1 END;

    -- Cash account check
    IF p_genericcashaccountid IS NOT NULL AND p_paymentamount > 0 THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_allowneg, v_cashbalance
        FROM genericcashaccounts ca WHERE ca.genericcashaccountid = p_genericcashaccountid AND ca.farmid = p_farmid;
        IF v_cashbalance IS NULL THEN RAISE EXCEPTION 'Cash account not found.' USING ERRCODE = 'P0001'; END IF;

        v_newbalance := v_cashbalance + (v_sign * p_paymentamount);
        IF v_newbalance < 0 AND NOT COALESCE(v_allowneg, FALSE) THEN
            RAISE EXCEPTION 'Insufficient cash balance.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- Insert payment record
    INSERT INTO GenericTaxPayments (FarmId, PaymentType, TaxAuthorityId, TaxRegistrationId,
        ReportingPeriodStart, ReportingPeriodEnd, PaymentAmount, PaymentDate,
        PaymentMethod, GenericCashAccountId, GovernmentReference, Notes, CreatedBy)
    VALUES (p_farmid, p_paymenttype, p_taxauthorityid, p_taxregistrationid,
        p_periodstart, p_periodend, p_paymentamount, p_paymentdate,
        p_paymentmethod, p_genericcashaccountid, p_governmentreference, p_notes, p_createdby)
    RETURNING GenericTaxPaymentId INTO v_paymentid;

    -- Cash transaction
    IF p_genericcashaccountid IS NOT NULL AND p_paymentamount > 0 THEN
        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype,
            sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, p_genericcashaccountid, p_paymentdate,
            CASE WHEN p_paymenttype = 'Refund' THEN 'CashIn' ELSE 'CashOut' END,
            'TaxPayment', v_paymentid,
            v_sign * p_paymentamount, v_newbalance,
            CASE WHEN p_paymenttype = 'Refund' THEN 'Tax refund received' ELSE 'Tax payment to government' END
                || COALESCE(' — ' || p_governmentreference, ''),
            p_createdby, p_createdby, (now() AT TIME ZONE 'utc'));
        UPDATE genericcashaccounts SET currentbalance = v_newbalance, updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericcashaccountid = p_genericcashaccountid AND farmid = p_farmid;
    END IF;

    -- Tax ledger entry
    INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
        TaxAuthorityId, TaxRegistrationId, DebitAmount, CreditAmount, Description, CreatedBy)
    VALUES (p_farmid, p_paymentdate,
        CASE WHEN p_paymenttype = 'Refund' THEN 'TaxRefund' ELSE 'TaxPayment' END,
        'TaxPayment', v_paymentid, p_taxauthorityid, p_taxregistrationid,
        CASE WHEN p_paymenttype = 'Refund' THEN 0 ELSE 0 END,
        CASE WHEN p_paymenttype = 'Refund' THEN 0 ELSE p_paymentamount END,
        CASE WHEN p_paymenttype = 'Refund' THEN 'Tax refund received' ELSE 'Tax payment to government' END
            || COALESCE(' — ' || p_governmentreference, ''),
        p_createdby);

    RETURN v_paymentid;
END;
$$;
