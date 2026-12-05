-- 561 Emma: Barbershop + Salon industry features
-- Tables + CRUD SPs + dashboard + report for each

-- ===================== BARBERSHOP =====================
CREATE TABLE IF NOT EXISTS genericbarbershopservices (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  servicename TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Haircut',
  duration INT NOT NULL DEFAULT 30, price DECIMAL NOT NULL DEFAULT 0,
  description TEXT, isactive BOOLEAN NOT NULL DEFAULT TRUE,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericbarbershopappointments (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  customername TEXT, customerphone TEXT, serviceid INT,
  appointmentdate DATE, appointmenttime TIME, chairnumber INT,
  status TEXT NOT NULL DEFAULT 'Scheduled', notes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericbarbershopwalkins (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  customername TEXT, serviceid INT, chairnumber INT,
  starttime TIMESTAMPTZ DEFAULT now(), endtime TIMESTAMPTZ,
  amountcharged DECIMAL NOT NULL DEFAULT 0, tip DECIMAL NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Waiting', notes TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION spbarbershop_service_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericbarbershopservices WHERE farmid=_f ORDER BY category,servicename) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_service_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopservices SET servicename=COALESCE(_d->>'servicename',servicename), category=COALESCE(_d->>'category',category), duration=COALESCE((_d->>'duration')::int,duration), price=COALESCE((_d->>'price')::decimal,price), description=_d->>'description', isactive=COALESCE((_d->>'isactive')::boolean,isactive) WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopservices(farmid,servicename,category,duration,price,description) VALUES(_f,_d->>'servicename',COALESCE(_d->>'category','Haircut'),COALESCE((_d->>'duration')::int,30),COALESCE((_d->>'price')::decimal,0),_d->>'description') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_service_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericbarbershopservices WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_appointment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT a.*, s.servicename, s.price as serviceprice FROM genericbarbershopappointments a LEFT JOIN genericbarbershopservices s ON s.id=a.serviceid WHERE a.farmid=_f AND (a.appointmentdate >= CURRENT_DATE - 7 OR a.status IN ('Scheduled','InProgress')) ORDER BY a.appointmentdate DESC, a.appointmenttime) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopappointments SET customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', serviceid=(_d->>'serviceid')::int, appointmentdate=(_d->>'appointmentdate')::date, appointmenttime=(_d->>'appointmenttime')::time, chairnumber=(_d->>'chairnumber')::int, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopappointments(farmid,customername,customerphone,serviceid,appointmentdate,appointmenttime,chairnumber,status,notes,createdby) VALUES(_f,_d->>'customername',_d->>'customerphone',(_d->>'serviceid')::int,(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,(_d->>'chairnumber')::int,COALESCE(_d->>'status','Scheduled'),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_appointment_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericbarbershopappointments WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_walkin_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT w.*, s.servicename, s.price as serviceprice FROM genericbarbershopwalkins w LEFT JOIN genericbarbershopservices s ON s.id=w.serviceid WHERE w.farmid=_f AND w.createdat::date = CURRENT_DATE ORDER BY w.createdat DESC) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_walkin_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopwalkins SET customername=COALESCE(_d->>'customername',customername), serviceid=(_d->>'serviceid')::int, chairnumber=(_d->>'chairnumber')::int, amountcharged=COALESCE((_d->>'amountcharged')::decimal,amountcharged), tip=COALESCE((_d->>'tip')::decimal,tip), status=COALESCE(_d->>'status',status), endtime=CASE WHEN _d->>'status'='Completed' THEN now() ELSE endtime END, notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopwalkins(farmid,customername,serviceid,chairnumber,amountcharged,tip,notes) VALUES(_f,_d->>'customername',(_d->>'serviceid')::int,(_d->>'chairnumber')::int,COALESCE((_d->>'amountcharged')::decimal,0),COALESCE((_d->>'tip')::decimal,0),_d->>'notes') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_walkin_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericbarbershopwalkins WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'todayAppointments', COALESCE((SELECT count(*) FROM genericbarbershopappointments WHERE farmid=_f AND appointmentdate=CURRENT_DATE),0),
  'todayWalkins', COALESCE((SELECT count(*) FROM genericbarbershopwalkins WHERE farmid=_f AND createdat::date=CURRENT_DATE),0),
  'todayRevenue', COALESCE((SELECT sum(amountcharged) FROM genericbarbershopwalkins WHERE farmid=_f AND createdat::date=CURRENT_DATE AND status='Completed'),0) + COALESCE((SELECT sum(s.price) FROM genericbarbershopappointments a JOIN genericbarbershopservices s ON s.id=a.serviceid WHERE a.farmid=_f AND a.appointmentdate=CURRENT_DATE AND a.status='Completed'),0),
  'todayTips', COALESCE((SELECT sum(tip) FROM genericbarbershopwalkins WHERE farmid=_f AND createdat::date=CURRENT_DATE),0),
  'activeServices', COALESCE((SELECT count(*) FROM genericbarbershopservices WHERE farmid=_f AND isactive),0),
  'avgServiceDuration', COALESCE((SELECT round(avg(duration)) FROM genericbarbershopservices WHERE farmid=_f AND isactive),0),
  'completedToday', COALESCE((SELECT count(*) FROM genericbarbershopappointments WHERE farmid=_f AND appointmentdate=CURRENT_DATE AND status='Completed'),0) + COALESCE((SELECT count(*) FROM genericbarbershopwalkins WHERE farmid=_f AND createdat::date=CURRENT_DATE AND status='Completed'),0),
  'cancelledToday', COALESCE((SELECT count(*) FROM genericbarbershopappointments WHERE farmid=_f AND appointmentdate=CURRENT_DATE AND status IN ('Cancelled','NoShow')),0)
) INTO _r; RETURN _r; END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'serviceBreakdown', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT s.servicename, count(*) as count, sum(s.price) as revenue FROM genericbarbershopappointments a JOIN genericbarbershopservices s ON s.id=a.serviceid WHERE a.farmid=_f AND a.appointmentdate BETWEEN _a AND _z AND a.status='Completed' GROUP BY s.servicename ORDER BY revenue DESC) r),'[]'::json),
  'dailyRevenue', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT d::date as date, COALESCE((SELECT count(*) FROM genericbarbershopappointments WHERE farmid=_f AND appointmentdate=d::date AND status='Completed'),0) as appointments, COALESCE((SELECT count(*) FROM genericbarbershopwalkins WHERE farmid=_f AND createdat::date=d::date AND status='Completed'),0) as walkins FROM generate_series(_a,_z,'1 day') d ORDER BY d) r),'[]'::json)
); END; $$;

-- ===================== SALON =====================
CREATE TABLE IF NOT EXISTS genericsalontreatments (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  treatmentname TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Hair',
  duration INT NOT NULL DEFAULT 60, price DECIMAL NOT NULL DEFAULT 0,
  description TEXT, isactive BOOLEAN NOT NULL DEFAULT TRUE,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericsalonappointments (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  clientname TEXT, clientphone TEXT, treatmentid INT,
  stylistname TEXT, appointmentdate DATE, appointmenttime TIME,
  status TEXT NOT NULL DEFAULT 'Booked', specialrequests TEXT, notes TEXT,
  createdby TEXT, createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericsalonstylists (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  fullname TEXT NOT NULL, phone TEXT, specialties TEXT,
  hiredate DATE, isactive BOOLEAN NOT NULL DEFAULT TRUE, notes TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION spsalon_treatment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericsalontreatments WHERE farmid=_f ORDER BY category,treatmentname) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spsalon_treatment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericsalontreatments SET treatmentname=COALESCE(_d->>'treatmentname',treatmentname), category=COALESCE(_d->>'category',category), duration=COALESCE((_d->>'duration')::int,duration), price=COALESCE((_d->>'price')::decimal,price), description=_d->>'description', isactive=COALESCE((_d->>'isactive')::boolean,isactive) WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericsalontreatments(farmid,treatmentname,category,duration,price,description) VALUES(_f,_d->>'treatmentname',COALESCE(_d->>'category','Hair'),COALESCE((_d->>'duration')::int,60),COALESCE((_d->>'price')::decimal,0),_d->>'description') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spsalon_treatment_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericsalontreatments WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spsalon_appointment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT a.*, t.treatmentname, t.price as treatmentprice FROM genericsalonappointments a LEFT JOIN genericsalontreatments t ON t.id=a.treatmentid WHERE a.farmid=_f AND (a.appointmentdate >= CURRENT_DATE - 7 OR a.status IN ('Booked','Confirmed','InProgress')) ORDER BY a.appointmentdate DESC, a.appointmenttime) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spsalon_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericsalonappointments SET clientname=COALESCE(_d->>'clientname',clientname), clientphone=_d->>'clientphone', treatmentid=(_d->>'treatmentid')::int, stylistname=_d->>'stylistname', appointmentdate=(_d->>'appointmentdate')::date, appointmenttime=(_d->>'appointmenttime')::time, status=COALESCE(_d->>'status',status), specialrequests=_d->>'specialrequests', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericsalonappointments(farmid,clientname,clientphone,treatmentid,stylistname,appointmentdate,appointmenttime,status,specialrequests,notes,createdby) VALUES(_f,_d->>'clientname',_d->>'clientphone',(_d->>'treatmentid')::int,_d->>'stylistname',(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,COALESCE(_d->>'status','Booked'),_d->>'specialrequests',_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spsalon_appointment_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericsalonappointments WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spsalon_stylist_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericsalonstylists WHERE farmid=_f ORDER BY fullname) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spsalon_stylist_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericsalonstylists SET fullname=COALESCE(_d->>'fullname',fullname), phone=_d->>'phone', specialties=_d->>'specialties', hiredate=(_d->>'hiredate')::date, isactive=COALESCE((_d->>'isactive')::boolean,isactive), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericsalonstylists(farmid,fullname,phone,specialties,hiredate,notes) VALUES(_f,_d->>'fullname',_d->>'phone',_d->>'specialties',(_d->>'hiredate')::date,_d->>'notes') RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spsalon_stylist_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericsalonstylists WHERE id=_id AND farmid=_f; END; $$;

CREATE OR REPLACE FUNCTION spsalon_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'todayAppointments', COALESCE((SELECT count(*) FROM genericsalonappointments WHERE farmid=_f AND appointmentdate=CURRENT_DATE),0),
  'completedToday', COALESCE((SELECT count(*) FROM genericsalonappointments WHERE farmid=_f AND appointmentdate=CURRENT_DATE AND status='Completed'),0),
  'cancelledToday', COALESCE((SELECT count(*) FROM genericsalonappointments WHERE farmid=_f AND appointmentdate=CURRENT_DATE AND status IN ('Cancelled','NoShow')),0),
  'todayRevenue', COALESCE((SELECT sum(t.price) FROM genericsalonappointments a JOIN genericsalontreatments t ON t.id=a.treatmentid WHERE a.farmid=_f AND a.appointmentdate=CURRENT_DATE AND a.status='Completed'),0),
  'activeTreatments', COALESCE((SELECT count(*) FROM genericsalontreatments WHERE farmid=_f AND isactive),0),
  'activeStylists', COALESCE((SELECT count(*) FROM genericsalonstylists WHERE farmid=_f AND isactive),0),
  'upcomingThisWeek', COALESCE((SELECT count(*) FROM genericsalonappointments WHERE farmid=_f AND appointmentdate BETWEEN CURRENT_DATE AND CURRENT_DATE+7 AND status IN ('Booked','Confirmed')),0),
  'topTreatment', (SELECT t.treatmentname FROM genericsalonappointments a JOIN genericsalontreatments t ON t.id=a.treatmentid WHERE a.farmid=_f AND a.appointmentdate >= CURRENT_DATE-30 AND a.status='Completed' GROUP BY t.treatmentname ORDER BY count(*) DESC LIMIT 1)
) INTO _r; RETURN _r; END; $$;

CREATE OR REPLACE FUNCTION spsalon_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'treatmentBreakdown', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT t.treatmentname, count(*) as count, sum(t.price) as revenue FROM genericsalonappointments a JOIN genericsalontreatments t ON t.id=a.treatmentid WHERE a.farmid=_f AND a.appointmentdate BETWEEN _a AND _z AND a.status='Completed' GROUP BY t.treatmentname ORDER BY revenue DESC) r),'[]'::json),
  'stylistPerformance', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT a.stylistname, count(*) as count, sum(t.price) as revenue FROM genericsalonappointments a JOIN genericsalontreatments t ON t.id=a.treatmentid WHERE a.farmid=_f AND a.appointmentdate BETWEEN _a AND _z AND a.status='Completed' AND a.stylistname IS NOT NULL GROUP BY a.stylistname ORDER BY revenue DESC) r),'[]'::json)
); END; $$;
