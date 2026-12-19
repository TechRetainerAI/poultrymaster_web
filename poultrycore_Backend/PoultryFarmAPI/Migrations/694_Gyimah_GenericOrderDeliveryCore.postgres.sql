-- =============================================================================
-- 694  Generic Customer Orders & order-based delivery — core flow (Phase A)
--
-- Builds on 642-654 (customer orders, reservations, delivery assignments) and
-- 693 (/generic-deliveries). What changes:
--
--   Sales from a delivery go through the NORMAL sale path. The goods left the
--   warehouse when the vehicle was loaded (TransferOut 'VehicleLoading'); at
--   reconcile the sold quantity is put back on the exact cost layers the load
--   took (TransferIn with restoresmovementid) and a normal sale is created and
--   approved (spgenericsale_insert + spgenericsale_approve). So every delivery
--   sale gets its items, tax, discounts, the project per line, FIFO/LIFO/HIFO
--   cost of goods, the customer ledger and the tax ledger — once. Net stock
--   is unchanged by the put-back + sale pair.
--
--   Orders
--     * one sale per delivered order (customer, agreed price, pro-rata line
--       discount, the order's tax rate, the line's project); only what was
--       actually delivered is sold. Returned / refused goods go back to the
--       warehouse and stay on the order as outstanding.
--     * the order goods are no longer ALSO counted as direct sales (the
--       double count in 652/693): the vehicle's stock is split into order
--       stock (assignment lines) and direct stock (the rest).
--     * deposits are real customer payments (spgenericcustomerpayment_record,
--       unallocated -> 'Advance' customer credit) linked to the order; they are
--       applied to the order's own sales only, never twice.
--     * reservations: reserved on confirm (honours ReserveInventoryOnConfirm),
--       released when assigned / cancelled, re-reserved for what comes back.
--     * order counters (assigned / loaded / fulfilled / reserved) and statuses
--       are DERIVED from assignments, sales and reservations (fngenericorder_refresh).
--     * partial assignment by order line; an assignment carries its order
--       line (two lines of the same product — e.g. two contracts — stay apart).
--     * per-customer outcomes (delivered / refused / damaged, recipient,
--       payments) can be recorded while the run is out or in Record Return.
--   Loading
--     * spgenericvehicleloading_createwithorders: header + direct lines +
--       order assignments + approve in ONE transaction.
--     * each load line can carry a project; the TransferOut draws that
--       project's stock (consumescopekind). Stock promised to other orders
--       (active reservations) cannot be loaded.
--   Driver return
--     * direct part only in the product lines (loaded - order stock); the
--       order part is read from the assignments.
--     * expected money includes the sales tax the sale will charge.
--     * delivery expenses paid from the float now leave the Cash account
--       (CashOut) so Cash Flow and the account balance are right.
--   Reverse: also undoes order deliveries (sales reversed, deposit credit
--   restored, assignments open again).
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------- columns ---
ALTER TABLE genericvehicleloadingitems
    ADD COLUMN IF NOT EXISTS genericprojectid INTEGER NULL,
    ADD COLUMN IF NOT EXISTS loadpurpose VARCHAR(10) NOT NULL DEFAULT 'Direct',
    ADD COLUMN IF NOT EXISTS genericdeliveryassignmentitemid INTEGER NULL,
    ADD COLUMN IF NOT EXISTS transferoutmovementid INTEGER NULL;

ALTER TABLE genericdeliveryassignmentitems
    ADD COLUMN IF NOT EXISTS genericcustomerorderitemid INTEGER NULL,
    ADD COLUMN IF NOT EXISTS unitfactor NUMERIC NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS refusedquantity NUMERIC NOT NULL DEFAULT 0;

ALTER TABLE genericdeliveryassignments
    ADD COLUMN IF NOT EXISTS cashpaid NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS momopaid NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS bankpaid NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS outcomerecordedby TEXT NULL,
    ADD COLUMN IF NOT EXISTS outcomerecordedat TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS postedat TIMESTAMPTZ NULL,
    ADD COLUMN IF NOT EXISTS genericdriverreturnid INTEGER NULL;

ALTER TABLE genericdriverreturnitems
    ADD COLUMN IF NOT EXISTS genericprojectid INTEGER NULL,
    ADD COLUMN IF NOT EXISTS orderdelivered NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS orderreturned NUMERIC NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS orderdamaged NUMERIC NOT NULL DEFAULT 0;

ALTER TABLE genericsales
    ADD COLUMN IF NOT EXISTS genericcustomerorderid INTEGER NULL,
    ADD COLUMN IF NOT EXISTS genericdeliveryassignmentid INTEGER NULL;
CREATE INDEX IF NOT EXISTS ix_genericsales_customerorder ON genericsales (genericcustomerorderid) WHERE genericcustomerorderid IS NOT NULL;

ALTER TABLE genericcustomerpayments ADD COLUMN IF NOT EXISTS genericcustomerorderid INTEGER NULL;
CREATE INDEX IF NOT EXISTS ix_genericcustomerpayments_order ON genericcustomerpayments (genericcustomerorderid) WHERE genericcustomerorderid IS NOT NULL;

ALTER TABLE genericcustomerorders ADD COLUMN IF NOT EXISTS taxinclusive BOOLEAN NOT NULL DEFAULT FALSE;

-- assignment lines made before 694 point at their order line by product
UPDATE genericdeliveryassignmentitems dai
SET    genericcustomerorderitemid = oi.genericcustomerorderitemid, unitfactor = COALESCE(NULLIF(oi.unitfactor, 0), 1)
FROM   genericdeliveryassignments da, genericcustomerorderitems oi
WHERE  dai.genericcustomerorderitemid IS NULL
  AND  da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
  AND  oi.genericcustomerorderid = da.genericcustomerorderid AND oi.genericproductid = dai.genericproductid;

-- load lines of runs already loaded: the TransferOut that took each line out
UPDATE genericvehicleloadingitems li
SET    transferoutmovementid = m.mid
FROM  (SELECT m.referenceid AS lid, m.genericproductid AS pid, MAX(m.genericstockmovementid) AS mid
       FROM genericstockmovements m
       WHERE m.referencetype = 'VehicleLoading' AND m.movementtype = 'TransferOut'
       GROUP BY 1, 2) m
WHERE  li.transferoutmovementid IS NULL AND m.lid = li.genericvehicleloadingid AND m.pid = li.genericproductid
  AND  (SELECT COUNT(*) FROM genericvehicleloadingitems x
        WHERE x.genericvehicleloadingid = li.genericvehicleloadingid AND x.genericproductid = li.genericproductid) = 1;

-- ================================================================ helpers ===

-- The stock scope a delivery line draws from / is sold from.
CREATE OR REPLACE FUNCTION fngenericdelivery_scope(p_farmid TEXT, p_projectid INT,
    OUT scopekind TEXT, OUT projectid INT, OUT fallback BOOLEAN)
RETURNS RECORD LANGUAGE plpgsql STABLE AS $$
BEGIN
    fallback := FALSE;
    IF NOT public.fngenericproject_enabled(p_farmid) THEN RETURN; END IF;
    IF p_projectid IS NULL THEN
        scopekind := 'General'; projectid := NULL; fallback := TRUE;
    ELSE
        scopekind := 'Project'; projectid := p_projectid;
    END IF;
END $$;

-- Puts delivery stock back into the warehouse ledger on the cost layers the
-- run took out: one movement per draw of that product and project, each with
-- restoresmovementid so the costing engine restores exactly those layers.
-- Anything not traceable (runs loaded before the costing engine) goes back
-- with the plain loading reference. p_purpose is informational only (order
-- and direct stock of the same product and project share the same layers).
CREATE OR REPLACE FUNCTION fngenericdelivery_putback(
    p_farmid TEXT, p_loadingid INT, p_productid INT, p_projectid INT, p_qty NUMERIC,
    p_type TEXT, p_date TIMESTAMP, p_reason TEXT, p_by TEXT, p_purpose TEXT DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_left  NUMERIC := COALESCE(p_qty, 0);
    v_track BOOLEAN;
    v_cost  NUMERIC;
    v_farm  TEXT;
    v_r     RECORD;
    v_open  NUMERIC;
    v_take  NUMERIC;
    v_now   TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    IF v_left <= 0.0000005 THEN RETURN; END IF;
    SELECT p.trackinventory, p.costprice, p.farmid INTO v_track, v_cost, v_farm
    FROM genericproducts p WHERE p.genericproductid = p_productid AND lower(p.farmid) = lower(p_farmid) FOR UPDATE;
    IF NOT COALESCE(v_track, FALSE) THEN RETURN; END IF;

    -- every draw this run made of the product for that project (the load, an
    -- edit, a reverse putting stock back on the vehicle), newest first
    FOR v_r IN
        SELECT a.consumermovementid AS mid, SUM(public.fngenericcost_allocopen(a.genericcostallocationid)) AS open
        FROM genericcostallocations a
        JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        WHERE a.referencetype = 'VehicleLoading' AND a.referenceid = p_loadingid AND a.genericproductid = p_productid
          AND a.kind IN ('Draw', 'Provisional') AND m.quantity < 0
          AND (a.genericprojectid IS NOT DISTINCT FROM p_projectid
               OR (NOT public.fngenericproject_enabled(p_farmid) AND p_projectid IS NULL))
        GROUP BY a.consumermovementid
        ORDER BY a.consumermovementid DESC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_open := v_r.open;
        CONTINUE WHEN v_open <= 0.0000005;
        v_take := LEAST(v_left, v_open);
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat, restoresmovementid)
        VALUES (v_farm, p_productid, p_date, p_type, v_take, v_cost, 'VehicleLoading', p_loadingid,
                left(p_reason, 250), p_by, p_by, v_now, v_r.mid);
        v_left := v_left - v_take;
    END LOOP;

    IF v_left > 0.0000005 THEN
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat)
        VALUES (v_farm, p_productid, p_date, p_type, v_left, v_cost, 'VehicleLoading', p_loadingid,
                left(p_reason, 250), p_by, p_by, v_now);
    END IF;

    UPDATE genericproducts SET currentstock = currentstock + p_qty, updatedat = v_now
    WHERE genericproductid = p_productid AND lower(farmid) = lower(p_farmid);
END $$;

-- Takes stock out of the warehouse onto a run (scoped to the line's project).
CREATE OR REPLACE FUNCTION fngenericdelivery_takeout(
    p_farmid TEXT, p_loadingid INT, p_productid INT, p_projectid INT, p_qty NUMERIC,
    p_date TIMESTAMP, p_reason TEXT, p_by TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_p   RECORD;
    v_sc  RECORD;
    v_mid INT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    IF COALESCE(p_qty, 0) <= 0.0000005 THEN RETURN NULL; END IF;
    SELECT * INTO v_p FROM genericproducts p WHERE p.genericproductid = p_productid AND lower(p.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_p IS NULL OR NOT COALESCE(v_p.trackinventory, FALSE) THEN RETURN NULL; END IF;
    IF v_p.currentstock < p_qty - 0.0000005 THEN
        RAISE EXCEPTION 'Not enough % in stock: % on hand, % needed.', v_p.productname,
            trim(to_char(v_p.currentstock, 'FM999999990.###')), trim(to_char(p_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_sc FROM fngenericdelivery_scope(p_farmid, p_projectid);
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost,
                                       referencetype, referenceid, reason, createdby, approvedby, approvedat,
                                       consumescopekind, consumeprojectid, consumefallback)
    VALUES (v_p.farmid, p_productid, p_date, 'TransferOut', -p_qty, v_p.costprice, 'VehicleLoading', p_loadingid,
            left(p_reason, 250), p_by, p_by, v_now, v_sc.scopekind, v_sc.projectid, COALESCE(v_sc.fallback, FALSE))
    RETURNING genericstockmovementid INTO v_mid;
    UPDATE genericproducts SET currentstock = currentstock - p_qty, updatedat = v_now WHERE genericproductid = p_productid;
    RETURN v_mid;
END $$;

-- Value of p_qty (sales units) of an order line: pro-rata discount, the
-- order's tax rate, gross = what the customer pays for it.
CREATE OR REPLACE FUNCTION fngenericorder_linevalue(p_farmid TEXT, p_orderitemid INT, p_qty NUMERIC,
    OUT net NUMERIC, OUT discount NUMERIC, OUT tax NUMERIC, OUT gross NUMERIC, OUT inclusive BOOLEAN)
RETURNS RECORD LANGUAGE plpgsql STABLE AS $$
DECLARE v_oi RECORD; v_auto BOOLEAN; v_t RECORD;
BEGIN
    SELECT oi.*, o.taxinclusive AS incl INTO v_oi
    FROM genericcustomerorderitems oi JOIN genericcustomerorders o ON o.genericcustomerorderid = oi.genericcustomerorderid
    WHERE oi.genericcustomerorderitemid = p_orderitemid;
    inclusive := COALESCE(v_oi.incl, FALSE);
    discount := CASE WHEN COALESCE(v_oi.orderedquantity, 0) > 0
                     THEN ROUND(COALESCE(v_oi.discountamount, 0) * COALESCE(p_qty, 0) / v_oi.orderedquantity, 2) ELSE 0 END;
    net := ROUND(COALESCE(p_qty, 0) * COALESCE(v_oi.agreedunitprice, 0), 2) - discount;
    SELECT t.taxenabled INTO v_auto FROM genericcompanytaxsettings t WHERE lower(t.farmid) = lower(p_farmid);
    IF COALESCE(v_auto, FALSE) THEN
        SELECT * INTO v_t FROM fngeneric_autotaxline(p_farmid, 'Sale', COALESCE(v_oi.itemtype, 'Product'),
                                COALESCE(v_oi.genericproductid, v_oi.genericserviceid), net,
                                'OverrideRate', COALESCE(v_oi.taxrate, 0), NULL, inclusive);
        tax := COALESCE(v_t.out_taxamount, 0);
    ELSE
        tax := CASE WHEN COALESCE(v_oi.orderedquantity, 0) > 0
                    THEN ROUND(COALESCE(v_oi.taxamount, 0) * COALESCE(p_qty, 0) / v_oi.orderedquantity, 2) ELSE 0 END;
    END IF;
    gross := CASE WHEN inclusive THEN net ELSE net + tax END;
END $$;

-- What a direct-sale line will cost the customer (company tax default).
CREATE OR REPLACE FUNCTION fngenericdelivery_directgross(p_farmid TEXT, p_productid INT, p_net NUMERIC)
RETURNS NUMERIC LANGUAGE plpgsql STABLE AS $$
DECLARE v_auto BOOLEAN; v_t RECORD;
BEGIN
    IF COALESCE(p_net, 0) = 0 THEN RETURN 0; END IF;
    SELECT t.taxenabled INTO v_auto FROM genericcompanytaxsettings t WHERE lower(t.farmid) = lower(p_farmid);
    IF NOT COALESCE(v_auto, FALSE) THEN RETURN ROUND(p_net, 2); END IF;
    SELECT * INTO v_t FROM fngeneric_autotaxline(p_farmid, 'Sale', 'Product', p_productid, p_net, NULL, NULL, NULL, NULL);
    RETURN ROUND(CASE WHEN COALESCE(v_t.out_taxinclusive, FALSE) THEN p_net ELSE p_net + COALESCE(v_t.out_taxamount, 0) END, 2);
END $$;

-- Which account delivery money goes into. 693 only knew CashBox / Bank /
-- MobileMoney; companies mostly have MainCashBox / BankAccount / MoMoWallet,
-- so bank and MoMo collections fell into the first account (the cash box).
CREATE OR REPLACE FUNCTION fngenericdelivery_cashaccount(p_farmid TEXT, p_method TEXT)
RETURNS INT LANGUAGE sql STABLE AS $$
    SELECT ca.genericcashaccountid
    FROM   genericcashaccounts ca
    WHERE  lower(ca.farmid) = lower(p_farmid) AND ca.isactive = TRUE
    ORDER  BY CASE
               WHEN p_method = 'Cash' AND ca.accounttype IN ('MainCashBox', 'CashBox', 'Till') THEN 0
               WHEN p_method = 'Cash' AND ca.accounttype = 'PettyCash' THEN 1
               WHEN p_method = 'MoMo' AND ca.accounttype IN ('MoMoWallet', 'MobileMoney') THEN 0
               WHEN p_method = 'Bank' AND ca.accounttype IN ('BankAccount', 'Bank') THEN 0
               ELSE 2 END,
             ca.genericcashaccountid
    LIMIT 1;
$$;

-- ================================================================= orders ===

-- Unapplied deposit of an order: what is left on the credit rows its deposit
-- payments created.
CREATE OR REPLACE FUNCTION fngenericorder_depositavailable(p_farmid TEXT, p_orderid INT)
RETURNS NUMERIC LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(cr."RemainingBalance"), 0)
    FROM genericcustomerpayments p
    JOIN genericcustomercredits cr ON cr."ReferenceType" = 'CustomerPayment' AND cr."ReferenceId" = p.genericcustomerpaymentid
                                  AND cr."Status" = 'Active'
    WHERE lower(p.farmid) = lower(p_farmid) AND p.genericcustomerorderid = p_orderid AND p.status = 'Approved';
$$;

-- Recomputes an order's counters and statuses from the authoritative records.
CREATE OR REPLACE FUNCTION fngenericorder_refresh(p_farmid TEXT, p_orderid INT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_o RECORD; v_ordered NUMERIC; v_fulfilled NUMERIC; v_cancelled NUMERIC;
    v_open INT; v_onroad INT; v_deposit NUMERIC; v_saletotal NUMERIC; v_salebal NUMERIC;
    v_st TEXT; v_fs TEXT; v_ps TEXT;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid);
    IF v_o IS NULL THEN RETURN; END IF;

    UPDATE genericcustomerorderitems oi SET
        assignedquantity = COALESCE((SELECT SUM(dai.assignedquantity) FROM genericdeliveryassignmentitems dai
                                     JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
                                     WHERE dai.genericcustomerorderitemid = oi.genericcustomerorderitemid
                                       AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL), 0),
        loadedquantity   = COALESCE((SELECT SUM(dai.assignedquantity) FROM genericdeliveryassignmentitems dai
                                     JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
                                     JOIN genericvehicleloadings l ON l.genericvehicleloadingid = da.genericvehicleloadingid
                                     WHERE dai.genericcustomerorderitemid = oi.genericcustomerorderitemid
                                       AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL AND l.status = 'Loaded'), 0),
        fulfilledquantity = COALESCE((SELECT SUM(dai.deliveredquantity) FROM genericdeliveryassignmentitems dai
                                      JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
                                      WHERE dai.genericcustomerorderitemid = oi.genericcustomerorderitemid
                                        AND da.postedat IS NOT NULL), 0),
        reservedquantity = COALESCE((SELECT SUM(r.reservedquantity - r.releasedquantity) FROM genericinventoryreservations r
                                     WHERE r.genericcustomerorderitemid = oi.genericcustomerorderitemid AND r.status = 'Active'), 0)
                           / COALESCE(NULLIF(oi.unitfactor, 0), 1)
    WHERE oi.genericcustomerorderid = p_orderid;

    SELECT COALESCE(SUM(oi.orderedquantity), 0), COALESCE(SUM(oi.fulfilledquantity), 0), COALESCE(SUM(oi.cancelledquantity), 0)
    INTO v_ordered, v_fulfilled, v_cancelled
    FROM genericcustomerorderitems oi WHERE oi.genericcustomerorderid = p_orderid;

    SELECT COUNT(*), COUNT(*) FILTER (WHERE l.status = 'Loaded') INTO v_open, v_onroad
    FROM genericdeliveryassignments da JOIN genericvehicleloadings l ON l.genericvehicleloadingid = da.genericvehicleloadingid
    WHERE da.genericcustomerorderid = p_orderid AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL;

    SELECT COALESCE(SUM(p.amount), 0) INTO v_deposit FROM genericcustomerpayments p
    WHERE p.genericcustomerorderid = p_orderid AND p.status = 'Approved';

    SELECT COALESCE(SUM(s.totalamount), 0), COALESCE(SUM(s.balance), 0) INTO v_saletotal, v_salebal
    FROM genericsales s WHERE s.genericcustomerorderid = p_orderid AND s.status = 'Approved' AND s.salereversalid IS NULL;

    v_fs := CASE WHEN v_o.orderstatus IN ('Cancelled') AND v_fulfilled = 0 THEN 'Cancelled'
                 WHEN v_fulfilled >= v_ordered - v_cancelled AND v_ordered - v_cancelled > 0 THEN 'Fulfilled'
                 WHEN v_fulfilled > 0 THEN 'PartiallyFulfilled'
                 ELSE 'Unfulfilled' END;

    v_st := CASE WHEN v_o.orderstatus IN ('Draft', 'Cancelled', 'Closed') THEN v_o.orderstatus
                 WHEN v_fs = 'Fulfilled' THEN 'Fulfilled'
                 WHEN v_onroad > 0 THEN 'OutForDelivery'
                 WHEN v_open > 0 THEN 'ReadyToLoad'
                 WHEN v_fulfilled > 0 THEN 'PartiallyFulfilled'
                 ELSE 'Confirmed' END;

    v_ps := CASE WHEN v_saletotal > 0 AND v_salebal <= 0.004 AND v_fs = 'Fulfilled' THEN 'Paid'
                 WHEN v_saletotal > 0 AND (v_saletotal - v_salebal) > 0.004 THEN 'PartiallyPaid'
                 WHEN v_saletotal = 0 AND v_deposit > 0 THEN 'AdvancePaid'
                 ELSE 'Unpaid' END;

    UPDATE genericcustomerorders SET
        orderstatus = v_st, fulfillmentstatus = v_fs, paymentstatus = v_ps,
        advancepaymentreceived = v_deposit,
        fulfilledat = CASE WHEN v_fs = 'Fulfilled' THEN COALESCE(fulfilledat, now()) ELSE NULL END,
        updatedat = now()
    WHERE genericcustomerorderid = p_orderid;
END $$;

-- Keeps an order's warehouse reservations equal to what is still to be sent:
-- (ordered - fulfilled - cancelled - on a run) in base units. p_allownew adds
-- reservations (from free stock only) when the company reserves on confirm.
CREATE OR REPLACE FUNCTION fngenericorder_syncreservations(p_farmid TEXT, p_orderid INT, p_allownew BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_o RECORD; v_i RECORD; v_r RECORD;
    v_target NUMERIC; v_current NUMERIC; v_excess NUMERIC; v_take NUMERIC; v_free NUMERIC; v_add NUMERIC;
    v_reserve BOOLEAN;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid);
    IF v_o IS NULL THEN RETURN; END IF;
    SELECT COALESCE(s.reserveinventoryonconfirm, TRUE) INTO v_reserve
    FROM genericbusinesssettings s WHERE lower(s.farmid) = lower(p_farmid) ORDER BY s.genericbusinesssettingsid LIMIT 1;
    v_reserve := COALESCE(v_reserve, TRUE);

    FOR v_i IN
        SELECT oi.* FROM genericcustomerorderitems oi
        JOIN genericproducts p ON p.genericproductid = oi.genericproductid
        WHERE oi.genericcustomerorderid = p_orderid AND oi.itemtype = 'Product' AND oi.genericproductid IS NOT NULL
          AND p.trackinventory = TRUE
    LOOP
        v_target := CASE WHEN v_o.orderstatus IN ('Draft', 'Cancelled', 'Closed', 'Fulfilled') THEN 0
                         ELSE GREATEST(v_i.orderedquantity - v_i.fulfilledquantity - v_i.cancelledquantity - v_i.assignedquantity, 0)
                              * COALESCE(NULLIF(v_i.unitfactor, 0), 1) END;
        SELECT COALESCE(SUM(r.reservedquantity - r.releasedquantity), 0) INTO v_current
        FROM genericinventoryreservations r WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active';

        IF v_current > v_target + 0.0000005 THEN
            v_excess := v_current - v_target;
            FOR v_r IN SELECT * FROM genericinventoryreservations r
                       WHERE r.genericcustomerorderitemid = v_i.genericcustomerorderitemid AND r.status = 'Active'
                       ORDER BY r.genericinventoryreservationid DESC FOR UPDATE
            LOOP
                EXIT WHEN v_excess <= 0.0000005;
                v_take := LEAST(v_excess, v_r.reservedquantity - v_r.releasedquantity);
                UPDATE genericinventoryreservations SET
                    releasedquantity = releasedquantity + v_take,
                    status = CASE WHEN reservedquantity - (releasedquantity + v_take) <= 0.0000005 THEN 'Released' ELSE 'Active' END,
                    releasedat = now()
                WHERE genericinventoryreservationid = v_r.genericinventoryreservationid;
                v_excess := v_excess - v_take;
            END LOOP;
        ELSIF p_allownew AND v_reserve AND v_target > v_current + 0.0000005 THEN
            -- the product row is the lock loading and other orders take too
            PERFORM 1 FROM genericproducts p WHERE p.genericproductid = v_i.genericproductid FOR UPDATE;
            SELECT a.availablestock INTO v_free FROM fngenericinventory_availablestock(p_farmid, v_i.genericproductid) a;
            v_add := LEAST(v_target - v_current, GREATEST(COALESCE(v_free, 0), 0));
            IF v_add > 0.0000005 THEN
                INSERT INTO genericinventoryreservations (farmid, genericcustomerorderid, genericcustomerorderitemid,
                                                          genericproductid, reservedquantity, genericprojectid)
                VALUES (v_o.farmid, p_orderid, v_i.genericcustomerorderitemid, v_i.genericproductid, v_add, v_i.genericprojectid);
            END IF;
        END IF;
    END LOOP;
    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
END $$;

-- Applies the order's own unapplied deposit to one of its sales.
CREATE OR REPLACE FUNCTION fngenericorder_applydeposit(p_farmid TEXT, p_orderid INT, p_saleid INT, p_date TIMESTAMP, p_by TEXT)
RETURNS NUMERIC LANGUAGE plpgsql AS $$
DECLARE v_bal NUMERIC; v_c RECORD; v_take NUMERIC; v_applied NUMERIC := 0;
BEGIN
    SELECT s.balance INTO v_bal FROM genericsales s WHERE s.genericsaleid = p_saleid FOR UPDATE;
    FOR v_c IN
        SELECT cr."GenericCustomerCreditId" AS id, cr."RemainingBalance" AS rem, cr."ReferenceId" AS payid
        FROM genericcustomerpayments p
        JOIN genericcustomercredits cr ON cr."ReferenceType" = 'CustomerPayment' AND cr."ReferenceId" = p.genericcustomerpaymentid
        WHERE lower(p.farmid) = lower(p_farmid) AND p.genericcustomerorderid = p_orderid AND p.status = 'Approved'
          AND cr."Status" = 'Active' AND cr."RemainingBalance" > 0
        ORDER BY cr."CreditDate", cr."GenericCustomerCreditId"
        FOR UPDATE OF cr
    LOOP
        EXIT WHEN v_bal <= 0.004;
        v_take := LEAST(v_c.rem, v_bal);
        INSERT INTO customerpaymentallocation (farmid, module, paymentid, saleid, amountapplied,
                                               salebalancebefore, salebalanceafter, status, createdby, createdat)
        VALUES (p_farmid, 'generic', v_c.payid, p_saleid, v_take, v_bal, v_bal - v_take, 'Posted', p_by, p_date);
        UPDATE genericcustomercredits SET "RemainingBalance" = "RemainingBalance" - v_take,
               "Status" = CASE WHEN "RemainingBalance" - v_take <= 0 THEN 'Used' ELSE "Status" END
        WHERE "GenericCustomerCreditId" = v_c.id;
        v_bal := v_bal - v_take;
        v_applied := v_applied + v_take;
    END LOOP;
    IF v_applied > 0 THEN
        UPDATE genericsales SET amountpaid = amountpaid + v_applied, balance = GREATEST(balance - v_applied, 0),
               paymentstatus = CASE WHEN balance - v_applied <= 0.004 THEN 'Paid' ELSE 'Partial' END,
               updatedat = (now() AT TIME ZONE 'utc')
        WHERE genericsaleid = p_saleid;
    END IF;
    RETURN v_applied;
END $$;

-- ------------------------------------------------------- create / update ---
DROP FUNCTION IF EXISTS spgenericcustomerorder_create(text, timestamp without time zone, integer, character varying, character varying,
    character varying, character varying, character varying, character varying, date, character varying, character varying,
    character varying, numeric, integer, character varying, character varying, text, jsonb);
CREATE OR REPLACE FUNCTION spgenericcustomerorder_create(
    p_farmid TEXT, p_orderdate TIMESTAMP, p_genericcustomerid INT, p_orderreference VARCHAR, p_customerporeference VARCHAR,
    p_billingaddress VARCHAR, p_deliveryaddress VARCHAR, p_contactperson VARCHAR, p_contactphone VARCHAR,
    p_requesteddeliverydate DATE, p_fulfillmentmethod VARCHAR, p_deliveryinstructions VARCHAR, p_paymentterms VARCHAR,
    p_advancepayment NUMERIC, p_genericprojectid INT, p_specialinstructions VARCHAR, p_internalnotes VARCHAR,
    p_createdby TEXT, p_items JSONB, p_taxinclusive BOOLEAN DEFAULT FALSE
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT; v_sub NUMERIC := 0; v_tax NUMERIC := 0; v_disc NUMERIC := 0; v_name VARCHAR;
BEGIN
    SELECT c.customername INTO v_name FROM genericcustomers c
    WHERE c.genericcustomerid = p_genericcustomerid AND lower(c.farmid) = lower(p_farmid);
    IF v_name IS NULL THEN RAISE EXCEPTION 'Choose a customer of this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Add at least one line to the order.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("orderedQuantity" numeric, "agreedUnitPrice" numeric, "discountAmount" numeric)
               WHERE COALESCE(it."orderedQuantity", 0) <= 0 OR COALESCE(it."agreedUnitPrice", 0) < 0 OR COALESCE(it."discountAmount", 0) < 0) THEN
        RAISE EXCEPTION 'Every line needs a quantity above 0 and no negative price or discount.' USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(it."orderedQuantity" * it."agreedUnitPrice" - COALESCE(it."discountAmount", 0)), 0),
           COALESCE(SUM(COALESCE(it."taxAmount", 0)), 0), COALESCE(SUM(COALESCE(it."discountAmount", 0)), 0)
    INTO v_sub, v_tax, v_disc
    FROM jsonb_to_recordset(p_items) AS it("orderedQuantity" numeric, "agreedUnitPrice" numeric, "discountAmount" numeric, "taxAmount" numeric);

    INSERT INTO genericcustomerorders (farmid, orderdate, genericcustomerid, customername, orderreference, customerporeference,
        billingaddress, deliveryaddress, contactperson, contactphone, requesteddeliverydate, fulfillmentmethod,
        deliveryinstructions, paymentterms, subtotalamount, discountamount, taxamount, totalamount, advancepaymentamount,
        genericprojectid, specialinstructions, internalnotes, createdby, taxinclusive)
    VALUES (p_farmid, COALESCE(p_orderdate, now()), p_genericcustomerid, v_name, p_orderreference, p_customerporeference,
        p_billingaddress, p_deliveryaddress, p_contactperson, p_contactphone, p_requesteddeliverydate,
        COALESCE(p_fulfillmentmethod, 'CompanyDelivery'), p_deliveryinstructions, p_paymentterms,
        v_sub, v_disc, v_tax, CASE WHEN COALESCE(p_taxinclusive, FALSE) THEN v_sub ELSE v_sub + v_tax END,
        COALESCE(p_advancepayment, 0), p_genericprojectid, p_specialinstructions, p_internalnotes, p_createdby,
        COALESCE(p_taxinclusive, FALSE))
    RETURNING genericcustomerorderid INTO v_id;

    INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, genericserviceid,
        description, orderedquantity, salesunit, unitfactor, agreedunitprice, discountamount, taxrate, taxamount, genericprojectid, notes)
    SELECT v_id, p_farmid, COALESCE(it."itemType", 'Product'), it."genericProductId", it."genericServiceId",
           COALESCE(it."description", p.productname, s.servicename), it."orderedQuantity", it."salesUnit",
           COALESCE(NULLIF(it."unitFactor", 0), 1), it."agreedUnitPrice", COALESCE(it."discountAmount", 0),
           COALESCE(it."taxRate", 0), COALESCE(it."taxAmount", 0), COALESCE(it."genericProjectId", p_genericprojectid), it."notes"
    FROM jsonb_to_recordset(p_items) AS it("itemType" text, "genericProductId" int, "genericServiceId" int, "description" text,
         "orderedQuantity" numeric, "salesUnit" text, "unitFactor" numeric, "agreedUnitPrice" numeric, "discountAmount" numeric,
         "taxRate" numeric, "taxAmount" numeric, "genericProjectId" int, "notes" text)
    LEFT JOIN genericproducts p ON p.genericproductid = it."genericProductId" AND lower(p.farmid) = lower(p_farmid)
    LEFT JOIN genericservices s ON s.genericserviceid = it."genericServiceId" AND lower(s.farmid) = lower(p_farmid);
    RETURN v_id;
END $$;

DROP FUNCTION IF EXISTS spgenericcustomerorder_update(text, integer, integer, character varying, character varying, character varying,
    character varying, character varying, character varying, date, character varying, character varying, character varying,
    integer, character varying, character varying, text, jsonb);
CREATE OR REPLACE FUNCTION spgenericcustomerorder_update(
    p_farmid TEXT, p_id INT, p_genericcustomerid INT, p_orderreference VARCHAR, p_customerporeference VARCHAR,
    p_billingaddress VARCHAR, p_deliveryaddress VARCHAR, p_contactperson VARCHAR, p_contactphone VARCHAR,
    p_requesteddeliverydate DATE, p_fulfillmentmethod VARCHAR, p_deliveryinstructions VARCHAR, p_paymentterms VARCHAR,
    p_genericprojectid INT, p_specialinstructions VARCHAR, p_internalnotes VARCHAR, p_updatedby TEXT, p_items JSONB,
    p_taxinclusive BOOLEAN DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_o RECORD; v_sub NUMERIC := 0; v_tax NUMERIC := 0; v_disc NUMERIC := 0; v_name VARCHAR; v_incl BOOLEAN;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus NOT IN ('Draft', 'Confirmed') THEN
        RAISE EXCEPTION 'Only Draft or Confirmed orders can be edited (this one is %).', v_o.orderstatus USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericdeliveryassignments da WHERE da.genericcustomerorderid = p_id AND da.assignmentstatus <> 'Cancelled') THEN
        RAISE EXCEPTION 'This order is on a delivery run, so its lines cannot be changed. Take it off the run first.' USING ERRCODE = 'P0001';
    END IF;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Add at least one line to the order.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("orderedQuantity" numeric, "agreedUnitPrice" numeric, "discountAmount" numeric)
               WHERE COALESCE(it."orderedQuantity", 0) <= 0 OR COALESCE(it."agreedUnitPrice", 0) < 0 OR COALESCE(it."discountAmount", 0) < 0) THEN
        RAISE EXCEPTION 'Every line needs a quantity above 0 and no negative price or discount.' USING ERRCODE = 'P0001';
    END IF;
    SELECT c.customername INTO v_name FROM genericcustomers c WHERE c.genericcustomerid = p_genericcustomerid AND lower(c.farmid) = lower(p_farmid);
    IF v_name IS NULL THEN RAISE EXCEPTION 'Choose a customer of this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_genericcustomerid <> v_o.genericcustomerid AND EXISTS (SELECT 1 FROM genericcustomerpayments p WHERE p.genericcustomerorderid = p_id AND p.status = 'Approved') THEN
        RAISE EXCEPTION 'This order has a deposit from its customer, so the customer cannot be changed.' USING ERRCODE = 'P0001';
    END IF;
    v_incl := COALESCE(p_taxinclusive, v_o.taxinclusive);

    SELECT COALESCE(SUM(it."orderedQuantity" * it."agreedUnitPrice" - COALESCE(it."discountAmount", 0)), 0),
           COALESCE(SUM(COALESCE(it."taxAmount", 0)), 0), COALESCE(SUM(COALESCE(it."discountAmount", 0)), 0)
    INTO v_sub, v_tax, v_disc
    FROM jsonb_to_recordset(p_items) AS it("orderedQuantity" numeric, "agreedUnitPrice" numeric, "discountAmount" numeric, "taxAmount" numeric);

    UPDATE genericcustomerorders SET
        genericcustomerid = p_genericcustomerid, customername = v_name, orderreference = p_orderreference,
        customerporeference = p_customerporeference, billingaddress = p_billingaddress, deliveryaddress = p_deliveryaddress,
        contactperson = p_contactperson, contactphone = p_contactphone, requesteddeliverydate = p_requesteddeliverydate,
        fulfillmentmethod = COALESCE(p_fulfillmentmethod, fulfillmentmethod), deliveryinstructions = p_deliveryinstructions,
        paymentterms = p_paymentterms, genericprojectid = p_genericprojectid, specialinstructions = p_specialinstructions,
        internalnotes = p_internalnotes, subtotalamount = v_sub, discountamount = v_disc, taxamount = v_tax,
        totalamount = CASE WHEN v_incl THEN v_sub ELSE v_sub + v_tax END, taxinclusive = v_incl, updatedat = now()
    WHERE genericcustomerorderid = p_id;

    -- the old lines' reservations go with them
    UPDATE genericinventoryreservations SET status = 'Released', releasedquantity = reservedquantity, releasedat = now()
    WHERE genericcustomerorderid = p_id AND status = 'Active';
    DELETE FROM genericcustomerorderitems WHERE genericcustomerorderid = p_id;

    INSERT INTO genericcustomerorderitems (genericcustomerorderid, farmid, itemtype, genericproductid, genericserviceid,
        description, orderedquantity, salesunit, unitfactor, agreedunitprice, discountamount, taxrate, taxamount, genericprojectid, notes)
    SELECT p_id, v_o.farmid, COALESCE(it."itemType", 'Product'), it."genericProductId", it."genericServiceId",
           COALESCE(it."description", p.productname, s.servicename), it."orderedQuantity", it."salesUnit",
           COALESCE(NULLIF(it."unitFactor", 0), 1), it."agreedUnitPrice", COALESCE(it."discountAmount", 0),
           COALESCE(it."taxRate", 0), COALESCE(it."taxAmount", 0), COALESCE(it."genericProjectId", p_genericprojectid), it."notes"
    FROM jsonb_to_recordset(p_items) AS it("itemType" text, "genericProductId" int, "genericServiceId" int, "description" text,
         "orderedQuantity" numeric, "salesUnit" text, "unitFactor" numeric, "agreedUnitPrice" numeric, "discountAmount" numeric,
         "taxRate" numeric, "taxAmount" numeric, "genericProjectId" int, "notes" text)
    LEFT JOIN genericproducts p ON p.genericproductid = it."genericProductId" AND lower(p.farmid) = lower(p_farmid)
    LEFT JOIN genericservices s ON s.genericserviceid = it."genericServiceId" AND lower(s.farmid) = lower(p_farmid);

    PERFORM fngenericorder_syncreservations(p_farmid, p_id, v_o.orderstatus = 'Confirmed');
END $$;

-- ------------------------------------------------------- confirm / cancel ---
CREATE OR REPLACE FUNCTION spgenericcustomerorder_confirm(p_farmid TEXT, p_id INT, p_confirmedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_o RECORD;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus <> 'Draft' THEN RAISE EXCEPTION 'Only Draft orders can be confirmed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericcustomerorders SET orderstatus = 'Confirmed', confirmedby = p_confirmedby, confirmedat = now(), updatedat = now()
    WHERE genericcustomerorderid = p_id;
    PERFORM fngenericorder_syncreservations(p_farmid, p_id, TRUE);
END $$;

CREATE OR REPLACE FUNCTION spgenericcustomerorder_cancel(p_farmid TEXT, p_id INT, p_reason VARCHAR, p_cancelledby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_o RECORD; v_fulfilled NUMERIC;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus IN ('Fulfilled', 'Cancelled', 'Closed') THEN
        RAISE EXCEPTION 'This order is % and cannot be cancelled.', v_o.orderstatus USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericdeliveryassignments da WHERE da.genericcustomerorderid = p_id
               AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL) THEN
        RAISE EXCEPTION 'This order is on a delivery run. Record its outcome on the run (or take it off a draft run) before cancelling.' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(SUM(fulfilledquantity), 0) INTO v_fulfilled FROM genericcustomerorderitems WHERE genericcustomerorderid = p_id;

    UPDATE genericcustomerorderitems SET cancelledquantity = GREATEST(orderedquantity - fulfilledquantity, 0)
    WHERE genericcustomerorderid = p_id;
    UPDATE genericcustomerorders SET
        orderstatus = CASE WHEN v_fulfilled > 0 THEN 'Closed' ELSE 'Cancelled' END,
        cancelledreason = p_reason, cancelledby = p_cancelledby, cancelledat = now(), updatedat = now()
    WHERE genericcustomerorderid = p_id;
    -- the deposit stays as the customer's credit (refund it from Customer Credits if needed)
    PERFORM fngenericorder_syncreservations(p_farmid, p_id, FALSE);
END $$;

-- ------------------------------------------------------------- deposits -----
DROP FUNCTION IF EXISTS spgenericcustomerorder_recordadvance(text, integer, numeric, character varying, character varying, text);
CREATE OR REPLACE FUNCTION spgenericcustomerorder_recordadvance(
    p_farmid TEXT, p_orderid INT, p_amount NUMERIC, p_paymentmethod VARCHAR, p_reference VARCHAR, p_recordedby TEXT,
    p_cashaccountid INT DEFAULT NULL, p_paymentdate TIMESTAMP DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_o RECORD; v_have NUMERIC; v_method TEXT; v_acc INT; v_pay INT; v_date TIMESTAMP;
BEGIN
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus IN ('Cancelled', 'Closed', 'Fulfilled') THEN
        RAISE EXCEPTION 'A deposit cannot be taken on a % order.', lower(v_o.orderstatus) USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'The deposit must be more than 0.' USING ERRCODE = 'P0001'; END IF;
    SELECT COALESCE(SUM(p.amount), 0) INTO v_have FROM genericcustomerpayments p WHERE p.genericcustomerorderid = p_orderid AND p.status = 'Approved';
    IF v_have + p_amount > v_o.totalamount + 0.004 THEN
        RAISE EXCEPTION 'Deposits (% with this one) would be more than the order total (%).', v_have + p_amount, v_o.totalamount USING ERRCODE = 'P0001';
    END IF;
    v_date := COALESCE(p_paymentdate, (now() AT TIME ZONE 'utc'));
    IF v_date::date > fncompany_businessdate(p_farmid) THEN
        RAISE EXCEPTION 'A deposit cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    v_method := CASE WHEN p_paymentmethod ILIKE '%momo%' OR p_paymentmethod ILIKE '%mobile%' THEN 'MoMo'
                     WHEN p_paymentmethod ILIKE '%bank%' OR p_paymentmethod ILIKE '%transfer%' OR p_paymentmethod ILIKE '%cheque%' THEN 'Bank'
                     ELSE 'Cash' END;
    v_acc := COALESCE(p_cashaccountid, fngenericdelivery_cashaccount(p_farmid, v_method));
    IF v_acc IS NULL THEN RAISE EXCEPTION 'Add an active cash account first.' USING ERRCODE = 'P0001'; END IF;

    v_pay := spgenericcustomerpayment_record(v_o.farmid, v_o.genericcustomerid, p_amount, '[]'::jsonb,
                COALESCE(NULLIF(p_paymentmethod, ''), v_method), v_date, v_acc, p_reference,
                'Deposit for order ' || COALESCE(v_o.orderreference, '#' || p_orderid), 'CustomerOrderDeposit', p_recordedby);
    UPDATE genericcustomerpayments SET genericcustomerorderid = p_orderid WHERE genericcustomerpaymentid = v_pay;
    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
    RETURN v_pay;
END $$;

-- Deposits taken before 694 were a bare cash row (no customer payment, no
-- credit). They become a customer payment + Advance credit; the cash row
-- already there is re-pointed at it (no second cash-in).
DO $$
DECLARE v_t RECORD; v_o RECORD; v_pay INT;
BEGIN
    FOR v_t IN SELECT * FROM genericcashtransactions WHERE sourcetype = 'CustomerOrderAdvance' AND transactiontype = 'CashIn' ORDER BY genericcashtransactionid LOOP
        SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = v_t.sourceid;
        CONTINUE WHEN v_o IS NULL OR v_o.genericcustomerid IS NULL;
        v_pay := spgenericcustomerpayment_record(v_o.farmid, v_o.genericcustomerid, v_t.amount, '[]'::jsonb, 'Cash',
                    v_t.transactiondate, NULL, NULL, 'Deposit for order ' || COALESCE(v_o.orderreference, '#' || v_o.genericcustomerorderid),
                    'CustomerOrderDeposit', COALESCE(v_t.createdby, 'migration 694'));
        UPDATE genericcustomerpayments SET genericcustomerorderid = v_o.genericcustomerorderid, genericcashaccountid = v_t.genericcashaccountid
        WHERE genericcustomerpaymentid = v_pay;
        UPDATE genericcashtransactions SET sourcetype = 'CustomerPayment', sourceid = v_pay WHERE genericcashtransactionid = v_t.genericcashtransactionid;
        PERFORM fngenericorder_refresh(v_o.farmid, v_o.genericcustomerorderid);
    END LOOP;
END $$;

-- ------------------------------------------------------------------ reads ---
DROP FUNCTION IF EXISTS spgenericcustomerorder_getall(text, text, integer, date, date);
CREATE OR REPLACE FUNCTION spgenericcustomerorder_getall(p_farmid TEXT, p_orderstatus TEXT DEFAULT NULL, p_customerid INT DEFAULT NULL,
                                                         p_fromdate DATE DEFAULT NULL, p_todate DATE DEFAULT NULL)
RETURNS TABLE(genericcustomerorderid INT, farmid TEXT, orderdate TIMESTAMP, genericcustomerid INT, customername VARCHAR,
    orderreference VARCHAR, requesteddeliverydate DATE, fulfillmentmethod VARCHAR, subtotalamount NUMERIC, discountamount NUMERIC,
    taxamount NUMERIC, totalamount NUMERIC, advancepaymentamount NUMERIC, orderstatus VARCHAR, fulfillmentstatus VARCHAR,
    paymentstatus VARCHAR, genericvehicleloadingid INT, genericprojectid INT, itemcount BIGINT, totalorderedquantity NUMERIC,
    createdby TEXT, createdat TIMESTAMPTZ, confirmedat TIMESTAMPTZ, drivername VARCHAR, deliverydate TIMESTAMPTZ,
    deliveryrundate TIMESTAMP, advancereceived NUMERIC, depositavailable NUMERIC, fulfilledvalue NUMERIC, salesbalance NUMERIC,
    taxinclusive BOOLEAN, openassignments BIGINT, deliveryaddress VARCHAR)
LANGUAGE sql STABLE AS $$
    SELECT o.genericcustomerorderid, o.farmid, o.orderdate, o.genericcustomerid, COALESCE(o.customername, c.customername),
           o.orderreference, o.requesteddeliverydate, o.fulfillmentmethod, o.subtotalamount, o.discountamount, o.taxamount,
           o.totalamount, o.advancepaymentamount, o.orderstatus, o.fulfillmentstatus, o.paymentstatus,
           o.genericvehicleloadingid, o.genericprojectid,
           (SELECT COUNT(*) FROM genericcustomerorderitems i WHERE i.genericcustomerorderid = o.genericcustomerorderid),
           (SELECT COALESCE(SUM(i.orderedquantity), 0) FROM genericcustomerorderitems i WHERE i.genericcustomerorderid = o.genericcustomerorderid),
           o.createdby, o.createdat, o.confirmedat,
           (SELECT l.drivername FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = o.genericvehicleloadingid LIMIT 1),
           (SELECT MAX(da.actualdeliverydate) FROM genericdeliveryassignments da
            WHERE da.genericcustomerorderid = o.genericcustomerorderid AND da.postedat IS NOT NULL),
           (SELECT l.loaddate FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = o.genericvehicleloadingid LIMIT 1),
           COALESCE(o.advancepaymentreceived, 0),
           fngenericorder_depositavailable(o.farmid, o.genericcustomerorderid),
           (SELECT COALESCE(SUM(s.totalamount), 0) FROM genericsales s WHERE s.genericcustomerorderid = o.genericcustomerorderid
              AND s.status = 'Approved' AND s.salereversalid IS NULL),
           (SELECT COALESCE(SUM(s.balance), 0) FROM genericsales s WHERE s.genericcustomerorderid = o.genericcustomerorderid
              AND s.status = 'Approved' AND s.salereversalid IS NULL),
           o.taxinclusive,
           (SELECT COUNT(*) FROM genericdeliveryassignments da WHERE da.genericcustomerorderid = o.genericcustomerorderid
              AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL),
           o.deliveryaddress
    FROM genericcustomerorders o
    LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid AND lower(c.farmid) = lower(o.farmid)
    WHERE lower(o.farmid) = lower(p_farmid)
      AND (p_orderstatus IS NULL OR o.orderstatus = p_orderstatus)
      AND (p_customerid IS NULL OR o.genericcustomerid = p_customerid)
      AND (p_fromdate IS NULL OR o.orderdate::date >= p_fromdate)
      AND (p_todate IS NULL OR o.orderdate::date <= p_todate)
    ORDER BY o.orderdate DESC, o.genericcustomerorderid DESC;
$$;

DROP FUNCTION IF EXISTS spgenericcustomerorder_getbyid(text, integer);
CREATE OR REPLACE FUNCTION spgenericcustomerorder_getbyid(p_farmid TEXT, p_id INT)
RETURNS TABLE(genericcustomerorderid INT, farmid TEXT, orderdate TIMESTAMP, genericcustomerid INT, customername VARCHAR,
    orderreference VARCHAR, customerporeference VARCHAR, billingaddress VARCHAR, deliveryaddress VARCHAR, contactperson VARCHAR,
    contactphone VARCHAR, requesteddeliverydate DATE, fulfillmentmethod VARCHAR, deliveryinstructions VARCHAR,
    subtotalamount NUMERIC, discountamount NUMERIC, taxamount NUMERIC, totalamount NUMERIC, advancepaymentamount NUMERIC,
    paymentterms VARCHAR, orderstatus VARCHAR, fulfillmentstatus VARCHAR, paymentstatus VARCHAR, genericvehicleloadingid INT,
    genericdriverid INT, genericrouteid INT, genericprojectid INT, specialinstructions VARCHAR, internalnotes VARCHAR,
    cancelledreason VARCHAR, createdby TEXT, createdat TIMESTAMPTZ, confirmedby TEXT, confirmedat TIMESTAMPTZ,
    advancereceived NUMERIC, depositavailable NUMERIC, fulfilledvalue NUMERIC, salesbalance NUMERIC, taxinclusive BOOLEAN,
    openassignments BIGINT)
LANGUAGE sql STABLE AS $$
    SELECT o.genericcustomerorderid, o.farmid, o.orderdate, o.genericcustomerid, COALESCE(o.customername, c.customername),
           o.orderreference, o.customerporeference, o.billingaddress, o.deliveryaddress, o.contactperson, o.contactphone,
           o.requesteddeliverydate, o.fulfillmentmethod, o.deliveryinstructions, o.subtotalamount, o.discountamount,
           o.taxamount, o.totalamount, o.advancepaymentamount, o.paymentterms, o.orderstatus, o.fulfillmentstatus,
           o.paymentstatus, o.genericvehicleloadingid, o.genericdriverid, o.genericrouteid, o.genericprojectid,
           o.specialinstructions, o.internalnotes, o.cancelledreason, o.createdby, o.createdat, o.confirmedby, o.confirmedat,
           COALESCE(o.advancepaymentreceived, 0),
           fngenericorder_depositavailable(o.farmid, o.genericcustomerorderid),
           (SELECT COALESCE(SUM(s.totalamount), 0) FROM genericsales s WHERE s.genericcustomerorderid = o.genericcustomerorderid
              AND s.status = 'Approved' AND s.salereversalid IS NULL),
           (SELECT COALESCE(SUM(s.balance), 0) FROM genericsales s WHERE s.genericcustomerorderid = o.genericcustomerorderid
              AND s.status = 'Approved' AND s.salereversalid IS NULL),
           o.taxinclusive,
           (SELECT COUNT(*) FROM genericdeliveryassignments da WHERE da.genericcustomerorderid = o.genericcustomerorderid
              AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL)
    FROM genericcustomerorders o
    LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid AND lower(c.farmid) = lower(o.farmid)
    WHERE o.genericcustomerorderid = p_id AND lower(o.farmid) = lower(p_farmid);
$$;

DROP FUNCTION IF EXISTS spgenericcustomerorder_getitems(text, integer);
CREATE OR REPLACE FUNCTION spgenericcustomerorder_getitems(p_farmid TEXT, p_id INT)
RETURNS TABLE(genericcustomerorderitemid INT, genericcustomerorderid INT, itemtype VARCHAR, genericproductid INT, genericserviceid INT,
    description VARCHAR, productname VARCHAR, orderedquantity NUMERIC, salesunit VARCHAR, unitfactor NUMERIC, agreedunitprice NUMERIC,
    discountamount NUMERIC, taxrate NUMERIC, taxamount NUMERIC, linetotal NUMERIC, reservedquantity NUMERIC, assignedquantity NUMERIC,
    loadedquantity NUMERIC, fulfilledquantity NUMERIC, cancelledquantity NUMERIC, remainingquantity NUMERIC, genericprojectid INT,
    notes VARCHAR, unassignedquantity NUMERIC, projectname VARCHAR)
LANGUAGE sql STABLE AS $$
    SELECT i.genericcustomerorderitemid, i.genericcustomerorderid, i.itemtype, i.genericproductid, i.genericserviceid,
           i.description, COALESCE(i.description, p.productname, s.servicename)::varchar, i.orderedquantity, i.salesunit, i.unitfactor,
           i.agreedunitprice, i.discountamount, i.taxrate, i.taxamount, i.linetotal, i.reservedquantity, i.assignedquantity,
           i.loadedquantity, i.fulfilledquantity, i.cancelledquantity,
           GREATEST(i.orderedquantity - i.fulfilledquantity - i.cancelledquantity, 0),
           i.genericprojectid, i.notes,
           GREATEST(i.orderedquantity - i.fulfilledquantity - i.cancelledquantity - i.assignedquantity, 0),
           pr.name::varchar
    FROM genericcustomerorderitems i
    LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid AND lower(p.farmid) = lower(i.farmid)
    LEFT JOIN genericservices s ON s.genericserviceid = i.genericserviceid AND lower(s.farmid) = lower(i.farmid)
    LEFT JOIN genericprojects pr ON pr.genericprojectid = i.genericprojectid
    WHERE i.genericcustomerorderid = p_id AND lower(i.farmid) = lower(p_farmid)
    ORDER BY i.genericcustomerorderitemid;
$$;

DROP FUNCTION IF EXISTS spgenericdeliveryassignment_eligibleorders(text);
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_eligibleorders(p_farmid TEXT)
RETURNS TABLE(genericcustomerorderid INT, customername VARCHAR, orderreference VARCHAR, deliveryaddress VARCHAR,
    contactperson VARCHAR, contactphone VARCHAR, requesteddeliverydate DATE, totalamount NUMERIC, advancepaymentamount NUMERIC,
    orderstatus VARCHAR, fulfillmentstatus VARCHAR, itemcount BIGINT, remainingquantity NUMERIC, existingloadingid INT,
    genericcustomerid INT, depositavailable NUMERIC, reservedquantity NUMERIC, fulfillmentmethod VARCHAR)
LANGUAGE sql STABLE AS $$
    SELECT o.genericcustomerorderid, COALESCE(o.customername, c.customername), o.orderreference, o.deliveryaddress,
           o.contactperson, o.contactphone, o.requesteddeliverydate, o.totalamount, COALESCE(o.advancepaymentreceived, 0),
           o.orderstatus, o.fulfillmentstatus,
           (SELECT COUNT(*) FROM genericcustomerorderitems oi WHERE oi.genericcustomerorderid = o.genericcustomerorderid
              AND oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity > 0),
           x.unassigned, o.genericvehicleloadingid, o.genericcustomerid,
           fngenericorder_depositavailable(o.farmid, o.genericcustomerorderid),
           (SELECT COALESCE(SUM(oi.reservedquantity), 0) FROM genericcustomerorderitems oi WHERE oi.genericcustomerorderid = o.genericcustomerorderid),
           o.fulfillmentmethod
    FROM genericcustomerorders o
    LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid AND lower(c.farmid) = lower(o.farmid)
    CROSS JOIN LATERAL (SELECT COALESCE(SUM(GREATEST(oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity, 0)), 0) AS unassigned
                        FROM genericcustomerorderitems oi WHERE oi.genericcustomerorderid = o.genericcustomerorderid
                          AND oi.itemtype = 'Product') x
    WHERE lower(o.farmid) = lower(p_farmid)
      AND o.orderstatus IN ('Confirmed', 'Processing', 'ReadyToLoad', 'OutForDelivery', 'PartiallyFulfilled')
      AND x.unassigned > 0
    ORDER BY o.requesteddeliverydate NULLS LAST, o.orderdate;
$$;

-- ============================================================ assignments ===

-- Puts (part of) an order on a DRAFT run, by order line. p_items:
-- [{genericCustomerOrderItemId, quantity}] (sales units); NULL = all of what is
-- not yet on a run. Adds the run's 'Order' load lines (base units).
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_assignpartial(p_farmid TEXT, p_loadingid INT, p_orderid INT, p_items JSONB, p_assignedby TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_l RECORD; v_o RECORD; v_assign INT; v_seq INT; v_bad TEXT; v_ai RECORD;
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings WHERE genericvehicleloadingid = p_loadingid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Delivery run not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status <> 'Draft' THEN
        RAISE EXCEPTION 'Orders can only be added to a run before it is loaded (this one is %).', v_l.status USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = p_orderid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_o IS NULL THEN RAISE EXCEPTION 'Order not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_o.orderstatus NOT IN ('Confirmed', 'Processing', 'ReadyToLoad', 'OutForDelivery', 'PartiallyFulfilled') THEN
        RAISE EXCEPTION 'Order % is % — only confirmed orders can go on a run.', COALESCE(v_o.orderreference, '#' || p_orderid), v_o.orderstatus USING ERRCODE = 'P0001';
    END IF;

    CREATE TEMP TABLE IF NOT EXISTS _gda_lines (oiid int, qty numeric) ON COMMIT DROP;
    DELETE FROM _gda_lines;
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        INSERT INTO _gda_lines
        SELECT oi.genericcustomerorderitemid, oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity
        FROM genericcustomerorderitems oi
        WHERE oi.genericcustomerorderid = p_orderid AND oi.itemtype = 'Product'
          AND oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity > 0;
    ELSE
        INSERT INTO _gda_lines
        SELECT COALESCE(x."genericCustomerOrderItemId",
                        (SELECT oi.genericcustomerorderitemid FROM genericcustomerorderitems oi
                         WHERE oi.genericcustomerorderid = p_orderid AND oi.genericproductid = x."genericProductId"
                         ORDER BY oi.genericcustomerorderitemid LIMIT 1)),
               COALESCE(x."quantity", x."assignQuantity")
        FROM jsonb_to_recordset(p_items) AS x("genericCustomerOrderItemId" int, "genericProductId" int, "quantity" numeric, "assignQuantity" numeric)
        WHERE COALESCE(x."quantity", x."assignQuantity", 0) > 0;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM _gda_lines) THEN
        RAISE EXCEPTION 'Nothing of order % is left to send.', COALESCE(v_o.orderreference, '#' || p_orderid) USING ERRCODE = 'P0001';
    END IF;
    SELECT string_agg(COALESCE(oi.description, 'line #' || g.oiid), ', ') INTO v_bad
    FROM _gda_lines g LEFT JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = g.oiid AND oi.genericcustomerorderid = p_orderid
    WHERE oi.genericcustomerorderitemid IS NULL OR oi.itemtype <> 'Product'
       OR g.qty > oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity + 0.0000005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'More than is left to send on order %: %.', COALESCE(v_o.orderreference, '#' || p_orderid), v_bad USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(MAX(deliverysequence), 0) + 1 INTO v_seq FROM genericdeliveryassignments WHERE genericvehicleloadingid = p_loadingid;
    INSERT INTO genericdeliveryassignments (farmid, genericvehicleloadingid, genericcustomerorderid, deliverysequence,
        deliveryaddress, contactperson, contactphone, deliveryinstructions, plannedordervalue, assignedby, assignmentstatus)
    VALUES (v_l.farmid, p_loadingid, p_orderid, v_seq, v_o.deliveryaddress, v_o.contactperson, v_o.contactphone,
            v_o.deliveryinstructions, 0, p_assignedby, 'Assigned')
    RETURNING genericdeliveryassignmentid INTO v_assign;

    INSERT INTO genericdeliveryassignmentitems (genericdeliveryassignmentid, farmid, genericproductid, genericserviceid, productname,
        orderedquantity, assignedquantity, unitprice, genericprojectid, genericcustomerorderitemid, unitfactor)
    SELECT v_assign, v_l.farmid, oi.genericproductid, oi.genericserviceid, COALESCE(oi.description, p.productname),
           oi.orderedquantity, g.qty, oi.agreedunitprice, oi.genericprojectid, oi.genericcustomerorderitemid,
           COALESCE(NULLIF(oi.unitfactor, 0), 1)
    FROM _gda_lines g JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = g.oiid
    LEFT JOIN genericproducts p ON p.genericproductid = oi.genericproductid;

    UPDATE genericdeliveryassignments da SET plannedordervalue = COALESCE((
        SELECT SUM((fngenericorder_linevalue(v_l.farmid, i.genericcustomerorderitemid, i.assignedquantity)).gross)
        FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = v_assign), 0)
    WHERE da.genericdeliveryassignmentid = v_assign;

    -- the run carries the order stock: one 'Order' load line per assignment line (base units)
    FOR v_ai IN SELECT i.*, p.productname AS pname, p.unitofmeasure AS uom FROM genericdeliveryassignmentitems i
                JOIN genericproducts p ON p.genericproductid = i.genericproductid
                WHERE i.genericdeliveryassignmentid = v_assign LOOP
        INSERT INTO genericvehicleloadingitems (genericvehicleloadingid, farmid, genericproductid, productname, quantityloaded, unit,
                                                unitprice, notes, genericprojectid, loadpurpose, genericdeliveryassignmentitemid)
        VALUES (p_loadingid, v_l.farmid, v_ai.genericproductid, v_ai.pname, v_ai.assignedquantity * v_ai.unitfactor, v_ai.uom,
                ROUND(v_ai.unitprice / NULLIF(v_ai.unitfactor, 0), 4),
                left('Order ' || COALESCE(v_o.orderreference, '#' || p_orderid) || ' — ' || COALESCE(v_o.customername, ''), 250),
                v_ai.genericprojectid, 'Order', v_ai.genericdeliveryassignmentitemid);
    END LOOP;
    UPDATE genericvehicleloadings SET
        totalexpectedsales = (SELECT COALESCE(SUM(i.quantityloaded * i.unitprice), 0) FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid),
        deliverytype = CASE WHEN COALESCE(deliverytype, 'DirectSales') = 'DirectSales' THEN
                                 CASE WHEN EXISTS (SELECT 1 FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid AND i.loadpurpose = 'Direct')
                                      THEN 'Mixed' ELSE 'CustomerOrder' END
                            ELSE deliverytype END
    WHERE genericvehicleloadingid = p_loadingid;
    UPDATE genericcustomerorders SET genericvehicleloadingid = p_loadingid, genericdriverid = v_l.genericdriverid,
           genericrouteid = v_l.genericrouteid WHERE genericcustomerorderid = p_orderid;

    PERFORM fngenericorder_refresh(p_farmid, p_orderid);
    PERFORM fngenericorder_syncreservations(p_farmid, p_orderid, FALSE);   -- what is on the run is no longer held in the warehouse
    RETURN v_assign;
END $$;

-- The old whole-order assign (C# AssignOrdersAsync): every remaining line of each order.
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_assign(p_farmid TEXT, p_loadingid INT, p_orderids INT[], p_assignedby TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT; v_n INT := 0;
BEGIN
    FOREACH v_id IN ARRAY COALESCE(p_orderids, ARRAY[]::int[]) LOOP
        PERFORM spgenericdeliveryassignment_assignpartial(p_farmid, p_loadingid, v_id, NULL, p_assignedby);
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END $$;

-- Takes an order off a DRAFT run (its load lines go too).
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_cancel(p_farmid TEXT, p_assignmentid INT, p_cancelledby TEXT, p_releasetodirectsales BOOLEAN DEFAULT FALSE)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_a RECORD; v_status TEXT;
BEGIN
    SELECT * INTO v_a FROM genericdeliveryassignments WHERE genericdeliveryassignmentid = p_assignmentid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_a IS NULL THEN RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001'; END IF;
    SELECT l.status INTO v_status FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = v_a.genericvehicleloadingid FOR UPDATE;
    IF v_status <> 'Draft' THEN
        RAISE EXCEPTION 'The run is already loaded: record this order''s outcome on the run instead (failed / returned).' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericdeliveryassignments SET assignmentstatus = 'Cancelled' WHERE genericdeliveryassignmentid = p_assignmentid;
    DELETE FROM genericvehicleloadingitems li USING genericdeliveryassignmentitems dai
    WHERE li.genericdeliveryassignmentitemid = dai.genericdeliveryassignmentitemid AND dai.genericdeliveryassignmentid = p_assignmentid;
    UPDATE genericvehicleloadings SET totalexpectedsales = (SELECT COALESCE(SUM(i.quantityloaded * i.unitprice), 0)
        FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = v_a.genericvehicleloadingid)
    WHERE genericvehicleloadingid = v_a.genericvehicleloadingid;
    PERFORM fngenericorder_refresh(p_farmid, v_a.genericcustomerorderid);
    PERFORM fngenericorder_syncreservations(p_farmid, v_a.genericcustomerorderid, TRUE);
END $$;

-- Records what happened at one customer's stop (no money is posted until the
-- run is reconciled). p_items: [{genericDeliveryAssignmentItemId,
-- deliveredQuantity, refusedQuantity, damagedQuantity}] in the order's units.
DROP FUNCTION IF EXISTS spgenericdeliveryassignment_fulfill(text, integer, character varying, character varying, character varying, character varying, text, jsonb);
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_fulfill(
    p_farmid TEXT, p_assignmentid INT, p_outcome VARCHAR, p_recipientname VARCHAR, p_recipientcontact VARCHAR,
    p_drivernotes VARCHAR, p_fulfilledby TEXT, p_items JSONB,
    p_failurereason VARCHAR DEFAULT NULL, p_deliverydate TIMESTAMP DEFAULT NULL,
    p_cashpaid NUMERIC DEFAULT 0, p_momopaid NUMERIC DEFAULT 0, p_bankpaid NUMERIC DEFAULT 0
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_a RECORD; v_l RECORD; v_bad TEXT; v_delivered NUMERIC; v_assigned NUMERIC; v_gross NUMERIC; v_paid NUMERIC;
    v_status TEXT; v_outcome TEXT; v_date TIMESTAMP;
BEGIN
    SELECT * INTO v_a FROM genericdeliveryassignments WHERE genericdeliveryassignmentid = p_assignmentid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_a IS NULL THEN RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.assignmentstatus = 'Cancelled' THEN RAISE EXCEPTION 'This order was taken off the run.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.postedat IS NOT NULL THEN
        RAISE EXCEPTION 'This delivery is already reconciled. Reverse the driver return to change it.' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_l FROM genericvehicleloadings WHERE genericvehicleloadingid = v_a.genericvehicleloadingid;
    IF v_l.status <> 'Loaded' THEN
        RAISE EXCEPTION 'Outcomes are recorded once the vehicle is loaded (this run is %).', v_l.status USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericdriverreturns r WHERE r.genericvehicleloadingid = v_l.genericvehicleloadingid AND r.status = 'Approved') THEN
        RAISE EXCEPTION 'This run''s return is already approved.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_cashpaid, 0) < 0 OR COALESCE(p_momopaid, 0) < 0 OR COALESCE(p_bankpaid, 0) < 0 THEN
        RAISE EXCEPTION 'Payments cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    v_date := COALESCE(p_deliverydate, (now() AT TIME ZONE 'utc'));
    IF v_date::date > fncompany_businessdate(p_farmid) THEN
        RAISE EXCEPTION 'A delivery cannot be recorded in the future.' USING ERRCODE = 'P0001';
    END IF;

    CREATE TEMP TABLE IF NOT EXISTS _gdf (iid int, delivered numeric, refused numeric, damaged numeric) ON COMMIT DROP;
    DELETE FROM _gdf;
    INSERT INTO _gdf
    SELECT i.genericdeliveryassignmentitemid, COALESCE(x."deliveredQuantity", 0), COALESCE(x."refusedQuantity", 0), COALESCE(x."damagedQuantity", 0)
    FROM genericdeliveryassignmentitems i
    LEFT JOIN jsonb_to_recordset(COALESCE(p_items, '[]'::jsonb)) AS x("genericDeliveryAssignmentItemId" int, "deliveredQuantity" numeric,
              "refusedQuantity" numeric, "damagedQuantity" numeric) ON x."genericDeliveryAssignmentItemId" = i.genericdeliveryassignmentitemid
    WHERE i.genericdeliveryassignmentid = p_assignmentid;

    SELECT string_agg(i.productname, ', ') INTO v_bad FROM _gdf f JOIN genericdeliveryassignmentitems i ON i.genericdeliveryassignmentitemid = f.iid
    WHERE f.delivered < 0 OR f.refused < 0 OR f.damaged < 0
       OR f.delivered + f.damaged > i.assignedquantity + 0.0000005
       OR f.refused > i.assignedquantity - f.delivered - f.damaged + 0.0000005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Delivered + damaged cannot be more than was sent (and refused is part of what came back): %.', v_bad USING ERRCODE = 'P0001';
    END IF;

    UPDATE genericdeliveryassignmentitems i SET
        deliveredquantity = f.delivered, damagedquantity = f.damaged, refusedquantity = f.refused,
        returnedquantity = i.assignedquantity - f.delivered - f.damaged, loadedquantity = i.assignedquantity
    FROM _gdf f WHERE i.genericdeliveryassignmentitemid = f.iid;

    SELECT COALESCE(SUM(i.deliveredquantity), 0), COALESCE(SUM(i.assignedquantity), 0),
           COALESCE(SUM((fngenericorder_linevalue(p_farmid, i.genericcustomerorderitemid, i.deliveredquantity)).gross), 0)
    INTO v_delivered, v_assigned, v_gross
    FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = p_assignmentid;

    v_paid := COALESCE(p_cashpaid, 0) + COALESCE(p_momopaid, 0) + COALESCE(p_bankpaid, 0);
    IF v_paid > v_gross + 0.004 THEN
        RAISE EXCEPTION 'The customer cannot pay more (%) than what was delivered (%).', v_paid, v_gross USING ERRCODE = 'P0001';
    END IF;

    v_status := CASE WHEN v_delivered >= v_assigned - 0.0000005 THEN 'Delivered'
                     WHEN v_delivered > 0 THEN 'PartiallyDelivered' ELSE 'Failed' END;
    v_outcome := COALESCE(NULLIF(p_outcome, ''), CASE v_status WHEN 'Delivered' THEN 'Full' WHEN 'PartiallyDelivered' THEN 'Partial' ELSE 'Unavailable' END);
    IF v_status = 'Failed' AND NULLIF(btrim(COALESCE(p_failurereason, '')), '') IS NULL AND v_outcome IN ('Full', 'Partial') THEN
        RAISE EXCEPTION 'Nothing was delivered: say why (customer unavailable, refused, wrong address...).' USING ERRCODE = 'P0001';
    END IF;

    UPDATE genericdeliveryassignments SET
        assignmentstatus = v_status, deliveryoutcome = v_outcome, failurereason = NULLIF(btrim(COALESCE(p_failurereason, '')), ''),
        actualdeliveredvalue = v_gross, actualdeliverydate = v_date, recipientname = p_recipientname, recipientcontact = p_recipientcontact,
        drivernotes = p_drivernotes, cashpaid = COALESCE(p_cashpaid, 0), momopaid = COALESCE(p_momopaid, 0), bankpaid = COALESCE(p_bankpaid, 0),
        customerpaymentamount = v_paid,
        paymentmethod = CASE WHEN (CASE WHEN COALESCE(p_cashpaid, 0) > 0 THEN 1 ELSE 0 END + CASE WHEN COALESCE(p_momopaid, 0) > 0 THEN 1 ELSE 0 END
                                   + CASE WHEN COALESCE(p_bankpaid, 0) > 0 THEN 1 ELSE 0 END) > 1 THEN 'Mixed'
                             WHEN COALESCE(p_momopaid, 0) > 0 THEN 'MoMo' WHEN COALESCE(p_bankpaid, 0) > 0 THEN 'Bank'
                             WHEN COALESCE(p_cashpaid, 0) > 0 THEN 'Cash' ELSE 'Credit' END,
        fulfilledby = p_fulfilledby, fulfilledat = now(), outcomerecordedby = p_fulfilledby, outcomerecordedat = now()
    WHERE genericdeliveryassignmentid = p_assignmentid;
END $$;

DROP FUNCTION IF EXISTS spgenericdeliveryassignment_getbyloading(text, integer);
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_getbyloading(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(genericdeliveryassignmentid INT, farmid TEXT, genericvehicleloadingid INT, genericcustomerorderid INT,
    deliverysequence INT, deliveryaddress VARCHAR, contactperson VARCHAR, contactphone VARCHAR, deliveryinstructions VARCHAR,
    assignmentstatus VARCHAR, deliveryoutcome VARCHAR, failurereason VARCHAR, plannedordervalue NUMERIC, actualdeliveredvalue NUMERIC,
    customerpaymentamount NUMERIC, paymentmethod VARCHAR, generatedsaleid INT, customername VARCHAR, orderreference VARCHAR,
    assignedby TEXT, assignedat TIMESTAMPTZ, itemcount BIGINT, totalassignedquantity NUMERIC,
    genericcustomerid INT, cashpaid NUMERIC, momopaid NUMERIC, bankpaid NUMERIC, recipientname VARCHAR, recipientcontact VARCHAR,
    drivernotes VARCHAR, actualdeliverydate TIMESTAMPTZ, outcomerecordedat TIMESTAMPTZ, outcomerecordedby TEXT, postedat TIMESTAMPTZ,
    genericdriverreturnid INT, depositavailable NUMERIC, specialinstructions VARCHAR, requesteddeliverydate DATE)
LANGUAGE sql STABLE AS $$
    SELECT da.genericdeliveryassignmentid, da.farmid, da.genericvehicleloadingid, da.genericcustomerorderid, da.deliverysequence,
           da.deliveryaddress, da.contactperson, da.contactphone, da.deliveryinstructions, da.assignmentstatus, da.deliveryoutcome,
           da.failurereason, da.plannedordervalue, COALESCE(da.actualdeliveredvalue, 0), COALESCE(da.customerpaymentamount, 0),
           da.paymentmethod, da.generatedsaleid, COALESCE(o.customername, c.customername), o.orderreference, da.assignedby, da.assignedat,
           (SELECT COUNT(*) FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = da.genericdeliveryassignmentid),
           (SELECT COALESCE(SUM(i.assignedquantity), 0) FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = da.genericdeliveryassignmentid),
           o.genericcustomerid, da.cashpaid, da.momopaid, da.bankpaid, da.recipientname, da.recipientcontact, da.drivernotes,
           da.actualdeliverydate, da.outcomerecordedat, da.outcomerecordedby, da.postedat, da.genericdriverreturnid,
           fngenericorder_depositavailable(da.farmid, da.genericcustomerorderid), o.specialinstructions, o.requesteddeliverydate
    FROM genericdeliveryassignments da
    JOIN genericcustomerorders o ON o.genericcustomerorderid = da.genericcustomerorderid
    LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid AND lower(c.farmid) = lower(o.farmid)
    WHERE da.genericvehicleloadingid = p_loadingid AND lower(da.farmid) = lower(p_farmid)
    ORDER BY da.deliverysequence, da.genericdeliveryassignmentid;
$$;

DROP FUNCTION IF EXISTS spgenericdeliveryassignment_getitems(text, integer);
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_getitems(p_farmid TEXT, p_assignmentid INT)
RETURNS TABLE(genericdeliveryassignmentitemid INT, genericdeliveryassignmentid INT, genericproductid INT, genericserviceid INT,
    productname VARCHAR, assignedquantity NUMERIC, loadedquantity NUMERIC, deliveredquantity NUMERIC, returnedquantity NUMERIC,
    damagedquantity NUMERIC, unitprice NUMERIC, genericprojectid INT, notes VARCHAR,
    genericcustomerorderitemid INT, unitfactor NUMERIC, salesunit VARCHAR, refusedquantity NUMERIC, orderedquantity NUMERIC,
    taxrate NUMERIC, projectname VARCHAR, deliveredgross NUMERIC, assignedgross NUMERIC)
LANGUAGE sql STABLE AS $$
    SELECT i.genericdeliveryassignmentitemid, i.genericdeliveryassignmentid, i.genericproductid, i.genericserviceid,
           COALESCE(i.productname, p.productname), i.assignedquantity, i.loadedquantity, i.deliveredquantity, i.returnedquantity,
           i.damagedquantity, i.unitprice, i.genericprojectid, i.notes, i.genericcustomerorderitemid, i.unitfactor,
           oi.salesunit, i.refusedquantity, i.orderedquantity, oi.taxrate, pr.name::varchar,
           (fngenericorder_linevalue(i.farmid, i.genericcustomerorderitemid, i.deliveredquantity)).gross,
           (fngenericorder_linevalue(i.farmid, i.genericcustomerorderitemid, i.assignedquantity)).gross
    FROM genericdeliveryassignmentitems i
    LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid AND lower(p.farmid) = lower(i.farmid)
    LEFT JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = i.genericcustomerorderitemid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = i.genericprojectid
    WHERE i.genericdeliveryassignmentid = p_assignmentid AND lower(i.farmid) = lower(p_farmid)
    ORDER BY i.genericdeliveryassignmentitemid;
$$;

-- Vehicle stock per product / project: order stock vs free direct stock (base units).
DROP FUNCTION IF EXISTS fngenericdelivery_vehiclestockbreakdown(text, integer);
CREATE OR REPLACE FUNCTION fngenericdelivery_vehiclestockbreakdown(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(genericproductid INT, productname VARCHAR, totalloaded NUMERIC, committedtoorders NUMERIC, availablefordirectsales NUMERIC,
              genericprojectid INT, projectname VARCHAR)
LANGUAGE sql STABLE AS $$
    SELECT li.genericproductid, COALESCE(MAX(p.productname), 'Product #' || li.genericproductid)::varchar,
           SUM(li.quantityloaded),
           SUM(li.quantityloaded) FILTER (WHERE li.loadpurpose = 'Order'),
           COALESCE(SUM(li.quantityloaded) FILTER (WHERE li.loadpurpose <> 'Order'), 0),
           li.genericprojectid, MAX(pr.name)::varchar
    FROM genericvehicleloadingitems li
    LEFT JOIN genericproducts p ON p.genericproductid = li.genericproductid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = li.genericprojectid
    WHERE li.genericvehicleloadingid = p_loadingid AND lower(li.farmid) = lower(p_farmid)
    GROUP BY li.genericproductid, li.genericprojectid
    ORDER BY 2;
$$;

-- ================================================================ loadings ===

DROP FUNCTION IF EXISTS spgenericvehicleloading_getitems(text, integer);
CREATE OR REPLACE FUNCTION spgenericvehicleloading_getitems(p_farmid TEXT, p_id INT)
RETURNS TABLE(genericvehicleloadingitemid INT, genericvehicleloadingid INT, farmid TEXT, genericproductid INT, productname VARCHAR,
    quantityloaded NUMERIC, unit VARCHAR, unitprice NUMERIC, expectedamount NUMERIC, notes VARCHAR,
    genericprojectid INT, projectname VARCHAR, loadpurpose VARCHAR, genericdeliveryassignmentitemid INT)
LANGUAGE sql STABLE AS $$
    SELECT i.genericvehicleloadingitemid, i.genericvehicleloadingid, i.farmid, i.genericproductid,
           COALESCE(i.productname, p.productname), i.quantityloaded, i.unit, i.unitprice,
           COALESCE(i.quantityloaded * i.unitprice, 0), i.notes, i.genericprojectid, pr.name::varchar, i.loadpurpose,
           i.genericdeliveryassignmentitemid
    FROM genericvehicleloadingitems i
    LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = i.genericprojectid
    WHERE i.genericvehicleloadingid = p_id AND lower(i.farmid) = lower(p_farmid)
    ORDER BY CASE WHEN i.loadpurpose = 'Order' THEN 0 ELSE 1 END, i.genericvehicleloadingitemid;
$$;

-- Approve (load the vehicle): each line leaves stock with its project scope;
-- stock promised to OTHER customer orders cannot be loaded.
CREATE OR REPLACE FUNCTION spgenericvehicleloading_approve(p_farmid TEXT, p_id INT, p_approvedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_l RECORD; v_bad TEXT; v_i RECORD; v_mid INT;
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = p_id AND lower(l.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status <> 'Draft' THEN RAISE EXCEPTION 'Loading can only be approved from Draft status.' USING ERRCODE = 'P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id) THEN
        RAISE EXCEPTION 'Nothing is on this load.' USING ERRCODE = 'P0001';
    END IF;
    IF v_l.loaddate::date > fncompany_businessdate(p_farmid) THEN
        RAISE EXCEPTION 'A vehicle cannot be loaded in the future: change the load date first.' USING ERRCODE = 'P0001';
    END IF;

    PERFORM 1 FROM genericproducts p WHERE p.genericproductid IN (SELECT genericproductid FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id)
    ORDER BY p.genericproductid FOR UPDATE;
    SELECT string_agg(x.pname || ' (needs ' || trim(to_char(x.qty, 'FM999999990.###')) || ', free ' || trim(to_char(GREATEST(a.availablestock, 0), 'FM999999990.###'))
                      || CASE WHEN a.totalreserved > 0 THEN ', ' || trim(to_char(a.totalreserved, 'FM999999990.###')) || ' promised to customer orders' ELSE '' END || ')', ', ')
    INTO v_bad
    FROM (SELECT i.genericproductid, MAX(p.productname) AS pname, SUM(i.quantityloaded) AS qty
          FROM genericvehicleloadingitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid
          WHERE i.genericvehicleloadingid = p_id AND p.trackinventory = TRUE GROUP BY i.genericproductid) x
    CROSS JOIN LATERAL fngenericinventory_availablestock(p_farmid, x.genericproductid) a
    WHERE a.availablestock < x.qty - 0.0000005;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Not enough stock to load: %.', v_bad USING ERRCODE = 'P0001'; END IF;

    FOR v_i IN SELECT i.* FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_id ORDER BY i.genericvehicleloadingitemid LOOP
        v_mid := fngenericdelivery_takeout(p_farmid, p_id, v_i.genericproductid, v_i.genericprojectid, v_i.quantityloaded,
                     v_l.loaddate, 'Loaded onto vehicle — Loading #' || p_id || CASE WHEN v_i.loadpurpose = 'Order' THEN ' (customer order)' ELSE '' END,
                     p_approvedby);
        UPDATE genericvehicleloadingitems SET transferoutmovementid = v_mid WHERE genericvehicleloadingitemid = v_i.genericvehicleloadingitemid;
    END LOOP;

    UPDATE genericvehicleloadings SET status = 'Loaded', approvedby = p_approvedby, approvedat = now() WHERE genericvehicleloadingid = p_id;
    UPDATE genericdeliveryassignments SET assignmentstatus = 'Loaded'
    WHERE genericvehicleloadingid = p_id AND assignmentstatus = 'Assigned';
    UPDATE genericdeliveryassignmentitems i SET loadedquantity = i.assignedquantity
    FROM genericdeliveryassignments da WHERE da.genericdeliveryassignmentid = i.genericdeliveryassignmentid AND da.genericvehicleloadingid = p_id;
    PERFORM fngenericorder_refresh(p_farmid, x.genericcustomerorderid)
    FROM (SELECT DISTINCT genericcustomerorderid FROM genericdeliveryassignments WHERE genericvehicleloadingid = p_id AND assignmentstatus <> 'Cancelled') x;
END $$;

-- One call for the Load dialog: header + direct lines + orders (+ approve).
-- p_items  (direct): [{genericProductId, productName, quantityLoaded, unit, unitPrice, notes, genericProjectId}]
-- p_orders         : [{genericCustomerOrderId, items: [{genericCustomerOrderItemId, quantity}] | null}]
CREATE OR REPLACE FUNCTION spgenericvehicleloading_createwithorders(
    p_farmid TEXT, p_loaddate TIMESTAMP, p_genericvehicleid INT, p_genericdriverid INT, p_genericrouteid INT,
    p_driverassistantname VARCHAR, p_openingcash NUMERIC, p_notes VARCHAR, p_createdby TEXT,
    p_deliverytype VARCHAR, p_items JSONB, p_orders JSONB, p_approve BOOLEAN DEFAULT TRUE
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_type TEXT := COALESCE(NULLIF(p_deliverytype, ''), 'DirectSales');
    v_hasitems BOOLEAN := p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0;
    v_hasorders BOOLEAN := p_orders IS NOT NULL AND jsonb_typeof(p_orders) = 'array' AND jsonb_array_length(p_orders) > 0;
    v_id INT; v_o JSONB;
BEGIN
    IF v_type NOT IN ('DirectSales', 'CustomerOrder', 'Mixed') THEN
        RAISE EXCEPTION 'Delivery type must be DirectSales, CustomerOrder or Mixed.' USING ERRCODE = 'P0001';
    END IF;
    IF v_type = 'DirectSales' AND v_hasorders THEN RAISE EXCEPTION 'A direct-sales run carries no customer orders: choose Mixed.' USING ERRCODE = 'P0001'; END IF;
    IF v_type IN ('CustomerOrder', 'Mixed') AND NOT v_hasorders THEN RAISE EXCEPTION 'Pick at least one customer order.' USING ERRCODE = 'P0001'; END IF;
    IF v_type = 'CustomerOrder' AND v_hasitems THEN RAISE EXCEPTION 'Extra stock for direct sales needs a Mixed run.' USING ERRCODE = 'P0001'; END IF;
    IF v_type <> 'CustomerOrder' AND NOT v_hasitems AND v_type = 'DirectSales' THEN RAISE EXCEPTION 'Add at least one product to load.' USING ERRCODE = 'P0001'; END IF;
    IF p_genericdriverid IS NULL OR p_genericvehicleid IS NULL THEN RAISE EXCEPTION 'Choose the driver and the vehicle.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(p_openingcash, 0) < 0 THEN RAISE EXCEPTION 'Opening cash cannot be negative.' USING ERRCODE = 'P0001'; END IF;
    IF v_hasitems AND EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "quantityLoaded" numeric, "unitPrice" numeric)
                              WHERE it."genericProductId" IS NULL OR COALESCE(it."quantityLoaded", 0) <= 0 OR COALESCE(it."unitPrice", 0) < 0) THEN
        RAISE EXCEPTION 'Each direct-sale line needs a product, a quantity above 0 and no negative price.' USING ERRCODE = 'P0001';
    END IF;
    IF v_hasitems AND EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "genericProjectId" int)
                              GROUP BY it."genericProductId", it."genericProjectId" HAVING COUNT(*) > 1) THEN
        RAISE EXCEPTION 'Each product (per project) can only appear once in the direct-sale lines.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericvehicleloadings l WHERE lower(l.farmid) = lower(p_farmid) AND l.status IN ('Draft', 'Loaded')
               AND (l.genericdriverid = p_genericdriverid OR l.genericvehicleid = p_genericvehicleid)
               AND l.createdat > now() - interval '3 seconds' AND l.createdby IS NOT DISTINCT FROM p_createdby) THEN
        RAISE EXCEPTION 'This run was just saved — refresh instead of saving it again.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO genericvehicleloadings (farmid, loaddate, genericvehicleid, genericdriverid, genericrouteid, driverassistantname,
        openingcashwithdriver, totalexpectedsales, notes, createdby, drivername, vehiclename, routename, vehicleregistration, deliverytype)
    SELECT p_farmid, COALESCE(p_loaddate, (now() AT TIME ZONE 'utc')), p_genericvehicleid, p_genericdriverid, p_genericrouteid,
           p_driverassistantname, COALESCE(p_openingcash, 0), 0, p_notes, p_createdby,
           (SELECT d.drivername FROM genericdrivers d WHERE d.genericdriverid = p_genericdriverid),
           (SELECT v.vehiclename FROM genericvehicles v WHERE v.genericvehicleid = p_genericvehicleid),
           (SELECT r.routename FROM genericroutes r WHERE r.genericrouteid = p_genericrouteid),
           (SELECT v.registrationnumber FROM genericvehicles v WHERE v.genericvehicleid = p_genericvehicleid),
           v_type
    RETURNING genericvehicleloadingid INTO v_id;

    IF v_hasitems THEN
        INSERT INTO genericvehicleloadingitems (genericvehicleloadingid, farmid, genericproductid, productname, quantityloaded, unit, unitprice, notes,
                                                genericprojectid, loadpurpose)
        SELECT v_id, p_farmid, it."genericProductId", COALESCE(it."productName", p.productname), it."quantityLoaded",
               COALESCE(it."unit", p.unitofmeasure), COALESCE(it."unitPrice", 0), it."notes", it."genericProjectId", 'Direct'
        FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "productName" text, "quantityLoaded" numeric, "unit" text,
                                               "unitPrice" numeric, "notes" text, "genericProjectId" int)
        JOIN genericproducts p ON p.genericproductid = it."genericProductId" AND lower(p.farmid) = lower(p_farmid);
    END IF;

    IF v_hasorders THEN
        FOR v_o IN SELECT * FROM jsonb_array_elements(p_orders) LOOP
            PERFORM spgenericdeliveryassignment_assignpartial(p_farmid, v_id, (v_o->>'genericCustomerOrderId')::int,
                CASE WHEN jsonb_typeof(v_o->'items') = 'array' THEN v_o->'items' END, p_createdby);
        END LOOP;
    END IF;

    UPDATE genericvehicleloadings SET deliverytype = v_type,
           totalexpectedsales = (SELECT COALESCE(SUM(i.quantityloaded * i.unitprice), 0) FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = v_id)
    WHERE genericvehicleloadingid = v_id;

    IF COALESCE(p_approve, TRUE) THEN
        PERFORM spgenericvehicleloading_approve(p_farmid, v_id, p_createdby);
    END IF;
    RETURN v_id;
END $$;

-- Void: stock goes back on the layers it came from; orders come off the run.
CREATE OR REPLACE FUNCTION spgenericvehicleloading_void(p_farmid TEXT, p_id INT, p_voidedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_l RECORD; v_i RECORD; v_o RECORD; v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = p_id AND lower(l.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status NOT IN ('Draft', 'Loaded') THEN
        RAISE EXCEPTION 'Only Draft or Loaded deliveries can be voided (this one is %).', v_l.status USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericdriverreturns r WHERE r.genericvehicleloadingid = p_id AND r.status IN ('Draft', 'Approved')) THEN
        RAISE EXCEPTION 'This delivery already has a driver return. Cancel the return first, then void the delivery.' USING ERRCODE = 'P0001';
    END IF;

    IF v_l.status = 'Loaded' THEN
        FOR v_i IN SELECT genericproductid, genericprojectid, SUM(quantityloaded) AS qty FROM genericvehicleloadingitems
                   WHERE genericvehicleloadingid = p_id GROUP BY 1, 2 LOOP
            PERFORM fngenericdelivery_putback(p_farmid, p_id, v_i.genericproductid, v_i.genericprojectid, v_i.qty, 'TransferIn', v_now,
                'Void loading — stock restored — Loading #' || p_id, p_voidedby, NULL);
        END LOOP;
    END IF;

    UPDATE genericdeliveryassignments SET assignmentstatus = 'Cancelled'
    WHERE genericvehicleloadingid = p_id AND assignmentstatus <> 'Cancelled' AND postedat IS NULL;
    UPDATE genericvehicleloadings SET status = 'Cancelled', voidedby = p_voidedby, voidedat = now() WHERE genericvehicleloadingid = p_id;
    FOR v_o IN SELECT DISTINCT genericcustomerorderid AS oid FROM genericdeliveryassignments WHERE genericvehicleloadingid = p_id LOOP
        PERFORM fngenericorder_refresh(p_farmid, v_o.oid);
        PERFORM fngenericorder_syncreservations(p_farmid, v_o.oid, TRUE);
    END LOOP;
END $$;

-- Reload / edit: header always; the DIRECT lines when p_items is given (the
-- customer-order lines stay as they are).
CREATE OR REPLACE FUNCTION spgenericvehicleloading_reload(
    p_farmid TEXT, p_id INT, p_items JSONB, p_openingcash DECIMAL, p_notes VARCHAR, p_by TEXT,
    p_genericdriverid INT DEFAULT NULL, p_genericvehicleid INT DEFAULT NULL, p_genericrouteid INT DEFAULT NULL,
    p_driverassistantname VARCHAR DEFAULT NULL, p_loaddate TIMESTAMP DEFAULT NULL
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_l RECORD; v_i RECORD; v_mid INT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_newitems BOOLEAN := p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array';
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = p_id AND lower(l.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Loading not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status NOT IN ('Draft', 'Loaded') THEN
        RAISE EXCEPTION 'Only Draft or Loaded deliveries can be edited (this one is %).', v_l.status USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_loaddate, v_l.loaddate)::date > fncompany_businessdate(p_farmid) AND v_l.status = 'Loaded' THEN
        RAISE EXCEPTION 'A loaded run cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;

    IF v_newitems THEN
        IF jsonb_array_length(p_items) = 0 AND NOT EXISTS (SELECT 1 FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id AND loadpurpose = 'Order') THEN
            RAISE EXCEPTION 'Add at least one product to load.' USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "quantityLoaded" numeric)
                   WHERE it."genericProductId" IS NULL OR COALESCE(it."quantityLoaded", 0) <= 0) THEN
            RAISE EXCEPTION 'Each line needs a product and a quantity above 0.' USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "genericProjectId" int)
                   GROUP BY 1, 2 HAVING COUNT(*) > 1) THEN
            RAISE EXCEPTION 'Each product (per project) can only appear once per load.' USING ERRCODE = 'P0001';
        END IF;

        IF v_l.status = 'Loaded' THEN
            FOR v_i IN SELECT genericproductid, genericprojectid, SUM(quantityloaded) AS qty FROM genericvehicleloadingitems
                       WHERE genericvehicleloadingid = p_id AND loadpurpose = 'Direct' GROUP BY 1, 2 LOOP
                PERFORM fngenericdelivery_putback(p_farmid, p_id, v_i.genericproductid, v_i.genericprojectid, v_i.qty, 'TransferIn', v_now,
                    'Loading #' || p_id || ' edited — previous load put back', p_by, 'Direct');
            END LOOP;
        END IF;

        DELETE FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id AND loadpurpose = 'Direct';
        INSERT INTO genericvehicleloadingitems (genericvehicleloadingid, farmid, genericproductid, productname, quantityloaded, unit, unitprice, notes,
                                                genericprojectid, loadpurpose)
        SELECT p_id, v_l.farmid, it."genericProductId", COALESCE(it."productName", p.productname), it."quantityLoaded",
               COALESCE(it."unit", p.unitofmeasure), COALESCE(it."unitPrice", 0), it."notes", it."genericProjectId", 'Direct'
        FROM jsonb_to_recordset(p_items) AS it("genericProductId" int, "productName" text, "quantityLoaded" numeric, "unit" text,
                                               "unitPrice" numeric, "notes" text, "genericProjectId" int)
        JOIN genericproducts p ON p.genericproductid = it."genericProductId" AND lower(p.farmid) = lower(p_farmid);

        IF v_l.status = 'Loaded' THEN
            PERFORM 1 FROM genericproducts p WHERE p.genericproductid IN (SELECT genericproductid FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id)
            ORDER BY p.genericproductid FOR UPDATE;
            IF EXISTS (SELECT 1 FROM (SELECT genericproductid, SUM(quantityloaded) qty FROM genericvehicleloadingitems
                                      WHERE genericvehicleloadingid = p_id AND loadpurpose = 'Direct' GROUP BY 1) x
                       JOIN genericproducts p ON p.genericproductid = x.genericproductid AND p.trackinventory
                       CROSS JOIN LATERAL fngenericinventory_availablestock(p_farmid, x.genericproductid) a
                       WHERE a.availablestock < x.qty - 0.0000005) THEN
                RAISE EXCEPTION 'Not enough free stock for the new load (stock promised to customer orders is kept for them).' USING ERRCODE = 'P0001';
            END IF;
            FOR v_i IN SELECT * FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id AND loadpurpose = 'Direct' LOOP
                v_mid := fngenericdelivery_takeout(p_farmid, p_id, v_i.genericproductid, v_i.genericprojectid, v_i.quantityloaded, v_now,
                             'Loaded onto vehicle — Loading #' || p_id || ' (edited)', p_by);
                UPDATE genericvehicleloadingitems SET transferoutmovementid = v_mid WHERE genericvehicleloadingitemid = v_i.genericvehicleloadingitemid;
            END LOOP;
        END IF;

        -- a Draft return follows the new loaded quantities / prices
        UPDATE genericdriverreturnitems ri SET quantityloaded = x.qty, unitprice = x.price
        FROM genericdriverreturns r,
             (SELECT genericproductid, genericprojectid, SUM(quantityloaded) qty,
                     MAX(unitprice) FILTER (WHERE loadpurpose = 'Direct') price
              FROM genericvehicleloadingitems WHERE genericvehicleloadingid = p_id GROUP BY 1, 2) x
        WHERE ri.genericdriverreturnid = r.genericdriverreturnid AND r.genericvehicleloadingid = p_id AND r.status = 'Draft'
          AND x.genericproductid = ri.genericproductid AND x.genericprojectid IS NOT DISTINCT FROM ri.genericprojectid;
    END IF;

    UPDATE genericvehicleloadings l SET
        genericdriverid = COALESCE(p_genericdriverid, l.genericdriverid), genericvehicleid = COALESCE(p_genericvehicleid, l.genericvehicleid),
        genericrouteid = COALESCE(p_genericrouteid, l.genericrouteid), driverassistantname = COALESCE(p_driverassistantname, l.driverassistantname),
        loaddate = COALESCE(p_loaddate, l.loaddate), openingcashwithdriver = COALESCE(p_openingcash, l.openingcashwithdriver),
        notes = COALESCE(p_notes, l.notes),
        totalexpectedsales = (SELECT COALESCE(SUM(i.quantityloaded * i.unitprice), 0) FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_id),
        deliverytype = CASE WHEN EXISTS (SELECT 1 FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_id AND i.loadpurpose = 'Order')
                            THEN CASE WHEN EXISTS (SELECT 1 FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_id AND i.loadpurpose = 'Direct')
                                      THEN 'Mixed' ELSE 'CustomerOrder' END
                            ELSE 'DirectSales' END
    WHERE l.genericvehicleloadingid = p_id;
    UPDATE genericvehicleloadings l SET
        drivername = (SELECT d.drivername FROM genericdrivers d WHERE d.genericdriverid = l.genericdriverid),
        vehiclename = (SELECT v.vehiclename FROM genericvehicles v WHERE v.genericvehicleid = l.genericvehicleid),
        vehicleregistration = (SELECT v.registrationnumber FROM genericvehicles v WHERE v.genericvehicleid = l.genericvehicleid),
        routename = (SELECT r.routename FROM genericroutes r WHERE r.genericrouteid = l.genericrouteid)
    WHERE l.genericvehicleloadingid = p_id;
END $$;

-- =========================================================== sale posting ===

-- One delivery sale through the normal sale path.
-- p_lines: [{itemType, genericProductId, genericServiceId, genericProjectId, description, quantity, saleUnit, unitFactor,
--            unitPrice, discountAmount, taxMode, taxRate, taxAmount, taxInclusive, purpose}]
--   quantity is in the sale unit; purpose 'Order' / 'Direct' picks which load lines the stock is put back from.
CREATE OR REPLACE FUNCTION fngenericdelivery_postnormalsale(
    p_farmid TEXT, p_loadingid INT, p_returnid INT, p_customerid INT, p_date TIMESTAMP, p_lines JSONB,
    p_cash NUMERIC, p_momo NUMERIC, p_bank NUMERIC, p_orderid INT, p_assignmentid INT,
    p_headerdiscount NUMERIC, p_taxinclusive BOOLEAN, p_note TEXT, p_by TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_now   TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_cust  INT := COALESCE(p_customerid, fngenericcustomer_ensuredefault(p_farmid, 'GeneralDelivery'));
    v_items JSONB; v_tax NUMERIC; v_saleid INT; v_g RECORD; v_it RECORD; v_ln JSONB;
    v_bal NUMERIC; v_take NUMERIC; v_extra NUMERIC; v_acc INT; v_payid INT; v_cbal NUMERIC; v_abal NUMERIC; m RECORD;
BEGIN
    IF p_lines IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_lines) e WHERE COALESCE((e->>'quantity')::numeric, 0) > 0) THEN
        RETURN NULL;
    END IF;

    -- 1. the goods come off the vehicle into the warehouse ledger on their own layers ...
    FOR v_g IN
        SELECT (e->>'genericProductId')::int AS pid, NULLIF(e->>'genericProjectId', '')::int AS proj, COALESCE(e->>'purpose', 'Direct') AS purpose,
               SUM((e->>'quantity')::numeric * COALESCE(NULLIF((e->>'unitFactor')::numeric, 0), 1)) AS qty
        FROM jsonb_array_elements(p_lines) e
        WHERE COALESCE(e->>'itemType', 'Product') = 'Product' AND (e->>'genericProductId') IS NOT NULL AND COALESCE((e->>'quantity')::numeric, 0) > 0
        GROUP BY 1, 2, 3
    LOOP
        PERFORM fngenericdelivery_putback(p_farmid, p_loadingid, v_g.pid, v_g.proj, v_g.qty, 'TransferIn', p_date,
            'Delivery #' || p_loadingid || ' — sold (return #' || p_returnid || ')', p_by, v_g.purpose);
    END LOOP;

    -- 2. ... and are sold from it by a normal sale (stock out, cost of goods, tax, customer ledger)
    SELECT jsonb_agg(jsonb_build_object(
               'itemtype', COALESCE(e->>'itemType', 'Product'), 'genericproductid', NULLIF(e->>'genericProductId', '')::int,
               'genericserviceid', NULLIF(e->>'genericServiceId', '')::int,
               'description', COALESCE(NULLIF(e->>'description', ''), p.productname),
               'quantity', (e->>'quantity')::numeric, 'unitprice', COALESCE((e->>'unitPrice')::numeric, 0),
               'discountamount', COALESCE((e->>'discountAmount')::numeric, 0), 'costamount', p.costprice,
               'notes', 'dl:' || n, 'saleunit', NULLIF(e->>'saleUnit', ''),
               'unitfactor', COALESCE(NULLIF((e->>'unitFactor')::numeric, 0), 1),
               'taxmode', NULLIF(e->>'taxMode', ''), 'taxrate', NULLIF(e->>'taxRate', '')::numeric,
               'taxamount', NULLIF(e->>'taxAmount', '')::numeric, 'taxinclusive', NULLIF(e->>'taxInclusive', '')::boolean) ORDER BY n),
           COALESCE(SUM(COALESCE((e->>'taxAmount')::numeric, 0)), 0)
    INTO v_items, v_tax
    FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(e, n)
    LEFT JOIN genericproducts p ON p.genericproductid = NULLIF(e->>'genericProductId', '')::int
    WHERE COALESCE((e->>'quantity')::numeric, 0) > 0;

    v_saleid := spgenericsale_insert(p_farmid, p_date, v_cust, NULL, 'DeliverySale', 'Delivery', NULL,
                    GREATEST(COALESCE(p_headerdiscount, 0), 0), v_tax, 0, NULL, NULL, NULL, left(p_note, 500), p_by, v_items, 0, p_taxinclusive);

    IF public.fngenericproject_enabled(p_farmid) THEN
        FOR v_it IN SELECT i.genericsaleitemid, substring(i.notes FROM 4)::int AS n FROM genericsaleitems i
                    WHERE i.genericsaleid = v_saleid AND i.notes LIKE 'dl:%' LOOP
            SELECT e INTO v_ln FROM jsonb_array_elements(p_lines) WITH ORDINALITY AS t(e, n) WHERE t.n = v_it.n;
            IF NULLIF(v_ln->>'genericProjectId', '') IS NOT NULL THEN
                PERFORM spgenericproject_allocate(p_farmid, 'SaleLine', v_saleid, v_it.genericsaleitemid,
                    jsonb_build_array(jsonb_build_object('projectId', (v_ln->>'genericProjectId')::int, 'share', 1)),
                    'Delivery sale', p_by);
            END IF;
        END LOOP;
    END IF;
    UPDATE genericsaleitems SET notes = NULL WHERE genericsaleid = v_saleid AND notes LIKE 'dl:%';
    UPDATE genericsales SET genericdriverreturnid = p_returnid, genericcustomerorderid = p_orderid, genericdeliveryassignmentid = p_assignmentid
    WHERE genericsaleid = v_saleid;

    PERFORM spgenericsale_approve(v_saleid, p_farmid, p_by);

    -- 3. the order's deposit first (no new money), then what was paid on delivery
    IF p_orderid IS NOT NULL THEN
        PERFORM fngenericorder_applydeposit(p_farmid, p_orderid, v_saleid, p_date, p_by);
    END IF;

    FOR m IN SELECT * FROM (VALUES (1, 'Cash', COALESCE(p_cash, 0)), (2, 'MoMo', COALESCE(p_momo, 0)), (3, 'Bank', COALESCE(p_bank, 0))) v(o, method, amount)
             WHERE v.amount > 0 ORDER BY v.o LOOP
        v_acc := fngenericdelivery_cashaccount(p_farmid, m.method);
        IF v_acc IS NULL THEN
            RAISE EXCEPTION 'Add an active cash account first: delivery collections need an account to go into.' USING ERRCODE = 'P0001';
        END IF;
        SELECT GREATEST(s.balance, 0) INTO v_bal FROM genericsales s WHERE s.genericsaleid = v_saleid FOR UPDATE;
        v_take := LEAST(m.amount, v_bal);
        v_extra := m.amount - v_take;
        IF v_take > 0 THEN
            INSERT INTO genericcustomerpayments (farmid, genericcustomerid, paymentdate, amount, paymentmethod, genericcashaccountid,
                                                 linkedsaleid, status, notes, createdby, approvedby, approvedat, createdat, sourcetype,
                                                 paymentgroupid, genericcustomerorderid)
            VALUES (p_farmid, v_cust, p_date, v_take, m.method, v_acc, v_saleid, 'Approved',
                    'Delivery return #' || p_returnid || ' — payment on sale #' || v_saleid, p_by, p_by, v_now, v_now, 'DeliveryReturn',
                    gen_random_uuid(), NULL)
            RETURNING genericcustomerpaymentid INTO v_payid;
            SELECT c.currentbalance - v_take INTO v_cbal FROM genericcustomers c WHERE c.genericcustomerid = v_cust FOR UPDATE;
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, paymentid,
                                               debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, v_cust, p_date, 'PaymentCredit', v_payid, 0, v_take, v_cbal,
                    'Payment on sale #' || v_saleid || ' (delivery return #' || p_returnid || ')', p_by);
            UPDATE genericcustomers SET currentbalance = v_cbal, updatedat = v_now WHERE genericcustomerid = v_cust;
            SELECT ca.currentbalance + v_take INTO v_abal FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_acc FOR UPDATE;
            INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                 amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
            VALUES (p_farmid, v_acc, p_date, 'CashIn', 'CustomerPayment', v_payid, v_take, v_abal,
                    m.method || ' collected on delivery — sale #' || v_saleid || ', return #' || p_returnid, p_by, p_by, v_now);
            UPDATE genericcashaccounts SET currentbalance = v_abal, updatedat = v_now WHERE genericcashaccountid = v_acc;
            UPDATE genericsales SET amountpaid = amountpaid + v_take, balance = GREATEST(balance - v_take, 0),
                   paymentstatus = CASE WHEN balance - v_take <= 0.004 THEN 'Paid' ELSE 'Partial' END, updatedat = v_now
            WHERE genericsaleid = v_saleid;
        END IF;
        IF v_extra > 0.004 THEN
            -- more than the sale: kept as the customer's credit (recorded once)
            PERFORM spgenericcustomerpayment_record(p_farmid, v_cust, v_extra, '[]'::jsonb, m.method, p_date, v_acc, NULL,
                'Paid over the sale on delivery return #' || p_returnid || ' (sale #' || v_saleid || ')', 'DeliveryReturn', p_by);
        END IF;
    END LOOP;
    RETURN v_saleid;
END $$;

-- ========================================================== driver return ===

DROP FUNCTION IF EXISTS spgenericdriverreturn_getitems(text, integer);
CREATE OR REPLACE FUNCTION spgenericdriverreturn_getitems(p_farmid TEXT, p_id INT)
RETURNS TABLE(genericdriverreturnitemid INT, genericdriverreturnid INT, genericproductid INT, productname VARCHAR,
    quantityloaded NUMERIC, quantitysold NUMERIC, quantityreturned NUMERIC, quantitydamaged NUMERIC, unitprice NUMERIC,
    expectedsales NUMERIC, notes VARCHAR, genericprojectid INT, projectname VARCHAR, orderdelivered NUMERIC, orderreturned NUMERIC,
    orderdamaged NUMERIC, directloaded NUMERIC)
LANGUAGE sql STABLE AS $$
    SELECT i.genericdriverreturnitemid, i.genericdriverreturnid, i.genericproductid, i.productname, i.quantityloaded, i.quantitysold,
           i.quantityreturned, i.quantitydamaged, i.unitprice, COALESCE(i.expectedsales, i.quantitysold * i.unitprice), i.notes,
           i.genericprojectid, pr.name::varchar, i.orderdelivered, i.orderreturned, i.orderdamaged,
           i.quantityloaded - i.orderdelivered - i.orderreturned - i.orderdamaged
    FROM genericdriverreturnitems i
    LEFT JOIN genericprojects pr ON pr.genericprojectid = i.genericprojectid
    WHERE i.genericdriverreturnid = p_id AND lower(i.farmid) = lower(p_farmid)
    ORDER BY i.genericdriverreturnitemid;
$$;

DROP FUNCTION IF EXISTS spgenericdriverreturn_create(text, integer, timestamp without time zone, numeric, numeric, numeric,
    numeric, numeric, character varying, integer, character varying, text, jsonb, jsonb, jsonb, integer);
CREATE OR REPLACE FUNCTION spgenericdriverreturn_create(
    p_farmid TEXT, p_loadingid INT, p_returndate TIMESTAMP,
    p_cashcollected DECIMAL, p_momocollected DECIMAL, p_bankcollected DECIMAL,
    p_creditsalesamount DECIMAL, p_cashreturnedbydriver DECIMAL,
    p_salespostingmode VARCHAR, p_primarycustomerid INT,
    p_notes VARCHAR, p_createdby TEXT,
    p_items JSONB, p_customersales JSONB, p_expenses JSONB,
    p_replacereturnid INT DEFAULT NULL, p_orders JSONB DEFAULT NULL
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_l RECORD; v_id INT; v_open INT; v_bad TEXT; v_o JSONB;
    v_totalsold DECIMAL := 0; v_totalreturned DECIMAL := 0; v_totaldamaged DECIMAL := 0;
    v_expectedcash DECIMAL := 0; v_expenses DECIMAL := 0; v_accounted DECIMAL;
    v_mode VARCHAR := COALESCE(NULLIF(p_salespostingmode, ''), 'OneCustomer');
BEGIN
    SELECT * INTO v_l FROM genericvehicleloadings l WHERE l.genericvehicleloadingid = p_loadingid AND lower(l.farmid) = lower(p_farmid) FOR UPDATE;
    IF v_l IS NULL THEN RAISE EXCEPTION 'Delivery run not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status = 'Draft' THEN RAISE EXCEPTION 'Load the vehicle first: this delivery is still a draft.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status = 'Cancelled' THEN RAISE EXCEPTION 'This delivery was voided.' USING ERRCODE = 'P0001'; END IF;
    IF v_l.status = 'Reconciled' THEN RAISE EXCEPTION 'This delivery is already reconciled. Reverse it to make changes.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode NOT IN ('Detailed', 'OneCustomer', 'Summary') THEN
        RAISE EXCEPTION 'SalesPostingMode must be Detailed, OneCustomer or Summary.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_returndate, (now() AT TIME ZONE 'utc'))::date > fncompany_businessdate(p_farmid) THEN
        RAISE EXCEPTION 'A driver return cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    SELECT r.genericdriverreturnid INTO v_open FROM genericdriverreturns r
    WHERE r.genericvehicleloadingid = p_loadingid AND r.status IN ('Draft', 'Approved') AND r.genericdriverreturnid <> COALESCE(p_replacereturnid, 0)
    LIMIT 1;
    IF v_open IS NOT NULL THEN
        RAISE EXCEPTION 'This delivery already has an open return (#%). Edit that one instead.', v_open USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_cashcollected, 0) < 0 OR COALESCE(p_momocollected, 0) < 0 OR COALESCE(p_bankcollected, 0) < 0
       OR COALESCE(p_creditsalesamount, 0) < 0 OR COALESCE(p_cashreturnedbydriver, 0) < 0 THEN
        RAISE EXCEPTION 'Money amounts cannot be negative.' USING ERRCODE = 'P0001';
    END IF;

    -- customer-order outcomes sent with the return
    IF p_orders IS NOT NULL AND jsonb_typeof(p_orders) = 'array' THEN
        FOR v_o IN SELECT * FROM jsonb_array_elements(p_orders) LOOP
            PERFORM spgenericdeliveryassignment_fulfill(p_farmid, (v_o->>'genericDeliveryAssignmentId')::int,
                NULLIF(v_o->>'outcome', ''), NULLIF(v_o->>'recipientName', ''), NULLIF(v_o->>'recipientContact', ''),
                NULLIF(v_o->>'driverNotes', ''), p_createdby, v_o->'items', NULLIF(v_o->>'failureReason', ''),
                COALESCE(NULLIF(v_o->>'deliveryDate', '')::timestamp, p_returndate),
                COALESCE((v_o->>'cashPaid')::numeric, 0), COALESCE((v_o->>'moMoPaid')::numeric, 0), COALESCE((v_o->>'bankPaid')::numeric, 0));
        END LOOP;
    END IF;
    SELECT string_agg(COALESCE(o.orderreference, '#' || o.genericcustomerorderid) || ' (' || COALESCE(o.customername, '') || ')', ', ') INTO v_bad
    FROM genericdeliveryassignments da JOIN genericcustomerorders o ON o.genericcustomerorderid = da.genericcustomerorderid
    WHERE da.genericvehicleloadingid = p_loadingid AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL AND da.outcomerecordedat IS NULL;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Record what happened to every customer order first: %.', v_bad USING ERRCODE = 'P0001';
    END IF;

    -- every product / project on the run: loaded (from the run), the order part (from the assignments), the direct part (from the return)
    CREATE TEMP TABLE IF NOT EXISTS _gdr2 (pid int, proj int, pname text, loaded numeric, odel numeric, oret numeric, odmg numeric,
                                           sold numeric, returned numeric, damaged numeric, price numeric, notes text) ON COMMIT DROP;
    DELETE FROM _gdr2;
    INSERT INTO _gdr2
    SELECT li.pid, li.proj, li.pname, li.loaded, COALESCE(od.del, 0), COALESCE(od.ret, 0), COALESCE(od.dmg, 0),
           COALESCE(it.sold, 0), COALESCE(it.returned, 0), COALESCE(it.damaged, 0), COALESCE(it.price, li.price, 0), it.notes
    FROM (SELECT i.genericproductid AS pid, i.genericprojectid AS proj, MAX(i.productname) AS pname, SUM(i.quantityloaded) AS loaded,
                 MAX(i.unitprice) FILTER (WHERE i.loadpurpose = 'Direct') AS price
          FROM genericvehicleloadingitems i WHERE i.genericvehicleloadingid = p_loadingid GROUP BY 1, 2) li
    LEFT JOIN (SELECT dai.genericproductid AS pid, dai.genericprojectid AS proj,
                      SUM(dai.deliveredquantity * dai.unitfactor) AS del, SUM(dai.returnedquantity * dai.unitfactor) AS ret,
                      SUM(dai.damagedquantity * dai.unitfactor) AS dmg
               FROM genericdeliveryassignmentitems dai JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
               WHERE da.genericvehicleloadingid = p_loadingid AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL
               GROUP BY 1, 2) od ON od.pid = li.pid AND od.proj IS NOT DISTINCT FROM li.proj
    LEFT JOIN (SELECT x."genericProductId" AS pid, x."genericProjectId" AS proj, SUM(COALESCE(x."quantitySold", 0)) AS sold,
                      SUM(COALESCE(x."quantityReturned", 0)) AS returned, SUM(COALESCE(x."quantityDamaged", 0)) AS damaged,
                      MAX(x."unitPrice") AS price, MAX(x."notes") AS notes
               FROM jsonb_to_recordset(COALESCE(p_items, '[]'::jsonb)) AS x("genericProductId" int, "genericProjectId" int, "quantitySold" numeric,
                    "quantityReturned" numeric, "quantityDamaged" numeric, "unitPrice" numeric, "notes" text)
               GROUP BY 1, 2) it ON it.pid = li.pid AND it.proj IS NOT DISTINCT FROM li.proj;

    IF NOT EXISTS (SELECT 1 FROM _gdr2) THEN RAISE EXCEPTION 'This delivery has no products loaded.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(COALESCE(p_items, '[]'::jsonb)) AS x("genericProductId" int, "genericProjectId" int)
               WHERE NOT EXISTS (SELECT 1 FROM _gdr2 g WHERE g.pid = x."genericProductId" AND g.proj IS NOT DISTINCT FROM x."genericProjectId")) THEN
        RAISE EXCEPTION 'The return lists a product that was not loaded on this delivery.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM _gdr2 WHERE sold < 0 OR returned < 0 OR damaged < 0 OR price < 0) THEN
        RAISE EXCEPTION 'Quantities and prices cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    SELECT string_agg(COALESCE(pname, 'Product #' || pid) || ' (' || trim(to_char(sold + returned + damaged, 'FM999999990.###'))
                      || ' of ' || trim(to_char(loaded - odel - oret - odmg, 'FM999999990.###')) || ' for direct sale)', ', ')
    INTO v_bad FROM _gdr2 WHERE abs(sold + returned + damaged - (loaded - odel - oret - odmg)) > 0.0005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'Sold + returned + damaged must equal the direct-sale stock for every product (customer-order stock is counted on the orders): %.', v_bad USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(SUM(sold), 0), COALESCE(SUM(returned + oret), 0), COALESCE(SUM(damaged + odmg), 0),
           COALESCE(SUM(fngenericdelivery_directgross(p_farmid, pid, sold * price)), 0)
    INTO v_totalsold, v_totalreturned, v_totaldamaged, v_expectedcash FROM _gdr2;

    SELECT COALESCE(SUM(COALESCE(ex."amount", 0)), 0) INTO v_expenses
    FROM jsonb_to_recordset(COALESCE(p_expenses, '[]'::jsonb)) AS ex("amount" numeric, "isApproved" boolean)
    WHERE COALESCE(ex."isApproved", TRUE);
    v_accounted := COALESCE(p_cashcollected, 0) + COALESCE(p_momocollected, 0) + COALESCE(p_bankcollected, 0) + COALESCE(p_creditsalesamount, 0);

    INSERT INTO genericdriverreturns (farmid, genericvehicleloadingid, returndate, totalquantitysold, totalquantityreturned,
        totalquantitydamaged, totalquantityshort, cashcollected, momocollected, bankcollected, creditsalesamount, cashreturnedbydriver,
        approveddeliveryexpenses, totalexpectedcash, totalaccountedfor, shortageamount, overageamount, salespostingmode,
        primarycustomerid, notes, createdby)
    VALUES (v_l.farmid, p_loadingid, COALESCE(p_returndate, (now() AT TIME ZONE 'utc')), v_totalsold, v_totalreturned, v_totaldamaged, 0,
        COALESCE(p_cashcollected, 0), COALESCE(p_momocollected, 0), COALESCE(p_bankcollected, 0), COALESCE(p_creditsalesamount, 0),
        COALESCE(p_cashreturnedbydriver, 0), v_expenses, v_expectedcash, v_accounted,
        GREATEST(v_expectedcash - v_accounted, 0), GREATEST(v_accounted - v_expectedcash, 0),
        v_mode, CASE WHEN v_mode = 'Detailed' THEN NULL ELSE p_primarycustomerid END, p_notes, p_createdby)
    RETURNING genericdriverreturnid INTO v_id;

    INSERT INTO genericdriverreturnitems (genericdriverreturnid, farmid, genericproductid, productname, quantityloaded, quantitysold,
        quantityreturned, quantitydamaged, unitprice, notes, genericprojectid, orderdelivered, orderreturned, orderdamaged)
    SELECT v_id, v_l.farmid, pid, pname, loaded, sold, returned, damaged, price, notes, proj, odel, oret, odmg FROM _gdr2;

    IF p_customersales IS NOT NULL AND jsonb_typeof(p_customersales) = 'array' AND jsonb_array_length(p_customersales) > 0 THEN
        INSERT INTO genericdriverreturncustomersales (genericdriverreturnid, farmid, genericcustomerid, customerlabel, totalamount,
            cashpaid, momopaid, bankpaid, creditamount, notes, items)
        SELECT v_id, v_l.farmid, NULLIF(cs."genericCustomerId", 0), NULLIF(btrim(cs."customerLabel"), ''),
               CASE WHEN jsonb_array_length(fngenericdelivery_items(cs."items")) > 0
                    THEN (SELECT COALESCE(SUM(fngenericdelivery_directgross(p_farmid, (e->>'genericProductId')::int,
                                  COALESCE((e->>'quantity')::numeric, 0) * COALESCE((e->>'unitPrice')::numeric, 0))), 0)
                          FROM jsonb_array_elements(fngenericdelivery_items(cs."items")) e)
                    ELSE COALESCE(cs."totalAmount", COALESCE(cs."cashPaid", 0) + COALESCE(cs."moMoPaid", 0) + COALESCE(cs."bankPaid", 0) + COALESCE(cs."creditAmount", 0)) END,
               COALESCE(cs."cashPaid", 0), COALESCE(cs."moMoPaid", 0), COALESCE(cs."bankPaid", 0), COALESCE(cs."creditAmount", 0),
               cs."notes", fngenericdelivery_items(cs."items")
        FROM jsonb_to_recordset(p_customersales) AS cs("genericCustomerId" int, "customerLabel" text, "totalAmount" numeric, "cashPaid" numeric,
             "moMoPaid" numeric, "bankPaid" numeric, "creditAmount" numeric, "notes" text, "items" jsonb);
    END IF;

    IF p_expenses IS NOT NULL AND jsonb_typeof(p_expenses) = 'array' AND jsonb_array_length(p_expenses) > 0 THEN
        INSERT INTO genericdeliveryexpenses (farmid, genericdriverreturnid, genericvehicleloadingid, expensecategory, amount, description,
            isapproved, notes, createdby)
        SELECT v_l.farmid, v_id, p_loadingid, COALESCE(NULLIF(ex."expenseCategory", ''), 'Other'), COALESCE(ex."amount", 0),
               ex."description", COALESCE(ex."isApproved", TRUE), ex."notes", p_createdby
        FROM jsonb_to_recordset(p_expenses) AS ex("expenseCategory" text, "amount" numeric, "description" text, "isApproved" boolean, "notes" text)
        WHERE COALESCE(ex."amount", 0) > 0;
    END IF;
    RETURN v_id;
END $$;

-- -------------------------------------------------- approve & reconcile ------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_approvereconcile(p_farmid TEXT, p_id INT, p_approvedby TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_return RECORD; v_loading RECORD; v_farm TEXT; v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_mode VARCHAR; v_bad TEXT; v_primary INT; v_saleid INT; v_paid NUMERIC; v_lines JSONB; v_cat INT; v_cs RECORD; v_ex RECORD;
    v_da RECORD; v_o RECORD; v_g RECORD; v_gross NUMERIC; v_hd NUMERIC; v_expid INT; v_acc INT; v_abal NUMERIC; v_has BOOLEAN;
BEGIN
    SELECT * INTO v_return FROM genericdriverreturns WHERE genericdriverreturnid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_return IS NULL THEN RAISE EXCEPTION 'Driver return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.status = 'Approved' THEN RETURN; END IF;   -- already reconciled (idempotent)
    IF v_return.status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft return can be approved (this one is %).', v_return.status USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_loading FROM genericvehicleloadings WHERE genericvehicleloadingid = v_return.genericvehicleloadingid FOR UPDATE;
    IF v_loading IS NULL THEN RAISE EXCEPTION 'The delivery run for this return no longer exists.' USING ERRCODE = 'P0001'; END IF;
    IF v_loading.status <> 'Loaded' THEN
        RAISE EXCEPTION 'The delivery run is % — only a Loaded run can be reconciled.', v_loading.status USING ERRCODE = 'P0001';
    END IF;
    v_farm := v_loading.farmid;
    v_mode := COALESCE(v_return.salespostingmode, 'OneCustomer');

    -- ===================== VALIDATION (with the live order outcomes) =====================
    SELECT string_agg(COALESCE(o.orderreference, '#' || o.genericcustomerorderid), ', ') INTO v_bad
    FROM genericdeliveryassignments da JOIN genericcustomerorders o ON o.genericcustomerorderid = da.genericcustomerorderid
    WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid AND da.assignmentstatus <> 'Cancelled'
      AND da.postedat IS NULL AND da.outcomerecordedat IS NULL;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Record what happened to every customer order first: %.', v_bad USING ERRCODE = 'P0001'; END IF;

    UPDATE genericdriverreturnitems ri SET orderdelivered = COALESCE(od.del, 0), orderreturned = COALESCE(od.ret, 0), orderdamaged = COALESCE(od.dmg, 0)
    FROM (SELECT ri2.genericdriverreturnitemid AS rid, x.del, x.ret, x.dmg
          FROM genericdriverreturnitems ri2
          LEFT JOIN (SELECT dai.genericproductid AS pid, dai.genericprojectid AS proj,
                            SUM(dai.deliveredquantity * dai.unitfactor) AS del, SUM(dai.returnedquantity * dai.unitfactor) AS ret,
                            SUM(dai.damagedquantity * dai.unitfactor) AS dmg
                     FROM genericdeliveryassignmentitems dai JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid
                     WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid AND da.assignmentstatus <> 'Cancelled' AND da.postedat IS NULL
                     GROUP BY 1, 2) x ON x.pid = ri2.genericproductid AND x.proj IS NOT DISTINCT FROM ri2.genericprojectid
          WHERE ri2.genericdriverreturnid = p_id) od
    WHERE ri.genericdriverreturnitemid = od.rid;

    SELECT string_agg(COALESCE(i.productname, 'Product #' || i.genericproductid), ', ') INTO v_bad
    FROM genericdriverreturnitems i WHERE i.genericdriverreturnid = p_id
      AND abs(i.quantitysold + i.quantityreturned + i.quantitydamaged + i.orderdelivered + i.orderreturned + i.orderdamaged - i.quantityloaded) > 0.0005;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Every product must balance (sold + returned + damaged, orders included, = loaded): %.', v_bad USING ERRCODE = 'P0001'; END IF;
    IF v_return.cashcollected < 0 OR v_return.momocollected < 0 OR v_return.bankcollected < 0 OR v_return.creditsalesamount < 0 THEN
        RAISE EXCEPTION 'Money amounts cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    v_has := EXISTS (SELECT 1 FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id AND quantitysold > 0);
    IF v_mode = 'Detailed' AND EXISTS (SELECT 1 FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id) THEN
        IF abs((SELECT COALESCE(SUM(cashpaid + momopaid + bankpaid + creditamount), 0) FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id)
               - (v_return.cashcollected + v_return.momocollected + v_return.bankcollected + v_return.creditsalesamount)) > 0.01 THEN
            RAISE EXCEPTION 'The customer breakdown does not add up to the money collected. Fix the breakdown or post as a summary.' USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id AND jsonb_array_length(COALESCE(items, '[]'::jsonb)) = 0) THEN
            RAISE EXCEPTION 'Each customer row needs the products it bought (or post the sales as a summary).' USING ERRCODE = 'P0001';
        END IF;
        SELECT string_agg(COALESCE(ri.productname, 'Product'), ', ') INTO v_bad
        FROM genericdriverreturnitems ri
        LEFT JOIN (SELECT (e->>'genericProductId')::int AS pid, NULLIF(e->>'genericProjectId', '')::int AS proj, SUM((e->>'quantity')::numeric) AS q
                   FROM genericdriverreturncustomersales cs, jsonb_array_elements(cs.items) e
                   WHERE cs.genericdriverreturnid = p_id GROUP BY 1, 2) x
               ON x.pid = ri.genericproductid AND (x.proj IS NOT DISTINCT FROM ri.genericprojectid
                   OR (x.proj IS NULL AND (SELECT COUNT(*) FROM genericdriverreturnitems r3 WHERE r3.genericdriverreturnid = p_id AND r3.genericproductid = ri.genericproductid) = 1))
        WHERE ri.genericdriverreturnid = p_id AND abs(COALESCE(x.q, 0) - ri.quantitysold) > 0.0005;
        IF v_bad IS NOT NULL THEN
            RAISE EXCEPTION 'The customer rows'' products must add up to what was sold: %.', v_bad USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF v_mode = 'OneCustomer' AND v_has THEN
        v_primary := v_return.primarycustomerid;
        IF v_primary IS NULL THEN RAISE EXCEPTION 'Pick the customer for "Post all sales to one customer" first.' USING ERRCODE = 'P0001'; END IF;
    ELSIF v_mode IN ('Summary', 'Detailed') THEN
        v_primary := COALESCE(v_return.primarycustomerid,
                     CASE WHEN v_return.creditsalesamount > 0 THEN fngenericcustomer_ensuredefault(v_farm, 'GeneralCredit')
                          ELSE fngenericcustomer_ensuredefault(v_farm, 'GeneralDelivery') END);
    END IF;

    -- ===================== RETURNED STOCK (direct + orders) =====================
    FOR v_g IN SELECT genericproductid AS pid, genericprojectid AS proj, quantityreturned AS dret, orderreturned AS oret
               FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id LOOP
        PERFORM fngenericdelivery_putback(v_farm, v_loading.genericvehicleloadingid, v_g.pid, v_g.proj, v_g.dret, 'ReturnIn', v_return.returndate,
            'Driver return #' || p_id || ' — returned from delivery #' || v_loading.genericvehicleloadingid, p_approvedby, 'Direct');
        PERFORM fngenericdelivery_putback(v_farm, v_loading.genericvehicleloadingid, v_g.pid, v_g.proj, v_g.oret, 'ReturnIn', v_return.returndate,
            'Driver return #' || p_id || ' — order goods back from delivery #' || v_loading.genericvehicleloadingid, p_approvedby, 'Order');
    END LOOP;

    -- ===================== CUSTOMER ORDERS: one sale per delivered order =====================
    FOR v_da IN SELECT da.* FROM genericdeliveryassignments da
                WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid AND da.assignmentstatus <> 'Cancelled'
                  AND da.postedat IS NULL ORDER BY da.deliverysequence, da.genericdeliveryassignmentid LOOP
        SELECT * INTO v_o FROM genericcustomerorders WHERE genericcustomerorderid = v_da.genericcustomerorderid;
        SELECT jsonb_agg(jsonb_build_object(
                   'itemType', 'Product', 'genericProductId', dai.genericproductid, 'genericProjectId', dai.genericprojectid,
                   'description', COALESCE(oi.description, dai.productname), 'quantity', dai.deliveredquantity,
                   'saleUnit', oi.salesunit, 'unitFactor', dai.unitfactor, 'unitPrice', oi.agreedunitprice,
                   'discountAmount', v.discount, 'taxMode', 'OverrideRate', 'taxRate', COALESCE(oi.taxrate, 0),
                   'taxAmount', v.tax, 'taxInclusive', v_o.taxinclusive, 'purpose', 'Order') ORDER BY dai.genericdeliveryassignmentitemid)
        INTO v_lines
        FROM genericdeliveryassignmentitems dai
        JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = dai.genericcustomerorderitemid
        CROSS JOIN LATERAL fngenericorder_linevalue(v_farm, dai.genericcustomerorderitemid, dai.deliveredquantity) v
        WHERE dai.genericdeliveryassignmentid = v_da.genericdeliveryassignmentid AND dai.deliveredquantity > 0;

        v_saleid := NULL;
        IF v_lines IS NOT NULL THEN
            v_saleid := fngenericdelivery_postnormalsale(v_farm, v_loading.genericvehicleloadingid, p_id, v_o.genericcustomerid,
                COALESCE(v_da.actualdeliverydate::timestamp, v_return.returndate), v_lines, v_da.cashpaid, v_da.momopaid, v_da.bankpaid,
                v_o.genericcustomerorderid, v_da.genericdeliveryassignmentid, 0, v_o.taxinclusive,
                'Order ' || COALESCE(v_o.orderreference, '#' || v_o.genericcustomerorderid) || ' delivered — delivery #'
                    || v_loading.genericvehicleloadingid || ', return #' || p_id, p_approvedby);
        END IF;
        UPDATE genericdeliveryassignments SET generatedsaleid = v_saleid, postedat = now(), genericdriverreturnid = p_id
        WHERE genericdeliveryassignmentid = v_da.genericdeliveryassignmentid;
        PERFORM fngenericorder_refresh(v_farm, v_o.genericcustomerorderid);
        PERFORM fngenericorder_syncreservations(v_farm, v_o.genericcustomerorderid, TRUE);   -- what came back is held for the order again
    END LOOP;

    -- ===================== DIRECT SALES =====================
    IF v_has THEN
        IF v_mode = 'Detailed' AND EXISTS (SELECT 1 FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id) THEN
            FOR v_cs IN SELECT * FROM genericdriverreturncustomersales WHERE genericdriverreturnid = p_id ORDER BY genericdriverreturncustomersaleid LOOP
                SELECT jsonb_agg(jsonb_build_object('itemType', 'Product', 'genericProductId', (e->>'genericProductId')::int,
                           'genericProjectId', COALESCE(NULLIF(e->>'genericProjectId', '')::int,
                               (SELECT MIN(ri.genericprojectid) FROM genericdriverreturnitems ri WHERE ri.genericdriverreturnid = p_id
                                  AND ri.genericproductid = (e->>'genericProductId')::int AND ri.quantitysold > 0)),
                           'quantity', (e->>'quantity')::numeric, 'unitFactor', 1, 'unitPrice', COALESCE((e->>'unitPrice')::numeric, 0),
                           'purpose', 'Direct')),
                       COALESCE(SUM(fngenericdelivery_directgross(v_farm, (e->>'genericProductId')::int,
                           COALESCE((e->>'quantity')::numeric, 0) * COALESCE((e->>'unitPrice')::numeric, 0))), 0)
                INTO v_lines, v_gross
                FROM jsonb_array_elements(v_cs.items) e WHERE COALESCE((e->>'quantity')::numeric, 0) > 0;
                v_paid := v_cs.cashpaid + v_cs.momopaid + v_cs.bankpaid;
                v_hd := GREATEST(v_gross - v_paid - v_cs.creditamount, 0);   -- money not accounted for is the driver's shortage, not the customer's debt
                v_saleid := fngenericdelivery_postnormalsale(v_farm, v_loading.genericvehicleloadingid, p_id,
                    COALESCE(v_cs.genericcustomerid, CASE WHEN v_cs.creditamount > 0 THEN fngenericcustomer_ensuredefault(v_farm, 'GeneralCredit') END),
                    v_return.returndate, v_lines, v_cs.cashpaid, v_cs.momopaid, v_cs.bankpaid, NULL, NULL, v_hd, NULL,
                    'Delivery sale — return #' || p_id || ', delivery #' || v_loading.genericvehicleloadingid || COALESCE(' — ' || v_cs.customerlabel, '')
                        || CASE WHEN v_hd > 0 THEN ' (' || v_hd || ' short — recorded on the driver)' ELSE '' END, p_approvedby);
                UPDATE genericdriverreturncustomersales SET generatedsaleid = v_saleid WHERE genericdriverreturncustomersaleid = v_cs.genericdriverreturncustomersaleid;
            END LOOP;
        ELSE
            SELECT jsonb_agg(jsonb_build_object('itemType', 'Product', 'genericProductId', i.genericproductid, 'genericProjectId', i.genericprojectid,
                       'quantity', i.quantitysold, 'unitFactor', 1, 'unitPrice', i.unitprice, 'purpose', 'Direct')),
                   COALESCE(SUM(fngenericdelivery_directgross(v_farm, i.genericproductid, i.quantitysold * i.unitprice)), 0)
            INTO v_lines, v_gross
            FROM genericdriverreturnitems i WHERE i.genericdriverreturnid = p_id AND i.quantitysold > 0;
            v_paid := v_return.cashcollected + v_return.momocollected + v_return.bankcollected;
            v_hd := GREATEST(v_gross - v_paid - v_return.creditsalesamount, 0);
            PERFORM fngenericdelivery_postnormalsale(v_farm, v_loading.genericvehicleloadingid, p_id, v_primary, v_return.returndate, v_lines,
                v_return.cashcollected, v_return.momocollected, v_return.bankcollected, NULL, NULL, v_hd, NULL,
                CASE WHEN v_mode = 'OneCustomer' THEN 'Delivery sale' ELSE 'Delivery sale (summary)' END
                    || ' — return #' || p_id || ', delivery #' || v_loading.genericvehicleloadingid
                    || CASE WHEN v_hd > 0 THEN ' (' || v_hd || ' short — recorded on the driver)' ELSE '' END, p_approvedby);
        END IF;
    END IF;

    -- ===================== DELIVERY EXPENSES (paid from the float = the Cash account) =====================
    IF EXISTS (SELECT 1 FROM genericdeliveryexpenses WHERE genericdriverreturnid = p_id AND isapproved AND amount > 0) THEN
        v_cat := spgenericexpensecategory_ensurenamed(v_farm, 'Delivery Expenses', 'Automatic: fuel, tolls, loading boys and other costs of delivery runs.');
        v_acc := fngenericdelivery_cashaccount(v_farm, 'Cash');
        FOR v_ex IN SELECT * FROM genericdeliveryexpenses WHERE genericdriverreturnid = p_id AND isapproved AND amount > 0 ORDER BY genericdeliveryexpenseid LOOP
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, amountpaid, balance, description,
                                         paymentmethod, status, sourcetype, sourceid, notes, genericcashaccountid,
                                         createdby, approvedby, approvedat, createdat, updatedat)
            VALUES (v_farm, v_return.returndate, v_cat, v_ex.amount, v_ex.amount, 0,
                    regexp_replace(v_ex.expensecategory, '([a-z])([A-Z])', '\1 \2', 'g') || ' — delivery #' || v_loading.genericvehicleloadingid
                        || COALESCE(' (' || v_loading.drivername || ')', '') || COALESCE(': ' || NULLIF(btrim(v_ex.description), ''), ''),
                    'Cash', 'Approved', 'DriverReturn', p_id,
                    'Paid from the driver''s float on delivery return #' || p_id || '.', v_acc,
                    p_approvedby, p_approvedby, v_now, v_now, v_now)
            RETURNING genericexpenseid INTO v_expid;
            IF v_acc IS NOT NULL THEN
                SELECT ca.currentbalance - v_ex.amount INTO v_abal FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_acc FOR UPDATE;
                INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                     amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
                VALUES (v_farm, v_acc, v_return.returndate, 'CashOut', 'Expense', v_expid, -v_ex.amount, v_abal,
                        'Delivery expense paid from the driver''s float — return #' || p_id, p_approvedby, p_approvedby, v_now);
                UPDATE genericcashaccounts SET currentbalance = v_abal, updatedat = v_now WHERE genericcashaccountid = v_acc;
            END IF;
        END LOOP;
    END IF;

    -- ===================== SHORTAGE =====================
    IF v_return.shortageamount > 0 THEN
        INSERT INTO genericdrivershortages (farmid, genericdriverid, genericvehicleloadingid, genericdriverreturnid, shortagedate,
            expectedamount, actualamount, shortageamount, notes, createdby)
        VALUES (v_farm, v_loading.genericdriverid, v_loading.genericvehicleloadingid, p_id, v_return.returndate::date,
            v_return.totalexpectedcash, v_return.totalaccountedfor, v_return.shortageamount, 'Auto-created from driver return #' || p_id, p_approvedby);
    END IF;

    UPDATE genericdriverreturns SET status = 'Approved', approvedby = p_approvedby, approvedat = now(), cancelledby = NULL, cancelledat = NULL
    WHERE genericdriverreturnid = p_id;
    UPDATE genericvehicleloadings SET status = 'Reconciled' WHERE genericvehicleloadingid = v_loading.genericvehicleloadingid;
END $$;

-- ------------------------------------------------------------- reverse -------
CREATE OR REPLACE FUNCTION spgenericdriverreturn_reverse(p_farmid TEXT, p_id INT, p_reversedby TEXT, p_reason TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_return RECORD; v_loading RECORD; v_farm TEXT; v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_reason TEXT := COALESCE(NULLIF(btrim(p_reason), ''), 'No reason given');
    v_legacy BOOLEAN; v_sale RECORD; v_handling JSONB; v_g RECORD; v_bad TEXT; v_da RECORD; v_ex RECORD; v_abal NUMERIC; v_al RECORD;
BEGIN
    SELECT * INTO v_return FROM genericdriverreturns WHERE genericdriverreturnid = p_id AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_return IS NULL THEN RAISE EXCEPTION 'Return not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_return.status <> 'Approved' THEN RAISE EXCEPTION 'Only an approved return can be reversed.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_loading FROM genericvehicleloadings WHERE genericvehicleloadingid = v_return.genericvehicleloadingid FOR UPDATE;
    v_farm := v_loading.farmid;
    IF EXISTS (SELECT 1 FROM genericdrivershortages s WHERE s.genericdriverreturnid = p_id AND s.status = 'Deducted') THEN
        RAISE EXCEPTION 'The shortage on this return was already deducted from the driver''s pay. Undo that first.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericdeliveryassignments da WHERE da.genericvehicleloadingid = v_loading.genericvehicleloadingid
               AND da.postedat IS NOT NULL AND da.genericdriverreturnid IS NULL) THEN
        RAISE EXCEPTION 'This run''s customer orders were delivered under the old process and cannot be reversed here.' USING ERRCODE = 'P0001';
    END IF;

    -- the undelivered part of these orders must not have gone out on another run since
    SELECT string_agg(DISTINCT COALESCE(o.orderreference, '#' || o.genericcustomerorderid), ', ') INTO v_bad
    FROM genericdeliveryassignmentitems dai
    JOIN genericdeliveryassignments da ON da.genericdeliveryassignmentid = dai.genericdeliveryassignmentid AND da.genericdriverreturnid = p_id
    JOIN genericcustomerorderitems oi ON oi.genericcustomerorderitemid = dai.genericcustomerorderitemid
    JOIN genericcustomerorders o ON o.genericcustomerorderid = oi.genericcustomerorderid
    WHERE dai.assignedquantity - dai.deliveredquantity > oi.orderedquantity - oi.fulfilledquantity - oi.cancelledquantity - oi.assignedquantity + 0.0000005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'What came back on order % has since gone on another run (or the order was closed). Sort that out first.', v_bad USING ERRCODE = 'P0001';
    END IF;

    -- 1. every sale this return posted
    v_legacy := EXISTS (SELECT 1 FROM genericstockmovements m WHERE m.referencetype = 'DriverReturn' AND m.referenceid = p_id AND lower(m.farmid) = lower(v_farm));
    FOR v_sale IN
        SELECT DISTINCT s.genericsaleid FROM genericsales s
        WHERE lower(s.farmid) = lower(v_farm) AND s.status = 'Approved' AND s.salereversalid IS NULL
          AND (s.genericdriverreturnid = p_id
               OR s.genericsaleid IN (SELECT cs.generatedsaleid FROM genericdriverreturncustomersales cs WHERE cs.genericdriverreturnid = p_id)
               OR (s.genericdriverreturnid IS NULL AND s.salestype = 'DeliverySale' AND s.notes = 'Delivery sale (summary) — DR#' || p_id))
        ORDER BY s.genericsaleid
    LOOP
        -- money taken on the delivery is paid back out; an order deposit stays as the customer's credit
        SELECT COALESCE(jsonb_object_agg(x->>'key',
                   CASE WHEN (x->'allowed') ? 'ReversePayment' AND COALESCE(x->>'source', '') <> 'CustomerBalances' THEN 'ReversePayment' ELSE 'KeepAsCredit' END), '{}'::jsonb)
        INTO v_handling
        FROM jsonb_array_elements(fngenericsale_reversalstate(v_farm, v_sale.genericsaleid)->'payments') x;
        PERFORM spgenericsale_reverse(v_farm, v_sale.genericsaleid, 'Other', 'Delivery return #' || p_id || ' reversed: ' || v_reason,
                                      v_handling, NULL, NULL, p_reversedby);
        -- the deposit share released from this sale is the order's unapplied deposit again
        FOR v_al IN SELECT ca.paymentid, SUM(ca.amountapplied) AS amt FROM customerpaymentallocation ca
                    JOIN genericcustomerpayments p ON p.genericcustomerpaymentid = ca.paymentid AND p.genericcustomerorderid IS NOT NULL
                    WHERE ca.module = 'generic' AND ca.saleid = v_sale.genericsaleid AND ca.status = 'Reversed' GROUP BY 1 LOOP
            UPDATE genericcustomercredits SET "RemainingBalance" = LEAST("RemainingBalance" + v_al.amt, "Amount"), "Status" = 'Active'
            WHERE "ReferenceType" = 'CustomerPayment' AND "ReferenceId" = v_al.paymentid;
        END LOOP;
    END LOOP;

    -- 2. delivery expenses (and the cash they took)
    FOR v_ex IN SELECT * FROM genericexpenses WHERE lower(farmid) = lower(v_farm) AND sourcetype = 'DriverReturn' AND sourceid = p_id
                  AND status = 'Approved' AND COALESCE(isdeleted, FALSE) = FALSE LOOP
        IF EXISTS (SELECT 1 FROM genericcashtransactions t WHERE t.sourcetype = 'Expense' AND t.sourceid = v_ex.genericexpenseid AND t.transactiontype = 'CashOut') THEN
            SELECT ca.currentbalance + v_ex.amount INTO v_abal FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_ex.genericcashaccountid FOR UPDATE;
            INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                 amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
            VALUES (v_farm, v_ex.genericcashaccountid, v_now, 'CashIn', 'Expense', v_ex.genericexpenseid, v_ex.amount, v_abal,
                    'Delivery expense reversed — return #' || p_id, p_reversedby, p_reversedby, v_now);
            UPDATE genericcashaccounts SET currentbalance = v_abal, updatedat = v_now WHERE genericcashaccountid = v_ex.genericcashaccountid;
        END IF;
        UPDATE genericexpenses SET status = 'Cancelled', isdeleted = TRUE, updatedat = v_now,
               notes = COALESCE(notes, '') || ' [delivery return #' || p_id || ' reversed: ' || v_reason || ']'
        WHERE genericexpenseid = v_ex.genericexpenseid;
    END LOOP;

    -- 3. its shortage
    DELETE FROM genericdrivershortages WHERE genericdriverreturnid = p_id AND status <> 'Deducted';

    -- 4. everything that left the vehicle goes back on it (sold goods came back to stock with the sale reversals)
    SELECT string_agg(p.productname, ', ') INTO v_bad
    FROM (SELECT genericproductid, SUM(quantitysold + quantityreturned + orderdelivered + orderreturned) AS qty
          FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id GROUP BY 1) x
    JOIN genericproducts p ON p.genericproductid = x.genericproductid
    WHERE p.trackinventory AND x.qty > 0 AND p.currentstock < x.qty - 0.0000005;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'The returned stock of % has since been used or sold, so this return cannot be reversed.', v_bad USING ERRCODE = 'P0001';
    END IF;
    IF v_legacy THEN
        -- approved under 637-652: returned stock came in with the return's own reference
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, referencetype, referenceid, reason, createdby, approvedby, approvedat)
        SELECT v_farm, i.genericproductid, v_now, 'TransferOut', -i.quantityreturned, i.unitprice, 'DriverReturn', p_id,
               'Driver return #' || p_id || ' reversed — returned stock back on delivery #' || v_loading.genericvehicleloadingid, p_reversedby, p_reversedby, v_now
        FROM genericdriverreturnitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid
        WHERE i.genericdriverreturnid = p_id AND i.quantityreturned > 0 AND p.trackinventory;
        UPDATE genericproducts p SET currentstock = p.currentstock - x.qty, updatedat = now()
        FROM (SELECT genericproductid, SUM(quantityreturned) qty FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id GROUP BY 1 HAVING SUM(quantityreturned) > 0) x
        WHERE x.genericproductid = p.genericproductid AND p.trackinventory;
    ELSE
        FOR v_g IN SELECT genericproductid AS pid, genericprojectid AS proj,
                          SUM(quantitysold + quantityreturned + orderdelivered + orderreturned) AS qty
                   FROM genericdriverreturnitems WHERE genericdriverreturnid = p_id GROUP BY 1, 2 LOOP
            PERFORM fngenericdelivery_takeout(v_farm, v_loading.genericvehicleloadingid, v_g.pid, v_g.proj, v_g.qty, v_now,
                'Driver return #' || p_id || ' reversed — stock back on delivery #' || v_loading.genericvehicleloadingid, p_reversedby);
        END LOOP;
    END IF;

    -- 5. the orders: their deliveries are open on the run again (outcomes kept)
    UPDATE genericvehicleloadings SET status = 'Loaded' WHERE genericvehicleloadingid = v_loading.genericvehicleloadingid;
    FOR v_da IN SELECT DISTINCT genericcustomerorderid AS oid FROM genericdeliveryassignments WHERE genericdriverreturnid = p_id LOOP
        UPDATE genericdeliveryassignments SET postedat = NULL, generatedsaleid = NULL, genericdriverreturnid = NULL
        WHERE genericdriverreturnid = p_id AND genericcustomerorderid = v_da.oid;
        PERFORM fngenericorder_refresh(v_farm, v_da.oid);
        PERFORM fngenericorder_syncreservations(v_farm, v_da.oid, FALSE);
    END LOOP;

    -- 6. statuses
    UPDATE genericdriverreturncustomersales SET generatedsaleid = NULL WHERE genericdriverreturnid = p_id;
    UPDATE genericdriverreturns SET status = 'Draft', approvedby = NULL, approvedat = NULL,
        notes = left(concat_ws(E'\n', NULLIF(notes, ''),
                     'Reversed by ' || COALESCE(p_reversedby, 'unknown') || ' on ' || to_char(v_now, 'YYYY-MM-DD HH24:MI') || '. Reason: ' || v_reason), 1000)
    WHERE genericdriverreturnid = p_id;
    UPDATE genericvehicleloadings SET status = 'Loaded' WHERE genericvehicleloadingid = v_loading.genericvehicleloadingid;
END $$;

-- refresh every existing order once so the derived counters / statuses are right
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN SELECT farmid, genericcustomerorderid FROM genericcustomerorders LOOP
        PERFORM fngenericorder_refresh(r.farmid, r.genericcustomerorderid);
    END LOOP;
END $$;

COMMIT;
