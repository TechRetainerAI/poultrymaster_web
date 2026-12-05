-- 569 Emma: Link industry tables to genericproducts
-- Adds genericproductid column where applicable + updates list/save SPs

-- ===================== ADD COLUMNS =====================
ALTER TABLE genericbarbershopservices ADD COLUMN IF NOT EXISTS genericproductid INT;
ALTER TABLE genericsalontreatments ADD COLUMN IF NOT EXISTS genericproductid INT;
ALTER TABLE genericautorepairparts ADD COLUMN IF NOT EXISTS genericproductid INT;
ALTER TABLE generictailororders ADD COLUMN IF NOT EXISTS genericproductid INT;

-- ===================== BARBERSHOP: link services to products =====================
CREATE OR REPLACE FUNCTION spbarbershop_service_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT s.*,
    p.productname AS "productNameLinked", p.sellingprice AS "productPrice", p.currentstock AS "productStock"
  FROM genericbarbershopservices s
  LEFT JOIN genericproducts p ON p.genericproductid=s.genericproductid AND p.farmid=s.farmid
  WHERE s.farmid=_f ORDER BY s.category, s.servicename
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_service_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopservices SET genericproductid=(_d->>'genericproductid')::int, servicename=COALESCE(_d->>'servicename',servicename), category=COALESCE(_d->>'category',category), duration=COALESCE((_d->>'duration')::int,duration), price=COALESCE((_d->>'price')::decimal,price), description=_d->>'description', isactive=COALESCE((_d->>'isactive')::boolean,isactive) WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopservices(farmid,genericproductid,servicename,category,duration,price,description) VALUES(_f,(_d->>'genericproductid')::int,_d->>'servicename',COALESCE(_d->>'category','Haircut'),COALESCE((_d->>'duration')::int,30),COALESCE((_d->>'price')::decimal,0),_d->>'description') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== SALON: link treatments to products =====================
CREATE OR REPLACE FUNCTION spsalon_treatment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT t.*,
    p.productname AS "productNameLinked", p.sellingprice AS "productPrice"
  FROM genericsalontreatments t
  LEFT JOIN genericproducts p ON p.genericproductid=t.genericproductid AND p.farmid=t.farmid
  WHERE t.farmid=_f ORDER BY t.category, t.treatmentname
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spsalon_treatment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericsalontreatments SET genericproductid=(_d->>'genericproductid')::int, treatmentname=COALESCE(_d->>'treatmentname',treatmentname), category=COALESCE(_d->>'category',category), duration=COALESCE((_d->>'duration')::int,duration), price=COALESCE((_d->>'price')::decimal,price), description=_d->>'description', isactive=COALESCE((_d->>'isactive')::boolean,isactive) WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericsalontreatments(farmid,genericproductid,treatmentname,category,duration,price,description) VALUES(_f,(_d->>'genericproductid')::int,_d->>'treatmentname',COALESCE(_d->>'category','Hair'),COALESCE((_d->>'duration')::int,60),COALESCE((_d->>'price')::decimal,0),_d->>'description') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== AUTOREPAIR: link parts to products/inventory =====================
CREATE OR REPLACE FUNCTION spautorepair_job_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT j.*, COALESCE((SELECT json_agg(row_to_json(pp)) FROM (
    SELECT pt.*, pr.productname AS "productNameLinked", pr.currentstock AS "productStock"
    FROM genericautorepairparts pt
    LEFT JOIN genericproducts pr ON pr.genericproductid=pt.genericproductid AND pr.farmid=pt.farmid
    WHERE pt.jobid=j.id
  ) pp),'[]'::json) as parts,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericautorepairjobs j
  LEFT JOIN genericcustomers c ON c.genericcustomerid=j.genericcustomerid AND c.farmid=j.farmid
  WHERE j.farmid=_f AND (j.status NOT IN ('Delivered','Cancelled') OR j.createdat >= CURRENT_DATE-60)
  ORDER BY j.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spautorepair_part_save(_f text, _id int, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericautorepairparts SET genericproductid=(_d->>'genericproductid')::int, partname=COALESCE(_d->>'partname',partname), partnumber=_d->>'partnumber', quantity=COALESCE((_d->>'quantity')::int,quantity), unitcost=COALESCE((_d->>'unitcost')::decimal,unitcost), totalcost=COALESCE((_d->>'totalcost')::decimal,totalcost), supplier=_d->>'supplier' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericautorepairparts(farmid,genericproductid,jobid,partname,partnumber,quantity,unitcost,totalcost,supplier) VALUES(_f,(_d->>'genericproductid')::int,(_d->>'jobid')::int,_d->>'partname',_d->>'partnumber',COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitcost')::decimal,0),COALESCE((_d->>'totalcost')::decimal,0),_d->>'supplier') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== TAILOR: link orders to fabric products =====================
CREATE OR REPLACE FUNCTION sptailor_order_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT o.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked",
    p.productname AS "productNameLinked", p.currentstock AS "productStock"
  FROM generictailororders o
  LEFT JOIN genericcustomers c ON c.genericcustomerid=o.genericcustomerid AND c.farmid=o.farmid
  LEFT JOIN genericproducts p ON p.genericproductid=o.genericproductid AND p.farmid=o.farmid
  WHERE o.farmid=_f AND (o.status NOT IN ('Delivered','Cancelled') OR o.createdat >= CURRENT_DATE-60)
  ORDER BY o.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sptailor_order_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generictailororders SET genericcustomerid=(_d->>'genericcustomerid')::int, genericproductid=(_d->>'genericproductid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', garmenttype=COALESCE(_d->>'garmenttype',garmenttype), fabricsource=_d->>'fabricsource', fabricname=_d->>'fabricname', fabriccost=COALESCE((_d->>'fabriccost')::decimal,fabriccost), quantity=COALESCE((_d->>'quantity')::int,quantity), unitprice=COALESCE((_d->>'unitprice')::decimal,unitprice), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), fittingdate=(_d->>'fittingdate')::date, duedate=(_d->>'duedate')::date, completiondate=(_d->>'completiondate')::date, status=COALESCE(_d->>'status',status), specialnotes=_d->>'specialnotes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generictailororders(farmid,genericcustomerid,genericproductid,ordernumber,customername,customerphone,garmenttype,fabricsource,fabricname,fabriccost,quantity,unitprice,totalprice,deposit,balance,duedate,specialnotes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,(_d->>'genericproductid')::int,_d->>'ordernumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'garmenttype','Shirt'),_d->>'fabricsource',_d->>'fabricname',COALESCE((_d->>'fabriccost')::decimal,0),COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitprice')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'duedate')::date,_d->>'specialnotes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
