-- 727_Gyimah_CarDealershipReports.postgres.sql
-- Phase 4 (car dealership on the Generic engine), part 4: direct vehicle expenses, vehicle profitability
-- (actual and estimated), the Dealership Overview, the 16 dealership reports, unavailable / write-off,
-- customer return, project transfer, reconciliation, and guards on the old 553 entry points.
-- Every figure is read from the Generic records (sales lines, cost layers and draws, inventory-cost
-- postings, expenses, payments, payables). Nothing here posts money except where it calls the
-- existing Generic workflow that does (expense, stock removal, sale return, stock transfer).
-- Safe to run twice.

-- ---------------------------------------------------------------------------
-- 1. Direct vehicle expenses (advertising, fuel, ...): an ordinary expense, linked to the cars
-- ---------------------------------------------------------------------------
ALTER TABLE genericcarcosts ADD COLUMN IF NOT EXISTS isdirect boolean NOT NULL DEFAULT false;
ALTER TABLE genericcarcosts DROP CONSTRAINT IF EXISTS ck_genericcarcosts_type;
ALTER TABLE genericcarcosts ADD CONSTRAINT ck_genericcarcosts_type CHECK (costtype::text IN ('Purchase', 'Freight', 'Insurance', 'ImportDuty',
    'VatLevies', 'OveragePenalty', 'ClearingAgent', 'PortCharges', 'Demurrage', 'Haulage', 'Registration', 'Repairs', 'Bodywork', 'Tyres',
    'Detailing', 'Inspection', 'Other', 'Advertising', 'Commission', 'Fuel', 'Direct'));

-- an older one-car record's cost = its 553 cost lines, not its direct expenses
CREATE OR REPLACE FUNCTION fngenericcar_landedcost(p_farmid text, p_vehicleid integer)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(c.amount), 0)
      FROM genericcarcosts c
     WHERE c.farmid = p_farmid AND c.genericcarvehicleid = p_vehicleid AND NOT c.isdirect
       AND fngenericcar_costlive(p_farmid, c.genericcarcostid);
$$;

-- the first of these expense categories the company has (the dealership setup adds 'Other Vehicle Costs')
CREATE OR REPLACE FUNCTION fngenericcar_findcategory(p_farmid text, p_names text[])
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer; i int;
BEGIN
    FOR i IN 1 .. COALESCE(array_length(p_names, 1), 0) LOOP
        CONTINUE WHEN p_names[i] IS NULL;
        SELECT genericexpensecategoryid INTO v_id FROM genericexpensecategories WHERE farmid = p_farmid AND lower(name) = lower(p_names[i]) ORDER BY genericexpensecategoryid LIMIT 1;
        IF v_id IS NOT NULL THEN RETURN v_id; END IF;
    END LOOP;
    RETURN fngenericcar_expensecategory(p_farmid, 'Other Vehicle Costs');
END $$;

-- one expense, shared over one or more cars (equal or by amounts); it never adds to a car's cost
CREATE OR REPLACE FUNCTION spgenericcar_expense_add(p_farmid text, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v_amt numeric := round(COALESCE(NULLIF(d->>'amount', '')::numeric, 0), 2);
        v_ids int[]; v_n int; v_exp int; v_sup int; v_owed boolean := NULLIF(d->>'cashAccountId', '') IS NULL; i int; v_share numeric; v_left numeric;
        v_type text := COALESCE(NULLIF(d->>'costType', ''), 'Advertising'); v_prev jsonb; v_key text := NULLIF(btrim(d->>'requestKey'), ''); v_out jsonb;
        v_manual jsonb := d->'shares';
BEGIN
    v_prev := fngenericcar_request(p_farmid, v_key);
    IF v_prev IS NOT NULL THEN RETURN v_prev; END IF;
    SELECT array_agg(DISTINCT (x)::int) INTO v_ids FROM jsonb_array_elements_text(COALESCE(d->'vehicleIds', '[]'::jsonb)) x;
    v_n := COALESCE(array_length(v_ids, 1), 0);
    IF v_n = 0 THEN RAISE EXCEPTION 'CarExpense: Pick the car (or cars) this expense is for.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt <= 0 THEN RAISE EXCEPTION 'CarExpense: Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF (SELECT count(*) FROM genericcarvehicles WHERE farmid = p_farmid AND NOT isdeleted AND genericcarvehicleid = ANY (v_ids)) <> v_n THEN
        RAISE EXCEPTION 'CarExpense: A car was not found.' USING ERRCODE = 'P0001';
    END IF;
    IF v_owed AND NULLIF(btrim(d->>'supplierName'), '') IS NULL AND NULLIF(d->>'supplierId', '') IS NULL THEN
        RAISE EXCEPTION 'CarExpense: Choose the account it was paid from, or who it is owed to.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(v_manual) = 'object' AND abs((SELECT sum(value::numeric) FROM jsonb_each_text(v_manual)) - v_amt) > 0.004 THEN
        RAISE EXCEPTION 'CarExpense: The amounts per car must add up to %.', v_amt USING ERRCODE = 'P0001';
    END IF;
    v_sup := COALESCE(NULLIF(d->>'supplierId', '')::int,
                      CASE WHEN NULLIF(btrim(d->>'supplierName'), '') IS NOT NULL THEN fngenericcar_ensuresupplier(p_farmid, d->>'supplierName', NULL, 'Vehicle services', p_by) END);
    v_exp := spgenericexpense_insert(p_farmid, COALESCE(NULLIF(d->>'date', '')::date, fncompany_businessdate(p_farmid))::timestamp,
        COALESCE(NULLIF(d->>'categoryId', '')::int, fngenericcar_findcategory(p_farmid, CASE v_type
            WHEN 'Advertising' THEN ARRAY[NULLIF(d->>'category', ''), 'Advertising', 'Marketing / Ads', 'Marketing', 'Other Vehicle Costs']
            WHEN 'Fuel' THEN ARRAY[NULLIF(d->>'category', ''), 'Fuel', 'Other Vehicle Costs']
            ELSE ARRAY[NULLIF(d->>'category', ''), 'Other Vehicle Costs'] END)),
        v_sup, COALESCE(NULLIF(btrim(d->>'description'), ''), v_type) || ' — ' ||
            (SELECT string_agg(stocknumber, ', ' ORDER BY stocknumber) FROM genericcarvehicles WHERE genericcarvehicleid = ANY (v_ids)),
        v_amt, COALESCE(NULLIF(d->>'supplierName', ''), NULLIF(d->>'paidTo', ''), v_type),
        CASE WHEN v_owed THEN 'Credit' ELSE COALESCE(NULLIF(d->>'paymentMethod', ''), 'Cash') END, NULLIF(d->>'cashAccountId', '')::int,
        NULLIF(d->>'receiptUrl', ''), NULL::int, NULL::int, NULL::text, p_by, CASE WHEN v_owed THEN 0::numeric ELSE NULL::numeric END, NULL::date,
        0::numeric, 0::numeric, NULL::int);
    PERFORM spgenericexpense_approve(v_exp, p_farmid, p_by);
    IF jsonb_typeof(d->'projects') = 'array' AND jsonb_array_length(d->'projects') > 0 THEN
        PERFORM spgenericproject_attach(p_farmid, 'Expense', v_exp, d->'projects', p_by);
    END IF;
    v_left := v_amt;
    FOR i IN 1 .. v_n LOOP
        v_share := CASE WHEN jsonb_typeof(v_manual) = 'object' THEN round((v_manual->>(v_ids[i])::text)::numeric, 2)
                        WHEN i = v_n THEN v_left ELSE round(v_amt / v_n, 2) END;
        v_left := v_left - v_share;
        INSERT INTO genericcarcosts (farmid, genericcarvehicleid, costtype, description, costdate, amount, genericexpenseid, sharegroup, sharebasis, isdirect, createdby)
        VALUES (p_farmid, v_ids[i], v_type, NULLIF(btrim(d->>'description'), ''), COALESCE(NULLIF(d->>'date', '')::date, fncompany_businessdate(p_farmid)),
                v_share, v_exp, CASE WHEN v_n > 1 THEN 'EXP-' || v_exp END, CASE WHEN v_n > 1 THEN CASE WHEN jsonb_typeof(v_manual) = 'object' THEN 'Manual' ELSE 'Equal' END END,
                true, p_by);
    END LOOP;
    v_out := jsonb_build_object('expenseId', v_exp, 'amount', v_amt, 'vehicles', v_n);
    IF v_key IS NOT NULL THEN INSERT INTO genericcarrequests (farmid, requestkey, kind, result) VALUES (p_farmid, v_key, 'CarExpense', v_out); END IF;
    RETURN v_out;
END $$;

-- the old 553 entry points stay for older one-car records; for a Generic stock car they would double-post
DO $$
DECLARE v text := replace(pg_get_functiondef('spgenericcar_sale_save'::regproc), E'\r', '');
BEGIN
    IF position('727: stock car' IN v) = 0 THEN
        v := replace(v, $o$    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', v_vid; END IF;$o$,
                        $n$    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', v_vid; END IF;
    -- 727: stock car / managed consignment: sold from the Car Sales Counter (one sale, exact unit, deposits, release)
    IF v_car.genericinventoryunitid IS NOT NULL OR EXISTS (SELECT 1 FROM genericcarconsignments c WHERE c.genericcarvehicleid = v_vid AND c.status = 'Active') THEN
        RAISE EXCEPTION 'CarSell: % is sold from the Car Sales Counter.', v_car.stocknumber USING ERRCODE = 'P0001';
    END IF;$n$);
        IF position('727: stock car' IN v) = 0 THEN RAISE EXCEPTION '727: sale_save guard did not apply'; END IF;
        EXECUTE v;
    END IF;
    v := replace(pg_get_functiondef('spgenericcar_cost_add'::regproc), E'\r', '');
    IF position('727: stock car' IN v) = 0 THEN
        v := replace(v, $o$            RAISE EXCEPTION 'Vehicle % was not found.', l->>'vehicleId';
        END IF;$o$, $n$            RAISE EXCEPTION 'Vehicle % was not found.', l->>'vehicleId';
        END IF;
        -- 727: stock car: costs that add to its value are Additional inventory costs; others are vehicle expenses
        IF EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.genericcarvehicleid = (l->>'vehicleId')::int AND g.genericinventoryunitid IS NOT NULL) THEN
            RAISE EXCEPTION 'CarCost: % is a stock car. Use Add vehicle cost (adds to its cost) or Add vehicle expense.',
                (SELECT stocknumber FROM genericcarvehicles WHERE genericcarvehicleid = (l->>'vehicleId')::int) USING ERRCODE = 'P0001';
        END IF;$n$);
        IF position('727: stock car' IN v) = 0 THEN RAISE EXCEPTION '727: cost_add guard did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- one active car sale per car per time it was owned (a bought-back car is sold again; its first sale stays)
ALTER TABLE genericcarsales ADD COLUMN IF NOT EXISTS acquisitionno integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION fngenericcar_saleacq_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.acquisitionno := COALESCE(
        (SELECT u.acquisitioncount FROM genericcarvehicles g JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
         WHERE g.genericcarvehicleid = NEW.genericcarvehicleid),
        -(SELECT max(c.consignmentid) FROM genericcarconsignments c WHERE c.genericcarvehicleid = NEW.genericcarvehicleid AND c.status = 'Active'),
        0);
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericcar_saleacq ON genericcarsales;
CREATE TRIGGER trg_genericcar_saleacq BEFORE INSERT ON genericcarsales FOR EACH ROW EXECUTE FUNCTION fngenericcar_saleacq_trg();
UPDATE genericcarsales cs SET acquisitionno = COALESCE(u.acquisitioncount, 0)
FROM genericcarvehicles g LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
WHERE g.genericcarvehicleid = cs.genericcarvehicleid AND cs.acquisitionno = 0 AND u.acquisitioncount IS NOT NULL;
DROP INDEX IF EXISTS ux_genericcarsales_active;
CREATE UNIQUE INDEX ux_genericcarsales_active ON genericcarsales (farmid, genericcarvehicleid, acquisitionno) WHERE status::text = 'Active';

-- ---------------------------------------------------------------------------
-- 2. One row of facts per car (drives profitability, the overview and every report)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_facts(p_farmid text)
RETURNS TABLE (vehicleid int, stocknumber text, vin text, vehiclename text, make text, model text, yearmade int, status text, ownership text,
               linked boolean, unitid int, ownednow boolean, physical text, availability text, projectid int, projectname text,
               supplierid int, suppliername text, purchaseid int, acquisition text, acquiredon date, receivedon date,
               availablesince timestamp, reservedsince timestamp, transitdays int, location text, asking numeric, floor numeric,
               purchase numeric, additional numeric, complete numeric, held numeric, deferredheld numeric,
               carsaleid int, saleid int, saleitemid int, saledate date, salespersonid int, releasedat timestamp, shipmentid int,
               currency text, foreignprice numeric, exchangerate numeric)
LANGUAGE sql STABLE AS $$
    SELECT g.genericcarvehicleid, g.stocknumber, g.vin, concat_ws(' ', g.yearmade, g.make, g.model, g.trimlevel), g.make, g.model, g.yearmade, g.status,
           g.ownership, g.genericinventoryunitid IS NOT NULL, g.genericinventoryunitid, COALESCE(u.ownership = 'Owned', false), u.physical, u.availability,
           (c1.uc->>'projectId')::int, pr.name, g.genericsupplierid, s.suppliername, g.genericpurchaseid, g.acquisition,
           COALESCE((c1.uc->>'acquiredOn')::date, g.acquireddate, g.purchasedate), g.datereceived,
           (SELECT max(h.changedat) FROM genericcarstagehistory h WHERE h.genericcarvehicleid = g.genericcarvehicleid AND h.tostage = 'Available'),
           CASE WHEN g.status = 'Reserved' THEN (SELECT max(h.changedat) FROM genericcarstagehistory h WHERE h.genericcarvehicleid = g.genericcarvehicleid AND h.tostage = 'Reserved') END,
           (SELECT COALESCE(sum(EXTRACT(epoch FROM (COALESCE(nx.changedat, now() AT TIME ZONE 'utc') - h.changedat)) / 86400), 0)::int
            FROM genericcarstagehistory h
            LEFT JOIN LATERAL (SELECT h2.changedat FROM genericcarstagehistory h2 WHERE h2.genericcarvehicleid = h.genericcarvehicleid
                               AND h2.stagehistoryid > h.stagehistoryid ORDER BY h2.stagehistoryid LIMIT 1) nx ON true
            WHERE h.genericcarvehicleid = g.genericcarvehicleid AND h.tostage IN ('InTransit', 'AtPort', 'Clearing')),
           g.location, g.askingprice, g.floorprice,
           CASE WHEN c1.uc IS NOT NULL THEN (c1.uc->>'purchase')::numeric ELSE COALESCE((SELECT sum(c.amount) FROM genericcarcosts c WHERE c.genericcarvehicleid = g.genericcarvehicleid
                AND c.costtype = 'Purchase' AND NOT c.isdirect AND fngenericcar_costlive(p_farmid, c.genericcarcostid)), 0) END,
           CASE WHEN c1.uc IS NOT NULL THEN (c1.uc->>'additional')::numeric ELSE COALESCE((SELECT sum(c.amount) FROM genericcarcosts c WHERE c.genericcarvehicleid = g.genericcarvehicleid
                AND c.costtype <> 'Purchase' AND NOT c.isdirect AND fngenericcar_costlive(p_farmid, c.genericcarcostid)), 0) END,
           CASE WHEN c1.uc IS NOT NULL THEN (c1.uc->>'complete')::numeric ELSE fngenericcar_landedcost(p_farmid, g.genericcarvehicleid) END,
           -- an older one-car product (not connected yet) holds its value on its own product
           CASE WHEN c1.uc IS NOT NULL THEN (c1.uc->>'held')::numeric
                WHEN g.genericproductid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcarmodels cm WHERE cm.genericproductid = g.genericproductid)
                THEN COALESCE((SELECT sum(l.remainingcost) FROM genericcostlayers l WHERE l.genericproductid = g.genericproductid AND l.remainingquantity > 0), 0)
                ELSE 0 END,
           CASE WHEN c1.uc IS NOT NULL THEN (c1.uc->>'deferredHeld')::numeric ELSE 0 END,
           cs.genericcarsaleid, cs.genericsaleid, cs.genericsaleitemid, cs.saledate, COALESCE(cs.salespersonstaffid, sl.salespersonstaffid), cs.releasedat, g.shipmentid,
           g.currency, g.foreignprice, g.exchangerate
    FROM genericcarvehicles g
    LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
    LEFT JOIN LATERAL (SELECT CASE WHEN g.genericinventoryunitid IS NOT NULL THEN fngenericcar_unitcosts(p_farmid, g.genericinventoryunitid) END AS uc) c1 ON true
    LEFT JOIN genericprojects pr ON pr.genericprojectid = (c1.uc->>'projectId')::int
    LEFT JOIN genericsuppliers s ON s.genericsupplierid = g.genericsupplierid
    LEFT JOIN LATERAL (SELECT x.* FROM genericcarsales x WHERE x.genericcarvehicleid = g.genericcarvehicleid AND x.status = 'Active'
                         AND NOT COALESCE(u.ownership = 'Owned', false)          -- back in stock: its earlier sale is history
                       ORDER BY x.genericcarsaleid DESC LIMIT 1) cs ON true
    LEFT JOIN genericsales sl ON sl.genericsaleid = cs.genericsaleid
    WHERE g.farmid = p_farmid AND NOT g.isdeleted AND g.status <> 'Draft';
$$;

-- ---------------------------------------------------------------------------
-- 3. Vehicle profitability: actual once sold, estimated before (never posted)
-- ---------------------------------------------------------------------------
-- sold = what the stock unit says (a car back in stock after a reversal, return or buy-back is not sold;
-- its earlier sale stays on record); an older one-car record goes by its car sale
CREATE OR REPLACE FUNCTION fngenericcar_issold(p_farmid text, p_id integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN v.genericinventoryunitid IS NOT NULL
                THEN EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericinventoryunitid = v.genericinventoryunitid AND u.ownership = 'NotOwned' AND u.disposition = 'Sold')
                ELSE EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = p_id AND cs.status = 'Active') END
    FROM genericcarvehicles v WHERE v.genericcarvehicleid = p_id;
$$;

-- one car sale's actual result (each sale of a car stands on its own, so a resold car keeps both)
CREATE OR REPLACE FUNCTION fngenericcar_salepnl(p_farmid text, p_carsaleid integer, p_seecost boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE cs genericcarsales; g genericcarvehicles; s genericsales; it genericsaleitems; c genericcarconsignments;
        v_rev numeric := 0; v_cogs numeric := 0; v_recog numeric := 0; v_late numeric := 0; v_direct numeric; v_comm numeric := 0; v_commpaid numeric := 0;
        v_alloc int[]; v_directrows jsonb; v_purchase numeric; v_root int; v_proj int;
BEGIN
    SELECT * INTO cs FROM genericcarsales WHERE genericcarsaleid = p_carsaleid AND farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT * INTO g FROM genericcarvehicles WHERE genericcarvehicleid = cs.genericcarvehicleid;
    SELECT * INTO s FROM genericsales WHERE genericsaleid = cs.genericsaleid;
    SELECT * INTO c FROM genericcarconsignments WHERE genericcarvehicleid = g.genericcarvehicleid AND genericsaleid IS NOT DISTINCT FROM cs.genericsaleid
           AND status IN ('Sold', 'Settled') ORDER BY consignmentid DESC LIMIT 1;
    -- direct expenses dated up to this sale and after the previous one
    SELECT COALESCE(sum(k.amount), 0), COALESCE(jsonb_agg(jsonb_build_object('costId', k.genericcarcostid, 'type', k.costtype, 'description', COALESCE(k.description, e.description),
                  'date', k.costdate, 'amount', k.amount, 'expenseId', k.genericexpenseid) ORDER BY k.costdate), '[]'::jsonb)
    INTO v_direct, v_directrows
    FROM genericcarcosts k LEFT JOIN genericexpenses e ON e.genericexpenseid = k.genericexpenseid
    WHERE k.genericcarvehicleid = g.genericcarvehicleid AND k.isdirect AND k.status = 'Posted'
      AND (k.genericexpenseid IS NULL OR (e.status = 'Approved' AND e.expensereversalid IS NULL AND NOT COALESCE(e.isdeleted, false)))
      AND k.costdate <= cs.saledate
      AND NOT EXISTS (SELECT 1 FROM genericcarsales p2 WHERE p2.genericcarvehicleid = g.genericcarvehicleid AND p2.status = 'Active'
                      AND p2.genericcarsaleid < cs.genericcarsaleid AND k.costdate <= p2.saledate);
    IF c.consignmentid IS NOT NULL AND c.treatment = 'Agency' THEN
        -- the dealer's income is its commission + costs recovered; the owner's share is not revenue
        v_rev := COALESCE(c.commissionearned, 0) + COALESCE(c.costsrecovered, 0);
    ELSE
        IF cs.genericsaleitemid IS NOT NULL THEN
            SELECT * INTO it FROM genericsaleitems WHERE genericsaleitemid = cs.genericsaleitemid;
            v_rev := COALESCE(it.linetotal, 0) - CASE WHEN it.taxinclusive THEN COALESCE(it.taxamount, 0) ELSE 0 END;
        ELSE
            -- an older 553 sale: the car's own product line(s) on that sale, else the agreed total
            v_rev := COALESCE((SELECT sum(i.linetotal - CASE WHEN i.taxinclusive THEN COALESCE(i.taxamount, 0) ELSE 0 END) FROM genericsaleitems i
                               WHERE i.genericsaleid = cs.genericsaleid AND i.genericproductid = COALESCE(g.legacyproductid, g.genericproductid)), cs.saletotal, 0);
        END IF;
        IF g.genericinventoryunitid IS NOT NULL THEN
            SELECT array_agg(a.genericcostallocationid) INTO v_alloc FROM genericcostallocations a
            WHERE a.farmid = p_farmid AND a.referencetype = 'Sale' AND a.referenceid = cs.genericsaleid
              AND a.genericcostlayerid IN (SELECT l.genericcostlayerid FROM genericcostlayers l WHERE l.genericunitid = g.genericinventoryunitid);
            SELECT COALESCE(sum(a.cost), 0), COALESCE(sum(a.recognizedcost), 0) INTO v_cogs, v_recog FROM genericcostallocations a WHERE a.genericcostallocationid = ANY (v_alloc);
            v_cogs := v_cogs - COALESCE((SELECT sum(r.cost) FROM genericcostrestorations r WHERE r.genericcostallocationid = ANY (v_alloc)), 0);
            -- costs added after the car left (recognized straight away against this sale's draw)
            v_late := COALESCE((SELECT sum(CASE p.kind WHEN 'Disposed' THEN p.amount ELSE -p.amount END) FROM genericinventorycostpostings p
                                WHERE p.genericcostallocationid = ANY (v_alloc) AND p.kind IN ('Disposed', 'Restored')), 0);
            -- the acquisition this sale drew from: its root layer's own cost (purchase); the rest was added later
            WITH RECURSIVE up AS (
                SELECT l.genericcostlayerid, l.splitfromlayerid FROM genericcostlayers l
                WHERE l.genericcostlayerid = (SELECT a.genericcostlayerid FROM genericcostallocations a WHERE a.genericcostallocationid = ANY (v_alloc) ORDER BY a.genericcostallocationid LIMIT 1)
                UNION ALL
                SELECT p.genericcostlayerid, p.splitfromlayerid FROM genericcostlayers p JOIN up ON p.genericcostlayerid = up.splitfromlayerid
                WHERE p.genericunitid = g.genericinventoryunitid)
            SELECT genericcostlayerid INTO v_root FROM up WHERE splitfromlayerid IS NULL
                OR NOT EXISTS (SELECT 1 FROM genericcostlayers pp WHERE pp.genericcostlayerid = up.splitfromlayerid AND pp.genericunitid = g.genericinventoryunitid) LIMIT 1;
            v_purchase := (SELECT totalcost FROM genericcostlayers WHERE genericcostlayerid = v_root)
                          - COALESCE((SELECT sum(layeradded) FROM genericinventorycostpostings WHERE genericcostlayerid = v_root), 0);
            v_proj := (SELECT l.genericprojectid FROM genericcostlayers l JOIN genericcostallocations a ON a.genericcostlayerid = l.genericcostlayerid
                       WHERE a.genericcostallocationid = ANY (v_alloc) AND l.scopekind = 'Project' LIMIT 1);
        ELSE
            v_cogs := COALESCE(cs.landedcostatsale, fngenericcar_landedcost(p_farmid, g.genericcarvehicleid));
            v_recog := v_cogs;
            v_purchase := COALESCE((SELECT sum(k.amount) FROM genericcarcosts k WHERE k.genericcarvehicleid = g.genericcarvehicleid AND k.costtype = 'Purchase' AND NOT k.isdirect
                                    AND fngenericcar_costlive(p_farmid, k.genericcarcostid)), 0);
        END IF;
    END IF;
    v_comm := COALESCE(cs.commissionamount, 0);
    v_commpaid := COALESCE((SELECT amountpaid FROM genericexpenses WHERE genericexpenseid = cs.commissionexpenseid), 0);
    RETURN jsonb_build_object('kind', 'Actual', 'carSaleId', cs.genericcarsaleid, 'vehicleId', g.genericcarvehicleid, 'stockNumber', g.stocknumber, 'vin', g.vin,
        'vehicle', concat_ws(' ', g.yearmade, g.make, g.model, g.trimlevel), 'status', g.status, 'saleId', cs.genericsaleid, 'receiptNumber', s.receiptnumber,
        'saleDate', cs.saledate, 'buyer', cs.buyername, 'salespersonStaffId', COALESCE(cs.salespersonstaffid, s.salespersonstaffid), 'discount', cs.discount,
        'consignment', CASE WHEN c.consignmentid IS NOT NULL THEN jsonb_build_object('treatment', c.treatment, 'salePrice', c.saleprice,
                            'commission', c.commissionearned, 'recovered', c.costsrecovered, 'ownerShare', c.ownershare) END,
        'revenue', round(v_rev, 2),
        'purchaseCost', CASE WHEN p_seecost THEN round(v_purchase, 2) END,
        'additionalCosts', CASE WHEN p_seecost THEN round(v_cogs - COALESCE(v_purchase, 0), 2) END,
        'cogs', CASE WHEN p_seecost THEN round(v_cogs + v_late, 2) END,
        'cogsAtSale', CASE WHEN p_seecost THEN round(v_cogs, 2) END, 'lateCosts', CASE WHEN p_seecost THEN round(v_late, 2) END,
        'expensedBeforeSale', CASE WHEN p_seecost THEN round(v_cogs - v_recog, 2) END,
        'grossProfit', CASE WHEN p_seecost THEN round(v_rev - v_cogs - v_late, 2) END,
        'directExpenses', CASE WHEN p_seecost THEN round(v_direct, 2) END, 'directExpenseRows', CASE WHEN p_seecost THEN v_directrows END,
        'commission', CASE WHEN p_seecost THEN round(v_comm, 2) END, 'commissionPaid', CASE WHEN p_seecost THEN round(v_commpaid, 2) END,
        'profitAfterDirect', CASE WHEN p_seecost THEN round(v_rev - v_cogs - v_late - v_direct - v_comm, 2) END,
        'marginPct', CASE WHEN p_seecost AND v_rev > 0 THEN round((v_rev - v_cogs - v_late) / v_rev * 100, 1) END,
        'saleTotal', s.totalamount, 'salePaid', s.amountpaid, 'saleBalance', s.balance,
        'buyerOwesConsignment', CASE WHEN c.customerdebtid IS NOT NULL THEN fngenericcustomerdebt_balance(p_farmid, c.customerdebtid) ELSE 0 END,
        'carsOnSale', (SELECT count(*) FROM genericcarsales x WHERE x.genericsaleid = cs.genericsaleid AND x.status = 'Active'),
        'projectId', v_proj, 'projectName', (SELECT name FROM genericprojects WHERE genericprojectid = v_proj));
END $$;

-- the car's current picture: its sale result if it is sold now, else an estimate (never posted); past sales listed
CREATE OR REPLACE FUNCTION fngenericcar_profit(p_farmid text, p_vehicleid integer, p_seecost boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE f record; v_direct numeric; v_directrows jsonb; v_past jsonb; v_last int;
BEGIN
    SELECT * INTO f FROM fngenericcar_facts(p_farmid) x WHERE x.vehicleid = p_vehicleid;
    IF NOT FOUND THEN RETURN NULL; END IF;
    IF f.carsaleid IS NOT NULL THEN
        RETURN fngenericcar_salepnl(p_farmid, f.carsaleid, p_seecost);
    END IF;
    v_last := (SELECT max(genericcarsaleid) FROM genericcarsales WHERE genericcarvehicleid = p_vehicleid AND status = 'Active');
    SELECT COALESCE(sum(k.amount), 0), COALESCE(jsonb_agg(jsonb_build_object('costId', k.genericcarcostid, 'type', k.costtype, 'description', COALESCE(k.description, e.description),
                  'date', k.costdate, 'amount', k.amount, 'expenseId', k.genericexpenseid) ORDER BY k.costdate), '[]'::jsonb)
    INTO v_direct, v_directrows
    FROM genericcarcosts k LEFT JOIN genericexpenses e ON e.genericexpenseid = k.genericexpenseid
    WHERE k.genericcarvehicleid = p_vehicleid AND k.isdirect AND k.status = 'Posted'
      AND (k.genericexpenseid IS NULL OR (e.status = 'Approved' AND e.expensereversalid IS NULL AND NOT COALESCE(e.isdeleted, false)))
      AND (v_last IS NULL OR k.costdate > (SELECT saledate FROM genericcarsales WHERE genericcarsaleid = v_last));
    SELECT COALESCE(jsonb_agg(fngenericcar_salepnl(p_farmid, cs.genericcarsaleid, p_seecost) ORDER BY cs.genericcarsaleid), '[]'::jsonb) INTO v_past
    FROM genericcarsales cs WHERE cs.genericcarvehicleid = p_vehicleid AND cs.status = 'Active';
    RETURN jsonb_build_object('kind', 'Estimated', 'vehicleId', p_vehicleid, 'stockNumber', f.stocknumber, 'vin', f.vin, 'vehicle', f.vehiclename,
        'status', f.status, 'askingPrice', f.asking, 'floorPrice', f.floor,
        'completeCost', CASE WHEN p_seecost THEN f.complete END, 'purchaseCost', CASE WHEN p_seecost THEN f.purchase END,
        'additionalCosts', CASE WHEN p_seecost THEN f.additional END,
        'directExpenses', CASE WHEN p_seecost THEN round(v_direct, 2) END, 'directExpenseRows', CASE WHEN p_seecost THEN v_directrows END,
        'estimatedGrossProfit', CASE WHEN p_seecost AND f.asking IS NOT NULL AND f.ownership = 'Owned' THEN round(f.asking - f.complete, 2) END,
        'estimatedProfitAfterDirect', CASE WHEN p_seecost AND f.asking IS NOT NULL AND f.ownership = 'Owned' THEN round(f.asking - f.complete - v_direct, 2) END,
        'note', 'Estimates only. No revenue or profit is recognized by changing an asking price.',
        'pastSales', v_past, 'projectId', f.projectid, 'projectName', f.projectname);
END $$;

-- ---------------------------------------------------------------------------
-- 4. Unavailable / write-off / customer return / project transfer (through the Generic workflows)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_stockcar(p_farmid text, p_vehicleid integer)
RETURNS genericcarvehicles LANGUAGE plpgsql AS $$
DECLARE v genericcarvehicles;
BEGIN
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_vehicleid USING ERRCODE = 'P0001'; END IF;
    IF v.genericinventoryunitid IS NULL THEN
        RAISE EXCEPTION 'CarStock: % is not a stock car yet. Connect it first (Car Dealership → Connect older cars).', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    RETURN v;
END $$;

-- condition only: no money moves (a write-off is its own step)
CREATE OR REPLACE FUNCTION spgenericcar_setavailability(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v genericcarvehicles; v_off boolean := COALESCE((d->>'unavailable')::boolean, true); u genericinventoryunits;
BEGIN
    v := fngenericcar_stockcar(p_farmid, p_vehicleid);
    SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = v.genericinventoryunitid FOR UPDATE;
    IF u.ownership <> 'Owned' THEN RAISE EXCEPTION 'CarStock: % is not in stock.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
    IF v_off AND u.availability = 'Reserved' THEN RAISE EXCEPTION 'CarReserved: % is reserved. Cancel the reservation first.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
    IF v_off AND NULLIF(btrim(d->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'CarStock: Give the reason.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericinventoryunits SET availability = CASE WHEN v_off THEN 'Unavailable' ELSE 'Available' END,
           unavailablereason = CASE WHEN v_off THEN btrim(d->>'reason') END
    WHERE genericinventoryunitid = u.genericinventoryunitid;
    UPDATE genericcarvehicles SET overallcondition = COALESCE(NULLIF(d->>'condition', ''), overallcondition), damage = COALESCE(NULLIF(d->>'damage', ''), damage),
           updatedby = p_by, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericcarvehicleid = p_vehicleid;
    IF NULLIF(d->>'documentUrl', '') IS NOT NULL THEN
        PERFORM spgenericcar_document_add(p_farmid, p_vehicleid, jsonb_build_object('docType', 'Other', 'title', COALESCE(NULLIF(d->>'documentTitle', ''), 'Damage report'),
                                          'fileUrl', d->>'documentUrl'), p_by);
    END IF;
    INSERT INTO genericcarstagehistory (farmid, genericcarvehicleid, fromstage, tostage, location, note, changedby)
    VALUES (p_farmid, p_vehicleid, v.status, v.status, v.location, CASE WHEN v_off THEN 'Marked unavailable: ' || btrim(d->>'reason') ELSE 'Available for sale again' END, p_by);
    RETURN jsonb_build_object('vehicleId', p_vehicleid, 'availability', CASE WHEN v_off THEN 'Unavailable' ELSE 'Available' END);
END $$;

-- the financial write-off: a Generic stock removal of this exact car (its remaining cost becomes the loss)
CREATE OR REPLACE FUNCTION spgenericcar_writeoff(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v genericcarvehicles; u genericinventoryunits; r jsonb; v_layer genericcostlayers;
BEGIN
    v := fngenericcar_stockcar(p_farmid, p_vehicleid);
    SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = v.genericinventoryunitid FOR UPDATE;
    IF u.ownership <> 'Owned' THEN RAISE EXCEPTION 'CarStock: % is not in stock.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
    IF u.availability = 'Reserved' THEN RAISE EXCEPTION 'CarReserved: % is reserved. Cancel the reservation first.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(d->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'CarStock: Give the reason for the write-off.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_layer FROM genericcostlayers WHERE genericunitid = u.genericinventoryunitid AND remainingquantity > 0 ORDER BY genericcostlayerid DESC LIMIT 1;
    r := spgenericstockmove_post(p_farmid, jsonb_build_object('productId', v.genericproductid, 'operation', 'Remove', 'quantity', 1,
            'reasonCode', COALESCE(NULLIF(d->>'reasonCode', ''), 'Damaged'), 'reason', btrim(d->>'reason'), 'date', NULLIF(d->>'date', ''),
            'notes', 'Write-off of ' || v.stocknumber || ' ' || v.vin, 'requestKey', NULLIF(d->>'requestKey', ''),
            'scope', CASE WHEN v_layer.scopekind = 'Project' THEN jsonb_build_object('kind', 'Project', 'projectId', v_layer.genericprojectid) ELSE jsonb_build_object('kind', 'General') END,
            'tracking', jsonb_build_array(jsonb_build_object('unitId', u.genericinventoryunitid))), p_by, false);
    IF NULLIF(d->>'documentUrl', '') IS NOT NULL THEN
        PERFORM spgenericcar_document_add(p_farmid, p_vehicleid, jsonb_build_object('docType', 'Other', 'title', 'Write-off evidence', 'fileUrl', d->>'documentUrl'), p_by);
    END IF;
    UPDATE genericcarvehicles SET overallcondition = COALESCE(NULLIF(d->>'condition', ''), overallcondition), damage = COALESCE(NULLIF(d->>'damage', ''), damage)
    WHERE genericcarvehicleid = p_vehicleid;
    RETURN r || jsonb_build_object('vehicleId', p_vehicleid, 'status', (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid));
END $$;

-- a genuine customer return of a sold car (Generic sale return on its line); a later buy-back is a new purchase instead
CREATE OR REPLACE FUNCTION spgenericcar_customerreturn(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v genericcarvehicles; cs genericcarsales; r jsonb;
BEGIN
    v := fngenericcar_stockcar(p_farmid, p_vehicleid);
    SELECT * INTO cs FROM genericcarsales WHERE genericcarvehicleid = p_vehicleid AND status = 'Active' ORDER BY genericcarsaleid DESC LIMIT 1;
    IF cs.genericcarsaleid IS NULL OR cs.genericsaleitemid IS NULL THEN
        RAISE EXCEPTION 'CarReturn: % has no Car Sales Counter sale to return against.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    IF cs.releasedat IS NOT NULL AND NOT COALESCE((d->>'afterRelease')::boolean, false) THEN
        RAISE EXCEPTION 'CarReturn: % was already released to the buyer. Confirm the car is back in the yard.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(d->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'CarReturn: Give the reason.' USING ERRCODE = 'P0001'; END IF;
    r := spgenericsale_return(p_farmid, cs.genericsaleid, jsonb_build_object('reason', btrim(d->>'reason'), 'handling', COALESCE(NULLIF(d->>'handling', ''), 'Credit'),
            'cashAccountId', NULLIF(d->>'cashAccountId', ''), 'date', NULLIF(d->>'date', ''), 'requestKey', NULLIF(d->>'requestKey', ''),
            'lines', jsonb_build_array(jsonb_build_object('saleItemId', cs.genericsaleitemid, 'quantity', 1, 'condition', COALESCE(NULLIF(d->>'condition', ''), 'Good'),
                       'tracking', jsonb_build_array(jsonb_build_object('unitId', v.genericinventoryunitid, 'condition', COALESCE(NULLIF(d->>'condition', ''), 'Good')))))), p_by, false);
    RETURN r || jsonb_build_object('vehicleId', p_vehicleid, 'status', (SELECT status FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid));
END $$;

-- move a car between projects (General / Contract): the Generic transfer of the exact unit and its remaining cost
CREATE OR REPLACE FUNCTION spgenericcar_transferproject(p_farmid text, p_vehicleid integer, p_data jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE d jsonb := COALESCE(p_data, '{}'::jsonb); v genericcarvehicles; u genericinventoryunits; l genericcostlayers; v_to int := NULLIF(d->>'toProjectId', '')::int; r jsonb;
BEGIN
    v := fngenericcar_stockcar(p_farmid, p_vehicleid);
    SELECT * INTO u FROM genericinventoryunits WHERE genericinventoryunitid = v.genericinventoryunitid;
    IF u.ownership <> 'Owned' THEN RAISE EXCEPTION 'CarStock: % is not in stock.', v.stocknumber USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO l FROM genericcostlayers WHERE genericunitid = u.genericinventoryunitid AND remainingquantity > 0 ORDER BY genericcostlayerid DESC LIMIT 1;
    IF (l.scopekind = 'Project' AND l.genericprojectid = v_to) OR (COALESCE(l.scopekind, 'General') <> 'Project' AND v_to IS NULL) THEN
        RAISE EXCEPTION 'CarStock: % is already there.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    r := spgenericstocktransfer_post(p_farmid, jsonb_build_object('productId', v.genericproductid, 'quantity', 1,
            'from', CASE WHEN l.scopekind = 'Project' THEN jsonb_build_object('kind', 'Project', 'projectId', l.genericprojectid) ELSE jsonb_build_object('kind', 'General') END,
            'to', CASE WHEN v_to IS NOT NULL THEN jsonb_build_object('kind', 'Project', 'projectId', v_to) ELSE jsonb_build_object('kind', 'General') END,
            'reason', COALESCE(NULLIF(btrim(d->>'reason'), ''), 'Moved to another project'), 'date', NULLIF(d->>'date', ''), 'requestKey', NULLIF(d->>'requestKey', ''),
            'tracking', jsonb_build_array(jsonb_build_object('unitId', u.genericinventoryunitid))), p_by, false);
    RETURN r || jsonb_build_object('vehicleId', p_vehicleid, 'projectId', v_to);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Dealership Overview
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcar_overview(p_farmid text, p_from date, p_to date, p_projectid integer DEFAULT NULL, p_seecost boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_today date := fncompany_businessdate(p_farmid); v_slow int; v_delay int; v_sold record; v jsonb; v_cashin numeric; v_cashout numeric;
        v_pids int[]; v_sids int[]; v_vids int[];
BEGIN
    v_slow := COALESCE((fngenericcar_setting(p_farmid, 'slowDays'))::text::int, (SELECT slowdays FROM genericcarsettings WHERE farmid = p_farmid), 90);
    v_delay := COALESCE((SELECT transitdelaydays FROM genericcarsettings WHERE farmid = p_farmid), 45);
    CREATE TEMP TABLE IF NOT EXISTS _carfacts ON COMMIT DROP AS SELECT * FROM fngenericcar_facts(p_farmid) WITH NO DATA;
    TRUNCATE _carfacts;
    INSERT INTO _carfacts SELECT * FROM fngenericcar_facts(p_farmid) x WHERE p_projectid IS NULL OR x.projectid = p_projectid;
    SELECT array_agg(DISTINCT purchaseid) FILTER (WHERE purchaseid IS NOT NULL), array_agg(DISTINCT saleid) FILTER (WHERE saleid IS NOT NULL), array_agg(vehicleid)
    INTO v_pids, v_sids, v_vids FROM _carfacts;

    SELECT count(*) AS n, COALESCE(sum((p->>'revenue')::numeric), 0) AS rev, COALESCE(sum((p->>'grossProfit')::numeric), 0) AS gp,
           COALESCE(sum((p->>'profitAfterDirect')::numeric), 0) AS pad
    INTO v_sold
    FROM genericcarsales cs CROSS JOIN LATERAL (SELECT fngenericcar_salepnl(p_farmid, cs.genericcarsaleid, true) AS p) q
    WHERE cs.farmid = p_farmid AND cs.status = 'Active' AND cs.saledate BETWEEN p_from AND p_to
      AND (p_projectid IS NULL OR (p->>'projectId')::int = p_projectid);

    -- actual money in the period (cash accounts only; trade-ins and applied deposits are not cash)
    v_cashin := COALESCE((SELECT sum(cp.amount) FROM genericcustomerpayments cp WHERE cp.farmid = p_farmid AND cp.genericcashaccountid IS NOT NULL
                   AND cp.paymentdate::date BETWEEN p_from AND p_to AND COALESCE(cp.sourcetype, '') <> 'TradeInOffset'
                   AND (cp.sourcetype IN ('VehicleDeposit', 'VehicleSale') OR cp.linkedsaleid = ANY (v_sids)
                        OR EXISTS (SELECT 1 FROM customerpaymentallocation ca WHERE ca.paymentid = cp.genericcustomerpaymentid AND ca.module = 'generic' AND ca.saleid = ANY (v_sids)))), 0);
    v_cashout := COALESCE((SELECT sum(sp.amount) FROM genericsupplierpayments sp WHERE sp.farmid = p_farmid AND sp.genericcashaccountid IS NOT NULL
                    AND sp.paymentdate::date BETWEEN p_from AND p_to AND COALESCE(sp.sourcetype, '') <> 'TradeInOffset'
                    AND EXISTS (SELECT 1 FROM supplierpaymentallocation a WHERE a.paymentid = sp.genericsupplierpaymentid AND a.module = 'generic'
                                AND ((a.documenttype = 'Purchase' AND a.documentid = ANY (v_pids))
                                     OR (a.documenttype = 'SupplierDebt' AND a.documentid IN (SELECT supplierdebtid FROM genericcarconsignments WHERE farmid = p_farmid)))) ), 0)
               + COALESCE((SELECT sum(e.amount) FROM genericexpenses e WHERE e.farmid = p_farmid AND e.genericcashaccountid IS NOT NULL AND e.status = 'Approved'
                    AND e.expensedate::date BETWEEN p_from AND p_to AND e.expensereversalid IS NULL
                    AND e.genericexpenseid IN (SELECT genericexpenseid FROM genericcarcosts WHERE genericcarvehicleid = ANY (v_vids)
                                               UNION SELECT genericexpenseid FROM genericcarconsignmentcosts)), 0);

    v := jsonb_build_object(
        'asOf', v_today, 'from', p_from, 'to', p_to, 'projectId', p_projectid,
        'stock', jsonb_build_object(
            'ownedStock', (SELECT count(*) FROM _carfacts WHERE linked AND ownednow) + (SELECT count(*) FROM _carfacts WHERE NOT linked AND ownership = 'Owned' AND status NOT IN ('SoldPendingDvla', 'Delivered', 'Returned', 'WrittenOff')),
            'consignment', (SELECT count(*) FROM genericcarconsignments c WHERE c.farmid = p_farmid AND c.status = 'Active'),
            'availableOwned', (SELECT count(*) FROM _carfacts WHERE ownership = 'Owned' AND status = 'Available' AND COALESCE(availability, 'Available') = 'Available'),
            'inTransit', (SELECT count(*) FROM _carfacts WHERE status IN ('Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing')),
            'reservedOwned', (SELECT count(*) FROM _carfacts WHERE ownership = 'Owned' AND status = 'Reserved'),
            'ownedValue', CASE WHEN p_seecost THEN (SELECT round(COALESCE(sum(held), 0), 2) FROM _carfacts WHERE (linked AND ownednow) OR (NOT linked AND ownership = 'Owned')) END),
        'period', jsonb_build_object('vehiclesSold', v_sold.n, 'revenue', round(v_sold.rev, 2),
            'grossProfit', CASE WHEN p_seecost THEN round(v_sold.gp, 2) END, 'profitAfterDirect', CASE WHEN p_seecost THEN round(v_sold.pad, 2) END,
            'cashIn', round(v_cashin, 2), 'cashOut', CASE WHEN p_seecost THEN round(v_cashout, 2) END),
        'balances', jsonb_build_object(
            'customerBalances', round(COALESCE((SELECT sum(balance) FROM genericsales WHERE genericsaleid = ANY (v_sids) AND status = 'Approved'), 0)
                               + COALESCE((SELECT sum(fngenericcustomerdebt_balance(p_farmid, c.customerdebtid)) FROM genericcarconsignments c
                                           WHERE c.farmid = p_farmid AND c.customerdebtid IS NOT NULL AND (p_projectid IS NULL OR c.genericcarvehicleid = ANY (v_vids))), 0), 2),
            'supplierBalances', CASE WHEN p_seecost THEN round(COALESCE((SELECT sum(balance) FROM fngenericpayables(p_farmid) WHERE documenttype = 'Purchase' AND documentid = ANY (v_pids)), 0), 2) END,
            'ownerSettlementsDue', round(COALESCE((SELECT sum(pb.balance) FROM genericcarconsignments c JOIN fngenericpayables(p_farmid) pb
                                     ON (c.treatment = 'Agency' AND pb.documenttype = 'SupplierDebt' AND pb.documentid = c.supplierdebtid)
                                     OR (c.treatment = 'Principal' AND pb.documenttype = 'Purchase' AND pb.documentid = c.purchaseid)
                                   WHERE c.farmid = p_farmid AND c.status = 'Sold'), 0), 2),
            'depositsHeld', round(COALESCE((SELECT sum(fngenericcar_depositleft(r.reservationid)) FROM genericcarreservations r WHERE r.farmid = p_farmid AND r.status = 'Active'), 0), 2)),
        'alerts', jsonb_build_array(
            jsonb_build_object('key', 'awaitingReceipt', 'label', 'Awaiting shipment', 'count', (SELECT count(*) FROM _carfacts WHERE status IN ('Ordered', 'AwaitingShipment')), 'filter', 'stage=Ordered,AwaitingShipment'),
            jsonb_build_object('key', 'delayedInTransit', 'label', 'In transit longer than ' || v_delay || ' days', 'count', (SELECT count(*) FROM _carfacts WHERE status IN ('InTransit', 'AtPort') AND transitdays > v_delay), 'filter', 'alert=delayed'),
            jsonb_build_object('key', 'awaitingClearance', 'label', 'At port / clearing', 'count', (SELECT count(*) FROM _carfacts WHERE status IN ('AtPort', 'Clearing')), 'filter', 'stage=AtPort,Clearing'),
            jsonb_build_object('key', 'underPrep', 'label', 'In preparation', 'count', (SELECT count(*) FROM _carfacts x WHERE x.status = 'InPrep'
                               OR (x.status IN ('Received', 'Available') AND EXISTS (SELECT 1 FROM genericcarpreptasks t WHERE t.genericcarvehicleid = x.vehicleid AND t.status IN ('Pending', 'InProgress')))), 'filter', 'stage=InPrep'),
            jsonb_build_object('key', 'reservationsExpiring', 'label', 'Reservations ending in 3 days', 'count', (SELECT count(*) FROM genericcarreservations r WHERE r.farmid = p_farmid AND r.status = 'Active'
                               AND r.expirydate <= v_today + 3 AND (p_projectid IS NULL OR r.genericcarvehicleid = ANY (v_vids))), 'filter', 'reservations=expiring'),
            jsonb_build_object('key', 'missingDocs', 'label', 'Available with papers missing', 'count', (SELECT count(*) FROM _carfacts x WHERE x.status IN ('Available', 'Reserved')
                               AND jsonb_array_length(COALESCE(fngenericcar_missingdocs(p_farmid, x.vehicleid), '[]'::jsonb)) > 0), 'filter', 'alert=docs'),
            jsonb_build_object('key', 'soldNotReleased', 'label', 'Sold, not released', 'count', (SELECT count(*) FROM _carfacts WHERE carsaleid IS NOT NULL AND releasedat IS NULL AND status = 'SoldPendingDvla'), 'filter', 'alert=release'),
            jsonb_build_object('key', 'customerBalances', 'label', 'Buyers still owing', 'count', (SELECT count(*) FROM genericsales WHERE genericsaleid = ANY (v_sids) AND status = 'Approved' AND balance > 0), 'filter', 'report=balances'),
            jsonb_build_object('key', 'ownerSettlements', 'label', 'Owners to pay', 'count', (SELECT count(*) FROM genericcarconsignments c WHERE c.farmid = p_farmid AND c.status = 'Sold'), 'filter', 'report=consignmentsettlements'),
            jsonb_build_object('key', 'aged', 'label', 'Unsold over ' || v_slow || ' days', 'count', (SELECT count(*) FROM _carfacts WHERE ownership = 'Owned' AND carsaleid IS NULL
                               AND status IN ('Received', 'InPrep', 'Available', 'Reserved') AND v_today - acquiredon > v_slow), 'filter', 'report=aging')),
        'recentSales', COALESCE((SELECT jsonb_agg(q ORDER BY q->>'saleDate' DESC) FROM (
            SELECT jsonb_build_object('vehicleId', x.vehicleid, 'stockNumber', x.stocknumber, 'vin', x.vin, 'vehicle', x.vehiclename, 'saleId', x.saleid,
                   'saleDate', x.saledate, 'buyer', cs.buyername, 'price', cs.saletotal, 'balance', s.balance, 'released', x.releasedat IS NOT NULL) q
            FROM _carfacts x JOIN genericcarsales cs ON cs.genericcarsaleid = x.carsaleid LEFT JOIN genericsales s ON s.genericsaleid = x.saleid
            ORDER BY x.saledate DESC, x.carsaleid DESC LIMIT 10) z), '[]'::jsonb));
    RETURN v;
END $$;

-- ---------------------------------------------------------------------------
-- 6. The 16 dealership reports
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcar_reports(p_farmid text, p_kind text, p_from date, p_to date, p_projectid integer DEFAULT NULL, p_seecost boolean DEFAULT true)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_today date := fncompany_businessdate(p_farmid); v_rows jsonb; v_tot jsonb := '{}'::jsonb; k text := lower(COALESCE(p_kind, 'stock'));
BEGIN
    CREATE TEMP TABLE IF NOT EXISTS _carrep ON COMMIT DROP AS SELECT * FROM fngenericcar_facts(p_farmid) WITH NO DATA;
    TRUNCATE _carrep;
    INSERT INTO _carrep SELECT * FROM fngenericcar_facts(p_farmid) x
    WHERE p_projectid IS NULL OR x.projectid = p_projectid OR (k IN ('sales', 'profitability', 'projects', 'salesperson') AND x.linked);

    IF k IN ('stock', 'available', 'aging', 'pipeline', 'acquisitions', 'landedcost') THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('vehicleId', x.vehicleid, 'stockNumber', x.stocknumber, 'vin', x.vin, 'vehicle', x.vehiclename, 'status', x.status,
                   'ownership', x.ownership, 'location', x.location, 'project', COALESCE(x.projectname, 'General'), 'supplier', x.suppliername, 'purchaseId', x.purchaseid,
                   'acquisition', x.acquisition, 'acquiredOn', x.acquiredon, 'receivedOn', x.receivedon, 'askingPrice', x.asking,
                   'purchaseCost', CASE WHEN p_seecost THEN x.purchase END, 'additionalCosts', CASE WHEN p_seecost THEN x.additional END,
                   'completeCost', CASE WHEN p_seecost THEN x.complete END, 'stockValue', CASE WHEN p_seecost THEN x.held END,
                   'currency', x.currency, 'foreignPrice', x.foreignprice, 'exchangeRate', x.exchangerate,
                   'shipment', (SELECT reference FROM genericcarshipments sh WHERE sh.shipmentid = x.shipmentid),
                   'eta', (SELECT eta FROM genericcarshipments sh WHERE sh.shipmentid = x.shipmentid),
                   'daysSinceAcquisition', v_today - x.acquiredon,
                   'daysSinceReceipt', CASE WHEN x.receivedon IS NOT NULL THEN v_today - x.receivedon END,
                   'daysAvailable', CASE WHEN x.status = 'Available' AND x.availablesince IS NOT NULL THEN v_today - x.availablesince::date END,
                   'daysReserved', CASE WHEN x.reservedsince IS NOT NULL THEN v_today - x.reservedsince::date END,
                   'daysInTransit', x.transitdays,
                   'breakdown', CASE WHEN p_seecost AND x.linked THEN (fngenericcar_unitcosts(p_farmid, x.unitid))->'breakdown' END)
                 ORDER BY x.acquiredon NULLS LAST, x.stocknumber), '[]'::jsonb)
        INTO v_rows FROM _carrep x
        WHERE CASE k
            WHEN 'stock' THEN x.ownership = 'Owned' AND x.status NOT IN ('SoldPendingDvla', 'Delivered', 'Returned', 'WrittenOff') AND (NOT x.linked OR x.ownednow)
            WHEN 'available' THEN x.ownership = 'Owned' AND x.status = 'Available' AND COALESCE(x.availability, 'Available') = 'Available'
            WHEN 'aging' THEN x.ownership = 'Owned' AND x.status IN ('InTransit', 'AtPort', 'Clearing', 'Received', 'InPrep', 'Available', 'Reserved') AND x.carsaleid IS NULL
            WHEN 'pipeline' THEN x.status IN ('Ordered', 'AwaitingShipment', 'InTransit', 'AtPort', 'Clearing')
            ELSE x.ownership = 'Owned' AND x.acquiredon BETWEEN p_from AND p_to END;
        SELECT jsonb_build_object('count', jsonb_array_length(v_rows),
                   'completeCost', CASE WHEN p_seecost THEN (SELECT sum((r->>'completeCost')::numeric) FROM jsonb_array_elements(v_rows) r) END,
                   'stockValue', CASE WHEN p_seecost THEN (SELECT sum((r->>'stockValue')::numeric) FROM jsonb_array_elements(v_rows) r) END,
                   'over90', (SELECT count(*) FROM jsonb_array_elements(v_rows) r WHERE (r->>'daysSinceAcquisition')::int > 90),
                   'buckets', CASE WHEN k = 'aging' THEN jsonb_build_object(
                        '0-30', (SELECT count(*) FROM jsonb_array_elements(v_rows) r WHERE (r->>'daysSinceAcquisition')::int <= 30),
                        '31-60', (SELECT count(*) FROM jsonb_array_elements(v_rows) r WHERE (r->>'daysSinceAcquisition')::int BETWEEN 31 AND 60),
                        '61-90', (SELECT count(*) FROM jsonb_array_elements(v_rows) r WHERE (r->>'daysSinceAcquisition')::int BETWEEN 61 AND 90),
                        '90+', (SELECT count(*) FROM jsonb_array_elements(v_rows) r WHERE (r->>'daysSinceAcquisition')::int > 90)) END)
        INTO v_tot;

    ELSIF k IN ('sales', 'profitability', 'projects') THEN
        SELECT COALESCE(jsonb_agg(p || jsonb_build_object('project', COALESCE(p->>'projectName', 'General'), 'salesperson',
                    (SELECT concat_ws(' ', st.firstname, st.lastname) FROM genericstaff st WHERE st.genericstaffid = (p->>'salespersonStaffId')::int),
                    'daysToSale', cs.saledate - x.acquiredon) ORDER BY cs.saledate, cs.genericcarsaleid), '[]'::jsonb)
        INTO v_rows FROM genericcarsales cs JOIN _carrep x ON x.vehicleid = cs.genericcarvehicleid
        CROSS JOIN LATERAL (SELECT fngenericcar_salepnl(p_farmid, cs.genericcarsaleid, p_seecost) AS p) q
        WHERE cs.farmid = p_farmid AND cs.status = 'Active' AND cs.saledate BETWEEN p_from AND p_to;
        IF p_projectid IS NOT NULL THEN
            SELECT COALESCE(jsonb_agg(r), '[]'::jsonb) INTO v_rows FROM jsonb_array_elements(v_rows) r WHERE (r->>'projectId')::int = p_projectid;
        END IF;
        SELECT jsonb_build_object('count', jsonb_array_length(v_rows),
                   'revenue', (SELECT sum((r->>'revenue')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'cogs', (SELECT sum((r->>'cogs')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'grossProfit', (SELECT sum((r->>'grossProfit')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'directExpenses', (SELECT sum((r->>'directExpenses')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'commission', (SELECT sum((r->>'commission')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'profitAfterDirect', (SELECT sum((r->>'profitAfterDirect')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'byProject', CASE WHEN k = 'projects' THEN (SELECT jsonb_agg(jsonb_build_object('project', pj, 'vehicles', n, 'revenue', rv, 'grossProfit', gp, 'profitAfterDirect', pad)
                                   ORDER BY pj) FROM (SELECT r->>'project' pj, count(*) n, sum((r->>'revenue')::numeric) rv, sum((r->>'grossProfit')::numeric) gp,
                                   sum((r->>'profitAfterDirect')::numeric) pad FROM jsonb_array_elements(v_rows) r GROUP BY 1) z) END,
                   'unsoldByProject', CASE WHEN k = 'projects' THEN (SELECT jsonb_agg(jsonb_build_object('project', COALESCE(projectname, 'General'), 'vehicles', n, 'completeCost', CASE WHEN p_seecost THEN cc END))
                                   FROM (SELECT projectname, count(*) n, sum(complete) cc FROM _carrep WHERE linked AND ownednow GROUP BY 1) z) END)
        INTO v_tot;

    ELSIF k = 'salesperson' THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', sp, 'salesperson', COALESCE((SELECT concat_ws(' ', st.firstname, st.lastname) FROM genericstaff st WHERE st.genericstaffid = sp), 'Not set'),
                   'vehiclesSold', n, 'revenue', rv, 'grossProfit', CASE WHEN p_seecost THEN gp END, 'averageDiscount', ad,
                   'reservationsConverted', (SELECT count(*) FROM genericcarreservations r WHERE r.farmid = p_farmid AND r.status = 'Converted'
                                             AND r.salespersonstaffid IS NOT DISTINCT FROM sp AND r.closedat::date BETWEEN p_from AND p_to),
                   'commissionEarned', CASE WHEN p_seecost THEN ce END, 'commissionPaid', CASE WHEN p_seecost THEN cpd END,
                   'commissionOutstanding', CASE WHEN p_seecost THEN ce - cpd END) ORDER BY rv DESC), '[]'::jsonb)
        INTO v_rows FROM (
            SELECT (p->>'salespersonStaffId')::int sp, count(*) n, sum((p->>'revenue')::numeric) rv, sum((p->>'grossProfit')::numeric) gp,
                   round(avg(COALESCE(cs.discount, 0)), 2) ad, sum(COALESCE(cs.commissionamount, 0)) ce,
                   sum(COALESCE((SELECT amountpaid FROM genericexpenses e WHERE e.genericexpenseid = cs.commissionexpenseid), 0)) cpd
            FROM genericcarsales cs JOIN _carrep x ON x.vehicleid = cs.genericcarvehicleid
            CROSS JOIN LATERAL (SELECT fngenericcar_salepnl(p_farmid, cs.genericcarsaleid, true) AS p) q
            WHERE cs.farmid = p_farmid AND cs.status = 'Active' AND cs.saledate BETWEEN p_from AND p_to
              AND (p_projectid IS NULL OR (p->>'projectId')::int = p_projectid) GROUP BY 1) z;

    ELSIF k IN ('deposits', 'reservations') THEN
        SELECT COALESCE(jsonb_agg(fngenericcar_reservationjson(p_farmid, r.genericcarvehicleid) || jsonb_build_object('reservationId', r.reservationid,
                   'reservationNumber', r.reservationnumber, 'status', r.status, 'vehicle', x.vehiclename, 'stockNumber', x.stocknumber, 'vin', x.vin,
                   'customer', (SELECT customername FROM genericcustomers WHERE genericcustomerid = r.genericcustomerid), 'reservedDate', r.reserveddate,
                   'expiryDate', r.expirydate, 'agreedPrice', r.agreedprice, 'depositPaid', fngenericcar_depositpaid(r.reservationid),
                   'depositHeld', fngenericcar_depositleft(r.reservationid), 'handling', r.deposithandling, 'saleId', r.genericsaleid,
                   'expiresInDays', CASE WHEN r.status = 'Active' THEN r.expirydate - v_today END) ORDER BY r.reservationid DESC), '[]'::jsonb)
        INTO v_rows FROM genericcarreservations r JOIN _carrep x ON x.vehicleid = r.genericcarvehicleid
        WHERE r.farmid = p_farmid AND (CASE WHEN k = 'deposits' THEN fngenericcar_depositpaid(r.reservationid) > 0 AND (r.status = 'Active' OR r.reserveddate BETWEEN p_from AND p_to)
                                       ELSE r.status = 'Active' OR r.reserveddate BETWEEN p_from AND p_to END);
        SELECT jsonb_build_object('count', jsonb_array_length(v_rows), 'active', (SELECT count(*) FROM jsonb_array_elements(v_rows) r WHERE r->>'status' = 'Active'),
                   'depositsHeld', (SELECT sum((r->>'depositHeld')::numeric) FROM jsonb_array_elements(v_rows) r)) INTO v_tot;

    ELSIF k = 'balances' THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('saleId', s.genericsaleid, 'receiptNumber', s.receiptnumber, 'saleDate', s.saledate::date,
                   'customer', (SELECT customername FROM genericcustomers WHERE genericcustomerid = s.genericcustomerid),
                   'vehicles', (SELECT string_agg(x.stocknumber || ' ' || x.vin, ', ') FROM _carrep x WHERE x.saleid = s.genericsaleid),
                   'total', s.totalamount, 'paid', s.amountpaid, 'balance', s.balance, 'daysOwing', v_today - s.saledate::date) ORDER BY s.saledate), '[]'::jsonb)
        INTO v_rows FROM genericsales s WHERE s.genericsaleid IN (SELECT saleid FROM _carrep WHERE saleid IS NOT NULL) AND s.status = 'Approved' AND s.balance > 0;
        v_rows := v_rows || COALESCE((SELECT jsonb_agg(jsonb_build_object('consignmentNumber', c.consignmentnumber, 'customer', (SELECT customername FROM genericcustomers WHERE genericcustomerid = d.genericcustomerid),
                   'vehicles', (SELECT stocknumber || ' ' || vin FROM genericcarvehicles WHERE genericcarvehicleid = c.genericcarvehicleid), 'saleDate', d.debtdate,
                   'total', d.amount, 'paid', d.amount - fngenericcustomerdebt_balance(p_farmid, d.debtid), 'balance', fngenericcustomerdebt_balance(p_farmid, d.debtid),
                   'daysOwing', v_today - d.debtdate, 'kind', 'Owner''s share (consignment)'))
                 FROM genericcarconsignments c JOIN genericcustomerdebts d ON d.debtid = c.customerdebtid
                 WHERE c.farmid = p_farmid AND fngenericcustomerdebt_balance(p_farmid, d.debtid) > 0), '[]'::jsonb);
        SELECT jsonb_build_object('count', jsonb_array_length(v_rows), 'balance', (SELECT sum((r->>'balance')::numeric) FROM jsonb_array_elements(v_rows) r)) INTO v_tot;

    ELSIF k IN ('consignmentstock', 'consignmentsettlements') THEN
        SELECT COALESCE(jsonb_agg(c ORDER BY (c->>'consignmentId')::int DESC), '[]'::jsonb) INTO v_rows
        FROM jsonb_array_elements(spgenericcar_consignment_list(p_farmid, NULL)) c
        WHERE CASE WHEN k = 'consignmentstock' THEN c->>'status' = 'Active' ELSE c->>'status' IN ('Sold', 'Settled') END;
        SELECT jsonb_build_object('count', jsonb_array_length(v_rows),
                   'ownerShare', (SELECT sum((r->>'ownerShare')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'ownerStillOwed', (SELECT sum((r->>'ownerStillOwed')::numeric) FROM jsonb_array_elements(v_rows) r),
                   'commissionEarned', (SELECT sum((r->>'commissionEarned')::numeric) FROM jsonb_array_elements(v_rows) r)) INTO v_tot;

    ELSIF k = 'release' THEN
        SELECT COALESCE(jsonb_agg(jsonb_build_object('vehicleId', x.vehicleid, 'stockNumber', x.stocknumber, 'vin', x.vin, 'vehicle', x.vehiclename, 'saleId', x.saleid,
                   'saleDate', x.saledate, 'buyer', cs.buyername, 'balance', s.balance, 'daysWaiting', v_today - x.saledate,
                   'releaseCheck', fngenericcar_releasecheck(p_farmid, x.vehicleid)) ORDER BY x.saledate), '[]'::jsonb)
        INTO v_rows FROM _carrep x JOIN genericcarsales cs ON cs.genericcarsaleid = x.carsaleid LEFT JOIN genericsales s ON s.genericsaleid = x.saleid
        WHERE x.releasedat IS NULL AND x.status = 'SoldPendingDvla';
        SELECT jsonb_build_object('count', jsonb_array_length(v_rows)) INTO v_tot;
    ELSE
        RAISE EXCEPTION 'CarReport: Unknown report %.', p_kind USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('kind', k, 'from', p_from, 'to', p_to, 'projectId', p_projectid, 'rows', v_rows, 'totals', v_tot);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Reconciliation: the car records agree with the Generic records
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericcar_reconcile(p_farmid text)
RETURNS TABLE (code text, vehicleid int, detail text) LANGUAGE sql STABLE AS $$
    -- an owned stock car of a car model with no car record
    SELECT 'UnitWithoutCar', NULL::int, 'Unit ' || u.genericinventoryunitid || ' (' || u.identifiervalue || ') of ' || p.productname || ' has no car record'
    FROM genericinventoryunits u JOIN genericcarmodels m ON m.genericproductid = u.genericproductid JOIN genericproducts p ON p.genericproductid = u.genericproductid
    WHERE u.farmid = p_farmid AND u.ownership = 'Owned' AND NOT EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.genericinventoryunitid = u.genericinventoryunitid AND NOT g.isdeleted)
    UNION ALL
    -- car status disagrees with the unit
    SELECT 'StatusMismatch', g.genericcarvehicleid, g.stocknumber || ' is ' || g.status || ' but its unit is ' || u.ownership || '/' || COALESCE(u.disposition, '')
    FROM genericcarvehicles g JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
    WHERE g.farmid = p_farmid AND NOT g.isdeleted AND (
          (u.ownership = 'Owned' AND g.status IN ('SoldPendingDvla', 'Delivered', 'Returned', 'WrittenOff'))
       OR (u.ownership <> 'Owned' AND g.status IN ('Received', 'InPrep', 'Available', 'Reserved', 'InTransit', 'AtPort', 'Clearing', 'Ordered', 'AwaitingShipment')))
    UNION ALL
    -- a reserved car must hold its unit
    SELECT 'ReservationHold', g.genericcarvehicleid, g.stocknumber || ' reservation ' || r.reservationnumber || ' does not hold the unit'
    FROM genericcarreservations r JOIN genericcarvehicles g ON g.genericcarvehicleid = r.genericcarvehicleid
    LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
    WHERE r.farmid = p_farmid AND r.status = 'Active' AND (g.status <> 'Reserved' OR (u.genericinventoryunitid IS NOT NULL AND u.availability <> 'Reserved'))
    UNION ALL
    -- a sold stock car has its sale line, and the sale is approved
    SELECT 'SaleMismatch', g.genericcarvehicleid, g.stocknumber || ' car sale ' || cs.genericcarsaleid || ' points at sale ' || COALESCE(cs.genericsaleid::text, '-') || ' which is ' || COALESCE(s.status, 'missing')
    FROM genericcarsales cs JOIN genericcarvehicles g ON g.genericcarvehicleid = cs.genericcarvehicleid LEFT JOIN genericsales s ON s.genericsaleid = cs.genericsaleid
    WHERE cs.farmid = p_farmid AND cs.status = 'Active' AND g.genericinventoryunitid IS NOT NULL AND (s.genericsaleid IS NULL OR s.status <> 'Approved' OR s.salereversalid IS NOT NULL)
    UNION ALL
    -- a managed consignment car is never the dealer's stock (agency)
    SELECT 'ConsignmentOwned', g.genericcarvehicleid, g.stocknumber || ' is on consignment ' || c.consignmentnumber || ' but is in stock'
    FROM genericcarconsignments c JOIN genericcarvehicles g ON g.genericcarvehicleid = c.genericcarvehicleid
    JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
    WHERE c.farmid = p_farmid AND c.status = 'Active' AND u.ownership = 'Owned'
    UNION ALL
    -- one live record per VIN
    SELECT 'DuplicateVin', min(g.genericcarvehicleid), upper(g.vin) || ' has ' || count(*) || ' live car records'
    FROM genericcarvehicles g WHERE g.farmid = p_farmid AND NOT g.isdeleted AND g.status NOT IN ('Delivered', 'Returned', 'WrittenOff')
    GROUP BY upper(g.vin) HAVING count(*) > 1
    UNION ALL
    -- car-model stock = owned units = product stock
    SELECT 'StockMismatch', NULL::int, p.productname || ': stock ' || p.currentstock || ', owned units ' || count(u.genericinventoryunitid) FILTER (WHERE u.ownership = 'Owned')
    FROM genericcarmodels m JOIN genericproducts p ON p.genericproductid = m.genericproductid
    LEFT JOIN genericinventoryunits u ON u.genericproductid = p.genericproductid
    WHERE m.farmid = p_farmid GROUP BY p.genericproductid, p.productname, p.currentstock
    HAVING p.currentstock <> count(u.genericinventoryunitid) FILTER (WHERE u.ownership = 'Owned')
    UNION ALL
    -- a deposit is never applied for more than was paid
    SELECT 'DepositOverApplied', r.genericcarvehicleid, r.reservationnumber || ' payment ' || cp.genericcustomerpaymentid || ' of ' || cp.amount || ' is applied ' || ap.applied
    FROM genericcarreservations r JOIN genericcarreservationpayments rp ON rp.reservationid = r.reservationid
    JOIN genericcustomerpayments cp ON cp.genericcustomerpaymentid = rp.genericcustomerpaymentid
    CROSS JOIN LATERAL (SELECT COALESCE(sum(ca.amountapplied), 0) AS applied FROM customerpaymentallocation ca
                        WHERE ca.paymentid = cp.genericcustomerpaymentid AND ca.module IN ('generic', 'generic-debt') AND ca.status = 'Posted') ap
    WHERE r.farmid = p_farmid AND ap.applied > cp.amount + 0.004;
$$;

CREATE OR REPLACE FUNCTION spgenericcar_reconcile(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('issues', COALESCE((SELECT jsonb_agg(jsonb_build_object('code', code, 'vehicleId', vehicleid, 'detail', detail)) FROM fngenericcar_reconcile(p_farmid)), '[]'::jsonb),
                              'tracking', COALESCE((SELECT jsonb_agg(to_jsonb(t)) FROM fngenericinventory_trackingcheck(p_farmid) t
                                                    WHERE t.productid IN (SELECT genericproductid FROM genericcarmodels WHERE farmid = p_farmid)), '[]'::jsonb));
$$;

-- a car sale with no project picked follows each car's own project, line by line (a car bought for
-- Contract A is sold under Contract A; a General car stays General)
DO $$
DECLARE v text := replace(pg_get_functiondef('spgenericcar_sell'::regproc), E'\r', '');
BEGIN
    IF position('727: follows the car' IN v) = 0 THEN
        v := replace(v, $o$    IF d ? 'projects' AND jsonb_typeof(d->'projects') = 'object' THEN
        PERFORM spgenericproject_attach(p_farmid, 'Sale', v_sale, d->'projects', p_by);
    END IF;$o$, $n$    IF d ? 'projects' AND jsonb_typeof(d->'projects') = 'object' THEN
        PERFORM spgenericproject_attach(p_farmid, 'Sale', v_sale, d->'projects', p_by);
    ELSE
        -- 727: follows the car
        PERFORM spgenericproject_allocate(p_farmid, 'SaleLine', v_sale, si.genericsaleitemid, jsonb_build_array(jsonb_build_object('projectId', l.genericprojectid)), NULL, p_by)
        FROM genericsaleitems si
        CROSS JOIN LATERAL (SELECT cl.genericprojectid FROM genericcostlayers cl
                            WHERE cl.genericunitid = (si.trackingdraft->0->>'unitId')::int AND cl.remainingquantity > 0 AND cl.scopekind = 'Project'
                            ORDER BY cl.genericcostlayerid DESC LIMIT 1) l
        WHERE si.genericsaleid = v_sale AND si.itemtype = 'Product' AND jsonb_typeof(si.trackingdraft) = 'array';
    END IF;$n$);
        IF position('727: follows the car' IN v) = 0 THEN RAISE EXCEPTION '727: sell project patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;

-- vehicle JSON gets its profitability (actual or estimated)
DO $$
DECLARE v text := replace(pg_get_functiondef('fngenericcar_vehiclejson'::regproc), E'\r', '');
BEGIN
    IF position('727: profitability' IN v) = 0 THEN
        v := replace(v, $o$        -- 726: consignment agreement and trade-in origin$o$,
            $n$        -- 727: profitability (actual once sold, estimated before)
        'profit', fngenericcar_profit(p_farmid, g.genericcarvehicleid, p_seecost),
        -- 726: consignment agreement and trade-in origin$n$);
        IF position('727: profitability' IN v) = 0 THEN RAISE EXCEPTION '727: vehicle json patch did not apply'; END IF;
        EXECUTE v;
    END IF;
END $$;
