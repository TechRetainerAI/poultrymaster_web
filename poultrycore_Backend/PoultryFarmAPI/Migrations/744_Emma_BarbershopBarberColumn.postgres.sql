-- 744 Emma: Add staffid (barber) column to barbershop walkins and appointments
-- Proper barber tracking instead of parsing sale notes.

ALTER TABLE genericbarbershopwalkins      ADD COLUMN IF NOT EXISTS staffid INT;
ALTER TABLE genericbarbershopappointments ADD COLUMN IF NOT EXISTS staffid INT;

-- Update walkin list to include barber name from generic staff
CREATE OR REPLACE FUNCTION spbarbershop_walkin_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT w.*, s.servicename, s.price as serviceprice,
         c.customername as "customerNameLinked", c.phonenumber as "customerPhoneLinked",
         CASE WHEN st.genericstaffid IS NOT NULL THEN st.firstname || ' ' || st.lastname ELSE NULL END as "barberName"
  FROM genericbarbershopwalkins w
  LEFT JOIN genericbarbershopservices s ON s.id=w.serviceid
  LEFT JOIN genericcustomers c ON c.genericcustomerid=w.genericcustomerid AND c.farmid=w.farmid
  LEFT JOIN genericstaff st ON st.genericstaffid=w.staffid AND st.farmid=w.farmid
  WHERE w.farmid=_f AND w.createdat::date >= CURRENT_DATE - 30
  ORDER BY w.createdat DESC
) r),'[]'::json); END; $$;

-- Update walkin save to include staffid
CREATE OR REPLACE FUNCTION spbarbershop_walkin_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopwalkins SET
      customername=COALESCE(_d->>'customername',customername),
      genericcustomerid=(_d->>'genericcustomerid')::int,
      serviceid=(_d->>'serviceid')::int,
      chairnumber=(_d->>'chairnumber')::int,
      staffid=(_d->>'staffid')::int,
      amountcharged=COALESCE((_d->>'amountcharged')::decimal,amountcharged),
      tip=COALESCE((_d->>'tip')::decimal,tip),
      status=COALESCE(_d->>'status',status),
      endtime=CASE WHEN _d->>'status'='Completed' THEN now() ELSE endtime END,
      notes=_d->>'notes'
    WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopwalkins(farmid,customername,genericcustomerid,serviceid,chairnumber,staffid,amountcharged,tip,notes)
    VALUES(_f,_d->>'customername',(_d->>'genericcustomerid')::int,(_d->>'serviceid')::int,(_d->>'chairnumber')::int,(_d->>'staffid')::int,COALESCE((_d->>'amountcharged')::decimal,0),COALESCE((_d->>'tip')::decimal,0),_d->>'notes')
    RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- Update appointment list to include barber name
CREATE OR REPLACE FUNCTION spbarbershop_appointment_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT a.*, s.servicename, s.price as serviceprice,
         c.customername as "customerNameLinked", c.phonenumber as "customerPhoneLinked",
         CASE WHEN st.genericstaffid IS NOT NULL THEN st.firstname || ' ' || st.lastname ELSE NULL END as "barberName"
  FROM genericbarbershopappointments a
  LEFT JOIN genericbarbershopservices s ON s.id=a.serviceid
  LEFT JOIN genericcustomers c ON c.genericcustomerid=a.genericcustomerid AND c.farmid=a.farmid
  LEFT JOIN genericstaff st ON st.genericstaffid=a.staffid AND st.farmid=a.farmid
  WHERE a.farmid=_f AND (a.appointmentdate >= CURRENT_DATE - 7 OR a.status IN ('Scheduled','InProgress'))
  ORDER BY a.appointmentdate DESC, a.appointmenttime
) r),'[]'::json); END; $$;

-- Update appointment save to include staffid
CREATE OR REPLACE FUNCTION spbarbershop_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopappointments SET
      customername=COALESCE(_d->>'customername',customername),
      genericcustomerid=(_d->>'genericcustomerid')::int,
      customerphone=_d->>'customerphone',
      serviceid=(_d->>'serviceid')::int,
      staffid=(_d->>'staffid')::int,
      appointmentdate=(_d->>'appointmentdate')::date,
      appointmenttime=(_d->>'appointmenttime')::time,
      chairnumber=(_d->>'chairnumber')::int,
      status=COALESCE(_d->>'status',status),
      notes=_d->>'notes'
    WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopappointments(farmid,customername,genericcustomerid,customerphone,serviceid,staffid,appointmentdate,appointmenttime,chairnumber,status,notes,createdby)
    VALUES(_f,_d->>'customername',(_d->>'genericcustomerid')::int,_d->>'customerphone',(_d->>'serviceid')::int,(_d->>'staffid')::int,(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,(_d->>'chairnumber')::int,COALESCE(_d->>'status','Scheduled'),_d->>'notes',_b)
    RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
