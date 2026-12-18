-- 666: Project budgets, phase 3 -- what the forecast, warnings and cash
--      runway need, and the check shown while recording a cost.
--
-- The forecast and warning rules themselves run in the web app
-- (lib/generic-projects/budget-intelligence.ts, unit tested) over figures the
-- database already gives. This adds the few figures it did not:
--
-- 1. spgenericproject_budgetoverview gains
--      milestones[].amount     -- the billing amount, read as money expected in
--      cash {balance, moneyIn, moneyOut} -- the project's own cash so far
--                                 (fngenericproject_cash: includes owner and
--                                 partner money put into the project)
--      unbudgeted[]            -- committed costs that landed in Other direct
--                                 only because their expense category names no
--                                 budget line, per category (so it can be fixed)
--      recentCommitted[]       -- each committed cost of the last 60 days, for
--                                 the "one transaction takes most of what is
--                                 left" warning
-- 2. spgenericproject_budgetcheck -- what a cost about to be recorded does to
--    its budget line. Warn only (customer decision): it never blocks, and the
--    forms save whatever it says.

BEGIN;

CREATE OR REPLACE FUNCTION public.fngenericproject_budgetlinefor(
    p_farmid text, p_kind text, p_expensecategoryid integer, p_costclass text)
RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT CASE
        WHEN p_kind = 'Purchase' THEN 'Materials'
        ELSE COALESCE(
            (SELECT c.projectbudgetcategory FROM genericexpensecategories c
              WHERE c.genericexpensecategoryid = p_expensecategoryid AND c.farmid = p_farmid),
            CASE WHEN p_costclass = 'Overhead' THEN 'Overhead' ELSE 'OtherDirect' END)
    END;
$f$;

-- p_kind: Purchase | Expense. p_excludeexpenseid: the expense being edited, so
-- its current amount is not counted twice.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetcheck(
    p_farmid text, p_projectid integer, p_kind text, p_expensecategoryid integer, p_costclass text,
    p_amount numeric, p_excludeexpenseid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_cat text; v_version integer; v_planned numeric; v_spent numeric; v_after numeric; v_label text; v_approved boolean;
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    IF p_kind NOT IN ('Purchase', 'Expense') THEN
        RAISE EXCEPTION 'Check a purchase or an expense.' USING ERRCODE = 'P0001';
    END IF;
    v_cat := fngenericproject_budgetlinefor(p_farmid, p_kind, p_expensecategoryid, p_costclass);
    v_version := COALESCE(fngenericproject_budgetapprovedversion(p_projectid), fngenericproject_budgetopenversion(p_projectid));
    v_approved := fngenericproject_budgetapprovedversion(p_projectid) IS NOT NULL;
    SELECT plannedamount INTO v_planned FROM genericprojectbudgetlines
     WHERE genericprojectid = p_projectid AND version = v_version AND category = v_cat;
    v_label := CASE v_cat WHEN 'Materials' THEN 'Materials' WHEN 'Labor' THEN 'Labour' WHEN 'OtherDirect' THEN 'Other direct costs'
                          WHEN 'Overhead' THEN 'Shared overhead' ELSE v_cat END;

    SELECT COALESCE(sum(r.amount), 0) INTO v_spent
      FROM fngenericproject_budgetactualrows(p_farmid, p_projectid) r
     WHERE r.basis = 'committed' AND r.category = v_cat
       AND NOT (r.sourcetype = 'expense' AND r.sourceid = p_excludeexpenseid);
    v_after := v_spent + COALESCE(p_amount, 0);

    RETURN jsonb_build_object(
        'category', v_cat, 'label', v_label, 'planned', v_planned, 'spent', v_spent, 'after', v_after,
        'isApproved', v_approved,
        'percentAfter', CASE WHEN COALESCE(v_planned, 0) > 0 THEN round(v_after / v_planned * 100, 1) END,
        'level', CASE WHEN v_planned IS NULL OR COALESCE(p_amount, 0) <= 0 THEN 'none'
                      WHEN v_after > v_planned THEN 'over'
                      WHEN v_planned > 0 AND v_after >= v_planned * 0.9 THEN 'near'
                      ELSE 'ok' END);
END
$f$;

-- 664's overview plus the phase 3 figures.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetoverview(p_farmid text, p_projectid integer, p_userid text)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_prj genericprojects; v_base jsonb; v_basis integer; v_open integer; v_block text; v_rows jsonb;
BEGIN
    v_prj := fngenericproject_require(p_farmid, p_projectid);
    v_base := spgenericproject_budget(p_farmid, p_projectid);
    v_basis := NULLIF(v_base->>'version', '')::int;
    v_open := fngenericproject_budgetopenversion(p_projectid);
    IF v_open IS NOT NULL THEN
        v_block := fngenericproject_budgetapproveblock(p_farmid, p_projectid, v_open, p_userid);
    END IF;

    -- The actual rows are read once and reused below.
    SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb) INTO v_rows
      FROM fngenericproject_budgetactualrows(p_farmid, p_projectid) x;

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
                                    'plannedDate', m.planneddate, 'completedDate', m.completeddate, 'status', m.status,
                                    'amount', m.amount)
                                    ORDER BY m.sortorder, m.planneddate NULLS LAST, m.genericprojectmilestoneid)
                                FROM genericprojectmilestones m
                                WHERE m.genericprojectid = p_projectid AND m.farmid = p_farmid AND NOT m.isdeleted), '[]'::jsonb),
        'actualsByDay', COALESCE((SELECT jsonb_agg(jsonb_build_object('day', d.day, 'basis', d.basis,
                                                                        'category', d.category, 'amount', d.amount)
                                                     ORDER BY d.day, d.basis, d.category)
                                  FROM (SELECT r.day, r.basis, r.category, sum(r.amount) AS amount FROM jsonb_to_recordset(v_rows) AS r(basis text, category text, day date, amount numeric, sourcetype text, sourceid integer, ref text, description text)
                                        WHERE r.day IS NOT NULL AND r.category IS NOT NULL
                                        GROUP BY 1, 2, 3 HAVING sum(r.amount) <> 0) d), '[]'::jsonb),
        'cash', (SELECT jsonb_build_object('balance', COALESCE(sum(c.amount), 0),
                                           'moneyIn', COALESCE(sum(c.amount) FILTER (WHERE c.amount > 0), 0),
                                           'moneyOut', COALESCE(-sum(c.amount) FILTER (WHERE c.amount < 0), 0))
                 FROM fngenericproject_cash(p_farmid, DATE '1900-01-01', DATE '2999-12-31') c
                 WHERE c.projectid = p_projectid),
        'unbudgeted', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('expenseCategoryId', u.cid, 'name', u.name, 'amount', u.amount, 'count', u.n)
                             ORDER BY u.amount DESC)
            FROM (SELECT c.genericexpensecategoryid AS cid, c.name, sum(r.amount) AS amount, count(*) AS n
                  FROM jsonb_to_recordset(v_rows) AS r(basis text, category text, day date, amount numeric, sourcetype text, sourceid integer, ref text, description text)
                  JOIN genericexpenses e ON r.sourcetype = 'expense' AND e.genericexpenseid = r.sourceid
                  JOIN genericexpensecategories c ON c.genericexpensecategoryid = e.genericexpensecategoryid
                  WHERE r.basis = 'committed' AND r.category = 'OtherDirect' AND c.projectbudgetcategory IS NULL
                  GROUP BY 1, 2 HAVING sum(r.amount) <> 0) u), '[]'::jsonb),
        'recentCommitted', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('day', r.day, 'category', r.category, 'amount', r.amount,
                                                'sourceType', r.sourcetype, 'sourceId', r.sourceid,
                                                'description', COALESCE(NULLIF(r.description, ''), r.ref))
                             ORDER BY r.day, r.sourceid)
            FROM jsonb_to_recordset(v_rows) AS r(basis text, category text, day date, amount numeric, sourcetype text, sourceid integer, ref text, description text)
            WHERE r.basis = 'committed' AND r.category <> 'Revenue' AND r.amount > 0
              AND r.day >= (now() at time zone 'utc')::date - 60), '[]'::jsonb));
END
$f$;

COMMIT;
