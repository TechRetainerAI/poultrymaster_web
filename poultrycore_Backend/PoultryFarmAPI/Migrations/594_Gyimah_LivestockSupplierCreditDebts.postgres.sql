-- 594: Livestock supplier credits & advances, and debts recorded by hand on
-- both sides -- poultry's 369 (customer debts), 370 (supplier debts) and
-- 426-449 (supplier credit), on livestock's own tables.
--
-- Debts: money owed with no sale / purchase behind it (an opening balance, a
-- debt from before the farm used the system). Each is a document of its own
-- (CustomerDebt CD-0001 / SupplierDebt SD-0001) that payments are set against
-- like a sale or purchase. Allocation rows now point at a sale/purchase OR a
-- debt (saleid/purchaseid became nullable, debtid added). No P&L: a debt is a
-- balance carried in, not income or a cost.
--
-- Supplier credit is money the SUPPLIER holds for the farm:
--     credit of a supplier payment = amount - what it is set against - what the supplier refunded
-- It comes from a payment set against nothing (an advance) or more than was
-- owed, from a purchase payment released by Unapply, or credit added by hand
-- (kind SupplierCreditNote / SupplierOpeningCredit / SupplierManualCredit, no
-- cash). It is used by applying it to a purchase or debt (an allocation from
-- that payment, fromcredit, no cash) or by the supplier paying it back (a
-- refund: real money IN, livestocksupplierrefunds).
--
-- The API answers poultry's routes (lib/api/supplier-credit.ts,
-- lib/api/customer-debt.ts) under api/Livestock, so the poultry Supplier
-- Credits page, panels and dialogs work unchanged. Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS livestockcustomerdebts (
    debtid        serial PRIMARY KEY,
    farmid        text NOT NULL,
    debtnumber    text NOT NULL,
    customerid    integer NOT NULL REFERENCES customer(customerid),
    debtdate      date NOT NULL,
    amount        numeric(14,2) NOT NULL CHECK (amount > 0),
    entrytype     text NOT NULL CHECK (entrytype IN ('OpeningBalance', 'HistoricalDebt', 'Adjustment', 'Migration', 'ExternalTransaction', 'Other')),
    description   text NOT NULL,
    reference     text,
    notes         text,
    duedate       date,
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcustomerdebts_number ON livestockcustomerdebts (farmid, debtnumber);

CREATE TABLE IF NOT EXISTS livestocksupplierdebts (
    debtid        serial PRIMARY KEY,
    farmid        text NOT NULL,
    debtnumber    text NOT NULL,
    supplierid    integer NOT NULL REFERENCES supplier(supplierid),
    debtdate      date NOT NULL,
    amount        numeric(14,2) NOT NULL CHECK (amount > 0),
    entrytype     text NOT NULL CHECK (entrytype IN ('OpeningBalance', 'HistoricalDebt', 'Adjustment', 'Migration', 'ExternalTransaction', 'Other')),
    description   text NOT NULL,
    reference     text,
    notes         text,
    duedate       date,
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestocksupplierdebts_number ON livestocksupplierdebts (farmid, debtnumber);

-- Allocations may point at a debt instead of a sale / purchase.
ALTER TABLE livestockcustomerallocations ALTER COLUMN saleid DROP NOT NULL;
ALTER TABLE livestockcustomerallocations ADD COLUMN IF NOT EXISTS debtid integer REFERENCES livestockcustomerdebts(debtid);
ALTER TABLE livestockcustomerallocations DROP CONSTRAINT IF EXISTS livestockcustomerallocations_target_check;
ALTER TABLE livestockcustomerallocations ADD CONSTRAINT livestockcustomerallocations_target_check CHECK (num_nonnulls(saleid, debtid) = 1);
CREATE INDEX IF NOT EXISTS ixlivestockcustomerallocations_debt ON livestockcustomerallocations (debtid) WHERE debtid IS NOT NULL;

ALTER TABLE livestocksupplierallocations ALTER COLUMN purchaseid DROP NOT NULL;
ALTER TABLE livestocksupplierallocations ADD COLUMN IF NOT EXISTS debtid integer REFERENCES livestocksupplierdebts(debtid);
ALTER TABLE livestocksupplierallocations ADD COLUMN IF NOT EXISTS fromcredit boolean NOT NULL DEFAULT FALSE;
ALTER TABLE livestocksupplierallocations ADD COLUMN IF NOT EXISTS createdat timestamp DEFAULT (now() at time zone 'utc');
ALTER TABLE livestocksupplierallocations ADD COLUMN IF NOT EXISTS createdby text;
ALTER TABLE livestocksupplierallocations DROP CONSTRAINT IF EXISTS livestocksupplierallocations_target_check;
ALTER TABLE livestocksupplierallocations ADD CONSTRAINT livestocksupplierallocations_target_check CHECK (num_nonnulls(purchaseid, debtid) = 1);
CREATE INDEX IF NOT EXISTS ixlivestocksupplierallocations_debt ON livestocksupplierallocations (debtid) WHERE debtid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ixlivestocksupplierallocations_payment ON livestocksupplierallocations (paymentid);

-- Credit applications undone (Unapply): kept for the record, off the live table.
CREATE TABLE IF NOT EXISTS livestocksupplierallocations_released (
    allocationid integer PRIMARY KEY,
    paymentid    integer NOT NULL REFERENCES livestocksupplierpayments(paymentid),
    purchaseid   integer REFERENCES livestockpurchases(purchaseid),
    debtid       integer REFERENCES livestocksupplierdebts(debtid),
    amount       numeric(14,2) NOT NULL,
    fromcredit   boolean NOT NULL DEFAULT FALSE,
    createdat    timestamp,
    createdby    text,
    releasedat   timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    releasedby   text,
    reason       text
);
CREATE INDEX IF NOT EXISTS ixlivestocksupallocrel_payment ON livestocksupplierallocations_released (paymentid);

-- Money a supplier pays BACK to the farm out of the credit it holds.
CREATE TABLE IF NOT EXISTS livestocksupplierrefunds (
    refundid      serial PRIMARY KEY,
    farmid        text NOT NULL,
    refundnumber  text NOT NULL,
    supplierid    integer NOT NULL REFERENCES supplier(supplierid),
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
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestocksupplierrefunds_number ON livestocksupplierrefunds (farmid, refundnumber);
CREATE TABLE IF NOT EXISTS livestocksupplierrefundlines (
    refundid  integer NOT NULL REFERENCES livestocksupplierrefunds(refundid),
    paymentid integer NOT NULL REFERENCES livestocksupplierpayments(paymentid),
    amount    numeric(14,2) NOT NULL CHECK (amount > 0),
    PRIMARY KEY (refundid, paymentid)
);

-- Next number like PREFIX-0001 within one farm's rows of one table.
CREATE OR REPLACE FUNCTION public.fnlivestock_nextnumber(p_table text, p_column text, p_farmid text, p_prefix text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext(p_table || ':' || p_farmid));
    EXECUTE format('SELECT COALESCE(max(substring(%I FROM %L)::int), 0) + 1 FROM %I WHERE farmid = $1',
                   p_column, '^' || p_prefix || '-(\d+)$', p_table)
       INTO v_n USING p_farmid;
    RETURN p_prefix || '-' || lpad(v_n::text, 4, '0');
END
$f$;

-- ---------------------------------------------------------------------------
-- 2. The balances contract learns about debts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnlivestock_customerdebtpaid(p_debtid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestockcustomerallocations al
    JOIN livestockcustomerpayments p ON p.paymentid = al.paymentid AND p.reversedat IS NULL
    WHERE al.debtid = p_debtid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_supplierdebtpaid(p_debtid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestocksupplierallocations al
    JOIN livestocksupplierpayments p ON p.paymentid = al.paymentid AND p.reversedat IS NULL
    WHERE al.debtid = p_debtid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_docs(p_farmid text, p_side text)
 RETURNS TABLE (partyid integer, documenttype text, documentid integer, reference text, docdate date, label text,
                description text, total numeric, paid numeric, balance numeric, duedate date)
 LANGUAGE sql STABLE AS $f$
    SELECT s.customerid, 'Sale', s.saleid, s.reference, s.saledate,
           COALESCE(s.reference, 'Sale #' || s.saleid),
           (SELECT string_agg(CASE l.linetype WHEN 'Product' THEN i.name WHEN 'Tagged' THEN 'Tag ' || a.tagnumber
                                  ELSE COALESCE(g.name, 'Animals') END, ', ' ORDER BY l.lineid)
              FROM livestocksalelines l LEFT JOIN livestockitems i ON i.itemid = l.itemid
              LEFT JOIN livestockanimals a ON a.animalid = l.animalid LEFT JOIN livestockgroups g ON g.groupid = l.groupid
             WHERE l.saleid = s.saleid),
           s.total, fnlivestock_salepaid(s.saleid), s.total - fnlivestock_salepaid(s.saleid), s.duedate
      FROM livestocksales s
     WHERE p_side = 'customer' AND s.farmid = p_farmid AND s.reversedat IS NULL
    UNION ALL
    SELECT d.customerid, 'CustomerDebt', d.debtid, d.debtnumber, d.debtdate, d.debtnumber, d.description,
           d.amount, fnlivestock_customerdebtpaid(d.debtid), d.amount - fnlivestock_customerdebtpaid(d.debtid), d.duedate
      FROM livestockcustomerdebts d
     WHERE p_side = 'customer' AND d.farmid = p_farmid AND d.reversedat IS NULL
    UNION ALL
    SELECT p.supplierid, 'Purchase', p.purchaseid, p.reference, p.purchasedate,
           COALESCE(p.reference, 'Purchase #' || p.purchaseid),
           (SELECT string_agg(COALESCE(i.name, b.batchcode, l.description, l.expensecategory), ', ' ORDER BY l.lineid)
              FROM livestockpurchaselines l LEFT JOIN livestockitems i ON i.itemid = l.itemid
              LEFT JOIN livestockbatches b ON b.batchid = l.batchid
             WHERE l.purchaseid = p.purchaseid),
           p.total, fnlivestock_purchasepaid(p.purchaseid), p.total - fnlivestock_purchasepaid(p.purchaseid), p.duedate
      FROM livestockpurchases p
     WHERE p_side = 'supplier' AND p.farmid = p_farmid AND p.reversedat IS NULL
    UNION ALL
    SELECT d.supplierid, 'SupplierDebt', d.debtid, d.debtnumber, d.debtdate, d.debtnumber, d.description,
           d.amount, fnlivestock_supplierdebtpaid(d.debtid), d.amount - fnlivestock_supplierdebtpaid(d.debtid), d.duedate
      FROM livestocksupplierdebts d
     WHERE p_side = 'supplier' AND d.farmid = p_farmid AND d.reversedat IS NULL;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_allocs(p_farmid text, p_side text)
 RETURNS TABLE (allocationid integer, paymentid integer, documenttype text, documentid integer, amount numeric, active boolean)
 LANGUAGE sql STABLE AS $f$
    SELECT al.allocationid, al.paymentid, CASE WHEN al.debtid IS NOT NULL THEN 'CustomerDebt' ELSE 'Sale' END,
           COALESCE(al.saleid, al.debtid), al.amount, cp.reversedat IS NULL
      FROM livestockcustomerallocations al JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid
     WHERE p_side = 'customer' AND cp.farmid = p_farmid
    UNION ALL
    SELECT al.allocationid, al.paymentid, CASE WHEN al.debtid IS NOT NULL THEN 'SupplierDebt' ELSE 'Purchase' END,
           COALESCE(al.purchaseid, al.debtid), al.amount, sp.reversedat IS NULL
      FROM livestocksupplierallocations al JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid
     WHERE p_side = 'supplier' AND sp.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_doctotal(p_doctype text, p_documentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE p_doctype
             WHEN 'Sale' THEN (SELECT total FROM livestocksales WHERE saleid = p_documentid)
             WHEN 'Purchase' THEN (SELECT total FROM livestockpurchases WHERE purchaseid = p_documentid)
             WHEN 'CustomerDebt' THEN (SELECT amount FROM livestockcustomerdebts WHERE debtid = p_documentid)
             WHEN 'SupplierDebt' THEN (SELECT amount FROM livestocksupplierdebts WHERE debtid = p_documentid)
           END;
$f$;

-- reference, date and total of any document, reversed or not.
CREATE OR REPLACE FUNCTION public.fnlivestockbal_docinfo(p_doctype text, p_documentid integer)
 RETURNS TABLE (reference text, docdate date, total numeric)
 LANGUAGE sql STABLE AS $f$
    SELECT reference, saledate, total FROM livestocksales WHERE p_doctype = 'Sale' AND saleid = p_documentid
    UNION ALL SELECT reference, purchasedate, total FROM livestockpurchases WHERE p_doctype = 'Purchase' AND purchaseid = p_documentid
    UNION ALL SELECT debtnumber, debtdate, amount FROM livestockcustomerdebts WHERE p_doctype = 'CustomerDebt' AND debtid = p_documentid
    UNION ALL SELECT debtnumber, debtdate, amount FROM livestocksupplierdebts WHERE p_doctype = 'SupplierDebt' AND debtid = p_documentid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_lockdoc(p_farmid text, p_doctype text, p_documentid integer)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_doctype = 'Sale' THEN
        PERFORM 1 FROM livestocksales WHERE saleid = p_documentid AND farmid = p_farmid FOR UPDATE;
    ELSIF p_doctype = 'Purchase' THEN
        PERFORM 1 FROM livestockpurchases WHERE purchaseid = p_documentid AND farmid = p_farmid FOR UPDATE;
    ELSIF p_doctype = 'CustomerDebt' THEN
        PERFORM 1 FROM livestockcustomerdebts WHERE debtid = p_documentid AND farmid = p_farmid FOR UPDATE;
    ELSIF p_doctype = 'SupplierDebt' THEN
        PERFORM 1 FROM livestocksupplierdebts WHERE debtid = p_documentid AND farmid = p_farmid FOR UPDATE;
    END IF;
END
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_allocate(p_side text, p_paymentid integer, p_doctype text, p_documentid integer,
    p_amount numeric, p_fromcredit boolean, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer;
BEGIN
    IF p_side = 'customer' AND p_doctype IN ('Sale', 'CustomerDebt') THEN
        INSERT INTO livestockcustomerallocations (paymentid, saleid, debtid, amount, fromcredit)
        VALUES (p_paymentid, CASE WHEN p_doctype = 'Sale' THEN p_documentid END,
                CASE WHEN p_doctype = 'CustomerDebt' THEN p_documentid END, p_amount, COALESCE(p_fromcredit, FALSE))
        RETURNING allocationid INTO v_id;
    ELSIF p_side = 'supplier' AND p_doctype IN ('Purchase', 'SupplierDebt') THEN
        INSERT INTO livestocksupplierallocations (paymentid, purchaseid, debtid, amount, fromcredit, createdby)
        VALUES (p_paymentid, CASE WHEN p_doctype = 'Purchase' THEN p_documentid END,
                CASE WHEN p_doctype = 'SupplierDebt' THEN p_documentid END, p_amount, COALESCE(p_fromcredit, FALSE), p_by)
        RETURNING allocationid INTO v_id;
    ELSE
        RAISE EXCEPTION 'A payment cannot be set against that.' USING ERRCODE = 'P0001';
    END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockbal_paymentget(p_farmid text, p_side text, p_paymentid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE v_pay jsonb;
BEGIN
    v_pay := fnlivestockbal_paymentjson(p_farmid, fnlivestockbal_side(p_side), p_paymentid);
    IF v_pay IS NULL THEN
        RAISE EXCEPTION 'Payment not found.' USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('payment', v_pay, 'allocations', (
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
            'allocationId', a.allocationid, 'documentType', a.documenttype, 'documentId', a.documentid,
            'reference', di.reference, 'documentDate', di.docdate,
            'label', COALESCE(di.reference, a.documenttype || ' #' || a.documentid),
            'documentTotal', di.total, 'amountApplied', a.amount,
            'balanceBefore', fnlivestockbal_before(p_farmid, p_side, a.documenttype, a.documentid, a.paymentid),
            'balanceAfter', fnlivestockbal_before(p_farmid, p_side, a.documenttype, a.documentid, a.paymentid) - a.amount,
            'status', CASE WHEN a.active THEN 'Posted' ELSE 'Reversed' END) ORDER BY a.allocationid), '[]'::jsonb)
        FROM fnlivestockbal_allocs(p_farmid, p_side) a
        LEFT JOIN LATERAL fnlivestockbal_docinfo(a.documenttype, a.documentid) di ON TRUE
        WHERE a.paymentid = p_paymentid));
END
$f$;

-- ---------------------------------------------------------------------------
-- 3. Debts recorded by hand (both sides)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockdebt_list(p_farmid text, p_side text, p_partyid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(j ORDER BY d DESC, id DESC), '[]'::jsonb) FROM (
        SELECT x.debtdate AS d, x.debtid AS id, jsonb_build_object(
            'debtId', x.debtid, 'debtNumber', x.debtnumber,
            CASE p_side WHEN 'customer' THEN 'customerId' ELSE 'supplierId' END, x.partyid,
            CASE p_side WHEN 'customer' THEN 'customerName' ELSE 'supplierName' END, x.partyname,
            'amount', x.amount, 'paid', x.paid, 'balance', CASE WHEN x.reversedat IS NULL THEN x.amount - x.paid ELSE 0 END,
            'debtDate', x.debtdate, 'entryType', x.entrytype, 'description', x.description, 'reference', x.reference,
            'notes', x.notes, 'status', CASE WHEN x.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
            'createdBy', x.createdby, 'createdAt', x.createdat, 'reversedBy', x.reversedby, 'reversedAt', x.reversedat,
            'reversalReason', x.reversereason) AS j
        FROM (SELECT d.debtid, d.debtnumber, d.customerid AS partyid, c.name AS partyname, d.amount,
                     fnlivestock_customerdebtpaid(d.debtid) AS paid, d.debtdate, d.entrytype, d.description, d.reference, d.notes,
                     d.createdby, d.createdat, d.reversedby, d.reversedat, d.reversereason
                FROM livestockcustomerdebts d JOIN customer c ON c.customerid = d.customerid
               WHERE p_side = 'customer' AND d.farmid = p_farmid AND (p_partyid IS NULL OR d.customerid = p_partyid)
              UNION ALL
              SELECT d.debtid, d.debtnumber, d.supplierid, s.name, d.amount,
                     fnlivestock_supplierdebtpaid(d.debtid), d.debtdate, d.entrytype, d.description, d.reference, d.notes,
                     d.createdby, d.createdat, d.reversedby, d.reversedat, d.reversereason
                FROM livestocksupplierdebts d JOIN supplier s ON s.supplierid = d.supplierid
               WHERE p_side = 'supplier' AND d.farmid = p_farmid AND (p_partyid IS NULL OR d.supplierid = p_partyid)) x
    ) y;
$f$;

-- p_d: {customerId | supplierId, amount, debtDate, entryType, description, reference, notes}
CREATE OR REPLACE FUNCTION public.splivestockdebt_post(p_farmid text, p_side text, p_d jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v_party integer := NULLIF(p_d->>CASE p_side WHEN 'customer' THEN 'customerId' ELSE 'supplierId' END, '')::int;
    v_amount numeric := round(NULLIF(p_d->>'amount', '')::numeric, 2);
    v_date date := COALESCE(NULLIF(p_d->>'debtDate', '')::date, (now() at time zone 'utc')::date);
    v_type text := COALESCE(NULLIF(p_d->>'entryType', ''), 'OpeningBalance');
    v_num text; v_id integer;
BEGIN
    PERFORM fnlivestockbal_side(p_side);
    IF p_side = 'customer' AND NOT EXISTS (SELECT 1 FROM customer WHERE customerid = v_party AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the customer.' USING ERRCODE = 'P0001';
    END IF;
    IF p_side = 'supplier' AND NOT EXISTS (SELECT 1 FROM supplier WHERE supplierid = v_party AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the supplier.' USING ERRCODE = 'P0001';
    END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount owed.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > (now() at time zone 'utc')::date + 1 THEN RAISE EXCEPTION 'Enter a date that is not in the future.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_d->>'description'), '') IS NULL THEN RAISE EXCEPTION 'Say what the debt is for.' USING ERRCODE = 'P0001'; END IF;
    IF p_side = 'customer' THEN
        v_num := fnlivestock_nextnumber('livestockcustomerdebts', 'debtnumber', p_farmid, 'CD');
        INSERT INTO livestockcustomerdebts (farmid, debtnumber, customerid, debtdate, amount, entrytype, description, reference, notes, createdby)
        VALUES (p_farmid, v_num, v_party, v_date, v_amount, v_type, btrim(p_d->>'description'),
                NULLIF(btrim(p_d->>'reference'), ''), NULLIF(btrim(p_d->>'notes'), ''), p_by)
        RETURNING debtid INTO v_id;
    ELSE
        v_num := fnlivestock_nextnumber('livestocksupplierdebts', 'debtnumber', p_farmid, 'SD');
        INSERT INTO livestocksupplierdebts (farmid, debtnumber, supplierid, debtdate, amount, entrytype, description, reference, notes, createdby)
        VALUES (p_farmid, v_num, v_party, v_date, v_amount, v_type, btrim(p_d->>'description'),
                NULLIF(btrim(p_d->>'reference'), ''), NULLIF(btrim(p_d->>'notes'), ''), p_by)
        RETURNING debtid INTO v_id;
    END IF;
    RETURN jsonb_build_object('debtId', v_id, 'debtNumber', v_num);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockdebt_reverse(p_farmid text, p_side text, p_debtid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM fnlivestockbal_side(p_side);
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why the debt is reversed.' USING ERRCODE = 'P0001'; END IF;
    IF p_side = 'customer' THEN
        PERFORM 1 FROM livestockcustomerdebts WHERE debtid = p_debtid AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That debt was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
        IF fnlivestock_customerdebtpaid(p_debtid) > 0 THEN
            RAISE EXCEPTION 'Payments were set against this debt. Reverse them first.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE livestockcustomerdebts SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE debtid = p_debtid;
    ELSE
        PERFORM 1 FROM livestocksupplierdebts WHERE debtid = p_debtid AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That debt was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
        IF fnlivestock_supplierdebtpaid(p_debtid) > 0 THEN
            RAISE EXCEPTION 'Payments were set against this debt. Reverse them first.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE livestocksupplierdebts SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE debtid = p_debtid;
    END IF;
    RETURN p_debtid;
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Supplier credit
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnlivestock_supplierpaymentrefunded(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(rl.amount), 0) FROM livestocksupplierrefundlines rl
    JOIN livestocksupplierrefunds r ON r.refundid = rl.refundid AND r.reversedat IS NULL
    WHERE rl.paymentid = p_paymentid;
$f$;

-- Credit the supplier still holds from one payment row (0 once reversed).
CREATE OR REPLACE FUNCTION public.fnlivestock_supplierpaymentcredit(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE WHEN p.reversedat IS NOT NULL THEN 0
                ELSE GREATEST(p.amount
                     - COALESCE((SELECT SUM(al.amount) FROM livestocksupplierallocations al WHERE al.paymentid = p.paymentid), 0)
                     - fnlivestock_supplierpaymentrefunded(p.paymentid), 0) END
    FROM livestocksupplierpayments p WHERE p.paymentid = p_paymentid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_suppliercreditsource(p_paymentid integer)
 RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT CASE p.kind
             WHEN 'SupplierCreditNote' THEN 'Credit note'
             WHEN 'SupplierOpeningCredit' THEN 'Opening credit'
             WHEN 'SupplierManualCredit' THEN 'Manual credit'
             ELSE CASE WHEN EXISTS (SELECT 1 FROM livestocksupplierallocations al WHERE al.paymentid = p.paymentid AND NOT al.fromcredit)
                       THEN 'Overpayment' ELSE 'Supplier advance' END
           END
    FROM livestocksupplierpayments p WHERE p.paymentid = p_paymentid;
$f$;

-- SupplierCreditSummaryRow[]
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_summary(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('supplierId', x.supplierid, 'supplierName', x.name,
               'availableCredit', x.credit, 'creditCount', x.n,
               'owed', COALESCE((SELECT SUM(d.balance) FROM fnlivestockbal_docs(p_farmid, 'supplier') d WHERE d.partyid = x.supplierid), 0))
               ORDER BY x.credit DESC, x.name), '[]'::jsonb)
    FROM (SELECT p.supplierid, s.name, SUM(fnlivestock_supplierpaymentcredit(p.paymentid)) AS credit,
                 count(*) FILTER (WHERE fnlivestock_supplierpaymentcredit(p.paymentid) > 0) AS n
            FROM livestocksupplierpayments p JOIN supplier s ON s.supplierid = p.supplierid
           WHERE p.farmid = p_farmid AND p.reversedat IS NULL
           GROUP BY p.supplierid, s.name) x
    WHERE x.credit > 0;
$f$;

-- SupplierCreditEvent[]: every supplier payment that holds or held credit.
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_events(p_farmid text, p_supplierid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(e.j ORDER BY e.d DESC, e.id DESC), '[]'::jsonb) FROM (
        SELECT p.paymentdate AS d, p.paymentid AS id, jsonb_build_object(
            'poultrySupplierPaymentId', p.paymentid, 'creditNumber', COALESCE(p.paymentnumber, '#' || p.paymentid),
            'creditDate', p.paymentdate, 'supplierId', p.supplierid, 'supplierName', s.name,
            'source', fnlivestock_suppliercreditsource(p.paymentid),
            'sourceType', CASE WHEN p.kind <> 'Payment' THEN p.kind ELSE 'SupplierAdvance' END,
            'reference', p.reference, 'notes', p.notes,
            'originalAmount', p.amount - x.settled, 'applied', x.applied, 'refunded', x.refunded,
            'available', GREATEST(p.amount - x.settled - x.applied - x.refunded, 0),
            'status', CASE WHEN p.amount - x.settled - x.applied - x.refunded <= 0 AND x.applied = 0 THEN 'Refunded'
                           WHEN p.amount - x.settled - x.applied - x.refunded <= 0 THEN 'Used'
                           WHEN x.applied > 0 OR x.refunded > 0 THEN 'Partly used'
                           ELSE 'Available' END,
            -- An advance or credit added by hand is reversed from Supplier Credits.
            'isManual', p.kind <> 'Payment' OR (x.settled = 0 AND NOT p.isupfront),
            'poultryCashAccountId', p.accountid, 'accountName', a.name) AS j
        FROM livestocksupplierpayments p
        JOIN supplier s ON s.supplierid = p.supplierid
        LEFT JOIN livestockcashaccounts a ON a.accountid = p.accountid
        CROSS JOIN LATERAL (SELECT
            COALESCE((SELECT SUM(al.amount) FROM livestocksupplierallocations al WHERE al.paymentid = p.paymentid AND NOT al.fromcredit), 0) AS settled,
            COALESCE((SELECT SUM(al.amount) FROM livestocksupplierallocations al WHERE al.paymentid = p.paymentid AND al.fromcredit), 0) AS applied,
            fnlivestock_supplierpaymentrefunded(p.paymentid) AS refunded) x
        WHERE p.farmid = p_farmid AND p.reversedat IS NULL
          AND (p_supplierid IS NULL OR p.supplierid = p_supplierid)
          AND p.amount - x.settled > 0
    ) e;
$f$;

-- SupplierCreditApplication[]: credit set against purchases / debts, live and undone.
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_applications(p_farmid text, p_supplierid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(z.j ORDER BY z.d DESC NULLS LAST, z.id DESC), '[]'::jsonb) FROM (
        SELECT x.createdat AS d, x.allocationid AS id, jsonb_build_object(
            'allocationId', x.allocationid, 'poultrySupplierPaymentId', x.paymentid,
            'creditNumber', COALESCE(p.paymentnumber, '#' || p.paymentid), 'supplierId', p.supplierid, 'supplierName', s.name,
            'documentType', x.doctype, 'documentId', x.docid, 'reference', di.reference,
            'label', COALESCE(di.reference, x.doctype || ' #' || x.docid), 'amount', x.amount,
            'appliedDate', x.createdat, 'status', CASE WHEN x.releasedat IS NULL THEN 'Applied' ELSE 'Reversed' END,
            'createdBy', x.createdby, 'reversedAt', x.releasedat, 'reversalReason', x.reason) AS j
        FROM (SELECT al.allocationid, al.paymentid, CASE WHEN al.debtid IS NOT NULL THEN 'SupplierDebt' ELSE 'Purchase' END AS doctype,
                     COALESCE(al.purchaseid, al.debtid) AS docid, al.amount, al.createdat, al.createdby,
                     NULL::timestamp AS releasedat, NULL::text AS reason
                FROM livestocksupplierallocations al WHERE al.fromcredit
              UNION ALL
              SELECT r.allocationid, r.paymentid, CASE WHEN r.debtid IS NOT NULL THEN 'SupplierDebt' ELSE 'Purchase' END,
                     COALESCE(r.purchaseid, r.debtid), r.amount, r.createdat, r.createdby, r.releasedat, r.reason
                FROM livestocksupplierallocations_released r WHERE r.fromcredit) x
        JOIN livestocksupplierpayments p ON p.paymentid = x.paymentid
        JOIN supplier s ON s.supplierid = p.supplierid
        LEFT JOIN LATERAL fnlivestockbal_docinfo(x.doctype, x.docid) di ON TRUE
        WHERE p.farmid = p_farmid AND (p_supplierid IS NULL OR p.supplierid = p_supplierid)
    ) z;
$f$;

-- SupplierRefundRow[]
CREATE OR REPLACE FUNCTION public.splivestocksupplierrefund_list(p_farmid text, p_supplierid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'refundId', r.refundid, 'refundNumber', r.refundnumber, 'supplierId', r.supplierid, 'supplierName', s.name,
        'amount', r.amount, 'refundDate', r.refunddate, 'poultryCashAccountId', r.accountid, 'accountName', a.name,
        'paymentMethod', r.method, 'reason', r.reason,
        'status', CASE WHEN r.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
        'createdBy', r.createdby, 'createdAt', r.createdat,
        'creditNumbers', (SELECT string_agg(p.paymentnumber, ', ' ORDER BY p.paymentid) FROM livestocksupplierrefundlines rl
                          JOIN livestocksupplierpayments p ON p.paymentid = rl.paymentid WHERE rl.refundid = r.refundid),
        'reversedAt', r.reversedat, 'reversedBy', r.reversedby, 'reversalReason', r.reversereason, 'reversalDate', r.reversaldate)
        ORDER BY r.refunddate DESC, r.refundid DESC), '[]'::jsonb)
    FROM livestocksupplierrefunds r JOIN supplier s ON s.supplierid = r.supplierid
    JOIN livestockcashaccounts a ON a.accountid = r.accountid
    WHERE r.farmid = p_farmid AND (p_supplierid IS NULL OR r.supplierid = p_supplierid);
$f$;

-- Credit added by hand. p_c: {supplierId, kind, amount, creditDate, reference, reason}. No cash.
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_manualpost(p_farmid text, p_c jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_sup integer := NULLIF(p_c->>'supplierId', '')::int;
    v_kind text := p_c->>'kind';
    v_amount numeric := round(NULLIF(p_c->>'amount', '')::numeric, 2);
    v_id integer;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM supplier WHERE supplierid = v_sup AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the supplier.' USING ERRCODE = 'P0001';
    END IF;
    IF v_kind IS NULL OR v_kind NOT IN ('SupplierCreditNote', 'SupplierOpeningCredit', 'SupplierManualCredit') THEN
        RAISE EXCEPTION 'Choose what kind of credit this is.' USING ERRCODE = 'P0001';
    END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_c->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'Say why this credit is added.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestocksupplierpayments (farmid, supplierid, paymentdate, amount, accountid, reference, notes, kind, isupfront, createdby)
    VALUES (p_farmid, v_sup, COALESCE(NULLIF(p_c->>'creditDate', '')::date, (now() at time zone 'utc')::date), v_amount, NULL,
            NULLIF(btrim(p_c->>'reference'), ''), btrim(p_c->>'reason'), v_kind, FALSE, p_by)
    RETURNING paymentid INTO v_id;
    RETURN v_id;
END
$f$;

-- Reverses an advance or a credit added by hand, while none of it is used or refunded.
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_reverse(p_farmid text, p_paymentid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_p livestocksupplierpayments%ROWTYPE;
BEGIN
    SELECT * INTO v_p FROM livestocksupplierpayments WHERE paymentid = p_paymentid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_p.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That credit was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why this credit is reversed.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM livestocksupplierallocations WHERE paymentid = p_paymentid) THEN
        RAISE EXCEPTION 'Some of this was set against a purchase or debt. Unapply it first.' USING ERRCODE = 'P0001';
    END IF;
    IF fnlivestock_supplierpaymentrefunded(p_paymentid) > 0 THEN
        RAISE EXCEPTION 'Some of this credit was refunded. Reverse the refund first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestocksupplierpayments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE paymentid = p_paymentid;
    PERFORM fnlivestock_reversecash('SupplierPayment', p_paymentid, p_by, btrim(p_reason));
    RETURN 1;
END
$f$;

-- Sets credit from one supplier payment against a purchase or supplier debt. No cash.
-- p_a: {poultrySupplierPaymentId, documentType, documentId, amount}
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_apply(p_farmid text, p_a jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_pay integer := NULLIF(p_a->>'poultrySupplierPaymentId', '')::int;
    v_type text := COALESCE(NULLIF(p_a->>'documentType', ''), 'Purchase');
    v_doc integer := NULLIF(p_a->>'documentId', '')::int;
    v_amount numeric := round(NULLIF(p_a->>'amount', '')::numeric, 2);
    v_p livestocksupplierpayments%ROWTYPE; v_open numeric; v_credit numeric;
BEGIN
    SELECT * INTO v_p FROM livestocksupplierpayments WHERE paymentid = v_pay AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That credit was not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount of credit to use.' USING ERRCODE = 'P0001'; END IF;
    v_credit := fnlivestock_supplierpaymentcredit(v_pay);
    IF v_amount > v_credit THEN
        RAISE EXCEPTION 'Only % of this credit is left.', to_char(v_credit, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    PERFORM fnlivestockbal_lockdoc(p_farmid, v_type, v_doc);
    SELECT d.balance INTO v_open FROM fnlivestockbal_docs(p_farmid, 'supplier') d
     WHERE d.documenttype = v_type AND d.documentid = v_doc AND d.partyid = v_p.supplierid;
    IF v_open IS NULL THEN RAISE EXCEPTION 'That is not an open purchase or debt of this supplier.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount > v_open THEN
        RAISE EXCEPTION 'Only % is still owed on it.', to_char(v_open, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    RETURN fnlivestockbal_allocate('supplier', v_pay, v_type, v_doc, v_amount, TRUE, p_by);
END
$f$;

-- Unapply: the credit goes back to the supplier credit; the purchase is owed again.
CREATE OR REPLACE FUNCTION public.splivestocksuppliercredit_unapply(p_farmid text, p_allocationid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE r livestocksupplierallocations%ROWTYPE;
BEGIN
    SELECT al.* INTO r FROM livestocksupplierallocations al JOIN livestocksupplierpayments p ON p.paymentid = al.paymentid
     WHERE al.allocationid = p_allocationid AND p.farmid = p_farmid AND al.fromcredit FOR UPDATE OF al;
    IF NOT FOUND THEN RAISE EXCEPTION 'That use of credit was not found or is already undone.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is undone.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO livestocksupplierallocations_released (allocationid, paymentid, purchaseid, debtid, amount, fromcredit, createdat, createdby, releasedby, reason)
    VALUES (r.allocationid, r.paymentid, r.purchaseid, r.debtid, r.amount, r.fromcredit, r.createdat, r.createdby, p_by, btrim(p_reason));
    DELETE FROM livestocksupplierallocations WHERE allocationid = p_allocationid;
    RETURN p_allocationid;
END
$f$;

-- The supplier pays credit back: money IN. p_r: {poultrySupplierPaymentId, amount, poultryCashAccountId, paymentMethod, refundDate, reason}
CREATE OR REPLACE FUNCTION public.splivestocksupplierrefund_post(p_farmid text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_pay integer := NULLIF(p_r->>'poultrySupplierPaymentId', '')::int;
    v_amount numeric := round(NULLIF(p_r->>'amount', '')::numeric, 2);
    v_acc integer := NULLIF(p_r->>'poultryCashAccountId', '')::int;
    v_date date := COALESCE(NULLIF(p_r->>'refundDate', '')::date, (now() at time zone 'utc')::date);
    v_p livestocksupplierpayments%ROWTYPE; v_credit numeric; v_id integer; v_name text;
BEGIN
    SELECT * INTO v_p FROM livestocksupplierpayments WHERE paymentid = v_pay AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That credit was not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter the amount paid back.' USING ERRCODE = 'P0001'; END IF;
    IF v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account the money came into.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_r->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'Say why the supplier paid it back.' USING ERRCODE = 'P0001'; END IF;
    v_credit := fnlivestock_supplierpaymentcredit(v_pay);
    IF v_amount > v_credit THEN
        RAISE EXCEPTION 'Only % of this credit is left.', to_char(v_credit, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    SELECT name INTO v_name FROM supplier WHERE supplierid = v_p.supplierid;
    INSERT INTO livestocksupplierrefunds (farmid, refundnumber, supplierid, refunddate, amount, accountid, method, reason, createdby)
    VALUES (p_farmid, fnlivestock_nextnumber('livestocksupplierrefunds', 'refundnumber', p_farmid, 'SR'), v_p.supplierid, v_date,
            v_amount, v_acc, NULLIF(btrim(p_r->>'paymentMethod'), ''), btrim(p_r->>'reason'), p_by)
    RETURNING refundid INTO v_id;
    INSERT INTO livestocksupplierrefundlines (refundid, paymentid, amount) VALUES (v_id, v_pay, v_amount);
    PERFORM splivestockcash_post(p_farmid, v_acc, v_date, v_amount, 'SupplierRefund', 'Refund from ' || v_name, p_by, 'SupplierRefund', v_id);
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestocksupplierrefund_reverse(p_farmid text, p_refundid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why the refund is reversed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestocksupplierrefunds SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason),
        reversaldate = (now() at time zone 'utc')::date
    WHERE refundid = p_refundid AND farmid = p_farmid AND reversedat IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'That refund was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fnlivestock_reversecash('SupplierRefund', p_refundid, p_by, btrim(p_reason));
    RETURN p_refundid;
END
$f$;

-- Supplier payment reversal (replaces 461's): manual credits go through
-- Supplier Credits; refused while some of it was refunded; a payment taken
-- with a purchase still reverses with the purchase.
CREATE OR REPLACE FUNCTION public.splivestocksupplierpayment_reverse(p_farmid text, p_paymentid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_p livestocksupplierpayments%ROWTYPE;
BEGIN
    SELECT * INTO v_p FROM livestocksupplierpayments WHERE paymentid = p_paymentid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_p.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That payment was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.kind <> 'Payment' THEN
        RAISE EXCEPTION 'This is credit added by hand. Reverse it on Supplier Credits.' USING ERRCODE = 'P0001';
    END IF;
    IF v_p.isupfront THEN
        RAISE EXCEPTION 'This was paid with the purchase. Reverse the purchase instead.' USING ERRCODE = 'P0001';
    END IF;
    IF fnlivestock_supplierpaymentrefunded(p_paymentid) > 0 THEN
        RAISE EXCEPTION 'The supplier paid some of this back. Reverse that refund first.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN
        RAISE EXCEPTION 'Say why it is being reversed.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestocksupplierpayments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE paymentid = p_paymentid;
    PERFORM fnlivestock_reversecash('SupplierPayment', p_paymentid, p_by, btrim(p_reason));
END
$f$;

-- ---------------------------------------------------------------------------
-- 5. IAM
-- ---------------------------------------------------------------------------
DO $iam$
DECLARE v integer := 0;
BEGIN
    v := v + splivestock_iammirror('supplier-credits', 'supplier-credits', 'Finance', 'Supplier Credits & Advances',
            'Money suppliers hold for the farm: advances, overpayments, credit notes; refunds from suppliers.', 82);
    RAISE NOTICE '594: % livestock permission key(s) added.', v;
END
$iam$;

COMMIT;
