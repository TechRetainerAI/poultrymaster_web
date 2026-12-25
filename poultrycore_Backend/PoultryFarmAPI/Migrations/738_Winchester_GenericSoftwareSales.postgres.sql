-- =============================================================================
-- 738_Winchester_GenericSoftwareSales.postgres.sql
--
-- Generic "SaaS / software company", Group 4 of the plan in SaaS.md: Leads and demos, resellers
-- and their commission, the win-back list, and Quotes. Needs 735 and 737.
--
--   Leads       = genericsoftwareleads with notes and demos. Winning one makes the normal Generic
--                 customer (or uses one that is already there).
--   Resellers   = who brought a client, and the commission agreed. Paying it is ONE normal Generic
--                 expense per payment; "paid" is read from those expenses, so a reversed expense
--                 is owed again.
--   Win-back    = genericsoftwareleavers: clients who left, why, and when to call again.
--   Quotes      = genericsoftwarequotes; every version is its own row and older ones are kept.
--                 An accepted quote can open a normal Generic project, and its one-off fees can be
--                 billed as ONE normal Generic sale. Subscriptions are NOT made here.
--
-- Adds only: no table or function from another migration is changed.
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericsoftwareresellers (
    genericsoftwareresellerid SERIAL PRIMARY KEY,
    farmid       TEXT NOT NULL,
    resellername TEXT NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'Reseller',
    phone        TEXT,
    email        TEXT,
    percent      NUMERIC(6,3),       -- the usual commission; each lead can differ
    notes        TEXT,
    isactive     BOOLEAN NOT NULL DEFAULT TRUE,
    createdby    TEXT,
    createdat    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareresellers_kind CHECK (kind IN ('Reseller', 'Referrer')),
    CONSTRAINT ck_genericsoftwareresellers_percent CHECK (percent IS NULL OR percent BETWEEN 0 AND 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareresellers_name ON genericsoftwareresellers (farmid, lower(resellername));

CREATE TABLE IF NOT EXISTS genericsoftwareleads (
    genericsoftwareleadid SERIAL PRIMARY KEY,
    farmid        TEXT NOT NULL,
    leadseq       INT NOT NULL,
    leadnumber    TEXT NOT NULL,
    company       TEXT NOT NULL,
    contactname   TEXT,
    phone         TEXT,
    email         TEXT,
    location      TEXT,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    wants         TEXT,
    expectedvalue NUMERIC(18,2),
    expecteddate  DATE,
    leadsource    TEXT,
    genericsoftwareresellerid INT REFERENCES genericsoftwareresellers (genericsoftwareresellerid),
    commissionpercent NUMERIC(6,3),
    genericstaffid INT,
    stage         TEXT NOT NULL DEFAULT 'New',
    nextstep      TEXT,
    followupdate  DATE,
    lostreason    TEXT,
    lostnote      TEXT,
    closedon      DATE,
    genericcustomerid INT,           -- set when won, or from the start for a client who comes back
    createdby     TEXT,
    createdat     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareleads_stage CHECK (stage IN ('New', 'Contacted', 'Demo', 'Quote', 'Negotiation', 'Won', 'Lost')),
    CONSTRAINT ck_genericsoftwareleads_money CHECK ((expectedvalue IS NULL OR expectedvalue >= 0) AND (commissionpercent IS NULL OR commissionpercent BETWEEN 0 AND 100))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareleads_seq ON genericsoftwareleads (farmid, leadseq);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareleads_customer ON genericsoftwareleads (farmid, genericcustomerid);

CREATE TABLE IF NOT EXISTS genericsoftwareleadnotes (
    genericsoftwareleadnoteid SERIAL PRIMARY KEY,
    farmid     TEXT NOT NULL,
    genericsoftwareleadid INT NOT NULL REFERENCES genericsoftwareleads (genericsoftwareleadid) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    body       TEXT NOT NULL,
    createdby  TEXT,
    createdat  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareleadnotes_kind CHECK (kind IN ('Call', 'Meeting', 'Visit', 'Email', 'WhatsApp', 'Note'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareleadnotes_lead ON genericsoftwareleadnotes (genericsoftwareleadid);

CREATE TABLE IF NOT EXISTS genericsoftwaredemos (
    genericsoftwaredemoid SERIAL PRIMARY KEY,
    farmid     TEXT NOT NULL,
    genericsoftwareleadid INT NOT NULL REFERENCES genericsoftwareleads (genericsoftwareleadid) ON DELETE CASCADE,
    demodate   DATE NOT NULL,
    demotime   TEXT,                 -- the company's own clock, HH:MM
    mode       TEXT NOT NULL DEFAULT 'Online',
    place      TEXT,
    genericstaffid INT,
    attendees  TEXT,
    result     TEXT NOT NULL DEFAULT 'Planned',
    resultnote TEXT,
    createdby  TEXT,
    createdat  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwaredemos_time CHECK (demotime IS NULL OR demotime ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT ck_genericsoftwaredemos_mode CHECK (mode IN ('Online', 'InPerson')),
    CONSTRAINT ck_genericsoftwaredemos_result CHECK (result IN ('Planned', 'Interested', 'Thinking', 'NotInterested', 'NoShow', 'Cancelled'))
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaredemos_lead ON genericsoftwaredemos (genericsoftwareleadid);

CREATE TABLE IF NOT EXISTS genericsoftwarecommissions (
    genericsoftwarecommissionid SERIAL PRIMARY KEY,
    farmid      TEXT NOT NULL,
    genericsoftwareresellerid INT NOT NULL REFERENCES genericsoftwareresellers (genericsoftwareresellerid),
    genericsoftwareleadid INT REFERENCES genericsoftwareleads (genericsoftwareleadid),
    genericcustomerid INT,
    description TEXT NOT NULL,
    amount      NUMERIC(18,2) NOT NULL,
    earnedon    DATE NOT NULL,
    createdby   TEXT,
    createdat   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarecommissions_amount CHECK (amount > 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarecommissions_lead ON genericsoftwarecommissions (genericsoftwareleadid) WHERE genericsoftwareleadid IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericsoftwarecommissionpayments (
    genericsoftwarecommissionpaymentid SERIAL PRIMARY KEY,
    farmid     TEXT NOT NULL,
    genericsoftwarecommissionid INT NOT NULL REFERENCES genericsoftwarecommissions (genericsoftwarecommissionid) ON DELETE CASCADE,
    genericexpenseid INT NOT NULL,
    createdby  TEXT,
    createdat  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarecommissionpayments ON genericsoftwarecommissionpayments (genericexpenseid);

CREATE TABLE IF NOT EXISTS genericsoftwareleavers (
    genericsoftwareleaverid SERIAL PRIMARY KEY,
    farmid     TEXT NOT NULL,
    genericcustomerid INT NOT NULL,
    lefton     DATE NOT NULL,
    reason     TEXT NOT NULL,
    note       TEXT,
    callon     DATE,
    outcome    TEXT NOT NULL DEFAULT 'Left',
    createdby  TEXT,
    createdat  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareleavers_outcome CHECK (outcome IN ('Left', 'CameBack', 'Closed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareleavers_open ON genericsoftwareleavers (farmid, genericcustomerid) WHERE outcome = 'Left';

CREATE TABLE IF NOT EXISTS genericsoftwarequotes (
    genericsoftwarequoteid SERIAL PRIMARY KEY,
    farmid      TEXT NOT NULL,
    quoteseq    INT NOT NULL,
    quotenumber TEXT NOT NULL,
    version     INT NOT NULL DEFAULT 1,
    genericsoftwareleadid INT REFERENCES genericsoftwareleads (genericsoftwareleadid),
    genericcustomerid INT,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid),
    title       TEXT NOT NULL,
    lines       JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{kind, serviceId, description, quantity, price, discount, per}]
    taxpercent  NUMERIC(6,3) NOT NULL DEFAULT 0,
    validuntil  DATE,
    notes       TEXT,
    terms       TEXT,
    stage       TEXT NOT NULL DEFAULT 'Draft',
    senton      DATE,
    acceptedby  TEXT,
    acceptedon  DATE,
    declinedreason TEXT,
    genericprojectid INT,
    genericsaleid INT,
    billcount   INT NOT NULL DEFAULT 0,
    createdby   TEXT,
    createdat   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarequotes_stage CHECK (stage IN ('Draft', 'Sent', 'Accepted', 'Declined')),
    CONSTRAINT ck_genericsoftwarequotes_for   CHECK (genericsoftwareleadid IS NOT NULL OR genericcustomerid IS NOT NULL),
    CONSTRAINT ck_genericsoftwarequotes_tax   CHECK (taxpercent BETWEEN 0 AND 100)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarequotes_version ON genericsoftwarequotes (farmid, quoteseq, version);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarequotes_lead ON genericsoftwarequotes (genericsoftwareleadid);

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------
-- A record of this group named by the browser must exist in THIS company. NULL passes.
CREATE OR REPLACE FUNCTION fngenericsoftware_salesneed(p_farmid TEXT, p_kind TEXT, p_id INT)
RETURNS INT LANGUAGE plpgsql STABLE AS $$
DECLARE v_ok BOOLEAN;
BEGIN
    IF p_id IS NULL THEN RETURN NULL; END IF;
    v_ok := CASE p_kind
        WHEN 'lead'     THEN EXISTS (SELECT 1 FROM genericsoftwareleads x WHERE x.genericsoftwareleadid = p_id AND x.farmid = p_farmid)
        WHEN 'reseller' THEN EXISTS (SELECT 1 FROM genericsoftwareresellers x WHERE x.genericsoftwareresellerid = p_id AND x.farmid = p_farmid)
        ELSE FALSE END;
    IF NOT v_ok THEN RAISE EXCEPTION 'That % was not found in this company.', p_kind USING ERRCODE = 'P0001'; END IF;
    RETURN p_id;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_moneytext(p NUMERIC)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$ SELECT trim(to_char(COALESCE(p, 0), 'FM999999999990.00')); $$;

-- Net, tax and total for each way of paying: {"OneTime": {net, tax, total}, "Monthly": {...}}.
CREATE OR REPLACE FUNCTION fngenericsoftware_quotetotals(p_lines JSONB, p_tax NUMERIC)
RETURNS JSONB LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(jsonb_object_agg(q.per, jsonb_build_object('net', q.net, 'tax', round(q.net * p_tax / 100, 2), 'total', q.net + round(q.net * p_tax / 100, 2))), '{}'::jsonb)
    FROM (SELECT x->>'per' AS per, sum(round((x->>'quantity')::numeric * (x->>'price')::numeric, 2) - (x->>'discount')::numeric) AS net FROM jsonb_array_elements(p_lines) x GROUP BY x->>'per') q;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_quotelatest(q genericsoftwarequotes)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$ SELECT NOT EXISTS (SELECT 1 FROM genericsoftwarequotes n WHERE n.farmid = q.farmid AND n.quoteseq = q.quoteseq AND n.version > q.version); $$;

-- What people see: an unanswered quote past its date is Expired, and an older version is Replaced.
CREATE OR REPLACE FUNCTION fngenericsoftware_quotestage(q genericsoftwarequotes)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN NOT fngenericsoftware_quotelatest(q) THEN 'Replaced'
                WHEN q.stage = 'Sent' AND q.validuntil < fncompany_businessdate(q.farmid) THEN 'Expired' ELSE q.stage END;
$$;

-- Which stage a quote may go to next. lib/generic/software-sales.ts keeps the same list.
CREATE OR REPLACE FUNCTION fngenericsoftware_quotenext(p TEXT)
RETURNS TEXT[] LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p
        WHEN 'Draft'    THEN ARRAY['Sent']
        WHEN 'Sent'     THEN ARRAY['Draft', 'Accepted', 'Declined']
        WHEN 'Expired'  THEN ARRAY['Draft', 'Declined']
        WHEN 'Accepted' THEN ARRAY['Sent']
        ELSE ARRAY[]::TEXT[] END;
$$;

-- The client a quote is for: its own, or the one its lead became.
CREATE OR REPLACE FUNCTION fngenericsoftware_quoteclient(q genericsoftwarequotes)
RETURNS INT LANGUAGE sql STABLE AS $$ SELECT COALESCE(q.genericcustomerid, (SELECT l.genericcustomerid FROM genericsoftwareleads l WHERE l.genericsoftwareleadid = q.genericsoftwareleadid)); $$;

CREATE OR REPLACE FUNCTION fngenericsoftware_quotejson(q genericsoftwarequotes)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('quoteId', q.genericsoftwarequoteid, 'number', q.quotenumber, 'version', q.version, 'title', q.title, 'stage', fngenericsoftware_quotestage(q),
        'leadId', q.genericsoftwareleadid, 'leadNumber', l.leadnumber, 'customerId', fngenericsoftware_quoteclient(q),
        'for', COALESCE(fngenericsoftware_clientname(q.farmid, fngenericsoftware_quoteclient(q)), l.company),
        'productId', q.genericsoftwareproductid, 'productName', fngenericsoftware_productname(q.farmid, q.genericsoftwareproductid),
        'totals', fngenericsoftware_quotetotals(q.lines, q.taxpercent), 'taxPercent', q.taxpercent, 'validUntil', q.validuntil, 'sentOn', q.senton, 'createdAt', q.createdat,
        'projectId', q.genericprojectid, 'billed', q.genericsaleid IS NOT NULL AND fngenericsoftware_billstands(q.farmid, q.genericsaleid))
    FROM (SELECT 1) one LEFT JOIN genericsoftwareleads l ON l.genericsoftwareleadid = q.genericsoftwareleadid;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_demojson(d genericsoftwaredemos)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('demoId', d.genericsoftwaredemoid, 'date', d.demodate, 'time', d.demotime, 'mode', d.mode, 'place', d.place, 'staffId', d.genericstaffid,
        'staffName', fngenericsoftware_staffname(d.farmid, d.genericstaffid), 'attendees', d.attendees, 'result', d.result, 'resultNote', d.resultnote);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_leadjson(l genericsoftwareleads)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('leadId', l.genericsoftwareleadid, 'number', l.leadnumber, 'company', l.company, 'contactName', l.contactname, 'phone', l.phone, 'email', l.email,
        'productId', l.genericsoftwareproductid, 'productName', fngenericsoftware_productname(l.farmid, l.genericsoftwareproductid), 'expectedValue', l.expectedvalue, 'expectedDate', l.expecteddate,
        'source', l.leadsource, 'resellerId', l.genericsoftwareresellerid, 'resellerName', (SELECT r.resellername FROM genericsoftwareresellers r WHERE r.genericsoftwareresellerid = l.genericsoftwareresellerid),
        'staffId', l.genericstaffid, 'staffName', fngenericsoftware_staffname(l.farmid, l.genericstaffid), 'stage', l.stage, 'nextStep', l.nextstep, 'followUpDate', l.followupdate,
        'lostReason', l.lostreason, 'closedOn', l.closedon, 'customerId', l.genericcustomerid, 'customerName', fngenericsoftware_clientname(l.farmid, l.genericcustomerid), 'createdAt', l.createdat,
        'nextDemo', (SELECT fngenericsoftware_demojson(d) FROM genericsoftwaredemos d WHERE d.genericsoftwareleadid = l.genericsoftwareleadid AND d.result = 'Planned' ORDER BY d.demodate, d.demotime NULLS LAST LIMIT 1));
$$;

-- Paid so far = the expenses that still stand. A reversed or deleted one counts no more.
CREATE OR REPLACE FUNCTION fngenericsoftware_commissionpaid(p_id INT)
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(sum(e.amount), 0) FROM genericsoftwarecommissionpayments y JOIN genericexpenses e ON e.genericexpenseid = y.genericexpenseid AND e.farmid = y.farmid
    WHERE y.genericsoftwarecommissionid = p_id AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE AND e.reversedat IS NULL;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_commissionjson(c genericsoftwarecommissions)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('commissionId', c.genericsoftwarecommissionid, 'resellerId', c.genericsoftwareresellerid, 'resellerName', (SELECT r.resellername FROM genericsoftwareresellers r WHERE r.genericsoftwareresellerid = c.genericsoftwareresellerid),
        'leadId', c.genericsoftwareleadid, 'customerId', c.genericcustomerid, 'customerName', fngenericsoftware_clientname(c.farmid, c.genericcustomerid), 'description', c.description, 'amount', c.amount,
        'paid', fngenericsoftware_commissionpaid(c.genericsoftwarecommissionid), 'earnedOn', c.earnedon,
        'payments', (SELECT COALESCE(jsonb_agg(jsonb_build_object('expenseId', e.genericexpenseid, 'amount', e.amount, 'date', e.expensedate::date, 'method', e.paymentmethod,
                        'stands', e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE AND e.reversedat IS NULL) ORDER BY e.genericexpenseid), '[]'::jsonb)
                     FROM genericsoftwarecommissionpayments y JOIN genericexpenses e ON e.genericexpenseid = y.genericexpenseid AND e.farmid = y.farmid WHERE y.genericsoftwarecommissionid = c.genericsoftwarecommissionid));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_locklead(p_farmid TEXT, p_id INT)
RETURNS genericsoftwareleads LANGUAGE plpgsql AS $$
DECLARE l genericsoftwareleads;
BEGIN
    SELECT * INTO l FROM genericsoftwareleads x WHERE x.genericsoftwareleadid = p_id AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That lead was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN l;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_lockquote(p_farmid TEXT, p_id INT)
RETURNS genericsoftwarequotes LANGUAGE plpgsql AS $$
DECLARE q genericsoftwarequotes;
BEGIN
    SELECT * INTO q FROM genericsoftwarequotes x WHERE x.genericsoftwarequoteid = p_id AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That quote was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF NOT fngenericsoftware_quotelatest(q) THEN RAISE EXCEPTION 'There is a newer version of this quote. Use that one.' USING ERRCODE = 'P0001'; END IF;
    RETURN q;
END;
$$;

-- ---------------------------------------------------------------------------
-- 3. Leads
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_sales_lookups(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'leads', (SELECT COALESCE(jsonb_agg(jsonb_build_object('leadId', l.genericsoftwareleadid, 'number', l.leadnumber, 'company', l.company, 'productId', l.genericsoftwareproductid) ORDER BY lower(l.company)), '[]'::jsonb)
                  FROM genericsoftwareleads l WHERE l.farmid = p_farmid AND l.stage NOT IN ('Won', 'Lost')),
        'resellers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('resellerId', r.genericsoftwareresellerid, 'name', r.resellername, 'percent', r.percent) ORDER BY lower(r.resellername)), '[]'::jsonb)
                      FROM genericsoftwareresellers r WHERE r.farmid = p_farmid AND r.isactive),
        'lastQuote', (SELECT jsonb_build_object('terms', q.terms, 'taxPercent', q.taxpercent) FROM genericsoftwarequotes q WHERE q.farmid = p_farmid ORDER BY q.genericsoftwarequoteid DESC LIMIT 1));
$$;

-- Open leads, and those won or lost in the last p_days days.
CREATE OR REPLACE FUNCTION spgenericsoftware_lead_list(p_farmid TEXT, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_leadjson(l) ORDER BY l.genericsoftwareleadid DESC), '[]'::jsonb) FROM genericsoftwareleads l
    WHERE l.farmid = p_farmid AND (l.stage NOT IN ('Won', 'Lost') OR l.closedon >= fncompany_businessdate(p_farmid) - LEAST(GREATEST(COALESCE(p_days, 90), 1), 3650));
$$;

-- What the commission would be: the agreed share of the accepted quote (one-off fees and the first
-- period, before tax), or of the expected value when there is no accepted quote.
CREATE OR REPLACE FUNCTION fngenericsoftware_leadcommission(l genericsoftwareleads)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('base', b.base, 'fromQuote', b.q IS NOT NULL, 'amount', round(b.base * COALESCE(l.commissionpercent, 0) / 100, 2)) FROM (
        SELECT z.q, COALESCE(z.q, l.expectedvalue, 0) AS base FROM (SELECT (
            SELECT (SELECT sum((v.value->>'net')::numeric) FROM jsonb_each(fngenericsoftware_quotetotals(q.lines, 0)) v)
            FROM genericsoftwarequotes q WHERE q.genericsoftwareleadid = l.genericsoftwareleadid AND fngenericsoftware_quotestage(q) = 'Accepted' ORDER BY q.genericsoftwarequoteid DESC LIMIT 1) AS q) z) b;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_lead_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_leadjson(l) || jsonb_build_object('location', l.location, 'wants', l.wants, 'commissionPercent', l.commissionpercent, 'lostNote', l.lostnote, 'createdBy', l.createdby,
        'suggested', fngenericsoftware_leadcommission(l),
        'commission', (SELECT fngenericsoftware_commissionjson(c) FROM genericsoftwarecommissions c WHERE c.genericsoftwareleadid = l.genericsoftwareleadid),
        'notes', (SELECT COALESCE(jsonb_agg(jsonb_build_object('noteId', n.genericsoftwareleadnoteid, 'kind', n.kind, 'body', n.body, 'by', n.createdby, 'at', n.createdat) ORDER BY n.genericsoftwareleadnoteid DESC), '[]'::jsonb) FROM genericsoftwareleadnotes n WHERE n.genericsoftwareleadid = l.genericsoftwareleadid),
        'demos', (SELECT COALESCE(jsonb_agg(fngenericsoftware_demojson(d) ORDER BY d.demodate DESC, d.demotime DESC NULLS LAST), '[]'::jsonb) FROM genericsoftwaredemos d WHERE d.genericsoftwareleadid = l.genericsoftwareleadid),
        'quotes', (SELECT COALESCE(jsonb_agg(fngenericsoftware_quotejson(q) ORDER BY q.genericsoftwarequoteid DESC), '[]'::jsonb) FROM genericsoftwarequotes q WHERE q.genericsoftwareleadid = l.genericsoftwareleadid AND fngenericsoftware_quotelatest(q)),
        'sameName', (SELECT jsonb_build_object('customerId', c.genericcustomerid, 'name', c.customername) FROM genericcustomers c
                     WHERE c.farmid = p_farmid AND l.genericcustomerid IS NULL AND COALESCE(c.isdeleted, FALSE) = FALSE AND lower(btrim(c.customername)) = lower(btrim(l.company)) LIMIT 1),
        'history', fngenericsoftware_worklogjson(p_farmid, 'Lead', l.genericsoftwareleadid))
    FROM genericsoftwareleads l WHERE l.genericsoftwareleadid = p_id AND l.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_lead_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id       INT := p_id;
    l          genericsoftwareleads;
    v_customer INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_staff    INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_reseller INT := fngenericsoftware_salesneed(p_farmid, 'reseller', (p_data->>'resellerId')::int);
    v_company  TEXT := COALESCE(fngenericsoftware_txt(p_data, 'company'), fngenericsoftware_clientname(p_farmid, v_customer));
    v_value    NUMERIC := (NULLIF(p_data->>'expectedValue', ''))::numeric;
    v_percent  NUMERIC := (NULLIF(p_data->>'commissionPercent', ''))::numeric;
    v_seq      INT;
BEGIN
    IF v_company IS NULL THEN RAISE EXCEPTION 'Write the name of the company or person.' USING ERRCODE = 'P0001'; END IF;
    IF v_value < 0 THEN RAISE EXCEPTION 'The expected value cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_percent < 0 OR v_percent > 100 THEN RAISE EXCEPTION 'The commission is a percentage from 0 to 100.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-lead:' || p_farmid));
        SELECT COALESCE(max(x.leadseq), 0) + 1 INTO v_seq FROM genericsoftwareleads x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwareleads (farmid, leadseq, leadnumber, company, genericcustomerid, createdby) VALUES (p_farmid, v_seq, 'LD-' || lpad(v_seq::text, 4, '0'), v_company, v_customer, p_by) RETURNING genericsoftwareleadid INTO v_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', v_id, 'Lead added', NULL, p_by);
    ELSE
        l := fngenericsoftware_locklead(p_farmid, p_id);
        IF l.stage IN ('Won', 'Lost') THEN RAISE EXCEPTION 'This lead is closed. Open it again to change it.' USING ERRCODE = 'P0001'; END IF;
        IF l.genericstaffid IS DISTINCT FROM v_staff THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', v_id, 'Given to', COALESCE(fngenericsoftware_staffname(p_farmid, v_staff), 'nobody'), p_by); END IF;
    END IF;
    UPDATE genericsoftwareleads SET company = v_company, contactname = fngenericsoftware_txt(p_data, 'contactName'), phone = fngenericsoftware_txt(p_data, 'phone'), email = fngenericsoftware_txt(p_data, 'email'),
        location = fngenericsoftware_txt(p_data, 'location'), genericsoftwareproductid = v_product, wants = fngenericsoftware_txt(p_data, 'wants'), expectedvalue = v_value,
        expecteddate = (fngenericsoftware_txt(p_data, 'expectedDate'))::date, leadsource = fngenericsoftware_txt(p_data, 'source'), genericsoftwareresellerid = v_reseller,
        commissionpercent = CASE WHEN v_reseller IS NULL THEN NULL ELSE v_percent END, genericstaffid = v_staff, nextstep = fngenericsoftware_txt(p_data, 'nextStep'),
        followupdate = (fngenericsoftware_txt(p_data, 'followUpDate'))::date, updatedat = now()
    WHERE genericsoftwareleadid = v_id;
    RETURN v_id;
END;
$$;

-- A call, meeting or note, and what comes next. The first contact moves a new lead on.
CREATE OR REPLACE FUNCTION spgenericsoftware_lead_note(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE l genericsoftwareleads := fngenericsoftware_locklead(p_farmid, p_id); v_kind TEXT := COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Note'); v_note INT;
BEGIN
    IF fngenericsoftware_txt(p_data, 'body') IS NULL THEN RAISE EXCEPTION 'Write what was said.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind NOT IN ('Call', 'Meeting', 'Visit', 'Email', 'WhatsApp', 'Note') THEN RAISE EXCEPTION 'Choose how you were in touch.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwareleadnotes (farmid, genericsoftwareleadid, kind, body, createdby) VALUES (p_farmid, p_id, v_kind, fngenericsoftware_txt(p_data, 'body'), p_by) RETURNING genericsoftwareleadnoteid INTO v_note;
    IF l.stage NOT IN ('Won', 'Lost') THEN
        UPDATE genericsoftwareleads SET updatedat = now(), stage = CASE WHEN stage = 'New' AND v_kind <> 'Note' THEN 'Contacted' ELSE stage END,
            nextstep = CASE WHEN p_data ? 'nextStep' THEN fngenericsoftware_txt(p_data, 'nextStep') ELSE nextstep END,
            followupdate = CASE WHEN p_data ? 'followUpDate' THEN (fngenericsoftware_txt(p_data, 'followUpDate'))::date ELSE followupdate END
        WHERE genericsoftwareleadid = p_id;
        IF l.stage = 'New' AND v_kind <> 'Note' THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, 'Contacted', NULL, p_by); END IF;
    END IF;
    RETURN v_note;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_lead_demo(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    l        genericsoftwareleads := fngenericsoftware_locklead(p_farmid, p_id);
    v_demo   INT := (p_data->>'demoId')::int;
    v_date   DATE := (fngenericsoftware_txt(p_data, 'date'))::date;
    v_time   TEXT := left(fngenericsoftware_txt(p_data, 'time'), 5);
    v_mode   TEXT := COALESCE(fngenericsoftware_txt(p_data, 'mode'), 'Online');
    v_result TEXT := COALESCE(fngenericsoftware_txt(p_data, 'result'), 'Planned');
    v_staff  INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_old    TEXT;
BEGIN
    IF l.stage IN ('Won', 'Lost') THEN RAISE EXCEPTION 'This lead is closed. Open it again to change it.' USING ERRCODE = 'P0001'; END IF;
    IF v_date IS NULL THEN RAISE EXCEPTION 'Choose the day of the demo.' USING ERRCODE = 'P0001'; END IF;
    IF v_time IS NOT NULL AND v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the time like 14:30.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode NOT IN ('Online', 'InPerson') OR v_result NOT IN ('Planned', 'Interested', 'Thinking', 'NotInterested', 'NoShow', 'Cancelled') THEN RAISE EXCEPTION 'Choose one of the listed answers.' USING ERRCODE = 'P0001'; END IF;
    IF v_result IN ('Interested', 'Thinking', 'NotInterested', 'NoShow') AND v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'This demo has not taken place yet.' USING ERRCODE = 'P0001'; END IF;
    IF v_demo IS NULL THEN
        INSERT INTO genericsoftwaredemos (farmid, genericsoftwareleadid, demodate, createdby) VALUES (p_farmid, p_id, v_date, p_by) RETURNING genericsoftwaredemoid INTO v_demo;
    ELSE
        SELECT d.result INTO v_old FROM genericsoftwaredemos d WHERE d.genericsoftwaredemoid = v_demo AND d.genericsoftwareleadid = p_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'That demo was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericsoftwaredemos SET demodate = v_date, demotime = v_time, mode = v_mode, place = fngenericsoftware_txt(p_data, 'place'), genericstaffid = v_staff,
        attendees = fngenericsoftware_txt(p_data, 'attendees'), result = v_result, resultnote = fngenericsoftware_txt(p_data, 'resultNote') WHERE genericsoftwaredemoid = v_demo;
    IF l.stage IN ('New', 'Contacted') AND v_result <> 'Cancelled' THEN UPDATE genericsoftwareleads SET stage = 'Demo', updatedat = now() WHERE genericsoftwareleadid = p_id; END IF;
    IF v_old IS DISTINCT FROM v_result THEN
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, CASE v_result WHEN 'Planned' THEN 'Demo planned' WHEN 'Cancelled' THEN 'Demo cancelled' WHEN 'NoShow' THEN 'Demo: nobody came' WHEN 'NotInterested' THEN 'Demo: not interested' ELSE 'Demo: ' || lower(v_result) END,
            COALESCE(fngenericsoftware_txt(p_data, 'resultNote'), to_char(v_date, 'FMDD Mon YYYY')), p_by);
    END IF;
    RETURN v_demo;
END;
$$;

-- move {stage}, win {customerId | nothing = make one, commission}, lose {reason, note}, reopen
CREATE OR REPLACE FUNCTION spgenericsoftware_lead_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    l          genericsoftwareleads := fngenericsoftware_locklead(p_farmid, p_id);
    v_today    DATE := fncompany_businessdate(p_farmid);
    v_closed   BOOLEAN := l.stage IN ('Won', 'Lost');
    v_stage    TEXT := fngenericsoftware_txt(p_data, 'stage');
    v_customer INT;
    v_amount   NUMERIC;
BEGIN
    IF p_action = 'move' THEN
        IF v_closed THEN RAISE EXCEPTION 'This lead is closed. Open it again first.' USING ERRCODE = 'P0001'; END IF;
        IF COALESCE(v_stage, '') NOT IN ('New', 'Contacted', 'Demo', 'Quote', 'Negotiation') THEN RAISE EXCEPTION 'Unknown column.' USING ERRCODE = 'P0001'; END IF;
        IF v_stage = l.stage THEN RETURN; END IF;
        UPDATE genericsoftwareleads SET stage = v_stage, updatedat = now() WHERE genericsoftwareleadid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, 'Moved to ' || lower(v_stage), NULL, p_by);
    ELSIF p_action = 'win' THEN
        IF v_closed THEN RAISE EXCEPTION 'This lead is already closed.' USING ERRCODE = 'P0001'; END IF;
        v_customer := COALESCE(fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int), fngenericsoftware_need(p_farmid, 'client', l.genericcustomerid));
        IF v_customer IS NULL THEN
            v_customer := spgenericsoftware_client_save(p_farmid, jsonb_build_object('name', l.company, 'phone', l.phone, 'email', l.email, 'location', l.location, 'leadSource', l.leadsource, 'managerStaffId', l.genericstaffid, 'clientSince', v_today), p_by);
            IF l.contactname IS NOT NULL THEN PERFORM spgenericsoftware_contact_save(p_farmid, v_customer, jsonb_build_object('name', l.contactname, 'role', 'DecisionMaker', 'phone', l.phone, 'email', l.email, 'isPrimary', TRUE)); END IF;
        ELSE
            INSERT INTO genericsoftwareclients (genericcustomerid, farmid, leadsource) VALUES (v_customer, p_farmid, l.leadsource) ON CONFLICT (genericcustomerid) DO NOTHING;
        END IF;
        UPDATE genericsoftwareleads SET stage = 'Won', closedon = v_today, genericcustomerid = v_customer, nextstep = NULL, followupdate = NULL, updatedat = now() WHERE genericsoftwareleadid = p_id;
        UPDATE genericsoftwareleavers SET outcome = 'CameBack' WHERE farmid = p_farmid AND genericcustomerid = v_customer AND outcome = 'Left';
        IF l.genericsoftwareresellerid IS NOT NULL THEN
            v_amount := round(COALESCE((NULLIF(p_data->>'commission', ''))::numeric, (fngenericsoftware_leadcommission(l)->>'amount')::numeric), 2);
            IF v_amount < 0 THEN RAISE EXCEPTION 'The commission cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
            IF v_amount > 0 THEN
                INSERT INTO genericsoftwarecommissions (farmid, genericsoftwareresellerid, genericsoftwareleadid, genericcustomerid, description, amount, earnedon, createdby)
                VALUES (p_farmid, l.genericsoftwareresellerid, p_id, v_customer, l.leadnumber || ' ' || l.company, v_amount, v_today, p_by);
            END IF;
        END IF;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, 'Won', 'Client: ' || fngenericsoftware_clientname(p_farmid, v_customer), p_by);
    ELSIF p_action = 'lose' THEN
        IF v_closed THEN RAISE EXCEPTION 'This lead is already closed.' USING ERRCODE = 'P0001'; END IF;
        IF COALESCE(fngenericsoftware_txt(p_data, 'reason'), '') NOT IN ('Price', 'Missing feature', 'Chose another', 'No money', 'No reply', 'Other') THEN RAISE EXCEPTION 'Choose why it was lost.' USING ERRCODE = 'P0001'; END IF;
        IF p_data->>'reason' = 'Other' AND fngenericsoftware_txt(p_data, 'note') IS NULL THEN RAISE EXCEPTION 'Write what the reason was.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareleads SET stage = 'Lost', closedon = v_today, lostreason = p_data->>'reason', lostnote = fngenericsoftware_txt(p_data, 'note'), nextstep = NULL, followupdate = NULL, updatedat = now() WHERE genericsoftwareleadid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, 'Lost', concat_ws(': ', p_data->>'reason', fngenericsoftware_txt(p_data, 'note')), p_by);
    ELSIF p_action = 'reopen' THEN
        IF NOT v_closed THEN RAISE EXCEPTION 'This lead is still open.' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM genericsoftwarecommissions c WHERE c.genericsoftwareleadid = p_id AND fngenericsoftware_commissionpaid(c.genericsoftwarecommissionid) > 0) THEN
            RAISE EXCEPTION 'Commission was already paid on this lead, so it stays won.' USING ERRCODE = 'P0001';
        END IF;
        DELETE FROM genericsoftwarecommissions WHERE genericsoftwareleadid = p_id;
        UPDATE genericsoftwareleads SET stage = 'Contacted', closedon = NULL, lostreason = NULL, lostnote = NULL, updatedat = now() WHERE genericsoftwareleadid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, 'Opened again', NULL, p_by);
    ELSE RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_lead_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE l genericsoftwareleads := fngenericsoftware_locklead(p_farmid, p_id);
BEGIN
    IF l.stage = 'Won' OR EXISTS (SELECT 1 FROM genericsoftwarequotes q WHERE q.genericsoftwareleadid = p_id) THEN RAISE EXCEPTION '% has a client or a quote, so it is kept. Mark it as lost instead.', l.leadnumber USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwareitemhistory WHERE farmid = p_farmid AND recordkind = 'Lead' AND recordid = p_id;
    DELETE FROM genericsoftwareleads WHERE genericsoftwareleadid = p_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Resellers and commission
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_reseller_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'resellers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('resellerId', r.genericsoftwareresellerid, 'name', r.resellername, 'kind', r.kind, 'phone', r.phone, 'email', r.email, 'percent', r.percent, 'notes', r.notes, 'isActive', r.isactive,
                'leads', (SELECT count(*) FROM genericsoftwareleads l WHERE l.genericsoftwareresellerid = r.genericsoftwareresellerid), 'won', (SELECT count(*) FROM genericsoftwareleads l WHERE l.genericsoftwareresellerid = r.genericsoftwareresellerid AND l.stage = 'Won'),
                'earned', COALESCE(m.earned, 0), 'paid', COALESCE(m.paid, 0)) ORDER BY r.isactive DESC, lower(r.resellername)), '[]'::jsonb)
            FROM genericsoftwareresellers r LEFT JOIN LATERAL (SELECT sum(c.amount) AS earned, sum(fngenericsoftware_commissionpaid(c.genericsoftwarecommissionid)) AS paid FROM genericsoftwarecommissions c WHERE c.genericsoftwareresellerid = r.genericsoftwareresellerid) m ON TRUE
            WHERE r.farmid = p_farmid),
        'commissions', (SELECT COALESCE(jsonb_agg(fngenericsoftware_commissionjson(c) ORDER BY c.genericsoftwarecommissionid DESC), '[]'::jsonb) FROM genericsoftwarecommissions c WHERE c.farmid = p_farmid));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_reseller_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := fngenericsoftware_salesneed(p_farmid, 'reseller', p_id); v_name TEXT := fngenericsoftware_txt(p_data, 'name'); v_percent NUMERIC := (NULLIF(p_data->>'percent', ''))::numeric; v_kind TEXT := COALESCE(fngenericsoftware_txt(p_data, 'kind'), 'Reseller');
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'Write their name.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind NOT IN ('Reseller', 'Referrer') THEN RAISE EXCEPTION 'Choose reseller or referrer.' USING ERRCODE = 'P0001'; END IF;
    IF v_percent < 0 OR v_percent > 100 THEN RAISE EXCEPTION 'The commission is a percentage from 0 to 100.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericsoftwareresellers r WHERE r.farmid = p_farmid AND lower(r.resellername) = lower(v_name) AND r.genericsoftwareresellerid IS DISTINCT FROM v_id) THEN RAISE EXCEPTION '"%" is already on the list.', v_name USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN INSERT INTO genericsoftwareresellers (farmid, resellername, createdby) VALUES (p_farmid, v_name, p_by) RETURNING genericsoftwareresellerid INTO v_id; END IF;
    UPDATE genericsoftwareresellers SET resellername = v_name, kind = v_kind, phone = fngenericsoftware_txt(p_data, 'phone'), email = fngenericsoftware_txt(p_data, 'email'), percent = v_percent,
        notes = fngenericsoftware_txt(p_data, 'notes'), isactive = COALESCE((p_data->>'isActive')::boolean, TRUE) WHERE genericsoftwareresellerid = v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_reseller_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    IF EXISTS (SELECT 1 FROM genericsoftwareleads l WHERE l.farmid = p_farmid AND l.genericsoftwareresellerid = p_id) OR EXISTS (SELECT 1 FROM genericsoftwarecommissions c WHERE c.farmid = p_farmid AND c.genericsoftwareresellerid = p_id) THEN
        RAISE EXCEPTION 'They brought leads, so they are kept. Switch them off instead.' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM genericsoftwareresellers WHERE farmid = p_farmid AND genericsoftwareresellerid = p_id;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_lockcommission(p_farmid TEXT, p_id INT)
RETURNS genericsoftwarecommissions LANGUAGE plpgsql AS $$
DECLARE c genericsoftwarecommissions;
BEGIN
    SELECT * INTO c FROM genericsoftwarecommissions x WHERE x.genericsoftwarecommissionid = p_id AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That commission was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN c;
END;
$$;

-- By hand (new), or correct the amount of one that is there.
CREATE OR REPLACE FUNCTION spgenericsoftware_commission_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id INT := p_id; v_amount NUMERIC := round((NULLIF(p_data->>'amount', ''))::numeric, 2); v_text TEXT := fngenericsoftware_txt(p_data, 'description');
    v_reseller INT := fngenericsoftware_salesneed(p_farmid, 'reseller', (p_data->>'resellerId')::int); v_customer INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int); v_paid NUMERIC;
BEGIN
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        IF v_reseller IS NULL THEN RAISE EXCEPTION 'Choose who earned it.' USING ERRCODE = 'P0001'; END IF;
        IF v_text IS NULL THEN RAISE EXCEPTION 'Say what the commission is for.' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO genericsoftwarecommissions (farmid, genericsoftwareresellerid, genericcustomerid, description, amount, earnedon, createdby) VALUES (p_farmid, v_reseller, v_customer, v_text, v_amount, fncompany_businessdate(p_farmid), p_by) RETURNING genericsoftwarecommissionid INTO v_id;
    ELSE
        PERFORM fngenericsoftware_lockcommission(p_farmid, v_id);
        v_paid := fngenericsoftware_commissionpaid(v_id);
        IF v_amount < v_paid THEN RAISE EXCEPTION '% was already paid, so it cannot be less.', fngenericsoftware_moneytext(v_paid) USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarecommissions SET amount = v_amount, description = COALESCE(v_text, description) WHERE genericsoftwarecommissionid = v_id;
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_commission_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_lockcommission(p_farmid, p_id);
    IF fngenericsoftware_commissionpaid(p_id) > 0 THEN RAISE EXCEPTION 'Part of it was paid, so it is kept.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwarecommissions WHERE genericsoftwarecommissionid = p_id;
END;
$$;

-- ONE normal approved Generic expense, category "Sales commission".
CREATE OR REPLACE FUNCTION spgenericsoftware_commission_pay(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    c         genericsoftwarecommissions := fngenericsoftware_lockcommission(p_farmid, p_id);
    v_amount  NUMERIC := round((NULLIF(p_data->>'amount', ''))::numeric, 2);
    v_cash    INT := (p_data->>'cashAccountId')::int;
    v_date    DATE := COALESCE((NULLIF(p_data->>'date', ''))::date, fncompany_businessdate(p_farmid));
    v_left    NUMERIC := c.amount - fngenericsoftware_commissionpaid(p_id);
    v_name    TEXT := (SELECT r.resellername FROM genericsoftwareresellers r WHERE r.genericsoftwareresellerid = c.genericsoftwareresellerid);
    v_expense INT;
BEGIN
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_cash IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts a WHERE a.genericcashaccountid = v_cash AND a.farmid = p_farmid) THEN RAISE EXCEPTION 'Choose which cash account it is paid from.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount > v_left THEN RAISE EXCEPTION 'Only % is left to pay on this.', fngenericsoftware_moneytext(v_left) USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-commission:' || p_farmid));
    -- p_genericproductioncycleid is named so that exactly one version of the function fits.
    v_expense := spgenericexpense_insert(p_farmid => p_farmid, p_expensedate => v_date::timestamp, p_genericexpensecategoryid => spgenericexpensecategory_ensurenamed(p_farmid, 'Sales commission', 'Commission paid to resellers and referrers'),
        p_description => 'Commission: ' || c.description, p_amount => v_amount, p_paidto => v_name, p_paymentmethod => COALESCE(fngenericsoftware_txt(p_data, 'method'), 'Cash'), p_genericcashaccountid => v_cash,
        p_notes => fngenericsoftware_txt(p_data, 'reference'), p_createdby => p_by, p_amountpaid => v_amount, p_genericproductioncycleid => NULL);
    PERFORM spgenericexpense_approve(v_expense, p_farmid, p_by);
    INSERT INTO genericsoftwarecommissionpayments (farmid, genericsoftwarecommissionid, genericexpenseid, createdby) VALUES (p_farmid, p_id, v_expense, p_by);
    RETURN v_expense;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Win-back list
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_leaverjson(v genericsoftwareleavers)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('leaverId', v.genericsoftwareleaverid, 'customerId', v.genericcustomerid, 'name', c.customername, 'phone', c.phonenumber, 'leftOn', v.lefton, 'reason', v.reason, 'note', v.note, 'callOn', v.callon, 'outcome', v.outcome,
        'openLeadId', (SELECT max(l.genericsoftwareleadid) FROM genericsoftwareleads l WHERE l.farmid = v.farmid AND l.genericcustomerid = v.genericcustomerid AND l.stage NOT IN ('Won', 'Lost')))
    FROM genericcustomers c WHERE c.genericcustomerid = v.genericcustomerid AND c.farmid = v.farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_leaver_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_leaverjson(v) ORDER BY v.callon NULLS LAST, v.lefton DESC), '[]'::jsonb) FROM genericsoftwareleavers v
    JOIN genericcustomers c ON c.genericcustomerid = v.genericcustomerid AND c.farmid = v.farmid WHERE v.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_leaver_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT := p_id; v_customer INT; v_date DATE := COALESCE((fngenericsoftware_txt(p_data, 'leftOn'))::date, fncompany_businessdate(p_farmid)); v_outcome TEXT := COALESCE(fngenericsoftware_txt(p_data, 'outcome'), 'Left');
BEGIN
    IF COALESCE(fngenericsoftware_txt(p_data, 'reason'), '') NOT IN ('Price', 'Missing feature', 'Chose another', 'No money', 'Poor support', 'Closed down', 'Other') THEN RAISE EXCEPTION 'Choose why they left.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_outcome NOT IN ('Left', 'CameBack', 'Closed') THEN RAISE EXCEPTION 'Unknown answer.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        v_customer := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
        IF v_customer IS NULL THEN RAISE EXCEPTION 'Choose the client.' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM genericsoftwareleavers v WHERE v.farmid = p_farmid AND v.genericcustomerid = v_customer AND v.outcome = 'Left') THEN RAISE EXCEPTION 'This client is already on the win-back list.' USING ERRCODE = 'P0001'; END IF;
        INSERT INTO genericsoftwareleavers (farmid, genericcustomerid, lefton, reason, createdby) VALUES (p_farmid, v_customer, v_date, p_data->>'reason', p_by) RETURNING genericsoftwareleaverid INTO v_id;
        IF COALESCE((p_data->>'stopProducts')::boolean, FALSE) THEN UPDATE genericsoftwareclientproducts SET status = 'Stopped' WHERE farmid = p_farmid AND genericcustomerid = v_customer; END IF;
    ELSE
        SELECT v.genericcustomerid INTO v_customer FROM genericsoftwareleavers v WHERE v.genericsoftwareleaverid = v_id AND v.farmid = p_farmid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'That was not found on the win-back list.' USING ERRCODE = 'P0001'; END IF;
        IF v_outcome = 'Left' AND EXISTS (SELECT 1 FROM genericsoftwareleavers v WHERE v.farmid = p_farmid AND v.genericcustomerid = v_customer AND v.outcome = 'Left' AND v.genericsoftwareleaverid <> v_id) THEN RAISE EXCEPTION 'This client is already on the win-back list.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericsoftwareleavers SET lefton = v_date, reason = p_data->>'reason', note = fngenericsoftware_txt(p_data, 'note'), callon = CASE WHEN v_outcome = 'Left' THEN (fngenericsoftware_txt(p_data, 'callOn'))::date END, outcome = v_outcome WHERE genericsoftwareleaverid = v_id;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Quotes
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_quote_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_quotejson(q) ORDER BY q.quoteseq DESC), '[]'::jsonb) FROM genericsoftwarequotes q WHERE q.farmid = p_farmid AND fngenericsoftware_quotelatest(q);
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_quote_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_quotejson(q) || jsonb_build_object('lines', q.lines, 'notes', q.notes, 'terms', q.terms, 'acceptedBy', q.acceptedby, 'acceptedOn', q.acceptedon, 'declinedReason', q.declinedreason, 'createdBy', q.createdby,
        'nextStages', to_jsonb(CASE WHEN q.stage = 'Accepted' AND (q.genericprojectid IS NOT NULL OR (q.genericsaleid IS NOT NULL AND fngenericsoftware_billstands(p_farmid, q.genericsaleid))) THEN ARRAY[]::TEXT[] ELSE fngenericsoftware_quotenext(fngenericsoftware_quotestage(q)) END),
        'contactName', COALESCE((SELECT k.contactname FROM genericsoftwarecontacts k WHERE k.farmid = p_farmid AND k.genericcustomerid = fngenericsoftware_quoteclient(q) AND NOT k.isdeleted ORDER BY k.isprimary DESC LIMIT 1), l.contactname),
        'phone', COALESCE(c.phonenumber, l.phone), 'email', COALESCE(c.email, l.email), 'leadStage', l.stage,
        'project', (SELECT jsonb_build_object('projectId', p.genericprojectid, 'number', p.projectnumber, 'name', p.name) FROM genericprojects p WHERE p.genericprojectid = q.genericprojectid AND p.farmid = p_farmid),
        'sale', (SELECT jsonb_build_object('saleId', s.genericsaleid, 'number', s.receiptnumber, 'date', s.saledate::date, 'total', s.totalamount, 'balance', s.balance, 'stands', fngenericsoftware_billstands(p_farmid, s.genericsaleid)) FROM genericsales s WHERE s.genericsaleid = q.genericsaleid AND s.farmid = p_farmid),
        'versions', (SELECT jsonb_agg(jsonb_build_object('quoteId', v.genericsoftwarequoteid, 'version', v.version, 'createdAt', v.createdat, 'stage', v.stage) ORDER BY v.version DESC) FROM genericsoftwarequotes v WHERE v.farmid = p_farmid AND v.quoteseq = q.quoteseq),
        'history', fngenericsoftware_worklogjson(p_farmid, 'Quote', q.quoteseq))
    FROM genericsoftwarequotes q LEFT JOIN genericsoftwareleads l ON l.genericsoftwareleadid = q.genericsoftwareleadid LEFT JOIN genericcustomers c ON c.genericcustomerid = fngenericsoftware_quoteclient(q) AND c.farmid = q.farmid
    WHERE q.genericsoftwarequoteid = p_id AND q.farmid = p_farmid;
$$;

-- Lines as the browser sent them, checked and tidied.
CREATE OR REPLACE FUNCTION fngenericsoftware_quotelines(p_farmid TEXT, p_lines JSONB)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE x JSONB; v_out JSONB := '[]'::jsonb; v_text TEXT; v_kind TEXT; v_per TEXT; v_qty NUMERIC; v_price NUMERIC; v_off NUMERIC; v_plan INT;
BEGIN
    IF jsonb_typeof(COALESCE(p_lines, '[]'::jsonb)) <> 'array' OR jsonb_array_length(COALESCE(p_lines, '[]'::jsonb)) > 100 THEN RAISE EXCEPTION 'The lines could not be read.' USING ERRCODE = 'P0001'; END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) LOOP
        v_text := fngenericsoftware_txt(x, 'description'); v_kind := COALESCE(fngenericsoftware_txt(x, 'kind'), 'Other'); v_per := COALESCE(fngenericsoftware_txt(x, 'per'), 'OneTime');
        v_qty := COALESCE((NULLIF(x->>'quantity', ''))::numeric, 1); v_price := round((NULLIF(x->>'price', ''))::numeric, 2); v_off := round(COALESCE((NULLIF(x->>'discount', ''))::numeric, 0), 2);
        v_plan := fngenericsoftware_need(p_farmid, 'plan', (x->>'serviceId')::int);
        CONTINUE WHEN v_text IS NULL AND v_price IS NULL;
        IF v_text IS NULL THEN RAISE EXCEPTION 'Say what each line is for.' USING ERRCODE = 'P0001'; END IF;
        IF v_kind NOT IN ('Plan', 'SetUp', 'Training', 'DataImport', 'CustomWork', 'Hosting', 'Other') OR v_per NOT IN ('OneTime', 'Daily', 'Weekly', 'Monthly', 'Quarterly', 'Termly', 'SemiAnnual', 'Annual') THEN RAISE EXCEPTION 'Choose what "%" is and how it is paid.', v_text USING ERRCODE = 'P0001'; END IF;
        IF v_price IS NULL THEN RAISE EXCEPTION 'Put a price on "%" (0 if it is free).', v_text USING ERRCODE = 'P0001'; END IF;
        IF v_qty <= 0 OR v_price < 0 OR v_off < 0 THEN RAISE EXCEPTION 'Check the numbers of "%".', v_text USING ERRCODE = 'P0001'; END IF;
        IF v_off > round(v_qty * v_price, 2) THEN RAISE EXCEPTION 'The discount on "%" is more than its price.', v_text USING ERRCODE = 'P0001'; END IF;
        v_out := v_out || jsonb_build_object('kind', v_kind, 'serviceId', v_plan, 'description', v_text, 'quantity', v_qty, 'price', v_price, 'discount', v_off, 'per', v_per);
    END LOOP;
    RETURN v_out;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_quote_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id       INT := p_id;
    q          genericsoftwarequotes;
    v_lead     INT := fngenericsoftware_salesneed(p_farmid, 'lead', (p_data->>'leadId')::int);
    v_customer INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_tax      NUMERIC := COALESCE((NULLIF(p_data->>'taxPercent', ''))::numeric, 0);
    v_lines    JSONB := fngenericsoftware_quotelines(p_farmid, p_data->'lines');
    v_seq      INT;
BEGIN
    IF fngenericsoftware_txt(p_data, 'title') IS NULL THEN RAISE EXCEPTION 'Give the quote a title.' USING ERRCODE = 'P0001'; END IF;
    IF v_tax < 0 OR v_tax > 100 THEN RAISE EXCEPTION 'Tax is a percentage from 0 to 100.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        IF v_lead IS NULL AND v_customer IS NULL THEN RAISE EXCEPTION 'Choose who the quote is for.' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM genericsoftwareleads l WHERE l.genericsoftwareleadid = v_lead AND l.stage = 'Lost') THEN RAISE EXCEPTION 'This lead is lost. Open it again first.' USING ERRCODE = 'P0001'; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-quote:' || p_farmid));
        SELECT COALESCE(max(x.quoteseq), 0) + 1 INTO v_seq FROM genericsoftwarequotes x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwarequotes (farmid, quoteseq, quotenumber, genericsoftwareleadid, genericcustomerid, title, createdby)
        VALUES (p_farmid, v_seq, 'QT-' || lpad(v_seq::text, 4, '0'), v_lead, CASE WHEN v_lead IS NULL THEN v_customer END, p_data->>'title', p_by) RETURNING genericsoftwarequoteid INTO v_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Quote', v_seq, 'Quote made', NULL, p_by);
    ELSE
        q := fngenericsoftware_lockquote(p_farmid, p_id);
        IF q.stage <> 'Draft' THEN RAISE EXCEPTION 'Only a draft can be changed. Make a new version instead.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericsoftwarequotes SET title = fngenericsoftware_txt(p_data, 'title'), genericsoftwareproductid = v_product, lines = v_lines, taxpercent = v_tax, validuntil = (fngenericsoftware_txt(p_data, 'validUntil'))::date,
        notes = fngenericsoftware_txt(p_data, 'notes'), terms = fngenericsoftware_txt(p_data, 'terms'), updatedat = now() WHERE genericsoftwarequoteid = v_id;
    RETURN v_id;
END;
$$;

-- send, draft (back to change it), accept {name, date}, decline {reason}, unaccept
CREATE OR REPLACE FUNCTION spgenericsoftware_quote_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    q       genericsoftwarequotes := fngenericsoftware_lockquote(p_farmid, p_id);
    v_now   TEXT := fngenericsoftware_quotestage(q);
    v_to    TEXT := CASE p_action WHEN 'send' THEN 'Sent' WHEN 'draft' THEN 'Draft' WHEN 'accept' THEN 'Accepted' WHEN 'decline' THEN 'Declined' WHEN 'unaccept' THEN 'Sent' END;
    v_today DATE := fncompany_businessdate(p_farmid);
    v_date  DATE := COALESCE((NULLIF(p_data->>'date', ''))::date, v_today);
BEGIN
    IF v_to IS NULL OR NOT (v_to = ANY (fngenericsoftware_quotenext(v_now))) OR (p_action = 'unaccept') <> (v_now = 'Accepted') THEN
        RAISE EXCEPTION 'That cannot be done while the quote is "%".', lower(v_now) USING ERRCODE = 'P0001';
    END IF;
    IF v_date > v_today THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'send' THEN
        IF jsonb_array_length(q.lines) = 0 THEN RAISE EXCEPTION 'Add at least one line first.' USING ERRCODE = 'P0001'; END IF;
        IF q.validuntil < v_today THEN RAISE EXCEPTION 'The "valid until" date has passed. Change it first.' USING ERRCODE = 'P0001'; END IF;
    ELSIF p_action = 'accept' AND fngenericsoftware_txt(p_data, 'name') IS NULL THEN RAISE EXCEPTION 'Write who accepted it on their side.' USING ERRCODE = 'P0001';
    ELSIF p_action = 'decline' AND fngenericsoftware_txt(p_data, 'reason') IS NULL THEN RAISE EXCEPTION 'Say why it was declined.' USING ERRCODE = 'P0001';
    ELSIF p_action = 'unaccept' AND (q.genericprojectid IS NOT NULL OR (q.genericsaleid IS NOT NULL AND fngenericsoftware_billstands(p_farmid, q.genericsaleid))) THEN
        RAISE EXCEPTION 'A project or a bill was already made from this quote, so it stays accepted.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsoftwarequotes SET stage = v_to, updatedat = now(), senton = CASE p_action WHEN 'send' THEN v_date WHEN 'draft' THEN NULL ELSE senton END,
        acceptedby = CASE WHEN v_to = 'Accepted' THEN fngenericsoftware_txt(p_data, 'name') END, acceptedon = CASE WHEN v_to = 'Accepted' THEN v_date END,
        declinedreason = CASE WHEN v_to = 'Declined' THEN fngenericsoftware_txt(p_data, 'reason') END WHERE genericsoftwarequoteid = p_id;
    -- The lead moves on by itself, never back.
    UPDATE genericsoftwareleads SET stage = CASE WHEN v_to = 'Accepted' THEN 'Negotiation' ELSE 'Quote' END, updatedat = now()
    WHERE genericsoftwareleadid = q.genericsoftwareleadid AND ((p_action = 'send' AND stage IN ('New', 'Contacted', 'Demo')) OR (v_to = 'Accepted' AND stage IN ('New', 'Contacted', 'Demo', 'Quote')));
    PERFORM fngenericsoftware_worklog(p_farmid, 'Quote', q.quoteseq, CASE p_action WHEN 'send' THEN 'Sent' WHEN 'draft' THEN 'Back to draft' WHEN 'unaccept' THEN 'Not accepted after all' ELSE v_to END || CASE WHEN q.version > 1 THEN ' (version ' || q.version || ')' ELSE '' END,
        COALESCE(fngenericsoftware_txt(p_data, 'reason'), 'By ' || fngenericsoftware_txt(p_data, 'name')), p_by);
    IF q.genericsoftwareleadid IS NOT NULL AND p_action IN ('send', 'accept', 'decline') THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', q.genericsoftwareleadid, 'Quote ' || q.quotenumber || ' ' || lower(v_to), fngenericsoftware_txt(p_data, 'reason'), p_by); END IF;
END;
$$;

-- A copy to change. The one the client already has is kept as it was.
CREATE OR REPLACE FUNCTION spgenericsoftware_quote_newversion(p_farmid TEXT, p_id INT, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE q genericsoftwarequotes := fngenericsoftware_lockquote(p_farmid, p_id); v_id INT;
BEGIN
    IF q.stage = 'Draft' THEN RAISE EXCEPTION 'This is still a draft: change it instead.' USING ERRCODE = 'P0001'; END IF;
    IF q.stage = 'Accepted' THEN RAISE EXCEPTION 'This quote is accepted. Make a new quote for anything more.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwarequotes (farmid, quoteseq, quotenumber, version, genericsoftwareleadid, genericcustomerid, genericsoftwareproductid, title, lines, taxpercent, validuntil, notes, terms, createdby)
    VALUES (p_farmid, q.quoteseq, q.quotenumber, q.version + 1, q.genericsoftwareleadid, q.genericcustomerid, q.genericsoftwareproductid, q.title, q.lines, q.taxpercent, CASE WHEN q.validuntil >= fncompany_businessdate(p_farmid) THEN q.validuntil END, q.notes, q.terms, p_by)
    RETURNING genericsoftwarequoteid INTO v_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Quote', q.quoteseq, 'Version ' || (q.version + 1) || ' made', NULL, p_by);
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_quote_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE q genericsoftwarequotes := fngenericsoftware_lockquote(p_farmid, p_id);
BEGIN
    IF q.stage <> 'Draft' THEN RAISE EXCEPTION 'The client may already have this quote, so it is kept.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwarequotes WHERE genericsoftwarequoteid = p_id;
    IF q.version = 1 THEN DELETE FROM genericsoftwareitemhistory WHERE farmid = p_farmid AND recordkind = 'Quote' AND recordid = q.quoteseq; END IF;
END;
$$;

-- An accepted quote whose lead is now a client.
CREATE OR REPLACE FUNCTION fngenericsoftware_acceptedquote(p_farmid TEXT, p_id INT)
RETURNS genericsoftwarequotes LANGUAGE plpgsql AS $$
DECLARE q genericsoftwarequotes := fngenericsoftware_lockquote(p_farmid, p_id);
BEGIN
    IF q.stage <> 'Accepted' THEN RAISE EXCEPTION 'The client has to accept the quote first.' USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_quoteclient(q) IS NULL THEN RAISE EXCEPTION 'Mark the lead as won first, so there is a client to do this for.' USING ERRCODE = 'P0001'; END IF;
    RETURN q;
END;
$$;

-- A normal Generic project with the figures filled in: the one-off fees before tax are its value.
CREATE OR REPLACE FUNCTION spgenericsoftware_quote_project(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE q genericsoftwarequotes := fngenericsoftware_acceptedquote(p_farmid, p_id); v_project INT; v_value NUMERIC := (fngenericsoftware_quotetotals(q.lines, q.taxpercent)->'OneTime'->>'net')::numeric;
BEGIN
    IF q.genericprojectid IS NOT NULL THEN RAISE EXCEPTION 'The project was already made.' USING ERRCODE = 'P0001'; END IF;
    v_project := spgenericproject_save(p_farmid, jsonb_build_object('name', COALESCE(fngenericsoftware_txt(p_data, 'name'), q.title), 'kind', 'Project', 'status', 'Active', 'customerId', fngenericsoftware_quoteclient(q), 'managerStaffId', p_data->>'managerStaffId',
        'startDate', COALESCE(p_data->>'startDate', ''), 'expectedEndDate', COALESCE(p_data->>'endDate', ''), 'awardDate', q.acceptedon, 'awardValue', v_value, 'contractReference', q.quotenumber,
        'description', (SELECT string_agg(x->>'description', E'\n' ORDER BY n) FROM jsonb_array_elements(q.lines) WITH ORDINALITY t(x, n)), 'notes', 'From quote ' || q.quotenumber), p_by);
    UPDATE genericsoftwarequotes SET genericprojectid = v_project, updatedat = now() WHERE genericsoftwarequoteid = p_id;
    IF q.genericsaleid IS NOT NULL AND fngenericsoftware_billstands(p_farmid, q.genericsaleid) THEN PERFORM spgenericproject_attach(p_farmid, 'Sale', q.genericsaleid, jsonb_build_object('projectId', v_project), p_by); END IF;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Quote', q.quoteseq, 'Project made', (SELECT p.projectnumber FROM genericprojects p WHERE p.genericprojectid = v_project), p_by);
    RETURN v_project;
END;
$$;

-- The one-off fees as ONE normal approved Generic sale on credit. What is paid every month or year
-- is left for the Subscriptions page.
CREATE OR REPLACE FUNCTION spgenericsoftware_quote_bill(p_farmid TEXT, p_id INT, p_by TEXT)
RETURNS JSONB LANGUAGE plpgsql AS $$
DECLARE
    q         genericsoftwarequotes := fngenericsoftware_acceptedquote(p_farmid, p_id);
    t         JSONB := fngenericsoftware_quotetotals(q.lines, q.taxpercent)->'OneTime';
    v_items   JSONB := '[]'::jsonb;
    x         JSONB;
    v_name    TEXT;
    v_service INT;
    v_sale    INT;
BEGIN
    IF q.genericsaleid IS NOT NULL AND fngenericsoftware_billstands(p_farmid, q.genericsaleid) THEN RAISE EXCEPTION 'The one-off fees were already billed.' USING ERRCODE = 'P0001'; END IF;
    IF t IS NULL OR (t->>'total')::numeric <= 0 THEN RAISE EXCEPTION 'This quote has no one-off fees to bill. Set up the subscription on the Subscriptions page.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-service:' || p_farmid));
    FOR x IN SELECT * FROM jsonb_array_elements(q.lines) y WHERE y->>'per' = 'OneTime' LOOP
        v_service := CASE WHEN x->>'kind' = 'Plan' THEN (x->>'serviceId')::int END;
        IF v_service IS NULL THEN
            v_name := CASE x->>'kind' WHEN 'SetUp' THEN 'Set-up fee' WHEN 'Training' THEN 'Training' WHEN 'DataImport' THEN 'Data import' WHEN 'CustomWork' THEN 'Custom software work' WHEN 'Hosting' THEN 'Hosting' ELSE 'Other software service' END;
            SELECT v.genericserviceid INTO v_service FROM genericservices v WHERE v.farmid = p_farmid AND NOT v.isdeleted AND lower(v.servicename) = lower(v_name) ORDER BY v.genericserviceid LIMIT 1;
            IF v_service IS NULL THEN
                INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit) VALUES (p_farmid, v_name, 0, TRUE, FALSE, 'One-off fee (added by the quotes)', 'Per Job') RETURNING genericserviceid INTO v_service;
            END IF;
        END IF;
        v_items := v_items || jsonb_build_object('itemtype', 'Service', 'genericproductid', NULL, 'genericserviceid', v_service, 'description', x->>'description', 'quantity', (x->>'quantity')::numeric, 'unitprice', (x->>'price')::numeric,
            'discountamount', (x->>'discount')::numeric, 'costamount', NULL, 'notes', q.quotenumber, 'unitfactor', 1);
    END LOOP;
    v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => fncompany_businessdate(p_farmid)::timestamp, p_genericcustomerid => fngenericsoftware_quoteclient(q), p_salestype => 'CustomerSale', p_saleschannel => 'Software', p_headerdiscountamount => 0,
        p_taxamount => (t->>'tax')::numeric, p_amountpaid => 0, p_paymentmethod => 'Credit', p_genericcashaccountid => NULL, p_receiptnumber => q.quotenumber || CASE WHEN q.billcount > 0 THEN '-' || (q.billcount + 1) ELSE '' END,
        p_notes => 'Quote ' || q.quotenumber || ': ' || q.title, p_createdby => p_by, p_items => v_items, p_applycreditamount => 0, p_taxinclusive => FALSE);
    IF q.genericprojectid IS NOT NULL THEN PERFORM spgenericproject_attach(p_farmid, 'Sale', v_sale, jsonb_build_object('projectId', q.genericprojectid), p_by); END IF;
    PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
    IF (SELECT s.totalamount FROM genericsales s WHERE s.genericsaleid = v_sale) <> (t->>'total')::numeric THEN RAISE EXCEPTION 'The bill does not match the quote, so nothing was billed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwarequotes SET genericsaleid = v_sale, billcount = billcount + 1, updatedat = now() WHERE genericsoftwarequoteid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Quote', q.quoteseq, 'One-off fees billed', fngenericsoftware_moneytext((t->>'total')::numeric), p_by);
    RETURN jsonb_build_object('saleId', v_sale, 'total', (t->>'total')::numeric);
END;
$$;

-- For the client's own page.
CREATE OR REPLACE FUNCTION spgenericsoftware_client_sales(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'leads', (SELECT COALESCE(jsonb_agg(fngenericsoftware_leadjson(l) ORDER BY l.genericsoftwareleadid DESC), '[]'::jsonb) FROM genericsoftwareleads l WHERE l.farmid = p_farmid AND l.genericcustomerid = p_id),
        'quotes', (SELECT COALESCE(jsonb_agg(fngenericsoftware_quotejson(q) ORDER BY q.quoteseq DESC), '[]'::jsonb) FROM genericsoftwarequotes q WHERE q.farmid = p_farmid AND fngenericsoftware_quoteclient(q) = p_id AND fngenericsoftware_quotelatest(q)),
        'left', (SELECT fngenericsoftware_leaverjson(v) FROM genericsoftwareleavers v WHERE v.farmid = p_farmid AND v.genericcustomerid = p_id AND v.outcome = 'Left'))
    WHERE fngenericsoftware_need(p_farmid, 'client', p_id) IS NOT NULL;
$$;
