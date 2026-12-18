-- =============================================================================
-- 692  Tax Payment Allocation & Credit Recovery Infrastructure
--
--      1. GenericTaxPaymentAllocations table — per-obligation tracking
--      2. Rewrite spgenerictax_pendingpayments — show remaining outstanding per row
--      3. New spgenerictaxpayment_record_allocated — record payment with allocations
--      4. Update fngeneric_taxcredits — include real utilization tracking
--      5. New spgenerictax_getobligationhistory — settlement history per obligation
--      6. New spgenerictax_getcredithistory — recovery history per credit
--      7. New spgenerictaxpayment_reverse — reverse a payment and restore allocations
--      8. New spgenerictax_getcreditsdetailed — detailed credits with recovery actions
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericTaxPaymentAllocations table
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'generictaxpaymentallocations') THEN
        CREATE TABLE GenericTaxPaymentAllocations (
            GenericTaxPaymentAllocationId BIGSERIAL PRIMARY KEY,
            FarmId TEXT NOT NULL,
            -- The payment this allocation belongs to
            GenericTaxPaymentId INT NOT NULL REFERENCES GenericTaxPayments(GenericTaxPaymentId),
            -- The obligation being settled
            ObligationLedgerId BIGINT NOT NULL,  -- references generictaxledger entry
            ObligationSourceType TEXT NOT NULL,   -- Sale, Purchase, OpeningBalance
            ObligationSourceId INT NOT NULL,
            -- Amount allocated from this payment to this obligation
            AllocatedAmount NUMERIC(14,2) NOT NULL CHECK(AllocatedAmount > 0),
            -- Credit amount applied (non-cash settlement) in this same transaction
            CreditApplied NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK(CreditApplied >= 0),
            -- Status
            Status TEXT NOT NULL DEFAULT 'Active',  -- Active | Reversed
            -- Reversal info
            ReversedBy TEXT,
            ReversedAt TIMESTAMPTZ,
            ReversalReason TEXT,
            -- Audit
            CreatedBy TEXT,
            CreatedAt TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX idx_taxpayalloc_farm ON GenericTaxPaymentAllocations(FarmId);
        CREATE INDEX idx_taxpayalloc_payment ON GenericTaxPaymentAllocations(GenericTaxPaymentId);
        CREATE INDEX idx_taxpayalloc_obligation ON GenericTaxPaymentAllocations(FarmId, ObligationLedgerId);
    END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Rewrite spgenerictax_pendingpayments — per-obligation remaining balance
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_pendingpayments(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    WITH
    -- All tax-generating entries: output tax from sales, opening liabilities
    obligations AS (
        SELECT l.generictaxledgerid,
               l.transactiondate,
               l.entrytype,
               l.sourcetype,
               l.sourceid,
               l.taxauthorityid,
               (SELECT a.authorityname FROM generictaxauthorities a
                WHERE a.generictaxauthorityid = l.taxauthorityid) AS authority_name,
               l.debitamount AS original_tax,
               l.description,
               CASE l.sourcetype
                   WHEN 'Sale' THEN 'Sale #' || l.sourceid
                   WHEN 'Purchase' THEN 'Purchase #' || l.sourceid
                   WHEN 'OpeningBalance' THEN 'Opening Balance'
                   ELSE COALESCE(l.sourcetype, '') || ' #' || COALESCE(l.sourceid::text, '')
               END AS reference,
               CASE
                   WHEN l.entrytype = 'OutputTax' THEN 'Output Tax'
                   WHEN l.entrytype = 'OpeningLiability' THEN 'Opening Liability'
                   ELSE l.entrytype
               END AS tax_type
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype IN ('OutputTax', 'OpeningLiability')
          AND l.debitamount > 0
    ),
    -- Per-obligation payment allocations
    alloc AS (
        SELECT a.obligationledgerid,
               SUM(CASE WHEN a.status = 'Active' THEN a.allocatedamount ELSE 0 END) AS cash_paid,
               SUM(CASE WHEN a.status = 'Active' THEN a.creditapplied ELSE 0 END) AS credit_applied
        FROM generictaxpaymentallocations a
        WHERE a.farmid = p_farmid
        GROUP BY a.obligationledgerid
    ),
    -- Per-obligation credit utilizations (non-payment credit applications)
    credit_util AS (
        SELECT u.targetledgerid AS obligationledgerid,
               SUM(CASE WHEN u.status IN ('Utilized', 'Proposed') THEN u.amountutilized ELSE 0 END) AS credit_utilized
        FROM generictaxcreditutilizations u
        WHERE u.farmid = p_farmid AND u.status != 'Reversed'
        GROUP BY u.targetledgerid
    ),
    -- Legacy unallocated payments (payments made before allocation system)
    legacy_payments AS (
        SELECT COALESCE(SUM(l.creditamount), 0) AS total_legacy
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype = 'TaxPayment'
          AND l.creditamount > 0
          -- Exclude payments that have allocations (new system)
          AND NOT EXISTS (
              SELECT 1 FROM generictaxpaymentallocations pa
              JOIN generictaxpayments tp ON tp.generictaxpaymentid = pa.generictaxpaymentid
              WHERE pa.farmid = p_farmid
                AND tp.generictaxpaymentid = l.sourceid
                AND l.sourcetype = 'TaxPayment'
          )
    ),
    -- Compute per-obligation balances
    obligation_balances AS (
        SELECT o.*,
               COALESCE(a.cash_paid, 0) AS cash_paid,
               COALESCE(a.credit_applied, 0) AS credit_applied_via_payment,
               COALESCE(cu.credit_utilized, 0) AS credit_utilized_standalone,
               o.original_tax
                   - COALESCE(a.cash_paid, 0)
                   - COALESCE(a.credit_applied, 0)
                   - COALESCE(cu.credit_utilized, 0) AS remaining_outstanding
        FROM obligations o
        LEFT JOIN alloc a ON a.obligationledgerid = o.generictaxledgerid
        LEFT JOIN credit_util cu ON cu.obligationledgerid = o.generictaxledgerid
    ),
    -- Total allocated payments
    total_allocated AS (
        SELECT COALESCE(SUM(cash_paid + credit_applied_via_payment + credit_utilized_standalone), 0) AS total_settled
        FROM obligation_balances
    ),
    -- Global credits (for summary)
    global_credits AS (
        SELECT COALESCE(SUM(GREATEST(l.debitamount, l.creditamount)), 0) AS total_credits
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype IN ('InputTaxCredit', 'OpeningCredit')
          AND GREATEST(l.debitamount, l.creditamount) > 0
    ),
    totals AS (
        SELECT COALESCE(SUM(original_tax), 0) AS total_obligations FROM obligations
    )
    SELECT jsonb_build_object(
        'items', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'ledgerId', ob.generictaxledgerid,
                'sourceType', ob.sourcetype,
                'sourceId', ob.sourceid,
                'transactionDate', ob.transactiondate,
                'reference', ob.reference,
                'taxType', ob.tax_type,
                'entryType', ob.entrytype,
                'authorityName', ob.authority_name,
                'taxAuthorityId', ob.taxauthorityid,
                'originalTax', ob.original_tax,
                'cashPaid', ob.cash_paid,
                'creditApplied', ob.credit_applied_via_payment + ob.credit_utilized_standalone,
                'remainingOutstanding', GREATEST(ob.remaining_outstanding, 0),
                'settlementStatus', CASE
                    WHEN ob.remaining_outstanding <= 0.005 THEN 'Fully Paid'
                    WHEN (ob.cash_paid + ob.credit_applied_via_payment + ob.credit_utilized_standalone) > 0 THEN 'Partially Paid'
                    ELSE 'Unpaid'
                END,
                'description', ob.description
            ) ORDER BY ob.transactiondate, ob.generictaxledgerid)
            FROM obligation_balances ob
            WHERE ob.remaining_outstanding > 0.005  -- Only show unsettled
        ), '[]'::jsonb),
        'allItems', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'ledgerId', ob.generictaxledgerid,
                'sourceType', ob.sourcetype,
                'sourceId', ob.sourceid,
                'transactionDate', ob.transactiondate,
                'reference', ob.reference,
                'taxType', ob.tax_type,
                'entryType', ob.entrytype,
                'authorityName', ob.authority_name,
                'taxAuthorityId', ob.taxauthorityid,
                'originalTax', ob.original_tax,
                'cashPaid', ob.cash_paid,
                'creditApplied', ob.credit_applied_via_payment + ob.credit_utilized_standalone,
                'remainingOutstanding', GREATEST(ob.remaining_outstanding, 0),
                'settlementStatus', CASE
                    WHEN ob.remaining_outstanding <= 0.005 THEN 'Fully Paid'
                    WHEN (ob.cash_paid + ob.credit_applied_via_payment + ob.credit_utilized_standalone) > 0 THEN 'Partially Paid'
                    ELSE 'Unpaid'
                END,
                'description', ob.description
            ) ORDER BY ob.transactiondate, ob.generictaxledgerid)
            FROM obligation_balances ob
        ), '[]'::jsonb),
        'summary', jsonb_build_object(
            'totalObligations', (SELECT total_obligations FROM totals),
            'totalSettled', (SELECT total_settled FROM total_allocated) + (SELECT total_legacy FROM legacy_payments),
            'totalCredits', (SELECT total_credits FROM global_credits),
            'netOutstanding', GREATEST(
                (SELECT total_obligations FROM totals)
                - (SELECT total_settled FROM total_allocated)
                - (SELECT total_legacy FROM legacy_payments)
                - (SELECT total_credits FROM global_credits), 0),
            'pendingCount', (SELECT COUNT(*) FROM obligation_balances WHERE remaining_outstanding > 0.005)
        )
    ) INTO v_result;
    RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Record payment with per-obligation allocations
--    Accepts a JSON array of allocations: [{ledgerId, amount}]
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxpayment_record_allocated(
    p_farmid TEXT,
    p_paymenttype VARCHAR,
    p_taxauthorityid INT,
    p_taxregistrationid INT,
    p_periodstart DATE,
    p_periodend DATE,
    p_paymentamount DECIMAL,
    p_paymentdate DATE,
    p_paymentmethod VARCHAR,
    p_genericcashaccountid INT,
    p_governmentreference VARCHAR,
    p_notes VARCHAR,
    p_createdby TEXT,
    p_allocations JSONB DEFAULT NULL,
    p_creditamount DECIMAL DEFAULT 0
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_paymentid INT;
    v_cashbalance NUMERIC;
    v_newbalance NUMERIC;
    v_allowneg BOOLEAN;
    v_sign INT;
    v_alloc JSONB;
    v_ledger_id BIGINT;
    v_alloc_amount NUMERIC;
    v_obligation_original NUMERIC;
    v_obligation_already_paid NUMERIC;
    v_obligation_remaining NUMERIC;
    v_total_allocated NUMERIC := 0;
    v_source_type TEXT;
    v_source_id INT;
BEGIN
    v_sign := CASE WHEN p_paymenttype = 'Refund' THEN 1 ELSE -1 END;

    -- Cash account check (only for the actual cash portion, not credit)
    IF p_genericcashaccountid IS NOT NULL AND p_paymentamount > 0 THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_allowneg, v_cashbalance
        FROM genericcashaccounts ca
        WHERE ca.genericcashaccountid = p_genericcashaccountid AND ca.farmid = p_farmid;
        IF v_cashbalance IS NULL THEN RAISE EXCEPTION 'Cash account not found.' USING ERRCODE = 'P0001'; END IF;

        v_newbalance := v_cashbalance + (v_sign * p_paymentamount);
        IF v_newbalance < 0 AND NOT COALESCE(v_allowneg, FALSE) THEN
            RAISE EXCEPTION 'Insufficient cash balance.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- Insert payment header
    INSERT INTO GenericTaxPayments (FarmId, PaymentType, TaxAuthorityId, TaxRegistrationId,
        ReportingPeriodStart, ReportingPeriodEnd, PaymentAmount, PaymentDate,
        PaymentMethod, GenericCashAccountId, GovernmentReference, Notes, CreatedBy)
    VALUES (p_farmid, p_paymenttype, p_taxauthorityid, p_taxregistrationid,
        p_periodstart, p_periodend, p_paymentamount, p_paymentdate,
        p_paymentmethod, p_genericcashaccountid, p_governmentreference, p_notes, p_createdby)
    RETURNING GenericTaxPaymentId INTO v_paymentid;

    -- Cash transaction (only for actual cash amount)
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

    -- Tax ledger entry for the actual cash payment
    IF p_paymentamount > 0 THEN
        INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
            TaxAuthorityId, TaxRegistrationId, DebitAmount, CreditAmount, Description, CreatedBy)
        VALUES (p_farmid, p_paymentdate,
            CASE WHEN p_paymenttype = 'Refund' THEN 'TaxRefund' ELSE 'TaxPayment' END,
            'TaxPayment', v_paymentid, p_taxauthorityid, p_taxregistrationid,
            0, p_paymentamount,
            CASE WHEN p_paymenttype = 'Refund' THEN 'Tax refund received' ELSE 'Tax payment to government' END
                || COALESCE(' — ' || p_governmentreference, ''),
            p_createdby);
    END IF;

    -- Process per-obligation allocations
    IF p_allocations IS NOT NULL AND jsonb_array_length(p_allocations) > 0 THEN
        FOR v_alloc IN SELECT * FROM jsonb_array_elements(p_allocations)
        LOOP
            v_ledger_id := (v_alloc->>'ledgerId')::BIGINT;
            v_alloc_amount := (v_alloc->>'amount')::NUMERIC;

            IF v_alloc_amount <= 0 THEN CONTINUE; END IF;

            -- Validate obligation exists and get remaining balance
            SELECT l.debitamount, l.sourcetype, l.sourceid INTO v_obligation_original, v_source_type, v_source_id
            FROM generictaxledger l
            WHERE l.generictaxledgerid = v_ledger_id
              AND l.farmid = p_farmid
              AND l.entrytype IN ('OutputTax', 'OpeningLiability');

            IF v_obligation_original IS NULL THEN
                RAISE EXCEPTION 'Obligation ledger entry % not found.', v_ledger_id USING ERRCODE = 'P0001';
            END IF;

            -- Check how much already paid on this obligation
            SELECT COALESCE(SUM(a.allocatedamount + a.creditapplied), 0) INTO v_obligation_already_paid
            FROM generictaxpaymentallocations a
            WHERE a.farmid = p_farmid AND a.obligationledgerid = v_ledger_id AND a.status = 'Active';

            -- Also include standalone credit utilizations
            SELECT v_obligation_already_paid + COALESCE(SUM(u.amountutilized), 0) INTO v_obligation_already_paid
            FROM generictaxcreditutilizations u
            WHERE u.farmid = p_farmid AND u.targetledgerid = v_ledger_id AND u.status != 'Reversed';

            v_obligation_remaining := v_obligation_original - v_obligation_already_paid;

            IF v_alloc_amount > v_obligation_remaining + 0.005 THEN
                RAISE EXCEPTION 'Payment allocation % exceeds remaining balance % for obligation %.',
                    ROUND(v_alloc_amount, 2), ROUND(v_obligation_remaining, 2), v_ledger_id
                    USING ERRCODE = 'P0001';
            END IF;

            -- Insert allocation record
            INSERT INTO GenericTaxPaymentAllocations (
                FarmId, GenericTaxPaymentId, ObligationLedgerId,
                ObligationSourceType, ObligationSourceId,
                AllocatedAmount, CreditApplied, CreatedBy
            ) VALUES (
                p_farmid, v_paymentid, v_ledger_id,
                v_source_type, v_source_id,
                v_alloc_amount, 0, p_createdby
            );

            v_total_allocated := v_total_allocated + v_alloc_amount;
        END LOOP;

        -- Validate total allocations match payment amount (with tolerance)
        IF ABS(v_total_allocated - (p_paymentamount + COALESCE(p_creditamount, 0))) > 0.01 THEN
            RAISE EXCEPTION 'Total allocations (%) do not match payment amount (% + % credit).',
                ROUND(v_total_allocated, 2), ROUND(p_paymentamount, 2), ROUND(COALESCE(p_creditamount, 0), 2)
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    RETURN v_paymentid;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Update fngeneric_taxcredits — include real utilization from both
--    GenericTaxCreditUtilizations and GenericTaxPaymentAllocations
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS fngeneric_taxcredits(text);
CREATE OR REPLACE FUNCTION fngeneric_taxcredits(p_farmid TEXT)
RETURNS TABLE(
    ledger_id BIGINT,
    transaction_date DATE,
    entry_type VARCHAR,
    source_type VARCHAR,
    source_id INT,
    reference TEXT,
    credit_type TEXT,
    authority_name VARCHAR,
    tax_authority_id INT,
    original_credit DECIMAL,
    utilized DECIMAL,
    refunded DECIMAL,
    remaining DECIMAL,
    recovery_status TEXT,
    description VARCHAR
) LANGUAGE sql STABLE AS $$
    WITH credit_entries AS (
        SELECT l.generictaxledgerid,
               l.transactiondate,
               l.entrytype,
               l.sourcetype,
               l.sourceid,
               CASE l.sourcetype
                   WHEN 'Purchase' THEN 'Purchase #' || l.sourceid
                   WHEN 'Expense' THEN 'Expense #' || l.sourceid
                   WHEN 'OpeningBalance' THEN 'Opening Balance'
                   ELSE COALESCE(l.sourcetype, '') || ' #' || COALESCE(l.sourceid::text, '')
               END AS reference,
               CASE
                   WHEN l.entrytype = 'InputTaxCredit' THEN 'Input Tax Credit'
                   WHEN l.entrytype = 'OpeningCredit' THEN 'Opening Credit'
                   WHEN l.entrytype = 'RecoverableTax' THEN 'Recoverable Tax'
                   ELSE l.entrytype
               END AS credit_type,
               (SELECT a.authorityname FROM generictaxauthorities a WHERE a.generictaxauthorityid = l.taxauthorityid),
               l.taxauthorityid,
               GREATEST(l.debitamount, l.creditamount) AS original_credit,
               l.description
        FROM generictaxledger l
        WHERE lower(l.farmid) = lower(p_farmid)
          AND l.entrytype IN ('InputTaxCredit', 'OpeningCredit', 'RecoverableTax')
          AND GREATEST(l.debitamount, l.creditamount) > 0
          AND l.status = 'Active'
    ),
    -- Credit utilizations from utilization table
    util AS (
        SELECT u.sourcetype, u.sourceid,
               SUM(CASE WHEN u.status != 'Reversed' THEN u.amountutilized ELSE 0 END) AS total_utilized
        FROM generictaxcreditutilizations u
        WHERE u.farmid = p_farmid
        GROUP BY u.sourcetype, u.sourceid
    ),
    -- Refunds
    ref AS (
        SELECT tl.sourcetype, tl.sourceid,
               SUM(tl.creditamount) AS total_refunded
        FROM generictaxledger tl
        WHERE tl.farmid = p_farmid AND tl.entrytype = 'TaxRefund'
        GROUP BY tl.sourcetype, tl.sourceid
    )
    SELECT ce.generictaxledgerid::BIGINT,
           ce.transactiondate::DATE,
           ce.entrytype::VARCHAR,
           ce.sourcetype::VARCHAR,
           ce.sourceid::INT,
           ce.reference::TEXT,
           ce.credit_type::TEXT,
           ce.authorityname::VARCHAR,
           ce.taxauthorityid::INT,
           ce.original_credit::DECIMAL,
           COALESCE(u.total_utilized, 0)::DECIMAL,
           COALESCE(r.total_refunded, 0)::DECIMAL,
           GREATEST(ce.original_credit - COALESCE(u.total_utilized, 0) - COALESCE(r.total_refunded, 0), 0)::DECIMAL,
           CASE
               WHEN COALESCE(u.total_utilized, 0) + COALESCE(r.total_refunded, 0) >= ce.original_credit - 0.005 THEN 'Fully Recovered'
               WHEN COALESCE(u.total_utilized, 0) > 0 AND COALESCE(r.total_refunded, 0) > 0 THEN 'Partially Recovered'
               WHEN COALESCE(u.total_utilized, 0) > 0 THEN 'Partially Utilized'
               WHEN COALESCE(r.total_refunded, 0) > 0 THEN 'Partially Refunded'
               ELSE 'Available'
           END::TEXT,
           ce.description::VARCHAR
    FROM credit_entries ce
    LEFT JOIN util u ON u.sourcetype = ce.sourcetype AND u.sourceid = ce.sourceid
    LEFT JOIN ref r ON r.sourcetype = ce.sourcetype AND r.sourceid = ce.sourceid
    ORDER BY ce.transactiondate DESC, ce.generictaxledgerid DESC;
$$;

-- ---------------------------------------------------------------------------
-- 5. Settlement history per obligation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_obligationhistory(
    p_farmid TEXT,
    p_ledger_id BIGINT
) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        'obligation', (
            SELECT jsonb_build_object(
                'ledgerId', l.generictaxledgerid,
                'originalTax', l.debitamount,
                'sourceType', l.sourcetype,
                'sourceId', l.sourceid,
                'transactionDate', l.transactiondate,
                'description', l.description
            ) FROM generictaxledger l
            WHERE l.generictaxledgerid = p_ledger_id AND l.farmid = p_farmid
        ),
        'payments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'allocationId', a.generictaxpaymentallocationid,
                'paymentId', a.generictaxpaymentid,
                'allocatedAmount', a.allocatedamount,
                'creditApplied', a.creditapplied,
                'paymentDate', tp.paymentdate,
                'paymentMethod', tp.paymentmethod,
                'governmentReference', tp.governmentreference,
                'status', a.status,
                'createdAt', a.createdat
            ) ORDER BY a.createdat)
            FROM generictaxpaymentallocations a
            JOIN generictaxpayments tp ON tp.generictaxpaymentid = a.generictaxpaymentid
            WHERE a.farmid = p_farmid AND a.obligationledgerid = p_ledger_id
        ), '[]'::jsonb),
        'creditUtilizations', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'utilizationId', u.generictaxcreditutilizationid,
                'amountUtilized', u.amountutilized,
                'sourceType', u.sourcetype,
                'sourceId', u.sourceid,
                'status', u.status,
                'effectiveDate', u.effectivedate,
                'createdAt', u.createdat
            ) ORDER BY u.createdat)
            FROM generictaxcreditutilizations u
            WHERE u.farmid = p_farmid AND u.targetledgerid = p_ledger_id
        ), '[]'::jsonb)
    ) INTO v_result;
    RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Recovery history per credit
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_credithistory(
    p_farmid TEXT,
    p_source_type TEXT,
    p_source_id INT
) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        'utilizations', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'utilizationId', u.generictaxcreditutilizationid,
                'amountUtilized', u.amountutilized,
                'targetType', u.targettype,
                'targetId', u.targetid,
                'status', u.status,
                'effectiveDate', u.effectivedate,
                'settlementReference', u.settlementreference,
                'createdBy', u.createdby,
                'createdAt', u.createdat,
                'reversedBy', u.reversedby,
                'reversedAt', u.reversedat,
                'reversalReason', u.reversalreason
            ) ORDER BY u.createdat)
            FROM generictaxcreditutilizations u
            WHERE u.farmid = p_farmid
              AND u.sourcetype = p_source_type
              AND u.sourceid = p_source_id
        ), '[]'::jsonb),
        'refunds', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'ledgerId', tl.generictaxledgerid,
                'amount', tl.creditamount,
                'transactionDate', tl.transactiondate,
                'description', tl.description
            ) ORDER BY tl.transactiondate)
            FROM generictaxledger tl
            WHERE tl.farmid = p_farmid
              AND tl.entrytype = 'TaxRefund'
              AND tl.sourcetype = p_source_type
              AND tl.sourceid = p_source_id
        ), '[]'::jsonb)
    ) INTO v_result;
    RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Reverse a tax payment — restore all allocations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxpayment_reverse(
    p_farmid TEXT,
    p_paymentid INT,
    p_reason TEXT,
    p_reversedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_payment RECORD;
    v_cashbalance NUMERIC;
    v_newbalance NUMERIC;
BEGIN
    SELECT * INTO v_payment FROM generictaxpayments
    WHERE generictaxpaymentid = p_paymentid AND farmid = p_farmid;

    IF v_payment IS NULL THEN
        RAISE EXCEPTION 'Payment not found.' USING ERRCODE = 'P0001';
    END IF;

    IF v_payment.status = 'Reversed' THEN
        RAISE EXCEPTION 'Payment has already been reversed.' USING ERRCODE = 'P0001';
    END IF;

    -- Mark payment as reversed
    UPDATE generictaxpayments
    SET status = 'Reversed', reversedby = p_reversedby, reversedat = NOW()
    WHERE generictaxpaymentid = p_paymentid AND farmid = p_farmid;

    -- Mark all allocations as reversed
    UPDATE generictaxpaymentallocations
    SET status = 'Reversed', reversedby = p_reversedby, reversedat = NOW(), reversalreason = p_reason
    WHERE generictaxpaymentid = p_paymentid AND farmid = p_farmid AND status = 'Active';

    -- Reverse cash transaction
    IF v_payment.genericcashaccountid IS NOT NULL AND v_payment.paymentamount > 0 THEN
        SELECT ca.currentbalance INTO v_cashbalance
        FROM genericcashaccounts ca
        WHERE ca.genericcashaccountid = v_payment.genericcashaccountid AND ca.farmid = p_farmid;

        v_newbalance := v_cashbalance + v_payment.paymentamount;  -- Restore cash

        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype,
            sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_payment.genericcashaccountid, CURRENT_DATE,
            'CashIn', 'TaxPaymentReversal', p_paymentid,
            v_payment.paymentamount, v_newbalance,
            'Reversal of tax payment #' || p_paymentid || COALESCE(' — ' || p_reason, ''),
            p_reversedby, p_reversedby, NOW());

        UPDATE genericcashaccounts SET currentbalance = v_newbalance, updatedat = NOW()
        WHERE genericcashaccountid = v_payment.genericcashaccountid AND farmid = p_farmid;
    END IF;

    -- Reverse tax ledger entry (add a reversal entry)
    INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId,
        TaxAuthorityId, TaxRegistrationId, DebitAmount, CreditAmount, Description, CreatedBy)
    VALUES (p_farmid, CURRENT_DATE, 'TaxPaymentReversal', 'TaxPayment', p_paymentid,
        v_payment.taxauthorityid, v_payment.taxregistrationid,
        v_payment.paymentamount, 0,
        'Reversal of tax payment #' || p_paymentid || COALESCE(' — ' || p_reason, ''),
        p_reversedby);
END;
$$;

-- ---------------------------------------------------------------------------
-- 8. Get payment details with allocations
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_getpaymentdetails(
    p_farmid TEXT,
    p_paymentid INT
) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    SELECT jsonb_build_object(
        'payment', (
            SELECT row_to_json(tp.*)::jsonb FROM generictaxpayments tp
            WHERE tp.generictaxpaymentid = p_paymentid AND tp.farmid = p_farmid
        ),
        'allocations', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'allocationId', a.generictaxpaymentallocationid,
                'obligationLedgerId', a.obligationledgerid,
                'sourceType', a.obligationsourcetype,
                'sourceId', a.obligationsourceid,
                'allocatedAmount', a.allocatedamount,
                'creditApplied', a.creditapplied,
                'reference', CASE a.obligationsourcetype
                    WHEN 'Sale' THEN 'Sale #' || a.obligationsourceid
                    WHEN 'Purchase' THEN 'Purchase #' || a.obligationsourceid
                    WHEN 'OpeningBalance' THEN 'Opening Balance'
                    ELSE a.obligationsourcetype || ' #' || a.obligationsourceid
                END,
                'status', a.status
            ) ORDER BY a.generictaxpaymentallocationid)
            FROM generictaxpaymentallocations a
            WHERE a.generictaxpaymentid = p_paymentid AND a.farmid = p_farmid
        ), '[]'::jsonb),
        'authority', (
            SELECT jsonb_build_object('name', ta.authorityname)
            FROM generictaxauthorities ta
            WHERE ta.generictaxauthorityid = (SELECT tp.taxauthorityid FROM generictaxpayments tp WHERE tp.generictaxpaymentid = p_paymentid)
        )
    ) INTO v_result;
    RETURN v_result;
END;
$$;

-- ---------------------------------------------------------------------------
-- 9. Get compatible outstanding obligations for a credit recovery
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_getcompatibleobligations(
    p_farmid TEXT,
    p_taxauthorityid INT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    WITH obligations AS (
        SELECT l.generictaxledgerid,
               l.sourcetype,
               l.sourceid,
               l.transactiondate,
               l.taxauthorityid,
               l.debitamount AS original_tax,
               l.description,
               CASE l.sourcetype
                   WHEN 'Sale' THEN 'Sale #' || l.sourceid
                   WHEN 'Purchase' THEN 'Purchase #' || l.sourceid
                   WHEN 'OpeningBalance' THEN 'Opening Balance'
                   ELSE COALESCE(l.sourcetype, '') || ' #' || COALESCE(l.sourceid::text, '')
               END AS reference
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype IN ('OutputTax', 'OpeningLiability')
          AND l.debitamount > 0
          AND (p_taxauthorityid IS NULL OR l.taxauthorityid = p_taxauthorityid)
    ),
    alloc AS (
        SELECT a.obligationledgerid,
               SUM(CASE WHEN a.status = 'Active' THEN a.allocatedamount + a.creditapplied ELSE 0 END) AS total_paid
        FROM generictaxpaymentallocations a
        WHERE a.farmid = p_farmid
        GROUP BY a.obligationledgerid
    ),
    credit_util AS (
        SELECT u.targetledgerid AS obligationledgerid,
               SUM(CASE WHEN u.status != 'Reversed' THEN u.amountutilized ELSE 0 END) AS credit_utilized
        FROM generictaxcreditutilizations u
        WHERE u.farmid = p_farmid
        GROUP BY u.targetledgerid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'ledgerId', o.generictaxledgerid,
        'reference', o.reference,
        'sourceType', o.sourcetype,
        'sourceId', o.sourceid,
        'transactionDate', o.transactiondate,
        'originalTax', o.original_tax,
        'remainingOutstanding', GREATEST(o.original_tax - COALESCE(a.total_paid, 0) - COALESCE(cu.credit_utilized, 0), 0),
        'description', o.description
    ) ORDER BY o.transactiondate, o.generictaxledgerid), '[]'::jsonb) INTO v_result
    FROM obligations o
    LEFT JOIN alloc a ON a.obligationledgerid = o.generictaxledgerid
    LEFT JOIN credit_util cu ON cu.obligationledgerid = o.generictaxledgerid
    WHERE (o.original_tax - COALESCE(a.total_paid, 0) - COALESCE(cu.credit_utilized, 0)) > 0.005;

    RETURN v_result;
END;
$$;
