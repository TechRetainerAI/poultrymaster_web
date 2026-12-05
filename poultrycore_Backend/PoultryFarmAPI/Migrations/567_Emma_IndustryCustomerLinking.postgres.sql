-- 567 Emma: Link all industry tables to genericcustomers
-- Adds genericcustomerid column + updates list/save SPs to join customers

-- ===================== ADD COLUMNS =====================
ALTER TABLE genericbarbershopappointments ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE genericbarbershopwalkins ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE genericsalonappointments ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE genericautorepairjobs ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE generictailororders ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE generictailormeasurements ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE genericlaundrytickets ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE genericfreelancerprojects ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE generichardwarequotes ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE generichardwarerentals ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE generichardwarespecialorders ADD COLUMN IF NOT EXISTS genericcustomerid INT;
ALTER TABLE genericbakerycustomorders ADD COLUMN IF NOT EXISTS genericcustomerid INT;

-- ===================== BARBERSHOP SPs =====================
CREATE OR REPLACE FUNCTION spbarbershop_appointment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT a.*, s.servicename, s.price as serviceprice,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericbarbershopappointments a
  LEFT JOIN genericbarbershopservices s ON s.id=a.serviceid
  LEFT JOIN genericcustomers c ON c.genericcustomerid=a.genericcustomerid AND c.farmid=a.farmid
  WHERE a.farmid=_f AND (a.appointmentdate >= CURRENT_DATE - 7 OR a.status IN ('Scheduled','InProgress'))
  ORDER BY a.appointmentdate DESC, a.appointmenttime
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopappointments SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', serviceid=(_d->>'serviceid')::int, appointmentdate=(_d->>'appointmentdate')::date, appointmenttime=(_d->>'appointmenttime')::time, chairnumber=(_d->>'chairnumber')::int, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopappointments(farmid,genericcustomerid,customername,customerphone,serviceid,appointmentdate,appointmenttime,chairnumber,status,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',(_d->>'serviceid')::int,(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,(_d->>'chairnumber')::int,COALESCE(_d->>'status','Scheduled'),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_walkin_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT w.*, s.servicename, s.price as serviceprice,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericbarbershopwalkins w
  LEFT JOIN genericbarbershopservices s ON s.id=w.serviceid
  LEFT JOIN genericcustomers c ON c.genericcustomerid=w.genericcustomerid AND c.farmid=w.farmid
  WHERE w.farmid=_f AND w.createdat::date = CURRENT_DATE
  ORDER BY w.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_walkin_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopwalkins SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), serviceid=(_d->>'serviceid')::int, chairnumber=(_d->>'chairnumber')::int, amountcharged=COALESCE((_d->>'amountcharged')::decimal,amountcharged), tip=COALESCE((_d->>'tip')::decimal,tip), status=COALESCE(_d->>'status',status), endtime=CASE WHEN _d->>'status'='Completed' THEN now() ELSE endtime END, notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopwalkins(farmid,genericcustomerid,customername,serviceid,chairnumber,amountcharged,tip,notes) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',(_d->>'serviceid')::int,(_d->>'chairnumber')::int,COALESCE((_d->>'amountcharged')::decimal,0),COALESCE((_d->>'tip')::decimal,0),_d->>'notes') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== SALON SPs =====================
CREATE OR REPLACE FUNCTION spsalon_appointment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT a.*, t.treatmentname, t.price as treatmentprice,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericsalonappointments a
  LEFT JOIN genericsalontreatments t ON t.id=a.treatmentid
  LEFT JOIN genericcustomers c ON c.genericcustomerid=a.genericcustomerid AND c.farmid=a.farmid
  WHERE a.farmid=_f AND (a.appointmentdate >= CURRENT_DATE - 7 OR a.status IN ('Booked','Confirmed','InProgress'))
  ORDER BY a.appointmentdate DESC, a.appointmenttime
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spsalon_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericsalonappointments SET genericcustomerid=(_d->>'genericcustomerid')::int, clientname=COALESCE(_d->>'clientname',clientname), clientphone=_d->>'clientphone', treatmentid=(_d->>'treatmentid')::int, stylistname=_d->>'stylistname', appointmentdate=(_d->>'appointmentdate')::date, appointmenttime=(_d->>'appointmenttime')::time, status=COALESCE(_d->>'status',status), specialrequests=_d->>'specialrequests', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericsalonappointments(farmid,genericcustomerid,clientname,clientphone,treatmentid,stylistname,appointmentdate,appointmenttime,status,specialrequests,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'clientname',_d->>'clientphone',(_d->>'treatmentid')::int,_d->>'stylistname',(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,COALESCE(_d->>'status','Booked'),_d->>'specialrequests',_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== AUTOREPAIR SPs =====================
CREATE OR REPLACE FUNCTION spautorepair_job_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT j.*, COALESCE((SELECT json_agg(row_to_json(p)) FROM genericautorepairparts p WHERE p.jobid=j.id),'[]'::json) as parts,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericautorepairjobs j
  LEFT JOIN genericcustomers c ON c.genericcustomerid=j.genericcustomerid AND c.farmid=j.farmid
  WHERE j.farmid=_f AND (j.status NOT IN ('Delivered','Cancelled') OR j.createdat >= CURRENT_DATE-60)
  ORDER BY j.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spautorepair_job_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericautorepairjobs SET genericcustomerid=(_d->>'genericcustomerid')::int, vehiclemake=COALESCE(_d->>'vehiclemake',vehiclemake), vehiclemodel=COALESCE(_d->>'vehiclemodel',vehiclemodel), vehicleyear=(_d->>'vehicleyear')::int, platenumber=_d->>'platenumber', ownername=COALESCE(_d->>'ownername',ownername), ownerphone=_d->>'ownerphone', complaint=_d->>'complaint', diagnosis=_d->>'diagnosis', status=COALESCE(_d->>'status',status), estimatedcost=COALESCE((_d->>'estimatedcost')::decimal,estimatedcost), actualcost=COALESCE((_d->>'actualcost')::decimal,actualcost), laborhours=COALESCE((_d->>'laborhours')::decimal,laborhours), laborrate=COALESCE((_d->>'laborrate')::decimal,laborrate), startdate=(_d->>'startdate')::date, completiondate=(_d->>'completiondate')::date, notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericautorepairjobs(farmid,genericcustomerid,jobnumber,vehiclemake,vehiclemodel,vehicleyear,platenumber,ownername,ownerphone,complaint,diagnosis,estimatedcost,laborhours,laborrate,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'jobnumber',_d->>'vehiclemake',_d->>'vehiclemodel',(_d->>'vehicleyear')::int,_d->>'platenumber',_d->>'ownername',_d->>'ownerphone',_d->>'complaint',_d->>'diagnosis',COALESCE((_d->>'estimatedcost')::decimal,0),COALESCE((_d->>'laborhours')::decimal,0),COALESCE((_d->>'laborrate')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== TAILOR SPs =====================
CREATE OR REPLACE FUNCTION sptailor_order_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT o.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM generictailororders o
  LEFT JOIN genericcustomers c ON c.genericcustomerid=o.genericcustomerid AND c.farmid=o.farmid
  WHERE o.farmid=_f AND (o.status NOT IN ('Delivered','Cancelled') OR o.createdat >= CURRENT_DATE-60)
  ORDER BY o.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sptailor_order_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generictailororders SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', garmenttype=COALESCE(_d->>'garmenttype',garmenttype), fabricsource=_d->>'fabricsource', fabricname=_d->>'fabricname', fabriccost=COALESCE((_d->>'fabriccost')::decimal,fabriccost), quantity=COALESCE((_d->>'quantity')::int,quantity), unitprice=COALESCE((_d->>'unitprice')::decimal,unitprice), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), fittingdate=(_d->>'fittingdate')::date, duedate=(_d->>'duedate')::date, completiondate=(_d->>'completiondate')::date, status=COALESCE(_d->>'status',status), specialnotes=_d->>'specialnotes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generictailororders(farmid,genericcustomerid,ordernumber,customername,customerphone,garmenttype,fabricsource,fabricname,fabriccost,quantity,unitprice,totalprice,deposit,balance,duedate,specialnotes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'ordernumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'garmenttype','Shirt'),_d->>'fabricsource',_d->>'fabricname',COALESCE((_d->>'fabriccost')::decimal,0),COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitprice')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'duedate')::date,_d->>'specialnotes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION sptailor_measurement_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT m.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM generictailormeasurements m
  LEFT JOIN genericcustomers c ON c.genericcustomerid=m.genericcustomerid AND c.farmid=m.farmid
  WHERE m.farmid=_f ORDER BY m.customername
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sptailor_measurement_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generictailormeasurements SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', chest=(_d->>'chest')::decimal, waist=(_d->>'waist')::decimal, hips=(_d->>'hips')::decimal, shoulder=(_d->>'shoulder')::decimal, armlength=(_d->>'armlength')::decimal, inseam=(_d->>'inseam')::decimal, outseam=(_d->>'outseam')::decimal, neck=(_d->>'neck')::decimal, thigh=(_d->>'thigh')::decimal, notes=_d->>'notes', updatedat=now() WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generictailormeasurements(farmid,genericcustomerid,customername,customerphone,chest,waist,hips,shoulder,armlength,inseam,outseam,neck,thigh,notes) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',(_d->>'chest')::decimal,(_d->>'waist')::decimal,(_d->>'hips')::decimal,(_d->>'shoulder')::decimal,(_d->>'armlength')::decimal,(_d->>'inseam')::decimal,(_d->>'outseam')::decimal,(_d->>'neck')::decimal,(_d->>'thigh')::decimal,_d->>'notes') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== LAUNDRY SPs =====================
CREATE OR REPLACE FUNCTION splaundry_ticket_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT t.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericlaundrytickets t
  LEFT JOIN genericcustomers c ON c.genericcustomerid=t.genericcustomerid AND c.farmid=t.farmid
  WHERE t.farmid=_f AND (t.status NOT IN ('Delivered','Cancelled') OR t.createdat >= CURRENT_DATE-30)
  ORDER BY t.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION splaundry_ticket_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericlaundrytickets SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', servicetype=COALESCE(_d->>'servicetype',servicetype), items=COALESCE((_d->>'items')::int,items), weight=(_d->>'weight')::decimal, price=COALESCE((_d->>'price')::decimal,price), expressfee=COALESCE((_d->>'expressfee')::decimal,expressfee), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), promiseddate=(_d->>'promiseddate')::date, pickupdate=(_d->>'pickupdate')::date, status=COALESCE(_d->>'status',status), specialinstructions=_d->>'specialinstructions', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericlaundrytickets(farmid,genericcustomerid,ticketnumber,customername,customerphone,servicetype,items,weight,price,expressfee,totalprice,deposit,balance,promiseddate,specialinstructions,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'ticketnumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'servicetype','Wash & Iron'),COALESCE((_d->>'items')::int,1),(_d->>'weight')::decimal,COALESCE((_d->>'price')::decimal,0),COALESCE((_d->>'expressfee')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'promiseddate')::date,_d->>'specialinstructions',_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== FREELANCER SPs =====================
CREATE OR REPLACE FUNCTION spfreelancer_project_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT p.*, COALESCE((SELECT sum(hours) FROM genericfreelancertimelog WHERE projectid=p.id),0) as totalhours,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericfreelancerprojects p
  LEFT JOIN genericcustomers c ON c.genericcustomerid=p.genericcustomerid AND c.farmid=p.farmid
  WHERE p.farmid=_f AND (p.status NOT IN ('Completed','Cancelled') OR p.createdat >= CURRENT_DATE-90)
  ORDER BY p.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spfreelancer_project_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericfreelancerprojects SET genericcustomerid=(_d->>'genericcustomerid')::int, projectname=COALESCE(_d->>'projectname',projectname), clientname=COALESCE(_d->>'clientname',clientname), clientemail=_d->>'clientemail', clientphone=_d->>'clientphone', description=_d->>'description', projecttype=COALESCE(_d->>'projecttype',projecttype), startdate=(_d->>'startdate')::date, deadline=(_d->>'deadline')::date, completeddate=(_d->>'completeddate')::date, budget=COALESCE((_d->>'budget')::decimal,budget), amountpaid=COALESCE((_d->>'amountpaid')::decimal,amountpaid), balance=COALESCE((_d->>'balance')::decimal,balance), status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericfreelancerprojects(farmid,genericcustomerid,projectname,clientname,clientemail,clientphone,description,projecttype,startdate,deadline,budget,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'projectname',_d->>'clientname',_d->>'clientemail',_d->>'clientphone',_d->>'description',COALESCE(_d->>'projecttype','Fixed'),(_d->>'startdate')::date,(_d->>'deadline')::date,COALESCE((_d->>'budget')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== HARDWARE SPs =====================
CREATE OR REPLACE FUNCTION sphardware_quote_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT q.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM generichardwarequotes q
  LEFT JOIN genericcustomers c ON c.genericcustomerid=q.genericcustomerid AND c.farmid=q.farmid
  WHERE q.farmid=_f ORDER BY q.createdat DESC LIMIT 200
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sphardware_quote_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarequotes SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', projectdescription=_d->>'projectdescription', items=COALESCE(_d->'items',items), subtotal=COALESCE((_d->>'subtotal')::decimal,subtotal), discount=COALESCE((_d->>'discount')::decimal,discount), total=COALESCE((_d->>'total')::decimal,total), validuntil=(_d->>'validuntil')::date, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarequotes(farmid,genericcustomerid,quotenumber,customername,customerphone,projectdescription,items,subtotal,discount,total,validuntil,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'quotenumber',_d->>'customername',_d->>'customerphone',_d->>'projectdescription',COALESCE(_d->'items','[]'::jsonb),COALESCE((_d->>'subtotal')::decimal,0),COALESCE((_d->>'discount')::decimal,0),COALESCE((_d->>'total')::decimal,0),(_d->>'validuntil')::date,_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION sphardware_rental_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT r.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM generichardwarerentals r
  LEFT JOIN genericcustomers c ON c.genericcustomerid=r.genericcustomerid AND c.farmid=r.farmid
  WHERE r.farmid=_f ORDER BY r.createdat DESC LIMIT 200
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sphardware_rental_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarerentals SET genericcustomerid=(_d->>'genericcustomerid')::int, toolname=COALESCE(_d->>'toolname',toolname), customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', returndate=(_d->>'returndate')::date, actualreturndate=(_d->>'actualreturndate')::date, dailyrate=COALESCE((_d->>'dailyrate')::decimal,dailyrate), deposit=COALESCE((_d->>'deposit')::decimal,deposit), totalcharge=COALESCE((_d->>'totalcharge')::decimal,totalcharge), condition=COALESCE(_d->>'condition',condition), status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarerentals(farmid,genericcustomerid,toolname,customername,customerphone,returndate,dailyrate,deposit,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'toolname',_d->>'customername',_d->>'customerphone',(_d->>'returndate')::date,COALESCE((_d->>'dailyrate')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION sphardware_specialorder_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT o.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM generichardwarespecialorders o
  LEFT JOIN genericcustomers c ON c.genericcustomerid=o.genericcustomerid AND c.farmid=o.farmid
  WHERE o.farmid=_f ORDER BY o.createdat DESC LIMIT 200
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sphardware_specialorder_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarespecialorders SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', productdescription=_d->>'productdescription', quantity=COALESCE((_d->>'quantity')::int,quantity), estimatedcost=COALESCE((_d->>'estimatedcost')::decimal,estimatedcost), sellingprice=COALESCE((_d->>'sellingprice')::decimal,sellingprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), supplierinfo=_d->>'supplierinfo', expectedarrival=(_d->>'expectedarrival')::date, arrivaldate=(_d->>'arrivaldate')::date, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarespecialorders(farmid,genericcustomerid,customername,customerphone,productdescription,quantity,estimatedcost,sellingprice,deposit,supplierinfo,expectedarrival,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',_d->>'productdescription',COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'estimatedcost')::decimal,0),COALESCE((_d->>'sellingprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),_d->>'supplierinfo',(_d->>'expectedarrival')::date,_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- ===================== BAKERY ORDER SP =====================
CREATE OR REPLACE FUNCTION spbakery_order_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT o.*,
    c.customername AS "customerNameLinked", c.phonenumber AS "customerPhoneLinked"
  FROM genericbakerycustomorders o
  LEFT JOIN genericcustomers c ON c.genericcustomerid=o.genericcustomerid AND c.farmid=o.farmid
  WHERE o.farmid=_f AND (o.status NOT IN ('Delivered','Cancelled') OR o.createdat >= CURRENT_DATE-60)
  ORDER BY o.createdat DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbakery_order_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbakerycustomorders SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', productdescription=COALESCE(_d->>'productdescription',productdescription), category=COALESCE(_d->>'category',category), quantity=COALESCE((_d->>'quantity')::int,quantity), unitprice=COALESCE((_d->>'unitprice')::decimal,unitprice), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balancedue=COALESCE((_d->>'balancedue')::decimal,balancedue), deliverydate=(_d->>'deliverydate')::date, deliverytime=_d->>'deliverytime', status=COALESCE(_d->>'status',status), specialinstructions=_d->>'specialinstructions', deliveryaddress=_d->>'deliveryaddress', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbakerycustomorders(farmid,genericcustomerid,customername,customerphone,productdescription,category,quantity,unitprice,totalprice,deposit,balancedue,orderdate,deliverydate,deliverytime,status,specialinstructions,deliveryaddress,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',_d->>'productdescription',COALESCE(_d->>'category','Custom'),COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitprice')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balancedue')::decimal,0),CURRENT_DATE,(_d->>'deliverydate')::date,_d->>'deliverytime',COALESCE(_d->>'status','Pending'),_d->>'specialinstructions',_d->>'deliveryaddress',_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
