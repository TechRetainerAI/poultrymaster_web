-- =============================================================================
-- 623_Gyimah_LivestockPayrollPayAccount.postgres.sql
--
-- Livestock payroll, same as poultry 621:
-- 1. splivestockpayroll_setaccount: change the account a payroll will be paid
--    from while it is Draft or Approved. Moves no money (nothing posts before
--    Paid). NULL clears it.
-- 2. splivestockpayroll_approveandpay: approve, then pay, in ONE transaction.
--    If the payment is refused (closed account, overdraft, already paid for
--    the period...), the approval is rolled back too.
--
-- splivestockpayroll_pay already takes payDate + accountId, and
-- splivestockpayroll_setstatus is unchanged; both are only called here.
-- Needs a Farm API rebuild for the two new endpoints. Idempotent.
-- =============================================================================
BEGIN;

CREATE OR REPLACE FUNCTION public.splivestockpayroll_setaccount(p_farmid text, p_id integer, p_accountid integer, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE v_p livestockpayrolls%ROWTYPE; v_active boolean;
BEGIN
    SELECT * INTO v_p FROM livestockpayrolls WHERE payrollid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That payroll was not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_p.status NOT IN ('Draft', 'Approved') THEN
        RAISE EXCEPTION 'The account can only be changed before the payroll is paid.' USING ERRCODE = 'P0001';
    END IF;
    IF p_accountid IS NOT NULL THEN
        SELECT isactive INTO v_active FROM livestockcashaccounts WHERE accountid = p_accountid AND farmid = p_farmid;
        IF v_active IS NULL THEN RAISE EXCEPTION 'That account does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
        IF NOT v_active THEN RAISE EXCEPTION 'That account is closed. Pick an open account.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE livestockpayrolls SET accountid = p_accountid, updatedat = (now() at time zone 'utc'), updatedby = p_by
    WHERE payrollid = p_id;
    RETURN fnlivestock_payrolljson(p_id);
END
$function$;

CREATE OR REPLACE FUNCTION public.splivestockpayroll_approveandpay(p_farmid text, p_id integer, p_d jsonb, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- One statement, one transaction: a refused payment undoes the approval.
    PERFORM splivestockpayroll_setstatus(p_farmid, p_id, 'approve', NULL, p_by);
    RETURN splivestockpayroll_pay(p_farmid, p_id, p_d, p_by);
END
$function$;

COMMIT;
