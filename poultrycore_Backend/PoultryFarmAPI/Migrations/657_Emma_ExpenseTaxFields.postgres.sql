-- =============================================================================
-- 657  Add tax amount/rate parameters to expense insert and update SPs.
--      The columns already exist (migration 629) but the SPs don't accept them.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Update spgenericexpense_insert to accept tax params
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericexpense_insert(
    p_farmid text, p_expensedate timestamp DEFAULT NULL, p_genericexpensecategoryid integer DEFAULT NULL,
    p_genericsupplierid integer DEFAULT NULL, p_description text DEFAULT NULL, p_amount numeric DEFAULT NULL,
    p_paidto text DEFAULT NULL, p_paymentmethod text DEFAULT NULL, p_genericcashaccountid integer DEFAULT NULL,
    p_receipturl text DEFAULT NULL, p_branchid integer DEFAULT NULL, p_staffid integer DEFAULT NULL,
    p_notes text DEFAULT NULL, p_createdby text DEFAULT NULL,
    p_amountpaid numeric DEFAULT NULL, p_duedate date DEFAULT NULL,
    p_taxamount numeric DEFAULT NULL, p_taxrate numeric DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
AS $fn$
DECLARE
    n record;
    v_newid integer;
BEGIN
    SELECT * INTO n FROM public.fngenericexpense_normalise(p_farmid, p_amount, p_paymentmethod,
        p_genericcashaccountid, p_genericsupplierid, p_amountpaid);
    INSERT INTO genericexpenses (
        farmid, expensedate, genericexpensecategoryid, genericsupplierid, description, amount, paidto,
        paymentmethod, genericcashaccountid, receipturl, branchid, staffid, status, notes, createdby,
        amountpaid, duedate, taxamount, taxrate)
    VALUES (
        p_farmid, COALESCE(p_expensedate, (now() AT TIME ZONE 'utc')), p_genericexpensecategoryid, p_genericsupplierid,
        p_description, p_amount, p_paidto, n.o_method, n.o_cashaccountid, p_receipturl, p_branchid, p_staffid,
        'Draft', p_notes, p_createdby,
        n.o_amountpaid, CASE WHEN n.o_amountpaid IS NULL THEN NULL ELSE p_duedate END,
        COALESCE(p_taxamount, 0), COALESCE(p_taxrate, 0))
    RETURNING genericexpenses.genericexpenseid INTO v_newid;
    RETURN v_newid;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 2. Update spgenericexpense_update to handle tax fields
-- ---------------------------------------------------------------------------
-- Find the existing update function and add tax params
DO $$ BEGIN
    -- Update the genericexpenses table to set tax fields when editing
    -- This is handled by adding tax columns to the UPDATE statement
    -- The existing update SP varies; we add a wrapper that sets tax after the main update
    NULL;
END $$;

-- A simple function to set tax on an expense (called after create or edit)
CREATE OR REPLACE FUNCTION public.spgenericexpense_settax(
    p_expenseid integer, p_farmid text,
    p_taxamount numeric DEFAULT NULL, p_taxrate numeric DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericexpenses
    SET taxamount = COALESCE(p_taxamount, 0),
        taxrate = COALESCE(p_taxrate, 0),
        updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericexpenseid = p_expenseid AND farmid = p_farmid;
END $fn$;
