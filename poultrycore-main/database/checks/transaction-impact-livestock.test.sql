-- =============================================================================
-- Checks for 662: Transaction Impact Explorer, Livestock adapter.
-- Read-only: runs inside the apply script's BEGIN ... ROLLBACK, and every
-- function it calls is STABLE (cannot write). Safe to run bare as well.
--
-- On every Livestock company, for up to 40 records of every type:
--   1  every record the search returns has exactly one header (no 404s)
--   2  no effect is listed twice
--   3  a sale's direct revenue = SUM(line totals) and its cost of goods sold =
--      SUM(line costs), exactly as Financial Activity / P&L count them
--   4  a posted cash customer/supplier payment's direct cash = its amount
--   5  owner money posts no revenue, expense or cogs; a loan no revenue
--   6  a transfer's two legs net to zero
--   7  a draft internal use has projected rows and no direct rows
--   8  cross-company: another company's id answers nothing
--   9  later payments are 'related', never 'direct'
--  10  a purchase's direct expense = its Expense lines only (stock and
--      animals are not expensed on purchase)
-- =============================================================================

DO $$
DECLARE
    c        record;
    t        record;
    s        record;
    n        int;
    v        numeric;
    v2       numeric;
    checked  int := 0;
    other    text;
BEGIN
    FOR c IN SELECT f.farmid FROM farms f WHERE f.type = 'Livestock' LOOP
        SELECT f.farmid INTO other FROM farms f WHERE f.type = 'Livestock' AND f.farmid <> c.farmid LIMIT 1;

        FOR t IN SELECT * FROM public.fnti_livestock_types() LOOP
            FOR s IN SELECT * FROM public.fnti_livestock_search(c.farmid, NULL, ARRAY[t.type], NULL, NULL, NULL, 40, 0) LOOP
                checked := checked + 1;

                -- 1
                SELECT count(*) INTO n FROM public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'header';
                IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1: % % % has % headers', c.farmid, s.type, s.id, n; END IF;

                -- 2
                SELECT count(*) INTO n FROM (
                    SELECT e.kind, e.effect, e.label, e.amount, e.quantity, e.direction, e.sourcetype, e.sourceid, e.effectivedate::date
                    FROM   public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind IN ('direct', 'related', 'projected')
                    GROUP  BY 1, 2, 3, 4, 5, 6, 7, 8, 9 HAVING count(*) > 1) d;
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 2: % % % lists % effect(s) twice', c.farmid, s.type, s.id, n; END IF;

                -- 9
                SELECT count(*) INTO n FROM public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e
                WHERE  e.kind = 'direct' AND e.relationship = 'later';
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 9: % % % shows a later event as direct', c.farmid, s.type, s.id; END IF;

                -- 8
                IF other IS NOT NULL THEN
                    SELECT count(*) INTO n FROM public.fnti_livestock_impact(other, s.type, s.id, NULL) e WHERE e.kind = 'header'
                      AND NOT EXISTS (SELECT 1 FROM public.fnti_livestock_search(other, NULL, ARRAY[s.type], NULL, NULL, NULL, 1000, 0) o WHERE o.id = s.id);
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 8: % % % is visible from company %', c.farmid, s.type, s.id, other; END IF;
                END IF;

                -- 3
                IF s.type = 'sale' AND s.status = 'Posted' THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'revenue'), 0),
                           COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'cogs'), 0)
                    INTO   v, v2
                    FROM   public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> (SELECT COALESCE(SUM(l.linetotal), 0) FROM livestocksalelines l WHERE l.saleid = s.id::int) THEN
                        RAISE EXCEPTION 'FAIL 3: sale % revenue % <> its lines', s.id, v;
                    END IF;
                    IF v2 <> (SELECT ROUND(COALESCE(SUM(l.costtotal), 0), 2) FROM livestocksalelines l WHERE l.saleid = s.id::int) THEN
                        RAISE EXCEPTION 'FAIL 3: sale % cost of goods sold % <> its line costs', s.id, v2;
                    END IF;
                END IF;

                -- 4
                IF s.type IN ('customer-payment', 'supplier-payment') AND s.status = 'Posted'
                   AND EXISTS (SELECT 1 FROM livestockcashtransactions x WHERE x.farmid = c.farmid AND x.reversedat IS NULL
                               AND x.sourceid = s.id::int
                               AND x.sourcetype = CASE WHEN s.type = 'customer-payment' THEN 'CustomerPayment' ELSE 'SupplierPayment' END) THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect IN ('cash_in', 'cash_out')), 0) INTO v
                    FROM   public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 4: % % cash % <> amount %', s.type, s.id, v, s.amount; END IF;
                END IF;

                -- 5
                IF s.type IN ('owner-money', 'loan') THEN
                    SELECT count(*) INTO n FROM public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND (e.effect IN ('revenue', 'cogs') OR (s.type = 'owner-money' AND e.effect = 'expense'));
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 5: % % shows revenue or expense', s.type, s.id; END IF;
                END IF;

                -- 6
                IF s.type = 'cash-transfer' THEN
                    SELECT COALESCE(SUM(CASE e.direction WHEN 'increase' THEN e.amount ELSE -e.amount END), 0) INTO v
                    FROM   public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind IN ('direct', 'projected') AND e.effect IN ('transfer_in', 'transfer_out');
                    IF v <> 0 THEN RAISE EXCEPTION 'FAIL 6: transfer % legs net to %', s.id, v; END IF;
                END IF;

                -- 7
                IF s.type = 'internal-use' AND s.status = 'Draft' THEN
                    SELECT count(*) FILTER (WHERE e.kind = 'direct'), count(*) FILTER (WHERE e.kind = 'projected') INTO n, v
                    FROM   public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e;
                    IF n > 0 OR v = 0 THEN RAISE EXCEPTION 'FAIL 7: draft internal use % direct=% projected=%', s.id, n, v; END IF;
                END IF;

                -- 10
                IF s.type = 'purchase' AND s.status = 'Posted' THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect IN ('expense', 'cogs')), 0) INTO v
                    FROM   public.fnti_livestock_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> (SELECT COALESCE(SUM(l.linetotal), 0) FROM livestockpurchaselines l
                             WHERE l.purchaseid = s.id::int AND l.linetype = 'Expense') THEN
                        RAISE EXCEPTION 'FAIL 10: purchase % expense % <> its Expense lines', s.id, v;
                    END IF;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'ok transaction impact livestock: % records explained', checked;
    RAISE NOTICE 'transaction impact livestock: all checks passed';
END $$;
