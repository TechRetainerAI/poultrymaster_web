-- 732: A vehicle quotation is handled only on the Car Sales Counter.
-- A car quotation is a Draft Generic sale (VQ-) with car sale rows in status 'Quote'. Approving it from the
-- Generic Sales page went through: the car and its stock unit became Sold, but the car sale stayed 'Quote', a
-- reserved customer's deposit was not applied and the reservation stayed open. Now, on genericsales:
--   Draft -> Approved   refused unless spgenericcar_quote_confirm is doing it (it sets vc.carquote_confirm);
--   Draft total changed refused unless the car pages are doing it (cancel and quote again instead);
--   Draft -> Cancelled  allowed from anywhere; the car quotation rows are voided with it;
--   delete              refused while car quotation rows exist.
-- Ordinary sales (no 'Quote' car rows) are untouched. Idempotent.

CREATE OR REPLACE FUNCTION fngenericcar_quoteguard_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE v_ok boolean;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarsales WHERE genericsaleid = OLD.genericsaleid AND status = 'Quote') THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END IF;
    v_ok := COALESCE(current_setting('vc.carquote_confirm', true), '') IN (OLD.genericsaleid::text, 'any');
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'CarQuote: % is a vehicle quotation. Cancel it on the Car Sales Counter instead.', OLD.receiptnumber USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status = 'Draft' AND NEW.status = 'Approved' AND NOT v_ok THEN
        RAISE EXCEPTION 'CarQuote: % is a vehicle quotation. Confirm it under Open quotations on the Car Sales Counter, so the car, any deposit and the release follow.', OLD.receiptnumber USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status = 'Draft' AND NEW.status = 'Draft' AND NEW.totalamount IS DISTINCT FROM OLD.totalamount AND NOT v_ok THEN
        RAISE EXCEPTION 'CarQuote: % is a vehicle quotation. To change it, cancel it and save a new quotation on the Car Sales Counter.', OLD.receiptnumber USING ERRCODE = 'P0001';
    END IF;
    IF OLD.status = 'Draft' AND NEW.status = 'Cancelled' THEN
        UPDATE genericcarsales SET status = 'Void', voidreason = COALESCE(voidreason, 'Quotation cancelled'), updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericsaleid = OLD.genericsaleid AND status = 'Quote';
    END IF;
    RETURN NEW;
END $f$;

DROP TRIGGER IF EXISTS trg_genericcar_quoteguard ON genericsales;
CREATE TRIGGER trg_genericcar_quoteguard BEFORE UPDATE OR DELETE ON genericsales
    FOR EACH ROW EXECUTE FUNCTION fngenericcar_quoteguard_trg();

-- spgenericcar_quote_confirm says it is the one approving
DO $m$
DECLARE v text; v_old text := $o$    PERFORM spgenericsale_approve(p_saleid, p_farmid, p_by);$o$;
BEGIN
    SELECT pg_get_functiondef('spgenericcar_quote_confirm'::regproc) INTO v;
    IF position('vc.carquote_confirm' IN v) = 0 THEN
        IF position(v_old IN v) = 0 THEN RAISE EXCEPTION '732: quote confirm anchor not found'; END IF;
        EXECUTE replace(v, v_old, $n$    PERFORM set_config('vc.carquote_confirm', p_saleid::text, true);   -- 732
    PERFORM spgenericsale_approve(p_saleid, p_farmid, p_by);
    PERFORM set_config('vc.carquote_confirm', '', true);$n$);
    END IF;
END
$m$;
