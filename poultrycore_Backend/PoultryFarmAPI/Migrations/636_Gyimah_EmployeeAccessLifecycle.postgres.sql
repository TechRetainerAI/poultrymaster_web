-- =============================================================================
-- 636_Gyimah_EmployeeAccessLifecycle.postgres.sql
--
-- Employee termination, suspension, reactivation and rehire, per company.
--
-- Builds on 507 (userfarms.status = active | suspended | terminated). Adds:
--
--   * Effective dating on userfarms: a termination or suspension can be
--     recorded today and take effect later (accessendsat / accessendstatus),
--     and a suspension can end by itself (suspendeduntil).
--     fnuserfarm_status() turns the stored row into the status that applies
--     NOW, and fniam_membership() uses it. Every permission check already goes
--     through fniam_membership (spiam_geteffectivepermissions, the Farm API
--     filter, the Login API), so access ends at the effective moment on the
--     next request even if no background job has run.
--   * employeeemployment: one row per employment period, so a rehire keeps the
--     earlier period and its termination details.
--   * spemployee_suspend / _reactivate / _terminate / _rehire: the only ways
--     the Employees screen changes someone's status. Each one locks the
--     membership row, so two administrators (or a double click) cannot leave
--     it half changed.
--   * spemployee_applyscheduled(): writes due scheduled changes into the
--     stored status (and deactivates the linked payroll staff row). Run by the
--     Farm API every few minutes; it only tidies up, authorization never
--     waits for it.
--   * Nothing is deleted. Sales, payroll, loans, advances and audit rows keep
--     pointing at the same user id; the person keeps one login identity.
--
-- spcompany_getbyuserid (Companies/mine, the company switcher) now leaves out
-- companies the person can no longer open.
--
-- Safe to re-run.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Effective dating on the membership row
-- ---------------------------------------------------------------------------
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS accessendsat    timestamp;
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS accessendstatus varchar(12);
ALTER TABLE userfarms ADD COLUMN IF NOT EXISTS suspendeduntil  timestamp;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_userfarms_accessendstatus') THEN
        ALTER TABLE userfarms ADD CONSTRAINT ck_userfarms_accessendstatus
            CHECK (accessendstatus IS NULL OR accessendstatus IN ('suspended', 'terminated'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS ix_userfarms_accessendsat ON userfarms (accessendsat) WHERE accessendsat IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_userfarms_suspendeduntil ON userfarms (suspendeduntil) WHERE suspendeduntil IS NOT NULL;

-- The status that applies right now. All times are UTC.
CREATE OR REPLACE FUNCTION fnuserfarm_status(
    p_status text, p_accessendsat timestamp, p_accessendstatus text, p_suspendeduntil timestamp)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_now timestamp := (now() at time zone 'utc');
    v     text := COALESCE(NULLIF(p_status, ''), 'active');
BEGIN
    IF v <> 'terminated' AND p_accessendsat IS NOT NULL AND p_accessendsat <= v_now
       AND p_accessendstatus IN ('suspended', 'terminated') THEN
        v := p_accessendstatus;
    END IF;
    IF v = 'suspended' AND p_suspendeduntil IS NOT NULL AND p_suspendeduntil <= v_now THEN
        v := 'active';
    END IF;
    RETURN v;
END
$$;

-- Same contract as 507: owner | active | suspended | terminated | NULL,
-- now with scheduled changes applied.
CREATE OR REPLACE FUNCTION fniam_membership(p_userid text, p_farmid text)
RETURNS text
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_isstaff boolean;
    v_farm    text;
    v_alt     text;
    v_owner   text;
    v_status  text;
BEGIN
    IF p_userid IS NULL OR p_farmid IS NULL OR p_farmid = '' THEN
        RETURN NULL;
    END IF;

    SELECT COALESCE(u.isstaff, FALSE) INTO v_isstaff FROM aspnetusers u WHERE u.id = p_userid;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT f.id, COALESCE(NULLIF(f.farmid, ''), f.id), NULLIF(f.owneruserid, '') INTO v_farm, v_alt, v_owner
    FROM   farms f
    WHERE  (f.id = p_farmid OR f.farmid = p_farmid) AND NOT COALESCE(f.isdeleted, FALSE)
    LIMIT 1;
    IF v_farm IS NULL THEN RETURN NULL; END IF;

    IF v_owner = p_userid THEN RETURN 'owner'; END IF;

    SELECT x.s INTO v_status
    FROM (
        SELECT fnuserfarm_status(uf.status, uf.accessendsat, uf.accessendstatus, uf.suspendeduntil) AS s
        FROM   userfarms uf
        WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, v_alt, p_farmid)
    ) x
    ORDER BY CASE x.s WHEN 'active' THEN 0 WHEN 'suspended' THEN 1 ELSE 2 END
    LIMIT 1;

    IF v_status IS NULL AND EXISTS (
        SELECT 1 FROM aspnetusers u WHERE u.id = p_userid AND u.farmid IN (v_farm, v_alt, p_farmid)) THEN
        v_status := 'active';
    END IF;
    IF v_status IS NULL THEN RETURN NULL; END IF;

    IF NOT v_isstaff AND v_status = 'active' THEN RETURN 'owner'; END IF;
    RETURN v_status;
END
$$;

-- May this person sign in at all? Owners always; staff with no membership
-- rows (legacy accounts) too; otherwise at least one company must be active now.
CREATE OR REPLACE FUNCTION fniam_hasusablemembership(p_userid text)
RETURNS boolean
LANGUAGE sql
STABLE
AS $$
    SELECT COALESCE((
        SELECT NOT COALESCE(u.isstaff, FALSE)
            OR NOT EXISTS (SELECT 1 FROM userfarms uf WHERE uf.userid = u.id)
            OR EXISTS (SELECT 1 FROM userfarms uf
                       WHERE uf.userid = u.id
                         AND fnuserfarm_status(uf.status, uf.accessendsat, uf.accessendstatus, uf.suspendeduntil) = 'active')
        FROM aspnetusers u WHERE u.id = p_userid), TRUE)
$$;

-- ---------------------------------------------------------------------------
-- 2. Employment periods
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employeeemployment (
    id              bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    userid          varchar(450) NOT NULL,
    farmid          varchar(450) NOT NULL,
    startedon       date         NOT NULL,
    endedon         date,
    endsat          timestamp,
    endreason       varchar(40),
    endnotes        varchar(1000),
    accessrevokedat timestamp,
    startedby       varchar(450),
    endedby         varchar(450),
    endrecordedat   timestamp,
    notes           varchar(1000),
    createdat       timestamp    NOT NULL DEFAULT (now() at time zone 'utc')
);

-- One period that has not had a termination recorded, per person and company.
CREATE UNIQUE INDEX IF NOT EXISTS ux_employeeemployment_open
    ON employeeemployment (userid, farmid) WHERE endrecordedat IS NULL;
CREATE INDEX IF NOT EXISTS ix_employeeemployment_user ON employeeemployment (userid, farmid, startedon);

-- Backfill one period for every staff membership that has none.
INSERT INTO employeeemployment (userid, farmid, startedon, endedon, endsat, endreason, accessrevokedat, endedby, endrecordedat)
SELECT uf.userid, COALESCE(f.id, uf.farmid), COALESCE(uf.createdat, now() at time zone 'utc')::date,
       CASE WHEN uf.status = 'terminated' THEN COALESCE(uf.statuschangedat, uf.createdat)::date END,
       CASE WHEN uf.status = 'terminated' THEN COALESCE(uf.statuschangedat, uf.createdat) END,
       CASE WHEN uf.status = 'terminated' THEN 'other' END,
       CASE WHEN uf.status = 'terminated' THEN COALESCE(uf.statuschangedat, uf.createdat) END,
       CASE WHEN uf.status = 'terminated' THEN uf.statuschangedby END,
       CASE WHEN uf.status = 'terminated' THEN COALESCE(uf.statuschangedat, uf.createdat) END
FROM   userfarms uf
JOIN   aspnetusers u ON u.id = uf.userid AND COALESCE(u.isstaff, FALSE)
LEFT   JOIN farms f ON (f.id = uf.farmid OR f.farmid = uf.farmid)
WHERE  NOT EXISTS (SELECT 1 FROM employeeemployment e
                   WHERE e.userid = uf.userid AND e.farmid IN (uf.farmid, COALESCE(f.id, uf.farmid)));

-- ---------------------------------------------------------------------------
-- 3. Shared helpers
-- ---------------------------------------------------------------------------

-- The canonical farms.id for an id that may be farms.id or the vestigial farms.farmid.
CREATE OR REPLACE FUNCTION fnfarm_canonical(p_farmid text)
RETURNS text
LANGUAGE sql
STABLE
AS $$
    SELECT f.id FROM farms f WHERE f.id = p_farmid OR f.farmid = p_farmid
    ORDER BY (f.id = p_farmid) DESC LIMIT 1
$$;

-- Raises unless the caller may change this person's status at this company.
-- Owners of the company may; others need office.employee-status.edit there.
-- Nobody changes their own status, the owner's, or (unless they are the
-- organisation owner) a staff administrator's.
CREATE OR REPLACE FUNCTION fnemployee_assertmaychange(p_caller text, p_userid text, p_farmid text)
RETURNS void
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_caller text := fniam_membership(p_caller, p_farmid);
    v_target text := fniam_membership(p_userid, p_farmid);
    v_isadmin boolean;
BEGIN
    IF p_caller IS NULL OR p_userid IS NULL THEN
        RAISE EXCEPTION 'Forbidden.' USING ERRCODE = '42501';
    END IF;
    IF p_userid = p_caller THEN
        RAISE EXCEPTION 'You cannot change your own employment or access.' USING ERRCODE = 'P0001';
    END IF;
    IF v_target IS NULL THEN
        RAISE EXCEPTION 'This person is not a member of this company.' USING ERRCODE = 'P0001';
    END IF;
    IF v_target = 'owner' THEN
        RAISE EXCEPTION 'The company owner cannot be suspended or terminated.' USING ERRCODE = 'P0001';
    END IF;
    IF v_caller IS DISTINCT FROM 'owner' THEN
        IF v_caller IS DISTINCT FROM 'active' OR NOT EXISTS (
            SELECT 1 FROM spiam_geteffectivepermissions(p_caller, p_farmid) e
            WHERE e.permissionkey = 'office.employee-status.edit') THEN
            RAISE EXCEPTION 'Forbidden: you need Suspend or Terminate Employee for this company.' USING ERRCODE = '42501';
        END IF;
        SELECT COALESCE(u.isadmin, FALSE) INTO v_isadmin FROM aspnetusers u WHERE u.id = p_userid;
        IF v_isadmin AND fniam_orgowner(p_caller) IS DISTINCT FROM p_caller THEN
            RAISE EXCEPTION 'Only the organisation owner can change an administrator''s access.' USING ERRCODE = '42501';
        END IF;
    END IF;
END
$$;

-- When the person has no company left that they can open now, end every
-- session at once (the 507 watermark; its trigger also clears refresh tokens).
CREATE OR REPLACE FUNCTION fnemployee_endsessionsifnoaccess(p_userid text, p_actor text)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
    v_now timestamp := (now() at time zone 'utc');
BEGIN
    IF fniam_hasusablemembership(p_userid) THEN RETURN FALSE; END IF;
    IF to_regclass('public.iamusersecurity') IS NULL THEN RETURN FALSE; END IF;
    INSERT INTO iamusersecurity (userid, tokensvalidfrom, updatedat, updatedby)
    VALUES (p_userid, v_now, v_now, p_actor)
    ON CONFLICT (userid) DO UPDATE SET tokensvalidfrom = v_now, updatedat = v_now, updatedby = p_actor;
    UPDATE iamsessions SET revokedat = v_now, revokedby = p_actor
    WHERE  userid = p_userid AND revokedat IS NULL;
    RETURN TRUE;
END
$$;

-- Mark the payroll staff record(s) linked to this login active or inactive at
-- one company, so the person drops out of (or returns to) new assignments.
-- History rows are untouched; the staff row is never deleted.
CREATE OR REPLACE FUNCTION fnemployee_setstaffactive(p_userid text, p_farmid text, p_active boolean)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    v_t record;
    v_n integer := 0;
BEGIN
    SELECT * INTO v_t FROM fnstaff_table(p_farmid);
    IF v_t.tablename IS NULL THEN RETURN 0; END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = v_t.tablename AND column_name = 'userid')
       OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = v_t.tablename AND column_name = 'isactive') THEN
        RETURN 0;
    END IF;
    EXECUTE format('UPDATE public.%I SET isactive = $1 WHERE farmid IN ($2, $3) AND userid = $4 AND isactive IS DISTINCT FROM $1',
                   v_t.tablename)
    USING p_active, p_farmid, fnfarm_canonical(p_farmid), p_userid;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    RETURN v_n;
EXCEPTION WHEN undefined_table OR undefined_column THEN
    RETURN 0;
END
$$;

-- Lock and return the membership row(s) for one person at one company.
CREATE OR REPLACE FUNCTION fnemployee_lockmembership(p_userid text, p_farm text)
RETURNS SETOF userfarms
LANGUAGE sql
AS $$
    SELECT uf.* FROM userfarms uf
    WHERE  uf.userid = p_userid
      AND  uf.farmid IN (SELECT f.id FROM farms f WHERE f.id = p_farm
                         UNION SELECT f.farmid FROM farms f WHERE f.id = p_farm AND f.farmid IS NOT NULL)
    FOR UPDATE
$$;

-- ---------------------------------------------------------------------------
-- 4. Suspend
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_suspend(
    p_calleruserid text, p_userid text, p_farmid text,
    p_startsat timestamp DEFAULT NULL, p_until timestamp DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS TABLE(status text, accessendsat timestamp, suspendeduntil timestamp, sessionsended boolean)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now    timestamp := (now() at time zone 'utc');
    v_farm   text := fnfarm_canonical(p_farmid);
    v_start  timestamp := COALESCE(p_startsat, (now() at time zone 'utc'));
    v_cur    text;
    v_ended  boolean := FALSE;
BEGIN
    PERFORM fnemployee_assertmaychange(p_calleruserid, p_userid, v_farm);
    PERFORM 1 FROM fnemployee_lockmembership(p_userid, v_farm);
    v_cur := fniam_membership(p_userid, v_farm);

    IF v_cur = 'terminated' THEN
        RAISE EXCEPTION 'This employee has been terminated. Use Rehire instead.' USING ERRCODE = 'P0001';
    END IF;
    IF p_until IS NOT NULL AND p_until <= v_start THEN
        RAISE EXCEPTION 'The suspension must end after it starts.' USING ERRCODE = 'P0001';
    END IF;

    IF v_start <= v_now THEN
        UPDATE userfarms uf
        SET    status = 'suspended', statuschangedat = v_now, statuschangedby = p_calleruserid,
               statusreason = left(p_reason, 400), suspendeduntil = p_until,
               accessendsat = NULL, accessendstatus = NULL
        WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));
        v_ended := fnemployee_endsessionsifnoaccess(p_userid, p_calleruserid);
    ELSE
        UPDATE userfarms uf
        SET    accessendsat = v_start, accessendstatus = 'suspended', suspendeduntil = p_until,
               statusreason = left(p_reason, 400), statuschangedat = v_now, statuschangedby = p_calleruserid
        WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));
    END IF;

    INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
    VALUES ('Employment', 'Suspend', p_userid, p_calleruserid, v_farm,
            left('Access suspended'
                 || CASE WHEN v_start > v_now THEN ' from ' || to_char(v_start, 'YYYY-MM-DD HH24:MI') || ' UTC' ELSE '' END
                 || CASE WHEN p_until IS NOT NULL THEN ' until ' || to_char(p_until, 'YYYY-MM-DD HH24:MI') || ' UTC' ELSE '' END
                 || COALESCE(' (' || NULLIF(p_reason, '') || ')', ''), 400));

    RETURN QUERY SELECT fniam_membership(p_userid, v_farm),
                        CASE WHEN v_start > v_now THEN v_start END, p_until, v_ended;
END
$$;

-- ---------------------------------------------------------------------------
-- 5. Reactivate: ends a suspension, or cancels a scheduled suspension or
--    termination that has not happened yet. Permissions are not touched: a
--    suspension never removed them, so the previously approved scope returns
--    and nothing more. A terminated person needs Rehire.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_reactivate(
    p_calleruserid text, p_userid text, p_farmid text, p_reason text DEFAULT NULL)
RETURNS TABLE(status text)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now  timestamp := (now() at time zone 'utc');
    v_farm text := fnfarm_canonical(p_farmid);
    v_cur  text;
    v_pending text;
BEGIN
    PERFORM fnemployee_assertmaychange(p_calleruserid, p_userid, v_farm);
    PERFORM 1 FROM fnemployee_lockmembership(p_userid, v_farm);
    v_cur := fniam_membership(p_userid, v_farm);

    IF v_cur = 'terminated' THEN
        RAISE EXCEPTION 'This employee has been terminated. Use Rehire to bring them back.' USING ERRCODE = 'P0001';
    END IF;

    SELECT uf.accessendstatus INTO v_pending FROM userfarms uf
    WHERE uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm))
      AND uf.accessendsat IS NOT NULL
    LIMIT 1;

    IF v_cur = 'active' AND v_pending IS NULL THEN
        RAISE EXCEPTION 'This employee already has access.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE userfarms uf
    SET    status = 'active', statuschangedat = v_now, statuschangedby = p_calleruserid,
           statusreason = left(p_reason, 400), accessendsat = NULL, accessendstatus = NULL, suspendeduntil = NULL
    WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));

    -- A cancelled scheduled termination re-opens the period it had closed.
    IF v_pending = 'terminated' THEN
        UPDATE employeeemployment e
        SET    endedon = NULL, endsat = NULL, endreason = NULL, endnotes = NULL, endedby = NULL, endrecordedat = NULL
        WHERE  e.id = (SELECT e2.id FROM employeeemployment e2
                       WHERE e2.userid = p_userid AND e2.farmid = v_farm AND e2.accessrevokedat IS NULL
                       ORDER BY e2.startedon DESC, e2.id DESC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM employeeemployment e3
                          WHERE e3.userid = p_userid AND e3.farmid = v_farm AND e3.endrecordedat IS NULL);
    END IF;

    INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
    VALUES ('Employment', 'Reactivate', p_userid, p_calleruserid, v_farm,
            left(CASE WHEN v_cur = 'suspended' THEN 'Suspension ended, access restored'
                      WHEN v_pending = 'terminated' THEN 'Scheduled termination cancelled'
                      ELSE 'Scheduled suspension cancelled' END
                 || COALESCE(' (' || NULLIF(p_reason, '') || ')', ''), 400));

    RETURN QUERY SELECT fniam_membership(p_userid, v_farm);
END
$$;

-- ---------------------------------------------------------------------------
-- 6. Terminate
--    p_effectiveat: when employment ends (UTC). p_revokenow: end system access
--    immediately even if employment ends later. Access otherwise ends at
--    p_effectiveat, evaluated on every request.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_terminate(
    p_calleruserid text, p_userid text, p_farmid text,
    p_effectiveat timestamp, p_revokenow boolean DEFAULT FALSE,
    p_reason text DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS TABLE(status text, accessendsat timestamp, sessionsended boolean)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now    timestamp := (now() at time zone 'utc');
    v_farm   text := fnfarm_canonical(p_farmid);
    v_eff    timestamp := COALESCE(p_effectiveat, (now() at time zone 'utc'));
    v_cur    text;
    v_now_ends boolean;
    v_ended  boolean := FALSE;
    v_period bigint;
BEGIN
    PERFORM fnemployee_assertmaychange(p_calleruserid, p_userid, v_farm);
    PERFORM 1 FROM fnemployee_lockmembership(p_userid, v_farm);
    v_cur := fniam_membership(p_userid, v_farm);

    IF v_cur = 'terminated' THEN
        RAISE EXCEPTION 'This employee is already terminated at this company.' USING ERRCODE = 'P0001';
    END IF;
    IF p_reason IS NOT NULL AND p_reason NOT IN ('resignation', 'end_of_contract', 'dismissal', 'retirement', 'other') THEN
        RAISE EXCEPTION 'Unknown termination reason.' USING ERRCODE = 'P0001';
    END IF;

    v_now_ends := COALESCE(p_revokenow, FALSE) OR v_eff <= v_now;

    IF v_now_ends THEN
        UPDATE userfarms uf
        SET    status = 'terminated', statuschangedat = v_now, statuschangedby = p_calleruserid,
               statusreason = left(COALESCE(p_reason, 'other'), 400),
               accessendsat = NULL, accessendstatus = NULL, suspendeduntil = NULL
        WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));
        PERFORM fnemployee_setstaffactive(p_userid, v_farm, FALSE);
        v_ended := fnemployee_endsessionsifnoaccess(p_userid, p_calleruserid);
    ELSE
        UPDATE userfarms uf
        SET    accessendsat = v_eff, accessendstatus = 'terminated', statuschangedat = v_now,
               statuschangedby = p_calleruserid, statusreason = left(COALESCE(p_reason, 'other'), 400)
        WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm));
    END IF;

    -- Close the open employment period (create one if the person predates 636).
    SELECT e.id INTO v_period FROM employeeemployment e
    WHERE  e.userid = p_userid AND e.farmid = v_farm AND e.endrecordedat IS NULL
    FOR UPDATE;
    IF v_period IS NULL THEN
        INSERT INTO employeeemployment (userid, farmid, startedon)
        SELECT p_userid, v_farm, COALESCE(MIN(uf.createdat), v_now)::date FROM userfarms uf
        WHERE uf.userid = p_userid AND uf.farmid IN (v_farm, (SELECT f.farmid FROM farms f WHERE f.id = v_farm))
        RETURNING id INTO v_period;
    END IF;
    UPDATE employeeemployment
    SET    endedon = v_eff::date, endsat = v_eff, endreason = COALESCE(p_reason, 'other'),
           endnotes = left(p_notes, 1000), endedby = p_calleruserid, endrecordedat = v_now,
           accessrevokedat = CASE WHEN v_now_ends THEN v_now END
    WHERE  id = v_period;

    INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
    VALUES ('Employment', 'Terminate', p_userid, p_calleruserid, v_farm,
            left('Terminated, effective ' || to_char(v_eff, 'YYYY-MM-DD HH24:MI') || ' UTC'
                 || CASE WHEN v_now_ends THEN '; access ended now' ELSE '; access ends then' END
                 || ' (' || replace(COALESCE(p_reason, 'other'), '_', ' ') || ')', 400));

    RETURN QUERY SELECT fniam_membership(p_userid, v_farm), CASE WHEN NOT v_now_ends THEN v_eff END, v_ended;
END
$$;

-- ---------------------------------------------------------------------------
-- 7. Rehire: a new employment period with NO carried-over access. The
--    company's page grants and roles for this person are cleared, so the
--    administrator gives access again deliberately (the UI opens Page Access
--    straight after). Org-wide admin rights go too unless the person is still
--    active at another company of the same organisation.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_rehire(
    p_calleruserid text, p_userid text, p_farmid text,
    p_startedon date DEFAULT NULL, p_notes text DEFAULT NULL)
RETURNS TABLE(status text, periodid bigint, grantscleared integer)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now   timestamp := (now() at time zone 'utc');
    v_farm  text := fnfarm_canonical(p_farmid);
    v_alt   text;
    v_cur   text;
    v_org   text;
    v_n     integer := 0;
    v_m     integer := 0;
    v_pid   bigint;
BEGIN
    PERFORM fnemployee_assertmaychange(p_calleruserid, p_userid, v_farm);
    PERFORM 1 FROM fnemployee_lockmembership(p_userid, v_farm);
    v_cur := fniam_membership(p_userid, v_farm);
    IF v_cur IS DISTINCT FROM 'terminated' THEN
        RAISE EXCEPTION 'Only a terminated employee can be rehired.' USING ERRCODE = 'P0001';
    END IF;
    SELECT f.farmid INTO v_alt FROM farms f WHERE f.id = v_farm;

    -- Settle any period still waiting for its end (a past scheduled termination).
    UPDATE employeeemployment e SET accessrevokedat = COALESCE(e.accessrevokedat, e.endsat, v_now)
    WHERE  e.userid = p_userid AND e.farmid = v_farm AND e.accessrevokedat IS NULL AND e.endrecordedat IS NOT NULL;
    -- A period never closed (terminated through the old dropdown): close it now.
    UPDATE employeeemployment e
    SET    endedon = COALESCE(e.endedon, v_now::date), endsat = COALESCE(e.endsat, v_now),
           endreason = COALESCE(e.endreason, 'other'), endrecordedat = v_now, accessrevokedat = COALESCE(e.accessrevokedat, v_now),
           endedby = COALESCE(e.endedby, p_calleruserid)
    WHERE  e.userid = p_userid AND e.farmid = v_farm AND e.endrecordedat IS NULL;

    IF to_regclass('public.iamuserpermissions') IS NOT NULL THEN
        DELETE FROM iamuserpermissions p WHERE p.userid = p_userid AND p.farmid IN (v_farm, v_alt);
        GET DIAGNOSTICS v_n = ROW_COUNT;
    END IF;
    IF to_regclass('public.iamuserroles') IS NOT NULL THEN
        DELETE FROM iamuserroles r WHERE r.userid = p_userid AND r.farmid IN (v_farm, v_alt);
        GET DIAGNOSTICS v_m = ROW_COUNT;
        v_n := v_n + v_m;
    END IF;

    v_org := fniam_orgowner(p_userid);
    IF NOT EXISTS (
        SELECT 1 FROM userfarms uf JOIN farms f ON (f.id = uf.farmid OR f.farmid = uf.farmid)
        WHERE uf.userid = p_userid AND f.id <> v_farm AND f.owneruserid = v_org
          AND fnuserfarm_status(uf.status, uf.accessendsat, uf.accessendstatus, uf.suspendeduntil) = 'active') THEN
        IF to_regclass('public.iamuserroles') IS NOT NULL THEN
            DELETE FROM iamuserroles r WHERE r.userid = p_userid AND r.farmid IS NULL;
            GET DIAGNOSTICS v_m = ROW_COUNT;
            v_n := v_n + v_m;
        END IF;
        UPDATE aspnetusers u SET isadmin = FALSE WHERE u.id = p_userid AND COALESCE(u.isadmin, FALSE);
    END IF;

    UPDATE userfarms uf
    SET    status = 'active', statuschangedat = v_now, statuschangedby = p_calleruserid,
           statusreason = 'rehired', accessendsat = NULL, accessendstatus = NULL, suspendeduntil = NULL
    WHERE  uf.userid = p_userid AND uf.farmid IN (v_farm, v_alt);

    INSERT INTO employeeemployment (userid, farmid, startedon, startedby, notes)
    VALUES (p_userid, v_farm, COALESCE(p_startedon, v_now::date), p_calleruserid, left(p_notes, 1000))
    RETURNING id INTO v_pid;

    PERFORM fnemployee_setstaffactive(p_userid, v_farm, TRUE);

    INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
    VALUES ('Employment', 'Rehire', p_userid, p_calleruserid, v_farm,
            left('Rehired from ' || to_char(COALESCE(p_startedon, v_now::date), 'YYYY-MM-DD')
                 || '; earlier access cleared (' || v_n || ' grant(s)), to be given again', 400));

    RETURN QUERY SELECT fniam_membership(p_userid, v_farm), v_pid, v_n;
END
$$;

-- ---------------------------------------------------------------------------
-- 8. The old status dropdown (507) keeps working but follows the same rules:
--    no direct terminated -> active (that is a rehire), and it records periods.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spiam_membership_setstatus(
    p_calleruserid text, p_userid text, p_farmid text, p_status text, p_reason text DEFAULT NULL)
RETURNS TABLE(status text)
LANGUAGE plpgsql
AS $$
DECLARE
    v_cur text;
BEGIN
    IF p_status NOT IN ('active', 'suspended', 'terminated') THEN
        RAISE EXCEPTION 'Status must be active, suspended or terminated.' USING ERRCODE = 'P0001';
    END IF;
    v_cur := fniam_membership(p_userid, p_farmid);
    IF p_status = v_cur THEN
        RETURN QUERY SELECT v_cur;
        RETURN;
    END IF;

    IF p_status = 'suspended' THEN
        RETURN QUERY SELECT s.status FROM spemployee_suspend(p_calleruserid, p_userid, p_farmid, NULL, NULL, p_reason) s;
    ELSIF p_status = 'terminated' THEN
        RETURN QUERY SELECT s.status FROM spemployee_terminate(p_calleruserid, p_userid, p_farmid,
                                                               (now() at time zone 'utc'), TRUE, 'other', p_reason) s;
    ELSIF v_cur = 'terminated' THEN
        RAISE EXCEPTION 'This employee has been terminated. Use Rehire on the Employees page so their access is reviewed.' USING ERRCODE = 'P0001';
    ELSE
        RETURN QUERY SELECT s.status FROM spemployee_reactivate(p_calleruserid, p_userid, p_farmid, p_reason) s;
    END IF;
END
$$;

-- Memberships with the status that applies now and anything scheduled.
DROP FUNCTION IF EXISTS spiam_getmemberships(text);
CREATE OR REPLACE FUNCTION spiam_getmemberships(p_userid text)
RETURNS TABLE(farmid text, farmname text, farmtype text, status text, statuschangedat timestamp, statusreason text,
              accessendsat timestamp, accessendstatus text, suspendeduntil timestamp)
LANGUAGE sql
STABLE
AS $$
    SELECT f.id::text, f.name::text, f.type::text,
           fnuserfarm_status(uf.status, uf.accessendsat, uf.accessendstatus, uf.suspendeduntil)::text,
           uf.statuschangedat, uf.statusreason::text,
           CASE WHEN uf.accessendsat > (now() at time zone 'utc') THEN uf.accessendsat END,
           CASE WHEN uf.accessendsat > (now() at time zone 'utc') THEN uf.accessendstatus::text END,
           CASE WHEN uf.suspendeduntil > (now() at time zone 'utc') THEN uf.suspendeduntil END
    FROM userfarms uf
    JOIN farms f ON (f.id = uf.farmid OR f.farmid = uf.farmid) AND NOT COALESCE(f.isdeleted, FALSE)
    WHERE uf.userid = p_userid
    ORDER BY f.name
$$;

-- ---------------------------------------------------------------------------
-- 9. Scheduled changes become stored ones (run by the Farm API worker).
--    Authorization never depends on this having run.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spemployee_applyscheduled()
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    v_now timestamp := (now() at time zone 'utc');
    r     record;
    v_n   integer := 0;
    v_farm text;
BEGIN
    -- Due terminations and suspensions.
    FOR r IN
        SELECT uf.userid, uf.farmid, uf.accessendstatus, uf.statuschangedby
        FROM   userfarms uf
        WHERE  uf.accessendsat IS NOT NULL AND uf.accessendsat <= v_now AND uf.status <> 'terminated'
        FOR UPDATE SKIP LOCKED
    LOOP
        v_farm := COALESCE(fnfarm_canonical(r.farmid), r.farmid);
        UPDATE userfarms uf
        SET    status = r.accessendstatus, statuschangedat = v_now,
               accessendsat = NULL, accessendstatus = NULL,
               suspendeduntil = CASE WHEN r.accessendstatus = 'suspended' THEN uf.suspendeduntil END
        WHERE  uf.userid = r.userid AND uf.farmid = r.farmid;
        IF r.accessendstatus = 'terminated' THEN
            UPDATE employeeemployment e SET accessrevokedat = COALESCE(e.endsat, v_now)
            WHERE  e.userid = r.userid AND e.farmid = v_farm AND e.endrecordedat IS NOT NULL AND e.accessrevokedat IS NULL;
            PERFORM fnemployee_setstaffactive(r.userid, v_farm, FALSE);
        END IF;
        PERFORM fnemployee_endsessionsifnoaccess(r.userid, 'system');
        INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
        VALUES ('Employment', CASE WHEN r.accessendstatus = 'terminated' THEN 'Terminate' ELSE 'Suspend' END,
                r.userid, 'system', v_farm, 'Scheduled ' || r.accessendstatus || ' took effect');
        v_n := v_n + 1;
    END LOOP;

    -- Suspensions that have run their course.
    FOR r IN
        SELECT uf.userid, uf.farmid
        FROM   userfarms uf
        WHERE  uf.status = 'suspended' AND uf.suspendeduntil IS NOT NULL AND uf.suspendeduntil <= v_now
        FOR UPDATE SKIP LOCKED
    LOOP
        UPDATE userfarms uf SET status = 'active', statuschangedat = v_now, suspendeduntil = NULL
        WHERE  uf.userid = r.userid AND uf.farmid = r.farmid;
        INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail)
        VALUES ('Employment', 'Reactivate', r.userid, 'system', COALESCE(fnfarm_canonical(r.farmid), r.farmid),
                'Suspension ended on its end date');
        v_n := v_n + 1;
    END LOOP;

    RETURN v_n;
END
$$;

-- ---------------------------------------------------------------------------
-- 10. Read side for the Employees screen
-- ---------------------------------------------------------------------------

-- Status of every staff member at every company of the caller's organisation
-- that the caller can see (owner: all; others: companies they are active in).
CREATE OR REPLACE FUNCTION spemployee_statuses(p_calleruserid text)
RETURNS TABLE(userid text, farmid text, farmname text, status text,
              accessendsat timestamp, accessendstatus text, suspendeduntil timestamp,
              statusreason text, statuschangedat timestamp, lastloginat timestamp)
LANGUAGE sql
STABLE
AS $$
    WITH org AS (SELECT fniam_orgowner(p_calleruserid) AS owner),
    visible AS (
        SELECT f.id, f.farmid, f.name
        FROM   farms f, org
        WHERE  f.owneruserid = org.owner AND NOT COALESCE(f.isdeleted, FALSE)
          AND (org.owner = p_calleruserid OR fniam_membership(p_calleruserid, f.id) IN ('owner', 'active'))
    )
    SELECT uf.userid::text, v.id::text, v.name::text,
           fnuserfarm_status(uf.status, uf.accessendsat, uf.accessendstatus, uf.suspendeduntil)::text,
           CASE WHEN uf.accessendsat > (now() at time zone 'utc') THEN uf.accessendsat END,
           CASE WHEN uf.accessendsat > (now() at time zone 'utc') THEN uf.accessendstatus::text END,
           CASE WHEN uf.suspendeduntil > (now() at time zone 'utc') THEN uf.suspendeduntil END,
           uf.statusreason::text, uf.statuschangedat,
           u.lastloginatutc
    FROM   userfarms uf
    JOIN   visible v ON uf.farmid IN (v.id, v.farmid)
    JOIN   aspnetusers u ON u.id = uf.userid AND COALESCE(u.isstaff, FALSE)
$$;

-- Employment periods for one person at the companies the caller can see.
CREATE OR REPLACE FUNCTION spemployee_periods(p_calleruserid text, p_userid text)
RETURNS TABLE(id bigint, farmid text, farmname text, startedon date, endedon date, endsat timestamp,
              endreason text, endnotes text, accessrevokedat timestamp, endrecordedat timestamp)
LANGUAGE sql
STABLE
AS $$
    SELECT e.id, f.id::text, f.name::text, e.startedon, e.endedon, e.endsat,
           e.endreason::text, e.endnotes::text, e.accessrevokedat, e.endrecordedat
    FROM   employeeemployment e
    JOIN   farms f ON f.id = e.farmid
    WHERE  e.userid = p_userid
      AND  f.owneruserid = fniam_orgowner(p_calleruserid)
      AND  (fniam_orgowner(p_calleruserid) = p_calleruserid
            OR fniam_membership(p_calleruserid, f.id) IN ('owner', 'active'))
    ORDER BY f.name, e.startedon DESC, e.id DESC
$$;

-- What is still open for this person at this company: loans and advances
-- with a balance. Informational only; termination does not depend on it.
CREATE OR REPLACE FUNCTION spemployee_outstanding(p_userid text, p_farmid text)
RETURNS TABLE(kind text, itemcount integer, balance numeric)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_farm  text := fnfarm_canonical(p_farmid);
    v_type  text;
    v_map   record;
    v_cnt   integer;
    v_bal   numeric;
BEGIN
    SELECT f.type INTO v_type FROM farms f WHERE f.id = v_farm;
    SELECT * INTO v_map FROM (VALUES
        ('Poultry',    'poultryemployeeloans',  'poultrystaffid',    'poultrystaff',    'poultrystaffid'),
        ('Water',      'wateremployeeloans',    'waterstaffid',      'waterstaff',      'waterstaffid'),
        ('Generic',    'genericemployeeloans',  'genericstaffid',    'genericstaff',    'genericstaffid'),
        ('Hotel',      'hotelemployeeloans',    'hotelstaffid',      'hotelstaff',      'hotelstaffid'),
        ('Restaurant', 'restaurantstaffloans',  'restaurantstaffid', 'restaurantstaff', 'restaurantstaffid'))
        AS t(type, loans, loanstaffcol, staff, staffcol)
    WHERE t.type = v_type;
    IF v_map.loans IS NULL THEN RETURN; END IF;

    BEGIN
        EXECUTE format(
            'SELECT COUNT(*)::int, COALESCE(SUM(l.outstandingbalance), 0)
               FROM public.%1$I l
               JOIN public.%3$I s ON s.%4$I = l.%2$I
              WHERE l.farmid IN ($1, $2) AND s.userid = $3
                AND COALESCE(l.outstandingbalance, 0) > 0
                AND lower(COALESCE(l.status, '''')) NOT IN (''reversed'', ''cancelled'', ''paid'', ''closed'', ''draft'')',
            v_map.loans, v_map.loanstaffcol, v_map.staff, v_map.staffcol)
        INTO v_cnt, v_bal
        USING v_farm, p_farmid, p_userid;
    EXCEPTION WHEN undefined_table OR undefined_column THEN
        RETURN;
    END;

    IF v_cnt > 0 THEN
        RETURN QUERY SELECT 'Employee loans and advances'::text, v_cnt, v_bal;
    END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 11. The company switcher lists only companies the person can open now.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spcompany_getbyuserid(p_userid text)
RETURNS TABLE(farmid text, name text, type text, owneruserid text, email text, phonenumber text,
              createdat timestamp without time zone, updatedat timestamp without time zone, role text)
LANGUAGE plpgsql
AS $$
BEGIN
    RETURN QUERY
    SELECT f.farmid::text, f.name::text, f.type::text, f.owneruserid::text, f.email::text, f.phonenumber::text,
           f.createdat, f.updatedat, uf.role::text
    FROM   farms f
    INNER  JOIN userfarms uf ON uf.farmid = f.farmid
    WHERE  uf.userid = p_userid AND f.isdeleted = FALSE
      AND  (f.owneruserid = p_userid
            OR fnuserfarm_status(uf.status, uf.accessendsat, uf.accessendstatus, uf.suspendeduntil) = 'active')
    UNION
    SELECT f.farmid::text, f.name::text, f.type::text, f.owneruserid::text, f.email::text, f.phonenumber::text,
           f.createdat, f.updatedat, 'Admin'::text AS role
    FROM   farms f
    WHERE  f.owneruserid = p_userid AND f.isdeleted = FALSE
      AND  NOT EXISTS (SELECT 1 FROM userfarms uf2 WHERE uf2.farmid = f.farmid AND uf2.userid = p_userid)
    ORDER  BY 2;
END;
$$;

COMMIT;
