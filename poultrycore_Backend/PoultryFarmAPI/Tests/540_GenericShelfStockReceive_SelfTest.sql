-- Self-test for migration 540 (add stock found on the shelf, with its batch). Rolls back.
--   cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/540_GenericShelfStockReceive_SelfTest.sql
-- Expected: stock 0 -> 30, batch SHELF-...-1 left 30, adjustment approved | typed batch ok, stock 50 |
-- conflict refused | no expiry refused | sale-like out 35 takes earliest expiry first.

DO $t$
DECLARE
    v_farm TEXT; v_pid INT; v_b1 INT; v_b2 INT; v_adj INT; v_out TEXT := '';
BEGIN
    SELECT farmid INTO v_farm FROM genericcompanyprofiles LIMIT 1;
    INSERT INTO genericproducts (farmid, productname, unitofmeasure, costprice, sellingprice, openingstock,
                                 currentstock, minimumstockalert, trackinventory, trackexpiry, isactive, isdeleted, createdat, updatedat)
    VALUES (v_farm, 'SHTEST Paracetamol 500mg', 'tablet', 0.1, 0.3, 0, 0, 0, TRUE, TRUE, TRUE, FALSE, now(), now())
    RETURNING genericproductid INTO v_pid;

    v_b1 := spgenericproductbatch_receive(v_farm, v_pid, NULL, CURRENT_DATE + 400, 30, NULL, NULL, 'test');
    v_out := 'stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_pid)
        || ' batch=' || (SELECT batchnumber || ' left ' || quantityremaining FROM genericproductbatches WHERE genericproductbatchid = v_b1)
        || ' adj=' || (SELECT status FROM genericstockadjustments WHERE genericproductid = v_pid ORDER BY genericstockadjustmentid DESC LIMIT 1);

    v_b2 := spgenericproductbatch_receive(v_farm, v_pid, 'P77', CURRENT_DATE + 100, 20, NULL, 'second shelf', 'test');
    v_out := v_out || ' | typed batch ok, stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_pid);

    BEGIN
        PERFORM spgenericproductbatch_receive(v_farm, v_pid, 'P77', CURRENT_DATE + 999, 5, NULL, NULL, 'test');
        v_out := v_out || ' | conflict NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | conflict refused';
    END;
    BEGIN
        PERFORM spgenericproductbatch_receive(v_farm, v_pid, 'P78', NULL, 5, NULL, NULL, 'test');
        v_out := v_out || ' | no expiry NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | no expiry refused';
    END;

    -- 35 out: the batch expiring first (P77, 20) is emptied, then 15 from the shelf batch.
    v_adj := spgenericstockadjustment_insert(v_farm, v_pid, 'Decrease', 35, 'test out', NULL, NULL, 'test');
    PERFORM spgenericstockadjustment_submit(v_adj, v_farm);
    PERFORM spgenericstockadjustment_approve(v_adj, v_farm, 'test');
    v_out := v_out || ' | after 35 out: P77=' || (SELECT quantityremaining FROM genericproductbatches WHERE genericproductbatchid = v_b2)
        || ' shelf=' || (SELECT quantityremaining FROM genericproductbatches WHERE genericproductbatchid = v_b1)
        || ' stock=' || (SELECT currentstock FROM genericproducts WHERE genericproductid = v_pid);

    RAISE EXCEPTION 'RESULT (rolled back): %', v_out;
END
$t$;
