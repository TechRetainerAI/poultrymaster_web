-- 740: The Generic sales list says how many receipts / pictures each sale has (697), so the table can link to them.
-- spgenericsale_getall gets one more column at the end: receiptcount. Needs 697. Idempotent.
DO $m$
DECLARE v text;
    o1 text := 'correctedbysaleid integer)';
    o2 text := 'THEN fngenericsale_correctedby(s.farmid, s.genericsaleid) END';
BEGIN
    IF to_regclass('public.genericsalereceipts') IS NULL THEN RAISE EXCEPTION '740: apply 697 first'; END IF;
    SELECT replace(pg_get_functiondef('public.spgenericsale_getall(text,text)'::regprocedure), E'\r', '') INTO v;
    IF position('receiptcount' IN v) > 0 THEN RETURN; END IF;
    IF position(o1 IN v) = 0 OR position(o2 IN v) = 0 THEN RAISE EXCEPTION '740: spgenericsale_getall is not the expected one'; END IF;
    v := replace(v, o1, 'correctedbysaleid integer, receiptcount integer)');
    v := replace(v, o2, o2 || E',\n           (SELECT count(*)::integer FROM genericsalereceipts r WHERE r.farmid = s.farmid AND r.genericsaleid = s.genericsaleid)   -- 740');
    DROP FUNCTION public.spgenericsale_getall(text, text);   -- the result columns change
    EXECUTE v;
END $m$;
