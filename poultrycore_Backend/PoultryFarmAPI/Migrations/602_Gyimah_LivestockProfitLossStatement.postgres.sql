-- 602: Livestock Profit & Loss like poultry's statement.
--
--   * splivestock_profitloss (463) also counts what 592-600 added: internal
--     use, wages owed, loan fees (repayment fees and fees kept upfront),
--     customer credit notes (a cost) and supplier credit notes (income). The
--     dashboard, reports and by-group view read it, so they stay in step.
--   * splivestock_plstatement: poultry's sections -- Revenue, Direct
--     production costs, Operating expenses, Depreciation & financing -- with
--     gross / operating / net profit and margins, and the three sections that
--     are NOT profit: owner money, loans (financing), capital investments.
--   * splivestock_pldetail: the entries behind any line (drill-down).
-- Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.splivestock_profitloss(p_farmid text, p_from date, p_to date, p_groupid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_animalsales numeric; v_producesales numeric; v_othersales numeric;
    v_cogs numeric; v_animalsbought numeric; v_feed numeric; v_med numeric; v_otherstock numeric; v_lost numeric;
    v_expenses jsonb; v_exptotal numeric; v_pay numeric; v_interest numeric; v_dep numeric; v_cashdiff numeric; v_assetgain numeric;
    v_income numeric; v_costs numeric;
    -- 602
    v_internal numeric := 0; v_wagesowed numeric := 0; v_loanfees numeric := 0; v_creditnotes numeric := 0; v_suppliercn numeric := 0;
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
    ELSE
        v_pay := 0; v_interest := 0; v_dep := 0; v_cashdiff := 0; v_assetgain := 0;
    END IF;

    v_income := v_animalsales + v_producesales + v_othersales + GREATEST(v_assetgain, 0) + v_suppliercn;
    v_costs := v_cogs + v_animalsbought + v_feed + v_med + v_otherstock + v_lost + v_exptotal + v_pay + v_interest + v_dep
             + v_cashdiff + GREATEST(-v_assetgain, 0) + v_internal + v_wagesowed + v_loanfees + v_creditnotes;

    RETURN jsonb_build_object(
        'from', p_from, 'to', p_to, 'groupId', p_groupid,
        'groupName', (SELECT name FROM livestockgroups WHERE groupid = p_groupid),
        'income', jsonb_build_object('animals', v_animalsales, 'produce', v_producesales, 'otherStock', v_othersales,
                                     'assetGain', GREATEST(v_assetgain, 0), 'supplierCredits', v_suppliercn, 'total', v_income),
        'costs', jsonb_build_object('stockSold', v_cogs, 'animalsBought', v_animalsbought, 'feed', v_feed, 'medicine', v_med,
                                    'otherStock', v_otherstock, 'stockLost', v_lost, 'expenses', v_expenses, 'expensesTotal', v_exptotal,
                                    'staffPay', v_pay, 'loanInterest', v_interest, 'depreciation', v_dep, 'cashDifferences', v_cashdiff,
                                    'assetLoss', GREATEST(-v_assetgain, 0), 'internalUse', v_internal, 'wagesOwed', v_wagesowed,
                                    'loanFees', v_loanfees, 'creditNotes', v_creditnotes, 'total', v_costs),
        'profit', v_income - v_costs,
        'producesNotByGroup', p_groupid IS NOT NULL);
END
$f$;

-- ---------------------------------------------------------------------------
-- The statement, in poultry's sections.
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- What is behind one line: (date, detail, source, amount) rows.
-- ---------------------------------------------------------------------------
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

COMMIT;
