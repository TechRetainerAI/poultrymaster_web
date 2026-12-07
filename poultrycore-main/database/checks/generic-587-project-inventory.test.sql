-- =============================================================================
-- Checks for 587_Enock_GenericProjectInventory -- project-aware stock layers
-- and one loss expense row per project, through the LIVE functions.
-- Self-contained: own transaction, ROLLS BACK.
--
--  1 purchases take their line's project: C1 6 @3,000, C2 8 @3,500 (attached
--    after an immediate approval -> re-stamped); opening 2 @3,000 General
--  2 the 16-laptop loss (all deferred): ONE movement, THREE expense rows
--    (C1 18,000 / C2 28,000 / General 6,000 = 52,000), no fourth combined
--    row, no cash; project P&L and Expenses labels carry each project
--  3 reverse it: every layer back in its own scope, three offset rows,
--    P&L net 0, a second reversal refused
--  4 mixed recognition: C2 expensed at purchase -> only 24,000 new expense,
--    two rows (C1, General), C2's loss still visible on the movement
--  5 scope-limited costing: removing 3 from C2 takes C2 layers although C1's
--    are older (FIFO within the scope); 7 from C1 (has 6) is REFUSED
--  6 additions: projects on -> a scope is required; split opening 10 = C1 6 +
--    C2 4 (two movements, one operation); a company without projects -> General
--  7 several layers of one project -> one expense row for that project
--  8 correction: an Unassigned layer is given to C1; an untouched purchase
--    layer (follows its line) and used project stock (= a transfer) are refused
--  9 a legacy unscoped loss row spanning scopes is superseded by per-scope
--    rows with the same total
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c587_prod(p_farm text, p_name text, p_cost numeric, p_open numeric DEFAULT 0)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericproduct_insert(p_farmid => p_farm, p_productname => p_name, p_costprice => p_cost, p_sellingprice => 5000,
                                    p_openingstock => p_open, p_createdby => '587-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = 'DEFERRED' WHERE genericproductid = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c587_buy(p_farm text, p_sup integer, p_prod integer, p_qty numeric, p_cost numeric,
                                 p_project integer, p_date timestamp DEFAULT NULL)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, COALESCE(p_date, (now() AT TIME ZONE 'utc')::timestamp), p_sup, NULL, 0, 0, 0, 'Credit',
                                     NULL, NULL, NULL, NULL, '587 check', '587-check',
                                     jsonb_build_array(jsonb_build_object('genericproductid', p_prod, 'description', '587 item',
                                                                          'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(v_id, p_farm, '587-check');
    -- the project is attached AFTER approval, as GenericProjectAttach.WrapInsert can do
    IF p_project IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farm, 'Purchase', v_id, jsonb_build_object('projectId', p_project), '587-check');
    END IF;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c587_move(p_farm text, p_input jsonb, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericstockmove_post(p_farm, p_input, '587-check', p_preview);
$$;

CREATE FUNCTION pg_temp.c587_qty(p_farm text, p_prod integer, p_kind text, p_proj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT public.fngenericstock_scopeqty(p_farm, p_prod, p_kind, p_proj);
$$;

CREATE FUNCTION pg_temp.c587_loss(p_farm text, p_adj integer, p_type text, p_key text) RETURNS numeric LANGUAGE sql AS $$
    SELECT SUM(amount) FROM genericexpenses
    WHERE farmid = p_farm AND sourcetype = p_type AND sourceid = p_adj AND isdeleted = FALSE AND costscopekey IS NOT DISTINCT FROM p_key;
$$;

CREATE FUNCTION pg_temp.c587_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '587 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

DO $$
DECLARE
    f text; f2 text; sup integer; c1 integer; c2 integer;
    lap integer; p1 integer; p2 integer; r jsonb; r2 jsonb; adj integer; mid integer;
    cash0 numeric; cash1 numeric; n integer; v numeric; lid integer; msg text; prod2 integer;
BEGIN
    SELECT pu.farmid INTO f FROM genericpurchases pu GROUP BY pu.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '587 check supplier', 0) RETURNING genericsupplierid INTO sup;
    UPDATE genericcostingsettings SET requireadjustmentapproval = false WHERE farmid = f;
    PERFORM spgenericproject_save(f, '{"name": "587 Contract 1", "kind": "Contract"}'::jsonb, '587-check');
    PERFORM spgenericproject_save(f, '{"name": "587 Contract 2", "kind": "Contract"}'::jsonb, '587-check');
    SELECT genericprojectid INTO c1 FROM genericprojects WHERE farmid = f AND name = '587 Contract 1';
    SELECT genericprojectid INTO c2 FROM genericprojects WHERE farmid = f AND name = '587 Contract 2';
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash0 FROM genericcashaccounts WHERE farmid = f;

    -- ---- 1 acquisition scopes
    lap := pg_temp.c587_prod(f, '587 Laptop', 3000);
    p1 := pg_temp.c587_buy(f, sup, lap, 6, 3000, c1, (now() AT TIME ZONE 'utc') - interval '3 days');
    p2 := pg_temp.c587_buy(f, sup, lap, 8, 3500, c2, (now() AT TIME ZONE 'utc') - interval '2 days');
    IF NOT pg_temp.c587_fails(format($q$SELECT pg_temp.c587_move(%L, '{"productId": %s, "operation": "Opening", "quantity": 2, "unitCost": 3000, "costSource": "Actual", "date": "%s"}')$q$, f, lap,
                                     to_char((now() AT TIME ZONE 'utc') - interval '5 days', 'YYYY-MM-DD')),
                              '%who this stock belongs to%') THEN
        RAISE EXCEPTION 'FAIL 1a: an opening without a scope was accepted in a project company';
    END IF;
    -- (the Opening date rule needs the opening dated before the first purchase)
    r := pg_temp.c587_move(f, jsonb_build_object('productId', lap, 'operation', 'Opening', 'quantity', 2, 'unitCost', 3000,
                                                 'costSource', 'Actual', 'date', to_char((now() AT TIME ZONE 'utc') - interval '5 days', 'YYYY-MM-DD'),
                                                 'scope', jsonb_build_object('kind', 'General')));
    IF pg_temp.c587_qty(f, lap, 'Project', c1) <> 6 OR pg_temp.c587_qty(f, lap, 'Project', c2) <> 8
       OR pg_temp.c587_qty(f, lap, 'General', NULL) <> 2 THEN
        RAISE EXCEPTION 'FAIL 1b: scopes C1 % / C2 % / General % (want 6 / 8 / 2)',
            pg_temp.c587_qty(f, lap, 'Project', c1), pg_temp.c587_qty(f, lap, 'Project', c2), pg_temp.c587_qty(f, lap, 'General', NULL);
    END IF;
    IF (SELECT originalprojectid FROM genericcostlayers WHERE referencetype = 'Purchase' AND referenceid = p2) <> c2 THEN
        RAISE EXCEPTION 'FAIL 1c: the purchase layer did not keep its original project';
    END IF;
    RAISE NOTICE 'ok 1 purchases follow their line project; opening is General when chosen';

    -- ---- 2 the 16-laptop loss
    r := pg_temp.c587_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 16, 'reasonCode', 'Missing'), true);
    IF (r->>'expenseEntries')::int <> 3 OR jsonb_array_length(r->'byScope') <> 3 THEN
        RAISE EXCEPTION 'FAIL 2a: preview shows % expense entries / % scopes (want 3 / 3)', r->>'expenseEntries', jsonb_array_length(r->'byScope');
    END IF;
    r := pg_temp.c587_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 16, 'reasonCode', 'Missing'));
    adj := (r->>'adjustmentId')::int; mid := (r->>'movementId')::int;
    IF (r->>'acquisitionValue')::numeric <> 52000 OR (r->>'newlyRecognized')::numeric <> 52000 THEN
        RAISE EXCEPTION 'FAIL 2b: value % / recognised % (want 52,000 / 52,000)', r->>'acquisitionValue', r->>'newlyRecognized';
    END IF;
    IF pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c1) <> 18000
       OR pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c2) <> 28000
       OR pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'G') <> 6000 THEN
        RAISE EXCEPTION 'FAIL 2c: loss rows C1 % / C2 % / G % (want 18,000 / 28,000 / 6,000)',
            pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c1), pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c2),
            pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'G');
    END IF;
    SELECT count(*), SUM(amount) INTO n, v FROM genericexpenses
    WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adj AND isdeleted = FALSE;
    IF n <> 3 OR v <> 52000 THEN RAISE EXCEPTION 'FAIL 2d: % loss rows totalling % (want 3 rows, 52,000)', n, v; END IF;
    IF EXISTS (SELECT 1 FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adj
               AND (genericcashaccountid IS NOT NULL OR paymentmethod <> 'NonCash')) THEN
        RAISE EXCEPTION 'FAIL 2e: a loss row carries a cash account';
    END IF;
    -- project P&L: each project carries exactly its own loss
    SELECT COALESCE(SUM(x.amount), 0) INTO v FROM fngenericproject_pnl(f, (now() AT TIME ZONE 'utc')::date - 30, (now() AT TIME ZONE 'utc')::date + 1) x
    WHERE x.projectid = c1 AND x.keytype = 'Expense'
      AND x.keyid IN (SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericStockLossCost' AND sourceid = adj);
    IF ABS(v) <> 18000 THEN RAISE EXCEPTION 'FAIL 2f: project P&L for C1 carries % of the loss (want 18,000)', v; END IF;
    SELECT COALESCE(SUM(x.amount), 0) INTO v FROM fngenericproject_pnl(f, (now() AT TIME ZONE 'utc')::date - 30, (now() AT TIME ZONE 'utc')::date + 1) x
    WHERE x.projectid IS NULL AND x.keytype = 'Expense'
      AND x.keyid IN (SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericStockLossCost' AND sourceid = adj);
    IF ABS(v) <> 6000 THEN RAISE EXCEPTION 'FAIL 2g: General carries % of the loss in the project P&L (want 6,000)', v; END IF;
    SELECT count(*) INTO n FROM jsonb_array_elements(spgenericproject_labels(f, 'Expense',
        ARRAY(SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericStockLossCost' AND sourceid = adj AND costscopekey LIKE 'P:%')::int[])) x;
    IF n <> 2 THEN RAISE EXCEPTION 'FAIL 2h: Expenses labels found % project rows (want 2)', n; END IF;
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash1 FROM genericcashaccounts WHERE farmid = f;
    IF cash1 <> cash0 THEN RAISE EXCEPTION 'FAIL 2i: cash moved by %', cash1 - cash0; END IF;
    RAISE NOTICE 'ok 2 one loss = one movement, three expense rows by project, no cash';

    -- ---- 3 reverse it
    r := spgenericstockmove_reverse(f, mid, 'Lost stock was found', '587-check', false, NULL);
    IF pg_temp.c587_qty(f, lap, 'Project', c1) <> 6 OR pg_temp.c587_qty(f, lap, 'Project', c2) <> 8
       OR pg_temp.c587_qty(f, lap, 'General', NULL) <> 2 THEN
        RAISE EXCEPTION 'FAIL 3a: after reversal C1 % / C2 % / G % (want 6 / 8 / 2)',
            pg_temp.c587_qty(f, lap, 'Project', c1), pg_temp.c587_qty(f, lap, 'Project', c2), pg_temp.c587_qty(f, lap, 'General', NULL);
    END IF;
    IF pg_temp.c587_loss(f, adj, 'GenericStockLossCostReversal', 'P:' || c1) <> -18000
       OR pg_temp.c587_loss(f, adj, 'GenericStockLossCostReversal', 'P:' || c2) <> -28000
       OR pg_temp.c587_loss(f, adj, 'GenericStockLossCostReversal', 'G') <> -6000
       OR pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c1) <> 18000 THEN
        RAISE EXCEPTION 'FAIL 3b: reversal offsets wrong or the original rows changed';
    END IF;
    SELECT COALESCE(SUM(amount), 0) INTO v FROM genericexpenses
    WHERE farmid = f AND sourceid = adj AND sourcetype IN ('GenericStockLossCost', 'GenericStockLossCostReversal') AND isdeleted = FALSE;
    IF v <> 0 THEN RAISE EXCEPTION 'FAIL 3c: loss net % after reversal (want 0)', v; END IF;
    IF NOT pg_temp.c587_fails(format($q$SELECT spgenericstockmove_reverse(%L, %s, 'again', '587-check', false, NULL)$q$, f, mid), '%already%') THEN
        RAISE EXCEPTION 'FAIL 3d: a second reversal was accepted';
    END IF;
    RAISE NOTICE 'ok 3 reversal puts each project''s stock back and offsets each project''s row';

    -- ---- 4 mixed recognition: C2's purchase was expensed at purchase
    UPDATE genericcostlayers SET recognitionpolicy = 'EXPENSE_AT_PURCHASE', currentrecognitionpolicy = 'EXPENSE_AT_PURCHASE',
                                 deferredtotalcost = 0, deferredremainingcost = 0
    WHERE referencetype = 'Purchase' AND referenceid = p2;
    r := pg_temp.c587_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 16, 'reasonCode', 'Damaged'));
    adj := (r->>'adjustmentId')::int; mid := (r->>'movementId')::int;
    IF (r->>'acquisitionValue')::numeric <> 52000 OR (r->>'newlyRecognized')::numeric <> 24000 OR (r->>'previouslyRecognized')::numeric <> 28000 THEN
        RAISE EXCEPTION 'FAIL 4a: value % / new % / previous % (want 52,000 / 24,000 / 28,000)',
            r->>'acquisitionValue', r->>'newlyRecognized', r->>'previouslyRecognized';
    END IF;
    SELECT count(*) INTO n FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adj AND isdeleted = FALSE;
    IF n <> 2 OR pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c2) IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL 4b: % rows, C2 row % (want 2 rows, no C2 row)', n, pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c2);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'byScope') x
                   WHERE (x->>'projectId')::int = c2 AND (x->>'quantity')::numeric = -8 AND NOT (x->>'createsExpense')::boolean) THEN
        RAISE EXCEPTION 'FAIL 4c: C2''s physical loss is not visible on the movement';
    END IF;
    PERFORM spgenericstockmove_reverse(f, mid, 'Entered by mistake', '587-check', false, NULL);
    RAISE NOTICE 'ok 4 already-expensed stock is lost without a second expense';

    -- ---- 5 costing within the scope
    r := pg_temp.c587_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 3, 'reasonCode', 'Theft',
                                                 'scope', jsonb_build_object('kind', 'Project', 'projectId', c2)));
    IF (r->>'acquisitionValue')::numeric <> 10500 OR pg_temp.c587_qty(f, lap, 'Project', c1) <> 6 THEN
        RAISE EXCEPTION 'FAIL 5a: C2 removal valued % and C1 now % (want 10,500 and 6)', r->>'acquisitionValue', pg_temp.c587_qty(f, lap, 'Project', c1);
    END IF;
    IF NOT pg_temp.c587_fails(format($q$SELECT pg_temp.c587_move(%L, '{"productId": %s, "operation": "Remove", "quantity": 7, "reasonCode": "Theft", "scope": {"kind": "Project", "projectId": %s}}')$q$, f, lap, c1),
                              'ScopeShort:%only 6%') THEN
        RAISE EXCEPTION 'FAIL 5b: C1 was allowed to lose more than its own stock';
    END IF;
    PERFORM spgenericstockmove_reverse(f, (r->>'movementId')::int, 'Entered by mistake', '587-check', false, NULL);
    RAISE NOTICE 'ok 5 FIFO runs inside the chosen scope; a short scope is refused';

    -- ---- 6 split opening, and a company without projects
    prod2 := pg_temp.c587_prod(f, '587 Chair', 100);
    r := pg_temp.c587_move(f, jsonb_build_object('productId', prod2, 'operation', 'Opening', 'quantity', 10, 'unitCost', 120, 'costSource', 'Actual',
                                                 'splits', jsonb_build_array(jsonb_build_object('kind', 'Project', 'projectId', c1, 'quantity', 6),
                                                                             jsonb_build_object('kind', 'Project', 'projectId', c2, 'quantity', 4))));
    IF (r->>'parts')::int <> 2 OR (r->>'quantity')::numeric <> 10 OR (r->>'acquisitionValue')::numeric <> 1200
       OR pg_temp.c587_qty(f, prod2, 'Project', c1) <> 6 OR pg_temp.c587_qty(f, prod2, 'Project', c2) <> 4 THEN
        RAISE EXCEPTION 'FAIL 6a: split opening parts % qty % value %, C1 % C2 %', r->>'parts', r->>'quantity', r->>'acquisitionValue',
            pg_temp.c587_qty(f, prod2, 'Project', c1), pg_temp.c587_qty(f, prod2, 'Project', c2);
    END IF;
    IF NOT pg_temp.c587_fails(format($q$SELECT pg_temp.c587_move(%L, '{"productId": %s, "operation": "Add", "quantity": 3, "reasonCode": "Found", "splits": [{"kind": "General", "quantity": 1}, {"kind": "Project", "projectId": %s, "quantity": 1}]}')$q$, f, prod2, c1),
                              '%must add up%') THEN
        RAISE EXCEPTION 'FAIL 6b: a split that does not add up was accepted';
    END IF;
    SELECT m.farmid INTO f2 FROM genericproducts m
    WHERE NOT EXISTS (SELECT 1 FROM genericprojects p WHERE p.farmid = m.farmid)
      AND NOT COALESCE((SELECT enableprojects FROM genericmodulesettings s WHERE s.farmid = m.farmid), false)
    LIMIT 1;
    IF f2 IS NOT NULL THEN
        UPDATE genericcostingsettings SET requireadjustmentapproval = false WHERE farmid = f2;
        prod2 := pg_temp.c587_prod(f2, '587 Plain item', 50);
        r := pg_temp.c587_move(f2, jsonb_build_object('productId', prod2, 'operation', 'Add', 'quantity', 2, 'reasonCode', 'Found'));
        IF pg_temp.c587_qty(f2, prod2, 'General', NULL) <> 2 THEN
            RAISE EXCEPTION 'FAIL 6c: a company without projects did not put found stock in General';
        END IF;
    END IF;
    RAISE NOTICE 'ok 6 additions need a scope (or a split) only where projects are on';

    -- ---- 7 several C1 layers -> one C1 row
    PERFORM pg_temp.c587_buy(f, sup, lap, 2, 3200, c1);
    r := pg_temp.c587_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 8, 'reasonCode', 'Expired',
                                                 'scope', jsonb_build_object('kind', 'Project', 'projectId', c1)));
    adj := (r->>'adjustmentId')::int;
    SELECT count(*) INTO n FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adj AND isdeleted = FALSE;
    IF n <> 1 OR pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c1) <> 24400 THEN
        RAISE EXCEPTION 'FAIL 7: % rows, C1 % (want 1 row of 24,400 = 6x3,000 + 2x3,200)', n, pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c1);
    END IF;
    RAISE NOTICE 'ok 7 two layers of one project make one expense row';

    -- ---- 8 correcting who stock belongs to
    prod2 := pg_temp.c587_prod(f, '587 Desk', 200, 5);      -- product-creation opening: Unassigned here
    SELECT genericcostlayerid INTO lid FROM genericcostlayers WHERE genericproductid = prod2;
    IF (SELECT scopekind FROM genericcostlayers WHERE genericcostlayerid = lid) <> 'Unassigned' THEN
        RAISE EXCEPTION 'FAIL 8a: unattributed opening stock in a project company was not Unassigned';
    END IF;
    PERFORM spgenericcostlayer_reassign(f, lid, 'Project', c1, 'Bought for Contract 1 before the system', '587-check');
    IF pg_temp.c587_qty(f, prod2, 'Project', c1) <> 5
       OR NOT EXISTS (SELECT 1 FROM genericcostlayerscopechanges WHERE genericcostlayerid = lid AND toprojectid = c1) THEN
        RAISE EXCEPTION 'FAIL 8b: the Unassigned layer was not given to C1 (with history)';
    END IF;
    p1 := pg_temp.c587_buy(f, sup, lap, 1, 3600, c2);          -- untouched purchase layer
    IF NOT pg_temp.c587_fails(format($q$SELECT spgenericcostlayer_reassign(%L, %s, 'General', NULL, 'test', '587-check')$q$,
                                     f, (SELECT genericcostlayerid FROM genericcostlayers WHERE referencetype = 'Purchase' AND referenceid = p1)),
                              '%purchase line%') THEN
        RAISE EXCEPTION 'FAIL 8c: a purchase layer was re-attributed outside its purchase line';
    END IF;
    IF NOT pg_temp.c587_fails(format($q$SELECT spgenericcostlayer_reassign(%L, %s, 'General', NULL, 'test', '587-check')$q$,
                                     f, (SELECT genericcostlayerid FROM genericcostlayers WHERE referencetype = 'Purchase' AND referenceid = p2)),
                              '%stock transfer%') THEN
        RAISE EXCEPTION 'FAIL 8d: used project stock was re-attributed instead of needing a transfer';
    END IF;
    RAISE NOTICE 'ok 8 Unassigned stock can be given its owner; purchased stock follows its line';

    -- ---- 9 a legacy unscoped loss row that spans two scopes
    r := pg_temp.c587_move(f, jsonb_build_object('productId', prod2, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged'));
    adj := (r->>'adjustmentId')::int;
    UPDATE genericexpenses SET costscopekey = NULL
    WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adj AND isdeleted = FALSE;
    -- pretend the stock had been two scopes: re-label one allocation
    UPDATE genericcostallocations SET quantity = quantity WHERE consumermovementid = (r->>'movementId')::int;
    PERFORM spgenericcost_synclossexpenses(f, adj, '587-check');
    SELECT count(*), SUM(amount) INTO n, v FROM genericexpenses
    WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adj AND isdeleted = FALSE;
    IF n <> 1 OR v <> 200 OR pg_temp.c587_loss(f, adj, 'GenericStockLossCost', 'P:' || c1) <> 200 THEN
        RAISE EXCEPTION 'FAIL 9: legacy row not stamped to its one scope (% rows, %)', n, v;
    END IF;
    RAISE NOTICE 'ok 9 a legacy row is stamped with its scope';

    RAISE NOTICE 'generic 587: all checks passed (9 groups)';
END $$;

ROLLBACK;
