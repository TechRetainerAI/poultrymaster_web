-- =============================================================================
-- 544  Contracts get their own numbers: CNT-0001, CNT-0002 ...
-- =============================================================================
-- Projects keep PRJ-0001 ...; contracts now count separately with CNT-. Each
-- prefix has its own sequence per company.
--
-- User decisions (2026-12-01):
--   * existing contracts are RENUMBERED to CNT-, in the order they were
--     created; projects keep their PRJ numbers (gaps stay where contracts were);
--   * switching a record between Project and Contract gives it the next number
--     of the new kind.
--
-- Only genericprojects.projectnumber holds the number: everything else links by
-- genericprojectid and builds labels when read, so no link breaks.
-- Idempotent: re-running renumbers nothing that is already CNT-.
-- =============================================================================

BEGIN;

-- The number a record had before it was renumbered (or switched kind). Kept
-- so an old number is never handed to a different record later, and so it can
-- still be looked up.
ALTER TABLE genericprojects ADD COLUMN IF NOT EXISTS previousprojectnumber text;

-- One function, with the kind. The old one-argument version is dropped so a
-- call can never be ambiguous; save() below is its only caller.
DROP FUNCTION IF EXISTS public.fngenericproject_nextnumber(text);

CREATE OR REPLACE FUNCTION public.fngenericproject_nextnumber(p_farmid text, p_kind text DEFAULT 'Project')
RETURNS text
LANGUAGE plpgsql
AS $function$
DECLARE
    v_prefix text := CASE WHEN p_kind = 'Contract' THEN 'CNT' ELSE 'PRJ' END;
    v_n      integer;
BEGIN
    -- Same lock as before: both kinds share it, which is harmless and simple.
    PERFORM pg_advisory_xact_lock(hashtext('genericproject_number:' || p_farmid));
    -- Numbers given before (previousprojectnumber) count too: a number is
    -- never reused for a different record.
    SELECT COALESCE(MAX(n), 0) + 1 INTO v_n
    FROM (
        SELECT NULLIF(substring(projectnumber FROM '^' || v_prefix || '-(\d+)$'), '')::int AS n
        FROM genericprojects WHERE farmid = p_farmid
        UNION ALL
        SELECT NULLIF(substring(previousprojectnumber FROM '^' || v_prefix || '-(\d+)$'), '')::int
        FROM genericprojects WHERE farmid = p_farmid
    ) x;
    RETURN v_prefix || '-' || lpad(v_n::text, 4, '0');
END
$function$;

CREATE OR REPLACE FUNCTION public.spgenericproject_save(p_farmid text, p_project jsonb, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_id       integer := NULLIF(p_project->>'projectId', '')::int;
    v_name     text    := btrim(COALESCE(p_project->>'name', ''));
    v_kind     text    := COALESCE(NULLIF(btrim(p_project->>'kind'), ''), 'Project');
    v_status   text    := NULLIF(btrim(p_project->>'status'), '');
    v_customer integer := NULLIF(p_project->>'customerId', '')::int;
    v_manager  integer := NULLIF(p_project->>'managerStaffId', '')::int;
    v_ext      text    := NULLIF(btrim(p_project->>'externalContractNumber'), '');
    v_start    date    := NULLIF(p_project->>'startDate', '')::date;
    v_expend   date    := NULLIF(p_project->>'expectedEndDate', '')::date;
    v_actend   date    := NULLIF(p_project->>'actualEndDate', '')::date;
    v_old      genericprojects;
BEGIN
    IF v_name = '' THEN
        RAISE EXCEPTION 'Give the project or contract a name.' USING ERRCODE = 'P0001';
    END IF;
    IF v_kind NOT IN ('Project', 'Contract') THEN
        RAISE EXCEPTION 'Choose Project or Contract.' USING ERRCODE = 'P0001';
    END IF;
    IF v_status IS NOT NULL AND v_status NOT IN ('Draft', 'Planned', 'Active', 'OnHold', 'Completed', 'Cancelled') THEN
        RAISE EXCEPTION 'That status is not one of Draft, Planned, Active, On hold, Completed or Cancelled.' USING ERRCODE = 'P0001';
    END IF;
    IF v_customer IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM genericcustomers WHERE farmid = p_farmid AND genericcustomerid = v_customer) THEN
        RAISE EXCEPTION 'That customer was not found in this company.' USING ERRCODE = 'P0001';
    END IF;
    IF v_manager IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM genericstaff WHERE farmid = p_farmid AND genericstaffid = v_manager) THEN
        RAISE EXCEPTION 'That staff member was not found in this company.' USING ERRCODE = 'P0001';
    END IF;
    IF v_start IS NOT NULL AND v_expend IS NOT NULL AND v_expend < v_start THEN
        RAISE EXCEPTION 'The expected completion date is before the start date.' USING ERRCODE = 'P0001';
    END IF;
    IF v_start IS NOT NULL AND v_actend IS NOT NULL AND v_actend < v_start THEN
        RAISE EXCEPTION 'The actual completion date is before the start date.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE((p_project->>'awardValue')::numeric, 0) < 0
       OR COALESCE((p_project->>'approvedBudget')::numeric, 0) < 0
       OR COALESCE((p_project->>'estimatedDirectCost')::numeric, 0) < 0
       OR COALESCE((p_project->>'estimatedOverhead')::numeric, 0) < 0
       OR COALESCE((p_project->>'workingCapitalNeeded')::numeric, 0) < 0 THEN
        RAISE EXCEPTION 'Amounts cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    IF v_ext IS NOT NULL AND EXISTS (
        SELECT 1 FROM genericprojects WHERE farmid = p_farmid
          AND lower(externalcontractnumber) = lower(v_ext) AND genericprojectid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'Another project already uses contract number "%".', v_ext USING ERRCODE = 'P0001';
    END IF;

    IF v_id IS NULL THEN
        PERFORM fngenericproject_assertenabled(p_farmid);
        INSERT INTO genericprojects (
            farmid, projectnumber, name, kind, status, genericcustomerid, description,
            startdate, expectedenddate, actualenddate, managerstaffid, notes,
            externalcontractnumber, contractreference, contractingorganization, awarddate, awardvalue,
            approvedbudget, estimateddirectcost, estimatedoverhead, workingcapitalneeded,
            category, location, createdby)
        VALUES (
            p_farmid, fngenericproject_nextnumber(p_farmid, v_kind), v_name, v_kind, COALESCE(v_status, 'Active'),
            v_customer, NULLIF(btrim(p_project->>'description'), ''),
            v_start, v_expend, v_actend, v_manager, NULLIF(btrim(p_project->>'notes'), ''),
            v_ext, NULLIF(btrim(p_project->>'contractReference'), ''),
            NULLIF(btrim(p_project->>'contractingOrganization'), ''),
            NULLIF(p_project->>'awardDate', '')::date, NULLIF(p_project->>'awardValue', '')::numeric,
            NULLIF(p_project->>'approvedBudget', '')::numeric, NULLIF(p_project->>'estimatedDirectCost', '')::numeric,
            NULLIF(p_project->>'estimatedOverhead', '')::numeric, NULLIF(p_project->>'workingCapitalNeeded', '')::numeric,
            NULLIF(btrim(p_project->>'category'), ''), NULLIF(btrim(p_project->>'location'), ''), p_by)
        RETURNING genericprojectid INTO v_id;

        INSERT INTO genericprojectstatushistory (farmid, genericprojectid, fromstatus, tostatus, note, changedby)
        VALUES (p_farmid, v_id, NULL, COALESCE(v_status, 'Active'), 'Created', p_by);
    ELSE
        v_old := fngenericproject_require(p_farmid, v_id);
        IF v_old.status = 'Archived' THEN
            RAISE EXCEPTION 'This project is archived. Restore it before editing.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericprojects SET
            -- 544. Changing Project <-> Contract gives the next number of the
            -- new kind, so the prefix always says what it is.
            projectnumber = CASE WHEN v_kind <> v_old.kind THEN fngenericproject_nextnumber(p_farmid, v_kind)
                                 ELSE projectnumber END,
            previousprojectnumber = CASE WHEN v_kind <> v_old.kind THEN v_old.projectnumber
                                         ELSE previousprojectnumber END,
            name = v_name, kind = v_kind, genericcustomerid = v_customer,
            description = NULLIF(btrim(p_project->>'description'), ''),
            startdate = v_start, expectedenddate = v_expend, actualenddate = v_actend,
            managerstaffid = v_manager, notes = NULLIF(btrim(p_project->>'notes'), ''),
            externalcontractnumber = v_ext,
            contractreference = NULLIF(btrim(p_project->>'contractReference'), ''),
            contractingorganization = NULLIF(btrim(p_project->>'contractingOrganization'), ''),
            awarddate = NULLIF(p_project->>'awardDate', '')::date,
            awardvalue = NULLIF(p_project->>'awardValue', '')::numeric,
            approvedbudget = NULLIF(p_project->>'approvedBudget', '')::numeric,
            estimateddirectcost = NULLIF(p_project->>'estimatedDirectCost', '')::numeric,
            estimatedoverhead = NULLIF(p_project->>'estimatedOverhead', '')::numeric,
            workingcapitalneeded = NULLIF(p_project->>'workingCapitalNeeded', '')::numeric,
            category = NULLIF(btrim(p_project->>'category'), ''),
            location = NULLIF(btrim(p_project->>'location'), ''),
            updatedby = p_by, updatedat = (now() at time zone 'utc')
        WHERE genericprojectid = v_id AND farmid = p_farmid;

        IF v_status IS NOT NULL AND v_status <> v_old.status THEN
            PERFORM spgenericproject_setstatus(p_farmid, v_id, v_status, NULL, p_by);
        END IF;
    END IF;
    RETURN v_id;
END
$function$;

CREATE OR REPLACE FUNCTION public.spgenericproject_list(p_farmid text, p_filter jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_search   text    := NULLIF(btrim(COALESCE(p_filter->>'search', '')), '');
    v_status   text    := NULLIF(btrim(COALESCE(p_filter->>'status', '')), '');
    v_kind     text    := NULLIF(btrim(COALESCE(p_filter->>'kind', '')), '');
    v_customer integer := NULLIF(p_filter->>'customerId', '')::int;
    v_size     integer := LEAST(GREATEST(COALESCE(NULLIF(p_filter->>'pageSize', '')::int, 25), 1), 200);
    v_page     integer := GREATEST(COALESCE(NULLIF(p_filter->>'page', '')::int, 1), 1);
    v_total    integer;
    v_rows     jsonb;
BEGIN
    WITH f AS (
        SELECT p.* FROM genericprojects p
        WHERE p.farmid = p_farmid
          AND (v_status = 'All' OR (v_status IS NULL AND p.status <> 'Archived') OR p.status = v_status)
          AND (v_kind IS NULL OR p.kind = v_kind)
          AND (v_customer IS NULL OR p.genericcustomerid = v_customer)
          AND (v_search IS NULL OR p.name ILIKE '%' || v_search || '%'
               OR p.projectnumber ILIKE '%' || v_search || '%'
               -- 544: a contract renumbered from PRJ- is still found by its old number.
               OR p.previousprojectnumber ILIKE '%' || v_search || '%'
               OR p.externalcontractnumber ILIKE '%' || v_search || '%'
               OR p.contractingorganization ILIKE '%' || v_search || '%'
               OR p.category ILIKE '%' || v_search || '%')
    )
    SELECT (SELECT count(*) FROM f),
           COALESCE((SELECT jsonb_agg(fngenericproject_json(x) ORDER BY x.createdat DESC, x.genericprojectid DESC)
                     FROM (SELECT * FROM f ORDER BY createdat DESC, genericprojectid DESC
                           LIMIT v_size OFFSET (v_page - 1) * v_size) x), '[]'::jsonb)
      INTO v_total, v_rows;

    RETURN jsonb_build_object('items', v_rows, 'total', v_total, 'page', v_page, 'pageSize', v_size,
                              'enabled', fngenericproject_enabled(p_farmid));
END
$function$;

-- Existing contracts: PRJ-nnnn -> CNT-nnnn, numbered per company in the order
-- they were created. Done in one statement, so the unique index on
-- (farmid, lower(projectnumber)) is checked once at the end.
WITH c AS (
    SELECT p.genericprojectid,
           'CNT-' || lpad((
               COALESCE((SELECT MAX(NULLIF(substring(x.projectnumber FROM '^CNT-(\d+)$'), '')::int)
                         FROM genericprojects x WHERE x.farmid = p.farmid), 0)
               + row_number() OVER (PARTITION BY p.farmid ORDER BY p.createdat, p.genericprojectid))::text, 4, '0') AS newno
    FROM genericprojects p
    WHERE p.kind = 'Contract' AND p.projectnumber ~ '^PRJ-[0-9]+$'
)
UPDATE genericprojects p
SET    previousprojectnumber = p.projectnumber,
       projectnumber = c.newno
FROM   c
WHERE  p.genericprojectid = c.genericprojectid;

COMMIT;
