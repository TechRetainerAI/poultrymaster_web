-- 746 Emma: Barbershop membership subscriptions
-- Monthly plans with visit limits. Checked at checkout.

-- Membership plans (defined by admin)
CREATE TABLE IF NOT EXISTS genericbarbershopmembershipplans (
  id              SERIAL PRIMARY KEY,
  farmid          TEXT NOT NULL,
  planname        TEXT NOT NULL,
  description     TEXT,
  price           DECIMAL NOT NULL DEFAULT 0,
  perioddays      INT NOT NULL DEFAULT 30,
  visitlimit      INT,  -- NULL = unlimited
  includedservices TEXT, -- JSON array of service IDs, NULL = all services
  isactive        BOOLEAN NOT NULL DEFAULT TRUE,
  createdat       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Customer memberships (active subscriptions)
CREATE TABLE IF NOT EXISTS genericbarbershopmemberships (
  id              SERIAL PRIMARY KEY,
  farmid          TEXT NOT NULL,
  genericcustomerid INT NOT NULL,
  planid          INT NOT NULL REFERENCES genericbarbershopmembershipplans(id),
  startdate       DATE NOT NULL DEFAULT CURRENT_DATE,
  enddate         DATE NOT NULL,
  visitsused      INT NOT NULL DEFAULT 0,
  status          TEXT NOT NULL DEFAULT 'Active', -- Active, Expired, Cancelled
  notes           TEXT,
  createdat       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updatedat       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Plan CRUD
CREATE OR REPLACE FUNCTION spbarbershop_membership_plan_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT * FROM genericbarbershopmembershipplans WHERE farmid=_f ORDER BY planname
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_membership_plan_save(_f text, _id int, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopmembershipplans SET
      planname=COALESCE(_d->>'planname', planname),
      description=_d->>'description',
      price=COALESCE((_d->>'price')::decimal, price),
      perioddays=COALESCE((_d->>'perioddays')::int, perioddays),
      visitlimit=(_d->>'visitlimit')::int,
      includedservices=_d->>'includedservices',
      isactive=COALESCE((_d->>'isactive')::boolean, isactive)
    WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopmembershipplans(farmid, planname, description, price, perioddays, visitlimit, includedservices, isactive)
    VALUES(_f, _d->>'planname', _d->>'description', COALESCE((_d->>'price')::decimal,0), COALESCE((_d->>'perioddays')::int,30), (_d->>'visitlimit')::int, _d->>'includedservices', COALESCE((_d->>'isactive')::boolean, TRUE))
    RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_membership_plan_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericbarbershopmembershipplans WHERE id=_id AND farmid=_f; END; $$;

-- Membership CRUD
CREATE OR REPLACE FUNCTION spbarbershop_membership_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (
  SELECT m.*, p.planname, p.price as planprice, p.visitlimit, p.perioddays,
         c.customername, c.phonenumber,
         CASE WHEN m.enddate < CURRENT_DATE THEN 'Expired'
              WHEN p.visitlimit IS NOT NULL AND m.visitsused >= p.visitlimit THEN 'Exhausted'
              ELSE m.status END as effectivestatus,
         CASE WHEN p.visitlimit IS NOT NULL THEN p.visitlimit - m.visitsused ELSE NULL END as visitsremaining
  FROM genericbarbershopmemberships m
  JOIN genericbarbershopmembershipplans p ON p.id=m.planid
  JOIN genericcustomers c ON c.genericcustomerid=m.genericcustomerid AND c.farmid=m.farmid
  WHERE m.farmid=_f
  ORDER BY m.enddate DESC
) r),'[]'::json); END; $$;

CREATE OR REPLACE FUNCTION spbarbershop_membership_save(_f text, _id int, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _plan record;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopmemberships SET
      planid=COALESCE((_d->>'planid')::int, planid),
      startdate=COALESCE((_d->>'startdate')::date, startdate),
      enddate=COALESCE((_d->>'enddate')::date, enddate),
      status=COALESCE(_d->>'status', status),
      notes=_d->>'notes',
      updatedat=now()
    WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    SELECT * INTO _plan FROM genericbarbershopmembershipplans WHERE id=(_d->>'planid')::int AND farmid=_f;
    INSERT INTO genericbarbershopmemberships(farmid, genericcustomerid, planid, startdate, enddate, notes)
    VALUES(_f, (_d->>'genericcustomerid')::int, (_d->>'planid')::int,
           COALESCE((_d->>'startdate')::date, CURRENT_DATE),
           COALESCE((_d->>'enddate')::date, CURRENT_DATE + COALESCE(_plan.perioddays, 30)),
           _d->>'notes')
    RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;

-- Check if a customer has an active membership (called at checkout)
CREATE OR REPLACE FUNCTION spbarbershop_membership_check(_f text, _cid int) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN
  SELECT json_build_object(
    'hasMembership', TRUE,
    'membershipId', m.id,
    'planname', p.planname,
    'enddate', m.enddate,
    'visitlimit', p.visitlimit,
    'visitsused', m.visitsused,
    'visitsremaining', CASE WHEN p.visitlimit IS NOT NULL THEN p.visitlimit - m.visitsused ELSE NULL END,
    'includedservices', p.includedservices,
    'isValid', m.enddate >= CURRENT_DATE AND (p.visitlimit IS NULL OR m.visitsused < p.visitlimit)
  ) INTO _r
  FROM genericbarbershopmemberships m
  JOIN genericbarbershopmembershipplans p ON p.id=m.planid
  WHERE m.farmid=_f AND m.genericcustomerid=_cid AND m.status='Active' AND m.enddate >= CURRENT_DATE
  ORDER BY
    CASE WHEN p.visitlimit IS NULL OR m.visitsused < p.visitlimit THEN 0 ELSE 1 END,
    m.id DESC
  LIMIT 1;

  IF _r IS NULL THEN
    _r := json_build_object('hasMembership', FALSE);
  END IF;
  RETURN _r;
END; $$;

-- Use a visit (called after checkout for a member)
CREATE OR REPLACE FUNCTION spbarbershop_membership_use_visit(_f text, _mid int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  UPDATE genericbarbershopmemberships SET visitsused=visitsused+1, updatedat=now() WHERE id=_mid AND farmid=_f;
END; $$;
