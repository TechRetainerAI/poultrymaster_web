-- 753 (winchester): who takes care of a software, and what it sold and what was bought for it.
--
--   1. A software has a team: a group of employees, one of them the lead. The lead is the "who looks after it"
--      the software already had, so there is one answer to that question, not two.
--   2. A software has a selling price. What a customer agreed to pay can be billed as one normal Generic sale,
--      so it reaches the customer's balance, the cash and the reports like every other sale.
--   3. The sales of a software: bills of its plans, quotes, change requests and the price above. What was bought
--      for it: the payments of its servers, domains, databases and so on (739), which are normal expenses.
--
-- Nothing is counted from a copy: both lists read the sales and expenses themselves.
-- Changes only our own functions. If 735-739 are ever run again: 742, 751, 752, then this file.

-- 1 --------------------------------------------------------------------------- columns
CREATE TABLE IF NOT EXISTS genericsoftwareteam (
    farmid                   TEXT NOT NULL,
    genericsoftwareproductid INT NOT NULL REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE CASCADE,
    genericstaffid           INT NOT NULL,
    addedby                  TEXT,
    addedat                  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (genericsoftwareproductid, genericstaffid)
);
ALTER TABLE genericsoftwareproducts ADD COLUMN IF NOT EXISTS price NUMERIC(18,2), ADD COLUMN IF NOT EXISTS saleserviceid INT;
ALTER TABLE genericsoftwareclientproducts ADD COLUMN IF NOT EXISTS agreedprice NUMERIC(18,2), ADD COLUMN IF NOT EXISTS genericsaleid INT, ADD COLUMN IF NOT EXISTS billcount INT NOT NULL DEFAULT 0;
ALTER TABLE genericsoftwarehosting DROP CONSTRAINT IF EXISTS ck_genericsoftwarehosting_kind;
ALTER TABLE genericsoftwarehosting ADD CONSTRAINT ck_genericsoftwarehosting_kind CHECK (kind IN ('Server', 'Hosting', 'Database', 'Domain', 'Certificate', 'Email', 'Sms', 'Storage', 'AppStore', 'Tool', 'Other'));

-- 2 --------------------------------------------------------------------------- the team
CREATE OR REPLACE FUNCTION fngenericsoftware_teamjson(p_farmid TEXT, p_productid INT, p_leadid INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'name', COALESCE(fngenericsoftware_staffname(p_farmid, st.genericstaffid), 'Staff #' || st.genericstaffid), 'isLead', st.genericstaffid IS NOT DISTINCT FROM p_leadid)
                              ORDER BY st.genericstaffid IS NOT DISTINCT FROM p_leadid DESC, st.firstname, st.lastname), '[]'::jsonb)
    FROM genericstaff st WHERE st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE
      AND (st.genericstaffid = p_leadid OR EXISTS (SELECT 1 FROM genericsoftwareteam t WHERE t.genericsoftwareproductid = p_productid AND t.genericstaffid = st.genericstaffid));
$$;

-- {staffIds: [..], leadId}. The whole list each time.
CREATE OR REPLACE FUNCTION spgenericsoftware_product_team(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_ids INT[]; v_lead INT := (NULLIF(p_data->>'leadId', ''))::int; v_one INT;
BEGIN
    IF fngenericsoftware_need(p_farmid, 'product', p_id) IS NULL THEN RAISE EXCEPTION 'Choose the software.' USING ERRCODE = 'P0001'; END IF;
    SELECT COALESCE(array_agg(DISTINCT x::int), '{}') INTO v_ids FROM jsonb_array_elements_text(COALESCE(p_data->'staffIds', '[]'::jsonb)) x;
    FOREACH v_one IN ARRAY v_ids LOOP PERFORM fngenericsoftware_need(p_farmid, 'team member', v_one); END LOOP;
    IF v_lead IS NOT NULL AND NOT (v_lead = ANY (v_ids)) THEN RAISE EXCEPTION 'The team lead must be one of the team.' USING ERRCODE = 'P0001'; END IF;
    IF cardinality(v_ids) > 0 AND v_lead IS NULL THEN RAISE EXCEPTION 'Choose who leads the team.' USING ERRCODE = 'P0001'; END IF;
    PERFORM 1 FROM genericsoftwareproducts WHERE genericsoftwareproductid = p_id FOR UPDATE;
    DELETE FROM genericsoftwareteam WHERE genericsoftwareproductid = p_id AND NOT (genericstaffid = ANY (v_ids));
    INSERT INTO genericsoftwareteam (farmid, genericsoftwareproductid, genericstaffid, addedby) SELECT p_farmid, p_id, x, p_by FROM unnest(v_ids) x ON CONFLICT DO NOTHING;
    UPDATE genericsoftwareproducts SET ownerstaffid = v_lead, updatedat = now() WHERE genericsoftwareproductid = p_id;
END;
$$;

-- 3 --------------------------------------------------------------------------- sales
CREATE OR REPLACE FUNCTION fngenericsoftware_billjson(p_farmid TEXT, p_saleid INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('saleId', s.genericsaleid, 'number', s.receiptnumber, 'date', s.saledate::date, 'total', s.totalamount, 'balance', s.balance)
    FROM genericsales s WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid AND fngenericsoftware_billstands(p_farmid, p_saleid);
$$;

-- What each sale brought to each software, with its part of the tax and of what is paid. A bill of a quote or a change
-- request belongs to the software named there. Any other line counts by its service: a plan of the software, or
-- the software itself. A plan that two products share goes to the one this customer has.
CREATE OR REPLACE FUNCTION fngenericsoftware_salesrows(p_farmid TEXT)
RETURNS TABLE (productid INT, saleid INT, amount NUMERIC, paid NUMERIC) LANGUAGE sql STABLE AS $$
    WITH li AS (
        SELECT s.genericsaleid AS id, s.totalamount AS total, COALESCE(s.balance, 0) AS balance, i.linetotal, sum(i.linetotal) OVER (PARTITION BY s.genericsaleid) AS lines,
            COALESCE(
                (SELECT c.genericsoftwareproductid FROM genericsoftwarechanges c WHERE c.farmid = p_farmid AND c.genericsaleid = s.genericsaleid LIMIT 1),
                (SELECT q.genericsoftwareproductid FROM genericsoftwarequotes q WHERE q.farmid = p_farmid AND q.genericsaleid = s.genericsaleid LIMIT 1),
                (SELECT p.genericsoftwareproductid FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.saleserviceid = i.genericserviceid LIMIT 1),
                (SELECT l.genericsoftwareproductid FROM genericsoftwareplans l WHERE l.farmid = p_farmid AND l.genericserviceid = i.genericserviceid
                 ORDER BY EXISTS (SELECT 1 FROM genericsoftwareclientproducts k WHERE k.genericcustomerid = s.genericcustomerid AND k.genericsoftwareproductid = l.genericsoftwareproductid) DESC, l.genericsoftwareproductid LIMIT 1)) AS product
        FROM genericsales s JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND COALESCE(s.isdeleted, FALSE) = FALSE AND s.reversedat IS NULL
    )
    SELECT li.product, li.id, round(sum(li.total * li.linetotal / li.lines), 2), round(sum((li.total - li.balance) * li.linetotal / li.lines), 2)
    FROM li WHERE li.product IS NOT NULL AND li.lines > 0 GROUP BY 1, 2;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_product_sales(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH r AS (SELECT x.*, s.receiptnumber, s.saledate::date AS day, s.genericcustomerid AS who FROM fngenericsoftware_salesrows(p_farmid) x JOIN genericsales s ON s.genericsaleid = x.saleid WHERE x.productid = p_id)
    SELECT jsonb_build_object('sold', COALESCE((SELECT sum(r.amount) FROM r), 0), 'received', COALESCE((SELECT sum(r.paid) FROM r), 0), 'count', (SELECT count(*) FROM r),
        'list', COALESCE((SELECT jsonb_agg(jsonb_build_object('saleId', z.saleid, 'number', z.receiptnumber, 'date', z.day, 'customerId', z.who, 'customerName', fngenericsoftware_clientname(p_farmid, z.who), 'amount', z.amount, 'paid', z.paid) ORDER BY z.day DESC, z.saleid DESC)
                          FROM (SELECT * FROM r ORDER BY r.day DESC, r.saleid DESC LIMIT 50) z), '[]'::jsonb))
    WHERE fngenericsoftware_need(p_farmid, 'product', p_id) IS NOT NULL;
$$;

-- 4 --------------------------------------------------------------------------- purchases
CREATE OR REPLACE FUNCTION spgenericsoftware_product_costs(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH h AS (
        SELECT g.*, CASE WHEN EXISTS (SELECT 1 FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = g.genericsoftwarehostingid AND s.genericsoftwareproductid IS NOT NULL)
                         THEN (SELECT s.percent FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = g.genericsoftwarehostingid AND s.genericsoftwareproductid = p_id)
                         WHEN g.genericsoftwareproductid = p_id THEN 100 END AS part
        FROM genericsoftwarehosting g WHERE g.farmid = p_farmid
    ), pay AS (
        SELECT h.genericsoftwarehostingid AS id, h.hostingname, h.kind, h.part, e.genericexpenseid AS expense, e.expensedate::date AS day, round(e.amount * h.part / 100, 2) AS amount
        FROM h JOIN genericsoftwarehostingpayments p ON p.genericsoftwarehostingid = h.genericsoftwarehostingid JOIN genericexpenses e ON e.genericexpenseid = p.genericexpenseid AND e.farmid = p.farmid
        WHERE h.part IS NOT NULL AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE AND e.reversedat IS NULL
    )
    SELECT jsonb_build_object('bought', COALESCE((SELECT sum(c.amount) FROM fngenericsoftware_hostingcosts(p_farmid, '2000-01-01', '2999-12-31') c WHERE c.side = 'Product' AND c.whoid = p_id), 0),
        'things', COALESCE((SELECT jsonb_agg(jsonb_build_object('hostingId', h.genericsoftwarehostingid, 'name', h.hostingname, 'kind', h.kind, 'provider', h.provider, 'percent', h.part, 'price', h.price, 'currency', h.currencycode, 'per', h.per,
                       'renewalDate', fngenericsoftware_renewal(j), 'endedOn', h.endedon, 'paid', COALESCE((SELECT sum(pay.amount) FROM pay WHERE pay.id = h.genericsoftwarehostingid), 0)) ORDER BY h.endedon IS NOT NULL, lower(h.hostingname))
                     FROM h JOIN genericsoftwarehosting j ON j.genericsoftwarehostingid = h.genericsoftwarehostingid WHERE h.part IS NOT NULL), '[]'::jsonb),
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('expenseId', z.expense, 'hostingId', z.id, 'name', z.hostingname, 'kind', z.kind, 'date', z.day, 'amount', z.amount) ORDER BY z.day DESC, z.expense DESC) FROM (SELECT * FROM pay ORDER BY pay.day DESC, pay.expense DESC LIMIT 50) z), '[]'::jsonb))
    WHERE fngenericsoftware_need(p_farmid, 'product', p_id) IS NOT NULL;
$$;

-- All software next to each other, for the products page. Two calls, because they need different rights.
CREATE OR REPLACE FUNCTION spgenericsoftware_products_sales(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', x.productid, 'sold', x.a, 'received', x.p)), '[]'::jsonb) FROM (SELECT r.productid, sum(r.amount) AS a, sum(r.paid) AS p FROM fngenericsoftware_salesrows(p_farmid) r GROUP BY 1) x;
$$;
CREATE OR REPLACE FUNCTION spgenericsoftware_products_costs(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', x.whoid, 'bought', x.a)), '[]'::jsonb)
    FROM (SELECT c.whoid, sum(c.amount) AS a FROM fngenericsoftware_hostingcosts(p_farmid, '2000-01-01', '2999-12-31') c WHERE c.side = 'Product' AND c.whoid IS NOT NULL GROUP BY 1) x;
$$;

-- 5 --------------------------------------------------------------------------- billing what they agreed to pay
-- One normal sale on credit. The money is taken with "Record payment", as for every other customer.
CREATE OR REPLACE FUNCTION spgenericsoftware_clientproduct_bill(p_farmid TEXT, p_customerid INT, p_productid INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    k         genericsoftwareclientproducts;
    v_name    TEXT := fngenericsoftware_productname(p_farmid, p_productid);
    v_price   NUMERIC := round((NULLIF(p_data->>'price', ''))::numeric, 2);
    v_percent NUMERIC := COALESCE((NULLIF(p_data->>'taxPercent', ''))::numeric, 0);
    v_tax     NUMERIC;
    v_quote   TEXT;
    v_service INT;
    v_sale    INT;
BEGIN
    SELECT * INTO k FROM genericsoftwareclientproducts x WHERE x.farmid = p_farmid AND x.genericcustomerid = p_customerid AND x.genericsoftwareproductid = p_productid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'This customer does not have that software.' USING ERRCODE = 'P0001'; END IF;
    IF k.genericsaleid IS NOT NULL AND fngenericsoftware_billstands(p_farmid, k.genericsaleid) THEN RAISE EXCEPTION 'They were already billed for this software.' USING ERRCODE = 'P0001'; END IF;
    v_price := COALESCE(v_price, k.agreedprice);
    IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'Write the price they agreed to pay.' USING ERRCODE = 'P0001'; END IF;
    IF v_percent < 0 OR v_percent > 100 THEN RAISE EXCEPTION 'Tax is a percentage from 0 to 100.' USING ERRCODE = 'P0001'; END IF;
    SELECT q.quotenumber INTO v_quote FROM genericsoftwarequotes q WHERE q.farmid = p_farmid AND q.stage = 'Accepted' AND q.genericsoftwareproductid = p_productid AND fngenericsoftware_quoteclient(q) = p_customerid
        AND COALESCE((fngenericsoftware_quotetotals(q.lines, 0)->'OneTime'->>'total')::numeric, 0) > 0 ORDER BY q.genericsoftwarequoteid DESC LIMIT 1;
    IF v_quote IS NOT NULL THEN RAISE EXCEPTION 'They accepted quote % for this software. Bill it from the quote, so it is not billed twice.', v_quote USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-service:' || p_farmid));
    SELECT v.genericserviceid INTO v_service FROM genericsoftwareproducts p JOIN genericservices v ON v.genericserviceid = p.saleserviceid AND v.farmid = p_farmid AND NOT v.isdeleted WHERE p.genericsoftwareproductid = p_productid;
    IF v_service IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit)
        VALUES (p_farmid, left(v_name || ' (software)', 200), COALESCE((SELECT p.price FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = p_productid), v_price), TRUE, FALSE, 'The software itself, sold once', 'Per Job') RETURNING genericserviceid INTO v_service;
        UPDATE genericsoftwareproducts SET saleserviceid = v_service WHERE genericsoftwareproductid = p_productid;
    END IF;
    v_tax := round(v_price * v_percent / 100, 2);
    v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => fncompany_businessdate(p_farmid)::timestamp, p_genericcustomerid => p_customerid, p_salestype => 'CustomerSale', p_saleschannel => 'Software', p_headerdiscountamount => 0,
        p_taxamount => v_tax, p_amountpaid => 0, p_paymentmethod => 'Credit', p_genericcashaccountid => NULL, p_receiptnumber => 'SW-' || lpad(k.genericsoftwareclientproductid::text, 4, '0') || CASE WHEN k.billcount > 0 THEN '-' || (k.billcount + 1) ELSE '' END,
        p_notes => v_name, p_createdby => p_by, p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericproductid', NULL, 'genericserviceid', v_service, 'description', v_name, 'quantity', 1, 'unitprice', v_price,
            'discountamount', 0, 'costamount', NULL, 'notes', NULL, 'unitfactor', 1)), p_applycreditamount => 0, p_taxinclusive => FALSE);
    PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
    IF (SELECT s.totalamount FROM genericsales s WHERE s.genericsaleid = v_sale) <> v_price + v_tax THEN RAISE EXCEPTION 'The bill does not match the price, so nothing was billed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericsoftwareclientproducts SET agreedprice = v_price, genericsaleid = v_sale, billcount = billcount + 1, boughton = COALESCE(boughton, fncompany_businessdate(p_farmid)), updatedat = now() WHERE genericsoftwareclientproductid = k.genericsoftwareclientproductid;
    RETURN v_sale;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_notbilled(p_farmid TEXT, p_saleid INT)
RETURNS VOID LANGUAGE plpgsql STABLE AS $$
BEGIN
    IF p_saleid IS NOT NULL AND fngenericsoftware_billstands(p_farmid, p_saleid) THEN RAISE EXCEPTION 'They were already billed for this software. Reverse the bill on the Sales page first.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_clientproduct_delete(p_farmid TEXT, p_customerid INT, p_productid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_notbilled(p_farmid, q.genericsaleid) FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.genericcustomerid = p_customerid AND q.genericsoftwareproductid = p_productid;
    DELETE FROM genericsoftwareclientproducts WHERE farmid = p_farmid AND genericcustomerid = p_customerid AND genericsoftwareproductid = p_productid;
END;
$$;

-- 6 --------------------------------------------------------------------------- small changes inside longer functions
-- Each piece of text must be there exactly once, or nothing at all is changed.
DO $patch$
DECLARE r RECORD; v_def TEXT; v_oid REGPROCEDURE;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        (1, 'fngenericsoftware_productjson(genericsoftwareproducts)', 'fngenericsoftware_teamjson', $a$'ownerStaffId', p.ownerstaffid,$a$,
            $b$'price', p.price, 'team', fngenericsoftware_teamjson(p.farmid, p.genericsoftwareproductid, p.ownerstaffid), 'ownerStaffId', p.ownerstaffid,$b$),
        (2, 'spgenericsoftware_product_save(text,jsonb,text)', $k$'price'$k$, $a$currentversion = fngenericsoftware_txt(p_data, 'currentVersion'),$a$,
            $b$currentversion = fngenericsoftware_txt(p_data, 'currentVersion'),
        price = CASE WHEN p_data ? 'price' THEN abs((NULLIF(p_data->>'price', ''))::numeric) ELSE price END,$b$),
        (3, 'spgenericsoftware_lookups(text,text)', $k$'price', p.price$k$, $a$'name', p.productname, 'currentVersion', p.currentversion,$a$, $b$'name', p.productname, 'price', p.price, 'currentVersion', p.currentversion,$b$),
        (4, 'spgenericsoftware_client_get(text,integer)', 'fngenericsoftware_billjson', $a$'boughtOn', q.boughton,$a$, $b$'boughtOn', q.boughton, 'price', q.agreedprice, 'bill', fngenericsoftware_billjson(p_farmid, q.genericsaleid),$b$),
        (5, 'spgenericsoftware_clientproduct_save(text,integer,integer,jsonb)', 'agreedprice', $a$THEN v_bought ELSE boughton END,$a$,
            $b$THEN v_bought ELSE boughton END, agreedprice = CASE WHEN p_data ? 'price' THEN abs((NULLIF(p_data->>'price', ''))::numeric) ELSE agreedprice END,$b$),
        (6, 'spgenericsoftware_lead_act(text,integer,text,jsonb,text)', 'agreedprice', $a$v_today, 'Lead:' || p_id);$a$,
            $b$v_today, 'Lead:' || p_id);
        UPDATE genericsoftwareclientproducts SET agreedprice = COALESCE(abs((NULLIF(p_data->>'price', ''))::numeric), agreedprice) WHERE farmid = p_farmid AND genericcustomerid = v_customer AND genericsoftwareproductid = l.genericsoftwareproductid;$b$),
        (7, 'fngenericsoftware_notbought(text,text)', 'fngenericsoftware_notbilled', $a$    DELETE FROM genericsoftwareclientproducts q$a$,
            $b$    PERFORM fngenericsoftware_notbilled(p_farmid, q.genericsaleid) FROM genericsoftwareclientproducts q WHERE q.farmid = p_farmid AND q.boughtfrom = p_from;
    DELETE FROM genericsoftwareclientproducts q$b$),
        (8, 'spgenericsoftware_hosting_save(text,integer,jsonb,text)', $k$'Tool', 'Other'$k$, $a$('Server', 'Database', 'Domain', 'Certificate', 'Email', 'Sms', 'Storage', 'AppStore', 'Tool')$a$,
            $b$('Server', 'Hosting', 'Database', 'Domain', 'Certificate', 'Email', 'Sms', 'Storage', 'AppStore', 'Tool', 'Other')$b$)
    ) v(n, fn, done, old, new) ORDER BY n LOOP
        v_oid := ('public.' || r.fn)::regprocedure;
        v_def := replace(pg_get_functiondef(v_oid), E'\r', '');
        CONTINUE WHEN position(r.done IN v_def) > 0;
        IF (length(v_def) - length(replace(v_def, r.old, ''))) / length(r.old) <> 1 THEN RAISE EXCEPTION '753: % is not the expected shape (change %).', r.fn, r.n; END IF;
        EXECUTE replace(v_def, r.old, r.new);
    END LOOP;
END
$patch$;
