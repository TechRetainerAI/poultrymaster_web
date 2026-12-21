-- 720: finishing Phase 2 (additional inventory costs).
--   1. Tax on a supplier credit: a credit can carry tax; the claim-back on the
--      original cost goes down with it (and back up if the credit is reversed).
--   2. Related expenses: an ordinary expense can be linked to stock (an item,
--      batch or product) for profitability only. It stays a running cost and
--      never changes the stock cost.
--   3. Reads for the Additional inventory costs report.

-- ─── 1. tax on credits ─────────────────────────────────────────────────────
-- The tax rows for a cost always say what is true now: the invoice's tax less
-- the tax on its approved credits. When that changes, the old rows are marked
-- Reversed and new ones written on the invoice's date (a locked period refuses
-- this, like any other entry). A claim-back already used on a tax return
-- cannot be taken below what was used.
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_synctax(p_costid integer, p_by text)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    c        genericinventorycosts%ROWTYPE;
    v_on     boolean;
    v_tax    numeric := 0;
    v_rec    numeric := 0;
    v_curtax numeric;
    v_currec numeric;
    v_used   numeric;
    v_label  text;
BEGIN
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid;
    IF NOT FOUND OR c.kind <> 'Cost' OR c.sourcekind <> 'New' THEN RETURN; END IF;
    SELECT taxenabled INTO v_on FROM genericcompanytaxsettings WHERE lower(farmid) = lower(c.farmid);
    IF NOT COALESCE(v_on, false) THEN RETURN; END IF;
    IF c.status = 'Approved' THEN
        v_tax := c.taxamount - COALESCE((SELECT SUM(x.taxamount) FROM genericinventorycosts x WHERE x.parentcostid = p_costid AND x.status = 'Approved'), 0);
        v_rec := c.recoverableamount - COALESCE((SELECT SUM(x.recoverableamount) FROM genericinventorycosts x WHERE x.parentcostid = p_costid AND x.status = 'Approved'), 0);
    END IF;
    SELECT COALESCE(SUM(CASE WHEN entrytype = 'InputTax' THEN debitamount END), 0),
           COALESCE(SUM(CASE WHEN entrytype = 'InputTaxCredit' THEN debitamount END), 0)
    INTO v_curtax, v_currec
    FROM generictaxledger WHERE farmid = c.farmid AND sourcetype = 'InventoryCost' AND sourceid = p_costid AND status = 'Active';
    IF v_curtax = v_tax AND v_currec = v_rec THEN RETURN; END IF;
    SELECT COALESCE(SUM(u.amountutilized), 0) INTO v_used
    FROM generictaxcreditutilizations u
    WHERE u.farmid = c.farmid AND u.sourcetype = 'InventoryCost' AND u.sourceid = p_costid AND u.status <> 'Reversed';
    IF v_used > v_rec + 0.004 THEN
        RAISE EXCEPTION 'TaxCreditUsed: % of the tax claim-back on % is already used on a tax return, so the tax on it cannot go below that.',
            to_char(v_used, 'FM999,999,999,990.00'), c.costnumber USING ERRCODE = 'P0001';
    END IF;
    UPDATE generictaxledger SET status = 'Reversed' WHERE farmid = c.farmid AND sourcetype = 'InventoryCost' AND sourceid = p_costid AND status = 'Active';
    v_label := c.costnumber || ' ' || COALESCE((SELECT name FROM genericinventorycostcategories WHERE categoryid = c.categoryid), 'Additional cost')
               || CASE WHEN v_tax <> c.taxamount THEN ' (after supplier credits)' ELSE '' END;
    IF v_tax > 0 THEN
        INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, debitamount, creditamount, taxrate, description, createdby)
        VALUES (c.farmid, c.costdate, 'InputTax', 'InventoryCost', p_costid, v_tax, 0, c.taxrate, 'Tax on ' || v_label, p_by);
    END IF;
    IF v_rec > 0 THEN
        INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, debitamount, creditamount, taxrate, description, createdby)
        VALUES (c.farmid, c.costdate, 'InputTaxCredit', 'InventoryCost', p_costid, v_rec, 0, c.taxrate, 'Recoverable tax on ' || v_label, p_by);
    END IF;
END $f$;

-- 720: approve writes tax through the one sync
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_approve(p_farmid text, p_costid integer, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    c       genericinventorycosts%ROWTYPE;
    ln      genericinventorycostlines%ROWTYPE;
    v_ev    integer;
    v_res   jsonb;
    v_label text;
    v_cn    text;
    v_tax   boolean;
    v_splits jsonb;
    v_e     genericexpenses%ROWTYPE;
    v_rid   integer;
BEGIN
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
    IF c.status = 'Approved' THEN RETURN public.spgenericinventorycost_get(p_farmid, p_costid); END IF;   -- a retry: nothing again
    IF c.status <> 'Draft' THEN RAISE EXCEPTION 'NotDraft: This cost is %.', lower(c.status) USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngeneric_assertopen(p_farmid, c.costdate, 'This inventory cost');
    IF c.kind = 'Cost' THEN
        PERFORM public.fngenericlandedcost_check(p_farmid,
            jsonb_build_object('costDate', c.costdate, 'categoryId', c.categoryid, 'supplierId', c.supplierid, 'amount', c.netamount + c.taxamount,
                               'taxAmount', c.taxamount, 'taxInclusive', true, 'recoverability', c.recoverability,
                               'recoveryPercent', c.recoverypercent, 'amountPaid', c.paidnow, 'cashAccountId', c.cashaccountid,
                               'sourceKind', c.sourcekind, 'sourceExpenseId', c.sourceexpenseid), p_costid);
    END IF;
    PERFORM public.fngenericlandedcost_lockproducts(p_costid);
    -- the shares are worked out again now, under the lock, from the stock as it is
    IF c.kind = 'Cost' THEN PERFORM public.fngenericlandedcost_writelines(p_costid); PERFORM public.fngenericlandedcost_lockproducts(p_costid); END IF;

    PERFORM pg_advisory_xact_lock(hashtext('generic-inventorycostno:' || p_farmid));
    IF c.costnumber IS NULL THEN
        SELECT CASE c.kind WHEN 'Credit' THEN 'ICN-' ELSE 'IC-' END
               || lpad((COALESCE(MAX(NULLIF(regexp_replace(x.costnumber, '\D', '', 'g'), '')::int), 0) + 1)::text, 5, '0')
        INTO c.costnumber FROM genericinventorycosts x WHERE x.farmid = p_farmid AND x.kind = c.kind AND x.costnumber IS NOT NULL;
    END IF;
    SELECT name INTO v_cn FROM genericinventorycostcategories WHERE categoryid = c.categoryid;
    v_label := c.costnumber || ' ' || COALESCE(v_cn, 'Additional cost') || COALESCE(': ' || c.description, '');

    INSERT INTO genericinventorycostevents (farmid, inventorycostid, eventtype, eventdate, createdby)
    VALUES (p_farmid, p_costid, 'Approve', c.costdate, p_by) RETURNING eventid INTO v_ev;

    FOR ln IN SELECT * FROM genericinventorycostlines WHERE inventorycostid = p_costid ORDER BY linenumber LOOP
        v_res := public.fngenericlandedcost_apply(ln.lineid, ln.amount, v_ev);
        UPDATE genericinventorycostlines SET populationqty = (v_res->>'population')::numeric, onhandqty = (v_res->>'onHand')::numeric,
               disposedqty = (v_res->>'disposed')::numeric, deferredamount = (v_res->>'deferred')::numeric,
               recognizedamount = (v_res->>'recognized')::numeric, onhandexpensed = (v_res->>'immediate')::numeric
        WHERE lineid = ln.lineid;
    END LOOP;
    PERFORM public.fngenericlandedcost_assert(v_ev);
    UPDATE genericinventorycosts SET status = 'Approved', costnumber = c.costnumber, approvedby = p_by,
           approvedat = (now() AT TIME ZONE 'utc'), approveeventid = v_ev, updatedat = (now() AT TIME ZONE 'utc')
    WHERE inventorycostid = p_costid;
    PERFORM public.spgenericlandedcost_syncevent(v_ev, p_by);

    IF c.kind = 'Cost' AND c.sourcekind = 'New' THEN
        -- the supplier is owed the whole invoice; what was paid now is a normal supplier payment
        PERFORM public.fngenericsupplier_ledgermove(p_farmid, c.supplierid, c.totalamount, 'InventoryCost', v_label, p_by);
        IF c.paidnow > 0 THEN
            PERFORM public.spgenericsupplierpayment_record(
                p_farmid, c.supplierid, c.paidnow,
                jsonb_build_array(jsonb_build_object('documenttype', 'InventoryCost', 'documentid', p_costid, 'amount', c.paidnow)),
                COALESCE(NULLIF(c.paymentmethod, ''), 'Cash'), c.costdate::timestamp, c.cashaccountid, c.reference,
                v_label || ' (paid with the cost)', 'InventoryCostEntry', p_by);
        END IF;
        -- tax: the same ledger rows a purchase writes (720: kept in step with credits)
        PERFORM public.fngenericlandedcost_synctax(p_costid, p_by);
    ELSIF c.kind = 'Cost' AND c.sourcekind = 'ExistingExpense' THEN
        -- the expense is already on the P&L as a running cost: move this much of it
        -- out, on the cost's own date (the old month is not rewritten)
        SELECT * INTO v_e FROM genericexpenses WHERE genericexpenseid = c.sourceexpenseid;
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, notes,
                                     createdby, approvedby, approvedat, sourcetype, sourceid, amountpaid, genericsupplierid, correctsexpenseid)
        VALUES (p_farmid, c.costdate, v_e.genericexpensecategoryid,
                left('Moved into stock: ' || COALESCE(NULLIF(btrim(v_e.description), ''), 'Expense #' || v_e.genericexpenseid) || ' (' || c.costnumber || ')', 500),
                -c.capitalamount, 'NonCash', 'Approved',
                'Non-cash: this part of expense #' || v_e.genericexpenseid || ' is an inventory cost (' || c.costnumber || ').',
                p_by, p_by, (now() AT TIME ZONE 'utc'), 'GenericLandedReclass', v_ev, -c.capitalamount, v_e.genericsupplierid, v_e.genericexpenseid)
        RETURNING genericexpenseid INTO v_rid;
        SELECT jsonb_agg(jsonb_build_object('projectId', a.genericprojectid, 'share', a.share, 'costClass', a.costclass)) INTO v_splits
        FROM genericprojectallocations a WHERE a.farmid = p_farmid AND a.sourcetype = 'Expense' AND a.sourceid = v_e.genericexpenseid AND a.status = 'Active';
        IF v_splits IS NOT NULL THEN
            PERFORM public.spgenericproject_attach(p_farmid, 'Expense', v_rid, jsonb_build_object('splits', v_splits), p_by);
        END IF;
    END IF;
    RETURN public.spgenericinventorycost_get(p_farmid, p_costid);
END $function$;

-- 720: a reversed credit restores the tax on its cost
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_reverse(p_farmid text, p_costid integer, p_input jsonb, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    c        genericinventorycosts%ROWTYPE;
    ln       genericinventorycostlines%ROWTYPE;
    v_reason text := NULLIF(btrim(COALESCE(p_input->>'reason', '')), '');
    v_date   date := COALESCE(NULLIF(p_input->>'date', '')::date, public.fncompany_businessdate(p_farmid), (now() AT TIME ZONE 'utc')::date);
    v_mode   text := COALESCE(NULLIF(p_input->>'handling', ''), 'KeepAsCredit');
    v_acct   integer := NULLIF(p_input->>'refundAccountId', '')::int;
    v_ev     integer;
    v_label  text;
    a        record;
    v_amt    numeric;
    v_owed   numeric;
    v_e      genericexpenses%ROWTYPE;
    v_pay    integer;
BEGIN
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Reason: Say why this cost is being reversed.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
    IF c.status = 'Reversed' THEN RETURN public.spgenericinventorycost_get(p_farmid, p_costid); END IF;
    IF c.status <> 'Approved' THEN RAISE EXCEPTION 'NotApproved: Only an approved cost can be reversed. A draft can simply be deleted.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericinventorycosts x WHERE x.parentcostid = p_costid AND x.status = 'Approved') THEN
        RAISE EXCEPTION 'HasCredits: Reverse the supplier credit(s) on % first: %.', c.costnumber,
            (SELECT string_agg(x.costnumber, ', ') FROM genericinventorycosts x WHERE x.parentcostid = p_costid AND x.status = 'Approved')
            USING ERRCODE = 'P0001';
    END IF;
    IF v_mode NOT IN ('KeepAsCredit', 'Refund') THEN RAISE EXCEPTION 'Handling: Choose credit or refund.' USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngeneric_assertopen(p_farmid, v_date, 'This reversal');
    PERFORM public.fngenericlandedcost_lockproducts(p_costid);
    v_label := c.costnumber || ' reversed';

    INSERT INTO genericinventorycostevents (farmid, inventorycostid, eventtype, eventdate, createdby)
    VALUES (p_farmid, p_costid, 'Reverse', v_date, p_by) RETURNING eventid INTO v_ev;
    FOR ln IN SELECT * FROM genericinventorycostlines WHERE inventorycostid = p_costid ORDER BY linenumber LOOP
        PERFORM public.fngenericlandedcost_apply(ln.lineid, -ln.amount, v_ev);
    END LOOP;
    PERFORM public.fngenericlandedcost_assert(v_ev);
    PERFORM public.spgenericlandedcost_syncevent(v_ev, p_by);

    IF c.kind = 'Cost' AND c.sourcekind = 'New' THEN
        -- payments on it become supplier credit (or come back as a refund); nothing is owed any more
        FOR a IN SELECT sa.allocationid, sa.paymentid, sa.amountapplied FROM supplierpaymentallocation sa
                 WHERE sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'InventoryCost'
                   AND sa.documentid = p_costid AND sa.status = 'Posted' LOOP
            v_amt := public.fngenericpurchase_releaseallocation(p_farmid, a.allocationid, v_label || ': ' || v_reason, p_by);
            IF v_mode = 'Refund' AND v_amt > 0 THEN
                IF v_acct IS NULL THEN RAISE EXCEPTION 'RefundAccount: Choose the account the refund came into.' USING ERRCODE = 'P0001'; END IF;
                PERFORM public.spgenericsupplierrefund_record(p_farmid, a.paymentid, v_amt, v_acct, 'Cash', v_date, v_label || ': ' || v_reason, p_by);
            END IF;
        END LOOP;
        PERFORM public.fngenericsupplier_ledgermove(p_farmid, c.supplierid, -c.totalamount, 'InventoryCostReversal',
                                                   c.costnumber || ' reversed: ' || v_reason, p_by);
        UPDATE generictaxledger SET status = 'Reversed' WHERE farmid = p_farmid AND sourcetype = 'InventoryCost' AND sourceid = p_costid;
    ELSIF c.kind = 'Cost' AND c.sourcekind = 'ExistingExpense' THEN
        SELECT * INTO v_e FROM genericexpenses WHERE farmid = p_farmid AND sourcetype = 'GenericLandedReclass' AND sourceid = c.approveeventid AND NOT isdeleted;
        IF v_e.genericexpenseid IS NOT NULL THEN
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, notes,
                                         createdby, approvedby, approvedat, sourcetype, sourceid, amountpaid, genericsupplierid, correctsexpenseid)
            VALUES (p_farmid, v_date, v_e.genericexpensecategoryid, left('Back to a running cost: ' || v_e.description, 500), -v_e.amount, 'NonCash', 'Approved',
                    'Non-cash: ' || c.costnumber || ' was reversed.', p_by, p_by, (now() AT TIME ZONE 'utc'), 'GenericLandedReclass', v_ev, -v_e.amount,
                    v_e.genericsupplierid, v_e.correctsexpenseid);
        END IF;
    ELSIF c.kind = 'Credit' THEN
        -- undo the credit: take back what it paid off, then cancel it
        SELECT creditpaymentid INTO v_pay FROM genericinventorycosts WHERE inventorycostid = p_costid;
        IF c.refundid IS NOT NULL THEN
            PERFORM public.spgenericsupplierrefund_reverse(p_farmid, c.refundid, v_label || ': ' || v_reason, p_by);
        END IF;
        IF v_pay IS NOT NULL THEN
            -- what the credit paid off is owed again
            FOR a IN SELECT sa.allocationid FROM supplierpaymentallocation sa
                     WHERE sa.farmid = p_farmid AND sa.paymentid = v_pay AND sa.status = 'Posted' LOOP
                PERFORM public.fngenericpurchase_releaseallocation(p_farmid, a.allocationid, v_label || ': ' || v_reason, p_by);
            END LOOP;
            PERFORM public.spgenericsuppliercredit_reverse(p_farmid, v_pay, v_label || ': ' || v_reason, p_by);
        END IF;
    END IF;
    UPDATE genericinventorycosts SET status = 'Reversed', reversedby = p_by, reversedat = (now() AT TIME ZONE 'utc'), reversaldate = v_date,
           reversalreason = v_reason, reverseeventid = v_ev, credithandling = CASE WHEN c.kind = 'Cost' THEN v_mode ELSE credithandling END,
           refundaccountid = CASE WHEN c.kind = 'Cost' AND v_mode = 'Refund' THEN v_acct ELSE refundaccountid END,
           updatedat = (now() AT TIME ZONE 'utc')
    WHERE inventorycostid = p_costid;
    -- 720: reversing a credit gives the tax claim-back on its cost back
    IF c.kind = 'Credit' THEN PERFORM public.fngenericlandedcost_synctax(c.parentcostid, p_by); END IF;
    RETURN public.spgenericinventorycost_get(p_farmid, p_costid);
END $function$;

-- 720: a supplier credit can carry tax
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_credit(p_farmid text, p_costid integer, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    pc       genericinventorycosts%ROWTYPE;
    v_amt    numeric := round(COALESCE(NULLIF(p_input->>'amount', '')::numeric, 0), 2);        -- before tax
    v_tax    numeric := round(COALESCE(NULLIF(p_input->>'taxAmount', '')::numeric, 0), 2);
    v_rec    numeric;
    v_cap    numeric;
    v_tot    numeric;
    v_freetax numeric;
    v_date   date := COALESCE(NULLIF(p_input->>'date', '')::date, public.fncompany_businessdate(p_farmid), (now() AT TIME ZONE 'utc')::date);
    v_reason text := NULLIF(btrim(COALESCE(p_input->>'reason', '')), '');
    v_mode   text := COALESCE(NULLIF(p_input->>'handling', ''), 'KeepAsCredit');
    v_acct   integer := NULLIF(p_input->>'refundAccountId', '')::int;
    v_key    text := NULLIF(btrim(COALESCE(p_input->>'requestKey', '')), '');
    v_free   numeric;
    v_owed   numeric;
    v_off    numeric;
    v_id     integer;
    v_pay    integer;
    v_ref    integer;
    v_n      integer;
    v_i      integer := 0;
    v_done   numeric := 0;
    v_share  numeric;
    ln       genericinventorycostlines%ROWTYPE;
    v_prev   jsonb;
BEGIN
    SELECT * INTO pc FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR pc.kind <> 'Cost' OR pc.status <> 'Approved' THEN
        RAISE EXCEPTION 'NotApproved: A credit can only be given on an approved inventory cost.' USING ERRCODE = 'P0001';
    END IF;
    IF pc.sourcekind <> 'New' THEN
        RAISE EXCEPTION 'CreditSource: This cost came from an existing expense; correct that expense instead.' USING ERRCODE = 'P0001';
    END IF;
    IF v_key IS NOT NULL THEN
        SELECT inventorycostid INTO v_id FROM genericinventorycosts WHERE farmid = p_farmid AND requestkey = v_key;
        IF v_id IS NOT NULL THEN RETURN public.spgenericinventorycost_get(p_farmid, v_id); END IF;
    END IF;
    v_free := pc.capitalamount - COALESCE((SELECT SUM(x.capitalamount) FROM genericinventorycosts x
                                           WHERE x.parentcostid = p_costid AND x.status = 'Approved'), 0);
    v_freetax := pc.taxamount - COALESCE((SELECT SUM(x.taxamount) FROM genericinventorycosts x
                                          WHERE x.parentcostid = p_costid AND x.status = 'Approved'), 0);
    IF v_tax < 0 OR v_tax > v_freetax + 0.004 THEN
        RAISE EXCEPTION 'CreditTax: The tax on the credit must be between 0 and % (the tax left on the invoice).',
            to_char(GREATEST(v_freetax, 0), 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    -- the tax credited splits like the invoice's tax: the claimable part comes
    -- off the claim-back, the rest off the stock cost
    v_rec := CASE WHEN pc.taxamount > 0 THEN round(v_tax * pc.recoverableamount / pc.taxamount, 2) ELSE 0 END;
    v_cap := v_amt + (v_tax - v_rec);
    v_tot := v_amt + v_tax;
    IF v_amt < 0 OR v_cap <= 0 OR v_cap > v_free + 0.004 THEN
        RAISE EXCEPTION 'CreditAmount: The credit must be more than 0 and at most % (what is left of the cost).', to_char(v_free, 'FM999,999,999,990.00')
            USING ERRCODE = 'P0001';
    END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Reason: Say what the credit is for.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode = 'Refund' AND v_acct IS NULL THEN RAISE EXCEPTION 'RefundAccount: Choose the account the refund came into.' USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngeneric_assertopen(p_farmid, v_date, 'This credit');
    v_owed := GREATEST(pc.totalamount - pc.amountpaid, 0);
    v_off  := LEAST(v_tot, v_owed);

    IF p_preview THEN
        SELECT jsonb_agg(jsonb_build_object('label', l.targetlabel, 'amount', -round(v_cap * l.amount / NULLIF(pc.capitalamount, 0), 2),
                                            'deferredNow', (SELECT COALESCE(SUM(x.amount), 0) FROM public.fngenericlandedcost_plan(l.genericcostlayerid,
                                                             -round(v_cap * l.amount / NULLIF(pc.capitalamount, 0), 2)) x WHERE x.kind = 'OnHand' AND x.isdeferred),
                                            'recognizedNow', (SELECT COALESCE(SUM(x.amount), 0) FROM public.fngenericlandedcost_plan(l.genericcostlayerid,
                                                             -round(v_cap * l.amount / NULLIF(pc.capitalamount, 0), 2)) x WHERE x.kind = 'Disposed' OR x.class = 'Immediate'))
                         ORDER BY l.linenumber)
        INTO v_prev FROM genericinventorycostlines l WHERE l.inventorycostid = p_costid;
        RETURN jsonb_build_object('amount', v_tot, 'net', v_amt, 'tax', v_tax, 'taxRecoverable', v_rec, 'stockCost', v_cap,
                                  'offOwed', v_off, 'credit', CASE WHEN v_mode = 'KeepAsCredit' THEN v_tot - v_off ELSE 0 END,
                                  'refund', CASE WHEN v_mode = 'Refund' THEN v_tot - v_off ELSE 0 END, 'lines', v_prev, 'free', v_free,
                                  'freeTax', v_freetax);
    END IF;

    INSERT INTO genericinventorycosts (farmid, kind, parentcostid, costdate, categoryid, supplierid, reference, description, netamount,
                                       taxamount, taxrate, recoverability, recoverableamount, nonrecoverableamount,
                                       capitalamount, totalamount, allocationmethod, status, notes, requestkey, createdby, credithandling,
                                       refundaccountid, targets, sourcekind)
    VALUES (p_farmid, 'Credit', p_costid, v_date, pc.categoryid, pc.supplierid, NULLIF(btrim(COALESCE(p_input->>'reference', '')), ''),
            v_reason, v_amt, v_tax, pc.taxrate, CASE WHEN v_tax > 0 THEN pc.recoverability ELSE 'NoTax' END, v_rec, v_tax - v_rec,
            v_cap, v_tot, 'ManualAmount', 'Draft', NULL, v_key, p_by, v_mode, v_acct, pc.targets, 'New')
    RETURNING inventorycostid INTO v_id;
    SELECT COUNT(*) INTO v_n FROM genericinventorycostlines WHERE inventorycostid = p_costid;
    FOR ln IN SELECT * FROM genericinventorycostlines WHERE inventorycostid = p_costid ORDER BY linenumber LOOP
        v_i := v_i + 1;
        v_share := CASE WHEN v_i = v_n THEN v_cap - v_done ELSE round(v_cap * ln.amount / NULLIF(pc.capitalamount, 0), 2) END;
        v_done := v_done + v_share;
        INSERT INTO genericinventorycostlines (inventorycostid, farmid, linenumber, targetgroup, targettype, targetlabel, genericcostlayerid,
                                               genericproductid, genericbatchid, genericunitid, genericpurchaseid, genericpurchaseitemid,
                                               basisvalue, manualamount, sharepercent, amount)
        VALUES (v_id, p_farmid, ln.linenumber, ln.targetgroup, ln.targettype, ln.targetlabel, ln.genericcostlayerid, ln.genericproductid,
                ln.genericbatchid, ln.genericunitid, ln.genericpurchaseid, ln.genericpurchaseitemid, ln.basisvalue, -v_share, ln.sharepercent, -v_share);
    END LOOP;
    PERFORM public.spgenericinventorycost_approve(p_farmid, v_id, p_by);

    -- money
    v_pay := public.spgenericsuppliercredit_createmanual(p_farmid, pc.supplierid, 'SupplierCreditNote', v_tot, v_date::timestamp,
                                                         NULLIF(btrim(COALESCE(p_input->>'reference', '')), ''),
                                                         'Credit on ' || pc.costnumber || ': ' || v_reason, p_by);
    IF v_off > 0 THEN
        PERFORM public.spgenericsuppliercredit_apply(p_farmid, v_pay, 'InventoryCost', p_costid, v_off, p_by);
    END IF;
    IF v_mode = 'Refund' AND v_tot - v_off > 0 THEN
        v_ref := public.spgenericsupplierrefund_record(p_farmid, v_pay, v_tot - v_off, v_acct, 'Cash', v_date,
                                                       'Refund of credit on ' || pc.costnumber || ': ' || v_reason, p_by);
    END IF;
    UPDATE genericinventorycosts SET creditpaymentid = v_pay, refundid = v_ref, amountpaid = v_tot WHERE inventorycostid = v_id;
    PERFORM public.fngenericlandedcost_synctax(p_costid, p_by);   -- 720: the claim-back goes down with the credit's tax
    RETURN public.spgenericinventorycost_get(p_farmid, v_id);
END $function$;


-- ─── 2. related expenses (profitability only) ─────────────────────────────
CREATE TABLE IF NOT EXISTS genericexpenseinventorylinks (
    linkid        serial PRIMARY KEY,
    farmid        text NOT NULL,
    expenseid     integer NOT NULL,
    productid     integer NOT NULL,
    batchid       integer,
    unitid        integer,
    share         numeric(7,4) NOT NULL DEFAULT 100 CHECK (share > 0 AND share <= 100),
    note          text,
    createdby     text,
    createdat     timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericexpenseinventorylinks_expense ON genericexpenseinventorylinks (farmid, expenseid);
CREATE INDEX IF NOT EXISTS ix_genericexpenseinventorylinks_product ON genericexpenseinventorylinks (farmid, productid);

CREATE OR REPLACE FUNCTION public.spgenericexpense_inventorylinks_get(p_farmid text, p_expenseid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'linkId', k.linkid, 'productId', k.productid, 'product', p.productname, 'batchId', k.batchid,
        'batch', COALESCE(b.lotnumber, b.internalref), 'unitId', k.unitid, 'identifier', u.identifiervalue,
        'share', k.share, 'amount', round(e.amount * k.share / 100, 2), 'note', k.note) ORDER BY k.linkid), '[]'::jsonb)
    FROM genericexpenseinventorylinks k
    JOIN genericexpenses e ON e.genericexpenseid = k.expenseid
    JOIN genericproducts p ON p.genericproductid = k.productid
    LEFT JOIN genericinventorybatches b ON b.genericinventorybatchid = k.batchid
    LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = k.unitid
    WHERE k.farmid = p_farmid AND k.expenseid = p_expenseid;
$f$;

-- replaces the expense's links. Nothing is posted: the expense stays exactly
-- where it is on the P&L; the links only say which stock it related to.
CREATE OR REPLACE FUNCTION public.spgenericexpense_inventorylinks_set(p_farmid text, p_expenseid integer, p_links jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    e     genericexpenses%ROWTYPE;
    x     jsonb;
    v_tot numeric := 0;
BEGIN
    SELECT * INTO e FROM genericexpenses WHERE genericexpenseid = p_expenseid AND farmid = p_farmid;
    IF NOT FOUND OR e.isdeleted OR e.sourcetype IS NOT NULL THEN
        RAISE EXCEPTION 'LinkExpense: Only an expense you recorded yourself can be linked to stock.' USING ERRCODE = 'P0001';
    END IF;
    FOR x IN SELECT value FROM jsonb_array_elements(COALESCE(p_links, '[]'::jsonb)) LOOP
        IF NOT EXISTS (SELECT 1 FROM genericproducts p WHERE p.genericproductid = NULLIF(x->>'productId', '')::int AND p.farmid = p_farmid) THEN
            RAISE EXCEPTION 'LinkProduct: Choose the item this expense related to.' USING ERRCODE = 'P0001';
        END IF;
        IF NULLIF(x->>'batchId', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericinventorybatches b
             WHERE b.genericinventorybatchid = (x->>'batchId')::int AND b.genericproductid = (x->>'productId')::int) THEN
            RAISE EXCEPTION 'LinkBatch: That batch is not one of this item''s batches.' USING ERRCODE = 'P0001';
        END IF;
        IF NULLIF(x->>'unitId', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericinventoryunits u
             WHERE u.genericinventoryunitid = (x->>'unitId')::int AND u.genericproductid = (x->>'productId')::int) THEN
            RAISE EXCEPTION 'LinkUnit: That item is not one of this product''s items.' USING ERRCODE = 'P0001';
        END IF;
        v_tot := v_tot + COALESCE(NULLIF(x->>'share', '')::numeric, 100);
    END LOOP;
    IF v_tot > 100.0001 THEN
        RAISE EXCEPTION 'LinkShare: The shares add up to %%%. They can be at most 100%%.', trim(to_char(v_tot, 'FM990.##')) USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM genericexpenseinventorylinks WHERE farmid = p_farmid AND expenseid = p_expenseid;
    INSERT INTO genericexpenseinventorylinks (farmid, expenseid, productid, batchid, unitid, share, note, createdby)
    SELECT p_farmid, p_expenseid, (v->>'productId')::int, NULLIF(v->>'batchId', '')::int, NULLIF(v->>'unitId', '')::int,
           COALESCE(NULLIF(v->>'share', '')::numeric, 100), NULLIF(btrim(COALESCE(v->>'note', '')), ''), p_by
    FROM jsonb_array_elements(COALESCE(p_links, '[]'::jsonb)) v;
    RETURN public.spgenericexpense_inventorylinks_get(p_farmid, p_expenseid);
END $f$;

-- what was spent in relation to a product, a batch or one item, beyond its stock cost
CREATE OR REPLACE FUNCTION public.spgenericinventory_relatedexpenses(p_farmid text, p_productid integer, p_batchid integer DEFAULT NULL, p_unitid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH r AS (
        SELECT k.*, e.expensedate, e.description, e.amount AS expenseamount, round(e.amount * k.share / 100, 2) AS amount,
               c.name AS categoryname
        FROM genericexpenseinventorylinks k
        JOIN genericexpenses e ON e.genericexpenseid = k.expenseid AND NOT e.isdeleted AND e.status = 'Approved' AND e.expensereversalid IS NULL
        LEFT JOIN genericexpensecategories c ON c.genericexpensecategoryid = e.genericexpensecategoryid
        WHERE k.farmid = p_farmid AND k.productid = p_productid
          AND (p_unitid IS NULL OR k.unitid = p_unitid)
          AND (p_batchid IS NULL OR k.batchid = p_batchid)
    )
    SELECT jsonb_build_object(
        'total', COALESCE((SELECT SUM(amount) FROM r), 0),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object('expenseId', expenseid, 'date', expensedate, 'description', description,
                                                              'category', categoryname, 'amount', amount, 'share', share)
                                           ORDER BY expensedate DESC, expenseid DESC) FROM r), '[]'::jsonb));
$f$;

-- ─── 3. report reads ──────────────────────────────────────────────────────
-- one row per line of every recorded cost or credit dated in the period
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_reportlines(p_farmid text, p_from date, p_to date)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'costId', c.inventorycostid, 'number', c.costnumber, 'kind', c.kind, 'parentNumber', pc.costnumber,
        'costDate', c.costdate, 'categoryId', c.categoryid, 'category', cat.name,
        'supplierId', c.supplierid, 'supplier', s.suppliername, 'sourceKind', c.sourcekind,
        'productId', l.genericproductid, 'product', p.productname, 'label', l.targetlabel, 'targetType', l.targettype,
        'amount', l.amount, 'remainingDeferred', CASE WHEN c.status = 'Approved' THEN ls.remainingdeferred ELSE 0 END,
        'recognized', CASE WHEN c.status = 'Approved' THEN l.amount - ls.remainingdeferred ELSE 0 END,
        'recognizedAtRecording', COALESCE(l.recognizedamount, 0) + COALESCE(l.onhandexpensed, 0),
        'status', c.status, 'state', st.status,
        'costTotal', c.totalamount, 'costTax', c.taxamount, 'costRecoverable', c.recoverableamount,
        'costOwed', CASE WHEN c.kind = 'Cost' AND c.sourcekind = 'New' AND c.status = 'Approved' THEN GREATEST(c.totalamount - c.amountpaid, 0) ELSE 0 END)
        ORDER BY c.costdate, c.inventorycostid, l.linenumber), '[]'::jsonb)
    FROM genericinventorycosts c
    JOIN genericinventorycostlines l ON l.inventorycostid = c.inventorycostid
    JOIN genericproducts p ON p.genericproductid = l.genericproductid
    LEFT JOIN genericinventorycosts pc ON pc.inventorycostid = c.parentcostid
    LEFT JOIN genericinventorycostcategories cat ON cat.categoryid = c.categoryid
    LEFT JOIN genericsuppliers s ON s.genericsupplierid = c.supplierid
    CROSS JOIN LATERAL public.fngenericlandedcost_linestate(l.lineid) ls
    CROSS JOIN LATERAL public.fngenericlandedcost_coststate(c.inventorycostid) st
    WHERE c.farmid = p_farmid AND c.status IN ('Approved', 'Reversed')
      AND (p_from IS NULL OR c.costdate >= p_from) AND (p_to IS NULL OR c.costdate <= p_to);
$f$;
