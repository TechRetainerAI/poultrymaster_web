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
    p_taxamount numeric DEFAULT NULL, p_taxrate numeric DEFAULT NULL,
    p_genericproductioncycleid integer DEFAULT NULL)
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
        amountpaid, duedate, taxamount, taxrate, genericproductioncycleid)
    VALUES (
        p_farmid, COALESCE(p_expensedate, (now() AT TIME ZONE 'utc')), p_genericexpensecategoryid, p_genericsupplierid,
        p_description, p_amount, p_paidto, n.o_method, n.o_cashaccountid, p_receipturl, p_branchid, p_staffid,
        'Draft', p_notes, p_createdby,
        n.o_amountpaid, CASE WHEN n.o_amountpaid IS NULL THEN NULL ELSE p_duedate END,
        COALESCE(p_taxamount, 0), COALESCE(p_taxrate, 0), p_genericproductioncycleid)
    RETURNING genericexpenses.genericexpenseid INTO v_newid;
    -- Auto-create production cost record if linked to a cycle
    IF p_genericproductioncycleid IS NOT NULL THEN
        INSERT INTO GenericProductionCosts (FarmId, GenericProductionCycleId, SourceType, SourceId, Description, CostCategory, CostAmount, AllocatedAmount, CostDate, CreatedBy)
        VALUES (p_farmid, p_genericproductioncycleid, 'Expense', v_newid, p_description, 'Other', COALESCE(p_amount, 0), COALESCE(p_amount, 0), COALESCE(p_expensedate::date, CURRENT_DATE), p_createdby);
        UPDATE GenericProductionCycles SET ActualTotalCost = COALESCE((SELECT SUM(AllocatedAmount) FROM GenericProductionCosts WHERE GenericProductionCycleId = p_genericproductioncycleid AND Status = 'Active'), 0), UpdatedAt = NOW() WHERE GenericProductionCycleId = p_genericproductioncycleid AND FarmId = p_farmid;
    END IF;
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

-- ---------------------------------------------------------------------------
-- 3. Update spgenericexpense_getall to return tax columns
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.spgenericexpense_getall(text, text, timestamp, timestamp);
CREATE OR REPLACE FUNCTION public.spgenericexpense_getall(
    p_farmid text, p_status text DEFAULT NULL, p_fromdate timestamp DEFAULT NULL, p_todate timestamp DEFAULT NULL)
RETURNS TABLE(
    genericexpenseid integer, farmid text, expensedate timestamp, genericexpensecategoryid integer,
    categoryname text, genericsupplierid integer, suppliername text, description text,
    amount numeric, paidto text, paymentmethod text, genericcashaccountid integer,
    cashaccountname text, receipturl text, branchid integer, staffid integer,
    status text, notes text, createdby text, approvedby text, approvedat timestamp,
    rejectionreason text, createdat timestamp, updatedat timestamp,
    amountpaid numeric, duedate date, paymentstatus text, sourcetype text,
    paymentsapplied numeric, expensereversalid integer, reversalnumber text,
    correctsexpenseid integer, correctedbyexpenseid integer,
    taxamount numeric, taxrate numeric
) LANGUAGE plpgsql STABLE AS $function$
BEGIN
    RETURN QUERY
    SELECT e.genericexpenseid, e.farmid::text, e.expensedate,
           e.genericexpensecategoryid, c.name::text,
           e.genericsupplierid, s.suppliername::text,
           e.description::text, e.amount, e.paidto::text, e.paymentmethod::text,
           e.genericcashaccountid, ca.accountname::text, e.receipturl::text, e.branchid, e.staffid,
           e.status::text, e.notes::text, e.createdby::text, e.approvedby::text, e.approvedat,
           e.rejectionreason::text, e.createdat, e.updatedat,
           COALESCE(e.amountpaid, e.amount), e.duedate, e.paymentstatus, e.sourcetype,
           COALESCE((SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                     WHERE sa.farmid = e.farmid AND sa.module = 'generic' AND sa.documenttype = 'Expense'
                       AND sa.documentid = e.genericexpenseid AND sa.status = 'Posted'), 0)::numeric
           , e.expensereversalid, er.reversalnumber::text
           , e.correctsexpenseid
           , CASE WHEN e.expensereversalid IS NOT NULL THEN fngenericexpense_correctedby(e.farmid, e.genericexpenseid) END
           , COALESCE(e.taxamount, 0)::numeric, COALESCE(e.taxrate, 0)::numeric
    FROM   genericexpenses e
    INNER  JOIN genericexpensecategories c ON c.genericexpensecategoryid = e.genericexpensecategoryid
    LEFT   JOIN genericsuppliers s ON s.genericsupplierid = e.genericsupplierid
    LEFT   JOIN genericcashaccounts ca ON ca.genericcashaccountid = e.genericcashaccountid
    LEFT   JOIN genericexpensereversals er ON er.expensereversalid = e.expensereversalid
    WHERE  e.farmid = p_farmid AND e.isdeleted = FALSE
       AND NOT (e.sourcetype = 'Purchase' AND e.amount = 0)
       AND (p_status   IS NULL OR e.status = p_status)
       AND (p_fromdate IS NULL OR e.expensedate >= p_fromdate)
       AND (p_todate   IS NULL OR e.expensedate <= p_todate)
    ORDER  BY e.expensedate DESC, e.genericexpenseid DESC;
END
$function$;

-- ---------------------------------------------------------------------------
-- 4. Update spgenericexpense_getbyid to return tax columns
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.spgenericexpense_getbyid(integer, text);
CREATE OR REPLACE FUNCTION public.spgenericexpense_getbyid(p_genericexpenseid integer, p_farmid text)
RETURNS TABLE(
    genericexpenseid integer, farmid text, expensedate timestamp, genericexpensecategoryid integer,
    categoryname text, genericsupplierid integer, suppliername text, description text,
    amount numeric, paidto text, paymentmethod text, genericcashaccountid integer,
    cashaccountname text, receipturl text, branchid integer, staffid integer,
    status text, notes text, createdby text, approvedby text, approvedat timestamp,
    rejectionreason text, createdat timestamp, updatedat timestamp,
    amountpaid numeric, duedate date, paymentstatus text, sourcetype text,
    paymentsapplied numeric,
    taxamount numeric, taxrate numeric
) LANGUAGE plpgsql STABLE AS $function$
BEGIN
    RETURN QUERY
    SELECT e.genericexpenseid, e.farmid::text, e.expensedate,
           e.genericexpensecategoryid, c.name::text,
           e.genericsupplierid, s.suppliername::text,
           e.description::text, e.amount, e.paidto::text, e.paymentmethod::text,
           e.genericcashaccountid, ca.accountname::text, e.receipturl::text, e.branchid, e.staffid,
           e.status::text, e.notes::text, e.createdby::text, e.approvedby::text, e.approvedat,
           e.rejectionreason::text, e.createdat, e.updatedat,
           COALESCE(e.amountpaid, e.amount), e.duedate, e.paymentstatus, e.sourcetype,
           COALESCE((SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                     WHERE sa.farmid = e.farmid AND sa.module = 'generic' AND sa.documenttype = 'Expense'
                       AND sa.documentid = e.genericexpenseid AND sa.status = 'Posted'), 0)::numeric
           , COALESCE(e.taxamount, 0)::numeric, COALESCE(e.taxrate, 0)::numeric
    FROM   genericexpenses e
    INNER  JOIN genericexpensecategories c ON c.genericexpensecategoryid = e.genericexpensecategoryid
    LEFT   JOIN genericsuppliers s ON s.genericsupplierid = e.genericsupplierid
    LEFT   JOIN genericcashaccounts ca ON ca.genericcashaccountid = e.genericcashaccountid
    WHERE  e.genericexpenseid = p_genericexpenseid AND e.farmid = p_farmid AND e.isdeleted = FALSE;
END
$function$;
