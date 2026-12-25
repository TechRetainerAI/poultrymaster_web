-- 735: Car dealership fixes from the Phase 4 tester reports.
--  A  VIN: "VIN JTD...", "jtd-..." and "JTD..." are the same chassis number, so the same car cannot be bought twice
--  B  A car's cost is stock until it is sold: vehicle models are Deferred (unless the item was set otherwise),
--     and cars still in stock that were expensed when bought are moved back into stock value (non-cash adjustment)
--  C  Tax Management switched off (Business Features) = no tax charged anywhere. The two switches used to disagree
--  D  Car sale: one "price includes tax" answer for the sale and its lines; the total and the instalments must match
--  E  Car page: total with tax, what was paid up front, "added after the sale" only while the car is sold
--  F  Stages: no move to the same stage; date, clearing agent and shipping details; names instead of user ids
--  G  A car with purchase, stock or sale history cannot be deleted
--  H  Quotation numbers are never reused; the sale takes the next sale number and keeps its quotation number
--  I  Release: what is still open (DVLA steps, papers) is listed before the car leaves
-- Idempotent. Patches live function bodies and stops if a body is not the expected one.

-- ============================================================ columns
ALTER TABLE genericcarsales ADD COLUMN IF NOT EXISTS quotenumber text;
ALTER TABLE genericcarsales ADD COLUMN IF NOT EXISTS paidatsale numeric;
ALTER TABLE genericcarvehicles ADD COLUMN IF NOT EXISTS clearingagent text;
ALTER TABLE genericcarstagehistory ADD COLUMN IF NOT EXISTS stagedate date;
ALTER TABLE genericcompanytaxsettings ADD COLUMN IF NOT EXISTS taxbeforemoduleoff boolean;

-- replaces p_old with p_new in a live function, once; p_done = text that shows it was already patched
CREATE OR REPLACE FUNCTION pg_temp.patch735(p_fn text, p_old text, p_new text, p_done text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text; o text := replace(p_old, E'\r', ''); n text := replace(p_new, E'\r', '');
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '735: % not found', p_fn; END IF;
    IF position(p_done IN v) > 0 THEN RETURN; END IF;
    IF position(o IN v) = 0 THEN RAISE EXCEPTION '735: anchor not found in %: %', p_fn, left(o, 80); END IF;
    EXECUTE replace(v, o, n);
END $f$;

-- ============================================================ A. chassis numbers
CREATE OR REPLACE FUNCTION fngenericcar_cleanvin(p_vin text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    -- upper case, no spaces, and without a pasted "VIN" / "Chassis no." label in front
    SELECT regexp_replace(upper(regexp_replace(COALESCE(p_vin, ''), '\s', '', 'g')),
                          '^(VIN|CHASSIS)(NUMBER|NO)?[^A-Z0-9]*(?=[A-Z0-9-]{8,}$)', '');
$f$;
CREATE OR REPLACE FUNCTION fngenericcar_vinkey(p_vin text) RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT regexp_replace(fngenericcar_cleanvin(p_vin), '[^A-Z0-9]', '', 'g');
$f$;

CREATE OR REPLACE FUNCTION public.fngenericcar_checkvin(p_farmid text, p_vin text, p_idtype text)
 RETURNS text LANGUAGE plpgsql STABLE AS $function$
DECLARE v text := fngenericcar_cleanvin(p_vin); v_known text;
BEGIN
    IF length(fngenericcar_vinkey(v)) < 5 THEN RAISE EXCEPTION 'CarVin: A chassis / VIN number needs at least 5 characters.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(p_idtype, 'VIN') = 'VIN' AND COALESCE((SELECT vinstrict FROM genericcarsettings WHERE farmid = p_farmid), false)
       AND v !~ '^[A-HJ-NPR-Z0-9]{17}$' THEN
        RAISE EXCEPTION 'CarVin: % is not a 17-character VIN (letters I, O and Q are never used). Choose "Chassis" for an older or imported vehicle.', v
            USING ERRCODE = 'P0001';
    END IF;
    -- 735: the same number written another way is the same car: every caller then finds the record it already has
    SELECT upper(g.vin) INTO v_known
    FROM genericcarvehicles g LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
    WHERE g.farmid = p_farmid AND NOT g.isdeleted AND fngenericcar_vinkey(g.vin) = fngenericcar_vinkey(v)
    ORDER BY (u.ownership = 'Owned') DESC NULLS LAST, (upper(g.vin) = v) DESC, g.genericcarvehicleid DESC LIMIT 1;
    RETURN COALESCE(v_known, v);
END $function$;

SELECT pg_temp.patch735('spgenericcar_acquire',
    $o$upper(regexp_replace(COALESCE(y->>'vin', ''), '\s', '', 'g')) = v_vin) > 1$o$,
    $n$fngenericcar_vinkey(y->>'vin') = fngenericcar_vinkey(v_vin)) > 1$n$, 'fngenericcar_vinkey');
-- editing a car may correct how its own number is written
SELECT pg_temp.patch735('spgenericcar_vehicle_save',
    $o$    IF NULLIF(btrim(COALESCE(d->>'make', '')), '') IS NULL OR$o$,
    $n$    IF p_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM genericcarvehicles g WHERE g.farmid = p_farmid AND NOT g.isdeleted   -- 735
                    AND g.genericcarvehicleid <> p_id AND fngenericcar_vinkey(g.vin) = fngenericcar_vinkey(v_vin)) THEN
        v_vin := fngenericcar_cleanvin(d->>'vin');
    END IF;
    IF NULLIF(btrim(COALESCE(d->>'make', '')), '') IS NULL OR$n$, 'fngenericcar_vinkey');

-- ============================================================ B. a car's cost is stock until it is sold
CREATE OR REPLACE FUNCTION fngenericcar_modelpolicy_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    IF (SELECT recognitionpolicy FROM genericproducts WHERE genericproductid = NEW.genericproductid) IS NULL THEN
        PERFORM spgenericproduct_setrecognition(NEW.farmid::text, NEW.genericproductid, 'DEFERRED', NEW.createdby,
                    'Vehicle model: a car''s cost stays in stock until the car is sold');
    END IF;
    RETURN NULL;
END $f$;
DROP TRIGGER IF EXISTS trg_genericcar_modelpolicy ON genericcarmodels;
CREATE TRIGGER trg_genericcar_modelpolicy AFTER INSERT ON genericcarmodels FOR EACH ROW EXECUTE FUNCTION fngenericcar_modelpolicy_trg();

DO $m$
DECLARE r record; v_date date;
BEGIN
    PERFORM spgenericproduct_setrecognition(m.farmid::text, m.genericproductid, 'DEFERRED', 'migration-735',
                'Vehicle model: a car''s cost stays in stock until the car is sold')
    FROM genericcarmodels m JOIN genericproducts p ON p.genericproductid = m.genericproductid AND p.farmid = m.farmid
    WHERE p.recognitionpolicy IS NULL;

    FOR r IN SELECT DISTINCT l.farmid::text AS farmid, l.purchaseid,
                    array_agg(l.genericcostlayerid) OVER (PARTITION BY l.farmid, l.purchaseid) AS layers
             FROM genericcostlayers l JOIN genericcarmodels m ON m.genericproductid = l.genericproductid
             JOIN genericproducts p ON p.genericproductid = l.genericproductid AND p.recognitionpolicy = 'DEFERRED'
             WHERE l.sourcetype = 'PurchaseIn' AND l.purchaseid IS NOT NULL AND l.genericunitid IS NOT NULL AND l.remainingquantity > 0
               AND COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy) = 'EXPENSE_AT_PURCHASE' AND l.deferredremainingcost <= 0.004
               -- only what was expensed by default, never a choice made on the purchase line
               AND NOT EXISTS (SELECT 1 FROM genericpurchaseitems i WHERE i.genericpurchaseid = l.purchaseid
                               AND i.genericproductid = l.genericproductid AND i.recognitionpolicy IS NOT NULL)
    LOOP
        BEGIN
            v_date := fncompany_businessdate(r.farmid);
            PERFORM spgenericcost_recognitionadjust(r.farmid, r.purchaseid, r.layers, 'DEFERRED', 'REMAINING', v_date,
                'Cars still in stock are stock, not an expense', 'migration-735-' || r.purchaseid, NULL, false, 'migration-735');
        EXCEPTION WHEN raise_exception THEN
            RAISE NOTICE '735: purchase % was left as it is: %', r.purchaseid, SQLERRM;
        END;
    END LOOP;
END $m$;

-- ============================================================ C. Tax Management off = no tax
-- The tax engine reads genericcompanytaxsettings.taxenabled only. It now follows the module switch: off turns it
-- off (and remembers how it was), on puts it back.
CREATE OR REPLACE FUNCTION fngeneric_taxmodule_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    IF TG_OP = 'UPDATE' AND COALESCE(NEW.enabletax, false) = COALESCE(OLD.enabletax, false) THEN RETURN NULL; END IF;
    IF COALESCE(NEW.enabletax, false) THEN
        UPDATE genericcompanytaxsettings SET taxenabled = taxbeforemoduleoff, taxbeforemoduleoff = NULL
        WHERE lower(farmid) = lower(NEW.farmid::text) AND taxbeforemoduleoff IS NOT NULL;
    ELSE
        UPDATE genericcompanytaxsettings SET taxenabled = false      -- the settings trigger remembers it
        WHERE lower(farmid) = lower(NEW.farmid::text) AND taxenabled;
    END IF;
    RETURN NULL;
END $f$;
CREATE OR REPLACE FUNCTION fngeneric_taxsettings_trg() RETURNS trigger LANGUAGE plpgsql AS $f$
BEGIN
    IF EXISTS (SELECT 1 FROM genericmodulesettings m WHERE lower(m.farmid::text) = lower(NEW.farmid) AND NOT COALESCE(m.enabletax, false)) THEN
        IF NEW.taxenabled THEN NEW.taxbeforemoduleoff := true;
        ELSIF TG_OP = 'UPDATE' AND OLD.taxenabled THEN NEW.taxbeforemoduleoff := true;
        END IF;
        NEW.taxenabled := false;
    ELSIF NEW.taxenabled THEN NEW.taxbeforemoduleoff := NULL;
    END IF;
    RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_generic_taxsettings ON genericcompanytaxsettings;
CREATE TRIGGER trg_generic_taxsettings BEFORE INSERT OR UPDATE ON genericcompanytaxsettings FOR EACH ROW EXECUTE FUNCTION fngeneric_taxsettings_trg();
DROP TRIGGER IF EXISTS trg_generic_taxmodule ON genericmodulesettings;
CREATE TRIGGER trg_generic_taxmodule AFTER INSERT OR UPDATE ON genericmodulesettings FOR EACH ROW EXECUTE FUNCTION fngeneric_taxmodule_trg();
UPDATE genericcompanytaxsettings s SET taxenabled = false
WHERE s.taxenabled AND EXISTS (SELECT 1 FROM genericmodulesettings m WHERE lower(m.farmid::text) = lower(s.farmid) AND NOT COALESCE(m.enabletax, false));

-- ============================================================ D. the sale
-- one answer for the whole sale: what the counter sent, else the company's pricing method
CREATE OR REPLACE FUNCTION fngenericcar_saleinclusive(p_farmid text, d jsonb) RETURNS boolean LANGUAGE sql STABLE AS $f$
    SELECT CASE WHEN NULLIF(d->>'taxInclusive', '') IS NOT NULL
                  OR EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(d->'vehicles', '[]'::jsonb)) x WHERE NULLIF(x->>'taxInclusive', '') IS NOT NULL)
                THEN fngenericcar_saletaxinclusive(d)
                ELSE COALESCE((SELECT s.defaultpricingmethod = 'TaxInclusive' FROM genericcompanytaxsettings s
                               WHERE lower(s.farmid) = lower(p_farmid) AND s.taxenabled), false) END;
$f$;

SELECT pg_temp.patch735('spgenericcar_sell', $o$p_taxinclusive => fngenericcar_saletaxinclusive(d));$o$,
    $n$p_taxinclusive => fngenericcar_saleinclusive(p_farmid, d));$n$, 'p_taxinclusive => fngenericcar_saleinclusive');
SELECT pg_temp.patch735('spgenericcar_sell', $o$'taxinclusive', NULLIF(x->>'taxInclusive', '')::boolean,$o$,
    $n$'taxinclusive', COALESCE(NULLIF(x->>'taxInclusive', '')::boolean, fngenericcar_saleinclusive(p_farmid, d)),$n$,
    $d$COALESCE(NULLIF(x->>'taxInclusive', '')::boolean$d$);
SELECT pg_temp.patch735('spgenericcar_sell', $o$'unitfactor', 1, 'taxrate', NULLIF(x->>'taxRate', '')::numeric);$o$,
    $n$'unitfactor', 1, 'taxrate', NULLIF(x->>'taxRate', '')::numeric, 'taxmode', NULLIF(x->>'taxMode', ''),
                'taxinclusive', fngenericcar_saleinclusive(p_farmid, d));$n$, $d$'taxmode', NULLIF(x->>'taxMode', ''),
                'taxinclusive', fngenericcar_saleinclusive$d$);
SELECT pg_temp.patch735('spgenericcar_sell', $o$    v_total := (SELECT totalamount FROM genericsales WHERE genericsaleid = v_sale);
$o$, $n$    v_total := (SELECT totalamount FROM genericsales WHERE genericsaleid = v_sale);
    -- 735: what is saved is what the screen showed
    IF NULLIF(d->>'expectedTotal', '') IS NOT NULL AND abs(v_total - (d->>'expectedTotal')::numeric) > 0.05 THEN
        RAISE EXCEPTION 'CarSell: The sale comes to %, but the screen showed %. Nothing was saved. Check the tax rate and try again.',
            v_total, (d->>'expectedTotal')::numeric USING ERRCODE = 'P0001';
    END IF;
$n$, 'expectedTotal');
SELECT pg_temp.patch735('spgenericcar_sell', $o$    SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = v_sale;
$o$, $n$    SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = v_sale;
    -- 735: the instalments are exactly what is left to pay
    IF NOT v_quote AND d->>'paymentPlan' = 'Instalment' AND jsonb_typeof(d->'instalments') = 'array' AND jsonb_array_length(d->'instalments') > 0
       AND abs(v_bal - (SELECT sum(round((i->>'amount')::numeric, 2)) FROM jsonb_array_elements(d->'instalments') i)) > 0.05 THEN
        RAISE EXCEPTION 'CarInstalments: The instalments add up to %, but % is left to pay.',
            (SELECT sum(round((i->>'amount')::numeric, 2)) FROM jsonb_array_elements(d->'instalments') i), v_bal USING ERRCODE = 'P0001';
    END IF;
$n$, 'CarInstalments');
SELECT pg_temp.patch735('spgenericcar_sell', $o$pricebelowfloorby, quoteexpiry, createdby)$o$, $n$pricebelowfloorby, quoteexpiry, quotenumber, paidatsale, createdby)$n$, 'quotenumber, paidatsale');
SELECT pg_temp.patch735('spgenericcar_sell', $o$v_date + 14) END, p_by)$o$,
    $n$v_date + 14) END, CASE WHEN v_quote THEN v_receipt END, CASE WHEN NOT v_quote THEN v_paid END, p_by)$n$, 'CASE WHEN v_quote THEN v_receipt END');

-- spreads what is left to pay over the instalments already agreed (a quotation confirmed with another amount paid)
CREATE OR REPLACE FUNCTION fngenericcar_fitinstalments(p_farmid text, p_saleid integer) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_bal numeric; v_sum numeric; v_last integer;
BEGIN
    SELECT balance INTO v_bal FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid;
    SELECT sum(i.amount), max(i.genericcarinstalmentid) INTO v_sum, v_last
    FROM genericcarinstalments i JOIN genericcarsales cs ON cs.genericcarsaleid = i.genericcarsaleid WHERE cs.genericsaleid = p_saleid AND cs.farmid = p_farmid;
    IF COALESCE(v_sum, 0) <= 0 OR abs(v_sum - v_bal) <= 0.004 THEN RETURN; END IF;
    IF v_bal <= 0.004 THEN
        DELETE FROM genericcarinstalments i USING genericcarsales cs WHERE cs.genericcarsaleid = i.genericcarsaleid AND cs.genericsaleid = p_saleid AND cs.farmid = p_farmid;
        RETURN;
    END IF;
    UPDATE genericcarinstalments i SET amount = round(i.amount * v_bal / v_sum, 2) FROM genericcarsales cs
    WHERE cs.genericcarsaleid = i.genericcarsaleid AND cs.genericsaleid = p_saleid AND cs.farmid = p_farmid;
    UPDATE genericcarinstalments SET amount = amount + v_bal - (SELECT sum(i.amount) FROM genericcarinstalments i JOIN genericcarsales cs ON cs.genericcarsaleid = i.genericcarsaleid
                                                                WHERE cs.genericsaleid = p_saleid AND cs.farmid = p_farmid)
    WHERE genericcarinstalmentid = v_last;
END $f$;

-- ============================================================ H. numbers
CREATE OR REPLACE FUNCTION public.fngenericcar_nextnumber(p_farmid text, p_prefix text, p_table text)
 RETURNS text LANGUAGE plpgsql AS $function$
DECLARE n int;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericcar-no:' || p_prefix || p_farmid));
    IF p_table = 'reservation' THEN
        SELECT COALESCE(max(substring(reservationnumber FROM '([0-9]+)$')::int), 0) + 1 INTO n FROM genericcarreservations WHERE farmid = p_farmid;
    ELSE
        -- 735: a quotation that became a sale keeps its number, so it is counted too
        SELECT COALESCE(max(substring(x.no FROM '^' || p_prefix || '([0-9]+)$')::int), 0) + 1 INTO n
        FROM (SELECT receiptnumber::text AS no FROM genericsales WHERE farmid = p_farmid AND receiptnumber LIKE p_prefix || '%'
              UNION ALL SELECT quotenumber FROM genericcarsales WHERE farmid = p_farmid AND quotenumber LIKE p_prefix || '%') x;
    END IF;
    RETURN p_prefix || lpad(n::text, 4, '0');
END $function$;

UPDATE genericcarsales cs SET quotenumber = regexp_replace(s.receiptnumber, '^VS-', 'VQ-')
FROM genericsales s WHERE s.genericsaleid = cs.genericsaleid AND cs.quoteexpiry IS NOT NULL AND cs.quotenumber IS NULL AND s.receiptnumber ~ '^V[QS]-[0-9]+$';

SELECT pg_temp.patch735('spgenericcar_quote_confirm', $o$receiptnumber = regexp_replace(receiptnumber, '^VQ-', 'VS-')$o$,
    $n$receiptnumber = CASE WHEN receiptnumber LIKE 'VQ-%' THEN fngenericcar_nextnumber(p_farmid, 'VS-', 'sale') ELSE receiptnumber END$n$, $d$fngenericcar_nextnumber(p_farmid, 'VS-'$d$);
SELECT pg_temp.patch735('spgenericcar_quote_confirm', $o$    UPDATE genericcarsales SET status = 'Active', reservationid$o$,
    $n$    PERFORM fngenericcar_fitinstalments(p_farmid, p_saleid);   -- 735
    UPDATE genericcarsales SET status = 'Active', paidatsale = v_paid, reservationid$n$, 'fngenericcar_fitinstalments');

-- ============================================================ E. the car page
-- what the buyer pays for one car, tax included
CREATE OR REPLACE FUNCTION fngenericcar_salegross(p_carsaleid integer) RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT cs.saletotal + CASE WHEN s.totalamount > s.subtotalamount - COALESCE(s.discountamount, 0) + 0.004 THEN COALESCE(i.taxamount, 0) ELSE 0 END
    FROM genericcarsales cs LEFT JOIN genericsales s ON s.genericsaleid = cs.genericsaleid
    LEFT JOIN genericsaleitems i ON i.genericsaleitemid = cs.genericsaleitemid
    WHERE cs.genericcarsaleid = p_carsaleid;
$f$;
CREATE OR REPLACE FUNCTION fngenericcar_saletax(p_carsaleid integer) RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE((SELECT i.taxamount FROM genericcarsales cs JOIN genericsaleitems i ON i.genericsaleitemid = cs.genericsaleitemid WHERE cs.genericcarsaleid = p_carsaleid), 0);
$f$;
-- money taken when the sale was made (deposits included, trade-in not): it is not an instalment payment
CREATE OR REPLACE FUNCTION fngenericcar_upfrontpaid(p_carsaleid integer) RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT round(LEAST(COALESCE(s.amountpaid, 0), CASE WHEN p.planned > 0 THEN GREATEST(COALESCE(s.totalamount, cs.saletotal) - p.planned - p.tradein, 0)
                      WHEN cs.paidatsale IS NOT NULL THEN cs.paidatsale + p.applied
                      ELSE COALESCE(cs.deposit, 0) END), 2)
    FROM genericcarsales cs LEFT JOIN genericsales s ON s.genericsaleid = cs.genericsaleid
    CROSS JOIN LATERAL (SELECT COALESCE((SELECT sum(i.amount) FROM genericcarinstalments i WHERE i.genericcarsaleid = cs.genericcarsaleid), 0) AS planned,
                               COALESCE((SELECT sum(x.tradeinvalue) FROM genericcarsales x WHERE x.genericsaleid = cs.genericsaleid AND x.status = 'Active'), 0) AS tradein,
                               COALESCE((SELECT sum(x.depositapplied) FROM genericcarsales x WHERE x.genericsaleid = cs.genericsaleid AND x.status = 'Active'), 0) AS applied) p
    WHERE cs.genericcarsaleid = p_carsaleid;
$f$;

SELECT pg_temp.patch735('fngenericcar_vehiclejson', $o$'saleTotal', cs.saletotal,$o$,
    $n$'saleTotal', fngenericcar_salegross(cs.genericcarsaleid),
        'taxAmount', fngenericcar_saletax(cs.genericcarsaleid), 'upfrontPaid', fngenericcar_upfrontpaid(cs.genericcarsaleid), 'quoteNumber', cs.quotenumber,
        'wholeSaleTotal', s.totalamount,
        'carsOnSale', (SELECT count(*) FROM genericcarsales x WHERE x.genericsaleid = cs.genericsaleid AND x.status = 'Active'),$n$, 'fngenericcar_salegross');
SELECT pg_temp.patch735('fngenericcar_vehiclejson', $o$              cs.saletotal - v_cost -$o$,
    $n$              fngenericcar_salegross(cs.genericcarsaleid) - fngenericcar_saletax(cs.genericcarsaleid) - v_cost -$n$, 'fngenericcar_salegross(cs.genericcarsaleid) - fngenericcar_saletax');
SELECT pg_temp.patch735('fngenericcar_vehiclejson', $o$'icumsRef', g.icumsref,$o$, $n$'icumsRef', g.icumsref, 'clearingAgent', g.clearingagent,$n$, 'clearingAgent');
SELECT pg_temp.patch735('spgenericcar_quotes', $o$'price', cs.saletotal,$o$, $n$'price', fngenericcar_salegross(cs.genericcarsaleid),$n$, 'fngenericcar_salegross');
SELECT pg_temp.patch735('spgenericcar_overview', $o$'price', cs.saletotal,$o$, $n$'price', fngenericcar_salegross(cs.genericcarsaleid),$n$, 'fngenericcar_salegross');
-- "fully paid" is the sale's own balance, tax included
SELECT pg_temp.patch735('spgenericcar_sale_update',
    $o$COALESCE((SELECT s.amountpaid FROM genericsales s WHERE s.genericsaleid = cs.genericsaleid), 0) >= cs.saletotal$o$,
    $n$COALESCE((SELECT s.balance FROM genericsales s WHERE s.genericsaleid = cs.genericsaleid), 1) <= 0.004$n$, 'SELECT s.balance');
SELECT pg_temp.patch735('spgenericcar_sale_refresh', $o$COALESCE(s.amountpaid, 0) >= cs.saletotal$o$, $n$COALESCE(s.balance, 1) <= 0.004$n$, 's.balance');

-- "added after the sale": the cost went straight to a sale that still stands
SELECT pg_temp.patch735('spgenericcar_vehicle_get', $o$AND po.lineid = cl.lineid AND po.recognized > 0))$o$,
    $n$AND po.lineid = cl.lineid AND po.kind = 'Disposed'
                                         AND NOT EXISTS (SELECT 1 FROM genericinventorycostpostings pr WHERE pr.parentpostingid = po.postingid AND pr.kind = 'Restored'))
                                  AND EXISTS (SELECT 1 FROM genericcarsales ax WHERE ax.genericcarvehicleid = p_id AND ax.status = 'Active'))$n$, $d$po.kind = 'Disposed'$d$);

-- ============================================================ F. stages
SELECT pg_temp.patch735('spgenericcar_vehicle_get', $o$'by', h.changedby, 'at', h.changedat)$o$,
    $n$'by', fngeneric_username(h.changedby), 'date', h.stagedate, 'at', h.changedat)$n$, 'fngeneric_username(h.changedby)');
SELECT pg_temp.patch735('spgenericcar_setstage', $o$    UPDATE genericcarvehicles SET
        status = p_stage,$o$, $n$    -- 735: a move needs a new stage, or something new to record at this one
    IF p_stage = v.status AND COALESCE(NULLIF(btrim(d->>'location'), ''), v.location) IS NOT DISTINCT FROM v.location
       AND NULLIF(concat(d->>'clearingAgent', d->>'icumsRef', d->>'blNumber', d->>'vesselName', d->>'containerNo', d->>'eta'), '') IS NULL THEN
        RAISE EXCEPTION 'CarStage: % is already at this stage. Choose another stage.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericcarvehicles SET
        clearingagent = COALESCE(NULLIF(btrim(d->>'clearingAgent'), ''), clearingagent),
        icumsref = COALESCE(NULLIF(btrim(d->>'icumsRef'), ''), icumsref),
        blnumber = COALESCE(NULLIF(btrim(d->>'blNumber'), ''), blnumber),
        vesselname = COALESCE(NULLIF(btrim(d->>'vesselName'), ''), vesselname),
        containerno = COALESCE(NULLIF(upper(btrim(d->>'containerNo')), ''), containerno),
        eta = COALESCE(NULLIF(d->>'eta', '')::date, eta),
        status = p_stage,$n$, 'already at this stage');
SELECT pg_temp.patch735('spgenericcar_setstage', $o$    IF NULLIF(d->>'note', '') IS NOT NULL THEN
        UPDATE genericcarstagehistory SET note = d->>'note'$o$, $n$    IF p_stage = v.status THEN      -- same stage, new place or papers: its own line in the history
        INSERT INTO genericcarstagehistory (farmid, genericcarvehicleid, fromstage, tostage, location, changedby)
        SELECT p_farmid, p_id, p_stage, p_stage, location, p_by FROM genericcarvehicles WHERE genericcarvehicleid = p_id;
    END IF;
    UPDATE genericcarstagehistory SET stagedate = v_date
    WHERE stagehistoryid = (SELECT max(stagehistoryid) FROM genericcarstagehistory WHERE genericcarvehicleid = p_id);
    IF NULLIF(d->>'note', '') IS NOT NULL THEN
        UPDATE genericcarstagehistory SET note = d->>'note'$n$, 'stagedate = v_date');

SELECT pg_temp.patch735('spgenericcar_receive', $o$        n := n + 1;
$o$, $n$        UPDATE genericcarstagehistory SET stagedate = v_date      -- 735
        WHERE stagehistoryid = (SELECT max(stagehistoryid) FROM genericcarstagehistory WHERE genericcarvehicleid = v_id);
        n := n + 1;
$n$, 'stagedate = v_date');

-- ============================================================ G. delete
CREATE OR REPLACE FUNCTION public.spgenericcar_vehicle_delete(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $function$
DECLARE v genericcarvehicles;
BEGIN
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = p_id AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Vehicle % was not found.', p_id USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericcarsales cs WHERE cs.farmid = p_farmid AND cs.genericcarvehicleid = p_id AND cs.status = 'Active') THEN
        RAISE EXCEPTION 'CarDelete: % has a sale. Reverse the sale first.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    -- 735: a car that was ever bought, held, quoted or sold is part of the books; it stays on record at its last stage
    IF v.genericinventoryunitid IS NOT NULL
       OR EXISTS (SELECT 1 FROM genericpurchases pu WHERE pu.genericpurchaseid = v.genericpurchaseid AND NOT COALESCE(pu.isdeleted, false))
       OR EXISTS (SELECT 1 FROM genericcarsales WHERE genericcarvehicleid = p_id)
       OR EXISTS (SELECT 1 FROM genericcarreservations WHERE genericcarvehicleid = p_id)
       OR EXISTS (SELECT 1 FROM genericcarconsignments WHERE genericcarvehicleid = p_id) THEN
        RAISE EXCEPTION 'CarDelete: % (%) has purchase, stock or sale history, so it cannot be deleted. It stays on record. If it was recorded by mistake, reverse its purchase; it then leaves stock.',
            v.stocknumber, v.vin USING ERRCODE = 'P0001';
    END IF;
    IF fngenericcar_landedcost(p_farmid, p_id) > 0 THEN
        RAISE EXCEPTION 'CarDelete: % still has costs. Reverse them first, or mark the car Withdrawn.', v.stocknumber USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericcarvehicles SET isdeleted = TRUE, updatedby = p_by, updatedat = now() AT TIME ZONE 'utc' WHERE genericcarvehicleid = p_id;
END $function$;

-- ============================================================ I. release
CREATE OR REPLACE FUNCTION fngenericcar_releasewarnings(p_farmid text, p_vehicleid integer) RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(w), '[]'::jsonb) FROM (
        SELECT 'DVLA steps not done: ' || string_agg(d.step, ', ' ORDER BY d.stepno) AS w
        FROM genericcardvlasteps d WHERE d.farmid = p_farmid AND d.genericcarvehicleid = p_vehicleid AND NOT d.isdone HAVING count(*) > 0
        UNION ALL
        SELECT 'Not uploaded yet: ' || string_agg(t.doc, ', ' ORDER BY t.n)
        FROM genericcarvehicles g CROSS JOIN LATERAL (VALUES (1, 'Sale agreement (signed)', true), (2, 'Vehicle Registration Certificate (VRC)', true), (3, 'Insurance', true),
                                                             (4, 'Customs entry / ICUMS', g.acquisition = 'Import')) t(n, doc, needed)
        WHERE g.genericcarvehicleid = p_vehicleid AND g.farmid = p_farmid AND t.needed
          AND NOT fngenericcar_missingdocs(p_farmid, p_vehicleid) ? t.doc      -- a required one already blocks the release
          AND NOT EXISTS (SELECT 1 FROM genericcardocuments d WHERE d.genericcarvehicleid = p_vehicleid AND NOT d.isdeleted AND d.doctype = t.doc)
        HAVING count(*) > 0) q;
$f$;
SELECT pg_temp.patch735('fngenericcar_releasecheck', $o$        'blocks', (SELECT$o$,
    $n$        'warnings', fngenericcar_releasewarnings(p_farmid, p_vehicleid),
        'blocks', (SELECT$n$, 'fngenericcar_releasewarnings');
