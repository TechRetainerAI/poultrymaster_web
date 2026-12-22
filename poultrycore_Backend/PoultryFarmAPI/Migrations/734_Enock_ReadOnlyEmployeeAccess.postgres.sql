-- =============================================================================
-- 734_Enock_ReadOnlyEmployeeAccess.postgres.sql
--
-- Read-only access for an employee, per company.
--
-- An administrator switches "Read only" on for one employee at one company.
-- While it is on, the Farm API refuses every create / edit / delete / approve /
-- reverse / export that person attempts at that company, whatever their Staff
-- Page Access ticks say. What they can SEE is still decided by those ticks:
-- read-only takes actions away, it never adds pages. The ticks are not
-- touched, so switching read-only off brings the person's old access back.
--
-- Design notes:
--   * A FLAG on userfarms, not a new membership status. Many callers test
--     fniam_membership(...) IN ('owner', 'active'); a new status would quietly
--     shut a read-only employee out of the company altogether.
--   * Employees only. fniam_membership answers 'owner' for the company owner
--     and for non-staff accounts, and the Farm API never restricts an owner,
--     so the flag is refused on them and fniam_isreadonly answers false.
--   * Who may switch it: the company owner, or an active member holding
--     office.employee-access.edit there (the same people who can untick every
--     action in Staff Page Access, so this grants no new power). Nobody
--     switches their own; only the organisation owner switches an
--     administrator's (same rules as 636's suspend/terminate).
--   * Every change is written to iamaccessaudit (entity 'Employment', so the
--     employee's security history (637 spsecurity_history) shows it;
--     operation 'ReadOnly' / 'ReadWrite'; the operation column is varchar(10)).
--   * Rehire (636) leaves the flag as it was: it is a restriction, not access.
--
-- Moves no money. Safe to re-run.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The flag on the membership row
-- ---------------------------------------------------------------------------
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS readonly          boolean NOT NULL DEFAULT FALSE;
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS readonlychangedat timestamp;
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS readonlychangedby varchar(450);
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS readonlyreason    varchar(400);

CREATE INDEX IF NOT EXISTS ix_userfarms_readonly ON userfarms (userid, farmid) WHERE readonly;

-- ---------------------------------------------------------------------------
-- 2. Is this person read-only at this company right now?
--    Called by the Farm API filter on every company request, so it stays
--    cheap: one membership lookup plus an index probe.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fniam_isreadonly(p_userid text, p_farmid text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_farm text;
    v_alt  text;
    v_mem  text;
BEGIN
    IF p_userid IS NULL OR p_farmid IS NULL OR p_farmid = '' THEN
        RETURN FALSE;
    END IF;
    -- Owners (and non-staff accounts, which fniam_membership reports as owner)
    -- are never restricted; a non-member is refused elsewhere.
    v_mem := fniam_membership(p_userid, p_farmid);
    IF v_mem IS NULL OR v_mem NOT IN ('active', 'suspended') THEN
        RETURN FALSE;
    END IF;

    SELECT f.id, COALESCE(NULLIF(f.farmid, ''), f.id) INTO v_farm, v_alt
    FROM   farms f
    WHERE  (f.id = p_farmid OR f.farmid = p_farmid) AND NOT COALESCE(f.isdeleted, FALSE)
    LIMIT 1;
    IF v_farm IS NULL THEN RETURN FALSE; END IF;

    RETURN EXISTS (SELECT 1 FROM userfarms uf
                   WHERE uf.userid = p_userid AND uf.farmid IN (v_farm, v_alt, p_farmid) AND uf.readonly);
END
$$;

-- Every company id (farms.id AND the vestigial farms.farmid) where this
-- person is read-only. The Farm API filter caches this per user for a few
-- seconds, so it costs one query however many requests the person makes, and
-- it can decide for a request whose company is only in the body (most poultry
-- routes) once it has read that id. Empty for almost everyone.
CREATE OR REPLACE FUNCTION fniam_readonlyfarms(p_userid text)
RETURNS text[]
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE(array_agg(DISTINCT x.id), ARRAY[]::text[])
    FROM (
        SELECT f.id::text AS id, f.farmid::text AS alt
        FROM   userfarms uf
        JOIN   farms f ON (f.id = uf.farmid OR f.farmid = uf.farmid) AND NOT COALESCE(f.isdeleted, FALSE)
        WHERE  uf.userid = p_userid AND uf.readonly
          AND  f.owneruserid IS DISTINCT FROM p_userid
    ) r
    CROSS JOIN LATERAL (VALUES (r.id), (r.alt)) AS x(id)
    WHERE x.id IS NOT NULL AND x.id <> ''
$$;

-- ---------------------------------------------------------------------------
-- 3. Who may switch it (raises otherwise)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fnemployee_assertmaysetreadonly(p_caller text, p_userid text, p_farmid text)
RETURNS void
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_caller  text := fniam_membership(p_caller, p_farmid);
    v_target  text := fniam_membership(p_userid, p_farmid);
    v_isstaff boolean;
    v_isadmin boolean;
BEGIN
    IF p_caller IS NULL OR p_userid IS NULL THEN
        RAISE EXCEPTION 'Forbidden.' USING ERRCODE = '42501';
    END IF;
    IF p_userid = p_caller THEN
        RAISE EXCEPTION 'You cannot change your own read-only access.' USING ERRCODE = 'P0001';
    END IF;
    IF v_target IS NULL THEN
        RAISE EXCEPTION 'This person is not a member of this company.' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(u.isstaff, FALSE), COALESCE(u.isadmin, FALSE) INTO v_isstaff, v_isadmin
    FROM aspnetusers u WHERE u.id = p_userid;
    IF v_target = 'owner' OR NOT COALESCE(v_isstaff, FALSE) THEN
        RAISE EXCEPTION 'Only employees can be made read-only. The company owner always has full access.' USING ERRCODE = 'P0001';
    END IF;
    IF v_target = 'terminated' THEN
        RAISE EXCEPTION 'This employee has been terminated at this company.' USING ERRCODE = 'P0001';
    END IF;
    IF v_caller IS DISTINCT FROM 'owner' THEN
        IF v_caller IS DISTINCT FROM 'active' OR NOT EXISTS (
            SELECT 1 FROM spiam_geteffectivepermissions(p_caller, p_farmid) e
            WHERE e.permissionkey = 'office.employee-access.edit') THEN
            RAISE EXCEPTION 'Forbidden: you need Staff Page Access (edit) for this company.' USING ERRCODE = '42501';
        END IF;
        IF v_isadmin AND fniam_orgowner(p_caller) IS DISTINCT FROM p_caller THEN
            RAISE EXCEPTION 'Only the organisation owner can change an administrator''s access.' USING ERRCODE = '42501';
        END IF;
    END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 4. Switch it on or off for one company
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_setreadonly(
    p_calleruserid text, p_userid text, p_farmid text, p_readonly boolean, p_reason text DEFAULT NULL)
RETURNS TABLE(farmid text, readonly boolean, changed boolean)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now  timestamp := (now() at time zone 'utc');
    v_farm text := fnfarm_canonical(p_farmid);
    v_cur  boolean;
    v_n    integer;
BEGIN
    IF p_readonly IS NULL THEN
        RAISE EXCEPTION 'Say whether read-only is on or off.' USING ERRCODE = 'P0001';
    END IF;
    IF v_farm IS NULL THEN
        RAISE EXCEPTION 'Company not found.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fnemployee_assertmaysetreadonly(p_calleruserid, p_userid, v_farm);
    PERFORM 1 FROM fnemployee_lockmembership(p_userid, v_farm);

    SELECT bool_or(uf.readonly) INTO v_cur FROM userfarms uf
    WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));
    IF v_cur IS NULL THEN
        -- Legacy staff account known only through aspnetusers.farmid: give it
        -- a membership row so the flag has somewhere to live. Membership rows
        -- store farms.farmid (spcompany_getbyuserid joins on it), not farms.id.
        INSERT INTO userfarms (userid, farmid, role, createdat, status)
        SELECT p_userid, COALESCE(NULLIF(f.farmid, ''), f.id), 'Staff', v_now, 'active'
        FROM   farms f WHERE f.id = v_farm
        ON CONFLICT DO NOTHING;
        v_cur := FALSE;
    END IF;

    IF v_cur = p_readonly THEN
        RETURN QUERY SELECT v_farm, p_readonly, FALSE;
        RETURN;
    END IF;

    UPDATE userfarms uf
    SET    readonly = p_readonly, readonlychangedat = v_now, readonlychangedby = p_calleruserid,
           readonlyreason = left(NULLIF(btrim(p_reason), ''), 400)
    WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));
    GET DIAGNOSTICS v_n = ROW_COUNT;

    INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
    VALUES ('Employment', CASE WHEN p_readonly THEN 'ReadOnly' ELSE 'ReadWrite' END,
            p_userid, p_calleruserid, v_farm,
            left(CASE WHEN p_readonly THEN 'Read-only access switched on' ELSE 'Read-only access switched off' END
                 || COALESCE(' (' || NULLIF(btrim(p_reason), '') || ')', ''), 400));

    RETURN QUERY SELECT v_farm, p_readonly, TRUE;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. "Set for all companies": every company of the caller's organisation the
--    person belongs to. Each company is tried on its own, so one refusal (say,
--    the caller lacks the right there) does not undo the others.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_setreadonlyall(
    p_calleruserid text, p_userid text, p_readonly boolean, p_reason text DEFAULT NULL)
RETURNS TABLE(farmid text, farmname text, readonly boolean, changed boolean, error text)
LANGUAGE plpgsql
AS $$
DECLARE
    r     record;
    v_res record;
BEGIN
    FOR r IN
        SELECT DISTINCT f.id, f.name
        FROM   userfarms uf
        JOIN   farms f ON (f.id = uf.farmid OR f.farmid = uf.farmid) AND NOT COALESCE(f.isdeleted, FALSE)
        WHERE  uf.userid = p_userid AND f.owneruserid = fniam_orgowner(p_calleruserid)
        ORDER  BY f.name
    LOOP
        BEGIN
            SELECT * INTO v_res FROM spemployee_setreadonly(p_calleruserid, p_userid, r.id, p_readonly, p_reason);
            RETURN QUERY SELECT r.id::text, r.name::text, v_res.readonly, v_res.changed, NULL::text;
        EXCEPTION WHEN OTHERS THEN
            RETURN QUERY SELECT r.id::text, r.name::text, NULL::boolean, FALSE, SQLERRM::text;
        END;
    END LOOP;
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Read side for the Employees screen: the flag for every staff member at
--    every company of the caller's organisation the caller can see (same
--    visibility as 636's spemployee_statuses).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_readonlystates(p_calleruserid text)
RETURNS TABLE(userid text, farmid text, farmname text, readonly boolean,
              readonlychangedat timestamp, readonlychangedby text, readonlyreason text)
LANGUAGE sql
STABLE
AS $$
    WITH org AS (SELECT fniam_orgowner(p_calleruserid) AS owner),
    visible AS (
        SELECT f.id, f.farmid, f.name, f.owneruserid
        FROM   farms f, org
        WHERE  f.owneruserid = org.owner AND NOT COALESCE(f.isdeleted, FALSE)
          AND (org.owner = p_calleruserid OR fniam_membership(p_calleruserid, f.id) IN ('owner', 'active'))
    )
    SELECT uf.userid::text, v.id::text, v.name::text, bool_or(uf.readonly),
           max(uf.readonlychangedat), max(uf.readonlychangedby)::text, max(uf.readonlyreason)::text
    FROM   userfarms uf
    JOIN   visible v ON uf.farmid IN (v.id, v.farmid)
    JOIN   aspnetusers u ON u.id = uf.userid AND COALESCE(u.isstaff, FALSE)
    -- an owner account can carry isstaff (seen on dev); owners are never read-only
    WHERE  uf.userid IS DISTINCT FROM v.owneruserid
    GROUP  BY uf.userid, v.id, v.name
$$;

COMMIT;
