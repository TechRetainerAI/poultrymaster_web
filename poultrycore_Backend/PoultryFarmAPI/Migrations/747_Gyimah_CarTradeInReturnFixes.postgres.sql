-- 747: Car dealership fixes from the tester's report on Sections 9 and 10 (trade-in, buyer returns the car).
--  A  Buying a car keeps the seller's details and papers typed on the form (name, phone, Ghana Card, address, VRC,
--     title...). They used to be dropped. A trade-in with nothing typed takes them from the buyer who gave the car.
--  B  Car page: why a car is unavailable, and the purchase it came in on (invoice number, trade-in sale)
--  C  Customer credits: credit left by returned items is listed (it was only on the customer's account balance)
--  D  Returning a sale whose price includes the tax credited the tax a second time (30,000 came back as 33,913.04), and a
--     refund of it was refused. No return posted so far had this.
-- No money is moved. Idempotent. Patches live function bodies and stops if a body is not the expected one.

-- replaces p_old with p_new in a live function, once; p_done = text that shows it was already patched
CREATE OR REPLACE FUNCTION pg_temp.patch747(p_fn text, p_old text, p_new text, p_done text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text; o text := replace(p_old, E'\r', ''); n text := replace(p_new, E'\r', '');
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '747: % not found', p_fn; END IF;
    IF position(p_done IN v) > 0 THEN RETURN; END IF;
    IF position(o IN v) = 0 THEN RAISE EXCEPTION '747: anchor not found in %: %', p_fn, left(o, 80); END IF;
    EXECUTE replace(v, o, n);
END $f$;

-- ============================================================ A. the seller and the papers
-- d = one vehicle of a purchase; its "owner" and "papers" objects are written on the car. A new seller replaces the
-- old one as a whole (a car bought back must not keep the phone number of the person before).
CREATE OR REPLACE FUNCTION fngenericcar_savesource(p_farmid text, p_vin text, d jsonb) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE o jsonb := COALESCE(d->'owner', '{}'::jsonb); p jsonb := COALESCE(d->'papers', '{}'::jsonb);
        v_new boolean := NULLIF(btrim(o->>'name'), '') IS NOT NULL;
BEGIN
    IF NOT v_new AND p = '{}'::jsonb THEN RETURN; END IF;
    UPDATE genericcarvehicles g SET
        ownername        = CASE WHEN v_new THEN left(btrim(o->>'name'), 150) ELSE g.ownername END,
        ownerphone       = CASE WHEN v_new THEN left(NULLIF(btrim(o->>'phone'), ''), 30) ELSE g.ownerphone END,
        ownerghanacard   = CASE WHEN v_new THEN left(NULLIF(upper(btrim(o->>'ghanaCard')), ''), 30) ELSE g.ownerghanacard END,
        owneraddress     = CASE WHEN v_new THEN NULLIF(btrim(o->>'address'), '') ELSE g.owneraddress END,
        hasvrc           = COALESCE((p->>'hasVrc')::boolean, g.hasvrc),
        hastitle         = COALESCE((p->>'hasTitle')::boolean, g.hastitle),
        hascustomspapers = COALESCE((p->>'hasCustomsPapers')::boolean, g.hascustomspapers),
        customsverified  = COALESCE((p->>'customsVerified')::boolean, g.customsverified),
        liencleared      = COALESCE((p->>'lienCleared')::boolean, g.liencleared),
        policecleared    = COALESCE((p->>'policeCleared')::boolean, g.policecleared),
        roadworthyexpiry = COALESCE(NULLIF(p->>'roadworthyExpiry', '')::date, g.roadworthyexpiry),
        insuranceexpiry  = COALESCE(NULLIF(p->>'insuranceExpiry', '')::date, g.insuranceexpiry)
    WHERE g.farmid = p_farmid AND NOT g.isdeleted AND upper(g.vin) = p_vin;
END $f$;

SELECT pg_temp.patch747('spgenericcar_acquire',
$o$        PERFORM spgenericpurchase_approve(v_purchase, p_farmid, p_by);
    END IF;
$o$,
$n$        PERFORM spgenericpurchase_approve(v_purchase, p_farmid, p_by);
    END IF;
    -- 747: who sold us the car, and its papers (a car bought back changes only once the purchase is approved)
    FOR x IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
        IF v_approve OR (x->>'existing') IS NULL THEN
            PERFORM fngenericcar_savesource(p_farmid, x->>'vin', x->'x');
        END IF;
    END LOOP;
$n$, 'fngenericcar_savesource');

-- the seller of a trade-in car: what was typed, completed from the buyer on the sale when it is the same person
CREATE OR REPLACE FUNCTION fngenericcar_tradeinowner(p_farmid text, p_saleid integer, p_owner jsonb) RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE o jsonb := COALESCE(p_owner, '{}'::jsonb); c record; b genericcarsales; v_name text := NULLIF(btrim(o->>'name'), '');
BEGIN
    SELECT cu.customername::text AS name, cu.phonenumber::text AS phone, cu.address::text AS address INTO c
    FROM genericsales s JOIN genericcustomers cu ON cu.genericcustomerid = s.genericcustomerid
    WHERE s.genericsaleid = p_saleid AND s.farmid = p_farmid;
    SELECT * INTO b FROM genericcarsales WHERE genericsaleid = p_saleid AND farmid = p_farmid AND status = 'Active' ORDER BY genericcarsaleid LIMIT 1;
    IF v_name IS NOT NULL AND lower(v_name) <> lower(btrim(COALESCE(c.name, ''))) AND lower(v_name) <> lower(btrim(COALESCE(b.buyername, ''))) THEN
        RETURN o;       -- the car is in somebody else's name: only what was typed
    END IF;
    RETURN jsonb_strip_nulls(jsonb_build_object('name', COALESCE(v_name, c.name),
        'phone', COALESCE(NULLIF(btrim(o->>'phone'), ''), b.buyerphone, c.phone),
        'ghanaCard', COALESCE(NULLIF(btrim(o->>'ghanaCard'), ''), b.buyerghanacard),
        'address', COALESCE(NULLIF(btrim(o->>'address'), ''), b.buyeraddress, c.address)));
END $f$;

SELECT pg_temp.patch747('spgenericcar_tradein',
$o$'condition', COALESCE(NULLIF(d#>>'{vehicle,condition}', ''), 'GhanaUsed')))$o$,
$n$'condition', COALESCE(NULLIF(d#>>'{vehicle,condition}', ''), 'GhanaUsed'),
                'owner', fngenericcar_tradeinowner(p_farmid, p_saleid, d#>'{vehicle,owner}')))$n$, 'fngenericcar_tradeinowner');

-- trade-in cars already taken in: fill the blank seller from the sale
UPDATE genericcarvehicles g SET ownername = left(q.o->>'name', 150), ownerphone = COALESCE(g.ownerphone, left(q.o->>'phone', 30)),
       ownerghanacard = COALESCE(g.ownerghanacard, left(upper(q.o->>'ghanaCard'), 30)), owneraddress = COALESCE(g.owneraddress, q.o->>'address')
FROM (SELECT DISTINCT ON (t.genericcarvehicleid) t.genericcarvehicleid AS id, t.farmid, t.genericpurchaseid AS pid,
             fngenericcar_tradeinowner(t.farmid::text, t.genericsaleid, NULL) AS o
      FROM genericcartradeins t WHERE t.status = 'Active' ORDER BY t.genericcarvehicleid, t.tradeinid DESC) q
WHERE g.genericcarvehicleid = q.id AND g.farmid = q.farmid AND g.genericpurchaseid = q.pid
  AND NULLIF(btrim(g.ownername), '') IS NULL AND q.o->>'name' IS NOT NULL;

-- ============================================================ B. car page
SELECT pg_temp.patch747('fngenericcar_vehiclejson',
$o$        'purchaseStatus', pu.status, 'supplierName', su.suppliername,$o$,
$n$        'purchaseStatus', pu.status, 'supplierName', su.suppliername, 'purchaseInvoice', pu.invoicenumber,
        'unavailableReason', CASE WHEN u.availability = 'Unavailable' THEN u.unavailablereason END,   -- 747$n$, 'unavailableReason');
SELECT pg_temp.patch747('fngenericcar_vehiclejson',
$o$'saleId', t.genericsaleid, 'value', t.value, 'status', t.status)$o$,
$n$'saleId', t.genericsaleid, 'value', t.value, 'status', t.status,
                            'purchaseId', t.genericpurchaseid,
                            'receiptNumber', (SELECT ts.receiptnumber FROM genericsales ts WHERE ts.genericsaleid = t.genericsaleid),
                            'soldVehicleId', (SELECT min(tc.genericcarvehicleid) FROM genericcarsales tc WHERE tc.genericsaleid = t.genericsaleid AND tc.tradeinvehicleid = t.genericcarvehicleid))$n$, 'soldVehicleId');

-- ============================================================ C. credit left by returned items
-- "Keep as their credit" lowers the customer's account balance; there is no credit record to list. What is left of it =
-- the credit on the account (what they owe on open items less the account balance) not already on a credit record,
-- never more than what the returns gave. Applying or refunding credit moves the account, so this follows by itself.
-- These rows have a negative id (minus the customer id): they are worked out, not stored.
CREATE OR REPLACE FUNCTION public.spgenericcustomercredit_list(p_farmid text)
 RETURNS TABLE("GenericCustomerCreditId" integer, "FarmId" text, "GenericCustomerId" integer, "CustomerName" text, "CreditType" character varying, "Amount" numeric, "RemainingBalance" numeric, "CreditDate" timestamp without time zone, "ReferenceType" character varying, "ReferenceId" integer, "Notes" text, "Status" character varying, "CreatedAt" timestamp without time zone)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    WITH ret AS (
        SELECT s.genericcustomerid AS custid, sum(r.creditamount) AS given, max(r.returndate) AS lastdate, max(r.createdat) AS lastat,
               (array_agg(r.genericsaleid ORDER BY r.salereturnid DESC))[1] AS lastsale,
               string_agg(fngenericsalereturn_reference(r.salereturnid) || COALESCE(' on sale ' || NULLIF(s.receiptnumber, ''), ''), ', ' ORDER BY r.salereturnid) AS refs
        FROM genericsalereturns r JOIN genericsales s ON s.genericsaleid = r.genericsaleid
        WHERE r.farmid = p_farmid AND s.farmid = p_farmid AND r.handling = 'Credit' AND s.genericcustomerid IS NOT NULL
        GROUP BY s.genericcustomerid
    ), owed AS (
        SELECT o.genericcustomerid AS custid, sum(o.balance) AS bal FROM fngenericopeninvoices(p_farmid) o
        WHERE EXISTS (SELECT 1 FROM ret) GROUP BY o.genericcustomerid
    ), listed AS (
        SELECT k."GenericCustomerId" AS custid, sum(k."RemainingBalance") AS remaining FROM genericcustomercredits k
        WHERE k."FarmId" = p_farmid AND k."Status" = 'Active' GROUP BY k."GenericCustomerId"
    ), fromreturns AS (
        SELECT ret.*, cu.customername::text AS custname,
               LEAST(ret.given, COALESCE(owed.bal, 0) - COALESCE(cu.currentbalance, 0) - COALESCE(listed.remaining, 0)) AS remaining
        FROM ret JOIN genericcustomers cu ON cu.genericcustomerid = ret.custid AND cu.farmid = p_farmid
        LEFT JOIN owed ON owed.custid = ret.custid LEFT JOIN listed ON listed.custid = ret.custid
    ), allrows AS (
        SELECT c."GenericCustomerCreditId" AS id, c."FarmId"::text AS farm, c."GenericCustomerId" AS custid,
            COALESCE(c."CustomerName", cust.customername)::text AS custname,
            c."CreditType"::varchar AS ctype, c."Amount"::numeric AS amount, c."RemainingBalance"::numeric AS remaining, c."CreditDate" AS cdate,
            c."ReferenceType"::varchar AS reftype, c."ReferenceId" AS refid, c."Notes"::text AS notes, c."Status"::varchar AS cstatus, c."CreatedAt" AS cat
        FROM genericcustomercredits c
        LEFT JOIN genericcustomers cust ON cust.genericcustomerid = c."GenericCustomerId"
        WHERE c."FarmId" = p_farmid
        UNION ALL
        SELECT -f.custid, p_farmid, f.custid, f.custname, 'Return'::varchar, f.given, f.remaining, f.lastdate,
            'SaleReturn'::varchar, f.lastsale, 'Items returned: ' || f.refs, 'Active'::varchar, f.lastat
        FROM fromreturns f WHERE f.remaining > 0.004
    )
    SELECT a.id, a.farm, a.custid, a.custname, a.ctype, a.amount, a.remaining, a.cdate, a.reftype, a.refid, a.notes, a.cstatus, a.cat
    FROM allrows a ORDER BY a.cdate DESC;
END;
$function$;

-- ============================================================ D. a return gives back what was charged, once
-- The sale's lines hold the price as typed. When that price includes the tax, the tax is inside the line amount: the
-- credit is the line amount, and the revenue taken back is that less the tax (as Profit & Loss counted the sale).
SELECT pg_temp.patch747('spgenericsale_return',
$o$            v_rev  := v_la - v_hd;
            v_cr   := v_rev + v_tax;$o$,
$n$            v_rev  := v_la - v_hd;
            -- 747: tax inside the price (the sale's total is its lines less the discount, with no tax on top)
            IF COALESCE(s.taxamount, 0) <> 0 AND abs(s.totalamount - (s.subtotalamount - COALESCE(s.discountamount, 0))) < 0.005 THEN
                v_rev := v_rev - v_tax;
            END IF;
            v_cr   := v_rev + v_tax;$n$, '747: tax inside the price');
-- the amount the return window shows per unit follows the same rule
SELECT pg_temp.patch747('fngenericsale_returnable',
$o$s.discountamount AS hdisc, s.taxamount AS htax,$o$,
$n$s.discountamount AS hdisc,
               CASE WHEN abs(s.totalamount - (s.subtotalamount - COALESCE(s.discountamount, 0))) < 0.005 THEN 0 ELSE s.taxamount END AS htax,   -- 747: tax inside the price$n$,
    '747: tax inside the price');

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT EXECUTE ON FUNCTION fngenericcar_savesource(text, text, jsonb), fngenericcar_tradeinowner(text, integer, jsonb),
                                  spgenericcustomercredit_list(text) TO poultryapp;
    END IF;
END $grants$;
