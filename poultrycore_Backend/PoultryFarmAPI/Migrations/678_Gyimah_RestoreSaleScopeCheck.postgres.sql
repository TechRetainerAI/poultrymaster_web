-- =============================================================================
-- 678_Gyimah_RestoreSaleScopeCheck
--
-- Bug: a sale line set to "General company activity" was approved with no
-- General stock, and its cost of goods sold was quietly taken from a project
-- (Contract 3) that held the item.
--
-- Cause: 608 patched spgenericsale_approve so every stock line (a) is checked
-- against ITS OWN scope's stock (fngenericsale_scopecheck) and (b) stamps the
-- SaleOut movement with that scope (consumescopekind / consumeprojectid /
-- consumefallback) so the cost draw stays inside it. 609 then stamped each
-- SaleOut with its sale line (genericsaleitemid) for line returns. 630
-- (GenericTaxFinancialRecognition) DROPPED and recreated the function from an
-- older full copy, which lost all of that: approve fell back to the
-- company-wide stock check and an unscoped draw (any project's layers).
--
-- This migration:
--  1. rewrites fngenericsale_scopecheck so the refusal says which project /
--     contract DOES hold the item and tells the user to switch the line to it
--     (or transfer stock), instead of only "has only 0";
--  2. re-applies the 608 + 609 changes to the LIVE approve body (asserted text
--     replace, so 677's walk-in fix and 630's tax work are kept). Skipped when
--     the body already calls fngenericsale_scopecheck.
--
-- Only approvals from now on are affected; sales already approved keep the
-- cost they drew. Companies with projects switched off: unchanged
-- (fngenericsale_linescope returns no scope for them).
-- =============================================================================

-- ---------------------------------------------------------------- 1. clearer refusal
CREATE OR REPLACE FUNCTION public.fngenericsale_scopecheck(p_farmid text, p_saleid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record; v_have numeric; v_where text; v_elsewhere text; v_first text; v_advice text;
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
            v_where := CASE WHEN r.scopekind = 'Project'
                            THEN public.fngenericscope_label(p_farmid, r.scopekind, r.projectid)
                            ELSE 'General company activity' END;

            -- Where the item IS: every other project holding some, most first.
            SELECT string_agg(x.lbl || ' has ' || trim(to_char(x.qty, 'FM999999990.###')) || ' ' || r.unit, ', ' ORDER BY x.qty DESC, x.lbl),
                   (array_agg(x.lbl ORDER BY x.qty DESC, x.lbl))[1]
              INTO v_elsewhere, v_first
            FROM (
                SELECT COALESCE(NULLIF(pr.name, ''), 'Project #' || l.genericprojectid)
                         || CASE WHEN NULLIF(pr.projectnumber, '') IS NOT NULL THEN ' (' || pr.projectnumber || ')' ELSE '' END AS lbl,
                       SUM(l.remainingquantity) AS qty
                FROM   genericcostlayers l
                LEFT   JOIN genericprojects pr ON pr.genericprojectid = l.genericprojectid AND pr.farmid = p_farmid
                WHERE  l.farmid = p_farmid AND l.genericproductid = r.genericproductid
                  AND  l.remainingquantity > 0 AND l.scopekind = 'Project'
                  AND  l.genericprojectid IS DISTINCT FROM r.projectid
                GROUP  BY 1
            ) x;

            -- A project line may also be short while General holds some.
            IF r.scopekind = 'Project' THEN
                IF public.fngenericstock_scopeqty(p_farmid, r.genericproductid, 'General', NULL)
                 + public.fngenericstock_scopeqty(p_farmid, r.genericproductid, 'Unassigned', NULL) > 0 THEN
                    v_elsewhere := concat_ws(', ', 'General company activity has '
                        || trim(to_char(public.fngenericstock_scopeqty(p_farmid, r.genericproductid, 'General', NULL)
                                      + public.fngenericstock_scopeqty(p_farmid, r.genericproductid, 'Unassigned', NULL), 'FM999999990.###'))
                        || ' ' || r.unit, v_elsewhere);
                    v_first := COALESCE(v_first, 'General company activity');
                END IF;
            END IF;

            v_advice := CASE
                WHEN v_elsewhere IS NOT NULL THEN
                    ' ' || v_elsewhere || '. To sell from there, change this line''s project / contract to '
                    || v_first || ', or transfer stock to ' || v_where || ' first.'
                ELSE ' No project or contract holds any either: record a purchase or stock adjustment first.'
            END;

            RAISE EXCEPTION 'ScopeShort: Not enough % in %: it has % % and this sale needs % (% line%).%',
                r.productname, v_where,
                trim(to_char(GREATEST(v_have, 0), 'FM999999990.###')), r.unit,
                trim(to_char(r.need, 'FM999999990.###')), r.lines, CASE WHEN r.lines = 1 THEN '' ELSE 's' END,
                v_advice
                USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
END $$;

-- ---------------------------------------------------------------- 2. approve: restore 608 + 609
DO $$
DECLARE
    v_fn  regprocedure := 'public.spgenericsale_approve(integer, text, text)'::regprocedure;
    v_src text;
    v_pairs text[] := ARRAY[
        -- 608: check every stock line against its own scope (all lines together)
        E'    -- Cash pre-flight\n',
        E'    -- 608/678: every stock line sells its own project''s stock (all lines together).\n    PERFORM public.fngenericsale_scopecheck(p_farmid, p_genericsaleid);\n\n    -- Cash pre-flight\n',
        -- 608 + 609: the SaleOut carries the line's scope and the line itself
        E'reason, createdby, approvedby, approvedat)\n    SELECT p_farmid, i.genericproductid, v_saledate, ''SaleOut'',',
        E'reason, createdby, approvedby, approvedat,\n        consumescopekind, consumeprojectid, consumefallback, genericsaleitemid)\n    SELECT p_farmid, i.genericproductid, v_saledate, ''SaleOut'',',
        E'           p_approvedby, p_approvedby, v_now\n    FROM genericsaleitems i\n',
        E'           p_approvedby, p_approvedby, v_now,\n           sc.scopekind, sc.projectid, COALESCE(sc.fallback, false), i.genericsaleitemid\n    FROM genericsaleitems i\n    CROSS JOIN LATERAL public.fngenericsale_linescope(p_farmid, p_genericsaleid, i.genericsaleitemid) sc\n'
    ];
    i integer; v_n integer; v_old text; v_new text;
BEGIN
    v_src := replace(pg_get_functiondef(v_fn), E'\r\n', E'\n');
    IF position('fngenericsale_scopecheck' IN v_src) > 0 THEN
        RAISE NOTICE '678: spgenericsale_approve already checks sale scopes, left as is';
        RETURN;
    END IF;
    FOR i IN 1 .. array_length(v_pairs, 1) / 2 LOOP
        v_old := replace(v_pairs[2*i-1], E'\r\n', E'\n');
        v_new := replace(v_pairs[2*i], E'\r\n', E'\n');
        v_n := (length(v_src) - length(replace(v_src, v_old, ''))) / NULLIF(length(v_old), 0);
        IF v_n IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION '678 patch of spgenericsale_approve: anchor % found % times: %', i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;
