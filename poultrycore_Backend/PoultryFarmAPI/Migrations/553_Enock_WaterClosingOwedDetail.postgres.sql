-- 553_Enock_WaterClosingOwedDetail.postgres.sql
--
-- Water daily closing: what is OWED, both ways, and cash on the day it moved.
--
-- 1. fnwaterdailyclosing_livetotals -- general expenses now count CASH on the
--    day it left (the 429 rule raw materials already follow):
--      * an expense dated today counts only what was paid on entry
--        (resolved amountpaid less the supplier-payment allocations on it);
--      * a supplier payment against an expense counts on the payment's day.
--    An expense entered on credit (a supplier bill) used to take its full
--    amount off Cash at hand on its own day, though no money left the drawer,
--    and its later payment never reached any closing.
--    Rebuilt from the LIVE body (pg_get_functiondef, 2026-12-03): only the
--    gen_exp CTE changes. Submitted / Approved closings keep their stored
--    figures; only Drafts (live totals) move.
--
-- 2. spwaterdailyclosing_details(closing id, farm) -- the records behind the
--    closing's owed figures:
--      CustomerOwed      direct sales of the day still owed at the end of it
--                        (fnwatersale_owedasof, the Credit sales tile) + the
--                        driver-return customers' credit (and any driver
--                        credit not assigned to a customer);
--      SupplierUnpaid    expenses / raw-material purchases dated that day not
--                        yet paid by the end of it (bought on credit);
--      SupplierPaidToday supplier payments made that day on EARLIER bills
--                        (they are in Total expenses / raw spend today).
--    Read live from the documents for every status, using the day's as-of
--    rules, so a later payment does not rewrite the day.
--
-- Idempotent: CREATE OR REPLACE only. Needs 423-429 + 458 (fnwater_* helpers).

BEGIN;

CREATE OR REPLACE FUNCTION public.fnwaterdailyclosing_livetotals(p_farmid text, p_closingdate date)
 RETURNS TABLE(bagsproduced numeric, totalproductioncost numeric, bagssold numeric, totalincome numeric, creditsales numeric, customercollections numeric, bagsreturned numeric, bagsdamaged numeric, drivershortagestotal numeric, momobalance numeric, bankbalance numeric, rawmaterialspendtoday numeric, closingstockbags numeric, totalexpenses numeric, cashathand numeric)
 LANGUAGE sql
AS $function$
    WITH
    prod AS (
        SELECT
            COALESCE(SUM((pb.bagsproduced - COALESCE(pb.damagedbags, 0))::numeric(14,3)), 0) AS bagsproduced,
            COALESCE(SUM(pb.totalproductioncost), 0) AS totalproductioncost
        FROM waterproductionbatches pb
        WHERE pb.farmid = p_farmid AND pb.isdeleted = FALSE AND pb.status = 'Approved'
          AND pb.productiondate = p_closingdate
    ),
    sale_items AS (
        SELECT COALESCE(SUM(si.quantity::numeric(14,3)), 0) AS bagssold
        FROM   watersales s
        INNER  JOIN watersaleitems si ON si.watersaleid = s.watersaleid
        WHERE  s.farmid = p_farmid AND s.status NOT IN ('Cancelled')
           AND COALESCE(s.sourcetype, '') <> 'DeliveryRun'
           AND s.saledate >= p_closingdate::timestamp
           AND s.saledate <  p_closingdate::timestamp + interval '1 day'
    ),
    sale_money AS (
        SELECT
            COALESCE(SUM(s2.totalamount), 0) AS totalincome,
            -- 423: what was still OWED at the end of the day (364's rule), not
            -- what is owed now -- a payment made later must not rewrite a past day.
            COALESCE(SUM(public.fnwatersale_owedasof(p_farmid, s2.watersaleid, p_closingdate)), 0) AS creditsales
        FROM   watersales s2
        WHERE  s2.farmid = p_farmid AND s2.status NOT IN ('Cancelled')
           AND COALESCE(s2.sourcetype, '') <> 'DeliveryRun'
           AND s2.saledate >= p_closingdate::timestamp
           AND s2.saledate <  p_closingdate::timestamp + interval '1 day'
    ),
    payments AS (
        SELECT
            COALESCE(SUM(pay.amount), 0) AS customercollections,
            COALESCE(SUM(CASE WHEN pay.paymentmethod IN ('Mobile Money', 'MoMo', 'Momo') THEN pay.amount ELSE 0 END), 0) AS momopayments,
            COALESCE(SUM(CASE WHEN pay.paymentmethod IN ('Bank', 'Bank Transfer', 'Transfer') THEN pay.amount ELSE 0 END), 0) AS bankpayments
        FROM   waterpayments pay
        LEFT   JOIN watersales ps ON ps.watersaleid = pay.watersaleid AND ps.farmid = pay.farmid
        WHERE  pay.farmid = p_farmid
           AND COALESCE(pay.sourcetype, '') <> 'DeliveryRun'
           -- 423: a reversed payment collected nothing.
           AND COALESCE(pay.status, 'Posted') = 'Posted'
           -- 424: a customer advance went straight into its account; opening
           -- credit and credit notes are not money. None of it is in the drawer.
           AND NOT public.fnwater_ismanualcredit(pay.sourcetype)
           -- 458: credit kept from a reversed sale is not money received.
           AND NOT public.fnwater_isnocashcredit(pay.sourcetype)
           -- 423: a payment on a sale made the SAME day is already in that sale's
           -- paid part (income less credit); counting it here too doubled it.
           AND NOT (ps.watersaleid IS NOT NULL
                    AND COALESCE(ps.sourcetype, '') <> 'DeliveryRun'
                    -- 458: a cancelled / reversed sale is not in the day's sales,
                    -- so money kept from it is a collection in its own right.
                    AND COALESCE(ps.status, '') <> 'Cancelled'
                    AND ps.saledate >= p_closingdate::timestamp
                    AND ps.saledate <  p_closingdate::timestamp + interval '1 day')
           AND pay.paymentdate >= p_closingdate::timestamp
           AND pay.paymentdate <  p_closingdate::timestamp + interval '1 day'
    ),
    ranked_returns AS (
        SELECT
            dr.waterdriverreturnid, dr.watervehicleloadingid,
            dr.bagsreturned, dr.bagsdamaged, dr.bagssold,
            dr.cashcollected, dr.momocollected, dr.bankcollected, dr.creditsalesamount, dr.shortageamount,
            ROW_NUMBER() OVER (PARTITION BY dr.watervehicleloadingid ORDER BY dr.waterdriverreturnid DESC) AS rn
        FROM   waterdriverreturns dr
        WHERE  dr.farmid = p_farmid AND dr.status = 'Approved'
           AND dr.returndate >= p_closingdate::timestamp
           AND dr.returndate <  p_closingdate::timestamp + interval '1 day'
    ),
    driver_returns AS (
        SELECT
            COALESCE(SUM(rr.bagsreturned::numeric(14,3)), 0) AS bagsreturned,
            COALESCE(SUM(rr.bagsdamaged::numeric(14,3)), 0)  AS bagsdamaged,
            COALESCE(SUM(rr.bagssold::numeric(14,3)), 0)     AS driverbagssold,
            COALESCE(SUM(rr.cashcollected + rr.momocollected + rr.bankcollected + rr.creditsalesamount), 0) AS drivertotalincome,
            COALESCE(SUM(rr.creditsalesamount), 0) AS drivercreditsales,
            COALESCE(SUM(rr.momocollected), 0) AS drivermomo,
            COALESCE(SUM(rr.bankcollected), 0) AS driverbank,
            COALESCE(SUM(rr.shortageamount), 0) AS drivershortages
        FROM   ranked_returns rr
        WHERE  rr.rn = 1
    ),
    raw_spend AS (
        -- 429: the day's cash on raw materials -- what purchases entered today
        -- were paid on entry, plus supplier payments made today for purchases
        -- (deferred lots included: this is cash, not cost). Before, a purchase
        -- paid later counted on its own day AND again as the payment's expense.
        SELECT COALESCE((
                   SELECT SUM(GREATEST(rp.amountpaid - COALESCE((SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                                        WHERE sa.farmid = rp.farmid AND sa.module = 'water' AND sa.status = 'Posted'
                                          AND sa.documenttype = 'RawMaterialPurchase'
                                          AND sa.documentid = rp.waterrawmaterialpurchaseid), 0), 0))
                   FROM   waterrawmaterialpurchases rp
                   WHERE  rp.farmid = p_farmid
                     AND  COALESCE(rp.lotsource, '') <> 'ManualDeferredCost'
                     AND  rp.purchasedate >= p_closingdate::timestamp
                     AND  rp.purchasedate <  p_closingdate::timestamp + interval '1 day'), 0)
             + COALESCE((
                   SELECT SUM(sa.amountapplied)
                   FROM   supplierpaymentallocation sa
                   JOIN   watersupplierpayments sp ON sp.watersupplierpaymentid = sa.paymentid AND sp.farmid = sa.farmid
                   WHERE  sa.farmid = p_farmid AND sa.module = 'water' AND sa.status = 'Posted'
                     AND  sa.documenttype = 'RawMaterialPurchase' AND NOT sa.fromcredit
                     AND  COALESCE(sp.status, 'Posted') = 'Posted'
                     AND  sp.paymentdate >= p_closingdate::timestamp
                     AND  sp.paymentdate <  p_closingdate::timestamp + interval '1 day'), 0) AS rawmaterialspendtoday
    ),
    gen_exp AS (
        -- 553: cash, on the day it left. An expense taken on credit (a supplier
        -- bill, paymentmethod 'Credit') moved no money on its own day, so only
        -- the part paid on entry counts there; a later supplier payment on it
        -- counts on the payment's day. Before, the full amount came off Cash at
        -- hand on the bill's day -- a false positive variance -- and the later
        -- payment never reached any closing. Same rule 429 gave raw materials.
        SELECT COALESCE((
                   SELECT SUM(GREATEST(
                              COALESCE(e.amountpaid,
                                       CASE WHEN COALESCE(e.paymentmethod, '') = 'Credit'
                                            THEN 0 ELSE e.amount END)
                            - COALESCE((SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                                        WHERE sa.farmid = p_farmid AND sa.module = 'water' AND sa.status = 'Posted'
                                          AND sa.documenttype = 'Expense'
                                          AND sa.documentid = e.waterexpenseid), 0), 0))
                   FROM   waterexpenses e
                   WHERE  e.farmid = p_farmid AND e.isdeleted = FALSE AND e.status = 'Approved'
                      AND COALESCE(e.sourcetype, '') NOT IN ('RawMaterialPurchase', 'WaterInternalUsage',
                                                             'WaterSupplierPayment')   -- 429: now in raw spend
                      AND e.expensedate >= p_closingdate::timestamp
                      AND e.expensedate <  p_closingdate::timestamp + interval '1 day'), 0)
             + COALESCE((
                   SELECT SUM(sa.amountapplied)
                   FROM   supplierpaymentallocation sa
                   JOIN   watersupplierpayments sp ON sp.watersupplierpaymentid = sa.paymentid AND sp.farmid = sa.farmid
                   JOIN   waterexpenses e ON e.waterexpenseid = sa.documentid AND e.farmid = sa.farmid
                   WHERE  sa.farmid = p_farmid AND sa.module = 'water' AND sa.status = 'Posted'
                     AND  sa.documenttype = 'Expense' AND NOT sa.fromcredit
                     AND  COALESCE(sp.status, 'Posted') = 'Posted'
                     AND  e.isdeleted = FALSE AND e.status = 'Approved'
                     AND  sp.paymentdate >= p_closingdate::timestamp
                     AND  sp.paymentdate <  p_closingdate::timestamp + interval '1 day'), 0) AS generalexpenses
    ),
    delivery_exp AS (
        SELECT COALESCE(SUM(de.amount), 0) AS deliveryexpenses
        FROM   waterdeliveryexpenses de
        INNER  JOIN ranked_returns rr2 ON rr2.waterdriverreturnid = de.waterdriverreturnid AND rr2.rn = 1
        WHERE  de.isapproved = TRUE
    ),
    closing_stock AS (
        SELECT COALESCE(SUM(st.quantity::numeric(14,3)), 0) AS closingstockbags
        FROM   waterstocktransactions st WHERE st.farmid = p_farmid
    )
    SELECT
        prod.bagsproduced,
        prod.totalproductioncost,
        sale_items.bagssold + driver_returns.driverbagssold          AS bagssold,
        sale_money.totalincome + driver_returns.drivertotalincome    AS totalincome,
        sale_money.creditsales + driver_returns.drivercreditsales    AS creditsales,
        payments.customercollections,
        driver_returns.bagsreturned,
        driver_returns.bagsdamaged,
        driver_returns.drivershortages                               AS drivershortagestotal,
        driver_returns.drivermomo + payments.momopayments            AS momobalance,
        driver_returns.driverbank + payments.bankpayments            AS bankbalance,
        raw_spend.rawmaterialspendtoday,
        closing_stock.closingstockbags,
        prod.totalproductioncost + raw_spend.rawmaterialspendtoday
            + gen_exp.generalexpenses + delivery_exp.deliveryexpenses AS totalexpenses,
        (sale_money.totalincome + driver_returns.drivertotalincome)
            - (sale_money.creditsales + driver_returns.drivercreditsales)
            + payments.customercollections
            - (prod.totalproductioncost + raw_spend.rawmaterialspendtoday
               + gen_exp.generalexpenses + delivery_exp.deliveryexpenses) AS cashathand
    FROM   prod
    CROSS  JOIN sale_items
    CROSS  JOIN sale_money
    CROSS  JOIN payments
    CROSS  JOIN driver_returns
    CROSS  JOIN raw_spend
    CROSS  JOIN gen_exp
    CROSS  JOIN delivery_exp
    CROSS  JOIN closing_stock
$function$;

CREATE OR REPLACE FUNCTION public.spwaterdailyclosing_details(p_waterdailyclosingid integer, p_farmid text)
 RETURNS TABLE(section text, reference text, party text, description text, docdate timestamp without time zone,
               totalamount numeric, paidamount numeric, owedamount numeric)
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_day   date;
    v_start timestamp;
    v_end   timestamp;
BEGIN
    SELECT c.closingdate INTO v_day
    FROM   waterdailyclosings c
    WHERE  c.waterdailyclosingid = p_waterdailyclosingid AND c.farmid = p_farmid;

    IF v_day IS NULL THEN
        RAISE EXCEPTION 'Closing % not found.', p_waterdailyclosingid;
    END IF;

    v_start := v_day::timestamp;
    v_end   := v_day::timestamp + interval '1 day';

    RETURN QUERY
    WITH
    -- Same counted returns as fnwaterdailyclosing_livetotals: latest approved
    -- return per loading, dated the closing day.
    ranked_returns AS (
        SELECT dr.waterdriverreturnid, dr.watervehicleloadingid, dr.returndate, dr.creditsalesamount,
               ROW_NUMBER() OVER (PARTITION BY dr.watervehicleloadingid ORDER BY dr.waterdriverreturnid DESC) AS rn
        FROM   waterdriverreturns dr
        WHERE  dr.farmid = p_farmid AND dr.status = 'Approved'
           AND dr.returndate >= v_start AND dr.returndate < v_end
    ),
    counted_returns AS (
        SELECT rr.*, COALESCE(d.drivername, 'driver') AS drivername
        FROM   ranked_returns rr
        LEFT   JOIN watervehicleloadings l ON l.watervehicleloadingid = rr.watervehicleloadingid
        LEFT   JOIN waterdrivers d ON d.waterdriverid = l.waterdriverid
        WHERE  rr.rn = 1
    ),
    sale_owed AS (
        SELECT s.watersaleid, s.saledate, s.totalamount, s.watercustomerid,
               public.fnwatersale_owedasof(p_farmid, s.watersaleid, v_day) AS owed
        FROM   watersales s
        WHERE  s.farmid = p_farmid AND s.status NOT IN ('Cancelled')
           AND COALESCE(s.sourcetype, '') <> 'DeliveryRun'
           AND s.saledate >= v_start AND s.saledate < v_end
    ),
    -- Supplier allocations with the moment each one paid the bill: a cash
    -- payment on its payment date, a credit application when it was applied.
    allocs AS (
        SELECT sa.documenttype, sa.documentid, sa.amountapplied, sa.fromcredit, sp.supplierid,
               sp.paymentdate,
               CASE WHEN sa.fromcredit THEN sa.createdat ELSE sp.paymentdate END AS paidat
        FROM   supplierpaymentallocation sa
        JOIN   watersupplierpayments sp ON sp.watersupplierpaymentid = sa.paymentid AND sp.farmid = sa.farmid
        WHERE  sa.farmid = p_farmid AND sa.module = 'water' AND sa.status = 'Posted'
          AND  COALESCE(sp.status, 'Posted') = 'Posted'
          AND  sa.documenttype IN ('Expense', 'RawMaterialPurchase')
    ),
    exp_docs AS (
        SELECT e.waterexpenseid AS docid, e.expensedate, e.amount AS total,
               COALESCE(NULLIF(btrim(e.description), ''), c.name, 'Expense') AS label,
               COALESCE(su.suppliername, NULLIF(btrim(e.paidto), ''), 'No supplier') AS supplier,
               GREATEST(COALESCE(e.amountpaid, CASE WHEN COALESCE(e.paymentmethod, '') = 'Credit'
                                                    THEN 0 ELSE e.amount END)
                        - COALESCE((SELECT SUM(a.amountapplied) FROM allocs a
                                    WHERE a.documenttype = 'Expense' AND a.documentid = e.waterexpenseid), 0), 0) AS paidonentry,
               COALESCE((SELECT SUM(a.amountapplied) FROM allocs a
                         WHERE a.documenttype = 'Expense' AND a.documentid = e.waterexpenseid
                           AND a.paidat < v_end), 0) AS paidbyend
        FROM   waterexpenses e
        LEFT   JOIN waterexpensecategories c ON c.waterexpensecategoryid = e.waterexpensecategoryid
        LEFT   JOIN watersuppliers su ON su.watersupplierid = e.supplierid
        WHERE  e.farmid = p_farmid AND e.isdeleted = FALSE AND e.status = 'Approved'
           AND COALESCE(e.sourcetype, '') NOT IN ('RawMaterialPurchase', 'WaterInternalUsage', 'WaterSupplierPayment')
    ),
    pur_docs AS (
        SELECT rp.waterrawmaterialpurchaseid AS docid, rp.purchasedate, rp.totalcost AS total,
               COALESCE(i.itemname, 'Raw material') AS label,
               COALESCE(su.suppliername, NULLIF(btrim(rp.suppliername), ''), 'No supplier') AS supplier,
               GREATEST(rp.amountpaid
                        - COALESCE((SELECT SUM(a.amountapplied) FROM allocs a
                                    WHERE a.documenttype = 'RawMaterialPurchase'
                                      AND a.documentid = rp.waterrawmaterialpurchaseid), 0), 0) AS paidonentry,
               COALESCE((SELECT SUM(a.amountapplied) FROM allocs a
                         WHERE a.documenttype = 'RawMaterialPurchase'
                           AND a.documentid = rp.waterrawmaterialpurchaseid
                           AND a.paidat < v_end), 0) AS paidbyend
        FROM   waterrawmaterialpurchases rp
        LEFT   JOIN waterrawmaterialitems i ON i.waterrawmaterialitemid = rp.waterrawmaterialitemid
        LEFT   JOIN watersuppliers su ON su.watersupplierid = rp.supplierid
        WHERE  rp.farmid = p_farmid
           AND COALESCE(rp.lotsource, '') <> 'ManualDeferredCost'
           AND rp.reversedat IS NULL
    )
    -- Customers: direct sales still owed at the end of the day
    SELECT 'CustomerOwed'::text,
           ('Sale #' || so.watersaleid)::text,
           COALESCE(cu.name, 'Walk-in customer')::text,
           COALESCE((SELECT string_agg(COALESCE(p.name, 'Product') || ' x ' || trim_scale(si.quantity::numeric), ', ')
                     FROM watersaleitems si LEFT JOIN waterproducts p ON p.waterproductid = si.waterproductid
                     WHERE si.watersaleid = so.watersaleid), 'Sale')::text,
           so.saledate,
           so.totalamount::numeric(14,2),
           (so.totalamount - so.owed)::numeric(14,2),
           so.owed::numeric(14,2)
    FROM   sale_owed so
    LEFT   JOIN watercustomers cu ON cu.watercustomerid = so.watercustomerid
    WHERE  so.owed > 0.005

    UNION ALL
    -- Customers: credit recorded on a counted driver return, per customer
    SELECT 'CustomerOwed'::text,
           ('Return #' || cr.waterdriverreturnid)::text,
           COALESCE(cu.name, NULLIF(btrim(cs.customerlabel), ''), 'Customer')::text,
           ('Delivery by ' || cr.drivername)::text,
           cr.returndate,
           cs.totalamount::numeric(14,2),
           (COALESCE(cs.cashpaid, 0) + COALESCE(cs.momopaid, 0) + COALESCE(cs.bankpaid, 0))::numeric(14,2),
           cs.creditamount::numeric(14,2)
    FROM   counted_returns cr
    JOIN   waterdriverreturncustomersales cs ON cs.waterdriverreturnid = cr.waterdriverreturnid
    LEFT   JOIN watercustomers cu ON cu.watercustomerid = cs.watercustomerid
    WHERE  COALESCE(cs.creditamount, 0) > 0.005

    UNION ALL
    -- Customers: driver credit not split by customer (the return's credit
    -- amount less what its customer lines carry)
    SELECT 'CustomerOwed'::text,
           ('Return #' || cr.waterdriverreturnid)::text,
           'Not assigned to a customer'::text,
           ('Credit sales on delivery by ' || cr.drivername)::text,
           cr.returndate,
           x.unassigned::numeric(14,2),
           0::numeric(14,2),
           x.unassigned::numeric(14,2)
    FROM   counted_returns cr
    CROSS  JOIN LATERAL (
               SELECT COALESCE(cr.creditsalesamount, 0)
                    - COALESCE((SELECT SUM(cs.creditamount) FROM waterdriverreturncustomersales cs
                                WHERE cs.waterdriverreturnid = cr.waterdriverreturnid), 0) AS unassigned) x
    WHERE  x.unassigned > 0.005

    UNION ALL
    -- Suppliers: bills dated today not paid by the end of it
    SELECT 'SupplierUnpaid'::text, ('Expense #' || d.docid)::text, d.supplier::text, d.label::text,
           d.expensedate, d.total::numeric(14,2),
           LEAST(d.paidonentry + d.paidbyend, d.total)::numeric(14,2),
           (d.total - d.paidonentry - d.paidbyend)::numeric(14,2)
    FROM   exp_docs d
    WHERE  d.expensedate >= v_start AND d.expensedate < v_end
      AND  d.total - d.paidonentry - d.paidbyend > 0.005

    UNION ALL
    SELECT 'SupplierUnpaid'::text, ('Purchase #' || d.docid)::text, d.supplier::text, d.label::text,
           d.purchasedate, d.total::numeric(14,2),
           LEAST(d.paidonentry + d.paidbyend, d.total)::numeric(14,2),
           (d.total - d.paidonentry - d.paidbyend)::numeric(14,2)
    FROM   pur_docs d
    WHERE  d.purchasedate >= v_start AND d.purchasedate < v_end
      AND  d.total - d.paidonentry - d.paidbyend > 0.005

    UNION ALL
    -- Suppliers: cash paid today on bills from EARLIER days (in today's
    -- Total expenses, so it explains a bigger figure than today's bills)
    SELECT 'SupplierPaidToday'::text,
           (CASE a.documenttype WHEN 'Expense' THEN 'Expense #' ELSE 'Purchase #' END || a.documentid)::text,
           COALESCE(su.suppliername, 'Supplier')::text,
           COALESCE(ed.label, pd.label, a.documenttype)::text,
           a.paymentdate,
           SUM(a.amountapplied)::numeric(14,2),
           SUM(a.amountapplied)::numeric(14,2),
           0::numeric(14,2)
    FROM   allocs a
    LEFT   JOIN watersuppliers su ON su.watersupplierid = a.supplierid
    LEFT   JOIN exp_docs ed ON a.documenttype = 'Expense' AND ed.docid = a.documentid
    LEFT   JOIN pur_docs pd ON a.documenttype = 'RawMaterialPurchase' AND pd.docid = a.documentid
    WHERE  NOT a.fromcredit
      AND  a.paymentdate >= v_start AND a.paymentdate < v_end
      AND  COALESCE(ed.expensedate, pd.purchasedate) < v_start
      -- an expense that is no longer approved is not in gen_exp either
      AND  (a.documenttype <> 'Expense' OR ed.docid IS NOT NULL)
    GROUP  BY a.documenttype, a.documentid, su.suppliername, ed.label, pd.label, a.paymentdate

    ORDER  BY 1, 5, 2;
END;
$function$;

COMMIT;
