-- 667: Project budgets, phase 4 -- learning from history.
--
-- 1. genericprojectbudgettemplates -- a company's saved budget shapes (amounts
--    and line items per category). No spread: milestones belong to one project.
--    Saved from a project's budget version; deleting one only hides it.
-- 2. spgenericproject_budgetstarts -- everything the editor can start from:
--    the templates, and the other projects that have an approved budget.
--    (Copying another project reads its version with spgenericproject_budgetversion.)
-- 3. spgenericproject_budgethistory -- how each budget line came out on the
--    company's FINISHED projects (status Completed): committed actual against
--    the approved budget, summed over those projects. The editor turns this
--    into "Labour usually runs 18% over on your projects".
--
-- The plain-English summary is built in the web app from figures the Budget
-- tab already has (lib/generic-projects/budget-intelligence.ts).

BEGIN;

CREATE TABLE IF NOT EXISTS genericprojectbudgettemplates (
    genericprojectbudgettemplateid serial PRIMARY KEY,
    farmid       text      NOT NULL,
    name         text      NOT NULL,
    description  text      NULL,
    lines        jsonb     NOT NULL,
    sourceprojectid integer NULL,
    sourceversion   integer NULL,
    isdeleted    boolean   NOT NULL DEFAULT FALSE,
    createdby    text      NULL,
    createdat    timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    deletedby    text      NULL,
    deletedat    timestamp NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericprojectbudgettemplates_name
    ON genericprojectbudgettemplates (farmid, lower(name)) WHERE NOT isdeleted;

-- Save a project's budget version as a template (its amounts and line items).
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetsavetemplate(
    p_farmid text, p_projectid integer, p_version integer, p_name text, p_description text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v jsonb; v_id integer; v_name text := btrim(COALESCE(p_name, ''));
BEGIN
    PERFORM fngenericproject_assertenabled(p_farmid);
    IF v_name = '' THEN
        RAISE EXCEPTION 'Give the template a name.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericprojectbudgettemplates WHERE farmid = p_farmid AND lower(name) = lower(v_name) AND NOT isdeleted) THEN
        RAISE EXCEPTION 'A template called "%" already exists.', v_name USING ERRCODE = 'P0001';
    END IF;
    v := spgenericproject_budgetversion(p_farmid, p_projectid, p_version);
    INSERT INTO genericprojectbudgettemplates (farmid, name, description, lines, sourceprojectid, sourceversion, createdby)
    VALUES (p_farmid, v_name, NULLIF(btrim(COALESCE(p_description, '')), ''),
            COALESCE((SELECT jsonb_agg(jsonb_build_object('category', l->>'category', 'planned', (l->>'planned')::numeric,
                                                          'notes', l->'notes', 'items', l->'items'))
                      FROM jsonb_array_elements(v->'lines') l), '[]'::jsonb),
            p_projectid, p_version, p_by)
    RETURNING genericprojectbudgettemplateid INTO v_id;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericproject_budgetdeletetemplate(p_farmid text, p_templateid integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    UPDATE genericprojectbudgettemplates SET isdeleted = TRUE, deletedby = p_by, deletedat = (now() at time zone 'utc')
     WHERE genericprojectbudgettemplateid = p_templateid AND farmid = p_farmid AND NOT isdeleted;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That template was not found.' USING ERRCODE = 'P0001';
    END IF;
END
$f$;

-- Templates, and other projects with an approved budget.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetstarts(p_farmid text, p_projectid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    RETURN jsonb_build_object(
        'templates', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'templateId', t.genericprojectbudgettemplateid, 'name', t.name, 'description', t.description,
                       'lines', t.lines, 'createdBy', t.createdby, 'createdAt', t.createdat,
                       'costTotal', (SELECT sum((l->>'planned')::numeric) FROM jsonb_array_elements(t.lines) l WHERE l->>'category' <> 'Revenue'),
                       'revenue', (SELECT sum((l->>'planned')::numeric) FROM jsonb_array_elements(t.lines) l WHERE l->>'category' = 'Revenue'))
                   ORDER BY lower(t.name))
            FROM genericprojectbudgettemplates t WHERE t.farmid = p_farmid AND NOT t.isdeleted), '[]'::jsonb),
        'projects', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'projectId', g.genericprojectid, 'projectNumber', g.projectnumber, 'name', g.name, 'kind', g.kind,
                       'status', g.status, 'version', x.v,
                       'costTotal', (SELECT sum(plannedamount) FROM genericprojectbudgetlines b
                                     WHERE b.genericprojectid = g.genericprojectid AND b.version = x.v AND b.category <> 'Revenue'),
                       'revenue', (SELECT sum(plannedamount) FROM genericprojectbudgetlines b
                                   WHERE b.genericprojectid = g.genericprojectid AND b.version = x.v AND b.category = 'Revenue'))
                   ORDER BY g.createdat DESC)
            FROM genericprojects g
            CROSS JOIN LATERAL (SELECT fngenericproject_budgetapprovedversion(g.genericprojectid) AS v) x
            WHERE g.farmid = p_farmid AND g.genericprojectid <> p_projectid AND x.v IS NOT NULL), '[]'::jsonb));
END
$f$;

-- How each line came out on finished projects: committed actual vs approved budget.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgethistory(p_farmid text, p_projectid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    RETURN COALESCE((
        WITH done AS (
            SELECT g.genericprojectid AS pid, fngenericproject_budgetapprovedversion(g.genericprojectid) AS v
            FROM genericprojects g
            WHERE g.farmid = p_farmid AND g.status = 'Completed' AND g.genericprojectid <> p_projectid
        ), per AS (
            SELECT d.pid, b.category, b.plannedamount AS planned,
                   COALESCE((SELECT a.committed FROM fngenericproject_budgetactuals(p_farmid, d.pid) a WHERE a.category = b.category), 0) AS actual
            FROM done d
            JOIN genericprojectbudgetlines b ON b.genericprojectid = d.pid AND b.version = d.v
            WHERE d.v IS NOT NULL AND b.category NOT IN ('Revenue', 'Contingency') AND b.plannedamount > 0
        )
        SELECT jsonb_agg(jsonb_build_object(
                   'category', category, 'projects', n, 'planned', planned, 'actual', actual,
                   'ratio', round(actual / planned, 4)) ORDER BY category)
        FROM (SELECT category, count(*) AS n, sum(planned) AS planned, sum(actual) AS actual FROM per GROUP BY category) s
    ), '[]'::jsonb);
END
$f$;

COMMIT;
