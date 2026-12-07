-- =============================================================================
-- 583_Enock_GenericPartnerReservesReviews.postgres.sql
--
-- Partnership & Capital: PHASE 5, distribution policy, reserves, financial
-- review, 2026-12-07. Needs 580-582.
--
-- POLICY (company): basis INDEPENDENT | CONSOLIDATED, reserve NONE | PERCENT |
--   COMPLETION, allow cross-scope offsets. A change is a new history row
--   effective from a date, with a reason; it never rewrites past
--   distributions (they stay as recorded; only future eligibility changes).
-- RESERVES: precedence agreement > project > company, ONE rule per scope (580
--   fngenericpartner_reserverule); never added together.
--   Project reserve: any time, with a reason (audited).
--   Agreement reserve / offsets: Draft agreements only -- an approved
--   agreement is binding; change it by superseding it.
-- FINANCIAL REVIEW: settles a scope's result for a Final distribution and for
--   the Completion-only policy. Snapshot of net result and each partner's
--   earnings; Reopen (with a reason) when the result must change. A result
--   that drifts after the review raises the 580 'review-changed' alert.
-- Idempotent.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.spgenericpartner_setpolicy(p_farmid text, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_old genericpartnerdistributionpolicy := fngenericpartner_policy(p_farmid);
    v_basis text := upper(COALESCE(NULLIF(p_data->>'basis', ''), v_old.basis));
    v_mode text := upper(COALESCE(NULLIF(p_data->>'reserveMode', ''), v_old.reservemode));
    v_pct numeric := COALESCE(NULLIF(p_data->>'reservePct', '')::numeric, CASE WHEN v_mode = 'PERCENT' THEN v_old.reservepct ELSE 0 END);
    v_off boolean := COALESCE(NULLIF(p_data->>'allowOffsets', '')::boolean, v_old.allowoffsets);
    v_from date := COALESCE(NULLIF(p_data->>'effectiveFrom', '')::date, fncompany_businessdate(p_farmid));
    v_id integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF v_basis NOT IN ('INDEPENDENT', 'CONSOLIDATED') THEN RAISE EXCEPTION 'Choose Independent or Consolidated.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode NOT IN ('NONE', 'PERCENT', 'COMPLETION') THEN RAISE EXCEPTION 'Choose a reserve policy.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode = 'PERCENT' AND (v_pct <= 0 OR v_pct > 100) THEN RAISE EXCEPTION 'Enter a reserve percentage above 0 and at most 100.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode <> 'PERCENT' THEN v_pct := 0; END IF;
    IF NULLIF(btrim(COALESCE(p_data->>'reason', '')), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for the policy change.' USING ERRCODE = 'P0001'; END IF;
    IF v_old.genericpartnerdistributionpolicyid IS NOT NULL AND v_from < v_old.effectivefrom THEN
        RAISE EXCEPTION 'The current policy is effective from %; a change cannot start before it.', to_char(v_old.effectivefrom, 'DD Mon YYYY') USING ERRCODE = 'P0001';
    END IF;
    IF (v_basis, v_mode, v_pct, v_off) = (v_old.basis, v_old.reservemode, v_old.reservepct::numeric, v_old.allowoffsets) THEN
        RETURN v_old.genericpartnerdistributionpolicyid;            -- nothing changes
    END IF;
    INSERT INTO genericpartnerdistributionpolicy (farmid, basis, reservemode, reservepct, allowoffsets, effectivefrom, reason, setby)
    VALUES (p_farmid, v_basis, v_mode, v_pct, v_off, v_from, btrim(p_data->>'reason'), p_by)
    RETURNING genericpartnerdistributionpolicyid INTO v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionPolicyChanged', 'DistributionPolicy', v_id, NULL, NULL,
        jsonb_build_object('basis', v_old.basis, 'reserveMode', v_old.reservemode, 'reservePct', v_old.reservepct, 'allowOffsets', v_old.allowoffsets),
        jsonb_build_object('basis', v_basis, 'reserveMode', v_mode, 'reservePct', v_pct, 'allowOffsets', v_off, 'effectiveFrom', v_from),
        btrim(p_data->>'reason'), p_by);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_policyhistory(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'current', (SELECT jsonb_build_object('basis', p.basis, 'reserveMode', p.reservemode, 'reservePct', p.reservepct,
                        'allowOffsets', p.allowoffsets, 'effectiveFrom', p.effectivefrom, 'reason', p.reason,
                        'setBy', p.setby, 'setAt', p.setat, 'isDefault', p.genericpartnerdistributionpolicyid IS NULL)
                    FROM (SELECT (fngenericpartner_policy(p_farmid)).*) p),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('policyId', h.genericpartnerdistributionpolicyid, 'basis', h.basis,
                        'reserveMode', h.reservemode, 'reservePct', h.reservepct, 'allowOffsets', h.allowoffsets,
                        'effectiveFrom', h.effectivefrom, 'reason', h.reason, 'setBy', h.setby, 'setAt', h.setat)
                        ORDER BY h.effectivefrom DESC, h.genericpartnerdistributionpolicyid DESC)
                    FROM genericpartnerdistributionpolicy h WHERE h.farmid = p_farmid), '[]'::jsonb),
        'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', pr.genericprojectid, 'label', fngenericpartner_scopelabel(pr.genericprojectid),
                        'status', pr.status, 'projectReserveMode', ps.reservemode, 'projectReservePct', ps.reservepct,
                        'effectiveMode', rr.mode, 'effectivePct', rr.pct, 'source', rr.source,
                        'reviewId', fngenericpartner_reviewed(p_farmid, pr.genericprojectid))
                        ORDER BY pr.projectnumber)
                    FROM genericprojects pr
                    LEFT JOIN genericpartnerprojectsettings ps ON ps.genericprojectid = pr.genericprojectid
                    CROSS JOIN LATERAL fngenericpartner_reserverule(p_farmid, pr.genericprojectid, fncompany_businessdate(p_farmid)) rr
                    WHERE pr.farmid = p_farmid), '[]'::jsonb));
$$;

-- p_mode NULL = inherit (the agreement or the company decides)
CREATE OR REPLACE FUNCTION public.spgenericpartner_setprojectreserve(p_farmid text, p_projectid integer, p_mode text, p_pct numeric, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_mode text := NULLIF(upper(btrim(COALESCE(p_mode, ''))), ''); v_old record;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    IF v_mode = 'INHERIT' THEN v_mode := NULL; END IF;
    IF v_mode IS NOT NULL AND v_mode NOT IN ('NONE', 'PERCENT', 'COMPLETION') THEN RAISE EXCEPTION 'Choose a reserve policy.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode = 'PERCENT' AND (COALESCE(p_pct, 0) <= 0 OR p_pct > 100) THEN RAISE EXCEPTION 'Enter a reserve percentage above 0 and at most 100.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for the change.' USING ERRCODE = 'P0001'; END IF;
    SELECT reservemode, reservepct INTO v_old FROM genericpartnerprojectsettings WHERE genericprojectid = p_projectid;
    INSERT INTO genericpartnerprojectsettings (genericprojectid, farmid, reservemode, reservepct, updatedby, updatedat)
    VALUES (p_projectid, p_farmid, v_mode, CASE WHEN v_mode = 'PERCENT' THEN p_pct END, p_by, (now() AT TIME ZONE 'utc'))
    ON CONFLICT (genericprojectid) DO UPDATE SET reservemode = EXCLUDED.reservemode, reservepct = EXCLUDED.reservepct,
        updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    PERFORM fngenericpartner_audit(p_farmid, 'ProjectReserveChanged', 'Project', p_projectid, NULL, p_projectid,
        jsonb_build_object('reserveMode', v_old.reservemode, 'reservePct', v_old.reservepct),
        jsonb_build_object('reserveMode', v_mode, 'reservePct', CASE WHEN v_mode = 'PERCENT' THEN p_pct END), p_reason, p_by);
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_setagreementterms(p_farmid text, p_agreementid integer, p_data jsonb, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE a genericpartneragreements; v_mode text := NULLIF(upper(btrim(COALESCE(p_data->>'reserveMode', ''))), '');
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
    UPDATE genericpartneragreements SET reservemode = v_mode,
        reservepct = CASE WHEN v_mode = 'PERCENT' THEN (p_data->>'reservePct')::numeric END,
        allowoffsets = NULLIF(p_data->>'allowOffsets', '')::boolean, updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericpartneragreementid = p_agreementid;
    PERFORM fngenericpartner_audit(p_farmid, 'AgreementTermsChanged', 'Agreement', p_agreementid, NULL, a.genericprojectid,
        jsonb_build_object('reserveMode', a.reservemode, 'reservePct', a.reservepct, 'allowOffsets', a.allowoffsets),
        jsonb_build_object('reserveMode', v_mode, 'reservePct', p_data->'reservePct', 'allowOffsets', p_data->'allowOffsets'), NULL, p_by);
END $$;

-- ---------------------------------------------------------------- review ---
-- What the review screen shows: result, each partner's earnings and
-- distributions, and a checklist of things that would change the result.
CREATE OR REPLACE FUNCTION public.spgenericpartner_reviewpreview(p_farmid text, p_projectid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH res AS (
        SELECT COALESCE(SUM(r.amount), 0) AS net FROM fngenericpartner_dailyresult(p_farmid, DATE '2000-01-01', DATE '2100-12-31') r
        WHERE r.projectid IS NOT DISTINCT FROM p_projectid
    ), checks AS (
        SELECT 'draftExpenses' AS key, 'Expenses waiting for approval' AS label,
               (SELECT count(*) FROM genericexpenses e WHERE e.farmid = p_farmid AND e.status IN ('Draft', 'Submitted', 'Pending')
                  AND (p_projectid IS NULL OR EXISTS (SELECT 1 FROM fngenericproject_keyshares(p_farmid) k
                       WHERE k.keytype = 'Expense' AND k.keyid = e.genericexpenseid AND k.projectid = p_projectid))) AS n
        UNION ALL
        SELECT 'draftSales', 'Sales not yet approved',
               (SELECT count(*) FROM genericsales s WHERE s.farmid = p_farmid AND s.status IN ('Draft', 'Submitted', 'Pending'))
        UNION ALL
        SELECT 'pendingPayouts', 'Profit distributions approved but not paid',
               (SELECT count(*) FROM genericownercontributiondraws o WHERE o.farmid = p_farmid AND o.status = 'Draft'
                  AND o.partnermovement = 'ProfitDistribution')
        UNION ALL
        SELECT 'openRequests', 'Repayment requests still open',
               (SELECT count(*) FROM genericpartnerrecoveryrequests q WHERE q.farmid = p_farmid
                  AND q.genericprojectid IS NOT DISTINCT FROM p_projectid AND q.status IN ('Draft', 'Requested', 'Acknowledged', 'Disputed'))
    )
    SELECT jsonb_build_object(
        'projectId', p_projectid, 'scopeLabel', fngenericpartner_scopelabel(p_projectid),
        'projectStatus', (SELECT status FROM genericprojects WHERE genericprojectid = p_projectid),
        'netResult', (SELECT net FROM res),
        'reviewId', fngenericpartner_reviewed(p_farmid, p_projectid),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object('partnerId', s.partnerid,
                        'partnerName', (SELECT name FROM genericpartners WHERE genericpartnerid = s.partnerid),
                        'earned', s.earned, 'netDistributed', s.netdistributed, 'undistributed', s.undistributed,
                        'overdistributed', s.overdistributed, 'eligibleAfterReview', GREATEST(s.undistributed - s.committed - s.obligation, 0))
                        ORDER BY s.partnerid)
                    FROM fngenericpartner_scopes(p_farmid, NULL, NULL) s WHERE s.projectid IS NOT DISTINCT FROM p_projectid), '[]'::jsonb),
        'checklist', (SELECT jsonb_agg(jsonb_build_object('key', key, 'label', label, 'count', n, 'ok', n = 0)) FROM checks),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('reviewId', v.genericpartnerscopereviewid, 'date', v.reviewdate,
                        'status', v.status, 'netResult', v.snapshot->'netResult', 'notes', v.notes, 'reviewedBy', v.reviewedby,
                        'reviewedAt', v.reviewedat, 'reopenedBy', v.reopenedby, 'reopenedAt', v.reopenedat, 'reopenReason', v.reopenreason)
                        ORDER BY v.genericpartnerscopereviewid DESC)
                    FROM genericpartnerscopereviews v WHERE v.farmid = p_farmid AND v.genericprojectid IS NOT DISTINCT FROM p_projectid), '[]'::jsonb));
$$;

-- p_data: {notes, confirm: true, acknowledgeOpen: bool}
CREATE OR REPLACE FUNCTION public.spgenericpartner_reviewscope(p_farmid text, p_projectid integer, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_prev jsonb; v_id integer; v_open integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF p_projectid IS NOT NULL THEN PERFORM fngenericproject_require(p_farmid, p_projectid); END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_review:' || p_farmid || ':' || COALESCE(p_projectid::text, 'general')));
    v_id := fngenericpartner_reviewed(p_farmid, p_projectid);
    IF v_id IS NOT NULL THEN
        RAISE EXCEPTION '% is already reviewed. Reopen the review to review it again.', fngenericpartner_scopelabel(p_projectid) USING ERRCODE = 'P0001';
    END IF;
    v_prev := spgenericpartner_reviewpreview(p_farmid, p_projectid);
    SELECT count(*) INTO v_open FROM jsonb_array_elements(v_prev->'checklist') c WHERE NOT (c->>'ok')::boolean;
    IF v_open > 0 AND NOT COALESCE((p_data->>'acknowledgeOpen')::boolean, FALSE) THEN
        RAISE EXCEPTION 'The review checklist has % open item(s): %. Settle them, or confirm you are reviewing with them open.', v_open,
            (SELECT string_agg(c->>'label', '; ') FROM jsonb_array_elements(v_prev->'checklist') c WHERE NOT (c->>'ok')::boolean) USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartnerscopereviews (farmid, genericprojectid, reviewdate, status, snapshot, checklist, notes, reviewedby)
    VALUES (p_farmid, p_projectid, fncompany_businessdate(p_farmid), 'Settled',
            jsonb_build_object('netResult', v_prev->'netResult', 'partners', v_prev->'partners'), v_prev->'checklist',
            NULLIF(btrim(COALESCE(p_data->>'notes', '')), ''), p_by)
    RETURNING genericpartnerscopereviewid INTO v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'FinancialReviewCompleted', 'ScopeReview', v_id, NULL, p_projectid, NULL,
        jsonb_build_object('netResult', v_prev->'netResult'), p_data->>'notes', p_by);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_reopenreview(p_farmid text, p_projectid integer, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    v_id := fngenericpartner_reviewed(p_farmid, p_projectid);
    IF v_id IS NULL THEN RAISE EXCEPTION '% has no settled review to reopen.', fngenericpartner_scopelabel(p_projectid) USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for reopening.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericpartnerscopereviews SET status = 'Reopened', reopenedby = p_by, reopenedat = (now() AT TIME ZONE 'utc'), reopenreason = p_reason
    WHERE genericpartnerscopereviewid = v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'FinancialReviewReopened', 'ScopeReview', v_id, NULL, p_projectid,
        jsonb_build_object('status', 'Settled'), jsonb_build_object('status', 'Reopened'), p_reason, p_by);
END $$;

COMMIT;
