-- 706 (Gyimah): Advanced inventory tracking, stage 4 -- manual stock movements and transfers.
--
-- Stock Movements (spgenericstockmove_post) takes a "tracking" array for Batch / Serial items:
--   Add / Opening, Batch:  [{"batchId":3,"quantity":10} | {"lotNumber":"L9","expiryDate":"2027-05-01","quantity":10,"unitCost":4.5}]
--   Add / Opening, Serial: [{"identifier":"VIN…","identifiers":{…},"cost":95000,"condition":"Used"}]
--   Remove, Batch:         [{"batchId":3,"quantity":4}]
--   Remove, Serial:        [{"unitId":7}] or [{"identifier":"VIN…"}]
-- The batches / items are created when the movement is posted (or, with approval
-- on, when it is submitted) and the breakdown is kept on the adjustment, which
-- 703's fngenericstockadj_apply hands to the movement. Physical count ("Set
-- physical stock") and multi-project splits are refused for tracked items:
-- count them by batch / item with Add and Remove.
-- A reversal follows the movement's own layers / allocations, so it puts back
-- (or takes out) exactly the same batches and items; nothing else is needed.
--
-- Transfers between General and projects take the same "tracking" array to move
-- chosen batches or items; split layers keep their batch / item (701 trigger).
-- Serial items must be chosen; batch items without a choice follow the costing order.
--
-- Also: fngenericstockmove_reversalstate sums all of a movement's layers (it read
-- one, so a movement with several batches / items looked partly used), and an
-- item taken out by a reversal is marked "Reversed", not "Removed".

-- ─── the movement's breakdown, made concrete ───────────────────────────────
-- returns {"rows": [...trackingdetail...], "unitCost": n | null (when rows carry their own costs)}
CREATE OR REPLACE FUNCTION public.fngenericstockmove_tracking(
    p_farmid text, p_productid integer, p_dir integer, p_qty numeric, p_unitcost numeric, p_rows jsonb, p_by text, p_adjid integer)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_method text := public.fngenericinventory_method(p_farmid, p_productid);
    s        genericproducttracking := public.fngenericinventory_settings(p_farmid, p_productid);
    v_name   text;
    v_out    jsonb := '[]'::jsonb;
    v_r      record;
    v_id     integer;
    v_sum    numeric := 0;
    v_cost   numeric;
    v_total  numeric := 0;
    v_own    boolean := false;
BEGIN
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_productid;
    IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
        RAISE EXCEPTION 'TrackingRequired: % is tracked by %. Say which % this movement %.', v_name, lower(v_method),
            CASE v_method WHEN 'Serial' THEN 'items' ELSE 'batches' END,
            CASE WHEN p_dir > 0 THEN 'adds' ELSE 'removes' END USING ERRCODE = 'P0001';
    END IF;
    IF v_method = 'Serial' AND p_qty <> trunc(p_qty) THEN
        RAISE EXCEPTION 'TrackingInvalid: % is tracked item by item; the quantity must be a whole number.', v_name USING ERRCODE = 'P0001';
    END IF;

    FOR v_r IN SELECT x, ord FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(x, ord) ORDER BY ord LOOP
        IF v_method = 'Serial' THEN
            IF p_dir > 0 THEN
                v_id := public.fngenericinventory_ensureunit(p_farmid, p_productid, v_r.x, p_by);
            ELSE
                v_id := NULLIF(v_r.x->>'unitId', '')::integer;
                IF v_id IS NULL AND NULLIF(btrim(v_r.x->>'identifier'), '') IS NOT NULL THEN
                    SELECT i.genericinventoryunitid INTO v_id FROM genericinventoryunitidentifiers i
                    WHERE i.farmid = p_farmid AND i.genericproductid = p_productid
                      AND i.normvalue = public.fngenericinventory_norm(v_r.x->>'identifier') LIMIT 1;
                END IF;
                IF v_id IS NULL THEN
                    RAISE EXCEPTION 'TrackingInvalid: % — no item % % is recorded.', v_name, lower(s.identifierlabel),
                        COALESCE(v_r.x->>'identifier', '(blank)') USING ERRCODE = 'P0001';
                END IF;
            END IF;
            v_cost := NULLIF(v_r.x->>'cost', '')::numeric;
            IF v_cost IS NOT NULL THEN v_own := true; END IF;
            v_cost := COALESCE(v_cost, p_unitcost, 0);
            v_sum := v_sum + 1;
            v_total := v_total + v_cost;
            v_out := v_out || CASE WHEN p_dir > 0 THEN jsonb_build_object('unitId', v_id, 'quantity', 1, 'cost', round(v_cost, 4))
                                   ELSE jsonb_build_object('unitId', v_id, 'quantity', 1) END;
        ELSE
            IF COALESCE(NULLIF(v_r.x->>'quantity', '')::numeric, 0) <= 0 THEN
                RAISE EXCEPTION 'TrackingInvalid: % — every batch row needs a quantity above 0.', v_name USING ERRCODE = 'P0001';
            END IF;
            IF p_dir > 0 THEN
                v_id := public.fngenericinventory_ensurebatch(p_farmid, p_productid, v_r.x, p_by, 'Adjustment', p_adjid);
                v_cost := NULLIF(v_r.x->>'unitCost', '')::numeric;
                IF v_cost IS NOT NULL THEN v_own := true; END IF;
                v_cost := round(COALESCE(v_cost, p_unitcost, 0) * (v_r.x->>'quantity')::numeric, 4);
                v_total := v_total + v_cost;
                v_out := v_out || jsonb_build_object('batchId', v_id, 'quantity', (v_r.x->>'quantity')::numeric, 'cost', v_cost);
            ELSE
                v_id := NULLIF(v_r.x->>'batchId', '')::integer;
                IF v_id IS NULL THEN
                    RAISE EXCEPTION 'TrackingIncomplete: % — choose the batch for every row.', v_name USING ERRCODE = 'P0001';
                END IF;
                v_out := v_out || jsonb_build_object('batchId', v_id, 'quantity', (v_r.x->>'quantity')::numeric);
            END IF;
            v_sum := v_sum + (v_r.x->>'quantity')::numeric;
        END IF;
    END LOOP;
    IF ABS(v_sum - p_qty) > 0.0005 THEN
        RAISE EXCEPTION 'TrackingIncomplete: % — the % add up to %, the movement is %.', v_name,
            CASE v_method WHEN 'Serial' THEN 'items' ELSE 'batches' END,
            trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    IF v_method = 'Serial' AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x GROUP BY x->>'unitId' HAVING COUNT(*) > 1) THEN
        RAISE EXCEPTION 'TrackingInvalid: % — the same item is listed twice.', v_name USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('rows', v_out, 'unitCost', CASE WHEN v_own AND p_dir > 0 AND p_qty > 0 THEN round(v_total / p_qty, 6) END);
END $$;

-- ─── transfers: chosen batches / items become the layers moved ─────────────
CREATE OR REPLACE FUNCTION public.fngenericstocktransfer_trackedlayers(
    p_farmid text, p_productid integer, p_kind text, p_projectid integer, p_qty numeric, p_rows jsonb, p_date timestamp)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_method text := public.fngenericinventory_method(p_farmid, p_productid);
    v_cm     text := public.fngenericcost_method(p_farmid, p_productid);
    v_name   text;
    v_out    jsonb := '[]'::jsonb;
    v_r      record;
    v_l      record;
    v_left   numeric;
    v_sum    numeric := 0;
BEGIN
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_productid;
    IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
        IF v_method = 'Serial' THEN
            RAISE EXCEPTION 'TrackingRequired: % is tracked item by item. Choose the items to transfer.', v_name USING ERRCODE = 'P0001';
        END IF;
        RETURN NULL;   -- batches follow the costing order
    END IF;
    FOR v_r IN SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                      SUM(CASE WHEN v_method = 'Serial' THEN 1 ELSE NULLIF(x->>'quantity', '')::numeric END) AS q
               FROM jsonb_array_elements(p_rows) x GROUP BY 1, 2 LOOP
        IF (v_method = 'Serial' AND (v_r.uid IS NULL OR v_r.q <> 1)) OR (v_method = 'Batch' AND (v_r.bid IS NULL OR COALESCE(v_r.q, 0) <= 0)) THEN
            RAISE EXCEPTION 'TrackingInvalid: % — each row needs a % (each item once).', v_name,
                CASE v_method WHEN 'Serial' THEN 'chosen item' ELSE 'batch and a quantity' END USING ERRCODE = 'P0001';
        END IF;
        v_left := v_r.q;
        FOR v_l IN
            SELECT l.genericcostlayerid, l.remainingquantity FROM genericcostlayers l
            WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0
              AND l.scopekind = p_kind AND l.genericprojectid IS NOT DISTINCT FROM p_projectid
              AND l.acquisitiondate::date <= p_date::date
              AND ((v_r.uid IS NOT NULL AND l.genericunitid = v_r.uid) OR (v_r.uid IS NULL AND l.genericbatchid = v_r.bid))
            ORDER BY CASE WHEN v_cm = 'LIFO' THEN l.acquisitiondate END DESC,
                     CASE WHEN v_cm = 'HIFO' THEN l.unitcost END DESC,
                     l.acquisitiondate, l.genericcostlayerid
        LOOP
            EXIT WHEN v_left <= 0.0000005;
            v_out := v_out || jsonb_build_object('layerId', v_l.genericcostlayerid, 'quantity', LEAST(v_left, v_l.remainingquantity));
            v_left := v_left - LEAST(v_left, v_l.remainingquantity);
        END LOOP;
        IF v_left > 0.0000005 THEN
            RAISE EXCEPTION 'ScopeShort: % has only % of % in %.', initcap(COALESCE(public.fngenericinventory_unitlabel(v_r.uid),
                    public.fngenericinventory_batchlabel(v_r.bid))), trim(to_char(v_r.q - v_left, 'FM999999990.###')),
                COALESCE(public.fngenericinventory_unitlabel(v_r.uid), public.fngenericinventory_batchlabel(v_r.bid)),
                public.fngenericscope_label(p_farmid, p_kind, p_projectid) USING ERRCODE = 'P0001';
        END IF;
        v_sum := v_sum + v_r.q;
    END LOOP;
    IF ABS(v_sum - p_qty) > 0.0005 THEN
        RAISE EXCEPTION 'TrackingIncomplete: % — the batches / items chosen add up to %, the transfer is %.', v_name,
            trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    RETURN v_out;
END $$;

-- ─── Stock Movements: tracking on Add / Opening / Remove ─
CREATE OR REPLACE FUNCTION public.spgenericstockmove_post(p_farmid text, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_prod     integer := NULLIF(p_input->>'productId', '')::integer;
    v_op       text    := NULLIF(btrim(p_input->>'operation'), '');
    v_qty      numeric := NULLIF(p_input->>'quantity', '')::numeric;
    v_counted  numeric := NULLIF(p_input->>'countedQuantity', '')::numeric;
    v_expected numeric := NULLIF(p_input->>'expectedStock', '')::numeric;
    v_code     text    := NULLIF(btrim(p_input->>'reasonCode'), '');
    v_why      text    := NULLIF(btrim(p_input->>'reason'), '');
    v_notes    text    := NULLIF(btrim(p_input->>'notes'), '');
    v_dateraw  text    := NULLIF(btrim(p_input->>'date'), '');
    v_uc       numeric := NULLIF(p_input->>'unitCost', '')::numeric;
    v_csrc     text    := NULLIF(btrim(p_input->>'costSource'), '');
    v_recog    text    := NULLIF(btrim(p_input->>'recognitionStatus'), '');
    v_key      text    := NULLIF(btrim(p_input->>'requestKey'), '');
    v_fp       text    := NULLIF(btrim(p_input->>'expectedFingerprint'), '');
    v_sources  jsonb;
    v_date     timestamp;
    pr         record;
    v_dir      integer;
    v_corr     boolean := false;
    v_first    timestamp;
    v_approval boolean;
    v_adj      integer;
    v_mid      integer;
    v_res      jsonb;
    v_ex       genericstockadjustments%ROWTYPE;
    v_s        record;
    v_reason   text;
    -- 587: scope
    v_enabled  boolean := public.fngenericproject_enabled(p_farmid);
    v_skind    text    := NULLIF(btrim(p_input->'scope'->>'kind'), '');
    v_sproj    integer := NULLIF(p_input->'scope'->>'projectId', '')::integer;
    v_parts    jsonb;
    v_part     jsonb;
    v_n        integer := 0;
    v_pres     jsonb;
    v_refs     jsonb := '[]'::jsonb;
    v_group    text;
    v_pq       numeric;
    v_method   text;     -- 706
    v_trk      jsonb;    -- 706: the movement's breakdown
BEGIN
    -- the same request twice (double click, retried call): the same answer.
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT * INTO v_ex FROM genericstockadjustments WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN
            RETURN COALESCE(public.fngenericstockmove_effects(p_farmid, v_ex.movementid), '{}'::jsonb)
                   || jsonb_build_object('adjustmentId', v_ex.genericstockadjustmentid,
                                         'reference', public.fngenericstockadj_reference(v_ex.genericstockadjustmentid),
                                         'pending', v_ex.status = 'Submitted', 'duplicate', true, 'preview', false);
        END IF;
    END IF;

    IF v_prod IS NULL THEN RAISE EXCEPTION 'Choose an item.' USING ERRCODE = 'P0001'; END IF;
    SELECT p.genericproductid, p.productname, COALESCE(p.currentstock, 0) AS stock, p.trackinventory, p.costprice,
           COALESCE(p.isdeleted, false) AS isdeleted, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   pr
    FROM   genericproducts p WHERE p.genericproductid = v_prod AND p.farmid = p_farmid
    FOR UPDATE;
    IF NOT FOUND OR pr.isdeleted THEN RAISE EXCEPTION 'Item not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF pr.trackinventory = FALSE THEN RAISE EXCEPTION '% does not track stock.', pr.productname USING ERRCODE = 'P0001'; END IF;

    -- 706: a Batch / Serial item says which batches / items move; never a bare count
    v_method := public.fngenericinventory_method(p_farmid, v_prod);
    IF v_method <> 'Quantity' AND v_op = 'Count' THEN
        RAISE EXCEPTION 'TrackingCount: % is tracked by %. Count it batch by batch / item by item and record the differences with Add inventory and Remove inventory.',
            pr.productname, lower(v_method) USING ERRCODE = 'P0001';
    END IF;
    IF v_method <> 'Quantity' AND jsonb_typeof(p_input->'splits') = 'array' AND jsonb_array_length(p_input->'splits') > 1 THEN
        RAISE EXCEPTION 'TrackingSplit: % is tracked by %. Record each project''s batches / items as a separate movement.',
            pr.productname, lower(v_method) USING ERRCODE = 'P0001';
    END IF;

    IF v_op IS NULL OR v_op NOT IN ('Add', 'Remove', 'Count', 'Opening') THEN
        RAISE EXCEPTION 'Choose Add inventory, Remove inventory, Set physical stock or Opening inventory.' USING ERRCODE = 'P0001';
    END IF;

    IF v_dateraw IS NOT NULL AND v_dateraw::date > (now() at time zone 'utc')::date + 1 THEN
        RAISE EXCEPTION 'A stock movement cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    -- business date: today = now (keeps the entry time); an earlier day = that day.
    v_date := CASE WHEN v_dateraw IS NULL OR v_dateraw::date >= (now() at time zone 'utc')::date
                   THEN (now() at time zone 'utc') ELSE v_dateraw::date::timestamp END;

    IF v_op = 'Count' THEN
        IF v_counted IS NULL OR v_counted < 0 THEN
            RAISE EXCEPTION 'Enter the quantity you counted (0 or more).' USING ERRCODE = 'P0001';
        END IF;
        IF v_expected IS NOT NULL AND ABS(v_expected - pr.stock) > 0.0005 THEN
            RAISE EXCEPTION 'StockChanged: The recorded stock of % changed from % to % while you were counting. Check the count against the new figure.',
                pr.productname, trim(to_char(v_expected, 'FM999999990.###')), trim(to_char(pr.stock, 'FM999999990.###'))
                USING ERRCODE = 'P0001';
        END IF;
        v_qty := v_counted - pr.stock;
        IF ABS(v_qty) < 0.0005 THEN
            RAISE EXCEPTION 'NoDifference: The count matches the recorded stock (%). No movement is needed.',
                trim(to_char(pr.stock, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_dir  := sign(v_qty)::integer;
        v_qty  := ABS(v_qty);
        v_code := COALESCE(v_code, CASE WHEN v_dir < 0 THEN 'CountShortage' ELSE 'CountSurplus' END);
    ELSE
        IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity greater than zero.' USING ERRCODE = 'P0001'; END IF;
        v_dir := CASE WHEN v_op = 'Remove' THEN -1 ELSE 1 END;
        IF v_op = 'Opening' THEN v_code := 'OpeningInventory'; END IF;
    END IF;

    IF v_code IS NULL THEN RAISE EXCEPTION 'Choose a reason for this movement.' USING ERRCODE = 'P0001'; END IF;
    IF public.fngenericstockadj_reasondirection(v_code) <> v_dir
       OR (v_code = 'OpeningInventory' AND v_op <> 'Opening') THEN
        RAISE EXCEPTION '"%" is not a reason for % stock.', public.fngenericstockadj_reasonlabel(v_code),
            CASE WHEN v_dir < 0 THEN 'removing' ELSE 'adding' END USING ERRCODE = 'P0001';
    END IF;
    IF v_code IN ('OtherCorrection', 'OtherAddition') AND (v_why IS NULL OR length(v_why) < 5) THEN
        RAISE EXCEPTION 'Explain this movement: "%" needs a written explanation.', public.fngenericstockadj_reasonlabel(v_code)
            USING ERRCODE = 'P0001';
    END IF;

    IF v_dir < 0 THEN
        IF v_qty > pr.stock + 0.0005 THEN
            RAISE EXCEPTION 'Only % % of % in stock; cannot remove %.', trim(to_char(pr.stock, 'FM999999990.###')), pr.unit,
                pr.productname, trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_corr := v_code IN ('IncorrectOpening', 'RecordingError');
        IF jsonb_typeof(p_input->'sourceLayers') = 'array' AND jsonb_array_length(p_input->'sourceLayers') > 0 THEN
            SELECT jsonb_agg(jsonb_build_object('layerId', (x->>'layerId')::int, 'quantity', (x->>'quantity')::numeric))
            INTO   v_sources
            FROM   jsonb_array_elements(p_input->'sourceLayers') x
            WHERE  COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) > 0;
        END IF;
        IF v_sources IS NOT NULL AND NOT v_corr THEN
            RAISE EXCEPTION 'Choosing the stock source is only for corrections (Incorrect opening inventory, Recording error). Other removals follow the costing method.'
                USING ERRCODE = 'P0001';
        END IF;
        IF v_corr AND v_sources IS NULL AND v_method = 'Quantity' THEN
            RAISE EXCEPTION 'A correction must say which entry was wrong: choose the opening or manual stock it corrects.'
                USING ERRCODE = 'P0001';
        END IF;
        IF v_corr THEN
            FOR v_s IN
                SELECT (x->>'layerId')::int AS lid, (x->>'quantity')::numeric AS q, l.sourcetype, l.remainingquantity,
                       public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) AS label
                FROM   jsonb_array_elements(v_sources) x
                LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = (x->>'layerId')::int
                                               AND l.farmid = p_farmid AND l.genericproductid = v_prod
            LOOP
                IF v_s.sourcetype IS NULL THEN
                    RAISE EXCEPTION 'Stock source #% does not belong to this item.', v_s.lid USING ERRCODE = 'P0001';
                END IF;
                IF v_s.sourcetype NOT IN ('OpeningStock', 'AdjustmentIn')
                   OR (v_code = 'IncorrectOpening' AND v_s.sourcetype <> 'OpeningStock') THEN
                    RAISE EXCEPTION '% cannot be corrected here: %. A purchase is corrected by reversing the purchase, a sale by reversing the sale.',
                        v_s.label, CASE WHEN v_code = 'IncorrectOpening' THEN 'only opening inventory can be an incorrect opening'
                                        ELSE 'only opening or manually added stock can be a recording error' END
                        USING ERRCODE = 'P0001';
                END IF;
                IF v_s.q > v_s.remainingquantity + 0.0005 THEN
                    RAISE EXCEPTION '% has only % left. If the rest was already sold or used, that later activity must be corrected first.',
                        v_s.label, trim(to_char(v_s.remainingquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';
                END IF;
            END LOOP;
        END IF;
        v_uc := NULL; v_csrc := NULL; v_recog := NULL;
    ELSE
        -- valuation of the new stock: actual > estimate > product default > unknown.
        IF v_csrc IN ('Zero', 'Unknown') THEN
            v_uc := 0;
        ELSIF v_uc IS NOT NULL AND v_uc < 0 THEN
            RAISE EXCEPTION 'A unit cost cannot be negative.' USING ERRCODE = 'P0001';
        ELSIF v_uc IS NOT NULL AND v_uc > 0 THEN
            v_csrc := CASE WHEN v_csrc IN ('Actual', 'Estimated') THEN v_csrc ELSE 'Actual' END;
        ELSIF COALESCE(pr.costprice, 0) > 0 THEN
            v_uc := pr.costprice; v_csrc := 'ProductDefault';
        ELSE
            v_uc := 0; v_csrc := 'Unknown';
        END IF;
        IF v_op = 'Opening' THEN
            v_recog := COALESCE(v_recog, 'NotRecognized');
            IF v_recog NOT IN ('NotRecognized', 'AlreadyRecognized', 'Unknown') THEN
                RAISE EXCEPTION 'Choose whether this opening stock''s cost was already expensed.' USING ERRCODE = 'P0001';
            END IF;
            SELECT MIN(m.movementdate) INTO v_first FROM genericstockmovements m
            WHERE  m.farmid = p_farmid AND m.genericproductid = v_prod
              AND  m.movementtype <> 'OpeningStock' AND m.quantity <> 0;
            IF v_first IS NOT NULL AND v_date::date > v_first::date THEN
                RAISE EXCEPTION 'Opening inventory must be dated on or before %''s first activity (%). Stock found later is "Add inventory".',
                    pr.productname, to_char(v_first, 'DD Mon YYYY') USING ERRCODE = 'P0001';
            END IF;
        ELSE
            v_recog := 'NotRecognized';
        END IF;
    END IF;

    -- 587: who the stock belongs to (additions) / which stock is taken (removals).
    IF v_skind IS NOT NULL AND v_skind NOT IN ('All', 'General', 'Project', 'Unassigned') THEN
        RAISE EXCEPTION 'Unknown stock scope "%".', v_skind USING ERRCODE = 'P0001';
    END IF;
    IF v_skind = 'Project' THEN
        IF v_sproj IS NULL THEN RAISE EXCEPTION 'Choose the project or contract.' USING ERRCODE = 'P0001'; END IF;
        PERFORM public.fngenericproject_require(p_farmid, v_sproj);
    ELSE
        v_sproj := NULL;
    END IF;
    IF v_dir < 0 THEN
        IF NOT v_enabled OR v_corr OR v_skind = 'All' THEN v_skind := NULL; END IF;
        v_parts := jsonb_build_array(jsonb_build_object('kind', v_skind, 'projectId', v_sproj, 'quantity', v_qty));
    ELSIF jsonb_typeof(p_input->'splits') = 'array' AND jsonb_array_length(p_input->'splits') > 0 AND v_enabled THEN
        IF v_op = 'Count' THEN
            RAISE EXCEPTION 'A physical count surplus goes to one scope. Record it, then correct the split with Add / Remove.' USING ERRCODE = 'P0001';
        END IF;
        SELECT jsonb_agg(jsonb_build_object('kind', NULLIF(btrim(x->>'kind'), ''),
                                            'projectId', CASE WHEN x->>'kind' = 'Project' THEN NULLIF(x->>'projectId', '')::integer END,
                                            'quantity', NULLIF(x->>'quantity', '')::numeric)),
               SUM(NULLIF(x->>'quantity', '')::numeric)
        INTO   v_parts, v_pq
        FROM   jsonb_array_elements(p_input->'splits') x
        WHERE  COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) > 0;
        IF v_parts IS NULL OR ABS(COALESCE(v_pq, 0) - v_qty) > 0.0005 THEN
            RAISE EXCEPTION 'The split (%) must add up to the quantity (%).',
                trim(to_char(COALESCE(v_pq, 0), 'FM999999990.###')), trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        FOR v_part IN SELECT * FROM jsonb_array_elements(v_parts) LOOP
            IF v_part->>'kind' IS NULL OR v_part->>'kind' NOT IN ('General', 'Project') THEN
                RAISE EXCEPTION 'Each part of the split belongs to General or to a project.' USING ERRCODE = 'P0001';
            END IF;
            IF v_part->>'kind' = 'Project' THEN
                IF v_part->>'projectId' IS NULL THEN RAISE EXCEPTION 'Choose the project for each part of the split.' USING ERRCODE = 'P0001'; END IF;
                PERFORM public.fngenericproject_require(p_farmid, (v_part->>'projectId')::integer);
            END IF;
        END LOOP;
        IF (SELECT count(DISTINCT COALESCE(x->>'kind', '') || COALESCE(x->>'projectId', '')) FROM jsonb_array_elements(v_parts) x)
           < jsonb_array_length(v_parts) THEN
            RAISE EXCEPTION 'The same scope appears twice in the split.' USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF NOT v_enabled THEN
            v_skind := 'General';
        ELSIF v_skind IS NULL OR v_skind = 'All' THEN
            RAISE EXCEPTION 'Choose who this stock belongs to: General company inventory or a project (or split it).' USING ERRCODE = 'P0001';
        END IF;
        v_parts := jsonb_build_array(jsonb_build_object('kind', v_skind, 'projectId', v_sproj, 'quantity', v_qty));
    END IF;
    v_group := CASE WHEN jsonb_array_length(v_parts) > 1 THEN COALESCE(v_key, md5(random()::text || clock_timestamp()::text)) END;

    v_reason   := left(public.fngenericstockadj_reasonlabel(v_code) || COALESCE(': ' || v_why, ''), 400);
    v_approval := NOT p_preview AND COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s WHERE s.farmid = p_farmid), false);

    BEGIN
        -- 706: the batches / items (created here, inside the block a preview rolls back)
        IF v_method <> 'Quantity' THEN
            v_trk := public.fngenericstockmove_tracking(p_farmid, v_prod, v_dir, v_qty, v_uc, p_input->'tracking', p_by, NULL);
            IF v_trk->>'unitCost' IS NOT NULL THEN v_uc := (v_trk->>'unitCost')::numeric; v_csrc := COALESCE(v_csrc, 'Actual'); END IF;
            v_trk := v_trk->'rows';
            v_sources := NULL;   -- the batches / items named are the source
        END IF;
        FOR v_part IN SELECT * FROM jsonb_array_elements(v_parts) LOOP
            v_n  := v_n + 1;
            v_pq := (v_part->>'quantity')::numeric;
            INSERT INTO genericstockadjustments (farmid, genericproductid, adjustmentdate, adjustmenttype, quantity, reason, status,
                                                 requestedby, notes, operation, reasoncode, countedquantity, systemquantity,
                                                 unitcost, costsource, recognitionstatus, sourcelayers, iscorrection, requestkey,
                                                 scopekind, genericprojectid, splitgroupkey, trackingdetail)
            VALUES (p_farmid, v_prod, v_date, CASE WHEN v_dir > 0 THEN 'Increase' ELSE 'Decrease' END, v_pq, v_reason, 'Draft',
                    p_by, v_notes, v_op, v_code, v_counted, pr.stock, v_uc, v_csrc, v_recog, v_sources, v_corr,
                    CASE WHEN p_preview OR v_key IS NULL THEN NULL WHEN v_n = 1 THEN v_key ELSE v_key || '#' || v_n END,
                    v_part->>'kind', (v_part->>'projectId')::integer, v_group, v_trk)
            RETURNING genericstockadjustmentid INTO v_adj;
            v_refs := v_refs || jsonb_build_array(public.fngenericstockadj_reference(v_adj));

            IF v_approval THEN
                UPDATE genericstockadjustments SET status = 'Submitted' WHERE genericstockadjustmentid = v_adj;
                v_pres := jsonb_build_object('pending', true, 'adjustmentId', v_adj, 'reference', public.fngenericstockadj_reference(v_adj),
                                             'productId', v_prod, 'productName', pr.productname, 'unit', pr.unit,
                                             'quantity', v_dir * v_qty, 'currentStock', pr.stock);
            ELSE
                v_mid  := public.fngenericstockadj_apply(p_farmid, v_adj, p_by);
                v_pres := public.fngenericstockmove_effects(p_farmid, v_mid)
                         || jsonb_build_object('pending', false, 'adjustmentId', v_adj, 'reference', public.fngenericstockadj_reference(v_adj),
                                               'currentStock', pr.stock, 'resultingStock', pr.stock + v_dir * v_qty,
                                               'reasonCode', v_code, 'reasonLabel', public.fngenericstockadj_reasonlabel(v_code),
                                               'isCorrection', v_corr, 'costSource', v_csrc, 'recognitionStatus', v_recog,
                                               'unitCostUsed', v_uc);
            END IF;
            IF v_res IS NULL THEN
                v_res := v_pres;
            ELSIF NOT v_approval THEN
                -- a split addition: one result for the whole operation
                v_res := v_res || jsonb_build_object(
                    'quantity', (v_res->>'quantity')::numeric + (v_pres->>'quantity')::numeric,
                    'balanceAfter', v_pres->'balanceAfter',
                    'acquisitionValue', (v_res->>'acquisitionValue')::numeric + (v_pres->>'acquisitionValue')::numeric,
                    'newlyRecognized', (v_res->>'newlyRecognized')::numeric + (v_pres->>'newlyRecognized')::numeric,
                    'deferredChange', (v_res->>'deferredChange')::numeric + (v_pres->>'deferredChange')::numeric,
                    'plImpact', (v_res->>'plImpact')::numeric + (v_pres->>'plImpact')::numeric,
                    'unknownCost', (v_res->>'unknownCost')::boolean OR (v_pres->>'unknownCost')::boolean,
                    'estimatedCost', (v_res->>'estimatedCost')::boolean OR (v_pres->>'estimatedCost')::boolean,
                    'layers', (v_res->'layers') || (v_pres->'layers'),
                    'byScope', (v_res->'byScope') || (v_pres->'byScope'),
                    'expenseEntries', (v_res->>'expenseEntries')::integer + (v_pres->>'expenseEntries')::integer,
                    'fingerprint', md5((v_res->>'fingerprint') || (v_pres->>'fingerprint')));
            END IF;
        END LOOP;
        v_res := v_res || jsonb_build_object('references', v_refs, 'parts', jsonb_array_length(v_parts));
        IF p_preview THEN
            RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW';
        END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'adjustmentId', NULL, 'reference', NULL, 'movementId', NULL,
                                           'approvalRequired', COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s
                                                                         WHERE s.farmid = p_farmid), false));
    END;

    IF v_fp IS NOT NULL AND NOT v_approval AND v_fp IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The stock or its costs changed since the preview. Review the new impact and post again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $function$;

-- ─── reversal check: all of a movement's layers ─
CREATE OR REPLACE FUNCTION public.fngenericstockmove_reversalstate(p_farmid text, p_movementid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    m        record;
    a        genericstockadjustments%ROWTYPE;
    l        genericcostlayers%ROWTYPE;
    v_block  jsonb := '[]'::jsonb;
    v_deps   jsonb := '[]'::jsonb;
    v_used   numeric;
    v_n      integer;
    v_refs   text;
    v_stock  numeric;
BEGIN
    SELECT sm.*, p.productname, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit, COALESCE(p.currentstock, 0) AS stock
    INTO   m
    FROM   genericstockmovements sm JOIN genericproducts p ON p.genericproductid = sm.genericproductid
    WHERE  sm.genericstockmovementid = p_movementid AND sm.farmid = p_farmid;
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false, 'eligible', false,
            'blockers', jsonb_build_array(jsonb_build_object('code', 'NotFound', 'message', 'Stock movement not found for this company.')));
    END IF;
    v_stock := m.stock;

    IF m.referencetype = 'Adjustment' THEN
        SELECT * INTO a FROM genericstockadjustments x WHERE x.genericstockadjustmentid = m.referenceid AND x.farmid = p_farmid;
    END IF;

    IF m.reversesmovementid IS NOT NULL THEN
        v_block := v_block || jsonb_build_object('code', 'IsReversal', 'message',
            'This movement is itself a reversal. It cannot be reversed again; record a new movement if needed.');
    ELSIF a.genericstockadjustmentid IS NULL THEN
        v_block := v_block || jsonb_build_object('code', 'NotManual', 'message',
            CASE WHEN m.movementtype = 'OpeningStock'
                 THEN 'This opening stock was entered when the item was created. To correct it, use Remove inventory > Incorrect opening inventory and choose this opening stock.'
                 ELSE 'Only manual movements are reversed here. This one belongs to ' ||
                      COALESCE(public.fngenericcost_label(m.movementtype, m.referencetype, m.referenceid, m.reason), 'another record') ||
                      ': reverse that record instead.' END);
    ELSIF EXISTS (SELECT 1 FROM genericstockmovements r WHERE r.reversesmovementid = m.genericstockmovementid) THEN
        v_block := v_block || jsonb_build_object('code', 'AlreadyReversed', 'message', 'This movement has already been reversed.');
    ELSIF EXISTS (SELECT 1 FROM genericproductbatchwriteoffs w WHERE w.genericstockadjustmentid = a.genericstockadjustmentid AND w.farmid = p_farmid) THEN
        v_block := v_block || jsonb_build_object('code', 'BatchWriteOff', 'message',
            'This removal was a batch write-off. It is managed from the item''s batches, not reversed here.');
    ELSIF m.quantity > 0 THEN
        -- 706: every layer the movement made (one per batch / item for tracked stock)
        SELECT MIN(x.genericcostlayerid), SUM(x.originalquantity), SUM(x.remainingquantity)
        INTO   l.genericcostlayerid, l.originalquantity, l.remainingquantity
        FROM   genericcostlayers x WHERE x.sourcemovementid = m.genericstockmovementid AND x.splitfromlayerid IS NULL;
        IF l.genericcostlayerid IS NULL THEN
            v_block := v_block || jsonb_build_object('code', 'NoSource', 'message',
                'This older movement has no recorded stock layer, so it cannot be removed exactly. Record a Remove inventory movement instead.');
        ELSE
            v_used := l.originalquantity - l.remainingquantity;
            SELECT COALESCE(jsonb_agg(jsonb_build_object('category', u.category, 'label', u.label, 'movementId', u.movementid,
                                                         'date', u.movementdate, 'referenceType', u.referencetype, 'referenceId', u.referenceid,
                                                         'quantity', u.quantity) ORDER BY u.movementdate), '[]'::jsonb)
            INTO   v_deps
            FROM   genericcostlayers x2
            CROSS  JOIN LATERAL public.fngenericcost_layeruses(x2.genericcostlayerid) u
            WHERE  x2.sourcemovementid = m.genericstockmovementid AND x2.splitfromlayerid IS NULL AND u.quantity > 0.0000005;
            IF v_used > 0.0005 THEN
                v_block := v_block || jsonb_build_object('code', 'Consumed', 'message',
                    format('This inventory movement cannot currently be fully reversed because %s of its %s %s have been consumed by later transactions (%s). Reverse or correct those first.',
                           trim(to_char(v_used, 'FM999999990.###')), trim(to_char(l.originalquantity, 'FM999999990.###')), m.unit,
                           (SELECT string_agg(DISTINCT d->>'label', ', ') FROM jsonb_array_elements(v_deps) d)));
            END IF;
            IF l.remainingquantity > v_stock + 0.0005 THEN
                v_block := v_block || jsonb_build_object('code', 'StockShort', 'message',
                    format('Only %s %s in stock now; reversing would take %s.', trim(to_char(v_stock, 'FM999999990.###')), m.unit,
                           trim(to_char(l.remainingquantity, 'FM999999990.###'))));
            END IF;
        END IF;
    ELSIF m.quantity < 0 THEN
        SELECT COUNT(*) INTO v_n FROM genericcostallocations x WHERE x.consumermovementid = m.genericstockmovementid;
        IF v_n = 0 THEN
            v_block := v_block || jsonb_build_object('code', 'NoSource', 'message',
                'This older movement has no record of which stock it took, so it cannot be put back exactly. Record an Add inventory movement with the right cost instead.');
        ELSIF EXISTS (SELECT 1 FROM genericcostallocations x
                      WHERE x.consumermovementid = m.genericstockmovementid AND x.kind IN ('Draw', 'Provisional')
                        AND public.fngenericcost_allocopen(x.genericcostallocationid) < x.quantity - 0.0000005) THEN
            v_block := v_block || jsonb_build_object('code', 'PartlyRestored', 'message',
                'Part of this removal was already put back by another movement. It cannot be reversed again.');
        END IF;
        -- 565: a cost recognition adjustment changed one of the drawn layers
        -- after this movement; restoring would bring back an outdated status.
        SELECT string_agg(DISTINCT ad.reference, ', ') INTO v_refs
        FROM   genericcostallocations x
        JOIN   genericcostrecognitionadjustmentlines al ON al.genericcostlayerid = x.genericcostlayerid
        JOIN   genericcostrecognitionadjustments ad ON ad.genericcostrecognitionadjustmentid = al.adjustmentid
        WHERE  x.consumermovementid = m.genericstockmovementid AND ad.status = 'Posted' AND ad.createdat > m.createdat;
        IF v_refs IS NOT NULL THEN
            v_block := v_block || jsonb_build_object('code', 'RecognitionChanged', 'message',
                format('The cost recognition of the stock this movement removed was changed later (%s). Reverse that recognition adjustment first, then this movement.', v_refs));
        END IF;
    ELSE
        v_block := v_block || jsonb_build_object('code', 'Zero', 'message', 'This movement moved no stock.');
    END IF;

    RETURN jsonb_build_object(
        'found', true, 'eligible', jsonb_array_length(v_block) = 0,
        'movementId', m.genericstockmovementid, 'adjustmentId', a.genericstockadjustmentid,
        'reference', CASE WHEN a.genericstockadjustmentid IS NOT NULL THEN public.fngenericstockadj_reference(a.genericstockadjustmentid) END,
        'productId', m.genericproductid, 'productName', m.productname, 'unit', m.unit,
        'movementType', m.movementtype, 'operation', a.operation, 'reasonCode', a.reasoncode,
        'reasonLabel', public.fngenericstockadj_reasonlabel(a.reasoncode), 'reason', m.reason,
        'quantity', m.quantity, 'movementDate', m.movementdate,
        'currentStock', v_stock, 'quantityChange', -m.quantity, 'resultingStock', v_stock - m.quantity,
        'blockers', v_block, 'dependencies', v_deps);
END $function$;

-- ─── transfers by batch / item ─
CREATE OR REPLACE FUNCTION public.spgenericstocktransfer_post(p_farmid text, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_prod    integer := NULLIF(p_input->>'productId', '')::integer;
    v_fk      text    := NULLIF(btrim(p_input->'from'->>'kind'), '');
    v_fp      integer := NULLIF(p_input->'from'->>'projectId', '')::integer;
    v_tk      text    := NULLIF(btrim(p_input->'to'->>'kind'), '');
    v_tp      integer := NULLIF(p_input->'to'->>'projectId', '')::integer;
    v_qty     numeric := NULLIF(p_input->>'quantity', '')::numeric;
    v_why     text    := NULLIF(btrim(p_input->>'reason'), '');
    v_notes   text    := NULLIF(btrim(p_input->>'notes'), '');
    v_dateraw text    := NULLIF(btrim(p_input->>'date'), '');
    v_layers  jsonb   := p_input->'sourceLayers';
    v_moveexp boolean := COALESCE((p_input->>'moveExpensedCost')::boolean, false);
    v_key     text    := NULLIF(btrim(p_input->>'requestKey'), '');
    v_expfp   text    := NULLIF(btrim(p_input->>'expectedFingerprint'), '');
    pr        record;
    v_date    timestamp;
    v_id      integer;
    v_mid     integer;
    v_pick    record;
    l         genericcostlayers%ROWTYPE;
    v_cost    numeric;
    v_def     numeric;
    v_odt     numeric;
    v_newid   integer;
    v_whole   boolean;
    v_tot     numeric := 0;
    v_totdef  numeric := 0;
    v_totexp  numeric := 0;
    v_res     jsonb;
    v_status  text;
    v_cat     integer;
    v_ex      genericstocktransfers%ROWTYPE;
BEGIN
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT * INTO v_ex FROM genericstocktransfers WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN
            RETURN public.fngenericstocktransfer_detail(p_farmid, v_ex.genericstocktransferid)
                   || jsonb_build_object('duplicate', true, 'preview', false);
        END IF;
    END IF;

    IF NOT public.fngenericproject_enabled(p_farmid) THEN
        RAISE EXCEPTION 'Projects & Contracts is switched off for this company, so stock has no project to move between.' USING ERRCODE = 'P0001';
    END IF;
    IF v_prod IS NULL THEN RAISE EXCEPTION 'Choose an item.' USING ERRCODE = 'P0001'; END IF;
    SELECT p.genericproductid, p.productname, COALESCE(p.currentstock, 0) AS stock, p.trackinventory,
           COALESCE(p.isdeleted, false) AS isdeleted, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   pr FROM genericproducts p WHERE p.genericproductid = v_prod AND p.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR pr.isdeleted THEN RAISE EXCEPTION 'Item not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF pr.trackinventory = FALSE THEN RAISE EXCEPTION '% does not track stock.', pr.productname USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || p_farmid || ':' || v_prod));

    IF v_fk IS NULL OR v_fk NOT IN ('General', 'Project', 'Unassigned') THEN
        RAISE EXCEPTION 'Choose where the stock comes from: General, Unassigned or a project.' USING ERRCODE = 'P0001';
    END IF;
    IF v_tk IS NULL OR v_tk NOT IN ('General', 'Project') THEN
        RAISE EXCEPTION 'Choose where the stock goes: General company inventory or a project.' USING ERRCODE = 'P0001';
    END IF;
    IF v_fk = 'Project' THEN
        IF v_fp IS NULL THEN RAISE EXCEPTION 'Choose the project the stock comes from.' USING ERRCODE = 'P0001'; END IF;
        PERFORM public.fngenericproject_require(p_farmid, v_fp);
    ELSE v_fp := NULL; END IF;
    IF v_tk = 'Project' THEN
        IF v_tp IS NULL THEN RAISE EXCEPTION 'Choose the project the stock goes to.' USING ERRCODE = 'P0001'; END IF;
        SELECT status INTO v_status FROM public.fngenericproject_require(p_farmid, v_tp);
        IF v_status IN ('Completed', 'Cancelled', 'Closed') THEN
            RAISE EXCEPTION '% is %: stock cannot be transferred into it.',
                public.fngenericscope_label(p_farmid, 'Project', v_tp), lower(v_status) USING ERRCODE = 'P0001';
        END IF;
    ELSE v_tp := NULL; END IF;
    IF v_fk = v_tk AND v_fp IS NOT DISTINCT FROM v_tp THEN
        RAISE EXCEPTION 'The stock already belongs to %. Choose a different destination.',
            public.fngenericscope_label(p_farmid, v_tk, v_tp) USING ERRCODE = 'P0001';
    END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity greater than zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_why IS NULL OR length(v_why) < 3 THEN RAISE EXCEPTION 'Give a reason for the transfer.' USING ERRCODE = 'P0001'; END IF;
    IF v_dateraw IS NOT NULL AND v_dateraw::date > (now() at time zone 'utc')::date + 1 THEN
        RAISE EXCEPTION 'A transfer cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    v_date := CASE WHEN v_dateraw IS NULL OR v_dateraw::date >= (now() at time zone 'utc')::date
                   THEN (now() at time zone 'utc') ELSE v_dateraw::date::timestamp END;
    -- 706: chosen batches / items become the layers moved
    v_layers := COALESCE(public.fngenericstocktransfer_trackedlayers(p_farmid, v_prod, v_fk, v_fp, v_qty, p_input->'tracking', v_date), v_layers);

    BEGIN
        INSERT INTO genericstocktransfers (farmid, genericproductid, fromscopekind, fromprojectid, toscopekind, toprojectid, quantity,
                                           moveexpensedcost, method, transferdate, reason, notes, requestkey, createdby)
        VALUES (p_farmid, v_prod, v_fk, v_fp, v_tk, v_tp, v_qty, v_moveexp,
                CASE WHEN jsonb_typeof(v_layers) = 'array' AND jsonb_array_length(v_layers) > 0 THEN 'Chosen'
                     ELSE public.fngenericcost_method(p_farmid, v_prod) END,
                v_date, v_why, v_notes, CASE WHEN p_preview THEN NULL ELSE v_key END, p_by)
        RETURNING genericstocktransferid INTO v_id;

        -- the movement: zero quantity, the company total does not change
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, notes, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_prod, v_date, 'ProjectTransfer', 0, NULL, 0, 'StockTransfer', v_id,
                left('Transfer ' || public.fngenericscope_label(p_farmid, v_fk, v_fp) || ' -> '
                     || public.fngenericscope_label(p_farmid, v_tk, v_tp) || ': ' || v_why, 400),
                v_notes, p_by, p_by, (now() at time zone 'utc'))
        RETURNING genericstockmovementid INTO v_mid;
        UPDATE genericstocktransfers SET movementid = v_mid WHERE genericstocktransferid = v_id;

        FOR v_pick IN SELECT * FROM public.fngenericstocktransfer_pick(p_farmid, v_prod, v_fk, v_fp, v_qty, v_date, v_layers) LOOP
            SELECT * INTO l FROM genericcostlayers WHERE genericcostlayerid = v_pick.layerid FOR UPDATE;
            v_whole := v_pick.take >= l.originalquantity - 0.0000005;
            v_cost  := CASE WHEN v_pick.take >= l.remainingquantity - 0.0000005 THEN l.remainingcost ELSE ROUND(v_pick.take * l.unitcost, 2) END;
            v_def   := public.fngenericcost_deferredshare(l, v_pick.take);

            IF v_whole THEN
                -- nothing taken from this layer yet and all of it moves: it changes owner
                UPDATE genericcostlayers SET scopekind = v_tk, genericprojectid = v_tp, scopesource = 'Transfer', transferid = v_id
                WHERE genericcostlayerid = l.genericcostlayerid;
                v_newid := l.genericcostlayerid;
            ELSE
                v_odt := CASE WHEN l.originaldeferredtotalcost IS NULL THEN NULL
                              ELSE ROUND(l.originaldeferredtotalcost * v_pick.take / l.originalquantity, 2) END;
                UPDATE genericcostlayers
                SET    originalquantity      = originalquantity - v_pick.take,
                       remainingquantity     = CASE WHEN v_pick.take >= remainingquantity - 0.0000005 THEN 0 ELSE remainingquantity - v_pick.take END,
                       totalcost             = totalcost - v_cost,
                       remainingcost         = CASE WHEN v_pick.take >= remainingquantity - 0.0000005 THEN 0 ELSE remainingcost - v_cost END,
                       deferredtotalcost     = deferredtotalcost - v_def,
                       deferredremainingcost = CASE WHEN v_pick.take >= remainingquantity - 0.0000005 THEN 0 ELSE deferredremainingcost - v_def END,
                       originaldeferredtotalcost = CASE WHEN v_odt IS NULL THEN originaldeferredtotalcost ELSE originaldeferredtotalcost - v_odt END
                WHERE  genericcostlayerid = l.genericcostlayerid;
                INSERT INTO genericcostlayers (farmid, genericproductid, sourcemovementid, sourcetype, referencetype, referenceid, purchaseid,
                                               supplierid, acquisitiondate, originalquantity, remainingquantity, unitcost, totalcost,
                                               remainingcost, costbasis, recognitionpolicy, deferredtotalcost, deferredremainingcost,
                                               isbackfilled, recognitionstamped, originaldeferredtotalcost, currentrecognitionpolicy,
                                               lastrecognitionadjustmentid, costsource, needsvaluation, recognitionstatus,
                                               scopekind, genericprojectid, originalscopekind, originalprojectid, scopesource,
                                               splitfromlayerid, transferid)
                VALUES (l.farmid, l.genericproductid, v_mid, l.sourcetype, l.referencetype, l.referenceid, l.purchaseid,
                        l.supplierid, l.acquisitiondate, v_pick.take, v_pick.take, l.unitcost, v_cost,
                        v_cost, l.costbasis, l.recognitionpolicy, v_def, v_def,
                        l.isbackfilled, l.recognitionstamped, v_odt, l.currentrecognitionpolicy,
                        l.lastrecognitionadjustmentid, l.costsource, l.needsvaluation, l.recognitionstatus,
                        v_tk, v_tp, v_tk, v_tp, 'Transfer', l.genericcostlayerid, v_id)
                RETURNING genericcostlayerid INTO v_newid;
                -- the scope trigger fills a NULL original project from the current one
                UPDATE genericcostlayers SET originalprojectid = v_tp WHERE genericcostlayerid = v_newid;
            END IF;

            INSERT INTO genericstocktransferlines (genericstocktransferid, farmid, sourcelayerid, newlayerid, wholelayer, quantity, unitcost,
                                                   cost, deferredcost, expensedcost, acquisitiondate, source)
            VALUES (v_id, p_farmid, l.genericcostlayerid, v_newid, v_whole, v_pick.take, l.unitcost, v_cost, v_def,
                    GREATEST(v_cost - v_def, 0), l.acquisitiondate,
                    public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL));
            v_tot := v_tot + v_cost; v_totdef := v_totdef + v_def; v_totexp := v_totexp + GREATEST(v_cost - v_def, 0);
        END LOOP;

        UPDATE genericstocktransfers SET acquisitionvalue = v_tot, deferredvalue = v_totdef, expensedvalue = v_totexp,
                                         moveexpensedcost = v_moveexp AND v_totexp > 0
        WHERE genericstocktransferid = v_id;
        UPDATE genericstockmovements SET totalcostvalue = 0 WHERE genericstockmovementid = v_mid;

        -- optional: the already-expensed part follows the stock (non-cash, nets to 0)
        IF v_moveexp AND v_totexp > 0 THEN
            v_cat := public.spgenericexpensecategory_ensurenamed(p_farmid, 'Project Cost Reallocations',
                     'Automatic: cost already expensed, moved between projects with transferred stock. Nets to zero for the company.');
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                         genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                         sourcetype, sourceid, amountpaid, costscopekey)
            SELECT p_farmid, v_date, v_cat,
                   left(x.label || ': ' || pr.productname || ' (' || public.fngenericstocktransfer_reference(v_id) || ')', 500),
                   x.amt, 'NonCash', NULL, 'Approved',
                   'Non-cash: cost of transferred stock that was already expensed, moved with the stock. The company total does not change.',
                   COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
                   'GenericStockTransferCost', v_id, x.amt, x.k
            FROM (VALUES ('Expensed stock cost moved to ' || public.fngenericscope_label(p_farmid, v_tk, v_tp), -v_totexp,
                          public.fngenericscope_key(v_fk, v_fp)),
                         ('Expensed stock cost moved from ' || public.fngenericscope_label(p_farmid, v_fk, v_fp), v_totexp,
                          public.fngenericscope_key(v_tk, v_tp))) x(label, amt, k);
        END IF;

        v_res := public.fngenericstocktransfer_detail(p_farmid, v_id);
        IF p_preview THEN
            RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW';
        END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'transferId', NULL, 'reference', NULL, 'movementId', NULL,
                                           'fromAvailable', public.fngenericstock_scopeqty(p_farmid, v_prod, v_fk, v_fp));
    END;

    IF v_expfp IS NOT NULL AND v_expfp IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The stock or its costs changed since the preview. Review the new impact and transfer again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $function$;

-- ─── a reversed-out item is 'Reversed' ─
CREATE OR REPLACE FUNCTION public.fngenericinventory_recordtracking(p_m genericstockmovements)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_r     record;
    v_reason text;
    v_disp  text;
BEGIN
    INSERT INTO genericstockmovementtracking (farmid, genericstockmovementid, genericproductid, genericbatchid, genericunitid,
                                              genericcostlayerid, kind, quantity, cost)
    SELECT p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, l.genericbatchid, l.genericunitid,
           l.genericcostlayerid, 'In', l.originalquantity, l.totalcost
    FROM genericcostlayers l WHERE l.sourcemovementid = p_m.genericstockmovementid AND l.splitfromlayerid IS NULL
    UNION ALL
    SELECT p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, l.genericbatchid, l.genericunitid,
           l.genericcostlayerid, 'Restore', r.quantity, r.cost
    FROM genericcostrestorations r JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
    WHERE r.restoringmovementid = p_m.genericstockmovementid
    UNION ALL
    SELECT p_m.farmid, p_m.genericstockmovementid, p_m.genericproductid, l.genericbatchid, l.genericunitid,
           l.genericcostlayerid, a.kind, -a.quantity, a.cost
    FROM genericcostallocations a JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
    WHERE a.consumermovementid = p_m.genericstockmovementid AND a.kind IN ('Draw', 'Retire');

    -- batch caches
    UPDATE genericinventorybatches b
    SET    qtyonhand = COALESCE((SELECT SUM(l.remainingquantity) FROM genericcostlayers l WHERE l.genericbatchid = b.genericinventorybatchid), 0),
           updatedat = (now() AT TIME ZONE 'utc')
    WHERE  b.genericinventorybatchid IN (SELECT t.genericbatchid FROM genericstockmovementtracking t
                                         WHERE t.genericstockmovementid = p_m.genericstockmovementid AND t.genericbatchid IS NOT NULL);

    -- unit states
    IF p_m.referencetype = 'Adjustment' THEN
        SELECT a.reasoncode INTO v_reason FROM genericstockadjustments a
        WHERE a.genericstockadjustmentid = p_m.referenceid AND a.farmid = p_m.farmid;
    END IF;
    v_disp := CASE
        WHEN p_m.reversesmovementid IS NOT NULL THEN 'Reversed'   -- 706
        WHEN p_m.movementtype = 'SaleOut'            THEN 'Sold'
        WHEN p_m.movementtype = 'InternalUseOut'     THEN 'Consumed'
        WHEN p_m.movementtype = 'PurchaseReversal'   THEN 'Reversed'
        WHEN p_m.movementtype = 'SupplierReturnOut'  THEN 'ReturnedToSupplier'
        WHEN p_m.movementtype IN ('AdjustmentOut', 'DamageOut', 'ExpiredOut') THEN
             CASE v_reason WHEN 'Damaged' THEN 'Damaged' WHEN 'Missing' THEN 'Lost' WHEN 'Theft' THEN 'Lost'
                           WHEN 'Expired' THEN 'Expired' ELSE 'Removed' END
        ELSE 'Removed' END;

    FOR v_r IN
        SELECT t.genericunitid AS uid, SUM(t.quantity) AS q
        FROM genericstockmovementtracking t
        WHERE t.genericstockmovementid = p_m.genericstockmovementid AND t.genericunitid IS NOT NULL
        GROUP BY t.genericunitid
    LOOP
        IF v_r.q > 0 THEN
            UPDATE genericinventoryunits u
            SET ownership = 'Owned', physical = 'InStock', disposition = 'None',
                -- stock coming back keeps an Unavailable flag only if a return said so (set by the writer)
                availability = CASE WHEN u.availability = 'Unavailable' AND p_m.movementtype = 'ReturnIn' THEN u.availability
                                    WHEN u.availability = 'Reserved' THEN u.availability ELSE 'Available' END,
                unavailablereason = CASE WHEN u.availability = 'Unavailable' AND p_m.movementtype = 'ReturnIn' THEN u.unavailablereason END,
                acquisitioncount = u.acquisitioncount + CASE WHEN p_m.movementtype IN ('PurchaseIn', 'OpeningStock', 'AdjustmentIn', 'Production')
                                                               AND p_m.reversesmovementid IS NULL AND p_m.restoresmovementid IS NULL
                                                              THEN 1 ELSE 0 END,
                currentlayerid = (SELECT l.genericcostlayerid FROM genericcostlayers l
                                  WHERE l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0
                                  ORDER BY l.genericcostlayerid DESC LIMIT 1),
                lastmovementid = p_m.genericstockmovementid, updatedat = (now() AT TIME ZONE 'utc')
            WHERE u.genericinventoryunitid = v_r.uid;
        ELSIF v_r.q < 0 THEN
            IF p_m.movementtype = 'TransferOut' AND p_m.referencetype = 'VehicleLoading' THEN
                -- loaded on a vehicle: still the company's, not on the shelf
                UPDATE genericinventoryunits u
                SET physical = 'Loaded', lastmovementid = p_m.genericstockmovementid, updatedat = (now() AT TIME ZONE 'utc')
                WHERE u.genericinventoryunitid = v_r.uid;
            ELSE
                UPDATE genericinventoryunits u
                SET ownership = 'NotOwned', physical = 'Gone', disposition = v_disp,
                    availability = 'Available', unavailablereason = NULL,
                    lastmovementid = p_m.genericstockmovementid, updatedat = (now() AT TIME ZONE 'utc')
                WHERE u.genericinventoryunitid = v_r.uid
                  AND NOT EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericunitid = u.genericinventoryunitid AND l.remainingquantity > 0);
            END IF;
        END IF;
    END LOOP;
END $function$;
