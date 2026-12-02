-- =============================================================================
-- 548_Gyimah_GenericPartnerDistributionsLoans.postgres.sql
--
-- Partnership & Capital, part 4 of 5 (needs 545-547).
--
-- 1. DISTRIBUTIONS. Allocation decides what belongs to each partner; a
--    distribution pays some of it. Draft -> Approved (declared, awaiting
--    payment, no cash) -> paid line by line. Paying a line records ONE Owner
--    Money row (Draw / ProfitDistribution) per partner through
--    spgenericpartner_recordmovement + approve, so cash, Cash Flow, Financial
--    Activity and the partner account move once, from that row. A line above
--    the partner's undistributed profit needs a reason (approve permission)
--    and leaves a visible negative "drawn ahead" balance -- no receivable is
--    created. Liquidity (cash vs receivables, payables, pending payouts) is
--    shown before approval: profit is not the same as cash.
-- 2. PARTNER LOANS, both directions.
--    From a partner: the existing Loans module (Draft/Approve, repayments,
--    interest, cash, projects) plus "PartnerId" on "GenericLoans". Never in
--    capital or profit shares.
--    To a partner: genericpartnerloans register. Paying it out / receiving
--    repayments are Owner Money rows (LoanToPartner / LoanRepayment), so the
--    cash reaches Cash Flow (financing) without touching the Cash Flow SQL;
--    the partner's Loan account is kept apart from capital (546).
-- 3. PROJECT FORECAST: estimated, never posted.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Distributions
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartnerdistributions (
    genericpartnerdistributionid serial PRIMARY KEY,
    farmid                     text      NOT NULL,
    distributionnumber         text      NOT NULL,                    -- DIS-0001
    genericpartnerallocationid integer   NULL REFERENCES genericpartnerallocations (genericpartnerallocationid),
    genericprojectid           integer   NULL REFERENCES genericprojects (genericprojectid),
    paydate                    date      NOT NULL,
    genericcashaccountid       integer   NOT NULL,
    paymentmethod              text      NULL,
    reference                  text      NULL,
    notes                      text      NULL,
    status                     text      NOT NULL DEFAULT 'Draft'
                                         CHECK (status IN ('Draft', 'Approved', 'PartPaid', 'Paid', 'Cancelled')),
    requestkey                 text      NULL,
    createdby                  text      NULL,
    createdat                  timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    approvedby                 text      NULL,
    approvedat                 timestamp NULL,
    cancelledby                text      NULL,
    cancelledat                timestamp NULL,
    cancelreason               text      NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerdistributions_number ON genericpartnerdistributions (farmid, lower(distributionnumber));
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerdistributions_request ON genericpartnerdistributions (farmid, requestkey) WHERE requestkey IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericpartnerdistributionlines (
    genericpartnerdistributionlineid serial PRIMARY KEY,
    farmid                       text          NOT NULL,
    genericpartnerdistributionid integer       NOT NULL REFERENCES genericpartnerdistributions (genericpartnerdistributionid),
    genericpartnerid             integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    amount                       numeric(18,2) NOT NULL CHECK (amount > 0),
    excessreason                 text          NULL,
    ownerentryid                 integer       NULL,          -- the payment (Owner Money row)
    status                       text          NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Paid', 'Cancelled')),
    UNIQUE (genericpartnerdistributionid, genericpartnerid)
);

CREATE OR REPLACE FUNCTION public.fngenericpartner_distributionnumber(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartnerdistribution_number:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(distributionnumber FROM '^DIS-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartnerdistributions WHERE farmid = p_farmid;
    RETURN 'DIS-' || lpad(v_n::text, 4, '0');
END
$f$;

-- Liquidity snapshot for the distribution screen.
CREATE OR REPLACE FUNCTION public.spgenericpartner_liquidity(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'cash', COALESCE((SELECT sum(currentbalance) FROM genericcashaccounts WHERE farmid = p_farmid AND isactive), 0),
        'accounts', COALESCE((SELECT jsonb_agg(jsonb_build_object('cashAccountId', genericcashaccountid, 'name', accountname,
                        'balance', currentbalance, 'allowNegative', allownegativebalance) ORDER BY accountname)
                     FROM genericcashaccounts WHERE farmid = p_farmid AND isactive), '[]'::jsonb),
        'receivables', COALESCE((SELECT totalbalance FROM spgenericcustomerbalancesummary(p_farmid)), 0),
        'payables', COALESCE((SELECT sum(balance) FROM fngenericpayables(p_farmid) WHERE balance > 0), 0),
        'payrollDue', COALESCE((SELECT sum(totalnetpay) FROM genericpayrollruns
                                WHERE farmid = p_farmid AND status IN ('Draft', 'Approved') AND NOT COALESCE(isdeleted, FALSE)), 0),
        'undistributedProfit', COALESCE((SELECT sum(GREATEST(currentbalance, 0)) FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL)), 0),
        'approvedUnpaid', COALESCE((SELECT sum(l.amount) FROM genericpartnerdistributionlines l
                                    JOIN genericpartnerdistributions d USING (genericpartnerdistributionid)
                                    WHERE d.farmid = p_farmid AND d.status IN ('Approved', 'PartPaid') AND l.status = 'Pending'), 0),
        'draftPartnerPayments', COALESCE((SELECT sum(amount) FROM genericownercontributiondraws
                                          WHERE farmid = p_farmid AND partnerid IS NOT NULL AND status = 'Draft' AND entrytype = 'Draw'), 0));
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_distribution(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'distributionId', d.genericpartnerdistributionid, 'distributionNumber', d.distributionnumber,
        'allocationId', d.genericpartnerallocationid,
        'allocationNumber', (SELECT allocationnumber FROM genericpartnerallocations WHERE genericpartnerallocationid = d.genericpartnerallocationid),
        'projectId', d.genericprojectid,
        'projectLabel', (SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = d.genericprojectid),
        'payDate', d.paydate, 'cashAccountId', d.genericcashaccountid,
        'cashAccount', (SELECT accountname FROM genericcashaccounts WHERE genericcashaccountid = d.genericcashaccountid),
        'paymentMethod', d.paymentmethod, 'reference', d.reference, 'notes', d.notes, 'status', d.status,
        'createdBy', d.createdby, 'createdAt', d.createdat, 'approvedBy', d.approvedby, 'approvedAt', d.approvedat,
        'cancelledBy', d.cancelledby, 'cancelledAt', d.cancelledat, 'cancelReason', d.cancelreason,
        'total', (SELECT COALESCE(sum(amount), 0) FROM genericpartnerdistributionlines WHERE genericpartnerdistributionid = d.genericpartnerdistributionid AND status <> 'Cancelled'),
        'paid', (SELECT COALESCE(sum(l.amount), 0) FROM genericpartnerdistributionlines l JOIN genericownercontributiondraws o ON o.genericownerentryid = l.ownerentryid
                 WHERE l.genericpartnerdistributionid = d.genericpartnerdistributionid AND o.status = 'Posted'),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'lineId', l.genericpartnerdistributionlineid, 'partnerId', l.genericpartnerid, 'partnerName', p.name,
                    'partnerCode', p.partnercode, 'amount', l.amount, 'excessReason', l.excessreason,
                    'ownerEntryId', l.ownerentryid,
                    -- Paid follows the payment row: reversing the payment re-opens the line.
                    'status', CASE WHEN l.status = 'Cancelled' THEN 'Cancelled'
                                   WHEN o.status = 'Posted' THEN 'Paid'
                                   WHEN o.status = 'Reversed' THEN 'PaymentReversed' ELSE 'Pending' END)
                    ORDER BY p.partnercode)
                FROM genericpartnerdistributionlines l JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
                LEFT JOIN genericownercontributiondraws o ON o.genericownerentryid = l.ownerentryid
                WHERE l.genericpartnerdistributionid = d.genericpartnerdistributionid), '[]'::jsonb))
    FROM genericpartnerdistributions d WHERE d.genericpartnerdistributionid = p_id AND d.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_distributions(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(spgenericpartner_distribution(p_farmid, d.genericpartnerdistributionid)
                    ORDER BY d.paydate DESC, d.genericpartnerdistributionid DESC), '[]'::jsonb)
    FROM genericpartnerdistributions d
    WHERE d.farmid = p_farmid AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, d.genericprojectid);
$f$;

-- Draft. p_data: {allocationId, projectId, payDate, cashAccountId, paymentMethod,
-- reference, notes, requestKey, lines:[{partnerId, amount, excessReason}]}
CREATE OR REPLACE FUNCTION public.spgenericpartner_createdistribution(p_farmid text, p_data jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_id integer; v_l jsonb;
    v_key text := NULLIF(btrim(p_data->>'requestKey'), '');
    v_alloc integer := NULLIF(p_data->>'allocationId', '')::int;
    v_project integer := NULLIF(p_data->>'projectId', '')::int;
    v_acct integer := NULLIF(p_data->>'cashAccountId', '')::int;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF v_key IS NOT NULL THEN
        SELECT genericpartnerdistributionid INTO v_id FROM genericpartnerdistributions WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;
    IF v_acct IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts WHERE genericcashaccountid = v_acct AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the cash account to pay from.' USING ERRCODE = 'P0001';
    END IF;
    IF v_alloc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericpartnerallocations WHERE genericpartnerallocationid = v_alloc
                                           AND farmid = p_farmid AND status = 'Approved') THEN
        RAISE EXCEPTION 'Distributions can only be linked to an approved allocation.' USING ERRCODE = 'P0001';
    END IF;
    IF v_project IS NOT NULL THEN PERFORM fngenericproject_require(p_farmid, v_project); END IF;
    IF jsonb_array_length(COALESCE(p_data->'lines', '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Add at least one partner to pay.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartnerdistributions (farmid, distributionnumber, genericpartnerallocationid, genericprojectid, paydate,
        genericcashaccountid, paymentmethod, reference, notes, requestkey, createdby)
    VALUES (p_farmid, fngenericpartner_distributionnumber(p_farmid), v_alloc, v_project,
        COALESCE(NULLIF(p_data->>'payDate', '')::date, (now() at time zone 'utc')::date), v_acct,
        NULLIF(btrim(p_data->>'paymentMethod'), ''), NULLIF(btrim(p_data->>'reference'), ''), NULLIF(btrim(p_data->>'notes'), ''), v_key, p_by)
    RETURNING genericpartnerdistributionid INTO v_id;
    FOR v_l IN SELECT * FROM jsonb_array_elements(p_data->'lines') LOOP
        CONTINUE WHEN COALESCE(NULLIF(v_l->>'amount', '')::numeric, 0) = 0;
        PERFORM fngenericpartner_require(p_farmid, (v_l->>'partnerId')::int);
        IF (v_l->>'amount')::numeric < 0 THEN RAISE EXCEPTION 'Amounts must be positive.' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO genericpartnerdistributionlines (farmid, genericpartnerdistributionid, genericpartnerid, amount, excessreason)
        VALUES (p_farmid, v_id, (v_l->>'partnerId')::int, (v_l->>'amount')::numeric, NULLIF(btrim(v_l->>'excessReason'), ''))
        ON CONFLICT (genericpartnerdistributionid, genericpartnerid) DO NOTHING;
        IF NOT FOUND THEN RAISE EXCEPTION 'A partner appears twice in the distribution.' USING ERRCODE = 'P0001'; END IF;
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM genericpartnerdistributionlines WHERE genericpartnerdistributionid = v_id) THEN
        RAISE EXCEPTION 'Enter an amount for at least one partner.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionDrafted', 'Distribution', v_id, NULL, v_project, NULL,
        spgenericpartner_distribution(p_farmid, v_id), NULL, p_by);
    RETURN v_id;
END
$f$;

-- Per-line check against undistributed profit (and other drafts/approved
-- unpaid lines for the same partner).
CREATE OR REPLACE FUNCTION public.spgenericpartner_distributioncheck(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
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
            'excess', GREATEST(l.amount + COALESCE(o.amt, 0) - GREATEST(COALESCE(pos.currentbalance, 0), 0), 0),
            'excessReason', l.excessreason) ORDER BY p.partnercode)
            FROM genericpartnerdistributionlines l JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
            LEFT JOIN pos ON pos.partnerid = l.genericpartnerid LEFT JOIN other o ON o.genericpartnerid = l.genericpartnerid
            WHERE l.genericpartnerdistributionid = p_id AND l.status = 'Pending'), '[]'::jsonb));
$f$;

-- Declare (approve). Lines above entitlement need an excess reason.
CREATE OR REPLACE FUNCTION public.spgenericpartner_approvedistribution(p_farmid text, p_id integer, p_excessreasons jsonb, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d genericpartnerdistributions; v_chk jsonb; v_l jsonb; v_reason text;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO d FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Distribution not found.' USING ERRCODE = 'P0001'; END IF;
    IF d.status IN ('Approved', 'PartPaid', 'Paid') THEN RETURN; END IF;
    IF d.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft distribution can be approved.' USING ERRCODE = 'P0001'; END IF;
    v_chk := spgenericpartner_distributioncheck(p_farmid, p_id);
    FOR v_l IN SELECT * FROM jsonb_array_elements(v_chk->'lines') LOOP
        IF (v_l->>'excess')::numeric > 0 THEN
            v_reason := COALESCE(NULLIF(btrim(p_excessreasons->>(v_l->>'partnerId')), ''), NULLIF(btrim(v_l->>'excessReason'), ''));
            IF v_reason IS NULL THEN
                RAISE EXCEPTION '% would be paid % more than their undistributed profit. Give a reason to approve paying ahead of entitlement.',
                    v_l->>'partnerName', to_char((v_l->>'excess')::numeric, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
            END IF;
            UPDATE genericpartnerdistributionlines SET excessreason = v_reason WHERE genericpartnerdistributionlineid = (v_l->>'lineId')::int;
        END IF;
    END LOOP;
    UPDATE genericpartnerdistributions SET status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc')
    WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionApproved', 'Distribution', p_id, NULL, d.genericprojectid,
        jsonb_build_object('status', 'Draft'), jsonb_build_object('status', 'Approved', 'check', v_chk - 'liquidity'), NULL, p_by);
END
$f$;

-- Pay approved lines (all pending, or just p_lineids). One Owner Money row
-- per partner; a project distribution tags each payment to that project.
CREATE OR REPLACE FUNCTION public.spgenericpartner_paydistribution(p_farmid text, p_id integer, p_lineids integer[], p_paydate date, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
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
        v_entry := spgenericpartner_recordmovement(p_farmid, l.genericpartnerid, 'ProfitDistribution', l.amount,
            d.genericcashaccountid, COALESCE(p_paydate, d.paydate)::timestamp, d.paymentmethod, d.reference,
            'Profit distribution ' || d.distributionnumber, TRUE, COALESCE(l.excessreason, 'Approved on ' || d.distributionnumber),
            p_by, l.genericpartnerdistributionlineid);
        IF d.genericprojectid IS NOT NULL THEN
            PERFORM spgenericproject_attach(p_farmid, 'OwnerEntry', v_entry,
                jsonb_build_object('projectId', d.genericprojectid, 'costClass', 'Financing'), p_by);
        END IF;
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
$f$;

-- Cancel a draft, or the unpaid lines of an approved one.
CREATE OR REPLACE FUNCTION public.spgenericpartner_canceldistribution(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE d genericpartnerdistributions; v_paid integer;
BEGIN
    SELECT * INTO d FROM genericpartnerdistributions WHERE genericpartnerdistributionid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Distribution not found.' USING ERRCODE = 'P0001'; END IF;
    IF d.status IN ('Paid', 'Cancelled') THEN RAISE EXCEPTION 'This distribution is already %.', lower(d.status) USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericpartnerdistributionlines x SET status = 'Cancelled'
    WHERE x.genericpartnerdistributionid = p_id
      AND NOT EXISTS (SELECT 1 FROM genericownercontributiondraws o WHERE o.genericownerentryid = x.ownerentryid AND o.status = 'Posted');
    SELECT count(*) INTO v_paid FROM genericpartnerdistributionlines WHERE genericpartnerdistributionid = p_id AND status <> 'Cancelled';
    UPDATE genericpartnerdistributions SET status = CASE WHEN v_paid = 0 THEN 'Cancelled' ELSE 'Paid' END,
        cancelledby = p_by, cancelledat = (now() at time zone 'utc'), cancelreason = p_reason
    WHERE genericpartnerdistributionid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'DistributionCancelled', 'Distribution', p_id, NULL, d.genericprojectid,
        jsonb_build_object('status', d.status), jsonb_build_object('paidLinesKept', v_paid), p_reason, p_by);
END
$f$;

-- ---------------------------------------------------------------------------
-- 2. Partner loans
-- ---------------------------------------------------------------------------
-- 2a. Borrowed from a partner: the Loans module + "PartnerId".
ALTER TABLE "GenericLoans" ADD COLUMN IF NOT EXISTS "PartnerId" integer NULL REFERENCES genericpartners (genericpartnerid);
CREATE INDEX IF NOT EXISTS ix_genericloans_partner ON "GenericLoans" ("FarmId", "PartnerId") WHERE "PartnerId" IS NOT NULL;

CREATE OR REPLACE FUNCTION public.spgenericpartner_setloanpartner(p_farmid text, p_loanid integer, p_partnerid integer, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_old integer; v_partner genericpartners;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT "PartnerId" INTO v_old FROM "GenericLoans" WHERE "GenericLoanId" = p_loanid AND "FarmId" = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Loan not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_partnerid IS NOT NULL THEN v_partner := fngenericpartner_require(p_farmid, p_partnerid); END IF;
    IF v_old IS NOT DISTINCT FROM p_partnerid THEN RETURN p_loanid; END IF;
    UPDATE "GenericLoans" SET "PartnerId" = p_partnerid,
        "LenderName" = COALESCE(v_partner.name, "LenderName"),
        "LenderType" = CASE WHEN p_partnerid IS NOT NULL THEN 'Partner' ELSE "LenderType" END
    WHERE "GenericLoanId" = p_loanid AND "FarmId" = p_farmid;
    PERFORM fngenericpartner_audit(p_farmid, 'LoanLenderLinked', 'Loan', p_loanid, COALESCE(p_partnerid, v_old), NULL,
        jsonb_build_object('partnerId', v_old), jsonb_build_object('partnerId', p_partnerid), NULL, p_by, 'Loan:' || p_loanid);
    RETURN p_loanid;
END
$f$;

-- 2b. Lent to a partner.
CREATE TABLE IF NOT EXISTS genericpartnerloans (
    genericpartnerloanid serial PRIMARY KEY,
    farmid             text          NOT NULL,
    loannumber         text          NOT NULL,                  -- PLN-0001
    genericpartnerid   integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    genericprojectid   integer       NULL REFERENCES genericprojects (genericprojectid),
    principal          numeric(18,2) NOT NULL CHECK (principal > 0),
    interestrate       numeric(8,4)  NULL CHECK (interestrate IS NULL OR interestrate >= 0),
    interestterms      text          NULL,
    repaymentterms     text          NULL,
    loandate           date          NOT NULL,
    duedate            date          NULL,
    genericcashaccountid integer     NOT NULL,
    paymentmethod      text          NULL,
    reference          text          NULL,
    notes              text          NULL,
    disbursemententryid integer      NULL,                      -- Owner Money row that paid it out
    status             text          NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Active', 'Repaid', 'Cancelled', 'Reversed')),
    createdby          text          NULL,
    createdat          timestamp     NOT NULL DEFAULT (now() at time zone 'utc'),
    approvedby         text          NULL,
    approvedat         timestamp     NULL,
    cancelledby        text          NULL,
    cancelledat        timestamp     NULL,
    cancelreason       text          NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerloans_number ON genericpartnerloans (farmid, lower(loannumber));

CREATE OR REPLACE FUNCTION public.fngenericpartner_loannumber(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartnerloan_number:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(loannumber FROM '^PLN-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartnerloans WHERE farmid = p_farmid;
    RETURN 'PLN-' || lpad(v_n::text, 4, '0');
END
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_loanoutstanding(p_farmid text, p_loanid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(sum(CASE WHEN partnermovement = 'LoanToPartner' THEN amount ELSE -amount END), 0)
    FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND partnerloanid = p_loanid AND status = 'Posted';
$f$;

-- p_data: {partnerId, projectId, principal, interestRate, interestTerms, repaymentTerms,
--          loanDate, dueDate, cashAccountId, paymentMethod, reference, notes}
CREATE OR REPLACE FUNCTION public.spgenericpartner_createloan(p_farmid text, p_data jsonb, p_approve boolean, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_partner integer := (p_data->>'partnerId')::int; v_project integer := NULLIF(p_data->>'projectId', '')::int;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM fngenericpartner_require(p_farmid, v_partner);
    IF v_project IS NOT NULL THEN PERFORM fngenericproject_require(p_farmid, v_project); END IF;
    IF COALESCE(NULLIF(p_data->>'principal', '')::numeric, 0) <= 0 THEN RAISE EXCEPTION 'Enter the amount lent.' USING ERRCODE = 'P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericcashaccounts WHERE genericcashaccountid = NULLIF(p_data->>'cashAccountId', '')::int AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the cash account the loan is paid from.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartnerloans (farmid, loannumber, genericpartnerid, genericprojectid, principal, interestrate, interestterms,
        repaymentterms, loandate, duedate, genericcashaccountid, paymentmethod, reference, notes, createdby)
    VALUES (p_farmid, fngenericpartner_loannumber(p_farmid), v_partner, v_project, (p_data->>'principal')::numeric,
        NULLIF(p_data->>'interestRate', '')::numeric, NULLIF(btrim(p_data->>'interestTerms'), ''), NULLIF(btrim(p_data->>'repaymentTerms'), ''),
        COALESCE(NULLIF(p_data->>'loanDate', '')::date, (now() at time zone 'utc')::date), NULLIF(p_data->>'dueDate', '')::date,
        (p_data->>'cashAccountId')::int, NULLIF(btrim(p_data->>'paymentMethod'), ''), NULLIF(btrim(p_data->>'reference'), ''),
        NULLIF(btrim(p_data->>'notes'), ''), p_by)
    RETURNING genericpartnerloanid INTO v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'PartnerLoanDrafted', 'PartnerLoan', v_id, v_partner, v_project, NULL, p_data, NULL, p_by);
    IF COALESCE(p_approve, FALSE) THEN PERFORM spgenericpartner_approveloan(p_farmid, v_id, p_by); END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_approveloan(p_farmid text, p_loanid integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE l genericpartnerloans; v_entry integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO l FROM genericpartnerloans WHERE genericpartnerloanid = p_loanid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Partner loan not found.' USING ERRCODE = 'P0001'; END IF;
    IF l.status = 'Active' THEN RETURN; END IF;
    IF l.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft loan can be approved.' USING ERRCODE = 'P0001'; END IF;
    PERFORM set_config('generic.partner_loan', 'on', TRUE);
    v_entry := spgenericpartner_recordmovement(p_farmid, l.genericpartnerid, 'LoanToPartner', l.principal, l.genericcashaccountid,
        l.loandate::timestamp, l.paymentmethod, COALESCE(l.reference, l.loannumber), 'Loan ' || l.loannumber || ' to partner', FALSE, NULL, p_by);
    UPDATE genericownercontributiondraws SET partnerloanid = p_loanid WHERE genericownerentryid = v_entry;
    PERFORM spgenericpartner_approvemovement(p_farmid, v_entry, NULL, p_by);
    PERFORM set_config('generic.partner_loan', 'off', TRUE);
    IF l.genericprojectid IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farmid, 'OwnerEntry', v_entry, jsonb_build_object('projectId', l.genericprojectid, 'costClass', 'Financing'), p_by);
    END IF;
    UPDATE genericpartnerloans SET status = 'Active', disbursemententryid = v_entry, approvedby = p_by, approvedat = (now() at time zone 'utc')
    WHERE genericpartnerloanid = p_loanid;
    PERFORM fngenericpartner_audit(p_farmid, 'PartnerLoanApproved', 'PartnerLoan', p_loanid, l.genericpartnerid, l.genericprojectid,
        jsonb_build_object('status', 'Draft'), jsonb_build_object('status', 'Active', 'paidOut', l.principal), NULL, p_by, 'OwnerEntry:' || v_entry);
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_repayloan(
    p_farmid text, p_loanid integer, p_amount numeric, p_cashaccountid integer, p_date date,
    p_paymentmethod text, p_reference text, p_notes text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE l genericpartnerloans; v_out numeric; v_entry integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO l FROM genericpartnerloans WHERE genericpartnerloanid = p_loanid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Partner loan not found.' USING ERRCODE = 'P0001'; END IF;
    IF l.status <> 'Active' THEN RAISE EXCEPTION 'Repayments can be recorded only on an active loan.' USING ERRCODE = 'P0001'; END IF;
    v_out := fngenericpartner_loanoutstanding(p_farmid, p_loanid);
    IF COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'Enter the amount repaid.' USING ERRCODE = 'P0001'; END IF;
    IF p_amount > v_out THEN
        RAISE EXCEPTION 'Only % is outstanding on this loan. Record interest received as income, not as a repayment.',
            to_char(v_out, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    PERFORM set_config('generic.partner_loan', 'on', TRUE);
    v_entry := spgenericpartner_recordmovement(p_farmid, l.genericpartnerid, 'LoanRepayment', p_amount,
        COALESCE(p_cashaccountid, l.genericcashaccountid), COALESCE(p_date, (now() at time zone 'utc')::date)::timestamp,
        p_paymentmethod, p_reference, COALESCE(NULLIF(btrim(p_notes), ''), 'Repayment of ' || l.loannumber), FALSE, NULL, p_by);
    UPDATE genericownercontributiondraws SET partnerloanid = p_loanid WHERE genericownerentryid = v_entry;
    PERFORM spgenericpartner_approvemovement(p_farmid, v_entry, NULL, p_by);
    PERFORM set_config('generic.partner_loan', 'off', TRUE);
    IF l.genericprojectid IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farmid, 'OwnerEntry', v_entry, jsonb_build_object('projectId', l.genericprojectid, 'costClass', 'Financing'), p_by);
    END IF;
    IF fngenericpartner_loanoutstanding(p_farmid, p_loanid) = 0 THEN
        UPDATE genericpartnerloans SET status = 'Repaid' WHERE genericpartnerloanid = p_loanid;
    END IF;
    PERFORM fngenericpartner_audit(p_farmid, 'PartnerLoanRepaid', 'PartnerLoan', p_loanid, l.genericpartnerid, l.genericprojectid,
        jsonb_build_object('outstanding', v_out), jsonb_build_object('repaid', p_amount, 'outstanding', v_out - p_amount), p_notes, p_by, 'OwnerEntry:' || v_entry);
    RETURN v_entry;
END
$f$;

-- Draft -> Cancelled. An approved loan is reversed only while nothing has
-- been repaid (reverse repayments on Owner Money first): its payout row is
-- reversed through spgenericownerentry_reverse, so the cash comes back once.
CREATE OR REPLACE FUNCTION public.spgenericpartner_cancelloan(p_farmid text, p_loanid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE l genericpartnerloans;
BEGIN
    SELECT * INTO l FROM genericpartnerloans WHERE genericpartnerloanid = p_loanid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Partner loan not found.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001'; END IF;
    IF l.status = 'Draft' THEN
        UPDATE genericpartnerloans SET status = 'Cancelled', cancelledby = p_by, cancelledat = (now() at time zone 'utc'), cancelreason = p_reason
        WHERE genericpartnerloanid = p_loanid;
    ELSIF l.status = 'Active' THEN
        IF EXISTS (SELECT 1 FROM genericownercontributiondraws WHERE farmid = p_farmid AND partnerloanid = p_loanid
                   AND partnermovement = 'LoanRepayment' AND status = 'Posted') THEN
            RAISE EXCEPTION 'This loan has repayments. Reverse them first.' USING ERRCODE = 'P0001';
        END IF;
        PERFORM spgenericownerentry_reverse(p_farmid, l.disbursemententryid, 'Loan ' || l.loannumber || ' reversed: ' || p_reason, p_by);
        UPDATE genericpartnerloans SET status = 'Reversed', cancelledby = p_by, cancelledat = (now() at time zone 'utc'), cancelreason = p_reason
        WHERE genericpartnerloanid = p_loanid;
    ELSE
        RAISE EXCEPTION 'This loan is already %.', lower(l.status) USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericpartner_audit(p_farmid, 'PartnerLoanCancelled', 'PartnerLoan', p_loanid, l.genericpartnerid, l.genericprojectid,
        jsonb_build_object('status', l.status), NULL, p_reason, p_by);
END
$f$;

-- Balances per partner, both directions.
CREATE OR REPLACE FUNCTION public.fngenericpartner_loanbalances(p_farmid text)
 RETURNS TABLE(partnerid integer, owedtopartner numeric, owedbypartner numeric)
 LANGUAGE sql STABLE AS $f$
    SELECT p.genericpartnerid,
        COALESCE((SELECT sum(l."OutstandingBalance") FROM "GenericLoans" l
                  WHERE l."FarmId" = p_farmid AND l."PartnerId" = p.genericpartnerid AND l."Status" IN ('Active', 'Paid')), 0),
        COALESCE((SELECT sum(fngenericpartner_loanoutstanding(p_farmid, x.genericpartnerloanid)) FROM genericpartnerloans x
                  WHERE x.farmid = p_farmid AND x.genericpartnerid = p.genericpartnerid AND x.status IN ('Active', 'Repaid')), 0)
    FROM genericpartners p WHERE p.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_loans(p_farmid text, p_partnerid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'fromPartners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'loanId', l."GenericLoanId", 'loanNumber', l."LoanNumber", 'partnerId', l."PartnerId", 'partnerName', p.name,
            'principal', l."OriginalPrincipal", 'received', l."AmountReceived", 'interestRate', l."InterestRate",
            'interestType', l."InterestType", 'principalPaid', l."TotalPrincipalPaid", 'interestPaid', l."TotalInterestPaid",
            'outstanding', l."OutstandingBalance", 'loanDate', l."LoanDate", 'dueDate', l."DueDate", 'status', l."Status")
            ORDER BY l."LoanDate" DESC)
            FROM "GenericLoans" l JOIN genericpartners p ON p.genericpartnerid = l."PartnerId"
            WHERE l."FarmId" = p_farmid AND (p_partnerid IS NULL OR l."PartnerId" = p_partnerid)), '[]'::jsonb),
        'toPartners', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'loanId', x.genericpartnerloanid, 'loanNumber', x.loannumber, 'partnerId', x.genericpartnerid, 'partnerName', p.name,
            'projectId', x.genericprojectid, 'projectLabel', pr.projectnumber || ' — ' || pr.name,
            'principal', x.principal, 'interestRate', x.interestrate, 'interestTerms', x.interestterms,
            'repaymentTerms', x.repaymentterms, 'loanDate', x.loandate, 'dueDate', x.duedate,
            'cashAccountId', x.genericcashaccountid, 'status', x.status, 'notes', x.notes,
            'outstanding', fngenericpartner_loanoutstanding(p_farmid, x.genericpartnerloanid),
            'createdBy', x.createdby, 'approvedBy', x.approvedby, 'approvedAt', x.approvedat, 'cancelReason', x.cancelreason,
            'repayments', COALESCE((SELECT jsonb_agg(jsonb_build_object('entryId', o.genericownerentryid, 'date', o.entrydate::date,
                    'amount', o.amount, 'status', o.status, 'reference', o.referenceno) ORDER BY o.entrydate)
                FROM genericownercontributiondraws o WHERE o.farmid = p_farmid AND o.partnerloanid = x.genericpartnerloanid
                  AND o.partnermovement = 'LoanRepayment'), '[]'::jsonb))
            ORDER BY x.loandate DESC)
            FROM genericpartnerloans x JOIN genericpartners p ON p.genericpartnerid = x.genericpartnerid
            LEFT JOIN genericprojects pr ON pr.genericprojectid = x.genericprojectid
            WHERE x.farmid = p_farmid AND (p_partnerid IS NULL OR x.genericpartnerid = p_partnerid)), '[]'::jsonb));
$f$;

-- ---------------------------------------------------------------------------
-- 3. Project forecast (estimate only, never posted)
-- ---------------------------------------------------------------------------
-- Revenue: the override, else the Revenue budget line, else the award value.
-- Cost: the override, else the planned budget cost, else estimated direct cost
-- + overhead. Shares: the project's own agreement (Custom) or the company one.
CREATE OR REPLACE FUNCTION public.spgenericpartner_forecast(p_farmid text, p_projectid integer, p_revenue numeric DEFAULT NULL, p_cost numeric DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    pr genericprojects; v_budget jsonb; v_rev numeric; v_cost numeric; v_revsrc text; v_costsrc text;
    v_ag integer; v_profit numeric; v_actual numeric;
BEGIN
    pr := fngenericproject_require(p_farmid, p_projectid);
    BEGIN
        v_budget := spgenericproject_budget(p_farmid, p_projectid);
    EXCEPTION WHEN OTHERS THEN v_budget := NULL;
    END;
    v_rev := p_revenue; v_revsrc := CASE WHEN p_revenue IS NOT NULL THEN 'Your estimate' END;
    IF v_rev IS NULL THEN
        SELECT (l->>'planned')::numeric INTO v_rev FROM jsonb_array_elements(COALESCE(v_budget->'lines', '[]'::jsonb)) l
        WHERE l->>'category' = 'Revenue' AND (l->>'planned')::numeric > 0 LIMIT 1;
        IF v_rev IS NOT NULL THEN v_revsrc := 'Revenue budget'; END IF;
    END IF;
    IF v_rev IS NULL AND pr.awardvalue IS NOT NULL THEN v_rev := pr.awardvalue; v_revsrc := 'Contract award value'; END IF;
    v_cost := p_cost; v_costsrc := CASE WHEN p_cost IS NOT NULL THEN 'Your estimate' END;
    IF v_cost IS NULL AND COALESCE((v_budget->>'totalPlannedCost')::numeric, 0) > 0 THEN
        v_cost := (v_budget->>'totalPlannedCost')::numeric; v_costsrc := 'Approved budget';
    END IF;
    IF v_cost IS NULL AND (pr.estimateddirectcost IS NOT NULL OR pr.estimatedoverhead IS NOT NULL) THEN
        v_cost := COALESCE(pr.estimateddirectcost, 0) + COALESCE(pr.estimatedoverhead, 0); v_costsrc := 'Estimated direct cost + overhead';
    END IF;
    v_ag := fngenericpartner_sliceagreement(p_farmid, p_projectid, (now() at time zone 'utc')::date);
    SELECT COALESCE(sum(amount), 0) INTO v_actual FROM fngenericpartner_dailyresult(p_farmid, '2000-01-01'::date, (now() at time zone 'utc')::date)
    WHERE projectid = p_projectid;
    v_profit := CASE WHEN v_rev IS NOT NULL AND v_cost IS NOT NULL THEN v_rev - v_cost END;
    RETURN jsonb_build_object(
        'label', 'Estimated — not yet earned or allocated',
        'projectId', p_projectid, 'revenue', v_rev, 'revenueSource', v_revsrc, 'cost', v_cost, 'costSource', v_costsrc,
        'forecastProfit', v_profit, 'actualResultToDate', v_actual,
        'agreementId', v_ag,
        'agreement', CASE WHEN v_ag IS NOT NULL THEN fngenericpartner_agreementjson(v_ag) - 'lines' END,
        'partners', CASE WHEN v_profit IS NULL OR v_ag IS NULL THEN '[]'::jsonb ELSE COALESCE((
            SELECT jsonb_agg(jsonb_build_object('partnerId', s.partnerid, 'partnerName', p.name, 'share', s.share, 'amount', s.amount) ORDER BY p.partnercode)
            FROM fngenericpartner_split(v_profit, fngenericpartner_ratios(v_ag, CASE WHEN v_profit >= 0 THEN 'Profit' ELSE 'Loss' END)) s
            JOIN genericpartners p ON p.genericpartnerid = s.partnerid), '[]'::jsonb) END,
        'missing', CASE WHEN v_rev IS NULL THEN 'Enter the expected revenue, a Revenue budget line or the contract award value.'
                        WHEN v_cost IS NULL THEN 'Enter the estimated costs or approve a project budget.'
                        WHEN v_ag IS NULL THEN 'Approve a profit-sharing agreement first.' END);
END
$f$;

COMMIT;
