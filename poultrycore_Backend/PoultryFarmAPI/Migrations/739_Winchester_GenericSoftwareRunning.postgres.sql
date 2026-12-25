-- =============================================================================
-- 739_Winchester_GenericSoftwareRunning.postgres.sql
--
-- Generic "SaaS / software company", Group 5 of the plan in SaaS.md: Hosting and domains, the
-- Outage log, Reports and the Overview. Needs 735, 736, 737 and 738.
--
--   Hosting   = genericsoftwarehosting: servers, domains, certificates and tools, with the renewal
--               date and who looks after them. It keeps WHERE a login is kept, never a password.
--               Recording a payment is ONE normal Generic expense. "Paid" is read from those
--               expenses, so a reversed one no longer counts and its renewal is due again.
--               A cost can be shared between products and between clients (percentages).
--   Outages   = genericsoftwareoutages with updates, products, clients and linked tickets. Uptime
--               is worked out from them: only the time a product was "Down" counts.
--   Reports   = read only, over everything of 735-739.
--   Overview  = what needs attention today, read only.
--
-- Adds only: no table or function from another migration is changed.
-- Safe to run more than once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericsoftwarehosting (
    genericsoftwarehostingid SERIAL PRIMARY KEY,
    farmid       TEXT NOT NULL,
    hostingname  TEXT NOT NULL,
    kind         TEXT NOT NULL,
    provider     TEXT,
    planname     TEXT,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE SET NULL,
    genericcustomerid INT,
    price        NUMERIC(18,2),
    currencycode TEXT,                 -- NULL = the company's own currency
    per          TEXT NOT NULL DEFAULT 'Monthly',
    renewaldate  DATE,
    renewalday   INT,                  -- 31 stays "the last day" after a short month
    renewalsetat TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    renewsitself BOOLEAN NOT NULL DEFAULT FALSE,
    genericstaffid INT,
    weburl       TEXT,
    loginplace   TEXT,                 -- where the login is kept and who holds it, never the password
    backupevery  TEXT,
    backupcheckdays INT NOT NULL DEFAULT 30,
    notes        TEXT,
    endedon      DATE,
    createdby    TEXT,
    createdat    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwarehosting_kind CHECK (kind IN ('Server', 'Database', 'Domain', 'Certificate', 'Email', 'Sms', 'Storage', 'AppStore', 'Tool')),
    CONSTRAINT ck_genericsoftwarehosting_per CHECK (per IN ('Monthly', 'Quarterly', 'Yearly', 'TwoYears', 'OneTime', 'Usage')),
    CONSTRAINT ck_genericsoftwarehosting_price CHECK (price IS NULL OR price >= 0),
    CONSTRAINT ck_genericsoftwarehosting_backup CHECK ((backupevery IS NULL OR backupevery IN ('Hourly', 'Daily', 'Weekly', 'Monthly')) AND backupcheckdays BETWEEN 1 AND 365)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarehosting_farm ON genericsoftwarehosting (farmid, renewaldate);

CREATE TABLE IF NOT EXISTS genericsoftwarehostingshares (
    genericsoftwarehostingshareid SERIAL PRIMARY KEY,
    farmid   TEXT NOT NULL,
    genericsoftwarehostingid INT NOT NULL REFERENCES genericsoftwarehosting (genericsoftwarehostingid) ON DELETE CASCADE,
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE CASCADE,
    genericcustomerid INT,
    percent  NUMERIC(6,3) NOT NULL,
    CONSTRAINT ck_genericsoftwarehostingshares_one CHECK ((genericsoftwareproductid IS NULL) <> (genericcustomerid IS NULL)),
    CONSTRAINT ck_genericsoftwarehostingshares_percent CHECK (percent > 0 AND percent <= 100)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarehostingshares ON genericsoftwarehostingshares (genericsoftwarehostingid);

CREATE TABLE IF NOT EXISTS genericsoftwarehostingpayments (
    genericsoftwarehostingpaymentid SERIAL PRIMARY KEY,
    farmid   TEXT NOT NULL,
    genericsoftwarehostingid INT NOT NULL REFERENCES genericsoftwarehosting (genericsoftwarehostingid),
    genericexpenseid INT NOT NULL,
    paykey   TEXT NOT NULL,            -- made by the page, so pressing twice pays once
    renewalbefore DATE,
    renewalafter  DATE,
    createdby TEXT,
    createdat TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarehostingpayments_expense ON genericsoftwarehostingpayments (genericexpenseid);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwarehostingpayments_key ON genericsoftwarehostingpayments (farmid, paykey);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarehostingpayments_hosting ON genericsoftwarehostingpayments (genericsoftwarehostingid);

CREATE TABLE IF NOT EXISTS genericsoftwarebackupchecks (
    genericsoftwarebackupcheckid SERIAL PRIMARY KEY,
    farmid   TEXT NOT NULL,
    genericsoftwarehostingid INT NOT NULL REFERENCES genericsoftwarehosting (genericsoftwarehostingid) ON DELETE CASCADE,
    checkedon DATE NOT NULL,
    genericstaffid INT,
    worked   BOOLEAN NOT NULL,
    note     TEXT,
    createdby TEXT,
    createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarebackupchecks ON genericsoftwarebackupchecks (genericsoftwarehostingid);

CREATE TABLE IF NOT EXISTS genericsoftwareoutages (
    genericsoftwareoutageid SERIAL PRIMARY KEY,
    farmid       TEXT NOT NULL,
    outageseq    INT NOT NULL,
    outagenumber TEXT NOT NULL,
    title        TEXT NOT NULL,
    genericsoftwarehostingid INT REFERENCES genericsoftwarehosting (genericsoftwarehostingid) ON DELETE SET NULL,
    seriousness  TEXT NOT NULL,
    stage        TEXT NOT NULL DEFAULT 'Looking',
    startedat    TIMESTAMPTZ NOT NULL,
    endedat      TIMESTAMPTZ,
    allclients   BOOLEAN NOT NULL DEFAULT TRUE,   -- everybody who uses the products; otherwise the chosen ones
    cause        TEXT,
    fix          TEXT,
    prevention   TEXT,
    createdby    TEXT,
    createdat    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updatedat    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericsoftwareoutages_seriousness CHECK (seriousness IN ('Down', 'Partly', 'Slow')),
    CONSTRAINT ck_genericsoftwareoutages_stage CHECK (stage IN ('Looking', 'Found', 'Watching', 'Solved')),
    CONSTRAINT ck_genericsoftwareoutages_end CHECK ((stage = 'Solved') = (endedat IS NOT NULL) AND (endedat IS NULL OR endedat >= startedat))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsoftwareoutages_seq ON genericsoftwareoutages (farmid, outageseq);

CREATE TABLE IF NOT EXISTS genericsoftwareoutageproducts (
    genericsoftwareoutageid INT NOT NULL REFERENCES genericsoftwareoutages (genericsoftwareoutageid) ON DELETE CASCADE,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE CASCADE,
    PRIMARY KEY (genericsoftwareoutageid, genericsoftwareproductid)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareoutageproducts ON genericsoftwareoutageproducts (genericsoftwareproductid);

CREATE TABLE IF NOT EXISTS genericsoftwareoutageclients (
    genericsoftwareoutageid INT NOT NULL REFERENCES genericsoftwareoutages (genericsoftwareoutageid) ON DELETE CASCADE,
    genericcustomerid INT NOT NULL,
    PRIMARY KEY (genericsoftwareoutageid, genericcustomerid)
);

CREATE TABLE IF NOT EXISTS genericsoftwareoutagetickets (
    genericsoftwareoutageid INT NOT NULL REFERENCES genericsoftwareoutages (genericsoftwareoutageid) ON DELETE CASCADE,
    genericsoftwareticketid INT NOT NULL REFERENCES genericsoftwaretickets (genericsoftwareticketid) ON DELETE CASCADE,
    PRIMARY KEY (genericsoftwareoutageid, genericsoftwareticketid)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareoutagetickets ON genericsoftwareoutagetickets (genericsoftwareticketid);

CREATE TABLE IF NOT EXISTS genericsoftwareoutageupdates (
    genericsoftwareoutageupdateid SERIAL PRIMARY KEY,
    genericsoftwareoutageid INT NOT NULL REFERENCES genericsoftwareoutages (genericsoftwareoutageid) ON DELETE CASCADE,
    stage     TEXT NOT NULL,
    body      TEXT,
    createdby TEXT,
    createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareoutageupdates ON genericsoftwareoutageupdates (genericsoftwareoutageid);

-- ---------------------------------------------------------------------------
-- 2. Hosting: helpers
-- ---------------------------------------------------------------------------
-- The next renewal. p_day keeps "the 31st" as the last day of every month.
CREATE OR REPLACE FUNCTION fngenericsoftware_nextrenewal(p_date DATE, p_per TEXT, p_day INT)
RETURNS DATE LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN m.n IS NULL OR p_date IS NULL THEN NULL
                ELSE f.first + LEAST(COALESCE(p_day, EXTRACT(DAY FROM p_date)::int), EXTRACT(DAY FROM (f.first + INTERVAL '1 month - 1 day'))::int) - 1 END
    FROM (SELECT CASE p_per WHEN 'Monthly' THEN 1 WHEN 'Quarterly' THEN 3 WHEN 'Yearly' THEN 12 WHEN 'TwoYears' THEN 24 END AS n) m,
         LATERAL (SELECT (date_trunc('month', p_date) + make_interval(months => m.n))::date AS first) f;
$$;

-- What a price is per month. NULL when it is not a regular price.
CREATE OR REPLACE FUNCTION fngenericsoftware_permonth(p_price NUMERIC, p_per TEXT)
RETURNS NUMERIC LANGUAGE sql IMMUTABLE AS $$
    SELECT round(p_price / CASE p_per WHEN 'Monthly' THEN 1 WHEN 'Quarterly' THEN 3 WHEN 'Yearly' THEN 12 WHEN 'TwoYears' THEN 24 END, 2);
$$;

-- An expense that still counts: approved, not deleted, not reversed.
CREATE OR REPLACE FUNCTION fngenericsoftware_expensestands(p_farmid TEXT, p_id INT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.genericexpenseid = p_id AND e.farmid = p_farmid AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE AND e.reversedat IS NULL);
$$;

-- The renewal date that counts. When the last payment was reversed, the date before it is due again,
-- unless somebody has set the date by hand since.
CREATE OR REPLACE FUNCTION fngenericsoftware_renewal(h genericsoftwarehosting)
RETURNS DATE LANGUAGE plpgsql STABLE AS $$
DECLARE v DATE := h.renewaldate; r RECORD;
BEGIN
    FOR r IN SELECT p.renewalbefore, p.renewalafter, p.genericexpenseid FROM genericsoftwarehostingpayments p
             WHERE p.genericsoftwarehostingid = h.genericsoftwarehostingid AND p.createdat > h.renewalsetat AND p.renewalafter IS DISTINCT FROM p.renewalbefore
             ORDER BY p.genericsoftwarehostingpaymentid DESC
    LOOP
        EXIT WHEN r.renewalafter IS DISTINCT FROM v OR fngenericsoftware_expensestands(h.farmid, r.genericexpenseid);
        v := r.renewalbefore;
    END LOOP;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_hostingjson(h genericsoftwarehosting)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'hostingId', h.genericsoftwarehostingid, 'name', h.hostingname, 'kind', h.kind, 'provider', h.provider, 'plan', h.planname,
        'productId', h.genericsoftwareproductid, 'productName', fngenericsoftware_productname(h.farmid, h.genericsoftwareproductid),
        'customerId', h.genericcustomerid, 'customerName', fngenericsoftware_clientname(h.farmid, h.genericcustomerid),
        'price', h.price, 'currency', h.currencycode, 'per', h.per, 'perMonth', fngenericsoftware_permonth(h.price, h.per),
        'renewalDate', x.renewal, 'daysLeft', x.renewal - x.today, 'renewsItself', h.renewsitself, 'endedOn', h.endedon,
        'state', CASE WHEN h.endedon IS NOT NULL THEN 'Ended' WHEN x.renewal IS NULL THEN 'None' WHEN x.renewal < x.today THEN 'Late' WHEN x.renewal <= x.today + x.warn THEN 'Soon' ELSE 'OK' END,
        'staffId', h.genericstaffid, 'staffName', fngenericsoftware_staffname(h.farmid, h.genericstaffid), 'webUrl', h.weburl, 'loginPlace', h.loginplace, 'notes', h.notes,
        'backupEvery', h.backupevery, 'backupCheckDays', h.backupcheckdays, 'lastCheck', b.checkedon, 'lastCheckWorked', b.worked, 'lastCheckBy', fngenericsoftware_staffname(h.farmid, b.genericstaffid),
        'backupState', CASE WHEN h.backupevery IS NULL OR h.endedon IS NOT NULL THEN 'None' WHEN b.checkedon IS NULL THEN 'Never' WHEN NOT b.worked THEN 'Failed' WHEN b.checkedon + h.backupcheckdays < x.today THEN 'Late' ELSE 'OK' END,
        'shares', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', s.genericsoftwareproductid, 'customerId', s.genericcustomerid,
                        'name', COALESCE(fngenericsoftware_productname(h.farmid, s.genericsoftwareproductid), fngenericsoftware_clientname(h.farmid, s.genericcustomerid)), 'percent', s.percent) ORDER BY s.genericsoftwarehostingshareid), '[]'::jsonb)
                   FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = h.genericsoftwarehostingid))
    FROM (SELECT fngenericsoftware_renewal(h) AS renewal, fncompany_businessdate(h.farmid) AS today, (fngenericsoftware_settings(h.farmid)).warndays AS warn) x
    LEFT JOIN LATERAL (SELECT c.* FROM genericsoftwarebackupchecks c WHERE c.genericsoftwarehostingid = h.genericsoftwarehostingid ORDER BY c.checkedon DESC, c.genericsoftwarebackupcheckid DESC LIMIT 1) b ON TRUE;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_lockhosting(p_farmid TEXT, p_id INT)
RETURNS genericsoftwarehosting LANGUAGE plpgsql AS $$
DECLARE h genericsoftwarehosting;
BEGIN
    SELECT * INTO h FROM genericsoftwarehosting x WHERE x.genericsoftwarehostingid = p_id AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That service was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN h;
END;
$$;

-- What was paid between two days, split over products and over clients. Each side adds up to the
-- whole amount: what nobody was given a share of has no product and no client.
CREATE OR REPLACE FUNCTION fngenericsoftware_hostingcosts(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE (side TEXT, hostingid INT, whoid INT, amount NUMERIC) LANGUAGE sql STABLE AS $$
    WITH paid AS (
        SELECT p.genericsoftwarehostingid AS id, sum(e.amount) AS total FROM genericsoftwarehostingpayments p JOIN genericexpenses e ON e.genericexpenseid = p.genericexpenseid AND e.farmid = p.farmid
        WHERE p.farmid = p_farmid AND e.expensedate::date BETWEEN p_from AND p_to AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE AND e.reversedat IS NULL GROUP BY 1
    ), parts AS (
        SELECT 'Product'::text AS side, paid.id, s.genericsoftwareproductid AS who, round(paid.total * s.percent / 100, 2) AS part FROM paid JOIN genericsoftwarehostingshares s ON s.genericsoftwarehostingid = paid.id AND s.genericsoftwareproductid IS NOT NULL
        UNION ALL
        SELECT 'Client', paid.id, s.genericcustomerid, round(paid.total * s.percent / 100, 2) FROM paid JOIN genericsoftwarehostingshares s ON s.genericsoftwarehostingid = paid.id AND s.genericcustomerid IS NOT NULL
        UNION ALL
        SELECT 'Product', paid.id, h.genericsoftwareproductid, paid.total FROM paid JOIN genericsoftwarehosting h ON h.genericsoftwarehostingid = paid.id
         WHERE h.genericsoftwareproductid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = paid.id AND s.genericsoftwareproductid IS NOT NULL)
        UNION ALL
        SELECT 'Client', paid.id, h.genericcustomerid, paid.total FROM paid JOIN genericsoftwarehosting h ON h.genericsoftwarehostingid = paid.id
         WHERE h.genericcustomerid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = paid.id AND s.genericcustomerid IS NOT NULL)
    )
    SELECT x.side, x.id, x.who, x.part FROM parts x
    UNION ALL
    SELECT k.side, paid.id, NULL, paid.total - COALESCE((SELECT sum(x.part) FROM parts x WHERE x.id = paid.id AND x.side = k.side), 0)
    FROM paid CROSS JOIN (VALUES ('Product'), ('Client')) k(side)
    WHERE paid.total <> COALESCE((SELECT sum(x.part) FROM parts x WHERE x.id = paid.id AND x.side = k.side), 0);
$$;

-- ---------------------------------------------------------------------------
-- 3. Hosting: what the pages call
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_list(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(q.j ORDER BY (q.j->>'endedOn') IS NOT NULL, (q.j->>'renewalDate') NULLS LAST, lower(q.j->>'name')), '[]'::jsonb)
    FROM (SELECT fngenericsoftware_hostingjson(h) AS j FROM genericsoftwarehosting h WHERE h.farmid = p_farmid) q;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_hostingjson(h) || jsonb_build_object(
        'nextRenewal', fngenericsoftware_nextrenewal(fngenericsoftware_renewal(h), h.per, h.renewalday),
        'payments', (SELECT COALESCE(jsonb_agg(jsonb_build_object('expenseId', e.genericexpenseid, 'amount', e.amount, 'date', e.expensedate::date, 'method', e.paymentmethod, 'stands', fngenericsoftware_expensestands(p_farmid, e.genericexpenseid),
                        'renewalAfter', p.renewalafter, 'by', p.createdby) ORDER BY e.expensedate DESC, e.genericexpenseid DESC), '[]'::jsonb)
                     FROM genericsoftwarehostingpayments p JOIN genericexpenses e ON e.genericexpenseid = p.genericexpenseid AND e.farmid = p.farmid WHERE p.genericsoftwarehostingid = h.genericsoftwarehostingid),
        'checks', (SELECT COALESCE(jsonb_agg(jsonb_build_object('checkId', c.genericsoftwarebackupcheckid, 'date', c.checkedon, 'worked', c.worked, 'note', c.note, 'staffName', fngenericsoftware_staffname(p_farmid, c.genericstaffid)) ORDER BY c.checkedon DESC, c.genericsoftwarebackupcheckid DESC), '[]'::jsonb)
                   FROM genericsoftwarebackupchecks c WHERE c.genericsoftwarehostingid = h.genericsoftwarehostingid),
        'history', fngenericsoftware_worklogjson(p_farmid, 'Hosting', h.genericsoftwarehostingid))
    FROM genericsoftwarehosting h WHERE h.farmid = p_farmid AND h.genericsoftwarehostingid = p_id;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id     INT := p_id;
    h        genericsoftwarehosting;
    v_name   TEXT := fngenericsoftware_txt(p_data, 'name');
    v_kind   TEXT := fngenericsoftware_txt(p_data, 'kind');
    v_per    TEXT := COALESCE(fngenericsoftware_txt(p_data, 'per'), 'Monthly');
    v_price  NUMERIC := round((NULLIF(p_data->>'price', ''))::numeric, 2);
    v_renew  DATE := (fngenericsoftware_txt(p_data, 'renewalDate'))::date;
    v_code   TEXT := upper(fngenericsoftware_txt(p_data, 'currency'));
    v_backup TEXT := fngenericsoftware_txt(p_data, 'backupEvery');
    v_days   INT := COALESCE((NULLIF(p_data->>'backupCheckDays', ''))::int, 30);
    v_product INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_client INT := fngenericsoftware_need(p_farmid, 'client', (p_data->>'customerId')::int);
    v_staff  INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_shares JSONB := CASE WHEN jsonb_typeof(p_data->'shares') = 'array' THEN p_data->'shares' ELSE '[]'::jsonb END;
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'Give it a name, for example the domain or the server.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(v_kind, '') NOT IN ('Server', 'Database', 'Domain', 'Certificate', 'Email', 'Sms', 'Storage', 'AppStore', 'Tool') THEN RAISE EXCEPTION 'Choose what it is.' USING ERRCODE = 'P0001'; END IF;
    IF v_per NOT IN ('Monthly', 'Quarterly', 'Yearly', 'TwoYears', 'OneTime', 'Usage') THEN RAISE EXCEPTION 'Choose how often it is paid.' USING ERRCODE = 'P0001'; END IF;
    IF v_price < 0 THEN RAISE EXCEPTION 'The price cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_code IS NOT NULL AND v_code !~ '^[A-Z]{3}$' THEN RAISE EXCEPTION 'A currency is three letters, like USD.' USING ERRCODE = 'P0001'; END IF;
    IF v_backup IS NOT NULL AND v_backup NOT IN ('Hourly', 'Daily', 'Weekly', 'Monthly') THEN RAISE EXCEPTION 'Choose how often it is backed up.' USING ERRCODE = 'P0001'; END IF;
    IF v_days NOT BETWEEN 1 AND 365 THEN RAISE EXCEPTION 'Check the backup every 1 to 365 days.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_shares) x WHERE num_nonnulls((x->>'productId')::int, (x->>'customerId')::int) <> 1 OR COALESCE((NULLIF(x->>'percent', ''))::numeric, 0) NOT BETWEEN 0.001 AND 100) THEN
        RAISE EXCEPTION 'Each share needs a product or a client, and a percentage above 0.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericsoftware_need(p_farmid, 'product', (x->>'productId')::int), fngenericsoftware_need(p_farmid, 'client', (x->>'customerId')::int) FROM jsonb_array_elements(v_shares) x;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_shares) x GROUP BY x->>'productId', x->>'customerId' HAVING count(*) > 1) THEN RAISE EXCEPTION 'The same name is in the shares twice.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_shares) x GROUP BY (x->>'productId') IS NULL HAVING sum((x->>'percent')::numeric) > 100) THEN RAISE EXCEPTION 'The shares are more than 100 percent.' USING ERRCODE = 'P0001'; END IF;

    IF v_id IS NULL THEN
        INSERT INTO genericsoftwarehosting (farmid, hostingname, kind, renewaldate, renewalday, createdby) VALUES (p_farmid, v_name, v_kind, v_renew, EXTRACT(DAY FROM v_renew)::int, p_by) RETURNING genericsoftwarehostingid INTO v_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', v_id, 'Added', NULL, p_by);
    ELSE
        h := fngenericsoftware_lockhosting(p_farmid, p_id);
        IF fngenericsoftware_renewal(h) IS DISTINCT FROM v_renew THEN
            UPDATE genericsoftwarehosting SET renewaldate = v_renew, renewalday = EXTRACT(DAY FROM v_renew)::int, renewalsetat = clock_timestamp() WHERE genericsoftwarehostingid = v_id;
            PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', v_id, 'Renewal date changed', COALESCE(to_char(v_renew, 'FMDD Mon YYYY'), 'no date'), p_by);
        END IF;
        IF h.price IS DISTINCT FROM v_price OR h.per <> v_per OR h.currencycode IS DISTINCT FROM v_code THEN
            PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', v_id, 'Price changed', COALESCE(fngenericsoftware_moneytext(h.price), 'none') || ' to ' || CASE WHEN v_price IS NULL THEN 'none' ELSE fngenericsoftware_moneytext(v_price) END, p_by);
        END IF;
        IF h.genericstaffid IS DISTINCT FROM v_staff THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', v_id, 'Given to', COALESCE(fngenericsoftware_staffname(p_farmid, v_staff), 'nobody'), p_by); END IF;
    END IF;
    UPDATE genericsoftwarehosting SET hostingname = v_name, kind = v_kind, provider = fngenericsoftware_txt(p_data, 'provider'), planname = fngenericsoftware_txt(p_data, 'plan'), genericsoftwareproductid = v_product, genericcustomerid = v_client,
        price = v_price, currencycode = v_code, per = v_per, renewsitself = COALESCE((p_data->>'renewsItself')::boolean, FALSE), genericstaffid = v_staff, weburl = fngenericsoftware_url(p_data->>'webUrl'),
        loginplace = fngenericsoftware_txt(p_data, 'loginPlace'), backupevery = v_backup, backupcheckdays = v_days, notes = fngenericsoftware_txt(p_data, 'notes'), updatedat = now() WHERE genericsoftwarehostingid = v_id;
    DELETE FROM genericsoftwarehostingshares WHERE genericsoftwarehostingid = v_id;
    INSERT INTO genericsoftwarehostingshares (farmid, genericsoftwarehostingid, genericsoftwareproductid, genericcustomerid, percent)
    SELECT p_farmid, v_id, (x->>'productId')::int, (x->>'customerId')::int, (x->>'percent')::numeric FROM jsonb_array_elements(v_shares) WITH ORDINALITY y(x, n) ORDER BY n;
    RETURN v_id;
END;
$$;

-- end: we do not use it any more. resume: we use it again.
CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_act(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE h genericsoftwarehosting := fngenericsoftware_lockhosting(p_farmid, p_id); v_date DATE := COALESCE((fngenericsoftware_txt(p_data, 'date'))::date, fncompany_businessdate(p_farmid));
BEGIN
    IF p_action = 'end' THEN
        IF h.endedon IS NOT NULL THEN RAISE EXCEPTION 'This service has already ended.' USING ERRCODE = 'P0001'; END IF;
        IF v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarehosting SET endedon = v_date, updatedat = now() WHERE genericsoftwarehostingid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', p_id, 'Ended', fngenericsoftware_txt(p_data, 'note'), p_by);
    ELSIF p_action = 'resume' THEN
        IF h.endedon IS NULL THEN RAISE EXCEPTION 'This service has not ended.' USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwarehosting SET endedon = NULL, updatedat = now() WHERE genericsoftwarehostingid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', p_id, 'In use again', NULL, p_by);
    ELSE RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_lockhosting(p_farmid, p_id);
    IF EXISTS (SELECT 1 FROM genericsoftwarehostingpayments WHERE genericsoftwarehostingid = p_id) THEN RAISE EXCEPTION 'It has payments, so it is kept. Mark it as ended instead.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwarehosting WHERE genericsoftwarehostingid = p_id;
    DELETE FROM genericsoftwareitemhistory WHERE farmid = p_farmid AND recordkind = 'Hosting' AND recordid = p_id;
END;
$$;

-- One payment = one normal, approved Generic expense, and the renewal date moves on.
CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_pay(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    h         genericsoftwarehosting := fngenericsoftware_lockhosting(p_farmid, p_id);
    v_renewal DATE := fngenericsoftware_renewal(h);
    v_amount  NUMERIC := round((NULLIF(p_data->>'amount', ''))::numeric, 2);
    v_cash    INT := (p_data->>'cashAccountId')::int;
    v_date    DATE := COALESCE((NULLIF(p_data->>'date', ''))::date, fncompany_businessdate(p_farmid));
    v_next    DATE := CASE WHEN p_data ? 'nextRenewal' THEN (fngenericsoftware_txt(p_data, 'nextRenewal'))::date ELSE COALESCE(fngenericsoftware_nextrenewal(v_renewal, h.per, h.renewalday), v_renewal) END;
    v_key     TEXT := fngenericsoftware_txt(p_data, 'key');
    v_expense INT;
BEGIN
    IF v_key IS NULL THEN RAISE EXCEPTION 'The payment could not be recognised. Open the form again.' USING ERRCODE = 'P0001'; END IF;
    -- The same press sent twice: the first one already did it.
    SELECT p.genericexpenseid INTO v_expense FROM genericsoftwarehostingpayments p WHERE p.farmid = p_farmid AND p.paykey = v_key AND p.genericsoftwarehostingid = p_id;
    IF v_expense IS NOT NULL THEN RETURN v_expense; END IF;
    IF p_data ? 'forRenewal' AND (fngenericsoftware_txt(p_data, 'forRenewal'))::date IS DISTINCT FROM v_renewal THEN RAISE EXCEPTION 'Somebody has just paid this or changed its date. Open it again to see it.' USING ERRCODE = 'P0001'; END IF;
    IF h.endedon IS NOT NULL AND v_date > h.endedon THEN RAISE EXCEPTION 'This service ended on %.', to_char(h.endedon, 'FMDD Mon YYYY') USING ERRCODE = 'P0001'; END IF;
    IF v_amount IS NULL OR v_amount <= 0 THEN RAISE EXCEPTION 'Enter an amount above zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_next < v_renewal THEN RAISE EXCEPTION 'The next renewal cannot be before the one you are paying.' USING ERRCODE = 'P0001'; END IF;
    IF v_cash IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts a WHERE a.genericcashaccountid = v_cash AND a.farmid = p_farmid) THEN RAISE EXCEPTION 'Choose which cash account it is paid from.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-hosting:' || p_farmid));
    -- The category the "Hosting & cloud cost" report already knows. p_genericproductioncycleid is named so that exactly one version of the function fits.
    v_expense := spgenericexpense_insert(p_farmid => p_farmid, p_expensedate => v_date::timestamp, p_genericexpensecategoryid => spgenericexpensecategory_ensurenamed(p_farmid, 'Hosting / Cloud Infrastructure', 'Servers, domains, certificates and other running costs'),
        p_description => h.hostingname || COALESCE(' (' || h.planname || ')', ''), p_amount => v_amount, p_paidto => h.provider, p_paymentmethod => COALESCE(fngenericsoftware_txt(p_data, 'method'), 'Cash'), p_genericcashaccountid => v_cash,
        p_notes => fngenericsoftware_txt(p_data, 'reference'), p_createdby => p_by, p_amountpaid => v_amount, p_genericproductioncycleid => NULL);
    PERFORM spgenericexpense_approve(v_expense, p_farmid, p_by);
    -- Settle a date that a reversed payment had left behind before writing the new step.
    INSERT INTO genericsoftwarehostingpayments (farmid, genericsoftwarehostingid, genericexpenseid, paykey, renewalbefore, renewalafter, createdby) VALUES (p_farmid, p_id, v_expense, v_key, v_renewal, v_next, p_by);
    UPDATE genericsoftwarehosting SET renewaldate = v_next, updatedat = now(),
        renewalday = CASE WHEN v_next = fngenericsoftware_nextrenewal(v_renewal, h.per, h.renewalday) THEN h.renewalday ELSE EXTRACT(DAY FROM v_next)::int END WHERE genericsoftwarehostingid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', p_id, 'Paid', fngenericsoftware_moneytext(v_amount) || COALESCE(', next renewal ' || to_char(v_next, 'FMDD Mon YYYY'), ''), p_by);
    RETURN v_expense;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_check(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    h       genericsoftwarehosting := fngenericsoftware_lockhosting(p_farmid, p_id);
    v_staff INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_date  DATE := COALESCE((fngenericsoftware_txt(p_data, 'date'))::date, fncompany_businessdate(p_farmid));
    v_ok    BOOLEAN := (p_data->>'worked')::boolean;
    v_id    INT;
BEGIN
    IF h.backupevery IS NULL THEN RAISE EXCEPTION 'First write how often this is backed up.' USING ERRCODE = 'P0001'; END IF;
    IF v_ok IS NULL THEN RAISE EXCEPTION 'Say if the backup worked.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF NOT v_ok AND fngenericsoftware_txt(p_data, 'note') IS NULL THEN RAISE EXCEPTION 'Write what was wrong.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwarebackupchecks (farmid, genericsoftwarehostingid, checkedon, genericstaffid, worked, note, createdby) VALUES (p_farmid, p_id, v_date, v_staff, v_ok, fngenericsoftware_txt(p_data, 'note'), p_by) RETURNING genericsoftwarebackupcheckid INTO v_id;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 4. Outages
-- ---------------------------------------------------------------------------
-- Which clients an outage touches.
CREATE OR REPLACE FUNCTION fngenericsoftware_outageclients(o genericsoftwareoutages)
RETURNS SETOF INT LANGUAGE sql STABLE AS $$
    SELECT c.genericcustomerid FROM genericcustomers c WHERE c.farmid = o.farmid AND COALESCE(c.isdeleted, FALSE) = FALSE AND c.genericcustomerid IN (
        SELECT x.genericcustomerid FROM genericsoftwareoutageclients x WHERE x.genericsoftwareoutageid = o.genericsoftwareoutageid AND NOT o.allclients
        UNION SELECT q.genericcustomerid FROM genericsoftwareoutageproducts p JOIN genericsoftwareclientproducts q ON q.genericsoftwareproductid = p.genericsoftwareproductid AND q.farmid = o.farmid AND q.status <> 'Stopped'
              WHERE p.genericsoftwareoutageid = o.genericsoftwareoutageid AND o.allclients
        UNION SELECT h.genericcustomerid FROM genericsoftwarehosting h WHERE h.genericsoftwarehostingid = o.genericsoftwarehostingid AND o.allclients);
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_outagejson(o genericsoftwareoutages)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('outageId', o.genericsoftwareoutageid, 'number', o.outagenumber, 'title', o.title, 'seriousness', o.seriousness, 'stage', o.stage, 'startedAt', o.startedat, 'endedAt', o.endedat,
        'startDate', to_char(o.startedat AT TIME ZONE z.tz, 'YYYY-MM-DD'), 'startTime', to_char(o.startedat AT TIME ZONE z.tz, 'HH24:MI'), 'endDate', to_char(o.endedat AT TIME ZONE z.tz, 'YYYY-MM-DD'), 'endTime', to_char(o.endedat AT TIME ZONE z.tz, 'HH24:MI'),
        'minutes', floor(EXTRACT(EPOCH FROM GREATEST(COALESCE(o.endedat, now()) - o.startedat, INTERVAL '0')) / 60)::int,
        'hostingId', o.genericsoftwarehostingid, 'hostingName', (SELECT h.hostingname FROM genericsoftwarehosting h WHERE h.genericsoftwarehostingid = o.genericsoftwarehostingid),
        'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname) ORDER BY lower(p.productname)), '[]'::jsonb) FROM genericsoftwareoutageproducts x JOIN genericsoftwareproducts p USING (genericsoftwareproductid) WHERE x.genericsoftwareoutageid = o.genericsoftwareoutageid),
        'allClients', o.allclients, 'clients', (SELECT count(*) FROM fngenericsoftware_outageclients(o)), 'tickets', (SELECT count(*) FROM genericsoftwareoutagetickets t WHERE t.genericsoftwareoutageid = o.genericsoftwareoutageid),
        'cause', o.cause, 'fix', o.fix, 'prevention', o.prevention)
    FROM (SELECT fncompany_timezone(o.farmid) AS tz) z;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_lockoutage(p_farmid TEXT, p_id INT)
RETURNS genericsoftwareoutages LANGUAGE plpgsql AS $$
DECLARE o genericsoftwareoutages;
BEGIN
    SELECT * INTO o FROM genericsoftwareoutages x WHERE x.genericsoftwareoutageid = p_id AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That outage was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    RETURN o;
END;
$$;

-- A day and a clock time of the company, as one moment. NULL when no day is given.
CREATE OR REPLACE FUNCTION fngenericsoftware_moment(p_farmid TEXT, p_data JSONB, p_what TEXT)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE AS $$
DECLARE v_day TEXT := fngenericsoftware_txt(p_data, p_what || 'Date'); v_time TEXT := fngenericsoftware_txt(p_data, p_what || 'Time'); v TIMESTAMPTZ;
BEGIN
    IF v_day IS NULL THEN RETURN NULL; END IF;
    IF v_time IS NULL OR v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the time as hours and minutes, like 14:30.' USING ERRCODE = 'P0001'; END IF;
    v := ((v_day || ' ' || v_time)::timestamp) AT TIME ZONE fncompany_timezone(p_farmid);
    IF v > now() + INTERVAL '1 minute' THEN RAISE EXCEPTION 'The time cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_outage_lookups(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('hostingId', h.genericsoftwarehostingid, 'name', h.hostingname, 'kind', h.kind,
        'productIds', (SELECT COALESCE(jsonb_agg(DISTINCT q.p), '[]'::jsonb) FROM (SELECT h.genericsoftwareproductid AS p UNION SELECT s.genericsoftwareproductid FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = h.genericsoftwarehostingid) q WHERE q.p IS NOT NULL)) ORDER BY lower(h.hostingname)), '[]'::jsonb)
    FROM genericsoftwarehosting h WHERE h.farmid = p_farmid AND h.endedon IS NULL;
$$;

-- Every outage that is not solved, and those that started in the last p_days days.
CREATE OR REPLACE FUNCTION spgenericsoftware_outage_list(p_farmid TEXT, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_outagejson(o) ORDER BY o.stage = 'Solved', o.startedat DESC), '[]'::jsonb) FROM genericsoftwareoutages o
    WHERE o.farmid = p_farmid AND (o.stage <> 'Solved' OR o.endedat > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 365), 1), 3650)));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_outage_get(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_outagejson(o) || jsonb_build_object('createdBy', o.createdby,
        'clientList', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', c.genericcustomerid, 'name', c.customername, 'phone', c.phonenumber) ORDER BY lower(c.customername)), '[]'::jsonb) FROM genericcustomers c WHERE c.genericcustomerid IN (SELECT fngenericsoftware_outageclients(o))),
        'updates', (SELECT COALESCE(jsonb_agg(jsonb_build_object('stage', u.stage, 'body', u.body, 'by', u.createdby, 'at', u.createdat) ORDER BY u.genericsoftwareoutageupdateid DESC), '[]'::jsonb) FROM genericsoftwareoutageupdates u WHERE u.genericsoftwareoutageid = o.genericsoftwareoutageid),
        'ticketList', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(t) ORDER BY t.openedat), '[]'::jsonb) FROM genericsoftwareoutagetickets l JOIN genericsoftwaretickets t USING (genericsoftwareticketid) WHERE l.genericsoftwareoutageid = o.genericsoftwareoutageid),
        -- Tickets that may be about it: open, or opened during it, by a client it touches.
        'maybe', (SELECT COALESCE(jsonb_agg(jsonb_build_object('ticketId', t.genericsoftwareticketid, 'ticketNumber', t.ticketnumber, 'subject', t.subject, 'customerName', fngenericsoftware_clientname(p_farmid, t.genericcustomerid)) ORDER BY t.openedat DESC), '[]'::jsonb)
                  FROM genericsoftwaretickets t WHERE t.farmid = p_farmid AND t.duplicateofid IS NULL AND (t.stage NOT IN ('Solved', 'Closed') OR t.openedat BETWEEN o.startedat - INTERVAL '1 hour' AND COALESCE(o.endedat, now()) + INTERVAL '1 day')
                    AND (t.genericcustomerid IN (SELECT fngenericsoftware_outageclients(o)) OR t.genericsoftwareproductid IN (SELECT x.genericsoftwareproductid FROM genericsoftwareoutageproducts x WHERE x.genericsoftwareoutageid = o.genericsoftwareoutageid))
                    AND NOT EXISTS (SELECT 1 FROM genericsoftwareoutagetickets l WHERE l.genericsoftwareoutageid = o.genericsoftwareoutageid AND l.genericsoftwareticketid = t.genericsoftwareticketid)))
    FROM genericsoftwareoutages o WHERE o.farmid = p_farmid AND o.genericsoftwareoutageid = p_id;
$$;

-- A new outage can already be over: give its end and it is saved as solved.
CREATE OR REPLACE FUNCTION spgenericsoftware_outage_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_id      INT := p_id;
    o         genericsoftwareoutages;
    v_title   TEXT := fngenericsoftware_txt(p_data, 'title');
    v_serious TEXT := fngenericsoftware_txt(p_data, 'seriousness');
    v_start   TIMESTAMPTZ := fngenericsoftware_moment(p_farmid, p_data, 'start');
    v_end     TIMESTAMPTZ := fngenericsoftware_moment(p_farmid, p_data, 'end');
    v_hosting INT := (p_data->>'hostingId')::int;
    v_all     BOOLEAN := COALESCE((p_data->>'allClients')::boolean, TRUE);
    v_products INT[] := ARRAY(SELECT DISTINCT x::int FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'productIds') = 'array' THEN p_data->'productIds' ELSE '[]'::jsonb END) x);
    v_clients INT[] := ARRAY(SELECT DISTINCT x::int FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'customerIds') = 'array' THEN p_data->'customerIds' ELSE '[]'::jsonb END) x);
    v_seq     INT;
BEGIN
    IF v_title IS NULL THEN RAISE EXCEPTION 'Write what is wrong.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(v_serious, '') NOT IN ('Down', 'Partly', 'Slow') THEN RAISE EXCEPTION 'Choose how serious it is.' USING ERRCODE = 'P0001'; END IF;
    IF v_hosting IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericsoftwarehosting h WHERE h.genericsoftwarehostingid = v_hosting AND h.farmid = p_farmid) THEN RAISE EXCEPTION 'That service was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fngenericsoftware_need(p_farmid, 'product', x) FROM unnest(v_products) x;
    PERFORM fngenericsoftware_need(p_farmid, 'client', x) FROM unnest(v_clients) x;
    IF v_hosting IS NULL AND cardinality(v_products) = 0 THEN RAISE EXCEPTION 'Choose the product or the server.' USING ERRCODE = 'P0001'; END IF;
    IF NOT v_all AND cardinality(v_clients) = 0 THEN RAISE EXCEPTION 'Choose the clients, or everybody who uses it.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN
        v_start := COALESCE(v_start, now());
        IF v_end < v_start THEN RAISE EXCEPTION 'The end is before the start.' USING ERRCODE = 'P0001'; END IF;
        PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-outage:' || p_farmid));
        SELECT COALESCE(max(x.outageseq), 0) + 1 INTO v_seq FROM genericsoftwareoutages x WHERE x.farmid = p_farmid;
        INSERT INTO genericsoftwareoutages (farmid, outageseq, outagenumber, title, seriousness, stage, startedat, endedat, createdby) VALUES (p_farmid, v_seq, 'OT-' || lpad(v_seq::text, 4, '0'), v_title, v_serious, CASE WHEN v_end IS NULL THEN 'Looking' ELSE 'Solved' END, v_start, v_end, p_by)
        RETURNING genericsoftwareoutageid INTO v_id;
        INSERT INTO genericsoftwareoutageupdates (genericsoftwareoutageid, stage, body, createdby) VALUES (v_id, CASE WHEN v_end IS NULL THEN 'Looking' ELSE 'Solved' END, fngenericsoftware_txt(p_data, 'body'), p_by);
    ELSE
        o := fngenericsoftware_lockoutage(p_farmid, p_id);
        v_start := COALESCE(v_start, o.startedat);
        v_end := CASE WHEN o.stage = 'Solved' THEN COALESCE(v_end, o.endedat) END;
        IF v_end < v_start THEN RAISE EXCEPTION 'The end is before the start.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    UPDATE genericsoftwareoutages SET title = v_title, seriousness = v_serious, startedat = v_start, endedat = v_end, genericsoftwarehostingid = v_hosting, allclients = v_all,
        cause = fngenericsoftware_txt(p_data, 'cause'), fix = fngenericsoftware_txt(p_data, 'fix'), prevention = fngenericsoftware_txt(p_data, 'prevention'), updatedat = now() WHERE genericsoftwareoutageid = v_id;
    DELETE FROM genericsoftwareoutageproducts WHERE genericsoftwareoutageid = v_id;
    INSERT INTO genericsoftwareoutageproducts SELECT v_id, x FROM unnest(v_products) x;
    DELETE FROM genericsoftwareoutageclients WHERE genericsoftwareoutageid = v_id;
    INSERT INTO genericsoftwareoutageclients SELECT v_id, x FROM unnest(v_clients) x WHERE NOT v_all;
    RETURN v_id;
END;
$$;

-- An update with its stage. Solved writes the end and a private note on every linked open ticket;
-- any other stage on a solved outage opens it again.
CREATE OR REPLACE FUNCTION spgenericsoftware_outage_update(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    o       genericsoftwareoutages := fngenericsoftware_lockoutage(p_farmid, p_id);
    v_stage TEXT := COALESCE(fngenericsoftware_txt(p_data, 'stage'), o.stage);
    v_body  TEXT := fngenericsoftware_txt(p_data, 'body');
    v_end   TIMESTAMPTZ;
BEGIN
    IF v_stage NOT IN ('Looking', 'Found', 'Watching', 'Solved') THEN RAISE EXCEPTION 'Unknown stage.' USING ERRCODE = 'P0001'; END IF;
    IF v_stage = o.stage AND v_body IS NULL THEN RAISE EXCEPTION 'Write what is new.' USING ERRCODE = 'P0001'; END IF;
    IF o.stage = 'Solved' AND v_stage <> 'Solved' AND v_body IS NULL THEN RAISE EXCEPTION 'Say why it is open again.' USING ERRCODE = 'P0001'; END IF;
    v_end := CASE WHEN v_stage <> 'Solved' THEN NULL WHEN o.stage = 'Solved' THEN o.endedat ELSE COALESCE(fngenericsoftware_moment(p_farmid, p_data, 'end'), now()) END;
    IF v_end < o.startedat THEN RAISE EXCEPTION 'The end is before the start.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwareoutages SET stage = v_stage, endedat = v_end, cause = COALESCE(fngenericsoftware_txt(p_data, 'cause'), cause), fix = COALESCE(fngenericsoftware_txt(p_data, 'fix'), fix), prevention = COALESCE(fngenericsoftware_txt(p_data, 'prevention'), prevention), updatedat = now()
     WHERE genericsoftwareoutageid = p_id;
    INSERT INTO genericsoftwareoutageupdates (genericsoftwareoutageid, stage, body, createdby) VALUES (p_id, v_stage, v_body, p_by);
    IF v_stage = 'Solved' AND o.stage <> 'Solved' THEN
        INSERT INTO genericsoftwareticketmessages (farmid, genericsoftwareticketid, kind, body, createdby)
        SELECT p_farmid, t.genericsoftwareticketid, 'Private', 'Outage ' || o.outagenumber || ' is solved: ' || o.title || '. You can tell the client.', p_by
        FROM genericsoftwareoutagetickets l JOIN genericsoftwaretickets t USING (genericsoftwareticketid) WHERE l.genericsoftwareoutageid = p_id AND t.farmid = p_farmid AND t.stage NOT IN ('Solved', 'Closed');
    END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_outage_ticket(p_farmid TEXT, p_id INT, p_ticketid INT, p_linked BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_lockoutage(p_farmid, p_id);
    IF fngenericsoftware_need(p_farmid, 'ticket', p_ticketid) IS NULL THEN RAISE EXCEPTION 'Choose the ticket.' USING ERRCODE = 'P0001'; END IF;
    IF p_linked THEN INSERT INTO genericsoftwareoutagetickets VALUES (p_id, p_ticketid) ON CONFLICT DO NOTHING;
    ELSE DELETE FROM genericsoftwareoutagetickets WHERE genericsoftwareoutageid = p_id AND genericsoftwareticketid = p_ticketid; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_outage_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_lockoutage(p_farmid, p_id);
    DELETE FROM genericsoftwareoutages WHERE genericsoftwareoutageid = p_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Uptime: only "Down" counts, two outages at the same time count once, and time
--    before we knew the product (or still to come) is left out.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_uptime(p_farmid TEXT, p_productid INT, p_from TIMESTAMPTZ, p_to TIMESTAMPTZ)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_from TIMESTAMPTZ; v_to TIMESTAMPTZ := LEAST(p_to, now()); v_all NUMERIC; v_down NUMERIC; v_n INT;
BEGIN
    SELECT GREATEST(p_from, LEAST(p.createdat, (SELECT min(o.startedat) FROM genericsoftwareoutages o JOIN genericsoftwareoutageproducts x USING (genericsoftwareoutageid) WHERE x.genericsoftwareproductid = p_productid)))
      INTO v_from FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = p_productid AND p.farmid = p_farmid;
    IF v_from IS NULL OR v_to <= v_from THEN RETURN jsonb_build_object('percent', NULL, 'downMinutes', 0, 'outages', 0); END IF;
    v_all := EXTRACT(EPOCH FROM v_to - v_from) / 60;
    SELECT COALESCE(sum(EXTRACT(EPOCH FROM upper(r) - lower(r))) / 60, 0) INTO v_down FROM unnest((
        SELECT range_agg(tstzrange(GREATEST(o.startedat, v_from), LEAST(COALESCE(o.endedat, now()), v_to))) FROM genericsoftwareoutages o JOIN genericsoftwareoutageproducts x USING (genericsoftwareoutageid)
        WHERE o.farmid = p_farmid AND x.genericsoftwareproductid = p_productid AND o.seriousness = 'Down' AND o.startedat < v_to AND COALESCE(o.endedat, now()) > v_from)) r;
    SELECT count(*) INTO v_n FROM genericsoftwareoutages o JOIN genericsoftwareoutageproducts x USING (genericsoftwareoutageid) WHERE o.farmid = p_farmid AND x.genericsoftwareproductid = p_productid AND o.startedat < v_to AND COALESCE(o.endedat, now()) >= v_from;
    -- Cut, not rounded: 99.996 must not read 100.
    RETURN jsonb_build_object('percent', trunc(100 * (1 - v_down / v_all), 2), 'downMinutes', ceil(v_down)::int, 'outages', v_n);
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_uptimemonths(p_farmid TEXT, p_productid INT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('month', to_char(m, 'YYYY-MM-DD')) || fngenericsoftware_uptime(p_farmid, p_productid, GREATEST(m, p_from::timestamp) AT TIME ZONE z.tz, LEAST(m + INTERVAL '1 month', (p_to + 1)::timestamp) AT TIME ZONE z.tz) ORDER BY m), '[]'::jsonb)
    FROM (SELECT fncompany_timezone(p_farmid) AS tz) z, generate_series(date_trunc('month', p_from::timestamp), p_to::timestamp, INTERVAL '1 month') m;
$$;

-- On the product, client and ticket pages: outages and running services. No prices here.
CREATE OR REPLACE FUNCTION spgenericsoftware_running(p_farmid TEXT, p_kind TEXT, p_id INT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_today DATE := fncompany_businessdate(p_farmid);
BEGIN
    IF p_id IS NULL OR p_kind NOT IN ('product', 'client', 'ticket') THEN RETURN NULL; END IF;
    PERFORM fngenericsoftware_need(p_farmid, p_kind, p_id);
    RETURN jsonb_build_object(
        'uptime', CASE WHEN p_kind = 'product' THEN fngenericsoftware_uptimemonths(p_farmid, p_id, (date_trunc('month', v_today) - INTERVAL '2 months')::date, v_today) ELSE '[]'::jsonb END,
        'outages', (SELECT COALESCE(jsonb_agg(q.j ORDER BY q.s DESC), '[]'::jsonb) FROM (
            SELECT fngenericsoftware_outagejson(o) AS j, o.startedat AS s FROM genericsoftwareoutages o WHERE o.farmid = p_farmid AND CASE p_kind
                WHEN 'product' THEN EXISTS (SELECT 1 FROM genericsoftwareoutageproducts x WHERE x.genericsoftwareoutageid = o.genericsoftwareoutageid AND x.genericsoftwareproductid = p_id)
                WHEN 'client' THEN o.startedat > now() - INTERVAL '1 year' AND p_id IN (SELECT fngenericsoftware_outageclients(o))
                ELSE EXISTS (SELECT 1 FROM genericsoftwareoutagetickets x WHERE x.genericsoftwareoutageid = o.genericsoftwareoutageid AND x.genericsoftwareticketid = p_id) END
            ORDER BY o.startedat DESC LIMIT 10) q),
        'services', (SELECT COALESCE(jsonb_agg(jsonb_build_object('hostingId', h.genericsoftwarehostingid, 'name', h.hostingname, 'kind', h.kind, 'renewalDate', fngenericsoftware_renewal(h)) ORDER BY lower(h.hostingname)), '[]'::jsonb) FROM genericsoftwarehosting h
                     WHERE h.farmid = p_farmid AND h.endedon IS NULL AND CASE p_kind WHEN 'product' THEN h.genericsoftwareproductid = p_id OR EXISTS (SELECT 1 FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = h.genericsoftwarehostingid AND s.genericsoftwareproductid = p_id)
                         WHEN 'client' THEN h.genericcustomerid = p_id OR EXISTS (SELECT 1 FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = h.genericsoftwarehostingid AND s.genericcustomerid = p_id) ELSE FALSE END));
END;
$$;

-- ---------------------------------------------------------------------------
-- 6. Reports. Days are the company's own days; both ends are included.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_reportsupport(p_farmid TEXT, p_from DATE, p_to DATE, a TIMESTAMPTZ, b TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH t AS (
        SELECT x.*, fngenericsoftware_clock(x.replydueat, x.replywarnat, x.firstreplyat, x.stage, x.waitingsince, x.duplicateofid) AS rc, fngenericsoftware_clock(x.fixdueat, x.fixwarnat, x.solvedat, x.stage, x.waitingsince, x.duplicateofid) AS fc,
               CASE WHEN x.firstreplyat IS NOT NULL THEN fngenericsoftware_workminutes(p_farmid, x.openedat, x.firstreplyat) END AS replym,
               CASE WHEN x.solvedat IS NOT NULL THEN GREATEST(fngenericsoftware_workminutes(p_farmid, x.clockstart, x.solvedat) - x.pausedminutes, 0) END AS fixm
        FROM genericsoftwaretickets x WHERE x.farmid = p_farmid AND x.duplicateofid IS NULL AND x.openedat >= a AND x.openedat < b
    ), g AS (
        SELECT d.dim, d.name, count(*) AS opened, count(*) FILTER (WHERE t.stage IN ('Solved', 'Closed')) AS solved, count(*) FILTER (WHERE t.rc IN ('Late', 'Missed') OR t.fc IN ('Late', 'Missed')) AS late,
               round(avg(t.replym)) AS reply, round(avg(t.fixm)) AS fix, round(avg(t.rating), 1) AS rating, count(t.rating) AS rated, count(*) FILTER (WHERE t.reopencount > 0) AS reopened
        FROM t CROSS JOIN LATERAL (VALUES ('all', NULL), ('product', fngenericsoftware_productname(p_farmid, t.genericsoftwareproductid)), ('type', t.tickettype), ('person', fngenericsoftware_staffname(p_farmid, t.assignedstaffid))) d(dim, name) GROUP BY d.dim, d.name
    ), r AS (SELECT g.dim, g.opened, g.name, jsonb_build_object('name', g.name, 'opened', g.opened, 'solved', g.solved, 'late', g.late, 'replyMinutes', g.reply, 'fixMinutes', g.fix, 'rating', g.rating, 'rated', g.rated, 'reopened', g.reopened) AS j FROM g)
    SELECT jsonb_build_object('all', (SELECT r.j FROM r WHERE r.dim = 'all'),
        'byProduct', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.opened DESC, r.name), '[]'::jsonb) FROM r WHERE r.dim = 'product'), 'byType', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.opened DESC, r.name), '[]'::jsonb) FROM r WHERE r.dim = 'type'),
        'byPerson', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.opened DESC, r.name), '[]'::jsonb) FROM r WHERE r.dim = 'person'),
        'lateTickets', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(x) ORDER BY x.openedat), '[]'::jsonb) FROM genericsoftwaretickets x JOIN t USING (genericsoftwareticketid) WHERE t.rc IN ('Late', 'Missed') OR t.fc IN ('Late', 'Missed')),
        'reopenedTickets', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(x) ORDER BY x.openedat), '[]'::jsonb) FROM genericsoftwaretickets x JOIN t USING (genericsoftwareticketid) WHERE t.reopencount > 0));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reportcustomers(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH d AS (SELECT fncompany_businessdate(p_farmid) AS today),
    c AS (SELECT q.j, COALESCE((q.j->>'clientSince')::date, d.today) AS since, v.lefton, v.reason FROM d, (SELECT x.genericcustomerid AS id, fngenericsoftware_clientjson(x) AS j FROM genericcustomers x WHERE x.farmid = p_farmid AND COALESCE(x.isdeleted, FALSE) = FALSE AND x.defaultcustomertype IS NULL) q
          LEFT JOIN genericsoftwareleavers v ON v.farmid = p_farmid AND v.genericcustomerid = q.id AND v.outcome = 'Left'),
    gone AS (SELECT v.genericcustomerid, fngenericsoftware_clientname(p_farmid, v.genericcustomerid) AS name, v.lefton, v.reason, v.outcome, v.lefton - COALESCE(k.clientsince, g.createdat::date) AS days
             FROM genericsoftwareleavers v JOIN genericcustomers g ON g.genericcustomerid = v.genericcustomerid AND g.farmid = v.farmid LEFT JOIN genericsoftwareclients k ON k.genericcustomerid = v.genericcustomerid AND k.farmid = v.farmid WHERE v.farmid = p_farmid AND v.lefton BETWEEN p_from AND p_to)
    SELECT jsonb_build_object(
        'clients', (SELECT count(*) FROM c WHERE c.lefton IS NULL), 'new', (SELECT count(*) FROM c WHERE c.since BETWEEN p_from AND p_to), 'left', (SELECT count(*) FROM gone),
        'health', (SELECT COALESCE(jsonb_object_agg(q.m, q.n), '{}'::jsonb) FROM (SELECT c.j->'health'->>'mark' AS m, count(*) AS n FROM c WHERE c.lefton IS NULL GROUP BY 1) q),
        'daysNow', (SELECT round(avg(GREATEST(d.today - c.since, 0))) FROM c, d WHERE c.lefton IS NULL), 'daysLeft', (SELECT round(avg(GREATEST(gone.days, 0))) FROM gone),
        'atRisk', (SELECT COALESCE(jsonb_agg(c.j ORDER BY c.j->'health'->>'mark', lower(c.j->>'name')), '[]'::jsonb) FROM c WHERE c.lefton IS NULL AND c.j->'health'->>'mark' <> 'Good'),
        'leavers', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', gone.genericcustomerid, 'name', gone.name, 'leftOn', gone.lefton, 'reason', gone.reason, 'outcome', gone.outcome, 'days', GREATEST(gone.days, 0)) ORDER BY gone.lefton DESC), '[]'::jsonb) FROM gone),
        'agreements', (SELECT COALESCE(jsonb_agg(q.j ORDER BY q.j->>'termEnd'), '[]'::jsonb) FROM (SELECT fngenericsoftware_agreementjson(a) AS j FROM genericsoftwareagreements a WHERE a.farmid = p_farmid AND NOT a.isstaff AND a.stage = 'Signed') q, d WHERE q.j->>'stage' IN ('Active', 'Signed') AND (q.j->>'termEnd')::date BETWEEN d.today AND d.today + 90),
        'licences', (SELECT COALESCE(jsonb_agg(fngenericsoftware_licencejson(l) ORDER BY l.enddate), '[]'::jsonb) FROM genericsoftwarelicences l, d WHERE l.farmid = p_farmid AND NOT l.isblocked AND l.enddate BETWEEN d.today AND d.today + 90));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reportsales(p_farmid TEXT, p_from DATE, p_to DATE, a TIMESTAMPTZ, b TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH l AS (SELECT x.*, x.createdat >= a AND x.createdat < b AS isnew, x.stage = 'Won' AND x.closedon BETWEEN p_from AND p_to AS won, x.stage = 'Lost' AND x.closedon BETWEEN p_from AND p_to AS lost FROM genericsoftwareleads x WHERE x.farmid = p_farmid),
    g AS (SELECT d.dim, d.name, count(*) FILTER (WHERE l.isnew) AS added, count(*) FILTER (WHERE l.won) AS won, count(*) FILTER (WHERE l.lost) AS lost, COALESCE(sum(l.expectedvalue) FILTER (WHERE l.won), 0) AS wonvalue, COALESCE(sum(l.expectedvalue) FILTER (WHERE l.lost), 0) AS lostvalue
          FROM l CROSS JOIN LATERAL (VALUES ('all', NULL), ('source', l.leadsource), ('person', fngenericsoftware_staffname(p_farmid, l.genericstaffid)), ('product', fngenericsoftware_productname(p_farmid, l.genericsoftwareproductid))) d(dim, name) WHERE l.isnew OR l.won OR l.lost GROUP BY d.dim, d.name),
    r AS (SELECT g.*, jsonb_build_object('name', g.name, 'added', g.added, 'won', g.won, 'lost', g.lost, 'wonValue', g.wonvalue, 'lostValue', g.lostvalue) AS j FROM g)
    SELECT jsonb_build_object('all', (SELECT r.j FROM r WHERE r.dim = 'all'),
        'bySource', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.won DESC, r.added DESC, r.name), '[]'::jsonb) FROM r WHERE r.dim = 'source'), 'byPerson', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.won DESC, r.added DESC, r.name), '[]'::jsonb) FROM r WHERE r.dim = 'person'),
        'byProduct', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.won DESC, r.added DESC, r.name), '[]'::jsonb) FROM r WHERE r.dim = 'product'),
        'reasons', (SELECT COALESCE(jsonb_agg(jsonb_build_object('reason', q.lostreason, 'count', q.n, 'value', q.v) ORDER BY q.n DESC, q.lostreason), '[]'::jsonb) FROM (SELECT l.lostreason, count(*) AS n, COALESCE(sum(l.expectedvalue), 0) AS v FROM l WHERE l.lost GROUP BY 1) q),
        'open', (SELECT COALESCE(jsonb_agg(jsonb_build_object('stage', q.stage, 'count', q.n, 'value', q.v)), '[]'::jsonb) FROM (SELECT l.stage, count(*) AS n, COALESCE(sum(l.expectedvalue), 0) AS v FROM l WHERE l.stage NOT IN ('Won', 'Lost') GROUP BY 1) q),
        'daysToWin', (SELECT round(avg(GREATEST(l.closedon - (l.createdat AT TIME ZONE fncompany_timezone(p_farmid))::date, 0))) FROM l WHERE l.won),
        'quotes', (SELECT jsonb_build_object('sent', count(*) FILTER (WHERE q.senton BETWEEN p_from AND p_to), 'accepted', count(*) FILTER (WHERE q.stage = 'Accepted' AND q.acceptedon BETWEEN p_from AND p_to)) FROM genericsoftwarequotes q WHERE q.farmid = p_farmid AND fngenericsoftware_quotelatest(q)));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reportonboarding(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH o AS (SELECT x.*, x.golivedate - x.startdate AS days FROM genericsoftwareonboardings x WHERE x.farmid = p_farmid AND x.stage <> 'Cancelled'), live AS (SELECT * FROM o WHERE o.golivedate BETWEEN p_from AND p_to)
    SELECT jsonb_build_object('live', (SELECT count(*) FROM live), 'days', (SELECT round(avg(live.days), 1) FROM live), 'onTime', (SELECT count(*) FROM live WHERE live.targetdate IS NULL OR live.golivedate <= live.targetdate),
        'running', (SELECT count(*) FROM o WHERE o.stage = 'InProgress'),
        'byProduct', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', q.name, 'live', q.n, 'days', q.d) ORDER BY q.n DESC, q.name), '[]'::jsonb) FROM (SELECT fngenericsoftware_productname(p_farmid, live.genericsoftwareproductid) AS name, count(*) AS n, round(avg(live.days), 1) AS d FROM live GROUP BY 1) q),
        'list', (SELECT COALESCE(jsonb_agg(fngenericsoftware_onboardingjson(x) || jsonb_build_object('days', live.days) ORDER BY live.golivedate DESC), '[]'::jsonb) FROM genericsoftwareonboardings x JOIN live USING (genericsoftwareonboardingid)),
        'blocked', (SELECT COALESCE(jsonb_agg(fngenericsoftware_onboardingjson(x) ORDER BY x.targetdate), '[]'::jsonb) FROM genericsoftwareonboardings x WHERE x.farmid = p_farmid AND x.stage IN ('InProgress', 'Live') AND x.blockedreason IS NOT NULL));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reportdevelopment(p_farmid TEXT, p_from DATE, p_to DATE, a TIMESTAMPTZ, b TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH bug AS (SELECT i.genericsoftwareitemid AS id, COALESCE(i.severity, 'None') AS severity, EXTRACT(DAY FROM now() - i.createdat)::int AS age FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.kind = 'Bug' AND i.stage <> 'Done')
    SELECT jsonb_build_object(
        'done', (SELECT COALESCE(jsonb_object_agg(q.kind, q.n), '{}'::jsonb) FROM (SELECT i.kind, count(*) AS n FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.stage = 'Done' AND i.doneat >= a AND i.doneat < b GROUP BY 1) q),
        'releases', (SELECT count(*) FROM genericsoftwarereleases r WHERE r.farmid = p_farmid AND r.stage = 'Released' AND r.releasedate BETWEEN p_from AND p_to),
        'sprints', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', s.sprintname, 'startDate', s.startdate, 'endDate', s.enddate, 'stage', s.stage,
                        'finished', CASE WHEN s.stage = 'Closed' THEN jsonb_array_length(s.result->'finished') ELSE (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwaresprintid = s.genericsoftwaresprintid AND i.stage = 'Done') END,
                        'unfinished', CASE WHEN s.stage = 'Closed' THEN jsonb_array_length(s.result->'carried') ELSE (SELECT count(*) FROM genericsoftwareitems i WHERE i.genericsoftwaresprintid = s.genericsoftwaresprintid AND i.stage <> 'Done') END) ORDER BY s.startdate DESC), '[]'::jsonb)
                    FROM genericsoftwaresprints s WHERE s.farmid = p_farmid AND s.stage <> 'Planned' AND s.startdate <= p_to AND s.enddate >= p_from),
        'bugs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('severity', q.severity, 'week', q.w, 'month', q.m, 'quarter', q.q, 'older', q.o)), '[]'::jsonb) FROM (SELECT bug.severity, count(*) FILTER (WHERE bug.age <= 7) AS w, count(*) FILTER (WHERE bug.age BETWEEN 8 AND 30) AS m, count(*) FILTER (WHERE bug.age BETWEEN 31 AND 90) AS q, count(*) FILTER (WHERE bug.age > 90) AS o FROM bug GROUP BY 1) q),
        'oldBugs', (SELECT COALESCE(jsonb_agg(q.j ORDER BY q.age DESC), '[]'::jsonb) FROM (SELECT fngenericsoftware_itemjson(i) || jsonb_build_object('age', bug.age) AS j, bug.age FROM bug JOIN genericsoftwareitems i ON i.genericsoftwareitemid = bug.id ORDER BY bug.age DESC LIMIT 20) q),
        'wanted', (SELECT COALESCE(jsonb_agg(q.j ORDER BY q.n DESC), '[]'::jsonb) FROM (SELECT fngenericsoftware_itemjson(i) AS j, v.n FROM genericsoftwareitems i JOIN LATERAL (SELECT count(*) AS n FROM genericsoftwareitemvotes x WHERE x.genericsoftwareitemid = i.genericsoftwareitemid) v ON v.n > 0
                    WHERE i.farmid = p_farmid AND i.kind = 'Feature' AND i.stage <> 'Done' AND i.decision IS DISTINCT FROM 'No' ORDER BY v.n DESC LIMIT 20) q));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reporttime(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH t AS (SELECT x.*, x.isbillable AND x.billedchangeid IS NULL AND x.genericsoftwarechangeid IS NULL AS unbilled FROM genericsoftwaretime x WHERE x.farmid = p_farmid AND x.workdate BETWEEN p_from AND p_to),
    r AS (SELECT d.dim, d.name, sum(t.minutes) AS m, jsonb_build_object('name', d.name, 'minutes', sum(t.minutes), 'billable', COALESCE(sum(t.minutes) FILTER (WHERE t.isbillable), 0), 'unbilled', COALESCE(sum(t.minutes) FILTER (WHERE t.unbilled), 0)) AS j
          FROM t CROSS JOIN LATERAL (VALUES ('all', NULL), ('person', fngenericsoftware_staffname(p_farmid, t.genericstaffid)), ('client', fngenericsoftware_clientname(p_farmid, t.genericcustomerid)), ('product', fngenericsoftware_productname(p_farmid, t.genericsoftwareproductid))) d(dim, name) GROUP BY d.dim, d.name)
    SELECT jsonb_build_object('all', (SELECT r.j FROM r WHERE r.dim = 'all'), 'byPerson', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.m DESC), '[]'::jsonb) FROM r WHERE r.dim = 'person'),
        'byClient', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.m DESC), '[]'::jsonb) FROM r WHERE r.dim = 'client'), 'byProduct', (SELECT COALESCE(jsonb_agg(r.j ORDER BY r.m DESC), '[]'::jsonb) FROM r WHERE r.dim = 'product'));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reportproducts(p_farmid TEXT, p_from DATE, p_to DATE, a TIMESTAMPTZ, b TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('products', COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname, 'stage', p.stage,
        'clients', (SELECT count(*) FROM genericsoftwareclientproducts q JOIN genericcustomers c ON c.genericcustomerid = q.genericcustomerid AND c.farmid = q.farmid WHERE q.genericsoftwareproductid = p.genericsoftwareproductid AND q.status <> 'Stopped' AND COALESCE(c.isdeleted, FALSE) = FALSE),
        'opened', (SELECT count(*) FROM genericsoftwaretickets t WHERE t.genericsoftwareproductid = p.genericsoftwareproductid AND t.duplicateofid IS NULL AND t.openedat >= a AND t.openedat < b),
        'openNow', (SELECT count(*) FROM genericsoftwaretickets t WHERE t.genericsoftwareproductid = p.genericsoftwareproductid AND t.stage NOT IN ('Solved', 'Closed')),
        'minutes', (SELECT COALESCE(sum(t.minutes), 0) FROM genericsoftwaretime t WHERE t.genericsoftwareproductid = p.genericsoftwareproductid AND t.farmid = p_farmid AND t.workdate BETWEEN p_from AND p_to),
        'uptime', fngenericsoftware_uptime(p_farmid, p.genericsoftwareproductid, a, b)->'percent') ORDER BY lower(p.productname)), '[]'::jsonb))
    FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND NOT p.isarchived;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reportuptime(p_farmid TEXT, p_from DATE, p_to DATE, a TIMESTAMPTZ, b TIMESTAMPTZ)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname, 'months', fngenericsoftware_uptimemonths(p_farmid, p.genericsoftwareproductid, p_from, p_to)) || fngenericsoftware_uptime(p_farmid, p.genericsoftwareproductid, a, b) ORDER BY lower(p.productname)), '[]'::jsonb)
                     FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND NOT p.isarchived AND p.stage IN ('Beta', 'Live')),
        'outages', (SELECT COALESCE(jsonb_agg(fngenericsoftware_outagejson(o) ORDER BY o.startedat DESC), '[]'::jsonb) FROM genericsoftwareoutages o WHERE o.farmid = p_farmid AND o.startedat < b AND COALESCE(o.endedat, now()) >= a));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_reporthosting(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH c AS (SELECT * FROM fngenericsoftware_hostingcosts(p_farmid, p_from, p_to))
    SELECT jsonb_build_object('total', (SELECT COALESCE(sum(c.amount), 0) FROM c WHERE c.side = 'Product'),
        'byProduct', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', q.whoid, 'name', fngenericsoftware_productname(p_farmid, q.whoid), 'amount', q.v) ORDER BY q.whoid IS NULL, q.v DESC), '[]'::jsonb) FROM (SELECT c.whoid, sum(c.amount) AS v FROM c WHERE c.side = 'Product' GROUP BY 1) q),
        'byClient', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', q.whoid, 'name', fngenericsoftware_clientname(p_farmid, q.whoid), 'amount', q.v) ORDER BY q.whoid IS NULL, q.v DESC), '[]'::jsonb) FROM (SELECT c.whoid, sum(c.amount) AS v FROM c WHERE c.side = 'Client' GROUP BY 1) q),
        'byService', (SELECT COALESCE(jsonb_agg(jsonb_build_object('hostingId', q.hostingid, 'name', h.hostingname, 'kind', h.kind, 'provider', h.provider, 'amount', q.v) ORDER BY q.v DESC), '[]'::jsonb) FROM (SELECT c.hostingid, sum(c.amount) AS v FROM c WHERE c.side = 'Product' GROUP BY 1) q JOIN genericsoftwarehosting h ON h.genericsoftwarehostingid = q.hostingid));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_report(p_farmid TEXT, p_name TEXT, p_from DATE, p_to DATE)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_tz TEXT := fncompany_timezone(p_farmid); a TIMESTAMPTZ; b TIMESTAMPTZ;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a first and a last day, in that order.' USING ERRCODE = 'P0001'; END IF;
    IF p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose three years or less.' USING ERRCODE = 'P0001'; END IF;
    a := p_from::timestamp AT TIME ZONE v_tz; b := (p_to + 1)::timestamp AT TIME ZONE v_tz;
    RETURN CASE p_name
        WHEN 'support' THEN fngenericsoftware_reportsupport(p_farmid, p_from, p_to, a, b) WHEN 'customers' THEN fngenericsoftware_reportcustomers(p_farmid, p_from, p_to)
        WHEN 'sales' THEN fngenericsoftware_reportsales(p_farmid, p_from, p_to, a, b) WHEN 'onboarding' THEN fngenericsoftware_reportonboarding(p_farmid, p_from, p_to)
        WHEN 'development' THEN fngenericsoftware_reportdevelopment(p_farmid, p_from, p_to, a, b) WHEN 'time' THEN fngenericsoftware_reporttime(p_farmid, p_from, p_to)
        WHEN 'products' THEN fngenericsoftware_reportproducts(p_farmid, p_from, p_to, a, b) WHEN 'uptime' THEN fngenericsoftware_reportuptime(p_farmid, p_from, p_to, a, b)
        WHEN 'hosting' THEN fngenericsoftware_reporthosting(p_farmid, p_from, p_to) END;
END;
$$;

-- ---------------------------------------------------------------------------
-- 7. Overview: three parts, because they follow three permissions
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_overview(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH d AS (SELECT fncompany_businessdate(p_farmid) AS today, (fngenericsoftware_settings(p_farmid)).warndays AS warn),
    c AS (SELECT x.genericcustomerid AS id, x.customername AS name, fngenericsoftware_health(p_farmid, x.genericcustomerid) AS h FROM genericcustomers x WHERE x.farmid = p_farmid AND COALESCE(x.isdeleted, FALSE) = FALSE AND x.defaultcustomertype IS NULL
            AND NOT EXISTS (SELECT 1 FROM genericsoftwareleavers v WHERE v.farmid = p_farmid AND v.genericcustomerid = x.genericcustomerid AND v.outcome = 'Left')),
    active AS (SELECT c.id FROM c WHERE EXISTS (SELECT 1 FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.genericcustomerid = c.id AND q.status <> 'Stopped') OR EXISTS (SELECT 1 FROM genericsubscriptions u WHERE u.farmid = p_farmid AND u.genericcustomerid = c.id AND u.status = 'Active')),
    t AS (SELECT x.* FROM genericsoftwaretickets x WHERE x.farmid = p_farmid AND x.stage NOT IN ('Solved', 'Closed'))
    SELECT jsonb_build_object('today', d.today,
        'activeClients', (SELECT count(*) FROM active), 'openTickets', (SELECT count(*) FROM t), 'onboardings', (SELECT count(*) FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND o.stage = 'InProgress'),
        'lateTickets', (SELECT COALESCE(jsonb_agg(fngenericsoftware_ticketjson(x) ORDER BY x.openedat), '[]'::jsonb) FROM genericsoftwaretickets x WHERE x.genericsoftwareticketid IN (SELECT t.genericsoftwareticketid FROM t) AND fngenericsoftware_islate(x)),
        'atRisk', (SELECT COALESCE(jsonb_agg(jsonb_build_object('customerId', c.id, 'name', c.name, 'reasons', c.h->'reasons', 'note', c.h->'note') ORDER BY lower(c.name)), '[]'::jsonb) FROM c WHERE c.h->>'mark' = 'AtRisk'),
        'blocked', (SELECT COALESCE(jsonb_agg(fngenericsoftware_onboardingjson(o) ORDER BY o.targetdate), '[]'::jsonb) FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND o.stage = 'InProgress' AND (o.blockedreason IS NOT NULL OR o.targetdate < d.today)),
        'outages', (SELECT COALESCE(jsonb_agg(fngenericsoftware_outagejson(o) ORDER BY o.startedat), '[]'::jsonb) FROM genericsoftwareoutages o WHERE o.farmid = p_farmid AND o.stage <> 'Solved'),
        'agreements', (SELECT COALESCE(jsonb_agg(q.j ORDER BY q.j->>'termEnd'), '[]'::jsonb) FROM (SELECT fngenericsoftware_agreementjson(a) AS j FROM genericsoftwareagreements a WHERE a.farmid = p_farmid AND NOT a.isstaff AND a.stage = 'Signed') q WHERE q.j->>'alert' IS NOT NULL),
        'licences', (SELECT COALESCE(jsonb_agg(fngenericsoftware_licencejson(l) ORDER BY l.enddate), '[]'::jsonb) FROM genericsoftwarelicences l WHERE l.farmid = p_farmid AND NOT l.isblocked AND l.enddate BETWEEN d.today - 7 AND d.today + d.warn
                       AND NOT EXISTS (SELECT 1 FROM genericsoftwarelicences n WHERE n.farmid = p_farmid AND n.genericcustomerid = l.genericcustomerid AND n.genericsoftwareproductid = l.genericsoftwareproductid AND n.genericsoftwarelicenceid <> l.genericsoftwarelicenceid AND NOT n.isblocked AND (n.enddate IS NULL OR n.enddate > l.enddate))),
        'followUps', (SELECT COALESCE(jsonb_agg(fngenericsoftware_leadjson(l) ORDER BY l.followupdate, l.genericsoftwareleadid), '[]'::jsonb) FROM genericsoftwareleads l WHERE l.farmid = p_farmid AND l.stage NOT IN ('Won', 'Lost') AND l.followupdate <= d.today),
        'demos', (SELECT COALESCE(jsonb_agg(fngenericsoftware_demojson(m) || jsonb_build_object('leadId', l.genericsoftwareleadid, 'company', l.company) ORDER BY m.demodate, m.demotime NULLS LAST), '[]'::jsonb) FROM genericsoftwaredemos m JOIN genericsoftwareleads l USING (genericsoftwareleadid) WHERE m.farmid = p_farmid AND m.result = 'Planned' AND m.demodate <= d.today AND l.stage NOT IN ('Won', 'Lost')),
        'trainings', (SELECT COALESCE(jsonb_agg(jsonb_build_object('onboardingId', o.genericsoftwareonboardingid, 'customerName', fngenericsoftware_clientname(p_farmid, o.genericcustomerid), 'topic', g.topic, 'staffId', g.trainerstaffid, 'staffName', fngenericsoftware_staffname(p_farmid, g.trainerstaffid)) ORDER BY g.genericsoftwaretrainingid), '[]'::jsonb)
                      FROM genericsoftwaretrainings g JOIN genericsoftwareonboardings o USING (genericsoftwareonboardingid) WHERE o.farmid = p_farmid AND o.stage <> 'Cancelled' AND g.trainingdate = d.today),
        'steps', (SELECT COALESCE(jsonb_agg(jsonb_build_object('onboardingId', o.genericsoftwareonboardingid, 'customerName', fngenericsoftware_clientname(p_farmid, o.genericcustomerid), 'title', s.title, 'dueDate', s.duedate, 'staffId', COALESCE(s.staffid, o.managerstaffid), 'staffName', fngenericsoftware_staffname(p_farmid, COALESCE(s.staffid, o.managerstaffid))) ORDER BY s.duedate, s.sortorder), '[]'::jsonb)
                  FROM genericsoftwareonboardingsteps s JOIN genericsoftwareonboardings o USING (genericsoftwareonboardingid) WHERE o.farmid = p_farmid AND o.stage IN ('InProgress', 'Live') AND s.state = 'Open' AND s.duedate <= d.today),
        'winBack', (SELECT COALESCE(jsonb_agg(fngenericsoftware_leaverjson(v) ORDER BY v.callon), '[]'::jsonb) FROM genericsoftwareleavers v WHERE v.farmid = p_farmid AND v.outcome = 'Left' AND v.callon <= d.today))
    FROM d;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_overview_work(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('openBugs', (SELECT count(*) FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.kind = 'Bug' AND i.stage <> 'Done'), 'criticalBugs', (SELECT count(*) FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.kind = 'Bug' AND i.stage <> 'Done' AND i.severity = 'Critical'),
        'due', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.duedate, i.itemseq), '[]'::jsonb) FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.stage <> 'Done' AND i.duedate <= fncompany_businessdate(p_farmid)));
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_overview_hosting(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(q.j ORDER BY q.j->>'renewalDate' NULLS LAST), '[]'::jsonb) FROM (SELECT fngenericsoftware_hostingjson(h) AS j FROM genericsoftwarehosting h WHERE h.farmid = p_farmid AND h.endedon IS NULL) q
    WHERE q.j->>'state' IN ('Late', 'Soon') OR q.j->>'backupState' IN ('Late', 'Failed', 'Never');
$$;
