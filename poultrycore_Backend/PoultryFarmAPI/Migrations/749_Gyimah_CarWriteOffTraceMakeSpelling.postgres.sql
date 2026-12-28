-- 749: Car dealership fixes from the tester's report on Sections 13 to 15.
--  A  The expense made by writing off a car names the car, its VIN and what happened, instead of only
--     "Stock adjustment #1084". The write-offs already made get the same wording (text only: no amount, date or status changes).
--  B  A new car takes the spelling of a make the company already uses (KIA / Kia are one make), without stray spaces.
-- No money is moved. Idempotent.

-- ============================================================ A. which car a stock loss is about
-- the write-off (727) notes its adjustment 'Write-off of <stock no.> <VIN>'
CREATE OR REPLACE FUNCTION fngenericcar_losslabel(p_farmid text, p_adjid integer) RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT 'car ' || v.stocknumber || ' ' || concat_ws(' ', v.yearmade, btrim(v.make), btrim(v.model), btrim(v.trimlevel)) || ', VIN ' || v.vin
           || COALESCE(', ' || left(a.reason, 200), '')
    FROM genericstockadjustments a
    JOIN genericcarvehicles v ON v.farmid = a.farmid AND a.notes = 'Write-off of ' || v.stocknumber || ' ' || v.vin
    WHERE a.farmid = p_farmid AND a.genericstockadjustmentid = p_adjid
    ORDER BY v.genericcarvehicleid DESC LIMIT 1;
$f$;

DO $patch$
DECLARE v text; o text := $o$    v_label := public.fngenericcost_label(NULL, 'Adjustment', p_adjid, NULL);
$o$;
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'spgenericcost_synclossexpenses';
    IF v IS NULL THEN RAISE EXCEPTION '749: spgenericcost_synclossexpenses not found'; END IF;
    IF position('fngenericcar_losslabel' IN v) = 0 THEN
        IF position(replace(o, E'\r', '') IN v) = 0 THEN RAISE EXCEPTION '749: anchor not found in spgenericcost_synclossexpenses'; END IF;
        EXECUTE replace(v, replace(o, E'\r', ''), replace(o, E'\r', '')
            || E'    v_label := COALESCE(public.fngenericcar_losslabel(p_farmid, p_adjid) || '' ('' || v_label || '')'', v_label);   -- 749: a written-off car by name\n');
    END IF;
END $patch$;

UPDATE genericexpenses e
SET    description = left((CASE WHEN e.sourcetype = 'GenericStockLossCost' THEN 'Stock lost / adjusted: ' ELSE 'Stock loss reversed: ' END)
                          || x.car || ' (' || substr(e.description, position(': ' IN e.description) + 2, greatest(position(' -- ' IN e.description) - position(': ' IN e.description) - 2, 0)) || ')'
                          || substr(e.description, position(' -- ' IN e.description)), 500)
FROM   (SELECT genericexpenseid, public.fngenericcar_losslabel(farmid, sourceid) AS car FROM genericexpenses
        WHERE sourcetype IN ('GenericStockLossCost', 'GenericStockLossCostReversal') AND NOT isdeleted) x
WHERE  x.genericexpenseid = e.genericexpenseid AND x.car IS NOT NULL
  AND  position('VIN ' IN e.description) = 0 AND position(' -- ' IN e.description) > 0;

-- ============================================================ B. one spelling per make
-- only when a car is added: correcting the spelling on a car by hand is left as typed
CREATE OR REPLACE FUNCTION fngenericcar_makespelling_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE v text;
BEGIN
    NEW.make := btrim(NEW.make); NEW.model := btrim(NEW.model); NEW.trimlevel := NULLIF(btrim(NEW.trimlevel), '');
    SELECT btrim(g.make) INTO v FROM genericcarvehicles g
    WHERE g.farmid = NEW.farmid AND NOT g.isdeleted AND lower(btrim(g.make)) = lower(NEW.make)
    GROUP BY btrim(g.make) ORDER BY count(*) DESC, min(g.genericcarvehicleid) LIMIT 1;
    NEW.make := COALESCE(v, NEW.make);
    RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_genericcar_makespelling ON genericcarvehicles;
CREATE TRIGGER trg_genericcar_makespelling BEFORE INSERT ON genericcarvehicles FOR EACH ROW EXECUTE FUNCTION fngenericcar_makespelling_trg();

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT EXECUTE ON FUNCTION fngenericcar_losslabel(text, integer), fngenericcar_makespelling_trg() TO poultryapp;
    END IF;
END $grants$;
