-- =============================================================================
-- 584_Enock_GenericPartnerContributionSummary.postgres.sql
--
-- Partnership & Capital: PHASE 6, Partner Contribution Summary, 2026-12-07.
-- Needs 580-583. Read only.
--
-- What each partner has put INTO the business as capital, for a period:
--   cash contributions   Owner Money, partnermovement 'Contribution', posted
--                        in the period (by entry date)
--   opening capital      approved opening balances (capital part) whose cutoff
--                        is in the period: non-cash, shown separately
--   reversals            contributions reversed in the period (by the date they
--                        were reversed), so a period's figures never change
--                        afterwards and a reversal is never silently dropped
-- NOT contributions: profit distribution repayments (581), loan repayments,
-- profit allocations. Project split = the entry's project tags; with a project
-- filter only the part tagged to it counts. One entry is counted once
-- however many projects it is split across.
-- Idempotent.
-- =============================================================================

BEGIN;

-- p_scope: 'all' | 'general' | 'project' (with p_projectid), as elsewhere
CREATE OR REPLACE FUNCTION public.spgenericpartner_contributionsummary(
    p_farmid text, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_partnerid integer DEFAULT NULL,
    p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_includeopening boolean DEFAULT TRUE)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH bounds AS (
        SELECT COALESCE(p_from, DATE '1900-01-01') AS f, COALESCE(p_to, DATE '2999-12-31') AS t
    ), oc AS (
        SELECT o.genericownerentryid, o.amount FROM genericownercontributiondraws o
        WHERE o.farmid = p_farmid AND o.partnermovement = 'Contribution' AND o.status IN ('Posted', 'Reversed')
    ), parts AS (        -- the project tags (kept on a reversed entry, so its reversal hits the same scopes)
        SELECT oc.genericownerentryid AS entryid, k.projectid, ROUND(oc.amount * k.share, 2) AS amount
        FROM oc JOIN fngenericproject_keyshares(p_farmid) k ON k.keytype = 'OwnerEntry' AND k.keyid = oc.genericownerentryid
    ), splits AS (
        SELECT entryid, projectid, amount FROM parts WHERE amount <> 0
        UNION ALL
        SELECT oc.genericownerentryid, NULL::int, oc.amount - COALESCE((SELECT SUM(p.amount) FROM parts p WHERE p.entryid = oc.genericownerentryid), 0)
        FROM oc WHERE oc.amount - COALESCE((SELECT SUM(p.amount) FROM parts p WHERE p.entryid = oc.genericownerentryid), 0) <> 0
    ), contrib AS (
        SELECT o.genericownerentryid AS entryid, o.partnerid, o.entrydate::date AS day, o.amount AS total,
               o.paymentmethod, o.referenceno, o.notes, o.status, o.reversedat::date AS reversedday, o.reversalreason,
               ca.accountname AS cashaccount, s.projectid, COALESCE(s.amount, o.amount) AS part
        FROM genericownercontributiondraws o
        LEFT JOIN genericcashaccounts ca ON ca.genericcashaccountid = o.genericcashaccountid
        LEFT JOIN splits s ON s.entryid = o.genericownerentryid
        WHERE o.farmid = p_farmid AND o.partnermovement = 'Contribution' AND o.status IN ('Posted', 'Reversed')
          AND (p_partnerid IS NULL OR o.partnerid = p_partnerid)
    ), cin AS (          -- in scope only
        SELECT c.* FROM contrib c WHERE fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, c.projectid)
    ), ev AS (           -- the period's events: +recorded, -reversed, +opening
        SELECT c.entryid, c.partnerid, c.projectid, c.day, 'Cash' AS kind, c.part AS amount, c.paymentmethod, c.cashaccount,
               c.referenceno, c.notes, c.status, c.reversedday, c.reversalreason, c.total
        FROM cin c, bounds b WHERE c.day BETWEEN b.f AND b.t
        UNION ALL
        SELECT c.entryid, c.partnerid, c.projectid, c.reversedday, 'Reversal', -c.part, c.paymentmethod, c.cashaccount,
               c.referenceno, c.reversalreason, c.status, c.reversedday, c.reversalreason, c.total
        FROM cin c, bounds b WHERE c.status = 'Reversed' AND c.reversedday BETWEEN b.f AND b.t
        UNION ALL
        SELECT ob.genericpartneropeningbalanceid, ob.genericpartnerid, ob.genericprojectid, ob.cutoffdate, 'Opening', ob.capitalamount,
               NULL, NULL, 'OPEN-' || ob.genericpartneropeningbalanceid, ob.notes, 'Approved', NULL, NULL, ob.capitalamount
        FROM genericpartneropeningbalances ob, bounds b
        WHERE p_includeopening AND ob.farmid = p_farmid AND ob.status = 'Approved' AND ob.capitalamount <> 0
          AND ob.cutoffdate BETWEEN b.f AND b.t
          AND (p_partnerid IS NULL OR ob.genericpartnerid = p_partnerid)
          AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, ob.genericprojectid)
    ), tot AS (
        SELECT COALESCE(SUM(amount) FILTER (WHERE kind = 'Cash'), 0) AS cash,
               COALESCE(-SUM(amount) FILTER (WHERE kind = 'Reversal'), 0) AS reversed,
               COALESCE(SUM(amount) FILTER (WHERE kind = 'Opening'), 0) AS opening,
               COALESCE(SUM(amount), 0) AS net,
               COUNT(DISTINCT entryid) FILTER (WHERE kind = 'Cash') AS n,
               COUNT(DISTINCT partnerid) AS partners
        FROM ev
    )
    SELECT jsonb_build_object(
        'filters', jsonb_build_object('from', p_from, 'to', p_to, 'partnerId', p_partnerid, 'scope', COALESCE(p_scope, 'all'),
                                      'projectId', p_projectid, 'scopeLabel', CASE WHEN COALESCE(p_scope, 'all') = 'all' THEN 'All scopes'
                                      ELSE fngenericpartner_scopelabel(p_projectid) END, 'includeOpening', p_includeopening),
        'generatedAt', (now() AT TIME ZONE 'utc'),
        'companyName', (SELECT name FROM farms WHERE farmid = p_farmid LIMIT 1),
        'totals', (SELECT jsonb_build_object('cashContributions', cash, 'reversed', reversed, 'openingCapital', opening,
                          'netContributed', net, 'entries', n, 'partners', partners) FROM tot),
        'byPartner', COALESCE((SELECT jsonb_agg(x ORDER BY (x->>'netContributed')::numeric DESC, x->>'partnerName') FROM (
              SELECT jsonb_build_object('partnerId', p.genericpartnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
                     'status', p.status,
                     'cashContributions', COALESCE(SUM(ev.amount) FILTER (WHERE ev.kind = 'Cash'), 0),
                     'reversed', COALESCE(-SUM(ev.amount) FILTER (WHERE ev.kind = 'Reversal'), 0),
                     'openingCapital', COALESCE(SUM(ev.amount) FILTER (WHERE ev.kind = 'Opening'), 0),
                     'netContributed', COALESCE(SUM(ev.amount), 0),
                     'sharePct', CASE WHEN (SELECT net FROM tot) > 0 THEN ROUND(100 * COALESCE(SUM(ev.amount), 0) / (SELECT net FROM tot), 2) END,
                     'entries', COUNT(DISTINCT ev.entryid) FILTER (WHERE ev.kind = 'Cash'),
                     'firstDate', MIN(ev.day) FILTER (WHERE ev.kind = 'Cash'), 'lastDate', MAX(ev.day) FILTER (WHERE ev.kind = 'Cash')) AS x
              FROM genericpartners p LEFT JOIN ev ON ev.partnerid = p.genericpartnerid
              WHERE p.farmid = p_farmid AND (p_partnerid IS NULL OR p.genericpartnerid = p_partnerid)
              GROUP BY p.genericpartnerid, p.name, p.partnercode, p.status
              HAVING COUNT(ev.entryid) > 0 OR p.status = 'Active') z), '[]'::jsonb),
        'byScope', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', projectid, 'label', fngenericpartner_scopelabel(projectid),
                     'amount', amt) ORDER BY projectid NULLS FIRST)
                   FROM (SELECT projectid, SUM(amount) amt FROM ev GROUP BY projectid) s), '[]'::jsonb),
        'byMethod', COALESCE((SELECT jsonb_agg(jsonb_build_object('method', m, 'amount', amt) ORDER BY amt DESC)
                   FROM (SELECT COALESCE(NULLIF(paymentmethod, ''), CASE WHEN kind = 'Opening' THEN 'Opening balance (non-cash)' ELSE 'Not stated' END) m,
                                SUM(amount) amt FROM ev GROUP BY 1) s), '[]'::jsonb),
        'byMonth', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(mo, 'YYYY-MM'), 'cash', c, 'reversed', r, 'opening', o, 'net', c - r + o) ORDER BY mo)
                   FROM (SELECT date_trunc('month', day)::date mo,
                                COALESCE(SUM(amount) FILTER (WHERE kind = 'Cash'), 0) c, COALESCE(-SUM(amount) FILTER (WHERE kind = 'Reversal'), 0) r,
                                COALESCE(SUM(amount) FILTER (WHERE kind = 'Opening'), 0) o
                         FROM ev GROUP BY 1) s), '[]'::jsonb),
        -- drill-down: one row per entry and event; scopes = its full split
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('entryId', g.entryid, 'kind', g.kind, 'date', g.day,
                     'partnerId', g.partnerid, 'partnerName', (SELECT name FROM genericpartners WHERE genericpartnerid = g.partnerid),
                     'amount', g.amount, 'entryTotal', g.total, 'paymentMethod', g.paymentmethod, 'cashAccount', g.cashaccount,
                     'reference', COALESCE(NULLIF(g.referenceno, ''), CASE WHEN g.kind <> 'Opening' THEN 'OM-' || g.entryid END),
                     'notes', g.notes, 'status', g.status, 'reversedOn', g.reversedday, 'reversalReason', g.reversalreason,
                     'scopes', g.scopes) ORDER BY g.day DESC, g.entryid DESC, g.kind)
                   FROM (SELECT ev.entryid, ev.kind, ev.day, ev.partnerid, SUM(ev.amount) amount, MAX(ev.total) total,
                                MAX(ev.paymentmethod) paymentmethod, MAX(ev.cashaccount) cashaccount, MAX(ev.referenceno) referenceno,
                                MAX(ev.notes) notes, MAX(ev.status) status, MAX(ev.reversedday) reversedday, MAX(ev.reversalreason) reversalreason,
                                jsonb_agg(jsonb_build_object('projectId', ev.projectid, 'label', fngenericpartner_scopelabel(ev.projectid),
                                          'amount', ev.amount) ORDER BY ev.projectid NULLS FIRST) scopes
                         FROM ev GROUP BY ev.entryid, ev.kind, ev.day, ev.partnerid) g), '[]'::jsonb));
$$;

COMMIT;
