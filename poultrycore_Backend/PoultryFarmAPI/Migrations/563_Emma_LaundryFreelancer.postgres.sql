-- 563 Emma: Laundry + Freelancer industry features

-- ===================== LAUNDRY =====================
CREATE TABLE IF NOT EXISTS genericlaundrytickets (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, ticketnumber TEXT,
  customername TEXT, customerphone TEXT, servicetype TEXT DEFAULT 'Wash & Iron',
  items INT DEFAULT 1, weight DECIMAL, price DECIMAL DEFAULT 0,
  expressfee DECIMAL DEFAULT 0, totalprice DECIMAL DEFAULT 0,
  deposit DECIMAL DEFAULT 0, balance DECIMAL DEFAULT 0,
  dropoffdate DATE DEFAULT CURRENT_DATE, dropofftime TIME,
  promiseddate DATE, promisedtime TIME, pickupdate DATE,
  status TEXT NOT NULL DEFAULT 'Received', specialinstructions TEXT, notes TEXT,
  createdby TEXT, createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericlaundrypricing (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL,
  servicetype TEXT, itemtype TEXT DEFAULT 'Per Item',
  price DECIMAL DEFAULT 0, expressmultiplier DECIMAL DEFAULT 1.5,
  isactive BOOLEAN DEFAULT TRUE, createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION splaundry_ticket_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericlaundrytickets WHERE farmid=_f AND (status NOT IN ('Delivered','Cancelled') OR createdat >= CURRENT_DATE-30) ORDER BY createdat DESC) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION splaundry_ticket_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericlaundrytickets SET customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', servicetype=COALESCE(_d->>'servicetype',servicetype), items=COALESCE((_d->>'items')::int,items), weight=(_d->>'weight')::decimal, price=COALESCE((_d->>'price')::decimal,price), expressfee=COALESCE((_d->>'expressfee')::decimal,expressfee), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), promiseddate=(_d->>'promiseddate')::date, pickupdate=(_d->>'pickupdate')::date, status=COALESCE(_d->>'status',status), specialinstructions=_d->>'specialinstructions', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericlaundrytickets(farmid,ticketnumber,customername,customerphone,servicetype,items,weight,price,expressfee,totalprice,deposit,balance,promiseddate,specialinstructions,notes,createdby) VALUES(_f,_d->>'ticketnumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'servicetype','Wash & Iron'),COALESCE((_d->>'items')::int,1),(_d->>'weight')::decimal,COALESCE((_d->>'price')::decimal,0),COALESCE((_d->>'expressfee')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'promiseddate')::date,_d->>'specialinstructions',_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION splaundry_ticket_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericlaundrytickets WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION splaundry_pricing_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT * FROM genericlaundrypricing WHERE farmid=_f ORDER BY servicetype) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION splaundry_pricing_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericlaundrypricing SET servicetype=COALESCE(_d->>'servicetype',servicetype), itemtype=COALESCE(_d->>'itemtype',itemtype), price=COALESCE((_d->>'price')::decimal,price), expressmultiplier=COALESCE((_d->>'expressmultiplier')::decimal,expressmultiplier), isactive=COALESCE((_d->>'isactive')::boolean,isactive) WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericlaundrypricing(farmid,servicetype,itemtype,price,expressmultiplier) VALUES(_f,_d->>'servicetype',COALESCE(_d->>'itemtype','Per Item'),COALESCE((_d->>'price')::decimal,0),COALESCE((_d->>'expressmultiplier')::decimal,1.5)) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION splaundry_pricing_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericlaundrypricing WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION splaundry_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'todayReceived', COALESCE((SELECT count(*) FROM genericlaundrytickets WHERE farmid=_f AND dropoffdate=CURRENT_DATE),0),
  'inProgress', COALESCE((SELECT count(*) FROM genericlaundrytickets WHERE farmid=_f AND status IN ('Washing','Drying','Ironing')),0),
  'readyForPickup', COALESCE((SELECT count(*) FROM genericlaundrytickets WHERE farmid=_f AND status='Ready'),0),
  'deliveredToday', COALESCE((SELECT count(*) FROM genericlaundrytickets WHERE farmid=_f AND status='Delivered' AND pickupdate=CURRENT_DATE),0),
  'todayRevenue', COALESCE((SELECT sum(totalprice) FROM genericlaundrytickets WHERE farmid=_f AND status='Delivered' AND pickupdate=CURRENT_DATE),0),
  'pendingBalance', COALESCE((SELECT sum(balance) FROM genericlaundrytickets WHERE farmid=_f AND status NOT IN ('Delivered','Cancelled') AND balance>0),0),
  'avgTurnaroundDays', COALESCE((SELECT round(avg(pickupdate-dropoffdate)) FROM genericlaundrytickets WHERE farmid=_f AND status='Delivered' AND pickupdate IS NOT NULL AND pickupdate >= CURRENT_DATE-90),0),
  'overdueTickets', COALESCE((SELECT count(*) FROM genericlaundrytickets WHERE farmid=_f AND status NOT IN ('Ready','Delivered','Cancelled') AND promiseddate < CURRENT_DATE),0)
) INTO _r; RETURN _r; END; $$;
CREATE OR REPLACE FUNCTION splaundry_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'ticketsByService', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT servicetype, count(*) as count, sum(totalprice) as revenue FROM genericlaundrytickets WHERE farmid=_f AND dropoffdate BETWEEN _a AND _z GROUP BY servicetype ORDER BY revenue DESC) r),'[]'::json)
); END; $$;

-- ===================== FREELANCER =====================
CREATE TABLE IF NOT EXISTS genericfreelancerprojects (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, projectname TEXT,
  clientname TEXT, clientemail TEXT, clientphone TEXT, description TEXT,
  projecttype TEXT DEFAULT 'Fixed', startdate DATE, deadline DATE, completeddate DATE,
  budget DECIMAL DEFAULT 0, amountpaid DECIMAL DEFAULT 0, balance DECIMAL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Proposal', notes TEXT, createdby TEXT,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericfreelancertimelog (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, projectid INT NOT NULL,
  logdate DATE DEFAULT CURRENT_DATE, hours DECIMAL DEFAULT 0,
  hourlyrate DECIMAL DEFAULT 0, description TEXT, billable BOOLEAN DEFAULT TRUE,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS genericfreelancermilestones (
  id SERIAL PRIMARY KEY, farmid TEXT NOT NULL, projectid INT NOT NULL,
  title TEXT, description TEXT, duedate DATE, amount DECIMAL DEFAULT 0,
  status TEXT DEFAULT 'Pending', completeddate DATE,
  createdat TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION spfreelancer_project_list(_f text) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT p.*, COALESCE((SELECT sum(hours) FROM genericfreelancertimelog WHERE projectid=p.id),0) as totalhours FROM genericfreelancerprojects p WHERE p.farmid=_f AND (p.status NOT IN ('Completed','Cancelled') OR p.createdat >= CURRENT_DATE-90) ORDER BY p.createdat DESC) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_project_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericfreelancerprojects SET projectname=COALESCE(_d->>'projectname',projectname), clientname=COALESCE(_d->>'clientname',clientname), clientemail=_d->>'clientemail', clientphone=_d->>'clientphone', description=_d->>'description', projecttype=COALESCE(_d->>'projecttype',projecttype), startdate=(_d->>'startdate')::date, deadline=(_d->>'deadline')::date, completeddate=(_d->>'completeddate')::date, budget=COALESCE((_d->>'budget')::decimal,budget), amountpaid=COALESCE((_d->>'amountpaid')::decimal,amountpaid), balance=COALESCE((_d->>'balance')::decimal,balance), status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericfreelancerprojects(farmid,projectname,clientname,clientemail,clientphone,description,projecttype,startdate,deadline,budget,notes,createdby) VALUES(_f,_d->>'projectname',_d->>'clientname',_d->>'clientemail',_d->>'clientphone',_d->>'description',COALESCE(_d->>'projecttype','Fixed'),(_d->>'startdate')::date,(_d->>'deadline')::date,COALESCE((_d->>'budget')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_project_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN DELETE FROM genericfreelancermilestones WHERE projectid=_id AND farmid=_f; DELETE FROM genericfreelancertimelog WHERE projectid=_id AND farmid=_f; DELETE FROM genericfreelancerprojects WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_timelog_list(_f text, _pid int) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT t.*, p.projectname FROM genericfreelancertimelog t JOIN genericfreelancerprojects p ON p.id=t.projectid WHERE t.farmid=_f AND (_pid IS NULL OR t.projectid=_pid) ORDER BY t.logdate DESC) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_timelog_save(_f text, _id int, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericfreelancertimelog SET logdate=COALESCE((_d->>'logdate')::date,logdate), hours=COALESCE((_d->>'hours')::decimal,hours), hourlyrate=COALESCE((_d->>'hourlyrate')::decimal,hourlyrate), description=_d->>'description', billable=COALESCE((_d->>'billable')::boolean,billable) WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericfreelancertimelog(farmid,projectid,logdate,hours,hourlyrate,description,billable) VALUES(_f,(_d->>'projectid')::int,COALESCE((_d->>'logdate')::date,CURRENT_DATE),COALESCE((_d->>'hours')::decimal,0),COALESCE((_d->>'hourlyrate')::decimal,0),_d->>'description',COALESCE((_d->>'billable')::boolean,true)) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_timelog_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericfreelancertimelog WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_milestone_list(_f text, _pid int) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT m.*, p.projectname FROM genericfreelancermilestones m JOIN genericfreelancerprojects p ON p.id=m.projectid WHERE m.farmid=_f AND (_pid IS NULL OR m.projectid=_pid) ORDER BY m.duedate) r),'[]'::json); END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_milestone_save(_f text, _id int, _d jsonb) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericfreelancermilestones SET title=COALESCE(_d->>'title',title), description=_d->>'description', duedate=(_d->>'duedate')::date, amount=COALESCE((_d->>'amount')::decimal,amount), status=COALESCE(_d->>'status',status), completeddate=(_d->>'completeddate')::date WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericfreelancermilestones(farmid,projectid,title,description,duedate,amount) VALUES(_f,(_d->>'projectid')::int,_d->>'title',_d->>'description',(_d->>'duedate')::date,COALESCE((_d->>'amount')::decimal,0)) RETURNING id INTO _r;
  END IF; RETURN _r;
END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_milestone_delete(_f text, _id int) RETURNS void LANGUAGE plpgsql AS $$ BEGIN DELETE FROM genericfreelancermilestones WHERE id=_id AND farmid=_f; END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_dashboard(_f text) RETURNS json LANGUAGE plpgsql AS $$
DECLARE _r json;
BEGIN SELECT json_build_object(
  'activeProjects', COALESCE((SELECT count(*) FROM genericfreelancerprojects WHERE farmid=_f AND status IN ('Active','OnHold','Review')),0),
  'totalClients', COALESCE((SELECT count(DISTINCT clientname) FROM genericfreelancerprojects WHERE farmid=_f AND status NOT IN ('Cancelled')),0),
  'thisMonthHours', COALESCE((SELECT sum(hours) FROM genericfreelancertimelog WHERE farmid=_f AND logdate >= date_trunc('month',CURRENT_DATE)),0),
  'thisMonthRevenue', COALESCE((SELECT sum(hours*hourlyrate) FROM genericfreelancertimelog WHERE farmid=_f AND logdate >= date_trunc('month',CURRENT_DATE) AND billable),0),
  'overdueProjects', COALESCE((SELECT count(*) FROM genericfreelancerprojects WHERE farmid=_f AND status IN ('Active','OnHold') AND deadline < CURRENT_DATE),0),
  'pendingPayments', COALESCE((SELECT sum(balance) FROM genericfreelancerprojects WHERE farmid=_f AND status NOT IN ('Cancelled') AND balance>0),0),
  'avgProjectValue', COALESCE((SELECT round(avg(budget)) FROM genericfreelancerprojects WHERE farmid=_f AND status='Completed' AND completeddate >= CURRENT_DATE-180),0),
  'completedThisMonth', COALESCE((SELECT count(*) FROM genericfreelancerprojects WHERE farmid=_f AND status='Completed' AND completeddate >= date_trunc('month',CURRENT_DATE)),0)
) INTO _r; RETURN _r; END; $$;
CREATE OR REPLACE FUNCTION spfreelancer_report(_f text, _a date, _z date) RETURNS json LANGUAGE plpgsql AS $$
BEGIN RETURN json_build_object(
  'projectsByStatus', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT status, count(*) as count, sum(budget) as value FROM genericfreelancerprojects WHERE farmid=_f AND createdat::date BETWEEN _a AND _z GROUP BY status) r),'[]'::json),
  'hoursByProject', COALESCE((SELECT json_agg(row_to_json(r)) FROM (SELECT p.projectname, sum(t.hours) as hours, sum(t.hours*t.hourlyrate) as revenue FROM genericfreelancertimelog t JOIN genericfreelancerprojects p ON p.id=t.projectid WHERE t.farmid=_f AND t.logdate BETWEEN _a AND _z GROUP BY p.projectname ORDER BY hours DESC) r),'[]'::json)
); END; $$;
