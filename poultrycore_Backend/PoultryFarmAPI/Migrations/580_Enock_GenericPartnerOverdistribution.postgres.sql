-- =============================================================================
-- 580_Enock_GenericPartnerOverdistribution.postgres.sql
--
-- Partnership & Capital: overdistribution, recovery and safeguards, PHASE 2
-- (calculation foundation), 2026-12-07. Builds on 545-549, 555_Gyimah, 567,
-- 568. Nothing here moves cash or writes a financial row.
--
-- 1. TABLES for the whole programme (functions that write them: 581-584):
--      genericpartnerdistributionpolicy  company policy history: distribution
--                       basis INDEPENDENT (default) / CONSOLIDATED, reserve
--                       NONE / PERCENT / COMPLETION, cross-scope offsets allowed
--      genericpartnerprojectsettings     + reservemode / reservepct (NULL = inherit)
--      genericpartneragreements          + reservemode / reservepct / allowoffsets
--                                          (binding; set on a Draft only)
--      genericpartnerrepayments(+lines)  a repayment IS an Owner Money row
--                       (partnermovement DistributionRepayment, entrytype
--                       Contribution); these say which distributions it repays
--      genericpartnerrecoveryrequests    repayment requests / tracked obligations
--                       (decision 2026-12-07: NO receivable or equity posting)
--      genericpartnerrecoveryoffsets     authorised non-cash cross-scope offsets
--      genericpartnerscopereviews        financial review / settlement of a scope
--      genericownercontributiondraws     + distributionclass Interim / Final
--      genericpartnerdistributions       + classification Interim / Final
--
-- 2. THE CALCULATION, per partner per scope (General = projectid NULL, or one
--    project), fngenericpartner_scopes(farm, asOf, mode):
--      P  earned       AUTOMATIC: opening + adjustments + live share - retained
--                      FORMAL:    opening + adjustments + approved + automatic-
--                                 period shares + negative drift (567 bases)
--      D  gross        profit distributions + drawings paid (never rewritten)
--      R  repaid       cash repayments of those distributions
--      offsets         in: non-cash recovery credited here; out: consumed here
--      N  net          D - R - offsetIn + offsetOut
--      U  undistributed  P - N   (signed, never truncated)
--      O  overdistributed  max(0, N - max(0, P))
--      L  economic loss    max(0, -P)        deficit = max(0, -U) = O + L
--      reserve         PERCENT: pct x max(0, P + retained), less what a Formal
--                      run already retained (never both); COMPLETION: all of a
--                      project's positive earnings until its financial review
--      shortfall       max(0, reserve - max(0, U))  (not an overdistribution)
--      committed       approved distribution lines not yet paid
--      obligation      authorised recovery still outstanding (requests that
--                      are merely Requested/Acknowledged restrict nothing)
--      local eligible  max(0, U - reserve - committed - obligation)
--      CONSOLIDATED    eligible = min(local, the partner's company capacity =
--                      max(0, sum over scopes of the same)); INDEPENDENT = local
--    Future earnings recover a deficit by themselves: P rises, U rises. No row
--    is ever written for a detection, a recovery or a recalculation.
--
-- 3. fngenericpartner_sharing (567) is rebuilt ON this calculation (same
--    columns first, new ones appended) so every reader keeps one source.
--
-- 4. ENFORCED: a profit distribution is checked PER SCOPE it is tagged to
--    (General if none), not company-wide; spgenericpartner_paydistribution now
--    tags the payment to the run's project BEFORE approving it (it used to
--    approve first, so the check could not see the project).
--
-- Idempotent.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ tables ---
CREATE TABLE IF NOT EXISTS public.genericpartnerdistributionpolicy (
    genericpartnerdistributionpolicyid serial PRIMARY KEY,
    farmid        text          NOT NULL,
    basis         text          NOT NULL DEFAULT 'INDEPENDENT' CHECK (basis IN ('INDEPENDENT', 'CONSOLIDATED')),
    reservemode   text          NOT NULL DEFAULT 'NONE' CHECK (reservemode IN ('NONE', 'PERCENT', 'COMPLETION')),
    reservepct    numeric(7,4)  NOT NULL DEFAULT 0 CHECK (reservepct >= 0 AND reservepct <= 100),
    allowoffsets  boolean       NOT NULL DEFAULT FALSE,
    effectivefrom date          NOT NULL,
    reason        text          NULL,
    setby         text          NULL,
    setat         timestamp     NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerdistributionpolicy_farm
    ON public.genericpartnerdistributionpolicy (farmid, effectivefrom, genericpartnerdistributionpolicyid);
COMMENT ON TABLE public.genericpartnerdistributionpolicy IS
    '580: distribution policy history per company. No row = INDEPENDENT, no reserve, no offsets.';

ALTER TABLE public.genericpartnerprojectsettings
    ADD COLUMN IF NOT EXISTS reservemode text NULL,
    ADD COLUMN IF NOT EXISTS reservepct  numeric(7,4) NULL;
ALTER TABLE public.genericpartneragreements
    ADD COLUMN IF NOT EXISTS reservemode  text NULL,
    ADD COLUMN IF NOT EXISTS reservepct   numeric(7,4) NULL,
    ADD COLUMN IF NOT EXISTS allowoffsets boolean NULL;
DO $c$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericpartnerprojectsettings_reserve') THEN
        ALTER TABLE public.genericpartnerprojectsettings ADD CONSTRAINT ck_genericpartnerprojectsettings_reserve CHECK (
            (reservemode IS NULL OR reservemode IN ('NONE', 'PERCENT', 'COMPLETION'))
            AND (reservepct IS NULL OR (reservepct >= 0 AND reservepct <= 100)));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericpartneragreements_reserve') THEN
        ALTER TABLE public.genericpartneragreements ADD CONSTRAINT ck_genericpartneragreements_reserve CHECK (
            (reservemode IS NULL OR reservemode IN ('NONE', 'PERCENT', 'COMPLETION'))
            AND (reservepct IS NULL OR (reservepct >= 0 AND reservepct <= 100)));
    END IF;
END $c$;

-- A repayment is partner money IN: entrytype Contribution, movement DistributionRepayment.
ALTER TABLE public.genericownercontributiondraws DROP CONSTRAINT IF EXISTS ck_genericownerentry_partnermovement;
ALTER TABLE public.genericownercontributiondraws ADD CONSTRAINT ck_genericownerentry_partnermovement CHECK (
    partnermovement IS NULL
    OR (entrytype = 'Contribution' AND partnermovement IN ('Contribution', 'LoanRepayment', 'DistributionRepayment'))
    OR (entrytype = 'Draw' AND partnermovement IN ('CapitalWithdrawal', 'ProfitDistribution', 'Drawing', 'Settlement', 'LoanToPartner')));

ALTER TABLE public.genericownercontributiondraws ADD COLUMN IF NOT EXISTS distributionclass text NULL;
ALTER TABLE public.genericpartnerdistributions   ADD COLUMN IF NOT EXISTS classification   text NULL;
DO $c$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericownerentry_distributionclass') THEN
        ALTER TABLE public.genericownercontributiondraws ADD CONSTRAINT ck_genericownerentry_distributionclass
            CHECK (distributionclass IS NULL OR distributionclass IN ('Interim', 'Final'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericpartnerdistributions_class') THEN
        ALTER TABLE public.genericpartnerdistributions ADD CONSTRAINT ck_genericpartnerdistributions_class
            CHECK (classification IS NULL OR classification IN ('Interim', 'Final'));
    END IF;
END $c$;

CREATE TABLE IF NOT EXISTS public.genericpartnerrecoveryrequests (
    genericpartnerrecoveryrequestid serial PRIMARY KEY,
    farmid            text          NOT NULL,
    requestnumber     text          NOT NULL,                   -- RCV-0001
    genericpartnerid  integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    genericprojectid  integer       NULL REFERENCES genericprojects (genericprojectid),   -- NULL = General
    amount            numeric(18,2) NOT NULL CHECK (amount > 0),
    requestdate       date          NOT NULL,
    duedate           date          NULL,
    reason            text          NOT NULL,
    authorizationref  text          NULL,
    notes             text          NULL,
    distributions     jsonb         NOT NULL DEFAULT '[]'::jsonb, -- [ownerEntryId, ...] the request is about
    -- Draft, Requested, Acknowledged, Disputed: a request only.
    -- Authorized: a tracked repayment obligation (restricts eligibility; settled
    --             by actual repayments / offsets linked to it).
    -- Cancelled, Resolved: closed (Resolved = an authorised alternative).
    status            text          NOT NULL DEFAULT 'Requested' CHECK (status IN
                        ('Draft', 'Requested', 'Acknowledged', 'Disputed', 'Authorized', 'Cancelled', 'Resolved')),
    statusreason      text          NULL,
    requestkey        text          NULL,
    createdby         text          NULL,
    createdat         timestamp     NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedby         text          NULL,
    updatedat         timestamp     NULL,
    authorizedby      text          NULL,
    authorizedat      timestamp     NULL,
    closedby          text          NULL,
    closedat          timestamp     NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerrecoveryrequests_number ON public.genericpartnerrecoveryrequests (farmid, lower(requestnumber));
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerrecoveryrequests_key ON public.genericpartnerrecoveryrequests (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericpartnerrecoveryrequests_partner ON public.genericpartnerrecoveryrequests (farmid, genericpartnerid, status);

CREATE TABLE IF NOT EXISTS public.genericpartnerrepayments (
    repaymententryid  integer       PRIMARY KEY REFERENCES genericownercontributiondraws (genericownerentryid),
    farmid            text          NOT NULL,
    genericpartnerid  integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    kind              text          NOT NULL DEFAULT 'Overdistribution' CHECK (kind IN ('Overdistribution', 'Voluntary')),
    recoveryrequestid integer       NULL REFERENCES genericpartnerrecoveryrequests (genericpartnerrecoveryrequestid),
    reason            text          NULL,
    requestkey        text          NULL,
    createdby         text          NULL,
    createdat         timestamp     NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerrepayments_key ON public.genericpartnerrepayments (farmid, requestkey) WHERE requestkey IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.genericpartnerrepaymentlines (
    genericpartnerrepaymentlineid serial PRIMARY KEY,
    farmid             text          NOT NULL,
    repaymententryid   integer       NOT NULL REFERENCES genericpartnerrepayments (repaymententryid),
    distributionentryid integer      NOT NULL REFERENCES genericownercontributiondraws (genericownerentryid),
    amount             numeric(18,2) NOT NULL CHECK (amount > 0),
    UNIQUE (repaymententryid, distributionentryid)
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerrepaymentlines_dist ON public.genericpartnerrepaymentlines (farmid, distributionentryid);

CREATE TABLE IF NOT EXISTS public.genericpartnerrecoveryoffsets (
    genericpartnerrecoveryoffsetid serial PRIMARY KEY,
    farmid            text          NOT NULL,
    offsetnumber      text          NOT NULL,                   -- OFS-0001
    genericpartnerid  integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    sourceprojectid   integer       NULL REFERENCES genericprojects (genericprojectid),  -- earnings consumed (NULL = General)
    destprojectid     integer       NULL REFERENCES genericprojects (genericprojectid),  -- deficit recovered (NULL = General)
    amount            numeric(18,2) NOT NULL CHECK (amount > 0),
    offsetdate        date          NOT NULL,
    recoveryrequestid integer       NULL REFERENCES genericpartnerrecoveryrequests (genericpartnerrecoveryrequestid),
    reason            text          NOT NULL,
    authorizationref  text          NULL,
    status            text          NOT NULL DEFAULT 'Approved' CHECK (status IN ('Approved', 'Reversed')),
    requestkey        text          NULL,
    createdby         text          NULL,
    createdat         timestamp     NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reversedby        text          NULL,
    reversedat        timestamp     NULL,
    reversalreason    text          NULL,
    CHECK (sourceprojectid IS DISTINCT FROM destprojectid)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerrecoveryoffsets_number ON public.genericpartnerrecoveryoffsets (farmid, lower(offsetnumber));
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerrecoveryoffsets_key ON public.genericpartnerrecoveryoffsets (farmid, requestkey) WHERE requestkey IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.genericpartnerscopereviews (
    genericpartnerscopereviewid serial PRIMARY KEY,
    farmid            text          NOT NULL,
    genericprojectid  integer       NULL REFERENCES genericprojects (genericprojectid),  -- NULL = General
    reviewdate        date          NOT NULL,
    status            text          NOT NULL DEFAULT 'Settled' CHECK (status IN ('Settled', 'Reopened')),
    snapshot          jsonb         NOT NULL,   -- net result + each partner's earnings at the review
    checklist         jsonb         NULL,
    notes             text          NULL,
    reviewedby        text          NULL,
    reviewedat        timestamp     NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reopenedby        text          NULL,
    reopenedat        timestamp     NULL,
    reopenreason      text          NULL
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerscopereviews_scope ON public.genericpartnerscopereviews (farmid, genericprojectid, status);

-- ------------------------------------------------------------ policy reads ---
CREATE OR REPLACE FUNCTION public.fngenericpartner_policy(p_farmid text)
RETURNS genericpartnerdistributionpolicy LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT p FROM genericpartnerdistributionpolicy p WHERE p.farmid = p_farmid
         ORDER BY p.effectivefrom DESC, p.genericpartnerdistributionpolicyid DESC LIMIT 1),
        ROW(NULL, p_farmid, 'INDEPENDENT', 'NONE', 0, FALSE, NULL, NULL, NULL, NULL)::genericpartnerdistributionpolicy);
$$;

-- The latest review of a scope, if it is still Settled.
-- (an id, not the row: a composite with any NULL field is neither NULL nor NOT NULL)
DROP FUNCTION IF EXISTS public.fngenericpartner_reviewed(text, integer);
CREATE FUNCTION public.fngenericpartner_reviewed(p_farmid text, p_projectid integer)
RETURNS integer LANGUAGE sql STABLE AS $$
    SELECT r.genericpartnerscopereviewid FROM genericpartnerscopereviews r
    WHERE r.farmid = p_farmid AND r.genericprojectid IS NOT DISTINCT FROM p_projectid AND r.status = 'Settled'
      AND NOT EXISTS (SELECT 1 FROM genericpartnerscopereviews x WHERE x.farmid = r.farmid
                        AND x.genericprojectid IS NOT DISTINCT FROM r.genericprojectid
                        AND x.genericpartnerscopereviewid > r.genericpartnerscopereviewid)
    ORDER BY r.genericpartnerscopereviewid DESC LIMIT 1;
$$;

-- Reserve rule for a scope. Precedence: the agreement in force (binding) >
-- the project's own setting > the company policy. COMPLETION applies to
-- projects only (General has nothing to complete) and falls back to NONE.
CREATE OR REPLACE FUNCTION public.fngenericpartner_reserverule(p_farmid text, p_projectid integer, p_day date)
RETURNS TABLE(mode text, pct numeric, source text) LANGUAGE sql STABLE AS $$
    WITH ag AS (
        SELECT a.reservemode, a.reservepct FROM genericpartneragreements a
        WHERE a.genericpartneragreementid = fngenericpartner_autoagreement(p_farmid, p_projectid, p_day)
          AND a.reservemode IS NOT NULL
    ), pj AS (
        SELECT s.reservemode, s.reservepct FROM genericpartnerprojectsettings s
        WHERE p_projectid IS NOT NULL AND s.genericprojectid = p_projectid AND s.farmid = p_farmid AND s.reservemode IS NOT NULL
    ), co AS (SELECT (fngenericpartner_policy(p_farmid)).*),
    pick AS (
        SELECT reservemode, reservepct, 'Agreement'::text AS src FROM ag
        UNION ALL SELECT reservemode, reservepct, 'Project' FROM pj WHERE NOT EXISTS (SELECT 1 FROM ag)
        UNION ALL SELECT reservemode, reservepct, 'Company' FROM co
                  WHERE NOT EXISTS (SELECT 1 FROM ag) AND NOT EXISTS (SELECT 1 FROM pj)
    )
    SELECT CASE WHEN reservemode = 'COMPLETION' AND p_projectid IS NULL THEN 'NONE' ELSE reservemode END,
           CASE WHEN reservemode = 'PERCENT' THEN COALESCE(reservepct, 0) ELSE 0 END, src
    FROM pick LIMIT 1;
$$;

-- Authorised recovery still outstanding on a request (amount less linked
-- posted repayments and approved offsets), and what has been recovered.
CREATE OR REPLACE FUNCTION public.fngenericpartner_requestrecovered(p_requestid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT sum(o.amount) FROM genericpartnerrepayments r
                     JOIN genericownercontributiondraws o ON o.genericownerentryid = r.repaymententryid
                     WHERE r.recoveryrequestid = p_requestid AND o.status = 'Posted'), 0)
         + COALESCE((SELECT sum(f.amount) FROM genericpartnerrecoveryoffsets f
                     WHERE f.recoveryrequestid = p_requestid AND f.status = 'Approved'), 0);
$$;

-- ------------------------------------------------------- ledger additions ---
CREATE OR REPLACE FUNCTION public.fngenericpartner_movementaccount(p_movement text)
 RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE WHEN p_movement IN ('ProfitDistribution', 'Drawing', 'DistributionRepayment') THEN 'Current'
                WHEN p_movement IN ('LoanToPartner', 'LoanRepayment') THEN 'Loan' ELSE 'Capital' END;
$f$;

-- fngenericpartner_entries: live body (546 + 555_Gyimah) + 580: repayment
-- wording, and the two non-cash sides of an approved recovery offset.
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
    -- 555: profit (or loss) of every P&L day not covered by an approved
    -- allocation run is shared live by the agreement ratios.
    SELECT a.partnerid, a.projectid, a.day,
           CASE WHEN a.amount >= 0 THEN 'ProfitAllocation' ELSE 'LossAllocation' END, 'Current',
           'AutoShare', NULL::int, 'AUTO-' || to_char(a.day, 'YYYYMMDD'),
           CASE WHEN a.amount >= 0 THEN 'Profit share (automatic, from the P&L)' ELSE 'Loss share (automatic, from the P&L)' END,
           a.amount, TRUE, a.day::timestamp
    FROM fngenericpartner_autoshares(p_farmid) a;
$function$;

-- ------------------------------------------------------ the calculation ---
-- One row per partner per scope (projectid NULL = General). p_mode: NULL =
-- the company's mode; a value = "what if" (the mode-switch preview, 567).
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
    localeligible numeric, capacity numeric, eligible numeric, restriction text)
LANGUAGE sql STABLE AS $$
    WITH cfg AS (
        SELECT COALESCE(p_mode, fngenericpartner_mode(p_farmid)) AS mode,
               CASE WHEN p_mode IS NOT NULL AND p_mode <> fngenericpartner_mode(p_farmid)
                    THEN fncompany_businessdate(p_farmid) END AS switchday,
               (fngenericpartner_policy(p_farmid)).basis AS basis,
               COALESCE(p_asof, fncompany_businessdate(p_farmid)) AS day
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
        SELECT k.partnerid, k.projectid, c.mode, c.basis,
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
               -- the reserve protects gross earnings; a Formal run's retention already holds part of it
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
               GREATEST(SUM(p3.u - p3.reserve - p3.com - p3.obl) OVER (PARTITION BY p3.partnerid), 0) AS cap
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
           CASE WHEN p4.basis = 'CONSOLIDATED' THEN LEAST(p4.local, p4.cap) ELSE p4.local END,
           CASE WHEN p4.u < 0 AND p4.net > GREATEST(p4.earned, 0) THEN 'overdistributed'
                WHEN p4.u < 0 THEN 'loss'
                WHEN p4.obl > 0 AND p4.local = 0 THEN 'obligation'
                WHEN p4.rmode = 'COMPLETION' AND NOT p4.reviewed AND p4.earned > 0 THEN 'completion'
                WHEN p4.reserve > 0 AND p4.local = 0 THEN 'reserve'
                WHEN p4.com > 0 AND p4.local = 0 THEN 'committed'
                WHEN p4.basis = 'CONSOLIDATED' AND p4.cap < p4.local THEN 'consolidated'
                WHEN p4.mode = 'FORMAL' AND p4.cov - p4.appr - p4.ret < 0 THEN 'formal-drift'
           END
    FROM p4;
$$;
COMMENT ON FUNCTION public.fngenericpartner_scopes(text, date, text) IS
    '580: per partner per scope earned / distributed / repaid / overdistributed / reserve / eligible. Non-posting.';

-- What one partner may still be paid as profit from ONE scope now (General
-- when p_projectid is NULL). A line of an approved run being paid is already
-- reserved as committed: it is added back.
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
                                 THEN LEAST(s.localeligible + own.amt, s.capacity + own.amt)
                                 ELSE s.localeligible + own.amt END FROM s, own),
                    (SELECT amt FROM own));
$$;

-- Company-wide figure kept for older readers: the sum of the scopes'
-- eligibility (Consolidated: capped by the partner's capacity).
CREATE OR REPLACE FUNCTION public.fngenericpartner_eligible(p_farmid text, p_partnerid integer, p_ownlineid integer DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s WHERE s.partnerid = p_partnerid),
    own AS (
        SELECT COALESCE((SELECT l.amount FROM genericpartnerdistributionlines l
                         JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = l.genericpartnerdistributionid
                         WHERE l.genericpartnerdistributionlineid = p_ownlineid AND d.farmid = p_farmid
                           AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'), 0) AS amt
    )
    SELECT COALESCE((SELECT CASE WHEN max(s.basis) = 'CONSOLIDATED' THEN LEAST(sum(s.localeligible), max(s.capacity))
                                 ELSE sum(s.localeligible) END FROM s), 0)
         + (SELECT amt FROM own);
$$;

-- The 567 aggregate, now built on the scopes. Same columns first; 580 columns
-- appended. Scope 'all' adds the scopes up AFTER each was calculated on its
-- own: an overdistribution in one contract is never hidden by another's profit.
DROP FUNCTION IF EXISTS public.fngenericpartner_sharing(text, text, integer, date, text);
CREATE FUNCTION public.fngenericpartner_sharing(
    p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_asof date DEFAULT NULL, p_mode text DEFAULT NULL)
RETURNS TABLE(partnerid integer, mode text, estimated numeric, estimatedcovered numeric, approved numeric, retained numeric,
              autoposted numeric, openingcurrent numeric, currentadjust numeric, distributed numeric, committed numeric,
              drift numeric, unallocated numeric, estimatedundistributed numeric, formalundistributed numeric, eligible numeric,
              basis text, calculated numeric, earned numeric, drawings numeric, repaid numeric, offsetin numeric, offsetout numeric,
              netdistributed numeric, undistributed numeric, overdistributed numeric, economicloss numeric, deficit numeric,
              reserverequired numeric, reserveshortfall numeric, obligation numeric, requested numeric,
              localeligible numeric, capacity numeric, restriction text, scopes integer)
LANGUAGE sql STABLE AS $$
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
               MAX(s.capacity) cap, MAX(s.basis) basis,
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
           COALESCE(CASE WHEN g.basis = 'CONSOLIDATED' THEN LEAST(g.loc, g.cap) ELSE g.loc END, 0),
           COALESCE(g.basis, (fngenericpartner_policy(p_farmid)).basis),
           COALESCE(g.calc, 0), COALESCE(g.earned, 0), COALESCE(g.draw, 0), COALESCE(g.rep, 0), COALESCE(g.ofin, 0), COALESCE(g.ofout, 0),
           COALESCE(g.net, 0), COALESCE(g.u, 0), COALESCE(g.od, 0), COALESCE(g.loss, 0), COALESCE(g.def, 0),
           COALESCE(g.res, 0), COALESCE(g.sf, 0), COALESCE(g.obl, 0), COALESCE(g.asked, 0),
           COALESCE(g.loc, 0), COALESCE(g.cap, 0), g.why, COALESCE(g.n, 0)
    FROM genericpartners p LEFT JOIN g ON g.partnerid = p.genericpartnerid
    WHERE p.farmid = p_farmid;
$$;
COMMENT ON FUNCTION public.fngenericpartner_sharing(text, text, integer, date, text) IS
    '567/580: the one partner profit calculation, aggregated from fngenericpartner_scopes. Non-posting.';

-- ------------------------------------------------- checking one payout ---
-- A profit distribution entry (draft) split by its project tags; every part
-- must fit the eligibility of ITS scope, and under CONSOLIDATED the whole
-- must fit the partner's company capacity. Final needs a settled review.
CREATE OR REPLACE FUNCTION public.fngenericpartner_checkpayout(p_farmid text, p_entryid integer)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    o genericownercontributiondraws;
    v_parts jsonb := '[]'::jsonb;
    v_ok boolean := TRUE;
    v_msg text;
    v_total numeric := 0;
    v_cap numeric;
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
        v_label := COALESCE((SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = r.projectid), 'General company activities');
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
        END IF;
        IF o.distributionclass = 'Final' AND fngenericpartner_reviewed(p_farmid, r.projectid) IS NULL AND v_ok THEN
            v_ok := FALSE;
            v_msg := v_label || ' has no settled financial review, so this cannot be a final distribution. Record it as interim, or complete the review first.';
        END IF;
    END LOOP;
    IF v_ok AND v_basis = 'CONSOLIDATED' THEN
        SELECT MAX(s.capacity) INTO v_cap FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s WHERE s.partnerid = o.partnerid;
        v_cap := COALESCE(v_cap, 0) + COALESCE((SELECT l.amount FROM genericpartnerdistributionlines l
                    WHERE l.genericpartnerdistributionlineid = o.distributionlineid AND l.status = 'Pending'), 0);
        IF v_total > v_cap THEN
            v_ok := FALSE;
            v_msg := format('Consolidated company profitability allows only %s more to this partner across all projects (this payment takes %s).',
                to_char(GREATEST(v_cap, 0), 'FM999,999,999,990.00'), to_char(v_total, 'FM999,999,999,990.00'));
        END IF;
    END IF;
    RETURN jsonb_build_object('ok', v_ok, 'message', v_msg, 'parts', v_parts, 'total', v_total, 'basis', v_basis, 'capacity', v_cap);
END $$;

-- ============================ patched live bodies ===

-- ---- spgenericpartner_approvemovement (567 body + 580: scope check, repayment wording) ----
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

-- ---- spgenericpartner_distributioncheck (567 body + 580: the run's own scope) ----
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

-- ---- spgenericpartner_approvedistribution (567 body + 580: Final needs a review) ----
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
    UPDATE genericpartnerdistributions SET status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc')
    WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionApproved', 'Distribution', p_id, NULL, d.genericprojectid,
        jsonb_build_object('status', 'Draft'), jsonb_build_object('status', 'Approved', 'check', v_chk - 'liquidity'), NULL, p_by);
END
$function$;

-- ---- spgenericpartner_paydistribution (live body + 580: tag the project BEFORE approving) ----
CREATE OR REPLACE FUNCTION public.spgenericpartner_paydistribution(p_farmid text, p_id integer, p_lineids integer[], p_paydate date, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE d genericpartnerdistributions; l record; v_entry integer; v_n integer := 0; v_open integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_distribution:' || p_farmid || ':' || p_id));
    SELECT * INTO d FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Distribution not found.' USING ERRCODE = 'P0001'; END IF;
    IF d.status = 'Paid' THEN RETURN 0; END IF;                       -- retry after full payment
    IF d.status NOT IN ('Approved', 'PartPaid') THEN
        RAISE EXCEPTION 'Approve the distribution before paying it.' USING ERRCODE = 'P0001';
    END IF;
    FOR l IN SELECT x.*, o.status AS paystatus FROM genericpartnerdistributionlines x
             LEFT JOIN genericownercontributiondraws o ON o.genericownerentryid = x.ownerentryid
             WHERE x.genericpartnerdistributionid = p_id AND x.status <> 'Cancelled'
               AND (p_lineids IS NULL OR x.genericpartnerdistributionlineid = ANY(p_lineids))
             ORDER BY x.genericpartnerdistributionlineid FOR UPDATE OF x LOOP
        CONTINUE WHEN l.paystatus IN ('Posted', 'Draft');               -- already paid (retry-safe)
        -- 580: record as a draft, tag it to the run's project, THEN approve, so
        -- the approval checks the project's own eligibility.
        v_entry := spgenericpartner_recordmovement(p_farmid, l.genericpartnerid, 'ProfitDistribution', l.amount,
            d.genericcashaccountid, COALESCE(p_paydate, d.paydate)::timestamp, d.paymentmethod, d.reference,
            'Profit distribution ' || d.distributionnumber, FALSE, COALESCE(l.excessreason, 'Approved on ' || d.distributionnumber),
            p_by, l.genericpartnerdistributionlineid);
        UPDATE genericownercontributiondraws SET distributionclass = COALESCE(d.classification, 'Interim')
        WHERE genericownerentryid = v_entry;
        IF d.genericprojectid IS NOT NULL THEN
            PERFORM spgenericproject_attach(p_farmid, 'OwnerEntry', v_entry,
                jsonb_build_object('projectId', d.genericprojectid, 'costClass', 'Financing'), p_by);
        END IF;
        PERFORM spgenericpartner_approvemovement(p_farmid, v_entry, COALESCE(l.excessreason, 'Approved on ' || d.distributionnumber), p_by);
        UPDATE genericpartnerdistributionlines SET ownerentryid = v_entry, status = 'Paid'
        WHERE genericpartnerdistributionlineid = l.genericpartnerdistributionlineid;
        v_n := v_n + 1;
    END LOOP;
    SELECT count(*) INTO v_open FROM genericpartnerdistributionlines x
    LEFT JOIN genericownercontributiondraws o ON o.genericownerentryid = x.ownerentryid
    WHERE x.genericpartnerdistributionid = p_id AND x.status <> 'Cancelled' AND COALESCE(o.status, '') <> 'Posted';
    UPDATE genericpartnerdistributions SET status = CASE WHEN v_open = 0 THEN 'Paid' ELSE 'PartPaid' END
    WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionPaid', 'Distribution', p_id, NULL, d.genericprojectid,
        NULL, jsonb_build_object('paidLines', v_n, 'stillOpen', v_open), NULL, p_by);
    RETURN v_n;
END
$function$;

-- ================================================================ readers ===

CREATE OR REPLACE FUNCTION public.fngenericpartner_scopelabel(p_projectid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = p_projectid),
                    'General company activities');
$$;

-- Derived alerts, recomputed on demand (Generic has no notification store):
-- each condition appears once while it lasts, so a refresh never duplicates
-- one. Materiality: 1.00.
CREATE OR REPLACE FUNCTION public.fngenericpartner_alerts(p_farmid text)
RETURNS TABLE(severity text, kind text, partnerid integer, projectid integer, amount numeric, message text)
LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM fngenericpartner_scopes(p_farmid, NULL, NULL)),
    pn AS (SELECT genericpartnerid, name FROM genericpartners WHERE farmid = p_farmid)
    SELECT 'warning', 'overdistributed', s.partnerid, s.projectid, s.overdistributed,
           format('%s: %s has received %s more than their current calculated profit entitlement. Additional distributions from this %s are restricted until the deficit is recovered.',
                  fngenericpartner_scopelabel(s.projectid), pn.name, to_char(s.overdistributed, 'FM999,999,999,990.00'),
                  CASE WHEN s.projectid IS NULL THEN 'scope' ELSE 'contract' END)
    FROM s JOIN pn ON pn.genericpartnerid = s.partnerid WHERE s.overdistributed >= 1
    UNION ALL
    SELECT 'info', 'reserve-shortfall', s.partnerid, s.projectid, s.reserveshortfall,
           format('%s: %s has %s less undistributed profit than the required reserve. Nothing has to be repaid; new distributions wait until earnings cover the reserve.',
                  fngenericpartner_scopelabel(s.projectid), pn.name, to_char(s.reserveshortfall, 'FM999,999,999,990.00'))
    FROM s JOIN pn ON pn.genericpartnerid = s.partnerid WHERE s.reserveshortfall >= 1 AND s.overdistributed < 1
    UNION ALL
    SELECT 'warning', 'request-overdue', r.genericpartnerid, r.genericprojectid,
           r.amount - fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid),
           format('%s: repayment request %s to %s was due on %s; %s is still outstanding.',
                  fngenericpartner_scopelabel(r.genericprojectid), r.requestnumber, pn.name, to_char(r.duedate, 'DD Mon YYYY'),
                  to_char(r.amount - fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid), 'FM999,999,999,990.00'))
    FROM genericpartnerrecoveryrequests r JOIN pn ON pn.genericpartnerid = r.genericpartnerid
    WHERE r.farmid = p_farmid AND r.status IN ('Requested', 'Acknowledged', 'Authorized') AND r.duedate < fncompany_businessdate(p_farmid)
      AND r.amount - fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid) >= 1
    UNION ALL
    SELECT 'warning', 'review-changed', NULL::int, v.genericprojectid,
           cur.net - (v.snapshot->>'netResult')::numeric,
           format('%s was financially reviewed on %s with a result of %s; it is now %s. Reopen the review to reconcile.',
                  fngenericpartner_scopelabel(v.genericprojectid), to_char(v.reviewdate, 'DD Mon YYYY'),
                  to_char((v.snapshot->>'netResult')::numeric, 'FM999,999,999,990.00'), to_char(cur.net, 'FM999,999,999,990.00'))
    FROM genericpartnerscopereviews v
    CROSS JOIN LATERAL (SELECT COALESCE(SUM(r.amount), 0) AS net
                        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', DATE '2100-12-31') r
                        WHERE r.projectid IS NOT DISTINCT FROM v.genericprojectid) cur
    WHERE v.farmid = p_farmid AND v.genericpartnerscopereviewid = fngenericpartner_reviewed(p_farmid, v.genericprojectid)
      AND abs(cur.net - (v.snapshot->>'netResult')::numeric) >= 1;
$$;

-- Overdistribution / recovery reader: policy, per partner per scope rows,
-- alerts. p_scope/p_projectid filter the rows; p_partnerid one partner.
CREATE OR REPLACE FUNCTION public.spgenericpartner_recovery(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_partnerid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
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
        'eligible', (SELECT COALESCE(SUM(x.el), 0) FROM (
                        SELECT CASE WHEN MAX(s.basis) = 'CONSOLIDATED' THEN LEAST(SUM(s.localeligible), MAX(s.capacity))
                                    ELSE SUM(s.localeligible) END AS el
                        FROM s GROUP BY s.partnerid) x),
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
$$;

-- ---- spgenericpartner_sharing (568 body + 580 fields) ----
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
            'eligible', COALESCE(SUM(GREATEST(eligible, 0)), 0),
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

COMMIT;
