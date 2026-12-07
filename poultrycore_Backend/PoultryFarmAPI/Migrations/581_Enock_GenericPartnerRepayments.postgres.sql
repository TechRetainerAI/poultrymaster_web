-- =============================================================================
-- 581_Enock_GenericPartnerRepayments.postgres.sql
--
-- Partnership & Capital: PHASE 3, profit distribution repayments, 2026-12-07.
-- Needs 580.
--
-- A repayment is real money a partner returns for profit already distributed.
-- It is ONE Owner Money row (entrytype Contribution, partnermovement
-- DistributionRepayment): one cash receipt, however many distributions it
-- repays. It is not revenue (Owner Money is outside the P&L), not capital (its
-- account is Current, not Capital), not a loan, not a customer payment.
--
--   genericpartnerrepayments(+lines)  which distributions it repays and how much
--   project attribution               the receipt is tagged to the SAME projects
--                                     as the distributions it repays (by amount),
--                                     so a First Contract distribution's repayment
--                                     restores First Contract, whatever bank
--                                     account received the money
--   kind Overdistribution (default)   may not exceed what is overdistributed in
--                                     each scope it touches
--   kind Voluntary                    returning an otherwise valid distribution;
--                                     needs a reason; never silently becomes
--                                     capital or a loan
--   per distribution                  never more than its amount less what was
--                                     already repaid against it
--   idempotent                        requestKey; one approval at a time per
--                                     partner (advisory lock), re-checked inside
--
-- Reversal: spgenericpartner_reverserepayment = the existing Owner Money
-- reversal (cash back out, row Reversed, history kept), refused while a later
-- distribution from a scope it restored relies on it. Reversing a DISTRIBUTION
-- that repayments are allocated to is refused until they are reversed.
-- Both guards are also wired into spgenericownerentry_reverse, so the Owner
-- Money page cannot bypass them.
-- Idempotent.
-- =============================================================================

BEGIN;

-- Distributions a partner has received (profit distributions and drawings),
-- with what has been repaid against each. Scope split = their project tags.
CREATE OR REPLACE FUNCTION public.fngenericpartner_distentries(p_farmid text, p_partnerid integer)
RETURNS TABLE(entryid integer, day date, movement text, amount numeric, repaid numeric, remaining numeric,
              reference text, distributionnumber text, classification text, scopes jsonb)
LANGUAGE sql STABLE AS $$
    SELECT o.genericownerentryid, o.entrydate::date, o.partnermovement, o.amount,
           COALESCE(r.amt, 0), o.amount - COALESCE(r.amt, 0),
           COALESCE(NULLIF(o.referenceno, ''), 'OM-' || o.genericownerentryid),
           d.distributionnumber, COALESCE(o.distributionclass, d.classification),
           COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', e.projectid, 'label', fngenericpartner_scopelabel(e.projectid),
                                                          'amount', -e.amount) ORDER BY e.projectid NULLS FIRST)
                     FROM fngenericpartner_entries(p_farmid) e
                     WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = o.genericownerentryid), '[]'::jsonb)
    FROM genericownercontributiondraws o
    LEFT JOIN genericpartnerdistributionlines dl ON dl.genericpartnerdistributionlineid = o.distributionlineid
    LEFT JOIN genericpartnerdistributions d ON d.genericpartnerdistributionid = dl.genericpartnerdistributionid
    LEFT JOIN LATERAL (SELECT SUM(l.amount) amt FROM genericpartnerrepaymentlines l
                       JOIN genericownercontributiondraws ro ON ro.genericownerentryid = l.repaymententryid
                       WHERE l.distributionentryid = o.genericownerentryid AND ro.status = 'Posted') r ON TRUE
    WHERE o.farmid = p_farmid AND o.partnerid = p_partnerid AND o.status = 'Posted'
      AND o.partnermovement IN ('ProfitDistribution', 'Drawing');
$$;

-- Lines -> what each scope receives. A line on a distribution split across
-- projects splits the same way (cent rounding: the last scope takes the rest).
CREATE OR REPLACE FUNCTION public.fngenericpartner_repaymentscopes(p_farmid text, p_lines jsonb)
RETURNS TABLE(projectid integer, amount numeric) LANGUAGE sql STABLE AS $$
    WITH l AS (
        SELECT (x->>'distributionEntryId')::int AS entryid, ROUND((x->>'amount')::numeric, 2) AS amt
        FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) x
        WHERE COALESCE(NULLIF(x->>'amount', '')::numeric, 0) > 0
    ), parts AS (
        SELECT l.entryid, l.amt, e.projectid, -e.amount AS part, o.amount AS total,
               ROW_NUMBER() OVER (PARTITION BY l.entryid ORDER BY e.projectid NULLS FIRST) AS rn
        FROM l JOIN genericownercontributiondraws o ON o.genericownerentryid = l.entryid
        JOIN fngenericpartner_entries(p_farmid) e ON e.sourcetype = 'OwnerEntry' AND e.sourceid = l.entryid
    ), shares AS (
        SELECT p.*, ROUND(p.amt * p.part / NULLIF(p.total, 0), 2) AS share FROM parts p
    )
    SELECT s.projectid,
           SUM(CASE WHEN s.rn = 1 THEN s.amt - COALESCE((SELECT SUM(x.share) FROM shares x WHERE x.entryid = s.entryid AND x.rn > 1), 0)
                    ELSE s.share END)
    FROM shares s GROUP BY s.projectid;
$$;

-- Default allocation: distributions in overdistributed scopes first, oldest
-- first, never above each one's remaining amount.
CREATE OR REPLACE FUNCTION public.fngenericpartner_autorepaylines(p_farmid text, p_partnerid integer, p_amount numeric, p_projectid integer, p_anyscope boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE v_left numeric := ROUND(COALESCE(p_amount, 0), 2); v_out jsonb := '[]'::jsonb; r record; v_take numeric;
BEGIN
    FOR r IN
        SELECT d.entryid, d.remaining,
               EXISTS (SELECT 1 FROM jsonb_array_elements(d.scopes) sc
                       JOIN fngenericpartner_scopes(p_farmid, NULL, NULL) s
                         ON s.partnerid = p_partnerid AND s.projectid IS NOT DISTINCT FROM NULLIF(sc->>'projectId', '')::int
                       WHERE s.overdistributed > 0) AS over
        FROM fngenericpartner_distentries(p_farmid, p_partnerid) d
        WHERE d.remaining > 0
          AND (p_anyscope OR EXISTS (SELECT 1 FROM jsonb_array_elements(d.scopes) sc
                                     WHERE NULLIF(sc->>'projectId', '')::int IS NOT DISTINCT FROM p_projectid))
        ORDER BY 3 DESC, d.day, d.entryid
    LOOP
        EXIT WHEN v_left <= 0;
        v_take := LEAST(v_left, r.remaining);
        v_out := v_out || jsonb_build_object('distributionEntryId', r.entryid, 'amount', v_take);
        v_left := v_left - v_take;
    END LOOP;
    RETURN v_out;
END $$;

-- The impact preview AND the validation: the record function runs exactly
-- this, so the posting reconciles with what was shown.
-- p_data: {partnerId, amount?, lines?[{distributionEntryId, amount}], projectId?|scope?,
--          kind?, recoveryRequestId?, cashAccountId?, reference?}
CREATE OR REPLACE FUNCTION public.spgenericpartner_repaymentpreview(p_farmid text, p_data jsonb)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_partner integer := NULLIF(p_data->>'partnerId', '')::int;
    v_kind text := COALESCE(NULLIF(p_data->>'kind', ''), 'Overdistribution');
    v_lines jsonb := p_data->'lines';
    v_project integer := NULLIF(p_data->>'projectId', '')::int;
    v_any boolean := COALESCE(p_data->>'scope', 'all') = 'all' AND v_project IS NULL;
    v_req genericpartnerrecoveryrequests;
    v_total numeric; v_errors jsonb := '[]'::jsonb; v_warn jsonb := '[]'::jsonb;
    v_overall numeric; v_suggest numeric; v_remaining numeric;
    l jsonb; d record; s record;
    v_scopes jsonb := '[]'::jsonb;
BEGIN
    IF v_partner IS NULL OR NOT EXISTS (SELECT 1 FROM genericpartners WHERE genericpartnerid = v_partner AND farmid = p_farmid) THEN
        RETURN jsonb_build_object('ok', FALSE, 'errors', jsonb_build_array('Choose the partner who is repaying.'));
    END IF;
    IF v_kind NOT IN ('Overdistribution', 'Voluntary') THEN
        v_errors := v_errors || to_jsonb('Choose whether this repays an overdistribution or is a voluntary return.'::text);
    END IF;
    IF NULLIF(p_data->>'recoveryRequestId', '') IS NOT NULL THEN
        SELECT * INTO v_req FROM genericpartnerrecoveryrequests
        WHERE genericpartnerrecoveryrequestid = (p_data->>'recoveryRequestId')::int AND farmid = p_farmid AND genericpartnerid = v_partner;
        IF NOT FOUND THEN v_errors := v_errors || to_jsonb('That repayment request is not this partner''s.'::text);
        ELSIF v_req.status IN ('Cancelled', 'Resolved', 'Draft') THEN
            v_errors := v_errors || to_jsonb(format('Repayment request %s is %s; it cannot receive repayments.', v_req.requestnumber, lower(v_req.status)));
        ELSE
            v_project := v_req.genericprojectid; v_any := FALSE;
        END IF;
    END IF;

    SELECT COALESCE(SUM(overdistributed), 0) INTO v_overall FROM fngenericpartner_scopes(p_farmid, NULL, NULL)
    WHERE partnerid = v_partner AND (v_any OR projectid IS NOT DISTINCT FROM v_project);
    SELECT COALESCE(SUM(remaining), 0) INTO v_remaining FROM fngenericpartner_distentries(p_farmid, v_partner) x
    WHERE v_any OR EXISTS (SELECT 1 FROM jsonb_array_elements(x.scopes) sc WHERE NULLIF(sc->>'projectId', '')::int IS NOT DISTINCT FROM v_project);
    v_suggest := LEAST(v_overall, v_remaining);
    IF v_req.genericpartnerrecoveryrequestid IS NOT NULL THEN
        -- an authorised obligation stands even after profit recovered (only Resolve ends it)
        v_suggest := LEAST(CASE WHEN v_req.status = 'Authorized' THEN GREATEST(v_overall, v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid))
                                ELSE v_overall END, v_remaining,
                           GREATEST(v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid), 0));
    END IF;

    IF v_lines IS NULL OR jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) = 0 THEN
        v_lines := fngenericpartner_autorepaylines(p_farmid, v_partner, COALESCE(NULLIF(p_data->>'amount', '')::numeric, v_suggest), v_project, v_any);
    END IF;
    v_total := COALESCE((SELECT SUM(ROUND((x->>'amount')::numeric, 2)) FROM jsonb_array_elements(v_lines) x
                         WHERE COALESCE(NULLIF(x->>'amount', '')::numeric, 0) > 0), 0);
    IF NULLIF(p_data->>'amount', '') IS NOT NULL AND ROUND((p_data->>'amount')::numeric, 2) <> v_total THEN
        v_errors := v_errors || to_jsonb(format('Only %s of the %s can be attributed to this partner''s distributions (each distribution can be repaid at most once in full).',
            to_char(v_total, 'FM999,999,999,990.00'), to_char((p_data->>'amount')::numeric, 'FM999,999,999,990.00')));
    END IF;
    IF v_total <= 0 THEN v_errors := v_errors || to_jsonb('Enter an amount greater than zero, attributed to at least one distribution.'::text); END IF;

    FOR l IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
        CONTINUE WHEN COALESCE(NULLIF(l->>'amount', '')::numeric, 0) = 0;
        SELECT * INTO d FROM fngenericpartner_distentries(p_farmid, v_partner) x WHERE x.entryid = (l->>'distributionEntryId')::int;
        IF NOT FOUND THEN
            v_errors := v_errors || to_jsonb(format('Distribution #%s is not a posted profit distribution to this partner.', l->>'distributionEntryId'));
        ELSIF (l->>'amount')::numeric < 0 THEN
            v_errors := v_errors || to_jsonb('Repayment amounts must be positive.'::text);
        ELSIF ROUND((l->>'amount')::numeric, 2) > d.remaining THEN
            v_errors := v_errors || to_jsonb(format('%s: only %s of the %s distribution is still unrepaid.', d.reference,
                to_char(d.remaining, 'FM999,999,999,990.00'), to_char(d.amount, 'FM999,999,999,990.00')));
        END IF;
    END LOOP;
    IF (SELECT COUNT(*) FROM jsonb_array_elements(v_lines) x) <> (SELECT COUNT(DISTINCT x->>'distributionEntryId') FROM jsonb_array_elements(v_lines) x) THEN
        v_errors := v_errors || to_jsonb('A distribution appears twice.'::text);
    END IF;

    FOR s IN
        SELECT rs.projectid, rs.amount AS part, sc.*
        FROM fngenericpartner_repaymentscopes(p_farmid, v_lines) rs
        LEFT JOIN fngenericpartner_scopes(p_farmid, NULL, NULL) sc ON sc.partnerid = v_partner AND sc.projectid IS NOT DISTINCT FROM rs.projectid
    LOOP
        v_scopes := v_scopes || jsonb_build_object(
            'projectId', s.projectid, 'label', fngenericpartner_scopelabel(s.projectid), 'amount', s.part,
            'earned', COALESCE(s.earned, 0), 'grossDistributed', COALESCE(s.grossdistributed, 0), 'repaidBefore', COALESCE(s.repaid, 0),
            'netBefore', COALESCE(s.netdistributed, 0), 'netAfter', COALESCE(s.netdistributed, 0) - s.part,
            'undistributedBefore', COALESCE(s.undistributed, 0), 'undistributedAfter', COALESCE(s.undistributed, 0) + s.part,
            'overdistributedBefore', COALESCE(s.overdistributed, 0),
            'overdistributedAfter', GREATEST(COALESCE(s.overdistributed, 0) - s.part, 0),
            'eligibleAfter', GREATEST(COALESCE(s.undistributed, 0) + s.part - COALESCE(s.reserverequired, 0)
                                      - COALESCE(s.committed, 0) - GREATEST(COALESCE(s.obligation, 0) - CASE WHEN v_req.status = 'Authorized' THEN s.part ELSE 0 END, 0), 0));
        IF v_kind = 'Overdistribution' AND s.part > GREATEST(COALESCE(s.overdistributed, 0),
                CASE WHEN v_req.status = 'Authorized' AND s.projectid IS NOT DISTINCT FROM v_req.genericprojectid
                     THEN v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid) ELSE 0 END) + 0.005 THEN
            v_errors := v_errors || to_jsonb(format(
                '%s: %s is more than this partner''s overdistributed profit there (%s). Repay only the overdistribution, or record the excess as a voluntary return with a reason.',
                fngenericpartner_scopelabel(s.projectid), to_char(s.part, 'FM999,999,999,990.00'),
                to_char(COALESCE(s.overdistributed, 0), 'FM999,999,999,990.00')));
        END IF;
        IF v_req.genericpartnerrecoveryrequestid IS NOT NULL AND s.projectid IS DISTINCT FROM v_req.genericprojectid THEN
            v_errors := v_errors || to_jsonb(format('Repayment request %s is for %s; the distributions chosen belong to %s.', v_req.requestnumber,
                fngenericpartner_scopelabel(v_req.genericprojectid), fngenericpartner_scopelabel(s.projectid)));
        END IF;
    END LOOP;
    IF v_req.genericpartnerrecoveryrequestid IS NOT NULL
       AND v_total > v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid) + 0.005 THEN
        v_errors := v_errors || to_jsonb(format('Repayment request %s has only %s outstanding.', v_req.requestnumber,
            to_char(v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid), 'FM999,999,999,990.00')));
    END IF;
    IF v_kind = 'Voluntary' AND NULLIF(btrim(COALESCE(p_data->>'reason', '')), '') IS NULL THEN
        v_errors := v_errors || to_jsonb('Give the reason for this voluntary return of a distribution.'::text);
    END IF;
    IF NULLIF(btrim(COALESCE(p_data->>'reference', '')), '') IS NOT NULL AND EXISTS (
        SELECT 1 FROM genericpartnerrepayments r JOIN genericownercontributiondraws o ON o.genericownerentryid = r.repaymententryid
        WHERE r.farmid = p_farmid AND r.genericpartnerid = v_partner AND o.status = 'Posted'
          AND lower(btrim(o.referenceno)) = lower(btrim(p_data->>'reference'))) THEN
        v_warn := v_warn || to_jsonb(format('A repayment with reference %s is already recorded for this partner. Check this is not the same money.', p_data->>'reference'));
    END IF;

    RETURN jsonb_build_object(
        'ok', jsonb_array_length(v_errors) = 0, 'errors', v_errors, 'warnings', v_warn,
        'partnerId', v_partner, 'partnerName', (SELECT name FROM genericpartners WHERE genericpartnerid = v_partner),
        'kind', v_kind, 'total', v_total, 'suggested', v_suggest, 'overdistributed', v_overall, 'recoverable', v_remaining,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object('distributionEntryId', de.entryid, 'date', de.day, 'reference', de.reference,
                    'distributionNumber', de.distributionnumber, 'movement', de.movement, 'classification', de.classification,
                    'originalAmount', de.amount, 'previouslyRepaid', de.repaid, 'remainingBefore', de.remaining,
                    'amount', ROUND((x->>'amount')::numeric, 2), 'remainingAfter', de.remaining - ROUND((x->>'amount')::numeric, 2),
                    'scopes', de.scopes) ORDER BY de.day, de.entryid)
                  FROM jsonb_array_elements(v_lines) x
                  JOIN fngenericpartner_distentries(p_farmid, v_partner) de ON de.entryid = (x->>'distributionEntryId')::int
                  WHERE COALESCE(NULLIF(x->>'amount', '')::numeric, 0) > 0), '[]'::jsonb),
        'scopes', v_scopes,
        'cashAccount', (SELECT jsonb_build_object('id', genericcashaccountid, 'name', accountname, 'balance', currentbalance,
                                                  'balanceAfter', currentbalance + v_total)
                        FROM genericcashaccounts WHERE genericcashaccountid = NULLIF(p_data->>'cashAccountId', '')::int AND farmid = p_farmid),
        'cashIncrease', v_total, 'pnlImpact', 0,
        'request', CASE WHEN v_req.genericpartnerrecoveryrequestid IS NOT NULL THEN jsonb_build_object(
                     'requestId', v_req.genericpartnerrecoveryrequestid, 'number', v_req.requestnumber, 'status', v_req.status,
                     'amount', v_req.amount, 'outstandingBefore', v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid),
                     'outstandingAfter', GREATEST(v_req.amount - fngenericpartner_requestrecovered(v_req.genericpartnerrecoveryrequestid) - v_total, 0)) END,
        'distributions', COALESCE((SELECT jsonb_agg(jsonb_build_object('distributionEntryId', de.entryid, 'date', de.day, 'reference', de.reference,
                    'distributionNumber', de.distributionnumber, 'movement', de.movement, 'classification', de.classification,
                    'amount', de.amount, 'repaid', de.repaid, 'remaining', de.remaining, 'scopes', de.scopes) ORDER BY de.day, de.entryid)
                  FROM fngenericpartner_distentries(p_farmid, v_partner) de), '[]'::jsonb));
END $$;

-- p_data as the preview + {date, cashAccountId, paymentMethod, reference, reason, notes, requestKey}
CREATE OR REPLACE FUNCTION public.spgenericpartner_recordrepayment(p_farmid text, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_partner integer := NULLIF(p_data->>'partnerId', '')::int;
    v_key text := NULLIF(btrim(COALESCE(p_data->>'requestKey', '')), '');
    v_id integer; v_prev jsonb; v_lines jsonb; v_splits jsonb; v_notes text; x jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF v_key IS NOT NULL THEN
        SELECT repaymententryid INTO v_id FROM genericpartnerrepayments WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;                       -- a retry of the same click
    END IF;
    PERFORM fngenericpartner_require(p_farmid, v_partner);
    -- one repayment / payout at a time per partner; everything re-checked under the lock
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_money:' || p_farmid || ':' || v_partner));
    IF v_key IS NOT NULL THEN
        SELECT repaymententryid INTO v_id FROM genericpartnerrepayments WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;
    v_prev := spgenericpartner_repaymentpreview(p_farmid, p_data);
    IF NOT (v_prev->>'ok')::boolean THEN
        RAISE EXCEPTION '%', v_prev->'errors'->>0 USING ERRCODE = 'P0001';
    END IF;
    v_lines := (SELECT jsonb_agg(jsonb_build_object('distributionEntryId', l->'distributionEntryId', 'amount', l->'amount')) FROM jsonb_array_elements(v_prev->'lines') l);
    v_notes := COALESCE(NULLIF(btrim(COALESCE(p_data->>'notes', '')), ''),
        (SELECT name FROM genericpartners WHERE genericpartnerid = v_partner) || ' — profit distribution repayment ('
        || (SELECT string_agg(COALESCE(l->>'distributionNumber', l->>'reference'), ', ') FROM jsonb_array_elements(v_prev->'lines') l) || ')');

    PERFORM set_config('generic.partner_repayment', 'on', TRUE);
    v_id := spgenericpartner_recordmovement(p_farmid, v_partner, 'DistributionRepayment', (v_prev->>'total')::numeric,
        NULLIF(p_data->>'cashAccountId', '')::int, COALESCE(NULLIF(p_data->>'date', '')::timestamp, fncompany_businessdate(p_farmid)::timestamp),
        p_data->>'paymentMethod', p_data->>'reference', v_notes, FALSE, NULL, p_by);

    -- the receipt follows the projects of what it repays
    SELECT jsonb_agg(jsonb_build_object('projectId', s->>'projectId', 'amount', s->>'amount', 'costClass', 'Financing'))
      INTO v_splits FROM jsonb_array_elements(v_prev->'scopes') s WHERE NULLIF(s->>'projectId', '') IS NOT NULL;
    IF v_splits IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farmid, 'OwnerEntry', v_id, jsonb_build_object('splits', v_splits), p_by);
    END IF;

    INSERT INTO genericpartnerrepayments (repaymententryid, farmid, genericpartnerid, kind, recoveryrequestid, reason, requestkey, createdby)
    VALUES (v_id, p_farmid, v_partner, v_prev->>'kind', NULLIF(p_data->>'recoveryRequestId', '')::int,
            NULLIF(btrim(COALESCE(p_data->>'reason', '')), ''), v_key, p_by);
    FOR x IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
        INSERT INTO genericpartnerrepaymentlines (farmid, repaymententryid, distributionentryid, amount)
        VALUES (p_farmid, v_id, (x->>'distributionEntryId')::int, (x->>'amount')::numeric);
    END LOOP;

    PERFORM spgenericpartner_approvemovement(p_farmid, v_id, NULL, p_by);
    PERFORM set_config('generic.partner_repayment', 'off', TRUE);

    PERFORM fngenericpartner_audit(p_farmid, 'RepaymentRecorded', 'Repayment', v_id, v_partner, NULL, NULL,
        v_prev - 'distributions', NULLIF(btrim(COALESCE(p_data->>'reason', '')), ''), p_by, 'OwnerEntry:' || v_id);
    RETURN v_id;
END $$;

-- ---- spgenericpartner_recordmovement (live body + 581: DistributionRepayment, only via recordrepayment) ----
CREATE OR REPLACE FUNCTION public.spgenericpartner_recordmovement(p_farmid text, p_partnerid integer, p_movement text, p_amount numeric, p_cashaccountid integer, p_entrydate timestamp without time zone, p_paymentmethod text, p_reference text, p_notes text, p_approve boolean, p_excessreason text, p_by text, p_distributionlineid integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$

DECLARE

    v_partner genericpartners;

    v_type text;

    v_id integer;

    v_date timestamp := COALESCE(p_entrydate, (now() at time zone 'utc'));

    v_cutoff date;

BEGIN

    PERFORM fngenericpartner_assertenabled(p_farmid);

    v_partner := fngenericpartner_require(p_farmid, p_partnerid);

    IF p_movement NOT IN ('Contribution', 'CapitalWithdrawal', 'ProfitDistribution', 'Drawing', 'Settlement', 'LoanToPartner', 'LoanRepayment', 'DistributionRepayment') THEN

        RAISE EXCEPTION 'Unknown partner movement %.', p_movement USING ERRCODE = 'P0001';

    END IF;

    IF v_partner.status = 'Exited' AND p_movement <> 'Settlement' THEN

        RAISE EXCEPTION '% has exited the partnership; only settlement payments can be recorded.', v_partner.name USING ERRCODE = 'P0001';

    END IF;

    IF COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'Amount must be greater than 0.' USING ERRCODE = 'P0001'; END IF;

    IF p_cashaccountid IS NULL THEN

        RAISE EXCEPTION 'Choose the cash account the money moves through.' USING ERRCODE = 'P0001';

    END IF;

    IF NOT EXISTS (SELECT 1 FROM genericcashaccounts WHERE genericcashaccountid = p_cashaccountid AND farmid = p_farmid) THEN

        RAISE EXCEPTION 'Cash account does not belong to this company.' USING ERRCODE = 'P0001';

    END IF;

    v_cutoff := fngenericpartner_cutoff(p_farmid, p_partnerid);

    IF v_cutoff IS NOT NULL AND v_date::date <= v_cutoff THEN

        RAISE EXCEPTION '%''s opening balance already covers everything up to %. Date this after the cutoff.',

            v_partner.name, to_char(v_cutoff, 'DD Mon YYYY') USING ERRCODE = 'P0001';

    END IF;



    IF p_movement IN ('LoanToPartner', 'LoanRepayment') AND current_setting('generic.partner_loan', TRUE) IS DISTINCT FROM 'on' THEN

        RAISE EXCEPTION 'Loans to partners are recorded on the Partner Loans tab.' USING ERRCODE = 'P0001';

    END IF;

    -- 581: a distribution repayment is recorded only through spgenericpartner_recordrepayment
    IF p_movement = 'DistributionRepayment' AND current_setting('generic.partner_repayment', TRUE) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Profit distribution repayments are recorded with Record Repayment on the Distributions tab.' USING ERRCODE = 'P0001';
    END IF;
    v_type := CASE WHEN p_movement IN ('Contribution', 'LoanRepayment', 'DistributionRepayment') THEN 'Contribution' ELSE 'Draw' END;

    INSERT INTO genericownercontributiondraws (farmid, entrydate, entrytype, amount, genericcashaccountid,

        paymentmethod, ownername, referenceno, notes, status, createdby, partnerid, partnermovement,

        distributionlineid, excessreason)

    VALUES (p_farmid, v_date, v_type, p_amount, p_cashaccountid, NULLIF(btrim(p_paymentmethod), ''),

        v_partner.name, NULLIF(btrim(p_reference), ''), NULLIF(btrim(p_notes), ''), 'Draft', p_by,

        p_partnerid, p_movement, p_distributionlineid, NULLIF(btrim(p_excessreason), ''))

    RETURNING genericownerentryid INTO v_id;



    PERFORM fngenericpartner_audit(p_farmid, 'MovementRecorded', 'Movement', v_id, p_partnerid, NULL, NULL,

        jsonb_build_object('movement', p_movement, 'amount', p_amount, 'date', v_date, 'cashAccountId', p_cashaccountid),

        NULL, p_by, 'OwnerEntry:' || v_id);



    IF COALESCE(p_approve, FALSE) THEN

        PERFORM spgenericpartner_approvemovement(p_farmid, v_id, p_excessreason, p_by);

    END IF;

    RETURN v_id;

END

$function$;

-- What reversing an Owner Money row would break (NULL = nothing).
CREATE OR REPLACE FUNCTION public.fngenericpartner_reverseblock(p_farmid text, p_entryid integer)
RETURNS text LANGUAGE sql STABLE AS $$
    WITH o AS (SELECT * FROM genericownercontributiondraws WHERE genericownerentryid = p_entryid AND farmid = p_farmid),
    touched AS (SELECT e.projectid FROM fngenericpartner_entries(p_farmid) e WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = p_entryid)
    SELECT CASE
        WHEN (SELECT partnermovement FROM o) IN ('ProfitDistribution', 'Drawing') AND EXISTS (
                SELECT 1 FROM genericpartnerrepaymentlines l JOIN genericownercontributiondraws r ON r.genericownerentryid = l.repaymententryid
                WHERE l.distributionentryid = p_entryid AND r.status = 'Posted')
            THEN 'Repayments have been recorded against this distribution. Reverse those repayments first.'
        WHEN (SELECT partnermovement FROM o) = 'DistributionRepayment' AND EXISTS (
                SELECT 1 FROM genericownercontributiondraws d, o
                WHERE d.farmid = p_farmid AND d.partnerid = o.partnerid AND d.status = 'Posted'
                  AND d.partnermovement = 'ProfitDistribution'
                  AND (d.approvedat, d.genericownerentryid) > (o.approvedat, o.genericownerentryid)
                  AND EXISTS (SELECT 1 FROM fngenericpartner_entries(p_farmid) e
                              WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = d.genericownerentryid
                                AND EXISTS (SELECT 1 FROM touched t WHERE t.projectid IS NOT DISTINCT FROM e.projectid)))
            THEN 'A profit distribution was paid after this repayment from the same scope, relying on the earnings it restored. Reverse that distribution first, or record a refund to the partner instead.'
        END;
$$;

-- ---- spgenericownerentry_reverse (live body + 581: partner guards) ----
CREATE OR REPLACE FUNCTION public.spgenericownerentry_reverse(p_farmid text, p_entryid integer, p_reason text DEFAULT NULL::text, p_reversedby text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_now     timestamp := (now() at time zone 'utc');
    v_status  text;
    v_type    text;
    v_amount  numeric(14,2);
    v_account integer;
    v_cashbal numeric(14,2);
    v_signed  numeric(14,2);
    v_partner integer;
    v_move    text;
    v_block   text;
BEGIN
    SELECT o.status, o.entrytype, o.amount, o.genericcashaccountid, o.partnerid, o.partnermovement
      INTO v_status, v_type, v_amount, v_account, v_partner, v_move
    FROM   genericownercontributiondraws o
    WHERE  o.genericownerentryid = p_entryid AND o.farmid = p_farmid
    FOR UPDATE;

    IF v_amount IS NULL THEN
        RAISE EXCEPTION 'Entry not found for this company.';
    END IF;
    IF COALESCE(v_status, '') <> 'Posted' THEN
        RAISE EXCEPTION 'Only a posted entry can be reversed (this one is %).%', v_status,
            CASE WHEN v_status = 'Draft' THEN ' A draft never moved money -- cancel it instead.' ELSE '' END;
    END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN
        RAISE EXCEPTION 'A reason is required to reverse an entry.';
    END IF;
    -- 581: a distribution with repayments, or a repayment a later payout relies on
    IF v_partner IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericpartner_money:' || p_farmid || ':' || v_partner));
        v_block := fngenericpartner_reverseblock(p_farmid, p_entryid);
        IF v_block IS NOT NULL THEN RAISE EXCEPTION '%', v_block USING ERRCODE = 'P0001'; END IF;
    END IF;

    v_signed := CASE WHEN v_type = 'Contribution' THEN -v_amount ELSE v_amount END;

    IF v_account IS NOT NULL THEN
        SELECT COALESCE(currentbalance, 0) INTO v_cashbal
        FROM   genericcashaccounts
        WHERE  genericcashaccountid = v_account AND farmid = p_farmid;

        INSERT INTO genericcashtransactions
            (farmid, genericcashaccountid, transactiondate, transactiontype,
             sourcetype, sourceid, amount, balanceaftertransaction, description,
             createdby, approvedby, approvedat)
        VALUES
            (p_farmid, v_account, v_now,
             CASE WHEN v_type = 'Contribution' THEN 'CashOut' ELSE 'CashIn' END,
             'GenericOwner' || v_type, p_entryid, v_signed, v_cashbal + v_signed,
             CASE WHEN v_move = 'DistributionRepayment' THEN 'Reversal of profit distribution repayment #' || p_entryid::text
                  ELSE 'Reversal of owner ' || lower(v_type) || ' #' || p_entryid::text END,
             p_reversedby, p_reversedby, v_now);

        UPDATE genericcashaccounts
        SET    currentbalance = v_cashbal + v_signed, updatedat = v_now
        WHERE  genericcashaccountid = v_account AND farmid = p_farmid;
    END IF;

    UPDATE genericownercontributiondraws
    SET    status = 'Reversed', reversedby = p_reversedby, reversedat = v_now,
           reversalreason = p_reason
    WHERE  genericownerentryid = p_entryid AND farmid = p_farmid;

    IF v_partner IS NOT NULL THEN
        PERFORM fngenericpartner_audit(p_farmid, CASE WHEN v_move = 'DistributionRepayment' THEN 'RepaymentReversed' ELSE 'MovementReversed' END,
            CASE WHEN v_move = 'DistributionRepayment' THEN 'Repayment' ELSE 'Movement' END, p_entryid, v_partner, NULL,
            jsonb_build_object('status', 'Posted', 'movement', v_move, 'amount', v_amount),
            jsonb_build_object('status', 'Reversed'), p_reason, p_reversedby, 'OwnerEntry:' || p_entryid);
    END IF;

    RETURN p_entryid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_reverserepayment(p_farmid text, p_entryid integer, p_reason text, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF NOT EXISTS (SELECT 1 FROM genericpartnerrepayments WHERE repaymententryid = p_entryid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That repayment was not found in this company.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericownercontributiondraws WHERE genericownerentryid = p_entryid AND status = 'Reversed') THEN
        RAISE EXCEPTION 'This repayment has already been reversed.' USING ERRCODE = 'P0001';
    END IF;
    RETURN spgenericownerentry_reverse(p_farmid, p_entryid, p_reason, p_by);
END $$;

-- ------------------------------------------------------------------- read ---
CREATE OR REPLACE FUNCTION public.spgenericpartner_repayments(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_partnerid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'entryId', r.repaymententryid, 'date', o.entrydate::date, 'partnerId', r.genericpartnerid, 'partnerName', p.name,
        'partnerCode', p.partnercode, 'amount', o.amount, 'kind', r.kind, 'reason', r.reason,
        'reference', o.referenceno, 'paymentMethod', o.paymentmethod, 'notes', o.notes,
        'cashAccountId', o.genericcashaccountid, 'cashAccount', ca.accountname,
        'status', o.status, 'recordedBy', o.createdby, 'recordedAt', o.createdat,
        'reversedBy', o.reversedby, 'reversedAt', o.reversedat, 'reversalReason', o.reversalreason,
        'requestId', r.recoveryrequestid, 'requestNumber', q.requestnumber,
        'reversalBlock', CASE WHEN o.status = 'Posted' THEN fngenericpartner_reverseblock(p_farmid, r.repaymententryid) END,
        'lines', (SELECT jsonb_agg(jsonb_build_object('distributionEntryId', l.distributionentryid, 'amount', l.amount,
                         'reference', COALESCE(NULLIF(d.referenceno, ''), 'OM-' || d.genericownerentryid), 'date', d.entrydate::date,
                         'originalAmount', d.amount) ORDER BY d.entrydate)
                  FROM genericpartnerrepaymentlines l JOIN genericownercontributiondraws d ON d.genericownerentryid = l.distributionentryid
                  WHERE l.repaymententryid = r.repaymententryid),
        'scopes', (SELECT jsonb_agg(jsonb_build_object('projectId', e.projectid, 'label', fngenericpartner_scopelabel(e.projectid), 'amount', e.amount)
                          ORDER BY e.projectid NULLS FIRST)
                   FROM fngenericpartner_entries(p_farmid) e WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = r.repaymententryid))
        ORDER BY o.entrydate DESC, r.repaymententryid DESC), '[]'::jsonb)
    FROM genericpartnerrepayments r
    JOIN genericownercontributiondraws o ON o.genericownerentryid = r.repaymententryid
    JOIN genericpartners p ON p.genericpartnerid = r.genericpartnerid
    LEFT JOIN genericcashaccounts ca ON ca.genericcashaccountid = o.genericcashaccountid
    LEFT JOIN genericpartnerrecoveryrequests q ON q.genericpartnerrecoveryrequestid = r.recoveryrequestid
    WHERE r.farmid = p_farmid AND o.status IN ('Posted', 'Reversed')
      AND (p_partnerid IS NULL OR r.genericpartnerid = p_partnerid)
      AND (COALESCE(p_scope, 'all') = 'all' OR EXISTS (
            SELECT 1 FROM genericpartnerrepaymentlines l
            JOIN LATERAL (SELECT e.projectid FROM fngenericpartner_entries(p_farmid) e
                          WHERE e.sourcetype = 'OwnerEntry' AND e.sourceid = l.distributionentryid) e ON TRUE
            WHERE l.repaymententryid = r.repaymententryid AND fngenericpartner_inscope(p_scope, p_projectid, e.projectid)));
$$;

-- Every distribution a partner received (or all partners), with repayments,
-- requests and offsets that concern it: the Distribution details view.
CREATE OR REPLACE FUNCTION public.spgenericpartner_distributionhistory(p_farmid text, p_partnerid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'date') DESC, (x->>'entryId')::int DESC), '[]'::jsonb)
    FROM (
        SELECT jsonb_build_object(
            'entryId', d.entryid, 'date', d.day, 'partnerId', p.genericpartnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
            'movement', d.movement, 'amount', d.amount, 'repaid', d.repaid, 'remaining', d.remaining,
            'reference', d.reference, 'distributionNumber', d.distributionnumber, 'classification', d.classification,
            'scopes', d.scopes,
            'cashAccount', (SELECT ca.accountname FROM genericownercontributiondraws o JOIN genericcashaccounts ca ON ca.genericcashaccountid = o.genericcashaccountid
                            WHERE o.genericownerentryid = d.entryid),
            'approvedBy', (SELECT approvedby FROM genericownercontributiondraws WHERE genericownerentryid = d.entryid),
            'repayments', COALESCE((SELECT jsonb_agg(jsonb_build_object('entryId', l.repaymententryid, 'amount', l.amount,
                              'date', r.entrydate::date, 'status', r.status, 'reference', r.referenceno) ORDER BY r.entrydate)
                            FROM genericpartnerrepaymentlines l JOIN genericownercontributiondraws r ON r.genericownerentryid = l.repaymententryid
                            WHERE l.distributionentryid = d.entryid), '[]'::jsonb),
            'requests', COALESCE((SELECT jsonb_agg(jsonb_build_object('requestId', q.genericpartnerrecoveryrequestid, 'number', q.requestnumber,
                              'status', q.status, 'amount', q.amount))
                            FROM genericpartnerrecoveryrequests q
                            WHERE q.farmid = p_farmid AND q.distributions @> to_jsonb(ARRAY[d.entryid])), '[]'::jsonb)) AS x
        FROM genericpartners p
        CROSS JOIN LATERAL fngenericpartner_distentries(p_farmid, p.genericpartnerid) d
        WHERE p.farmid = p_farmid AND (p_partnerid IS NULL OR p.genericpartnerid = p_partnerid)
    ) z;
$$;

COMMIT;
