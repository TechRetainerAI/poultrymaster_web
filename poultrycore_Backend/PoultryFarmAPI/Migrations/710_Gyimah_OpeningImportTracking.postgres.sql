-- 710 (Gyimah): Advanced inventory tracking, stage 7 -- bulk opening inventory import.
--
-- spgenericinventory_openingimport(farm, rows, by, preview): one call posts opening inventory for
-- many items, batches and individual items from a spreadsheet. All or nothing: every item is
-- checked; if any item fails, nothing is kept and the answer lists each failure by row.
-- A row: {"row":2, "productId"|"sku"|"product", "quantity", "unitCost", "costSource",
--         "lotNumber", "manufacturer", "mfgDate", "expiryDate",       -- batch items
--         "identifier", "identifiers":{...}, "condition", "cost",      -- individually tracked items
--         "date", "recognitionStatus"}
-- Rows of one item become one Opening inventory movement (Stock Movements), so costs, layers,
-- deferred amounts and reversals work exactly as for an opening entered by hand. Stock goes to
-- General company inventory.

CREATE OR REPLACE FUNCTION public.spgenericinventory_openingimport(p_farmid text, p_rows jsonb, p_by text, p_preview boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_rows    jsonb := '[]'::jsonb;
    v_errors  jsonb := '[]'::jsonb;
    v_done    jsonb := '[]'::jsonb;
    v_r       record;
    v_g       record;
    v_pid     integer;
    v_method  text;
    v_input   jsonb;
    v_res     jsonb;
    v_qty     numeric;
    v_value   numeric := 0;
BEGIN
    IF jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
        RAISE EXCEPTION 'The file has no rows.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_array_length(p_rows) > 20000 THEN
        RAISE EXCEPTION 'At most 20,000 rows can be imported at once.' USING ERRCODE = 'P0001';
    END IF;

    -- 1. find each row's item
    FOR v_r IN SELECT x, ord FROM jsonb_array_elements(p_rows) WITH ORDINALITY AS t(x, ord) LOOP
        v_pid := NULLIF(v_r.x->>'productId', '')::integer;
        IF v_pid IS NULL AND NULLIF(btrim(v_r.x->>'sku'), '') IS NOT NULL THEN
            SELECT genericproductid INTO v_pid FROM genericproducts
            WHERE farmid = p_farmid AND COALESCE(isdeleted, false) = false AND lower(btrim(sku)) = lower(btrim(v_r.x->>'sku'))
            ORDER BY genericproductid LIMIT 1;
        END IF;
        IF v_pid IS NULL AND NULLIF(btrim(v_r.x->>'product'), '') IS NOT NULL THEN
            SELECT genericproductid INTO v_pid FROM genericproducts
            WHERE farmid = p_farmid AND COALESCE(isdeleted, false) = false AND lower(btrim(productname)) = lower(btrim(v_r.x->>'product'))
            ORDER BY genericproductid LIMIT 1;
        END IF;
        IF v_pid IS NULL OR NOT EXISTS (SELECT 1 FROM genericproducts WHERE genericproductid = v_pid AND farmid = p_farmid) THEN
            v_errors := v_errors || jsonb_build_object('row', COALESCE((v_r.x->>'row')::int, v_r.ord::int),
                'message', format('No item called "%s" was found.', COALESCE(v_r.x->>'product', v_r.x->>'sku', v_r.x->>'productId', '(blank)')));
            CONTINUE;
        END IF;
        v_rows := v_rows || (v_r.x || jsonb_build_object('_pid', v_pid, '_row', COALESCE((v_r.x->>'row')::int, v_r.ord::int)));
    END LOOP;

    BEGIN
        -- 2. one opening movement per item (and date)
        FOR v_g IN
            SELECT (x->>'_pid')::int AS pid, NULLIF(x->>'date', '') AS d, jsonb_agg(x ORDER BY (x->>'_row')::int) AS rows,
                   MIN((x->>'_row')::int) AS firstrow, string_agg(x->>'_row', ', ' ORDER BY (x->>'_row')::int) AS rowlist
            FROM jsonb_array_elements(v_rows) x GROUP BY 1, 2 ORDER BY 4
        LOOP
            BEGIN
                v_method := public.fngenericinventory_method(p_farmid, v_g.pid);
                IF v_method = 'Serial' THEN
                    v_qty := jsonb_array_length(v_g.rows);
                    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_g.rows) x
                               WHERE COALESCE(NULLIF(x->>'quantity', '')::numeric, 1) <> 1) THEN
                        RAISE EXCEPTION 'An individually tracked item is one per row (quantity 1).';
                    END IF;
                ELSE
                    SELECT SUM(NULLIF(x->>'quantity', '')::numeric) INTO v_qty FROM jsonb_array_elements(v_g.rows) x;
                END IF;
                v_input := jsonb_build_object(
                    'productId', v_g.pid, 'operation', 'Opening', 'quantity', v_qty, 'date', v_g.d,
                    'scope', jsonb_build_object('kind', 'General'),
                    'costSource', COALESCE(NULLIF(v_g.rows->0->>'costSource', ''), 'Actual'),
                    'recognitionStatus', COALESCE(NULLIF(v_g.rows->0->>'recognitionStatus', ''), 'NotRecognized'),
                    'notes', 'Opening inventory import');
                IF v_method = 'Quantity' THEN
                    -- one cost for a plain item: the quantity-weighted average of its rows
                    v_input := v_input || jsonb_build_object('unitCost',
                        (SELECT ROUND(SUM(NULLIF(x->>'quantity', '')::numeric * COALESCE(NULLIF(x->>'unitCost', '')::numeric, 0)) / NULLIF(v_qty, 0), 6)
                         FROM jsonb_array_elements(v_g.rows) x));
                ELSIF v_method = 'Batch' THEN
                    v_input := v_input || jsonb_build_object('tracking',
                        (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                                    'lotNumber', NULLIF(btrim(x->>'lotNumber'), ''), 'manufacturer', NULLIF(btrim(x->>'manufacturer'), ''),
                                    'mfgDate', NULLIF(x->>'mfgDate', ''), 'expiryDate', NULLIF(x->>'expiryDate', ''),
                                    'quantity', NULLIF(x->>'quantity', '')::numeric, 'unitCost', NULLIF(x->>'unitCost', '')::numeric)))
                         FROM jsonb_array_elements(v_g.rows) x));
                ELSE
                    v_input := v_input || jsonb_build_object('tracking',
                        (SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                                    'identifier', NULLIF(btrim(x->>'identifier'), ''), 'identifiers', x->'identifiers',
                                    'condition', NULLIF(btrim(x->>'condition'), ''), 'notes', NULLIF(btrim(x->>'notes'), ''),
                                    'cost', COALESCE(NULLIF(x->>'cost', ''), NULLIF(x->>'unitCost', ''))::numeric)))
                         FROM jsonb_array_elements(v_g.rows) x));
                END IF;
                v_res := public.spgenericstockmove_post(p_farmid, v_input, p_by, false);
                v_value := v_value + COALESCE((v_res->>'acquisitionValue')::numeric, 0);
                v_done := v_done || jsonb_build_object('productId', v_g.pid,
                    'productName', (SELECT productname FROM genericproducts WHERE genericproductid = v_g.pid),
                    'method', v_method, 'quantity', v_qty, 'rows', jsonb_array_length(v_g.rows),
                    'value', COALESCE((v_res->>'acquisitionValue')::numeric, 0), 'reference', v_res->>'reference');
            EXCEPTION WHEN SQLSTATE 'GPRVW' THEN RAISE;
                      WHEN others THEN
                v_errors := v_errors || jsonb_build_object('row', v_g.firstrow, 'rows', v_g.rowlist,
                    'productId', v_g.pid, 'productName', (SELECT productname FROM genericproducts WHERE genericproductid = v_g.pid),
                    'message', regexp_replace(SQLERRM, '^[A-Za-z]+: ', ''));
            END;
        END LOOP;
        IF p_preview OR jsonb_array_length(v_errors) > 0 THEN
            RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW';
        END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN jsonb_build_object('preview', true, 'ok', jsonb_array_length(v_errors) = 0, 'errors', v_errors,
                                  'items', v_done, 'value', v_value, 'posted', false);
    END;
    RETURN jsonb_build_object('preview', false, 'ok', true, 'errors', '[]'::jsonb, 'items', v_done, 'value', v_value, 'posted', true);
END $$;
