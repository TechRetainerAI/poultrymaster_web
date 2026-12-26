-- =============================================================================
-- 735_Winchester_GenericSoftwareBase.postgres.sql
--
-- Generic "SaaS / software company" (industry template SaaS), Group 1 of the plan
-- in SaaS.md: Software products, Client accounts, Support desk (with help articles)
-- and their Settings. Built beside the existing plans, subscriptions, billing runs
-- and coupons, which this file only READS and never changes.
--
--   Products  = genericsoftwareproducts, with modules, features, and what each
--               existing plan (a genericservices row) includes and its limits.
--   Clients   = the normal Generic customers, plus genericsoftwareclients (industry,
--               account manager, health...), contacts, products used and a log of
--               calls / meetings / notes. No second customer list.
--   Tickets   = genericsoftwaretickets: New -> InProgress -> Waiting -> Solved ->
--               Closed (and Reopened), replies kept apart from private notes, and
--               target times counted in the company's working hours. The clock
--               stops while a ticket waits for the client.
--
-- Moves no money. Safe to run more than once. Every object name starts with
-- genericsoftware / spgenericsoftware / fngenericsoftware.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericsoftwaresettings (
    farmid           TEXT PRIMARY KEY,
    ticketprefix     TEXT NOT NULL DEFAULT 'TK',
    workdays         INT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],   -- 1 = Monday ... 7 = Sunday
    workstart        TIME NOT NULL DEFAULT '08:00',
    workend          TIME NOT NULL DEFAULT '17:00',
    targets          JSONB NOT NULL,                            -- {"Urgent":{"reply":1,"fix":4},...} working hours, 0 = no target
    tickettypes      JSONB NOT NULL,
    industries       JSONB NOT NULL,
    leadsources      JSONB NOT NULL,
    warndays         INT NOT NULL DEFAULT 30,
    overduewatchdays INT NOT NULL DEFAULT 1,
    overdueriskdays  INT NOT NULL DEFAULT 30,
    nocontactdays    INT NOT NULL DEFAULT 60,
    updatedby        TEXT,
    updatedat        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwaresettings_prefix CHECK (length(btrim(ticketprefix)) BETWEEN 1 AND 8),
    CONSTRAINT ck_genericsoftwaresettings_hours  CHECK (workend > workstart),
    CONSTRAINT ck_genericsoftwaresettings_dow    CHECK (cardinality(workdays) BETWEEN 1 AND 7 AND workdays <@ ARRAY[1,2,3,4,5,6,7]),
    CONSTRAINT ck_genericsoftwaresettings_days   CHECK (warndays BETWEEN 0 AND 365 AND nocontactdays BETWEEN 0 AND 3650
                                                        AND overduewatchdays BETWEEN 1 AND 3650 AND overdueriskdays >= overduewatchdays)
);

CREATE TABLE IF NOT EXISTS genericsoftwareproducts (
    genericsoftwareproductid SERIAL PRIMARY KEY,
    farmid         TEXT NOT NULL,
    productname    TEXT NOT NULL,
    productcode    TEXT,
    description    TEXT,
    category       TEXT,
    logourl        TEXT,
    producttype    TEXT NOT NULL DEFAULT 'WebApp',
    stage          TEXT NOT NULL DEFAULT 'Live',
    currentversion TEXT,
    ownerstaffid   INT,
    websiteurl     TEXT,
    docsurl        TEXT,
    codeurl        TEXT,
    isarchived     BOOLEAN NOT NULL DEFAULT FALSE,
    createdby      TEXT,
    createdat      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareproducts_type  CHECK (producttype IN ('WebApp', 'MobileApp', 'DesktopApp', 'Api', 'Website', 'CustomSystem')),
    CONSTRAINT ck_genericsoftwareproducts_stage CHECK (stage IN ('Idea', 'InDevelopment', 'Beta', 'Live', 'Retired'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareproducts_name ON genericsoftwareproducts (farmid, lower(productname));

CREATE TABLE IF NOT EXISTS genericsoftwaremodules (
    genericsoftwaremoduleid  SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE CASCADE,
    modulename               TEXT NOT NULL,
    description              TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwaremodules ON genericsoftwaremodules (genericsoftwareproductid, lower(modulename));

CREATE TABLE IF NOT EXISTS genericsoftwarefeatures (
    genericsoftwarefeatureid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE CASCADE,
    genericsoftwaremoduleid  INT REFERENCES genericsoftwaremodules (genericsoftwaremoduleid) ON DELETE SET NULL,
    featurename              TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarefeatures ON genericsoftwarefeatures (genericsoftwareproductid, lower(featurename));

-- What an existing plan (genericservices) gives a client of this product.
CREATE TABLE IF NOT EXISTS genericsoftwareplans (
    genericsoftwareplanid    SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE CASCADE,
    genericserviceid         INT NOT NULL,
    featureids               INT[] NOT NULL DEFAULT '{}',
    moduleids                INT[] NOT NULL DEFAULT '{}',
    limits                   JSONB NOT NULL DEFAULT '{}'::jsonb,   -- users, branches, storageGb, records, messages; missing = no limit
    targets                  JSONB,                                -- own support targets; NULL = the company's
    updatedat                TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareplans ON genericsoftwareplans (genericsoftwareproductid, genericserviceid);

CREATE TABLE IF NOT EXISTS genericsoftwareclients (
    genericcustomerid INT PRIMARY KEY,
    farmid            TEXT NOT NULL,
    industry          TEXT,
    companysize       TEXT,
    website           TEXT,
    clientsince       DATE,
    managerstaffid    INT,
    leadsource        TEXT,
    tags              TEXT[] NOT NULL DEFAULT '{}',
    healthmark        TEXT,          -- set by hand; NULL = follow the suggestion
    healthnote        TEXT,
    healthsetby       TEXT,
    healthsetat       TIMESTAMPTZ,
    updatedat         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareclients_health CHECK (healthmark IS NULL OR healthmark IN ('Good', 'Watch', 'AtRisk'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareclients_farm ON genericsoftwareclients (farmid);

CREATE TABLE IF NOT EXISTS genericsoftwarecontacts (
    genericsoftwarecontactid SERIAL PRIMARY KEY,
    farmid            TEXT NOT NULL,
    genericcustomerid INT NOT NULL,
    contactname       TEXT NOT NULL,
    contactrole       TEXT NOT NULL DEFAULT 'MainUser',
    jobtitle          TEXT,
    phone             TEXT,
    email             TEXT,
    isprimary         BOOLEAN NOT NULL DEFAULT FALSE,
    isdeleted         BOOLEAN NOT NULL DEFAULT FALSE,
    createdat         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarecontacts_role CHECK (contactrole IN ('DecisionMaker', 'Billing', 'Technical', 'MainUser', 'Other'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarecontacts_customer ON genericsoftwarecontacts (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericsoftwareclientproducts (
    genericsoftwareclientproductid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericcustomerid        INT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    status                   TEXT NOT NULL DEFAULT 'Active',
    version                  TEXT,
    appurl                   TEXT,
    usercount                INT,
    startedon                DATE,
    notes                    TEXT,
    updatedat                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareclientproducts_status CHECK (status IN ('Trial', 'Active', 'Stopped')),
    CONSTRAINT ck_genericsoftwareclientproducts_users  CHECK (usercount IS NULL OR usercount >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareclientproducts ON genericsoftwareclientproducts (genericcustomerid, genericsoftwareproductid);

CREATE TABLE IF NOT EXISTS genericsoftwareclientnotes (
    genericsoftwareclientnoteid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericcustomerid        INT NOT NULL,
    genericsoftwarecontactid INT REFERENCES genericsoftwarecontacts (genericsoftwarecontactid),
    kind                     TEXT NOT NULL DEFAULT 'Note',
    happenedon               DATE NOT NULL,
    body                     TEXT NOT NULL,
    createdby                TEXT,
    createdat                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareclientnotes_kind CHECK (kind IN ('Call', 'Meeting', 'Visit', 'Email', 'WhatsApp', 'Note'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareclientnotes_customer ON genericsoftwareclientnotes (farmid, genericcustomerid, happenedon DESC);

CREATE TABLE IF NOT EXISTS genericsoftwarearticles (
    genericsoftwarearticleid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE SET NULL,
    title                    TEXT NOT NULL,
    body                     TEXT NOT NULL,
    ispublished              BOOLEAN NOT NULL DEFAULT FALSE,
    createdby                TEXT,
    updatedby                TEXT,
    updatedat                TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarearticles_farm ON genericsoftwarearticles (farmid);

CREATE TABLE IF NOT EXISTS genericsoftwareanswers (
    genericsoftwareanswerid SERIAL PRIMARY KEY,
    farmid                  TEXT NOT NULL,
    title                   TEXT NOT NULL,
    body                    TEXT NOT NULL,
    updatedat               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareanswers_farm ON genericsoftwareanswers (farmid);

CREATE TABLE IF NOT EXISTS genericsoftwaretickets (
    genericsoftwareticketid  SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    ticketseq                INT NOT NULL,
    ticketnumber             TEXT NOT NULL,
    genericcustomerid        INT NOT NULL,
    genericsoftwarecontactid INT REFERENCES genericsoftwarecontacts (genericsoftwarecontactid),
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    genericsoftwaremoduleid  INT REFERENCES genericsoftwaremodules (genericsoftwaremoduleid) ON DELETE SET NULL,
    version                  TEXT,
    subject                  TEXT NOT NULL,
    description              TEXT,
    files                    JSONB NOT NULL DEFAULT '[]'::jsonb,
    tickettype               TEXT NOT NULL,
    priority                 TEXT NOT NULL DEFAULT 'Normal',
    stage                    TEXT NOT NULL DEFAULT 'New',
    channel                  TEXT NOT NULL DEFAULT 'Phone',
    assignedstaffid          INT,
    openedat                 TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- The clock. Due times = clockstart + target + paused time, in working hours.
    clockstart               TIMESTAMPTZ NOT NULL DEFAULT now(),
    replyhours               NUMERIC(8,2) NOT NULL DEFAULT 0,
    fixhours                 NUMERIC(8,2) NOT NULL DEFAULT 0,
    pausedminutes            NUMERIC(12,2) NOT NULL DEFAULT 0,
    waitingsince             TIMESTAMPTZ,
    replywarnat              TIMESTAMPTZ,
    replydueat               TIMESTAMPTZ,
    fixwarnat                TIMESTAMPTZ,
    fixdueat                 TIMESTAMPTZ,
    firstreplyat             TIMESTAMPTZ,
    solvedat                 TIMESTAMPTZ,
    closedat                 TIMESTAMPTZ,
    reopencount              INT NOT NULL DEFAULT 0,
    duplicateofid            INT REFERENCES genericsoftwaretickets (genericsoftwareticketid),
    rating                   INT,
    ratingnote               TEXT,
    ratedat                  TIMESTAMPTZ,
    createdby                TEXT,
    updatedat                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwaretickets_priority CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
    CONSTRAINT ck_genericsoftwaretickets_stage    CHECK (stage IN ('New', 'InProgress', 'Waiting', 'Solved', 'Closed', 'Reopened')),
    CONSTRAINT ck_genericsoftwaretickets_channel  CHECK (channel IN ('Phone', 'WhatsApp', 'Email', 'Visit', 'Portal', 'Other')),
    CONSTRAINT ck_genericsoftwaretickets_rating   CHECK (rating IS NULL OR rating BETWEEN 1 AND 5)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwaretickets_seq  ON genericsoftwaretickets (farmid, ticketseq);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretickets_stage       ON genericsoftwaretickets (farmid, stage);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretickets_customer    ON genericsoftwaretickets (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericsoftwareticketmessages (
    genericsoftwareticketmessageid SERIAL PRIMARY KEY,
    farmid                  TEXT NOT NULL,
    genericsoftwareticketid INT NOT NULL REFERENCES genericsoftwaretickets (genericsoftwareticketid) ON DELETE CASCADE,
    kind                    TEXT NOT NULL,
    body                    TEXT NOT NULL,
    files                   JSONB NOT NULL DEFAULT '[]'::jsonb,
    createdby               TEXT,
    createdat               TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareticketmessages_kind CHECK (kind IN ('Reply', 'FromClient', 'Private'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareticketmessages ON genericsoftwareticketmessages (genericsoftwareticketid);

CREATE TABLE IF NOT EXISTS genericsoftwaretickethistory (
    genericsoftwaretickethistoryid SERIAL PRIMARY KEY,
    farmid                  TEXT NOT NULL,
    genericsoftwareticketid INT NOT NULL REFERENCES genericsoftwaretickets (genericsoftwareticketid) ON DELETE CASCADE,
    fromstage               TEXT,
    tostage                 TEXT,
    note                    TEXT,
    changedby               TEXT,
    changedat               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretickethistory ON genericsoftwaretickethistory (genericsoftwareticketid);

-- Two tickets about the same problem (often two different clients). lowid < highid.
CREATE TABLE IF NOT EXISTS genericsoftwareticketlinks (
    farmid TEXT NOT NULL,
    lowid  INT NOT NULL REFERENCES genericsoftwaretickets (genericsoftwareticketid) ON DELETE CASCADE,
    highid INT NOT NULL REFERENCES genericsoftwaretickets (genericsoftwareticketid) ON DELETE CASCADE,
    PRIMARY KEY (lowid, highid),
    CONSTRAINT ck_genericsoftwareticketlinks CHECK (lowid < highid)
);

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_settings(p_farmid TEXT)
RETURNS genericsoftwaresettings LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT s FROM genericsoftwaresettings s WHERE s.farmid = p_farmid),
        ROW(p_farmid, 'TK', ARRAY[1,2,3,4,5], '08:00'::time, '17:00'::time,
            '{"Urgent":{"reply":1,"fix":4},"High":{"reply":4,"fix":9},"Normal":{"reply":9,"fix":27},"Low":{"reply":18,"fix":45}}'::jsonb,
            '["Question","Bug","Feature request","Training","Access","Billing question","Change request"]'::jsonb,
            '["Education","Health","Finance","Retail","Hospitality","Manufacturing","Agriculture","Transport","Government","NGO / church","Other"]'::jsonb,
            '["Referral","Website","WhatsApp","Social media","Event","Reseller","Phone call","Other"]'::jsonb,
            30, 1, 30, 60, NULL, now())::genericsoftwaresettings);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_txt(p_data JSONB, p_key TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$ SELECT NULLIF(btrim(p_data->>p_key), ''); $$;

-- A web address that is safe to show as a link: always http or https.
CREATE OR REPLACE FUNCTION fngenericsoftware_url(p_url TEXT)
RETURNS TEXT LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE v TEXT := NULLIF(btrim(p_url), '');
BEGIN
    IF v IS NULL OR v ~* '^https?://[^\s]+$' THEN RETURN v; END IF;
    IF v ~ '\s' OR v ~ '://' OR v ~* '^(javascript|data|vbscript|file|mailto|tel|blob):' THEN
        RAISE EXCEPTION '"%" is not a web address. Use one like https://example.com.', left(v, 60) USING ERRCODE = 'P0001';
    END IF;
    RETURN 'https://' || v;
END;
$$;

-- Uploaded pictures only: paths the receipt upload made for THIS company.
CREATE OR REPLACE FUNCTION fngenericsoftware_files(p_farmid TEXT, p_files JSONB)
RETURNS JSONB LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE f TEXT;
BEGIN
    IF p_files IS NULL OR jsonb_typeof(p_files) <> 'array' THEN RETURN '[]'::jsonb; END IF;
    IF jsonb_array_length(p_files) > 10 THEN
        RAISE EXCEPTION 'At most 10 pictures at a time.' USING ERRCODE = 'P0001';
    END IF;
    FOR f IN SELECT jsonb_array_elements_text(p_files) LOOP
        IF left(f, length('/receipt-uploads/' || p_farmid || '/')) <> '/receipt-uploads/' || p_farmid || '/' OR position('..' IN f) > 0 THEN
            RAISE EXCEPTION 'That picture was not uploaded for this company.' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    RETURN p_files;
END;
$$;

-- A record named by the browser must exist in THIS company. NULL passes.
CREATE OR REPLACE FUNCTION fngenericsoftware_need(p_farmid TEXT, p_kind TEXT, p_id INT)
RETURNS INT LANGUAGE plpgsql STABLE AS $$
DECLARE v_ok BOOLEAN;
BEGIN
    IF p_id IS NULL THEN RETURN NULL; END IF;
    v_ok := CASE p_kind
        WHEN 'client'  THEN EXISTS (SELECT 1 FROM genericcustomers x WHERE x.genericcustomerid = p_id AND x.farmid = p_farmid AND COALESCE(x.isdeleted, FALSE) = FALSE)
        WHEN 'team member' THEN EXISTS (SELECT 1 FROM genericstaff x WHERE x.genericstaffid = p_id AND x.farmid = p_farmid AND COALESCE(x.isdeleted, FALSE) = FALSE)
        WHEN 'plan'    THEN EXISTS (SELECT 1 FROM genericservices x WHERE x.genericserviceid = p_id AND x.farmid = p_farmid AND COALESCE(x.isdeleted, FALSE) = FALSE)
        WHEN 'product' THEN EXISTS (SELECT 1 FROM genericsoftwareproducts x WHERE x.genericsoftwareproductid = p_id AND x.farmid = p_farmid)
        WHEN 'ticket'  THEN EXISTS (SELECT 1 FROM genericsoftwaretickets x WHERE x.genericsoftwareticketid = p_id AND x.farmid = p_farmid)
        ELSE FALSE END;
    IF NOT v_ok THEN RAISE EXCEPTION 'That % was not found in this company.', p_kind USING ERRCODE = 'P0001'; END IF;
    RETURN p_id;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_staffname(p_farmid TEXT, p_staffid INT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT NULLIF(btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, '')), '')
    FROM genericstaff st WHERE st.genericstaffid = p_staffid AND st.farmid = p_farmid;
$$;

-- p_from plus p_minutes of the company's working time.
CREATE OR REPLACE FUNCTION fngenericsoftware_addwork(p_farmid TEXT, p_from TIMESTAMPTZ, p_minutes NUMERIC)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE AS $$
DECLARE
    s       genericsoftwaresettings := fngenericsoftware_settings(p_farmid);
    v_tz    TEXT := fncompany_timezone(p_farmid);
    t       TIMESTAMP := p_from AT TIME ZONE v_tz;
    v_left  NUMERIC := GREATEST(COALESCE(p_minutes, 0), 0);
    v_open  TIMESTAMP;
    v_close TIMESTAMP;
    v_avail NUMERIC;
BEGIN
    FOR i IN 1..3000 LOOP
        IF EXTRACT(ISODOW FROM t)::int = ANY (s.workdays) THEN
            v_open := t::date + s.workstart;
            v_close := t::date + s.workend;
            IF t < v_open THEN t := v_open; END IF;
            IF t < v_close THEN
                v_avail := EXTRACT(EPOCH FROM (v_close - t)) / 60;
                IF v_left <= v_avail THEN
                    RETURN (t + (v_left * 60) * INTERVAL '1 second') AT TIME ZONE v_tz;
                END IF;
                v_left := v_left - v_avail;
            END IF;
        END IF;
        t := (t::date + 1)::timestamp;
    END LOOP;
    RETURN t AT TIME ZONE v_tz;
END;
$$;

-- Working minutes between two moments.
CREATE OR REPLACE FUNCTION fngenericsoftware_workminutes(p_farmid TEXT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS NUMERIC LANGUAGE plpgsql STABLE AS $$
DECLARE
    s   genericsoftwaresettings := fngenericsoftware_settings(p_farmid);
    v_tz TEXT := fncompany_timezone(p_farmid);
    a   TIMESTAMP := p_from AT TIME ZONE v_tz;
    b   TIMESTAMP := p_to AT TIME ZONE v_tz;
    v   NUMERIC;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to <= p_from THEN RETURN 0; END IF;
    SELECT COALESCE(SUM(GREATEST(EXTRACT(EPOCH FROM (LEAST(b, d::date + s.workend) - GREATEST(a, d::date + s.workstart))) / 60, 0)), 0) INTO v
    FROM generate_series(a::date::timestamp, b::date::timestamp, INTERVAL '1 day') d
    WHERE EXTRACT(ISODOW FROM d)::int = ANY (s.workdays);
    RETURN round(v, 2);
END;
$$;

-- Where a ticket may go from its stage (the web keeps a copy in
-- lib/generic/software.ts: keep the two the same).
CREATE OR REPLACE FUNCTION fngenericsoftware_nextstages(p_stage TEXT)
RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_stage
        WHEN 'New'        THEN ARRAY['InProgress', 'Waiting', 'Solved']
        WHEN 'InProgress' THEN ARRAY['Waiting', 'Solved']
        WHEN 'Waiting'    THEN ARRAY['InProgress', 'Solved']
        WHEN 'Solved'     THEN ARRAY['Closed', 'Reopened']
        WHEN 'Closed'     THEN ARRAY['Reopened']
        WHEN 'Reopened'   THEN ARRAY['InProgress', 'Waiting', 'Solved']
        ELSE ARRAY[]::text[] END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_stagelabel(p_stage TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_stage WHEN 'InProgress' THEN 'In progress' WHEN 'Waiting' THEN 'Waiting for client' ELSE p_stage END;
$$;

-- Target hours for a ticket: the client's plan if it has its own, else the company's.
CREATE OR REPLACE FUNCTION fngenericsoftware_target(p_farmid TEXT, p_customerid INT, p_productid INT, p_priority TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT pl.targets->p_priority
         FROM   genericsubscriptions su
         JOIN   genericsoftwareplans pl ON pl.genericserviceid = su.genericserviceid AND pl.farmid = su.farmid
         WHERE  su.farmid = p_farmid AND su.genericcustomerid = p_customerid AND su.status = 'Active'
           AND  pl.targets->p_priority IS NOT NULL
           AND  (p_productid IS NULL OR pl.genericsoftwareproductid = p_productid)
         ORDER  BY su.genericsubscriptionid DESC LIMIT 1),
        (fngenericsoftware_settings(p_farmid)).targets->p_priority,
        '{"reply":0,"fix":0}'::jsonb);
$$;

-- Recalculate a ticket's due times. p_refresh also re-reads the target hours.
CREATE OR REPLACE FUNCTION fngenericsoftware_retarget(p_ticketid INT, p_refresh BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE t genericsoftwaretickets; v JSONB;
BEGIN
    SELECT * INTO t FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_ticketid;
    IF p_refresh THEN
        v := fngenericsoftware_target(t.farmid, t.genericcustomerid, t.genericsoftwareproductid, t.priority);
        t.fixhours := GREATEST(COALESCE((v->>'fix')::numeric, 0), 0);
        IF t.firstreplyat IS NULL THEN t.replyhours := GREATEST(COALESCE((v->>'reply')::numeric, 0), 0); END IF;
    END IF;
    IF t.firstreplyat IS NULL THEN
        t.replywarnat := CASE WHEN t.replyhours > 0 THEN fngenericsoftware_addwork(t.farmid, t.clockstart, t.replyhours * 48 + t.pausedminutes) END;
        t.replydueat  := CASE WHEN t.replyhours > 0 THEN fngenericsoftware_addwork(t.farmid, t.clockstart, t.replyhours * 60 + t.pausedminutes) END;
    END IF;
    UPDATE genericsoftwaretickets SET
        replyhours = t.replyhours, fixhours = t.fixhours, replywarnat = t.replywarnat, replydueat = t.replydueat,
        fixwarnat = CASE WHEN t.fixhours > 0 THEN fngenericsoftware_addwork(t.farmid, t.clockstart, t.fixhours * 48 + t.pausedminutes) END,
        fixdueat  = CASE WHEN t.fixhours > 0 THEN fngenericsoftware_addwork(t.farmid, t.clockstart, t.fixhours * 60 + t.pausedminutes) END,
        updatedat = now()
    WHERE genericsoftwareticketid = p_ticketid;
END;
$$;

-- None | Met | Missed | Paused | OK | Close (last fifth of the time) | Late
CREATE OR REPLACE FUNCTION fngenericsoftware_clock(p_due TIMESTAMPTZ, p_warn TIMESTAMPTZ, p_done TIMESTAMPTZ, p_stage TEXT, p_waiting TIMESTAMPTZ, p_duplicate INT)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE
        WHEN p_due IS NULL OR p_duplicate IS NOT NULL THEN 'None'
        WHEN p_done IS NOT NULL THEN CASE WHEN p_done <= p_due THEN 'Met' ELSE 'Missed' END
        WHEN p_stage IN ('Solved', 'Closed') THEN 'None'
        WHEN p_stage = 'Waiting' THEN CASE WHEN p_due < p_waiting THEN 'Late' ELSE 'Paused' END
        WHEN now() > p_due THEN 'Late'
        WHEN now() > p_warn THEN 'Close'
        ELSE 'OK' END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_ticketjson(t genericsoftwaretickets)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'ticketId', t.genericsoftwareticketid, 'ticketNumber', t.ticketnumber, 'subject', t.subject,
        'customerId', t.genericcustomerid,
        'customerName', (SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = t.genericcustomerid AND c.farmid = t.farmid),
        'productId', t.genericsoftwareproductid,
        'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = t.genericsoftwareproductid),
        'type', t.tickettype, 'priority', t.priority, 'stage', t.stage, 'channel', t.channel,
        'staffId', t.assignedstaffid, 'staffName', fngenericsoftware_staffname(t.farmid, t.assignedstaffid),
        'openedAt', t.openedat, 'updatedAt', t.updatedat, 'solvedAt', t.solvedat, 'closedAt', t.closedat,
        'replyDueAt', t.replydueat, 'fixDueAt', t.fixdueat, 'firstReplyAt', t.firstreplyat,
        'replyClock', fngenericsoftware_clock(t.replydueat, t.replywarnat, t.firstreplyat, t.stage, t.waitingsince, t.duplicateofid),
        'fixClock', fngenericsoftware_clock(t.fixdueat, t.fixwarnat, t.solvedat, t.stage, t.waitingsince, t.duplicateofid),
        'rating', t.rating, 'reopenCount', t.reopencount, 'duplicateOfId', t.duplicateofid);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_islate(t genericsoftwaretickets)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT t.stage NOT IN ('Solved', 'Closed') AND 'Late' IN (
        fngenericsoftware_clock(t.replydueat, t.replywarnat, t.firstreplyat, t.stage, t.waitingsince, t.duplicateofid),
        fngenericsoftware_clock(t.fixdueat, t.fixwarnat, t.solvedat, t.stage, t.waitingsince, t.duplicateofid));
$$;

-- The health mark: a suggestion with its reasons, and the mark set by hand if any.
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

    -- No contact, only for clients who use something of ours.
    v_uses := v_active > 0 OR EXISTS (SELECT 1 FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.genericcustomerid = p_customerid AND q.status <> 'Stopped');
    IF v_uses AND s.nocontactdays > 0 THEN
        SELECT GREATEST(
            (SELECT max(n.happenedon) FROM genericsoftwareclientnotes n WHERE n.farmid = p_farmid AND n.genericcustomerid = p_customerid AND n.kind <> 'Note'),
            (SELECT max(t.openedat)::date FROM genericsoftwaretickets t WHERE t.farmid = p_farmid AND t.genericcustomerid = p_customerid),
            (SELECT max(m.createdat)::date FROM genericsoftwareticketmessages m JOIN genericsoftwaretickets t USING (genericsoftwareticketid)
              WHERE t.farmid = p_farmid AND t.genericcustomerid = p_customerid AND m.kind <> 'Private'),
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
-- 3. Settings and the lists every form needs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved', EXISTS (SELECT 1 FROM genericsoftwaresettings x WHERE x.farmid = p_farmid),
        'ticketPrefix', s.ticketprefix, 'workDays', to_jsonb(s.workdays),
        'workStart', to_char(s.workstart, 'HH24:MI'), 'workEnd', to_char(s.workend, 'HH24:MI'),
        'targets', s.targets, 'ticketTypes', s.tickettypes, 'industries', s.industries, 'leadSources', s.leadsources,
        'warnDays', s.warndays, 'overdueWatchDays', s.overduewatchdays, 'overdueRiskDays', s.overdueriskdays, 'noContactDays', s.nocontactdays)
    FROM fngenericsoftware_settings(p_farmid) s;
$$;

-- {"Urgent":{"reply":n,"fix":n},...}: all four priorities, no negative hours.
CREATE OR REPLACE FUNCTION fngenericsoftware_cleantargets(p JSONB)
RETURNS JSONB LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE k TEXT; o JSONB := '{}'::jsonb; r NUMERIC; f NUMERIC;
BEGIN
    IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN RETURN NULL; END IF;
    FOREACH k IN ARRAY ARRAY['Urgent', 'High', 'Normal', 'Low'] LOOP
        r := COALESCE((p->k->>'reply')::numeric, 0);
        f := COALESCE((p->k->>'fix')::numeric, 0);
        IF r < 0 OR f < 0 OR r > 5000 OR f > 5000 THEN
            RAISE EXCEPTION 'Target hours for % must be between 0 and 5,000.', k USING ERRCODE = 'P0001';
        END IF;
        IF r > 0 AND f > 0 AND f < r THEN
            RAISE EXCEPTION 'For %, the time to fix cannot be shorter than the time to the first reply.', k USING ERRCODE = 'P0001';
        END IF;
        o := o || jsonb_build_object(k, jsonb_build_object('reply', r, 'fix', f));
    END LOOP;
    RETURN o;
END;
$$;

-- A list of words: trimmed, no blanks, no repeats, at least one.
CREATE OR REPLACE FUNCTION fngenericsoftware_cleanlist(p JSONB, p_what TEXT)
RETURNS JSONB LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE o JSONB;
BEGIN
    IF p IS NULL OR jsonb_typeof(p) <> 'array' THEN RETURN NULL; END IF;
    SELECT jsonb_agg(w ORDER BY i) INTO o FROM (
        SELECT DISTINCT ON (lower(btrim(x))) left(btrim(x), 60) AS w, i
        FROM jsonb_array_elements_text(p) WITH ORDINALITY e(x, i) WHERE btrim(x) <> '' ORDER BY lower(btrim(x)), i) q;
    IF o IS NULL THEN RAISE EXCEPTION 'Keep at least one entry in "%".', p_what USING ERRCODE = 'P0001'; END IF;
    RETURN o;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE s genericsoftwaresettings := fngenericsoftware_settings(p_farmid);
BEGIN
    s.farmid       := p_farmid;
    s.ticketprefix := upper(COALESCE(fngenericsoftware_txt(p_data, 'ticketPrefix'), s.ticketprefix));
    IF s.ticketprefix !~ '^[A-Z0-9]{1,8}$' THEN
        RAISE EXCEPTION 'Ticket numbers must start with 1 to 8 letters or digits.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(p_data->'workDays') = 'array' THEN
        s.workdays := ARRAY(SELECT DISTINCT x::int FROM jsonb_array_elements_text(p_data->'workDays') x ORDER BY 1);
    END IF;
    IF cardinality(s.workdays) = 0 THEN RAISE EXCEPTION 'Choose at least one working day.' USING ERRCODE = 'P0001'; END IF;
    s.workstart := COALESCE(fngenericsoftware_txt(p_data, 'workStart')::time, s.workstart);
    s.workend   := COALESCE(fngenericsoftware_txt(p_data, 'workEnd')::time, s.workend);
    IF s.workend <= s.workstart THEN RAISE EXCEPTION 'The closing time must be after the opening time.' USING ERRCODE = 'P0001'; END IF;
    s.targets     := COALESCE(fngenericsoftware_cleantargets(p_data->'targets'), s.targets);
    s.tickettypes := COALESCE(fngenericsoftware_cleanlist(p_data->'ticketTypes', 'Ticket types'), s.tickettypes);
    s.industries  := COALESCE(fngenericsoftware_cleanlist(p_data->'industries', 'Industries'), s.industries);
    s.leadsources := COALESCE(fngenericsoftware_cleanlist(p_data->'leadSources', 'How clients find you'), s.leadsources);
    s.warndays         := COALESCE((p_data->>'warnDays')::int, s.warndays);
    s.overduewatchdays := COALESCE((p_data->>'overdueWatchDays')::int, s.overduewatchdays);
    s.overdueriskdays  := COALESCE((p_data->>'overdueRiskDays')::int, s.overdueriskdays);
    s.nocontactdays    := COALESCE((p_data->>'noContactDays')::int, s.nocontactdays);
    IF s.warndays NOT BETWEEN 0 AND 365 OR s.nocontactdays NOT BETWEEN 0 AND 3650 OR s.overduewatchdays NOT BETWEEN 1 AND 3650 THEN
        RAISE EXCEPTION 'One of the day counts is out of range.' USING ERRCODE = 'P0001';
    END IF;
    IF s.overdueriskdays < s.overduewatchdays THEN
        RAISE EXCEPTION '"At risk" for late payment must be at least as many days as "Watch".' USING ERRCODE = 'P0001';
    END IF;
    s.updatedby := p_by;
    s.updatedat := now();
    DELETE FROM genericsoftwaresettings WHERE farmid = p_farmid;
    INSERT INTO genericsoftwaresettings SELECT (s).*;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_lookups(p_farmid TEXT, p_userid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'staff', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid,
                    'name', COALESCE(fngenericsoftware_staffname(p_farmid, st.genericstaffid), 'Staff #' || st.genericstaffid),
                    'isMe', st.userid IS NOT NULL AND st.userid = p_userid) ORDER BY st.firstname, st.lastname), '[]'::jsonb)
                  FROM genericstaff st WHERE st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)),
        'clients', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', c.genericcustomerid, 'name', c.customername, 'phone', c.phonenumber,
                      'contacts', (SELECT COALESCE(jsonb_agg(jsonb_build_object('contactId', k.genericsoftwarecontactid, 'name', k.contactname) ORDER BY k.isprimary DESC, k.contactname), '[]'::jsonb)
                                   FROM genericsoftwarecontacts k WHERE k.farmid = p_farmid AND k.genericcustomerid = c.genericcustomerid AND NOT k.isdeleted),
                      'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', q.genericsoftwareproductid, 'version', q.version)), '[]'::jsonb)
                                   FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.genericcustomerid = c.genericcustomerid AND q.status <> 'Stopped'))
                      ORDER BY lower(c.customername)), '[]'::jsonb)
                    FROM genericcustomers c WHERE c.farmid = p_farmid AND COALESCE(c.isdeleted, FALSE) = FALSE AND c.isactive AND c.defaultcustomertype IS NULL),
        'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname, 'currentVersion', p.currentversion,
                      'modules', (SELECT COALESCE(jsonb_agg(jsonb_build_object('moduleId', m.genericsoftwaremoduleid, 'name', m.modulename) ORDER BY m.genericsoftwaremoduleid), '[]'::jsonb)
                                  FROM genericsoftwaremodules m WHERE m.genericsoftwareproductid = p.genericsoftwareproductid)) ORDER BY lower(p.productname)), '[]'::jsonb)
                     FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND NOT p.isarchived),
        'plans', (SELECT COALESCE(jsonb_agg(jsonb_build_object('serviceId', v.genericserviceid, 'name', v.servicename, 'price', v.defaultprice, 'frequency', v.billingfrequency) ORDER BY lower(v.servicename)), '[]'::jsonb)
                  FROM genericservices v WHERE v.farmid = p_farmid AND COALESCE(v.isdeleted, FALSE) = FALSE AND v.isactive AND v.billingfrequency IS NOT NULL),
        'answers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('answerId', a.genericsoftwareanswerid, 'title', a.title, 'body', a.body) ORDER BY lower(a.title)), '[]'::jsonb)
                    FROM genericsoftwareanswers a WHERE a.farmid = p_farmid));
$$;

-- ---------------------------------------------------------------------------
-- 4. Software products
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_productjson(p genericsoftwareproducts)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'productId', p.genericsoftwareproductid, 'name', p.productname, 'code', p.productcode, 'description', p.description,
        'category', p.category, 'logoUrl', p.logourl, 'type', p.producttype, 'stage', p.stage, 'currentVersion', p.currentversion,
        'ownerStaffId', p.ownerstaffid, 'ownerName', fngenericsoftware_staffname(p.farmid, p.ownerstaffid),
        'websiteUrl', p.websiteurl, 'docsUrl', p.docsurl, 'codeUrl', p.codeurl, 'isArchived', p.isarchived,
        'clients', (SELECT count(*) FROM genericsoftwareclientproducts q WHERE q.genericsoftwareproductid = p.genericsoftwareproductid AND q.status <> 'Stopped'),
        'users', (SELECT COALESCE(sum(q.usercount), 0) FROM genericsoftwareclientproducts q WHERE q.genericsoftwareproductid = p.genericsoftwareproductid AND q.status <> 'Stopped'),
        'openTickets', (SELECT count(*) FROM genericsoftwaretickets t WHERE t.genericsoftwareproductid = p.genericsoftwareproductid AND t.stage NOT IN ('Solved', 'Closed')),
        'plans', (SELECT count(*) FROM genericsoftwareplans l WHERE l.genericsoftwareproductid = p.genericsoftwareproductid));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_product_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_productjson(p) ORDER BY p.isarchived, lower(p.productname)), '[]'::jsonb)
    FROM genericsoftwareproducts p WHERE p.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_product_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_productjson(p) || jsonb_build_object(
        'modules', (SELECT COALESCE(jsonb_agg(jsonb_build_object('moduleId', m.genericsoftwaremoduleid, 'name', m.modulename, 'description', m.description) ORDER BY m.genericsoftwaremoduleid), '[]'::jsonb)
                    FROM genericsoftwaremodules m WHERE m.genericsoftwareproductid = p.genericsoftwareproductid),
        'features', (SELECT COALESCE(jsonb_agg(jsonb_build_object('featureId', f.genericsoftwarefeatureid, 'name', f.featurename, 'moduleId', f.genericsoftwaremoduleid) ORDER BY f.genericsoftwarefeatureid), '[]'::jsonb)
                     FROM genericsoftwarefeatures f WHERE f.genericsoftwareproductid = p.genericsoftwareproductid),
        'planDetails', (SELECT COALESCE(jsonb_agg(jsonb_build_object('serviceId', l.genericserviceid, 'name', v.servicename, 'price', v.defaultprice, 'frequency', v.billingfrequency,
                          'featureIds', to_jsonb(l.featureids), 'moduleIds', to_jsonb(l.moduleids), 'limits', l.limits, 'targets', l.targets,
                          'subscribers', (SELECT count(DISTINCT u.genericcustomerid) FROM genericsubscriptions u WHERE u.farmid = p_farmid AND u.genericserviceid = l.genericserviceid AND u.status = 'Active'))
                          ORDER BY v.defaultprice, v.servicename), '[]'::jsonb)
                        FROM genericsoftwareplans l JOIN genericservices v ON v.genericserviceid = l.genericserviceid AND v.farmid = l.farmid
                        WHERE l.genericsoftwareproductid = p.genericsoftwareproductid AND COALESCE(v.isdeleted, FALSE) = FALSE),
        'clientList', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', c.genericcustomerid, 'name', c.customername, 'status', q.status, 'version', q.version,
                         'behind', q.version IS NOT NULL AND p.currentversion IS NOT NULL AND q.version <> p.currentversion,
                         'users', q.usercount, 'appUrl', q.appurl, 'startedOn', q.startedon) ORDER BY lower(c.customername)), '[]'::jsonb)
                       FROM genericsoftwareclientproducts q JOIN genericcustomers c ON c.genericcustomerid = q.genericcustomerid AND c.farmid = q.farmid
                       WHERE q.genericsoftwareproductid = p.genericsoftwareproductid AND COALESCE(c.isdeleted, FALSE) = FALSE),
        'tickets', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(t) ORDER BY t.openedat DESC), '[]'::jsonb)
                    FROM genericsoftwaretickets t WHERE t.genericsoftwareproductid = p.genericsoftwareproductid AND t.stage NOT IN ('Solved', 'Closed')))
    FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.genericsoftwareproductid = p_id;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_product_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id   INT := (p_data->>'productId')::int;
    v_name TEXT := fngenericsoftware_txt(p_data, 'name');
    v_logo TEXT := fngenericsoftware_txt(p_data, 'logoUrl');
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'product', v_id);
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give the product a name.' USING ERRCODE = 'P0001'; END IF;
    IF v_logo IS NOT NULL THEN PERFORM fngenericsoftware_files(p_farmid, jsonb_build_array(v_logo)); END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND lower(p.productname) = lower(v_name) AND p.genericsoftwareproductid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'You already have a product called "%".', v_name USING ERRCODE = 'P0001';
    END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwareproducts (farmid, productname, createdby) VALUES (p_farmid, v_name, p_by) RETURNING genericsoftwareproductid INTO v_id;
    END IF;
    UPDATE genericsoftwareproducts SET
        productname = v_name, productcode = fngenericsoftware_txt(p_data, 'code'), description = fngenericsoftware_txt(p_data, 'description'),
        category = fngenericsoftware_txt(p_data, 'category'), logourl = v_logo,
        producttype = COALESCE(fngenericsoftware_txt(p_data, 'type'), producttype), stage = COALESCE(fngenericsoftware_txt(p_data, 'stage'), stage),
        currentversion = fngenericsoftware_txt(p_data, 'currentVersion'),
        ownerstaffid = fngenericsoftware_need(p_farmid, 'team member', (p_data->>'ownerStaffId')::int),
        websiteurl = fngenericsoftware_url(p_data->>'websiteUrl'), docsurl = fngenericsoftware_url(p_data->>'docsUrl'), codeurl = fngenericsoftware_url(p_data->>'codeUrl'),
        updatedat = now()
    WHERE genericsoftwareproductid = v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_product_archive(p_farmid TEXT, p_id INT, p_archived BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_id);
    UPDATE genericsoftwareproducts SET isarchived = p_archived, updatedat = now() WHERE genericsoftwareproductid = p_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_product_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_id);
    IF EXISTS (SELECT 1 FROM genericsoftwareclientproducts WHERE genericsoftwareproductid = p_id)
       OR EXISTS (SELECT 1 FROM genericsoftwaretickets WHERE genericsoftwareproductid = p_id) THEN
        RAISE EXCEPTION 'Clients or tickets use this product, so it cannot be deleted. Archive it instead: its history stays.' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM genericsoftwareproducts WHERE genericsoftwareproductid = p_id;
END;
$$;

-- Modules and features: one small save for both. kind = module | feature.
CREATE OR REPLACE FUNCTION spgenericsoftware_part_save(p_farmid TEXT, p_productid INT, p_kind TEXT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'id')::int; v_name TEXT := fngenericsoftware_txt(p_data, 'name'); v_module INT := (p_data->>'moduleId')::int;
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_productid);
    IF v_name IS NULL THEN RAISE EXCEPTION 'Type a name first.' USING ERRCODE = 'P0001'; END IF;
    IF p_kind = 'module' THEN
        IF EXISTS (SELECT 1 FROM genericsoftwaremodules WHERE genericsoftwareproductid = p_productid AND lower(modulename) = lower(v_name) AND genericsoftwaremoduleid IS DISTINCT FROM v_id) THEN
            RAISE EXCEPTION 'This product already has a module called "%".', v_name USING ERRCODE = 'P0001';
        END IF;
        IF v_id IS NULL THEN
            INSERT INTO genericsoftwaremodules (farmid, genericsoftwareproductid, modulename, description)
            VALUES (p_farmid, p_productid, v_name, fngenericsoftware_txt(p_data, 'description')) RETURNING genericsoftwaremoduleid INTO v_id;
        ELSE
            UPDATE genericsoftwaremodules SET modulename = v_name, description = fngenericsoftware_txt(p_data, 'description')
            WHERE genericsoftwaremoduleid = v_id AND genericsoftwareproductid = p_productid;
            IF NOT FOUND THEN RAISE EXCEPTION 'That module was not found.' USING ERRCODE = 'P0001'; END IF;
        END IF;
    ELSE
        IF v_module IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwaremodules WHERE genericsoftwaremoduleid = v_module AND genericsoftwareproductid = p_productid) THEN
            RAISE EXCEPTION 'That module is not part of this product.' USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM genericsoftwarefeatures WHERE genericsoftwareproductid = p_productid AND lower(featurename) = lower(v_name) AND genericsoftwarefeatureid IS DISTINCT FROM v_id) THEN
            RAISE EXCEPTION 'This product already has a feature called "%".', v_name USING ERRCODE = 'P0001';
        END IF;
        IF v_id IS NULL THEN
            INSERT INTO genericsoftwarefeatures (farmid, genericsoftwareproductid, genericsoftwaremoduleid, featurename)
            VALUES (p_farmid, p_productid, v_module, v_name) RETURNING genericsoftwarefeatureid INTO v_id;
        ELSE
            UPDATE genericsoftwarefeatures SET featurename = v_name, genericsoftwaremoduleid = v_module
            WHERE genericsoftwarefeatureid = v_id AND genericsoftwareproductid = p_productid;
            IF NOT FOUND THEN RAISE EXCEPTION 'That feature was not found.' USING ERRCODE = 'P0001'; END IF;
        END IF;
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_part_delete(p_farmid TEXT, p_productid INT, p_kind TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_productid);
    IF p_kind = 'module' THEN
        UPDATE genericsoftwareplans SET moduleids = array_remove(moduleids, p_id) WHERE genericsoftwareproductid = p_productid;
        DELETE FROM genericsoftwaremodules WHERE genericsoftwaremoduleid = p_id AND genericsoftwareproductid = p_productid;
    ELSE
        UPDATE genericsoftwareplans SET featureids = array_remove(featureids, p_id) WHERE genericsoftwareproductid = p_productid;
        DELETE FROM genericsoftwarefeatures WHERE genericsoftwarefeatureid = p_id AND genericsoftwareproductid = p_productid;
    END IF;
END;
$$;

-- What an existing plan includes. The plan itself (name, price, billing) is not touched.
CREATE OR REPLACE FUNCTION spgenericsoftware_plan_save(p_farmid TEXT, p_productid INT, p_serviceid INT, p_data JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_limits JSONB := '{}'::jsonb; k TEXT; n NUMERIC; v_features INT[]; v_modules INT[];
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_productid);
    PERFORM fngenericsoftware_need(p_farmid, 'plan', p_serviceid);
    FOREACH k IN ARRAY ARRAY['users', 'branches', 'storageGb', 'records', 'messages'] LOOP
        n := (p_data->'limits'->>k)::numeric;
        IF n < 0 THEN RAISE EXCEPTION 'A limit cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
        IF n IS NOT NULL THEN v_limits := v_limits || jsonb_build_object(k, n); END IF;
    END LOOP;
    v_features := ARRAY(SELECT f.genericsoftwarefeatureid FROM genericsoftwarefeatures f WHERE f.genericsoftwareproductid = p_productid
                        AND f.genericsoftwarefeatureid IN (SELECT x::int FROM jsonb_array_elements_text(COALESCE(p_data->'featureIds', '[]'::jsonb)) x) ORDER BY 1);
    v_modules := ARRAY(SELECT m.genericsoftwaremoduleid FROM genericsoftwaremodules m WHERE m.genericsoftwareproductid = p_productid
                       AND m.genericsoftwaremoduleid IN (SELECT x::int FROM jsonb_array_elements_text(COALESCE(p_data->'moduleIds', '[]'::jsonb)) x) ORDER BY 1);
    INSERT INTO genericsoftwareplans (farmid, genericsoftwareproductid, genericserviceid, featureids, moduleids, limits, targets)
    VALUES (p_farmid, p_productid, p_serviceid, v_features, v_modules, v_limits, fngenericsoftware_cleantargets(p_data->'targets'))
    ON CONFLICT (genericsoftwareproductid, genericserviceid) DO UPDATE SET
        featureids = EXCLUDED.featureids, moduleids = EXCLUDED.moduleids, limits = EXCLUDED.limits, targets = EXCLUDED.targets, updatedat = now();
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_plan_remove(p_farmid TEXT, p_productid INT, p_serviceid INT)
RETURNS VOID LANGUAGE sql AS $$
    DELETE FROM genericsoftwareplans WHERE farmid = p_farmid AND genericsoftwareproductid = p_productid AND genericserviceid = p_serviceid;
$$;

-- ---------------------------------------------------------------------------
-- 5. Client accounts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_clientjson(c genericcustomers)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'customerId', c.genericcustomerid, 'name', c.customername, 'phone', c.phonenumber, 'email', c.email, 'location', c.location, 'isActive', c.isactive,
        'industry', x.industry, 'companySize', x.companysize, 'website', x.website, 'clientSince', COALESCE(x.clientsince, c.createdat::date),
        'managerStaffId', x.managerstaffid, 'managerName', fngenericsoftware_staffname(c.farmid, x.managerstaffid),
        'leadSource', x.leadsource, 'tags', to_jsonb(COALESCE(x.tags, '{}')),
        'health', fngenericsoftware_health(c.farmid, c.genericcustomerid),
        'productNames', (SELECT COALESCE(jsonb_agg(p.productname ORDER BY lower(p.productname)), '[]'::jsonb)
                         FROM genericsoftwareclientproducts q JOIN genericsoftwareproducts p USING (genericsoftwareproductid)
                         WHERE q.farmid = c.farmid AND q.genericcustomerid = c.genericcustomerid AND q.status <> 'Stopped'),
        'openTickets', (SELECT count(*) FROM genericsoftwaretickets t WHERE t.farmid = c.farmid AND t.genericcustomerid = c.genericcustomerid AND t.stage NOT IN ('Solved', 'Closed')))
    FROM (SELECT 1) one LEFT JOIN genericsoftwareclients x ON x.genericcustomerid = c.genericcustomerid AND x.farmid = c.farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_client_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_clientjson(c) ORDER BY lower(c.customername)), '[]'::jsonb)
    FROM genericcustomers c WHERE c.farmid = p_farmid AND COALESCE(c.isdeleted, FALSE) = FALSE AND c.defaultcustomertype IS NULL;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_client_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_clientjson(c) || jsonb_build_object(
        'contacts', (SELECT COALESCE(jsonb_agg(jsonb_build_object('contactId', k.genericsoftwarecontactid, 'name', k.contactname, 'role', k.contactrole, 'jobTitle', k.jobtitle,
                       'phone', k.phone, 'email', k.email, 'isPrimary', k.isprimary) ORDER BY k.isprimary DESC, lower(k.contactname)), '[]'::jsonb)
                     FROM genericsoftwarecontacts k WHERE k.farmid = p_farmid AND k.genericcustomerid = p_id AND NOT k.isdeleted),
        'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', q.genericsoftwareproductid, 'name', p.productname, 'status', q.status, 'version', q.version,
                       'currentVersion', p.currentversion, 'appUrl', q.appurl, 'users', q.usercount, 'startedOn', q.startedon, 'notes', q.notes) ORDER BY lower(p.productname)), '[]'::jsonb)
                     FROM genericsoftwareclientproducts q JOIN genericsoftwareproducts p USING (genericsoftwareproductid) WHERE q.farmid = p_farmid AND q.genericcustomerid = p_id),
        'notes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('noteId', n.genericsoftwareclientnoteid, 'kind', n.kind, 'happenedOn', n.happenedon, 'body', n.body,
                    'contactName', (SELECT k.contactname FROM genericsoftwarecontacts k WHERE k.genericsoftwarecontactid = n.genericsoftwarecontactid),
                    'by', n.createdby) ORDER BY n.happenedon DESC, n.genericsoftwareclientnoteid DESC), '[]'::jsonb)
                  FROM genericsoftwareclientnotes n WHERE n.farmid = p_farmid AND n.genericcustomerid = p_id),
        'tickets', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(t) ORDER BY t.openedat DESC), '[]'::jsonb)
                    FROM genericsoftwaretickets t WHERE t.farmid = p_farmid AND t.genericcustomerid = p_id),
        'projects', (SELECT COALESCE(jsonb_agg(jsonb_build_object('projectId', j.genericprojectid, 'number', j.projectnumber, 'name', j.name, 'status', j.status) ORDER BY j.genericprojectid DESC), '[]'::jsonb)
                     FROM genericprojects j WHERE j.farmid = p_farmid AND j.genericcustomerid = p_id AND j.archivedat IS NULL))
    FROM genericcustomers c WHERE c.farmid = p_farmid AND c.genericcustomerid = p_id AND COALESCE(c.isdeleted, FALSE) = FALSE;
$$;

-- Read only: what the existing billing says about this client.
CREATE OR REPLACE FUNCTION spgenericsoftware_client_money(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'balance', (SELECT c.currentbalance FROM genericcustomers c WHERE c.farmid = p_farmid AND c.genericcustomerid = p_id),
        'subscriptions', (SELECT COALESCE(jsonb_agg(jsonb_build_object('number', u.subscriptionnumber, 'plan', v.servicename, 'status', u.status, 'frequency', u.billingfrequency,
                            'amount', u.billingamount - COALESCE(u.discountamount, 0) + COALESCE(u.taxamount, 0), 'nextBillingDate', u.nextbillingdate, 'endDate', u.enddate)
                            ORDER BY (u.status = 'Active') DESC, u.genericsubscriptionid DESC), '[]'::jsonb)
                          FROM genericsubscriptions u LEFT JOIN genericservices v ON v.genericserviceid = u.genericserviceid AND v.farmid = u.farmid
                          WHERE u.farmid = p_farmid AND u.genericcustomerid = p_id),
        'invoices', (SELECT COALESCE(jsonb_agg(q.x), '[]'::jsonb) FROM (
                        SELECT jsonb_build_object('saleId', s.genericsaleid, 'number', s.receiptnumber, 'date', s.saledate::date, 'dueDate', s.duedate, 'total', s.totalamount, 'balance', s.balance,
                          'status', s.status, 'overdue', s.status = 'Approved' AND s.balance > 0 AND s.duedate < fncompany_businessdate(p_farmid)) AS x
                        FROM genericsales s WHERE s.farmid = p_farmid AND s.genericcustomerid = p_id AND COALESCE(s.isdeleted, FALSE) = FALSE
                        ORDER BY s.saledate DESC, s.genericsaleid DESC LIMIT 20) q),
        'payments', (SELECT COALESCE(jsonb_agg(q.x), '[]'::jsonb) FROM (
                        SELECT jsonb_build_object('paymentId', y.genericcustomerpaymentid, 'date', y.paymentdate::date, 'amount', y.amount, 'method', y.paymentmethod, 'status', y.status) AS x
                        FROM genericcustomerpayments y WHERE y.farmid = p_farmid AND y.genericcustomerid = p_id
                        ORDER BY y.paymentdate DESC, y.genericcustomerpaymentid DESC LIMIT 20) q))
    WHERE fngenericsoftware_need(p_farmid, 'client', p_id) IS NOT NULL;
$$;

-- Saves the software side of a client. Without a customerId it first makes a normal Generic customer.
CREATE OR REPLACE FUNCTION spgenericsoftware_client_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'customerId')::int; v_name TEXT := fngenericsoftware_txt(p_data, 'name');
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'client', v_id);
    IF v_id IS NULL THEN
        IF v_name IS NULL THEN RAISE EXCEPTION 'Give the client a name.' USING ERRCODE = 'P0001'; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-client:' || p_farmid));
        IF EXISTS (SELECT 1 FROM genericcustomers c WHERE c.farmid = p_farmid AND lower(btrim(c.customername)) = lower(v_name) AND COALESCE(c.isdeleted, FALSE) = FALSE) THEN
            RAISE EXCEPTION '"%" is already one of your customers. Open them from the list instead.', v_name USING ERRCODE = 'P0001';
        END IF;
        v_id := spgenericcustomer_insert(p_farmid => p_farmid, p_customername => v_name, p_customertype => 'Business',
            p_phonenumber => fngenericsoftware_txt(p_data, 'phone'), p_email => fngenericsoftware_txt(p_data, 'email'), p_location => fngenericsoftware_txt(p_data, 'location'),
            p_address => NULL, p_creditlimit => 0, p_paymenttermsdays => 0, p_openingbalance => 0, p_assignedstaffid => NULL, p_isactive => TRUE, p_notes => NULL, p_createdby => p_by);
    END IF;
    INSERT INTO genericsoftwareclients (genericcustomerid, farmid) VALUES (v_id, p_farmid) ON CONFLICT (genericcustomerid) DO NOTHING;
    UPDATE genericsoftwareclients SET
        industry = fngenericsoftware_txt(p_data, 'industry'), companysize = fngenericsoftware_txt(p_data, 'companySize'),
        website = fngenericsoftware_url(p_data->>'website'), clientsince = fngenericsoftware_txt(p_data, 'clientSince')::date,
        managerstaffid = fngenericsoftware_need(p_farmid, 'team member', (p_data->>'managerStaffId')::int), leadsource = fngenericsoftware_txt(p_data, 'leadSource'),
        tags = ARRAY(SELECT DISTINCT left(btrim(x), 40) FROM jsonb_array_elements_text(COALESCE(p_data->'tags', '[]'::jsonb)) x WHERE btrim(x) <> '' ORDER BY 1),
        updatedat = now()
    WHERE genericcustomerid = v_id AND farmid = p_farmid;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_client_health(p_farmid TEXT, p_id INT, p_mark TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_mark TEXT := NULLIF(btrim(p_mark), '');
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'client', p_id);
    IF v_mark IS NOT NULL AND v_mark NOT IN ('Good', 'Watch', 'AtRisk') THEN RAISE EXCEPTION 'Choose Good, Watch or At risk.' USING ERRCODE = 'P0001'; END IF;
    IF v_mark IS NOT NULL AND NULLIF(btrim(p_note), '') IS NULL THEN
        RAISE EXCEPTION 'Say why you are setting the mark by hand.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericsoftwareclients (genericcustomerid, farmid) VALUES (p_id, p_farmid) ON CONFLICT (genericcustomerid) DO NOTHING;
    UPDATE genericsoftwareclients SET healthmark = v_mark, healthnote = CASE WHEN v_mark IS NULL THEN NULL ELSE btrim(p_note) END,
        healthsetby = CASE WHEN v_mark IS NULL THEN NULL ELSE p_by END, healthsetat = CASE WHEN v_mark IS NULL THEN NULL ELSE now() END, updatedat = now()
    WHERE genericcustomerid = p_id AND farmid = p_farmid;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_contact_save(p_farmid TEXT, p_customerid INT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'contactId')::int; v_name TEXT := fngenericsoftware_txt(p_data, 'name'); v_primary BOOLEAN := COALESCE((p_data->>'isPrimary')::boolean, FALSE);
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'client', p_customerid);
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give the contact a name.' USING ERRCODE = 'P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericsoftwarecontacts k WHERE k.farmid = p_farmid AND k.genericcustomerid = p_customerid AND NOT k.isdeleted AND k.genericsoftwarecontactid IS DISTINCT FROM v_id) THEN
        v_primary := TRUE;   -- the only contact is the main one
    END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwarecontacts (farmid, genericcustomerid, contactname) VALUES (p_farmid, p_customerid, v_name) RETURNING genericsoftwarecontactid INTO v_id;
    END IF;
    IF v_primary THEN
        UPDATE genericsoftwarecontacts SET isprimary = FALSE WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwarecontactid <> v_id;
    END IF;
    UPDATE genericsoftwarecontacts SET contactname = v_name, contactrole = COALESCE(fngenericsoftware_txt(p_data, 'role'), contactrole), jobtitle = fngenericsoftware_txt(p_data, 'jobTitle'),
        phone = fngenericsoftware_txt(p_data, 'phone'), email = fngenericsoftware_txt(p_data, 'email'), isprimary = v_primary
    WHERE genericsoftwarecontactid = v_id AND farmid = p_farmid AND genericcustomerid = p_customerid AND NOT isdeleted;
    IF NOT FOUND THEN RAISE EXCEPTION 'That contact was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN v_id;
END;
$$;

-- Hidden, not wiped: old tickets and notes still show the name.
CREATE OR REPLACE FUNCTION spgenericsoftware_contact_delete(p_farmid TEXT, p_customerid INT, p_id INT)
RETURNS VOID LANGUAGE sql AS $$
    UPDATE genericsoftwarecontacts SET isdeleted = TRUE, isprimary = FALSE WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwarecontactid = p_id;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_clientproduct_save(p_farmid TEXT, p_customerid INT, p_productid INT, p_data JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_users INT := (p_data->>'users')::int;
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'client', p_customerid);
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_productid);
    IF v_users < 0 THEN RAISE EXCEPTION 'Users cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwareclientproducts (farmid, genericcustomerid, genericsoftwareproductid) VALUES (p_farmid, p_customerid, p_productid)
    ON CONFLICT (genericcustomerid, genericsoftwareproductid) DO NOTHING;
    UPDATE genericsoftwareclientproducts SET status = COALESCE(fngenericsoftware_txt(p_data, 'status'), status), version = fngenericsoftware_txt(p_data, 'version'),
        appurl = fngenericsoftware_url(p_data->>'appUrl'), usercount = v_users, startedon = fngenericsoftware_txt(p_data, 'startedOn')::date, notes = fngenericsoftware_txt(p_data, 'notes'), updatedat = now()
    WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwareproductid = p_productid;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_clientproduct_delete(p_farmid TEXT, p_customerid INT, p_productid INT)
RETURNS VOID LANGUAGE sql AS $$
    DELETE FROM genericsoftwareclientproducts WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwareproductid = p_productid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_note_add(p_farmid TEXT, p_customerid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT; v_day DATE := COALESCE(fngenericsoftware_txt(p_data, 'happenedOn')::date, fncompany_businessdate(p_farmid)); v_contact INT := (p_data->>'contactId')::int;
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'client', p_customerid);
    IF fngenericsoftware_txt(p_data, 'body') IS NULL THEN RAISE EXCEPTION 'Write what happened first.' USING ERRCODE = 'P0001'; END IF;
    IF v_day > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_contact IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarecontacts k WHERE k.genericsoftwarecontactid = v_contact AND k.farmid = p_farmid AND k.genericcustomerid = p_customerid) THEN
        RAISE EXCEPTION 'That contact does not belong to this client.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericsoftwareclientnotes (farmid, genericcustomerid, genericsoftwarecontactid, kind, happenedon, body, createdby)
    VALUES (p_farmid, p_customerid, v_contact, COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Note'), v_day, btrim(p_data->>'body'), p_by)
    RETURNING genericsoftwareclientnoteid INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_note_delete(p_farmid TEXT, p_customerid INT, p_id INT)
RETURNS VOID LANGUAGE sql AS $$
    DELETE FROM genericsoftwareclientnotes WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwareclientnoteid = p_id;
$$;

-- ---------------------------------------------------------------------------
-- 6. Support desk
-- ---------------------------------------------------------------------------
-- Every open ticket, plus those solved or closed in the last p_days days.
CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_list(p_farmid TEXT, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(t) ORDER BY t.openedat DESC), '[]'::jsonb)
    FROM genericsoftwaretickets t
    WHERE t.farmid = p_farmid AND (t.stage NOT IN ('Solved', 'Closed') OR COALESCE(t.closedat, t.solvedat) > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 3650)));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_ticketjson(t) || jsonb_build_object(
        'description', t.description, 'files', t.files, 'version', t.version, 'contactId', t.genericsoftwarecontactid, 'moduleId', t.genericsoftwaremoduleid,
        'moduleName', (SELECT m.modulename FROM genericsoftwaremodules m WHERE m.genericsoftwaremoduleid = t.genericsoftwaremoduleid),
        'contact', (SELECT jsonb_build_object('name', k.contactname, 'phone', k.phone, 'email', k.email) FROM genericsoftwarecontacts k WHERE k.genericsoftwarecontactid = t.genericsoftwarecontactid),
        'customerPhone', (SELECT c.phonenumber FROM genericcustomers c WHERE c.genericcustomerid = t.genericcustomerid AND c.farmid = p_farmid),
        'replyHours', t.replyhours, 'fixHours', t.fixhours, 'waitingSince', t.waitingsince, 'createdBy', t.createdby, 'ratingNote', t.ratingnote,
        'nextStages', to_jsonb(fngenericsoftware_nextstages(t.stage)),
        'duplicateOfNumber', (SELECT d.ticketnumber FROM genericsoftwaretickets d WHERE d.genericsoftwareticketid = t.duplicateofid),
        'messages', (SELECT COALESCE(jsonb_agg(jsonb_build_object('messageId', m.genericsoftwareticketmessageid, 'kind', m.kind, 'body', m.body, 'files', m.files, 'by', m.createdby, 'at', m.createdat)
                       ORDER BY m.genericsoftwareticketmessageid), '[]'::jsonb) FROM genericsoftwareticketmessages m WHERE m.genericsoftwareticketid = t.genericsoftwareticketid),
        'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object('from', h.fromstage, 'to', h.tostage, 'note', h.note, 'by', h.changedby, 'at', h.changedat) ORDER BY h.genericsoftwaretickethistoryid DESC), '[]'::jsonb)
                    FROM genericsoftwaretickethistory h WHERE h.genericsoftwareticketid = t.genericsoftwareticketid),
        'linked', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(o) ORDER BY o.genericsoftwareticketid), '[]'::jsonb) FROM genericsoftwaretickets o
                   WHERE o.farmid = p_farmid AND o.genericsoftwareticketid IN (
                     SELECT CASE WHEN l.lowid = t.genericsoftwareticketid THEN l.highid ELSE l.lowid END FROM genericsoftwareticketlinks l WHERE t.genericsoftwareticketid IN (l.lowid, l.highid))),
        'duplicates', (SELECT COALESCE(jsonb_agg(jsonb_build_object('ticketId', d.genericsoftwareticketid, 'ticketNumber', d.ticketnumber, 'subject', d.subject) ORDER BY d.genericsoftwareticketid), '[]'::jsonb)
                       FROM genericsoftwaretickets d WHERE d.farmid = p_farmid AND d.duplicateofid = t.genericsoftwareticketid))
    FROM genericsoftwaretickets t WHERE t.farmid = p_farmid AND t.genericsoftwareticketid = p_id;
$$;

-- One save for a new ticket and for changing its details.
CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id       INT := p_id;
    o          genericsoftwaretickets;
    t          genericsoftwaretickets;
    v_customer INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_contact  INT := (p_data->>'contactId')::int;
    v_module   INT := (p_data->>'moduleId')::int;
    v_staff    INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_priority TEXT := COALESCE(fngenericsoftware_txt(p_data, 'priority'), 'Normal');
    v_seq      INT;
    v_notes    TEXT[] := '{}';
BEGIN
    IF v_customer IS NULL THEN RAISE EXCEPTION 'Choose the client the ticket is for.' USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_txt(p_data, 'subject') IS NULL THEN RAISE EXCEPTION 'Say what the problem is in a few words.' USING ERRCODE = 'P0001'; END IF;
    IF v_priority NOT IN ('Low', 'Normal', 'High', 'Urgent') THEN RAISE EXCEPTION 'Unknown priority "%".', v_priority USING ERRCODE = 'P0001'; END IF;
    IF v_contact IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarecontacts k WHERE k.genericsoftwarecontactid = v_contact AND k.farmid = p_farmid AND k.genericcustomerid = v_customer) THEN
        RAISE EXCEPTION 'That contact does not belong to this client.' USING ERRCODE = 'P0001';
    END IF;
    IF v_module IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwaremodules m WHERE m.genericsoftwaremoduleid = v_module AND m.genericsoftwareproductid = v_product) THEN
        RAISE EXCEPTION 'That module is not part of the product.' USING ERRCODE = 'P0001';
    END IF;

    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-ticket:' || p_farmid));
        SELECT COALESCE(max(x.ticketseq), 0) + 1 INTO v_seq FROM genericsoftwaretickets x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwaretickets (farmid, ticketseq, ticketnumber, genericcustomerid, subject, tickettype, files, createdby)
        VALUES (p_farmid, v_seq, (fngenericsoftware_settings(p_farmid)).ticketprefix || '-' || lpad(v_seq::text, GREATEST(4, length(v_seq::text)), '0'), v_customer,
                left(btrim(p_data->>'subject'), 200), COALESCE(fngenericsoftware_txt(p_data, 'type'), 'Question'), fngenericsoftware_files(p_farmid, p_data->'files'), p_by)
        RETURNING genericsoftwareticketid INTO v_id;
        INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, tostage, note, changedby) VALUES (p_farmid, v_id, 'New', 'Ticket opened', p_by);
    END IF;

    SELECT * INTO o FROM genericsoftwaretickets WHERE genericsoftwareticketid = v_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That ticket was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwaretickets SET
        genericcustomerid = v_customer, genericsoftwarecontactid = v_contact, genericsoftwareproductid = v_product, genericsoftwaremoduleid = v_module,
        version = fngenericsoftware_txt(p_data, 'version'), subject = left(btrim(p_data->>'subject'), 200), description = fngenericsoftware_txt(p_data, 'description'),
        tickettype = COALESCE(fngenericsoftware_txt(p_data, 'type'), tickettype), priority = v_priority, channel = COALESCE(fngenericsoftware_txt(p_data, 'channel'), channel),
        assignedstaffid = v_staff, updatedat = now()
    WHERE genericsoftwareticketid = v_id RETURNING * INTO t;

    IF p_id IS NOT NULL THEN
        IF o.priority <> t.priority THEN v_notes := v_notes || format('Priority: %s to %s', o.priority, t.priority); END IF;
        IF o.assignedstaffid IS DISTINCT FROM t.assignedstaffid THEN v_notes := v_notes || format('Assigned to %s', COALESCE(fngenericsoftware_staffname(p_farmid, t.assignedstaffid), 'nobody')); END IF;
        IF o.genericcustomerid <> t.genericcustomerid THEN v_notes := v_notes || 'Client changed'::text; END IF;
        IF cardinality(v_notes) > 0 THEN
            INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, note, changedby) VALUES (p_farmid, v_id, array_to_string(v_notes, '. '), p_by);
        END IF;
    END IF;
    -- New targets only when something they depend on changed, and only while it is open.
    IF p_id IS NULL OR (t.stage NOT IN ('Solved', 'Closed') AND (o.priority, o.genericcustomerid, COALESCE(o.genericsoftwareproductid, 0)) IS DISTINCT FROM (t.priority, t.genericcustomerid, COALESCE(t.genericsoftwareproductid, 0))) THEN
        PERFORM fngenericsoftware_retarget(v_id, TRUE);
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_move(p_farmid TEXT, p_id INT, p_stage TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE t genericsoftwaretickets; v_paused NUMERIC;
BEGIN
    SELECT * INTO t FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That ticket was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF t.stage = p_stage THEN RETURN; END IF;
    IF NOT (COALESCE(p_stage, '') = ANY (fngenericsoftware_nextstages(t.stage))) THEN
        RAISE EXCEPTION 'A ticket that is "%" cannot go to "%".', fngenericsoftware_stagelabel(t.stage), COALESCE(fngenericsoftware_stagelabel(p_stage), '?') USING ERRCODE = 'P0001';
    END IF;
    IF p_stage = 'Reopened' AND NULLIF(btrim(p_note), '') IS NULL THEN
        RAISE EXCEPTION 'Say why the ticket is opened again.' USING ERRCODE = 'P0001';
    END IF;
    v_paused := t.pausedminutes + CASE WHEN t.stage = 'Waiting' THEN fngenericsoftware_workminutes(p_farmid, t.waitingsince, now()) ELSE 0 END;
    UPDATE genericsoftwaretickets SET
        stage = p_stage,
        pausedminutes = CASE WHEN p_stage = 'Reopened' THEN 0 ELSE v_paused END,
        waitingsince = CASE WHEN p_stage = 'Waiting' THEN now() END,
        clockstart = CASE WHEN p_stage = 'Reopened' THEN now() ELSE clockstart END,
        solvedat = CASE WHEN p_stage = 'Solved' THEN now() WHEN p_stage = 'Reopened' THEN NULL ELSE solvedat END,
        closedat = CASE WHEN p_stage = 'Closed' THEN now() WHEN p_stage = 'Reopened' THEN NULL ELSE closedat END,
        reopencount = reopencount + CASE WHEN p_stage = 'Reopened' THEN 1 ELSE 0 END,
        duplicateofid = CASE WHEN p_stage = 'Reopened' THEN NULL ELSE duplicateofid END,
        updatedat = now()
    WHERE genericsoftwareticketid = p_id;
    IF t.stage = 'Waiting' OR p_stage = 'Reopened' THEN PERFORM fngenericsoftware_retarget(p_id, p_stage = 'Reopened'); END IF;
    INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, fromstage, tostage, note, changedby)
    VALUES (p_farmid, p_id, t.stage, p_stage, NULLIF(btrim(p_note), ''), p_by);
END;
$$;

-- A reply starts the work (and counts as the first reply); an answer from a client
-- we were waiting for starts the clock again. thenStage moves it on in the same step.
CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_message(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE t genericsoftwaretickets; v_kind TEXT := COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Reply'); v_then TEXT := fngenericsoftware_txt(p_data, 'thenStage'); v_id INT;
BEGIN
    SELECT * INTO t FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That ticket was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_txt(p_data, 'body') IS NULL THEN RAISE EXCEPTION 'Write the message first.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind NOT IN ('Reply', 'FromClient', 'Private') THEN RAISE EXCEPTION 'Unknown kind of message.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwareticketmessages (farmid, genericsoftwareticketid, kind, body, files, createdby)
    VALUES (p_farmid, p_id, v_kind, btrim(p_data->>'body'), fngenericsoftware_files(p_farmid, p_data->'files'), p_by) RETURNING genericsoftwareticketmessageid INTO v_id;
    UPDATE genericsoftwaretickets SET firstreplyat = CASE WHEN v_kind = 'Reply' THEN COALESCE(firstreplyat, now()) ELSE firstreplyat END, updatedat = now()
    WHERE genericsoftwareticketid = p_id;
    IF v_then IS NULL THEN
        IF v_kind = 'Reply' AND t.stage IN ('New', 'Reopened') THEN v_then := 'InProgress'; END IF;
        IF v_kind = 'FromClient' AND t.stage = 'Waiting' THEN v_then := 'InProgress'; END IF;
    END IF;
    IF v_then IS NOT NULL AND v_then <> t.stage THEN PERFORM spgenericsoftware_ticket_move(p_farmid, p_id, v_then, NULL, p_by); END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_rate(p_farmid TEXT, p_id INT, p_rating INT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF p_rating IS NULL OR p_rating NOT BETWEEN 1 AND 5 THEN RAISE EXCEPTION 'The rating is from 1 to 5.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwaretickets SET rating = p_rating, ratingnote = NULLIF(btrim(p_note), ''), ratedat = now(), updatedat = now()
    WHERE genericsoftwareticketid = p_id AND farmid = p_farmid AND stage IN ('Solved', 'Closed') AND duplicateofid IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'A ticket is rated after it is solved.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, note, changedby) VALUES (p_farmid, p_id, 'Client rating: ' || p_rating || ' of 5', p_by);
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_link(p_farmid TEXT, p_id INT, p_otherid INT, p_linked BOOLEAN, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_mine TEXT; v_other TEXT;
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'ticket', p_id);
    IF fngenericsoftware_need(p_farmid, 'ticket', p_otherid) IS NULL OR p_id = p_otherid THEN RAISE EXCEPTION 'Choose another ticket.' USING ERRCODE = 'P0001'; END IF;
    IF p_linked THEN
        INSERT INTO genericsoftwareticketlinks (farmid, lowid, highid) VALUES (p_farmid, LEAST(p_id, p_otherid), GREATEST(p_id, p_otherid)) ON CONFLICT DO NOTHING;
    ELSE
        DELETE FROM genericsoftwareticketlinks WHERE lowid = LEAST(p_id, p_otherid) AND highid = GREATEST(p_id, p_otherid);
    END IF;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT ticketnumber INTO v_mine FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_id;
    SELECT ticketnumber INTO v_other FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_otherid;
    INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, note, changedby) VALUES
        (p_farmid, p_id, CASE WHEN p_linked THEN 'Same problem as ' ELSE 'No longer linked to ' END || v_other, p_by),
        (p_farmid, p_otherid, CASE WHEN p_linked THEN 'Same problem as ' ELSE 'No longer linked to ' END || v_mine, p_by);
END;
$$;

-- The same client reported it twice: close this one and carry on in the other.
CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_merge(p_farmid TEXT, p_id INT, p_intoid INT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE t genericsoftwaretickets; k genericsoftwaretickets;
BEGIN
    IF p_id = p_intoid THEN RAISE EXCEPTION 'Choose another ticket.' USING ERRCODE = 'P0001'; END IF;
    PERFORM 1 FROM genericsoftwaretickets WHERE farmid = p_farmid AND genericsoftwareticketid IN (p_id, p_intoid) ORDER BY genericsoftwareticketid FOR UPDATE;
    SELECT * INTO t FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_id AND farmid = p_farmid;
    SELECT * INTO k FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_intoid AND farmid = p_farmid;
    IF t.genericsoftwareticketid IS NULL OR k.genericsoftwareticketid IS NULL THEN RAISE EXCEPTION 'That ticket was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF t.genericcustomerid <> k.genericcustomerid THEN
        RAISE EXCEPTION 'Those tickets are from different clients. Link them as the same problem instead.' USING ERRCODE = 'P0001';
    END IF;
    IF t.stage IN ('Solved', 'Closed') THEN RAISE EXCEPTION '% is already finished.', t.ticketnumber USING ERRCODE = 'P0001'; END IF;
    IF k.duplicateofid IS NOT NULL THEN RAISE EXCEPTION '% is itself a duplicate. Choose the ticket it was merged into.', k.ticketnumber USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwaretickets SET stage = 'Closed', closedat = now(), waitingsince = NULL, duplicateofid = p_intoid, updatedat = now() WHERE genericsoftwareticketid = p_id;
    -- Anything merged into this one before now follows it.
    UPDATE genericsoftwaretickets SET duplicateofid = p_intoid WHERE farmid = p_farmid AND duplicateofid = p_id;
    INSERT INTO genericsoftwareticketmessages (farmid, genericsoftwareticketid, kind, body, files, createdby)
    VALUES (p_farmid, p_intoid, 'Private', 'Merged from ' || t.ticketnumber || ': ' || t.subject || COALESCE(E'\n' || t.description, ''), t.files, p_by);
    INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, fromstage, tostage, note, changedby) VALUES
        (p_farmid, p_id, t.stage, 'Closed', 'Duplicate of ' || k.ticketnumber, p_by),
        (p_farmid, p_intoid, NULL, NULL, t.ticketnumber || ' was merged into this ticket', p_by);
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_answer_save(p_farmid TEXT, p_data JSONB)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'answerId')::int; v_t TEXT := fngenericsoftware_txt(p_data, 'title'); v_b TEXT := fngenericsoftware_txt(p_data, 'body');
BEGIN
    IF v_t IS NULL OR v_b IS NULL THEN RAISE EXCEPTION 'A saved answer needs a title and the answer.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwareanswers (farmid, title, body) VALUES (p_farmid, v_t, v_b) RETURNING genericsoftwareanswerid INTO v_id;
    ELSE
        UPDATE genericsoftwareanswers SET title = v_t, body = v_b, updatedat = now() WHERE genericsoftwareanswerid = v_id AND farmid = p_farmid;
        IF NOT FOUND THEN RAISE EXCEPTION 'That answer was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_answer_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE sql AS $$ DELETE FROM genericsoftwareanswers WHERE farmid = p_farmid AND genericsoftwareanswerid = p_id; $$;

CREATE OR REPLACE FUNCTION spgenericsoftware_article_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('articleId', a.genericsoftwarearticleid, 'title', a.title, 'body', a.body, 'isPublished', a.ispublished,
             'productId', a.genericsoftwareproductid, 'productName', p.productname, 'updatedBy', a.updatedby, 'updatedAt', a.updatedat) ORDER BY lower(a.title)), '[]'::jsonb)
    FROM genericsoftwarearticles a LEFT JOIN genericsoftwareproducts p USING (genericsoftwareproductid) WHERE a.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_article_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := (p_data->>'articleId')::int; v_t TEXT := fngenericsoftware_txt(p_data, 'title'); v_b TEXT := fngenericsoftware_txt(p_data, 'body'); v_p INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
BEGIN
    IF v_t IS NULL OR v_b IS NULL THEN RAISE EXCEPTION 'An article needs a title and the text.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        INSERT INTO genericsoftwarearticles (farmid, title, body, createdby) VALUES (p_farmid, v_t, v_b, p_by) RETURNING genericsoftwarearticleid INTO v_id;
    END IF;
    UPDATE genericsoftwarearticles SET title = v_t, body = v_b, genericsoftwareproductid = v_p, ispublished = COALESCE((p_data->>'isPublished')::boolean, FALSE), updatedby = p_by, updatedat = now()
    WHERE genericsoftwarearticleid = v_id AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'That article was not found.' USING ERRCODE = 'P0001'; END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_article_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE sql AS $$ DELETE FROM genericsoftwarearticles WHERE farmid = p_farmid AND genericsoftwarearticleid = p_id; $$;
