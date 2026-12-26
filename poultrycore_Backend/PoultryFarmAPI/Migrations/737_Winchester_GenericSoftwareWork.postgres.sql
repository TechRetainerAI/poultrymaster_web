-- =============================================================================
-- 737_Winchester_GenericSoftwareWork.postgres.sql
--
-- Generic "SaaS / software company", Group 3 of the plan in SaaS.md: Development board,
-- Releases, Time log and Change requests. Needs 735.
--
--   Board     = genericsoftwareitems (task, bug, feature request, improvement) with comments,
--               links, votes, sprints, and the support tickets each one came from.
--   Releases  = genericsoftwarereleases. Releasing sets the product's current version, so the
--               client pages show who is behind.
--   Time      = genericsoftwaretime, one running timer per person, and a weekly sheet a
--               manager approves. Rates and costs are read by one function of their own.
--   Changes   = genericsoftwarechanges: paid extra work. Billing makes ONE normal Generic
--               sale; deposits are normal customer payments. No other money is moved.
--
-- Adds only: no table or function from another migration is changed.
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericsoftwaresprints (
    genericsoftwaresprintid SERIAL PRIMARY KEY,
    farmid      TEXT NOT NULL,
    sprintname  TEXT NOT NULL,
    goal        TEXT,
    startdate   DATE NOT NULL,
    enddate     DATE NOT NULL,
    stage       TEXT NOT NULL DEFAULT 'Planned',
    result      JSONB,             -- what was finished and what was carried over, written once when it closes
    closedat    TIMESTAMPTZ,
    createdby   TEXT,
    createdat   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwaresprints_stage CHECK (stage IN ('Planned', 'Running', 'Closed')),
    CONSTRAINT ck_genericsoftwaresprints_dates CHECK (enddate >= startdate)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaresprints ON genericsoftwaresprints (farmid, stage);

CREATE TABLE IF NOT EXISTS genericsoftwarereleases (
    genericsoftwarereleaseid SERIAL PRIMARY KEY,
    farmid          TEXT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    version         TEXT NOT NULL,
    planneddate     DATE,
    releasedate     DATE,
    stage           TEXT NOT NULL DEFAULT 'Planned',
    notesnew        TEXT,
    notesimproved   TEXT,
    notesfixed      TEXT,
    checks          JSONB NOT NULL DEFAULT '{}'::jsonb,   -- {tested|backup|notes|told: {by, on}}
    previousversion TEXT,
    withdrawnreason TEXT,
    createdby       TEXT,
    createdat       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarereleases_stage CHECK (stage IN ('Planned', 'Testing', 'Released', 'Withdrawn'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarereleases ON genericsoftwarereleases (genericsoftwareproductid, lower(version));
CREATE INDEX IF NOT EXISTS ix_genericsoftwarereleases ON genericsoftwarereleases (farmid, stage);

CREATE TABLE IF NOT EXISTS genericsoftwarechanges (
    genericsoftwarechangeid SERIAL PRIMARY KEY,
    farmid          TEXT NOT NULL,
    changeseq       INT NOT NULL,
    changenumber    TEXT NOT NULL,
    genericcustomerid INT NOT NULL,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    genericprojectid INT,
    genericsoftwareticketid INT REFERENCES genericsoftwaretickets (genericsoftwareticketid),
    title           TEXT NOT NULL,
    wants           TEXT,
    why             TEXT,
    parts           JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{title, hours}]
    files           JSONB NOT NULL DEFAULT '[]'::jsonb,
    hours           NUMERIC(10,2),
    rate            NUMERIC(18,2),
    price           NUMERIC(18,2),
    taxpercent      NUMERIC(6,3) NOT NULL DEFAULT 0,
    daysneeded      INT,
    stage           TEXT NOT NULL DEFAULT 'New',
    senton          DATE,
    approvedby      TEXT,
    approvedon      DATE,
    declinedreason  TEXT,
    deliveredon     DATE,
    genericsaleid   INT,
    billcount       INT NOT NULL DEFAULT 0,
    billedtotal     NUMERIC(18,2),
    creditapplied   NUMERIC(18,2),
    billedon        DATE,
    createdby       TEXT,
    createdat       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarechanges_stage CHECK (stage IN ('New', 'Estimated', 'Sent', 'Approved', 'Declined', 'InProgress', 'Delivered', 'Billed')),
    CONSTRAINT ck_genericsoftwarechanges_money CHECK ((price IS NULL OR price >= 0) AND (rate IS NULL OR rate >= 0) AND (hours IS NULL OR hours >= 0) AND taxpercent BETWEEN 0 AND 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarechanges_seq ON genericsoftwarechanges (farmid, changeseq);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarechanges_customer ON genericsoftwarechanges (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericsoftwarechangepayments (
    genericsoftwarechangepaymentid SERIAL PRIMARY KEY,
    farmid      TEXT NOT NULL,
    genericsoftwarechangeid INT NOT NULL REFERENCES genericsoftwarechanges (genericsoftwarechangeid),
    paymentid   INT NOT NULL,
    kind        TEXT NOT NULL,
    createdby   TEXT,
    createdat   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarechangepayments_kind CHECK (kind IN ('Deposit', 'Payment'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarechangepayments ON genericsoftwarechangepayments (genericsoftwarechangeid);

CREATE TABLE IF NOT EXISTS genericsoftwareitems (
    genericsoftwareitemid SERIAL PRIMARY KEY,
    farmid          TEXT NOT NULL,
    itemseq         INT NOT NULL,
    itemnumber      TEXT NOT NULL,
    kind            TEXT NOT NULL,
    stage           TEXT NOT NULL DEFAULT 'Backlog',
    title           TEXT NOT NULL,
    description     TEXT,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    genericsoftwaremoduleid  INT REFERENCES genericsoftwaremodules (genericsoftwaremoduleid) ON DELETE SET NULL,
    genericsoftwaresprintid  INT REFERENCES genericsoftwaresprints (genericsoftwaresprintid) ON DELETE SET NULL,
    genericsoftwarereleaseid INT REFERENCES genericsoftwarereleases (genericsoftwarereleaseid) ON DELETE SET NULL,
    genericsoftwarechangeid  INT REFERENCES genericsoftwarechanges (genericsoftwarechangeid),
    priority        TEXT NOT NULL DEFAULT 'Normal',
    size            TEXT,
    assignedstaffid INT,
    duedate         DATE,
    labels          JSONB NOT NULL DEFAULT '[]'::jsonb,
    checklist       JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{text, done}]
    files           JSONB NOT NULL DEFAULT '[]'::jsonb,
    steps           TEXT,
    expected        TEXT,
    actual          TEXT,
    severity        TEXT,
    versionfound    TEXT,
    versionfixed    TEXT,
    decision        TEXT,
    decisionreason  TEXT,
    blockedreason   TEXT,
    doneat          TIMESTAMPTZ,
    createdby       TEXT,
    createdat       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareitems_kind     CHECK (kind IN ('Task', 'Bug', 'Feature', 'Improvement')),
    CONSTRAINT ck_genericsoftwareitems_stage    CHECK (stage IN ('Backlog', 'ToDo', 'InProgress', 'Review', 'Testing', 'Done')),
    CONSTRAINT ck_genericsoftwareitems_priority CHECK (priority IN ('Low', 'Normal', 'High', 'Urgent')),
    CONSTRAINT ck_genericsoftwareitems_size     CHECK (size IS NULL OR size IN ('XS', 'S', 'M', 'L', 'XL')),
    CONSTRAINT ck_genericsoftwareitems_severity CHECK (severity IS NULL OR severity IN ('Minor', 'Major', 'Critical')),
    CONSTRAINT ck_genericsoftwareitems_decision CHECK (decision IS NULL OR decision IN ('Planned', 'Later', 'No'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareitems_seq ON genericsoftwareitems (farmid, itemseq);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitems_stage   ON genericsoftwareitems (farmid, stage);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitems_sprint  ON genericsoftwareitems (genericsoftwaresprintid);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitems_release ON genericsoftwareitems (genericsoftwarereleaseid);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitems_change  ON genericsoftwareitems (genericsoftwarechangeid);

CREATE TABLE IF NOT EXISTS genericsoftwareitemcomments (
    genericsoftwareitemcommentid SERIAL PRIMARY KEY,
    farmid    TEXT NOT NULL,
    genericsoftwareitemid INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    body      TEXT NOT NULL,
    files     JSONB NOT NULL DEFAULT '[]'::jsonb,
    createdby TEXT,
    createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitemcomments ON genericsoftwareitemcomments (genericsoftwareitemid);

CREATE TABLE IF NOT EXISTS genericsoftwareitemhistory (
    genericsoftwareitemhistoryid SERIAL PRIMARY KEY,
    farmid     TEXT NOT NULL,
    recordkind TEXT NOT NULL,      -- Item, Release, Change, Sheet
    recordid   INT NOT NULL,
    action     TEXT NOT NULL,
    note       TEXT,
    changedby  TEXT,
    changedat  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitemhistory ON genericsoftwareitemhistory (farmid, recordkind, recordid);

-- Two board items that belong together. lowid < highid.
CREATE TABLE IF NOT EXISTS genericsoftwareitemlinks (
    lowid  INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    highid INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    farmid TEXT NOT NULL,
    PRIMARY KEY (lowid, highid),
    CONSTRAINT ck_genericsoftwareitemlinks CHECK (lowid < highid)
);

-- The support tickets a board item came from.
CREATE TABLE IF NOT EXISTS genericsoftwareitemtickets (
    genericsoftwareitemid   INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    genericsoftwareticketid INT NOT NULL REFERENCES genericsoftwaretickets (genericsoftwareticketid) ON DELETE CASCADE,
    farmid TEXT NOT NULL,
    PRIMARY KEY (genericsoftwareitemid, genericsoftwareticketid)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitemtickets ON genericsoftwareitemtickets (genericsoftwareticketid);

-- Clients who asked for a feature: one vote each.
CREATE TABLE IF NOT EXISTS genericsoftwareitemvotes (
    genericsoftwareitemid INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    genericcustomerid     INT NOT NULL,
    farmid    TEXT NOT NULL,
    note      TEXT,
    createdby TEXT,
    createdat TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (genericsoftwareitemid, genericcustomerid)
);

CREATE TABLE IF NOT EXISTS genericsoftwaretime (
    genericsoftwaretimeid SERIAL PRIMARY KEY,
    farmid          TEXT NOT NULL,
    genericstaffid  INT NOT NULL,
    workdate        DATE NOT NULL,
    minutes         INT NOT NULL,
    note            TEXT,
    genericcustomerid INT,
    genericprojectid  INT,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    genericsoftwareticketid  INT REFERENCES genericsoftwaretickets (genericsoftwareticketid),
    genericsoftwareitemid    INT REFERENCES genericsoftwareitems (genericsoftwareitemid),
    genericsoftwarechangeid  INT REFERENCES genericsoftwarechanges (genericsoftwarechangeid),   -- worked on: covered by its price
    billedchangeid           INT REFERENCES genericsoftwarechanges (genericsoftwarechangeid),   -- past hours charged on this one
    isbillable      BOOLEAN NOT NULL DEFAULT FALSE,
    createdby       TEXT,
    createdat       TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwaretime_minutes CHECK (minutes BETWEEN 1 AND 1440)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretime_staff    ON genericsoftwaretime (farmid, genericstaffid, workdate);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretime_customer ON genericsoftwaretime (farmid, genericcustomerid) WHERE isbillable;
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretime_item     ON genericsoftwaretime (genericsoftwareitemid);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretime_change   ON genericsoftwaretime (genericsoftwarechangeid);

CREATE TABLE IF NOT EXISTS genericsoftwaretimers (
    farmid         TEXT NOT NULL,
    genericstaffid INT NOT NULL,
    startedat      TIMESTAMPTZ NOT NULL DEFAULT now(),
    details        JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (farmid, genericstaffid)
);

-- No row = the week is still open. Monday to Sunday.
CREATE TABLE IF NOT EXISTS genericsoftwaresheets (
    genericsoftwaresheetid SERIAL PRIMARY KEY,
    farmid         TEXT NOT NULL,
    genericstaffid INT NOT NULL,
    weekstart      DATE NOT NULL,
    stage          TEXT NOT NULL,
    note           TEXT,
    submittedat    TIMESTAMPTZ,
    decidedby      TEXT,
    decidedat      TIMESTAMPTZ,
    CONSTRAINT ck_genericsoftwaresheets_stage CHECK (stage IN ('Submitted', 'Approved', 'Returned')),
    CONSTRAINT ck_genericsoftwaresheets_week  CHECK (extract(isodow FROM weekstart) = 1)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwaresheets ON genericsoftwaresheets (farmid, genericstaffid, weekstart);

-- genericstaffid 0 = the usual rate of the company.
CREATE TABLE IF NOT EXISTS genericsoftwarerates (
    farmid         TEXT NOT NULL,
    genericstaffid INT NOT NULL,
    billrate       NUMERIC(18,2),
    costrate       NUMERIC(18,2),
    updatedby      TEXT,
    updatedat      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (farmid, genericstaffid),
    CONSTRAINT ck_genericsoftwarerates CHECK (COALESCE(billrate, 0) >= 0 AND COALESCE(costrate, 0) >= 0)
);

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_worklog(p_farmid TEXT, p_kind TEXT, p_id INT, p_action TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericsoftwareitemhistory (farmid, recordkind, recordid, action, note, changedby)
    VALUES (p_farmid, p_kind, p_id, p_action, NULLIF(btrim(p_note), ''), p_by);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_worklogjson(p_farmid TEXT, p_kind TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('action', h.action, 'note', h.note, 'by', h.changedby, 'at', h.changedat) ORDER BY h.genericsoftwareitemhistoryid DESC), '[]'::jsonb)
    FROM genericsoftwareitemhistory h WHERE h.farmid = p_farmid AND h.recordkind = p_kind AND h.recordid = p_id;
$$;

-- A record named by the browser must exist in THIS company. NULL passes.
CREATE OR REPLACE FUNCTION fngenericsoftware_workneed(p_farmid TEXT, p_kind TEXT, p_id INT)
RETURNS INT LANGUAGE plpgsql STABLE AS $$
DECLARE v_ok BOOLEAN;
BEGIN
    IF p_id IS NULL THEN RETURN NULL; END IF;
    v_ok := CASE p_kind
        WHEN 'project'        THEN EXISTS (SELECT 1 FROM genericprojects x WHERE x.genericprojectid = p_id AND x.farmid = p_farmid)
        WHEN 'board item'     THEN EXISTS (SELECT 1 FROM genericsoftwareitems x WHERE x.genericsoftwareitemid = p_id AND x.farmid = p_farmid)
        WHEN 'sprint'         THEN EXISTS (SELECT 1 FROM genericsoftwaresprints x WHERE x.genericsoftwaresprintid = p_id AND x.farmid = p_farmid)
        WHEN 'release'        THEN EXISTS (SELECT 1 FROM genericsoftwarereleases x WHERE x.genericsoftwarereleaseid = p_id AND x.farmid = p_farmid)
        WHEN 'change request' THEN EXISTS (SELECT 1 FROM genericsoftwarechanges x WHERE x.genericsoftwarechangeid = p_id AND x.farmid = p_farmid)
        ELSE FALSE END;
    IF NOT v_ok THEN RAISE EXCEPTION 'That % was not found in this company.', p_kind USING ERRCODE = 'P0001'; END IF;
    RETURN p_id;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_itemstagelabel(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p WHEN 'ToDo' THEN 'To do' WHEN 'InProgress' THEN 'In progress' ELSE p END; $$;

-- Which stage a change request may go to next. lib/generic/software-work.ts keeps the same list.
CREATE OR REPLACE FUNCTION fngenericsoftware_changenext(p TEXT)
RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p
        WHEN 'New'        THEN ARRAY['Estimated']
        WHEN 'Estimated'  THEN ARRAY['Sent', 'Approved', 'Declined']
        WHEN 'Sent'       THEN ARRAY['Estimated', 'Approved', 'Declined']
        WHEN 'Declined'   THEN ARRAY['Estimated']
        WHEN 'Approved'   THEN ARRAY['InProgress', 'Declined']
        WHEN 'InProgress' THEN ARRAY['Delivered', 'Declined']
        WHEN 'Delivered'  THEN ARRAY['InProgress', 'Billed']
        ELSE ARRAY[]::TEXT[] END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_itemjson(i genericsoftwareitems)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'kind', i.kind, 'stage', i.stage, 'title', i.title,
        'productId', i.genericsoftwareproductid, 'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid),
        'sprintId', i.genericsoftwaresprintid, 'sprintName', (SELECT s.sprintname FROM genericsoftwaresprints s WHERE s.genericsoftwaresprintid = i.genericsoftwaresprintid),
        'releaseId', i.genericsoftwarereleaseid, 'releaseVersion', (SELECT r.version FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = i.genericsoftwarereleaseid),
        'releaseStage', (SELECT r.stage FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = i.genericsoftwarereleaseid),
        'changeId', i.genericsoftwarechangeid, 'changeNumber', (SELECT c.changenumber FROM genericsoftwarechanges c WHERE c.genericsoftwarechangeid = i.genericsoftwarechangeid),
        'priority', i.priority, 'size', i.size, 'severity', i.severity, 'staffId', i.assignedstaffid, 'staffName', fngenericsoftware_staffname(i.farmid, i.assignedstaffid),
        'dueDate', i.duedate, 'late', i.duedate IS NOT NULL AND i.stage <> 'Done' AND i.duedate < fncompany_businessdate(i.farmid),
        'labels', i.labels, 'checksDone', (SELECT count(*) FROM jsonb_array_elements(i.checklist) c WHERE (c->>'done')::boolean), 'checksTotal', jsonb_array_length(i.checklist),
        'decision', i.decision, 'blockedReason', i.blockedreason, 'doneAt', i.doneat,
        'votes', (SELECT count(*) FROM genericsoftwareitemvotes v WHERE v.genericsoftwareitemid = i.genericsoftwareitemid),
        'tickets', (SELECT count(*) FROM genericsoftwareitemtickets t WHERE t.genericsoftwareitemid = i.genericsoftwareitemid));
$$;

-- Tells the people on the support desk: a private note on every open ticket behind this item.
CREATE OR REPLACE FUNCTION fngenericsoftware_telltickets(p_farmid TEXT, p_itemid INT, p_body TEXT, p_by TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericsoftwareticketmessages (farmid, genericsoftwareticketid, kind, body, createdby)
    SELECT p_farmid, t.genericsoftwareticketid, 'Private', p_body, p_by
    FROM genericsoftwareitemtickets l JOIN genericsoftwaretickets t ON t.genericsoftwareticketid = l.genericsoftwareticketid AND t.farmid = p_farmid
    WHERE l.genericsoftwareitemid = p_itemid AND t.stage <> 'Closed';
$$;

-- Short lists for the forms of this group.
CREATE OR REPLACE FUNCTION spgenericsoftware_work_lookups(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'sprints', (SELECT COALESCE(jsonb_agg(jsonb_build_object('sprintId', s.genericsoftwaresprintid, 'name', s.sprintname, 'stage', s.stage) ORDER BY s.startdate DESC), '[]'::jsonb)
                    FROM genericsoftwaresprints s WHERE s.farmid = p_farmid),
        'releases', (SELECT COALESCE(jsonb_agg(jsonb_build_object('releaseId', r.genericsoftwarereleaseid, 'productId', r.genericsoftwareproductid, 'version', r.version, 'stage', r.stage) ORDER BY r.genericsoftwarereleaseid DESC), '[]'::jsonb)
                     FROM genericsoftwarereleases r WHERE r.farmid = p_farmid),
        'projects', (SELECT COALESCE(jsonb_agg(jsonb_build_object('projectId', p.genericprojectid, 'name', p.name, 'customerId', p.genericcustomerid) ORDER BY lower(p.name)), '[]'::jsonb)
                     FROM genericprojects p WHERE p.farmid = p_farmid AND p.archivedat IS NULL),
        'items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title, 'productId', i.genericsoftwareproductid, 'stage', i.stage) ORDER BY i.itemseq DESC), '[]'::jsonb)
                  FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND (i.stage <> 'Done' OR i.doneat > now() - interval '60 days')),
        'changes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('changeId', c.genericsoftwarechangeid, 'number', c.changenumber, 'title', c.title, 'customerId', c.genericcustomerid, 'stage', c.stage) ORDER BY c.changeseq DESC), '[]'::jsonb)
                    FROM genericsoftwarechanges c WHERE c.farmid = p_farmid AND c.stage IN ('Approved', 'InProgress')),
        'labels', (SELECT COALESCE(jsonb_agg(DISTINCT l), '[]'::jsonb) FROM genericsoftwareitems i, jsonb_array_elements_text(i.labels) l WHERE i.farmid = p_farmid));
$$;

-- ---------------------------------------------------------------------------
-- 3. Board
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_item_list(p_farmid TEXT, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
    WHERE i.farmid = p_farmid AND (i.stage <> 'Done' OR i.doneat > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 730)));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_itemjson(i) || jsonb_build_object(
        'description', i.description, 'moduleId', i.genericsoftwaremoduleid, 'moduleName', (SELECT m.modulename FROM genericsoftwaremodules m WHERE m.genericsoftwaremoduleid = i.genericsoftwaremoduleid),
        'checklist', i.checklist, 'files', i.files, 'steps', i.steps, 'expected', i.expected, 'actual', i.actual, 'versionFound', i.versionfound, 'versionFixed', i.versionfixed,
        'decisionReason', i.decisionreason, 'createdBy', i.createdby, 'createdAt', i.createdat,
        'minutes', (SELECT COALESCE(sum(t.minutes), 0) FROM genericsoftwaretime t WHERE t.genericsoftwareitemid = i.genericsoftwareitemid),
        'comments', (SELECT COALESCE(jsonb_agg(jsonb_build_object('commentId', c.genericsoftwareitemcommentid, 'body', c.body, 'files', c.files, 'by', c.createdby, 'at', c.createdat) ORDER BY c.genericsoftwareitemcommentid), '[]'::jsonb)
                     FROM genericsoftwareitemcomments c WHERE c.genericsoftwareitemid = i.genericsoftwareitemid),
        'linked', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(o) ORDER BY o.itemseq), '[]'::jsonb) FROM genericsoftwareitems o
                   WHERE o.farmid = p_farmid AND o.genericsoftwareitemid IN (SELECT CASE WHEN l.lowid = p_id THEN l.highid ELSE l.lowid END FROM genericsoftwareitemlinks l WHERE p_id IN (l.lowid, l.highid))),
        'askedBy', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', v.genericcustomerid, 'name', (SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = v.genericcustomerid AND c.farmid = p_farmid), 'note', v.note, 'at', v.createdat) ORDER BY v.createdat), '[]'::jsonb)
                    FROM genericsoftwareitemvotes v WHERE v.genericsoftwareitemid = i.genericsoftwareitemid),
        'ticketList', (SELECT COALESCE(jsonb_agg(jsonb_build_object('ticketId', t.genericsoftwareticketid, 'number', t.ticketnumber, 'subject', t.subject, 'stage', t.stage,
                         'customerName', (SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = t.genericcustomerid AND c.farmid = p_farmid)) ORDER BY t.ticketseq), '[]'::jsonb)
                       FROM genericsoftwareitemtickets l JOIN genericsoftwaretickets t ON t.genericsoftwareticketid = l.genericsoftwareticketid WHERE l.genericsoftwareitemid = i.genericsoftwareitemid),
        'history', fngenericsoftware_worklogjson(p_farmid, 'Item', i.genericsoftwareitemid))
    FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.genericsoftwareitemid = p_id;
$$;

-- Locks the item; a released one can no longer move or change version.
CREATE OR REPLACE FUNCTION fngenericsoftware_lockitem(p_farmid TEXT, p_id INT)
RETURNS genericsoftwareitems LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems;
BEGIN
    SELECT * INTO i FROM genericsoftwareitems WHERE genericsoftwareitemid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That board item was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN i;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_isreleased(p_releaseid INT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = p_releaseid AND r.stage = 'Released'); $$;

-- One save for a new item and for changing its details. The stage changes only with item_move.
CREATE OR REPLACE FUNCTION spgenericsoftware_item_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id       INT := p_id;
    o          genericsoftwareitems;
    v_kind     TEXT := COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Task');
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_module   INT := (p_data->>'moduleId')::int;
    v_staff    INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_sprint   INT := fngenericsoftware_workneed(p_farmid, 'sprint', (p_data->>'sprintId')::int);
    v_release  INT := fngenericsoftware_workneed(p_farmid, 'release', (p_data->>'releaseId')::int);
    v_change   INT := fngenericsoftware_workneed(p_farmid, 'change request', (p_data->>'changeId')::int);
    v_ticket   INT := fngenericsoftware_need(p_farmid, 'ticket', (p_data->>'ticketId')::int);
    v_decision TEXT := CASE WHEN v_kind = 'Feature' THEN fngenericsoftware_txt(p_data, 'decision') END;
    v_labels   JSONB;
    v_checks   JSONB;
    v_seq      INT;
    v_notes    TEXT[] := '{}';
BEGIN
    IF fngenericsoftware_txt(p_data, 'title') IS NULL THEN RAISE EXCEPTION 'Say what has to be done in a few words.' USING ERRCODE = 'P0001'; END IF;
    IF v_module IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwaremodules m WHERE m.genericsoftwaremoduleid = v_module AND m.genericsoftwareproductid = v_product) THEN
        RAISE EXCEPTION 'That module is not part of the product.' USING ERRCODE = 'P0001';
    END IF;
    IF v_release IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = v_release AND r.genericsoftwareproductid = v_product) THEN
        RAISE EXCEPTION 'That release belongs to another product.' USING ERRCODE = 'P0001';
    END IF;
    IF v_decision = 'No' AND fngenericsoftware_txt(p_data, 'decisionReason') IS NULL THEN
        RAISE EXCEPTION 'Say why the answer is no, so support can explain it.' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(jsonb_agg(DISTINCT left(btrim(l), 40)), '[]'::jsonb) INTO v_labels
      FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'labels') = 'array' THEN p_data->'labels' ELSE '[]'::jsonb END) l WHERE btrim(l) <> '';
    SELECT COALESCE(jsonb_agg(jsonb_build_object('text', left(btrim(c.v->>'text'), 200), 'done', COALESCE((c.v->>'done')::boolean, FALSE)) ORDER BY c.n), '[]'::jsonb) INTO v_checks
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_data->'checklist') = 'array' THEN p_data->'checklist' ELSE '[]'::jsonb END) WITH ORDINALITY c(v, n) WHERE NULLIF(btrim(c.v->>'text'), '') IS NOT NULL;

    IF v_id IS NULL THEN
        IF fngenericsoftware_isreleased(v_release) THEN RAISE EXCEPTION 'That version is already released.' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM genericsoftwaresprints s WHERE s.genericsoftwaresprintid = v_sprint AND s.stage = 'Closed') THEN RAISE EXCEPTION 'That sprint is closed.' USING ERRCODE = 'P0001'; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-item:' || p_farmid));
        SELECT COALESCE(max(x.itemseq), 0) + 1 INTO v_seq FROM genericsoftwareitems x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwareitems (farmid, itemseq, itemnumber, kind, title, stage, createdby)
        VALUES (p_farmid, v_seq, 'DEV-' || lpad(v_seq::text, GREATEST(4, length(v_seq::text)), '0'), v_kind, btrim(p_data->>'title'),
                CASE WHEN p_data->>'stage' = 'ToDo' AND v_decision IS DISTINCT FROM 'No' THEN 'ToDo' ELSE 'Backlog' END, p_by)
        RETURNING genericsoftwareitemid INTO v_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', v_id, 'Added', NULL, p_by);
    END IF;
    o := fngenericsoftware_lockitem(p_farmid, v_id);
    IF p_id IS NOT NULL THEN
        IF o.genericsoftwarereleaseid IS DISTINCT FROM v_release OR o.genericsoftwareproductid IS DISTINCT FROM v_product THEN
            IF fngenericsoftware_isreleased(o.genericsoftwarereleaseid) THEN RAISE EXCEPTION '% is already released, so its product and version stay. Make a new item instead.', o.itemnumber USING ERRCODE = 'P0001'; END IF;
            IF fngenericsoftware_isreleased(v_release) THEN RAISE EXCEPTION 'That version is already released.' USING ERRCODE = 'P0001'; END IF;
        END IF;
        IF o.genericsoftwaresprintid IS DISTINCT FROM v_sprint AND EXISTS (SELECT 1 FROM genericsoftwaresprints s WHERE s.genericsoftwaresprintid = v_sprint AND s.stage = 'Closed') THEN
            RAISE EXCEPTION 'That sprint is closed.' USING ERRCODE = 'P0001';
        END IF;
        IF v_decision = 'No' AND o.stage <> 'Backlog' THEN RAISE EXCEPTION 'Work has started on this. Put it back in the backlog first.' USING ERRCODE = 'P0001'; END IF;
        IF o.genericsoftwarechangeid IS NOT NULL AND v_change IS DISTINCT FROM o.genericsoftwarechangeid THEN v_change := o.genericsoftwarechangeid; END IF;   -- paid work stays paid work
    END IF;
    UPDATE genericsoftwareitems SET
        kind = v_kind, title = left(btrim(p_data->>'title'), 200), description = fngenericsoftware_txt(p_data, 'description'),
        genericsoftwareproductid = v_product, genericsoftwaremoduleid = v_module, genericsoftwaresprintid = v_sprint, genericsoftwarereleaseid = v_release, genericsoftwarechangeid = v_change,
        priority = COALESCE(fngenericsoftware_txt(p_data, 'priority'), 'Normal'), size = fngenericsoftware_txt(p_data, 'size'), assignedstaffid = v_staff, duedate = (NULLIF(p_data->>'dueDate', ''))::date,
        labels = v_labels, checklist = v_checks, files = fngenericsoftware_files(p_farmid, p_data->'files'),
        steps = CASE WHEN v_kind = 'Bug' THEN fngenericsoftware_txt(p_data, 'steps') END, expected = CASE WHEN v_kind = 'Bug' THEN fngenericsoftware_txt(p_data, 'expected') END,
        actual = CASE WHEN v_kind = 'Bug' THEN fngenericsoftware_txt(p_data, 'actual') END, severity = CASE WHEN v_kind = 'Bug' THEN COALESCE(fngenericsoftware_txt(p_data, 'severity'), 'Major') END,
        versionfound = CASE WHEN v_kind = 'Bug' THEN fngenericsoftware_txt(p_data, 'versionFound') END, versionfixed = CASE WHEN v_kind = 'Bug' THEN fngenericsoftware_txt(p_data, 'versionFixed') END,
        decision = v_decision, decisionreason = CASE WHEN v_decision IS NOT NULL THEN fngenericsoftware_txt(p_data, 'decisionReason') END, updatedat = now()
    WHERE genericsoftwareitemid = v_id;
    IF v_ticket IS NOT NULL THEN PERFORM fngenericsoftware_itemticket(p_farmid, v_id, v_ticket, TRUE, p_by); END IF;

    IF p_id IS NOT NULL THEN
        IF o.assignedstaffid IS DISTINCT FROM v_staff THEN v_notes := v_notes || format('Given to %s', COALESCE(fngenericsoftware_staffname(p_farmid, v_staff), 'nobody')); END IF;
        IF o.genericsoftwaresprintid IS DISTINCT FROM v_sprint THEN v_notes := v_notes || format('Sprint: %s', COALESCE((SELECT s.sprintname FROM genericsoftwaresprints s WHERE s.genericsoftwaresprintid = v_sprint), 'none')); END IF;
        IF o.genericsoftwarereleaseid IS DISTINCT FROM v_release THEN v_notes := v_notes || format('Version: %s', COALESCE((SELECT r.version FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = v_release), 'none')); END IF;
        IF o.decision IS DISTINCT FROM v_decision THEN v_notes := v_notes || format('Decision: %s', COALESCE(v_decision, 'open')); END IF;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', v_id, 'Changed', array_to_string(v_notes, '. '), p_by);
    END IF;
    RETURN v_id;
END;
$$;

-- Joins or parts a board item and a ticket. A feature request then also counts the ticket's client as asking.
CREATE OR REPLACE FUNCTION fngenericsoftware_itemticket(p_farmid TEXT, p_itemid INT, p_ticketid INT, p_linked BOOLEAN, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_item genericsoftwareitems; v_ticket genericsoftwaretickets; n INT;
BEGIN
    PERFORM fngenericsoftware_workneed(p_farmid, 'board item', p_itemid);
    PERFORM fngenericsoftware_need(p_farmid, 'ticket', p_ticketid);
    SELECT * INTO v_item FROM genericsoftwareitems WHERE genericsoftwareitemid = p_itemid;
    SELECT * INTO v_ticket FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_ticketid;
    IF p_linked THEN
        INSERT INTO genericsoftwareitemtickets (genericsoftwareitemid, genericsoftwareticketid, farmid) VALUES (p_itemid, p_ticketid, p_farmid) ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF v_item.kind = 'Feature' THEN
            INSERT INTO genericsoftwareitemvotes (genericsoftwareitemid, genericcustomerid, farmid, note, createdby)
            VALUES (p_itemid, v_ticket.genericcustomerid, p_farmid, 'From ' || v_ticket.ticketnumber, p_by) ON CONFLICT DO NOTHING;
        END IF;
    ELSE
        DELETE FROM genericsoftwareitemtickets WHERE genericsoftwareitemid = p_itemid AND genericsoftwareticketid = p_ticketid;
        GET DIAGNOSTICS n = ROW_COUNT;
    END IF;
    IF n > 0 THEN
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_itemid, CASE WHEN p_linked THEN 'Ticket joined' ELSE 'Ticket taken off' END, v_ticket.ticketnumber || ' ' || v_ticket.subject, p_by);
        INSERT INTO genericsoftwaretickethistory (farmid, genericsoftwareticketid, note, changedby)
        VALUES (p_farmid, p_ticketid, CASE WHEN p_linked THEN 'On the development board as ' ELSE 'No longer joined to ' END || v_item.itemnumber, p_by);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_move(p_farmid TEXT, p_id INT, p_stage TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id); v_version TEXT;
BEGIN
    IF i.stage = p_stage THEN RETURN; END IF;
    IF COALESCE(p_stage, '') NOT IN ('Backlog', 'ToDo', 'InProgress', 'Review', 'Testing', 'Done') THEN RAISE EXCEPTION 'Unknown column.' USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_isreleased(i.genericsoftwarereleaseid) THEN RAISE EXCEPTION '% is already released. If it came back, make a new item.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF i.decision = 'No' THEN RAISE EXCEPTION 'The decision on % is no. Change the decision first.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF p_stage = 'Done' AND i.blockedreason IS NOT NULL THEN RAISE EXCEPTION '% is blocked: %. Take the block off first.', i.itemnumber, i.blockedreason USING ERRCODE = 'P0001'; END IF;
    IF i.stage = 'Done' AND EXISTS (SELECT 1 FROM genericsoftwarechanges c WHERE c.genericsoftwarechangeid = i.genericsoftwarechangeid AND c.stage IN ('Delivered', 'Billed')) THEN
        RAISE EXCEPTION 'The change request for % is already delivered.', i.itemnumber USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsoftwareitems SET stage = p_stage, doneat = CASE WHEN p_stage = 'Done' THEN now() END, updatedat = now() WHERE genericsoftwareitemid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Moved', fngenericsoftware_itemstagelabel(i.stage) || ' to ' || fngenericsoftware_itemstagelabel(p_stage), p_by);
    -- Work on an approved change request has begun.
    IF p_stage NOT IN ('Backlog', 'ToDo') THEN
        UPDATE genericsoftwarechanges SET stage = 'InProgress', updatedat = now() WHERE genericsoftwarechangeid = i.genericsoftwarechangeid AND farmid = p_farmid AND stage = 'Approved';
        IF FOUND THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Change', i.genericsoftwarechangeid, 'Work started', i.itemnumber, p_by); END IF;
    END IF;
    IF p_stage = 'Done' THEN
        SELECT r.version INTO v_version FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = i.genericsoftwarereleaseid;
        PERFORM fngenericsoftware_telltickets(p_farmid, p_id, i.itemnumber || ' "' || i.title || '" is done.' || COALESCE(' It goes out with version ' || v_version || '.', ' It is not in a release yet.'), p_by);
    ELSIF i.stage = 'Done' THEN
        PERFORM fngenericsoftware_telltickets(p_farmid, p_id, i.itemnumber || ' "' || i.title || '" is being worked on again.', p_by);
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_block(p_farmid TEXT, p_id INT, p_reason TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id); v TEXT := NULLIF(btrim(p_reason), '');
BEGIN
    IF v IS NOT NULL AND i.stage = 'Done' THEN RAISE EXCEPTION '% is already done.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwareitems SET blockedreason = left(v, 300), updatedat = now() WHERE genericsoftwareitemid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, CASE WHEN v IS NULL THEN 'Block taken off' ELSE 'Blocked' END, v, p_by);
END;
$$;

-- Ticks one line of the checklist (counted from 0).
CREATE OR REPLACE FUNCTION spgenericsoftware_item_tick(p_farmid TEXT, p_id INT, p_line INT, p_done BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id);
BEGIN
    IF p_line < 0 OR p_line >= jsonb_array_length(i.checklist) THEN RAISE EXCEPTION 'That line is no longer on the checklist.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwareitems SET checklist = jsonb_set(checklist, ARRAY[p_line::text, 'done'], to_jsonb(COALESCE(p_done, FALSE))), updatedat = now() WHERE genericsoftwareitemid = p_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_comment(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v INT;
BEGIN
    PERFORM fngenericsoftware_workneed(p_farmid, 'board item', p_id);
    IF fngenericsoftware_txt(p_data, 'body') IS NULL THEN RAISE EXCEPTION 'Write something first.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwareitemcomments (farmid, genericsoftwareitemid, body, files, createdby) VALUES (p_farmid, p_id, btrim(p_data->>'body'), fngenericsoftware_files(p_farmid, p_data->'files'), p_by)
    RETURNING genericsoftwareitemcommentid INTO v;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_link(p_farmid TEXT, p_id INT, p_otherid INT, p_linked BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_workneed(p_farmid, 'board item', p_id), fngenericsoftware_workneed(p_farmid, 'board item', p_otherid);
    IF p_id = p_otherid OR p_otherid IS NULL THEN RAISE EXCEPTION 'Choose another item.' USING ERRCODE = 'P0001'; END IF;
    IF p_linked THEN INSERT INTO genericsoftwareitemlinks (farmid, lowid, highid) VALUES (p_farmid, LEAST(p_id, p_otherid), GREATEST(p_id, p_otherid)) ON CONFLICT DO NOTHING;
    ELSE DELETE FROM genericsoftwareitemlinks WHERE farmid = p_farmid AND lowid = LEAST(p_id, p_otherid) AND highid = GREATEST(p_id, p_otherid); END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_vote(p_farmid TEXT, p_id INT, p_customerid INT, p_on BOOLEAN, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id);
BEGIN
    IF p_customerid IS NULL THEN RAISE EXCEPTION 'Choose a client.' USING ERRCODE = 'P0001'; END IF;
    IF i.kind <> 'Feature' THEN RAISE EXCEPTION 'Only a feature request keeps who asked for it.' USING ERRCODE = 'P0001'; END IF;
    IF p_on THEN
        PERFORM fngenericsoftware_need(p_farmid, 'client', p_customerid);
        INSERT INTO genericsoftwareitemvotes (genericsoftwareitemid, genericcustomerid, farmid, note, createdby) VALUES (p_id, p_customerid, p_farmid, NULLIF(btrim(p_note), ''), p_by) ON CONFLICT DO NOTHING;
    ELSE DELETE FROM genericsoftwareitemvotes WHERE genericsoftwareitemid = p_id AND genericcustomerid = p_customerid; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_item_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id);
BEGIN
    IF EXISTS (SELECT 1 FROM genericsoftwaretime t WHERE t.genericsoftwareitemid = p_id) THEN RAISE EXCEPTION 'Hours were written down on %, so it is kept.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_isreleased(i.genericsoftwarereleaseid) THEN RAISE EXCEPTION '% is part of a released version, so it is kept.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF i.genericsoftwarechangeid IS NOT NULL THEN RAISE EXCEPTION '% is part of a change request, so it is kept.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwareitemhistory WHERE farmid = p_farmid AND recordkind = 'Item' AND recordid = p_id;
    DELETE FROM genericsoftwareitems WHERE genericsoftwareitemid = p_id;
END;
$$;

-- Support makes a board item out of a ticket; the ticket's own words are copied in.
CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_makeitem(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE t genericsoftwaretickets; v_kind TEXT := COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Bug');
BEGIN
    SELECT * INTO t FROM genericsoftwaretickets WHERE genericsoftwareticketid = p_id AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'That ticket was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN spgenericsoftware_item_save(p_farmid, NULL, jsonb_build_object('kind', v_kind, 'title', COALESCE(fngenericsoftware_txt(p_data, 'title'), t.subject), 'description', t.description,
        'actual', t.description, 'steps', fngenericsoftware_txt(p_data, 'steps'), 'severity', fngenericsoftware_txt(p_data, 'severity'), 'productId', t.genericsoftwareproductid, 'moduleId', t.genericsoftwaremoduleid,
        'priority', t.priority, 'versionFound', t.version, 'files', t.files, 'ticketId', p_id), p_by);
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_joinitem(p_farmid TEXT, p_id INT, p_itemid INT, p_linked BOOLEAN, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF p_itemid IS NULL THEN RAISE EXCEPTION 'Choose a board item.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericsoftware_itemticket(p_farmid, p_itemid, p_id, p_linked, p_by);
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Sprints
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_sprint_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('sprintId', s.genericsoftwaresprintid, 'name', s.sprintname, 'goal', s.goal, 'startDate', s.startdate, 'endDate', s.enddate, 'stage', s.stage,
             'items', (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwaresprintid = s.genericsoftwaresprintid),
             'done', (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwaresprintid = s.genericsoftwaresprintid AND i.stage = 'Done'),
             'daysLeft', s.enddate - fncompany_businessdate(p_farmid), 'result', s.result, 'closedAt', s.closedat)
           ORDER BY CASE s.stage WHEN 'Running' THEN 0 WHEN 'Planned' THEN 1 ELSE 2 END, s.startdate DESC), '[]'::jsonb)
    FROM genericsoftwaresprints s WHERE s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_sprint_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v INT := p_id; v_name TEXT := left(fngenericsoftware_txt(p_data, 'name'), 80); d1 DATE := (NULLIF(p_data->>'startDate', ''))::date; d2 DATE := (NULLIF(p_data->>'endDate', ''))::date;
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give the sprint a name.' USING ERRCODE = 'P0001'; END IF;
    IF d1 IS NULL OR d2 IS NULL OR d2 < d1 THEN RAISE EXCEPTION 'Choose a start date and an end date after it.' USING ERRCODE = 'P0001'; END IF;
    IF p_id IS NULL THEN
        INSERT INTO genericsoftwaresprints (farmid, sprintname, goal, startdate, enddate, createdby) VALUES (p_farmid, v_name, fngenericsoftware_txt(p_data, 'goal'), d1, d2, p_by) RETURNING genericsoftwaresprintid INTO v;
    ELSE
        UPDATE genericsoftwaresprints SET sprintname = v_name, goal = fngenericsoftware_txt(p_data, 'goal'), startdate = d1, enddate = d2 WHERE genericsoftwaresprintid = p_id AND farmid = p_farmid AND stage <> 'Closed';
        IF NOT FOUND THEN RAISE EXCEPTION 'That sprint is closed or was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_sprint_start(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    UPDATE genericsoftwaresprints SET stage = 'Running' WHERE genericsoftwaresprintid = p_id AND farmid = p_farmid AND stage = 'Planned';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a planned sprint can be started.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwareitems SET stage = 'ToDo', updatedat = now() WHERE genericsoftwaresprintid = p_id AND stage = 'Backlog' AND decision IS DISTINCT FROM 'No';
END;
$$;

-- Closes it: what is done stays on it, the rest goes to another sprint or back to no sprint.
CREATE OR REPLACE FUNCTION spgenericsoftware_sprint_close(p_farmid TEXT, p_id INT, p_nextid INT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE s genericsoftwaresprints; v_next TEXT; v JSONB;
BEGIN
    SELECT * INTO s FROM genericsoftwaresprints WHERE genericsoftwaresprintid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR s.stage <> 'Running' THEN RAISE EXCEPTION 'Only a running sprint can be closed.' USING ERRCODE = 'P0001'; END IF;
    IF p_nextid IS NOT NULL THEN
        SELECT x.sprintname INTO v_next FROM genericsoftwaresprints x WHERE x.genericsoftwaresprintid = p_nextid AND x.farmid = p_farmid AND x.stage <> 'Closed' AND x.genericsoftwaresprintid <> p_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Choose an open sprint for what is not finished.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    SELECT jsonb_build_object('finished', COALESCE(jsonb_agg(x) FILTER (WHERE st = 'Done'), '[]'::jsonb), 'carried', COALESCE(jsonb_agg(x) FILTER (WHERE st <> 'Done'), '[]'::jsonb), 'carriedTo', v_next, 'by', p_by) INTO v
      FROM (SELECT i.stage AS st, jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title) AS x FROM genericsoftwareitems i WHERE i.genericsoftwaresprintid = p_id ORDER BY i.itemseq) q;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Item', i.genericsoftwareitemid, 'Carried over', s.sprintname || ' closed. ' || COALESCE('Now in ' || v_next, 'Now in no sprint'), p_by)
       FROM genericsoftwareitems i WHERE i.genericsoftwaresprintid = p_id AND i.stage <> 'Done';
    UPDATE genericsoftwareitems SET genericsoftwaresprintid = p_nextid, updatedat = now() WHERE genericsoftwaresprintid = p_id AND stage <> 'Done';
    UPDATE genericsoftwaresprints SET stage = 'Closed', result = v, closedat = now() WHERE genericsoftwaresprintid = p_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_sprint_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM genericsoftwaresprints WHERE genericsoftwaresprintid = p_id AND farmid = p_farmid AND stage = 'Planned';   -- its items simply have no sprint
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a sprint that has not started can be deleted.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Releases
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_releasejson(r genericsoftwarereleases)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('releaseId', r.genericsoftwarereleaseid, 'productId', r.genericsoftwareproductid, 'productName', p.productname, 'version', r.version, 'plannedDate', r.planneddate, 'releaseDate', r.releasedate,
        'stage', r.stage, 'isCurrent', r.stage = 'Released' AND p.currentversion IS NOT DISTINCT FROM r.version, 'late', r.stage IN ('Planned', 'Testing') AND r.planneddate < fncompany_businessdate(r.farmid), 'checks', r.checks,
        'items', (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwarereleaseid = r.genericsoftwarereleaseid),
        'done', (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwarereleaseid = r.genericsoftwarereleaseid AND i.stage = 'Done'),
        'clients', (SELECT count(*) FROM genericsoftwareclientproducts q JOIN genericcustomers c ON c.genericcustomerid = q.genericcustomerid AND c.farmid = q.farmid AND COALESCE(c.isdeleted, FALSE) = FALSE
                    WHERE q.genericsoftwareproductid = r.genericsoftwareproductid AND q.status <> 'Stopped'),
        'clientsOn', (SELECT count(*) FROM genericsoftwareclientproducts q JOIN genericcustomers c ON c.genericcustomerid = q.genericcustomerid AND c.farmid = q.farmid AND COALESCE(c.isdeleted, FALSE) = FALSE
                      WHERE q.genericsoftwareproductid = r.genericsoftwareproductid AND q.status <> 'Stopped' AND q.version = r.version))
    FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = r.genericsoftwareproductid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_release_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_releasejson(r) ORDER BY CASE WHEN r.stage IN ('Planned', 'Testing') THEN 0 ELSE 1 END, COALESCE(r.releasedate, r.planneddate) DESC NULLS LAST, r.genericsoftwarereleaseid DESC), '[]'::jsonb)
    FROM genericsoftwarereleases r WHERE r.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_release_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_releasejson(r) || jsonb_build_object('notesNew', r.notesnew, 'notesImproved', r.notesimproved, 'notesFixed', r.notesfixed, 'withdrawnReason', r.withdrawnreason, 'createdBy', r.createdby,
        'itemList', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq), '[]'::jsonb) FROM genericsoftwareitems i WHERE i.genericsoftwarereleaseid = r.genericsoftwarereleaseid),
        'canAdd', (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title, 'stage', i.stage) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
                   WHERE i.farmid = p_farmid AND i.genericsoftwarereleaseid IS NULL AND i.genericsoftwareproductid = r.genericsoftwareproductid AND i.decision IS DISTINCT FROM 'No'),
        'clientList', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', c.genericcustomerid, 'name', c.customername, 'version', q.version, 'phone', c.phonenumber, 'isOn', q.version IS NOT DISTINCT FROM r.version) ORDER BY (q.version IS NOT DISTINCT FROM r.version), lower(c.customername)), '[]'::jsonb)
                       FROM genericsoftwareclientproducts q JOIN genericcustomers c ON c.genericcustomerid = q.genericcustomerid AND c.farmid = q.farmid AND COALESCE(c.isdeleted, FALSE) = FALSE
                       WHERE q.genericsoftwareproductid = r.genericsoftwareproductid AND q.status <> 'Stopped'),
        'history', fngenericsoftware_worklogjson(p_farmid, 'Release', r.genericsoftwarereleaseid))
    FROM genericsoftwarereleases r WHERE r.farmid = p_farmid AND r.genericsoftwarereleaseid = p_id;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_lockrelease(p_farmid TEXT, p_id INT)
RETURNS genericsoftwarereleases LANGUAGE plpgsql AS $$
DECLARE r genericsoftwarereleases;
BEGIN
    SELECT * INTO r FROM genericsoftwarereleases WHERE genericsoftwarereleaseid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That release was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN r;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_release_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v INT := p_id; r genericsoftwarereleases; v_product INT; v_version TEXT := left(fngenericsoftware_txt(p_data, 'version'), 40);
BEGIN
    IF v_version IS NULL THEN RAISE EXCEPTION 'Write the version number, e.g. 2.1.' USING ERRCODE = 'P0001'; END IF;
    IF p_id IS NULL THEN
        v_product := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
        IF v_product IS NULL THEN RAISE EXCEPTION 'Choose the product.' USING ERRCODE = 'P0001'; END IF;
    ELSE
        r := fngenericsoftware_lockrelease(p_farmid, p_id);
        v_product := r.genericsoftwareproductid;
        IF r.stage IN ('Released', 'Withdrawn') AND r.version <> v_version THEN RAISE EXCEPTION 'The version number of a released version stays.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwarereleases x WHERE x.genericsoftwareproductid = v_product AND lower(x.version) = lower(v_version) AND x.genericsoftwarereleaseid IS DISTINCT FROM p_id) THEN
        RAISE EXCEPTION 'This product already has a version %.', v_version USING ERRCODE = 'P0001';
    END IF;
    IF p_id IS NULL THEN
        INSERT INTO genericsoftwarereleases (farmid, genericsoftwareproductid, version, createdby) VALUES (p_farmid, v_product, v_version, p_by) RETURNING genericsoftwarereleaseid INTO v;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Release', v, 'Planned', NULL, p_by);
    END IF;
    UPDATE genericsoftwarereleases SET version = v_version, planneddate = (NULLIF(p_data->>'plannedDate', ''))::date,
        notesnew = fngenericsoftware_txt(p_data, 'notesNew'), notesimproved = fngenericsoftware_txt(p_data, 'notesImproved'), notesfixed = fngenericsoftware_txt(p_data, 'notesFixed')
    WHERE genericsoftwarereleaseid = v;
    RETURN v;
END;
$$;

-- check {check, done}, item {itemId, on}, test, plan, release {date}, withdraw {reason}, client {customerId}
CREATE OR REPLACE FUNCTION spgenericsoftware_release_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    r       genericsoftwarereleases := fngenericsoftware_lockrelease(p_farmid, p_id);
    v_today DATE := fncompany_businessdate(p_farmid);
    v_check TEXT := p_data->>'check';
    v_date  DATE;
    v_list  TEXT;
    i       genericsoftwareitems;
BEGIN
    IF p_action = 'check' THEN
        IF COALESCE(v_check, '') NOT IN ('tested', 'backup', 'notes', 'told') THEN RAISE EXCEPTION 'Unknown check.' USING ERRCODE = 'P0001'; END IF;
        IF r.stage = 'Withdrawn' OR (r.stage = 'Released' AND v_check <> 'told') THEN RAISE EXCEPTION 'This version is already out.' USING ERRCODE = 'P0001'; END IF;
        IF v_check = 'notes' AND COALESCE((p_data->>'done')::boolean, FALSE) AND COALESCE(r.notesnew, r.notesimproved, r.notesfixed) IS NULL THEN RAISE EXCEPTION 'Write the release notes first.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarereleases SET checks = CASE WHEN COALESCE((p_data->>'done')::boolean, FALSE) THEN checks || jsonb_build_object(v_check, jsonb_build_object('by', p_by, 'on', v_today)) ELSE checks - v_check END WHERE genericsoftwarereleaseid = p_id;
    ELSIF p_action = 'item' THEN
        IF r.stage NOT IN ('Planned', 'Testing') THEN RAISE EXCEPTION 'This version is already out, so its items stay.' USING ERRCODE = 'P0001'; END IF;
        i := fngenericsoftware_lockitem(p_farmid, (p_data->>'itemId')::int);
        IF COALESCE((p_data->>'on')::boolean, TRUE) THEN
            IF i.genericsoftwareproductid IS DISTINCT FROM r.genericsoftwareproductid THEN RAISE EXCEPTION '% belongs to another product.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
            IF fngenericsoftware_isreleased(i.genericsoftwarereleaseid) THEN RAISE EXCEPTION '% is already released.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
            UPDATE genericsoftwareitems SET genericsoftwarereleaseid = p_id, updatedat = now() WHERE genericsoftwareitemid = i.genericsoftwareitemid;
            PERFORM fngenericsoftware_worklog(p_farmid, 'Item', i.genericsoftwareitemid, 'Put in version ' || r.version, NULL, p_by);
        ELSIF i.genericsoftwarereleaseid = p_id THEN
            UPDATE genericsoftwareitems SET genericsoftwarereleaseid = NULL, updatedat = now() WHERE genericsoftwareitemid = i.genericsoftwareitemid;
            PERFORM fngenericsoftware_worklog(p_farmid, 'Item', i.genericsoftwareitemid, 'Taken out of version ' || r.version, NULL, p_by);
        END IF;
    ELSIF p_action IN ('test', 'plan') THEN
        IF r.stage <> (CASE p_action WHEN 'test' THEN 'Planned' ELSE 'Testing' END) THEN RAISE EXCEPTION 'That cannot be done now.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarereleases SET stage = CASE p_action WHEN 'test' THEN 'Testing' ELSE 'Planned' END WHERE genericsoftwarereleaseid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Release', p_id, CASE p_action WHEN 'test' THEN 'Testing started' ELSE 'Back to planned' END, NULL, p_by);
    ELSIF p_action = 'release' THEN
        IF r.stage NOT IN ('Planned', 'Testing') THEN RAISE EXCEPTION 'This version is already out.' USING ERRCODE = 'P0001'; END IF;
        SELECT string_agg(x.itemnumber, ', ' ORDER BY x.itemseq) INTO v_list FROM genericsoftwareitems x WHERE x.genericsoftwarereleaseid = p_id AND x.stage <> 'Done';
        IF v_list IS NOT NULL THEN RAISE EXCEPTION 'Not finished yet: %. Finish them or take them out of this version.', v_list USING ERRCODE = 'P0001'; END IF;
        IF NOT (r.checks ?& ARRAY['tested', 'backup', 'notes']) THEN RAISE EXCEPTION 'Tick "Tested", "Backup taken" and "Notes written" first.' USING ERRCODE = 'P0001'; END IF;
        v_date := COALESCE((NULLIF(p_data->>'date', ''))::date, v_today);
        IF v_date > v_today THEN RAISE EXCEPTION 'The release date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarereleases SET stage = 'Released', releasedate = v_date, previousversion = (SELECT p.currentversion FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = r.genericsoftwareproductid) WHERE genericsoftwarereleaseid = p_id;
        UPDATE genericsoftwareproducts SET currentversion = r.version WHERE genericsoftwareproductid = r.genericsoftwareproductid;
        UPDATE genericsoftwareitems SET versionfixed = r.version WHERE genericsoftwarereleaseid = p_id AND kind = 'Bug' AND versionfixed IS NULL;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', x.genericsoftwareitemid, 'Released in ' || r.version, NULL, p_by),
                fngenericsoftware_telltickets(p_farmid, x.genericsoftwareitemid, x.itemnumber || ' "' || x.title || '" is out in version ' || r.version || '. The client can be told.', p_by)
           FROM genericsoftwareitems x WHERE x.genericsoftwarereleaseid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Release', p_id, 'Released', NULL, p_by);
    ELSIF p_action = 'withdraw' THEN
        IF r.stage <> 'Released' THEN RAISE EXCEPTION 'Only a released version can be withdrawn.' USING ERRCODE = 'P0001'; END IF;
        IF fngenericsoftware_txt(p_data, 'reason') IS NULL THEN RAISE EXCEPTION 'Say why it is withdrawn.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarereleases SET stage = 'Withdrawn', withdrawnreason = fngenericsoftware_txt(p_data, 'reason') WHERE genericsoftwarereleaseid = p_id;
        -- Only when it is the version in use: go back to the newest one still out, else to what it was.
        UPDATE genericsoftwareproducts p SET currentversion = COALESCE((SELECT x.version FROM genericsoftwarereleases x WHERE x.genericsoftwareproductid = p.genericsoftwareproductid AND x.stage = 'Released' ORDER BY x.releasedate DESC, x.genericsoftwarereleaseid DESC LIMIT 1), r.previousversion)
         WHERE p.genericsoftwareproductid = r.genericsoftwareproductid AND p.currentversion = r.version;
        PERFORM fngenericsoftware_telltickets(p_farmid, x.genericsoftwareitemid, 'Version ' || r.version || ' with ' || x.itemnumber || ' was withdrawn: ' || (p_data->>'reason'), p_by) FROM genericsoftwareitems x WHERE x.genericsoftwarereleaseid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Release', p_id, 'Withdrawn', p_data->>'reason', p_by);
    ELSIF p_action = 'client' THEN
        IF r.stage <> 'Released' THEN RAISE EXCEPTION 'This version is not out.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareclientproducts SET version = r.version WHERE farmid = p_farmid AND genericcustomerid = (p_data->>'customerId')::int AND genericsoftwareproductid = r.genericsoftwareproductid AND status <> 'Stopped';
        IF NOT FOUND THEN RAISE EXCEPTION 'That client does not use this product.' USING ERRCODE = 'P0001'; END IF;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Release', p_id, 'Client updated', (SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = (p_data->>'customerId')::int AND c.farmid = p_farmid), p_by);
    ELSE RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_release_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE r genericsoftwarereleases := fngenericsoftware_lockrelease(p_farmid, p_id);
BEGIN
    IF r.stage NOT IN ('Planned', 'Testing') THEN RAISE EXCEPTION 'A version that was released is kept.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwareitemhistory WHERE farmid = p_farmid AND recordkind = 'Release' AND recordid = p_id;
    DELETE FROM genericsoftwarereleases WHERE genericsoftwarereleaseid = p_id;   -- its items simply have no version
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Time log
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_me(p_farmid TEXT, p_userid TEXT)
RETURNS INT LANGUAGE sql STABLE AS $$
    SELECT st.genericstaffid FROM genericstaff st WHERE st.farmid = p_farmid AND st.userid = p_userid AND COALESCE(st.isdeleted, FALSE) = FALSE ORDER BY st.genericstaffid LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_mustbeme(p_farmid TEXT, p_userid TEXT)
RETURNS INT LANGUAGE plpgsql STABLE AS $$
DECLARE v INT := fngenericsoftware_me(p_farmid, p_userid);
BEGIN
    IF v IS NULL THEN RAISE EXCEPTION 'Your login is not connected to a person on the Staff page, so your hours cannot be written down yet.' USING ERRCODE = 'P0001'; END IF;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_timejson(t genericsoftwaretime)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('timeId', t.genericsoftwaretimeid, 'staffId', t.genericstaffid, 'staffName', fngenericsoftware_staffname(t.farmid, t.genericstaffid), 'date', t.workdate, 'minutes', t.minutes, 'note', t.note, 'billable', t.isbillable,
        'customerId', t.genericcustomerid, 'customerName', (SELECT c.customername FROM genericcustomers c WHERE c.genericcustomerid = t.genericcustomerid AND c.farmid = t.farmid),
        'projectId', t.genericprojectid, 'projectName', (SELECT p.name FROM genericprojects p WHERE p.genericprojectid = t.genericprojectid AND p.farmid = t.farmid),
        'productId', t.genericsoftwareproductid, 'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = t.genericsoftwareproductid),
        'ticketId', t.genericsoftwareticketid, 'ticketNumber', (SELECT x.ticketnumber FROM genericsoftwaretickets x WHERE x.genericsoftwareticketid = t.genericsoftwareticketid),
        'itemId', t.genericsoftwareitemid, 'itemNumber', (SELECT x.itemnumber FROM genericsoftwareitems x WHERE x.genericsoftwareitemid = t.genericsoftwareitemid),
        'changeId', t.genericsoftwarechangeid, 'changeNumber', (SELECT x.changenumber FROM genericsoftwarechanges x WHERE x.genericsoftwarechangeid = t.genericsoftwarechangeid),
        'billedChangeId', t.billedchangeid, 'billedChangeNumber', (SELECT x.changenumber FROM genericsoftwarechanges x WHERE x.genericsoftwarechangeid = t.billedchangeid),
        'approved', EXISTS (SELECT 1 FROM genericsoftwaresheets s WHERE s.farmid = t.farmid AND s.genericstaffid = t.genericstaffid AND s.weekstart = date_trunc('week', t.workdate)::date AND s.stage = 'Approved'));
$$;

-- One person's week: the entries, the state of the sheet, and the running timer.
CREATE OR REPLACE FUNCTION fngenericsoftware_weekjson(p_farmid TEXT, p_staffid INT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('staffId', p_staffid, 'staffName', fngenericsoftware_staffname(p_farmid, p_staffid), 'weekStart', w.d,
        'entries', (SELECT COALESCE(jsonb_agg(fngenericsoftware_timejson(t) ORDER BY t.workdate, t.genericsoftwaretimeid), '[]'::jsonb) FROM genericsoftwaretime t WHERE t.farmid = p_farmid AND t.genericstaffid = p_staffid AND t.workdate BETWEEN w.d AND w.d + 6),
        'sheet', (SELECT jsonb_build_object('stage', s.stage, 'note', s.note, 'by', s.decidedby, 'at', COALESCE(s.decidedat, s.submittedat)) FROM genericsoftwaresheets s WHERE s.farmid = p_farmid AND s.genericstaffid = p_staffid AND s.weekstart = w.d),
        'timer', (SELECT jsonb_build_object('startedAt', m.startedat, 'details', m.details) FROM genericsoftwaretimers m WHERE m.farmid = p_farmid AND m.genericstaffid = p_staffid))
    FROM (SELECT date_trunc('week', COALESCE(p_day, fncompany_businessdate(p_farmid)))::date AS d) w;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_time_week(p_farmid TEXT, p_userid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$ SELECT fngenericsoftware_weekjson(p_farmid, fngenericsoftware_me(p_farmid, p_userid), p_day); $$;

CREATE OR REPLACE FUNCTION fngenericsoftware_openweek(p_farmid TEXT, p_staffid INT, p_day DATE)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-time:' || p_farmid || ':' || p_staffid));
    SELECT s.stage INTO v FROM genericsoftwaresheets s WHERE s.farmid = p_farmid AND s.genericstaffid = p_staffid AND s.weekstart = date_trunc('week', p_day)::date;
    IF v IN ('Submitted', 'Approved') THEN
        RAISE EXCEPTION 'The week of % is %. It must be sent back before its hours can change.', to_char(date_trunc('week', p_day), 'FMDD Mon'), CASE v WHEN 'Approved' THEN 'approved' ELSE 'waiting for approval' END USING ERRCODE = 'P0001';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_savetime(p_farmid TEXT, p_staffid INT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v          INT := p_id;
    o          genericsoftwaretime;
    v_day      DATE := (NULLIF(p_data->>'date', ''))::date;
    v_minutes  INT := round((p_data->>'minutes')::numeric)::int;
    v_customer INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_project  INT := fngenericsoftware_workneed(p_farmid, 'project', (p_data->>'projectId')::int);
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_ticket   INT := fngenericsoftware_need(p_farmid, 'ticket', (p_data->>'ticketId')::int);
    v_item     INT := fngenericsoftware_workneed(p_farmid, 'board item', (p_data->>'itemId')::int);
    v_change   INT := fngenericsoftware_workneed(p_farmid, 'change request', (p_data->>'changeId')::int);
    v_owner    INT;
    v_bill     BOOLEAN := COALESCE((p_data->>'billable')::boolean, FALSE);
    v_total    INT;
BEGIN
    IF v_day IS NULL THEN RAISE EXCEPTION 'Choose the day.' USING ERRCODE = 'P0001'; END IF;
    IF v_day > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'Hours cannot be written down for a day that has not come yet.' USING ERRCODE = 'P0001'; END IF;
    IF v_minutes IS NULL OR v_minutes < 1 OR v_minutes > 1440 THEN RAISE EXCEPTION 'Write between 1 minute and 24 hours.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericsoftware_openweek(p_farmid, p_staffid, v_day);
    IF p_id IS NOT NULL THEN
        SELECT * INTO o FROM genericsoftwaretime WHERE genericsoftwaretimeid = p_id AND farmid = p_farmid AND genericstaffid = p_staffid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Those hours were not found.' USING ERRCODE = 'P0001'; END IF;
        IF o.billedchangeid IS NOT NULL THEN RAISE EXCEPTION 'These hours are already on a change request.' USING ERRCODE = 'P0001'; END IF;
        PERFORM fngenericsoftware_openweek(p_farmid, p_staffid, o.workdate);
    END IF;
    SELECT COALESCE(sum(t.minutes), 0) + v_minutes INTO v_total FROM genericsoftwaretime t WHERE t.farmid = p_farmid AND t.genericstaffid = p_staffid AND t.workdate = v_day AND t.genericsoftwaretimeid IS DISTINCT FROM p_id;
    IF v_total > 1440 THEN RAISE EXCEPTION 'That makes more than 24 hours on one day.' USING ERRCODE = 'P0001'; END IF;

    -- What the work belongs to fills in the rest: board item -> change request, product; ticket / change / project -> client.
    IF v_item IS NOT NULL THEN SELECT COALESCE(v_change, i.genericsoftwarechangeid), COALESCE(v_product, i.genericsoftwareproductid) INTO v_change, v_product FROM genericsoftwareitems i WHERE i.genericsoftwareitemid = v_item; END IF;
    v_owner := COALESCE((SELECT c.genericcustomerid FROM genericsoftwarechanges c WHERE c.genericsoftwarechangeid = v_change), (SELECT t.genericcustomerid FROM genericsoftwaretickets t WHERE t.genericsoftwareticketid = v_ticket),
                        (SELECT p.genericcustomerid FROM genericprojects p WHERE p.genericprojectid = v_project AND p.farmid = p_farmid));
    IF v_customer IS NOT NULL AND v_owner IS NOT NULL AND v_owner <> v_customer THEN RAISE EXCEPTION 'That work belongs to another client.' USING ERRCODE = 'P0001'; END IF;
    v_customer := COALESCE(v_customer, v_owner);
    IF COALESCE(v_customer, v_project, v_product, v_ticket, v_item, v_change) IS NULL AND fngenericsoftware_txt(p_data, 'note') IS NULL THEN RAISE EXCEPTION 'Say what the time was for.' USING ERRCODE = 'P0001'; END IF;
    IF v_bill AND v_customer IS NULL THEN RAISE EXCEPTION 'Billable hours need a client.' USING ERRCODE = 'P0001'; END IF;

    IF p_id IS NULL THEN
        INSERT INTO genericsoftwaretime (farmid, genericstaffid, workdate, minutes, createdby) VALUES (p_farmid, p_staffid, v_day, v_minutes, p_by) RETURNING genericsoftwaretimeid INTO v;
    END IF;
    UPDATE genericsoftwaretime SET workdate = v_day, minutes = v_minutes, note = left(fngenericsoftware_txt(p_data, 'note'), 500), isbillable = v_bill, genericcustomerid = v_customer, genericprojectid = v_project,
        genericsoftwareproductid = v_product, genericsoftwareticketid = v_ticket, genericsoftwareitemid = v_item, genericsoftwarechangeid = v_change WHERE genericsoftwaretimeid = v;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_time_save(p_farmid TEXT, p_userid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE sql AS $$ SELECT fngenericsoftware_savetime(p_farmid, fngenericsoftware_mustbeme(p_farmid, p_userid), p_id, p_data, p_by); $$;

CREATE OR REPLACE FUNCTION spgenericsoftware_time_delete(p_farmid TEXT, p_userid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE t genericsoftwaretime;
BEGIN
    SELECT * INTO t FROM genericsoftwaretime WHERE genericsoftwaretimeid = p_id AND farmid = p_farmid AND genericstaffid = fngenericsoftware_mustbeme(p_farmid, p_userid) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Those hours were not found.' USING ERRCODE = 'P0001'; END IF;
    IF t.billedchangeid IS NOT NULL THEN RAISE EXCEPTION 'These hours are already on a change request.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericsoftware_openweek(p_farmid, t.genericstaffid, t.workdate);
    DELETE FROM genericsoftwaretime WHERE genericsoftwaretimeid = p_id;
END;
$$;

-- start {details}, stop {note, minutes}, discard. The timer keeps running when the page is closed.
CREATE OR REPLACE FUNCTION spgenericsoftware_time_timer(p_farmid TEXT, p_userid TEXT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_me INT := fngenericsoftware_mustbeme(p_farmid, p_userid); m genericsoftwaretimers; v_minutes INT; v_day DATE;
BEGIN
    SELECT * INTO m FROM genericsoftwaretimers WHERE farmid = p_farmid AND genericstaffid = v_me FOR UPDATE;
    IF p_action = 'start' THEN
        IF m.farmid IS NOT NULL THEN RAISE EXCEPTION 'Your timer is already running. Stop it first.' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO genericsoftwaretimers (farmid, genericstaffid, details) VALUES (p_farmid, v_me, COALESCE(p_data, '{}'::jsonb) - 'date' - 'minutes');
        RETURN;
    END IF;
    IF m.farmid IS NULL THEN RAISE EXCEPTION 'No timer is running.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'stop' THEN
        v_minutes := COALESCE((p_data->>'minutes')::int, GREATEST(1, ceil(extract(epoch FROM now() - m.startedat) / 60)::int));
        IF v_minutes > 1440 THEN RAISE EXCEPTION 'The timer ran for more than a day. Write the real hours, or throw it away.' USING ERRCODE = 'P0001'; END IF;
        -- Counted on the day it started, in the company's own time zone.
        v_day := COALESCE((NULLIF(p_data->>'date', ''))::date, (m.startedat AT TIME ZONE fncompany_timezone(p_farmid))::date);
        PERFORM fngenericsoftware_savetime(p_farmid, v_me, NULL, m.details || (p_data - 'date' - 'minutes') || jsonb_build_object('date', v_day, 'minutes', v_minutes), p_by);
    ELSIF p_action <> 'discard' THEN RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM genericsoftwaretimers WHERE farmid = p_farmid AND genericstaffid = v_me;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_time_submit(p_farmid TEXT, p_userid TEXT, p_week DATE, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_me INT := fngenericsoftware_mustbeme(p_farmid, p_userid); w DATE := date_trunc('week', p_week)::date; v INT;
BEGIN
    PERFORM fngenericsoftware_openweek(p_farmid, v_me, w);
    IF NOT EXISTS (SELECT 1 FROM genericsoftwaretime t WHERE t.farmid = p_farmid AND t.genericstaffid = v_me AND t.workdate BETWEEN w AND w + 6) THEN RAISE EXCEPTION 'There are no hours in this week.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwaresheets (farmid, genericstaffid, weekstart, stage, submittedat) VALUES (p_farmid, v_me, w, 'Submitted', now())
    ON CONFLICT (farmid, genericstaffid, weekstart) DO UPDATE SET stage = 'Submitted', submittedat = now(), note = NULL, decidedby = NULL, decidedat = NULL RETURNING genericsoftwaresheetid INTO v;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Sheet', v, 'Sent for approval', NULL, p_by);
END;
$$;

-- The manager's side: everybody's hours for one week. No rates or costs here.
CREATE OR REPLACE FUNCTION spgenericsoftware_time_team(p_farmid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('weekStart', w.d,
        'waiting', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', s.genericstaffid, 'staffName', fngenericsoftware_staffname(p_farmid, s.genericstaffid), 'weekStart', s.weekstart) ORDER BY s.weekstart), '[]'::jsonb) FROM genericsoftwaresheets s WHERE s.farmid = p_farmid AND s.stage = 'Submitted'),
        'people', (SELECT COALESCE(jsonb_agg(fngenericsoftware_weekjson(p_farmid, st.genericstaffid, w.d) ORDER BY st.firstname, st.lastname), '[]'::jsonb) FROM genericstaff st WHERE st.farmid = p_farmid
                   AND ((COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)) OR EXISTS (SELECT 1 FROM genericsoftwaretime t WHERE t.farmid = p_farmid AND t.genericstaffid = st.genericstaffid AND t.workdate BETWEEN w.d AND w.d + 6))))
    FROM (SELECT date_trunc('week', COALESCE(p_day, fncompany_businessdate(p_farmid)))::date AS d) w;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_time_teamsave(p_farmid TEXT, p_staffid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
BEGIN
    IF fngenericsoftware_need(p_farmid, 'team member', p_staffid) IS NULL THEN RAISE EXCEPTION 'Choose the person.' USING ERRCODE = 'P0001'; END IF;
    RETURN fngenericsoftware_savetime(p_farmid, p_staffid, NULL, p_data, p_by);
END;
$$;

-- approve, or return {note}. Nobody approves their own hours, except the owner or an admin.
CREATE OR REPLACE FUNCTION spgenericsoftware_time_decide(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_staffid INT, p_week DATE, p_action TEXT, p_note TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE s genericsoftwaresheets;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-time:' || p_farmid || ':' || p_staffid));
    SELECT * INTO s FROM genericsoftwaresheets WHERE farmid = p_farmid AND genericstaffid = p_staffid AND weekstart = date_trunc('week', p_week)::date FOR UPDATE;
    IF NOT FOUND OR s.stage = 'Returned' THEN RAISE EXCEPTION 'This week was not sent for approval.' USING ERRCODE = 'P0001'; END IF;
    IF NOT COALESCE(p_admin, FALSE) AND fngenericsoftware_me(p_farmid, p_userid) = p_staffid THEN RAISE EXCEPTION 'Someone else has to check your own hours.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'approve' THEN
        IF s.stage <> 'Submitted' THEN RAISE EXCEPTION 'This week is already approved.' USING ERRCODE = 'P0001'; END IF;
    ELSIF p_action = 'return' THEN
        IF NULLIF(btrim(p_note), '') IS NULL THEN RAISE EXCEPTION 'Say what has to change.' USING ERRCODE = 'P0001'; END IF;
    ELSE RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsoftwaresheets SET stage = CASE p_action WHEN 'approve' THEN 'Approved' ELSE 'Returned' END, note = NULLIF(btrim(p_note), ''), decidedby = p_by, decidedat = now() WHERE genericsoftwaresheetid = s.genericsoftwaresheetid;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Sheet', s.genericsoftwaresheetid, CASE p_action WHEN 'approve' THEN 'Approved' ELSE 'Sent back' END, p_note, p_by);
END;
$$;

-- Rates and what the hours cost: its own function so its own permission can guard it.
CREATE OR REPLACE FUNCTION spgenericsoftware_time_costs(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH usual AS (SELECT (SELECT billrate FROM genericsoftwarerates WHERE farmid = p_farmid AND genericstaffid = 0) AS billrate, (SELECT costrate FROM genericsoftwarerates WHERE farmid = p_farmid AND genericstaffid = 0) AS costrate)
    SELECT jsonb_build_object('usual', jsonb_build_object('billRate', u.billrate, 'costRate', u.costrate),
        'people', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'staffName', fngenericsoftware_staffname(p_farmid, st.genericstaffid), 'billRate', r.billrate, 'costRate', r.costrate,
                      'minutes', h.m, 'billableMinutes', h.b, 'cost', round(h.m / 60.0 * COALESCE(r.costrate, u.costrate), 2), 'worth', round(h.b / 60.0 * COALESCE(r.billrate, u.billrate), 2)) ORDER BY st.firstname, st.lastname), '[]'::jsonb)
                   FROM genericstaff st LEFT JOIN genericsoftwarerates r ON r.farmid = p_farmid AND r.genericstaffid = st.genericstaffid
                   CROSS JOIN LATERAL (SELECT COALESCE(sum(t.minutes), 0) AS m, COALESCE(sum(t.minutes) FILTER (WHERE t.isbillable), 0) AS b FROM genericsoftwaretime t WHERE t.farmid = p_farmid AND t.genericstaffid = st.genericstaffid AND t.workdate BETWEEN p_from AND p_to) h
                   WHERE st.farmid = p_farmid AND ((COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)) OR h.m > 0)))
    FROM usual u;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_time_rate(p_farmid TEXT, p_staffid INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE b NUMERIC := (NULLIF(p_data->>'billRate', ''))::numeric; c NUMERIC := (NULLIF(p_data->>'costRate', ''))::numeric;
BEGIN
    IF p_staffid <> 0 THEN PERFORM fngenericsoftware_need(p_farmid, 'team member', p_staffid); END IF;
    IF b < 0 OR c < 0 THEN RAISE EXCEPTION 'A rate cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwarerates (farmid, genericstaffid, billrate, costrate, updatedby) VALUES (p_farmid, p_staffid, b, c, p_by)
    ON CONFLICT (farmid, genericstaffid) DO UPDATE SET billrate = b, costrate = c, updatedby = p_by, updatedat = now();
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Change requests
-- ---------------------------------------------------------------------------
-- A bill that was reversed on the Sales page no longer counts: the work is "Delivered" again.
CREATE OR REPLACE FUNCTION fngenericsoftware_billstands(p_farmid TEXT, p_saleid INT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE); $$;

CREATE OR REPLACE FUNCTION fngenericsoftware_changestage(c genericsoftwarechanges)
RETURNS TEXT LANGUAGE sql STABLE AS $$ SELECT CASE WHEN c.stage = 'Billed' AND c.genericsaleid IS NOT NULL AND NOT fngenericsoftware_billstands(c.farmid, c.genericsaleid) THEN 'Delivered' ELSE c.stage END; $$;

CREATE OR REPLACE FUNCTION fngenericsoftware_changedeposits(p_changeid INT)
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(sum(y.amount), 0) FROM genericsoftwarechangepayments x JOIN genericcustomerpayments y ON y.genericcustomerpaymentid = x.paymentid AND y.farmid = x.farmid
    WHERE x.genericsoftwarechangeid = p_changeid AND x.kind = 'Deposit' AND y.status = 'Approved';
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_changejson(c genericsoftwarechanges)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('changeId', c.genericsoftwarechangeid, 'number', c.changenumber, 'customerId', c.genericcustomerid, 'customerName', (SELECT k.customername FROM genericcustomers k WHERE k.genericcustomerid = c.genericcustomerid AND k.farmid = c.farmid),
        'productId', c.genericsoftwareproductid, 'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = c.genericsoftwareproductid),
        'projectId', c.genericprojectid, 'projectName', (SELECT p.name FROM genericprojects p WHERE p.genericprojectid = c.genericprojectid AND p.farmid = c.farmid),
        'title', c.title, 'stage', fngenericsoftware_changestage(c), 'hours', c.hours, 'rate', c.rate, 'price', c.price, 'taxPercent', c.taxpercent, 'tax', round(COALESCE(c.price, 0) * c.taxpercent / 100, 2),
        'total', COALESCE(c.price, 0) + round(COALESCE(c.price, 0) * c.taxpercent / 100, 2), 'daysNeeded', c.daysneeded, 'approvedOn', c.approvedon, 'createdAt', c.createdat,
        'items', (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwarechangeid = c.genericsoftwarechangeid), 'done', (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwarechangeid = c.genericsoftwarechangeid AND i.stage = 'Done'),
        'balance', (SELECT s.balance FROM genericsales s WHERE s.genericsaleid = c.genericsaleid AND s.farmid = c.farmid AND fngenericsoftware_changestage(c) = 'Billed'));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_change_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$ SELECT COALESCE(jsonb_agg(fngenericsoftware_changejson(c) ORDER BY c.changeseq DESC), '[]'::jsonb) FROM genericsoftwarechanges c WHERE c.farmid = p_farmid; $$;

CREATE OR REPLACE FUNCTION spgenericsoftware_change_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_changejson(c) || jsonb_build_object('wants', c.wants, 'why', c.why, 'parts', c.parts, 'files', c.files, 'sentOn', c.senton, 'approvedBy', c.approvedby, 'declinedReason', c.declinedreason, 'deliveredOn', c.deliveredon, 'createdBy', c.createdby,
        'ticketId', c.genericsoftwareticketid, 'ticketNumber', (SELECT t.ticketnumber FROM genericsoftwaretickets t WHERE t.genericsoftwareticketid = c.genericsoftwareticketid),
        'customerPhone', k.phonenumber, 'customerEmail', k.email, 'nextStages', to_jsonb(fngenericsoftware_changenext(fngenericsoftware_changestage(c))),
        'billReversed', c.stage = 'Billed' AND fngenericsoftware_changestage(c) = 'Delivered', 'saleId', c.genericsaleid, 'billedTotal', c.billedtotal, 'creditApplied', c.creditapplied, 'billedOn', c.billedon,
        'saleNumber', (SELECT s.receiptnumber FROM genericsales s WHERE s.genericsaleid = c.genericsaleid AND s.farmid = p_farmid),
        'deposits', fngenericsoftware_changedeposits(c.genericsoftwarechangeid),
        'payments', (SELECT COALESCE(jsonb_agg(jsonb_build_object('paymentId', y.genericcustomerpaymentid, 'kind', x.kind, 'amount', y.amount, 'method', y.paymentmethod, 'date', y.paymentdate, 'status', y.status) ORDER BY x.genericsoftwarechangepaymentid), '[]'::jsonb)
                     FROM genericsoftwarechangepayments x JOIN genericcustomerpayments y ON y.genericcustomerpaymentid = x.paymentid AND y.farmid = x.farmid WHERE x.genericsoftwarechangeid = c.genericsoftwarechangeid),
        'itemList', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq), '[]'::jsonb) FROM genericsoftwareitems i WHERE i.genericsoftwarechangeid = c.genericsoftwarechangeid),
        'minutesWorked', (SELECT COALESCE(sum(t.minutes), 0) FROM genericsoftwaretime t WHERE t.genericsoftwarechangeid = c.genericsoftwarechangeid),
        'pastHours', (SELECT COALESCE(jsonb_agg(fngenericsoftware_timejson(t) ORDER BY t.workdate), '[]'::jsonb) FROM genericsoftwaretime t WHERE t.billedchangeid = c.genericsoftwarechangeid),
        'history', fngenericsoftware_worklogjson(p_farmid, 'Change', c.genericsoftwarechangeid))
    FROM genericsoftwarechanges c JOIN genericcustomers k ON k.genericcustomerid = c.genericcustomerid AND k.farmid = c.farmid WHERE c.farmid = p_farmid AND c.genericsoftwarechangeid = p_id;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_lockchange(p_farmid TEXT, p_id INT)
RETURNS genericsoftwarechanges LANGUAGE plpgsql AS $$
DECLARE c genericsoftwarechanges;
BEGIN
    SELECT * INTO c FROM genericsoftwarechanges WHERE genericsoftwarechangeid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That change request was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    c.stage := fngenericsoftware_changestage(c);
    RETURN c;
END;
$$;

-- A price makes it "Estimated"; without one it stays "New". timeIds puts past unbilled hours on it.
CREATE OR REPLACE FUNCTION spgenericsoftware_change_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v         INT := p_id;
    c         genericsoftwarechanges;
    v_customer INT;
    v_product INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_project INT := fngenericsoftware_workneed(p_farmid, 'project', (p_data->>'projectId')::int);
    v_ticket  INT := fngenericsoftware_need(p_farmid, 'ticket', (p_data->>'ticketId')::int);
    v_price   NUMERIC := round((NULLIF(p_data->>'price', ''))::numeric, 2);
    v_hours   NUMERIC := round((NULLIF(p_data->>'hours', ''))::numeric, 2);
    v_rate    NUMERIC := round((NULLIF(p_data->>'rate', ''))::numeric, 2);
    v_tax     NUMERIC := COALESCE((NULLIF(p_data->>'taxPercent', ''))::numeric, 0);
    v_parts   JSONB;
    v_times   INT[];
    v_seq     INT;
    n         INT;
BEGIN
    IF fngenericsoftware_txt(p_data, 'title') IS NULL THEN RAISE EXCEPTION 'Say what the client wants in a few words.' USING ERRCODE = 'P0001'; END IF;
    IF v_price < 0 OR v_hours < 0 OR v_rate < 0 THEN RAISE EXCEPTION 'Hours, rate and price cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_tax < 0 OR v_tax > 100 THEN RAISE EXCEPTION 'Tax is a percentage from 0 to 100.' USING ERRCODE = 'P0001'; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('title', left(btrim(x.v->>'title'), 200), 'hours', (NULLIF(x.v->>'hours', ''))::numeric) ORDER BY x.n), '[]'::jsonb) INTO v_parts
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_data->'parts') = 'array' THEN p_data->'parts' ELSE '[]'::jsonb END) WITH ORDINALITY x(v, n) WHERE NULLIF(btrim(x.v->>'title'), '') IS NOT NULL;

    IF p_id IS NULL THEN
        v_customer := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
        IF v_customer IS NULL THEN RAISE EXCEPTION 'Choose the client.' USING ERRCODE = 'P0001'; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-change:' || p_farmid));
        SELECT COALESCE(max(x.changeseq), 0) + 1 INTO v_seq FROM genericsoftwarechanges x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwarechanges (farmid, changeseq, changenumber, genericcustomerid, title, createdby) VALUES (p_farmid, v_seq, 'CR-' || lpad(v_seq::text, GREATEST(4, length(v_seq::text)), '0'), v_customer, btrim(p_data->>'title'), p_by) RETURNING genericsoftwarechangeid INTO v;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Change', v, 'Made', NULL, p_by);
    END IF;
    c := fngenericsoftware_lockchange(p_farmid, v);
    v_customer := c.genericcustomerid;
    IF c.stage NOT IN ('New', 'Estimated') THEN RAISE EXCEPTION 'Only a new or estimated request can be changed. Bring it back to "Estimated" first.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwaretickets t WHERE t.genericsoftwareticketid = v_ticket AND t.genericcustomerid <> v_customer) THEN RAISE EXCEPTION 'That ticket belongs to another client.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericprojects p WHERE p.genericprojectid = v_project AND p.genericcustomerid IS NOT NULL AND p.genericcustomerid <> v_customer) THEN RAISE EXCEPTION 'That project belongs to another client.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwarechanges SET title = left(btrim(p_data->>'title'), 200), wants = fngenericsoftware_txt(p_data, 'wants'), why = fngenericsoftware_txt(p_data, 'why'), parts = v_parts, files = fngenericsoftware_files(p_farmid, p_data->'files'),
        genericsoftwareproductid = v_product, genericprojectid = v_project, genericsoftwareticketid = v_ticket, hours = v_hours, rate = v_rate, price = v_price, taxpercent = v_tax, daysneeded = (NULLIF(p_data->>'daysNeeded', ''))::int,
        stage = CASE WHEN v_price IS NULL THEN 'New' ELSE 'Estimated' END, updatedat = now() WHERE genericsoftwarechangeid = v;
    IF v_price IS NOT NULL AND v_price IS DISTINCT FROM c.price THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Change', v, 'Estimated', 'Price ' || trim(to_char(v_price, 'FM999999999990.00')), p_by); END IF;

    IF jsonb_typeof(p_data->'timeIds') = 'array' AND jsonb_array_length(p_data->'timeIds') > 0 THEN
        SELECT array_agg(DISTINCT x::int) INTO v_times FROM jsonb_array_elements_text(p_data->'timeIds') x;
        UPDATE genericsoftwaretime SET billedchangeid = v WHERE genericsoftwaretimeid = ANY (v_times) AND farmid = p_farmid AND genericcustomerid = v_customer AND isbillable AND billedchangeid IS NULL AND genericsoftwarechangeid IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n <> cardinality(v_times) THEN RAISE EXCEPTION 'Some of these hours are already charged or belong to another client. Load the list again.' USING ERRCODE = 'P0001'; END IF;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Change', v, 'Past hours added', n || ' line(s)', p_by);
    END IF;
    RETURN v;
END;
$$;

-- estimate (back), send, approve {name, date, makeItems}, decline {reason}, start, deliver
CREATE OR REPLACE FUNCTION spgenericsoftware_change_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    c       genericsoftwarechanges := fngenericsoftware_lockchange(p_farmid, p_id);
    v_today DATE := fncompany_businessdate(p_farmid);
    v_to    TEXT := CASE p_action WHEN 'estimate' THEN 'Estimated' WHEN 'send' THEN 'Sent' WHEN 'approve' THEN 'Approved' WHEN 'decline' THEN 'Declined' WHEN 'start' THEN 'InProgress' WHEN 'deliver' THEN 'Delivered' END;
    v_date  DATE := COALESCE((NULLIF(p_data->>'date', ''))::date, v_today);
    v_list  TEXT;
    x       JSONB;
    v_item  INT;
BEGIN
    IF v_to IS NULL OR NOT (v_to = ANY (fngenericsoftware_changenext(c.stage))) THEN RAISE EXCEPTION 'That cannot be done while it is "%".', c.stage USING ERRCODE = 'P0001'; END IF;
    IF c.price IS NULL AND v_to <> 'Declined' THEN RAISE EXCEPTION 'Put a price on it first (0 if it is free).' USING ERRCODE = 'P0001'; END IF;
    IF v_date > v_today THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_to = 'Approved' AND fngenericsoftware_txt(p_data, 'name') IS NULL THEN RAISE EXCEPTION 'Write who approved it on the client''s side.' USING ERRCODE = 'P0001'; END IF;
    IF v_to = 'Declined' AND fngenericsoftware_txt(p_data, 'reason') IS NULL THEN RAISE EXCEPTION 'Say why it was declined.' USING ERRCODE = 'P0001'; END IF;
    IF v_to = 'Delivered' THEN
        SELECT string_agg(i.itemnumber, ', ' ORDER BY i.itemseq) INTO v_list FROM genericsoftwareitems i WHERE i.genericsoftwarechangeid = p_id AND i.stage <> 'Done';
        IF v_list IS NOT NULL THEN RAISE EXCEPTION 'Still open on the board: %.', v_list USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericsoftwarechanges SET stage = v_to, updatedat = now(),
        senton = CASE v_to WHEN 'Sent' THEN v_date WHEN 'Estimated' THEN NULL ELSE senton END,
        approvedby = CASE v_to WHEN 'Approved' THEN fngenericsoftware_txt(p_data, 'name') WHEN 'Estimated' THEN NULL ELSE approvedby END, approvedon = CASE v_to WHEN 'Approved' THEN v_date WHEN 'Estimated' THEN NULL ELSE approvedon END,
        declinedreason = CASE v_to WHEN 'Declined' THEN fngenericsoftware_txt(p_data, 'reason') WHEN 'Estimated' THEN NULL ELSE declinedreason END, deliveredon = CASE v_to WHEN 'Delivered' THEN v_date WHEN 'InProgress' THEN NULL ELSE deliveredon END
    WHERE genericsoftwarechangeid = p_id;
    IF v_to = 'Declined' THEN UPDATE genericsoftwaretime SET billedchangeid = NULL WHERE billedchangeid = p_id; END IF;   -- those hours are unbilled again
    IF v_to = 'Approved' AND COALESCE((p_data->>'makeItems')::boolean, TRUE) AND NOT EXISTS (SELECT 1 FROM genericsoftwareitems i WHERE i.genericsoftwarechangeid = p_id) THEN
        FOR x IN SELECT * FROM jsonb_array_elements(CASE WHEN jsonb_array_length(c.parts) > 0 THEN c.parts ELSE jsonb_build_array(jsonb_build_object('title', c.title)) END) LOOP
            v_item := spgenericsoftware_item_save(p_farmid, NULL, jsonb_build_object('kind', 'Task', 'stage', 'ToDo', 'title', x->>'title', 'description', c.wants, 'productId', c.genericsoftwareproductid, 'changeId', p_id, 'ticketId', c.genericsoftwareticketid), p_by);
        END LOOP;
    END IF;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Change', p_id, CASE v_to WHEN 'Estimated' THEN 'Back to estimated' WHEN 'Sent' THEN 'Sent to the client' WHEN 'InProgress' THEN CASE c.stage WHEN 'Delivered' THEN 'Opened again' ELSE 'Work started' END ELSE v_to END,
        COALESCE(fngenericsoftware_txt(p_data, 'reason'), 'By ' || fngenericsoftware_txt(p_data, 'name')), p_by);
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_change_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE c genericsoftwarechanges := fngenericsoftware_lockchange(p_farmid, p_id);
BEGIN
    IF c.stage NOT IN ('New', 'Estimated') OR EXISTS (SELECT 1 FROM genericsoftwarechangepayments WHERE genericsoftwarechangeid = p_id) OR EXISTS (SELECT 1 FROM genericsoftwareitems WHERE genericsoftwarechangeid = p_id) OR EXISTS (SELECT 1 FROM genericsoftwaretime WHERE genericsoftwarechangeid = p_id) THEN
        RAISE EXCEPTION '% was already used, so it is kept. Decline it instead.', c.changenumber USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsoftwaretime SET billedchangeid = NULL WHERE billedchangeid = p_id;
    DELETE FROM genericsoftwareitemhistory WHERE farmid = p_farmid AND recordkind = 'Change' AND recordid = p_id;
    DELETE FROM genericsoftwarechanges WHERE genericsoftwarechangeid = p_id;
END;
$$;

-- The bill: ONE normal approved Generic sale, with the deposits used as the client's credit.
CREATE OR REPLACE FUNCTION spgenericsoftware_change_bill(p_farmid TEXT, p_id INT, p_by TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    c        genericsoftwarechanges := fngenericsoftware_lockchange(p_farmid, p_id);
    v_date   DATE := fncompany_businessdate(p_farmid);
    v_tax    NUMERIC := round(COALESCE(c.price, 0) * c.taxpercent / 100, 2);
    v_total  NUMERIC := COALESCE(c.price, 0) + round(COALESCE(c.price, 0) * c.taxpercent / 100, 2);
    v_service INT;
    v_before NUMERIC;
    v_after  NUMERIC;
    v_credit NUMERIC := 0;
    v_sale   INT;
BEGIN
    IF c.stage <> 'Delivered' THEN RAISE EXCEPTION 'Only delivered work can be billed.' USING ERRCODE = 'P0001'; END IF;
    IF v_total > 0 THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-service:' || p_farmid));
        SELECT v.genericserviceid INTO v_service FROM genericservices v WHERE v.farmid = p_farmid AND NOT v.isdeleted AND lower(v.servicename) = 'software change request' ORDER BY v.genericserviceid LIMIT 1;
        IF v_service IS NULL THEN
            INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit) VALUES (p_farmid, 'Software change request', 0, TRUE, FALSE, 'Paid extra work (added by the change requests)', 'Per Job') RETURNING genericserviceid INTO v_service;
        END IF;
        SELECT COALESCE(k.currentbalance, 0) INTO v_before FROM genericcustomers k WHERE k.genericcustomerid = c.genericcustomerid AND k.farmid = p_farmid FOR UPDATE;
        v_credit := LEAST(fngenericsoftware_changedeposits(p_id), GREATEST(-v_before, 0), v_total);
        v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => v_date::timestamp, p_genericcustomerid => c.genericcustomerid, p_salestype => 'CustomerSale', p_saleschannel => 'Software', p_headerdiscountamount => 0,
            p_taxamount => v_tax, p_amountpaid => 0, p_paymentmethod => 'Credit', p_genericcashaccountid => NULL, p_receiptnumber => c.changenumber || CASE WHEN c.billcount > 0 THEN '-' || (c.billcount + 1) ELSE '' END,
            p_notes => 'Change request ' || c.changenumber || ': ' || c.title, p_createdby => p_by,
            p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericproductid', NULL, 'genericserviceid', v_service, 'description', c.changenumber || ' ' || c.title, 'quantity', 1, 'unitprice', c.price, 'discountamount', 0, 'costamount', NULL, 'notes', c.changenumber, 'unitfactor', 1)),
            p_applycreditamount => v_credit, p_taxinclusive => FALSE);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
        -- The client now owes the bill less the deposit: balance before + total. The Generic sale approval
        -- counts the credit used twice; correct only what is really off (same as cleaning, 678).
        SELECT k.currentbalance INTO v_after FROM genericcustomers k WHERE k.genericcustomerid = c.genericcustomerid AND k.farmid = p_farmid;
        IF v_after > v_before + v_total THEN
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, c.genericcustomerid, v_date::timestamp, 'AdjustmentCredit', v_sale, 0, v_after - (v_before + v_total), v_before + v_total, 'Deposit on change request ' || c.changenumber || ' already taken off this bill', p_by);
            UPDATE genericcustomers SET currentbalance = v_before + v_total, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcustomerid = c.genericcustomerid AND farmid = p_farmid;
        END IF;
    END IF;
    UPDATE genericsoftwarechanges SET stage = 'Billed', genericsaleid = v_sale, billcount = billcount + 1, billedtotal = v_total, creditapplied = v_credit, billedon = v_date, updatedat = now() WHERE genericsoftwarechangeid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Change', p_id, 'Billed', CASE WHEN v_total = 0 THEN 'No charge' ELSE trim(to_char(v_total, 'FM999999999990.00')) || CASE WHEN v_credit > 0 THEN ', deposit used ' || trim(to_char(v_credit, 'FM999999999990.00')) ELSE '' END END, p_by);
    RETURN jsonb_build_object('saleId', v_sale, 'total', v_total, 'creditApplied', v_credit);
END;
$$;

-- Money taken: before the bill it is a deposit (the client's credit), after it a payment on the bill.
CREATE OR REPLACE FUNCTION spgenericsoftware_change_pay(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    c        genericsoftwarechanges := fngenericsoftware_lockchange(p_farmid, p_id);
    v_amount NUMERIC := round((NULLIF(p_data->>'amount', ''))::numeric, 2);
    v_cash   INT := (p_data->>'cashAccountId')::int;
    v_method TEXT := COALESCE(fngenericsoftware_txt(p_data, 'method'), 'Cash');
    v_date   DATE := COALESCE((NULLIF(p_data->>'date', ''))::date, fncompany_businessdate(p_farmid));
    v_kind   TEXT := CASE WHEN c.stage = 'Billed' THEN 'Payment' ELSE 'Deposit' END;
    v_left   NUMERIC;
    v_pay    INT;
BEGIN
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_cash IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts a WHERE a.genericcashaccountid = v_cash AND a.farmid = p_farmid) THEN RAISE EXCEPTION 'Choose where the money went (cash account).' USING ERRCODE = 'P0001'; END IF;
    IF v_kind = 'Payment' THEN
        SELECT COALESCE(s.balance, 0) INTO v_left FROM genericsales s WHERE s.genericsaleid = c.genericsaleid AND s.farmid = p_farmid;
    ELSE
        IF c.stage NOT IN ('Approved', 'InProgress', 'Delivered') THEN RAISE EXCEPTION 'A deposit can be taken once the client has approved the price.' USING ERRCODE = 'P0001'; END IF;
        v_left := COALESCE(c.price, 0) + round(COALESCE(c.price, 0) * c.taxpercent / 100, 2) - fngenericsoftware_changedeposits(p_id);
    END IF;
    IF COALESCE(v_left, 0) <= 0 THEN RAISE EXCEPTION 'Nothing is left to pay on this.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount > v_left THEN RAISE EXCEPTION 'Only % is left to pay on this.', trim(to_char(v_left, 'FM999999999990.00')) USING ERRCODE = 'P0001'; END IF;
    v_pay := spgenericcustomerpayment_record(p_farmid => p_farmid, p_customerid => c.genericcustomerid, p_amount => v_amount,
        p_allocations => CASE WHEN v_kind = 'Payment' THEN jsonb_build_array(jsonb_build_object('saleid', c.genericsaleid, 'amount', v_amount)) ELSE '[]'::jsonb END,
        p_paymentmethod => v_method, p_paymentdate => v_date::timestamp, p_cashaccountid => v_cash, p_reference => fngenericsoftware_txt(p_data, 'reference'), p_notes => v_kind || ' on change request ' || c.changenumber, p_createdby => p_by);
    INSERT INTO genericsoftwarechangepayments (farmid, genericsoftwarechangeid, paymentid, kind, createdby) VALUES (p_farmid, p_id, v_pay, v_kind, p_by);
    PERFORM fngenericsoftware_worklog(p_farmid, 'Change', p_id, v_kind, trim(to_char(v_amount, 'FM999999999990.00')) || ' (' || v_method || ')', p_by);
    RETURN v_pay;
END;
$$;

-- Billable hours nobody was charged for yet, with the company's usual rate for the price.
CREATE OR REPLACE FUNCTION spgenericsoftware_change_unbilled(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('usualRate', (SELECT r.billrate FROM genericsoftwarerates r WHERE r.farmid = p_farmid AND r.genericstaffid = 0),
        'hours', (SELECT COALESCE(jsonb_agg(fngenericsoftware_timejson(t) ORDER BY t.workdate, t.genericsoftwaretimeid), '[]'::jsonb) FROM genericsoftwaretime t
                  WHERE t.farmid = p_farmid AND t.isbillable AND t.genericcustomerid IS NOT NULL AND t.billedchangeid IS NULL AND t.genericsoftwarechangeid IS NULL));
$$;

-- The work behind one ticket, for the support desk.
CREATE OR REPLACE FUNCTION spgenericsoftware_ticket_work(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'items', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq), '[]'::jsonb) FROM genericsoftwareitemtickets l JOIN genericsoftwareitems i ON i.genericsoftwareitemid = l.genericsoftwareitemid WHERE l.genericsoftwareticketid = t.genericsoftwareticketid),
        'changes', (SELECT COALESCE(jsonb_agg(fngenericsoftware_changejson(c) ORDER BY c.changeseq), '[]'::jsonb) FROM genericsoftwarechanges c WHERE c.farmid = p_farmid AND c.genericsoftwareticketid = t.genericsoftwareticketid),
        'open', (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
                 WHERE i.farmid = p_farmid AND i.stage <> 'Done' AND i.decision IS DISTINCT FROM 'No' AND (t.genericsoftwareproductid IS NULL OR i.genericsoftwareproductid IS NULL OR i.genericsoftwareproductid = t.genericsoftwareproductid)))
    FROM genericsoftwaretickets t WHERE t.farmid = p_farmid AND t.genericsoftwareticketid = p_id;
$$;

-- For the client's own page.
CREATE OR REPLACE FUNCTION spgenericsoftware_client_work(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('changes', (SELECT COALESCE(jsonb_agg(fngenericsoftware_changejson(c) ORDER BY c.changeseq DESC), '[]'::jsonb) FROM genericsoftwarechanges c WHERE c.farmid = p_farmid AND c.genericcustomerid = p_id),
        'asked', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitemvotes v JOIN genericsoftwareitems i ON i.genericsoftwareitemid = v.genericsoftwareitemid WHERE v.farmid = p_farmid AND v.genericcustomerid = p_id),
        'unbilledMinutes', (SELECT COALESCE(sum(t.minutes), 0) FROM genericsoftwaretime t WHERE t.farmid = p_farmid AND t.genericcustomerid = p_id AND t.isbillable AND t.billedchangeid IS NULL AND t.genericsoftwarechangeid IS NULL))
    WHERE EXISTS (SELECT 1 FROM genericcustomers k WHERE k.farmid = p_farmid AND k.genericcustomerid = p_id);
$$;
