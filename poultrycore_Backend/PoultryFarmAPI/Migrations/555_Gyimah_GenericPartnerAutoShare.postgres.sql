-- =============================================================================
-- 555_Gyimah_GenericPartnerAutoShare.postgres.sql
--
-- Partnership & Capital (needs 545-549). Two changes asked for 2026-12-04:
--
-- 1. THE SHARED FIGURE IS THE P&L NET PROFIT. 547 left the Direct line
--    "Inventory purchases" out of the shared result, so when purchases were
--    involved profit sharing started from a different amount than the P&L.
--    Every P&L line now counts: revenue - direct - operating - other, the same
--    net profit the P&L page and the project P&L show.
--
-- 2. PROFIT IS SHARED AUTOMATICALLY. Every P&L day (per project, and General)
--    that no approved allocation run covers is shared live by the agreement
--    ratios, straight into each partner's account (Current), so balances,
--    statements, distributions and the project filter follow the P&L without
--    anyone running an allocation. An approved run still takes over its days
--    (e.g. to retain profit); those days are then shared by the run only.
--    Agreement used for a day: the one in force that day; if none, the
--    nearest approved one for that slice (project's own when the project is
--    Custom, otherwise the company agreement). No agreement at all = nothing
--    shared. Days on or before a partner's opening-balance cutoff are not
--    shared to that partner (the opening balance holds them). Owner money, loans and asset purchases never enter (not profit).
--
-- Nothing is stored and no cash moves: it is all derived on read.
-- =============================================================================

BEGIN;

-- 1. Every P&L line counts (sign 0 is no longer used).
CREATE OR REPLACE FUNCTION public.fngenericpartner_resultlines(p_farmid text, p_from date, p_to date)
 RETURNS TABLE(projectid integer, day date, section text, line text, amount numeric, sign integer)
 LANGUAGE sql STABLE AS $f$
    SELECT r.projectid, r.day, r.section, r.line, r.amount,
           CASE WHEN r.section = 'revenue' THEN 1 ELSE -1 END
    FROM fngenericproject_pnl(p_farmid, p_from, p_to) r
    WHERE r.section IN ('revenue', 'direct', 'operating', 'other');
$f$;

-- 2a. Agreement for automatic sharing of a slice on a day.
CREATE OR REPLACE FUNCTION public.fngenericpartner_autoagreement(p_farmid text, p_projectid integer, p_day date)
 RETURNS integer LANGUAGE sql STABLE AS $f$
    WITH k AS (
        SELECT CASE WHEN p_projectid IS NOT NULL AND fngenericpartner_projectmode(p_farmid, p_projectid) = 'Custom'
                    THEN p_projectid END AS agproject
    )
    SELECT COALESCE(
        fngenericpartner_sliceagreement(p_farmid, p_projectid, p_day),
        (SELECT a.genericpartneragreementid FROM genericpartneragreements a, k
         WHERE a.farmid = p_farmid AND a.status = 'Approved'
           AND a.genericprojectid IS NOT DISTINCT FROM k.agproject
         ORDER BY CASE WHEN a.effectivefrom > p_day THEN a.effectivefrom - p_day
                       ELSE p_day - COALESCE(a.effectiveto, p_day) END,
                  a.effectivefrom DESC
         LIMIT 1));
$f$;

-- 2b. The automatic shares: per partner, slice and day (cent-exact per day).
CREATE OR REPLACE FUNCTION public.fngenericpartner_autoshares(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, amount numeric)
 LANGUAGE sql STABLE AS $f$
    WITH d AS (
        SELECT r.projectid, r.day, r.amount
        FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', DATE '2100-12-31') r
        WHERE fngenericpartner_enabled(p_farmid)
          AND EXISTS (SELECT 1 FROM genericpartneragreements a WHERE a.farmid = p_farmid AND a.status = 'Approved')
    ), g AS (
        SELECT d.*, fngenericpartner_autoagreement(p_farmid, d.projectid, d.day) AS agreementid
        FROM d
        WHERE fngenericpartner_dayowner(p_farmid, d.projectid, d.day) IS NULL
    )
    SELECT s.partnerid, g.projectid, g.day, s.amount
    FROM g
    CROSS JOIN LATERAL fngenericpartner_split(g.amount,
        fngenericpartner_ratios(g.agreementid, CASE WHEN g.amount >= 0 THEN 'Profit' ELSE 'Loss' END)) s
    WHERE g.agreementid IS NOT NULL AND s.amount <> 0
      -- a partner's opening balance already holds the profit up to its cutoff
      AND g.day > COALESCE(fngenericpartner_cutoff(p_farmid, s.partnerid), DATE '1900-01-01');
$f$;

-- 2c. The partner ledger, with the automatic shares (546 + one arm).
CREATE OR REPLACE FUNCTION public.fngenericpartner_entries(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, kind text, account text,
               sourcetype text, sourceid integer, ref text, description text, amount numeric,
               posted boolean, createdat timestamp)
 LANGUAGE sql STABLE AS $f$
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
    -- 555: profit (or loss) of every P&L day not covered by an approved
    -- allocation run is shared live by the agreement ratios.
    SELECT a.partnerid, a.projectid, a.day,
           CASE WHEN a.amount >= 0 THEN 'ProfitAllocation' ELSE 'LossAllocation' END, 'Current',
           'AutoShare', NULL::int, 'AUTO-' || to_char(a.day, 'YYYYMMDD'),
           CASE WHEN a.amount >= 0 THEN 'Profit share (automatic, from the P&L)' ELSE 'Loss share (automatic, from the P&L)' END,
           a.amount, TRUE, a.day::timestamp
    FROM fngenericpartner_autoshares(p_farmid) a;
$f$;

COMMIT;
