-- 733: Car sale "price includes tax" follows the car lines.
-- spgenericcar_sell passed the sale-level tax-inclusive flag from the request header only (default false), while
-- each car line carried its own flag. A tax-inclusive car line (tax worked out INSIDE the price) on a sale whose
-- header said exclusive had the tax added on top again: 60,000 with 15% included became a 67,826.08 sale,
-- 7,826.08 left owing. Now the header flag, when not given, comes from the car lines; lines that disagree
-- (some include the tax, some do not) are refused, because one Generic sale has one pricing method.
-- Idempotent: patches the live function only while the old expression is still there.

DO $m$
DECLARE v text;
    v_old text := $o$p_taxinclusive => COALESCE((d->>'taxInclusive')::boolean, false));$o$;
    v_new text := $n$p_taxinclusive => fngenericcar_saletaxinclusive(d));   -- 733$n$;
BEGIN
    SELECT pg_get_functiondef('spgenericcar_sell'::regproc) INTO v;
    IF position(v_old IN v) > 0 THEN
        EXECUTE replace(v, v_old, v_new);
    ELSIF position('fngenericcar_saletaxinclusive' IN v) = 0 THEN
        RAISE EXCEPTION '733: spgenericcar_sell anchor not found';
    END IF;
END
$m$;

CREATE OR REPLACE FUNCTION fngenericcar_saletaxinclusive(d jsonb) RETURNS boolean LANGUAGE plpgsql STABLE AS $f$
DECLARE n_in int; n_out int;
BEGIN
    IF NULLIF(d->>'taxInclusive', '') IS NOT NULL THEN RETURN (d->>'taxInclusive')::boolean; END IF;
    SELECT count(*) FILTER (WHERE (x->>'taxInclusive')::boolean), count(*) FILTER (WHERE NOT (x->>'taxInclusive')::boolean)
      INTO n_in, n_out
      FROM jsonb_array_elements(COALESCE(d->'vehicles', '[]'::jsonb)) x WHERE NULLIF(x->>'taxInclusive', '') IS NOT NULL;
    IF n_in > 0 AND n_out > 0 THEN
        RAISE EXCEPTION 'CarSell: Some cars'' prices include the tax and some do not. Put them on separate sales.' USING ERRCODE = 'P0001';
    END IF;
    RETURN n_in > 0;
END $f$;
