-- =============================================================================
-- 582_Enock_GenericPartnerRecovery.postgres.sql
--
-- Partnership & Capital: PHASE 4, advanced recovery, 2026-12-07. Needs 580, 581.
--
-- REPAYMENT REQUESTS (genericpartnerrecoveryrequests). Decision 2026-12-07:
-- a TRACKED OBLIGATION, never a receivable. Statuses:
--   Draft -> Requested -> Acknowledged | Disputed -> Authorized -> (Resolved)
--   any open one -> Cancelled / Resolved (an authorised alternative), with a reason
-- A request moves no cash, creates no revenue, no debt, no loan, no P&L, and
-- restores no eligibility. Once AUTHORIZED (supporting agreement / decision
-- reference + reason required) its outstanding amount restricts the scope's
-- eligibility until actual repayments or authorised offsets linked to it
-- settle it (581's fngenericpartner_requestrecovered). Profit recovering later
-- does NOT cancel it: only an authorised Resolve does. Because nothing is
-- posted when it is authorised, the repayment that settles it is the only
-- financial effect: the same amount can never be recovered twice.
--
-- CROSS-SCOPE OFFSETS (genericpartnerrecoveryoffsets). Optional: only when the
-- company policy allows offsets, no agreement of either scope forbids them,
-- with a reason. Non-cash: the source scope gives up eligible earnings (like a
-- distribution), the destination's overdistribution is recovered (like a
-- repayment) -- fngenericpartner_entries (580) already reads both sides. The
-- partner's total, both scopes' P&L and the cash book do not change.
-- Idempotent.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fngenericpartner_requestnumber(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartnerrequest_number:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(requestnumber FROM '^RCV-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartnerrecoveryrequests WHERE farmid = p_farmid;
    RETURN 'RCV-' || lpad(v_n::text, 4, '0');
END $f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_offsetnumber(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartneroffset_number:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(offsetnumber FROM '^OFS-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartnerrecoveryoffsets WHERE farmid = p_farmid;
    RETURN 'OFS-' || lpad(v_n::text, 4, '0');
END $f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_requestjson(r genericpartnerrecoveryrequests)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'requestId', r.genericpartnerrecoveryrequestid, 'number', r.requestnumber,
        'partnerId', r.genericpartnerid, 'partnerName', (SELECT name FROM genericpartners WHERE genericpartnerid = r.genericpartnerid),
        'projectId', r.genericprojectid, 'scopeLabel', fngenericpartner_scopelabel(r.genericprojectid),
        'amount', r.amount, 'requestDate', r.requestdate, 'dueDate', r.duedate, 'reason', r.reason,
        'authorizationRef', r.authorizationref, 'notes', r.notes, 'distributions', r.distributions,
        'status', r.status, 'statusReason', r.statusreason,
        'recovered', fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid),
        'outstanding', GREATEST(r.amount - fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid), 0),
        -- derived, never stored
        'displayStatus', CASE
            WHEN r.status IN ('Cancelled', 'Resolved', 'Draft', 'Disputed') THEN r.status
            WHEN fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid) >= r.amount THEN 'Repaid'
            WHEN fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid) > 0 THEN 'Partially Repaid'
            WHEN r.status = 'Authorized' THEN 'Authorized for Formal Recovery'
            ELSE r.status END,
        'overdue', r.duedate IS NOT NULL AND r.duedate < fncompany_businessdate(r.farmid)
                   AND r.status IN ('Requested', 'Acknowledged', 'Authorized')
                   AND fngenericpartner_requestrecovered(r.genericpartnerrecoveryrequestid) < r.amount,
        'currentOverdistributed', COALESCE((SELECT s.overdistributed FROM fngenericpartner_scopes(r.farmid, NULL, NULL) s
                                            WHERE s.partnerid = r.genericpartnerid AND s.projectid IS NOT DISTINCT FROM r.genericprojectid), 0),
        'createdBy', r.createdby, 'createdAt', r.createdat, 'authorizedBy', r.authorizedby, 'authorizedAt', r.authorizedat,
        'closedBy', r.closedby, 'closedAt', r.closedat,
        'repayments', COALESCE((SELECT jsonb_agg(jsonb_build_object('entryId', p.repaymententryid, 'amount', o.amount,
                            'date', o.entrydate::date, 'status', o.status) ORDER BY o.entrydate)
                        FROM genericpartnerrepayments p JOIN genericownercontributiondraws o ON o.genericownerentryid = p.repaymententryid
                        WHERE p.recoveryrequestid = r.genericpartnerrecoveryrequestid), '[]'::jsonb),
        'offsets', COALESCE((SELECT jsonb_agg(jsonb_build_object('offsetId', f.genericpartnerrecoveryoffsetid, 'number', f.offsetnumber,
                            'amount', f.amount, 'date', f.offsetdate, 'status', f.status) ORDER BY f.offsetdate)
                        FROM genericpartnerrecoveryoffsets f WHERE f.recoveryrequestid = r.genericpartnerrecoveryrequestid), '[]'::jsonb));
$$;

-- p_data: {partnerId, projectId (null = General), amount, requestDate, dueDate,
--          reason, authorizationRef, notes, distributions[], status Draft|Requested, requestKey}
CREATE OR REPLACE FUNCTION public.spgenericpartner_saverecoveryrequest(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_partner integer := NULLIF(p_data->>'partnerId', '')::int;
    v_project integer := NULLIF(p_data->>'projectId', '')::int;
    v_amount numeric := ROUND(NULLIF(p_data->>'amount', '')::numeric, 2);
    v_key text := NULLIF(btrim(COALESCE(p_data->>'requestKey', '')), '');
    v_status text := COALESCE(NULLIF(p_data->>'status', ''), 'Requested');
    v_auth text := NULLIF(btrim(COALESCE(p_data->>'authorizationRef', '')), '');
    v_over numeric; v_old genericpartnerrecoveryrequests; v_id integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF p_id IS NULL AND v_key IS NOT NULL THEN
        SELECT genericpartnerrecoveryrequestid INTO v_id FROM genericpartnerrecoveryrequests WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;
    IF p_id IS NOT NULL THEN
        SELECT * INTO v_old FROM genericpartnerrecoveryrequests WHERE genericpartnerrecoveryrequestid = p_id AND farmid = p_farmid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Repayment request not found.' USING ERRCODE = 'P0001'; END IF;
        IF v_old.status NOT IN ('Draft', 'Requested') THEN
            RAISE EXCEPTION 'Request % is %; only a draft or a request not yet answered can be edited.', v_old.requestnumber, lower(v_old.status) USING ERRCODE = 'P0001';
        END IF;
        v_partner := v_old.genericpartnerid; v_project := v_old.genericprojectid;
        v_status := COALESCE(NULLIF(p_data->>'status', ''), v_old.status);
    END IF;
    PERFORM fngenericpartner_require(p_farmid, v_partner);
    IF v_project IS NOT NULL THEN PERFORM fngenericproject_require(p_farmid, v_project); END IF;
    IF v_status NOT IN ('Draft', 'Requested') THEN RAISE EXCEPTION 'Save the request as a draft or as requested.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(v_amount, 0) <= 0 THEN RAISE EXCEPTION 'Enter the amount requested.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(COALESCE(p_data->>'reason', '')), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for the request.' USING ERRCODE = 'P0001'; END IF;
    SELECT COALESCE(overdistributed, 0) INTO v_over FROM fngenericpartner_scopes(p_farmid, NULL, NULL)
    WHERE partnerid = v_partner AND projectid IS NOT DISTINCT FROM v_project;
    v_over := COALESCE(v_over, 0);
    -- a request is for overdistributed profit, unless an authorised decision says otherwise
    IF v_amount > v_over + 0.005 AND v_auth IS NULL THEN
        RAISE EXCEPTION 'Only % is overdistributed to this partner in %. Asking for more needs the agreement or decision that requires it (authorisation reference).',
            to_char(v_over, 'FM999,999,999,990.00'), fngenericpartner_scopelabel(v_project) USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(p_data->>'dueDate', '') IS NOT NULL AND (p_data->>'dueDate')::date < COALESCE(NULLIF(p_data->>'requestDate', '')::date, fncompany_businessdate(p_farmid)) THEN
        RAISE EXCEPTION 'The due date cannot be before the request date.' USING ERRCODE = 'P0001';
    END IF;

    IF p_id IS NULL THEN
        INSERT INTO genericpartnerrecoveryrequests (farmid, requestnumber, genericpartnerid, genericprojectid, amount, requestdate, duedate,
            reason, authorizationref, notes, distributions, status, requestkey, createdby)
        VALUES (p_farmid, fngenericpartner_requestnumber(p_farmid), v_partner, v_project, v_amount,
            COALESCE(NULLIF(p_data->>'requestDate', '')::date, fncompany_businessdate(p_farmid)), NULLIF(p_data->>'dueDate', '')::date,
            btrim(p_data->>'reason'), v_auth, NULLIF(btrim(COALESCE(p_data->>'notes', '')), ''),
            COALESCE(p_data->'distributions', '[]'::jsonb), v_status, v_key, p_by)
        RETURNING genericpartnerrecoveryrequestid INTO v_id;
        PERFORM fngenericpartner_audit(p_farmid, 'RepaymentRequested', 'RecoveryRequest', v_id, v_partner, v_project, NULL,
            (SELECT fngenericpartner_requestjson(r) FROM genericpartnerrecoveryrequests r WHERE r.genericpartnerrecoveryrequestid = v_id),
            btrim(p_data->>'reason'), p_by);
    ELSE
        UPDATE genericpartnerrecoveryrequests SET amount = v_amount,
            requestdate = COALESCE(NULLIF(p_data->>'requestDate', '')::date, requestdate), duedate = NULLIF(p_data->>'dueDate', '')::date,
            reason = btrim(p_data->>'reason'), authorizationref = v_auth, notes = NULLIF(btrim(COALESCE(p_data->>'notes', '')), ''),
            distributions = COALESCE(p_data->'distributions', distributions), status = v_status,
            updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericpartnerrecoveryrequestid = p_id;
        v_id := p_id;
        PERFORM fngenericpartner_audit(p_farmid, 'RepaymentRequestEdited', 'RecoveryRequest', v_id, v_partner, v_project,
            fngenericpartner_requestjson(v_old),
            (SELECT fngenericpartner_requestjson(r) FROM genericpartnerrecoveryrequests r WHERE r.genericpartnerrecoveryrequestid = v_id), NULL, p_by);
    END IF;
    RETURN v_id;
END $$;

-- Status changes. Authorized needs the supporting reference; Cancel / Resolve
-- of an authorised obligation needs a reason and is never automatic.
CREATE OR REPLACE FUNCTION public.spgenericpartner_setrequeststatus(p_farmid text, p_id integer, p_status text, p_reason text, p_authref text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE r genericpartnerrecoveryrequests; v_ok boolean;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO r FROM genericpartnerrecoveryrequests WHERE genericpartnerrecoveryrequestid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Repayment request not found.' USING ERRCODE = 'P0001'; END IF;
    IF r.status = p_status THEN RETURN; END IF;                      -- a retry
    v_ok := CASE r.status
        WHEN 'Draft'        THEN p_status IN ('Requested', 'Cancelled')
        WHEN 'Requested'    THEN p_status IN ('Acknowledged', 'Disputed', 'Authorized', 'Cancelled', 'Resolved')
        WHEN 'Acknowledged' THEN p_status IN ('Disputed', 'Authorized', 'Cancelled', 'Resolved')
        WHEN 'Disputed'     THEN p_status IN ('Requested', 'Acknowledged', 'Authorized', 'Cancelled', 'Resolved')
        WHEN 'Authorized'   THEN p_status IN ('Cancelled', 'Resolved')
        ELSE FALSE END;
    IF NOT v_ok THEN
        RAISE EXCEPTION 'A % request cannot be changed to %.', lower(r.status), lower(p_status) USING ERRCODE = 'P0001';
    END IF;
    IF p_status = 'Authorized' AND NULLIF(btrim(COALESCE(p_authref, r.authorizationref, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Name the agreement clause or partner decision that makes this repayment an obligation.' USING ERRCODE = 'P0001';
    END IF;
    IF p_status IN ('Authorized', 'Cancelled', 'Resolved', 'Disputed') AND NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'Give a reason.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartnerrecoveryrequests SET status = p_status, statusreason = NULLIF(btrim(COALESCE(p_reason, '')), ''),
        authorizationref = COALESCE(NULLIF(btrim(COALESCE(p_authref, '')), ''), authorizationref),
        authorizedby = CASE WHEN p_status = 'Authorized' THEN p_by ELSE authorizedby END,
        authorizedat = CASE WHEN p_status = 'Authorized' THEN (now() AT TIME ZONE 'utc') ELSE authorizedat END,
        closedby = CASE WHEN p_status IN ('Cancelled', 'Resolved') THEN p_by ELSE closedby END,
        closedat = CASE WHEN p_status IN ('Cancelled', 'Resolved') THEN (now() AT TIME ZONE 'utc') ELSE closedat END,
        updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericpartnerrecoveryrequestid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'RepaymentRequest' || p_status, 'RecoveryRequest', p_id, r.genericpartnerid, r.genericprojectid,
        jsonb_build_object('status', r.status), jsonb_build_object('status', p_status, 'authorizationRef', COALESCE(p_authref, r.authorizationref)),
        p_reason, p_by);
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_recoveryrequests(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_partnerid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericpartner_requestjson(r) ORDER BY r.requestdate DESC, r.genericpartnerrecoveryrequestid DESC), '[]'::jsonb)
    FROM genericpartnerrecoveryrequests r
    WHERE r.farmid = p_farmid AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, r.genericprojectid)
      AND (p_partnerid IS NULL OR r.genericpartnerid = p_partnerid);
$$;

-- ---------------------------------------------------------------- offsets ---
-- Whether offsets may touch a scope: the company allows them and the
-- agreement in force for the scope does not forbid them.
CREATE OR REPLACE FUNCTION public.fngenericpartner_offsetsallowed(p_farmid text, p_projectid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT (fngenericpartner_policy(p_farmid)).allowoffsets
       AND COALESCE((SELECT a.allowoffsets FROM genericpartneragreements a
                     WHERE a.genericpartneragreementid = fngenericpartner_autoagreement(p_farmid, p_projectid, fncompany_businessdate(p_farmid))), TRUE);
$$;

-- p_data: {partnerId, sourceProjectId, destProjectId (null = General; use
--          sourceGeneral / destGeneral true for General), amount, reason,
--          authorizationRef, recoveryRequestId, date}
CREATE OR REPLACE FUNCTION public.spgenericpartner_offsetpreview(p_farmid text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_partner integer := NULLIF(p_data->>'partnerId', '')::int;
    v_src integer := NULLIF(p_data->>'sourceProjectId', '')::int;
    v_dst integer := NULLIF(p_data->>'destProjectId', '')::int;
    v_amount numeric := ROUND(COALESCE(NULLIF(p_data->>'amount', '')::numeric, 0), 2);
    v_req genericpartnerrecoveryrequests;
    s record; t record; v_err jsonb := '[]'::jsonb; v_dstneed numeric;
BEGIN
    IF v_partner IS NULL OR NOT EXISTS (SELECT 1 FROM genericpartners WHERE genericpartnerid = v_partner AND farmid = p_farmid) THEN
        RETURN jsonb_build_object('ok', FALSE, 'errors', jsonb_build_array('Choose the partner.'));
    END IF;
    IF NULLIF(p_data->>'recoveryRequestId', '') IS NOT NULL THEN
        SELECT * INTO v_req FROM genericpartnerrecoveryrequests
        WHERE genericpartnerrecoveryrequestid = (p_data->>'recoveryRequestId')::int AND farmid = p_farmid AND genericpartnerid = v_partner;
        IF NOT FOUND OR v_req.status IN ('Draft', 'Cancelled', 'Resolved') THEN
            v_err := v_err || to_jsonb('That repayment request cannot be settled by an offset.'::text);
        ELSE v_dst := v_req.genericprojectid;
        END IF;
    END IF;
    IF v_src IS NOT DISTINCT FROM v_dst THEN v_err := v_err || to_jsonb('Choose two different scopes: where the earnings come from and the deficit they recover.'::text); END IF;
    IF NOT fngenericpartner_offsetsallowed(p_farmid, v_src) OR NOT fngenericpartner_offsetsallowed(p_farmid, v_dst) THEN
        v_err := v_err || to_jsonb('Offsets between projects are not permitted: turn them on in Partnership Setup (distribution policy), and check that neither scope''s agreement forbids them.'::text);
    END IF;
    SELECT * INTO s FROM fngenericpartner_scopes(p_farmid, NULL, NULL) x WHERE x.partnerid = v_partner AND x.projectid IS NOT DISTINCT FROM v_src;
    SELECT * INTO t FROM fngenericpartner_scopes(p_farmid, NULL, NULL) x WHERE x.partnerid = v_partner AND x.projectid IS NOT DISTINCT FROM v_dst;
    v_dstneed := GREATEST(COALESCE(t.overdistributed, 0),
                          CASE WHEN v_req.status = 'Authorized' THEN v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid) ELSE 0 END);
    IF v_amount <= 0 THEN v_err := v_err || to_jsonb('Enter the amount to offset.'::text); END IF;
    IF v_amount > v_dstneed + 0.005 THEN
        v_err := v_err || to_jsonb(format('%s has only %s to recover for this partner.', fngenericpartner_scopelabel(v_dst), to_char(v_dstneed, 'FM999,999,999,990.00')));
    END IF;
    IF v_amount > COALESCE(s.eligible, 0) + 0.005 THEN
        v_err := v_err || to_jsonb(format('%s has only %s of eligible earnings for this partner.', fngenericpartner_scopelabel(v_src), to_char(COALESCE(s.eligible, 0), 'FM999,999,999,990.00')));
    END IF;
    IF NULLIF(btrim(COALESCE(p_data->>'reason', '')), '') IS NULL THEN v_err := v_err || to_jsonb('Give the reason for the offset.'::text); END IF;
    RETURN jsonb_build_object('ok', jsonb_array_length(v_err) = 0, 'errors', v_err,
        'partnerId', v_partner, 'partnerName', (SELECT name FROM genericpartners WHERE genericpartnerid = v_partner),
        'amount', v_amount, 'cashMovement', 0, 'pnlImpact', 0,
        'destination', jsonb_build_object('projectId', v_dst, 'label', fngenericpartner_scopelabel(v_dst),
            'overdistributed', COALESCE(t.overdistributed, 0), 'toRecover', v_dstneed,
            'remainingAfter', GREATEST(v_dstneed - v_amount, 0)),
        'source', jsonb_build_object('projectId', v_src, 'label', fngenericpartner_scopelabel(v_src),
            'eligible', COALESCE(s.eligible, 0), 'eligibleAfter', GREATEST(COALESCE(s.eligible, 0) - v_amount, 0)),
        'request', CASE WHEN v_req.genericpartnerrecoveryrequestid IS NOT NULL THEN jsonb_build_object('requestId', v_req.genericpartnerrecoveryrequestid,
                       'number', v_req.requestnumber, 'status', v_req.status) END);
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_recordoffset(p_farmid text, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_partner integer := NULLIF(p_data->>'partnerId', '')::int;
    v_key text := NULLIF(btrim(COALESCE(p_data->>'requestKey', '')), '');
    v_prev jsonb; v_id integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM fngenericpartner_require(p_farmid, v_partner);
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_money:' || p_farmid || ':' || v_partner));
    IF v_key IS NOT NULL THEN
        SELECT genericpartnerrecoveryoffsetid INTO v_id FROM genericpartnerrecoveryoffsets WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;
    v_prev := spgenericpartner_offsetpreview(p_farmid, p_data);
    IF NOT (v_prev->>'ok')::boolean THEN RAISE EXCEPTION '%', v_prev->'errors'->>0 USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericpartnerrecoveryoffsets (farmid, offsetnumber, genericpartnerid, sourceprojectid, destprojectid, amount, offsetdate,
        recoveryrequestid, reason, authorizationref, requestkey, createdby)
    VALUES (p_farmid, fngenericpartner_offsetnumber(p_farmid), v_partner,
        NULLIF(v_prev->'source'->>'projectId', '')::int, NULLIF(v_prev->'destination'->>'projectId', '')::int,
        (v_prev->>'amount')::numeric, COALESCE(NULLIF(p_data->>'date', '')::date, fncompany_businessdate(p_farmid)),
        NULLIF(p_data->>'recoveryRequestId', '')::int, btrim(p_data->>'reason'),
        NULLIF(btrim(COALESCE(p_data->>'authorizationRef', '')), ''), v_key, p_by)
    RETURNING genericpartnerrecoveryoffsetid INTO v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'RecoveryOffsetRecorded', 'RecoveryOffset', v_id, v_partner,
        NULLIF(v_prev->'destination'->>'projectId', '')::int, NULL, v_prev, btrim(p_data->>'reason'), p_by);
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_reverseoffset(p_farmid text, p_id integer, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE f genericpartnerrecoveryoffsets;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO f FROM genericpartnerrecoveryoffsets WHERE genericpartnerrecoveryoffsetid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Offset not found.' USING ERRCODE = 'P0001'; END IF;
    IF f.status = 'Reversed' THEN RAISE EXCEPTION 'This offset has already been reversed.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN RAISE EXCEPTION 'Give a reason.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_money:' || p_farmid || ':' || f.genericpartnerid));
    -- a payout from the recovered scope after the offset relied on it
    IF EXISTS (SELECT 1 FROM genericownercontributiondraws d
               WHERE d.farmid = p_farmid AND d.partnerid = f.genericpartnerid AND d.status = 'Posted'
                 AND d.partnermovement = 'ProfitDistribution' AND d.approvedat > f.createdat
                 AND EXISTS (SELECT 1 FROM fngenericpartner_entries(p_farmid) e WHERE e.sourcetype = 'OwnerEntry'
                               AND e.sourceid = d.genericownerentryid AND e.projectid IS NOT DISTINCT FROM f.destprojectid)) THEN
        RAISE EXCEPTION 'A profit distribution was paid from % after this offset, relying on it. Reverse that distribution first.',
            fngenericpartner_scopelabel(f.destprojectid) USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartnerrecoveryoffsets SET status = 'Reversed', reversedby = p_by, reversedat = (now() AT TIME ZONE 'utc'),
        reversalreason = p_reason WHERE genericpartnerrecoveryoffsetid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'RecoveryOffsetReversed', 'RecoveryOffset', p_id, f.genericpartnerid, f.destprojectid,
        jsonb_build_object('status', 'Approved'), jsonb_build_object('status', 'Reversed'), p_reason, p_by);
END $$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_offsets(p_farmid text, p_partnerid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'offsetId', f.genericpartnerrecoveryoffsetid, 'number', f.offsetnumber, 'partnerId', f.genericpartnerid, 'partnerName', p.name,
        'sourceProjectId', f.sourceprojectid, 'sourceLabel', fngenericpartner_scopelabel(f.sourceprojectid),
        'destProjectId', f.destprojectid, 'destLabel', fngenericpartner_scopelabel(f.destprojectid),
        'amount', f.amount, 'date', f.offsetdate, 'reason', f.reason, 'authorizationRef', f.authorizationref,
        'requestId', f.recoveryrequestid, 'status', f.status, 'createdBy', f.createdby, 'createdAt', f.createdat,
        'reversedBy', f.reversedby, 'reversedAt', f.reversedat, 'reversalReason', f.reversalreason)
        ORDER BY f.offsetdate DESC, f.genericpartnerrecoveryoffsetid DESC), '[]'::jsonb)
    FROM genericpartnerrecoveryoffsets f JOIN genericpartners p ON p.genericpartnerid = f.genericpartnerid
    WHERE f.farmid = p_farmid AND (p_partnerid IS NULL OR f.genericpartnerid = p_partnerid);
$$;

COMMIT;
