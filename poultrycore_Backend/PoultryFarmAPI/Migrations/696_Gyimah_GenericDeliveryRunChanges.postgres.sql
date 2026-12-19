-- =============================================================================
-- 696_Gyimah_GenericDeliveryRunChanges.postgres.sql
--
-- Phase C of Customer Orders & Order-Based Delivery (needs 694).
--
--  1. Changing a run that is already LOADED (vehicle out, return not recorded):
--       * add a customer order — its stock comes from the warehouse, or from
--         the extra (direct-sale) stock already on the vehicle;
--       * take an order off — its stock goes back to the warehouse (on the
--         cost layers it left on), or stays on the vehicle for direct sales;
--       * move an order's stock to another order (take off + add, one step).
--     The run's type (DirectSales / CustomerOrder / Mixed) follows its lines,
--     so releasing order stock to direct sales turns a CustomerOrder run Mixed.
--     None of this posts money: sales are still made when the return is approved.
--  2. The stop order of a run (deliverysequence) can be saved.
--  3. Customer-order settings (649 columns) get a get/save pair, and the ones
--     shown to users are enforced:
--       AllowBackorders            — confirm only what free stock can cover
--       AllowPartialFulfillment    — part of an order may go on a run
--       AllowMultiRunAssignment    — an order may be on two open runs at once
--       AllowCreditSalesDuringDelivery — goods may be left on credit on a run
--       ReserveInventoryOnConfirm  — (694) confirming holds stock
--       DefaultDeliveryType / DefaultFulfillmentMethod — form defaults (app)
--  4. Order & delivery alerts: unassigned quantity (not just unassigned orders),
--     orders waiting for stock, outcomes not recorded on runs out > 12h,
--     deposits left on cancelled orders; urgent alerts sort first.
--
-- Generic only. Safe to re-run.
-- =============================================================================

BEGIN;

DO $chk$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'fngenericorder_refresh') THEN
        RAISE EXCEPTION '696 needs 694 (GenericOrderDeliveryCore) applied first.';
    END IF;
END
$chk$;

-- ================================================================ settings ===

CREATE OR REPLACE FUNCTION fngenericorder_settings(p_farmid TEXT,
    OUT reserveonconfirm BOOLEAN, OUT allowbackorders BOOLEAN, OUT allowpartial BOOLEAN, OUT allowmultirun BOOLEAN,
    OUT allowcredit BOOLEAN, OUT defaultdeliverytype TEXT, OUT defaultfulfillmentmethod TEXT)
RETURNS RECORD LANGUAGE plpgsql STABLE AS $$
DECLARE v RECORD;
BEGIN
    SELECT * INTO v FROM genericbusinesssettings s WHERE lower(s.farmid) = lower(p_farmid) ORDER BY s.genericbusinesssettingsid LIMIT 1;
    reserveonconfirm := COALESCE(v.reserveinventoryonconfirm, TRUE);
    allowbackorders  := COALESCE(v.allowbackorders, TRUE);
    allowpartial     := COALESCE(v.allowpartialfulfillment, TRUE);
    allowmultirun    := COALESCE(v.allowmultirunassignment, TRUE);
    allowcredit      := COALESCE(v.allowcreditsalesduringdelivery, TRUE);
    defaultdeliverytype := COALESCE(NULLIF(v.defaultdeliverytype, ''), 'DirectSales');
    defaultfulfillmentmethod := COALESCE(NULLIF(v.defaultfulfillmentmethod, ''), 'CompanyDelivery');
END $$;

CREATE OR REPLACE FUNCTION spgenericorderdeliverysettings_get(p_farmid TEXT)
RETURNS TABLE(reserveinventoryonconfirm BOOLEAN, allowbackorders BOOLEAN, allowpartialfulfillment BOOLEAN,
              allowmultirunassignment BOOLEAN, allowcreditsalesduringdelivery BOOLEAN,
              defaultdeliverytype TEXT, defaultfulfillmentmethod TEXT)
LANGUAGE sql STABLE AS $$
    SELECT s.reserveonconfirm, s.allowbackorders, s.allowpartial, s.allowmultirun, s.allowcredit,
           s.defaultdeliverytype, s.defaultfulfillmentmethod
    FROM fngenericorder_settings(p_farmid) s;
$$;

CREATE OR REPLACE FUNCTION spgenericorderdeliverysettings_save(
    p_farmid TEXT, p_reserveinventoryonconfirm BOOLEAN, p_allowbackorders BOOLEAN, p_allowpartialfulfillment BOOLEAN,
    p_allowmultirunassignment BOOLEAN, p_allowcreditsalesduringdelivery BOOLEAN,
    p_defaultdeliverytype TEXT, p_defaultfulfillmentmethod TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF COALESCE(p_defaultdeliverytype, 'DirectSales') NOT IN ('DirectSales', 'CustomerOrder', 'Mixed') THEN
        RAISE EXCEPTION 'Default delivery type must be DirectSales, CustomerOrder or Mixed.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_defaultfulfillmentmethod, 'CompanyDelivery') NOT IN ('CompanyDelivery', 'CustomerCollection', 'ThirdParty', 'ServiceFulfillment', 'Other') THEN
        RAISE EXCEPTION 'Unknown fulfilment method.' USING ERRCODE = 'P0001';
    END IF;
    SELECT s.genericbusinesssettingsid INTO v_id FROM genericbusinesssettings s
    WHERE lower(s.farmid) = lower(p_farmid) ORDER BY s.genericbusinesssettingsid LIMIT 1 FOR UPDATE;
    IF v_id IS NULL THEN
        INSERT INTO genericbusinesssettings (farmid) VALUES (p_farmid) RETURNING genericbusinesssettingsid INTO v_id;
    END IF;
    UPDATE genericbusinesssettings SET
        reserveinventoryonconfirm = COALESCE(p_reserveinventoryonconfirm, TRUE),
        allowbackorders = COALESCE(p_allowbackorders, TRUE),
        allowpartialfulfillment = COALESCE(p_allowpartialfulfillment, TRUE),
        allowmultirunassignment = COALESCE(p_allowmultirunassignment, TRUE),
        allowcreditsalesduringdelivery = COALESCE(p_allowcreditsalesduringdelivery, TRUE),
        defaultdeliverytype = COALESCE(NULLIF(p_defaultdeliverytype, ''), 'DirectSales'),
        defaultfulfillmentmethod = COALESCE(NULLIF(p_defaultfulfillmentmethod, ''), 'CompanyDelivery')
    WHERE genericbusinesssettingsid = v_id;
END $$;

-- Confirm: with backorders off, every product line must be covered by free stock.
CREATE OR REPLACE FUNCTION spgenericcustomerorder_confirm(p_farmid TEXT, p_id INT, p_confirmedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_o RECORD; v_bad TEXT;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus <> 'Draft' THEN RAISE EXCEPTION 'Only Draft orders can be confirmed.' USING ERRCODE = 'P0001'; END IF;

    IF NOT (SELECT s.allowbackorders FROM fngenericorder_settings(p_farmid) s) THEN
        PERFORM 1 FROM genericproducts p WHERE p.genericproductid IN
            (SELECT genericproductid FROM genericcustomerorderitems WHERE genericcustomerorderid = p_id) ORDER BY p.genericproductid FOR UPDATE;
        SELECT string_agg(x.pname || ' (needs ' || trim(to_char(x.qty, 'FM999999990.###')) || ', free '
                          || trim(to_char(GREATEST(a.availablestock, 0), 'FM999999990.###')) || ')', ', ') INTO v_bad
        FROM (SELECT oi.genericproductid, MAX(p.productname) AS pname,
                     SUM(oi.orderedquantity * COALESCE(NULLIF(oi.unitfactor, 0), 1)) AS qty
              FROM genericcustomerorderitems oi JOIN genericproducts p ON p.genericproductid = oi.genericproductid
              WHERE oi.genericcustomerorderid = p_id AND oi.itemtype = 'Product' AND p.trackinventory
              GROUP BY oi.genericproductid) x
        CROSS JOIN LATERAL fngenericinventory_availablestock(p_farmid, x.genericproductid) a
        WHERE a.availablestock < x.qty - 0.0000005;
        IF v_bad IS NOT NULL THEN
            RAISE EXCEPTION 'Not enough free stock to confirm this order, and backorders are turned off: %.', v_bad USING ERRCODE = 'P0001';
        END IF;
    END IF;

    UPDATE genericcustomerorders SET orderstatus = 'Confirmed', confirmedby = p_confirmedby, confirmedat = now(), updatedat = now()
    WHERE genericcustomerorderid = p_id;
    PERFORM fngenericorder_syncreservations(p_farmid, p_id, TRUE);
END $$;

-- ================================================================ helpers ===

-- Totals and type of a run follow its lines.
CREATE OR REPLACE FUNCTION fngenericdelivery_retype(p_loadingid INT)
RETURNS VOID LANGUAGE sql AS $$
    UPDATE genericvehicleloadings l SET
        totalexpectedsales = (SELECT COALESCE(SUM(i.quantityloaded * i.unitprice), 0) FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid),
        deliverytype = CASE WHEN EXISTS (SELECT 1 FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid AND i.loadpurpose = 'Order')
                            THEN CASE WHEN EXISTS (SELECT 1 FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid AND i.loadpurpose = 'Direct')
                                      THEN 'Mixed' ELSE 'CustomerOrder' END
                            ELSE 'DirectSales' END
    WHERE l.genericvehicleloadingid = p_loadingid;
$$;

-- A loaded run can only change while the vehicle is out and no return is recorded.
CREATE OR REPLACE FUNCTION fngenericdelivery_lockloaded(p_farmid TEXT, p_loadingid INT)
RETURNS genericvehicleloadings LANGUAGE plpgsql AS $$
DECLARE v_l genericvehicleloadings; v_r INT;
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = p_loadingid AND lower(l.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l.genericvehicleloadingid IS NULL THEN RAISE EXCEPTION 'Delivery run not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status <> 'Loaded' THEN
        RAISE EXCEPTION 'Only a run that is out (Loaded) can be changed this way (this one is %).', v_l.status USING ERRCODE = 'P0001';
    END IF;
    SELECT r.genericdriverreturnid INTO v_r FROM genericdriverreturns r
    WHERE r.genericvehicleloadingid = p_loadingid AND r.status IN ('Draft', 'Approved') LIMIT 1;
    IF v_r IS NOT NULL THEN
        RAISE EXCEPTION 'This run already has a driver return (#%). Cancel the draft return first, then change the run.', v_r USING ERRCODE = 'P0001';
    END IF;
    RETURN v_l;
END $$;

-- ========================================================== assign (694+) ===
-- Same as 694, plus: p_allowloaded lets a LOADED run take an order (the caller
-- then moves the stock), and the company's partial / multi-run settings.
DROP FUNCTION IF EXISTS spgenericdeliveryassignment_assignpartial(text, integer, integer, jsonb, text);
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_assignpartial(p_farmid TEXT, p_loadingid INT, p_orderid INT, p_items JSONB, p_assignedby TEXT,
    p_allowloaded BOOLEAN DEFAULT FALSE)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_l RECORD; v_o RECORD; v_assign INT; v_seq INT; v_bad TEXT; v_ai RECORD; v_set RECORD;
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings WHERE genericvehicleloadingid = p_loadingid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Delivery run not found.' USING ERRCODE = 'P0001'; END IF;
    IF NOT (v_l.status = 'Draft' OR (p_allowloaded AND v_l.status = 'Loaded')) THEN
        RAISE EXCEPTION 'Orders can only be added to a run before it is loaded (this one is %).', v_l.status USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus NOT IN ('Confirmed', 'Processing', 'ReadyToLoad', 'OutForDelivery', 'PartiallyFulfilled') THEN
        RAISE EXCEPTION 'Order % is % — only confirmed orders can go on a run.', COALESCE(v_o.orderreference, '#' || p_orderid), v_o.orderstatus USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_set FROM fngenericorder_settings(p_farmid);

    IF NOT v_set.allowmultirun AND EXISTS (
        SELECT 1 FROM genericdeliveryassignments da JOIN genericvehicleloadings l ON l.genericvehicleloadingid = da.genericvehicleloadingid
        WHERE da.genericcustomerorderid = p_orderid AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL
          AND l.status IN ('Draft', 'Loaded') AND l.genericvehicleloadingid <> p_loadingid) THEN
        RAISE EXCEPTION 'Order % is already on another open run, and one order on several runs is turned off.',
            COALESCE(v_o.orderreference, '#' || p_orderid) USING ERRCODE = 'P0001';
    END IF;

    CREATE TEMP TABLE IF NOT EXISTS _gda_lines (oiid int, qty numeric) ON COMMIT DROP;
    DELETE FROM _gda_lines;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        INSERT INTO _gda_lines
        SELECT oi.genericcustomerorderitemid, oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity
        FROM genericcustomerorderitems oi
        WHERE oi.genericcustomerorderid = p_orderid AND oi.itemtype = 'Product'
          AND oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity > 0;
    ELSE
        INSERT INTO _gda_lines
        SELECT COALESCE(x."genericCustomerOrderItemId",
                        (SELECT oi.genericcustomerorderitemid FROM genericcustomerorderitems oi
                         WHERE oi.genericcustomerorderid = p_orderid AND oi.genericproductid = x."genericProductId"
                         ORDER BY oi.genericcustomerorderitemid LIMIT 1)),
               COALESCE(x."quantity", x."assignQuantity")
        FROM jsonb_to_recordset(p_items) AS x("genericCustomerOrderItemId" int, "genericProductId" int, "quantity" numeric, "assignQuantity" numeric)
        WHERE COALESCE(x."quantity", x."assignQuantity", 0) > 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM _gda_lines) THEN
        RAISE EXCEPTION 'Nothing of order % is left to send.', COALESCE(v_o.orderreference, '#' || p_orderid) USING ERRCODE = 'P0001';
    END IF;
    SELECT string_agg(COALESCE(oi.description, 'line #' || g.oiid), ', ') INTO v_bad
    FROM _gda_lines g LEFT JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = g.oiid AND oi.genericcustomerorderid = p_orderid
    WHERE oi.genericcustomerorderitemid IS NULL OR oi.itemtype <> 'Product'
       OR g.qty > oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity + 0.0000005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'More than is left to send on order %: %.', COALESCE(v_o.orderreference, '#' || p_orderid), v_bad USING ERRCODE = 'P0001';
    END IF;

    IF NOT v_set.allowpartial THEN
        SELECT string_agg(COALESCE(oi.description, 'line #' || oi.genericcustomerorderitemid), ', ') INTO v_bad
        FROM genericcustomerorderitems oi LEFT JOIN (SELECT oiid, SUM(qty) qty FROM _gda_lines GROUP BY 1) g ON g.oiid = oi.genericcustomerorderitemid
        WHERE oi.genericcustomerorderid = p_orderid AND oi.itemtype = 'Product'
          AND COALESCE(g.qty, 0) < oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity - 0.0000005;
        IF v_bad IS NOT NULL THEN
            RAISE EXCEPTION 'Send all of order % on one run — sending part of an order is turned off (%).',
                COALESCE(v_o.orderreference, '#' || p_orderid), v_bad USING ERRCODE = 'P0001';
        END IF;
    END IF;

    SELECT COALESCE(MAX(deliverysequence), 0) + 1 INTO v_seq FROM genericdeliveryassignments WHERE genericvehicleloadingid = p_loadingid;
    INSERT INTO genericdeliveryassignments (farmid, genericvehicleloadingid, genericcustomerorderid, deliverysequence,
        deliveryaddress, contactperson, contactphone, deliveryinstructions, plannedordervalue, assignedby, assignmentstatus)
    VALUES (v_l.farmid, p_loadingid, p_orderid, v_seq, v_o.deliveryaddress, v_o.contactperson, v_o.contactphone,
            v_o.deliveryinstructions, 0, p_assignedby, 'Assigned')
    RETURNING genericdeliveryassignmentid INTO v_assign;

    INSERT INTO genericdeliveryassignmentitems (genericdeliveryassignmentid, farmid, genericproductid, genericserviceid, productname,
        orderedquantity, assignedquantity, unitprice, genericprojectid, genericcustomerorderitemid, unitfactor)
    SELECT v_assign, v_l.farmid, oi.genericproductid, oi.genericserviceid, COALESCE(oi.description, p.productname),
           oi.orderedquantity, g.qty, oi.agreedunitprice, oi.genericprojectid, oi.genericcustomerorderitemid,
           COALESCE(NULLIF(oi.unitfactor, 0), 1)
    FROM _gda_lines g JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = g.oiid
    LEFT JOIN genericproducts p ON p.genericproductid = oi.genericproductid;

    UPDATE genericdeliveryassignments da SET plannedordervalue = COALESCE((
        SELECT SUM((fngenericorder_linevalue(v_l.farmid, i.genericcustomerorderitemid, i.assignedquantity)).gross)
        FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = v_assign), 0)
    WHERE da.genericdeliveryassignmentid = v_assign;

    FOR v_ai IN SELECT i.*, p.productname AS pname, p.unitofmeasure AS uom FROM genericdeliveryassignmentitems i
                JOIN genericproducts p ON p.genericproductid = i.genericproductid
                WHERE i.genericdeliveryassignmentid = v_assign LOOP
        INSERT INTO genericvehicleloadingitems (genericvehicleloadingid, farmid, genericproductid, productname, quantityloaded, unit,
                                                unitprice, notes, genericprojectid, loadpurpose, genericdeliveryassignmentitemid)
        VALUES (p_loadingid, v_l.farmid, v_ai.genericproductid, v_ai.pname, v_ai.assignedquantity * v_ai.unitfactor, v_ai.uom,
                ROUND(v_ai.unitprice / NULLIF(v_ai.unitfactor, 0), 4),
                left('Order ' || COALESCE(v_o.orderreference, '#' || p_orderid) || ' — ' || COALESCE(v_o.customername, ''), 250),
                v_ai.genericprojectid, 'Order', v_ai.genericdeliveryassignmentitemid);
    END LOOP;
    IF v_l.status = 'Draft' THEN
        UPDATE genericvehicleloadings SET
            totalexpectedsales = (SELECT COALESCE(SUM(i.quantityloaded * i.unitprice), 0) FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid),
            deliverytype = CASE WHEN COALESCE(deliverytype, 'DirectSales') = 'DirectSales' THEN
                                     CASE WHEN EXISTS (SELECT 1 FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid AND i.loadpurpose = 'Direct')
                                          THEN 'Mixed' ELSE 'CustomerOrder' END
                                ELSE deliverytype END
        WHERE genericvehicleloadingid = p_loadingid;
    END IF;
    UPDATE genericcustomerorders SET genericvehicleloadingid = p_loadingid, genericdriverid = v_l.genericdriverid,
           genericrouteid = v_l.genericrouteid WHERE genericcustomerorderid = p_orderid;

    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
    PERFORM fngenericorder_syncreservations(p_farmid, p_orderid, FALSE);
    RETURN v_assign;
END $$;

-- ===================================================== loaded-run changes ===

-- Adds an order to a run that is out. p_source:
--   'Warehouse' — the order's stock leaves the warehouse now (like loading);
--   'Vehicle'   — it comes out of the extra direct-sale stock already on the
--                 vehicle (same product and project); no stock moves.
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_addtoloaded(p_farmid TEXT, p_loadingid INT, p_orderid INT, p_items JSONB,
    p_source TEXT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_l genericvehicleloadings; v_assign INT; v_li RECORD; v_d RECORD; v_need NUMERIC; v_take NUMERIC; v_have NUMERIC;
    v_mid INT; v_bad TEXT; v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_src TEXT := COALESCE(NULLIF(p_source, ''), 'Warehouse');
BEGIN
    IF v_src NOT IN ('Warehouse', 'Vehicle') THEN RAISE EXCEPTION 'Take the stock from the Warehouse or the Vehicle.' USING ERRCODE = 'P0001'; END IF;
    v_l := fngenericdelivery_lockloaded(p_farmid, p_loadingid);
    v_assign := spgenericdeliveryassignment_assignpartial(p_farmid, p_loadingid, p_orderid, p_items, p_by, TRUE);

    IF v_src = 'Warehouse' THEN
        PERFORM 1 FROM genericproducts p WHERE p.genericproductid IN
            (SELECT li.genericproductid FROM genericvehicleloadingitems li JOIN genericdeliveryassignmentitems dai
                    ON dai.genericdeliveryassignmentitemid = li.genericdeliveryassignmentitemid
             WHERE dai.genericdeliveryassignmentid = v_assign) ORDER BY p.genericproductid FOR UPDATE;
        SELECT string_agg(x.pname || ' (needs ' || trim(to_char(x.qty, 'FM999999990.###')) || ', free '
                          || trim(to_char(GREATEST(a.availablestock, 0), 'FM999999990.###')) || ')', ', ') INTO v_bad
        FROM (SELECT li.genericproductid, MAX(p.productname) AS pname, SUM(li.quantityloaded) AS qty
              FROM genericvehicleloadingitems li
              JOIN genericdeliveryassignmentitems dai ON dai.genericdeliveryassignmentitemid = li.genericdeliveryassignmentitemid
              JOIN genericproducts p ON p.genericproductid = li.genericproductid AND p.trackinventory
              WHERE dai.genericdeliveryassignmentid = v_assign GROUP BY li.genericproductid) x
        CROSS JOIN LATERAL fngenericinventory_availablestock(p_farmid, x.genericproductid) a
        WHERE a.availablestock < x.qty - 0.0000005;
        IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Not enough stock in the warehouse: %.', v_bad USING ERRCODE = 'P0001'; END IF;

        FOR v_li IN SELECT li.* FROM genericvehicleloadingitems li
                    JOIN genericdeliveryassignmentitems dai ON dai.genericdeliveryassignmentitemid = li.genericdeliveryassignmentitemid
                    WHERE dai.genericdeliveryassignmentid = v_assign ORDER BY li.genericvehicleloadingitemid LOOP
            v_mid := fngenericdelivery_takeout(p_farmid, p_loadingid, v_li.genericproductid, v_li.genericprojectid, v_li.quantityloaded,
                         v_now, 'Added to the run — Loading #' || p_loadingid || ' (customer order)', p_by);
            UPDATE genericvehicleloadingitems SET transferoutmovementid = v_mid WHERE genericvehicleloadingitemid = v_li.genericvehicleloadingitemid;
        END LOOP;
    ELSE
        -- what the order needs per product + project, out of the direct lines
        FOR v_li IN SELECT li.genericproductid AS pid, li.genericprojectid AS proj, MAX(li.productname) AS pname, SUM(li.quantityloaded) AS qty
                    FROM genericvehicleloadingitems li
                    JOIN genericdeliveryassignmentitems dai ON dai.genericdeliveryassignmentitemid = li.genericdeliveryassignmentitemid
                    WHERE dai.genericdeliveryassignmentid = v_assign GROUP BY 1, 2 LOOP
            SELECT COALESCE(SUM(quantityloaded), 0) INTO v_have FROM genericvehicleloadingitems
            WHERE genericvehicleloadingid = p_loadingid AND loadpurpose = 'Direct'
              AND genericproductid = v_li.pid AND genericprojectid IS NOT DISTINCT FROM v_li.proj;
            IF v_have < v_li.qty - 0.0000005 THEN
                RAISE EXCEPTION 'Only % of % is on the vehicle for direct sales (this order needs %)%.',
                    trim(to_char(v_have, 'FM999999990.###')), v_li.pname, trim(to_char(v_li.qty, 'FM999999990.###')),
                    CASE WHEN v_li.proj IS NOT NULL THEN ' for its project' ELSE '' END USING ERRCODE = 'P0001';
            END IF;
            v_need := v_li.qty;
            FOR v_d IN SELECT * FROM genericvehicleloadingitems
                       WHERE genericvehicleloadingid = p_loadingid AND loadpurpose = 'Direct'
                         AND genericproductid = v_li.pid AND genericprojectid IS NOT DISTINCT FROM v_li.proj
                       ORDER BY genericvehicleloadingitemid DESC FOR UPDATE LOOP
                EXIT WHEN v_need <= 0.0000005;
                v_take := LEAST(v_need, v_d.quantityloaded);
                IF v_d.quantityloaded - v_take <= 0.0000005 THEN
                    DELETE FROM genericvehicleloadingitems WHERE genericvehicleloadingitemid = v_d.genericvehicleloadingitemid;
                ELSE
                    UPDATE genericvehicleloadingitems SET quantityloaded = quantityloaded - v_take
                    WHERE genericvehicleloadingitemid = v_d.genericvehicleloadingitemid;
                END IF;
                v_need := v_need - v_take;
            END LOOP;
        END LOOP;
    END IF;

    UPDATE genericdeliveryassignments SET assignmentstatus = 'Loaded' WHERE genericdeliveryassignmentid = v_assign;
    UPDATE genericdeliveryassignmentitems SET loadedquantity = assignedquantity WHERE genericdeliveryassignmentid = v_assign;
    PERFORM fngenericdelivery_retype(p_loadingid);
    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
    RETURN v_assign;
END $$;

-- Takes an order off a run that is out. p_mode:
--   'Return'        — its stock goes back to the warehouse on its own cost layers;
--   'KeepForDirect' — its stock stays on the vehicle as direct-sale stock.
-- The order is open again for its remaining quantity (re-reserved if the
-- company reserves on confirm and there is free stock).
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_unload(p_farmid TEXT, p_assignmentid INT, p_mode TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_a RECORD; v_l genericvehicleloadings; v_li RECORD; v_d INT; v_price NUMERIC;
    v_mode TEXT := COALESCE(NULLIF(p_mode, ''), 'Return');
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    IF v_mode NOT IN ('Return', 'KeepForDirect') THEN RAISE EXCEPTION 'Choose Return or KeepForDirect.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_a FROM genericdeliveryassignments WHERE genericdeliveryassignmentid = p_assignmentid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_a IS NULL THEN RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.assignmentstatus = 'Cancelled' THEN RAISE EXCEPTION 'This order is already off the run.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.postedat IS NOT NULL THEN RAISE EXCEPTION 'This order is already reconciled.' USING ERRCODE = 'P0001'; END IF;
    v_l := fngenericdelivery_lockloaded(p_farmid, v_a.genericvehicleloadingid);

    FOR v_li IN SELECT li.* FROM genericvehicleloadingitems li
                JOIN genericdeliveryassignmentitems dai ON dai.genericdeliveryassignmentitemid = li.genericdeliveryassignmentitemid
                WHERE dai.genericdeliveryassignmentid = p_assignmentid ORDER BY li.genericvehicleloadingitemid FOR UPDATE OF li LOOP
        IF v_mode = 'Return' THEN
            PERFORM fngenericdelivery_putback(p_farmid, v_l.genericvehicleloadingid, v_li.genericproductid, v_li.genericprojectid,
                v_li.quantityloaded, 'TransferIn', v_now,
                'Order taken off the run — stock back to the warehouse — Loading #' || v_l.genericvehicleloadingid, p_by, 'Order');
            DELETE FROM genericvehicleloadingitems WHERE genericvehicleloadingitemid = v_li.genericvehicleloadingitemid;
        ELSE
            SELECT genericvehicleloadingitemid INTO v_d FROM genericvehicleloadingitems
            WHERE genericvehicleloadingid = v_l.genericvehicleloadingid AND loadpurpose = 'Direct'
              AND genericproductid = v_li.genericproductid AND genericprojectid IS NOT DISTINCT FROM v_li.genericprojectid
            ORDER BY genericvehicleloadingitemid LIMIT 1 FOR UPDATE;
            IF v_d IS NOT NULL THEN
                UPDATE genericvehicleloadingitems SET quantityloaded = quantityloaded + v_li.quantityloaded WHERE genericvehicleloadingitemid = v_d;
                DELETE FROM genericvehicleloadingitems WHERE genericvehicleloadingitemid = v_li.genericvehicleloadingitemid;
            ELSE
                SELECT COALESCE(NULLIF(p.sellingprice, 0), v_li.unitprice) INTO v_price FROM genericproducts p WHERE p.genericproductid = v_li.genericproductid;
                UPDATE genericvehicleloadingitems SET loadpurpose = 'Direct', genericdeliveryassignmentitemid = NULL,
                       unitprice = COALESCE(v_price, v_li.unitprice), notes = left('Released from ' || COALESCE(notes, 'a customer order'), 250)
                WHERE genericvehicleloadingitemid = v_li.genericvehicleloadingitemid;
            END IF;
        END IF;
    END LOOP;

    UPDATE genericdeliveryassignments SET assignmentstatus = 'Cancelled', deliveryoutcome = NULL, outcomerecordedat = NULL, outcomerecordedby = NULL,
           drivernotes = left(COALESCE(drivernotes || ' · ', '') || 'Taken off the run by ' || COALESCE(p_by, '?')
                              || CASE WHEN v_mode = 'Return' THEN ' (stock back to the warehouse)' ELSE ' (stock kept for direct sales)' END, 500)
    WHERE genericdeliveryassignmentid = p_assignmentid;
    UPDATE genericdeliveryassignmentitems SET loadedquantity = 0 WHERE genericdeliveryassignmentid = p_assignmentid;
    UPDATE genericcustomerorders SET genericvehicleloadingid = NULL
    WHERE genericcustomerorderid = v_a.genericcustomerorderid AND genericvehicleloadingid = v_l.genericvehicleloadingid;

    PERFORM fngenericdelivery_retype(v_l.genericvehicleloadingid);
    PERFORM fngenericorder_refresh(p_farmid, v_a.genericcustomerorderid);
    PERFORM fngenericorder_syncreservations(p_farmid, v_a.genericcustomerorderid, TRUE);
END $$;

-- Moves the stock of one stop to another order on the same run: the first
-- order comes off (its stock stays on the vehicle), the second takes what it
-- needs from that stock. One transaction: either both happen or neither.
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_reassign(p_farmid TEXT, p_fromassignmentid INT, p_toorderid INT, p_items JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_loading INT; v_from INT;
BEGIN
    SELECT genericvehicleloadingid, genericcustomerorderid INTO v_loading, v_from FROM genericdeliveryassignments
    WHERE genericdeliveryassignmentid = p_fromassignmentid AND lower(farmid) = lower(p_farmid);
    IF v_loading IS NULL THEN RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_from = p_toorderid THEN RAISE EXCEPTION 'Pick a different order to move the stock to.' USING ERRCODE = 'P0001'; END IF;
    PERFORM spgenericdeliveryassignment_unload(p_farmid, p_fromassignmentid, 'KeepForDirect', p_by);
    RETURN spgenericdeliveryassignment_addtoloaded(p_farmid, v_loading, p_toorderid, p_items, 'Vehicle', p_by);
END $$;

-- The order the driver visits the stops in (Draft or Loaded runs).
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_setsequence(p_farmid TEXT, p_loadingid INT, p_assignmentids INT[])
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_status TEXT;
BEGIN
    SELECT status INTO v_status FROM genericvehicleloadings WHERE genericvehicleloadingid = p_loadingid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Delivery run not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_status NOT IN ('Draft', 'Loaded') THEN RAISE EXCEPTION 'The stop order can only change before the run is reconciled.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM unnest(COALESCE(p_assignmentids, ARRAY[]::int[])) x(id)
               WHERE NOT EXISTS (SELECT 1 FROM genericdeliveryassignments da WHERE da.genericdeliveryassignmentid = x.id
                                 AND da.genericvehicleloadingid = p_loadingid)) THEN
        RAISE EXCEPTION 'A stop in the list is not on this run.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericdeliveryassignments da SET deliverysequence = x.ord
    FROM unnest(p_assignmentids) WITH ORDINALITY AS x(id, ord)
    WHERE da.genericdeliveryassignmentid = x.id;
    -- stops left out of the list keep their place after the listed ones
    UPDATE genericdeliveryassignments da SET deliverysequence = COALESCE(array_length(p_assignmentids, 1), 0) + r.rn
    FROM (SELECT genericdeliveryassignmentid AS id, ROW_NUMBER() OVER (ORDER BY deliverysequence, genericdeliveryassignmentid) AS rn
          FROM genericdeliveryassignments WHERE genericvehicleloadingid = p_loadingid
            AND NOT (genericdeliveryassignmentid = ANY (COALESCE(p_assignmentids, ARRAY[]::int[])))) r
    WHERE da.genericdeliveryassignmentid = r.id;
END $$;

-- ===================================================== credit on delivery ===

-- Stop outcomes: with delivery credit off, deposit + payment must cover what was delivered.
CREATE OR REPLACE FUNCTION fngenericdelivery_checkcredit()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE v_dep NUMERIC; v_short NUMERIC;
BEGIN
    IF (SELECT s.allowcredit FROM fngenericorder_settings(NEW.farmid) s) THEN RETURN NEW; END IF;
    IF TG_TABLE_NAME = 'genericdeliveryassignments' THEN
        -- reconciled stops have already used their deposit: nothing left to check
        IF NEW.outcomerecordedat IS NULL OR NEW.assignmentstatus = 'Cancelled' OR NEW.postedat IS NOT NULL THEN RETURN NEW; END IF;
        v_dep := fngenericorder_depositavailable(NEW.farmid, NEW.genericcustomerorderid);
        v_short := COALESCE(NEW.actualdeliveredvalue, 0) - COALESCE(v_dep, 0) - COALESCE(NEW.customerpaymentamount, 0);
        IF v_short > 0.004 THEN
            RAISE EXCEPTION 'Goods cannot be left on credit on a delivery (turned off in the order settings): % is still to be paid at this stop.',
                trim(to_char(v_short, 'FM999999990.00')) USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF NEW.status IN ('Draft') AND COALESCE(NEW.creditsalesamount, 0) > 0.004 THEN
            RAISE EXCEPTION 'Direct sales cannot be given on credit on a delivery (turned off in the order settings).' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_genericdeliveryassignment_credit ON genericdeliveryassignments;
CREATE TRIGGER trg_genericdeliveryassignment_credit
    BEFORE INSERT OR UPDATE OF outcomerecordedat, actualdeliveredvalue, customerpaymentamount ON genericdeliveryassignments
    FOR EACH ROW EXECUTE FUNCTION fngenericdelivery_checkcredit();

DROP TRIGGER IF EXISTS trg_genericdriverreturn_credit ON genericdriverreturns;
CREATE TRIGGER trg_genericdriverreturn_credit
    BEFORE INSERT OR UPDATE OF creditsalesamount ON genericdriverreturns
    FOR EACH ROW EXECUTE FUNCTION fngenericdelivery_checkcredit();

-- ================================================================== alerts ===

CREATE OR REPLACE FUNCTION fngenericcustomerorder_alerts(p_farmid TEXT)
RETURNS TABLE(AlertType VARCHAR, AlertMessage TEXT, Count BIGINT, Severity VARCHAR)
LANGUAGE sql STABLE AS $$
    SELECT t, m, c, s FROM (
        SELECT 'UnconfirmedOrders'::varchar AS t, 'Draft orders waiting to be confirmed for more than a day'::text AS m, COUNT(*) AS c, 'info'::varchar AS s
        FROM genericcustomerorders o
        WHERE lower(o.farmid) = lower(p_farmid) AND o.orderstatus = 'Draft' AND o.createdat < now() - interval '24 hours'
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'OverdueOrders', 'Orders past their requested delivery date', COUNT(*), 'urgent'
        FROM genericcustomerorders o
        WHERE lower(o.farmid) = lower(p_farmid) AND o.orderstatus NOT IN ('Draft', 'Cancelled', 'Fulfilled', 'Closed')
          AND o.requesteddeliverydate < fncompany_businessdate(p_farmid)
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'UnassignedOrders', 'Confirmed orders with goods not on any delivery run', COUNT(DISTINCT o.genericcustomerorderid), 'warning'
        FROM genericcustomerorders o JOIN genericcustomerorderitems oi ON oi.genericcustomerorderid = o.genericcustomerorderid
        WHERE lower(o.farmid) = lower(p_farmid) AND o.orderstatus IN ('Confirmed', 'Processing', 'ReadyToLoad', 'OutForDelivery', 'PartiallyFulfilled')
          AND oi.itemtype = 'Product' AND oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity > 0.0000005
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'WaitingForStock', 'Confirmed orders not fully covered by stock (backorders)', COUNT(DISTINCT o.genericcustomerorderid), 'warning'
        FROM genericcustomerorders o JOIN genericcustomerorderitems oi ON oi.genericcustomerorderid = o.genericcustomerorderid
        JOIN genericproducts p ON p.genericproductid = oi.genericproductid AND p.trackinventory
        WHERE lower(o.farmid) = lower(p_farmid) AND o.orderstatus IN ('Confirmed', 'Processing', 'ReadyToLoad', 'PartiallyFulfilled')
          AND (SELECT s.reserveonconfirm FROM fngenericorder_settings(p_farmid) s)
          AND oi.reservedquantity < oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity - 0.0000005
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'PartialOrders', 'Orders part delivered — the rest still has to go out', COUNT(*), 'info'
        FROM genericcustomerorders o
        WHERE lower(o.farmid) = lower(p_farmid) AND o.orderstatus = 'PartiallyFulfilled'
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'OutcomesMissing', 'Customer stops with no outcome recorded on runs out for more than 12 hours', COUNT(*), 'warning'
        FROM genericdeliveryassignments da JOIN genericvehicleloadings l ON l.genericvehicleloadingid = da.genericvehicleloadingid
        WHERE lower(da.farmid) = lower(p_farmid) AND l.status = 'Loaded' AND da.assignmentstatus <> 'Cancelled'
          AND da.postedat IS NULL AND da.outcomerecordedat IS NULL AND l.loaddate < (now() AT TIME ZONE 'utc') - interval '12 hours'
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'PendingReconciliation', 'Delivery runs out for more than 12 hours without an approved return', COUNT(*), 'warning'
        FROM genericvehicleloadings l
        WHERE lower(l.farmid) = lower(p_farmid) AND l.status = 'Loaded' AND l.loaddate < (now() AT TIME ZONE 'utc') - interval '12 hours'
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'DepositsOnCancelledOrders', 'Cancelled orders with an unused deposit — refund it or keep it as customer credit', COUNT(*), 'warning'
        FROM genericcustomerorders o
        WHERE lower(o.farmid) = lower(p_farmid) AND o.orderstatus = 'Cancelled'
          AND fngenericorder_depositavailable(p_farmid, o.genericcustomerorderid) > 0.004
        HAVING COUNT(*) > 0
        UNION ALL
        SELECT 'UnresolvedShortages', 'Driver cash shortages waiting to be resolved', COUNT(*), 'urgent'
        FROM genericdrivershortages s
        WHERE lower(s.farmid) = lower(p_farmid) AND s.status = 'Pending'
        HAVING COUNT(*) > 0
    ) a
    ORDER BY CASE a.s WHEN 'urgent' THEN 0 WHEN 'warning' THEN 1 ELSE 2 END, a.t;
$$;

COMMIT;
