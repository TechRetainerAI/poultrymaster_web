-- 687_Enock_ReportDefaultPeriods checks. Runs INSIDE the apply script's dry-run
-- transaction (rolled back); never run it bare: it writes to a real company.
DO $t$
DECLARE
    v_farm text;
    r record;
    v_failed boolean;
BEGIN
    SELECT f.farmid::text INTO v_farm FROM farms f ORDER BY f.farmid LIMIT 1;
    IF v_farm IS NULL THEN RAISE EXCEPTION 'FAIL no company to test with'; END IF;

    -- 1. Additive: no company has a choice yet, so every report keeps the built-in default.
    IF EXISTS (SELECT 1 FROM farms WHERE reportsummaryperiod IS NOT NULL OR reportlistperiod IS NOT NULL) THEN
        RAISE EXCEPTION 'FAIL a company already has a report default';
    END IF;
    RAISE NOTICE 'ok 1 all companies on built-in defaults';

    -- 2. Read answers NULL/NULL for a company and for an unknown one.
    SELECT * INTO r FROM spcompany_reportdefaults(p_farmid => v_farm);
    IF r.summaryperiod IS NOT NULL OR r.listperiod IS NOT NULL THEN RAISE EXCEPTION 'FAIL read not null'; END IF;
    SELECT * INTO r FROM spcompany_reportdefaults(p_farmid => 'no-such-company');
    IF r.summaryperiod IS NOT NULL OR r.listperiod IS NOT NULL THEN RAISE EXCEPTION 'FAIL unknown company'; END IF;
    RAISE NOTICE 'ok 2 read';

    -- 3. Set, read back (case-insensitive farm id), clear with blank.
    PERFORM spcompany_setreportdefaults(p_farmid => upper(v_farm), p_summaryperiod => 'thisYear', p_listperiod => 'thisMonth', p_updatedby => 'check-687');
    SELECT * INTO r FROM spcompany_reportdefaults(p_farmid => v_farm);
    IF r.summaryperiod IS DISTINCT FROM 'thisYear' OR r.listperiod IS DISTINCT FROM 'thisMonth' THEN RAISE EXCEPTION 'FAIL set/read %', r; END IF;
    PERFORM spcompany_setreportdefaults(p_farmid => v_farm, p_summaryperiod => '  ', p_listperiod => NULL);
    SELECT * INTO r FROM spcompany_reportdefaults(p_farmid => v_farm);
    IF r.summaryperiod IS NOT NULL OR r.listperiod IS NOT NULL THEN RAISE EXCEPTION 'FAIL clear'; END IF;
    RAISE NOTICE 'ok 3 set, read, clear';

    -- 4. Refuses custom, nonsense and an unknown company.
    v_failed := false;
    BEGIN PERFORM spcompany_setreportdefaults(p_farmid => v_farm, p_summaryperiod => 'custom', p_listperiod => NULL);
    EXCEPTION WHEN raise_exception THEN v_failed := true; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL custom accepted'; END IF;
    v_failed := false;
    BEGIN PERFORM spcompany_setreportdefaults(p_farmid => v_farm, p_summaryperiod => NULL, p_listperiod => 'forever');
    EXCEPTION WHEN raise_exception THEN v_failed := true; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL nonsense accepted'; END IF;
    v_failed := false;
    BEGIN PERFORM spcompany_setreportdefaults(p_farmid => 'no-such-company', p_summaryperiod => 'allTime', p_listperiod => NULL);
    EXCEPTION WHEN raise_exception THEN v_failed := true; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL unknown company accepted'; END IF;
    v_failed := false;
    BEGIN UPDATE farms SET reportlistperiod = 'custom' WHERE farmid::text = v_farm;
    EXCEPTION WHEN check_violation THEN v_failed := true; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL check constraint missing'; END IF;
    RAISE NOTICE 'ok 4 refusals';

    RAISE NOTICE 'company 687: all checks passed';
END
$t$;
