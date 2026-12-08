-- =============================================================================
-- 608_Enock_GenericProjectSales
-- Round 3 of project-aware inventory (spec Parts 11-13): a sale line sells its
-- OWN project's stock, and its cost of goods sold lands in that project.
--
--  * every stock line of a sale has one scope: its project (one project at
--    100%), or -- no project -- General company activity. A split stock line
--    is refused (add the product twice, one line per project).
--  * a project line takes only that project's stock (FIFO / LIFO / HIFO within
--    it); short -> 'ScopeShort', offer a transfer. A General line takes General
--    stock, then Unassigned history, never a project's; only when no project
--    holds the item at all does it fall back to the old provisional cost.
--  * availability is checked per product + scope over ALL lines of the sale
--    (two lines of 4 against 6 in stock fail), in base units.
--  * cost of goods sold: one non-cash 'GenericSaleCost' row per sale PER SCOPE
--    (costscopekey 'P:n' / 'G' / 'U'), from the cost the lines actually drew.
--    The old single row per sale is stamped (one scope) or superseded by the
--    per-scope rows (same company total). Project P&L reads each row's own
--    project instead of spreading cost by revenue share.
--  * revenue, discounts and tax are unchanged: revenue (total - tax) already
--    follows each line's project by line amount, so the header discount is
--    spread proportionally to the lines after their line discounts.
-- Companies without projects: nothing changes (no scope on the movement).
-- Live bodies are patched by asserted replace on LF-normalised text.
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.p608_patch(p_fn regprocedure, p_pairs text[])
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
            RAISE EXCEPTION '608 patch of %: anchor % found % times: %', p_fn, i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;

-- ---------------------------------------------------------------- movements
ALTER TABLE genericstockmovements ADD COLUMN IF NOT EXISTS consumefallback boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN genericstockmovements.consumefallback IS
    '608: a General sale line -- after General stock it may take Unassigned history, never a project''s stock.';

-- ---------------------------------------------------------------- draw
CREATE OR REPLACE FUNCTION public.fngenericcost_draw(p_m genericstockmovements, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_method text := public.fngenericcost_method(p_m.farmid, p_m.genericproductid);
    v_left   numeric := p_qty;
    v_l      genericcostlayers%ROWTYPE;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_price  numeric;
BEGIN
    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  (p_m.consumescopekind IS NULL
                OR (l.scopekind = p_m.consumescopekind AND l.genericprojectid IS NOT DISTINCT FROM p_m.consumeprojectid)
                -- 608: a General sale line may continue into Unassigned history
                OR (p_m.consumefallback AND l.scopekind = 'Unassigned'))
        ORDER  BY (p_m.consumefallback AND l.scopekind = 'Unassigned') ASC,
                  (l.acquisitiondate > p_m.movementdate) ASC,
                  CASE WHEN v_method = 'FIFO' THEN l.acquisitiondate END ASC,
                  CASE WHEN v_method = 'LIFO' THEN l.acquisitiondate END DESC,
                  CASE WHEN v_method = 'HIFO' THEN l.unitcost END DESC,
                  CASE WHEN v_method = 'LIFO' THEN l.genericcostlayerid END DESC,
                  l.genericcostlayerid ASC
        FOR UPDATE
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_l.remainingquantity);
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost
                       ELSE ROUND(v_take * v_l.unitcost, 2) END;
        v_def  := public.fngenericcost_deferredshare(v_l, v_take);
        UPDATE genericcostlayers l
        SET    remainingquantity     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost         = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END,
               deferredremainingcost = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.deferredremainingcost - v_def END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Draw', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, v_def, v_method, true);
        v_left := v_left - v_take;
    END LOOP;

    IF v_left > 0.0000005 AND p_m.consumescopekind IS NOT NULL
       AND (NOT p_m.consumefallback
            -- 608: General may run past its layers (history before costing) only
            -- while no project holds this item; otherwise it would eat project stock.
            OR EXISTS (SELECT 1 FROM genericcostlayers l
                       WHERE l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid
                         AND l.remainingquantity > 0 AND l.scopekind = 'Project')) THEN
        -- 587: a scope never borrows another scope's stock.
        RAISE EXCEPTION 'ScopeShort: % has only % of this item; % more would have to come from another project. Choose "All projects" or the scope that holds the stock, or transfer stock to it first.',
            public.fngenericscope_label(p_m.farmid, p_m.consumescopekind, p_m.consumeprojectid),
            trim(to_char(p_qty - v_left, 'FM999999990.###')), trim(to_char(v_left, 'FM999999990.###'))
            USING ERRCODE = 'P0001';
    END IF;

    IF v_left > 0.0000005 THEN
        SELECT COALESCE(p.costprice, 0) INTO v_price FROM genericproducts p
        WHERE p.genericproductid = p_m.genericproductid AND p.farmid = p_m.farmid;
        -- no layer at all: recognised at the provisional cost now, trued up by
        -- the layer that later settles it.
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Provisional', NULL, v_left, COALESCE(v_price, 0), ROUND(v_left * COALESCE(v_price, 0), 2), 0,
                ROUND(v_left * COALESCE(v_price, 0), 2), v_method, true);
    END IF;
END $function$;

-- ---------------------------------------------------------------- line scope
-- One scope per STOCK line: no project = General (fallback into Unassigned),
-- one project at 100% = that project, anything else is refused.
CREATE OR REPLACE FUNCTION public.fngenericsale_linescope(p_farmid text, p_saleid integer, p_itemid integer,
    OUT scopekind text, OUT projectid integer, OUT fallback boolean)
RETURNS record LANGUAGE plpgsql STABLE AS $$
DECLARE v_n integer; v_p integer; v_share numeric; v_desc text;
BEGIN
    fallback := false;
    IF NOT public.fngenericproject_enabled(p_farmid) THEN RETURN; END IF;   -- any scope, as before
    -- services and untracked items take no stock: their project split stays free
    IF NOT EXISTS (SELECT 1 FROM genericsaleitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid
                   WHERE i.genericsaleitemid = p_itemid AND i.itemtype = 'Product' AND p.trackinventory) THEN
        RETURN;
    END IF;
    SELECT count(*), min(a.genericprojectid), sum(a.share) INTO v_n, v_p, v_share
    FROM   genericprojectallocations a
    WHERE  a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = 'SaleLine'
      AND  a.sourceid = p_saleid AND a.sourcelineid = p_itemid;
    IF v_n = 0 THEN
        scopekind := 'General'; projectid := NULL; fallback := true;
    ELSIF v_n = 1 AND v_share >= 0.999999 THEN
        scopekind := 'Project'; projectid := v_p;
    ELSE
        SELECT COALESCE(NULLIF(i.description, ''), p.productname, 'this item') INTO v_desc
        FROM genericsaleitems i LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
        WHERE i.genericsaleitemid = p_itemid;
        RAISE EXCEPTION 'StockLineSplit: % is split between projects. A stock line sells one project''s stock: add the item once per project instead.', v_desc
            USING ERRCODE = 'P0001';
    END IF;
END $$;

-- What a scope can still give a sale (General also counts Unassigned history,
-- and layer-less stock while no project holds the item).
CREATE OR REPLACE FUNCTION public.fngenericsale_scopeavailable(p_farmid text, p_productid integer, p_kind text, p_projectid integer, p_fallback boolean)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN p_kind IS NULL THEN (SELECT currentstock FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid)
        WHEN NOT p_fallback THEN public.fngenericstock_scopeqty(p_farmid, p_productid, p_kind, p_projectid)
        WHEN EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.farmid = p_farmid AND l.genericproductid = p_productid
                       AND l.remainingquantity > 0 AND l.scopekind = 'Project')
            THEN public.fngenericstock_scopeqty(p_farmid, p_productid, 'General', NULL)
               + public.fngenericstock_scopeqty(p_farmid, p_productid, 'Unassigned', NULL)
        ELSE GREATEST((SELECT currentstock FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid), 0)
    END;
$$;

-- Final availability check over the whole sale, per product + scope, in base units.
CREATE OR REPLACE FUNCTION public.fngenericsale_scopecheck(p_farmid text, p_saleid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; v_have numeric;
BEGIN
    FOR r IN
        SELECT i.genericproductid, p.productname, COALESCE(NULLIF(p.unitofmeasure, ''), 'units') AS unit,
               s.scopekind, s.projectid, s.fallback, SUM(i.quantity * COALESCE(i.unitfactor, 1)) AS need, count(*) AS lines
        FROM   genericsaleitems i
        JOIN   genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid AND p.trackinventory
        CROSS  JOIN LATERAL public.fngenericsale_linescope(p_farmid, p_saleid, i.genericsaleitemid) s
        WHERE  i.genericsaleid = p_saleid AND i.itemtype = 'Product'
        GROUP  BY 1, 2, 3, 4, 5, 6
    LOOP
        CONTINUE WHEN r.scopekind IS NULL;
        v_have := public.fngenericsale_scopeavailable(p_farmid, r.genericproductid, r.scopekind, r.projectid, r.fallback);
        IF r.need > v_have + 0.0000005 THEN
            RAISE EXCEPTION 'ScopeShort: % has only % % of %; this sale needs % (% line%). Transfer stock to it first, or sell from the scope that holds it.',
                public.fngenericscope_label(p_farmid, r.scopekind, r.projectid),
                trim(to_char(GREATEST(v_have, 0), 'FM999999990.###')), r.unit, r.productname,
                trim(to_char(r.need, 'FM999999990.###')), r.lines, CASE WHEN r.lines = 1 THEN '' ELSE 's' END
                USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
END $$;

-- ---------------------------------------------------------------- approve
DO $$
BEGIN
    PERFORM pg_temp.p608_patch('public.spgenericsale_approve(integer, text, text)'::regprocedure, ARRAY[
        E'    -- Cash pre-flight\n',
        E'    -- 608: every stock line sells its own project''s stock (all lines together).\n    PERFORM public.fngenericsale_scopecheck(p_farmid, p_genericsaleid);\n    -- Cash pre-flight\n',
        E'        reason, createdby, approvedby, approvedat\n    )\n    SELECT p_farmid, i.genericproductid, v_saledate, ''SaleOut'',',
        E'        reason, createdby, approvedby, approvedat,\n        consumescopekind, consumeprojectid, consumefallback\n    )\n    SELECT p_farmid, i.genericproductid, v_saledate, ''SaleOut'',',
        E'           p_approvedby, p_approvedby, v_now\n    FROM   genericsaleitems i',
        E'           p_approvedby, p_approvedby, v_now,\n           sc.scopekind, sc.projectid, COALESCE(sc.fallback, false)\n    FROM   genericsaleitems i\n    CROSS  JOIN LATERAL public.fngenericsale_linescope(p_farmid, p_genericsaleid, i.genericsaleitemid) sc'
    ]);
END $$;

-- ---------------------------------------------------------------- cost of goods sold per scope
CREATE OR REPLACE FUNCTION public.fngenericcost_salescopes(p_farmid text, p_saleid integer)
RETURNS TABLE(scopekey text, scopekind text, projectid integer, amount numeric, origindate timestamp)
LANGUAGE sql STABLE AS $$
    WITH cut AS (SELECT public.fngenericcost_cutover(p_farmid) AS d),
    al AS (
        SELECT a.genericcostallocationid AS id, a.scopekind, a.genericprojectid, a.recognizedcost, om.movementdate AS origindate
        FROM   genericcostallocations a
        JOIN   genericcostallocations o ON o.genericcostallocationid = CASE WHEN a.kind = 'Settle' THEN a.settlesallocationid
                                                                            ELSE a.genericcostallocationid END
        JOIN   genericstockmovements om ON om.genericstockmovementid = o.consumermovementid
        WHERE  a.farmid = p_farmid AND a.kind IN ('Draw', 'Provisional', 'Settle')
          AND  a.referencetype = 'Sale' AND a.referenceid = p_saleid
          AND  om.movementdate::date >= (SELECT d FROM cut)
    )
    SELECT public.fngenericscope_key(COALESCE(al.scopekind, 'General'), al.genericprojectid),
           COALESCE(al.scopekind, 'General'), al.genericprojectid,
           ROUND(SUM(al.recognizedcost) - COALESCE(SUM((SELECT SUM(r.recognizedcost) FROM genericcostrestorations r
                                                         WHERE r.genericcostallocationid = al.id)), 0), 2),
           MIN(al.origindate)
    FROM al GROUP BY 1, 2, 3;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcost_syncsaleexpenses(p_farmid text, p_saleid integer, p_by text DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_s     record;
    v_e     genericexpenses%ROWTYPE;
    v_cat   integer;
    v_label text;
    v_total numeric := 0;
    v_n     integer;
    v_one   text;
    v_branch integer;
BEGIN
    IF p_saleid IS NULL THEN RETURN 0; END IF;
    v_label := public.fngenericcost_label(NULL, 'Sale', p_saleid, NULL);
    SELECT s.branchid INTO v_branch FROM genericsales s WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid;

    -- legacy unscoped row (559): stamp it when the sale drew from one scope,
    -- otherwise supersede it with one row per scope (same total).
    SELECT count(*), min(x.scopekey) INTO v_n, v_one FROM public.fngenericcost_salescopes(p_farmid, p_saleid) x WHERE x.amount <> 0;
    FOR v_e IN SELECT * FROM genericexpenses e
               WHERE e.farmid = p_farmid AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = p_saleid
                 AND e.isdeleted = FALSE AND e.costscopekey IS NULL FOR UPDATE
    LOOP
        IF v_n <= 1 AND NOT EXISTS (SELECT 1 FROM genericexpenses o WHERE o.farmid = p_farmid AND o.sourcetype = 'GenericSaleCost'
                                     AND o.sourceid = p_saleid AND o.isdeleted = FALSE AND o.costscopekey = COALESCE(v_one, 'G')) THEN
            UPDATE genericexpenses SET costscopekey = COALESCE(v_one, 'G') WHERE genericexpenseid = v_e.genericexpenseid;
        ELSE
            UPDATE genericexpenses
            SET    isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc'),
                   notes = COALESCE(notes, '') || ' [superseded by one row per project (608)]'
            WHERE  genericexpenseid = v_e.genericexpenseid;
        END IF;
    END LOOP;

    FOR v_s IN
        SELECT x.*, true AS live FROM public.fngenericcost_salescopes(p_farmid, p_saleid) x
        UNION ALL
        SELECT e.costscopekey, NULL, NULL, 0, NULL, false FROM genericexpenses e
        WHERE  e.farmid = p_farmid AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = p_saleid AND e.isdeleted = FALSE
          AND  e.costscopekey IS NOT NULL
          AND  e.costscopekey NOT IN (SELECT y.scopekey FROM public.fngenericcost_salescopes(p_farmid, p_saleid) y)
    LOOP
        v_total := v_total + v_s.amount;
        SELECT * INTO v_e FROM genericexpenses e
        WHERE  e.farmid = p_farmid AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = p_saleid AND e.isdeleted = FALSE
          AND  e.costscopekey = v_s.scopekey
        FOR UPDATE;
        IF v_e.genericexpenseid IS NOT NULL THEN
            IF v_s.amount = 0 THEN
                -- all of this scope's stock came back (reversal / return): the row goes
                UPDATE genericexpenses SET isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc'),
                       notes = COALESCE(notes, '') || ' [stock returned -- no cost left]'
                WHERE genericexpenseid = v_e.genericexpenseid;
            ELSIF v_e.amount IS DISTINCT FROM v_s.amount THEN
                UPDATE genericexpenses SET amount = v_s.amount, amountpaid = v_s.amount, updatedat = (now() at time zone 'utc')
                WHERE genericexpenseid = v_e.genericexpenseid;
            END IF;
            CONTINUE;
        END IF;
        CONTINUE WHEN v_s.amount = 0 OR NOT v_s.live;

        v_cat := public.spgenericexpensecategory_ensurenamed(p_farmid, 'Cost of Goods Sold',
                 'Automatic: cost of the stock sold or delivered (deferred inventory).');
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                     genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                     sourcetype, sourceid, amountpaid, branchid, costscopekey)
        VALUES (p_farmid, v_s.origindate, v_cat,
                left('Cost of goods sold: ' || COALESCE(v_label, 'sale') || ' -- ' || public.fngenericscope_label(p_farmid, v_s.scopekind, v_s.projectid), 500),
                v_s.amount, 'NonCash', NULL, 'Approved',
                'Non-cash: cost of deferred stock reaching the P&L, for the stock this project / scope sold. Made automatically; changes with the sale.',
                COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
                'GenericSaleCost', p_saleid, v_s.amount, v_branch, v_s.scopekey);
    END LOOP;
    RETURN v_total;
END $$;

DO $$
BEGIN
    -- route sale cost to the per-scope writer
    PERFORM pg_temp.p608_patch('public.spgenericcost_syncexpense(text, text, integer, text)'::regprocedure, ARRAY[
        E'        RETURN public.spgenericcost_synclossexpenses(p_farmid, p_sourceid, p_by);\n    END IF;\n',
        E'        RETURN public.spgenericcost_synclossexpenses(p_farmid, p_sourceid, p_by);\n    END IF;\n    -- 608: cost of goods sold is one row per project / scope of the sale.\n    IF p_sourcetype = ''GenericSaleCost'' THEN\n        RETURN public.spgenericcost_syncsaleexpenses(p_farmid, p_sourceid, p_by);\n    END IF;\n'
    ]);
    -- P&L: a scoped cost-of-goods row is its own key (its project), not the sale's revenue split
    PERFORM pg_temp.p608_patch('public.fngenericpnl_lines(text, date, date)'::regprocedure, ARRAY[
        E'           CASE e.sourcetype WHEN ''GenericSaleCost'' THEN ''Sale'' WHEN ''GenericDeliveryCost'' THEN ''General'' ELSE ''Expense'' END,\n           CASE e.sourcetype WHEN ''GenericSaleCost'' THEN e.sourceid WHEN ''GenericDeliveryCost'' THEN NULL::int ELSE e.genericexpenseid END,',
        E'           CASE WHEN e.sourcetype = ''GenericSaleCost'' AND e.costscopekey IS NULL THEN ''Sale'' WHEN e.sourcetype = ''GenericDeliveryCost'' THEN ''General'' ELSE ''Expense'' END,   -- 608\n           CASE WHEN e.sourcetype = ''GenericSaleCost'' AND e.costscopekey IS NULL THEN e.sourceid WHEN e.sourcetype = ''GenericDeliveryCost'' THEN NULL::int ELSE e.genericexpenseid END,'
    ]);
    PERFORM pg_temp.p608_patch('public.fngenericproject_keyshares(text)'::regprocedure, ARRAY[
        E'e.sourcetype IN (''GenericStockLossCost'', ''GenericStockLossCostReversal'', ''GenericStockTransferCost'', ''GenericStockTransferCostReversal'')\n          AND e.costscopekey LIKE ''P:%''',
        E'e.sourcetype IN (''GenericStockLossCost'', ''GenericStockLossCostReversal'', ''GenericStockTransferCost'', ''GenericStockTransferCostReversal'', ''GenericSaleCost'')\n          AND e.costscopekey LIKE ''P:%'''
    ]);
    PERFORM pg_temp.p608_patch('public.spgenericproject_labels(text, text, integer[])'::regprocedure, ARRAY[
        E'''GenericStockTransferCost'', ''GenericStockTransferCostReversal'')',
        E'''GenericStockTransferCost'', ''GenericStockTransferCostReversal'', ''GenericSaleCost'')'
    ]);
END $$;

-- ---------------------------------------------------------------- history
-- every approved sale with cost on or after its company's cutover: one row per scope
DO $$
DECLARE r record; v_before numeric; v_after numeric;
BEGIN
    SELECT COALESCE(SUM(amount), 0) INTO v_before FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND isdeleted = FALSE;
    FOR r IN SELECT DISTINCT farmid, sourceid FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND isdeleted = FALSE
    LOOP
        PERFORM public.spgenericcost_syncsaleexpenses(r.farmid, r.sourceid, 'migration 608');
    END LOOP;
    SELECT COALESCE(SUM(amount), 0) INTO v_after FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND isdeleted = FALSE;
    IF v_before <> v_after THEN
        RAISE EXCEPTION '608: cost of goods sold total changed while splitting by project (% -> %)', v_before, v_after;
    END IF;
    IF EXISTS (SELECT 1 FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND isdeleted = FALSE AND costscopekey IS NULL) THEN
        RAISE EXCEPTION '608: a cost of goods sold row was left without a scope';
    END IF;
END $$;

-- ---------------------------------------------------------------- labels, Financial Activity, split guard
-- Whether a sale's cost of goods sold is split by project (any row on a project).
CREATE OR REPLACE FUNCTION public.fngenericsalecost_projectsplit(p_farmid text, p_saleid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericexpenses p
                   WHERE p.farmid = p_farmid AND p.sourcetype = 'GenericSaleCost' AND p.sourceid = p_saleid
                     AND p.isdeleted = FALSE AND p.costscopekey LIKE 'P:%');
$$;

DO $$
DECLARE v_src text; v_n integer;
BEGIN
    -- Expenses page project column: a scoped cost row names its own project,
    -- not every project of the sale.
    PERFORM pg_temp.p608_patch('public.spgenericproject_labels(text, text, integer[])'::regprocedure, ARRAY[
        E'                                              WHEN ''GenericInternalUsageCost'' THEN ''InternalUsage'' END\n        WHERE p_sourcetype = ''Expense'' AND e.farmid = p_farmid AND e.sourcetype IS NOT NULL\n',
        E'                                              WHEN ''GenericInternalUsageCost'' THEN ''InternalUsage'' END\n        WHERE p_sourcetype = ''Expense'' AND e.farmid = p_farmid AND e.sourcetype IS NOT NULL\n          AND NOT (e.sourcetype = ''GenericSaleCost'' AND e.costscopekey IS NOT NULL)   -- 608\n'
    ]);

    -- Financial Activity: a sale whose cost sits on projects shows that cost as
    -- its own events (one per project); other sales keep cost on the sale's row.
    v_src := replace(pg_get_functiondef('public.fngenericfa_events(text, date, date)'::regprocedure), E'\r\n', E'\n');
    v_n := (length(v_src) - length(replace(v_src, 'CASE WHEN e.sourcetype = ''GenericSaleCost'' THEN', ''))) / length('CASE WHEN e.sourcetype = ''GenericSaleCost'' THEN');
    IF v_n <> 6 THEN RAISE EXCEPTION '608 patch of fngenericfa_events: anchor found % times (want 6)', v_n; END IF;
    v_src := replace(v_src, 'CASE WHEN e.sourcetype = ''GenericSaleCost'' THEN',
                     'CASE WHEN e.sourcetype = ''GenericSaleCost'' AND NOT public.fngenericsalecost_projectsplit(e.farmid, e.sourceid) THEN');
    EXECUTE v_src;

    -- Financial Activity project view: stock cost events follow their row's project.
    PERFORM pg_temp.p608_patch('public.spgenericproject_activityshares(text, date, date)'::regprocedure, ARRAY[
        E'                 WHEN e.sourcetype = ''Expense'' THEN ''Expense''\n',
        E'                 WHEN e.sourcetype IN (''Expense'', ''StockCost'') THEN ''Expense''   -- 608: StockCost = the expense row\n'
    ]);

    -- One scope per STOCK line (round-1 decision), for sales and purchases.
    -- Placed after the "nothing changed" return, so re-saving an old split line still works.
    PERFORM pg_temp.p608_patch('public.spgenericproject_allocate(text, text, integer, integer, jsonb, text, text)'::regprocedure, ARRAY[
        E'    PERFORM fngenericproject_assertenabled(p_farmid);\n',
        E'    PERFORM fngenericproject_assertenabled(p_farmid);\n\n    -- 608: a stock line belongs to ONE scope: one project at 100 %, or none (General).\n    IF p_sourcetype IN (''SaleLine'', ''PurchaseLine'')\n       AND (jsonb_array_length(v_new) > 1 OR (jsonb_array_length(v_new) = 1 AND v_total < 0.999999))\n       AND EXISTS (SELECT 1 FROM genericsaleitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid\n                   WHERE p_sourcetype = ''SaleLine'' AND i.genericsaleitemid = p_lineid AND i.itemtype = ''Product'' AND p.trackinventory\n                   UNION ALL\n                   SELECT 1 FROM genericpurchaseitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid\n                   WHERE p_sourcetype = ''PurchaseLine'' AND i.genericpurchaseitemid = p_lineid AND p.trackinventory) THEN\n        RAISE EXCEPTION ''StockLineSplit: %: a stock line belongs to one project or to General. Add the item once per project instead of splitting it.'', v_size.label\n            USING ERRCODE = ''P0001'';\n    END IF;\n'
    ]);
END $$;
