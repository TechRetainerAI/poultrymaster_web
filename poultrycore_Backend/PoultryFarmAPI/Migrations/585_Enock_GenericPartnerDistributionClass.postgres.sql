-- =============================================================================
-- 585_Enock_GenericPartnerDistributionClass.postgres.sql
--
-- Partnership & Capital: Interim / Final on a distribution run, 2026-12-07.
-- Needs 580. 580 enforces it (a Final run needs a settled financial review of
-- its scope, checked when it is approved; each payment carries the class);
-- this sets it. Only while the run is a Draft: once approved it is part of
-- what was declared. Idempotent.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.spgenericpartner_setdistributionclass(p_farmid text, p_id integer, p_class text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE d genericpartnerdistributions; v_class text := initcap(btrim(COALESCE(p_class, '')));
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO d FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Distribution not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_class NOT IN ('Interim', 'Final') THEN RAISE EXCEPTION 'Choose Interim or Final.' USING ERRCODE = 'P0001'; END IF;
    IF d.status <> 'Draft' THEN
        RAISE EXCEPTION 'Distribution % is %; Interim / Final can only be changed on a draft.', d.distributionnumber, lower(d.status) USING ERRCODE = 'P0001';
    END IF;
    IF d.classification IS NOT DISTINCT FROM v_class THEN RETURN; END IF;
    UPDATE genericpartnerdistributions SET classification = v_class WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionClassified', 'Distribution', p_id, NULL, d.genericprojectid,
        jsonb_build_object('classification', d.classification), jsonb_build_object('classification', v_class), NULL, p_by);
END $$;

COMMIT;
