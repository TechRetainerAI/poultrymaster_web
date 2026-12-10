-- =============================================================================
-- Checks for 613_Enock_GenericInventoryVisibilityAndPurchaseReassign, through
-- the LIVE functions. Self-contained: own transaction, ROLLS BACK.
--
--  1 spec 24: 20 laptops @4,500 under B, all available; purchase -> A moves
--    all 20 (A 20 / B 0 / company 20, value 90,000), one zero-quantity
--    PurchaseReassign movement, no new purchase / expense / cash / supplier
--    change, allocation history kept
--  2 preview leaves nothing behind and its fingerprint matches the post
--  3 spec 26: B bought 20, 5 removed (loss), 4 transferred to C; purchase
--    -> A moves only the 11 left: A 11 / B 0 / C 4 / company 15; the C stock
--    is not touched
--  4 spec 27: a second purchase of the same item under B is untouched
--  5 a reassignment transfer cannot be reversed on its own; changing the
--    purchase back moves the stock back
--  6 "keep stock where it is": allocation changes, stock does not
--  7 spec 34: quantity split 8 / 7 / 5 of an untouched line -> A 8 (36,000),
--    B 7 (31,500), C 5 (22,500), total 20 / 90,000; a stock split that does
--    not add up is refused
--  8 expense-at-purchase line: company expense total unchanged by the move,
--    deferred value moves with the stock only when deferred
--  9 Inventory Details reconciles with the scope quantities and byscope
-- 10 the purchase can still be reversed after a reassignment (pieces retire)
-- 11 validation: reason, unknown line, draft purchase
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c613_prod(p_farm text, p_name text, p_cost numeric, p_policy text DEFAULT 'DEFERRED')
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericproduct_insert(p_farmid => p_farm, p_productname => p_name, p_costprice => p_cost, p_sellingprice => 6000,
                                    p_openingstock => 0, p_createdby => '613-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = p_policy WHERE genericproductid = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c613_buy(p_farm text, p_sup integer, p_prod integer, p_qty numeric, p_cost numeric, p_project integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc')::timestamp - interval '3 days', p_sup, NULL, 0, 0, 0, 'Credit',
                                     NULL, NULL, NULL, NULL, '613 check', '613-check',
                                     jsonb_build_array(jsonb_build_object('genericproductid', p_prod, 'description', '613 item',
                                                                          'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(v_id, p_farm, '613-check');
    IF p_project IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farm, 'Purchase', v_id, jsonb_build_object('projectId', p_project), '613-check');
    END IF;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c613_line(p_pu integer) RETURNS integer LANGUAGE sql AS $$
    SELECT min(genericpurchaseitemid) FROM genericpurchaseitems WHERE genericpurchaseid = p_pu;
$$;

CREATE FUNCTION pg_temp.c613_change(p_farm text, p_pu integer, p_splits jsonb, p_extra jsonb DEFAULT '{}'::jsonb,
                                    p_preview boolean DEFAULT false, p_line jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericpurchase_projectchange(p_farm, p_pu,
        jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('lineId', pg_temp.c613_line(p_pu), 'splits', p_splits) || p_line),
                           'reason', 'Recorded against the wrong contract') || p_extra,
        '613-check', p_preview);
$$;

CREATE FUNCTION pg_temp.c613_qty(p_farm text, p_prod integer, p_kind text, p_proj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT public.fngenericstock_scopeqty(p_farm, p_prod, p_kind, p_proj);
$$;

CREATE FUNCTION pg_temp.c613_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '613 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

DO $$
DECLARE
    f text; sup integer; ca integer; cb integer; cc integer;
    lap integer; mon integer; kb integer; pu integer; pu2 integer; pu3 integer; r jsonb; r2 jsonb; d jsonb;
    cash0 numeric; exp0 integer; expamt0 numeric; sup0 numeric; npu0 integer; ntr integer; nre integer; v numeric; tid integer;
BEGIN
    SELECT pu0.farmid INTO f FROM genericpurchases pu0 GROUP BY pu0.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '613 check supplier', 0) RETURNING genericsupplierid INTO sup;
    UPDATE genericcostingsettings SET requireadjustmentapproval = false WHERE farmid = f;
    PERFORM spgenericproject_save(f, '{"name": "613 Contract A", "kind": "Contract"}'::jsonb, '613-check');
    PERFORM spgenericproject_save(f, '{"name": "613 Contract B", "kind": "Contract"}'::jsonb, '613-check');
    PERFORM spgenericproject_save(f, '{"name": "613 Contract C", "kind": "Contract"}'::jsonb, '613-check');
    SELECT genericprojectid INTO ca FROM genericprojects WHERE farmid = f AND name = '613 Contract A';
    SELECT genericprojectid INTO cb FROM genericprojects WHERE farmid = f AND name = '613 Contract B';
    SELECT genericprojectid INTO cc FROM genericprojects WHERE farmid = f AND name = '613 Contract C';

    -- ---- 1 all purchased stock still available
    lap := pg_temp.c613_prod(f, '613 Laptop', 4500);
    pu  := pg_temp.c613_buy(f, sup, lap, 20, 4500, cb);
    IF pg_temp.c613_qty(f, lap, 'Project', cb) <> 20 THEN RAISE EXCEPTION 'FAIL 1 setup: B holds %', pg_temp.c613_qty(f, lap, 'Project', cb); END IF;
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash0 FROM genericcashaccounts WHERE farmid = f;
    SELECT count(*), COALESCE(SUM(amount), 0) INTO exp0, expamt0 FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE;
    SELECT currentbalance INTO sup0 FROM genericsuppliers WHERE genericsupplierid = sup;
    SELECT count(*) INTO npu0 FROM genericpurchases WHERE farmid = f;

    -- ---- 2 preview first: nothing stays
    SELECT count(*) INTO ntr FROM genericstocktransfers WHERE farmid = f;
    SELECT count(*) INTO nre FROM genericpurchasereassignments WHERE farmid = f;
    r2 := pg_temp.c613_change(f, pu, jsonb_build_array(jsonb_build_object('projectId', ca)), '{}'::jsonb, true);
    IF (SELECT count(*) FROM genericstocktransfers WHERE farmid = f) <> ntr
       OR (SELECT count(*) FROM genericpurchasereassignments WHERE farmid = f) <> nre
       OR pg_temp.c613_qty(f, lap, 'Project', cb) <> 20
       OR (r2->'lines'->0->>'movedQuantity')::numeric <> 20 OR NOT (r2->>'preview')::boolean THEN
        RAISE EXCEPTION 'FAIL 2a: the preview left something behind or is wrong: %', r2;
    END IF;
    IF (SELECT count(*) FROM genericprojectallocations WHERE farmid = f AND sourcetype = 'PurchaseLine' AND sourceid = pu
          AND status = 'Active' AND genericprojectid = cb) <> 1 THEN
        RAISE EXCEPTION 'FAIL 2b: the preview changed the allocation';
    END IF;

    r := pg_temp.c613_change(f, pu, jsonb_build_array(jsonb_build_object('projectId', ca)),
                             jsonb_build_object('expectedFingerprint', r2->>'fingerprint'));
    IF pg_temp.c613_qty(f, lap, 'Project', ca) <> 20 OR pg_temp.c613_qty(f, lap, 'Project', cb) <> 0
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = lap) <> 20 THEN
        RAISE EXCEPTION 'FAIL 1a: A % / B % (want 20 / 0)', pg_temp.c613_qty(f, lap, 'Project', ca), pg_temp.c613_qty(f, lap, 'Project', cb);
    END IF;
    SELECT SUM(remainingcost) INTO v FROM genericcostlayers WHERE genericproductid = lap;
    IF v <> 90000 OR (r->'lines'->0->>'movedValue')::numeric <> 90000 THEN
        RAISE EXCEPTION 'FAIL 1b: company value % / moved % (want 90,000 / 90,000)', v, r->'lines'->0->>'movedValue';
    END IF;
    IF (SELECT COALESCE(SUM(currentbalance), 0) FROM genericcashaccounts WHERE farmid = f) <> cash0
       OR (SELECT count(*) FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE) <> exp0
       OR (SELECT COALESCE(SUM(amount), 0) FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE) <> expamt0
       OR (SELECT currentbalance FROM genericsuppliers WHERE genericsupplierid = sup) <> sup0
       OR (SELECT count(*) FROM genericpurchases WHERE farmid = f) <> npu0 THEN
        RAISE EXCEPTION 'FAIL 1c: cash, expenses, supplier balance or purchases changed';
    END IF;
    IF (SELECT count(*) FROM genericstocktransfers WHERE farmid = f AND purchaseid = pu AND kind = 'PurchaseReassign') <> 1
       OR EXISTS (SELECT 1 FROM genericstockmovements m JOIN genericstocktransfers t ON t.movementid = m.genericstockmovementid
                  WHERE t.purchaseid = pu AND (m.quantity <> 0 OR m.reason NOT LIKE 'Purchase project reassignment%')) THEN
        RAISE EXCEPTION 'FAIL 1d: no single zero-quantity reassignment movement';
    END IF;
    IF (SELECT count(*) FROM genericprojectallocations WHERE farmid = f AND sourcetype = 'PurchaseLine' AND sourceid = pu
          AND status = 'Superseded' AND genericprojectid = cb) <> 1
       OR jsonb_array_length(spgenericpurchase_reassignments(f, pu)->'history') <> 1 THEN
        RAISE EXCEPTION 'FAIL 1e: allocation / reassignment history not kept';
    END IF;
    IF (SELECT originalscopekind || ':' || originalprojectid FROM genericcostlayers
        WHERE referencetype = 'Purchase' AND referenceid = pu AND splitfromlayerid IS NULL) <> 'Project:' || cb THEN
        RAISE EXCEPTION 'FAIL 1f: the original acquisition scope (B) was overwritten';
    END IF;
    RAISE NOTICE 'ok 1/2 all available: 20 move B -> A, nothing else changes, preview = post';

    -- ---- 5 a reassignment transfer is undone by changing the purchase back
    tid := (r->'lines'->0->'moves'->0->>'transferId')::int;
    IF NOT pg_temp.c613_fails(format($q$SELECT spgenericstocktransfer_reverse(%L, %s, 'undo', '613-check')$q$, f, tid), '%changed project%') THEN
        RAISE EXCEPTION 'FAIL 5a: a reassignment transfer was reversed on its own';
    END IF;
    r := pg_temp.c613_change(f, pu, jsonb_build_array(jsonb_build_object('projectId', cb)));
    IF pg_temp.c613_qty(f, lap, 'Project', cb) <> 20 OR pg_temp.c613_qty(f, lap, 'Project', ca) <> 0 THEN
        RAISE EXCEPTION 'FAIL 5b: changing back did not move the stock back (B %)', pg_temp.c613_qty(f, lap, 'Project', cb);
    END IF;
    RAISE NOTICE 'ok 5 changing the purchase back moves the stock back';

    -- ---- 3 / 4 used + transferred stock stays; another purchase is untouched
    pu2 := pg_temp.c613_buy(f, sup, lap, 10, 4500, cb);       -- unrelated, also under B (spec 27)
    PERFORM spgenericstockmove_post(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 5, 'reasonCode', 'Damaged',
                                    'scope', jsonb_build_object('kind', 'Project', 'projectId', cb)), '613-check', false);   -- FIFO: pu is older
    PERFORM spgenericstocktransfer_post(f, jsonb_build_object('productId', lap, 'from', jsonb_build_object('kind', 'Project', 'projectId', cb),
                                        'to', jsonb_build_object('kind', 'Project', 'projectId', cc), 'quantity', 4, 'reason', 'Needed on C',
                                        'sourceLayers', (SELECT jsonb_agg(jsonb_build_object('layerId', l.genericcostlayerid, 'quantity', 4))
                                                         FROM genericcostlayers l WHERE l.referencetype = 'Purchase' AND l.referenceid = pu
                                                           AND l.splitfromlayerid IS NULL AND l.scopekind = 'Project' AND l.genericprojectid = cb)),
                                        '613-check', false);
    -- what is left of pu under B: 20 - 5 - 4 = 11 (plus pu2's 10)
    d := fngenericpurchase_lineposition(f, pu, pg_temp.c613_line(pu));
    IF (d->>'eligible')::numeric <> 11 OR (d->>'heldElsewhere')::numeric <> 4 OR (d->>'used')::numeric <> 5 THEN
        RAISE EXCEPTION 'FAIL 3 setup: line position %', d;
    END IF;
    r := pg_temp.c613_change(f, pu, jsonb_build_array(jsonb_build_object('projectId', ca)));
    IF pg_temp.c613_qty(f, lap, 'Project', ca) <> 11 OR pg_temp.c613_qty(f, lap, 'Project', cb) <> 10
       OR pg_temp.c613_qty(f, lap, 'Project', cc) <> 4 OR (SELECT currentstock FROM genericproducts WHERE genericproductid = lap) <> 25 THEN
        RAISE EXCEPTION 'FAIL 3a: A % / B % / C % (want 11 / 10 (pu2) / 4)', pg_temp.c613_qty(f, lap, 'Project', ca),
            pg_temp.c613_qty(f, lap, 'Project', cb), pg_temp.c613_qty(f, lap, 'Project', cc);
    END IF;
    IF (SELECT SUM(remainingquantity) FROM genericcostlayers WHERE referencetype = 'Purchase' AND referenceid = pu2) <> 10
       OR EXISTS (SELECT 1 FROM genericcostlayers WHERE referencetype = 'Purchase' AND referenceid = pu2
                  AND (scopekind <> 'Project' OR genericprojectid <> cb)) THEN
        RAISE EXCEPTION 'FAIL 4: the other purchase''s stock was touched';
    END IF;
    RAISE NOTICE 'ok 3/4 only the 11 left move; C keeps its 4; the other purchase is untouched';

    -- ---- 6 keep the stock where it is
    r := pg_temp.c613_change(f, pu, jsonb_build_array(jsonb_build_object('projectId', cc)), '{"moveStock": false}'::jsonb);
    IF pg_temp.c613_qty(f, lap, 'Project', ca) <> 11
       OR NOT EXISTS (SELECT 1 FROM genericprojectallocations WHERE sourcetype = 'PurchaseLine' AND sourceid = pu AND status = 'Active'
                      AND genericprojectid = cc)
       OR (r->'lines'->0->>'movedQuantity')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 6: moveStock=false still moved stock or did not change the attribution';
    END IF;
    RAISE NOTICE 'ok 6 attribution only, stock kept';

    -- ---- 7 quantity split of an untouched line
    mon := pg_temp.c613_prod(f, '613 Monitor', 4500);
    pu3 := pg_temp.c613_buy(f, sup, mon, 20, 4500, cb);
    IF NOT pg_temp.c613_fails(format($q$SELECT pg_temp.c613_change(%L, %s, %L::jsonb, '{}'::jsonb, false, %L::jsonb)$q$, f, pu3,
              jsonb_build_array(jsonb_build_object('projectId', ca, 'quantity', 8), jsonb_build_object('projectId', cb, 'quantity', 7),
                                jsonb_build_object('projectId', cc, 'quantity', 5)),
              jsonb_build_object('stockSplit', jsonb_build_array(jsonb_build_object('projectId', ca, 'quantity', 8),
                                                                 jsonb_build_object('projectId', cb, 'quantity', 7)))),
              '%must add up%') THEN
        RAISE EXCEPTION 'FAIL 7a: a stock split that does not add up was accepted';
    END IF;
    r := pg_temp.c613_change(f, pu3, jsonb_build_array(jsonb_build_object('projectId', ca, 'quantity', 8),
                                                       jsonb_build_object('projectId', cb, 'quantity', 7),
                                                       jsonb_build_object('projectId', cc, 'quantity', 5)));
    IF pg_temp.c613_qty(f, mon, 'Project', ca) <> 8 OR pg_temp.c613_qty(f, mon, 'Project', cb) <> 7
       OR pg_temp.c613_qty(f, mon, 'Project', cc) <> 5 OR pg_temp.c613_qty(f, mon, 'Unassigned', NULL) <> 0 THEN
        RAISE EXCEPTION 'FAIL 7b: split A % / B % / C %', pg_temp.c613_qty(f, mon, 'Project', ca), pg_temp.c613_qty(f, mon, 'Project', cb),
            pg_temp.c613_qty(f, mon, 'Project', cc);
    END IF;
    SELECT jsonb_object_agg(s->>'scope', s->'acquisitionValue') INTO d FROM jsonb_array_elements(spgenericstock_inventorydetails(f, mon)->'scopes') s;
    IF (d->>'613 Contract A')::numeric <> 36000 OR (d->>'613 Contract B')::numeric <> 31500 OR (d->>'613 Contract C')::numeric <> 22500 THEN
        RAISE EXCEPTION 'FAIL 7c: split values %', d;
    END IF;
    -- outside the project change, 608's one-scope rule for stock lines still holds (when 608 is in)
    IF position('StockLineSplit' IN pg_get_functiondef('public.spgenericproject_allocate(text, text, integer, integer, jsonb, text, text)'::regprocedure)) > 0
       AND NOT pg_temp.c613_fails(format($q$SELECT spgenericproject_allocate(%L, 'PurchaseLine', %s, %s, %L::jsonb, 'x', 'x')$q$, f, pu3, pg_temp.c613_line(pu3),
              jsonb_build_array(jsonb_build_object('projectId', ca, 'quantity', 10), jsonb_build_object('projectId', cb, 'quantity', 10))), 'StockLineSplit:%') THEN
        RAISE EXCEPTION 'FAIL 7d: a stock line was split outside the purchase project change';
    END IF;
    RAISE NOTICE 'ok 7 quantity split 8 / 7 / 5 -> 36,000 / 31,500 / 22,500';

    -- ---- 8 expense-at-purchase: the company expense total does not move
    kb := pg_temp.c613_prod(f, '613 Keyboard', 200, 'EXPENSE_AT_PURCHASE');
    pu := pg_temp.c613_buy(f, sup, kb, 10, 200, cb);
    SELECT COALESCE(SUM(amount), 0) INTO expamt0 FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE;
    r := pg_temp.c613_change(f, pu, '[]'::jsonb);      -- to General
    IF pg_temp.c613_qty(f, kb, 'General', NULL) <> 10 OR (r->'lines'->0->>'movedDeferred')::numeric <> 0
       OR (SELECT COALESCE(SUM(amount), 0) FROM genericexpenses WHERE farmid = f AND isdeleted = FALSE) <> expamt0
       OR (r->'lines'->0->>'expensedAtPurchase')::numeric <> 2000 THEN
        RAISE EXCEPTION 'FAIL 8: expensed line: General %, moved deferred %, expensed %', pg_temp.c613_qty(f, kb, 'General', NULL),
            r->'lines'->0->>'movedDeferred', r->'lines'->0->>'expensedAtPurchase';
    END IF;
    RAISE NOTICE 'ok 8 an expensed line moves its stock, no expense is added or removed';

    -- ---- 9 Inventory Details reconciles
    d := spgenericstock_inventorydetails(f, lap);
    IF (d->>'onLayers')::numeric <> (SELECT SUM(remainingquantity) FROM genericcostlayers WHERE genericproductid = lap)
       OR (SELECT SUM((s->>'quantity')::numeric) FROM jsonb_array_elements(d->'scopes') s) <> (d->>'onLayers')::numeric
       OR (SELECT SUM((s->>'remaining')::numeric) FROM jsonb_array_elements(d->'sources') s) <> (d->>'onLayers')::numeric
       OR (SELECT (s->>'quantity')::numeric FROM jsonb_array_elements(d->'scopes') s WHERE (s->>'projectId')::int = ca)
          <> pg_temp.c613_qty(f, lap, 'Project', ca)
       OR (d->>'acquisitionValue')::numeric <> (SELECT (x->>'acquisitionValue')::numeric FROM jsonb_array_elements(spgenericstock_byscope(f, lap)) x) THEN
        RAISE EXCEPTION 'FAIL 9: Inventory Details does not reconcile: %', d;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'sources') s WHERE s->>'arrivedBy' = 'PurchaseReassign')
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(d->'sources') s WHERE s->>'arrivedBy' = 'Transfer') THEN
        RAISE EXCEPTION 'FAIL 9b: sources do not say how stock arrived';
    END IF;
    RAISE NOTICE 'ok 9 Inventory Details = scope quantities = byscope';

    -- ---- 10 the purchase can still be reversed (untouched monitors purchase, split in 3)
    PERFORM spgenericpurchase_reverse(f, pu3, 'Wrong supplier', NULL);
    IF (SELECT COALESCE(SUM(remainingquantity), 0) FROM genericcostlayers WHERE referencetype = 'Purchase' AND referenceid = pu3) <> 0
       OR (SELECT currentstock FROM genericproducts WHERE genericproductid = mon) <> 0 THEN
        RAISE EXCEPTION 'FAIL 10: reversing a reassigned purchase left stock behind';
    END IF;
    RAISE NOTICE 'ok 10 a reassigned purchase reverses, every piece retired';

    -- ---- 11 validation
    IF NOT pg_temp.c613_fails(format($q$SELECT pg_temp.c613_change(%L, %s, '[]'::jsonb, '{"reason": ""}'::jsonb)$q$, f, pu2), '%reason%')
       OR NOT pg_temp.c613_fails(format($q$SELECT spgenericpurchase_projectchange(%L, %s, '{"reason": "test", "lines": [{"lineId": -1, "splits": []}]}'::jsonb, 'x')$q$, f, pu2), '%not on this purchase%')
       OR NOT pg_temp.c613_fails(format($q$SELECT pg_temp.c613_change(%L, %s, '[]'::jsonb)$q$, f, pu3), '%approved purchase that is not reversed%') THEN
        RAISE EXCEPTION 'FAIL 11: validation';
    END IF;
    RAISE NOTICE 'ok 11 validation';
    RAISE NOTICE 'generic 613: all checks passed';
END $$;

ROLLBACK;
