-- =============================================================================
-- Checks for 656 + 658: Transaction Impact Explorer, Poultry adapter.
-- Read-only: runs inside the apply script's BEGIN ... ROLLBACK, and every
-- function it calls is STABLE (cannot write). Safe to run bare as well.
--
-- On every Poultry company, for up to 15 records of every type:
--   1  every record the search returns has exactly one header (no 404s)
--   2  no effect is listed twice
--   3  a posted sale's direct revenue = its total
--   4  a posted cash customer payment's direct cash in = its amount, and it
--      posts NO revenue
--   5  owner money and loans post no revenue and no expense
--   6  a transfer's two legs net to zero
--   7  a Draft feed usage / medication / internal use / payroll has projected
--      rows and no direct money rows
--   8  cross-company: another company's id answers nothing
--   9  later payments are 'related', never 'direct'
--  10  a sale's direct receivable = what is still unpaid on it (the payment
--      taken at the sale is not subtracted a second time)
--  11  cost-only records and payroll carry no header amount (the header is not
--      filtered by sensitivity)
--  12  a sale never shows a COGS figure (Poultry charges none per sale)
-- =============================================================================

DO $$
DECLARE
    c        record;
    t        record;
    s        record;
    fx       public.ti_effect[];
    n        int;
    v        numeric;
    v2       numeric;
    checked  int := 0;
    other    text;
BEGIN
    FOR c IN SELECT f.farmid FROM farms f WHERE f.type = 'Poultry' LOOP
        SELECT f.farmid INTO other FROM farms f WHERE f.type = 'Poultry' AND f.farmid <> c.farmid LIMIT 1;

        FOR t IN SELECT * FROM public.fnti_poultry_types() LOOP
            FOR s IN SELECT * FROM public.fnti_poultry_search(c.farmid, NULL, ARRAY[t.type], NULL, NULL, NULL, 15, 0) LOOP
                checked := checked + 1;
                SELECT array_agg(e) INTO fx FROM public.fnti_poultry_impact(c.farmid, s.type, s.id, NULL) e;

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
                    SELECT count(*) INTO n FROM public.fnti_poultry_impact(other, s.type, s.id, NULL) e WHERE e.kind = 'header'
                      AND NOT EXISTS (SELECT 1 FROM public.fnti_poultry_search(other, NULL, ARRAY[s.type], NULL, NULL, NULL, 100000, 0) o WHERE o.id = s.id);
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 8: % % % is visible from company %', c.farmid, s.type, s.id, other; END IF;
                END IF;

                -- 3, 10, 12
                IF s.type = 'sale' AND s.status = 'Posted' THEN
                    SELECT COALESCE(SUM(e.amount), 0) INTO v FROM unnest(fx) e WHERE e.kind = 'direct' AND e.effect = 'revenue';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 3: sale % revenue % <> total %', s.id, v, s.amount; END IF;

                    SELECT COALESCE(SUM(CASE e.direction WHEN 'increase' THEN e.amount ELSE -e.amount END), 0) INTO v
                    FROM   unnest(fx) e WHERE e.kind = 'direct' AND e.effect = 'position:CustomerReceivable';
                    -- What was owed right after the sale: total less the payments
                    -- taken with it (same day, at the sale). NOT today's unpaid
                    -- part, which is what 290's own sale receivable uses.
                    SELECT GREATEST(sa.totalamount - COALESCE((
                               SELECT SUM(p.amount) FROM poultrypayments p
                               WHERE  p.saleid = sa.saleid AND p.paymentdate::date = sa.saledate::date
                                 AND  COALESCE(p.sourcetype, 'SaleEntry') = 'SaleEntry'
                                 AND  COALESCE(p.status, 'Posted') IN ('Posted', 'Reversed')), 0), 0)
                           * CASE WHEN COALESCE(sa.paid, FALSE) AND NOT EXISTS (SELECT 1 FROM poultrypayments p WHERE p.saleid = sa.saleid)
                                  THEN 0 ELSE 1 END
                    INTO   v2 FROM sale sa WHERE sa.saleid = s.id::int;
                    v := v + COALESCE((SELECT SUM(CASE e.direction WHEN 'decrease' THEN e.amount ELSE -e.amount END)
                                       FROM unnest(fx) e WHERE e.kind = 'direct' AND e.effect = 'position:CustomerReceivable'
                                         AND e.sourcetype = 'customer-payment'), 0);   -- at-sale payment legs net out
                    IF abs(v - v2) > 0.01 THEN RAISE EXCEPTION 'FAIL 10: sale % receivable at the sale % <> total less paid with it %', s.id, v, v2; END IF;

                    SELECT count(*) INTO n FROM unnest(fx) e WHERE e.effect = 'cogs' AND e.amount IS NOT NULL;
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 12: sale % shows a COGS figure', s.id; END IF;
                END IF;

                -- 4
                IF s.type = 'customer-payment' AND s.status = 'Posted'
                   AND NOT EXISTS (SELECT 1 FROM poultrypayments p
                                   WHERE (p.paymentgroupid::text = s.id OR p.poultrypaymentid::text = s.id)
                                     AND (p.sourcetype IN ('OpeningCredit', 'CreditNote') OR p.debtid IS NOT NULL)) THEN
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
                IF s.type IN ('feed-usage', 'medication', 'internal-use', 'payroll', 'feed-production') AND s.status = 'Draft' THEN
                    SELECT count(*) FILTER (WHERE e.kind = 'direct' AND e.section = 'financial' AND e.amount IS NOT NULL),
                           count(*) FILTER (WHERE e.kind = 'projected') INTO n, v
                    FROM   unnest(fx) e;
                    IF n > 0 OR v = 0 THEN RAISE EXCEPTION 'FAIL 7: draft % % direct=% projected=%', s.type, s.id, n, v; END IF;
                END IF;

                -- 11
                IF s.type IN ('production-record', 'feed-usage', 'medication', 'internal-use', 'feed-production', 'payroll') THEN
                    SELECT count(*) INTO n FROM unnest(fx) e WHERE e.kind = 'header' AND e.amount IS NOT NULL;
                    IF n > 0 OR s.amount IS NOT NULL THEN RAISE EXCEPTION 'FAIL 11: % % exposes a header/search amount', s.type, s.id; END IF;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'ok transaction impact poultry: % records explained', checked;
    RAISE NOTICE 'transaction impact poultry: all checks passed';
END $$;
