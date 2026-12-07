-- 597: Livestock Payroll, Employee Loans & Advances and Employee Credit,
-- like poultry's (payroll 125-131/419, employee loans 305/306, employee
-- credit 441).
--
-- PAYROLL: Draft -> Approved -> Paid (Reopen an approved run, Cancel, Delete a
-- draft, Reverse a paid one). Pay is built from components -- basic, days x
-- daily rate, commission, bonus -- less itemised deductions, a loan/advance
-- deduction and any part kept as employee credit. Draft and approved runs
-- live in livestockpayrolls; only PAYING one writes the 463 pay run
-- (livestockpayruns/paylines), so the expense list, Profit & Loss and reports
-- keep reading money actually paid, as before. Every 463 run is copied in as
-- a Paid payroll. Templates: set up once, create each run from one.
--
-- EMPLOYEE LOANS: each loan/advance is numbered (EL-0001) with a type, a
-- purpose, optional interest, how it is repaid and a default deduction per
-- payroll. A loan can wait as a Draft and be handed over later. Repayments
-- (cash or from pay) belong to one loan; old repayments are given to the
-- person's oldest loans first.
--
-- EMPLOYEE CREDIT: money the farm keeps FOR staff (a liability) -- part of
-- pay kept, wages owed, an opening balance, a deposit -- and pays out later.
-- Wages owed is a staff cost (Expenses, P&L); a payout is not (the cost was
-- counted when it was owed or in the pay run). Safe to re-run.

BEGIN;

-- ===========================================================================
-- 1. Employee loans per loan
-- ===========================================================================
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS loannumber text;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS loantype text NOT NULL DEFAULT 'SalaryAdvance';
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS interestamount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS repaymentmethod text NOT NULL DEFAULT 'Payroll';
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS defaultdeduction numeric(14,2);
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Active';
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS disbursedat timestamp;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS disbursedby text;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS cancelledat timestamp;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS cancelledby text;
ALTER TABLE livestockstaffloans ADD COLUMN IF NOT EXISTS cancelreason text;
ALTER TABLE livestockstaffloans ALTER COLUMN accountid DROP NOT NULL;
ALTER TABLE livestockstaffloans DROP CONSTRAINT IF EXISTS livestockstaffloans_kind_check;
ALTER TABLE livestockstaffloans ADD CONSTRAINT livestockstaffloans_kind_check CHECK (
    loantype IN ('EmployeeLoan', 'SalaryAdvance', 'OtherAdvance')
    AND repaymentmethod IN ('Payroll', 'Cash', 'Both')
    AND status IN ('Draft', 'Active', 'Cancelled')
    AND interestamount >= 0
    AND (status <> 'Active' OR accountid IS NOT NULL));

ALTER TABLE livestockstaffloanrepayments ADD COLUMN IF NOT EXISTS loanid integer REFERENCES livestockstaffloans(loanid);
ALTER TABLE livestockstaffloanrepayments ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE livestockstaffloanrepayments ADD COLUMN IF NOT EXISTS reference text;

-- Number the loans already there, oldest first.
UPDATE livestockstaffloans l SET loannumber = 'EL-' || lpad(x.n::text, 4, '0')
FROM (SELECT loanid, row_number() OVER (PARTITION BY farmid ORDER BY loandate, loanid) AS n FROM livestockstaffloans) x
WHERE x.loanid = l.loanid AND l.loannumber IS NULL;
UPDATE livestockstaffloans SET disbursedat = createdat, disbursedby = createdby WHERE disbursedat IS NULL AND status = 'Active';
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockstaffloans_number ON livestockstaffloans (farmid, loannumber);

-- Old repayments belong to the person's oldest loans first.
DO $$
DECLARE r record; l record; v_left numeric; v_take numeric; v_split integer;
BEGIN
    FOR r IN SELECT * FROM livestockstaffloanrepayments WHERE loanid IS NULL ORDER BY repaydate, repaymentid LOOP
        v_left := r.amount;
        FOR l IN SELECT sl.loanid, sl.amount + sl.interestamount
                          - COALESCE((SELECT SUM(x.amount) FROM livestockstaffloanrepayments x
                                      WHERE x.loanid = sl.loanid AND x.reversedat IS NULL), 0) AS open
                 FROM livestockstaffloans sl
                 WHERE sl.staffid = r.staffid AND sl.reversedat IS NULL AND sl.status = 'Active'
                 ORDER BY sl.loandate, sl.loanid LOOP
            EXIT WHEN v_left <= 0;
            CONTINUE WHEN l.open <= 0;
            v_take := LEAST(v_left, l.open);
            IF v_take = r.amount THEN
                UPDATE livestockstaffloanrepayments SET loanid = l.loanid WHERE repaymentid = r.repaymentid;
            ELSIF v_left = r.amount THEN
                -- First part stays on this row; the rest is split off below.
                UPDATE livestockstaffloanrepayments SET loanid = l.loanid, amount = v_take WHERE repaymentid = r.repaymentid;
            ELSE
                INSERT INTO livestockstaffloanrepayments (farmid, staffid, repaydate, amount, accountid, sourcetype, sourceid, createdat, createdby,
                                                          reversedat, reversedby, reversereason, loanid)
                VALUES (r.farmid, r.staffid, r.repaydate, v_take, r.accountid, r.sourcetype, r.sourceid, r.createdat, r.createdby,
                        r.reversedat, r.reversedby, r.reversereason, l.loanid)
                RETURNING repaymentid INTO v_split;
            END IF;
            v_left := v_left - v_take;
        END LOOP;
        -- More repaid than the loans add up to (should not happen): keep the rest, unassigned.
        IF v_left > 0 AND v_left < r.amount THEN
            INSERT INTO livestockstaffloanrepayments (farmid, staffid, repaydate, amount, accountid, sourcetype, sourceid, createdat, createdby,
                                                      reversedat, reversedby, reversereason)
            VALUES (r.farmid, r.staffid, r.repaydate, v_left, r.accountid, r.sourcetype, r.sourceid, r.createdat, r.createdby,
                    r.reversedat, r.reversedby, r.reversereason);
        END IF;
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.fnlivestock_loanrepaid(p_loanid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(amount), 0) FROM livestockstaffloanrepayments WHERE loanid = p_loanid AND reversedat IS NULL;
$f$;

-- Still to be repaid on one loan (0 unless it was handed over and is live).
CREATE OR REPLACE FUNCTION public.fnlivestock_loanoutstanding(p_loanid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE WHEN l.reversedat IS NULL AND l.status = 'Active'
                THEN GREATEST(l.amount + l.interestamount - fnlivestock_loanrepaid(l.loanid), 0) ELSE 0 END
    FROM livestockstaffloans l WHERE l.loanid = p_loanid;
$f$;

-- What a person owes on all their loans (replaces 463's).
CREATE OR REPLACE FUNCTION public.fnlivestock_staffowes(p_staffid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(fnlivestock_loanoutstanding(l.loanid)), 0) FROM livestockstaffloans l WHERE l.staffid = p_staffid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_staffloanjson(p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'loanId', l.loanid, 'loanNumber', l.loannumber, 'staffId', l.staffid, 'staffName', s.name, 'loanType', l.loantype,
        'date', l.loandate, 'amount', l.amount, 'interestAmount', l.interestamount, 'repayable', l.amount + l.interestamount,
        'repaid', fnlivestock_loanrepaid(l.loanid), 'outstanding', fnlivestock_loanoutstanding(l.loanid),
        'repaymentMethod', l.repaymentmethod, 'defaultDeduction', l.defaultdeduction, 'purpose', l.reason,
        'accountId', l.accountid, 'accountName', a.name, 'reference', l.reference,
        'status', CASE WHEN l.reversedat IS NOT NULL THEN 'Reversed' WHEN l.status <> 'Active' THEN l.status
                       WHEN fnlivestock_loanoutstanding(l.loanid) <= 0 THEN 'Repaid' ELSE 'Active' END,
        'createdAt', l.createdat, 'createdBy', l.createdby, 'disbursedAt', l.disbursedat, 'disbursedBy', l.disbursedby,
        'cancelledAt', l.cancelledat, 'cancelReason', l.cancelreason, 'reversedAt', l.reversedat, 'reverseReason', l.reversereason,
        'repayments', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'repaymentId', r.repaymentid, 'date', r.repaydate, 'amount', r.amount,
                'how', CASE WHEN r.sourcetype = 'PayRun' THEN 'Payroll' ELSE COALESCE(r.method, 'Cash') END,
                'fromPay', r.sourcetype = 'PayRun', 'payRunId', CASE WHEN r.sourcetype = 'PayRun' THEN r.sourceid END,
                'accountName', ra.name, 'reference', r.reference,
                'balanceBefore', l.amount + l.interestamount - COALESCE((SELECT SUM(x.amount) FROM livestockstaffloanrepayments x
                                  WHERE x.loanid = l.loanid AND x.reversedat IS NULL AND (x.repaydate, x.repaymentid) < (r.repaydate, r.repaymentid)), 0),
                'status', CASE WHEN r.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END, 'reversedAt', r.reversedat)
                ORDER BY r.repaydate, r.repaymentid), '[]'::jsonb)
            FROM livestockstaffloanrepayments r LEFT JOIN livestockcashaccounts ra ON ra.accountid = r.accountid
            WHERE r.loanid = l.loanid))
    FROM livestockstaffloans l JOIN livestockstaff s ON s.staffid = l.staffid
    LEFT JOIN livestockcashaccounts a ON a.accountid = l.accountid
    WHERE l.loanid = p_id;
$f$;

-- p_filter: {staffId, status, type, search}
CREATE OR REPLACE FUNCTION public.splivestockemployeeloan_list(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(j ORDER BY (j->>'date') DESC, (j->>'loanId')::int DESC), '[]'::jsonb) FROM (
        SELECT fnlivestock_staffloanjson(l.loanid) AS j FROM livestockstaffloans l
        WHERE l.farmid = p_farmid AND (NULLIF(p_filter->>'staffId', '') IS NULL OR l.staffid = (p_filter->>'staffId')::int)
          AND (NULLIF(p_filter->>'type', '') IS NULL OR l.loantype = p_filter->>'type')) x
    WHERE (NULLIF(p_filter->>'status', '') IS NULL OR j->>'status' = p_filter->>'status')
      AND (NULLIF(btrim(p_filter->>'search'), '') IS NULL OR (j->>'staffName') ILIKE '%' || btrim(p_filter->>'search') || '%'
           OR (j->>'loanNumber') ILIKE '%' || btrim(p_filter->>'search') || '%');
$f$;

CREATE OR REPLACE FUNCTION public.splivestockemployeeloan_summary(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'outstanding', COALESCE(SUM(fnlivestock_loanoutstanding(l.loanid)), 0),
        'advanced', COALESCE(SUM(l.amount) FILTER (WHERE l.status = 'Active' AND l.reversedat IS NULL), 0),
        'repaid', COALESCE(SUM(fnlivestock_loanrepaid(l.loanid)) FILTER (WHERE l.reversedat IS NULL), 0),
        'activeCount', count(*) FILTER (WHERE fnlivestock_loanoutstanding(l.loanid) > 0),
        'draftCount', count(*) FILTER (WHERE l.status = 'Draft' AND l.reversedat IS NULL))
    FROM livestockstaffloans l WHERE l.farmid = p_farmid;
$f$;

-- New loan / advance. p_l: {staffId, loanType, date, amount, interestAmount, repaymentMethod,
-- defaultDeduction, purpose, handOverNow, accountId, reference}
CREATE OR REPLACE FUNCTION public.splivestockemployeeloan_create(p_farmid text, p_l jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v_s livestockstaff%ROWTYPE; v_id integer;
    v_amt numeric := round(NULLIF(p_l->>'amount', '')::numeric, 2);
    v_int numeric := round(COALESCE(NULLIF(p_l->>'interestAmount', '')::numeric, 0), 2);
    v_now boolean := COALESCE((p_l->>'handOverNow')::boolean, TRUE);
    v_date date := COALESCE(NULLIF(p_l->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    SELECT * INTO v_s FROM livestockstaff WHERE staffid = NULLIF(p_l->>'staffId', '')::int AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose the person.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount advanced.' USING ERRCODE = 'P0001'; END IF;
    IF v_int < 0 THEN RAISE EXCEPTION 'Interest cannot be negative.' USING ERRCODE = 'P0001'; END IF;
    IF v_now AND NULLIF(p_l->>'accountId', '') IS NULL THEN
        RAISE EXCEPTION 'Choose the account the money is handed over from.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO livestockstaffloans (farmid, staffid, loandate, amount, accountid, reason, createdby, loannumber, loantype, interestamount,
                                     repaymentmethod, defaultdeduction, status, reference, disbursedat, disbursedby)
    VALUES (p_farmid, v_s.staffid, v_date, v_amt, CASE WHEN v_now THEN (p_l->>'accountId')::int END, NULLIF(btrim(p_l->>'purpose'), ''), p_by,
            fnlivestock_nextnumber('livestockstaffloans', 'loannumber', p_farmid, 'EL'),
            COALESCE(NULLIF(p_l->>'loanType', ''), 'SalaryAdvance'), v_int, COALESCE(NULLIF(p_l->>'repaymentMethod', ''), 'Payroll'),
            NULLIF(p_l->>'defaultDeduction', '')::numeric, CASE WHEN v_now THEN 'Active' ELSE 'Draft' END,
            NULLIF(btrim(p_l->>'reference'), ''),
            CASE WHEN v_now THEN (now() at time zone 'utc') END, CASE WHEN v_now THEN p_by END)
    RETURNING loanid INTO v_id;
    IF v_now THEN
        PERFORM splivestockcash_post(p_farmid, (p_l->>'accountId')::int, v_date, -v_amt, 'StaffLoan', 'Advance to ' || v_s.name, p_by, 'StaffLoan', v_id);
    END IF;
    RETURN fnlivestock_staffloanjson(v_id);
END
$f$;

-- Hands a Draft loan over: the money leaves the account.
CREATE OR REPLACE FUNCTION public.splivestockemployeeloan_disburse(p_farmid text, p_id integer, p_d jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_l livestockstaffloans%ROWTYPE; v_date date := COALESCE(NULLIF(p_d->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    SELECT * INTO v_l FROM livestockstaffloans WHERE loanid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_l.status <> 'Draft' OR v_l.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'Only a draft loan can be handed over.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(p_d->>'accountId', '') IS NULL THEN RAISE EXCEPTION 'Choose the account the money is handed over from.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockstaffloans SET status = 'Active', accountid = (p_d->>'accountId')::int, loandate = v_date,
        reference = COALESCE(NULLIF(btrim(p_d->>'reference'), ''), reference), disbursedat = (now() at time zone 'utc'), disbursedby = p_by
    WHERE loanid = p_id;
    PERFORM splivestockcash_post(p_farmid, (p_d->>'accountId')::int, v_date, -v_l.amount, 'StaffLoan',
        'Advance to ' || (SELECT name FROM livestockstaff WHERE staffid = v_l.staffid), p_by, 'StaffLoan', p_id);
    RETURN fnlivestock_staffloanjson(p_id);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockemployeeloan_cancel(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is cancelled.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockstaffloans SET status = 'Cancelled', cancelledat = (now() at time zone 'utc'), cancelledby = p_by, cancelreason = btrim(p_reason)
    WHERE loanid = p_id AND farmid = p_farmid AND status = 'Draft' AND reversedat IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft loan can be cancelled. Reverse a handed-over one instead.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- Repayment in cash (or by bank / mobile money) against one loan.
-- p_r: {loanId, amount, date, method, accountId, reference}
CREATE OR REPLACE FUNCTION public.splivestockemployeeloan_repay(p_farmid text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_l livestockstaffloans%ROWTYPE; v_amt numeric := round(NULLIF(p_r->>'amount', '')::numeric, 2); v_id integer;
        v_date date := COALESCE(NULLIF(p_r->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    SELECT * INTO v_l FROM livestockstaffloans WHERE loanid = NULLIF(p_r->>'loanId', '')::int AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_l.status <> 'Active' OR v_l.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That loan was not found or is not handed over.' USING ERRCODE = 'P0001';
    END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount repaid.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt > fnlivestock_loanoutstanding(v_l.loanid) THEN
        RAISE EXCEPTION 'Only % is still owed on %.', to_char(fnlivestock_loanoutstanding(v_l.loanid), 'FM999,999,990.00'), v_l.loannumber
            USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(p_r->>'accountId', '') IS NULL THEN RAISE EXCEPTION 'Choose the account the money went into.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestockstaffloanrepayments (farmid, staffid, repaydate, amount, accountid, sourcetype, createdby, loanid, method, reference)
    VALUES (p_farmid, v_l.staffid, v_date, v_amt, (p_r->>'accountId')::int, 'Cash', p_by, v_l.loanid,
            NULLIF(btrim(p_r->>'method'), ''), NULLIF(btrim(p_r->>'reference'), ''))
    RETURNING repaymentid INTO v_id;
    UPDATE livestockstaffloanrepayments SET sourceid = v_id WHERE repaymentid = v_id;
    PERFORM splivestockcash_post(p_farmid, (p_r->>'accountId')::int, v_date, v_amt, 'StaffLoanRepayment',
        'Repaid by ' || (SELECT name FROM livestockstaff WHERE staffid = v_l.staffid) || ' (' || v_l.loannumber || ')', p_by, 'StaffLoanRepayment', v_id);
    RETURN v_id;
END
$f$;

-- Reversing a handed-over loan needs its repayments reversed first (replaces 463's check).
CREATE OR REPLACE FUNCTION public.splivestockstaffloan_reverse(p_farmid text, p_kind text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'Say why it is being reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF p_kind = 'Loan' THEN
        IF NOT EXISTS (SELECT 1 FROM livestockstaffloans WHERE loanid = p_id AND farmid = p_farmid AND reversedat IS NULL AND status = 'Active') THEN
            RAISE EXCEPTION 'That loan was not found, is already reversed, or was never handed over (cancel a draft).' USING ERRCODE = 'P0001';
        END IF;
        IF fnlivestock_loanrepaid(p_id) > 0 THEN
            RAISE EXCEPTION 'Part of this loan has been repaid. Reverse those repayments first.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE livestockstaffloans SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE loanid = p_id;
        PERFORM fnlivestock_reversecash('StaffLoan', p_id, p_by, btrim(p_reason));
    ELSIF p_kind = 'Repayment' THEN
        UPDATE livestockstaffloanrepayments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
        WHERE repaymentid = p_id AND farmid = p_farmid AND reversedat IS NULL AND sourcetype = 'Cash';
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That repayment was not found, is already reversed, or was taken from pay (reverse the payroll).' USING ERRCODE = 'P0001';
        END IF;
        PERFORM fnlivestock_reversecash('StaffLoanRepayment', p_id, p_by, btrim(p_reason));
    ELSE
        RAISE EXCEPTION 'Unknown kind.' USING ERRCODE = 'P0001';
    END IF;
END
$f$;

-- ===========================================================================
-- 2. Employee credit
-- ===========================================================================
CREATE TABLE IF NOT EXISTS livestockemployeecredits (
    entryid       serial PRIMARY KEY,
    farmid        text NOT NULL,
    entrynumber   text NOT NULL,
    staffid       integer NOT NULL REFERENCES livestockstaff(staffid),
    entrydate     date NOT NULL,
    kind          text NOT NULL CHECK (kind IN ('PayrollSaving', 'WagesOwed', 'OpeningBalance', 'Deposit', 'Payout')),
    amount        numeric(14,2) NOT NULL CHECK (amount > 0),
    accountid     integer REFERENCES livestockcashaccounts(accountid),
    method        text,
    reference     text,
    note          text,
    sourcetype    text,
    sourceid      integer,
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text,
    CHECK (kind NOT IN ('Deposit', 'Payout') OR accountid IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockemployeecredits_number ON livestockemployeecredits (farmid, entrynumber);

CREATE OR REPLACE FUNCTION public.fnlivestock_employeecredit(p_staffid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(CASE WHEN kind = 'Payout' THEN -amount ELSE amount END), 0)
    FROM livestockemployeecredits WHERE staffid = p_staffid AND reversedat IS NULL;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockemployeecredit_summary(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'holding', COALESCE(SUM(CASE WHEN c.kind = 'Payout' THEN -c.amount ELSE c.amount END) FILTER (WHERE c.reversedat IS NULL), 0),
        'kept', COALESCE(SUM(c.amount) FILTER (WHERE c.reversedat IS NULL AND c.kind <> 'Payout'), 0),
        'paidOut', COALESCE(SUM(c.amount) FILTER (WHERE c.reversedat IS NULL AND c.kind = 'Payout'), 0),
        'staffWithCredit', (SELECT count(*) FROM livestockstaff s WHERE s.farmid = p_farmid AND fnlivestock_employeecredit(s.staffid) > 0),
        'staff', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', s.staffid, 'name', s.name,
                     'lastEntry', (SELECT max(entrydate) FROM livestockemployeecredits x WHERE x.staffid = s.staffid AND x.reversedat IS NULL),
                     'kept', (SELECT COALESCE(SUM(amount), 0) FROM livestockemployeecredits x WHERE x.staffid = s.staffid AND x.reversedat IS NULL AND x.kind <> 'Payout'),
                     'paidOut', (SELECT COALESCE(SUM(amount), 0) FROM livestockemployeecredits x WHERE x.staffid = s.staffid AND x.reversedat IS NULL AND x.kind = 'Payout'),
                     'holding', fnlivestock_employeecredit(s.staffid)) ORDER BY lower(s.name)), '[]'::jsonb)
                  FROM livestockstaff s WHERE s.farmid = p_farmid
                    AND EXISTS (SELECT 1 FROM livestockemployeecredits x WHERE x.staffid = s.staffid)))
    FROM livestockemployeecredits c WHERE c.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockemployeecredit_entries(p_farmid text, p_staffid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'entryId', c.entryid, 'entryNumber', c.entrynumber, 'staffId', c.staffid, 'staffName', s.name, 'date', c.entrydate,
        'kind', c.kind, 'amount', c.amount, 'accountId', c.accountid, 'accountName', a.name, 'method', c.method,
        'reference', c.reference, 'note', c.note, 'fromPayroll', c.sourcetype = 'PayRun', 'createdBy', c.createdby,
        'status', CASE WHEN c.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
        'reversedAt', c.reversedat, 'reverseReason', c.reversereason) ORDER BY c.entrydate DESC, c.entryid DESC), '[]'::jsonb)
    FROM livestockemployeecredits c JOIN livestockstaff s ON s.staffid = c.staffid
    LEFT JOIN livestockcashaccounts a ON a.accountid = c.accountid
    WHERE c.farmid = p_farmid AND (p_staffid IS NULL OR c.staffid = p_staffid);
$f$;

-- Kept / owed / paid out by hand. p_c: {staffId, kind: WagesOwed|OpeningBalance|Deposit|Payout, amount, date, accountId, method, reference, note}
CREATE OR REPLACE FUNCTION public.splivestockemployeecredit_post(p_farmid text, p_c jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_s livestockstaff%ROWTYPE; v_id integer; v_kind text := p_c->>'kind';
    v_amt numeric := round(NULLIF(p_c->>'amount', '')::numeric, 2);
    v_date date := COALESCE(NULLIF(p_c->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    SELECT * INTO v_s FROM livestockstaff WHERE staffid = NULLIF(p_c->>'staffId', '')::int AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose the person.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind IS NULL OR v_kind NOT IN ('WagesOwed', 'OpeningBalance', 'Deposit', 'Payout') THEN
        RAISE EXCEPTION 'Choose what kind of entry this is.' USING ERRCODE = 'P0001';
    END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind IN ('Deposit', 'Payout') AND NULLIF(p_c->>'accountId', '') IS NULL THEN
        RAISE EXCEPTION 'Choose the cash account.' USING ERRCODE = 'P0001';
    END IF;
    IF v_kind = 'Payout' THEN
        PERFORM 1 FROM livestockemployeecredits WHERE staffid = v_s.staffid FOR UPDATE;
        IF v_amt > fnlivestock_employeecredit(v_s.staffid) THEN
            RAISE EXCEPTION 'The farm holds only % for %.', to_char(fnlivestock_employeecredit(v_s.staffid), 'FM999,999,990.00'), v_s.name
                USING ERRCODE = 'P0001';
        END IF;
    END IF;
    INSERT INTO livestockemployeecredits (farmid, entrynumber, staffid, entrydate, kind, amount, accountid, method, reference, note, createdby)
    VALUES (p_farmid, fnlivestock_nextnumber('livestockemployeecredits', 'entrynumber', p_farmid, 'EC'), v_s.staffid, v_date, v_kind, v_amt,
            CASE WHEN v_kind IN ('Deposit', 'Payout') THEN (p_c->>'accountId')::int END,
            NULLIF(btrim(p_c->>'method'), ''), NULLIF(btrim(p_c->>'reference'), ''), NULLIF(btrim(p_c->>'note'), ''), p_by)
    RETURNING entryid INTO v_id;
    IF v_kind = 'Deposit' THEN
        PERFORM splivestockcash_post(p_farmid, (p_c->>'accountId')::int, v_date, v_amt, 'EmployeeCredit', 'Kept for ' || v_s.name, p_by, 'EmployeeCredit', v_id);
    ELSIF v_kind = 'Payout' THEN
        PERFORM splivestockcash_post(p_farmid, (p_c->>'accountId')::int, v_date, -v_amt, 'EmployeeCredit', 'Paid out to ' || v_s.name, p_by, 'EmployeeCredit', v_id);
    END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockemployeecredit_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_c livestockemployeecredits%ROWTYPE;
BEGIN
    SELECT * INTO v_c FROM livestockemployeecredits WHERE entryid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_c.reversedat IS NOT NULL THEN RAISE EXCEPTION 'That entry was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
    IF v_c.sourcetype = 'PayRun' THEN RAISE EXCEPTION 'This was kept from pay. Reverse the payroll instead.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is reversed.' USING ERRCODE = 'P0001'; END IF;
    IF v_c.kind <> 'Payout' AND fnlivestock_employeecredit(v_c.staffid) - v_c.amount < 0 THEN
        RAISE EXCEPTION 'Some of this has been paid out. Reverse the payout first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestockemployeecredits SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE entryid = p_id;
    PERFORM fnlivestock_reversecash('EmployeeCredit', p_id, p_by, btrim(p_reason));
END
$f$;

-- ===========================================================================
-- 3. Payroll: Draft -> Approved -> Paid
-- ===========================================================================
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS basic numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS dailyrate numeric(14,2);
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS commission numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS bonus numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS keepcredit numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE livestockpaylines ADD COLUMN IF NOT EXISTS deductionitems jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS livestockpaytemplates (
    templateid  serial PRIMARY KEY,
    farmid      text NOT NULL,
    name        text NOT NULL,
    accountid   integer REFERENCES livestockcashaccounts(accountid),
    notes       text,
    isactive    boolean NOT NULL DEFAULT TRUE,
    lines       jsonb NOT NULL DEFAULT '[]'::jsonb,   -- the same line shape as a payroll
    createdat   timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby   text,
    updatedat   timestamp,
    updatedby   text
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockpaytemplates_name ON livestockpaytemplates (farmid, lower(btrim(name))) WHERE isactive;

CREATE TABLE IF NOT EXISTS livestockpayrolls (
    payrollid     serial PRIMARY KEY,
    farmid        text NOT NULL,
    runnumber     text NOT NULL,
    periodstart   date NOT NULL,
    periodend     date NOT NULL,
    status        text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Paid', 'Cancelled', 'Reversed')),
    accountid     integer REFERENCES livestockcashaccounts(accountid),
    paydate       date,
    notes         text,
    templateid    integer REFERENCES livestockpaytemplates(templateid),
    runid         integer REFERENCES livestockpayruns(runid),
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    updatedat     timestamp,
    updatedby     text,
    approvedat    timestamp,
    approvedby    text,
    reopenedat    timestamp,
    reopenedby    text,
    reopenreason  text,
    paidat        timestamp,
    paidby        text,
    cancelledat   timestamp,
    cancelledby   text,
    cancelreason  text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text,
    CHECK (periodend >= periodstart)
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockpayrolls_number ON livestockpayrolls (farmid, runnumber);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockpayrolls_run ON livestockpayrolls (runid) WHERE runid IS NOT NULL;

CREATE TABLE IF NOT EXISTS livestockpayrolllines (
    lineid         serial PRIMARY KEY,
    payrollid      integer NOT NULL REFERENCES livestockpayrolls(payrollid) ON DELETE CASCADE,
    staffid        integer NOT NULL REFERENCES livestockstaff(staffid),
    basic          numeric(14,2) NOT NULL DEFAULT 0 CHECK (basic >= 0),
    days           numeric(6,2),
    dailyrate      numeric(14,2),
    commission     numeric(14,2) NOT NULL DEFAULT 0 CHECK (commission >= 0),
    bonus          numeric(14,2) NOT NULL DEFAULT 0 CHECK (bonus >= 0),
    deductionitems jsonb NOT NULL DEFAULT '[]'::jsonb,           -- [{description, amount}]
    loanrepayment  numeric(14,2) NOT NULL DEFAULT 0 CHECK (loanrepayment >= 0),
    loanid         integer REFERENCES livestockstaffloans(loanid),
    keepcredit     numeric(14,2) NOT NULL DEFAULT 0 CHECK (keepcredit >= 0),
    method         text,
    notes          text
);

-- Copy every 463 pay run in as a Paid payroll, so the page lists them.
INSERT INTO livestockpayrolls (farmid, runnumber, periodstart, periodend, status, accountid, paydate, notes, runid, createdat, createdby,
                               paidat, paidby, reversedat, reversedby, reversereason)
SELECT r.farmid, 'PR-' || lpad(row_number() OVER (PARTITION BY r.farmid ORDER BY r.paydate, r.runid)::text, 4, '0'),
       r.periodstart, r.periodend, CASE WHEN r.reversedat IS NULL THEN 'Paid' ELSE 'Reversed' END, r.accountid, r.paydate, r.notes,
       r.runid, r.createdat, r.createdby, r.createdat, r.createdby, r.reversedat, r.reversedby, r.reversereason
FROM livestockpayruns r
WHERE NOT EXISTS (SELECT 1 FROM livestockpayrolls p WHERE p.runid = r.runid);
INSERT INTO livestockpayrolllines (payrollid, staffid, basic, days, deductionitems, loanrepayment)
SELECT p.payrollid, l.staffid, l.gross, l.days,
       CASE WHEN l.deductions > 0 THEN jsonb_build_array(jsonb_build_object('description', 'Deductions', 'amount', l.deductions)) ELSE '[]'::jsonb END,
       l.loanrepayment
FROM livestockpaylines l JOIN livestockpayrolls p ON p.runid = l.runid
WHERE NOT EXISTS (SELECT 1 FROM livestockpayrolllines x WHERE x.payrollid = p.payrollid);
UPDATE livestockpaylines SET basic = gross WHERE basic = 0 AND gross > 0;

CREATE OR REPLACE FUNCTION public.fnlivestock_dedsum(p_items jsonb)
 RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$
    SELECT COALESCE(SUM(NULLIF(x->>'amount', '')::numeric), 0) FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) x;
$f$;

-- Gross, deductions and net of one payroll line.
CREATE OR REPLACE FUNCTION public.fnlivestock_paylinegross(l livestockpayrolllines)
 RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$
    SELECT round(l.basic + COALESCE(l.days, 0) * COALESCE(l.dailyrate, 0) + l.commission + l.bonus, 2);
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_payrolljson(p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'payrollId', p.payrollid, 'runNumber', p.runnumber, 'periodStart', p.periodstart, 'periodEnd', p.periodend,
        'status', p.status, 'accountId', p.accountid, 'accountName', a.name, 'payDate', p.paydate, 'notes', p.notes,
        'templateId', p.templateid, 'templateName', t.name, 'runId', p.runid,
        'gross', x.gross, 'deductions', x.ded, 'loanRepayments', x.loan, 'keptAsCredit', x.keep, 'net', x.gross - x.ded - x.loan - x.keep,
        'staffCount', x.n,
        'createdAt', p.createdat, 'createdBy', p.createdby, 'updatedAt', p.updatedat, 'approvedAt', p.approvedat, 'approvedBy', p.approvedby,
        'reopenedAt', p.reopenedat, 'reopenReason', p.reopenreason, 'paidAt', p.paidat, 'paidBy', p.paidby,
        'cancelledAt', p.cancelledat, 'cancelReason', p.cancelreason, 'reversedAt', p.reversedat, 'reverseReason', p.reversereason,
        'lines', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'lineId', l.lineid, 'staffId', l.staffid, 'staffName', s.name, 'role', s.role, 'basic', l.basic, 'days', l.days,
                'dailyRate', l.dailyrate, 'commission', l.commission, 'bonus', l.bonus, 'deductionItems', l.deductionitems,
                'otherDeductions', fnlivestock_dedsum(l.deductionitems), 'loanRepayment', l.loanrepayment, 'loanId', l.loanid,
                'keepCredit', l.keepcredit, 'method', l.method, 'notes', l.notes,
                'gross', fnlivestock_paylinegross(l),
                'net', fnlivestock_paylinegross(l) - fnlivestock_dedsum(l.deductionitems) - l.loanrepayment - l.keepcredit,
                'owesOnLoans', fnlivestock_staffowes(l.staffid)) ORDER BY lower(s.name)), '[]'::jsonb)
            FROM livestockpayrolllines l JOIN livestockstaff s ON s.staffid = l.staffid WHERE l.payrollid = p.payrollid))
    FROM livestockpayrolls p
    LEFT JOIN livestockcashaccounts a ON a.accountid = p.accountid
    LEFT JOIN livestockpaytemplates t ON t.templateid = p.templateid
    CROSS JOIN LATERAL (SELECT COALESCE(SUM(fnlivestock_paylinegross(l)), 0) AS gross,
                               COALESCE(SUM(fnlivestock_dedsum(l.deductionitems)), 0) AS ded,
                               COALESCE(SUM(l.loanrepayment), 0) AS loan, COALESCE(SUM(l.keepcredit), 0) AS keep, count(*) AS n
                        FROM livestockpayrolllines l WHERE l.payrollid = p.payrollid) x
    WHERE p.payrollid = p_id;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockpayroll_list(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(fnlivestock_payrolljson(p.payrollid) ORDER BY p.periodstart DESC, p.payrollid DESC), '[]'::jsonb)
    FROM livestockpayrolls p
    WHERE p.farmid = p_farmid AND (NULLIF(p_filter->>'status', '') IS NULL OR p.status = p_filter->>'status');
$f$;

CREATE OR REPLACE FUNCTION public.splivestockpayroll_get(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM livestockpayrolls WHERE payrollid = p_id AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That payroll was not found.' USING ERRCODE = 'P0001';
    END IF;
    RETURN fnlivestock_payrolljson(p_id);
END
$f$;

-- Writes the lines of a draft (replacing what was there), with every check.
CREATE OR REPLACE FUNCTION public.fnlivestock_payrolllines_write(p_farmid text, p_id integer, p_lines jsonb, p_start date, p_end date)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_l jsonb; v_s livestockstaff%ROWTYPE; v_row livestockpayrolllines%ROWTYPE; v_net numeric; v_loan integer;
BEGIN
    DELETE FROM livestockpayrolllines WHERE payrollid = p_id;
    IF jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Add the people being paid.' USING ERRCODE = 'P0001';
    END IF;
    FOR v_l IN SELECT * FROM jsonb_array_elements(p_lines) LOOP
        SELECT * INTO v_s FROM livestockstaff WHERE staffid = NULLIF(v_l->>'staffId', '')::int AND farmid = p_farmid;
        IF NOT FOUND THEN RAISE EXCEPTION 'A person on the payroll was not found.' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM livestockpayrolllines x WHERE x.payrollid = p_id AND x.staffid = v_s.staffid) THEN
            RAISE EXCEPTION '% is on this payroll twice.', v_s.name USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM livestockpaylines l JOIN livestockpayruns r ON r.runid = l.runid
                   WHERE l.staffid = v_s.staffid AND r.reversedat IS NULL AND r.periodstart <= p_end AND r.periodend >= p_start) THEN
            RAISE EXCEPTION '% has already been paid for part of this period.', v_s.name USING ERRCODE = 'P0001';
        END IF;
        v_loan := NULLIF(v_l->>'loanId', '')::int;
        IF v_loan IS NOT NULL AND NOT EXISTS (SELECT 1 FROM livestockstaffloans WHERE loanid = v_loan AND staffid = v_s.staffid) THEN
            RAISE EXCEPTION 'That loan is not %''s.', v_s.name USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO livestockpayrolllines (payrollid, staffid, basic, days, dailyrate, commission, bonus, deductionitems, loanrepayment,
                                           loanid, keepcredit, method, notes)
        VALUES (p_id, v_s.staffid, COALESCE(NULLIF(v_l->>'basic', '')::numeric, 0), NULLIF(v_l->>'days', '')::numeric,
                NULLIF(v_l->>'dailyRate', '')::numeric, COALESCE(NULLIF(v_l->>'commission', '')::numeric, 0),
                COALESCE(NULLIF(v_l->>'bonus', '')::numeric, 0),
                COALESCE((SELECT jsonb_agg(jsonb_build_object('description', COALESCE(NULLIF(btrim(d->>'description'), ''), 'Deduction'),
                                  'amount', round(NULLIF(d->>'amount', '')::numeric, 2)))
                          FROM jsonb_array_elements(COALESCE(v_l->'deductionItems', '[]'::jsonb)) d
                          WHERE COALESCE(NULLIF(d->>'amount', '')::numeric, 0) > 0), '[]'::jsonb),
                COALESCE(NULLIF(v_l->>'loanRepayment', '')::numeric, 0), v_loan,
                COALESCE(NULLIF(v_l->>'keepCredit', '')::numeric, 0), NULLIF(btrim(v_l->>'method'), ''), NULLIF(btrim(v_l->>'notes'), ''))
        RETURNING * INTO v_row;
        IF fnlivestock_dedsum(v_row.deductionitems) < 0 OR COALESCE(v_row.days, 0) < 0 OR COALESCE(v_row.dailyrate, 0) < 0 THEN
            RAISE EXCEPTION 'Pay amounts cannot be negative (%).', v_s.name USING ERRCODE = 'P0001';
        END IF;
        IF v_row.loanrepayment > fnlivestock_staffowes(v_s.staffid) THEN
            RAISE EXCEPTION '% owes only % on loans, so no more than that can be taken from pay.', v_s.name,
                to_char(fnlivestock_staffowes(v_s.staffid), 'FM999,999,990.00') USING ERRCODE = 'P0001';
        END IF;
        v_net := fnlivestock_paylinegross(v_row) - fnlivestock_dedsum(v_row.deductionitems) - v_row.loanrepayment - v_row.keepcredit;
        IF v_net < 0 THEN RAISE EXCEPTION 'Deductions for % are more than the pay.', v_s.name USING ERRCODE = 'P0001'; END IF;
    END LOOP;
END
$f$;

-- Creates (p_id NULL) or changes a draft. p_p: {periodStart, periodEnd, accountId, notes, templateId, lines: [...]}
CREATE OR REPLACE FUNCTION public.splivestockpayroll_save(p_farmid text, p_id integer, p_p jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_start date := NULLIF(p_p->>'periodStart', '')::date; v_end date := NULLIF(p_p->>'periodEnd', '')::date; v_id integer;
BEGIN
    IF v_start IS NULL OR v_end IS NULL OR v_end < v_start THEN
        RAISE EXCEPTION 'Enter the period the pay is for.' USING ERRCODE = 'P0001';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO livestockpayrolls (farmid, runnumber, periodstart, periodend, accountid, notes, templateid, createdby)
        VALUES (p_farmid, fnlivestock_nextnumber('livestockpayrolls', 'runnumber', p_farmid, 'PR'), v_start, v_end,
                NULLIF(p_p->>'accountId', '')::int, NULLIF(btrim(p_p->>'notes'), ''), NULLIF(p_p->>'templateId', '')::int, p_by)
        RETURNING payrollid INTO v_id;
    ELSE
        UPDATE livestockpayrolls SET periodstart = v_start, periodend = v_end, accountid = NULLIF(p_p->>'accountId', '')::int,
            notes = NULLIF(btrim(p_p->>'notes'), ''), updatedat = (now() at time zone 'utc'), updatedby = p_by
        WHERE payrollid = p_id AND farmid = p_farmid AND status = 'Draft'
        RETURNING payrollid INTO v_id;
        IF v_id IS NULL THEN RAISE EXCEPTION 'Only a draft payroll can be changed. Reopen it first.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    PERFORM fnlivestock_payrolllines_write(p_farmid, v_id, p_p->'lines', v_start, v_end);
    RETURN fnlivestock_payrolljson(v_id);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockpayroll_delete(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    DELETE FROM livestockpayrolls WHERE payrollid = p_id AND farmid = p_farmid AND status = 'Draft';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft payroll can be deleted.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- Draft -> Approved, Approved -> Draft (reopen), Draft/Approved -> Cancelled.
CREATE OR REPLACE FUNCTION public.splivestockpayroll_setstatus(p_farmid text, p_id integer, p_action text, p_reason text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_p livestockpayrolls%ROWTYPE;
BEGIN
    SELECT * INTO v_p FROM livestockpayrolls WHERE payrollid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That payroll was not found.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'approve' THEN
        IF v_p.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft can be approved.' USING ERRCODE = 'P0001'; END IF;
        IF NOT EXISTS (SELECT 1 FROM livestockpayrolllines WHERE payrollid = p_id) THEN
            RAISE EXCEPTION 'Add the people being paid first.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE livestockpayrolls SET status = 'Approved', approvedat = (now() at time zone 'utc'), approvedby = p_by WHERE payrollid = p_id;
    ELSIF p_action = 'reopen' THEN
        IF v_p.status <> 'Approved' THEN RAISE EXCEPTION 'Only an approved payroll can be reopened.' USING ERRCODE = 'P0001'; END IF;
        IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is reopened.' USING ERRCODE = 'P0001'; END IF;
        UPDATE livestockpayrolls SET status = 'Draft', approvedat = NULL, approvedby = NULL, reopenedat = (now() at time zone 'utc'),
            reopenedby = p_by, reopenreason = btrim(p_reason) WHERE payrollid = p_id;
    ELSIF p_action = 'cancel' THEN
        IF v_p.status NOT IN ('Draft', 'Approved') THEN RAISE EXCEPTION 'A paid payroll is reversed, not cancelled.' USING ERRCODE = 'P0001'; END IF;
        IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is cancelled.' USING ERRCODE = 'P0001'; END IF;
        UPDATE livestockpayrolls SET status = 'Cancelled', cancelledat = (now() at time zone 'utc'), cancelledby = p_by,
            cancelreason = btrim(p_reason) WHERE payrollid = p_id;
    ELSE
        RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
    RETURN fnlivestock_payrolljson(p_id);
END
$f$;

-- Approved -> Paid: writes the 463 pay run (what reports read), the net out of
-- the account, loan repayments (to the chosen loan, else oldest first) and
-- the part kept as employee credit. p_d: {payDate, accountId}
CREATE OR REPLACE FUNCTION public.splivestockpayroll_pay(p_farmid text, p_id integer, p_d jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v_p livestockpayrolls%ROWTYPE; v_pay date := COALESCE(NULLIF(p_d->>'payDate', '')::date, (now() at time zone 'utc')::date);
    v_acc integer; v_run integer; l livestockpayrolllines%ROWTYPE; v_gross numeric; v_ded numeric; v_net numeric; v_tot numeric := 0;
    v_left numeric; v_take numeric; ln record; v_name text;
BEGIN
    SELECT * INTO v_p FROM livestockpayrolls WHERE payrollid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_p.status <> 'Approved' THEN RAISE EXCEPTION 'Only an approved payroll can be paid.' USING ERRCODE = 'P0001'; END IF;
    v_acc := COALESCE(NULLIF(p_d->>'accountId', '')::int, v_p.accountid);
    IF v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account the pay comes out of.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestockpayruns (farmid, periodstart, periodend, paydate, accountid, notes, createdby)
    VALUES (p_farmid, v_p.periodstart, v_p.periodend, v_pay, v_acc, COALESCE(v_p.notes, v_p.runnumber), p_by)
    RETURNING runid INTO v_run;
    FOR l IN SELECT * FROM livestockpayrolllines WHERE payrollid = p_id ORDER BY lineid LOOP
        SELECT name INTO v_name FROM livestockstaff WHERE staffid = l.staffid;
        IF EXISTS (SELECT 1 FROM livestockpaylines pl JOIN livestockpayruns r ON r.runid = pl.runid
                   WHERE pl.staffid = l.staffid AND r.reversedat IS NULL AND r.runid <> v_run
                     AND r.periodstart <= v_p.periodend AND r.periodend >= v_p.periodstart) THEN
            RAISE EXCEPTION '% has already been paid for part of this period.', v_name USING ERRCODE = 'P0001';
        END IF;
        IF l.loanrepayment > fnlivestock_staffowes(l.staffid) THEN
            RAISE EXCEPTION '% now owes only % on loans. Reopen the payroll and change the deduction.', v_name,
                to_char(fnlivestock_staffowes(l.staffid), 'FM999,999,990.00') USING ERRCODE = 'P0001';
        END IF;
        v_gross := fnlivestock_paylinegross(l);
        v_ded := fnlivestock_dedsum(l.deductionitems);
        v_net := v_gross - v_ded - l.loanrepayment - l.keepcredit;
        INSERT INTO livestockpaylines (runid, staffid, days, gross, deductions, loanrepayment, net, notes,
                                       basic, dailyrate, commission, bonus, keepcredit, method, deductionitems)
        VALUES (v_run, l.staffid, l.days, v_gross, v_ded, l.loanrepayment, v_net, l.notes,
                l.basic, l.dailyrate, l.commission, l.bonus, l.keepcredit, l.method, l.deductionitems);
        -- Loan deduction: the chosen loan first, then the oldest.
        v_left := l.loanrepayment;
        FOR ln IN SELECT sl.loanid FROM livestockstaffloans sl
                  WHERE sl.staffid = l.staffid AND fnlivestock_loanoutstanding(sl.loanid) > 0
                  ORDER BY (sl.loanid = l.loanid) DESC, sl.loandate, sl.loanid LOOP
            EXIT WHEN v_left <= 0;
            v_take := LEAST(v_left, fnlivestock_loanoutstanding(ln.loanid));
            INSERT INTO livestockstaffloanrepayments (farmid, staffid, repaydate, amount, sourcetype, sourceid, createdby, loanid, method)
            VALUES (p_farmid, l.staffid, v_pay, v_take, 'PayRun', v_run, p_by, ln.loanid, 'Payroll');
            v_left := v_left - v_take;
        END LOOP;
        IF l.keepcredit > 0 THEN
            INSERT INTO livestockemployeecredits (farmid, entrynumber, staffid, entrydate, kind, amount, note, sourcetype, sourceid, createdby)
            VALUES (p_farmid, fnlivestock_nextnumber('livestockemployeecredits', 'entrynumber', p_farmid, 'EC'), l.staffid, v_pay,
                    'PayrollSaving', l.keepcredit, 'Kept from ' || v_p.runnumber, 'PayRun', v_run, p_by);
        END IF;
        v_tot := v_tot + v_net;
    END LOOP;
    IF v_tot > 0 THEN
        PERFORM splivestockcash_post(p_farmid, v_acc, v_pay, -v_tot, 'Payroll',
            v_p.runnumber || ': pay ' || to_char(v_p.periodstart, 'DD Mon') || ' – ' || to_char(v_p.periodend, 'DD Mon YYYY'),
            p_by, 'PayRun', v_run);
    END IF;
    UPDATE livestockpayrolls SET status = 'Paid', runid = v_run, accountid = v_acc, paydate = v_pay,
        paidat = (now() at time zone 'utc'), paidby = p_by WHERE payrollid = p_id;
    RETURN fnlivestock_payrolljson(p_id);
END
$f$;

-- Paid -> Reversed: the 463 reversal (cash back, loan repayments undone) and
-- the part kept as employee credit undone.
CREATE OR REPLACE FUNCTION public.splivestockpayroll_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_p livestockpayrolls%ROWTYPE; r record;
BEGIN
    SELECT * INTO v_p FROM livestockpayrolls WHERE payrollid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_p.status <> 'Paid' THEN RAISE EXCEPTION 'Only a paid payroll can be reversed.' USING ERRCODE = 'P0001'; END IF;
    FOR r IN SELECT staffid, SUM(amount) AS kept FROM livestockemployeecredits
             WHERE sourcetype = 'PayRun' AND sourceid = v_p.runid AND reversedat IS NULL GROUP BY staffid LOOP
        IF fnlivestock_employeecredit(r.staffid) < r.kept THEN
            RAISE EXCEPTION 'Some of the pay kept as credit has been paid out. Reverse that payout first.' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    PERFORM splivestockpayrun_reverse(p_farmid, v_p.runid, p_reason, p_by);
    UPDATE livestockemployeecredits SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE sourcetype = 'PayRun' AND sourceid = v_p.runid AND reversedat IS NULL;
    UPDATE livestockpayrolls SET status = 'Reversed', reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE payrollid = p_id;
    RETURN fnlivestock_payrolljson(p_id);
END
$f$;

-- Templates ------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockpaytemplate_list(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('templateId', t.templateid, 'name', t.name, 'accountId', t.accountid,
        'accountName', a.name, 'notes', t.notes, 'lines', t.lines, 'staffCount', jsonb_array_length(t.lines),
        'lastUsed', (SELECT max(p.periodend) FROM livestockpayrolls p WHERE p.templateid = t.templateid AND p.status <> 'Cancelled'))
        ORDER BY lower(t.name)), '[]'::jsonb)
    FROM livestockpaytemplates t LEFT JOIN livestockcashaccounts a ON a.accountid = t.accountid
    WHERE t.farmid = p_farmid AND t.isactive;
$f$;

-- p_t: {name, accountId, notes, lines: [payroll line shape]}
CREATE OR REPLACE FUNCTION public.splivestockpaytemplate_save(p_farmid text, p_id integer, p_t jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_name text := btrim(COALESCE(p_t->>'name', ''));
BEGIN
    IF v_name = '' THEN RAISE EXCEPTION 'Name the template.' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_array_length(COALESCE(p_t->'lines', '[]'::jsonb)) = 0 THEN RAISE EXCEPTION 'Add the people it pays.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_t->'lines') x
               WHERE NOT EXISTS (SELECT 1 FROM livestockstaff s WHERE s.staffid = NULLIF(x->>'staffId', '')::int AND s.farmid = p_farmid)) THEN
        RAISE EXCEPTION 'A person on the template was not found.' USING ERRCODE = 'P0001';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO livestockpaytemplates (farmid, name, accountid, notes, lines, createdby)
        VALUES (p_farmid, v_name, NULLIF(p_t->>'accountId', '')::int, NULLIF(btrim(p_t->>'notes'), ''), p_t->'lines', p_by)
        RETURNING templateid INTO v_id;
    ELSE
        UPDATE livestockpaytemplates SET name = v_name, accountid = NULLIF(p_t->>'accountId', '')::int, notes = NULLIF(btrim(p_t->>'notes'), ''),
            lines = p_t->'lines', updatedat = (now() at time zone 'utc'), updatedby = p_by
        WHERE templateid = p_id AND farmid = p_farmid AND isactive
        RETURNING templateid INTO v_id;
        IF v_id IS NULL THEN RAISE EXCEPTION 'That template was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockpaytemplate_delete(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    UPDATE livestockpaytemplates SET isactive = FALSE, updatedat = (now() at time zone 'utc'), updatedby = p_by
    WHERE templateid = p_id AND farmid = p_farmid AND isactive;
    IF NOT FOUND THEN RAISE EXCEPTION 'That template was not found.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- A new draft payroll from a template. Loan deductions are the template's, or
-- each person's default deduction, never more than they owe.
CREATE OR REPLACE FUNCTION public.splivestockpayroll_fromtemplate(p_farmid text, p_templateid integer, p_start date, p_end date, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_t livestockpaytemplates%ROWTYPE; v_lines jsonb;
BEGIN
    SELECT * INTO v_t FROM livestockpaytemplates WHERE templateid = p_templateid AND farmid = p_farmid AND isactive;
    IF NOT FOUND THEN RAISE EXCEPTION 'That template was not found.' USING ERRCODE = 'P0001'; END IF;
    SELECT jsonb_agg(x || jsonb_build_object('loanRepayment', LEAST(
                COALESCE(NULLIF(x->>'loanRepayment', '')::numeric,
                         (SELECT SUM(COALESCE(l.defaultdeduction, 0)) FROM livestockstaffloans l
                          WHERE l.staffid = (x->>'staffId')::int AND fnlivestock_loanoutstanding(l.loanid) > 0 AND l.repaymentmethod <> 'Cash'), 0),
                fnlivestock_staffowes((x->>'staffId')::int))))
      INTO v_lines
    FROM jsonb_array_elements(v_t.lines) x
    WHERE EXISTS (SELECT 1 FROM livestockstaff s WHERE s.staffid = (x->>'staffId')::int AND s.isactive);
    RETURN splivestockpayroll_save(p_farmid, NULL, jsonb_build_object('periodStart', p_start, 'periodEnd', p_end,
        'accountId', v_t.accountid, 'notes', v_t.notes, 'templateId', v_t.templateid, 'lines', COALESCE(v_lines, '[]'::jsonb)), p_by);
END
$f$;

-- ---------------------------------------------------------------------------
-- The 463 entry points now go through the new paths, so nothing writes a
-- repayment without its loan or a pay run without its payroll.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockstaffloan_post(p_farmid text, p_l jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
    RETURN (splivestockemployeeloan_create(p_farmid, jsonb_build_object('staffId', p_l->'staffId', 'date', p_l->'date',
        'amount', p_l->'amount', 'purpose', p_l->'reason', 'accountId', p_l->'accountId', 'handOverNow', TRUE,
        'loanType', 'SalaryAdvance'), p_by)->>'loanId')::int;
END
$f$;

-- Cash repaid by a person: oldest loans first.
CREATE OR REPLACE FUNCTION public.splivestockstaffloan_repay(p_farmid text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_staff integer := NULLIF(p_r->>'staffId', '')::int; v_left numeric := round(NULLIF(p_r->>'amount', '')::numeric, 2);
        v_take numeric; v_first integer; v_id integer; ln record;
BEGIN
    IF v_left IS NULL OR v_left <= 0 THEN RAISE EXCEPTION 'Enter the amount repaid.' USING ERRCODE = 'P0001'; END IF;
    IF v_left > fnlivestock_staffowes(v_staff) THEN
        RAISE EXCEPTION 'This person owes only %.', to_char(fnlivestock_staffowes(v_staff), 'FM999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    FOR ln IN SELECT loanid FROM livestockstaffloans WHERE staffid = v_staff AND farmid = p_farmid AND fnlivestock_loanoutstanding(loanid) > 0
              ORDER BY loandate, loanid LOOP
        EXIT WHEN v_left <= 0;
        v_take := LEAST(v_left, fnlivestock_loanoutstanding(ln.loanid));
        v_id := splivestockemployeeloan_repay(p_farmid, p_r || jsonb_build_object('loanId', ln.loanid, 'amount', v_take), p_by);
        v_first := COALESCE(v_first, v_id);
        v_left := v_left - v_take;
    END LOOP;
    RETURN v_first;
END
$f$;

-- One-step pay run (463's body shape): a payroll, approved and paid at once.
CREATE OR REPLACE FUNCTION public.splivestockpayrun_post(p_farmid text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_p jsonb;
BEGIN
    v_p := splivestockpayroll_save(p_farmid, NULL, jsonb_build_object('periodStart', p_r->'periodStart', 'periodEnd', p_r->'periodEnd',
        'accountId', p_r->'accountId', 'notes', p_r->'notes',
        'lines', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', l->'staffId', 'basic', l->'gross', 'days', l->'days',
                    'deductionItems', jsonb_build_array(jsonb_build_object('description', 'Deductions', 'amount', l->'deductions')),
                    'loanRepayment', l->'loanRepayment', 'notes', l->'notes')), '[]'::jsonb)
                  FROM jsonb_array_elements(COALESCE(p_r->'lines', '[]'::jsonb)) l)), p_by);
    PERFORM splivestockpayroll_setstatus(p_farmid, (v_p->>'payrollId')::int, 'approve', NULL, p_by);
    v_p := splivestockpayroll_pay(p_farmid, (v_p->>'payrollId')::int, jsonb_build_object('payDate', p_r->'payDate', 'accountId', p_r->'accountId'), p_by);
    RETURN (v_p->>'runId')::int;
END
$f$;

-- ===========================================================================
-- 4. Expenses: wages owed is a staff cost not yet paid.
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.splivestockexpense_listfull(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(r ORDER BY (r->>'date') DESC, r->>'source', (r->>'id')::int DESC), '[]'::jsonb) FROM (
        SELECT CASE WHEN e->>'source' = 'Paid' THEN e || jsonb_build_object(
                    'paymentMethod', x.method, 'hasReceipt', x.receiptimage IS NOT NULL, 'supplierId', x.supplierid,
                    'accountId', x.accountid, 'paidTo', x.paidto, 'updatedAt', x.updatedat)
                WHEN e->>'purchaseId' IS NOT NULL THEN e || jsonb_build_object(
                    'supplierId', (SELECT supplierid FROM livestockpurchases WHERE purchaseid = (e->>'purchaseId')::int))
                WHEN e->>'source' = 'PayRun' THEN e || jsonb_build_object(
                    'reference', (SELECT runnumber FROM livestockpayrolls p WHERE p.runid = (e->>'sourceId')::int))
                ELSE e END AS r
        FROM jsonb_array_elements(splivestockexpense_list(p_farmid, p_filter)) e
        LEFT JOIN livestockexpenses x ON e->>'source' = 'Paid' AND x.expenseid = (e->>'id')::int
        UNION ALL
        SELECT jsonb_build_object('source', 'InternalUse', 'costKind', 'Used', 'id', u.internaluseid, 'sourceId', u.internaluseid,
            'date', u.usedate, 'category', 'Internal use',
            'description', i.name || ' × ' || trim_scale(u.quantity) || ' ' || i.unit || COALESCE(' · ' || u.recipient, ''),
            'amount', u.totalcost, 'groupId', NULL, 'groupName', NULL, 'accountName', NULL, 'payee', u.recipient,
            'reference', u.usenumber, 'purchaseId', NULL, 'paid', NULL, 'owed', NULL, 'payStatus', NULL,
            'createdBy', u.postedby, 'reversedAt', u.reversedat, 'reverseReason', u.reversereason)
        FROM livestockinternaluse u JOIN livestockitems i ON i.itemid = u.itemid
        WHERE u.farmid = p_farmid AND u.status IN ('Posted', 'Reversed')
          AND (NULLIF(p_filter->>'from', '') IS NULL OR u.usedate >= (p_filter->>'from')::date)
          AND (NULLIF(p_filter->>'to', '') IS NULL OR u.usedate <= (p_filter->>'to')::date)
          AND (NULLIF(p_filter->>'category', '') IS NULL OR p_filter->>'category' = 'Internal use')
          AND NULLIF(p_filter->>'groupId', '') IS NULL
        UNION ALL
        SELECT jsonb_build_object('source', 'WagesOwed', 'costKind', 'Spent', 'id', c.entryid, 'sourceId', c.entryid,
            'date', c.entrydate, 'category', 'Staff pay', 'description', 'Wages owed to ' || s.name || COALESCE(' · ' || c.note, ''),
            'amount', c.amount, 'groupId', NULL, 'groupName', NULL, 'accountName', NULL, 'payee', s.name,
            'reference', c.entrynumber, 'purchaseId', NULL, 'paid', 0, 'owed', CASE WHEN c.reversedat IS NULL THEN c.amount ELSE 0 END,
            'payStatus', CASE WHEN c.reversedat IS NULL THEN 'Unpaid' ELSE 'Reversed' END,
            'createdBy', c.createdby, 'reversedAt', c.reversedat, 'reverseReason', c.reversereason)
        FROM livestockemployeecredits c JOIN livestockstaff s ON s.staffid = c.staffid
        WHERE c.farmid = p_farmid AND c.kind = 'WagesOwed'
          AND (NULLIF(p_filter->>'from', '') IS NULL OR c.entrydate >= (p_filter->>'from')::date)
          AND (NULLIF(p_filter->>'to', '') IS NULL OR c.entrydate <= (p_filter->>'to')::date)
          AND (NULLIF(p_filter->>'category', '') IS NULL OR p_filter->>'category' = 'Staff pay')
          AND NULLIF(p_filter->>'groupId', '') IS NULL
    ) z;
$f$;

DO $iam$
DECLARE v integer := 0;
BEGIN
    v := v + splivestock_iammirror('employee-loans', 'employee-loans', 'Finance', 'Employee Loans & Advances',
            'Money advanced or lent to staff, and its repayment in cash or from pay.', 86);
    v := v + splivestock_iammirror('employee-credit', 'employee-credit', 'Finance', 'Employee Credit',
            'Money the farm keeps for staff (pay kept, wages owed, deposits) and pays out later.', 87);
    RAISE NOTICE '597: % livestock permission key(s) added.', v;
END
$iam$;

COMMIT;
