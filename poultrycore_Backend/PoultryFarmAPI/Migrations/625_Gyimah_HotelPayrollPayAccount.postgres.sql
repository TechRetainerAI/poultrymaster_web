-- =============================================================================
-- 625_Gyimah_HotelPayrollPayAccount.postgres.sql
--
-- Hotel payroll: choose (or change) the cash account a run is paid from, and
-- approve + pay in one step. Same as poultry 621.
--
-- 1. sphotelpayrollrun_markpaid gains p_accountid (last, DEFAULT NULL). When
--    given, the run is paid from that account instead of its own. NULL keeps
--    the old behaviour (run's account, else the hotel's Payroll account), so
--    the old 4-argument positional call is unchanged.
-- 2. sphotelpayrollrun_setcashaccount: change the account on a Draft or
--    Approved run. No money has moved before Paid, so nothing is reposted.
-- 3. sphotelpayrollrun_approveandpay: approve, then mark paid, in ONE
--    transaction. If paying fails the approval (and its loan repayments) roll
--    back too. The pay date is set first, because approve dates the loan
--    repayments by it.
--
-- Body of markpaid = live dev body + the account override. Farm API rebuild
-- needed for the new endpoints. Idempotent.
-- =============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.sphotelpayrollrun_markpaid(text, integer, date, text);

CREATE OR REPLACE FUNCTION public.sphotelpayrollrun_markpaid(
    p_farmid text, p_runid integer, p_paydate date, p_by text, p_accountid integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_run  record;
    v_acct int;
    v_name text;
    v_txn  int;
    v_date date;
BEGIN
    SELECT * INTO v_run FROM public.hotelpayrollruns
    WHERE  hotelpayrollrunid = p_runid AND farmid = p_farmid
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Payroll run not found.'; END IF;
    IF v_run.status <> 'Approved' THEN
        RAISE EXCEPTION 'Only an Approved payroll run can be marked paid (this one is %).', v_run.status;
    END IF;

    v_date := COALESCE(p_paydate, v_run.paydate, CURRENT_DATE);
    -- 625: an account picked at pay time wins over the run's own.
    v_acct := COALESCE(p_accountid, v_run.hotelcashaccountid,
                       public.fnhotelcash_purposeaccount(p_farmid, 'Payroll', 'Payroll Account'));
    SELECT a.accountname INTO v_name FROM public.hotelcashaccounts a WHERE a.hotelcashaccountid = v_acct;

    IF COALESCE(v_run.totalnetpay, 0) > 0 THEN
        v_txn := public.fnhotelcash_post(
            p_farmid, v_acct, 'Debit', v_run.totalnetpay,
            'Payroll ' || to_char(v_run.periodstart, 'DD Mon') || ' – ' || to_char(v_run.periodend, 'DD Mon YYYY') || ' (net pay)',
            'PR-' || p_runid, 'Payroll', p_runid, p_by, v_date::timestamptz);
    END IF;

    UPDATE public.hotelpayrollruns
    SET    status = 'Paid', paidby = p_by, paidat = now(), paydate = v_date,
           hotelcashaccountid = v_acct, cashaccountname = v_name,
           cashtransactionid = v_txn, updatedat = now()
    WHERE  hotelpayrollrunid = p_runid;

    RETURN v_txn;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sphotelpayrollrun_setcashaccount(
    p_farmid text, p_runid integer, p_accountid integer, p_by text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_name   text;
    v_active boolean;
BEGIN
    SELECT r.status INTO v_status FROM public.hotelpayrollruns r
    WHERE  r.hotelpayrollrunid = p_runid AND r.farmid = p_farmid
    FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Payroll run not found.'; END IF;
    IF v_status IN ('Paid', 'Cancelled') THEN
        RAISE EXCEPTION 'This payroll run is %; the cash account can only be changed before it is paid.', v_status;
    END IF;

    IF p_accountid IS NOT NULL THEN
        SELECT a.accountname, a.isactive INTO v_name, v_active
        FROM   public.hotelcashaccounts a
        WHERE  a.hotelcashaccountid = p_accountid AND a.farmid = p_farmid;
        IF v_active IS NULL THEN RAISE EXCEPTION 'That cash account does not belong to this hotel.'; END IF;
        IF NOT v_active THEN RAISE EXCEPTION 'That cash account is inactive. Choose an active account.'; END IF;
    END IF;

    UPDATE public.hotelpayrollruns
    SET    hotelcashaccountid = p_accountid, cashaccountname = v_name, updatedat = now()
    WHERE  hotelpayrollrunid = p_runid;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sphotelpayrollrun_approveandpay(
    p_farmid text, p_runid integer, p_paydate date, p_by text, p_accountid integer DEFAULT NULL::integer)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF p_paydate IS NOT NULL THEN
        UPDATE public.hotelpayrollruns
        SET    paydate = p_paydate
        WHERE  hotelpayrollrunid = p_runid AND farmid = p_farmid AND status = 'Draft';
    END IF;
    PERFORM public.sphotelpayrollrun_approve(p_farmid, p_runid, p_by);
    RETURN public.sphotelpayrollrun_markpaid(p_farmid, p_runid, p_paydate, p_by, p_accountid);
END;
$function$;

COMMIT;
