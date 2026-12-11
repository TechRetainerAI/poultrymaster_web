-- =============================================================================
-- 624_Gyimah_WaterPayrollPayAccount.postgres.sql
--
-- Water payroll: choose (or change) the cash account a run is paid from, and
-- approve + pay in one step. Same as poultry 621.
--
-- 1. spwaterpayrollrun_markpaid gains p_watercashaccountid. When given, the
--    run's account is switched to it before paying (same overdraft check);
--    the linked expense already takes the run's account at payment. NULL
--    keeps the run's own account, so the old 4-argument call is unchanged.
-- 2. spwaterpayrollrun_setcashaccount: change the account on a run that is
--    not yet Paid or Cancelled. Water's approve already wrote the account onto
--    the linked payroll expense, so on an Approved run that expense row moves
--    too (account + Cash/Credit). No cash moves before Paid.
-- 3. spwaterpayrollrun_approveandpay: approve then mark paid in ONE
--    transaction; a refused payment rolls the approval back. Pay date and
--    account are set first because approve dates the expense by the pay date
--    and writes the run's account onto it.
--
-- markpaid body = live dev body (line endings normalised) + the account switch.
-- Needs a Farm API rebuild for the new endpoints. Idempotent.
-- =============================================================================
BEGIN;

DROP FUNCTION IF EXISTS public.spwaterpayrollrun_markpaid(integer, text, text, date);

CREATE OR REPLACE FUNCTION public.spwaterpayrollrun_markpaid(p_waterpayrollrunid integer, p_farmid text, p_paidby text DEFAULT NULL::text, p_paydate date DEFAULT NULL::date, p_watercashaccountid integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status        text;
    v_cashaccountid integer;
    v_netpay        numeric(14,2);
    v_notes         text;
    v_periodstart   date;
    v_periodend     date;
    v_allowneg      boolean;
    v_bal           numeric(14,2);
    v_expensedate   timestamp;
    v_catid         integer;
    v_active        boolean;
BEGIN
    SELECT r.status, r.watercashaccountid, r.totalnetpay, r.notes, r.periodstart, r.periodend
    INTO   v_status, v_cashaccountid, v_netpay, v_notes, v_periodstart, v_periodend
    FROM   waterpayrollruns r
    WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid AND r.isdeleted = FALSE
    LIMIT  1;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Payroll run not found.';
    END IF;
    IF v_status <> 'Approved' THEN
        RAISE EXCEPTION 'Payroll must be Approved before it can be marked Paid (current=%).', v_status;
    END IF;

    -- 624: pay from a different account than the one picked at creation.
    -- The linked expense follows below (markpaid already rewrites its account).
    IF p_watercashaccountid IS NOT NULL AND p_watercashaccountid IS DISTINCT FROM v_cashaccountid THEN
        SELECT a.isactive INTO v_active
        FROM   watercashaccounts a
        WHERE  a.watercashaccountid = p_watercashaccountid AND a.farmid = p_farmid;
        IF v_active IS NULL THEN
            RAISE EXCEPTION 'Cash account does not belong to this company.';
        END IF;
        IF NOT v_active THEN
            RAISE EXCEPTION 'That cash account is inactive. Pick an active account.';
        END IF;
        v_cashaccountid := p_watercashaccountid;
        UPDATE waterpayrollruns r
        SET    watercashaccountid = v_cashaccountid
        WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid;
    END IF;
    -- 460 (poultry 441): nothing left to hand over -- all of it kept as
    -- employee credit -- marks the run Paid with no cash movement.
    IF COALESCE(v_netpay, 0) <= 0 THEN
        UPDATE waterpayrollruns r
        SET    status = 'Paid', paidby = p_paidby, paidat = (now() at time zone 'utc'),
               paydate = COALESCE(p_paydate, r.paydate), updatedat = (now() at time zone 'utc')
        WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid;
        UPDATE waterexpenses e
        SET    expensedate = COALESCE(p_paydate, e.expensedate::date)::timestamp,
               updatedat = (now() at time zone 'utc')
        WHERE  e.farmid = p_farmid AND e.sourcetype = 'Payroll'
          AND  e.sourceid = p_waterpayrollrunid AND e.isdeleted = FALSE;
        RETURN;
    END IF;
    IF v_cashaccountid IS NULL THEN
        RAISE EXCEPTION 'Choose the cash account this payroll is paid from before marking it paid.';
    END IF;

    -- 460 (poultry 392): locked, so two payouts cannot both pass the check,
    -- and the account must belong to this company.
    SELECT a.allownegativebalance, a.currentbalance
    INTO   v_allowneg, v_bal
    FROM   watercashaccounts a
    WHERE  a.watercashaccountid = v_cashaccountid AND a.farmid = p_farmid
    FOR UPDATE;
    IF v_allowneg IS NULL THEN
        RAISE EXCEPTION 'Cash account does not belong to this company.';
    END IF;

    IF (v_allowneg = FALSE AND (v_bal - v_netpay) < 0) THEN
        RAISE EXCEPTION 'This payment would overdraw the cash account (balance %, payment %).',
              v_bal, v_netpay;
    END IF;

    UPDATE waterpayrollruns r
    SET    status    = 'Paid',
           paidby    = p_paidby,
           paidat    = (now() at time zone 'utc'),
           paydate   = COALESCE(p_paydate, r.paydate),
           updatedat = (now() at time zone 'utc')
    WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid;

    -- Cash transaction.
    INSERT INTO watercashtransactions (
        farmid, watercashaccountid, transactiondate, transactiontype,
        sourcetype, sourceid, amount, description, createdby, approvedby, approvedat
    )
    VALUES (
        -- 460 (poultry 392): dated to the pay date (midnight), not the click.
        p_farmid, v_cashaccountid,
        COALESCE(p_paydate, (SELECT r.paydate FROM waterpayrollruns r WHERE r.waterpayrollrunid = p_waterpayrollrunid),
                 fncompany_businessdate(p_farmid))::timestamp,
        'CashOut',
        'Payroll', p_waterpayrollrunid, -v_netpay,
        COALESCE('Payroll: ' || left(COALESCE(v_notes, ''), 200), 'Payroll'),
        p_paidby, p_paidby, (now() at time zone 'utc')
    );

    UPDATE watercashaccounts a
    SET    currentbalance = a.currentbalance - v_netpay,
           updatedat = (now() at time zone 'utc')
    WHERE  a.watercashaccountid = v_cashaccountid;

    -- Refine the linked expense — the Approve SP already inserted it; here we
    -- update PaymentMethod (now we know it's real cash out of the cash account)
    -- and ExpenseDate (now we have a real PayDate).
    v_expensedate := COALESCE(p_paydate, (now() at time zone 'utc')::date)::timestamp;

    IF EXISTS (
        SELECT 1 FROM waterexpenses e
        WHERE e.farmid = p_farmid AND e.sourcetype = 'Payroll'
          AND e.sourceid = p_waterpayrollrunid AND e.isdeleted = FALSE
    ) THEN
        UPDATE waterexpenses e
        SET    paymentmethod      = 'Cash',
               watercashaccountid = v_cashaccountid,
               expensedate        = v_expensedate,
               status             = 'Approved',
               updatedat          = (now() at time zone 'utc')
        WHERE  e.farmid = p_farmid AND e.sourcetype = 'Payroll'
          AND  e.sourceid = p_waterpayrollrunid AND e.isdeleted = FALSE;
    ELSE
        -- Defensive fallback: if for some reason there's no linked expense yet
        -- (e.g. legacy Approved run from before this migration), create one.
        SELECT c.waterexpensecategoryid INTO v_catid
        FROM   waterexpensecategories c
        WHERE  c.farmid = p_farmid AND c.isactive = TRUE
          AND  c.name IN ('Payroll', 'Salaries', 'Wages')
        ORDER  BY CASE c.name WHEN 'Payroll' THEN 1 WHEN 'Salaries' THEN 2 ELSE 3 END
        LIMIT  1;

        IF v_catid IS NULL THEN
            INSERT INTO waterexpensecategories (farmid, name, isactive)
            VALUES (p_farmid, 'Payroll', TRUE)
            RETURNING waterexpensecategoryid INTO v_catid;
        END IF;

        INSERT INTO waterexpenses (
            farmid, expensedate, waterexpensecategoryid, description, amount,
            paymentmethod, watercashaccountid, status,
            sourcetype, sourceid,
            createdby, approvedby, approvedat
        )
        VALUES (
            p_farmid, v_expensedate, v_catid,
            concat('Payroll for ', to_char(v_periodstart, 'YYYY-MM-DD'),
                   ' to ',         to_char(v_periodend, 'YYYY-MM-DD'),
                   ' (run #', p_waterpayrollrunid, ')'),
            v_netpay, 'Cash', v_cashaccountid, 'Approved',
            'Payroll', p_waterpayrollrunid,
            p_paidby, p_paidby, (now() at time zone 'utc')
        );
    END IF;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spwaterpayrollrun_setcashaccount(
    p_waterpayrollrunid integer, p_farmid text,
    p_watercashaccountid integer DEFAULT NULL::integer, p_updatedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_active boolean;
BEGIN
    SELECT r.status INTO v_status
    FROM   waterpayrollruns r
    WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid AND r.isdeleted = FALSE
    FOR UPDATE;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Payroll run not found.';
    END IF;
    IF v_status IN ('Paid', 'Cancelled') THEN
        RAISE EXCEPTION 'Payroll run is %; the cash account can only be changed before it is paid. Reopen it first.', v_status;
    END IF;

    IF p_watercashaccountid IS NOT NULL THEN
        SELECT a.isactive INTO v_active
        FROM   watercashaccounts a
        WHERE  a.watercashaccountid = p_watercashaccountid AND a.farmid = p_farmid;
        IF v_active IS NULL THEN
            RAISE EXCEPTION 'Cash account does not belong to this company.';
        END IF;
        IF NOT v_active THEN
            RAISE EXCEPTION 'That cash account is inactive. Pick an active account.';
        END IF;
    END IF;

    UPDATE waterpayrollruns r
    SET    watercashaccountid = p_watercashaccountid,
           updatedat = (now() at time zone 'utc')
    WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid;

    -- Approved: the linked payroll expense carries the account (approve wrote it).
    IF v_status = 'Approved' THEN
        UPDATE waterexpenses e
        SET    watercashaccountid = p_watercashaccountid,
               paymentmethod      = CASE WHEN p_watercashaccountid IS NULL THEN 'Credit' ELSE 'Cash' END,
               updatedat          = (now() at time zone 'utc')
        WHERE  e.farmid = p_farmid AND e.sourcetype = 'Payroll'
          AND  e.sourceid = p_waterpayrollrunid AND e.isdeleted = FALSE;
    END IF;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spwaterpayrollrun_approveandpay(
    p_waterpayrollrunid integer, p_farmid text, p_by text DEFAULT NULL::text,
    p_paydate date DEFAULT NULL::date, p_watercashaccountid integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- One statement, one transaction: a refused payment undoes the approval.
    IF p_paydate IS NOT NULL THEN
        UPDATE waterpayrollruns r
        SET    paydate = p_paydate
        WHERE  r.waterpayrollrunid = p_waterpayrollrunid AND r.farmid = p_farmid
          AND  r.isdeleted = FALSE AND r.status IN ('Draft', 'Reopened');
    END IF;
    IF p_watercashaccountid IS NOT NULL THEN
        PERFORM public.spwaterpayrollrun_setcashaccount(
            p_waterpayrollrunid => p_waterpayrollrunid, p_farmid => p_farmid,
            p_watercashaccountid => p_watercashaccountid, p_updatedby => p_by);
    END IF;
    PERFORM public.spwaterpayrollrun_approve(
        p_waterpayrollrunid => p_waterpayrollrunid, p_farmid => p_farmid, p_approvedby => p_by);
    PERFORM public.spwaterpayrollrun_markpaid(
        p_waterpayrollrunid => p_waterpayrollrunid, p_farmid => p_farmid, p_paidby => p_by,
        p_paydate => p_paydate, p_watercashaccountid => p_watercashaccountid);
END;
$function$;

COMMIT;
