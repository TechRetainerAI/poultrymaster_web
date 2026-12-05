-- ============================================================================
-- 554  Electronics shop enhancements
--
-- 1. Add ticketnumber to repairs (auto-generated REP-YYYYMMDD-NNN)
-- 2. Add quick-sell function for devices
-- 3. Add more income/expense category seeds
-- ============================================================================

-- ===================== SCHEMA CHANGES =====================

-- Ticket number on repairs
ALTER TABLE genericelectronicsrepairs
    ADD COLUMN IF NOT EXISTS ticketnumber VARCHAR(50) NULL;

CREATE UNIQUE INDEX IF NOT EXISTS ix_electronicsrepairs_ticket
    ON genericelectronicsrepairs (farmid, ticketnumber) WHERE ticketnumber IS NOT NULL;

-- ===================== TICKET NUMBER GENERATOR =====================

-- Generates REP-YYYYMMDD-NNN where NNN is a daily sequence per farm
CREATE OR REPLACE FUNCTION fnelectronics_next_ticket(p_farmid TEXT)
RETURNS TEXT LANGUAGE plpgsql AS $fn$
DECLARE
    v_today TEXT := TO_CHAR(CURRENT_DATE, 'YYYYMMDD');
    v_seq   INT;
BEGIN
    SELECT COALESCE(MAX(
        CASE WHEN ticketnumber LIKE 'REP-' || v_today || '-%'
             THEN NULLIF(SPLIT_PART(ticketnumber, '-', 3), '')::int
             ELSE 0 END
    ), 0) + 1 INTO v_seq
    FROM genericelectronicsrepairs
    WHERE farmid = p_farmid AND ticketnumber LIKE 'REP-' || v_today || '-%';

    RETURN 'REP-' || v_today || '-' || LPAD(v_seq::text, 3, '0');
END $fn$;

-- ===================== UPDATE REPAIR SAVE TO INCLUDE TICKET =====================

-- Replace the repair save function to auto-assign ticket on create
CREATE OR REPLACE FUNCTION spelectronics_repair_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE v_id INT; v_ticket TEXT;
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
        RETURN p_id;
    ELSE
        -- Auto-generate ticket number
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
        RETURN v_id;
    END IF;
END $fn$;

-- Update repair list to include ticket number (already returns all columns via row_to_jsonb,
-- but let's make sure the query is correct with the new column)
CREATE OR REPLACE FUNCTION spelectronics_repair_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $fn$
BEGIN
    RETURN COALESCE((
        SELECT jsonb_agg(row_to_jsonb(r) ORDER BY
            CASE r.status
                WHEN 'Received' THEN 1 WHEN 'Diagnosing' THEN 2
                WHEN 'AwaitingParts' THEN 3 WHEN 'Repairing' THEN 4
                WHEN 'Ready' THEN 5 ELSE 6 END,
            r.receiveddate DESC)
        FROM (
            SELECT rp.*,
                   c.customername AS "customerName",
                   c.phone AS "customerPhoneLinked",
                   COALESCE((
                       SELECT jsonb_agg(row_to_jsonb(pt) ORDER BY pt.createdat)
                       FROM genericelectronicsrepairparts pt
                       WHERE pt.genericelectronicsrepairid = rp.genericelectronicsrepairid
                         AND pt.isdeleted = FALSE
                   ), '[]'::jsonb) AS parts
            FROM genericelectronicsrepairs rp
            LEFT JOIN genericcustomers c ON c.genericcustomerid = rp.customerid AND c.farmid = rp.farmid
            WHERE rp.farmid = p_farmid AND rp.isdeleted = FALSE
        ) r
    ), '[]'::jsonb);
END $fn$;

-- ===================== QUICK SELL DEVICE =====================

CREATE OR REPLACE FUNCTION spelectronics_device_quick_sell(
    p_farmid TEXT, p_deviceid INT, p_sellingprice NUMERIC,
    p_customername TEXT DEFAULT NULL, p_customerphone TEXT DEFAULT NULL,
    p_paymentmethod TEXT DEFAULT 'Cash', p_by TEXT DEFAULT NULL
) RETURNS JSONB LANGUAGE plpgsql AS $fn$
DECLARE v_device RECORD;
BEGIN
    SELECT * INTO v_device FROM genericelectronicsdevices
    WHERE genericelectronicsdeviceid = p_deviceid AND farmid = p_farmid AND isdeleted = FALSE;

    IF v_device IS NULL THEN
        RAISE EXCEPTION 'Device not found';
    END IF;
    IF v_device.status != 'InStock' AND v_device.status != 'Reserved' THEN
        RAISE EXCEPTION 'Device is not available for sale (current status: %)', v_device.status;
    END IF;

    UPDATE genericelectronicsdevices SET
        status       = 'Sold',
        sellingprice = p_sellingprice,
        solddate     = CURRENT_DATE,
        updatedat    = NOW()
    WHERE genericelectronicsdeviceid = p_deviceid AND farmid = p_farmid;

    RETURN jsonb_build_object(
        'deviceid', p_deviceid,
        'devicename', v_device.devicename,
        'imei', v_device.imei,
        'costprice', v_device.costprice,
        'sellingprice', p_sellingprice,
        'profit', p_sellingprice - v_device.costprice,
        'solddate', CURRENT_DATE
    );
END $fn$;

-- ===================== ADDITIONAL SEEDED CATEGORIES =====================
-- These are added via the apply_extended function. We'll create a helper
-- that adds them to existing ElectronicsShop farms too.

CREATE OR REPLACE FUNCTION spelectronics_seed_extra_categories(p_farmid TEXT)
RETURNS VOID LANGUAGE plpgsql AS $fn$
BEGIN
    -- Extra income categories
    INSERT INTO genericservicecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES
        ('SIM Card & Airtime Sales'),
        ('Unlocking Services'),
        ('Software & Data Recovery'),
        ('Screen Protector Installation'),
        ('Insurance Commission')
    ) v(name)
    WHERE NOT EXISTS (
        SELECT 1 FROM genericservicecategories sc
        WHERE sc.farmid = p_farmid AND sc.name = v.name AND sc.isdeleted = FALSE
    );

    -- Extra expense categories
    INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
    SELECT p_farmid, v.name, TRUE, FALSE, NOW(), NOW()
    FROM (VALUES
        ('Trade-in Device Costs'),
        ('Device Insurance Premiums'),
        ('Testing Equipment'),
        ('SIM & Airtime Stock'),
        ('Software Licenses & Tools')
    ) v(name)
    WHERE NOT EXISTS (
        SELECT 1 FROM genericexpensecategories ec
        WHERE ec.farmid = p_farmid AND ec.name = v.name AND ec.isdeleted = FALSE
    );
END $fn$;

-- Seed extra categories for ALL existing ElectronicsShop farms
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN
        SELECT farmid FROM genericcompanyprofiles
        WHERE genericindustrytemplate = 'ElectronicsShop'
    LOOP
        PERFORM spelectronics_seed_extra_categories(r.farmid);
    END LOOP;
END $$;

-- ===================== BACKFILL TICKET NUMBERS =====================
-- Assign ticket numbers to any existing repairs that don't have one

DO $$
DECLARE r RECORD; v_seq INT; v_today TEXT;
BEGIN
    FOR r IN
        SELECT genericelectronicsrepairid, farmid, createdat
        FROM genericelectronicsrepairs
        WHERE ticketnumber IS NULL AND isdeleted = FALSE
        ORDER BY createdat
    LOOP
        v_today := TO_CHAR(r.createdat::date, 'YYYYMMDD');
        SELECT COALESCE(MAX(
            CASE WHEN ticketnumber LIKE 'REP-' || v_today || '-%'
                 THEN NULLIF(SPLIT_PART(ticketnumber, '-', 3), '')::int
                 ELSE 0 END
        ), 0) + 1 INTO v_seq
        FROM genericelectronicsrepairs
        WHERE farmid = r.farmid AND ticketnumber LIKE 'REP-' || v_today || '-%';

        UPDATE genericelectronicsrepairs
        SET ticketnumber = 'REP-' || v_today || '-' || LPAD(v_seq::text, 3, '0')
        WHERE genericelectronicsrepairid = r.genericelectronicsrepairid;
    END LOOP;
END $$;
