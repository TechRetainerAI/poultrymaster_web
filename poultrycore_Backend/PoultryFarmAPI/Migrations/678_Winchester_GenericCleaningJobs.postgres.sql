-- =============================================================================
-- 678_Winchester_GenericCleaningJobs.postgres.sql
--
-- Generic "Cleaning service" (industry template CleaningService): the booking
-- and job workflow of a cleaning business. Until now the template only renamed
-- the subscription pages (Clients, Service Packages, Service Contracts).
--
--   Service menu   = Generic services (packages and add-ons, with prices), plus a
--                    checklist per service (genericcleantasks).
--   Clients/sites  = Generic customers + their sites (genericcleansites): a home,
--                    an office... with address, landmark and access notes.
--   The job        = genericcleanjobs: Booked -> InProgress -> Completed
--                    (or Cancelled), with its lines, crew, checklist, supplies used,
--                    payments and a who/when history.
--
-- Money goes through the normal Generic records, so the books stay one (same
-- pattern as the garage job cards, 616):
--   * a deposit before the job is finished = a Generic customer payment with no
--     invoice (the client's credit, cash in now); it is applied to the bill.
--   * finishing the job = one Generic sale (CustomerSale, channel "Cleaning"),
--     approved in the same transaction: revenue, client balance.
--   * payments after that = Generic customer payments on that sale (cash in).
--   * a visit under a Service Contract: the package lines are "covered" (the
--     contract's own bills charge for them); only add-ons and on-site extras
--     are billed on the visit. A re-clean (complaint) is covered entirely.
--   * cleaning supplies used on the job = one Generic Internal Use record,
--     posted when the job is finished: stock goes down, the cost reaches P&L.
--
-- Safe to run more than once. Every object name starts with genericclean /
-- spgenericclean / fngenericclean.
-- =============================================================================

CREATE TABLE IF NOT EXISTS genericcleansettings (
    farmid       TEXT PRIMARY KEY,
    jobprefix    TEXT NOT NULL DEFAULT 'CL',
    depositpct   NUMERIC(5,2) NOT NULL DEFAULT 0,
    taxpct       NUMERIC(5,2) NOT NULL DEFAULT 0,
    starttime    TEXT NOT NULL DEFAULT '08:00',
    invoicenote  TEXT,
    updatedby    TEXT,
    updatedat    TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericcleansettings_prefix CHECK (length(btrim(jobprefix)) BETWEEN 1 AND 8),
    CONSTRAINT ck_genericcleansettings_dep    CHECK (depositpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericcleansettings_tax    CHECK (taxpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericcleansettings_time   CHECK (starttime ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

CREATE TABLE IF NOT EXISTS genericcleansites (
    genericcleansiteid SERIAL PRIMARY KEY,
    farmid             TEXT NOT NULL,
    genericcustomerid  INT NOT NULL,
    sitename           TEXT NOT NULL,
    sitetype           TEXT NOT NULL DEFAULT 'Home',
    address            TEXT,
    landmark           TEXT,
    rooms              INT,
    sizenote           TEXT,
    accessnotes        TEXT,
    contactname        TEXT,
    contactphone       TEXT,
    isdeleted          BOOLEAN NOT NULL DEFAULT FALSE,
    createdby          TEXT,
    createdat          TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedat          TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericcleansites_type  CHECK (sitetype IN ('Home', 'Office', 'Shop', 'Church', 'School', 'Other')),
    CONSTRAINT ck_genericcleansites_rooms CHECK (rooms IS NULL OR rooms BETWEEN 0 AND 1000)
);
CREATE INDEX IF NOT EXISTS ix_genericcleansites_customer ON genericcleansites (farmid, genericcustomerid);

-- The standard checklist of a service (package or add-on), copied onto each job.
CREATE TABLE IF NOT EXISTS genericcleantasks (
    genericcleantaskid SERIAL PRIMARY KEY,
    farmid             TEXT NOT NULL,
    genericserviceid   INT NOT NULL,
    task               TEXT NOT NULL,
    sortorder          INT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_genericcleantasks_service ON genericcleantasks (farmid, genericserviceid, sortorder);

CREATE TABLE IF NOT EXISTS genericcleanjobs (
    genericcleanjobid     SERIAL PRIMARY KEY,
    farmid                TEXT NOT NULL,
    jobseq                INT NOT NULL,
    jobnumber             TEXT NOT NULL,
    genericcustomerid     INT NOT NULL,
    genericcleansiteid    INT REFERENCES genericcleansites (genericcleansiteid),
    genericsubscriptionid INT,
    seriesid              INT,
    status                TEXT NOT NULL DEFAULT 'Booked',
    scheduleddate         DATE NOT NULL,
    starttime             TEXT,
    endtime               TEXT,
    instructions          TEXT,
    discount              NUMERIC(14,2) NOT NULL DEFAULT 0,
    recleanofjobid        INT REFERENCES genericcleanjobs (genericcleanjobid),
    startedat             TIMESTAMP,
    startedby             TEXT,
    completedat           TIMESTAMP,
    completedby           TEXT,
    completionnote        TEXT,
    genericsaleid         INT,
    taxamount             NUMERIC(14,2),
    billedtotal           NUMERIC(14,2),
    creditapplied         NUMERIC(14,2) NOT NULL DEFAULT 0,
    billeddate            DATE,
    genericinternalusageid INT,
    cancelreason          TEXT,
    statuschangedat       TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby             TEXT,
    createdat             TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedat             TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericcleanjobs_status CHECK (status IN ('Booked', 'InProgress', 'Completed', 'Cancelled')),
    CONSTRAINT ck_genericcleanjobs_disc   CHECK (discount >= 0),
    CONSTRAINT ck_genericcleanjobs_time   CHECK ((starttime IS NULL OR starttime ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
                                             AND (endtime IS NULL OR endtime ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcleanjobs_number ON genericcleanjobs (farmid, jobseq);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobs_date     ON genericcleanjobs (farmid, scheduleddate);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobs_customer ON genericcleanjobs (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericcleanjoblines (
    genericcleanjoblineid SERIAL PRIMARY KEY,
    genericcleanjobid     INT NOT NULL REFERENCES genericcleanjobs (genericcleanjobid) ON DELETE CASCADE,
    farmid                TEXT NOT NULL,
    linetype              TEXT NOT NULL,
    genericserviceid      INT,
    description           TEXT NOT NULL,
    quantity              NUMERIC(14,3) NOT NULL DEFAULT 1,
    unitprice             NUMERIC(14,2) NOT NULL DEFAULT 0,
    covered               BOOLEAN NOT NULL DEFAULT FALSE,
    isextra               BOOLEAN NOT NULL DEFAULT FALSE,
    createdby             TEXT,
    createdat             TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericcleanjoblines_type  CHECK (linetype IN ('Package', 'AddOn', 'Extra')),
    CONSTRAINT ck_genericcleanjoblines_qty   CHECK (quantity > 0),
    CONSTRAINT ck_genericcleanjoblines_price CHECK (unitprice >= 0)
);
CREATE INDEX IF NOT EXISTS ix_genericcleanjoblines_job ON genericcleanjoblines (genericcleanjobid);

CREATE TABLE IF NOT EXISTS genericcleanjobcrew (
    genericcleanjobid INT NOT NULL REFERENCES genericcleanjobs (genericcleanjobid) ON DELETE CASCADE,
    farmid            TEXT NOT NULL,
    genericstaffid    INT NOT NULL,
    islead            BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (genericcleanjobid, genericstaffid)
);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobcrew_staff ON genericcleanjobcrew (farmid, genericstaffid);

CREATE TABLE IF NOT EXISTS genericcleanjobtasks (
    genericcleanjobtaskid SERIAL PRIMARY KEY,
    genericcleanjobid     INT NOT NULL REFERENCES genericcleanjobs (genericcleanjobid) ON DELETE CASCADE,
    farmid                TEXT NOT NULL,
    task                  TEXT NOT NULL,
    sortorder             INT NOT NULL DEFAULT 0,
    done                  BOOLEAN NOT NULL DEFAULT FALSE,
    doneby                TEXT,
    doneat                TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobtasks_job ON genericcleanjobtasks (genericcleanjobid);

-- Cleaning supplies used on the job (detergent, bleach...), from Generic stock.
CREATE TABLE IF NOT EXISTS genericcleanjobsupplies (
    genericcleanjobsupplyid SERIAL PRIMARY KEY,
    genericcleanjobid       INT NOT NULL REFERENCES genericcleanjobs (genericcleanjobid) ON DELETE CASCADE,
    farmid                  TEXT NOT NULL,
    genericproductid        INT NOT NULL,
    quantity                NUMERIC(14,3) NOT NULL,
    createdby               TEXT,
    createdat               TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericcleanjobsupplies_qty CHECK (quantity > 0)
);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobsupplies_job ON genericcleanjobsupplies (genericcleanjobid);

CREATE TABLE IF NOT EXISTS genericcleanjobpayments (
    genericcleanjobpaymentid SERIAL PRIMARY KEY,
    genericcleanjobid        INT NOT NULL REFERENCES genericcleanjobs (genericcleanjobid),
    farmid                   TEXT NOT NULL,
    paymentid                INT NOT NULL,
    kind                     TEXT NOT NULL,
    amount                   NUMERIC(14,2) NOT NULL,
    paymentmethod            TEXT,
    paymentdate              DATE NOT NULL,
    reference                TEXT,
    createdby                TEXT,
    createdat                TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericcleanjobpayments_kind CHECK (kind IN ('Deposit', 'Payment')),
    CONSTRAINT ck_genericcleanjobpayments_amt  CHECK (amount > 0)
);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobpayments_job ON genericcleanjobpayments (genericcleanjobid);

CREATE TABLE IF NOT EXISTS genericcleanjobhistory (
    genericcleanjobhistoryid SERIAL PRIMARY KEY,
    genericcleanjobid        INT NOT NULL REFERENCES genericcleanjobs (genericcleanjobid) ON DELETE CASCADE,
    farmid                   TEXT NOT NULL,
    fromstatus               TEXT,
    tostatus                 TEXT,
    note                     TEXT,
    changedby                TEXT,
    changedat                TIMESTAMP NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcleanjobhistory_job ON genericcleanjobhistory (genericcleanjobid);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fngenericclean_settings(p_farmid TEXT)
RETURNS genericcleansettings LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT s FROM genericcleansettings s WHERE s.farmid = p_farmid),
        ROW(p_farmid, 'CL', 0, 0, '08:00', NULL, NULL, (now() at time zone 'utc'))::genericcleansettings);
$$;

CREATE OR REPLACE FUNCTION fngenericclean_staffname(p_farmid TEXT, p_staffid INT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, ''))
    FROM genericstaff st WHERE st.genericstaffid = p_staffid AND st.farmid = p_farmid;
$$;

-- The job's money. Covered lines (contract / re-clean) are shown but not charged.
-- Before the bill the tax follows the settings; after it, the stored figure.
CREATE OR REPLACE FUNCTION fngenericclean_jobtotals(p_farmid TEXT, p_jobid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
    j  genericcleanjobs;
    s  genericcleansettings := fngenericclean_settings(p_farmid);
    v_sub NUMERIC; v_covered NUMERIC; v_extras NUMERIC; v_disc NUMERIC; v_tax NUMERIC; v_total NUMERIC;
    v_deposits NUMERIC; v_paid NUMERIC; v_balance NUMERIC; v_supplies NUMERIC;
BEGIN
    SELECT * INTO j FROM genericcleanjobs WHERE genericcleanjobid = p_jobid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT COALESCE(round(SUM(quantity * unitprice) FILTER (WHERE NOT covered), 2), 0),
           COALESCE(round(SUM(quantity * unitprice) FILTER (WHERE covered), 2), 0),
           COALESCE(round(SUM(quantity * unitprice) FILTER (WHERE isextra AND NOT covered), 2), 0)
    INTO   v_sub, v_covered, v_extras
    FROM   genericcleanjoblines WHERE genericcleanjobid = p_jobid;
    v_disc := LEAST(j.discount, v_sub);
    IF j.genericsaleid IS NOT NULL OR j.billeddate IS NOT NULL THEN
        v_tax := COALESCE(j.taxamount, 0);
    ELSE
        v_tax := round((v_sub - v_disc) * s.taxpct / 100, 2);
    END IF;
    v_total := v_sub - v_disc + v_tax;
    SELECT COALESCE(SUM(amount) FILTER (WHERE kind = 'Deposit'), 0), COALESCE(SUM(amount), 0)
    INTO   v_deposits, v_paid FROM genericcleanjobpayments WHERE genericcleanjobid = p_jobid;
    IF j.genericsaleid IS NOT NULL THEN
        SELECT sa.balance INTO v_balance FROM genericsales sa WHERE sa.genericsaleid = j.genericsaleid AND sa.farmid = p_farmid;
        v_balance := COALESCE(v_balance, 0);
    ELSIF j.billeddate IS NOT NULL OR j.status = 'Cancelled' THEN
        v_balance := 0;
    ELSE
        v_balance := GREATEST(v_total - v_paid, 0);
    END IF;
    SELECT COALESCE(round(SUM(su.quantity * COALESCE(p.costprice, 0)), 2), 0) INTO v_supplies
    FROM genericcleanjobsupplies su LEFT JOIN genericproducts p ON p.genericproductid = su.genericproductid
    WHERE su.genericcleanjobid = p_jobid;
    IF j.genericinternalusageid IS NOT NULL THEN
        SELECT COALESCE(totalcostvalue, v_supplies) INTO v_supplies FROM genericinternalusage
         WHERE genericinternalusageid = j.genericinternalusageid;
    END IF;
    RETURN jsonb_build_object(
        'subtotal', v_sub, 'covered', v_covered, 'extras', v_extras, 'discount', v_disc,
        'tax', v_tax, 'taxPct', s.taxpct, 'total', v_total,
        'deposits', v_deposits, 'paid', v_paid, 'balance', v_balance,
        'suppliesCost', COALESCE(v_supplies, 0),
        'suggestedDeposit', round(v_total * s.depositpct / 100, 2));
END;
$$;

CREATE OR REPLACE FUNCTION fngenericclean_log(p_farmid TEXT, p_jobid INT, p_from TEXT, p_to TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericcleanjobhistory (genericcleanjobid, farmid, fromstatus, tostatus, note, changedby)
    VALUES (p_jobid, p_farmid, p_from, p_to, NULLIF(btrim(p_note), ''), p_by);
$$;

CREATE OR REPLACE FUNCTION fngenericclean_lockjob(p_farmid TEXT, p_jobid INT)
RETURNS genericcleanjobs LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs;
BEGIN
    SELECT * INTO j FROM genericcleanjobs WHERE genericcleanjobid = p_jobid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Job not found.'; END IF;
    RETURN j;
END;
$$;

-- An open job can still change; a finished or cancelled one cannot.
CREATE OR REPLACE FUNCTION fngenericclean_mustbeopen(j genericcleanjobs)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF j.status = 'Completed' THEN RAISE EXCEPTION 'This job is finished and billed, so it can no longer change.'; END IF;
    IF j.status = 'Cancelled' THEN RAISE EXCEPTION 'This job is cancelled.'; END IF;
END;
$$;

-- Replace a job's crew from [{staffId, isLead}]. The first one is lead when none is marked.
CREATE OR REPLACE FUNCTION fngenericclean_setcrew(p_farmid TEXT, p_jobid INT, p_crew JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE c JSONB; v_staff INT; v_lead BOOLEAN; v_anylead BOOLEAN := FALSE; v_first INT := NULL;
BEGIN
    DELETE FROM genericcleanjobcrew WHERE genericcleanjobid = p_jobid;
    IF p_crew IS NULL OR jsonb_typeof(p_crew) <> 'array' THEN RETURN; END IF;
    FOR c IN SELECT * FROM jsonb_array_elements(p_crew) LOOP
        v_staff := NULLIF(c->>'staffId', '')::int;
        CONTINUE WHEN v_staff IS NULL;
        IF NOT EXISTS (SELECT 1 FROM genericstaff st WHERE st.genericstaffid = v_staff AND st.farmid = p_farmid AND NOT COALESCE(st.isdeleted, FALSE)) THEN
            RAISE EXCEPTION 'A cleaner on this job is not one of this company''s staff.';
        END IF;
        v_lead := COALESCE((c->>'isLead')::boolean, FALSE) AND NOT v_anylead;
        v_anylead := v_anylead OR v_lead;
        v_first := COALESCE(v_first, v_staff);
        INSERT INTO genericcleanjobcrew (genericcleanjobid, farmid, genericstaffid, islead)
        VALUES (p_jobid, p_farmid, v_staff, v_lead) ON CONFLICT DO NOTHING;
    END LOOP;
    IF NOT v_anylead AND v_first IS NOT NULL THEN
        UPDATE genericcleanjobcrew SET islead = TRUE WHERE genericcleanjobid = p_jobid AND genericstaffid = v_first;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Settings, setup, checklists
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION spgenericclean_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved',      EXISTS (SELECT 1 FROM genericcleansettings x WHERE x.farmid = p_farmid),
        'jobPrefix',  s.jobprefix, 'depositPct', s.depositpct, 'taxPct', s.taxpct,
        'startTime',  s.starttime, 'invoiceNote', s.invoicenote)
    FROM fngenericclean_settings(p_farmid) s;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_time TEXT := COALESCE(NULLIF(btrim(p_data->>'startTime'), ''), '08:00');
BEGIN
    IF v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the start time as HH:MM, for example 08:00.'; END IF;
    INSERT INTO genericcleansettings AS s (farmid, jobprefix, depositpct, taxpct, starttime, invoicenote, updatedby, updatedat)
    VALUES (p_farmid, upper(COALESCE(NULLIF(btrim(p_data->>'jobPrefix'), ''), 'CL')),
        COALESCE(NULLIF(p_data->>'depositPct', '')::numeric, 0), COALESCE(NULLIF(p_data->>'taxPct', '')::numeric, 0),
        v_time, NULLIF(btrim(p_data->>'invoiceNote'), ''), p_by, (now() at time zone 'utc'))
    ON CONFLICT (farmid) DO UPDATE SET
        jobprefix = EXCLUDED.jobprefix, depositpct = EXCLUDED.depositpct, taxpct = EXCLUDED.taxpct,
        starttime = EXCLUDED.starttime, invoicenote = EXCLUDED.invoicenote,
        updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
END;
$$;

-- The Generic records the bill needs, created once when missing: the service
-- "Cleaning extra work" (on-site extras typed by hand, no service chosen).
CREATE OR REPLACE FUNCTION spgenericclean_setup(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE v_extra INT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericclean_setup:' || p_farmid));
    SELECT genericserviceid INTO v_extra FROM genericservices
     WHERE farmid = p_farmid AND NOT isdeleted AND lower(servicename) = 'cleaning extra work' ORDER BY genericserviceid LIMIT 1;
    IF v_extra IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit)
        VALUES (p_farmid, 'Cleaning extra work', 0, TRUE, FALSE, 'Extra work agreed on site (added by the cleaning jobs)', 'Per Job')
        RETURNING genericserviceid INTO v_extra;
    END IF;
    RETURN jsonb_build_object('extraServiceId', v_extra);
END;
$$;

-- Every active service with its checklist.
CREATE OR REPLACE FUNCTION spgenericclean_services_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'serviceId', sv.genericserviceid, 'serviceName', sv.servicename, 'price', COALESCE(sv.defaultprice, 0),
        'pricingUnit', sv.pricingunit, 'durationMinutes', sv.durationminutes, 'description', sv.description,
        'tasks', COALESCE((SELECT jsonb_agg(t.task ORDER BY t.sortorder, t.genericcleantaskid) FROM genericcleantasks t
                           WHERE t.farmid = p_farmid AND t.genericserviceid = sv.genericserviceid), '[]'::jsonb))
        ORDER BY sv.servicename), '[]'::jsonb)
    FROM genericservices sv
    WHERE sv.farmid = p_farmid AND NOT sv.isdeleted AND COALESCE(sv.isactive, TRUE) AND sv.archivedat IS NULL;
$$;

-- Replace one service's checklist with the given list of tasks (["Kitchen", ...]).
CREATE OR REPLACE FUNCTION spgenericclean_tasks_save(p_farmid TEXT, p_serviceid INT, p_tasks JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericservices sv WHERE sv.genericserviceid = p_serviceid AND sv.farmid = p_farmid) THEN
        RAISE EXCEPTION 'That service is not in this company''s list.';
    END IF;
    IF p_tasks IS NULL OR jsonb_typeof(p_tasks) <> 'array' THEN RAISE EXCEPTION 'Send the checklist as a list.'; END IF;
    DELETE FROM genericcleantasks WHERE farmid = p_farmid AND genericserviceid = p_serviceid;
    INSERT INTO genericcleantasks (farmid, genericserviceid, task, sortorder)
    SELECT p_farmid, p_serviceid, btrim(t.value), t.ord::int
    FROM jsonb_array_elements_text(p_tasks) WITH ORDINALITY AS t(value, ord)
    WHERE btrim(t.value) <> '';
END;
$$;

-- ---------------------------------------------------------------------------
-- Sites
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION fngenericclean_sitejson(x genericcleansites)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'siteId', x.genericcleansiteid, 'customerId', x.genericcustomerid,
        'customerName', c.customername, 'customerPhone', c.phonenumber,
        'siteName', x.sitename, 'siteType', x.sitetype, 'address', x.address, 'landmark', x.landmark,
        'rooms', x.rooms, 'sizeNote', x.sizenote, 'accessNotes', x.accessnotes,
        'contactName', x.contactname, 'contactPhone', x.contactphone,
        'jobCount', (SELECT count(*) FROM genericcleanjobs j WHERE j.genericcleansiteid = x.genericcleansiteid AND j.status <> 'Cancelled'),
        'lastVisit', (SELECT max(j.scheduleddate) FROM genericcleanjobs j WHERE j.genericcleansiteid = x.genericcleansiteid AND j.status = 'Completed'),
        'nextVisit', (SELECT min(j.scheduleddate) FROM genericcleanjobs j WHERE j.genericcleansiteid = x.genericcleansiteid AND j.status IN ('Booked', 'InProgress')))
    FROM (SELECT 1) z
    LEFT JOIN genericcustomers c ON c.genericcustomerid = x.genericcustomerid AND c.farmid = x.farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_site_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericclean_sitejson(x) ORDER BY x.sitename), '[]'::jsonb)
    FROM genericcleansites x WHERE x.farmid = p_farmid AND NOT x.isdeleted;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_site_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id   INT := NULLIF(p_data->>'siteId', '')::int;
    v_cust INT := NULLIF(p_data->>'customerId', '')::int;
    v_name TEXT := NULLIF(btrim(p_data->>'siteName'), '');
    v_type TEXT := COALESCE(NULLIF(p_data->>'siteType', ''), 'Home');
BEGIN
    IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM genericcustomers c WHERE c.genericcustomerid = v_cust AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the client this place belongs to.';
    END IF;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give the place a name, for example "Home, East Legon" or "Head office".'; END IF;
    IF v_type NOT IN ('Home', 'Office', 'Shop', 'Church', 'School', 'Other') THEN RAISE EXCEPTION 'Unknown kind of place.'; END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericcleansites (farmid, genericcustomerid, sitename, sitetype, address, landmark, rooms, sizenote,
            accessnotes, contactname, contactphone, createdby)
        VALUES (p_farmid, v_cust, v_name, v_type, NULLIF(btrim(p_data->>'address'), ''), NULLIF(btrim(p_data->>'landmark'), ''),
            NULLIF(p_data->>'rooms', '')::int, NULLIF(btrim(p_data->>'sizeNote'), ''), NULLIF(btrim(p_data->>'accessNotes'), ''),
            NULLIF(btrim(p_data->>'contactName'), ''), NULLIF(btrim(p_data->>'contactPhone'), ''), p_by)
        RETURNING genericcleansiteid INTO v_id;
    ELSE
        UPDATE genericcleansites SET genericcustomerid = v_cust, sitename = v_name, sitetype = v_type,
            address = NULLIF(btrim(p_data->>'address'), ''), landmark = NULLIF(btrim(p_data->>'landmark'), ''),
            rooms = NULLIF(p_data->>'rooms', '')::int, sizenote = NULLIF(btrim(p_data->>'sizeNote'), ''),
            accessnotes = NULLIF(btrim(p_data->>'accessNotes'), ''), contactname = NULLIF(btrim(p_data->>'contactName'), ''),
            contactphone = NULLIF(btrim(p_data->>'contactPhone'), ''), updatedat = (now() at time zone 'utc')
        WHERE genericcleansiteid = v_id AND farmid = p_farmid AND NOT isdeleted;
        IF NOT FOUND THEN RAISE EXCEPTION 'Place not found.'; END IF;
    END IF;
    RETURN v_id;
END;
$$;

-- A place with jobs is kept (its history matters); only an unused one is removed.
CREATE OR REPLACE FUNCTION spgenericclean_site_delete(p_farmid TEXT, p_siteid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM genericcleanjobs WHERE genericcleansiteid = p_siteid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'This place has jobs, so it is kept for its history.';
    END IF;
    UPDATE genericcleansites SET isdeleted = TRUE, updatedat = (now() at time zone 'utc')
     WHERE genericcleansiteid = p_siteid AND farmid = p_farmid;
END;
$$;

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------

-- Add one line to a job (used by create and by line_save). Returns the line id.
CREATE OR REPLACE FUNCTION fngenericclean_addline(p_farmid TEXT, j genericcleanjobs, p_line JSONB, p_extra BOOLEAN, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_type  TEXT := COALESCE(NULLIF(p_line->>'lineType', ''), 'Package');
    v_svc   INT := NULLIF(p_line->>'serviceId', '')::int;
    v_desc  TEXT := NULLIF(btrim(p_line->>'description'), '');
    v_qty   NUMERIC := COALESCE(NULLIF(p_line->>'quantity', '')::numeric, 1);
    v_price NUMERIC;
    sv      genericservices;
    v_id    INT;
BEGIN
    IF v_type NOT IN ('Package', 'AddOn', 'Extra') THEN RAISE EXCEPTION 'Unknown line type.'; END IF;
    IF v_qty <= 0 THEN RAISE EXCEPTION 'Quantity must be more than zero.'; END IF;
    IF v_svc IS NOT NULL THEN
        SELECT * INTO sv FROM genericservices WHERE genericserviceid = v_svc AND farmid = p_farmid AND NOT isdeleted;
        IF NOT FOUND THEN RAISE EXCEPTION 'That service is not in this company''s list.'; END IF;
        v_desc := COALESCE(v_desc, sv.servicename);
    ELSIF v_type <> 'Extra' THEN
        RAISE EXCEPTION 'Choose the service from your service menu.';
    END IF;
    IF v_desc IS NULL THEN RAISE EXCEPTION 'Describe the extra work.'; END IF;
    v_price := COALESCE(NULLIF(p_line->>'unitPrice', '')::numeric, sv.defaultprice, 0);
    IF v_price < 0 THEN RAISE EXCEPTION 'A price cannot be negative.'; END IF;
    INSERT INTO genericcleanjoblines (genericcleanjobid, farmid, linetype, genericserviceid, description, quantity, unitprice,
        covered, isextra, createdby)
    VALUES (j.genericcleanjobid, p_farmid, v_type, v_svc, v_desc, v_qty, round(v_price, 2),
        -- A re-clean is free; under a contract the package itself is paid by the contract.
        (j.recleanofjobid IS NOT NULL) OR (j.genericsubscriptionid IS NOT NULL AND v_type = 'Package'),
        p_extra, p_by)
    RETURNING genericcleanjoblineid INTO v_id;
    -- The service's standard checklist joins the job's checklist (once per service).
    IF v_svc IS NOT NULL THEN
        INSERT INTO genericcleanjobtasks (genericcleanjobid, farmid, task, sortorder)
        SELECT j.genericcleanjobid, p_farmid, t.task,
               COALESCE((SELECT max(sortorder) FROM genericcleanjobtasks x WHERE x.genericcleanjobid = j.genericcleanjobid), 0) + t.sortorder
        FROM genericcleantasks t
        WHERE t.farmid = p_farmid AND t.genericserviceid = v_svc
          AND NOT EXISTS (SELECT 1 FROM genericcleanjobtasks x WHERE x.genericcleanjobid = j.genericcleanjobid AND lower(x.task) = lower(t.task));
    END IF;
    RETURN v_id;
END;
$$;

-- Book a job (and, with "repeat", the same job on later dates: one series).
-- p_data: customerId, siteId, subscriptionId, scheduledDate, startTime, endTime,
--         instructions, discount, recleanOfJobId, lines[], crew[], repeat {every, count}.
-- Returns the first job's id.
CREATE OR REPLACE FUNCTION spgenericclean_job_create(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    s        genericcleansettings := fngenericclean_settings(p_farmid);
    v_cust   INT := NULLIF(p_data->>'customerId', '')::int;
    v_site   INT := NULLIF(p_data->>'siteId', '')::int;
    v_sub    INT := NULLIF(p_data->>'subscriptionId', '')::int;
    v_back   INT := NULLIF(p_data->>'recleanOfJobId', '')::int;
    v_date   DATE := COALESCE(NULLIF(p_data->>'scheduledDate', '')::date, fncompany_businessdate(p_farmid));
    v_start  TEXT := NULLIF(btrim(p_data->>'startTime'), '');
    v_end    TEXT := NULLIF(btrim(p_data->>'endTime'), '');
    v_disc   NUMERIC := COALESCE(NULLIF(p_data->>'discount', '')::numeric, 0);
    v_every  TEXT := COALESCE(NULLIF(p_data->'repeat'->>'every', ''), 'None');
    v_count  INT := COALESCE(NULLIF(p_data->'repeat'->>'count', '')::int, 1);
    v_lines  JSONB := COALESCE(p_data->'lines', '[]'::jsonb);
    v_backj  genericcleanjobs;
    v_seq    INT;
    v_first  INT := NULL;
    v_id     INT;
    v_d      DATE;
    j        genericcleanjobs;
    ln       JSONB;
    i        INT;
BEGIN
    IF v_cust IS NULL OR NOT EXISTS (SELECT 1 FROM genericcustomers c WHERE c.genericcustomerid = v_cust AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the client.';
    END IF;
    IF v_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcleansites x WHERE x.genericcleansiteid = v_site
            AND x.farmid = p_farmid AND x.genericcustomerid = v_cust AND NOT x.isdeleted) THEN
        RAISE EXCEPTION 'That place does not belong to this client.';
    END IF;
    IF v_sub IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsubscriptions su WHERE su.genericsubscriptionid = v_sub
            AND su.farmid = p_farmid AND su.genericcustomerid = v_cust AND su.status IN ('Active', 'Overdue')) THEN
        RAISE EXCEPTION 'That service contract is not an active contract of this client.';
    END IF;
    IF v_back IS NOT NULL THEN
        SELECT * INTO v_backj FROM genericcleanjobs WHERE genericcleanjobid = v_back AND farmid = p_farmid;
        IF NOT FOUND OR v_backj.status <> 'Completed' OR v_backj.genericcustomerid <> v_cust THEN
            RAISE EXCEPTION 'A re-clean must point to a finished job of the same client.';
        END IF;
        v_site := COALESCE(v_site, v_backj.genericcleansiteid);
        v_every := 'None'; v_count := 1;
    END IF;
    IF v_start IS NOT NULL AND v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the start time as HH:MM.'; END IF;
    IF v_end IS NOT NULL AND v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the end time as HH:MM.'; END IF;
    IF v_start IS NOT NULL AND v_end IS NOT NULL AND v_end <= v_start THEN RAISE EXCEPTION 'The end time must be after the start time.'; END IF;
    IF v_disc < 0 THEN RAISE EXCEPTION 'A discount cannot be negative.'; END IF;
    IF jsonb_typeof(v_lines) <> 'array' OR jsonb_array_length(v_lines) = 0 THEN
        RAISE EXCEPTION 'Choose at least one service for the job.';
    END IF;
    IF v_every NOT IN ('None', 'Weekly', 'Fortnightly', 'Monthly') THEN RAISE EXCEPTION 'Repeat must be weekly, every two weeks or monthly.'; END IF;
    IF v_every = 'None' THEN v_count := 1; END IF;
    IF v_count < 1 OR v_count > 52 THEN RAISE EXCEPTION 'A job can be repeated 1 to 52 times.'; END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericclean_jobseq:' || p_farmid));
    FOR i IN 0 .. v_count - 1 LOOP
        v_d := CASE v_every WHEN 'Weekly' THEN v_date + 7 * i WHEN 'Fortnightly' THEN v_date + 14 * i
                            WHEN 'Monthly' THEN (v_date + make_interval(months => i))::date ELSE v_date END;
        SELECT COALESCE(max(jobseq), 0) + 1 INTO v_seq FROM genericcleanjobs WHERE farmid = p_farmid;
        INSERT INTO genericcleanjobs (farmid, jobseq, jobnumber, genericcustomerid, genericcleansiteid, genericsubscriptionid,
            seriesid, status, scheduleddate, starttime, endtime, instructions, discount, recleanofjobid, createdby)
        VALUES (p_farmid, v_seq, s.jobprefix || '-' || lpad(v_seq::text, 4, '0'), v_cust, v_site, v_sub,
            v_first, 'Booked', v_d, COALESCE(v_start, s.starttime), v_end, NULLIF(btrim(p_data->>'instructions'), ''),
            CASE WHEN v_back IS NOT NULL THEN 0 ELSE v_disc END, v_back, p_by)
        RETURNING * INTO j;
        v_id := j.genericcleanjobid;
        IF v_first IS NULL THEN
            v_first := v_id;
            IF v_count > 1 THEN UPDATE genericcleanjobs SET seriesid = v_id WHERE genericcleanjobid = v_id; j.seriesid := v_id; END IF;
        END IF;
        FOR ln IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
            PERFORM fngenericclean_addline(p_farmid, j, ln, FALSE, p_by);
        END LOOP;
        PERFORM fngenericclean_setcrew(p_farmid, v_id, p_data->'crew');
        PERFORM fngenericclean_log(p_farmid, v_id, NULL, 'Booked',
            CASE WHEN v_back IS NOT NULL THEN 'Re-clean of ' || v_backj.jobnumber || ' (no charge)'
                 WHEN v_count > 1 THEN 'Booked, visit ' || (i + 1) || ' of ' || v_count || ' (' || lower(v_every) || ')'
                 ELSE 'Booked' END, p_by);
    END LOOP;
    RETURN v_first;
END;
$$;

-- One row of the board / list.
CREATE OR REPLACE FUNCTION fngenericclean_jobcard(p_farmid TEXT, j genericcleanjobs)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'jobId', j.genericcleanjobid, 'jobNumber', j.jobnumber, 'status', j.status,
        'scheduledDate', j.scheduleddate, 'startTime', j.starttime, 'endTime', j.endtime,
        'customerId', j.genericcustomerid, 'customerName', c.customername, 'customerPhone', c.phonenumber,
        'siteId', j.genericcleansiteid, 'siteName', x.sitename, 'siteType', x.sitetype, 'address', x.address, 'landmark', x.landmark,
        'subscriptionId', j.genericsubscriptionid, 'seriesId', j.seriesid,
        'isReclean', j.recleanofjobid IS NOT NULL, 'billed', j.billeddate IS NOT NULL,
        'services', (SELECT string_agg(l.description, ', ' ORDER BY l.genericcleanjoblineid) FROM genericcleanjoblines l
                     WHERE l.genericcleanjobid = j.genericcleanjobid AND NOT l.isextra),
        'crew', COALESCE((SELECT jsonb_agg(jsonb_build_object('staffId', cr.genericstaffid, 'isLead', cr.islead,
                     'name', fngenericclean_staffname(p_farmid, cr.genericstaffid)) ORDER BY cr.islead DESC, cr.genericstaffid)
                   FROM genericcleanjobcrew cr WHERE cr.genericcleanjobid = j.genericcleanjobid), '[]'::jsonb),
        'tasksDone', (SELECT count(*) FILTER (WHERE t.done) FROM genericcleanjobtasks t WHERE t.genericcleanjobid = j.genericcleanjobid),
        'tasksTotal', (SELECT count(*) FROM genericcleanjobtasks t WHERE t.genericcleanjobid = j.genericcleanjobid),
        'totals', fngenericclean_jobtotals(p_farmid, j.genericcleanjobid))
    FROM (SELECT 1) z
    LEFT JOIN genericcustomers c ON c.genericcustomerid = j.genericcustomerid AND c.farmid = j.farmid
    LEFT JOIN genericcleansites x ON x.genericcleansiteid = j.genericcleansiteid;
$$;

-- Jobs scheduled between two dates (the board), plus every open job before them
-- that was never finished (so nothing is forgotten).
CREATE OR REPLACE FUNCTION spgenericclean_job_list(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericclean_jobcard(p_farmid, j) ORDER BY j.scheduleddate, j.starttime NULLS LAST, j.jobseq), '[]'::jsonb)
    FROM genericcleanjobs j
    WHERE j.farmid = p_farmid
      AND (j.scheduleddate BETWEEN p_from AND p_to
           OR (j.scheduleddate < p_from AND j.status IN ('Booked', 'InProgress')));
$$;

-- Who is busy on a day: each active staff member with that day's open/finished jobs.
CREATE OR REPLACE FUNCTION spgenericclean_crewday(p_farmid TEXT, p_date DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'staffId', st.genericstaffid, 'name', btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, '')),
        'role', st.role,
        'jobs', COALESCE((SELECT jsonb_agg(jsonb_build_object('jobId', j.genericcleanjobid, 'jobNumber', j.jobnumber,
                    'startTime', j.starttime, 'endTime', j.endtime, 'status', j.status) ORDER BY j.starttime NULLS LAST)
                FROM genericcleanjobcrew cr JOIN genericcleanjobs j ON j.genericcleanjobid = cr.genericcleanjobid
                WHERE cr.genericstaffid = st.genericstaffid AND j.farmid = p_farmid AND j.scheduleddate = p_date
                  AND j.status <> 'Cancelled'), '[]'::jsonb))
        ORDER BY st.firstname, st.lastname), '[]'::jsonb)
    FROM genericstaff st
    WHERE st.farmid = p_farmid AND NOT COALESCE(st.isdeleted, FALSE) AND COALESCE(st.isactive, TRUE);
$$;

CREATE OR REPLACE FUNCTION spgenericclean_job_get(p_farmid TEXT, p_jobid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE j genericcleanjobs;
BEGIN
    SELECT * INTO j FROM genericcleanjobs WHERE genericcleanjobid = p_jobid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    RETURN fngenericclean_jobcard(p_farmid, j) || jsonb_build_object(
        'instructions', j.instructions, 'discount', j.discount,
        'recleanOfJobId', j.recleanofjobid,
        'recleanOfJobNumber', (SELECT o.jobnumber FROM genericcleanjobs o WHERE o.genericcleanjobid = j.recleanofjobid),
        'subscriptionNumber', (SELECT su.subscriptionnumber FROM genericsubscriptions su WHERE su.genericsubscriptionid = j.genericsubscriptionid),
        'site', (SELECT fngenericclean_sitejson(x) FROM genericcleansites x WHERE x.genericcleansiteid = j.genericcleansiteid),
        'startedAt', j.startedat, 'startedBy', j.startedby, 'completedAt', j.completedat, 'completedBy', j.completedby,
        'completionNote', j.completionnote, 'saleId', j.genericsaleid,
        'receiptNumber', (SELECT sa.receiptnumber FROM genericsales sa WHERE sa.genericsaleid = j.genericsaleid),
        'billedDate', j.billeddate, 'creditApplied', j.creditapplied, 'internalUsageId', j.genericinternalusageid,
        'cancelReason', j.cancelreason, 'createdBy', j.createdby, 'createdAt', j.createdat,
        'seriesCount', (SELECT count(*) FROM genericcleanjobs sj WHERE j.seriesid IS NOT NULL AND sj.seriesid = j.seriesid),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'lineId', l.genericcleanjoblineid, 'lineType', l.linetype, 'serviceId', l.genericserviceid,
                'description', l.description, 'quantity', l.quantity, 'unitPrice', l.unitprice,
                'amount', round(l.quantity * l.unitprice, 2), 'covered', l.covered, 'isExtra', l.isextra)
                ORDER BY CASE l.linetype WHEN 'Package' THEN 1 WHEN 'AddOn' THEN 2 ELSE 3 END, l.genericcleanjoblineid)
            FROM genericcleanjoblines l WHERE l.genericcleanjobid = j.genericcleanjobid), '[]'::jsonb),
        'tasks', COALESCE((SELECT jsonb_agg(jsonb_build_object('taskId', t.genericcleanjobtaskid, 'task', t.task, 'done', t.done,
                'doneBy', t.doneby, 'doneAt', t.doneat) ORDER BY t.sortorder, t.genericcleanjobtaskid)
            FROM genericcleanjobtasks t WHERE t.genericcleanjobid = j.genericcleanjobid), '[]'::jsonb),
        'supplies', COALESCE((SELECT jsonb_agg(jsonb_build_object('supplyId', su.genericcleanjobsupplyid, 'productId', su.genericproductid,
                'productName', p.productname, 'unit', p.unitofmeasure, 'quantity', su.quantity,
                'costPrice', COALESCE(p.costprice, 0), 'currentStock', p.currentstock, 'trackInventory', p.trackinventory)
                ORDER BY su.genericcleanjobsupplyid)
            FROM genericcleanjobsupplies su LEFT JOIN genericproducts p ON p.genericproductid = su.genericproductid
            WHERE su.genericcleanjobid = j.genericcleanjobid), '[]'::jsonb),
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', pm.genericcleanjobpaymentid, 'paymentId', pm.paymentid,
                'kind', pm.kind, 'amount', pm.amount, 'method', pm.paymentmethod, 'date', pm.paymentdate,
                'reference', pm.reference, 'by', pm.createdby) ORDER BY pm.genericcleanjobpaymentid)
            FROM genericcleanjobpayments pm WHERE pm.genericcleanjobid = j.genericcleanjobid), '[]'::jsonb),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('from', h.fromstatus, 'to', h.tostatus, 'note', h.note,
                'by', h.changedby, 'at', h.changedat) ORDER BY h.genericcleanjobhistoryid)
            FROM genericcleanjobhistory h WHERE h.genericcleanjobid = j.genericcleanjobid), '[]'::jsonb),
        'recleans', COALESCE((SELECT jsonb_agg(jsonb_build_object('jobId', b.genericcleanjobid, 'jobNumber', b.jobnumber,
                'status', b.status) ORDER BY b.genericcleanjobid)
            FROM genericcleanjobs b WHERE b.recleanofjobid = j.genericcleanjobid), '[]'::jsonb));
END;
$$;

-- Change the booking: date, times, place, instructions, discount, crew.
CREATE OR REPLACE FUNCTION spgenericclean_job_update(p_farmid TEXT, p_jobid INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    j      genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
    v_start TEXT := CASE WHEN p_data ? 'startTime' THEN NULLIF(btrim(p_data->>'startTime'), '') ELSE j.starttime END;
    v_end   TEXT := CASE WHEN p_data ? 'endTime' THEN NULLIF(btrim(p_data->>'endTime'), '') ELSE j.endtime END;
    v_site  INT := CASE WHEN p_data ? 'siteId' THEN NULLIF(p_data->>'siteId', '')::int ELSE j.genericcleansiteid END;
    v_disc  NUMERIC := COALESCE(NULLIF(p_data->>'discount', '')::numeric, j.discount);
    v_date  DATE := COALESCE(NULLIF(p_data->>'scheduledDate', '')::date, j.scheduleddate);
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    IF v_start IS NOT NULL AND v_start !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the start time as HH:MM.'; END IF;
    IF v_end IS NOT NULL AND v_end !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the end time as HH:MM.'; END IF;
    IF v_start IS NOT NULL AND v_end IS NOT NULL AND v_end <= v_start THEN RAISE EXCEPTION 'The end time must be after the start time.'; END IF;
    IF v_disc < 0 THEN RAISE EXCEPTION 'A discount cannot be negative.'; END IF;
    IF j.recleanofjobid IS NOT NULL THEN v_disc := 0; END IF;
    IF v_site IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcleansites x WHERE x.genericcleansiteid = v_site
            AND x.farmid = p_farmid AND x.genericcustomerid = j.genericcustomerid AND NOT x.isdeleted) THEN
        RAISE EXCEPTION 'That place does not belong to this client.';
    END IF;
    UPDATE genericcleanjobs SET scheduleddate = v_date, starttime = v_start, endtime = v_end, genericcleansiteid = v_site,
        instructions = CASE WHEN p_data ? 'instructions' THEN NULLIF(btrim(p_data->>'instructions'), '') ELSE instructions END,
        discount = v_disc, updatedat = (now() at time zone 'utc')
    WHERE genericcleanjobid = p_jobid;
    IF p_data ? 'crew' THEN PERFORM fngenericclean_setcrew(p_farmid, p_jobid, p_data->'crew'); END IF;
    IF v_date <> j.scheduleddate THEN
        PERFORM fngenericclean_log(p_farmid, p_jobid, NULL, NULL, 'Moved from ' || to_char(j.scheduleddate, 'DD Mon YYYY')
            || ' to ' || to_char(v_date, 'DD Mon YYYY'), p_by);
    END IF;
END;
$$;

-- Add a service, add-on or extra to an open job. Added once the job has started
-- = an on-site extra (shown apart on the bill).
CREATE OR REPLACE FUNCTION spgenericclean_line_add(p_farmid TEXT, p_jobid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid); v_id INT; v_extra BOOLEAN;
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    v_extra := (j.status = 'InProgress');
    v_id := fngenericclean_addline(p_farmid, j, p_data, v_extra, p_by);
    IF v_extra THEN
        PERFORM fngenericclean_log(p_farmid, p_jobid, NULL, NULL, 'Extra added on site: '
            || (SELECT description || ' (' || trim(to_char(round(quantity * unitprice, 2), 'FM999999990.00')) || ')'
                FROM genericcleanjoblines WHERE genericcleanjoblineid = v_id), p_by);
    END IF;
    UPDATE genericcleanjobs SET updatedat = (now() at time zone 'utc') WHERE genericcleanjobid = p_jobid;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_line_delete(p_farmid TEXT, p_jobid INT, p_lineid INT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid); v_desc TEXT;
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    IF (SELECT count(*) FROM genericcleanjoblines WHERE genericcleanjobid = p_jobid) <= 1 THEN
        RAISE EXCEPTION 'A job needs at least one service. Cancel the job instead.';
    END IF;
    DELETE FROM genericcleanjoblines WHERE genericcleanjoblineid = p_lineid AND genericcleanjobid = p_jobid RETURNING description INTO v_desc;
    IF v_desc IS NULL THEN RAISE EXCEPTION 'Line not found.'; END IF;
    IF j.status = 'InProgress' THEN PERFORM fngenericclean_log(p_farmid, p_jobid, NULL, NULL, 'Removed: ' || v_desc, p_by); END IF;
END;
$$;

-- Checklist: add a task, tick it, remove it.
CREATE OR REPLACE FUNCTION spgenericclean_task_add(p_farmid TEXT, p_jobid INT, p_task TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid); v_id INT;
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    IF NULLIF(btrim(p_task), '') IS NULL THEN RAISE EXCEPTION 'Write the task.'; END IF;
    INSERT INTO genericcleanjobtasks (genericcleanjobid, farmid, task, sortorder)
    VALUES (p_jobid, p_farmid, btrim(p_task), COALESCE((SELECT max(sortorder) FROM genericcleanjobtasks WHERE genericcleanjobid = p_jobid), 0) + 1)
    RETURNING genericcleanjobtaskid INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_task_done(p_farmid TEXT, p_jobid INT, p_taskid INT, p_done BOOLEAN, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    UPDATE genericcleanjobtasks SET done = p_done,
        doneby = CASE WHEN p_done THEN p_by END, doneat = CASE WHEN p_done THEN (now() at time zone 'utc') END
    WHERE genericcleanjobtaskid = p_taskid AND genericcleanjobid = p_jobid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Task not found.'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_task_delete(p_farmid TEXT, p_jobid INT, p_taskid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    DELETE FROM genericcleanjobtasks WHERE genericcleanjobtaskid = p_taskid AND genericcleanjobid = p_jobid;
END;
$$;

-- Supplies used: add (or add to) a stock item, or remove it. Stock moves only
-- when the job is finished.
CREATE OR REPLACE FUNCTION spgenericclean_supply_save(p_farmid TEXT, p_jobid INT, p_productid INT, p_quantity NUMERIC, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid); p genericproducts;
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid AND farmid = p_farmid AND NOT isdeleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'Choose a supply from your stock list.'; END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Enter how much was used.'; END IF;
    UPDATE genericcleanjobsupplies SET quantity = p_quantity WHERE genericcleanjobid = p_jobid AND genericproductid = p_productid;
    IF NOT FOUND THEN
        INSERT INTO genericcleanjobsupplies (genericcleanjobid, farmid, genericproductid, quantity, createdby)
        VALUES (p_jobid, p_farmid, p_productid, p_quantity, p_by);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericclean_supply_delete(p_farmid TEXT, p_jobid INT, p_supplyid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    DELETE FROM genericcleanjobsupplies WHERE genericcleanjobsupplyid = p_supplyid AND genericcleanjobid = p_jobid;
END;
$$;

-- Start the job (the crew is on site).
CREATE OR REPLACE FUNCTION spgenericclean_job_start(p_farmid TEXT, p_jobid INT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
BEGIN
    IF j.status <> 'Booked' THEN RAISE EXCEPTION 'Only a booked job can be started.'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericcleanjobcrew WHERE genericcleanjobid = p_jobid) THEN
        RAISE EXCEPTION 'Assign at least one cleaner before starting the job.';
    END IF;
    UPDATE genericcleanjobs SET status = 'InProgress', startedat = (now() at time zone 'utc'), startedby = p_by,
        statuschangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE genericcleanjobid = p_jobid;
    PERFORM fngenericclean_log(p_farmid, p_jobid, 'Booked', 'InProgress', 'Job started', p_by);
END;
$$;

-- Cancel a job that is not finished. Deposits stay as the client's credit
-- (used on the next bill, or refunded from Customer balances).
CREATE OR REPLACE FUNCTION spgenericclean_job_cancel(p_farmid TEXT, p_jobid INT, p_reason TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE j genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid); v_dep NUMERIC;
BEGIN
    PERFORM fngenericclean_mustbeopen(j);
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Give the reason for cancelling.'; END IF;
    SELECT COALESCE(SUM(amount), 0) INTO v_dep FROM genericcleanjobpayments WHERE genericcleanjobid = p_jobid;
    UPDATE genericcleanjobs SET status = 'Cancelled', cancelreason = btrim(p_reason),
        statuschangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE genericcleanjobid = p_jobid;
    PERFORM fngenericclean_log(p_farmid, p_jobid, j.status, 'Cancelled', btrim(p_reason)
        || CASE WHEN v_dep > 0 THEN '. Deposit ' || trim(to_char(v_dep, 'FM999999990.00')) || ' stays as the client''s credit' ELSE '' END, p_by);
END;
$$;

-- Finish the job: post the supplies used (Internal Use: stock down, cost to P&L),
-- then bill it as one Generic sale, approved here, deposits applied from the
-- client's credit. All or nothing.
CREATE OR REPLACE FUNCTION spgenericclean_job_complete(p_farmid TEXT, p_jobid INT, p_note TEXT, p_by TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    j        genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
    ids      JSONB := spgenericclean_setup(p_farmid);
    t        JSONB;
    v_items  JSONB;
    v_sale   INT := NULL;
    v_iu     INT := NULL;
    v_credit NUMERIC := 0;
    v_avail  NUMERIC;
    v_total  NUMERIC;
    v_date   DATE := fncompany_businessdate(p_farmid);
    v_before NUMERIC;
    v_after  NUMERIC;
    v_open   INT;
BEGIN
    IF j.status NOT IN ('Booked', 'InProgress') THEN RAISE EXCEPTION 'Only an open job can be finished.'; END IF;
    IF j.status = 'Booked' AND NOT EXISTS (SELECT 1 FROM genericcleanjobcrew WHERE genericcleanjobid = p_jobid) THEN
        RAISE EXCEPTION 'Assign at least one cleaner before finishing the job.';
    END IF;
    SELECT count(*) INTO v_open FROM genericcleanjobtasks WHERE genericcleanjobid = p_jobid AND NOT done;
    IF v_open > 0 AND NULLIF(btrim(p_note), '') IS NULL THEN
        RAISE EXCEPTION '% checklist task(s) are not ticked. Tick them, or write a note saying why.', v_open;
    END IF;

    -- Supplies used -> one posted Internal Use record.
    IF EXISTS (SELECT 1 FROM genericcleanjobsupplies WHERE genericcleanjobid = p_jobid) THEN
        v_iu := spgenericinternalusage_insert(
            p_farmid => p_farmid, p_usagedate => v_date::timestamp, p_category => 'Other',
            p_reason => 'Cleaning supplies used on job ' || j.jobnumber, p_recipientname => j.jobnumber,
            p_responsiblestaffid => (SELECT genericstaffid FROM genericcleanjobcrew WHERE genericcleanjobid = p_jobid ORDER BY islead DESC LIMIT 1),
            p_staffcount => NULL, p_notes => 'Cleaning job ' || j.jobnumber,
            p_itemsjson => (SELECT json_agg(json_build_object('genericProductId', su.genericproductid, 'entryQuantity', su.quantity,
                                'entryUnitCost', 0, 'itemNotes', j.jobnumber))::text
                            FROM genericcleanjobsupplies su WHERE su.genericcleanjobid = p_jobid),
            p_createdby => p_by);
        PERFORM spgenericinternalusage_post(v_iu, p_farmid, p_by);
    END IF;

    t := fngenericclean_jobtotals(p_farmid, p_jobid);
    v_total := (t->>'total')::numeric;

    IF v_total > 0 THEN
        -- Each charged line; the job discount is shared over them in proportion,
        -- the last line taking the rounding.
        WITH ln AS (
            SELECT l.*, round(l.quantity * l.unitprice, 2) AS amt,
                   row_number() OVER (ORDER BY l.genericcleanjoblineid DESC) AS rn
            FROM genericcleanjoblines l
            WHERE l.genericcleanjobid = p_jobid AND NOT l.covered AND l.unitprice > 0
        ), g AS (SELECT SUM(amt) AS gsum FROM ln),
        d AS (
            SELECT ln.*, g.gsum, (t->>'discount')::numeric AS gdisc FROM ln, g
        ), d2 AS (
            SELECT d.*,
                   CASE WHEN d.gsum = 0 THEN 0
                        WHEN d.rn = 1 THEN d.gdisc - COALESCE((SELECT SUM(round(x.gdisc * x.amt / x.gsum, 2)) FROM d x WHERE x.rn > 1), 0)
                        ELSE round(d.gdisc * d.amt / d.gsum, 2) END AS ldisc
            FROM d
        )
        SELECT jsonb_agg(jsonb_build_object(
                 'itemtype', 'Service',
                 'genericproductid', NULL,
                 'genericserviceid', COALESCE(genericserviceid, (ids->>'extraServiceId')::int),
                 'description', description, 'quantity', quantity, 'unitprice', unitprice,
                 'discountamount', ldisc, 'costamount', NULL,
                 'notes', j.jobnumber, 'unitfactor', 1) ORDER BY genericcleanjoblineid)
        INTO v_items FROM d2;

        -- Deposits wait as the client's credit; use them (no more than is still there).
        SELECT c.currentbalance INTO v_before FROM genericcustomers c
         WHERE c.genericcustomerid = j.genericcustomerid AND c.farmid = p_farmid FOR UPDATE;
        v_before := COALESCE(v_before, 0);
        v_avail  := GREATEST(-v_before, 0);
        v_credit := LEAST((t->>'deposits')::numeric, v_avail, v_total);

        v_sale := spgenericsale_insert(
            p_farmid => p_farmid, p_saledate => v_date::timestamp, p_genericcustomerid => j.genericcustomerid,
            p_salestype => 'CustomerSale', p_saleschannel => 'Cleaning', p_headerdiscountamount => 0,
            p_taxamount => (t->>'tax')::numeric, p_amountpaid => 0, p_paymentmethod => 'Credit',
            p_genericcashaccountid => NULL, p_receiptnumber => j.jobnumber,
            p_notes => 'Cleaning job ' || j.jobnumber, p_createdby => p_by, p_items => v_items,
            p_applycreditamount => v_credit, p_taxinclusive => FALSE);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);

        -- The client now owes the bill less the credit used: balance before + total.
        -- (The Generic sale approval has counted the credit used twice; correct only
        -- what is actually off, so nothing is added once that approval is fixed.)
        SELECT c.currentbalance INTO v_after FROM genericcustomers c
         WHERE c.genericcustomerid = j.genericcustomerid AND c.farmid = p_farmid;
        IF v_after > v_before + v_total THEN
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid,
                debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, j.genericcustomerid, v_date::timestamp, 'AdjustmentCredit', v_sale,
                0, v_after - (v_before + v_total), v_before + v_total,
                'Deposit on cleaning job ' || j.jobnumber || ' already taken off this bill', p_by);
            UPDATE genericcustomers SET currentbalance = v_before + v_total, updatedat = (now() at time zone 'utc')
             WHERE genericcustomerid = j.genericcustomerid AND farmid = p_farmid;
        END IF;
    END IF;

    UPDATE genericcleanjobs SET status = 'Completed', genericsaleid = v_sale, taxamount = (t->>'tax')::numeric,
        billedtotal = v_total, creditapplied = v_credit, billeddate = v_date, genericinternalusageid = v_iu,
        completedat = (now() at time zone 'utc'), completedby = p_by, completionnote = NULLIF(btrim(p_note), ''),
        startedat = COALESCE(startedat, (now() at time zone 'utc')), startedby = COALESCE(startedby, p_by),
        statuschangedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc')
    WHERE genericcleanjobid = p_jobid;
    PERFORM fngenericclean_log(p_farmid, p_jobid, j.status, 'Completed',
        'Finished and billed ' || trim(to_char(v_total, 'FM999999990.00'))
        || CASE WHEN v_credit > 0 THEN ', deposit applied ' || trim(to_char(v_credit, 'FM999999990.00')) ELSE '' END
        || CASE WHEN v_total = 0 THEN ' (no charge)' ELSE '' END
        || COALESCE('. ' || NULLIF(btrim(p_note), ''), ''), p_by);
    RETURN jsonb_build_object('saleId', v_sale, 'total', v_total, 'creditApplied', v_credit, 'internalUsageId', v_iu);
END;
$$;

-- Take money on a job. Before it is finished it is a deposit (kept as the client's
-- credit until the bill); after it, a payment on the bill.
CREATE OR REPLACE FUNCTION spgenericclean_job_pay(p_farmid TEXT, p_jobid INT, p_amount NUMERIC, p_method TEXT,
    p_date DATE, p_cashaccountid INT, p_reference TEXT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    j       genericcleanjobs := fngenericclean_lockjob(p_farmid, p_jobid);
    v_bal   NUMERIC;
    v_alloc JSONB := '[]'::jsonb;
    v_pay   INT;
    v_kind  TEXT;
    v_amt   NUMERIC := round(p_amount, 2);
BEGIN
    IF j.status = 'Cancelled' THEN RAISE EXCEPTION 'This job is cancelled.'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.'; END IF;
    IF p_cashaccountid IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts ca WHERE ca.genericcashaccountid = p_cashaccountid AND ca.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose where the money went (cash account).';
    END IF;
    IF j.status = 'Completed' THEN
        IF j.genericsaleid IS NULL THEN RAISE EXCEPTION 'This job had no charge.'; END IF;
        SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = j.genericsaleid AND farmid = p_farmid;
        IF COALESCE(v_bal, 0) <= 0 THEN RAISE EXCEPTION 'The bill is already paid in full.'; END IF;
        IF v_amt > v_bal THEN
            RAISE EXCEPTION 'Only % is owed on this job.', trim(to_char(v_bal, 'FM999999990.00'));
        END IF;
        v_alloc := jsonb_build_array(jsonb_build_object('saleid', j.genericsaleid, 'amount', v_amt));
        v_kind := 'Payment';
    ELSE
        v_kind := 'Deposit';
    END IF;
    v_pay := spgenericcustomerpayment_record(
        p_farmid => p_farmid, p_customerid => j.genericcustomerid, p_amount => v_amt, p_allocations => v_alloc,
        p_paymentmethod => COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
        p_paymentdate => COALESCE(p_date, fncompany_businessdate(p_farmid))::timestamp,
        p_cashaccountid => p_cashaccountid, p_reference => NULLIF(btrim(p_reference), ''),
        p_notes => CASE WHEN v_kind = 'Deposit' THEN 'Deposit on cleaning job ' ELSE 'Payment on cleaning job ' END || j.jobnumber,
        p_createdby => p_by);
    INSERT INTO genericcleanjobpayments (genericcleanjobid, farmid, paymentid, kind, amount, paymentmethod, paymentdate, reference, createdby)
    VALUES (p_jobid, p_farmid, v_pay, v_kind, v_amt, COALESCE(NULLIF(btrim(p_method), ''), 'Cash'),
        COALESCE(p_date, fncompany_businessdate(p_farmid)), NULLIF(btrim(p_reference), ''), p_by);
    PERFORM fngenericclean_log(p_farmid, p_jobid, NULL, NULL,
        v_kind || ' ' || trim(to_char(v_amt, 'FM999999990.00')) || ' (' || COALESCE(NULLIF(btrim(p_method), ''), 'Cash') || ')', p_by);
    RETURN v_pay;
END;
$$;

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericclean_reports(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH jt AS (
        SELECT j.*, fngenericclean_jobtotals(p_farmid, j.genericcleanjobid) AS t
        FROM genericcleanjobs j WHERE j.farmid = p_farmid
    ), done AS (
        SELECT * FROM jt WHERE status = 'Completed' AND billeddate BETWEEN p_from AND p_to
    )
    SELECT jsonb_build_object(
        'summary', jsonb_build_object(
            'booked',    (SELECT count(*) FROM jt WHERE scheduleddate BETWEEN p_from AND p_to AND status <> 'Cancelled'),
            'completed', (SELECT count(*) FROM done),
            'cancelled', (SELECT count(*) FROM jt WHERE status = 'Cancelled' AND scheduleddate BETWEEN p_from AND p_to),
            'open',      (SELECT count(*) FROM jt WHERE status IN ('Booked', 'InProgress') AND scheduleddate <= p_to),
            'overdue',   (SELECT count(*) FROM jt WHERE status IN ('Booked', 'InProgress') AND scheduleddate < fncompany_businessdate(p_farmid)),
            'billed',    (SELECT COALESCE(SUM(billedtotal), 0) FROM done),
            'revenue',   (SELECT COALESCE(SUM(billedtotal - COALESCE(taxamount, 0)), 0) FROM done),
            'supplies',  (SELECT COALESCE(SUM((t->>'suppliesCost')::numeric), 0) FROM done),
            'covered',   (SELECT COALESCE(SUM((t->>'covered')::numeric), 0) FROM done),
            'recleans',  (SELECT count(*) FROM jt WHERE recleanofjobid IS NOT NULL AND scheduleddate BETWEEN p_from AND p_to),
            'owed',      (SELECT COALESCE(SUM((t->>'balance')::numeric), 0) FROM jt WHERE status = 'Completed')),
        'crew', (SELECT COALESCE(jsonb_agg(m ORDER BY (m->>'jobs')::int DESC), '[]'::jsonb) FROM (
            SELECT jsonb_build_object('staffId', cr.genericstaffid, 'name', fngenericclean_staffname(p_farmid, cr.genericstaffid),
                     'jobs', count(*), 'led', count(*) FILTER (WHERE cr.islead),
                     'value', round(SUM(d.billedtotal - COALESCE(d.taxamount, 0)), 2),
                     'recleans', (SELECT count(*) FROM jt r JOIN genericcleanjobcrew rc ON rc.genericcleanjobid = r.recleanofjobid
                                  WHERE rc.genericstaffid = cr.genericstaffid AND r.scheduleddate BETWEEN p_from AND p_to)) AS m
            FROM done d JOIN genericcleanjobcrew cr ON cr.genericcleanjobid = d.genericcleanjobid
            GROUP BY cr.genericstaffid) y),
        'services', (SELECT COALESCE(jsonb_agg(sv ORDER BY (sv->>'value')::numeric DESC), '[]'::jsonb) FROM (
            SELECT jsonb_build_object('description', l.description, 'jobs', count(DISTINCT d.genericcleanjobid),
                     'value', round(SUM(CASE WHEN l.covered THEN 0 ELSE l.quantity * l.unitprice END), 2),
                     'covered', count(*) FILTER (WHERE l.covered)) AS sv
            FROM done d JOIN genericcleanjoblines l ON l.genericcleanjobid = d.genericcleanjobid
            GROUP BY l.description) z),
        'jobs', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'jobId', d.genericcleanjobid, 'jobNumber', d.jobnumber, 'billedDate', d.billeddate,
                     'customerName', c.customername, 'siteName', x.sitename,
                     'revenue', d.billedtotal - COALESCE(d.taxamount, 0), 'supplies', (d.t->>'suppliesCost')::numeric,
                     'margin', d.billedtotal - COALESCE(d.taxamount, 0) - (d.t->>'suppliesCost')::numeric,
                     'balance', (d.t->>'balance')::numeric, 'isReclean', d.recleanofjobid IS NOT NULL)
                     ORDER BY d.billeddate DESC, d.genericcleanjobid DESC), '[]'::jsonb)
                 FROM done d LEFT JOIN genericcustomers c ON c.genericcustomerid = d.genericcustomerid
                 LEFT JOIN genericcleansites x ON x.genericcleansiteid = d.genericcleansiteid),
        'balances', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                     'jobId', b.genericcleanjobid, 'jobNumber', b.jobnumber, 'customerName', c.customername,
                     'customerPhone', c.phonenumber, 'billedDate', b.billeddate, 'total', b.billedtotal,
                     'balance', (b.t->>'balance')::numeric) ORDER BY b.billeddate), '[]'::jsonb)
                 FROM jt b LEFT JOIN genericcustomers c ON c.genericcustomerid = b.genericcustomerid
                 WHERE b.status = 'Completed' AND (b.t->>'balance')::numeric > 0));
$$;
