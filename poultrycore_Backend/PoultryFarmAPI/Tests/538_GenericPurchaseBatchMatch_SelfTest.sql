-- Self-test for migration 538 (one expiry per batch number). Runs on the dev DB and ROLLS BACK:
-- the last statement raises 'RESULT (rolled back): ...'. Run with
--   cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/538_GenericPurchaseBatchMatch_SelfTest.sql
-- Expected: label A1 ok | A1 other date refused | blank date filled from A1 | past date refused |
-- A1 + other date refused | new batch ok | approved: A1 rows=2 A1 left=70 NEW9=5 | correct B1->A1 refused | keep own ok.

DO $t$
DECLARE
    v_farm TEXT; v_sup INT; v_pid INT; v_pur INT; v_a1 INT; v_b1 INT;
    v_out TEXT := ''; v_far DATE := CURRENT_DATE + 1825; v_near DATE := CURRENT_DATE + 730;
BEGIN
    SELECT s.farmid, s.genericsupplierid INTO v_farm, v_sup FROM genericsuppliers s LIMIT 1;

    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock,
                                 currentstock, minimumstockalert, trackinventory, trackexpiry, isactive, isdeleted, createdat, updatedat)
    VALUES (v_farm, 'BMTEST Aspirin 75mg', 'tablet', 0.2, 0.5, 100, 100, 0, TRUE, TRUE, TRUE, FALSE, now(), now())
    RETURNING genericproductid INTO v_pid;

    v_a1 := spgenericproductbatch_add(v_farm, v_pid, 'A1', v_far, 60);
    v_b1 := spgenericproductbatch_add(v_farm, v_pid, 'B1', v_near, 40);
    v_out := 'label A1 ok';
    BEGIN
        PERFORM spgenericproductbatch_add(v_farm, v_pid, 'a1', v_near, 1);
        v_out := v_out || ' | A1 other date NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | A1 other date refused';
    END;

    v_pur := spgenericpurchase_insert(p_farmid => v_farm, p_genericsupplierid => v_sup, p_amountpaid => 0,
        p_items => jsonb_build_array(
            jsonb_build_object('genericproductid', v_pid, 'quantity', 10, 'unitcost', 0.2, 'discountamount', 0),
            jsonb_build_object('genericproductid', v_pid, 'quantity', 5, 'unitcost', 0.2, 'discountamount', 0)));

    -- Line 1: batch A1 with no date -> takes A1's date. Line 2: a date in the past -> refused.
    BEGIN
        PERFORM spgenericpurchase_setbatches(v_farm, v_pur, jsonb_build_array(
            jsonb_build_object('genericProductId', v_pid, 'batchNumber', 'A1'),
            jsonb_build_object('genericProductId', v_pid, 'batchNumber', 'OLD', 'expiryDate', (CURRENT_DATE - 1)::text)));
        v_out := v_out || ' | past date NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | past date refused';
    END;
    BEGIN
        PERFORM spgenericpurchase_setbatches(v_farm, v_pur, jsonb_build_array(
            jsonb_build_object('genericProductId', v_pid, 'batchNumber', 'A1'),
            jsonb_build_object('genericProductId', v_pid, 'batchNumber', 'A1', 'expiryDate', (CURRENT_DATE + 1000)::text)));
        v_out := v_out || ' | A1 + other date NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | A1 + other date refused';
    END;
    PERFORM spgenericpurchase_setbatches(v_farm, v_pur, jsonb_build_array(
        jsonb_build_object('genericProductId', v_pid, 'batchNumber', 'A1'),
        jsonb_build_object('genericProductId', v_pid, 'batchNumber', 'NEW9', 'expiryDate', (CURRENT_DATE + 365)::text)));
    v_out := v_out || ' | blank date filled: '
        || CASE WHEN (SELECT expirydate FROM genericpurchaseitems WHERE genericpurchaseid = v_pur ORDER BY genericpurchaseitemid LIMIT 1) = v_far
                THEN 'yes' ELSE 'NO' END || ' | new batch ok';

    PERFORM spgenericpurchase_approve(v_pur, v_farm, 'test');
    v_out := v_out || ' | approved: A1 rows=' || (SELECT count(*) FROM genericproductbatches WHERE genericproductid = v_pid AND batchnumber = 'A1' AND NOT isdeleted)
        || ' A1 left=' || (SELECT sum(quantityremaining) FROM genericproductbatches WHERE genericproductid = v_pid AND batchnumber = 'A1' AND NOT isdeleted)
        || ' NEW9=' || (SELECT sum(quantityremaining) FROM genericproductbatches WHERE genericproductid = v_pid AND batchnumber = 'NEW9' AND NOT isdeleted);

    BEGIN
        PERFORM spgenericproductbatch_update(v_farm, v_b1, 'A1', v_near, NULL);
        v_out := v_out || ' | correct B1->A1 NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | correct B1->A1 refused';
    END;
    PERFORM spgenericproductbatch_update(v_farm, v_a1, 'A1', v_far, 'same');
    v_out := v_out || ' | keep own ok';

    RAISE EXCEPTION 'RESULT (rolled back): %', v_out;
END
$t$;
