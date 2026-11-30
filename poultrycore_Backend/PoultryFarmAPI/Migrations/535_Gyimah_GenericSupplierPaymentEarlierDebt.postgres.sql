-- =============================================================================
-- 535_Gyimah_GenericSupplierPaymentEarlierDebt.postgres.sql
--
-- User, 2026-11-30: on Supplier Payments, "Record supplier payment" can keep
-- the money left over as supplier credit. It needs a second choice, as the
-- customer side has: "Payment for an Earlier Debt (Expense)".
--
-- Until now Generic ignored the dialog's "old debt" flag: the leftover was
-- always kept as supplier credit (488 / 449 did not copy Poultry 383).
--
-- spgenericsupplierpayment_recordolddebt takes the same arguments as
-- spgenericsupplierpayment_record, plus:
--   p_onpl        true  -> the leftover is an EXPENSE owed to the supplier from
--                          before the system (category p_categoryid), approved
--                          on credit and paid by this payment. It goes on Profit
--                          & Loss like any expense, and on a project if given.
--                 false -> the cost was already recorded elsewhere: a supplier
--                          debt (SD-, HistoricalDebt) paid by this payment. Not
--                          on Profit & Loss.
--   p_categoryid  the expense category (required when p_onpl).
--   p_description what the debt was for (optional).
--   p_projects    project / split for that expense ({"projectId": n} | {"splits": [...]}).
-- Either way the payment is one payment, one cash movement, and no credit is
-- created. The new expense / debt records the payment in paidonentrypaymentid.
--
-- Reversing such a payment would leave the expense / debt owed again -- money
-- nobody owes. spgenericsupplierpayment_reverse now also reverses the expense
-- (spgenericexpense_reverse) or debt it created. Reversing the expense itself
-- from the Expenses page still works as for any expense.
--
-- Can run twice. No BEGIN/COMMIT (RunMigration wraps the file).
-- Deploy order: this migration, then the Farm API, then the web app.
-- =============================================================================

ALTER TABLE genericexpenses      ADD COLUMN IF NOT EXISTS paidonentrypaymentid integer;
ALTER TABLE genericsupplierdebts ADD COLUMN IF NOT EXISTS paidonentrypaymentid integer;

CREATE OR REPLACE FUNCTION public.spgenericsupplierpayment_recordolddebt(
    p_farmid text, p_supplierid integer, p_amount numeric, p_allocations jsonb,
    p_paymentmethod text DEFAULT NULL, p_paymentdate timestamp DEFAULT NULL,
    p_cashaccountid integer DEFAULT NULL, p_reference text DEFAULT NULL, p_notes text DEFAULT NULL,
    p_sourcetype text DEFAULT 'SupplierPayments', p_createdby text DEFAULT NULL,
    p_onpl boolean DEFAULT true, p_categoryid integer DEFAULT NULL,
    p_description text DEFAULT NULL, p_projects jsonb DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
AS $function$
DECLARE
    v_alloc   jsonb := COALESCE(p_allocations, '[]'::jsonb);
    v_used    numeric(14,2);
    v_rest    numeric(14,2);
    v_date    timestamp := COALESCE(p_paymentdate, (now() at time zone 'utc'));
    v_desc    text;
    v_expense integer;
    v_debt    integer;
    v_payid   integer;
BEGIN
    SELECT COALESCE(SUM(a.amount), 0) INTO v_used
    FROM   jsonb_to_recordset(v_alloc) AS a(documenttype text, documentid integer, amount numeric)
    WHERE  COALESCE(a.amount, 0) <> 0;
    v_rest := round(COALESCE(p_amount, 0), 2) - round(v_used, 2);

    IF v_rest <= 0 THEN
        RETURN public.spgenericsupplierpayment_record(p_farmid, p_supplierid, p_amount, p_allocations,
            p_paymentmethod, p_paymentdate, p_cashaccountid, p_reference, p_notes, p_sourcetype, p_createdby);
    END IF;

    IF p_cashaccountid IS NULL THEN
        RAISE EXCEPTION 'Choose the cash account the money was paid from.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM genericsuppliers s WHERE s.genericsupplierid = p_supplierid AND s.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Supplier does not belong to this company.' USING ERRCODE = 'P0001';
    END IF;

    v_desc := COALESCE(NULLIF(btrim(p_description), ''), 'Owed before the system')
              || ' -- paid on ' || to_char(v_date, 'DD Mon YYYY');

    IF COALESCE(p_onpl, true) THEN
        IF p_categoryid IS NULL OR NOT EXISTS (
            SELECT 1 FROM genericexpensecategories c
            WHERE  c.genericexpensecategoryid = p_categoryid AND c.farmid = p_farmid
              AND  COALESCE(c.isdeleted, false) = false) THEN
            RAISE EXCEPTION 'Choose the expense category of the earlier debt.' USING ERRCODE = 'P0001';
        END IF;
        -- An expense owed to the supplier (on credit), approved: on P&L, owed in full.
        v_expense := public.spgenericexpense_insert(
            p_farmid => p_farmid, p_expensedate => v_date, p_genericexpensecategoryid => p_categoryid,
            p_genericsupplierid => p_supplierid, p_description => v_desc, p_amount => v_rest,
            p_paymentmethod => 'Credit', p_notes => NULLIF(btrim(p_notes), ''), p_createdby => p_createdby,
            p_amountpaid => 0);
        PERFORM public.spgenericexpense_approve(v_expense, p_farmid, p_createdby);
        IF p_projects IS NOT NULL AND jsonb_typeof(p_projects) = 'object' THEN
            PERFORM public.spgenericproject_attach(p_farmid, 'Expense', v_expense, p_projects, p_createdby);
        END IF;
        v_alloc := v_alloc || jsonb_build_array(jsonb_build_object(
            'documenttype', 'Expense', 'documentid', v_expense, 'amount', v_rest));
    ELSE
        -- The cost is already on the books: a debt owed from before, not on P&L.
        v_debt := (public.spgenericsupplierdebt_create(p_farmid, p_supplierid, v_rest, v_date::date, 'HistoricalDebt',
                       v_desc, p_reference, NULLIF(btrim(p_notes), ''), p_createdby)->>'debtId')::integer;
        v_alloc := v_alloc || jsonb_build_array(jsonb_build_object(
            'documenttype', 'SupplierDebt', 'documentid', v_debt, 'amount', v_rest));
    END IF;

    v_payid := public.spgenericsupplierpayment_record(p_farmid, p_supplierid, p_amount, v_alloc,
        p_paymentmethod, p_paymentdate, p_cashaccountid, p_reference, p_notes, p_sourcetype, p_createdby);

    IF v_expense IS NOT NULL THEN
        UPDATE genericexpenses SET paidonentrypaymentid = v_payid
        WHERE  genericexpenseid = v_expense AND farmid = p_farmid;
    ELSE
        UPDATE genericsupplierdebts SET paidonentrypaymentid = v_payid
        WHERE  debtid = v_debt AND farmid = p_farmid;
    END IF;
    RETURN v_payid;
END
$function$;

-- 535: reversing the payment also reverses the earlier debt it recorded.
CREATE OR REPLACE FUNCTION public.spgenericsupplierpayment_reverse(p_farmid text, p_paymentid integer, p_reason text DEFAULT NULL::text, p_reversedby text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_now      timestamp := (now() at time zone 'utc');
    v_sp       genericsupplierpayments%ROWTYPE;
    v_own      numeric(14,2) := 0;
    v_count    integer := 0;
    v_row      record;
BEGIN
    SELECT * INTO v_sp FROM genericsupplierpayments sp
    WHERE  sp.genericsupplierpaymentid = p_paymentid AND sp.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Payment not found for this company.';
    END IF;
    IF COALESCE(v_sp.status, '') = 'Reversed' THEN
        RAISE EXCEPTION 'Only a posted payment can be reversed (this one is Reversed).';
    END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN
        RAISE EXCEPTION 'A reason is required to reverse a payment.';
    END IF;
    IF v_sp.sourcetype IN ('PurchaseReversalCredit', 'ExpenseReversalCredit') THEN   -- 500, 504
        RAISE EXCEPTION 'This is credit kept from a reversed purchase or expense (%). It cannot be reversed; use it on a bill or refund it on Supplier Credits.',
            COALESCE(v_sp.referenceno, '') USING ERRCODE = 'P0001';
    END IF;
    IF public.fngenericsupplier_iscreditkind(v_sp.sourcetype) THEN
        RETURN public.spgenericsuppliercredit_reverse(p_farmid, p_paymentid, p_reason, p_reversedby);
    END IF;
    IF EXISTS (SELECT 1 FROM supplierpaymentallocation sa WHERE sa.farmid = p_farmid AND sa.module = 'generic'
               AND sa.paymentid = p_paymentid AND sa.status = 'Posted' AND sa.fromcredit) THEN
        RAISE EXCEPTION 'Part of this payment''s credit has been applied. Undo those applications on Supplier Credits first.';
    END IF;
    IF EXISTS (SELECT 1 FROM genericsupplierrefundlines rl JOIN genericsupplierrefunds r ON r.refundid = rl.refundid
               WHERE rl.farmid = p_farmid AND rl.genericsupplierpaymentid = p_paymentid AND r.status = 'Posted') THEN
        RAISE EXCEPTION 'Part of this payment''s credit has been refunded. Reverse the refund on Supplier Credits first.';
    END IF;
    FOR v_row IN
        SELECT sa.allocationid, sa.documenttype, sa.documentid, sa.amountapplied
        FROM   supplierpaymentallocation sa
        WHERE  sa.farmid = p_farmid AND sa.module = 'generic'
          AND  sa.paymentid = p_paymentid AND sa.status = 'Posted' AND NOT sa.fromcredit
    LOOP
        PERFORM public.fngenericpayable_addpaid(p_farmid, v_row.documenttype, v_row.documentid, -v_row.amountapplied);
        UPDATE supplierpaymentallocation SET status = 'Reversed', reversedby = p_reversedby, reversedat = v_now,
               reversalreason = p_reason
        WHERE  allocationid = v_row.allocationid;
        v_own := v_own + v_row.amountapplied;
        v_count := v_count + 1;
    END LOOP;
    -- An old Draft/Approve payment (no sourcetype) took its whole amount off the ledger.
    IF v_sp.sourcetype IS NULL THEN v_own := v_sp.amount; END IF;
    PERFORM public.fngenericsupplier_ledgermove(p_farmid, v_sp.genericsupplierid, v_own, 'PaymentReversal',
        'Reversal of payment #' || p_paymentid::text || ': ' || p_reason, p_reversedby, p_paymentid);
    IF v_sp.genericcashaccountid IS NOT NULL THEN
        PERFORM public.fngenericcash_move(p_farmid, v_sp.genericcashaccountid, v_sp.amount, v_now, 'SupplierPayment',
            p_paymentid, 'Reversal of payment #' || p_paymentid::text, p_reversedby);
    END IF;
    -- 535: an earlier debt this payment recorded and paid is not owed once the
    -- payment is gone: reverse that expense / debt too. Skipped for an expense
    -- whose own reversal is what is reversing this payment (its reversal row exists).
    FOR v_row IN
        SELECT x.genericexpenseid FROM genericexpenses x
        WHERE  x.farmid = p_farmid AND x.paidonentrypaymentid = p_paymentid
          AND  x.status = 'Approved' AND x.expensereversalid IS NULL
          AND  NOT EXISTS (SELECT 1 FROM genericexpensereversals r
                           WHERE r.farmid = p_farmid AND r.genericexpenseid = x.genericexpenseid)
    LOOP
        PERFORM public.spgenericexpense_reverse(p_farmid, v_row.genericexpenseid, 'Other',
            'Its payment #' || p_paymentid::text || ' was reversed: ' || p_reason, '{}'::jsonb, NULL, NULL, p_reversedby);
    END LOOP;
    FOR v_row IN
        SELECT d.debtid FROM genericsupplierdebts d
        WHERE  d.farmid = p_farmid AND d.paidonentrypaymentid = p_paymentid AND d.status = 'Posted'
    LOOP
        PERFORM public.spgenericsupplierdebt_reverse(p_farmid, v_row.debtid,
            'Its payment #' || p_paymentid::text || ' was reversed: ' || p_reason, p_reversedby);
    END LOOP;
    UPDATE genericsupplierpayments
    SET    status = 'Reversed', reversedby = p_reversedby, reversedat = v_now,
           reversalreason = p_reason, updatedat = v_now
    WHERE  genericsupplierpaymentid = p_paymentid AND farmid = p_farmid;
    RETURN v_count;
END;
$function$;
