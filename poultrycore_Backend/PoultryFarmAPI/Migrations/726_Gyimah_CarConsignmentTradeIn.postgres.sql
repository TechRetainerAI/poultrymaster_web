-- 726_Gyimah_CarConsignmentTradeIn.postgres.sql
-- Phase 4 (car dealership on the Generic engine), part 3: consignment and trade-ins.
--
-- Consignment (the owner keeps ownership until the car is sold; the car is never the dealer's stock):
--   * Agency (default): the dealer sells on the owner's behalf. Revenue = the dealer's commission
--     (+ costs it recovers from the owner) as service lines of a Generic sale. The owner's share is
--     NOT revenue: the buyer owes it as a customer debt ("Consignment"), and the dealer owes it to
--     the owner as a supplier debt, paid by an ordinary supplier payment (Settle owner).
--   * Principal: at the sale the dealer buys the car from the owner (a Generic purchase, unpaid, at
--     the owner's share) and sells it as its own car (revenue gross, cost of sale = the owner's share).
--   * Costs the dealer pays on a consignment car are expenses; those charged to the owner are
--     recovered at the sale (or billed to the owner if the car goes back).
-- Trade-in (the buyer's car taken in part payment), with no cash:
--   * the dealer buys the trade-in car from the buyer (a Generic purchase, unpaid, at the agreed value);
--   * one non-cash settlement offsets the two: a customer payment 'TradeInOffset' (no cash account)
--     applied to the sale, and a supplier payment 'TradeInOffset' (credit kind) applied to the purchase.
--   Cash Flow ignores both; the customer's and the supplier's balances both drop by the value.
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Non-cash settlements stay out of Cash Flow
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsupplier_iscreditkind(p_sourcetype text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(p_sourcetype, '') IN ('SupplierCreditNote', 'SupplierOpeningCredit', 'SupplierManualCredit', 'TradeInOffset');
$$;

DO $$
DECLARE v text := pg_get_functiondef('spgenericcashflow_rows(text, timestamp without time zone, timestamp without time zone)'::regprocedure);
BEGIN
    v := replace(v, E'\r', '');
    IF position('726: non-cash' IN v) = 0 THEN
        -- 1. customer receipts
        v := replace(v, $o$    FROM   genericcustomerpayments p
    WHERE  lower(p.farmid::text) = lower(p_farmid)
      AND  COALESCE(p.amount, 0) > 0
      -- 483: a reversed payment WAS received on its day; its reversal is its own row (1b)$o$,
                        $n$    FROM   genericcustomerpayments p
    WHERE  lower(p.farmid::text) = lower(p_farmid)
      AND  COALESCE(p.amount, 0) > 0
      AND  COALESCE(p.sourcetype, '') <> 'TradeInOffset'   -- 726: non-cash settlement (trade-in)
      -- 483: a reversed payment WAS received on its day; its reversal is its own row (1b)$n$);
        IF position('726: non-cash' IN v) = 0 THEN RAISE EXCEPTION '726: cash-flow receipt patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- customer / supplier debts may come from a consignment sale
ALTER TABLE genericcustomerdebts DROP CONSTRAINT IF EXISTS genericcustomerdebts_entrytype_check;
ALTER TABLE genericcustomerdebts ADD CONSTRAINT genericcustomerdebts_entrytype_check
    CHECK (entrytype IN ('OpeningBalance', 'HistoricalDebt', 'Adjustment', 'Migration', 'ExternalTransaction', 'Other', 'Consignment'));
ALTER TABLE genericsupplierdebts DROP CONSTRAINT IF EXISTS genericsupplierdebts_entrytype_check;
ALTER TABLE genericsupplierdebts ADD CONSTRAINT genericsupplierdebts_entrytype_check
    CHECK (entrytype IN ('OpeningBalance', 'HistoricalDebt', 'Adjustment', 'Migration', 'ExternalTransaction', 'Other', 'Consignment'));
DO $$
DECLARE f text; v text;
BEGIN
    FOREACH f IN ARRAY ARRAY['spgenericcustomerdebt_create', 'spgenericsupplierdebt_create'] LOOP
        v := replace(pg_get_functiondef(f::regproc), E'\r', '');
        IF position('''Consignment''' IN v) = 0 THEN
            v := replace(v, $o$'Migration', 'ExternalTransaction', 'Other')$o$, $n$'Migration', 'ExternalTransaction', 'Other', 'Consignment')$n$);
            IF position('''Consignment''' IN v) = 0 THEN RAISE EXCEPTION '726: % entry type patch did not apply', f; END IF;
            EXECUTE v;
        END IF;
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Consignment agreements
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericcarconsignments (
    consignmentid       serial PRIMARY KEY,
    farmid              text    NOT NULL,
    consignmentnumber   text    NOT NULL,
    genericcarvehicleid integer NOT NULL,
    ownersupplierid     integer NOT NULL,
    ownercustomerid     integer NULL,
    ownername           text    NOT NULL,
    ownerphone          text    NULL,
    ownerghanacard      text    NULL,
    owneraddress        text    NULL,
    treatment           text    NOT NULL DEFAULT 'Agency',
    startdate           date    NOT NULL,
    enddate             date    NULL,
    ownerprice          numeric(14,2) NULL,     -- what the owner gets (the dealer keeps the rest)
    commissiontype      text    NOT NULL DEFAULT 'Percent',
    commissionrate      numeric(9,4) NULL,
    commissionamount    numeric(14,2) NULL,
    minimumprice        numeric(14,2) NULL,
    costresponsibility  text    NOT NULL DEFAULT 'Dealer',
    status              text    NOT NULL DEFAULT 'Active',
    genericsaleid       integer NULL,
    saleprice           numeric(14,2) NULL,
    commissionearned    numeric(14,2) NULL,
    costsrecovered      numeric(14,2) NULL,
    ownershare          numeric(14,2) NULL,
    customerdebtid      integer NULL,
    supplierdebtid      integer NULL,
    purchaseid          integer NULL,
    returneddate        date    NULL,
    returnreason        text    NULL,
    returnchargesaleid  integer NULL,
    agreementurl        text    NULL,
    notes               text    NULL,
    createdby           text    NULL,
    createdat           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat           timestamp NULL,
    CONSTRAINT ck_genericcarconsignments_treat CHECK (treatment IN ('Agency', 'Principal')),
    CONSTRAINT ck_genericcarconsignments_comm CHECK (commissiontype IN ('Percent', 'Flat', 'OwnerPrice')),
    CONSTRAINT ck_genericcarconsignments_costs CHECK (costresponsibility IN ('Dealer', 'Owner')),
    CONSTRAINT ck_genericcarconsignments_status CHECK (status IN ('Active', 'Sold', 'Settled', 'Returned', 'Cancelled'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarconsignments_number ON genericcarconsignments (farmid, consignmentnumber);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcarconsignments_active ON genericcarconsignments (genericcarvehicleid) WHERE status = 'Active';

CREATE TABLE IF NOT EXISTS genericcarconsignmentcosts (
    consignmentcostid serial PRIMARY KEY,
    consignmentid     integer NOT NULL REFERENCES genericcarconsignments (consignmentid),
    genericexpenseid  integer NOT NULL,
    amount            numeric(14,2) NOT NULL,
    chargetoowner     boolean NOT NULL DEFAULT false,
    recovered         boolean NOT NULL DEFAULT false,
    createdat         timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);

CREATE OR REPLACE FUNCTION fngenericcar_ensuresupplier(p_farmid text, p_name text, p_phone text, p_type text, p_by text)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;
BEGIN
    SELECT genericsupplierid INTO v_id FROM genericsuppliers
    WHERE farmid = p_farmid AND lower(btrim(suppliername)) = lower(btrim(p_name)) AND NOT COALESCE(isdeleted, false)
    ORDER BY genericsupplierid LIMIT 1;
    IF v_id IS NULL THEN
        v_id := spgenericsupplier_insert(p_farmid, btrim(p_name), p_type, NULLIF(p_phone, ''), NULL, NULL, NULL, 0, 0, true, NULL, p_by);
    END IF;
    RETURN v_id;
END $$;

-- take in a car on consignment: a car record that is not the dealer's stock
CREATE OR REPLACE FUNCTION spgenericcar_consignment_receive(p_farmid text, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); o jsonb := COALESCE(d->'owner', '{}'::jsonb); m jsonb := COALESCE(d->'vehicle', '{}'::jsonb);
        v_vin text; v_id integer; v_sup integer; v_c genericcarconsignments; v_ex genericcarvehicles; v_prev jsonb; v_key text := NULLIF(btrim(d->>'requestKey'), '');
        v_out jsonb; v_date date := COALESCE(NULLIF(d->>'startDate', '')::date, fncompany_businessdate(p_farmid));
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    IF NULLIF(btrim(o->>'name'), '') IS NULL THEN RAISE EXCEPTION 'CarConsign: Enter the owner''s name.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(m->>'make'), '') IS NULL OR NULLIF(btrim(m->>'model'), '') IS NULL THEN
        RAISE EXCEPTION 'CarConsign: Enter the make and model.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(d->>'commissionType', 'Percent') = 'Percent' AND NULLIF(d->>'commissionRate', '') IS NULL
       OR d->>'commissionType' = 'Flat' AND NULLIF(d->>'commissionAmount', '') IS NULL
       OR d->>'commissionType' = 'OwnerPrice' AND NULLIF(d->>'ownerPrice', '') IS NULL THEN
        RAISE EXCEPTION 'CarConsign: Enter how the dealer is paid (a percentage, a flat fee, or the price the owner wants).' USING ERRCODE = 'P0001';
    END IF;
    v_vin := fngenericcar_checkvin(p_farmid, m->>'vin', m->>'identifierType');
    SELECT * INTO v_ex FROM genericcarvehicles WHERE farmid = p_farmid AND NOT isdeleted AND upper(vin) = v_vin FOR UPDATE;
    IF FOUND THEN
        IF v_ex.genericinventoryunitid IS NOT NULL AND (SELECT ownership FROM genericinventoryunits WHERE genericinventoryunitid = v_ex.genericinventoryunitid) = 'Owned'
           OR v_ex.status NOT IN ('Delivered', 'Returned', 'WrittenOff') THEN
            RAISE EXCEPTION 'CarDuplicate: % is already on the books (%).', v_vin, v_ex.stocknumber USING ERRCODE = 'P0001';
        END IF;
        v_id := v_ex.genericcarvehicleid;   -- the same car comes back, now on consignment
        UPDATE genericcarvehicles SET ownership = 'Consignment', acquisition = 'Consignment', status = COALESCE(NULLIF(d->>'stage', ''), 'Received'),
               ownername = btrim(o->>'name'), ownerphone = NULLIF(o->>'phone', ''), ownerghanacard = NULLIF(upper(o->>'ghanaCard'), ''),
               owneraddress = NULLIF(o->>'address', ''), mileage = COALESCE(NULLIF(m->>'mileage', '')::int, mileage),
               askingprice = COALESCE(NULLIF(d->>'askingPrice', '')::numeric, askingprice), floorprice = NULLIF(d->>'minimumPrice', '')::numeric,
               datereceived = v_date, acquireddate = v_date, updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericcarvehicleid = v_id;
    ELSE
        INSERT INTO genericcarvehicles (farmid, stocknumber, vin, identifiertype, make, model, trimlevel, yearmade, enginecc, fueltype, transmission,
            drivetrain, bodytype, steering, exteriorcolour, interiorcolour, mileage, mileageunit, plateno, condition, acquisition, ownership, status,
            askingprice, floorprice, ownername, ownerphone, ownerghanacard, owneraddress, datereceived, acquireddate, location, notes, createdby)
        VALUES (p_farmid, COALESCE(NULLIF(btrim(m->>'stockNumber'), ''), fngenericcar_nextstock(p_farmid)), v_vin, COALESCE(NULLIF(m->>'identifierType', ''), 'VIN'),
            btrim(m->>'make'), btrim(m->>'model'), NULLIF(m->>'trim', ''), NULLIF(m->>'year', '')::int, NULLIF(m->>'engineCc', '')::int, NULLIF(m->>'fuelType', ''),
            NULLIF(m->>'transmission', ''), NULLIF(m->>'drivetrain', ''), NULLIF(m->>'bodyType', ''), COALESCE(NULLIF(m->>'steering', ''), 'LHD'),
            NULLIF(m->>'colour', ''), NULLIF(m->>'interiorColour', ''), NULLIF(m->>'mileage', '')::int, COALESCE(NULLIF(m->>'mileageUnit', ''), 'km'),
            NULLIF(upper(m->>'plate'), ''), COALESCE(NULLIF(m->>'condition', ''), 'GhanaUsed'), 'Consignment', 'Consignment',
            COALESCE(NULLIF(d->>'stage', ''), 'Received'), NULLIF(d->>'askingPrice', '')::numeric, NULLIF(d->>'minimumPrice', '')::numeric,
            btrim(o->>'name'), NULLIF(o->>'phone', ''), NULLIF(upper(o->>'ghanaCard'), ''), NULLIF(o->>'address', ''), v_date, v_date,
            COALESCE(NULLIF(d->>'location', ''), fngenericcar_setting(p_farmid, 'locations')->>0), NULLIF(m->>'notes', ''), p_by)
        RETURNING genericcarvehicleid INTO v_id;
    END IF;
    v_sup := fngenericcar_ensuresupplier(p_farmid, o->>'name', o->>'phone', 'Consignment owner', p_by);
    INSERT INTO genericcarconsignments (farmid, consignmentnumber, genericcarvehicleid, ownersupplierid, ownername, ownerphone, ownerghanacard, owneraddress,
        treatment, startdate, enddate, ownerprice, commissiontype, commissionrate, commissionamount, minimumprice, costresponsibility, agreementurl, notes, createdby)
    VALUES (p_farmid, 'CNS-' || lpad((COALESCE((SELECT max(substring(consignmentnumber FROM '([0-9]+)$')::int) FROM genericcarconsignments WHERE farmid = p_farmid), 0) + 1)::text, 4, '0'),
        v_id, v_sup, btrim(o->>'name'), NULLIF(o->>'phone', ''), NULLIF(upper(o->>'ghanaCard'), ''), NULLIF(o->>'address', ''),
        COALESCE(NULLIF(d->>'treatment', ''), (fngenericcar_setting(p_farmid, 'consignmentTreatment'))#>>'{}', 'Agency'), v_date, NULLIF(d->>'endDate', '')::date,
        NULLIF(d->>'ownerPrice', '')::numeric, COALESCE(NULLIF(d->>'commissionType', ''), 'Percent'), NULLIF(d->>'commissionRate', '')::numeric,
        NULLIF(d->>'commissionAmount', '')::numeric, NULLIF(d->>'minimumPrice', '')::numeric, COALESCE(NULLIF(d->>'costResponsibility', ''), 'Dealer'),
        NULLIF(d->>'agreementUrl', ''), NULLIF(d->>'notes', ''), p_by)
    RETURNING * INTO v_c;
    v_out := jsonb_build_object('consignmentId', v_c.consignmentid, 'consignmentNumber', v_c.consignmentnumber, 'vehicleId', v_id, 'ownerSupplierId', v_sup);
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'Consign', v_out); END IF;
    RETURN v_out;
END $$;

-- a cost the dealer pays on a consignment car (an ordinary paid expense); charged to the owner = recovered later
CREATE OR REPLACE FUNCTION spgenericcar_consignment_addcost(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); c genericcarconsignments; v_exp integer; v_amt numeric := round(COALESCE(NULLIF(d->>'amount', '')::numeric, 0), 2);
        v_owed boolean := NULLIF(d->>'cashAccountId', '') IS NULL; v_sup integer;
BEGIN
    SELECT * INTO c FROM genericcarconsignments WHERE consignmentid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR c.status <> 'Active' THEN RAISE EXCEPTION 'CarConsign: The consignment is not active.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt <= 0 THEN RAISE EXCEPTION 'CarConsign: Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF v_owed AND NULLIF(btrim(d->>'supplierName'), '') IS NULL THEN
        RAISE EXCEPTION 'CarConsign: Choose the account it was paid from, or who it is owed to.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(d->>'supplierName'), '') IS NOT NULL THEN v_sup := fngenericcar_ensuresupplier(p_farmid, d->>'supplierName', NULL, 'Vehicle services', p_by); END IF;
    v_exp := spgenericexpense_insert(p_farmid, COALESCE(NULLIF(d->>'date', '')::date, fncompany_businessdate(p_farmid))::timestamp,
        fngenericcar_expensecategory(p_farmid, COALESCE(NULLIF(d->>'category', ''), 'Other Vehicle Costs')), v_sup,
        COALESCE(NULLIF(btrim(d->>'description'), ''), 'Consignment car cost') || ' — ' || c.consignmentnumber, v_amt,
        COALESCE(NULLIF(d->>'supplierName', ''), c.ownername), CASE WHEN v_owed THEN 'Credit' ELSE COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash') END,
        NULLIF(d->>'cashAccountId', '')::int, NULLIF(d->>'receiptUrl', ''), NULL::int, NULL::int, NULL::text, p_by,
        CASE WHEN v_owed THEN 0::numeric ELSE NULL::numeric END, NULL::date, 0::numeric, 0::numeric, NULL::int);
    PERFORM spgenericexpense_approve(v_exp, p_farmid, p_by);
    INSERT INTO genericcarconsignmentcosts (consignmentid, genericexpenseid, amount, chargetoowner)
    VALUES (p_id, v_exp, v_amt, COALESCE((d->>'chargeToOwner')::boolean, c.costresponsibility = 'Owner'));
    RETURN jsonb_build_object('expenseId', v_exp, 'chargeToOwner', COALESCE((d->>'chargeToOwner')::boolean, c.costresponsibility = 'Owner'));
END $$;

-- the split of a consignment sale price
CREATE OR REPLACE FUNCTION fngenericcar_consignsplit(c genericcarconsignments, p_price numeric)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE v_rec numeric := COALESCE((SELECT sum(amount) FROM genericcarconsignmentcosts WHERE consignmentid = c.consignmentid AND chargetoowner AND NOT recovered), 0);
        v_comm numeric; v_owner numeric;
BEGIN
    IF c.commissiontype = 'OwnerPrice' THEN
        v_owner := c.ownerprice - v_rec;
        v_comm := p_price - c.ownerprice;
    ELSE
        v_comm := CASE WHEN c.commissiontype = 'Percent' THEN round(p_price * c.commissionrate / 100, 2) ELSE c.commissionamount END;
        v_owner := p_price - v_comm - v_rec;
    END IF;
    IF v_comm < 0 THEN RAISE EXCEPTION 'CarConsign: At % the owner''s price is not covered.', p_price USING ERRCODE = 'P0001'; END IF;
    IF v_owner < 0 THEN RAISE EXCEPTION 'CarConsign: The costs charged to the owner are more than their share.' USING ERRCODE = 'P0001'; END IF;
    RETURN jsonb_build_object('price', p_price, 'commission', round(v_comm, 2), 'recovered', round(v_rec, 2), 'ownerShare', round(v_owner, 2));
END $$;

-- sell a consignment car (agency or principal, as the agreement says)
CREATE OR REPLACE FUNCTION spgenericcar_consignment_sell(p_farmid text, p_id integer, p_data jsonb, p_by text, p_canoverrideprice boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    d jsonb := COALESCE(p_data, '{}'::jsonb); c genericcarconsignments; v genericcarvehicles; sp jsonb; v_price numeric := round(COALESCE(NULLIF(d->>'price', '')::numeric, 0), 2);
    v_cust integer; v_res genericcarreservations; v_sale integer; v_items jsonb := '[]'::jsonb; v_cd jsonb; v_sd jsonb; v_paid numeric := round(COALESCE(NULLIF(d->>'amountPaid', '')::numeric, 0), 2);
    v_alloc jsonb; v_receipt text; v_r jsonb; v_prev jsonb; v_key text := NULLIF(btrim(d->>'requestKey'), ''); v_out jsonb; v_left numeric; v_dep numeric := 0;
    v_date date := COALESCE(NULLIF(d->>'saleDate', '')::date, fncompany_businessdate(p_farmid)); x jsonb; v_bal numeric; v_debtbal numeric;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    SELECT * INTO c FROM genericcarconsignments WHERE consignmentid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR c.status <> 'Active' THEN RAISE EXCEPTION 'CarConsign: The consignment is not active.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = c.genericcarvehicleid FOR UPDATE;
    IF v_price <= 0 THEN RAISE EXCEPTION 'CarSell: Enter the price.' USING ERRCODE = 'P0001'; END IF;
    IF c.minimumprice IS NOT NULL AND v_price < c.minimumprice AND NOT p_canoverrideprice THEN
        RAISE EXCEPTION 'CarPrice: % is below the owner''s minimum price %.', v_price, c.minimumprice USING ERRCODE = 'P0001';
    END IF;
    sp := fngenericcar_consignsplit(c, v_price);

    IF c.treatment = 'Principal' THEN
        -- the dealer buys it from the owner at the owner's share, then sells its own car
        v_r := spgenericcar_acquire(p_farmid, jsonb_build_object('supplierId', c.ownersupplierid, 'acquisition', 'LocalPurchase', 'approve', true,
                'purchaseDate', v_date, 'invoiceNumber', c.consignmentnumber, 'notes', 'Consignment ' || c.consignmentnumber || ' (principal): bought from the owner at the sale',
                'fromConsignment', true,
                'vehicles', jsonb_build_array(jsonb_build_object('vin', v.vin, 'cost', sp->>'ownerShare', 'stage', 'Available', 'identifierType', v.identifiertype,
                    'model', jsonb_build_object('make', v.make, 'model', v.model, 'year', v.yearmade, 'trim', v.trimlevel, 'bodyType', v.bodytype,
                                                'fuelType', v.fueltype, 'transmission', v.transmission, 'engineCc', v.enginecc)))), p_by);
        UPDATE genericcarvehicles SET acquisition = 'Consignment' WHERE genericcarvehicleid = v.genericcarvehicleid;
        -- a reserved consignment car stays reserved for its customer, now on the stock item
        IF v.status = 'Reserved' THEN
            SELECT * INTO v_res FROM genericcarreservations WHERE genericcarvehicleid = v.genericcarvehicleid AND status = 'Active';
            INSERT INTO genericinventoryreservations (farmid, genericproductid, reservedquantity, status, reservedat, genericunitid, genericcarreservationid)
            SELECT p_farmid, g.genericproductid, 1, 'Active', (now() AT TIME ZONE 'utc'), g.genericinventoryunitid, v_res.reservationid
            FROM genericcarvehicles g WHERE g.genericcarvehicleid = v.genericcarvehicleid;
            UPDATE genericinventoryunits SET availability = 'Reserved'
            WHERE genericinventoryunitid = (SELECT genericinventoryunitid FROM genericcarvehicles WHERE genericcarvehicleid = v.genericcarvehicleid);
            UPDATE genericcarvehicles SET status = 'Reserved' WHERE genericcarvehicleid = v.genericcarvehicleid;
            d := d || jsonb_build_object('customerId', v_res.genericcustomerid);
        END IF;
        v_out := spgenericcar_sell(p_farmid, (d - 'requestKey' - 'price') || jsonb_build_object('vehicles', jsonb_build_array(jsonb_build_object('vehicleId', v.genericcarvehicleid, 'price', v_price))),
                                   p_by, p_canoverrideprice);
        UPDATE genericcarconsignmentcosts SET recovered = true WHERE consignmentid = p_id AND chargetoowner;
        UPDATE genericcarconsignments SET status = 'Sold', genericsaleid = (v_out->>'saleId')::int, saleprice = v_price,
               commissionearned = (sp->>'commission')::numeric, costsrecovered = (sp->>'recovered')::numeric, ownershare = (sp->>'ownerShare')::numeric,
               purchaseid = (v_r->>'purchaseId')::int, updatedat = (now() AT TIME ZONE 'utc')
        WHERE consignmentid = p_id;
        UPDATE genericcarsales SET consignpayout = (sp->>'ownerShare')::numeric WHERE genericsaleid = (v_out->>'saleId')::int;
        v_out := v_out || jsonb_build_object('consignmentId', p_id, 'treatment', 'Principal', 'split', sp, 'purchaseId', (v_r->>'purchaseId')::int);
        IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'ConsignSell', v_out); END IF;
        RETURN v_out;
    END IF;

    -- AGENCY
    IF v.status = 'Reserved' THEN
        SELECT * INTO v_res FROM genericcarreservations WHERE genericcarvehicleid = v.genericcarvehicleid AND status = 'Active' FOR UPDATE;
        v_cust := v_res.genericcustomerid;
    ELSE
        PERFORM fngenericcar_assertsellable(p_farmid, v, NULL);
    END IF;
    v_cust := COALESCE(v_cust, fngenericcar_ensurecustomer(p_farmid, NULLIF(d->>'customerId', '')::int, COALESCE(d->'buyer', '{}'::jsonb), p_by));
    IF (sp->>'commission')::numeric > 0 THEN
        v_items := v_items || jsonb_build_object('itemtype', 'Service', 'genericserviceid', fngenericcar_service(p_farmid, 'Consignment commission', p_by),
            'description', 'Commission on ' || concat_ws(' ', v.yearmade, v.make, v.model) || ' — ' || v.vin || ' (' || c.consignmentnumber || ')',
            'quantity', 1, 'unitprice', (sp->>'commission')::numeric, 'discountamount', 0, 'unitfactor', 1, 'taxrate', NULLIF(d->>'commissionTaxRate', '')::numeric);
    END IF;
    IF (sp->>'recovered')::numeric > 0 THEN
        v_items := v_items || jsonb_build_object('itemtype', 'Service', 'genericserviceid', fngenericcar_service(p_farmid, 'Recovered consignment costs', p_by),
            'description', 'Costs recovered from the owner (' || c.consignmentnumber || ')', 'quantity', 1, 'unitprice', (sp->>'recovered')::numeric,
            'discountamount', 0, 'unitfactor', 1, 'taxrate', 0);
    END IF;
    v_receipt := fngenericcar_nextnumber(p_farmid, 'VS-', 'sale');
    IF jsonb_array_length(v_items) > 0 THEN
        v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => v_date::timestamp, p_genericcustomerid => v_cust, p_branchid => NULL,
            p_salestype => 'CustomerSale', p_saleschannel => 'Car sales counter', p_salespersonstaffid => NULLIF(d->>'salespersonStaffId', '')::int,
            p_headerdiscountamount => 0, p_taxamount => 0, p_amountpaid => 0, p_paymentmethod => NULL, p_genericcashaccountid => NULL,
            p_receiptnumber => v_receipt, p_notes => 'Consignment sale ' || c.consignmentnumber || ' for ' || c.ownername || ' at ' || v_price,
            p_createdby => p_by, p_items => v_items, p_applycreditamount => 0, p_taxinclusive => false);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
    END IF;
    -- the owner's share: the buyer owes it, the dealer owes it on to the owner (neither is income)
    IF (sp->>'ownerShare')::numeric > 0 THEN
        v_cd := spgenericcustomerdebt_create(p_farmid, v_cust, (sp->>'ownerShare')::numeric, v_date, 'Consignment',
            'Owner''s share of ' || concat_ws(' ', v.yearmade, v.make, v.model) || ' ' || v.vin || ' (' || c.consignmentnumber || ', ' || c.ownername || ')',
            v_receipt, NULL, p_by);
        v_sd := spgenericsupplierdebt_create(p_farmid, c.ownersupplierid, (sp->>'ownerShare')::numeric, v_date, 'Consignment',
            'Owner''s share of consignment sale ' || c.consignmentnumber || ' (' || v.vin || ')', v_receipt, NULL, p_by);
    END IF;
    -- deposit (if reserved) applied first, then what was paid now: sale first, then the owner's share
    IF v_res.reservationid IS NOT NULL THEN
        IF v_sale IS NOT NULL THEN v_dep := fngenericcar_applydeposit(p_farmid, v_res.reservationid, v_sale, NULL, p_by); END IF;
        v_left := LEAST(fngenericcar_depositleft(v_res.reservationid), COALESCE((sp->>'ownerShare')::numeric, 0));
        IF v_left > 0 AND v_cd IS NOT NULL THEN
            FOR x IN SELECT * FROM jsonb_array_elements(fngenericcar_consumedeposit(v_res.reservationid, v_left)) LOOP
                v_debtbal := fngenericcustomerdebt_balance(p_farmid, (v_cd->>'debtId')::int);
                INSERT INTO customerpaymentallocation (farmid, module, paymentid, saleid, amountapplied, salebalancebefore, salebalanceafter, status, createdby, createdat)
                VALUES (p_farmid, 'generic-debt', (x->>'paymentId')::int, (v_cd->>'debtId')::int, (x->>'amount')::numeric, v_debtbal, v_debtbal - (x->>'amount')::numeric,
                        'Posted', p_by, v_date::timestamp);
                v_dep := v_dep + (x->>'amount')::numeric;
            END LOOP;
        END IF;
        UPDATE genericcarreservations SET genericsaleid = v_sale WHERE reservationid = v_res.reservationid;
        PERFORM fngenericcar_releasehold(p_farmid, v_res, 'Converted', p_by);
    END IF;
    IF v_paid > 0 THEN
        IF NULLIF(d->>'cashAccountId', '') IS NULL THEN RAISE EXCEPTION 'CarSell: Choose the account the payment went into.' USING ERRCODE = 'P0001'; END IF;
        v_bal := COALESCE((SELECT balance FROM genericsales WHERE genericsaleid = v_sale), 0);
        v_debtbal := CASE WHEN v_cd IS NOT NULL THEN fngenericcustomerdebt_balance(p_farmid, (v_cd->>'debtId')::int) ELSE 0 END;
        IF v_paid > v_bal + v_debtbal + 0.004 THEN RAISE EXCEPTION 'CarSell: % is more than the price left to pay (%).', v_paid, v_bal + v_debtbal USING ERRCODE = 'P0001'; END IF;
        v_alloc := '[]'::jsonb;
        IF v_sale IS NOT NULL AND LEAST(v_paid, v_bal) > 0 THEN v_alloc := v_alloc || jsonb_build_object('saleid', v_sale, 'amount', LEAST(v_paid, v_bal)); END IF;
        IF v_paid - LEAST(v_paid, v_bal) > 0 THEN v_alloc := v_alloc || jsonb_build_object('debtid', (v_cd->>'debtId')::int, 'amount', v_paid - LEAST(v_paid, v_bal)); END IF;
        PERFORM spgenericcustomerpayment_record(p_farmid, v_cust, v_paid, v_alloc, COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash'), v_date::timestamp,
            (d->>'cashAccountId')::int, v_receipt, 'Payment for consignment car ' || v.vin || ' (' || c.consignmentnumber || ')', 'VehicleSale', p_by);
    ELSIF NOT COALESCE((fngenericcar_setting(p_farmid, 'allowPartialPayments'))::boolean, true) AND v_dep < v_price - 0.004 THEN
        RAISE EXCEPTION 'CarSell: Part payment is switched off in Dealership settings.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO genericcarsales (farmid, genericcarvehicleid, genericsaleid, genericcustomerid, saledate, buyertype, buyername, buyerphone, buyerghanacard,
        askingprice, agreedprice, discount, saletotal, tradeinvalue, deposit, depositapplied, paymentplan, commissionamount, consignpayout, landedcostatsale,
        registrationby, notes, status, reservationid, createdby)
    VALUES (p_farmid, v.genericcarvehicleid, v_sale, v_cust, v_date, COALESCE(NULLIF(d#>>'{buyer,buyerType}', ''), 'Individual'),
        COALESCE(NULLIF(d#>>'{buyer,buyerName}', ''), (SELECT customername FROM genericcustomers WHERE genericcustomerid = v_cust)),
        NULLIF(d#>>'{buyer,buyerPhone}', ''), NULLIF(upper(d#>>'{buyer,buyerGhanaCard}'), ''), v.askingprice, v_price, 0, v_price, 0,
        CASE WHEN v_res.reservationid IS NOT NULL THEN fngenericcar_depositpaid(v_res.reservationid) ELSE 0 END, v_dep, 'Full', 0, (sp->>'ownerShare')::numeric, 0,
        COALESCE(NULLIF(d->>'registrationBy', ''), 'Dealer'), 'Consignment ' || c.consignmentnumber || ' (agency)', 'Active', v_res.reservationid, p_by);
    UPDATE genericcarvehicles SET status = 'SoldPendingDvla', updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcarvehicleid = v.genericcarvehicleid;
    UPDATE genericcarconsignmentcosts SET recovered = true WHERE consignmentid = p_id AND chargetoowner;
    UPDATE genericcarconsignments SET status = 'Sold', genericsaleid = v_sale, saleprice = v_price, commissionearned = (sp->>'commission')::numeric,
           costsrecovered = (sp->>'recovered')::numeric, ownershare = (sp->>'ownerShare')::numeric, customerdebtid = (v_cd->>'debtId')::int,
           supplierdebtid = (v_sd->>'debtId')::int, updatedat = (now() AT TIME ZONE 'utc')
    WHERE consignmentid = p_id;
    v_out := jsonb_build_object('consignmentId', p_id, 'treatment', 'Agency', 'saleId', v_sale, 'receiptNumber', v_receipt, 'customerId', v_cust, 'split', sp,
        'customerDebtId', (v_cd->>'debtId')::int, 'ownerDebtId', (v_sd->>'debtId')::int, 'paidNow', v_paid, 'depositApplied', v_dep,
        'buyerOwes', COALESCE((SELECT balance FROM genericsales WHERE genericsaleid = v_sale), 0)
                     + CASE WHEN v_cd IS NOT NULL THEN fngenericcustomerdebt_balance(p_farmid, (v_cd->>'debtId')::int) ELSE 0 END);
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'ConsignSell', v_out); END IF;
    RETURN v_out;
END $$;

-- pay the owner (an ordinary supplier payment on the owner's debt / purchase)
CREATE OR REPLACE FUNCTION spgenericcar_consignment_settle(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); c genericcarconsignments; v_type text; v_doc integer; v_bal numeric; v_amt numeric; v_pay integer;
        v_prev jsonb; v_key text := NULLIF(btrim(d->>'requestKey'), ''); v_out jsonb;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    SELECT * INTO c FROM genericcarconsignments WHERE consignmentid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR c.status <> 'Sold' THEN RAISE EXCEPTION 'CarConsign: Only a sold consignment is settled with its owner.' USING ERRCODE = 'P0001'; END IF;
    v_type := CASE WHEN c.treatment = 'Principal' THEN 'Purchase' ELSE 'SupplierDebt' END;
    v_doc := CASE WHEN c.treatment = 'Principal' THEN c.purchaseid ELSE c.supplierdebtid END;
    SELECT balance INTO v_bal FROM fngenericpayables(p_farmid) WHERE documenttype = v_type AND documentid = v_doc;
    v_amt := round(COALESCE(NULLIF(d->>'amount', '')::numeric, v_bal), 2);
    IF COALESCE(v_bal, 0) <= 0 THEN RAISE EXCEPTION 'CarConsign: Nothing is owed to the owner.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt <= 0 OR v_amt > v_bal + 0.004 THEN RAISE EXCEPTION 'CarConsign: Pay between 0 and % to the owner.', v_bal USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(d->>'cashAccountId', '') IS NULL THEN RAISE EXCEPTION 'CarConsign: Choose the account the owner is paid from.' USING ERRCODE = 'P0001'; END IF;
    v_pay := spgenericsupplierpayment_record(p_farmid, c.ownersupplierid, v_amt, jsonb_build_array(jsonb_build_object('documenttype', v_type, 'documentid', v_doc, 'amount', v_amt)),
        COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash'), COALESCE(NULLIF(d->>'date', '')::timestamp, (now() AT TIME ZONE 'utc')), (d->>'cashAccountId')::int,
        c.consignmentnumber, 'Consignment settlement ' || c.consignmentnumber || ' — ' || c.ownername, 'ConsignmentSettlement', p_by);
    IF v_amt >= v_bal - 0.004 THEN
        UPDATE genericcarconsignments SET status = 'Settled', updatedat = (now() AT TIME ZONE 'utc') WHERE consignmentid = p_id;
    END IF;
    v_out := jsonb_build_object('consignmentId', p_id, 'paymentId', v_pay, 'paid', v_amt, 'stillOwed', round(v_bal - v_amt, 2));
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'ConsignSettle', v_out); END IF;
    RETURN v_out;
END $$;

-- the car goes back to its owner; costs charged to the owner are billed to them (income recovered)
CREATE OR REPLACE FUNCTION spgenericcar_consignment_return(p_farmid text, p_id integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); c genericcarconsignments; v_rec numeric; v_cust integer; v_sale integer;
BEGIN
    SELECT * INTO c FROM genericcarconsignments WHERE consignmentid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR c.status <> 'Active' THEN RAISE EXCEPTION 'CarConsign: The consignment is not active.' USING ERRCODE = 'P0001'; END IF;
    IF (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = c.genericcarvehicleid) = 'Reserved' THEN
        RAISE EXCEPTION 'CarConsign: The car is reserved. Cancel the reservation first.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(d->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'CarConsign: Give the reason the car goes back.' USING ERRCODE = 'P0001'; END IF;
    v_rec := COALESCE((SELECT sum(amount) FROM genericcarconsignmentcosts WHERE consignmentid = p_id AND chargetoowner AND NOT recovered), 0);
    IF v_rec > 0 AND COALESCE((d->>'billOwner')::boolean, true) THEN
        v_cust := fngenericcar_ensurecustomer(p_farmid, c.ownercustomerid, jsonb_build_object('name', c.ownername, 'phone', c.ownerphone), p_by);
        v_sale := spgenericsale_insert(p_farmid => p_farmid, p_saledate => (now() AT TIME ZONE 'utc'), p_genericcustomerid => v_cust, p_branchid => NULL,
            p_salestype => 'CustomerSale', p_saleschannel => 'Car sales counter', p_salespersonstaffid => NULL, p_headerdiscountamount => 0, p_taxamount => 0,
            p_amountpaid => 0, p_paymentmethod => NULL, p_genericcashaccountid => NULL, p_receiptnumber => fngenericcar_nextnumber(p_farmid, 'VSC-', 'sale'),
            p_notes => 'Costs of consignment ' || c.consignmentnumber || ' charged to the owner on return', p_createdby => p_by,
            p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericserviceid', fngenericcar_service(p_farmid, 'Recovered consignment costs', p_by),
                'description', 'Costs of ' || c.consignmentnumber || ' charged to the owner', 'quantity', 1, 'unitprice', v_rec, 'discountamount', 0, 'unitfactor', 1, 'taxrate', 0)),
            p_applycreditamount => 0, p_taxinclusive => false);
        PERFORM spgenericsale_approve(v_sale, p_farmid, p_by);
        UPDATE genericcarconsignmentcosts SET recovered = true WHERE consignmentid = p_id AND chargetoowner;
    END IF;
    UPDATE genericcarconsignments SET status = 'Returned', returneddate = COALESCE(NULLIF(d->>'date', '')::date, fncompany_businessdate(p_farmid)),
           returnreason = btrim(d->>'reason'), returnchargesaleid = v_sale, ownercustomerid = COALESCE(v_cust, ownercustomerid), updatedat = (now() AT TIME ZONE 'utc')
    WHERE consignmentid = p_id;
    UPDATE genericcarvehicles SET status = 'Returned', updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc') WHERE genericcarvehicleid = c.genericcarvehicleid;
    RETURN jsonb_build_object('consignmentId', p_id, 'returned', true, 'billedToOwner', CASE WHEN v_sale IS NOT NULL THEN v_rec ELSE 0 END, 'saleId', v_sale);
END $$;

CREATE OR REPLACE FUNCTION spgenericcar_consignment_list(p_farmid text, p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'consignmentId', c.consignmentid, 'consignmentNumber', c.consignmentnumber, 'vehicleId', c.genericcarvehicleid, 'stockNumber', v.stocknumber, 'vin', v.vin,
        'vehicle', concat_ws(' ', v.yearmade, v.make, v.model, v.trimlevel), 'vehicleStatus', v.status, 'ownerSupplierId', c.ownersupplierid,
        'ownerName', c.ownername, 'ownerPhone', c.ownerphone, 'ownerGhanaCard', c.ownerghanacard, 'treatment', c.treatment, 'startDate', c.startdate,
        'endDate', c.enddate, 'ownerPrice', c.ownerprice, 'commissionType', c.commissiontype, 'commissionRate', c.commissionrate,
        'commissionAmount', c.commissionamount, 'minimumPrice', c.minimumprice, 'askingPrice', v.askingprice, 'costResponsibility', c.costresponsibility,
        'status', c.status, 'saleId', c.genericsaleid, 'salePrice', c.saleprice, 'commissionEarned', c.commissionearned, 'costsRecovered', c.costsrecovered,
        'ownerShare', c.ownershare, 'returnedDate', c.returneddate, 'returnReason', c.returnreason, 'agreementUrl', c.agreementurl, 'notes', c.notes,
        'daysOnLot', COALESCE(c.returneddate, (SELECT cs.saledate FROM genericcarsales cs WHERE cs.genericcarvehicleid = v.genericcarvehicleid AND cs.status = 'Active' LIMIT 1),
                              fncompany_businessdate(p_farmid)) - c.startdate,
        'ownerStillOwed', COALESCE((SELECT balance FROM fngenericpayables(p_farmid) pb
                                    WHERE (c.treatment = 'Agency' AND pb.documenttype = 'SupplierDebt' AND pb.documentid = c.supplierdebtid)
                                       OR (c.treatment = 'Principal' AND pb.documenttype = 'Purchase' AND pb.documentid = c.purchaseid)), 0),
        'buyerStillOwes', COALESCE((SELECT balance FROM genericsales WHERE genericsaleid = c.genericsaleid AND c.treatment = 'Agency'), 0)
                          + COALESCE(CASE WHEN c.customerdebtid IS NOT NULL THEN fngenericcustomerdebt_balance(p_farmid, c.customerdebtid) END, 0),
        'costs', COALESCE((SELECT jsonb_agg(jsonb_build_object('expenseId', k.genericexpenseid, 'amount', k.amount, 'chargeToOwner', k.chargetoowner,
                                 'recovered', k.recovered, 'description', e.description, 'date', e.expensedate) ORDER BY k.consignmentcostid)
                           FROM genericcarconsignmentcosts k JOIN genericexpenses e ON e.genericexpenseid = k.genericexpenseid
                           WHERE k.consignmentid = c.consignmentid), '[]'::jsonb))
        ORDER BY (c.status = 'Active') DESC, c.consignmentid DESC), '[]'::jsonb)
    FROM genericcarconsignments c JOIN genericcarvehicles v ON v.genericcarvehicleid = c.genericcarvehicleid
    WHERE c.farmid = p_farmid AND (p_status IS NULL OR p_status = 'All' OR c.status = p_status);
$$;

-- buying from a consignment owner (principal) passes the duplicate check for that car
DO $$
DECLARE v text := replace(pg_get_functiondef('spgenericcar_acquire'::regproc), E'\r', '');
BEGIN
    IF position('fromConsignment' IN v) = 0 THEN
        v := replace(v, $o$ELSIF v_ex.genericinventoryunitid IS NULL AND v_ex.ownership = 'Consignment' AND v_ex.status NOT IN ('Returned', 'Delivered', 'WrittenOff') THEN$o$,
                        $n$ELSIF v_ex.genericinventoryunitid IS NULL AND v_ex.ownership = 'Consignment' AND v_ex.status NOT IN ('Returned', 'Delivered', 'WrittenOff')
                  AND NOT COALESCE((d->>'fromConsignment')::boolean, false) THEN$n$);
        IF position('fromConsignment' IN v) = 0 THEN RAISE EXCEPTION '726: acquire patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Trade-ins
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericcartradeins (
    tradeinid            serial PRIMARY KEY,
    farmid               text    NOT NULL,
    genericsaleid        integer NOT NULL,          -- the sale it pays towards
    genericcustomerid    integer NOT NULL,
    genericsupplierid    integer NOT NULL,          -- the same person, as the seller of the trade-in car
    genericcarvehicleid  integer NOT NULL,          -- the trade-in car
    genericpurchaseid    integer NOT NULL,
    value                numeric(14,2) NOT NULL,
    customerpaymentid    integer NOT NULL,          -- TradeInOffset on the sale
    supplierpaymentid    integer NOT NULL,          -- TradeInOffset on the purchase
    status               text    NOT NULL DEFAULT 'Active',
    reversedby           text    NULL,
    reversedat           timestamp NULL,
    reversalreason       text    NULL,
    createdby            text    NULL,
    createdat            timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    CONSTRAINT ck_genericcartradeins_status CHECK (status IN ('Active', 'Reversed'))
);
CREATE INDEX IF NOT EXISTS ix_genericcartradeins_sale ON genericcartradeins (genericsaleid);

-- take the buyer's car in part payment of an approved sale
CREATE OR REPLACE FUNCTION spgenericcar_tradein(p_farmid text, p_saleid integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); s genericsales; v_val numeric := round(COALESCE(NULLIF(d->>'value', '')::numeric, 0), 2);
        v_sup integer; v_r jsonb; v_pid integer; v_cp integer; v_spay integer; v_car integer; v_id integer; v_cname text; v_prev jsonb;
        v_key text := NULLIF(btrim(d->>'requestKey'), ''); v_out jsonb;
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    SELECT * INTO s FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR s.status <> 'Approved' THEN RAISE EXCEPTION 'CarTradeIn: The sale must be approved first.' USING ERRCODE = 'P0001'; END IF;
    IF s.genericcustomerid IS NULL THEN RAISE EXCEPTION 'CarTradeIn: The sale has no customer.' USING ERRCODE = 'P0001'; END IF;
    IF v_val <= 0 THEN RAISE EXCEPTION 'CarTradeIn: Enter the value agreed for the trade-in car.' USING ERRCODE = 'P0001'; END IF;
    IF v_val > s.balance + 0.004 THEN
        RAISE EXCEPTION 'CarTradeIn: The trade-in (%) is more than what is left to pay on the sale (%).', v_val, s.balance USING ERRCODE = 'P0001';
    END IF;
    SELECT customername INTO v_cname FROM genericcustomers WHERE genericcustomerid = s.genericcustomerid;
    v_sup := fngenericcar_ensuresupplier(p_farmid, v_cname, (SELECT phonenumber FROM genericcustomers WHERE genericcustomerid = s.genericcustomerid), 'Trade-in seller', p_by);
    -- 1. buy the trade-in car from the buyer, unpaid
    v_r := spgenericcar_acquire(p_farmid, jsonb_build_object('supplierId', v_sup, 'acquisition', 'TradeIn', 'approve', true, 'purchaseDate', s.saledate::date,
            'invoiceNumber', 'TRADE-IN ' || COALESCE(s.receiptnumber, s.genericsaleid::text),
            'notes', 'Taken in part payment of sale ' || COALESCE(s.receiptnumber, s.genericsaleid::text),
            'vehicles', jsonb_build_array((COALESCE(d->'vehicle', '{}'::jsonb) - 'cost') || jsonb_build_object('cost', v_val,
                'stage', COALESCE(NULLIF(d#>>'{vehicle,stage}', ''), 'InPrep'), 'condition', COALESCE(NULLIF(d#>>'{vehicle,condition}', ''), 'GhanaUsed'))),
            'projects', d->'projects'), p_by);
    v_pid := (v_r->>'purchaseId')::int;
    v_car := (v_r#>>'{vehicles,0,vehicleId}')::int;
    -- 2. the non-cash settlement: the buyer's sale and the dealer's purchase both drop by the value
    v_cp := spgenericcustomerpayment_record(p_farmid, s.genericcustomerid, v_val, jsonb_build_array(jsonb_build_object('saleid', p_saleid, 'amount', v_val)),
        'Trade-in', s.saledate, NULL, 'TRADE-IN ' || COALESCE(s.receiptnumber, s.genericsaleid::text),
        'Trade-in car taken in part payment (no cash)', 'TradeInOffset', p_by);
    v_spay := spgenericsupplierpayment_record(p_farmid, v_sup, v_val, jsonb_build_array(jsonb_build_object('documenttype', 'Purchase', 'documentid', v_pid, 'amount', v_val)),
        'Trade-in', s.saledate, NULL, 'TRADE-IN ' || COALESCE(s.receiptnumber, s.genericsaleid::text),
        'Trade-in car set against sale ' || COALESCE(s.receiptnumber, s.genericsaleid::text) || ' (no cash)', 'TradeInOffset', p_by);
    INSERT INTO genericcartradeins (farmid, genericsaleid, genericcustomerid, genericsupplierid, genericcarvehicleid, genericpurchaseid, value,
                                    customerpaymentid, supplierpaymentid, createdby)
    VALUES (p_farmid, p_saleid, s.genericcustomerid, v_sup, v_car, v_pid, v_val, v_cp, v_spay, p_by) RETURNING tradeinid INTO v_id;
    UPDATE genericcarsales SET tradeinvalue = tradeinvalue + v_val, tradeinvehicleid = v_car
    WHERE genericcarsaleid = (SELECT min(genericcarsaleid) FROM genericcarsales WHERE genericsaleid = p_saleid AND status = 'Active');
    v_out := jsonb_build_object('tradeInId', v_id, 'vehicleId', v_car, 'purchaseId', v_pid, 'value', v_val,
                                'saleBalance', (SELECT balance FROM genericsales WHERE genericsaleid = p_saleid));
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'TradeIn', v_out); END IF;
    RETURN v_out;
END $$;

-- undo a trade-in while the trade-in car is still in stock: both offsets and its purchase are reversed
CREATE OR REPLACE FUNCTION spgenericcar_tradein_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE t genericcartradeins; v genericcarvehicles; st jsonb;
BEGIN
    SELECT * INTO t FROM genericcartradeins WHERE tradeinid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR t.status <> 'Active' THEN RAISE EXCEPTION 'CarTradeIn: Trade-in % is not active.', p_id USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'CarTradeIn: Give a reason.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = t.genericcarvehicleid;
    IF fngenericcar_issold(p_farmid, v.genericcarvehicleid) OR v.status IN ('Reserved', 'SoldPendingDvla', 'Delivered') THEN
        RAISE EXCEPTION 'CarTradeIn: The trade-in car % has been reserved or sold since. Undo that first.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    PERFORM spgenericsupplierpayment_reverse(p_farmid, t.supplierpaymentid, 'Trade-in undone: ' || btrim(p_reason), p_by);
    PERFORM spgenericcustomerpayment_reverse(p_farmid, t.customerpaymentid, 'Trade-in undone: ' || btrim(p_reason), p_by);
    st := fngenericpurchase_reversalstate(p_farmid, t.genericpurchaseid);
    PERFORM spgenericpurchase_reverse(p_farmid, t.genericpurchaseid, 'EnteredInError', 'Trade-in undone: ' || btrim(p_reason), NULL,
                                      st->>'fingerprint', 'tradein-rev-' || p_id, p_by);
    UPDATE genericcartradeins SET status = 'Reversed', reversedby = p_by, reversedat = (now() AT TIME ZONE 'utc'), reversalreason = btrim(p_reason) WHERE tradeinid = p_id;
    UPDATE genericcarsales SET tradeinvalue = GREATEST(tradeinvalue - t.value, 0), tradeinvehicleid = NULL
    WHERE genericsaleid = t.genericsaleid AND tradeinvehicleid = t.genericcarvehicleid;
    RETURN jsonb_build_object('tradeInId', p_id, 'reversed', true, 'saleBalance', (SELECT balance FROM genericsales WHERE genericsaleid = t.genericsaleid));
END $$;

-- a sale with a live trade-in is not reversed on its own (the trade-in would be left half done)
CREATE OR REPLACE FUNCTION fngenericcar_salerevguard_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.salereversalid IS NOT NULL AND OLD.salereversalid IS NULL
       AND EXISTS (SELECT 1 FROM genericcartradeins t WHERE t.genericsaleid = NEW.genericsaleid AND t.status = 'Active') THEN
        RAISE EXCEPTION 'CarTradeIn: This sale took a trade-in car. Undo the trade-in first (Car sales counter → the sale → Undo trade-in).' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_salerevguard ON genericsales;
CREATE TRIGGER trg_genericcar_salerevguard BEFORE UPDATE OF salereversalid ON genericsales FOR EACH ROW EXECUTE FUNCTION fngenericcar_salerevguard_trg();

-- the Car Sales Counter takes trade-ins in the same call
DO $$
DECLARE v text := replace(pg_get_functiondef('spgenericcar_sell'::regproc), E'\r', '');
BEGIN
    IF position('726: trade-ins' IN v) = 0 THEN
        v := replace(v, $o$    SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = v_sale;
    v_out := jsonb_build_object('saleId', v_sale,$o$, $n$    -- 726: trade-ins taken in part payment (non-cash settlement)
    IF NOT v_quote AND jsonb_typeof(d->'tradeIns') = 'array' THEN
        FOR x IN SELECT * FROM jsonb_array_elements(d->'tradeIns') LOOP
            PERFORM spgenericcar_tradein(p_farmid, v_sale, x - 'requestKey', p_by);
        END LOOP;
    END IF;
    SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = v_sale;
    v_out := jsonb_build_object('saleId', v_sale,$n$);
        IF position('726: trade-ins' IN v) = 0 THEN RAISE EXCEPTION '726: sell trade-in patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- part payment check must count the trade-in value as paid
DO $$
DECLARE v text := replace(pg_get_functiondef('spgenericcar_sell'::regproc), E'\r', '');
BEGIN
    IF position('726: trade-in counts' IN v) = 0 THEN
        v := replace(v, $o$        IF v_paid + LEAST(v_dep, v_total) < v_total - 0.004 AND NOT COALESCE((fngenericcar_setting(p_farmid, 'allowPartialPayments'))::boolean, true) THEN$o$,
                        $n$        -- 726: trade-in counts as paid
        IF v_paid + LEAST(v_dep, v_total) + COALESCE((SELECT sum((t->>'value')::numeric) FROM jsonb_array_elements(COALESCE(d->'tradeIns', '[]'::jsonb)) t), 0) < v_total - 0.004
           AND NOT COALESCE((fngenericcar_setting(p_farmid, 'allowPartialPayments'))::boolean, true) THEN$n$);
        IF position('726: trade-in counts' IN v) = 0 THEN RAISE EXCEPTION '726: sell part-payment patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Vehicle JSON: consignment + trade-in on the car
-- ---------------------------------------------------------------------------
DO $$
DECLARE v text := replace(pg_get_functiondef('fngenericcar_vehiclejson'::regproc), E'\r', '');
BEGIN
    IF position('726: consignment' IN v) = 0 THEN
        v := replace(v, $o$'reservation', fngenericcar_reservationjson(p_farmid, g.genericcarvehicleid),$o$,
            $n$'reservation', fngenericcar_reservationjson(p_farmid, g.genericcarvehicleid),
        -- 726: consignment agreement and trade-in origin
        'consignment', (SELECT jsonb_build_object('consignmentId', c.consignmentid, 'consignmentNumber', c.consignmentnumber, 'treatment', c.treatment,
                            'ownerName', c.ownername, 'status', c.status, 'ownerPrice', c.ownerprice, 'commissionType', c.commissiontype,
                            'commissionRate', c.commissionrate, 'commissionAmount', c.commissionamount, 'minimumPrice', c.minimumprice)
                        FROM genericcarconsignments c WHERE c.genericcarvehicleid = g.genericcarvehicleid ORDER BY c.consignmentid DESC LIMIT 1),
        'tradeInFrom', (SELECT jsonb_build_object('tradeInId', t.tradeinid, 'saleId', t.genericsaleid, 'value', t.value, 'status', t.status)
                        FROM genericcartradeins t WHERE t.genericcarvehicleid = g.genericcarvehicleid ORDER BY t.tradeinid DESC LIMIT 1),$n$);
        IF position('726: consignment' IN v) = 0 THEN RAISE EXCEPTION '726: vehicle json patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;
