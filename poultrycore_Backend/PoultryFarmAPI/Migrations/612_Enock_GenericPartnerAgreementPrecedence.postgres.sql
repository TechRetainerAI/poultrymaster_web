-- =============================================================================
-- 612_Enock_GenericPartnerAgreementPrecedence.postgres.sql
--
-- Partnership & Capital: profit agreement precedence and filtering, 2026-12-08.
-- Builds on 545-549, 555_Gyimah, 567, 568, 580-586. Writes no financial row,
-- changes no approved allocation, distribution, contribution or agreement.
--
-- Root cause: every resolver (fngenericpartner_sliceagreement /
-- _autoagreement and the inline copy in spgenericpartner_list) used a
-- project's own agreement ONLY when the project's partnership mode was
-- 'Custom'. Approving a project agreement never sets that mode, so a project
-- left on the default 'Inherit' with an approved, effective agreement of its
-- own was still shared by the company agreement (dev: Contract 3, AGR-0003
-- 30/70, shared 50/50 by AGR-0002). A 'Custom' project also took its first
-- project agreement for days BEFORE that agreement started.
--
-- The one rule (fngenericpartner_projectusescompany), per scope and day:
--   1 General / no project                    -> company agreement
--   2 project set to 'None' (shared in company runs only, existing config)
--                                             -> company agreement
--   3 an approved project agreement in force that day -> that agreement
--   4 'Custom' (needs its own agreement):
--        before its first approved agreement starts -> company (inherited history)
--        no approved agreement at all / a gap after one  -> its own (unchanged:
--        nothing in force = agreement required, gaps use the nearest version)
--   5 otherwise ('Inherit')                   -> company agreement
-- Company and project agreements are never combined for the same scope and day.
-- Scopes are already calculated separately (586 chains: scope x agreement
-- version x settlement period), so All Projects stays the sum of the scopes.
--
-- Also:
--   * spgenericpartner_list (partner percentages for a project filter) and
--     spgenericpartner_project (project panel: current agreement, agreement
--     list) use the same rule.
--   * spgenericpartner_agreementsfor(farm, scope, project): the Profit
--     Agreements tab for one filter -- only that scope's agreements, inherited
--     company versions marked, each with Current / Upcoming / Pending /
--     Historical / Cancelled, current first, then newest first.
--   * spgenericpartner_sharing: the agreements it used carry version, dates,
--     project and ratios; byProjectNet carries each scope's agreements and
--     partner shares (the All Projects breakdown).
-- Live bodies are patched by asserted replace on LF-normalised text.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.p612_patch(p_fn regprocedure, p_pairs text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_src text; i integer; v_n integer; v_old text; v_new text;
BEGIN
    -- the file may arrive with CRLF line ends (PowerShell apply script): normalise anchors too
    v_src := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
    FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
        v_old := replace(p_pairs[2*i-1], E'\r\n', E'\n');
        v_new := replace(p_pairs[2*i], E'\r\n', E'\n');
        v_n := (length(v_src) - length(replace(v_src, v_old, ''))) / NULLIF(length(v_old), 0);
        IF v_n IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION '612 patch of %: anchor % found % times: %', p_fn, i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;

-- ---------------------------------------------------------------- the rule
CREATE OR REPLACE FUNCTION public.fngenericpartner_projectusescompany(p_farmid text, p_projectid integer, p_day date)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
    SELECT CASE
        WHEN p_projectid IS NULL THEN TRUE
        WHEN public.fngenericpartner_projectmode(p_farmid, p_projectid) = 'None' THEN TRUE
        WHEN public.fngenericpartner_agreementon(p_farmid, p_projectid, p_day) IS NOT NULL THEN FALSE
        WHEN public.fngenericpartner_projectmode(p_farmid, p_projectid) = 'Custom' THEN
             EXISTS (SELECT 1 FROM genericpartneragreements a
                     WHERE a.farmid = p_farmid AND a.status = 'Approved' AND a.genericprojectid = p_projectid)
             AND NOT EXISTS (SELECT 1 FROM genericpartneragreements a
                             WHERE a.farmid = p_farmid AND a.status = 'Approved' AND a.genericprojectid = p_projectid
                               AND a.effectivefrom <= p_day)
        ELSE TRUE END;
$function$;
COMMENT ON FUNCTION public.fngenericpartner_projectusescompany(text, integer, date) IS
    '612: TRUE when the company agreement governs this scope on this day. A project''s own approved agreement in force always wins; a Custom project inherits only before its first agreement starts.';

CREATE OR REPLACE FUNCTION public.fngenericpartner_sliceagreement(p_farmid text, p_projectid integer, p_day date)
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
    SELECT CASE WHEN public.fngenericpartner_projectusescompany(p_farmid, p_projectid, p_day)
                THEN public.fngenericpartner_agreementon(p_farmid, NULL, p_day)
                ELSE public.fngenericpartner_agreementon(p_farmid, p_projectid, p_day) END;
$function$;

-- live sharing: the same rule, then (unchanged) the nearest version of the
-- governing level when nothing is in force that day
CREATE OR REPLACE FUNCTION public.fngenericpartner_autoagreement(p_farmid text, p_projectid integer, p_day date)
 RETURNS integer
 LANGUAGE sql
 STABLE
AS $function$
    WITH k AS (
        SELECT CASE WHEN public.fngenericpartner_projectusescompany(p_farmid, p_projectid, p_day)
                    THEN NULL ELSE p_projectid END AS agproject
    )
    SELECT COALESCE(
        public.fngenericpartner_sliceagreement(p_farmid, p_projectid, p_day),
        (SELECT a.genericpartneragreementid FROM genericpartneragreements a, k
         WHERE a.farmid = p_farmid AND a.status = 'Approved'
           AND a.genericprojectid IS NOT DISTINCT FROM k.agproject
         ORDER BY CASE WHEN a.effectivefrom > p_day THEN a.effectivefrom - p_day
                       ELSE p_day - COALESCE(a.effectiveto, p_day) END,
                  a.effectivefrom DESC
         LIMIT 1));
$function$;

-- ---------------------------------------------------------------- partner list
DO $$
BEGIN
    PERFORM pg_temp.p612_patch('public.spgenericpartner_list(text, text, integer, date)'::regprocedure, ARRAY[
$a$        SELECT COALESCE(
            CASE WHEN p_scope = 'project' AND fngenericpartner_projectmode(p_farmid, p_projectid) = 'Custom'
                 THEN fngenericpartner_agreementon(p_farmid, p_projectid, COALESCE(p_asof, (now() at time zone 'utc')::date)) END,
            fngenericpartner_agreementon(p_farmid, NULL, COALESCE(p_asof, (now() at time zone 'utc')::date))) AS id$a$,
$b$        SELECT CASE WHEN p_scope = 'project'   -- 612: the project's governing agreement, never a fallback
                    THEN fngenericpartner_sliceagreement(p_farmid, p_projectid, COALESCE(p_asof, fncompany_businessdate(p_farmid)))
                    ELSE fngenericpartner_agreementon(p_farmid, NULL, COALESCE(p_asof, fncompany_businessdate(p_farmid))) END AS id$b$]);
END $$;

-- ---------------------------------------------------------------- inherited by a project?
-- An approved company version is part of a project's history when, on some day
-- of its window (from the project's start), the company agreement governed the
-- project. A draft counts when it would govern the project on its first day.
CREATE OR REPLACE FUNCTION public.fngenericpartner_inheritedby(p_farmid text, p_projectid integer, p_agreementid integer)
 RETURNS boolean
 LANGUAGE sql
 STABLE
AS $function$
    WITH x AS (
        SELECT a.status, a.scope,
               GREATEST(a.effectivefrom, COALESCE(p.startdate, p.createdat::date, a.effectivefrom)) AS d0,
               COALESCE(a.effectiveto, GREATEST(public.fncompany_businessdate(p_farmid), a.effectivefrom)) AS d1
        FROM genericpartneragreements a
        JOIN genericprojects p ON p.genericprojectid = p_projectid AND p.farmid = p_farmid
        WHERE a.genericpartneragreementid = p_agreementid AND a.farmid = p_farmid
    )
    SELECT COALESCE((
        SELECT CASE
            WHEN x.scope <> 'Company' THEN FALSE
            WHEN x.status = 'Approved' THEN EXISTS (
                SELECT 1 FROM generate_series(x.d0, x.d1, interval '1 day') g
                WHERE x.d0 <= x.d1 AND public.fngenericpartner_projectusescompany(p_farmid, p_projectid, g::date))
            WHEN x.status = 'Draft' THEN public.fngenericpartner_projectusescompany(p_farmid, p_projectid, x.d0)
            ELSE FALSE END
        FROM x), FALSE);
$function$;

-- ---------------------------------------------------------------- the tab, per filter
CREATE OR REPLACE FUNCTION public.spgenericpartner_agreementsfor(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH t AS (SELECT public.fncompany_businessdate(p_farmid) AS today),
    cur AS (
        SELECT CASE WHEN p_scope = 'project' THEN public.fngenericpartner_sliceagreement(p_farmid, p_projectid, t.today)
                    WHEN p_scope = 'general' THEN public.fngenericpartner_agreementon(p_farmid, NULL, t.today) END AS id
        FROM t
    ),
    parts AS (      -- the project's recorded participants (none recorded = no restriction)
        SELECT pp.genericpartnerid FROM genericpartnerprojectparticipants pp
        WHERE p_scope = 'project' AND pp.farmid = p_farmid AND pp.genericprojectid = p_projectid AND pp.status = 'Active'
    ),
    r AS (
        SELECT a.genericpartneragreementid AS id, a.scope, a.genericprojectid, a.status, a.effectivefrom,
               CASE WHEN p_scope = 'project' AND a.scope = 'Project' THEN 'Own'
                    WHEN p_scope = 'project' THEN 'Inherited'
                    WHEN a.scope = 'Company' THEN 'Company'
                    ELSE 'Project' END AS relation,
               CASE WHEN a.status = 'Cancelled' THEN 'Cancelled'
                    WHEN a.status = 'Draft' THEN 'Pending'
                    WHEN a.effectivefrom > t.today THEN 'Upcoming'
                    WHEN p_scope IN ('project', 'general') AND a.genericpartneragreementid = cur.id THEN 'Current'
                    WHEN p_scope = 'all' AND a.genericpartneragreementid =
                         CASE WHEN a.scope = 'Company' THEN public.fngenericpartner_agreementon(p_farmid, NULL, t.today)
                              ELSE public.fngenericpartner_sliceagreement(p_farmid, a.genericprojectid, t.today) END THEN 'Current'
                    ELSE 'Historical' END AS state
        FROM genericpartneragreements a, t, cur
        WHERE a.farmid = p_farmid
          AND (   p_scope = 'all'
               OR (p_scope = 'general' AND a.scope = 'Company')
               OR (p_scope = 'project' AND a.scope = 'Project' AND a.genericprojectid = p_projectid)
               OR (p_scope = 'project' AND a.scope = 'Company'
                   AND public.fngenericpartner_inheritedby(p_farmid, p_projectid, a.genericpartneragreementid)))
    )
    SELECT jsonb_build_object(
        'scope', p_scope, 'projectId', p_projectid, 'today', (SELECT today FROM t),
        'projectMode', CASE WHEN p_scope = 'project' THEN public.fngenericpartner_projectmode(p_farmid, p_projectid) END,
        'currentAgreementId', (SELECT id FROM cur),
        -- CompanyDefault / InheritedCompany / ProjectSpecific / None (null for All Projects)
        'currentSource', CASE
            WHEN p_scope = 'all' THEN NULL
            WHEN (SELECT id FROM cur) IS NULL THEN 'None'
            WHEN p_scope = 'general' THEN 'CompanyDefault'
            WHEN (SELECT a.scope FROM genericpartneragreements a WHERE a.genericpartneragreementid = (SELECT id FROM cur)) = 'Project'
                 THEN 'ProjectSpecific'
            ELSE 'InheritedCompany' END,
        'agreements', COALESCE((
            SELECT jsonb_agg(public.fngenericpartner_agreementjson(r.id) || jsonb_build_object(
                       'relation', r.relation, 'state', r.state,
                       -- a project agreement naming partners who do not take part in the project
                       'notParticipating', CASE WHEN r.relation = 'Own' AND EXISTS (SELECT 1 FROM parts) THEN COALESCE((
                           SELECT jsonb_agg(p.name ORDER BY p.partnercode) FROM genericpartneragreementlines l
                           JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
                           WHERE l.genericpartneragreementid = r.id
                             AND l.genericpartnerid NOT IN (SELECT genericpartnerid FROM parts)), '[]'::jsonb) END)
                   ORDER BY CASE r.state WHEN 'Current' THEN 0 WHEN 'Upcoming' THEN 1 WHEN 'Pending' THEN 2
                                         WHEN 'Historical' THEN 3 ELSE 4 END,
                            CASE WHEN r.scope = 'Company' THEN 0 ELSE 1 END,
                            (SELECT gp.projectnumber FROM genericprojects gp WHERE gp.genericprojectid = r.genericprojectid) NULLS FIRST,
                            r.effectivefrom DESC, r.id DESC)
            FROM r), '[]'::jsonb));
$function$;
COMMENT ON FUNCTION public.spgenericpartner_agreementsfor(text, text, integer) IS
    '612: the Profit Agreements tab for one filter (all / general / project): only that scope''s agreements, inherited company versions marked, current first.';

-- ---------------------------------------------------------------- project panel
DO $$
BEGIN
    PERFORM pg_temp.p612_patch('public.spgenericpartner_project(text, integer)'::regprocedure, ARRAY[
$a$        'currentAgreementId', fngenericpartner_agreementon(p_farmid, p_projectid, (now() at time zone 'utc')::date),
        'agreements', spgenericpartner_agreements(p_farmid, 'Project', p_projectid));$a$,
$b$        -- 612: the governing agreement (own or inherited) and the same list as the Profit Agreements tab
        'currentAgreementId', fngenericpartner_sliceagreement(p_farmid, p_projectid, fncompany_businessdate(p_farmid)),
        'agreements', spgenericpartner_agreementsfor(p_farmid, 'project', p_projectid) -> 'agreements');$b$]);
END $$;

-- ---------------------------------------------------------------- Profit Sharing
DO $$
BEGIN
    PERFORM pg_temp.p612_patch('public.spgenericpartner_sharing(text, text, integer, date, text)'::regprocedure, ARRAY[
$a$    ag AS (SELECT * FROM public.fngenericpartner_scopeagreements(p_farmid, p_scope, p_projectid, p_asof) WHERE agreementid IS NOT NULL),$a$,
$b$    pag AS (        -- 612: the agreement each scope's days used (the one resolver)
        SELECT r.projectid, public.fngenericpartner_autoagreement(p_farmid, r.projectid, r.day) AS agreementid,
               COUNT(*)::int AS days, ROUND(SUM(r.amount), 2) AS result
        FROM public.fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', COALESCE(p_asof, DATE '2100-12-31')) r
        WHERE public.fngenericpartner_inscope(p_scope, p_projectid, r.projectid)
          AND EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
        GROUP BY 1, 2
    ),
    ag AS (SELECT pag.agreementid, SUM(pag.days)::int AS days, ROUND(SUM(pag.result), 2) AS result
           FROM pag WHERE pag.agreementid IS NOT NULL GROUP BY pag.agreementid),
    lp AS (SELECT l.projectid, l.partnerid, ROUND(SUM(l.amount), 2) AS est FROM live l GROUP BY l.projectid, l.partnerid),$b$,
$a$'name', a.name, 'scope', a.scope, 'days', ag.days, 'result', ag.result) ORDER BY a.effectivefrom, ag.agreementid)$a$,
$b$'name', a.name, 'scope', a.scope, 'days', ag.days, 'result', ag.result,
                          'version', a.version, 'effectiveFrom', a.effectivefrom, 'effectiveTo', a.effectiveto, 'projectId', a.genericprojectid,
                          'projectLabel', (SELECT gp.projectnumber || ' — ' || gp.name FROM genericprojects gp WHERE gp.genericprojectid = a.genericprojectid),
                          'lines', public.fngenericpartner_agreementjson(a.genericpartneragreementid) -> 'lines') ORDER BY a.effectivefrom, ag.agreementid)$b$,
$a$                          'result', d.amt) ORDER BY d.projectid NULLS FIRST)$a$,
$b$                          'result', d.amt,
                          -- 612: the agreements this scope used and each partner's share of it
                          'agreements', COALESCE((SELECT jsonb_agg(jsonb_build_object('agreementId', x.agreementid, 'number', xa.agreementnumber,
                                            'name', xa.name, 'scope', xa.scope, 'version', xa.version, 'days', x.days, 'result', x.result,
                                            'lines', public.fngenericpartner_agreementjson(x.agreementid) -> 'lines') ORDER BY xa.effectivefrom, x.agreementid)
                                          FROM pag x JOIN genericpartneragreements xa ON xa.genericpartneragreementid = x.agreementid
                                          WHERE x.projectid IS NOT DISTINCT FROM d.projectid), '[]'::jsonb),
                          'unassigned', COALESCE((SELECT SUM(x.result) FROM pag x WHERE x.agreementid IS NULL AND x.projectid IS NOT DISTINCT FROM d.projectid), 0),
                          'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object('partnerId', lp.partnerid, 'name', gpn.name, 'estimated', lp.est)
                                                 ORDER BY gpn.partnercode)
                                          FROM lp JOIN genericpartners gpn ON gpn.genericpartnerid = lp.partnerid
                                          WHERE lp.projectid IS NOT DISTINCT FROM d.projectid), '[]'::jsonb))
                          ORDER BY d.projectid NULLS FIRST)$b$]);
END $$;

COMMIT;
