-- 614 check: every expense made by a purchase resolves to its purchase, and its
-- lines' "expensed" parts add up to the expense amount. Read-only; rolled back.
BEGIN;
DO $c$
DECLARE n int; bad int; unresolved int; other int;
BEGIN
    SELECT count(*),
           count(*) FILTER (WHERE abs(e.amount - (SELECT COALESCE(sum((l->>'expensed')::numeric), 0)
                                                  FROM jsonb_array_elements(fngenericexpense_purchaseproducts(e.farmid, e.genericexpenseid)->'lines') l)) > 0.05),
           count(*) FILTER (WHERE fngenericexpense_purchaseproducts(e.farmid, e.genericexpenseid) IS NULL)
    INTO n, bad, unresolved
    FROM genericexpenses e WHERE e.sourcetype = 'Purchase';
    IF unresolved > 0 THEN RAISE EXCEPTION 'FAIL 1: % purchase expense(s) do not resolve to a purchase', unresolved; END IF;
    IF bad > 0 THEN
        RAISE EXCEPTION 'FAIL 2: % purchase expense(s) whose lines do not add up to the amount: %', bad,
            (SELECT jsonb_agg(jsonb_build_object('expense', e.genericexpenseid, 'amount', e.amount,
                     'purchase', (SELECT to_jsonb(pu) - 'notes' FROM genericpurchases pu WHERE pu.genericpurchaseid = e.sourceid),
                     'products', fngenericexpense_purchaseproducts(e.farmid, e.genericexpenseid)))
             FROM genericexpenses e WHERE e.sourcetype = 'Purchase'
               AND abs(e.amount - (SELECT COALESCE(sum((l->>'expensed')::numeric), 0)
                                   FROM jsonb_array_elements(fngenericexpense_purchaseproducts(e.farmid, e.genericexpenseid)->'lines') l)) > 0.05);
    END IF;
    RAISE NOTICE 'ok 1/2 % purchase expenses resolve and add up', n;

    SELECT count(*) INTO other FROM genericexpenses e
    WHERE e.sourcetype IS DISTINCT FROM 'Purchase' AND fngenericexpense_purchaseproducts(e.farmid, e.genericexpenseid) IS NOT NULL;
    IF other > 0 THEN RAISE EXCEPTION 'FAIL 3: % expense(s) not made by a purchase returned products', other; END IF;
    IF EXISTS (SELECT 1 FROM genericexpenses e WHERE e.sourcetype = 'Purchase'
               AND fngenericexpense_purchaseproducts(e.farmid || 'x', e.genericexpenseid) IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL 4: another company can read an expense''s purchase';
    END IF;
    RAISE NOTICE 'ok 3/4 other expenses and other companies get nothing';
    RAISE NOTICE 'generic 614: all checks passed';
END $c$;
ROLLBACK;
