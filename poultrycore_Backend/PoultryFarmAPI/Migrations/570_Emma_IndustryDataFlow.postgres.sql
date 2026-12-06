-- =============================================================================
-- 570 Emma: Link industry transactions → genericsales + inventory + cash
--
-- When an industry order/appointment/job reaches its completion status
-- (Completed, Delivered, Accepted, Returned), the save SP now:
--   1. Creates an auto-approved genericsales record
--   2. Deducts genericproducts inventory (if product is linked + tracked)
--   3. Credits the farm's first active cash account
--
-- Idempotent: uses genericsaleid column to prevent duplicate sale creation.
-- =============================================================================

-- ===================== 1. ADD genericsaleid COLUMNS =====================

ALTER TABLE genericbarbershopwalkins      ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericbarbershopappointments ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericsalonappointments      ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericautorepairjobs         ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE generictailororders           ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericlaundrytickets         ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericfreelancerprojects     ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE generichardwarequotes         ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE generichardwarerentals        ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE generichardwarespecialorders  ADD COLUMN IF NOT EXISTS genericsaleid INT;
ALTER TABLE genericbakerycustomorders     ADD COLUMN IF NOT EXISTS genericsaleid INT;

-- ===================== 2. HELPER: sp_industry_create_sale =====================
-- Creates an auto-approved sale in genericsales, inserts one line item,
-- optionally deducts inventory and credits cash.

CREATE OR REPLACE FUNCTION sp_industry_create_sale(
    p_farmid           TEXT,
    p_channel          TEXT,     -- e.g. 'Barbershop', 'Salon', 'Tailor'
    p_description      TEXT,
    p_totalamount      DECIMAL,
    p_genericcustomerid INT DEFAULT NULL,
    p_genericproductid  INT DEFAULT NULL,
    p_quantity          DECIMAL DEFAULT 1,
    p_createdby        TEXT DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_saleid INT;
    v_cashid INT;
    v_now    TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    IF COALESCE(p_totalamount, 0) <= 0 THEN RETURN NULL; END IF;

    -- Pick first active cash account for the farm
    SELECT genericcashaccountid INTO v_cashid
    FROM   genericcashaccounts
    WHERE  farmid = p_farmid AND isactive = TRUE
    ORDER  BY genericcashaccountid
    LIMIT  1;

    -- Sale header (directly Approved — no Draft→Approve round-trip)
    INSERT INTO genericsales (
        farmid, saledate, genericcustomerid, salestype, saleschannel,
        subtotalamount, discountamount, taxamount, totalamount,
        amountpaid, balance, paymentstatus, paymentmethod,
        genericcashaccountid, status, notes, createdby,
        approvedby, approvedat, updatedat
    ) VALUES (
        p_farmid, v_now, p_genericcustomerid, 'IndustrySale', p_channel,
        p_totalamount, 0, 0, p_totalamount,
        CASE WHEN v_cashid IS NOT NULL THEN p_totalamount ELSE 0 END,
        CASE WHEN v_cashid IS NOT NULL THEN 0 ELSE p_totalamount END,
        CASE WHEN v_cashid IS NOT NULL THEN 'Paid' ELSE 'Unpaid' END,
        CASE WHEN v_cashid IS NOT NULL THEN 'Cash' ELSE NULL END,
        v_cashid, 'Approved', p_description, p_createdby,
        p_createdby, v_now, v_now
    ) RETURNING genericsaleid INTO v_saleid;

    -- Single line item
    INSERT INTO genericsaleitems (
        genericsaleid, farmid, itemtype, genericproductid,
        description, quantity, unitprice, discountamount, unitfactor
    ) VALUES (
        v_saleid, p_farmid,
        CASE WHEN p_genericproductid IS NOT NULL THEN 'Product' ELSE 'Service' END,
        p_genericproductid,
        p_description, COALESCE(p_quantity, 1),
        p_totalamount / GREATEST(COALESCE(p_quantity, 1), 1),
        0, 1
    );

    -- Inventory deduction (only if product is linked and tracked)
    IF p_genericproductid IS NOT NULL THEN
        INSERT INTO genericstockmovements (
            farmid, genericproductid, movementdate, movementtype, quantity,
            unitcost, unitsellingprice, totalcostvalue,
            referencetype, referenceid, reason,
            createdby, approvedby, approvedat
        )
        SELECT p_farmid, p_genericproductid, v_now, 'SaleOut',
               -COALESCE(p_quantity, 1),
               p.costprice,
               p_totalamount / GREATEST(COALESCE(p_quantity, 1), 1),
               p.costprice * COALESCE(p_quantity, 1),
               'Sale', v_saleid, p_channel || ': ' || p_description,
               p_createdby, p_createdby, v_now
        FROM   genericproducts p
        WHERE  p.genericproductid = p_genericproductid
           AND p.farmid = p_farmid AND p.trackinventory = TRUE;

        UPDATE genericproducts
        SET    currentstock = currentstock - COALESCE(p_quantity, 1),
               updatedat = v_now
        WHERE  genericproductid = p_genericproductid
           AND farmid = p_farmid AND trackinventory = TRUE;
    END IF;

    -- Credit cash account
    IF v_cashid IS NOT NULL THEN
        UPDATE genericcashaccounts
        SET    currentbalance = currentbalance + p_totalamount,
               updatedat = v_now
        WHERE  genericcashaccountid = v_cashid AND farmid = p_farmid;
    END IF;

    RETURN v_saleid;
END;
$$;

-- ===================== 3. BARBERSHOP WALKIN SAVE =====================
-- Trigger: status = 'Completed'
-- Amount: amountcharged + tip
-- Product: via serviceid → genericbarbershopservices.genericproductid

CREATE OR REPLACE FUNCTION spbarbershop_walkin_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int; _pid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopwalkins SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), serviceid=(_d->>'serviceid')::int, chairnumber=(_d->>'chairnumber')::int, amountcharged=COALESCE((_d->>'amountcharged')::decimal,amountcharged), tip=COALESCE((_d->>'tip')::decimal,tip), status=COALESCE(_d->>'status',status), endtime=CASE WHEN _d->>'status'='Completed' THEN now() ELSE endtime END, notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopwalkins(farmid,genericcustomerid,customername,serviceid,chairnumber,amountcharged,tip,notes) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',(_d->>'serviceid')::int,(_d->>'chairnumber')::int,COALESCE((_d->>'amountcharged')::decimal,0),COALESCE((_d->>'tip')::decimal,0),_d->>'notes') RETURNING id INTO _r;
  END IF;

  -- Auto-create sale on completion
  IF _r IS NOT NULL THEN
    SELECT w.amountcharged + w.tip, w.genericcustomerid, s.genericproductid
    INTO   _amt, _cid, _pid
    FROM   genericbarbershopwalkins w
    LEFT   JOIN genericbarbershopservices s ON s.id = w.serviceid AND s.farmid = w.farmid
    WHERE  w.id = _r AND w.farmid = _f
       AND w.status = 'Completed' AND w.genericsaleid IS NULL
       AND (w.amountcharged + w.tip) > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Barbershop', 'Walkin #' || _r, _amt, _cid, _pid, 1, _b);
      UPDATE genericbarbershopwalkins SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 4. BARBERSHOP APPOINTMENT SAVE =====================
-- Trigger: status = 'Completed'
-- Amount: service.price
-- Product: via serviceid → genericbarbershopservices.genericproductid

CREATE OR REPLACE FUNCTION spbarbershop_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int; _pid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbarbershopappointments SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', serviceid=(_d->>'serviceid')::int, appointmentdate=(_d->>'appointmentdate')::date, appointmenttime=(_d->>'appointmenttime')::time, chairnumber=(_d->>'chairnumber')::int, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbarbershopappointments(farmid,genericcustomerid,customername,customerphone,serviceid,appointmentdate,appointmenttime,chairnumber,status,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',(_d->>'serviceid')::int,(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,(_d->>'chairnumber')::int,COALESCE(_d->>'status','Scheduled'),_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT s.price, a.genericcustomerid, s.genericproductid
    INTO   _amt, _cid, _pid
    FROM   genericbarbershopappointments a
    LEFT   JOIN genericbarbershopservices s ON s.id = a.serviceid AND s.farmid = a.farmid
    WHERE  a.id = _r AND a.farmid = _f
       AND a.status = 'Completed' AND a.genericsaleid IS NULL
       AND COALESCE(s.price, 0) > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Barbershop', 'Appointment #' || _r, _amt, _cid, _pid, 1, _b);
      UPDATE genericbarbershopappointments SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 5. SALON APPOINTMENT SAVE =====================
-- Trigger: status = 'Completed'
-- Amount: treatment.price
-- Product: via treatmentid → genericsalontreatments.genericproductid

CREATE OR REPLACE FUNCTION spsalon_appointment_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int; _pid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericsalonappointments SET genericcustomerid=(_d->>'genericcustomerid')::int, clientname=COALESCE(_d->>'clientname',clientname), clientphone=_d->>'clientphone', treatmentid=(_d->>'treatmentid')::int, stylistname=_d->>'stylistname', appointmentdate=(_d->>'appointmentdate')::date, appointmenttime=(_d->>'appointmenttime')::time, status=COALESCE(_d->>'status',status), specialrequests=_d->>'specialrequests', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericsalonappointments(farmid,genericcustomerid,clientname,clientphone,treatmentid,stylistname,appointmentdate,appointmenttime,status,specialrequests,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'clientname',_d->>'clientphone',(_d->>'treatmentid')::int,_d->>'stylistname',(_d->>'appointmentdate')::date,(_d->>'appointmenttime')::time,COALESCE(_d->>'status','Booked'),_d->>'specialrequests',_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT t.price, a.genericcustomerid, t.genericproductid
    INTO   _amt, _cid, _pid
    FROM   genericsalonappointments a
    LEFT   JOIN genericsalontreatments t ON t.id = a.treatmentid AND t.farmid = a.farmid
    WHERE  a.id = _r AND a.farmid = _f
       AND a.status = 'Completed' AND a.genericsaleid IS NULL
       AND COALESCE(t.price, 0) > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Salon', 'Appointment #' || _r, _amt, _cid, _pid, 1, _b);
      UPDATE genericsalonappointments SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 6. AUTOREPAIR JOB SAVE =====================
-- Trigger: status = 'Delivered'
-- Amount: actualcost + laborhours * laborrate
-- Parts: each part with genericproductid gets stock deducted separately

CREATE OR REPLACE FUNCTION spautorepair_job_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int; _now timestamp;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericautorepairjobs SET genericcustomerid=(_d->>'genericcustomerid')::int, vehiclemake=COALESCE(_d->>'vehiclemake',vehiclemake), vehiclemodel=COALESCE(_d->>'vehiclemodel',vehiclemodel), vehicleyear=(_d->>'vehicleyear')::int, platenumber=_d->>'platenumber', ownername=COALESCE(_d->>'ownername',ownername), ownerphone=_d->>'ownerphone', complaint=_d->>'complaint', diagnosis=_d->>'diagnosis', status=COALESCE(_d->>'status',status), estimatedcost=COALESCE((_d->>'estimatedcost')::decimal,estimatedcost), actualcost=COALESCE((_d->>'actualcost')::decimal,actualcost), laborhours=COALESCE((_d->>'laborhours')::decimal,laborhours), laborrate=COALESCE((_d->>'laborrate')::decimal,laborrate), startdate=(_d->>'startdate')::date, completiondate=(_d->>'completiondate')::date, notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericautorepairjobs(farmid,genericcustomerid,jobnumber,vehiclemake,vehiclemodel,vehicleyear,platenumber,ownername,ownerphone,complaint,diagnosis,estimatedcost,laborhours,laborrate,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'jobnumber',_d->>'vehiclemake',_d->>'vehiclemodel',(_d->>'vehicleyear')::int,_d->>'platenumber',_d->>'ownername',_d->>'ownerphone',_d->>'complaint',_d->>'diagnosis',COALESCE((_d->>'estimatedcost')::decimal,0),COALESCE((_d->>'laborhours')::decimal,0),COALESCE((_d->>'laborrate')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT j.actualcost + j.laborhours * j.laborrate, j.genericcustomerid
    INTO   _amt, _cid
    FROM   genericautorepairjobs j
    WHERE  j.id = _r AND j.farmid = _f
       AND j.status = 'Delivered' AND j.genericsaleid IS NULL
       AND (j.actualcost + j.laborhours * j.laborrate) > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'AutoRepair', 'Job #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE genericautorepairjobs SET genericsaleid = _sid WHERE id = _r AND farmid = _f;

      -- Deduct stock for each part that has a product link
      _now := (now() AT TIME ZONE 'utc');

      INSERT INTO genericstockmovements (
          farmid, genericproductid, movementdate, movementtype, quantity,
          unitcost, referencetype, referenceid, reason,
          createdby, approvedby, approvedat
      )
      SELECT _f, pt.genericproductid, _now, 'SaleOut', -pt.quantity,
             p.costprice, 'Sale', _sid, 'AutoRepair part: ' || pt.partname,
             _b, _b, _now
      FROM   genericautorepairparts pt
      JOIN   genericproducts p ON p.genericproductid = pt.genericproductid AND p.farmid = _f
      WHERE  pt.jobid = _r AND pt.farmid = _f
         AND pt.genericproductid IS NOT NULL AND p.trackinventory = TRUE;

      UPDATE genericproducts p
      SET    currentstock = p.currentstock - x.qty, updatedat = _now
      FROM   (SELECT pt.genericproductid, SUM(pt.quantity) AS qty
              FROM   genericautorepairparts pt
              WHERE  pt.jobid = _r AND pt.farmid = _f AND pt.genericproductid IS NOT NULL
              GROUP  BY pt.genericproductid) x
      WHERE  p.genericproductid = x.genericproductid
         AND p.farmid = _f AND p.trackinventory = TRUE;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 7. TAILOR ORDER SAVE =====================
-- Trigger: status = 'Delivered'
-- Amount: totalprice
-- Product: genericproductid (fabric)

CREATE OR REPLACE FUNCTION sptailor_order_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int; _pid int; _qty int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generictailororders SET genericcustomerid=(_d->>'genericcustomerid')::int, genericproductid=(_d->>'genericproductid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', garmenttype=COALESCE(_d->>'garmenttype',garmenttype), fabricsource=_d->>'fabricsource', fabricname=_d->>'fabricname', fabriccost=COALESCE((_d->>'fabriccost')::decimal,fabriccost), quantity=COALESCE((_d->>'quantity')::int,quantity), unitprice=COALESCE((_d->>'unitprice')::decimal,unitprice), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), fittingdate=(_d->>'fittingdate')::date, duedate=(_d->>'duedate')::date, completiondate=(_d->>'completiondate')::date, status=COALESCE(_d->>'status',status), specialnotes=_d->>'specialnotes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generictailororders(farmid,genericcustomerid,genericproductid,ordernumber,customername,customerphone,garmenttype,fabricsource,fabricname,fabriccost,quantity,unitprice,totalprice,deposit,balance,duedate,specialnotes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,(_d->>'genericproductid')::int,_d->>'ordernumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'garmenttype','Shirt'),_d->>'fabricsource',_d->>'fabricname',COALESCE((_d->>'fabriccost')::decimal,0),COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitprice')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'duedate')::date,_d->>'specialnotes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT o.totalprice, o.genericcustomerid, o.genericproductid, o.quantity
    INTO   _amt, _cid, _pid, _qty
    FROM   generictailororders o
    WHERE  o.id = _r AND o.farmid = _f
       AND o.status = 'Delivered' AND o.genericsaleid IS NULL
       AND o.totalprice > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Tailor', 'Order #' || _r, _amt, _cid, _pid, COALESCE(_qty, 1), _b);
      UPDATE generictailororders SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 8. LAUNDRY TICKET SAVE =====================
-- Trigger: status = 'Delivered'
-- Amount: totalprice

CREATE OR REPLACE FUNCTION splaundry_ticket_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericlaundrytickets SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', servicetype=COALESCE(_d->>'servicetype',servicetype), items=COALESCE((_d->>'items')::int,items), weight=(_d->>'weight')::decimal, price=COALESCE((_d->>'price')::decimal,price), expressfee=COALESCE((_d->>'expressfee')::decimal,expressfee), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balance=COALESCE((_d->>'balance')::decimal,balance), promiseddate=(_d->>'promiseddate')::date, pickupdate=(_d->>'pickupdate')::date, status=COALESCE(_d->>'status',status), specialinstructions=_d->>'specialinstructions', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericlaundrytickets(farmid,genericcustomerid,ticketnumber,customername,customerphone,servicetype,items,weight,price,expressfee,totalprice,deposit,balance,promiseddate,specialinstructions,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'ticketnumber',_d->>'customername',_d->>'customerphone',COALESCE(_d->>'servicetype','Wash & Iron'),COALESCE((_d->>'items')::int,1),(_d->>'weight')::decimal,COALESCE((_d->>'price')::decimal,0),COALESCE((_d->>'expressfee')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balance')::decimal,0),(_d->>'promiseddate')::date,_d->>'specialinstructions',_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT t.totalprice, t.genericcustomerid
    INTO   _amt, _cid
    FROM   genericlaundrytickets t
    WHERE  t.id = _r AND t.farmid = _f
       AND t.status = 'Delivered' AND t.genericsaleid IS NULL
       AND t.totalprice > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Laundry', 'Ticket #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE genericlaundrytickets SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 9. FREELANCER PROJECT SAVE =====================
-- Trigger: status = 'Completed'
-- Amount: budget

CREATE OR REPLACE FUNCTION spfreelancer_project_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericfreelancerprojects SET genericcustomerid=(_d->>'genericcustomerid')::int, projectname=COALESCE(_d->>'projectname',projectname), clientname=COALESCE(_d->>'clientname',clientname), clientemail=_d->>'clientemail', clientphone=_d->>'clientphone', description=_d->>'description', projecttype=COALESCE(_d->>'projecttype',projecttype), startdate=(_d->>'startdate')::date, deadline=(_d->>'deadline')::date, completeddate=(_d->>'completeddate')::date, budget=COALESCE((_d->>'budget')::decimal,budget), amountpaid=COALESCE((_d->>'amountpaid')::decimal,amountpaid), balance=COALESCE((_d->>'balance')::decimal,balance), status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericfreelancerprojects(farmid,genericcustomerid,projectname,clientname,clientemail,clientphone,description,projecttype,startdate,deadline,budget,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'projectname',_d->>'clientname',_d->>'clientemail',_d->>'clientphone',_d->>'description',COALESCE(_d->>'projecttype','Fixed'),(_d->>'startdate')::date,(_d->>'deadline')::date,COALESCE((_d->>'budget')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT p.budget, p.genericcustomerid
    INTO   _amt, _cid
    FROM   genericfreelancerprojects p
    WHERE  p.id = _r AND p.farmid = _f
       AND p.status = 'Completed' AND p.genericsaleid IS NULL
       AND p.budget > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Freelancer', 'Project #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE genericfreelancerprojects SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 10. HARDWARE QUOTE SAVE =====================
-- Trigger: status = 'Accepted'
-- Amount: total

CREATE OR REPLACE FUNCTION sphardware_quote_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarequotes SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', projectdescription=_d->>'projectdescription', items=COALESCE(_d->'items',items), subtotal=COALESCE((_d->>'subtotal')::decimal,subtotal), discount=COALESCE((_d->>'discount')::decimal,discount), total=COALESCE((_d->>'total')::decimal,total), validuntil=(_d->>'validuntil')::date, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarequotes(farmid,genericcustomerid,quotenumber,customername,customerphone,projectdescription,items,subtotal,discount,total,validuntil,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'quotenumber',_d->>'customername',_d->>'customerphone',_d->>'projectdescription',COALESCE(_d->'items','[]'::jsonb),COALESCE((_d->>'subtotal')::decimal,0),COALESCE((_d->>'discount')::decimal,0),COALESCE((_d->>'total')::decimal,0),(_d->>'validuntil')::date,_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT q.total, q.genericcustomerid
    INTO   _amt, _cid
    FROM   generichardwarequotes q
    WHERE  q.id = _r AND q.farmid = _f
       AND q.status = 'Accepted' AND q.genericsaleid IS NULL
       AND q.total > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Hardware', 'Quote #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE generichardwarequotes SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 11. HARDWARE RENTAL SAVE =====================
-- Trigger: status = 'Returned'
-- Amount: totalcharge

CREATE OR REPLACE FUNCTION sphardware_rental_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarerentals SET genericcustomerid=(_d->>'genericcustomerid')::int, toolname=COALESCE(_d->>'toolname',toolname), customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', returndate=(_d->>'returndate')::date, actualreturndate=(_d->>'actualreturndate')::date, dailyrate=COALESCE((_d->>'dailyrate')::decimal,dailyrate), deposit=COALESCE((_d->>'deposit')::decimal,deposit), totalcharge=COALESCE((_d->>'totalcharge')::decimal,totalcharge), condition=COALESCE(_d->>'condition',condition), status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarerentals(farmid,genericcustomerid,toolname,customername,customerphone,returndate,dailyrate,deposit,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'toolname',_d->>'customername',_d->>'customerphone',(_d->>'returndate')::date,COALESCE((_d->>'dailyrate')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT r.totalcharge, r.genericcustomerid
    INTO   _amt, _cid
    FROM   generichardwarerentals r
    WHERE  r.id = _r AND r.farmid = _f
       AND r.status = 'Returned' AND r.genericsaleid IS NULL
       AND r.totalcharge > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Hardware', 'Rental #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE generichardwarerentals SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 12. HARDWARE SPECIAL ORDER SAVE =====================
-- Trigger: status = 'Delivered'
-- Amount: sellingprice

CREATE OR REPLACE FUNCTION sphardware_specialorder_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE generichardwarespecialorders SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', productdescription=_d->>'productdescription', quantity=COALESCE((_d->>'quantity')::int,quantity), estimatedcost=COALESCE((_d->>'estimatedcost')::decimal,estimatedcost), sellingprice=COALESCE((_d->>'sellingprice')::decimal,sellingprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), supplierinfo=_d->>'supplierinfo', expectedarrival=(_d->>'expectedarrival')::date, arrivaldate=(_d->>'arrivaldate')::date, status=COALESCE(_d->>'status',status), notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO generichardwarespecialorders(farmid,genericcustomerid,customername,customerphone,productdescription,quantity,estimatedcost,sellingprice,deposit,supplierinfo,expectedarrival,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',_d->>'productdescription',COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'estimatedcost')::decimal,0),COALESCE((_d->>'sellingprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),_d->>'supplierinfo',(_d->>'expectedarrival')::date,_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT o.sellingprice, o.genericcustomerid
    INTO   _amt, _cid
    FROM   generichardwarespecialorders o
    WHERE  o.id = _r AND o.farmid = _f
       AND o.status = 'Delivered' AND o.genericsaleid IS NULL
       AND o.sellingprice > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Hardware', 'Special Order #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE generichardwarespecialorders SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;

-- ===================== 13. BAKERY CUSTOM ORDER SAVE =====================
-- Trigger: status = 'Delivered'
-- Amount: totalprice
-- Drop first: original 556 migration used p_farmid/p_id/p_data/p_by param names
DROP FUNCTION IF EXISTS spbakery_order_save(text, integer, jsonb, text);

CREATE OR REPLACE FUNCTION spbakery_order_save(_f text, _id int, _d jsonb, _b text) RETURNS int LANGUAGE plpgsql AS $$
DECLARE _r int; _sid int; _amt decimal; _cid int;
BEGIN
  IF _id IS NOT NULL AND _id > 0 THEN
    UPDATE genericbakerycustomorders SET genericcustomerid=(_d->>'genericcustomerid')::int, customername=COALESCE(_d->>'customername',customername), customerphone=_d->>'customerphone', productdescription=COALESCE(_d->>'productdescription',productdescription), category=COALESCE(_d->>'category',category), quantity=COALESCE((_d->>'quantity')::int,quantity), unitprice=COALESCE((_d->>'unitprice')::decimal,unitprice), totalprice=COALESCE((_d->>'totalprice')::decimal,totalprice), deposit=COALESCE((_d->>'deposit')::decimal,deposit), balancedue=COALESCE((_d->>'balancedue')::decimal,balancedue), deliverydate=(_d->>'deliverydate')::date, deliverytime=_d->>'deliverytime', status=COALESCE(_d->>'status',status), specialinstructions=_d->>'specialinstructions', deliveryaddress=_d->>'deliveryaddress', notes=_d->>'notes' WHERE id=_id AND farmid=_f RETURNING id INTO _r;
  ELSE
    INSERT INTO genericbakerycustomorders(farmid,genericcustomerid,customername,customerphone,productdescription,category,quantity,unitprice,totalprice,deposit,balancedue,orderdate,deliverydate,deliverytime,status,specialinstructions,deliveryaddress,notes,createdby) VALUES(_f,(_d->>'genericcustomerid')::int,_d->>'customername',_d->>'customerphone',_d->>'productdescription',COALESCE(_d->>'category','Custom'),COALESCE((_d->>'quantity')::int,1),COALESCE((_d->>'unitprice')::decimal,0),COALESCE((_d->>'totalprice')::decimal,0),COALESCE((_d->>'deposit')::decimal,0),COALESCE((_d->>'balancedue')::decimal,0),CURRENT_DATE,(_d->>'deliverydate')::date,_d->>'deliverytime',COALESCE(_d->>'status','Pending'),_d->>'specialinstructions',_d->>'deliveryaddress',_d->>'notes',_b) RETURNING id INTO _r;
  END IF;

  IF _r IS NOT NULL THEN
    SELECT o.totalprice, o.genericcustomerid
    INTO   _amt, _cid
    FROM   genericbakerycustomorders o
    WHERE  o.id = _r AND o.farmid = _f
       AND o.status = 'Delivered' AND o.genericsaleid IS NULL
       AND o.totalprice > 0;

    IF _amt IS NOT NULL THEN
      _sid := sp_industry_create_sale(_f, 'Bakery', 'Order #' || _r, _amt, _cid, NULL, 1, _b);
      UPDATE genericbakerycustomorders SET genericsaleid = _sid WHERE id = _r AND farmid = _f;
    END IF;
  END IF;

  RETURN _r;
END; $$;
