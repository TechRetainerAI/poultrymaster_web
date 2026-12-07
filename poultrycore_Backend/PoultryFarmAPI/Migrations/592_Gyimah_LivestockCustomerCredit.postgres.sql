-- 592: Livestock customer credit, like poultry's (351/363/367).
--
-- Credit is money the farm RECEIVED and still holds for a customer:
--     credit of a payment = amount - what it is set against - what was refunded
-- It is never stored, always worked out. It comes from:
--   * a payment bigger than what it was set against, or set against nothing
--     (a customer advance) -- allowed on the customer side since 590
--   * a reversed sale whose money the farm KEEPS (KeepAsCredit): the sale's
--     allocations are released (moved to livestockcustomerallocations_released,
--     so every reader of the live table is unchanged) and the payment's money
--     becomes credit again
--   * credit added by hand (kind on the payment row, 590):
--       OpeningCredit  held before the farm used the system. No cash.
--       Deposit        paid in advance. Real cash in.
--       CreditNote     goodwill credit. No cash; a cost on Profit & Loss.
-- It is used by:
--   * applying it to a sale: a new allocation from the credit's payment, no cash
--   * a refund: real money out of an account (livestockcustomerrefunds)
--
-- Sale reversal (splivestocksale_reverse2) asks what to do with money already
-- paid: KeepAsCredit (needs a customer) or ReversePayment (money goes back out).
-- splivestocksale_reversalpreview shows it before it is done.
--
-- The API answers poultry's credit routes (lib/api/customer-credit.ts) under
-- api/Livestock/customer-payments, so the poultry Customer Credits page and its
-- dialogs work unchanged. Their DTOs name ids poultryPaymentId /
-- poultryCashAccountId; those keys carry livestock ids here.
-- Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS livestockcustomerallocations_released (
    allocationid integer PRIMARY KEY,
    paymentid    integer NOT NULL REFERENCES livestockcustomerpayments(paymentid),
    saleid       integer NOT NULL REFERENCES livestocksales(saleid),
    amount       numeric(14,2) NOT NULL,
    releasedat   timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    releasedby   text,
    reason       text
);
CREATE INDEX IF NOT EXISTS ixlivestockcustallocrel_payment ON livestockcustomerallocations_released (paymentid);

CREATE TABLE IF NOT EXISTS livestockcustomerrefunds (
    refundid      serial PRIMARY KEY,
    farmid        text NOT NULL,
    refundnumber  text,
    customerid    integer NOT NULL REFERENCES customer(customerid),
    refunddate    date NOT NULL,
    amount        numeric(14,2) NOT NULL CHECK (amount > 0),
    accountid     integer NOT NULL REFERENCES livestockcashaccounts(accountid),
    method        text,
    reason        text NOT NULL,
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text,
    reversaldate  date
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcustomerrefunds_number ON livestockcustomerrefunds (farmid, refundnumber);

-- Which credits (payments) a refund took its money from.
CREATE TABLE IF NOT EXISTS livestockcustomerrefundlines (
    refundid  integer NOT NULL REFERENCES livestockcustomerrefunds(refundid),
    paymentid integer NOT NULL REFERENCES livestockcustomerpayments(paymentid),
    amount    numeric(14,2) NOT NULL CHECK (amount > 0),
    PRIMARY KEY (refundid, paymentid)
);
CREATE INDEX IF NOT EXISTS ixlivestockcustrefundlines_payment ON livestockcustomerrefundlines (paymentid);

-- An allocation made by APPLYING credit (no money moved at that moment), as
-- opposed to one made when the payment was received.
ALTER TABLE livestockcustomerallocations ADD COLUMN IF NOT EXISTS fromcredit boolean NOT NULL DEFAULT FALSE;
ALTER TABLE livestockcustomerallocations_released ADD COLUMN IF NOT EXISTS fromcredit boolean NOT NULL DEFAULT FALSE;

-- ---------------------------------------------------------------------------
-- 2. What a payment holds
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnlivestock_paymentapplied(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestockcustomerallocations al WHERE al.paymentid = p_paymentid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_paymentrefunded(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(rl.amount), 0) FROM livestockcustomerrefundlines rl
    JOIN livestockcustomerrefunds r ON r.refundid = rl.refundid AND r.reversedat IS NULL
    WHERE rl.paymentid = p_paymentid;
$f$;

-- Credit still held on one payment row (0 once reversed).
CREATE OR REPLACE FUNCTION public.fnlivestock_paymentcredit(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE WHEN p.reversedat IS NOT NULL THEN 0
                ELSE GREATEST(p.amount - fnlivestock_paymentapplied(p.paymentid) - fnlivestock_paymentrefunded(p.paymentid), 0) END
    FROM livestockcustomerpayments p WHERE p.paymentid = p_paymentid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_customercredit(p_farmid text, p_customerid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(fnlivestock_paymentcredit(p.paymentid)), 0) FROM livestockcustomerpayments p
    WHERE p.farmid = p_farmid AND p.customerid = p_customerid AND p.reversedat IS NULL;
$f$;

-- Where a credit came from, ready to show.
CREATE OR REPLACE FUNCTION public.fnlivestock_creditsource(p_paymentid integer)
 RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT CASE p.kind
             WHEN 'OpeningCredit' THEN 'Opening balance'
             WHEN 'Deposit' THEN 'Customer advance'
             WHEN 'CreditNote' THEN 'Credit note'
             ELSE CASE WHEN EXISTS (SELECT 1 FROM livestockcustomerallocations_released r WHERE r.paymentid = p.paymentid)
                       THEN 'Sale reversal - payment kept'
                       WHEN EXISTS (SELECT 1 FROM livestockcustomerallocations al WHERE al.paymentid = p.paymentid)
                       THEN 'Overpayment'
                       ELSE 'Customer advance' END
           END
    FROM livestockcustomerpayments p WHERE p.paymentid = p_paymentid;
$f$;

-- ---------------------------------------------------------------------------
-- 3. Reads (poultry's DTO shapes)
-- ---------------------------------------------------------------------------
-- CustomerCreditSummaryRow[]: customers holding credit.
CREATE OR REPLACE FUNCTION public.splivestockcredit_summary(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', x.customerid, 'customerName', x.name,
               'availableCredit', x.credit, 'paymentCount', x.n, 'outstanding', fnlivestock_customerowes(p_farmid, x.customerid))
               ORDER BY x.credit DESC, x.name), '[]'::jsonb)
    FROM (SELECT p.customerid, c.name, SUM(fnlivestock_paymentcredit(p.paymentid)) AS credit,
                 count(*) FILTER (WHERE fnlivestock_paymentcredit(p.paymentid) > 0) AS n
            FROM livestockcustomerpayments p JOIN customer c ON c.customerid = p.customerid
           WHERE p.farmid = p_farmid AND p.reversedat IS NULL
           GROUP BY p.customerid, c.name) x
    WHERE x.credit > 0;
$f$;

-- CustomerCreditRow[]: the payments holding credit for one customer.
CREATE OR REPLACE FUNCTION public.splivestockcredit_rows(p_farmid text, p_customerid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'poultryPaymentId', p.paymentid, 'paymentGroupId', p.paymentid::text, 'paymentNumber', p.paymentnumber,
        'paymentDate', p.paymentdate, 'amount', p.amount, 'unapplied', fnlivestock_paymentcredit(p.paymentid),
        'sourceType', CASE WHEN p.kind <> 'Payment' THEN p.kind WHEN p.isupfront THEN 'SaleEntry' ELSE 'CustomerBalances' END,
        'saleId', COALESCE((SELECT min(r.saleid) FROM livestockcustomerallocations_released r WHERE r.paymentid = p.paymentid), 0),
        'saleStatus', CASE WHEN EXISTS (SELECT 1 FROM livestockcustomerallocations_released r WHERE r.paymentid = p.paymentid) THEN 'Reversed' END,
        'poultryCashAccountId', p.accountid) ORDER BY p.paymentdate, p.paymentid), '[]'::jsonb)
    FROM livestockcustomerpayments p
    WHERE p.farmid = p_farmid AND p.customerid = p_customerid AND p.reversedat IS NULL
      AND fnlivestock_paymentcredit(p.paymentid) > 0;
$f$;

-- CustomerCreditEvent[]: every payment that holds or held credit.
--   originalAmount = amount - what it settled when it was received (still standing)
--   applied        = credit later set against sales (fromcredit allocations)
CREATE OR REPLACE FUNCTION public.splivestockcredit_events(p_farmid text, p_customerid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(e.j ORDER BY e.d DESC, e.id DESC), '[]'::jsonb) FROM (
        SELECT p.paymentdate AS d, p.paymentid AS id, jsonb_build_object(
            'poultryPaymentId', p.paymentid, 'paymentGroupId', p.paymentid::text, 'paymentNumber', p.paymentnumber,
            'creditDate', p.paymentdate, 'customerId', p.customerid, 'customerName', c.name,
            'source', fnlivestock_creditsource(p.paymentid),
            'sourceType', CASE WHEN p.kind <> 'Payment' THEN p.kind
                               WHEN EXISTS (SELECT 1 FROM livestockcustomerallocations_released r WHERE r.paymentid = p.paymentid) THEN 'SaleReversalCredit'
                               WHEN p.isupfront THEN 'SaleEntry' ELSE 'CustomerBalances' END,
            'saleId', (SELECT min(r.saleid) FROM livestockcustomerallocations_released r WHERE r.paymentid = p.paymentid),
            'saleGroupNo', (SELECT s.reference FROM livestockcustomerallocations_released r JOIN livestocksales s ON s.saleid = r.saleid
                            WHERE r.paymentid = p.paymentid ORDER BY r.allocationid LIMIT 1),
            'reference', p.reference,
            'originalAmount', p.amount - x.settled,
            'applied', x.applied,
            'refunded', x.refunded,
            'available', GREATEST(p.amount - x.settled - x.applied - x.refunded, 0),
            'status', CASE WHEN p.amount - x.settled - x.applied - x.refunded <= 0 AND x.applied = 0 THEN 'Refunded'
                           WHEN p.amount - x.settled - x.applied - x.refunded <= 0 THEN 'Used'
                           WHEN x.applied > 0 OR x.refunded > 0 THEN 'Partly used'
                           ELSE 'Available' END,
            'isManual', p.kind <> 'Payment',
            'poultryCashAccountId', p.accountid) AS j
        FROM livestockcustomerpayments p
        LEFT JOIN customer c ON c.customerid = p.customerid
        CROSS JOIN LATERAL (SELECT
            COALESCE((SELECT SUM(al.amount) FROM livestockcustomerallocations al WHERE al.paymentid = p.paymentid AND NOT al.fromcredit), 0) AS settled,
            COALESCE((SELECT SUM(al.amount) FROM livestockcustomerallocations al WHERE al.paymentid = p.paymentid AND al.fromcredit), 0) AS applied,
            fnlivestock_paymentrefunded(p.paymentid) AS refunded) x
        WHERE p.farmid = p_farmid AND p.reversedat IS NULL AND p.customerid IS NOT NULL
          AND (p_customerid IS NULL OR p.customerid = p_customerid)
          AND p.amount - x.settled > 0
    ) e;
$f$;

-- CustomerRefundRow[].
CREATE OR REPLACE FUNCTION public.splivestockrefund_list(p_farmid text, p_customerid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'refundId', r.refundid, 'refundNumber', r.refundnumber, 'customerId', r.customerid, 'customerName', c.name,
        'amount', r.amount, 'refundDate', r.refunddate, 'poultryCashAccountId', r.accountid, 'accountName', a.name,
        'paymentMethod', r.method, 'reason', r.reason,
        'status', CASE WHEN r.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
        'createdBy', r.createdby, 'createdAt', r.createdat,
        'paymentNumbers', (SELECT string_agg(p.paymentnumber, ', ' ORDER BY p.paymentid) FROM livestockcustomerrefundlines rl
                           JOIN livestockcustomerpayments p ON p.paymentid = rl.paymentid WHERE rl.refundid = r.refundid),
        'reversedAt', r.reversedat, 'reversedBy', r.reversedby, 'reversalReason', r.reversereason, 'reversalDate', r.reversaldate)
        ORDER BY r.refunddate DESC, r.refundid DESC), '[]'::jsonb)
    FROM livestockcustomerrefunds r JOIN customer c ON c.customerid = r.customerid
    JOIN livestockcashaccounts a ON a.accountid = r.accountid
    WHERE r.farmid = p_farmid AND (p_customerid IS NULL OR r.customerid = p_customerid);
$f$;

-- ManualCreditRow[].
CREATE OR REPLACE FUNCTION public.splivestockcredit_manuallist(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'paymentGroupId', p.paymentid::text, 'poultryPaymentId', p.paymentid, 'paymentNumber', p.paymentnumber,
        'kind', p.kind, 'creditDate', p.paymentdate, 'customerId', p.customerid, 'customerName', c.name,
        'amount', p.amount, 'used', fnlivestock_paymentapplied(p.paymentid), 'refunded', fnlivestock_paymentrefunded(p.paymentid),
        'remaining', fnlivestock_paymentcredit(p.paymentid),
        'status', CASE WHEN p.reversedat IS NOT NULL THEN 'Reversed'
                       WHEN fnlivestock_paymentcredit(p.paymentid) <= 0 THEN 'Used'
                       WHEN fnlivestock_paymentapplied(p.paymentid) + fnlivestock_paymentrefunded(p.paymentid) > 0 THEN 'Partly used'
                       ELSE 'Available' END,
        'poultryCashAccountId', p.accountid, 'cashAccountName', a.name, 'paymentMethod', p.method,
        'reference', p.reference, 'reason', p.notes, 'createdBy', p.createdby, 'createdAt', p.createdat,
        'reversedAt', p.reversedat, 'reversalReason', p.reversereason)
        ORDER BY p.paymentdate DESC, p.paymentid DESC), '[]'::jsonb)
    FROM livestockcustomerpayments p JOIN customer c ON c.customerid = p.customerid
    LEFT JOIN livestockcashaccounts a ON a.accountid = p.accountid
    WHERE p.farmid = p_farmid AND p.kind <> 'Payment';
$f$;

-- ---------------------------------------------------------------------------
-- 4. Writes
-- ---------------------------------------------------------------------------
-- Sets a customer's credit against one of their sales, oldest credit first.
-- An allocation only: no new payment, no money in. Returns what was applied.
CREATE OR REPLACE FUNCTION public.splivestockcredit_apply(p_farmid text, p_customerid integer, p_saleid integer, p_amount numeric, p_by text)
 RETURNS numeric LANGUAGE plpgsql AS $f$
DECLARE v_s livestocksales%ROWTYPE; v_owed numeric; v_left numeric := round(p_amount, 2); r record; v_take numeric; v_credit numeric;
BEGIN
    IF v_left IS NULL OR v_left <= 0 THEN
        RAISE EXCEPTION 'Enter the amount of credit to use.' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_s FROM livestocksales WHERE saleid = p_saleid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_s.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That sale was not found or is reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF v_s.customerid IS DISTINCT FROM p_customerid THEN
        RAISE EXCEPTION 'That sale is not this customer''s.' USING ERRCODE = 'P0001';
    END IF;
    v_owed := v_s.total - fnlivestock_salepaid(p_saleid);
    IF v_left > v_owed THEN
        RAISE EXCEPTION 'Only % is still owed on that sale.', to_char(v_owed, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    -- Lock the customer's credit rows so two uses at once cannot spend the same credit.
    PERFORM 1 FROM livestockcustomerpayments WHERE farmid = p_farmid AND customerid = p_customerid AND reversedat IS NULL FOR UPDATE;
    v_credit := fnlivestock_customercredit(p_farmid, p_customerid);
    IF v_left > v_credit THEN
        RAISE EXCEPTION 'This customer holds only % in credit.', to_char(v_credit, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    FOR r IN SELECT p.paymentid, fnlivestock_paymentcredit(p.paymentid) AS c FROM livestockcustomerpayments p
             WHERE p.farmid = p_farmid AND p.customerid = p_customerid AND p.reversedat IS NULL
               AND fnlivestock_paymentcredit(p.paymentid) > 0
             ORDER BY p.paymentdate, p.paymentid LOOP
        EXIT WHEN v_left <= 0;
        v_take := LEAST(v_left, r.c);
        INSERT INTO livestockcustomerallocations (paymentid, saleid, amount, fromcredit) VALUES (r.paymentid, p_saleid, v_take, TRUE);
        v_left := v_left - v_take;
    END LOOP;
    RETURN round(p_amount, 2) - v_left;
END
$f$;

-- Refund: real money out to the customer, out of their credit.
-- p_r: {customerId, amount, poultryCashAccountId, paymentMethod, refundDate, reason, poultryPaymentId?}
CREATE OR REPLACE FUNCTION public.splivestockrefund_post(p_farmid text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_cust integer := NULLIF(p_r->>'customerId', '')::int;
    v_amount numeric := round(NULLIF(p_r->>'amount', '')::numeric, 2);
    v_acc integer := NULLIF(p_r->>'poultryCashAccountId', '')::int;
    v_date date := COALESCE(NULLIF(p_r->>'refundDate', '')::date, (now() at time zone 'utc')::date);
    v_from integer := NULLIF(p_r->>'poultryPaymentId', '')::int;
    v_name text; v_id integer; v_left numeric; r record; v_take numeric; v_credit numeric; v_n integer;
BEGIN
    SELECT name INTO v_name FROM customer WHERE customerid = v_cust AND farmid = p_farmid;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Choose the customer.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount to refund.' USING ERRCODE = 'P0001'; END IF;
    IF v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account the refund is paid from.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_r->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'Say why the money is refunded.' USING ERRCODE = 'P0001'; END IF;
    PERFORM 1 FROM livestockcustomerpayments WHERE farmid = p_farmid AND customerid = v_cust AND reversedat IS NULL FOR UPDATE;
    v_credit := CASE WHEN v_from IS NULL THEN fnlivestock_customercredit(p_farmid, v_cust)
                     ELSE (SELECT fnlivestock_paymentcredit(paymentid) FROM livestockcustomerpayments
                           WHERE paymentid = v_from AND farmid = p_farmid AND customerid = v_cust) END;
    IF v_amount > COALESCE(v_credit, 0) THEN
        RAISE EXCEPTION '% holds only % in credit.', v_name, to_char(COALESCE(v_credit, 0), 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('livestockrefund:' || p_farmid));
    SELECT COALESCE(max(substring(refundnumber FROM '^REF-(\d+)$')::int), 0) + 1 INTO v_n FROM livestockcustomerrefunds WHERE farmid = p_farmid;
    INSERT INTO livestockcustomerrefunds (farmid, refundnumber, customerid, refunddate, amount, accountid, method, reason, createdby)
    VALUES (p_farmid, 'REF-' || lpad(v_n::text, 4, '0'), v_cust, v_date, v_amount, v_acc,
            NULLIF(btrim(p_r->>'paymentMethod'), ''), btrim(p_r->>'reason'), p_by)
    RETURNING refundid INTO v_id;
    PERFORM splivestockcash_post(p_farmid, v_acc, v_date, -v_amount, 'CustomerRefund', 'Refund to ' || v_name, p_by, 'CustomerRefund', v_id);

    v_left := v_amount;
    FOR r IN SELECT p.paymentid, fnlivestock_paymentcredit(p.paymentid) AS c FROM livestockcustomerpayments p
             WHERE p.farmid = p_farmid AND p.customerid = v_cust AND p.reversedat IS NULL
               AND (v_from IS NULL OR p.paymentid = v_from) AND fnlivestock_paymentcredit(p.paymentid) > 0
             ORDER BY p.paymentdate, p.paymentid LOOP
        EXIT WHEN v_left <= 0;
        v_take := LEAST(v_left, r.c);
        INSERT INTO livestockcustomerrefundlines (refundid, paymentid, amount) VALUES (v_id, r.paymentid, v_take);
        v_left := v_left - v_take;
    END LOOP;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockrefund_reverse(p_farmid text, p_refundid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_r livestockcustomerrefunds%ROWTYPE;
BEGIN
    SELECT * INTO v_r FROM livestockcustomerrefunds WHERE refundid = p_refundid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_r.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That refund was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why the refund is reversed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockcustomerrefunds SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason),
        reversaldate = (now() at time zone 'utc')::date WHERE refundid = p_refundid;
    PERFORM fnlivestock_reversecash('CustomerRefund', p_refundid, p_by, btrim(p_reason));
    RETURN p_refundid;
END
$f$;

-- Credit added by hand. p_c: {customerId, kind, amount, creditDate, poultryCashAccountId, paymentMethod, reference, reason}
CREATE OR REPLACE FUNCTION public.splivestockcredit_manualpost(p_farmid text, p_c jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v_cust integer := NULLIF(p_c->>'customerId', '')::int;
    v_kind text := p_c->>'kind';
    v_amount numeric := round(NULLIF(p_c->>'amount', '')::numeric, 2);
    v_date date := COALESCE(NULLIF(p_c->>'creditDate', '')::date, (now() at time zone 'utc')::date);
    v_acc integer := NULLIF(p_c->>'poultryCashAccountId', '')::int;
    v_name text; v_id integer;
BEGIN
    SELECT name INTO v_name FROM customer WHERE customerid = v_cust AND farmid = p_farmid;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Choose the customer.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind IS NULL OR v_kind NOT IN ('OpeningCredit', 'Deposit', 'CreditNote') THEN
        RAISE EXCEPTION 'Choose what kind of credit this is.' USING ERRCODE = 'P0001';
    END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_c->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'Say why this credit is added.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind = 'Deposit' AND v_acc IS NULL THEN
        RAISE EXCEPTION 'Choose the account the advance was paid into.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO livestockcustomerpayments (farmid, customerid, paymentdate, amount, accountid, reference, notes, method, kind, isupfront, createdby)
    VALUES (p_farmid, v_cust, v_date, v_amount, CASE WHEN v_kind = 'Deposit' THEN v_acc END,
            NULLIF(btrim(p_c->>'reference'), ''), btrim(p_c->>'reason'),
            CASE WHEN v_kind = 'Deposit' THEN NULLIF(btrim(p_c->>'paymentMethod'), '') END, v_kind, FALSE, p_by)
    RETURNING paymentid INTO v_id;
    IF v_kind = 'Deposit' THEN
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, v_amount, 'CustomerAdvance', 'Advance from ' || v_name, p_by, 'CustomerPayment', v_id);
    END IF;
    RETURN jsonb_build_object('paymentGroupId', v_id::text, 'paymentNumber', (SELECT paymentnumber FROM livestockcustomerpayments WHERE paymentid = v_id));
END
$f$;

-- Reverses credit added by hand, while none of it has been used or refunded.
CREATE OR REPLACE FUNCTION public.splivestockcredit_manualreverse(p_farmid text, p_paymentid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_p livestockcustomerpayments%ROWTYPE;
BEGIN
    SELECT * INTO v_p FROM livestockcustomerpayments WHERE paymentid = p_paymentid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_p.reversedat IS NOT NULL OR v_p.kind = 'Payment' THEN
        RAISE EXCEPTION 'That credit was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why this credit is reversed.' USING ERRCODE = 'P0001'; END IF;
    IF fnlivestock_paymentapplied(p_paymentid) > 0 THEN
        RAISE EXCEPTION 'Some of this credit paid a sale. Reverse that sale first.' USING ERRCODE = 'P0001';
    END IF;
    IF fnlivestock_paymentrefunded(p_paymentid) > 0 THEN
        RAISE EXCEPTION 'Some of this credit was refunded. Reverse the refund first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestockcustomerpayments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE paymentid = p_paymentid;
    PERFORM fnlivestock_reversecash('CustomerPayment', p_paymentid, p_by, btrim(p_reason));
    RETURN 1;
END
$f$;

-- Payment reversal (replaces 462's): refused while some of its credit was
-- refunded; a payment taken with a sale may be reversed on its own once that
-- sale no longer holds it (the sale was reversed and the money kept as credit).
CREATE OR REPLACE FUNCTION public.splivestockcustomerpayment_reverse(p_farmid text, p_paymentid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_p livestockcustomerpayments%ROWTYPE;
BEGIN
    SELECT * INTO v_p FROM livestockcustomerpayments WHERE paymentid = p_paymentid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_p.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That payment was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.kind <> 'Payment' THEN
        RAISE EXCEPTION 'This is credit added by hand. Reverse it on Customer Credits.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.isupfront AND EXISTS (SELECT 1 FROM livestockcustomerallocations al JOIN livestocksales s ON s.saleid = al.saleid
                                 WHERE al.paymentid = p_paymentid AND NOT al.fromcredit AND s.reversedat IS NULL) THEN
        RAISE EXCEPTION 'This was paid with the sale. Reverse the sale instead.' USING ERRCODE = 'P0001';
    END IF;
    IF fnlivestock_paymentrefunded(p_paymentid) > 0 THEN
        RAISE EXCEPTION 'Some of this payment was refunded. Reverse the refund first.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'Say why it is being reversed.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestockcustomerpayments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE paymentid = p_paymentid;
    PERFORM fnlivestock_reversecash('CustomerPayment', p_paymentid, p_by, btrim(p_reason));
END
$f$;

-- ---------------------------------------------------------------------------
-- 5. Sale reversal with a choice for the money already paid
-- ---------------------------------------------------------------------------
-- What reversing a sale would do with each payment set against it.
CREATE OR REPLACE FUNCTION public.splivestocksale_reversalpreview(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE v_s livestocksales%ROWTYPE;
BEGIN
    SELECT * INTO v_s FROM livestocksales WHERE saleid = p_id AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'That sale was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN jsonb_build_object(
        'saleId', v_s.saleid, 'reference', v_s.reference, 'total', v_s.total, 'customerId', v_s.customerid,
        'customerName', (SELECT name FROM customer WHERE customerid = v_s.customerid),
        'isReversed', v_s.reversedat IS NOT NULL,
        'paid', fnlivestock_salepaid(p_id),
        'canKeepAsCredit', v_s.customerid IS NOT NULL,
        'payments', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'paymentId', p.paymentid, 'paymentNumber', p.paymentnumber, 'date', p.paymentdate, 'amount', al.amount,
            'kind', p.kind, 'fromCredit', al.fromcredit, 'accountName', a.name, 'method', p.method, 'isUpfront', p.isupfront,
            -- ReversePayment: a payment that paid only this sale is reversed whole;
            -- money that paid others too, or came from credit, goes back to credit
            -- (from credit) or is refunded out of its account.
            'onReverse', CASE WHEN al.fromcredit OR p.kind IN ('OpeningCredit', 'CreditNote') THEN 'BackToCredit'
                              WHEN (SELECT count(*) FROM livestockcustomerallocations x WHERE x.paymentid = p.paymentid) = 1
                                   AND p.amount = al.amount AND fnlivestock_paymentrefunded(p.paymentid) = 0 THEN 'ReverseWhole'
                              ELSE 'Refund' END) ORDER BY p.paymentdate, p.paymentid), '[]'::jsonb)
            FROM livestockcustomerallocations al JOIN livestockcustomerpayments p ON p.paymentid = al.paymentid AND p.reversedat IS NULL
            LEFT JOIN livestockcashaccounts a ON a.accountid = p.accountid
            WHERE al.saleid = p_id));
END
$f$;

-- Reverses a sale. p_handling: 'KeepAsCredit' (the money stays with the
-- customer as credit) or 'ReversePayment' (the money goes back out).
CREATE OR REPLACE FUNCTION public.splivestocksale_reverse2(p_farmid text, p_id integer, p_reason text, p_handling text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_s livestocksales%ROWTYPE; r record; v_credit numeric := 0; v_back numeric := 0; v_name text; v_rid integer; v_n integer;
BEGIN
    SELECT * INTO v_s FROM livestocksales WHERE saleid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_s.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That sale was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is being reversed.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(p_handling, 'ReversePayment') NOT IN ('KeepAsCredit', 'ReversePayment') THEN
        RAISE EXCEPTION 'Choose what happens to the money paid.' USING ERRCODE = 'P0001';
    END IF;
    IF p_handling = 'KeepAsCredit' AND v_s.customerid IS NULL THEN
        RAISE EXCEPTION 'A walk-in sale has no customer to hold credit for. Pay the money back instead.' USING ERRCODE = 'P0001';
    END IF;
    SELECT name INTO v_name FROM customer WHERE customerid = v_s.customerid;

    FOR r IN SELECT al.*, p.kind, p.amount AS payamount, p.accountid, p.isupfront,
                    (SELECT count(*) FROM livestockcustomerallocations x WHERE x.paymentid = p.paymentid) AS nalloc
             FROM livestockcustomerallocations al JOIN livestockcustomerpayments p ON p.paymentid = al.paymentid AND p.reversedat IS NULL
             WHERE al.saleid = p_id ORDER BY al.allocationid LOOP
        IF COALESCE(p_handling, 'ReversePayment') = 'ReversePayment' AND NOT r.fromcredit AND r.kind IN ('Payment', 'Deposit')
           AND r.nalloc = 1 AND r.payamount = r.amount AND fnlivestock_paymentrefunded(r.paymentid) = 0 THEN
            -- The payment paid only this sale: reverse it whole (the 462 behaviour).
            UPDATE livestockcustomerpayments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
            WHERE paymentid = r.paymentid;
            PERFORM fnlivestock_reversecash('CustomerPayment', r.paymentid, p_by, btrim(p_reason));
            v_back := v_back + r.amount;
        ELSE
            -- Release the allocation: that money is the customer's credit again ...
            INSERT INTO livestockcustomerallocations_released (allocationid, paymentid, saleid, amount, fromcredit, releasedby, reason)
            VALUES (r.allocationid, r.paymentid, r.saleid, r.amount, r.fromcredit, p_by, btrim(p_reason));
            DELETE FROM livestockcustomerallocations WHERE allocationid = r.allocationid;
            -- ... and with ReversePayment, real money is paid back out of its account.
            IF COALESCE(p_handling, 'ReversePayment') = 'ReversePayment' AND NOT r.fromcredit AND r.kind IN ('Payment', 'Deposit') THEN
                IF v_s.customerid IS NULL THEN
                    RAISE EXCEPTION 'This payment also paid other sales; it cannot be paid back for a walk-in.' USING ERRCODE = 'P0001';
                END IF;
                PERFORM pg_advisory_xact_lock(hashtext('livestockrefund:' || p_farmid));
                SELECT COALESCE(max(substring(refundnumber FROM '^REF-(\d+)$')::int), 0) + 1 INTO v_n FROM livestockcustomerrefunds WHERE farmid = p_farmid;
                INSERT INTO livestockcustomerrefunds (farmid, refundnumber, customerid, refunddate, amount, accountid, reason, createdby)
                VALUES (p_farmid, 'REF-' || lpad(v_n::text, 4, '0'), v_s.customerid, (now() at time zone 'utc')::date, r.amount, r.accountid,
                        'Sale ' || COALESCE(v_s.reference, '#' || v_s.saleid) || ' reversed: ' || btrim(p_reason), p_by)
                RETURNING refundid INTO v_rid;
                INSERT INTO livestockcustomerrefundlines (refundid, paymentid, amount) VALUES (v_rid, r.paymentid, r.amount);
                PERFORM splivestockcash_post(p_farmid, r.accountid, (now() at time zone 'utc')::date, -r.amount, 'CustomerRefund',
                    'Refund to ' || v_name || ' (sale reversed)', p_by, 'CustomerRefund', v_rid);
                v_back := v_back + r.amount;
            ELSE
                v_credit := v_credit + r.amount;
            END IF;
        END IF;
    END LOOP;

    -- No payment is held by the sale any more: the 462 reversal does the rest
    -- (stock, head and animals back, the sale marked reversed).
    PERFORM splivestocksale_reverse(p_farmid, p_id, p_reason, p_by);
    RETURN jsonb_build_object('creditKept', v_credit, 'paidBack', v_back);
END
$f$;

-- ---------------------------------------------------------------------------
-- 6. A new sale may use the customer's credit
-- ---------------------------------------------------------------------------
-- 591's create, plus creditToUse: set the customer's credit against the new
-- sale after it is recorded (amountReceived + creditToUse may not exceed it).
CREATE OR REPLACE FUNCTION public.splivestocksale_create(p_farmid text, p_s jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_credit numeric := round(COALESCE(NULLIF(p_s->>'creditToUse', '')::numeric, 0), 2);
BEGIN
    v_id := splivestocksale_post(p_farmid, p_s, p_by);
    IF NULLIF(btrim(p_s->>'paymentMethod'), '') IS NOT NULL THEN
        UPDATE livestockcustomerpayments p SET method = btrim(p_s->>'paymentMethod')
        FROM livestockcustomerallocations al
        WHERE al.paymentid = p.paymentid AND al.saleid = v_id AND p.isupfront;
    END IF;
    IF v_credit > 0 THEN
        IF NULLIF(p_s->>'customerId', '') IS NULL THEN
            RAISE EXCEPTION 'Choose the customer whose credit is used.' USING ERRCODE = 'P0001';
        END IF;
        PERFORM splivestockcredit_apply(p_farmid, (p_s->>'customerId')::int, v_id, v_credit, p_by);
    END IF;
    RETURN v_id;
END
$f$;

-- ---------------------------------------------------------------------------
-- 7. IAM: livestock.customer-credits.* mirrors poultry's.
-- ---------------------------------------------------------------------------
DO $iam$
DECLARE v integer := 0;
BEGIN
    v := v + splivestock_iammirror('customer-credits', 'customer-credits', 'Sales & Customers', 'Customer Credits',
            'Money held for customers: advances, overpayments, kept from reversed sales; refunds.', 64);
    RAISE NOTICE '592: % livestock permission key(s) added.', v;
END
$iam$;

COMMIT;
