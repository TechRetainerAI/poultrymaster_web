-- =============================================================================
-- 721_Gyimah_ProductVariants.postgres.sql
-- Generic Phase 3: product families, reusable attributes and variants.
--
-- Design
--   * A product family (the "parent") is its OWN record, genericproductfamilies.
--     It is never a genericproducts row, so nothing can ever be bought, sold,
--     counted or costed against it. Every variant is an ordinary genericproducts
--     row (existing ids are kept when products are grouped), linked by
--     genericproducts.genericproductfamilyid.
--   * A variant's identity inside its family is variantkey = its variant-defining
--     attribute value ids, sorted by attribute id ("12:40|15:52"). Display text is
--     never part of the identity, so renaming "Dark Blue" to "Navy" changes no
--     identity. One unique index stops two variants (active or archived) with the
--     same combination in one family.
--   * Inheritance: genericproductinherits lists the fields a variant takes from
--     its family. A family default change is written through to inheriting
--     variants (after a preview); every other field is the variant's own value.
--     Editing an inherited field on the product to a different value makes it an
--     override automatically (trigger). Structural fields (tracking, unit) are
--     never changed on a variant holding stock: that variant keeps its own value.
--   * No money, no stock, no movement is ever written here.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericproductattributes (
    attributeid  serial PRIMARY KEY,
    farmid       text NOT NULL,
    name         text NOT NULL,
    kind         text NOT NULL DEFAULT 'Text' CHECK (kind IN ('Text', 'Number', 'Measure', 'Color')),
    unit         text,
    isvariant    boolean NOT NULL DEFAULT true,
    status       text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Archived')),
    sortorder    integer NOT NULL DEFAULT 0,
    createdby    text,
    createdat    timestamptz NOT NULL DEFAULT now(),
    updatedby    text,
    updatedat    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericproductattributes_name ON genericproductattributes (farmid, lower(name));

CREATE TABLE IF NOT EXISTS genericproductattributevalues (
    valueid      serial PRIMARY KEY,
    attributeid  integer NOT NULL REFERENCES genericproductattributes (attributeid),
    farmid       text NOT NULL,
    label        text NOT NULL,
    numvalue     numeric,
    colorhex     text,
    sortorder    integer NOT NULL DEFAULT 0,
    status       text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Archived')),
    createdby    text,
    createdat    timestamptz NOT NULL DEFAULT now(),
    updatedat    timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericproductattributevalues_label ON genericproductattributevalues (attributeid, lower(label));
CREATE INDEX IF NOT EXISTS ix_genericproductattributevalues_farm ON genericproductattributevalues (farmid);

CREATE TABLE IF NOT EXISTS genericproductfamilies (
    familyid                 serial PRIMARY KEY,
    farmid                   text NOT NULL,
    name                     text NOT NULL,
    brand                    text,
    description              text,
    genericproductcategoryid integer,
    imageurl                 text,
    status                   text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Archived')),
    defaults                 jsonb NOT NULL DEFAULT '{}'::jsonb,
    createdby                text,
    createdat                timestamptz NOT NULL DEFAULT now(),
    updatedby                text,
    updatedat                timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericproductfamilies_name ON genericproductfamilies (farmid, lower(name));

CREATE TABLE IF NOT EXISTS genericproductfamilyattributes (
    familyid     integer NOT NULL REFERENCES genericproductfamilies (familyid) ON DELETE CASCADE,
    attributeid  integer NOT NULL REFERENCES genericproductattributes (attributeid),
    sortorder    integer NOT NULL DEFAULT 0,
    PRIMARY KEY (familyid, attributeid)
);

ALTER TABLE genericproducts ADD COLUMN IF NOT EXISTS genericproductfamilyid integer REFERENCES genericproductfamilies (familyid);
ALTER TABLE genericproducts ADD COLUMN IF NOT EXISTS variantkey text;
ALTER TABLE genericproducts ADD COLUMN IF NOT EXISTS purchaseblocked boolean NOT NULL DEFAULT false;
ALTER TABLE genericproducts ADD COLUMN IF NOT EXISTS salesblocked boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS ix_genericproducts_family ON genericproducts (genericproductfamilyid) WHERE genericproductfamilyid IS NOT NULL;
-- one product per combination per family, archived ones included (reactivate instead of duplicating)
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericproducts_variantkey ON genericproducts (genericproductfamilyid, variantkey)
    WHERE genericproductfamilyid IS NOT NULL AND variantkey IS NOT NULL AND isdeleted IS NOT TRUE;
CREATE INDEX IF NOT EXISTS ix_genericproducts_barcode ON genericproducts (farmid, barcode) WHERE barcode IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericproductvariantvalues (
    genericproductid integer NOT NULL REFERENCES genericproducts (genericproductid),
    attributeid      integer NOT NULL REFERENCES genericproductattributes (attributeid),
    valueid          integer NOT NULL REFERENCES genericproductattributevalues (valueid),
    farmid           text NOT NULL,
    PRIMARY KEY (genericproductid, attributeid)
);
CREATE INDEX IF NOT EXISTS ix_genericproductvariantvalues_value ON genericproductvariantvalues (valueid);

CREATE TABLE IF NOT EXISTS genericproductinherits (
    genericproductid integer NOT NULL REFERENCES genericproducts (genericproductid),
    field            text NOT NULL CHECK (field IN ('name', 'category', 'description', 'image', 'costPrice', 'sellingPrice',
                                                    'reorderLevel', 'unit', 'tracking', 'costing', 'recognition',
                                                    'salesTax', 'purchaseTax', 'recoverability')),
    farmid           text NOT NULL,
    PRIMARY KEY (genericproductid, field)
);

-- membership history: effective-dated (at), so "family as of a date" can be answered
CREATE TABLE IF NOT EXISTS genericproductfamilyhistory (
    historyid        serial PRIMARY KEY,
    farmid           text NOT NULL,
    genericproductid integer,
    familyid         integer,
    fromfamilyid     integer,
    action           text NOT NULL,
    variantkey       text,
    snapshot         jsonb,
    note             text,
    at               timestamptz NOT NULL DEFAULT now(),
    by               text
);
CREATE INDEX IF NOT EXISTS ix_genericproductfamilyhistory_product ON genericproductfamilyhistory (genericproductid, at);
CREATE INDEX IF NOT EXISTS ix_genericproductfamilyhistory_family ON genericproductfamilyhistory (familyid, at);

-- repeat-safe requests (a double click or a retried request returns the first result)
CREATE TABLE IF NOT EXISTS genericproductfamilyrequests (
    farmid     text NOT NULL,
    requestkey text NOT NULL,
    result     jsonb NOT NULL,
    at         timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (farmid, requestkey)
);

-- ---------------------------------------------------------------------------
-- 2. Small helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericvariant_inheritable() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$
    SELECT ARRAY['name', 'category', 'description', 'image', 'costPrice', 'sellingPrice', 'reorderLevel', 'unit',
                 'tracking', 'costing', 'recognition', 'salesTax', 'purchaseTax', 'recoverability']
$$;

-- the variant's label: its variant-defining values in the family's attribute order
CREATE OR REPLACE FUNCTION fngenericvariant_label(p_productid integer) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT string_agg(v.label, ' / ' ORDER BY COALESCE(fa.sortorder, 999), a.sortorder, a.attributeid)
    FROM genericproductvariantvalues vv
    JOIN genericproductattributes a ON a.attributeid = vv.attributeid
    JOIN genericproductattributevalues v ON v.valueid = vv.valueid
    JOIN genericproducts p ON p.genericproductid = vv.genericproductid
    LEFT JOIN genericproductfamilyattributes fa ON fa.familyid = p.genericproductfamilyid AND fa.attributeid = vv.attributeid
    WHERE vv.genericproductid = p_productid AND a.isvariant
$$;

CREATE OR REPLACE FUNCTION fngenericvariant_values(p_productid integer) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('attributeId', a.attributeid, 'attribute', a.name, 'valueId', v.valueid,
                                                 'label', v.label, 'colorHex', v.colorhex, 'isVariant', a.isvariant)
                              ORDER BY COALESCE(fa.sortorder, 999), a.sortorder, a.attributeid), '[]'::jsonb)
    FROM genericproductvariantvalues vv
    JOIN genericproductattributes a ON a.attributeid = vv.attributeid
    JOIN genericproductattributevalues v ON v.valueid = vv.valueid
    JOIN genericproducts p ON p.genericproductid = vv.genericproductid
    LEFT JOIN genericproductfamilyattributes fa ON fa.familyid = p.genericproductfamilyid AND fa.attributeid = vv.attributeid
    WHERE vv.genericproductid = p_productid
$$;

CREATE OR REPLACE FUNCTION fngenericvariant_keyof(p_productid integer) RETURNS text
LANGUAGE sql STABLE AS $$
    SELECT string_agg(vv.attributeid::text || ':' || vv.valueid::text, '|' ORDER BY vv.attributeid)
    FROM genericproductvariantvalues vv
    JOIN genericproductattributes a ON a.attributeid = vv.attributeid AND a.isvariant
    WHERE vv.genericproductid = p_productid
$$;

-- does the product carry any stock, layers or history? (structural changes are refused then)
CREATE OR REPLACE FUNCTION fngenericvariant_hasstock(p_productid integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericproducts p WHERE p.genericproductid = p_productid AND abs(COALESCE(p.currentstock, 0)) > 0.0005)
        OR EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericproductid = p_productid AND l.remainingquantity > 0.0005)
$$;
CREATE OR REPLACE FUNCTION fngenericvariant_hasactivity(p_productid integer) RETURNS boolean
LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericstockmovements m WHERE m.genericproductid = p_productid)
        OR EXISTS (SELECT 1 FROM genericsaleitems i WHERE i.genericproductid = p_productid)
        OR EXISTS (SELECT 1 FROM genericpurchaseitems i WHERE i.genericproductid = p_productid)
$$;

CREATE OR REPLACE FUNCTION fngenericvariant_family(p_farmid text, p_familyid integer, p_lock boolean DEFAULT false)
RETURNS genericproductfamilies LANGUAGE plpgsql AS $$
DECLARE f genericproductfamilies%ROWTYPE;
BEGIN
    IF p_lock THEN PERFORM pg_advisory_xact_lock(hashtext('genericfamily:' || p_farmid || ':' || p_familyid)); END IF;
    SELECT * INTO f FROM genericproductfamilies WHERE familyid = p_familyid AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'FamilyNotFound: That product family was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN f;
END $$;

-- A product's current value for one inheritable field, as jsonb (to compare with a family default).
CREATE OR REPLACE FUNCTION fngenericvariant_fieldvalue(p_productid integer, p_field text) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE p genericproducts%ROWTYPE; t record;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid;
    IF p_field IN ('salesTax', 'purchaseTax', 'recoverability') THEN
        SELECT * INTO t FROM genericproducttaxconfigs c WHERE c.genericproductid = p_productid AND lower(c.farmid) = lower(p.farmid);
    END IF;
    RETURN CASE p_field
        WHEN 'name'         THEN to_jsonb(p.productname)
        WHEN 'category'     THEN to_jsonb(p.genericproductcategoryid)
        WHEN 'description'  THEN to_jsonb(p.description)
        WHEN 'image'        THEN to_jsonb(p.imageurl)
        WHEN 'costPrice'    THEN to_jsonb(p.costprice)
        WHEN 'sellingPrice' THEN to_jsonb(p.sellingprice)
        WHEN 'reorderLevel' THEN to_jsonb(p.minimumstockalert)
        WHEN 'unit'         THEN to_jsonb(p.unitofmeasure)
        WHEN 'tracking'     THEN to_jsonb(COALESCE(p.trackingmethod, 'Quantity'))
        WHEN 'costing'      THEN to_jsonb(COALESCE(p.costingmethod, 'DEFAULT'))
        WHEN 'recognition'  THEN to_jsonb(COALESCE(p.recognitionpolicy, 'DEFAULT'))
        WHEN 'salesTax'     THEN CASE WHEN t IS NULL THEN jsonb_build_object('mode', 'CompanyDefault')
                                      ELSE jsonb_strip_nulls(jsonb_build_object('mode', COALESCE(t.salestaxmode, 'CompanyDefault'),
                                           'profileId', t.salestaxprofileid, 'rate', t.salescustomrate)) END
        WHEN 'purchaseTax'  THEN CASE WHEN t IS NULL THEN jsonb_build_object('mode', 'CompanyDefault')
                                      ELSE jsonb_strip_nulls(jsonb_build_object('mode', COALESCE(t.purchasetaxmode, 'CompanyDefault'),
                                           'profileId', t.purchasetaxprofileid, 'rate', t.purchasecustomrate)) END
        WHEN 'recoverability' THEN CASE WHEN t IS NULL THEN jsonb_build_object('mode', 'CompanyDefault')
                                      ELSE jsonb_strip_nulls(jsonb_build_object('mode', COALESCE(t.recoverabilitymode, 'CompanyDefault'),
                                           'percent', t.recoverypercent)) END
    END;
END $$;

-- The value a family default gives one variant. 'name' is computed: family name + the variant's values.
CREATE OR REPLACE FUNCTION fngenericvariant_familyvalue(p_family genericproductfamilies, p_productid integer, p_field text) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE d jsonb := COALESCE(p_family.defaults, '{}'::jsonb); v_label text;
BEGIN
    IF p_field = 'name' THEN
        v_label := fngenericvariant_label(p_productid);
        RETURN to_jsonb(btrim(p_family.name || COALESCE(' ' || v_label, '')));
    ELSIF p_field = 'category' THEN
        RETURN CASE WHEN p_family.genericproductcategoryid IS NULL THEN NULL ELSE to_jsonb(p_family.genericproductcategoryid) END;
    ELSIF p_field = 'description' THEN
        RETURN CASE WHEN p_family.description IS NULL THEN NULL ELSE to_jsonb(p_family.description) END;
    ELSIF p_field = 'image' THEN
        RETURN CASE WHEN p_family.imageurl IS NULL THEN NULL ELSE to_jsonb(p_family.imageurl) END;
    END IF;
    RETURN CASE WHEN d ? p_field AND jsonb_typeof(d->p_field) <> 'null' THEN d->p_field ELSE NULL END;
END $$;

-- Why a family value cannot be written onto this variant now (NULL = it can).
CREATE OR REPLACE FUNCTION fngenericvariant_blockreason(p_productid integer, p_field text, p_new jsonb) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE p genericproducts%ROWTYPE;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid;
    IF p_field = 'tracking' AND COALESCE(p.trackingmethod, 'Quantity') IS DISTINCT FROM (p_new #>> '{}') THEN
        IF fngenericvariant_hasstock(p_productid) THEN
            RETURN 'It has stock. Use Convert tracking on this variant, or change it once its stock is zero.';
        END IF;
        IF (p_new #>> '{}') <> 'Quantity' AND p.trackinventory IS FALSE THEN
            RETURN 'Stock tracking is off for this variant.';
        END IF;
    ELSIF p_field = 'unit' AND p.unitofmeasure IS DISTINCT FROM (p_new #>> '{}') THEN
        IF fngenericvariant_hasactivity(p_productid) THEN
            RETURN 'It already has stock movements, purchases or sales in ' || COALESCE(p.unitofmeasure, 'its unit') || '.';
        END IF;
    END IF;
    RETURN NULL;
END $$;

-- Write one family value onto a variant through the product's own setting functions.
CREATE OR REPLACE FUNCTION fngenericvariant_applyfield(p_farmid text, p_productid integer, p_field text, p_value jsonb, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_txt text := p_value #>> '{}'; t record; v_tax jsonb;
BEGIN
    IF p_value IS NULL THEN RETURN; END IF;
    IF p_field = 'name' THEN
        UPDATE genericproducts SET productname = v_txt, updatedat = now() AT TIME ZONE 'utc', updatedby = p_by WHERE genericproductid = p_productid AND productname IS DISTINCT FROM v_txt;
    ELSIF p_field = 'category' THEN
        UPDATE genericproducts SET genericproductcategoryid = v_txt::integer WHERE genericproductid = p_productid AND genericproductcategoryid IS DISTINCT FROM v_txt::integer;
    ELSIF p_field = 'description' THEN
        UPDATE genericproducts SET description = v_txt WHERE genericproductid = p_productid AND description IS DISTINCT FROM v_txt;
    ELSIF p_field = 'image' THEN
        UPDATE genericproducts SET imageurl = v_txt WHERE genericproductid = p_productid AND imageurl IS DISTINCT FROM v_txt;
    ELSIF p_field = 'costPrice' THEN
        UPDATE genericproducts SET costprice = v_txt::numeric WHERE genericproductid = p_productid AND costprice IS DISTINCT FROM v_txt::numeric;
    ELSIF p_field = 'sellingPrice' THEN
        UPDATE genericproducts SET sellingprice = v_txt::numeric WHERE genericproductid = p_productid AND sellingprice IS DISTINCT FROM v_txt::numeric;
    ELSIF p_field = 'reorderLevel' THEN
        UPDATE genericproducts SET minimumstockalert = v_txt::numeric WHERE genericproductid = p_productid AND minimumstockalert IS DISTINCT FROM v_txt::numeric;
    ELSIF p_field = 'unit' THEN
        UPDATE genericproducts SET unitofmeasure = v_txt,
               purchaseunit = CASE WHEN purchaseunit IS NULL OR purchaseunit = unitofmeasure THEN v_txt ELSE purchaseunit END,
               salesunit    = CASE WHEN salesunit IS NULL OR salesunit = unitofmeasure THEN v_txt ELSE salesunit END
        WHERE genericproductid = p_productid AND unitofmeasure IS DISTINCT FROM v_txt;
        IF v_txt IS NOT NULL AND btrim(v_txt) <> '' THEN PERFORM spgenericuom_upsert(p_farmid, v_txt); END IF;
    ELSIF p_field = 'tracking' THEN
        IF (SELECT COALESCE(trackingmethod, 'Quantity') FROM genericproducts WHERE genericproductid = p_productid) IS DISTINCT FROM v_txt THEN
            PERFORM spgenericproduct_settracking(p_farmid, p_productid, v_txt, '{}'::jsonb, p_by, 'Product family default');
        END IF;
    ELSIF p_field = 'costing' THEN
        PERFORM spgenericproduct_setcostingmethod(p_farmid, p_productid, v_txt, p_by, 'Product family default');
    ELSIF p_field = 'recognition' THEN
        PERFORM spgenericproduct_setrecognition(p_farmid, p_productid, v_txt, p_by, 'Product family default');
    ELSIF p_field IN ('salesTax', 'purchaseTax', 'recoverability') THEN
        SELECT * INTO t FROM genericproducttaxconfigs c WHERE c.genericproductid = p_productid AND lower(c.farmid) = lower(p_farmid);
        PERFORM spgenericproducttaxconfig_save(p_farmid, p_productid,
            CASE WHEN p_field = 'salesTax' THEN COALESCE(p_value->>'mode', 'CompanyDefault') ELSE COALESCE(t.salestaxmode, 'CompanyDefault') END,
            CASE WHEN p_field = 'salesTax' THEN NULLIF(p_value->>'profileId', '')::integer ELSE t.salestaxprofileid END,
            CASE WHEN p_field = 'salesTax' THEN NULLIF(p_value->>'rate', '')::numeric ELSE t.salescustomrate END,
            COALESCE(NULLIF(p_value->>'classification', ''), t.salestaxclassification),
            CASE WHEN p_field = 'purchaseTax' THEN COALESCE(p_value->>'mode', 'CompanyDefault') ELSE COALESCE(t.purchasetaxmode, 'CompanyDefault') END,
            CASE WHEN p_field = 'purchaseTax' THEN NULLIF(p_value->>'profileId', '')::integer ELSE t.purchasetaxprofileid END,
            CASE WHEN p_field = 'purchaseTax' THEN NULLIF(p_value->>'rate', '')::numeric ELSE t.purchasecustomrate END,
            CASE WHEN p_field = 'recoverability' THEN COALESCE(p_value->>'mode', 'CompanyDefault') ELSE COALESCE(t.recoverabilitymode, 'CompanyDefault') END,
            CASE WHEN p_field = 'recoverability' THEN NULLIF(p_value->>'percent', '')::numeric ELSE t.recoverypercent END,
            p_by);
    END IF;
END $$;

-- Validate and normalise a tax default/override object: {mode, profileId, rate, classification} / {mode, percent}.
CREATE OR REPLACE FUNCTION fngenericvariant_checktax(p_field text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v_mode text := COALESCE(NULLIF(p_value->>'mode', ''), 'CompanyDefault');
BEGIN
    IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN RETURN NULL; END IF;
    IF p_field IN ('salesTax', 'purchaseTax') THEN
        IF v_mode NOT IN ('CompanyDefault', 'Profile', 'CustomRate', 'Exempt', 'ZeroRated', 'OutsideScope') THEN
            RAISE EXCEPTION 'TaxMode: Unknown tax setting "%".', v_mode USING ERRCODE = 'P0001';
        END IF;
        IF v_mode = 'CustomRate' AND (NULLIF(p_value->>'rate', '') IS NULL OR (p_value->>'rate')::numeric < 0 OR (p_value->>'rate')::numeric > 100) THEN
            RAISE EXCEPTION 'TaxRate: Enter a tax rate from 0 to 100.' USING ERRCODE = 'P0001';
        END IF;
        IF v_mode = 'Profile' AND NULLIF(p_value->>'profileId', '') IS NULL THEN
            RAISE EXCEPTION 'TaxProfile: Choose the tax profile.' USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF v_mode NOT IN ('CompanyDefault', 'FullyRecoverable', 'NonRecoverable', 'PartiallyRecoverable') THEN
            RAISE EXCEPTION 'TaxMode: Unknown recoverability "%".', v_mode USING ERRCODE = 'P0001';
        END IF;
    END IF;
    RETURN jsonb_strip_nulls(p_value || jsonb_build_object('mode', v_mode));
END $$;

-- Clean a defaults object: keep known keys, check values.
CREATE OR REPLACE FUNCTION fngenericvariant_cleandefaults(p_defaults jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE d jsonb := COALESCE(p_defaults, '{}'::jsonb); r jsonb := '{}'::jsonb; k text;
BEGIN
    FOREACH k IN ARRAY ARRAY['costPrice', 'sellingPrice', 'reorderLevel'] LOOP
        IF d ? k AND NULLIF(d->>k, '') IS NOT NULL THEN
            IF (d->>k)::numeric < 0 THEN RAISE EXCEPTION 'Defaults: % cannot be below zero.', k USING ERRCODE = 'P0001'; END IF;
            r := r || jsonb_build_object(k, (d->>k)::numeric);
        END IF;
    END LOOP;
    IF NULLIF(btrim(d->>'unit'), '') IS NOT NULL THEN r := r || jsonb_build_object('unit', btrim(d->>'unit')); END IF;
    IF NULLIF(d->>'tracking', '') IS NOT NULL THEN
        IF d->>'tracking' NOT IN ('Quantity', 'Batch', 'Serial') THEN RAISE EXCEPTION 'Defaults: unknown tracking method.' USING ERRCODE = 'P0001'; END IF;
        r := r || jsonb_build_object('tracking', d->>'tracking');
    END IF;
    IF NULLIF(d->>'costing', '') IS NOT NULL THEN
        IF d->>'costing' NOT IN ('FIFO', 'LIFO', 'HIFO', 'DEFAULT') THEN RAISE EXCEPTION 'Defaults: unknown costing method.' USING ERRCODE = 'P0001'; END IF;
        r := r || jsonb_build_object('costing', d->>'costing');
    END IF;
    IF NULLIF(d->>'recognition', '') IS NOT NULL THEN
        IF d->>'recognition' NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED', 'DEFAULT') THEN RAISE EXCEPTION 'Defaults: unknown cost recognition.' USING ERRCODE = 'P0001'; END IF;
        r := r || jsonb_build_object('recognition', d->>'recognition');
    END IF;
    FOREACH k IN ARRAY ARRAY['salesTax', 'purchaseTax', 'recoverability'] LOOP
        IF jsonb_typeof(d->k) = 'object' THEN r := r || jsonb_build_object(k, fngenericvariant_checktax(k, d->k)); END IF;
    END LOOP;
    RETURN r;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Override detection: editing an inherited field on the product (any page)
--    to something other than the family value turns it into an override.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_genericproduct_variantoverride() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE f genericproductfamilies%ROWTYPE; k text; v_fam jsonb;
BEGIN
    IF NEW.genericproductfamilyid IS NULL OR current_setting('generic.variant_apply', true) = 'on' THEN RETURN NEW; END IF;
    SELECT * INTO f FROM genericproductfamilies WHERE familyid = NEW.genericproductfamilyid;
    IF NOT FOUND THEN RETURN NEW; END IF;
    FOR k IN SELECT i.field FROM genericproductinherits i WHERE i.genericproductid = NEW.genericproductid
             AND i.field IN ('name', 'category', 'description', 'image', 'costPrice', 'sellingPrice', 'reorderLevel', 'unit',
                             'tracking', 'costing', 'recognition') LOOP
        v_fam := fngenericvariant_familyvalue(f, NEW.genericproductid, k);
        IF v_fam IS NOT NULL AND fngenericvariant_fieldvalue(NEW.genericproductid, k) IS DISTINCT FROM v_fam THEN
            DELETE FROM genericproductinherits WHERE genericproductid = NEW.genericproductid AND field = k;
        END IF;
    END LOOP;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericproduct_variantoverride ON genericproducts;
CREATE TRIGGER trg_genericproduct_variantoverride AFTER UPDATE ON genericproducts
    FOR EACH ROW WHEN (NEW.genericproductfamilyid IS NOT NULL) EXECUTE FUNCTION trg_genericproduct_variantoverride();

CREATE OR REPLACE FUNCTION trg_genericproducttax_variantoverride() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE f genericproductfamilies%ROWTYPE; k text; v_fam jsonb;
BEGIN
    IF current_setting('generic.variant_apply', true) = 'on' THEN RETURN NEW; END IF;
    SELECT fm.* INTO f FROM genericproducts p JOIN genericproductfamilies fm ON fm.familyid = p.genericproductfamilyid
    WHERE p.genericproductid = NEW.genericproductid;
    IF NOT FOUND THEN RETURN NEW; END IF;
    FOR k IN SELECT i.field FROM genericproductinherits i WHERE i.genericproductid = NEW.genericproductid
             AND i.field IN ('salesTax', 'purchaseTax', 'recoverability') LOOP
        v_fam := fngenericvariant_familyvalue(f, NEW.genericproductid, k);
        IF v_fam IS NOT NULL AND fngenericvariant_fieldvalue(NEW.genericproductid, k) IS DISTINCT FROM v_fam THEN
            DELETE FROM genericproductinherits WHERE genericproductid = NEW.genericproductid AND field = k;
        END IF;
    END LOOP;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericproducttax_variantoverride ON genericproducttaxconfigs;
CREATE TRIGGER trg_genericproducttax_variantoverride AFTER INSERT OR UPDATE ON genericproducttaxconfigs
    FOR EACH ROW EXECUTE FUNCTION trg_genericproducttax_variantoverride();

-- write every inherited field of one variant from its family (inside apply mode)
CREATE OR REPLACE FUNCTION fngenericvariant_applyinherited(p_farmid text, p_productid integer, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE f genericproductfamilies%ROWTYPE; k text; v jsonb; v_block text; v_kept jsonb := '[]'::jsonb;
BEGIN
    SELECT fm.* INTO f FROM genericproducts p JOIN genericproductfamilies fm ON fm.familyid = p.genericproductfamilyid
    WHERE p.genericproductid = p_productid;
    IF NOT FOUND THEN RETURN v_kept; END IF;
    PERFORM set_config('generic.variant_apply', 'on', true);
    FOR k IN SELECT i.field FROM genericproductinherits i WHERE i.genericproductid = p_productid ORDER BY i.field LOOP
        v := fngenericvariant_familyvalue(f, p_productid, k);
        CONTINUE WHEN v IS NULL;
        v_block := fngenericvariant_blockreason(p_productid, k, v);
        IF v_block IS NOT NULL THEN
            -- explicit preservation: the variant keeps its own value
            DELETE FROM genericproductinherits WHERE genericproductid = p_productid AND field = k;
            v_kept := v_kept || jsonb_build_object('field', k, 'reason', v_block);
        ELSE
            PERFORM fngenericvariant_applyfield(p_farmid, p_productid, k, v, p_by);
        END IF;
    END LOOP;
    PERFORM set_config('generic.variant_apply', 'off', true);
    RETURN v_kept;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Variant values: resolve (and create) values, write rows, compute the key
-- ---------------------------------------------------------------------------
-- p_values: [{attributeId, valueId} | {attributeId, label}]
-- Returns {key, label, values:[{attributeId, valueId, label, isNew}]}. With p_dry no value is created.
CREATE OR REPLACE FUNCTION fngenericvariant_resolve(p_farmid text, p_familyid integer, p_values jsonb, p_dry boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    e jsonb; a genericproductattributes%ROWTYPE; v_valueid integer; v_label text; v_isnew boolean;
    v_out jsonb := '[]'::jsonb; v_seen integer[] := '{}'; v_key text; v_lbl text; v_hasvar boolean := false;
BEGIN
    IF jsonb_typeof(p_values) <> 'array' OR jsonb_array_length(p_values) = 0 THEN
        RAISE EXCEPTION 'VariantValues: Choose at least one value (for example a size or a colour).' USING ERRCODE = 'P0001';
    END IF;
    FOR e IN SELECT * FROM jsonb_array_elements(p_values) LOOP
        SELECT * INTO a FROM genericproductattributes WHERE attributeid = NULLIF(e->>'attributeId', '')::integer AND farmid = p_farmid;
        IF NOT FOUND THEN RAISE EXCEPTION 'VariantValues: An attribute was not found.' USING ERRCODE = 'P0001'; END IF;
        IF NOT EXISTS (SELECT 1 FROM genericproductfamilyattributes fa WHERE fa.familyid = p_familyid AND fa.attributeid = a.attributeid) THEN
            RAISE EXCEPTION 'VariantValues: % is not one of this family''s attributes. Add it to the family first.', a.name USING ERRCODE = 'P0001';
        END IF;
        IF a.attributeid = ANY (v_seen) THEN
            RAISE EXCEPTION 'VariantValues: % is given twice. A variant has one value per attribute.', a.name USING ERRCODE = 'P0001';
        END IF;
        v_seen := v_seen || a.attributeid;
        v_isnew := false;
        IF NULLIF(e->>'valueId', '') IS NOT NULL THEN
            SELECT valueid, label INTO v_valueid, v_label FROM genericproductattributevalues
            WHERE valueid = (e->>'valueId')::integer AND attributeid = a.attributeid;
            IF NOT FOUND THEN RAISE EXCEPTION 'VariantValues: A value of % was not found.', a.name USING ERRCODE = 'P0001'; END IF;
        ELSE
            v_label := NULLIF(btrim(e->>'label'), '');
            IF v_label IS NULL THEN CONTINUE; END IF;        -- attribute left blank on this variant
            SELECT valueid, label INTO v_valueid, v_label FROM genericproductattributevalues
            WHERE attributeid = a.attributeid AND lower(label) = lower(btrim(e->>'label'));
            IF NOT FOUND THEN
                IF a.status <> 'Active' THEN
                    RAISE EXCEPTION 'VariantValues: % is archived; new values cannot be added to it.', a.name USING ERRCODE = 'P0001';
                END IF;
                v_isnew := true; v_label := btrim(e->>'label');
                IF NOT p_dry THEN
                    INSERT INTO genericproductattributevalues (attributeid, farmid, label, numvalue, sortorder, createdby)
                    VALUES (a.attributeid, p_farmid, v_label,
                            CASE WHEN a.kind IN ('Number', 'Measure') AND v_label ~ '^-?[0-9]+(\.[0-9]+)?' THEN substring(v_label from '^-?[0-9]+(?:\.[0-9]+)?')::numeric END,
                            COALESCE((SELECT max(sortorder) + 1 FROM genericproductattributevalues WHERE attributeid = a.attributeid), 0), p_by)
                    ON CONFLICT (attributeid, lower(label)) DO UPDATE SET label = genericproductattributevalues.label
                    RETURNING valueid INTO v_valueid;
                ELSE
                    v_valueid := -(a.attributeid);   -- placeholder in a dry run
                END IF;
            END IF;
        END IF;
        IF a.isvariant THEN v_hasvar := true; END IF;
        v_out := v_out || jsonb_build_object('attributeId', a.attributeid, 'attribute', a.name, 'valueId', v_valueid,
                                             'label', v_label, 'isNew', v_isnew, 'isVariant', a.isvariant);
    END LOOP;
    IF NOT v_hasvar THEN
        RAISE EXCEPTION 'VariantValues: Give at least one value that makes a variant (for example a size or a colour).' USING ERRCODE = 'P0001';
    END IF;
    SELECT string_agg((x->>'attributeId') || ':' || CASE WHEN (x->>'isNew')::boolean AND p_dry THEN 'new-' || lower(x->>'label') ELSE x->>'valueId' END,
                      '|' ORDER BY (x->>'attributeId')::integer),
           string_agg(x->>'label', ' / ' ORDER BY COALESCE(fa.sortorder, 999), (x->>'attributeId')::integer)
    INTO v_key, v_lbl
    FROM jsonb_array_elements(v_out) x
    LEFT JOIN genericproductfamilyattributes fa ON fa.familyid = p_familyid AND fa.attributeid = (x->>'attributeId')::integer
    WHERE (x->>'isVariant')::boolean;
    RETURN jsonb_build_object('key', v_key, 'label', v_lbl, 'values', v_out);
END $$;

-- the product that already holds a combination in this family (NULL if none)
CREATE OR REPLACE FUNCTION fngenericvariant_holder(p_familyid integer, p_key text, p_except integer DEFAULT NULL)
RETURNS genericproducts LANGUAGE sql STABLE AS $$
    SELECT p.* FROM genericproducts p
    WHERE p.genericproductfamilyid = p_familyid AND p.variantkey = p_key AND p.isdeleted IS NOT TRUE
      AND (p_except IS NULL OR p.genericproductid <> p_except)
    LIMIT 1
$$;

CREATE OR REPLACE FUNCTION fngenericvariant_writevalues(p_farmid text, p_productid integer, p_familyid integer, p_resolved jsonb)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE x jsonb; v_key text; h genericproducts%ROWTYPE;
BEGIN
    DELETE FROM genericproductvariantvalues WHERE genericproductid = p_productid;
    FOR x IN SELECT * FROM jsonb_array_elements(p_resolved->'values') LOOP
        INSERT INTO genericproductvariantvalues (genericproductid, attributeid, valueid, farmid)
        VALUES (p_productid, (x->>'attributeId')::integer, (x->>'valueId')::integer, p_farmid);
    END LOOP;
    v_key := fngenericvariant_keyof(p_productid);
    h := fngenericvariant_holder(p_familyid, v_key, p_productid);
    PERFORM set_config('generic.variant_apply', 'on', true);
    IF h.genericproductid IS NOT NULL THEN
        RAISE EXCEPTION 'DuplicateCombination: % already exists in this family as "%"%.', COALESCE(p_resolved->>'label', 'That combination'), h.productname,
            CASE WHEN h.isactive IS FALSE THEN ' (archived; reactivate it instead)' ELSE '' END USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericproducts SET genericproductfamilyid = p_familyid, variantkey = v_key WHERE genericproductid = p_productid;
    PERFORM set_config('generic.variant_apply', 'off', true);
    RETURN v_key;
END $$;

-- SKU / barcode taken by another live product of the company?
CREATE OR REPLACE FUNCTION fngenericvariant_codeowner(p_farmid text, p_kind text, p_code text, p_except integer DEFAULT NULL)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT p.productname FROM genericproducts p
    WHERE p.farmid = p_farmid AND p.isdeleted IS NOT TRUE AND (p_except IS NULL OR p.genericproductid <> p_except)
      AND NULLIF(btrim(p_code), '') IS NOT NULL
      AND CASE WHEN p_kind = 'sku' THEN lower(btrim(p.sku)) = lower(btrim(p_code)) ELSE btrim(p.barcode) = btrim(p_code) END
    LIMIT 1
$$;

-- ---------------------------------------------------------------------------
-- 5. Attributes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericattribute_list(p_farmid text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'attributeId', a.attributeid, 'name', a.name, 'kind', a.kind, 'unit', a.unit, 'isVariant', a.isvariant,
        'status', a.status, 'sortOrder', a.sortorder,
        'familyCount', (SELECT count(*) FROM genericproductfamilyattributes fa WHERE fa.attributeid = a.attributeid),
        'productCount', (SELECT count(DISTINCT vv.genericproductid) FROM genericproductvariantvalues vv
                         JOIN genericproducts p ON p.genericproductid = vv.genericproductid AND p.isdeleted IS NOT TRUE
                         WHERE vv.attributeid = a.attributeid),
        'families', (SELECT COALESCE(jsonb_agg(jsonb_build_object('familyId', f.familyid, 'name', f.name) ORDER BY f.name), '[]'::jsonb)
                     FROM genericproductfamilyattributes fa JOIN genericproductfamilies f ON f.familyid = fa.familyid
                     WHERE fa.attributeid = a.attributeid),
        'values', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                        'valueId', v.valueid, 'label', v.label, 'numValue', v.numvalue, 'colorHex', v.colorhex,
                        'sortOrder', v.sortorder, 'status', v.status,
                        'usedBy', (SELECT count(*) FROM genericproductvariantvalues vv JOIN genericproducts p ON p.genericproductid = vv.genericproductid
                                   AND p.isdeleted IS NOT TRUE WHERE vv.valueid = v.valueid))
                        ORDER BY v.sortorder, v.valueid), '[]'::jsonb)
                   FROM genericproductattributevalues v WHERE v.attributeid = a.attributeid))
        ORDER BY a.status, a.sortorder, lower(a.name)), '[]'::jsonb)
    FROM genericproductattributes a WHERE a.farmid = p_farmid
$$;

-- data: {name, kind, unit, isVariant, status, values:[{valueId?, label, colorHex, numValue, status}]}
-- Values are never deleted; leaving one out of the list leaves it as it is. The list order is the display order.
CREATE OR REPLACE FUNCTION spgenericattribute_save(p_farmid text, p_attributeid integer, p_data jsonb, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
    a genericproductattributes%ROWTYPE; v_id integer := NULLIF(p_attributeid, 0);
    v_name text := NULLIF(btrim(p_data->>'name'), ''); v_kind text := COALESCE(NULLIF(p_data->>'kind', ''), 'Text');
    v_isvar boolean := COALESCE((p_data->>'isVariant')::boolean, true); x jsonb; i integer := 0; v_label text;
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'AttributeName: Enter the attribute name (for example Size).' USING ERRCODE = 'P0001'; END IF;
    IF v_kind NOT IN ('Text', 'Number', 'Measure', 'Color') THEN RAISE EXCEPTION 'AttributeKind: Unknown attribute type.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericattribute:' || p_farmid));
    IF EXISTS (SELECT 1 FROM genericproductattributes WHERE farmid = p_farmid AND lower(name) = lower(v_name)
               AND attributeid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'AttributeName: There is already an attribute called "%".', v_name USING ERRCODE = 'P0001';
    END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericproductattributes (farmid, name, kind, unit, isvariant, status, sortorder, createdby)
        VALUES (p_farmid, v_name, v_kind, NULLIF(btrim(p_data->>'unit'), ''), v_isvar, 'Active',
                COALESCE((SELECT max(sortorder) + 1 FROM genericproductattributes WHERE farmid = p_farmid), 0), p_by)
        RETURNING attributeid INTO v_id;
    ELSE
        SELECT * INTO a FROM genericproductattributes WHERE attributeid = v_id AND farmid = p_farmid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'AttributeNotFound: That attribute was not found.' USING ERRCODE = 'P0001'; END IF;
        IF a.isvariant <> v_isvar AND EXISTS (SELECT 1 FROM genericproductvariantvalues vv WHERE vv.attributeid = v_id) THEN
            RAISE EXCEPTION 'AttributeInUse: % is already used by products, so whether it makes variants cannot change. Create a new attribute instead.', a.name USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericproductattributes SET name = v_name, kind = v_kind, unit = NULLIF(btrim(p_data->>'unit'), ''),
               isvariant = v_isvar, status = COALESCE(NULLIF(p_data->>'status', ''), status),
               updatedby = p_by, updatedat = now()
        WHERE attributeid = v_id;
    END IF;

    IF jsonb_typeof(p_data->'values') = 'array' THEN
        FOR x IN SELECT * FROM jsonb_array_elements(p_data->'values') LOOP
            i := i + 1;
            v_label := NULLIF(btrim(x->>'label'), '');
            IF v_label IS NULL THEN RAISE EXCEPTION 'ValueLabel: A value of % is blank.', v_name USING ERRCODE = 'P0001'; END IF;
            IF EXISTS (SELECT 1 FROM genericproductattributevalues WHERE attributeid = v_id AND lower(label) = lower(v_label)
                       AND valueid IS DISTINCT FROM NULLIF(x->>'valueId', '')::integer) THEN
                RAISE EXCEPTION 'ValueLabel: % already has a value "%".', v_name, v_label USING ERRCODE = 'P0001';
            END IF;
            IF NULLIF(x->>'valueId', '') IS NULL THEN
                INSERT INTO genericproductattributevalues (attributeid, farmid, label, numvalue, colorhex, sortorder, status, createdby)
                VALUES (v_id, p_farmid, v_label, NULLIF(x->>'numValue', '')::numeric, NULLIF(btrim(x->>'colorHex'), ''), i,
                        COALESCE(NULLIF(x->>'status', ''), 'Active'), p_by);
            ELSE
                UPDATE genericproductattributevalues SET label = v_label, numvalue = NULLIF(x->>'numValue', '')::numeric,
                       colorhex = NULLIF(btrim(x->>'colorHex'), ''), sortorder = i,
                       status = COALESCE(NULLIF(x->>'status', ''), status), updatedat = now()
                WHERE valueid = (x->>'valueId')::integer AND attributeid = v_id;
                IF NOT FOUND THEN RAISE EXCEPTION 'ValueNotFound: A value of % was not found.', v_name USING ERRCODE = 'P0001'; END IF;
            END IF;
        END LOOP;
    END IF;
    -- renamed values rename the inherited variant names (history keeps its own copy of names)
    PERFORM set_config('generic.variant_apply', 'on', true);
    PERFORM fngenericvariant_applyfield(p.farmid, p.genericproductid, 'name',
                                        fngenericvariant_familyvalue(f, p.genericproductid, 'name'), p_by)
    FROM genericproducts p
    JOIN genericproductfamilies f ON f.familyid = p.genericproductfamilyid
    JOIN genericproductinherits i ON i.genericproductid = p.genericproductid AND i.field = 'name'
    WHERE p.farmid = p_farmid AND EXISTS (SELECT 1 FROM genericproductvariantvalues vv WHERE vv.genericproductid = p.genericproductid AND vv.attributeid = v_id);
    PERFORM set_config('generic.variant_apply', 'off', true);
    RETURN (SELECT e FROM jsonb_array_elements(spgenericattribute_list(p_farmid)) e WHERE (e->>'attributeId')::integer = v_id);
END $$;

-- ---------------------------------------------------------------------------
-- 6. Families: list, get, save, defaults
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericvariant_variantjson(p_productid integer) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'productId', p.genericproductid, 'name', p.productname, 'label', fngenericvariant_label(p.genericproductid),
        'sku', p.sku, 'barcode', p.barcode, 'costPrice', p.costprice, 'sellingPrice', p.sellingprice,
        'reorderLevel', p.minimumstockalert, 'unit', p.unitofmeasure, 'stock', COALESCE(p.currentstock, 0),
        'tracking', COALESCE(p.trackingmethod, 'Quantity'), 'costing', COALESCE(p.costingmethod, 'DEFAULT'),
        'recognition', COALESCE(p.recognitionpolicy, 'DEFAULT'), 'categoryId', p.genericproductcategoryid,
        'description', p.description, 'imageUrl', p.imageurl,
        'isActive', COALESCE(p.isactive, true), 'purchaseBlocked', p.purchaseblocked, 'salesBlocked', p.salesblocked,
        'values', fngenericvariant_values(p.genericproductid),
        'inherits', (SELECT COALESCE(jsonb_agg(i.field ORDER BY i.field), '[]'::jsonb) FROM genericproductinherits i WHERE i.genericproductid = p.genericproductid),
        'salesTax', fngenericvariant_fieldvalue(p.genericproductid, 'salesTax'),
        'purchaseTax', fngenericvariant_fieldvalue(p.genericproductid, 'purchaseTax'),
        'recoverability', fngenericvariant_fieldvalue(p.genericproductid, 'recoverability'),
        'hasActivity', fngenericvariant_hasactivity(p.genericproductid))
    FROM genericproducts p WHERE p.genericproductid = p_productid
$$;

CREATE OR REPLACE FUNCTION spgenericfamily_list(p_farmid text, p_search text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(r ORDER BY r->>'status', lower(r->>'name')), '[]'::jsonb) FROM (
        SELECT jsonb_build_object(
            'familyId', f.familyid, 'name', f.name, 'brand', f.brand, 'description', f.description,
            'categoryId', f.genericproductcategoryid, 'categoryName', c.name, 'imageUrl', f.imageurl, 'status', f.status,
            'defaults', f.defaults,
            'attributes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('attributeId', a.attributeid, 'name', a.name, 'isVariant', a.isvariant)
                                                     ORDER BY fa.sortorder, a.attributeid), '[]'::jsonb)
                           FROM genericproductfamilyattributes fa JOIN genericproductattributes a ON a.attributeid = fa.attributeid
                           WHERE fa.familyid = f.familyid),
            'variantCount', count(p.genericproductid),
            'activeCount', count(p.genericproductid) FILTER (WHERE p.isactive IS NOT FALSE),
            'units', COALESCE(jsonb_agg(DISTINCT p.unitofmeasure) FILTER (WHERE p.genericproductid IS NOT NULL), '[]'::jsonb),
            'stock', COALESCE(sum(p.currentstock), 0),
            'lowStockCount', count(p.genericproductid) FILTER (WHERE p.isactive IS NOT FALSE AND COALESCE(p.minimumstockalert, 0) > 0
                                                                AND COALESCE(p.currentstock, 0) <= p.minimumstockalert),
            'outOfStockCount', count(p.genericproductid) FILTER (WHERE p.isactive IS NOT FALSE AND COALESCE(p.currentstock, 0) <= 0),
            'minPrice', min(p.sellingprice) FILTER (WHERE p.isactive IS NOT FALSE),
            'maxPrice', max(p.sellingprice) FILTER (WHERE p.isactive IS NOT FALSE)) AS r
        FROM genericproductfamilies f
        LEFT JOIN genericproductcategories c ON c.genericproductcategoryid = f.genericproductcategoryid
        LEFT JOIN genericproducts p ON p.genericproductfamilyid = f.familyid AND p.isdeleted IS NOT TRUE
        WHERE f.farmid = p_farmid
          AND (NULLIF(btrim(p_search), '') IS NULL OR f.name ILIKE '%' || btrim(p_search) || '%' OR f.brand ILIKE '%' || btrim(p_search) || '%'
               OR EXISTS (SELECT 1 FROM genericproducts q WHERE q.genericproductfamilyid = f.familyid AND q.isdeleted IS NOT TRUE
                          AND (q.productname ILIKE '%' || btrim(p_search) || '%' OR lower(q.sku) = lower(btrim(p_search)) OR q.barcode = btrim(p_search))))
        GROUP BY f.familyid, c.name
    ) s
$$;

CREATE OR REPLACE FUNCTION spgenericfamily_get(p_farmid text, p_familyid integer) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE f genericproductfamilies%ROWTYPE;
BEGIN
    SELECT * INTO f FROM genericproductfamilies WHERE familyid = p_familyid AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'FamilyNotFound: That product family was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN jsonb_build_object(
        'familyId', f.familyid, 'name', f.name, 'brand', f.brand, 'description', f.description,
        'categoryId', f.genericproductcategoryid, 'imageUrl', f.imageurl, 'status', f.status, 'defaults', f.defaults,
        'createdAt', f.createdat, 'createdBy', f.createdby,
        'attributes', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                            'attributeId', a.attributeid, 'name', a.name, 'kind', a.kind, 'unit', a.unit, 'isVariant', a.isvariant, 'status', a.status,
                            'values', (SELECT COALESCE(jsonb_agg(jsonb_build_object('valueId', v.valueid, 'label', v.label, 'colorHex', v.colorhex, 'status', v.status)
                                                                 ORDER BY v.sortorder, v.valueid), '[]'::jsonb)
                                       FROM genericproductattributevalues v WHERE v.attributeid = a.attributeid))
                            ORDER BY fa.sortorder, a.attributeid), '[]'::jsonb)
                       FROM genericproductfamilyattributes fa JOIN genericproductattributes a ON a.attributeid = fa.attributeid
                       WHERE fa.familyid = f.familyid),
        'variants', (SELECT COALESCE(jsonb_agg(fngenericvariant_variantjson(p.genericproductid)
                                               ORDER BY p.isactive IS FALSE, fngenericvariant_label(p.genericproductid), p.genericproductid), '[]'::jsonb)
                     FROM genericproducts p WHERE p.genericproductfamilyid = f.familyid AND p.isdeleted IS NOT TRUE),
        'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object('action', h.action, 'productId', h.genericproductid,
                                                                 'product', COALESCE(h.snapshot->>'name', p.productname),
                                                                 'note', h.note, 'at', h.at, 'by', h.by) ORDER BY h.at DESC, h.historyid DESC), '[]'::jsonb)
                    FROM (SELECT * FROM genericproductfamilyhistory h WHERE h.farmid = p_farmid AND (h.familyid = f.familyid OR h.fromfamilyid = f.familyid)
                          ORDER BY h.at DESC LIMIT 200) h
                    LEFT JOIN genericproducts p ON p.genericproductid = h.genericproductid));
END $$;

-- data: {name, brand, description, categoryId, imageUrl, attributes:[attributeId...] (order = display order), defaults (create only)}
CREATE OR REPLACE FUNCTION spgenericfamily_save(p_farmid text, p_familyid integer, p_data jsonb, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE
    f genericproductfamilies%ROWTYPE; v_id integer := NULLIF(p_familyid, 0); v_name text := NULLIF(btrim(p_data->>'name'), '');
    v_cat integer := NULLIF(p_data->>'categoryId', '')::integer; x jsonb; i integer := 0; v_ids integer[] := '{}';
    v_renamed integer := 0;
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'FamilyName: Enter the product name (for example Milo).' USING ERRCODE = 'P0001'; END IF;
    IF v_cat IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericproductcategories WHERE genericproductcategoryid = v_cat AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'FamilyCategory: That category was not found.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericfamilyname:' || p_farmid));
    IF EXISTS (SELECT 1 FROM genericproductfamilies WHERE farmid = p_farmid AND lower(name) = lower(v_name) AND familyid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'FamilyName: There is already a product family called "%".', v_name USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(p_data->'attributes') = 'array' THEN
        FOR x IN SELECT * FROM jsonb_array_elements(p_data->'attributes') LOOP
            IF NOT EXISTS (SELECT 1 FROM genericproductattributes WHERE attributeid = (x #>> '{}')::integer AND farmid = p_farmid) THEN
                RAISE EXCEPTION 'FamilyAttribute: An attribute was not found.' USING ERRCODE = 'P0001';
            END IF;
            v_ids := v_ids || (x #>> '{}')::integer;
        END LOOP;
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO genericproductfamilies (farmid, name, brand, description, genericproductcategoryid, imageurl, defaults, createdby)
        VALUES (p_farmid, v_name, NULLIF(btrim(p_data->>'brand'), ''), NULLIF(btrim(p_data->>'description'), ''), v_cat,
                NULLIF(btrim(p_data->>'imageUrl'), ''), fngenericvariant_cleandefaults(p_data->'defaults'), p_by)
        RETURNING familyid INTO v_id;
        INSERT INTO genericproductfamilyhistory (farmid, familyid, action, note, by) VALUES (p_farmid, v_id, 'FamilyCreated', v_name, p_by);
    ELSE
        f := fngenericvariant_family(p_farmid, v_id, true);
        -- attributes used by variants cannot be taken off the family
        IF EXISTS (SELECT 1 FROM genericproductfamilyattributes fa WHERE fa.familyid = v_id AND NOT (fa.attributeid = ANY (v_ids))
                   AND EXISTS (SELECT 1 FROM genericproductvariantvalues vv JOIN genericproducts p ON p.genericproductid = vv.genericproductid
                               WHERE p.genericproductfamilyid = v_id AND vv.attributeid = fa.attributeid)) THEN
            RAISE EXCEPTION 'FamilyAttributeInUse: An attribute you removed is used by this family''s variants. Keep it, or change those variants first.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericproductfamilies SET name = v_name, brand = NULLIF(btrim(p_data->>'brand'), ''),
               description = NULLIF(btrim(p_data->>'description'), ''), genericproductcategoryid = v_cat,
               imageurl = NULLIF(btrim(p_data->>'imageUrl'), ''), updatedby = p_by, updatedat = now()
        WHERE familyid = v_id;
        IF f.name IS DISTINCT FROM v_name THEN
            INSERT INTO genericproductfamilyhistory (farmid, familyid, action, note, by) VALUES (p_farmid, v_id, 'FamilyRenamed', f.name || ' → ' || v_name, p_by);
        END IF;
    END IF;
    IF jsonb_typeof(p_data->'attributes') = 'array' THEN
        DELETE FROM genericproductfamilyattributes WHERE familyid = v_id AND NOT (attributeid = ANY (v_ids));
        FOREACH i IN ARRAY v_ids LOOP
            INSERT INTO genericproductfamilyattributes (familyid, attributeid, sortorder)
            VALUES (v_id, i, array_position(v_ids, i))
            ON CONFLICT (familyid, attributeid) DO UPDATE SET sortorder = EXCLUDED.sortorder;
        END LOOP;
    END IF;
    -- shared information that variants inherit (name, category, description, picture) follows at once
    IF p_familyid IS NOT NULL THEN
        SELECT count(*) INTO v_renamed FROM (
            SELECT fngenericvariant_applyinherited(p_farmid, p.genericproductid, p_by)
            FROM genericproducts p WHERE p.genericproductfamilyid = v_id AND p.isdeleted IS NOT TRUE
              AND EXISTS (SELECT 1 FROM genericproductinherits i WHERE i.genericproductid = p.genericproductid
                          AND i.field IN ('name', 'category', 'description', 'image'))) s;
    END IF;
    RETURN spgenericfamily_get(p_farmid, v_id) || jsonb_build_object('variantsUpdated', v_renamed);
END $$;

-- Change family defaults. Preview lists, per variant and field, what would change, what stays as the variant's
-- own setting, and what cannot change (structural safety). Apply writes it and keeps blocked fields as overrides.
CREATE OR REPLACE FUNCTION spgenericfamily_setdefaults(p_farmid text, p_familyid integer, p_defaults jsonb, p_preview boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    f genericproductfamilies%ROWTYPE; v_new jsonb := fngenericvariant_cleandefaults(p_defaults);
    p record; k text; v_old jsonb; v_to jsonb; v_cur jsonb; v_block text; v_rows jsonb := '[]'::jsonb;
    v_upd integer := 0; v_keep integer := 0; v_blocked integer := 0; f2 genericproductfamilies%ROWTYPE;
BEGIN
    f := fngenericvariant_family(p_farmid, p_familyid, true);
    f2 := f; f2.defaults := v_new;
    FOR p IN SELECT q.genericproductid, q.productname FROM genericproducts q
             WHERE q.genericproductfamilyid = p_familyid AND q.isdeleted IS NOT TRUE ORDER BY q.productname LOOP
        FOREACH k IN ARRAY ARRAY['costPrice', 'sellingPrice', 'reorderLevel', 'unit', 'tracking', 'costing', 'recognition',
                                 'salesTax', 'purchaseTax', 'recoverability'] LOOP
            v_old := fngenericvariant_familyvalue(f, p.genericproductid, k);
            v_to  := fngenericvariant_familyvalue(f2, p.genericproductid, k);
            CONTINUE WHEN v_old IS NOT DISTINCT FROM v_to;
            v_cur := fngenericvariant_fieldvalue(p.genericproductid, k);
            IF NOT EXISTS (SELECT 1 FROM genericproductinherits i WHERE i.genericproductid = p.genericproductid AND i.field = k) THEN
                v_keep := v_keep + 1;
                v_rows := v_rows || jsonb_build_object('productId', p.genericproductid, 'name', p.productname, 'field', k,
                                                       'current', v_cur, 'to', v_cur, 'action', 'KeepOwn',
                                                       'reason', 'This variant has its own setting.');
            ELSIF v_to IS NULL THEN
                -- default removed: the variant keeps the value it has
                v_rows := v_rows || jsonb_build_object('productId', p.genericproductid, 'name', p.productname, 'field', k,
                                                       'current', v_cur, 'to', v_cur, 'action', 'KeepValue',
                                                       'reason', 'No family default any more; the variant keeps its current value.');
            ELSE
                v_block := fngenericvariant_blockreason(p.genericproductid, k, v_to);
                IF v_block IS NOT NULL THEN
                    v_blocked := v_blocked + 1;
                    v_rows := v_rows || jsonb_build_object('productId', p.genericproductid, 'name', p.productname, 'field', k,
                                                           'current', v_cur, 'to', v_cur, 'action', 'Blocked', 'reason', v_block);
                ELSIF v_cur IS DISTINCT FROM v_to THEN
                    v_upd := v_upd + 1;
                    v_rows := v_rows || jsonb_build_object('productId', p.genericproductid, 'name', p.productname, 'field', k,
                                                           'current', v_cur, 'to', v_to, 'action', 'Update');
                END IF;
            END IF;
        END LOOP;
    END LOOP;
    IF NOT p_preview THEN
        UPDATE genericproductfamilies SET defaults = v_new, updatedby = p_by, updatedat = now() WHERE familyid = p_familyid;
        INSERT INTO genericproductfamilyhistory (farmid, familyid, action, snapshot, by)
        VALUES (p_farmid, p_familyid, 'DefaultsChanged', jsonb_build_object('from', f.defaults, 'to', v_new), p_by);
        PERFORM fngenericvariant_applyinherited(p_farmid, q.genericproductid, p_by)
        FROM genericproducts q WHERE q.genericproductfamilyid = p_familyid AND q.isdeleted IS NOT TRUE;
    END IF;
    RETURN jsonb_build_object('defaults', v_new, 'changes', v_rows, 'updates', v_upd, 'keptOwn', v_keep, 'blocked', v_blocked,
                              'applied', NOT p_preview,
                              'note', 'Only future purchases and sales use the new settings. Approved records keep the prices, tax and costs they were recorded with.');
END $$;

-- Per-variant setting: inherit the family value again, or set the variant's own value (override).
-- p_mode: 'Inherit' | 'Own'. With 'Own' and a value, the value is written (an explicit 0 stays 0).
CREATE OR REPLACE FUNCTION spgenericvariant_setfield(p_farmid text, p_productid integer, p_field text, p_mode text, p_value jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE; f genericproductfamilies%ROWTYPE; v jsonb; v_block text;
BEGIN
    IF NOT (p_field = ANY (fngenericvariant_inheritable())) THEN RAISE EXCEPTION 'Field: Unknown setting.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR p.genericproductfamilyid IS NULL THEN RAISE EXCEPTION 'VariantNotFound: That variant was not found.' USING ERRCODE = 'P0001'; END IF;
    f := fngenericvariant_family(p_farmid, p.genericproductfamilyid, true);
    IF p_mode = 'Inherit' THEN
        v := fngenericvariant_familyvalue(f, p_productid, p_field);
        IF v IS NOT NULL THEN
            v_block := fngenericvariant_blockreason(p_productid, p_field, v);
            IF v_block IS NOT NULL THEN RAISE EXCEPTION 'InheritBlocked: %', v_block USING ERRCODE = 'P0001'; END IF;
        END IF;
        INSERT INTO genericproductinherits (genericproductid, field, farmid) VALUES (p_productid, p_field, p_farmid) ON CONFLICT DO NOTHING;
        PERFORM set_config('generic.variant_apply', 'on', true);
        IF v IS NOT NULL THEN PERFORM fngenericvariant_applyfield(p_farmid, p_productid, p_field, v, p_by); END IF;
        PERFORM set_config('generic.variant_apply', 'off', true);
    ELSIF p_mode = 'Own' THEN
        DELETE FROM genericproductinherits WHERE genericproductid = p_productid AND field = p_field;
        IF p_value IS NOT NULL AND jsonb_typeof(p_value) <> 'null' THEN
            IF p_field IN ('salesTax', 'purchaseTax', 'recoverability') THEN v := fngenericvariant_checktax(p_field, p_value); ELSE v := p_value; END IF;
            v_block := fngenericvariant_blockreason(p_productid, p_field, v);
            IF v_block IS NOT NULL THEN RAISE EXCEPTION 'OverrideBlocked: %', v_block USING ERRCODE = 'P0001'; END IF;
            PERFORM fngenericvariant_applyfield(p_farmid, p_productid, p_field, v, p_by);
        END IF;
    ELSE
        RAISE EXCEPTION 'Field: Choose Inherit or Own.' USING ERRCODE = 'P0001';
    END IF;
    RETURN fngenericvariant_variantjson(p_productid);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Create variants (generate several, or add one by hand)
-- ---------------------------------------------------------------------------
-- data: {requestKey, combos:[{values:[...], name?, sku?, barcode?, costPrice?, sellingPrice?, reorderLevel?, unit?}]}
CREATE OR REPLACE FUNCTION spgenericfamily_generate(p_farmid text, p_familyid integer, p_data jsonb, p_preview boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    f genericproductfamilies%ROWTYPE; c jsonb; r jsonb; v_rows jsonb := '[]'::jsonb; v_keys text[] := '{}'; v_skus text[] := '{}';
    v_bars text[] := '{}'; h genericproducts%ROWTYPE; v_status text; v_msg text; v_name text; v_sku text; v_bar text;
    v_errors integer := 0; v_pid integer; v_created jsonb := '[]'::jsonb; d jsonb; v_kept jsonb; k text;
    v_req text := NULLIF(btrim(p_data->>'requestKey'), ''); v_prev jsonb; n integer;
BEGIN
    f := fngenericvariant_family(p_farmid, p_familyid, true);
    IF NOT p_preview AND v_req IS NOT NULL THEN
        SELECT result INTO v_prev FROM genericproductfamilyrequests WHERE farmid = p_farmid AND requestkey = v_req;
        IF FOUND THEN RETURN v_prev || jsonb_build_object('repeated', true); END IF;
    END IF;
    IF f.status <> 'Active' THEN RAISE EXCEPTION 'FamilyArchived: % is archived. Reactivate it to add variants.', f.name USING ERRCODE = 'P0001'; END IF;
    n := COALESCE(jsonb_array_length(p_data->'combos'), 0);
    IF n = 0 THEN RAISE EXCEPTION 'Combos: Choose at least one combination.' USING ERRCODE = 'P0001'; END IF;
    IF n > 500 THEN RAISE EXCEPTION 'Combos: % combinations is too many at once. Choose at most 500.', n USING ERRCODE = 'P0001'; END IF;
    d := f.defaults;

    FOR c IN SELECT * FROM jsonb_array_elements(p_data->'combos') LOOP
        v_status := 'Ok'; v_msg := NULL;
        r := fngenericvariant_resolve(p_farmid, p_familyid, c->'values', true, p_by);
        v_name := COALESCE(NULLIF(btrim(c->>'name'), ''), btrim(f.name || ' ' || COALESCE(r->>'label', '')));
        v_sku := NULLIF(btrim(c->>'sku'), ''); v_bar := NULLIF(btrim(c->>'barcode'), '');
        h := fngenericvariant_holder(p_familyid, r->>'key');
        IF h.genericproductid IS NOT NULL THEN
            v_status := CASE WHEN h.isactive IS FALSE THEN 'ArchivedMatch' ELSE 'Duplicate' END;
            v_msg := CASE WHEN h.isactive IS FALSE THEN 'Already exists, archived, as "' || h.productname || '". Reactivate it instead.'
                          ELSE 'Already exists as "' || h.productname || '".' END;
        ELSIF r->>'key' = ANY (v_keys) THEN
            v_status := 'Duplicate'; v_msg := 'This combination is listed twice.';
        ELSIF v_sku IS NOT NULL AND (lower(v_sku) = ANY (v_skus) OR fngenericvariant_codeowner(p_farmid, 'sku', v_sku) IS NOT NULL) THEN
            v_status := 'SkuTaken'; v_msg := 'SKU ' || v_sku || ' is already used by ' || COALESCE(fngenericvariant_codeowner(p_farmid, 'sku', v_sku), 'another row') || '.';
        ELSIF v_bar IS NOT NULL AND (v_bar = ANY (v_bars) OR fngenericvariant_codeowner(p_farmid, 'barcode', v_bar) IS NOT NULL) THEN
            v_status := 'BarcodeTaken'; v_msg := 'Barcode ' || v_bar || ' is already used by ' || COALESCE(fngenericvariant_codeowner(p_farmid, 'barcode', v_bar), 'another row') || '.';
        ELSIF COALESCE(NULLIF(c->>'costPrice', '')::numeric, 0) < 0 OR COALESCE(NULLIF(c->>'sellingPrice', '')::numeric, 0) < 0 THEN
            v_status := 'Invalid'; v_msg := 'Prices cannot be below zero.';
        END IF;
        IF v_status <> 'Ok' THEN v_errors := v_errors + 1; END IF;
        v_keys := v_keys || (r->>'key'); IF v_sku IS NOT NULL THEN v_skus := v_skus || lower(v_sku); END IF;
        IF v_bar IS NOT NULL THEN v_bars := v_bars || v_bar; END IF;
        v_rows := v_rows || jsonb_build_object('label', r->>'label', 'name', v_name, 'sku', v_sku, 'barcode', v_bar,
                                               'costPrice', COALESCE(NULLIF(c->>'costPrice', '')::numeric, (d->>'costPrice')::numeric, 0),
                                               'sellingPrice', COALESCE(NULLIF(c->>'sellingPrice', '')::numeric, (d->>'sellingPrice')::numeric, 0),
                                               'status', v_status, 'message', v_msg, 'values', r->'values',
                                               'existingProductId', h.genericproductid);
    END LOOP;

    IF p_preview THEN
        RETURN jsonb_build_object('rows', v_rows, 'errors', v_errors, 'count', n, 'applied', false);
    END IF;
    IF v_errors > 0 THEN
        RAISE EXCEPTION 'GenerateErrors: % of the % combinations cannot be created. %', v_errors, n,
            (SELECT string_agg((x->>'label') || ': ' || (x->>'message'), '; ') FROM jsonb_array_elements(v_rows) x WHERE x->>'status' <> 'Ok')
            USING ERRCODE = 'P0001';
    END IF;

    FOR c IN SELECT * FROM jsonb_array_elements(p_data->'combos') LOOP
        r := fngenericvariant_resolve(p_farmid, p_familyid, c->'values', false, p_by);
        INSERT INTO genericproducts (farmid, genericproductcategoryid, productname, sku, barcode, description, unitofmeasure,
                                     purchaseunit, salesunit, costprice, sellingprice, openingstock, currentstock, minimumstockalert,
                                     trackinventory, "ItemType", cansell, canuseinproduction, canuseinternally, isactive, isdeleted,
                                     createdby, imageurl, createdat, trackingmethod)
        VALUES (p_farmid, f.genericproductcategoryid,
                COALESCE(NULLIF(btrim(c->>'name'), ''), btrim(f.name || ' ' || COALESCE(r->>'label', ''))),
                NULLIF(btrim(c->>'sku'), ''), NULLIF(btrim(c->>'barcode'), ''), f.description,
                COALESCE(NULLIF(btrim(c->>'unit'), ''), d->>'unit'), COALESCE(NULLIF(btrim(c->>'unit'), ''), d->>'unit'),
                COALESCE(NULLIF(btrim(c->>'unit'), ''), d->>'unit'),
                COALESCE(NULLIF(c->>'costPrice', '')::numeric, (d->>'costPrice')::numeric, 0),
                COALESCE(NULLIF(c->>'sellingPrice', '')::numeric, (d->>'sellingPrice')::numeric, 0),
                0, 0, COALESCE(NULLIF(c->>'reorderLevel', '')::numeric, (d->>'reorderLevel')::numeric, 0),
                true, 'Product', true, false, false, true, false, p_by, f.imageurl, now() AT TIME ZONE 'utc', 'Quantity')
        RETURNING genericproductid INTO v_pid;
        IF COALESCE(NULLIF(btrim(c->>'unit'), ''), d->>'unit') IS NOT NULL THEN PERFORM spgenericuom_upsert(p_farmid, COALESCE(NULLIF(btrim(c->>'unit'), ''), d->>'unit')); END IF;
        PERFORM fngenericvariant_writevalues(p_farmid, v_pid, p_familyid, r);
        -- inherit everything the user did not set on this row
        FOREACH k IN ARRAY fngenericvariant_inheritable() LOOP
            CONTINUE WHEN k = 'name' AND NULLIF(btrim(c->>'name'), '') IS NOT NULL;
            CONTINUE WHEN k = 'costPrice' AND NULLIF(c->>'costPrice', '') IS NOT NULL;
            CONTINUE WHEN k = 'sellingPrice' AND NULLIF(c->>'sellingPrice', '') IS NOT NULL;
            CONTINUE WHEN k = 'reorderLevel' AND NULLIF(c->>'reorderLevel', '') IS NOT NULL;
            CONTINUE WHEN k = 'unit' AND NULLIF(btrim(c->>'unit'), '') IS NOT NULL;
            INSERT INTO genericproductinherits (genericproductid, field, farmid) VALUES (v_pid, k, p_farmid);
        END LOOP;
        v_kept := fngenericvariant_applyinherited(p_farmid, v_pid, p_by);
        INSERT INTO genericproductfamilyhistory (farmid, genericproductid, familyid, action, variantkey, snapshot, by)
        VALUES (p_farmid, v_pid, p_familyid, 'Created', r->>'key',
                jsonb_build_object('name', (SELECT productname FROM genericproducts WHERE genericproductid = v_pid), 'values', r->'values'), p_by);
        v_created := v_created || fngenericvariant_variantjson(v_pid);
    END LOOP;
    v_prev := jsonb_build_object('created', v_created, 'count', jsonb_array_length(v_created), 'applied', true);
    IF v_req IS NOT NULL THEN
        INSERT INTO genericproductfamilyrequests (farmid, requestkey, result) VALUES (p_farmid, v_req, v_prev) ON CONFLICT DO NOTHING;
    END IF;
    RETURN v_prev;
END $$;

-- ---------------------------------------------------------------------------
-- 8. Group existing products (also: turn one simple product into a family)
-- ---------------------------------------------------------------------------
-- data: {requestKey, familyId | family:{name, brand, description, categoryId, imageUrl, attributes:[ids]},
--        products:[{productId, values:[...]}]}
-- Existing products keep their id, name, prices, tax, unit, tracking, costing and recognition: none of them
-- inherits anything until the user chooses to. No stock, cost or money moves.
CREATE OR REPLACE FUNCTION spgenericfamily_group(p_farmid text, p_data jsonb, p_preview boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_fid integer := NULLIF(p_data->>'familyId', '')::integer; f genericproductfamilies%ROWTYPE; x jsonb; p genericproducts%ROWTYPE;
    r jsonb; v_rows jsonb := '[]'::jsonb; v_keys text[] := '{}'; v_ids integer[] := '{}'; v_errors integer := 0;
    v_status text; v_msg text; h genericproducts%ROWTYPE; v_req text := NULLIF(btrim(p_data->>'requestKey'), ''); v_prev jsonb;
    v_newfamily boolean := false; v_famname text;
BEGIN
    IF NOT p_preview AND v_req IS NOT NULL THEN
        SELECT result INTO v_prev FROM genericproductfamilyrequests WHERE farmid = p_farmid AND requestkey = v_req;
        IF FOUND THEN RETURN v_prev || jsonb_build_object('repeated', true); END IF;
    END IF;
    IF COALESCE(jsonb_array_length(p_data->'products'), 0) = 0 THEN
        RAISE EXCEPTION 'GroupProducts: Choose the products to group.' USING ERRCODE = 'P0001';
    END IF;
    IF v_fid IS NULL THEN
        IF jsonb_typeof(p_data->'family') <> 'object' THEN RAISE EXCEPTION 'GroupFamily: Choose a product family or name a new one.' USING ERRCODE = 'P0001'; END IF;
        v_newfamily := true;
        v_famname := NULLIF(btrim(p_data->'family'->>'name'), '');
        IF v_famname IS NULL THEN RAISE EXCEPTION 'FamilyName: Enter the product name (for example Milo).' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM genericproductfamilies WHERE farmid = p_farmid AND lower(name) = lower(v_famname)) THEN
            RAISE EXCEPTION 'FamilyName: There is already a product family called "%". Choose it instead.', v_famname USING ERRCODE = 'P0001';
        END IF;
        IF p_preview THEN
            -- a dry family so the values can be checked; rolled back by the caller's preview transaction is not
            -- possible here, so check attributes directly instead
            v_fid := NULL;
        ELSE
            v_fid := ((spgenericfamily_save(p_farmid, NULL, (p_data->'family') - 'defaults', p_by))->>'familyId')::integer;
        END IF;
    END IF;
    IF v_fid IS NOT NULL THEN f := fngenericvariant_family(p_farmid, v_fid, true); END IF;

    FOR x IN SELECT * FROM jsonb_array_elements(p_data->'products') LOOP
        v_status := 'Ok'; v_msg := NULL; r := NULL;
        SELECT * INTO p FROM genericproducts WHERE genericproductid = NULLIF(x->>'productId', '')::integer AND farmid = p_farmid
        FOR UPDATE;
        IF NOT FOUND OR p.isdeleted IS TRUE THEN
            v_status := 'NotFound'; v_msg := 'Product not found in this company.';
        ELSIF p.genericproductid = ANY (v_ids) THEN
            v_status := 'Duplicate'; v_msg := 'This product is listed twice.';
        ELSIF p.genericproductfamilyid IS NOT NULL AND p.genericproductfamilyid IS DISTINCT FROM v_fid THEN
            v_status := 'InOtherFamily';
            v_msg := 'Already a variant of ' || (SELECT name FROM genericproductfamilies WHERE familyid = p.genericproductfamilyid) || '. Use Move to another family.';
        ELSIF p.genericproductfamilyid IS NOT NULL THEN
            v_status := 'AlreadyHere'; v_msg := 'Already in this family.';
        ELSE
            IF v_fid IS NULL THEN
                -- preview of a new family: check each value's attribute is one the new family will have
                IF EXISTS (SELECT 1 FROM jsonb_array_elements(x->'values') e
                           WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(p_data->'family'->'attributes', '[]'::jsonb)) a
                                             WHERE (a #>> '{}')::integer = (e->>'attributeId')::integer)) THEN
                    v_status := 'Invalid'; v_msg := 'A value belongs to an attribute that is not on the family.';
                ELSIF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(x->'values') e
                                  JOIN genericproductattributes a ON a.attributeid = (e->>'attributeId')::integer AND a.farmid = p_farmid AND a.isvariant
                                  WHERE COALESCE(NULLIF(e->>'valueId', ''), NULLIF(btrim(e->>'label'), '')) IS NOT NULL) THEN
                    v_status := 'Invalid'; v_msg := 'Give at least one value that makes a variant.';
                ELSE
                    SELECT string_agg((e->>'attributeId') || ':' || COALESCE(NULLIF(e->>'valueId', ''), 'new-' || lower(btrim(e->>'label'))), '|'
                                      ORDER BY (e->>'attributeId')::integer)
                    INTO v_msg FROM jsonb_array_elements(x->'values') e
                    JOIN genericproductattributes a ON a.attributeid = (e->>'attributeId')::integer AND a.isvariant
                    WHERE COALESCE(NULLIF(e->>'valueId', ''), NULLIF(btrim(e->>'label'), '')) IS NOT NULL;
                    r := jsonb_build_object('key', v_msg, 'label',
                            (SELECT string_agg(COALESCE(v.label, btrim(e->>'label')), ' / ') FROM jsonb_array_elements(x->'values') e
                             LEFT JOIN genericproductattributevalues v ON v.valueid = NULLIF(e->>'valueId', '')::integer
                             WHERE COALESCE(NULLIF(e->>'valueId', ''), NULLIF(btrim(e->>'label'), '')) IS NOT NULL));
                    v_msg := NULL;
                END IF;
            ELSE
                BEGIN
                    r := fngenericvariant_resolve(p_farmid, v_fid, x->'values', true, p_by);
                EXCEPTION WHEN SQLSTATE 'P0001' THEN
                    v_status := 'Invalid'; v_msg := regexp_replace(SQLERRM, '^[A-Za-z]+: ', '');
                END;
                IF r IS NOT NULL THEN
                    h := fngenericvariant_holder(v_fid, r->>'key');
                    IF h.genericproductid IS NOT NULL THEN
                        v_status := 'Duplicate'; v_msg := 'That combination is already "' || h.productname || '".';
                    END IF;
                END IF;
            END IF;
            IF v_status = 'Ok' AND r->>'key' = ANY (v_keys) THEN
                v_status := 'Duplicate'; v_msg := 'Two products were given the same values.';
            END IF;
        END IF;
        IF v_status NOT IN ('Ok', 'AlreadyHere') THEN v_errors := v_errors + 1; END IF;
        IF r IS NOT NULL THEN v_keys := v_keys || (r->>'key'); END IF;
        IF p.genericproductid IS NOT NULL THEN v_ids := v_ids || p.genericproductid; END IF;
        v_rows := v_rows || jsonb_build_object(
            'productId', p.genericproductid, 'name', p.productname, 'sku', p.sku, 'stock', COALESCE(p.currentstock, 0),
            'unit', p.unitofmeasure, 'sellingPrice', p.sellingprice, 'costPrice', p.costprice,
            'tracking', COALESCE(p.trackingmethod, 'Quantity'), 'recognition', COALESCE(p.recognitionpolicy, 'DEFAULT'),
            'salesTax', CASE WHEN p.genericproductid IS NOT NULL THEN fngenericvariant_fieldvalue(p.genericproductid, 'salesTax') END,
            'label', r->>'label', 'status', v_status, 'message', v_msg,
            'hasActivity', CASE WHEN p.genericproductid IS NOT NULL THEN fngenericvariant_hasactivity(p.genericproductid) END);
    END LOOP;

    IF p_preview THEN
        RETURN jsonb_build_object('rows', v_rows, 'errors', v_errors, 'newFamily', v_newfamily, 'applied', false,
            'note', 'Product ids, stock, purchases, sales, tax and costs stay exactly as they are. Each product keeps its own settings.');
    END IF;
    IF v_errors > 0 THEN
        RAISE EXCEPTION 'GroupErrors: % product(s) cannot be grouped. %', v_errors,
            (SELECT string_agg(COALESCE(x->>'name', '?') || ': ' || (x->>'message'), '; ') FROM jsonb_array_elements(v_rows) x
             WHERE x->>'status' NOT IN ('Ok', 'AlreadyHere')) USING ERRCODE = 'P0001';
    END IF;

    FOR x IN SELECT * FROM jsonb_array_elements(p_data->'products') LOOP
        SELECT * INTO p FROM genericproducts WHERE genericproductid = (x->>'productId')::integer AND farmid = p_farmid;
        CONTINUE WHEN p.genericproductfamilyid = v_fid;
        r := fngenericvariant_resolve(p_farmid, v_fid, x->'values', false, p_by);
        PERFORM fngenericvariant_writevalues(p_farmid, p.genericproductid, v_fid, r);
        INSERT INTO genericproductfamilyhistory (farmid, genericproductid, familyid, action, variantkey, snapshot, by)
        VALUES (p_farmid, p.genericproductid, v_fid, 'Grouped', r->>'key',
                jsonb_build_object('name', p.productname, 'values', r->'values', 'stock', p.currentstock), p_by);
    END LOOP;
    v_prev := spgenericfamily_get(p_farmid, v_fid) || jsonb_build_object('applied', true, 'grouped', jsonb_array_length(p_data->'products'));
    IF v_req IS NOT NULL THEN
        INSERT INTO genericproductfamilyrequests (farmid, requestkey, result) VALUES (p_farmid, v_req, v_prev) ON CONFLICT DO NOTHING;
    END IF;
    RETURN v_prev;
END $$;

-- Take a variant out of its family (it becomes a simple product again, with the same id and history).
CREATE OR REPLACE FUNCTION spgenericfamily_ungroup(p_farmid text, p_productid integer, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR p.genericproductfamilyid IS NULL THEN RAISE EXCEPTION 'VariantNotFound: That product is not in a family.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericvariant_family(p_farmid, p.genericproductfamilyid, true);
    INSERT INTO genericproductfamilyhistory (farmid, genericproductid, familyid, fromfamilyid, action, variantkey, snapshot, by)
    VALUES (p_farmid, p_productid, NULL, p.genericproductfamilyid, 'Ungrouped', p.variantkey,
            jsonb_build_object('name', p.productname, 'values', fngenericvariant_values(p_productid)), p_by);
    DELETE FROM genericproductinherits WHERE genericproductid = p_productid;
    DELETE FROM genericproductvariantvalues WHERE genericproductid = p_productid;
    UPDATE genericproducts SET genericproductfamilyid = NULL, variantkey = NULL WHERE genericproductid = p_productid;
    RETURN jsonb_build_object('productId', p_productid, 'name', p.productname, 'ungrouped', true);
END $$;

-- Move a variant to another family, with its values there. It keeps every setting as its own.
CREATE OR REPLACE FUNCTION spgenericfamily_move(p_farmid text, p_productid integer, p_tofamilyid integer, p_values jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE; r jsonb;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR p.isdeleted IS TRUE THEN RAISE EXCEPTION 'VariantNotFound: That product was not found.' USING ERRCODE = 'P0001'; END IF;
    IF p.genericproductfamilyid = p_tofamilyid THEN RAISE EXCEPTION 'MoveSame: It is already in that family.' USING ERRCODE = 'P0001'; END IF;
    IF p.genericproductfamilyid IS NOT NULL THEN PERFORM fngenericvariant_family(p_farmid, p.genericproductfamilyid, true); END IF;
    PERFORM fngenericvariant_family(p_farmid, p_tofamilyid, true);
    r := fngenericvariant_resolve(p_farmid, p_tofamilyid, p_values, false, p_by);
    DELETE FROM genericproductinherits WHERE genericproductid = p_productid;
    PERFORM fngenericvariant_writevalues(p_farmid, p_productid, p_tofamilyid, r);
    INSERT INTO genericproductfamilyhistory (farmid, genericproductid, familyid, fromfamilyid, action, variantkey, snapshot, by)
    VALUES (p_farmid, p_productid, p_tofamilyid, p.genericproductfamilyid, CASE WHEN p.genericproductfamilyid IS NULL THEN 'Grouped' ELSE 'Moved' END,
            r->>'key', jsonb_build_object('name', p.productname, 'values', r->'values'), p_by);
    RETURN fngenericvariant_variantjson(p_productid);
END $$;

-- Change one variant's values (for example a value entered wrongly). Same product, same stock.
CREATE OR REPLACE FUNCTION spgenericvariant_setvalues(p_farmid text, p_productid integer, p_values jsonb, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE; r jsonb; v_old jsonb;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR p.genericproductfamilyid IS NULL THEN RAISE EXCEPTION 'VariantNotFound: That variant was not found.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericvariant_family(p_farmid, p.genericproductfamilyid, true);
    v_old := fngenericvariant_values(p_productid);
    r := fngenericvariant_resolve(p_farmid, p.genericproductfamilyid, p_values, false, p_by);
    PERFORM fngenericvariant_writevalues(p_farmid, p_productid, p.genericproductfamilyid, r);
    PERFORM fngenericvariant_applyinherited(p_farmid, p_productid, p_by);
    INSERT INTO genericproductfamilyhistory (farmid, genericproductid, familyid, action, variantkey, snapshot, by)
    VALUES (p_farmid, p_productid, p.genericproductfamilyid, 'ValuesChanged', r->>'key', jsonb_build_object('from', v_old, 'to', r->'values'), p_by);
    RETURN fngenericvariant_variantjson(p_productid);
END $$;

-- ---------------------------------------------------------------------------
-- 9. Status: archive / reactivate / stop buying / stop selling. Stock is never touched.
-- ---------------------------------------------------------------------------
-- data: {isActive?, purchaseBlocked?, salesBlocked?}
CREATE OR REPLACE FUNCTION spgenericvariant_setstatus(p_farmid text, p_productid integer, p_data jsonb, p_preview boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE; v_res numeric; v_orders integer; v_drafts integer; v_note text := NULL; v_active boolean;
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR p.isdeleted IS TRUE THEN RAISE EXCEPTION 'VariantNotFound: That product was not found.' USING ERRCODE = 'P0001'; END IF;
    v_active := COALESCE((p_data->>'isActive')::boolean, p.isactive, true);
    SELECT COALESCE(sum(r.reservedquantity - COALESCE(r.releasedquantity, 0)), 0) INTO v_res FROM genericinventoryreservations r
    WHERE r.genericproductid = p_productid AND r.status = 'Active';
    SELECT count(DISTINCT i.genericcustomerorderid) INTO v_orders FROM genericcustomerorderitems i
    JOIN genericcustomerorders o ON o.genericcustomerorderid = i.genericcustomerorderid
    WHERE i.genericproductid = p_productid AND COALESCE(o.orderstatus, '') NOT IN ('Completed', 'Cancelled', 'Fulfilled', 'Closed');
    SELECT (SELECT count(*) FROM genericsaleitems i JOIN genericsales s ON s.genericsaleid = i.genericsaleid
            WHERE i.genericproductid = p_productid AND s.status = 'Draft' AND s.isdeleted IS NOT TRUE)
         + (SELECT count(*) FROM genericpurchaseitems i JOIN genericpurchases s ON s.genericpurchaseid = i.genericpurchaseid
            WHERE i.genericproductid = p_productid AND s.status = 'Draft' AND s.isdeleted IS NOT TRUE) INTO v_drafts;
    IF NOT v_active AND COALESCE(p.currentstock, 0) > 0 THEN
        v_note := 'It still has ' || trim(to_char(p.currentstock, 'FM999999990.###')) || ' ' || COALESCE(p.unitofmeasure, '') ||
                  ' in stock. Archiving hides it from new purchases and lists but keeps the stock and its value in every report. '
                  || 'Sell it, move it or write it off through the usual pages; nothing is written off automatically.';
    END IF;
    IF NOT p_preview THEN
        UPDATE genericproducts SET isactive = v_active,
               purchaseblocked = COALESCE((p_data->>'purchaseBlocked')::boolean, CASE WHEN NOT v_active THEN true ELSE purchaseblocked END),
               salesblocked = COALESCE((p_data->>'salesBlocked')::boolean, salesblocked),
               updatedat = now() AT TIME ZONE 'utc', updatedby = p_by
        WHERE genericproductid = p_productid;
        INSERT INTO genericproductfamilyhistory (farmid, genericproductid, familyid, action, snapshot, by)
        VALUES (p_farmid, p_productid, p.genericproductfamilyid,
                CASE WHEN v_active AND p.isactive IS FALSE THEN 'Reactivated' WHEN NOT v_active AND p.isactive IS NOT FALSE THEN 'Archived' ELSE 'StatusChanged' END,
                jsonb_build_object('name', p.productname, 'stock', p.currentstock, 'data', p_data), p_by);
    END IF;
    RETURN jsonb_build_object('productId', p_productid, 'name', p.productname, 'stock', COALESCE(p.currentstock, 0), 'unit', p.unitofmeasure,
                              'reserved', v_res, 'openOrders', v_orders, 'drafts', v_drafts, 'note', v_note, 'applied', NOT p_preview,
                              'variant', CASE WHEN NOT p_preview THEN fngenericvariant_variantjson(p_productid) END);
END $$;

-- Family status. data: {status:'Archived'|'Active', variants:'Keep'|'Archive'}
CREATE OR REPLACE FUNCTION spgenericfamily_setstatus(p_farmid text, p_familyid integer, p_data jsonb, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE f genericproductfamilies%ROWTYPE; v_status text := COALESCE(NULLIF(p_data->>'status', ''), 'Active'); q record;
BEGIN
    f := fngenericvariant_family(p_farmid, p_familyid, true);
    IF v_status NOT IN ('Active', 'Archived') THEN RAISE EXCEPTION 'FamilyStatus: Unknown status.' USING ERRCODE = 'P0001'; END IF;
    IF v_status = 'Archived' AND COALESCE(p_data->>'variants', '') NOT IN ('Keep', 'Archive') AND EXISTS (
        SELECT 1 FROM genericproducts p WHERE p.genericproductfamilyid = p_familyid AND p.isactive IS NOT FALSE AND p.isdeleted IS NOT TRUE) THEN
        RAISE EXCEPTION 'FamilyVariantsActive: Say what happens to its active variants: keep them for sale, or archive them too.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericproductfamilies SET status = v_status, updatedby = p_by, updatedat = now() WHERE familyid = p_familyid;
    INSERT INTO genericproductfamilyhistory (farmid, familyid, action, note, by)
    VALUES (p_farmid, p_familyid, CASE WHEN v_status = 'Archived' THEN 'FamilyArchived' ELSE 'FamilyReactivated' END, p_data->>'variants', p_by);
    IF v_status = 'Archived' AND p_data->>'variants' = 'Archive' THEN
        FOR q IN SELECT genericproductid FROM genericproducts WHERE genericproductfamilyid = p_familyid AND isactive IS NOT FALSE AND isdeleted IS NOT TRUE LOOP
            PERFORM spgenericvariant_setstatus(p_farmid, q.genericproductid, '{"isActive": false}'::jsonb, false, p_by);
        END LOOP;
    END IF;
    RETURN spgenericfamily_get(p_farmid, p_familyid);
END $$;

-- A family with no variants (and none ever) can be deleted; otherwise archive it.
CREATE OR REPLACE FUNCTION spgenericfamily_delete(p_farmid text, p_familyid integer, p_by text) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE f genericproductfamilies%ROWTYPE;
BEGIN
    f := fngenericvariant_family(p_farmid, p_familyid, true);
    IF EXISTS (SELECT 1 FROM genericproducts WHERE genericproductfamilyid = p_familyid)
       OR EXISTS (SELECT 1 FROM genericproductfamilyhistory WHERE (familyid = p_familyid OR fromfamilyid = p_familyid) AND genericproductid IS NOT NULL) THEN
        RAISE EXCEPTION 'FamilyInUse: % has (or had) variants. Archive it instead; its history stays.', f.name USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM genericproductfamilyhistory WHERE familyid = p_familyid AND genericproductid IS NULL;
    DELETE FROM genericproductfamilies WHERE familyid = p_familyid;
    RETURN jsonb_build_object('deleted', true, 'name', f.name);
END $$;

-- ---------------------------------------------------------------------------
-- 10. Stop buying / stop selling are enforced on the server
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION trg_genericproduct_blockedlines() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE;
BEGIN
    IF NEW.genericproductid IS NULL THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' AND NEW.genericproductid IS NOT DISTINCT FROM OLD.genericproductid THEN RETURN NEW; END IF;
    SELECT * INTO p FROM genericproducts WHERE genericproductid = NEW.genericproductid;
    IF TG_TABLE_NAME = 'genericpurchaseitems' AND p.purchaseblocked THEN
        RAISE EXCEPTION 'PurchaseBlocked: % is no longer bought (stopped in Products). Choose another item.', p.productname USING ERRCODE = 'P0001';
    END IF;
    IF TG_TABLE_NAME IN ('genericsaleitems', 'genericcustomerorderitems') AND p.salesblocked
       AND COALESCE(to_jsonb(NEW)->>'itemtype', 'Product') = 'Product' THEN
        RAISE EXCEPTION 'SalesBlocked: % is not for sale (stopped in Products). Choose another item.', p.productname USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericpurchaseitems_blocked ON genericpurchaseitems;
CREATE TRIGGER trg_genericpurchaseitems_blocked BEFORE INSERT OR UPDATE OF genericproductid ON genericpurchaseitems
    FOR EACH ROW EXECUTE FUNCTION trg_genericproduct_blockedlines();
DROP TRIGGER IF EXISTS trg_genericsaleitems_blocked ON genericsaleitems;
CREATE TRIGGER trg_genericsaleitems_blocked BEFORE INSERT OR UPDATE OF genericproductid ON genericsaleitems
    FOR EACH ROW EXECUTE FUNCTION trg_genericproduct_blockedlines();
DROP TRIGGER IF EXISTS trg_genericcustomerorderitems_blocked ON genericcustomerorderitems;
CREATE TRIGGER trg_genericcustomerorderitems_blocked BEFORE INSERT OR UPDATE OF genericproductid ON genericcustomerorderitems
    FOR EACH ROW EXECUTE FUNCTION trg_genericproduct_blockedlines();

-- A draft saved before the stop cannot slip through at approval: the stock movement checks again.
CREATE OR REPLACE FUNCTION trg_genericstockmovement_blocked() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE p genericproducts%ROWTYPE;
BEGIN
    IF NEW.movementtype NOT IN ('PurchaseIn', 'SaleOut') THEN RETURN NEW; END IF;
    SELECT * INTO p FROM genericproducts WHERE genericproductid = NEW.genericproductid;
    IF NEW.movementtype = 'PurchaseIn' AND p.purchaseblocked THEN
        RAISE EXCEPTION 'PurchaseBlocked: % is no longer bought (stopped in Products). Remove it from this purchase.', p.productname USING ERRCODE = 'P0001';
    END IF;
    IF NEW.movementtype = 'SaleOut' AND p.salesblocked THEN
        RAISE EXCEPTION 'SalesBlocked: % is not for sale (stopped in Products). Remove it from this sale.', p.productname USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericstockmovement_blocked ON genericstockmovements;
CREATE TRIGGER trg_genericstockmovement_blocked BEFORE INSERT ON genericstockmovements
    FOR EACH ROW WHEN (NEW.movementtype IN ('PurchaseIn', 'SaleOut')) EXECUTE FUNCTION trg_genericstockmovement_blocked();

-- ---------------------------------------------------------------------------
-- 11. Search and the product → family map
-- ---------------------------------------------------------------------------
-- opts: {for:'Sale'|'Purchase'|'Any', familyId, includeInactive, limit, productIds:[...]}
-- Matches the product name, the family name, SKU, barcode, attribute values, and (exactly) a serial
-- identifier or batch number. A family-name match lists that family's variants. Returns a flat list
-- with the family on each row so the screen can group it.
CREATE OR REPLACE FUNCTION spgenericproduct_search(p_farmid text, p_search text, p_opts jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE
    q text := NULLIF(btrim(p_search), ''); v_norm text; v_for text := COALESCE(NULLIF(p_opts->>'for', ''), 'Any');
    v_fam integer := NULLIF(p_opts->>'familyId', '')::integer; v_inactive boolean := COALESCE((p_opts->>'includeInactive')::boolean, false);
    v_limit integer := LEAST(GREATEST(COALESCE(NULLIF(p_opts->>'limit', '')::integer, 60), 1), 300); v_ids integer[];
BEGIN
    IF jsonb_typeof(p_opts->'productIds') = 'array' THEN
        SELECT array_agg((x #>> '{}')::integer) INTO v_ids FROM jsonb_array_elements(p_opts->'productIds') x;
    END IF;
    v_norm := CASE WHEN q IS NULL THEN NULL ELSE fngenericinventory_norm(q) END;
    RETURN (
    WITH hits AS (
        SELECT p.genericproductid, min(m.rank) AS rank, (array_agg(m.why ORDER BY m.rank))[1] AS why
        FROM genericproducts p
        LEFT JOIN genericproductfamilies f ON f.familyid = p.genericproductfamilyid
        CROSS JOIN LATERAL (
            SELECT 0 AS rank, 'sku' AS why WHERE q IS NOT NULL AND lower(btrim(p.sku)) = lower(q)
            UNION ALL SELECT 0, 'barcode' WHERE q IS NOT NULL AND btrim(p.barcode) = q
            UNION ALL SELECT 1, 'serial' WHERE q IS NOT NULL AND EXISTS (
                SELECT 1 FROM genericinventoryunitidentifiers ui JOIN genericinventoryunits u ON u.genericinventoryunitid = ui.genericinventoryunitid
                WHERE u.genericproductid = p.genericproductid AND ui.farmid = p_farmid AND ui.normvalue = v_norm)
            UNION ALL SELECT 1, 'batch' WHERE q IS NOT NULL AND EXISTS (
                SELECT 1 FROM genericinventorybatches b WHERE b.genericproductid = p.genericproductid AND b.farmid = p_farmid
                AND (lower(b.lotnumber) = lower(q) OR lower(b.internalref) = lower(q)))
            UNION ALL SELECT 2, 'name' WHERE q IS NULL OR p.productname ILIKE '%' || q || '%'
            UNION ALL SELECT 3, 'family' WHERE q IS NOT NULL AND f.name ILIKE '%' || q || '%'
            UNION ALL SELECT 4, 'sku' WHERE q IS NOT NULL AND (p.sku ILIKE q || '%' OR p.barcode ILIKE q || '%')
            UNION ALL SELECT 5, 'attribute' WHERE q IS NOT NULL AND EXISTS (
                SELECT 1 FROM genericproductvariantvalues vv JOIN genericproductattributevalues v ON v.valueid = vv.valueid
                WHERE vv.genericproductid = p.genericproductid AND v.label ILIKE '%' || q || '%')
        ) m
        WHERE p.farmid = p_farmid AND p.isdeleted IS NOT TRUE
          AND (v_inactive OR p.isactive IS NOT FALSE)
          AND (v_fam IS NULL OR p.genericproductfamilyid = v_fam)
          AND (v_ids IS NULL OR p.genericproductid = ANY (v_ids))
          AND (v_for <> 'Purchase' OR (p.purchaseblocked IS NOT TRUE))
          AND (v_for <> 'Sale' OR (p.salesblocked IS NOT TRUE AND p.cansell IS NOT FALSE))
        GROUP BY p.genericproductid
        ORDER BY min(m.rank), p.genericproductid
        LIMIT v_limit
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', p.genericproductid, 'name', p.productname, 'sku', p.sku, 'barcode', p.barcode,
        'familyId', p.genericproductfamilyid, 'familyName', f.name, 'label', fngenericvariant_label(p.genericproductid),
        'values', CASE WHEN p.genericproductfamilyid IS NULL THEN '[]'::jsonb ELSE fngenericvariant_values(p.genericproductid) END,
        'unit', p.unitofmeasure, 'stock', COALESCE(p.currentstock, 0),
        'available', COALESCE((SELECT a.availablestock FROM fngenericinventory_availablestock(p_farmid, p.genericproductid) a LIMIT 1), p.currentstock, 0),
        'sellingPrice', p.sellingprice, 'costPrice', p.costprice, 'tracking', COALESCE(p.trackingmethod, 'Quantity'),
        'trackInventory', p.trackinventory, 'isActive', p.isactive IS NOT FALSE, 'purchaseBlocked', p.purchaseblocked,
        'salesBlocked', p.salesblocked, 'reorderLevel', p.minimumstockalert, 'categoryId', p.genericproductcategoryid,
        'match', h.why)
        ORDER BY h.rank, COALESCE(f.name, p.productname), fngenericvariant_label(p.genericproductid), p.productname), '[]'::jsonb)
    FROM hits h JOIN genericproducts p ON p.genericproductid = h.genericproductid
    LEFT JOIN genericproductfamilies f ON f.familyid = p.genericproductfamilyid);
END $$;

CREATE OR REPLACE FUNCTION spgenericproduct_variantmap(p_farmid text) RETURNS jsonb
LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', p.genericproductid, 'familyId', p.genericproductfamilyid, 'familyName', f.name, 'familyStatus', f.status,
        'label', fngenericvariant_label(p.genericproductid), 'values', fngenericvariant_values(p.genericproductid),
        'purchaseBlocked', p.purchaseblocked, 'salesBlocked', p.salesblocked)), '[]'::jsonb)
    FROM genericproducts p JOIN genericproductfamilies f ON f.familyid = p.genericproductfamilyid
    WHERE p.farmid = p_farmid AND p.isdeleted IS NOT TRUE
$$;
