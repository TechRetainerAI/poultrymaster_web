-- 755_Enock_AdvancedCostingRepeatSaves
--
-- Advanced Flock Costing: the same save sent twice must act once.
--   * One click on "Save rule" during a network interruption reached the server
--     three times and made three versions of the rule. An active rule with exactly
--     the same details is now returned as it is, not saved again.
--   * A double click on "Close" for a month could pass the "already closed" check
--     twice and end in "That record already exists". The second one now waits for
--     the first and is told the month is already closed.
-- Two functions replaced (from 510 and 513). No table, no data and no money changed.

BEGIN;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_rulesave(p_farmid text, p_rule jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    v_id     integer;
    v_cat    text := p_rule ->> 'costCategory';
    v_method text := p_rule ->> 'method';
    v_split  jsonb := p_rule -> 'fixedSplit';
    v_sum    numeric;
    v_from   date := COALESCE(NULLIF(p_rule ->> 'effectiveFrom', '')::date, current_date);
BEGIN
    IF btrim(COALESCE(p_rule ->> 'name', '')) = '' THEN RAISE EXCEPTION 'Give the rule a name.'; END IF;
    IF v_cat NOT IN ('Labour', 'Utilities', 'Overhead', 'Veterinary', 'FeedExpense', 'Packaging', 'Depreciation') THEN
        RAISE EXCEPTION 'Choose the kind of cost this rule allocates.';
    END IF;
    IF v_method NOT IN ('BirdDays', 'WeightedBirdDays', 'FeedKg', 'TreatedBirds', 'SaleableEggs', 'StaffAssignment', 'FixedPercent') THEN
        RAISE EXCEPTION 'Choose how this rule allocates.';
    END IF;
    IF v_method = 'StaffAssignment' AND v_cat <> 'Labour' THEN RAISE EXCEPTION 'Staff assignments can only split labour.'; END IF;
    IF v_method = 'FixedPercent' THEN
        IF jsonb_typeof(v_split) <> 'array' OR jsonb_array_length(v_split) = 0 THEN RAISE EXCEPTION 'A fixed split needs at least one batch.'; END IF;
        SELECT SUM((x ->> 'pct')::numeric) INTO v_sum FROM jsonb_array_elements(v_split) x;
        IF v_sum > 100.0001 OR v_sum <= 0 THEN RAISE EXCEPTION 'The fixed split must add up to more than 0%% and no more than 100%%.'; END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_split) x
                   WHERE NOT EXISTS (SELECT 1 FROM public.mainflockbatch b WHERE b.batchid = (x ->> 'batchId')::integer AND b.farmid = p_farmid)) THEN
            RAISE EXCEPTION 'A fixed split names a batch that is not part of this company.';
        END IF;
    ELSE
        v_split := NULL;
    END IF;

    -- saves for one company and category run one at a time, so a repeat sees the first
    PERFORM pg_advisory_xact_lock(hashtext('poultryadvcost_rule'), hashtext(p_farmid || '|' || v_cat));
    SELECT r.ruleid INTO v_id
    FROM   public.poultryadvcostrules r
    WHERE  r.farmid = p_farmid AND r.costcategory = v_cat AND r.status = 'Active'
      AND  r.effectivefrom = v_from AND r.effectiveto IS NULL
      AND  r.name = btrim(p_rule ->> 'name') AND r.method = v_method
      AND  r.fixedsplit IS NOT DISTINCT FROM v_split
      AND  r.autoapply = COALESCE((p_rule ->> 'autoApply')::boolean, false)
      AND  r.notes IS NOT DISTINCT FROM NULLIF(btrim(COALESCE(p_rule ->> 'notes', '')), '')
    ORDER  BY r.ruleid DESC LIMIT 1;
    IF v_id IS NOT NULL THEN RETURN v_id; END IF;

    -- a rule for the same category from the same day replaces the active one
    UPDATE public.poultryadvcostrules
    SET    effectiveto = v_from - 1
    WHERE  farmid = p_farmid AND costcategory = v_cat AND status = 'Active'
      AND  effectivefrom < v_from AND (effectiveto IS NULL OR effectiveto >= v_from);
    UPDATE public.poultryadvcostrules
    SET    status = 'Retired', retiredby = p_by, retiredat = now() AT TIME ZONE 'utc'
    WHERE  farmid = p_farmid AND costcategory = v_cat AND status = 'Active' AND effectivefrom >= v_from;

    INSERT INTO public.poultryadvcostrules (farmid, name, costcategory, method, fixedsplit, autoapply, effectivefrom, notes, createdby, version)
    VALUES (p_farmid, btrim(p_rule ->> 'name'), v_cat, v_method, v_split, COALESCE((p_rule ->> 'autoApply')::boolean, false),
            v_from, NULLIF(btrim(COALESCE(p_rule ->> 'notes', '')), ''), p_by,
            COALESCE((SELECT MAX(version) FROM public.poultryadvcostrules WHERE farmid = p_farmid AND costcategory = v_cat), 0) + 1)
    RETURNING ruleid INTO v_id;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, afterjson)
    SELECT p_farmid, 'Rule', v_id, 'Save', p_by, to_jsonb(r) FROM public.poultryadvcostrules r WHERE r.ruleid = v_id;
    RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_closemonth(p_farmid text, p_month date, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    v_m    date := date_trunc('month', p_month)::date;
    v_end  date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
    v_id   integer;
    v_open integer;
BEGIN
    IF NOT public.fnpoultryadvcost_isenabled(p_farmid) THEN RAISE EXCEPTION 'Advanced Flock Costing is not switched on for this company.'; END IF;
    IF v_end >= public.fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'Only a month that has ended can be closed.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('poultryadvcost_close'), hashtext(p_farmid || '|' || v_m::text));
    IF public.fnpoultryadvcost_isclosed(p_farmid, v_m) THEN RAISE EXCEPTION 'That month is already closed.'; END IF;
    SELECT COUNT(*) INTO v_open FROM public.poultryadvcostdecisions d
    WHERE  d.farmid = p_farmid AND d.status = 'Suggested' AND d.sourcedate BETWEEN v_m AND v_end;
    IF v_open > 0 THEN
        RAISE EXCEPTION '% suggestion(s) for that month are still waiting for review. Approve or reject them first.', v_open;
    END IF;
    INSERT INTO public.poultryadvcostperiods (farmid, month, snapshot, closedby)
    VALUES (p_farmid, v_m, public.sppoultryadvcost_comparejson(p_farmid, v_m, v_end)
                           || jsonb_build_object('batchProfit', public.sppoultryadvcost_batchprofitjson(p_farmid, v_m, v_end)), p_by)
    RETURNING periodid INTO v_id;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby)
    VALUES (p_farmid, 'Period', v_id, 'Close', p_by);
    RETURN v_id;
END;
$function$;

COMMIT;
