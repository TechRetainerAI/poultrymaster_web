-- 711 (Gyimah): Advanced inventory tracking, stage 8 -- correcting an item's identifier.
--
-- A mistyped serial / VIN / IMEI is corrected on the same item (same id, same history, same
-- costs): the old and new values, the reason, who and when are kept in
-- genericinventoryidentifiercorrections and shown on the item. The new value must not belong to
-- another item (same uniqueness rules as when items are received). An identifier can also be
-- added (old value empty) or, for a non-primary one, cleared.

CREATE OR REPLACE FUNCTION public.spgenericinventory_correctidentifier(
    p_farmid text, p_unitid integer, p_key text, p_newvalue text, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    u       genericinventoryunits%ROWTYPE;
    s       genericproducttracking;
    i       genericinventoryunitidentifiers%ROWTYPE;
    v_new   text := NULLIF(btrim(p_newvalue), '');
    v_norm  text;
    v_key   text;
    v_def   jsonb;
    v_clash integer;
BEGIN
    SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = p_unitid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Item not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL OR length(btrim(p_reason)) < 3 THEN
        RAISE EXCEPTION 'Give the reason for the correction.' USING ERRCODE = 'P0001';
    END IF;
    s := public.fngenericinventory_settings(p_farmid, u.genericproductid);
    v_key := COALESCE(NULLIF(btrim(p_key), ''), u.identifierkey);
    SELECT * INTO i FROM genericinventoryunitidentifiers WHERE genericinventoryunitid = p_unitid AND idkey = v_key FOR UPDATE;

    IF v_new IS NULL THEN
        IF i.isprimary OR v_key = u.identifierkey THEN
            RAISE EXCEPTION 'The % cannot be empty.', COALESCE(i.idlabel, s.identifierlabel) USING ERRCODE = 'P0001';
        END IF;
        IF i.genericinventoryunitidentifierid IS NULL THEN RAISE EXCEPTION 'Nothing to clear.' USING ERRCODE = 'P0001'; END IF;
        DELETE FROM genericinventoryunitidentifiers WHERE genericinventoryunitidentifierid = i.genericinventoryunitidentifierid;
    ELSE
        v_norm := public.fngenericinventory_norm(v_new);
        IF i.genericinventoryunitidentifierid IS NOT NULL AND i.normvalue = v_norm AND i.idvalue = v_new THEN
            RAISE EXCEPTION 'That is already the value.' USING ERRCODE = 'P0001';
        END IF;
        -- the same uniqueness rules as receiving
        SELECT x.genericinventoryunitid INTO v_clash FROM genericinventoryunitidentifiers x
        WHERE x.farmid = p_farmid AND x.idkey = v_key AND x.normvalue = v_norm AND x.genericinventoryunitid <> p_unitid
          AND (x.uniquescope = 'Company' OR (x.uniquescope = 'Product' AND x.genericproductid = u.genericproductid))
        LIMIT 1;
        IF v_clash IS NOT NULL THEN
            RAISE EXCEPTION 'DuplicateUnit: % is already recorded on %.', v_new, public.fngenericinventory_unitlabel(v_clash) USING ERRCODE = 'P0001';
        END IF;
        IF i.genericinventoryunitidentifierid IS NOT NULL THEN
            UPDATE genericinventoryunitidentifiers SET idvalue = v_new, normvalue = v_norm
            WHERE genericinventoryunitidentifierid = i.genericinventoryunitidentifierid;
        ELSE
            SELECT d INTO v_def FROM jsonb_array_elements(COALESCE(s.extraidentifiers, '[]'::jsonb)) d WHERE d->>'key' = v_key;
            IF v_def IS NULL THEN
                RAISE EXCEPTION 'TrackingInvalid: "%" is not an identifier of this item.', v_key USING ERRCODE = 'P0001';
            END IF;
            INSERT INTO genericinventoryunitidentifiers (farmid, genericinventoryunitid, genericproductid, idkey, idlabel, idvalue, normvalue, isprimary, uniquescope)
            VALUES (p_farmid, p_unitid, u.genericproductid, v_key, COALESCE(v_def->>'label', v_key), v_new, v_norm, false,
                    CASE WHEN COALESCE((v_def->>'unique')::boolean, false) THEN s.identifierscope END);
        END IF;
        IF v_key = u.identifierkey THEN
            UPDATE genericinventoryunits SET identifiervalue = v_new, updatedat = (now() AT TIME ZONE 'utc') WHERE genericinventoryunitid = p_unitid;
        END IF;
    END IF;

    INSERT INTO genericinventoryidentifiercorrections (farmid, genericinventoryunitid, idkey, oldvalue, newvalue, reason, changedby, changedat)
    VALUES (p_farmid, p_unitid, v_key, COALESCE(i.idvalue, ''), COALESCE(v_new, ''), left(btrim(p_reason), 400), p_by, (now() AT TIME ZONE 'utc'));
    RETURN public.spgenericinventory_unitdetail(p_farmid, p_unitid);
END $$;
