-- Checks for 689_Enock_GenericExpenseReceipts. Runs inside the apply script's
-- BEGIN ... ROLLBACK, so the test rows below never persist. Never run bare.
DO $$
DECLARE
    v_farm text;
    v_id   integer;
    v_rev  integer;
    v_list jsonb;
    v_url  text;
    v_amt  numeric;
    v_st   text;
BEGIN
    -- backfill: every receipturl has its row
    IF EXISTS (SELECT 1 FROM genericexpenses e
               WHERE COALESCE(btrim(e.receipturl), '') <> ''
                 AND NOT EXISTS (SELECT 1 FROM genericexpensereceipts r WHERE r.genericexpenseid = e.genericexpenseid AND r.receipturl = btrim(e.receipturl))) THEN
        RAISE EXCEPTION 'FAIL backfill: an expense receipt has no receipts row';
    END IF;
    RAISE NOTICE 'ok backfill';

    SELECT genericexpenseid, farmid, amount, status INTO v_id, v_farm, v_amt, v_st
    FROM genericexpenses WHERE COALESCE(isdeleted, false) = false ORDER BY genericexpenseid DESC LIMIT 1;
    IF v_id IS NULL THEN RAISE NOTICE 'ok (no expenses to test)'; RAISE NOTICE 'generic 689: all checks passed'; RETURN; END IF;

    -- set three, in order
    v_list := spgenericexpense_setreceipts(v_farm, v_id,
        '[{"url":"/receipt-uploads/t/a.jpg","fileName":"a.jpg"},{"url":"/receipt-uploads/t/b.jpg"},{"url":"/receipt-uploads/t/c.jpg"},{"url":"/receipt-uploads/t/a.jpg"}]'::jsonb, 'check');
    IF jsonb_array_length(v_list) <> 3 THEN RAISE EXCEPTION 'FAIL set: expected 3 (duplicate dropped), got %', jsonb_array_length(v_list); END IF;
    IF v_list->0->>'url' <> '/receipt-uploads/t/a.jpg' THEN RAISE EXCEPTION 'FAIL order: first is %', v_list->0->>'url'; END IF;
    SELECT receipturl INTO v_url FROM genericexpenses WHERE genericexpenseid = v_id;
    IF v_url IS DISTINCT FROM '/receipt-uploads/t/a.jpg' THEN RAISE EXCEPTION 'FAIL legacy column: %', v_url; END IF;
    RAISE NOTICE 'ok set 3 + legacy column';

    -- reorder + remove one
    v_list := spgenericexpense_setreceipts(v_farm, v_id, '[{"url":"/receipt-uploads/t/c.jpg"},{"url":"/receipt-uploads/t/b.jpg"}]'::jsonb, 'check');
    IF jsonb_array_length(v_list) <> 2 OR v_list->0->>'url' <> '/receipt-uploads/t/c.jpg' THEN RAISE EXCEPTION 'FAIL reorder: %', v_list; END IF;
    SELECT receipturl INTO v_url FROM genericexpenses WHERE genericexpenseid = v_id;
    IF v_url IS DISTINCT FROM '/receipt-uploads/t/c.jpg' THEN RAISE EXCEPTION 'FAIL legacy after reorder: %', v_url; END IF;
    RAISE NOTICE 'ok reorder/remove';

    -- clear
    v_list := spgenericexpense_setreceipts(v_farm, v_id, '[]'::jsonb, 'check');
    IF jsonb_array_length(v_list) <> 0 THEN RAISE EXCEPTION 'FAIL clear'; END IF;
    SELECT receipturl INTO v_url FROM genericexpenses WHERE genericexpenseid = v_id;
    IF v_url IS NOT NULL THEN RAISE EXCEPTION 'FAIL legacy after clear: %', v_url; END IF;
    RAISE NOTICE 'ok clear';

    -- no money moved
    IF (SELECT amount FROM genericexpenses WHERE genericexpenseid = v_id) <> v_amt
       OR (SELECT status FROM genericexpenses WHERE genericexpenseid = v_id) <> v_st THEN
        RAISE EXCEPTION 'FAIL money/status changed';
    END IF;
    RAISE NOTICE 'ok money untouched';

    -- a reversed expense still accepts receipts, and stays locked otherwise
    SELECT genericexpenseid, farmid INTO v_rev, v_farm FROM genericexpenses WHERE expensereversalid IS NOT NULL LIMIT 1;
    IF v_rev IS NOT NULL THEN
        v_list := spgenericexpense_setreceipts(v_farm, v_rev, '[{"url":"/receipt-uploads/t/r.jpg"}]'::jsonb, 'check');
        IF jsonb_array_length(v_list) <> 1 THEN RAISE EXCEPTION 'FAIL reversed attach'; END IF;
        BEGIN
            UPDATE genericexpenses SET notes = COALESCE(notes, '') || 'x' WHERE genericexpenseid = v_rev;
            RAISE EXCEPTION 'FAIL reversed lock no longer holds';
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        END;
        RAISE NOTICE 'ok reversed expense: receipts yes, edits still refused';
    END IF;

    -- wrong farm is refused
    BEGIN
        PERFORM spgenericexpense_setreceipts('no-such-farm', v_id, '[]'::jsonb, 'check');
        RAISE EXCEPTION 'FAIL other farm accepted';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
    END;
    RAISE NOTICE 'ok other farm refused';

    RAISE NOTICE 'generic 689: all checks passed';
END $$;
