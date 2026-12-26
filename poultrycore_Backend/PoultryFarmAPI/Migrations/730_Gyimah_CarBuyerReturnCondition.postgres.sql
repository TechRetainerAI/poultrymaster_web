-- 730: Car buyer return - the car always comes back into stock; a damaged one is held off sale.
-- 727's spgenericcar_customerreturn passed the condition straight to spgenericsale_return with a default of 'Good',
-- which that engine refuses (it accepts only 'Resaleable' or 'Damaged'): "Buyer returns the car" always failed.
-- And 'Damaged' in the Generic engine means "write the returned goods off as a loss", right for a damaged bag of
-- cement but wrong for a car, which the dealer repairs and sells. So for a car:
--   condition empty / 'Good' / 'Resaleable' -> returned as Resaleable: back in stock at its own cost, on sale;
--   condition 'Damaged'                      -> returned as Resaleable (back in stock at its own cost), then marked
--                                              Unavailable with the damage noted, until someone marks it available;
--   anything else                            -> refused.
-- Money is unchanged: what the buyer paid becomes their credit, or a refund, exactly as the Generic return does.
-- Idempotent (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION spgenericcar_customerreturn(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v genericcarvehicles; cs genericcarsales; r jsonb;
        v_cond text := COALESCE(NULLIF(btrim(d->>'condition'), ''), 'Good');
BEGIN
    v := fngenericcar_stockcar(p_farmid, p_vehicleid);
    SELECT * INTO cs FROM genericcarsales WHERE genericcarvehicleid = p_vehicleid AND status = 'Active' ORDER BY genericcarsaleid DESC LIMIT 1;
    IF cs.genericcarsaleid IS NULL OR cs.genericsaleitemid IS NULL THEN
        RAISE EXCEPTION 'CarReturn: % has no Car Sales Counter sale to return against.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    IF cs.releasedat IS NOT NULL AND NOT COALESCE((d->>'afterRelease')::boolean, false) THEN
        RAISE EXCEPTION 'CarReturn: % was already released to the buyer. Confirm the car is back in the yard.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(d->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'CarReturn: Give the reason.' USING ERRCODE = 'P0001'; END IF;
    IF v_cond NOT IN ('Good', 'Resaleable', 'Damaged') THEN
        RAISE EXCEPTION 'CarReturn: The car''s condition must be Good or Damaged.' USING ERRCODE = 'P0001';
    END IF;

    r := spgenericsale_return(p_farmid, cs.genericsaleid, jsonb_build_object('reason', btrim(d->>'reason'), 'handling', COALESCE(NULLIF(d->>'handling', ''), 'Credit'),
            'cashAccountId', NULLIF(d->>'cashAccountId', ''), 'date', NULLIF(d->>'date', ''), 'requestKey', NULLIF(d->>'requestKey', ''),
            'lines', jsonb_build_array(jsonb_build_object('saleItemId', cs.genericsaleitemid, 'quantity', 1, 'condition', 'Resaleable',
                       'tracking', jsonb_build_array(jsonb_build_object('unitId', v.genericinventoryunitid, 'condition', 'Resaleable'))))), p_by, false);

    IF v_cond = 'Damaged' THEN
        PERFORM spgenericcar_setavailability(p_farmid, p_vehicleid, jsonb_build_object('unavailable', true,
                    'reason', 'Returned by the buyer damaged: ' || btrim(d->>'reason'), 'damage', NULLIF(btrim(d->>'damage'), '')), p_by);
    END IF;
    RETURN r || jsonb_build_object('vehicleId', p_vehicleid, 'condition', CASE WHEN v_cond = 'Damaged' THEN 'Damaged' ELSE 'Good' END,
                                   'status', (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid));
END $f$;
