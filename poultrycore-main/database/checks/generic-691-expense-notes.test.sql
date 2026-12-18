-- Checks for 691_Enock_GenericExpenseNotesUnlimited. Runs inside the apply
-- script's BEGIN ... ROLLBACK, so the test write below never persists. Never run bare.
DO $$
DECLARE
    v_type text;
    v_id   integer;
    v_len  integer;
BEGIN
    SELECT data_type INTO v_type FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'genericexpenses' AND column_name = 'notes';
    IF v_type <> 'text' THEN RAISE EXCEPTION 'FAIL type: notes is %', v_type; END IF;
    RAISE NOTICE 'ok notes is text';

    SELECT genericexpenseid INTO v_id FROM genericexpenses
    WHERE COALESCE(isdeleted, false) = false AND status = 'Draft' AND sourcetype IS NULL
    ORDER BY genericexpenseid DESC LIMIT 1;
    IF v_id IS NULL THEN RAISE NOTICE 'ok (no draft expense to test)'; RAISE NOTICE 'generic 691: all checks passed'; RETURN; END IF;

    UPDATE genericexpenses SET notes = repeat('long note ', 2000) WHERE genericexpenseid = v_id;
    SELECT length(notes) INTO v_len FROM genericexpenses WHERE genericexpenseid = v_id;
    IF v_len <> 20000 THEN RAISE EXCEPTION 'FAIL long note: stored % chars', v_len; END IF;
    RAISE NOTICE 'ok 20000-char note stored on expense %', v_id;

    RAISE NOTICE 'generic 691: all checks passed';
END $$;
