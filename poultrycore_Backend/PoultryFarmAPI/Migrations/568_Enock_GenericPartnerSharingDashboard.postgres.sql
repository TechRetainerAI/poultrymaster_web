-- =============================================================================
-- 568_Enock_GenericPartnerSharingDashboard.postgres.sql
--
-- Partnership enhancement, Phase 2 (Profit Sharing dashboard), 2026-12-05.
-- Read-only additions to 567's spgenericpartner_sharing -- same signature,
-- same figures, more detail for the dashboard:
--   * agreements    the agreements that shared the profit in scope (and on
--                   how many P&L days); one agreement -> each partner's profit
--                   and loss percentage, several -> "varies" (never one
--                   misleading figure)
--   * byProjectNet  the P&L result per project / General in scope (company
--                   profit = the sum; a project is never counted twice)
--   * monthly       each partner's estimated share per month (trend chart)
-- Uses only 567's calculation (fngenericpartner_sharing / liveshares) and
-- Gyimah's agreement helpers. Nothing is written. Idempotent.
-- =============================================================================

BEGIN;

-- Which agreement shared each P&L day in scope (NULL = none: unassigned).
CREATE OR REPLACE FUNCTION public.fngenericpartner_scopeagreements(p_farmid text, p_scope text, p_projectid integer, p_asof date)
RETURNS TABLE(agreementid integer, days integer, result numeric)
LANGUAGE sql STABLE AS $$
    SELECT x.agreementid, COUNT(*)::int, ROUND(SUM(x.amount), 2)
    FROM (
        SELECT CASE WHEN EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
                    THEN public.fngenericpartner_autoagreement(p_farmid, r.projectid, r.day) END AS agreementid,
               r.amount
        FROM public.fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', COALESCE(p_asof, DATE '2100-12-31')) r
        WHERE public.fngenericpartner_inscope(p_scope, p_projectid, r.projectid)
    ) x
    GROUP BY x.agreementid;
$$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_sharing(
    p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_asof date DEFAULT NULL, p_mode text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM public.fngenericpartner_sharing(p_farmid, p_scope, p_projectid, p_asof, p_mode)),
    live AS (
        SELECT l.* FROM public.fngenericpartner_liveshares(p_farmid) l
        WHERE (p_asof IS NULL OR l.day <= p_asof) AND public.fngenericpartner_inscope(p_scope, p_projectid, l.projectid)
    ),
    pr AS (SELECT l.partnerid, l.projectid, ROUND(SUM(l.amount), 2) AS est FROM live l GROUP BY 1, 2),
    mo AS (SELECT l.partnerid, to_char(date_trunc('month', l.day), 'YYYY-MM') AS month, ROUND(SUM(l.amount), 2) AS est FROM live l GROUP BY 1, 2),
    days AS (
        SELECT r.projectid, ROUND(SUM(r.amount), 2) AS amt
        FROM public.fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', COALESCE(p_asof, DATE '2100-12-31')) r
        WHERE public.fngenericpartner_inscope(p_scope, p_projectid, r.projectid)
        GROUP BY r.projectid
    ),
    ag AS (SELECT * FROM public.fngenericpartner_scopeagreements(p_farmid, p_scope, p_projectid, p_asof) WHERE agreementid IS NOT NULL),
    one AS (SELECT CASE WHEN (SELECT COUNT(*) FROM ag) = 1 THEN (SELECT agreementid FROM ag) END AS agreementid),
    pct AS (
        SELECT (x->>'partnerId')::int AS partnerid, 'Profit' AS basis, ROUND((x->>'share')::numeric * 100, 4) AS pct
        FROM one, jsonb_array_elements(public.fngenericpartner_ratios(one.agreementid, 'Profit')) x WHERE one.agreementid IS NOT NULL
        UNION ALL
        SELECT (x->>'partnerId')::int, 'Loss', ROUND((x->>'share')::numeric * 100, 4)
        FROM one, jsonb_array_elements(public.fngenericpartner_ratios(one.agreementid, 'Loss')) x WHERE one.agreementid IS NOT NULL
    )
    SELECT jsonb_build_object(
        'mode', COALESCE(p_mode, public.fngenericpartner_mode(p_farmid)),
        'modeConfirmed', EXISTS (SELECT 1 FROM genericpartnersharingmodes m WHERE m.farmid = p_farmid),
        'scope', p_scope, 'projectId', p_projectid, 'asOf', p_asof,
        'netResult', (SELECT COALESCE(SUM(amt), 0) FROM days),
        'unassigned', ROUND(public.fngenericpartner_unassigned(p_farmid, p_scope, p_projectid, p_asof), 2),
        'percentagesVary', (SELECT COUNT(*) FROM ag) > 1,
        'agreements', COALESCE((SELECT jsonb_agg(jsonb_build_object('agreementId', ag.agreementid, 'number', a.agreementnumber,
                          'name', a.name, 'scope', a.scope, 'days', ag.days, 'result', ag.result) ORDER BY a.effectivefrom, ag.agreementid)
                        FROM ag JOIN genericpartneragreements a ON a.genericpartneragreementid = ag.agreementid), '[]'::jsonb),
        'byProjectNet', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', d.projectid,
                          'project', CASE WHEN d.projectid IS NULL THEN 'General' ELSE gp.projectnumber || ' — ' || gp.name END,
                          'result', d.amt) ORDER BY d.projectid NULLS FIRST)
                        FROM days d LEFT JOIN genericprojects gp ON gp.genericprojectid = d.projectid), '[]'::jsonb),
        'monthly', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', mo.month, 'partnerId', mo.partnerid, 'estimated', mo.est)
                          ORDER BY mo.month, mo.partnerid) FROM mo), '[]'::jsonb),
        'totals', (SELECT jsonb_build_object(
            'estimated', COALESCE(SUM(estimated), 0), 'approved', COALESCE(SUM(approved), 0), 'retained', COALESCE(SUM(retained), 0),
            'autoPosted', COALESCE(SUM(autoposted), 0), 'distributed', COALESCE(SUM(distributed), 0), 'committed', COALESCE(SUM(committed), 0),
            'drift', COALESCE(SUM(drift), 0), 'unallocated', COALESCE(SUM(unallocated), 0),
            'estimatedUndistributed', COALESCE(SUM(estimatedundistributed), 0), 'formalUndistributed', COALESCE(SUM(formalundistributed), 0),
            'eligible', COALESCE(SUM(GREATEST(eligible, 0)), 0)) FROM s),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'partnerId', s.partnerid, 'partnerCode', p.partnercode, 'name', p.name, 'status', p.status,
            'profitPct', (SELECT pct FROM pct WHERE pct.partnerid = s.partnerid AND basis = 'Profit'),
            'lossPct', (SELECT pct FROM pct WHERE pct.partnerid = s.partnerid AND basis = 'Loss'),
            'estimated', s.estimated, 'approved', s.approved, 'retained', s.retained, 'autoPosted', s.autoposted,
            'openingCurrent', s.openingcurrent, 'currentAdjust', s.currentadjust, 'distributed', s.distributed,
            'committed', s.committed, 'drift', s.drift, 'unallocated', s.unallocated,
            'estimatedUndistributed', s.estimatedundistributed, 'formalUndistributed', s.formalundistributed,
            'eligible', s.eligible,
            'byProject', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', pr.projectid,
                                     'project', CASE WHEN pr.projectid IS NULL THEN 'General' ELSE gp.projectnumber || ' — ' || gp.name END,
                                     'estimated', pr.est) ORDER BY pr.projectid NULLS FIRST)
                                   FROM pr LEFT JOIN genericprojects gp ON gp.genericprojectid = pr.projectid
                                   WHERE pr.partnerid = s.partnerid), '[]'::jsonb))
            ORDER BY p.partnercode)
            FROM s JOIN genericpartners p ON p.genericpartnerid = s.partnerid
            WHERE s.estimated <> 0 OR s.approved <> 0 OR s.distributed <> 0 OR s.committed <> 0 OR p.status = 'Active'), '[]'::jsonb));
$$;
COMMENT ON FUNCTION public.spgenericpartner_sharing(text, text, integer, date, text) IS
    '567/568: Profit Sharing dashboard data from the one partner calculation (read-only).';

COMMIT;
