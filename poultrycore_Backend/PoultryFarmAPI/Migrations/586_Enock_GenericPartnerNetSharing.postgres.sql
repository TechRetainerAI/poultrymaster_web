-- =============================================================================
-- 586_Enock_GenericPartnerNetSharing.postgres.sql
--
-- Partnership & Capital: corrective enhancement, 2026-12-07. Builds on 545-549,
-- 555_Gyimah, 567, 568, 580-585. Nothing here writes a financial row or moves
-- cash; every figure below is derived on read.
--
-- ROOT CAUSE 1 -- profit was shared DAY BY DAY. 555 split every P&L day on its
--   own and picked the profit ratio or the loss ratio from the sign of THAT
--   DAY. With A 60/50 and B 40/50, Monday +100,000 then Tuesday -80,000 gave
--   A 60,000-40,000 = 20,000 and B 40,000-40,000 = 0 instead of 12,000 / 8,000.
--   Those were the AUTO-YYYYMMDD statement rows: derived on read by
--   fngenericpartner_entries, never stored, so nothing has to be deleted.
--
--   FIX: one sharing CHAIN per scope (General or a project) x agreement version
--   x settlement period x approved allocation run (or none) x opening-balance
--   cutoff. Along a chain the result is CUMULATIVE; each partner's share of the
--   cumulative net is split by the ratio of the cumulative SIGN (profit ratio
--   when the running net is >= 0, loss ratio when < 0), and each day carries the
--   INCREMENT of that share. So:
--     * the sum up to any date is exactly "share of the net result to date";
--     * a reporting window is closing - opening, never a re-split of the window;
--     * the shares of a day still add up to the day's result (cent-exact), so
--       nothing else changes for the readers of fngenericpartner_entries.
--   Settlement period: agreements gain settlementperiod CUMULATIVE (default:
--   the whole agreement version, per scope) | MONTHLY | QUARTERLY | ANNUAL
--   (set on a draft only, binding once approved). An agreement version change
--   always starts a new chain -- that is what an effective date means.
--
-- ROOT CAUSE 2 -- the Consolidated basis capped each partner by HIS OWN total
--   across scopes. The company-wide limit is now a SHARED company capacity:
--     max(0, sum over every partner and scope of (calculated share - retained
--         - net distributed - reserve - committed - obligation)
--         + P&L that no agreement assigns)
--   It is computed from the CALCULATED (live) result in both modes, so a Formal
--   approval of a profitable contract does not create company capacity while
--   the company as a whole is at a loss. Consolidated eligibility =
--   least(scope eligibility, partner capacity, company capacity); the company
--   capacity is NON-ADDITIVE across partners and is enforced on approval and
--   payment under one company lock (no two payments can use it twice).
--   Independent is unchanged: every scope on its own.
--
-- 3. Profit / loss totals (fngenericpartner_positions) are NETTED per partner
--    per scope before they are called profit or loss.
-- 4. Formal allocation runs: groups also split by settlement period; new
--    Period runs are REFUSED under Automatic sharing (corrections, retained
--    releases and reversals of historical runs stay available).
-- 5. Statements: four sections -- summary, posted partner transactions (the
--    calculated daily rows are no longer listed), calculated profit & loss
--    sharing per scope, closing position reconciliation. spgenericpartner_
--    transactions no longer lists the calculated rows either.
-- 6. spgenericpartner_scopesummary: one row per scope (General + each project)
--    with net P&L, partner shares, approved, distributed, eligibility and
--    restrictions, the company totals under BOTH bases (policy preview) and an
--    explicit reconciliation difference against the authoritative P&L.
--
-- Idempotent. Built by build586.py from the LIVE bodies of the patched functions.
-- =============================================================================

BEGIN;

-- ------------------------------------------------- settlement period ---
ALTER TABLE public.genericpartneragreements ADD COLUMN IF NOT EXISTS settlementperiod text NOT NULL DEFAULT 'CUMULATIVE';
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericpartneragreements_settlementperiod') THEN
        ALTER TABLE public.genericpartneragreements ADD CONSTRAINT ck_genericpartneragreements_settlementperiod
            CHECK (settlementperiod IN ('CUMULATIVE', 'MONTHLY', 'QUARTERLY', 'ANNUAL'));
    END IF;
END $$;
COMMENT ON COLUMN public.genericpartneragreements.settlementperiod IS
    '586: how profit and loss are netted before the ratios apply. CUMULATIVE = the whole agreement version per scope.';

-- First day of the settlement period a day belongs to (CUMULATIVE: one period).
CREATE OR REPLACE FUNCTION public.fngenericpartner_periodstart(p_period text, p_day date)
RETURNS date LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE COALESCE(p_period, 'CUMULATIVE')
        WHEN 'MONTHLY'   THEN date_trunc('month', p_day)::date
        WHEN 'QUARTERLY' THEN date_trunc('quarter', p_day)::date
        WHEN 'ANNUAL'    THEN date_trunc('year', p_day)::date
        ELSE DATE '1900-01-01' END;
$$;

-- ------------------------------------------------ the net-sharing core ---
-- Per partner, scope and day: the INCREMENT of the partner's share of the
-- cumulative net result of its chain (see the header). covered = the day
-- belongs to an approved allocation run (that run shares it formally).
CREATE OR REPLACE FUNCTION public.fngenericpartner_liveshares(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, amount numeric, covered boolean)
 LANGUAGE sql STABLE AS $function$
    WITH d AS (
        SELECT r.projectid, r.day, r.amount
        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', DATE '2100-12-31') r
        WHERE fngenericpartner_enabled(p_farmid)
          AND EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
    ), g AS (
        SELECT d.projectid, d.day, d.amount,
               fngenericpartner_autoagreement(p_farmid, d.projectid, d.day) AS agreementid,
               fngenericpartner_dayowner(p_farmid, d.projectid, d.day) AS owner
        FROM d
    ), k AS (
        SELECT g.projectid, g.day, g.amount, g.agreementid, COALESCE(g.owner, 0) AS owner,
               fngenericpartner_periodstart(a.settlementperiod, g.day) AS period
        FROM g JOIN genericpartneragreements a ON a.genericpartneragreementid = g.agreementid
    ), pc AS (      -- every partner of each agreement used, with its opening-balance cutoff
        SELECT DISTINCT l.genericpartneragreementid AS agreementid, l.genericpartnerid AS partnerid,
               COALESCE(fngenericpartner_cutoff(p_farmid, l.genericpartnerid), DATE '1900-01-01') AS cutoff
        FROM genericpartneragreementlines l
        WHERE l.genericpartneragreementid IN (SELECT DISTINCT k.agreementid FROM k)
    ), ch AS (      -- the running net of each chain
        SELECT k.projectid, k.agreementid, k.period, k.owner, c.cutoff, k.day,
               SUM(k.amount) OVER (PARTITION BY COALESCE(k.projectid, 0), k.agreementid, k.period, k.owner, c.cutoff
                                   ORDER BY k.day) AS cum
        FROM k JOIN (SELECT DISTINCT pc.agreementid, pc.cutoff FROM pc) c
               ON c.agreementid = k.agreementid AND k.day > c.cutoff
    ), sh AS (      -- each partner's share of the running net, by the sign of the running net
        SELECT ch.*,
               (SELECT jsonb_object_agg(s.partnerid::text, s.amount)
                FROM fngenericpartner_split(ch.cum, fngenericpartner_ratios(ch.agreementid,
                        CASE WHEN ch.cum >= 0 THEN 'Profit' ELSE 'Loss' END)) s) AS shares
        FROM ch
    ), fl AS (
        SELECT sh.projectid, sh.agreementid, sh.period, sh.owner, sh.cutoff, sh.day, pc.partnerid,
               COALESCE((sh.shares ->> pc.partnerid::text)::numeric, 0) AS cumshare
        FROM sh JOIN pc ON pc.agreementid = sh.agreementid AND pc.cutoff = sh.cutoff
    ), inc AS (
        SELECT fl.partnerid, fl.projectid, fl.day, fl.owner,
               fl.cumshare - COALESCE(LAG(fl.cumshare) OVER (
                   PARTITION BY COALESCE(fl.projectid, 0), fl.agreementid, fl.period, fl.owner, fl.cutoff, fl.partnerid
                   ORDER BY fl.day), 0) AS amount
        FROM fl
    )
    SELECT inc.partnerid, inc.projectid, inc.day, inc.amount, inc.owner <> 0
    FROM inc WHERE inc.amount <> 0;
$function$;
COMMENT ON FUNCTION public.fngenericpartner_liveshares(text) IS
    '586: partner share of the NET result per scope / agreement version / settlement period, as daily increments of the cumulative share. Non-posting.';

-- The automatic shares (the calculated rows of fngenericpartner_entries):
-- the days no approved allocation run covers.
CREATE OR REPLACE FUNCTION public.fngenericpartner_autoshares(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, amount numeric)
 LANGUAGE sql STABLE AS $function$
    SELECT l.partnerid, l.projectid, l.day, l.amount
    FROM fngenericpartner_liveshares(p_farmid) l
    WHERE NOT l.covered;
$function$;

-- Positions: profit and loss are NETTED per partner per scope first (a
-- calculated share is one net figure per scope, not a sum of good and bad days).
CREATE OR REPLACE FUNCTION public.fngenericpartner_positions(p_farmid text, p_scope text, p_projectid integer, p_asof date)
 RETURNS TABLE(partnerid integer, openingcapital numeric, openingcurrent numeric, contributed numeric, capitalwithdrawn numeric,
               profitallocated numeric, lossallocated numeric, distributed numeric, drawings numeric, settlements numeric,
               capitaladjust numeric, currentadjust numeric, capitalbalance numeric, currentbalance numeric, balance numeric)
 LANGUAGE sql STABLE AS $function$
    WITH e AS (
        SELECT * FROM fngenericpartner_entries(p_farmid) e
        WHERE e.posted AND (p_asof IS NULL OR e.day <= p_asof)
          AND fngenericpartner_inscope(p_scope, p_projectid, e.projectid)
    ), au AS (
        SELECT e.partnerid, e.projectid, SUM(e.amount) AS amt FROM e WHERE e.sourcetype = 'AutoShare' GROUP BY 1, 2
    ), aun AS (
        SELECT au.partnerid, SUM(GREATEST(au.amt, 0)) AS prof, SUM(GREATEST(-au.amt, 0)) AS loss FROM au GROUP BY 1
    ), x AS (
        SELECT p.genericpartnerid AS partnerid,
            COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Opening' AND e.account = 'Capital'), 0) AS oc,
            COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Opening' AND e.account = 'Current'), 0) AS ocur,
            COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Contribution'), 0) AS contr,
            COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'CapitalWithdrawal'), 0) AS cw,
            COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'ProfitAllocation' AND e.sourcetype <> 'AutoShare'), 0) AS pa,
            COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'LossAllocation' AND e.sourcetype <> 'AutoShare'), 0) AS la,
            COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'ProfitDistribution'), 0) AS dist,
            COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'Drawing'), 0) AS draw,
            COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'Settlement'), 0) AS settle,
            COALESCE(sum(e.amount) FILTER (WHERE e.kind IN ('Adjustment', 'Transfer') AND e.account = 'Capital'), 0) AS cadj,
            COALESCE(sum(e.amount) FILTER (WHERE e.kind IN ('Adjustment', 'Transfer') AND e.account = 'Current'), 0) AS curadj,
            COALESCE(sum(e.amount) FILTER (WHERE e.account = 'Capital'), 0) AS capbal,
            COALESCE(sum(e.amount) FILTER (WHERE e.account = 'Current'), 0) AS curbal,
            COALESCE(sum(e.amount) FILTER (WHERE e.account IN ('Capital', 'Current')), 0) AS bal
        FROM genericpartners p LEFT JOIN e ON e.partnerid = p.genericpartnerid
        WHERE p.farmid = p_farmid
        GROUP BY p.genericpartnerid
    )
    SELECT x.partnerid, x.oc, x.ocur, x.contr, x.cw,
           x.pa + COALESCE(aun.prof, 0), x.la + COALESCE(aun.loss, 0),
           x.dist, x.draw, x.settle, x.cadj, x.curadj, x.capbal, x.curbal, x.bal
    FROM x LEFT JOIN aun ON aun.partnerid = x.partnerid;
$function$;

-- ------------------------------------------------------ the calculation ---
-- 580's per partner per scope calculation + the SHARED company capacity.
DROP FUNCTION IF EXISTS public.fngenericpartner_scopes(text, date, text);
CREATE FUNCTION public.fngenericpartner_scopes(p_farmid text, p_asof date DEFAULT NULL, p_mode text DEFAULT NULL)
RETURNS TABLE(
    partnerid integer, projectid integer, mode text, basis text,
    estimated numeric, estimatedcovered numeric, approved numeric, retained numeric, autoposted numeric,
    openingcurrent numeric, currentadjust numeric, drift numeric,
    calculated numeric,          -- opening + adjustments + live share (the estimate, both modes)
    earned numeric,              -- P: the basis distributions are measured against
    distributions numeric, drawings numeric, grossdistributed numeric,
    repaid numeric, offsetin numeric, offsetout numeric, netdistributed numeric,
    undistributed numeric, overdistributed numeric, economicloss numeric, deficit numeric,
    reservemode text, reservepct numeric, reservesource text, reviewed boolean,
    reserverequired numeric, reserveshortfall numeric,
    committed numeric, obligation numeric, requested numeric,
    localeligible numeric, capacity numeric, eligible numeric, restriction text,
    companycapacity numeric)     -- 586: the company-wide distributable capacity (shared, non-additive)
LANGUAGE sql STABLE AS $$
    WITH cfg AS (
        SELECT COALESCE(p_mode, fngenericpartner_mode(p_farmid)) AS mode,
               CASE WHEN p_mode IS NOT NULL AND p_mode <> fngenericpartner_mode(p_farmid)
                    THEN fncompany_businessdate(p_farmid) END AS switchday,
               (fngenericpartner_policy(p_farmid)).basis AS basis,
               COALESCE(p_asof, fncompany_businessdate(p_farmid)) AS day,
               ROUND(fngenericpartner_unassigned(p_farmid, 'all', NULL, p_asof), 2) AS unassigned
    ), live AS (
        SELECT l.partnerid, l.projectid,
               SUM(l.amount) AS est,
               SUM(l.amount) FILTER (WHERE l.covered) AS cov,
               SUM(l.amount) FILTER (WHERE NOT l.covered AND (
                   c.mode = 'AUTOMATIC'
                   OR (fngenericpartner_modeon(p_farmid, l.day) = 'AUTOMATIC' AND (c.switchday IS NULL OR l.day < c.switchday)))) AS auto
        FROM fngenericpartner_liveshares(p_farmid) l, cfg c
        WHERE (p_asof IS NULL OR l.day <= p_asof)
        GROUP BY 1, 2
    ), en AS (
        SELECT e.partnerid, e.projectid,
               SUM(e.amount) FILTER (WHERE e.sourcetype = 'Allocation') AS appr,
               SUM(e.amount) FILTER (WHERE e.kind = 'Opening' AND e.account = 'Current') AS opn,
               SUM(e.amount) FILTER (WHERE e.kind IN ('Adjustment', 'Transfer') AND e.account = 'Current') AS adj,
               -SUM(e.amount) FILTER (WHERE e.kind = 'ProfitDistribution') AS dist,
               -SUM(e.amount) FILTER (WHERE e.kind = 'Drawing') AS draw,
               SUM(e.amount) FILTER (WHERE e.kind = 'DistributionRepayment') AS rep,
               SUM(e.amount) FILTER (WHERE e.kind = 'RecoveryOffset' AND e.amount > 0) AS ofin,
               -SUM(e.amount) FILTER (WHERE e.kind = 'RecoveryOffset' AND e.amount < 0) AS ofout
        FROM fngenericpartner_entries(p_farmid) e
        WHERE e.posted AND e.sourcetype <> 'AutoShare' AND (p_asof IS NULL OR e.day <= p_asof)
        GROUP BY 1, 2
    ), ret AS (
        SELECT l.genericpartnerid AS partnerid, l.genericprojectid AS projectid,
               SUM(CASE WHEN a.kind = 'RetainedRelease' THEN -l.amount ELSE COALESCE(g.retained, 0) * l.share END) AS amt
        FROM genericpartnerallocationlines l
        JOIN genericpartnerallocationgroups g ON g.genericpartnerallocationgroupid = l.genericpartnerallocationgroupid
        JOIN genericpartnerallocations a ON a.genericpartnerallocationid = l.genericpartnerallocationid
        WHERE a.farmid = p_farmid AND a.status = 'Approved' AND (p_asof IS NULL OR a.periodto <= p_asof)
        GROUP BY 1, 2
    ), com AS (
        SELECT l.genericpartnerid AS partnerid, d.genericprojectid AS projectid, SUM(l.amount) AS amt
        FROM genericpartnerdistributionlines l
        JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = l.genericpartnerdistributionid
        LEFT JOIN genericownercontributiondraws o ON o.genericownerentryid = l.ownerentryid
        WHERE d.farmid = p_farmid AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'
          AND COALESCE(o.status, '') <> 'Posted'
        GROUP BY 1, 2
    ), req AS (
        SELECT r.genericpartnerid AS partnerid, r.genericprojectid AS projectid,
               SUM(GREATEST(r.amount - fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid), 0))
                   FILTER (WHERE r.status = 'Authorized') AS obl,
               SUM(GREATEST(r.amount - fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid), 0))
                   FILTER (WHERE r.status IN ('Requested', 'Acknowledged', 'Disputed')) AS asked
        FROM genericpartnerrecoveryrequests r
        WHERE r.farmid = p_farmid
        GROUP BY 1, 2
    ), keys AS (
        SELECT partnerid, projectid FROM live UNION SELECT partnerid, projectid FROM en
        UNION SELECT partnerid, projectid FROM ret UNION SELECT partnerid, projectid FROM com
        UNION SELECT partnerid, projectid FROM req
    ), b AS (
        SELECT k.partnerid, k.projectid, c.mode, c.basis, c.unassigned,
               ROUND(COALESCE(lv.est, 0), 2) AS est, ROUND(COALESCE(lv.cov, 0), 2) AS cov, ROUND(COALESCE(lv.auto, 0), 2) AS auto,
               ROUND(COALESCE(en.appr, 0), 2) AS appr, ROUND(COALESCE(ret.amt, 0), 2) AS ret,
               ROUND(COALESCE(en.opn, 0), 2) AS opn, ROUND(COALESCE(en.adj, 0), 2) AS adj,
               ROUND(COALESCE(en.dist, 0), 2) AS dist, ROUND(COALESCE(en.draw, 0), 2) AS draw,
               ROUND(COALESCE(en.rep, 0), 2) AS rep, ROUND(COALESCE(en.ofin, 0), 2) AS ofin, ROUND(COALESCE(en.ofout, 0), 2) AS ofout,
               ROUND(COALESCE(com.amt, 0), 2) AS com, ROUND(COALESCE(req.obl, 0), 2) AS obl, ROUND(COALESCE(req.asked, 0), 2) AS asked,
               rr.mode AS rmode, rr.pct AS rpct, rr.source AS rsrc,
               (k.projectid IS NOT NULL AND fngenericpartner_reviewed(p_farmid, k.projectid) IS NOT NULL) AS reviewed
        FROM keys k CROSS JOIN cfg c
        JOIN genericpartners p ON p.genericpartnerid = k.partnerid AND p.farmid = p_farmid
        LEFT JOIN live lv ON lv.partnerid = k.partnerid AND lv.projectid IS NOT DISTINCT FROM k.projectid
        LEFT JOIN en      ON en.partnerid = k.partnerid AND en.projectid IS NOT DISTINCT FROM k.projectid
        LEFT JOIN ret     ON ret.partnerid = k.partnerid AND ret.projectid IS NOT DISTINCT FROM k.projectid
        LEFT JOIN com     ON com.partnerid = k.partnerid AND com.projectid IS NOT DISTINCT FROM k.projectid
        LEFT JOIN req     ON req.partnerid = k.partnerid AND req.projectid IS NOT DISTINCT FROM k.projectid
        LEFT JOIN LATERAL fngenericpartner_reserverule(p_farmid, k.projectid, c.day) rr ON TRUE
    ), p1 AS (
        SELECT b.*,
               b.opn + b.adj + b.est AS calc,
               CASE WHEN b.mode = 'AUTOMATIC' THEN b.opn + b.adj + b.est - b.ret
                    ELSE b.opn + b.adj + b.appr + b.auto + LEAST(b.cov - b.appr - b.ret, 0) END AS earned,
               b.dist + b.draw - b.rep - b.ofin + b.ofout AS net
        FROM b
    ), p2 AS (
        SELECT p1.*,
               p1.earned - p1.net AS u,
               ROUND(CASE WHEN p1.rmode = 'PERCENT'
                          THEN GREATEST(p1.rpct / 100 * GREATEST(p1.earned + CASE WHEN p1.mode = 'AUTOMATIC' THEN p1.ret ELSE 0 END, 0)
                                        - CASE WHEN p1.mode = 'AUTOMATIC' THEN p1.ret ELSE 0 END, 0)
                          WHEN p1.rmode = 'COMPLETION' AND NOT p1.reviewed THEN GREATEST(p1.earned, 0)
                          ELSE 0 END, 2) AS reserve
        FROM p1
    ), p3 AS (
        SELECT p2.*,
               GREATEST(p2.u - p2.reserve - p2.com - p2.obl, 0) AS local
        FROM p2
    ), p4 AS (
        SELECT p3.*,
               GREATEST(SUM(p3.u - p3.reserve - p3.com - p3.obl) OVER (PARTITION BY p3.partnerid), 0) AS cap,
               -- 586: the company as a whole, from the CALCULATED result (never from approvals)
               GREATEST(SUM(p3.calc - p3.ret - p3.net - p3.reserve - p3.com - p3.obl) OVER () + p3.unassigned, 0) AS ccap
        FROM p3
    )
    SELECT p4.partnerid, p4.projectid, p4.mode, p4.basis,
           p4.est, p4.cov, p4.appr, p4.ret, p4.auto, p4.opn, p4.adj, p4.cov - p4.appr - p4.ret,
           p4.calc, p4.earned,
           p4.dist, p4.draw, p4.dist + p4.draw, p4.rep, p4.ofin, p4.ofout, p4.net,
           p4.u, GREATEST(p4.net - GREATEST(p4.earned, 0), 0), GREATEST(-p4.earned, 0), GREATEST(-p4.u, 0),
           p4.rmode, p4.rpct, p4.rsrc, p4.reviewed,
           p4.reserve, GREATEST(p4.reserve - GREATEST(p4.u, 0), 0),
           p4.com, p4.obl, p4.asked,
           p4.local, p4.cap,
           CASE WHEN p4.basis = 'CONSOLIDATED' THEN LEAST(p4.local, p4.cap, p4.ccap) ELSE p4.local END,
           CASE WHEN p4.u < 0 AND p4.net > GREATEST(p4.earned, 0) THEN 'overdistributed'
                WHEN p4.u < 0 THEN 'loss'
                WHEN p4.obl > 0 AND p4.local = 0 THEN 'obligation'
                WHEN p4.rmode = 'COMPLETION' AND NOT p4.reviewed AND p4.earned > 0 THEN 'completion'
                WHEN p4.reserve > 0 AND p4.local = 0 THEN 'reserve'
                WHEN p4.com > 0 AND p4.local = 0 THEN 'committed'
                WHEN p4.basis = 'CONSOLIDATED' AND p4.ccap < p4.local AND p4.ccap <= p4.cap THEN 'consolidated-company'
                WHEN p4.basis = 'CONSOLIDATED' AND p4.cap < p4.local THEN 'consolidated'
                WHEN p4.mode = 'FORMAL' AND p4.cov - p4.appr - p4.ret < 0 THEN 'formal-drift'
           END,
           p4.ccap
    FROM p4;
$$;
COMMENT ON FUNCTION public.fngenericpartner_scopes(text, date, text) IS
    '580/586: per partner per scope earned / distributed / overdistributed / reserve / eligible + the shared company capacity. Non-posting.';

-- What one partner may still be paid as profit from ONE scope now.
CREATE OR REPLACE FUNCTION public.fngenericpartner_eligiblein(p_farmid text, p_partnerid integer, p_projectid integer, p_ownlineid integer DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
    WITH own AS (
        SELECT COALESCE((SELECT l.amount FROM genericpartnerdistributionlines l
                         JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = l.genericpartnerdistributionid
                         WHERE l.genericpartnerdistributionlineid = p_ownlineid AND d.farmid = p_farmid
                           AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'
                           AND d.genericprojectid IS NOT DISTINCT FROM p_projectid), 0) AS amt
    ), s AS (
        SELECT * FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s
        WHERE s.partnerid = p_partnerid AND s.projectid IS NOT DISTINCT FROM p_projectid
    )
    SELECT COALESCE((SELECT CASE WHEN s.basis = 'CONSOLIDATED'
                                 THEN LEAST(s.localeligible, s.capacity, s.companycapacity) + own.amt
                                 ELSE s.localeligible + own.amt END FROM s, own),
                    (SELECT amt FROM own));
$$;

-- Company-wide figure for one partner (older readers).
CREATE OR REPLACE FUNCTION public.fngenericpartner_eligible(p_farmid text, p_partnerid integer, p_ownlineid integer DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s WHERE s.partnerid = p_partnerid),
    own AS (
        SELECT COALESCE((SELECT l.amount FROM genericpartnerdistributionlines l
                         JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = l.genericpartnerdistributionid
                         WHERE l.genericpartnerdistributionlineid = p_ownlineid AND d.farmid = p_farmid
                           AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'), 0) AS amt
    )
    SELECT COALESCE((SELECT CASE WHEN max(s.basis) = 'CONSOLIDATED'
                                 THEN LEAST(sum(s.localeligible), max(s.capacity), max(s.companycapacity))
                                 ELSE sum(s.localeligible) END FROM s), 0)
         + (SELECT amt FROM own);
$$;

-- The company capacity now (0 when there is nothing to share; NULL never).
CREATE OR REPLACE FUNCTION public.fngenericpartner_companycapacity(p_farmid text)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT max(s.companycapacity) FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s),
                    GREATEST(ROUND(fngenericpartner_unassigned(p_farmid, 'all', NULL, NULL), 2), 0));
$$;

-- ------------------------------------------------- checking one payout ---
-- 580 + the shared company capacity under CONSOLIDATED.
CREATE OR REPLACE FUNCTION public.fngenericpartner_checkpayout(p_farmid text, p_entryid integer)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    o genericownercontributiondraws;
    v_parts jsonb := '[]'::jsonb;
    v_ok boolean := TRUE;
    v_msg text;
    v_total numeric := 0;
    v_cap numeric;
    v_ccap numeric;
    v_own numeric;
    v_basis text := (fngenericpartner_policy(p_farmid)).basis;
    r record;
    v_el numeric;
    v_label text;
BEGIN
    SELECT * INTO o FROM genericownercontributiondraws WHERE genericownerentryid = p_entryid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', FALSE, 'message', 'Payment not found.'); END IF;
    FOR r IN SELECT e.projectid, -SUM(e.amount) AS amt FROM fngenericpartner_entries(p_farmid) e
             WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = p_entryid GROUP BY e.projectid LOOP
        v_el := GREATEST(fngenericpartner_eligiblein(p_farmid, o.partnerid, r.projectid, o.distributionlineid), 0);
        v_label := fngenericpartner_scopelabel(r.projectid);
        v_total := v_total + r.amt;
        v_parts := v_parts || jsonb_build_object('projectId', r.projectid, 'label', v_label, 'amount', r.amt, 'eligible', v_el,
            'restriction', (SELECT s.restriction FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s
                            WHERE s.partnerid = o.partnerid AND s.projectid IS NOT DISTINCT FROM r.projectid));
        IF r.amt > v_el AND v_ok THEN
            v_ok := FALSE;
            v_msg := format('Only %s of profit can be distributed to %s from %s now (this payment takes %s).',
                to_char(v_el, 'FM999,999,999,990.00'), (SELECT name FROM genericpartners WHERE genericpartnerid = o.partnerid),
                v_label, to_char(r.amt, 'FM999,999,999,990.00'));
            IF EXISTS (SELECT 1 FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s WHERE s.partnerid = o.partnerid
                         AND s.projectid IS NOT DISTINCT FROM r.projectid AND s.overdistributed > 0) THEN
                v_msg := v_msg || ' This partner has received more profit from it than their current calculated earnings support; '
                               || 'further distributions are unavailable until the deficit is recovered.';
            END IF;
            -- 586: say which consolidated limit binds (the scope itself may be profitable)
            v_msg := v_msg || COALESCE((SELECT CASE s.restriction
                    WHEN 'consolidated-company' THEN ' Consolidated company profitability: the company as a whole can distribute only '
                        || to_char(s.companycapacity, 'FM999,999,999,990.00') || ' more profit, shared by all partners. This scope''s own profit is unchanged; the restriction comes from the company''s combined result.'
                    WHEN 'consolidated' THEN ' Consolidated company profitability: across all projects this partner may receive only '
                        || to_char(s.capacity, 'FM999,999,999,990.00') || ' more.' END
                FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s
                WHERE s.partnerid = o.partnerid AND s.projectid IS NOT DISTINCT FROM r.projectid), '');
        END IF;
        IF o.distributionclass = 'Final' AND fngenericpartner_reviewed(p_farmid, r.projectid) IS NULL AND v_ok THEN
            v_ok := FALSE;
            v_msg := v_label || ' has no settled financial review, so this cannot be a final distribution. Record it as interim, or complete the review first.';
        END IF;
    END LOOP;
    IF v_basis = 'CONSOLIDATED' THEN
        v_own := COALESCE((SELECT l.amount FROM genericpartnerdistributionlines l
                    WHERE l.genericpartnerdistributionlineid = o.distributionlineid AND l.status = 'Pending'), 0);
        SELECT MAX(s.capacity) INTO v_cap FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s WHERE s.partnerid = o.partnerid;
        v_cap := COALESCE(v_cap, 0) + v_own;
        v_ccap := fngenericpartner_companycapacity(p_farmid) + v_own;
        IF v_ok AND v_total > v_ccap THEN
            v_ok := FALSE;
            v_msg := format('Consolidated company profitability: the company as a whole can distribute only %s more profit, shared by all partners (this payment takes %s). Individual projects may still be profitable; the restriction comes from the company''s combined result.',
                to_char(GREATEST(v_ccap, 0), 'FM999,999,999,990.00'), to_char(v_total, 'FM999,999,999,990.00'));
        END IF;
        IF v_ok AND v_total > v_cap THEN
            v_ok := FALSE;
            v_msg := format('Consolidated company profitability allows only %s more to this partner across all projects (this payment takes %s).',
                to_char(GREATEST(v_cap, 0), 'FM999,999,999,990.00'), to_char(v_total, 'FM999,999,999,990.00'));
        END IF;
    END IF;
    RETURN jsonb_build_object('ok', v_ok, 'message', v_msg, 'parts', v_parts, 'total', v_total, 'basis', v_basis,
                              'capacity', v_cap, 'companyCapacity', v_ccap);
END $function$;

-- ---------------------------------------------- agreement settlement period ---
CREATE OR REPLACE FUNCTION public.spgenericpartner_setagreementterms(p_farmid text, p_agreementid integer, p_data jsonb, p_by text)
 RETURNS void LANGUAGE plpgsql AS $function$
DECLARE a genericpartneragreements; v_mode text := NULLIF(upper(btrim(COALESCE(p_data->>'reserveMode', ''))), '');
        v_period text := NULLIF(upper(btrim(COALESCE(p_data->>'settlementPeriod', ''))), '');
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO a FROM genericpartneragreements WHERE genericpartneragreementid = p_agreementid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Agreement not found.' USING ERRCODE = 'P0001'; END IF;
    IF a.status <> 'Draft' THEN
        RAISE EXCEPTION 'Agreement % is approved and binding. Record a new agreement that supersedes it to change its distribution terms.', a.agreementnumber USING ERRCODE = 'P0001';
    END IF;
    IF v_mode = 'INHERIT' THEN v_mode := NULL; END IF;
    IF v_mode IS NOT NULL AND v_mode NOT IN ('NONE', 'PERCENT', 'COMPLETION') THEN RAISE EXCEPTION 'Choose a reserve policy.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode = 'PERCENT' AND (COALESCE(NULLIF(p_data->>'reservePct', '')::numeric, 0) <= 0 OR (p_data->>'reservePct')::numeric > 100) THEN
        RAISE EXCEPTION 'Enter a reserve percentage above 0 and at most 100.' USING ERRCODE = 'P0001';
    END IF;
    v_period := COALESCE(v_period, a.settlementperiod);
    IF v_period NOT IN ('CUMULATIVE', 'MONTHLY', 'QUARTERLY', 'ANNUAL') THEN
        RAISE EXCEPTION 'Choose how profit and loss are netted: over the whole agreement, monthly, quarterly or annually.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartneragreements SET reservemode = v_mode,
        reservepct = CASE WHEN v_mode = 'PERCENT' THEN (p_data->>'reservePct')::numeric END,
        allowoffsets = NULLIF(p_data->>'allowOffsets', '')::boolean, settlementperiod = v_period,
        updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericpartneragreementid = p_agreementid;
    PERFORM fngenericpartner_audit(p_farmid, 'AgreementTermsChanged', 'Agreement', p_agreementid, NULL, a.genericprojectid,
        jsonb_build_object('reserveMode', a.reservemode, 'reservePct', a.reservepct, 'allowOffsets', a.allowoffsets, 'settlementPeriod', a.settlementperiod),
        jsonb_build_object('reserveMode', v_mode, 'reservePct', p_data->'reservePct', 'allowOffsets', p_data->'allowOffsets', 'settlementPeriod', v_period), NULL, p_by);
END $function$;

-- Last day of the settlement period a day belongs to (CUMULATIVE: open-ended).
CREATE OR REPLACE FUNCTION public.fngenericpartner_periodend(p_period text, p_day date)
RETURNS date LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE COALESCE(p_period, 'CUMULATIVE')
        WHEN 'MONTHLY'   THEN (date_trunc('month', p_day) + interval '1 month - 1 day')::date
        WHEN 'QUARTERLY' THEN (date_trunc('quarter', p_day) + interval '3 months - 1 day')::date
        WHEN 'ANNUAL'    THEN (date_trunc('year', p_day) + interval '1 year - 1 day')::date
        ELSE DATE '2999-12-31' END;
$$;

-- 586: fngenericpartner_entries (live body; calculated-row wording only)
CREATE OR REPLACE FUNCTION public.fngenericpartner_entries(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, kind text, account text, sourcetype text, sourceid integer, ref text, description text, amount numeric, posted boolean, createdat timestamp without time zone)
 LANGUAGE sql
 STABLE
AS $function$
    WITH oe AS (
        SELECT o.* FROM genericownercontributiondraws o
        WHERE o.farmid = p_farmid AND o.partnerid IS NOT NULL AND o.status IN ('Posted', 'Draft')
    ), ks AS (
        SELECT k.keyid, k.projectid, k.share FROM fngenericproject_keyshares(p_farmid) k
        WHERE k.keytype = 'OwnerEntry' AND k.keyid IN (SELECT genericownerentryid FROM oe)
    ), oe_signed AS (
        SELECT o.*, CASE WHEN o.entrytype = 'Contribution' THEN o.amount ELSE -o.amount END AS signed
        FROM oe o
    ), oe_parts AS (
        SELECT o.genericownerentryid, k.projectid, round(o.signed * k.share, 2) AS amount
        FROM oe_signed o JOIN ks k ON k.keyid = o.genericownerentryid
    ), oe_split AS (
        SELECT p.genericownerentryid, p.projectid, p.amount FROM oe_parts p WHERE p.amount <> 0
        UNION ALL
        SELECT o.genericownerentryid, NULL::int,
               o.signed - COALESCE((SELECT sum(p.amount) FROM oe_parts p WHERE p.genericownerentryid = o.genericownerentryid), 0)
        FROM oe_signed o
    )
    SELECT o.partnerid, s.projectid, o.entrydate::date, o.partnermovement,
           fngenericpartner_movementaccount(o.partnermovement),
           'OwnerEntry', o.genericownerentryid,
           COALESCE(NULLIF(o.referenceno, ''), 'OM-' || o.genericownerentryid),
           COALESCE(NULLIF(o.notes, ''), CASE o.partnermovement
                WHEN 'Contribution' THEN 'Capital contribution' WHEN 'CapitalWithdrawal' THEN 'Capital withdrawal'
                WHEN 'ProfitDistribution' THEN 'Profit distribution' WHEN 'Drawing' THEN 'Drawing (advance)'
                WHEN 'LoanToPartner' THEN 'Loan to partner' WHEN 'LoanRepayment' THEN 'Loan repaid by partner'
                WHEN 'DistributionRepayment' THEN 'Profit distribution repayment'
                ELSE 'Settlement payment' END),
           -- Loan rows: + = partner owes the company more (receivable), - = repaid.
           CASE WHEN o.partnermovement IN ('LoanToPartner', 'LoanRepayment') THEN -s.amount ELSE s.amount END,
           o.status = 'Posted', o.createdat
    FROM oe_split s JOIN oe o ON o.genericownerentryid = s.genericownerentryid
    WHERE s.amount <> 0
    UNION ALL
    SELECT b.genericpartnerid, b.genericprojectid, b.cutoffdate, 'Opening', v.account,
           'OpeningBalance', b.genericpartneropeningbalanceid, 'OPEN-' || b.genericpartneropeningbalanceid,
           COALESCE(b.notes, 'Opening balance at ' || to_char(b.cutoffdate, 'DD Mon YYYY')) || ' (' || lower(v.account) || ')',
           v.amount, TRUE, b.createdat
    FROM genericpartneropeningbalances b
    CROSS JOIN LATERAL (VALUES ('Capital', b.capitalamount), ('Current', b.currentamount)) v(account, amount)
    WHERE b.farmid = p_farmid AND b.status = 'Approved' AND v.amount <> 0
    UNION ALL
    SELECT l.genericpartnerid, l.genericprojectid, a.periodto,
           CASE WHEN l.amount >= 0 THEN 'ProfitAllocation' ELSE 'LossAllocation' END, 'Current',
           'Allocation', a.genericpartnerallocationid, a.allocationnumber,
           CASE a.kind WHEN 'Adjustment' THEN 'Allocation correction' WHEN 'RetainedRelease' THEN 'Retained profit released'
                ELSE CASE WHEN l.amount >= 0 THEN 'Approved profit allocation' ELSE 'Approved loss allocation' END END
             || ' ' || to_char(a.periodfrom, 'DD Mon YYYY') || ' – ' || to_char(a.periodto, 'DD Mon YYYY'),
           l.amount, a.status = 'Approved', a.createdat
    FROM genericpartnerallocationlines l
    JOIN genericpartnerallocations a ON a.genericpartnerallocationid = l.genericpartnerallocationid
    WHERE a.farmid = p_farmid AND a.status IN ('Approved', 'Draft') AND l.amount <> 0
    UNION ALL
    SELECT x.genericpartnerid, x.genericprojectid, x.adjdate, x.kind, x.account,
           'Adjustment', x.genericpartneradjustmentid, 'ADJ-' || x.genericpartneradjustmentid,
           CASE WHEN x.kind = 'Transfer' THEN 'Transfer to ' || tp.name || ': ' ELSE 'Adjustment: ' END || x.reason,
           CASE WHEN x.kind = 'Transfer' THEN -x.amount ELSE x.amount END, x.status = 'Approved', x.createdat
    FROM genericpartneradjustments x LEFT JOIN genericpartners tp ON tp.genericpartnerid = x.topartnerid
    WHERE x.farmid = p_farmid AND x.status IN ('Approved', 'Draft')
    UNION ALL
    SELECT x.topartnerid, x.genericprojectid, x.adjdate, 'Transfer', x.account,
           'Adjustment', x.genericpartneradjustmentid, 'ADJ-' || x.genericpartneradjustmentid,
           'Transfer from ' || fp.name || ': ' || x.reason, x.amount, x.status = 'Approved', x.createdat
    FROM genericpartneradjustments x JOIN genericpartners fp ON fp.genericpartnerid = x.genericpartnerid
    WHERE x.farmid = p_farmid AND x.kind = 'Transfer' AND x.status IN ('Approved', 'Draft')
    UNION ALL
    -- 580: an approved recovery offset, non-cash. The source scope gives up
    -- earnings (like a distribution), the destination's deficit is recovered
    -- (like a repayment). The partner's total never changes.
    SELECT f.genericpartnerid, v.projectid, f.offsetdate, 'RecoveryOffset', 'Current',
           'RecoveryOffset', f.genericpartnerrecoveryoffsetid, f.offsetnumber,
           CASE WHEN v.amount < 0 THEN 'Recovery offset: earnings used to recover '
                     || COALESCE((SELECT projectnumber FROM genericprojects WHERE genericprojectid = f.destprojectid), 'General')
                ELSE 'Recovery offset: deficit recovered from '
                     || COALESCE((SELECT projectnumber FROM genericprojects WHERE genericprojectid = f.sourceprojectid), 'General') END,
           v.amount, TRUE, f.createdat
    FROM genericpartnerrecoveryoffsets f
    CROSS JOIN LATERAL (VALUES (f.sourceprojectid, -f.amount), (f.destprojectid, f.amount)) v(projectid, amount)
    WHERE f.farmid = p_farmid AND f.status = 'Approved'
    UNION ALL
    -- 555/586: the calculated share (net result per scope and agreement version,
    -- carried as daily increments) of every day no approved allocation run covers.
    -- Not a partner transaction: statements and transaction lists leave it out.
    SELECT a.partnerid, a.projectid, a.day,
           CASE WHEN a.amount >= 0 THEN 'ProfitAllocation' ELSE 'LossAllocation' END, 'Current',
           'AutoShare', NULL::int, 'AUTO-' || to_char(a.day, 'YYYYMMDD'),
           'Calculated net profit / loss share (from the P&L)',
           a.amount, TRUE, a.day::timestamp
    FROM fngenericpartner_autoshares(p_farmid) a;
$function$;

-- 586: fngenericpartner_calc (live body; groups per settlement period)
CREATE OR REPLACE FUNCTION public.fngenericpartner_calc(p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date, p_retained numeric, p_groups jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_groups jsonb := '[]'::jsonb;
    v_g record;
    v_pos numeric := 0;
    v_ret numeric := round(COALESCE(p_retained, 0), 2);   -- fixed scale: the hash compares text
    v_retleft numeric;
    v_retg numeric;
    v_alloc numeric;
    v_basis text;
    v_ratios jsonb;
    v_lines jsonb;
    v_missing record;
    v_recognised numeric := 0;
    v_already numeric := 0;
    v_excluded numeric := 0;
    v_warn jsonb := '[]'::jsonb;
    v_company numeric;
    v_breakdown jsonb;
    v_i integer := 0;
    v_n integer;
BEGIN
    IF p_scope NOT IN ('Company', 'Project') THEN RAISE EXCEPTION 'Scope must be Company or Project.' USING ERRCODE = 'P0001'; END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'Choose a valid period.' USING ERRCODE = 'P0001';
    END IF;
    IF p_scope = 'Project' THEN
        PERFORM fngenericproject_require(p_farmid, p_projectid);
        IF p_groups IS NULL AND fngenericpartner_projectmode(p_farmid, p_projectid) = 'None' THEN
            RAISE EXCEPTION 'This project is set to "no separate project allocation". Its profit is shared in company runs.' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    IF v_ret < 0 THEN RAISE EXCEPTION 'Retained profit cannot be negative.' USING ERRCODE = 'P0001'; END IF;

    IF to_regclass('pg_temp._pa_rows') IS NULL THEN
        CREATE TEMP TABLE _pa_rows (projectid integer, day date, amount numeric, owner integer, agreementid integer) ON COMMIT DROP;
        CREATE TEMP TABLE _pa_groups (projectid integer, agreementid integer, fromday date, today date, result numeric) ON COMMIT DROP;
    END IF;
    TRUNCATE _pa_rows; TRUNCATE _pa_groups;

    IF p_groups IS NULL THEN
        INSERT INTO _pa_rows (projectid, day, amount)
        SELECT d.projectid, d.day, d.amount FROM fngenericpartner_dailyresult(p_farmid, p_from, p_to) d
        WHERE p_scope = 'Company' OR d.projectid = p_projectid;
        UPDATE _pa_rows SET owner = fngenericpartner_dayowner(p_farmid, projectid, day);
        -- A project run may not reach into days a company run already shared.
        SELECT COALESCE(sum(amount) FILTER (WHERE owner IS NOT NULL), 0),
               COALESCE(sum(amount) FILTER (WHERE owner IS NULL), 0)
          INTO v_already, v_recognised FROM _pa_rows;
        DELETE FROM _pa_rows WHERE owner IS NOT NULL;
        UPDATE _pa_rows SET agreementid = fngenericpartner_sliceagreement(p_farmid, projectid, day);
        SELECT r.projectid, r.day INTO v_missing FROM _pa_rows r WHERE r.agreementid IS NULL ORDER BY r.day LIMIT 1;
        IF FOUND THEN
            RAISE EXCEPTION 'No approved profit-sharing agreement covers % for %. Approve one that starts on or before that date.',
                to_char(v_missing.day, 'DD Mon YYYY'),
                COALESCE((SELECT 'project ' || projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = v_missing.projectid), 'general company activity')
                USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO _pa_groups
        -- 586: one group per scope, agreement version AND settlement period
        SELECT r.projectid, r.agreementid,
               GREATEST(p_from, a.effectivefrom, fngenericpartner_periodstart(a.settlementperiod, r.day)),
               LEAST(p_to, COALESCE(a.effectiveto, p_to), fngenericpartner_periodend(a.settlementperiod, r.day)), sum(r.amount)
        FROM _pa_rows r JOIN genericpartneragreements a ON a.genericpartneragreementid = r.agreementid
        GROUP BY r.projectid, r.agreementid, a.effectivefrom, a.effectiveto,
                 fngenericpartner_periodstart(a.settlementperiod, r.day), fngenericpartner_periodend(a.settlementperiod, r.day);

        SELECT COALESCE(sum(l.amount), 0) INTO v_excluded FROM fngenericpartner_resultlines(p_farmid, p_from, p_to) l
        WHERE l.sign = 0 AND (p_scope = 'Company' OR l.projectid = p_projectid)
          AND fngenericpartner_dayowner(p_farmid, l.projectid, l.day) IS NULL;

        SELECT COALESCE(jsonb_agg(jsonb_build_object('section', section, 'line', line, 'amount', amt, 'counted', sign <> 0)
                                  ORDER BY CASE section WHEN 'revenue' THEN 1 WHEN 'direct' THEN 2 WHEN 'operating' THEN 3 ELSE 4 END, line), '[]'::jsonb)
          INTO v_breakdown
        FROM (SELECT l.section, l.line, l.sign, sum(l.amount) amt FROM fngenericpartner_resultlines(p_farmid, p_from, p_to) l
              WHERE (p_scope = 'Company' OR l.projectid = p_projectid)
                AND fngenericpartner_dayowner(p_farmid, l.projectid, l.day) IS NULL
              GROUP BY l.section, l.line, l.sign HAVING sum(l.amount) <> 0) b;
    ELSE
        INSERT INTO _pa_groups
        SELECT NULLIF(g->>'projectId', '')::int, (g->>'agreementId')::int, (g->>'from')::date, (g->>'to')::date, (g->>'result')::numeric
        FROM jsonb_array_elements(p_groups) g WHERE (g->>'result')::numeric <> 0;
        SELECT COALESCE(sum(result), 0) INTO v_recognised FROM _pa_groups;
        v_breakdown := '[]'::jsonb;
    END IF;

    SELECT COALESCE(sum(result) FILTER (WHERE result > 0), 0), count(*) INTO v_pos, v_n FROM _pa_groups;
    IF v_ret > v_pos THEN
        RAISE EXCEPTION 'You can retain at most % (the profit available in this run).', to_char(v_pos, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    v_retleft := v_ret;

    FOR v_g IN SELECT g.*, row_number() OVER (ORDER BY g.result DESC, g.projectid NULLS FIRST, g.agreementid) AS rk,
                      count(*) FILTER (WHERE g.result > 0) OVER () AS npos
               FROM _pa_groups g ORDER BY g.result DESC, g.projectid NULLS FIRST, g.agreementid LOOP
        v_i := v_i + 1;
        IF v_g.result > 0 AND v_ret > 0 THEN
            v_retg := CASE WHEN v_g.rk = v_g.npos THEN v_retleft ELSE round(v_ret * v_g.result / v_pos, 2) END;
            v_retleft := v_retleft - v_retg;
        ELSE
            v_retg := 0;
        END IF;
        v_alloc := v_g.result - v_retg;
        v_basis := CASE WHEN v_g.result >= 0 THEN 'Profit' ELSE 'Loss' END;
        v_ratios := fngenericpartner_ratios(v_g.agreementid, v_basis);
        SELECT COALESCE(jsonb_agg(jsonb_build_object('partnerId', s.partnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
                        'share', s.share, 'amount', s.amount) ORDER BY p.partnercode), '[]'::jsonb)
          INTO v_lines
        FROM fngenericpartner_split(v_alloc, v_ratios) s JOIN genericpartners p ON p.genericpartnerid = s.partnerid;
        v_groups := v_groups || jsonb_build_object(
            'projectId', v_g.projectid,
            'projectLabel', COALESCE((SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = v_g.projectid), 'General company activity'),
            'agreementId', v_g.agreementid,
            'agreementNumber', (SELECT agreementnumber || ' ' || name FROM genericpartneragreements WHERE genericpartneragreementid = v_g.agreementid),
            'from', v_g.fromday, 'to', v_g.today, 'result', v_g.result, 'retained', v_retg, 'allocated', v_alloc,
            'basis', v_basis, 'ratios', v_ratios, 'lines', v_lines);
    END LOOP;

    IF p_groups IS NULL AND p_scope = 'Project' THEN
        SELECT COALESCE(sum(amount), 0) INTO v_company FROM fngenericpartner_dailyresult(p_farmid, p_from, p_to);
        IF v_company < 0 AND v_recognised > 0 THEN
            v_warn := v_warn || jsonb_build_object('code', 'company-loss', 'message',
                format('For information: the company as a whole made a loss of %s in this period, while this project made a profit. The allocation uses this project''s own result; any company-wide restriction applies to distributions, separately.',
                       to_char(-v_company, 'FM999,999,999,990.00')));
        END IF;
    END IF;
    IF v_already <> 0 THEN
        v_warn := v_warn || jsonb_build_object('code', 'already-allocated', 'message',
            format('%s of this period''s result was already shared in earlier allocations and is left out.', to_char(v_already, 'FM999,999,999,990.00')));
    END IF;
    IF v_n = 0 THEN
        v_warn := v_warn || jsonb_build_object('code', 'nothing', 'message', 'There is no unshared profit or loss in this period.');
    END IF;
    IF EXISTS (SELECT 1 FROM genericpartnerallocations a WHERE a.farmid = p_farmid AND a.status = 'Draft'
               AND a.kind = 'Period' AND a.periodfrom <= p_to AND a.periodto >= p_from
               AND (p_scope = 'Company' OR a.scope = 'Company' OR a.genericprojectid = p_projectid)) THEN
        v_warn := v_warn || jsonb_build_object('code', 'overlapping-draft', 'message',
            'Another draft allocation covers some of these days. Only one of them can be approved.');
    END IF;

    RETURN jsonb_build_object(
        'scope', p_scope, 'projectId', p_projectid, 'from', p_from, 'to', p_to,
        'recognised', v_recognised, 'alreadyAllocated', v_already, 'retained', v_ret,
        'allocated', v_recognised - v_ret, 'excludedInventoryPurchases', v_excluded,
        'breakdown', v_breakdown, 'groups', v_groups,
        'partners', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('partnerId', pid, 'partnerName', nm, 'partnerCode', cd,
                       'profit', COALESCE(pr, 0), 'loss', COALESCE(lo, 0), 'net', net) ORDER BY cd)
            FROM (SELECT (l->>'partnerId')::int pid, max(l->>'partnerName') nm, max(l->>'partnerCode') cd,
                         sum((l->>'amount')::numeric) FILTER (WHERE (l->>'amount')::numeric > 0) pr,
                         -sum((l->>'amount')::numeric) FILTER (WHERE (l->>'amount')::numeric < 0) lo,
                         sum((l->>'amount')::numeric) net
                  FROM jsonb_array_elements(v_groups) g, jsonb_array_elements(g->'lines') l
                  GROUP BY (l->>'partnerId')::int) x), '[]'::jsonb),
        'warnings', v_warn,
        'hash', md5(v_groups::text || round(v_ret, 2)::text));
END
$function$;

-- 586: fngenericpartner_sharing (live body; company capacity)
CREATE OR REPLACE FUNCTION public.fngenericpartner_sharing(p_farmid text, p_scope text DEFAULT 'all'::text, p_projectid integer DEFAULT NULL::integer, p_asof date DEFAULT NULL::date, p_mode text DEFAULT NULL::text)
 RETURNS TABLE(partnerid integer, mode text, estimated numeric, estimatedcovered numeric, approved numeric, retained numeric, autoposted numeric, openingcurrent numeric, currentadjust numeric, distributed numeric, committed numeric, drift numeric, unallocated numeric, estimatedundistributed numeric, formalundistributed numeric, eligible numeric, basis text, calculated numeric, earned numeric, drawings numeric, repaid numeric, offsetin numeric, offsetout numeric, netdistributed numeric, undistributed numeric, overdistributed numeric, economicloss numeric, deficit numeric, reserverequired numeric, reserveshortfall numeric, obligation numeric, requested numeric, localeligible numeric, capacity numeric, restriction text, scopes integer)
 LANGUAGE sql
 STABLE
AS $function$
    WITH s AS (
        SELECT * FROM fngenericpartner_scopes(p_farmid, p_asof, p_mode) s
        WHERE fngenericpartner_inscope(p_scope, p_projectid, s.projectid)
    ), g AS (
        SELECT s.partnerid,
               SUM(s.estimated) est, SUM(s.estimatedcovered) cov, SUM(s.approved) appr, SUM(s.retained) ret, SUM(s.autoposted) auto,
               SUM(s.openingcurrent) opn, SUM(s.currentadjust) adj, SUM(s.grossdistributed) dist, SUM(s.committed) com,
               SUM(s.drift) drift, SUM(s.calculated) calc, SUM(s.earned) earned, SUM(s.drawings) draw, SUM(s.repaid) rep,
               SUM(s.offsetin) ofin, SUM(s.offsetout) ofout, SUM(s.netdistributed) net, SUM(s.undistributed) u,
               SUM(s.overdistributed) od, SUM(s.economicloss) loss, SUM(s.deficit) def, SUM(s.reserverequired) res,
               SUM(s.reserveshortfall) sf, SUM(s.obligation) obl, SUM(s.requested) asked, SUM(s.localeligible) loc,
               MAX(s.capacity) cap, MAX(s.companycapacity) ccap, MAX(s.basis) basis,
               (array_agg(s.restriction ORDER BY s.localeligible, s.projectid NULLS FIRST) FILTER (WHERE s.restriction IS NOT NULL))[1] AS why,
               COUNT(*)::int AS n
        FROM s GROUP BY s.partnerid
    )
    SELECT p.genericpartnerid, COALESCE(p_mode, fngenericpartner_mode(p_farmid)),
           COALESCE(g.est, 0), COALESCE(g.cov, 0), COALESCE(g.appr, 0), COALESCE(g.ret, 0), COALESCE(g.auto, 0),
           COALESCE(g.opn, 0), COALESCE(g.adj, 0), COALESCE(g.dist, 0), COALESCE(g.com, 0),
           COALESCE(g.drift, 0), COALESCE(g.est - g.appr - g.ret - g.auto, 0),
           COALESCE(g.calc - g.net, 0),
           COALESCE(g.opn + g.adj + g.appr + g.auto - g.net, 0),
           COALESCE(CASE WHEN g.basis = 'CONSOLIDATED' THEN LEAST(g.loc, g.cap, g.ccap) ELSE g.loc END, 0),
           COALESCE(g.basis, (fngenericpartner_policy(p_farmid)).basis),
           COALESCE(g.calc, 0), COALESCE(g.earned, 0), COALESCE(g.draw, 0), COALESCE(g.rep, 0), COALESCE(g.ofin, 0), COALESCE(g.ofout, 0),
           COALESCE(g.net, 0), COALESCE(g.u, 0), COALESCE(g.od, 0), COALESCE(g.loss, 0), COALESCE(g.def, 0),
           COALESCE(g.res, 0), COALESCE(g.sf, 0), COALESCE(g.obl, 0), COALESCE(g.asked, 0),
           COALESCE(g.loc, 0), COALESCE(g.cap, 0), g.why, COALESCE(g.n, 0)
    FROM genericpartners p LEFT JOIN g ON g.partnerid = p.genericpartnerid
    WHERE p.farmid = p_farmid;
$function$;

-- 586: spgenericpartner_sharing (live body; company capacity)
CREATE OR REPLACE FUNCTION public.spgenericpartner_sharing(p_farmid text, p_scope text DEFAULT 'all'::text, p_projectid integer DEFAULT NULL::integer, p_asof date DEFAULT NULL::date, p_mode text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH s AS (SELECT * FROM public.fngenericpartner_sharing(p_farmid, p_scope, p_projectid, p_asof, p_mode)),
    sc AS (SELECT * FROM public.fngenericpartner_scopes(p_farmid, p_asof, p_mode) x
           WHERE public.fngenericpartner_inscope(p_scope, p_projectid, x.projectid)),
    live AS (
        SELECT l.* FROM public.fngenericpartner_liveshares(p_farmid) l
        WHERE (p_asof IS NULL OR l.day <= p_asof) AND public.fngenericpartner_inscope(p_scope, p_projectid, l.projectid)
    ),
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
        'basis', (public.fngenericpartner_policy(p_farmid)).basis,
        'companyCapacity', public.fngenericpartner_companycapacity(p_farmid),
        'reserveMode', (public.fngenericpartner_policy(p_farmid)).reservemode,
        'reservePct', (public.fngenericpartner_policy(p_farmid)).reservepct,
        'scope', p_scope, 'projectId', p_projectid, 'asOf', p_asof,
        'netResult', (SELECT COALESCE(SUM(amt), 0) FROM days),
        'profitableResult', (SELECT COALESCE(SUM(amt), 0) FROM days WHERE amt > 0),
        'lossResult', (SELECT COALESCE(SUM(amt), 0) FROM days WHERE amt < 0),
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
            -- 586: under Consolidated the partners share ONE company capacity
            'eligible', CASE WHEN (public.fngenericpartner_policy(p_farmid)).basis = 'CONSOLIDATED'
                             THEN LEAST(COALESCE(SUM(GREATEST(eligible, 0)), 0), public.fngenericpartner_companycapacity(p_farmid))
                             ELSE COALESCE(SUM(GREATEST(eligible, 0)), 0) END,
            'eligibleByPartner', COALESCE(SUM(GREATEST(eligible, 0)), 0),
            'calculated', COALESCE(SUM(calculated), 0), 'earned', COALESCE(SUM(earned), 0), 'drawings', COALESCE(SUM(drawings), 0),
            'repaid', COALESCE(SUM(repaid), 0), 'netDistributed', COALESCE(SUM(netdistributed), 0),
            'undistributed', COALESCE(SUM(undistributed), 0), 'overdistributed', COALESCE(SUM(overdistributed), 0),
            'economicLoss', COALESCE(SUM(economicloss), 0), 'deficit', COALESCE(SUM(deficit), 0),
            'reserveRequired', COALESCE(SUM(reserverequired), 0), 'reserveShortfall', COALESCE(SUM(reserveshortfall), 0),
            'obligation', COALESCE(SUM(obligation), 0), 'requested', COALESCE(SUM(requested), 0)) FROM s),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'partnerId', s.partnerid, 'partnerCode', p.partnercode, 'name', p.name, 'status', p.status,
            'profitPct', (SELECT pct FROM pct WHERE pct.partnerid = s.partnerid AND basis = 'Profit'),
            'lossPct', (SELECT pct FROM pct WHERE pct.partnerid = s.partnerid AND basis = 'Loss'),
            'estimated', s.estimated, 'approved', s.approved, 'retained', s.retained, 'autoPosted', s.autoposted,
            'openingCurrent', s.openingcurrent, 'currentAdjust', s.currentadjust, 'distributed', s.distributed,
            'committed', s.committed, 'drift', s.drift, 'unallocated', s.unallocated,
            'estimatedUndistributed', s.estimatedundistributed, 'formalUndistributed', s.formalundistributed,
            'eligible', s.eligible,
            'calculated', s.calculated, 'earned', s.earned, 'drawings', s.drawings, 'repaid', s.repaid,
            'offsetIn', s.offsetin, 'offsetOut', s.offsetout, 'netDistributed', s.netdistributed,
            'undistributed', s.undistributed, 'overdistributed', s.overdistributed, 'economicLoss', s.economicloss,
            'deficit', s.deficit, 'reserveRequired', s.reserverequired, 'reserveShortfall', s.reserveshortfall,
            'obligation', s.obligation, 'requested', s.requested, 'localEligible', s.localeligible,
            'capacity', s.capacity, 'restriction', s.restriction,
            'byProject', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', x.projectid,
                                     'project', CASE WHEN x.projectid IS NULL THEN 'General' ELSE gp.projectnumber || ' — ' || gp.name END,
                                     'estimated', x.estimated, 'earned', x.earned, 'netDistributed', x.netdistributed,
                                     'undistributed', x.undistributed, 'overdistributed', x.overdistributed,
                                     'reserve', x.reserverequired, 'eligible', x.eligible, 'restriction', x.restriction)
                                     ORDER BY x.projectid NULLS FIRST)
                                   FROM sc x LEFT JOIN genericprojects gp ON gp.genericprojectid = x.projectid
                                   WHERE x.partnerid = s.partnerid), '[]'::jsonb))
            ORDER BY p.partnercode)
            FROM s JOIN genericpartners p ON p.genericpartnerid = s.partnerid
            WHERE s.estimated <> 0 OR s.approved <> 0 OR s.distributed <> 0 OR s.committed <> 0 OR s.repaid <> 0
               OR s.obligation <> 0 OR p.status = 'Active'), '[]'::jsonb));
$function$;

-- 586: spgenericpartner_recovery (live body; company capacity)
CREATE OR REPLACE FUNCTION public.spgenericpartner_recovery(p_farmid text, p_scope text DEFAULT 'all'::text, p_projectid integer DEFAULT NULL::integer, p_partnerid integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH pol AS (SELECT * FROM fngenericpartner_policy(p_farmid)),
    s AS (
        SELECT s.* FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s
        WHERE fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, s.projectid)
          AND (p_partnerid IS NULL OR s.partnerid = p_partnerid)
    )
    SELECT jsonb_build_object(
        'mode', fngenericpartner_mode(p_farmid),
        'policy', (SELECT jsonb_build_object('basis', basis, 'reserveMode', reservemode, 'reservePct', reservepct,
                       'allowOffsets', allowoffsets, 'effectiveFrom', effectivefrom,
                       'confirmed', genericpartnerdistributionpolicyid IS NOT NULL) FROM pol),
        'scope', COALESCE(p_scope, 'all'), 'projectId', p_projectid, 'partnerId', p_partnerid,
        'totals', (SELECT jsonb_build_object(
            'calculated', COALESCE(SUM(calculated), 0), 'earned', COALESCE(SUM(earned), 0), 'approved', COALESCE(SUM(approved), 0),
            'grossDistributed', COALESCE(SUM(grossdistributed), 0), 'repaid', COALESCE(SUM(repaid), 0),
            'offsetIn', COALESCE(SUM(offsetin), 0), 'offsetOut', COALESCE(SUM(offsetout), 0),
            'netDistributed', COALESCE(SUM(netdistributed), 0), 'undistributed', COALESCE(SUM(undistributed), 0),
            'overdistributed', COALESCE(SUM(overdistributed), 0), 'economicLoss', COALESCE(SUM(economicloss), 0),
            'deficit', COALESCE(SUM(deficit), 0), 'reserveRequired', COALESCE(SUM(reserverequired), 0),
            'reserveShortfall', COALESCE(SUM(reserveshortfall), 0), 'committed', COALESCE(SUM(committed), 0),
            'obligation', COALESCE(SUM(obligation), 0), 'requested', COALESCE(SUM(requested), 0),
            'localEligible', COALESCE(SUM(localeligible), 0),
            'overdistributedPartners', COUNT(DISTINCT partnerid) FILTER (WHERE overdistributed > 0)) FROM s),
        -- 586: Consolidated = each partner's own cap, then ONE shared company capacity
        'eligible', (SELECT CASE WHEN (SELECT basis FROM pol) = 'CONSOLIDATED'
                                 THEN LEAST(COALESCE(SUM(x.el), 0), fngenericpartner_companycapacity(p_farmid))
                                 ELSE COALESCE(SUM(x.el), 0) END FROM (
                        SELECT CASE WHEN MAX(s.basis) = 'CONSOLIDATED' THEN LEAST(SUM(s.localeligible), MAX(s.capacity))
                                    ELSE SUM(s.localeligible) END AS el
                        FROM s GROUP BY s.partnerid) x),
        'companyCapacity', fngenericpartner_companycapacity(p_farmid),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'partnerId', s.partnerid, 'partnerName', p.name, 'partnerCode', p.partnercode, 'partnerStatus', p.status,
            'projectId', s.projectid, 'scopeLabel', fngenericpartner_scopelabel(s.projectid), 'projectStatus', gp.status,
            'mode', s.mode, 'basis', s.basis,
            'calculated', s.calculated, 'earned', s.earned, 'approved', s.approved, 'retained', s.retained, 'drift', s.drift,
            'distributions', s.distributions, 'drawings', s.drawings, 'grossDistributed', s.grossdistributed,
            'repaid', s.repaid, 'offsetIn', s.offsetin, 'offsetOut', s.offsetout, 'netDistributed', s.netdistributed,
            'undistributed', s.undistributed, 'overdistributed', s.overdistributed, 'economicLoss', s.economicloss, 'deficit', s.deficit,
            'reserveMode', s.reservemode, 'reservePct', s.reservepct, 'reserveSource', s.reservesource, 'reviewed', s.reviewed,
            'reserveRequired', s.reserverequired, 'reserveShortfall', s.reserveshortfall,
            'committed', s.committed, 'obligation', s.obligation, 'requested', s.requested,
            'localEligible', s.localeligible, 'capacity', s.capacity, 'eligible', s.eligible, 'restriction', s.restriction,
            -- derived status: never stored, recomputed with the earnings
            'status', CASE
                WHEN s.obligation > 0 THEN 'Formal Recovery Outstanding'
                WHEN s.overdistributed > 0 AND s.requested > 0 THEN 'Repayment Pending'
                WHEN s.overdistributed > 0 AND (s.repaid > 0 OR s.offsetin > 0) THEN 'Partially Repaid'
                WHEN s.overdistributed > 0 THEN 'Overdistributed'
                WHEN (s.repaid > 0 OR s.offsetin > 0) THEN 'Repaid'
                ELSE 'No Overdistribution' END)
            ORDER BY p.partnercode, s.projectid NULLS FIRST)
            FROM s JOIN genericpartners p ON p.genericpartnerid = s.partnerid
            LEFT JOIN genericprojects gp ON gp.genericprojectid = s.projectid
            WHERE s.earned <> 0 OR s.grossdistributed <> 0 OR s.repaid <> 0 OR s.committed <> 0 OR s.obligation <> 0
               OR s.offsetin <> 0 OR s.offsetout <> 0 OR s.calculated <> 0), '[]'::jsonb),
        'alerts', COALESCE((SELECT jsonb_agg(jsonb_build_object('severity', a.severity, 'kind', a.kind, 'partnerId', a.partnerid,
                       'projectId', a.projectid, 'amount', a.amount, 'message', a.message) ORDER BY a.severity DESC, a.amount DESC)
                   FROM fngenericpartner_alerts(p_farmid) a
                   WHERE (p_partnerid IS NULL OR a.partnerid IS NULL OR a.partnerid = p_partnerid)
                     AND (COALESCE(p_scope, 'all') = 'all' OR fngenericpartner_inscope(p_scope, p_projectid, a.projectid))), '[]'::jsonb));
$function$;

-- 586: spgenericpartner_distributioncheck (live body; company capacity)
CREATE OR REPLACE FUNCTION public.spgenericpartner_distributioncheck(p_farmid text, p_id integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH d AS (SELECT * FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid),
    pos AS (SELECT * FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL)),
    sc AS (SELECT s.* FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s, d WHERE s.projectid IS NOT DISTINCT FROM d.genericprojectid),
    other AS (
        SELECT l.genericpartnerid, sum(l.amount) amt FROM genericpartnerdistributionlines l
        JOIN genericpartnerdistributions x USING (genericpartnerdistributionid)
        WHERE x.farmid = p_farmid AND x.genericpartnerdistributionid <> p_id AND x.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'
        GROUP BY 1)
    SELECT jsonb_build_object(
        'total', (SELECT sum(l.amount) FROM genericpartnerdistributionlines l WHERE l.genericpartnerdistributionid = p_id AND l.status = 'Pending'),
        'liquidity', spgenericpartner_liquidity(p_farmid),
        'cashAccountBalance', (SELECT currentbalance FROM genericcashaccounts c, d WHERE c.genericcashaccountid = d.genericcashaccountid),
        'scopeLabel', (SELECT COALESCE((SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = d.genericprojectid),
                                       'General company activities') FROM d),
        'basis', (fngenericpartner_policy(p_farmid)).basis,
        'companyCapacity', fngenericpartner_companycapacity(p_farmid),
        'classification', (SELECT classification FROM d),
        'reviewed', (SELECT fngenericpartner_reviewed(p_farmid, d.genericprojectid) IS NOT NULL FROM d),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'lineId', l.genericpartnerdistributionlineid, 'partnerId', l.genericpartnerid, 'partnerName', p.name,
            'amount', l.amount, 'undistributed', COALESCE(sc.undistributed, 0),
            'otherUnpaid', COALESCE(o.amt, 0),
            'overdistributed', COALESCE(sc.overdistributed, 0), 'reserve', COALESCE(sc.reserverequired, 0),
            'restriction', sc.restriction,
            -- 580: eligible in THIS run's scope; already nets other approved-unpaid lines
            'eligible', GREATEST(fngenericpartner_eligiblein(p_farmid, l.genericpartnerid, (SELECT genericprojectid FROM d), l.genericpartnerdistributionlineid), 0),
            'mode', fngenericpartner_mode(p_farmid),
            'excess', GREATEST(l.amount - GREATEST(fngenericpartner_eligiblein(p_farmid, l.genericpartnerid, (SELECT genericprojectid FROM d), l.genericpartnerdistributionlineid), 0), 0),
            'excessReason', l.excessreason) ORDER BY p.partnercode)
            FROM genericpartnerdistributionlines l JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
            LEFT JOIN sc ON sc.partnerid = l.genericpartnerid LEFT JOIN other o ON o.genericpartnerid = l.genericpartnerid
            WHERE l.genericpartnerdistributionid = p_id AND l.status = 'Pending'), '[]'::jsonb));
$function$;

-- 586: spgenericpartner_approvedistribution (live body; company capacity)
CREATE OR REPLACE FUNCTION public.spgenericpartner_approvedistribution(p_farmid text, p_id integer, p_excessreasons jsonb, p_by text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE d genericpartnerdistributions; v_chk jsonb; v_l jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO d FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Distribution not found.' USING ERRCODE = 'P0001'; END IF;
    IF d.status IN ('Approved', 'PartPaid', 'Paid') THEN RETURN; END IF;
    IF d.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft distribution can be approved.' USING ERRCODE = 'P0001'; END IF;
    -- one approval at a time per company, so two runs cannot both use the same eligible profit
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_distribute:' || p_farmid));
    IF d.classification = 'Final' AND fngenericpartner_reviewed(p_farmid, d.genericprojectid) IS NULL THEN
        RAISE EXCEPTION 'A final distribution needs a settled financial review of % first. Record it as interim, or complete the review.',
            COALESCE((SELECT projectnumber FROM genericprojects WHERE genericprojectid = d.genericprojectid), 'General company activities')
            USING ERRCODE = 'P0001';
    END IF;
    v_chk := spgenericpartner_distributioncheck(p_farmid, p_id);
    FOR v_l IN SELECT * FROM jsonb_array_elements(v_chk->'lines') LOOP
        IF (v_l->>'excess')::numeric > 0 THEN
            RAISE EXCEPTION '% would be paid % more than the profit eligible for distribution from % (%).%',
                v_l->>'partnerName', to_char((v_l->>'excess')::numeric, 'FM999,999,999,990.00'), v_chk->>'scopeLabel',
                to_char((v_l->>'eligible')::numeric, 'FM999,999,999,990.00'),
                CASE WHEN (v_l->>'overdistributed')::numeric > 0
                     THEN ' This partner has received more profit from it than their current calculated earnings support; distributions are unavailable until the deficit is recovered.'
                     WHEN v_l->>'mode' = 'FORMAL' THEN ' Formal profit allocation is on: approve a profit allocation first, or record a Drawing (advance).'
                     ELSE ' Record the rest as a Drawing (advance) instead.' END USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    -- 586: Consolidated -- the whole run must fit the ONE company capacity (other
    -- approved-unpaid runs are already deducted from it as commitments).
    IF v_chk->>'basis' = 'CONSOLIDATED' AND COALESCE((v_chk->>'total')::numeric, 0) > COALESCE((v_chk->>'companyCapacity')::numeric, 0) THEN
        RAISE EXCEPTION 'Consolidated company profitability: the company as a whole can distribute only % more profit, shared by all partners; this run pays %. Individual projects may still be profitable; the restriction comes from the company''s combined result.',
            to_char(GREATEST((v_chk->>'companyCapacity')::numeric, 0), 'FM999,999,999,990.00'),
            to_char((v_chk->>'total')::numeric, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartnerdistributions SET status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc')
    WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionApproved', 'Distribution', p_id, NULL, d.genericprojectid,
        jsonb_build_object('status', 'Draft'), jsonb_build_object('status', 'Approved', 'check', v_chk - 'liquidity'), NULL, p_by);
END
$function$;

-- 586: spgenericpartner_approvemovement (live body; company lock)
CREATE OR REPLACE FUNCTION public.spgenericpartner_approvemovement(p_farmid text, p_entryid integer, p_excessreason text, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    o genericownercontributiondraws;
    v_chk jsonb;
    v_pay jsonb;
    v_signed numeric;
    v_grand boolean;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO o FROM genericownercontributiondraws
    WHERE genericownerentryid = p_entryid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR o.partnerid IS NULL THEN
        RAISE EXCEPTION 'Partner movement not found in this company.' USING ERRCODE = 'P0001';
    END IF;
    IF o.status = 'Posted' THEN RETURN p_entryid; END IF;          -- already approved: a retry is harmless
    IF o.status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a draft can be approved (this one is %).', o.status USING ERRCODE = 'P0001';
    END IF;
    -- One approval at a time per partner so two drafts can't both pass the balance check.
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_money:' || p_farmid || ':' || o.partnerid));
    -- 586: profit payouts of DIFFERENT partners can consume the same company
    -- capacity (Consolidated): one at a time per company, the same lock as approving a run.
    IF o.partnermovement = 'ProfitDistribution' THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericpartner_distribute:' || p_farmid));
    END IF;

    v_chk := spgenericpartner_checkmovement(p_farmid, o.partnerid, o.partnermovement, o.amount,
                                            o.genericcashaccountid, o.genericownerentryid);
    -- 567 grandfathering: a run line approved ahead of entitlement before 567, with a reason.
    v_grand := EXISTS (SELECT 1 FROM genericpartnerdistributionlines dl
                       WHERE dl.genericpartnerdistributionlineid = o.distributionlineid
                         AND NULLIF(btrim(COALESCE(dl.excessreason, '')), '') IS NOT NULL
                         AND COALESCE(dl.excessreason, '') NOT LIKE 'Approved on %');
    IF o.partnermovement = 'ProfitDistribution' THEN
        -- 580: every scope the payment is tagged to is checked on its own
        v_pay := fngenericpartner_checkpayout(p_farmid, p_entryid);
        IF NOT (v_pay->>'ok')::boolean AND NOT v_grand THEN
            RAISE EXCEPTION '%', (v_pay->>'message') ||
                CASE WHEN fngenericpartner_mode(p_farmid) = 'FORMAL'
                     THEN ' Formal profit allocation is on: approve a profit allocation first, or record a Drawing (advance) with a reason.'
                     ELSE ' Record the rest as a Drawing (advance) with a reason if it must be paid now.' END
                USING ERRCODE = 'P0001';
        END IF;
    ELSIF (v_chk->>'excess')::boolean AND COALESCE(btrim(COALESCE(p_excessreason, o.excessreason)), '') = '' THEN
        RAISE EXCEPTION '%', (v_chk->'warnings'->0->>'message') USING ERRCODE = 'P0001';
    END IF;

    v_signed := CASE WHEN o.entrytype = 'Contribution' THEN o.amount ELSE -o.amount END;
    IF o.partnermovement IN ('LoanToPartner', 'LoanRepayment') AND current_setting('generic.partner_loan', TRUE) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Partner loan payments are approved on the Partner Loans tab.' USING ERRCODE = 'P0001';
    END IF;
    IF o.partnermovement = 'DistributionRepayment' AND current_setting('generic.partner_repayment', TRUE) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Profit distribution repayments are recorded with Record Repayment on the Distributions tab.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericcash_move(p_farmid, o.genericcashaccountid, v_signed, o.entrydate,
        'GenericOwner' || o.entrytype, o.genericownerentryid,
        COALESCE(o.notes, (SELECT name FROM genericpartners WHERE genericpartnerid = o.partnerid) || ' — ' ||
            CASE o.partnermovement WHEN 'Contribution' THEN 'capital contribution' WHEN 'CapitalWithdrawal' THEN 'capital withdrawal'
                 WHEN 'ProfitDistribution' THEN 'profit distribution' WHEN 'Drawing' THEN 'drawing'
                 WHEN 'LoanToPartner' THEN 'loan to partner' WHEN 'LoanRepayment' THEN 'loan repayment'
                 WHEN 'DistributionRepayment' THEN 'profit distribution repayment' ELSE 'settlement' END),
        p_by, v_signed < 0);

    UPDATE genericownercontributiondraws SET status = 'Posted', approvedby = p_by,
        approvedat = (now() at time zone 'utc'),
        excessreason = CASE WHEN (v_chk->>'excess')::boolean AND o.partnermovement <> 'ProfitDistribution'
                            THEN COALESCE(NULLIF(btrim(p_excessreason), ''), excessreason) ELSE excessreason END
    WHERE genericownerentryid = p_entryid;

    PERFORM fngenericpartner_audit(p_farmid, 'MovementApproved', 'Movement', p_entryid, o.partnerid, NULL,
        jsonb_build_object('status', 'Draft'),
        jsonb_build_object('status', 'Posted', 'movement', o.partnermovement, 'amount', o.amount,
                           'cashAccountId', o.genericcashaccountid, 'exceeded', (v_chk->>'excess')::boolean,
                           'distributionClass', o.distributionclass, 'scopeCheck', v_pay),
        p_excessreason, p_by, 'OwnerEntry:' || p_entryid);
    RETURN p_entryid;
END
$function$;

-- 586: spgenericpartner_createallocation (live body; Formal only)
CREATE OR REPLACE FUNCTION public.spgenericpartner_createallocation(p_farmid text, p_data jsonb, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE v_id integer; v_calc jsonb; v_key text := NULLIF(btrim(p_data->>'requestKey'), '');
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    -- 586: under Automatic sharing profit is shared from the P&L by itself; a new
    -- period allocation run would duplicate it. Corrections, retained-profit
    -- releases and reversals of historical runs stay available.
    IF fngenericpartner_mode(p_farmid) = 'AUTOMATIC' THEN
        RAISE EXCEPTION 'Automatic profit sharing is on: profit is shared from the P&L without allocation runs. Switch to Formal profit allocation in Partnership setup to calculate and approve allocations.' USING ERRCODE = 'P0001';
    END IF;
    IF v_key IS NOT NULL THEN
        SELECT genericpartnerallocationid INTO v_id FROM genericpartnerallocations WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;
    v_calc := spgenericpartner_previewallocation(p_farmid, p_data);
    IF jsonb_array_length(v_calc->'groups') = 0 THEN
        RAISE EXCEPTION 'There is no unshared profit or loss in this period.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartnerallocations (farmid, allocationnumber, kind, scope, genericprojectid, periodfrom, periodto,
        recognised, alreadyallocated, retained, allocated, previewhash, calc, requestkey, notes, createdby)
    VALUES (p_farmid, fngenericpartner_allocationnumber(p_farmid), 'Period', v_calc->>'scope', NULLIF(v_calc->>'projectId', '')::int,
        (v_calc->>'from')::date, (v_calc->>'to')::date, (v_calc->>'recognised')::numeric, (v_calc->>'alreadyAllocated')::numeric,
        (v_calc->>'retained')::numeric, (v_calc->>'allocated')::numeric, v_calc->>'hash', v_calc, v_key,
        NULLIF(btrim(p_data->>'notes'), ''), p_by)
    RETURNING genericpartnerallocationid INTO v_id;
    PERFORM fngenericpartner_writelines(p_farmid, v_id, v_calc);
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationCalculated', 'Allocation', v_id, NULL, NULLIF(v_calc->>'projectId', '')::int,
        NULL, v_calc - 'breakdown', NULL, p_by);
    RETURN v_id;
END
$function$;

-- 586: spgenericpartner_approveallocation (live body; Formal only)
CREATE OR REPLACE FUNCTION public.spgenericpartner_approveallocation(p_farmid text, p_allocationid integer, p_hash text, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE a genericpartnerallocations; v_calc jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_allocate:' || p_farmid));
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Allocation not found.' USING ERRCODE = 'P0001'; END IF;
    IF a.status = 'Approved' THEN RETURN a.calc; END IF;
    IF a.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft allocation can be approved (this one is %).', a.status USING ERRCODE = 'P0001'; END IF;
    IF a.kind = 'Period' AND fngenericpartner_mode(p_farmid) = 'AUTOMATIC' THEN
        RAISE EXCEPTION 'Automatic profit sharing is on: a period allocation run cannot be approved. Cancel this draft, or switch to Formal profit allocation in Partnership setup.' USING ERRCODE = 'P0001';
    END IF;

    IF a.kind = 'Period' THEN
        v_calc := fngenericpartner_calc(p_farmid, a.scope, a.genericprojectid, a.periodfrom, a.periodto, a.retained);
    ELSE
        v_calc := a.calc;                         -- Adjustment / RetainedRelease: re-checked below
        IF a.kind = 'Adjustment' AND md5((fngenericpartner_drift(p_farmid, a.adjustsid)->'groups')::text)
               IS DISTINCT FROM (a.calc->>'driftHash') THEN
            RAISE EXCEPTION 'The figures changed again since this correction was calculated. Cancel it and calculate a new one.' USING ERRCODE = 'P0001';
        END IF;
        IF a.kind = 'RetainedRelease' AND a.allocated > fngenericpartner_retainedavailable(p_farmid, a.genericprojectid, a.scope) THEN
            RAISE EXCEPTION 'Less retained profit is available now than this release needs.' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    IF (v_calc->>'hash') IS DISTINCT FROM a.previewhash OR (p_hash IS NOT NULL AND p_hash IS DISTINCT FROM a.previewhash) THEN
        RAISE EXCEPTION 'The figures changed since this allocation was previewed (another allocation was approved or transactions changed). Recalculate and review it again.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE genericpartnerallocations SET status = 'Approved', approvedby = p_by, approvedat = clock_timestamp() AT TIME ZONE 'utc'
    WHERE genericpartnerallocationid = p_allocationid;
    IF a.kind = 'Period' THEN
        INSERT INTO genericpartnerallocationcover (farmid, genericpartnerallocationid, slice, fromday, today)
        VALUES (p_farmid, p_allocationid, CASE WHEN a.scope = 'Company' THEN 'ALL' ELSE 'P:' || a.genericprojectid END,
                a.periodfrom, a.periodto);
    END IF;
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationApproved', 'Allocation', p_allocationid, NULL, a.genericprojectid,
        jsonb_build_object('status', 'Draft'),
        jsonb_build_object('status', 'Approved', 'allocated', a.allocated, 'retained', a.retained, 'hash', a.previewhash,
                           'partners', a.calc->'partners'), NULL, p_by);
    RETURN a.calc;
END
$function$;

-- 586: fngenericpartner_agreementjson (live body; distribution terms)
CREATE OR REPLACE FUNCTION public.fngenericpartner_agreementjson(p_agreementid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$

    SELECT jsonb_build_object(

        'agreementId', a.genericpartneragreementid, 'agreementNumber', a.agreementnumber, 'name', a.name,

        'scope', a.scope, 'projectId', a.genericprojectid,

        'projectLabel', (SELECT pr.projectnumber || ' — ' || pr.name FROM genericprojects pr WHERE pr.genericprojectid = a.genericprojectid),

        'method', a.method, 'contributionBasis', a.contributionbasis, 'basisCutoff', a.basiscutoff,

        'effectiveFrom', a.effectivefrom, 'effectiveTo', a.effectiveto, 'status', a.status, 'version', a.version,

        'supersedesId', a.supersedesid, 'documentRef', a.documentref, 'notes', a.notes,

        'createdBy', a.createdby, 'createdAt', a.createdat, 'approvedBy', a.approvedby, 'approvedAt', a.approvedat,

        'cancelledBy', a.cancelledby, 'cancelledAt', a.cancelledat, 'cancelReason', a.cancelreason,
        'settlementPeriod', a.settlementperiod, 'reserveMode', a.reservemode, 'reservePct', a.reservepct, 'allowOffsets', a.allowoffsets,

        'lines', COALESCE((

            SELECT jsonb_agg(jsonb_build_object(

                'partnerId', l.genericpartnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,

                'ownershipPct', l.ownershippct, 'profitUnits', l.profitunits, 'lossUnits', l.lossunits,

                'profitPct', CASE WHEN t.pu > 0 THEN round(l.profitunits * 100 / t.pu, 4) END,

                'lossPct', CASE WHEN t.lu > 0 THEN round(l.lossunits * 100 / t.lu, 4) END,

                'agreedCapital', l.agreedcapital, 'basisAmount', l.basisamount, 'note', l.note)

                ORDER BY p.partnercode)

            FROM genericpartneragreementlines l

            JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid

            CROSS JOIN (SELECT sum(profitunits) pu, sum(lossunits) lu FROM genericpartneragreementlines

                        WHERE genericpartneragreementid = a.genericpartneragreementid) t

            WHERE l.genericpartneragreementid = a.genericpartneragreementid), '[]'::jsonb))

    FROM genericpartneragreements a WHERE a.genericpartneragreementid = p_agreementid;

$function$;

-- ---------------------------------------------------------- statements ---
-- Four sections (586):
--   summary         opening / closing estimated position, invested capital,
--                   calculated share, approved allocations, distributed,
--                   undistributed, remaining eligible, formal position
--   rows            POSTED partner transactions only (contributions,
--                   withdrawals, distributions, repayments, approved formal
--                   allocations, adjustments, opening balances, offsets,
--                   loans); the running balance is the posted Capital +
--                   Current balance (loan rows show no running balance)
--   calculated      per scope: net P&L of the period and to date, the
--                   agreement(s) applied with this partner's ratios, the
--                   partner's calculated share (period / to date), approved
--   reconciliation  opening estimated position -> closing, without counting
--                   approved allocations and the calculated share twice
-- The estimated position = posted Capital + Current EXCEPT approved formal
-- allocations, plus the calculated share of every day (live). The formal
-- (posted) position = posted Capital + Current including approved
-- allocations. "opening" / "closing" stay the posted transaction balances.
CREATE OR REPLACE FUNCTION public.spgenericpartner_statement(p_farmid text, p_partnerid integer, p_scope text, p_projectid integer,
                                                             p_from date, p_to date, p_kinds text[] DEFAULT NULL::text[])
 RETURNS jsonb LANGUAGE sql STABLE AS $function$
    WITH cfg AS (
        SELECT COALESCE(p_scope, 'all') AS scope, COALESCE(p_from, DATE '1900-01-01') AS f,
               COALESCE(p_to, fncompany_businessdate(p_farmid)) AS t,
               fngenericpartner_mode(p_farmid) AS mode, (fngenericpartner_policy(p_farmid)).basis AS basis
    ), e AS (
        SELECT e.* FROM fngenericpartner_entries(p_farmid) e, cfg
        WHERE e.partnerid = p_partnerid AND fngenericpartner_inscope(cfg.scope, p_projectid, e.projectid)
    ), tx AS (           -- posted partner transactions (never the calculated rows)
        SELECT e.* FROM e WHERE e.posted AND e.sourcetype <> 'AutoShare'
    ), lv AS (           -- the calculated share of every day (covered days too: the estimate)
        SELECT l.* FROM fngenericpartner_liveshares(p_farmid) l, cfg
        WHERE l.partnerid = p_partnerid AND fngenericpartner_inscope(cfg.scope, p_projectid, l.projectid)
    ), opening AS (
        SELECT COALESCE(sum(tx.amount) FILTER (WHERE tx.account IN ('Capital', 'Current')), 0) AS amt
        FROM tx, cfg WHERE p_from IS NOT NULL AND tx.day < cfg.f
    ), rws AS (
        SELECT tx.*, pr.projectnumber || ' — ' || pr.name AS projectlabel
        FROM tx CROSS JOIN cfg LEFT JOIN genericprojects pr ON pr.genericprojectid = tx.projectid
        WHERE tx.day >= cfg.f AND tx.day <= cfg.t AND (p_kinds IS NULL OR tx.kind = ANY(p_kinds))
    ), ordered AS (
        SELECT r.*, CASE WHEN r.account IN ('Capital', 'Current') THEN
                   (SELECT amt FROM opening) + sum(CASE WHEN r.account IN ('Capital', 'Current') THEN r.amount ELSE 0 END)
                       OVER (ORDER BY r.day, r.createdat, r.sourcetype, r.sourceid, r.projectid NULLS FIRST ROWS UNBOUNDED PRECEDING) END AS running
        FROM rws r
    ), pos AS (          -- estimated (E) and formal (F) positions, opening and closing
        SELECT
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.account IN ('Capital', 'Current') AND tx.sourcetype <> 'Allocation' AND tx.day < cfg.f), 0)
              + COALESCE((SELECT sum(lv.amount) FROM lv WHERE lv.day < cfg.f), 0) AS e_open,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.account IN ('Capital', 'Current') AND tx.sourcetype <> 'Allocation' AND tx.day <= cfg.t), 0)
              + COALESCE((SELECT sum(lv.amount) FROM lv WHERE lv.day <= cfg.t), 0) AS e_close,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.account IN ('Capital', 'Current') AND tx.day < cfg.f), 0) AS f_open,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.account IN ('Capital', 'Current') AND tx.day <= cfg.t), 0) AS f_close,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.account = 'Capital' AND tx.day <= cfg.t), 0) AS capital,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.account = 'Loan' AND tx.day <= cfg.t), 0) AS loan,
            COALESCE((SELECT sum(lv.amount) FROM lv WHERE lv.day >= cfg.f AND lv.day <= cfg.t), 0) AS calc_period,
            COALESCE((SELECT sum(lv.amount) FROM lv WHERE lv.day <= cfg.t), 0) AS calc_todate,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.sourcetype = 'Allocation' AND tx.day >= cfg.f AND tx.day <= cfg.t), 0) AS appr_period,
            COALESCE((SELECT sum(tx.amount) FROM tx WHERE tx.sourcetype = 'Allocation' AND tx.day <= cfg.t), 0) AS appr_todate,
            COALESCE((SELECT sum(lv.amount) FROM lv WHERE lv.covered AND lv.day <= cfg.t), 0) AS calc_covered
        FROM cfg
    ), mv AS (           -- period movements by kind (posted, Capital + Current)
        SELECT tx.kind, sum(tx.amount) AS amt FROM tx, cfg
        WHERE tx.account IN ('Capital', 'Current') AND tx.day >= cfg.f AND tx.day <= cfg.t
        GROUP BY tx.kind
    ), sc AS (           -- the calculation now (remaining eligible is a today figure)
        SELECT s.* FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s, cfg
        WHERE s.partnerid = p_partnerid AND fngenericpartner_inscope(cfg.scope, p_projectid, s.projectid)
    ), days AS (         -- the P&L by scope: period and to date
        SELECT r.projectid,
               SUM(r.amount) FILTER (WHERE r.day >= cfg.f) AS net_period, SUM(r.amount) AS net_todate
        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', (SELECT t FROM cfg)) r, cfg
        WHERE fngenericpartner_inscope(cfg.scope, p_projectid, r.projectid)
        GROUP BY r.projectid
    ), agd AS (          -- the agreement applied to each scope day of the period
        SELECT r.projectid, fngenericpartner_autoagreement(p_farmid, r.projectid, r.day) AS agreementid,
               SUM(r.amount) AS result, MIN(r.day) AS fromday, MAX(r.day) AS today
        FROM fngenericpartner_dailyresult(p_farmid, (SELECT f FROM cfg), (SELECT t FROM cfg)) r, cfg
        WHERE fngenericpartner_inscope(cfg.scope, p_projectid, r.projectid)
          AND EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
        GROUP BY 1, 2
    ), ag AS (
        SELECT agd.projectid, agd.agreementid, agd.result, agd.fromday, agd.today, a.agreementnumber, a.name, a.settlementperiod,
               (SELECT round(l.profitunits / NULLIF(sum(x.profitunits), 0) * 100, 4) FROM genericpartneragreementlines x
                 WHERE x.genericpartneragreementid = agd.agreementid) AS profitpct,
               (SELECT round(l.lossunits / NULLIF(sum(x.lossunits), 0) * 100, 4) FROM genericpartneragreementlines x
                 WHERE x.genericpartneragreementid = agd.agreementid) AS losspct
        FROM agd JOIN genericpartneragreements a ON a.genericpartneragreementid = agd.agreementid
        LEFT JOIN genericpartneragreementlines l ON l.genericpartneragreementid = agd.agreementid AND l.genericpartnerid = p_partnerid
    ), scopekeys AS (
        SELECT projectid FROM days UNION SELECT projectid FROM lv UNION SELECT projectid FROM sc
        UNION SELECT projectid FROM tx WHERE tx.sourcetype = 'Allocation'
    )
    SELECT jsonb_build_object(
        'partner', (SELECT fngenericpartner_json(p) FROM genericpartners p WHERE p.genericpartnerid = p_partnerid AND p.farmid = p_farmid),
        'company', (SELECT jsonb_build_object('farmId', p_farmid)),
        'from', p_from, 'to', p_to, 'scope', (SELECT scope FROM cfg), 'projectId', p_projectid,
        'mode', (SELECT mode FROM cfg), 'basis', (SELECT basis FROM cfg),
        'kindsFiltered', p_kinds IS NOT NULL,
        -- section 2: posted transactions (opening/closing = posted Capital + Current balance)
        'opening', (SELECT amt FROM opening),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'date', o.day, 'kind', o.kind, 'account', o.account, 'description', o.description,
                    'sourceType', o.sourcetype, 'sourceId', o.sourceid, 'reference', o.ref,
                    'projectId', o.projectid, 'projectLabel', o.projectlabel,
                    'increase', GREATEST(o.amount, 0), 'decrease', GREATEST(-o.amount, 0), 'balance', o.running)
                  ORDER BY o.day, o.createdat, o.sourcetype, o.sourceid, o.projectid NULLS FIRST) FROM ordered o), '[]'::jsonb),
        'closing', (SELECT amt FROM opening) + COALESCE((SELECT sum(amount) FROM rws WHERE account IN ('Capital', 'Current')), 0),
        'pending', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'date', e.day, 'kind', e.kind, 'description', e.description, 'sourceType', e.sourcetype,
                    'sourceId', e.sourceid, 'reference', e.ref, 'amount', e.amount) ORDER BY e.day)
                  FROM e WHERE NOT e.posted AND e.sourcetype <> 'AutoShare'), '[]'::jsonb),
        -- section 1: summary
        'summary', (SELECT jsonb_build_object(
            'openingPosition', round(pos.e_open, 2), 'closingPosition', round(pos.e_close, 2),
            'formalOpeningPosition', round(pos.f_open, 2), 'formalClosingPosition', round(pos.f_close, 2),
            'netInvestedCapital', round(pos.capital, 2), 'loanBalance', round(pos.loan, 2),
            'calculatedShare', round(pos.calc_period, 2), 'calculatedShareToDate', round(pos.calc_todate, 2),
            'approvedShare', round(pos.appr_period, 2), 'approvedShareToDate', round(pos.appr_todate, 2),
            -- the estimate not yet covered by an approved run (Formal: still to be allocated)
            'unallocatedEstimate', round(pos.calc_todate - pos.calc_covered, 2),
            'distributed', round(COALESCE(-(SELECT sum(amt) FROM mv WHERE kind IN ('ProfitDistribution', 'Drawing')), 0), 2),
            'repaid', round(COALESCE((SELECT sum(amt) FROM mv WHERE kind = 'DistributionRepayment'), 0), 2),
            'undistributed', COALESCE((SELECT sum(undistributed) FROM sc), 0),
            'remainingEligible', COALESCE((SELECT CASE WHEN max(basis) = 'CONSOLIDATED'
                                                       THEN LEAST(sum(localeligible), max(capacity), max(companycapacity))
                                                       ELSE sum(localeligible) END FROM sc), 0),
            'committed', COALESCE((SELECT sum(committed) FROM sc), 0),
            'retained', COALESCE((SELECT sum(retained) FROM sc), 0),
            'eligibleAsOf', fncompany_businessdate(p_farmid)) FROM pos),
        -- section 3: calculated profit & loss sharing, per scope
        'calculated', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'projectId', k.projectid, 'label', fngenericpartner_scopelabel(k.projectid),
                'netPnl', round(COALESCE(d.net_period, 0), 2), 'netPnlToDate', round(COALESCE(d.net_todate, 0), 2),
                'share', round(COALESCE((SELECT sum(lv.amount) FROM lv, cfg WHERE lv.projectid IS NOT DISTINCT FROM k.projectid
                                          AND lv.day >= cfg.f AND lv.day <= cfg.t), 0), 2),
                'shareToDate', round(COALESCE((SELECT sum(lv.amount) FROM lv, cfg WHERE lv.projectid IS NOT DISTINCT FROM k.projectid
                                                AND lv.day <= cfg.t), 0), 2),
                'approved', round(COALESCE((SELECT sum(tx.amount) FROM tx, cfg WHERE tx.sourcetype = 'Allocation'
                                             AND tx.projectid IS NOT DISTINCT FROM k.projectid AND tx.day >= cfg.f AND tx.day <= cfg.t), 0), 2),
                'agreements', COALESCE((SELECT jsonb_agg(jsonb_build_object('agreementId', ag.agreementid,
                        'number', ag.agreementnumber, 'name', ag.name, 'from', ag.fromday, 'to', ag.today,
                        'result', round(ag.result, 2), 'profitPct', ag.profitpct, 'lossPct', ag.losspct,
                        'settlementPeriod', ag.settlementperiod) ORDER BY ag.fromday)
                    FROM ag WHERE ag.projectid IS NOT DISTINCT FROM k.projectid), '[]'::jsonb))
              ORDER BY k.projectid NULLS FIRST)
            FROM scopekeys k LEFT JOIN days d ON d.projectid IS NOT DISTINCT FROM k.projectid), '[]'::jsonb),
        -- section 4: closing position reconciliation (estimated); every line is a period movement
        'reconciliation', (SELECT jsonb_build_array(
            jsonb_build_object('key', 'opening', 'label', 'Opening financial position', 'amount', round(pos.e_open, 2)),
            jsonb_build_object('key', 'contributions', 'label', 'Capital contributions', 'amount', COALESCE((SELECT sum(amt) FROM mv WHERE kind = 'Contribution'), 0)),
            jsonb_build_object('key', 'withdrawals', 'label', 'Capital withdrawals and settlements', 'amount', COALESCE((SELECT sum(amt) FROM mv WHERE kind IN ('CapitalWithdrawal', 'Settlement')), 0)),
            jsonb_build_object('key', 'calculated', 'label', 'Calculated net profit / loss share', 'amount', round(pos.calc_period, 2)),
            jsonb_build_object('key', 'distributions', 'label', 'Profit distributions and drawings', 'amount', COALESCE((SELECT sum(amt) FROM mv WHERE kind IN ('ProfitDistribution', 'Drawing')), 0)),
            jsonb_build_object('key', 'repayments', 'label', 'Distribution repayments', 'amount', COALESCE((SELECT sum(amt) FROM mv WHERE kind = 'DistributionRepayment'), 0)),
            jsonb_build_object('key', 'other', 'label', 'Opening balances, adjustments, transfers and offsets', 'amount',
                COALESCE((SELECT sum(amt) FROM mv WHERE kind NOT IN ('Contribution', 'CapitalWithdrawal', 'Settlement', 'ProfitDistribution',
                          'Drawing', 'DistributionRepayment', 'ProfitAllocation', 'LossAllocation')), 0)),
            jsonb_build_object('key', 'closing', 'label', 'Estimated closing financial position', 'amount', round(pos.e_close, 2))) FROM pos),
        'reconciliationDifference', (SELECT round(pos.e_close - pos.e_open - pos.calc_period
                - COALESCE((SELECT sum(amt) FROM mv WHERE kind NOT IN ('ProfitAllocation', 'LossAllocation')), 0), 2) FROM pos));
$function$;
COMMENT ON FUNCTION public.spgenericpartner_statement(text, integer, text, integer, date, date, text[]) IS
    '586: partner statement in four sections; calculated shares summarised per scope, never listed as transactions.';

-- Partner transactions: posted and draft records only; the calculated daily
-- share is not a transaction (586).
CREATE OR REPLACE FUNCTION public.spgenericpartner_transactions(p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date,
                                                                p_partnerid integer DEFAULT NULL::integer, p_kinds text[] DEFAULT NULL::text[])
 RETURNS jsonb LANGUAGE sql STABLE AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'partnerId', e.partnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
        'projectId', e.projectid, 'projectLabel', COALESCE(pr.projectnumber || ' — ' || pr.name, 'General'),
        'date', e.day, 'kind', e.kind, 'account', e.account, 'sourceType', e.sourcetype, 'sourceId', e.sourceid,
        'reference', e.ref, 'description', e.description, 'amount', e.amount, 'posted', e.posted,
        'status', CASE WHEN e.sourcetype = 'OwnerEntry' THEN o.status
                       WHEN e.sourcetype = 'Allocation' THEN a.status
                       WHEN e.sourcetype = 'Adjustment' THEN x.status ELSE 'Approved' END,
        'cashAccount', ca.accountname, 'approvedBy', COALESCE(o.approvedby, a.approvedby, x.approvedby),
        'excessReason', o.excessreason, 'distributionLineId', o.distributionlineid, 'partnerLoanId', o.partnerloanid)
        ORDER BY e.day DESC, e.createdat DESC, e.sourceid DESC), '[]'::jsonb)
    FROM fngenericpartner_entries(p_farmid) e
    JOIN genericpartners p ON p.genericpartnerid = e.partnerid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = e.projectid
    LEFT JOIN genericownercontributiondraws o ON e.sourcetype = 'OwnerEntry' AND o.genericownerentryid = e.sourceid
    LEFT JOIN genericcashaccounts ca ON ca.genericcashaccountid = o.genericcashaccountid
    LEFT JOIN genericpartnerallocations a ON e.sourcetype = 'Allocation' AND a.genericpartnerallocationid = e.sourceid
    LEFT JOIN genericpartneradjustments x ON e.sourcetype = 'Adjustment' AND x.genericpartneradjustmentid = e.sourceid
    WHERE e.sourcetype <> 'AutoShare'
      AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, e.projectid)
      AND (p_from IS NULL OR e.day >= p_from) AND (p_to IS NULL OR e.day <= p_to)
      AND (p_partnerid IS NULL OR e.partnerid = p_partnerid)
      AND (p_kinds IS NULL OR e.kind = ANY(p_kinds));
$function$;

-- ------------------------------------------------------ scope summary ---
-- One row per scope: General company activities and every project with a
-- result or partner activity. Scope results are calculated first and only
-- then added up; the company figure is never re-split. Company totals are
-- given under BOTH distribution bases, so a policy change can be previewed.
CREATE OR REPLACE FUNCTION public.spgenericpartner_scopesummary(p_farmid text, p_asof date DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $function$
    WITH cfg AS (
        SELECT COALESCE(p_asof, fncompany_businessdate(p_farmid)) AS t,
               fngenericpartner_mode(p_farmid) AS mode, (fngenericpartner_policy(p_farmid)).basis AS basis,
               EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved') AS hasagreement
    ), sc AS (
        SELECT * FROM fngenericpartner_scopes(p_farmid, p_asof, NULL)
    ), dr AS (
        SELECT r.projectid, r.day, r.amount,
               CASE WHEN cfg.hasagreement THEN fngenericpartner_autoagreement(p_farmid, r.projectid, r.day) END AS agreementid
        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', (SELECT t FROM cfg)) r, cfg
    ), net AS (
        SELECT dr.projectid, SUM(dr.amount) AS amt, SUM(dr.amount) FILTER (WHERE dr.agreementid IS NULL) AS unassigned
        FROM dr GROUP BY dr.projectid
    ), pnl AS (          -- the authoritative company P&L, for the reconciliation
        SELECT COALESCE(SUM(CASE WHEN l.section = 'revenue' THEN l.amount ELSE -l.amount END), 0) AS amt
        FROM fngenericpnl_lines(p_farmid, DATE '2000-01-01', (SELECT t FROM cfg)) l
        WHERE l.section IN ('revenue', 'direct', 'operating', 'other')
    ), agg AS (
        SELECT sc.projectid,
               SUM(sc.estimated) AS est, SUM(sc.calculated) AS calc, SUM(sc.approved) AS appr, SUM(sc.retained) AS ret,
               SUM(sc.earned) AS earned, SUM(sc.netdistributed) AS dist, SUM(sc.committed) AS com,
               SUM(sc.reserverequired) AS res, SUM(sc.obligation) AS obl, SUM(sc.undistributed) AS u,
               SUM(sc.overdistributed) AS od, SUM(sc.localeligible) AS loc,
               COUNT(DISTINCT sc.partnerid) FILTER (WHERE sc.estimated <> 0 OR sc.earned <> 0) AS partners,
               array_remove(array_agg(DISTINCT sc.restriction), NULL) AS why
        FROM sc GROUP BY sc.projectid
    ), keys AS (SELECT projectid FROM net UNION SELECT projectid FROM agg),
    perpartner AS (      -- Consolidated: each partner capped by his own total, then the company
        SELECT sc.partnerid, SUM(sc.localeligible) AS loc, MAX(sc.capacity) AS cap FROM sc GROUP BY sc.partnerid
    ), cc AS (
        SELECT COALESCE(MAX(sc.companycapacity), GREATEST((SELECT COALESCE(SUM(unassigned), 0) FROM net), 0)) AS ccap FROM sc
    ), tot AS (
        SELECT COALESCE(SUM(n.amt), 0) AS net, COALESCE(SUM(n.amt) FILTER (WHERE n.amt > 0), 0) AS prof,
               COALESCE(SUM(n.amt) FILTER (WHERE n.amt < 0), 0) AS loss, COALESCE(SUM(n.unassigned), 0) AS unas
        FROM net n
    ), el AS (
        SELECT COALESCE((SELECT SUM(loc) FROM perpartner), 0) AS independent,
               LEAST(COALESCE((SELECT SUM(LEAST(loc, cap)) FROM perpartner), 0), (SELECT ccap FROM cc)) AS consolidated
    )
    SELECT jsonb_build_object(
        'mode', (SELECT mode FROM cfg), 'basis', (SELECT basis FROM cfg), 'asOf', (SELECT t FROM cfg),
        'company', (SELECT jsonb_build_object(
            'netPnl', round(tot.net, 2), 'profitableScopes', round(tot.prof, 2), 'lossScopes', round(tot.loss, 2),
            'unassigned', round(tot.unas, 2),
            'authoritativePnl', round((SELECT amt FROM pnl), 2),
            -- must be 0: the scopes add up to the P&L; shown, never hidden
            'reconciliationDifference', round((SELECT amt FROM pnl) - tot.net, 2),
            'partnerShares', COALESCE((SELECT round(SUM(est), 2) FROM agg), 0),
            'approved', COALESCE((SELECT round(SUM(appr), 2) FROM agg), 0),
            'retained', COALESCE((SELECT round(SUM(ret), 2) FROM agg), 0),
            'distributed', COALESCE((SELECT round(SUM(dist), 2) FROM agg), 0),
            'undistributed', COALESCE((SELECT round(SUM(u), 2) FROM agg), 0),
            'committed', COALESCE((SELECT round(SUM(com), 2) FROM agg), 0),
            'reserve', COALESCE((SELECT round(SUM(res), 2) FROM agg), 0),
            'obligations', COALESCE((SELECT round(SUM(obl), 2) FROM agg), 0),
            'companyCapacity', round((SELECT ccap FROM cc), 2),
            'eligibleIndependent', round(el.independent, 2),
            'eligibleConsolidated', round(el.consolidated, 2),
            'eligible', round(CASE WHEN (SELECT basis FROM cfg) = 'CONSOLIDATED' THEN el.consolidated ELSE el.independent END, 2),
            'restricted', (SELECT basis FROM cfg) = 'CONSOLIDATED' AND el.consolidated < el.independent)
          FROM tot, el),
        'scopes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'projectId', k.projectid, 'label', fngenericpartner_scopelabel(k.projectid),
                'status', gp.status, 'netPnl', round(COALESCE(n.amt, 0), 2), 'unassigned', round(COALESCE(n.unassigned, 0), 2),
                'partnerShares', round(COALESCE(a.est, 0), 2), 'approved', round(COALESCE(a.appr, 0), 2),
                'retained', round(COALESCE(a.ret, 0), 2), 'earned', round(COALESCE(a.earned, 0), 2),
                'distributed', round(COALESCE(a.dist, 0), 2), 'undistributed', round(COALESCE(a.u, 0), 2),
                'overdistributed', round(COALESCE(a.od, 0), 2), 'committed', round(COALESCE(a.com, 0), 2),
                'reserve', round(COALESCE(a.res, 0), 2), 'obligations', round(COALESCE(a.obl, 0), 2),
                'eligible', round(COALESCE(a.loc, 0), 2), 'partners', COALESCE(a.partners, 0),
                'restrictions', to_jsonb(COALESCE(a.why, ARRAY[]::text[])))
              ORDER BY k.projectid NULLS FIRST)
            FROM keys k LEFT JOIN net n ON n.projectid IS NOT DISTINCT FROM k.projectid
            LEFT JOIN agg a ON a.projectid IS NOT DISTINCT FROM k.projectid
            LEFT JOIN genericprojects gp ON gp.genericprojectid = k.projectid), '[]'::jsonb));
$function$;
COMMENT ON FUNCTION public.spgenericpartner_scopesummary(text, date) IS
    '586: per scope net P&L, partner shares and eligibility; company totals under both distribution bases; reconciliation to the P&L.';

COMMIT;
