-- 719: the one inventory-cost setting — "Defer additional costs on stock that
-- was expensed when bought". Off by default: an additional cost follows the
-- stock it is added to (expensed stock -> expensed now; deferred -> deferred).

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_settings(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'deferExtraCosts', COALESCE((SELECT s.deferextracosts FROM genericcostingsettings s WHERE s.farmid = p_farmid), false),
        'lockedDate', public.fngeneric_lockdate(p_farmid));
$f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_setsettings(p_farmid text, p_deferextracosts boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcostingsettings WHERE farmid = p_farmid) THEN
        INSERT INTO genericcostingsettings (farmid) VALUES (p_farmid);
    END IF;
    UPDATE genericcostingsettings SET deferextracosts = COALESCE(p_deferextracosts, false) WHERE farmid = p_farmid;
    RETURN public.spgenericinventorycost_settings(p_farmid);
END $f$;
