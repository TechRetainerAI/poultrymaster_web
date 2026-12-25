-- =============================================================================
-- 736_Winchester_GenericSoftwareLifecycle.postgres.sql
--
-- Generic "SaaS / software company", Group 2 of the plan in SaaS.md: Onboarding,
-- Licences and Agreements. Needs 735.
--
--   Onboarding = genericsoftwareonboardings, with steps copied from a checklist
--                (genericsoftwarechecklists, or the built-in one) and training sessions.
--   Licences   = genericsoftwarelicences. The key is made here, at random. The stage
--                (Active, Ending soon, Ended...) is worked out from the dates, never stored.
--                A blocked licence is a RECORD: no software reads it yet.
--   Agreements = genericsoftwareagreements, from reusable templates. Staff agreements are
--                kept apart (p_staff) so they can follow the Staff permission.
--
-- Moves no money: an agreement's value is only written down.
-- The only object replaced is our own fngenericsoftware_health (735), which now also
-- looks at licences and agreements. Run 735 before this file, always.
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericsoftwarenumbers (
    farmid           TEXT PRIMARY KEY,
    onboardingprefix TEXT NOT NULL DEFAULT 'ON',
    licenceprefix    TEXT NOT NULL DEFAULT 'LIC',
    agreementprefix  TEXT NOT NULL DEFAULT 'AG',
    updatedby        TEXT,
    updatedat        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarenumbers CHECK (onboardingprefix ~ '^[A-Z0-9]{1,8}$' AND licenceprefix ~ '^[A-Z0-9]{1,8}$' AND agreementprefix ~ '^[A-Z0-9]{1,8}$')
);

CREATE TABLE IF NOT EXISTS genericsoftwarechecklists (
    genericsoftwarechecklistid SERIAL PRIMARY KEY,
    farmid                     TEXT NOT NULL,
    checklistname              TEXT NOT NULL,
    genericsoftwareproductid   INT REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE SET NULL,
    steps                      JSONB NOT NULL,      -- [{"title":"Welcome call","days":1,"kind":null}]; days after the start
    updatedby                  TEXT,
    updatedat                  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarechecklists ON genericsoftwarechecklists (farmid, lower(checklistname));

CREATE TABLE IF NOT EXISTS genericsoftwareagreementtemplates (
    genericsoftwareagreementtemplateid SERIAL PRIMARY KEY,
    farmid         TEXT NOT NULL,
    templatename   TEXT NOT NULL,
    agreementtype  TEXT NOT NULL,
    body           TEXT NOT NULL,
    months         INT,                -- usual length; NULL = no end
    renews         BOOLEAN NOT NULL DEFAULT FALSE,
    noticedays     INT NOT NULL DEFAULT 0,
    updatedby      TEXT,
    updatedat      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareagreementtemplates CHECK ((months IS NULL OR months BETWEEN 1 AND 600) AND noticedays BETWEEN 0 AND 3650)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareagreementtemplates ON genericsoftwareagreementtemplates (farmid, lower(templatename));

CREATE TABLE IF NOT EXISTS genericsoftwareagreements (
    genericsoftwareagreementid SERIAL PRIMARY KEY,
    farmid              TEXT NOT NULL,
    agreementseq        INT NOT NULL,
    agreementnumber     TEXT NOT NULL,
    agreementtype       TEXT NOT NULL,
    title               TEXT NOT NULL,
    isstaff             BOOLEAN NOT NULL DEFAULT FALSE,
    genericcustomerid   INT,
    genericstaffid      INT,
    partyname           TEXT,               -- another party: a reseller, a contractor
    partycontact        TEXT,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    startdate           DATE NOT NULL,
    enddate             DATE,
    agreementvalue      NUMERIC(18,2),
    renews              BOOLEAN NOT NULL DEFAULT FALSE,
    renewmonths         INT,
    noticedays          INT NOT NULL DEFAULT 0,
    body                TEXT,               -- may hold {{client}}, {{start}}...
    signedbody          TEXT,               -- the words as they stood when it was signed
    stage               TEXT NOT NULL DEFAULT 'Draft',
    senton              DATE,
    signedon            DATE,
    signedbythem        TEXT,
    signedbyus          TEXT,
    files               JSONB NOT NULL DEFAULT '[]'::jsonb,
    createdby           TEXT,
    createdat           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareagreements_type  CHECK (agreementtype IN ('Service', 'OrderForm', 'Nda', 'SupportTerms', 'DataProtection', 'Maintenance', 'Reseller', 'Staff')),
    CONSTRAINT ck_genericsoftwareagreements_staff CHECK (isstaff = (agreementtype = 'Staff')),
    CONSTRAINT ck_genericsoftwareagreements_party CHECK (num_nonnulls(genericcustomerid, genericstaffid, partyname) = 1),
    CONSTRAINT ck_genericsoftwareagreements_stage CHECK (stage IN ('Draft', 'Sent', 'Signed', 'Ended', 'Cancelled')),
    CONSTRAINT ck_genericsoftwareagreements_dates CHECK (enddate IS NULL OR enddate >= startdate),
    CONSTRAINT ck_genericsoftwareagreements_renew CHECK (NOT renews OR (enddate IS NOT NULL AND renewmonths BETWEEN 1 AND 120)),
    CONSTRAINT ck_genericsoftwareagreements_num   CHECK (noticedays BETWEEN 0 AND 3650 AND (agreementvalue IS NULL OR agreementvalue >= 0))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareagreements_seq ON genericsoftwareagreements (farmid, agreementseq);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareagreements_customer ON genericsoftwareagreements (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericsoftwarelicences (
    genericsoftwarelicenceid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    licenceseq               INT NOT NULL,
    licencenumber            TEXT NOT NULL,
    genericcustomerid        INT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    genericserviceid         INT,
    licencekey               TEXT NOT NULL,
    istrial                  BOOLEAN NOT NULL DEFAULT FALSE,
    startdate                DATE NOT NULL,
    enddate                  DATE,               -- NULL = no end
    maxusers                 INT,
    maxdevices               INT,
    maxbranches              INT,
    isblocked                BOOLEAN NOT NULL DEFAULT FALSE,
    blockedreason            TEXT,
    notes                    TEXT,
    createdby                TEXT,
    createdat                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarelicences_dates CHECK (enddate IS NULL OR enddate >= startdate),
    CONSTRAINT ck_genericsoftwarelicences_trial CHECK (NOT istrial OR enddate IS NOT NULL),
    CONSTRAINT ck_genericsoftwarelicences_max   CHECK (COALESCE(maxusers, 1) > 0 AND COALESCE(maxdevices, 1) > 0 AND COALESCE(maxbranches, 1) > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarelicences_seq ON genericsoftwarelicences (farmid, licenceseq);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarelicences_key ON genericsoftwarelicences (licencekey);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarelicences_customer ON genericsoftwarelicences (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericsoftwarelicencedevices (
    genericsoftwarelicencedeviceid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericsoftwarelicenceid INT NOT NULL REFERENCES genericsoftwarelicences (genericsoftwarelicenceid) ON DELETE CASCADE,
    kind                     TEXT NOT NULL DEFAULT 'Device',
    devicename               TEXT NOT NULL,
    addedon                  DATE NOT NULL,
    addedby                  TEXT,
    removedon                DATE,
    removedby                TEXT,
    CONSTRAINT ck_genericsoftwarelicencedevices_kind CHECK (kind IN ('Device', 'Address'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarelicencedevices ON genericsoftwarelicencedevices (genericsoftwarelicenceid);

CREATE TABLE IF NOT EXISTS genericsoftwareonboardings (
    genericsoftwareonboardingid SERIAL PRIMARY KEY,
    farmid                     TEXT NOT NULL,
    onboardingseq              INT NOT NULL,
    onboardingnumber           TEXT NOT NULL,
    genericcustomerid          INT NOT NULL,
    genericsoftwareproductid   INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    genericsoftwareagreementid INT REFERENCES genericsoftwareagreements (genericsoftwareagreementid) ON DELETE SET NULL,
    genericsoftwarelicenceid   INT REFERENCES genericsoftwarelicences (genericsoftwarelicenceid) ON DELETE SET NULL,
    managerstaffid             INT,
    startdate                  DATE NOT NULL,
    targetdate                 DATE NOT NULL,
    golivedate                 DATE,
    signedoffon                DATE,
    signedoffby                TEXT,
    stage                      TEXT NOT NULL DEFAULT 'InProgress',
    blockedreason              TEXT,        -- not empty = blocked
    notes                      TEXT,
    createdby                  TEXT,
    createdat                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareonboardings_stage CHECK (stage IN ('InProgress', 'Live', 'Finished', 'Cancelled')),
    CONSTRAINT ck_genericsoftwareonboardings_dates CHECK (targetdate >= startdate)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareonboardings_seq ON genericsoftwareonboardings (farmid, onboardingseq);
-- One running onboarding per client and product.
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareonboardings_open ON genericsoftwareonboardings (genericcustomerid, genericsoftwareproductid) WHERE stage IN ('InProgress', 'Live');

CREATE TABLE IF NOT EXISTS genericsoftwareonboardingsteps (
    genericsoftwareonboardingstepid SERIAL PRIMARY KEY,
    farmid                      TEXT NOT NULL,
    genericsoftwareonboardingid INT NOT NULL REFERENCES genericsoftwareonboardings (genericsoftwareonboardingid) ON DELETE CASCADE,
    sortorder                   INT NOT NULL,
    title                       TEXT NOT NULL,
    stepkind                    TEXT,        -- GoLive / SignOff: ticked by those buttons
    staffid                     INT,
    duedate                     DATE,
    state                       TEXT NOT NULL DEFAULT 'Open',
    doneon                      DATE,
    doneby                      TEXT,
    notes                       TEXT,
    files                       JSONB NOT NULL DEFAULT '[]'::jsonb,
    CONSTRAINT ck_genericsoftwareonboardingsteps_state CHECK (state IN ('Open', 'Done', 'Skipped')),
    CONSTRAINT ck_genericsoftwareonboardingsteps_kind  CHECK (stepkind IS NULL OR stepkind IN ('GoLive', 'SignOff'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareonboardingsteps ON genericsoftwareonboardingsteps (genericsoftwareonboardingid, sortorder);

CREATE TABLE IF NOT EXISTS genericsoftwaretrainings (
    genericsoftwaretrainingid   SERIAL PRIMARY KEY,
    farmid                      TEXT NOT NULL,
    genericsoftwareonboardingid INT NOT NULL REFERENCES genericsoftwareonboardings (genericsoftwareonboardingid) ON DELETE CASCADE,
    trainingdate                DATE NOT NULL,
    topic                       TEXT NOT NULL,
    trainerstaffid              INT,
    trainermode                 TEXT NOT NULL DEFAULT 'InPerson',
    attendees                   TEXT,
    notes                       TEXT,
    createdby                   TEXT,
    CONSTRAINT ck_genericsoftwaretrainings_mode CHECK (trainermode IN ('InPerson', 'Online'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretrainings ON genericsoftwaretrainings (genericsoftwareonboardingid);

-- One history for the three kinds of record.
CREATE TABLE IF NOT EXISTS genericsoftwarehistory (
    genericsoftwarehistoryid BIGSERIAL PRIMARY KEY,
    farmid     TEXT NOT NULL,
    recordkind TEXT NOT NULL,
    recordid   INT NOT NULL,
    action     TEXT NOT NULL,
    note       TEXT,
    changedby  TEXT,
    changedat  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarehistory_kind CHECK (recordkind IN ('Onboarding', 'Licence', 'Agreement'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarehistory ON genericsoftwarehistory (farmid, recordkind, recordid);

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_prefix(p_farmid TEXT, p_kind TEXT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT CASE p_kind WHEN 'Onboarding' THEN n.onboardingprefix WHEN 'Licence' THEN n.licenceprefix ELSE n.agreementprefix END
                     FROM genericsoftwarenumbers n WHERE n.farmid = p_farmid),
                    CASE p_kind WHEN 'Onboarding' THEN 'ON' WHEN 'Licence' THEN 'LIC' ELSE 'AG' END);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_log(p_farmid TEXT, p_kind TEXT, p_id INT, p_action TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericsoftwarehistory (farmid, recordkind, recordid, action, note, changedby)
    VALUES (p_farmid, p_kind, p_id, p_action, NULLIF(btrim(p_note), ''), p_by);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_historyjson(p_farmid TEXT, p_kind TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('action', h.action, 'note', h.note, 'by', h.changedby, 'at', h.changedat) ORDER BY h.genericsoftwarehistoryid DESC), '[]'::jsonb)
    FROM genericsoftwarehistory h WHERE h.farmid = p_farmid AND h.recordkind = p_kind AND h.recordid = p_id;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_clientname(p_farmid TEXT, p_id INT)
RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = p_id AND c.farmid = p_farmid; $$;

CREATE OR REPLACE FUNCTION fngenericsoftware_productname(p_farmid TEXT, p_id INT)
RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = p_id AND p.farmid = p_farmid; $$;

-- A random key: 16 characters from 32 that cannot be mixed up (no 0, 1, I, O).
CREATE OR REPLACE FUNCTION fngenericsoftware_newkey()
RETURNS TEXT LANGUAGE plpgsql VOLATILE AS $$
DECLARE a CONSTANT TEXT := '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; b BYTEA; k TEXT;
BEGIN
    LOOP
        -- The last 6 bytes of a random uuid are all random; three of them give 18.
        b := substring(uuid_send(gen_random_uuid()) FROM 11) || substring(uuid_send(gen_random_uuid()) FROM 11) || substring(uuid_send(gen_random_uuid()) FROM 11);
        SELECT string_agg(substr(a, get_byte(b, i) % 32 + 1, 1) || CASE WHEN i IN (3, 7, 11) THEN '-' ELSE '' END, '' ORDER BY i) INTO k FROM generate_series(0, 15) i;
        EXIT WHEN NOT EXISTS (SELECT 1 FROM genericsoftwarelicences WHERE licencekey = k);
    END LOOP;
    RETURN k;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_licencestage(l genericsoftwarelicences)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN l.isblocked THEN 'Blocked'
        WHEN l.enddate < d.today THEN 'Ended'
        WHEN l.startdate > d.today THEN 'NotStarted'
        WHEN l.enddate <= d.today + (fngenericsoftware_settings(l.farmid)).warndays THEN 'EndingSoon'
        WHEN l.istrial THEN 'Trial'
        ELSE 'Active' END
    FROM (SELECT fncompany_businessdate(l.farmid) AS today) d;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_licencejson(l genericsoftwarelicences)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'licenceId', l.genericsoftwarelicenceid, 'number', l.licencenumber, 'customerId', l.genericcustomerid, 'customerName', fngenericsoftware_clientname(l.farmid, l.genericcustomerid),
        'productId', l.genericsoftwareproductid, 'productName', fngenericsoftware_productname(l.farmid, l.genericsoftwareproductid), 'serviceId', l.genericserviceid,
        'planName', (SELECT v.servicename FROM genericservices v WHERE v.genericserviceid = l.genericserviceid AND v.farmid = l.farmid),
        'key', l.licencekey, 'isTrial', l.istrial, 'startDate', l.startdate, 'endDate', l.enddate, 'daysLeft', l.enddate - fncompany_businessdate(l.farmid),
        'maxUsers', l.maxusers, 'maxDevices', l.maxdevices, 'maxBranches', l.maxbranches, 'isBlocked', l.isblocked, 'blockedReason', l.blockedreason, 'notes', l.notes,
        'stage', fngenericsoftware_licencestage(l),
        'devicesInUse', (SELECT count(*) FROM genericsoftwarelicencedevices d WHERE d.genericsoftwarelicenceid = l.genericsoftwarelicenceid AND d.removedon IS NULL AND d.kind = 'Device'));
$$;

-- The end of the running term. One that renews by itself moves on by its renewal months.
CREATE OR REPLACE FUNCTION fngenericsoftware_termend(a genericsoftwareagreements)
RETURNS DATE LANGUAGE plpgsql STABLE AS $$
DECLARE v_today DATE := fncompany_businessdate(a.farmid); v DATE := a.enddate; n INT := 0;
BEGIN
    IF a.enddate IS NULL OR NOT a.renews OR a.stage <> 'Signed' THEN RETURN a.enddate; END IF;
    WHILE v < v_today AND n < 2000 LOOP
        n := n + 1;
        v := (a.enddate + make_interval(months => n * a.renewmonths))::date;   -- from the first end, so 31 Jan does not drift
    END LOOP;
    RETURN v;
END;
$$;

-- Draft | Sent | Signed (starts later) | Active | Ended | Cancelled
CREATE OR REPLACE FUNCTION fngenericsoftware_agreementstage(a genericsoftwareagreements)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN a.stage <> 'Signed' THEN a.stage
                WHEN fngenericsoftware_termend(a) < d.today THEN 'Ended'
                WHEN a.startdate > d.today THEN 'Signed' ELSE 'Active' END
    FROM (SELECT fncompany_businessdate(a.farmid) AS today) d;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_agreementjson(a genericsoftwareagreements)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'agreementId', a.genericsoftwareagreementid, 'number', a.agreementnumber, 'type', a.agreementtype, 'title', a.title, 'isStaff', a.isstaff,
        'customerId', a.genericcustomerid, 'staffId', a.genericstaffid, 'partyName', a.partyname, 'partyContact', a.partycontact,
        'party', COALESCE(fngenericsoftware_clientname(a.farmid, a.genericcustomerid), fngenericsoftware_staffname(a.farmid, a.genericstaffid), a.partyname),
        'productId', a.genericsoftwareproductid, 'productName', fngenericsoftware_productname(a.farmid, a.genericsoftwareproductid),
        'startDate', a.startdate, 'endDate', a.enddate, 'termEnd', x.termend, 'value', a.agreementvalue, 'renews', a.renews, 'renewMonths', a.renewmonths, 'noticeDays', a.noticedays,
        'noticeDate', CASE WHEN x.termend IS NOT NULL AND a.noticedays > 0 THEN x.termend - a.noticedays END,
        'stage', x.stage, 'signedOn', a.signedon,
        -- Worth a look: the notice day or the end is near (or the notice day just passed and the term has not ended).
        'alert', CASE WHEN x.stage NOT IN ('Active', 'Signed') OR x.termend IS NULL THEN NULL
                      WHEN a.noticedays > 0 AND x.today BETWEEN x.termend - a.noticedays - x.warn AND x.termend - a.noticedays THEN 'Notice'
                      WHEN x.today >= x.termend - x.warn THEN CASE WHEN a.renews THEN 'Renews' ELSE 'Ends' END END)
    FROM (SELECT fngenericsoftware_termend(a) AS termend, fngenericsoftware_agreementstage(a) AS stage, fncompany_businessdate(a.farmid) AS today, (fngenericsoftware_settings(a.farmid)).warndays AS warn) x;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_defaultsteps()
RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
    SELECT '[{"title":"Welcome call","days":1},{"title":"Account created","days":2},{"title":"Users added","days":3},{"title":"Data collected from the client","days":7},
             {"title":"Data imported","days":10},{"title":"Settings done","days":12},{"title":"Training","days":15},{"title":"Test period","days":25},
             {"title":"Go-live","days":28,"kind":"GoLive"},{"title":"Client signs off","days":30,"kind":"SignOff"}]'::jsonb;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_onboardingjson(o genericsoftwareonboardings)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'onboardingId', o.genericsoftwareonboardingid, 'number', o.onboardingnumber, 'customerId', o.genericcustomerid, 'customerName', fngenericsoftware_clientname(o.farmid, o.genericcustomerid),
        'productId', o.genericsoftwareproductid, 'productName', fngenericsoftware_productname(o.farmid, o.genericsoftwareproductid),
        'managerStaffId', o.managerstaffid, 'managerName', fngenericsoftware_staffname(o.farmid, o.managerstaffid),
        'startDate', o.startdate, 'targetDate', o.targetdate, 'goLiveDate', o.golivedate, 'signedOffOn', o.signedoffon, 'signedOffBy', o.signedoffby,
        'stage', o.stage, 'blockedReason', o.blockedreason, 'notes', o.notes, 'agreementId', o.genericsoftwareagreementid, 'licenceId', o.genericsoftwarelicenceid,
        'late', o.stage = 'InProgress' AND o.targetdate < d.today,
        'stepsDone', s.done, 'stepsTotal', s.total, 'stepsLate', s.late, 'nextStep', s.nextstep)
    FROM (SELECT fncompany_businessdate(o.farmid) AS today) d,
         LATERAL (SELECT count(*) FILTER (WHERE x.state = 'Done') AS done, count(*) FILTER (WHERE x.state <> 'Skipped') AS total,
                         count(*) FILTER (WHERE x.state = 'Open' AND x.duedate < d.today) AS late,
                         (array_agg(x.title ORDER BY x.sortorder) FILTER (WHERE x.state = 'Open'))[1] AS nextstep
                  FROM genericsoftwareonboardingsteps x WHERE x.genericsoftwareonboardingid = o.genericsoftwareonboardingid) s;
$$;

-- 735's health mark, plus licences and agreements.
CREATE OR REPLACE FUNCTION fngenericsoftware_health(p_farmid TEXT, p_customerid INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE
    s        genericsoftwaresettings := fngenericsoftware_settings(p_farmid);
    c        genericsoftwareclients;
    v_today  DATE := fncompany_businessdate(p_farmid);
    v_risk   BOOLEAN := FALSE;
    v_why    TEXT[] := '{}';
    v_n      INT;
    v_m      INT;
    v_last   DATE;
    v_active INT;
    v_uses   BOOLEAN;
    r        RECORD;
BEGIN
    SELECT * INTO c FROM genericsoftwareclients WHERE genericcustomerid = p_customerid AND farmid = p_farmid;

    -- Late payment: approved bills past their due date (the invoice list's own rule).
    SELECT count(*), max(v_today - x.duedate) INTO v_n, v_m FROM genericsales x
    WHERE x.farmid = p_farmid AND x.genericcustomerid = p_customerid AND x.status = 'Approved'
      AND COALESCE(x.isdeleted, FALSE) = FALSE AND x.balance > 0 AND x.duedate < v_today;
    IF v_n > 0 AND v_m >= s.overduewatchdays THEN
        v_why := v_why || format('%s unpaid past the due date, the oldest by %s day%s', CASE WHEN v_n = 1 THEN '1 bill' ELSE v_n || ' bills' END, v_m, CASE WHEN v_m = 1 THEN '' ELSE 's' END);
        v_risk := v_risk OR v_m >= s.overdueriskdays;
    END IF;

    SELECT count(*) FILTER (WHERE t.priority = 'Urgent'), count(*) FILTER (WHERE fngenericsoftware_islate(t)) INTO v_n, v_m
    FROM genericsoftwaretickets t
    WHERE t.farmid = p_farmid AND t.genericcustomerid = p_customerid AND t.stage NOT IN ('Solved', 'Closed');
    IF v_n > 0 THEN v_why := v_why || format('%s urgent ticket%s open', v_n, CASE WHEN v_n = 1 THEN '' ELSE 's' END); END IF;
    IF v_m > 0 THEN
        v_why := v_why || format('%s ticket%s past the target time', v_m, CASE WHEN v_m = 1 THEN '' ELSE 's' END);
        v_risk := v_risk OR v_m >= 2;
    END IF;

    SELECT count(*) INTO v_n FROM genericsoftwaretickets t
    WHERE t.farmid = p_farmid AND t.genericcustomerid = p_customerid AND t.rating <= 2 AND t.ratedat > now() - INTERVAL '90 days';
    IF v_n > 0 THEN v_why := v_why || 'Gave a low rating in the last 90 days'::text; END IF;

    -- Subscriptions are only read.
    SELECT count(*) FILTER (WHERE u.status = 'Active'), count(*) FILTER (WHERE u.status IN ('Paused', 'Suspended')),
           min(u.enddate) FILTER (WHERE u.status = 'Active' AND u.enddate BETWEEN v_today AND v_today + s.warndays)
      INTO v_active, v_n, v_last
    FROM genericsubscriptions u WHERE u.farmid = p_farmid AND u.genericcustomerid = p_customerid;
    IF v_last IS NOT NULL THEN v_why := v_why || format('Subscription ends on %s', to_char(v_last, 'DD Mon YYYY')); END IF;
    IF v_n > 0 THEN v_why := v_why || 'A subscription is paused or suspended'::text; END IF;
    IF v_active = 0 AND v_n = 0 AND EXISTS (SELECT 1 FROM genericsubscriptions u WHERE u.farmid = p_farmid AND u.genericcustomerid = p_customerid AND u.status IN ('Cancelled', 'Expired')) THEN
        v_why := v_why || 'No active subscription any more'::text;
        v_risk := TRUE;
    END IF;

    -- Licences: the newest one per product is the one that counts.
    FOR r IN
        SELECT DISTINCT ON (l.genericsoftwareproductid) fngenericsoftware_licencestage(l) AS stage, l.enddate, fngenericsoftware_productname(p_farmid, l.genericsoftwareproductid) AS product
        FROM genericsoftwarelicences l WHERE l.farmid = p_farmid AND l.genericcustomerid = p_customerid
        ORDER BY l.genericsoftwareproductid, l.enddate DESC NULLS FIRST, l.genericsoftwarelicenceid DESC
    LOOP
        IF r.stage = 'EndingSoon' THEN v_why := v_why || format('%s licence ends on %s', r.product, to_char(r.enddate, 'DD Mon YYYY'));
        ELSIF r.stage = 'Ended' THEN v_why := v_why || format('%s licence ended on %s', r.product, to_char(r.enddate, 'DD Mon YYYY'));
        ELSIF r.stage = 'Blocked' THEN v_why := v_why || format('%s licence is blocked', r.product);
        END IF;
    END LOOP;

    -- Agreements that end for good soon. One that renews by itself is no warning sign.
    FOR r IN
        SELECT a.agreementnumber, fngenericsoftware_termend(a) AS termend FROM genericsoftwareagreements a
        WHERE a.farmid = p_farmid AND a.genericcustomerid = p_customerid AND a.stage = 'Signed' AND NOT a.renews AND a.enddate BETWEEN v_today AND v_today + s.warndays
    LOOP
        v_why := v_why || format('Agreement %s ends on %s', r.agreementnumber, to_char(r.termend, 'DD Mon YYYY'));
    END LOOP;

    -- No contact, only for clients who use something of ours.
    v_uses := v_active > 0 OR EXISTS (SELECT 1 FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.genericcustomerid = p_customerid AND q.status <> 'Stopped');
    IF v_uses AND s.nocontactdays > 0 THEN
        SELECT GREATEST(
            (SELECT max(n.happenedon) FROM genericsoftwareclientnotes n WHERE n.farmid = p_farmid AND n.genericcustomerid = p_customerid AND n.kind <> 'Note'),
            (SELECT max(t.openedat)::date FROM genericsoftwaretickets t WHERE t.farmid = p_farmid AND t.genericcustomerid = p_customerid),
            (SELECT max(m.createdat)::date FROM genericsoftwareticketmessages m JOIN genericsoftwaretickets t USING (genericsoftwareticketid)
              WHERE t.farmid = p_farmid AND t.genericcustomerid = p_customerid AND m.kind <> 'Private'),
            (SELECT max(g.trainingdate) FROM genericsoftwaretrainings g JOIN genericsoftwareonboardings o USING (genericsoftwareonboardingid)
              WHERE o.farmid = p_farmid AND o.genericcustomerid = p_customerid AND g.trainingdate <= v_today),
            (SELECT g.createdat::date FROM genericcustomers g WHERE g.genericcustomerid = p_customerid)) INTO v_last;
        IF v_last IS NOT NULL AND v_today - v_last > s.nocontactdays THEN
            v_why := v_why || format('No contact for %s days', v_today - v_last);
        END IF;
    END IF;

    RETURN jsonb_build_object(
        'mark', COALESCE(c.healthmark, CASE WHEN v_risk THEN 'AtRisk' WHEN cardinality(v_why) > 0 THEN 'Watch' ELSE 'Good' END),
        'suggested', CASE WHEN v_risk THEN 'AtRisk' WHEN cardinality(v_why) > 0 THEN 'Watch' ELSE 'Good' END,
        'reasons', to_jsonb(v_why), 'byHand', c.healthmark IS NOT NULL,
        'note', c.healthnote, 'setBy', c.healthsetby, 'setAt', c.healthsetat);
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Numbers (settings)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_numbers_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('onboarding', fngenericsoftware_prefix(p_farmid, 'Onboarding'), 'licence', fngenericsoftware_prefix(p_farmid, 'Licence'), 'agreement', fngenericsoftware_prefix(p_farmid, 'Agreement'));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_numbers_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE o TEXT := upper(COALESCE(fngenericsoftware_txt(p_data, 'onboarding'), 'ON')); l TEXT := upper(COALESCE(fngenericsoftware_txt(p_data, 'licence'), 'LIC')); a TEXT := upper(COALESCE(fngenericsoftware_txt(p_data, 'agreement'), 'AG'));
BEGIN
    IF o !~ '^[A-Z0-9]{1,8}$' OR l !~ '^[A-Z0-9]{1,8}$' OR a !~ '^[A-Z0-9]{1,8}$' THEN
        RAISE EXCEPTION 'Numbers must start with 1 to 8 letters or digits.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericsoftwarenumbers (farmid, onboardingprefix, licenceprefix, agreementprefix, updatedby) VALUES (p_farmid, o, l, a, p_by)
    ON CONFLICT (farmid) DO UPDATE SET onboardingprefix = o, licenceprefix = l, agreementprefix = a, updatedby = p_by, updatedat = now();
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Checklists and onboarding
-- ---------------------------------------------------------------------------
-- The built-in checklist is always there, as number 0.
CREATE OR REPLACE FUNCTION spgenericsoftware_checklist_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_array(jsonb_build_object('checklistId', 0, 'name', 'The usual steps', 'productId', NULL, 'productName', NULL, 'steps', fngenericsoftware_defaultsteps()))
        || COALESCE((SELECT jsonb_agg(jsonb_build_object('checklistId', c.genericsoftwarechecklistid, 'name', c.checklistname, 'productId', c.genericsoftwareproductid,
                       'productName', fngenericsoftware_productname(p_farmid, c.genericsoftwareproductid), 'steps', c.steps) ORDER BY lower(c.checklistname))
                     FROM genericsoftwarechecklists c WHERE c.farmid = p_farmid), '[]'::jsonb);
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_checklist_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := NULLIF((p_data->>'checklistId')::int, 0); v_name TEXT := fngenericsoftware_txt(p_data, 'name'); v_steps JSONB; v_product INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give the checklist a name.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwarechecklists c WHERE c.farmid = p_farmid AND lower(c.checklistname) = lower(v_name) AND c.genericsoftwarechecklistid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'You already have a checklist called "%".', v_name USING ERRCODE = 'P0001';
    END IF;
    SELECT jsonb_agg(jsonb_build_object('title', left(btrim(x->>'title'), 200), 'days', LEAST(GREATEST(COALESCE((x->>'days')::int, 0), 0), 3650),
                                        'kind', CASE WHEN x->>'kind' IN ('GoLive', 'SignOff') THEN x->>'kind' END) ORDER BY i) INTO v_steps
    FROM jsonb_array_elements(COALESCE(p_data->'steps', '[]'::jsonb)) WITH ORDINALITY e(x, i) WHERE NULLIF(btrim(x->>'title'), '') IS NOT NULL;
    IF v_steps IS NULL THEN RAISE EXCEPTION 'A checklist needs at least one step.' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_array_length(v_steps) > 100 THEN RAISE EXCEPTION 'A checklist can have at most 100 steps.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwarechecklists (farmid, checklistname, genericsoftwareproductid, steps, updatedby) VALUES (p_farmid, v_name, v_product, v_steps, p_by) RETURNING genericsoftwarechecklistid INTO v_id;
    ELSE
        UPDATE genericsoftwarechecklists SET checklistname = v_name, genericsoftwareproductid = v_product, steps = v_steps, updatedby = p_by, updatedat = now() WHERE genericsoftwarechecklistid = v_id AND farmid = p_farmid;
        IF NOT FOUND THEN RAISE EXCEPTION 'That checklist was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_checklist_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE sql AS $$ DELETE FROM genericsoftwarechecklists WHERE farmid = p_farmid AND genericsoftwarechecklistid = p_id; $$;

-- Everything running, plus those finished or cancelled in the last year.
CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_onboardingjson(o) ORDER BY o.targetdate, o.genericsoftwareonboardingid), '[]'::jsonb)
    FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND (o.stage IN ('InProgress', 'Live') OR o.updatedat > now() - INTERVAL '1 year');
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_onboardingjson(o) || jsonb_build_object(
        'steps', (SELECT COALESCE(jsonb_agg(jsonb_build_object('stepId', x.genericsoftwareonboardingstepid, 'title', x.title, 'kind', x.stepkind, 'staffId', x.staffid, 'staffName', fngenericsoftware_staffname(p_farmid, x.staffid),
                    'dueDate', x.duedate, 'state', x.state, 'doneOn', x.doneon, 'doneBy', x.doneby, 'notes', x.notes, 'files', x.files, 'late', x.state = 'Open' AND x.duedate < fncompany_businessdate(p_farmid)) ORDER BY x.sortorder), '[]'::jsonb)
                  FROM genericsoftwareonboardingsteps x WHERE x.genericsoftwareonboardingid = o.genericsoftwareonboardingid),
        'trainings', (SELECT COALESCE(jsonb_agg(jsonb_build_object('trainingId', g.genericsoftwaretrainingid, 'date', g.trainingdate, 'topic', g.topic, 'trainerStaffId', g.trainerstaffid, 'trainerName', fngenericsoftware_staffname(p_farmid, g.trainerstaffid),
                        'mode', g.trainermode, 'attendees', g.attendees, 'notes', g.notes) ORDER BY g.trainingdate, g.genericsoftwaretrainingid), '[]'::jsonb)
                      FROM genericsoftwaretrainings g WHERE g.genericsoftwareonboardingid = o.genericsoftwareonboardingid),
        'agreement', (SELECT fngenericsoftware_agreementjson(a) FROM genericsoftwareagreements a WHERE a.genericsoftwareagreementid = o.genericsoftwareagreementid AND NOT a.isstaff),
        'licence', (SELECT fngenericsoftware_licencejson(l) FROM genericsoftwarelicences l WHERE l.genericsoftwarelicenceid = o.genericsoftwarelicenceid),
        'history', fngenericsoftware_historyjson(p_farmid, 'Onboarding', p_id))
    FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND o.genericsoftwareonboardingid = p_id;
$$;

-- Starts one (with its steps) or changes its details.
CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id        INT := p_id;
    o           genericsoftwareonboardings;
    v_customer  INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_product   INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_manager   INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'managerStaffId')::int);
    v_checklist INT := COALESCE((p_data->>'checklistId')::int, 0);
    v_agreement INT := (p_data->>'agreementId')::int;
    v_licence   INT := (p_data->>'licenceId')::int;
    v_start     DATE := COALESCE(fngenericsoftware_txt(p_data, 'startDate')::date, fncompany_businessdate(p_farmid));
    v_target    DATE := fngenericsoftware_txt(p_data, 'targetDate')::date;
    v_steps     JSONB;
    v_seq       INT;
BEGIN
    IF v_id IS NOT NULL THEN
        SELECT * INTO o FROM genericsoftwareonboardings WHERE genericsoftwareonboardingid = v_id AND farmid = p_farmid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That onboarding was not found.' USING ERRCODE = 'P0001'; END IF;
        IF o.stage IN ('Finished', 'Cancelled') THEN RAISE EXCEPTION 'This onboarding is closed.' USING ERRCODE = 'P0001'; END IF;
        v_customer := o.genericcustomerid;      -- who and what never change once started
        v_product := o.genericsoftwareproductid;
        v_start := COALESCE(fngenericsoftware_txt(p_data, 'startDate')::date, o.startdate);
        v_target := COALESCE(v_target, o.targetdate);
    END IF;
    IF v_customer IS NULL THEN RAISE EXCEPTION 'Choose the client.' USING ERRCODE = 'P0001'; END IF;
    IF v_product IS NULL THEN RAISE EXCEPTION 'Choose the product they are starting with.' USING ERRCODE = 'P0001'; END IF;
    IF v_agreement IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwareagreements a WHERE a.genericsoftwareagreementid = v_agreement AND a.farmid = p_farmid AND a.genericcustomerid = v_customer) THEN
        RAISE EXCEPTION 'That agreement does not belong to this client.' USING ERRCODE = 'P0001';
    END IF;
    IF v_licence IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarelicences l WHERE l.genericsoftwarelicenceid = v_licence AND l.farmid = p_farmid AND l.genericcustomerid = v_customer AND l.genericsoftwareproductid = v_product) THEN
        RAISE EXCEPTION 'That licence is not for this client and product.' USING ERRCODE = 'P0001';
    END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-onboarding:' || p_farmid));
        IF EXISTS (SELECT 1 FROM genericsoftwareonboardings x WHERE x.farmid = p_farmid AND x.genericcustomerid = v_customer AND x.genericsoftwareproductid = v_product AND x.stage IN ('InProgress', 'Live')) THEN
            RAISE EXCEPTION 'This client is already being started on this product.' USING ERRCODE = 'P0001';
        END IF;
        IF v_checklist = 0 THEN v_steps := fngenericsoftware_defaultsteps();
        ELSE
            SELECT c.steps INTO v_steps FROM genericsoftwarechecklists c WHERE c.genericsoftwarechecklistid = v_checklist AND c.farmid = p_farmid;
            IF v_steps IS NULL THEN RAISE EXCEPTION 'That checklist was not found.' USING ERRCODE = 'P0001'; END IF;
        END IF;
        -- Without a target, the go-live step's day; else the last step's.
        v_target := COALESCE(v_target, v_start + COALESCE((SELECT (x->>'days')::int FROM jsonb_array_elements(v_steps) x WHERE x->>'kind' = 'GoLive' LIMIT 1), (SELECT max((x->>'days')::int) FROM jsonb_array_elements(v_steps) x)));
    END IF;
    IF v_target < v_start THEN RAISE EXCEPTION 'The go-live date cannot be before the start.' USING ERRCODE = 'P0001'; END IF;

    IF v_id IS NULL THEN
        SELECT COALESCE(max(x.onboardingseq), 0) + 1 INTO v_seq FROM genericsoftwareonboardings x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwareonboardings (farmid, onboardingseq, onboardingnumber, genericcustomerid, genericsoftwareproductid, startdate, targetdate, createdby)
        VALUES (p_farmid, v_seq, fngenericsoftware_prefix(p_farmid, 'Onboarding') || '-' || lpad(v_seq::text, GREATEST(4, length(v_seq::text)), '0'), v_customer, v_product, v_start, v_target, p_by)
        RETURNING genericsoftwareonboardingid INTO v_id;
        INSERT INTO genericsoftwareonboardingsteps (farmid, genericsoftwareonboardingid, sortorder, title, stepkind, staffid, duedate)
        SELECT p_farmid, v_id, i, x->>'title', x->>'kind', v_manager, CASE WHEN x->>'kind' = 'GoLive' THEN v_target ELSE v_start + (x->>'days')::int END
        FROM jsonb_array_elements(v_steps) WITH ORDINALITY e(x, i);
        -- The client now uses this product, on trial until they are live.
        INSERT INTO genericsoftwareclientproducts (farmid, genericcustomerid, genericsoftwareproductid, status, startedon) VALUES (p_farmid, v_customer, v_product, 'Trial', v_start)
        ON CONFLICT (genericcustomerid, genericsoftwareproductid) DO NOTHING;
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', v_id, 'Started', NULL, p_by);
    ELSIF o.targetdate <> v_target THEN
        UPDATE genericsoftwareonboardingsteps SET duedate = v_target WHERE genericsoftwareonboardingid = v_id AND stepkind = 'GoLive' AND state = 'Open';
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', v_id, 'Go-live date moved', to_char(o.targetdate, 'DD Mon YYYY') || ' to ' || to_char(v_target, 'DD Mon YYYY'), p_by);
    END IF;
    UPDATE genericsoftwareonboardings SET startdate = v_start, targetdate = v_target, managerstaffid = v_manager, genericsoftwareagreementid = v_agreement, genericsoftwarelicenceid = v_licence,
        notes = fngenericsoftware_txt(p_data, 'notes'), updatedat = now() WHERE genericsoftwareonboardingid = v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_openonboarding(p_farmid TEXT, p_id INT)
RETURNS genericsoftwareonboardings LANGUAGE plpgsql AS $$
DECLARE o genericsoftwareonboardings;
BEGIN
    SELECT * INTO o FROM genericsoftwareonboardings WHERE genericsoftwareonboardingid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That onboarding was not found.' USING ERRCODE = 'P0001'; END IF;
    IF o.stage IN ('Finished', 'Cancelled') THEN RAISE EXCEPTION 'This onboarding is closed.' USING ERRCODE = 'P0001'; END IF;
    RETURN o;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_step(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_step INT := (p_data->>'stepId')::int; v_state TEXT := COALESCE(fngenericsoftware_txt(p_data, 'state'), 'Open'); v_title TEXT := fngenericsoftware_txt(p_data, 'title'); x genericsoftwareonboardingsteps;
BEGIN
    PERFORM fngenericsoftware_openonboarding(p_farmid, p_id);
    IF v_title IS NULL THEN RAISE EXCEPTION 'Say what the step is.' USING ERRCODE = 'P0001'; END IF;
    IF v_step IS NULL THEN
        INSERT INTO genericsoftwareonboardingsteps (farmid, genericsoftwareonboardingid, sortorder, title)
        VALUES (p_farmid, p_id, (SELECT COALESCE(max(s.sortorder), 0) + 1 FROM genericsoftwareonboardingsteps s WHERE s.genericsoftwareonboardingid = p_id), v_title) RETURNING genericsoftwareonboardingstepid INTO v_step;
    END IF;
    SELECT * INTO x FROM genericsoftwareonboardingsteps WHERE genericsoftwareonboardingstepid = v_step AND genericsoftwareonboardingid = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'That step was not found.' USING ERRCODE = 'P0001'; END IF;
    IF x.stepkind IS NOT NULL AND v_state <> x.state THEN
        RAISE EXCEPTION '"%" is ticked with the % button.', x.title, CASE x.stepkind WHEN 'GoLive' THEN '"Go live"' ELSE '"Client signed off"' END USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsoftwareonboardingsteps SET title = left(v_title, 200), staffid = fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int), duedate = fngenericsoftware_txt(p_data, 'dueDate')::date,
        notes = fngenericsoftware_txt(p_data, 'notes'), files = fngenericsoftware_files(p_farmid, p_data->'files'), state = v_state,
        doneon = CASE WHEN v_state = 'Open' THEN NULL WHEN x.state = v_state THEN x.doneon ELSE fncompany_businessdate(p_farmid) END,
        doneby = CASE WHEN v_state = 'Open' THEN NULL WHEN x.state = v_state THEN x.doneby ELSE p_by END
    WHERE genericsoftwareonboardingstepid = v_step;
    IF x.state <> v_state THEN
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, CASE v_state WHEN 'Done' THEN 'Step done' WHEN 'Skipped' THEN 'Step skipped' ELSE 'Step opened again' END, v_title, p_by);
    END IF;
    UPDATE genericsoftwareonboardings SET updatedat = now() WHERE genericsoftwareonboardingid = p_id;
    RETURN v_step;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_stepdelete(p_farmid TEXT, p_id INT, p_stepid INT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_title TEXT;
BEGIN
    PERFORM fngenericsoftware_openonboarding(p_farmid, p_id);
    DELETE FROM genericsoftwareonboardingsteps WHERE genericsoftwareonboardingstepid = p_stepid AND genericsoftwareonboardingid = p_id AND stepkind IS NULL RETURNING title INTO v_title;
    IF v_title IS NULL THEN RAISE EXCEPTION 'That step cannot be deleted.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, 'Step deleted', v_title, p_by);
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_training(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'trainingId')::int; v_topic TEXT := fngenericsoftware_txt(p_data, 'topic'); v_date DATE := fngenericsoftware_txt(p_data, 'date')::date;
BEGIN
    PERFORM fngenericsoftware_openonboarding(p_farmid, p_id);
    IF v_topic IS NULL OR v_date IS NULL THEN RAISE EXCEPTION 'A training needs a topic and a date.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwaretrainings (farmid, genericsoftwareonboardingid, trainingdate, topic, createdby) VALUES (p_farmid, p_id, v_date, v_topic, p_by) RETURNING genericsoftwaretrainingid INTO v_id;
    END IF;
    UPDATE genericsoftwaretrainings SET trainingdate = v_date, topic = v_topic, trainerstaffid = fngenericsoftware_need(p_farmid, 'team member', (p_data->>'trainerStaffId')::int),
        trainermode = COALESCE(fngenericsoftware_txt(p_data, 'mode'), 'InPerson'), attendees = fngenericsoftware_txt(p_data, 'attendees'), notes = fngenericsoftware_txt(p_data, 'notes')
    WHERE genericsoftwaretrainingid = v_id AND genericsoftwareonboardingid = p_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'That training was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_trainingdelete(p_farmid TEXT, p_id INT, p_trainingid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_openonboarding(p_farmid, p_id);
    DELETE FROM genericsoftwaretrainings WHERE genericsoftwaretrainingid = p_trainingid AND genericsoftwareonboardingid = p_id;
END;
$$;

-- block | unblock | golive | signoff | cancel. data: note, date, name, evenIfOpen.
CREATE OR REPLACE FUNCTION spgenericsoftware_onboarding_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    o       genericsoftwareonboardings := fngenericsoftware_openonboarding(p_farmid, p_id);
    v_note  TEXT := fngenericsoftware_txt(p_data, 'note');
    v_today DATE := fncompany_businessdate(p_farmid);
    v_date  DATE := COALESCE(fngenericsoftware_txt(p_data, 'date')::date, v_today);
    v_name  TEXT := fngenericsoftware_txt(p_data, 'name');
    v_open  INT;
BEGIN
    IF p_action = 'block' THEN
        IF v_note IS NULL THEN RAISE EXCEPTION 'Say what is holding it up.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareonboardings SET blockedreason = v_note, updatedat = now() WHERE genericsoftwareonboardingid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, 'Blocked', v_note, p_by);
    ELSIF p_action = 'unblock' THEN
        UPDATE genericsoftwareonboardings SET blockedreason = NULL, updatedat = now() WHERE genericsoftwareonboardingid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, 'No longer blocked', v_note, p_by);
    ELSIF p_action = 'cancel' THEN
        IF v_note IS NULL THEN RAISE EXCEPTION 'Say why it is cancelled.' USING ERRCODE = 'P0001'; END IF;
        IF o.stage <> 'InProgress' THEN RAISE EXCEPTION 'The client is already live, so it cannot be cancelled.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareonboardings SET stage = 'Cancelled', updatedat = now() WHERE genericsoftwareonboardingid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, 'Cancelled', v_note, p_by);
    ELSIF p_action = 'golive' THEN
        IF o.stage <> 'InProgress' THEN RAISE EXCEPTION 'The client is already live.' USING ERRCODE = 'P0001'; END IF;
        IF o.blockedreason IS NOT NULL THEN RAISE EXCEPTION 'It is blocked: %. Clear that first.', o.blockedreason USING ERRCODE = 'P0001'; END IF;
        IF v_date > v_today OR v_date < o.startdate THEN RAISE EXCEPTION 'The go-live date must be between the start and today.' USING ERRCODE = 'P0001'; END IF;
        SELECT count(*) INTO v_open FROM genericsoftwareonboardingsteps x WHERE x.genericsoftwareonboardingid = p_id AND x.state = 'Open' AND x.stepkind IS NULL;
        IF v_open > 0 AND NOT COALESCE((p_data->>'evenIfOpen')::boolean, FALSE) THEN
            RAISE EXCEPTION '% still open. Finish or skip %, or say you want to go live anyway.', CASE WHEN v_open = 1 THEN '1 step is' ELSE v_open || ' steps are' END, CASE WHEN v_open = 1 THEN 'it' ELSE 'them' END USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericsoftwareonboardings SET stage = 'Live', golivedate = v_date, updatedat = now() WHERE genericsoftwareonboardingid = p_id;
        UPDATE genericsoftwareonboardingsteps SET state = 'Done', doneon = v_date, doneby = p_by WHERE genericsoftwareonboardingid = p_id AND stepkind = 'GoLive';
        INSERT INTO genericsoftwareclientproducts (farmid, genericcustomerid, genericsoftwareproductid, status, startedon) VALUES (p_farmid, o.genericcustomerid, o.genericsoftwareproductid, 'Active', v_date)
        ON CONFLICT (genericcustomerid, genericsoftwareproductid) DO UPDATE SET status = 'Active', startedon = CASE WHEN genericsoftwareclientproducts.status = 'Trial' THEN v_date ELSE COALESCE(genericsoftwareclientproducts.startedon, v_date) END, updatedat = now();
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, 'Went live', CASE WHEN v_open > 0 THEN v_open || ' step(s) still open. ' ELSE '' END || COALESCE(v_note, ''), p_by);
    ELSIF p_action = 'signoff' THEN
        IF o.stage <> 'Live' THEN RAISE EXCEPTION 'The client signs off after going live.' USING ERRCODE = 'P0001'; END IF;
        IF v_name IS NULL THEN RAISE EXCEPTION 'Write who signed off for the client.' USING ERRCODE = 'P0001'; END IF;
        IF v_date > v_today OR v_date < o.golivedate THEN RAISE EXCEPTION 'The sign-off date must be between the go-live and today.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareonboardings SET stage = 'Finished', signedoffon = v_date, signedoffby = v_name, blockedreason = NULL, updatedat = now() WHERE genericsoftwareonboardingid = p_id;
        UPDATE genericsoftwareonboardingsteps SET state = 'Done', doneon = v_date, doneby = p_by WHERE genericsoftwareonboardingid = p_id AND stepkind = 'SignOff';
        PERFORM fngenericsoftware_log(p_farmid, 'Onboarding', p_id, 'Client signed off', v_name || COALESCE('. ' || v_note, ''), p_by);
    ELSE
        RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Licences
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_licence_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_licencejson(l) ORDER BY l.enddate NULLS LAST, l.genericsoftwarelicenceid DESC), '[]'::jsonb) FROM genericsoftwarelicences l WHERE l.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_licence_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_licencejson(l) || jsonb_build_object('createdBy', l.createdby, 'createdAt', l.createdat,
        'devices', (SELECT COALESCE(jsonb_agg(jsonb_build_object('deviceId', d.genericsoftwarelicencedeviceid, 'kind', d.kind, 'name', d.devicename, 'addedOn', d.addedon, 'addedBy', d.addedby, 'removedOn', d.removedon, 'removedBy', d.removedby)
                      ORDER BY (d.removedon IS NOT NULL), d.genericsoftwarelicencedeviceid), '[]'::jsonb) FROM genericsoftwarelicencedevices d WHERE d.genericsoftwarelicenceid = l.genericsoftwarelicenceid),
        'history', fngenericsoftware_historyjson(p_farmid, 'Licence', p_id))
    FROM genericsoftwarelicences l WHERE l.farmid = p_farmid AND l.genericsoftwarelicenceid = p_id;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_licence_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id INT := p_id; o genericsoftwarelicences; v_seq INT; v_used INT;
    v_customer INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_service  INT := fngenericsoftware_need(p_farmid, 'plan', (p_data->>'serviceId')::int);
    v_start    DATE := COALESCE(fngenericsoftware_txt(p_data, 'startDate')::date, fncompany_businessdate(p_farmid));
    v_end      DATE := fngenericsoftware_txt(p_data, 'endDate')::date;
    v_trial    BOOLEAN := COALESCE((p_data->>'isTrial')::boolean, FALSE);
    v_users    INT := (p_data->>'maxUsers')::int; v_devices INT := (p_data->>'maxDevices')::int; v_branches INT := (p_data->>'maxBranches')::int;
BEGIN
    IF v_id IS NOT NULL THEN
        SELECT * INTO o FROM genericsoftwarelicences WHERE genericsoftwarelicenceid = v_id AND farmid = p_farmid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That licence was not found.' USING ERRCODE = 'P0001'; END IF;
        v_customer := o.genericcustomerid;   -- a licence never moves to another client or product
        v_product := o.genericsoftwareproductid;
    END IF;
    IF v_customer IS NULL OR v_product IS NULL THEN RAISE EXCEPTION 'Choose the client and the product.' USING ERRCODE = 'P0001'; END IF;
    IF v_end < v_start THEN RAISE EXCEPTION 'The end date cannot be before the start.' USING ERRCODE = 'P0001'; END IF;
    IF v_trial AND v_end IS NULL THEN RAISE EXCEPTION 'A trial needs an end date.' USING ERRCODE = 'P0001'; END IF;
    IF v_users <= 0 OR v_devices <= 0 OR v_branches <= 0 THEN RAISE EXCEPTION 'Leave a limit empty when there is none. It cannot be zero or less.' USING ERRCODE = 'P0001'; END IF;
    SELECT count(*) INTO v_used FROM genericsoftwarelicencedevices d WHERE d.genericsoftwarelicenceid = v_id AND d.kind = 'Device' AND d.removedon IS NULL;
    IF v_devices < v_used THEN RAISE EXCEPTION 'It is on % devices already. Remove some first.', v_used USING ERRCODE = 'P0001'; END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-licence:' || p_farmid));
        SELECT COALESCE(max(x.licenceseq), 0) + 1 INTO v_seq FROM genericsoftwarelicences x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwarelicences (farmid, licenceseq, licencenumber, genericcustomerid, genericsoftwareproductid, licencekey, istrial, startdate, enddate, createdby)
        VALUES (p_farmid, v_seq, fngenericsoftware_prefix(p_farmid, 'Licence') || '-' || lpad(v_seq::text, GREATEST(4, length(v_seq::text)), '0'), v_customer, v_product, fngenericsoftware_newkey(), v_trial, v_start, v_end, p_by)
        RETURNING genericsoftwarelicenceid INTO v_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Licence', v_id, CASE WHEN v_trial THEN 'Trial made' ELSE 'Licence made' END, NULL, p_by);
        -- A running onboarding of the same client and product picks it up.
        UPDATE genericsoftwareonboardings SET genericsoftwarelicenceid = v_id, updatedat = now()
        WHERE farmid = p_farmid AND genericcustomerid = v_customer AND genericsoftwareproductid = v_product AND stage IN ('InProgress', 'Live') AND genericsoftwarelicenceid IS NULL;
    ELSE
        PERFORM fngenericsoftware_log(p_farmid, 'Licence', v_id, 'Details changed',
            concat_ws('. ', CASE WHEN o.startdate <> v_start THEN 'Start ' || to_char(o.startdate, 'DD Mon YYYY') || ' to ' || to_char(v_start, 'DD Mon YYYY') END,
                CASE WHEN o.enddate IS DISTINCT FROM v_end THEN 'End ' || COALESCE(to_char(o.enddate, 'DD Mon YYYY'), 'none') || ' to ' || COALESCE(to_char(v_end, 'DD Mon YYYY'), 'none') END,
                CASE WHEN o.istrial AND NOT v_trial THEN 'No longer a trial' END,
                CASE WHEN (o.maxusers, o.maxdevices, o.maxbranches) IS DISTINCT FROM (v_users, v_devices, v_branches) THEN 'Limits changed' END), p_by);
    END IF;
    UPDATE genericsoftwarelicences SET genericserviceid = v_service, istrial = v_trial, startdate = v_start, enddate = v_end, maxusers = v_users, maxdevices = v_devices, maxbranches = v_branches,
        notes = fngenericsoftware_txt(p_data, 'notes'), updatedat = now() WHERE genericsoftwarelicenceid = v_id;
    RETURN v_id;
END;
$$;

-- renew | block | unblock | newkey, each with a reason. data: note, endDate.
CREATE OR REPLACE FUNCTION spgenericsoftware_licence_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE l genericsoftwarelicences; v_note TEXT := fngenericsoftware_txt(p_data, 'note'); v_end DATE := fngenericsoftware_txt(p_data, 'endDate')::date; v_key TEXT;
BEGIN
    SELECT * INTO l FROM genericsoftwarelicences WHERE genericsoftwarelicenceid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That licence was not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_note IS NULL AND p_action IN ('renew', 'block', 'unblock', 'newkey') THEN RAISE EXCEPTION 'Write the reason. It is kept in the history.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'renew' THEN
        IF l.enddate IS NULL THEN RAISE EXCEPTION 'This licence has no end date, so there is nothing to renew.' USING ERRCODE = 'P0001'; END IF;
        IF v_end IS NULL OR v_end <= l.enddate OR v_end < fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The new end date must be after the old one, and not in the past.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarelicences SET enddate = v_end, istrial = FALSE, updatedat = now() WHERE genericsoftwarelicenceid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Licence', p_id, 'Renewed', 'From ' || to_char(l.enddate, 'DD Mon YYYY') || ' to ' || to_char(v_end, 'DD Mon YYYY') || '. ' || v_note, p_by);
    ELSIF p_action = 'block' THEN
        IF l.isblocked THEN RAISE EXCEPTION 'It is blocked already.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarelicences SET isblocked = TRUE, blockedreason = v_note, updatedat = now() WHERE genericsoftwarelicenceid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Licence', p_id, 'Blocked', v_note, p_by);
    ELSIF p_action = 'unblock' THEN
        IF NOT l.isblocked THEN RAISE EXCEPTION 'It is not blocked.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarelicences SET isblocked = FALSE, blockedreason = NULL, updatedat = now() WHERE genericsoftwarelicenceid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Licence', p_id, 'Unblocked', v_note, p_by);
    ELSIF p_action = 'newkey' THEN
        v_key := fngenericsoftware_newkey();
        UPDATE genericsoftwarelicences SET licencekey = v_key, updatedat = now() WHERE genericsoftwarelicenceid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Licence', p_id, 'New key', 'Old key ' || l.licencekey || '. ' || v_note, p_by);
    ELSE
        RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_licence_device(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE l genericsoftwarelicences; v_id INT; v_name TEXT := fngenericsoftware_txt(p_data, 'name'); v_kind TEXT := COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Device'); v_used INT;
BEGIN
    SELECT * INTO l FROM genericsoftwarelicences WHERE genericsoftwarelicenceid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That licence was not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_name IS NULL THEN RAISE EXCEPTION 'Name the device or the address.' USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_licencestage(l) IN ('Blocked', 'Ended') THEN RAISE EXCEPTION 'The licence is not in use, so nothing can be added to it.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwarelicencedevices d WHERE d.genericsoftwarelicenceid = p_id AND d.removedon IS NULL AND lower(d.devicename) = lower(v_name)) THEN
        RAISE EXCEPTION '"%" is on the licence already.', v_name USING ERRCODE = 'P0001';
    END IF;
    SELECT count(*) INTO v_used FROM genericsoftwarelicencedevices d WHERE d.genericsoftwarelicenceid = p_id AND d.kind = 'Device' AND d.removedon IS NULL;
    IF v_kind = 'Device' AND v_used >= l.maxdevices THEN RAISE EXCEPTION 'The licence allows % device(s) and all are used. Remove one or raise the limit.', l.maxdevices USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwarelicencedevices (farmid, genericsoftwarelicenceid, kind, devicename, addedon, addedby) VALUES (p_farmid, p_id, v_kind, left(v_name, 200), fncompany_businessdate(p_farmid), p_by) RETURNING genericsoftwarelicencedeviceid INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_licence_deviceremove(p_farmid TEXT, p_id INT, p_deviceid INT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    UPDATE genericsoftwarelicencedevices SET removedon = fncompany_businessdate(p_farmid), removedby = p_by
    WHERE farmid = p_farmid AND genericsoftwarelicenceid = p_id AND genericsoftwarelicencedeviceid = p_deviceid AND removedon IS NULL;
$$;

-- ---------------------------------------------------------------------------
-- 6. Agreements. p_staff keeps staff agreements on their own side.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_template_list(p_farmid TEXT, p_staff BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('templateId', t.genericsoftwareagreementtemplateid, 'name', t.templatename, 'type', t.agreementtype, 'body', t.body, 'months', t.months, 'renews', t.renews, 'noticeDays', t.noticedays) ORDER BY lower(t.templatename)), '[]'::jsonb)
    FROM genericsoftwareagreementtemplates t WHERE t.farmid = p_farmid AND (t.agreementtype = 'Staff') = p_staff;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_template_save(p_farmid TEXT, p_staff BOOLEAN, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'templateId')::int; v_name TEXT := fngenericsoftware_txt(p_data, 'name'); v_body TEXT := fngenericsoftware_txt(p_data, 'body'); v_type TEXT := CASE WHEN p_staff THEN 'Staff' ELSE COALESCE(fngenericsoftware_txt(p_data, 'type'), 'Service') END;
        v_months INT := (p_data->>'months')::int; v_renews BOOLEAN := COALESCE((p_data->>'renews')::boolean, FALSE); v_notice INT := COALESCE((p_data->>'noticeDays')::int, 0);
BEGIN
    IF v_name IS NULL OR v_body IS NULL THEN RAISE EXCEPTION 'A template needs a name and the words.' USING ERRCODE = 'P0001'; END IF;
    IF NOT p_staff AND v_type = 'Staff' THEN RAISE EXCEPTION 'Staff agreements are kept on their own page.' USING ERRCODE = 'P0001'; END IF;
    IF v_renews AND v_months IS NULL THEN RAISE EXCEPTION 'Say how many months it runs for, so it can renew.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwareagreementtemplates t WHERE t.farmid = p_farmid AND lower(t.templatename) = lower(v_name) AND t.genericsoftwareagreementtemplateid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'You already have a template called "%".', v_name USING ERRCODE = 'P0001';
    END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwareagreementtemplates (farmid, templatename, agreementtype, body) VALUES (p_farmid, v_name, v_type, v_body) RETURNING genericsoftwareagreementtemplateid INTO v_id;
    END IF;
    UPDATE genericsoftwareagreementtemplates SET templatename = v_name, agreementtype = v_type, body = v_body, months = v_months, renews = v_renews, noticedays = v_notice, updatedby = p_by, updatedat = now()
    WHERE genericsoftwareagreementtemplateid = v_id AND farmid = p_farmid AND (agreementtype = 'Staff') = p_staff;
    IF NOT FOUND THEN RAISE EXCEPTION 'That template was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_template_delete(p_farmid TEXT, p_staff BOOLEAN, p_id INT)
RETURNS VOID LANGUAGE sql AS $$ DELETE FROM genericsoftwareagreementtemplates WHERE farmid = p_farmid AND genericsoftwareagreementtemplateid = p_id AND (agreementtype = 'Staff') = p_staff; $$;

CREATE OR REPLACE FUNCTION spgenericsoftware_agreement_list(p_farmid TEXT, p_staff BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_agreementjson(a) ORDER BY a.genericsoftwareagreementid DESC), '[]'::jsonb) FROM genericsoftwareagreements a WHERE a.farmid = p_farmid AND a.isstaff = p_staff;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_agreement_get(p_farmid TEXT, p_staff BOOLEAN, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_agreementjson(a) || jsonb_build_object('body', a.body, 'signedBody', a.signedbody, 'sentOn', a.senton, 'signedByThem', a.signedbythem, 'signedByUs', a.signedbyus, 'files', a.files, 'createdBy', a.createdby,
        'partyPhone', c.phonenumber, 'partyEmail', c.email, 'partyAddress', concat_ws(', ', NULLIF(c.address, ''), NULLIF(c.location, '')),
        'contactName', (SELECT k.contactname FROM genericsoftwarecontacts k WHERE k.farmid = p_farmid AND k.genericcustomerid = a.genericcustomerid AND k.isprimary AND NOT k.isdeleted LIMIT 1),
        'onboardingId', (SELECT max(o.genericsoftwareonboardingid) FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND o.genericsoftwareagreementid = a.genericsoftwareagreementid),
        'history', fngenericsoftware_historyjson(p_farmid, 'Agreement', p_id))
    FROM genericsoftwareagreements a LEFT JOIN genericcustomers c ON c.genericcustomerid = a.genericcustomerid AND c.farmid = a.farmid
    WHERE a.farmid = p_farmid AND a.genericsoftwareagreementid = p_id AND a.isstaff = p_staff;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_agreement_save(p_farmid TEXT, p_staff BOOLEAN, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id INT := p_id; o genericsoftwareagreements; v_seq INT;
    v_type     TEXT := CASE WHEN p_staff THEN 'Staff' ELSE COALESCE(fngenericsoftware_txt(p_data, 'type'), 'Service') END;
    v_title    TEXT := fngenericsoftware_txt(p_data, 'title');
    v_customer INT := CASE WHEN NOT p_staff THEN fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int) END;
    v_staffid  INT := CASE WHEN p_staff THEN fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int) END;
    v_party    TEXT := fngenericsoftware_txt(p_data, 'partyName');
    v_start    DATE := COALESCE(fngenericsoftware_txt(p_data, 'startDate')::date, fncompany_businessdate(p_farmid));
    v_end      DATE := fngenericsoftware_txt(p_data, 'endDate')::date;
    v_renews   BOOLEAN := COALESCE((p_data->>'renews')::boolean, FALSE);
    v_months   INT := (p_data->>'renewMonths')::int;
    v_notice   INT := COALESCE((p_data->>'noticeDays')::int, 0);
    v_value    NUMERIC := (p_data->>'value')::numeric;
BEGIN
    IF NOT p_staff AND v_type = 'Staff' THEN RAISE EXCEPTION 'Staff agreements are kept on their own page.' USING ERRCODE = 'P0001'; END IF;
    IF v_title IS NULL THEN RAISE EXCEPTION 'Give the agreement a title.' USING ERRCODE = 'P0001'; END IF;
    IF v_customer IS NOT NULL OR v_staffid IS NOT NULL THEN v_party := NULL; END IF;
    IF v_customer IS NULL AND v_staffid IS NULL AND v_party IS NULL THEN RAISE EXCEPTION 'Say who the agreement is with.' USING ERRCODE = 'P0001'; END IF;
    IF v_end < v_start THEN RAISE EXCEPTION 'The end date cannot be before the start.' USING ERRCODE = 'P0001'; END IF;
    IF v_renews AND (v_end IS NULL OR v_months IS NULL OR v_months NOT BETWEEN 1 AND 120) THEN RAISE EXCEPTION 'To renew by itself it needs an end date and the months to add each time (1 to 120).' USING ERRCODE = 'P0001'; END IF;
    IF v_notice < 0 OR v_notice > 3650 OR v_value < 0 THEN RAISE EXCEPTION 'The notice days and the value cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-agreement:' || p_farmid));
        SELECT COALESCE(max(x.agreementseq), 0) + 1 INTO v_seq FROM genericsoftwareagreements x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwareagreements (farmid, agreementseq, agreementnumber, agreementtype, isstaff, title, genericcustomerid, genericstaffid, partyname, startdate, createdby)
        VALUES (p_farmid, v_seq, fngenericsoftware_prefix(p_farmid, 'Agreement') || '-' || lpad(v_seq::text, GREATEST(4, length(v_seq::text)), '0'), v_type, p_staff, v_title, v_customer, v_staffid, v_party, v_start, p_by)
        RETURNING genericsoftwareagreementid INTO v_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', v_id, 'Written', NULL, p_by);
    ELSE
        SELECT * INTO o FROM genericsoftwareagreements WHERE genericsoftwareagreementid = v_id AND farmid = p_farmid AND isstaff = p_staff FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That agreement was not found.' USING ERRCODE = 'P0001'; END IF;
        IF o.stage <> 'Draft' THEN RAISE EXCEPTION 'Only a draft can be changed.%', CASE WHEN o.stage = 'Sent' THEN ' Take it back to draft first.' ELSE '' END USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericsoftwareagreements SET agreementtype = v_type, title = left(v_title, 200), genericcustomerid = v_customer, genericstaffid = v_staffid, partyname = v_party, partycontact = fngenericsoftware_txt(p_data, 'partyContact'),
        genericsoftwareproductid = fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int), startdate = v_start, enddate = v_end, agreementvalue = v_value,
        renews = v_renews, renewmonths = CASE WHEN v_renews THEN v_months END, noticedays = v_notice, body = fngenericsoftware_txt(p_data, 'body'), updatedat = now()
    WHERE genericsoftwareagreementid = v_id;
    RETURN v_id;
END;
$$;

-- send | draft | sign | files | extend | end | cancel. data: note, date, signedByThem, signedByUs, signedBody, files, endDate.
CREATE OR REPLACE FUNCTION spgenericsoftware_agreement_act(p_farmid TEXT, p_staff BOOLEAN, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE a genericsoftwareagreements; v_note TEXT := fngenericsoftware_txt(p_data, 'note'); v_today DATE := fncompany_businessdate(p_farmid); v_date DATE := COALESCE(fngenericsoftware_txt(p_data, 'date')::date, v_today);
        v_end DATE := fngenericsoftware_txt(p_data, 'endDate')::date; v_them TEXT := fngenericsoftware_txt(p_data, 'signedByThem'); v_us TEXT := fngenericsoftware_txt(p_data, 'signedByUs'); v_shown TEXT; v_term DATE;
BEGIN
    SELECT * INTO a FROM genericsoftwareagreements WHERE genericsoftwareagreementid = p_id AND farmid = p_farmid AND isstaff = p_staff FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That agreement was not found.' USING ERRCODE = 'P0001'; END IF;
    v_shown := fngenericsoftware_agreementstage(a);
    IF v_date > v_today THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'send' AND a.stage = 'Draft' THEN
        UPDATE genericsoftwareagreements SET stage = 'Sent', senton = v_date, updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Sent', v_note, p_by);
    ELSIF p_action = 'draft' AND a.stage = 'Sent' THEN
        UPDATE genericsoftwareagreements SET stage = 'Draft', senton = NULL, updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Back to draft', v_note, p_by);
    ELSIF p_action = 'sign' AND a.stage IN ('Draft', 'Sent') THEN
        IF v_them IS NULL OR v_us IS NULL THEN RAISE EXCEPTION 'Write who signed on each side.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareagreements SET stage = 'Signed', signedon = v_date, signedbythem = v_them, signedbyus = v_us, signedbody = COALESCE(fngenericsoftware_txt(p_data, 'signedBody'), a.body),
            files = fngenericsoftware_files(p_farmid, p_data->'files'), updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Signed', v_them || ' and ' || v_us, p_by);
    ELSIF p_action = 'files' AND a.stage IN ('Signed', 'Ended') THEN
        UPDATE genericsoftwareagreements SET files = fngenericsoftware_files(p_farmid, p_data->'files'), updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Signed copy changed', NULL, p_by);
    ELSIF p_action = 'extend' AND a.stage = 'Signed' THEN
        v_term := fngenericsoftware_termend(a);
        IF v_term IS NULL THEN RAISE EXCEPTION 'It has no end date, so there is nothing to extend.' USING ERRCODE = 'P0001'; END IF;
        IF v_note IS NULL THEN RAISE EXCEPTION 'Write the reason. It is kept in the history.' USING ERRCODE = 'P0001'; END IF;
        IF v_end IS NULL OR v_end <= v_term OR v_end < v_today THEN RAISE EXCEPTION 'The new end date must be after the old one, and not in the past.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareagreements SET enddate = v_end, updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Extended', 'From ' || to_char(v_term, 'DD Mon YYYY') || ' to ' || to_char(v_end, 'DD Mon YYYY') || '. ' || v_note, p_by);
    ELSIF p_action = 'end' AND v_shown IN ('Signed', 'Active') THEN
        IF v_note IS NULL THEN RAISE EXCEPTION 'Say why it ends early.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareagreements SET stage = 'Ended', renews = FALSE, enddate = GREATEST(v_date, a.startdate), updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Ended early', v_note, p_by);
    ELSIF p_action = 'cancel' AND a.stage IN ('Draft', 'Sent') THEN
        UPDATE genericsoftwareagreements SET stage = 'Cancelled', updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Cancelled', v_note, p_by);
    ELSE
        RAISE EXCEPTION 'That cannot be done while the agreement is "%".', lower(v_shown) USING ERRCODE = 'P0001';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_agreement_delete(p_farmid TEXT, p_staff BOOLEAN, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM genericsoftwareagreements WHERE genericsoftwareagreementid = p_id AND farmid = p_farmid AND isstaff = p_staff AND stage = 'Draft';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft can be deleted. Cancel it instead.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwarehistory WHERE farmid = p_farmid AND recordkind = 'Agreement' AND recordid = p_id;
END;
$$;

-- For the client's page: what they are starting, hold and signed.
CREATE OR REPLACE FUNCTION spgenericsoftware_client_lifecycle(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'onboardings', (SELECT COALESCE(jsonb_agg(fngenericsoftware_onboardingjson(o) ORDER BY o.genericsoftwareonboardingid DESC), '[]'::jsonb) FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND o.genericcustomerid = p_id),
        'licences', (SELECT COALESCE(jsonb_agg(fngenericsoftware_licencejson(l) ORDER BY l.genericsoftwarelicenceid DESC), '[]'::jsonb) FROM genericsoftwarelicences l WHERE l.farmid = p_farmid AND l.genericcustomerid = p_id),
        'agreements', (SELECT COALESCE(jsonb_agg(fngenericsoftware_agreementjson(a) ORDER BY a.genericsoftwareagreementid DESC), '[]'::jsonb) FROM genericsoftwareagreements a WHERE a.farmid = p_farmid AND a.genericcustomerid = p_id AND NOT a.isstaff))
    WHERE fngenericsoftware_need(p_farmid, 'client', p_id) IS NOT NULL;
$$;
