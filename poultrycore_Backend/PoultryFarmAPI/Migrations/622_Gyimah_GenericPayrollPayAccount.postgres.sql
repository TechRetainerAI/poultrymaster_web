-- =============================================================================
-- 622_Gyimah_GenericPayrollPayAccount.postgres.sql
--
-- Generic payroll: choose (or change) the cash account a run is paid from,
-- and approve + pay in one step. Same as Poultry 621.
--
-- 1. spgenericpayrollrun_markpaid gains p_genericcashaccountid. When given,
--    the run's cash account is switched to it before the cash-out is posted
--    (same negative-balance check as before). NULL keeps the run's own
--    account, so the old 4-argument call behaves exactly as before.
-- 2. spgenericpayrollrun_setcashaccount: change the account on a run that is
--    not yet Paid or Cancelled. Nothing has left an account before Paid
--    (approve writes a NonCash expense with no cash account), so this moves
--    no money.
-- 3. spgenericpayrollrun_approveandpay: approve, then mark paid, in ONE
--    transaction. If the payment is refused (e.g. it would take the account
--    negative) the approval is rolled back too, and the run stays as it was.
--
-- Body of markpaid = live dev body + the account switch. Needs a Farm API
-- rebuild for the new endpoints. Idempotent.
-- =============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.spgenericpayrollrun_markpaid(integer, text, text, date);

CREATE OR REPLACE FUNCTION public.spgenericpayrollrun_markpaid(
    p_genericpayrollrunid integer, p_farmid text, p_paidby text DEFAULT NULL::text,
    p_paydate date DEFAULT NULL::date, p_genericcashaccountid integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_cashaccountid integer;
    v_netpay numeric;
    v_notes text;
    v_allowneg boolean;
    v_bal numeric;
    v_newbalance numeric;
    v_paydate date;
    v_active boolean;
BEGIN
    SELECT r.status, r.genericcashaccountid, r.totalnetpay, r.notes
    INTO   v_status, v_cashaccountid, v_netpay, v_notes
    FROM   genericpayrollruns r
    WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid
       AND r.isdeleted = FALSE
    LIMIT 1;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Payroll run not found.';
    END IF;
    IF v_status <> 'Approved' THEN
        RAISE EXCEPTION 'Payroll must be Approved before it can be marked Paid (current=%).', v_status;
    END IF;

    -- 622: pay from a different account than the one picked at creation.
    IF p_genericcashaccountid IS NOT NULL AND p_genericcashaccountid IS DISTINCT FROM v_cashaccountid THEN
        SELECT ca.isactive INTO v_active
        FROM   genericcashaccounts ca
        WHERE  ca.genericcashaccountid = p_genericcashaccountid AND ca.farmid = p_farmid;
        IF v_active IS NULL THEN
            RAISE EXCEPTION 'GenericCashAccountId not found on this farm.';
        END IF;
        IF NOT v_active THEN
            RAISE EXCEPTION 'That cash account is inactive. Pick an active account.';
        END IF;
        v_cashaccountid := p_genericcashaccountid;
        UPDATE genericpayrollruns r
        SET    genericcashaccountid = v_cashaccountid
        WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid;
    END IF;

    -- Resolve the business date: use the dialog selection, fall back to today.
    v_paydate := COALESCE(p_paydate, current_date);

    -- 454 (as on Poultry): no cash account, or nothing left to hand over
    -- (all kept as employee credit), marks the run paid with no cash movement.
    IF v_cashaccountid IS NULL OR COALESCE(v_netpay, 0) <= 0 THEN
        UPDATE genericpayrollruns r
        SET    status = 'Paid', paidby = p_paidby, paidat = (now() at time zone 'utc'),
               paydate = v_paydate, updatedat = (now() at time zone 'utc')
        WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid;
        RETURN;
    END IF;

    SELECT ca.allownegativebalance, ca.currentbalance
    INTO   v_allowneg, v_bal
    FROM   genericcashaccounts ca
    WHERE  ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid
    LIMIT 1;

    IF v_bal IS NULL THEN
        RAISE EXCEPTION 'GenericCashAccountId not found on this farm.';
    END IF;

    v_newbalance := v_bal - v_netpay;
    IF (v_allowneg = FALSE AND v_newbalance < 0) THEN
        RAISE EXCEPTION 'Cash account would go negative; payroll pay rejected.';
    END IF;

    UPDATE genericpayrollruns r
    SET    status    = 'Paid',
           paidby    = p_paidby,
           paidat    = (now() at time zone 'utc'),
           paydate   = v_paydate,
           updatedat = (now() at time zone 'utc')
    WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid;

    -- 511: dated to the pay date (business date), not the click — same as
    -- Poultry migration 392.
    INSERT INTO genericcashtransactions (
        farmid, genericcashaccountid, transactiondate, transactiontype,
        sourcetype, sourceid, amount, balanceaftertransaction, description,
        createdby, approvedby, approvedat
    )
    VALUES (
        p_farmid, v_cashaccountid, v_paydate::timestamp, 'CashOut',
        'Payroll', p_genericpayrollrunid, -v_netpay, v_newbalance,
        COALESCE('Payroll: ' || left(COALESCE(v_notes, ''), 200), 'Payroll'),
        p_paidby, p_paidby, (now() at time zone 'utc')
    );

    UPDATE genericcashaccounts ca
    SET    currentbalance = v_newbalance, updatedat = (now() at time zone 'utc')
    WHERE  ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid;
END
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericpayrollrun_setcashaccount(
    p_genericpayrollrunid integer, p_farmid text,
    p_genericcashaccountid integer DEFAULT NULL::integer, p_updatedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_active boolean;
BEGIN
    SELECT r.status INTO v_status
    FROM   genericpayrollruns r
    WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid AND r.isdeleted = FALSE
    FOR UPDATE;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Payroll run not found.';
    END IF;
    IF v_status IN ('Paid', 'Cancelled') THEN
        RAISE EXCEPTION 'Payroll run is %; the cash account can only be changed before it is paid. Reopen it first.', v_status;
    END IF;

    IF p_genericcashaccountid IS NOT NULL THEN
        SELECT ca.isactive INTO v_active
        FROM   genericcashaccounts ca
        WHERE  ca.genericcashaccountid = p_genericcashaccountid AND ca.farmid = p_farmid;
        IF v_active IS NULL THEN
            RAISE EXCEPTION 'GenericCashAccountId not found on this farm.';
        END IF;
        IF NOT v_active THEN
            RAISE EXCEPTION 'That cash account is inactive. Pick an active account.';
        END IF;
    END IF;

    UPDATE genericpayrollruns r
    SET    genericcashaccountid = p_genericcashaccountid,
           updatedat = (now() at time zone 'utc')
    WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericpayrollrun_approveandpay(
    p_genericpayrollrunid integer, p_farmid text, p_by text DEFAULT NULL::text,
    p_paydate date DEFAULT NULL::date, p_genericcashaccountid integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- One statement, one transaction: a refused payment undoes the approval.
    -- The pay date goes on first, because approve dates the expense by it.
    IF p_paydate IS NOT NULL THEN
        UPDATE genericpayrollruns r
        SET    paydate = p_paydate
        WHERE  r.genericpayrollrunid = p_genericpayrollrunid AND r.farmid = p_farmid
          AND  r.isdeleted = FALSE AND r.status IN ('Draft', 'Reopened');
    END IF;
    PERFORM public.spgenericpayrollrun_approve(
        p_genericpayrollrunid => p_genericpayrollrunid, p_farmid => p_farmid, p_approvedby => p_by);
    PERFORM public.spgenericpayrollrun_markpaid(
        p_genericpayrollrunid => p_genericpayrollrunid, p_farmid => p_farmid, p_paidby => p_by,
        p_paydate => p_paydate, p_genericcashaccountid => p_genericcashaccountid);
END;
$function$;

COMMIT;
