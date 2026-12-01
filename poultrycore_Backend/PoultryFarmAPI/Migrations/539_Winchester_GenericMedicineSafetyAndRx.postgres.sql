-- 539_Winchester_GenericMedicineSafetyAndRx.postgres.sql
--
-- Pharmacy: who a medicine is for, and prescriptions marked at the till.
--
--  1. genericmedicines + agegroup, pregnancy, breastfeeding, warnings: set on New medicine /
--     Medicines, shown at the Pharmacy till so the person at the counter can check before selling.
--       agegroup      : Everyone | AdultsOnly | Over12 | ChildrenOnly      (NULL = not set)
--       pregnancy     : Safe | Caution | Avoid                             (NULL = not set)
--       breastfeeding : Safe | Caution | Avoid                             (NULL = not set)
--       warnings      : free text, e.g. "Not with alcohol. Not for asthma patients."
--     spgenericmedicine_save changes these only when the caller sends them, so a screen that does
--     not show them (or an older app) never wipes them.
--  2. spgenericmedicine_list also returns them and the product's description ("what it is for").
--  3. A prescription's patient and prescriber may be left blank: at the till a line is ticked
--     "Prescribed" and the details are optional (user's decision, 30 Nov). The columns become NULL-able.
--
-- Bodies of spgenericmedicine_save / _list / spgenericprescription_create are the LIVE 515 bodies
-- (compared on 30 Nov: identical) with only the marked "539" lines added. No other migration on any
-- branch defines them. Safe to run twice. No BEGIN/COMMIT (RunMigration rule).

-- ---------------------------------------------------------------------------
-- 1. Columns
-- ---------------------------------------------------------------------------
ALTER TABLE genericmedicines ADD COLUMN IF NOT EXISTS agegroup      VARCHAR(20)  NULL;
ALTER TABLE genericmedicines ADD COLUMN IF NOT EXISTS pregnancy     VARCHAR(20)  NULL;
ALTER TABLE genericmedicines ADD COLUMN IF NOT EXISTS breastfeeding VARCHAR(20)  NULL;
ALTER TABLE genericmedicines ADD COLUMN IF NOT EXISTS warnings      VARCHAR(500) NULL;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericmedicines_agegroup') THEN
        ALTER TABLE genericmedicines ADD CONSTRAINT ck_genericmedicines_agegroup
            CHECK (agegroup IS NULL OR agegroup IN ('Everyone', 'AdultsOnly', 'Over12', 'ChildrenOnly'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericmedicines_pregnancy') THEN
        ALTER TABLE genericmedicines ADD CONSTRAINT ck_genericmedicines_pregnancy
            CHECK (pregnancy IS NULL OR pregnancy IN ('Safe', 'Caution', 'Avoid'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericmedicines_breastfeeding') THEN
        ALTER TABLE genericmedicines ADD CONSTRAINT ck_genericmedicines_breastfeeding
            CHECK (breastfeeding IS NULL OR breastfeeding IN ('Safe', 'Caution', 'Avoid'));
    END IF;
END $$;

-- Patient and prescriber are optional on a prescription (539).
ALTER TABLE genericprescriptions ALTER COLUMN patientname   DROP NOT NULL;
ALTER TABLE genericprescriptions ALTER COLUMN prescribername DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Medicines list (515 body + 539 fields)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericmedicine_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $fn$
    WITH r AS (SELECT * FROM fngenericproductbatch_rows(p_farmid, NULL)),
    bs AS (
        SELECT r.genericproductid,
               SUM(r.quantityremaining) AS inbatches,
               SUM(r.quantityremaining) FILTER (WHERE r.expirydate < CURRENT_DATE) AS expiredqty,
               MIN(r.expirydate) FILTER (WHERE r.quantityremaining > 0 AND r.expirydate >= CURRENT_DATE) AS nearestexpiry,
               COUNT(*) FILTER (WHERE r.quantityremaining > 0) AS batchcount
        FROM r GROUP BY r.genericproductid
    )
    SELECT COALESCE(jsonb_agg(x.j ORDER BY x.name), '[]'::jsonb)
    FROM (
        SELECT lower(p.productname) AS name, jsonb_build_object(
            'genericProductId',  p.genericproductid,
            'productName',       p.productname,
            'sku',               p.sku,
            'barcode',           p.barcode,
            'categoryName',      c.name,
            'baseUnit',          COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit'),
            'sellingPrice',      COALESCE(p.sellingprice, 0),
            'costPrice',         COALESCE(p.costprice, 0),
            'currentStock',      COALESCE(p.currentstock, 0),
            'minimumStockAlert', COALESCE(p.minimumstockalert, 0),
            'trackInventory',    COALESCE(p.trackinventory, TRUE),
            'isActive',          COALESCE(p.isactive, TRUE),
            'isMedicine',        m.genericproductid IS NOT NULL,
            'genericName',       m.genericname,
            'strength',          m.strength,
            'dosageForm',        m.dosageform,
            'medicineClass',     COALESCE(m.medicineclass, 'C'),
            'fdaRegNo',          m.fdaregno,
            'manufacturer',      m.manufacturer,
            'storageNote',       m.storagenote,
            'isControlled',      COALESCE(m.iscontrolled, FALSE),
            'description',       p.description,      -- 539
            'ageGroup',          m.agegroup,         -- 539
            'pregnancy',         m.pregnancy,        -- 539
            'breastfeeding',     m.breastfeeding,    -- 539
            'warnings',          m.warnings,         -- 539
            'packs', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                           'genericProductPackId', k.genericproductpackid,
                           'packName', k.packname,
                           'unitsPerPack', k.unitsperpack,
                           'sellingPrice', k.sellingprice) ORDER BY k.unitsperpack)
                FROM genericproductpacks k
                WHERE k.farmid = p_farmid AND k.genericproductid = p.genericproductid AND k.isactive), '[]'::jsonb),
            'expiredQty',        COALESCE(bs.expiredqty, 0),
            'unbatchedQty',      GREATEST(COALESCE(p.currentstock, 0), 0) - COALESCE(bs.inbatches, 0),
            'nearestExpiry',     bs.nearestexpiry,
            'batchCount',        COALESCE(bs.batchcount, 0)
        ) AS j
        FROM genericproducts p
        LEFT JOIN genericproductcategories c ON c.genericproductcategoryid = p.genericproductcategoryid
        LEFT JOIN genericmedicines m ON m.genericproductid = p.genericproductid AND m.farmid = p_farmid
        LEFT JOIN bs ON bs.genericproductid = p.genericproductid
        WHERE p.farmid = p_farmid AND p.isdeleted = FALSE
          AND COALESCE(p."ItemType", 'Product') <> 'SupplyItem'
    ) x;
$fn$;

-- ---------------------------------------------------------------------------
-- 3. Medicine save (515 body + 539 fields, changed only when sent)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericmedicine_save(p_farmid TEXT, p_productid INT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE
    v_base  TEXT;
    v_class TEXT;
    v_pack  JSONB;
    v_name  TEXT;
    v_units NUMERIC;
    v_price NUMERIC;
    v_id    INT;
    v_keep  INT[] := '{}';
    v_age   TEXT := NULLIF(trim(p_data->>'ageGroup'), '');        -- 539
    v_preg  TEXT := NULLIF(trim(p_data->>'pregnancy'), '');       -- 539
    v_bf    TEXT := NULLIF(trim(p_data->>'breastfeeding'), '');   -- 539
BEGIN
    SELECT COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit') INTO v_base
    FROM genericproducts p
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.isdeleted = FALSE;
    IF v_base IS NULL THEN
        RAISE EXCEPTION 'Product % was not found.', p_productid;
    END IF;

    v_class := upper(COALESCE(NULLIF(trim(p_data->>'medicineClass'), ''), 'C'));
    IF v_class NOT IN ('A', 'B', 'C') THEN
        RAISE EXCEPTION 'Medicine class must be A, B or C.';
    END IF;

    -- 539: who it is for.
    IF v_age IS NOT NULL AND v_age NOT IN ('Everyone', 'AdultsOnly', 'Over12', 'ChildrenOnly') THEN
        RAISE EXCEPTION 'Who it is for must be Everyone, Adults only, Adults and children over 12, or Children only.';
    END IF;
    IF v_preg IS NOT NULL AND v_preg NOT IN ('Safe', 'Caution', 'Avoid') THEN
        RAISE EXCEPTION 'Pregnancy must be Safe, Caution or Avoid.';
    END IF;
    IF v_bf IS NOT NULL AND v_bf NOT IN ('Safe', 'Caution', 'Avoid') THEN
        RAISE EXCEPTION 'Breastfeeding must be Safe, Caution or Avoid.';
    END IF;

    INSERT INTO genericmedicines AS m (genericproductid, farmid, genericname, strength, dosageform, medicineclass,
                                      fdaregno, manufacturer, storagenote, iscontrolled, updatedby,
                                      agegroup, pregnancy, breastfeeding, warnings)                       -- 539
    VALUES (p_productid, p_farmid,
            NULLIF(trim(p_data->>'genericName'), ''), NULLIF(trim(p_data->>'strength'), ''),
            NULLIF(trim(p_data->>'dosageForm'), ''), v_class,
            NULLIF(trim(p_data->>'fdaRegNo'), ''), NULLIF(trim(p_data->>'manufacturer'), ''),
            NULLIF(trim(p_data->>'storageNote'), ''), COALESCE((p_data->>'isControlled')::boolean, FALSE), p_by,
            v_age, v_preg, v_bf, NULLIF(trim(p_data->>'warnings'), ''))                                -- 539
    ON CONFLICT (genericproductid) DO UPDATE
        SET genericname = EXCLUDED.genericname, strength = EXCLUDED.strength, dosageform = EXCLUDED.dosageform,
            medicineclass = EXCLUDED.medicineclass, fdaregno = EXCLUDED.fdaregno, manufacturer = EXCLUDED.manufacturer,
            storagenote = EXCLUDED.storagenote, iscontrolled = EXCLUDED.iscontrolled,
            -- 539: only when the caller sent them.
            agegroup      = CASE WHEN p_data ? 'ageGroup'      THEN EXCLUDED.agegroup      ELSE m.agegroup END,
            pregnancy     = CASE WHEN p_data ? 'pregnancy'     THEN EXCLUDED.pregnancy     ELSE m.pregnancy END,
            breastfeeding = CASE WHEN p_data ? 'breastfeeding' THEN EXCLUDED.breastfeeding ELSE m.breastfeeding END,
            warnings      = CASE WHEN p_data ? 'warnings'      THEN EXCLUDED.warnings      ELSE m.warnings END,
            updatedby = EXCLUDED.updatedby, updatedat = now() AT TIME ZONE 'utc';

    -- A medicine always tracks expiry (363 flag, read by the Inventory page).
    UPDATE genericproducts p SET trackexpiry = TRUE
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.trackexpiry = FALSE;

    IF p_data ? 'packs' THEN
        FOR v_pack IN SELECT value FROM jsonb_array_elements(COALESCE(p_data->'packs', '[]'::jsonb)) LOOP
            v_name  := NULLIF(trim(v_pack->>'packName'), '');
            CONTINUE WHEN v_name IS NULL;
            v_units := NULLIF(v_pack->>'unitsPerPack', '')::numeric;
            v_price := COALESCE(NULLIF(v_pack->>'sellingPrice', '')::numeric, 0);
            IF lower(v_name) = lower(v_base) THEN
                RAISE EXCEPTION 'A pack cannot have the same name as the base unit (%).', v_base;
            END IF;
            IF v_units IS NULL OR v_units <= 0 THEN
                RAISE EXCEPTION 'Say how many % are in one %.', v_base, v_name;
            END IF;
            IF v_price < 0 THEN
                RAISE EXCEPTION 'The price of a % cannot be below zero.', v_name;
            END IF;

            INSERT INTO genericproductpacks AS k (farmid, genericproductid, packname, unitsperpack, sellingprice, isactive)
            VALUES (p_farmid, p_productid, v_name, v_units, v_price, TRUE)
            ON CONFLICT (farmid, genericproductid, packname) DO UPDATE
                SET unitsperpack = EXCLUDED.unitsperpack, sellingprice = EXCLUDED.sellingprice,
                    isactive = TRUE, updatedat = now() AT TIME ZONE 'utc'
            RETURNING k.genericproductpackid INTO v_id;
            v_keep := v_keep || v_id;

            -- The product's own unit conversion (364): Purchases and Sales offer the pack.
            INSERT INTO genericuomconversions AS u (farmid, genericproductid, fromunit, tounit, conversionfactor, isactive)
            VALUES (p_farmid, p_productid, v_name, v_base, v_units, TRUE)
            ON CONFLICT ON CONSTRAINT uq_genericuomconversions_product DO UPDATE
                SET conversionfactor = EXCLUDED.conversionfactor, isactive = TRUE, updatedat = NOW();
        END LOOP;

        UPDATE genericproductpacks k SET isactive = FALSE, updatedat = now() AT TIME ZONE 'utc'
        WHERE k.farmid = p_farmid AND k.genericproductid = p_productid AND k.isactive
          AND NOT (k.genericproductpackid = ANY (v_keep));
    END IF;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Prescription: patient and prescriber optional (515 body, two checks removed by 539)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericprescription_create(p_farmid TEXT, p_data JSONB, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_id     INT;
    v_saleid INT := NULLIF(p_data->>'genericSaleId', '')::int;
BEGIN
    -- 539: patient and prescriber names are optional (the till marks the medicine "Prescribed").
    IF v_saleid IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM genericsales s WHERE s.genericsaleid = v_saleid AND s.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Sale % was not found.', v_saleid;
    END IF;

    INSERT INTO genericprescriptions (farmid, genericsaleid, prescriptiondate, patientname, patientphone,
                                      prescribername, prescriberfacility, prescriptionref, notes, createdby)
    VALUES (p_farmid, v_saleid, COALESCE(NULLIF(p_data->>'prescriptionDate', '')::date, CURRENT_DATE),
            NULLIF(trim(p_data->>'patientName'), ''), NULLIF(trim(p_data->>'patientPhone'), ''),
            NULLIF(trim(p_data->>'prescriberName'), ''), NULLIF(trim(p_data->>'prescriberFacility'), ''),
            NULLIF(trim(p_data->>'prescriptionRef'), ''), NULLIF(trim(p_data->>'notes'), ''), p_by)
    RETURNING genericprescriptionid INTO v_id;

    INSERT INTO genericprescriptionitems (genericprescriptionid, farmid, genericproductid, medicinename, quantity, unit, directions)
    SELECT v_id, p_farmid, NULLIF(it->>'genericProductId', '')::int,
           COALESCE(NULLIF(trim(it->>'medicineName'), ''), '(medicine)'),
           COALESCE(NULLIF(it->>'quantity', '')::numeric, 0),
           NULLIF(trim(it->>'unit'), ''), NULLIF(trim(it->>'directions'), '')
    FROM jsonb_array_elements(COALESCE(p_data->'items', '[]'::jsonb)) it;

    RETURN v_id;
END
$fn$;
