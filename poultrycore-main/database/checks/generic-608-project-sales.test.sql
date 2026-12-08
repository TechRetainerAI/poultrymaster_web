-- =============================================================================
-- Checks for 608_Enock_GenericProjectSales -- a sale line sells its own
-- project's stock and its cost of goods sold lands in that project.
-- Self-contained: own transaction, ROLLS BACK.
--
--  1 the spec example: one sale, three lines (laptops C1 3 @5,000, laptops
--    C2 2 @5,500, maize C1 100 @60): stock leaves each line's project; cost
--    rows P:C1 13,500 / P:C2 7,000; project P&L C1 21,000 - 13,500,
--    C2 11,000 - 7,000; company totals 32,000 / 20,500
--  2 a header discount (3,200) is spread by line amount: C1 18,900, C2 9,900
--  3 two lines of 4 against a project holding 6 are refused together
--  4 a General line never takes project stock; it does take Unassigned
--  5 a stock line split between projects is refused; a service line may split
--  6 reversing the sale puts each line's stock back in its project and the
--    cost rows go
--  7 Financial Activity / labels: each cost row carries its own project
-- =============================================================================
BEGIN;

CREATE FUNCTION pg_temp.c608_prod(p_farm text, p_name text, p_cost numeric, p_opening numeric DEFAULT 0)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericproduct_insert(p_farmid => p_farm, p_productname => p_name, p_costprice => p_cost, p_sellingprice => 5000,
                                    p_openingstock => p_opening, p_createdby => '608-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = 'DEFERRED' WHERE genericproductid = v_id;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c608_buy(p_farm text, p_sup integer, p_prod integer, p_qty numeric, p_cost numeric, p_project integer)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericpurchase_insert(p_farm, (now() AT TIME ZONE 'utc') - interval '1 day', p_sup, NULL, 0, 0, 0, 'Credit',
                                     NULL, NULL, NULL, NULL, '608 check', '608-check',
                                     jsonb_build_array(jsonb_build_object('genericproductid', p_prod, 'description', '608 item',
                                                                          'quantity', p_qty, 'unitcost', p_cost, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(v_id, p_farm, '608-check');
    IF p_project IS NOT NULL THEN
        PERFORM spgenericproject_attach(p_farm, 'Purchase', v_id, jsonb_build_object('projectId', p_project), '608-check');
    END IF;
    RETURN v_id;
END $$;

-- p_lines: [{"p": productId | "s": serviceId, "q": qty, "u": price, "proj": [splits] | null}]
CREATE FUNCTION pg_temp.c608_sale(p_farm text, p_cust integer, p_lines jsonb, p_hdisc numeric DEFAULT 0, p_approve boolean DEFAULT true)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    v_id := spgenericsale_insert(p_farm, (now() AT TIME ZONE 'utc'), p_cust, NULL, 'CreditSale', NULL, NULL, p_hdisc, 0, 0,
                                 NULL, NULL, NULL, '608 check', '608-check',
                                 (SELECT jsonb_agg(jsonb_build_object(
                                      'itemtype', CASE WHEN x ? 's' THEN 'Service' ELSE 'Product' END,
                                      'genericproductid', (x->>'p')::int, 'genericserviceid', (x->>'s')::int,
                                      'description', '608 line', 'quantity', (x->>'q')::numeric, 'unitprice', (x->>'u')::numeric,
                                      'discountamount', 0, 'unitfactor', 1) ORDER BY o)
                                  FROM jsonb_array_elements(p_lines) WITH ORDINALITY t(x, o)),
                                 0);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) x WHERE jsonb_typeof(x->'proj') = 'array') THEN
        PERFORM spgenericproject_attach(p_farm, 'Sale', v_id,
            jsonb_build_object('lines', (SELECT jsonb_agg(COALESCE(x->'proj', 'null'::jsonb) ORDER BY o)
                                         FROM jsonb_array_elements(p_lines) WITH ORDINALITY t(x, o))), '608-check');
    END IF;
    IF p_approve THEN PERFORM spgenericsale_approve(v_id, p_farm, '608-check'); END IF;
    RETURN v_id;
END $$;

CREATE FUNCTION pg_temp.c608_qty(p_farm text, p_prod integer, p_kind text, p_proj integer) RETURNS numeric LANGUAGE sql AS $$
    SELECT public.fngenericstock_scopeqty(p_farm, p_prod, p_kind, p_proj);
$$;

CREATE FUNCTION pg_temp.c608_pnl(p_farm text, p_proj integer, p_section text) RETURNS numeric LANGUAGE sql AS $$
    SELECT COALESCE(SUM(x.amount), 0) FROM fngenericproject_pnl(p_farm, current_date - 30, current_date + 1) x
    WHERE x.projectid = p_proj AND x.section = p_section;
$$;

CREATE FUNCTION pg_temp.c608_fails(p_sql text, p_like text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN false;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT ILIKE p_like THEN RAISE NOTICE '608 unexpected message: %', SQLERRM; RETURN false; END IF;
    RETURN true;
END $$;

DO $$
DECLARE
    f text; sup integer; cust integer; c1 integer; c2 integer; svc integer;
    lap integer; maize integer; phone integer; tab integer; s integer; s2 integer; v numeric; r jsonb;
BEGIN
    SELECT pu.farmid INTO f FROM genericpurchases pu GROUP BY pu.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '608 check supplier', 0) RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername, paymenttermsdays, isactive, isdeleted)
    VALUES (f, '608 check customer', 30, true, false) RETURNING genericcustomerid INTO cust;
    PERFORM spgenericproject_save(f, '{"name": "608 Contract 1", "kind": "Contract"}'::jsonb, '608-check');
    PERFORM spgenericproject_save(f, '{"name": "608 Contract 2", "kind": "Contract"}'::jsonb, '608-check');
    SELECT genericprojectid INTO c1 FROM genericprojects WHERE farmid = f AND name = '608 Contract 1';
    SELECT genericprojectid INTO c2 FROM genericprojects WHERE farmid = f AND name = '608 Contract 2';

    -- ---- 1 the spec example
    lap   := pg_temp.c608_prod(f, '608 Laptop', 3000);
    maize := pg_temp.c608_prod(f, '608 Maize', 45);
    PERFORM pg_temp.c608_buy(f, sup, lap, 6, 3000, c1);
    PERFORM pg_temp.c608_buy(f, sup, lap, 8, 3500, c2);
    PERFORM pg_temp.c608_buy(f, sup, maize, 200, 45, c1);
    s := pg_temp.c608_sale(f, cust, jsonb_build_array(
            jsonb_build_object('p', lap,   'q', 3,   'u', 5000, 'proj', jsonb_build_array(jsonb_build_object('projectId', c1))),
            jsonb_build_object('p', lap,   'q', 2,   'u', 5500, 'proj', jsonb_build_array(jsonb_build_object('projectId', c2))),
            jsonb_build_object('p', maize, 'q', 100, 'u', 60,   'proj', jsonb_build_array(jsonb_build_object('projectId', c1)))));
    IF pg_temp.c608_qty(f, lap, 'Project', c1) <> 3 OR pg_temp.c608_qty(f, lap, 'Project', c2) <> 6
       OR pg_temp.c608_qty(f, maize, 'Project', c1) <> 100 THEN
        RAISE EXCEPTION 'FAIL 1a: stock after the sale C1 laptops % (3), C2 laptops % (6), C1 maize % (100)',
            pg_temp.c608_qty(f, lap, 'Project', c1), pg_temp.c608_qty(f, lap, 'Project', c2), pg_temp.c608_qty(f, maize, 'Project', c1);
    END IF;
    IF (SELECT amount FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND costscopekey = 'P:' || c1 AND NOT isdeleted) <> 13500
       OR (SELECT amount FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND costscopekey = 'P:' || c2 AND NOT isdeleted) <> 7000
       OR (SELECT count(*) FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND NOT isdeleted) <> 2 THEN
        RAISE EXCEPTION 'FAIL 1b: cost of goods sold rows are not 13,500 on C1 and 7,000 on C2';
    END IF;
    IF pg_temp.c608_pnl(f, c1, 'revenue') <> 21000 OR pg_temp.c608_pnl(f, c2, 'revenue') <> 11000
       OR pg_temp.c608_pnl(f, c1, 'direct') <> 13500 OR pg_temp.c608_pnl(f, c2, 'direct') <> 7000 THEN
        RAISE EXCEPTION 'FAIL 1c: project P&L C1 % / % (21,000 / 13,500), C2 % / % (11,000 / 7,000)',
            pg_temp.c608_pnl(f, c1, 'revenue'), pg_temp.c608_pnl(f, c1, 'direct'), pg_temp.c608_pnl(f, c2, 'revenue'), pg_temp.c608_pnl(f, c2, 'direct');
    END IF;
    IF (SELECT totalamount FROM genericsales WHERE genericsaleid = s) <> 32000 THEN
        RAISE EXCEPTION 'FAIL 1d: one sale of 32,000 expected';
    END IF;
    RAISE NOTICE 'ok 1 each line sells its own project''s stock; revenue and cost land per project';

    -- ---- 2 header discount spread by line amount
    s2 := pg_temp.c608_sale(f, cust, jsonb_build_array(
            jsonb_build_object('p', lap,   'q', 1,   'u', 5000, 'proj', jsonb_build_array(jsonb_build_object('projectId', c1))),
            jsonb_build_object('p', lap,   'q', 2,   'u', 5500, 'proj', jsonb_build_array(jsonb_build_object('projectId', c2))),
            jsonb_build_object('p', maize, 'q', 100, 'u', 160,  'proj', jsonb_build_array(jsonb_build_object('projectId', c1)))), 3200);
    SELECT COALESCE(SUM(x.amount), 0) INTO v FROM fngenericproject_pnl(f, current_date - 30, current_date + 1) x
    WHERE x.projectid = c1 AND x.keytype = 'Sale' AND x.keyid = s2;
    IF v <> 18900 OR (SELECT COALESCE(SUM(x.amount), 0) FROM fngenericproject_pnl(f, current_date - 30, current_date + 1) x
                      WHERE x.projectid = c2 AND x.keytype = 'Sale' AND x.keyid = s2) <> 9900 THEN
        RAISE EXCEPTION 'FAIL 2: header discount not spread by line amount (C1 % want 18,900)', v;
    END IF;
    RAISE NOTICE 'ok 2 the header discount follows each line''s amount';

    -- ---- 3 two lines against the same project stock
    phone := pg_temp.c608_prod(f, '608 Phone', 100);
    PERFORM pg_temp.c608_buy(f, sup, phone, 6, 100, c1);
    PERFORM pg_temp.c608_buy(f, sup, phone, 10, 100, c2);
    IF NOT pg_temp.c608_fails(format($q$SELECT pg_temp.c608_sale(%L, %s, '[{"p": %s, "q": 4, "u": 200, "proj": [{"projectId": %s}]}, {"p": %s, "q": 4, "u": 200, "proj": [{"projectId": %s}]}]')$q$,
                                     f, cust, phone, c1, phone, c1), 'ScopeShort:%needs 8 (2 lines)%') THEN
        RAISE EXCEPTION 'FAIL 3: 4 + 4 against 6 was not refused as one request';
    END IF;
    RAISE NOTICE 'ok 3 repeated lines are checked together';

    -- ---- 4 General lines: never project stock, Unassigned history yes
    IF NOT pg_temp.c608_fails(format($q$SELECT pg_temp.c608_sale(%L, %s, '[{"p": %s, "q": 1, "u": 200}]')$q$, f, cust, phone), 'ScopeShort:%') THEN
        RAISE EXCEPTION 'FAIL 4a: a General line took project stock';
    END IF;
    tab := pg_temp.c608_prod(f, '608 Tablet', 50, 5);     -- opening stock in a project company = Unassigned
    s2 := pg_temp.c608_sale(f, cust, jsonb_build_array(jsonb_build_object('p', tab, 'q', 2, 'u', 80)));
    IF pg_temp.c608_qty(f, tab, 'Unassigned', NULL) <> 3
       OR NOT EXISTS (SELECT 1 FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s2 AND costscopekey = 'U' AND NOT isdeleted) THEN
        RAISE EXCEPTION 'FAIL 4b: a General line did not sell Unassigned history (left %)', pg_temp.c608_qty(f, tab, 'Unassigned', NULL);
    END IF;
    RAISE NOTICE 'ok 4 General sells General, then Unassigned, never a project''s stock';

    -- ---- 5 split stock line refused, service split allowed
    IF NOT pg_temp.c608_fails(format($q$SELECT pg_temp.c608_sale(%L, %s, '[{"p": %s, "q": 2, "u": 200, "proj": [{"projectId": %s, "share": 0.5}, {"projectId": %s, "share": 0.5}]}]', 0, false)$q$,
                                     f, cust, phone, c1, c2), 'StockLineSplit:%') THEN
        RAISE EXCEPTION 'FAIL 5a: a stock line was split between projects';
    END IF;
    INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted) VALUES (f, '608 Installation', 100, true, false) RETURNING genericserviceid INTO svc;
    s2 := pg_temp.c608_sale(f, cust, jsonb_build_array(
            jsonb_build_object('s', svc, 'q', 1, 'u', 1000,
                               'proj', jsonb_build_array(jsonb_build_object('projectId', c1, 'share', 0.5), jsonb_build_object('projectId', c2, 'share', 0.5)))));
    IF (SELECT status FROM genericsales WHERE genericsaleid = s2) <> 'Approved' THEN RAISE EXCEPTION 'FAIL 5b: split service sale not approved'; END IF;
    RAISE NOTICE 'ok 5 stock lines have one owner; services may still be shared';

    -- ---- 6 reversal
    r := spgenericsale_reverse(f, s, 'Wrong quantity', NULL, '{}'::jsonb, NULL, NULL, '608-check');
    IF pg_temp.c608_qty(f, lap, 'Project', c1) <> 5 OR pg_temp.c608_qty(f, lap, 'Project', c2) <> 6
       OR pg_temp.c608_qty(f, maize, 'Project', c1) <> 100 THEN   -- sale 2 still holds 100
        RAISE EXCEPTION 'FAIL 6a: reversal did not return each line''s stock to its project (C1 laptops % want 5, C2 % want 6)',
            pg_temp.c608_qty(f, lap, 'Project', c1), pg_temp.c608_qty(f, lap, 'Project', c2);
    END IF;
    IF EXISTS (SELECT 1 FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND NOT isdeleted) THEN
        RAISE EXCEPTION 'FAIL 6b: cost rows of a reversed sale remain';
    END IF;
    RAISE NOTICE 'ok 6 reversal restores each project''s stock and takes its cost back';

    -- ---- 7 labels and Financial Activity follow the row's own project
    s2 := pg_temp.c608_sale(f, cust, jsonb_build_array(
            jsonb_build_object('p', lap, 'q', 1, 'u', 5000, 'proj', jsonb_build_array(jsonb_build_object('projectId', c1))),
            jsonb_build_object('p', lap, 'q', 1, 'u', 5500, 'proj', jsonb_build_array(jsonb_build_object('projectId', c2)))));
    IF spgenericproject_labels(f, 'Expense',
           ARRAY(SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s2 AND costscopekey = 'P:' || c1))::text
       ILIKE '%608 Contract 2%' THEN
        RAISE EXCEPTION 'FAIL 7a: the C1 cost row is labelled with Contract 2';
    END IF;
    SELECT COALESCE(SUM((pr->>'share')::numeric), 0) INTO v
    FROM jsonb_array_elements(spgenericproject_activityshares(f, current_date - 1, current_date + 1)) e,
         jsonb_array_elements(e->'projects') pr
    WHERE e->>'eventKey' = 'StockCost:' || (SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s2 AND costscopekey = 'P:' || c2)
      AND (pr->>'projectId')::int = c2;
    IF v <> 1 THEN RAISE EXCEPTION 'FAIL 7b: Financial Activity does not put the C2 cost event wholly on C2 (share %)', v; END IF;
    RAISE NOTICE 'ok 7 each cost row is labelled and reported with its own project';

    RAISE NOTICE 'generic 608: all checks passed (7 groups)';
END $$;

ROLLBACK;
