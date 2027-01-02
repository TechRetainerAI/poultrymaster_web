-- 756 (winchester): the software company menu was cut from 20 pages to 9. What moved into a page that stays:
--
--   1. The licence is part of the agreement: how many users, devices and branches, and a key made when it is signed.
--   2. "Software is down" is a ticket type, instead of the outage pages.
--   3. Extra paid work is a quote. So an accepted quote only stands in the way of billing the software's own price
--      when it is the quote (or the lead) that software was bought with.
--   4. The health mark no longer reads the old licences: the agreement warns about its end.
--
-- Nothing is deleted. The tables and functions of the pages that went out stay as they were, for when a page comes back.
-- Needs 735 to 754. Run it again after any re-run of those.

-- 1 --------------------------------------------------------------------------- columns, and the new ticket type once
DO $once$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'genericsoftwareagreements' AND column_name = 'licencekey') THEN
        ALTER TABLE genericsoftwareagreements ADD COLUMN maxusers INT, ADD COLUMN maxdevices INT, ADD COLUMN maxbranches INT, ADD COLUMN licencekey TEXT,
            ADD CONSTRAINT ck_genericsoftwareagreements_limits CHECK (COALESCE(maxusers, 1) > 0 AND COALESCE(maxdevices, 1) > 0 AND COALESCE(maxbranches, 1) > 0);
        CREATE UNIQUE INDEX uq_genericsoftwareagreements_licencekey ON genericsoftwareagreements (licencekey) WHERE licencekey IS NOT NULL;
        -- A licence made on its own page before this: its key and limits go on the newest signed agreement for that software.
        UPDATE genericsoftwareagreements a SET licencekey = l.licencekey, maxusers = l.maxusers, maxdevices = l.maxdevices, maxbranches = l.maxbranches
        FROM (SELECT DISTINCT ON (farmid, genericcustomerid, genericsoftwareproductid) * FROM genericsoftwarelicences WHERE NOT isblocked ORDER BY farmid, genericcustomerid, genericsoftwareproductid, istrial, genericsoftwarelicenceid DESC) l
        WHERE a.genericsoftwareagreementid = (SELECT max(x.genericsoftwareagreementid) FROM genericsoftwareagreements x WHERE x.farmid = l.farmid AND x.genericcustomerid = l.genericcustomerid
            AND x.genericsoftwareproductid = l.genericsoftwareproductid AND x.stage = 'Signed' AND x.agreementtype IN ('Service', 'OrderForm'));
        -- Only the first time: a company that takes the word off its list again keeps it off.
        UPDATE genericsoftwaresettings SET tickettypes = tickettypes || '["Software is down"]'::jsonb WHERE NOT tickettypes ? 'Software is down';
    END IF;
END
$once$;

-- 2 --------------------------------------------------------------------------- small functions
/* Which agreements carry a licence: a customer, a software, and a kind that lets them use it. An NDA does not.
   The same rule as carriesLicence() in lib/generic/software-lifecycle.ts. */
CREATE OR REPLACE FUNCTION fngenericsoftware_carrieslicence(p_type TEXT, p_customerid INT, p_productid INT)
RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$ SELECT p_type IN ('Service', 'OrderForm') AND p_customerid IS NOT NULL AND p_productid IS NOT NULL; $$;

/* The accepted quote that already asks for the price of this software, if there is one. A later quote for extra work
   on the same software is another matter. When nobody wrote down how it was bought, every accepted quote for it counts
   that asks for more than custom work. */
CREATE OR REPLACE FUNCTION fngenericsoftware_pricequote(k genericsoftwareclientproducts)
RETURNS INT LANGUAGE sql STABLE AS $$
    SELECT q.genericsoftwarequoteid FROM genericsoftwarequotes q
    WHERE q.farmid = k.farmid AND q.stage = 'Accepted' AND q.genericsoftwareproductid = k.genericsoftwareproductid AND fngenericsoftware_quoteclient(q) = k.genericcustomerid
      AND COALESCE((fngenericsoftware_quotetotals(q.lines, 0)->'OneTime'->>'total')::numeric, 0) > 0
      AND ((k.boughtfrom IS NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements(q.lines) x WHERE x->>'per' = 'OneTime' AND x->>'kind' <> 'CustomWork')) OR k.boughtfrom = 'Quote:' || q.genericsoftwarequoteid OR k.boughtfrom = 'Lead:' || q.genericsoftwareleadid)
    ORDER BY q.genericsoftwarequoteid DESC LIMIT 1;
$$;

-- 3 --------------------------------------------------------------------------- small changes inside longer functions
DO $patch$
DECLARE r RECORD; v_def TEXT; v_oid REGPROCEDURE; v_from INT; v_to INT;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        (1, 'fngenericsoftware_agreementjson(genericsoftwareagreements)', 'maxusers', $a$'stage', x.stage, 'signedOn', a.signedon,$a$,
            $b$'stage', x.stage, 'signedOn', a.signedon, 'maxUsers', a.maxusers, 'maxDevices', a.maxdevices, 'maxBranches', a.maxbranches, 'licenceKey', a.licencekey,$b$),
        (2, 'spgenericsoftware_agreement_save(text,boolean,integer,jsonb,text)', 'v_limits', $a$    v_value    NUMERIC := (p_data->>'value')::numeric;$a$,
            $b$    v_value    NUMERIC := (p_data->>'value')::numeric;
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (p_data->>'productId')::int);
    v_limits   BOOLEAN := fngenericsoftware_carrieslicence(v_type, v_customer, v_product);$b$),
        (3, 'spgenericsoftware_agreement_save(text,boolean,integer,jsonb,text)', 'maxusers =', $a$noticedays = v_notice, body$a$,
            $b$noticedays = v_notice, maxusers = CASE WHEN v_limits THEN (p_data->>'maxUsers')::int END, maxdevices = CASE WHEN v_limits THEN (p_data->>'maxDevices')::int END,
        maxbranches = CASE WHEN v_limits THEN (p_data->>'maxBranches')::int END, body$b$),
        (4, 'spgenericsoftware_agreement_save(text,boolean,integer,jsonb,text)', 'more than zero', $a$    IF v_id IS NULL THEN$a$,
            $b$    IF v_limits AND LEAST((p_data->>'maxUsers')::int, (p_data->>'maxDevices')::int, (p_data->>'maxBranches')::int) <= 0 THEN RAISE EXCEPTION 'The number of users, devices and branches must be more than zero. Leave it empty for no limit.' USING ERRCODE = 'P0001'; END IF;
    IF v_id IS NULL THEN$b$),
        (5, 'spgenericsoftware_agreement_act(text,boolean,integer,text,jsonb,text)', 'licencekey', $a$            files = fngenericsoftware_files(p_farmid, p_data->'files'), updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Signed',$a$,
            $b$            licencekey = CASE WHEN fngenericsoftware_carrieslicence(a.agreementtype, a.genericcustomerid, a.genericsoftwareproductid) THEN COALESCE(a.licencekey, fngenericsoftware_newkey()) END,
            files = fngenericsoftware_files(p_farmid, p_data->'files'), updatedat = now() WHERE genericsoftwareagreementid = p_id;
        PERFORM fngenericsoftware_log(p_farmid, 'Agreement', p_id, 'Signed',$b$),
        (6, 'fngenericsoftware_newkey()', 'genericsoftwareagreements', $a$WHERE licencekey = k);$a$, $b$WHERE licencekey = k) AND NOT EXISTS (SELECT 1 FROM genericsoftwareagreements WHERE licencekey = k);$b$),
        (7, 'fngenericsoftware_settings(text)', 'Software is down', $a$"Question","Bug",$a$, $b$"Question","Bug","Software is down",$b$),
        (8, 'spgenericsoftware_clientproduct_bill(text,integer,integer,jsonb,text)', 'pricequote', $a$FROM genericsoftwarequotes q WHERE q.farmid = p_farmid AND q.stage = 'Accepted' AND q.genericsoftwareproductid = p_productid AND fngenericsoftware_quoteclient(q) = p_customerid
        AND COALESCE((fngenericsoftware_quotetotals(q.lines, 0)->'OneTime'->>'total')::numeric, 0) > 0 ORDER BY q.genericsoftwarequoteid DESC LIMIT 1;$a$,
            $b$FROM genericsoftwarequotes q WHERE q.genericsoftwarequoteid = fngenericsoftware_pricequote(k);$b$),
        (9, 'fngenericsoftware_itemticket(text,integer,integer,boolean,text)', 'In Tasks as', $a$'On the development board as '$a$, $b$'In Tasks as '$b$),
        (10, 'spgenericsoftware_leaver_save(text,integer,jsonb,text)', 'That was not found.', $a$'That was not found on the win-back list.'$a$, $b$'That was not found.'$b$)
    ) v(n, fn, done, old, new) ORDER BY n LOOP
        v_oid := ('public.' || r.fn)::regprocedure;
        v_def := replace(pg_get_functiondef(v_oid), E'\r', '');
        CONTINUE WHEN position(r.done IN v_def) > 0;
        IF (length(v_def) - length(replace(v_def, r.old, ''))) / length(r.old) <> 1 THEN RAISE EXCEPTION '756: % is not the expected shape (change %).', r.fn, r.n; END IF;
        EXECUTE replace(v_def, r.old, r.new);
    END LOOP;

    -- The same words twice in one function.
    v_def := replace(pg_get_functiondef('spgenericsoftware_leaver_save(text,integer,jsonb,text)'::regprocedure), E'\r', '');
    EXECUTE replace(v_def, 'This customer is already on the win-back list.', 'This customer is already marked as left.');

    -- The health mark without the part about licences.
    v_def := replace(pg_get_functiondef('fngenericsoftware_health(text,integer)'::regprocedure), E'\r', '');
    v_from := position('    -- Licences: the newest one per product' IN v_def);
    v_to := position('    -- Agreements that end for good soon.' IN v_def);
    IF v_from > 0 THEN
        IF v_to < v_from THEN RAISE EXCEPTION '756: fngenericsoftware_health is not the expected shape.'; END IF;
        EXECUTE left(v_def, v_from - 1) || substr(v_def, v_to);
    END IF;
END
$patch$;
