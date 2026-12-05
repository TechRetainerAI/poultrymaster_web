-- =============================================================================
-- 571 Emma: Link electronics repairs + trade-ins → genericsales + inventory
--
-- Electronics repairs: when status = 'Collected' (customer paid & picked up),
--   auto-create a genericsales record + deduct repair parts from inventory.
-- Electronics trade-ins: when status = 'Sold' (resold to new buyer),
--   auto-create a genericsales record for the resale price.
--
-- Note: Electronics DEVICES already link to genericsales via the quick-sell
--   flow and device sale SPs. Installments already have saleid. Only repairs
--   and trade-ins were missing the data flow.
-- =============================================================================

-- ===================== 1. ADD genericsaleid COLUMNS =====================

ALTER TABLE genericelectronicsrepairs  ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericelectronicstradeins ADD COLUMN IF NOT EXISTS genericsaleid INT;

-- ===================== 2. ELECTRONICS REPAIR SAVE =====================
-- Preserves: ticket auto-generation (from 554), all existing columns
-- Adds: auto-create sale on status = 'Collected' + deduct parts inventory
-- Uses p_farmid/p_id/p_data/p_by naming (consistent with original 553/554)

CREATE OR REPLACE FUNCTION spelectronics_repair_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_id INT;
    v_ticket TEXT;
    v_sid INT;
    v_amt NUMERIC;
    v_cid INT;
    v_now TIMESTAMP;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicsrepairs SET
            customerid       = (p_data->>'customerid')::int,
            deviceid         = (p_data->>'deviceid')::int,
            devicename       = COALESCE(p_data->>'devicename', devicename),
            brand            = p_data->>'brand',
            model            = p_data->>'model',
            imei             = p_data->>'imei',
            faultdescription = COALESCE(p_data->>'faultdescription', faultdescription),
            diagnosis        = p_data->>'diagnosis',
            status           = COALESCE(p_data->>'status', status),
            priority         = COALESCE(p_data->>'priority', priority),
            estimateddate    = (p_data->>'estimateddate')::date,
            completeddate    = (p_data->>'completeddate')::date,
            collecteddate    = (p_data->>'collecteddate')::date,
            labourcost       = COALESCE((p_data->>'labourcost')::numeric, labourcost),
            totalcharge      = COALESCE((p_data->>'totalcharge')::numeric, totalcharge),
            amountpaid       = COALESCE((p_data->>'amountpaid')::numeric, amountpaid),
            technicianname   = p_data->>'technicianname',
            customername     = p_data->>'customername',
            customerphone    = p_data->>'customerphone',
            notes            = p_data->>'notes',
            updatedat        = NOW()
        WHERE genericelectronicsrepairid = p_id AND farmid = p_farmid;
        v_id := p_id;
    ELSE
        v_ticket := fnelectronics_next_ticket(p_farmid);

        INSERT INTO genericelectronicsrepairs
            (farmid, ticketnumber, customerid, deviceid, devicename, brand, model, imei,
             faultdescription, diagnosis, status, priority, receiveddate,
             estimateddate, labourcost, totalcharge, amountpaid,
             technicianname, customername, customerphone, notes, createdby)
        VALUES
            (p_farmid, v_ticket,
             (p_data->>'customerid')::int,
             (p_data->>'deviceid')::int,
             p_data->>'devicename', p_data->>'brand', p_data->>'model', p_data->>'imei',
             p_data->>'faultdescription', p_data->>'diagnosis',
             COALESCE(p_data->>'status', 'Received'),
             COALESCE(p_data->>'priority', 'Normal'),
             COALESCE((p_data->>'receiveddate')::date, CURRENT_DATE),
             (p_data->>'estimateddate')::date,
             COALESCE((p_data->>'labourcost')::numeric, 0),
             COALESCE((p_data->>'totalcharge')::numeric, 0),
             COALESCE((p_data->>'amountpaid')::numeric, 0),
             p_data->>'technicianname', p_data->>'customername', p_data->>'customerphone',
             p_data->>'notes', p_by)
        RETURNING genericelectronicsrepairid INTO v_id;
    END IF;

    -- === Auto-create sale when repair is collected ===
    IF v_id IS NOT NULL THEN
        SELECT r.totalcharge, r.customerid
        INTO   v_amt, v_cid
        FROM   genericelectronicsrepairs r
        WHERE  r.genericelectronicsrepairid = v_id AND r.farmid = p_farmid
           AND r.status = 'Collected' AND r.genericsaleid IS NULL
           AND r.totalcharge > 0;

        IF v_amt IS NOT NULL THEN
            v_sid := sp_industry_create_sale(
                p_farmid, 'Electronics',
                'Repair ' || COALESCE((SELECT ticketnumber FROM genericelectronicsrepairs WHERE genericelectronicsrepairid = v_id), '#' || v_id),
                v_amt, v_cid, NULL, 1, p_by
            );
            UPDATE genericelectronicsrepairs SET genericsaleid = v_sid
            WHERE genericelectronicsrepairid = v_id AND farmid = p_farmid;

            -- Deduct stock for each repair part that has a product link
            v_now := (now() AT TIME ZONE 'utc');

            INSERT INTO genericstockmovements (
                farmid, genericproductid, movementdate, movementtype, quantity,
                unitcost, referencetype, referenceid, reason,
                createdby, approvedby, approvedat
            )
            SELECT p_farmid, pt.genericproductid, v_now, 'SaleOut', -pt.quantity,
                   p.costprice, 'Sale', v_sid, 'Repair part: ' || pt.partname,
                   p_by, p_by, v_now
            FROM   genericelectronicsrepairparts pt
            JOIN   genericproducts p ON p.genericproductid = pt.genericproductid AND p.farmid = p_farmid
            WHERE  pt.genericelectronicsrepairid = v_id AND pt.farmid = p_farmid
               AND pt.genericproductid IS NOT NULL AND pt.isdeleted = FALSE
               AND p.trackinventory = TRUE;

            UPDATE genericproducts p
            SET    currentstock = p.currentstock - x.qty, updatedat = v_now
            FROM   (SELECT pt.genericproductid, SUM(pt.quantity) AS qty
                    FROM   genericelectronicsrepairparts pt
                    WHERE  pt.genericelectronicsrepairid = v_id AND pt.farmid = p_farmid
                       AND pt.genericproductid IS NOT NULL AND pt.isdeleted = FALSE
                    GROUP  BY pt.genericproductid) x
            WHERE  p.genericproductid = x.genericproductid
               AND p.farmid = p_farmid AND p.trackinventory = TRUE;
        END IF;
    END IF;

    RETURN v_id;
END $fn$;

-- ===================== 3. ELECTRONICS TRADE-IN SAVE =====================
-- Preserves: all existing columns from 553
-- Adds: auto-create sale on status = 'Sold' (resale price as revenue)

CREATE OR REPLACE FUNCTION spelectronics_tradein_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_id INT;
    v_sid INT;
    v_amt NUMERIC;
    v_cid INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE genericelectronicstradeins SET
            customerid     = (p_data->>'customerid')::int,
            devicename     = COALESCE(p_data->>'devicename', devicename),
            brand          = p_data->>'brand',
            model          = p_data->>'model',
            imei           = p_data->>'imei',
            serialnumber   = p_data->>'serialnumber',
            storage        = p_data->>'storage',
            conditiongrade = COALESCE(p_data->>'conditiongrade', conditiongrade),
            conditionnotes = p_data->>'conditionnotes',
            offeredprice   = COALESCE((p_data->>'offeredprice')::numeric, offeredprice),
            resaleprice    = COALESCE((p_data->>'resaleprice')::numeric, resaleprice),
            status         = COALESCE(p_data->>'status', status),
            solddate       = (p_data->>'solddate')::date,
            customername   = p_data->>'customername',
            customerphone  = p_data->>'customerphone',
            notes          = p_data->>'notes',
            updatedat      = NOW()
        WHERE genericelectronicstradeinid = p_id AND farmid = p_farmid;
        v_id := p_id;
    ELSE
        INSERT INTO genericelectronicstradeins
            (farmid, customerid, devicename, brand, model, imei, serialnumber, storage,
             conditiongrade, conditionnotes, offeredprice, resaleprice, status,
             receiveddate, customername, customerphone, notes, createdby)
        VALUES
            (p_farmid,
             (p_data->>'customerid')::int,
             p_data->>'devicename', p_data->>'brand', p_data->>'model',
             p_data->>'imei', p_data->>'serialnumber', p_data->>'storage',
             COALESCE(p_data->>'conditiongrade', 'C'),
             p_data->>'conditionnotes',
             COALESCE((p_data->>'offeredprice')::numeric, 0),
             COALESCE((p_data->>'resaleprice')::numeric, 0),
             COALESCE(p_data->>'status', 'Received'),
             COALESCE((p_data->>'receiveddate')::date, CURRENT_DATE),
             p_data->>'customername', p_data->>'customerphone',
             p_data->>'notes', p_by)
        RETURNING genericelectronicstradeinid INTO v_id;
    END IF;

    -- === Auto-create sale when trade-in is sold ===
    IF v_id IS NOT NULL THEN
        SELECT t.resaleprice, t.customerid
        INTO   v_amt, v_cid
        FROM   genericelectronicstradeins t
        WHERE  t.genericelectronicstradeinid = v_id AND t.farmid = p_farmid
           AND t.status = 'Sold' AND t.genericsaleid IS NULL
           AND t.resaleprice > 0;

        IF v_amt IS NOT NULL THEN
            v_sid := sp_industry_create_sale(
                p_farmid, 'Electronics',
                'Trade-in resale: ' || (SELECT devicename FROM genericelectronicstradeins WHERE genericelectronicstradeinid = v_id),
                v_amt, v_cid, NULL, 1, p_by
            );
            UPDATE genericelectronicstradeins SET genericsaleid = v_sid
            WHERE genericelectronicstradeinid = v_id AND farmid = p_farmid;
        END IF;
    END IF;

    RETURN v_id;
END $fn$;
