-- 724_Gyimah_CarDealershipVehicles.postgres.sql
-- Phase 4 (car dealership on the Generic engine), part 1: vehicles, buying and receiving.
--
-- Before: every car was its own Generic product with a stock of 1 (553), bought by the
-- browser chaining product -> supplier -> purchase -> approve calls, and its costs lived in a
-- separate car-cost ledger (genericcarcosts).
-- Now:
--   * A vehicle MODEL is a Generic product with Serial tracking (identifier = VIN), optionally a
--     variant of a product family (721). genericcarmodels marks which products are vehicles.
--   * Each physical vehicle is a Generic serial unit (genericinventoryunits, 701). The car record
--     (genericcarvehicles) is the dealership extension of that unit: specs, condition, stage,
--     location, shipment, documents. One unit = one car row for life (sold, bought back, ...).
--   * A car bought ANYWHERE (Buy a car, or the ordinary Record Purchase / opening stock) gets its
--     car row from a trigger on the unit's first stock-in, so the two entry points can never make
--     two records. Buy a car itself is ONE server call that writes ONE Generic purchase.
--   * Stage (InTransit .. Available) is operational only. A car not yet at the dealership keeps its
--     unit physically 'InTransit', which the Generic engine already refuses to sell or move.
--   * Old one-product-per-car records keep working; spgenericcar_legacy_connect turns one into a
--     serial unit of its own product after the owner confirms (no merge, no repost).
-- Nothing posts money here except the Generic purchase itself. Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Module switch (Business Features), like Partnership (545)
-- ---------------------------------------------------------------------------
ALTER TABLE genericmodulesettings ADD COLUMN IF NOT EXISTS enablecardealership boolean NULL;
COMMENT ON COLUMN genericmodulesettings.enablecardealership IS
    '724: Car Dealership Management. NULL = follow the industry (on for CarDealership). Off hides the pages; history stays.';

CREATE OR REPLACE FUNCTION fngenericcar_enabled(p_farmid text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT enablecardealership FROM genericmodulesettings WHERE farmid = p_farmid),
        EXISTS (SELECT 1 FROM genericcompanyprofiles c WHERE c.farmid = p_farmid AND c.genericindustrytemplate = 'CarDealership')
        OR EXISTS (SELECT 1 FROM genericcarvehicles v WHERE v.farmid = p_farmid AND NOT v.isdeleted));
$$;

CREATE OR REPLACE FUNCTION spgenericcar_setenabled(p_farmid text, p_enabled boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_old boolean := fngenericcar_enabled(p_farmid);
BEGIN
    IF p_enabled IS NULL THEN RETURN jsonb_build_object('enabled', v_old); END IF;
    INSERT INTO genericmodulesettings (farmid, enableproducts, enableinventory, enablestockadjustments,
        enableinternaluse, enablepurchases, enablesubscriptions, enableinvoices, enablecustomerbalances,
        enablestaffpayments, enablecashaccounts, enablerecurringexpenses, enablesupplierbalances,
        enablecardealership, updatedat)
    SELECT p_farmid, d.enableproducts, d.enableinventory, d.enablestockadjustments, d.enableinternaluse,
           d.enablepurchases, d.enablesubscriptions, d.enableinvoices, d.enablecustomerbalances,
           d.enablestaffpayments, d.enablecashaccounts, d.enablerecurringexpenses, d.enablesupplierbalances,
           p_enabled, (now() AT TIME ZONE 'utc')
    FROM spgenericmodulesettings_get(p_farmid) d
    ON CONFLICT (farmid) DO UPDATE SET enablecardealership = EXCLUDED.enablecardealership, updatedat = EXCLUDED.updatedat;
    RETURN jsonb_build_object('enabled', p_enabled, 'was', v_old, 'open', fngenericcar_openobligations(p_farmid));
END $$;

-- ---------------------------------------------------------------------------
-- 2. Dealership settings: the business model (Part 6). Company tax, currency, costing and
--    recognition settings stay where they are; nothing here competes with them.
-- ---------------------------------------------------------------------------
ALTER TABLE genericcarsettings
    ADD COLUMN IF NOT EXISTS allowreservations    boolean NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS allowdeposits        boolean NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS allowpartialpayments boolean NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS releaserequiresfullpayment boolean NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS releaserequiresapproval    boolean NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS reservationdays      integer NOT NULL DEFAULT 7,
    ADD COLUMN IF NOT EXISTS stockprefix          text    NOT NULL DEFAULT 'CAR-',
    ADD COLUMN IF NOT EXISTS sellstages           jsonb   NOT NULL DEFAULT '["Received","InPrep","Available"]'::jsonb,
    ADD COLUMN IF NOT EXISTS requiredfields       jsonb   NOT NULL DEFAULT '["vin","make","model"]'::jsonb,
    ADD COLUMN IF NOT EXISTS requireddocs         jsonb   NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS locations            jsonb   NOT NULL DEFAULT '["Main showroom"]'::jsonb,
    ADD COLUMN IF NOT EXISTS importtracking       boolean NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS enforcefloorprice    boolean NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS consignmenttreatment text    NOT NULL DEFAULT 'Agency',
    ADD COLUMN IF NOT EXISTS vinstrict            boolean NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS transitdelaydays     integer NOT NULL DEFAULT 14,
    ADD COLUMN IF NOT EXISTS defaultcostcategories jsonb  NOT NULL DEFAULT '["Shipping","Import duty","Clearing","Transport","Preparation"]'::jsonb;
DO $$ BEGIN
    ALTER TABLE genericcarsettings ADD CONSTRAINT ck_genericcarsettings_consign CHECK (consignmenttreatment IN ('Agency', 'Principal'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
    ALTER TABLE genericcarsettings ADD CONSTRAINT ck_genericcarsettings_resdays CHECK (reservationdays BETWEEN 1 AND 365);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- one setting by its API name (defaults included), e.g. fngenericcar_setting(f, 'sellStages')
CREATE OR REPLACE FUNCTION fngenericcar_setting(p_farmid text, p_key text)
RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT spgenericcar_settings_get(p_farmid) -> p_key; $$;

-- settings read / save: the 554 fields plus the Phase 4 ones (one object)
CREATE OR REPLACE FUNCTION spgenericcar_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved',           s.farmid IS NOT NULL,
        'enabled',         fngenericcar_enabled(p_farmid),
        'dealsIn',         COALESCE(s.dealsin, '["BrandNew","ForeignUsed","GhanaUsed"]'::jsonb),
        'acquisitions',    COALESCE(s.acquisitions, '["Import","Distributor","LocalPurchase","TradeIn","Consignment"]'::jsonb),
        'importCurrency',  COALESCE(s.importcurrency, 'USD'),
        'registrationBy',  COALESCE(s.registrationby, 'Dealer'),
        'instalmentCount', COALESCE(s.instalmentcount, 6),
        'minDepositPct',   COALESCE(s.mindepositpct, 0),
        'commissionPct',   s.commissionpct,
        'slowDays',        COALESCE(s.slowdays, 90),
        'warrantyText',    s.warrantytext,
        'agreementTerms',  s.agreementterms,
        'allowReservations',    COALESCE(s.allowreservations, true),
        'allowDeposits',        COALESCE(s.allowdeposits, true),
        'allowPartialPayments', COALESCE(s.allowpartialpayments, true),
        'releaseRequiresFullPayment', COALESCE(s.releaserequiresfullpayment, true),
        'releaseRequiresApproval',    COALESCE(s.releaserequiresapproval, false),
        'reservationDays',      COALESCE(s.reservationdays, 7),
        'stockPrefix',          COALESCE(s.stockprefix, 'CAR-'),
        'sellStages',           COALESCE(s.sellstages, '["Received","InPrep","Available"]'::jsonb),
        'requiredFields',       COALESCE(s.requiredfields, '["vin","make","model"]'::jsonb),
        'requiredDocs',         COALESCE(s.requireddocs, '[]'::jsonb),
        'locations',            COALESCE(s.locations, '["Main showroom"]'::jsonb),
        'importTracking',       COALESCE(s.importtracking, true),
        'enforceFloorPrice',    COALESCE(s.enforcefloorprice, true),
        'consignmentTreatment', COALESCE(s.consignmenttreatment, 'Agency'),
        'vinStrict',            COALESCE(s.vinstrict, false),
        'transitDelayDays',     COALESCE(s.transitdelaydays, 14),
        'defaultCostCategories', COALESCE(s.defaultcostcategories, '["Shipping","Import duty","Clearing","Transport","Preparation"]'::jsonb))
    FROM (SELECT p_farmid AS k) k LEFT JOIN genericcarsettings s ON s.farmid = p_farmid;
$$;

DROP FUNCTION IF EXISTS spgenericcar_settings_save(text, jsonb, text);
CREATE OR REPLACE FUNCTION spgenericcar_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb);
BEGIN
    INSERT INTO genericcarsettings (farmid) VALUES (p_farmid) ON CONFLICT (farmid) DO NOTHING;
    UPDATE genericcarsettings SET
        dealsin          = COALESCE(d->'dealsIn', dealsin),
        acquisitions     = COALESCE(d->'acquisitions', acquisitions),
        importcurrency   = COALESCE(NULLIF(upper(btrim(d->>'importCurrency')), ''), importcurrency),
        registrationby   = COALESCE(NULLIF(d->>'registrationBy', ''), registrationby),
        instalmentcount  = COALESCE((d->>'instalmentCount')::int, instalmentcount),
        mindepositpct    = COALESCE((d->>'minDepositPct')::numeric, mindepositpct),
        commissionpct    = CASE WHEN d ? 'commissionPct' THEN NULLIF(d->>'commissionPct', '')::numeric ELSE commissionpct END,
        slowdays         = COALESCE((d->>'slowDays')::int, slowdays),
        warrantytext     = CASE WHEN d ? 'warrantyText' THEN NULLIF(btrim(d->>'warrantyText'), '') ELSE warrantytext END,
        agreementterms   = CASE WHEN d ? 'agreementTerms' THEN NULLIF(btrim(d->>'agreementTerms'), '') ELSE agreementterms END,
        allowreservations    = COALESCE((d->>'allowReservations')::boolean, allowreservations),
        allowdeposits        = COALESCE((d->>'allowDeposits')::boolean, allowdeposits),
        allowpartialpayments = COALESCE((d->>'allowPartialPayments')::boolean, allowpartialpayments),
        releaserequiresfullpayment = COALESCE((d->>'releaseRequiresFullPayment')::boolean, releaserequiresfullpayment),
        releaserequiresapproval    = COALESCE((d->>'releaseRequiresApproval')::boolean, releaserequiresapproval),
        reservationdays      = COALESCE((d->>'reservationDays')::int, reservationdays),
        stockprefix          = COALESCE(NULLIF(btrim(d->>'stockPrefix'), ''), stockprefix),
        sellstages           = COALESCE(d->'sellStages', sellstages),
        requiredfields       = COALESCE(d->'requiredFields', requiredfields),
        requireddocs         = COALESCE(d->'requiredDocs', requireddocs),
        locations            = COALESCE(d->'locations', locations),
        importtracking       = COALESCE((d->>'importTracking')::boolean, importtracking),
        enforcefloorprice    = COALESCE((d->>'enforceFloorPrice')::boolean, enforcefloorprice),
        consignmenttreatment = COALESCE(NULLIF(d->>'consignmentTreatment', ''), consignmenttreatment),
        vinstrict            = COALESCE((d->>'vinStrict')::boolean, vinstrict),
        transitdelaydays     = COALESCE((d->>'transitDelayDays')::int, transitdelaydays),
        defaultcostcategories = COALESCE(d->'defaultCostCategories', defaultcostcategories),
        updatedby = p_by, updatedat = now()
    WHERE farmid = p_farmid;
    IF d ? 'enabled' THEN PERFORM spgenericcar_setenabled(p_farmid, (d->>'enabled')::boolean, p_by); END IF;
    RETURN spgenericcar_settings_get(p_farmid);
END $$;

-- ---------------------------------------------------------------------------
-- 3. Vehicle models (which Generic products are vehicles) and the car record extension
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericcarmodels (
    genericproductid integer PRIMARY KEY,
    farmid           text    NOT NULL,
    make             text    NOT NULL,
    model            text    NOT NULL,
    yearmade         integer NULL,
    trimlevel        text    NULL,
    bodytype         text    NULL,
    fueltype         text    NULL,
    transmission     text    NULL,
    enginecc         integer NULL,
    drivetrain       text    NULL,
    createdby        text    NULL,
    createdat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcarmodels_farm ON genericcarmodels (farmid);

ALTER TABLE genericcarvehicles
    ADD COLUMN IF NOT EXISTS genericinventoryunitid integer NULL,
    ADD COLUMN IF NOT EXISTS ownership      text    NOT NULL DEFAULT 'Owned',
    ADD COLUMN IF NOT EXISTS location       text    NULL,
    ADD COLUMN IF NOT EXISTS shipmentid     integer NULL,
    ADD COLUMN IF NOT EXISTS genericpurchaseitemid integer NULL,
    ADD COLUMN IF NOT EXISTS intendedstage  text    NULL,
    ADD COLUMN IF NOT EXISTS datereceived   date    NULL,
    ADD COLUMN IF NOT EXISTS acquireddate   date    NULL,
    ADD COLUMN IF NOT EXISTS overallcondition text  NULL,
    ADD COLUMN IF NOT EXISTS damage         text    NULL,
    ADD COLUMN IF NOT EXISTS repairsneeded  text    NULL,
    ADD COLUMN IF NOT EXISTS servicehistory text    NULL,
    ADD COLUMN IF NOT EXISTS previousregistration text NULL,
    ADD COLUMN IF NOT EXISTS identifiertype text    NOT NULL DEFAULT 'VIN',
    ADD COLUMN IF NOT EXISTS origincity     text    NULL,
    ADD COLUMN IF NOT EXISTS destinationport text   NULL,
    ADD COLUMN IF NOT EXISTS legacyproductid integer NULL;
COMMENT ON COLUMN genericcarvehicles.genericinventoryunitid IS '724: the Generic serial unit this car is (NULL = draft purchase, consignment, or an old one-product-per-car record).';
COMMENT ON COLUMN genericcarvehicles.legacyproductid IS '724: the one-car product it had before it was connected (history only).';

DO $$ BEGIN
    ALTER TABLE genericcarvehicles DROP CONSTRAINT IF EXISTS ck_genericcarvehicles_status;
    ALTER TABLE genericcarvehicles ADD CONSTRAINT ck_genericcarvehicles_status CHECK (status IN
        ('Draft', 'Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing', 'Received', 'InPrep', 'Available',
         'Reserved', 'SoldPendingDvla', 'Delivered', 'Withdrawn', 'Returned', 'WrittenOff'));
    ALTER TABLE genericcarvehicles DROP CONSTRAINT IF EXISTS ck_genericcarvehicles_ownership;
    ALTER TABLE genericcarvehicles ADD CONSTRAINT ck_genericcarvehicles_ownership CHECK (ownership IN ('Owned', 'Consignment'));
    ALTER TABLE genericcarvehicles DROP CONSTRAINT IF EXISTS ck_genericcarvehicles_idtype;
    ALTER TABLE genericcarvehicles ADD CONSTRAINT ck_genericcarvehicles_idtype CHECK (identifiertype IN ('VIN', 'Chassis', 'Other'));
END $$;
-- many cars now share one model product
DROP INDEX IF EXISTS ux_genericcarvehicles_product;
CREATE INDEX IF NOT EXISTS ix_genericcarvehicles_product ON genericcarvehicles (farmid, genericproductid) WHERE NOT isdeleted;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarvehicles_unit ON genericcarvehicles (genericinventoryunitid)
    WHERE NOT isdeleted AND genericinventoryunitid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericcarvehicles_purchase ON genericcarvehicles (farmid, genericpurchaseid) WHERE NOT isdeleted;

-- what is still open when the owner switches the module off (shown as a warning; nothing is hidden or deleted)
CREATE OR REPLACE FUNCTION fngenericcar_openobligations(p_farmid text)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE r jsonb; n bigint;
BEGIN
    r := jsonb_build_object(
        'carsInStock', (SELECT count(*) FROM genericcarvehicles v JOIN genericinventoryunits u ON u.genericinventoryunitid = v.genericinventoryunitid
                        WHERE v.farmid = p_farmid AND NOT v.isdeleted AND u.ownership = 'Owned'),
        'soldNotReleased', (SELECT count(*) FROM genericcarvehicles v WHERE v.farmid = p_farmid AND NOT v.isdeleted AND v.status = 'SoldPendingDvla'));
    -- reservations (725) and consignments (726), once those tables exist
    IF to_regclass('genericcarreservations') IS NOT NULL THEN
        EXECUTE 'SELECT count(*) FROM genericcarreservations WHERE farmid = $1 AND status = ''Active''' INTO n USING p_farmid;
        r := r || jsonb_build_object('activeReservations', n);
    END IF;
    IF to_regclass('genericcarconsignments') IS NOT NULL THEN
        EXECUTE 'SELECT count(*) FROM genericcarconsignments WHERE farmid = $1 AND status IN (''Active'', ''Sold'')' INTO n USING p_farmid;
        r := r || jsonb_build_object('activeConsignments', n);
    END IF;
    RETURN r;
END $$;

-- every stage change, in order (operational history; posts nothing)
CREATE TABLE IF NOT EXISTS genericcarstagehistory (
    stagehistoryid     bigserial PRIMARY KEY,
    farmid             text    NOT NULL,
    genericcarvehicleid integer NOT NULL,
    fromstage          text    NULL,
    tostage            text    NOT NULL,
    location           text    NULL,
    note               text    NULL,
    changedby          text    NULL,
    changedat          timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcarstagehistory_car ON genericcarstagehistory (genericcarvehicleid, changedat);

-- shipments: one bill of lading / container can carry several cars
CREATE TABLE IF NOT EXISTS genericcarshipments (
    shipmentid         serial PRIMARY KEY,
    farmid             text    NOT NULL,
    reference          text    NOT NULL,
    shippingcompany    text    NULL,
    vesselname         text    NULL,
    containerno        text    NULL,
    blnumber           text    NULL,
    origincountry      text    NULL,
    originport         text    NULL,
    destinationcountry text    NULL,
    destinationport    text    NULL,
    shippeddate        date    NULL,
    eta                date    NULL,
    arriveddate        date    NULL,
    clearingagent      text    NULL,
    clearancestatus    text    NOT NULL DEFAULT 'NotStarted',
    clearedDate        date    NULL,
    notes              text    NULL,
    createdby          text    NULL,
    createdat          timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat          timestamp NULL,
    CONSTRAINT ck_genericcarshipments_clear CHECK (clearancestatus IN ('NotStarted', 'InProgress', 'Cleared'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarshipments_ref ON genericcarshipments (farmid, upper(reference));

-- inspections and preparation tasks (operational only; a cost goes through Add inventory cost / Expenses)
CREATE TABLE IF NOT EXISTS genericcarinspections (
    inspectionid       serial PRIMARY KEY,
    farmid             text    NOT NULL,
    genericcarvehicleid integer NOT NULL,
    inspectiondate     date    NOT NULL,
    inspector          text    NULL,
    condition          text    NULL,
    mileage            integer NULL,
    damage             text    NULL,
    repairsneeded      text    NULL,
    safetynotes        text    NULL,
    checklist          jsonb   NOT NULL DEFAULT '[]'::jsonb,
    completeddate      date    NULL,
    photos             jsonb   NOT NULL DEFAULT '[]'::jsonb,
    createdby          text    NULL,
    createdat          timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcarinspections_car ON genericcarinspections (genericcarvehicleid);

CREATE TABLE IF NOT EXISTS genericcarpreptasks (
    preptaskid         serial PRIMARY KEY,
    farmid             text    NOT NULL,
    genericcarvehicleid integer NOT NULL,
    task               text    NOT NULL,
    status             text    NOT NULL DEFAULT 'Pending',
    assignedto         text    NULL,
    duedate            date    NULL,
    completeddate      date    NULL,
    notes              text    NULL,
    createdby          text    NULL,
    createdat          timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat          timestamp NULL,
    CONSTRAINT ck_genericcarpreptasks_status CHECK (status IN ('Pending', 'InProgress', 'Completed', 'Cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_genericcarpreptasks_car ON genericcarpreptasks (genericcarvehicleid);

-- documents: categories, expiry and who uploaded them (the 553 table, extended)
ALTER TABLE genericcardocuments
    ADD COLUMN IF NOT EXISTS expirydate date NULL,
    ADD COLUMN IF NOT EXISTS restricted boolean NOT NULL DEFAULT FALSE;

-- ---------------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_nextstock(p_farmid text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE v_prefix text := COALESCE((SELECT stockprefix FROM genericcarsettings WHERE farmid = p_farmid), 'CAR-'); n int;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericcar-stockno:' || p_farmid));
    SELECT COALESCE(max(substring(stocknumber FROM '([0-9]+)$')::int), 0) + 1 INTO n
    FROM genericcarvehicles WHERE farmid = p_farmid AND stocknumber ~ '[0-9]+$';
    RETURN v_prefix || lpad(n::text, 4, '0');
END $$;

-- a VIN / chassis check: strict 17-character VIN only when the dealer asks for it; older and
-- imported vehicles often have shorter chassis numbers, so the default only needs 5+ characters
CREATE OR REPLACE FUNCTION fngenericcar_checkvin(p_farmid text, p_vin text, p_idtype text)
RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE v text := upper(regexp_replace(COALESCE(p_vin, ''), '\s', '', 'g'));
BEGIN
    IF length(v) < 5 THEN RAISE EXCEPTION 'CarVin: A chassis / VIN number needs at least 5 characters.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(p_idtype, 'VIN') = 'VIN' AND COALESCE((SELECT vinstrict FROM genericcarsettings WHERE farmid = p_farmid), false)
       AND v !~ '^[A-HJ-NPR-Z0-9]{17}$' THEN
        RAISE EXCEPTION 'CarVin: % is not a 17-character VIN (letters I, O and Q are never used). Choose "Chassis" for an older or imported vehicle.', v
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v;
END $$;

-- the unit's cost layers for its CURRENT acquisition (a bought-back car starts a new chain)
CREATE OR REPLACE FUNCTION fngenericcar_unitlayers(p_unitid integer)
RETURNS TABLE (layerid integer) LANGUAGE sql STABLE AS $$
    WITH RECURSIVE root AS (
        -- the latest acquisition: a layer of this unit that is not a split of one of its own layers
        -- (a converted old car's layer is carved from an untracked layer, so it counts as the root)
        SELECT max(l.genericcostlayerid) AS id FROM genericcostlayers l
        LEFT JOIN genericcostlayers pl ON pl.genericcostlayerid = l.splitfromlayerid
        WHERE l.genericunitid = p_unitid AND (l.splitfromlayerid IS NULL OR pl.genericunitid IS DISTINCT FROM p_unitid)
    ), tree AS (
        SELECT l.genericcostlayerid FROM genericcostlayers l JOIN root r ON l.genericcostlayerid = r.id
        UNION ALL
        SELECT c.genericcostlayerid FROM genericcostlayers c JOIN tree t ON c.splitfromlayerid = t.genericcostlayerid
    )
    SELECT genericcostlayerid FROM tree;
$$;

-- a car's costs, from the Generic records only (no car-side cost total exists any more):
--   purchase   = what the acquisition layer was bought at (before extra costs were added to it)
--   additional = approved Phase 2 inventory cost lines on this car, by category
--   held       = what is still on the books for it (remaining layer cost; deferred part shown apart)
--   recognized = cost of goods already taken for it (sale draws + late costs after the sale)
CREATE OR REPLACE FUNCTION fngenericcar_unitcosts(p_farmid text, p_unitid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH ly AS (SELECT l.* FROM genericcostlayers l WHERE l.genericcostlayerid IN (SELECT layerid FROM fngenericcar_unitlayers(p_unitid))),
    root AS (SELECT l.* FROM ly l LEFT JOIN genericcostlayers pl ON pl.genericcostlayerid = l.splitfromlayerid
             WHERE l.splitfromlayerid IS NULL OR pl.genericunitid IS DISTINCT FROM p_unitid),
    added AS (SELECT COALESCE(sum(p.layeradded), 0) AS amt FROM genericinventorycostpostings p
              WHERE p.genericcostlayerid IN (SELECT genericcostlayerid FROM root)),
    lines AS (
        SELECT COALESCE(cat.name, initcap(c.kind)) AS category, sum(cl.amount) AS amount
        FROM genericinventorycostlines cl
        JOIN genericinventorycosts c ON c.inventorycostid = cl.inventorycostid
        LEFT JOIN genericinventorycostcategories cat ON cat.categoryid = c.categoryid
        WHERE cl.farmid = p_farmid AND c.status = 'Approved'
          AND (cl.genericunitid = p_unitid OR cl.genericcostlayerid IN (SELECT genericcostlayerid FROM ly))
          AND c.costdate >= COALESCE((SELECT min(acquisitiondate)::date FROM root), '1900-01-01')
        GROUP BY 1
    ),
    cogs AS (
        SELECT COALESCE(sum(a.cost), 0)
               - COALESCE((SELECT sum(r.cost) FROM genericcostrestorations r
                           WHERE r.genericcostallocationid IN (SELECT a2.genericcostallocationid FROM genericcostallocations a2
                                                               WHERE a2.genericcostlayerid IN (SELECT genericcostlayerid FROM ly))), 0) AS amt
        FROM genericcostallocations a
        WHERE a.genericcostlayerid IN (SELECT genericcostlayerid FROM ly)
    )
    SELECT jsonb_build_object(
        'purchase',   round(COALESCE((SELECT sum(totalcost) FROM root), 0) - (SELECT amt FROM added), 2),
        'additional', round(COALESCE((SELECT sum(amount) FROM lines), 0), 2),
        'complete',   round(COALESCE((SELECT sum(totalcost) FROM root), 0) - (SELECT amt FROM added) + COALESCE((SELECT sum(amount) FROM lines), 0), 2),
        'held',       round(COALESCE((SELECT sum(remainingcost) FROM ly), 0), 2),
        'deferredHeld', round(COALESCE((SELECT sum(deferredremainingcost) FROM ly), 0), 2),
        'recognized', round((SELECT amt FROM cogs), 2),
        'acquiredOn', (SELECT min(acquisitiondate)::date FROM root),
        'scopeKind',  (SELECT scopekind FROM ly ORDER BY genericcostlayerid DESC LIMIT 1),
        'projectId',  (SELECT genericprojectid FROM ly ORDER BY genericcostlayerid DESC LIMIT 1),
        'breakdown',  COALESCE((SELECT jsonb_agg(jsonb_build_object('category', category, 'amount', round(amount, 2)) ORDER BY category) FROM lines), '[]'::jsonb));
$$;

-- idempotency for dealership actions (a double click or a retried request does nothing twice)
CREATE TABLE IF NOT EXISTS genericcarrequests (
    farmid      text NOT NULL,
    requestkey  text NOT NULL,
    kind        text NOT NULL,
    result      jsonb NOT NULL,
    createdat   timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    PRIMARY KEY (farmid, requestkey)
);

CREATE OR REPLACE FUNCTION fngenericcar_request(p_farmid text, p_key text)
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
    IF NULLIF(btrim(p_key), '') IS NULL THEN RETURN NULL; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcar-req:' || p_farmid || ':' || p_key));
    RETURN (SELECT result || jsonb_build_object('duplicate', true) FROM genericcarrequests WHERE farmid = p_farmid AND requestkey = p_key);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Keeping the car record in step with the Generic engine
-- ---------------------------------------------------------------------------
-- 5a. stage history + the unit's physical state (a car not yet at the dealership is 'InTransit',
--     which the engine refuses to sell, transfer or deliver)
CREATE OR REPLACE FUNCTION fngenericcar_stage_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' OR NEW.status IS DISTINCT FROM OLD.status THEN
        INSERT INTO genericcarstagehistory (farmid, genericcarvehicleid, fromstage, tostage, location, changedby)
        VALUES (NEW.farmid, NEW.genericcarvehicleid, CASE WHEN TG_OP = 'UPDATE' THEN OLD.status END, NEW.status, NEW.location,
                COALESCE(NEW.updatedby, NEW.createdby));
    END IF;
    IF NEW.genericinventoryunitid IS NOT NULL AND NOT NEW.isdeleted THEN
        IF NEW.status IN ('Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing') THEN
            UPDATE genericinventoryunits SET physical = 'InTransit', updatedat = (now() AT TIME ZONE 'utc')
            WHERE genericinventoryunitid = NEW.genericinventoryunitid AND ownership = 'Owned' AND physical = 'InStock';
        ELSE
            UPDATE genericinventoryunits SET physical = 'InStock', updatedat = (now() AT TIME ZONE 'utc')
            WHERE genericinventoryunitid = NEW.genericinventoryunitid AND physical = 'InTransit';
        END IF;
    END IF;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_stage ON genericcarvehicles;
CREATE TRIGGER trg_genericcar_stage AFTER INSERT OR UPDATE OF status, genericinventoryunitid ON genericcarvehicles
    FOR EACH ROW EXECUTE FUNCTION fngenericcar_stage_trg();

-- 5b. guard: a linked car keeps its VIN in step with the unit (correct it through the identifier
--     correction, 711) and cannot be deleted (its history is Generic history)
CREATE OR REPLACE FUNCTION fngenericcar_guard_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.genericinventoryunitid IS NOT NULL THEN
        IF NEW.isdeleted AND NOT OLD.isdeleted THEN
            RAISE EXCEPTION 'CarLinked: % is part of the stock records (bought, sold or adjusted) and cannot be deleted. Reverse its purchase or write it off instead.', OLD.vin
                USING ERRCODE = 'P0001';
        END IF;
        IF upper(NEW.vin) IS DISTINCT FROM upper(OLD.vin)
           AND upper(NEW.vin) IS DISTINCT FROM (SELECT upper(identifiervalue) FROM genericinventoryunits WHERE genericinventoryunitid = OLD.genericinventoryunitid) THEN
            RAISE EXCEPTION 'CarLinked: Change the chassis / VIN with "Correct identifier" on the vehicle, so the stock record changes with it.'
                USING ERRCODE = 'P0001';
        END IF;
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_guard ON genericcarvehicles;
CREATE TRIGGER trg_genericcar_guard BEFORE UPDATE ON genericcarvehicles FOR EACH ROW EXECUTE FUNCTION fngenericcar_guard_trg();

-- the stage a newly owned car starts in
CREATE OR REPLACE FUNCTION fngenericcar_startstage(p_acquisition text, p_given text)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(NULLIF(p_given, ''), CASE WHEN p_acquisition = 'Import' THEN 'InTransit' ELSE 'Received' END);
$$;

-- 5d. the link: the first time a vehicle model's serial unit comes into stock (any page),
--     it gets its car record -- the draft from Buy a car, an older record with that VIN, or a new one
CREATE OR REPLACE FUNCTION fngenericcar_linkunit(p_unitid integer, p_movementid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    m genericstockmovements; u genericinventoryunits; md genericcarmodels; c genericcarvehicles;
    d jsonb; v_vin text; v_stage text; v_acq text; v_sup integer; v_today date;
BEGIN
    SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = p_unitid;
    SELECT * INTO md FROM genericcarmodels WHERE genericproductid = u.genericproductid;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = p_movementid;
    IF NOT FOUND OR m.movementtype NOT IN ('PurchaseIn', 'OpeningStock', 'AdjustmentIn')
       OR m.reversesmovementid IS NOT NULL OR m.restoresmovementid IS NOT NULL THEN RETURN; END IF;
    v_vin := upper(btrim(u.identifiervalue));
    v_today := m.movementdate::date;
    IF m.referencetype = 'Purchase' THEN
        SELECT genericsupplierid INTO v_sup FROM genericpurchases WHERE genericpurchaseid = m.referenceid;
        SELECT x INTO d FROM genericpurchaseitems i, jsonb_array_elements(COALESCE(i.trackingdraft, '[]'::jsonb)) x
        WHERE i.genericpurchaseid = m.referenceid AND i.genericproductid = u.genericproductid
          AND upper(btrim(x->>'identifier')) = v_vin
        LIMIT 1;
    END IF;
    d := COALESCE(d->'vehicle', '{}'::jsonb);

    -- already this unit's car: a car bought back starts a new acquisition on the same record
    SELECT * INTO c FROM genericcarvehicles WHERE genericinventoryunitid = u.genericinventoryunitid AND NOT isdeleted;
    IF FOUND THEN
        IF m.movementtype = 'PurchaseIn' AND c.genericpurchaseid IS DISTINCT FROM m.referenceid THEN
            v_acq := COALESCE(NULLIF(d->>'acquisition', ''), CASE WHEN c.acquisition = 'Consignment' THEN 'LocalPurchase' ELSE c.acquisition END);
            v_stage := fngenericcar_startstage(v_acq, d->>'stage');
            UPDATE genericcarvehicles SET genericpurchaseid = m.referenceid, genericpurchaseitemid = m.sourcelineid, genericsupplierid = v_sup,
                   purchasedate = v_today, acquireddate = v_today, acquisition = v_acq, ownership = 'Owned', status = v_stage,
                   datereceived = CASE WHEN v_stage IN ('Received', 'InPrep', 'Available') THEN v_today END,
                   mileage = COALESCE(NULLIF(d->>'mileage', '')::int, mileage),
                   askingprice = COALESCE(NULLIF(d->>'askingPrice', '')::numeric, askingprice),
                   updatedby = m.createdby, updatedat = (now() AT TIME ZONE 'utc')
            WHERE genericcarvehicleid = c.genericcarvehicleid;
        END IF;
        RETURN;
    END IF;

    -- a draft from Buy a car, or an older record of the same physical car (sold before / consignment)
    SELECT * INTO c FROM genericcarvehicles
    WHERE farmid = m.farmid AND NOT isdeleted AND genericinventoryunitid IS NULL AND upper(vin) = v_vin
    ORDER BY (status = 'Draft' AND genericpurchaseid = m.referenceid) DESC, genericcarvehicleid DESC
    LIMIT 1 FOR UPDATE;
    IF FOUND THEN
        IF c.status <> 'Draft' AND c.ownership = 'Owned' AND c.genericproductid IS NOT NULL AND c.genericproductid <> u.genericproductid
           AND COALESCE((SELECT currentstock FROM genericproducts WHERE genericproductid = c.genericproductid), 0) > 0 THEN
            RAISE EXCEPTION 'CarDuplicate: % is already in stock as "%" (an older one-car record). Connect that record under Vehicle stock instead of buying it again.',
                v_vin, (SELECT productname FROM genericproducts WHERE genericproductid = c.genericproductid) USING ERRCODE = 'P0001';
        END IF;
        v_acq := CASE WHEN c.status = 'Draft' THEN c.acquisition
                      ELSE COALESCE(NULLIF(d->>'acquisition', ''), CASE WHEN c.acquisition = 'Consignment' THEN 'LocalPurchase' ELSE c.acquisition END) END;
        v_stage := fngenericcar_startstage(v_acq, COALESCE(CASE WHEN c.status = 'Draft' THEN c.intendedstage END, d->>'stage'));
        UPDATE genericcarvehicles SET
            genericinventoryunitid = u.genericinventoryunitid,
            legacyproductid = CASE WHEN c.genericproductid IS DISTINCT FROM u.genericproductid AND c.status <> 'Draft' THEN c.genericproductid ELSE legacyproductid END,
            genericproductid = u.genericproductid,
            genericpurchaseid = CASE WHEN m.referencetype = 'Purchase' THEN m.referenceid ELSE genericpurchaseid END,
            genericpurchaseitemid = CASE WHEN m.referencetype = 'Purchase' THEN m.sourcelineid ELSE genericpurchaseitemid END,
            genericsupplierid = COALESCE(v_sup, genericsupplierid),
            ownership = 'Owned', acquisition = v_acq, status = v_stage, intendedstage = NULL,
            purchasedate = COALESCE(purchasedate, v_today), acquireddate = v_today,
            datereceived = CASE WHEN v_stage IN ('Received', 'InPrep', 'Available') THEN v_today ELSE datereceived END,
            updatedby = m.createdby, updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericcarvehicleid = c.genericcarvehicleid;
        RETURN;
    END IF;

    -- bought through the ordinary Record Purchase / opening stock: a new car record from the model
    v_acq := COALESCE(NULLIF(d->>'acquisition', ''), CASE WHEN m.referencetype = 'Purchase' THEN 'Distributor' ELSE 'LocalPurchase' END);
    v_stage := fngenericcar_startstage(v_acq, d->>'stage');
    INSERT INTO genericcarvehicles (farmid, genericproductid, genericinventoryunitid, stocknumber, vin, identifiertype, make, model,
        trimlevel, yearmade, enginecc, fueltype, transmission, drivetrain, bodytype, steering, exteriorcolour, interiorcolour,
        mileage, mileageunit, plateno, condition, acquisition, ownership, status, askingprice, floorprice,
        sourcename, sourcecountry, purchasedate, acquireddate, datereceived, genericsupplierid, genericpurchaseid, genericpurchaseitemid,
        foreignprice, currency, exchangerate, location, shipmentid, notes, createdby)
    VALUES (m.farmid, u.genericproductid, u.genericinventoryunitid,
        COALESCE(NULLIF(btrim(d->>'stockNumber'), ''), fngenericcar_nextstock(m.farmid)),
        v_vin, COALESCE(NULLIF(d->>'identifierType', ''), 'VIN'),
        COALESCE(NULLIF(d->>'make', ''), md.make), COALESCE(NULLIF(d->>'model', ''), md.model),
        COALESCE(NULLIF(d->>'trim', ''), md.trimlevel), COALESCE(NULLIF(d->>'year', '')::int, md.yearmade),
        COALESCE(NULLIF(d->>'engineCc', '')::int, md.enginecc), COALESCE(NULLIF(d->>'fuelType', ''), md.fueltype),
        COALESCE(NULLIF(d->>'transmission', ''), md.transmission), COALESCE(NULLIF(d->>'drivetrain', ''), md.drivetrain),
        COALESCE(NULLIF(d->>'bodyType', ''), md.bodytype), COALESCE(NULLIF(d->>'steering', ''), 'LHD'),
        NULLIF(d->>'colour', ''), NULLIF(d->>'interiorColour', ''), NULLIF(d->>'mileage', '')::int, COALESCE(NULLIF(d->>'mileageUnit', ''), 'km'),
        NULLIF(d->>'plate', ''),
        COALESCE(NULLIF(d->>'condition', ''), CASE v_acq WHEN 'Distributor' THEN 'BrandNew' WHEN 'Import' THEN 'ForeignUsed' ELSE 'GhanaUsed' END),
        v_acq, 'Owned', v_stage, NULLIF(d->>'askingPrice', '')::numeric, NULLIF(d->>'floorPrice', '')::numeric,
        (SELECT suppliername FROM genericsuppliers WHERE genericsupplierid = v_sup), NULLIF(d->>'sourceCountry', ''),
        v_today, v_today, CASE WHEN v_stage IN ('Received', 'InPrep', 'Available') THEN v_today END,
        v_sup, CASE WHEN m.referencetype = 'Purchase' THEN m.referenceid END, CASE WHEN m.referencetype = 'Purchase' THEN m.sourcelineid END,
        NULLIF(d->>'foreignPrice', '')::numeric, NULLIF(upper(d->>'currency'), ''), NULLIF(d->>'exchangeRate', '')::numeric,
        COALESCE(NULLIF(d->>'location', ''), fngenericcar_setting(m.farmid, 'locations')->>0), NULLIF(d->>'shipmentId', '')::int,
        NULLIF(d->>'notes', ''), m.createdby);
    RETURN;
END $$;
-- one trigger on the stock item: VIN corrections, the first stock-in (link), and the car's stage
-- following a sale / write-off / return done on any Generic page
CREATE OR REPLACE FUNCTION fngenericcar_unit_trg() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_type text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarmodels WHERE genericproductid = NEW.genericproductid)
       AND NOT EXISTS (SELECT 1 FROM genericcarvehicles WHERE genericinventoryunitid = NEW.genericinventoryunitid) THEN
        RETURN NULL;
    END IF;
    IF NEW.identifiervalue IS DISTINCT FROM OLD.identifiervalue THEN
        UPDATE genericcarvehicles SET vin = upper(NEW.identifiervalue), updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericinventoryunitid = NEW.genericinventoryunitid AND NOT isdeleted;
    END IF;
    IF NEW.lastmovementid IS DISTINCT FROM OLD.lastmovementid AND NEW.ownership = 'Owned' THEN
        SELECT movementtype INTO v_type FROM genericstockmovements WHERE genericstockmovementid = NEW.lastmovementid;
        IF v_type IN ('PurchaseIn', 'OpeningStock', 'AdjustmentIn') THEN
            PERFORM fngenericcar_linkunit(NEW.genericinventoryunitid, NEW.lastmovementid);
            RETURN NULL;
        END IF;
    END IF;
    IF NEW.ownership IS DISTINCT FROM OLD.ownership OR NEW.disposition IS DISTINCT FROM OLD.disposition THEN
        UPDATE genericcarvehicles v SET
            status = CASE
                WHEN NEW.ownership = 'NotOwned' AND NEW.disposition = 'Sold' THEN
                    CASE WHEN v.status = 'Delivered' THEN 'Delivered' ELSE 'SoldPendingDvla' END
                WHEN NEW.ownership = 'NotOwned' AND NEW.disposition IN ('Reversed', 'ReturnedToSupplier') THEN 'Returned'
                WHEN NEW.ownership = 'NotOwned' THEN 'WrittenOff'
                WHEN NEW.ownership = 'Owned' AND v.status IN ('SoldPendingDvla', 'Delivered', 'WrittenOff', 'Returned') THEN 'Available'
                ELSE v.status END,
            updatedat = (now() AT TIME ZONE 'utc')
        WHERE v.genericinventoryunitid = NEW.genericinventoryunitid AND NOT v.isdeleted;
    END IF;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_linkunit ON genericstockmovementtracking;
DROP TRIGGER IF EXISTS trg_genericcar_unit ON genericinventoryunits;
CREATE TRIGGER trg_genericcar_unit AFTER UPDATE OF identifiervalue, ownership, disposition, lastmovementid ON genericinventoryunits
    FOR EACH ROW EXECUTE FUNCTION fngenericcar_unit_trg();
DROP FUNCTION IF EXISTS fngenericcar_linkunit_trg();

-- DVLA checklist for a new car record (was added by vehicle_save; now by the insert itself, for every entry point)
CREATE OR REPLACE FUNCTION fngenericcar_dvla_trg() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_step text; n int := 0;
BEGIN
    IF NEW.status <> 'Draft' AND NOT EXISTS (SELECT 1 FROM genericcardvlasteps WHERE genericcarvehicleid = NEW.genericcarvehicleid) THEN
        FOREACH v_step IN ARRAY fngenericcar_defaultsteps(NEW.condition) LOOP
            n := n + 1;
            INSERT INTO genericcardvlasteps (farmid, genericcarvehicleid, stepno, step) VALUES (NEW.farmid, NEW.genericcarvehicleid, n, v_step);
        END LOOP;
    END IF;
    RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_dvla ON genericcarvehicles;
CREATE TRIGGER trg_genericcar_dvla AFTER INSERT OR UPDATE OF status ON genericcarvehicles
    FOR EACH ROW EXECUTE FUNCTION fngenericcar_dvla_trg();

-- draft car rows whose purchase was cancelled / deleted, or approved without that VIN (edited on the
-- purchase page), are left-overs: removed. Approval itself links the drafts while it posts the stock,
-- so the clean-up runs from the car pages and the next Buy, never inside the approval.
CREATE OR REPLACE FUNCTION fngenericcar_cleandrafts(p_farmid text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE n integer;
BEGIN
    DELETE FROM genericcarstagehistory h USING genericcarvehicles v
    WHERE h.genericcarvehicleid = v.genericcarvehicleid AND v.farmid = p_farmid AND v.status = 'Draft' AND v.genericinventoryunitid IS NULL
      AND NOT EXISTS (SELECT 1 FROM genericpurchases pu WHERE pu.genericpurchaseid = v.genericpurchaseid AND pu.status = 'Draft' AND NOT COALESCE(pu.isdeleted, false));
    DELETE FROM genericcarvehicles v
    WHERE v.farmid = p_farmid AND v.status = 'Draft' AND v.genericinventoryunitid IS NULL
      AND NOT EXISTS (SELECT 1 FROM genericpurchases pu WHERE pu.genericpurchaseid = v.genericpurchaseid AND pu.status = 'Draft' AND NOT COALESCE(pu.isdeleted, false));
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_purchase ON genericpurchases;
DROP FUNCTION IF EXISTS fngenericcar_purchase_trg();

-- ---------------------------------------------------------------------------
-- 6. Vehicle models
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_modelname(p_m jsonb)
RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT btrim(concat_ws(' ', NULLIF(p_m->>'year', ''), btrim(p_m->>'make'), btrim(p_m->>'model'), NULLIF(btrim(p_m->>'trim'), '')));
$$;

-- find or create the vehicle model product (Serial tracking by VIN); a product the dealer picks becomes a model
CREATE OR REPLACE FUNCTION spgenericcar_model_ensure(p_farmid text, p_model jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE
    v_pid integer := NULLIF(p_model->>'productId', '')::int;
    v_make text := NULLIF(btrim(p_model->>'make'), ''); v_mod text := NULLIF(btrim(p_model->>'model'), '');
    v_year int := NULLIF(p_model->>'year', '')::int; v_trim text := NULLIF(btrim(p_model->>'trim'), '');
    p genericproducts;
BEGIN
    IF v_pid IS NOT NULL THEN
        SELECT * INTO p FROM genericproducts WHERE genericproductid = v_pid AND farmid = p_farmid AND NOT isdeleted;
        IF NOT FOUND THEN RAISE EXCEPTION 'CarModel: Product % was not found.', v_pid USING ERRCODE = 'P0001'; END IF;
        IF NOT EXISTS (SELECT 1 FROM genericcarmodels WHERE genericproductid = v_pid) THEN
            IF EXISTS (SELECT 1 FROM genericcarvehicles WHERE genericproductid = v_pid AND NOT isdeleted AND genericinventoryunitid IS NULL AND status <> 'Draft') THEN
                RAISE EXCEPTION 'CarModel: "%" is an older one-car product. Connect it under Connect old cars instead.', p.productname USING ERRCODE = 'P0001';
            END IF;
            IF COALESCE(p.trackingmethod, 'Quantity') <> 'Serial' THEN
                PERFORM spgenericproduct_settracking(p_farmid, v_pid, 'Serial',
                    jsonb_build_object('identifierKey', 'vin', 'identifierLabel', 'VIN / chassis', 'identifierScope', 'Company'), p_by, 'Vehicle model (724)');
            END IF;
            INSERT INTO genericcarmodels (genericproductid, farmid, make, model, yearmade, trimlevel, bodytype, fueltype, transmission, enginecc, drivetrain, createdby)
            VALUES (v_pid, p_farmid, COALESCE(v_make, split_part(p.productname, ' ', 1)), COALESCE(v_mod, p.productname), v_year, v_trim,
                    NULLIF(p_model->>'bodyType', ''), NULLIF(p_model->>'fuelType', ''), NULLIF(p_model->>'transmission', ''),
                    NULLIF(p_model->>'engineCc', '')::int, NULLIF(p_model->>'drivetrain', ''), p_by);
        END IF;
        RETURN v_pid;
    END IF;
    IF v_make IS NULL OR v_mod IS NULL THEN RAISE EXCEPTION 'CarModel: Enter the make and model.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcar-model:' || p_farmid));
    SELECT m.genericproductid INTO v_pid FROM genericcarmodels m JOIN genericproducts gp ON gp.genericproductid = m.genericproductid AND NOT gp.isdeleted
    WHERE m.farmid = p_farmid AND lower(m.make) = lower(v_make) AND lower(m.model) = lower(v_mod)
      AND m.yearmade IS NOT DISTINCT FROM v_year AND lower(COALESCE(m.trimlevel, '')) = lower(COALESCE(v_trim, ''))
    ORDER BY m.genericproductid LIMIT 1;
    IF v_pid IS NOT NULL THEN RETURN v_pid; END IF;
    v_pid := spgenericproduct_insert(p_farmid, NULL, fngenericcar_modelname(p_model), NULL, NULL,
        'Vehicle model (one stock item per chassis / VIN)', 'unit', 'unit', 'unit', 0, COALESCE(NULLIF(p_model->>'sellingPrice', '')::numeric, 0),
        0, 0, 0, 0, true, NULL, 'Product', true, false, false, true, NULL, NULL, false, p_by, NULL);
    PERFORM spgenericproduct_settracking(p_farmid, v_pid, 'Serial',
        jsonb_build_object('identifierKey', 'vin', 'identifierLabel', 'VIN / chassis', 'identifierScope', 'Company'), p_by, 'Vehicle model (724)');
    INSERT INTO genericcarmodels (genericproductid, farmid, make, model, yearmade, trimlevel, bodytype, fueltype, transmission, enginecc, drivetrain, createdby)
    VALUES (v_pid, p_farmid, v_make, v_mod, v_year, v_trim, NULLIF(p_model->>'bodyType', ''), NULLIF(p_model->>'fuelType', ''),
            NULLIF(p_model->>'transmission', ''), NULLIF(p_model->>'engineCc', '')::int, NULLIF(p_model->>'drivetrain', ''), p_by);
    RETURN v_pid;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_model_list(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', m.genericproductid, 'productName', p.productname, 'make', m.make, 'model', m.model, 'year', m.yearmade,
        'trim', m.trimlevel, 'bodyType', m.bodytype, 'fuelType', m.fueltype, 'transmission', m.transmission,
        'engineCc', m.enginecc, 'drivetrain', m.drivetrain, 'familyId', p.genericproductfamilyid, 'isActive', p.isactive,
        'inStock', COALESCE(p.currentstock, 0), 'sellingPrice', p.sellingprice)
        ORDER BY m.make, m.model, m.yearmade DESC NULLS LAST, m.trimlevel), '[]'::jsonb)
    FROM genericcarmodels m JOIN genericproducts p ON p.genericproductid = m.genericproductid AND NOT p.isdeleted
    WHERE m.farmid = p_farmid;
$$;

-- ---------------------------------------------------------------------------
-- 7. Buy vehicles: ONE call, ONE Generic purchase (bulk; draft or approved; projects; tax stays the purchase's)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcar_acquire(p_farmid text, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    d jsonb := COALESCE(p_data, '{}'::jsonb);
    v_key text := NULLIF(btrim(d->>'requestKey'), '');
    v_prev jsonb; v_sup integer; v_pid integer; v_purchase integer; v_items jsonb := '[]'::jsonb;
    v_acq text := COALESCE(NULLIF(d->>'acquisition', ''), 'LocalPurchase');
    v_stage text; v_vin text; v_ex genericcarvehicles; v_out jsonb := '[]'::jsonb; v_id integer;
    v_date date := COALESCE(NULLIF(d->>'purchaseDate', '')::date, fncompany_businessdate(p_farmid));
    v_approve boolean := COALESCE((d->>'approve')::boolean, true);
    v_ship integer := NULLIF(d->>'shipmentId', '')::int;
    x jsonb; i int := 0; v_lines jsonb := '[]'::jsonb; v_req text[];
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    PERFORM fngenericcar_cleandrafts(p_farmid);
    IF jsonb_typeof(d->'vehicles') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'vehicles') = 0 THEN
        RAISE EXCEPTION 'CarBuy: Add at least one vehicle.' USING ERRCODE = 'P0001';
    END IF;
    IF v_acq NOT IN ('Import', 'Distributor', 'LocalPurchase', 'TradeIn') THEN
        RAISE EXCEPTION 'CarBuy: % cars are not bought here (consignment cars are received under Consignment).', v_acq USING ERRCODE = 'P0001';
    END IF;
    IF v_ship IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcarshipments WHERE shipmentid = v_ship AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'CarBuy: Shipment % was not found.', v_ship USING ERRCODE = 'P0001';
    END IF;
    SELECT ARRAY(SELECT jsonb_array_elements_text(fngenericcar_setting(p_farmid, 'requiredFields'))) INTO v_req;

    -- supplier: chosen, or created from a name
    v_sup := NULLIF(d->>'supplierId', '')::int;
    IF v_sup IS NULL AND NULLIF(btrim(d#>>'{supplier,name}'), '') IS NOT NULL THEN
        SELECT genericsupplierid INTO v_sup FROM genericsuppliers
        WHERE farmid = p_farmid AND lower(btrim(suppliername)) = lower(btrim(d#>>'{supplier,name}')) AND COALESCE(isdeleted, false) = false
        ORDER BY genericsupplierid LIMIT 1;
        IF v_sup IS NULL THEN
            v_sup := spgenericsupplier_insert(p_farmid, btrim(d#>>'{supplier,name}'), COALESCE(NULLIF(d#>>'{supplier,type}', ''), 'Vehicle supplier'),
                NULLIF(d#>>'{supplier,phone}', ''), NULLIF(d#>>'{supplier,email}', ''), NULLIF(d#>>'{supplier,location}', ''), NULL,
                0, 0, true, NULL, p_by);
        END IF;
    END IF;
    IF v_sup IS NULL THEN RAISE EXCEPTION 'CarBuy: Choose who you are buying from.' USING ERRCODE = 'P0001'; END IF;

    FOR x IN SELECT * FROM jsonb_array_elements(d->'vehicles') LOOP
        i := i + 1;
        v_vin := fngenericcar_checkvin(p_farmid, x->>'vin', x->>'identifierType');
        IF (SELECT count(*) FROM jsonb_array_elements(d->'vehicles') y
            WHERE upper(regexp_replace(COALESCE(y->>'vin', ''), '\s', '', 'g')) = v_vin) > 1 THEN
            RAISE EXCEPTION 'CarBuy: % is entered twice on this purchase.', v_vin USING ERRCODE = 'P0001';
        END IF;
        IF NOT COALESCE((x->>'cost')::numeric > 0, false) THEN
            RAISE EXCEPTION 'CarBuy: Enter the price for vehicle % (%).', i, v_vin USING ERRCODE = 'P0001';
        END IF;
        IF 'mileage' = ANY (v_req) AND NULLIF(x->>'mileage', '') IS NULL THEN
            RAISE EXCEPTION 'CarBuy: Enter the mileage for %.', v_vin USING ERRCODE = 'P0001';
        END IF;
        IF 'colour' = ANY (v_req) AND NULLIF(x->>'colour', '') IS NULL THEN
            RAISE EXCEPTION 'CarBuy: Enter the colour for %.', v_vin USING ERRCODE = 'P0001';
        END IF;
        v_pid := spgenericcar_model_ensure(p_farmid,
            COALESCE(x->'model', '{}'::jsonb) || CASE WHEN NULLIF(x->>'productId', '') IS NOT NULL
                                                     THEN jsonb_build_object('productId', x->>'productId') ELSE '{}'::jsonb END, p_by);
        IF COALESCE((SELECT purchaseblocked FROM genericproducts WHERE genericproductid = v_pid), false) THEN
            RAISE EXCEPTION 'CarBuy: Buying "%" is switched off.', (SELECT productname FROM genericproducts WHERE genericproductid = v_pid) USING ERRCODE = 'P0001';
        END IF;

        -- the same physical car already on the books?
        SELECT * INTO v_ex FROM genericcarvehicles WHERE farmid = p_farmid AND NOT isdeleted AND upper(vin) = v_vin FOR UPDATE;
        IF FOUND THEN
            IF v_ex.status = 'Draft' THEN
                RAISE EXCEPTION 'CarDuplicate: % is already on draft purchase #%.', v_vin, v_ex.genericpurchaseid USING ERRCODE = 'P0001';
            ELSIF v_ex.genericinventoryunitid IS NOT NULL
                  AND (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = v_ex.genericinventoryunitid) = 'Owned' THEN
                RAISE EXCEPTION 'CarDuplicate: % is already in stock (%).', v_vin, v_ex.stocknumber USING ERRCODE = 'P0001';
            ELSIF v_ex.genericinventoryunitid IS NULL AND v_ex.ownership = 'Consignment' AND v_ex.status NOT IN ('Returned', 'Delivered', 'WrittenOff') THEN
                RAISE EXCEPTION 'CarDuplicate: % is here on consignment (%). Buy it from its owner under Consignment.', v_vin, v_ex.stocknumber USING ERRCODE = 'P0001';
            ELSIF v_ex.genericinventoryunitid IS NULL AND v_ex.genericproductid IS NOT NULL
                  AND COALESCE((SELECT currentstock FROM genericproducts WHERE genericproductid = v_ex.genericproductid), 0) > 0 THEN
                RAISE EXCEPTION 'CarDuplicate: % is already in stock as an older one-car record (%). Connect it under Connect old cars.', v_vin, v_ex.stocknumber
                    USING ERRCODE = 'P0001';
            END IF;
            v_id := v_ex.genericcarvehicleid;     -- bought back: the same record continues (the link updates it)
            IF v_ex.genericinventoryunitid IS NOT NULL THEN   -- and stays under its model (one VIN = one stock item)
                v_pid := (SELECT genericproductid FROM genericinventoryunits WHERE genericinventoryunitid = v_ex.genericinventoryunitid);
            END IF;
        ELSE
            v_id := NULL;
        END IF;

        v_stage := fngenericcar_startstage(COALESCE(NULLIF(x->>'acquisition', ''), v_acq), x->>'stage');
        v_items := v_items || jsonb_build_object(
            'genericproductid', v_pid, 'description', COALESCE(NULLIF(x->>'description', ''), fngenericcar_modelname(COALESCE(x->'model', '{}'::jsonb)), v_vin) || ' — ' || v_vin,
            'quantity', 1, 'unitcost', (x->>'cost')::numeric, 'discountamount', COALESCE(NULLIF(x->>'discount', '')::numeric, 0),
            'notes', NULLIF(x->>'notes', ''), 'taxmode', NULLIF(x->>'taxMode', ''), 'taxrate', NULLIF(x->>'taxRate', '')::numeric,
            'taxamount', NULLIF(x->>'taxAmount', '')::numeric, 'taxinclusive', NULLIF(x->>'taxInclusive', '')::boolean,
            'recoverability', NULLIF(x->>'recoverability', ''),
            'tracking', jsonb_build_array(jsonb_build_object('identifier', v_vin, 'cost', (x->>'cost')::numeric - COALESCE(NULLIF(x->>'discount', '')::numeric, 0),
                'condition', NULLIF(x->>'condition', ''),
                'vehicle', (x - 'model' - 'cost' - 'vin') || COALESCE(x->'model', '{}'::jsonb)
                           || jsonb_build_object('acquisition', COALESCE(NULLIF(x->>'acquisition', ''), v_acq), 'stage', v_stage,
                                                 'shipmentId', COALESCE(NULLIF(x->>'shipmentId', '')::int, v_ship),
                                                 'location', COALESCE(NULLIF(x->>'location', ''), NULLIF(d->>'location', ''))))));
        v_lines := v_lines || jsonb_build_object('vin', v_vin, 'productId', v_pid, 'existing', v_id, 'x', x, 'stage', v_stage);
    END LOOP;

    v_purchase := spgenericpurchase_insert(p_farmid, v_date, v_sup, NULL, COALESCE(NULLIF(d->>'headerDiscount', '')::numeric, 0),
        COALESCE(NULLIF(d->>'taxAmount', '')::numeric, 0), COALESCE(NULLIF(d->>'amountPaid', '')::numeric, 0),
        NULLIF(d->>'paymentMethod', ''), NULLIF(d->>'cashAccountId', '')::int, NULLIF(d->>'invoiceNumber', ''), NULLIF(d->>'receiptUrl', ''),
        NULL, NULLIF(d->>'notes', ''), p_by, v_items, COALESCE((d->>'taxInclusive')::boolean, false));
    IF d ? 'projects' AND jsonb_typeof(d->'projects') = 'object' THEN
        PERFORM spgenericproject_attach(p_farmid, 'Purchase', v_purchase, d->'projects', p_by);
    END IF;

    -- draft car records (visible as Ordered before approval); a bought-back car keeps its record
    FOR x IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
        IF (x->>'existing') IS NULL THEN
            INSERT INTO genericcarvehicles (farmid, genericproductid, stocknumber, vin, identifiertype, make, model, trimlevel, yearmade,
                enginecc, fueltype, transmission, drivetrain, bodytype, steering, exteriorcolour, interiorcolour, mileage, mileageunit, plateno,
                condition, acquisition, ownership, status, intendedstage, askingprice, floorprice, sourcename, sourcecountry, purchasedate,
                genericsupplierid, genericpurchaseid, foreignprice, currency, exchangerate, location, shipmentid, origincity, destinationport,
                blnumber, vesselname, containerno, eta, keycount, overallcondition, damage, notes, createdby)
            SELECT p_farmid, (x->>'productId')::int, COALESCE(NULLIF(btrim(v->>'stockNumber'), ''), fngenericcar_nextstock(p_farmid)), x->>'vin',
                COALESCE(NULLIF(v->>'identifierType', ''), 'VIN'),
                COALESCE(NULLIF(v#>>'{model,make}', ''), m.make), COALESCE(NULLIF(v#>>'{model,model}', ''), m.model),
                COALESCE(NULLIF(v#>>'{model,trim}', ''), m.trimlevel), COALESCE(NULLIF(v#>>'{model,year}', '')::int, m.yearmade),
                COALESCE(NULLIF(v->>'engineCc', '')::int, m.enginecc), COALESCE(NULLIF(v->>'fuelType', ''), m.fueltype),
                COALESCE(NULLIF(v->>'transmission', ''), m.transmission), COALESCE(NULLIF(v->>'drivetrain', ''), m.drivetrain),
                COALESCE(NULLIF(v->>'bodyType', ''), m.bodytype), COALESCE(NULLIF(v->>'steering', ''), 'LHD'),
                NULLIF(v->>'colour', ''), NULLIF(v->>'interiorColour', ''), NULLIF(v->>'mileage', '')::int, COALESCE(NULLIF(v->>'mileageUnit', ''), 'km'),
                NULLIF(upper(btrim(v->>'plate')), ''),
                COALESCE(NULLIF(v->>'condition', ''), CASE COALESCE(NULLIF(v->>'acquisition', ''), v_acq) WHEN 'Distributor' THEN 'BrandNew' WHEN 'Import' THEN 'ForeignUsed' ELSE 'GhanaUsed' END),
                COALESCE(NULLIF(v->>'acquisition', ''), v_acq), 'Owned', 'Draft', x->>'stage',
                NULLIF(v->>'askingPrice', '')::numeric, NULLIF(v->>'floorPrice', '')::numeric,
                (SELECT suppliername FROM genericsuppliers WHERE genericsupplierid = v_sup), NULLIF(v->>'sourceCountry', ''), v_date,
                v_sup, v_purchase, NULLIF(v->>'foreignPrice', '')::numeric, NULLIF(upper(v->>'currency'), ''), NULLIF(v->>'exchangeRate', '')::numeric,
                COALESCE(NULLIF(v->>'location', ''), NULLIF(d->>'location', ''), fngenericcar_setting(p_farmid, 'locations')->>0),
                COALESCE(NULLIF(v->>'shipmentId', '')::int, v_ship), NULLIF(v->>'originCity', ''), NULLIF(v->>'destinationPort', ''),
                NULLIF(v->>'blNumber', ''), NULLIF(v->>'vesselName', ''), NULLIF(upper(v->>'containerNo'), ''), NULLIF(v->>'eta', '')::date,
                NULLIF(v->>'keyCount', '')::int, NULLIF(v->>'overallCondition', ''), NULLIF(v->>'damage', ''), NULLIF(v->>'notes', ''), p_by
            FROM (SELECT x->'x' AS v) q, genericcarmodels m WHERE m.genericproductid = (x->>'productId')::int;
        END IF;
    END LOOP;

    IF v_approve THEN
        PERFORM spgenericpurchase_approve(v_purchase, p_farmid, p_by);
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('vehicleId', v.genericcarvehicleid, 'vin', v.vin, 'stockNumber', v.stocknumber,
                                                 'status', v.status, 'unitId', v.genericinventoryunitid) ORDER BY v.genericcarvehicleid), '[]'::jsonb)
    INTO v_out FROM genericcarvehicles v
    WHERE v.farmid = p_farmid AND NOT v.isdeleted AND upper(v.vin) IN (SELECT ln->>'vin' FROM jsonb_array_elements(v_lines) ln);

    v_out := jsonb_build_object('purchaseId', v_purchase, 'approved', v_approve, 'supplierId', v_sup, 'vehicles', v_out);
    IF v_key IS NOT NULL THEN
        INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'Acquire', v_out);
    END IF;
    RETURN v_out;
END $$;

-- ---------------------------------------------------------------------------
-- 8. Receiving and stages (operational only: no money, no stock quantity change)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_issold(p_farmid text, p_id integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = p_id AND cs.status = 'Active')
        OR EXISTS (SELECT 1 FROM genericcarvehicles v JOIN genericinventoryunits u ON u.genericinventoryunitid = v.genericinventoryunitid
                   WHERE v.genericcarvehicleid = p_id AND u.ownership = 'NotOwned' AND u.disposition = 'Sold');
$$;

-- move a car to a stage before it is sold (the sale, reservation and release flows set the later stages)
CREATE OR REPLACE FUNCTION spgenericcar_setstage(p_farmid text, p_id integer, p_stage text, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v genericcarvehicles; d jsonb := COALESCE(p_data, '{}'::jsonb); u genericinventoryunits;
        v_date date := COALESCE(NULLIF(d->>'date', '')::date, fncompany_businessdate(p_farmid));
BEGIN
    IF p_stage NOT IN ('Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing', 'Received', 'InPrep', 'Available', 'Withdrawn') THEN
        RAISE EXCEPTION 'CarStage: % is set by its own action (reserve, sell, release, return or write off).', p_stage USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = p_id AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_id USING ERRCODE = 'P0001'; END IF;
    IF v.status = 'Draft' THEN
        RAISE EXCEPTION 'CarStage: % is on a draft purchase. Approve purchase #% first.', v.vin, v.genericpurchaseid USING ERRCODE = 'P0001';
    END IF;
    IF fngenericcar_issold(p_farmid, p_id) OR v.status IN ('SoldPendingDvla', 'Delivered') THEN
        RAISE EXCEPTION 'CarStage: This car is sold. Reverse or return the sale first to put it back in stock.' USING ERRCODE = 'P0001';
    END IF;
    IF v.status = 'Reserved' THEN
        RAISE EXCEPTION 'CarStage: This car is reserved. Cancel or complete the reservation first.' USING ERRCODE = 'P0001';
    END IF;
    IF v.status IN ('Returned', 'WrittenOff') THEN
        RAISE EXCEPTION 'CarStage: This car is no longer in stock (%).', v.status USING ERRCODE = 'P0001';
    END IF;
    IF v.genericinventoryunitid IS NOT NULL THEN
        SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = v.genericinventoryunitid;
        IF u.ownership <> 'Owned' THEN RAISE EXCEPTION 'CarStage: This car is not in stock.' USING ERRCODE = 'P0001'; END IF;
        IF u.physical = 'Loaded' THEN RAISE EXCEPTION 'CarStage: This car is out on a delivery.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericcarvehicles SET
        status = p_stage,
        location = COALESCE(NULLIF(d->>'location', ''), location),
        arriveddate = CASE WHEN p_stage = 'AtPort' AND arriveddate IS NULL THEN v_date ELSE arriveddate END,
        cleareddate = CASE WHEN p_stage IN ('Received', 'InPrep', 'Available') AND v.status = 'Clearing' AND cleareddate IS NULL THEN v_date ELSE cleareddate END,
        datereceived = CASE WHEN p_stage IN ('Received', 'InPrep', 'Available') AND datereceived IS NULL THEN v_date ELSE datereceived END,
        updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarvehicleid = p_id;
    IF NULLIF(d->>'note', '') IS NOT NULL THEN
        UPDATE genericcarstagehistory SET note = d->>'note'
        WHERE stagehistoryid = (SELECT max(stagehistoryid) FROM genericcarstagehistory WHERE genericcarvehicleid = p_id);
    END IF;
    RETURN jsonb_build_object('vehicleId', p_id, 'from', v.status, 'to', p_stage);
END $$;

-- 553 name kept for the existing page; now routes through the stage rules
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_setstatus(p_farmid text, p_id integer, p_status text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    PERFORM spgenericcar_setstage(p_farmid, p_id, p_status, '{}'::jsonb, p_by);
END $$;

-- receive vehicles that have arrived (all or some of a shipment / purchase)
CREATE OR REPLACE FUNCTION spgenericcar_receive(p_farmid text, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v_id integer; v genericcarvehicles; n int := 0; v_out jsonb := '[]'::jsonb;
        v_stage text := COALESCE(NULLIF(d->>'stage', ''), 'Received');
        v_date date := COALESCE(NULLIF(d->>'date', '')::date, fncompany_businessdate(p_farmid));
BEGIN
    IF v_stage NOT IN ('Received', 'InPrep', 'Available') THEN
        RAISE EXCEPTION 'CarReceive: A received car goes to Received, In preparation or Available.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(d->'vehicleIds') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'vehicleIds') = 0 THEN
        RAISE EXCEPTION 'CarReceive: Tick the vehicles that arrived.' USING ERRCODE = 'P0001';
    END IF;
    FOR v_id IN SELECT (x)::int FROM jsonb_array_elements_text(d->'vehicleIds') x ORDER BY 1 LOOP
        SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = v_id AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', v_id USING ERRCODE = 'P0001'; END IF;
        IF v.status = 'Draft' THEN
            RAISE EXCEPTION 'CarReceive: % is on a draft purchase. Approve purchase #% first.', v.vin, v.genericpurchaseid USING ERRCODE = 'P0001';
        END IF;
        IF v.status NOT IN ('Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing') THEN
            RAISE EXCEPTION 'CarReceive: % is already received (%).', v.vin, v.status USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericcarvehicles SET status = v_stage, datereceived = v_date,
               arriveddate = COALESCE(arriveddate, v_date),
               cleareddate = CASE WHEN status = 'Clearing' THEN COALESCE(cleareddate, v_date) ELSE cleareddate END,
               location = COALESCE(NULLIF(d->>'location', ''), location, fngenericcar_setting(p_farmid, 'locations')->>0),
               mileage = COALESCE(NULLIF(d#>>ARRAY['mileage', v_id::text], '')::int, mileage),
               updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericcarvehicleid = v_id;
        n := n + 1;
        v_out := v_out || jsonb_build_object('vehicleId', v_id, 'vin', v.vin);
    END LOOP;
    -- a shipment whose cars have all arrived is marked arrived
    UPDATE genericcarshipments s SET arriveddate = COALESCE(s.arriveddate, v_date), updatedat = (now() AT TIME ZONE 'utc')
    WHERE s.farmid = p_farmid AND s.shipmentid IN (SELECT shipmentid FROM genericcarvehicles WHERE genericcarvehicleid IN
                                                   (SELECT (x)::int FROM jsonb_array_elements_text(d->'vehicleIds') x))
      AND NOT EXISTS (SELECT 1 FROM genericcarvehicles c WHERE c.shipmentid = s.shipmentid AND NOT c.isdeleted
                      AND c.status IN ('Draft', 'Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing'));
    RETURN jsonb_build_object('received', n, 'vehicles', v_out);
END $$;

-- ---------------------------------------------------------------------------
-- 9. Shipments
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcar_shipment_save(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v_id integer := p_id; v_ref text := NULLIF(btrim(d->>'reference'), '');
BEGIN
    IF v_ref IS NULL THEN
        v_ref := 'SHP-' || lpad((COALESCE((SELECT max(substring(reference FROM '^SHP-([0-9]+)$')::int) FROM genericcarshipments WHERE farmid = p_farmid), 0) + 1)::text, 4, '0');
    END IF;
    IF EXISTS (SELECT 1 FROM genericcarshipments WHERE farmid = p_farmid AND upper(reference) = upper(v_ref) AND shipmentid IS DISTINCT FROM p_id) THEN
        RAISE EXCEPTION 'CarShipment: Shipment % already exists.', v_ref USING ERRCODE = 'P0001';
    END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericcarshipments (farmid, reference, createdby) VALUES (p_farmid, v_ref, p_by) RETURNING shipmentid INTO v_id;
    ELSIF NOT EXISTS (SELECT 1 FROM genericcarshipments WHERE shipmentid = v_id AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'CarShipment: Shipment % was not found.', v_id USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericcarshipments SET reference = v_ref,
        shippingcompany = NULLIF(d->>'shippingCompany', ''), vesselname = NULLIF(d->>'vesselName', ''),
        containerno = NULLIF(upper(d->>'containerNo'), ''), blnumber = NULLIF(d->>'blNumber', ''),
        origincountry = NULLIF(d->>'originCountry', ''), originport = NULLIF(d->>'originPort', ''),
        destinationcountry = NULLIF(d->>'destinationCountry', ''), destinationport = NULLIF(d->>'destinationPort', ''),
        shippeddate = NULLIF(d->>'shippedDate', '')::date, eta = NULLIF(d->>'eta', '')::date, arriveddate = NULLIF(d->>'arrivedDate', '')::date,
        clearingagent = NULLIF(d->>'clearingAgent', ''), clearancestatus = COALESCE(NULLIF(d->>'clearanceStatus', ''), clearancestatus),
        cleareddate = NULLIF(d->>'clearedDate', '')::date, notes = NULLIF(d->>'notes', ''), updatedat = (now() AT TIME ZONE 'utc')
    WHERE shipmentid = v_id;
    -- the cars on it (only cars still on their way can be added or taken off)
    IF jsonb_typeof(d->'vehicleIds') = 'array' THEN
        UPDATE genericcarvehicles SET shipmentid = NULL, updatedat = (now() AT TIME ZONE 'utc')
        WHERE farmid = p_farmid AND shipmentid = v_id AND NOT isdeleted
          AND genericcarvehicleid NOT IN (SELECT (x)::int FROM jsonb_array_elements_text(d->'vehicleIds') x);
        UPDATE genericcarvehicles SET shipmentid = v_id,
               blnumber = COALESCE(NULLIF(d->>'blNumber', ''), blnumber), vesselname = COALESCE(NULLIF(d->>'vesselName', ''), vesselname),
               containerno = COALESCE(NULLIF(upper(d->>'containerNo'), ''), containerno), eta = COALESCE(NULLIF(d->>'eta', '')::date, eta),
               updatedat = (now() AT TIME ZONE 'utc')
        WHERE farmid = p_farmid AND NOT isdeleted AND genericcarvehicleid IN (SELECT (x)::int FROM jsonb_array_elements_text(d->'vehicleIds') x);
    END IF;
    RETURN v_id;
END $$;

-- move every car on the shipment that is behind this stage (e.g. the ship arrived: all at port)
CREATE OR REPLACE FUNCTION spgenericcar_shipment_setstage(p_farmid text, p_id integer, p_stage text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_order text[] := ARRAY['Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing']; v_id integer; n int := 0;
BEGIN
    IF NOT p_stage = ANY (v_order) THEN
        RAISE EXCEPTION 'CarShipment: Use Receive for cars that reached the dealership.' USING ERRCODE = 'P0001';
    END IF;
    FOR v_id IN SELECT genericcarvehicleid FROM genericcarvehicles WHERE farmid = p_farmid AND shipmentid = p_id AND NOT isdeleted
                AND array_position(v_order, status) < array_position(v_order, p_stage) ORDER BY 1 LOOP
        PERFORM spgenericcar_setstage(p_farmid, v_id, p_stage, '{}'::jsonb, p_by);
        n := n + 1;
    END LOOP;
    UPDATE genericcarshipments SET
        arriveddate = CASE WHEN p_stage IN ('AtPort', 'Clearing') THEN COALESCE(arriveddate, fncompany_businessdate(p_farmid)) ELSE arriveddate END,
        clearancestatus = CASE WHEN p_stage = 'Clearing' THEN 'InProgress' ELSE clearancestatus END,
        updatedat = (now() AT TIME ZONE 'utc')
    WHERE shipmentid = p_id AND farmid = p_farmid;
    RETURN jsonb_build_object('moved', n);
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_shipment_list(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'shipmentId', s.shipmentid, 'reference', s.reference, 'shippingCompany', s.shippingcompany, 'vesselName', s.vesselname,
        'containerNo', s.containerno, 'blNumber', s.blnumber, 'originCountry', s.origincountry, 'originPort', s.originport,
        'destinationCountry', s.destinationcountry, 'destinationPort', s.destinationport, 'shippedDate', s.shippeddate, 'eta', s.eta,
        'arrivedDate', s.arriveddate, 'clearingAgent', s.clearingagent, 'clearanceStatus', s.clearancestatus, 'clearedDate', s.cleareddate,
        'notes', s.notes,
        'late', s.arriveddate IS NULL AND s.eta IS NOT NULL AND s.eta < fncompany_businessdate(p_farmid),
        'vehicles', COALESCE((SELECT jsonb_agg(jsonb_build_object('vehicleId', v.genericcarvehicleid, 'stockNumber', v.stocknumber, 'vin', v.vin,
                                    'label', concat_ws(' ', v.yearmade, v.make, v.model, v.trimlevel), 'status', v.status) ORDER BY v.stocknumber)
                              FROM genericcarvehicles v WHERE v.shipmentid = s.shipmentid AND NOT v.isdeleted), '[]'::jsonb))
        ORDER BY s.arriveddate IS NOT NULL, s.eta NULLS LAST, s.shipmentid DESC), '[]'::jsonb)
    FROM genericcarshipments s WHERE s.farmid = p_farmid;
$$;

-- ---------------------------------------------------------------------------
-- 10. Inspections, preparation tasks, documents
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_assertcar(p_farmid text, p_id integer)
RETURNS genericcarvehicles LANGUAGE plpgsql AS $$
DECLARE v genericcarvehicles;
BEGIN
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = p_id AND farmid = p_farmid AND NOT isdeleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_id USING ERRCODE = 'P0001'; END IF;
    RETURN v;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_inspection_save(p_farmid text, p_vehicleid integer, p_id integer, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v_id integer := p_id; v genericcarvehicles := fngenericcar_assertcar(p_farmid, p_vehicleid);
BEGIN
    IF v_id IS NULL THEN
        INSERT INTO genericcarinspections (farmid, genericcarvehicleid, inspectiondate, createdby)
        VALUES (p_farmid, p_vehicleid, COALESCE(NULLIF(d->>'inspectionDate', '')::date, fncompany_businessdate(p_farmid)), p_by)
        RETURNING inspectionid INTO v_id;
    ELSIF NOT EXISTS (SELECT 1 FROM genericcarinspections WHERE inspectionid = v_id AND genericcarvehicleid = p_vehicleid) THEN
        RAISE EXCEPTION 'Inspection % was not found.', v_id USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericcarinspections SET
        inspectiondate = COALESCE(NULLIF(d->>'inspectionDate', '')::date, inspectiondate), inspector = NULLIF(d->>'inspector', ''),
        condition = NULLIF(d->>'condition', ''), mileage = NULLIF(d->>'mileage', '')::int, damage = NULLIF(d->>'damage', ''),
        repairsneeded = NULLIF(d->>'repairsNeeded', ''), safetynotes = NULLIF(d->>'safetyNotes', ''),
        checklist = COALESCE(d->'checklist', checklist), completeddate = NULLIF(d->>'completedDate', '')::date,
        photos = COALESCE(d->'photos', photos)
    WHERE inspectionid = v_id;
    -- the latest inspection's findings show on the car
    UPDATE genericcarvehicles SET overallcondition = COALESCE(NULLIF(d->>'condition', ''), overallcondition),
           damage = COALESCE(NULLIF(d->>'damage', ''), damage), repairsneeded = COALESCE(NULLIF(d->>'repairsNeeded', ''), repairsneeded),
           mileage = COALESCE(NULLIF(d->>'mileage', '')::int, mileage), updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarvehicleid = p_vehicleid;
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_preptask_save(p_farmid text, p_vehicleid integer, p_id integer, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v_id integer := p_id; v genericcarvehicles := fngenericcar_assertcar(p_farmid, p_vehicleid);
        v_status text := COALESCE(NULLIF(d->>'status', ''), 'Pending');
BEGIN
    IF v_id IS NULL THEN
        IF NULLIF(btrim(d->>'task'), '') IS NULL THEN RAISE EXCEPTION 'CarTask: Describe the task.' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO genericcarpreptasks (farmid, genericcarvehicleid, task, createdby) VALUES (p_farmid, p_vehicleid, btrim(d->>'task'), p_by)
        RETURNING preptaskid INTO v_id;
    ELSIF NOT EXISTS (SELECT 1 FROM genericcarpreptasks WHERE preptaskid = v_id AND genericcarvehicleid = p_vehicleid) THEN
        RAISE EXCEPTION 'Task % was not found.', v_id USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericcarpreptasks SET task = COALESCE(NULLIF(btrim(d->>'task'), ''), task), status = v_status,
        assignedto = CASE WHEN d ? 'assignedTo' THEN NULLIF(d->>'assignedTo', '') ELSE assignedto END,
        duedate = CASE WHEN d ? 'dueDate' THEN NULLIF(d->>'dueDate', '')::date ELSE duedate END,
        completeddate = CASE WHEN v_status = 'Completed' THEN COALESCE(NULLIF(d->>'completedDate', '')::date, completeddate, fncompany_businessdate(p_farmid)) ELSE NULL END,
        notes = CASE WHEN d ? 'notes' THEN NULLIF(d->>'notes', '') ELSE notes END, updatedat = (now() AT TIME ZONE 'utc')
    WHERE preptaskid = v_id;
    RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_document_add(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id INT; v genericcarvehicles := fngenericcar_assertcar(p_farmid, p_vehicleid);
BEGIN
    IF NULLIF(p_data->>'fileUrl', '') IS NULL THEN RAISE EXCEPTION 'Upload the file first.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericcardocuments (farmid, genericcarvehicleid, doctype, title, fileurl, expirydate, restricted, createdby)
    VALUES (p_farmid, p_vehicleid, COALESCE(NULLIF(p_data->>'docType', ''), 'Other'), NULLIF(p_data->>'title', ''), p_data->>'fileUrl',
            NULLIF(p_data->>'expiryDate', '')::date, COALESCE((p_data->>'restricted')::boolean, false), p_by)
    RETURNING genericcardocumentid INTO v_id;
    -- the paper flags follow the documents
    UPDATE genericcarvehicles SET
        hasvrc = hasvrc OR p_data->>'docType' = 'Vrc', hastitle = hastitle OR p_data->>'docType' = 'Title',
        hascustomspapers = hascustomspapers OR p_data->>'docType' IN ('Customs', 'CustomsDeclaration'),
        roadworthyexpiry = CASE WHEN p_data->>'docType' = 'Roadworthy' THEN COALESCE(NULLIF(p_data->>'expiryDate', '')::date, roadworthyexpiry) ELSE roadworthyexpiry END,
        insuranceexpiry = CASE WHEN p_data->>'docType' = 'Insurance' THEN COALESCE(NULLIF(p_data->>'expiryDate', '')::date, insuranceexpiry) ELSE insuranceexpiry END
    WHERE genericcarvehicleid = p_vehicleid;
    RETURN v_id;
END $$;

-- documents the dealer said every car needs, that this car does not have yet
CREATE OR REPLACE FUNCTION fngenericcar_missingdocs(p_farmid text, p_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(r.t), '[]'::jsonb)
    FROM jsonb_array_elements_text(fngenericcar_setting(p_farmid, 'requiredDocs')) r(t)
    WHERE NOT EXISTS (SELECT 1 FROM genericcardocuments d WHERE d.genericcarvehicleid = p_id AND NOT d.isdeleted AND d.doctype = r.t);
$$;

-- ---------------------------------------------------------------------------
-- 11. Vehicle JSON (553 shape + the stock item, Generic costs, stage, shipment)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_vehiclejson(p_farmid text, p_vehicleid integer, p_seecost boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v JSONB;
    v_cost NUMERIC;
    v_sale JSONB;
    v_unit INTEGER;
    v_costs JSONB;
BEGIN
    -- 724: a car that is a Generic stock item costs from the Generic records (purchase + additional costs);
    -- an older one-car record keeps its 553 car-cost total
    SELECT genericinventoryunitid INTO v_unit FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid;
    IF v_unit IS NOT NULL THEN
        v_costs := fngenericcar_unitcosts(p_farmid, v_unit);
        v_cost := (v_costs->>'complete')::numeric;
    ELSE
        v_cost := fngenericcar_landedcost(p_farmid, p_vehicleid);
    END IF;

    SELECT jsonb_build_object(
        'genericCarSaleId', cs.genericcarsaleid, 'genericSaleId', cs.genericsaleid,
        'genericCustomerId', cs.genericcustomerid, 'saleDate', cs.saledate,
        'buyerType', cs.buyertype, 'buyerName', cs.buyername, 'buyerPhone', cs.buyerphone,
        'buyerEmail', cs.buyeremail, 'buyerAddress', cs.buyeraddress, 'buyerGhanaCard', cs.buyerghanacard,
        'companyName', cs.companyname, 'companyTin', cs.companytin, 'companyRegNo', cs.companyregno,
        'contactPerson', cs.contactperson) || jsonb_build_object(
        'askingPrice', cs.askingprice, 'agreedPrice', cs.agreedprice, 'discount', cs.discount, 'saleTotal', cs.saletotal,
        'tradeInValue', cs.tradeinvalue, 'tradeInVehicleId', cs.tradeinvehicleid,
        'tradeInLabel', (SELECT t.yearmade::text || ' ' || t.make || ' ' || t.model || ' (' || t.stocknumber || ')'
                           FROM genericcarvehicles t WHERE t.genericcarvehicleid = cs.tradeinvehicleid),
        'deposit', cs.deposit, 'depositMethod', cs.depositmethod, 'paymentPlan', cs.paymentplan,
        'bankName', cs.bankname, 'bankFacilityRef', cs.bankfacilityref, 'bankAmount', cs.bankamount,
        'bankDisbursedOn', cs.bankdisbursedon, 'bankPaymentRef', cs.bankpaymentref,
        'agentName', cs.agentname, 'agentPhone', cs.agentphone, 'commissionType', cs.commissiontype,
        'commissionRate', cs.commissionrate, 'commissionAmount', cs.commissionamount,
        'commissionExpenseId', cs.commissionexpenseid,
        'consignPayout', cs.consignpayout, 'consignPayoutExpenseId', cs.consignpayoutexpenseid) || jsonb_build_object(
        'registrationBy', cs.registrationby, 'deliveredDate', cs.delivereddate, 'receivedBy', cs.receivedby,
        'gatePass', cs.gatepass, 'notes', cs.notes,
        'saleStatus', s.status, 'receiptNumber', s.receiptnumber,
        'amountPaid', COALESCE(s.amountpaid, 0),
        'balance', GREATEST(COALESCE(s.totalamount, cs.saletotal) - COALESCE(s.amountpaid, 0), 0),
        'landedCostAtSale', CASE WHEN p_seecost THEN cs.landedcostatsale END,
        'profit', CASE WHEN p_seecost THEN
              cs.saletotal - v_cost - cs.commissionamount - cs.consignpayout END,
        'instalments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('dueNo', i.dueno, 'dueDate', i.duedate, 'amount', i.amount) ORDER BY i.dueno)
              FROM genericcarinstalments i WHERE i.genericcarsaleid = cs.genericcarsaleid), '[]'::jsonb),
        'cheques', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('genericCarChequeId', q.genericcarchequeid, 'chequeNo', q.chequeno,
                     'bankName', q.bankname, 'chequeDate', q.chequedate, 'amount', q.amount, 'status', q.status,
                     'paymentRef', q.paymentref, 'statusDate', q.statusdate, 'notes', q.notes) ORDER BY q.chequedate, q.genericcarchequeid)
              FROM genericcarcheques q WHERE q.genericcarsaleid = cs.genericcarsaleid), '[]'::jsonb))
      INTO v_sale
      FROM genericcarsales cs
      LEFT JOIN genericsales s ON s.genericsaleid = cs.genericsaleid AND s.farmid = p_farmid
     WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = p_vehicleid AND cs.status = 'Active'
     LIMIT 1;

    SELECT jsonb_build_object(
        'genericCarVehicleId', g.genericcarvehicleid, 'genericProductId', g.genericproductid,
        'stockNumber', g.stocknumber, 'vin', g.vin, 'make', g.make, 'model', g.model, 'trimLevel', g.trimlevel,
        'yearMade', g.yearmade, 'engineCc', g.enginecc, 'fuelType', g.fueltype, 'transmission', g.transmission,
        'drivetrain', g.drivetrain, 'bodyType', g.bodytype, 'steering', g.steering,
        'exteriorColour', g.exteriorcolour, 'interiorColour', g.interiorcolour) || jsonb_build_object(
        'mileage', g.mileage, 'mileageUnit', g.mileageunit, 'plateNo', g.plateno, 'keyCount', g.keycount,
        'condition', g.condition, 'acquisition', g.acquisition, 'status', g.status,
        'askingPrice', g.askingprice, 'floorPrice', g.floorprice,
        'sourceName', g.sourcename, 'sourceCountry', g.sourcecountry, 'purchaseDate', g.purchasedate,
        'genericSupplierId', g.genericsupplierid, 'genericPurchaseId', g.genericpurchaseid) || jsonb_build_object(
        'foreignPrice', CASE WHEN p_seecost THEN g.foreignprice END, 'currency', g.currency,
        'exchangeRate', CASE WHEN p_seecost THEN g.exchangerate END,
        'blNumber', g.blnumber, 'vesselName', g.vesselname, 'containerNo', g.containerno,
        'icumsRef', g.icumsref, 'ccvrRef', g.ccvrref, 'eta', g.eta, 'arrivedDate', g.arriveddate, 'clearedDate', g.cleareddate,
        'ownerName', g.ownername, 'ownerPhone', g.ownerphone, 'ownerGhanaCard', g.ownerghanacard, 'ownerAddress', g.owneraddress,
        'hasVrc', g.hasvrc, 'hasTitle', g.hastitle, 'hasCustomsPapers', g.hascustomspapers,
        'roadworthyExpiry', g.roadworthyexpiry, 'insuranceExpiry', g.insuranceexpiry,
        'customsVerified', g.customsverified, 'lienCleared', g.liencleared, 'policeCleared', g.policecleared,
        'consignOwnerPrice', g.consignownerprice, 'consignCommissionPct', g.consigncommissionpct) || jsonb_build_object(
        'photoUrl', g.photourl, 'notes', g.notes, 'createdAt', g.createdat,
        'productName', p.productname, 'inStock', CASE WHEN g.genericinventoryunitid IS NOT NULL THEN CASE WHEN u.ownership = 'Owned' THEN 1 ELSE 0 END ELSE COALESCE(p.currentstock, 0) END,
        'daysInStock', (COALESCE((SELECT cs.saledate FROM genericcarsales cs
                                   WHERE cs.genericcarvehicleid = g.genericcarvehicleid AND cs.status = 'Active' LIMIT 1), public.fncompany_businessdate(p_farmid::text))
                        - COALESCE(g.datereceived, g.arriveddate, g.acquireddate, g.purchasedate, g.createdat::date)),
        'landedCost', CASE WHEN p_seecost THEN v_cost END,
        'dvlaDone', (SELECT COUNT(*) FROM genericcardvlasteps d WHERE d.genericcarvehicleid = g.genericcarvehicleid AND d.isdone),
        'dvlaSteps', (SELECT COUNT(*) FROM genericcardvlasteps d WHERE d.genericcarvehicleid = g.genericcarvehicleid),
        'documentCount', (SELECT COUNT(*) FROM genericcardocuments d WHERE d.genericcarvehicleid = g.genericcarvehicleid AND NOT d.isdeleted),
        'sale', v_sale) || jsonb_build_object(
        -- 724
        'unitId', g.genericinventoryunitid, 'linked', g.genericinventoryunitid IS NOT NULL,
        'legacy', g.genericinventoryunitid IS NULL AND g.genericproductid IS NOT NULL AND g.status <> 'Draft' AND g.ownership = 'Owned',
        'ownership', g.ownership, 'identifierType', g.identifiertype,
        'stockOwnership', u.ownership, 'physical', u.physical, 'availability', u.availability, 'disposition', u.disposition,
        'location', g.location, 'shipmentId', g.shipmentid, 'shipmentRef', sh.reference,
        'intendedStage', g.intendedstage, 'dateReceived', g.datereceived, 'acquiredDate', g.acquireddate,
        'overallCondition', g.overallcondition, 'damage', g.damage, 'repairsNeeded', g.repairsneeded,
        'serviceHistory', g.servicehistory, 'previousRegistration', g.previousregistration,
        'originCity', g.origincity, 'destinationPort', g.destinationport, 'purchaseItemId', g.genericpurchaseitemid,
        'purchaseStatus', pu.status, 'supplierName', su.suppliername,
        'modelName', COALESCE(btrim(concat_ws(' ', md.yearmade, md.make, md.model, md.trimlevel)), p.productname),
        'familyId', p.genericproductfamilyid,
        'stockValue', CASE WHEN p_seecost AND v_unit IS NOT NULL THEN (v_costs->>'held')::numeric END,
        'costs', CASE WHEN p_seecost THEN v_costs END,
        'openPrepTasks', (SELECT COUNT(*) FROM genericcarpreptasks t WHERE t.genericcarvehicleid = g.genericcarvehicleid AND t.status IN ('Pending', 'InProgress')),
        'inspected', EXISTS (SELECT 1 FROM genericcarinspections i WHERE i.genericcarvehicleid = g.genericcarvehicleid AND i.completeddate IS NOT NULL),
        'missingDocs', fngenericcar_missingdocs(p_farmid, g.genericcarvehicleid),
        'sellable', g.status = ANY (ARRAY(SELECT jsonb_array_elements_text(fngenericcar_setting(p_farmid, 'sellStages'))))
                    AND (g.genericinventoryunitid IS NULL OR (u.ownership = 'Owned' AND u.physical = 'InStock' AND u.availability = 'Available')))
      INTO v
      FROM genericcarvehicles g
      LEFT JOIN genericproducts p ON p.genericproductid = g.genericproductid AND p.farmid = p_farmid
      LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
      LEFT JOIN genericcarmodels md ON md.genericproductid = g.genericproductid
      LEFT JOIN genericcarshipments sh ON sh.shipmentid = g.shipmentid
      LEFT JOIN genericpurchases pu ON pu.genericpurchaseid = g.genericpurchaseid
      LEFT JOIN genericsuppliers su ON su.genericsupplierid = g.genericsupplierid
     WHERE g.genericcarvehicleid = p_vehicleid AND g.farmid = p_farmid AND NOT g.isdeleted;

    RETURN v;
END;
$function$;

CREATE OR REPLACE FUNCTION spgenericcar_vehicle_get(p_farmid text, p_id integer, p_seecost boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    v JSONB;
BEGIN
    v := fngenericcar_vehiclejson(p_farmid, p_id, p_seecost);
    IF v IS NULL THEN RAISE EXCEPTION 'Vehicle % was not found.', p_id; END IF;

    RETURN v || jsonb_build_object(
        'costs', CASE WHEN p_seecost THEN COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'genericCarCostId', c.genericcarcostid, 'costType', c.costtype, 'description', c.description,
                'costDate', c.costdate, 'amount', c.amount, 'foreignAmount', c.foreignamount, 'currency', c.currency,
                'exchangeRate', c.exchangerate, 'genericExpenseId', c.genericexpenseid, 'genericPurchaseId', c.genericpurchaseid,
                'shareGroup', c.sharegroup, 'shareBasis', c.sharebasis, 'status', c.status,
                'live', fngenericcar_costlive(p_farmid, c.genericcarcostid),
                'sharedWith', (SELECT COUNT(*) - 1 FROM genericcarcosts o
                                WHERE o.farmid = p_farmid AND o.sharegroup = c.sharegroup AND c.sharegroup IS NOT NULL))
                ORDER BY c.costdate, c.genericcarcostid)
              FROM genericcarcosts c WHERE c.farmid = p_farmid AND c.genericcarvehicleid = p_id), '[]'::jsonb)
            ELSE '[]'::jsonb END,
        'dvla', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('genericCarDvlaStepId', d.genericcardvlastepid, 'stepNo', d.stepno,
                     'step', d.step, 'isDone', d.isdone, 'doneDate', d.donedate, 'reference', d.reference, 'notes', d.notes)
                     ORDER BY d.stepno, d.genericcardvlastepid)
              FROM genericcardvlasteps d WHERE d.farmid = p_farmid AND d.genericcarvehicleid = p_id), '[]'::jsonb),
        'documents', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('genericCarDocumentId', d.genericcardocumentid, 'docType', d.doctype,
                     'title', d.title, 'fileUrl', d.fileurl, 'createdAt', d.createdat, 'createdBy', d.createdby)
                     ORDER BY d.createdat DESC)
              FROM genericcardocuments d WHERE d.farmid = p_farmid AND d.genericcarvehicleid = p_id AND NOT d.isdeleted), '[]'::jsonb))
    || jsonb_build_object(
        -- 724: the Generic cost lines on this car (Add vehicle cost / shared shipment costs / late costs)
        'genericCosts', CASE WHEN p_seecost THEN COALESCE((
            SELECT jsonb_agg(jsonb_build_object('inventoryCostId', c.inventorycostid, 'costNumber', c.costnumber, 'costDate', c.costdate,
                     'category', COALESCE(cat.name, initcap(c.kind)), 'description', c.description, 'supplierId', c.supplierid,
                     'amount', round(cl.amount, 2), 'status', c.status, 'allocationMethod', c.allocationmethod,
                     'sharedWith', (SELECT count(DISTINCT x.genericunitid) - 1 FROM genericinventorycostlines x WHERE x.inventorycostid = c.inventorycostid),
                     'afterSale', EXISTS (SELECT 1 FROM genericinventorycostpostings po WHERE po.inventorycostid = c.inventorycostid AND po.lineid = cl.lineid AND po.recognized > 0))
                     ORDER BY c.costdate, c.inventorycostid)
              FROM genericinventorycostlines cl
              JOIN genericinventorycosts c ON c.inventorycostid = cl.inventorycostid
              LEFT JOIN genericinventorycostcategories cat ON cat.categoryid = c.categoryid
             WHERE cl.farmid = p_farmid AND cl.genericunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = p_id)), '[]'::jsonb)
            ELSE '[]'::jsonb END,
        -- direct expenses linked to this car (period expenses, shown here for profitability)
        'linkedExpenses', CASE WHEN p_seecost THEN COALESCE((
            SELECT jsonb_agg(jsonb_build_object('expenseId', e.genericexpenseid, 'date', e.expensedate, 'description', e.description,
                     'amount', round(e.amount * COALESCE(l.share, 1), 2)) ORDER BY e.expensedate)
              FROM genericexpenseinventorylinks l JOIN genericexpenses e ON e.genericexpenseid = l.expenseid
             WHERE l.farmid = p_farmid AND l.unitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = p_id)
               AND COALESCE(e.isdeleted, false) = false), '[]'::jsonb) ELSE '[]'::jsonb END,
        'stages', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('from', h.fromstage, 'to', h.tostage, 'location', h.location, 'note', h.note,
                     'by', h.changedby, 'at', h.changedat) ORDER BY h.changedat, h.stagehistoryid)
              FROM genericcarstagehistory h WHERE h.genericcarvehicleid = p_id), '[]'::jsonb),
        'inspections', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('inspectionId', i.inspectionid, 'inspectionDate', i.inspectiondate, 'inspector', i.inspector,
                     'condition', i.condition, 'mileage', i.mileage, 'damage', i.damage, 'repairsNeeded', i.repairsneeded,
                     'safetyNotes', i.safetynotes, 'checklist', i.checklist, 'completedDate', i.completeddate, 'photos', i.photos)
                     ORDER BY i.inspectiondate DESC, i.inspectionid DESC)
              FROM genericcarinspections i WHERE i.genericcarvehicleid = p_id), '[]'::jsonb),
        'prepTasks', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('prepTaskId', t.preptaskid, 'task', t.task, 'status', t.status, 'assignedTo', t.assignedto,
                     'dueDate', t.duedate, 'completedDate', t.completeddate, 'notes', t.notes) ORDER BY t.status = 'Completed', t.duedate NULLS LAST, t.preptaskid)
              FROM genericcarpreptasks t WHERE t.genericcarvehicleid = p_id), '[]'::jsonb),
        'unitDetail', (SELECT spgenericinventory_unitdetail(p_farmid, g.genericinventoryunitid)
              FROM genericcarvehicles g WHERE g.genericcarvehicleid = p_id AND g.genericinventoryunitid IS NOT NULL));
END;
$function$;

-- vehicle save (553), stock-aware
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_save(p_farmid text, p_id integer, p_data jsonb, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    d JSONB := COALESCE(p_data, '{}'::jsonb);
    v_id INT;
    v_vin TEXT := upper(regexp_replace(COALESCE(d->>'vin', ''), '\s', '', 'g'));
    v_stock TEXT := NULLIF(btrim(COALESCE(d->>'stockNumber', '')), '');
    v_cond TEXT := COALESCE(d->>'condition', '');
    v_acq TEXT := COALESCE(d->>'acquisition', '');
    v_year INT := NULLIF(d->>'yearMade', '')::int;
    v_old genericcarvehicles;
    v_lock BOOLEAN := FALSE;
BEGIN
    v_vin := fngenericcar_checkvin(p_farmid, v_vin, COALESCE(NULLIF(d->>'identifierType', ''), 'VIN'));
    IF NULLIF(btrim(COALESCE(d->>'make', '')), '') IS NULL OR NULLIF(btrim(COALESCE(d->>'model', '')), '') IS NULL THEN
        RAISE EXCEPTION 'Enter the make and model.';
    END IF;
    IF v_year IS NOT NULL AND (v_year < 1950 OR v_year > EXTRACT(YEAR FROM public.fncompany_businessdate(p_farmid::text))::int + 1) THEN
        RAISE EXCEPTION 'The year of manufacture % does not look right.', v_year;
    END IF;
    IF v_acq = 'Consignment' AND NULLIF(btrim(COALESCE(d->>'ownerName', '')), '') IS NULL THEN
        RAISE EXCEPTION 'A consignment car needs the owner''s name.';
    END IF;
    IF EXISTS (SELECT 1 FROM genericcarvehicles g
                WHERE g.farmid = p_farmid AND NOT g.isdeleted AND upper(g.vin) = v_vin
                  AND g.genericcarvehicleid IS DISTINCT FROM p_id) THEN
        RAISE EXCEPTION 'A car with chassis number % is already recorded.', v_vin;
    END IF;
    IF p_id IS NOT NULL THEN
        SELECT * INTO v_old FROM genericcarvehicles g WHERE g.genericcarvehicleid = p_id AND g.farmid = p_farmid AND NOT g.isdeleted FOR UPDATE;
        -- 724: a car that is a stock item (or on a draft purchase) keeps its stock links; stage changes go through setstage
        v_lock := v_old.genericinventoryunitid IS NOT NULL OR v_old.status = 'Draft';
    END IF;

    IF p_id IS NULL THEN
        IF v_stock IS NULL THEN
            v_stock := fngenericcar_nextstock(p_farmid);
        END IF;
        -- (DVLA checklist: added by trg_genericcar_dvla)
        INSERT INTO genericcarvehicles (farmid, stocknumber, vin, make, model, condition, acquisition, ownership, status, createdby)
        VALUES (p_farmid, v_stock, v_vin, btrim(d->>'make'), btrim(d->>'model'), v_cond, v_acq,
                CASE WHEN v_acq = 'Consignment' THEN 'Consignment' ELSE 'Owned' END,
                COALESCE(NULLIF(d->>'status', ''), CASE WHEN v_acq = 'Import' THEN 'InTransit' ELSE 'InPrep' END), p_by)
        RETURNING genericcarvehicleid INTO v_id;
    ELSE
        v_id := p_id;
        IF NOT EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.genericcarvehicleid = v_id AND g.farmid = p_farmid AND NOT g.isdeleted) THEN
            RAISE EXCEPTION 'Vehicle % was not found.', v_id;
        END IF;
    END IF;

    UPDATE genericcarvehicles g SET
        stocknumber      = COALESCE(v_stock, g.stocknumber),
        vin              = v_vin,
        make             = btrim(d->>'make'),
        model            = btrim(d->>'model'),
        trimlevel        = NULLIF(btrim(COALESCE(d->>'trimLevel', '')), ''),
        yearmade         = v_year,
        enginecc         = NULLIF(d->>'engineCc', '')::int,
        fueltype         = NULLIF(d->>'fuelType', ''),
        transmission     = NULLIF(d->>'transmission', ''),
        drivetrain       = NULLIF(d->>'drivetrain', ''),
        bodytype         = NULLIF(d->>'bodyType', ''),
        steering         = COALESCE(NULLIF(d->>'steering', ''), 'LHD'),
        exteriorcolour   = NULLIF(d->>'exteriorColour', ''),
        interiorcolour   = NULLIF(d->>'interiorColour', ''),
        mileage          = NULLIF(d->>'mileage', '')::int,
        mileageunit      = COALESCE(NULLIF(d->>'mileageUnit', ''), 'km'),
        plateno          = NULLIF(upper(btrim(COALESCE(d->>'plateNo', ''))), ''),
        keycount         = NULLIF(d->>'keyCount', '')::int,
        condition        = v_cond,
        acquisition      = CASE WHEN v_lock THEN g.acquisition ELSE v_acq END,
        status           = CASE WHEN p_id IS NULL THEN COALESCE(NULLIF(d->>'status', ''), g.status) ELSE g.status END,
        askingprice      = NULLIF(d->>'askingPrice', '')::numeric,
        floorprice       = NULLIF(d->>'floorPrice', '')::numeric,
        sourcename       = NULLIF(d->>'sourceName', ''),
        sourcecountry    = NULLIF(d->>'sourceCountry', ''),
        purchasedate     = CASE WHEN v_lock THEN g.purchasedate ELSE NULLIF(d->>'purchaseDate', '')::date END,
        genericproductid = CASE WHEN v_lock THEN g.genericproductid ELSE COALESCE(NULLIF(d->>'genericProductId', '')::int, g.genericproductid) END,
        genericsupplierid = CASE WHEN v_lock THEN g.genericsupplierid ELSE COALESCE(NULLIF(d->>'genericSupplierId', '')::int, g.genericsupplierid) END,
        genericpurchaseid = CASE WHEN v_lock THEN g.genericpurchaseid ELSE COALESCE(NULLIF(d->>'genericPurchaseId', '')::int, g.genericpurchaseid) END,
        foreignprice     = CASE WHEN d ? 'foreignPrice' THEN NULLIF(d->>'foreignPrice', '')::numeric ELSE g.foreignprice END,
        currency         = NULLIF(upper(COALESCE(d->>'currency', '')), ''),
        exchangerate     = CASE WHEN d ? 'exchangeRate' THEN NULLIF(d->>'exchangeRate', '')::numeric ELSE g.exchangerate END,
        blnumber         = NULLIF(d->>'blNumber', ''),
        vesselname       = NULLIF(d->>'vesselName', ''),
        containerno      = NULLIF(upper(COALESCE(d->>'containerNo', '')), ''),
        icumsref         = NULLIF(d->>'icumsRef', ''),
        ccvrref          = NULLIF(d->>'ccvrRef', ''),
        eta              = NULLIF(d->>'eta', '')::date,
        arriveddate      = NULLIF(d->>'arrivedDate', '')::date,
        cleareddate      = NULLIF(d->>'clearedDate', '')::date,
        ownername        = NULLIF(d->>'ownerName', ''),
        ownerphone       = NULLIF(d->>'ownerPhone', ''),
        ownerghanacard   = NULLIF(upper(COALESCE(d->>'ownerGhanaCard', '')), ''),
        owneraddress     = NULLIF(d->>'ownerAddress', ''),
        hasvrc           = COALESCE((d->>'hasVrc')::boolean, FALSE),
        hastitle         = COALESCE((d->>'hasTitle')::boolean, FALSE),
        hascustomspapers = COALESCE((d->>'hasCustomsPapers')::boolean, FALSE),
        roadworthyexpiry = NULLIF(d->>'roadworthyExpiry', '')::date,
        insuranceexpiry  = NULLIF(d->>'insuranceExpiry', '')::date,
        customsverified  = COALESCE((d->>'customsVerified')::boolean, FALSE),
        liencleared      = COALESCE((d->>'lienCleared')::boolean, FALSE),
        policecleared    = COALESCE((d->>'policeCleared')::boolean, FALSE),
        consignownerprice    = NULLIF(d->>'consignOwnerPrice', '')::numeric,
        consigncommissionpct = NULLIF(d->>'consignCommissionPct', '')::numeric,
        photourl         = NULLIF(d->>'photoUrl', ''),
        notes            = NULLIF(d->>'notes', ''),
        identifiertype   = COALESCE(NULLIF(d->>'identifierType', ''), g.identifiertype),
        location         = CASE WHEN d ? 'location' THEN NULLIF(d->>'location', '') ELSE g.location END,
        shipmentid       = CASE WHEN d ? 'shipmentId' THEN NULLIF(d->>'shipmentId', '')::int ELSE g.shipmentid END,
        overallcondition = CASE WHEN d ? 'overallCondition' THEN NULLIF(d->>'overallCondition', '') ELSE g.overallcondition END,
        damage           = CASE WHEN d ? 'damage' THEN NULLIF(d->>'damage', '') ELSE g.damage END,
        repairsneeded    = CASE WHEN d ? 'repairsNeeded' THEN NULLIF(d->>'repairsNeeded', '') ELSE g.repairsneeded END,
        servicehistory   = CASE WHEN d ? 'serviceHistory' THEN NULLIF(d->>'serviceHistory', '') ELSE g.servicehistory END,
        previousregistration = CASE WHEN d ? 'previousRegistration' THEN NULLIF(d->>'previousRegistration', '') ELSE g.previousregistration END,
        origincity       = CASE WHEN d ? 'originCity' THEN NULLIF(d->>'originCity', '') ELSE g.origincity END,
        destinationport  = CASE WHEN d ? 'destinationPort' THEN NULLIF(d->>'destinationPort', '') ELSE g.destinationport END,
        updatedby        = p_by,
        updatedat        = now() AT TIME ZONE 'utc'
     WHERE g.genericcarvehicleid = v_id AND g.farmid = p_farmid;

    -- an edit that also changed the stage goes through the stage rules
    IF p_id IS NOT NULL AND NULLIF(d->>'status', '') IS NOT NULL AND d->>'status' <> v_old.status THEN
        PERFORM spgenericcar_setstage(p_farmid, v_id, d->>'status', '{}'::jsonb, p_by);
    END IF;
    RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 12. Connect old cars (one product per car, 553). The owner confirms each one.
--     In stock: the car's own product becomes a VIN-tracked vehicle model holding that one car
--     (spgenericproduct_converttracking: no movement, no cost, no cash). Sold or gone: kept as history.
--     Nothing is merged into another product and nothing is reposted.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcar_legacy_list(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'vehicleId', v.genericcarvehicleid, 'stockNumber', v.stocknumber, 'vin', v.vin,
        'label', concat_ws(' ', v.yearmade, v.make, v.model, v.trimlevel), 'status', v.status,
        'productId', v.genericproductid, 'productName', p.productname, 'trackingMethod', p.trackingmethod,
        'inStock', COALESCE(p.currentstock, 0),
        'otherCarsOnProduct', (SELECT count(*) - 1 FROM genericcarvehicles o WHERE o.genericproductid = v.genericproductid AND NOT o.isdeleted),
        'oldCarCosts', (SELECT count(*) FROM genericcarcosts c WHERE c.genericcarvehicleid = v.genericcarvehicleid),
        'matchingModel', (SELECT jsonb_build_object('productId', m.genericproductid, 'name', gp.productname)
                          FROM genericcarmodels m JOIN genericproducts gp ON gp.genericproductid = m.genericproductid
                          WHERE m.farmid = p_farmid AND lower(m.make) = lower(v.make) AND lower(m.model) = lower(v.model)
                            AND m.yearmade IS NOT DISTINCT FROM v.yearmade AND m.genericproductid <> v.genericproductid LIMIT 1),
        'proposal', CASE
            WHEN p.genericproductid IS NULL THEN 'NoProduct'
            WHEN COALESCE(p.currentstock, 0) = 1 AND COALESCE(p.trackingmethod, 'Quantity') = 'Quantity'
                 AND (SELECT count(*) FROM genericcarvehicles o WHERE o.genericproductid = v.genericproductid AND NOT o.isdeleted) = 1 THEN 'Connect'
            WHEN COALESCE(p.currentstock, 0) = 0 THEN 'History'
            ELSE 'Check' END,
        'reason', CASE
            WHEN p.genericproductid IS NULL THEN 'This car has no stock item. Record its purchase or opening stock with Buy vehicles.'
            WHEN COALESCE(p.currentstock, 0) = 1 AND COALESCE(p.trackingmethod, 'Quantity') = 'Quantity'
                 AND (SELECT count(*) FROM genericcarvehicles o WHERE o.genericproductid = v.genericproductid AND NOT o.isdeleted) = 1
                THEN 'Its product holds exactly this one car: it becomes a VIN-tracked stock item. Stock value, P&L and cash do not change.'
            WHEN COALESCE(p.currentstock, 0) = 0 THEN 'Sold or no longer in stock: nothing to connect. Its history stays as it is.'
            ELSE 'Its product holds ' || COALESCE(p.currentstock, 0)::text || ' in stock or is shared, so it cannot be matched to this VIN automatically. Correct the stock first.' END)
        ORDER BY v.stocknumber), '[]'::jsonb)
    FROM genericcarvehicles v
    LEFT JOIN genericproducts p ON p.genericproductid = v.genericproductid
    WHERE v.farmid = p_farmid AND NOT v.isdeleted AND v.genericinventoryunitid IS NULL
      AND v.status <> 'Draft' AND v.ownership = 'Owned';
$$;

CREATE OR REPLACE FUNCTION spgenericcar_legacy_connect(p_farmid text, p_vehicleid integer, p_by text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v genericcarvehicles; p genericproducts; v_res jsonb; v_unit integer;
BEGIN
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_vehicleid USING ERRCODE = 'P0001'; END IF;
    IF v.genericinventoryunitid IS NOT NULL THEN
        RETURN jsonb_build_object('vehicleId', p_vehicleid, 'connected', true, 'already', true);
    END IF;
    SELECT * INTO p FROM genericproducts WHERE genericproductid = v.genericproductid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'CarConnect: This car has no stock item to connect.' USING ERRCODE = 'P0001'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles o WHERE o.genericproductid = p.genericproductid AND NOT o.isdeleted) <> 1 THEN
        RAISE EXCEPTION 'CarConnect: "%" is used by more than one car record.', p.productname USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p.currentstock, 0) <> 1 THEN
        RAISE EXCEPTION 'CarConnect: "%" shows % in stock; one car needs exactly 1. Correct the stock first.', p.productname, COALESCE(p.currentstock, 0)
            USING ERRCODE = 'P0001';
    END IF;
    -- the identifier is the VIN, unique across the company
    INSERT INTO genericproducttracking (genericproductid, farmid, identifierkey, identifierlabel, identifierscope, updatedby)
    VALUES (p.genericproductid, p_farmid, 'vin', 'VIN / chassis', 'Company', p_by)
    ON CONFLICT (genericproductid) DO UPDATE SET identifierkey = 'vin', identifierlabel = 'VIN / chassis', identifierscope = 'Company',
                                                 updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc');
    BEGIN
        v_res := spgenericproduct_converttracking(p_farmid, p.genericproductid, 'Serial',
                    jsonb_build_array(jsonb_build_object('identifier', upper(v.vin), 'condition', v.condition)), p_by,
                    'Connect old car ' || v.stocknumber, p_preview);
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RAISE EXCEPTION USING ERRCODE = 'GPRVW', MESSAGE = 'preview',
            DETAIL = jsonb_build_object('vehicleId', p_vehicleid, 'vin', v.vin, 'productName', p.productname,
                                        'stockValue', (SELECT round(sum(remainingcost), 2) FROM genericcostlayers WHERE genericproductid = p.genericproductid AND remainingquantity > 0),
                                        'change', 'None: same stock, same value, no new entries')::text;
    END;
    SELECT genericinventoryunitid INTO v_unit FROM genericinventoryunits WHERE genericproductid = p.genericproductid AND ownership = 'Owned'
    ORDER BY genericinventoryunitid DESC LIMIT 1;
    INSERT INTO genericcarmodels (genericproductid, farmid, make, model, yearmade, trimlevel, bodytype, fueltype, transmission, enginecc, drivetrain, createdby)
    VALUES (p.genericproductid, p_farmid, v.make, v.model, v.yearmade, v.trimlevel, v.bodytype, v.fueltype, v.transmission, v.enginecc, v.drivetrain, p_by)
    ON CONFLICT (genericproductid) DO NOTHING;
    UPDATE genericcarvehicles SET genericinventoryunitid = v_unit, legacyproductid = p.genericproductid,
           acquireddate = COALESCE(acquireddate, purchasedate), updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarvehicleid = p_vehicleid;
    RETURN jsonb_build_object('vehicleId', p_vehicleid, 'connected', true, 'unitId', v_unit, 'conversion', v_res);
END $$;

-- ---------------------------------------------------------------------------
-- 13. Backfill: every existing car gets its first stage-history row
-- ---------------------------------------------------------------------------
INSERT INTO genericcarstagehistory (farmid, genericcarvehicleid, fromstage, tostage, location, note, changedby, changedat)
SELECT v.farmid, v.genericcarvehicleid, NULL, v.status, v.location, 'Stage when the dealership module moved to the Generic engine (724)', 'system', v.createdat
FROM genericcarvehicles v
WHERE NOT EXISTS (SELECT 1 FROM genericcarstagehistory h WHERE h.genericcarvehicleid = v.genericcarvehicleid);
UPDATE genericcarvehicles SET ownership = 'Consignment' WHERE acquisition = 'Consignment' AND ownership = 'Owned' AND genericinventoryunitid IS NULL;
