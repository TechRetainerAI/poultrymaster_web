-- 538_Winchester_GenericPurchaseBatchMatch.postgres.sql
--
-- Pharmacy purchases: a batch number always keeps ONE expiry date.
--
-- Before: a purchase line's batch no. and expiry were free text. Buying more of a medicine
-- "on top of" a batch already on the shelf gave a new batch with whatever date was typed, so
-- the same batch number could end up with two expiry dates, and a past date was accepted.
--
-- Now (the web's purchase line picks an existing batch, which fills both fields; the database
-- enforces the same rules for any caller):
--   1. fngenericbatch_conflict: a batch number that already exists for this product (live batch)
--      with a DIFFERENT expiry date is refused, with the expiry it has.
--   2. spgenericpurchase_setbatches: per line, a batch number with no expiry takes the expiry of
--      that batch when it exists; an expiry date in the past is refused (expired stock cannot be
--      bought in); rule 1 applies. Otherwise the same as 515.
--   3. spgenericproductbatch_add / spgenericproductbatch_update (label / correct a batch by hand):
--      rule 1 applies (a past expiry is still allowed there: it labels stock already on the shelf).
-- Each purchase line still becomes its own batch row when the purchase is approved (515 trigger,
-- unchanged), so reversing a purchase removes exactly what it brought in; the Batches page shows
-- rows with the same batch no. + expiry together as one batch.
--
-- Bodies of 2 and 3 are the LIVE 515 bodies (no other migration changed them; checked 30 Nov)
-- with only the marked "538" lines added. Safe to run twice. No BEGIN/COMMIT (RunMigration rule).

-- ---------------------------------------------------------------------------
-- 1. The rule
-- ---------------------------------------------------------------------------
-- Returns why this batch no. + expiry cannot be used for this product, or NULL when it can.
-- p_exceptbatchid: the batch being corrected (it may keep its own values).
CREATE OR REPLACE FUNCTION fngenericbatch_conflict(
    p_farmid TEXT, p_productid INT, p_batchnumber TEXT, p_expirydate DATE, p_exceptbatchid INT DEFAULT NULL)
RETURNS TEXT LANGUAGE sql STABLE AS $fn$
    SELECT 'Batch ' || b.batchnumber || ' of ' || p.productname || ' is already recorded with expiry '
           || COALESCE(to_char(b.expirydate, 'YYYY-MM-DD'), '(none)')
           || '. Pick that batch, or check the batch no. and expiry printed on the pack.'
    FROM genericproductbatches b
    JOIN genericproducts p ON p.genericproductid = b.genericproductid
    WHERE b.farmid = p_farmid AND b.genericproductid = p_productid AND b.isdeleted = FALSE
      AND NULLIF(trim(p_batchnumber), '') IS NOT NULL
      AND lower(trim(b.batchnumber)) = lower(trim(p_batchnumber))
      AND b.expirydate IS DISTINCT FROM p_expirydate
      AND (p_exceptbatchid IS NULL OR b.genericproductbatchid <> p_exceptbatchid)
    ORDER BY b.genericproductbatchid
    LIMIT 1;
$fn$;

-- ---------------------------------------------------------------------------
-- 2. Batch details on a Draft purchase's lines
-- ---------------------------------------------------------------------------
-- p_lines is in the same order as the purchase's lines (as sent to insert/update):
-- [{ "genericProductId": 5, "batchNumber": "B123", "expiryDate": "2027-06-30" }, ...]
CREATE OR REPLACE FUNCTION spgenericpurchase_setbatches(p_farmid TEXT, p_purchaseid INT, p_lines JSONB)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE
    v_status TEXT;
    v_r      RECORD;   -- 538
    v_bn     TEXT;     -- 538
    v_exp    DATE;     -- 538
    v_why    TEXT;     -- 538
BEGIN
    SELECT pu.status INTO v_status FROM genericpurchases pu
    WHERE pu.genericpurchaseid = p_purchaseid AND pu.farmid = p_farmid AND pu.isdeleted = FALSE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Purchase % was not found.', p_purchaseid; END IF;
    IF v_status <> 'Draft' THEN
        RAISE EXCEPTION 'Batch details can only be changed while the purchase is a Draft.';
    END IF;

    -- 538: line by line, so each line's batch no. + expiry can be checked against the shelf.
    FOR v_r IN
        WITH l AS (
            SELECT value AS v, ordinality AS n FROM jsonb_array_elements(COALESCE(p_lines, '[]'::jsonb)) WITH ORDINALITY
        ), i AS (
            SELECT gi.genericpurchaseitemid, gi.genericproductid,
                   row_number() OVER (ORDER BY gi.genericpurchaseitemid) AS n
            FROM genericpurchaseitems gi
            WHERE gi.genericpurchaseid = p_purchaseid AND gi.farmid = p_farmid
        )
        SELECT i.genericpurchaseitemid, i.genericproductid, l.v, p.productname
        FROM i JOIN l ON l.n = i.n
        LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
        WHERE (l.v->>'genericProductId' IS NULL OR (l.v->>'genericProductId')::int = i.genericproductid)
    LOOP
        v_bn  := NULLIF(trim(v_r.v->>'batchNumber'), '');
        v_exp := NULLIF(v_r.v->>'expiryDate', '')::date;

        -- A known batch no. with no date: use that batch's expiry.
        IF v_bn IS NOT NULL AND v_exp IS NULL THEN
            SELECT b.expirydate INTO v_exp FROM genericproductbatches b
            WHERE b.farmid = p_farmid AND b.genericproductid = v_r.genericproductid AND b.isdeleted = FALSE
              AND lower(trim(b.batchnumber)) = lower(v_bn) AND b.expirydate IS NOT NULL
            ORDER BY b.genericproductbatchid LIMIT 1;
        END IF;

        IF v_exp IS NOT NULL AND v_exp < CURRENT_DATE THEN
            RAISE EXCEPTION '%: the expiry date % has already passed. Expired stock cannot be bought in; check the date on the pack.',
                COALESCE(v_r.productname, 'A line'), to_char(v_exp, 'YYYY-MM-DD');
        END IF;

        v_why := fngenericbatch_conflict(p_farmid, v_r.genericproductid, v_bn, v_exp, NULL);
        IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

        UPDATE genericpurchaseitems gi
        SET batchnumber = v_bn, expirydate = v_exp
        WHERE gi.genericpurchaseitemid = v_r.genericpurchaseitemid;
    END LOOP;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 3a. Label stock already on the shelf (515 body + the 538 check)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericproductbatch_add(
    p_farmid TEXT, p_productid INT, p_batchnumber TEXT, p_expirydate DATE, p_quantity NUMERIC,
    p_unitcost NUMERIC DEFAULT NULL, p_receiveddate DATE DEFAULT NULL, p_notes TEXT DEFAULT NULL, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_stock NUMERIC;
    v_unit  TEXT;
    v_held  NUMERIC;
    v_id    INT;
    v_why   TEXT;   -- 538
BEGIN
    SELECT GREATEST(COALESCE(p.currentstock, 0), 0), COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit')
    INTO v_stock, v_unit
    FROM genericproducts p
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.isdeleted = FALSE;
    IF v_stock IS NULL THEN RAISE EXCEPTION 'Product % was not found.', p_productid; END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Enter the quantity in this batch.'; END IF;
    IF NULLIF(trim(p_batchnumber), '') IS NULL AND p_expirydate IS NULL THEN
        RAISE EXCEPTION 'Enter a batch number or an expiry date.';
    END IF;

    -- 538: one expiry per batch number.
    v_why := fngenericbatch_conflict(p_farmid, p_productid, p_batchnumber, p_expirydate, NULL);
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

    SELECT COALESCE(SUM(r.quantityremaining), 0) INTO v_held FROM fngenericproductbatch_rows(p_farmid, p_productid) r;
    IF p_quantity > v_stock - v_held THEN
        RAISE EXCEPTION 'Only % % of this product have no batch yet. Stock that arrives on a purchase gets its batch on the purchase.',
            trim(to_char(v_stock - v_held, 'FM999999999990.###')), v_unit;
    END IF;

    INSERT INTO genericproductbatches (farmid, genericproductid, batchnumber, expirydate, quantityreceived,
                                       quantityremaining, unitcost, receiveddate, sourcetype, notes, createdby)
    VALUES (p_farmid, p_productid, NULLIF(trim(p_batchnumber), ''), p_expirydate, p_quantity, p_quantity, p_unitcost,
            COALESCE(p_receiveddate, CURRENT_DATE), 'Manual', NULLIF(trim(p_notes), ''), p_by)
    RETURNING genericproductbatchid INTO v_id;
    RETURN v_id;
END
$fn$;

-- ---------------------------------------------------------------------------
-- 3b. Correct a batch number or expiry date (515 body + the 538 check)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericproductbatch_update(
    p_farmid TEXT, p_batchid INT, p_batchnumber TEXT, p_expirydate DATE, p_notes TEXT DEFAULT NULL)
RETURNS VOID LANGUAGE plpgsql AS $fn$
DECLARE
    v_pid INT;    -- 538
    v_why TEXT;   -- 538
BEGIN
    IF NULLIF(trim(p_batchnumber), '') IS NULL AND p_expirydate IS NULL THEN
        RAISE EXCEPTION 'Enter a batch number or an expiry date.';
    END IF;
    -- 538: one expiry per batch number (this batch itself does not count).
    SELECT b.genericproductid INTO v_pid FROM genericproductbatches b
    WHERE b.genericproductbatchid = p_batchid AND b.farmid = p_farmid AND b.isdeleted = FALSE;
    v_why := fngenericbatch_conflict(p_farmid, v_pid, p_batchnumber, p_expirydate, p_batchid);
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

    UPDATE genericproductbatches b
    SET batchnumber = NULLIF(trim(p_batchnumber), ''), expirydate = p_expirydate,
        notes = NULLIF(trim(p_notes), ''), updatedat = now() AT TIME ZONE 'utc'
    WHERE b.genericproductbatchid = p_batchid AND b.farmid = p_farmid AND b.isdeleted = FALSE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Batch % was not found.', p_batchid; END IF;
END
$fn$;
