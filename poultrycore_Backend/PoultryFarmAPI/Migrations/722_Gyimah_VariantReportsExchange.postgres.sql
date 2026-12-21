-- =============================================================================
-- 722_Gyimah_VariantReportsExchange.postgres.sql
-- Generic Phase 3 (part 2):
--   1. spgenericvariant_performance: one row per product for the variant and
--      product-family reports, built from the same sources as the P&L
--      (fngenericpnl_lines for cost of goods sold; sale revenue = total - tax,
--      split over the sale's lines; returns per line) and the cost layers for
--      stock. Families are summed on screen from these rows: a family never
--      holds its own figures. Optional project filter through the existing
--      project key shares (revenue, cost) and layer scopes (stock).
--   2. Exchange: on an approved sale, return chosen items and sell the
--      replacement in one step. The return uses spgenericsale_return; the new
--      sale uses spgenericsale_insert/approve; the two are linked.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Variant performance
-- ---------------------------------------------------------------------------
-- p_projectid: NULL = whole company, 0 = General (not in a project), n = that project.
CREATE OR REPLACE FUNCTION spgenericvariant_performance(p_farmid text, p_from date, p_to date, p_projectid integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE v_from date := COALESCE(p_from, '1900-01-01'::date); v_to date := COALESCE(p_to, (now() AT TIME ZONE 'utc')::date);
BEGIN
    RETURN (
    WITH sales AS (
        SELECT s.genericsaleid, s.saledate::date AS day, s.totalamount - COALESCE(s.taxamount, 0) AS revenue
        FROM genericsales s
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND NOT COALESCE(s.isdeleted, false)
          AND s.saledate >= v_from AND s.saledate < v_to + 1
    ), lines AS (
        SELECT i.genericsaleid, i.genericproductid, i.itemtype,
               i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1) AS baseqty,
               GREATEST(COALESCE(i.linetotal, 0) - CASE WHEN i.taxinclusive THEN COALESCE(i.taxamount, 0) ELSE 0 END, 0) AS net
        FROM genericsaleitems i JOIN sales s USING (genericsaleid)
    ), saletot AS (
        SELECT genericsaleid, sum(net) AS net FROM lines GROUP BY genericsaleid
    ), share AS (
        -- project share of each sale's product; whole company = 1
        SELECT l.genericsaleid, l.genericproductid,
               CASE WHEN p_projectid IS NULL THEN 1
                    WHEN p_projectid = 0 THEN 1 - COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                                           WHERE k.keytype = 'SaleProduct' AND k.keyid = l.genericsaleid AND k.productid = l.genericproductid), 0)
                    ELSE COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                   WHERE k.keytype = 'SaleProduct' AND k.keyid = l.genericsaleid AND k.productid = l.genericproductid
                                     AND k.projectid = p_projectid), 0) END AS share
        FROM (SELECT DISTINCT genericsaleid, genericproductid FROM lines WHERE itemtype = 'Product') l
    ), sold AS (
        SELECT l.genericproductid,
               sum(l.baseqty * sh.share) AS qty,
               sum(CASE WHEN st.net > 0 THEN s.revenue * l.net / st.net ELSE 0 END * sh.share) AS revenue,
               count(DISTINCT l.genericsaleid) FILTER (WHERE sh.share > 0) AS salecount,
               max(s.day) FILTER (WHERE sh.share > 0) AS lastsale
        FROM lines l JOIN sales s USING (genericsaleid) JOIN saletot st USING (genericsaleid)
        JOIN share sh ON sh.genericsaleid = l.genericsaleid AND sh.genericproductid = l.genericproductid
        WHERE l.itemtype = 'Product'
        GROUP BY l.genericproductid
    ), returned AS (
        SELECT i.genericproductid, sum(rl.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1)) AS qty, sum(rl.revenueamount) AS revenue
        FROM genericsalereturnlines rl
        JOIN genericsalereturns r ON r.salereturnid = rl.salereturnid
        JOIN genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid
        JOIN genericsaleitems i ON i.genericsaleitemid = rl.genericsaleitemid
        WHERE r.farmid = p_farmid AND s.status = 'Approved' AND NOT COALESCE(s.isdeleted, false)
          AND r.returndate >= v_from AND r.returndate < v_to + 1 AND i.genericproductid IS NOT NULL
          AND (p_projectid IS NULL)          -- returns are company-wide only
        GROUP BY i.genericproductid
    ), cogs AS (
        SELECT x.productid AS genericproductid,
               sum(x.amount * CASE WHEN p_projectid IS NULL THEN 1
                                   WHEN p_projectid = 0 THEN 1 - COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                        WHERE k.keytype = 'SaleProduct' AND k.keyid = x.keyid AND k.productid = x.productid), 0)
                                   ELSE COALESCE((SELECT sum(k.share) FROM fngenericproject_keyshares(p_farmid) k
                                        WHERE k.keytype = 'SaleProduct' AND k.keyid = x.keyid AND k.productid = x.productid AND k.projectid = p_projectid), 0) END) AS cost
        FROM fngenericpnl_lines(p_farmid, v_from, v_to) x
        WHERE x.section = 'direct' AND x.productid IS NOT NULL AND x.line <> 'Inventory purchases'
        GROUP BY x.productid
    ), bought AS (
        SELECT i.genericproductid, sum(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1)) AS qty, sum(i.linetotal) AS cost
        FROM genericpurchaseitems i JOIN genericpurchases pu ON pu.genericpurchaseid = i.genericpurchaseid
        WHERE pu.farmid = p_farmid AND pu.status = 'Approved' AND NOT COALESCE(pu.isdeleted, false)
          AND pu.purchasedate >= v_from AND pu.purchasedate < v_to + 1 AND p_projectid IS NULL
        GROUP BY i.genericproductid
    ), landed AS (
        SELECT (x->>'productId')::integer AS genericproductid, sum((x->>'amount')::numeric) AS amount
        FROM jsonb_array_elements(COALESCE(spgenericinventorycost_reportlines(p_farmid, v_from, v_to), '[]'::jsonb)) x
        WHERE x->>'status' = 'Approved' AND p_projectid IS NULL
        GROUP BY 1
    ), related AS (
        SELECT l.productid AS genericproductid, sum(e.amount * l.share / 100.0) AS amount
        FROM genericexpenseinventorylinks l JOIN genericexpenses e ON e.genericexpenseid = l.expenseid
        WHERE l.farmid = p_farmid AND NOT COALESCE(e.isdeleted, false) AND COALESCE(e.status, 'Approved') = 'Approved'
          AND e.expensedate >= v_from AND e.expensedate < v_to + 1 AND p_projectid IS NULL
        GROUP BY l.productid
    ), stock AS (
        SELECT l.genericproductid, sum(l.remainingquantity) AS qty, sum(l.remainingcost) AS value,
               sum(COALESCE(l.deferredremainingcost, 0)) AS deferred, min(l.acquisitiondate) AS oldest
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.remainingquantity > 0
          AND (p_projectid IS NULL
               OR (p_projectid = 0 AND COALESCE(l.scopekind, 'General') <> 'Project')
               OR (l.scopekind = 'Project' AND l.genericprojectid = p_projectid))
        GROUP BY l.genericproductid
    ), prods AS (
        SELECT p.* FROM genericproducts p
        WHERE p.farmid = p_farmid AND p.isdeleted IS NOT TRUE AND COALESCE(p."ItemType", 'Product') <> 'Service'
          AND (p.genericproductfamilyid IS NOT NULL
               OR p.genericproductid IN (SELECT genericproductid FROM sold UNION SELECT genericproductid FROM stock
                                         UNION SELECT genericproductid FROM cogs UNION SELECT genericproductid FROM bought))
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', p.genericproductid, 'name', p.productname, 'sku', p.sku,
        'familyId', p.genericproductfamilyid, 'familyName', f.name, 'label', fngenericvariant_label(p.genericproductid),
        'values', CASE WHEN p.genericproductfamilyid IS NULL THEN '[]'::jsonb ELSE fngenericvariant_values(p.genericproductid) END,
        'categoryId', p.genericproductcategoryid, 'category', c.name, 'unit', p.unitofmeasure,
        'tracking', COALESCE(p.trackingmethod, 'Quantity'), 'isActive', p.isactive IS NOT FALSE,
        'unitsSold', round(COALESCE(so.qty, 0), 3), 'unitsReturned', round(COALESCE(re.qty, 0), 3),
        'salesCount', COALESCE(so.salecount, 0), 'lastSale', so.lastsale,
        'revenue', round(COALESCE(so.revenue, 0), 2), 'returns', round(COALESCE(re.revenue, 0), 2),
        'netRevenue', round(COALESCE(so.revenue, 0) - COALESCE(re.revenue, 0), 2),
        'cogs', round(COALESCE(cg.cost, 0), 2),
        'grossProfit', round(COALESCE(so.revenue, 0) - COALESCE(re.revenue, 0) - COALESCE(cg.cost, 0), 2),
        'boughtQty', round(COALESCE(bo.qty, 0), 3), 'boughtCost', round(COALESCE(bo.cost, 0), 2),
        'additionalCosts', round(COALESCE(la.amount, 0), 2), 'relatedExpenses', round(COALESCE(rx.amount, 0), 2),
        'stock', round(COALESCE(CASE WHEN p_projectid IS NULL THEN p.currentstock ELSE st.qty END, 0), 3),
        'stockValue', round(COALESCE(st.value, 0), 2), 'deferred', round(COALESCE(st.deferred, 0), 2),
        'oldestStock', st.oldest, 'reorderLevel', COALESCE(p.minimumstockalert, 0))
        ORDER BY COALESCE(f.name, p.productname), fngenericvariant_label(p.genericproductid), p.productname), '[]'::jsonb)
    FROM prods p
    LEFT JOIN genericproductfamilies f ON f.familyid = p.genericproductfamilyid
    LEFT JOIN genericproductcategories c ON c.genericproductcategoryid = p.genericproductcategoryid
    LEFT JOIN sold so ON so.genericproductid = p.genericproductid
    LEFT JOIN returned re ON re.genericproductid = p.genericproductid
    LEFT JOIN cogs cg ON cg.genericproductid = p.genericproductid
    LEFT JOIN bought bo ON bo.genericproductid = p.genericproductid
    LEFT JOIN landed la ON la.genericproductid = p.genericproductid
    LEFT JOIN related rx ON rx.genericproductid = p.genericproductid
    LEFT JOIN stock st ON st.genericproductid = p.genericproductid);
END $$;

-- ---------------------------------------------------------------------------
-- 2. Exchange
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericsaleexchanges (
    exchangeid      serial PRIMARY KEY,
    farmid          text NOT NULL,
    originalsaleid  integer NOT NULL,
    salereturnid    integer NOT NULL,
    newsaleid       integer NOT NULL,
    exchangedate    timestamp NOT NULL,
    returnedvalue   numeric NOT NULL DEFAULT 0,
    newsaletotal    numeric NOT NULL DEFAULT 0,
    creditapplied   numeric NOT NULL DEFAULT 0,     -- the returned value used towards the new sale
    amountpaid      numeric NOT NULL DEFAULT 0,
    refunded        numeric NOT NULL DEFAULT 0,
    reason          text,
    requestkey      text,
    createdby       text,
    createdat       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsaleexchanges_request ON genericsaleexchanges (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericsaleexchanges_original ON genericsaleexchanges (originalsaleid);
CREATE INDEX IF NOT EXISTS ix_genericsaleexchanges_new ON genericsaleexchanges (newsaleid);

CREATE OR REPLACE FUNCTION fngenericsaleexchange_json(p_exchangeid integer) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('exchangeId', x.exchangeid, 'originalSaleId', x.originalsaleid,
        'originalReceipt', COALESCE(NULLIF(o.receiptnumber, ''), 'Sale #' || o.genericsaleid),
        'returnId', x.salereturnid, 'returnReference', fngenericsalereturn_reference(x.salereturnid),
        'newSaleId', x.newsaleid, 'newReceipt', COALESCE(NULLIF(n.receiptnumber, ''), 'Sale #' || n.genericsaleid),
        'date', x.exchangedate, 'returnedValue', x.returnedvalue, 'newSaleTotal', x.newsaletotal,
        'valueUsed', x.creditapplied, 'amountPaid', x.amountpaid, 'refunded', x.refunded,
        'stillOwed', COALESCE(n.balance, 0),
        'reason', x.reason, 'by', x.createdby)
    FROM genericsaleexchanges x
    JOIN genericsales o ON o.genericsaleid = x.originalsaleid
    JOIN genericsales n ON n.genericsaleid = x.newsaleid
    WHERE x.exchangeid = p_exchangeid
$$;

CREATE OR REPLACE FUNCTION spgenericsale_exchanges(p_farmid text, p_saleid integer) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsaleexchange_json(x.exchangeid) ORDER BY x.exchangeid), '[]'::jsonb)
    FROM genericsaleexchanges x WHERE x.farmid = p_farmid AND (x.originalsaleid = p_saleid OR x.newsaleid = p_saleid)
$$;

-- input: {date, reason, requestKey, returnLines:[{saleItemId, quantity, condition, tracking}],
--         items:[sale items, as for a new sale], amountPaid, paymentMethod, cashAccountId}
-- amountPaid is the EXTRA money the customer hands over (0 when the new items cost the same or less).
-- How the returned value pays for the new items, using only the existing return and sale paths:
--   * the old sale was paid (and not yet refunded) at least as much as the returned value:
--     the return is a refund through cashAccountId and that same money pays the new sale
--     (cash shows "refund" and "payment" lines that net to the extra paid);
--   * otherwise (old sale still owed): the return takes the value off what is owed on the old
--     sale, and the new sale is paid with amountPaid only; anything not paid is owed as usual.
-- If the new items cost less than the returned value, the difference is refunded (refund path)
-- or stays off the old sale's debt (credit path). One transaction; p_preview keeps nothing.
CREATE OR REPLACE FUNCTION spgenericsale_exchange(p_farmid text, p_saleid integer, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    s genericsales%ROWTYPE; n genericsales%ROWTYPE; v_key text := NULLIF(btrim(p_input->>'requestKey'), ''); v_id integer;
    v_prev jsonb; v_retid integer; v_newid integer; v_value numeric; v_paidold numeric; v_refundpath boolean;
    v_extra numeric := COALESCE(NULLIF(p_input->>'amountPaid', '')::numeric, 0); v_pay numeric; v_refund numeric := 0;
    v_acct integer := NULLIF(p_input->>'cashAccountId', '')::integer; v_date timestamp; v_res jsonb;
    v_reason text := btrim(COALESCE(p_input->>'reason', '')); v_method text := COALESCE(NULLIF(p_input->>'paymentMethod', ''), 'Cash');
BEGIN
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT exchangeid INTO v_id FROM genericsaleexchanges WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN fngenericsaleexchange_json(v_id) || '{"duplicate": true}'::jsonb; END IF;
    END IF;
    SELECT * INTO s FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid AND NOT COALESCE(isdeleted, false) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That sale was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF s.status <> 'Approved' THEN RAISE EXCEPTION 'Only an approved sale can be exchanged.' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_typeof(p_input->'items') <> 'array' OR jsonb_array_length(p_input->'items') = 0 THEN
        RAISE EXCEPTION 'ExchangeItems: Choose what the customer takes instead.' USING ERRCODE = 'P0001';
    END IF;
    IF v_extra < 0 THEN RAISE EXCEPTION 'ExchangePaid: The extra amount paid cannot be negative.' USING ERRCODE = 'P0001'; END IF;
    v_date := COALESCE(NULLIF(p_input->>'date', '')::timestamp, (now() AT TIME ZONE 'utc'));
    IF length(v_reason) < 3 THEN v_reason := 'Exchange'; END IF;

    BEGIN
        -- what the returned items are worth (the return's own figures), worked out without keeping anything
        v_prev := spgenericsale_return(p_farmid, p_saleid, jsonb_build_object('date', v_date, 'reason', v_reason,
                      'lines', p_input->'returnLines', 'handling', CASE WHEN s.genericcustomerid IS NULL THEN 'Refund' ELSE 'Credit' END,
                      'cashAccountId', v_acct), p_by, true);
        v_value := COALESCE((v_prev->>'creditAmount')::numeric, (v_prev->>'creditamount')::numeric,
                            (SELECT sum((x->>'creditAmount')::numeric) FROM jsonb_array_elements(v_prev->'lines') x), 0);
        v_paidold := GREATEST(s.totalamount - COALESCE(s.balance, 0), 0)
                   - COALESCE((SELECT SUM(r.creditamount) FROM genericsalereturns r
                               WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid AND r.handling = 'Refund'), 0);
        v_refundpath := s.genericcustomerid IS NULL OR v_paidold + 0.005 >= v_value;
        IF v_refundpath AND v_acct IS NULL THEN
            RAISE EXCEPTION 'ExchangeAccount: Choose the cash account (till) the exchange goes through.' USING ERRCODE = 'P0001';
        END IF;

        -- 1. the items coming back
        v_prev := spgenericsale_return(p_farmid, p_saleid, jsonb_build_object(
                    'date', v_date, 'reason', v_reason, 'lines', p_input->'returnLines',
                    'handling', CASE WHEN v_refundpath THEN 'Refund' ELSE 'Credit' END, 'cashAccountId', v_acct,
                    'notes', 'Exchange', 'requestKey', CASE WHEN v_key IS NULL THEN NULL ELSE v_key || ':return' END), p_by, false);
        v_retid := (SELECT max(salereturnid) FROM genericsalereturns WHERE farmid = p_farmid AND genericsaleid = p_saleid);
        v_value := (SELECT creditamount FROM genericsalereturns WHERE salereturnid = v_retid);

        -- 2. the replacement sale (same customer, same kind of sale), paid with the refunded value + the extra
        v_newid := spgenericsale_insert(p_farmid, v_date, s.genericcustomerid, s.branchid, COALESCE(s.salestype, 'WalkInSale'), s.saleschannel,
                       s.salespersonstaffid, 0, 0, 0, v_method, v_acct, NULL,
                       'Exchange for ' || COALESCE(NULLIF(s.receiptnumber, ''), 'sale #' || s.genericsaleid) || ' -- ' || v_reason,
                       p_by, p_input->'items', 0, (SELECT bool_or(i.taxinclusive) FROM genericsaleitems i WHERE i.genericsaleid = s.genericsaleid));
        SELECT * INTO n FROM genericsales WHERE genericsaleid = v_newid;
        IF v_refundpath THEN
            v_pay := LEAST(v_value, n.totalamount) + v_extra;
            v_refund := GREATEST(v_value - n.totalamount, 0);     -- what really goes back to the customer
        ELSE
            v_pay := v_extra;
        END IF;
        IF v_pay > n.totalamount + 0.005 THEN
            RAISE EXCEPTION 'ExchangePaid: Only % is left to pay after the % for the returned items.',
                trim(to_char(GREATEST(n.totalamount - CASE WHEN v_refundpath THEN LEAST(v_value, n.totalamount) ELSE 0 END, 0), 'FM999999990.00')),
                trim(to_char(v_value, 'FM999999990.00')) USING ERRCODE = 'P0001';
        END IF;
        IF s.genericcustomerid IS NULL AND v_pay + 0.005 < n.totalamount THEN
            RAISE EXCEPTION 'ExchangePaid: A walk-in customer pays in full: % more is due.',
                trim(to_char(n.totalamount - v_pay, 'FM999999990.00')) USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericsales SET amountpaid = v_pay, genericcashaccountid = CASE WHEN v_pay > 0 THEN v_acct ELSE genericcashaccountid END
        WHERE genericsaleid = v_newid;
        PERFORM spgenericsale_approve(v_newid, p_farmid, p_by);
        SELECT * INTO n FROM genericsales WHERE genericsaleid = v_newid;

        INSERT INTO genericsaleexchanges (farmid, originalsaleid, salereturnid, newsaleid, exchangedate, returnedvalue, newsaletotal,
                                          creditapplied, amountpaid, refunded, reason, requestkey, createdby)
        VALUES (p_farmid, p_saleid, v_retid, v_newid, v_date, v_value, n.totalamount,
                CASE WHEN v_refundpath THEN LEAST(v_value, n.totalamount) ELSE v_value END, v_extra, v_refund, v_reason, v_key, p_by)
        RETURNING exchangeid INTO v_id;
        v_res := fngenericsaleexchange_json(v_id) || jsonb_build_object('walkIn', s.genericcustomerid IS NULL,
                    'method', CASE WHEN v_refundpath THEN 'RefundAndPay' ELSE 'OffOldDebt' END,
                    'newSaleBalance', COALESCE(n.balance, 0));
        IF p_preview THEN RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW'; END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'exchangeId', NULL, 'newSaleId', NULL, 'returnId', NULL);
    END;
    RETURN v_res || jsonb_build_object('preview', false);
END $$;
