-- =============================================================================
-- Checks for 573 (Inventory & Supply Purchases: product, cost recognition,
-- product filter ids, full details). Read-only over existing data. ROLLS BACK.
--  1 the list returns every live purchase, once
--  2 every purchase with lines has a recognition, ids and names aligned
--  3 an approved purchase reads its cost layer's CURRENT policy (after a 565
--    recognition adjustment), never the stale first-line override
--  4 details: one document per purchase, one line object per purchase line
-- =============================================================================
BEGIN;

DO $$
DECLARE
    f   text;
    n1  bigint; n2 bigint;
    bad int := 0;
    r   record;
    j   jsonb;
BEGIN
    FOR f IN SELECT DISTINCT farmid FROM genericpurchases LOOP
        SELECT count(*) INTO n1 FROM genericpurchases WHERE farmid = f AND isdeleted = FALSE;
        SELECT count(*), count(DISTINCT genericpurchaseid) INTO n2, bad FROM spgenericpurchase_getall(f);
        IF n1 <> n2 OR n2 <> bad THEN RAISE EXCEPTION 'FAIL 1: farm % has % purchases, list % (% distinct)', f, n1, n2, bad; END IF;
    END LOOP;
    RAISE NOTICE 'ok 1  the list returns every live purchase once';

    SELECT count(*) INTO bad
    FROM   (SELECT DISTINCT farmid FROM genericpurchases) fs
    CROSS  JOIN LATERAL spgenericpurchase_getall(fs.farmid) g
    WHERE  EXISTS (SELECT 1 FROM genericpurchaseitems i WHERE i.genericpurchaseid = g.genericpurchaseid)
       AND (g.recognitionpolicy IS NULL
            OR g.recognitionpolicy NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED', 'MIXED')
            OR cardinality(g.productids) IS DISTINCT FROM cardinality(g.productnamelist)
            OR cardinality(g.productids) <> (SELECT count(DISTINCT i.genericproductid) FROM genericpurchaseitems i
                                             WHERE i.genericpurchaseid = g.genericpurchaseid));
    IF bad > 0 THEN RAISE EXCEPTION 'FAIL 2: % purchases with lines lack a recognition or aligned product arrays', bad; END IF;
    RAISE NOTICE 'ok 2  every purchase with lines has a recognition and aligned product ids / names';

    SELECT count(*) INTO bad
    FROM   genericpurchases p
    CROSS  JOIN LATERAL spgenericpurchase_getall(p.farmid) g
    WHERE  g.genericpurchaseid = p.genericpurchaseid AND p.status = 'Approved'
       AND (SELECT count(DISTINCT COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy)) FROM genericcostlayers l
            WHERE l.purchaseid = p.genericpurchaseid AND l.sourcetype = 'PurchaseIn') = 1
       AND g.recognitionpolicy IS DISTINCT FROM
           (SELECT MIN(COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy)) FROM genericcostlayers l
            WHERE l.purchaseid = p.genericpurchaseid AND l.sourcetype = 'PurchaseIn');
    IF bad > 0 THEN RAISE EXCEPTION 'FAIL 3: % approved purchases do not read their layer policy', bad; END IF;
    RAISE NOTICE 'ok 3  approved purchases read the cost layer''s current policy';

    FOR r IN SELECT p.farmid, p.genericpurchaseid,
                    (SELECT count(*) FROM genericpurchaseitems i WHERE i.genericpurchaseid = p.genericpurchaseid) AS nlines
             FROM genericpurchases p WHERE p.isdeleted = FALSE LOOP
        j := spgenericpurchase_details(r.farmid, r.genericpurchaseid);
        IF j IS NULL OR (j->>'genericPurchaseId')::int <> r.genericpurchaseid
           OR jsonb_array_length(j->'lines') <> r.nlines THEN
            RAISE EXCEPTION 'FAIL 4: details of purchase % (lines % vs %)', r.genericpurchaseid, jsonb_array_length(j->'lines'), r.nlines;
        END IF;
    END LOOP;
    IF spgenericpurchase_details('no-such-farm', 1) IS NOT NULL THEN RAISE EXCEPTION 'FAIL 4: another farm''s purchase was returned'; END IF;
    RAISE NOTICE 'ok 4  details: one document per purchase, every line, scoped to the farm';

    RAISE NOTICE 'generic 573: all checks passed';
END $$;

ROLLBACK;
