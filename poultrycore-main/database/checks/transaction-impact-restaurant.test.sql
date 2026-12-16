-- =============================================================================
-- Checks for 661: Transaction Impact Explorer, Restaurant adapter.
-- Read-only: runs inside the apply script's BEGIN ... ROLLBACK, and every
-- function it calls is STABLE (cannot write). Safe to run bare as well.
--
-- On every Restaurant company, for up to 40 records of every type:
--   1  every record the search returns has exactly one header (no 404s)
--   2  no effect is listed twice
--   9  later payments are 'related', never 'direct'
--   8  cross-company: another company's id answers nothing
--   3  a completed order's direct revenue = Financial Activity's Order revenue
--      = subtotal - discount + service charge + delivery fee (tax excluded)
--   4  a posted customer payment's direct cash in = its amount, no revenue
--   5  owner money, loans and staff loans post no revenue and no expense
--   6  a transfer's two legs net to zero
--   7  a draft expense / unpaid payroll has projected rows and no direct money
--  10  a paid payroll's direct expense = gross pay
--  11  an unknown type or a non-numeric id answers nothing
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
    FOR c IN SELECT f.farmid FROM farms f WHERE f.type = 'Restaurant' LOOP
        SELECT f.farmid INTO other FROM farms f WHERE f.type = 'Restaurant' AND f.farmid <> c.farmid LIMIT 1;

        -- 11
        SELECT count(*) INTO n FROM public.fnti_restaurant_impact(c.farmid, 'order', 'abc', NULL);
        IF n <> 0 THEN RAISE EXCEPTION 'FAIL 11: non-numeric id answered % rows', n; END IF;
        SELECT count(*) INTO n FROM public.fnti_restaurant_impact(c.farmid, 'no-such-type', '1', NULL);
        IF n <> 0 THEN RAISE EXCEPTION 'FAIL 11: unknown type answered % rows', n; END IF;

        FOR t IN SELECT * FROM public.fnti_restaurant_types() LOOP
            FOR s IN SELECT * FROM public.fnti_restaurant_search(c.farmid, NULL, ARRAY[t.type], NULL, NULL, NULL, 40, 0) LOOP
                checked := checked + 1;

                -- 1
                SELECT count(*) INTO n FROM public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'header';
                IF n <> 1 THEN RAISE EXCEPTION 'FAIL 1: % % % has % headers', c.farmid, s.type, s.id, n; END IF;

                -- 2
                SELECT count(*) INTO n FROM (
                    SELECT e.kind, e.effect, e.label, e.amount, e.quantity, e.direction, e.sourcetype, e.sourceid, e.effectivedate::date
                    FROM   public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind IN ('direct', 'related', 'projected')
                    GROUP  BY 1, 2, 3, 4, 5, 6, 7, 8, 9 HAVING count(*) > 1) d;
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 2: % % % lists % effect(s) twice', c.farmid, s.type, s.id, n; END IF;

                -- 9
                SELECT count(*) INTO n FROM public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                WHERE  e.kind = 'direct' AND e.relationship = 'later';
                IF n > 0 THEN RAISE EXCEPTION 'FAIL 9: % % % shows a later event as direct', c.farmid, s.type, s.id; END IF;

                -- 8
                IF other IS NOT NULL THEN
                    SELECT count(*) INTO n FROM public.fnti_restaurant_impact(other, s.type, s.id, NULL) e WHERE e.kind = 'header'
                      AND NOT EXISTS (SELECT 1 FROM public.fnti_restaurant_search(other, NULL, ARRAY[s.type], NULL, NULL, NULL, 100000, 0) o WHERE o.id = s.id);
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 8: % % % is visible from company %', c.farmid, s.type, s.id, other; END IF;
                END IF;

                -- 3
                IF s.type = 'order' AND s.status = 'Completed' THEN
                    SELECT COALESCE(SUM(CASE e.direction WHEN 'decrease' THEN -e.amount ELSE e.amount END), 0) INTO v
                    FROM   public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND e.effect = 'revenue';
                    SELECT COALESCE(o.subtotal, 0) - COALESCE(o.discountamount, 0) + COALESCE(o.servicechargeamount, 0) + COALESCE(o.deliveryfee, 0)
                    INTO   v2 FROM restaurantorders o WHERE o.orderid = s.id::int;
                    IF v <> v2 THEN RAISE EXCEPTION 'FAIL 3: order % revenue % <> %', s.id, v, v2; END IF;
                    SELECT COALESCE(SUM(f.revenue), 0) INTO v2
                    FROM   restaurantorders o, public.sprestaurantfinancialactivity_get(c.farmid, o.createdat::date, o.createdat::date) f
                    WHERE  o.orderid = s.id::int AND f.eventkey = 'Order:' || s.id;
                    IF v <> v2 THEN RAISE EXCEPTION 'FAIL 3: order % revenue % <> Financial Activity %', s.id, v, v2; END IF;
                END IF;
                IF s.type = 'order' AND s.status IN ('Cancelled', 'Refunded') THEN
                    SELECT count(*) INTO n FROM public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND e.effect = 'revenue';
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 3: % order % shows revenue', s.status, s.id; END IF;
                END IF;

                -- 4
                IF s.type = 'customer-payment' AND s.status = 'Posted'
                   AND EXISTS (SELECT 1 FROM restaurantcashtransactions x WHERE x.farmid = c.farmid
                                 AND x.sourcetype = 'CustomerPayment' AND x.sourceid = s.id::int) THEN
                    SELECT COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'cash_in'), 0),
                           COALESCE(SUM(e.amount) FILTER (WHERE e.effect = 'revenue'), 0)
                    INTO   v, v2
                    FROM   public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e WHERE e.kind = 'direct';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 4: payment % cash in % <> amount %', s.id, v, s.amount; END IF;
                    IF v2 <> 0 THEN RAISE EXCEPTION 'FAIL 4: payment % posts revenue %', s.id, v2; END IF;
                END IF;

                -- 5
                IF s.type IN ('owner-money', 'loan', 'employee-loan') THEN
                    SELECT count(*) INTO n FROM public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND e.effect IN ('revenue', 'expense', 'cogs');
                    IF n > 0 THEN RAISE EXCEPTION 'FAIL 5: % % shows revenue or expense', s.type, s.id; END IF;
                END IF;

                -- 6
                IF s.type = 'cash-transfer' THEN
                    SELECT COALESCE(SUM(CASE e.direction WHEN 'increase' THEN e.amount ELSE -e.amount END), 0) INTO v
                    FROM   public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind IN ('direct', 'projected') AND e.effect IN ('transfer_in', 'transfer_out');
                    IF v <> 0 THEN RAISE EXCEPTION 'FAIL 6: transfer % legs net to %', s.id, v; END IF;
                END IF;

                -- 7
                IF (s.type = 'expense' AND s.status IN ('Draft', 'Pending', 'Submitted'))
                   OR (s.type = 'payroll' AND s.status NOT IN ('Paid', 'Cancelled')) THEN
                    SELECT count(*) FILTER (WHERE e.kind = 'direct' AND e.effect IN ('revenue', 'expense', 'cash_in', 'cash_out')),
                           count(*) FILTER (WHERE e.kind = 'projected')
                    INTO   n, v
                    FROM   public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e;
                    IF n > 0 OR v = 0 THEN RAISE EXCEPTION 'FAIL 7: pending % % direct=% projected=%', s.type, s.id, n, v; END IF;
                END IF;

                -- 10
                IF s.type = 'payroll' AND s.status = 'Paid' THEN
                    SELECT COALESCE(SUM(e.amount), 0) INTO v FROM public.fnti_restaurant_impact(c.farmid, s.type, s.id, NULL) e
                    WHERE  e.kind = 'direct' AND e.effect = 'expense';
                    IF v <> s.amount THEN RAISE EXCEPTION 'FAIL 10: payroll % expense % <> gross %', s.id, v, s.amount; END IF;
                END IF;
            END LOOP;
        END LOOP;
    END LOOP;

    RAISE NOTICE 'ok transaction impact restaurant: % records explained', checked;
    RAISE NOTICE 'transaction impact restaurant: all checks passed';
END $$;
