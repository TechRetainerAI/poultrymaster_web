-- 600: Livestock Owner Money and Loans (Financing), like poultry's (253/254).
--
-- OWNER MONEY: each entry numbered (OM-0001), with the owner's name, how it
-- was paid and a reference; the list is filtered by date with poultry's
-- totals (all time and in range).
--
-- LOANS: numbered (LN-0001), lender type and account number, amount
-- borrowed vs amount actually RECEIVED (upfront fees kept by the lender are a
-- cost of borrowing), interest rate / type, term, repayment frequency, next
-- payment due, and a status: Draft (nothing received yet) -> Active ->
-- PaidOff, or Cancelled. Repayments are numbered (LR-0001) and split into
-- principal, interest and fees, with method and reference. Principal is
-- financing; interest and fees are costs (P&L).
-- Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Owner money
-- ---------------------------------------------------------------------------
ALTER TABLE livestockownermoney ADD COLUMN IF NOT EXISTS entrynumber text;
ALTER TABLE livestockownermoney ADD COLUMN IF NOT EXISTS ownername text;
ALTER TABLE livestockownermoney ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE livestockownermoney ADD COLUMN IF NOT EXISTS reference text;
UPDATE livestockownermoney o SET entrynumber = 'OM-' || lpad(x.n::text, 4, '0')
FROM (SELECT entryid, row_number() OVER (PARTITION BY farmid ORDER BY entrydate, entryid) AS n FROM livestockownermoney) x
WHERE x.entryid = o.entryid AND o.entrynumber IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockownermoney_number ON livestockownermoney (farmid, entrynumber);

-- p_o: {direction: In|Out, amount, date, accountId, ownerName, method, reference, notes}
CREATE OR REPLACE FUNCTION public.splivestockowner_post(p_farmid text, p_o jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_dir text := p_o->>'direction'; v_amt numeric := round(NULLIF(p_o->>'amount', '')::numeric, 2);
        v_date date := COALESCE(NULLIF(p_o->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    IF COALESCE(v_dir, '') NOT IN ('In', 'Out') THEN RAISE EXCEPTION 'Say whether the owner put money in or took it out.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(p_o->>'accountId', '') IS NULL THEN RAISE EXCEPTION 'Choose the cash account.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestockownermoney (farmid, entrydate, direction, amount, accountid, notes, createdby, entrynumber, ownername, method, reference)
    VALUES (p_farmid, v_date, v_dir, v_amt, (p_o->>'accountId')::int, NULLIF(btrim(p_o->>'notes'), ''), p_by,
            fnlivestock_nextnumber('livestockownermoney', 'entrynumber', p_farmid, 'OM'), NULLIF(btrim(p_o->>'ownerName'), ''),
            NULLIF(btrim(p_o->>'method'), ''), NULLIF(btrim(p_o->>'reference'), ''))
    RETURNING entryid INTO v_id;
    PERFORM splivestockcash_post(p_farmid, (p_o->>'accountId')::int, v_date,
        CASE WHEN v_dir = 'In' THEN v_amt ELSE -v_amt END, CASE WHEN v_dir = 'In' THEN 'OwnerIn' ELSE 'OwnerOut' END,
        CASE WHEN v_dir = 'In' THEN 'Owner contribution' ELSE 'Owner draw' END || COALESCE(' · ' || NULLIF(btrim(p_o->>'ownerName'), ''), ''),
        p_by, 'OwnerMoney', v_id);
    RETURN v_id;
END
$f$;

-- p_filter: {from, to, direction}. Replaces 463's one-argument version.
DROP FUNCTION IF EXISTS public.splivestockowner_list(text);
CREATE OR REPLACE FUNCTION public.splivestockowner_list(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH e AS (SELECT * FROM livestockownermoney WHERE farmid = p_farmid),
         r AS (SELECT * FROM e WHERE (NULLIF(p_filter->>'from', '') IS NULL OR entrydate >= (p_filter->>'from')::date)
                                 AND (NULLIF(p_filter->>'to', '') IS NULL OR entrydate <= (p_filter->>'to')::date))
    SELECT jsonb_build_object(
        'putIn', (SELECT COALESCE(SUM(amount), 0) FROM e WHERE direction = 'In' AND reversedat IS NULL),
        'tookOut', (SELECT COALESCE(SUM(amount), 0) FROM e WHERE direction = 'Out' AND reversedat IS NULL),
        'contributionCount', (SELECT count(*) FROM e WHERE direction = 'In' AND reversedat IS NULL),
        'drawCount', (SELECT count(*) FROM e WHERE direction = 'Out' AND reversedat IS NULL),
        'periodIn', (SELECT COALESCE(SUM(amount), 0) FROM r WHERE direction = 'In' AND reversedat IS NULL),
        'periodOut', (SELECT COALESCE(SUM(amount), 0) FROM r WHERE direction = 'Out' AND reversedat IS NULL),
        'entries', (SELECT COALESCE(jsonb_agg(jsonb_build_object('entryId', o.entryid, 'entryNumber', o.entrynumber, 'date', o.entrydate,
                      'direction', o.direction, 'amount', o.amount, 'accountId', o.accountid, 'accountName', a.name, 'ownerName', o.ownername,
                      'method', o.method, 'reference', o.reference, 'notes', o.notes, 'createdBy', o.createdby,
                      'status', CASE WHEN o.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
                      'reversedAt', o.reversedat, 'reverseReason', o.reversereason) ORDER BY o.entrydate DESC, o.entryid DESC), '[]'::jsonb)
                    FROM r o JOIN livestockcashaccounts a ON a.accountid = o.accountid
                    WHERE NULLIF(p_filter->>'direction', '') IS NULL OR o.direction = p_filter->>'direction'));
$f$;

-- ---------------------------------------------------------------------------
-- 2. Loans
-- ---------------------------------------------------------------------------
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS loannumber text;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS lendertype text NOT NULL DEFAULT 'Other';
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS accountnumber text;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS amountreceived numeric(14,2);
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS interestrate numeric(8,4);
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS interesttype text NOT NULL DEFAULT 'Unknown';
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS termmonths integer;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS frequency text;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS nextpaymentdue date;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Active';
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS cancelledat timestamp;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS cancelledby text;
ALTER TABLE livestockloans ADD COLUMN IF NOT EXISTS cancelreason text;
ALTER TABLE livestockloans ALTER COLUMN accountid DROP NOT NULL;
UPDATE livestockloans SET amountreceived = amount WHERE amountreceived IS NULL;
UPDATE livestockloans l SET loannumber = 'LN-' || lpad(x.n::text, 4, '0')
FROM (SELECT loanid, row_number() OVER (PARTITION BY farmid ORDER BY receiveddate, loanid) AS n FROM livestockloans) x
WHERE x.loanid = l.loanid AND l.loannumber IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockloans_number ON livestockloans (farmid, loannumber);
ALTER TABLE livestockloans DROP CONSTRAINT IF EXISTS livestockloans_terms_check;
ALTER TABLE livestockloans ADD CONSTRAINT livestockloans_terms_check CHECK (
    lendertype IN ('Bank', 'FinancialInstitution', 'Individual', 'Owner', 'FamilyFriend', 'Supplier', 'Other')
    AND interesttype IN ('Simple', 'ReducingBalance', 'Flat', 'Unknown')
    AND status IN ('Draft', 'Active', 'Cancelled')
    AND (status <> 'Active' OR accountid IS NOT NULL)
    AND (amountreceived IS NULL OR (amountreceived >= 0 AND amountreceived <= amount)));

ALTER TABLE livestockloanrepayments ADD COLUMN IF NOT EXISTS fees numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE livestockloanrepayments ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE livestockloanrepayments ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE livestockloanrepayments ADD COLUMN IF NOT EXISTS paymentnumber text;
ALTER TABLE livestockloanrepayments ADD COLUMN IF NOT EXISTS farmid text;
UPDATE livestockloanrepayments r SET farmid = l.farmid FROM livestockloans l WHERE l.loanid = r.loanid AND r.farmid IS NULL;
UPDATE livestockloanrepayments r SET paymentnumber = 'LR-' || lpad(x.n::text, 4, '0')
FROM (SELECT repaymentid, row_number() OVER (PARTITION BY farmid ORDER BY repaydate, repaymentid) AS n FROM livestockloanrepayments) x
WHERE x.repaymentid = r.repaymentid AND r.paymentnumber IS NULL;
ALTER TABLE livestockloanrepayments DROP CONSTRAINT IF EXISTS livestockloanrepayments_check;
ALTER TABLE livestockloanrepayments ADD CONSTRAINT livestockloanrepayments_check CHECK (principal + interest + fees > 0 AND fees >= 0);

CREATE OR REPLACE FUNCTION public.fnlivestock_loanbalance(p_loanid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE WHEN l.status <> 'Active' OR l.reversedat IS NOT NULL THEN 0 ELSE
        l.amount - COALESCE((SELECT SUM(principal) FROM livestockloanrepayments r WHERE r.loanid = l.loanid AND r.reversedat IS NULL), 0) END
    FROM livestockloans l WHERE l.loanid = p_loanid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_loanjson(p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'loanId', l.loanid, 'loanNumber', l.loannumber, 'lender', l.lender, 'lenderType', l.lendertype, 'accountNumber', l.accountnumber,
        'date', l.receiveddate, 'amount', l.amount, 'amountReceived', l.amountreceived, 'upfrontFees', l.amount - COALESCE(l.amountreceived, l.amount),
        'accountId', l.accountid, 'accountName', a.name, 'interestRate', l.interestrate, 'interestType', l.interesttype,
        'termMonths', l.termmonths, 'frequency', l.frequency, 'nextPaymentDue', l.nextpaymentdue, 'dueDate', l.duedate,
        'interestNote', l.interestnote, 'notes', l.notes,
        'repaid', COALESCE((SELECT SUM(principal) FROM livestockloanrepayments r WHERE r.loanid = l.loanid AND r.reversedat IS NULL), 0),
        'balance', fnlivestock_loanbalance(l.loanid),
        'interestPaid', COALESCE((SELECT SUM(interest) FROM livestockloanrepayments r WHERE r.loanid = l.loanid AND r.reversedat IS NULL), 0),
        'feesPaid', COALESCE((SELECT SUM(fees) FROM livestockloanrepayments r WHERE r.loanid = l.loanid AND r.reversedat IS NULL), 0)
                    + (l.amount - COALESCE(l.amountreceived, l.amount)) * (CASE WHEN l.status = 'Active' AND l.reversedat IS NULL THEN 1 ELSE 0 END),
        'status', CASE WHEN l.reversedat IS NOT NULL THEN 'Reversed' WHEN l.status <> 'Active' THEN l.status
                       WHEN fnlivestock_loanbalance(l.loanid) <= 0 THEN 'PaidOff' ELSE 'Active' END,
        'createdBy', l.createdby, 'createdAt', l.createdat, 'cancelledAt', l.cancelledat, 'cancelReason', l.cancelreason,
        'reversedAt', l.reversedat, 'reverseReason', l.reversereason,
        'repayments', (SELECT COALESCE(jsonb_agg(jsonb_build_object('repaymentId', r.repaymentid, 'paymentNumber', r.paymentnumber,
                         'date', r.repaydate, 'principal', r.principal, 'interest', r.interest, 'fees', r.fees,
                         'total', r.principal + r.interest + r.fees, 'accountName', ra.name, 'method', r.method, 'reference', r.reference,
                         'notes', r.notes, 'status', CASE WHEN r.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
                         'reversedAt', r.reversedat) ORDER BY r.repaydate, r.repaymentid), '[]'::jsonb)
                       FROM livestockloanrepayments r JOIN livestockcashaccounts ra ON ra.accountid = r.accountid WHERE r.loanid = l.loanid))
    FROM livestockloans l LEFT JOIN livestockcashaccounts a ON a.accountid = l.accountid
    WHERE l.loanid = p_id;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockloan_list(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(fnlivestock_loanjson(l.loanid) ORDER BY (l.reversedat IS NULL) DESC, l.receiveddate DESC, l.loanid DESC), '[]'::jsonb)
    FROM livestockloans l WHERE l.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockloan_summary(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'stillOwed', COALESCE(SUM(fnlivestock_loanbalance(l.loanid)), 0),
        'borrowed', COALESCE(SUM(l.amount) FILTER (WHERE l.status = 'Active' AND l.reversedat IS NULL), 0),
        'principalRepaid', COALESCE((SELECT SUM(r.principal) FROM livestockloanrepayments r JOIN livestockloans x ON x.loanid = r.loanid
                                     WHERE x.farmid = p_farmid AND r.reversedat IS NULL), 0),
        'costOfBorrowing', COALESCE((SELECT SUM(r.interest + r.fees) FROM livestockloanrepayments r JOIN livestockloans x ON x.loanid = r.loanid
                                     WHERE x.farmid = p_farmid AND r.reversedat IS NULL), 0)
                           + COALESCE(SUM(l.amount - COALESCE(l.amountreceived, l.amount)) FILTER (WHERE l.status = 'Active' AND l.reversedat IS NULL), 0),
        'nextPayment', (SELECT min(nextpaymentdue) FROM livestockloans x WHERE x.farmid = p_farmid AND x.status = 'Active'
                        AND x.reversedat IS NULL AND fnlivestock_loanbalance(x.loanid) > 0))
    FROM livestockloans l WHERE l.farmid = p_farmid;
$f$;

-- New loan. p_l: {lender, lenderType, accountNumber, amount, amountReceived, accountId, date, nextPaymentDue,
-- interestRate, interestType, termMonths, frequency, notes, asDraft}
CREATE OR REPLACE FUNCTION public.splivestockloan_create(p_farmid text, p_l jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_amt numeric := round(NULLIF(p_l->>'amount', '')::numeric, 2);
        v_recv numeric := round(COALESCE(NULLIF(p_l->>'amountReceived', '')::numeric, NULLIF(p_l->>'amount', '')::numeric), 2);
        v_draft boolean := COALESCE((p_l->>'asDraft')::boolean, FALSE);
        v_date date := COALESCE(NULLIF(p_l->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    IF btrim(COALESCE(p_l->>'lender', '')) = '' THEN RAISE EXCEPTION 'Enter who lent the money.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount borrowed.' USING ERRCODE = 'P0001'; END IF;
    IF v_recv < 0 OR v_recv > v_amt THEN RAISE EXCEPTION 'The amount received cannot be more than the amount borrowed.' USING ERRCODE = 'P0001'; END IF;
    IF NOT v_draft AND NULLIF(p_l->>'accountId', '') IS NULL THEN RAISE EXCEPTION 'Choose the account that received it.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestockloans (farmid, lender, receiveddate, amount, accountid, interestnote, duedate, notes, createdby, loannumber, lendertype,
                                accountnumber, amountreceived, interestrate, interesttype, termmonths, frequency, nextpaymentdue, status)
    VALUES (p_farmid, btrim(p_l->>'lender'), v_date, v_amt, NULLIF(p_l->>'accountId', '')::int, NULLIF(btrim(p_l->>'interestNote'), ''),
            NULLIF(p_l->>'dueDate', '')::date, NULLIF(btrim(p_l->>'notes'), ''), p_by,
            fnlivestock_nextnumber('livestockloans', 'loannumber', p_farmid, 'LN'), COALESCE(NULLIF(p_l->>'lenderType', ''), 'Other'),
            NULLIF(btrim(p_l->>'accountNumber'), ''), v_recv, NULLIF(p_l->>'interestRate', '')::numeric, COALESCE(NULLIF(p_l->>'interestType', ''), 'Unknown'),
            NULLIF(p_l->>'termMonths', '')::int, NULLIF(btrim(p_l->>'frequency'), ''), NULLIF(p_l->>'nextPaymentDue', '')::date,
            CASE WHEN v_draft THEN 'Draft' ELSE 'Active' END)
    RETURNING loanid INTO v_id;
    IF NOT v_draft AND v_recv > 0 THEN
        PERFORM splivestockcash_post(p_farmid, (p_l->>'accountId')::int, v_date, v_recv, 'LoanIn', 'Loan from ' || btrim(p_l->>'lender'), p_by, 'Loan', v_id);
    END IF;
    RETURN fnlivestock_loanjson(v_id);
END
$f$;

-- 463's entry point keeps working.
CREATE OR REPLACE FUNCTION public.splivestockloan_post(p_farmid text, p_l jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
    RETURN (splivestockloan_create(p_farmid, p_l, p_by)->>'loanId')::int;
END
$f$;

-- Draft -> Active: the money is received.
CREATE OR REPLACE FUNCTION public.splivestockloan_activate(p_farmid text, p_id integer, p_a jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_l livestockloans%ROWTYPE; v_date date := COALESCE(NULLIF(p_a->>'date', '')::date, (now() at time zone 'utc')::date);
        v_acc integer := COALESCE(NULLIF(p_a->>'accountId', '')::int, NULL);
BEGIN
    SELECT * INTO v_l FROM livestockloans WHERE loanid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_l.status <> 'Draft' OR v_l.reversedat IS NOT NULL THEN RAISE EXCEPTION 'Only a draft loan can be received.' USING ERRCODE = 'P0001'; END IF;
    v_acc := COALESCE(v_acc, v_l.accountid);
    IF v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account that received it.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockloans SET status = 'Active', accountid = v_acc, receiveddate = v_date WHERE loanid = p_id;
    IF COALESCE(v_l.amountreceived, v_l.amount) > 0 THEN
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, COALESCE(v_l.amountreceived, v_l.amount), 'LoanIn', 'Loan from ' || v_l.lender, p_by, 'Loan', p_id);
    END IF;
    RETURN fnlivestock_loanjson(p_id);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockloan_cancel(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is cancelled.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockloans SET status = 'Cancelled', cancelledat = (now() at time zone 'utc'), cancelledby = p_by, cancelreason = btrim(p_reason)
    WHERE loanid = p_id AND farmid = p_farmid AND status = 'Draft' AND reversedat IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft loan can be cancelled. Reverse a received one instead.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- Repayment. p_r: {loanId, date, principal, interest, fees, other, accountId, method, reference, notes, nextPaymentDue}
CREATE OR REPLACE FUNCTION public.splivestockloan_repay(p_farmid text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_l livestockloans%ROWTYPE;
        v_p numeric := round(COALESCE(NULLIF(p_r->>'principal', '')::numeric, 0), 2);
        v_i numeric := round(COALESCE(NULLIF(p_r->>'interest', '')::numeric, 0), 2);
        v_fee numeric := round(COALESCE(NULLIF(p_r->>'fees', '')::numeric, 0) + COALESCE(NULLIF(p_r->>'other', '')::numeric, 0), 2);
        v_date date := COALESCE(NULLIF(p_r->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    SELECT * INTO v_l FROM livestockloans WHERE loanid = NULLIF(p_r->>'loanId', '')::int AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
    IF NOT FOUND OR v_l.status <> 'Active' THEN RAISE EXCEPTION 'That loan was not found or has not been received.' USING ERRCODE = 'P0001'; END IF;
    IF v_p < 0 OR v_i < 0 OR v_fee < 0 OR v_p + v_i + v_fee = 0 THEN
        RAISE EXCEPTION 'Enter what was repaid (principal, interest, fees).' USING ERRCODE = 'P0001';
    END IF;
    IF v_p > fnlivestock_loanbalance(v_l.loanid) THEN
        RAISE EXCEPTION 'Only % of the loan is left to repay.', to_char(fnlivestock_loanbalance(v_l.loanid), 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(p_r->>'accountId', '') IS NULL THEN RAISE EXCEPTION 'Choose the account it was paid from.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestockloanrepayments (loanid, farmid, repaydate, principal, interest, fees, accountid, notes, method, reference, paymentnumber, createdby)
    VALUES (v_l.loanid, p_farmid, v_date, v_p, v_i, v_fee, (p_r->>'accountId')::int, NULLIF(btrim(p_r->>'notes'), ''),
            NULLIF(btrim(p_r->>'method'), ''), NULLIF(btrim(p_r->>'reference'), ''),
            fnlivestock_nextnumber('livestockloanrepayments', 'paymentnumber', p_farmid, 'LR'), p_by)
    RETURNING repaymentid INTO v_id;
    IF NULLIF(p_r->>'nextPaymentDue', '') IS NOT NULL THEN
        UPDATE livestockloans SET nextpaymentdue = (p_r->>'nextPaymentDue')::date WHERE loanid = v_l.loanid;
    END IF;
    PERFORM splivestockcash_post(p_farmid, (p_r->>'accountId')::int, v_date, -(v_p + v_i + v_fee), 'LoanRepayment',
        'Repaid ' || v_l.lender || ' (' || v_l.loannumber || ')', p_by, 'LoanRepayment', v_id);
    RETURN v_id;
END
$f$;

COMMIT;
