-- =============================================================================
-- 697_Gyimah_GenericSaleReceipts
--
-- Generic sales: any number of receipts / pictures per sale, like expenses (689).
--
--   * genericsalereceipts: one row per file. The files stay where the app puts
--     every receipt (/receipt-uploads/{farmId}/...).
--   * spgenericsale_getreceipts(farm, sale) -> jsonb array.
--   * spgenericsale_setreceipts(farm, sale, receipts jsonb, by) replaces the
--     sale's set (order = the array order) and returns the new list.
--
-- A receipt is evidence only: it moves no money, stock or ledger, so it can be
-- attached at any status (draft, approved, reversed).
--
-- Idempotent.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.genericsalereceipts (
    genericsalereceiptid serial PRIMARY KEY,
    farmid        varchar(450) NOT NULL,
    genericsaleid integer      NOT NULL REFERENCES public.genericsales (genericsaleid) ON DELETE CASCADE,
    receipturl    varchar(500) NOT NULL,
    filename      varchar(260),
    sortorder     integer      NOT NULL DEFAULT 0,
    createdby     text,
    createdat     timestamp    NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE INDEX IF NOT EXISTS ix_genericsalereceipts_sale
    ON public.genericsalereceipts (farmid, genericsaleid, sortorder);
CREATE UNIQUE INDEX IF NOT EXISTS uq_genericsalereceipts_sale_url
    ON public.genericsalereceipts (genericsaleid, receipturl);


DROP FUNCTION IF EXISTS public.spgenericsale_getreceipts(text, integer);
CREATE FUNCTION public.spgenericsale_getreceipts(p_farmid text, p_saleid integer)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id',        r.genericsalereceiptid,
               'url',       r.receipturl,
               'fileName',  r.filename,
               'sortOrder', r.sortorder,
               'createdBy', r.createdby,
               'createdAt', r.createdat
           ) ORDER BY r.sortorder, r.genericsalereceiptid), '[]'::jsonb)
    FROM public.genericsalereceipts r
    WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid;
$$;


DROP FUNCTION IF EXISTS public.spgenericsale_setreceipts(text, integer, jsonb, text);
CREATE FUNCTION public.spgenericsale_setreceipts(p_farmid text, p_saleid integer, p_receipts jsonb, p_by text)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_exists boolean;
    v_count  integer;
BEGIN
    SELECT true INTO v_exists FROM public.genericsales s
    WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid AND COALESCE(s.isdeleted, false) = false
    FOR UPDATE;
    IF v_exists IS NULL THEN
        RAISE EXCEPTION 'Sale #% was not found.', p_saleid USING ERRCODE = 'P0001';
    END IF;

    IF p_receipts IS NULL OR jsonb_typeof(p_receipts) <> 'array' THEN
        RAISE EXCEPTION 'Receipts must be a list.' USING ERRCODE = 'P0001';
    END IF;

    -- The wanted set, in order, one row per distinct url.
    CREATE TEMP TABLE IF NOT EXISTS _gsr_want (url text, filename text, ord integer) ON COMMIT DROP;
    TRUNCATE _gsr_want;
    INSERT INTO _gsr_want (url, filename, ord)
    SELECT DISTINCT ON (btrim(x.value->>'url'))
           btrim(x.value->>'url'), NULLIF(btrim(COALESCE(x.value->>'fileName', '')), ''), x.ordinality::integer
    FROM jsonb_array_elements(p_receipts) WITH ORDINALITY AS x(value, ordinality)
    WHERE COALESCE(btrim(x.value->>'url'), '') <> ''
    ORDER BY btrim(x.value->>'url'), x.ordinality;

    SELECT count(*) INTO v_count FROM _gsr_want WHERE length(url) > 500;
    IF v_count > 0 THEN
        RAISE EXCEPTION 'A receipt path is too long (500 characters at most).' USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM public.genericsalereceipts r
    WHERE r.genericsaleid = p_saleid AND r.farmid = p_farmid
      AND NOT EXISTS (SELECT 1 FROM _gsr_want w WHERE w.url = r.receipturl);

    UPDATE public.genericsalereceipts r
       SET sortorder = w.ord,
           filename  = COALESCE(w.filename, r.filename)
      FROM _gsr_want w
     WHERE r.genericsaleid = p_saleid AND r.farmid = p_farmid AND r.receipturl = w.url;

    INSERT INTO public.genericsalereceipts (farmid, genericsaleid, receipturl, filename, sortorder, createdby)
    SELECT p_farmid, p_saleid, left(w.url, 500), left(w.filename, 260), w.ord, p_by
    FROM _gsr_want w
    WHERE NOT EXISTS (SELECT 1 FROM public.genericsalereceipts r
                      WHERE r.genericsaleid = p_saleid AND r.receipturl = w.url);

    RETURN public.spgenericsale_getreceipts(p_farmid, p_saleid);
END $$;

COMMIT;
