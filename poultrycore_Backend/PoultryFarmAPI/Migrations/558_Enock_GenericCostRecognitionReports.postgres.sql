-- =============================================================================
-- 558_Enock_GenericCostRecognitionReports.postgres.sql
--
-- Generic Advanced Inventory Costing -- PHASE 2b: the reports read the
-- recognition 557 stores. Decision (user, 2026-12-04): follow the spec's
-- "never expense the same cost twice", replacing 525's deliberate double
-- count, from an EFFECTIVE DATE -- earlier periods keep today's figures.
--
--   * Cutover: every company that already has Generic data gets
--     recognitioncutover = the day this runs. A company created later has no
--     row, so the new rules apply from its first day.
--   * fngenericpnl_lines (James, 525) -- from the cutover:
--       Inventory purchases = only the share expensed at purchase;
--       Cost of goods sold  = the deferred cost each sale drew (stored);
--       new lines for deferred cost used internally, lost / adjusted, or sent
--       out on delivery (+ returns of those). Before the cutover: unchanged.
--     Projects (fngenericproject_pnl) and Partnership read this function, so
--     they follow; their row keys are unchanged.
--   * fngenericfa_events (James, 523) -- same rules from the cutover: purchase
--     expense = the expensed share; a sale's recognised cost on the sale's own
--     row; stock-cost rows for use / loss / delivery.
--   * Deferred Inventory Cost page (452) now reads the STORED layers: deferred
--     total / remaining per layer, its policy, real recognition history.
--   * spgenericcost_documenteffects: everything one document did to cost
--     (Transaction Effects).
-- Rebuilt from the LIVE bodies (pg_get_functiondef, dev 2026-12-04).
-- Idempotent.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------- cutover ---
INSERT INTO genericcostingsettings (farmid, recognitioncutover, updatedby)
SELECT f.farmid, CURRENT_DATE, '558 cutover'
FROM  (SELECT farmid::text FROM genericproducts UNION SELECT farmid::text FROM genericsales
       UNION SELECT farmid::text FROM genericpurchases UNION SELECT farmid::text FROM genericexpenses) f
ON CONFLICT (farmid) DO NOTHING;
UPDATE genericcostingsettings SET recognitioncutover = CURRENT_DATE WHERE recognitioncutover IS NULL
  AND farmid IN (SELECT farmid::text FROM genericproducts UNION SELECT farmid::text FROM genericsales
                 UNION SELECT farmid::text FROM genericpurchases UNION SELECT farmid::text FROM genericexpenses);

-- -------------------------------------------------------------------- P&L ---
CREATE OR REPLACE FUNCTION public.fngenericpnl_lines(p_farmid text, p_start date, p_finish date)
 RETURNS TABLE(section text, line text, day date, ref text, description text, amount numeric, keytype text, keyid integer, productid integer, rowid integer)
 LANGUAGE sql
 STABLE
AS $function$
    WITH cut AS (
        -- 558: the cost-recognition rules apply from the company's cutover
        -- date; earlier days keep the 525 figures exactly.
        SELECT public.fngenericcost_cutover(p_farmid) AS d
    ), sales AS (
        SELECT s.genericsaleid, s.saledate::date AS day, s.genericsubscriptionid,
               coalesce(nullif(s.receiptnumber, ''), 'Sale #' || s.genericsaleid) AS ref,
               coalesce(c.customername, s.notes, 'Walk-in sale') AS description,
               s.totalamount - coalesce(s.taxamount, 0) AS revenue
        FROM genericsales s
        LEFT JOIN genericcustomers c ON c.farmid = s.farmid AND c.genericcustomerid = s.genericcustomerid
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND NOT coalesce(s.isdeleted, false)
          AND s.saledate >= p_start AND s.saledate < p_finish + 1
    ), movement_cost AS (
        SELECT m.referenceid, m.genericproductid, sum(abs(coalesce(m.totalcostvalue, m.unitcost * m.quantity))) AS cost
        FROM genericstockmovements m JOIN sales s ON s.genericsaleid = m.referenceid
        WHERE m.farmid = p_farmid AND m.referencetype = 'Sale' AND m.movementtype = 'SaleOut'
        GROUP BY m.referenceid, m.genericproductid
    ), item_cost AS (
        SELECT i.genericsaleid, i.genericproductid, sum(i.costamount * i.quantity) AS cost
        FROM genericsaleitems i JOIN sales s USING (genericsaleid)
        WHERE i.farmid = p_farmid AND i.itemtype = 'Product'
        GROUP BY i.genericsaleid, i.genericproductid
    ), costs AS (
        SELECT coalesce(m.referenceid, i.genericsaleid) AS id,
               coalesce(m.genericproductid, i.genericproductid) AS productid,
               coalesce(m.cost, i.cost, 0) AS cost
        FROM movement_cost m FULL JOIN item_cost i ON m.referenceid = i.genericsaleid AND m.genericproductid = i.genericproductid
    ), sale_rec AS (
        -- 558: the cost each sale put on the P&L -- the DEFERRED cost it drew
        -- (stored on the allocation), less anything a return put back.
        -- Stock expensed at purchase draws 0 here: never expensed twice.
        SELECT a.referenceid AS saleid, a.genericproductid AS productid,
               SUM(a.recognizedcost) - SUM(COALESCE(r.rec, 0)) AS cost
        FROM   genericcostallocations a
        LEFT   JOIN LATERAL (SELECT SUM(x.recognizedcost) AS rec FROM genericcostrestorations x
                             WHERE x.genericcostallocationid = a.genericcostallocationid) r ON TRUE
        WHERE  a.farmid = p_farmid AND a.referencetype = 'Sale' AND a.kind IN ('Draw', 'Provisional', 'Settle')
          AND  a.referenceid IN (SELECT genericsaleid FROM sales)
        GROUP  BY a.referenceid, a.genericproductid
    ), stock_used AS (
        -- 558: deferred cost recognised when stock is used, lost, damaged or
        -- sent out on delivery (not a sale, not a bale opening -- that only
        -- moves cost into the pieces -- and not a purchase reversed at source).
        SELECT sm.movementdate::date AS day, a.referencetype, a.referenceid, a.genericproductid,
               a.genericcostallocationid AS rid, a.recognizedcost AS amount
        FROM   genericcostallocations a
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
        WHERE  a.farmid = p_farmid AND a.kind IN ('Draw', 'Provisional', 'Settle')
          AND  COALESCE(a.referencetype, '') NOT IN ('Sale', 'BaleOpening', 'Purchase')
          AND  sm.movementdate >= GREATEST(p_start::timestamp, (SELECT d FROM cut)::timestamp)
          AND  sm.movementdate < p_finish + 1
        UNION ALL
        SELECT rm.movementdate::date, a.referencetype, a.referenceid, a.genericproductid,
               -r.genericcostrestorationid, -r.recognizedcost
        FROM   genericcostrestorations r
        JOIN   genericcostallocations a ON a.genericcostallocationid = r.genericcostallocationid
        JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
        WHERE  r.farmid = p_farmid
          AND  COALESCE(a.referencetype, '') NOT IN ('Sale', 'BaleOpening', 'Purchase')
          AND  rm.movementdate >= GREATEST(p_start::timestamp, (SELECT d FROM cut)::timestamp)
          AND  rm.movementdate < p_finish + 1
    ), loans AS (
        SELECT * FROM spgenericloan_list(p_farmid) WHERE "Status" NOT IN ('Cancelled', 'Reversed')
    )
    SELECT 'revenue', CASE WHEN genericsubscriptionid IS NULL THEN 'Sales' ELSE 'Subscription income' END,
           day, ref, description, revenue, 'Sale', genericsaleid, NULL::int, NULL::int FROM sales
    UNION ALL
    -- 525: Cost of Goods Sold is a COUNTED Direct line (owner's choice), summed
    -- into Total Direct Production Costs alongside Inventory purchases.
    SELECT 'direct', 'Cost of goods sold', s.day, s.ref, s.description, c.cost, 'SaleProduct', s.genericsaleid, c.productid, NULL
    FROM costs c JOIN sales s ON s.genericsaleid = c.id
    WHERE s.day < (SELECT d FROM cut)
    UNION ALL
    -- 558: from the cutover, COGS is the recognised (deferred) cost the sale drew.
    SELECT 'direct', 'Cost of goods sold', s.day, s.ref, s.description, r.cost, 'SaleProduct', s.genericsaleid, r.productid, NULL
    FROM sale_rec r JOIN sales s ON s.genericsaleid = r.saleid
    WHERE s.day >= (SELECT d FROM cut)
    UNION ALL
    SELECT CASE WHEN u.referencetype = 'GenericDelivery' THEN 'direct' ELSE 'operating' END,
           CASE u.referencetype WHEN 'GenericDelivery'      THEN 'Cost of goods sold'
                                WHEN 'GenericInternalUsage' THEN 'Internal use (stock cost)'
                                WHEN 'Adjustment'           THEN 'Stock losses & adjustments'
                                ELSE 'Stock used (other)' END,
           u.day, public.fngenericcost_label(NULL, u.referencetype, u.referenceid, NULL), 'Inventory cost recognised',
           u.amount, 'General', NULL::int, u.genericproductid, u.rid
    FROM stock_used u
    UNION ALL
    -- Inventory purchases: the APPROVED purchase joined to its auto-created
    -- expense (same shape as Financial Activity 523).
    -- 558: from the cutover only the part of the purchase that is EXPENSED AT
    -- PURCHASE (its deferred lines' share left out; they reach the P&L when used).
    SELECT 'direct', 'Inventory purchases', e.expensedate::date,
           'Expense #' || e.genericexpenseid, coalesce(e.description, e.paidto, 'Purchase'),
           CASE WHEN e.expensedate::date < (SELECT d FROM cut) THEN e.amount
                ELSE e.amount - COALESCE(ROUND(e.amount * dl.deferred / NULLIF(lt.total, 0), 2), 0) END,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericpurchases pu
    JOIN genericexpenses e ON e.genericexpenseid = pu.genericexpenseid AND e.farmid = pu.farmid
    LEFT JOIN LATERAL (SELECT SUM(l.totalcost) AS deferred FROM genericcostlayers l
                       WHERE l.farmid = pu.farmid AND l.purchaseid = pu.genericpurchaseid
                         AND l.sourcetype = 'PurchaseIn' AND l.recognitionpolicy = 'DEFERRED') dl ON TRUE
    LEFT JOIN LATERAL (SELECT SUM(i.unitcost * i.quantity) AS total FROM genericpurchaseitems i
                       WHERE i.genericpurchaseid = pu.genericpurchaseid) lt ON TRUE
    WHERE pu.farmid = p_farmid AND pu.status = 'Approved' AND NOT coalesce(pu.isdeleted, false)
      AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    -- Operating expenses: every approved expense EXCEPT purchase mirrors (Direct,
    -- above), supplier payments and internal stock usage.
    SELECT CASE WHEN e.sourcetype = 'AssetDepreciation' OR lower(c.name) = 'depreciation' THEN 'other' ELSE 'operating' END,
           CASE WHEN e.sourcetype = 'AssetDepreciation' THEN 'Depreciation' ELSE coalesce(c.name, 'Uncategorised expenses') END,
           e.expensedate::date, 'Expense #' || e.genericexpenseid, coalesce(e.description, e.paidto, 'Expense'), e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericexpenses e LEFT JOIN genericexpensecategories c ON c.farmid = e.farmid AND c.genericexpensecategoryid = e.genericexpensecategoryid
    WHERE e.farmid = p_farmid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND NOT public.fngenericpurchase_ismirrorexpense(e.genericexpenseid)
      AND coalesce(e.sourcetype, '') NOT IN ('GenericSupplierPayment', 'SupplierPayment',
                                             'GenericInternalUsage', 'InternalUsage')
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    SELECT 'operating', 'Payroll', coalesce(p.paydate, p.paidat)::date, 'Payroll #' || p.genericpayrollrunid,
           concat('Pay period ', p.periodstart::date, ' to ', p.periodend::date), p.totalgrosspay,
           'PayrollRun', p.genericpayrollrunid, NULL, p.genericpayrollrunid
    FROM genericpayrollruns p
    WHERE p.farmid = p_farmid AND p.status = 'Paid' AND NOT coalesce(p.isdeleted, false)
      AND coalesce(p.paydate, p.paidat) >= p_start AND coalesce(p.paydate, p.paidat) < p_finish + 1
      AND NOT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.farmid = p.farmid AND e.sourcetype = 'GenericPayrollRun'
                      AND e.sourceid = p.genericpayrollrunid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false))
    UNION ALL
    SELECT 'owner', CASE WHEN entrytype = 'Contribution' THEN 'Owner contributions' ELSE 'Owner draws' END,
           entrydate::date, coalesce(referenceno, 'Owner entry #' || genericownerentryid), coalesce(ownername, notes, 'Owner'),
           CASE WHEN entrytype = 'Contribution' THEN amount ELSE -amount END,
           'OwnerEntry', genericownerentryid, NULL, genericownerentryid
    FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND status = 'Posted' AND entrydate >= p_start AND entrydate < p_finish + 1
    UNION ALL
    SELECT 'borrowing', 'Loan proceeds', "LoanDate"::date, 'Loan #' || "GenericLoanId", "LenderName", "AmountReceived",
           'Loan', "GenericLoanId", NULL, "GenericLoanId"
    FROM loans WHERE "LoanDate" >= p_start AND "LoanDate" < p_finish + 1
    UNION ALL
    SELECT v.section, v.line, p."PaymentDate"::date, 'Payment #' || p."GenericLoanPaymentId", l."LenderName", v.amount,
           'Loan', l."GenericLoanId", NULL, p."GenericLoanPaymentId"
    FROM loans l CROSS JOIN LATERAL spgenericloan_payments(l."GenericLoanId", p_farmid) p
    CROSS JOIN LATERAL (VALUES ('borrowing', 'Principal repaid', -p."PrincipalAmount"),
                               ('other', 'Loan interest', p."InterestAmount"),
                               ('other', 'Loan fees', p."FeeAmount"),
                               ('other', 'Loan other charges', p."OtherAmount")) v(section, line, amount)
    WHERE NOT p."IsReversed" AND p."PaymentDate" >= p_start AND p."PaymentDate" < p_finish + 1
    UNION ALL
    SELECT 'capital', 'Asset purchases', c.costdate, 'Asset ' || a.assetnumber, a.assetname, c.amount,
           'CapitalAsset', a.genericcapitalassetid, NULL, c.genericcapitalassetcostid
    FROM genericcapitalassetcosts c JOIN genericcapitalassets a ON a.genericcapitalassetid = c.genericcapitalassetid
    WHERE c.farmid = p_farmid AND c.status = 'Posted' AND c.costdate >= p_start AND c.costdate < p_finish + 1;
$function$;
-- ------------------------------------------------------ Financial Activity ---
CREATE OR REPLACE FUNCTION public.fngenericfa_events(p_farmid text, p_from date, p_to date)
 RETURNS TABLE(eventkey text, businessdate date, occurredat timestamp without time zone, createdat timestamp without time zone, activitytype text, type text, category text, description text, sourcetype text, sourceid integer, sourcenumber text, moneyin numeric, moneyout numeric, revenue numeric, expense numeric, profitimpact numeric, iscash boolean, isnoncash boolean, istransfer boolean, cashaccountid integer, partyname text, plline text, status text)
 LANGUAGE sql
 STABLE
AS $function$
    WITH legs AS (
        -- ---- cash: exactly the rows Generic Cash Flow sums ----------------------
        SELECT d.rowsource || ':' || d.sourcerowid AS k, d.transactiondate::date AS dt, d.createdat AS ca,
               d.rowsource AS st, d.sourcerowid AS sid, d.category AS cat, d.description AS descr,
               GREATEST(d.amount, 0) AS mi, GREATEST(-d.amount, 0) AS mo, 0::numeric AS rev, 0::numeric AS exp,
               d.cashaccountid AS acc, FALSE AS trf, 1 AS pri, NULL::text AS pl, NULL::text AS party, 'Posted'::text AS stat
        FROM   public.spgenericcashflow_detail(p_farmid, p_from::timestamp, (p_to + 1)::timestamp - interval '1 microsecond') d
        UNION ALL
        -- ---- ACCRUAL REVENUE: recognized at sale approval (475) -----------------
        -- Full TotalAmount as revenue, regardless of how much cash was collected.
        SELECT 'SaleRevenue:' || s.genericsaleid, s.saledate::date, s.createdat::timestamp,
               'SaleRevenue', s.genericsaleid, 'Sales',
               'Sale #' || s.genericsaleid || COALESCE(' - ' || NULLIF(btrim(c.customername), ''), ''),
               0, 0, COALESCE(s.totalamount, 0), 0, NULL::int, FALSE, 2, 'Sales Revenue',
               c.customername, s.status
        FROM   genericsales s
        LEFT   JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
        WHERE  lower(s.farmid::text) = lower(p_farmid)
          AND  s.status = 'Approved'
          AND  COALESCE(s.isdeleted, FALSE) = FALSE
          AND  s.saledate::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- expense legs (approved, non-deleted, non-NonCash) -------------------
        SELECT 'Expense:' || e.genericexpenseid, e.expensedate::date, e.createdat::timestamp,
               'Expense', e.genericexpenseid,
               COALESCE(NULLIF(btrim(ec.name), ''), 'Uncategorised'),
               COALESCE(NULLIF(btrim(e.description), ''), 'Expense'),
               0, 0, 0, e.amount, NULL, FALSE, 2,
               COALESCE(NULLIF(btrim(ec.name), ''), 'Uncategorised'),
               COALESCE(sup.suppliername, NULL), e.status
        FROM   genericexpenses e
        LEFT   JOIN genericexpensecategories ec ON ec.genericexpensecategoryid = e.genericexpensecategoryid
        LEFT   JOIN genericsuppliers sup ON sup.genericsupplierid = e.genericsupplierid
        WHERE  lower(e.farmid::text) = lower(p_farmid) AND COALESCE(e.amount, 0) > 0
          AND  COALESCE(e.isdeleted, FALSE) = FALSE
          AND  COALESCE(e.paymentmethod, '') <> 'NonCash'
          AND  NOT public.fngenericpurchase_ismirrorexpense(e.genericexpenseid)   -- 519
          AND  e.expensedate::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- 523: purchase as a cash-basis expense, merged onto its own cash-out
        -- row. Same event key as the PurchasePayment cash leg, so it stays ONE
        -- row: money out (paid at entry) + expense (full amount) + profit impact.
        SELECT 'PurchasePayment:' || pu.genericpurchaseid, pu.purchasedate::date, pu.createdat::timestamp,
               'PurchasePayment', pu.genericpurchaseid, 'Purchases',
               ('Purchase ' || COALESCE(NULLIF(btrim(pu.invoicenumber), ''), '#' || pu.genericpurchaseid::text)
                || COALESCE(' - ' || NULLIF(btrim(sp.suppliername), ''), '')),
               0, 0, 0,
               -- 558: from the cutover only the part expensed at purchase
               CASE WHEN pu.purchasedate::date < public.fngenericcost_cutover(p_farmid) THEN e.amount
                    ELSE e.amount - COALESCE(ROUND(e.amount * (SELECT SUM(l.totalcost) FROM genericcostlayers l
                                                               WHERE l.farmid = pu.farmid AND l.purchaseid = pu.genericpurchaseid
                                                                 AND l.sourcetype = 'PurchaseIn' AND l.recognitionpolicy = 'DEFERRED')
                                                    / NULLIF((SELECT SUM(i.unitcost * i.quantity) FROM genericpurchaseitems i
                                                              WHERE i.genericpurchaseid = pu.genericpurchaseid), 0), 2), 0) END,
               NULL, FALSE, 2, 'Inventory purchases',
               sp.suppliername, pu.status
        FROM   genericpurchases pu
        JOIN   genericexpenses e ON e.genericexpenseid = pu.genericexpenseid AND lower(e.farmid::text) = lower(p_farmid)
        LEFT   JOIN genericsuppliers sp ON sp.genericsupplierid = pu.genericsupplierid
        WHERE  lower(pu.farmid::text) = lower(p_farmid)
          AND  pu.status = 'Approved'
          AND  COALESCE(pu.isdeleted, FALSE) = FALSE
          AND  COALESCE(e.isdeleted, FALSE) = FALSE
          AND  e.status = 'Approved'
          AND  COALESCE(e.amount, 0) > 0
          AND  pu.purchasedate::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- 558: recognised inventory cost (from the cutover) -------------------
        -- A sale's recognised cost joins the sale's own row (same key), so one
        -- sale shows its revenue, its cost and its profit impact together.
        SELECT 'SaleRevenue:' || s.genericsaleid, s.saledate::date, s.createdat::timestamp,
               'SaleRevenue', s.genericsaleid, 'Sales', 'Sale #' || s.genericsaleid,
               0, 0, 0, x.cost, NULL::int, FALSE, 4, 'Cost of goods sold', NULL, s.status
        FROM   genericsales s
        JOIN  (SELECT a.referenceid, SUM(a.recognizedcost)
                      - COALESCE(SUM((SELECT SUM(r.recognizedcost) FROM genericcostrestorations r
                                      WHERE r.genericcostallocationid = a.genericcostallocationid)), 0) AS cost
               FROM   genericcostallocations a
               WHERE  a.farmid = p_farmid AND a.referencetype = 'Sale' AND a.kind IN ('Draw', 'Provisional', 'Settle')
               GROUP  BY a.referenceid) x ON x.referenceid = s.genericsaleid
        WHERE  lower(s.farmid::text) = lower(p_farmid) AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE
          AND  s.saledate::date BETWEEN GREATEST(p_from, public.fngenericcost_cutover(p_farmid)) AND p_to
          AND  x.cost <> 0
        UNION ALL
        SELECT 'StockCost:' || u.k, u.dt, u.dt::timestamp, 'StockCost', u.refid, 'Inventory cost',
               public.fngenericcost_label(NULL, u.reftype, u.refid, NULL),
               0, 0, 0, u.amount, NULL::int, FALSE, 2,
               CASE u.reftype WHEN 'GenericDelivery' THEN 'Cost of goods sold' WHEN 'GenericInternalUsage' THEN 'Internal use (stock cost)'
                              WHEN 'Adjustment' THEN 'Stock losses & adjustments' ELSE 'Stock used (other)' END,
               NULL, 'Posted'
        FROM  (SELECT a.genericcostallocationid::text AS k, sm.movementdate::date AS dt, a.referencetype AS reftype,
                      a.referenceid AS refid, a.recognizedcost AS amount
               FROM   genericcostallocations a JOIN genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
               WHERE  a.farmid = p_farmid AND a.kind IN ('Draw', 'Provisional', 'Settle')
                 AND  COALESCE(a.referencetype, '') NOT IN ('Sale', 'BaleOpening', 'Purchase')
               UNION ALL
               SELECT 'R' || r.genericcostrestorationid, rm.movementdate::date, a.referencetype, a.referenceid, -r.recognizedcost
               FROM   genericcostrestorations r
               JOIN   genericcostallocations a ON a.genericcostallocationid = r.genericcostallocationid
               JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
               WHERE  r.farmid = p_farmid AND COALESCE(a.referencetype, '') NOT IN ('Sale', 'BaleOpening', 'Purchase')) u
        WHERE  u.dt BETWEEN GREATEST(p_from, public.fngenericcost_cutover(p_farmid)) AND p_to
          AND  u.amount <> 0
        UNION ALL
        -- ---- loan interest and fees as expense ----------------------------------
        SELECT 'LoanRepayment:' || lp."GenericLoanPaymentId", lp."PaymentDate"::date, lp."CreatedAt"::timestamp,
               'LoanRepayment', lp."GenericLoanPaymentId", 'Loan repayments', 'Loan interest and fees',
               0, 0, 0, COALESCE(lp."InterestAmount", 0) + COALESCE(lp."FeeAmount", 0), NULL, FALSE, 2,
               'Loan Interest', NULL, CASE WHEN lp."IsReversed" THEN 'Reversed' ELSE 'Posted' END
        FROM   "GenericLoanPayments" lp
        WHERE  lp."FarmId" = p_farmid AND COALESCE(lp."IsReversed", FALSE) = FALSE
          AND  (COALESCE(lp."InterestAmount", 0) > 0 OR COALESCE(lp."FeeAmount", 0) > 0)
          AND  lp."PaymentDate"::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- internal transfers (no money enters or leaves) ---------------------
        SELECT 'CashTransfer:' || t.genericcashtransferid, t.transferdate::date, t.createdat::timestamp,
               'CashTransfer', t.genericcashtransferid, 'Transfers',
               'Transfer #' || t.genericcashtransferid,
               0, 0, 0, 0, t.fromgenericcashaccountid, TRUE, 3, NULL, NULL, t.status
        FROM   genericcashtransfers t
        WHERE  lower(t.farmid::text) = lower(p_farmid) AND t.status = 'Approved'
          AND  t.transferdate::date BETWEEN p_from AND p_to
    ), ev AS (
        SELECT l.k,
               MIN(l.dt) AS dt, MIN(l.ca) AS ca,
               (ARRAY_AGG(l.st ORDER BY l.pri))[1] AS st, (ARRAY_AGG(l.sid ORDER BY l.pri))[1] AS sid,
               (ARRAY_AGG(l.cat ORDER BY l.pri))[1] AS cat, (ARRAY_AGG(l.descr ORDER BY l.pri))[1] AS descr,
               SUM(l.mi) AS mi, SUM(l.mo) AS mo, SUM(l.rev) AS rev, SUM(l.exp) AS exp,
               MAX(l.acc) AS acc, BOOL_OR(l.trf) AS trf,
               (ARRAY_AGG(l.pl ORDER BY l.pl IS NULL, l.pri))[1] AS pl,
               (ARRAY_AGG(l.party ORDER BY l.party IS NULL, l.pri))[1] AS party,
               (ARRAY_AGG(l.stat ORDER BY l.pri DESC))[1] AS stat,
               BOOL_OR(l.pri = 1) AS hascash
        FROM   legs l GROUP BY l.k
    )
    SELECT e.k, e.dt, e.dt::timestamp, e.ca,
           CASE WHEN e.trf THEN 'Transfer'
                WHEN e.st LIKE 'OwnerContribution%' OR e.st LIKE 'OwnerDraw%' THEN 'Owner'
                WHEN e.st LIKE 'LoanReceived%' OR e.st LIKE 'LoanRepayment%' THEN 'Financing'
                WHEN e.st = 'Adjustment' THEN 'Financing'
                WHEN e.st = 'CashTransfer' THEN 'Transfer'
                ELSE 'Operating' END,
           CASE e.st
               WHEN 'Receipt' THEN 'Payment received'
               WHEN 'SaleResidual' THEN 'Sale payment'
               WHEN 'SaleRevenue' THEN 'Sale'
               WHEN 'Expense' THEN 'Expense'
               WHEN 'Payroll' THEN 'Payroll'
               WHEN 'OwnerContribution' THEN 'Owner contribution'
               WHEN 'OwnerDraw' THEN 'Owner draw'
               WHEN 'LoanReceived' THEN 'Loan received'
               WHEN 'LoanRepayment' THEN 'Loan repayment'
               WHEN 'CashTransfer' THEN 'Transfer'
               WHEN 'Adjustment' THEN 'Cash adjustment'
               WHEN 'PurchasePayment' THEN 'Purchase payment'
               WHEN 'SupplierPayment' THEN 'Supplier payment'
               WHEN 'StockCost' THEN 'Inventory cost'
               ELSE COALESCE(e.st, 'Other') END,
           COALESCE(e.cat, 'Other'), e.descr, e.st, e.sid, e.st || ' #' || COALESCE(e.sid::text, ''),
           ROUND(e.mi, 2), ROUND(e.mo, 2), ROUND(e.rev, 2), ROUND(e.exp, 2), ROUND(e.rev - e.exp, 2),
           e.hascash AND (e.mi <> 0 OR e.mo <> 0),
           NOT (e.hascash AND (e.mi <> 0 OR e.mo <> 0)) AND NOT e.trf,
           e.trf, e.acc, e.party, e.pl, e.stat
    FROM   ev e;
$function$;
-- ------------------------------------------------ Deferred Inventory Cost ---
-- Same signatures (452); lotid stays the stock-in movement id. Two columns
-- added at the end (deferredtotalcost, recognitionpolicy).
DROP FUNCTION IF EXISTS public.spgenericdeferredcost_lots(text, text, integer, integer, text, timestamp without time zone, timestamp without time zone, text);
CREATE FUNCTION public.spgenericdeferredcost_lots(p_farmid text, p_scope text DEFAULT 'DEFERRED', p_productid integer DEFAULT NULL,
        p_supplierid integer DEFAULT NULL, p_category text DEFAULT NULL, p_fromdate timestamp without time zone DEFAULT NULL,
        p_todate timestamp without time zone DEFAULT NULL, p_search text DEFAULT NULL)
 RETURNS TABLE(genericpurchaseid integer, lotid integer, purchasedate timestamp without time zone, genericproductid integer,
               itemname text, category text, unitofmeasure text, supplierid integer, suppliername text, lotsource text,
               purchasedquantity numeric, consumedquantity numeric, remainingquantity numeric, operationalcost numeric,
               recognizedcost numeric, deferredremainingcost numeric, recognitionpercent numeric, status text,
               recognitionevents integer, lastrecognitiondate timestamp without time zone, queueposition integer,
               quantityaheadinqueue numeric, deferredtotalcost numeric, recognitionpolicy text)
 LANGUAGE sql STABLE
AS $function$
    WITH ev AS (
        SELECT a.genericcostlayerid, COUNT(*) AS n, MAX(sm.movementdate) AS last
        FROM   genericcostallocations a JOIN genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
        WHERE  a.farmid = p_farmid AND a.genericcostlayerid IS NOT NULL AND a.kind IN ('Draw', 'Settle')
        GROUP  BY a.genericcostlayerid
    ), x AS (
        SELECT l.*, p.productname::text AS pname, c.name::text AS cat, p.unitofmeasure::text AS uom,
               s.suppliername::text AS supname, public.fngenericcost_method(l.farmid, l.genericproductid) AS method,
               COALESCE(ev.n, 0) AS events, ev.last
        FROM   genericcostlayers l
        JOIN   genericproducts p ON p.genericproductid = l.genericproductid AND p.farmid = p_farmid
        LEFT   JOIN genericproductcategories c ON c.genericproductcategoryid = p.genericproductcategoryid
        LEFT   JOIN genericsuppliers s ON s.genericsupplierid = l.supplierid
        LEFT   JOIN ev ON ev.genericcostlayerid = l.genericcostlayerid
        WHERE  l.farmid = p_farmid
    ), y AS (
        SELECT x.*,
               CASE WHEN x.remainingquantity > 0 THEN
                   (ROW_NUMBER() OVER (PARTITION BY x.genericproductid, (x.remainingquantity > 0)
                                       ORDER BY CASE WHEN x.method = 'FIFO' THEN x.acquisitiondate END ASC,
                                                CASE WHEN x.method = 'LIFO' THEN x.acquisitiondate END DESC,
                                                CASE WHEN x.method = 'HIFO' THEN x.unitcost END DESC,
                                                CASE WHEN x.method = 'LIFO' THEN x.genericcostlayerid END DESC,
                                                x.genericcostlayerid))::int END AS qpos,
               CASE WHEN x.recognitionpolicy = 'EXPENSE_AT_PURCHASE' THEN 'Expensed at purchase'
                    WHEN x.deferredremainingcost > 0.005 AND x.remainingquantity <= 0 THEN 'Exception'
                    WHEN x.deferredremainingcost <= 0.005 THEN 'Fully expensed'
                    WHEN x.deferredremainingcost < x.deferredtotalcost - 0.005 THEN 'Partly expensed'
                    ELSE 'Not yet expensed' END AS st
        FROM   x
    )
    SELECT y.purchaseid, y.sourcemovementid, y.acquisitiondate, y.genericproductid, y.pname, y.cat, y.uom, y.supplierid, y.supname,
           CASE y.sourcetype WHEN 'PurchaseIn' THEN 'Purchase' WHEN 'OpeningStock' THEN 'Opening stock'
                WHEN 'Production' THEN 'Produced' WHEN 'AdjustmentIn' THEN 'Stock adjustment'
                WHEN 'TransferIn' THEN 'Transfer in' ELSE y.sourcetype END,
           y.originalquantity, y.originalquantity - y.remainingquantity, y.remainingquantity,
           y.totalcost, y.deferredtotalcost - y.deferredremainingcost, y.deferredremainingcost,
           CASE WHEN y.deferredtotalcost > 0 THEN round(100 * (y.deferredtotalcost - y.deferredremainingcost) / y.deferredtotalcost, 1) ELSE 0 END,
           y.st, y.events::int, y.last, y.qpos,
           CASE WHEN y.qpos IS NULL THEN NULL
                ELSE COALESCE((SELECT SUM(z.remainingquantity) FROM y z
                               WHERE z.genericproductid = y.genericproductid AND z.qpos < y.qpos), 0) END,
           y.deferredtotalcost, y.recognitionpolicy
    FROM   y
    WHERE  (p_productid IS NULL OR y.genericproductid = p_productid)
      AND  (p_supplierid IS NULL OR y.supplierid = p_supplierid)
      AND  (p_category IS NULL OR y.cat = p_category)
      AND  (p_fromdate IS NULL OR y.acquisitiondate >= p_fromdate)
      AND  (p_todate IS NULL OR y.acquisitiondate < p_todate + interval '1 day')
      AND  (p_search IS NULL OR y.pname ILIKE '%' || p_search || '%' OR COALESCE(y.supname, '') ILIKE '%' || p_search || '%'
            OR ('#' || COALESCE(y.purchaseid, y.sourcemovementid)::text) ILIKE '%' || p_search || '%')
      AND  (COALESCE(upper(p_scope), 'DEFERRED') = 'ALL'
            OR (upper(p_scope) = 'DEFERRED'   AND y.deferredremainingcost > 0.005)
            OR (upper(p_scope) = 'RECOGNIZED' AND y.recognitionpolicy = 'DEFERRED' AND y.deferredremainingcost <= 0.005)
            OR (upper(p_scope) = 'EXCEPTION'  AND y.st = 'Exception'))
    ORDER  BY y.acquisitiondate DESC, y.sourcemovementid DESC;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericdeferredcost_history(p_farmid text, p_lotid integer)
 RETURNS TABLE(movementid integer, useddate timestamp without time zone, sourcetype text, sourcelabel text, referenceid integer,
               itemname text, quantitydrawn numeric, unitcostatdraw numeric, operationalcost numeric, recognizedcost numeric,
               recognitionoutcome text)
 LANGUAGE sql STABLE
AS $function$
    SELECT a.consumermovementid, sm.movementdate, a.movementtype::text,
           public.fngenericcost_label(sm.movementtype, a.referencetype, a.referenceid, sm.reason),
           a.referenceid, p.productname::text, a.quantity, a.unitcost, a.cost, a.recognizedcost,
           CASE a.kind WHEN 'Retire' THEN 'Reversed at source' WHEN 'Settle' THEN 'Covered a provisional'
                       ELSE CASE WHEN a.recognizedcost <> 0 THEN 'Expensed' ELSE 'Already expensed at purchase' END END
    FROM   genericcostallocations a
    JOIN   genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    JOIN   genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
    JOIN   genericproducts p ON p.genericproductid = a.genericproductid
    WHERE  l.farmid = p_farmid AND l.sourcemovementid = p_lotid
    UNION ALL
    SELECT r.restoringmovementid, rm.movementdate, rm.movementtype::text,
           public.fngenericcost_label(rm.movementtype, rm.referencetype, rm.referenceid, rm.reason),
           rm.referenceid, p.productname::text, -r.quantity, CASE WHEN r.quantity > 0 THEN r.cost / r.quantity END, -r.cost,
           -r.recognizedcost, 'Given back'
    FROM   genericcostrestorations r
    JOIN   genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
    JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
    JOIN   genericproducts p ON p.genericproductid = l.genericproductid
    WHERE  l.farmid = p_farmid AND l.sourcemovementid = p_lotid
    ORDER  BY 2, 1;
$function$;

-- ------------------------------------------------------ Transaction Effects ---
-- Every cost effect of one document: the layers it created (with policy and
-- deferral), the layers it drew / retired / restored, and what each put on the
-- P&L. Persisted figures only.
CREATE OR REPLACE FUNCTION public.spgenericcost_documenteffects(p_farmid text, p_referencetype text, p_referenceid integer)
RETURNS TABLE(genericproductid integer, productname text, movementid integer, movementdate timestamp, movementtype text,
              effect text, genericcostlayerid integer, layersource text, layerpolicy text, quantity numeric, unitcost numeric,
              cost numeric, deferredcost numeric, recognizedcost numeric, costingmethod text)
LANGUAGE sql STABLE AS $$
    SELECT l.genericproductid, p.productname::text, l.sourcemovementid, l.acquisitiondate, l.sourcetype,
           'NewLayer', l.genericcostlayerid, public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL),
           l.recognitionpolicy, l.originalquantity, l.unitcost, l.totalcost, l.deferredtotalcost,
           l.totalcost - l.deferredtotalcost, NULL
    FROM   genericcostlayers l JOIN genericproducts p ON p.genericproductid = l.genericproductid
    WHERE  l.farmid = p_farmid AND l.referencetype = p_referencetype AND l.referenceid = p_referenceid
    UNION ALL
    SELECT a.genericproductid, p.productname::text, a.consumermovementid, sm.movementdate, a.movementtype,
           a.kind, a.genericcostlayerid,
           CASE WHEN a.genericcostlayerid IS NULL THEN 'Provisional (no stock layer)'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
           l.recognitionpolicy, a.quantity, a.unitcost, a.cost, a.deferredcost, a.recognizedcost, a.costingmethod
    FROM   genericcostallocations a
    JOIN   genericproducts p ON p.genericproductid = a.genericproductid
    JOIN   genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    WHERE  a.farmid = p_farmid AND a.referencetype = p_referencetype AND a.referenceid = p_referenceid
    UNION ALL
    SELECT a.genericproductid, p.productname::text, r.restoringmovementid, rm.movementdate, rm.movementtype,
           'Restore', r.genericcostlayerid,
           CASE WHEN r.genericcostlayerid IS NULL THEN 'Provisional deficit reduced'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
           l.recognitionpolicy, r.quantity, CASE WHEN r.quantity > 0 THEN r.cost / r.quantity END, r.cost, r.deferredcost,
           -r.recognizedcost, NULL
    FROM   genericcostrestorations r
    JOIN   genericcostallocations a ON a.genericcostallocationid = r.genericcostallocationid
    JOIN   genericproducts p ON p.genericproductid = a.genericproductid
    JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
    WHERE  r.farmid = p_farmid AND rm.referencetype = p_referencetype AND rm.referenceid = p_referenceid
    ORDER  BY 4, 3;
$$;

COMMIT;
