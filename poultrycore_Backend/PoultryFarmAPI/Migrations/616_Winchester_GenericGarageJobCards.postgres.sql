-- =============================================================================
-- 616_Winchester_GenericGarageJobCards.postgres.sql
--
-- Generic "Auto repair garage" (industry template AutoRepair): the job card
-- workshop for cars AND motorbikes. Built beside the basic Auto repair pages
-- (562/569/570, another developer's); nothing of theirs is changed.
--
-- The job card is the core. It moves through these stages, and every move is
-- stored with who made it and when (genericgaragejobhistory):
--
--   CheckedIn -> Diagnosing -> AwaitingApproval -> InRepair <-> WaitingParts
--             -> QualityCheck -> Ready -> Delivered            (or Cancelled)
--
--   genericgaragesettings   one row per company: job number prefix, labour rate,
--                           approval rule, deposit %, credit rule, tax, warranty,
--                           next-service reminder.
--   genericgaragevehicles   the vehicle register (Car / Motorbike, plate, VIN...),
--                           one owner (Generic customer) may have many vehicles.
--   genericgaragejobs       the job card: intake (mileage, fuel, complaint,
--                           condition, items left), diagnosis, approval, bill,
--                           delivery, warranty, comeback link, next service.
--   genericgaragejoblines   Labour (fixed price or hours x rate, a Generic service
--                           = service package), Part (a Generic product), OwnerPart
--                           (brought by the customer: no charge, no stock) and
--                           Outside (sprayer, vulcanizer...: cost + price).
--   genericgaragejobhistory every status change and key event.
--   genericgaragejobpayments deposits and payments taken on the job.
--
-- Money and stock go through the normal Generic records, so the books stay one:
--   * a deposit before the bill = a Generic customer payment with no invoice
--     (the customer's credit); it is applied to the bill when the job is billed.
--   * the bill = one Generic sale (CustomerSale, channel "Garage"), approved in
--     the same transaction: stock leaves for the parts then, P&L, customer balance.
--   * payments after the bill = Generic customer payments on that sale.
--   * outside work = a Generic expense owed to the outside shop, posted with the bill.
-- Parts are RESERVED on an open job (shown, and checked when added) and leave
-- stock only when the job is billed; removing a part or cancelling a job before
-- the bill just releases it, so no stock is ever moved back.
--
-- Safe to run more than once. Every object name starts with genericgarage /
-- spgenericgarage / fngenericgarage.
-- =============================================================================

CREATE TABLE IF NOT EXISTS genericgaragesettings (
    farmid           TEXT PRIMARY KEY,
    jobprefix        TEXT NOT NULL DEFAULT 'JC',
    vehicletypes     JSONB NOT NULL DEFAULT '["Car","Motorbike"]'::jsonb,
    labourrate       NUMERIC(14,2) NOT NULL DEFAULT 0,
    requireapproval  BOOLEAN NOT NULL DEFAULT TRUE,
    depositpct       NUMERIC(5,2) NOT NULL DEFAULT 0,
    allowcredit      BOOLEAN NOT NULL DEFAULT FALSE,
    taxpct           NUMERIC(5,2) NOT NULL DEFAULT 0,
    taxonlabour      BOOLEAN NOT NULL DEFAULT TRUE,
    taxonparts       BOOLEAN NOT NULL DEFAULT TRUE,
    warrantydays     INT NOT NULL DEFAULT 30,
    warrantykm       INT,
    servicedays      INT,
    servicekm        INT,
    invoicenote      TEXT,
    updatedby        TEXT,
    updatedat        TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericgaragesettings_prefix CHECK (length(btrim(jobprefix)) BETWEEN 1 AND 8),
    CONSTRAINT ck_genericgaragesettings_rate   CHECK (labourrate >= 0),
    CONSTRAINT ck_genericgaragesettings_dep    CHECK (depositpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericgaragesettings_tax    CHECK (taxpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericgaragesettings_wdays  CHECK (warrantydays BETWEEN 0 AND 3650),
    CONSTRAINT ck_genericgaragesettings_wkm    CHECK (warrantykm IS NULL OR warrantykm > 0),
    CONSTRAINT ck_genericgaragesettings_sdays  CHECK (servicedays IS NULL OR servicedays BETWEEN 1 AND 3650),
    CONSTRAINT ck_genericgaragesettings_skm    CHECK (servicekm IS NULL OR servicekm > 0)
);

CREATE TABLE IF NOT EXISTS genericgaragevehicles (
    genericgaragevehicleid SERIAL PRIMARY KEY,
    farmid             TEXT NOT NULL,
    genericcustomerid  INT,
    vehicletype        TEXT NOT NULL DEFAULT 'Car',
    platenumber        TEXT NOT NULL,
    make               TEXT,
    model              TEXT,
    year               INT,
    vin                TEXT,
    colour             TEXT,
    fueltype           TEXT,
    lastmileage        INT,
    notes              TEXT,
    isdeleted          BOOLEAN NOT NULL DEFAULT FALSE,
    createdby          TEXT,
    createdat          TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedat          TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericgaragevehicles_type CHECK (vehicletype IN ('Car', 'Motorbike')),
    CONSTRAINT ck_genericgaragevehicles_year CHECK (year IS NULL OR year BETWEEN 1900 AND 2100),
    CONSTRAINT ck_genericgaragevehicles_km   CHECK (lastmileage IS NULL OR lastmileage >= 0)
);
-- One live vehicle per plate per company; spaces and dashes do not count (GR 1234-20 = GR-1234-20).
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericgaragevehicles_plate
    ON genericgaragevehicles (farmid, upper(regexp_replace(platenumber, '[\s-]', '', 'g')))
    WHERE NOT isdeleted;
CREATE INDEX IF NOT EXISTS ix_genericgaragevehicles_customer ON genericgaragevehicles (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericgaragejobs (
    genericgaragejobid     SERIAL PRIMARY KEY,
    farmid                 TEXT NOT NULL,
    jobseq                 INT NOT NULL,
    jobnumber              TEXT NOT NULL,
    genericgaragevehicleid INT NOT NULL REFERENCES genericgaragevehicles (genericgaragevehicleid),
    genericcustomerid      INT NOT NULL,
    status                 TEXT NOT NULL DEFAULT 'CheckedIn',
    checkindate            DATE NOT NULL,
    promiseddate           DATE,
    mileagein              INT,
    fuellevel              TEXT,
    complaint              TEXT NOT NULL,
    conditionnotes         TEXT,
    itemsleft              TEXT,
    diagnosis              TEXT,
    leadstaffid            INT,
    partsdiscount          NUMERIC(14,2) NOT NULL DEFAULT 0,
    labourdiscount         NUMERIC(14,2) NOT NULL DEFAULT 0,
    comebackofjobid        INT REFERENCES genericgaragejobs (genericgaragejobid),
    iswarranty             BOOLEAN NOT NULL DEFAULT FALSE,
    approvedtotal          NUMERIC(14,2),
    approvedat             TIMESTAMP,
    approvedby             TEXT,
    approvalnote           TEXT,
    genericsaleid          INT,
    taxamount              NUMERIC(14,2),
    billedtotal            NUMERIC(14,2),
    creditapplied          NUMERIC(14,2) NOT NULL DEFAULT 0,
    billedat               TIMESTAMP,
    billeddate             DATE,
    billedby               TEXT,
    delivereddate          DATE,
    deliveredby            TEXT,
    mileageout             INT,
    oncredit               BOOLEAN NOT NULL DEFAULT FALSE,
    warrantyuntil          DATE,
    warrantykm             INT,
    nextservicedate        DATE,
    nextservicemileage     INT,
    cancelreason           TEXT,
    statuschangedat        TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby              TEXT,
    createdat              TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedat              TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericgaragejobs_status CHECK (status IN ('CheckedIn', 'Diagnosing', 'AwaitingApproval', 'InRepair',
        'WaitingParts', 'QualityCheck', 'Ready', 'Delivered', 'Cancelled')),
    CONSTRAINT ck_genericgaragejobs_disc CHECK (partsdiscount >= 0 AND labourdiscount >= 0),
    CONSTRAINT ck_genericgaragejobs_km   CHECK ((mileagein IS NULL OR mileagein >= 0) AND (mileageout IS NULL OR mileageout >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericgaragejobs_number ON genericgaragejobs (farmid, jobseq);
CREATE INDEX IF NOT EXISTS ix_genericgaragejobs_vehicle ON genericgaragejobs (farmid, genericgaragevehicleid);
CREATE INDEX IF NOT EXISTS ix_genericgaragejobs_status  ON genericgaragejobs (farmid, status);

CREATE TABLE IF NOT EXISTS genericgaragejoblines (
    genericgaragejoblineid SERIAL PRIMARY KEY,
    genericgaragejobid     INT NOT NULL REFERENCES genericgaragejobs (genericgaragejobid) ON DELETE CASCADE,
    farmid                 TEXT NOT NULL,
    linetype               TEXT NOT NULL,
    description            TEXT NOT NULL,
    genericproductid       INT,
    genericserviceid       INT,
    genericsupplierid      INT,
    quantity               NUMERIC(14,3) NOT NULL DEFAULT 1,
    unitprice              NUMERIC(14,2) NOT NULL DEFAULT 0,
    unitcost               NUMERIC(14,2) NOT NULL DEFAULT 0,
    staffid                INT,
    done                   BOOLEAN NOT NULL DEFAULT FALSE,
    isextra                BOOLEAN NOT NULL DEFAULT FALSE,
    approved               BOOLEAN NOT NULL DEFAULT TRUE,
    genericexpenseid       INT,
    createdby              TEXT,
    createdat              TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericgaragejoblines_type  CHECK (linetype IN ('Labour', 'Part', 'OwnerPart', 'Outside')),
    CONSTRAINT ck_genericgaragejoblines_qty   CHECK (quantity > 0),
    CONSTRAINT ck_genericgaragejoblines_money CHECK (unitprice >= 0 AND unitcost >= 0),
    CONSTRAINT ck_genericgaragejoblines_part  CHECK (linetype <> 'Part' OR genericproductid IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS ix_genericgaragejoblines_job     ON genericgaragejoblines (genericgaragejobid);
CREATE INDEX IF NOT EXISTS ix_genericgaragejoblines_product ON genericgaragejoblines (farmid, genericproductid);

CREATE TABLE IF NOT EXISTS genericgaragejobhistory (
    genericgaragejobhistoryid SERIAL PRIMARY KEY,
    genericgaragejobid        INT NOT NULL REFERENCES genericgaragejobs (genericgaragejobid) ON DELETE CASCADE,
    farmid                    TEXT NOT NULL,
    fromstatus                TEXT,
    tostatus                  TEXT,
    note                      TEXT,
    changedby                 TEXT,
    changedat                 TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericgaragejobhistory_job ON genericgaragejobhistory (genericgaragejobid);

CREATE TABLE IF NOT EXISTS genericgaragejobpayments (
    genericgaragejobpaymentid SERIAL PRIMARY KEY,
    genericgaragejobid        INT NOT NULL REFERENCES genericgaragejobs (genericgaragejobid),
    farmid                    TEXT NOT NULL,
    paymentid                 INT NOT NULL,
    kind                      TEXT NOT NULL,
    amount                    NUMERIC(14,2) NOT NULL,
    paymentmethod             TEXT,
    paymentdate               DATE NOT NULL,
    reference                 TEXT,
    createdby                 TEXT,
    createdat                 TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericgaragejobpayments_kind CHECK (kind IN ('Deposit', 'Payment')),
    CONSTRAINT ck_genericgaragejobpayments_amt  CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS ix_genericgaragejobpayments_job ON genericgaragejobpayments (genericgaragejobid);

-- ---------------------------------------------------------------------------
-- Small helpers
-- ---------------------------------------------------------------------------

-- The settings row as a record, with defaults when the company has none yet.
CREATE OR REPLACE FUNCTION fngenericgarage_settings(p_farmid TEXT)
RETURNS genericgaragesettings LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT s FROM genericgaragesettings s WHERE s.farmid = p_farmid),
        ROW(p_farmid, 'JC', '["Car","Motorbike"]'::jsonb, 0, TRUE, 0, FALSE, 0, TRUE, TRUE, 30, NULL, NULL, NULL,
            NULL, NULL, (now() at time zone 'utc'))::genericgaragesettings);
$$;

-- Where a job may go next from its current stage (Delivered is reached through
-- spgenericgarage_job_deliver, never a plain move).
CREATE OR REPLACE FUNCTION fngenericgarage_nextstatuses(p_status TEXT, p_requireapproval BOOLEAN, p_billed BOOLEAN)
RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_status
        WHEN 'CheckedIn'        THEN CASE WHEN p_requireapproval THEN ARRAY['Diagnosing','AwaitingApproval','Cancelled']
                                          ELSE ARRAY['Diagnosing','AwaitingApproval','InRepair','Cancelled'] END
        WHEN 'Diagnosing'       THEN CASE WHEN p_requireapproval THEN ARRAY['AwaitingApproval','Cancelled']
                                          ELSE ARRAY['AwaitingApproval','InRepair','Cancelled'] END
        WHEN 'AwaitingApproval' THEN ARRAY['InRepair','Diagnosing','Cancelled']
        WHEN 'InRepair'         THEN ARRAY['WaitingParts','QualityCheck','Cancelled']
        WHEN 'WaitingParts'     THEN ARRAY['InRepair','Cancelled']
        WHEN 'QualityCheck'     THEN ARRAY['Ready','InRepair','Cancelled']
        WHEN 'Ready'            THEN CASE WHEN p_billed THEN ARRAY['Delivered']
                                          ELSE ARRAY['InRepair','Delivered','Cancelled'] END
        ELSE ARRAY[]::TEXT[]
    END;
$$;

-- Quantity of a product held by open, unbilled jobs (optionally leaving one line out).
CREATE OR REPLACE FUNCTION fngenericgarage_reserved(p_farmid TEXT, p_productid INT, p_exceptlineid INT DEFAULT NULL)
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(l.quantity), 0)
    FROM   genericgaragejoblines l
    JOIN   genericgaragejobs j ON j.genericgaragejobid = l.genericgaragejobid
    WHERE  l.farmid = p_farmid AND l.linetype = 'Part' AND l.genericproductid = p_productid
      AND  j.status NOT IN ('Delivered', 'Cancelled') AND j.billedat IS NULL
      AND  (p_exceptlineid IS NULL OR l.genericgaragejoblineid <> p_exceptlineid);
$$;

-- The job's money: parts, labour (incl. outside work), discounts, tax, total, cost.
-- Before the bill the tax follows the settings; after it, the stored figure.
CREATE OR REPLACE FUNCTION fngenericgarage_jobtotals(p_farmid TEXT, p_jobid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
    j  genericgaragejobs;
    s  genericgaragesettings := fngenericgarage_settings(p_farmid);
    v_parts NUMERIC; v_labour NUMERIC; v_pending NUMERIC; v_cost NUMERIC; v_outcost NUMERIC;
    v_pd NUMERIC; v_ld NUMERIC; v_tax NUMERIC; v_deposits NUMERIC; v_paid NUMERIC; v_balance NUMERIC; v_total NUMERIC;
BEGIN
    SELECT * INTO j FROM genericgaragejobs WHERE genericgaragejobid = p_jobid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT COALESCE(SUM(quantity * unitprice) FILTER (WHERE linetype = 'Part'), 0),
           COALESCE(SUM(quantity * unitprice) FILTER (WHERE linetype IN ('Labour', 'Outside')), 0),
           COALESCE(SUM(quantity * unitprice) FILTER (WHERE NOT approved), 0),
           COALESCE(SUM(quantity * unitcost)  FILTER (WHERE linetype = 'Part'), 0),
           COALESCE(SUM(quantity * unitcost)  FILTER (WHERE linetype = 'Outside'), 0)
    INTO   v_parts, v_labour, v_pending, v_cost, v_outcost
    FROM   genericgaragejoblines WHERE genericgaragejobid = p_jobid;
    v_parts := round(v_parts, 2); v_labour := round(v_labour, 2);
    v_pd := LEAST(j.partsdiscount, v_parts);
    v_ld := LEAST(j.labourdiscount, v_labour);
    IF j.billedat IS NOT NULL THEN
        v_tax := COALESCE(j.taxamount, 0);
    ELSE
        v_tax := round(((CASE WHEN s.taxonparts THEN v_parts - v_pd ELSE 0 END)
                      + (CASE WHEN s.taxonlabour THEN v_labour - v_ld ELSE 0 END)) * s.taxpct / 100, 2);
    END IF;
    v_total := v_parts - v_pd + v_labour - v_ld + v_tax;
    SELECT COALESCE(SUM(amount) FILTER (WHERE kind = 'Deposit'), 0), COALESCE(SUM(amount), 0)
    INTO   v_deposits, v_paid FROM genericgaragejobpayments WHERE genericgaragejobid = p_jobid;
    IF j.genericsaleid IS NOT NULL THEN
        SELECT s2.balance INTO v_balance FROM genericsales s2 WHERE s2.genericsaleid = j.genericsaleid AND s2.farmid = p_farmid;
        v_balance := COALESCE(v_balance, 0);
    ELSIF j.billedat IS NOT NULL THEN
        v_balance := 0;
    ELSE
        v_balance := GREATEST(v_total - v_paid, 0);
    END IF;
    RETURN jsonb_build_object(
        'parts', v_parts, 'labour', v_labour, 'partsDiscount', v_pd, 'labourDiscount', v_ld,
        'tax', v_tax, 'taxPct', s.taxpct, 'total', v_total, 'pendingExtras', round(v_pending, 2),
        'partsCost', round(v_cost, 2), 'outsideCost', round(v_outcost, 2),
        'deposits', v_deposits, 'paid', v_paid, 'balance', v_balance,
        'suggestedDeposit', round(v_total * s.depositpct / 100, 2));
END;
$$;

CREATE OR REPLACE FUNCTION fngenericgarage_log(p_farmid TEXT, p_jobid INT, p_from TEXT, p_to TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericgaragejobhistory (genericgaragejobid, farmid, fromstatus, tostatus, note, changedby)
    VALUES (p_jobid, p_farmid, p_from, p_to, NULLIF(btrim(p_note), ''), p_by);
$$;

-- The job row locked for a change; refuses another company's job.
CREATE OR REPLACE FUNCTION fngenericgarage_lockjob(p_farmid TEXT, p_jobid INT)
RETURNS genericgaragejobs LANGUAGE plpgsql AS $$
DECLARE j genericgaragejobs;
BEGIN
    SELECT * INTO j FROM genericgaragejobs WHERE genericgaragejobid = p_jobid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Job card not found.'; END IF;
    RETURN j;
END;
$$;

-- ---------------------------------------------------------------------------
-- Settings and setup
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION spgenericgarage_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved',          EXISTS (SELECT 1 FROM genericgaragesettings x WHERE x.farmid = p_farmid),
        'jobPrefix',      s.jobprefix,
        'vehicleTypes',   s.vehicletypes,
        'labourRate',     s.labourrate,
        'requireApproval', s.requireapproval,
        'depositPct',     s.depositpct,
        'allowCredit',    s.allowcredit,
        'taxPct',         s.taxpct,
        'taxOnLabour',    s.taxonlabour,
        'taxOnParts',     s.taxonparts,
        'warrantyDays',   s.warrantydays,
        'warrantyKm',     s.warrantykm,
        'serviceDays',    s.servicedays,
        'serviceKm',      s.servicekm,
        'invoiceNote',    s.invoicenote)
    FROM fngenericgarage_settings(p_farmid) s;
$$;

CREATE OR REPLACE FUNCTION spgenericgarage_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_types JSONB := COALESCE(p_data->'vehicleTypes', '["Car","Motorbike"]'::jsonb);
BEGIN
    IF jsonb_typeof(v_types) <> 'array' OR jsonb_array_length(v_types) = 0
       OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_types) t WHERE t NOT IN ('Car', 'Motorbike')) THEN
        RAISE EXCEPTION 'Choose Car, Motorbike or both.';
    END IF;
    INSERT INTO genericgaragesettings AS s (farmid, jobprefix, vehicletypes, labourrate, requireapproval, depositpct,
        allowcredit, taxpct, taxonlabour, taxonparts, warrantydays, warrantykm, servicedays, servicekm, invoicenote,
        updatedby, updatedat)
    VALUES (p_farmid,
        upper(COALESCE(NULLIF(btrim(p_data->>'jobPrefix'), ''), 'JC')),
        v_types,
        COALESCE((p_data->>'labourRate')::numeric, 0),
        COALESCE((p_data->>'requireApproval')::boolean, TRUE),
        COALESCE((p_data->>'depositPct')::numeric, 0),
        COALESCE((p_data->>'allowCredit')::boolean, FALSE),
        COALESCE((p_data->>'taxPct')::numeric, 0),
        COALESCE((p_data->>'taxOnLabour')::boolean, TRUE),
        COALESCE((p_data->>'taxOnParts')::boolean, TRUE),
        COALESCE((p_data->>'warrantyDays')::int, 30),
        NULLIF(p_data->>'warrantyKm', '')::int,
        NULLIF(p_data->>'serviceDays', '')::int,
        NULLIF(p_data->>'serviceKm', '')::int,
        NULLIF(btrim(p_data->>'invoiceNote'), ''),
        p_by, (now() at time zone 'utc'))
    ON CONFLICT (farmid) DO UPDATE SET
        jobprefix = EXCLUDED.jobprefix, vehicletypes = EXCLUDED.vehicletypes, labourrate = EXCLUDED.labourrate,
        requireapproval = EXCLUDED.requireapproval, depositpct = EXCLUDED.depositpct, allowcredit = EXCLUDED.allowcredit,
        taxpct = EXCLUDED.taxpct, taxonlabour = EXCLUDED.taxonlabour, taxonparts = EXCLUDED.taxonparts,
        warrantydays = EXCLUDED.warrantydays, warrantykm = EXCLUDED.warrantykm, servicedays = EXCLUDED.servicedays,
        servicekm = EXCLUDED.servicekm, invoicenote = EXCLUDED.invoicenote,
        updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
END;
$$;

-- The Generic records the bill needs, created once when missing:
--   service "Workmanship" (labour lines with no package), service "Outside work",
--   expense category "Garage outside work".
CREATE OR REPLACE FUNCTION spgenericgarage_setup(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_work INT; v_out INT; v_cat INT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericgarage_setup:' || p_farmid));
    SELECT genericserviceid INTO v_work FROM genericservices
     WHERE farmid = p_farmid AND NOT isdeleted AND lower(servicename) = 'workmanship' ORDER BY genericserviceid LIMIT 1;
    IF v_work IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit)
        VALUES (p_farmid, 'Workmanship', 0, TRUE, FALSE, 'Garage labour (added by the garage job cards)', 'Per Job')
        RETURNING genericserviceid INTO v_work;
    END IF;
    SELECT genericserviceid INTO v_out FROM genericservices
     WHERE farmid = p_farmid AND NOT isdeleted AND lower(servicename) = 'outside work' ORDER BY genericserviceid LIMIT 1;
    IF v_out IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit)
        VALUES (p_farmid, 'Outside work', 0, TRUE, FALSE, 'Work sent to another shop (added by the garage job cards)', 'Per Job')
        RETURNING genericserviceid INTO v_out;
    END IF;
    SELECT genericexpensecategoryid INTO v_cat FROM genericexpensecategories
     WHERE farmid = p_farmid AND NOT isdeleted AND lower(name) = 'garage outside work' ORDER BY genericexpensecategoryid LIMIT 1;
    IF v_cat IS NULL THEN
        INSERT INTO genericexpensecategories (farmid, name, description, isactive, isdeleted)
        VALUES (p_farmid, 'Garage outside work', 'Sprayer, vulcanizer, auto electrician... paid for a job', TRUE, FALSE)
        RETURNING genericexpensecategoryid INTO v_cat;
    END IF;
    RETURN jsonb_build_object('workmanshipServiceId', v_work, 'outsideServiceId', v_out, 'outsideCategoryId', v_cat);
END;
$$;

-- ---------------------------------------------------------------------------
-- Vehicles
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fngenericgarage_vehiclejson(v genericgaragevehicles)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'vehicleId', v.genericgaragevehicleid, 'vehicleType', v.vehicletype, 'plateNumber', v.platenumber,
        'make', v.make, 'model', v.model, 'year', v.year, 'vin', v.vin, 'colour', v.colour, 'fuelType', v.fueltype,
        'lastMileage', v.lastmileage, 'notes', v.notes, 'customerId', v.genericcustomerid,
        'customerName', c.customername, 'customerPhone', c.phonenumber,
        'jobCount', (SELECT count(*) FROM genericgaragejobs j WHERE j.genericgaragevehicleid = v.genericgaragevehicleid AND j.status <> 'Cancelled'),
        'lastVisit', (SELECT max(j.checkindate) FROM genericgaragejobs j WHERE j.genericgaragevehicleid = v.genericgaragevehicleid AND j.status <> 'Cancelled'),
        'openJobId', (SELECT j.genericgaragejobid FROM genericgaragejobs j WHERE j.genericgaragevehicleid = v.genericgaragevehicleid
                       AND j.status NOT IN ('Delivered', 'Cancelled') LIMIT 1))
    FROM (SELECT 1) x
    LEFT JOIN genericcustomers c ON c.genericcustomerid = v.genericcustomerid AND c.farmid = v.farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericgarage_vehicle_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericgarage_vehiclejson(v) ORDER BY v.platenumber), '[]'::jsonb)
    FROM   genericgaragevehicles v WHERE v.farmid = p_farmid AND NOT v.isdeleted;
$$;

-- One vehicle with its full service history (every job, newest first).
CREATE OR REPLACE FUNCTION spgenericgarage_vehicle_get(p_farmid TEXT, p_vehicleid INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericgarage_vehiclejson(v) || jsonb_build_object('history', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
                 'jobId', j.genericgaragejobid, 'jobNumber', j.jobnumber, 'status', j.status,
                 'checkinDate', j.checkindate, 'deliveredDate', j.delivereddate, 'mileageIn', j.mileagein,
                 'complaint', j.complaint, 'diagnosis', j.diagnosis, 'isWarranty', j.iswarranty,
                 'comebackOfJobNumber', (SELECT o.jobnumber FROM genericgaragejobs o WHERE o.genericgaragejobid = j.comebackofjobid),
                 'total', (fngenericgarage_jobtotals(p_farmid, j.genericgaragejobid)->>'total')::numeric,
                 'work', (SELECT string_agg(l.description || CASE WHEN l.linetype IN ('Part', 'OwnerPart') AND l.quantity <> 1
                                  THEN ' x' || trim(to_char(l.quantity, 'FM999999990.###')) ELSE '' END, ', ' ORDER BY l.genericgaragejoblineid)
                          FROM genericgaragejoblines l WHERE l.genericgaragejobid = j.genericgaragejobid))
               ORDER BY j.checkindate DESC, j.genericgaragejobid DESC)
        FROM genericgaragejobs j WHERE j.genericgaragevehicleid = v.genericgaragevehicleid AND j.farmid = p_farmid), '[]'::jsonb))
    FROM genericgaragevehicles v
    WHERE v.genericgaragevehicleid = p_vehicleid AND v.farmid = p_farmid AND NOT v.isdeleted;
$$;

-- Add (no vehicleId) or edit a vehicle. Returns its id.
CREATE OR REPLACE FUNCTION spgenericgarage_vehicle_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id    INT := NULLIF(p_data->>'vehicleId', '')::int;
    v_plate TEXT := upper(btrim(regexp_replace(COALESCE(p_data->>'plateNumber', ''), '\s+', ' ', 'g')));
    v_type  TEXT := COALESCE(NULLIF(p_data->>'vehicleType', ''), 'Car');
    v_cust  INT := NULLIF(p_data->>'customerId', '')::int;
    v_other INT;
BEGIN
    IF v_plate = '' THEN RAISE EXCEPTION 'Enter the plate (registration) number.'; END IF;
    IF v_type NOT IN ('Car', 'Motorbike') THEN RAISE EXCEPTION 'Vehicle type must be Car or Motorbike.'; END IF;
    IF v_cust IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcustomers c WHERE c.genericcustomerid = v_cust AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'That owner is not one of this company''s customers.';
    END IF;
    SELECT genericgaragevehicleid INTO v_other FROM genericgaragevehicles
     WHERE farmid = p_farmid AND NOT isdeleted
       AND upper(regexp_replace(platenumber, '[\s-]', '', 'g')) = regexp_replace(v_plate, '[\s-]', '', 'g')
       AND (v_id IS NULL OR genericgaragevehicleid <> v_id);
    IF v_other IS NOT NULL THEN RAISE EXCEPTION 'A vehicle with plate % is already registered.', v_plate; END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericgaragevehicles (farmid, genericcustomerid, vehicletype, platenumber, make, model, year, vin,
            colour, fueltype, lastmileage, notes, createdby)
        VALUES (p_farmid, v_cust, v_type, v_plate, NULLIF(btrim(p_data->>'make'), ''), NULLIF(btrim(p_data->>'model'), ''),
            NULLIF(p_data->>'year', '')::int, NULLIF(upper(btrim(p_data->>'vin')), ''), NULLIF(btrim(p_data->>'colour'), ''),
            NULLIF(btrim(p_data->>'fuelType'), ''), NULLIF(p_data->>'lastMileage', '')::int, NULLIF(btrim(p_data->>'notes'), ''), p_by)
        RETURNING genericgaragevehicleid INTO v_id;
    ELSE
        UPDATE genericgaragevehicles SET
            genericcustomerid = v_cust, vehicletype = v_type, platenumber = v_plate,
            make = NULLIF(btrim(p_data->>'make'), ''), model = NULLIF(btrim(p_data->>'model'), ''),
            year = NULLIF(p_data->>'year', '')::int, vin = NULLIF(upper(btrim(p_data->>'vin')), ''),
            colour = NULLIF(btrim(p_data->>'colour'), ''), fueltype = NULLIF(btrim(p_data->>'fuelType'), ''),
            lastmileage = COALESCE(NULLIF(p_data->>'lastMileage', '')::int, lastmileage),
            notes = NULLIF(btrim(p_data->>'notes'), ''), updatedat = (now() at time zone 'utc')
        WHERE genericgaragevehicleid = v_id AND farmid = p_farmid AND NOT isdeleted;
        IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle not found.'; END IF;
    END IF;
    RETURN v_id;
END;
$$;

-- A vehicle with job cards is kept (its history matters); only an unused one is removed.
CREATE OR REPLACE FUNCTION spgenericgarage_vehicle_delete(p_farmid TEXT, p_vehicleid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM genericgaragejobs WHERE genericgaragevehicleid = p_vehicleid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'This vehicle has job cards, so it is kept for its service history.';
    END IF;
    UPDATE genericgaragevehicles SET isdeleted = TRUE, updatedat = (now() at time zone 'utc')
     WHERE genericgaragevehicleid = p_vehicleid AND farmid = p_farmid;
END;
$$;

-- ---------------------------------------------------------------------------
-- Job cards
-- ---------------------------------------------------------------------------

-- Check-in: a new job card on a registered vehicle. Returns the job id.
CREATE OR REPLACE FUNCTION spgenericgarage_job_create(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    s       genericgaragesettings := fngenericgarage_settings(p_farmid);
    v_veh   genericgaragevehicles;
    v_cust  INT := NULLIF(p_data->>'customerId', '')::int;
    v_comp  TEXT := NULLIF(btrim(p_data->>'complaint'), '');
    v_km    INT := NULLIF(p_data->>'mileageIn', '')::int;
    v_back  INT := NULLIF(p_data->>'comebackOfJobId', '')::int;
    v_seq   INT;
    v_id    INT;
    v_open  TEXT;
BEGIN
    SELECT * INTO v_veh FROM genericgaragevehicles
     WHERE genericgaragevehicleid = NULLIF(p_data->>'vehicleId', '')::int AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose or register the vehicle first.'; END IF;
    v_cust := COALESCE(v_cust, v_veh.genericcustomerid);
    IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM genericcustomers c WHERE c.genericcustomerid = v_cust AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Enter the customer (who brought the vehicle).';
    END IF;
    IF v_comp IS NULL THEN RAISE EXCEPTION 'Write the customer''s complaint.'; END IF;
    SELECT jobnumber INTO v_open FROM genericgaragejobs
     WHERE genericgaragevehicleid = v_veh.genericgaragevehicleid AND status NOT IN ('Delivered', 'Cancelled') LIMIT 1;
    IF v_open IS NOT NULL THEN RAISE EXCEPTION 'This vehicle already has an open job card (%).', v_open; END IF;
    IF v_km IS NOT NULL AND v_km < 0 THEN RAISE EXCEPTION 'Mileage cannot be negative.'; END IF;
    IF v_back IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericgaragejobs o WHERE o.genericgaragejobid = v_back
            AND o.farmid = p_farmid AND o.genericgaragevehicleid = v_veh.genericgaragevehicleid AND o.status = 'Delivered') THEN
        RAISE EXCEPTION 'A comeback must point to a delivered job on the same vehicle.';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericgarage_jobseq:' || p_farmid));
    SELECT COALESCE(max(jobseq), 0) + 1 INTO v_seq FROM genericgaragejobs WHERE farmid = p_farmid;
    INSERT INTO genericgaragejobs (farmid, jobseq, jobnumber, genericgaragevehicleid, genericcustomerid, status, checkindate,
        promiseddate, mileagein, fuellevel, complaint, conditionnotes, itemsleft, leadstaffid, comebackofjobid, iswarranty, createdby)
    VALUES (p_farmid, v_seq, s.jobprefix || '-' || lpad(v_seq::text, 4, '0'), v_veh.genericgaragevehicleid, v_cust, 'CheckedIn',
        COALESCE(NULLIF(p_data->>'checkinDate', '')::date, fncompany_businessdate(p_farmid)),
        NULLIF(p_data->>'promisedDate', '')::date, v_km, NULLIF(btrim(p_data->>'fuelLevel'), ''), v_comp,
        NULLIF(btrim(p_data->>'conditionNotes'), ''), NULLIF(btrim(p_data->>'itemsLeft'), ''),
        NULLIF(p_data->>'leadStaffId', '')::int, v_back, (v_back IS NOT NULL AND COALESCE((p_data->>'isWarranty')::boolean, FALSE)), p_by)
    RETURNING genericgaragejobid INTO v_id;

    UPDATE genericgaragevehicles SET
        lastmileage = CASE WHEN v_km IS NOT NULL AND v_km >= COALESCE(lastmileage, 0) THEN v_km ELSE lastmileage END,
        genericcustomerid = COALESCE(genericcustomerid, v_cust), updatedat = (now() at time zone 'utc')
    WHERE genericgaragevehicleid = v_veh.genericgaragevehicleid;

    PERFORM fngenericgarage_log(p_farmid, v_id, NULL, 'CheckedIn',
        CASE WHEN v_back IS NOT NULL THEN 'Comeback of ' || (SELECT jobnumber FROM genericgaragejobs WHERE genericgaragejobid = v_back)
             || CASE WHEN COALESCE((p_data->>'isWarranty')::boolean, FALSE) THEN ' (warranty)' ELSE '' END ELSE 'Vehicle checked in' END, p_by);
    RETURN v_id;
END;
$$;

-- Board / list: every job (open ones first), with what the board needs.
CREATE OR REPLACE FUNCTION spgenericgarage_job_list(p_farmid TEXT, p_openonly BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(x.j ORDER BY x.closed, x.seq DESC), '[]'::jsonb) FROM (
        SELECT (j.status IN ('Delivered', 'Cancelled')) AS closed, j.jobseq AS seq,
            jsonb_build_object(
                'jobId', j.genericgaragejobid, 'jobNumber', j.jobnumber, 'status', j.status,
                'vehicleId', v.genericgaragevehicleid, 'vehicleType', v.vehicletype, 'plateNumber', v.platenumber,
                'make', v.make, 'model', v.model, 'year', v.year,
                'customerId', j.genericcustomerid, 'customerName', c.customername, 'customerPhone', c.phonenumber,
                'complaint', j.complaint, 'checkinDate', j.checkindate, 'promisedDate', j.promiseddate,
                'deliveredDate', j.delivereddate, 'statusChangedAt', j.statuschangedat,
                'leadStaffId', j.leadstaffid,
                'leadStaffName', (SELECT btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, ''))
                                  FROM genericstaff st WHERE st.genericstaffid = j.leadstaffid AND st.farmid = j.farmid),
                'isWarranty', j.iswarranty, 'isComeback', j.comebackofjobid IS NOT NULL,
                'billed', j.billedat IS NOT NULL,
                'extrasPending', EXISTS (SELECT 1 FROM genericgaragejoblines l WHERE l.genericgaragejobid = j.genericgaragejobid AND NOT l.approved),
                'totals', fngenericgarage_jobtotals(p_farmid, j.genericgaragejobid)) AS j
        FROM genericgaragejobs j
        JOIN genericgaragevehicles v ON v.genericgaragevehicleid = j.genericgaragevehicleid
        LEFT JOIN genericcustomers c ON c.genericcustomerid = j.genericcustomerid AND c.farmid = j.farmid
        WHERE j.farmid = p_farmid AND (NOT p_openonly OR j.status NOT IN ('Delivered', 'Cancelled'))
    ) x;
$$;

-- One job card with everything the ticket screen and the prints show.
CREATE OR REPLACE FUNCTION spgenericgarage_job_get(p_farmid TEXT, p_jobid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
    j genericgaragejobs; s genericgaragesettings := fngenericgarage_settings(p_farmid);
BEGIN
    SELECT * INTO j FROM genericgaragejobs WHERE genericgaragejobid = p_jobid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN jsonb_build_object(
        'jobId', j.genericgaragejobid, 'jobNumber', j.jobnumber, 'status', j.status,
        'next', to_jsonb(fngenericgarage_nextstatuses(j.status, s.requireapproval, j.billedat IS NOT NULL)),
        'checkinDate', j.checkindate, 'promisedDate', j.promiseddate, 'mileageIn', j.mileagein, 'fuelLevel', j.fuellevel,
        'complaint', j.complaint, 'conditionNotes', j.conditionnotes, 'itemsLeft', j.itemsleft, 'diagnosis', j.diagnosis,
        'leadStaffId', j.leadstaffid, 'partsDiscount', j.partsdiscount, 'labourDiscount', j.labourdiscount,
        'isWarranty', j.iswarranty, 'comebackOfJobId', j.comebackofjobid,
        'comebackOfJobNumber', (SELECT o.jobnumber FROM genericgaragejobs o WHERE o.genericgaragejobid = j.comebackofjobid),
        'approvedTotal', j.approvedtotal, 'approvedAt', j.approvedat, 'approvedBy', j.approvedby, 'approvalNote', j.approvalnote,
        'saleId', j.genericsaleid, 'receiptNumber', (SELECT sa.receiptnumber FROM genericsales sa WHERE sa.genericsaleid = j.genericsaleid),
        'billedAt', j.billedat, 'billedDate', j.billeddate, 'billedBy', j.billedby, 'creditApplied', j.creditapplied,
        'deliveredDate', j.delivereddate, 'deliveredBy', j.deliveredby, 'mileageOut', j.mileageout, 'onCredit', j.oncredit,
        'warrantyUntil', j.warrantyuntil, 'warrantyKm', j.warrantykm,
        'nextServiceDate', j.nextservicedate, 'nextServiceMileage', j.nextservicemileage,
        'cancelReason', j.cancelreason, 'statusChangedAt', j.statuschangedat, 'createdBy', j.createdby, 'createdAt', j.createdat,
        'customerId', j.genericcustomerid,
        'customerName', (SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = j.genericcustomerid),
        'customerPhone', (SELECT c.phonenumber FROM genericcustomers c WHERE c.genericcustomerid = j.genericcustomerid),
        'vehicle', (SELECT fngenericgarage_vehiclejson(v) FROM genericgaragevehicles v WHERE v.genericgaragevehicleid = j.genericgaragevehicleid),
        'totals', fngenericgarage_jobtotals(p_farmid, j.genericgaragejobid),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'lineId', l.genericgaragejoblineid, 'lineType', l.linetype, 'description', l.description,
                'productId', l.genericproductid, 'serviceId', l.genericserviceid, 'supplierId', l.genericsupplierid,
                'supplierName', (SELECT su.suppliername FROM genericsuppliers su WHERE su.genericsupplierid = l.genericsupplierid),
                'quantity', l.quantity, 'unitPrice', l.unitprice, 'unitCost', l.unitcost, 'amount', round(l.quantity * l.unitprice, 2),
                'staffId', l.staffid,
                'staffName', (SELECT btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, ''))
                              FROM genericstaff st WHERE st.genericstaffid = l.staffid AND st.farmid = l.farmid),
                'done', l.done, 'isExtra', l.isextra, 'approved', l.approved, 'expenseId', l.genericexpenseid,
                'sku', p.sku, 'currentStock', p.currentstock, 'trackInventory', p.trackinventory,
                'reservedElsewhere', CASE WHEN l.linetype = 'Part' THEN fngenericgarage_reserved(p_farmid, l.genericproductid, l.genericgaragejoblineid) END)
              ORDER BY CASE l.linetype WHEN 'Labour' THEN 1 WHEN 'Outside' THEN 2 WHEN 'Part' THEN 3 ELSE 4 END, l.genericgaragejoblineid)
            FROM genericgaragejoblines l
            LEFT JOIN genericproducts p ON p.genericproductid = l.genericproductid AND p.farmid = l.farmid
            WHERE l.genericgaragejobid = j.genericgaragejobid), '[]'::jsonb),
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pm.genericgaragejobpaymentid, 'paymentId', pm.paymentid,
                'kind', pm.kind, 'amount', pm.amount, 'method', pm.paymentmethod, 'date', pm.paymentdate, 'reference', pm.reference,
                'by', pm.createdby) ORDER BY pm.genericgaragejobpaymentid)
            FROM genericgaragejobpayments pm WHERE pm.genericgaragejobid = j.genericgaragejobid), '[]'::jsonb),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('from', h.fromstatus, 'to', h.tostatus, 'note', h.note,
                'by', h.changedby, 'at', h.changedat) ORDER BY h.genericgaragejobhistoryid)
            FROM genericgaragejobhistory h WHERE h.genericgaragejobid = j.genericgaragejobid), '[]'::jsonb),
        'comebacks', COALESCE((SELECT jsonb_agg(jsonb_build_object('jobId', b.genericgaragejobid, 'jobNumber', b.jobnumber,
                'status', b.status, 'isWarranty', b.iswarranty) ORDER BY b.genericgaragejobid)
            FROM genericgaragejobs b WHERE b.comebackofjobid = j.genericgaragejobid), '[]'::jsonb));
END;
$$;

-- Edit the card's details (intake, diagnosis, mechanic, discounts, promise date).
CREATE OR REPLACE FUNCTION spgenericgarage_job_update(p_farmid TEXT, p_jobid INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
        v_pd NUMERIC := COALESCE(NULLIF(p_data->>'partsDiscount', '')::numeric, j.partsdiscount);
        v_ld NUMERIC := COALESCE(NULLIF(p_data->>'labourDiscount', '')::numeric, j.labourdiscount);
BEGIN
    IF j.status IN ('Delivered', 'Cancelled') THEN RAISE EXCEPTION 'This job card is closed.'; END IF;
    IF NULLIF(btrim(COALESCE(p_data->>'complaint', j.complaint)), '') IS NULL THEN RAISE EXCEPTION 'The complaint cannot be empty.'; END IF;
    IF v_pd < 0 OR v_ld < 0 THEN RAISE EXCEPTION 'A discount cannot be negative.'; END IF;
    IF j.billedat IS NOT NULL AND (v_pd <> j.partsdiscount OR v_ld <> j.labourdiscount) THEN
        RAISE EXCEPTION 'The job is billed; discounts can no longer change.';
    END IF;
    UPDATE genericgaragejobs SET
        complaint      = btrim(COALESCE(p_data->>'complaint', complaint)),
        diagnosis      = CASE WHEN p_data ? 'diagnosis' THEN NULLIF(btrim(p_data->>'diagnosis'), '') ELSE diagnosis END,
        conditionnotes = CASE WHEN p_data ? 'conditionNotes' THEN NULLIF(btrim(p_data->>'conditionNotes'), '') ELSE conditionnotes END,
        itemsleft      = CASE WHEN p_data ? 'itemsLeft' THEN NULLIF(btrim(p_data->>'itemsLeft'), '') ELSE itemsleft END,
        fuellevel      = CASE WHEN p_data ? 'fuelLevel' THEN NULLIF(btrim(p_data->>'fuelLevel'), '') ELSE fuellevel END,
        mileagein      = CASE WHEN p_data ? 'mileageIn' THEN NULLIF(p_data->>'mileageIn', '')::int ELSE mileagein END,
        promiseddate   = CASE WHEN p_data ? 'promisedDate' THEN NULLIF(p_data->>'promisedDate', '')::date ELSE promiseddate END,
        leadstaffid    = CASE WHEN p_data ? 'leadStaffId' THEN NULLIF(p_data->>'leadStaffId', '')::int ELSE leadstaffid END,
        partsdiscount  = v_pd, labourdiscount = v_ld,
        updatedat      = (now() at time zone 'utc')
    WHERE genericgaragejobid = p_jobid;
END;
$$;

-- Add (no lineId) or change a line. Returns the line id.
CREATE OR REPLACE FUNCTION spgenericgarage_line_save(p_farmid TEXT, p_jobid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    j       genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
    s       genericgaragesettings := fngenericgarage_settings(p_farmid);
    v_id    INT := NULLIF(p_data->>'lineId', '')::int;
    v_type  TEXT := p_data->>'lineType';
    v_desc  TEXT := NULLIF(btrim(p_data->>'description'), '');
    v_prod  INT := NULLIF(p_data->>'productId', '')::int;
    v_qty   NUMERIC := COALESCE(NULLIF(p_data->>'quantity', '')::numeric, 1);
    v_price NUMERIC := COALESCE(NULLIF(p_data->>'unitPrice', '')::numeric, 0);
    v_cost  NUMERIC := COALESCE(NULLIF(p_data->>'unitCost', '')::numeric, 0);
    v_supp  INT := NULLIF(p_data->>'supplierId', '')::int;
    v_old   genericgaragejoblines;
    p       genericproducts;
    v_avail NUMERIC;
    v_extra BOOLEAN;
BEGIN
    IF j.status IN ('Delivered', 'Cancelled') THEN RAISE EXCEPTION 'This job card is closed.'; END IF;
    IF j.billedat IS NOT NULL THEN RAISE EXCEPTION 'The job is billed; its lines can no longer change.'; END IF;
    IF v_type NOT IN ('Labour', 'Part', 'OwnerPart', 'Outside') THEN RAISE EXCEPTION 'Unknown line type.'; END IF;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero.'; END IF;
    IF v_price < 0 OR v_cost < 0 THEN RAISE EXCEPTION 'Prices cannot be negative.'; END IF;
    IF v_id IS NOT NULL THEN
        SELECT * INTO v_old FROM genericgaragejoblines WHERE genericgaragejoblineid = v_id AND genericgaragejobid = p_jobid;
        IF NOT FOUND THEN RAISE EXCEPTION 'Line not found.'; END IF;
        v_type := v_old.linetype;  -- a line keeps its type
    END IF;

    IF v_type = 'Part' THEN
        SELECT * INTO p FROM genericproducts WHERE genericproductid = v_prod AND farmid = p_farmid AND NOT isdeleted;
        IF NOT FOUND THEN RAISE EXCEPTION 'Choose a part from your stock list.'; END IF;
        v_desc := COALESCE(v_desc, p.productname);
        IF v_id IS NULL THEN v_cost := COALESCE(p.costprice, 0); ELSE v_cost := v_old.unitcost; END IF;
        IF p.trackinventory THEN
            v_avail := COALESCE(p.currentstock, 0) - fngenericgarage_reserved(p_farmid, v_prod, v_id);
            IF v_qty > v_avail THEN
                RAISE EXCEPTION 'Only % of "%" is free (in stock %, held by other open jobs %).',
                    trim(to_char(GREATEST(v_avail, 0), 'FM999999990.###')), p.productname,
                    trim(to_char(COALESCE(p.currentstock, 0), 'FM999999990.###')),
                    trim(to_char(fngenericgarage_reserved(p_farmid, v_prod, v_id), 'FM999999990.###'));
            END IF;
        END IF;
    ELSIF v_type = 'OwnerPart' THEN
        v_prod := NULL; v_price := 0; v_cost := 0; v_supp := NULL;
    ELSIF v_type = 'Outside' THEN
        v_prod := NULL;
        IF v_cost > 0 AND v_supp IS NULL THEN RAISE EXCEPTION 'Name the outside shop (supplier) that did the work.'; END IF;
        IF v_supp IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsuppliers su WHERE su.genericsupplierid = v_supp AND su.farmid = p_farmid) THEN
            RAISE EXCEPTION 'That supplier is not one of this company''s suppliers.';
        END IF;
    ELSE
        v_prod := NULL; v_cost := 0; v_supp := NULL;
    END IF;
    IF v_desc IS NULL THEN RAISE EXCEPTION 'Describe the work or part.'; END IF;
    IF NULLIF(p_data->>'serviceId', '') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericservices sv
          WHERE sv.genericserviceid = (p_data->>'serviceId')::int AND sv.farmid = p_farmid) THEN
        RAISE EXCEPTION 'That service is not in this company''s list.';
    END IF;

    IF v_id IS NULL THEN
        -- Work added after the customer approved the estimate needs its own approval.
        v_extra := s.requireapproval AND j.approvedat IS NOT NULL AND v_type <> 'OwnerPart';
        INSERT INTO genericgaragejoblines (genericgaragejobid, farmid, linetype, description, genericproductid, genericserviceid,
            genericsupplierid, quantity, unitprice, unitcost, staffid, isextra, approved, createdby)
        VALUES (p_jobid, p_farmid, v_type, v_desc, v_prod,
            CASE WHEN v_type = 'Labour' THEN NULLIF(p_data->>'serviceId', '')::int END, v_supp,
            v_qty, v_price, v_cost, NULLIF(p_data->>'staffId', '')::int, v_extra, NOT v_extra, p_by)
        RETURNING genericgaragejoblineid INTO v_id;
        IF v_extra THEN
            PERFORM fngenericgarage_log(p_farmid, p_jobid, NULL, NULL, 'Extra work added, waiting for approval: ' || v_desc, p_by);
        END IF;
    ELSE
        -- Raising the price or quantity of approved work after approval needs approval again.
        UPDATE genericgaragejoblines SET
            description = v_desc, genericproductid = v_prod,
            genericserviceid = CASE WHEN v_type = 'Labour' THEN NULLIF(p_data->>'serviceId', '')::int END,
            genericsupplierid = v_supp, quantity = v_qty, unitprice = v_price, unitcost = v_cost,
            staffid = NULLIF(p_data->>'staffId', '')::int,
            approved = CASE WHEN s.requireapproval AND j.approvedat IS NOT NULL AND v_type <> 'OwnerPart'
                              AND v_qty * v_price > v_old.quantity * v_old.unitprice THEN FALSE ELSE approved END,
            isextra  = CASE WHEN s.requireapproval AND j.approvedat IS NOT NULL AND v_type <> 'OwnerPart'
                              AND v_qty * v_price > v_old.quantity * v_old.unitprice THEN TRUE ELSE isextra END
        WHERE genericgaragejoblineid = v_id;
    END IF;
    UPDATE genericgaragejobs SET updatedat = (now() at time zone 'utc') WHERE genericgaragejobid = p_jobid;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericgarage_line_delete(p_farmid TEXT, p_jobid INT, p_lineid INT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid); v_desc TEXT; v_appr BOOLEAN;
BEGIN
    IF j.status IN ('Delivered', 'Cancelled') THEN RAISE EXCEPTION 'This job card is closed.'; END IF;
    IF j.billedat IS NOT NULL THEN RAISE EXCEPTION 'The job is billed; its lines can no longer change.'; END IF;
    DELETE FROM genericgaragejoblines WHERE genericgaragejoblineid = p_lineid AND genericgaragejobid = p_jobid
    RETURNING description, approved INTO v_desc, v_appr;
    IF v_desc IS NULL THEN RAISE EXCEPTION 'Line not found.'; END IF;
    IF j.approvedat IS NOT NULL AND v_appr THEN
        PERFORM fngenericgarage_log(p_farmid, p_jobid, NULL, NULL, 'Removed from the approved work: ' || v_desc, p_by);
    END IF;
END;
$$;

-- Tick a task done / not done (per line, Gemini's "status per task").
CREATE OR REPLACE FUNCTION spgenericgarage_line_done(p_farmid TEXT, p_jobid INT, p_lineid INT, p_done BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
BEGIN
    IF j.status IN ('Delivered', 'Cancelled') THEN RAISE EXCEPTION 'This job card is closed.'; END IF;
    UPDATE genericgaragejoblines SET done = p_done WHERE genericgaragejoblineid = p_lineid AND genericgaragejobid = p_jobid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Line not found.'; END IF;
END;
$$;

-- The customer approved the extra work found during the repair.
CREATE OR REPLACE FUNCTION spgenericgarage_job_approveextras(p_farmid TEXT, p_jobid INT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid); v_sum NUMERIC; v_n INT;
BEGIN
    IF j.status IN ('Delivered', 'Cancelled') OR j.billedat IS NOT NULL THEN RAISE EXCEPTION 'This job card can no longer change.'; END IF;
    SELECT count(*), COALESCE(SUM(quantity * unitprice), 0) INTO v_n, v_sum
      FROM genericgaragejoblines WHERE genericgaragejobid = p_jobid AND NOT approved;
    IF v_n = 0 THEN RAISE EXCEPTION 'There is no extra work waiting for approval.'; END IF;
    UPDATE genericgaragejoblines SET approved = TRUE WHERE genericgaragejobid = p_jobid AND NOT approved;
    UPDATE genericgaragejobs SET approvedtotal = (fngenericgarage_jobtotals(p_farmid, p_jobid)->>'total')::numeric,
        updatedat = (now() at time zone 'utc') WHERE genericgaragejobid = p_jobid;
    PERFORM fngenericgarage_log(p_farmid, p_jobid, NULL, NULL,
        'Customer approved extra work (' || v_n || ' line' || CASE WHEN v_n = 1 THEN '' ELSE 's' END || ', '
        || trim(to_char(v_sum, 'FM999999990.00')) || ')' || COALESCE(': ' || NULLIF(btrim(p_note), ''), ''), p_by);
END;
$$;

-- Move a job to its next stage (not Delivered: see spgenericgarage_job_deliver).
CREATE OR REPLACE FUNCTION spgenericgarage_job_status(p_farmid TEXT, p_jobid INT, p_to TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    j  genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
    s  genericgaragesettings := fngenericgarage_settings(p_farmid);
    v_lines INT;
BEGIN
    IF p_to = 'Delivered' THEN RAISE EXCEPTION 'Use Deliver to hand the vehicle over.'; END IF;
    IF NOT (p_to = ANY (fngenericgarage_nextstatuses(j.status, s.requireapproval, j.billedat IS NOT NULL))) THEN
        RAISE EXCEPTION 'A job cannot move from % to %.', j.status, p_to;
    END IF;
    SELECT count(*) INTO v_lines FROM genericgaragejoblines WHERE genericgaragejobid = p_jobid;
    IF p_to = 'AwaitingApproval' AND v_lines = 0 THEN
        RAISE EXCEPTION 'Add the work and parts (the estimate) before asking the customer to approve.';
    END IF;
    IF p_to IN ('QualityCheck', 'Ready') AND EXISTS (SELECT 1 FROM genericgaragejoblines WHERE genericgaragejobid = p_jobid AND NOT approved) THEN
        RAISE EXCEPTION 'Extra work is waiting for the customer''s approval. Approve it or remove it first.';
    END IF;
    IF p_to = 'Cancelled' THEN
        IF j.billedat IS NOT NULL THEN RAISE EXCEPTION 'A billed job cannot be cancelled.'; END IF;
        IF NULLIF(btrim(p_note), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for cancelling.'; END IF;
    END IF;

    UPDATE genericgaragejobs SET
        status = p_to, statuschangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc'),
        cancelreason = CASE WHEN p_to = 'Cancelled' THEN btrim(p_note) ELSE cancelreason END
    WHERE genericgaragejobid = p_jobid;

    -- Starting the repair = the customer's approval of the estimate (first time only).
    IF p_to = 'InRepair' AND j.approvedat IS NULL THEN
        UPDATE genericgaragejoblines SET approved = TRUE, isextra = FALSE WHERE genericgaragejobid = p_jobid;
        UPDATE genericgaragejobs SET approvedat = (now() at time zone 'utc'), approvedby = p_by,
            approvalnote = NULLIF(btrim(p_note), ''),
            approvedtotal = (fngenericgarage_jobtotals(p_farmid, p_jobid)->>'total')::numeric
        WHERE genericgaragejobid = p_jobid;
        PERFORM fngenericgarage_log(p_farmid, p_jobid, j.status, p_to,
            'Estimate approved (' || trim(to_char((fngenericgarage_jobtotals(p_farmid, p_jobid)->>'total')::numeric, 'FM999999990.00')) || ')'
            || COALESCE(': ' || NULLIF(btrim(p_note), ''), ''), p_by);
    ELSE
        PERFORM fngenericgarage_log(p_farmid, p_jobid, j.status, p_to, p_note, p_by);
    END IF;
END;
$$;

-- Bill the job: one Generic sale with every charged line, approved here (stock
-- leaves for the parts), deposits applied from the customer's credit, outside
-- work posted as expenses owed to the outside shop. All or nothing.
CREATE OR REPLACE FUNCTION spgenericgarage_job_bill(p_farmid TEXT, p_jobid INT, p_by TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    j        genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
    ids      JSONB := spgenericgarage_setup(p_farmid);
    t        JSONB;
    v_items  JSONB;
    v_sale   INT := NULL;
    v_credit NUMERIC := 0;
    v_avail  NUMERIC;
    v_total  NUMERIC;
    v_date   DATE := fncompany_businessdate(p_farmid);
    v_exp    INT;
    v_before NUMERIC;
    v_after  NUMERIC;
    ol       RECORD;
BEGIN
    IF j.status <> 'Ready' THEN RAISE EXCEPTION 'Bill the job when it is Ready for pickup.'; END IF;
    IF j.billedat IS NOT NULL THEN RAISE EXCEPTION 'This job is already billed.'; END IF;
    IF EXISTS (SELECT 1 FROM genericgaragejoblines WHERE genericgaragejobid = p_jobid AND NOT approved) THEN
        RAISE EXCEPTION 'Extra work is waiting for the customer''s approval.';
    END IF;
    t := fngenericgarage_jobtotals(p_farmid, p_jobid);
    v_total := (t->>'total')::numeric;

    IF v_total > 0 THEN
        -- Each charged line; the parts discount is shared over the part lines and the
        -- labour discount over labour + outside lines, in proportion, the last line taking the rounding.
        WITH ln AS (
            SELECT l.*, round(l.quantity * l.unitprice, 2) AS amt,
                   CASE WHEN l.linetype = 'Part' THEN 'P' ELSE 'L' END AS grp,
                   row_number() OVER (PARTITION BY (l.linetype = 'Part') ORDER BY l.genericgaragejoblineid DESC) AS rn
            FROM genericgaragejoblines l
            WHERE l.genericgaragejobid = p_jobid AND l.linetype IN ('Labour', 'Part', 'Outside') AND l.unitprice > 0
        ), g AS (
            SELECT grp, SUM(amt) AS gsum FROM ln GROUP BY grp
        ), d AS (
            SELECT ln.*, g.gsum,
                   CASE WHEN ln.grp = 'P' THEN (t->>'partsDiscount')::numeric ELSE (t->>'labourDiscount')::numeric END AS gdisc
            FROM ln JOIN g USING (grp)
        ), d2 AS (
            SELECT d.*,
                   CASE WHEN d.gsum = 0 THEN 0
                        WHEN d.rn = 1 THEN d.gdisc - COALESCE((SELECT SUM(round(x.gdisc * x.amt / x.gsum, 2)) FROM d x
                                                              WHERE x.grp = d.grp AND x.rn > 1), 0)
                        ELSE round(d.gdisc * d.amt / d.gsum, 2) END AS ldisc
            FROM d
        )
        SELECT jsonb_agg(jsonb_build_object(
                 'itemtype', CASE WHEN linetype = 'Part' THEN 'Product' ELSE 'Service' END,
                 'genericproductid', genericproductid,
                 'genericserviceid', CASE WHEN linetype = 'Part' THEN NULL
                                          WHEN linetype = 'Outside' THEN (ids->>'outsideServiceId')::int
                                          ELSE COALESCE(genericserviceid, (ids->>'workmanshipServiceId')::int) END,
                 'description', description, 'quantity', quantity, 'unitprice', unitprice,
                 'discountamount', ldisc, 'costamount', CASE WHEN linetype = 'Part' THEN unitcost END,
                 'notes', j.jobnumber, 'unitfactor', 1) ORDER BY genericgaragejoblineid)
        INTO v_items FROM d2;

        -- Deposits wait as the customer's credit; use them (no more than is still there).
        SELECT c.currentbalance INTO v_before FROM genericcustomers c
         WHERE c.genericcustomerid = j.genericcustomerid AND c.farmid = p_farmid FOR UPDATE;
        v_avail  := GREATEST(-COALESCE(v_before, 0), 0);
        v_credit := LEAST((t->>'deposits')::numeric, v_avail, v_total);

        v_sale := spgenericsale_insert(
            p_farmid => p_farmid, p_saledate => v_date::timestamp, p_genericcustomerid => j.genericcustomerid,
            p_salestype => 'CustomerSale', p_saleschannel => 'Garage', p_headerdiscountamount => 0,
            p_taxamount => (t->>'tax')::numeric, p_amountpaid => 0, p_paymentmethod => 'Credit',
            p_genericcashaccountid => NULL, p_receiptnumber => j.jobnumber,
            p_notes => 'Garage job ' || j.jobnumber, p_createdby => p_by, p_items => v_items,
            p_applycreditamount => v_credit);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);

        -- The customer now owes the bill less the credit used: balance before + total.
        -- On 9 Dec 2026 the Generic sale approval added the credit used on top of the
        -- total (counted twice). Correct only what is actually off, so nothing is
        -- added once that approval is fixed.
        SELECT c.currentbalance INTO v_after FROM genericcustomers c
         WHERE c.genericcustomerid = j.genericcustomerid AND c.farmid = p_farmid;
        IF v_after > v_before + v_total THEN
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid,
                debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, j.genericcustomerid, v_date::timestamp, 'AdjustmentCredit', v_sale,
                0, v_after - (v_before + v_total), v_before + v_total,
                'Deposit on garage job ' || j.jobnumber || ' already taken off this bill', p_by);
            UPDATE genericcustomers SET currentbalance = v_before + v_total, updatedat = (now() at time zone 'utc')
             WHERE genericcustomerid = j.genericcustomerid AND farmid = p_farmid;
        END IF;
    END IF;

    -- Outside work: what the outside shop charged, owed to it until paid.
    FOR ol IN SELECT * FROM genericgaragejoblines WHERE genericgaragejobid = p_jobid AND linetype = 'Outside' AND unitcost > 0 LOOP
        v_exp := spgenericexpense_insert(
            p_farmid => p_farmid, p_expensedate => v_date::timestamp,
            p_genericexpensecategoryid => (ids->>'outsideCategoryId')::int, p_genericsupplierid => ol.genericsupplierid,
            p_description => 'Outside work for ' || j.jobnumber || ': ' || ol.description,
            p_amount => round(ol.quantity * ol.unitcost, 2),
            p_paidto => (SELECT su.suppliername FROM genericsuppliers su WHERE su.genericsupplierid = ol.genericsupplierid),
            p_paymentmethod => 'Credit', p_genericcashaccountid => NULL, p_receipturl => NULL, p_branchid => NULL,
            p_staffid => NULL, p_notes => j.jobnumber, p_createdby => p_by, p_amountpaid => 0, p_duedate => NULL);
        PERFORM spgenericexpense_approve(v_exp, p_farmid, p_by);
        UPDATE genericgaragejoblines SET genericexpenseid = v_exp WHERE genericgaragejoblineid = ol.genericgaragejoblineid;
    END LOOP;

    UPDATE genericgaragejobs SET genericsaleid = v_sale, taxamount = (t->>'tax')::numeric, billedtotal = v_total,
        creditapplied = v_credit, billeddate = v_date, billedat = (now() at time zone 'utc'), billedby = p_by, updatedat = (now() at time zone 'utc')
    WHERE genericgaragejobid = p_jobid;
    PERFORM fngenericgarage_log(p_farmid, p_jobid, NULL, NULL,
        'Billed ' || trim(to_char(v_total, 'FM999999990.00'))
        || CASE WHEN v_credit > 0 THEN ', deposit applied ' || trim(to_char(v_credit, 'FM999999990.00')) ELSE '' END
        || CASE WHEN v_total = 0 THEN ' (no charge)' ELSE '' END, p_by);
    RETURN jsonb_build_object('saleId', v_sale, 'total', v_total, 'creditApplied', v_credit);
END;
$$;

-- Take money on a job. Before the bill it is a deposit (kept as the customer's
-- credit until the bill); after it, a payment on the bill (any surplus becomes credit).
CREATE OR REPLACE FUNCTION spgenericgarage_job_pay(p_farmid TEXT, p_jobid INT, p_amount NUMERIC, p_method TEXT,
    p_date DATE, p_cashaccountid INT, p_reference TEXT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    j       genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
    v_bal   NUMERIC;
    v_alloc JSONB := '[]'::jsonb;
    v_pay   INT;
    v_kind  TEXT;
BEGIN
    IF j.status = 'Cancelled' THEN RAISE EXCEPTION 'This job card is cancelled.'; END IF;
    IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.'; END IF;
    IF p_cashaccountid IS NULL THEN RAISE EXCEPTION 'Choose where the money went (cash account).'; END IF;
    IF j.billedat IS NOT NULL THEN
        IF j.genericsaleid IS NULL THEN RAISE EXCEPTION 'This job had no charge.'; END IF;
        SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = j.genericsaleid AND farmid = p_farmid;
        IF COALESCE(v_bal, 0) <= 0 THEN RAISE EXCEPTION 'The bill is already paid in full.'; END IF;
        v_alloc := jsonb_build_array(jsonb_build_object('saleid', j.genericsaleid, 'amount', LEAST(round(p_amount, 2), v_bal)));
        v_kind := 'Payment';
    ELSE
        IF j.status = 'Delivered' THEN RAISE EXCEPTION 'This job card is closed.'; END IF;
        v_kind := 'Deposit';
    END IF;
    v_pay := spgenericcustomerpayment_record(
        p_farmid => p_farmid, p_customerid => j.genericcustomerid, p_amount => round(p_amount, 2), p_allocations => v_alloc,
        p_paymentmethod => COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
        p_paymentdate => COALESCE(p_date, fncompany_businessdate(p_farmid))::timestamp,
        p_cashaccountid => p_cashaccountid, p_reference => NULLIF(btrim(p_reference), ''),
        p_notes => CASE WHEN v_kind = 'Deposit' THEN 'Deposit on garage job ' ELSE 'Payment on garage job ' END || j.jobnumber,
        p_createdby => p_by);
    INSERT INTO genericgaragejobpayments (genericgaragejobid, farmid, paymentid, kind, amount, paymentmethod, paymentdate, reference, createdby)
    VALUES (p_jobid, p_farmid, v_pay, v_kind, round(p_amount, 2), COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
        COALESCE(p_date, fncompany_businessdate(p_farmid)), NULLIF(btrim(p_reference), ''), p_by);
    PERFORM fngenericgarage_log(p_farmid, p_jobid, NULL, NULL,
        v_kind || ' ' || trim(to_char(round(p_amount, 2), 'FM999999990.00')) || ' (' || COALESCE(NULLIF(btrim(p_method), ''), 'Cash') || ')', p_by);
    RETURN v_pay;
END;
$$;

-- Hand the vehicle over. Needs the bill; with money still owed, only when the
-- settings allow credit and the person ticks "customer will pay later".
CREATE OR REPLACE FUNCTION spgenericgarage_job_deliver(p_farmid TEXT, p_jobid INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    j      genericgaragejobs := fngenericgarage_lockjob(p_farmid, p_jobid);
    s      genericgaragesettings := fngenericgarage_settings(p_farmid);
    v_bal  NUMERIC;
    v_cred BOOLEAN := COALESCE((p_data->>'onCredit')::boolean, FALSE);
    v_km   INT := NULLIF(p_data->>'mileageOut', '')::int;
    v_date DATE := fncompany_businessdate(p_farmid);
    v_nsd  DATE;
    v_nsk  INT;
BEGIN
    IF j.status <> 'Ready' THEN RAISE EXCEPTION 'Only a job that is Ready can be delivered.'; END IF;
    IF j.billedat IS NULL THEN RAISE EXCEPTION 'Bill the job before the vehicle leaves.'; END IF;
    v_bal := COALESCE((fngenericgarage_jobtotals(p_farmid, p_jobid)->>'balance')::numeric, 0);
    IF v_bal > 0 THEN
        IF NOT s.allowcredit THEN
            RAISE EXCEPTION '% is still owed. Take the payment first (Garage settings do not allow vehicles to leave on credit).',
                trim(to_char(v_bal, 'FM999999990.00'));
        END IF;
        IF NOT v_cred THEN
            RAISE EXCEPTION '% is still owed. Take the payment, or tick "customer will pay later".', trim(to_char(v_bal, 'FM999999990.00'));
        END IF;
    END IF;
    IF v_km IS NOT NULL AND j.mileagein IS NOT NULL AND v_km < j.mileagein THEN
        RAISE EXCEPTION 'Mileage out (%) is below mileage in (%).', v_km, j.mileagein;
    END IF;
    v_nsd := COALESCE(NULLIF(p_data->>'nextServiceDate', '')::date, CASE WHEN s.servicedays IS NOT NULL THEN v_date + s.servicedays END);
    v_nsk := COALESCE(NULLIF(p_data->>'nextServiceMileage', '')::int,
                      CASE WHEN s.servicekm IS NOT NULL AND COALESCE(v_km, j.mileagein) IS NOT NULL THEN COALESCE(v_km, j.mileagein) + s.servicekm END);
    UPDATE genericgaragejobs SET
        status = 'Delivered', statuschangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc'),
        delivereddate = v_date, deliveredby = p_by, mileageout = v_km, oncredit = (v_bal > 0),
        warrantyuntil = CASE WHEN s.warrantydays > 0 THEN v_date + s.warrantydays END,
        warrantykm = CASE WHEN s.warrantykm IS NOT NULL AND COALESCE(v_km, j.mileagein) IS NOT NULL THEN COALESCE(v_km, j.mileagein) + s.warrantykm END,
        nextservicedate = v_nsd, nextservicemileage = v_nsk
    WHERE genericgaragejobid = p_jobid;
    IF v_km IS NOT NULL THEN
        UPDATE genericgaragevehicles SET lastmileage = GREATEST(COALESCE(lastmileage, 0), v_km), updatedat = (now() at time zone 'utc')
         WHERE genericgaragevehicleid = j.genericgaragevehicleid;
    END IF;
    PERFORM fngenericgarage_log(p_farmid, p_jobid, 'Ready', 'Delivered',
        CASE WHEN v_bal > 0 THEN 'Released on credit, ' || trim(to_char(v_bal, 'FM999999990.00')) || ' owed' ELSE 'Paid and released' END
        || COALESCE('. ' || NULLIF(btrim(p_data->>'note'), ''), ''), p_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericgarage_reports(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH jt AS (
        SELECT j.*, fngenericgarage_jobtotals(p_farmid, j.genericgaragejobid) AS t
        FROM genericgaragejobs j WHERE j.farmid = p_farmid
    ), billed AS (
        SELECT * FROM jt WHERE billeddate BETWEEN p_from AND p_to
    )
    SELECT jsonb_build_object(
        'summary', jsonb_build_object(
            'checkedIn',  (SELECT count(*) FROM jt WHERE checkindate BETWEEN p_from AND p_to),
            'delivered',  (SELECT count(*) FROM jt WHERE delivereddate BETWEEN p_from AND p_to),
            'open',       (SELECT count(*) FROM jt WHERE status NOT IN ('Delivered', 'Cancelled')),
            'cancelled',  (SELECT count(*) FROM jt WHERE status = 'Cancelled' AND (statuschangedat)::date BETWEEN p_from AND p_to),
            'avgDays',    (SELECT round(avg(delivereddate - checkindate), 1) FROM jt WHERE delivereddate BETWEEN p_from AND p_to),
            'billed',     (SELECT COALESCE(SUM(billedtotal), 0) FROM billed),
            'profit',     (SELECT COALESCE(SUM(billedtotal - COALESCE(taxamount, 0) - (t->>'partsCost')::numeric - (t->>'outsideCost')::numeric), 0) FROM billed),
            'comebacks',  (SELECT count(*) FROM jt WHERE comebackofjobid IS NOT NULL AND checkindate BETWEEN p_from AND p_to),
            'owed',       (SELECT COALESCE(SUM((t->>'balance')::numeric), 0) FROM jt WHERE billedat IS NOT NULL)),
        'byStatus', (SELECT COALESCE(jsonb_object_agg(status, n), '{}'::jsonb)
                       FROM (SELECT status, count(*) AS n FROM jt WHERE status NOT IN ('Delivered', 'Cancelled') GROUP BY status) x),
        'mechanics', (SELECT COALESCE(jsonb_agg(m ORDER BY (m->>'labour')::numeric DESC), '[]'::jsonb) FROM (
            SELECT jsonb_build_object('staffId', st.genericstaffid,
                     'name', btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, '')),
                     'jobs', count(DISTINCT b.genericgaragejobid), 'tasks', count(*),
                     'labour', round(SUM(l.quantity * l.unitprice), 2),
                     'commissionRate', COALESCE(st.commissionrate, 0),
                     'commission', round(SUM(l.quantity * l.unitprice) * COALESCE(st.commissionrate, 0) / 100, 2)) AS m
            FROM billed b
            JOIN genericgaragejoblines l ON l.genericgaragejobid = b.genericgaragejobid AND l.linetype = 'Labour'
            JOIN genericstaff st ON st.genericstaffid = COALESCE(l.staffid, b.leadstaffid) AND st.farmid = p_farmid
            GROUP BY st.genericstaffid, st.firstname, st.lastname, st.commissionrate) y),
        'jobs', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'jobId', b.genericgaragejobid, 'jobNumber', b.jobnumber, 'billedDate', b.billeddate,
                     'plateNumber', v.platenumber, 'customerName', c.customername,
                     'revenue', b.billedtotal - COALESCE(b.taxamount, 0),
                     'partsCost', (b.t->>'partsCost')::numeric, 'outsideCost', (b.t->>'outsideCost')::numeric,
                     'profit', b.billedtotal - COALESCE(b.taxamount, 0) - (b.t->>'partsCost')::numeric - (b.t->>'outsideCost')::numeric,
                     'isWarranty', b.iswarranty) ORDER BY b.billedat DESC), '[]'::jsonb)
                 FROM billed b JOIN genericgaragevehicles v ON v.genericgaragevehicleid = b.genericgaragevehicleid
                 LEFT JOIN genericcustomers c ON c.genericcustomerid = b.genericcustomerid),
        'comebacks', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'jobId', k.genericgaragejobid, 'jobNumber', k.jobnumber, 'checkinDate', k.checkindate,
                     'originalJobId', o.genericgaragejobid, 'originalJobNumber', o.jobnumber, 'originalDelivered', o.delivereddate,
                     'plateNumber', v.platenumber, 'complaint', k.complaint, 'isWarranty', k.iswarranty,
                     'mechanic', (SELECT btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, '')) FROM genericstaff st
                                  WHERE st.genericstaffid = o.leadstaffid AND st.farmid = p_farmid),
                     'status', k.status) ORDER BY k.checkindate DESC), '[]'::jsonb)
                 FROM jt k JOIN genericgaragejobs o ON o.genericgaragejobid = k.comebackofjobid
                 JOIN genericgaragevehicles v ON v.genericgaragevehicleid = k.genericgaragevehicleid
                 WHERE k.checkindate BETWEEN p_from AND p_to),
        'balances', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'jobId', b.genericgaragejobid, 'jobNumber', b.jobnumber, 'customerName', c.customername,
                     'customerPhone', c.phonenumber, 'plateNumber', v.platenumber, 'total', b.billedtotal,
                     'balance', (b.t->>'balance')::numeric, 'status', b.status, 'deliveredDate', b.delivereddate)
                     ORDER BY b.billedat), '[]'::jsonb)
                 FROM jt b JOIN genericgaragevehicles v ON v.genericgaragevehicleid = b.genericgaragevehicleid
                 LEFT JOIN genericcustomers c ON c.genericcustomerid = b.genericcustomerid
                 WHERE b.billedat IS NOT NULL AND (b.t->>'balance')::numeric > 0),
        'serviceDue', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'vehicleId', v.genericgaragevehicleid, 'plateNumber', v.platenumber, 'vehicleType', v.vehicletype,
                     'make', v.make, 'model', v.model, 'customerName', c.customername, 'customerPhone', c.phonenumber,
                     'lastJobNumber', d.jobnumber, 'dueDate', d.nextservicedate, 'dueMileage', d.nextservicemileage,
                     'lastMileage', v.lastmileage,
                     'overdue', d.nextservicedate < fncompany_businessdate(p_farmid)) ORDER BY d.nextservicedate), '[]'::jsonb)
                 FROM genericgaragevehicles v
                 JOIN LATERAL (SELECT j.* FROM genericgaragejobs j WHERE j.genericgaragevehicleid = v.genericgaragevehicleid
                               AND j.status = 'Delivered' ORDER BY j.delivereddate DESC, j.genericgaragejobid DESC LIMIT 1) d ON TRUE
                 LEFT JOIN genericcustomers c ON c.genericcustomerid = v.genericcustomerid
                 WHERE v.farmid = p_farmid AND NOT v.isdeleted AND d.nextservicedate IS NOT NULL
                   AND d.nextservicedate <= fncompany_businessdate(p_farmid) + 30
                   AND NOT EXISTS (SELECT 1 FROM genericgaragejobs o WHERE o.genericgaragevehicleid = v.genericgaragevehicleid
                                   AND o.status NOT IN ('Delivered', 'Cancelled'))));
$$;
