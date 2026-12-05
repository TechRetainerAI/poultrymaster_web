-- 562 Emma: AutoRepair + Tailor industry features

-- ===================== AUTOREPAIR =====================
CREATE TABLE IF NOT EXISTS genericautorepairjobs (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, jobnumber TEXT,
  vehiclemake TEXT, vehiclemodel TEXT, vehicleyear INT, platenumber TEXT,
  ownername TEXT, ownerphone TEXT, complaint TEXT, diagnosis TEXT,
  status TEXT NOT NULL DEFAULT 'Received', estimatedcost DECIMAL DEFAULT 0,
  actualcost DECIMAL DEFAULT 0, laborhours DECIMAL DEFAULT 0, laborrate DECIMAL DEFAULT 0,
  startdate DATE, completiondate DATE, notes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericautorepairparts (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, jobid INT NOT NULL,
  partname TEXT, partnumber TEXT, quantity INT DEFAULT 1,
  unitcost DECIMAL DEFAULT 0, totalcost DECIMAL DEFAULT 0,
  supplier TEXT, isstocked BOOLEAN DEFAULT FALSE,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION spautorepair_job_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT j.*, COALESCE((SELECT json_agg(row_to_json(p)) FROM genericautorepairparts p WHERE p.jobid=j.id),'[]'::json) as parts FROM genericautorepairjobs j WHERE j.farmid=_f AND (j.status NOT IN ('Delivered','Cancelled') OR j.createdat >= CURRENT_DATE-60) ORDER BY j.createdat DESC) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spautorepair_job_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericautorepairjobs SET vehiclemake=COALESCE(_d->>'vehiclemake',vehiclemake), vehiclemodel=COALESCE(_d->>'vehiclemodel',vehiclemodel), vehicleyear=(_d->>'vehicleyear')::int, platenumber=_d->>'platenumber', ownername=COALESCE(_d->>'ownername',ownername), ownerphone=_d->>'ownerphone', complaint=_d->>'complaint', diagnosis=_d->>'diagnosis', status=COALESCE(_d->>'status',status), estimatedcost=COALESCE((_d->>'estimatedcost')::decimal,estimatedcost), actualcost=COALESCE((_d->>'actualcost')::decimal,actualcost), laborhours=COALESCE((_d->>'laborhours')::decimal,laborhours), laborrate=COALESCE((_d->>'laborrate')::decimal,laborrate), startdate=(_d->>'startdate')::date, completiondate=(_d->>'completiondate')::date, notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericautorepairjobs(farmid,jobnumber,vehiclemake,vehiclemodel,vehicleyear,platenumber,ownername,ownerphone,complaint,diagnosis,estimatedcost,laborhours,laborrate,notes,createdby) VALUES(_f,_d->>'jobnumber',_d->>'vehiclemake',_d->>'vehiclemodel',(_d->>'vehicleyear')::int,_d->>'platenumber',_d->>'ownername',_d->>'ownerphone',_d->>'complaint',_d->>'diagnosis',COALESCE((_d->>'estimatedcost')::decimal,0),COALESCE((_d->>'laborhours')::decimal,0),COALESCE((_d->>'laborrate')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spautorepair_job_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericautorepairparts WHERE jobid=_id AND farmid=_f; DELETE FROM genericautorepairjobs WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spautorepair_part_save(_f text, _id int, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericautorepairparts SET partname=COALESCE(_d->>'partname',partname), partnumber=_d->>'partnumber', quantity=COALESCE((_d->>'quantity')::int,quantity), unitcost=COALESCE((_d->>'unitcost')::decimal,unitcost), totalcost=COALESCE((_d->>'totalcost')::decimal,totalcost), supplier=_d->>'supplier' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericautorepairparts(farmid,jobid,partname,partnumber,quantity,unitcost,totalcost,supplier) VALUES(_f,(_d->>'jobid')::int,_d->>'partname',_d->>'partnumber',COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitcost')::decimal,0),COALESCE((_d->>'totalcost')::decimal,0),_d->>'supplier') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spautorepair_part_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericautorepairparts WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spautorepair_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'activeJobs', COALESCE((SELECT count(*) FROM genericautorepairjobs WHERE farmid=_f AND status NOT IN ('Delivered','Cancelled')),0),
  'completedThisMonth', COALESCE((SELECT count(*) FROM genericautorepairjobs WHERE farmid=_f AND status='Delivered' AND completiondate >= date_trunc('month',CURRENT_DATE)),0),
  'waitingParts', COALESCE((SELECT count(*) FROM genericautorepairjobs WHERE farmid=_f AND status='WaitingParts'),0),
  'todayReceived', COALESCE((SELECT count(*) FROM genericautorepairjobs WHERE farmid=_f AND createdat::date=CURRENT_DATE),0),
  'monthlyRevenue', COALESCE((SELECT sum(actualcost+laborhours*laborrate) FROM genericautorepairjobs WHERE farmid=_f AND status='Delivered' AND completiondate >= date_trunc('month',CURRENT_DATE)),0),
  'monthlyPartsCost', COALESCE((SELECT sum(p.totalcost) FROM genericautorepairparts p JOIN genericautorepairjobs j ON j.id=p.jobid WHERE j.farmid=_f AND j.status='Delivered' AND j.completiondate >= date_trunc('month',CURRENT_DATE)),0),
  'monthlyLaborRevenue', COALESCE((SELECT sum(laborhours*laborrate) FROM genericautorepairjobs WHERE farmid=_f AND status='Delivered' AND completiondate >= date_trunc('month',CURRENT_DATE)),0),
  'avgCompletionDays', COALESCE((SELECT round(avg(completiondate-startdate)) FROM genericautorepairjobs WHERE farmid=_f AND status='Delivered' AND startdate IS NOT NULL AND completiondate IS NOT NULL AND completiondate >= CURRENT_DATE-90),0)
) INTO _r; RETURN _r; END; $$;

CREATE OR REPLACE FUNCTION spautorepair_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'jobsByStatus', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT status, count(*) as count FROM genericautorepairjobs WHERE farmid=_f AND createdat::date BETWEEN _a AND _z GROUP BY status) r),'[]'::json),
  'totalRevenue', COALESCE((SELECT sum(actualcost+laborhours*laborrate) FROM genericautorepairjobs WHERE farmid=_f AND status='Delivered' AND completiondate BETWEEN _a AND _z),0)
); END; $$;

-- ===================== TAILOR =====================
CREATE TABLE IF NOT EXISTS generictailororders (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, ordernumber TEXT,
  customername TEXT, customerphone TEXT, garmenttype TEXT DEFAULT 'Shirt',
  fabricsource TEXT DEFAULT 'Customer', fabricname TEXT, fabriccost DECIMAL DEFAULT 0,
  quantity INT DEFAULT 1, unitprice DECIMAL DEFAULT 0, totalprice DECIMAL DEFAULT 0,
  deposit DECIMAL DEFAULT 0, balance DECIMAL DEFAULT 0,
  orderdate DATE DEFAULT CURRENT_DATE, fittingdate DATE, duedate DATE, completiondate DATE,
  status TEXT NOT NULL DEFAULT 'Measuring', specialnotes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS generictailormeasurements (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  customername TEXT, customerphone TEXT,
  chest DECIMAL, waist DECIMAL, hips DECIMAL, shoulder DECIMAL,
  armlength DECIMAL, inseam DECIMAL, outseam DECIMAL, neck DECIMAL, thigh DECIMAL,
  notes TEXT, createdat TIMESTAMPTZ NOT NULL DEFAULT now(), updatedat TIMESTAMPTZ DEFAULT now()
);

CREATE OR REPLACE FUNCTION sptailor_order_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM generictailororders WHERE farmid=_f AND (status NOT IN ('Delivered','Cancelled') OR createdat >= CURRENT_DATE-60) ORDER BY createdat DESC) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sptailor_order_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generictailororders SET customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', garmenttype=COALESCE(_d->>'garmenttype',garmenttype), fabricsource=_d->>'fabricsource', fabricname=_d->>'fabricname', fabriccost=COALESCE((_d->>'fabriccost')::decimal,fabriccost), quantity=COALESCE((_d->>'quantity')::int,quantity), unitprice=COALESCE((_d->>'unitprice')::decimal,unitprice), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), fittingdate=(_d->>'fittingdate')::date, duedate=(_d->>'duedate')::date, completiondate=(_d->>'completiondate')::date, status=COALESCE(_d->>'status',status), specialnotes=_d->>'specialnotes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generictailororders(farmid,ordernumber,customername,customerphone,garmenttype,fabricsource,fabricname,fabriccost,quantity,unitprice,totalprice,deposit,balance,duedate,specialnotes,createdby) VALUES(_f,_d->>'ordernumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'garmenttype','Shirt'),_d->>'fabricsource',_d->>'fabricname',COALESCE((_d->>'fabriccost')::decimal,0),COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitprice')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'duedate')::date,_d->>'specialnotes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION sptailor_order_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM generictailororders WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION sptailor_measurement_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM generictailormeasurements WHERE farmid=_f ORDER BY customername) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION sptailor_measurement_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generictailormeasurements SET customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', chest=(_d->>'chest')::decimal, waist=(_d->>'waist')::decimal, hips=(_d->>'hips')::decimal, shoulder=(_d->>'shoulder')::decimal, armlength=(_d->>'armlength')::decimal, inseam=(_d->>'inseam')::decimal, outseam=(_d->>'outseam')::decimal, neck=(_d->>'neck')::decimal, thigh=(_d->>'thigh')::decimal, notes=_d->>'notes', updatedat=now() WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generictailormeasurements(farmid,customername,customerphone,chest,waist,hips,shoulder,armlength,inseam,outseam,neck,thigh,notes) VALUES(_f,_d->>'customername',_d->>'customerphone',(_d->>'chest')::decimal,(_d->>'waist')::decimal,(_d->>'hips')::decimal,(_d->>'shoulder')::decimal,(_d->>'armlength')::decimal,(_d->>'inseam')::decimal,(_d->>'outseam')::decimal,(_d->>'neck')::decimal,(_d->>'thigh')::decimal,_d->>'notes') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION sptailor_measurement_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM generictailormeasurements WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION sptailor_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'activeOrders', COALESCE((SELECT count(*) FROM generictailororders WHERE farmid=_f AND status NOT IN ('Delivered','Cancelled')),0),
  'readyForPickup', COALESCE((SELECT count(*) FROM generictailororders WHERE farmid=_f AND status='Ready'),0),
  'overdueOrders', COALESCE((SELECT count(*) FROM generictailororders WHERE farmid=_f AND status NOT IN ('Delivered','Cancelled','Ready') AND duedate < CURRENT_DATE),0),
  'monthlyRevenue', COALESCE((SELECT sum(totalprice) FROM generictailororders WHERE farmid=_f AND status='Delivered' AND completiondate >= date_trunc('month',CURRENT_DATE)),0),
  'monthlyOrders', COALESCE((SELECT count(*) FROM generictailororders WHERE farmid=_f AND createdat >= date_trunc('month',CURRENT_DATE)),0),
  'pendingDeposits', COALESCE((SELECT sum(balance) FROM generictailororders WHERE farmid=_f AND status NOT IN ('Delivered','Cancelled') AND balance > 0),0),
  'avgTurnaroundDays', COALESCE((SELECT round(avg(completiondate-orderdate)) FROM generictailororders WHERE farmid=_f AND status='Delivered' AND completiondate IS NOT NULL AND completiondate >= CURRENT_DATE-90),0),
  'topGarmentType', (SELECT garmenttype FROM generictailororders WHERE farmid=_f AND createdat >= CURRENT_DATE-30 GROUP BY garmenttype ORDER BY count(*) DESC LIMIT 1)
) INTO _r; RETURN _r; END; $$;

CREATE OR REPLACE FUNCTION sptailor_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'ordersByGarment', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT garmenttype, count(*) as count, sum(totalprice) as revenue FROM generictailororders WHERE farmid=_f AND orderdate BETWEEN _a AND _z GROUP BY garmenttype ORDER BY revenue DESC) r),'[]'::json),
  'ordersByStatus', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT status, count(*) as count FROM generictailororders WHERE farmid=_f AND orderdate BETWEEN _a AND _z GROUP BY status) r),'[]'::json)
); END; $$;
