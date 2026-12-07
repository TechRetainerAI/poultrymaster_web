-- 595: Livestock Expenses page like poultry's.
--
--   * A typed-in expense now has a payment method, an optional receipt photo
--     and a supplier, and can be EDITED: the edit moves its cash with it (the
--     old cash entry is reversed, a new one is posted), like poultry's Edit.
--   * An expense not (fully) paid now is a bill on credit: splivestockexpense_bill
--     records it as a purchase with one Expense line (461's bills), so it shows
--     on Supplier Balances and is paid like any purchase.
--   * splivestockexpense_listfull wraps 494's splivestockexpense_list and adds
--     what the page needs on each row (method, receipt, supplier). Later phases
--     add their own costs here (internal use 596, employee credit 599 ...).
-- Safe to re-run.

BEGIN;

ALTER TABLE livestockexpenses ADD COLUMN IF NOT EXISTS method text;
ALTER TABLE livestockexpenses ADD COLUMN IF NOT EXISTS receiptimage text;     -- data URL (JPEG/PNG/WebP, 4 MB max on the page)
ALTER TABLE livestockexpenses ADD COLUMN IF NOT EXISTS supplierid integer REFERENCES supplier(supplierid);
ALTER TABLE livestockexpenses ADD COLUMN IF NOT EXISTS updatedat timestamp;
ALTER TABLE livestockexpenses ADD COLUMN IF NOT EXISTS updatedby text;

-- Records a paid expense with poultry's extra fields.
-- p_e: 462's body + {paymentMethod, receiptImage, supplierId}
CREATE OR REPLACE FUNCTION public.splivestockexpense_create(p_farmid text, p_e jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_sup integer := NULLIF(p_e->>'supplierId', '')::int;
BEGIN
    IF v_sup IS NOT NULL AND NOT EXISTS (SELECT 1 FROM supplier WHERE supplierid = v_sup AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That supplier was not found.' USING ERRCODE = 'P0001';
    END IF;
    v_id := splivestockexpense_post(p_farmid, p_e, p_by);
    UPDATE livestockexpenses SET method = NULLIF(btrim(p_e->>'paymentMethod'), ''),
        receiptimage = NULLIF(p_e->>'receiptImage', ''), supplierid = v_sup,
        paidto = COALESCE(paidto, (SELECT name FROM supplier WHERE supplierid = v_sup))
    WHERE expenseid = v_id;
    RETURN v_id;
END
$f$;

-- Edits a typed-in expense. Its cash moves with it: the old cash entry is
-- reversed and a new one posted (both refused on a closed day, 464's lock).
-- p_e: as create; receiptImage = '' removes the photo, absent keeps it.
CREATE OR REPLACE FUNCTION public.splivestockexpense_update(p_farmid text, p_id integer, p_e jsonb, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_x livestockexpenses%ROWTYPE;
    v_date date    := COALESCE(NULLIF(p_e->>'date', '')::date, NULL);
    v_amt  numeric := round(NULLIF(p_e->>'amount', '')::numeric, 2);
    v_cat  text    := NULLIF(p_e->>'category', '');
    v_gid  integer := NULLIF(p_e->>'groupId', '')::int;
    v_acc  integer := NULLIF(p_e->>'accountId', '')::int;
    v_sup  integer := NULLIF(p_e->>'supplierId', '')::int;
BEGIN
    SELECT * INTO v_x FROM livestockexpenses WHERE expenseid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_x.reversedat IS NOT NULL THEN
        RAISE EXCEPTION 'That expense was not found or is reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT fnlivestock_isexpensecategory(v_cat) THEN RAISE EXCEPTION 'Choose what the money was spent on.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF v_date IS NULL THEN RAISE EXCEPTION 'Enter the date.' USING ERRCODE = 'P0001'; END IF;
    IF v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account it was paid from.' USING ERRCODE = 'P0001'; END IF;
    IF v_cat = 'Other' AND NULLIF(btrim(p_e->>'description'), '') IS NULL THEN RAISE EXCEPTION 'Say what it was for.' USING ERRCODE = 'P0001'; END IF;
    IF v_gid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM livestockgroups WHERE groupid = v_gid AND farmid = p_farmid AND NOT isdeleted) THEN
        RAISE EXCEPTION 'That group was not found.' USING ERRCODE = 'P0001';
    END IF;
    IF v_sup IS NOT NULL AND NOT EXISTS (SELECT 1 FROM supplier WHERE supplierid = v_sup AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That supplier was not found.' USING ERRCODE = 'P0001';
    END IF;

    -- Move the cash only when the money changed (amount, account or date).
    IF v_amt <> v_x.amount OR v_acc <> v_x.accountid OR v_date <> v_x.expensedate THEN
        PERFORM fnlivestock_reversecash('Expense', p_id, p_by, 'Expense edited');
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, -v_amt, 'Expense',
            v_cat || COALESCE(': ' || NULLIF(btrim(p_e->>'description'), ''), ''), p_by, 'Expense', p_id);
    END IF;
    UPDATE livestockexpenses SET expensedate = v_date, category = v_cat, description = NULLIF(btrim(p_e->>'description'), ''),
        amount = v_amt, groupid = v_gid, accountid = v_acc, supplierid = v_sup,
        paidto = COALESCE(NULLIF(btrim(p_e->>'paidTo'), ''), (SELECT name FROM supplier WHERE supplierid = v_sup)),
        reference = NULLIF(btrim(p_e->>'reference'), ''), method = NULLIF(btrim(p_e->>'paymentMethod'), ''),
        receiptimage = CASE WHEN p_e ? 'receiptImage' THEN NULLIF(p_e->>'receiptImage', '') ELSE receiptimage END,
        updatedat = (now() at time zone 'utc'), updatedby = p_by
    WHERE expenseid = p_id;
END
$f$;

-- An expense not fully paid now: a bill on credit from a supplier (a purchase
-- with one Expense line), with what was paid now taken from an account.
-- p_e: {date, category, description, amount, groupId, supplierId, amountPaid, accountId, dueDate, notes}
CREATE OR REPLACE FUNCTION public.splivestockexpense_bill(p_farmid text, p_e jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_amt numeric := round(NULLIF(p_e->>'amount', '')::numeric, 2); v_paid numeric := round(COALESCE(NULLIF(p_e->>'amountPaid', '')::numeric, 0), 2);
BEGIN
    IF NULLIF(p_e->>'supplierId', '') IS NULL THEN
        RAISE EXCEPTION 'Choose the supplier who will be owed the rest.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT fnlivestock_isexpensecategory(NULLIF(p_e->>'category', '')) THEN
        RAISE EXCEPTION 'Choose what the money was spent on.' USING ERRCODE = 'P0001';
    END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF v_paid < 0 OR v_paid >= v_amt THEN
        RAISE EXCEPTION 'What is paid now must be less than the amount (record it as Paid otherwise).' USING ERRCODE = 'P0001';
    END IF;
    RETURN splivestockpurchase_post(p_farmid, jsonb_build_object(
        'supplierId', (p_e->>'supplierId')::int, 'date', p_e->>'date', 'dueDate', NULLIF(p_e->>'dueDate', ''),
        'notes', NULLIF(btrim(p_e->>'notes'), ''), 'amountPaid', v_paid, 'accountId', CASE WHEN v_paid > 0 THEN NULLIF(p_e->>'accountId', '')::int END,
        'lines', jsonb_build_array(jsonb_build_object('lineType', 'Expense', 'expenseCategory', p_e->>'category',
            'description', NULLIF(btrim(p_e->>'description'), ''), 'groupId', NULLIF(p_e->>'groupId', '')::int,
            'quantity', 1, 'unitCost', v_amt))), p_by);
END
$f$;

-- The expense list with what poultry's page shows on each row.
CREATE OR REPLACE FUNCTION public.splivestockexpense_listfull(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(
        CASE WHEN e->>'source' = 'Paid' THEN e || jsonb_build_object(
                 'paymentMethod', x.method, 'hasReceipt', x.receiptimage IS NOT NULL, 'supplierId', x.supplierid,
                 'accountId', x.accountid, 'paidTo', x.paidto, 'updatedAt', x.updatedat)
             WHEN e->>'purchaseId' IS NOT NULL THEN e || jsonb_build_object(
                 'supplierId', (SELECT supplierid FROM livestockpurchases WHERE purchaseid = (e->>'purchaseId')::int))
             ELSE e END), '[]'::jsonb)
    FROM jsonb_array_elements(splivestockexpense_list(p_farmid, p_filter)) e
    LEFT JOIN livestockexpenses x ON e->>'source' = 'Paid' AND x.expenseid = (e->>'id')::int;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockexpense_receipt(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object('expenseId', expenseid, 'receiptImage', receiptimage)
    FROM livestockexpenses WHERE expenseid = p_id AND farmid = p_farmid;
$f$;

COMMIT;
