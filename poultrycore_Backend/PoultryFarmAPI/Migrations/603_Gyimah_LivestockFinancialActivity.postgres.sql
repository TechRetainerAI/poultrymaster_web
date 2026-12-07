-- 603: Livestock Financial Activity, like poultry's (290) and water's (461):
-- one row per thing that happened, joining the CASH side (money in / out of
-- the accounts) and the PROFIT side (revenue / expense) on a shared event key
-- (Sale:12, Purchase:7, PayRun:3, ...), with a running cash balance and the
-- positions it changed (what customers owe, what is owed to suppliers,
-- stock, loans, owner funding, assets, staff advances, employee credit).
--
-- Money taken WITH a sale or purchase belongs to that sale / purchase's row.
-- Nothing is stored: it is read from the ledgers the Cash Flow and Profit &
-- Loss pages read, so the three pages always agree. Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.fnlivestockfa_pos(p_position text, p_change numeric, p_explanation text)
 RETURNS jsonb LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE WHEN COALESCE(p_change, 0) = 0 THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object(
        'position', p_position, 'increase', GREATEST(p_change, 0), 'decrease', GREATEST(-p_change, 0), 'explanation', p_explanation)) END;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestockfa_activity(p_key text)
 RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE split_part(p_key, ':', 1)
        WHEN 'Loan' THEN 'Financing' WHEN 'LoanRepayment' THEN 'Financing'
        WHEN 'OwnerMoney' THEN 'Owner'
        WHEN 'Asset' THEN 'Capital' WHEN 'AssetCost' THEN 'Capital' WHEN 'AssetSale' THEN 'Capital' WHEN 'Depreciation' THEN 'Capital'
        WHEN 'Stock' THEN 'Inventory' WHEN 'Intake' THEN 'Inventory' WHEN 'InternalUse' THEN 'Inventory'
        WHEN 'Transfer' THEN 'InternalTransfer'
        WHEN 'StaffLoan' THEN 'EmployeeLoan' WHEN 'StaffLoanRepayment' THEN 'EmployeeLoan'
        ELSE 'Operating' END;
$f$;

-- Every event in a period. p_filter: {from, to}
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
               0::numeric AS rev, CASE WHEN t.category = 'CashDifference' THEN -t.amount ELSE 0 END AS exp,
               CASE
                 WHEN t.sourcetype = 'CustomerPayment' AND NOT COALESCE(cp.isupfront, FALSE) THEN fnlivestockfa_pos('Customer balances', -t.amount, 'Customer paid what they owed (or left credit)')
                 WHEN t.sourcetype = 'SupplierPayment' AND NOT COALESCE(sp.isupfront, FALSE) THEN fnlivestockfa_pos('Supplier balances', t.amount, 'Paid what the farm owed (or left credit)')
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

DO $iam$
DECLARE v integer := 0;
BEGIN
    v := v + splivestock_iammirror('financial-activity', 'financial-activity', 'Finance', 'Financial Activity',
            'Every money event: cash and profit side by side, and what it changed.', 89);
    RAISE NOTICE '603: % livestock permission key(s) added.', v;
END
$iam$;

COMMIT;
