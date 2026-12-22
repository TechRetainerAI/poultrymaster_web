-- 725_Gyimah_CarReservationsSales.postgres.sql
-- Phase 4 (car dealership on the Generic engine), part 2: reservations, deposits, the Car Sales
-- Counter, quotations, partial payments, release controls.
--
--   * A reservation holds the exact stock item (genericinventoryreservations, as customer orders do)
--     and marks it Reserved, so no other sale, transfer or write-off can take it.
--   * A deposit is an ordinary Generic customer payment (sourcetype 'VehicleDeposit'): cash in once,
--     held as the customer's credit (a liability), linked to the reservation.
--   * When the car is sold the deposit is APPLIED to the sale (allocation rows, like order deposits
--     in 694): no second cash receipt, no second income.
--   * Cancelled: refund (cash out, from that deposit's credit), keep as credit, or retain (forfeited
--     deposit = a service sale paid from the deposit, i.e. income, still no new cash).
--   * The Car Sales Counter is ONE Generic sale (several vehicles allowed, one line per car with its
--     own price and tax), approved by the Generic approval (stock item, cost of sale, tax, customer
--     balance, cash). A quotation is the same sale left as a draft.
--   * Release (handing over the car) is controlled by the dealership settings: full payment and/or
--     an approval, required documents; an override needs its own permission (checked by the API).
-- Also fixes two existing gaps the deposits rely on: refunded customer credit now reaches Cash Flow,
-- and the Balance Sheet shows what is held for customers. Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Reservations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericcarreservations (
    reservationid       serial PRIMARY KEY,
    farmid              text    NOT NULL,
    reservationnumber   text    NOT NULL,
    genericcarvehicleid integer NOT NULL,
    genericcustomerid   integer NOT NULL,
    reserveddate        date    NOT NULL,
    expirydate          date    NULL,
    agreedprice         numeric(14,2) NULL,
    depositrequired     numeric(14,2) NOT NULL DEFAULT 0,
    status              text    NOT NULL DEFAULT 'Active',
    priorstage          text    NULL,
    genericsaleid       integer NULL,
    salesperson         text    NULL,
    salespersonstaffid  integer NULL,
    notes               text    NULL,
    closereason         text    NULL,
    deposithandling     text    NULL,
    retainedsaleid      integer NULL,
    refundid            integer NULL,
    createdby           text    NULL,
    createdat           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    closedby            text    NULL,
    closedat            timestamp NULL,
    CONSTRAINT ck_genericcarreservations_status CHECK (status IN ('Active', 'Converted', 'Cancelled', 'Expired')),
    CONSTRAINT ck_genericcarreservations_handling CHECK (deposithandling IS NULL OR deposithandling IN ('Refund', 'KeepAsCredit', 'Retain', 'Mixed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarreservations_number ON genericcarreservations (farmid, reservationnumber);
-- one live reservation per car
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarreservations_active ON genericcarreservations (genericcarvehicleid) WHERE status = 'Active';

CREATE TABLE IF NOT EXISTS genericcarreservationpayments (
    reservationid            integer NOT NULL REFERENCES genericcarreservations (reservationid),
    genericcustomerpaymentid integer NOT NULL,
    amount                   numeric(14,2) NOT NULL,
    createdat                timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    PRIMARY KEY (reservationid, genericcustomerpaymentid)
);

-- the stock item reservation (same table customer orders use) may now belong to a car reservation
ALTER TABLE genericinventoryreservations ALTER COLUMN genericcustomerorderid DROP NOT NULL;
ALTER TABLE genericinventoryreservations ALTER COLUMN genericcustomerorderitemid DROP NOT NULL;
ALTER TABLE genericinventoryreservations ADD COLUMN IF NOT EXISTS genericcarreservationid integer NULL;
DO $$ BEGIN
    ALTER TABLE genericinventoryreservations ADD CONSTRAINT ck_genericinventoryreservations_owner
        CHECK (genericcustomerorderid IS NOT NULL OR genericcarreservationid IS NOT NULL);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- a car reserved for a customer leaves only on the sale made from that reservation
CREATE OR REPLACE FUNCTION fngenericinventory_reservationallows(p_m genericstockmovements, p_unitid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM genericinventoryreservations r
        WHERE r.genericunitid = p_unitid AND r.status = 'Active'
          AND (   (p_m.referencetype = 'Sale' AND r.genericcustomerorderid =
                       (SELECT s.genericcustomerorderid FROM genericsales s WHERE s.genericsaleid = p_m.referenceid))
               OR (p_m.referencetype = 'VehicleLoading' AND r.genericcustomerorderid IN
                       (SELECT a.genericcustomerorderid FROM genericdeliveryassignments a WHERE a.genericvehicleloadingid = p_m.referenceid))
               -- 725: the sale made from the car reservation
               OR (p_m.referencetype = 'Sale' AND r.genericcarreservationid IS NOT NULL AND EXISTS
                       (SELECT 1 FROM genericcarreservations cr WHERE cr.reservationid = r.genericcarreservationid
                                                                  AND cr.genericsaleid = p_m.referenceid))))
       -- the order the item is reserved for no longer wants it (closed): not a block
       OR NOT EXISTS (SELECT 1 FROM genericinventoryreservations r WHERE r.genericunitid = p_unitid AND r.status = 'Active');
$$;

-- the "reserved for" message names the car reservation too
DO $$
DECLARE v text := pg_get_functiondef('fngenericinventory_checkout'::regproc);
BEGIN
    v := replace(v, E'\r', '');
    IF position('genericcarreservationid' IN v) = 0 THEN
        v := replace(v,
            $o$COALESCE((SELECT string_agg('#' || r.genericcustomerorderid, ', ') FROM genericinventoryreservations r$o$,
            $n$COALESCE((SELECT string_agg(COALESCE('#' || r.genericcustomerorderid,
                                    (SELECT 'reservation ' || cr.reservationnumber FROM genericcarreservations cr WHERE cr.reservationid = r.genericcarreservationid)), ', ') FROM genericinventoryreservations r$n$);
        IF position('genericcarreservationid' IN v) = 0 THEN RAISE EXCEPTION '725: checkout message patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Car sale record: several cars per Generic sale, quotations, release
-- ---------------------------------------------------------------------------
ALTER TABLE genericcarsales
    ADD COLUMN IF NOT EXISTS reservationid      integer NULL,
    ADD COLUMN IF NOT EXISTS genericsaleitemid  integer NULL,
    ADD COLUMN IF NOT EXISTS depositapplied     numeric(14,2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS salespersonstaffid integer NULL,
    ADD COLUMN IF NOT EXISTS pricebelowfloorby  text    NULL,
    ADD COLUMN IF NOT EXISTS releaseapprovedby  text    NULL,
    ADD COLUMN IF NOT EXISTS releaseapprovedat  timestamp NULL,
    ADD COLUMN IF NOT EXISTS releasedby         text    NULL,
    ADD COLUMN IF NOT EXISTS releasedat         timestamp NULL,
    ADD COLUMN IF NOT EXISTS releaseoverride    text    NULL,
    ADD COLUMN IF NOT EXISTS quoteexpiry        date    NULL;
DO $$ BEGIN
    ALTER TABLE genericcarsales DROP CONSTRAINT IF EXISTS ck_genericcarsales_status;
    ALTER TABLE genericcarsales ADD CONSTRAINT ck_genericcarsales_status CHECK (status IN ('Quote', 'Active', 'Void'));
END $$;
CREATE INDEX IF NOT EXISTS ix_genericcarsales_sale ON genericcarsales (genericsaleid);

-- a sale reversed / returned on the Generic pages: the car is back in stock, its car sale record closes
CREATE OR REPLACE FUNCTION fngenericcar_unit_trg() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_type text;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarmodels WHERE genericproductid = NEW.genericproductid)
       AND NOT EXISTS (SELECT 1 FROM genericcarvehicles WHERE genericinventoryunitid = NEW.genericinventoryunitid) THEN
        RETURN NULL;
    END IF;
    IF NEW.identifiervalue IS DISTINCT FROM OLD.identifiervalue THEN
        UPDATE genericcarvehicles SET vin = upper(NEW.identifiervalue), updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericinventoryunitid = NEW.genericinventoryunitid AND NOT isdeleted;
    END IF;
    IF NEW.lastmovementid IS DISTINCT FROM OLD.lastmovementid AND NEW.ownership = 'Owned' THEN
        SELECT movementtype INTO v_type FROM genericstockmovements WHERE genericstockmovementid = NEW.lastmovementid;
        IF v_type IN ('PurchaseIn', 'OpeningStock', 'AdjustmentIn') THEN
            PERFORM fngenericcar_linkunit(NEW.genericinventoryunitid, NEW.lastmovementid);
            RETURN NULL;
        END IF;
    END IF;
    IF NEW.ownership = 'Owned' AND OLD.ownership = 'NotOwned' AND OLD.disposition = 'Sold' THEN
        UPDATE genericcarsales cs SET status = 'Void', voidreason = COALESCE(cs.voidreason, 'Sale reversed or returned'),
               updatedat = (now() AT TIME ZONE 'utc')
        WHERE cs.genericcarvehicleid IN (SELECT genericcarvehicleid FROM genericcarvehicles WHERE genericinventoryunitid = NEW.genericinventoryunitid)
          AND cs.status = 'Active';
    END IF;
    IF NEW.ownership IS DISTINCT FROM OLD.ownership OR NEW.disposition IS DISTINCT FROM OLD.disposition THEN
        UPDATE genericcarvehicles v SET
            status = CASE
                WHEN NEW.ownership = 'NotOwned' AND NEW.disposition = 'Sold' THEN
                    CASE WHEN v.status = 'Delivered' THEN 'Delivered' ELSE 'SoldPendingDvla' END
                WHEN NEW.ownership = 'NotOwned' AND NEW.disposition IN ('Reversed', 'ReturnedToSupplier') THEN 'Returned'
                WHEN NEW.ownership = 'NotOwned' THEN 'WrittenOff'
                WHEN NEW.ownership = 'Owned' AND v.status IN ('SoldPendingDvla', 'Delivered', 'WrittenOff', 'Returned') THEN 'Available'
                ELSE v.status END,
            updatedat = (now() AT TIME ZONE 'utc')
        WHERE v.genericinventoryunitid = NEW.genericinventoryunitid AND NOT v.isdeleted;
    END IF;
    RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_nextnumber(p_farmid text, p_prefix text, p_table text)
RETURNS text LANGUAGE plpgsql AS $$
DECLARE n int;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericcar-no:' || p_prefix || p_farmid));
    IF p_table = 'reservation' THEN
        SELECT COALESCE(max(substring(reservationnumber FROM '([0-9]+)$')::int), 0) + 1 INTO n FROM genericcarreservations WHERE farmid = p_farmid;
    ELSE
        SELECT COALESCE(max(substring(receiptnumber FROM '^' || p_prefix || '([0-9]+)$')::int), 0) + 1 INTO n
        FROM genericsales WHERE farmid = p_farmid AND receiptnumber LIKE p_prefix || '%';
    END IF;
    RETURN p_prefix || lpad(n::text, 4, '0');
END $$;

-- the customer: chosen, or found / created from the buyer's details
CREATE OR REPLACE FUNCTION fngenericcar_ensurecustomer(p_farmid text, p_id integer, p_c jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer := p_id; v_name text := NULLIF(btrim(COALESCE(p_c->>'companyName', p_c->>'name', p_c->>'buyerName')), '');
        v_phone text := NULLIF(btrim(COALESCE(p_c->>'phone', p_c->>'buyerPhone')), '');
BEGIN
    IF v_id IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM genericcustomers WHERE genericcustomerid = v_id AND farmid = p_farmid) THEN
            RAISE EXCEPTION 'CarCustomer: Customer % was not found.', v_id USING ERRCODE = 'P0001';
        END IF;
        RETURN v_id;
    END IF;
    IF v_name IS NULL THEN RAISE EXCEPTION 'CarCustomer: Choose the customer or enter the buyer''s name.' USING ERRCODE = 'P0001'; END IF;
    SELECT genericcustomerid INTO v_id FROM genericcustomers
    WHERE farmid = p_farmid AND lower(btrim(customername)) = lower(v_name)
      AND (v_phone IS NULL OR phonenumber IS NULL OR regexp_replace(phonenumber, '\D', '', 'g') = regexp_replace(v_phone, '\D', '', 'g'))
    ORDER BY genericcustomerid LIMIT 1;
    IF v_id IS NULL THEN
        INSERT INTO genericcustomers (farmid, customername, phonenumber, email, address, createdat)
        VALUES (p_farmid, v_name, v_phone, NULLIF(COALESCE(p_c->>'email', p_c->>'buyerEmail'), ''), NULLIF(COALESCE(p_c->>'address', p_c->>'buyerAddress'), ''),
                (now() AT TIME ZONE 'utc'))
        RETURNING genericcustomerid INTO v_id;
    END IF;
    RETURN v_id;
END $$;

-- what is left of a reservation's deposits (credit not yet applied, refunded or retained)
CREATE OR REPLACE FUNCTION fngenericcar_depositleft(p_reservationid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(sum(cr."RemainingBalance"), 0)::numeric(14,2)
    FROM genericcarreservationpayments rp
    JOIN genericcustomercredits cr ON cr."ReferenceType" = 'CustomerPayment' AND cr."ReferenceId" = rp.genericcustomerpaymentid
    WHERE rp.reservationid = p_reservationid AND cr."Status" = 'Active';
$$;

CREATE OR REPLACE FUNCTION fngenericcar_depositpaid(p_reservationid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(sum(rp.amount), 0)::numeric(14,2) FROM genericcarreservationpayments rp
    JOIN genericcustomerpayments p ON p.genericcustomerpaymentid = rp.genericcustomerpaymentid AND p.status = 'Approved'
    WHERE rp.reservationid = p_reservationid;
$$;

-- use up a reservation's own deposit credits (oldest first), never another credit of the customer
CREATE OR REPLACE FUNCTION fngenericcar_consumedeposit(p_reservationid integer, p_amount numeric)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_left numeric(14,2) := round(p_amount, 2); v_c record; v_take numeric(14,2); v_out jsonb := '[]'::jsonb;
BEGIN
    FOR v_c IN
        SELECT cr."GenericCustomerCreditId" AS id, cr."RemainingBalance" AS rem, rp.genericcustomerpaymentid AS payid
        FROM genericcarreservationpayments rp
        JOIN genericcustomercredits cr ON cr."ReferenceType" = 'CustomerPayment' AND cr."ReferenceId" = rp.genericcustomerpaymentid
        WHERE rp.reservationid = p_reservationid AND cr."Status" = 'Active' AND cr."RemainingBalance" > 0
        ORDER BY cr."CreditDate", cr."GenericCustomerCreditId"
        FOR UPDATE OF cr
    LOOP
        EXIT WHEN v_left <= 0;
        v_take := LEAST(v_left, v_c.rem);
        UPDATE genericcustomercredits SET "RemainingBalance" = "RemainingBalance" - v_take,
               "Status" = CASE WHEN "RemainingBalance" - v_take <= 0 THEN 'Used' ELSE "Status" END
        WHERE "GenericCustomerCreditId" = v_c.id;
        v_out := v_out || jsonb_build_object('paymentId', v_c.payid, 'amount', v_take);
        v_left := v_left - v_take;
    END LOOP;
    IF v_left > 0.004 THEN RAISE EXCEPTION 'CarDeposit: Only % of the deposit is left.', round(p_amount - v_left, 2) USING ERRCODE = 'P0001'; END IF;
    RETURN v_out;
END $$;

-- apply a reservation's deposit to its sale (no cash, no ledger line: the cash came in with the deposit)
CREATE OR REPLACE FUNCTION fngenericcar_applydeposit(p_farmid text, p_reservationid integer, p_saleid integer, p_max numeric, p_by text)
RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE v_bal numeric; v_take numeric; v_applied numeric := 0; x jsonb; v_date timestamp;
BEGIN
    SELECT s.balance, s.saledate INTO v_bal, v_date FROM genericsales s WHERE s.genericsaleid = p_saleid FOR UPDATE;
    v_take := LEAST(fngenericcar_depositleft(p_reservationid), v_bal, COALESCE(p_max, v_bal));
    IF v_take <= 0.004 THEN RETURN 0; END IF;
    FOR x IN SELECT * FROM jsonb_array_elements(fngenericcar_consumedeposit(p_reservationid, v_take)) LOOP
        INSERT INTO customerpaymentallocation (farmid, module, paymentid, saleid, amountapplied, salebalancebefore, salebalanceafter, status, createdby, createdat)
        VALUES (p_farmid, 'generic', (x->>'paymentId')::int, p_saleid, (x->>'amount')::numeric, v_bal - v_applied, v_bal - v_applied - (x->>'amount')::numeric,
                'Posted', p_by, v_date);
        v_applied := v_applied + (x->>'amount')::numeric;
    END LOOP;
    UPDATE genericsales SET amountpaid = amountpaid + v_applied, balance = GREATEST(balance - v_applied, 0),
           paymentstatus = CASE WHEN balance - v_applied <= 0.004 THEN 'Paid' ELSE 'Partial' END,
           updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericsaleid = p_saleid;
    RETURN v_applied;
END $$;

-- a car can be sold / reserved: right stage, owned, in the yard, not held
CREATE OR REPLACE FUNCTION fngenericcar_assertsellable(p_farmid text, v genericcarvehicles, p_reservationid integer)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE u genericinventoryunits; r genericcarreservations;
BEGIN
    IF v.status = 'Draft' THEN RAISE EXCEPTION 'CarNotSellable: % is on a draft purchase.', v.vin USING ERRCODE = 'P0001'; END IF;
    IF fngenericcar_issold(p_farmid, v.genericcarvehicleid) THEN
        RAISE EXCEPTION 'CarNotSellable: % (%) is already sold.', v.stocknumber, v.vin USING ERRCODE = 'P0001';
    END IF;
    IF v.status = 'Reserved' THEN
        SELECT * INTO r FROM genericcarreservations WHERE genericcarvehicleid = v.genericcarvehicleid AND status = 'Active';
        IF r.reservationid IS DISTINCT FROM p_reservationid THEN
            RAISE EXCEPTION 'CarReserved: % is reserved (%) for another customer.', v.stocknumber, r.reservationnumber USING ERRCODE = 'P0001';
        END IF;
    ELSIF NOT v.status = ANY (ARRAY(SELECT jsonb_array_elements_text(fngenericcar_setting(p_farmid, 'sellStages')))) THEN
        RAISE EXCEPTION 'CarNotSellable: % is % — only cars that are % can be sold.', v.stocknumber, v.status,
            (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(fngenericcar_setting(p_farmid, 'sellStages')) x) USING ERRCODE = 'P0001';
    END IF;
    IF v.genericinventoryunitid IS NOT NULL THEN
        SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = v.genericinventoryunitid FOR UPDATE;
        IF u.ownership <> 'Owned' OR u.physical <> 'InStock' THEN
            RAISE EXCEPTION 'CarNotSellable: % is not in the yard (%).', v.stocknumber, lower(u.physical) USING ERRCODE = 'P0001';
        END IF;
        IF u.availability = 'Unavailable' THEN
            RAISE EXCEPTION 'CarNotSellable: % is marked unavailable (%).', v.stocknumber, COALESCE(u.unavailablereason, 'no reason') USING ERRCODE = 'P0001';
        END IF;
    ELSIF v.ownership = 'Owned' AND COALESCE((SELECT currentstock FROM genericproducts WHERE genericproductid = v.genericproductid), 0) < 1 THEN
        RAISE EXCEPTION 'CarNotSellable: % has no stock.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Reserve, take a deposit, cancel, expire
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_takedeposit(p_farmid text, p_res genericcarreservations, p_dep jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_pay integer; v_amt numeric := round(COALESCE(NULLIF(p_dep->>'amount', '')::numeric, 0), 2);
BEGIN
    IF v_amt <= 0 THEN RETURN NULL; END IF;
    IF NOT COALESCE((fngenericcar_setting(p_farmid, 'allowDeposits'))::boolean, true) THEN
        RAISE EXCEPTION 'CarDeposit: Deposits are switched off in Dealership settings.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(p_dep->>'cashAccountId', '') IS NULL THEN
        RAISE EXCEPTION 'CarDeposit: Choose the account the deposit was paid into.' USING ERRCODE = 'P0001';
    END IF;
    v_pay := spgenericcustomerpayment_record(p_farmid, p_res.genericcustomerid, v_amt, '[]'::jsonb,
        COALESCE(NULLIF(p_dep->>'paymentMethod', ''), 'Cash'), COALESCE(NULLIF(p_dep->>'date', '')::timestamp, (now() AT TIME ZONE 'utc')),
        (p_dep->>'cashAccountId')::int, COALESCE(NULLIF(p_dep->>'reference', ''), p_res.reservationnumber),
        'Vehicle deposit ' || p_res.reservationnumber || ' — ' ||
            (SELECT concat_ws(' ', yearmade, make, model, '(' || stocknumber || ')') FROM genericcarvehicles WHERE genericcarvehicleid = p_res.genericcarvehicleid),
        'VehicleDeposit', p_by);
    INSERT INTO genericcarreservationpayments (reservationid, genericcustomerpaymentid, amount) VALUES (p_res.reservationid, v_pay, v_amt);
    RETURN v_pay;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_reserve(p_farmid text, p_data jsonb, p_by text, p_canoverrideprice boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v genericcarvehicles; r genericcarreservations; v_prev jsonb;
        v_key text := NULLIF(btrim(d->>'requestKey'), ''); v_cust integer; v_out jsonb; v_price numeric := NULLIF(d->>'agreedPrice', '')::numeric;
        v_date date := COALESCE(NULLIF(d->>'reservedDate', '')::date, fncompany_businessdate(p_farmid));
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    IF NOT COALESCE((fngenericcar_setting(p_farmid, 'allowReservations'))::boolean, true) THEN
        RAISE EXCEPTION 'CarReserve: Reservations are switched off in Dealership settings.' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = (d->>'vehicleId')::int AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', d->>'vehicleId' USING ERRCODE = 'P0001'; END IF;
    IF v.status = 'Reserved' THEN
        RAISE EXCEPTION 'CarReserved: % is already reserved.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericcar_assertsellable(p_farmid, v, NULL);
    IF v_price IS NOT NULL AND v.floorprice IS NOT NULL AND v_price < v.floorprice AND NOT p_canoverrideprice
       AND COALESCE((fngenericcar_setting(p_farmid, 'enforceFloorPrice'))::boolean, true) THEN
        RAISE EXCEPTION 'CarPrice: % is below this car''s lowest price. Someone allowed to sell below it must agree this price.', v_price USING ERRCODE = 'P0001';
    END IF;
    v_cust := fngenericcar_ensurecustomer(p_farmid, NULLIF(d->>'customerId', '')::int, COALESCE(d->'customer', '{}'::jsonb), p_by);
    INSERT INTO genericcarreservations (farmid, reservationnumber, genericcarvehicleid, genericcustomerid, reserveddate, expirydate, agreedprice,
        depositrequired, priorstage, salesperson, salespersonstaffid, notes, createdby)
    VALUES (p_farmid, fngenericcar_nextnumber(p_farmid, 'RSV-', 'reservation'), v.genericcarvehicleid, v_cust, v_date,
        COALESCE(NULLIF(d->>'expiryDate', '')::date, v_date + COALESCE((fngenericcar_setting(p_farmid, 'reservationDays'))::int, 7)),
        v_price, COALESCE(NULLIF(d->>'depositRequired', '')::numeric, 0), v.status, NULLIF(d->>'salesperson', ''),
        NULLIF(d->>'salespersonStaffId', '')::int, NULLIF(d->>'notes', ''), p_by)
    RETURNING * INTO r;
    IF v.genericinventoryunitid IS NOT NULL THEN
        INSERT INTO genericinventoryreservations (farmid, genericproductid, reservedquantity, status, reservedat, genericunitid, genericcarreservationid)
        VALUES (p_farmid, v.genericproductid, 1, 'Active', (now() AT TIME ZONE 'utc'), v.genericinventoryunitid, r.reservationid);
        UPDATE genericinventoryunits SET availability = 'Reserved', updatedat = (now() AT TIME ZONE 'utc') WHERE genericinventoryunitid = v.genericinventoryunitid;
    END IF;
    UPDATE genericcarvehicles SET status = 'Reserved', updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcarvehicleid = v.genericcarvehicleid;
    PERFORM fngenericcar_takedeposit(p_farmid, r, d->'deposit', p_by);
    v_out := jsonb_build_object('reservationId', r.reservationid, 'reservationNumber', r.reservationnumber, 'customerId', v_cust,
                                'deposit', fngenericcar_depositpaid(r.reservationid), 'expiryDate', r.expirydate);
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'Reserve', v_out); END IF;
    RETURN v_out;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_reservation_deposit(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r genericcarreservations; v_prev jsonb; v_key text := NULLIF(btrim(p_data->>'requestKey'), ''); v_pay integer; v_out jsonb;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    SELECT * INTO r FROM genericcarreservations WHERE reservationid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reservation % was not found.', p_id USING ERRCODE = 'P0001'; END IF;
    IF r.status <> 'Active' THEN RAISE EXCEPTION 'CarReserve: Reservation % is %.', r.reservationnumber, lower(r.status) USING ERRCODE = 'P0001'; END IF;
    v_pay := fngenericcar_takedeposit(p_farmid, r, p_data, p_by);
    IF v_pay IS NULL THEN RAISE EXCEPTION 'CarDeposit: Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    v_out := jsonb_build_object('reservationId', p_id, 'paymentId', v_pay, 'deposit', fngenericcar_depositpaid(p_id), 'left', fngenericcar_depositleft(p_id));
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'Deposit', v_out); END IF;
    RETURN v_out;
END $$;

-- release the held stock item and put the car back where it was
CREATE OR REPLACE FUNCTION fngenericcar_releasehold(p_farmid text, r genericcarreservations, p_status text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v genericcarvehicles;
BEGIN
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = r.genericcarvehicleid FOR UPDATE;
    UPDATE genericinventoryreservations SET status = CASE WHEN p_status = 'Converted' THEN 'Converted' ELSE 'Released' END,
           releasedquantity = CASE WHEN p_status = 'Converted' THEN releasedquantity ELSE reservedquantity END,
           releasedat = CASE WHEN p_status = 'Converted' THEN releasedat ELSE now() END,
           convertedat = CASE WHEN p_status = 'Converted' THEN now() ELSE convertedat END
    WHERE genericcarreservationid = r.reservationid AND status = 'Active';
    IF v.genericinventoryunitid IS NOT NULL THEN
        UPDATE genericinventoryunits SET availability = 'Available', updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericinventoryunitid = v.genericinventoryunitid AND availability = 'Reserved'
          AND NOT EXISTS (SELECT 1 FROM genericinventoryreservations x WHERE x.genericunitid = v.genericinventoryunitid AND x.status = 'Active');
    END IF;
    IF p_status <> 'Converted' AND v.status = 'Reserved' THEN
        UPDATE genericcarvehicles SET status = CASE WHEN r.priorstage IN ('Received', 'InPrep', 'Available') THEN r.priorstage ELSE 'Available' END,
               updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericcarvehicleid = v.genericcarvehicleid;
    END IF;
    UPDATE genericcarreservations SET status = p_status, closedby = p_by, closedat = (now() AT TIME ZONE 'utc') WHERE reservationid = r.reservationid;
END $$;

-- the forfeited-deposit service (income), created on first use
CREATE OR REPLACE FUNCTION fngenericcar_service(p_farmid text, p_name text, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    SELECT genericserviceid INTO v_id FROM genericservices WHERE farmid = p_farmid AND lower(servicename) = lower(p_name) AND NOT COALESCE(isdeleted, false) LIMIT 1;
    IF v_id IS NULL THEN
        INSERT INTO genericservices (farmid, servicename, defaultprice, estimatedcost, isactive, isdeleted, notes, createdat, createdby)
        VALUES (p_farmid, p_name, 0, 0, true, false, 'Used by the car dealership (725)', (now() AT TIME ZONE 'utc'), p_by)
        RETURNING genericserviceid INTO v_id;
    END IF;
    RETURN v_id;
END $$;

-- cancel: refund, keep as credit, or retain (all or part of) the deposit
CREATE OR REPLACE FUNCTION spgenericcar_reservation_cancel(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); r genericcarreservations; v_left numeric; v_refund numeric; v_retain numeric;
        v_refundid integer; v_sale integer; v_cashbal numeric; v_custbal numeric; v_prev jsonb; v_key text := NULLIF(btrim(d->>'requestKey'), '');
        v_out jsonb; v_now timestamp := (now() AT TIME ZONE 'utc'); v_svc integer;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    SELECT * INTO r FROM genericcarreservations WHERE reservationid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Reservation % was not found.', p_id USING ERRCODE = 'P0001'; END IF;
    IF r.status NOT IN ('Active', 'Expired') THEN RAISE EXCEPTION 'CarReserve: Reservation % is %.', r.reservationnumber, lower(r.status) USING ERRCODE = 'P0001'; END IF;
    v_left := fngenericcar_depositleft(p_id);
    v_refund := round(COALESCE(NULLIF(d->>'refundAmount', '')::numeric, CASE WHEN d->>'handling' = 'Refund' THEN v_left ELSE 0 END), 2);
    v_retain := round(COALESCE(NULLIF(d->>'retainAmount', '')::numeric, CASE WHEN d->>'handling' = 'Retain' THEN v_left ELSE 0 END), 2);
    IF v_refund < 0 OR v_retain < 0 OR v_refund + v_retain > v_left + 0.004 THEN
        RAISE EXCEPTION 'CarDeposit: Refund plus retained (%) is more than the deposit left (%).', v_refund + v_retain, v_left USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(d->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'CarReserve: Give a reason for cancelling.' USING ERRCODE = 'P0001'; END IF;

    IF v_refund > 0 THEN
        IF NULLIF(d->>'cashAccountId', '') IS NULL THEN RAISE EXCEPTION 'CarDeposit: Choose the account the refund is paid from.' USING ERRCODE = 'P0001'; END IF;
        SELECT currentbalance INTO v_cashbal FROM genericcashaccounts WHERE genericcashaccountid = (d->>'cashAccountId')::int AND farmid = p_farmid FOR UPDATE;
        IF v_cashbal IS NULL THEN RAISE EXCEPTION 'Cash account not found.' USING ERRCODE = 'P0001'; END IF;
        IF v_cashbal - v_refund < 0 AND NOT COALESCE((SELECT allownegativebalance FROM genericcashaccounts WHERE genericcashaccountid = (d->>'cashAccountId')::int), false) THEN
            RAISE EXCEPTION 'CarDeposit: The account does not have % to refund.', v_refund USING ERRCODE = 'P0001';
        END IF;
        -- the same records the customer credit refund (473/489) writes, but from THIS deposit's credit
        PERFORM fngenericcar_consumedeposit(p_id, v_refund);
        INSERT INTO genericcustomercreditrefunds (farmid, genericcustomerid, amount, refundmethod, genericcashaccountid, refunddate, reason, status, createdby, approvedby, approvedat)
        VALUES (p_farmid, r.genericcustomerid, v_refund, COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash'), (d->>'cashAccountId')::int, v_now,
                'Vehicle deposit refund ' || r.reservationnumber || ': ' || btrim(d->>'reason'), 'Approved', p_by, p_by, v_now)
        RETURNING genericcustomercreditrefundid INTO v_refundid;
        SELECT currentbalance INTO v_custbal FROM genericcustomers WHERE genericcustomerid = r.genericcustomerid FOR UPDATE;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, r.genericcustomerid, v_now, 'CreditRefund', v_refund, 0, v_custbal + v_refund, 'Vehicle deposit refund ' || r.reservationnumber, p_by);
        UPDATE genericcustomers SET currentbalance = v_custbal + v_refund, updatedat = v_now WHERE genericcustomerid = r.genericcustomerid;
        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid, amount, balanceaftertransaction,
                                             description, createdby, approvedby, approvedat)
        VALUES (p_farmid, (d->>'cashAccountId')::int, v_now, 'CashOut', 'CreditRefund', v_refundid, -v_refund, v_cashbal - v_refund,
                'Vehicle deposit refund ' || r.reservationnumber, p_by, p_by, v_now);
        UPDATE genericcashaccounts SET currentbalance = v_cashbal - v_refund, updatedat = v_now WHERE genericcashaccountid = (d->>'cashAccountId')::int;
    END IF;

    IF v_retain > 0 THEN
        -- kept by the dealer: a service sale of "Forfeited vehicle deposit", paid from the deposit (income, no new cash)
        v_svc := fngenericcar_service(p_farmid, 'Forfeited vehicle deposit', p_by);
        v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => v_now, p_genericcustomerid => r.genericcustomerid, p_branchid => NULL,
            p_salestype => 'CustomerSale', p_saleschannel => 'Car sales counter', p_salespersonstaffid => NULL, p_headerdiscountamount => 0,
            p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => NULL, p_genericcashaccountid => NULL,
            p_receiptnumber => fngenericcar_nextnumber(p_farmid, 'VSF-', 'sale'), p_notes => 'Deposit kept on cancelled reservation ' || r.reservationnumber || ': ' || btrim(d->>'reason'),
            p_createdby => p_by, p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericserviceid', v_svc,
                'description', 'Forfeited vehicle deposit ' || r.reservationnumber, 'quantity', 1, 'unitprice', v_retain, 'discountamount', 0, 'unitfactor', 1, 'taxrate', 0)),
            p_applycreditamount => 0, p_taxinclusive => false);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
        PERFORM fngenericcar_applydeposit(p_farmid, p_id, v_sale, v_retain, p_by);
        IF (SELECT balance FROM genericsales WHERE genericsaleid = v_sale) > 0.004 THEN
            RAISE EXCEPTION 'CarDeposit: The retained deposit did not settle its sale.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    UPDATE genericcarreservations SET closereason = btrim(d->>'reason'), refundid = v_refundid, retainedsaleid = v_sale,
        deposithandling = CASE WHEN v_refund > 0 AND v_retain > 0 THEN 'Mixed' WHEN v_refund > 0 THEN 'Refund' WHEN v_retain > 0 THEN 'Retain'
                               WHEN v_left > 0 THEN 'KeepAsCredit' END
    WHERE reservationid = p_id;
    IF r.status = 'Active' THEN
        PERFORM fngenericcar_releasehold(p_farmid, r, 'Cancelled', p_by);
    ELSE
        UPDATE genericcarreservations SET status = 'Cancelled', closedby = p_by, closedat = v_now WHERE reservationid = p_id;
    END IF;
    v_out := jsonb_build_object('reservationId', p_id, 'refunded', v_refund, 'retained', v_retain, 'keptAsCredit', fngenericcar_depositleft(p_id),
                                'refundId', v_refundid, 'retainedSaleId', v_sale);
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'CancelReservation', v_out); END IF;
    RETURN v_out;
END $$;

-- past their expiry date: the car is free again; the deposit stays as the customer's credit until the dealer decides
CREATE OR REPLACE FUNCTION spgenericcar_reservation_expire(p_farmid text, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE r genericcarreservations; n int := 0;
BEGIN
    FOR r IN SELECT * FROM genericcarreservations WHERE farmid = p_farmid AND status = 'Active'
             AND expirydate < fncompany_businessdate(p_farmid) AND genericsaleid IS NULL FOR UPDATE SKIP LOCKED LOOP
        PERFORM fngenericcar_releasehold(p_farmid, r, 'Expired', COALESCE(p_by, 'system'));
        n := n + 1;
    END LOOP;
    RETURN n;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_reservation_list(p_farmid text, p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
    PERFORM spgenericcar_reservation_expire(p_farmid, 'system');
    RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'reservationId', r.reservationid, 'reservationNumber', r.reservationnumber, 'vehicleId', r.genericcarvehicleid,
        'stockNumber', v.stocknumber, 'vin', v.vin, 'vehicle', concat_ws(' ', v.yearmade, v.make, v.model, v.trimlevel),
        'customerId', r.genericcustomerid, 'customerName', c.customername, 'customerPhone', c.phonenumber,
        'reservedDate', r.reserveddate, 'expiryDate', r.expirydate, 'agreedPrice', r.agreedprice, 'askingPrice', v.askingprice,
        'depositRequired', r.depositrequired, 'depositPaid', fngenericcar_depositpaid(r.reservationid), 'depositLeft', fngenericcar_depositleft(r.reservationid),
        'status', r.status, 'saleId', r.genericsaleid, 'salesperson', r.salesperson, 'notes', r.notes, 'closeReason', r.closereason,
        'depositHandling', r.deposithandling, 'refundId', r.refundid, 'retainedSaleId', r.retainedsaleid,
        'expiringSoon', r.status = 'Active' AND r.expirydate <= fncompany_businessdate(p_farmid) + 2,
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('paymentId', p.genericcustomerpaymentid, 'date', p.paymentdate, 'amount', rp.amount,
                                   'method', p.paymentmethod, 'reference', p.referenceno) ORDER BY p.paymentdate)
                              FROM genericcarreservationpayments rp JOIN genericcustomerpayments p ON p.genericcustomerpaymentid = rp.genericcustomerpaymentid
                              WHERE rp.reservationid = r.reservationid), '[]'::jsonb))
        ORDER BY (r.status = 'Active') DESC, r.expirydate, r.reservationid DESC), '[]'::jsonb)
    FROM genericcarreservations r
    JOIN genericcarvehicles v ON v.genericcarvehicleid = r.genericcarvehicleid
    JOIN genericcustomers c ON c.genericcustomerid = r.genericcustomerid
    WHERE r.farmid = p_farmid AND (p_status IS NULL OR p_status = 'All' OR r.status = p_status));
END $$;

-- ---------------------------------------------------------------------------
-- 5. The Car Sales Counter: one Generic sale for one or more cars
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_expensecategory(p_farmid text, p_name text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    SELECT genericexpensecategoryid INTO v_id FROM genericexpensecategories WHERE farmid = p_farmid AND lower(name) = lower(p_name) LIMIT 1;
    IF v_id IS NULL THEN
        PERFORM spgenericcar_setup(p_farmid);
        SELECT genericexpensecategoryid INTO v_id FROM genericexpensecategories WHERE farmid = p_farmid AND lower(name) = lower(p_name) LIMIT 1;
    END IF;
    IF v_id IS NULL THEN RAISE EXCEPTION 'CarSetup: Expense category "%" is missing.', p_name USING ERRCODE = 'P0001'; END IF;
    RETURN v_id;
END $$;

-- an owed expense to a named party (agent commission), approved
CREATE OR REPLACE FUNCTION fngenericcar_owedexpense(p_farmid text, p_category text, p_to text, p_amount numeric, p_desc text, p_date date, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_sup integer; v_exp integer;
BEGIN
    IF COALESCE(p_amount, 0) <= 0 THEN RETURN NULL; END IF;
    SELECT genericsupplierid INTO v_sup FROM genericsuppliers WHERE farmid = p_farmid AND lower(btrim(suppliername)) = lower(btrim(p_to)) AND NOT COALESCE(isdeleted, false) LIMIT 1;
    IF v_sup IS NULL THEN
        v_sup := spgenericsupplier_insert(p_farmid, btrim(p_to), 'Sales agent', NULL, NULL, NULL, NULL, 0, 0, true, NULL, p_by);
    END IF;
    v_exp := spgenericexpense_insert(p_farmid, p_date::timestamp, fngenericcar_expensecategory(p_farmid, p_category), v_sup, p_desc, round(p_amount, 2),
                                     btrim(p_to), 'Credit'::text, NULL::int, NULL::text, NULL::int, NULL::int, NULL::text, p_by, 0::numeric, NULL::date,
                                     0::numeric, 0::numeric, NULL::int);
    PERFORM spgenericexpense_approve(v_exp, p_farmid, p_by);
    RETURN v_exp;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_sell(p_farmid text, p_data jsonb, p_by text, p_canoverrideprice boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    d jsonb := COALESCE(p_data, '{}'::jsonb); v_key text := NULLIF(btrim(d->>'requestKey'), ''); v_prev jsonb;
    v_quote boolean := COALESCE((d->>'quotation')::boolean, false);
    v_date date := COALESCE(NULLIF(d->>'saleDate', '')::date, fncompany_businessdate(p_farmid));
    v_cust integer; v_res genericcarreservations; v genericcarvehicles; x jsonb; v_items jsonb := '[]'::jsonb; v_cars jsonb := '[]'::jsonb;
    v_sale integer; v_total numeric; v_paid numeric := round(COALESCE(NULLIF(d->>'amountPaid', '')::numeric, 0), 2);
    v_dep numeric := 0; v_price numeric; v_disc numeric; v_line numeric; v_bal numeric; v_receipt text; v_out jsonb;
    v_carsale integer; v_comm numeric; v_commexp integer; v_resids integer[] := '{}'; v_n int := 0; v_itemid integer; v_below text;
    v_buyer text;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    PERFORM spgenericcar_reservation_expire(p_farmid, 'system');
    IF jsonb_typeof(d->'vehicles') IS DISTINCT FROM 'array' OR jsonb_array_length(d->'vehicles') = 0 THEN
        RAISE EXCEPTION 'CarSell: Add at least one vehicle.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(d->>'reservationId', '') IS NOT NULL THEN
        SELECT * INTO v_res FROM genericcarreservations WHERE reservationid = (d->>'reservationId')::int AND farmid = p_farmid FOR UPDATE;
        IF NOT FOUND OR v_res.status <> 'Active' THEN RAISE EXCEPTION 'CarSell: The reservation is no longer active.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    v_cust := COALESCE(v_res.genericcustomerid, fngenericcar_ensurecustomer(p_farmid, NULLIF(d->>'customerId', '')::int, COALESCE(d->'buyer', '{}'::jsonb), p_by));
    IF v_res.reservationid IS NOT NULL AND NULLIF(d->>'customerId', '') IS NOT NULL AND (d->>'customerId')::int <> v_res.genericcustomerid THEN
        RAISE EXCEPTION 'CarSell: The car is reserved for another customer.' USING ERRCODE = 'P0001';
    END IF;
    v_buyer := COALESCE(NULLIF(btrim(d#>>'{buyer,buyerName}'), ''), NULLIF(btrim(d#>>'{buyer,name}'), ''), (SELECT customername FROM genericcustomers WHERE genericcustomerid = v_cust));

    -- the cars and their lines
    FOR x IN SELECT * FROM jsonb_array_elements(d->'vehicles') LOOP
        SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = (x->>'vehicleId')::int AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', x->>'vehicleId' USING ERRCODE = 'P0001'; END IF;
        IF (SELECT count(*) FROM jsonb_array_elements(d->'vehicles') y WHERE (y->>'vehicleId')::int = v.genericcarvehicleid) > 1 THEN
            RAISE EXCEPTION 'CarSell: % is on the sale twice.', v.stocknumber USING ERRCODE = 'P0001';
        END IF;
        IF v.ownership = 'Consignment' THEN
            RAISE EXCEPTION 'CarSell: % is a consignment car. Sell it from Consignment so the owner''s share is handled.', v.stocknumber USING ERRCODE = 'P0001';
        END IF;
        -- the car reserved for this customer: its reservation (one sale can take several reserved cars)
        IF v.status = 'Reserved' THEN
            SELECT * INTO v_res FROM genericcarreservations WHERE genericcarvehicleid = v.genericcarvehicleid AND status = 'Active' FOR UPDATE;
            IF v_res.genericcustomerid <> v_cust THEN
                RAISE EXCEPTION 'CarReserved: % is reserved (%) for another customer.', v.stocknumber, v_res.reservationnumber USING ERRCODE = 'P0001';
            END IF;
            v_resids := v_resids || v_res.reservationid;
            PERFORM fngenericcar_assertsellable(p_farmid, v, v_res.reservationid);
        ELSE
            PERFORM fngenericcar_assertsellable(p_farmid, v, NULL);
        END IF;
        v_price := round(COALESCE(NULLIF(x->>'price', '')::numeric, v_res.agreedprice, v.askingprice, 0), 2);
        v_disc := round(COALESCE(NULLIF(x->>'discount', '')::numeric, 0), 2);
        IF v_price <= 0 THEN RAISE EXCEPTION 'CarSell: Enter the price for %.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
        IF v_disc < 0 OR v_disc >= v_price THEN RAISE EXCEPTION 'CarSell: The discount on % is not right.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
        IF v.floorprice IS NOT NULL AND v_price - v_disc < v.floorprice AND COALESCE((fngenericcar_setting(p_farmid, 'enforceFloorPrice'))::boolean, true) THEN
            IF NOT p_canoverrideprice THEN
                RAISE EXCEPTION 'CarPrice: % would sell for %, below its lowest price %. Someone allowed to sell below it must do this sale.',
                    v.stocknumber, v_price - v_disc, v.floorprice USING ERRCODE = 'P0001';
            END IF;
            v_below := p_by;
        END IF;
        v_items := v_items || jsonb_build_object(
            'itemtype', 'Product', 'genericproductid', v.genericproductid,
            'description', concat_ws(' ', v.yearmade, v.make, v.model, v.trimlevel) || ' — ' || v.vin || ' (' || v.stocknumber || ')',
            'quantity', 1, 'unitprice', v_price, 'discountamount', v_disc, 'saleunit', 'vehicle', 'unitfactor', 1,
            'taxmode', NULLIF(x->>'taxMode', ''), 'taxrate', NULLIF(x->>'taxRate', '')::numeric, 'taxamount', NULLIF(x->>'taxAmount', '')::numeric,
            'taxinclusive', NULLIF(x->>'taxInclusive', '')::boolean,
            'tracking', CASE WHEN v.genericinventoryunitid IS NOT NULL THEN jsonb_build_array(jsonb_build_object('unitId', v.genericinventoryunitid)) END);
        v_cars := v_cars || jsonb_build_object('vehicleId', v.genericcarvehicleid, 'price', v_price, 'discount', v_disc, 'x', x,
                                               'reservationId', CASE WHEN v.status = 'Reserved' THEN v_res.reservationid END, 'below', v_below);
        v_below := NULL;
    END LOOP;
    -- extras (warranty, registration, accessories...) as service lines
    FOR x IN SELECT * FROM jsonb_array_elements(COALESCE(d->'extras', '[]'::jsonb)) LOOP
        IF COALESCE((x->>'price')::numeric, 0) > 0 THEN
            v_items := v_items || jsonb_build_object('itemtype', 'Service',
                'genericserviceid', COALESCE(NULLIF(x->>'serviceId', '')::int, fngenericcar_service(p_farmid, COALESCE(NULLIF(btrim(x->>'description'), ''), 'Vehicle extra'), p_by)),
                'description', COALESCE(NULLIF(btrim(x->>'description'), ''), 'Vehicle extra'), 'quantity', 1, 'unitprice', round((x->>'price')::numeric, 2),
                'discountamount', 0, 'unitfactor', 1, 'taxrate', NULLIF(x->>'taxRate', '')::numeric);
        END IF;
    END LOOP;

    v_receipt := COALESCE(NULLIF(btrim(d->>'receiptNumber'), ''), fngenericcar_nextnumber(p_farmid, CASE WHEN v_quote THEN 'VQ-' ELSE 'VS-' END, 'sale'));
    v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => v_date::timestamp, p_genericcustomerid => v_cust, p_branchid => NULL,
        p_salestype => 'CustomerSale', p_saleschannel => 'Car sales counter', p_salespersonstaffid => NULLIF(d->>'salespersonStaffId', '')::int,
        p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => CASE WHEN v_quote THEN 0 ELSE v_paid END,
        p_paymentmethod => CASE WHEN v_paid > 0 AND NOT v_quote THEN COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash') END,
        p_genericcashaccountid => CASE WHEN v_paid > 0 AND NOT v_quote THEN NULLIF(d->>'cashAccountId', '')::int END,
        p_receiptnumber => v_receipt, p_notes => NULLIF(d->>'notes', ''), p_createdby => p_by, p_items => v_items,
        p_applycreditamount => 0, p_taxinclusive => COALESCE((d->>'taxInclusive')::boolean, false));
    IF d ? 'projects' AND jsonb_typeof(d->'projects') = 'object' THEN
        PERFORM spgenericproject_attach(p_farmid, 'Sale', v_sale, d->'projects', p_by);
    END IF;
    v_total := (SELECT totalamount FROM genericsales WHERE genericsaleid = v_sale);
    IF NOT v_quote THEN
        -- deposits that will be applied
        SELECT COALESCE(sum(fngenericcar_depositleft(rid)), 0) INTO v_dep FROM unnest(v_resids) rid;
        IF v_paid + LEAST(v_dep, v_total) > v_total + 0.004 THEN
            RAISE EXCEPTION 'CarSell: Paid now (%) plus the deposit (%) is more than the sale (%).', v_paid, LEAST(v_dep, v_total), v_total USING ERRCODE = 'P0001';
        END IF;
        IF v_paid + LEAST(v_dep, v_total) < v_total - 0.004 AND NOT COALESCE((fngenericcar_setting(p_farmid, 'allowPartialPayments'))::boolean, true) THEN
            RAISE EXCEPTION 'CarSell: Part payment is switched off in Dealership settings; collect the full % first.', v_total USING ERRCODE = 'P0001';
        END IF;
        IF v_paid > 0 AND NULLIF(d->>'cashAccountId', '') IS NULL THEN
            RAISE EXCEPTION 'CarSell: Choose the account the payment went into.' USING ERRCODE = 'P0001';
        END IF;
        -- the reservations point at this sale BEFORE approval, so their held cars may leave on it
        UPDATE genericcarreservations SET genericsaleid = v_sale WHERE reservationid = ANY (v_resids);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
        v_dep := 0;
        FOR v_n IN SELECT unnest(v_resids) LOOP
            v_dep := v_dep + fngenericcar_applydeposit(p_farmid, v_n, v_sale, NULL, p_by);
        END LOOP;
        FOR v_res IN SELECT * FROM genericcarreservations WHERE reservationid = ANY (v_resids) LOOP
            PERFORM fngenericcar_releasehold(p_farmid, v_res, 'Converted', p_by);
        END LOOP;
    END IF;

    -- the car sale records (KYC, plan, agent), one per car
    v_n := 0;
    FOR x IN SELECT * FROM jsonb_array_elements(v_cars) LOOP
        v_n := v_n + 1;
        SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = (x->>'vehicleId')::int;
        SELECT i.genericsaleitemid, i.linetotal INTO v_itemid, v_line FROM genericsaleitems i
        WHERE i.genericsaleid = v_sale AND i.genericproductid = v.genericproductid
          AND i.description LIKE '%' || v.vin || '%' ORDER BY i.genericsaleitemid LIMIT 1;
        v_comm := CASE WHEN NULLIF(d#>>'{commission,type}', '') = 'Percent' THEN round(((x->>'price')::numeric - (x->>'discount')::numeric) * (d#>>'{commission,rate}')::numeric / 100, 2)
                       WHEN NULLIF(d#>>'{commission,type}', '') = 'Flat' AND v_n = 1 THEN round((d#>>'{commission,amount}')::numeric, 2) ELSE 0 END;
        v_commexp := CASE WHEN v_quote OR v_comm <= 0 OR NULLIF(btrim(d#>>'{commission,agentName}'), '') IS NULL THEN NULL
                          ELSE fngenericcar_owedexpense(p_farmid, 'Sales Agent Commission', d#>>'{commission,agentName}', v_comm,
                                   'Agent commission: ' || v.stocknumber || ' (' || v_receipt || ')', v_date, p_by) END;
        INSERT INTO genericcarsales (farmid, genericcarvehicleid, genericsaleid, genericsaleitemid, genericcustomerid, saledate, buyertype, buyername, buyerphone,
            buyeremail, buyeraddress, buyerghanacard, companyname, companytin, companyregno, contactperson, askingprice, agreedprice, discount, saletotal,
            tradeinvalue, deposit, depositapplied, depositmethod, paymentplan, bankname, bankfacilityref, bankamount, agentname, agentphone, commissiontype,
            commissionrate, commissionamount, commissionexpenseid, consignpayout, landedcostatsale, registrationby, notes, status, reservationid,
            salespersonstaffid, pricebelowfloorby, quoteexpiry, createdby)
        VALUES (p_farmid, v.genericcarvehicleid, v_sale, v_itemid, v_cust, v_date, COALESCE(NULLIF(d#>>'{buyer,buyerType}', ''), 'Individual'),
            v_buyer, NULLIF(d#>>'{buyer,buyerPhone}', ''), NULLIF(d#>>'{buyer,buyerEmail}', ''), NULLIF(d#>>'{buyer,buyerAddress}', ''),
            NULLIF(upper(d#>>'{buyer,buyerGhanaCard}'), ''), NULLIF(d#>>'{buyer,companyName}', ''), NULLIF(d#>>'{buyer,companyTin}', ''),
            NULLIF(d#>>'{buyer,companyRegNo}', ''), NULLIF(d#>>'{buyer,contactPerson}', ''), v.askingprice, (x->>'price')::numeric, (x->>'discount')::numeric,
            COALESCE(v_line, (x->>'price')::numeric - (x->>'discount')::numeric), 0,
            CASE WHEN (x->>'reservationId') IS NOT NULL THEN fngenericcar_depositpaid((x->>'reservationId')::int) ELSE 0 END,
            CASE WHEN (x->>'reservationId') IS NOT NULL AND NOT v_quote THEN
                 COALESCE((SELECT sum(ca.amountapplied) FROM customerpaymentallocation ca JOIN genericcarreservationpayments rp ON rp.genericcustomerpaymentid = ca.paymentid
                           WHERE ca.saleid = v_sale AND ca.module = 'generic' AND rp.reservationid = (x->>'reservationId')::int), 0) ELSE 0 END,
            NULLIF(d->>'paymentMethod', ''), COALESCE(NULLIF(d->>'paymentPlan', ''), 'Full'), NULLIF(d#>>'{bank,name}', ''), NULLIF(d#>>'{bank,facilityRef}', ''),
            NULLIF(d#>>'{bank,amount}', '')::numeric, NULLIF(d#>>'{commission,agentName}', ''), NULLIF(d#>>'{commission,agentPhone}', ''),
            NULLIF(d#>>'{commission,type}', ''), NULLIF(d#>>'{commission,rate}', '')::numeric, v_comm, v_commexp, 0,
            CASE WHEN v.genericinventoryunitid IS NOT NULL THEN (fngenericcar_unitcosts(p_farmid, v.genericinventoryunitid)->>'complete')::numeric
                 ELSE fngenericcar_landedcost(p_farmid, v.genericcarvehicleid) END,
            COALESCE(NULLIF(d->>'registrationBy', ''), 'Dealer'), NULLIF(d->>'notes', ''), CASE WHEN v_quote THEN 'Quote' ELSE 'Active' END,
            NULLIF(x->>'reservationId', '')::int, NULLIF(d->>'salespersonStaffId', '')::int, x->>'below',
            CASE WHEN v_quote THEN COALESCE(NULLIF(d->>'quoteExpiry', '')::date, v_date + 14) END, p_by)
        RETURNING genericcarsaleid INTO v_carsale;
        IF jsonb_typeof(d->'instalments') = 'array' AND v_n = 1 THEN
            INSERT INTO genericcarinstalments (farmid, genericcarsaleid, dueno, duedate, amount)
            SELECT p_farmid, v_carsale, (i->>'dueNo')::int, (i->>'dueDate')::date, round((i->>'amount')::numeric, 2)
            FROM jsonb_array_elements(d->'instalments') i;
        END IF;
        -- an older one-car record (no stock item): its stage moves here; a stock item's moves with the sale
        IF NOT v_quote AND v.genericinventoryunitid IS NULL THEN
            UPDATE genericcarvehicles SET status = 'SoldPendingDvla', updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcarvehicleid = v.genericcarvehicleid;
        END IF;
    END LOOP;

    SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = v_sale;
    v_out := jsonb_build_object('saleId', v_sale, 'receiptNumber', v_receipt, 'customerId', v_cust, 'quotation', v_quote, 'total', v_total,
                                'paidNow', CASE WHEN v_quote THEN 0 ELSE v_paid END, 'depositApplied', v_dep, 'balance', v_bal,
                                'vehicles', (SELECT jsonb_agg(c->'vehicleId') FROM jsonb_array_elements(v_cars) c));
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, CASE WHEN v_quote THEN 'Quote' ELSE 'Sell' END, v_out); END IF;
    RETURN v_out;
END $$;

-- a quotation the customer accepts: the same draft sale is approved (prices as quoted)
CREATE OR REPLACE FUNCTION spgenericcar_quote_confirm(p_farmid text, p_saleid integer, p_data jsonb, p_by text, p_canoverrideprice boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); cs record; v genericcarvehicles; v_paid numeric := round(COALESCE(NULLIF(d->>'amountPaid', '')::numeric, 0), 2);
        v_resids integer[] := '{}'; v_res genericcarreservations; v_dep numeric := 0; v_total numeric; n int; v_prev jsonb; v_key text := NULLIF(btrim(d->>'requestKey'), '');
        v_out jsonb;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    IF (SELECT status FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid FOR UPDATE) IS DISTINCT FROM 'Draft' THEN
        RAISE EXCEPTION 'CarQuote: Quotation % is not open.', p_saleid USING ERRCODE = 'P0001';
    END IF;
    FOR cs IN SELECT * FROM genericcarsales WHERE genericsaleid = p_saleid AND status = 'Quote' LOOP
        SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = cs.genericcarvehicleid FOR UPDATE;
        IF v.status = 'Reserved' THEN
            SELECT * INTO v_res FROM genericcarreservations WHERE genericcarvehicleid = v.genericcarvehicleid AND status = 'Active';
            IF v_res.genericcustomerid <> cs.genericcustomerid THEN
                RAISE EXCEPTION 'CarReserved: % is now reserved for another customer.', v.stocknumber USING ERRCODE = 'P0001';
            END IF;
            v_resids := v_resids || v_res.reservationid;
            PERFORM fngenericcar_assertsellable(p_farmid, v, v_res.reservationid);
        ELSE
            PERFORM fngenericcar_assertsellable(p_farmid, v, NULL);
        END IF;
        IF v.floorprice IS NOT NULL AND cs.saletotal < v.floorprice AND NOT p_canoverrideprice
           AND COALESCE((fngenericcar_setting(p_farmid, 'enforceFloorPrice'))::boolean, true) THEN
            RAISE EXCEPTION 'CarPrice: % was quoted below its lowest price.', v.stocknumber USING ERRCODE = 'P0001';
        END IF;
    END LOOP;
    IF NOT FOUND AND NOT EXISTS (SELECT 1 FROM genericcarsales WHERE genericsaleid = p_saleid AND status = 'Quote') THEN
        RAISE EXCEPTION 'CarQuote: Sale % is not a vehicle quotation.', p_saleid USING ERRCODE = 'P0001';
    END IF;
    v_total := (SELECT totalamount FROM genericsales WHERE genericsaleid = p_saleid);
    SELECT COALESCE(sum(fngenericcar_depositleft(rid)), 0) INTO v_dep FROM unnest(v_resids) rid;
    IF v_paid + LEAST(v_dep, v_total) > v_total + 0.004 THEN
        RAISE EXCEPTION 'CarSell: Paid now plus the deposit is more than the sale.' USING ERRCODE = 'P0001';
    END IF;
    IF v_paid + LEAST(v_dep, v_total) < v_total - 0.004 AND NOT COALESCE((fngenericcar_setting(p_farmid, 'allowPartialPayments'))::boolean, true) THEN
        RAISE EXCEPTION 'CarSell: Part payment is switched off in Dealership settings.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsales SET amountpaid = v_paid, balance = totalamount - v_paid, saledate = COALESCE(NULLIF(d->>'saleDate', '')::timestamp, saledate),
           paymentmethod = CASE WHEN v_paid > 0 THEN COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash') END,
           genericcashaccountid = CASE WHEN v_paid > 0 THEN NULLIF(d->>'cashAccountId', '')::int END,
           receiptnumber = regexp_replace(receiptnumber, '^VQ-', 'VS-')
    WHERE genericsaleid = p_saleid;
    UPDATE genericcarreservations SET genericsaleid = p_saleid WHERE reservationid = ANY (v_resids);
    PERFORM spgenericsale_approve(p_saleid, p_farmid, p_by);
    v_dep := 0;
    FOR n IN SELECT unnest(v_resids) LOOP v_dep := v_dep + fngenericcar_applydeposit(p_farmid, n, p_saleid, NULL, p_by); END LOOP;
    FOR v_res IN SELECT * FROM genericcarreservations WHERE reservationid = ANY (v_resids) LOOP
        PERFORM fngenericcar_releasehold(p_farmid, v_res, 'Converted', p_by);
    END LOOP;
    UPDATE genericcarsales SET status = 'Active', reservationid = COALESCE(reservationid,
               (SELECT r.reservationid FROM genericcarreservations r WHERE r.genericcarvehicleid = genericcarsales.genericcarvehicleid AND r.genericsaleid = p_saleid LIMIT 1)),
           depositapplied = COALESCE((SELECT sum(ca.amountapplied) FROM customerpaymentallocation ca JOIN genericcarreservationpayments rp ON rp.genericcustomerpaymentid = ca.paymentid
                                      JOIN genericcarreservations r ON r.reservationid = rp.reservationid
                                      WHERE ca.saleid = p_saleid AND ca.module = 'generic' AND r.genericcarvehicleid = genericcarsales.genericcarvehicleid), 0),
           saledate = COALESCE(NULLIF(d->>'saleDate', '')::date, saledate), updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericsaleid = p_saleid AND status = 'Quote';
    UPDATE genericcarvehicles SET status = 'SoldPendingDvla', updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarvehicleid IN (SELECT genericcarvehicleid FROM genericcarsales WHERE genericsaleid = p_saleid) AND genericinventoryunitid IS NULL;
    v_out := jsonb_build_object('saleId', p_saleid, 'depositApplied', v_dep, 'balance', (SELECT balance FROM genericsales WHERE genericsaleid = p_saleid),
                                'receiptNumber', (SELECT receiptnumber FROM genericsales WHERE genericsaleid = p_saleid));
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'ConfirmQuote', v_out); END IF;
    RETURN v_out;
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_quote_cancel(p_farmid text, p_saleid integer, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericcarsales WHERE genericsaleid = p_saleid AND farmid = p_farmid AND status = 'Quote') THEN
        RAISE EXCEPTION 'CarQuote: Sale % is not an open vehicle quotation.', p_saleid USING ERRCODE = 'P0001';
    END IF;
    PERFORM spgenericsale_cancel(p_saleid, p_farmid, p_by, COALESCE(NULLIF(btrim(p_reason), ''), 'Quotation not taken'));
    UPDATE genericcarsales SET status = 'Void', voidreason = COALESCE(NULLIF(btrim(p_reason), ''), 'Quotation not taken'), updatedby = p_by,
           updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericsaleid = p_saleid AND status = 'Quote';
END $$;

-- ---------------------------------------------------------------------------
-- 6. Release (handing the car over)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_releasecheck(p_farmid text, p_vehicleid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH cs AS (SELECT c.*, s.balance, s.status AS salestatus FROM genericcarsales c LEFT JOIN genericsales s ON s.genericsaleid = c.genericsaleid
                WHERE c.genericcarvehicleid = p_vehicleid AND c.farmid = p_farmid AND c.status = 'Active' ORDER BY c.genericcarsaleid DESC LIMIT 1)
    SELECT jsonb_build_object(
        'sold', EXISTS (SELECT 1 FROM cs),
        'balance', COALESCE((SELECT balance FROM cs), 0),
        'needsFullPayment', COALESCE((fngenericcar_setting(p_farmid, 'releaseRequiresFullPayment'))::boolean, true),
        'needsApproval', COALESCE((fngenericcar_setting(p_farmid, 'releaseRequiresApproval'))::boolean, false),
        'approved', (SELECT releaseapprovedby IS NOT NULL FROM cs),
        'released', (SELECT releasedat IS NOT NULL FROM cs),
        'missingDocs', fngenericcar_missingdocs(p_farmid, p_vehicleid),
        'blocks', (SELECT COALESCE(jsonb_agg(b), '[]'::jsonb) FROM (
            SELECT 'Not sold yet' AS b WHERE NOT EXISTS (SELECT 1 FROM cs)
            UNION ALL SELECT 'GHS ' || to_char((SELECT balance FROM cs), 'FM999,999,990.00') || ' still owed'
                WHERE COALESCE((fngenericcar_setting(p_farmid, 'releaseRequiresFullPayment'))::boolean, true) AND COALESCE((SELECT balance FROM cs), 0) > 0.004
            UNION ALL SELECT 'Release not approved yet'
                WHERE COALESCE((fngenericcar_setting(p_farmid, 'releaseRequiresApproval'))::boolean, false) AND (SELECT releaseapprovedby FROM cs) IS NULL
            UNION ALL SELECT 'Missing document: ' || t FROM jsonb_array_elements_text(fngenericcar_missingdocs(p_farmid, p_vehicleid)) t) q));
$$;

CREATE OR REPLACE FUNCTION spgenericcar_release_approve(p_farmid text, p_vehicleid integer, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN
    UPDATE genericcarsales SET releaseapprovedby = p_by, releaseapprovedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarsaleid = (SELECT genericcarsaleid FROM genericcarsales WHERE genericcarvehicleid = p_vehicleid AND farmid = p_farmid AND status = 'Active'
                              ORDER BY genericcarsaleid DESC LIMIT 1);
    IF NOT FOUND THEN RAISE EXCEPTION 'CarRelease: This car has no active sale.' USING ERRCODE = 'P0001'; END IF;
    RETURN fngenericcar_releasecheck(p_farmid, p_vehicleid);
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_release(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text, p_canoverride boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); c jsonb; v_cs integer; v_override boolean := COALESCE((d->>'override')::boolean, false);
BEGIN
    PERFORM 1 FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid AND farmid = p_farmid FOR UPDATE;
    c := fngenericcar_releasecheck(p_farmid, p_vehicleid);
    IF NOT (c->>'sold')::boolean THEN RAISE EXCEPTION 'CarRelease: This car is not sold.' USING ERRCODE = 'P0001'; END IF;
    IF (c->>'released')::boolean THEN RAISE EXCEPTION 'CarRelease: This car was already released.' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_array_length(c->'blocks') > 0 THEN
        IF NOT v_override THEN
            RAISE EXCEPTION 'CarRelease: The car cannot be released yet: %.', (SELECT string_agg(b, '; ') FROM jsonb_array_elements_text(c->'blocks') b) USING ERRCODE = 'P0001';
        END IF;
        IF NOT p_canoverride THEN
            RAISE EXCEPTION 'CarRelease: Only someone allowed to override release rules can release it now (%).',
                (SELECT string_agg(b, '; ') FROM jsonb_array_elements_text(c->'blocks') b) USING ERRCODE = 'P0001';
        END IF;
        IF NULLIF(btrim(d->>'overrideReason'), '') IS NULL THEN RAISE EXCEPTION 'CarRelease: Give the reason for the override.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    SELECT genericcarsaleid INTO v_cs FROM genericcarsales WHERE genericcarvehicleid = p_vehicleid AND status = 'Active' ORDER BY genericcarsaleid DESC LIMIT 1;
    UPDATE genericcarsales SET delivereddate = COALESCE(NULLIF(d->>'deliveredDate', '')::date, fncompany_businessdate(p_farmid)),
           receivedby = NULLIF(d->>'receivedBy', ''), gatepass = COALESCE(d->'gatePass', gatepass), releasedby = p_by, releasedat = (now() AT TIME ZONE 'utc'),
           releaseoverride = CASE WHEN jsonb_array_length(c->'blocks') > 0 THEN (SELECT string_agg(b, '; ') FROM jsonb_array_elements_text(c->'blocks') b) || ' — ' || btrim(d->>'overrideReason') END,
           updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarsaleid = v_cs;
    UPDATE genericcarvehicles SET status = 'Delivered', updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcarvehicleid = p_vehicleid;
    RETURN jsonb_build_object('vehicleId', p_vehicleid, 'released', true, 'override', jsonb_array_length(c->'blocks') > 0);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Money reports the deposits rely on
-- ---------------------------------------------------------------------------
-- 7a. refunded customer credit (CreditRefund) was paid out of a cash account but missing from Cash Flow
DO $$
DECLARE v text := pg_get_functiondef('spgenericcashflow_rows(text, timestamp without time zone, timestamp without time zone)'::regprocedure);
BEGIN
    v := replace(v, E'\r', '');
    IF position('''CreditRefund''' IN v) = 0 THEN
        v := replace(v, $o$AND  t.sourcetype IN ('Refund', 'SaleReversal')$o$, $n$AND  t.sourcetype IN ('Refund', 'SaleReversal', 'CreditRefund')   -- 725: customer credit / deposit refunds$n$);
        IF position('''CreditRefund''' IN v) = 0 THEN RAISE EXCEPTION '725: cash-flow refund patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- 7b. Balance Sheet: what is held for customers (deposits, advances, overpayments) came from the open-invoice
--     balances, which are never negative, so it was always 0 and showed up as "unexplained"
DO $$
DECLARE v text := pg_get_functiondef('spgenericreport_balancesheet'::regproc);
BEGIN
    v := replace(v, E'\r', '');
    IF position('725: held for customers' IN v) = 0 THEN
        IF (length(v) - length(replace(v, 'FROM spgenericcustomerbalances(p_farmid);', ''))) <> length('FROM spgenericcustomerbalances(p_farmid);') THEN
            RAISE EXCEPTION '725: balance sheet anchor not unique';
        END IF;
        v := replace(v, $o$FROM spgenericcustomerbalances(p_farmid);$o$, $n$FROM spgenericcustomerbalances(p_farmid);
    -- 725: held for customers = their unused credit (deposits, advances, overpayments)
    SELECT coalesce(sum(cr."RemainingBalance"), 0) INTO v_cust_credit
    FROM genericcustomercredits cr WHERE cr."FarmId" = p_farmid AND cr."Status" = 'Active' AND cr."RemainingBalance" > 0;$n$);
        IF position('725: held for customers' IN v) = 0 THEN RAISE EXCEPTION '725: balance sheet patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 8. Vehicle JSON: the reservation on the car
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_reservationjson(p_farmid text, p_vehicleid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('reservationId', r.reservationid, 'reservationNumber', r.reservationnumber, 'customerId', r.genericcustomerid,
        'customerName', c.customername, 'reservedDate', r.reserveddate, 'expiryDate', r.expirydate, 'agreedPrice', r.agreedprice,
        'depositPaid', fngenericcar_depositpaid(r.reservationid), 'depositLeft', fngenericcar_depositleft(r.reservationid))
    FROM genericcarreservations r JOIN genericcustomers c ON c.genericcustomerid = r.genericcustomerid
    WHERE r.genericcarvehicleid = p_vehicleid AND r.farmid = p_farmid AND r.status = 'Active';
$$;
DO $$
DECLARE v text := pg_get_functiondef('fngenericcar_vehiclejson'::regproc);
BEGIN
    v := replace(v, E'\r', '');
    IF position('fngenericcar_reservationjson' IN v) = 0 THEN
        v := replace(v, $o$'sellable', g.status = ANY$o$, $n$'reservation', fngenericcar_reservationjson(p_farmid, g.genericcarvehicleid),
        'release', CASE WHEN g.status IN ('SoldPendingDvla', 'Delivered') THEN fngenericcar_releasecheck(p_farmid, g.genericcarvehicleid) END,
        'sellable', g.status = ANY$n$);
        IF position('fngenericcar_reservationjson' IN v) = 0 THEN RAISE EXCEPTION '725: vehicle json patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;
