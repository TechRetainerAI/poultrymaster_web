-- =============================================================================
-- 549_Gyimah_GenericPartnerReports.postgres.sql
--
-- Partnership & Capital, part 5 of 5 (needs 545-548): read-only functions for
-- the dashboard, transaction lists, reports, history, Transaction Impact and
-- the switch-off check. Everything is derived from the same ledger
-- (fngenericpartner_entries), so every page and export agrees.
-- =============================================================================

BEGIN;

-- Ledger rows for lists and reports, with labels. Posted and pending.
CREATE OR REPLACE FUNCTION public.spgenericpartner_transactions(
    p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date,
    p_partnerid integer DEFAULT NULL, p_kinds text[] DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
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
    WHERE fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, e.projectid)
      AND (p_from IS NULL OR e.day >= p_from) AND (p_to IS NULL OR e.day <= p_to)
      AND (p_partnerid IS NULL OR e.partnerid = p_partnerid)
      AND (p_kinds IS NULL OR e.kind = ANY(p_kinds));
$f$;

-- Owner Money rows of partners (one row per payment, not per project part),
-- incl. drafts and reversed -- the Contributions / Withdrawals tabs.
CREATE OR REPLACE FUNCTION public.spgenericpartner_movements(
    p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date, p_direction text DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'entryId', o.genericownerentryid, 'date', o.entrydate::date, 'entryType', o.entrytype, 'movement', o.partnermovement,
        'amount', o.amount, 'partnerId', o.partnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
        'cashAccountId', o.genericcashaccountid, 'cashAccount', ca.accountname, 'paymentMethod', o.paymentmethod,
        'reference', o.referenceno, 'notes', o.notes, 'status', o.status, 'createdBy', o.createdby, 'createdAt', o.createdat,
        'approvedBy', o.approvedby, 'approvedAt', o.approvedat, 'reversedBy', o.reversedby, 'reversedAt', o.reversedat,
        'reversalReason', o.reversalreason, 'excessReason', o.excessreason, 'cancelReason', o.cancelreason,
        'distributionLineId', o.distributionlineid, 'partnerLoanId', o.partnerloanid,
        'scopeAmount', (SELECT COALESCE(sum(abs(e.amount)), 0) FROM fngenericpartner_entries(p_farmid) e
                        WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = o.genericownerentryid
                          AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, e.projectid)),
        'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', k.projectid,
                        'label', pr.projectnumber || ' — ' || pr.name, 'share', k.share))
                      FROM fngenericproject_keyshares(p_farmid) k JOIN genericprojects pr ON pr.genericprojectid = k.projectid
                      WHERE k.keytype = 'OwnerEntry' AND k.keyid = o.genericownerentryid), '[]'::jsonb))
        ORDER BY o.entrydate DESC, o.genericownerentryid DESC), '[]'::jsonb)
    FROM genericownercontributiondraws o
    JOIN genericpartners p ON p.genericpartnerid = o.partnerid
    LEFT JOIN genericcashaccounts ca ON ca.genericcashaccountid = o.genericcashaccountid
    WHERE o.farmid = p_farmid AND o.partnerid IS NOT NULL
      AND (p_direction IS NULL OR (p_direction = 'in' AND o.partnermovement = 'Contribution')
           OR (p_direction = 'out' AND o.partnermovement IN ('CapitalWithdrawal', 'ProfitDistribution', 'Drawing', 'Settlement')))
      AND (p_from IS NULL OR o.entrydate::date >= p_from) AND (p_to IS NULL OR o.entrydate::date <= p_to)
      AND (COALESCE(p_scope, 'all') = 'all' OR EXISTS (
            SELECT 1 FROM fngenericpartner_entries(p_farmid) e
            WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = o.genericownerentryid
              AND fngenericpartner_inscope(p_scope, p_projectid, e.projectid)));
$f$;

-- Dashboard: KPIs + chart series for a scope and period (balances as at p_to).
CREATE OR REPLACE FUNCTION public.spgenericpartner_dashboard(p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH pos AS (SELECT * FROM fngenericpartner_positions(p_farmid, COALESCE(p_scope, 'all'), p_projectid, p_to)),
    e AS (SELECT * FROM fngenericpartner_entries(p_farmid) e
          WHERE fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, e.projectid)
            AND (p_to IS NULL OR e.day <= p_to)),
    months AS (
        SELECT generate_series(date_trunc('month', COALESCE(p_from, (SELECT min(day) FROM e), (now() at time zone 'utc')::date)),
                               date_trunc('month', COALESCE(p_to, (now() at time zone 'utc')::date)), interval '1 month')::date AS m
    ), ln AS (SELECT * FROM fngenericpartner_loanbalances(p_farmid))
    SELECT jsonb_build_object(
        'kpis', jsonb_build_object(
            'activePartners', (SELECT count(*) FROM genericpartners WHERE farmid = p_farmid AND status = 'Active'),
            'capitalContributed', (SELECT COALESCE(sum(openingcapital + contributed), 0) FROM pos),
            'capitalWithdrawn', (SELECT COALESCE(sum(capitalwithdrawn + settlements), 0) FROM pos),
            'netCapital', (SELECT COALESCE(sum(capitalbalance), 0) FROM pos),
            'profitAllocated', (SELECT COALESCE(sum(profitallocated), 0) FROM pos),
            'lossAllocated', (SELECT COALESCE(sum(lossallocated), 0) FROM pos),
            'profitDistributed', (SELECT COALESCE(sum(distributed + drawings), 0) FROM pos),
            'undistributedProfit', (SELECT COALESCE(sum(GREATEST(currentbalance, 0)), 0) FROM pos),
            'drawnAhead', (SELECT COALESCE(sum(GREATEST(-currentbalance, 0)), 0) FROM pos),
            'accountBalances', (SELECT COALESCE(sum(balance), 0) FROM pos),
            'loansFromPartners', (SELECT COALESCE(sum(owedtopartner), 0) FROM ln),
            'loansToPartners', (SELECT COALESCE(sum(owedbypartner), 0) FROM ln),
            'pendingAllocations', (SELECT count(*) FROM genericpartnerallocations WHERE farmid = p_farmid AND status = 'Draft'),
            'pendingAllocationAmount', (SELECT COALESCE(sum(allocated), 0) FROM genericpartnerallocations WHERE farmid = p_farmid AND status = 'Draft'),
            'approvedUnpaid', (SELECT COALESCE(sum(l.amount), 0) FROM genericpartnerdistributionlines l
                               JOIN genericpartnerdistributions d USING (genericpartnerdistributionid)
                               WHERE d.farmid = p_farmid AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'
                                 AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, d.genericprojectid)),
            'draftMovements', (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = p_farmid AND partnerid IS NOT NULL AND status = 'Draft'),
            'retainedAvailable', fngenericpartner_retainedavailable(p_farmid, p_projectid, CASE WHEN p_scope = 'project' THEN 'Project' ELSE 'Company' END),
            'driftCount', (SELECT jsonb_array_length(spgenericpartner_driftlist(p_farmid)))),
        'liquidity', spgenericpartner_liquidity(p_farmid),
        'byPartner', COALESCE((SELECT jsonb_agg(jsonb_build_object('partnerId', p.genericpartnerid, 'name', p.name,
                'contributed', pos.openingcapital + pos.contributed, 'withdrawn', pos.capitalwithdrawn + pos.settlements,
                'profit', pos.profitallocated, 'loss', pos.lossallocated, 'distributed', pos.distributed + pos.drawings,
                'undistributed', GREATEST(pos.currentbalance, 0), 'balance', pos.balance) ORDER BY p.partnercode)
            FROM pos JOIN genericpartners p ON p.genericpartnerid = pos.partnerid
            WHERE pos.balance <> 0 OR pos.contributed <> 0 OR pos.profitallocated <> 0 OR p.status = 'Active'), '[]'::jsonb),
        'balancesOverTime', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(m.m, 'YYYY-MM'), 'partners',
                (SELECT jsonb_object_agg(p.name, (SELECT COALESCE(sum(e.amount), 0) FROM e
                        WHERE e.posted AND e.partnerid = p.genericpartnerid AND e.account IN ('Capital', 'Current')
                          AND e.day < (m.m + interval '1 month')::date))
                 FROM genericpartners p WHERE p.farmid = p_farmid)) ORDER BY m.m) FROM months m), '[]'::jsonb),
        'flowsByMonth', COALESCE((SELECT jsonb_agg(jsonb_build_object('month', to_char(m.m, 'YYYY-MM'),
                'contributions', (SELECT COALESCE(sum(amount), 0) FROM e WHERE e.posted AND e.kind = 'Contribution' AND date_trunc('month', e.day) = m.m),
                'withdrawals', (SELECT COALESCE(-sum(amount), 0) FROM e WHERE e.posted AND e.kind IN ('CapitalWithdrawal', 'Settlement') AND date_trunc('month', e.day) = m.m),
                'distributed', (SELECT COALESCE(-sum(amount), 0) FROM e WHERE e.posted AND e.kind IN ('ProfitDistribution', 'Drawing') AND date_trunc('month', e.day) = m.m),
                'allocated', (SELECT COALESCE(sum(amount), 0) FROM e WHERE e.posted AND e.kind IN ('ProfitAllocation', 'LossAllocation') AND date_trunc('month', e.day) = m.m))
                ORDER BY m.m) FROM months m), '[]'::jsonb),
        'byProject', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', z.projectid, 'label', z.label, 'partnerName', z.name,
                'contributed', z.contributed, 'profit', z.profit) ORDER BY z.label, z.name)
            FROM (SELECT e.projectid, COALESCE(pr.projectnumber || ' — ' || pr.name, 'General') label, p.name,
                         COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Contribution'), 0) contributed,
                         COALESCE(sum(e.amount) FILTER (WHERE e.kind IN ('ProfitAllocation', 'LossAllocation')), 0) profit
                  FROM e JOIN genericpartners p ON p.genericpartnerid = e.partnerid
                  LEFT JOIN genericprojects pr ON pr.genericprojectid = e.projectid
                  WHERE e.posted GROUP BY 1, 2, 3
                  HAVING sum(e.amount) FILTER (WHERE e.kind IN ('Contribution', 'ProfitAllocation', 'LossAllocation')) <> 0) z), '[]'::jsonb));
$f$;

-- Monthly balance history and investment performance.
-- Return on capital = allocated profit - allocated loss in the period, divided
-- by the partner's AVERAGE DAILY net capital over the period (capital account
-- only: contributions less withdrawals, so money added or taken out part-way
-- counts only for the days it was in). Distributions do not change it (they
-- come out of the current account, not capital).
CREATE OR REPLACE FUNCTION public.spgenericpartner_performance(p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH e AS (SELECT * FROM fngenericpartner_entries(p_farmid) e
               WHERE e.posted AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, e.projectid)),
    days AS (SELECT generate_series(p_from, p_to, interval '1 day')::date d),
    cap AS (
        SELECT p.genericpartnerid pid, avg((SELECT COALESCE(sum(e.amount), 0) FROM e
                    WHERE e.partnerid = p.genericpartnerid AND e.account = 'Capital' AND e.day <= days.d)) avgcap
        FROM genericpartners p CROSS JOIN days WHERE p.farmid = p_farmid GROUP BY 1
    )
    SELECT jsonb_build_object('from', p_from, 'to', p_to,
        'formula', 'Return on capital = (profit allocated - loss allocated in the period) ÷ average daily net capital in the period. Net capital = opening capital + contributions - capital withdrawals - settlements ± capital adjustments. Distributions are paid from profit, not capital, so they do not change it.',
        'rows', COALESCE(jsonb_agg(jsonb_build_object(
            'partnerId', p.genericpartnerid, 'partnerName', p.name,
            'averageCapital', round(cap.avgcap, 2),
            'contributedInPeriod', (SELECT COALESCE(sum(amount), 0) FROM e WHERE e.partnerid = p.genericpartnerid AND e.kind = 'Contribution' AND e.day BETWEEN p_from AND p_to),
            'withdrawnInPeriod', (SELECT COALESCE(-sum(amount), 0) FROM e WHERE e.partnerid = p.genericpartnerid AND e.kind IN ('CapitalWithdrawal', 'Settlement') AND e.day BETWEEN p_from AND p_to),
            'netProfit', (SELECT COALESCE(sum(amount), 0) FROM e WHERE e.partnerid = p.genericpartnerid AND e.kind IN ('ProfitAllocation', 'LossAllocation') AND e.day BETWEEN p_from AND p_to),
            'distributed', (SELECT COALESCE(-sum(amount), 0) FROM e WHERE e.partnerid = p.genericpartnerid AND e.kind IN ('ProfitDistribution', 'Drawing') AND e.day BETWEEN p_from AND p_to),
            'returnPct', CASE WHEN cap.avgcap > 0 THEN round((SELECT COALESCE(sum(amount), 0) FROM e WHERE e.partnerid = p.genericpartnerid
                                AND e.kind IN ('ProfitAllocation', 'LossAllocation') AND e.day BETWEEN p_from AND p_to) * 100 / cap.avgcap, 2) END)
            ORDER BY p.partnercode), '[]'::jsonb))
    FROM genericpartners p JOIN cap ON cap.pid = p.genericpartnerid WHERE p.farmid = p_farmid;
$f$;

-- Capital commitments vs actual contributions, per project and partner.
CREATE OR REPLACE FUNCTION public.spgenericpartner_commitments(p_farmid text, p_projectid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'projectId', pp.genericprojectid, 'projectLabel', pr.projectnumber || ' — ' || pr.name,
        'partnerId', pp.genericpartnerid, 'partnerName', p.name, 'role', pp.role, 'status', pp.status,
        'committed', pp.committedcapital, 'commitmentDate', pp.commitmentdate,
        'contributed', c.contributed,
        'remaining', GREATEST(pp.committedcapital - c.contributed, 0))
        ORDER BY pr.projectnumber, p.partnercode), '[]'::jsonb)
    FROM genericpartnerprojectparticipants pp
    JOIN genericprojects pr ON pr.genericprojectid = pp.genericprojectid
    JOIN genericpartners p ON p.genericpartnerid = pp.genericpartnerid
    CROSS JOIN LATERAL (SELECT COALESCE(sum(e.amount), 0) contributed FROM fngenericpartner_entries(p_farmid) e
                        WHERE e.posted AND e.kind = 'Contribution' AND e.partnerid = pp.genericpartnerid
                          AND e.projectid = pp.genericprojectid) c
    WHERE pp.farmid = p_farmid AND (p_projectid IS NULL OR pp.genericprojectid = p_projectid);
$f$;

-- Project partnership summary: result, allocations, capital per partner.
CREATE OR REPLACE FUNCTION public.spgenericpartner_projectsummary(p_farmid text, p_projectid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT spgenericpartner_project(p_farmid, p_projectid) || jsonb_build_object(
        'resultToDate', (SELECT COALESCE(sum(amount), 0) FROM fngenericpartner_dailyresult(p_farmid, '2000-01-01'::date, (now() at time zone 'utc')::date) WHERE projectid = p_projectid),
        'unshared', (SELECT COALESCE(sum(d.amount), 0) FROM fngenericpartner_dailyresult(p_farmid, '2000-01-01'::date, (now() at time zone 'utc')::date) d
                     WHERE d.projectid = p_projectid AND fngenericpartner_dayowner(p_farmid, d.projectid, d.day) IS NULL),
        'retainedAvailable', fngenericpartner_retainedavailable(p_farmid, p_projectid, 'Project'),
        'positions', (spgenericpartner_list(p_farmid, 'project', p_projectid, NULL))->'partners',
        'commitments', spgenericpartner_commitments(p_farmid, p_projectid),
        'forecast', spgenericpartner_forecast(p_farmid, p_projectid));
$f$;

-- Audit history (newest first).
CREATE OR REPLACE FUNCTION public.spgenericpartner_history(p_farmid text, p_partnerid integer DEFAULT NULL, p_entitytype text DEFAULT NULL, p_limit integer DEFAULT 500)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', h.genericpartnerauditlogid, 'action', h.action, 'entityType', h.entitytype, 'entityId', h.entityid,
        'partnerId', h.partnerid, 'partnerName', p.name, 'projectId', h.projectid,
        'projectLabel', pr.projectnumber || ' — ' || pr.name,
        'oldValues', h.oldvalues, 'newValues', h.newvalues, 'reason', h.reason, 'sourceRef', h.sourceref,
        'actedBy', h.actedby, 'actedAt', h.actedat) ORDER BY h.actedat DESC, h.genericpartnerauditlogid DESC), '[]'::jsonb)
    FROM (SELECT * FROM genericpartnerauditlog WHERE farmid = p_farmid
            AND (p_partnerid IS NULL OR partnerid = p_partnerid) AND (p_entitytype IS NULL OR entitytype = p_entitytype)
          ORDER BY actedat DESC LIMIT COALESCE(p_limit, 500)) h
    LEFT JOIN genericpartners p ON p.genericpartnerid = h.partnerid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = h.projectid;
$f$;

-- Transaction Impact, read from the real rows -- nothing hard-coded.
-- p_sourcetype: OwnerEntry | Allocation | Distribution | Adjustment | OpeningBalance
CREATE OR REPLACE FUNCTION public.spgenericpartner_impact(p_farmid text, p_sourcetype text, p_sourceid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH src AS (
        SELECT 'OwnerEntry'::text st, p_sourceid id WHERE p_sourcetype = 'OwnerEntry'
        UNION ALL SELECT p_sourcetype, p_sourceid WHERE p_sourcetype IN ('Allocation', 'Adjustment', 'OpeningBalance')
        UNION ALL SELECT 'OwnerEntry', l.ownerentryid FROM genericpartnerdistributionlines l
                  JOIN genericpartnerdistributions d USING (genericpartnerdistributionid)
                  WHERE p_sourcetype = 'Distribution' AND d.genericpartnerdistributionid = p_sourceid AND d.farmid = p_farmid
                    AND l.ownerentryid IS NOT NULL
    ), cash AS (
        SELECT c.* FROM genericcashtransactions c JOIN src ON src.st = 'OwnerEntry'
        WHERE c.farmid = p_farmid AND c.sourcetype IN ('GenericOwnerContribution', 'GenericOwnerDraw') AND c.sourceid = src.id
    ), pe AS (
        SELECT e.* FROM fngenericpartner_entries(p_farmid) e JOIN src ON src.st = e.sourcetype AND src.id = e.sourceid
    ), pnl AS (
        SELECT l.section, sum(l.amount) amt FROM src
        JOIN genericownercontributiondraws o ON src.st = 'OwnerEntry' AND o.genericownerentryid = src.id AND o.farmid = p_farmid
        CROSS JOIN LATERAL fngenericpnl_lines(p_farmid, o.entrydate::date, o.entrydate::date) l
        WHERE l.keytype = 'OwnerEntry' AND l.keyid = o.genericownerentryid
        GROUP BY 1
    )
    SELECT jsonb_build_object(
        'sourceType', p_sourcetype, 'sourceId', p_sourceid,
        'cash', jsonb_build_object(
            'net', (SELECT COALESCE(sum(amount), 0) FROM cash),
            'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('date', c.transactiondate, 'account', a.accountname,
                        'amount', c.amount, 'type', c.transactiontype, 'description', c.description) ORDER BY c.genericcashtransactionid)
                     FROM cash c LEFT JOIN genericcashaccounts a ON a.genericcashaccountid = c.genericcashaccountid), '[]'::jsonb)),
        'cashFlow', CASE WHEN EXISTS (SELECT 1 FROM cash) THEN jsonb_build_object('activity', 'Financing',
                        'net', (SELECT COALESCE(sum(amount), 0) FROM cash)) ELSE jsonb_build_object('activity', NULL, 'net', 0) END,
        'partnerAccounts', COALESCE((SELECT jsonb_agg(jsonb_build_object('partnerName', p.name, 'account', pe.account,
                        'kind', pe.kind, 'project', COALESCE(pr.projectnumber || ' — ' || pr.name, 'General'),
                        'amount', pe.amount, 'posted', pe.posted) ORDER BY p.partnercode, pe.projectid NULLS FIRST)
                     FROM pe JOIN genericpartners p ON p.genericpartnerid = pe.partnerid
                     LEFT JOIN genericprojects pr ON pr.genericprojectid = pe.projectid), '[]'::jsonb),
        'profitAndLoss', jsonb_build_object(
            'counted', 0,
            'note', CASE WHEN EXISTS (SELECT 1 FROM pnl) THEN 'Shown on the P&L as owner funding, below the profit line -- not revenue or expense.'
                         WHEN p_sourcetype IN ('Allocation', 'Adjustment') THEN 'No P&L effect: this shares a result the P&L already shows.'
                         ELSE 'No P&L effect.' END,
            'ownerSection', (SELECT COALESCE(sum(amt), 0) FROM pnl WHERE section = 'owner')),
        'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('project', COALESCE(pr.projectnumber || ' — ' || pr.name, 'General'),
                        'amount', z.amt) ORDER BY z.projectid NULLS FIRST)
                     FROM (SELECT projectid, sum(amount) amt FROM pe WHERE account IN ('Capital', 'Current', 'Loan') GROUP BY 1) z
                     LEFT JOIN genericprojects pr ON pr.genericprojectid = z.projectid), '[]'::jsonb));
$f$;

-- What would be left hanging if the module is switched off.
CREATE OR REPLACE FUNCTION public.spgenericpartnership_disablecheck(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'partnersWithBalance', (SELECT count(*) FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL) WHERE balance <> 0),
        'totalBalances', (SELECT COALESCE(sum(balance), 0) FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL)),
        'draftAllocations', (SELECT count(*) FROM genericpartnerallocations WHERE farmid = p_farmid AND status = 'Draft'),
        'unpaidDistributions', (SELECT count(*) FROM genericpartnerdistributions WHERE farmid = p_farmid AND status IN ('Draft', 'Approved', 'PartPaid')),
        'draftMovements', (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = p_farmid AND partnerid IS NOT NULL AND status = 'Draft'),
        'draftAdjustments', (SELECT count(*) FROM genericpartneradjustments WHERE farmid = p_farmid AND status = 'Draft'),
        'activeProjectAgreements', (SELECT count(*) FROM genericpartneragreements WHERE farmid = p_farmid AND scope = 'Project'
                                    AND status = 'Approved' AND (effectiveto IS NULL OR effectiveto >= (now() at time zone 'utc')::date)),
        'activeLoansToPartners', (SELECT count(*) FROM genericpartnerloans WHERE farmid = p_farmid AND status = 'Active'),
        'blocking', (SELECT count(*) FROM genericpartnerallocations WHERE farmid = p_farmid AND status = 'Draft')
                  + (SELECT count(*) FROM genericpartnerdistributions WHERE farmid = p_farmid AND status IN ('Approved', 'PartPaid'))
                  + (SELECT count(*) FROM genericownercontributiondraws WHERE farmid = p_farmid AND partnerid IS NOT NULL AND status = 'Draft'));
$f$;

COMMIT;
