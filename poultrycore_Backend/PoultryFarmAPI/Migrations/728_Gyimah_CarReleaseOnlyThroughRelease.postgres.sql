-- 728 (Phase 4 follow-up): a car leaves the yard only through spgenericcar_release (725), which checks the
-- release rules: fully paid (when required), approval (when required), required documents, and an
-- override reason from someone allowed to override. The older 553 sale update could still set a
-- delivered date directly ("Hand over the car"), skipping those rules. It now refuses a first delivered
-- date; editing other sale details, and correcting an existing delivered date, still work.
-- Idempotent: the guard is added once, anchored on the line that loads the sale.

DO $o$
DECLARE v text; v_anchor text := E'    IF NOT FOUND THEN RAISE EXCEPTION ''Car sale % was not found.'', p_id; END IF;\n';
BEGIN
    v := replace(pg_get_functiondef('public.spgenericcar_sale_update(text, integer, jsonb, text)'::regprocedure), E'\r', '');
    IF position('728: release only' IN v) > 0 THEN RETURN; END IF;
    IF position(v_anchor IN v) = 0 THEN RAISE EXCEPTION '728: anchor not found in spgenericcar_sale_update'; END IF;
    v := replace(v, v_anchor, v_anchor || $g$
    -- 728: release only through spgenericcar_release, which checks the release rules
    IF d ? 'deliveredDate' AND NULLIF(d->>'deliveredDate', '') IS NOT NULL AND cs.delivereddate IS NULL THEN
        RAISE EXCEPTION 'CarRelease: Hand the car over with Release on its Sale tab, so payment, approval and documents are checked.' USING ERRCODE = 'P0001';
    END IF;
$g$);
    EXECUTE v;
END
$o$;
