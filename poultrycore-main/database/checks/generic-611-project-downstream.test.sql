-- =============================================================================
-- Checks for 611_Enock_GenericProjectDownstream. Self-contained, ROLLS BACK.
--  1 a sale of C1 laptops (3 @5,000, cost 3,000) then 1 returned: Financial
--    Activity shows the return as -5,000 revenue wholly on C1, and the C1 cost
--    event wholly on C1
--  2 the project dashboard: C1 revenue 10,000, direct cost 6,000, profit 4,000,
--    receivable 10,000, stock held 8 x 3,000 = 24,000; General is not charged
-- =============================================================================
BEGIN;

DO $$
DECLARE
    f text; sup integer; cust integer; c1 integer; lap integer; pu integer; s integer; it integer; v numeric; d jsonb; g jsonb; g0 jsonb;
BEGIN
    SELECT p.farmid INTO f FROM genericpurchases p GROUP BY p.farmid ORDER BY count(*) DESC LIMIT 1;
    INSERT INTO genericmodulesettings (farmid, enableprojects) VALUES (f, true)
    ON CONFLICT (farmid) DO UPDATE SET enableprojects = true;
    INSERT INTO genericsuppliers (farmid, suppliername, currentbalance) VALUES (f, '611 check supplier', 0) RETURNING genericsupplierid INTO sup;
    INSERT INTO genericcustomers (farmid, customername, paymenttermsdays, isactive, isdeleted)
    VALUES (f, '611 check customer', 30, true, false) RETURNING genericcustomerid INTO cust;
    PERFORM spgenericproject_save(f, '{"name": "611 Contract 1", "kind": "Contract"}'::jsonb, '611-check');
    SELECT genericprojectid INTO c1 FROM genericprojects WHERE farmid = f AND name = '611 Contract 1';
    g0 := spgenericproject_dashboard(f, NULL, current_date - 1, current_date);

    lap := spgenericproduct_insert(p_farmid => f, p_productname => '611 Laptop', p_costprice => 3000, p_sellingprice => 5000,
                                   p_openingstock => 0, p_createdby => '611-check', p_imageurl => NULL::text);
    UPDATE genericproducts SET costingmethod = 'FIFO', recognitionpolicy = 'DEFERRED' WHERE genericproductid = lap;
    pu := spgenericpurchase_insert(f, (now() AT TIME ZONE 'utc') - interval '1 day', sup, NULL, 0, 0, 0, 'Credit', NULL, NULL, NULL, NULL, '611', '611-check',
            jsonb_build_array(jsonb_build_object('genericproductid', lap, 'description', 'laptop', 'quantity', 10, 'unitcost', 3000, 'unitfactor', 1)));
    PERFORM spgenericpurchase_approve(pu, f, '611-check');
    PERFORM spgenericproject_attach(f, 'Purchase', pu, jsonb_build_object('projectId', c1), '611-check');
    s := spgenericsale_insert(f, (now() AT TIME ZONE 'utc'), cust, NULL, 'CreditSale', NULL, NULL, 0, 0, 0, NULL, NULL, NULL, '611', '611-check',
            jsonb_build_array(jsonb_build_object('itemtype', 'Product', 'genericproductid', lap, 'quantity', 3, 'unitprice', 5000, 'discountamount', 0, 'unitfactor', 1)), 0);
    PERFORM spgenericproject_attach(f, 'Sale', s, jsonb_build_object('projectId', c1), '611-check');
    PERFORM spgenericsale_approve(s, f, '611-check');
    SELECT genericsaleitemid INTO it FROM genericsaleitems WHERE genericsaleid = s;
    PERFORM spgenericsale_return(f, s, jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('saleItemId', it, 'quantity', 1)),
                                                          'handling', 'Credit', 'reason', 'Not needed'), '611-check');

    -- ---- 1 Financial Activity
    SELECT e.revenue INTO v FROM fngenericfa_events(f, current_date - 1, current_date) e
    WHERE e.sourcetype = 'SaleReturn' AND e.sourceid = (SELECT salereturnlineid FROM genericsalereturnlines WHERE genericsaleid = s);
    IF v IS DISTINCT FROM -5000 THEN RAISE EXCEPTION 'FAIL 1a: FA return revenue % (want -5,000)', v; END IF;
    SELECT COALESCE(SUM((pr->>'share')::numeric), 0) INTO v
    FROM jsonb_array_elements(spgenericproject_activityshares(f, current_date - 1, current_date)) e, jsonb_array_elements(e->'projects') pr
    WHERE e->>'eventKey' = 'SaleReturn:' || (SELECT salereturnlineid FROM genericsalereturnlines WHERE genericsaleid = s)
      AND (pr->>'projectId')::int = c1;
    IF abs(v - 1) > 0.000001 THEN RAISE EXCEPTION 'FAIL 1b: FA return not wholly on C1 (share %)', v; END IF;
    SELECT COALESCE(SUM((pr->>'share')::numeric), 0) INTO v
    FROM jsonb_array_elements(spgenericproject_activityshares(f, current_date - 1, current_date)) e, jsonb_array_elements(e->'projects') pr
    WHERE e->>'eventKey' = 'StockCost:' || (SELECT genericexpenseid FROM genericexpenses WHERE sourcetype = 'GenericSaleCost' AND sourceid = s AND NOT isdeleted)
      AND (pr->>'projectId')::int = c1;
    IF abs(v - 1) > 0.000001 THEN RAISE EXCEPTION 'FAIL 1c: FA sale cost not wholly on C1 (share %)', v; END IF;
    RAISE NOTICE 'ok 1 Financial Activity shows returns and stock cost on their project';

    -- ---- 2 dashboard
    d := spgenericproject_dashboard(f, c1, current_date - 1, current_date);
    IF (d->>'revenue')::numeric <> 10000 OR (d->>'directCosts')::numeric <> 6000 OR (d->>'netProfit')::numeric <> 4000
       OR (d->>'receivables')::numeric <> 10000 OR (d->>'stockValue')::numeric <> 24000 THEN
        RAISE EXCEPTION 'FAIL 2a: C1 dashboard %', d;
    END IF;
    g := spgenericproject_dashboard(f, NULL, current_date - 1, current_date);
    IF (g->>'revenue')::numeric <> (g0->>'revenue')::numeric OR (g->>'directCosts')::numeric <> (g0->>'directCosts')::numeric THEN
        RAISE EXCEPTION 'FAIL 2b: General picked up C1''s sale: % -> %', g0, g;
    END IF;
    RAISE NOTICE 'ok 2 the project dashboard shows one project''s money';

    RAISE NOTICE 'generic 611: all checks passed (2 groups)';
END $$;

ROLLBACK;
