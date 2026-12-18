-- =============================================================================
-- Checks for 656 + 660: Transaction Impact Explorer, Hotel adapter.
-- Read-only: runs inside the apply script's BEGIN ... ROLLBACK, and every
-- function it calls is STABLE (cannot write). Safe to run bare as well.
--
-- On every Hotel company, for up to 40 records of every type:
--   1  every record the search returns has exactly one header (no 404s)
--   2  no effect is listed twice
--   3  a posted guest payment: direct revenue = cash in = its amount
--      (Hotel room revenue is cash basis)
--   4  a booking posts nothing itself: no direct revenue, expense or cash
--   5  owner money and loans post no revenue and no expense
--   6  a transfer's two legs net to zero
--   7  a pending (Draft/Submitted) expense has projected rows and no direct
--      money rows
--   8  cross-company: another company's id answers nothing
--   9  later events are 'related', never 'direct'
--  10  an approved expense's direct expense = its amount; a Credit one moves
--      no cash, any other moves exactly its amount
--  11  a paid payroll run: direct expense = gross, cash out = net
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
    FOR c IN SELECT f.farmid FROM farms f WHERE f.type = 'Hotel' LOOP
        SELECT f.farmid INTO other FROM farms f WHERE f.type = 'Hotel' AND lower(f.farmid) <> lower(c.farmid) LIMIT 1;

        FOR t IN SELECT * FROM public.fnti_hotel_types() LOOP
            FOR s IN SELECT * FROM public.fnti_hotel_search(c.farmid, NULL, ARRAY[t.type], NULL, NULL, NULL, 40, 0) LOOP
                checked := checked + 1;

                -- 1
                SELECT count(*) INTO n FROM public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'header';
                IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1: % % % has % headers', c.farmid, s.type, s.id, n; END IF;

                -- 2
                SELECT count(*) INTO n FROM (
                    SELECT e.kind, e.effect, e.label, e.amount, e.quantity, e.direction, e.sourcetype, e.sourceid, e.effectivedate::date
                    FROM   public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind IN ('direct', 'related', 'projected')
                    GROUP  BY 1, 2, 3, 4, 5, 6, 7, 8, 9 HAVING count(*) > 1) d;
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 2: % % % lists % effect(s) twice', c.farmid, s.type, s.id, n; END IF;

                -- 9
                SELECT count(*) INTO n FROM public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e
                WHERE  e.kind = 'direct' AND e.relationship = 'later';
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 9: % % % shows a later event as direct', c.farmid, s.type, s.id; END IF;

                -- 8
                IF other IS NOT NULL THEN
                    SELECT count(*) INTO n FROM public.fnti_hotel_impact(other, s.type, s.id, NULL) e WHERE e.kind = 'header';
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 8: % % % is visible from company %', c.farmid, s.type, s.id, other; END IF;
                END IF;

                -- 3
                IF s.type = 'guest-payment' AND s.status = 'Posted' THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'revenue'), 0),
                           COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'cash_in'), 0)
                    INTO   v, v2
                    FROM   public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> s.amount OR v2 <> s.amount THEN
                        RAISE EXCEPTION 'FAIL 3: guest payment % revenue % cash in % <> amount %', s.id, v, v2, s.amount;
                    END IF;
                END IF;

                -- 4
                IF s.type = 'booking' THEN
                    SELECT count(*) INTO n FROM public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND e.effect IN ('revenue', 'expense', 'cogs', 'cash_in', 'cash_out');
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 4: booking % posts money directly', s.id; END IF;
                END IF;

                -- 5
                IF s.type IN ('owner-money', 'loan') THEN
                    SELECT count(*) INTO n FROM public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND e.effect IN ('revenue', 'expense', 'cogs');
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 5: % % shows revenue or expense', s.type, s.id; END IF;
                END IF;

                -- 6
                IF s.type = 'cash-transfer' THEN
                    SELECT COALESCE(SUM(CASE e.direction WHEN 'increase' THEN e.amount ELSE -e.amount END), 0) INTO v
                    FROM   public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind IN ('direct', 'projected') AND e.effect IN ('transfer_in', 'transfer_out');
                    IF v <> 0 THEN RAISE EXCEPTION 'FAIL 6: transfer % legs net to %', s.id, v; END IF;
                END IF;

                -- 7
                IF s.type = 'expense' AND s.status IN ('Draft', 'Submitted') THEN
                    SELECT count(*) FILTER (WHERE e.kind = 'direct' AND e.amount IS NOT NULL), count(*) FILTER (WHERE e.kind = 'projected')
                    INTO   n, v
                    FROM   public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e;
                    IF n > 0 OR v = 0 THEN RAISE EXCEPTION 'FAIL 7: pending expense % direct=% projected=%', s.id, n, v; END IF;
                END IF;

                -- 10
                IF s.type = 'expense' AND s.status IN ('Approved', 'Paid') THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'expense'), 0),
                           COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'cash_out'), 0)
                    INTO   v, v2
                    FROM   public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 10: expense % P&L % <> amount %', s.id, v, s.amount; END IF;
                    IF v2 <> (SELECT CASE WHEN COALESCE(btrim(he.paymentmethod), 'Cash') = 'Credit' THEN 0 ELSE he.amount END
                              FROM hotelexpenses he WHERE he.hotelexpenseid = s.id::int) THEN
                        RAISE EXCEPTION 'FAIL 10: expense % cash out % does not match its payment method', s.id, v2;
                    END IF;
                END IF;

                -- 11
                IF s.type = 'payroll' AND s.status = 'Paid' THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'expense'), 0),
                           COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'cash_out'), 0)
                    INTO   v, v2
                    FROM   public.fnti_hotel_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> (SELECT totalgrosspay FROM hotelpayrollruns WHERE hotelpayrollrunid = s.id::int)
                       OR v2 <> (SELECT totalnetpay FROM hotelpayrollruns WHERE hotelpayrollrunid = s.id::int) THEN
                        RAISE EXCEPTION 'FAIL 11: payroll % expense % cash out % do not match gross/net', s.id, v, v2;
                    END IF;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'ok transaction impact hotel: % records explained', checked;
    RAISE NOTICE 'transaction impact hotel: all checks passed';
END $$;
