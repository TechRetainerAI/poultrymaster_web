-- 530: a cancelled sale can be reopened, and a Draft sale can be edited.
--
-- Before: Cancel turned a Draft into a dead "Cancelled" record and there was no
-- way back, and a Draft sale could not be edited at all (only approved or
-- cancelled). Users asked: "cancelled sales should be allowed to be reopened
-- and re-edited".
--
-- spgenericsale_reopen   Cancelled -> Draft. Only a cancelled DRAFT: a reversed
--                        sale is also stored as Cancelled but carries a
--                        reversal and stays locked (trg_genericsale_reversedlock);
--                        it is fixed with "Edit & repost" instead. Nothing ever
--                        posted for a Draft, so reopening moves no money/stock.
--                        If the sale was a correcting draft (correctssaleid) and
--                        the reversed sale has since been corrected by another
--                        sale, the stale link is dropped -- otherwise the
--                        reopened draft would quietly become "the" correction.
-- spgenericsale_update   Edits a Draft: header + lines (lines are replaced).
--                        Same checks and totals as spgenericsale_insert. The
--                        API wraps it with spgenericproject_attach, which keeps
--                        the project on the replaced lines (carried over by
--                        position, or the new split the form sends).
--
-- Idempotent: CREATE OR REPLACE only; no table changes.

CREATE OR REPLACE FUNCTION public.spgenericsale_reopen(p_farmid text, p_saleid integer, p_by text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    s        record;
    v_other  integer;
    v_unlink integer := NULL;
BEGIN
    SELECT gs.status, gs.salereversalid, gs.correctssaleid, gs.isdeleted
      INTO s
      FROM genericsales gs
     WHERE gs.genericsaleid = p_saleid AND gs.farmid = p_farmid
       FOR UPDATE;

    IF NOT FOUND OR s.isdeleted THEN
        RAISE EXCEPTION 'Sale #% was not found.', p_saleid USING ERRCODE = 'P0001';
    END IF;
    IF s.salereversalid IS NOT NULL THEN
        RAISE EXCEPTION 'Sale #% was reversed, so it cannot be reopened. Use "Edit & repost" to enter it again.', p_saleid
            USING ERRCODE = 'P0001';
    END IF;
    IF s.status <> 'Cancelled' THEN
        RAISE EXCEPTION 'Only a cancelled sale can be reopened; sale #% is %.', p_saleid, s.status USING ERRCODE = 'P0001';
    END IF;

    -- A correcting draft whose reversed sale now has another live correction.
    IF s.correctssaleid IS NOT NULL THEN
        SELECT min(n.genericsaleid) INTO v_other
          FROM genericsales n
         WHERE n.farmid = p_farmid AND n.correctssaleid = s.correctssaleid
           AND n.genericsaleid <> p_saleid AND n.isdeleted = FALSE AND n.status <> 'Cancelled';
        IF v_other IS NOT NULL THEN
            v_unlink := s.correctssaleid;
        END IF;
    END IF;

    UPDATE genericsales gs
       SET status = 'Draft',
           cancelledby = NULL, cancelledat = NULL, cancellationreason = NULL,
           correctssaleid = CASE WHEN v_unlink IS NOT NULL THEN NULL ELSE gs.correctssaleid END,
           updatedat = (now() AT TIME ZONE 'utc')
     WHERE gs.genericsaleid = p_saleid AND gs.farmid = p_farmid;

    RETURN jsonb_build_object('saleId', p_saleid, 'unlinkedFrom', v_unlink, 'correctedBy', v_other);
END
$function$;

CREATE OR REPLACE FUNCTION public.spgenericsale_update(
    p_genericsaleid integer, p_farmid text,
    p_saledate timestamp without time zone DEFAULT NULL, p_genericcustomerid integer DEFAULT NULL,
    p_branchid integer DEFAULT NULL, p_salestype text DEFAULT 'WalkInSale', p_saleschannel text DEFAULT NULL,
    p_salespersonstaffid integer DEFAULT NULL, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0,
    p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL, p_genericcashaccountid integer DEFAULT NULL,
    p_receiptnumber text DEFAULT NULL, p_notes text DEFAULT NULL, p_updatedby text DEFAULT NULL,
    p_items jsonb DEFAULT NULL, p_applycreditamount numeric DEFAULT 0)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status    text;
    v_subtotal  numeric;
    v_total     numeric;
    v_balance   numeric;
    v_paystatus text;
BEGIN
    SELECT gs.status INTO v_status
      FROM genericsales gs
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid AND gs.isdeleted = FALSE
       FOR UPDATE;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'Sale #% was not found.', p_genericsaleid USING ERRCODE = 'P0001';
    END IF;
    IF v_status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a Draft sale can be edited; sale #% is %.', p_genericsaleid, v_status USING ERRCODE = 'P0001';
    END IF;

    -- The same line checks as spgenericsale_insert.
    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
        RAISE EXCEPTION 'Sale must have at least one item.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN
        RAISE EXCEPTION 'Item quantity must be greater than zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitprice numeric) WHERE it.unitprice < 0) THEN
        RAISE EXCEPTION 'Item unit price cannot be negative.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(unitfactor numeric)
               WHERE it.unitfactor IS NOT NULL AND it.unitfactor <= 0) THEN
        RAISE EXCEPTION 'Unit conversion factor must be greater than zero.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(itemtype text)
               WHERE it.itemtype NOT IN ('Product', 'Service')) THEN
        RAISE EXCEPTION 'Item type must be Product or Service.';
    END IF;
    IF EXISTS (
        SELECT 1 FROM jsonb_to_recordset(p_items) AS it(itemtype text, genericproductid integer, genericserviceid integer)
        WHERE (it.itemtype = 'Product' AND it.genericproductid IS NULL)
           OR (it.itemtype = 'Service' AND it.genericserviceid IS NULL)) THEN
        RAISE EXCEPTION 'Product items need GenericProductId; service items need GenericServiceId.';
    END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitprice - COALESCE(it.discountamount, 0)), 0)
      INTO v_subtotal
      FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitprice numeric, discountamount numeric);

    v_total   := v_subtotal - COALESCE(p_headerdiscountamount, 0) + COALESCE(p_taxamount, 0);
    v_balance := v_total - COALESCE(p_amountpaid, 0) - COALESCE(p_applycreditamount, 0);
    v_paystatus :=
        CASE
            WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) = 0 THEN 'Unpaid'
            WHEN (COALESCE(p_amountpaid, 0) + COALESCE(p_applycreditamount, 0)) >= v_total THEN 'Paid'
            ELSE 'Partial'
        END;

    UPDATE genericsales gs
       SET saledate = COALESCE(p_saledate, gs.saledate),
           genericcustomerid = p_genericcustomerid,
           -- The sale form does not show these; keep what the sale has unless sent.
           branchid = COALESCE(p_branchid, gs.branchid),
           salestype = COALESCE(p_salestype, gs.salestype),
           saleschannel = COALESCE(p_saleschannel, gs.saleschannel),
           salespersonstaffid = COALESCE(p_salespersonstaffid, gs.salespersonstaffid),
           subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
           taxamount = COALESCE(p_taxamount, 0), totalamount = v_total,
           amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
           paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
           receiptnumber = p_receiptnumber, notes = p_notes,
           applycreditamount = COALESCE(p_applycreditamount, 0),
           updatedat = (now() AT TIME ZONE 'utc')
     WHERE gs.genericsaleid = p_genericsaleid AND gs.farmid = p_farmid;

    -- A Draft has posted nothing, so its lines are simply replaced.
    DELETE FROM genericsaleitems WHERE genericsaleid = p_genericsaleid AND farmid = p_farmid;
    INSERT INTO genericsaleitems (
        genericsaleid, farmid, itemtype, genericproductid, genericserviceid,
        description, quantity, unitprice, discountamount, costamount, notes,
        saleunit, unitfactor
    )
    SELECT p_genericsaleid, p_farmid, it.itemtype, it.genericproductid, it.genericserviceid,
           it.description, it.quantity, it.unitprice, COALESCE(it.discountamount, 0),
           it.costamount, it.notes,
           NULLIF(btrim(it.saleunit), ''), COALESCE(it.unitfactor, 1)
    FROM   jsonb_to_recordset(p_items) AS it(
               itemtype text, genericproductid integer, genericserviceid integer,
               description text, quantity numeric, unitprice numeric,
               discountamount numeric, costamount numeric, notes text,
               saleunit text, unitfactor numeric);

    RETURN p_genericsaleid;
END
$function$;
