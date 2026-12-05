-- 553_Winchester_GenericCarDealership.postgres.sql
--
-- Car dealership (buying and selling) for Generic companies whose industry template is
-- "CarDealership" (Ghana: brand new cars, foreign-used "home used" cars shipped in through
-- Tema, Ghana-used cars bought from local owners, trade-ins and cars sold for an owner on
-- consignment). Car HIRE is a later phase: the vehicle record and its status list are
-- built so hire statuses can be added without reshaping anything.
--
-- How it sits on Generic (same idea as Clothing, 528):
--   * Every car is its OWN Generic product with a stock of 1. Buying it is a normal Generic
--     purchase (supplier, cash, payables, P&L "Inventory purchases"); selling it is a normal
--     Generic sale (cash, customer balance, Daily closing, P&L). Instalments, bank money and
--     cheques are paid with the normal "Record payment" against that sale. So no money rule
--     is duplicated here.
--   * genericcarvehicles holds what a product cannot: chassis number (VIN), specs, condition,
--     where it came from, shipping / customs references, owner papers and the car's stage.
--   * genericcarcosts is the car's landed-cost ledger: the purchase line plus every
--     shipping, duty, clearing, repair and paperwork cost, each tied to the Generic expense
--     (or purchase) that actually paid it. One bill may be split across several cars (a
--     container), the rows then share a sharegroup. A cost whose expense / purchase is
--     cancelled stops counting by itself.
--   * genericcarsales adds to a Generic sale what a car deal needs: buyer KYC (Ghana Card,
--     company TIN), price / floor / discount, trade-in, deposit, instalment plan, bank
--     financing, agent commission, consignment payout, delivery and gate pass.
--   * genericcarinstalments, genericcarcheques, genericcardvlasteps, genericcardocuments.
--
-- Nothing existing is changed. Expense categories the car pages need are added per company
-- by spgenericcar_setup (only when missing), so the shared template function is untouched.
-- Safe to run twice. No BEGIN/COMMIT (RunMigration rule).

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericcarvehicles (
    genericcarvehicleid  SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericproductid     INT NULL,
    stocknumber          VARCHAR(30)  NOT NULL,
    vin                  VARCHAR(40)  NOT NULL,
    make                 VARCHAR(60)  NOT NULL,
    model                VARCHAR(60)  NOT NULL,
    trimlevel            VARCHAR(60)  NULL,
    yearmade             INT          NULL,
    enginecc             INT          NULL,
    fueltype             VARCHAR(20)  NULL,
    transmission         VARCHAR(20)  NULL,
    drivetrain           VARCHAR(10)  NULL,
    bodytype             VARCHAR(30)  NULL,
    steering             VARCHAR(3)   NOT NULL DEFAULT 'LHD',
    exteriorcolour       VARCHAR(40)  NULL,
    interiorcolour       VARCHAR(40)  NULL,
    mileage              INT          NULL,
    mileageunit          VARCHAR(5)   NOT NULL DEFAULT 'km',
    plateno              VARCHAR(20)  NULL,
    keycount             INT          NULL,
    condition            VARCHAR(20)  NOT NULL,
    acquisition          VARCHAR(20)  NOT NULL,
    status               VARCHAR(20)  NOT NULL DEFAULT 'Available',
    askingprice          NUMERIC(14,2) NULL,
    floorprice           NUMERIC(14,2) NULL,
    -- where it came from
    sourcename           VARCHAR(150) NULL,
    sourcecountry        VARCHAR(60)  NULL,
    purchasedate         DATE         NULL,
    genericsupplierid    INT          NULL,
    genericpurchaseid    INT          NULL,
    foreignprice         NUMERIC(14,2) NULL,
    currency             VARCHAR(3)   NULL,
    exchangerate         NUMERIC(14,6) NULL,
    -- shipping and customs
    blnumber             VARCHAR(60)  NULL,
    vesselname           VARCHAR(80)  NULL,
    containerno          VARCHAR(30)  NULL,
    icumsref             VARCHAR(60)  NULL,
    ccvrref              VARCHAR(60)  NULL,
    eta                  DATE         NULL,
    arriveddate          DATE         NULL,
    cleareddate          DATE         NULL,
    -- previous owner (Ghana used / trade-in) or consignment owner
    ownername            VARCHAR(150) NULL,
    ownerphone           VARCHAR(30)  NULL,
    ownerghanacard       VARCHAR(30)  NULL,
    owneraddress         TEXT         NULL,
    hasvrc               BOOLEAN      NOT NULL DEFAULT FALSE,
    hastitle             BOOLEAN      NOT NULL DEFAULT FALSE,
    hascustomspapers     BOOLEAN      NOT NULL DEFAULT FALSE,
    roadworthyexpiry     DATE         NULL,
    insuranceexpiry      DATE         NULL,
    customsverified      BOOLEAN      NOT NULL DEFAULT FALSE,
    liencleared          BOOLEAN      NOT NULL DEFAULT FALSE,
    policecleared        BOOLEAN      NOT NULL DEFAULT FALSE,
    -- consignment: what the owner gets, as a fixed amount or the sale price less a commission
    consignownerprice    NUMERIC(14,2) NULL,
    consigncommissionpct NUMERIC(6,3)  NULL,
    photourl             TEXT         NULL,
    notes                TEXT         NULL,
    isdeleted            BOOLEAN      NOT NULL DEFAULT FALSE,
    createdby            TEXT NULL,
    createdat            TIMESTAMP    NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedby            TEXT NULL,
    updatedat            TIMESTAMP    NULL,
    CONSTRAINT ck_genericcarvehicles_condition CHECK (condition IN ('BrandNew', 'ForeignUsed', 'GhanaUsed')),
    CONSTRAINT ck_genericcarvehicles_acq CHECK (acquisition IN ('Import', 'Distributor', 'LocalPurchase', 'TradeIn', 'Consignment')),
    CONSTRAINT ck_genericcarvehicles_status CHECK (status IN
        ('InTransit', 'AtPort', 'Clearing', 'InPrep', 'Available', 'Reserved', 'SoldPendingDvla', 'Delivered', 'Withdrawn', 'Returned')),
    CONSTRAINT ck_genericcarvehicles_steering CHECK (steering IN ('LHD', 'RHD')),
    CONSTRAINT ck_genericcarvehicles_prices CHECK (COALESCE(askingprice, 0) >= 0 AND COALESCE(floorprice, 0) >= 0)
);
CREATE INDEX IF NOT EXISTS ix_genericcarvehicles_farm ON genericcarvehicles (farmid) WHERE NOT isdeleted;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarvehicles_vin ON genericcarvehicles (farmid, upper(vin)) WHERE NOT isdeleted;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarvehicles_stockno ON genericcarvehicles (farmid, upper(stocknumber)) WHERE NOT isdeleted;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarvehicles_product ON genericcarvehicles (farmid, genericproductid)
    WHERE NOT isdeleted AND genericproductid IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericcarcosts (
    genericcarcostid     SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericcarvehicleid  INT NOT NULL REFERENCES genericcarvehicles (genericcarvehicleid),
    costtype             VARCHAR(30)  NOT NULL,
    description          TEXT         NULL,
    costdate             DATE         NOT NULL DEFAULT CURRENT_DATE,
    amount               NUMERIC(14,2) NOT NULL,
    foreignamount        NUMERIC(14,2) NULL,
    currency             VARCHAR(3)   NULL,
    exchangerate         NUMERIC(14,6) NULL,
    genericexpenseid     INT NULL,
    genericpurchaseid    INT NULL,
    sharegroup           VARCHAR(40)  NULL,
    sharebasis           VARCHAR(12)  NULL,
    status               VARCHAR(10)  NOT NULL DEFAULT 'Posted',
    createdby            TEXT NULL,
    createdat            TIMESTAMP    NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reversedby           TEXT NULL,
    reversedat           TIMESTAMP    NULL,
    CONSTRAINT ck_genericcarcosts_type CHECK (costtype IN (
        'Purchase', 'Freight', 'Insurance', 'ImportDuty', 'VatLevies', 'OveragePenalty', 'ClearingAgent',
        'PortCharges', 'Demurrage', 'Haulage', 'Registration', 'Repairs', 'Bodywork', 'Tyres', 'Detailing',
        'Inspection', 'Other')),
    CONSTRAINT ck_genericcarcosts_amount CHECK (amount >= 0),
    CONSTRAINT ck_genericcarcosts_status CHECK (status IN ('Posted', 'Reversed'))
);
CREATE INDEX IF NOT EXISTS ix_genericcarcosts_vehicle ON genericcarcosts (farmid, genericcarvehicleid);

CREATE TABLE IF NOT EXISTS genericcarsales (
    genericcarsaleid     SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericcarvehicleid  INT NOT NULL REFERENCES genericcarvehicles (genericcarvehicleid),
    genericsaleid        INT NOT NULL,
    genericcustomerid    INT NULL,
    saledate             DATE NOT NULL DEFAULT CURRENT_DATE,
    buyertype            VARCHAR(12) NOT NULL DEFAULT 'Individual',
    buyername            VARCHAR(150) NOT NULL,
    buyerphone           VARCHAR(30)  NULL,
    buyeremail           VARCHAR(150) NULL,
    buyeraddress         TEXT         NULL,
    buyerghanacard       VARCHAR(30)  NULL,
    companyname          VARCHAR(150) NULL,
    companytin           VARCHAR(30)  NULL,
    companyregno         VARCHAR(40)  NULL,
    contactperson        VARCHAR(150) NULL,
    askingprice          NUMERIC(14,2) NULL,
    agreedprice          NUMERIC(14,2) NOT NULL,
    discount             NUMERIC(14,2) NOT NULL DEFAULT 0,
    saletotal            NUMERIC(14,2) NOT NULL,
    tradeinvalue         NUMERIC(14,2) NOT NULL DEFAULT 0,
    tradeinvehicleid     INT NULL,
    deposit              NUMERIC(14,2) NOT NULL DEFAULT 0,
    depositmethod        VARCHAR(20)  NULL,
    paymentplan          VARCHAR(12)  NOT NULL DEFAULT 'Full',
    bankname             VARCHAR(100) NULL,
    bankfacilityref      VARCHAR(60)  NULL,
    bankamount           NUMERIC(14,2) NULL,
    bankdisbursedon      DATE NULL,
    bankpaymentref       VARCHAR(60)  NULL,
    agentname            VARCHAR(150) NULL,
    agentphone           VARCHAR(30)  NULL,
    commissiontype       VARCHAR(8)   NULL,
    commissionrate       NUMERIC(14,3) NULL,
    commissionamount     NUMERIC(14,2) NOT NULL DEFAULT 0,
    commissionexpenseid  INT NULL,
    consignpayout        NUMERIC(14,2) NOT NULL DEFAULT 0,
    consignpayoutexpenseid INT NULL,
    landedcostatsale     NUMERIC(14,2) NULL,
    registrationby       VARCHAR(8)   NOT NULL DEFAULT 'Dealer',
    delivereddate        DATE NULL,
    receivedby           VARCHAR(150) NULL,
    gatepass             JSONB NULL,
    notes                TEXT NULL,
    status               VARCHAR(8)   NOT NULL DEFAULT 'Active',
    voidreason           TEXT NULL,
    createdby            TEXT NULL,
    createdat            TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedby            TEXT NULL,
    updatedat            TIMESTAMP NULL,
    CONSTRAINT ck_genericcarsales_buyer CHECK (buyertype IN ('Individual', 'Company')),
    CONSTRAINT ck_genericcarsales_plan CHECK (paymentplan IN ('Full', 'Instalment', 'BankFinance')),
    CONSTRAINT ck_genericcarsales_comm CHECK (commissiontype IS NULL OR commissiontype IN ('Flat', 'Percent')),
    CONSTRAINT ck_genericcarsales_reg CHECK (registrationby IN ('Dealer', 'Buyer')),
    CONSTRAINT ck_genericcarsales_status CHECK (status IN ('Active', 'Void')),
    CONSTRAINT ck_genericcarsales_amounts CHECK (agreedprice > 0 AND discount >= 0 AND saletotal > 0
        AND tradeinvalue >= 0 AND deposit >= 0 AND commissionamount >= 0 AND consignpayout >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarsales_active ON genericcarsales (farmid, genericcarvehicleid) WHERE status = 'Active';
CREATE INDEX IF NOT EXISTS ix_genericcarsales_sale ON genericcarsales (farmid, genericsaleid);

CREATE TABLE IF NOT EXISTS genericcarinstalments (
    genericcarinstalmentid SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericcarsaleid     INT NOT NULL REFERENCES genericcarsales (genericcarsaleid),
    dueno                INT NOT NULL,
    duedate              DATE NOT NULL,
    amount               NUMERIC(14,2) NOT NULL CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS ix_genericcarinstalments_sale ON genericcarinstalments (farmid, genericcarsaleid);

CREATE TABLE IF NOT EXISTS genericcarcheques (
    genericcarchequeid   SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericcarsaleid     INT NOT NULL REFERENCES genericcarsales (genericcarsaleid),
    chequeno             VARCHAR(40) NOT NULL,
    bankname             VARCHAR(100) NULL,
    chequedate           DATE NOT NULL,
    amount               NUMERIC(14,2) NOT NULL CHECK (amount > 0),
    status               VARCHAR(10) NOT NULL DEFAULT 'Pending',
    paymentref           VARCHAR(40) NULL,
    statusdate           DATE NULL,
    notes                TEXT NULL,
    createdby            TEXT NULL,
    createdat            TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    CONSTRAINT ck_genericcarcheques_status CHECK (status IN ('Pending', 'Cleared', 'Bounced'))
);
CREATE INDEX IF NOT EXISTS ix_genericcarcheques_sale ON genericcarcheques (farmid, genericcarsaleid);

CREATE TABLE IF NOT EXISTS genericcardvlasteps (
    genericcardvlastepid SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericcarvehicleid  INT NOT NULL REFERENCES genericcarvehicles (genericcarvehicleid),
    stepno               INT NOT NULL,
    step                 VARCHAR(150) NOT NULL,
    isdone               BOOLEAN NOT NULL DEFAULT FALSE,
    donedate             DATE NULL,
    reference            VARCHAR(80) NULL,
    notes                TEXT NULL
);
CREATE INDEX IF NOT EXISTS ix_genericcardvlasteps_vehicle ON genericcardvlasteps (farmid, genericcarvehicleid);

CREATE TABLE IF NOT EXISTS genericcardocuments (
    genericcardocumentid SERIAL PRIMARY KEY,
    farmid               VARCHAR(450) NOT NULL,
    genericcarvehicleid  INT NOT NULL REFERENCES genericcarvehicles (genericcarvehicleid),
    doctype              VARCHAR(40) NOT NULL,
    title                VARCHAR(150) NULL,
    fileurl              TEXT NOT NULL,
    isdeleted            BOOLEAN NOT NULL DEFAULT FALSE,
    createdby            TEXT NULL,
    createdat            TIMESTAMP NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcardocuments_vehicle ON genericcardocuments (farmid, genericcarvehicleid) WHERE NOT isdeleted;

-- ---------------------------------------------------------------------------
-- 2. Setup: the expense categories the car pages post to (added only when missing)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericcar_setup(TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_setup(p_farmid TEXT)
RETURNS JSONB
LANGUAGE plpgsql AS $fn$
DECLARE
    v_name TEXT;
BEGIN
    FOREACH v_name IN ARRAY ARRAY[
        'Vehicle Shipping & Insurance', 'Customs Duty & Levies', 'Clearing & Port Charges', 'Transport & Towing',
        'Vehicle Registration & Paperwork', 'Vehicle Repairs & Reconditioning', 'Vehicle Preparation & Cleaning',
        'Other Vehicle Costs', 'Sales Agent Commission', 'Consignment Payouts to Owners']
    LOOP
        INSERT INTO genericexpensecategories (farmid, name, isactive, isdeleted, createdat, updatedat)
        SELECT p_farmid, v_name, TRUE, FALSE, NOW(), NOW()
        WHERE NOT EXISTS (SELECT 1 FROM genericexpensecategories c
                           WHERE c.farmid = p_farmid AND lower(c.name) = lower(v_name) AND NOT COALESCE(c.isdeleted, FALSE));
    END LOOP;

    RETURN (SELECT COALESCE(jsonb_object_agg(x.name, x.id), '{}'::jsonb)
              FROM (SELECT DISTINCT ON (lower(c.name)) c.name, c.genericexpensecategoryid AS id
                      FROM genericexpensecategories c
                     WHERE c.farmid = p_farmid AND NOT COALESCE(c.isdeleted, FALSE)
                     ORDER BY lower(c.name), c.genericexpensecategoryid) x);
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
-- A cost counts while it is Posted and the expense / purchase that paid it still stands.
DROP FUNCTION IF EXISTS fngenericcar_costlive(TEXT, INT);
CREATE OR REPLACE FUNCTION fngenericcar_costlive(p_farmid TEXT, p_costid INT)
RETURNS BOOLEAN
LANGUAGE sql STABLE AS $fn$
    SELECT c.status = 'Posted'
       AND (c.genericexpenseid IS NULL OR EXISTS (
              SELECT 1 FROM genericexpenses e
               WHERE e.genericexpenseid = c.genericexpenseid AND e.farmid = p_farmid
                 AND NOT COALESCE(e.isdeleted, FALSE) AND e.status NOT IN ('Cancelled', 'Rejected')
                 AND e.expensereversalid IS NULL))
       AND (c.genericpurchaseid IS NULL OR EXISTS (
              SELECT 1 FROM genericpurchases pu
               WHERE pu.genericpurchaseid = c.genericpurchaseid AND pu.farmid = p_farmid
                 AND NOT COALESCE(pu.isdeleted, FALSE) AND pu.status <> 'Cancelled'
                 AND pu.purchasereversalid IS NULL))
      FROM genericcarcosts c
     WHERE c.genericcarcostid = p_costid AND c.farmid = p_farmid;
$fn$;

DROP FUNCTION IF EXISTS fngenericcar_landedcost(TEXT, INT);
CREATE OR REPLACE FUNCTION fngenericcar_landedcost(p_farmid TEXT, p_vehicleid INT)
RETURNS NUMERIC
LANGUAGE sql STABLE AS $fn$
    SELECT COALESCE(SUM(c.amount), 0)
      FROM genericcarcosts c
     WHERE c.farmid = p_farmid AND c.genericcarvehicleid = p_vehicleid
       AND fngenericcar_costlive(p_farmid, c.genericcarcostid);
$fn$;

-- The default DVLA checklist: first registration for a car not yet on Ghana plates,
-- change of ownership for one that is. Step names are only a starting list: the page edits them.
DROP FUNCTION IF EXISTS fngenericcar_defaultsteps(TEXT);
CREATE OR REPLACE FUNCTION fngenericcar_defaultsteps(p_condition TEXT)
RETURNS TEXT[]
LANGUAGE sql IMMUTABLE AS $fn$
    SELECT CASE WHEN p_condition = 'GhanaUsed' THEN ARRAY[
        'Transfer letter signed by the seller',
        'Certificate of Title handed over',
        'Vehicle Registration Certificate (VRC) handed over',
        'Roadworthy sticker checked',
        'Change of ownership filed at DVLA',
        'New VRC / title in the buyer''s name collected']
    ELSE ARRAY[
        'Customs papers authenticated at DVLA',
        'Chassis / vehicle inspection',
        'Number plate assigned',
        'Vehicle Registration Certificate (VRC) issued',
        'Roadworthy sticker issued',
        'Certificate of Title issued to the buyer'] END;
$fn$;

-- One vehicle as JSON. p_seecost = FALSE (staff) leaves out cost, cost lines and profit.
DROP FUNCTION IF EXISTS fngenericcar_vehiclejson(TEXT, INT, BOOLEAN);
CREATE OR REPLACE FUNCTION fngenericcar_vehiclejson(p_farmid TEXT, p_vehicleid INT, p_seecost BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql STABLE AS $fn$
DECLARE
    v JSONB;
    v_cost NUMERIC;
    v_sale JSONB;
BEGIN
    v_cost := fngenericcar_landedcost(p_farmid, p_vehicleid);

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
        'productName', p.productname, 'inStock', COALESCE(p.currentstock, 0),
        'daysInStock', (COALESCE((SELECT cs.saledate FROM genericcarsales cs
                                   WHERE cs.genericcarvehicleid = g.genericcarvehicleid AND cs.status = 'Active' LIMIT 1), CURRENT_DATE)
                        - COALESCE(g.arriveddate, g.purchasedate, g.createdat::date)),
        'landedCost', CASE WHEN p_seecost THEN v_cost END,
        'dvlaDone', (SELECT COUNT(*) FROM genericcardvlasteps d WHERE d.genericcarvehicleid = g.genericcarvehicleid AND d.isdone),
        'dvlaSteps', (SELECT COUNT(*) FROM genericcardvlasteps d WHERE d.genericcarvehicleid = g.genericcarvehicleid),
        'documentCount', (SELECT COUNT(*) FROM genericcardocuments d WHERE d.genericcarvehicleid = g.genericcarvehicleid AND NOT d.isdeleted),
        'sale', v_sale)
      INTO v
      FROM genericcarvehicles g
      LEFT JOIN genericproducts p ON p.genericproductid = g.genericproductid AND p.farmid = p_farmid
     WHERE g.genericcarvehicleid = p_vehicleid AND g.farmid = p_farmid AND NOT g.isdeleted;

    RETURN v;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 4. Vehicles
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericcar_vehicle_list(TEXT, BOOLEAN);
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_list(p_farmid TEXT, p_seecost BOOLEAN)
RETURNS JSONB
LANGUAGE sql STABLE AS $fn$
    SELECT COALESCE(jsonb_agg(fngenericcar_vehiclejson(p_farmid, g.genericcarvehicleid, p_seecost)
                              ORDER BY g.createdat DESC, g.genericcarvehicleid DESC), '[]'::jsonb)
      FROM genericcarvehicles g
     WHERE g.farmid = p_farmid AND NOT g.isdeleted;
$fn$;

DROP FUNCTION IF EXISTS spgenericcar_vehicle_get(TEXT, INT, BOOLEAN);
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_get(p_farmid TEXT, p_id INT, p_seecost BOOLEAN)
RETURNS JSONB
LANGUAGE plpgsql STABLE AS $fn$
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
              FROM genericcardocuments d WHERE d.farmid = p_farmid AND d.genericcarvehicleid = p_id AND NOT d.isdeleted), '[]'::jsonb));
END;
$fn$;

-- Create (p_id NULL) or update a vehicle. Returns its id. Link ids (product, purchase,
-- supplier) are kept when the update leaves them out.
DROP FUNCTION IF EXISTS spgenericcar_vehicle_save(TEXT, INT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT
LANGUAGE plpgsql AS $fn$
DECLARE
    d JSONB := COALESCE(p_data, '{}'::jsonb);
    v_id INT;
    v_vin TEXT := upper(regexp_replace(COALESCE(d->>'vin', ''), '\s', '', 'g'));
    v_stock TEXT := NULLIF(btrim(COALESCE(d->>'stockNumber', '')), '');
    v_cond TEXT := COALESCE(d->>'condition', '');
    v_acq TEXT := COALESCE(d->>'acquisition', '');
    v_year INT := NULLIF(d->>'yearMade', '')::int;
    v_step TEXT;
    v_n INT := 0;
BEGIN
    IF length(v_vin) < 5 THEN RAISE EXCEPTION 'Enter the chassis number (VIN).'; END IF;
    IF NULLIF(btrim(COALESCE(d->>'make', '')), '') IS NULL OR NULLIF(btrim(COALESCE(d->>'model', '')), '') IS NULL THEN
        RAISE EXCEPTION 'Enter the make and model.';
    END IF;
    IF v_year IS NOT NULL AND (v_year < 1950 OR v_year > EXTRACT(YEAR FROM CURRENT_DATE)::int + 1) THEN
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

    IF p_id IS NULL THEN
        IF v_stock IS NULL THEN
            SELECT 'CAR-' || lpad((COALESCE(MAX(NULLIF(regexp_replace(g.stocknumber, '\D', '', 'g'), '')::bigint), 0) + 1)::text, 4, '0')
              INTO v_stock FROM genericcarvehicles g WHERE g.farmid = p_farmid AND g.stocknumber ~* '^CAR-\d+$';
        END IF;
        INSERT INTO genericcarvehicles (farmid, stocknumber, vin, make, model, condition, acquisition, status, createdby)
        VALUES (p_farmid, v_stock, v_vin, btrim(d->>'make'), btrim(d->>'model'), v_cond, v_acq,
                COALESCE(NULLIF(d->>'status', ''), CASE WHEN v_acq = 'Import' THEN 'InTransit' ELSE 'InPrep' END), p_by)
        RETURNING genericcarvehicleid INTO v_id;

        FOREACH v_step IN ARRAY fngenericcar_defaultsteps(v_cond) LOOP
            v_n := v_n + 1;
            INSERT INTO genericcardvlasteps (farmid, genericcarvehicleid, stepno, step) VALUES (p_farmid, v_id, v_n, v_step);
        END LOOP;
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
        acquisition      = v_acq,
        status           = COALESCE(NULLIF(d->>'status', ''), g.status),
        askingprice      = NULLIF(d->>'askingPrice', '')::numeric,
        floorprice       = NULLIF(d->>'floorPrice', '')::numeric,
        sourcename       = NULLIF(d->>'sourceName', ''),
        sourcecountry    = NULLIF(d->>'sourceCountry', ''),
        purchasedate     = NULLIF(d->>'purchaseDate', '')::date,
        genericproductid = COALESCE(NULLIF(d->>'genericProductId', '')::int, g.genericproductid),
        genericsupplierid = COALESCE(NULLIF(d->>'genericSupplierId', '')::int, g.genericsupplierid),
        genericpurchaseid = COALESCE(NULLIF(d->>'genericPurchaseId', '')::int, g.genericpurchaseid),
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
        updatedby        = p_by,
        updatedat        = now() AT TIME ZONE 'utc'
     WHERE g.genericcarvehicleid = v_id AND g.farmid = p_farmid;

    RETURN v_id;
END;
$fn$;

-- Move a car to another stage. A sold car's stage follows its sale (sell / void / deliver).
DROP FUNCTION IF EXISTS spgenericcar_vehicle_setstatus(TEXT, INT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_setstatus(p_farmid TEXT, p_id INT, p_status TEXT, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
DECLARE
    v_sold BOOLEAN;
BEGIN
    IF p_status NOT IN ('InTransit', 'AtPort', 'Clearing', 'InPrep', 'Available', 'Withdrawn', 'Returned',
                        'Reserved', 'SoldPendingDvla', 'Delivered') THEN
        RAISE EXCEPTION 'Unknown stage %.', p_status;
    END IF;
    v_sold := EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = p_id AND cs.status = 'Active');
    IF v_sold AND p_status NOT IN ('Reserved', 'SoldPendingDvla', 'Delivered') THEN
        RAISE EXCEPTION 'This car is sold. Void the sale first to put it back in stock.';
    END IF;
    IF NOT v_sold AND p_status IN ('Reserved', 'SoldPendingDvla', 'Delivered') THEN
        RAISE EXCEPTION 'Use Sell this car to reserve or sell it.';
    END IF;
    UPDATE genericcarvehicles SET status = p_status, updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
     WHERE genericcarvehicleid = p_id AND farmid = p_farmid AND NOT isdeleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_id; END IF;
END;
$fn$;

DROP FUNCTION IF EXISTS spgenericcar_vehicle_delete(TEXT, INT, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_vehicle_delete(p_farmid TEXT, p_id INT, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
BEGIN
    IF EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = p_id AND cs.status = 'Active') THEN
        RAISE EXCEPTION 'This car has a sale. Void the sale first.';
    END IF;
    IF fngenericcar_landedcost(p_farmid, p_id) > 0 THEN
        RAISE EXCEPTION 'This car still has costs (its purchase or expenses). Reverse them first, or mark the car Withdrawn.';
    END IF;
    UPDATE genericcarvehicles SET isdeleted = TRUE, updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
     WHERE genericcarvehicleid = p_id AND farmid = p_farmid AND NOT isdeleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_id; END IF;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 5. Landed-cost ledger
-- ---------------------------------------------------------------------------
-- p_data: { costType, description, costDate, genericExpenseId, genericPurchaseId, currency,
--           exchangeRate, shareGroup, shareBasis, lines: [{ vehicleId, amount, foreignAmount }] }
-- Several lines = one bill shared across cars (they get one sharegroup).
DROP FUNCTION IF EXISTS spgenericcar_cost_add(TEXT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_cost_add(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT
LANGUAGE plpgsql AS $fn$
DECLARE
    d JSONB := COALESCE(p_data, '{}'::jsonb);
    l JSONB;
    v_group TEXT := NULLIF(d->>'shareGroup', '');
    v_n INT := 0;
BEGIN
    IF jsonb_typeof(d->'lines') <> 'array' OR jsonb_array_length(d->'lines') = 0 THEN
        RAISE EXCEPTION 'Pick at least one car for this cost.';
    END IF;
    IF v_group IS NULL AND jsonb_array_length(d->'lines') > 1 THEN
        v_group := 'SPLIT-' || to_char(now(), 'YYMMDDHH24MISS') || '-' || (floor(random() * 1000))::int;
    END IF;
    FOR l IN SELECT * FROM jsonb_array_elements(d->'lines') LOOP
        IF NOT EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.farmid = p_farmid AND NOT g.isdeleted
                          AND g.genericcarvehicleid = (l->>'vehicleId')::int) THEN
            RAISE EXCEPTION 'Vehicle % was not found.', l->>'vehicleId';
        END IF;
        INSERT INTO genericcarcosts (farmid, genericcarvehicleid, costtype, description, costdate, amount, foreignamount,
                                     currency, exchangerate, genericexpenseid, genericpurchaseid, sharegroup, sharebasis, createdby)
        VALUES (p_farmid, (l->>'vehicleId')::int, d->>'costType', NULLIF(d->>'description', ''),
                COALESCE(NULLIF(d->>'costDate', '')::date, CURRENT_DATE), round((l->>'amount')::numeric, 2),
                NULLIF(l->>'foreignAmount', '')::numeric, NULLIF(upper(COALESCE(d->>'currency', '')), ''),
                NULLIF(d->>'exchangeRate', '')::numeric, NULLIF(d->>'genericExpenseId', '')::int,
                NULLIF(d->>'genericPurchaseId', '')::int, v_group, NULLIF(d->>'shareBasis', ''), p_by);
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END;
$fn$;

-- Takes a cost line off the car (the money stays as recorded on the expense: reverse that
-- on the Expenses page if it was wrong).
DROP FUNCTION IF EXISTS spgenericcar_cost_reverse(TEXT, INT, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_cost_reverse(p_farmid TEXT, p_costid INT, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericcarcosts SET status = 'Reversed', reversedby = p_by, reversedat = now() AT TIME ZONE 'utc'
     WHERE genericcarcostid = p_costid AND farmid = p_farmid AND status = 'Posted';
    IF NOT FOUND THEN RAISE EXCEPTION 'Cost line % was not found or is already reversed.', p_costid; END IF;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 6. Sales
-- ---------------------------------------------------------------------------
-- Records the car side of a sale AFTER the Generic sale exists (the page creates and
-- approves the Generic sale first). p_isadmin lets the owner / admin go below the floor price.
DROP FUNCTION IF EXISTS spgenericcar_sale_save(TEXT, JSONB, TEXT, BOOLEAN);
CREATE OR REPLACE FUNCTION spgenericcar_sale_save(p_farmid TEXT, p_data JSONB, p_by TEXT, p_isadmin BOOLEAN)
RETURNS INT
LANGUAGE plpgsql AS $fn$
DECLARE
    d JSONB := COALESCE(p_data, '{}'::jsonb);
    v_vid INT := (d->>'genericCarVehicleId')::int;
    v_saleid INT := (d->>'genericSaleId')::int;
    v_car genericcarvehicles%ROWTYPE;
    v_agreed NUMERIC := round(COALESCE(NULLIF(d->>'agreedPrice', '')::numeric, 0), 2);
    v_disc NUMERIC := round(COALESCE(NULLIF(d->>'discount', '')::numeric, 0), 2);
    v_total NUMERIC;
    v_trade NUMERIC := round(COALESCE(NULLIF(d->>'tradeInValue', '')::numeric, 0), 2);
    v_dep NUMERIC := round(COALESCE(NULLIF(d->>'deposit', '')::numeric, 0), 2);
    v_plan TEXT := COALESCE(NULLIF(d->>'paymentPlan', ''), 'Full');
    v_comm NUMERIC := round(COALESCE(NULLIF(d->>'commissionAmount', '')::numeric, 0), 2);
    v_payout NUMERIC := 0;
    v_id INT;
    i JSONB;
    v_sched NUMERIC := 0;
BEGIN
    SELECT * INTO v_car FROM genericcarvehicles WHERE genericcarvehicleid = v_vid AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', v_vid; END IF;
    IF EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = v_vid AND cs.status = 'Active') THEN
        RAISE EXCEPTION 'This car is already sold or reserved.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = v_saleid AND s.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Sale % was not found.', v_saleid;
    END IF;
    IF NULLIF(btrim(COALESCE(d->>'buyerName', '')), '') IS NULL THEN RAISE EXCEPTION 'Enter the buyer''s name.'; END IF;
    IF v_agreed <= 0 THEN RAISE EXCEPTION 'Enter the agreed price.'; END IF;
    v_total := v_agreed - v_disc;
    IF v_total <= 0 THEN RAISE EXCEPTION 'The discount is more than the price.'; END IF;
    IF NOT p_isadmin AND v_car.floorprice IS NOT NULL AND v_total < v_car.floorprice THEN
        RAISE EXCEPTION 'The price after discount is below this car''s lowest allowed price. Only the owner or an admin can sell below it.';
    END IF;
    IF v_trade + v_dep > v_total THEN RAISE EXCEPTION 'Deposit plus trade-in is more than the price.'; END IF;
    IF v_plan = 'BankFinance' AND NULLIF(btrim(COALESCE(d->>'bankName', '')), '') IS NULL THEN
        RAISE EXCEPTION 'Enter the bank financing the car.';
    END IF;

    IF v_car.acquisition = 'Consignment' THEN
        v_payout := CASE
            WHEN v_car.consignownerprice IS NOT NULL THEN v_car.consignownerprice
            WHEN v_car.consigncommissionpct IS NOT NULL THEN round(v_total * (1 - v_car.consigncommissionpct / 100), 2)
            ELSE 0 END;
    END IF;

    INSERT INTO genericcarsales (
        farmid, genericcarvehicleid, genericsaleid, genericcustomerid, saledate, buyertype, buyername, buyerphone,
        buyeremail, buyeraddress, buyerghanacard, companyname, companytin, companyregno, contactperson,
        askingprice, agreedprice, discount, saletotal, tradeinvalue, tradeinvehicleid, deposit, depositmethod,
        paymentplan, bankname, bankfacilityref, bankamount, agentname, agentphone, commissiontype, commissionrate,
        commissionamount, commissionexpenseid, consignpayout, consignpayoutexpenseid, landedcostatsale, registrationby,
        notes, createdby)
    VALUES (
        p_farmid, v_vid, v_saleid, NULLIF(d->>'genericCustomerId', '')::int,
        COALESCE(NULLIF(d->>'saleDate', '')::date, CURRENT_DATE),
        COALESCE(NULLIF(d->>'buyerType', ''), 'Individual'), btrim(d->>'buyerName'), NULLIF(d->>'buyerPhone', ''),
        NULLIF(d->>'buyerEmail', ''), NULLIF(d->>'buyerAddress', ''), NULLIF(upper(COALESCE(d->>'buyerGhanaCard', '')), ''),
        NULLIF(d->>'companyName', ''), NULLIF(d->>'companyTin', ''), NULLIF(d->>'companyRegNo', ''), NULLIF(d->>'contactPerson', ''),
        v_car.askingprice, v_agreed, v_disc, v_total, v_trade, NULLIF(d->>'tradeInVehicleId', '')::int, v_dep,
        NULLIF(d->>'depositMethod', ''), v_plan, NULLIF(d->>'bankName', ''), NULLIF(d->>'bankFacilityRef', ''),
        NULLIF(d->>'bankAmount', '')::numeric, NULLIF(d->>'agentName', ''), NULLIF(d->>'agentPhone', ''),
        NULLIF(d->>'commissionType', ''), NULLIF(d->>'commissionRate', '')::numeric, v_comm,
        NULLIF(d->>'commissionExpenseId', '')::int, v_payout, NULLIF(d->>'consignPayoutExpenseId', '')::int,
        fngenericcar_landedcost(p_farmid, v_vid), COALESCE(NULLIF(d->>'registrationBy', ''), 'Dealer'),
        NULLIF(d->>'notes', ''), p_by)
    RETURNING genericcarsaleid INTO v_id;

    IF jsonb_typeof(d->'instalments') = 'array' THEN
        FOR i IN SELECT * FROM jsonb_array_elements(d->'instalments') LOOP
            INSERT INTO genericcarinstalments (farmid, genericcarsaleid, dueno, duedate, amount)
            VALUES (p_farmid, v_id, (i->>'dueNo')::int, (i->>'dueDate')::date, round((i->>'amount')::numeric, 2));
            v_sched := v_sched + round((i->>'amount')::numeric, 2);
        END LOOP;
        IF v_plan = 'Instalment' AND v_sched <> v_total - v_dep - v_trade THEN
            RAISE EXCEPTION 'The instalments add up to %, but the balance to pay is %.', v_sched, v_total - v_dep - v_trade;
        END IF;
    END IF;

    UPDATE genericcarvehicles
       SET status = CASE WHEN v_dep + v_trade >= v_total THEN 'SoldPendingDvla' ELSE 'Reserved' END,
           updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
     WHERE genericcarvehicleid = v_vid;

    RETURN v_id;
END;
$fn$;

-- Later changes to a car sale: bank disbursement, commission / payout expense links, delivery
-- and gate pass, who registers, the instalment plan. Only the keys present are changed.
DROP FUNCTION IF EXISTS spgenericcar_sale_update(TEXT, INT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_sale_update(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
DECLARE
    d JSONB := COALESCE(p_data, '{}'::jsonb);
    cs genericcarsales%ROWTYPE;
    i JSONB;
BEGIN
    SELECT * INTO cs FROM genericcarsales WHERE genericcarsaleid = p_id AND farmid = p_farmid AND status = 'Active' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Car sale % was not found.', p_id; END IF;

    UPDATE genericcarsales SET
        bankdisbursedon       = CASE WHEN d ? 'bankDisbursedOn' THEN NULLIF(d->>'bankDisbursedOn', '')::date ELSE bankdisbursedon END,
        bankpaymentref        = CASE WHEN d ? 'bankPaymentRef' THEN NULLIF(d->>'bankPaymentRef', '') ELSE bankpaymentref END,
        commissionexpenseid   = CASE WHEN d ? 'commissionExpenseId' THEN NULLIF(d->>'commissionExpenseId', '')::int ELSE commissionexpenseid END,
        consignpayoutexpenseid = CASE WHEN d ? 'consignPayoutExpenseId' THEN NULLIF(d->>'consignPayoutExpenseId', '')::int ELSE consignpayoutexpenseid END,
        registrationby        = CASE WHEN d ? 'registrationBy' THEN COALESCE(NULLIF(d->>'registrationBy', ''), 'Dealer') ELSE registrationby END,
        delivereddate         = CASE WHEN d ? 'deliveredDate' THEN NULLIF(d->>'deliveredDate', '')::date ELSE delivereddate END,
        receivedby            = CASE WHEN d ? 'receivedBy' THEN NULLIF(d->>'receivedBy', '') ELSE receivedby END,
        gatepass              = CASE WHEN d ? 'gatePass' THEN d->'gatePass' ELSE gatepass END,
        notes                 = CASE WHEN d ? 'notes' THEN NULLIF(d->>'notes', '') ELSE notes END,
        updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
     WHERE genericcarsaleid = p_id;

    IF jsonb_typeof(d->'instalments') = 'array' THEN
        DELETE FROM genericcarinstalments WHERE genericcarsaleid = p_id;
        FOR i IN SELECT * FROM jsonb_array_elements(d->'instalments') LOOP
            INSERT INTO genericcarinstalments (farmid, genericcarsaleid, dueno, duedate, amount)
            VALUES (p_farmid, p_id, (i->>'dueNo')::int, (i->>'dueDate')::date, round((i->>'amount')::numeric, 2));
        END LOOP;
    END IF;

    -- The car's stage follows: handed over = Delivered; else fully paid = Sold (pending DVLA).
    UPDATE genericcarvehicles g SET status = CASE
            WHEN (SELECT x.delivereddate FROM genericcarsales x WHERE x.genericcarsaleid = p_id) IS NOT NULL THEN 'Delivered'
            WHEN COALESCE((SELECT s.amountpaid FROM genericsales s WHERE s.genericsaleid = cs.genericsaleid), 0) >= cs.saletotal
                 THEN 'SoldPendingDvla'
            ELSE g.status END,
           updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
     WHERE g.genericcarvehicleid = cs.genericcarvehicleid;
END;
$fn$;

-- Call after a payment on the car's sale: moves a Reserved car to Sold once paid in full.
DROP FUNCTION IF EXISTS spgenericcar_sale_refresh(TEXT, INT, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_sale_refresh(p_farmid TEXT, p_id INT, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericcarvehicles g SET status = 'SoldPendingDvla', updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
      FROM genericcarsales cs JOIN genericsales s ON s.genericsaleid = cs.genericsaleid
     WHERE cs.genericcarsaleid = p_id AND cs.farmid = p_farmid AND cs.status = 'Active'
       AND g.genericcarvehicleid = cs.genericcarvehicleid AND g.status = 'Reserved'
       AND COALESCE(s.amountpaid, 0) >= cs.saletotal;
END;
$fn$;

-- Void the car side of a sale. The Generic sale must be reversed / refunded first (on the
-- Sales page), so the money is never undone here. The car goes back to Available.
DROP FUNCTION IF EXISTS spgenericcar_sale_void(TEXT, INT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_sale_void(p_farmid TEXT, p_id INT, p_reason TEXT, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
DECLARE
    cs genericcarsales%ROWTYPE;
BEGIN
    SELECT * INTO cs FROM genericcarsales WHERE genericcarsaleid = p_id AND farmid = p_farmid AND status = 'Active' FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Car sale % was not found.', p_id; END IF;
    IF EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = cs.genericsaleid AND s.farmid = p_farmid
                  AND s.status NOT IN ('Cancelled', 'Refunded') AND NOT COALESCE(s.isdeleted, FALSE)) THEN
        RAISE EXCEPTION 'Reverse or refund sale % on the Sales page first, then void the car sale.', cs.genericsaleid;
    END IF;
    UPDATE genericcarsales SET status = 'Void', voidreason = NULLIF(p_reason, ''), updatedby = p_by,
           updatedat = now() AT TIME ZONE 'utc'
     WHERE genericcarsaleid = p_id;
    UPDATE genericcarvehicles SET status = 'Available', updatedby = p_by, updatedat = now() AT TIME ZONE 'utc'
     WHERE genericcarvehicleid = cs.genericcarvehicleid;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 7. Cheques (a cheque is held here until it clears; the page then records the payment)
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericcar_cheque_add(TEXT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_cheque_add(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT
LANGUAGE plpgsql AS $fn$
DECLARE
    d JSONB := COALESCE(p_data, '{}'::jsonb);
    v_id INT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.genericcarsaleid = (d->>'genericCarSaleId')::int
                      AND cs.farmid = p_farmid AND cs.status = 'Active') THEN
        RAISE EXCEPTION 'Car sale was not found.';
    END IF;
    IF NULLIF(btrim(COALESCE(d->>'chequeNo', '')), '') IS NULL THEN RAISE EXCEPTION 'Enter the cheque number.'; END IF;
    INSERT INTO genericcarcheques (farmid, genericcarsaleid, chequeno, bankname, chequedate, amount, notes, createdby)
    VALUES (p_farmid, (d->>'genericCarSaleId')::int, btrim(d->>'chequeNo'), NULLIF(d->>'bankName', ''),
            COALESCE(NULLIF(d->>'chequeDate', '')::date, CURRENT_DATE), round((d->>'amount')::numeric, 2),
            NULLIF(d->>'notes', ''), p_by)
    RETURNING genericcarchequeid INTO v_id;
    RETURN v_id;
END;
$fn$;

DROP FUNCTION IF EXISTS spgenericcar_cheque_set(TEXT, INT, TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_cheque_set(p_farmid TEXT, p_id INT, p_status TEXT, p_paymentref TEXT, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
BEGIN
    IF p_status NOT IN ('Cleared', 'Bounced') THEN RAISE EXCEPTION 'A cheque can only be marked Cleared or Bounced.'; END IF;
    UPDATE genericcarcheques SET status = p_status, paymentref = NULLIF(p_paymentref, ''), statusdate = CURRENT_DATE
     WHERE genericcarchequeid = p_id AND farmid = p_farmid AND status = 'Pending';
    IF NOT FOUND THEN RAISE EXCEPTION 'Cheque % was not found or is no longer pending.', p_id; END IF;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 8. DVLA checklist and documents
-- ---------------------------------------------------------------------------
-- Replaces the car's checklist with p_steps: [{ step, isDone, doneDate, reference, notes }].
DROP FUNCTION IF EXISTS spgenericcar_dvla_save(TEXT, INT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_dvla_save(p_farmid TEXT, p_vehicleid INT, p_steps JSONB, p_by TEXT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
DECLARE
    s JSONB;
    v_n INT := 0;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.genericcarvehicleid = p_vehicleid AND g.farmid = p_farmid AND NOT g.isdeleted) THEN
        RAISE EXCEPTION 'Vehicle % was not found.', p_vehicleid;
    END IF;
    DELETE FROM genericcardvlasteps WHERE farmid = p_farmid AND genericcarvehicleid = p_vehicleid;
    FOR s IN SELECT * FROM jsonb_array_elements(COALESCE(p_steps, '[]'::jsonb)) LOOP
        CONTINUE WHEN NULLIF(btrim(COALESCE(s->>'step', '')), '') IS NULL;
        v_n := v_n + 1;
        INSERT INTO genericcardvlasteps (farmid, genericcarvehicleid, stepno, step, isdone, donedate, reference, notes)
        VALUES (p_farmid, p_vehicleid, v_n, btrim(s->>'step'), COALESCE((s->>'isDone')::boolean, FALSE),
                CASE WHEN COALESCE((s->>'isDone')::boolean, FALSE)
                     THEN COALESCE(NULLIF(s->>'doneDate', '')::date, CURRENT_DATE) END,
                NULLIF(s->>'reference', ''), NULLIF(s->>'notes', ''));
    END LOOP;
END;
$fn$;

DROP FUNCTION IF EXISTS spgenericcar_document_add(TEXT, INT, JSONB, TEXT);
CREATE OR REPLACE FUNCTION spgenericcar_document_add(p_farmid TEXT, p_vehicleid INT, p_data JSONB, p_by TEXT)
RETURNS INT
LANGUAGE plpgsql AS $fn$
DECLARE
    v_id INT;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.genericcarvehicleid = p_vehicleid AND g.farmid = p_farmid AND NOT g.isdeleted) THEN
        RAISE EXCEPTION 'Vehicle % was not found.', p_vehicleid;
    END IF;
    IF NULLIF(p_data->>'fileUrl', '') IS NULL THEN RAISE EXCEPTION 'Upload the file first.'; END IF;
    INSERT INTO genericcardocuments (farmid, genericcarvehicleid, doctype, title, fileurl, createdby)
    VALUES (p_farmid, p_vehicleid, COALESCE(NULLIF(p_data->>'docType', ''), 'Other'), NULLIF(p_data->>'title', ''),
            p_data->>'fileUrl', p_by)
    RETURNING genericcardocumentid INTO v_id;
    RETURN v_id;
END;
$fn$;

DROP FUNCTION IF EXISTS spgenericcar_document_delete(TEXT, INT);
CREATE OR REPLACE FUNCTION spgenericcar_document_delete(p_farmid TEXT, p_id INT)
RETURNS VOID
LANGUAGE plpgsql AS $fn$
BEGIN
    UPDATE genericcardocuments SET isdeleted = TRUE WHERE genericcardocumentid = p_id AND farmid = p_farmid AND NOT isdeleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'Document % was not found.', p_id; END IF;
END;
$fn$;

-- ---------------------------------------------------------------------------
-- 9. Report: cars sold in a period (price, cost, profit) and the stock on hand
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS spgenericcar_report(TEXT, DATE, DATE, BOOLEAN);
CREATE OR REPLACE FUNCTION spgenericcar_report(p_farmid TEXT, p_from DATE, p_to DATE, p_seecost BOOLEAN)
RETURNS JSONB
LANGUAGE sql STABLE AS $fn$
    SELECT jsonb_build_object(
        'from', p_from, 'to', p_to,
        'sold', COALESCE((
            SELECT jsonb_agg(fngenericcar_vehiclejson(p_farmid, cs.genericcarvehicleid, p_seecost) ORDER BY cs.saledate, cs.genericcarsaleid)
              FROM genericcarsales cs
              JOIN genericcarvehicles g ON g.genericcarvehicleid = cs.genericcarvehicleid AND NOT g.isdeleted
             WHERE cs.farmid = p_farmid AND cs.status = 'Active' AND cs.saledate BETWEEN p_from AND p_to), '[]'::jsonb),
        'stock', COALESCE((
            SELECT jsonb_agg(fngenericcar_vehiclejson(p_farmid, g.genericcarvehicleid, p_seecost) ORDER BY g.createdat)
              FROM genericcarvehicles g
             WHERE g.farmid = p_farmid AND NOT g.isdeleted
               AND g.status IN ('InTransit', 'AtPort', 'Clearing', 'InPrep', 'Available')), '[]'::jsonb),
        'open', COALESCE((
            SELECT jsonb_agg(fngenericcar_vehiclejson(p_farmid, g.genericcarvehicleid, p_seecost) ORDER BY g.createdat)
              FROM genericcarvehicles g
             WHERE g.farmid = p_farmid AND NOT g.isdeleted
               AND g.status IN ('Reserved', 'SoldPendingDvla', 'Delivered')
               AND EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.genericcarvehicleid = g.genericcarvehicleid AND cs.status = 'Active')),
            '[]'::jsonb));
$fn$;
