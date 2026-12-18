-- 665: Project budgets -- committed spending counted stock twice.
--
-- Found while building the phase 2 drill-down (664). Since 486 the Committed
-- basis has counted, besides the purchase itself (Materials):
--   * the mirror expense that approving a purchase writes (519), and
--   * the expenses that later re-state that stock's cost: cost of goods sold,
--     stock cost, stock losses (and their reversals), internal use, and cost
--     recognition adjustments.
-- Each of those is the SAME stock again, so committed cost was overstated
-- (project 2 on dev: 309,000 shown, 242,000 real). Committed now leaves them
-- out. Paid (cash) was already right: none of them is paid on its own.
-- Recognised is unchanged: it reads the project P&L, where they belong.
--
-- Only the committed expense branch of fngenericproject_budgetactualrows
-- changes; fngenericproject_budgetactuals and every reader sum its rows.

BEGIN;

CREATE OR REPLACE FUNCTION public.fngenericproject_budgetactualrows(p_farmid text, p_projectid integer)
RETURNS TABLE(basis text, category text, day date, amount numeric, sourcetype text, sourceid integer, ref text, description text)
LANGUAGE sql STABLE AS $f$
    WITH ks AS (SELECT * FROM fngenericproject_keyshares(p_farmid) WHERE projectid = p_projectid AND productid IS NULL),
    expcat AS (
        SELECT e.genericexpenseid, e.amount, e.expensedate::date AS day, e.description, k.share,
               (COALESCE(e.sourcetype, '') IN ('Purchase', 'GenericSaleCost', 'GenericStockCost', 'GenericStockLossCost',
                                              'GenericStockLossCostReversal', 'GenericInternalUsage',
                                              'GenericCostRecognitionAdjustment')
                OR fngenericpurchase_ismirrorexpense(e.genericexpenseid)) AS isstockcost,
               COALESCE(c.projectbudgetcategory,
                        CASE WHEN k.costclass = 'Overhead' THEN 'Overhead'
                             WHEN e.sourcetype = 'GenericPayrollRun' THEN 'Labor'
                             ELSE 'OtherDirect' END) AS category
        FROM ks k JOIN genericexpenses e ON k.keytype = 'Expense' AND e.genericexpenseid = k.keyid
        LEFT JOIN genericexpensecategories c ON c.genericexpensecategoryid = e.genericexpensecategoryid
        WHERE e.farmid = p_farmid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
    ),
    pnl AS (
        SELECT * FROM fngenericproject_pnl(p_farmid, DATE '1900-01-01', DATE '2999-12-31') x
        WHERE x.projectid = p_projectid
    ),
    cash AS (
        SELECT * FROM fngenericproject_cash(p_farmid, DATE '1900-01-01', DATE '2999-12-31') c
        WHERE c.projectid = p_projectid
    )
    -- ---------------- Committed
    SELECT 'committed', 'Materials', p.day, sum(p.amount), 'purchase', p.purchaseid, max(p.ref), max(p.supplier)
    FROM fngenericproject_purchases(p_farmid, NULL, NULL) p WHERE p.projectid = p_projectid
    GROUP BY p.purchaseid, p.day
    UNION ALL
    SELECT 'committed', x.category, x.day, round(x.amount * x.share, 2), 'expense', x.genericexpenseid, NULL, x.description
    FROM expcat x
    -- 665: an expense that only re-states stock already bought is not new spending.
    WHERE NOT x.isstockcost
    UNION ALL
    SELECT 'committed', 'Labor', COALESCE(r.paydate, r.periodend), round(r.totalgrosspay * k.share, 2), 'payroll',
           r.genericpayrollrunid, NULL, 'Payroll ' || to_char(r.periodstart, 'DD Mon') || ' – ' || to_char(r.periodend, 'DD Mon YYYY')
    FROM ks k JOIN genericpayrollruns r ON k.keytype = 'PayrollRun' AND r.genericpayrollrunid = k.keyid
    WHERE r.farmid = p_farmid AND r.status IN ('Approved', 'Paid') AND NOT coalesce(r.isdeleted, false)
      AND NOT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.farmid = p_farmid AND e.sourcetype = 'GenericPayrollRun'
                      AND e.sourceid = r.genericpayrollrunid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false))
    UNION ALL
    SELECT 'committed', 'Revenue', x.day, x.amount, lower(x.keytype), x.keyid, x.ref, x.description
    FROM pnl x WHERE x.section = 'revenue'
    -- ---------------- Cash
    UNION ALL
    SELECT 'cash',
           CASE WHEN c.category = 'Purchases paid when bought' THEN 'Materials'
                WHEN c.category = 'Wages paid' THEN 'Labor'
                ELSE COALESCE((SELECT x.category FROM expcat x WHERE x.genericexpenseid = c.sourceid), 'OtherDirect') END,
           c.day, -c.amount, lower(c.sourcetype), c.sourceid, NULL, c.description
    FROM cash c WHERE c.category IN ('Purchases paid when bought', 'Wages paid', 'Expenses paid')
    UNION ALL
    SELECT 'cash',
           CASE WHEN sa.documenttype = 'Purchase' THEN 'Materials'
                ELSE COALESCE((SELECT x.category FROM expcat x WHERE x.genericexpenseid = sa.documentid), 'OtherDirect') END,
           sp.paymentdate::date, round(sa.amountapplied * k.share, 2), 'supplierpayment', sp.genericsupplierpaymentid,
           sp.referenceno, 'Supplier payment for ' || lower(sa.documenttype) || ' #' || sa.documentid
    FROM supplierpaymentallocation sa
    JOIN genericsupplierpayments sp ON sp.genericsupplierpaymentid = sa.paymentid AND sp.farmid = p_farmid
    JOIN ks k ON k.keytype = sa.documenttype AND k.keyid = sa.documentid
    WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.documenttype IN ('Purchase', 'Expense')
      AND COALESCE(sa.fromcredit, false) = false AND sa.status = 'Posted'
    UNION ALL
    SELECT 'cash', 'Revenue', c.day, c.amount, lower(c.sourcetype), c.sourceid, NULL, c.description
    FROM cash c WHERE c.category IN ('Customer payments', 'Sales paid at the counter')
    -- ---------------- Recognised
    UNION ALL
    SELECT 'recognised',
           CASE WHEN x.section = 'direct' THEN 'Materials'
                WHEN x.keytype = 'PayrollRun' THEN 'Labor'
                WHEN x.keytype = 'Expense' THEN COALESCE(
                     (SELECT e.category FROM expcat e WHERE e.genericexpenseid = x.keyid), 'OtherDirect')
                WHEN x.section = 'revenue' THEN 'Revenue' END,
           x.day, x.amount, lower(x.keytype), x.keyid, x.ref, x.description
    FROM pnl x
    WHERE x.section IN ('revenue', 'direct', 'operating', 'other')
      AND NOT (x.section = 'other' AND x.line <> 'Depreciation')
      AND (x.section IN ('direct', 'revenue') OR x.keytype IN ('PayrollRun', 'Expense'));
$f$;

COMMIT;
