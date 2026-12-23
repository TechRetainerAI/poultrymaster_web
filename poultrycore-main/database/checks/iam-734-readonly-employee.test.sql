-- 734_Enock_ReadOnlyEmployeeAccess checks. Runs INSIDE the apply script's
-- dry-run transaction (rolled back); never run it bare: it switches read-only
-- on for a real employee of a real company.
DO $t$
DECLARE
    v_farm   text;
    v_owner  text;
    v_staff  text;
    v_other  text;
    v_grants bigint;
    v_after  bigint;
    v_audit  bigint;
    r        record;
    v_failed boolean;
    v_n      integer;
BEGIN
    -- A company with an owner and an active, non-admin employee.
    SELECT f.id, f.owneruserid, uf.userid INTO v_farm, v_owner, v_staff
    FROM   farms f
    JOIN   userfarms uf ON uf.farmid IN (f.id, f.farmid)
    JOIN   aspnetusers u ON u.id = uf.userid AND COALESCE(u.isstaff, FALSE) AND NOT COALESCE(u.isadmin, FALSE)
    WHERE  NOT COALESCE(f.isdeleted, FALSE) AND NULLIF(f.owneruserid, '') IS NOT NULL
      AND  fniam_membership(uf.userid, f.id) = 'active'
    -- prefer a company with a second staff member, so check 6 can run
    ORDER  BY (SELECT count(*) FROM userfarms u2 JOIN aspnetusers a2 ON a2.id = u2.userid AND COALESCE(a2.isstaff, FALSE)
               WHERE u2.farmid IN (f.id, f.farmid)) >= 2 DESC,
              f.id, uf.userid
    LIMIT  1;
    IF v_farm IS NULL THEN RAISE EXCEPTION 'FAIL no company with an active employee to test with'; END IF;

    -- 1. Nobody is read-only yet (re-run safe: only before anyone has been switched).
    IF EXISTS (SELECT 1 FROM userfarms WHERE readonly AND userid = v_staff) THEN RAISE EXCEPTION 'FAIL test employee is already read-only'; END IF;
    IF fniam_isreadonly(v_staff, v_farm) THEN RAISE EXCEPTION 'FAIL staff read-only before switch'; END IF;
    IF fniam_isreadonly(v_owner, v_farm) THEN RAISE EXCEPTION 'FAIL owner read-only'; END IF;
    IF fniam_isreadonly(NULL, v_farm) OR fniam_isreadonly(v_staff, NULL) OR fniam_isreadonly(v_staff, 'no-such-company') THEN
        RAISE EXCEPTION 'FAIL null / unknown inputs';
    END IF;
    RAISE NOTICE 'ok 1 nobody read-only yet';

    SELECT (SELECT count(*) FROM iamuserpermissions p WHERE p.userid = v_staff)
         + (SELECT count(*) FROM iamuserroles x WHERE x.userid = v_staff) INTO v_grants;
    SELECT count(*) INTO v_audit FROM iamaccessaudit WHERE subjectid = v_staff AND entity = 'Employment' AND operation IN ('ReadOnly', 'ReadWrite');

    -- 2. The owner switches it on.
    SELECT * INTO r FROM spemployee_setreadonly(v_owner, v_staff, v_farm, TRUE, 'Auditor for December');
    IF NOT r.readonly OR NOT r.changed OR r.farmid IS DISTINCT FROM v_farm THEN RAISE EXCEPTION 'FAIL switch on %', r; END IF;
    IF NOT fniam_isreadonly(v_staff, v_farm) THEN RAISE EXCEPTION 'FAIL not read-only after switch on'; END IF;
    -- the vestigial farms.farmid answers the same
    IF NOT fniam_isreadonly(v_staff, (SELECT COALESCE(NULLIF(f.farmid, ''), f.id) FROM farms f WHERE f.id = v_farm)) THEN
        RAISE EXCEPTION 'FAIL alt farm id';
    END IF;
    IF fniam_isreadonly(v_owner, v_farm) THEN RAISE EXCEPTION 'FAIL owner became read-only'; END IF;
    IF fniam_membership(v_staff, v_farm) IS DISTINCT FROM 'active' THEN RAISE EXCEPTION 'FAIL membership status changed'; END IF;
    IF NOT (v_farm = ANY (fniam_readonlyfarms(v_staff))) THEN RAISE EXCEPTION 'FAIL readonlyfarms missing company'; END IF;
    IF cardinality(fniam_readonlyfarms(v_owner)) <> 0 THEN RAISE EXCEPTION 'FAIL owner has read-only companies'; END IF;
    RAISE NOTICE 'ok 2 switched on, membership still active';

    -- 3. Switching on again changes nothing and writes no audit row.
    SELECT * INTO r FROM spemployee_setreadonly(v_owner, v_staff, v_farm, TRUE, NULL);
    IF NOT r.readonly OR r.changed THEN RAISE EXCEPTION 'FAIL repeat %', r; END IF;
    SELECT count(*) - v_audit INTO v_n FROM iamaccessaudit WHERE subjectid = v_staff AND entity = 'Employment' AND operation IN ('ReadOnly', 'ReadWrite');
    IF v_n <> 1 THEN RAISE EXCEPTION 'FAIL expected 1 audit row, got %', v_n; END IF;
    IF NOT EXISTS (SELECT 1 FROM iamaccessaudit WHERE subjectid = v_staff AND entity = 'Employment' AND operation = 'ReadOnly'
                   AND actorid = v_owner AND farmid = v_farm AND detail LIKE '%Auditor for December%') THEN
        RAISE EXCEPTION 'FAIL audit row content';
    END IF;
    RAISE NOTICE 'ok 3 idempotent, audited';

    -- 4. Shown on the Employees read side.
    SELECT * INTO r FROM spemployee_readonlystates(v_owner) s WHERE s.userid = v_staff AND s.farmid = v_farm;
    IF r.userid IS NULL OR NOT r.readonly OR r.readonlychangedby IS DISTINCT FROM v_owner
       OR r.readonlyreason IS DISTINCT FROM 'Auditor for December' THEN
        RAISE EXCEPTION 'FAIL read side %', r;
    END IF;
    IF EXISTS (SELECT 1 FROM spemployee_readonlystates(v_owner) s WHERE s.userid = v_owner) THEN
        RAISE EXCEPTION 'FAIL owner listed on read side';
    END IF;
    RAISE NOTICE 'ok 4 read side';

    -- 5. Refusals: own switch, the owner as target, unknown company, NULL.
    v_failed := FALSE;
    BEGIN PERFORM spemployee_setreadonly(v_staff, v_staff, v_farm, FALSE, NULL);
    EXCEPTION WHEN OTHERS THEN v_failed := TRUE; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL switched own read-only off'; END IF;
    v_failed := FALSE;
    BEGIN PERFORM spemployee_setreadonly(v_staff, v_owner, v_farm, TRUE, NULL);
    EXCEPTION WHEN OTHERS THEN v_failed := TRUE; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL owner made read-only'; END IF;
    v_failed := FALSE;
    BEGIN PERFORM spemployee_setreadonly(v_owner, v_owner, v_farm, TRUE, NULL);
    EXCEPTION WHEN OTHERS THEN v_failed := TRUE; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL owner made self read-only'; END IF;
    v_failed := FALSE;
    BEGIN PERFORM spemployee_setreadonly(v_owner, v_staff, 'no-such-company', TRUE, NULL);
    EXCEPTION WHEN OTHERS THEN v_failed := TRUE; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL unknown company accepted'; END IF;
    v_failed := FALSE;
    BEGIN PERFORM spemployee_setreadonly(v_owner, v_staff, v_farm, NULL, NULL);
    EXCEPTION WHEN OTHERS THEN v_failed := TRUE; END;
    IF NOT v_failed THEN RAISE EXCEPTION 'FAIL NULL accepted'; END IF;
    RAISE NOTICE 'ok 5 refusals';

    -- 6. Another employee of the same company without Staff Page Access (edit) is refused.
    SELECT uf.userid INTO v_other
    FROM   userfarms uf JOIN aspnetusers u ON u.id = uf.userid AND COALESCE(u.isstaff, FALSE)
    WHERE  uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm))
      AND  uf.userid NOT IN (v_staff, v_owner)
      AND  fniam_membership(uf.userid, v_farm) = 'active'
      AND  NOT EXISTS (SELECT 1 FROM spiam_geteffectivepermissions(uf.userid, v_farm) e
                       WHERE e.permissionkey = 'office.employee-access.edit')
    LIMIT 1;
    IF v_other IS NOT NULL THEN
        v_failed := FALSE;
        BEGIN PERFORM spemployee_setreadonly(v_other, v_staff, v_farm, FALSE, NULL);
        EXCEPTION WHEN insufficient_privilege THEN v_failed := TRUE; END;
        IF NOT v_failed THEN RAISE EXCEPTION 'FAIL employee without the right switched it'; END IF;
        RAISE NOTICE 'ok 6 employee without the right refused';
    ELSE
        RAISE NOTICE 'ok 6 skipped (no second employee without the right in this company)';
    END IF;

    -- 7. Switching off restores, page grants never touched.
    SELECT * INTO r FROM spemployee_setreadonly(v_owner, v_staff, v_farm, FALSE, '  ');
    IF r.readonly OR NOT r.changed THEN RAISE EXCEPTION 'FAIL switch off %', r; END IF;
    IF fniam_isreadonly(v_staff, v_farm) THEN RAISE EXCEPTION 'FAIL still read-only after switch off'; END IF;
    IF cardinality(fniam_readonlyfarms(v_staff)) <> 0 THEN RAISE EXCEPTION 'FAIL readonlyfarms not empty after switch off'; END IF;
    IF NOT EXISTS (SELECT 1 FROM iamaccessaudit WHERE subjectid = v_staff AND entity = 'Employment' AND operation = 'ReadWrite' AND farmid = v_farm) THEN
        RAISE EXCEPTION 'FAIL no ReadOnlyOff audit';
    END IF;
    SELECT (SELECT count(*) FROM iamuserpermissions p WHERE p.userid = v_staff)
         + (SELECT count(*) FROM iamuserroles x WHERE x.userid = v_staff) INTO v_after;
    IF v_after <> v_grants THEN RAISE EXCEPTION 'FAIL page grants changed % -> %', v_grants, v_after; END IF;
    RAISE NOTICE 'ok 7 switched off, grants untouched';

    -- 8. Set for all companies: one row per company of the organisation, each on.
    SELECT count(*) INTO v_n FROM spemployee_setreadonlyall(v_owner, v_staff, TRUE, 'all') a WHERE a.error IS NULL AND a.readonly;
    IF v_n < 1 THEN RAISE EXCEPTION 'FAIL set-all switched nothing'; END IF;
    IF NOT fniam_isreadonly(v_staff, v_farm) THEN RAISE EXCEPTION 'FAIL set-all missed this company'; END IF;
    SELECT count(*) INTO v_n FROM spemployee_setreadonlyall(v_owner, v_staff, FALSE, NULL) a WHERE a.error IS NULL AND NOT a.readonly;
    IF v_n < 1 OR fniam_isreadonly(v_staff, v_farm) THEN RAISE EXCEPTION 'FAIL set-all off'; END IF;
    RAISE NOTICE 'ok 8 set for all companies';

    RAISE NOTICE 'iam 734: all checks passed';
END
$t$;
