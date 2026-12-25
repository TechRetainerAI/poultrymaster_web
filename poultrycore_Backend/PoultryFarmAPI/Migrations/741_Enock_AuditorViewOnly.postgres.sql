-- =============================================================================
-- 741_Enock_AuditorViewOnly.postgres.sql                    (requires 199, 202)
--
-- The built-in Auditor role says "Read-only across everything. Can view and
-- export, change nothing." 202 gave it exactly that: every view and export
-- key. But each later page-catalog migration (509, 540-695 ...) carries new
-- keys over to "every role that held the old key", and some of those maps
-- turn a view-ish key into a change key, e.g. 509
--     poultry.financial-settings.edit -> poultry.advanced-costing.create/edit/approve
-- On dev (2026-12-25) Auditor had picked up 13 change keys this way: setup
-- edit (poultry, water, hotel, restaurant), financial-settings edit (poultry,
-- water), asset-depreciation create/approve (poultry, water) and advanced
-- costing create/edit/approve (poultry). An Auditor could change setup.
--
-- Fix:
--   1. Take every key that is not view or export off the Auditor role.
--   2. A guard on iamrolepermissions so no later migration can put one back:
--      for the Auditor role such a row is skipped (NOTICE), not refused, so a
--      teammate's catalog migration still runs to the end.
-- Built-in roles cannot be edited from the app (201), so the guard only ever
-- meets migrations. Anyone who needs more than view and export gets another
-- role or a page-access tick; the read-only switch (734) also blocks export.
--
-- Takes nothing from anyone but Auditor holders, and only change rights the
-- role was never meant to have. Moves no money. Can run twice.
-- =============================================================================

BEGIN;

-- 1. The guard first, so nothing slips in between the clean-up and the guard.
CREATE OR REPLACE FUNCTION fniam_auditorrole_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM iamroles r WHERE r.roleid = NEW.roleid AND r.rolekey = 'sys-auditor')
       AND regexp_replace(NEW.permissionkey, '^.*\.', '') NOT IN ('view', 'export') THEN
        RAISE NOTICE 'Auditor role is view and export only: % skipped (741)', NEW.permissionkey;
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_iamrolepermissions_auditorguard ON iamrolepermissions;
CREATE TRIGGER trg_iamrolepermissions_auditorguard
    BEFORE INSERT OR UPDATE ON iamrolepermissions
    FOR EACH ROW EXECUTE FUNCTION fniam_auditorrole_guard();

-- 2. The clean-up, with the keys it takes listed in the output.
DO $$
DECLARE
    v_keys text;
    v_n    int;
BEGIN
    SELECT string_agg(rp.permissionkey, ', ' ORDER BY rp.permissionkey), count(*)
    INTO   v_keys, v_n
    FROM   iamrolepermissions rp
    JOIN   iamroles r ON r.roleid = rp.roleid
    WHERE  r.rolekey = 'sys-auditor'
      AND  regexp_replace(rp.permissionkey, '^.*\.', '') NOT IN ('view', 'export');

    DELETE FROM iamrolepermissions rp
    USING  iamroles r
    WHERE  r.roleid = rp.roleid
      AND  r.rolekey = 'sys-auditor'
      AND  regexp_replace(rp.permissionkey, '^.*\.', '') NOT IN ('view', 'export');

    RAISE NOTICE '741: % change key(s) taken off the Auditor role: %', v_n, COALESCE(v_keys, '(none)');
END $$;

COMMIT;
