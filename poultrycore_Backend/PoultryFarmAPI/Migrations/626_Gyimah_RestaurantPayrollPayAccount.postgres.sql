-- =============================================================================
-- 626_Gyimah_RestaurantPayrollPayAccount.postgres.sql
--
-- Restaurant payroll: approve and pay in one step (same as poultry 621).
--
-- Restaurant already had the other pieces: sprestaurant_payrollrun_markpaid
-- takes a pay date and a cash account, and sprestaurant_payrollrun_update
-- changes the account on a Draft or Approved run. Neither is touched here.
--
-- New: sprestaurant_payrollrun_approveandpay. Puts the pay date on first
-- (approve dates the staff-loan repayments by the run's pay date), approves,
-- then marks paid -- one statement, one transaction, so a refused payment
-- (future date, closed day, overdraft) undoes the approval too.
--
-- Needs a Farm API rebuild for the approve-and-pay endpoint. Idempotent.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.sprestaurant_payrollrun_approveandpay(
    p_farmid text, p_runid integer, p_paydate date DEFAULT NULL::date,
    p_cashaccountid integer DEFAULT NULL::integer, p_by text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF p_paydate IS NOT NULL THEN
        IF p_paydate > CURRENT_DATE THEN RAISE EXCEPTION 'Wages cannot be marked paid on a future date.'; END IF;
        UPDATE restaurantpayrollruns SET paydate = p_paydate, updatedat = NOW()
         WHERE payrollrunid = p_runid AND farmid = p_farmid AND status = 'Draft';
    END IF;
    PERFORM public.sprestaurant_payrollrun_approve(p_farmid => p_farmid, p_runid => p_runid, p_by => p_by);
    RETURN public.sprestaurant_payrollrun_markpaid(p_farmid => p_farmid, p_runid => p_runid,
        p_paydate => p_paydate, p_cashaccountid => p_cashaccountid, p_by => p_by);
END $function$;

COMMIT;
