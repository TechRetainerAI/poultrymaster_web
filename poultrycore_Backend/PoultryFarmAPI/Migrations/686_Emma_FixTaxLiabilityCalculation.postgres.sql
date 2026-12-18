-- =============================================================================
-- 686  Fix Tax Liability Calculation
--
--      The outstanding_payable in fngeneric_taxsummary was summing ALL ledger
--      entries (including InputTax), which inflated the payable amount.
--
--      Correct formula:
--        Net tax payable = OutputTax (debit) - InputTaxCredit (credit) - TaxPayment (credit)
--
--      InputTax is what was paid to suppliers — it is NOT a government liability.
--      Only OutputTax (what customers paid to us) is owed to the government,
--      minus any eligible input tax credits and payments already made.
-- =============================================================================

-- 1. Fix the tax summary function
CREATE OR REPLACE FUNCTION fngeneric_taxsummary(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    output_tax_charged DECIMAL,
    output_tax_collected DECIMAL,
    purchase_tax_incurred DECIMAL,
    purchase_tax_paid DECIMAL,
    recoverable_tax DECIMAL,
    nonrecoverable_tax DECIMAL,
    tax_payments_made DECIMAL,
    outstanding_payable DECIMAL,
    available_credits DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT
        -- Output tax charged on approved sales
        COALESCE((SELECT SUM(s.taxamount) FROM genericsales s WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved' AND s.saledate::date BETWEEN p_from AND p_to), 0),
        -- Output tax collected (from payments received on taxable sales)
        COALESCE((SELECT SUM(s.taxamount * LEAST(s.amountpaid + COALESCE(s.applycreditamount, 0), s.totalamount) / NULLIF(s.totalamount, 0)) FROM genericsales s WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Approved' AND s.saledate::date BETWEEN p_from AND p_to AND s.totalamount > 0), 0),
        -- Purchase tax incurred
        COALESCE((SELECT SUM(COALESCE(i.taxamount, 0)) FROM genericpurchaseitems i JOIN genericpurchases p ON p.genericpurchaseid = i.genericpurchaseid WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to), 0),
        -- Purchase tax paid (proportion of payment to tax)
        COALESCE((SELECT SUM(p.taxamount * LEAST(p.amountpaid, p.totalamount) / NULLIF(p.totalamount, 0)) FROM genericpurchases p WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to AND p.totalamount > 0), 0),
        -- Recoverable tax
        COALESCE((SELECT SUM(COALESCE(i.recoverableamount, 0)) FROM genericpurchaseitems i JOIN genericpurchases p ON p.genericpurchaseid = i.genericpurchaseid WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to), 0),
        -- Non-recoverable tax
        COALESCE((SELECT SUM(COALESCE(i.nonrecoverableamount, 0)) FROM genericpurchaseitems i JOIN genericpurchases p ON p.genericpurchaseid = i.genericpurchaseid WHERE lower(p.farmid) = lower(p_farmid) AND p.status = 'Approved' AND p.purchasedate::date BETWEEN p_from AND p_to), 0),
        -- Tax payments made
        COALESCE((SELECT SUM(l.CreditAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPayment' AND l.TransactionDate BETWEEN p_from AND p_to), 0),
        -- Outstanding payable = OutputTax - InputTaxCredit - TaxPayments
        -- InputTax is NOT included: it was paid to suppliers, not owed to government
        -- Note: InputTaxCredit amounts are stored in debitamount (same side as the original tax)
        GREATEST(
            COALESCE((SELECT SUM(l.DebitAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType IN ('OutputTax', 'OpeningLiability') AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType IN ('InputTaxCredit', 'OpeningCredit') AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPayment' AND l.TransactionDate BETWEEN p_from AND p_to), 0)
        , 0),
        -- Available credits (unused recoverable credits)
        -- Credits may be stored in either debitamount or creditamount depending on posting
        GREATEST(
            COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType IN ('InputTaxCredit', 'OpeningCredit', 'RecoverableTax') AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'CreditUtilization' AND l.TransactionDate BETWEEN p_from AND p_to), 0)
        , 0);
$$;

-- 2. Create the missing fngeneric_taxcredits function
--    Lists individual recoverable tax credit records from the tax ledger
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
    available DECIMAL,
    description VARCHAR
) LANGUAGE sql STABLE AS $$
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
           END,
           CASE
               WHEN l.entrytype = 'InputTaxCredit' THEN 'Input Tax Credit'
               WHEN l.entrytype = 'OpeningCredit' THEN 'Opening Credit'
               WHEN l.entrytype = 'RecoverableTax' THEN 'Recoverable Tax'
               ELSE l.entrytype
           END,
           (SELECT a.authorityname FROM generictaxauthorities a WHERE a.generictaxauthorityid = l.taxauthorityid),
           l.taxauthorityid,
           GREATEST(l.debitamount, l.creditamount),  -- amount may be in either column
           0::DECIMAL,  -- utilized placeholder (can be enhanced with credit utilization tracking)
           GREATEST(l.debitamount, l.creditamount),  -- available = original - utilized
           l.description
    FROM generictaxledger l
    WHERE lower(l.farmid) = lower(p_farmid)
      AND l.entrytype IN ('InputTaxCredit', 'OpeningCredit', 'RecoverableTax')
      AND GREATEST(l.debitamount, l.creditamount) > 0
      AND l.status = 'Active'
    ORDER BY l.transactiondate DESC, l.generictaxledgerid DESC;
$$;
