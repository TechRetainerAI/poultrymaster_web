-- =============================================================================
-- 567_Enock_GenericPartnerSharingModes.postgres.sql
--
-- Partnership & Capital enhancement, Phase 1 (financial foundation), 2026-12-05.
-- Builds on Gyimah's 545-549 + 555_Gyimah_GenericPartnerAutoShare; replaces
-- nothing they store.
--
-- 1. PROFIT-SHARING MODE per company, with history (effective dates):
--      AUTOMATIC  profit/loss is shared live from the P&L by the agreements;
--                 no allocation run is needed before a distribution.
--      FORMAL     estimates are still shown, but new profit becomes
--                 distributable only through an APPROVED allocation run.
--    No row = AUTOMATIC: exactly today's behaviour since 555_Gyimah, so no
--    company changes until someone chooses (modeconfirmed tells the UI).
--    Switching takes effect from today; history is never rewritten: days
--    shared automatically before a switch to FORMAL stay shared.
--
-- 2. ONE CALCULATION (fngenericpartner_sharing) used by every reader:
--      estimated     live share of the P&L (all days, by the agreement in
--                    force), whatever was approved
--      approved      approved allocation lines (incl. corrections, releases)
--      retained      profit an approved run deliberately kept back
--      autoposted    automatic shares on the partner ledger (uncovered days
--                    while AUTOMATIC applied)
--      distributed   profit distributions + drawings paid
--      drift         live share of covered days - (approved + retained):
--                    signed, never hidden
--      unallocated   estimated - approved - retained - autoposted
--      eligible      AUTOMATIC: opening current + adjustments + estimated
--                               - retained - distributed - committed
--                    FORMAL:    the posted current account (approved +
--                               automatic-period shares) - committed, less
--                               any NEGATIVE drift (an overstated run
--                               cannot be paid out before its correction)
--    Never estimated + approved: the same profit is never counted twice.
--
-- 3. ENFORCED on the server: a profit distribution (direct or through a
--    distribution run) above the partner's eligible profit is refused; a
--    "Drawing (advance)" stays the way to pay ahead, with a reason. Capital
--    withdrawals, settlements and loans keep their own rules. Lines approved
--    ahead of entitlement before 567 (with a reason) can still be paid.
--
-- Nothing here moves cash or writes a financial row. Idempotent.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.genericpartnersharingmodes (
    genericpartnersharingmodeid serial PRIMARY KEY,
    farmid        text NOT NULL,
    mode          text NOT NULL CHECK (mode IN ('AUTOMATIC', 'FORMAL')),
    effectivefrom date NOT NULL,
    reason        text,
    setby         text,
    setat         timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericpartnersharingmodes_farm ON public.genericpartnersharingmodes (farmid, effectivefrom, genericpartnersharingmodeid);
COMMENT ON TABLE public.genericpartnersharingmodes IS
    '567: profit-sharing mode history per company. No row = AUTOMATIC (behaviour since 555_Gyimah).';

CREATE OR REPLACE FUNCTION public.fngenericpartner_mode(p_farmid text)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT m.mode FROM genericpartnersharingmodes m WHERE m.farmid = p_farmid
                     ORDER BY m.effectivefrom DESC, m.genericpartnersharingmodeid DESC LIMIT 1), 'AUTOMATIC');
$$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_modeon(p_farmid text, p_day date)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT m.mode FROM genericpartnersharingmodes m WHERE m.farmid = p_farmid AND m.effectivefrom <= p_day
                     ORDER BY m.effectivefrom DESC, m.genericpartnersharingmodeid DESC LIMIT 1), 'AUTOMATIC');
$$;

-- ------------------------------------------------------------ live shares ---
-- Every P&L day (per slice) split by its agreement, covered or not. Same
-- inputs as fngenericpartner_autoshares; this one is the ESTIMATE.
CREATE OR REPLACE FUNCTION public.fngenericpartner_liveshares(p_farmid text)
RETURNS TABLE(partnerid integer, projectid integer, day date, amount numeric, covered boolean)
LANGUAGE sql STABLE AS $$
    WITH d AS (
        SELECT r.projectid, r.day, r.amount
        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', DATE '2100-12-31') r
        WHERE fngenericpartner_enabled(p_farmid)
          AND EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
    ), g AS (
        SELECT d.*, fngenericpartner_autoagreement(p_farmid, d.projectid, d.day) AS agreementid,
               fngenericpartner_dayowner(p_farmid, d.projectid, d.day) IS NOT NULL AS covered
        FROM d
    )
    SELECT s.partnerid, g.projectid, g.day, s.amount, g.covered
    FROM g
    CROSS JOIN LATERAL fngenericpartner_split(g.amount,
        fngenericpartner_ratios(g.agreementid, CASE WHEN g.amount >= 0 THEN 'Profit' ELSE 'Loss' END)) s
    WHERE g.agreementid IS NOT NULL AND s.amount <> 0
      AND g.day > COALESCE(fngenericpartner_cutoff(p_farmid, s.partnerid), DATE '1900-01-01');
$$;

-- P&L result no agreement covers (shown as unassigned, never invented).
CREATE OR REPLACE FUNCTION public.fngenericpartner_unassigned(p_farmid text, p_scope text, p_projectid integer, p_asof date)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(r.amount), 0)
    FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', COALESCE(p_asof, DATE '2100-12-31')) r
    WHERE fngenericpartner_inscope(p_scope, p_projectid, r.projectid)
      AND (NOT EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
           OR fngenericpartner_autoagreement(p_farmid, r.projectid, r.day) IS NULL);
$$;

-- -------------------------------------------------------- the calculation ---
-- p_mode: NULL = the company's mode; a value = "what if" (mode-switch preview,
-- the switch taking effect today).
CREATE OR REPLACE FUNCTION public.fngenericpartner_sharing(
    p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_asof date DEFAULT NULL, p_mode text DEFAULT NULL)
RETURNS TABLE(partnerid integer, mode text, estimated numeric, estimatedcovered numeric, approved numeric, retained numeric,
              autoposted numeric, openingcurrent numeric, currentadjust numeric, distributed numeric, committed numeric,
              drift numeric, unallocated numeric, estimatedundistributed numeric, formalundistributed numeric, eligible numeric)
LANGUAGE sql STABLE AS $$
    WITH cfg AS (
        SELECT COALESCE(p_mode, public.fngenericpartner_mode(p_farmid)) AS mode,
               CASE WHEN p_mode IS NOT NULL AND p_mode <> public.fngenericpartner_mode(p_farmid)
                    THEN public.fncompany_businessdate(p_farmid) END AS switchday
    ), live AS (
        SELECT l.* FROM public.fngenericpartner_liveshares(p_farmid) l
        WHERE (p_asof IS NULL OR l.day <= p_asof) AND public.fngenericpartner_inscope(p_scope, p_projectid, l.projectid)
    ), lv AS (
        SELECT l.partnerid,
               SUM(l.amount) AS est,
               SUM(l.amount) FILTER (WHERE l.covered) AS cov,
               SUM(l.amount) FILTER (WHERE NOT l.covered AND (
                   c.mode = 'AUTOMATIC'
                   OR (public.fngenericpartner_modeon(p_farmid, l.day) = 'AUTOMATIC' AND (c.switchday IS NULL OR l.day < c.switchday)))) AS auto
        FROM live l, cfg c GROUP BY l.partnerid
    ), en AS (
        SELECT e.partnerid,
               SUM(e.amount) FILTER (WHERE e.sourcetype = 'Allocation') AS appr,
               SUM(e.amount) FILTER (WHERE e.kind = 'Opening' AND e.account = 'Current') AS opn,
               SUM(e.amount) FILTER (WHERE e.kind IN ('Adjustment', 'Transfer') AND e.account = 'Current') AS adj,
               -SUM(e.amount) FILTER (WHERE e.kind IN ('ProfitDistribution', 'Drawing')) AS dist
        FROM public.fngenericpartner_entries(p_farmid) e
        WHERE e.posted AND e.sourcetype <> 'AutoShare'
          AND (p_asof IS NULL OR e.day <= p_asof) AND public.fngenericpartner_inscope(p_scope, p_projectid, e.projectid)
        GROUP BY e.partnerid
    ), ret AS (
        SELECT l.genericpartnerid AS partnerid,
               SUM(CASE WHEN a.kind = 'RetainedRelease' THEN -l.amount ELSE COALESCE(g.retained, 0) * l.share END) AS amt
        FROM genericpartnerallocationlines l
        JOIN genericpartnerallocationgroups g ON g.genericpartnerallocationgroupid = l.genericpartnerallocationgroupid
        JOIN genericpartnerallocations a ON a.genericpartnerallocationid = l.genericpartnerallocationid
        WHERE a.farmid = p_farmid AND a.status = 'Approved' AND (p_asof IS NULL OR a.periodto <= p_asof)
          AND public.fngenericpartner_inscope(p_scope, p_projectid, l.genericprojectid)
        GROUP BY l.genericpartnerid
    ), com AS (
        SELECT l.genericpartnerid AS partnerid, SUM(l.amount) AS amt
        FROM genericpartnerdistributionlines l
        JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = l.genericpartnerdistributionid
        LEFT JOIN genericownercontributiondraws o ON o.genericownerentryid = l.ownerentryid
        WHERE d.farmid = p_farmid AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'
          AND COALESCE(o.status, '') <> 'Posted'
          AND (p_scope = 'all' OR public.fngenericpartner_inscope(p_scope, p_projectid, d.genericprojectid))
        GROUP BY l.genericpartnerid
    ), b AS (
        SELECT p.genericpartnerid AS pid, c.mode,
               ROUND(COALESCE(lv.est, 0), 2) AS est, ROUND(COALESCE(lv.cov, 0), 2) AS cov, ROUND(COALESCE(lv.auto, 0), 2) AS auto,
               ROUND(COALESCE(en.appr, 0), 2) AS appr, ROUND(COALESCE(ret.amt, 0), 2) AS ret,
               ROUND(COALESCE(en.opn, 0), 2) AS opn, ROUND(COALESCE(en.adj, 0), 2) AS adj,
               ROUND(COALESCE(en.dist, 0), 2) AS dist, ROUND(COALESCE(com.amt, 0), 2) AS com
        FROM genericpartners p CROSS JOIN cfg c
        LEFT JOIN lv  ON lv.partnerid  = p.genericpartnerid
        LEFT JOIN en  ON en.partnerid  = p.genericpartnerid
        LEFT JOIN ret ON ret.partnerid = p.genericpartnerid
        LEFT JOIN com ON com.partnerid = p.genericpartnerid
        WHERE p.farmid = p_farmid
    )
    SELECT b.pid, b.mode, b.est, b.cov, b.appr, b.ret, b.auto, b.opn, b.adj, b.dist, b.com,
           b.cov - b.appr - b.ret,
           b.est - b.appr - b.ret - b.auto,
           b.opn + b.adj + b.est - b.dist,
           b.opn + b.adj + b.appr + b.auto - b.dist,
           CASE WHEN b.mode = 'AUTOMATIC' THEN b.opn + b.adj + b.est - b.ret - b.dist - b.com
                ELSE b.opn + b.adj + b.appr + b.auto - b.dist - b.com + LEAST(b.cov - b.appr - b.ret, 0) END
    FROM b;
$$;
COMMENT ON FUNCTION public.fngenericpartner_sharing(text, text, integer, date, text) IS
    '567: the one partner profit calculation (estimated / approved / retained / distributed / eligible). Non-posting.';

-- What one partner may still be paid as profit now (company-wide). A line of
-- an approved distribution being paid is already reserved: it is added back.
CREATE OR REPLACE FUNCTION public.fngenericpartner_eligible(p_farmid text, p_partnerid integer, p_ownlineid integer DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.eligible FROM public.fngenericpartner_sharing(p_farmid, 'all', NULL, NULL, NULL) s
                     WHERE s.partnerid = p_partnerid), 0)
         + COALESCE((SELECT l.amount FROM genericpartnerdistributionlines l
                     JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = l.genericpartnerdistributionid
                     WHERE l.genericpartnerdistributionlineid = p_ownlineid AND d.farmid = p_farmid
                       AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'), 0);
$$;

-- ------------------------------------------------------------------- read ---
CREATE OR REPLACE FUNCTION public.spgenericpartner_sharing(
    p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_asof date DEFAULT NULL, p_mode text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM public.fngenericpartner_sharing(p_farmid, p_scope, p_projectid, p_asof, p_mode)),
    pr AS (
        SELECT l.partnerid, l.projectid, ROUND(SUM(l.amount), 2) AS est
        FROM public.fngenericpartner_liveshares(p_farmid) l
        WHERE (p_asof IS NULL OR l.day <= p_asof) AND public.fngenericpartner_inscope(p_scope, p_projectid, l.projectid)
        GROUP BY 1, 2
    ), net AS (
        SELECT ROUND(COALESCE(SUM(r.amount), 0), 2) AS amt
        FROM public.fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', COALESCE(p_asof, DATE '2100-12-31')) r
        WHERE public.fngenericpartner_inscope(p_scope, p_projectid, r.projectid)
    )
    SELECT jsonb_build_object(
        'mode', COALESCE(p_mode, public.fngenericpartner_mode(p_farmid)),
        'modeConfirmed', EXISTS (SELECT 1 FROM genericpartnersharingmodes m WHERE m.farmid = p_farmid),
        'scope', p_scope, 'projectId', p_projectid, 'asOf', p_asof,
        'netResult', (SELECT amt FROM net),
        'unassigned', ROUND(public.fngenericpartner_unassigned(p_farmid, p_scope, p_projectid, p_asof), 2),
        'totals', (SELECT jsonb_build_object(
            'estimated', COALESCE(SUM(estimated), 0), 'approved', COALESCE(SUM(approved), 0), 'retained', COALESCE(SUM(retained), 0),
            'autoPosted', COALESCE(SUM(autoposted), 0), 'distributed', COALESCE(SUM(distributed), 0), 'committed', COALESCE(SUM(committed), 0),
            'drift', COALESCE(SUM(drift), 0), 'unallocated', COALESCE(SUM(unallocated), 0),
            'estimatedUndistributed', COALESCE(SUM(estimatedundistributed), 0), 'formalUndistributed', COALESCE(SUM(formalundistributed), 0),
            'eligible', COALESCE(SUM(GREATEST(eligible, 0)), 0)) FROM s),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'partnerId', s.partnerid, 'partnerCode', p.partnercode, 'name', p.name, 'status', p.status,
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

-- ------------------------------------------------------------ mode switch ---
CREATE OR REPLACE FUNCTION public.spgenericpartner_sharingmodepreview(p_farmid text, p_mode text)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF p_mode NOT IN ('AUTOMATIC', 'FORMAL') THEN
        RAISE EXCEPTION 'Choose Automatic profit sharing or Formal profit allocation.' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object(
        'currentMode', public.fngenericpartner_mode(p_farmid), 'newMode', p_mode,
        'effectiveFrom', public.fncompany_businessdate(p_farmid),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'partnerId', a.partnerid, 'name', p.name,
            'eligibleNow', a.eligible, 'eligibleAfter', b.eligible,
            'estimated', a.estimated, 'approved', a.approved, 'distributed', a.distributed) ORDER BY p.partnercode)
            FROM public.fngenericpartner_sharing(p_farmid, 'all', NULL, NULL, NULL) a
            JOIN public.fngenericpartner_sharing(p_farmid, 'all', NULL, NULL, p_mode) b ON b.partnerid = a.partnerid
            JOIN genericpartners p ON p.genericpartnerid = a.partnerid
            WHERE a.estimated <> 0 OR a.approved <> 0 OR a.distributed <> 0 OR p.status = 'Active'), '[]'::jsonb),
        'note', 'No cash moves and no profit is created by changing the mode; it only changes what can be paid out from now on.');
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_setsharingmode(p_farmid text, p_mode text, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_old  text := public.fngenericpartner_mode(p_farmid);
    v_conf boolean;
    v_day  date := public.fncompany_businessdate(p_farmid);
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF p_mode NOT IN ('AUTOMATIC', 'FORMAL') THEN
        RAISE EXCEPTION 'Choose Automatic profit sharing or Formal profit allocation.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_mode:' || p_farmid));
    SELECT EXISTS (SELECT 1 FROM genericpartnersharingmodes WHERE farmid = p_farmid) INTO v_conf;
    IF v_conf AND v_old = p_mode THEN
        RETURN jsonb_build_object('mode', p_mode, 'changed', false);
    END IF;
    IF v_conf AND NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Give a reason for changing how profit is shared.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartnersharingmodes (farmid, mode, effectivefrom, reason, setby)
    VALUES (p_farmid, p_mode, v_day, NULLIF(btrim(COALESCE(p_reason, '')), ''), p_by);
    PERFORM fngenericpartner_audit(p_farmid, 'SharingModeChanged', 'Settings', NULL, NULL, NULL,
        jsonb_build_object('mode', v_old, 'confirmed', v_conf), jsonb_build_object('mode', p_mode, 'effectiveFrom', v_day),
        p_reason, p_by);
    RETURN jsonb_build_object('mode', p_mode, 'changed', true, 'effectiveFrom', v_day, 'previous', v_old);
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_sharingmodes(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'mode', public.fngenericpartner_mode(p_farmid),
        'confirmed', EXISTS (SELECT 1 FROM genericpartnersharingmodes m WHERE m.farmid = p_farmid),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('mode', m.mode, 'effectiveFrom', m.effectivefrom,
                       'reason', m.reason, 'setBy', m.setby, 'setAt', m.setat) ORDER BY m.genericpartnersharingmodeid DESC)
                   FROM genericpartnersharingmodes m WHERE m.farmid = p_farmid), '[]'::jsonb));
$$;

-- ============================ patched live bodies ===

-- ---- fngenericpartner_autoshares (live body, 567 patch) ----
CREATE OR REPLACE FUNCTION public.fngenericpartner_autoshares(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, amount numeric)
 LANGUAGE sql
 STABLE
AS $function$
    WITH d AS (
        SELECT r.projectid, r.day, r.amount
        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', DATE '2100-12-31') r
        WHERE fngenericpartner_enabled(p_farmid)
          AND EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
    ), g AS (
        SELECT d.*, fngenericpartner_autoagreement(p_farmid, d.projectid, d.day) AS agreementid
        FROM d
        WHERE fngenericpartner_dayowner(p_farmid, d.projectid, d.day) IS NULL
          -- 567: FORMAL keeps only the days that were shared while AUTOMATIC applied
          AND (fngenericpartner_mode(p_farmid) = 'AUTOMATIC' OR fngenericpartner_modeon(p_farmid, d.day) = 'AUTOMATIC')
    )
    SELECT s.partnerid, g.projectid, g.day, s.amount
    FROM g
    CROSS JOIN LATERAL fngenericpartner_split(g.amount,
        fngenericpartner_ratios(g.agreementid, CASE WHEN g.amount >= 0 THEN 'Profit' ELSE 'Loss' END)) s
    WHERE g.agreementid IS NOT NULL AND s.amount <> 0
      -- a partner's opening balance already holds the profit up to its cutoff
      AND g.day > COALESCE(fngenericpartner_cutoff(p_farmid, s.partnerid), DATE '1900-01-01');
$function$;

-- ---- spgenericpartner_checkmovement (live body, 567 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericpartner_checkmovement(p_farmid text, p_partnerid integer, p_movement text, p_amount numeric, p_cashaccountid integer, p_excludeentryid integer DEFAULT NULL::integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_pos record;
    v_cash numeric; v_neg boolean;
    v_pending numeric;
    v_limit numeric;
    v_warn jsonb := '[]'::jsonb;
    v_excess boolean := FALSE;
    v_ownline integer;
    v_mode text := fngenericpartner_mode(p_farmid);
BEGIN
    SELECT o.distributionlineid INTO v_ownline FROM genericownercontributiondraws o
    WHERE o.genericownerentryid = p_excludeentryid AND o.farmid = p_farmid;
    SELECT * INTO v_pos FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL) WHERE partnerid = p_partnerid;
    SELECT currentbalance, allownegativebalance INTO v_cash, v_neg FROM genericcashaccounts
    WHERE genericcashaccountid = p_cashaccountid AND farmid = p_farmid;
    SELECT COALESCE(sum(amount), 0) INTO v_pending FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND partnerid = p_partnerid AND status = 'Draft' AND entrytype = 'Draw'
      AND genericownerentryid IS DISTINCT FROM p_excludeentryid;

    v_limit := CASE p_movement
        WHEN 'CapitalWithdrawal' THEN COALESCE(v_pos.capitalbalance, 0)
        WHEN 'ProfitDistribution' THEN fngenericpartner_eligible(p_farmid, p_partnerid, v_ownline)   -- 567
        WHEN 'Drawing' THEN COALESCE(v_pos.currentbalance, 0)
        WHEN 'Settlement' THEN COALESCE(v_pos.balance, 0)
        ELSE NULL END;

    IF v_limit IS NOT NULL AND p_amount > v_limit THEN
        v_excess := TRUE;
        v_warn := v_warn || jsonb_build_object('code', 'exceeds-entitlement', 'message',
            format('This is %s more than the partner''s %s (%s). It needs approval with a reason, and the account will show a negative balance.',
                   to_char(p_amount - GREATEST(v_limit, 0), 'FM999,999,999,990.00'),
                   CASE p_movement WHEN 'CapitalWithdrawal' THEN 'capital balance'
                                   WHEN 'Settlement' THEN 'account balance'
                                   WHEN 'ProfitDistribution' THEN CASE WHEN v_mode = 'FORMAL' THEN 'approved profit still to pay' ELSE 'profit still to pay' END
                                   ELSE 'undistributed profit' END,
                   to_char(v_limit, 'FM999,999,999,990.00')));
    END IF;
    IF p_movement <> 'Contribution' AND v_cash IS NOT NULL AND v_cash - p_amount < 0 THEN
        v_warn := v_warn || jsonb_build_object('code', CASE WHEN v_neg THEN 'cash-negative' ELSE 'cash-short' END,
            'message', CASE WHEN v_neg THEN 'The cash account will go below zero (allowed for this account).'
                            ELSE format('The cash account only has %s. Approval will be refused.', to_char(v_cash, 'FM999,999,999,990.00')) END);
    END IF;
    IF v_pending > 0 AND p_movement <> 'Contribution' THEN
        v_warn := v_warn || jsonb_build_object('code', 'pending', 'message',
            format('%s of draft payments to this partner are waiting for approval.', to_char(v_pending, 'FM999,999,999,990.00')));
    END IF;

    -- 567: a profit distribution cannot exceed eligible profit (pay ahead as a Drawing)
    IF p_movement = 'ProfitDistribution' AND v_excess THEN
        v_warn := jsonb_build_array(jsonb_build_object('code', 'exceeds-eligible', 'message',
            format('Only %s of profit can be distributed to this partner now (%s). Record the rest as a Drawing (advance) with a reason%s.',
                   to_char(GREATEST(v_limit, 0), 'FM999,999,999,990.00'),
                   CASE WHEN v_mode = 'FORMAL' THEN 'Formal profit allocation: only approved profit' ELSE 'Automatic profit sharing' END,
                   CASE WHEN v_mode = 'FORMAL' THEN ', or approve a profit allocation first' ELSE '' END))) || v_warn;
    END IF;
    RETURN jsonb_build_object('excess', v_excess, 'limit', v_limit, 'mode', v_mode, 'eligible',
        CASE WHEN p_movement = 'ProfitDistribution' THEN v_limit END, 'cashBalance', v_cash,
        'allowNegative', v_neg, 'pendingOut', v_pending,
        'capitalBalance', COALESCE(v_pos.capitalbalance, 0), 'currentBalance', COALESCE(v_pos.currentbalance, 0),
        'balance', COALESCE(v_pos.balance, 0), 'warnings', v_warn);
END
$function$;

-- ---- spgenericpartner_approvemovement (live body, 567 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericpartner_approvemovement(p_farmid text, p_entryid integer, p_excessreason text, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    o genericownercontributiondraws;
    v_chk jsonb;
    v_signed numeric;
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

    v_chk := spgenericpartner_checkmovement(p_farmid, o.partnerid, o.partnermovement, o.amount,
                                            o.genericcashaccountid, o.genericownerentryid);
    IF (v_chk->>'excess')::boolean AND o.partnermovement = 'ProfitDistribution'
       AND NOT EXISTS (SELECT 1 FROM genericpartnerdistributionlines dl
                       WHERE dl.genericpartnerdistributionlineid = o.distributionlineid
                         AND NULLIF(btrim(COALESCE(dl.excessreason, '')), '') IS NOT NULL
                         AND COALESCE(dl.excessreason, '') NOT LIKE 'Approved on %') THEN
        RAISE EXCEPTION '%', (v_chk->'warnings'->0->>'message') USING ERRCODE = 'P0001';   -- 567
    END IF;
    IF (v_chk->>'excess')::boolean AND COALESCE(btrim(COALESCE(p_excessreason, o.excessreason)), '') = '' THEN
        RAISE EXCEPTION '%', (v_chk->'warnings'->0->>'message') USING ERRCODE = 'P0001';
    END IF;

    v_signed := CASE WHEN o.entrytype = 'Contribution' THEN o.amount ELSE -o.amount END;
    IF o.partnermovement IN ('LoanToPartner', 'LoanRepayment') AND current_setting('generic.partner_loan', TRUE) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Partner loan payments are approved on the Partner Loans tab.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericcash_move(p_farmid, o.genericcashaccountid, v_signed, o.entrydate,
        'GenericOwner' || o.entrytype, o.genericownerentryid,
        COALESCE(o.notes, (SELECT name FROM genericpartners WHERE genericpartnerid = o.partnerid) || ' — ' ||
            CASE o.partnermovement WHEN 'Contribution' THEN 'capital contribution' WHEN 'CapitalWithdrawal' THEN 'capital withdrawal'
                 WHEN 'ProfitDistribution' THEN 'profit distribution' WHEN 'Drawing' THEN 'drawing'
                 WHEN 'LoanToPartner' THEN 'loan to partner' WHEN 'LoanRepayment' THEN 'loan repayment' ELSE 'settlement' END),
        p_by, v_signed < 0);

    UPDATE genericownercontributiondraws SET status = 'Posted', approvedby = p_by,
        approvedat = (now() at time zone 'utc'),
        excessreason = CASE WHEN (v_chk->>'excess')::boolean THEN COALESCE(NULLIF(btrim(p_excessreason), ''), excessreason) END
    WHERE genericownerentryid = p_entryid;

    PERFORM fngenericpartner_audit(p_farmid, 'MovementApproved', 'Movement', p_entryid, o.partnerid, NULL,
        jsonb_build_object('status', 'Draft'),
        jsonb_build_object('status', 'Posted', 'movement', o.partnermovement, 'amount', o.amount,
                           'cashAccountId', o.genericcashaccountid, 'exceeded', (v_chk->>'excess')::boolean),
        p_excessreason, p_by, 'OwnerEntry:' || p_entryid);
    RETURN p_entryid;
END
$function$;

-- ---- spgenericpartner_distributioncheck (live body, 567 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericpartner_distributioncheck(p_farmid text, p_id integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH d AS (SELECT * FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid),
    pos AS (SELECT * FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL)),
    other AS (
        SELECT l.genericpartnerid, sum(l.amount) amt FROM genericpartnerdistributionlines l
        JOIN genericpartnerdistributions x USING (genericpartnerdistributionid)
        WHERE x.farmid = p_farmid AND x.genericpartnerdistributionid <> p_id AND x.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'
        GROUP BY 1)
    SELECT jsonb_build_object(
        'total', (SELECT sum(l.amount) FROM genericpartnerdistributionlines l WHERE l.genericpartnerdistributionid = p_id AND l.status = 'Pending'),
        'liquidity', spgenericpartner_liquidity(p_farmid),
        'cashAccountBalance', (SELECT currentbalance FROM genericcashaccounts c, d WHERE c.genericcashaccountid = d.genericcashaccountid),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'lineId', l.genericpartnerdistributionlineid, 'partnerId', l.genericpartnerid, 'partnerName', p.name,
            'amount', l.amount, 'undistributed', GREATEST(COALESCE(pos.currentbalance, 0), 0),
            'otherUnpaid', COALESCE(o.amt, 0),
            -- 567: eligible already nets other approved-unpaid lines
            'eligible', GREATEST(fngenericpartner_eligible(p_farmid, l.genericpartnerid, l.genericpartnerdistributionlineid), 0),
            'mode', fngenericpartner_mode(p_farmid),
            'excess', GREATEST(l.amount - GREATEST(fngenericpartner_eligible(p_farmid, l.genericpartnerid, l.genericpartnerdistributionlineid), 0), 0),
            'excessReason', l.excessreason) ORDER BY p.partnercode)
            FROM genericpartnerdistributionlines l JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
            LEFT JOIN pos ON pos.partnerid = l.genericpartnerid LEFT JOIN other o ON o.genericpartnerid = l.genericpartnerid
            WHERE l.genericpartnerdistributionid = p_id AND l.status = 'Pending'), '[]'::jsonb));
$function$;

-- ---- spgenericpartner_approvedistribution (live body, 567 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericpartner_approvedistribution(p_farmid text, p_id integer, p_excessreasons jsonb, p_by text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE d genericpartnerdistributions; v_chk jsonb; v_l jsonb; v_reason text;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO d FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Distribution not found.' USING ERRCODE = 'P0001'; END IF;
    IF d.status IN ('Approved', 'PartPaid', 'Paid') THEN RETURN; END IF;
    IF d.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft distribution can be approved.' USING ERRCODE = 'P0001'; END IF;
    -- 567: one approval at a time per company, so two runs cannot both use the same eligible profit
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_distribute:' || p_farmid));
    v_chk := spgenericpartner_distributioncheck(p_farmid, p_id);
    FOR v_l IN SELECT * FROM jsonb_array_elements(v_chk->'lines') LOOP
        IF (v_l->>'excess')::numeric > 0 THEN
            -- 567: profit above what is eligible cannot be distributed (pay ahead as a Drawing)
            RAISE EXCEPTION '% would be paid % more than the profit eligible for distribution (%).%',
                v_l->>'partnerName', to_char((v_l->>'excess')::numeric, 'FM999,999,999,990.00'),
                to_char((v_l->>'eligible')::numeric, 'FM999,999,999,990.00'),
                CASE WHEN v_l->>'mode' = 'FORMAL' THEN ' Formal profit allocation is on: approve a profit allocation first, or record a Drawing (advance).'
                     ELSE ' Record the rest as a Drawing (advance) instead.' END USING ERRCODE = 'P0001';
            UPDATE genericpartnerdistributionlines SET excessreason = v_reason WHERE genericpartnerdistributionlineid = (v_l->>'lineId')::int;
        END IF;
    END LOOP;
    UPDATE genericpartnerdistributions SET status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc')
    WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionApproved', 'Distribution', p_id, NULL, d.genericprojectid,
        jsonb_build_object('status', 'Draft'), jsonb_build_object('status', 'Approved', 'check', v_chk - 'liquidity'), NULL, p_by);
END
$function$;

COMMIT;
