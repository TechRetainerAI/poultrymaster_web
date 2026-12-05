-- =============================================================================
-- Checks for 553_Enock_WaterClosingOwedDetail.
-- Self-contained: runs in its own transaction and ROLLS BACK. Test rows are
-- dated 2001 in the Water test company (Fradesa d64c90cc), so no real day moves.
--
--   1. a credit (unpaid) expense does not reduce the day's cash; a cash one does
--   2. a later supplier payment on it counts on the payment's day
--   3. details: the bill is owed at the end of its day; the payment shows on
--      the payment day as "paid today on an earlier bill"
--   4. every closing: CustomerOwed total == livetotals creditsales
-- =============================================================================
BEGIN;

DO $$
DECLARE
    f      text := 'd64c90cc-9afb-4276-a845-8501900f3a19';
    d1     date := DATE '2001-01-15';
    d2     date := DATE '2001-01-16';
    cat    integer;
    sup    integer;
    e_cr   integer;
    c1     integer;
    c2     integer;
    b1     record;
    b2     record;
    a      record;
    v      numeric;
    n      integer;
BEGIN
    SELECT waterexpensecategoryid INTO cat FROM waterexpensecategories WHERE farmid = f ORDER BY 1 LIMIT 1;
    SELECT watersupplierid INTO sup FROM watersuppliers WHERE farmid = f ORDER BY 1 LIMIT 1;
    IF cat IS NULL OR sup IS NULL THEN RAISE EXCEPTION 'test company needs an expense category and a supplier'; END IF;

    SELECT * INTO b1 FROM fnwaterdailyclosing_livetotals(f, d1);
    SELECT * INTO b2 FROM fnwaterdailyclosing_livetotals(f, d2);

    -- 1. credit bill 100 + cash bill 40 on d1
    -- paymentstatus is a generated column (from paymentmethod / amountpaid)
    INSERT INTO waterexpenses (farmid, expensedate, waterexpensecategoryid, description, amount, paymentmethod,
                               status, supplierid)
    VALUES (f, d1, cat, '553 test credit bill', 100, 'Credit', 'Approved', sup)
    RETURNING waterexpenseid INTO e_cr;
    INSERT INTO waterexpenses (farmid, expensedate, waterexpensecategoryid, description, amount, paymentmethod, status)
    VALUES (f, d1, cat, '553 test cash bill', 40, 'Cash', 'Approved');

    SELECT * INTO a FROM fnwaterdailyclosing_livetotals(f, d1);
    IF a.totalexpenses - b1.totalexpenses <> 40 THEN
        RAISE EXCEPTION 'FAIL 1: day expenses moved by % (expected 40: the credit bill moved no cash)', a.totalexpenses - b1.totalexpenses;
    END IF;
    IF b1.cashathand - a.cashathand <> 40 THEN
        RAISE EXCEPTION 'FAIL 1: cash at hand moved by % (expected -40)', a.cashathand - b1.cashathand;
    END IF;
    RAISE NOTICE 'ok 1  credit bill leaves cash at hand alone; cash bill reduces it';

    -- 2. pay 30 of the credit bill on d2
    PERFORM spwatersupplierpayment_record(f, sup, 30::numeric,
        jsonb_build_array(jsonb_build_object('documenttype', 'Expense', 'documentid', e_cr, 'amount', 30)),
        'Cash', d2::timestamp, NULL::integer, NULL::text, '553 test payment', NULL::text, NULL::text);

    SELECT * INTO a FROM fnwaterdailyclosing_livetotals(f, d2);
    IF a.totalexpenses - b2.totalexpenses <> 30 THEN
        RAISE EXCEPTION 'FAIL 2: payment day expenses moved by % (expected 30)', a.totalexpenses - b2.totalexpenses;
    END IF;
    SELECT * INTO a FROM fnwaterdailyclosing_livetotals(f, d1);
    IF a.totalexpenses - b1.totalexpenses <> 40 THEN
        RAISE EXCEPTION 'FAIL 2: the later payment rewrote the bill''s day (moved by %)', a.totalexpenses - b1.totalexpenses;
    END IF;
    RAISE NOTICE 'ok 2  later supplier payment counts on its own day, bill day unchanged';

    -- 3. details on both days
    c1 := spwaterdailyclosing_insert(f, d1, 0, NULL, NULL, '553 test');
    c2 := spwaterdailyclosing_insert(f, d2, 0, NULL, NULL, '553 test');

    SELECT d.owedamount INTO v FROM spwaterdailyclosing_details(c1, f) d
    WHERE d.section = 'SupplierUnpaid' AND d.reference = 'Expense #' || e_cr;
    IF v IS DISTINCT FROM 100.00 THEN
        RAISE EXCEPTION 'FAIL 3: bill owed at end of its day = % (expected 100)', v;
    END IF;
    SELECT count(*) INTO n FROM spwaterdailyclosing_details(c1, f) d WHERE d.description = '553 test cash bill';
    IF n <> 0 THEN RAISE EXCEPTION 'FAIL 3: a paid bill is listed as owed'; END IF;

    v := NULL;
    SELECT d.paidamount INTO v FROM spwaterdailyclosing_details(c2, f) d
    WHERE d.section = 'SupplierPaidToday' AND d.reference = 'Expense #' || e_cr;
    IF v IS DISTINCT FROM 30.00 THEN
        RAISE EXCEPTION 'FAIL 3: payment day shows % paid on the earlier bill (expected 30)', v;
    END IF;
    RAISE NOTICE 'ok 3  details: bill owed on its day, payment listed on the payment day';

    -- 4. every closing: customers owing add up to credit sales
    SELECT count(*) INTO n
    FROM   waterdailyclosings c
    CROSS  JOIN LATERAL fnwaterdailyclosing_livetotals(c.farmid, c.closingdate) lt
    CROSS  JOIN LATERAL (SELECT COALESCE(SUM(d.owedamount), 0) AS cust
                         FROM spwaterdailyclosing_details(c.waterdailyclosingid, c.farmid) d
                         WHERE d.section = 'CustomerOwed') x
    WHERE  abs(lt.creditsales - x.cust) > 0.005;
    IF n > 0 THEN
        RAISE EXCEPTION 'FAIL 4: % closing(s) where customers owing <> credit sales', n;
    END IF;
    RAISE NOTICE 'ok 4  every closing: customers owing = credit sales';

    RAISE NOTICE 'water 553: all checks passed';
END $$;

ROLLBACK;
