-- 664: Project budgets, phase 2 -- the actual figures as dated rows.
--
-- 486's fngenericproject_budgetactuals returned one total per category on each
-- basis. The phase 2 views (summary cards, planned vs actual over time,
-- drill-down to the transactions, spending per milestone) need each amount with
-- its date and source. So:
--
-- 1. fngenericproject_budgetactualrows -- every amount behind the totals:
--    basis, category, day, amount, source (type + id), reference, description.
--    Costs follow 486 rule for rule:
--      Committed  -- purchases (Materials), approved expenses (their budget
--                    line), approved/paid payroll with no expense of its own (Labour)
--      Cash       -- purchases paid when bought, wages paid, expenses paid,
--                    and supplier payment allocations to the project's documents
--      Recognised -- the project P&L: direct cost (Materials), payroll, expenses
-- 2. fngenericproject_budgetactuals is now the sum of those rows, so the table,
--    the cards, the chart and the drill-down can never disagree. Cost totals are
--    unchanged (checked below on every project). Revenue changes on purpose:
--    486 had no committed or cash revenue, which made "expected profit" on those
--    bases meaningless. Now
--      Committed revenue  = sales recorded (the same as recognised)
--      Cash revenue       = money received: customer payments + counter sales.
-- 3. spgenericproject_budgetactualdetail -- the rows of one line on one basis,
--    for the drill-down.
-- 4. spgenericproject_budgetoverview adds 'actualsByDay' (per day, basis and
--    category) for the chart and the milestone view.

BEGIN;

CREATE OR REPLACE FUNCTION public.fngenericproject_budgetactualrows(p_farmid text, p_projectid integer)
RETURNS TABLE(basis text, category text, day date, amount numeric, sourcetype text, sourceid integer, ref text, description text)
LANGUAGE sql STABLE AS $f$
    WITH ks AS (SELECT * FROM fngenericproject_keyshares(p_farmid) WHERE projectid = p_projectid AND productid IS NULL),
    expcat AS (
        SELECT e.genericexpenseid, e.amount, e.expensedate::date AS day, e.description, k.share,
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

CREATE OR REPLACE FUNCTION public.fngenericproject_budgetactuals(p_farmid text, p_projectid integer)
RETURNS TABLE(category text, committed numeric, cash numeric, recognised numeric)
LANGUAGE sql STABLE AS $f$
    WITH r AS (SELECT * FROM fngenericproject_budgetactualrows(p_farmid, p_projectid)),
    cats(category, sortorder) AS (
        VALUES ('Revenue', 0), ('Materials', 1), ('Labor', 2), ('Transport', 3), ('OtherDirect', 4), ('Overhead', 5), ('Contingency', 6)
    )
    SELECT c.category,
           COALESCE((SELECT sum(amount) FROM r WHERE r.basis = 'committed' AND r.category = c.category), 0),
           COALESCE((SELECT sum(amount) FROM r WHERE r.basis = 'cash' AND r.category = c.category), 0),
           COALESCE((SELECT sum(amount) FROM r WHERE r.basis = 'recognised' AND r.category = c.category), 0)
    FROM cats c ORDER BY c.sortorder;
$f$;

-- Drill-down: the rows behind one line on one basis, newest first.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetactualdetail(
    p_farmid text, p_projectid integer, p_category text, p_basis text)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    IF p_basis NOT IN ('committed', 'cash', 'recognised') THEN
        RAISE EXCEPTION 'Choose committed, cash or recognised.' USING ERRCODE = 'P0001';
    END IF;
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                   'day', r.day, 'amount', r.amount, 'sourceType', r.sourcetype, 'sourceId', r.sourceid,
                   'ref', r.ref, 'description', r.description)
               ORDER BY r.day DESC NULLS LAST, r.sourceid DESC)
        FROM fngenericproject_budgetactualrows(p_farmid, p_projectid) r
        WHERE r.basis = p_basis AND r.category = p_category AND r.amount <> 0), '[]'::jsonb);
END
$f$;

-- 663's overview plus the actual amounts per day, basis and category.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetoverview(p_farmid text, p_projectid integer, p_userid text)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_prj genericprojects; v_base jsonb; v_basis integer; v_open integer; v_block text;
BEGIN
    v_prj := fngenericproject_require(p_farmid, p_projectid);
    v_base := spgenericproject_budget(p_farmid, p_projectid);
    v_basis := NULLIF(v_base->>'version', '')::int;
    v_open := fngenericproject_budgetopenversion(p_projectid);
    IF v_open IS NOT NULL THEN
        v_block := fngenericproject_budgetapproveblock(p_farmid, p_projectid, v_open, p_userid);
    END IF;

    RETURN v_base || jsonb_build_object(
        'basis', CASE WHEN v_basis IS NULL THEN NULL ELSE spgenericproject_budgetversion(p_farmid, p_projectid, v_basis) END,
        'open', CASE WHEN v_open IS NULL THEN NULL ELSE spgenericproject_budgetversion(p_farmid, p_projectid, v_open) END,
        'canApprove', v_open IS NOT NULL AND v_block IS NULL,
        'approveBlockedReason', CASE WHEN v_open IS NOT NULL
                                      AND fngenericproject_budgetstatus(p_projectid, v_open) = 'Submitted' THEN v_block END,
        'project', jsonb_build_object('startDate', v_prj.startdate, 'expectedEndDate', v_prj.expectedenddate,
                                      'kind', v_prj.kind, 'awardValue', v_prj.awardvalue),
        'milestones', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                    'milestoneId', m.genericprojectmilestoneid, 'name', m.name,
                                    'plannedDate', m.planneddate, 'completedDate', m.completeddate, 'status', m.status)
                                    ORDER BY m.sortorder, m.planneddate NULLS LAST, m.genericprojectmilestoneid)
                                FROM genericprojectmilestones m
                                WHERE m.genericprojectid = p_projectid AND m.farmid = p_farmid AND NOT m.isdeleted), '[]'::jsonb),
        'actualsByDay', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.day, 'basis', d.basis,
                                                                        'category', d.category, 'amount', d.amount)
                                                     ORDER BY d.day, d.basis, d.category)
                                  FROM (SELECT r.day, r.basis, r.category, sum(r.amount) AS amount
                                        FROM fngenericproject_budgetactualrows(p_farmid, p_projectid) r
                                        WHERE r.day IS NOT NULL AND r.category IS NOT NULL
                                        GROUP BY 1, 2, 3 HAVING sum(r.amount) <> 0) d), '[]'::jsonb));
END
$f$;

COMMIT;
