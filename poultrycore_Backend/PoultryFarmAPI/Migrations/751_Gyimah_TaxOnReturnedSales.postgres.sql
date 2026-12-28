-- 751: Tax on returned and reversed sales.
--  Approving a sale puts its tax in the tax ledger as owed to the tax office. When items were returned, or the whole
--  sale was reversed, that entry was never taken back: "Tax owed" stayed too high and the balance sheet showed the
--  same amount as "Not explained".
--  A  A return / reversal posts an 'OutputTaxReversal' entry (trigger, so every way of returning is covered),
--     never more than the sale's own tax. Returns and reversals made before this are given their entry once.
--  B  Pending tax, and paying it: a sale's tax is what is left after its returns
--  C  Tax summary, tax return figures, sales tax register, tax by project: returned tax is taken off on the return date
-- No cash moves and no sale, return or payment is changed. Idempotent. Stops if a function body is not the expected one.

CREATE OR REPLACE FUNCTION pg_temp.patch751(p_fn text, p_old text, p_new text, p_done text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text; o text := replace(p_old, E'\r', ''); n text := replace(p_new, E'\r', '');
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '751: % not found', p_fn; END IF;
    IF position(p_done IN v) > 0 THEN RETURN; END IF;
    IF position(o IN v) = 0 THEN RAISE EXCEPTION '751: anchor not found in %: %', p_fn, left(o, 90); END IF;
    EXECUTE replace(v, o, n);
END $f$;

-- ============================================================ A. the ledger entry
-- tax already taken back on a sale
CREATE OR REPLACE FUNCTION fngeneric_outputtaxreversed(p_farmid text, p_sourcetype text, p_sourceid integer) RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(sum(l.creditamount), 0) FROM generictaxledger l
    WHERE p_sourcetype = 'Sale' AND l.farmid = p_farmid AND l.sourcetype = 'Sale' AND l.sourceid = p_sourceid AND l.entrytype = 'OutputTaxReversal';
$f$;

-- p_returnid NULL = the whole sale was reversed: whatever is left of its tax
CREATE OR REPLACE FUNCTION fngeneric_postoutputtaxreversal(p_farmid text, p_saleid integer, p_returnid integer, p_amount numeric, p_date date, p_what text, p_by text)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_left numeric; v_amt numeric; v_auth integer;
BEGIN
    IF EXISTS (SELECT 1 FROM generictaxledger l WHERE l.farmid = p_farmid AND l.sourcetype = 'Sale' AND l.sourceid = p_saleid
                 AND l.entrytype = 'OutputTaxReversal' AND l.sourcelineid IS NOT DISTINCT FROM p_returnid) THEN RETURN; END IF;
    SELECT COALESCE(sum(l.debitamount), 0), max(l.taxauthorityid) INTO v_left, v_auth
    FROM generictaxledger l WHERE l.farmid = p_farmid AND l.sourcetype = 'Sale' AND l.sourceid = p_saleid AND l.entrytype = 'OutputTax';
    v_left := v_left - fngeneric_outputtaxreversed(p_farmid, 'Sale', p_saleid);
    v_amt := LEAST(COALESCE(p_amount, v_left), v_left);
    IF v_amt <= 0 THEN RETURN; END IF;
    INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, sourcelineid, taxauthorityid, debitamount, creditamount, description, createdby)
    VALUES (p_farmid, p_date, 'OutputTaxReversal', 'Sale', p_saleid, p_returnid, v_auth, 0, v_amt, left(p_what, 200), p_by);
END $f$;

CREATE OR REPLACE FUNCTION fngeneric_returntax_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM fngeneric_postoutputtaxreversal(NEW.farmid, NEW.genericsaleid, NEW.salereturnid, NEW.taxamount, NEW.returndate::date,
        'Tax on items returned, ' || fngenericsalereturn_reference(NEW.salereturnid), NEW.createdby);
    RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_genericsalereturns_tax ON genericsalereturns;
CREATE TRIGGER trg_genericsalereturns_tax AFTER INSERT OR UPDATE OF taxamount ON genericsalereturns
    FOR EACH ROW WHEN (NEW.taxamount > 0) EXECUTE FUNCTION fngeneric_returntax_trg();

CREATE OR REPLACE FUNCTION fngeneric_reversedsaletax_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM fngeneric_postoutputtaxreversal(NEW.farmid, NEW.genericsaleid, NULL, NULL, fncompany_businessdate(NEW.farmid),
        'Tax on reversed sale ' || COALESCE(NULLIF(NEW.receiptnumber, ''), '#' || NEW.genericsaleid), NEW.reversedby);
    RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_genericsales_reversedtax ON genericsales;
CREATE TRIGGER trg_genericsales_reversedtax AFTER UPDATE OF status ON genericsales
    FOR EACH ROW WHEN (OLD.status = 'Approved' AND NEW.status IN ('Cancelled', 'Reversed', 'Refunded')) EXECUTE FUNCTION fngeneric_reversedsaletax_trg();

-- the ones made before this. One dated in closed books is entered today instead.
DO $b$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT x.farmid, x.genericsaleid AS saleid, x.salereturnid AS rid, x.taxamount AS amt, x.returndate::date AS d, x.createdby AS who,
               'Tax on items returned, ' || fngenericsalereturn_reference(x.salereturnid) AS what, 1 AS o
        FROM genericsalereturns x WHERE x.taxamount > 0
        UNION ALL
        SELECT s.farmid, s.genericsaleid, NULL, NULL, COALESCE(s.reversedat::date, fncompany_businessdate(s.farmid)), s.reversedby,
               'Tax on reversed sale ' || COALESCE(NULLIF(s.receiptnumber, ''), '#' || s.genericsaleid), 2
        FROM genericsales s WHERE s.status IN ('Cancelled', 'Reversed', 'Refunded')
          AND EXISTS (SELECT 1 FROM generictaxledger l WHERE l.farmid = s.farmid AND l.sourcetype = 'Sale' AND l.sourceid = s.genericsaleid AND l.entrytype = 'OutputTax')
        ORDER BY o, rid
    LOOP
        PERFORM fngeneric_postoutputtaxreversal(r.farmid, r.saleid, r.rid, r.amt,
            CASE WHEN r.d <= fngeneric_lockdate(r.farmid) THEN fncompany_businessdate(r.farmid) ELSE r.d END, r.what, r.who);
    END LOOP;
END $b$;

-- ============================================================ B. what is still to pay on each sale
DO $p$
DECLARE fn text;
BEGIN
    FOREACH fn IN ARRAY ARRAY['spgenerictax_pendingpayments', 'spgenerictax_getcompatibleobligations'] LOOP
        PERFORM pg_temp.patch751(fn, 'l.debitamount AS original_tax,',
            'l.debitamount - public.fngeneric_outputtaxreversed(l.farmid, l.sourcetype, l.sourceid) AS original_tax,', 'fngeneric_outputtaxreversed');
    END LOOP;
END $p$;
-- a sale returned in full, with nothing paid on it, is not "Fully Paid"
SELECT pg_temp.patch751('spgenerictax_pendingpayments', $o$                    WHEN ob.remaining_outstanding <= 0.005 THEN 'Fully Paid'$o$,
$n$                    WHEN ob.original_tax <= 0.005 AND ob.cash_paid + ob.credit_applied_via_payment + ob.credit_utilized_standalone = 0 THEN 'Returned'
                    WHEN ob.remaining_outstanding <= 0.005 THEN 'Fully Paid'$n$, $d$THEN 'Returned'$d$);
SELECT pg_temp.patch751('spgenerictaxpayment_record_allocated', 'SELECT l.debitamount, l.sourcetype, l.sourceid INTO v_obligation_original',
    'SELECT l.debitamount - public.fngeneric_outputtaxreversed(l.farmid, l.sourcetype, l.sourceid), l.sourcetype, l.sourceid INTO v_obligation_original', 'fngeneric_outputtaxreversed');

-- ============================================================ C. the reports
-- tax (or line value) returned in a period, on sales that still stand; a reversed sale is left out of the reports altogether
CREATE OR REPLACE FUNCTION fngeneric_returnedtax(p_farmid text, p_from date, p_to date, p_what text DEFAULT 'tax') RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(sum(CASE p_what WHEN 'tax' THEN r.taxamount
                                    WHEN 'collected' THEN r.taxamount * LEAST(s.amountpaid + COALESCE(s.applycreditamount, 0), s.totalamount) / NULLIF(s.totalamount, 0)
                                    ELSE (SELECT sum(rl.lineamount) FROM genericsalereturnlines rl WHERE rl.salereturnid = r.salereturnid AND rl.taxamount > 0) END), 0)
    FROM genericsalereturns r JOIN genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid
    WHERE lower(r.farmid) = lower(p_farmid) AND s.status = 'Approved' AND r.taxamount > 0 AND r.returndate::date BETWEEN p_from AND p_to;
$f$;

SELECT pg_temp.patch751('fngeneric_taxsummary', $o$        COALESCE((SELECT SUM(s.taxamount) FROM genericsales s$o$,
$n$        - public.fngeneric_returnedtax(p_farmid, p_from, p_to) + COALESCE((SELECT SUM(s.taxamount) FROM genericsales s$n$, 'fngeneric_returnedtax(p_farmid, p_from, p_to) ');
SELECT pg_temp.patch751('fngeneric_taxsummary', $o$        COALESCE((SELECT SUM(s.taxamount * LEAST($o$,
$n$        - public.fngeneric_returnedtax(p_farmid, p_from, p_to, 'collected') + COALESCE((SELECT SUM(s.taxamount * LEAST($n$, $d$'collected')$d$);
SELECT pg_temp.patch751('fngeneric_taxsummary', $o$l.EntryType IN ('OutputTax', 'OpeningLiability') AND l.TransactionDate BETWEEN p_from AND p_to), 0)$o$,
$n$l.EntryType IN ('OutputTax', 'OpeningLiability') AND l.TransactionDate BETWEEN p_from AND p_to
                AND NOT (l.EntryType = 'OutputTax' AND EXISTS (SELECT 1 FROM genericsales x WHERE x.genericsaleid = l.SourceId AND x.farmid = l.FarmId AND x.status <> 'Approved'))), 0)
            - COALESCE((SELECT SUM(l.CreditAmount) FROM GenericTaxLedger l WHERE lower(l.FarmId) = lower(p_farmid) AND l.EntryType = 'OutputTaxReversal' AND l.TransactionDate BETWEEN p_from AND p_to
                AND EXISTS (SELECT 1 FROM genericsales x WHERE x.genericsaleid = l.SourceId AND x.farmid = l.FarmId AND x.status = 'Approved')), 0)$n$, 'OutputTaxReversal');

SELECT pg_temp.patch751('fngeneric_taxreturndata', $o$        -- Output tax from sales
        COALESCE($o$, $n$        -- Output tax from sales, less the tax on items returned in the period (751)
        - public.fngeneric_returnedtax(p_farmid, p_periodstart, p_periodend) + COALESCE($n$, 'returned in the period (751)');
SELECT pg_temp.patch751('fngeneric_taxreturndata', $o$        -- Net liability (output - recoverable input)
        COALESCE($o$, $n$        -- Net liability (output less returns - recoverable input)
        - public.fngeneric_returnedtax(p_farmid, p_periodstart, p_periodend) + COALESCE($n$, '(output less returns - recoverable input)');
SELECT pg_temp.patch751('fngeneric_taxreturndata', $o$        -- Totals
        COALESCE($o$, $n$        -- Totals, less returns
        - public.fngeneric_returnedtax(p_farmid, p_periodstart, p_periodend, 'line') + COALESCE($n$, '-- Totals, less returns');

SELECT pg_temp.patch751('fngeneric_salestaxregister', $o$    ORDER BY s.saledate DESC, s.genericsaleid DESC, i.genericsaleitemid;$o$,
$n$    UNION ALL
    -- 751: items returned, as minus lines on the day they came back
    SELECT s.genericsaleid, r.returndate::date, public.fngenericsalereturn_reference(r.salereturnid)::varchar,
           COALESCE(c.customername, 'Walk-in')::varchar,
           ('Returned from ' || COALESCE(NULLIF(s.receiptnumber, ''), 'Sale #' || s.genericsaleid) || COALESCE(': ' || NULLIF(i.description, ''), ''))::varchar,
           i.itemtype, COALESCE(i.taxrate, 0), -rl.revenueamount, -rl.taxamount, COALESCE(i.taxinclusive, FALSE),
           CASE WHEN COALESCE(i.taxinclusive, FALSE) THEN 'Inclusive'::VARCHAR ELSE 'Exclusive'::VARCHAR END,
           -rl.creditamount, s.paymentstatus, 'Returned'::varchar
    FROM genericsalereturnlines rl
    JOIN genericsalereturns r ON r.salereturnid = rl.salereturnid
    JOIN genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid
    JOIN genericsaleitems i ON i.genericsaleitemid = rl.genericsaleitemid
    LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
    WHERE lower(r.farmid) = lower(p_farmid) AND s.status = 'Approved' AND rl.taxamount > 0
      AND r.returndate::date BETWEEN p_from AND p_to
    ORDER BY 2 DESC, 1 DESC;$n$, '-- 751: items returned');

-- tax by project: the recorded parts, without reversed sales, and with the returned share as a minus on the return date
CREATE OR REPLACE FUNCTION fngeneric_taxcomponentsnet(p_farmid text)
RETURNS TABLE(farmid text, projectid integer, sourcetype text, transactiondate date, taxamount numeric, recoverableamount numeric, nonrecoverableamount numeric, status text)
LANGUAGE sql STABLE AS $f$
    SELECT tc.farmid::text, tc.projectid, tc.sourcetype::text, tc.transactiondate::date, tc.taxamount, tc.recoverableamount, tc.nonrecoverableamount, tc.status::text
    FROM generictransactiontaxcomponents tc
    WHERE lower(tc.farmid) = lower(p_farmid)
      AND NOT (tc.sourcetype = 'Sale' AND EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = tc.sourceid AND s.farmid = tc.farmid AND s.status <> 'Approved'))
    UNION ALL
    SELECT tc.farmid::text, tc.projectid, 'Sale', r.returndate::date, -tc.taxamount * r.taxamount / s.taxamount, 0, 0, tc.status::text
    FROM generictransactiontaxcomponents tc
    JOIN genericsales s ON s.genericsaleid = tc.sourceid AND s.farmid = tc.farmid AND s.status = 'Approved' AND s.taxamount > 0
    JOIN genericsalereturns r ON r.genericsaleid = s.genericsaleid AND r.farmid = s.farmid AND r.taxamount > 0
    WHERE lower(tc.farmid) = lower(p_farmid) AND tc.sourcetype = 'Sale';
$f$;
SELECT pg_temp.patch751('fngeneric_taxsummary_project', 'GenericTransactionTaxComponents tc', 'public.fngeneric_taxcomponentsnet(p_farmid) tc', 'fngeneric_taxcomponentsnet');
SELECT pg_temp.patch751('fngeneric_taxbyproject', 'GenericTransactionTaxComponents tc', 'public.fngeneric_taxcomponentsnet(p_farmid) tc', 'fngeneric_taxcomponentsnet');
SELECT pg_temp.patch751('fngeneric_verify_reconciliation', 'COALESCE(SUM(COALESCE(i.taxamount, 0)), 0) INTO v_output_tax',
    $n$COALESCE(SUM(COALESCE(i.taxamount, 0)), 0) - public.fngeneric_returnedtax(p_farmid, DATE '1900-01-01', DATE '2999-12-31') INTO v_output_tax$n$, 'fngeneric_returnedtax');

DO $g$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT EXECUTE ON FUNCTION fngeneric_outputtaxreversed(text, text, integer), fngeneric_returnedtax(text, date, date, text), fngeneric_taxcomponentsnet(text),
            fngeneric_postoutputtaxreversal(text, integer, integer, numeric, date, text, text) TO poultryapp;
    END IF;
END $g$;
