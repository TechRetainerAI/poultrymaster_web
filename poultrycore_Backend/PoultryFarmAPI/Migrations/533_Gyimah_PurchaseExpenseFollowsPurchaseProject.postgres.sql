-- 533: the expense a recorded purchase makes follows the purchase's project on
-- the P&L.
--
-- Reported 2026-11-29: purchase-made rows show their project on Expenses (529),
-- but the Profit & Loss filtered by that project did not include them.
--
-- Recording a purchase writes a genericexpenses row (sourcetype 'Purchase',
-- sourceid = the purchase). The company P&L counts it under Direct costs >
-- "Inventory purchases" (key Expense #id). fngenericproject_keyshares gave
-- Expense keys a project only from the expense's own tag, a payroll run, an
-- asset or an internal use -- never from a purchase -- so in the project P&L
-- these rows were all "General". 529 fixed only the Expenses list label.
--
-- Now they take the purchase's line shares (the same split the purchase shows),
-- unless the expense row was given its own split. Totals do not change: the
-- reconcile moves the amount from General to the project.
--
-- Idempotent: CREATE OR REPLACE of fngenericproject_keyshares (taken from the live
-- definition after 532; same signature).

CREATE OR REPLACE FUNCTION public.fngenericproject_keyshares(p_farmid text)
 RETURNS TABLE(keytype text, keyid integer, productid integer, projectid integer, share numeric, costclass text)
 LANGUAGE sql
 STABLE
AS $function$
    WITH a AS (
        SELECT * FROM genericprojectallocations WHERE farmid = p_farmid AND status = 'Active'
    ), sale_lines AS (
        SELECT i.genericsaleid, i.genericsaleitemid, i.genericproductid, i.linetotal, i.quantity,
               sum(i.linetotal) OVER w AS saletotal, sum(i.quantity) OVER w AS saleqty,
               sum(i.quantity) OVER (PARTITION BY i.genericsaleid, i.genericproductid) AS prodqty
        FROM genericsaleitems i
        WHERE i.farmid = p_farmid AND i.genericsaleid IN (SELECT sourceid FROM a WHERE sourcetype = 'SaleLine')
        WINDOW w AS (PARTITION BY i.genericsaleid)
    ), sale_share AS (
        SELECT l.genericsaleid AS keyid, a.genericprojectid AS projectid,
               sum(a.share * CASE WHEN l.saletotal <> 0 THEN l.linetotal / l.saletotal
                                  WHEN l.saleqty <> 0 THEN l.quantity / l.saleqty ELSE 0 END) AS share
        FROM sale_lines l JOIN a ON a.sourcetype = 'SaleLine' AND a.sourceid = l.genericsaleid
                                AND a.sourcelineid = l.genericsaleitemid
        GROUP BY 1, 2
    ), saleprod_share AS (
        SELECT l.genericsaleid AS keyid, l.genericproductid AS productid, a.genericprojectid AS projectid,
               sum(a.share * CASE WHEN l.prodqty <> 0 THEN l.quantity / l.prodqty ELSE 0 END) AS share
        FROM sale_lines l JOIN a ON a.sourcetype = 'SaleLine' AND a.sourceid = l.genericsaleid
                                AND a.sourcelineid = l.genericsaleitemid
        WHERE l.genericproductid IS NOT NULL
        GROUP BY 1, 2, 3
    ), purchase_share AS (
        SELECT i.genericpurchaseid AS keyid, a.genericprojectid AS projectid,
               sum(a.share * CASE WHEN t.total <> 0 THEN i.linetotal / t.total
                                  WHEN t.qty <> 0 THEN i.quantity / t.qty ELSE 0 END) AS share
        FROM genericpurchaseitems i
        JOIN (SELECT genericpurchaseid, sum(linetotal) AS total, sum(quantity) AS qty
              FROM genericpurchaseitems WHERE farmid = p_farmid GROUP BY 1) t USING (genericpurchaseid)
        JOIN a ON a.sourcetype = 'PurchaseLine' AND a.sourceid = i.genericpurchaseid AND a.sourcelineid = i.genericpurchaseitemid
        GROUP BY 1, 2
    ), direct AS (
        SELECT a.sourcetype AS keytype, a.sourceid AS keyid, a.genericprojectid AS projectid, a.share, a.costclass
        FROM a WHERE a.sourcetype IN ('Expense', 'OwnerEntry', 'Loan', 'PayrollRun', 'CapitalAsset',
                                      'CustomerPayment', 'SupplierPayment',
                                      -- 501: cash only (no P&L line exists for an employee loan).
                                      'EmployeeLoan')
    ), expense_derived AS (
        -- Depreciation follows its asset; a payroll expense follows its run --
        -- unless the expense was given its own split, which wins.
        SELECT 'Expense'::text AS keytype, e.genericexpenseid AS keyid, d.projectid, d.share, d.costclass
        FROM genericexpenses e
        JOIN genericassetdepreciation ad ON ad.farmid = e.farmid AND ad.genericexpenseid = e.genericexpenseid
        JOIN direct d ON d.keytype = 'CapitalAsset' AND d.keyid = ad.genericcapitalassetid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'AssetDepreciation'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        SELECT 'Expense', e.genericexpenseid, d.projectid, d.share, d.costclass
        FROM genericexpenses e
        JOIN direct d ON d.keytype = 'PayrollRun' AND d.keyid = e.sourceid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'GenericPayrollRun'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        -- 501: the non-cash expense an internal use posts follows its usage.
        SELECT 'Expense', e.genericexpenseid, iu.genericprojectid, iu.share, iu.costclass
        FROM genericexpenses e
        JOIN a iu ON iu.sourcetype = 'InternalUsage' AND iu.sourceid = e.sourceid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'GenericInternalUsage'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        -- 533: the Expenses row a recorded purchase makes ("Inventory purchases"
        -- on the P&L) follows the purchase's lines.
        SELECT 'Expense', e.genericexpenseid, ps.projectid, ps.share, 'Direct'
        FROM genericexpenses e
        JOIN purchase_share ps ON ps.keyid = e.sourceid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'Purchase'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
    ), linked_pay AS (
        -- 531: payments made on approval: linked to their sale, never allocated.
        SELECT p.genericcustomerpaymentid AS paymentid, p.linkedsaleid AS saleid,
               least(p.amount, greatest(s.totalamount, 0)) AS applied
        FROM genericcustomerpayments p
        JOIN genericsales s ON s.genericsaleid = p.linkedsaleid AND s.farmid = p.farmid
        WHERE p.farmid = p_farmid AND p.linkedsaleid IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM customerpaymentallocation ca
                          WHERE ca.module = 'generic' AND ca.farmid = p_farmid
                            AND ca.paymentid = p.genericcustomerpaymentid)
    ), customer_payment AS (
        -- What a payment paid follows the sales it paid; the rest follows its
        -- designated advance split (if any).
        SELECT p.genericcustomerpaymentid AS keyid, x.projectid,
               sum(x.amount) / greatest(p.amount, sum(sum(x.amount)) OVER (PARTITION BY p.genericcustomerpaymentid), 0.01) AS share
        FROM genericcustomerpayments p
        JOIN LATERAL (
            SELECT ss.projectid, ca.amountapplied * ss.share AS amount
            FROM customerpaymentallocation ca JOIN sale_share ss ON ss.keyid = ca.saleid
            WHERE ca.module = 'generic' AND ca.farmid = p_farmid AND ca.paymentid = p.genericcustomerpaymentid
              AND ca.status IN ('Posted', 'Reversed')
            UNION ALL
            -- 531: money paid when the sale was approved ("Payment on sale ...") is
            -- linked by linkedsaleid and has no allocation rows; it follows that
            -- sale, up to the sale total (an overpayment is customer credit).
            SELECT ss.projectid, lp.applied * ss.share
            FROM linked_pay lp JOIN sale_share ss ON ss.keyid = lp.saleid
            WHERE lp.paymentid = p.genericcustomerpaymentid
            UNION ALL
            SELECT d.projectid, d.share * greatest(p.amount - COALESCE((
                       SELECT sum(ca2.amountapplied) FROM customerpaymentallocation ca2
                       WHERE ca2.module = 'generic' AND ca2.farmid = p_farmid
                         AND ca2.paymentid = p.genericcustomerpaymentid AND ca2.status IN ('Posted', 'Reversed')), 0)
                     - COALESCE((SELECT lp2.applied FROM linked_pay lp2 WHERE lp2.paymentid = p.genericcustomerpaymentid), 0), 0)
            FROM direct d WHERE d.keytype = 'CustomerPayment' AND d.keyid = p.genericcustomerpaymentid
        ) x ON TRUE
        WHERE p.farmid = p_farmid AND p.amount <> 0
        GROUP BY p.genericcustomerpaymentid, p.amount, x.projectid
    ), linked_supplier_pay AS (
        -- 532: payments made when a purchase was recorded: linked to it, never allocated.
        SELECT p.genericsupplierpaymentid AS paymentid, p.linkedpurchaseid AS purchaseid,
               least(p.amount, greatest(pu.totalamount, 0)) AS applied
        FROM genericsupplierpayments p
        JOIN genericpurchases pu ON pu.genericpurchaseid = p.linkedpurchaseid AND pu.farmid = p.farmid
        WHERE p.farmid = p_farmid AND p.linkedpurchaseid IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM supplierpaymentallocation sa
                          WHERE sa.module = 'generic' AND sa.farmid = p_farmid
                            AND sa.paymentid = p.genericsupplierpaymentid)
    ), supplier_payment AS (
        SELECT p.genericsupplierpaymentid AS keyid, x.projectid,
               sum(x.amount) / greatest(p.amount, sum(sum(x.amount)) OVER (PARTITION BY p.genericsupplierpaymentid), 0.01) AS share
        FROM genericsupplierpayments p
        JOIN LATERAL (
            SELECT ps.projectid, sa.amountapplied * ps.share AS amount
            FROM supplierpaymentallocation sa JOIN purchase_share ps ON ps.keyid = sa.documentid
            WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid
              AND sa.documenttype = 'Purchase' AND sa.status IN ('Posted', 'Reversed')
            UNION ALL
            SELECT es.projectid, sa.amountapplied * es.share
            FROM supplierpaymentallocation sa
            JOIN (SELECT keyid, projectid, share FROM direct WHERE keytype = 'Expense'
                  UNION ALL SELECT keyid, projectid, share FROM expense_derived) es ON es.keyid = sa.documentid
            WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid
              AND sa.documenttype = 'Expense' AND sa.status IN ('Posted', 'Reversed')
            UNION ALL
            SELECT d.projectid, sa.amountapplied * d.share
            FROM supplierpaymentallocation sa
            JOIN genericcapitalassetcosts cc ON cc.genericcapitalassetcostid = sa.documentid
            JOIN direct d ON d.keytype = 'CapitalAsset' AND d.keyid = cc.genericcapitalassetid
            WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid
              AND sa.documenttype = 'CapitalAsset' AND sa.status IN ('Posted', 'Reversed')
            UNION ALL
            -- 532: money paid when a purchase was recorded ("From recorded purchase
            -- ...") is linked by linkedpurchaseid and has no allocation rows; it
            -- follows that purchase's lines, up to the purchase total.
            SELECT ps.projectid, ls.applied * ps.share
            FROM linked_supplier_pay ls JOIN purchase_share ps ON ps.keyid = ls.purchaseid
            WHERE ls.paymentid = p.genericsupplierpaymentid
            UNION ALL
            SELECT d.projectid, d.share * greatest(p.amount - COALESCE((
                       SELECT sum(sa2.amountapplied) FROM supplierpaymentallocation sa2
                       WHERE sa2.module = 'generic' AND sa2.farmid = p_farmid
                         AND sa2.paymentid = p.genericsupplierpaymentid AND sa2.status IN ('Posted', 'Reversed')), 0)
                     - COALESCE((SELECT ls2.applied FROM linked_supplier_pay ls2 WHERE ls2.paymentid = p.genericsupplierpaymentid), 0), 0)
            FROM direct d WHERE d.keytype = 'SupplierPayment' AND d.keyid = p.genericsupplierpaymentid
        ) x ON TRUE
        WHERE p.farmid = p_farmid AND p.amount <> 0
        GROUP BY p.genericsupplierpaymentid, p.amount, x.projectid
    )
    SELECT 'Sale', keyid, NULL::int, projectid, share, 'Direct' FROM sale_share
    UNION ALL SELECT 'SaleProduct', keyid, productid, projectid, share, 'Direct' FROM saleprod_share
    UNION ALL SELECT 'Purchase', keyid, NULL, projectid, share, 'Direct' FROM purchase_share
    UNION ALL SELECT keytype, keyid, NULL, projectid, share, costclass FROM direct
              WHERE keytype NOT IN ('CustomerPayment', 'SupplierPayment')
    UNION ALL SELECT keytype, keyid, NULL, projectid, share, costclass FROM expense_derived
    UNION ALL SELECT 'CustomerPaymentCash', keyid, NULL, projectid, share, 'Direct' FROM customer_payment
    UNION ALL SELECT 'SupplierPaymentCash', keyid, NULL, projectid, share, 'Direct' FROM supplier_payment
    -- 501: a refund of supplier credit returns unapplied money, so it follows the
    -- payment's designated advance split. Its own keytype name: the balances
    -- function reads 'SupplierPaymentAdvance' from the allocations directly.
    UNION ALL SELECT 'SupplierCreditRefund', keyid, NULL, projectid, share, costclass FROM direct
              WHERE keytype = 'SupplierPayment';
$function$;
