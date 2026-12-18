-- =============================================================================
-- Checks for 659: Transaction Impact Explorer, Generic adapter.
-- Read-only: runs inside the apply script's BEGIN ... ROLLBACK, and every
-- function it calls is STABLE (cannot write). Safe to run bare as well.
--
-- On every Generic company, for up to 30 records of every type:
--   1  every record the search returns has exactly one header (no 404s)
--   2  no effect is listed twice (duplicate source links collapse)
--   3  an approved sale's direct revenue = its total (what FA / P&L count)
--   4  a customer payment's direct cash in = its amount, and it posts NO revenue
--   5  owner money and loans post no revenue and no expense
--   6  a transfer's two legs net to zero
--   7  a pending (Draft/Submitted) expense, sale or purchase has projected
--      rows and no direct money rows
--   8  cross-company: another company's id answers nothing
--   9  later payments are 'related', never 'direct'
--  10  a purchase's mirror expense shows no direct expense or cash (the
--      purchase carries it: never counted twice)
--  11  a supplier payment posts no expense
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
    fx       public.ti_effect[];
BEGIN
    FOR c IN SELECT f.farmid FROM farms f WHERE f.type = 'Generic' LOOP
        SELECT f.farmid INTO other FROM farms f WHERE f.type = 'Generic' AND f.farmid <> c.farmid LIMIT 1;

        FOR t IN SELECT * FROM public.fnti_generic_types() LOOP
            FOR s IN SELECT * FROM public.fnti_generic_search(c.farmid, NULL, ARRAY[t.type], NULL, NULL, NULL, 30, 0) LOOP
                checked := checked + 1;
                SELECT array_agg(e) INTO fx FROM public.fnti_generic_impact(c.farmid, s.type, s.id, NULL) e;

                -- 1
                SELECT count(*) INTO n FROM unnest(fx) e WHERE e.kind = 'header';
                IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1: % % % has % headers', c.farmid, s.type, s.id, n; END IF;

                -- 2
                SELECT count(*) INTO n FROM (
                    SELECT e.kind, e.effect, e.label, e.amount, e.quantity, e.direction, e.sourcetype, e.sourceid, e.effectivedate::date
                    FROM   unnest(fx) e
                    WHERE  e.kind IN ('direct', 'related', 'projected')
                    GROUP  BY 1, 2, 3, 4, 5, 6, 7, 8, 9 HAVING count(*) > 1) d;
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 2: % % % lists % effect(s) twice', c.farmid, s.type, s.id, n; END IF;

                -- 9
                SELECT count(*) INTO n FROM unnest(fx) e WHERE e.kind = 'direct' AND e.relationship = 'later';
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 9: % % % shows a later event as direct', c.farmid, s.type, s.id; END IF;

                -- 8
                IF other IS NOT NULL THEN
                    SELECT count(*) INTO n FROM public.fnti_generic_impact(other, s.type, s.id, NULL) e WHERE e.kind = 'header'
                      AND NOT EXISTS (SELECT 1 FROM public.fnti_generic_search(other, NULL, ARRAY[s.type], NULL, NULL, NULL, 100000, 0) o WHERE o.id = s.id);
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 8: % % % is visible from company %', c.farmid, s.type, s.id, other; END IF;
                END IF;

                -- 3
                IF s.type = 'sale' AND s.status = 'Approved' THEN
                    SELECT COALESCE(SUM(e.amount), 0) INTO v FROM unnest(fx) e WHERE e.kind = 'direct' AND e.effect = 'revenue';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 3: sale % revenue % <> total %', s.id, v, s.amount; END IF;
                END IF;

                -- 4
                IF s.type = 'customer-payment' AND s.amount > 0 THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'cash_in'), 0),
                           COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'revenue'), 0)
                    INTO   v, v2
                    FROM   unnest(fx) e WHERE e.kind = 'direct';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 4: payment % cash in % <> amount %', s.id, v, s.amount; END IF;
                    IF v2 <> 0 THEN RAISE EXCEPTION 'FAIL 4: payment % posts revenue %', s.id, v2; END IF;
                END IF;

                -- 5
                IF s.type IN ('owner-money', 'loan') THEN
                    SELECT count(*) INTO n FROM unnest(fx) e WHERE e.kind = 'direct' AND e.effect IN ('revenue', 'expense', 'cogs');
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 5: % % shows revenue or expense', s.type, s.id; END IF;
                END IF;

                -- 6
                IF s.type = 'cash-transfer' THEN
                    SELECT COALESCE(SUM(CASE e.direction WHEN 'increase' THEN e.amount ELSE -e.amount END), 0) INTO v
                    FROM   unnest(fx) e WHERE e.kind IN ('direct', 'projected') AND e.effect IN ('transfer_in', 'transfer_out');
                    IF v <> 0 THEN RAISE EXCEPTION 'FAIL 6: transfer % legs net to %', s.id, v; END IF;
                END IF;

                -- 7
                IF s.type IN ('expense', 'sale', 'purchase') AND s.status IN ('Draft', 'Submitted') THEN
                    SELECT count(*) FILTER (WHERE e.kind = 'direct' AND e.section = 'financial' AND e.effect NOT LIKE 'no\_%'),
                           count(*) FILTER (WHERE e.kind = 'projected')
                    INTO   n, v
                    FROM   unnest(fx) e;
                    IF n > 0 OR v = 0 THEN RAISE EXCEPTION 'FAIL 7: pending % % direct=% projected=%', s.type, s.id, n, v; END IF;
                END IF;

                -- 10
                IF s.type = 'expense' AND public.fngenericpurchase_ismirrorexpense(s.id::int) THEN
                    SELECT count(*) INTO n FROM unnest(fx) e
                    WHERE  e.kind = 'direct' AND e.effect IN ('expense', 'cogs', 'cash_out', 'cash_in');
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 10: mirror expense % is counted again', s.id; END IF;
                END IF;

                -- 11
                IF s.type = 'supplier-payment' THEN
                    SELECT count(*) INTO n FROM unnest(fx) e WHERE e.kind = 'direct' AND e.effect IN ('expense', 'cogs', 'revenue');
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 11: supplier payment % posts profit', s.id; END IF;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'ok transaction impact generic: % records explained', checked;
    RAISE NOTICE 'transaction impact generic: all checks passed';
END $$;
