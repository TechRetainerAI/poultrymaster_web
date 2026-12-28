-- 754 (winchester): what was bought (domains, databases, hosting plans; 739) can be used and sold.
--
--   1. Something already bought can be chosen for a software. When others use it too, its cost is shared.
--   2. Something can be bought to sell to customers, with a selling price.
--   3. Selling it makes one normal Generic sale on credit. A shared database can be sold to many customers.
--      What it cost and what it sold for stay apart, and the sale counts for the software it is linked to.
--
-- Changes only our own functions. If 735-739 are ever run again: 742, 751, 752, 753, then this file.

ALTER TABLE genericsoftwarehosting ADD COLUMN IF NOT EXISTS forsale BOOLEAN NOT NULL DEFAULT FALSE, ADD COLUMN IF NOT EXISTS sellprice NUMERIC(18,2);
CREATE TABLE IF NOT EXISTS genericsoftwarehostingsales (
    genericsoftwarehostingsaleid SERIAL PRIMARY KEY,
    farmid                   TEXT NOT NULL,
    genericsoftwarehostingid INT NOT NULL REFERENCES genericsoftwarehosting (genericsoftwarehostingid),
    genericsoftwareproductid INT REFERENCES genericsoftwareproducts (genericsoftwareproductid) ON DELETE SET NULL,
    genericsaleid            INT NOT NULL,
    salekey                  TEXT NOT NULL,
    createdby                TEXT,
    createdat                TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ux_genericsoftwarehostingsales_key UNIQUE (farmid, salekey)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarehostingsales_sale ON genericsoftwarehostingsales (farmid, genericsaleid);
CREATE INDEX IF NOT EXISTS ix_genericsoftwarehostingsales_hosting ON genericsoftwarehostingsales (genericsoftwarehostingid);

-- 1 --------------------------------------------------------------------------- choose it for a software
-- {productId, percent}. percent is only asked when another software uses it already.
CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_link(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    h         genericsoftwarehosting := fngenericsoftware_lockhosting(p_farmid, p_id);
    v_product INT := fngenericsoftware_need(p_farmid, 'product', (NULLIF(p_data->>'productId', ''))::int);
    v_percent NUMERIC := round((NULLIF(p_data->>'percent', ''))::numeric, 2);
    v_sum     NUMERIC;
BEGIN
    IF v_product IS NULL THEN RAISE EXCEPTION 'Choose the software.' USING ERRCODE = 'P0001'; END IF;
    IF h.endedon IS NOT NULL THEN RAISE EXCEPTION 'This is not used any more.' USING ERRCODE = 'P0001'; END IF;
    SELECT sum(s.percent) INTO v_sum FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = p_id AND s.genericsoftwareproductid IS NOT NULL;
    IF EXISTS (SELECT 1 FROM genericsoftwarehostingshares s WHERE s.genericsoftwarehostingid = p_id AND s.genericsoftwareproductid = v_product) OR (v_sum IS NULL AND h.genericsoftwareproductid = v_product) THEN
        RAISE EXCEPTION 'It is already used for this software.' USING ERRCODE = 'P0001';
    END IF;
    IF v_sum IS NULL AND h.genericsoftwareproductid IS NULL THEN
        UPDATE genericsoftwarehosting SET genericsoftwareproductid = v_product, updatedat = now() WHERE genericsoftwarehostingid = p_id;
    ELSE
        IF v_percent IS NULL OR v_percent <= 0 OR v_percent >= 100 THEN RAISE EXCEPTION 'Other software uses it too. Write how many percent is for this one, from 1 to 99.' USING ERRCODE = 'P0001'; END IF;
        IF v_sum IS NULL THEN
            INSERT INTO genericsoftwarehostingshares (farmid, genericsoftwarehostingid, genericsoftwareproductid, percent) VALUES (p_farmid, p_id, h.genericsoftwareproductid, 100);
            v_sum := 100;
        END IF;
        -- The others make room, each by the same part. Cut, not rounded, so that it never goes above 100.
        IF v_sum + v_percent > 100 THEN
            UPDATE genericsoftwarehostingshares s SET percent = GREATEST(trunc(s.percent * (100 - v_percent) / v_sum, 3), 0.001) WHERE s.genericsoftwarehostingid = p_id AND s.genericsoftwareproductid IS NOT NULL;
        END IF;
        INSERT INTO genericsoftwarehostingshares (farmid, genericsoftwarehostingid, genericsoftwareproductid, percent) VALUES (p_farmid, p_id, v_product, v_percent);
    END IF;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', p_id, 'Used for', fngenericsoftware_productname(p_farmid, v_product), p_by);
END;
$$;

-- 2 --------------------------------------------------------------------------- sell it
-- {customerId, price, taxPercent, productId, handOver, key}. handOver: from now on it belongs to them.
CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_sell(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    h          genericsoftwarehosting := fngenericsoftware_lockhosting(p_farmid, p_id);
    v_key      TEXT := fngenericsoftware_txt(p_data, 'key');
    v_customer INT := fngenericsoftware_need(p_farmid, 'client', (NULLIF(p_data->>'customerId', ''))::int);
    v_product  INT := fngenericsoftware_need(p_farmid, 'product', (NULLIF(p_data->>'productId', ''))::int);
    v_price    NUMERIC := round((NULLIF(p_data->>'price', ''))::numeric, 2);
    v_percent  NUMERIC := COALESCE((NULLIF(p_data->>'taxPercent', ''))::numeric, 0);
    v_hand     BOOLEAN := COALESCE((p_data->>'handOver')::boolean, FALSE);
    v_name     CONSTANT TEXT := 'Domains and hosting for customers';
    v_tax      NUMERIC;
    v_service  INT;
    v_sale     INT;
    v_count    INT;
BEGIN
    IF v_key IS NULL THEN RAISE EXCEPTION 'The sale could not be recognised. Open the form again.' USING ERRCODE = 'P0001'; END IF;
    SELECT x.genericsaleid INTO v_sale FROM genericsoftwarehostingsales x WHERE x.farmid = p_farmid AND x.salekey = v_key AND x.genericsoftwarehostingid = p_id;
    IF v_sale IS NOT NULL THEN RETURN v_sale; END IF;
    IF v_customer IS NULL THEN RAISE EXCEPTION 'Choose the customer who buys it.' USING ERRCODE = 'P0001'; END IF;
    IF v_price IS NULL OR v_price <= 0 THEN RAISE EXCEPTION 'Write what you sell it for.' USING ERRCODE = 'P0001'; END IF;
    IF v_percent < 0 OR v_percent > 100 THEN RAISE EXCEPTION 'Tax is a percentage from 0 to 100.' USING ERRCODE = 'P0001'; END IF;
    IF h.endedon IS NOT NULL THEN RAISE EXCEPTION 'This is not used any more.' USING ERRCODE = 'P0001'; END IF;
    IF v_hand AND h.genericcustomerid IS NOT NULL AND h.genericcustomerid <> v_customer THEN RAISE EXCEPTION 'It already belongs to %.', fngenericsoftware_clientname(p_farmid, h.genericcustomerid) USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericsoftware-service:' || p_farmid));
    SELECT v.genericserviceid INTO v_service FROM genericservices v WHERE v.farmid = p_farmid AND NOT v.isdeleted AND v.servicename = v_name ORDER BY v.genericserviceid LIMIT 1;
    IF v_service IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, isactive, isdeleted, notes, pricingunit)
        VALUES (p_farmid, v_name, 0, TRUE, FALSE, 'Domains, databases and hosting you bought and sell to customers', 'Per Job') RETURNING genericserviceid INTO v_service;
    END IF;
    SELECT count(*) INTO v_count FROM genericsoftwarehostingsales x WHERE x.genericsoftwarehostingid = p_id;
    v_tax := round(v_price * v_percent / 100, 2);
    v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => fncompany_businessdate(p_farmid)::timestamp, p_genericcustomerid => v_customer, p_salestype => 'CustomerSale', p_saleschannel => 'Software', p_headerdiscountamount => 0,
        p_taxamount => v_tax, p_amountpaid => 0, p_paymentmethod => 'Credit', p_genericcashaccountid => NULL, p_receiptnumber => 'HS-' || lpad(p_id::text, 4, '0') || '-' || (v_count + 1),
        p_notes => h.hostingname, p_createdby => p_by, p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericproductid', NULL, 'genericserviceid', v_service, 'description', h.hostingname, 'quantity', 1, 'unitprice', v_price,
            'discountamount', 0, 'costamount', NULL, 'notes', NULL, 'unitfactor', 1)), p_applycreditamount => 0, p_taxinclusive => FALSE);
    PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
    IF (SELECT s.totalamount FROM genericsales s WHERE s.genericsaleid = v_sale) <> v_price + v_tax THEN RAISE EXCEPTION 'The bill does not match the price, so nothing was sold.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericsoftwarehostingsales (farmid, genericsoftwarehostingid, genericsoftwareproductid, genericsaleid, salekey, createdby) VALUES (p_farmid, p_id, v_product, v_sale, v_key, p_by);
    IF v_hand THEN UPDATE genericsoftwarehosting SET genericcustomerid = v_customer, forsale = FALSE, updatedat = now() WHERE genericsoftwarehostingid = p_id; END IF;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Hosting', p_id, 'Sold', fngenericsoftware_moneytext(v_price + v_tax) || ' to ' || fngenericsoftware_clientname(p_farmid, v_customer), p_by);
    RETURN v_sale;
END;
$$;

-- p_id NULL: the totals of everything that was sold, for the list. A reversed sale does not count.
CREATE OR REPLACE FUNCTION spgenericsoftware_hosting_sales(p_farmid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH r AS (
        SELECT x.genericsoftwarehostingid AS id, s.genericsaleid AS sale, s.receiptnumber, s.saledate::date AS day, s.genericcustomerid AS who, s.totalamount AS total, s.totalamount - COALESCE(s.balance, 0) AS paid, x.genericsoftwareproductid AS product
        FROM genericsoftwarehostingsales x JOIN genericsales s ON s.genericsaleid = x.genericsaleid AND s.farmid = x.farmid
        WHERE x.farmid = p_farmid AND (p_id IS NULL OR x.genericsoftwarehostingid = p_id) AND fngenericsoftware_billstands(p_farmid, s.genericsaleid)
    )
    SELECT CASE WHEN p_id IS NULL THEN COALESCE((SELECT jsonb_agg(jsonb_build_object('hostingId', z.id, 'sold', z.sold, 'times', z.times)) FROM (SELECT r.id, sum(r.total) AS sold, count(*) AS times FROM r GROUP BY 1) z), '[]'::jsonb)
        ELSE COALESCE((SELECT jsonb_agg(jsonb_build_object('saleId', r.sale, 'number', r.receiptnumber, 'date', r.day, 'customerId', r.who, 'customerName', fngenericsoftware_clientname(p_farmid, r.who), 'amount', r.total, 'paid', r.paid,
                               'productName', fngenericsoftware_productname(p_farmid, r.product)) ORDER BY r.day DESC, r.sale DESC) FROM r), '[]'::jsonb) END;
$$;

-- 3 --------------------------------------------------------------------------- small changes inside longer functions
DO $patch$
DECLARE r RECORD; v_def TEXT; v_oid REGPROCEDURE;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        (1, 'fngenericsoftware_hostingjson(genericsoftwarehosting)', 'h.forsale', $a$'price', h.price, 'currency'$a$, $b$'forSale', h.forsale, 'sellPrice', h.sellprice, 'price', h.price, 'currency'$b$),
        (2, 'spgenericsoftware_hosting_save(text,integer,jsonb,text)', 'forsale', $a$price = v_price, currencycode = v_code,$a$,
            $b$price = v_price, currencycode = v_code, forsale = COALESCE((p_data->>'forSale')::boolean, forsale),
        sellprice = CASE WHEN p_data ? 'sellPrice' THEN abs(round((NULLIF(p_data->>'sellPrice', ''))::numeric, 2)) ELSE sellprice END,$b$),
        (3, 'spgenericsoftware_hosting_delete(text,integer)', 'genericsoftwarehostingsales', $a$    DELETE FROM genericsoftwarehosting WHERE$a$,
            $b$    IF EXISTS (SELECT 1 FROM genericsoftwarehostingsales WHERE genericsoftwarehostingid = p_id) THEN RAISE EXCEPTION 'It was sold to a customer, so it is kept. Mark it as ended instead.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericsoftwarehosting WHERE$b$),
        (4, 'fngenericsoftware_salesrows(text)', 'genericsoftwarehostingsales', $a$(SELECT c.genericsoftwareproductid FROM genericsoftwarechanges c$a$,
            $b$(SELECT x.genericsoftwareproductid FROM genericsoftwarehostingsales x WHERE x.farmid = p_farmid AND x.genericsaleid = s.genericsaleid LIMIT 1),
                (SELECT c.genericsoftwareproductid FROM genericsoftwarechanges c$b$),
        (5, 'spgenericsoftware_product_sales(text,integer)', 'genericsoftwarehostingsales', $a$'number', z.receiptnumber,$a$,
            $b$'number', z.receiptnumber, 'what', (SELECT g.hostingname FROM genericsoftwarehostingsales x JOIN genericsoftwarehosting g ON g.genericsoftwarehostingid = x.genericsoftwarehostingid WHERE x.farmid = p_farmid AND x.genericsaleid = z.saleid LIMIT 1),$b$)
    ) v(n, fn, done, old, new) ORDER BY n LOOP
        v_oid := ('public.' || r.fn)::regprocedure;
        v_def := replace(pg_get_functiondef(v_oid), E'\r', '');
        CONTINUE WHEN position(r.done IN v_def) > 0;
        IF (length(v_def) - length(replace(v_def, r.old, ''))) / length(r.old) <> 1 THEN RAISE EXCEPTION '754: % is not the expected shape (change %).', r.fn, r.n; END IF;
        EXECUTE replace(v_def, r.old, r.new);
    END LOOP;
END
$patch$;
