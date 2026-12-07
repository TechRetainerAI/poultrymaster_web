-- =============================================================================
-- Checks for 589_Enock_GenericProjectStockTransfers -- moving stock between
-- General and projects, through the LIVE functions.
-- Self-contained: own transaction, ROLLS BACK.
--
--  1 the spec example: C1 owns 10 @3,000; transfer 4 to C2 -> C1 6, C2 4,
--    company 10 and 30,000 before and after, 12,000 reassigned, no expense,
--    no cash, no supplier change, purchase usage / expense / deferred totals
--    unchanged, cost reconciliation OK, one Stock Movements row (-4 / +4)
--  2 preview = post (same fingerprint) and leaves nothing behind
--  3 reverse (untouched) -> back to 10 / 0, pieces merged, second reversal
--    refused, list shows Reversed + Reversal
--  4 validation: same scope, Unassigned destination, more than the source
--    has, missing reason, future date, projects switched off
--  5 the destination uses it: C2 loses 1 -> one C2 loss row (3,000) and the
--    transfer reversal is blocked naming the adjustment; reversing the loss
--    makes the transfer reversible again
--  6 the purchase cannot be reversed while part of it sits in C2
--  7 already-expensed stock: kept by default (no rows); "move the expensed
--    cost" -> -2,000 C1 / +2,000 General, net 0; the reversal offsets them
--  8 a whole untouched layer moves in place (no new layer) and comes back
--  9 chosen source layers; onward transfer blocks reversing the first
-- 10 a transferred layer is not "corrected": reassign refused
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c589_prod(p_farm text, p_name text, p_cost numeric, p_policy text DEFAULT 'DEFERRED')
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericproduct_insert(p_farmid => p_farm, p_productname => p_name, p_costprice => p_cost, p_sellingprice => 5000,
                                    p_openingstock => 0, p_createdby => '589-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = p_policy WHERE genericproductid = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c589_buy(p_farm text, p_sup integer, p_prod integer, p_qty numeric, p_cost numeric, p_project integer,
                                 p_date timestamp DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, COALESCE(p_date, (now() AT TIME ZONE 'utc')::timestamp), p_sup, NULL, 0, 0, 0, 'Credit',
                                     NULL, NULL, NULL, NULL, '589 check', '589-check',
                                     jsonb_build_array(jsonb_build_object('genericproductid', p_prod, 'description', '589 item',
                                                                          'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(v_id, p_farm, '589-check');
    IF p_project IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farm, 'Purchase', v_id, jsonb_build_object('projectId', p_project), '589-check');
    END IF;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c589_tr(p_farm text, p_prod integer, p_fk text, p_fp integer, p_tk text, p_tp integer, p_qty numeric,
                                p_extra jsonb DEFAULT '{}'::jsonb, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericstocktransfer_post(p_farm,
        jsonb_build_object('productId', p_prod, 'from', jsonb_build_object('kind', p_fk, 'projectId', p_fp),
                           'to', jsonb_build_object('kind', p_tk, 'projectId', p_tp), 'quantity', p_qty,
                           'reason', 'Needed on the other contract') || p_extra,
        '589-check', p_preview);
$$;

CREATE FUNCTION pg_temp.c589_qty(p_farm text, p_prod integer, p_kind text, p_proj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT public.fngenericstock_scopeqty(p_farm, p_prod, p_kind, p_proj);
$$;

CREATE FUNCTION pg_temp.c589_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '589 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

DO $$
DECLARE
    f text; f2 text; sup integer; c1 integer; c2 integer;
    lap integer; pu integer; r jsonb; r2 jsonb; tid integer; tid2 integer; n integer; n0 integer; v numeric; v0 numeric;
    cash0 numeric; cash1 numeric; exp0 integer; sup0 numeric; usage0 jsonb; def0 numeric; lid integer; adjm integer;
    chair integer; desk integer; row jsonb;
BEGIN
    SELECT pu2.farmid INTO f FROM genericpurchases pu2 GROUP BY pu2.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '589 check supplier', 0) RETURNING genericsupplierid INTO sup;
    UPDATE genericcostingsettings SET requireadjustmentapproval = false WHERE farmid = f;
    PERFORM spgenericproject_save(f, '{"name": "589 Contract 1", "kind": "Contract"}'::jsonb, '589-check');
    PERFORM spgenericproject_save(f, '{"name": "589 Contract 2", "kind": "Contract"}'::jsonb, '589-check');
    SELECT genericprojectid INTO c1 FROM genericprojects WHERE farmid = f AND name = '589 Contract 1';
    SELECT genericprojectid INTO c2 FROM genericprojects WHERE farmid = f AND name = '589 Contract 2';

    -- ---- 1 the spec example
    lap := pg_temp.c589_prod(f, '589 Laptop', 3000);
    pu  := pg_temp.c589_buy(f, sup, lap, 10, 3000, c1, (now() AT TIME ZONE 'utc') - interval '2 days');
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash0 FROM genericcashaccounts WHERE farmid = f;
    SELECT count(*) INTO exp0 FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE;
    SELECT currentbalance INTO sup0 FROM genericsuppliers WHERE genericsupplierid = sup;
    usage0 := fngenericpurchase_usage(f, pu);
    SELECT (spgenericcost_deferredreconciliation(f, current_date - 30, current_date)->>'currentOnLayers')::numeric INTO def0;
    SELECT count(*) INTO n0 FROM genericstockmovements WHERE farmid = f AND genericproductid = lap;

    r := pg_temp.c589_tr(f, lap, 'Project', c1, 'Project', c2, 4);
    tid := (r->>'transferId')::int;
    IF pg_temp.c589_qty(f, lap, 'Project', c1) <> 6 OR pg_temp.c589_qty(f, lap, 'Project', c2) <> 4
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = lap) <> 10 THEN
        RAISE EXCEPTION 'FAIL 1a: C1 % / C2 % / company % (want 6 / 4 / 10)', pg_temp.c589_qty(f, lap, 'Project', c1),
            pg_temp.c589_qty(f, lap, 'Project', c2), (SELECT currentstock FROM genericproducts WHERE genericproductid = lap);
    END IF;
    SELECT SUM(remainingcost) INTO v FROM genericcostlayers WHERE genericproductid = lap;
    IF v <> 30000 OR (r->>'acquisitionValue')::numeric <> 12000 THEN
        RAISE EXCEPTION 'FAIL 1b: company value % / reassigned % (want 30,000 / 12,000)', v, r->>'acquisitionValue';
    END IF;
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash1 FROM genericcashaccounts WHERE farmid = f;
    SELECT count(*) INTO n FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE;
    IF cash1 <> cash0 OR n <> exp0 OR (SELECT currentbalance FROM genericsuppliers WHERE genericsupplierid = sup) <> sup0 THEN
        RAISE EXCEPTION 'FAIL 1c: cash, expenses or the supplier balance changed';
    END IF;
    IF fngenericpurchase_usage(f, pu) IS DISTINCT FROM usage0 THEN
        RAISE EXCEPTION 'FAIL 1d: purchase usage changed: % -> %', usage0, fngenericpurchase_usage(f, pu);
    END IF;
    IF (spgenericcost_deferredreconciliation(f, current_date - 30, current_date)->>'currentOnLayers')::numeric <> def0
       OR (spgenericcost_deferredreconciliation(f, current_date - 30, current_date)->>'closing')::numeric
          <> (spgenericcost_deferredreconciliation(f, current_date - 30, current_date)->>'currentOnLayers')::numeric THEN
        RAISE EXCEPTION 'FAIL 1e: deferred inventory reconciliation moved or no longer closes';
    END IF;
    IF EXISTS (SELECT 1 FROM spgenericcost_reconciliation(f) x WHERE x.genericproductid = lap AND x.status = 'Mismatch') THEN
        RAISE EXCEPTION 'FAIL 1f: cost layers no longer match the stock';
    END IF;
    SELECT x INTO row FROM jsonb_array_elements(spgenericstockmove_list(f, NULL, NULL)) x
    WHERE (x->>'transferId')::int = tid;
    IF row IS NULL OR (row->>'quantity')::numeric <> 0 OR row->>'status' <> 'Active' OR jsonb_array_length(row->'scopes') <> 2
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(row->'scopes') s WHERE (s->>'projectId')::int = c2 AND (s->>'quantity')::numeric = 4)
       OR (SELECT count(*) FROM jsonb_array_elements(spgenericstockmove_list(f, NULL, NULL)) x
           WHERE (x->>'genericProductId')::int = lap) <> n0 + 1 THEN
        RAISE EXCEPTION 'FAIL 1g: Stock Movements row wrong: %', row;
    END IF;
    RAISE NOTICE 'ok 1 a transfer moves ownership only: stock, value, cash, payables and expense unchanged';

    -- ---- 2 preview
    SELECT count(*) INTO n0 FROM genericcostlayers WHERE genericproductid = lap;
    r2 := pg_temp.c589_tr(f, lap, 'Project', c1, 'General', NULL, 2, '{}'::jsonb, true);
    IF (r2->>'preview')::boolean IS NOT TRUE OR (r2->>'acquisitionValue')::numeric <> 6000
       OR (SELECT count(*) FROM genericcostlayers WHERE genericproductid = lap) <> n0
       OR EXISTS (SELECT 1 FROM genericstocktransfers WHERE genericproductid = lap AND toscopekind = 'General') THEN
        RAISE EXCEPTION 'FAIL 2a: preview wrong or left something behind: %', r2;
    END IF;
    r := pg_temp.c589_tr(f, lap, 'Project', c1, 'General', NULL, 2, jsonb_build_object('expectedFingerprint', r2->>'fingerprint'));
    PERFORM spgenericstocktransfer_reverse(f, (r->>'transferId')::int, 'Entered by mistake', '589-check');
    IF NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'Project', %s, 'General', NULL, 2, '{"expectedFingerprint": "stale"}')$q$, f, lap, c1),
                              'ImpactChanged:%') THEN
        RAISE EXCEPTION 'FAIL 2b: a stale preview was posted';
    END IF;
    RAISE NOTICE 'ok 2 preview = post and leaves nothing behind';

    -- ---- 3 reverse
    r := spgenericstocktransfer_reverse(f, tid, 'Contract 2 no longer needs them', '589-check');
    IF pg_temp.c589_qty(f, lap, 'Project', c1) <> 10 OR pg_temp.c589_qty(f, lap, 'Project', c2) <> 0
       OR (SELECT count(*) FROM genericcostlayers WHERE genericproductid = lap) <> 1
       OR (SELECT originalquantity FROM genericcostlayers WHERE genericproductid = lap) <> 10 THEN
        RAISE EXCEPTION 'FAIL 3a: after reversal C1 % / C2 % / % layers', pg_temp.c589_qty(f, lap, 'Project', c1),
            pg_temp.c589_qty(f, lap, 'Project', c2), (SELECT count(*) FROM genericcostlayers WHERE genericproductid = lap);
    END IF;
    IF NOT pg_temp.c589_fails(format($q$SELECT spgenericstocktransfer_reverse(%L, %s, 'again', '589-check')$q$, f, tid), '%already been reversed%') THEN
        RAISE EXCEPTION 'FAIL 3b: a second reversal was accepted';
    END IF;
    SELECT count(*) INTO n FROM jsonb_array_elements(spgenericstockmove_list(f, NULL, NULL)) x
    WHERE (x->>'transferId')::int = tid AND x->>'status' IN ('Reversed', 'Reversal');
    IF n <> 2 THEN RAISE EXCEPTION 'FAIL 3c: list shows % transfer rows Reversed / Reversal (want 2)', n; END IF;
    RAISE NOTICE 'ok 3 reversal merges every piece back into its own layer';

    -- ---- 4 validation
    IF NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'Project', %s, 'Project', %s, 1)$q$, f, lap, c1, c1), '%already belongs to%')
       OR NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'Project', %s, 'Unassigned', NULL, 1)$q$, f, lap, c1), '%Choose where the stock goes%')
       OR NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'Project', %s, 'General', NULL, 11)$q$, f, lap, c1), 'ScopeShort:%')
       OR NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'General', NULL, 'Project', %s, 1)$q$, f, lap, c1), 'ScopeShort:%')
       OR NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'Project', %s, 'General', NULL, 1, '{"reason": ""}')$q$, f, lap, c1), '%reason%')
       OR NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'Project', %s, 'General', NULL, 1, jsonb_build_object('date', (current_date + 5)::text))$q$, f, lap, c1), '%future%') THEN
        RAISE EXCEPTION 'FAIL 4a: an invalid transfer was accepted';
    END IF;
    SELECT m.farmid INTO f2 FROM genericproducts m
    WHERE NOT COALESCE((SELECT enableprojects FROM genericmodulesettings s WHERE s.farmid = m.farmid), false)
      AND NOT EXISTS (SELECT 1 FROM genericprojects p WHERE p.farmid = m.farmid) LIMIT 1;
    IF f2 IS NOT NULL AND NOT pg_temp.c589_fails(format($q$SELECT pg_temp.c589_tr(%L, %s, 'General', NULL, 'General', NULL, 1)$q$, f2,
                                                        (SELECT genericproductid FROM genericproducts WHERE farmid = f2 LIMIT 1)),
                                                 '%switched off%') THEN
        RAISE EXCEPTION 'FAIL 4b: a company without projects could transfer';
    END IF;
    RAISE NOTICE 'ok 4 invalid transfers are refused';

    -- ---- 5 the destination uses it
    r := pg_temp.c589_tr(f, lap, 'Project', c1, 'Project', c2, 4);
    tid := (r->>'transferId')::int;
    r2 := spgenericstockmove_post(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged',
                                                        'scope', jsonb_build_object('kind', 'Project', 'projectId', c2)), '589-check', false);
    adjm := (r2->>'movementId')::int;
    IF (SELECT SUM(amount) FROM genericexpenses WHERE sourcetype = 'GenericStockLossCost' AND sourceid = (r2->>'adjustmentId')::int
         AND costscopekey = 'P:' || c2 AND isdeleted = FALSE) <> 3000 THEN
        RAISE EXCEPTION 'FAIL 5a: the transferred stock''s loss is not a C2 expense of 3,000';
    END IF;
    r := fngenericstocktransfer_reversalstate(f, tid);
    IF (r->>'eligible')::boolean OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'dependencies') d WHERE d->>'category' = 'Adjustment')
       OR NOT pg_temp.c589_fails(format($q$SELECT spgenericstocktransfer_reverse(%L, %s, 'test', '589-check')$q$, f, tid), '%has since been used%') THEN
        RAISE EXCEPTION 'FAIL 5b: reversing a transfer the destination used was not blocked with its dependency: %', r;
    END IF;
    PERFORM spgenericstockmove_reverse(f, adjm, 'Entered by mistake', '589-check', false, NULL);
    IF NOT (fngenericstocktransfer_reversalstate(f, tid)->>'eligible')::boolean THEN
        RAISE EXCEPTION 'FAIL 5c: once the loss was reversed the transfer was still blocked';
    END IF;
    RAISE NOTICE 'ok 5 the destination owns what it used; reversal waits for its dependants';

    -- ---- 6 the purchase waits for the transfer
    IF NOT pg_temp.c589_fails(format($q$SELECT spgenericpurchase_reverse(%L, %s, 'Wrong quantity', NULL)$q$, f, pu), '%transferred to another project%') THEN
        RAISE EXCEPTION 'FAIL 6: a purchase was reversed while part of it sat in another project';
    END IF;
    PERFORM spgenericstocktransfer_reverse(f, tid, 'Back to Contract 1', '589-check');
    RAISE NOTICE 'ok 6 the purchase cannot be reversed from under a transfer';

    -- ---- 7 already-expensed stock
    chair := pg_temp.c589_prod(f, '589 Chair', 1000, 'EXPENSE_AT_PURCHASE');
    PERFORM pg_temp.c589_buy(f, sup, chair, 5, 1000, c1);
    SELECT count(*) INTO exp0 FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE;
    r := pg_temp.c589_tr(f, chair, 'Project', c1, 'General', NULL, 2);
    IF (r->>'alreadyExpensed')::numeric <> 2000 OR (SELECT count(*) FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE) <> exp0 THEN
        RAISE EXCEPTION 'FAIL 7a: default transfer of expensed stock wrote expense rows or misreported % expensed', r->>'alreadyExpensed';
    END IF;
    r := pg_temp.c589_tr(f, chair, 'Project', c1, 'General', NULL, 2, '{"moveExpensedCost": true}');
    tid := (r->>'transferId')::int;
    IF (SELECT SUM(amount) FROM genericexpenses WHERE sourcetype = 'GenericStockTransferCost' AND sourceid = tid AND costscopekey = 'P:' || c1) <> -2000
       OR (SELECT SUM(amount) FROM genericexpenses WHERE sourcetype = 'GenericStockTransferCost' AND sourceid = tid AND costscopekey = 'G') <> 2000
       OR EXISTS (SELECT 1 FROM genericexpenses WHERE sourcetype = 'GenericStockTransferCost' AND sourceid = tid
                  AND (paymentmethod <> 'NonCash' OR genericcashaccountid IS NOT NULL)) THEN
        RAISE EXCEPTION 'FAIL 7b: moved expensed cost rows wrong';
    END IF;
    SELECT COALESCE(SUM(x.amount), 0) INTO v FROM fngenericproject_pnl(f, current_date - 30, current_date + 1) x
    WHERE x.projectid = c1 AND x.keytype = 'Expense'
      AND x.keyid IN (SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericStockTransferCost' AND sourceid = tid);
    IF ABS(v) <> 2000 THEN RAISE EXCEPTION 'FAIL 7c: C1 project P&L carries % of the moved cost (want 2,000)', v; END IF;
    PERFORM spgenericstocktransfer_reverse(f, tid, 'Wrong destination', '589-check');
    SELECT COALESCE(SUM(amount), 0) INTO v FROM genericexpenses
    WHERE sourcetype IN ('GenericStockTransferCost', 'GenericStockTransferCostReversal') AND sourceid = tid AND isdeleted = FALSE;
    IF v <> 0 OR (SELECT count(*) FROM genericexpenses WHERE sourcetype = 'GenericStockTransferCostReversal' AND sourceid = tid) <> 2 THEN
        RAISE EXCEPTION 'FAIL 7d: reversal did not offset the moved cost (net %)', v;
    END IF;
    RAISE NOTICE 'ok 7 expensed cost stays put unless moved on purpose; moving it nets to zero';

    -- ---- 8 a whole untouched layer moves in place
    desk := pg_temp.c589_prod(f, '589 Desk', 200);
    PERFORM pg_temp.c589_buy(f, sup, desk, 3, 200, c1);
    SELECT genericcostlayerid INTO lid FROM genericcostlayers WHERE genericproductid = desk;
    r := pg_temp.c589_tr(f, desk, 'Project', c1, 'Project', c2, 3);
    IF (SELECT count(*) FROM genericcostlayers WHERE genericproductid = desk) <> 1
       OR (SELECT genericprojectid FROM genericcostlayers WHERE genericcostlayerid = lid) <> c2 THEN
        RAISE EXCEPTION 'FAIL 8a: whole layer did not move in place';
    END IF;
    PERFORM spgenericstocktransfer_reverse(f, (r->>'transferId')::int, 'Wrong project', '589-check');
    IF (SELECT genericprojectid FROM genericcostlayers WHERE genericcostlayerid = lid) <> c1 THEN
        RAISE EXCEPTION 'FAIL 8b: whole layer did not come back';
    END IF;
    RAISE NOTICE 'ok 8 a whole untouched layer changes owner in place';

    -- ---- 9 chosen layers, onward transfer
    PERFORM pg_temp.c589_buy(f, sup, lap, 2, 3500, c1);
    SELECT genericcostlayerid INTO lid FROM genericcostlayers WHERE genericproductid = lap AND unitcost = 3500;
    r := pg_temp.c589_tr(f, lap, 'Project', c1, 'Project', c2, 1,
                         jsonb_build_object('sourceLayers', jsonb_build_array(jsonb_build_object('layerId', lid, 'quantity', 1))));
    tid := (r->>'transferId')::int;
    IF (r->>'acquisitionValue')::numeric <> 3500 THEN RAISE EXCEPTION 'FAIL 9a: chosen layer not used (value %)', r->>'acquisitionValue'; END IF;
    r2 := pg_temp.c589_tr(f, lap, 'Project', c2, 'General', NULL, 1);
    tid2 := (r2->>'transferId')::int;
    IF NOT pg_temp.c589_fails(format($q$SELECT spgenericstocktransfer_reverse(%L, %s, 'test', '589-check')$q$, f, tid), '%has since been used%') THEN
        RAISE EXCEPTION 'FAIL 9b: the first transfer was reversed while its stock had moved on';
    END IF;
    PERFORM spgenericstocktransfer_reverse(f, tid2, 'Undo', '589-check');
    PERFORM spgenericstocktransfer_reverse(f, tid, 'Undo', '589-check');
    IF pg_temp.c589_qty(f, lap, 'Project', c1) <> 12 THEN
        RAISE EXCEPTION 'FAIL 9c: chain not undone: C1 has % (want 12)', pg_temp.c589_qty(f, lap, 'Project', c1);
    END IF;
    RAISE NOTICE 'ok 9 chosen layers; an onward transfer is reversed first';

    -- ---- 10 a transferred layer is not corrected
    r := pg_temp.c589_tr(f, lap, 'Project', c1, 'Project', c2, 1);
    SELECT genericcostlayerid INTO lid FROM genericcostlayers WHERE transferid = (r->>'transferId')::int;
    IF NOT pg_temp.c589_fails(format($q$SELECT spgenericcostlayer_reassign(%L, %s, 'General', NULL, 'wrong', '589-check')$q$, f, lid),
                              '%moved here by transfer%') THEN
        RAISE EXCEPTION 'FAIL 10: a transferred layer was re-attributed';
    END IF;
    RAISE NOTICE 'ok 10 transferred stock goes back by transfer, not by correction';

    RAISE NOTICE 'generic 589: all checks passed (10 groups)';
END $$;

ROLLBACK;
