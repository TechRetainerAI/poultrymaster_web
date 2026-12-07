-- 604: livestock Customer Payments -- poultry's "Overpayment (Money Left
-- Over)" (poultry 384). Money received beyond the open sales can be kept as
-- customer credit (as before) or recorded as a "Payment for an Earlier Sale":
-- a sale made before the farm used the system, paid now.
--
--   * The earlier sale is a customer debt (HistoricalDebt, CD-0001...) made by
--     the payment and paid by it in full, so balances never show it open.
--   * It is revenue on Profit & Loss on the payment date ("Payments for
--     earlier sales"), unless the income was already recorded (excludeFromPL,
--     owner / admin only on the page). What was sold is kept on the debt.
--   * Reversing the payment reverses that debt with it.
--   * Supplier side, as poultry (383): money paid beyond the open purchases
--     pays a debt the farm owed the supplier from before the system (SD-...),
--     an operating expense on Profit & Loss ("Payments for earlier debts")
--     unless excluded -- or, when asked, stays as supplier credit.
--   * Profit & Loss (602) and Financial Activity (603) count it, so they keep
--     agreeing with each other and with Cash Flow.
-- Safe to re-run.

BEGIN;

ALTER TABLE livestockcustomerdebts ADD COLUMN IF NOT EXISTS paymentid integer REFERENCES livestockcustomerpayments(paymentid);
ALTER TABLE livestockcustomerdebts ADD COLUMN IF NOT EXISTS saletype text;
ALTER TABLE livestockcustomerdebts ADD COLUMN IF NOT EXISTS onpl boolean NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS ixlivestockcustomerdebts_payment ON livestockcustomerdebts (paymentid) WHERE paymentid IS NOT NULL;
ALTER TABLE livestocksupplierdebts ADD COLUMN IF NOT EXISTS paymentid integer REFERENCES livestocksupplierpayments(paymentid);
ALTER TABLE livestocksupplierdebts ADD COLUMN IF NOT EXISTS onpl boolean NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS ixlivestocksupplierdebts_payment ON livestocksupplierdebts (paymentid) WHERE paymentid IS NOT NULL;

-- How much of a payment paid an earlier sale that counts on Profit & Loss.
CREATE OR REPLACE FUNCTION public.fnlivestock_paymentearlier(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestockcustomerallocations al
    JOIN livestockcustomerdebts d ON d.debtid = al.debtid AND d.onpl AND d.reversedat IS NULL
    WHERE al.paymentid = p_paymentid;
$f$;

-- Payments for earlier sales received in a period (the Profit & Loss line).
CREATE OR REPLACE FUNCTION public.fnlivestock_earliersales(p_farmid text, p_from date, p_to date)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestockcustomerallocations al
    JOIN livestockcustomerdebts d ON d.debtid = al.debtid AND d.onpl AND d.reversedat IS NULL
    JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid AND cp.reversedat IS NULL
    WHERE cp.farmid = p_farmid AND cp.paymentdate BETWEEN p_from AND p_to;
$f$;

-- Supplier side: how much of a payment paid an earlier debt on Profit & Loss.
CREATE OR REPLACE FUNCTION public.fnlivestock_paymentearlierdebt(p_paymentid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestocksupplierallocations al
    JOIN livestocksupplierdebts d ON d.debtid = al.debtid AND d.onpl AND d.reversedat IS NULL
    WHERE al.paymentid = p_paymentid;
$f$;

-- Payments for earlier supplier debts made in a period (the Profit & Loss line).
CREATE OR REPLACE FUNCTION public.fnlivestock_earlierdebts(p_farmid text, p_from date, p_to date)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(al.amount), 0) FROM livestocksupplierallocations al
    JOIN livestocksupplierdebts d ON d.debtid = al.debtid AND d.onpl AND d.reversedat IS NULL
    JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid AND sp.reversedat IS NULL
    WHERE sp.farmid = p_farmid AND sp.paymentdate BETWEEN p_from AND p_to;
$f$;

-- Record a payment (590), then, when asked, turn what is left over into an
-- earlier sale paid by it.
CREATE OR REPLACE FUNCTION public.splivestockbal_recordwithearlier(p_farmid text, p_side text, p_r jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_left numeric; v_type text; v_num text; v_debt integer; v_p livestockcustomerpayments%ROWTYPE;
        v_sp livestocksupplierpayments%ROWTYPE;
BEGIN
    v_id := splivestockbal_record(p_farmid, p_side, p_r, p_by);
    IF NOT COALESCE((p_r->>'remainderAsOldDebt')::boolean, FALSE) THEN
        RETURN v_id;
    END IF;
    IF p_side = 'supplier' THEN
        SELECT * INTO v_sp FROM livestocksupplierpayments WHERE paymentid = v_id;
        v_left := v_sp.amount - COALESCE((SELECT SUM(amount) FROM livestocksupplierallocations WHERE paymentid = v_id), 0);
        IF v_left <= 0 THEN RETURN v_id; END IF;
        v_num := fnlivestock_nextnumber('livestocksupplierdebts', 'debtnumber', p_farmid, 'SD');
        INSERT INTO livestocksupplierdebts (farmid, debtnumber, supplierid, debtdate, amount, entrytype, description, reference, notes,
                                            createdby, paymentid, onpl)
        VALUES (p_farmid, v_num, v_sp.supplierid, v_sp.paymentdate, v_left, 'HistoricalDebt',
                'Earlier debt, paid by ' || COALESCE(v_sp.paymentnumber, 'payment #' || v_id),
                v_sp.reference, v_sp.notes, p_by, v_id, NOT COALESCE((p_r->>'excludeFromPL')::boolean, FALSE))
        RETURNING debtid INTO v_debt;
        PERFORM fnlivestockbal_allocate('supplier', v_id, 'SupplierDebt', v_debt, v_left, FALSE, p_by);
        RETURN v_id;
    END IF;
    SELECT * INTO v_p FROM livestockcustomerpayments WHERE paymentid = v_id;
    v_left := v_p.amount - COALESCE((SELECT SUM(amount) FROM livestockcustomerallocations WHERE paymentid = v_id), 0);
    IF v_left <= 0 THEN RETURN v_id; END IF;
    v_type := NULLIF(btrim(p_r->>'oldDebtSaleType'), '');
    IF v_type IS NULL AND NOT COALESCE((p_r->>'excludeFromPL')::boolean, FALSE) THEN
        RAISE EXCEPTION 'Choose what was sold, so it can go on Profit & Loss.' USING ERRCODE = 'P0001';
    END IF;
    v_num := fnlivestock_nextnumber('livestockcustomerdebts', 'debtnumber', p_farmid, 'CD');
    INSERT INTO livestockcustomerdebts (farmid, debtnumber, customerid, debtdate, amount, entrytype, description, reference, notes,
                                        createdby, paymentid, saletype, onpl)
    VALUES (p_farmid, v_num, v_p.customerid, v_p.paymentdate, v_left, 'HistoricalDebt',
            'Earlier sale' || COALESCE(' (' || v_type || ')', '') || ', paid by ' || COALESCE(v_p.paymentnumber, 'payment #' || v_id),
            v_p.reference, v_p.notes, p_by, v_id, v_type, NOT COALESCE((p_r->>'excludeFromPL')::boolean, FALSE))
    RETURNING debtid INTO v_debt;
    PERFORM fnlivestockbal_allocate('customer', v_id, 'CustomerDebt', v_debt, v_left, FALSE, p_by);
    RETURN v_id;
END
$f$;

-- Reversing the payment reverses the earlier sale / debt it made.
CREATE OR REPLACE FUNCTION public.fnlivestock_paymentreverseearlier()
 RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    IF NEW.reversedat IS NOT NULL AND OLD.reversedat IS NULL AND TG_TABLE_NAME = 'livestocksupplierpayments' THEN
        UPDATE livestocksupplierdebts SET reversedat = NEW.reversedat, reversedby = NEW.reversedby,
               reversereason = 'Its payment ' || COALESCE(NEW.paymentnumber, '#' || NEW.paymentid) || ' was reversed: ' || COALESCE(NEW.reversereason, '')
        WHERE paymentid = NEW.paymentid AND reversedat IS NULL;
    ELSIF NEW.reversedat IS NOT NULL AND OLD.reversedat IS NULL THEN
        UPDATE livestockcustomerdebts SET reversedat = NEW.reversedat, reversedby = NEW.reversedby,
               reversereason = 'Its payment ' || COALESCE(NEW.paymentnumber, '#' || NEW.paymentid) || ' was reversed: ' || COALESCE(NEW.reversereason, '')
        WHERE paymentid = NEW.paymentid AND reversedat IS NULL;
    END IF;
    RETURN NEW;
END
$f$;
DROP TRIGGER IF EXISTS trglivestockcustomerpayments_earlier ON livestockcustomerpayments;
CREATE TRIGGER trglivestockcustomerpayments_earlier AFTER UPDATE OF reversedat ON livestockcustomerpayments
    FOR EACH ROW EXECUTE FUNCTION fnlivestock_paymentreverseearlier();
DROP TRIGGER IF EXISTS trglivestocksupplierpayments_earlier ON livestocksupplierpayments;
CREATE TRIGGER trglivestocksupplierpayments_earlier AFTER UPDATE OF reversedat ON livestocksupplierpayments
    FOR EACH ROW EXECUTE FUNCTION fnlivestock_paymentreverseearlier();

-- ---------------------------------------------------------------------------
-- Profit & Loss (602) and Financial Activity (603), with earlier sales.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestock_profitloss(p_farmid text, p_from date, p_to date, p_groupid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_animalsales numeric; v_producesales numeric; v_othersales numeric;
    v_cogs numeric; v_animalsbought numeric; v_feed numeric; v_med numeric; v_otherstock numeric; v_lost numeric;
    v_expenses jsonb; v_exptotal numeric; v_pay numeric; v_interest numeric; v_dep numeric; v_cashdiff numeric; v_assetgain numeric;
    v_income numeric; v_costs numeric;
    -- 602
    v_internal numeric := 0; v_wagesowed numeric := 0; v_loanfees numeric := 0; v_creditnotes numeric := 0; v_suppliercn numeric := 0;
    -- 604
    v_earlier numeric := 0; v_earlierdebts numeric := 0;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'Choose a period.' USING ERRCODE = 'P0001';
    END IF;
    IF p_groupid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM livestockgroups WHERE groupid = p_groupid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That group was not found.' USING ERRCODE = 'P0001';
    END IF;

    -- Income
    SELECT COALESCE(SUM(l.linetotal) FILTER (WHERE l.linetype IN ('Animals', 'Tagged')), 0),
           COALESCE(SUM(l.linetotal) FILTER (WHERE l.linetype = 'Product' AND i.category = 'Produce'), 0),
           COALESCE(SUM(l.linetotal) FILTER (WHERE l.linetype = 'Product' AND i.category <> 'Produce'), 0),
           COALESCE(SUM(l.costtotal), 0)
    INTO v_animalsales, v_producesales, v_othersales, v_cogs
    FROM livestocksalelines l JOIN livestocksales s ON s.saleid = l.saleid
    LEFT JOIN livestockitems i ON i.itemid = l.itemid
    WHERE s.farmid = p_farmid AND s.reversedat IS NULL AND s.saledate BETWEEN p_from AND p_to
      AND (p_groupid IS NULL OR l.groupid = p_groupid);

    -- Animals bought: cost per head of the batch, counted as they join a group.
    SELECT COALESCE(SUM(m.quantity * COALESCE(b.costperhead, 0)), 0) INTO v_animalsbought
    FROM livestockheadmovements m JOIN livestockbatches b ON b.batchid = m.batchid
    WHERE m.farmid = p_farmid AND m.reversedat IS NULL AND m.movementtype = 'Intake' AND m.movementdate BETWEEN p_from AND p_to
      AND (p_groupid IS NULL OR m.groupid = p_groupid);
    -- Tagged animals bought one by one (registered as new, with a price).
    v_animalsbought := v_animalsbought + COALESCE((SELECT SUM(a.purchasecost) FROM livestockanimals a
        JOIN livestockheadmovements m ON m.animalid = a.animalid AND m.movementtype = 'Intake' AND m.reversedat IS NULL AND m.batchid IS NULL
        WHERE a.farmid = p_farmid AND NOT a.isdeleted AND a.purchasecost IS NOT NULL AND m.movementdate BETWEEN p_from AND p_to
          AND (p_groupid IS NULL OR m.groupid = p_groupid)), 0);

    v_feed := fnlivestock_stockused(p_farmid, p_from, p_to, p_groupid, ARRAY['Feed']);
    v_med  := fnlivestock_stockused(p_farmid, p_from, p_to, p_groupid, ARRAY['Medication', 'Vaccine']);
    v_otherstock := fnlivestock_stockused(p_farmid, p_from, p_to, p_groupid, ARRAY['Supply', 'Other', 'Ingredient', 'Produce']);
    v_lost := CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT -SUM(totalcost) FROM livestockstockmovements
                  WHERE farmid = p_farmid AND reversedat IS NULL AND movementtype = 'Loss' AND movementdate BETWEEN p_from AND p_to), 0) ELSE 0 END;

    -- Expenses by kind: paid and on credit.
    WITH e AS (
        SELECT category, amount FROM livestockexpenses
        WHERE farmid = p_farmid AND reversedat IS NULL AND expensedate BETWEEN p_from AND p_to AND (p_groupid IS NULL OR groupid = p_groupid)
        UNION ALL
        SELECT l.expensecategory, l.linetotal FROM livestockpurchaselines l JOIN livestockpurchases p ON p.purchaseid = l.purchaseid
        WHERE p.farmid = p_farmid AND p.reversedat IS NULL AND l.linetype = 'Expense' AND p.purchasedate BETWEEN p_from AND p_to
          AND (p_groupid IS NULL OR l.groupid = p_groupid)
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'amount', amount) ORDER BY amount DESC), '[]'::jsonb), COALESCE(SUM(amount), 0)
    INTO v_expenses, v_exptotal
    FROM (SELECT category, SUM(amount) AS amount FROM e GROUP BY category) x;

    -- Farm-wide costs (not tagged to a group).
    IF p_groupid IS NULL THEN
        SELECT COALESCE(SUM(l.gross), 0) INTO v_pay FROM livestockpaylines l JOIN livestockpayruns r ON r.runid = l.runid
        WHERE r.farmid = p_farmid AND r.reversedat IS NULL AND r.paydate BETWEEN p_from AND p_to;
        SELECT COALESCE(SUM(r.interest), 0) INTO v_interest FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid
        WHERE l.farmid = p_farmid AND r.reversedat IS NULL AND r.repaydate BETWEEN p_from AND p_to;
        SELECT COALESCE(SUM(fnlivestock_depreciation(a.assetid, p_from, p_to)), 0) INTO v_dep FROM livestockassets a WHERE a.farmid = p_farmid;
        SELECT COALESCE(-SUM(amount), 0) INTO v_cashdiff FROM livestockcashtransactions
        WHERE farmid = p_farmid AND reversedat IS NULL AND category = 'CashDifference' AND txdate BETWEEN p_from AND p_to;
        SELECT COALESCE(SUM(a.disposalamount - fnlivestock_bookvalue(a.assetid, a.disposeddate)), 0) INTO v_assetgain FROM livestockassets a
        WHERE a.farmid = p_farmid AND a.reversedat IS NULL AND a.disposeddate BETWEEN p_from AND p_to;
        -- 602: costs and income added by 592-600.
        SELECT COALESCE(-SUM(totalcost), 0) INTO v_internal FROM livestockstockmovements
        WHERE farmid = p_farmid AND reversedat IS NULL AND movementtype = 'InternalUse' AND movementdate BETWEEN p_from AND p_to;
        SELECT COALESCE(SUM(amount), 0) INTO v_wagesowed FROM livestockemployeecredits
        WHERE farmid = p_farmid AND reversedat IS NULL AND kind = 'WagesOwed' AND entrydate BETWEEN p_from AND p_to;
        SELECT COALESCE((SELECT SUM(r.fees) FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid
                         WHERE l.farmid = p_farmid AND r.reversedat IS NULL AND r.repaydate BETWEEN p_from AND p_to), 0)
             + COALESCE((SELECT SUM(l.amount - COALESCE(l.amountreceived, l.amount)) FROM livestockloans l
                         WHERE l.farmid = p_farmid AND l.reversedat IS NULL AND l.status = 'Active' AND l.receiveddate BETWEEN p_from AND p_to), 0)
          INTO v_loanfees;
        SELECT COALESCE(SUM(amount), 0) INTO v_creditnotes FROM livestockcustomerpayments
        WHERE farmid = p_farmid AND reversedat IS NULL AND kind = 'CreditNote' AND paymentdate BETWEEN p_from AND p_to;
        SELECT COALESCE(SUM(amount), 0) INTO v_suppliercn FROM livestocksupplierpayments
        WHERE farmid = p_farmid AND reversedat IS NULL AND kind = 'SupplierCreditNote' AND paymentdate BETWEEN p_from AND p_to;
        -- 604: payments for sales made before the farm used the system.
        v_earlier := fnlivestock_earliersales(p_farmid, p_from, p_to);
        v_earlierdebts := fnlivestock_earlierdebts(p_farmid, p_from, p_to);
    ELSE
        v_pay := 0; v_interest := 0; v_dep := 0; v_cashdiff := 0; v_assetgain := 0;
    END IF;

    v_income := v_animalsales + v_producesales + v_othersales + GREATEST(v_assetgain, 0) + v_suppliercn + v_earlier;
    v_costs := v_cogs + v_animalsbought + v_feed + v_med + v_otherstock + v_lost + v_exptotal + v_pay + v_interest + v_dep
             + v_cashdiff + GREATEST(-v_assetgain, 0) + v_internal + v_wagesowed + v_loanfees + v_creditnotes + v_earlierdebts;

    RETURN jsonb_build_object(
        'from', p_from, 'to', p_to, 'groupId', p_groupid,
        'groupName', (SELECT name FROM livestockgroups WHERE groupid = p_groupid),
        'income', jsonb_build_object('animals', v_animalsales, 'produce', v_producesales, 'otherStock', v_othersales,
                                     'assetGain', GREATEST(v_assetgain, 0), 'supplierCredits', v_suppliercn, 'earlierSales', v_earlier, 'total', v_income),
        'costs', jsonb_build_object('stockSold', v_cogs, 'animalsBought', v_animalsbought, 'feed', v_feed, 'medicine', v_med,
                                    'otherStock', v_otherstock, 'stockLost', v_lost, 'expenses', v_expenses, 'expensesTotal', v_exptotal,
                                    'staffPay', v_pay, 'loanInterest', v_interest, 'depreciation', v_dep, 'cashDifferences', v_cashdiff,
                                    'assetLoss', GREATEST(-v_assetgain, 0), 'internalUse', v_internal, 'wagesOwed', v_wagesowed,
                                    'loanFees', v_loanfees, 'creditNotes', v_creditnotes, 'earlierDebts', v_earlierdebts, 'total', v_costs),
        'profit', v_income - v_costs,
        'producesNotByGroup', p_groupid IS NOT NULL);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestock_plstatement(p_farmid text, p_from date, p_to date, p_groupid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE pl jsonb; v_lines jsonb := '[]'::jsonb; v_rev numeric; v_direct numeric; v_oper numeric; v_fin numeric;
        c jsonb; i jsonb; e jsonb;
BEGIN
    pl := splivestock_profitloss(p_farmid, p_from, p_to, p_groupid);
    i := pl->'income'; c := pl->'costs';
    -- (section, key, label, amount)
    v_lines := jsonb_build_array(
        jsonb_build_object('section', 'Revenue', 'lineKey', 'animals', 'lineLabel', 'Animals sold', 'amount', (i->>'animals')::numeric),
        jsonb_build_object('section', 'Revenue', 'lineKey', 'produce', 'lineLabel', 'Eggs, milk and produce sold', 'amount', (i->>'produce')::numeric),
        jsonb_build_object('section', 'Revenue', 'lineKey', 'otherStock', 'lineLabel', 'Other stock sold', 'amount', (i->>'otherStock')::numeric),
        jsonb_build_object('section', 'Revenue', 'lineKey', 'assetGain', 'lineLabel', 'Gain on assets sold', 'amount', (i->>'assetGain')::numeric),
        jsonb_build_object('section', 'Revenue', 'lineKey', 'supplierCredits', 'lineLabel', 'Supplier credit notes', 'amount', COALESCE((i->>'supplierCredits')::numeric, 0)),
        jsonb_build_object('section', 'Revenue', 'lineKey', 'earlierSales', 'lineLabel', 'Payments for earlier sales', 'amount', COALESCE((i->>'earlierSales')::numeric, 0)),
        jsonb_build_object('section', 'Direct', 'lineKey', 'stockSold', 'lineLabel', 'Cost of stock sold', 'amount', (c->>'stockSold')::numeric),
        jsonb_build_object('section', 'Direct', 'lineKey', 'animalsBought', 'lineLabel', 'Animals bought', 'amount', (c->>'animalsBought')::numeric),
        jsonb_build_object('section', 'Direct', 'lineKey', 'feed', 'lineLabel', 'Feed used', 'amount', (c->>'feed')::numeric),
        jsonb_build_object('section', 'Direct', 'lineKey', 'medicine', 'lineLabel', 'Medicine and vaccines used', 'amount', (c->>'medicine')::numeric),
        jsonb_build_object('section', 'Direct', 'lineKey', 'otherStockUsed', 'lineLabel', 'Other stock used', 'amount', (c->>'otherStock')::numeric),
        jsonb_build_object('section', 'Direct', 'lineKey', 'stockLost', 'lineLabel', 'Stock lost', 'amount', (c->>'stockLost')::numeric),
        jsonb_build_object('section', 'Direct', 'lineKey', 'internalUse', 'lineLabel', 'Internal use', 'amount', COALESCE((c->>'internalUse')::numeric, 0)),
        jsonb_build_object('section', 'Operating', 'lineKey', 'staffPay', 'lineLabel', 'Staff pay', 'amount', (c->>'staffPay')::numeric),
        jsonb_build_object('section', 'Operating', 'lineKey', 'wagesOwed', 'lineLabel', 'Wages owed to staff', 'amount', COALESCE((c->>'wagesOwed')::numeric, 0)),
        jsonb_build_object('section', 'Operating', 'lineKey', 'creditNotes', 'lineLabel', 'Customer credit notes', 'amount', COALESCE((c->>'creditNotes')::numeric, 0)),
        jsonb_build_object('section', 'Operating', 'lineKey', 'earlierDebts', 'lineLabel', 'Payments for earlier debts', 'amount', COALESCE((c->>'earlierDebts')::numeric, 0)),
        jsonb_build_object('section', 'Operating', 'lineKey', 'cashDifferences', 'lineLabel', 'Cash differences at counts', 'amount', (c->>'cashDifferences')::numeric),
        jsonb_build_object('section', 'Financing', 'lineKey', 'depreciation', 'lineLabel', 'Depreciation', 'amount', (c->>'depreciation')::numeric),
        jsonb_build_object('section', 'Financing', 'lineKey', 'loanInterest', 'lineLabel', 'Loan interest', 'amount', (c->>'loanInterest')::numeric),
        jsonb_build_object('section', 'Financing', 'lineKey', 'loanFees', 'lineLabel', 'Loan fees', 'amount', COALESCE((c->>'loanFees')::numeric, 0)),
        jsonb_build_object('section', 'Financing', 'lineKey', 'assetLoss', 'lineLabel', 'Loss on assets sold', 'amount', (c->>'assetLoss')::numeric));
    -- Running expenses, one line per kind.
    FOR e IN SELECT * FROM jsonb_array_elements(COALESCE(c->'expenses', '[]'::jsonb)) LOOP
        v_lines := v_lines || jsonb_build_array(jsonb_build_object('section', 'Operating', 'lineKey', 'expense:' || (e->>'category'),
            'lineLabel', e->>'category', 'amount', (e->>'amount')::numeric));
    END LOOP;
    SELECT COALESCE(SUM((x->>'amount')::numeric) FILTER (WHERE x->>'section' = 'Revenue'), 0),
           COALESCE(SUM((x->>'amount')::numeric) FILTER (WHERE x->>'section' = 'Direct'), 0),
           COALESCE(SUM((x->>'amount')::numeric) FILTER (WHERE x->>'section' = 'Operating'), 0),
           COALESCE(SUM((x->>'amount')::numeric) FILTER (WHERE x->>'section' = 'Financing'), 0)
      INTO v_rev, v_direct, v_oper, v_fin
    FROM jsonb_array_elements(v_lines) x;

    RETURN jsonb_build_object(
        'from', p_from, 'to', p_to, 'groupId', p_groupid, 'groupName', pl->'groupName', 'producesNotByGroup', pl->'producesNotByGroup',
        'lines', (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(v_lines) x WHERE (x->>'amount')::numeric <> 0),
        'totalRevenue', v_rev, 'totalDirect', v_direct, 'totalOperating', v_oper, 'totalFinancing', v_fin,
        'totalExpenses', v_direct + v_oper + v_fin,
        'grossProfit', v_rev - v_direct, 'operatingProfit', v_rev - v_direct - v_oper, 'netProfit', v_rev - v_direct - v_oper - v_fin,
        'grossMargin', CASE WHEN v_rev <> 0 THEN round((v_rev - v_direct) / v_rev * 100, 1) END,
        'operatingMargin', CASE WHEN v_rev <> 0 THEN round((v_rev - v_direct - v_oper) / v_rev * 100, 1) END,
        'netMargin', CASE WHEN v_rev <> 0 THEN round((v_rev - v_direct - v_oper - v_fin) / v_rev * 100, 1) END,
        -- Not profit: shown beside it, as poultry does (farm-wide only).
        'ownerContributions', CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(amount) FROM livestockownermoney
                                  WHERE farmid = p_farmid AND reversedat IS NULL AND direction = 'In' AND entrydate BETWEEN p_from AND p_to), 0) ELSE 0 END,
        'ownerDraws', CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(amount) FROM livestockownermoney
                          WHERE farmid = p_farmid AND reversedat IS NULL AND direction = 'Out' AND entrydate BETWEEN p_from AND p_to), 0) ELSE 0 END,
        'loansReceived', CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(amount) FROM livestockloans
                             WHERE farmid = p_farmid AND reversedat IS NULL AND status = 'Active' AND receiveddate BETWEEN p_from AND p_to), 0) ELSE 0 END,
        'loansPrincipalRepaid', CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(r.principal) FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid
                                    WHERE l.farmid = p_farmid AND r.reversedat IS NULL AND r.repaydate BETWEEN p_from AND p_to), 0) ELSE 0 END,
        'totalCapitalInvestments', CASE WHEN p_groupid IS NULL THEN
                COALESCE((SELECT SUM(cost) FROM livestockassets WHERE farmid = p_farmid AND reversedat IS NULL AND acquireddate BETWEEN p_from AND p_to), 0)
              + COALESCE((SELECT SUM(amount) FROM livestockassetcosts WHERE farmid = p_farmid AND reversedat IS NULL AND costdate BETWEEN p_from AND p_to), 0)
            ELSE 0 END);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestock_pldetail(p_farmid text, p_from date, p_to date, p_linekey text, p_groupid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH rows AS (
        -- Sales
        SELECT s.saledate AS d, COALESCE(s.reference, 'Sale #' || s.saleid) || ' · ' ||
               CASE l.linetype WHEN 'Product' THEN i.name ELSE COALESCE(g.name, 'Animals') END || ' × ' || trim_scale(l.quantity) AS detail,
               'Sale' AS source, s.saleid AS sourceid,
               CASE WHEN p_linekey = 'stockSold' THEN l.costtotal ELSE l.linetotal END AS amount
        FROM livestocksalelines l JOIN livestocksales s ON s.saleid = l.saleid
        LEFT JOIN livestockitems i ON i.itemid = l.itemid LEFT JOIN livestockgroups g ON g.groupid = l.groupid
        WHERE s.farmid = p_farmid AND s.reversedat IS NULL AND s.saledate BETWEEN p_from AND p_to AND (p_groupid IS NULL OR l.groupid = p_groupid)
          AND ((p_linekey = 'animals' AND l.linetype IN ('Animals', 'Tagged'))
            OR (p_linekey = 'produce' AND l.linetype = 'Product' AND i.category = 'Produce')
            OR (p_linekey = 'otherStock' AND l.linetype = 'Product' AND i.category <> 'Produce')
            OR (p_linekey = 'stockSold' AND COALESCE(l.costtotal, 0) <> 0))
        UNION ALL
        -- Stock used / lost / used internally (FIFO cost of each movement)
        SELECT m.movementdate, i.name || ' × ' || trim_scale(-m.quantity) || ' ' || i.unit || COALESCE(' · ' || m.notes, ''),
               COALESCE(m.sourcetype, m.movementtype), m.sourceid, -m.totalcost
        FROM livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid
        WHERE m.farmid = p_farmid AND m.reversedat IS NULL AND m.movementdate BETWEEN p_from AND p_to
          AND ((p_linekey IN ('feed', 'medicine', 'otherStockUsed') AND m.movementtype = 'Usage'
                AND m.sourcetype IN ('ProductionRecord', 'TreatmentDay', 'HealthRecord') AND (p_groupid IS NULL OR m.groupid = p_groupid)
                AND i.category = ANY (CASE p_linekey WHEN 'feed' THEN ARRAY['Feed'] WHEN 'medicine' THEN ARRAY['Medication', 'Vaccine']
                                                     ELSE ARRAY['Supply', 'Other', 'Ingredient', 'Produce'] END))
            OR (p_linekey = 'stockLost' AND m.movementtype = 'Loss' AND p_groupid IS NULL)
            OR (p_linekey = 'internalUse' AND m.movementtype = 'InternalUse' AND p_groupid IS NULL))
        UNION ALL
        -- Animals bought (batches as they join a group)
        SELECT m.movementdate, COALESCE(b.batchcode, 'Batch') || ' → ' || g.name || ' × ' || m.quantity, 'Batch', b.batchid, m.quantity * COALESCE(b.costperhead, 0)
        FROM livestockheadmovements m JOIN livestockbatches b ON b.batchid = m.batchid JOIN livestockgroups g ON g.groupid = m.groupid
        WHERE p_linekey = 'animalsBought' AND m.farmid = p_farmid AND m.reversedat IS NULL AND m.movementtype = 'Intake'
          AND m.movementdate BETWEEN p_from AND p_to AND (p_groupid IS NULL OR m.groupid = p_groupid)
        UNION ALL
        -- Tagged animals bought one by one
        SELECT m.movementdate, 'Tag ' || a.tagnumber, 'Animal', a.animalid, a.purchasecost
        FROM livestockanimals a JOIN livestockheadmovements m ON m.animalid = a.animalid AND m.movementtype = 'Intake' AND m.reversedat IS NULL AND m.batchid IS NULL
        WHERE p_linekey = 'animalsBought' AND a.farmid = p_farmid AND NOT a.isdeleted AND a.purchasecost IS NOT NULL
          AND m.movementdate BETWEEN p_from AND p_to AND (p_groupid IS NULL OR m.groupid = p_groupid)
        UNION ALL
        -- Running expenses of one kind: paid and on credit
        SELECT x.expensedate, COALESCE(x.description, x.category) || COALESCE(' · ' || x.paidto, ''), 'Expense', x.expenseid, x.amount
        FROM livestockexpenses x
        WHERE p_linekey = 'expense:' || x.category AND x.farmid = p_farmid AND x.reversedat IS NULL AND x.expensedate BETWEEN p_from AND p_to
          AND (p_groupid IS NULL OR x.groupid = p_groupid)
        UNION ALL
        SELECT p.purchasedate, COALESCE(l.description, l.expensecategory) || COALESCE(' · ' || s.name, ''), 'Bill', p.purchaseid, l.linetotal
        FROM livestockpurchaselines l JOIN livestockpurchases p ON p.purchaseid = l.purchaseid LEFT JOIN supplier s ON s.supplierid = p.supplierid
        WHERE p_linekey = 'expense:' || l.expensecategory AND p.farmid = p_farmid AND p.reversedat IS NULL AND l.linetype = 'Expense'
          AND p.purchasedate BETWEEN p_from AND p_to AND (p_groupid IS NULL OR l.groupid = p_groupid)
        UNION ALL
        -- Staff
        SELECT r.paydate, s.name || ' · ' || to_char(r.periodstart, 'DD Mon') || '–' || to_char(r.periodend, 'DD Mon'), 'Payroll', r.runid, l.gross
        FROM livestockpaylines l JOIN livestockpayruns r ON r.runid = l.runid JOIN livestockstaff s ON s.staffid = l.staffid
        WHERE p_linekey = 'staffPay' AND p_groupid IS NULL AND r.farmid = p_farmid AND r.reversedat IS NULL AND r.paydate BETWEEN p_from AND p_to
        UNION ALL
        SELECT c.entrydate, 'Wages owed to ' || s.name || COALESCE(' · ' || c.note, ''), 'EmployeeCredit', c.entryid, c.amount
        FROM livestockemployeecredits c JOIN livestockstaff s ON s.staffid = c.staffid
        WHERE p_linekey = 'wagesOwed' AND p_groupid IS NULL AND c.farmid = p_farmid AND c.reversedat IS NULL AND c.kind = 'WagesOwed' AND c.entrydate BETWEEN p_from AND p_to
        UNION ALL
        -- Credit notes
        SELECT cp.paymentdate, COALESCE(cp.paymentnumber, '') || ' · ' || c.name || COALESCE(' · ' || cp.notes, ''), 'CreditNote', cp.paymentid, cp.amount
        FROM livestockcustomerpayments cp JOIN customer c ON c.customerid = cp.customerid
        WHERE p_linekey = 'creditNotes' AND p_groupid IS NULL AND cp.farmid = p_farmid AND cp.reversedat IS NULL AND cp.kind = 'CreditNote' AND cp.paymentdate BETWEEN p_from AND p_to
        UNION ALL
        SELECT sp.paymentdate, COALESCE(sp.paymentnumber, '') || ' · ' || s.name || COALESCE(' · ' || sp.notes, ''), 'SupplierCreditNote', sp.paymentid, sp.amount
        FROM livestocksupplierpayments sp JOIN supplier s ON s.supplierid = sp.supplierid
        WHERE p_linekey = 'supplierCredits' AND p_groupid IS NULL AND sp.farmid = p_farmid AND sp.reversedat IS NULL AND sp.kind = 'SupplierCreditNote' AND sp.paymentdate BETWEEN p_from AND p_to
        UNION ALL
        -- 604: payments for earlier sales
        SELECT cp.paymentdate, COALESCE(cp.paymentnumber, '') || ' · ' || c.name || COALESCE(' · ' || d.saletype, ''), 'CustomerPayment', cp.paymentid, al.amount
        FROM livestockcustomerallocations al
        JOIN livestockcustomerdebts d ON d.debtid = al.debtid AND d.onpl AND d.reversedat IS NULL
        JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid AND cp.reversedat IS NULL
        JOIN customer c ON c.customerid = cp.customerid
        WHERE p_linekey = 'earlierSales' AND p_groupid IS NULL AND cp.farmid = p_farmid AND cp.paymentdate BETWEEN p_from AND p_to
        UNION ALL
        -- 604: payments for earlier supplier debts
        SELECT sp.paymentdate, COALESCE(sp.paymentnumber, '') || ' · ' || su.name || ' · ' || d.debtnumber, 'SupplierPayment', sp.paymentid, al.amount
        FROM livestocksupplierallocations al
        JOIN livestocksupplierdebts d ON d.debtid = al.debtid AND d.onpl AND d.reversedat IS NULL
        JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid AND sp.reversedat IS NULL
        JOIN supplier su ON su.supplierid = sp.supplierid
        WHERE p_linekey = 'earlierDebts' AND p_groupid IS NULL AND sp.farmid = p_farmid AND sp.paymentdate BETWEEN p_from AND p_to
        UNION ALL
        -- Cash differences
        SELECT t.txdate, COALESCE(t.description, 'Cash difference') || ' · ' || a.name, COALESCE(t.sourcetype, 'Cash'), t.sourceid, -t.amount
        FROM livestockcashtransactions t JOIN livestockcashaccounts a ON a.accountid = t.accountid
        WHERE p_linekey = 'cashDifferences' AND p_groupid IS NULL AND t.farmid = p_farmid AND t.reversedat IS NULL AND t.category = 'CashDifference' AND t.txdate BETWEEN p_from AND p_to
        UNION ALL
        -- Depreciation per asset
        SELECT p_to, a.assetnumber || ' · ' || a.name, 'Asset', a.assetid, fnlivestock_depreciation(a.assetid, p_from, p_to)
        FROM livestockassets a
        WHERE p_linekey = 'depreciation' AND p_groupid IS NULL AND a.farmid = p_farmid AND fnlivestock_depreciation(a.assetid, p_from, p_to) <> 0
        UNION ALL
        -- Assets sold
        SELECT a.disposeddate, a.assetnumber || ' · ' || a.name || ' sold for ' || to_char(a.disposalamount, 'FM999,999,990.00'), 'Asset', a.assetid,
               CASE WHEN p_linekey = 'assetGain' THEN a.disposalamount - fnlivestock_bookvalue(a.assetid, a.disposeddate)
                    ELSE fnlivestock_bookvalue(a.assetid, a.disposeddate) - a.disposalamount END
        FROM livestockassets a
        WHERE p_linekey IN ('assetGain', 'assetLoss') AND p_groupid IS NULL AND a.farmid = p_farmid AND a.reversedat IS NULL AND a.disposeddate BETWEEN p_from AND p_to
          AND (CASE WHEN p_linekey = 'assetGain' THEN a.disposalamount > fnlivestock_bookvalue(a.assetid, a.disposeddate)
                    ELSE a.disposalamount < fnlivestock_bookvalue(a.assetid, a.disposeddate) END)
        UNION ALL
        -- Loans: interest and fees
        SELECT r.repaydate, l.loannumber || ' · ' || l.lender, 'LoanRepayment', r.repaymentid,
               CASE WHEN p_linekey = 'loanInterest' THEN r.interest ELSE r.fees END
        FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid
        WHERE p_linekey IN ('loanInterest', 'loanFees') AND p_groupid IS NULL AND l.farmid = p_farmid AND r.reversedat IS NULL AND r.repaydate BETWEEN p_from AND p_to
          AND (CASE WHEN p_linekey = 'loanInterest' THEN r.interest ELSE r.fees END) <> 0
        UNION ALL
        SELECT l.receiveddate, l.loannumber || ' · ' || l.lender || ' · kept upfront', 'Loan', l.loanid, l.amount - COALESCE(l.amountreceived, l.amount)
        FROM livestockloans l
        WHERE p_linekey = 'loanFees' AND p_groupid IS NULL AND l.farmid = p_farmid AND l.reversedat IS NULL AND l.status = 'Active'
          AND l.receiveddate BETWEEN p_from AND p_to AND l.amount > COALESCE(l.amountreceived, l.amount)
        UNION ALL
        -- Not profit: owner money, loans, capital
        SELECT o.entrydate, COALESCE(o.entrynumber, '') || COALESCE(' · ' || o.ownername, ''), 'OwnerMoney', o.entryid, o.amount
        FROM livestockownermoney o
        WHERE p_linekey IN ('ownerContributions', 'ownerDraws') AND o.farmid = p_farmid AND o.reversedat IS NULL AND o.entrydate BETWEEN p_from AND p_to
          AND o.direction = CASE p_linekey WHEN 'ownerContributions' THEN 'In' ELSE 'Out' END
        UNION ALL
        SELECT l.receiveddate, l.loannumber || ' · ' || l.lender, 'Loan', l.loanid, l.amount
        FROM livestockloans l
        WHERE p_linekey = 'loansReceived' AND l.farmid = p_farmid AND l.reversedat IS NULL AND l.status = 'Active' AND l.receiveddate BETWEEN p_from AND p_to
        UNION ALL
        SELECT r.repaydate, l.loannumber || ' · ' || l.lender, 'LoanRepayment', r.repaymentid, r.principal
        FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid
        WHERE p_linekey = 'loansPrincipalRepaid' AND l.farmid = p_farmid AND r.reversedat IS NULL AND r.repaydate BETWEEN p_from AND p_to AND r.principal > 0
        UNION ALL
        SELECT a.acquireddate, a.assetnumber || ' · ' || a.name, 'Asset', a.assetid, a.cost
        FROM livestockassets a WHERE p_linekey = 'totalCapitalInvestments' AND a.farmid = p_farmid AND a.reversedat IS NULL AND a.acquireddate BETWEEN p_from AND p_to
        UNION ALL
        SELECT c.costdate, a.assetnumber || ' · ' || c.description, 'AssetCost', c.costid, c.amount
        FROM livestockassetcosts c JOIN livestockassets a ON a.assetid = c.assetid
        WHERE p_linekey = 'totalCapitalInvestments' AND c.farmid = p_farmid AND c.reversedat IS NULL AND c.costdate BETWEEN p_from AND p_to
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('date', d, 'detail', detail, 'source', source, 'sourceId', sourceid, 'amount', amount)
                              ORDER BY d DESC, detail), '[]'::jsonb)
    FROM rows WHERE amount IS NOT NULL AND amount <> 0;
$f$;

CREATE OR REPLACE FUNCTION public.splivestock_financialactivity(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH p AS (SELECT COALESCE(NULLIF(p_filter->>'from', '')::date, date_trunc('month', now())::date) AS d1,
                      COALESCE(NULLIF(p_filter->>'to', '')::date, (now() at time zone 'utc')::date) AS d2),
    -- 1. Cash, keyed to the document it belongs to.
    cash AS (
        SELECT t.txdate AS d, t.txid AS ord,
               CASE WHEN t.sourcetype = 'CustomerPayment' AND cp.isupfront
                         THEN 'Sale:' || (SELECT min(al.saleid) FROM livestockcustomerallocations al WHERE al.paymentid = cp.paymentid)
                    WHEN t.sourcetype = 'SupplierPayment' AND sp.isupfront
                         THEN 'Purchase:' || (SELECT min(al.purchaseid) FROM livestocksupplierallocations al WHERE al.paymentid = sp.paymentid)
                    ELSE COALESCE(t.sourcetype, 'Cash') || ':' || COALESCE(t.sourceid, t.txid) END AS k,
               t.category AS cat, t.description AS descr, GREATEST(t.amount, 0) AS cin, GREATEST(-t.amount, 0) AS cout,
               -- 604: a payment for an earlier sale is revenue when it is received.
               CASE WHEN t.sourcetype = 'CustomerPayment' THEN fnlivestock_paymentearlier(cp.paymentid) ELSE 0 END AS rev, CASE WHEN t.category = 'CashDifference' THEN -t.amount
                    WHEN t.sourcetype = 'SupplierPayment' THEN fnlivestock_paymentearlierdebt(sp.paymentid) ELSE 0 END AS exp,
               CASE
                 WHEN t.sourcetype = 'CustomerPayment' AND NOT COALESCE(cp.isupfront, FALSE) THEN fnlivestockfa_pos('Customer balances', -(t.amount - fnlivestock_paymentearlier(cp.paymentid)), 'Customer paid what they owed (or left credit)')
                 WHEN t.sourcetype = 'SupplierPayment' AND NOT COALESCE(sp.isupfront, FALSE) THEN fnlivestockfa_pos('Supplier balances', t.amount + fnlivestock_paymentearlierdebt(sp.paymentid), 'Paid what the farm owed (or left credit)')
                 WHEN t.category = 'LoanIn' THEN fnlivestockfa_pos('Loans owed', (SELECT amount FROM livestockloans WHERE loanid = t.sourceid), 'Borrowed')
                 WHEN t.category IN ('OwnerIn', 'OwnerOut') THEN fnlivestockfa_pos('Owner funding', t.amount, CASE WHEN t.amount > 0 THEN 'Owner put money in' ELSE 'Owner took money out' END)
                 WHEN t.category = 'AssetPurchase' THEN fnlivestockfa_pos('Assets', -t.amount, 'Capital investment')
                 WHEN t.category = 'StaffLoan' THEN fnlivestockfa_pos('Staff advances', -t.amount, 'Advanced to staff')
                 WHEN t.category = 'StaffLoanRepayment' THEN fnlivestockfa_pos('Staff advances', -t.amount, 'Repaid by staff')
                 WHEN t.category = 'EmployeeCredit' THEN fnlivestockfa_pos('Employee credit', t.amount, CASE WHEN t.amount > 0 THEN 'Kept for staff' ELSE 'Paid out to staff' END)
                 WHEN t.category IN ('CustomerRefund', 'CustomerAdvance') THEN fnlivestockfa_pos('Customer credit', t.amount, CASE WHEN t.amount > 0 THEN 'Advance received' ELSE 'Refunded' END)
                 WHEN t.category = 'SupplierRefund' THEN fnlivestockfa_pos('Supplier credit', -t.amount, 'Supplier paid back credit')
                 ELSE '[]'::jsonb END AS pos
        FROM livestockcashtransactions t CROSS JOIN p
        LEFT JOIN livestockcustomerpayments cp ON cp.paymentid = t.sourceid AND t.sourcetype = 'CustomerPayment'
        LEFT JOIN livestocksupplierpayments sp ON sp.paymentid = t.sourceid AND t.sourcetype = 'SupplierPayment'
        WHERE t.farmid = p_farmid AND t.reversedat IS NULL AND t.txdate BETWEEN p.d1 AND p.d2
    ),
    -- 2. Profit side and positions, per document.
    pl AS (
        -- Sales: revenue, cost of stock sold, what is now owed.
        SELECT s.saledate AS d, s.saleid AS ord, 'Sale:' || s.saleid AS k, 'Sale' AS cat,
               COALESCE(s.reference, 'Sale') || COALESCE(' · ' || c.name, '') AS descr, 0::numeric AS cin, 0::numeric AS cout,
               -- Revenue from the lines, exactly as Profit & Loss counts it.
               COALESCE((SELECT SUM(linetotal) FROM livestocksalelines l WHERE l.saleid = s.saleid), 0) AS rev,
               COALESCE((SELECT SUM(costtotal) FROM livestocksalelines l WHERE l.saleid = s.saleid), 0) AS exp,
               fnlivestockfa_pos('Customer balances', s.total - COALESCE((SELECT SUM(al.amount) FROM livestockcustomerallocations al
                   JOIN livestockcustomerpayments x ON x.paymentid = al.paymentid AND x.isupfront AND x.reversedat IS NULL WHERE al.saleid = s.saleid), 0), 'Left to pay on the sale')
               || fnlivestockfa_pos('Stock', -COALESCE((SELECT SUM(costtotal) FROM livestocksalelines l WHERE l.saleid = s.saleid), 0), 'Stock sold') AS pos
        FROM livestocksales s LEFT JOIN customer c ON c.customerid = s.customerid, p
        WHERE s.farmid = p_farmid AND s.reversedat IS NULL AND s.saledate BETWEEN p.d1 AND p.d2
        UNION ALL
        -- Purchases: bills are expenses; stock and animals are positions; what is now owed.
        SELECT pu.purchasedate, pu.purchaseid, 'Purchase:' || pu.purchaseid, 'Purchase',
               COALESCE(pu.reference, 'Purchase') || COALESCE(' · ' || su.name, ''), 0, 0, 0,
               COALESCE((SELECT SUM(linetotal) FROM livestockpurchaselines l WHERE l.purchaseid = pu.purchaseid AND l.linetype = 'Expense'), 0),
               fnlivestockfa_pos('Stock', COALESCE((SELECT SUM(linetotal) FROM livestockpurchaselines l WHERE l.purchaseid = pu.purchaseid AND l.linetype = 'Item'), 0), 'Stock bought')
               || fnlivestockfa_pos('Animals', COALESCE((SELECT SUM(linetotal) FROM livestockpurchaselines l WHERE l.purchaseid = pu.purchaseid AND l.linetype = 'Animals'), 0), 'Animals bought (a cost as they join a group)')
               || fnlivestockfa_pos('Supplier balances', -(pu.total - COALESCE((SELECT SUM(al.amount) FROM livestocksupplierallocations al
                   JOIN livestocksupplierpayments x ON x.paymentid = al.paymentid AND x.isupfront AND x.reversedat IS NULL WHERE al.purchaseid = pu.purchaseid), 0)), 'Left to pay on the purchase')
        FROM livestockpurchases pu LEFT JOIN supplier su ON su.supplierid = pu.supplierid, p
        WHERE pu.farmid = p_farmid AND pu.reversedat IS NULL AND pu.purchasedate BETWEEN p.d1 AND p.d2
        UNION ALL
        -- Stock used on the animals, lost or used internally (sales are on their own row).
        SELECT m.movementdate, min(m.movementid),
               CASE WHEN m.movementtype = 'InternalUse' THEN 'InternalUse:' || m.sourceid
                    WHEN m.sourcetype IS NOT NULL AND m.movementtype = 'Usage' THEN 'Stock:' || m.sourcetype || '-' || m.sourceid
                    ELSE 'Stock:' || min(m.movementid) END,
               CASE m.movementtype WHEN 'Loss' THEN 'Stock lost' WHEN 'InternalUse' THEN 'Internal use' ELSE 'Stock used' END,
               string_agg(DISTINCT i.name, ', '), 0, 0, 0, -SUM(m.totalcost), fnlivestockfa_pos('Stock', SUM(m.totalcost), 'Stock out (at what it cost)')
        FROM livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid, p
        WHERE m.farmid = p_farmid AND m.reversedat IS NULL AND m.movementdate BETWEEN p.d1 AND p.d2
          AND (m.movementtype IN ('Loss', 'InternalUse') OR (m.movementtype = 'Usage' AND m.sourcetype IN ('ProductionRecord', 'TreatmentDay', 'HealthRecord')))
        GROUP BY m.movementdate, m.movementtype, m.sourcetype, m.sourceid, CASE WHEN m.sourcetype IS NULL THEN m.movementid END
        UNION ALL
        -- Animals bought: a cost as they join a group.
        SELECT m.movementdate, m.movementid, 'Intake:' || m.movementid, 'Animals bought',
               COALESCE(b.batchcode, 'Batch') || ' × ' || m.quantity, 0, 0, 0, m.quantity * COALESCE(b.costperhead, 0),
               fnlivestockfa_pos('Animals', -(m.quantity * COALESCE(b.costperhead, 0)), 'Joined a group')
        FROM livestockheadmovements m JOIN livestockbatches b ON b.batchid = m.batchid, p
        WHERE m.farmid = p_farmid AND m.reversedat IS NULL AND m.movementtype = 'Intake' AND m.movementdate BETWEEN p.d1 AND p.d2
          AND COALESCE(b.costperhead, 0) > 0
        UNION ALL
        -- Typed-in expenses (their cash is on the same key).
        SELECT x.expensedate, x.expenseid, 'Expense:' || x.expenseid, x.category, COALESCE(x.description, x.category), 0, 0, 0, x.amount, '[]'::jsonb
        FROM livestockexpenses x, p
        WHERE x.farmid = p_farmid AND x.reversedat IS NULL AND x.expensedate BETWEEN p.d1 AND p.d2
        UNION ALL
        -- Payroll: gross is the cost; deductions repay advances or are kept as credit.
        SELECT r.paydate, r.runid, 'PayRun:' || r.runid, 'Staff pay',
               COALESCE((SELECT runnumber FROM livestockpayrolls pr WHERE pr.runid = r.runid), 'Payroll') || ' · ' || to_char(r.periodstart, 'DD Mon') || '–' || to_char(r.periodend, 'DD Mon'),
               0, 0, 0, (SELECT SUM(gross) FROM livestockpaylines WHERE runid = r.runid),
               fnlivestockfa_pos('Staff advances', -(SELECT SUM(loanrepayment) FROM livestockpaylines WHERE runid = r.runid), 'Taken from pay')
               || fnlivestockfa_pos('Employee credit', (SELECT SUM(keepcredit) FROM livestockpaylines WHERE runid = r.runid), 'Pay kept for staff')
        FROM livestockpayruns r, p
        WHERE r.farmid = p_farmid AND r.reversedat IS NULL AND r.paydate BETWEEN p.d1 AND p.d2
        UNION ALL
        -- Wages owed.
        SELECT c.entrydate, c.entryid, 'EmployeeCredit:' || c.entryid, 'Staff pay', 'Wages owed to ' || s.name, 0, 0, 0, c.amount,
               fnlivestockfa_pos('Employee credit', c.amount, 'Owed to staff')
        FROM livestockemployeecredits c JOIN livestockstaff s ON s.staffid = c.staffid, p
        WHERE c.farmid = p_farmid AND c.reversedat IS NULL AND c.kind = 'WagesOwed' AND c.entrydate BETWEEN p.d1 AND p.d2
        UNION ALL
        -- Loans: interest and fees are costs, principal repaid lowers what is owed.
        SELECT r.repaydate, r.repaymentid, 'LoanRepayment:' || r.repaymentid, 'Loan repayment', l.loannumber || ' · ' || l.lender, 0, 0, 0, r.interest + r.fees,
               fnlivestockfa_pos('Loans owed', -r.principal, 'Principal repaid')
        FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid, p
        WHERE l.farmid = p_farmid AND r.reversedat IS NULL AND r.repaydate BETWEEN p.d1 AND p.d2
        UNION ALL
        SELECT l.receiveddate, l.loanid, 'Loan:' || l.loanid, 'Loan received', l.loannumber || ' · ' || l.lender, 0, 0, 0,
               l.amount - COALESCE(l.amountreceived, l.amount), '[]'::jsonb
        FROM livestockloans l, p
        WHERE l.farmid = p_farmid AND l.reversedat IS NULL AND l.status = 'Active' AND l.receiveddate BETWEEN p.d1 AND p.d2
          AND l.amount > COALESCE(l.amountreceived, l.amount)
        UNION ALL
        -- Depreciation for the period, per asset.
        SELECT p.d2, a.assetid, 'Depreciation:' || a.assetid, 'Depreciation', a.assetnumber || ' · ' || a.name, 0, 0, 0,
               fnlivestock_depreciation(a.assetid, p.d1, p.d2), fnlivestockfa_pos('Assets', -fnlivestock_depreciation(a.assetid, p.d1, p.d2), 'Worn down')
        FROM livestockassets a, p
        WHERE a.farmid = p_farmid AND fnlivestock_depreciation(a.assetid, p.d1, p.d2) <> 0
        UNION ALL
        -- Assets sold: gain or loss against what they were still worth.
        SELECT a.disposeddate, a.assetid, 'AssetSale:' || a.assetid, 'Asset sold', a.assetnumber || ' · ' || a.name,
               0, 0, GREATEST(a.disposalamount - fnlivestock_bookvalue(a.assetid, a.disposeddate), 0),
               GREATEST(fnlivestock_bookvalue(a.assetid, a.disposeddate) - a.disposalamount, 0),
               fnlivestockfa_pos('Assets', -fnlivestock_bookvalue(a.assetid, a.disposeddate), 'Sold / scrapped')
        FROM livestockassets a, p
        WHERE a.farmid = p_farmid AND a.reversedat IS NULL AND a.disposeddate BETWEEN p.d1 AND p.d2
        UNION ALL
        -- Credit notes.
        SELECT cp.paymentdate, cp.paymentid, 'CustomerPayment:' || cp.paymentid, 'Customer credit note', COALESCE(cp.paymentnumber, '') || ' · ' || c.name,
               0, 0, 0, cp.amount, fnlivestockfa_pos('Customer credit', cp.amount, 'Credit given')
        FROM livestockcustomerpayments cp JOIN customer c ON c.customerid = cp.customerid, p
        WHERE cp.farmid = p_farmid AND cp.reversedat IS NULL AND cp.kind = 'CreditNote' AND cp.paymentdate BETWEEN p.d1 AND p.d2
        UNION ALL
        SELECT sp.paymentdate, sp.paymentid, 'SupplierPayment:' || sp.paymentid, 'Supplier credit note', COALESCE(sp.paymentnumber, '') || ' · ' || s.name,
               0, 0, sp.amount, 0, fnlivestockfa_pos('Supplier credit', sp.amount, 'Credit received')
        FROM livestocksupplierpayments sp JOIN supplier s ON s.supplierid = sp.supplierid, p
        WHERE sp.farmid = p_farmid AND sp.reversedat IS NULL AND sp.kind = 'SupplierCreditNote' AND sp.paymentdate BETWEEN p.d1 AND p.d2
    ),
    allrows AS (SELECT * FROM cash UNION ALL SELECT * FROM pl),
    ev AS (
        SELECT k, min(d) AS d, min(ord) AS ord,
               (array_agg(cat ORDER BY (cin + cout = 0) DESC, cat))[1] AS cat,
               (array_agg(descr ORDER BY (cin + cout = 0) DESC))[1] AS descr,
               SUM(cin) AS cin, SUM(cout) AS cout, SUM(rev) AS rev, SUM(exp) AS exp,
               (SELECT COALESCE(jsonb_agg(e), '[]'::jsonb) FROM allrows a2, jsonb_array_elements(a2.pos) e WHERE a2.k = a.k) AS pos,
               count(*) FILTER (WHERE cin + cout > 0) AS ncash, count(*) FILTER (WHERE rev + exp <> 0) AS npl
        FROM allrows a GROUP BY k
    ),
    opening AS (SELECT COALESCE(SUM(CASE WHEN a.openingdate < p.d1 THEN fnlivestock_cashbalanceasof(a.accountid, p.d1 - 1)
                                         WHEN a.openingdate <= p.d2 THEN a.openingbalance ELSE 0 END), 0) AS v
                FROM livestockcashaccounts a, p WHERE a.farmid = p_farmid)
    SELECT jsonb_build_object(
        'from', (SELECT d1 FROM p), 'to', (SELECT d2 FROM p),
        'summary', jsonb_build_object(
            'moneyIn', COALESCE((SELECT SUM(cin) FROM ev WHERE split_part(k, ':', 1) <> 'Transfer'), 0),
            'moneyOut', COALESCE((SELECT SUM(cout) FROM ev WHERE split_part(k, ':', 1) <> 'Transfer'), 0),
            'openingCash', (SELECT v FROM opening),
            'closingCash', (SELECT v FROM opening) + COALESCE((SELECT SUM(cin - cout) FROM ev), 0),
            'revenue', COALESCE((SELECT SUM(rev) FROM ev), 0),
            'expenses', COALESCE((SELECT SUM(exp) FROM ev), 0),
            'netProfit', COALESCE((SELECT SUM(rev - exp) FROM ev), 0),
            'cashEvents', (SELECT count(*) FROM ev WHERE cin + cout > 0),
            'nonCashEvents', (SELECT count(*) FROM ev WHERE cin + cout = 0)),
        'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'key', y.k, 'date', y.d, 'activity', fnlivestockfa_activity(y.k), 'type', split_part(y.k, ':', 1), 'category', y.cat,
                    'description', y.descr, 'moneyIn', y.cin, 'moneyOut', y.cout, 'revenue', y.rev, 'expense', y.exp,
                    'profitImpact', y.rev - y.exp, 'runningCash', y.running, 'isCash', y.cin + y.cout > 0, 'isPL', y.rev + y.exp <> 0,
                    'sourceType', split_part(y.k, ':', 1), 'sourceId', NULLIF(regexp_replace(split_part(y.k, ':', 2), '\D.*$', ''), '')::int,
                    'positionChanges', y.pos) ORDER BY y.d DESC, y.ord DESC), '[]'::jsonb)
                 FROM (SELECT ev.*, (SELECT v FROM opening) + SUM(cin - cout) OVER (ORDER BY d, ord, k) AS running FROM ev) y));
$f$;

COMMIT;
