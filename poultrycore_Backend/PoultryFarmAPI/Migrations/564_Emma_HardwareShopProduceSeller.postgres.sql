-- 564 Emma: HardwareShop + ProduceSeller industry features

-- ===================== HARDWARE SHOP =====================
CREATE TABLE IF NOT EXISTS generichardwarequotes (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, quotenumber TEXT,
  customername TEXT, customerphone TEXT, projectdescription TEXT,
  items JSONB NOT NULL DEFAULT '[]', subtotal DECIMAL DEFAULT 0,
  discount DECIMAL DEFAULT 0, total DECIMAL DEFAULT 0, validuntil DATE,
  status TEXT NOT NULL DEFAULT 'Draft', notes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS generichardwarerentals (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  toolname TEXT, customername TEXT, customerphone TEXT,
  rentaldate DATE DEFAULT CURRENT_DATE, returndate DATE, actualreturndate DATE,
  dailyrate DECIMAL DEFAULT 0, deposit DECIMAL DEFAULT 0, totalcharge DECIMAL DEFAULT 0,
  condition TEXT DEFAULT 'Good', status TEXT NOT NULL DEFAULT 'Active', notes TEXT,
  createdby TEXT, createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS generichardwarespecialorders (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  customername TEXT, customerphone TEXT, productdescription TEXT,
  quantity INT DEFAULT 1, estimatedcost DECIMAL DEFAULT 0, sellingprice DECIMAL DEFAULT 0,
  deposit DECIMAL DEFAULT 0, supplierinfo TEXT,
  orderdate DATE DEFAULT CURRENT_DATE, expectedarrival DATE, arrivaldate DATE,
  status TEXT NOT NULL DEFAULT 'Ordered', notes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION sphardware_quote_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM generichardwarequotes WHERE farmid=_f ORDER BY createdat DESC LIMIT 200) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION sphardware_quote_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarequotes SET customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', projectdescription=_d->>'projectdescription', items=COALESCE(_d->'items',items), subtotal=COALESCE((_d->>'subtotal')::decimal,subtotal), discount=COALESCE((_d->>'discount')::decimal,discount), total=COALESCE((_d->>'total')::decimal,total), validuntil=(_d->>'validuntil')::date, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarequotes(farmid,quotenumber,customername,customerphone,projectdescription,items,subtotal,discount,total,validuntil,notes,createdby) VALUES(_f,_d->>'quotenumber',_d->>'customername',_d->>'customerphone',_d->>'projectdescription',COALESCE(_d->'items','[]'::jsonb),COALESCE((_d->>'subtotal')::decimal,0),COALESCE((_d->>'discount')::decimal,0),COALESCE((_d->>'total')::decimal,0),(_d->>'validuntil')::date,_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION sphardware_quote_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM generichardwarequotes WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION sphardware_rental_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM generichardwarerentals WHERE farmid=_f ORDER BY createdat DESC LIMIT 200) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION sphardware_rental_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarerentals SET toolname=COALESCE(_d->>'toolname',toolname), customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', returndate=(_d->>'returndate')::date, actualreturndate=(_d->>'actualreturndate')::date, dailyrate=COALESCE((_d->>'dailyrate')::decimal,dailyrate), deposit=COALESCE((_d->>'deposit')::decimal,deposit), totalcharge=COALESCE((_d->>'totalcharge')::decimal,totalcharge), condition=COALESCE(_d->>'condition',condition), status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarerentals(farmid,toolname,customername,customerphone,returndate,dailyrate,deposit,notes,createdby) VALUES(_f,_d->>'toolname',_d->>'customername',_d->>'customerphone',(_d->>'returndate')::date,COALESCE((_d->>'dailyrate')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION sphardware_rental_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM generichardwarerentals WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION sphardware_specialorder_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM generichardwarespecialorders WHERE farmid=_f ORDER BY createdat DESC LIMIT 200) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION sphardware_specialorder_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarespecialorders SET customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', productdescription=_d->>'productdescription', quantity=COALESCE((_d->>'quantity')::int,quantity), estimatedcost=COALESCE((_d->>'estimatedcost')::decimal,estimatedcost), sellingprice=COALESCE((_d->>'sellingprice')::decimal,sellingprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), supplierinfo=_d->>'supplierinfo', expectedarrival=(_d->>'expectedarrival')::date, arrivaldate=(_d->>'arrivaldate')::date, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarespecialorders(farmid,customername,customerphone,productdescription,quantity,estimatedcost,sellingprice,deposit,supplierinfo,expectedarrival,notes,createdby) VALUES(_f,_d->>'customername',_d->>'customerphone',_d->>'productdescription',COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'estimatedcost')::decimal,0),COALESCE((_d->>'sellingprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),_d->>'supplierinfo',(_d->>'expectedarrival')::date,_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION sphardware_specialorder_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM generichardwarespecialorders WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION sphardware_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'activeQuotes', COALESCE((SELECT count(*) FROM generichardwarequotes WHERE farmid=_f AND status IN ('Draft','Sent')),0),
  'quotesValue', COALESCE((SELECT sum(total) FROM generichardwarequotes WHERE farmid=_f AND status IN ('Draft','Sent')),0),
  'activeRentals', COALESCE((SELECT count(*) FROM generichardwarerentals WHERE farmid=_f AND status='Active'),0),
  'overdueRentals', COALESCE((SELECT count(*) FROM generichardwarerentals WHERE farmid=_f AND status='Active' AND returndate < CURRENT_DATE),0),
  'pendingSpecialOrders', COALESCE((SELECT count(*) FROM generichardwarespecialorders WHERE farmid=_f AND status IN ('Ordered','Shipped')),0),
  'monthlyQuoteRevenue', COALESCE((SELECT sum(total) FROM generichardwarequotes WHERE farmid=_f AND status='Accepted' AND createdat >= date_trunc('month',CURRENT_DATE)),0),
  'rentalRevenue', COALESCE((SELECT sum(totalcharge) FROM generichardwarerentals WHERE farmid=_f AND status='Returned' AND actualreturndate >= date_trunc('month',CURRENT_DATE)),0),
  'specialOrderRevenue', COALESCE((SELECT sum(sellingprice) FROM generichardwarespecialorders WHERE farmid=_f AND status='Delivered' AND arrivaldate >= date_trunc('month',CURRENT_DATE)),0)
) INTO _r; RETURN _r; END; $$;
CREATE OR REPLACE FUNCTION sphardware_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'quotesByStatus', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT status, count(*) as count, sum(total) as value FROM generichardwarequotes WHERE farmid=_f AND createdat::date BETWEEN _a AND _z GROUP BY status) r),'[]'::json),
  'rentalsByTool', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT toolname, count(*) as count, sum(totalcharge) as revenue FROM generichardwarerentals WHERE farmid=_f AND rentaldate BETWEEN _a AND _z GROUP BY toolname ORDER BY revenue DESC) r),'[]'::json)
); END; $$;

-- ===================== PRODUCE SELLER =====================
CREATE TABLE IF NOT EXISTS genericproduceharvestlog (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  producename TEXT, variety TEXT, harvestdate DATE DEFAULT CURRENT_DATE,
  quantity DECIMAL DEFAULT 0, unit TEXT DEFAULT 'kg', qualitygrade TEXT DEFAULT 'A',
  farmername TEXT, farmlocation TEXT, costperunit DECIMAL DEFAULT 0, totalcost DECIMAL DEFAULT 0,
  notes TEXT, createdby TEXT, createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericproducemarketprices (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  producename TEXT, variety TEXT, marketname TEXT,
  priceperunit DECIMAL DEFAULT 0, unit TEXT DEFAULT 'kg',
  pricedate DATE DEFAULT CURRENT_DATE, source TEXT, notes TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericproducespoilage (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  producename TEXT, quantity DECIMAL DEFAULT 0, unit TEXT DEFAULT 'kg',
  reason TEXT DEFAULT 'Overripe', estimatedloss DECIMAL DEFAULT 0,
  spoilagedate DATE DEFAULT CURRENT_DATE, notes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION spproduce_harvest_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericproduceharvestlog WHERE farmid=_f ORDER BY harvestdate DESC LIMIT 200) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION spproduce_harvest_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericproduceharvestlog SET producename=COALESCE(_d->>'producename',producename), variety=_d->>'variety', harvestdate=COALESCE((_d->>'harvestdate')::date,harvestdate), quantity=COALESCE((_d->>'quantity')::decimal,quantity), unit=COALESCE(_d->>'unit',unit), qualitygrade=COALESCE(_d->>'qualitygrade',qualitygrade), farmername=_d->>'farmername', farmlocation=_d->>'farmlocation', costperunit=COALESCE((_d->>'costperunit')::decimal,costperunit), totalcost=COALESCE((_d->>'totalcost')::decimal,totalcost), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericproduceharvestlog(farmid,producename,variety,harvestdate,quantity,unit,qualitygrade,farmername,farmlocation,costperunit,totalcost,notes,createdby) VALUES(_f,_d->>'producename',_d->>'variety',COALESCE((_d->>'harvestdate')::date,CURRENT_DATE),COALESCE((_d->>'quantity')::decimal,0),COALESCE(_d->>'unit','kg'),COALESCE(_d->>'qualitygrade','A'),_d->>'farmername',_d->>'farmlocation',COALESCE((_d->>'costperunit')::decimal,0),COALESCE((_d->>'totalcost')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION spproduce_harvest_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericproduceharvestlog WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION spproduce_marketprice_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericproducemarketprices WHERE farmid=_f ORDER BY pricedate DESC LIMIT 200) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION spproduce_marketprice_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericproducemarketprices SET producename=COALESCE(_d->>'producename',producename), variety=_d->>'variety', marketname=_d->>'marketname', priceperunit=COALESCE((_d->>'priceperunit')::decimal,priceperunit), unit=COALESCE(_d->>'unit',unit), pricedate=COALESCE((_d->>'pricedate')::date,pricedate), source=_d->>'source', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericproducemarketprices(farmid,producename,variety,marketname,priceperunit,unit,pricedate,source,notes) VALUES(_f,_d->>'producename',_d->>'variety',_d->>'marketname',COALESCE((_d->>'priceperunit')::decimal,0),COALESCE(_d->>'unit','kg'),COALESCE((_d->>'pricedate')::date,CURRENT_DATE),_d->>'source',_d->>'notes') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION spproduce_marketprice_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericproducemarketprices WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION spproduce_spoilage_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericproducespoilage WHERE farmid=_f ORDER BY spoilagedate DESC LIMIT 200) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION spproduce_spoilage_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericproducespoilage SET producename=COALESCE(_d->>'producename',producename), quantity=COALESCE((_d->>'quantity')::decimal,quantity), unit=COALESCE(_d->>'unit',unit), reason=COALESCE(_d->>'reason',reason), estimatedloss=COALESCE((_d->>'estimatedloss')::decimal,estimatedloss), spoilagedate=COALESCE((_d->>'spoilagedate')::date,spoilagedate), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericproducespoilage(farmid,producename,quantity,unit,reason,estimatedloss,spoilagedate,notes,createdby) VALUES(_f,_d->>'producename',COALESCE((_d->>'quantity')::decimal,0),COALESCE(_d->>'unit','kg'),COALESCE(_d->>'reason','Overripe'),COALESCE((_d->>'estimatedloss')::decimal,0),COALESCE((_d->>'spoilagedate')::date,CURRENT_DATE),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION spproduce_spoilage_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericproducespoilage WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION spproduce_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'thisMonthHarvest', COALESCE((SELECT sum(quantity) FROM genericproduceharvestlog WHERE farmid=_f AND harvestdate >= date_trunc('month',CURRENT_DATE)),0),
  'harvestValue', COALESCE((SELECT sum(totalcost) FROM genericproduceharvestlog WHERE farmid=_f AND harvestdate >= date_trunc('month',CURRENT_DATE)),0),
  'activeProduce', COALESCE((SELECT count(DISTINCT producename) FROM genericproduceharvestlog WHERE farmid=_f AND harvestdate >= CURRENT_DATE-90),0),
  'spoilageThisMonth', COALESCE((SELECT sum(quantity) FROM genericproducespoilage WHERE farmid=_f AND spoilagedate >= date_trunc('month',CURRENT_DATE)),0),
  'spoilageLoss', COALESCE((SELECT sum(estimatedloss) FROM genericproducespoilage WHERE farmid=_f AND spoilagedate >= date_trunc('month',CURRENT_DATE)),0),
  'latestMarketPrices', COALESCE((SELECT count(*) FROM genericproducemarketprices WHERE farmid=_f AND pricedate >= CURRENT_DATE-7),0),
  'topProduce', (SELECT producename FROM genericproduceharvestlog WHERE farmid=_f AND harvestdate >= CURRENT_DATE-30 GROUP BY producename ORDER BY sum(quantity) DESC LIMIT 1),
  'avgPricePerKg', COALESCE((SELECT round(avg(priceperunit)::numeric,2) FROM genericproducemarketprices WHERE farmid=_f AND pricedate >= CURRENT_DATE-30),0)
) INTO _r; RETURN _r; END; $$;
CREATE OR REPLACE FUNCTION spproduce_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'harvestByProduce', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT producename, sum(quantity) as qty, sum(totalcost) as cost FROM genericproduceharvestlog WHERE farmid=_f AND harvestdate BETWEEN _a AND _z GROUP BY producename ORDER BY qty DESC) r),'[]'::json),
  'spoilageByReason', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT reason, sum(quantity) as qty, sum(estimatedloss) as loss FROM genericproducespoilage WHERE farmid=_f AND spoilagedate BETWEEN _a AND _z GROUP BY reason ORDER BY loss DESC) r),'[]'::json)
); END; $$;
