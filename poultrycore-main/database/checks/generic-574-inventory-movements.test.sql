-- =============================================================================
-- Checks for 574_Enock_GenericInventoryMovements -- Stock Movements manual
-- movements, valuation and exact reversal, through the LIVE functions.
-- Self-contained: own transaction, ROLLS BACK. Run it LAST (it sells stock).
--
--  1 customer scenario: opening 10 @3,000 + purchase 1 @3,500, remove 11,
--    add 1 -> stock 1, sold 0, purchase "depleted through adjustment", the
--    reversal blocker names the adjustment and says "has not been sold"
--  2 reverse the +1 (exact layer retired) -> 0; reverse the -11 -> 11, both
--    original layers back at 3,000 / 3,500, loss row kept + offset row,
--    P&L net 0, purchase reversible, no cash, second reversal refused
--  3 correct the opening at source (Incorrect opening inventory) -> 1 laptop
--    left = the purchase @3,500, no P&L
--  4 FIFO loss across layers: 10 @3,000 + 5 @3,500, theft of 12 = 37,000,
--    3 left @3,500; LIFO draws the purchase first
--  5 mixed recognition: 3 already expensed + 2 deferred -> 16,000 value lost,
--    7,000 newly recognised, 9,000 previously recognised
--  6 physical count: shortage, surplus, no difference, stock changed
--  7 preview = post (same fingerprint), preview leaves nothing behind
--  8 unknown cost is 0 + flagged (never the product price); explicit zero
--  9 opening cost is a snapshot: product price change does not reprice a sale
-- 10 added stock partly sold -> reversal blocked with "2 of its 5"
-- 11 approval on -> pending changes nothing; approval posts
-- 12 validation: correction against a purchase, missing explanation, wrong
--    direction reason, source choice on an ordinary loss
-- 13 same request key twice -> one movement
-- 14 legacy (pre-574) removal reverses exactly
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c574_prod(p_farm text, p_name text, p_cost numeric, p_open numeric DEFAULT 0)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericproduct_insert(p_farmid => p_farm, p_productname => p_name, p_costprice => p_cost, p_sellingprice => 4500,
                                    p_openingstock => p_open, p_createdby => '574-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = 'DEFERRED' WHERE genericproductid = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c574_buy(p_farm text, p_sup integer, p_prod integer, p_qty numeric, p_cost numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc')::timestamp, p_sup, NULL, 0, 0, 0, 'Credit', NULL, NULL, NULL, NULL,
                                     '574 check', '574-check',
                                     jsonb_build_array(jsonb_build_object('genericproductid', p_prod, 'description', '574 item',
                                                                          'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(v_id, p_farm, '574-check');
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c574_sell(p_farm text, p_acct integer, p_prod integer, p_qty numeric)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    INSERT INTO genericsales (farmid, saledate, status, genericcustomerid, genericcashaccountid, subtotalamount,
                              totalamount, amountpaid, balance, paymentmethod, applycreditamount, createdby)
    VALUES (p_farm, now() AT TIME ZONE 'utc', 'Draft', NULL, p_acct, p_qty * 4500, p_qty * 4500, p_qty * 4500, 0, 'Cash', 0, '574-check')
    RETURNING genericsaleid INTO v_id;
    INSERT INTO genericsaleitems (genericsaleid, farmid, itemtype, genericproductid, description, quantity, unitprice, unitfactor)
    VALUES (v_id, p_farm, 'Product', p_prod, '574 check item', p_qty, 4500, 1);
    PERFORM spgenericsale_approve(v_id, p_farm, '574-check');
    RETURN v_id;
END $$;

-- 587: where projects are on, an addition (incl. a count surplus) needs a
-- scope; these checks put added stock in General. Removals stay "all scopes".
CREATE FUNCTION pg_temp.c574_move(p_farm text, p_input jsonb, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql AS $$
    SELECT spgenericstockmove_post(p_farm,
        CASE WHEN p_input ? 'scope' OR p_input ? 'splits' THEN p_input
             WHEN p_input->>'operation' IN ('Add', 'Opening')
               OR (p_input->>'operation' = 'Count'
                   AND (p_input->>'countedQuantity')::numeric >
                       (SELECT COALESCE(currentstock, 0) FROM genericproducts WHERE genericproductid = (p_input->>'productId')::int))
             THEN p_input || '{"scope": {"kind": "General"}}'::jsonb
             ELSE p_input END,
        '574-check', p_preview);
$$;

CREATE FUNCTION pg_temp.c574_stock(p_prod integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT currentstock FROM genericproducts WHERE genericproductid = p_prod;
$$;

CREATE FUNCTION pg_temp.c574_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '574 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

DO $$
DECLARE
    f text; acct integer; sup integer;
    lap integer; pu integer; r jsonb; r2 jsonb; st jsonb; u jsonb;
    mrem integer; madd integer; adjrem integer; lopen integer; lpur integer;
    cash0 numeric; cash1 numeric; n integer; v numeric; v2 numeric;
    q integer; s integer; m integer; msg text;
BEGIN
    SELECT pu2.farmid INTO f FROM genericpurchases pu2 GROUP BY pu2.farmid ORDER BY count(*) DESC LIMIT 1;
    SELECT a.genericcashaccountid INTO acct FROM genericcashaccounts a WHERE a.farmid = f ORDER BY 1 LIMIT 1;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '574 check supplier', 0) RETURNING genericsupplierid INTO sup;
    UPDATE genericcostingsettings SET requireadjustmentapproval = false WHERE farmid = f;
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash0 FROM genericcashaccounts WHERE farmid = f;

    -- ---- 1 the customer's scenario
    lap := pg_temp.c574_prod(f, '574 Laptop', 3000, 10);
    pu  := pg_temp.c574_buy(f, sup, lap, 1, 3500);
    SELECT genericcostlayerid INTO lopen FROM genericcostlayers WHERE genericproductid = lap AND sourcetype = 'OpeningStock';
    SELECT genericcostlayerid INTO lpur  FROM genericcostlayers WHERE genericproductid = lap AND referencetype = 'Purchase';
    r := pg_temp.c574_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 11, 'reasonCode', 'Missing'));
    mrem := (r->>'movementId')::int; adjrem := (r->>'adjustmentId')::int;
    IF (r->>'acquisitionValue')::numeric <> 33500 OR (r->>'newlyRecognized')::numeric <> 33500 THEN
        RAISE EXCEPTION 'FAIL 1a: remove 11 value %, recognised % (want 33,500 / 33,500)', r->>'acquisitionValue', r->>'newlyRecognized';
    END IF;
    r := pg_temp.c574_move(f, jsonb_build_object('productId', lap, 'operation', 'Add', 'quantity', 1, 'reasonCode', 'Found'));
    madd := (r->>'movementId')::int;
    IF pg_temp.c574_stock(lap) <> 1 THEN RAISE EXCEPTION 'FAIL 1b: stock % (want 1)', pg_temp.c574_stock(lap); END IF;
    u := fngenericpurchase_usage(f, pu)->0;
    IF (u->>'sold')::numeric <> 0 OR (u->>'adjusted')::numeric <> 1 OR (u->>'remaining')::numeric <> 0
       OR u->>'status' <> 'DepletedThroughAdjustment' THEN
        RAISE EXCEPTION 'FAIL 1c: purchase usage %', u;
    END IF;
    st := fngenericpurchase_reversalstate(f, pu);
    SELECT b->>'message' INTO msg FROM jsonb_array_elements(st->'blockers') b WHERE b->>'code' LIKE 'StockUsed:%';
    IF msg IS NULL OR msg NOT ILIKE '%has not been sold%' OR msg NOT ILIKE '%' || fngenericstockadj_reference(adjrem) || '%' THEN
        RAISE EXCEPTION 'FAIL 1d: purchase blocker %', st->'blockers';
    END IF;
    IF (SELECT COUNT(*) FROM genericcostallocations WHERE consumermovementid = mrem AND referencetype = 'Sale') > 0 THEN
        RAISE EXCEPTION 'FAIL 1e: an adjustment allocation is labelled as a sale';
    END IF;

    -- ---- 2 reverse +1 then -11
    st := fngenericstockmove_reversalstate(f, madd);
    IF NOT (st->>'eligible')::boolean THEN RAISE EXCEPTION 'FAIL 2a: +1 not reversible: %', st->'blockers'; END IF;
    r := spgenericstockmove_reverse(f, madd, 'entered by mistake', '574-check');
    IF pg_temp.c574_stock(lap) <> 0 OR (SELECT remainingquantity FROM genericcostlayers WHERE sourcemovementid = madd) <> 0 THEN
        RAISE EXCEPTION 'FAIL 2b: after reversing +1 stock % ', pg_temp.c574_stock(lap);
    END IF;
    r := spgenericstockmove_reverse(f, mrem, 'count was wrong', '574-check');
    IF pg_temp.c574_stock(lap) <> 11 THEN RAISE EXCEPTION 'FAIL 2c: stock % (want 11)', pg_temp.c574_stock(lap); END IF;
    IF (SELECT remainingquantity FROM genericcostlayers WHERE genericcostlayerid = lopen) <> 10
       OR (SELECT remainingquantity FROM genericcostlayers WHERE genericcostlayerid = lpur) <> 1
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericcostlayerid = lopen) <> 30000
       OR (SELECT remainingcost FROM genericcostlayers WHERE genericcostlayerid = lpur) <> 3500
       OR (SELECT deferredremainingcost FROM genericcostlayers WHERE genericcostlayerid = lpur) <> 3500 THEN
        RAISE EXCEPTION 'FAIL 2d: original layers not restored exactly';
    END IF;
    IF (SELECT COUNT(*) FROM genericcostlayers WHERE genericproductid = lap) <> 3 THEN
        RAISE EXCEPTION 'FAIL 2e: reversal created a new layer';
    END IF;
    -- 587: one row per project / scope, so compare the totals
    SELECT SUM(amount) INTO v FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCost' AND sourceid = adjrem AND NOT isdeleted;
    SELECT SUM(amount) INTO v2 FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCostReversal' AND sourceid = adjrem AND NOT isdeleted;
    IF v IS DISTINCT FROM 33500 OR v2 IS DISTINCT FROM -33500 THEN
        RAISE EXCEPTION 'FAIL 2f: loss row % / offset row % (want 33,500 / -33,500)', v, v2;
    END IF;
    SELECT COALESCE(SUM(l.amount), 0) INTO v FROM fngenericpnl_lines(f, DATE '2000-01-01', current_date + 1) l
    JOIN genericexpenses e ON e.genericexpenseid = l.keyid AND l.keytype = 'Expense'
    WHERE e.sourcetype IN ('GenericStockLossCost', 'GenericStockLossCostReversal') AND e.sourceid = adjrem;
    IF v <> 0 THEN RAISE EXCEPTION 'FAIL 2g: P&L of the reversed loss %, want 0', v; END IF;
    st := fngenericpurchase_reversalstate(f, pu);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(st->'blockers') b WHERE b->>'code' LIKE 'StockUsed:%') THEN
        RAISE EXCEPTION 'FAIL 2h: purchase still blocked after the reversals: %', st->'blockers';
    END IF;
    IF (fngenericpurchase_usage(f, pu)->0->>'status') <> 'FullyAvailable' THEN RAISE EXCEPTION 'FAIL 2i: usage not FullyAvailable'; END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_reverse(%L, %s, %L, %L)', f, mrem, 'again', '574-check'), '%already been reversed%') THEN
        RAISE EXCEPTION 'FAIL 2j: a second reversal was allowed';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_reverse(%L, %s, %L, %L)', f, (r->>'movementId')::int, 'x', '574-check'), '%itself a reversal%') THEN
        RAISE EXCEPTION 'FAIL 2k: a reversal could be reversed';
    END IF;

    -- ---- 3 correct the wrong opening at its source
    r := pg_temp.c574_move(f, jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 10, 'reasonCode', 'IncorrectOpening',
                                                'sourceLayers', jsonb_build_array(jsonb_build_object('layerId', lopen, 'quantity', 10))));
    IF pg_temp.c574_stock(lap) <> 1 OR (SELECT remainingquantity FROM genericcostlayers WHERE genericcostlayerid = lpur) <> 1
       OR (SELECT remainingquantity FROM genericcostlayers WHERE genericcostlayerid = lopen) <> 0 THEN
        RAISE EXCEPTION 'FAIL 3a: correction did not leave exactly the purchase';
    END IF;
    IF (r->>'newlyRecognized')::numeric <> 0
       OR EXISTS (SELECT 1 FROM genericexpenses WHERE farmid = f AND sourcetype = 'GenericStockLossCost'
                  AND sourceid = (r->>'adjustmentId')::int AND NOT isdeleted) THEN
        RAISE EXCEPTION 'FAIL 3b: a correction reached the P&L (%)', r->>'newlyRecognized';
    END IF;
    SELECT COALESCE(SUM(currentbalance), 0) INTO cash1 FROM genericcashaccounts WHERE farmid = f;
    IF cash1 <> cash0 THEN RAISE EXCEPTION 'FAIL 3c: cash moved % -> %', cash0, cash1; END IF;
    IF EXISTS (SELECT 1 FROM genericsales WHERE farmid = f AND createdby = '574-check') THEN RAISE EXCEPTION 'FAIL 3d: a sale appeared'; END IF;

    -- ---- 4 FIFO across layers; LIFO draws the newest first
    q := pg_temp.c574_prod(f, '574 FIFO', 3000);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Opening', 'quantity', 10, 'unitCost', 3000, 'costSource', 'Actual',
                                                'date', to_char(current_date - 5, 'YYYY-MM-DD')));
    PERFORM pg_temp.c574_buy(f, sup, q, 5, 3500);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 12, 'reasonCode', 'Theft'));
    IF (r->>'acquisitionValue')::numeric <> 37000 THEN RAISE EXCEPTION 'FAIL 4a: theft value % (want 37,000)', r->>'acquisitionValue'; END IF;
    SELECT SUM(remainingquantity), SUM(remainingcost) INTO v, v2 FROM genericcostlayers WHERE genericproductid = q;
    IF v <> 3 OR v2 <> 10500 THEN RAISE EXCEPTION 'FAIL 4b: left % / % (want 3 / 10,500)', v, v2; END IF;
    PERFORM spgenericstockmove_reverse(f, (r->>'movementId')::int, 'found it', '574-check');
    SELECT SUM(remainingquantity), SUM(remainingcost) INTO v, v2 FROM genericcostlayers WHERE genericproductid = q;
    IF v <> 15 OR v2 <> 47500 THEN RAISE EXCEPTION 'FAIL 4c: after reversal % / % (want 15 / 47,500)', v, v2; END IF;
    UPDATE genericproducts SET costingmethod = 'LIFO' WHERE genericproductid = q;
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 5, 'reasonCode', 'Damaged'));
    IF (r->>'acquisitionValue')::numeric <> 17500 THEN RAISE EXCEPTION 'FAIL 4d: LIFO value % (want 17,500)', r->>'acquisitionValue'; END IF;

    -- ---- 5 mixed recognition in one removal
    q := pg_temp.c574_prod(f, '574 Mixed', 3000);
    PERFORM pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Opening', 'quantity', 3, 'unitCost', 3000,
                                                   'costSource', 'Actual', 'recognitionStatus', 'AlreadyRecognized',
                                                   'date', to_char(current_date - 5, 'YYYY-MM-DD')));
    PERFORM pg_temp.c574_buy(f, sup, q, 2, 3500);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 5, 'reasonCode', 'Damaged'));
    IF (r->>'acquisitionValue')::numeric <> 16000 OR (r->>'newlyRecognized')::numeric <> 7000
       OR (r->>'previouslyRecognized')::numeric <> 9000 OR (r->>'cashImpact')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 5: value % new % previous % cash %', r->>'acquisitionValue', r->>'newlyRecognized',
            r->>'previouslyRecognized', r->>'cashImpact';
    END IF;

    -- ---- 6 physical count
    q := pg_temp.c574_prod(f, '574 Count', 100, 10);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Count', 'countedQuantity', 7, 'expectedStock', 10));
    IF (r->>'quantity')::numeric <> -3 OR pg_temp.c574_stock(q) <> 7 OR r->>'reasonCode' <> 'CountShortage' THEN
        RAISE EXCEPTION 'FAIL 6a: count 7 of 10 -> %', r->>'quantity';
    END IF;
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Count', 'countedQuantity', 9));
    IF (r->>'quantity')::numeric <> 2 OR pg_temp.c574_stock(q) <> 9 THEN RAISE EXCEPTION 'FAIL 6b: count 9 of 7 -> %', r->>'quantity'; END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
                              jsonb_build_object('productId', q, 'operation', 'Count', 'countedQuantity', 9), '574-check'), 'NoDifference%') THEN
        RAISE EXCEPTION 'FAIL 6c: a zero count difference made a movement';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
                              jsonb_build_object('productId', q, 'operation', 'Count', 'countedQuantity', 5, 'expectedStock', 10), '574-check'), 'StockChanged%') THEN
        RAISE EXCEPTION 'FAIL 6d: a count against stale stock was accepted';
    END IF;

    -- ---- 7 preview = post
    SELECT COUNT(*) INTO n FROM genericstockadjustments WHERE farmid = f;
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 2, 'reasonCode', 'Expired'), true);
    IF (SELECT COUNT(*) FROM genericstockadjustments WHERE farmid = f) <> n OR pg_temp.c574_stock(q) <> 9 THEN
        RAISE EXCEPTION 'FAIL 7a: the preview left something behind';
    END IF;
    r2 := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 2, 'reasonCode', 'Expired',
                                                 'expectedFingerprint', r->>'fingerprint'));
    IF r->>'fingerprint' <> r2->>'fingerprint' OR r->>'acquisitionValue' <> r2->>'acquisitionValue' THEN
        RAISE EXCEPTION 'FAIL 7b: preview % <> post %', r->>'acquisitionValue', r2->>'acquisitionValue';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
                              jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 2, 'reasonCode', 'Expired',
                                                 'expectedFingerprint', r->>'fingerprint'), '574-check'), 'ImpactChanged%') THEN
        RAISE EXCEPTION 'FAIL 7c: a stale preview was posted';
    END IF;

    -- ---- 8 unknown vs zero cost
    q := pg_temp.c574_prod(f, '574 NoCost', 0);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Add', 'quantity', 5, 'reasonCode', 'CountSurplus'));
    IF r->>'costSource' <> 'Unknown' OR NOT (r->>'unknownCost')::boolean OR (r->>'acquisitionValue')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 8a: unknown cost %', r;
    END IF;
    UPDATE genericproducts SET costprice = 999 WHERE genericproductid = q;
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Add', 'quantity', 1, 'reasonCode', 'Found', 'costSource', 'Zero'));
    IF r->>'costSource' <> 'Zero' OR (r->>'unknownCost')::boolean OR (r->>'acquisitionValue')::numeric <> 0 THEN
        RAISE EXCEPTION 'FAIL 8b: zero cost became % / %', r->>'costSource', r->>'acquisitionValue';
    END IF;

    -- ---- 9 opening cost snapshot
    q := pg_temp.c574_prod(f, '574 Snapshot', 3000);
    PERFORM pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Opening', 'quantity', 10,
                                                   'date', to_char(current_date - 5, 'YYYY-MM-DD')));
    UPDATE genericproducts SET costprice = 3500 WHERE genericproductid = q;
    s := pg_temp.c574_sell(f, acct, q, 1);
    SELECT a.unitcost INTO v FROM genericcostallocations a WHERE a.referencetype = 'Sale' AND a.referenceid = s;
    IF v <> 3000 THEN RAISE EXCEPTION 'FAIL 9: opening unit sold at %, want the snapshot 3,000', v; END IF;

    -- ---- 10 added stock partly sold: not reversible
    q := pg_temp.c574_prod(f, '574 Consumed', 100);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Add', 'quantity', 5, 'reasonCode', 'Found'));
    s := pg_temp.c574_sell(f, acct, q, 2);
    st := fngenericstockmove_reversalstate(f, (r->>'movementId')::int);
    IF (st->>'eligible')::boolean OR st->'blockers'->0->>'message' NOT ILIKE '%2 of its 5%'
       OR jsonb_array_length(st->'dependencies') <> 1 THEN
        RAISE EXCEPTION 'FAIL 10: %', st;
    END IF;

    -- ---- 11 approval
    INSERT INTO genericcostingsettings (farmid, requireadjustmentapproval) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET requireadjustmentapproval = true;
    v := pg_temp.c574_stock(q);
    r := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged'));
    IF NOT (r->>'pending')::boolean OR pg_temp.c574_stock(q) <> v THEN RAISE EXCEPTION 'FAIL 11a: pending changed stock'; END IF;
    PERFORM spgenericstockadjustment_approve((r->>'adjustmentId')::int, f, '574-check');
    IF pg_temp.c574_stock(q) <> v - 1 THEN RAISE EXCEPTION 'FAIL 11b: approval did not post'; END IF;
    UPDATE genericcostingsettings SET requireadjustmentapproval = false WHERE farmid = f;

    -- ---- 12 validation
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
              jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'RecordingError',
                                 'sourceLayers', jsonb_build_array(jsonb_build_object('layerId', lpur, 'quantity', 1))), '574-check'),
              '%cannot be corrected here%') THEN
        RAISE EXCEPTION 'FAIL 12a: a purchase layer was corrected away';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
              jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'OtherCorrection'), '574-check'),
              'Explain this movement%') THEN
        RAISE EXCEPTION 'FAIL 12b: Other correction without explanation';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
              jsonb_build_object('productId', lap, 'operation', 'Add', 'quantity', 1, 'reasonCode', 'Theft'), '574-check'),
              '%is not a reason for adding%') THEN
        RAISE EXCEPTION 'FAIL 12c: wrong-direction reason';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
              jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Theft',
                                 'sourceLayers', jsonb_build_array(jsonb_build_object('layerId', lpur, 'quantity', 1))), '574-check'),
              'Choosing the stock source is only for corrections%') THEN
        RAISE EXCEPTION 'FAIL 12d: source choice on an ordinary loss';
    END IF;
    IF NOT pg_temp.c574_fails(format('SELECT spgenericstockmove_post(%L, %L::jsonb, %L)', f,
              jsonb_build_object('productId', lap, 'operation', 'Remove', 'quantity', 1), '574-check'), 'Choose a reason%') THEN
        RAISE EXCEPTION 'FAIL 12e: no reason accepted';
    END IF;

    -- ---- 13 idempotent request key
    q := pg_temp.c574_prod(f, '574 Idem', 10, 5);
    r  := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged', 'requestKey', '574-key-1'));
    r2 := pg_temp.c574_move(f, jsonb_build_object('productId', q, 'operation', 'Remove', 'quantity', 1, 'reasonCode', 'Damaged', 'requestKey', '574-key-1'));
    IF pg_temp.c574_stock(q) <> 4 OR NOT (r2->>'duplicate')::boolean OR r->>'adjustmentId' <> r2->>'adjustmentId' THEN
        RAISE EXCEPTION 'FAIL 13: duplicate request posted twice (stock %)', pg_temp.c574_stock(q);
    END IF;

    -- ---- 14 legacy (pre-574) removal
    n := spgenericstockadjustment_insert(f, q, 'Decrease', 2, 'old style', NULL, NULL, '574-check');
    PERFORM spgenericstockadjustment_approve(n, f, '574-check');
    SELECT genericstockmovementid INTO m FROM genericstockmovements WHERE referencetype = 'Adjustment' AND referenceid = n;
    PERFORM spgenericstockmove_reverse(f, m, 'legacy undo', '574-check');
    IF pg_temp.c574_stock(q) <> 4 OR (SELECT SUM(remainingquantity) FROM genericcostlayers WHERE genericproductid = q) <> 4 THEN
        RAISE EXCEPTION 'FAIL 14: legacy reversal stock %', pg_temp.c574_stock(q);
    END IF;

    RAISE NOTICE 'generic 574: all checks passed (14 groups)';
END $$;

ROLLBACK;
