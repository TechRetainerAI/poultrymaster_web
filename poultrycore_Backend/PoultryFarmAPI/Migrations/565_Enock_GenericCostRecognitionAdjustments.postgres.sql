-- =============================================================================
-- 565_Enock_GenericCostRecognitionAdjustments.postgres.sql
--
-- Generic Inventory Cost Recognition Adjustments, Phases 1 + 2 (2026-12-05).
-- Change how an APPROVED purchase's stock cost is recognised -- Expense at
-- purchase <-> Deferred -- without reversing the purchase. Approach
-- "Adjust remaining inventory only": only stock still on hand moves; what was
-- already sold or used keeps its history.
--
-- HOW IT WORKS (builds on 555-559, replaces nothing)
--   * genericcostrecognitionadjustments (+ lines, one per cost layer): who /
--     when / why / which layers / before and after figures. Posted directly
--     after a preview (user decision 2026-12-05); reversible while the stock
--     it moved is untouched.
--   * The layer: Expense->Deferred adds the remaining already-expensed cost to
--     deferredremainingcost (and deferredtotalcost, the restore cap);
--     Deferred->Expense sets deferredremainingcost to 0. Quantities, unit costs,
--     remaining cost and every existing allocation are untouched. The ORIGINAL
--     deferral is kept in originaldeferredtotalcost (first adjustment) and the
--     current treatment in currentrecognitionpolicy (recognitionpolicy stays the
--     original). Draws already recognise in proportion to deferredremainingcost,
--     so later sales pick the change up with no new rule.
--   * The P&L side: ONE linked NonCash Approved genericexpenses row per
--     adjustment (sourcetype 'GenericCostRecognitionAdjustment', sourceid =
--     adjustment id, original purchase expense category): negative when cost is
--     moved to Deferred, positive when moved back. Its reversal is a second row
--     ('GenericCostRecognitionAdjustmentReversal', same sourceid, opposite sign,
--     dated the reversal day). The original purchase expense is never edited.
--     Both rows: no cash (NonCash: Cash Flow, cash accounts, daily-closing cash
--     and supplier balances never read them), net inside the P&L "Inventory
--     purchases" line, a non-cash Financial Activity event, and the projects of
--     the purchase lines they adjust.
--   * Effective date: from the last stock activity of the affected layers (and
--     the purchase date and the recognition cutover) up to today -- no earlier,
--     so the amount moved is exact on that date. Generic has no closed periods.
--   * Not here (later phases): bulk batches (the batchid column is ready),
--     historical recalculation (approach 'HISTORICAL' is refused).
--   * A purchase with an active adjustment cannot be reversed until the
--     adjustment is reversed (fngenericpurchase_reversalstate blocker).
--
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE. Patched functions are
-- rebuilt from their LIVE bodies (dev, 2026-12-05).
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ schema ---

ALTER TABLE public.genericcostlayers ADD COLUMN IF NOT EXISTS originaldeferredtotalcost numeric(14,2);
ALTER TABLE public.genericcostlayers ADD COLUMN IF NOT EXISTS currentrecognitionpolicy text;
ALTER TABLE public.genericcostlayers ADD COLUMN IF NOT EXISTS lastrecognitionadjustmentid integer;
COMMENT ON COLUMN public.genericcostlayers.originaldeferredtotalcost IS
    '565: deferredtotalcost as acquired, kept when a recognition adjustment first changes it. NULL = never adjusted.';
COMMENT ON COLUMN public.genericcostlayers.currentrecognitionpolicy IS
    '565: treatment of the REMAINING stock after a recognition adjustment. NULL = recognitionpolicy (the original).';

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericcostlayers_currentrecognition') THEN
        ALTER TABLE public.genericcostlayers ADD CONSTRAINT ck_genericcostlayers_currentrecognition
            CHECK (currentrecognitionpolicy IS NULL OR currentrecognitionpolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED'));
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.genericcostrecognitionadjustments (
    genericcostrecognitionadjustmentid serial PRIMARY KEY,
    farmid            text    NOT NULL,
    reference         text    NOT NULL,                 -- CRA-000001, per company
    batchid           integer,                          -- Phase 3 (bulk)
    purchaseid        integer NOT NULL,
    approach          text    NOT NULL DEFAULT 'REMAINING' CHECK (approach IN ('REMAINING', 'HISTORICAL')),
    frompolicy        text    NOT NULL CHECK (frompolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED', 'MIXED')),
    topolicy          text    NOT NULL CHECK (topolicy IN ('EXPENSE_AT_PURCHASE', 'DEFERRED')),
    effectivedate     date    NOT NULL,
    reason            text    NOT NULL,
    amount            numeric(14,2) NOT NULL,           -- expense impact: < 0 = expense reduced
    deferredchange    numeric(14,2) NOT NULL,           -- deferred inventory cost impact (= -amount)
    originalexpenseid integer,                          -- the purchase's own expense row
    genericexpenseid  integer,                          -- the adjustment's expense row
    reversalexpenseid integer,
    status            text    NOT NULL DEFAULT 'Posted' CHECK (status IN ('Posted', 'Reversed')),
    requestkey        text,
    productdefaultsupdated boolean NOT NULL DEFAULT false,
    createdby         text,
    createdat         timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reversedby        text,
    reversedat        timestamp,
    reversaldate      date,
    reversalreason    text
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcostrecadj_reference ON public.genericcostrecognitionadjustments (farmid, reference);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcostrecadj_requestkey ON public.genericcostrecognitionadjustments (farmid, requestkey)
    WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericcostrecadj_purchase ON public.genericcostrecognitionadjustments (farmid, purchaseid);
COMMENT ON TABLE public.genericcostrecognitionadjustments IS
    '565: a change of cost recognition on an approved purchase (no purchase, stock, cash or supplier change).';

CREATE TABLE IF NOT EXISTS public.genericcostrecognitionadjustmentlines (
    genericcostrecognitionadjustmentlineid serial PRIMARY KEY,
    adjustmentid        integer NOT NULL REFERENCES public.genericcostrecognitionadjustments (genericcostrecognitionadjustmentid),
    farmid              text    NOT NULL,
    purchaseid          integer NOT NULL,
    genericcostlayerid  integer NOT NULL,
    genericproductid    integer NOT NULL,
    frompolicy          text    NOT NULL,
    topolicy            text    NOT NULL,
    originalquantity    numeric(18,6) NOT NULL,
    remainingquantity   numeric(18,6) NOT NULL,          -- on hand when posted (unchanged by the adjustment)
    totalcost           numeric(14,2) NOT NULL,
    remainingcost       numeric(14,2) NOT NULL,
    deferredbefore      numeric(14,2) NOT NULL,          -- layer.deferredremainingcost before
    deferredafter       numeric(14,2) NOT NULL,
    amount              numeric(14,2) NOT NULL           -- expense impact of this line
);
CREATE INDEX IF NOT EXISTS ix_genericcostrecadjlines_adj ON public.genericcostrecognitionadjustmentlines (adjustmentid);
CREATE INDEX IF NOT EXISTS ix_genericcostrecadjlines_layer ON public.genericcostrecognitionadjustmentlines (genericcostlayerid);

-- ----------------------------------------------------------------- helpers ---

CREATE OR REPLACE FUNCTION public.fngenericcost_isadjustmentrow(p_sourcetype text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(p_sourcetype, '') IN ('GenericCostRecognitionAdjustment', 'GenericCostRecognitionAdjustmentReversal');
$$;
COMMENT ON FUNCTION public.fngenericcost_isadjustmentrow(text) IS
    '565: an Expenses row written by a cost recognition adjustment (or its reversal).';

-- The last day the layer's stock moved (drawn, retired, restored) -- an
-- adjustment cannot be dated before it.
CREATE OR REPLACE FUNCTION public.fngenericcost_layerlastactivity(p_layerid integer)
RETURNS date LANGUAGE sql STABLE AS $$
    SELECT MAX(d) FROM (
        SELECT l.acquisitiondate::date AS d FROM genericcostlayers l WHERE l.genericcostlayerid = p_layerid
        UNION ALL
        SELECT m.movementdate::date FROM genericcostallocations a
        JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        WHERE a.genericcostlayerid = p_layerid
        UNION ALL
        SELECT m.movementdate::date FROM genericcostrestorations r
        JOIN genericstockmovements m ON m.genericstockmovementid = r.restoringmovementid
        WHERE r.genericcostlayerid = p_layerid
        UNION ALL
        SELECT ad.effectivedate FROM genericcostrecognitionadjustmentlines al
        JOIN genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
        WHERE al.genericcostlayerid = p_layerid
        UNION ALL
        SELECT ad.reversaldate FROM genericcostrecognitionadjustmentlines al
        JOIN genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
        WHERE al.genericcostlayerid = p_layerid AND ad.reversaldate IS NOT NULL) x;
$$;

-- ----------------------------------------------------------------- preview ---
-- One row per cost layer of the purchase: what is on hand, what was already
-- recognised, what is still deferred and what an adjustment to p_topolicy would
-- move. Read-only; the post re-runs it under row locks.
--
-- Expense -> Deferred: eligible = the remaining stock's cost that is NOT
--   deferred (it reached the P&L through the purchase's expense row), scaled by
--   the share of the purchase line cost that row carried (purchase total / line
--   cost, capped at 1 -- e.g. a discount), and never more than the purchase's
--   expense still standing (row + earlier adjustments).
-- Deferred -> Expense: eligible = the remaining deferred cost.
CREATE OR REPLACE FUNCTION public.fngenericcost_recognitionpreview(p_farmid text, p_purchaseid integer, p_topolicy text)
RETURNS TABLE (genericcostlayerid integer, genericproductid integer, productname text, unit text,
               originalquantity numeric, remainingquantity numeric, consumedquantity numeric,
               totalcost numeric, remainingcost numeric, consumedcost numeric,
               recognizedcost numeric, deferredremainingcost numeric,
               originalpolicy text, currentpolicy text, eligibleamount numeric, status text, message text,
               earliestdate date)
LANGUAGE plpgsql STABLE AS $$
DECLARE
    pu        genericpurchases%ROWTYPE;
    v_exp     genericexpenses%ROWTYPE;
    v_cut     date := public.fngenericcost_cutover(p_farmid);
    v_full    numeric;
    v_lines   numeric;
    v_factor  numeric := 1;
    v_standing numeric := 0;
    v_used    numeric := 0;
    r         record;
BEGIN
    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = p_purchaseid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN; END IF;
    IF pu.genericexpenseid IS NOT NULL THEN
        SELECT * INTO v_exp FROM genericexpenses WHERE genericexpenseid = pu.genericexpenseid;
    END IF;

    v_full := COALESCE(pu.totalamount, COALESCE(pu.amountpaid, 0) + COALESCE(pu.balance, 0));
    SELECT SUM(i.unitcost * i.quantity) INTO v_lines FROM genericpurchaseitems i WHERE i.genericpurchaseid = pu.genericpurchaseid;
    IF COALESCE(v_lines, 0) > 0 THEN v_factor := LEAST(v_full / v_lines, 1); END IF;

    -- what of the purchase's expense still stands (row + posted adjustments)
    IF v_exp.genericexpenseid IS NOT NULL AND v_exp.status = 'Approved' AND NOT COALESCE(v_exp.isdeleted, false)
       AND v_exp.expensereversalid IS NULL THEN
        v_standing := v_exp.amount;
    END IF;
    v_standing := v_standing + COALESCE((
        SELECT SUM(e.amount) FROM genericcostrecognitionadjustments ad
        JOIN genericexpenses e ON e.farmid = ad.farmid AND e.sourceid = ad.genericcostrecognitionadjustmentid
         AND public.fngenericcost_isadjustmentrow(e.sourcetype) AND NOT COALESCE(e.isdeleted, false)
        WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid), 0);

    FOR r IN
        SELECT l.*, p.productname::text AS pname, p.unitofmeasure::text AS punit
        FROM   genericcostlayers l JOIN genericproducts p ON p.genericproductid = l.genericproductid
        WHERE  l.farmid = p_farmid AND l.purchaseid = p_purchaseid AND l.sourcetype = 'PurchaseIn'
        ORDER  BY l.genericcostlayerid
    LOOP
        genericcostlayerid    := r.genericcostlayerid;
        genericproductid      := r.genericproductid;
        productname           := r.pname;
        unit                  := r.punit;
        originalquantity      := r.originalquantity;
        remainingquantity     := r.remainingquantity;
        consumedquantity      := r.originalquantity - r.remainingquantity;
        totalcost             := r.totalcost;
        remainingcost         := r.remainingcost;
        consumedcost          := r.totalcost - r.remainingcost;
        deferredremainingcost := r.deferredremainingcost;
        recognizedcost        := r.totalcost - r.deferredremainingcost;
        originalpolicy        := r.recognitionpolicy;
        currentpolicy         := COALESCE(r.currentrecognitionpolicy, r.recognitionpolicy);
        earliestdate          := GREATEST(public.fngenericcost_layerlastactivity(r.genericcostlayerid),
                                          pu.purchasedate::date, COALESCE(v_cut, pu.purchasedate::date));
        eligibleamount := 0; status := 'Eligible'; message := NULL;

        IF pu.status <> 'Approved' OR pu.purchasereversalid IS NOT NULL OR COALESCE(pu.isdeleted, false) THEN
            status := 'PurchaseNotApproved'; message := 'Only an approved, unreversed purchase can be adjusted.';
        ELSIF r.costbasis <> 'Movement' THEN
            status := 'Unsupported'; message := 'This stock has no recorded purchase cost, so its recognition cannot be changed safely.';
        ELSIF r.remainingquantity <= 0.0000005 THEN
            status := 'NoRemaining';
            message := 'All of this stock has been sold or used. Its cost was recognised at the time; nothing remains to convert.';
        ELSIF p_topolicy = 'DEFERRED' THEN
            IF r.remainingcost - r.deferredremainingcost <= 0.004 THEN
                status := 'AlreadyConverted'; message := 'The remaining stock is already deferred.';
            ELSIF v_exp.genericexpenseid IS NULL THEN
                status := 'ReconciliationRequired';
                message := 'This purchase has no expense record (it predates automatic purchase expenses), so no expense can be reversed. Reconcile it first.';
            ELSE
                eligibleamount := ROUND((r.remainingcost - r.deferredremainingcost) * v_factor, 2);
                IF eligibleamount > v_standing - v_used THEN
                    eligibleamount := GREATEST(ROUND(v_standing - v_used, 2), 0);
                    IF eligibleamount <= 0 THEN
                        status := 'ReconciliationRequired';
                        message := 'The purchase expense has already been fully reversed or adjusted.';
                    ELSE
                        message := 'Limited to the part of the purchase expense still standing.';
                    END IF;
                END IF;
                v_used := v_used + eligibleamount;
            END IF;
        ELSE
            IF r.deferredremainingcost <= 0.004 THEN
                status := 'AlreadyConverted'; message := 'The remaining stock is already expensed.';
            ELSE
                eligibleamount := r.deferredremainingcost;
            END IF;
        END IF;
        RETURN NEXT;
    END LOOP;
END $$;

-- -------------------------------------------------------------------- post ---
CREATE OR REPLACE FUNCTION public.spgenericcost_recognitionadjust(
    p_farmid text, p_purchaseid integer, p_layerids integer[], p_topolicy text, p_approach text,
    p_effectivedate date, p_reason text, p_requestkey text, p_expectedamount numeric,
    p_updateproductdefault boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    pu        genericpurchases%ROWTYPE;
    v_exp     genericexpenses%ROWTYPE;
    v_id      integer;
    v_ref     text;
    v_today   date := public.fncompany_businessdate(p_farmid);
    v_earliest date;
    v_total   numeric := 0;
    v_from    text;
    v_cat     integer;
    v_eid     integer;
    v_pv      record;
    v_l       genericcostlayers%ROWTYPE;
    v_after   numeric;
    v_amt     numeric;
    v_n       integer := 0;
    v_prev    text;
    v_prod    record;
BEGIN
    IF p_topolicy NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED') THEN
        RAISE EXCEPTION 'Choose Expense at purchase or Deferred.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_approach, 'REMAINING') <> 'REMAINING' THEN
        RAISE EXCEPTION 'Recalculate historical recognition is not available yet. Use "Adjust remaining inventory only".' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'A reason is required for a cost recognition adjustment.' USING ERRCODE = 'P0001';
    END IF;
    IF p_effectivedate IS NULL THEN
        RAISE EXCEPTION 'Choose the date the adjustment takes effect.' USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericcostrecadj:' || p_farmid));

    -- the same request twice (double click, retry): the first result, nothing new
    IF NULLIF(btrim(COALESCE(p_requestkey, '')), '') IS NOT NULL THEN
        SELECT genericcostrecognitionadjustmentid INTO v_id FROM genericcostrecognitionadjustments
        WHERE farmid = p_farmid AND requestkey = p_requestkey;
        IF v_id IS NOT NULL THEN
            RETURN public.spgenericcost_recognitionadjustment_get(p_farmid, v_id) || jsonb_build_object('duplicate', true);
        END IF;
    END IF;

    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = p_purchaseid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found for this company.' USING ERRCODE = 'P0001'; END IF;

    -- lock every layer of the purchase (same order as a draw) so no sale can
    -- take stock at the old treatment while this runs
    PERFORM 1 FROM genericcostlayers l WHERE l.farmid = p_farmid AND l.purchaseid = p_purchaseid
    ORDER BY l.genericcostlayerid FOR UPDATE;

    IF to_regclass('pg_temp._cra_pv') IS NULL THEN
        CREATE TEMP TABLE _cra_pv ON COMMIT DROP AS
            SELECT * FROM public.fngenericcost_recognitionpreview(p_farmid, p_purchaseid, p_topolicy) LIMIT 0;
    ELSE
        TRUNCATE _cra_pv;
    END IF;
    INSERT INTO _cra_pv SELECT * FROM public.fngenericcost_recognitionpreview(p_farmid, p_purchaseid, p_topolicy);
    DELETE FROM _cra_pv WHERE p_layerids IS NOT NULL AND NOT (genericcostlayerid = ANY (p_layerids));

    IF p_layerids IS NOT NULL AND (SELECT COUNT(*) FROM _cra_pv) < cardinality(p_layerids) THEN
        RAISE EXCEPTION 'Some selected lines do not belong to this purchase.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0) THEN
        RAISE EXCEPTION '%', COALESCE((SELECT string_agg(DISTINCT message, ' ') FROM _cra_pv WHERE message IS NOT NULL),
                                      'Nothing on this purchase can be adjusted.') USING ERRCODE = 'P0001';
    END IF;

    SELECT MAX(earliestdate) INTO v_earliest FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0;
    IF p_effectivedate > v_today THEN
        RAISE EXCEPTION 'The adjustment cannot be dated in the future (today is %).', v_today USING ERRCODE = 'P0001';
    END IF;
    IF p_effectivedate < v_earliest THEN
        RAISE EXCEPTION 'The adjustment cannot be dated before % -- the last time this stock moved (or the purchase / recognition start date).', v_earliest
            USING ERRCODE = 'P0001';
    END IF;

    SELECT ROUND(SUM(eligibleamount), 2) INTO v_total FROM _cra_pv WHERE status = 'Eligible';
    IF p_expectedamount IS NOT NULL AND ABS(v_total - p_expectedamount) > 0.004 THEN
        RAISE EXCEPTION 'The figures changed since the preview (now %, preview %): stock was sold or used meanwhile. Refresh the preview and try again.',
            v_total, p_expectedamount USING ERRCODE = 'P0001';
    END IF;

    SELECT CASE WHEN COUNT(DISTINCT currentpolicy) = 1 THEN MIN(currentpolicy) ELSE 'MIXED' END INTO v_from
    FROM _cra_pv WHERE status = 'Eligible';

    IF pu.genericexpenseid IS NOT NULL THEN
        SELECT * INTO v_exp FROM genericexpenses WHERE genericexpenseid = pu.genericexpenseid;
    END IF;
    v_cat := COALESCE(v_exp.genericexpensecategoryid,
                      public.spgenericexpensecategory_ensurenamed(p_farmid, 'Inventory Purchases',
                          'Stock bought for resale or use (expensed at purchase).'));

    SELECT 'CRA-' || lpad((COUNT(*) + 1)::text, 6, '0') INTO v_ref
    FROM genericcostrecognitionadjustments WHERE farmid = p_farmid;

    INSERT INTO genericcostrecognitionadjustments (farmid, reference, purchaseid, approach, frompolicy, topolicy, effectivedate,
                                                   reason, amount, deferredchange, originalexpenseid, status, requestkey,
                                                   productdefaultsupdated, createdby)
    VALUES (p_farmid, v_ref, p_purchaseid, 'REMAINING', v_from, p_topolicy, p_effectivedate, btrim(p_reason),
            CASE WHEN p_topolicy = 'DEFERRED' THEN -v_total ELSE v_total END,
            CASE WHEN p_topolicy = 'DEFERRED' THEN v_total ELSE -v_total END,
            pu.genericexpenseid, 'Posted', NULLIF(btrim(COALESCE(p_requestkey, '')), ''),
            COALESCE(p_updateproductdefault, false), p_by)
    RETURNING genericcostrecognitionadjustmentid INTO v_id;

    FOR v_pv IN SELECT * FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0 ORDER BY genericcostlayerid LOOP
        SELECT * INTO v_l FROM genericcostlayers WHERE genericcostlayerid = v_pv.genericcostlayerid;
        v_amt := v_pv.eligibleamount;
        IF p_topolicy = 'DEFERRED' THEN
            v_after := v_l.deferredremainingcost + v_amt;
            UPDATE genericcostlayers
            SET    originaldeferredtotalcost = COALESCE(originaldeferredtotalcost, deferredtotalcost),
                   deferredtotalcost         = deferredtotalcost + v_amt,
                   deferredremainingcost     = v_after,
                   currentrecognitionpolicy  = 'DEFERRED',
                   lastrecognitionadjustmentid = v_id
            WHERE  genericcostlayerid = v_l.genericcostlayerid;
        ELSE
            v_after := 0;
            UPDATE genericcostlayers
            SET    originaldeferredtotalcost = COALESCE(originaldeferredtotalcost, deferredtotalcost),
                   deferredtotalcost         = GREATEST(deferredtotalcost - v_amt, 0),
                   deferredremainingcost     = 0,
                   currentrecognitionpolicy  = 'EXPENSE_AT_PURCHASE',
                   lastrecognitionadjustmentid = v_id
            WHERE  genericcostlayerid = v_l.genericcostlayerid;
        END IF;
        INSERT INTO genericcostrecognitionadjustmentlines (adjustmentid, farmid, purchaseid, genericcostlayerid, genericproductid,
                                                           frompolicy, topolicy, originalquantity, remainingquantity, totalcost,
                                                           remainingcost, deferredbefore, deferredafter, amount)
        VALUES (v_id, p_farmid, p_purchaseid, v_l.genericcostlayerid, v_l.genericproductid, v_pv.currentpolicy, p_topolicy,
                v_l.originalquantity, v_l.remainingquantity, v_l.totalcost, v_l.remainingcost,
                v_l.deferredremainingcost, v_after, CASE WHEN p_topolicy = 'DEFERRED' THEN -v_amt ELSE v_amt END);
        v_n := v_n + 1;
    END LOOP;

    -- the linked non-cash expense row (never cash: NonCash, no cash account)
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                 genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                 sourcetype, sourceid, amountpaid, genericsupplierid, branchid)
    VALUES (p_farmid, p_effectivedate::timestamp, v_cat,
            left(format('Cost recognition adjustment %s: %s %s', v_ref,
                        COALESCE(NULLIF(btrim(pu.invoicenumber), ''), 'Purchase #' || pu.genericpurchaseid),
                        CASE WHEN p_topolicy = 'DEFERRED' THEN '-> deferred until sold or used' ELSE '-> expensed now' END), 500),
            CASE WHEN p_topolicy = 'DEFERRED' THEN -v_total ELSE v_total END,
            'NonCash', NULL, 'Approved',
            'Non-cash cost recognition adjustment. No cash, supplier or stock change. Reason: ' || btrim(p_reason),
            COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() AT TIME ZONE 'utc'),
            'GenericCostRecognitionAdjustment', v_id, CASE WHEN p_topolicy = 'DEFERRED' THEN -v_total ELSE v_total END,
            pu.genericsupplierid, v_exp.branchid)
    RETURNING genericexpenseid INTO v_eid;
    UPDATE genericcostrecognitionadjustments SET genericexpenseid = v_eid WHERE genericcostrecognitionadjustmentid = v_id;

    -- optional: the products' default for FUTURE purchases (history untouched)
    IF COALESCE(p_updateproductdefault, false) THEN
        FOR v_prod IN SELECT DISTINCT genericproductid FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0 LOOP
            SELECT recognitionpolicy INTO v_prev FROM genericproducts WHERE genericproductid = v_prod.genericproductid AND farmid = p_farmid;
            IF v_prev IS DISTINCT FROM p_topolicy THEN
                UPDATE genericproducts SET recognitionpolicy = p_topolicy
                WHERE genericproductid = v_prod.genericproductid AND farmid = p_farmid;
                INSERT INTO genericcostingpolicylog (farmid, scope, genericproductid, oldmethod, newmethod, changedby, reason, field)
                VALUES (p_farmid, 'Product', v_prod.genericproductid, v_prev, p_topolicy, p_by,
                        'With cost recognition adjustment ' || v_ref || ': ' || btrim(p_reason), 'Recognition');
            END IF;
        END LOOP;
    END IF;

    PERFORM public.fngenericcost_assertlayers(p_farmid, p_purchaseid);
    RETURN public.spgenericcost_recognitionadjustment_get(p_farmid, v_id);
END $$;

-- Invariants after any adjustment: deferred cost never negative or above the
-- remaining cost; quantities and costs are not ours to change.
CREATE OR REPLACE FUNCTION public.fngenericcost_assertlayers(p_farmid text, p_purchaseid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_bad integer;
BEGIN
    SELECT COUNT(*) INTO v_bad FROM genericcostlayers l
    WHERE l.farmid = p_farmid AND l.purchaseid = p_purchaseid
      AND (l.deferredremainingcost < -0.004 OR l.deferredremainingcost > l.remainingcost + 0.01
           OR l.deferredremainingcost > l.deferredtotalcost + 0.01);
    IF v_bad > 0 THEN
        RAISE EXCEPTION 'Cost recognition check failed on % layer(s) of purchase %: deferred cost out of range. Nothing was posted.', v_bad, p_purchaseid
            USING ERRCODE = 'P0001';
    END IF;
END $$;

-- ----------------------------------------------------------------- reverse ---
-- Exact reversal only while the stock the adjustment moved is untouched (no
-- sale, use, return or later adjustment on its layers). Otherwise refused with
-- the reason; a new adjustment in the other direction is the correction.
CREATE OR REPLACE FUNCTION public.spgenericcost_recognitionadjustment_reverse(
    p_farmid text, p_adjustmentid integer, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    ad      genericcostrecognitionadjustments%ROWTYPE;
    v_ln    record;
    v_l     genericcostlayers%ROWTYPE;
    v_today date := public.fncompany_businessdate(p_farmid);
    v_eid   integer;
    v_e     genericexpenses%ROWTYPE;
    v_block text := '';
BEGIN
    IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'A reason is required to reverse an adjustment.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcostrecadj:' || p_farmid));
    SELECT * INTO ad FROM genericcostrecognitionadjustments
    WHERE genericcostrecognitionadjustmentid = p_adjustmentid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Adjustment not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF ad.status = 'Reversed' THEN
        RETURN public.spgenericcost_recognitionadjustment_get(p_farmid, p_adjustmentid) || jsonb_build_object('duplicate', true);
    END IF;

    FOR v_ln IN SELECT * FROM genericcostrecognitionadjustmentlines WHERE adjustmentid = p_adjustmentid ORDER BY genericcostlayerid LOOP
        SELECT * INTO v_l FROM genericcostlayers WHERE genericcostlayerid = v_ln.genericcostlayerid FOR UPDATE;
        IF v_l.lastrecognitionadjustmentid IS DISTINCT FROM p_adjustmentid THEN
            v_block := v_block || format(' A later adjustment changed %s again.', (SELECT productname FROM genericproducts WHERE genericproductid = v_l.genericproductid));
        ELSIF ABS(v_l.remainingquantity - v_ln.remainingquantity) > 0.0000005 OR ABS(v_l.deferredremainingcost - v_ln.deferredafter) > 0.004 THEN
            v_block := v_block || format(' %s: stock was sold, used or returned since (on hand %s, was %s).',
                (SELECT productname FROM genericproducts WHERE genericproductid = v_l.genericproductid),
                trim_scale(v_l.remainingquantity), trim_scale(v_ln.remainingquantity));
        END IF;
    END LOOP;
    IF v_block <> '' THEN
        RAISE EXCEPTION 'This adjustment cannot be reversed exactly.% Make a new adjustment in the other direction instead -- it moves only what is still on hand.', v_block
            USING ERRCODE = 'P0001';
    END IF;

    FOR v_ln IN SELECT * FROM genericcostrecognitionadjustmentlines WHERE adjustmentid = p_adjustmentid LOOP
        UPDATE genericcostlayers
        SET    deferredremainingcost = v_ln.deferredbefore,
               deferredtotalcost     = GREATEST(deferredtotalcost - (v_ln.deferredafter - v_ln.deferredbefore), 0),
               currentrecognitionpolicy = CASE WHEN v_ln.frompolicy = recognitionpolicy THEN NULL ELSE v_ln.frompolicy END,
               lastrecognitionadjustmentid = (SELECT MAX(al.adjustmentid) FROM genericcostrecognitionadjustmentlines al
                                               JOIN genericcostrecognitionadjustments a2 ON a2.genericcostrecognitionadjustmentid = al.adjustmentid
                                               WHERE al.genericcostlayerid = v_ln.genericcostlayerid AND a2.status = 'Posted'
                                                 AND al.adjustmentid <> p_adjustmentid)
        WHERE  genericcostlayerid = v_ln.genericcostlayerid;
    END LOOP;

    SELECT * INTO v_e FROM genericexpenses WHERE genericexpenseid = ad.genericexpenseid;
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                 genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                 sourcetype, sourceid, amountpaid, genericsupplierid, branchid)
    VALUES (p_farmid, v_today::timestamp, v_e.genericexpensecategoryid,
            left('Reversal of cost recognition adjustment ' || ad.reference, 500), -ad.amount, 'NonCash', NULL, 'Approved',
            'Non-cash. Reverses ' || ad.reference || '. Reason: ' || btrim(p_reason),
            COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() AT TIME ZONE 'utc'),
            'GenericCostRecognitionAdjustmentReversal', ad.genericcostrecognitionadjustmentid, -ad.amount,
            v_e.genericsupplierid, v_e.branchid)
    RETURNING genericexpenseid INTO v_eid;

    UPDATE genericcostrecognitionadjustments
    SET    status = 'Reversed', reversalexpenseid = v_eid, reversedby = p_by, reversedat = (now() AT TIME ZONE 'utc'),
           reversaldate = v_today, reversalreason = btrim(p_reason)
    WHERE  genericcostrecognitionadjustmentid = p_adjustmentid;

    PERFORM public.fngenericcost_assertlayers(p_farmid, ad.purchaseid);
    RETURN public.spgenericcost_recognitionadjustment_get(p_farmid, p_adjustmentid);
END $$;

-- -------------------------------------------------------------------- read ---
CREATE OR REPLACE FUNCTION public.spgenericcost_recognitionadjustment_get(p_farmid text, p_adjustmentid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'adjustmentId', ad.genericcostrecognitionadjustmentid, 'reference', ad.reference, 'batchId', ad.batchid,
        'purchaseId', ad.purchaseid,
        'purchaseRef', COALESCE(NULLIF(btrim(pu.invoicenumber), ''), 'Purchase #' || pu.genericpurchaseid),
        'purchaseDate', pu.purchasedate::date, 'supplierName', s.suppliername,
        'approach', ad.approach, 'fromPolicy', ad.frompolicy, 'toPolicy', ad.topolicy,
        'effectiveDate', ad.effectivedate, 'reason', ad.reason, 'amount', ad.amount, 'deferredChange', ad.deferredchange,
        'originalExpenseId', ad.originalexpenseid, 'originalExpenseAmount', oe.amount, 'originalExpenseDate', oe.expensedate::date,
        'expenseId', ad.genericexpenseid, 'reversalExpenseId', ad.reversalexpenseid,
        'status', ad.status, 'productDefaultsUpdated', ad.productdefaultsupdated,
        'createdBy', ad.createdby, 'createdAt', ad.createdat,
        'reversedBy', ad.reversedby, 'reversedAt', ad.reversedat, 'reversalDate', ad.reversaldate, 'reversalReason', ad.reversalreason,
        'cashImpact', 0, 'supplierImpact', 0, 'quantityImpact', 0,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'layerId', al.genericcostlayerid, 'productId', al.genericproductid, 'productName', p.productname,
                    'fromPolicy', al.frompolicy, 'toPolicy', al.topolicy,
                    'originalQuantity', al.originalquantity, 'remainingQuantity', al.remainingquantity,
                    'totalCost', al.totalcost, 'remainingCost', al.remainingcost,
                    'deferredBefore', al.deferredbefore, 'deferredAfter', al.deferredafter, 'amount', al.amount)
                    ORDER BY al.genericcostlayerid)
                  FROM genericcostrecognitionadjustmentlines al JOIN genericproducts p ON p.genericproductid = al.genericproductid
                  WHERE al.adjustmentid = ad.genericcostrecognitionadjustmentid), '[]'::jsonb))
    FROM genericcostrecognitionadjustments ad
    JOIN genericpurchases pu ON pu.genericpurchaseid = ad.purchaseid
    LEFT JOIN genericsuppliers s ON s.genericsupplierid = pu.genericsupplierid
    LEFT JOIN genericexpenses oe ON oe.genericexpenseid = ad.originalexpenseid
    WHERE ad.farmid = p_farmid AND ad.genericcostrecognitionadjustmentid = p_adjustmentid;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcost_recognitionadjustments_list(
    p_farmid text, p_purchaseid integer DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL,
    p_productid integer DEFAULT NULL, p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(x ORDER BY (x->>'adjustmentId')::int DESC), '[]'::jsonb)
    FROM (
        SELECT jsonb_build_object(
            'adjustmentId', ad.genericcostrecognitionadjustmentid, 'reference', ad.reference, 'batchId', ad.batchid,
            'purchaseId', ad.purchaseid,
            'purchaseRef', COALESCE(NULLIF(btrim(pu.invoicenumber), ''), 'Purchase #' || pu.genericpurchaseid),
            'supplierName', s.suppliername,
            'products', (SELECT string_agg(DISTINCT p.productname, ', ') FROM genericcostrecognitionadjustmentlines al
                         JOIN genericproducts p ON p.genericproductid = al.genericproductid
                         WHERE al.adjustmentid = ad.genericcostrecognitionadjustmentid),
            'approach', ad.approach, 'fromPolicy', ad.frompolicy, 'toPolicy', ad.topolicy,
            'effectiveDate', ad.effectivedate, 'reason', ad.reason, 'amount', ad.amount, 'deferredChange', ad.deferredchange,
            'originalExpenseId', ad.originalexpenseid, 'expenseId', ad.genericexpenseid, 'reversalExpenseId', ad.reversalexpenseid,
            'status', ad.status, 'createdBy', ad.createdby, 'createdAt', ad.createdat,
            'reversedBy', ad.reversedby, 'reversalDate', ad.reversaldate, 'reversalReason', ad.reversalreason) AS x
        FROM genericcostrecognitionadjustments ad
        JOIN genericpurchases pu ON pu.genericpurchaseid = ad.purchaseid
        LEFT JOIN genericsuppliers s ON s.genericsupplierid = pu.genericsupplierid
        WHERE ad.farmid = p_farmid
          AND (p_purchaseid IS NULL OR ad.purchaseid = p_purchaseid)
          AND (p_from IS NULL OR ad.effectivedate >= p_from)
          AND (p_to IS NULL OR ad.effectivedate <= p_to)
          AND (p_status IS NULL OR ad.status = p_status)
          AND (p_productid IS NULL OR EXISTS (SELECT 1 FROM genericcostrecognitionadjustmentlines al
                                              WHERE al.adjustmentid = ad.genericcostrecognitionadjustmentid
                                                AND al.genericproductid = p_productid))
    ) t;
$$;

CREATE OR REPLACE FUNCTION public.spgenericcost_recognitionpreview(p_farmid text, p_purchaseid integer, p_topolicy text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'purchaseId', pu.genericpurchaseid,
        'purchaseRef', COALESCE(NULLIF(btrim(pu.invoicenumber), ''), 'Purchase #' || pu.genericpurchaseid),
        'purchaseDate', pu.purchasedate::date, 'supplierName', s.suppliername, 'status', pu.status,
        'purchaseTotal', pu.totalamount, 'originalExpenseId', pu.genericexpenseid, 'originalExpenseAmount', e.amount,
        'today', public.fncompany_businessdate(p_farmid), 'toPolicy', p_topolicy,
        'activeAdjustments', (SELECT COUNT(*) FROM genericcostrecognitionadjustments ad
                              WHERE ad.farmid = p_farmid AND ad.purchaseid = pu.genericpurchaseid AND ad.status = 'Posted'),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'layerId', v.genericcostlayerid, 'productId', v.genericproductid, 'productName', v.productname, 'unit', v.unit,
                    'originalQuantity', v.originalquantity, 'remainingQuantity', v.remainingquantity, 'consumedQuantity', v.consumedquantity,
                    'totalCost', v.totalcost, 'remainingCost', v.remainingcost, 'consumedCost', v.consumedcost,
                    'recognizedCost', v.recognizedcost, 'deferredRemainingCost', v.deferredremainingcost,
                    'originalPolicy', v.originalpolicy, 'currentPolicy', v.currentpolicy,
                    'eligibleAmount', v.eligibleamount, 'status', v.status, 'message', v.message, 'earliestDate', v.earliestdate)
                    ORDER BY v.genericcostlayerid)
                  FROM public.fngenericcost_recognitionpreview(p_farmid, pu.genericpurchaseid, p_topolicy) v), '[]'::jsonb),
        -- 546: approved partner profit runs cover days; an adjustment dated on
        -- or before this date changes profit they already shared (warned).
        'partnershipCoveredTo', (
            SELECT MAX(pa.periodto) FROM genericpartnerallocations pa
            WHERE pa.farmid = p_farmid AND pa.status = 'Approved')
    )
    FROM genericpurchases pu
    LEFT JOIN genericsuppliers s ON s.genericsupplierid = pu.genericsupplierid
    LEFT JOIN genericexpenses e ON e.genericexpenseid = pu.genericexpenseid
    WHERE pu.farmid = p_farmid AND pu.genericpurchaseid = p_purchaseid;
$$;

-- Deferred inventory cost movement for a period, from stored history:
-- opening + new deferred purchases + converted to deferred - converted to
-- expense - recognised (sold / used / lost) +/- returns = closing.
CREATE OR REPLACE FUNCTION public.spgenericcost_deferredreconciliation(p_farmid text, p_from date, p_to date)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH ev AS (
        SELECT l.acquisitiondate::date AS d, 'acquired' AS k, COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost) AS amt
        FROM genericcostlayers l WHERE l.farmid = p_farmid
        UNION ALL
        SELECT ad.effectivedate, CASE WHEN al.deferredafter >= al.deferredbefore THEN 'toDeferred' ELSE 'toExpense' END,
               al.deferredafter - al.deferredbefore
        FROM genericcostrecognitionadjustmentlines al
        JOIN genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
        WHERE al.farmid = p_farmid
        UNION ALL
        SELECT ad.reversaldate, 'reversed', -(al.deferredafter - al.deferredbefore)
        FROM genericcostrecognitionadjustmentlines al
        JOIN genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
        WHERE al.farmid = p_farmid AND ad.status = 'Reversed'
        UNION ALL
        SELECT m.movementdate::date, CASE WHEN a.kind = 'Retire' THEN 'other' ELSE 'recognised' END, -a.deferredcost
        FROM genericcostallocations a JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        WHERE a.farmid = p_farmid AND a.genericcostlayerid IS NOT NULL
        UNION ALL
        SELECT m.movementdate::date, 'returned', r.deferredcost
        FROM genericcostrestorations r JOIN genericstockmovements m ON m.genericstockmovementid = r.restoringmovementid
        WHERE r.farmid = p_farmid AND r.genericcostlayerid IS NOT NULL
    )
    SELECT jsonb_build_object(
        'from', p_from, 'to', p_to,
        'opening',            ROUND(COALESCE(SUM(amt) FILTER (WHERE d < p_from), 0), 2),
        'newDeferredPurchases', ROUND(COALESCE(SUM(amt) FILTER (WHERE k = 'acquired' AND d BETWEEN p_from AND p_to), 0), 2),
        'convertedToDeferred', ROUND(COALESCE(SUM(amt) FILTER (WHERE k = 'toDeferred' AND d BETWEEN p_from AND p_to), 0), 2),
        'convertedToExpense', ROUND(COALESCE(-SUM(amt) FILTER (WHERE k = 'toExpense' AND d BETWEEN p_from AND p_to), 0), 2),
        'adjustmentsReversed', ROUND(COALESCE(SUM(amt) FILTER (WHERE k = 'reversed' AND d BETWEEN p_from AND p_to), 0), 2),
        'recognised',         ROUND(COALESCE(-SUM(amt) FILTER (WHERE k = 'recognised' AND d BETWEEN p_from AND p_to), 0), 2),
        'returned',           ROUND(COALESCE(SUM(amt) FILTER (WHERE k = 'returned' AND d BETWEEN p_from AND p_to), 0), 2),
        'otherAdjustments',   ROUND(COALESCE(SUM(amt) FILTER (WHERE k = 'other' AND d BETWEEN p_from AND p_to), 0), 2),
        'closing',            ROUND(COALESCE(SUM(amt) FILTER (WHERE d <= p_to), 0), 2),
        'currentOnLayers',    (SELECT ROUND(COALESCE(SUM(deferredremainingcost), 0), 2) FROM genericcostlayers WHERE farmid = p_farmid))
    FROM ev;
$$;

-- ============================ patched live bodies ===

-- ---- fngenericpnl_lines (live body, 565 patch) ----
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
    -- 565: cost recognition adjustments (and their reversals) net against the
    -- purchase expense they correct, on their own effective date.
    SELECT 'direct', 'Inventory purchases', e.expensedate::date,
           'Expense #' || e.genericexpenseid, coalesce(e.description, 'Cost recognition adjustment'),
           e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericexpenses e
    WHERE e.farmid = p_farmid AND public.fngenericcost_isadjustmentrow(e.sourcetype) AND e.amount <> 0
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
      AND NOT public.fngenericcost_isadjustmentrow(e.sourcetype)   -- 565: in Inventory purchases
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

-- ---- fngenericfa_events (live body, 565 patch) ----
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
        -- ---- 565: cost recognition adjustment: non-cash, nets Inventory purchases
        SELECT 'CostRecognitionAdjustment:' || e.genericexpenseid, e.expensedate::date, e.createdat::timestamp,
               'CostRecognitionAdjustment', e.sourceid, 'Inventory purchases',
               COALESCE(NULLIF(btrim(e.description), ''), 'Cost recognition adjustment'),
               0, 0, 0, e.amount, NULL::int, FALSE, 2, 'Inventory purchases', NULL::text,
               CASE WHEN e.sourcetype = 'GenericCostRecognitionAdjustmentReversal' THEN 'Reversal' ELSE 'Posted' END
        FROM   genericexpenses e
        WHERE  lower(e.farmid::text) = lower(p_farmid)
          AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE
          AND  public.fngenericcost_isadjustmentrow(e.sourcetype) AND e.amount <> 0
          AND  e.expensedate::date BETWEEN p_from AND p_to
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
               WHEN 'CostRecognitionAdjustment' THEN 'Inventory cost recognition adjustment'
               ELSE COALESCE(e.st, 'Other') END,
           COALESCE(e.cat, 'Other'), e.descr, e.st, e.sid, e.st || ' #' || COALESCE(e.sid::text, ''),
           ROUND(e.mi, 2), ROUND(e.mo, 2), ROUND(e.rev, 2), ROUND(e.exp, 2), ROUND(e.rev - e.exp, 2),
           e.hascash AND (e.mi <> 0 OR e.mo <> 0),
           NOT (e.hascash AND (e.mi <> 0 OR e.mo <> 0)) AND NOT e.trf,
           e.trf, e.acc, e.party, e.pl, e.stat
    FROM   ev e;
$function$;

-- ---- fngenericproject_keyshares (live body, 565 patch) ----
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
    ), adj_share AS (
        -- 565: a cost recognition adjustment follows the projects of the purchase
        -- lines it moved, weighted by each line's amount.
        SELECT al.adjustmentid AS keyid, a.genericprojectid AS projectid,
               sum(a.share * (al.amount / NULLIF(t.tot, 0))
                   * CASE WHEN pt.tot <> 0 THEN i.linetotal / pt.tot ELSE 1.0 / pt.cnt END) AS share
        FROM genericcostrecognitionadjustmentlines al
        JOIN (SELECT adjustmentid, sum(amount) AS tot FROM genericcostrecognitionadjustmentlines
              WHERE farmid = p_farmid GROUP BY 1) t ON t.adjustmentid = al.adjustmentid
        JOIN genericpurchaseitems i ON i.genericpurchaseid = al.purchaseid AND i.genericproductid = al.genericproductid
        JOIN (SELECT genericpurchaseid, genericproductid, sum(linetotal) AS tot, count(*) AS cnt
              FROM genericpurchaseitems WHERE farmid = p_farmid GROUP BY 1, 2) pt
          ON pt.genericpurchaseid = i.genericpurchaseid AND pt.genericproductid = i.genericproductid
        JOIN a ON a.sourcetype = 'PurchaseLine' AND a.sourceid = i.genericpurchaseid AND a.sourcelineid = i.genericpurchaseitemid
        WHERE al.farmid = p_farmid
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
        UNION ALL
        -- 565: an adjustment row (and its reversal) follows its adjusted lines.
        SELECT 'Expense', e.genericexpenseid, s.projectid, s.share, 'Direct'
        FROM genericexpenses e
        JOIN adj_share s ON s.keyid = e.sourceid
        WHERE e.farmid = p_farmid AND public.fngenericcost_isadjustmentrow(e.sourcetype)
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

-- ---- spgenericproject_labels (live body, 565 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericproject_labels(p_farmid text, p_sourcetype text, p_ids integer[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH a AS (
        -- Stored tags (unchanged from 483) for every type except payments.
        SELECT a.sourceid, a.genericprojectid,
               CASE WHEN a.sourcetype IN ('SaleLine', 'PurchaseLine') THEN NULL ELSE a.share END AS share
        FROM genericprojectallocations a
        WHERE p_sourcetype NOT IN ('CustomerPayment', 'SupplierPayment', 'DeferredLot')
          AND a.farmid = p_farmid AND a.status = 'Active'
          AND a.sourcetype = CASE p_sourcetype WHEN 'Sale' THEN 'SaleLine' WHEN 'Purchase' THEN 'PurchaseLine' ELSE p_sourcetype END
          AND (p_ids IS NULL OR a.sourceid = ANY (p_ids))
        UNION ALL
        -- 529: expense rows made by a purchase, payroll run or internal use
        -- follow the project of the record that made them.
        SELECT e.genericexpenseid, s.genericprojectid,
               CASE WHEN s.sourcetype IN ('PurchaseLine', 'SaleLine') THEN NULL ELSE s.share END
        FROM genericexpenses e
        JOIN genericprojectallocations s
          ON s.farmid = e.farmid AND s.status = 'Active' AND s.sourceid = e.sourceid
         AND s.sourcetype = CASE e.sourcetype WHEN 'Purchase' THEN 'PurchaseLine'
                                              WHEN 'GenericPayrollRun' THEN 'PayrollRun'
                                              WHEN 'GenericInternalUsage' THEN 'InternalUsage'
                                              -- 560: 559's automatic stock-cost rows
                                              WHEN 'GenericSaleCost' THEN 'SaleLine'
                                              WHEN 'GenericInternalUsageCost' THEN 'InternalUsage' END
        WHERE p_sourcetype = 'Expense' AND e.farmid = p_farmid AND e.sourcetype IS NOT NULL
          AND (p_ids IS NULL OR e.genericexpenseid = ANY (p_ids))
          AND NOT EXISTS (SELECT 1 FROM genericprojectallocations o
                          WHERE o.farmid = e.farmid AND o.status = 'Active'
                            AND o.sourcetype = 'Expense' AND o.sourceid = e.genericexpenseid)
        UNION ALL
        -- 565: a cost recognition adjustment row shows the projects of the
        -- purchase lines it adjusted.
        SELECT e.genericexpenseid, s.genericprojectid, NULL::numeric
        FROM genericexpenses e
        JOIN genericcostrecognitionadjustmentlines al ON al.adjustmentid = e.sourceid AND al.farmid = e.farmid
        JOIN genericpurchaseitems i ON i.genericpurchaseid = al.purchaseid AND i.genericproductid = al.genericproductid
        JOIN genericprojectallocations s ON s.farmid = e.farmid AND s.status = 'Active' AND s.sourcetype = 'PurchaseLine'
         AND s.sourceid = i.genericpurchaseid AND s.sourcelineid = i.genericpurchaseitemid
        WHERE p_sourcetype = 'Expense' AND e.farmid = p_farmid AND public.fngenericcost_isadjustmentrow(e.sourcetype)
          AND (p_ids IS NULL OR e.genericexpenseid = ANY (p_ids))
          AND NOT EXISTS (SELECT 1 FROM genericprojectallocations o
                          WHERE o.farmid = e.farmid AND o.status = 'Active'
                            AND o.sourcetype = 'Expense' AND o.sourceid = e.genericexpenseid)
        UNION ALL
        -- Payments: what they paid follows the documents, the rest the advance.
        SELECT k.keyid, k.projectid, k.share
        FROM fngenericproject_keyshares(p_farmid) k
        WHERE p_sourcetype IN ('CustomerPayment', 'SupplierPayment')
          AND k.keytype = p_sourcetype || 'Cash'
          AND k.share > 0
          AND (p_ids IS NULL OR k.keyid = ANY (p_ids))
        UNION ALL
        -- 501: a deferred-cost lot is a stock-in movement; a purchase lot belongs
        -- to the projects of its purchase's lines for that product. Other lots
        -- (opening stock, adjustments, production) are General.
        SELECT m.genericstockmovementid, a.genericprojectid, NULL::numeric
        FROM genericstockmovements m
        JOIN genericpurchaseitems i ON i.genericpurchaseid = m.referenceid AND i.genericproductid = m.genericproductid
        JOIN genericprojectallocations a ON a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = 'PurchaseLine'
             AND a.sourceid = i.genericpurchaseid AND a.sourcelineid = i.genericpurchaseitemid
        WHERE p_sourcetype = 'DeferredLot' AND m.farmid = p_farmid AND m.referencetype = 'Purchase'
          AND (p_ids IS NULL OR m.genericstockmovementid = ANY (p_ids))
    ), per AS (
        -- One entry per (record, project). A share is only given when every row
        -- behind it has one.
        SELECT a.sourceid, a.genericprojectid,
               CASE WHEN bool_or(a.share IS NULL) THEN NULL ELSE round(sum(a.share), 15) END AS share
        FROM a GROUP BY a.sourceid, a.genericprojectid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('sourceId', x.sourceid, 'projects', x.projects)), '[]'::jsonb)
    FROM (SELECT per.sourceid,
                 jsonb_agg(jsonb_build_object('projectId', per.genericprojectid,
                                              'label', p.projectnumber || ' — ' || p.name,
                                              'share', per.share)
                           ORDER BY p.projectnumber) AS projects
          FROM per JOIN genericprojects p ON p.genericprojectid = per.genericprojectid
          GROUP BY per.sourceid) x;
$function$;

-- ---- spgenericdailyclosing_submit (live body, 565 patch) ----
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
           AND NOT public.fngenericcost_isadjustmentrow(e.sourcetype)   -- 565: recognition adjustments neither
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

-- ---- spgenericcost_syncpurchaseexpense (live body, 565 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericcost_syncpurchaseexpense(p_purchaseid integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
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
    SELECT COALESCE(SUM(COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost)) /* 565: as acquired */, 0) INTO v_def FROM genericcostlayers l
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
END $function$;

-- ---- spgenericcost_documenteffects (live body, 565 patch) ----
CREATE OR REPLACE FUNCTION public.spgenericcost_documenteffects(p_farmid text, p_referencetype text, p_referenceid integer)
 RETURNS TABLE(genericproductid integer, productname text, movementid integer, movementdate timestamp without time zone, movementtype text, effect text, genericcostlayerid integer, layersource text, layerpolicy text, quantity numeric, unitcost numeric, cost numeric, deferredcost numeric, recognizedcost numeric, costingmethod text)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT l.genericproductid, p.productname::text, l.sourcemovementid, l.acquisitiondate, l.sourcetype,
           'NewLayer', l.genericcostlayerid, public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL),
           l.recognitionpolicy, l.originalquantity, l.unitcost, l.totalcost,
           COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost),              -- 565: as acquired
           l.totalcost - COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost), NULL
    FROM   genericcostlayers l JOIN genericproducts p ON p.genericproductid = l.genericproductid
    WHERE  l.farmid = p_farmid AND l.referencetype = p_referencetype AND l.referenceid = p_referenceid
    UNION ALL
    SELECT a.genericproductid, p.productname::text, a.consumermovementid, sm.movementdate, a.movementtype,
           a.kind, a.genericcostlayerid,
           CASE WHEN a.genericcostlayerid IS NULL THEN 'Provisional (no stock layer)'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
           l.recognitionpolicy, a.quantity, a.unitcost, a.cost, a.deferredcost, a.recognizedcost, a.costingmethod
    FROM   genericcostallocations a
    JOIN   genericproducts p ON p.genericproductid = a.genericproductid
    JOIN   genericstockmovements sm ON sm.genericstockmovementid = a.consumermovementid
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    WHERE  a.farmid = p_farmid AND a.referencetype = p_referencetype AND a.referenceid = p_referenceid
    UNION ALL
    SELECT a.genericproductid, p.productname::text, r.restoringmovementid, rm.movementdate, rm.movementtype,
           'Restore', r.genericcostlayerid,
           CASE WHEN r.genericcostlayerid IS NULL THEN 'Provisional deficit reduced'
                ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
           l.recognitionpolicy, r.quantity, CASE WHEN r.quantity > 0 THEN r.cost / r.quantity END, r.cost, r.deferredcost,
           -r.recognizedcost, NULL
    FROM   genericcostrestorations r
    JOIN   genericcostallocations a ON a.genericcostallocationid = r.genericcostallocationid
    JOIN   genericproducts p ON p.genericproductid = a.genericproductid
    JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
    LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
    WHERE  r.farmid = p_farmid AND rm.referencetype = p_referencetype AND rm.referenceid = p_referenceid
    UNION ALL
    -- 565: cost recognition adjustments of a purchase (and their reversals):
    -- deferredcost = change in deferred cost, recognizedcost = expense impact.
    SELECT al.genericproductid, p.productname::text, NULL::int, ad.effectivedate::timestamp, 'RecognitionAdjustment',
           'RecognitionAdjustment', al.genericcostlayerid, ad.reference || ': ' || al.frompolicy || ' -> ' || al.topolicy,
           al.topolicy, al.remainingquantity, NULL::numeric, al.remainingcost, al.deferredafter - al.deferredbefore, al.amount, NULL
    FROM   genericcostrecognitionadjustmentlines al
    JOIN   genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
    JOIN   genericproducts p ON p.genericproductid = al.genericproductid
    WHERE  al.farmid = p_farmid AND p_referencetype = 'Purchase' AND al.purchaseid = p_referenceid
    UNION ALL
    SELECT al.genericproductid, p.productname::text, NULL::int, ad.reversaldate::timestamp, 'RecognitionAdjustmentReversal',
           'RecognitionAdjustmentReversed', al.genericcostlayerid, ad.reference || ' reversed',
           al.frompolicy, al.remainingquantity, NULL::numeric, al.remainingcost, al.deferredbefore - al.deferredafter, -al.amount, NULL
    FROM   genericcostrecognitionadjustmentlines al
    JOIN   genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
    JOIN   genericproducts p ON p.genericproductid = al.genericproductid
    WHERE  al.farmid = p_farmid AND p_referencetype = 'Purchase' AND al.purchaseid = p_referenceid AND ad.status = 'Reversed'
    ORDER  BY 4, 3;
$function$;

-- ---- fngenericpurchase_reversalstate (live body, 565 patch) ----
CREATE OR REPLACE FUNCTION public.fngenericpurchase_reversalstate(p_farmid text, p_purchaseid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    pu          record;
    v_supplier  text;
    v_acctname  text;
    v_blockers  jsonb := '[]'::jsonb;
    v_lines     jsonb := '[]'::jsonb;
    v_pays      jsonb := '[]'::jsonb;
    v_alloc     numeric(14,2);
    v_fromcred  numeric(14,2);
    v_upfront   numeric(14,2);
    v_stock     numeric := 0;
    v_r         record;
    v_ok        boolean;
    v_why       text;
    v_allowed   jsonb;
    v_names     text;
    v_count     integer;
    v_fp        text;
BEGIN
    SELECT p.* INTO pu FROM genericpurchases p
    WHERE  p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid AND NOT COALESCE(p.isdeleted, false);
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false, 'purchaseId', p_purchaseid, 'blockers',
            jsonb_build_array(jsonb_build_object('code', 'NotFound', 'message', 'Purchase not found for this company.')),
            'payments', '[]'::jsonb, 'lines', '[]'::jsonb, 'fingerprint', '');
    END IF;

    IF pu.genericsupplierid IS NOT NULL THEN
        SELECT s.suppliername INTO v_supplier FROM genericsuppliers s
        WHERE  s.genericsupplierid = pu.genericsupplierid AND s.farmid = p_farmid;
    END IF;
    IF pu.genericcashaccountid IS NOT NULL THEN
        SELECT a.accountname INTO v_acctname FROM genericcashaccounts a
        WHERE  a.genericcashaccountid = pu.genericcashaccountid AND a.farmid = p_farmid;
    END IF;

    -- ---- blockers: the purchase itself
    IF pu.purchasereversalid IS NOT NULL THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'AlreadyReversed', 'message', 'This purchase has already been reversed.');
    ELSIF pu.status = 'Draft' THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'Draft', 'message', 'This purchase is still a draft: nothing was posted. Cancel the draft instead.');
    ELSIF pu.status <> 'Approved' THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'NotApproved', 'message', format('Only an approved purchase can be reversed (this one is %s).', pu.status));
    END IF;
    -- 565: its cost recognition was adjusted; that adjustment goes first.
    IF EXISTS (SELECT 1 FROM genericcostrecognitionadjustments ad
               WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid AND ad.status = 'Posted') THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'RecognitionAdjusted', 'message',
            'This purchase''s cost recognition was adjusted (' ||
            (SELECT string_agg(ad.reference, ', ' ORDER BY ad.genericcostrecognitionadjustmentid) FROM genericcostrecognitionadjustments ad
             WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid AND ad.status = 'Posted') ||
            '). Reverse the adjustment first (Recognition adjustment history).');
    END IF;

    -- ---- stock: what the purchase put in, per product, and whether any is used
    FOR v_r IN
        WITH mine AS (
            SELECT m.genericproductid, SUM(m.quantity) AS qty
            FROM   genericstockmovements m
            WHERE  m.farmid = p_farmid AND m.referencetype = 'Purchase' AND m.referenceid = p_purchaseid
              AND  m.movementtype IN ('PurchaseIn', 'PurchaseReversal')
            GROUP  BY m.genericproductid
            HAVING SUM(m.quantity) > 0
        ), lot AS (
            SELECT l.genericproductid, MIN(l.lotstart) AS lotstart
            FROM   fngenericdeferred_lots(p_farmid) l
            WHERE  l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid
            GROUP  BY l.genericproductid
        ), drawn AS (
            SELECT d.genericproductid, SUM(d.quantity) AS qty
            FROM   fngenericdeferred_draws(p_farmid) d
            WHERE  d.genericproductid IN (SELECT genericproductid FROM mine)
            GROUP  BY d.genericproductid
        )
        SELECT mine.genericproductid, mine.qty, p.productname, p.currentstock,
               COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit,
               lot.lotstart, COALESCE(drawn.qty, 0) AS drawn
        FROM   mine
        JOIN   genericproducts p ON p.genericproductid = mine.genericproductid AND p.farmid = p_farmid
        LEFT   JOIN lot   ON lot.genericproductid   = mine.genericproductid
        LEFT   JOIN drawn ON drawn.genericproductid = mine.genericproductid
        ORDER  BY p.productname
    LOOP
        v_lines := v_lines || jsonb_build_object(
            'productId', v_r.genericproductid, 'name', v_r.productname, 'quantity', v_r.qty,
            'unit', v_r.unit, 'inStock', COALESCE(v_r.currentstock, 0));
        v_stock := v_stock + v_r.qty;
        IF COALESCE(v_r.currentstock, 0) < v_r.qty - 0.0005 THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid, 'message',
                format('%s: only %s %s left in stock, but this purchase added %s. Some of it has been sold or used.',
                       v_r.productname, trim(to_char(COALESCE(v_r.currentstock, 0), 'FM999999999990.###')), v_r.unit,
                       trim(to_char(v_r.qty, 'FM999999999990.###'))));
        -- 555: the purchase's STORED cost layer decides (a LIFO / HIFO draw can use
        -- it while the old recomputed FIFO thinks it is untouched); the old check
        -- only when the purchase has no layer.
        ELSIF COALESCE(public.fngenericcost_sourceused(p_farmid, 'Purchase', p_purchaseid, v_r.genericproductid),
                       v_r.lotstart IS NOT NULL AND v_r.drawn > v_r.lotstart + 0.0005) THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid, 'message',
                format('%s: some of the stock from this purchase has already been sold or used.',
                       v_r.productname));
        END IF;
    END LOOP;

    -- ---- old Draft/Approve supplier payments linked to the purchase (no allocation rows)
    SELECT string_agg('#' || sp.genericsupplierpaymentid, ', ' ORDER BY sp.genericsupplierpaymentid) INTO v_names
    FROM   genericsupplierpayments sp
    WHERE  sp.farmid = p_farmid AND sp.linkedpurchaseid = p_purchaseid
      AND  sp.status = 'Approved' AND sp.sourcetype IS NULL
      AND  NOT public.fngenericpurchase_ismirrorpayment(sp.linkedpurchaseid, sp.linkedexpenseid);   -- 519: approve's own copy
    IF v_names IS NOT NULL THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'LegacyPayment', 'message',
            format('Supplier payment %s was made against this purchase the old way. Reverse it on Supplier Payments first.', v_names));
    END IF;

    -- ---- money: Supplier Payments applied here (not credit), one line per payment
    FOR v_r IN
        SELECT sp.genericsupplierpaymentid AS id, sp.amount, sp.paymentdate, sp.paymentmethod, sp.genericcashaccountid,
               a.accountname, COALESCE(NULLIF(btrim(sp.referenceno), ''), 'Supplier payment #' || sp.genericsupplierpaymentid) AS num,
               SUM(sa.amountapplied) AS applied,
               (SELECT COALESCE(SUM(o.amountapplied), 0) FROM supplierpaymentallocation o
                WHERE  o.farmid = p_farmid AND o.module = 'generic' AND o.paymentid = sp.genericsupplierpaymentid
                  AND  o.status = 'Posted' AND NOT (o.documenttype = 'Purchase' AND o.documentid = p_purchaseid AND NOT o.fromcredit)) AS elsewhere,
               EXISTS (SELECT 1 FROM genericsupplierrefundlines rl JOIN genericsupplierrefunds rf ON rf.refundid = rl.refundid
                       WHERE rl.farmid = p_farmid AND rl.genericsupplierpaymentid = sp.genericsupplierpaymentid AND rf.status = 'Posted') AS refunded
        FROM   supplierpaymentallocation sa
        JOIN   genericsupplierpayments sp ON sp.genericsupplierpaymentid = sa.paymentid AND sp.farmid = p_farmid
        LEFT   JOIN genericcashaccounts a ON a.genericcashaccountid = sp.genericcashaccountid
        WHERE  sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'Purchase'
          AND  sa.documentid = p_purchaseid AND sa.status = 'Posted' AND NOT sa.fromcredit
        GROUP  BY sp.genericsupplierpaymentid, sp.amount, sp.paymentdate, sp.paymentmethod, sp.genericcashaccountid, a.accountname, sp.referenceno
        ORDER  BY sp.genericsupplierpaymentid
    LOOP
        v_why := CASE
            WHEN v_r.elsewhere > 0 OR v_r.applied < v_r.amount - 0.005 THEN
                'This payment also paid other bills or left credit, so its share here becomes supplier credit. To get money back, reverse the payment itself on Supplier Payments.'
            WHEN v_r.refunded THEN
                'Part of this payment was already refunded, so its share here can only become supplier credit.'
            WHEN v_r.genericcashaccountid IS NULL THEN
                'This payment did not go through a cash account, so there is nothing to put back; it becomes supplier credit.'
            END;
        v_pays := v_pays || jsonb_build_object(
            'key', 'sp:' || v_r.id, 'source', 'SupplierPayment', 'paymentId', v_r.id, 'paymentNumbers', v_r.num,
            'allocated', v_r.applied, 'paymentDate', v_r.paymentdate, 'paymentMethod', v_r.paymentmethod,
            'cashAccountId', v_r.genericcashaccountid, 'cashAccountName', v_r.accountname,
            'allowed', CASE WHEN v_why IS NULL THEN '["KeepAsCredit","Refund"]'::jsonb ELSE '["KeepAsCredit"]'::jsonb END,
            'default', 'KeepAsCredit',
            'keepUnavailableReason', NULL, 'refundUnavailableReason', v_why, 'noCashNote', NULL);
    END LOOP;

    -- ---- money: paid when the purchase was entered (approval took it out of the account)
    SELECT COALESCE(SUM(sa.amountapplied) FILTER (WHERE NOT sa.fromcredit), 0),
           COALESCE(SUM(sa.amountapplied) FILTER (WHERE sa.fromcredit), 0)
    INTO   v_alloc, v_fromcred
    FROM   supplierpaymentallocation sa
    WHERE  sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'Purchase'
      AND  sa.documentid = p_purchaseid AND sa.status = 'Posted';
    v_upfront := GREATEST(ROUND(COALESCE(pu.amountpaid, 0) - v_alloc - v_fromcred, 2), 0);

    IF v_upfront > 0.004 AND pu.status = 'Approved' THEN
        v_allowed := CASE
            WHEN pu.genericsupplierid IS NULL THEN '["Refund"]'::jsonb
            WHEN pu.genericcashaccountid IS NULL THEN '["KeepAsCredit"]'::jsonb
            ELSE '["KeepAsCredit","Refund"]'::jsonb END;
        v_pays := jsonb_build_array(jsonb_build_object(
            'key', 'entry', 'source', 'PaidAtEntry', 'paymentId', NULL, 'paymentNumbers', 'Paid when the purchase was entered',
            'allocated', v_upfront, 'paymentDate', pu.purchasedate, 'paymentMethod', pu.paymentmethod,
            'cashAccountId', pu.genericcashaccountid, 'cashAccountName', v_acctname,
            'allowed', v_allowed,
            'default', CASE WHEN pu.genericsupplierid IS NULL THEN 'Refund' ELSE 'KeepAsCredit' END,
            'keepUnavailableReason', CASE WHEN pu.genericsupplierid IS NULL THEN 'This purchase has no supplier to hold the money as credit.' END,
            'refundUnavailableReason', CASE WHEN pu.genericcashaccountid IS NULL THEN 'This money did not go through a cash account.' END,
            'noCashNote', NULL)) || v_pays;
        IF pu.genericsupplierid IS NULL AND pu.genericcashaccountid IS NULL THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'NoCashAccount', 'message',
                'Money was paid on this purchase but it has neither a supplier to hold it as credit nor a cash account to refund it to.');
        END IF;
    END IF;

    SELECT count(*) INTO v_count FROM jsonb_array_elements(v_lines);
    v_fp := md5(concat_ws('|', pu.status, pu.amountpaid, pu.balance, pu.totalamount, pu.updatedat, pu.purchasereversalid,
                (SELECT string_agg(sa.allocationid || ':' || sa.status || ':' || sa.amountapplied, ',' ORDER BY sa.allocationid)
                 FROM supplierpaymentallocation sa WHERE sa.farmid = p_farmid AND sa.module = 'generic'
                   AND sa.documenttype = 'Purchase' AND sa.documentid = p_purchaseid),
                (SELECT string_agg((x->>'productId') || ':' || (x->>'inStock'), ',') FROM jsonb_array_elements(v_lines) x)));

    RETURN jsonb_build_object(
        'found', true, 'purchaseId', p_purchaseid, 'purchaseDate', pu.purchasedate,
        'itemName', CASE WHEN v_count = 0 THEN 'No stocked items'
                         WHEN v_count = 1 THEN v_lines->0->>'name'
                         ELSE v_count || ' items' END,
        'unit', CASE WHEN v_count = 1 THEN v_lines->0->>'unit' END,
        'quantity', v_stock, 'stockToRemove', v_stock, 'lines', v_lines,
        'supplierId', pu.genericsupplierid, 'supplierName', COALESCE(v_supplier, 'No supplier'),
        'total', COALESCE(pu.totalamount, 0), 'paid', COALESCE(pu.amountpaid, 0),
        'creditApplied', v_fromcred,
        'outstanding', GREATEST(COALESCE(pu.totalamount, 0) - COALESCE(pu.amountpaid, 0), 0),
        'deferred', false, 'costOnPl', false,
        'payments', v_pays,
        'supplierCreditNow', COALESCE((SELECT SUM(fngenericsupplierpayment_unapplied(p_farmid, sp.genericsupplierpaymentid))
                                       FROM genericsupplierpayments sp
                                       WHERE sp.farmid = p_farmid AND sp.genericsupplierid = pu.genericsupplierid), 0),
        'blockers', v_blockers, 'fingerprint', v_fp);
END $function$;

COMMIT;
