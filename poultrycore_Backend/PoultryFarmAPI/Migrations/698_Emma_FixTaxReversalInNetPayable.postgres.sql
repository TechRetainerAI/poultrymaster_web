-- =============================================================================
-- 698  Fix Net Tax Payable to include TaxPaymentReversal
--
--      The outstanding_payable in fngeneric_taxsummary was not accounting for
--      tax payment reversals. When a payment is reversed, the reversal amount
--      should increase the outstanding payable.
--
--      Correct formula:
--        Net tax payable = OutputTax - InputTaxCredit - TaxPayment + TaxPaymentReversal
--
--      TaxPaymentReversal entries restore previously settled amounts back to
--      the outstanding liability.
-- =============================================================================

-- 1. Fix the tax summary function to include TaxPaymentReversal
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
        -- Tax payments made (net of reversals)
        COALESCE((SELECT SUM(l.CreditAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPayment' AND l.TransactionDate BETWEEN p_from AND p_to), 0)
        - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPaymentReversal' AND l.TransactionDate BETWEEN p_from AND p_to), 0),
        -- Outstanding payable = OutputTax - InputTaxCredit - TaxPayments + TaxPaymentReversals
        -- InputTax is NOT included: it was paid to suppliers, not owed to government
        GREATEST(
            COALESCE((SELECT SUM(l.DebitAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType IN ('OutputTax', 'OpeningLiability') AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType IN ('InputTaxCredit', 'OpeningCredit') AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPayment' AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            + COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'TaxPaymentReversal' AND l.TransactionDate BETWEEN p_from AND p_to), 0)
        , 0),
        -- Available credits (unused recoverable credits)
        GREATEST(
            COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType IN ('InputTaxCredit', 'OpeningCredit', 'RecoverableTax') AND l.TransactionDate BETWEEN p_from AND p_to), 0)
            - COALESCE((SELECT SUM(GREATEST(l.DebitAmount, l.CreditAmount)) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'CreditUtilization' AND l.TransactionDate BETWEEN p_from AND p_to), 0)
        , 0);
$$;
