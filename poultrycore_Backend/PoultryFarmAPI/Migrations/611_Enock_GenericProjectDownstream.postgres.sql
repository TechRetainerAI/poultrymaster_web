-- =============================================================================
-- 611_Enock_GenericProjectDownstream
-- Round 5 of project-aware inventory (spec Parts 20-24): downstream readers.
-- What 587-610 already route through fngenericproject_pnl / keyshares (project
-- P&L, summary, compare, reconcile, partner result lines, net sharing) needs
-- nothing more. This adds:
--  * Financial Activity: items returned from a sale (609) appear, per returned
--    line, as negative sales revenue (FA revenue is the sale total incl. tax,
--    so the return is its credit incl. tax), on the line's project.
--  * spgenericproject_dashboard: a project-scoped money summary for the
--    Generic dashboard (revenue, direct and operating cost, profit, cash in /
--    out, receivables, payables, stock held), from the same sources as the
--    project pages.
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.p611_patch(p_fn regprocedure, p_pairs text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_src text; i integer; v_n integer; v_old text; v_new text;
BEGIN
    v_src := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
    -- the file may arrive with CRLF line ends (PowerShell apply script): normalise anchors too
    FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
        v_old := replace(p_pairs[2*i-1], E'\r\n', E'\n');
        v_new := replace(p_pairs[2*i], E'\r\n', E'\n');
        v_n := (length(v_src) - length(replace(v_src, v_old, ''))) / NULLIF(length(v_old), 0);
        IF v_n IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION '611 patch of %: anchor % found % times: %', p_fn, i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;

DO $$
BEGIN
    PERFORM pg_temp.p611_patch('public.fngenericfa_events(text, date, date)'::regprocedure, ARRAY[
        E'          AND  s.saledate::date BETWEEN p_from AND p_to\n        UNION ALL\n',
        E'          AND  s.saledate::date BETWEEN p_from AND p_to\n        UNION ALL\n'
        || E'        -- ---- 609 sale returns: revenue taken back, per returned line ------------\n'
        || E'        SELECT ''SaleReturn:'' || rl.salereturnlineid, r.returndate::date, r.createdat,\n'
        || E'               ''SaleReturn'', rl.salereturnlineid, ''Sales'',\n'
        || E'               public.fngenericsalereturn_reference(r.salereturnid) || '': returned from Sale #'' || s.genericsaleid\n'
        || E'                   || COALESCE('' - '' || NULLIF(btrim(c.customername), ''''), ''''),\n'
        || E'               0, 0, -rl.creditamount, 0, NULL::int, FALSE, 2, ''Sales Revenue'', c.customername, ''Posted''\n'
        || E'        FROM   genericsalereturnlines rl\n'
        || E'        JOIN   genericsalereturns r ON r.salereturnid = rl.salereturnid\n'
        || E'        JOIN   genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid\n'
        || E'        LEFT   JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid\n'
        || E'        WHERE  lower(r.farmid::text) = lower(p_farmid) AND s.status = ''Approved'' AND COALESCE(s.isdeleted, FALSE) = FALSE\n'
        || E'          AND  r.returndate::date BETWEEN p_from AND p_to AND rl.creditamount <> 0\n'
        || E'        UNION ALL\n',
        E'               WHEN ''SaleRevenue'' THEN ''Sale''\n',
        E'               WHEN ''SaleRevenue'' THEN ''Sale''\n               WHEN ''SaleReturn'' THEN ''Sale return''\n'
    ]);
    PERFORM pg_temp.p611_patch('public.spgenericproject_activityshares(text, date, date)'::regprocedure, ARRAY[
        E'                 WHEN e.sourcetype IN (''Receipt'', ''ReceiptReversal'') THEN ''CustomerPaymentCash''\n',
        E'                 WHEN e.sourcetype IN (''Receipt'', ''ReceiptReversal'') THEN ''CustomerPaymentCash''\n                 WHEN e.sourcetype = ''SaleReturn'' THEN ''SaleReturnLine''   -- 611\n'
    ]);
END $$;

-- Project dashboard: one scope's money in a period. p_projectid NULL = General
-- (what no project carries); the same sources as the project P&L and balances.
CREATE OR REPLACE FUNCTION public.spgenericproject_dashboard(p_farmid text, p_projectid integer, p_from date, p_to date)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH pnl AS (
        SELECT x.section, SUM(x.amount) AS amount
        FROM public.fngenericproject_pnl(p_farmid, p_from, p_to) x
        WHERE x.projectid IS NOT DISTINCT FROM p_projectid
        GROUP BY 1
    ), bal AS (
        SELECT b.kind, SUM(b.amount) AS amount FROM public.fngenericproject_balances(p_farmid) b
        WHERE b.projectid IS NOT DISTINCT FROM p_projectid GROUP BY 1
    ), stock AS (
        SELECT COALESCE(SUM(l.remainingcost), 0) AS value, COALESCE(SUM(l.deferredremainingcost), 0) AS deferred,
               count(DISTINCT l.genericproductid) FILTER (WHERE l.remainingquantity > 0) AS items
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.remainingquantity > 0
          AND ((p_projectid IS NULL AND l.scopekind = 'General') OR (l.scopekind = 'Project' AND l.genericprojectid = p_projectid))
    )
    SELECT jsonb_build_object(
        'projectId', p_projectid,
        'scope', public.fngenericscope_label(p_farmid, CASE WHEN p_projectid IS NULL THEN 'General' ELSE 'Project' END, p_projectid),
        'from', p_from, 'to', p_to,
        'revenue', COALESCE((SELECT amount FROM pnl WHERE section = 'revenue'), 0),
        'directCosts', COALESCE((SELECT amount FROM pnl WHERE section = 'direct'), 0),
        'operatingExpenses', COALESCE((SELECT amount FROM pnl WHERE section = 'operating'), 0),
        'netProfit', COALESCE((SELECT SUM(CASE WHEN section IN ('revenue') THEN amount
                                               WHEN section IN ('direct', 'operating') THEN -amount
                                               ELSE 0 END) FROM pnl), 0),
        'receivables', COALESCE((SELECT amount FROM bal WHERE kind = 'Receivable'), 0),
        'payables', COALESCE((SELECT amount FROM bal WHERE kind = 'Payable'), 0),
        'customerAdvances', COALESCE((SELECT amount FROM bal WHERE kind = 'CustomerAdvance'), 0),
        'supplierAdvances', COALESCE((SELECT amount FROM bal WHERE kind = 'SupplierAdvance'), 0),
        'stockValue', (SELECT value FROM stock), 'stockNotYetExpensed', (SELECT deferred FROM stock),
        'stockItems', (SELECT items FROM stock));
$$;
