-- Self-test for migration 528 (Generic Clothing). Runs a full scenario on the dev DB and ROLLS BACK:
-- the last statement raises 'RESULT (rolled back): ...' with the figures. Run with
--   cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/528_GenericClothing_SelfTest.sql
-- Expected: settings SecondHand | style variants=3 stock32=5 dup refused | bale bought stock=2 |
-- opened: bale stock=1 pieces 20+10 cost 30/60 (BySellingPrice of 600) | sell 4 of A -> batch left 16 |
-- reverse refused (pieces sold) | second bale opened + reversed -> bale stock back, lot gone |
-- list recovered>0 | report rows | template maps Clothing.

DO $t$
DECLARE
    v_farm TEXT; v_sup INT; v_style INT; v_bale INT; v_pur INT; v_adj INT;
    v_a INT; v_b INT; v_b1 INT; v_b2 INT;
    v_out TEXT := ''; v_j JSONB;
BEGIN
    SELECT s.farmid, s.genericsupplierid INTO v_farm, v_sup FROM genericsuppliers s LIMIT 1;

    PERFORM spgenericclothing_settings_save(v_farm, 'SecondHand', FALSE, 45, 'test');
    v_out := v_out || 'settings ' || (spgenericclothing_settings_get(v_farm)->>'stockMode');

    -- A style with three variants.
    v_style := spgenericclothing_style_save(v_farm, NULL, jsonb_build_object(
        'styleName', 'CLTEST Slim jeans', 'department', 'Clothing', 'subtype', 'Jeans', 'demographic', 'Men',
        'grade', 'New', 'acquisitionMode', 'New', 'sizeScale', 'Waist',
        'variants', jsonb_build_array(
            jsonb_build_object('size', 'W32', 'colour', 'Blue', 'sellingPrice', 120, 'costPrice', 60, 'openingStock', 5, 'minimumPrice', 90),
            jsonb_build_object('size', 'W34', 'colour', 'Blue', 'sellingPrice', 120, 'costPrice', 60),
            jsonb_build_object('size', 'W34', 'colour', 'Black', 'sellingPrice', 130, 'costPrice', 65))), 'test');
    SELECT e INTO v_j FROM jsonb_array_elements(spgenericclothing_style_list(v_farm)) e
    WHERE (e->>'genericClothingStyleId')::int = v_style;
    v_out := v_out || ' | style variants=' || jsonb_array_length(v_j->'variants')
        || ' stock32=' || (SELECT p.currentstock FROM genericproducts p JOIN genericclothingitems ci USING (genericproductid)
                           WHERE ci.genericclothingstyleid = v_style AND ci.size = 'W32');
    BEGIN
        PERFORM spgenericclothing_style_save(v_farm, v_style, jsonb_build_object('styleName', 'CLTEST Slim jeans', 'department', 'Clothing',
            'variants', jsonb_build_array(jsonb_build_object('size', 'w32', 'colour', 'blue'))), 'test');
        v_out := v_out || ' | dup NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | dup refused';
    END;

    -- Two piece products a bale opens into, and the bale product itself.
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock,
                                 currentstock, minimumstockalert, trackinventory, isactive, isdeleted, createdat, updatedat)
    VALUES (v_farm, 'CLTEST T-shirt Grade A - M', 'piece', 0, 25, 0, 0, 0, TRUE, TRUE, FALSE, now(), now())
    RETURNING genericproductid INTO v_a;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock,
                                 currentstock, minimumstockalert, trackinventory, isactive, isdeleted, createdat, updatedat)
    VALUES (v_farm, 'CLTEST T-shirt Grade B - M', 'piece', 0, 10, 0, 0, 0, TRUE, TRUE, FALSE, now(), now())
    RETURNING genericproductid INTO v_b;
    PERFORM spgenericclothing_item_save(v_farm, v_a, jsonb_build_object('department', 'Clothing', 'subtype', 'T-Shirts & Tops',
        'grade', 'A', 'acquisitionMode', 'Bale', 'size', 'M'), 'test');
    PERFORM spgenericclothing_item_save(v_farm, v_b, jsonb_build_object('department', 'Clothing', 'subtype', 'T-Shirts & Tops',
        'grade', 'B', 'acquisitionMode', 'Bale', 'size', 'M'), 'test');

    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock,
                                 currentstock, minimumstockalert, trackinventory, isactive, isdeleted, createdat, updatedat)
    VALUES (v_farm, 'CLTEST Mixed T-shirt bale', 'bale', 0, 0, 0, 0, 0, TRUE, TRUE, FALSE, now(), now())
    RETURNING genericproductid INTO v_bale;
    PERFORM spgenericclothing_item_save(v_farm, v_bale, jsonb_build_object('department', 'Clothing', 'grade', 'Ungraded',
        'acquisitionMode', 'Bale', 'isBale', TRUE), 'test');

    -- Buy 2 bales at 900 each on a normal purchase.
    v_pur := spgenericpurchase_insert(p_farmid => v_farm, p_genericsupplierid => v_sup, p_amountpaid => 0,
        p_items => jsonb_build_array(jsonb_build_object('genericproductid', v_bale, 'quantity', 2, 'unitcost', 900, 'discountamount', 0)));
    PERFORM spgenericpurchase_approve(v_pur, v_farm, 'test');
    v_out := v_out || ' | bale bought stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_bale)
        || ' waiting=' || jsonb_array_length(spgenericclothingbale_list(v_farm)->'waiting');

    -- Open one: 20 Grade A (25 each) + 10 Grade B (10 each), cost shared by selling price.
    -- Weight = 20*25 + 10*10 = 600. A: 900*25/600 = 37.5; B: 900*10/600 = 15.
    v_b1 := spgenericclothingbale_open(v_farm, jsonb_build_object(
        'baleProductId', v_bale, 'baleCode', 'CLTEST-1', 'weightKg', 55, 'grade', 'C', 'allocation', 'BySellingPrice', 'rejects', 6,
        'pieces', jsonb_build_array(
            jsonb_build_object('genericProductId', v_a, 'quantity', 20),
            jsonb_build_object('genericProductId', v_b, 'quantity', 10))), 'test');
    v_out := v_out || ' | opened: bale stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_bale)
        || ' A=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_a)
        || '@' || (SELECT costprice FROM genericproducts WHERE genericproductid = v_a)
        || ' B=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_b)
        || '@' || (SELECT costprice FROM genericproducts WHERE genericproductid = v_b)
        || ' cost=' || (SELECT balecost FROM genericclothingbales WHERE genericclothingbaleid = v_b1);

    -- 4 of A leave stock (like a sale): the bale's lot goes down.
    v_adj := spgenericstockadjustment_insert(v_farm, v_a, 'Decrease', 4, 'test out', NULL, NULL, 'test');
    PERFORM spgenericstockadjustment_submit(v_adj, v_farm);
    PERFORM spgenericstockadjustment_approve(v_adj, v_farm, 'test');
    v_out := v_out || ' | after 4 out lotA=' || (SELECT gb.quantityremaining FROM genericclothingbalepieces bp
                                                 JOIN genericproductbatches gb USING (genericproductbatchid)
                                                 WHERE bp.genericclothingbaleid = v_b1 AND bp.genericproductid = v_a);
    BEGIN
        PERFORM spgenericclothingbale_reverse(v_farm, v_b1, 'test');
        v_out := v_out || ' | reverse NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | reverse refused';
    END;
    BEGIN
        PERFORM spgenericclothingbale_open(v_farm, jsonb_build_object('baleProductId', v_bale, 'baleCode', 'clTEST-1',
            'pieces', jsonb_build_array(jsonb_build_object('genericProductId', v_a, 'quantity', 1))), 'test');
        v_out := v_out || ' | dup code NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | dup code refused';
    END;

    -- Open the second bale, then reverse it.
    v_b2 := spgenericclothingbale_open(v_farm, jsonb_build_object(
        'baleProductId', v_bale, 'allocation', 'Equal',
        'pieces', jsonb_build_array(jsonb_build_object('genericProductId', v_b, 'quantity', 30))), 'test');
    v_out := v_out || ' | bale2 code=' || (SELECT balecode FROM genericclothingbales WHERE genericclothingbaleid = v_b2)
        || ' B=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_b)
        || '@' || (SELECT costprice FROM genericproducts WHERE genericproductid = v_b)
        || ' bale stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_bale);
    BEGIN
        PERFORM spgenericclothingbale_open(v_farm, jsonb_build_object('baleProductId', v_bale,
            'pieces', jsonb_build_array(jsonb_build_object('genericProductId', v_a, 'quantity', 1))), 'test');
        v_out := v_out || ' | no-bale NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | no-bale refused';
    END;
    PERFORM spgenericclothingbale_reverse(v_farm, v_b2, 'test');
    v_out := v_out || ' | reversed: B=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_b)
        || '@' || (SELECT costprice FROM genericproducts WHERE genericproductid = v_b)
        || ' bale stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_bale)
        || ' lot live=' || (SELECT count(*) FROM genericclothingbalepieces bp JOIN genericproductbatches gb USING (genericproductbatchid)
                            WHERE bp.genericclothingbaleid = v_b2 AND NOT gb.isdeleted)
        || ' unbatchedB=' || ((SELECT currentstock FROM genericproducts WHERE genericproductid = v_b)
                              - (SELECT COALESCE(SUM(quantityremaining), 0) FROM genericproductbatches WHERE genericproductid = v_b AND NOT isdeleted));

    SELECT e INTO v_j FROM jsonb_array_elements(spgenericclothingbale_list(v_farm)->'bales') e
    WHERE (e->>'genericClothingBaleId')::int = v_b1;
    v_out := v_out || ' | list gone=' || (v_j->>'piecesGone') || ' left=' || (v_j->>'piecesLeft')
        || ' recovered=' || (v_j->>'recovered') || ' reject=' || (v_j->>'piecesReject');

    v_out := v_out || ' | report rows=' || (SELECT count(*) FROM jsonb_array_elements(spgenericclothing_report(v_farm, CURRENT_DATE - 30, CURRENT_DATE)) e
                                             WHERE e->>'productName' LIKE 'CLTEST%')
        || ' items=' || (SELECT count(*) FROM jsonb_array_elements(spgenericclothing_items_list(v_farm)) e
                         WHERE e->>'productName' LIKE 'CLTEST%' AND (e->>'isClothing')::boolean);

    PERFORM spgenericclothing_style_delete(v_farm, v_style);
    v_out := v_out || ' | style deleted, ungrouped=' || (SELECT count(*) FROM genericclothingitems ci JOIN genericproducts p USING (genericproductid)
                                                         WHERE p.productname LIKE 'CLTEST Slim%' AND ci.genericclothingstyleid IS NULL);

    RAISE EXCEPTION 'RESULT (rolled back): %', v_out;
END
$t$;
