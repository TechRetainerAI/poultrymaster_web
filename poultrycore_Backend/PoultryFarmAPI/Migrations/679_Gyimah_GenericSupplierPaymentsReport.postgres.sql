-- =============================================================================
-- 679 (Gyimah): Generic report: Supplier payments.
--
-- Every movement of money to or from suppliers in a period, from the CASH BOOK
-- (genericcashtransactions), so nothing is missed. The supplier-payments table
-- alone under-counts badly: money paid at the moment of purchase is written
-- straight to the cash book as sourcetype 'Purchase' and never becomes a
-- supplier payment (on dev, one company had 1,237,560 paid on purchases but
-- only 211,327 in supplier payment records).
--
-- Rows taken (each resolves to its document on dev, checked 2026-12-16):
--   Purchase              CashOut  paid when the purchase was recorded   -> genericpurchases
--   SupplierPayment       CashOut  paid later (or for an earlier debt)    -> genericsupplierpayments
--   SupplierPayment       CashIn   a supplier payment taken back          -> genericsupplierpayments
--   PurchaseReversal      CashIn   money back when a purchase is reversed -> genericpurchases
--   GenericSupplierRefund CashIn   a refund from the supplier             -> genericsupplierrefunds
--
-- amount in the result is POSITIVE for money paid out to a supplier and
-- NEGATIVE for money that came back, so the column sums to the net paid.
-- Read only. Idempotent (CREATE OR REPLACE).
-- =============================================================================

CREATE OR REPLACE FUNCTION public.spgenericreport_supplierpayments(p_farmid text, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $function$
    WITH c AS (
        SELECT t.*
        FROM   genericcashtransactions t
        WHERE  t.farmid = p_farmid
           AND t.sourcetype IN ('Purchase', 'SupplierPayment', 'PurchaseReversal', 'GenericSupplierRefund')
           AND COALESCE(t.status, 'Approved') NOT IN ('Cancelled', 'Draft')
           AND t.transactiondate::date BETWEEN COALESCE(p_from, DATE '1900-01-01') AND COALESCE(p_to, DATE '2999-12-31')
    ),
    r AS (
        SELECT c.genericcashtransactionid                      AS id,
               c.transactiondate::date                         AS day,
               CASE
                   WHEN c.sourcetype = 'Purchase'              THEN 'Paid at purchase'
                   WHEN c.sourcetype = 'SupplierPayment' AND c.amount < 0
                        AND sp.linkedexpenseid IS NOT NULL     THEN 'Payment for an earlier debt'
                   WHEN c.sourcetype = 'SupplierPayment' AND c.amount < 0 THEN 'Payment'
                   WHEN c.sourcetype = 'SupplierPayment'       THEN 'Payment taken back'
                   WHEN c.sourcetype = 'PurchaseReversal'      THEN 'Purchase reversed'
                   ELSE                                             'Refund from supplier'
               END                                             AS kind,
               COALESCE(p.genericsupplierid, sp.genericsupplierid, rf.supplierid) AS supplierid,
               -- cash book amounts are signed (out negative); the report shows paid out positive
               -c.amount                                       AS amount,
               c.genericcashaccountid                          AS accountid,
               a.accountname                                   AS accountname,
               COALESCE(p.genericpurchaseid, sp.linkedpurchaseid) AS purchaseid,
               COALESCE(p.invoicenumber, lp.invoicenumber)     AS invoicenumber,
               COALESCE(sp.paymentmethod, rf.paymentmethod, p.paymentmethod) AS method,
               c.description                                   AS description,
               COALESCE(c.approvedby, c.createdby)             AS by
        FROM   c
        LEFT   JOIN genericpurchases p
               ON c.sourcetype IN ('Purchase', 'PurchaseReversal') AND p.genericpurchaseid = c.sourceid AND p.farmid = c.farmid
        LEFT   JOIN genericsupplierpayments sp
               ON c.sourcetype = 'SupplierPayment' AND sp.genericsupplierpaymentid = c.sourceid AND sp.farmid = c.farmid
        LEFT   JOIN genericpurchases lp
               ON lp.genericpurchaseid = sp.linkedpurchaseid AND lp.farmid = c.farmid
        LEFT   JOIN genericsupplierrefunds rf
               ON c.sourcetype = 'GenericSupplierRefund' AND rf.refundid = c.sourceid AND rf.farmid = c.farmid
        LEFT   JOIN genericcashaccounts a
               ON a.genericcashaccountid = c.genericcashaccountid
    )
    SELECT jsonb_build_object(
        'rows', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', r.id, 'date', r.day, 'kind', r.kind,
                       'supplierId', r.supplierid,
                       'supplierName', COALESCE(s.suppliername, 'No supplier recorded'),
                       'amount', r.amount,
                       'accountId', r.accountid, 'accountName', r.accountname,
                       'purchaseId', r.purchaseid, 'invoiceNumber', r.invoicenumber,
                       'method', r.method, 'description', r.description, 'by', r.by)
                   ORDER BY r.day DESC, r.id DESC)
            FROM r LEFT JOIN genericsuppliers s ON s.genericsupplierid = r.supplierid), '[]'::jsonb),
        'paidOut',  COALESCE((SELECT sum(amount) FROM r WHERE amount > 0), 0),
        'cameBack', COALESCE((SELECT -sum(amount) FROM r WHERE amount < 0), 0),
        'net',      COALESCE((SELECT sum(amount) FROM r), 0)
    );
$function$;
