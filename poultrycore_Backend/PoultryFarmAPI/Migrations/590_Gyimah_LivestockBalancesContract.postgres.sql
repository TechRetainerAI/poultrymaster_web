-- 590: Livestock answers the shared Customer/Supplier Balances contract.
--
-- Poultry's Customer Balances, Customer Payments, Supplier Balances and
-- Supplier Payments pages are one set of components (components/balances,
-- components/payments) that talk to one contract (lib/api/balances.ts,
-- Models/BalanceModels.cs). Hotel joined it in 332; this is livestock's turn,
-- under api/Livestock/balances/* so it does not collide with the livestock
-- routes that already exist.
--
-- What changes in the data:
--   * both payment tables get a payment NUMBER (PAY-0001 customer side,
--     SPAY-0001 supplier side) given by a trigger, so upfront payments taken
--     with a sale / purchase are numbered too; old rows are numbered oldest first
--   * both payment tables get a payment METHOD (Cash, Mobile Money, ...)
-- Everything else is read-only functions over the 461/462 tables, plus one
-- record function that takes explicit allocations (the shared dialog lets the
-- person choose which sales or purchases a payment settles).
--
-- Every function returns jsonb in the contract's camelCase. "side" is
-- 'customer' or 'supplier'. Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Payment number + method
-- ---------------------------------------------------------------------------
ALTER TABLE livestockcustomerpayments ADD COLUMN IF NOT EXISTS paymentnumber text;
ALTER TABLE livestockcustomerpayments ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE livestocksupplierpayments ADD COLUMN IF NOT EXISTS paymentnumber text;
ALTER TABLE livestocksupplierpayments ADD COLUMN IF NOT EXISTS method text;

-- What kind of money a payment row is. 'Payment' is real money received/paid.
-- The others are credit added by hand (592 customer side, 594 supplier side):
-- 'OpeningCredit' and 'CreditNote' move no cash, so they have no account;
-- 'Deposit' is money paid in advance (cash, with an account). The supplier
-- side's kinds are poultry's: SupplierCreditNote / SupplierOpeningCredit /
-- SupplierManualCredit, none with cash (a supplier advance is a plain Payment
-- set against nothing).
ALTER TABLE livestockcustomerpayments ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'Payment';
ALTER TABLE livestocksupplierpayments ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'Payment';
ALTER TABLE livestockcustomerpayments ALTER COLUMN accountid DROP NOT NULL;
ALTER TABLE livestocksupplierpayments ALTER COLUMN accountid DROP NOT NULL;
ALTER TABLE livestockcustomerpayments DROP CONSTRAINT IF EXISTS livestockcustomerpayments_kind_check;
ALTER TABLE livestockcustomerpayments ADD CONSTRAINT livestockcustomerpayments_kind_check
    CHECK (kind IN ('Payment', 'Deposit', 'OpeningCredit', 'CreditNote')
           AND (kind IN ('OpeningCredit', 'CreditNote') OR accountid IS NOT NULL));
ALTER TABLE livestocksupplierpayments DROP CONSTRAINT IF EXISTS livestocksupplierpayments_kind_check;
-- Supplier side uses poultry's supplier credit kinds (594); none of them moves cash.
ALTER TABLE livestocksupplierpayments ADD CONSTRAINT livestocksupplierpayments_kind_check
    CHECK (kind IN ('Payment', 'SupplierCreditNote', 'SupplierOpeningCredit', 'SupplierManualCredit')
           AND (kind <> 'Payment' OR accountid IS NOT NULL));

CREATE OR REPLACE FUNCTION public.fnlivestock_paymentnumber_trg()
 RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE v_prefix text; v_n integer;
BEGIN
    IF NEW.paymentnumber IS NOT NULL THEN RETURN NEW; END IF;
    v_prefix := CASE TG_TABLE_NAME WHEN 'livestockcustomerpayments' THEN 'PAY-' ELSE 'SPAY-' END;
    PERFORM pg_advisory_xact_lock(hashtext(TG_TABLE_NAME || ':' || NEW.farmid));
    IF TG_TABLE_NAME = 'livestockcustomerpayments' THEN
        SELECT COALESCE(max(substring(paymentnumber FROM '^PAY-(\d+)$')::int), 0) + 1 INTO v_n
          FROM livestockcustomerpayments WHERE farmid = NEW.farmid;
    ELSE
        SELECT COALESCE(max(substring(paymentnumber FROM '^SPAY-(\d+)$')::int), 0) + 1 INTO v_n
          FROM livestocksupplierpayments WHERE farmid = NEW.farmid;
    END IF;
    NEW.paymentnumber := v_prefix || lpad(v_n::text, 4, '0');
    RETURN NEW;
END
$f$;

DROP TRIGGER IF EXISTS trglivestockcustomerpayments_number ON livestockcustomerpayments;
CREATE TRIGGER trglivestockcustomerpayments_number BEFORE INSERT ON livestockcustomerpayments
    FOR EACH ROW EXECUTE FUNCTION fnlivestock_paymentnumber_trg();
DROP TRIGGER IF EXISTS trglivestocksupplierpayments_number ON livestocksupplierpayments;
CREATE TRIGGER trglivestocksupplierpayments_number BEFORE INSERT ON livestocksupplierpayments
    FOR EACH ROW EXECUTE FUNCTION fnlivestock_paymentnumber_trg();

-- Number what is already there, oldest first, per farm.
UPDATE livestockcustomerpayments p SET paymentnumber = 'PAY-' || lpad(x.n::text, 4, '0')
FROM (SELECT paymentid, row_number() OVER (PARTITION BY farmid ORDER BY paymentdate, paymentid) AS n
      FROM livestockcustomerpayments) x
WHERE x.paymentid = p.paymentid AND p.paymentnumber IS NULL;
UPDATE livestocksupplierpayments p SET paymentnumber = 'SPAY-' || lpad(x.n::text, 4, '0')
FROM (SELECT paymentid, row_number() OVER (PARTITION BY farmid ORDER BY paymentdate, paymentid) AS n
      FROM livestocksupplierpayments) x
WHERE x.paymentid = p.paymentid AND p.paymentnumber IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcustomerpayments_number ON livestockcustomerpayments (farmid, paymentnumber);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestocksupplierpayments_number ON livestocksupplierpayments (farmid, paymentnumber);

-- ---------------------------------------------------------------------------
-- 2. Documents behind a balance (one place, so later phases add debts here)
-- ---------------------------------------------------------------------------
-- Every unreversed sale (customer side) or purchase (supplier side) with what
-- was paid on it and what is still open.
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
    SELECT p.supplierid, 'Purchase', p.purchaseid, p.reference, p.purchasedate,
           COALESCE(p.reference, 'Purchase #' || p.purchaseid),
           (SELECT string_agg(COALESCE(i.name, b.batchcode, l.description, l.expensecategory), ', ' ORDER BY l.lineid)
              FROM livestockpurchaselines l LEFT JOIN livestockitems i ON i.itemid = l.itemid
              LEFT JOIN livestockbatches b ON b.batchid = l.batchid
             WHERE l.purchaseid = p.purchaseid),
           p.total, fnlivestock_purchasepaid(p.purchaseid), p.total - fnlivestock_purchasepaid(p.purchaseid), p.duedate
      FROM livestockpurchases p
     WHERE p_side = 'supplier' AND p.farmid = p_farmid AND p.reversedat IS NULL;
$f$;

-- Every payment on one side, as (id, party, date, amount, ...) rows.
CREATE OR REPLACE FUNCTION public.fnlivestockbal_payments(p_farmid text, p_side text)
 RETURNS TABLE (paymentid integer, paymentnumber text, partyid integer, paymentdate date, createdat timestamp, amount numeric,
                method text, reference text, notes text, isupfront boolean, accountid integer, createdby text,
                reversedat timestamp, reversedby text, reversereason text, kind text)
 LANGUAGE sql STABLE AS $f$
    SELECT cp.paymentid, cp.paymentnumber, cp.customerid, cp.paymentdate, cp.createdat, cp.amount, cp.method, cp.reference, cp.notes,
           cp.isupfront, cp.accountid, cp.createdby, cp.reversedat, cp.reversedby, cp.reversereason, cp.kind
      FROM livestockcustomerpayments cp WHERE p_side = 'customer' AND cp.farmid = p_farmid
    UNION ALL
    SELECT sp.paymentid, sp.paymentnumber, sp.supplierid, sp.paymentdate, sp.createdat, sp.amount, sp.method, sp.reference, sp.notes,
           sp.isupfront, sp.accountid, sp.createdby, sp.reversedat, sp.reversedby, sp.reversereason, sp.kind
      FROM livestocksupplierpayments sp WHERE p_side = 'supplier' AND sp.farmid = p_farmid;
$f$;

-- Allocations of one side: which payment put how much on which document.
CREATE OR REPLACE FUNCTION public.fnlivestockbal_allocs(p_farmid text, p_side text)
 RETURNS TABLE (allocationid integer, paymentid integer, documenttype text, documentid integer, amount numeric, active boolean)
 LANGUAGE sql STABLE AS $f$
    SELECT al.allocationid, al.paymentid, 'Sale', al.saleid, al.amount, cp.reversedat IS NULL
      FROM livestockcustomerallocations al JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid
     WHERE p_side = 'customer' AND cp.farmid = p_farmid
    UNION ALL
    SELECT al.allocationid, al.paymentid, 'Purchase', al.purchaseid, al.amount, sp.reversedat IS NULL
      FROM livestocksupplierallocations al JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid
     WHERE p_side = 'supplier' AND sp.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_side(p_side text)
 RETURNS text LANGUAGE plpgsql IMMUTABLE AS $f$
BEGIN
    IF p_side IS NULL OR p_side NOT IN ('customer', 'supplier') THEN
        RAISE EXCEPTION 'Unknown balance side.' USING ERRCODE = 'P0001';
    END IF;
    RETURN p_side;
END
$f$;

-- ---------------------------------------------------------------------------
-- 3. Reads
-- ---------------------------------------------------------------------------
-- PartyBalanceRow[]. p_filter: {from, to, partyId, status: All|Partial|Unpaid|Overdue, minBalance, search}
-- A party is listed while something it owes (or is owed) is still open.
CREATE OR REPLACE FUNCTION public.splivestockbal_parties(p_farmid text, p_side text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH d AS (
        SELECT * FROM fnlivestockbal_docs(p_farmid, fnlivestockbal_side(p_side)) d
        WHERE d.balance > 0 AND d.partyid IS NOT NULL
          AND (NULLIF(p_filter->>'from', '') IS NULL OR d.docdate >= (p_filter->>'from')::date)
          AND (NULLIF(p_filter->>'to', '') IS NULL OR d.docdate <= (p_filter->>'to')::date)
          AND (CASE COALESCE(NULLIF(p_filter->>'status', ''), 'All')
                 WHEN 'Partial' THEN d.paid > 0
                 WHEN 'Unpaid'  THEN d.paid = 0
                 WHEN 'Overdue' THEN d.duedate < (now() at time zone 'utc')::date
                 ELSE TRUE END)
    ), parties AS (
        SELECT d.partyid, SUM(d.balance) AS bal, count(*) AS n, min(d.docdate) AS oldest, max(d.docdate) AS latest,
               SUM(CASE WHEN d.duedate < (now() at time zone 'utc')::date THEN d.balance ELSE 0 END) AS overdue,
               SUM(d.total) AS invoiced, SUM(d.paid) AS paidsum
        FROM d GROUP BY d.partyid
    ), named AS (
        SELECT p.*, COALESCE(c.name, s.name) AS name, COALESCE(c.contactphone, s.contactphone) AS phone,
               COALESCE(c.contactemail, s.contactemail) AS email, COALESCE(c.paymenttermsdays, s.paymenttermsdays, 0) AS terms
        FROM parties p
        LEFT JOIN customer c ON p_side = 'customer' AND c.customerid = p.partyid
        LEFT JOIN supplier s ON p_side = 'supplier' AND s.supplierid = p.partyid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'partyId', n.partyid, 'partyName', n.name, 'contactPhone', n.phone, 'contactEmail', n.email,
        'paymentTermsDays', n.terms, 'totalBalance', n.bal, 'openDocumentCount', n.n,
        'oldestDocumentDate', n.oldest, 'latestDocumentDate', n.latest,
        'lastPaymentDate', (SELECT max(pm.paymentdate) FROM fnlivestockbal_payments(p_farmid, p_side) pm
                            WHERE pm.partyid = n.partyid AND pm.reversedat IS NULL),
        'overdueAmount', n.overdue, 'totalInvoiced', n.invoiced, 'totalPaid', n.paidsum)
        ORDER BY n.bal DESC, lower(n.name)), '[]'::jsonb)
    FROM named n
    WHERE (NULLIF(p_filter->>'partyId', '') IS NULL OR n.partyid = (p_filter->>'partyId')::int)
      AND (NULLIF(p_filter->>'minBalance', '') IS NULL OR n.bal >= (p_filter->>'minBalance')::numeric)
      AND (NULLIF(btrim(p_filter->>'search'), '') IS NULL
           OR n.name ILIKE '%' || btrim(p_filter->>'search') || '%'
           OR COALESCE(n.phone, '') ILIKE '%' || btrim(p_filter->>'search') || '%');
$f$;

-- BalanceSummary.
CREATE OR REPLACE FUNCTION public.splivestockbal_summary(p_farmid text, p_side text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH per AS (
        SELECT d.partyid, SUM(d.balance) AS bal,
               SUM(CASE WHEN d.duedate < (now() at time zone 'utc')::date THEN d.balance ELSE 0 END) AS overdue
        FROM fnlivestockbal_docs(p_farmid, fnlivestockbal_side(p_side)) d
        WHERE d.balance > 0 AND d.partyid IS NOT NULL GROUP BY d.partyid
    ), top AS (
        SELECT per.bal, COALESCE(c.name, s.name) AS name FROM per
        LEFT JOIN customer c ON p_side = 'customer' AND c.customerid = per.partyid
        LEFT JOIN supplier s ON p_side = 'supplier' AND s.supplierid = per.partyid
        ORDER BY per.bal DESC LIMIT 1
    )
    SELECT jsonb_build_object(
        'totalBalance', COALESCE((SELECT SUM(bal) FROM per), 0),
        'partyCount', (SELECT count(*) FROM per),
        'overdueBalance', COALESCE((SELECT SUM(overdue) FROM per), 0),
        'paymentsToday', COALESCE((SELECT SUM(pm.amount) FROM fnlivestockbal_payments(p_farmid, p_side) pm
                                   WHERE pm.reversedat IS NULL AND pm.paymentdate = (now() at time zone 'utc')::date), 0),
        'largestBalance', COALESCE((SELECT bal FROM top), 0),
        'largestBalanceParty', (SELECT name FROM top));
$f$;

-- OpenDocumentRow[] for one party. p_filter: {from, to, status}
CREATE OR REPLACE FUNCTION public.splivestockbal_opendocs(p_farmid text, p_side text, p_partyid integer, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'documentType', d.documenttype, 'documentId', d.documentid, 'reference', d.reference, 'documentDate', d.docdate,
        'label', d.label, 'description', d.description, 'totalAmount', d.total, 'amountPaid', d.paid, 'balance', d.balance,
        'dueDate', d.duedate, 'ageDays', (now() at time zone 'utc')::date - d.docdate,
        'status', CASE WHEN d.paid > 0 THEN 'Partial' ELSE 'Unpaid' END,
        'isOverdue', COALESCE(d.duedate < (now() at time zone 'utc')::date, FALSE),
        'cashAccountId', NULL)
        ORDER BY d.docdate, d.documentid), '[]'::jsonb)
    FROM fnlivestockbal_docs(p_farmid, fnlivestockbal_side(p_side)) d
    WHERE d.partyid = p_partyid AND d.balance > 0
      AND (NULLIF(p_filter->>'from', '') IS NULL OR d.docdate >= (p_filter->>'from')::date)
      AND (NULLIF(p_filter->>'to', '') IS NULL OR d.docdate <= (p_filter->>'to')::date)
      AND (CASE COALESCE(NULLIF(p_filter->>'status', ''), 'All')
             WHEN 'Partial' THEN d.paid > 0
             WHEN 'Unpaid'  THEN d.paid = 0
             WHEN 'Overdue' THEN d.duedate < (now() at time zone 'utc')::date
             ELSE TRUE END);
$f$;

-- What was still open on a document just before a given payment: its total
-- less every earlier (lower id) unreversed payment set against it.
-- A document's total, reversed or not (594 adds the debt types).
CREATE OR REPLACE FUNCTION public.fnlivestockbal_doctotal(p_doctype text, p_documentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE p_doctype
             WHEN 'Sale' THEN (SELECT total FROM livestocksales WHERE saleid = p_documentid)
             WHEN 'Purchase' THEN (SELECT total FROM livestockpurchases WHERE purchaseid = p_documentid)
           END;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_before(p_farmid text, p_side text, p_doctype text, p_documentid integer, p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(fnlivestockbal_doctotal(p_doctype, p_documentid), 0)
         - COALESCE((SELECT SUM(a.amount) FROM fnlivestockbal_allocs(p_farmid, p_side) a
                     WHERE a.documenttype = p_doctype AND a.documentid = p_documentid AND a.active AND a.paymentid < p_paymentid), 0);
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockbal_paymentjson(p_farmid text, p_side text, p_paymentid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH pm AS (SELECT * FROM fnlivestockbal_payments(p_farmid, p_side) x WHERE x.paymentid = p_paymentid),
         al AS (SELECT * FROM fnlivestockbal_allocs(p_farmid, p_side) a WHERE a.paymentid = p_paymentid),
         one AS (SELECT al.documenttype, al.documentid, al.amount FROM al WHERE (SELECT count(*) FROM al) = 1)
    SELECT jsonb_build_object(
        'paymentId', pm.paymentid::text, 'paymentNumber', pm.paymentnumber, 'partyId', pm.partyid,
        'partyName', COALESCE((SELECT name FROM customer WHERE p_side = 'customer' AND customerid = pm.partyid),
                              (SELECT name FROM supplier WHERE p_side = 'supplier' AND supplierid = pm.partyid)),
        'paymentDate', pm.paymentdate, 'createdAt', pm.createdat, 'totalAmount', pm.amount,
        'paymentMethod', pm.method, 'reference', pm.reference, 'notes', pm.notes,
        -- Poultry's source codes, so the shared pages label them the same way.
        'sourceType', CASE WHEN pm.kind <> 'Payment' THEN pm.kind
                           WHEN pm.isupfront THEN (CASE p_side WHEN 'customer' THEN 'SaleEntry' ELSE 'PurchaseEntry' END)
                           ELSE (CASE p_side WHEN 'customer' THEN 'CustomerBalances' ELSE 'SupplierBalances' END) END,
        'status', CASE WHEN pm.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
        'allocationCount', (SELECT count(*) FROM al), 'cashAccountId', pm.accountid,
        'cashAccountName', (SELECT name FROM livestockcashaccounts WHERE accountid = pm.accountid),
        'createdBy', pm.createdby, 'reversedBy', pm.reversedby, 'reversedAt', pm.reversedat, 'reversalReason', pm.reversereason,
        'saleId', (SELECT documentid FROM one),
        'saleTotal', (SELECT fnlivestockbal_doctotal(one.documenttype, one.documentid) FROM one),
        'balanceBefore', (SELECT fnlivestockbal_before(p_farmid, p_side, one.documenttype, one.documentid, pm.paymentid) FROM one),
        'amountApplied', (SELECT amount FROM one),
        'balanceAfter', (SELECT fnlivestockbal_before(p_farmid, p_side, one.documenttype, one.documentid, pm.paymentid) - one.amount FROM one),
        'plAmount', 0, 'excludedFromPL', FALSE)
    FROM pm;
$f$;

-- PaymentHistoryRow[]. p_filter: {partyId, documentType, documentId, from, to}
CREATE OR REPLACE FUNCTION public.splivestockbal_paymentlist(p_farmid text, p_side text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(fnlivestockbal_paymentjson(p_farmid, p_side, pm.paymentid)
                              ORDER BY pm.paymentdate DESC, pm.paymentid DESC), '[]'::jsonb)
    FROM fnlivestockbal_payments(p_farmid, fnlivestockbal_side(p_side)) pm
    WHERE (NULLIF(p_filter->>'partyId', '') IS NULL OR pm.partyid = (p_filter->>'partyId')::int)
      AND (NULLIF(p_filter->>'from', '') IS NULL OR pm.paymentdate >= (p_filter->>'from')::date)
      AND (NULLIF(p_filter->>'to', '') IS NULL OR pm.paymentdate <= (p_filter->>'to')::date)
      AND (NULLIF(p_filter->>'documentId', '') IS NULL OR EXISTS (
            SELECT 1 FROM fnlivestockbal_allocs(p_farmid, p_side) a
            WHERE a.paymentid = pm.paymentid AND a.documentid = (p_filter->>'documentId')::int
              AND (NULLIF(p_filter->>'documentType', '') IS NULL OR a.documenttype = p_filter->>'documentType')));
$f$;

-- {payment, allocations[]} for one payment.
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
            'reference', COALESCE(s.reference, p.reference), 'documentDate', COALESCE(s.saledate, p.purchasedate),
            'label', COALESCE(s.reference, p.reference, a.documenttype || ' #' || a.documentid),
            'documentTotal', COALESCE(s.total, p.total), 'amountApplied', a.amount,
            'balanceBefore', fnlivestockbal_before(p_farmid, p_side, a.documenttype, a.documentid, a.paymentid),
            'balanceAfter', fnlivestockbal_before(p_farmid, p_side, a.documenttype, a.documentid, a.paymentid) - a.amount,
            'status', CASE WHEN a.active THEN 'Posted' ELSE 'Reversed' END) ORDER BY a.allocationid), '[]'::jsonb)
        FROM fnlivestockbal_allocs(p_farmid, p_side) a
        LEFT JOIN livestocksales s ON a.documenttype = 'Sale' AND s.saleid = a.documentid
        LEFT JOIN livestockpurchases p ON a.documenttype = 'Purchase' AND p.purchaseid = a.documentid
        WHERE a.paymentid = p_paymentid));
END
$f$;

-- StatementLine[] for one party, with an opening balance when a start date is given.
CREATE OR REPLACE FUNCTION public.splivestockbal_statement(p_farmid text, p_side text, p_partyid integer, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    PERFORM fnlivestockbal_side(p_side);
    IF NOT EXISTS (SELECT 1 FROM customer WHERE p_side = 'customer' AND customerid = p_partyid AND farmid = p_farmid)
       AND NOT EXISTS (SELECT 1 FROM supplier WHERE p_side = 'supplier' AND supplierid = p_partyid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That % was not found.', p_side USING ERRCODE = 'P0001';
    END IF;
    RETURN (
        WITH al AS (SELECT a.paymentid, count(*)::int AS n, min(a.documenttype) AS doctype, min(a.documentid) AS docid
                      FROM fnlivestockbal_allocs(p_farmid, p_side) a GROUP BY a.paymentid),
        y AS (
            SELECT d.docdate AS d, 0 AS ord, d.documentid AS id, d.documenttype AS etype, d.reference AS ref,
                   d.description AS descr, d.total AS debit, 0::numeric AS credit,
                   d.documenttype AS doctype, d.documentid AS docid, NULL::text AS payid, NULL::int AS alloccount, NULL::text AS srctype
              FROM fnlivestockbal_docs(p_farmid, p_side) d WHERE d.partyid = p_partyid
            UNION ALL
            SELECT pm.paymentdate, 1, pm.paymentid, 'Payment', COALESCE(pm.paymentnumber, pm.reference),
                   CASE WHEN pm.isupfront THEN (CASE p_side WHEN 'customer' THEN 'Paid with the sale' ELSE 'Paid with the purchase' END)
                        ELSE COALESCE('Payment ' || pm.reference, 'Payment') END,
                   0, pm.amount,
                   CASE WHEN al.n = 1 THEN al.doctype END, CASE WHEN al.n = 1 THEN al.docid END,
                   pm.paymentid::text, COALESCE(al.n, 0), CASE WHEN pm.isupfront THEN 'Upfront' ELSE 'Payment' END
              FROM fnlivestockbal_payments(p_farmid, p_side) pm LEFT JOIN al ON al.paymentid = pm.paymentid
             WHERE pm.partyid = p_partyid AND pm.reversedat IS NULL
        ),
        o AS (SELECT COALESCE(SUM(debit - credit), 0) AS v FROM y WHERE p_from IS NOT NULL AND y.d < p_from),
        rows AS (
            SELECT 0 AS k, jsonb_build_object('entryDate', p_from, 'entryType', 'OpeningBalance', 'reference', NULL,
                       'description', 'Balance brought forward', 'debit', GREATEST(o.v, 0), 'credit', GREATEST(-o.v, 0),
                       'runningBalance', o.v) AS j
              FROM o WHERE p_from IS NOT NULL
            UNION ALL
            SELECT row_number() OVER (ORDER BY y.d, y.ord, y.id),
                   jsonb_build_object('entryDate', y.d, 'entryType', y.etype, 'reference', y.ref, 'description', y.descr,
                       'debit', y.debit, 'credit', y.credit,
                       'runningBalance', (SELECT v FROM o) + SUM(y.debit - y.credit) OVER (ORDER BY y.d, y.ord, y.id),
                       'documentType', y.doctype, 'documentId', y.docid, 'paymentId', y.payid,
                       'allocationCount', y.alloccount, 'sourceType', y.srctype)
              FROM y WHERE (p_from IS NULL OR y.d >= p_from) AND (p_to IS NULL OR y.d <= p_to)
        )
        SELECT COALESCE(jsonb_agg(j ORDER BY k), '[]'::jsonb) FROM rows);
END
$f$;

-- BalanceAuditRow[]: documents whose payments add up to more than the document.
-- Livestock derives "paid" from allocations, so only an over-allocation can show.
CREATE OR REPLACE FUNCTION public.splivestockbal_audit(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('side', x.side, 'documentType', x.documenttype, 'documentId', x.documentid,
               'amountPaid', x.paid, 'allocated', x.paid, 'difference', x.paid - x.total)), '[]'::jsonb)
    FROM (SELECT 'customer' AS side, d.* FROM fnlivestockbal_docs(p_farmid, 'customer') d
          UNION ALL SELECT 'supplier', d.* FROM fnlivestockbal_docs(p_farmid, 'supplier') d) x
    WHERE x.paid > x.total;
$f$;

-- Locks a document row (594 adds the debt types).
CREATE OR REPLACE FUNCTION public.fnlivestockbal_lockdoc(p_farmid text, p_doctype text, p_documentid integer)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF p_doctype = 'Sale' THEN
        PERFORM 1 FROM livestocksales WHERE saleid = p_documentid AND farmid = p_farmid FOR UPDATE;
    ELSIF p_doctype = 'Purchase' THEN
        PERFORM 1 FROM livestockpurchases WHERE purchaseid = p_documentid AND farmid = p_farmid FOR UPDATE;
    END IF;
END
$f$;

-- Sets part of a payment against one document (594 adds the debt types).
CREATE OR REPLACE FUNCTION public.fnlivestockbal_allocate(p_side text, p_paymentid integer, p_doctype text, p_documentid integer,
    p_amount numeric, p_fromcredit boolean, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer;
BEGIN
    IF p_side = 'customer' AND p_doctype = 'Sale' THEN
        INSERT INTO livestockcustomerallocations (paymentid, saleid, amount) VALUES (p_paymentid, p_documentid, p_amount)
        RETURNING allocationid INTO v_id;
    ELSIF p_side = 'supplier' AND p_doctype = 'Purchase' THEN
        INSERT INTO livestocksupplierallocations (paymentid, purchaseid, amount) VALUES (p_paymentid, p_documentid, p_amount)
        RETURNING allocationid INTO v_id;
    ELSE
        RAISE EXCEPTION 'A payment cannot be set against that.' USING ERRCODE = 'P0001';
    END IF;
    RETURN v_id;
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Writes
-- ---------------------------------------------------------------------------
-- Records one payment against the documents the person chose.
-- p_r: RecordPaymentRequest {partyId, amount, paymentDate, paymentMethod, cashAccountId,
--      reference, notes, allocations: [{documentType, documentId | saleId, amount}]}
CREATE OR REPLACE FUNCTION public.splivestockbal_record(p_farmid text, p_side text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_party integer := NULLIF(p_r->>'partyId', '')::int;
    v_amount numeric := round(NULLIF(p_r->>'amount', '')::numeric, 2);
    v_date date := COALESCE(NULLIF(p_r->>'paymentDate', '')::date, (now() at time zone 'utc')::date);
    v_acc integer := NULLIF(p_r->>'cashAccountId', '')::int;
    v_name text; v_id integer; v_sum numeric := 0; a jsonb; v_doc integer; v_take numeric; v_open numeric; v_type text;
BEGIN
    PERFORM fnlivestockbal_side(p_side);
    IF v_amount IS NULL OR v_amount <= 0 THEN
        RAISE EXCEPTION 'Enter the amount %.', CASE p_side WHEN 'customer' THEN 'received' ELSE 'paid' END USING ERRCODE = 'P0001';
    END IF;
    IF v_acc IS NULL THEN
        RAISE EXCEPTION 'Choose the cash account the money goes %.', CASE p_side WHEN 'customer' THEN 'into' ELSE 'out of' END USING ERRCODE = 'P0001';
    END IF;
    IF p_side = 'customer' THEN
        SELECT name INTO v_name FROM customer WHERE customerid = v_party AND farmid = p_farmid;
    ELSE
        SELECT name INTO v_name FROM supplier WHERE supplierid = v_party AND farmid = p_farmid;
    END IF;
    IF v_name IS NULL THEN
        RAISE EXCEPTION 'Choose the %.', p_side USING ERRCODE = 'P0001';
    END IF;
    -- A payment may be set against nothing: an advance, held as credit
    -- (customer side 592, supplier side 594).

    IF p_side = 'customer' THEN
        INSERT INTO livestockcustomerpayments (farmid, customerid, paymentdate, amount, accountid, reference, notes, method, isupfront, createdby)
        VALUES (p_farmid, v_party, v_date, v_amount, v_acc, NULLIF(btrim(p_r->>'reference'), ''), NULLIF(btrim(p_r->>'notes'), ''),
                NULLIF(btrim(p_r->>'paymentMethod'), ''), FALSE, p_by)
        RETURNING paymentid INTO v_id;
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, v_amount, 'CustomerPayment', 'Received from ' || v_name, p_by, 'CustomerPayment', v_id);
    ELSE
        INSERT INTO livestocksupplierpayments (farmid, supplierid, paymentdate, amount, accountid, reference, notes, method, isupfront, createdby)
        VALUES (p_farmid, v_party, v_date, v_amount, v_acc, NULLIF(btrim(p_r->>'reference'), ''), NULLIF(btrim(p_r->>'notes'), ''),
                NULLIF(btrim(p_r->>'paymentMethod'), ''), FALSE, p_by)
        RETURNING paymentid INTO v_id;
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, -v_amount, 'SupplierPayment', 'Paid ' || v_name, p_by, 'SupplierPayment', v_id);
    END IF;

    FOR a IN SELECT * FROM jsonb_array_elements(COALESCE(p_r->'allocations', '[]'::jsonb)) LOOP
        v_doc := COALESCE(NULLIF(a->>'documentId', '')::int, NULLIF(a->>'saleId', '')::int);
        v_take := round(NULLIF(a->>'amount', '')::numeric, 2);
        CONTINUE WHEN v_take IS NULL OR v_take = 0;
        IF v_take < 0 THEN
            RAISE EXCEPTION 'An amount set against a % cannot be negative.', CASE p_side WHEN 'customer' THEN 'sale' ELSE 'purchase' END
                USING ERRCODE = 'P0001';
        END IF;
        v_type := COALESCE(NULLIF(a->>'documentType', ''), CASE p_side WHEN 'customer' THEN 'Sale' ELSE 'Purchase' END);
        -- Lock the document so two payments at once cannot both take its last open amount.
        PERFORM fnlivestockbal_lockdoc(p_farmid, v_type, v_doc);
        v_open := NULL;
        SELECT d.balance INTO v_open FROM fnlivestockbal_docs(p_farmid, p_side) d
         WHERE d.documenttype = v_type AND d.documentid = v_doc AND d.partyid = v_party;
        IF v_open IS NULL THEN
            RAISE EXCEPTION 'That % does not belong to %.', CASE p_side WHEN 'customer' THEN 'sale' ELSE 'purchase' END, v_name
                USING ERRCODE = 'P0001';
        END IF;
        IF v_take > v_open THEN
            RAISE EXCEPTION 'Only % is still open on that %; you set % against it.', to_char(v_open, 'FM999,999,999,990.00'),
                CASE p_side WHEN 'customer' THEN 'sale' ELSE 'purchase' END, to_char(v_take, 'FM999,999,999,990.00')
                USING ERRCODE = 'P0001';
        END IF;
        PERFORM fnlivestockbal_allocate(p_side, v_id, v_type, v_doc, v_take, FALSE, p_by);
        v_sum := v_sum + v_take;
    END LOOP;

    IF v_sum > v_amount THEN
        RAISE EXCEPTION 'You set % against % but the payment is only %.', to_char(v_sum, 'FM999,999,999,990.00'),
            CASE p_side WHEN 'customer' THEN 'sales' ELSE 'purchases' END, to_char(v_amount, 'FM999,999,999,990.00')
            USING ERRCODE = 'P0001';
    END IF;
    -- What is not set against a document stays as credit: the customer's
    -- (592) or the one the supplier holds for the farm (594). Both are worked
    -- out from the payment, never stored.
    RETURN v_id;
END
$f$;

-- Reverses a payment (the 461/462 rules: not an upfront one, a reason is needed).
-- Returns how many allocations it undid.
CREATE OR REPLACE FUNCTION public.splivestockbal_reverse(p_farmid text, p_side text, p_paymentid integer, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM fnlivestockbal_side(p_side);
    SELECT count(*) INTO v_n FROM fnlivestockbal_allocs(p_farmid, p_side) a WHERE a.paymentid = p_paymentid AND a.active;
    IF p_side = 'customer' THEN
        PERFORM splivestockcustomerpayment_reverse(p_farmid, p_paymentid, p_reason, p_by);
    ELSE
        PERFORM splivestocksupplierpayment_reverse(p_farmid, p_paymentid, p_reason, p_by);
    END IF;
    RETURN v_n;
END
$f$;

COMMIT;
