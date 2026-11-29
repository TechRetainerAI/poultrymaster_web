-- 534: the Generic Cash Flow report matches the cash ledger.
--
-- Found 2026-11-29: the Cash Flow page (spgenericcashflow_rows -> _summary /
-- _detail) did not agree with the cash accounts:
--   Contracts Test Co : page 93,190 vs accounts 89,890
--   the other company : page -272,662.26 vs accounts -296,312.26
-- Four causes, all fixed here:
--   1. Sales paid with customer credit counted as cash in. The "Paid" branch of
--      the sale residual used the sale total and never took off applycreditamount
--      (sales 126 / 157: 35,000 of credit shown as cash). Same on part-credit,
--      part-cash sales.
--   2. A sale overpaid at the counter (cash above the total, kept as customer
--      credit) showed only the sale total (sale 63: 50,000 taken, 40,000 shown).
--   3. Employee advances never reached the report (EL-0001 300, EL-0002 3,000).
--      Added from the ledger, with Poultry 307's names (EmployeeLoanOut/In).
--   4. A reversed supplier payment whose money came back (ledger SupplierPayment
--      CashIn) was missing (payment #100: 1,350); so was a supplier refund
--      (GenericSupplierRefund).
--   5. Ledger adjustments, reconciliation adjustments and opening balances were
--      missing (one company: a 100,000 account adjustment). Shown as Adjustment
--      rows like the legacy cashadjustment arm.
-- Not changed: loans read from the loan tables (one older company shows loans
-- that never posted to its cash ledger) -- a separate data question.
-- _detail gets category names for the new rows. _summary reads _rows, so its
-- totals follow.
--
-- Idempotent: CREATE OR REPLACE of spgenericcashflow_rows and
-- spgenericcashflow_detail (taken from the live definitions; same signatures).

CREATE OR REPLACE FUNCTION public.spgenericcashflow_rows(p_farmid text, p_fromdate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_todate timestamp without time zone DEFAULT NULL::timestamp without time zone)
 RETURNS TABLE(rowsource text, offledger boolean, sourcerowid integer, cashaccountid integer, accountname text, transactiondate timestamp without time zone, transactiontype text, sourcetype text, sourceid integer, istransfer boolean, amount numeric, description text, flowgroup text, createdat timestamp without time zone)
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_from timestamp := COALESCE(p_fromdate, '-infinity'::timestamp);
    v_to   timestamp := COALESCE(p_todate,   'infinity'::timestamp);
BEGIN
    -- ---- 1. customer receipts ---------------------------------------------------
    RETURN QUERY
    SELECT 'Receipt'::text, FALSE,
           p.genericcustomerpaymentid, p.genericcashaccountid, NULL::text,
           p.paymentdate::timestamp, 'CashIn'::text, 'CustomerPayment'::text,
           p.genericcustomerpaymentid, FALSE,
           COALESCE(p.amount, 0)::numeric,
           COALESCE(NULLIF(btrim(p.notes), ''), NULLIF(btrim(p.referenceno), ''),
                    'Customer payment #' || p.genericcustomerpaymentid::text)::text,
           'OperatingIn'::text, p.createdat::timestamp
    FROM   genericcustomerpayments p
    WHERE  lower(p.farmid::text) = lower(p_farmid)
      AND  COALESCE(p.amount, 0) > 0
      -- 483: a reversed payment WAS received on its day; its reversal is its own row (1b)
      AND  p.paymentdate::timestamp >= v_from
      AND  p.paymentdate::timestamp <= v_to;

    -- ---- 2. sale residuals (part paid at counter) -------------------------------
    RETURN QUERY
    SELECT 'SaleResidual'::text, FALSE,
           s.genericsaleid, s.genericcashaccountid, NULL::text,
           s.saledate::timestamp, 'CashIn'::text, 'Sale'::text,
           s.genericsaleid, FALSE, v.residual,
           ('Sale #' || s.genericsaleid::text ||
            COALESCE(' - ' || NULLIF(btrim(c.customername), ''), ''))::text,
           'OperatingIn'::text, s.createdat::timestamp
    FROM   genericsales s
    LEFT   JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
    CROSS  JOIN LATERAL (
        SELECT ROUND(
                   -- 534: customer credit applied is not cash (it was counted when
                   -- the customer paid it); cash taken above the total (kept as
                   -- credit) did come in.
                   CASE WHEN COALESCE(s.paymentstatus, '') = 'Paid'
                        THEN GREATEST(COALESCE(s.totalamount, 0) - COALESCE(s.applycreditamount, 0),
                                      COALESCE(s.amountpaid, 0))
                        ELSE LEAST(GREATEST(COALESCE(s.amountpaid, 0), 0),
                                   GREATEST(COALESCE(s.totalamount, 0) - COALESCE(s.applycreditamount, 0), 0))
                   END
                 - COALESCE((SELECT SUM(ca.amountapplied)   -- 489: payments applied through allocations
                             FROM   customerpaymentallocation ca
                             WHERE  ca.module = 'generic' AND ca.saleid = s.genericsaleid
                               AND  lower(ca.farmid::text) = lower(p_farmid) AND ca.status = 'Posted'), 0)
                 - COALESCE((SELECT SUM(pp.amount)
                             FROM   genericcustomerpayments pp
                             WHERE  pp.linkedsaleid = s.genericsaleid
                               AND  lower(pp.farmid::text) = lower(p_farmid)
                               -- 483: reversed payments stay counted (receipt kept, reversal in 1b)
                               ), 0)
               , 2) AS residual
    ) v
    WHERE  lower(s.farmid::text) = lower(p_farmid)
      AND  COALESCE(s.isdeleted, FALSE) = FALSE
      -- 483: only money a sale actually took: approved, or approved then refunded / reversed (not drafts)
      AND  (s.status IN ('Approved', 'Refunded') OR s.salereversalid IS NOT NULL)
      AND  v.residual > 0
      AND  s.saledate::timestamp >= v_from
      AND  s.saledate::timestamp <= v_to;

    -- ---- 1b. reversed customer payments: money back out on the day of the reversal (483)
    RETURN QUERY
    SELECT 'ReceiptReversal'::text, FALSE,
           p.genericcustomerpaymentid::integer, p.genericcashaccountid::integer, NULL::text,
           p.reversedat::timestamp, 'CashOut'::text, 'CustomerPaymentReversal'::text,
           p.genericcustomerpaymentid, FALSE,
           -COALESCE(p.amount, 0)::numeric,
           ('Reversal of customer payment #' || p.genericcustomerpaymentid::text
            || COALESCE(': ' || NULLIF(btrim(p.reversalreason), ''), ''))::text,
           'OperatingOut'::text, p.reversedat::timestamp
    FROM   genericcustomerpayments p
    WHERE  lower(p.farmid::text) = lower(p_farmid)
      AND  COALESCE(p.amount, 0) > 0
      AND  p.status = 'Reversed' AND p.reversedat IS NOT NULL
      AND  p.genericcashaccountid IS NOT NULL
      AND  p.reversedat::timestamp >= v_from
      AND  p.reversedat::timestamp <= v_to;

    -- ---- 1c. sale refunds paid out of a cash account (old Refund, 483 SaleReversal) --
    RETURN QUERY
    SELECT 'SaleRefund'::text, FALSE,
           t.genericcashtransactionid::integer, t.genericcashaccountid::integer, NULL::text,
           t.transactiondate::timestamp, 'CashOut'::text, t.sourcetype::text,
           t.sourceid::integer, FALSE,
           -ABS(COALESCE(t.amount, 0))::numeric,
           COALESCE(NULLIF(btrim(t.description), ''), 'Sale refund')::text,
           'OperatingOut'::text, t.transactiondate::timestamp
    FROM   genericcashtransactions t
    WHERE  lower(t.farmid::text) = lower(p_farmid)
      AND  t.transactiontype = 'CashOut'
      AND  t.sourcetype IN ('Refund', 'SaleReversal')
      AND  COALESCE(t.amount, 0) <> 0
      AND  t.transactiondate::timestamp >= v_from
      AND  t.transactiondate::timestamp <= v_to;

    -- ---- 3. expenses (operational spending) ------------------------------------
    RETURN QUERY
    SELECT 'Expense'::text, FALSE,
           e.genericexpenseid, e.genericcashaccountid, NULL::text,
           e.expensedate::timestamp, 'CashOut'::text, 'Expense'::text,
           e.genericexpenseid, FALSE,
           -xe.atentry,   -- 504: only what was paid when it was entered
           COALESCE(NULLIF(btrim(e.description), ''), 'Expense')::text,
           'OperatingOut'::text, e.createdat::timestamp
    FROM   genericexpenses e
    CROSS  JOIN LATERAL (
        -- 504: cash that left when the expense was entered: nothing for Credit; less
        -- what Supplier Payments (ExpenseEntry included) or credit paid -- those are
        -- their own rows.
        SELECT CASE WHEN COALESCE(e.paymentmethod, '') = 'Credit' THEN 0
                    ELSE GREATEST(LEAST(COALESCE(e.amountpaid, e.amount), e.amount) - COALESCE((
                        SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                        WHERE  sa.module = 'generic' AND sa.documenttype = 'Expense'
                          AND  sa.documentid = e.genericexpenseid AND sa.status = 'Posted'
                          AND  lower(sa.farmid::text) = lower(p_farmid)), 0), 0) END::numeric AS atentry
    ) xe
    WHERE  lower(e.farmid::text) = lower(p_farmid)
      AND  COALESCE(e.amount, 0) > 0
      AND  COALESCE(e.isdeleted, FALSE) = FALSE
      AND  COALESCE(e.paymentmethod, '') <> 'NonCash'
      AND  (e.status = 'Approved' OR e.expensereversalid IS NOT NULL)   -- 504: never a draft
      AND  NOT public.fngenericpurchase_ismirrorexpense(e.genericexpenseid)   -- 519: purchase row carries the cash
      AND  xe.atentry > 0
      AND  e.expensedate::timestamp >= v_from
      AND  e.expensedate::timestamp <= v_to;

    -- ---- 4. payroll (only paid runs WITHOUT a linked expense) ------------------
    IF to_regclass('public.genericpayrollruns') IS NOT NULL THEN
        RETURN QUERY EXECUTE format($sql$
            SELECT 'Payroll'::text, FALSE,
                   pr.genericpayrollrunid, pr.genericcashaccountid, NULL::text,
                   COALESCE(pr.paydate::timestamp, pr.paidat, pr.createdat)::timestamp, 'CashOut'::text,
                   'Payroll'::text, pr.genericpayrollrunid, FALSE,
                   -COALESCE(pr.totalnetpay, 0)::numeric,
                   COALESCE(NULLIF(btrim(pr.notes), ''),
                            'Payroll ' || to_char(pr.periodstart, 'DD Mon') || ' - ' || to_char(pr.periodend, 'DD Mon YYYY'))::text,
                   'OperatingOut'::text, pr.createdat::timestamp
            FROM   genericpayrollruns pr
            WHERE  lower(pr.farmid::text) = lower($1)
              AND  pr.status = 'Paid'
              AND  COALESCE(pr.totalnetpay, 0) > 0
              AND  COALESCE(pr.isdeleted, FALSE) = FALSE
              AND  NOT EXISTS (
                       SELECT 1 FROM genericexpenses e
                       WHERE  e.sourcetype = 'Payroll'
                         AND  e.sourceid = pr.genericpayrollrunid
                         AND  lower(e.farmid::text) = lower($1)
                         AND  COALESCE(e.isdeleted, FALSE) = FALSE
                   )
              AND  COALESCE(pr.paydate::timestamp, pr.paidat, pr.createdat)::timestamp >= $2
              AND  COALESCE(pr.paydate::timestamp, pr.paidat, pr.createdat)::timestamp <= $3
        $sql$)
        USING p_farmid, v_from, v_to;
    END IF;

    -- ---- 5. owner contributions (financing in) --------------------------------
    RETURN QUERY
    SELECT 'OwnerContribution'::text, FALSE,
           oc.genericownerentryid, oc.genericcashaccountid, NULL::text,
           oc.entrydate::timestamp, 'CashIn'::text, 'OwnerInjection'::text,
           oc.genericownerentryid, FALSE,
           COALESCE(oc.amount, 0)::numeric,
           COALESCE(NULLIF(btrim(oc.notes), ''),
                    'Owner contribution' || COALESCE(' - ' || NULLIF(btrim(oc.ownername), ''), ''))::text,
           'FinancingIn'::text, oc.createdat::timestamp
    FROM   genericownercontributiondraws oc
    WHERE  lower(oc.farmid::text) = lower(p_farmid)
      AND  oc.entrytype = 'Contribution' AND oc.status = 'Posted'
      AND  COALESCE(oc.amount, 0) > 0
      AND  oc.entrydate::timestamp >= v_from
      AND  oc.entrydate::timestamp <= v_to;

    -- ---- 6. owner draws (financing out) ----------------------------------------
    RETURN QUERY
    SELECT 'OwnerDraw'::text, FALSE,
           oc.genericownerentryid, oc.genericcashaccountid, NULL::text,
           oc.entrydate::timestamp, 'CashOut'::text, 'Withdrawal'::text,
           oc.genericownerentryid, FALSE,
           -COALESCE(oc.amount, 0)::numeric,
           COALESCE(NULLIF(btrim(oc.notes), ''),
                    'Owner draw' || COALESCE(' - ' || NULLIF(btrim(oc.ownername), ''), ''))::text,
           'FinancingOut'::text, oc.createdat::timestamp
    FROM   genericownercontributiondraws oc
    WHERE  lower(oc.farmid::text) = lower(p_farmid)
      AND  oc.entrytype = 'Draw' AND oc.status = 'Posted'
      AND  COALESCE(oc.amount, 0) > 0
      AND  oc.entrydate::timestamp >= v_from
      AND  oc.entrydate::timestamp <= v_to;

    -- ---- 7. loans received (financing in) --------------------------------------
    IF to_regclass('public."GenericLoans"') IS NOT NULL THEN
        RETURN QUERY
        SELECT 'LoanReceived'::text, FALSE,
               l."GenericLoanId", l."GenericCashAccountId", NULL::text,
               COALESCE(l."LoanDate", l."CreatedAt")::timestamp, 'CashIn'::text,
               'LoanReceived'::text, l."GenericLoanId", FALSE,
               COALESCE(l."AmountReceived", 0)::numeric,
               COALESCE(NULLIF(btrim(l."Notes"), ''),
                        'Loan from ' || COALESCE(NULLIF(btrim(l."LenderName"), ''), 'unknown lender'))::text,
               'FinancingIn'::text, l."CreatedAt"::timestamp
        FROM   "GenericLoans" l
        WHERE  l."FarmId" = p_farmid
          AND  l."Status" IN ('Active', 'Paid')
          AND  COALESCE(l."AmountReceived", 0) > 0
          AND  COALESCE(l."LoanDate", l."CreatedAt")::timestamp >= v_from
          AND  COALESCE(l."LoanDate", l."CreatedAt")::timestamp <= v_to;
    END IF;

    -- ---- 8. loan repayments (financing out) ------------------------------------
    IF to_regclass('public."GenericLoanPayments"') IS NOT NULL THEN
        RETURN QUERY
        SELECT 'LoanRepayment'::text, FALSE,
               lp."GenericLoanPaymentId", lp."GenericCashAccountId", NULL::text,
               lp."PaymentDate"::timestamp, 'CashOut'::text,
               'LoanRepayment'::text, lp."GenericLoanPaymentId", FALSE,
               -COALESCE(lp."TotalPayment", 0)::numeric,
               COALESCE(NULLIF(btrim(lp."Notes"), ''),
                        'Loan repayment #' || lp."GenericLoanPaymentId"::text)::text,
               'FinancingOut'::text, lp."CreatedAt"::timestamp
        FROM   "GenericLoanPayments" lp
        WHERE  lp."FarmId" = p_farmid
          AND  COALESCE(lp."IsReversed", FALSE) = FALSE
          AND  COALESCE(lp."TotalPayment", 0) > 0
          AND  lp."PaymentDate"::timestamp >= v_from
          AND  lp."PaymentDate"::timestamp <= v_to;
    END IF;

    -- ---- 9. legacy cash adjustments --------------------------------------------
    IF to_regclass('public.cashadjustment') IS NOT NULL OR
       to_regclass('public.cashadjustments') IS NOT NULL THEN
        RETURN QUERY EXECUTE format($sql$
            SELECT 'Adjustment'::text, FALSE,
                   ca.adjustmentid, NULL::integer, NULL::text,
                   ca.adjustmentdate,
                   CASE WHEN ca.amount >= 0 THEN 'CashIn' ELSE 'CashOut' END::text,
                   COALESCE(NULLIF(btrim(ca.adjustmenttype), ''), 'Adjustment')::text,
                   ca.adjustmentid, FALSE,
                   ca.amount::numeric,
                   COALESCE(NULLIF(btrim(ca.description), ''), ca.adjustmenttype)::text,
                   CASE WHEN ca.amount >= 0 THEN 'FinancingIn' ELSE 'FinancingOut' END::text,
                   NULL::timestamp
            FROM   %s ca
            WHERE  lower(ca.farmid::text) = lower($1)
              AND  ca.amount <> 0
              AND  ca.adjustmentdate >= $2
              AND  ca.adjustmentdate <= $3
        $sql$, COALESCE(to_regclass('public.cashadjustment')::text,
                        to_regclass('public.cashadjustments')::text))
        USING p_farmid, v_from, v_to;
    END IF;

    -- ========================================================================
    -- NEW (474): Purchase cash-out — the AmountPaid portion of approved
    -- purchases. This is money that left the business to pay for goods.
    -- ========================================================================
    RETURN QUERY
    SELECT 'PurchasePayment'::text, FALSE,
           pu.genericpurchaseid,
           pu.genericcashaccountid,
           NULL::text,
           pu.purchasedate::timestamp,
           'CashOut'::text,
           'Purchase'::text,
           pu.genericpurchaseid,
           FALSE,
           -pe.atentry,   -- 501: paid at entry only; later payments are their own rows
           ('Purchase ' || COALESCE(NULLIF(btrim(pu.invoicenumber), ''), '#' || pu.genericpurchaseid::text)
            || COALESCE(' - ' || NULLIF(btrim(sp.suppliername), ''), ''))::text,
           'OperatingOut'::text,
           pu.createdat::timestamp
    FROM   genericpurchases pu
    LEFT   JOIN genericsuppliers sp ON sp.genericsupplierid = pu.genericsupplierid
    CROSS  JOIN LATERAL (
        -- 501: amountpaid also holds every Supplier Payment (and credit) applied
        -- to the purchase later; those are counted on the payment's own row.
        SELECT GREATEST(COALESCE(pu.amountpaid, 0) - COALESCE((
                   SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                   WHERE  sa.module = 'generic' AND sa.documenttype = 'Purchase'
                     AND  sa.documentid = pu.genericpurchaseid AND sa.status = 'Posted'
                     AND  lower(sa.farmid::text) = lower(p_farmid)), 0), 0)::numeric AS atentry
    ) pe
    WHERE  lower(pu.farmid::text) = lower(p_farmid)
      AND  (pu.status = 'Approved' OR pu.purchasereversalid IS NOT NULL)   -- 500: reversed keeps its day
      AND  COALESCE(pu.isdeleted, FALSE) = FALSE
      AND  pe.atentry > 0
      AND  pu.purchasedate::timestamp >= v_from
      AND  pu.purchasedate::timestamp <= v_to;

    -- ========================================================================
    -- NEW (474): Supplier payments — standalone payments against outstanding
    -- supplier balances (purchases or expenses on credit).
    -- ========================================================================
    RETURN QUERY
    SELECT 'SupplierPayment'::text, FALSE,
           sp.genericsupplierpaymentid,
           sp.genericcashaccountid,
           NULL::text,
           sp.paymentdate::timestamp,
           'CashOut'::text,
           'SupplierPayment'::text,
           sp.genericsupplierpaymentid,
           FALSE,
           -COALESCE(sp.amount, 0)::numeric,
           COALESCE(NULLIF(btrim(sp.notes), ''),
                    'Supplier payment #' || sp.genericsupplierpaymentid::text
                    || COALESCE(' - ' || NULLIF(btrim(sv.suppliername), ''), ''))::text,
           'OperatingOut'::text,
           sp.createdat::timestamp
    FROM   genericsupplierpayments sp
    LEFT   JOIN genericsuppliers sv ON sv.genericsupplierid = sp.genericsupplierid
    WHERE  lower(sp.farmid::text) = lower(p_farmid)
      AND  sp.status = 'Approved'
      AND  COALESCE(sp.sourcetype, '') <> 'PurchaseReversalCredit'   -- 500: kept as credit, no cash
      AND  COALESCE(sp.sourcetype, '') <> 'ExpenseReversalCredit'    -- 504: kept as credit, no cash
      AND  NOT public.fngenericsupplier_iscreditkind(sp.sourcetype)   -- 501: credit note / opening / manual credit, no cash
      AND  NOT public.fngenericpurchase_ismirrorpayment(sp.linkedpurchaseid, sp.linkedexpenseid)   -- 519
      AND  COALESCE(sp.amount, 0) > 0
      AND  sp.paymentdate::timestamp >= v_from
      AND  sp.paymentdate::timestamp <= v_to;
    -- ========================================================================
    -- 500: a reversed purchase the supplier refunded -- money back in on the
    -- day of the reversal (its payment at entry stays on its own day above).
    -- ========================================================================
    RETURN QUERY
    SELECT 'PurchaseRefund'::text, FALSE,
           t.genericcashtransactionid::integer, t.genericcashaccountid::integer, NULL::text,
           t.transactiondate::timestamp, 'CashIn'::text, 'PurchaseReversal'::text,
           t.sourceid::integer, FALSE,
           ABS(COALESCE(t.amount, 0))::numeric,
           COALESCE(NULLIF(btrim(t.description), ''), 'Purchase refund')::text,
           'OperatingIn'::text, t.transactiondate::timestamp
    FROM   genericcashtransactions t
    WHERE  lower(t.farmid::text) = lower(p_farmid)
      AND  t.transactiontype = 'CashIn'
      AND  t.sourcetype = 'PurchaseReversal'
      AND  COALESCE(t.amount, 0) <> 0
      AND  t.transactiondate::timestamp >= v_from
      AND  t.transactiondate::timestamp <= v_to;

    -- 504: a reversed expense paid back -- money in on the day of the reversal.
    RETURN QUERY
    SELECT 'ExpenseRefund'::text, FALSE,
           t.genericcashtransactionid::integer, t.genericcashaccountid::integer, NULL::text,
           t.transactiondate::timestamp, 'CashIn'::text, 'ExpenseReversal'::text,
           t.sourceid::integer, FALSE,
           ABS(COALESCE(t.amount, 0))::numeric,
           COALESCE(NULLIF(btrim(t.description), ''), 'Expense refund')::text,
           'OperatingIn'::text, t.transactiondate::timestamp
    FROM   genericcashtransactions t
    WHERE  lower(t.farmid::text) = lower(p_farmid)
      AND  t.transactiontype = 'CashIn'
      AND  t.sourcetype = 'ExpenseReversal'
      AND  COALESCE(t.amount, 0) <> 0
      AND  t.transactiondate::timestamp >= v_from
      AND  t.transactiondate::timestamp <= v_to;

    -- 534: employee advances (and any cash repaid) -- the cash moved but the
    -- report never showed it. Same row/flow names as Poultry 307.
    RETURN QUERY
    SELECT CASE WHEN t.amount < 0 THEN 'EmployeeLoan' ELSE 'EmployeeLoanRepayment' END::text, FALSE,
           t.genericcashtransactionid::integer, t.genericcashaccountid::integer, NULL::text,
           t.transactiondate::timestamp,
           CASE WHEN t.amount < 0 THEN 'EmployeeLoanDisbursement' ELSE 'EmployeeLoanRepayment' END::text,
           'EmployeeLoan'::text, t.sourceid::integer, FALSE,
           t.amount::numeric,
           COALESCE(NULLIF(btrim(t.description), ''), 'Employee advance')::text,
           CASE WHEN t.amount < 0 THEN 'EmployeeLoanOut' ELSE 'EmployeeLoanIn' END::text,
           t.createdat::timestamp
    FROM   genericcashtransactions t
    WHERE  lower(t.farmid::text) = lower(p_farmid)
      AND  t.sourcetype = 'EmployeeLoan'
      AND  COALESCE(t.amount, 0) <> 0
      AND  t.transactiondate::timestamp >= v_from
      AND  t.transactiondate::timestamp <= v_to;

    -- 534: a reversed supplier payment whose money came back to the account
    -- (ledger SupplierPayment CashIn) -- the payment-out stays on its own day.
    RETURN QUERY
    SELECT 'SupplierPaymentRefund'::text, FALSE,
           t.genericcashtransactionid::integer, t.genericcashaccountid::integer, NULL::text,
           t.transactiondate::timestamp, 'CashIn'::text, 'SupplierPaymentReversal'::text,
           t.sourceid::integer, FALSE,
           ABS(COALESCE(t.amount, 0))::numeric,
           COALESCE(NULLIF(btrim(t.description), ''), 'Supplier payment refund')::text,
           'OperatingIn'::text, t.createdat::timestamp
    FROM   genericcashtransactions t
    WHERE  lower(t.farmid::text) = lower(p_farmid)
      AND  t.transactiontype = 'CashIn'
      AND  t.sourcetype IN ('SupplierPayment', 'GenericSupplierRefund')
      AND  COALESCE(t.amount, 0) <> 0
      AND  t.transactiondate::timestamp >= v_from
      AND  t.transactiondate::timestamp <= v_to;

    -- 534: cash-account adjustments, reconciliation adjustments and opening
    -- balances posted to the ledger. Shown like the legacy adjustments (9).
    RETURN QUERY
    SELECT 'Adjustment'::text, FALSE,
           t.genericcashtransactionid::integer, t.genericcashaccountid::integer, NULL::text,
           t.transactiondate::timestamp,
           CASE WHEN t.amount >= 0 THEN 'CashIn' ELSE 'CashOut' END::text,
           CASE t.sourcetype WHEN 'OpeningBalance' THEN 'Opening balance'
                             WHEN 'ReconciliationAdjustment' THEN 'Reconciliation adjustment'
                             ELSE 'Adjustment' END::text,
           t.genericcashtransactionid::integer, FALSE,
           t.amount::numeric,
           COALESCE(NULLIF(btrim(t.description), ''), t.sourcetype)::text,
           CASE WHEN t.amount >= 0 THEN 'FinancingIn' ELSE 'FinancingOut' END::text,
           t.createdat::timestamp
    FROM   genericcashtransactions t
    WHERE  lower(t.farmid::text) = lower(p_farmid)
      AND  t.sourcetype IN ('Adjustment', 'ReconciliationAdjustment', 'OpeningBalance')
      AND  COALESCE(t.amount, 0) <> 0
      -- Already shown by the legacy arm (9): the same entry in cashadjustment.
      AND  NOT (to_regclass('public.cashadjustment') IS NOT NULL AND EXISTS (
                SELECT 1 FROM public.cashadjustment ca
                WHERE  lower(ca.farmid::text) = lower(p_farmid)
                  AND  ca.adjustmenttype = t.sourcetype AND ca.amount = t.amount))
      AND  t.transactiondate::timestamp >= v_from
      AND  t.transactiondate::timestamp <= v_to;
END;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericcashflow_detail(p_farmid text, p_fromdate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_todate timestamp without time zone DEFAULT NULL::timestamp without time zone)
 RETURNS TABLE(rowsource text, offledger boolean, sourcerowid integer, cashaccountid integer, accountname text, transactiondate timestamp without time zone, transactiontype text, sourcetype text, sourceid integer, istransfer boolean, amount numeric, description text, flowgroup text, category text, createdat timestamp without time zone)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT r.rowsource, r.offledger, r.sourcerowid, r.cashaccountid, r.accountname,
           r.transactiondate, r.transactiontype, r.sourcetype, r.sourceid,
           r.istransfer, r.amount, r.description, r.flowgroup,
           CASE
               WHEN r.rowsource = 'Expense'
                   THEN COALESCE(NULLIF(btrim(ec.name), ''), 'Uncategorised')
               WHEN r.rowsource = 'Receipt'
                   THEN COALESCE('Sales revenue (' || NULLIF(btrim(gp.paymentmethod), '') || ')', 'Sales revenue')
               WHEN r.rowsource = 'SaleResidual'       THEN 'Sales'
               WHEN r.rowsource = 'Payroll'             THEN 'Staff wages'
               WHEN r.rowsource = 'OwnerContribution'   THEN 'Owner contribution'
               WHEN r.rowsource = 'OwnerDraw'           THEN 'Owner draw'
               WHEN r.rowsource = 'LoanReceived'        THEN 'Loan received'
               WHEN r.rowsource = 'LoanRepayment'       THEN 'Loan repayment'
               WHEN r.rowsource = 'PurchasePayment'     THEN 'Purchases'
               WHEN r.rowsource = 'SupplierPayment'     THEN 'Supplier payments'
               WHEN r.rowsource = 'PurchaseRefund'      THEN 'Purchase refunds'   -- 500
               WHEN r.rowsource = 'ExpenseRefund'       THEN 'Expense refunds'    -- 504
               WHEN r.rowsource = 'EmployeeLoan'        THEN 'Employee advances'  -- 534
               WHEN r.rowsource = 'EmployeeLoanRepayment' THEN 'Employee advances repaid'  -- 534
               WHEN r.rowsource = 'SupplierPaymentRefund' THEN 'Supplier refunds'  -- 534
               WHEN r.rowsource = 'Adjustment'
                   THEN COALESCE(NULLIF(btrim(r.sourcetype), ''), 'Adjustment')
               ELSE 'Other'
           END::text,
           r.createdat
    FROM   public.spgenericcashflow_rows(p_farmid, p_fromdate, p_todate) r
    LEFT   JOIN genericexpenses ge
           ON  r.rowsource = 'Expense'
           AND ge.genericexpenseid = r.sourcerowid
           AND lower(ge.farmid::text) = lower(p_farmid)
    LEFT   JOIN genericexpensecategories ec
           ON  ge.genericexpensecategoryid = ec.genericexpensecategoryid
    LEFT   JOIN genericcustomerpayments gp
           ON  r.rowsource = 'Receipt'
           AND gp.genericcustomerpaymentid = r.sourcerowid
           AND lower(gp.farmid::text) = lower(p_farmid);
$function$;
