-- 750: Car dealership and balance sheet fixes from the tester's report on Sections 1 to 4.
--  A  Buying a car we already sold: refused while it is sold and not handed over; once it was handed over it needs
--     a clear "yes, we are buying it back" (buyBack). It used to be bought again without a word.
--  B  Reversing such a purchase puts the car back to what it was, sold to its buyer, instead of "Returned".
--  C  Days in stock of a car bought back count from the new purchase, not to the earlier sale (it showed -4 days).
--  D  Balance sheet: what is owed to customers for returned goods, and what suppliers hold for us, are counted
--     (both were on the credit pages only, so the sheet showed them as "Not explained").
--  E  Inventory value: cars at their asking price, under "Vehicles"; models with no car in stock are not counted.
-- No money and no record is changed. Idempotent. Patches live function bodies and stops if a body is not the expected one.

CREATE OR REPLACE FUNCTION pg_temp.patch750(p_fn text, p_old text, p_new text, p_done text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text; o text := replace(p_old, E'\r', ''); n text := replace(p_new, E'\r', '');
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '750: % not found', p_fn; END IF;
    IF position(p_done IN v) > 0 THEN RETURN; END IF;
    IF position(o IN v) = 0 THEN RAISE EXCEPTION '750: anchor not found in %: %', p_fn, left(o, 80); END IF;
    EXECUTE replace(v, o, n);
END $f$;

-- ============================================================ A. a car we already sold
CREATE OR REPLACE FUNCTION fngenericcar_buybackcheck(p_farmid text, p_vehicleid integer, p_confirmed boolean) RETURNS void LANGUAGE plpgsql STABLE AS $f$
DECLARE v genericcarvehicles; v_who text; v_day date;
BEGIN
    SELECT * INTO v FROM genericcarvehicles WHERE genericcarvehicleid = p_vehicleid AND farmid = p_farmid;
    IF v.status NOT IN ('SoldPendingDvla', 'Delivered') THEN RETURN; END IF;
    SELECT cs.buyername, cs.saledate INTO v_who, v_day FROM genericcarsales cs
    WHERE cs.genericcarvehicleid = p_vehicleid AND cs.status = 'Active' ORDER BY cs.genericcarsaleid DESC LIMIT 1;
    IF v.status = 'SoldPendingDvla' THEN
        RAISE EXCEPTION 'CarSoldBefore: % (%) is sold to % (%) and has not been handed over yet, so it cannot be bought again. If the buyer gave it back, use "Buyer returns the car" on its page.',
            v.stocknumber, v.vin, COALESCE(v_who, 'a customer'), COALESCE(to_char(v_day, 'DD Mon YYYY'), 'no date') USING ERRCODE = 'P0001';
    ELSIF NOT COALESCE(p_confirmed, false) THEN
        RAISE EXCEPTION 'CarSoldBefore: You sold % (%) to % on %. Confirm that you are buying it back.',
            v.stocknumber, v.vin, COALESCE(v_who, 'a customer'), COALESCE(to_char(v_day, 'DD Mon YYYY'), 'an earlier date') USING ERRCODE = 'P0001';
    END IF;
END $f$;

SELECT pg_temp.patch750('spgenericcar_acquire',
$o$            v_id := v_ex.genericcarvehicleid;     -- bought back: the same record continues (the link updates it)$o$,
$n$            -- 750: a trade-in, and buying a consigned car from its owner, already say where the car comes from
            PERFORM fngenericcar_buybackcheck(p_farmid, v_ex.genericcarvehicleid,
                COALESCE((d->>'buyBack')::boolean, false) OR v_acq = 'TradeIn' OR COALESCE((d->>'fromConsignment')::boolean, false));
            v_id := v_ex.genericcarvehicleid;     -- bought back: the same record continues (the link updates it)$n$,
'fngenericcar_buybackcheck');

-- the ordinary purchase page ends here too
SELECT pg_temp.patch750('fngenericcar_linkunit',
$o$        IF m.movementtype = 'PurchaseIn' AND c.genericpurchaseid IS DISTINCT FROM m.referenceid THEN
$o$,
$n$        IF m.movementtype = 'PurchaseIn' AND c.genericpurchaseid IS DISTINCT FROM m.referenceid THEN
            PERFORM fngenericcar_buybackcheck(m.farmid, c.genericcarvehicleid, true);   -- 750: sold and still to be handed over
$n$,
'fngenericcar_buybackcheck');

-- ============================================================ B. the purchase of a bought-back car is reversed
SELECT pg_temp.patch750('fngenericcar_unit_trg',
$o$    IF NEW.ownership IS DISTINCT FROM OLD.ownership OR NEW.disposition IS DISTINCT FROM OLD.disposition THEN
$o$,
$n$    -- 750: the car was ours a second time and that purchase is undone: it is again the car sold to its earlier buyer
    IF NEW.ownership = 'NotOwned' AND OLD.ownership = 'Owned' AND NEW.disposition IN ('Reversed', 'ReturnedToSupplier')
       AND EXISTS (SELECT 1 FROM genericcarsales cs JOIN genericcarvehicles g ON g.genericcarvehicleid = cs.genericcarvehicleid
                   WHERE g.genericinventoryunitid = NEW.genericinventoryunitid AND NOT g.isdeleted AND cs.status = 'Active') THEN
        UPDATE genericcarvehicles g SET
            status = CASE WHEN (SELECT cs.releasedat IS NOT NULL OR cs.delivereddate IS NOT NULL FROM genericcarsales cs
                                WHERE cs.genericcarvehicleid = g.genericcarvehicleid AND cs.status = 'Active' ORDER BY cs.genericcarsaleid DESC LIMIT 1)
                          THEN 'Delivered' ELSE 'SoldPendingDvla' END,
            updatedat = (now() AT TIME ZONE 'utc')
        WHERE g.genericinventoryunitid = NEW.genericinventoryunitid AND NOT g.isdeleted;
        UPDATE genericcarvehicles g SET genericpurchaseid = x.genericpurchaseid, genericpurchaseitemid = x.genericpurchaseitemid,
               genericsupplierid = x.genericsupplierid, purchasedate = x.d, acquireddate = x.d, datereceived = x.d
        FROM (SELECT pu.genericpurchaseid, pu.genericsupplierid, pu.purchasedate::date AS d, i.genericpurchaseitemid
              FROM genericpurchaseitems i JOIN genericpurchases pu ON pu.genericpurchaseid = i.genericpurchaseid
              WHERE pu.farmid = NEW.farmid AND pu.status = 'Approved' AND i.genericproductid = NEW.genericproductid
                AND pu.genericpurchaseid < (SELECT max(g2.genericpurchaseid) FROM genericcarvehicles g2 WHERE g2.genericinventoryunitid = NEW.genericinventoryunitid)
                AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(i.trackingdraft, '[]'::jsonb)) t WHERE upper(btrim(t->>'identifier')) = upper(NEW.identifiervalue))
              ORDER BY pu.genericpurchaseid DESC LIMIT 1) x
        WHERE g.genericinventoryunitid = NEW.genericinventoryunitid AND NOT g.isdeleted;
        UPDATE genericinventoryunits SET disposition = 'Sold' WHERE genericinventoryunitid = NEW.genericinventoryunitid;
        RETURN NULL;
    END IF;
    IF NEW.ownership IS DISTINCT FROM OLD.ownership OR NEW.disposition IS DISTINCT FROM OLD.disposition THEN
$n$,
'-- 750: the car was ours a second time');

-- ============================================================ C. days in stock
SELECT pg_temp.patch750('fngenericcar_vehiclejson',
$o$WHERE cs.genericcarvehicleid = g.genericcarvehicleid AND cs.status = 'Active' LIMIT 1), public.fncompany_businessdate$o$,
$n$WHERE cs.genericcarvehicleid = g.genericcarvehicleid AND cs.status = 'Active' AND u.ownership IS DISTINCT FROM 'Owned'
                                   ORDER BY cs.genericcarsaleid DESC LIMIT 1), public.fncompany_businessdate$n$,
$d$AND u.ownership IS DISTINCT FROM 'Owned'$d$);

-- ============================================================ D. balance sheet: credits on both sides
SELECT pg_temp.patch750('spgenericreport_balancesheet',
$o$    SELECT coalesce(sum(cr."RemainingBalance"), 0) INTO v_cust_credit
    FROM genericcustomercredits cr WHERE cr."FarmId" = p_farmid AND cr."Status" = 'Active' AND cr."RemainingBalance" > 0;$o$,
$n$    -- 750: read from the Customer Credits page's own list, which also has the credits given for returned goods
    SELECT coalesce(sum(cr."RemainingBalance"), 0) INTO v_cust_credit
    FROM spgenericcustomercredit_list(p_farmid) cr WHERE cr."Status" = 'Active' AND cr."RemainingBalance" > 0;$n$,
'spgenericcustomercredit_list');
SELECT pg_temp.patch750('spgenericreport_balancesheet',
$o$    FROM spgenericsupplierbalances(p_farmid);
$o$,
$n$    FROM spgenericsupplierbalances(p_farmid);
    -- 750: what suppliers hold for us = our unused credit with them (advances, purchases reversed after they were paid)
    v_supp_adv := v_supp_adv + coalesce((SELECT sum(sc.available) FROM spgenericsuppliercredit_events(p_farmid, NULL) sc WHERE sc.available > 0), 0);
$n$,
'spgenericsuppliercredit_events');

-- ============================================================ E. inventory value of cars
CREATE OR REPLACE FUNCTION fngenericcar_retailvalues(p_farmid text) RETURNS TABLE (genericproductid integer, retailvalue numeric) LANGUAGE sql STABLE AS $f$
    -- the cars we own and hold, at their own asking price (else the price on the stock item)
    SELECT m.genericproductid, COALESCE(sum(COALESCE(NULLIF(g.askingprice, 0), p.sellingprice, 0)) FILTER (WHERE u.ownership = 'Owned'), 0)
    FROM genericcarmodels m
    JOIN genericproducts p ON p.genericproductid = m.genericproductid
    LEFT JOIN genericcarvehicles g ON g.genericproductid = m.genericproductid AND g.farmid = m.farmid AND NOT g.isdeleted
    LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = g.genericinventoryunitid
    WHERE m.farmid = p_farmid
    GROUP BY m.genericproductid;
$f$;

DO $rs$
DECLARE fn text; v text;
BEGIN
    FOREACH fn IN ARRAY ARRAY['spgenericreport_inventoryvalue_rs1', 'spgenericreport_inventoryvalue_rs2'] LOOP
        PERFORM pg_temp.patch750(fn, 'SUM(p.currentstock * p.sellingprice)', 'SUM(COALESCE(rv.retailvalue, p.currentstock * p.sellingprice))', 'rv.retailvalue');
        PERFORM pg_temp.patch750(fn, 'ON cv.genericproductid = p.genericproductid   -- 736',
            E'ON cv.genericproductid = p.genericproductid   -- 736\n    LEFT   JOIN fngenericcar_retailvalues(p_farmid) rv ON rv.genericproductid = p.genericproductid   -- 750', 'fngenericcar_retailvalues');
        PERFORM pg_temp.patch750(fn, 'COUNT(*)::integer', '(COUNT(*) FILTER (WHERE cv.genericproductid IS NULL OR p.currentstock <> 0))::integer', 'FILTER (WHERE cv.genericproductid IS NULL');
    END LOOP;
    fn := 'spgenericreport_inventoryvalue_rs1';
    PERFORM pg_temp.patch750(fn, $o$COALESCE(c.name, '(uncategorised)')::text$o$,
        $n$COALESCE(c.name, CASE WHEN cv.genericproductid IS NOT NULL THEN 'Vehicles' ELSE '(uncategorised)' END)::text$n$, $d$'Vehicles'$d$);
    PERFORM pg_temp.patch750(fn, 'GROUP  BY c.genericproductcategoryid, c.name',
        $n$GROUP  BY c.genericproductcategoryid, COALESCE(c.name, CASE WHEN cv.genericproductid IS NOT NULL THEN 'Vehicles' ELSE '(uncategorised)' END)$n$,
        'GROUP  BY c.genericproductcategoryid, COALESCE(');
END $rs$;

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT EXECUTE ON FUNCTION fngenericcar_buybackcheck(text, integer, boolean), fngenericcar_retailvalues(text) TO poultryapp;
    END IF;
END $grants$;
