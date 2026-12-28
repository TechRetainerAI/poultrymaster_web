-- 751 (winchester): what the "+ Add new" boxes of the software company pages need, and two money links.
--
--   1. Add one word to a list from the settings (ticket types, industries, how customers find you) without
--      going through the settings page. A company that has not set up its support desk still sees
--      "Set up your support desk first": the row then carries the date 'epoch' until the settings are saved.
--   2. Connect one's own login to a person on the Staff page, so hours can be written. The Employees page only
--      connects staff logins, so an owner had no way to do it.
--   3. A change request's deposit is used on its bill also when the customer owes an older bill.
--   4. Financial Activity shows wages as an expense, as Profit & Loss has done since 486.
--
-- 742 rewords our functions from 735-739. If those are ever run again: 742, then this file.

-- 1 ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved', EXISTS (SELECT 1 FROM genericsoftwaresettings x WHERE x.farmid = p_farmid AND x.updatedat > 'epoch'),
        'ticketPrefix', s.ticketprefix, 'workDays', to_jsonb(s.workdays),
        'workStart', to_char(s.workstart, 'HH24:MI'), 'workEnd', to_char(s.workend, 'HH24:MI'),
        'targets', s.targets, 'ticketTypes', s.tickettypes, 'industries', s.industries, 'leadSources', s.leadsources,
        'warnDays', s.warndays, 'overdueWatchDays', s.overduewatchdays, 'overdueRiskDays', s.overdueriskdays, 'noContactDays', s.nocontactdays)
    FROM fngenericsoftware_settings(p_farmid) s;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_option_add(p_farmid TEXT, p_list TEXT, p_name TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    s      genericsoftwaresettings;
    v_name TEXT := btrim(regexp_replace(COALESCE(p_name, ''), '\s+', ' ', 'g'));
    v_old  JSONB;
BEGIN
    IF v_name = '' THEN RAISE EXCEPTION 'Write a name.' USING ERRCODE = 'P0001'; END IF;
    IF length(v_name) > 60 THEN RAISE EXCEPTION 'Use at most 60 letters.' USING ERRCODE = 'P0001'; END IF;
    IF p_list IS NULL OR p_list NOT IN ('ticketTypes', 'industries', 'leadSources') THEN RAISE EXCEPTION 'That list cannot be added to.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-settings:' || p_farmid));
    IF NOT EXISTS (SELECT 1 FROM genericsoftwaresettings x WHERE x.farmid = p_farmid) THEN
        s := fngenericsoftware_settings(p_farmid);
        s.updatedat := 'epoch';   -- not set up yet
        INSERT INTO genericsoftwaresettings SELECT (s).*;
    END IF;
    SELECT CASE p_list WHEN 'ticketTypes' THEN x.tickettypes WHEN 'industries' THEN x.industries ELSE x.leadsources END INTO v_old FROM genericsoftwaresettings x WHERE x.farmid = p_farmid;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_old) o WHERE lower(o) = lower(v_name)) THEN RAISE EXCEPTION '"%" is already in the list.', v_name USING ERRCODE = 'P0001'; END IF;
    v_old := fngenericsoftware_cleanlist(v_old || to_jsonb(v_name), 'This list');
    UPDATE genericsoftwaresettings x SET
        tickettypes = CASE WHEN p_list = 'ticketTypes' THEN v_old ELSE x.tickettypes END,
        industries  = CASE WHEN p_list = 'industries'  THEN v_old ELSE x.industries  END,
        leadsources = CASE WHEN p_list = 'leadSources' THEN v_old ELSE x.leadsources END,
        updatedby = p_by
    WHERE x.farmid = p_farmid;
END;
$$;

-- 2 ---------------------------------------------------------------------------
-- p_staffid: a person already on the Staff page. Empty: a new person with the names in p_data.
CREATE OR REPLACE FUNCTION spgenericsoftware_time_me(p_farmid TEXT, p_userid TEXT, p_staffid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id    INT := p_staffid;
    v_first TEXT := fngenericsoftware_txt(p_data, 'firstName');
    v_last  TEXT := fngenericsoftware_txt(p_data, 'lastName');
    v_old   TEXT;
BEGIN
    IF NULLIF(btrim(p_userid), '') IS NULL THEN RAISE EXCEPTION 'Sign in again first.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-me:' || p_farmid));
    IF fngenericsoftware_me(p_farmid, p_userid) IS NOT NULL THEN RAISE EXCEPTION 'Your login is already connected to a person on the Staff page.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        IF v_first IS NULL OR v_last IS NULL THEN RAISE EXCEPTION 'Write your first and last name.' USING ERRCODE = 'P0001'; END IF;
        v_id := spgenericstaff_insert(p_farmid => p_farmid, p_firstname => v_first, p_lastname => v_last, p_phonenumber => fngenericsoftware_txt(p_data, 'phone'));
    ELSE
        SELECT COALESCE(st.userid, '') INTO v_old FROM genericstaff st WHERE st.genericstaffid = v_id AND st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE FOR UPDATE;
        IF v_old IS NULL THEN RAISE EXCEPTION 'That person was not found on the Staff page.' USING ERRCODE = 'P0001'; END IF;
        IF v_old <> '' THEN RAISE EXCEPTION 'That person is connected to another login.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericstaff SET userid = p_userid WHERE genericstaffid = v_id AND farmid = p_farmid;
    RETURN v_id;
END;
$$;

-- 3 ---------------------------------------------------------------------------
-- As in 737/742, plus v_rest. The customer's credit only counts below zero, so with an older bill open the
-- approval used nothing and the deposit stayed loose. What it leaves is put on the bill as an ordinary payment.
CREATE OR REPLACE FUNCTION spgenericsoftware_change_bill(p_farmid TEXT, p_id INT, p_by TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    c        genericsoftwarechanges := fngenericsoftware_lockchange(p_farmid, p_id);
    v_date   DATE := fncompany_businessdate(p_farmid);
    v_tax    NUMERIC := round(COALESCE(c.price, 0) * c.taxpercent / 100, 2);
    v_total  NUMERIC := COALESCE(c.price, 0) + round(COALESCE(c.price, 0) * c.taxpercent / 100, 2);
    v_service INT;
    v_before NUMERIC;
    v_after  NUMERIC;
    v_credit NUMERIC := 0;
    v_rest   NUMERIC;
    v_take   NUMERIC;
    v_open   NUMERIC;
    v_sale   INT;
    k        RECORD;
BEGIN
    IF c.stage <> 'Delivered' THEN RAISE EXCEPTION 'Only delivered work can be billed.' USING ERRCODE = 'P0001'; END IF;
    IF v_total > 0 THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-service:' || p_farmid));
        SELECT v.genericserviceid INTO v_service FROM genericservices v WHERE v.farmid = p_farmid AND NOT v.isdeleted AND lower(v.servicename) = 'software change request' ORDER BY v.genericserviceid LIMIT 1;
        IF v_service IS NULL THEN
            INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit) VALUES (p_farmid, 'Software change request', 0, TRUE, FALSE, 'Paid extra work (added by the change requests)', 'Per Job') RETURNING genericserviceid INTO v_service;
        END IF;
        SELECT COALESCE(x.currentbalance, 0) INTO v_before FROM genericcustomers x WHERE x.genericcustomerid = c.genericcustomerid AND x.farmid = p_farmid FOR UPDATE;
        v_credit := LEAST(fngenericsoftware_changedeposits(p_id), GREATEST(-v_before, 0), v_total);
        v_rest := LEAST(fngenericsoftware_changedeposits(p_id), v_total) - v_credit;
        v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => v_date::timestamp, p_genericcustomerid => c.genericcustomerid, p_salestype => 'CustomerSale', p_saleschannel => 'Software', p_headerdiscountamount => 0,
            p_taxamount => v_tax, p_amountpaid => 0, p_paymentmethod => 'Credit', p_genericcashaccountid => NULL, p_receiptnumber => c.changenumber || CASE WHEN c.billcount > 0 THEN '-' || (c.billcount + 1) ELSE '' END,
            p_notes => 'Change request ' || c.changenumber || ': ' || c.title, p_createdby => p_by,
            p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericproductid', NULL, 'genericserviceid', v_service, 'description', c.changenumber || ' ' || c.title, 'quantity', 1, 'unitprice', c.price, 'discountamount', 0, 'costamount', NULL, 'notes', c.changenumber, 'unitfactor', 1)),
            p_applycreditamount => v_credit, p_taxinclusive => FALSE);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
        -- The customer now owes the bill less the deposit: balance before + total. The Generic sale approval
        -- counts the credit used twice; correct only what is really off (same as cleaning, 678).
        SELECT x.currentbalance INTO v_after FROM genericcustomers x WHERE x.genericcustomerid = c.genericcustomerid AND x.farmid = p_farmid;
        IF v_after > v_before + v_total THEN
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, c.genericcustomerid, v_date::timestamp, 'AdjustmentCredit', v_sale, 0, v_after - (v_before + v_total), v_before + v_total, 'Deposit on change request ' || c.changenumber || ' already taken off this bill', p_by);
            UPDATE genericcustomers SET currentbalance = v_before + v_total, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcustomerid = c.genericcustomerid AND farmid = p_farmid;
        END IF;
        -- The rest of this request's own deposits, written like any payment put on a bill (488). The customer's
        -- balance already counts that money, so only the bill and the loose credit change.
        FOR k IN SELECT cr."GenericCustomerCreditId" AS id, cr."ReferenceId" AS paymentid, cr."RemainingBalance" AS rem
                 FROM genericcustomercredits cr JOIN genericsoftwarechangepayments y ON y.paymentid = cr."ReferenceId" AND y.farmid = p_farmid AND y.genericsoftwarechangeid = p_id
                 WHERE v_rest > 0 AND cr."FarmId" = p_farmid AND cr."GenericCustomerId" = c.genericcustomerid AND cr."ReferenceType" = 'CustomerPayment' AND cr."Status" = 'Active' AND cr."RemainingBalance" > 0
                 ORDER BY cr."GenericCustomerCreditId" FOR UPDATE OF cr LOOP
            SELECT s.balance INTO v_open FROM genericsales s WHERE s.genericsaleid = v_sale AND s.farmid = p_farmid;
            v_take := LEAST(k.rem, v_rest, v_open);
            EXIT WHEN v_take <= 0;
            UPDATE genericsales SET amountpaid = amountpaid + v_take, balance = balance - v_take, paymentstatus = CASE WHEN balance - v_take <= 0 THEN 'Paid' ELSE 'PartiallyPaid' END, updatedat = (now() AT TIME ZONE 'utc') WHERE genericsaleid = v_sale AND farmid = p_farmid;
            INSERT INTO customerpaymentallocation (farmid, module, paymentid, saleid, amountapplied, salebalancebefore, salebalanceafter, status, createdby, createdat)
            VALUES (p_farmid, 'generic', k.paymentid, v_sale, v_take, v_open, v_open - v_take, 'Posted', p_by, v_date::timestamp);
            UPDATE genericcustomercredits SET "RemainingBalance" = "RemainingBalance" - v_take, "Status" = CASE WHEN "RemainingBalance" - v_take <= 0 THEN 'Used' ELSE "Status" END WHERE "GenericCustomerCreditId" = k.id;
            v_rest := v_rest - v_take;
            v_credit := v_credit + v_take;
        END LOOP;
    END IF;
    UPDATE genericsoftwarechanges SET stage = 'Billed', genericsaleid = v_sale, billcount = billcount + 1, billedtotal = v_total, creditapplied = v_credit, billedon = v_date, updatedat = now() WHERE genericsoftwarechangeid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Change', p_id, 'Billed', CASE WHEN v_total = 0 THEN 'No charge' ELSE trim(to_char(v_total, 'FM999999999990.00')) || CASE WHEN v_credit > 0 THEN ', deposit used ' || trim(to_char(v_credit, 'FM999999999990.00')) ELSE '' END END, p_by);
    RETURN jsonb_build_object('saleId', v_sale, 'total', v_total, 'creditApplied', v_credit);
END;
$$;

-- 4 ---------------------------------------------------------------------------
-- Wages are written as "NonCash" expenses (486), and Financial Activity leaves those out, so it showed the money
-- leaving but no expense. They join the run's own row (same key as its cash line). The rest of the function,
-- which several of us work on, is kept exactly as it is now.
DO $patch$
DECLARE
    v_def  TEXT := pg_get_functiondef('public.fngenericfa_events(text,date,date)'::regprocedure);
    v_mark TEXT := '        -- ---- 523: purchase as a cash-basis expense, merged onto its own cash-out';
    v_arm  TEXT := $arm$        -- ---- 751: wages, on the payroll run's own row -------------------------------
        SELECT 'Payroll:' || e.sourceid, e.expensedate::date, e.createdat::timestamp, 'Payroll', e.sourceid, 'Payroll',
               COALESCE(NULLIF(btrim(e.description), ''), 'Payroll'),
               0, 0, 0, e.amount, NULL::int, FALSE, 2, 'Payroll', NULL::text, e.status
        FROM   genericexpenses e
        WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourcetype = 'GenericPayrollRun' AND e.paymentmethod = 'NonCash'
          AND  COALESCE(e.isdeleted, FALSE) = FALSE AND e.status = 'Approved' AND COALESCE(e.amount, 0) > 0
          AND  e.expensedate::date BETWEEN p_from AND p_to
        UNION ALL
$arm$;
BEGIN
    IF position('GenericPayrollRun' IN v_def) > 0 THEN RETURN; END IF;
    IF (length(v_def) - length(replace(v_def, v_mark, ''))) / length(v_mark) <> 1 THEN RAISE EXCEPTION '751: fngenericfa_events is not the expected shape.'; END IF;
    EXECUTE replace(v_def, v_mark, v_arm || v_mark);
END
$patch$;
