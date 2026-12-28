-- 752 (winchester): which customer bought which software, and which software was shown to whom.
--
--   1. A won lead, or an accepted quote, puts the software on the customer with the day they bought it.
--      Taking the win or the acceptance back takes it off again, unless work on it has started.
--   2. A demo names the software that was shown, and can be given to a customer as well as to a lead.
--   3. The software lists who it was shown to; the customer lists what they were shown.
--
-- Changes only our own functions of 735-739, as they stand after 742. If those are ever run again: 742, 751, then this file.

-- 1 --------------------------------------------------------------------------- columns
DO $cols$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'genericsoftwareclientproducts' AND column_name = 'boughton') THEN
        ALTER TABLE genericsoftwareclientproducts ADD COLUMN boughton DATE, ADD COLUMN boughtfrom TEXT;
        -- Leads won before today: once only, so what somebody removes later stays removed.
        INSERT INTO genericsoftwareclientproducts AS q (farmid, genericcustomerid, genericsoftwareproductid, status, boughton, boughtfrom)
        SELECT DISTINCT ON (l.genericcustomerid, l.genericsoftwareproductid) l.farmid, l.genericcustomerid, l.genericsoftwareproductid, 'Trial', l.closedon, 'Lead:' || l.genericsoftwareleadid
        FROM genericsoftwareleads l WHERE l.stage = 'Won' AND l.genericcustomerid IS NOT NULL AND l.genericsoftwareproductid IS NOT NULL
        ORDER BY l.genericcustomerid, l.genericsoftwareproductid, l.closedon
        ON CONFLICT (genericcustomerid, genericsoftwareproductid) DO UPDATE SET boughton = EXCLUDED.boughton, boughtfrom = EXCLUDED.boughtfrom;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'genericsoftwaredemos' AND column_name = 'genericsoftwareproductid') THEN
        ALTER TABLE genericsoftwaredemos ADD COLUMN genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid), ADD COLUMN genericcustomerid INT;
        ALTER TABLE genericsoftwaredemos ALTER COLUMN genericsoftwareleadid DROP NOT NULL;
        ALTER TABLE genericsoftwaredemos ADD CONSTRAINT ck_genericsoftwaredemos_who CHECK (genericsoftwareleadid IS NOT NULL OR genericcustomerid IS NOT NULL);
        UPDATE genericsoftwaredemos d SET genericsoftwareproductid = l.genericsoftwareproductid FROM genericsoftwareleads l WHERE l.genericsoftwareleadid = d.genericsoftwareleadid;
    END IF;
END
$cols$;
CREATE INDEX IF NOT EXISTS ix_genericsoftwaredemos_customer ON genericsoftwaredemos (farmid, genericcustomerid) WHERE genericcustomerid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericsoftwaredemos_product ON genericsoftwaredemos (genericsoftwareproductid);

-- 2 --------------------------------------------------------------------------- bought
-- "Trial" with a day bought means: bought, not in use yet. Going live makes it Active, as before.
CREATE OR REPLACE FUNCTION fngenericsoftware_bought(p_farmid TEXT, p_customerid INT, p_productid INT, p_date DATE, p_from TEXT)
RETURNS VOID LANGUAGE sql AS $$
    INSERT INTO genericsoftwareclientproducts AS q (farmid, genericcustomerid, genericsoftwareproductid, status, boughton, boughtfrom)
    SELECT p_farmid, p_customerid, p_productid, 'Trial', p_date, p_from WHERE p_customerid IS NOT NULL AND p_productid IS NOT NULL
    ON CONFLICT (genericcustomerid, genericsoftwareproductid) DO UPDATE SET
        boughton = CASE WHEN q.status = 'Stopped' THEN EXCLUDED.boughton ELSE COALESCE(q.boughton, EXCLUDED.boughton) END,
        boughtfrom = CASE WHEN q.status = 'Stopped' OR q.boughton IS NULL THEN EXCLUDED.boughtfrom ELSE q.boughtfrom END,
        startedon = CASE WHEN q.status = 'Stopped' THEN NULL ELSE q.startedon END,
        status = CASE WHEN q.status = 'Stopped' THEN 'Trial' ELSE q.status END, updatedat = now();
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_notbought(p_farmid TEXT, p_from TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    DELETE FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.boughtfrom = p_from AND q.status = 'Trial'
        AND q.startedon IS NULL AND q.version IS NULL AND q.appurl IS NULL AND q.usercount IS NULL AND q.notes IS NULL
        AND NOT EXISTS (SELECT 1 FROM genericsoftwareonboardings o WHERE o.farmid = p_farmid AND o.genericcustomerid = q.genericcustomerid AND o.genericsoftwareproductid = q.genericsoftwareproductid);
    UPDATE genericsoftwareclientproducts SET boughton = NULL, boughtfrom = NULL, updatedat = now() WHERE farmid = p_farmid AND boughtfrom = p_from;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_clientproduct_save(p_farmid TEXT, p_customerid INT, p_productid INT, p_data JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_users INT := (p_data->>'users')::int; v_bought DATE := fngenericsoftware_txt(p_data, 'boughtOn')::date;
BEGIN
    PERFORM fngenericsoftware_need(p_farmid, 'client', p_customerid);
    PERFORM fngenericsoftware_need(p_farmid, 'product', p_productid);
    IF v_users < 0 THEN RAISE EXCEPTION 'Users cannot be below zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_bought > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'The day they bought it cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwareclientproducts (farmid, genericcustomerid, genericsoftwareproductid) VALUES (p_farmid, p_customerid, p_productid)
    ON CONFLICT (genericcustomerid, genericsoftwareproductid) DO NOTHING;
    UPDATE genericsoftwareclientproducts SET status = COALESCE(fngenericsoftware_txt(p_data, 'status'), status), version = fngenericsoftware_txt(p_data, 'version'),
        appurl = fngenericsoftware_url(p_data->>'appUrl'), usercount = v_users, startedon = fngenericsoftware_txt(p_data, 'startedOn')::date, notes = fngenericsoftware_txt(p_data, 'notes'),
        boughton = CASE WHEN p_data ? 'boughtOn' THEN v_bought ELSE boughton END, updatedat = now()
    WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwareproductid = p_productid;
END;
$$;

-- 3 --------------------------------------------------------------------------- demos
CREATE OR REPLACE FUNCTION fngenericsoftware_demojson(d genericsoftwaredemos)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('demoId', d.genericsoftwaredemoid, 'date', d.demodate, 'time', d.demotime, 'mode', d.mode, 'place', d.place, 'staffId', d.genericstaffid,
        'staffName', fngenericsoftware_staffname(d.farmid, d.genericstaffid), 'attendees', d.attendees, 'result', d.result, 'resultNote', d.resultnote,
        'productId', d.genericsoftwareproductid, 'productName', fngenericsoftware_productname(d.farmid, d.genericsoftwareproductid), 'leadId', d.genericsoftwareleadid,
        'customerId', COALESCE(d.genericcustomerid, l.genericcustomerid), 'company', COALESCE(fngenericsoftware_clientname(d.farmid, COALESCE(d.genericcustomerid, l.genericcustomerid)), l.company))
    FROM (SELECT 1) one LEFT JOIN genericsoftwareleads l ON l.genericsoftwareleadid = d.genericsoftwareleadid;
$$;

-- The checks and the writing, the same for a lead and for a customer.
CREATE OR REPLACE FUNCTION fngenericsoftware_demowrite(p_farmid TEXT, p_leadid INT, p_customerid INT, p_product INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_demo   INT := (p_data->>'demoId')::int;
    v_date   DATE := (fngenericsoftware_txt(p_data, 'date'))::date;
    v_time   TEXT := left(fngenericsoftware_txt(p_data, 'time'), 5);
    v_mode   TEXT := COALESCE(fngenericsoftware_txt(p_data, 'mode'), 'Online');
    v_result TEXT := COALESCE(fngenericsoftware_txt(p_data, 'result'), 'Planned');
    v_staff  INT := fngenericsoftware_need(p_farmid, 'team member', (p_data->>'staffId')::int);
    v_product INT := COALESCE(fngenericsoftware_need(p_farmid, 'product', (NULLIF(p_data->>'productId', ''))::int), p_product);
BEGIN
    IF v_product IS NULL THEN RAISE EXCEPTION 'Choose the software you are showing.' USING ERRCODE = 'P0001'; END IF;
    IF v_date IS NULL THEN RAISE EXCEPTION 'Choose the day of the demo.' USING ERRCODE = 'P0001'; END IF;
    IF v_time IS NOT NULL AND v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'Write the time like 14:30.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode NOT IN ('Online', 'InPerson') OR v_result NOT IN ('Planned', 'Interested', 'Thinking', 'NotInterested', 'NoShow', 'Cancelled') THEN RAISE EXCEPTION 'Choose one of the listed answers.' USING ERRCODE = 'P0001'; END IF;
    IF v_result IN ('Interested', 'Thinking', 'NotInterested', 'NoShow') AND v_date > fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'This demo has not taken place yet.' USING ERRCODE = 'P0001'; END IF;
    IF v_demo IS NULL THEN
        INSERT INTO genericsoftwaredemos (farmid, genericsoftwareleadid, genericcustomerid, demodate, createdby) VALUES (p_farmid, p_leadid, p_customerid, v_date, p_by) RETURNING genericsoftwaredemoid INTO v_demo;
    END IF;
    UPDATE genericsoftwaredemos SET demodate = v_date, demotime = v_time, mode = v_mode, place = fngenericsoftware_txt(p_data, 'place'), genericstaffid = v_staff, genericsoftwareproductid = v_product,
        attendees = fngenericsoftware_txt(p_data, 'attendees'), result = v_result, resultnote = fngenericsoftware_txt(p_data, 'resultNote') WHERE genericsoftwaredemoid = v_demo;
    RETURN v_demo;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_lead_demo(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    l        genericsoftwareleads := fngenericsoftware_locklead(p_farmid, p_id);
    v_demo   INT := (p_data->>'demoId')::int;
    v_result TEXT := COALESCE(fngenericsoftware_txt(p_data, 'result'), 'Planned');
    v_old    TEXT;
BEGIN
    IF l.stage IN ('Won', 'Lost') THEN RAISE EXCEPTION 'This lead is closed. Open it again to change it.' USING ERRCODE = 'P0001'; END IF;
    IF v_demo IS NOT NULL THEN
        SELECT d.result INTO v_old FROM genericsoftwaredemos d WHERE d.genericsoftwaredemoid = v_demo AND d.genericsoftwareleadid = p_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'That demo was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    v_demo := fngenericsoftware_demowrite(p_farmid, p_id, NULL, l.genericsoftwareproductid, p_data, p_by);
    IF l.stage IN ('New', 'Contacted') AND v_result <> 'Cancelled' THEN UPDATE genericsoftwareleads SET stage = 'Demo', updatedat = now() WHERE genericsoftwareleadid = p_id; END IF;
    IF v_old IS DISTINCT FROM v_result THEN
        PERFORM fngenericsoftware_worklog(p_farmid, 'Lead', p_id, CASE v_result WHEN 'Planned' THEN 'Demo planned' WHEN 'Cancelled' THEN 'Demo cancelled' WHEN 'NoShow' THEN 'Demo: nobody came' WHEN 'NotInterested' THEN 'Demo: not interested' ELSE 'Demo: ' || lower(v_result) END,
            (SELECT concat_ws('. ', fngenericsoftware_productname(p_farmid, d.genericsoftwareproductid), COALESCE(d.resultnote, to_char(d.demodate, 'FMDD Mon YYYY'))) FROM genericsoftwaredemos d WHERE d.genericsoftwaredemoid = v_demo), p_by);
    END IF;
    RETURN v_demo;
END;
$$;

-- A demo for a customer: software they do not have yet. Also finishes a demo of the lead they were.
CREATE OR REPLACE FUNCTION spgenericsoftware_client_demo(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_customer INT := fngenericsoftware_need(p_farmid, 'client', p_id); v_product INT;
BEGIN
    IF v_customer IS NULL THEN RAISE EXCEPTION 'Choose the customer.' USING ERRCODE = 'P0001'; END IF;
    IF p_data->>'demoId' IS NOT NULL THEN
        SELECT d.genericsoftwareproductid INTO v_product FROM genericsoftwaredemos d LEFT JOIN genericsoftwareleads l USING (genericsoftwareleadid)
        WHERE d.genericsoftwaredemoid = (p_data->>'demoId')::int AND d.farmid = p_farmid AND COALESCE(d.genericcustomerid, l.genericcustomerid) = v_customer FOR UPDATE OF d;
        IF NOT FOUND THEN RAISE EXCEPTION 'That demo was not found.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN fngenericsoftware_demowrite(p_farmid, NULL, v_customer, v_product, p_data, p_by);
END;
$$;

-- 4 --------------------------------------------------------------------------- small changes inside longer functions
-- Each piece of text must be there exactly once, or nothing at all is changed.
DO $patch$
DECLARE r RECORD; v_def TEXT; v_oid REGPROCEDURE;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        (1, 'spgenericsoftware_lead_act(text,integer,text,jsonb,text)', 'fngenericsoftware_bought',
            $a$        UPDATE genericsoftwareleads SET stage = 'Won', closedon = v_today,$a$,
            $b$        -- 752: what they bought goes on the customer.
        l.genericsoftwareproductid := COALESCE(fngenericsoftware_need(p_farmid, 'product', (NULLIF(p_data->>'productId', ''))::int), l.genericsoftwareproductid);
        PERFORM fngenericsoftware_bought(p_farmid, v_customer, l.genericsoftwareproductid, v_today, 'Lead:' || p_id);
        UPDATE genericsoftwareleads SET genericsoftwareproductid = l.genericsoftwareproductid, stage = 'Won', closedon = v_today,$b$),
        (2, 'spgenericsoftware_lead_act(text,integer,text,jsonb,text)', 'fngenericsoftware_notbought',
            $a$        DELETE FROM genericsoftwarecommissions WHERE genericsoftwareleadid = p_id;$a$,
            $b$        DELETE FROM genericsoftwarecommissions WHERE genericsoftwareleadid = p_id;
        PERFORM fngenericsoftware_notbought(p_farmid, 'Lead:' || p_id);$b$),
        (3, 'spgenericsoftware_quote_act(text,integer,text,jsonb,text)', 'fngenericsoftware_bought',
            $a$    -- The lead moves on by itself, never back.$a$,
            $b$    -- 752: a customer who accepts has bought it. A lead has bought it when the lead is won.
    IF p_action = 'accept' THEN PERFORM fngenericsoftware_bought(p_farmid, fngenericsoftware_quoteclient(q), q.genericsoftwareproductid, v_date, 'Quote:' || p_id);
    ELSIF p_action = 'unaccept' THEN PERFORM fngenericsoftware_notbought(p_farmid, 'Quote:' || p_id); END IF;
    -- The lead moves on by itself, never back.$b$),
        (4, 'spgenericsoftware_client_get(text,integer)', 'boughton', $a$'startedOn', q.startedon, 'notes', q.notes)$a$, $b$'startedOn', q.startedon, 'boughtOn', q.boughton, 'notes', q.notes)$b$),
        (5, 'spgenericsoftware_product_get(text,integer)', 'boughton', $a$'startedOn', q.startedon) ORDER BY$a$, $b$'startedOn', q.startedon, 'boughtOn', q.boughton) ORDER BY$b$),
        (6, 'spgenericsoftware_product_get(text,integer)', 'genericsoftwaredemos', $a$        'tickets', (SELECT$a$,
            $b$        'demos', (SELECT COALESCE(jsonb_agg(fngenericsoftware_demojson(d) ORDER BY d.demodate DESC, d.demotime DESC NULLS LAST), '[]'::jsonb) FROM genericsoftwaredemos d WHERE d.farmid = p_farmid AND d.genericsoftwareproductid = p.genericsoftwareproductid),
        'tickets', (SELECT$b$),
        (7, 'spgenericsoftware_client_sales(text,integer)', 'genericsoftwaredemos', $a$        'left', (SELECT$a$,
            $b$        'demos', (SELECT COALESCE(jsonb_agg(fngenericsoftware_demojson(d) ORDER BY d.demodate DESC, d.demotime DESC NULLS LAST), '[]'::jsonb) FROM genericsoftwaredemos d LEFT JOIN genericsoftwareleads x USING (genericsoftwareleadid)
                  WHERE d.farmid = p_farmid AND COALESCE(d.genericcustomerid, x.genericcustomerid) = p_id),
        'left', (SELECT$b$),
        (8, 'spgenericsoftware_overview(text)', 'LEFT JOIN genericsoftwareleads l USING', $a$fngenericsoftware_demojson(m) || jsonb_build_object('leadId', l.genericsoftwareleadid, 'company', l.company) ORDER BY$a$, $b$fngenericsoftware_demojson(m) ORDER BY$b$),
        (9, 'spgenericsoftware_overview(text)', 'LEFT JOIN genericsoftwareleads l USING', $a$FROM genericsoftwaredemos m JOIN genericsoftwareleads l USING (genericsoftwareleadid) WHERE m.farmid = p_farmid AND m.result = 'Planned' AND m.demodate <= d.today AND l.stage NOT IN ('Won', 'Lost'))$a$,
            $b$FROM genericsoftwaredemos m LEFT JOIN genericsoftwareleads l USING (genericsoftwareleadid) WHERE m.farmid = p_farmid AND m.result = 'Planned' AND m.demodate <= d.today AND l.stage IS DISTINCT FROM 'Lost')$b$),
        (10, 'spgenericsoftware_product_delete(text,integer)', 'genericsoftwaredemos', $a$ WHERE genericsoftwareproductid = p_id) THEN$a$,
            $b$ WHERE genericsoftwareproductid = p_id)
       OR EXISTS (SELECT 1 FROM genericsoftwareleads WHERE genericsoftwareproductid = p_id) OR EXISTS (SELECT 1 FROM genericsoftwarequotes WHERE genericsoftwareproductid = p_id)
       OR EXISTS (SELECT 1 FROM genericsoftwaredemos WHERE genericsoftwareproductid = p_id) THEN$b$),
        (11, 'spgenericsoftware_product_delete(text,integer)', 'Customers, leads, demos', $a$Customers or tickets use this product$a$, $b$Customers, leads, demos, quotes or tickets use this product$b$)
    ) v(n, fn, done, old, new) ORDER BY n LOOP
        v_oid := ('public.' || r.fn)::regprocedure;
        v_def := replace(pg_get_functiondef(v_oid), E'\r', '');
        CONTINUE WHEN position(r.done IN v_def) > 0;
        IF (length(v_def) - length(replace(v_def, r.old, ''))) / length(r.old) <> 1 THEN RAISE EXCEPTION '752: % is not the expected shape (change %).', r.fn, r.n; END IF;
        EXECUTE replace(v_def, r.old, r.new);
    END LOOP;
END
$patch$;
