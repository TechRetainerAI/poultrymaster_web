-- Self-test for migration 539 (medicine "who it is for" + optional prescription details). Rolls back.
--   cd poultrycore_Backend/Tools/RunMigration; dotnet run -- ../../PoultryFarmAPI/Tests/539_GenericMedicineSafetyAndRx_SelfTest.sql
-- Expected: saved Over12/Avoid/Caution | kept when not sent | cleared when sent empty | bad code refused |
-- list has description | rx without names ok, items=2.

DO $t$
DECLARE
    v_farm TEXT; v_pid INT; v_rx INT; v_j JSONB; v_out TEXT := '';
BEGIN
    SELECT farmid INTO v_farm FROM genericcompanyprofiles LIMIT 1;
    INSERT INTO genericproducts (farmid, productname, description, unitofmeasure, costprice, sellingprice, openingstock,
                                 currentstock, minimumstockalert, trackinventory, isactive, isdeleted, createdat, updatedat)
    VALUES (v_farm, 'SFTEST Ibuprofen 400mg', 'For pain and fever', 'tablet', 0.3, 0.8, 0, 0, 0, TRUE, TRUE, FALSE, now(), now())
    RETURNING genericproductid INTO v_pid;

    PERFORM spgenericmedicine_save(v_farm, v_pid, jsonb_build_object('genericName', 'Ibuprofen', 'medicineClass', 'C',
        'ageGroup', 'Over12', 'pregnancy', 'Avoid', 'breastfeeding', 'Caution', 'warnings', 'Take with food'), 'test');
    v_out := 'saved ' || (SELECT concat_ws('/', agegroup, pregnancy, breastfeeding) FROM genericmedicines WHERE genericproductid = v_pid);

    -- The Medicines page of an older build sends no safety keys: they must stay.
    PERFORM spgenericmedicine_save(v_farm, v_pid, jsonb_build_object('genericName', 'Ibuprofen', 'medicineClass', 'B'), 'test');
    v_out := v_out || ' | kept: ' || (SELECT concat_ws('/', medicineclass, agegroup, pregnancy, warnings) FROM genericmedicines WHERE genericproductid = v_pid);

    PERFORM spgenericmedicine_save(v_farm, v_pid, jsonb_build_object('medicineClass', 'B', 'ageGroup', '', 'warnings', ''), 'test');
    v_out := v_out || ' | cleared age: ' || COALESCE((SELECT agegroup FROM genericmedicines WHERE genericproductid = v_pid), 'null')
        || ' preg still ' || (SELECT pregnancy FROM genericmedicines WHERE genericproductid = v_pid);

    BEGIN
        PERFORM spgenericmedicine_save(v_farm, v_pid, jsonb_build_object('medicineClass', 'C', 'pregnancy', 'Maybe'), 'test');
        v_out := v_out || ' | bad code NOT refused';
    EXCEPTION WHEN OTHERS THEN v_out := v_out || ' | bad code refused';
    END;

    SELECT e INTO v_j FROM jsonb_array_elements(spgenericmedicine_list(v_farm)) e WHERE (e->>'genericProductId')::int = v_pid;
    v_out := v_out || ' | list: ' || (v_j->>'description') || ' / preg=' || (v_j->>'pregnancy');

    v_rx := spgenericprescription_create(v_farm, jsonb_build_object('items', jsonb_build_array(
        jsonb_build_object('genericProductId', v_pid, 'medicineName', 'Ibuprofen', 'quantity', 10, 'unit', 'tablet'),
        jsonb_build_object('genericProductId', v_pid, 'medicineName', 'Ibuprofen', 'quantity', 5, 'unit', 'tablet'))), 'test');
    v_out := v_out || ' | rx without names ok, items=' || (SELECT count(*) FROM genericprescriptionitems WHERE genericprescriptionid = v_rx);

    RAISE EXCEPTION 'RESULT (rolled back): %', v_out;
END
$t$;
