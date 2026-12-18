-- =============================================================================
-- 686_Enock_GenericExpenseReceipts
--
-- Generic expenses: any number of receipts per expense (it was one, in
-- genericexpenses.receipturl).
--
--   * genericexpensereceipts: one row per receipt file. The files themselves
--     stay where the app already puts them (/receipt-uploads/{farmId}/...).
--   * Backfill: every expense that has a receipturl gets it as its first row.
--   * spgenericexpense_getreceipts(farm, expense) -> jsonb array.
--   * spgenericexpense_setreceipts(farm, expense, receipts jsonb, by) replaces
--     the expense's set (order = the array order) and returns the new list.
--
-- A receipt is evidence only: it moves no money, stock or ledger. So it can be
-- attached at ANY status (draft, approved, reversed, made by a purchase).
-- genericexpenses.receipturl is kept equal to the FIRST receipt, so every
-- reader that already shows "the receipt" keeps working unchanged. That write
-- touches no guarded column; the reversed-expense lock is passed with its own
-- system switch (generic.expense_system, transaction-local) for that one
-- column, and the purchase-mirror lock already allows non-money changes.
--
-- Idempotent.
-- =============================================================================

CREATE TABLE IF NOT EXISTS public.genericexpensereceipts (
    genericexpensereceiptid serial PRIMARY KEY,
    farmid           varchar(450) NOT NULL,
    genericexpenseid integer      NOT NULL REFERENCES public.genericexpenses (genericexpenseid) ON DELETE CASCADE,
    receipturl       varchar(500) NOT NULL,
    filename         varchar(260),
    sortorder        integer      NOT NULL DEFAULT 0,
    createdby        text,
    createdat        timestamp    NOT NULL DEFAULT (now() AT TIME ZONE 'UTC')
);

CREATE INDEX IF NOT EXISTS ix_genericexpensereceipts_expense
    ON public.genericexpensereceipts (farmid, genericexpenseid, sortorder);
CREATE UNIQUE INDEX IF NOT EXISTS uq_genericexpensereceipts_expense_url
    ON public.genericexpensereceipts (genericexpenseid, receipturl);

-- Backfill the single receipt each expense already has.
INSERT INTO public.genericexpensereceipts (farmid, genericexpenseid, receipturl, sortorder, createdby, createdat)
SELECT e.farmid, e.genericexpenseid, btrim(e.receipturl), 0, e.createdby, COALESCE(e.createdat, now() AT TIME ZONE 'UTC')
FROM public.genericexpenses e
WHERE COALESCE(btrim(e.receipturl), '') <> ''
  AND NOT EXISTS (SELECT 1 FROM public.genericexpensereceipts r
                  WHERE r.genericexpenseid = e.genericexpenseid AND r.receipturl = btrim(e.receipturl));


DROP FUNCTION IF EXISTS public.spgenericexpense_getreceipts(text, integer);
CREATE FUNCTION public.spgenericexpense_getreceipts(p_farmid text, p_expenseid integer)
RETURNS jsonb
LANGUAGE sql STABLE
AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'id',        r.genericexpensereceiptid,
               'url',       r.receipturl,
               'fileName',  r.filename,
               'sortOrder', r.sortorder,
               'createdBy', r.createdby,
               'createdAt', r.createdat
           ) ORDER BY r.sortorder, r.genericexpensereceiptid), '[]'::jsonb)
    FROM public.genericexpensereceipts r
    WHERE r.farmid = p_farmid AND r.genericexpenseid = p_expenseid;
$$;


DROP FUNCTION IF EXISTS public.spgenericexpense_setreceipts(text, integer, jsonb, text);
CREATE FUNCTION public.spgenericexpense_setreceipts(p_farmid text, p_expenseid integer, p_receipts jsonb, p_by text)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_exists boolean;
    v_first  text;
    v_count  integer;
BEGIN
    SELECT true INTO v_exists FROM public.genericexpenses e
    WHERE e.genericexpenseid = p_expenseid AND e.farmid = p_farmid AND COALESCE(e.isdeleted, false) = false
    FOR UPDATE;
    IF v_exists IS NULL THEN
        RAISE EXCEPTION 'Expense #% was not found.', p_expenseid USING ERRCODE = 'P0001';
    END IF;

    IF p_receipts IS NULL OR jsonb_typeof(p_receipts) <> 'array' THEN
        RAISE EXCEPTION 'Receipts must be a list.' USING ERRCODE = 'P0001';
    END IF;

    -- The wanted set, in order, one row per distinct url.
    CREATE TEMP TABLE IF NOT EXISTS _ger_want (url text, filename text, ord integer) ON COMMIT DROP;
    TRUNCATE _ger_want;
    INSERT INTO _ger_want (url, filename, ord)
    SELECT DISTINCT ON (btrim(x.value->>'url'))
           btrim(x.value->>'url'), NULLIF(btrim(COALESCE(x.value->>'fileName', '')), ''), x.ordinality::integer
    FROM jsonb_array_elements(p_receipts) WITH ORDINALITY AS x(value, ordinality)
    WHERE COALESCE(btrim(x.value->>'url'), '') <> ''
    ORDER BY btrim(x.value->>'url'), x.ordinality;

    SELECT count(*) INTO v_count FROM _ger_want WHERE length(url) > 500;
    IF v_count > 0 THEN
        RAISE EXCEPTION 'A receipt path is too long (500 characters at most).' USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM public.genericexpensereceipts r
    WHERE r.genericexpenseid = p_expenseid AND r.farmid = p_farmid
      AND NOT EXISTS (SELECT 1 FROM _ger_want w WHERE w.url = r.receipturl);

    UPDATE public.genericexpensereceipts r
       SET sortorder = w.ord,
           filename  = COALESCE(w.filename, r.filename)
      FROM _ger_want w
     WHERE r.genericexpenseid = p_expenseid AND r.farmid = p_farmid AND r.receipturl = w.url;

    INSERT INTO public.genericexpensereceipts (farmid, genericexpenseid, receipturl, filename, sortorder, createdby)
    SELECT p_farmid, p_expenseid, left(w.url, 500), left(w.filename, 260), w.ord, p_by
    FROM _ger_want w
    WHERE NOT EXISTS (SELECT 1 FROM public.genericexpensereceipts r
                      WHERE r.genericexpenseid = p_expenseid AND r.receipturl = w.url);

    -- Keep the legacy single-receipt column = the first receipt.
    SELECT w.url INTO v_first FROM _ger_want w ORDER BY w.ord LIMIT 1;
    IF EXISTS (SELECT 1 FROM public.genericexpenses e
               WHERE e.genericexpenseid = p_expenseid AND e.receipturl IS DISTINCT FROM v_first) THEN
        PERFORM set_config('generic.expense_system', 'on', true);
        UPDATE public.genericexpenses SET receipturl = v_first WHERE genericexpenseid = p_expenseid;
        PERFORM set_config('generic.expense_system', '', true);
    END IF;

    RETURN public.spgenericexpense_getreceipts(p_farmid, p_expenseid);
END $$;
