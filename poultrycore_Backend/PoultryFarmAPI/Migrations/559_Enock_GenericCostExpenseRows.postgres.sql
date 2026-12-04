-- =============================================================================
-- 559_Enock_GenericCostExpenseRows.postgres.sql
--
-- Generic inventory cost reaches the P&L the way Poultry's does (266): as
-- automatic NON-CASH rows on the Expenses page, not as a figure the P&L works
-- out on its own. Decision (user, 2026-12-04): "make it match poultry", full
-- match -- a deferred purchase line puts nothing on the Expenses page, and the
-- stock's cost appears there when it is sold / used / lost / delivered.
--
-- From each company's cutover (558), and only for stock taken out from then:
--
--   * PURCHASE ROW = only the part expensed at purchase. The approved purchase's
--     own Expenses row (517/519, sourcetype 'Purchase') is cut to its expensed
--     share; a fully deferred purchase's row becomes 0 and is hidden from the
--     Expenses list. Its "paid" figure is scaled the same way. Cash, supplier
--     balance and the purchase itself are untouched.
--   * COST ROWS, one per document, written by the stock-movement trigger:
--         Sale                 'GenericSaleCost'           Cost of Goods Sold
--         Delivery             'GenericDeliveryCost'       Cost of Goods Sold
--         Internal use         'GenericInternalUsageCost'  Internal Use
--         Stock adjustment     'GenericStockLossCost'      Stock Losses & Adjustments
--         anything else        'GenericStockCost'          Stock Used
--     paymentmethod 'NonCash', Approved, already paid -- the same marker
--     depreciation and wages-owed use, so Cash Flow, payables and Financial
--     Activity's cash side already skip it. The amount is what the document's
--     stock draws put on the P&L (the deferred cost; 0 for stock expensed at
--     purchase -- never twice), net of returns.
--   * ONE ROW, KEPT CURRENT. Poultry appends compensating rows; Generic cannot:
--     ux_genericexpenses_farmsource_active allows one active row per
--     (sourcetype, sourceid). So a return / edit / reversal UPDATES the row to
--     the document's current figure, and a document whose figure falls to 0
--     (e.g. a reversed sale) has its row cancelled -- the same way a reversed
--     sale leaves the P&L on its own date.
--   * Internal use posted from the cutover no longer writes its old full-cost
--     'GenericInternalUsage' row (which the P&L ignored): the cost row replaces it.
--   * Readers: fngenericpnl_lines and fngenericfa_events read the rows;
--     the daily closing skips them (no cash); the P&L breakdown counts them;
--     projects: internal-use cost follows its usage, sale cost follows its sale.
--
-- Rebuilt from the LIVE bodies (pg_get_functiondef, dev 2026-12-04). Idempotent.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------- mapping ---

DROP FUNCTION IF EXISTS public.fngenericcost_recognitionevents(text);

CREATE OR REPLACE FUNCTION public.fngenericcost_expensesource(p_referencetype text, p_referenceid integer)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE
        WHEN p_referencetype IN ('Purchase', 'BaleOpening') THEN NULL   -- not a P&L event
        WHEN p_referenceid IS NULL                          THEN 'GenericStockCost'
        WHEN p_referencetype = 'Sale'                       THEN 'GenericSaleCost'
        WHEN p_referencetype = 'GenericDelivery'            THEN 'GenericDeliveryCost'
        WHEN p_referencetype = 'GenericInternalUsage'       THEN 'GenericInternalUsageCost'
        WHEN p_referencetype = 'Adjustment'                 THEN 'GenericStockLossCost'
        ELSE 'GenericStockCost' END;
$$;

COMMENT ON FUNCTION public.fngenericcost_expensesource(text, integer) IS
    '559: the Expenses sourcetype a stock document''s recognised cost is written under (NULL = never).';

CREATE OR REPLACE FUNCTION public.fngenericcost_iscostrow(p_sourcetype text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(p_sourcetype, '') IN ('GenericSaleCost', 'GenericDeliveryCost', 'GenericInternalUsageCost',
                                          'GenericStockLossCost', 'GenericStockCost');
$$;

COMMENT ON FUNCTION public.fngenericcost_iscostrow(text) IS
    '559: true for the automatic non-cash inventory-cost rows on the Expenses page.';

-- Every recognised-cost event, with the document it belongs to. An allocation's
-- ORIGIN is itself, or for a Settle the provisional draw it trues up; the
-- origin's stock-out date decides the cutover and, for documents without a
-- reference of their own ('GenericStockCost'), is the document.
CREATE OR REPLACE FUNCTION public.fngenericcost_recognitionevents(p_farmid text, p_sourcetype text DEFAULT NULL, p_sourceid integer DEFAULT NULL)
RETURNS TABLE(sourcetype text, sourceid integer, referencetype text, referenceid integer,
              origindate timestamp, eventdate timestamp, amount numeric)
LANGUAGE sql STABLE AS $$
    WITH al AS (
        SELECT a.genericcostallocationid AS id, a.referencetype, a.referenceid, a.recognizedcost,
               om.genericstockmovementid AS originmovement, om.movementdate AS origindate,
               cm.movementdate AS eventdate,
               public.fngenericcost_expensesource(a.referencetype, a.referenceid) AS src
        FROM   genericcostallocations a
        JOIN   genericcostallocations o ON o.genericcostallocationid = CASE WHEN a.kind = 'Settle' THEN a.settlesallocationid
                                                                            ELSE a.genericcostallocationid END
        JOIN   genericstockmovements om ON om.genericstockmovementid = o.consumermovementid
        JOIN   genericstockmovements cm ON cm.genericstockmovementid = a.consumermovementid
        WHERE  a.farmid = p_farmid AND a.kind IN ('Draw', 'Provisional', 'Settle')
          AND  (p_sourceid IS NULL
                OR (p_sourcetype = 'GenericStockCost' AND o.consumermovementid = p_sourceid)
                OR (p_sourcetype <> 'GenericStockCost' AND a.referenceid = p_sourceid))
    )
    SELECT al.src, CASE WHEN al.src = 'GenericStockCost' THEN al.originmovement ELSE al.referenceid END,
           al.referencetype, al.referenceid, al.origindate, al.eventdate, al.recognizedcost
    FROM   al WHERE al.src IS NOT NULL AND (p_sourcetype IS NULL OR al.src = p_sourcetype)
    UNION ALL
    SELECT al.src, CASE WHEN al.src = 'GenericStockCost' THEN al.originmovement ELSE al.referenceid END,
           al.referencetype, al.referenceid, al.origindate, rm.movementdate, -r.recognizedcost
    FROM   genericcostrestorations r
    JOIN   al ON al.id = r.genericcostallocationid
    JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
    WHERE  al.src IS NOT NULL AND (p_sourcetype IS NULL OR al.src = p_sourcetype);
$$;

CREATE OR REPLACE FUNCTION public.spgenericexpensecategory_ensurenamed(p_farmid text, p_name text, p_description text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    SELECT c.genericexpensecategoryid INTO v_id FROM genericexpensecategories c
    WHERE  c.farmid = p_farmid AND lower(c.name) = lower(p_name) AND COALESCE(c.isdeleted, FALSE) = FALSE
    ORDER  BY c.genericexpensecategoryid LIMIT 1;
    IF v_id IS NULL THEN
        INSERT INTO genericexpensecategories (farmid, name, description)
        VALUES (p_farmid, p_name, p_description) RETURNING genericexpensecategoryid INTO v_id;
    END IF;
    RETURN v_id;
END $$;

-- ----------------------------------------------- one document's cost row ---

CREATE OR REPLACE FUNCTION public.spgenericcost_syncexpense(p_farmid text, p_sourcetype text, p_sourceid integer, p_by text DEFAULT NULL)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_cut    date := public.fngenericcost_cutover(p_farmid);
    v_target numeric;
    v_date   timestamp;
    v_rt     text;
    v_rid    integer;
    v_e      genericexpenses%ROWTYPE;
    v_cat    integer;
    v_label  text;
BEGIN
    IF p_sourcetype IS NULL OR p_sourceid IS NULL THEN RETURN 0; END IF;

    SELECT ROUND(COALESCE(SUM(x.amount), 0), 2), MIN(x.origindate), MIN(x.referencetype), MIN(x.referenceid)
    INTO   v_target, v_date, v_rt, v_rid
    FROM   public.fngenericcost_recognitionevents(p_farmid, p_sourcetype, p_sourceid) x
    WHERE  x.sourcetype = p_sourcetype AND x.sourceid = p_sourceid
      AND  x.origindate::date >= v_cut;

    SELECT * INTO v_e FROM genericexpenses e
    WHERE  e.farmid = p_farmid AND e.sourcetype = p_sourcetype AND e.sourceid = p_sourceid AND e.isdeleted = FALSE
    FOR UPDATE;

    IF v_e.genericexpenseid IS NOT NULL THEN
        IF v_target = 0 THEN
            -- nothing of this document's stock cost is left on the P&L (all
            -- returned / reversed): the row goes, like the sale itself.
            UPDATE genericexpenses
            SET    isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc'),
                   notes = COALESCE(notes, '') || ' [stock returned -- no cost left]'
            WHERE  genericexpenseid = v_e.genericexpenseid;
        ELSIF v_e.amount IS DISTINCT FROM v_target THEN
            UPDATE genericexpenses
            SET    amount = v_target, amountpaid = v_target, updatedat = (now() at time zone 'utc')
            WHERE  genericexpenseid = v_e.genericexpenseid;
        END IF;
        RETURN v_target;
    END IF;

    IF v_target = 0 THEN RETURN 0; END IF;

    v_cat := CASE p_sourcetype
        WHEN 'GenericInternalUsageCost' THEN public.spgenericexpensecategory_ensureinternaluse(p_farmid)
        WHEN 'GenericStockLossCost' THEN public.spgenericexpensecategory_ensurenamed(p_farmid, 'Stock Losses & Adjustments',
             'Automatic: cost of stock lost, damaged or written off (deferred inventory).')
        WHEN 'GenericStockCost' THEN public.spgenericexpensecategory_ensurenamed(p_farmid, 'Stock Used',
             'Automatic: cost of stock used (deferred inventory).')
        ELSE public.spgenericexpensecategory_ensurenamed(p_farmid, 'Cost of Goods Sold',
             'Automatic: cost of the stock sold or delivered (deferred inventory).') END;
    v_label := public.fngenericcost_label(NULL, v_rt, v_rid, NULL);

    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                 genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                 sourcetype, sourceid, amountpaid, branchid)
    VALUES (p_farmid, v_date, v_cat,
            left(CASE p_sourcetype
                     WHEN 'GenericSaleCost'          THEN 'Cost of goods sold: '
                     WHEN 'GenericDeliveryCost'      THEN 'Cost of goods delivered: '
                     WHEN 'GenericInternalUsageCost' THEN 'Stock used internally: '
                     WHEN 'GenericStockLossCost'     THEN 'Stock lost / adjusted: '
                     ELSE 'Stock used: ' END || COALESCE(v_label, 'stock'), 500),
            v_target, 'NonCash', NULL, 'Approved',
            'Non-cash: cost of deferred stock reaching the P&L. Made automatically; changes with the document.',
            COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
            p_sourcetype, p_sourceid, v_target,
            CASE WHEN p_sourcetype = 'GenericSaleCost'
                 THEN (SELECT s.branchid FROM genericsales s WHERE s.genericsaleid = p_sourceid AND s.farmid = p_farmid) END);
    RETURN v_target;
END $$;

COMMENT ON FUNCTION public.spgenericcost_syncexpense(text, text, integer, text) IS
    '559: makes the document''s automatic NonCash cost row equal what its stock draws put on the P&L '
    '(from the cutover), inserting, updating or cancelling it. Re-runnable.';

-- every document one stock movement touched (its own draws, the provisional
-- draws it settled, the draws it gave back)
CREATE OR REPLACE FUNCTION public.spgenericcost_syncmovementexpenses(p_movementid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    m   genericstockmovements%ROWTYPE;
    v_d record;
BEGIN
    SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = p_movementid;
    IF NOT FOUND THEN RETURN; END IF;
    FOR v_d IN
        SELECT DISTINCT x.src, x.srcid FROM (
            SELECT public.fngenericcost_expensesource(a.referencetype, a.referenceid) AS src,
                   CASE WHEN public.fngenericcost_expensesource(a.referencetype, a.referenceid) = 'GenericStockCost'
                        THEN COALESCE(o.consumermovementid, a.consumermovementid) ELSE a.referenceid END AS srcid
            FROM   genericcostallocations a
            LEFT   JOIN genericcostallocations o ON o.genericcostallocationid = a.settlesallocationid
            WHERE  a.consumermovementid = p_movementid AND a.kind IN ('Draw', 'Provisional', 'Settle')
            UNION
            SELECT public.fngenericcost_expensesource(a.referencetype, a.referenceid),
                   CASE WHEN public.fngenericcost_expensesource(a.referencetype, a.referenceid) = 'GenericStockCost'
                        THEN COALESCE(o.consumermovementid, a.consumermovementid) ELSE a.referenceid END
            FROM   genericcostrestorations r
            JOIN   genericcostallocations a ON a.genericcostallocationid = r.genericcostallocationid
            LEFT   JOIN genericcostallocations o ON o.genericcostallocationid = a.settlesallocationid
            WHERE  r.restoringmovementid = p_movementid) x
        WHERE x.src IS NOT NULL AND x.srcid IS NOT NULL
    LOOP
        PERFORM public.spgenericcost_syncexpense(m.farmid, v_d.src, v_d.srcid, COALESCE(m.approvedby, m.createdby));
    END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.fngenericcost_movement_trg()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    PERFORM public.spgenericcost_processmovement(NEW.genericstockmovementid, false);
    PERFORM public.spgenericcost_syncmovementexpenses(NEW.genericstockmovementid);   -- 559
    RETURN NULL;
END $$;

-- ------------------------------------------- the purchase's own Expenses row ---

CREATE OR REPLACE FUNCTION public.spgenericcost_syncpurchaseexpense(p_purchaseid integer)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    pu       genericpurchases%ROWTYPE;
    v_e      genericexpenses%ROWTYPE;
    v_full   numeric;
    v_def    numeric;
    v_lines  numeric;
    v_amount numeric;
    v_paid   numeric;
    v_prev   text;
BEGIN
    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = p_purchaseid;
    IF NOT FOUND OR pu.genericexpenseid IS NULL OR pu.status <> 'Approved' THEN RETURN NULL; END IF;
    SELECT * INTO v_e FROM genericexpenses WHERE genericexpenseid = pu.genericexpenseid;
    IF NOT FOUND OR v_e.isdeleted OR v_e.status <> 'Approved' OR v_e.expensereversalid IS NOT NULL
       OR v_e.expensedate::date < public.fngenericcost_cutover(pu.farmid) THEN
        RETURN NULL;   -- before the cutover the purchase stays expensed in full
    END IF;

    v_full := COALESCE(pu.totalamount, COALESCE(pu.amountpaid, 0) + COALESCE(pu.balance, 0));
    SELECT COALESCE(SUM(l.deferredtotalcost), 0) INTO v_def FROM genericcostlayers l
    WHERE  l.farmid = pu.farmid AND l.purchaseid = pu.genericpurchaseid AND l.sourcetype = 'PurchaseIn';
    SELECT SUM(i.unitcost * i.quantity) INTO v_lines FROM genericpurchaseitems i WHERE i.genericpurchaseid = pu.genericpurchaseid;
    v_amount := GREATEST(v_full - COALESCE(ROUND(v_full * v_def / NULLIF(v_lines, 0), 2), 0), 0);
    v_paid   := CASE WHEN COALESCE(pu.amountpaid, 0) > 0 AND v_full <> 0
                     THEN LEAST(ROUND(pu.amountpaid * v_amount / v_full, 2), v_amount)
                     ELSE v_e.amountpaid END;

    IF v_e.amount IS DISTINCT FROM v_amount OR v_e.amountpaid IS DISTINCT FROM v_paid THEN
        -- the copy row is locked against hand edits (521); this is the system
        v_prev := current_setting('generic.purchase_system', true);
        PERFORM set_config('generic.purchase_system', 'on', true);
        UPDATE genericexpenses
        SET    amount = v_amount, amountpaid = v_paid, updatedat = (now() at time zone 'utc'),
               notes = CASE WHEN v_amount < v_full AND COALESCE(notes, '') NOT LIKE '%[deferred:%'
                            THEN COALESCE(notes || ' ', '') || '[deferred: ' || to_char(v_full - v_amount, 'FM999,999,999,990.00')
                                 || ' reaches the P&L when the stock is sold or used]'
                            ELSE notes END
        WHERE  genericexpenseid = v_e.genericexpenseid;
        PERFORM set_config('generic.purchase_system', COALESCE(v_prev, ''), true);
    END IF;
    RETURN v_amount;
END $$;

COMMENT ON FUNCTION public.spgenericcost_syncpurchaseexpense(integer) IS
    '559: from the cutover an approved purchase''s Expenses row carries only the share expensed at purchase.';

CREATE OR REPLACE FUNCTION public.fngenericcost_purchaseexpense_trg()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_TABLE_NAME = 'genericpurchases' THEN
        PERFORM public.spgenericcost_syncpurchaseexpense(NEW.genericpurchaseid);
    ELSIF NEW.purchaseid IS NOT NULL THEN
        PERFORM public.spgenericcost_syncpurchaseexpense(NEW.purchaseid);
    END IF;
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_genericpurchase_costexpense ON public.genericpurchases;
CREATE TRIGGER trg_genericpurchase_costexpense AFTER UPDATE OF genericexpenseid ON public.genericpurchases
    FOR EACH ROW WHEN (NEW.genericexpenseid IS NOT NULL AND NEW.genericexpenseid IS DISTINCT FROM OLD.genericexpenseid)
    EXECUTE FUNCTION public.fngenericcost_purchaseexpense_trg();

DROP TRIGGER IF EXISTS trg_genericcostlayer_purchaseexpense ON public.genericcostlayers;
CREATE TRIGGER trg_genericcostlayer_purchaseexpense AFTER INSERT ON public.genericcostlayers
    FOR EACH ROW WHEN (NEW.purchaseid IS NOT NULL)
    EXECUTE FUNCTION public.fngenericcost_purchaseexpense_trg();


-- ------------------------------------------------ internal use (217) ---
CREATE OR REPLACE FUNCTION public.spgenericinternalusage_post(p_genericinternalusageid integer, p_farmid text, p_postedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_total  numeric(14,2) := 0;
    v_net    numeric(14,3);
    v_delta  numeric(14,3);
    v_onhand numeric(14,3);
    v_catid  integer;
    v_ref    text;
    r        record;
BEGIN
    SELECT h.status, h.referenceno INTO v_status, v_ref FROM genericinternalusage h
    WHERE  h.genericinternalusageid = p_genericinternalusageid AND h.farmid = p_farmid;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Internal use record % not found.', p_genericinternalusageid;
    END IF;
    IF v_status = 'Posted' THEN RETURN; END IF;
    IF v_status NOT IN ('Draft', 'Reversed') THEN
        RAISE EXCEPTION 'Cannot post a % record.', v_status;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM genericinternalusageitems
                   WHERE genericinternalusageid = p_genericinternalusageid) THEN
        RAISE EXCEPTION 'Add at least one product before posting.';
    END IF;

    -- Fill any blank cost from the product's cost price.
    UPDATE genericinternalusageitems i
    SET    entryunitcost = public.fngenericproductentrycost(p_farmid, i.genericproductid)
    WHERE  i.genericinternalusageid = p_genericinternalusageid
      AND  i.entryunitcost = 0;

    UPDATE genericinternalusageitems
    SET    unitcost  = entryunitcost,          -- factor is always 1 here
           totalcost = ROUND(entryquantity * entryunitcost, 2)
    WHERE  genericinternalusageid = p_genericinternalusageid;

    -- Pre-flight against the ledger, which is the source of truth.
    FOR r IN SELECT i.*, p.productname
             FROM   genericinternalusageitems i
             LEFT   JOIN genericproducts p ON p.genericproductid = i.genericproductid
             WHERE  i.genericinternalusageid = p_genericinternalusageid
    LOOP
        SELECT COALESCE(SUM(m.quantity), 0) INTO v_onhand
        FROM   genericstockmovements m
        WHERE  m.farmid = p_farmid AND m.genericproductid = r.genericproductid;

        IF r.stockquantity > v_onhand THEN
            RAISE EXCEPTION 'Not enough %: % in stock, % needed.',
                COALESCE(r.productname, 'product ' || r.genericproductid), v_onhand, r.stockquantity;
        END IF;
    END LOOP;

    FOR r IN SELECT * FROM genericinternalusageitems
             WHERE genericinternalusageid = p_genericinternalusageid
    LOOP
        -- Migration 179's append-only delta rule, scoped on the generic ledger's
        -- (referencetype, referenceid) pair.
        SELECT COALESCE(SUM(m.quantity), 0) INTO v_net
        FROM   genericstockmovements m
        WHERE  m.farmid = p_farmid
          AND  m.referencetype = 'GenericInternalUsage'
          AND  m.referenceid = p_genericinternalusageid
          AND  m.genericproductid = r.genericproductid;

        v_delta := (-r.stockquantity) - v_net;

        IF v_delta <> 0 THEN
            -- InternalUseOut: reserved in migration 030 and in
            -- GenericStockMovementTypes, unimplemented until now.
            INSERT INTO genericstockmovements
                (farmid, genericproductid, movementdate, movementtype, quantity,
                 unitcost, totalcostvalue, referencetype, referenceid, reason,
                 createdby, approvedby, approvedat, createdat)
            SELECT p_farmid, r.genericproductid, h.usagedate, 'InternalUseOut', v_delta,
                   NULLIF(r.entryunitcost, 0), ROUND(ABS(v_delta) * r.entryunitcost, 2),
                   'GenericInternalUsage', p_genericinternalusageid,
                   'Internal use ' || COALESCE(v_ref, '#' || p_genericinternalusageid::text),
                   p_postedby, p_postedby, (now() at time zone 'utc'), (now() at time zone 'utc')
            FROM   genericinternalusage h
            WHERE  h.genericinternalusageid = p_genericinternalusageid;

            -- The denormalised cache every generic screen reads. Same signed
            -- delta, same shape as spgenericstockadjustment_approve.
            UPDATE genericproducts p
            SET    currentstock = p.currentstock + v_delta,
                   updatedat = (now() at time zone 'utc')
            WHERE  p.genericproductid = r.genericproductid AND p.farmid = p_farmid;
        END IF;
    END LOOP;

    SELECT COALESCE(SUM(totalcost), 0) INTO v_total
    FROM   genericinternalusageitems WHERE genericinternalusageid = p_genericinternalusageid;

    UPDATE genericinternalusage
    SET    status = 'Posted', totalcostvalue = v_total,
           postedby = p_postedby, postedat = (now() at time zone 'utc'),
           -- A re-post is not a reversed record (migration 219). The
           -- reversal survives in the ledger; the header is current state.
           reversedby = NULL, reversedat = NULL, reversalreason = NULL,
           updatedat = (now() at time zone 'utc')
    WHERE  genericinternalusageid = p_genericinternalusageid AND farmid = p_farmid;

    -- Linked non-cash expense: Credit, no cash account, already Approved. Generic
    -- debits cash only when an expense is approved through its own path, which we
    -- never call.
    -- 559: from the cutover the stock's cost reaches the Expenses page as the
    -- automatic 'GenericInternalUsageCost' row (deferred cost only), written by
    -- the stock trigger; this full-cost row is for earlier usage only.
    IF v_total > 0
       AND (SELECT h0.usagedate FROM genericinternalusage h0 WHERE h0.genericinternalusageid = p_genericinternalusageid)::date
           < public.fngenericcost_cutover(p_farmid)
       AND NOT EXISTS (
        SELECT 1 FROM genericexpenses e
        WHERE  e.farmid = p_farmid
          AND  e.sourcetype = 'GenericInternalUsage'
          AND  e.sourceid = p_genericinternalusageid
          AND  COALESCE(e.isdeleted, FALSE) = FALSE)
    THEN
        v_catid := public.spgenericexpensecategory_ensureinternaluse(p_farmid);

        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description,
                                     amount, paymentmethod, genericcashaccountid, status,
                                     notes, createdby, approvedby, approvedat,
                                     sourcetype, sourceid)
        SELECT p_farmid, h.usagedate, v_catid,
               'Internal use: ' || h.category || COALESCE(' - ' || h.recipientname, ''),
               v_total, 'Credit', NULL, 'Approved',
               'Non-cash: stock consumed internally (' || COALESCE(v_ref, '#' || h.genericinternalusageid::text) || ').',
               COALESCE(p_postedby, h.createdby), COALESCE(p_postedby, h.createdby),
               (now() at time zone 'utc'),
               'GenericInternalUsage', p_genericinternalusageid
        FROM   genericinternalusage h
        WHERE  h.genericinternalusageid = p_genericinternalusageid;
    END IF;
END;
$function$;

-- ------------------------------------------------------ daily closing ---
CREATE OR REPLACE FUNCTION public.spgenericdailyclosing_submit(p_genericdailyclosingid integer, p_farmid text, p_actualcashcounted numeric DEFAULT NULL::numeric, p_managernotes text DEFAULT NULL::text, p_differencereason text DEFAULT NULL::text, p_submittedby text DEFAULT NULL::text)
 RETURNS TABLE(genericdailyclosingid integer, farmid text, branchid integer, closingdate date, openingcash numeric, totalsales numeric, totalcustomerpayments numeric, totalcashin numeric, totalexpenses numeric, totalpurchasespaid numeric, totalsupplierpayments numeric, totalpayrollpaid numeric, totalcashout numeric, expectedcash numeric, actualcashcounted numeric, cashdifference numeric, creditsales numeric, customerdebttotal numeric, supplierdebttotal numeric, inventoryadjustmentscount integer, managernotes text, differencereason text, status text, createdby text, submittedby text, submittedat timestamp without time zone, approvedby text, approvedat timestamp without time zone, rejectionreason text, createdat timestamp without time zone, updatedat timestamp without time zone)
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text;
    v_closingdate date;
    v_branchid integer;
    v_openingcash numeric;
    v_daystart timestamp;
    v_dayend timestamp;
    v_totalsales numeric;
    v_creditsales numeric;
    v_totalcustomerpayments numeric;
    v_totalexpenses numeric;
    v_totalpurchasespaid numeric;
    v_totalsupplierpayments numeric;
    v_totalcashin numeric;
    v_totalcashout numeric;
    v_customerdebttotal numeric;
    v_supplierdebttotal numeric;
    v_inventoryadjustmentscount integer;
    v_expectedcash numeric;
    v_actualcash numeric;
    v_cashdiff numeric;
BEGIN
    SELECT dc.status, dc.closingdate, dc.branchid, dc.openingcash
    INTO   v_status, v_closingdate, v_branchid, v_openingcash
    FROM   genericdailyclosings dc
    WHERE  dc.genericdailyclosingid = p_genericdailyclosingid AND dc.farmid = p_farmid
    LIMIT 1;

    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Daily closing % not found.', p_genericdailyclosingid;
    END IF;
    IF v_status NOT IN ('Draft', 'Submitted') THEN
        RAISE EXCEPTION 'Daily closing cannot be (re-)submitted from status %.', v_status;
    END IF;

    v_daystart := v_closingdate::timestamp;
    v_dayend   := v_daystart + make_interval(days => 1);

    -- 1. Total sales (Approved sale TotalAmounts for the date)
    v_totalsales := COALESCE((
        SELECT SUM(s.totalamount)
        FROM   genericsales s
        WHERE  s.farmid = p_farmid AND s.status = 'Approved' AND s.isdeleted = FALSE
           AND s.saledate >= v_daystart AND s.saledate < v_dayend
           AND (v_branchid IS NULL OR s.branchid = v_branchid)
    ), 0);

    -- 2. Credit portion of today's sales (Balance > 0)
    v_creditsales := COALESCE((
        SELECT SUM(s.balance + COALESCE((SELECT SUM(ca.amountapplied)   -- 489: paid later through allocations
                                          FROM   customerpaymentallocation ca
                                          WHERE  ca.module = 'generic' AND ca.farmid = s.farmid
                                            AND  ca.saleid = s.genericsaleid AND ca.status = 'Posted'), 0))
        FROM   genericsales s
        WHERE  s.farmid = p_farmid AND s.status = 'Approved' AND s.isdeleted = FALSE
           AND s.saledate >= v_daystart AND s.saledate < v_dayend
           AND (v_branchid IS NULL OR s.branchid = v_branchid)
    ), 0);

    -- 3. Customer payments received
    v_totalcustomerpayments := COALESCE((
        SELECT SUM(cp.amount)
        FROM   genericcustomerpayments cp
        WHERE  cp.farmid = p_farmid AND cp.status = 'Approved'
           AND cp.paymentdate >= v_daystart AND cp.paymentdate < v_dayend
    ), 0);

    -- 4. Approved expenses for the day
    v_totalexpenses := COALESCE((
        SELECT SUM(e.amount)
        FROM   genericexpenses e
        WHERE  COALESCE(e.sourcetype, '') NOT IN ('GenericInternalUsage', 'GenericPayrollRun')
           AND NOT public.fngenericcost_iscostrow(e.sourcetype)   -- 559: stock cost moves no cash
           AND e.farmid = p_farmid AND e.status = 'Approved' AND e.isdeleted = FALSE
           AND e.expensedate >= v_daystart AND e.expensedate < v_dayend
           AND (v_branchid IS NULL OR e.branchid = v_branchid)
    ), 0);

    -- 5. Cash actually paid out on purchases today
    v_totalpurchasespaid := COALESCE((
        SELECT SUM(pu.amountpaid)
        FROM   genericpurchases pu
        WHERE  pu.farmid = p_farmid AND pu.status = 'Approved' AND pu.isdeleted = FALSE
           AND pu.purchasedate >= v_daystart AND pu.purchasedate < v_dayend
           AND (v_branchid IS NULL OR pu.branchid = v_branchid)
    ), 0);

    -- 6. Supplier payments
    v_totalsupplierpayments := COALESCE((
        SELECT SUM(sp.amount)
        FROM   genericsupplierpayments sp
        WHERE  sp.farmid = p_farmid AND sp.status = 'Approved'
           AND sp.paymentdate >= v_daystart AND sp.paymentdate < v_dayend
    ), 0);

    -- 7. Total cash in / out (from the immutable cash ledger - the truth)
    v_totalcashin := COALESCE((
        SELECT SUM(ct.amount)
        FROM   genericcashtransactions ct
        WHERE  ct.farmid = p_farmid
           AND ct.transactiondate >= v_daystart AND ct.transactiondate < v_dayend
           AND ct.amount > 0
    ), 0);

    v_totalcashout := COALESCE((
        SELECT SUM(-ct.amount)
        FROM   genericcashtransactions ct
        WHERE  ct.farmid = p_farmid
           AND ct.transactiondate >= v_daystart AND ct.transactiondate < v_dayend
           AND ct.amount < 0
    ), 0);

    -- 8. Current customer/supplier debt snapshots
    v_customerdebttotal := COALESCE((
        SELECT SUM(c.currentbalance)
        FROM   genericcustomers c
        WHERE  c.farmid = p_farmid AND c.isdeleted = FALSE AND c.currentbalance > 0
    ), 0);

    v_supplierdebttotal := COALESCE((
        SELECT SUM(su.currentbalance)
        FROM   genericsuppliers su
        WHERE  su.farmid = p_farmid AND su.isdeleted = FALSE AND su.currentbalance > 0
    ), 0);

    -- 9. Approved inventory adjustments for the day
    v_inventoryadjustmentscount := COALESCE((
        SELECT COUNT(*)
        FROM   genericstockadjustments sa
        WHERE  sa.farmid = p_farmid AND sa.status = 'Approved'
           AND sa.adjustmentdate >= v_daystart AND sa.adjustmentdate < v_dayend
    ), 0);

    -- 10. Expected cash + difference
    v_expectedcash := v_openingcash + v_totalcashin - v_totalcashout;
    v_actualcash   := COALESCE(p_actualcashcounted, 0);
    v_cashdiff     := v_actualcash - v_expectedcash;

    UPDATE genericdailyclosings dc
    SET    totalsales                = v_totalsales,
           totalcustomerpayments     = v_totalcustomerpayments,
           totalcashin               = v_totalcashin,
           totalexpenses             = v_totalexpenses,
           totalpurchasespaid        = v_totalpurchasespaid,
           totalsupplierpayments     = v_totalsupplierpayments,
           totalpayrollpaid          = 0,                       -- payroll phase deferred
           totalcashout              = v_totalcashout,
           expectedcash              = v_expectedcash,
           actualcashcounted         = COALESCE(p_actualcashcounted, dc.actualcashcounted),
           cashdifference            = v_cashdiff,
           creditsales               = v_creditsales,
           customerdebttotal         = v_customerdebttotal,
           supplierdebttotal         = v_supplierdebttotal,
           inventoryadjustmentscount = v_inventoryadjustmentscount,
           managernotes              = COALESCE(p_managernotes, dc.managernotes),
           differencereason          = COALESCE(p_differencereason, dc.differencereason),
           status                    = 'Submitted',
           submittedby               = p_submittedby,
           submittedat               = (now() at time zone 'utc'),
           updatedat                 = (now() at time zone 'utc')
    WHERE  dc.genericdailyclosingid = p_genericdailyclosingid AND dc.farmid = p_farmid;

    RETURN QUERY
    SELECT dc.genericdailyclosingid, dc.farmid::text, dc.branchid, dc.closingdate,
           dc.openingcash, dc.totalsales, dc.totalcustomerpayments, dc.totalcashin,
           dc.totalexpenses, dc.totalpurchasespaid, dc.totalsupplierpayments,
           dc.totalpayrollpaid, dc.totalcashout, dc.expectedcash, dc.actualcashcounted,
           dc.cashdifference, dc.creditsales, dc.customerdebttotal, dc.supplierdebttotal,
           dc.inventoryadjustmentscount, dc.managernotes::text, dc.differencereason::text,
           dc.status::text, dc.createdby::text, dc.submittedby::text, dc.submittedat,
           dc.approvedby::text, dc.approvedat, dc.rejectionreason::text, dc.createdat,
           dc.updatedat
    FROM genericdailyclosings dc
    WHERE dc.genericdailyclosingid = p_genericdailyclosingid
      AND dc.farmid = p_farmid;
END
$function$;

-- ------------------------------------------------------ expense list ---
CREATE OR REPLACE FUNCTION public.spgenericexpense_getall(p_farmid text, p_status text DEFAULT NULL::text, p_fromdate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_todate timestamp without time zone DEFAULT NULL::timestamp without time zone)
 RETURNS TABLE(genericexpenseid integer, farmid text, expensedate timestamp without time zone, genericexpensecategoryid integer, categoryname text, genericsupplierid integer, suppliername text, description text, amount numeric, paidto text, paymentmethod text, genericcashaccountid integer, cashaccountname text, receipturl text, branchid integer, staffid integer, status text, notes text, createdby text, approvedby text, approvedat timestamp without time zone, rejectionreason text, createdat timestamp without time zone, updatedat timestamp without time zone, amountpaid numeric, duedate date, paymentstatus text, sourcetype text, paymentsapplied numeric, expensereversalid integer, reversalnumber text, correctsexpenseid integer, correctedbyexpenseid integer)
 LANGUAGE plpgsql
 STABLE
AS $function$
BEGIN
    RETURN QUERY
    SELECT e.genericexpenseid, e.farmid::text, e.expensedate,
           e.genericexpensecategoryid, c.name::text,
           e.genericsupplierid, s.suppliername::text,
           e.description::text, e.amount, e.paidto::text, e.paymentmethod::text,
           e.genericcashaccountid, ca.accountname::text, e.receipturl::text, e.branchid, e.staffid,
           e.status::text, e.notes::text, e.createdby::text, e.approvedby::text, e.approvedat,
           e.rejectionreason::text, e.createdat, e.updatedat,
           -- resolved: NULL means paid in full (248)
           COALESCE(e.amountpaid, e.amount), e.duedate, e.paymentstatus, e.sourcetype,
           -- what supplier payments have applied (money is locked while > 0)
           COALESCE((SELECT SUM(sa.amountapplied) FROM supplierpaymentallocation sa
                     WHERE sa.farmid = e.farmid AND sa.module = 'generic' AND sa.documenttype = 'Expense'
                       AND sa.documentid = e.genericexpenseid AND sa.status = 'Posted'), 0)::numeric
           , e.expensereversalid, er.reversalnumber::text   -- 505
           , e.correctsexpenseid                             -- 520
           , CASE WHEN e.expensereversalid IS NOT NULL THEN fngenericexpense_correctedby(e.farmid, e.genericexpenseid) END
    FROM   genericexpenses e
    INNER  JOIN genericexpensecategories c ON c.genericexpensecategoryid = e.genericexpensecategoryid
    LEFT   JOIN genericsuppliers s ON s.genericsupplierid = e.genericsupplierid
    LEFT   JOIN genericcashaccounts ca ON ca.genericcashaccountid = e.genericcashaccountid
    LEFT   JOIN genericexpensereversals er ON er.expensereversalid = e.expensereversalid   -- 505
    WHERE  e.farmid = p_farmid AND e.isdeleted = FALSE
       -- 559: a fully deferred purchase's own row is 0 -- nothing was expensed
       AND NOT (e.sourcetype = 'Purchase' AND e.amount = 0)
       AND (p_status   IS NULL OR e.status = p_status)
       AND (p_fromdate IS NULL OR e.expensedate >= p_fromdate)
       AND (p_todate   IS NULL OR e.expensedate <= p_todate)
    ORDER  BY e.expensedate DESC, e.genericexpenseid DESC;
END
$function$;

-- ------------------------------------------------- projects (501/533) ---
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
        WHERE e.farmid = p_farmid AND e.sourcetype IN ('GenericInternalUsage', 'GenericInternalUsageCost')   -- 559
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

-- --------------------------------------------------- P&L breakdown ---
CREATE OR REPLACE FUNCTION public.spgenericreport_pnl_breakdown(p_farmid text, p_from date, p_to date)
 RETURNS TABLE("TotalIncome" numeric, "CostOfGoodsSold" numeric, "GrossProfit" numeric, "InternalUseExpenses" numeric, "OperatingExpenses" numeric, "PayrollExpenses" numeric, "TotalExpenses" numeric, "NetProfit" numeric, "ProfitMarginPct" numeric, "SalesCount" integer, "InternalUseCount" integer)
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v_income    NUMERIC := 0;
    v_cogs      NUMERIC := 0;
    v_iu_exp    NUMERIC := 0;
    v_op_exp    NUMERIC := 0;
    v_payroll   NUMERIC := 0;
    v_sales_cnt INT := 0;
    v_cut       DATE := public.fngenericcost_cutover(p_farmid);   -- 559
    v_iu_cnt    INT := 0;
BEGIN
    -- Revenue from approved sales
    SELECT COALESCE(SUM(s.totalamount), 0), COUNT(*)
    INTO v_income, v_sales_cnt
    FROM genericsales s
    WHERE s.farmid = p_farmid
      AND s.status = 'Approved'
      AND COALESCE(s.isdeleted, FALSE) = FALSE
      AND s.saledate >= p_from::timestamp
      AND s.saledate < (p_to + 1)::timestamp;

    -- COGS from sale line items
    SELECT COALESCE(SUM(
      COALESCE(si.costamount, 0) * si.quantity
    ), 0)
    INTO v_cogs
    FROM genericsaleitems si
    INNER JOIN genericsales s ON s.genericsaleid = si.genericsaleid
    WHERE s.farmid = p_farmid
      AND s.status = 'Approved'
      AND COALESCE(s.isdeleted, FALSE) = FALSE
      AND s.saledate >= p_from::timestamp
      AND s.saledate < (p_to + 1)::timestamp
      AND s.saledate < v_cut::timestamp          -- 559: from the cutover, the cost rows below
      AND si.itemtype = 'Product';

    -- 559: from the cutover, COGS = the automatic cost rows of sales / deliveries
    v_cogs := v_cogs + COALESCE((
        SELECT SUM(e.amount) FROM genericexpenses e
        WHERE e.farmid = p_farmid AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE
          AND e.sourcetype IN ('GenericSaleCost', 'GenericDeliveryCost')
          AND e.expensedate >= GREATEST(p_from, v_cut)::timestamp
          AND e.expensedate < (p_to + 1)::timestamp), 0);

    -- Internal Use expenses (NonCash expenses linked to internal usage)
    SELECT COALESCE(SUM(e.amount), 0), COUNT(*)
    INTO v_iu_exp, v_iu_cnt
    FROM genericexpenses e
    WHERE e.farmid = p_farmid
      AND e.status = 'Approved'
      AND COALESCE(e.isdeleted, FALSE) = FALSE
      AND COALESCE(e.sourcetype, '') IN ('GenericInternalUsage', 'GenericInternalUsageCost')   -- 559
      AND e.expensedate >= p_from::timestamp
      AND e.expensedate < (p_to + 1)::timestamp;

    -- Operating expenses (non-internal-use, non-payroll)
    SELECT COALESCE(SUM(e.amount), 0)
    INTO v_op_exp
    FROM genericexpenses e
    WHERE e.farmid = p_farmid
      AND e.status = 'Approved'
      AND COALESCE(e.isdeleted, FALSE) = FALSE
      AND COALESCE(e.sourcetype, '') NOT IN ('GenericInternalUsage', 'GenericInternalUsageCost',
                                             'GenericSaleCost', 'GenericDeliveryCost')   -- 559: counted above
      AND e.expensedate >= p_from::timestamp
      AND e.expensedate < (p_to + 1)::timestamp;

    -- Payroll expenses
    SELECT COALESCE(SUM(pr.netpay), 0)
    INTO v_payroll
    FROM genericpayrollruns pr
    WHERE pr.farmid = p_farmid
      AND pr.status = 'Paid'
      AND pr.paydate >= p_from::timestamp
      AND pr.paydate < (p_to + 1)::timestamp
      AND NOT EXISTS (
        SELECT 1 FROM genericexpenses e2
        WHERE e2.farmid = p_farmid
          AND COALESCE(e2.sourcetype, '') = 'GenericPayrollRun'
          AND e2.sourceid = pr.genericpayrollrunid
      );

    "TotalIncome"         := v_income;
    "CostOfGoodsSold"     := v_cogs;
    "GrossProfit"         := v_income - v_cogs;
    "InternalUseExpenses" := v_iu_exp;
    "OperatingExpenses"   := v_op_exp;
    "PayrollExpenses"     := v_payroll;
    "TotalExpenses"       := v_cogs + v_iu_exp + v_op_exp + v_payroll;
    "NetProfit"           := v_income - (v_cogs + v_iu_exp + v_op_exp + v_payroll);
    "ProfitMarginPct"     := CASE WHEN v_income > 0
                                THEN ROUND(((v_income - (v_cogs + v_iu_exp + v_op_exp + v_payroll)) / v_income) * 100, 2)
                                ELSE 0 END;
    "SalesCount"          := v_sales_cnt;
    "InternalUseCount"    := v_iu_cnt;
    RETURN NEXT;
END;
$function$;

-- --------------------------------------------------------------- P&L ---
CREATE OR REPLACE FUNCTION public.fngenericpnl_lines(p_farmid text, p_start date, p_finish date)
 RETURNS TABLE(section text, line text, day date, ref text, description text, amount numeric, keytype text, keyid integer, productid integer, rowid integer)
 LANGUAGE sql
 STABLE
AS $function$
    WITH cut AS (
        -- 558: the cost-recognition rules apply from the company's cutover
        -- date; earlier days keep the 525 figures exactly.
        SELECT public.fngenericcost_cutover(p_farmid) AS d
    ), sales AS (
        SELECT s.genericsaleid, s.saledate::date AS day, s.genericsubscriptionid,
               coalesce(nullif(s.receiptnumber, ''), 'Sale #' || s.genericsaleid) AS ref,
               coalesce(c.customername, s.notes, 'Walk-in sale') AS description,
               s.totalamount - coalesce(s.taxamount, 0) AS revenue
        FROM genericsales s
        LEFT JOIN genericcustomers c ON c.farmid = s.farmid AND c.genericcustomerid = s.genericcustomerid
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND NOT coalesce(s.isdeleted, false)
          AND s.saledate >= p_start AND s.saledate < p_finish + 1
    ), movement_cost AS (
        SELECT m.referenceid, m.genericproductid, sum(abs(coalesce(m.totalcostvalue, m.unitcost * m.quantity))) AS cost
        FROM genericstockmovements m JOIN sales s ON s.genericsaleid = m.referenceid
        WHERE m.farmid = p_farmid AND m.referencetype = 'Sale' AND m.movementtype = 'SaleOut'
        GROUP BY m.referenceid, m.genericproductid
    ), item_cost AS (
        SELECT i.genericsaleid, i.genericproductid, sum(i.costamount * i.quantity) AS cost
        FROM genericsaleitems i JOIN sales s USING (genericsaleid)
        WHERE i.farmid = p_farmid AND i.itemtype = 'Product'
        GROUP BY i.genericsaleid, i.genericproductid
    ), costs AS (
        SELECT coalesce(m.referenceid, i.genericsaleid) AS id,
               coalesce(m.genericproductid, i.genericproductid) AS productid,
               coalesce(m.cost, i.cost, 0) AS cost
        FROM movement_cost m FULL JOIN item_cost i ON m.referenceid = i.genericsaleid AND m.genericproductid = i.genericproductid
    ), loans AS (
        SELECT * FROM spgenericloan_list(p_farmid) WHERE "Status" NOT IN ('Cancelled', 'Reversed')
    )
    SELECT 'revenue', CASE WHEN genericsubscriptionid IS NULL THEN 'Sales' ELSE 'Subscription income' END,
           day, ref, description, revenue, 'Sale', genericsaleid, NULL::int, NULL::int FROM sales
    UNION ALL
    -- 525: Cost of Goods Sold is a COUNTED Direct line (owner's choice), summed
    -- into Total Direct Production Costs alongside Inventory purchases.
    SELECT 'direct', 'Cost of goods sold', s.day, s.ref, s.description, c.cost, 'SaleProduct', s.genericsaleid, c.productid, NULL
    FROM costs c JOIN sales s ON s.genericsaleid = c.id
    WHERE s.day < (SELECT d FROM cut)
    UNION ALL
    -- 559: from the cutover, cost of goods sold and every other stock cost are
    -- the automatic NonCash rows on the Expenses page (Poultry 266's model).
    SELECT CASE WHEN e.sourcetype IN ('GenericSaleCost', 'GenericDeliveryCost') THEN 'direct' ELSE 'operating' END,
           CASE e.sourcetype WHEN 'GenericSaleCost'          THEN 'Cost of goods sold'
                             WHEN 'GenericDeliveryCost'      THEN 'Cost of goods sold'
                             WHEN 'GenericInternalUsageCost' THEN 'Internal use (stock cost)'
                             WHEN 'GenericStockLossCost'     THEN 'Stock losses & adjustments'
                             ELSE 'Stock used (other)' END,
           e.expensedate::date,
           CASE WHEN e.sourcetype = 'GenericSaleCost'
                THEN coalesce(nullif(gs.receiptnumber, ''), 'Sale #' || e.sourceid) ELSE 'Expense #' || e.genericexpenseid END,
           coalesce(e.description, 'Inventory cost recognised'), e.amount,
           CASE e.sourcetype WHEN 'GenericSaleCost' THEN 'Sale' WHEN 'GenericDeliveryCost' THEN 'General' ELSE 'Expense' END,
           CASE e.sourcetype WHEN 'GenericSaleCost' THEN e.sourceid WHEN 'GenericDeliveryCost' THEN NULL::int ELSE e.genericexpenseid END,
           NULL::int, e.genericexpenseid
    FROM genericexpenses e
    LEFT JOIN genericsales gs ON e.sourcetype = 'GenericSaleCost' AND gs.genericsaleid = e.sourceid AND gs.farmid = e.farmid
    WHERE e.farmid = p_farmid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND public.fngenericcost_iscostrow(e.sourcetype)
      AND e.expensedate >= GREATEST(p_start, (SELECT d FROM cut)) AND e.expensedate < p_finish + 1
    UNION ALL
    -- Inventory purchases: the APPROVED purchase joined to its auto-created
    -- expense (same shape as Financial Activity 523).
    -- 559: from the cutover the row itself carries only the part EXPENSED AT
    -- PURCHASE (spgenericcost_syncpurchaseexpense); deferred lines reach the
    -- P&L through the cost rows above when the stock is sold or used.
    SELECT 'direct', 'Inventory purchases', e.expensedate::date,
           'Expense #' || e.genericexpenseid, coalesce(e.description, e.paidto, 'Purchase'),
           e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericpurchases pu
    JOIN genericexpenses e ON e.genericexpenseid = pu.genericexpenseid AND e.farmid = pu.farmid
    WHERE e.amount <> 0 AND pu.farmid = p_farmid AND pu.status = 'Approved' AND NOT coalesce(pu.isdeleted, false)
      AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    -- Operating expenses: every approved expense EXCEPT purchase mirrors (Direct,
    -- above), supplier payments and internal stock usage.
    SELECT CASE WHEN e.sourcetype = 'AssetDepreciation' OR lower(c.name) = 'depreciation' THEN 'other' ELSE 'operating' END,
           CASE WHEN e.sourcetype = 'AssetDepreciation' THEN 'Depreciation' ELSE coalesce(c.name, 'Uncategorised expenses') END,
           e.expensedate::date, 'Expense #' || e.genericexpenseid, coalesce(e.description, e.paidto, 'Expense'), e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericexpenses e LEFT JOIN genericexpensecategories c ON c.farmid = e.farmid AND c.genericexpensecategoryid = e.genericexpensecategoryid
    WHERE e.farmid = p_farmid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND NOT public.fngenericpurchase_ismirrorexpense(e.genericexpenseid)
      AND NOT public.fngenericcost_iscostrow(e.sourcetype)   -- 559: their own lines above
      AND coalesce(e.sourcetype, '') NOT IN ('GenericSupplierPayment', 'SupplierPayment',
                                             'GenericInternalUsage', 'InternalUsage')
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    SELECT 'operating', 'Payroll', coalesce(p.paydate, p.paidat)::date, 'Payroll #' || p.genericpayrollrunid,
           concat('Pay period ', p.periodstart::date, ' to ', p.periodend::date), p.totalgrosspay,
           'PayrollRun', p.genericpayrollrunid, NULL, p.genericpayrollrunid
    FROM genericpayrollruns p
    WHERE p.farmid = p_farmid AND p.status = 'Paid' AND NOT coalesce(p.isdeleted, false)
      AND coalesce(p.paydate, p.paidat) >= p_start AND coalesce(p.paydate, p.paidat) < p_finish + 1
      AND NOT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.farmid = p.farmid AND e.sourcetype = 'GenericPayrollRun'
                      AND e.sourceid = p.genericpayrollrunid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false))
    UNION ALL
    SELECT 'owner', CASE WHEN entrytype = 'Contribution' THEN 'Owner contributions' ELSE 'Owner draws' END,
           entrydate::date, coalesce(referenceno, 'Owner entry #' || genericownerentryid), coalesce(ownername, notes, 'Owner'),
           CASE WHEN entrytype = 'Contribution' THEN amount ELSE -amount END,
           'OwnerEntry', genericownerentryid, NULL, genericownerentryid
    FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND status = 'Posted' AND entrydate >= p_start AND entrydate < p_finish + 1
    UNION ALL
    SELECT 'borrowing', 'Loan proceeds', "LoanDate"::date, 'Loan #' || "GenericLoanId", "LenderName", "AmountReceived",
           'Loan', "GenericLoanId", NULL, "GenericLoanId"
    FROM loans WHERE "LoanDate" >= p_start AND "LoanDate" < p_finish + 1
    UNION ALL
    SELECT v.section, v.line, p."PaymentDate"::date, 'Payment #' || p."GenericLoanPaymentId", l."LenderName", v.amount,
           'Loan', l."GenericLoanId", NULL, p."GenericLoanPaymentId"
    FROM loans l CROSS JOIN LATERAL spgenericloan_payments(l."GenericLoanId", p_farmid) p
    CROSS JOIN LATERAL (VALUES ('borrowing', 'Principal repaid', -p."PrincipalAmount"),
                               ('other', 'Loan interest', p."InterestAmount"),
                               ('other', 'Loan fees', p."FeeAmount"),
                               ('other', 'Loan other charges', p."OtherAmount")) v(section, line, amount)
    WHERE NOT p."IsReversed" AND p."PaymentDate" >= p_start AND p."PaymentDate" < p_finish + 1
    UNION ALL
    SELECT 'capital', 'Asset purchases', c.costdate, 'Asset ' || a.assetnumber, a.assetname, c.amount,
           'CapitalAsset', a.genericcapitalassetid, NULL, c.genericcapitalassetcostid
    FROM genericcapitalassetcosts c JOIN genericcapitalassets a ON a.genericcapitalassetid = c.genericcapitalassetid
    WHERE c.farmid = p_farmid AND c.status = 'Posted' AND c.costdate >= p_start AND c.costdate < p_finish + 1;
$function$;

-- ------------------------------------------------ Financial Activity ---
CREATE OR REPLACE FUNCTION public.fngenericfa_events(p_farmid text, p_from date, p_to date)
 RETURNS TABLE(eventkey text, businessdate date, occurredat timestamp without time zone, createdat timestamp without time zone, activitytype text, type text, category text, description text, sourcetype text, sourceid integer, sourcenumber text, moneyin numeric, moneyout numeric, revenue numeric, expense numeric, profitimpact numeric, iscash boolean, isnoncash boolean, istransfer boolean, cashaccountid integer, partyname text, plline text, status text)
 LANGUAGE sql
 STABLE
AS $function$
    WITH legs AS (
        -- ---- cash: exactly the rows Generic Cash Flow sums ----------------------
        SELECT d.rowsource || ':' || d.sourcerowid AS k, d.transactiondate::date AS dt, d.createdat AS ca,
               d.rowsource AS st, d.sourcerowid AS sid, d.category AS cat, d.description AS descr,
               GREATEST(d.amount, 0) AS mi, GREATEST(-d.amount, 0) AS mo, 0::numeric AS rev, 0::numeric AS exp,
               d.cashaccountid AS acc, FALSE AS trf, 1 AS pri, NULL::text AS pl, NULL::text AS party, 'Posted'::text AS stat
        FROM   public.spgenericcashflow_detail(p_farmid, p_from::timestamp, (p_to + 1)::timestamp - interval '1 microsecond') d
        UNION ALL
        -- ---- ACCRUAL REVENUE: recognized at sale approval (475) -----------------
        -- Full TotalAmount as revenue, regardless of how much cash was collected.
        SELECT 'SaleRevenue:' || s.genericsaleid, s.saledate::date, s.createdat::timestamp,
               'SaleRevenue', s.genericsaleid, 'Sales',
               'Sale #' || s.genericsaleid || COALESCE(' - ' || NULLIF(btrim(c.customername), ''), ''),
               0, 0, COALESCE(s.totalamount, 0), 0, NULL::int, FALSE, 2, 'Sales Revenue',
               c.customername, s.status
        FROM   genericsales s
        LEFT   JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
        WHERE  lower(s.farmid::text) = lower(p_farmid)
          AND  s.status = 'Approved'
          AND  COALESCE(s.isdeleted, FALSE) = FALSE
          AND  s.saledate::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- expense legs (approved, non-deleted, non-NonCash) -------------------
        SELECT 'Expense:' || e.genericexpenseid, e.expensedate::date, e.createdat::timestamp,
               'Expense', e.genericexpenseid,
               COALESCE(NULLIF(btrim(ec.name), ''), 'Uncategorised'),
               COALESCE(NULLIF(btrim(e.description), ''), 'Expense'),
               0, 0, 0, e.amount, NULL, FALSE, 2,
               COALESCE(NULLIF(btrim(ec.name), ''), 'Uncategorised'),
               COALESCE(sup.suppliername, NULL), e.status
        FROM   genericexpenses e
        LEFT   JOIN genericexpensecategories ec ON ec.genericexpensecategoryid = e.genericexpensecategoryid
        LEFT   JOIN genericsuppliers sup ON sup.genericsupplierid = e.genericsupplierid
        WHERE  lower(e.farmid::text) = lower(p_farmid) AND COALESCE(e.amount, 0) > 0
          AND  COALESCE(e.isdeleted, FALSE) = FALSE
          AND  COALESCE(e.paymentmethod, '') <> 'NonCash'
          AND  NOT public.fngenericpurchase_ismirrorexpense(e.genericexpenseid)   -- 519
          AND  e.expensedate::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- 523: purchase as a cash-basis expense, merged onto its own cash-out
        -- row. Same event key as the PurchasePayment cash leg, so it stays ONE
        -- row: money out (paid at entry) + expense (full amount) + profit impact.
        SELECT 'PurchasePayment:' || pu.genericpurchaseid, pu.purchasedate::date, pu.createdat::timestamp,
               'PurchasePayment', pu.genericpurchaseid, 'Purchases',
               ('Purchase ' || COALESCE(NULLIF(btrim(pu.invoicenumber), ''), '#' || pu.genericpurchaseid::text)
                || COALESCE(' - ' || NULLIF(btrim(sp.suppliername), ''), '')),
               0, 0, 0,
               -- 559: the row carries only the part expensed at purchase
               e.amount,
               NULL, FALSE, 2, 'Inventory purchases',
               sp.suppliername, pu.status
        FROM   genericpurchases pu
        JOIN   genericexpenses e ON e.genericexpenseid = pu.genericexpenseid AND lower(e.farmid::text) = lower(p_farmid)
        LEFT   JOIN genericsuppliers sp ON sp.genericsupplierid = pu.genericsupplierid
        WHERE  lower(pu.farmid::text) = lower(p_farmid)
          AND  pu.status = 'Approved'
          AND  COALESCE(pu.isdeleted, FALSE) = FALSE
          AND  COALESCE(e.isdeleted, FALSE) = FALSE
          AND  e.status = 'Approved'
          AND  COALESCE(e.amount, 0) > 0
          AND  pu.purchasedate::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- 559: recognised inventory cost = the automatic NonCash rows --------
        -- A sale's cost joins the sale's own row (same key), so one sale shows its
        -- revenue, its cost and its profit impact together.
        SELECT CASE WHEN e.sourcetype = 'GenericSaleCost' THEN 'SaleRevenue:' || e.sourceid
                    ELSE 'StockCost:' || e.genericexpenseid END,
               e.expensedate::date, e.createdat::timestamp,
               CASE WHEN e.sourcetype = 'GenericSaleCost' THEN 'SaleRevenue' ELSE 'StockCost' END,
               CASE WHEN e.sourcetype = 'GenericSaleCost' THEN e.sourceid ELSE e.genericexpenseid END,
               CASE WHEN e.sourcetype = 'GenericSaleCost' THEN 'Sales' ELSE 'Inventory cost' END,
               COALESCE(NULLIF(btrim(e.description), ''), 'Inventory cost'),
               0, 0, 0, e.amount, NULL::int, FALSE,
               CASE WHEN e.sourcetype = 'GenericSaleCost' THEN 4 ELSE 2 END,
               CASE e.sourcetype WHEN 'GenericSaleCost' THEN 'Cost of goods sold' WHEN 'GenericDeliveryCost' THEN 'Cost of goods sold'
                                 WHEN 'GenericInternalUsageCost' THEN 'Internal use (stock cost)'
                                 WHEN 'GenericStockLossCost' THEN 'Stock losses & adjustments' ELSE 'Stock used (other)' END,
               NULL, CASE WHEN e.sourcetype = 'GenericSaleCost' THEN 'Approved' ELSE 'Posted' END
        FROM   genericexpenses e
        WHERE  lower(e.farmid::text) = lower(p_farmid)
          AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE
          AND  public.fngenericcost_iscostrow(e.sourcetype) AND e.amount <> 0
          AND  e.expensedate::date BETWEEN GREATEST(p_from, public.fngenericcost_cutover(p_farmid)) AND p_to
        UNION ALL
        -- ---- loan interest and fees as expense ----------------------------------
        SELECT 'LoanRepayment:' || lp."GenericLoanPaymentId", lp."PaymentDate"::date, lp."CreatedAt"::timestamp,
               'LoanRepayment', lp."GenericLoanPaymentId", 'Loan repayments', 'Loan interest and fees',
               0, 0, 0, COALESCE(lp."InterestAmount", 0) + COALESCE(lp."FeeAmount", 0), NULL, FALSE, 2,
               'Loan Interest', NULL, CASE WHEN lp."IsReversed" THEN 'Reversed' ELSE 'Posted' END
        FROM   "GenericLoanPayments" lp
        WHERE  lp."FarmId" = p_farmid AND COALESCE(lp."IsReversed", FALSE) = FALSE
          AND  (COALESCE(lp."InterestAmount", 0) > 0 OR COALESCE(lp."FeeAmount", 0) > 0)
          AND  lp."PaymentDate"::date BETWEEN p_from AND p_to
        UNION ALL
        -- ---- internal transfers (no money enters or leaves) ---------------------
        SELECT 'CashTransfer:' || t.genericcashtransferid, t.transferdate::date, t.createdat::timestamp,
               'CashTransfer', t.genericcashtransferid, 'Transfers',
               'Transfer #' || t.genericcashtransferid,
               0, 0, 0, 0, t.fromgenericcashaccountid, TRUE, 3, NULL, NULL, t.status
        FROM   genericcashtransfers t
        WHERE  lower(t.farmid::text) = lower(p_farmid) AND t.status = 'Approved'
          AND  t.transferdate::date BETWEEN p_from AND p_to
    ), ev AS (
        SELECT l.k,
               MIN(l.dt) AS dt, MIN(l.ca) AS ca,
               (ARRAY_AGG(l.st ORDER BY l.pri))[1] AS st, (ARRAY_AGG(l.sid ORDER BY l.pri))[1] AS sid,
               (ARRAY_AGG(l.cat ORDER BY l.pri))[1] AS cat, (ARRAY_AGG(l.descr ORDER BY l.pri))[1] AS descr,
               SUM(l.mi) AS mi, SUM(l.mo) AS mo, SUM(l.rev) AS rev, SUM(l.exp) AS exp,
               MAX(l.acc) AS acc, BOOL_OR(l.trf) AS trf,
               (ARRAY_AGG(l.pl ORDER BY l.pl IS NULL, l.pri))[1] AS pl,
               (ARRAY_AGG(l.party ORDER BY l.party IS NULL, l.pri))[1] AS party,
               (ARRAY_AGG(l.stat ORDER BY l.pri DESC))[1] AS stat,
               BOOL_OR(l.pri = 1) AS hascash
        FROM   legs l GROUP BY l.k
    )
    SELECT e.k, e.dt, e.dt::timestamp, e.ca,
           CASE WHEN e.trf THEN 'Transfer'
                WHEN e.st LIKE 'OwnerContribution%' OR e.st LIKE 'OwnerDraw%' THEN 'Owner'
                WHEN e.st LIKE 'LoanReceived%' OR e.st LIKE 'LoanRepayment%' THEN 'Financing'
                WHEN e.st = 'Adjustment' THEN 'Financing'
                WHEN e.st = 'CashTransfer' THEN 'Transfer'
                ELSE 'Operating' END,
           CASE e.st
               WHEN 'Receipt' THEN 'Payment received'
               WHEN 'SaleResidual' THEN 'Sale payment'
               WHEN 'SaleRevenue' THEN 'Sale'
               WHEN 'Expense' THEN 'Expense'
               WHEN 'Payroll' THEN 'Payroll'
               WHEN 'OwnerContribution' THEN 'Owner contribution'
               WHEN 'OwnerDraw' THEN 'Owner draw'
               WHEN 'LoanReceived' THEN 'Loan received'
               WHEN 'LoanRepayment' THEN 'Loan repayment'
               WHEN 'CashTransfer' THEN 'Transfer'
               WHEN 'Adjustment' THEN 'Cash adjustment'
               WHEN 'PurchasePayment' THEN 'Purchase payment'
               WHEN 'SupplierPayment' THEN 'Supplier payment'
               WHEN 'StockCost' THEN 'Inventory cost'
               ELSE COALESCE(e.st, 'Other') END,
           COALESCE(e.cat, 'Other'), e.descr, e.st, e.sid, e.st || ' #' || COALESCE(e.sid::text, ''),
           ROUND(e.mi, 2), ROUND(e.mo, 2), ROUND(e.rev, 2), ROUND(e.exp, 2), ROUND(e.rev - e.exp, 2),
           e.hascash AND (e.mi <> 0 OR e.mo <> 0),
           NOT (e.hascash AND (e.mi <> 0 OR e.mo <> 0)) AND NOT e.trf,
           e.trf, e.acc, e.party, e.pl, e.stat
    FROM   ev e;
$function$;

-- ------------------------------------------------- bring today up to date ---
-- Stock already taken out since the cutover (558 ran earlier today) and
-- purchases approved since then.

DO $$
DECLARE v record;
BEGIN
    FOR v IN
        SELECT pu.genericpurchaseid FROM genericpurchases pu
        JOIN   genericexpenses e ON e.genericexpenseid = pu.genericexpenseid
        WHERE  pu.status = 'Approved' AND e.expensedate::date >= public.fngenericcost_cutover(pu.farmid)
    LOOP
        PERFORM public.spgenericcost_syncpurchaseexpense(v.genericpurchaseid);
    END LOOP;

    FOR v IN
        SELECT DISTINCT f.farmid, x.sourcetype, x.sourceid
        FROM  (SELECT DISTINCT farmid FROM genericcostallocations) f
        CROSS  JOIN LATERAL public.fngenericcost_recognitionevents(f.farmid) x
        WHERE  x.origindate::date >= public.fngenericcost_cutover(f.farmid)
    LOOP
        PERFORM public.spgenericcost_syncexpense(v.farmid, v.sourcetype, v.sourceid, '559 catch-up');
    END LOOP;
END $$;

COMMIT;
