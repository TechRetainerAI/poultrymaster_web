-- 729: Car reports - Reservations & deposits rows built from their own reservation.
-- 727's reservations/deposits report started each row from fngenericcar_reservationjson(vehicle), which only
-- returns the car's ACTIVE reservation. So a converted, cancelled or expired reservation came back as a null
-- row (null || object = null) and crashed the Car reports page, and an older reservation on a car that now
-- has a new active one would have shown the new customer. Each row now takes its customer and deposit left
-- from its own reservation. Nothing else in the report changes. Idempotent: patches the live function only
-- while the old expression is still there.

DO $m$
DECLARE v text; v_old text; v_new text;
BEGIN
    SELECT pg_get_functiondef(p.oid) INTO v FROM pg_proc p WHERE p.proname = 'spgenericcar_reports';
    IF v IS NULL THEN RAISE EXCEPTION '729: spgenericcar_reports not found (apply 727 first)'; END IF;
    v_old := $o$jsonb_agg(fngenericcar_reservationjson(p_farmid, r.genericcarvehicleid) || jsonb_build_object('reservationId', r.reservationid,$o$;
    v_new := $n$jsonb_agg(jsonb_build_object('customerId', r.genericcustomerid, 'customerName', (SELECT customername FROM genericcustomers WHERE genericcustomerid = r.genericcustomerid),
                   'depositLeft', fngenericcar_depositleft(r.reservationid)) || jsonb_build_object('reservationId', r.reservationid,$n$;
    IF position(v_old IN v) > 0 THEN
        EXECUTE replace(v, v_old, v_new);
    END IF;
    SELECT pg_get_functiondef(p.oid) INTO v FROM pg_proc p WHERE p.proname = 'spgenericcar_reports';
    IF position('fngenericcar_reservationjson' IN v) > 0 THEN RAISE EXCEPTION '729: reservations report patch did not apply'; END IF;
END
$m$;
