-- 540_Winchester_GenericShelfStockReceive.postgres.sql
--
-- Pharmacy -> Batches & expiry -> "Label stock on the shelf" now has two choices:
--   a) Label stock I already have   : the existing spgenericproductbatch_add (515/538). It only
--      puts a batch no. + expiry on stock the system already counts and that has no batch yet.
--   b) Add stock I have but never entered (NEW, this file): stock found on the shelf at setup or in
--      a stock count, with no purchase. spgenericproductbatch_receive raises a normal approved stock
--      adjustment ("Increase", reason "[Shelf stock] ...", so it shows on Stock adjustments and Stock
--      movements like any other) and records the batch for exactly that quantity in the same step.
--      No purchase, no expense: the same as the opening stock on a new item.
--      A blank batch no. becomes SHELF-YYYYMMDD-n; the expiry is required (it is printed on the pack).
--
-- New object only; nothing existing is changed. Calls the existing spgenericstockadjustment_insert,
-- _submit, _approve and fngenericbatch_conflict (538) without changing them.
-- Safe to run twice. No BEGIN/COMMIT (RunMigration rule).

CREATE OR REPLACE FUNCTION spgenericproductbatch_receive(
    p_farmid TEXT, p_productid INT, p_batchnumber TEXT, p_expirydate DATE, p_quantity NUMERIC,
    p_receiveddate DATE DEFAULT NULL, p_notes TEXT DEFAULT NULL, p_by TEXT DEFAULT NULL)
RETURNS INT LANGUAGE plpgsql AS $fn$
DECLARE
    v_p     RECORD;
    v_bn    TEXT := NULLIF(trim(p_batchnumber), '');
    v_date  DATE := COALESCE(p_receiveddate, CURRENT_DATE);
    v_why   TEXT;
    v_adjid INT;
    v_id    INT;
BEGIN
    SELECT p.genericproductid, p.productname, COALESCE(p.trackinventory, TRUE) AS tracked, p.costprice,
           COALESCE(NULLIF(trim(p.unitofmeasure), ''), 'unit') AS unit
    INTO v_p
    FROM genericproducts p
    WHERE p.genericproductid = p_productid AND p.farmid = p_farmid AND p.isdeleted = FALSE;
    IF v_p.genericproductid IS NULL THEN RAISE EXCEPTION 'Product % was not found.', p_productid; END IF;
    IF NOT v_p.tracked THEN RAISE EXCEPTION '% does not track stock.', v_p.productname; END IF;
    IF p_quantity IS NULL OR p_quantity <= 0 THEN RAISE EXCEPTION 'Enter how many % you found on the shelf.', v_p.unit; END IF;
    IF p_expirydate IS NULL THEN RAISE EXCEPTION 'Enter the expiry date printed on the pack.'; END IF;
    IF v_date > CURRENT_DATE THEN RAISE EXCEPTION 'The date cannot be in the future.'; END IF;

    -- A blank batch no.: a shelf code; a typed one keeps its one expiry (538).
    IF v_bn IS NULL THEN
        v_bn := 'SHELF-' || to_char(v_date, 'YYYYMMDD') || '-' ||
                (SELECT COUNT(*) + 1 FROM genericproductbatches b
                 WHERE b.farmid = p_farmid AND b.batchnumber LIKE 'SHELF-' || to_char(v_date, 'YYYYMMDD') || '-%')::text;
    END IF;
    v_why := fngenericbatch_conflict(p_farmid, p_productid, v_bn, p_expirydate, NULL);
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

    -- The stock: a normal approved adjustment (movement AdjustmentIn + current stock).
    v_adjid := spgenericstockadjustment_insert(
        p_farmid, p_productid, 'Increase', p_quantity,
        '[Shelf stock] Batch ' || v_bn || ' (expiry ' || to_char(p_expirydate, 'YYYY-MM-DD') || ')'
            || CASE WHEN NULLIF(trim(p_notes), '') IS NOT NULL THEN ': ' || trim(p_notes) ELSE '' END,
        v_date::timestamp, NULL, p_by);
    PERFORM spgenericstockadjustment_submit(v_adjid, p_farmid);
    PERFORM spgenericstockadjustment_approve(v_adjid, p_farmid, p_by);

    -- Its batch, for exactly that quantity.
    INSERT INTO genericproductbatches (farmid, genericproductid, batchnumber, expirydate, quantityreceived,
                                       quantityremaining, unitcost, receiveddate, sourcetype, notes, createdby)
    VALUES (p_farmid, p_productid, v_bn, p_expirydate, p_quantity, p_quantity, v_p.costprice, v_date, 'Manual',
            COALESCE(NULLIF(trim(p_notes), ''), 'Stock found on the shelf'), p_by)
    RETURNING genericproductbatchid INTO v_id;
    RETURN v_id;
END
$fn$;
