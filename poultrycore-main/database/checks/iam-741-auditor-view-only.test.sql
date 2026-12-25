-- =============================================================================
-- Checks for 741_Enock_AuditorViewOnly. Run inside a transaction that is
-- rolled back (apply-auditor-view-only.ps1 does that); writes nothing it keeps.
-- =============================================================================

DO $$
DECLARE
    v_aud   int;
    v_acc   int;
    v_n     int;
    v_key   text;
    v_views int;
    v_exp   int;
BEGIN
    SELECT roleid INTO v_aud FROM iamroles WHERE rolekey = 'sys-auditor';
    IF v_aud IS NULL THEN RAISE EXCEPTION 'FAIL no Auditor role'; END IF;

    -- 1. Auditor holds view and export only.
    SELECT count(*) INTO v_n FROM iamrolepermissions
    WHERE roleid = v_aud AND regexp_replace(permissionkey, '^.*\.', '') NOT IN ('view', 'export');
    IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL Auditor still holds % change key(s)', v_n; END IF;
    RAISE NOTICE 'ok 1 Auditor holds no change keys';

    -- 2. Its view and export keys are all still there.
    SELECT count(*) FILTER (WHERE permissionkey LIKE '%.view'),
           count(*) FILTER (WHERE permissionkey LIKE '%.export')
    INTO   v_views, v_exp
    FROM   iamrolepermissions WHERE roleid = v_aud;
    IF v_views < 100 OR v_exp < 10 THEN
        RAISE EXCEPTION 'FAIL Auditor lost views or exports (% views, % exports)', v_views, v_exp;
    END IF;
    RAISE NOTICE 'ok 2 Auditor keeps % view and % export keys', v_views, v_exp;

    -- 3. A later migration cannot give it a change key: the row is skipped,
    --    the statement does not fail.
    SELECT permissionkey INTO v_key FROM iampermissions
    WHERE permissionkey LIKE 'generic.%.create' ORDER BY permissionkey LIMIT 1;
    INSERT INTO iamrolepermissions (roleid, permissionkey) VALUES (v_aud, v_key)
    ON CONFLICT (roleid, permissionkey) DO NOTHING;
    IF EXISTS (SELECT 1 FROM iamrolepermissions WHERE roleid = v_aud AND permissionkey = v_key) THEN
        RAISE EXCEPTION 'FAIL guard let % onto Auditor', v_key;
    END IF;
    RAISE NOTICE 'ok 3 guard skips % for Auditor', v_key;

    -- 4. The carry-over pattern the catalog migrations use also runs to the end.
    INSERT INTO iamrolepermissions (roleid, permissionkey)
    SELECT rp.roleid, replace(rp.permissionkey, '.view', '.edit')
    FROM   iamrolepermissions rp
    WHERE  rp.roleid = v_aud AND rp.permissionkey LIKE 'generic.%.view'
      AND  EXISTS (SELECT 1 FROM iampermissions p WHERE p.permissionkey = replace(rp.permissionkey, '.view', '.edit'))
    ON CONFLICT (roleid, permissionkey) DO NOTHING;
    SELECT count(*) INTO v_n FROM iamrolepermissions
    WHERE roleid = v_aud AND regexp_replace(permissionkey, '^.*\.', '') NOT IN ('view', 'export');
    IF v_n <> 0 THEN RAISE EXCEPTION 'FAIL bulk carry-over put % change key(s) on Auditor', v_n; END IF;
    RAISE NOTICE 'ok 4 bulk carry-over skipped for Auditor';

    -- 5. Other roles are not touched by the guard.
    SELECT roleid INTO v_acc FROM iamroles WHERE rolekey <> 'sys-auditor' AND issystem
      AND NOT EXISTS (SELECT 1 FROM iamrolepermissions x WHERE x.roleid = iamroles.roleid AND x.permissionkey = v_key)
    ORDER BY roleid LIMIT 1;
    IF v_acc IS NOT NULL THEN
        INSERT INTO iamrolepermissions (roleid, permissionkey) VALUES (v_acc, v_key);
        IF NOT EXISTS (SELECT 1 FROM iamrolepermissions WHERE roleid = v_acc AND permissionkey = v_key) THEN
            RAISE EXCEPTION 'FAIL guard blocked another role';
        END IF;
        RAISE NOTICE 'ok 5 other roles still take change keys';
    ELSE
        RAISE NOTICE 'ok 5 skipped (every other role already holds %)', v_key;
    END IF;

    -- 6. An Auditor holder now gets no change right from the role.
    IF EXISTS (
        SELECT 1
        FROM   iamuserroles ur
        CROSS  JOIN LATERAL spiam_geteffectivepermissions(p_userid => ur.userid, p_farmid => ur.farmid) e
        WHERE  ur.roleid = v_aud AND ur.farmid IS NOT NULL
          AND  e.source = 'role:Auditor'
          AND  regexp_replace(e.permissionkey, '^.*\.', '') NOT IN ('view', 'export')
    ) THEN
        RAISE EXCEPTION 'FAIL an Auditor holder still gets a change key from the role';
    END IF;
    RAISE NOTICE 'ok 6 no Auditor holder gets a change key from the role';

    RAISE NOTICE 'iam 741: all checks passed';
END $$;
