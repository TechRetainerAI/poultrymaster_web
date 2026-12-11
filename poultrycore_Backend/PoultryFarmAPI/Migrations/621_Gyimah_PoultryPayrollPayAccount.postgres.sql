-- =============================================================================
-- 621_Gyimah_PoultryPayrollPayAccount.postgres.sql
--
-- Poultry payroll: choose (or change) the cash account a run is paid from,
-- and approve + pay in one step.
--
-- 1. sppoultrypayrollrun_markpaid gains p_poultrycashaccountid. When given,
--    the run's cash account is switched to it before the cash-out is posted
--    (same overdraft check as 392). NULL keeps the run's own account, so the
--    old 4-argument call behaves exactly as before.
-- 2. sppoultrypayrollrun_setcashaccount: change the account on a run that is
--    not yet Paid or Cancelled. Nothing has left an account before Paid
--    (approve dates the expense but posts no cash), so this moves no money.
-- 3. sppoultrypayrollrun_approveandpay: approve, then mark paid, in ONE
--    transaction. If the payment is refused (e.g. it would overdraw the
--    account) the approval is rolled back too, and the run stays as it was.
--
-- Body of markpaid = live dev body (identical to 392) + the account switch.
-- Needs a Farm API rebuild for the new endpoints. Idempotent.
-- =============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.sppoultrypayrollrun_markpaid(integer, text, text, date);

CREATE OR REPLACE FUNCTION public.sppoultrypayrollrun_markpaid(
    p_poultrypayrollrunid integer, p_farmid text, p_paidby text DEFAULT NULL::text,
    p_paydate date DEFAULT NULL::date, p_poultrycashaccountid integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status   text;
    v_net      numeric;
    v_acctid   integer;
    v_bal      numeric;
    v_allowneg boolean;
    v_active   boolean;
    v_paydate  date;
BEGIN
    SELECT r.status, r.totalnetpay, r.poultrycashaccountid,
           COALESCE(p_paydate, r.paydate, ((now() at time zone 'utc'))::date)
    INTO   v_status, v_net, v_acctid, v_paydate
    FROM   poultrypayrollruns r
    WHERE  r.poultrypayrollrunid = p_poultrypayrollrunid AND r.farmid = p_farmid AND r.isdeleted = FALSE
    FOR UPDATE;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Payroll run not found for this farm.';
    END IF;
    IF v_status <> 'Approved' THEN
        RAISE EXCEPTION 'Payroll run is %; only Approved can be marked paid.', v_status;
    END IF;

    -- 621: pay from a different account than the one picked at creation.
    IF p_poultrycashaccountid IS NOT NULL AND p_poultrycashaccountid IS DISTINCT FROM v_acctid THEN
        SELECT a.isactive INTO v_active
        FROM   poultrycashaccounts a
        WHERE  a.poultrycashaccountid = p_poultrycashaccountid AND a.farmid = p_farmid;
        IF v_active IS NULL THEN
            RAISE EXCEPTION 'Cash account does not belong to this company.';
        END IF;
        IF NOT v_active THEN
            RAISE EXCEPTION 'That cash account is inactive. Pick an active account.';
        END IF;
        v_acctid := p_poultrycashaccountid;
        UPDATE poultrypayrollruns r
        SET    poultrycashaccountid = v_acctid
        WHERE  r.poultrypayrollrunid = p_poultrypayrollrunid AND r.farmid = p_farmid;
    END IF;

    -- 389/392: refuse to overdraw an account that does not allow it, before
    -- anything is written. Locked so two payouts cannot both pass the check.
    IF (v_acctid IS NOT NULL AND v_net > 0) THEN
        SELECT a.allownegativebalance, a.currentbalance INTO v_allowneg, v_bal
        FROM   poultrycashaccounts a
        WHERE  a.poultrycashaccountid = v_acctid AND a.farmid = p_farmid
        FOR UPDATE;
        IF v_allowneg IS NULL THEN
            RAISE EXCEPTION 'Cash account does not belong to this company.';
        END IF;
        IF NOT v_allowneg AND (v_bal - v_net) < 0 THEN
            RAISE EXCEPTION 'This payment would overdraw the cash account (balance %, payment %).',
                  v_bal, v_net::numeric(14,2);
        END IF;
    END IF;

    UPDATE poultrypayrollruns r
    SET    status = 'Paid', paidby = p_paidby, paidat = (now() at time zone 'utc'),
           paydate = v_paydate,
           updatedat = (now() at time zone 'utc')
    WHERE  r.poultrypayrollrunid = p_poultrypayrollrunid AND r.farmid = p_farmid;

    IF (v_acctid IS NOT NULL AND v_net > 0) THEN
        UPDATE poultrycashaccounts a
        SET    currentbalance = a.currentbalance - v_net, updatedat = (now() at time zone 'utc')
        WHERE  a.poultrycashaccountid = v_acctid AND a.farmid = p_farmid;

        SELECT a.currentbalance INTO v_bal
        FROM   poultrycashaccounts a
        WHERE  a.poultrycashaccountid = v_acctid;

        -- 389/392: dated to the pay date (business date, midnight), not the click.
        INSERT INTO poultrycashtransactions
            (farmid, poultrycashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
             amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES
            (p_farmid, v_acctid, v_paydate::timestamp, 'CashOut', 'Payroll', p_poultrypayrollrunid,
             -v_net, v_bal, 'Payroll net pay', p_paidby, p_paidby, (now() at time zone 'utc'));
    END IF;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultrypayrollrun_setcashaccount(
    p_poultrypayrollrunid integer, p_farmid text,
    p_poultrycashaccountid integer DEFAULT NULL::integer, p_updatedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_active boolean;
BEGIN
    SELECT r.status INTO v_status
    FROM   poultrypayrollruns r
    WHERE  r.poultrypayrollrunid = p_poultrypayrollrunid AND r.farmid = p_farmid AND r.isdeleted = FALSE
    FOR UPDATE;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Payroll run not found for this farm.';
    END IF;
    IF v_status IN ('Paid', 'Cancelled') THEN
        RAISE EXCEPTION 'Payroll run is %; the cash account can only be changed before it is paid. Reopen it first.', v_status;
    END IF;

    IF p_poultrycashaccountid IS NOT NULL THEN
        SELECT a.isactive INTO v_active
        FROM   poultrycashaccounts a
        WHERE  a.poultrycashaccountid = p_poultrycashaccountid AND a.farmid = p_farmid;
        IF v_active IS NULL THEN
            RAISE EXCEPTION 'Cash account does not belong to this company.';
        END IF;
        IF NOT v_active THEN
            RAISE EXCEPTION 'That cash account is inactive. Pick an active account.';
        END IF;
    END IF;

    UPDATE poultrypayrollruns r
    SET    poultrycashaccountid = p_poultrycashaccountid,
           updatedat = (now() at time zone 'utc')
    WHERE  r.poultrypayrollrunid = p_poultrypayrollrunid AND r.farmid = p_farmid;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultrypayrollrun_approveandpay(
    p_poultrypayrollrunid integer, p_farmid text, p_by text DEFAULT NULL::text,
    p_paydate date DEFAULT NULL::date, p_poultrycashaccountid integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- One statement, one transaction: a refused payment undoes the approval.
    -- The pay date goes on first, because approve dates the expense by it.
    IF p_paydate IS NOT NULL THEN
        UPDATE poultrypayrollruns r
        SET    paydate = p_paydate
        WHERE  r.poultrypayrollrunid = p_poultrypayrollrunid AND r.farmid = p_farmid
          AND  r.isdeleted = FALSE AND r.status IN ('Draft', 'Reopened');
    END IF;
    PERFORM public.sppoultrypayrollrun_approve(
        p_poultrypayrollrunid => p_poultrypayrollrunid, p_farmid => p_farmid, p_approvedby => p_by);
    PERFORM public.sppoultrypayrollrun_markpaid(
        p_poultrypayrollrunid => p_poultrypayrollrunid, p_farmid => p_farmid, p_paidby => p_by,
        p_paydate => p_paydate, p_poultrycashaccountid => p_poultrycashaccountid);
END;
$function$;

COMMIT;
