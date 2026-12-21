-- 704 (Gyimah): Advanced inventory tracking, stage 2 -- purchases.
--
-- A purchase line of a Batch or Serial item carries its breakdown while it is
-- a draft (genericpurchaseitems.trackingdraft, jsonb). Drafts may be incomplete.
-- On approval each line's breakdown becomes the PurchaseIn movement's
-- trackingdetail: new batches / units are created (or a not-owned unit is
-- bought back), the line's stock value is spread over the rows, and the cost
-- engine (701) makes one layer per row.
--
--   Batch line:  [{"batchId":3, "quantity":100}, {"lotNumber":"L7","expiryDate":"2027-01-31","quantity":50}]
--   Serial line: [{"identifier":"JTD…001","identifiers":{"reg":"GR-1"},"cost":110000,"condition":"New"}, …]
--                quantities are in the item's stock unit (quantity × unit factor).
--                Serial "cost" is the item's own price; the line's stock value
--                is shared out in proportion (equal shares when none given).
--
-- Also:
--   * spgenericpurchase_insert / _update keep the line's "tracking" array.
--   * spgenericpurchase_getbyid_rs2 returns trackingdraft + trackingmethod.
--   * spgenericpurchase_approve: the header is locked FOR UPDATE, sourcelineid
--     is written again (681 dropped it) and the stock-in carries trackingdetail.
--   * the pharmacy batch picker (setbatches) fills the breakdown of Batch items.
--   * spgenericpurchase_trackingstatus: "8 of 10 entered" per line, for the form.
--   * spgenericinventory_identifiercheck: which identifiers are already in stock.

ALTER TABLE genericpurchaseitems ADD COLUMN IF NOT EXISTS trackingdraft jsonb;

-- ─── the line's breakdown, checked and made real (approval only) ───────────
CREATE OR REPLACE FUNCTION public.fngenericpurchase_linetracking(
    p_farmid text, p_itemid integer, p_totalcost numeric, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    i        genericpurchaseitems%ROWTYPE;
    v_method text;
    v_name   text;
    v_qty    numeric;
    v_rows   jsonb;
    v_n      integer;
    v_sum    numeric;
    v_wsum   numeric;
    v_out    jsonb := '[]'::jsonb;
    v_r      record;
    v_id     integer;
    v_cost   numeric;
    v_left   numeric;
    v_lbl    text;
BEGIN
    SELECT * INTO i FROM genericpurchaseitems WHERE genericpurchaseitemid = p_itemid AND farmid = p_farmid;
    v_method := public.fngenericinventory_method(p_farmid, i.genericproductid);
    IF v_method = 'Quantity' THEN RETURN NULL; END IF;

    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = i.genericproductid;
    v_qty  := i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1);
    v_rows := CASE WHEN jsonb_typeof(i.trackingdraft) = 'array' THEN i.trackingdraft ELSE '[]'::jsonb END;
    v_left := round(COALESCE(p_totalcost, 0), 4);

    IF v_method = 'Batch' THEN
        -- nothing entered: one new batch (the pharmacy batch no. / expiry when set,
        -- else an internal reference); ensurebatch refuses it when the item requires details
        IF jsonb_array_length(v_rows) = 0 THEN
            v_rows := jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
                'lotNumber', i.batchnumber, 'expiryDate', i.expirydate, 'quantity', v_qty)));
        END IF;
        SELECT COALESCE(SUM(NULLIF(x->>'quantity', '')::numeric), 0), COUNT(*) INTO v_sum, v_n FROM jsonb_array_elements(v_rows) x;
        IF ABS(v_sum - v_qty) > 0.0005 THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — batches add up to % of %. Give every unit received a batch.',
                v_name, trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        FOR v_r IN SELECT x, ord, NULLIF(x->>'quantity', '')::numeric AS q
                   FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(x, ord) ORDER BY ord LOOP
            IF COALESCE(v_r.q, 0) <= 0 THEN
                RAISE EXCEPTION 'TrackingInvalid: % — every batch needs a quantity above 0.', v_name USING ERRCODE = 'P0001';
            END IF;
            IF NULLIF(v_r.x->>'expiryDate', '') IS NOT NULL
               AND (v_r.x->>'expiryDate')::date < public.fncompany_businessdate(p_farmid) THEN
                RAISE EXCEPTION 'TrackingInvalid: % — batch % expired on %. Expired stock cannot be bought in.',
                    v_name, COALESCE(v_r.x->>'lotNumber', '(new)'), v_r.x->>'expiryDate' USING ERRCODE = 'P0001';
            END IF;
            v_id := public.fngenericinventory_ensurebatch(p_farmid, i.genericproductid, v_r.x, p_by, 'Purchase', i.genericpurchaseid);
            -- the last row takes the rounding remainder, so the rows add up to the line exactly
            v_cost := CASE WHEN v_r.ord = v_n THEN v_left ELSE round(p_totalcost * v_r.q / v_qty, 4) END;
            v_left := v_left - v_cost;
            v_out := v_out || jsonb_build_object('batchId', v_id, 'quantity', v_r.q, 'cost', v_cost);
        END LOOP;
        RETURN v_out;
    END IF;

    -- Serial
    IF v_qty <> trunc(v_qty) THEN
        RAISE EXCEPTION 'TrackingInvalid: % is tracked item by item; the quantity must be a whole number.', v_name USING ERRCODE = 'P0001';
    END IF;
    v_n := jsonb_array_length(v_rows);
    IF v_n <> v_qty THEN
        v_lbl := lower((public.fngenericinventory_settings(p_farmid, i.genericproductid)).identifierlabel);
        RAISE EXCEPTION 'TrackingIncomplete: % — % of % items have their % entered.',
            v_name, v_n, trim(to_char(v_qty, 'FM999999990')), v_lbl USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) x
               WHERE NULLIF(btrim(x->>'identifier'), '') IS NOT NULL
               GROUP BY public.fngenericinventory_norm(x->>'identifier') HAVING COUNT(*) > 1) THEN
        RAISE EXCEPTION 'DuplicateUnit: % — the same identifier is entered twice on this line.', v_name USING ERRCODE = 'P0001';
    END IF;
    -- weights: each item's own price when every item has one, else equal shares
    SELECT CASE WHEN bool_and(NULLIF(x->>'cost', '')::numeric >= 0) AND SUM(NULLIF(x->>'cost', '')::numeric) > 0
                THEN SUM(NULLIF(x->>'cost', '')::numeric) END
    INTO v_wsum FROM jsonb_array_elements(v_rows) x;
    FOR v_r IN SELECT x, ord FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(x, ord) ORDER BY ord LOOP
        v_id := public.fngenericinventory_ensureunit(p_farmid, i.genericproductid, v_r.x, p_by);
        v_cost := CASE WHEN v_r.ord = v_n THEN v_left
                       WHEN v_wsum IS NOT NULL THEN round(p_totalcost * (v_r.x->>'cost')::numeric / v_wsum, 4)
                       ELSE round(p_totalcost / v_n, 4) END;
        v_left := v_left - v_cost;
        v_out := v_out || jsonb_build_object('unitId', v_id, 'quantity', 1, 'cost', v_cost);
    END LOOP;
    -- the same physical item twice on one purchase (two spellings of one identifier, or a unitId repeated)
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x GROUP BY x->>'unitId' HAVING COUNT(*) > 1) THEN
        RAISE EXCEPTION 'DuplicateUnit: % — the same item is entered twice on this purchase.', v_name USING ERRCODE = 'P0001';
    END IF;
    RETURN v_out;
END $$;

-- ─── the form's progress counter: what each tracked line still needs ───────
CREATE OR REPLACE FUNCTION public.spgenericpurchase_trackingstatus(p_farmid text, p_purchaseid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'genericPurchaseItemId', i.genericpurchaseitemid,
        'genericProductId', i.genericproductid,
        'method', p.trackingmethod,
        'required', i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1),
        'entered', CASE p.trackingmethod
                       WHEN 'Serial' THEN jsonb_array_length(COALESCE(i.trackingdraft, '[]'::jsonb))
                       ELSE (SELECT COALESCE(SUM(NULLIF(x->>'quantity', '')::numeric), 0)
                             FROM jsonb_array_elements(COALESCE(i.trackingdraft, '[]'::jsonb)) x) END)
        ORDER BY i.genericpurchaseitemid), '[]'::jsonb)
    FROM genericpurchaseitems i
    JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
    WHERE i.genericpurchaseid = p_purchaseid AND i.farmid = p_farmid AND p.trackingmethod <> 'Quantity';
$$;

-- ─── which identifiers are already known (duplicate check while typing / importing) ─
-- returns one row per identifier given that matches a recorded item, with its state
CREATE OR REPLACE FUNCTION public.spgenericinventory_identifiercheck(p_farmid text, p_productid integer, p_values jsonb)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH s AS (SELECT * FROM public.fngenericinventory_settings(p_farmid, p_productid)),
         v AS (SELECT DISTINCT btrim(x) AS val, public.fngenericinventory_norm(x) AS norm
               FROM jsonb_array_elements_text(COALESCE(p_values, '[]'::jsonb)) x WHERE btrim(x) <> '')
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'value', v.val, 'unitId', u.genericinventoryunitid, 'productId', u.genericproductid,
        'productName', p.productname, 'ownership', u.ownership, 'physical', u.physical,
        'disposition', u.disposition,
        -- bought back: a sold item may be acquired again on the same product
        'blocking', (u.genericproductid <> p_productid OR u.ownership = 'Owned' OR u.physical = 'Loaded'))), '[]'::jsonb)
    FROM v CROSS JOIN s
    JOIN genericinventoryunitidentifiers i ON i.farmid = p_farmid AND i.idkey = s.identifierkey AND i.normvalue = v.norm
                                         AND (i.uniquescope = 'Company' OR i.genericproductid = p_productid)
    JOIN genericinventoryunits u ON u.genericinventoryunitid = i.genericinventoryunitid
    JOIN genericproducts p ON p.genericproductid = u.genericproductid;
$$;

-- ─── insert / update keep each line's "tracking" array ──────────────────
CREATE OR REPLACE FUNCTION public.spgenericpurchase_insert(p_farmid text, p_purchasedate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_genericsupplierid integer DEFAULT NULL::integer, p_branchid integer DEFAULT NULL::integer, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0, p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL::text, p_genericcashaccountid integer DEFAULT NULL::integer, p_invoicenumber text DEFAULT NULL::text, p_receipturl text DEFAULT NULL::text, p_receivedbystaffid integer DEFAULT NULL::integer, p_notes text DEFAULT NULL::text, p_createdby text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_taxinclusive boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_purchaseid INT; v_subtotal NUMERIC := 0; v_total NUMERIC; v_balance NUMERIC;
    v_paymentstatus TEXT; v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
    v_inclusive BOOLEAN := FALSE;
BEGIN
    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
    FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text, tracking jsonb);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax; END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paymentstatus := CASE WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid' WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid' ELSE 'Partial' END;

    INSERT INTO GenericPurchases (FarmId, PurchaseDate, GenericSupplierId, BranchId, SubtotalAmount, DiscountAmount, TaxAmount, TotalAmount, AmountPaid, Balance, PaymentStatus, PaymentMethod, GenericCashAccountId, InvoiceNumber, ReceiptUrl, ReceivedByStaffId, Status, Notes, CreatedBy, CreatedAt)
    VALUES (p_farmid, COALESCE(p_purchasedate, (now() AT TIME ZONE 'utc')), p_genericsupplierid, p_branchid, v_subtotal, COALESCE(p_headerdiscountamount, 0), v_headertax, v_total, COALESCE(p_amountpaid, 0), GREATEST(v_balance, 0), v_paymentstatus, p_paymentmethod, p_genericcashaccountid, p_invoicenumber, p_receipturl, p_receivedbystaffid, 'Draft', p_notes, p_createdby, (now() AT TIME ZONE 'utc'))
    RETURNING GenericPurchaseId INTO v_purchaseid;

    IF v_autotax THEN
        -- 693 FIX: Use user's recoverability override (it.recoverability) when provided,
        -- otherwise fall back to the auto-resolved value from fngeneric_autotaxline.
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor,
            TaxMode, TaxProfileId, TaxRate, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount, TrackingDraft)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            -- 693: user override wins when provided
            COALESCE(NULLIF(it.recoverability, ''), tax.out_recoverability),
            CASE
                WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                    CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                         WHEN it.recoverability = 'NonRecoverable' THEN 0
                         ELSE COALESCE(tax.out_recoverypercent, 50) END
                ELSE tax.out_recoverypercent
            END,
            ROUND(tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2),
            ROUND(tax.out_taxamount - tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2),
            NULLIF(it.tracking, 'null'::jsonb)   -- 704
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO GenericPurchaseItems (GenericPurchaseId, FarmId, GenericProductId, Description, Quantity, UnitCost, DiscountAmount, Notes, PurchaseUnit, UnitFactor, TaxRate, TaxAmount, TaxInclusive, TrackingDraft)
        SELECT v_purchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, it.purchaseunit, COALESCE(NULLIF(it.unitfactor, 0), 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE), NULLIF(it.tracking, 'null'::jsonb)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb);
    END IF;

    RETURN v_purchaseid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericpurchase_update(p_genericpurchaseid integer, p_farmid text, p_purchasedate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_genericsupplierid integer DEFAULT NULL::integer, p_headerdiscountamount numeric DEFAULT 0, p_taxamount numeric DEFAULT 0, p_amountpaid numeric DEFAULT 0, p_paymentmethod text DEFAULT NULL::text, p_genericcashaccountid integer DEFAULT NULL::integer, p_invoicenumber text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_items jsonb DEFAULT NULL::jsonb, p_taxinclusive boolean DEFAULT NULL::boolean)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status text; v_subtotal numeric; v_total numeric; v_balance numeric;
    v_paystatus text; v_autotax BOOLEAN := FALSE;
    v_linetaxtotal NUMERIC := 0; v_headertax NUMERIC;
    v_inclusive BOOLEAN := FALSE;
BEGIN
    SELECT status INTO v_status FROM genericpurchases WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid AND isdeleted = FALSE FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Purchase #% was not found.', p_genericpurchaseid USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Only a Draft purchase can be edited; purchase #% is %.', p_genericpurchaseid, v_status USING ERRCODE = 'P0001'; END IF;

    IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'Purchase must have at least one item.'; END IF;
    IF EXISTS (SELECT 1 FROM jsonb_to_recordset(p_items) AS it(quantity numeric) WHERE it.quantity <= 0) THEN RAISE EXCEPTION 'Item quantity must be greater than zero.'; END IF;

    SELECT COALESCE(SUM(it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), 0) INTO v_subtotal
      FROM jsonb_to_recordset(p_items) AS it(quantity numeric, unitcost numeric, discountamount numeric);

    SELECT TaxEnabled, COALESCE(DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive'
      INTO v_autotax, v_inclusive FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);
    v_inclusive := COALESCE(p_taxinclusive, v_inclusive, FALSE);

    IF v_autotax THEN
        SELECT COALESCE(SUM(tax.out_taxamount), 0) INTO v_linetaxtotal
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
        v_headertax := CASE WHEN v_linetaxtotal > 0 THEN v_linetaxtotal ELSE COALESCE(p_taxamount, 0) END;
    ELSE
        v_headertax := COALESCE(p_taxamount, 0);
    END IF;

    IF v_inclusive THEN v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0);
    ELSE v_total := v_subtotal - COALESCE(p_headerdiscountamount, 0) + v_headertax; END IF;
    v_balance := v_total - COALESCE(p_amountpaid, 0);
    v_paystatus := CASE WHEN COALESCE(p_amountpaid, 0) = 0 THEN 'Unpaid' WHEN COALESCE(p_amountpaid, 0) >= v_total THEN 'Paid' ELSE 'Partial' END;

    UPDATE genericpurchases SET purchasedate = COALESCE(p_purchasedate, purchasedate), genericsupplierid = p_genericsupplierid,
        subtotalamount = v_subtotal, discountamount = COALESCE(p_headerdiscountamount, 0),
        taxamount = v_headertax, totalamount = v_total,
        amountpaid = COALESCE(p_amountpaid, 0), balance = GREATEST(v_balance, 0), paymentstatus = v_paystatus,
        paymentmethod = p_paymentmethod, genericcashaccountid = p_genericcashaccountid,
        invoicenumber = p_invoicenumber, notes = p_notes, updatedat = (now() AT TIME ZONE 'utc')
    WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid;

    DELETE FROM genericpurchaseitems WHERE genericpurchaseid = p_genericpurchaseid AND farmid = p_farmid;

    IF v_autotax THEN
        -- 693 FIX: Use user's recoverability override when provided
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor,
            taxmode, taxprofileid, taxrate, taxamount, taxinclusive,
            recoverability, recoverypercent, recoverableamount, nonrecoverableamount, trackingdraft)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1),
            tax.out_taxmode, tax.out_profileid, tax.out_taxrate, tax.out_taxamount, tax.out_taxinclusive,
            COALESCE(NULLIF(it.recoverability, ''), tax.out_recoverability),
            CASE
                WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                    CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                         WHEN it.recoverability = 'NonRecoverable' THEN 0
                         ELSE COALESCE(tax.out_recoverypercent, 50) END
                ELSE tax.out_recoverypercent
            END,
            ROUND(tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2),
            ROUND(tax.out_taxamount - tax.out_taxamount *
                CASE
                    WHEN it.recoverability IS NOT NULL AND it.recoverability != '' THEN
                        CASE WHEN it.recoverability = 'FullyRecoverable' THEN 100
                             WHEN it.recoverability = 'NonRecoverable' THEN 0
                             ELSE COALESCE(tax.out_recoverypercent, 50) END
                    ELSE tax.out_recoverypercent
                END / 100, 2),
            NULLIF(it.tracking, 'null'::jsonb)   -- 704
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text, tracking jsonb)
        CROSS JOIN LATERAL fngeneric_autotaxline(p_farmid, 'Purchase', 'Product', it.genericproductid, (it.quantity * it.unitcost - COALESCE(it.discountamount, 0)), it.taxmode, it.taxrate, it.taxamount, it.taxinclusive) AS tax;
    ELSE
        INSERT INTO genericpurchaseitems (genericpurchaseid, farmid, genericproductid, description, quantity, unitcost, discountamount, notes, purchaseunit, unitfactor, taxrate, taxamount, taxinclusive, trackingdraft)
        SELECT p_genericpurchaseid, p_farmid, it.genericproductid, it.description, it.quantity, it.unitcost, COALESCE(it.discountamount, 0), it.notes, NULLIF(btrim(it.purchaseunit), ''), COALESCE(it.unitfactor, 1), COALESCE(it.taxrate, 0), COALESCE(it.taxamount, 0), COALESCE(it.taxinclusive, FALSE), NULLIF(it.tracking, 'null'::jsonb)
        FROM jsonb_to_recordset(p_items) AS it(genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, notes text, purchaseunit text, unitfactor numeric, taxrate numeric, taxamount numeric, taxinclusive boolean, tracking jsonb);
    END IF;

    RETURN p_genericpurchaseid;
END;
$function$;

-- ─── approval: header + products locked, sourcelineid back, breakdown on the stock-in ─
CREATE OR REPLACE FUNCTION public.spgenericpurchase_approve(p_genericpurchaseid integer, p_farmid text, p_approvedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status TEXT;
    v_supplierid INT;
    v_cashaccountid INT;
    v_amountpaid NUMERIC;
    v_balance NUMERIC;
    v_purchasedate TIMESTAMP;
    v_invoicenumber TEXT;
    v_totalamount NUMERIC;
    v_taxamount NUMERIC;
    v_cashnewbalance NUMERIC := NULL;
    v_cashallowneg BOOLEAN;
    v_cashcurrent NUMERIC;
    v_suppliernewbalance NUMERIC;
    v_expenseid INT;
    v_suppliername TEXT;
    v_autotax BOOLEAN := FALSE;
    v_total_recoverable NUMERIC := 0;
    v_total_nonrecoverable NUMERIC := 0;
    v_pretax_amount NUMERIC;
    v_catid INT;
    -- 681: actual recoverability from items
    v_actual_recoverability TEXT;
    v_distinct_modes INT;
BEGIN
    -- Idempotent
    IF EXISTS (SELECT 1 FROM genericpurchases pu WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid AND pu.status = 'Approved') THEN
        RETURN;
    END IF;

    SELECT pu.status, pu.genericsupplierid, pu.genericcashaccountid,
           pu.amountpaid, pu.balance, pu.purchasedate, pu.invoicenumber, pu.totalamount, pu.taxamount
    INTO v_status, v_supplierid, v_cashaccountid,
         v_amountpaid, v_balance, v_purchasedate, v_invoicenumber, v_totalamount, v_taxamount
    FROM genericpurchases pu
    WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid AND pu.isdeleted = FALSE
    FOR UPDATE;   -- 704: one approval at a time

    IF v_status IS NULL THEN RAISE EXCEPTION 'Purchase % not found.', p_genericpurchaseid; END IF;
    IF v_status = 'Approved' THEN RETURN; END IF;   -- 704: approved by a concurrent call while we waited
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Purchase cannot be approved from status %.', v_status; END IF;
    IF (v_amountpaid > 0 AND v_cashaccountid IS NULL) THEN RAISE EXCEPTION 'AmountPaid > 0 but no cash account set.'; END IF;
    IF (v_balance > 0 AND v_supplierid IS NULL) THEN RAISE EXCEPTION 'Unpaid balance but no supplier attached.'; END IF;

    -- Check auto-tax
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    IF v_supplierid IS NOT NULL THEN
        SELECT s.suppliername INTO v_suppliername FROM genericsuppliers s WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid;
    END IF;

    -- Cash overdraft check
    IF (v_amountpaid > 0) THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_cashallowneg, v_cashcurrent
        FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid LIMIT 1;
        IF v_cashcurrent IS NULL THEN RAISE EXCEPTION 'Cash account not found.'; END IF;
        v_cashnewbalance := v_cashcurrent - v_amountpaid;
        IF (v_cashnewbalance < 0 AND v_cashallowneg = FALSE) THEN RAISE EXCEPTION 'Would push cash account negative.'; END IF;
    END IF;

    -- Calculate recoverable/non-recoverable totals from ACTUAL item data
    IF v_autotax THEN
        SELECT COALESCE(SUM(COALESCE(i.RecoverableAmount, 0)), 0),
               COALESCE(SUM(COALESCE(i.NonRecoverableAmount, 0)), 0)
        INTO v_total_recoverable, v_total_nonrecoverable
        FROM GenericPurchaseItems i
        WHERE i.GenericPurchaseId = p_genericpurchaseid;

        -- 681 FIX: Determine actual recoverability classification from items
        SELECT COUNT(DISTINCT COALESCE(i.Recoverability, 'FullyRecoverable'))
        INTO v_distinct_modes
        FROM GenericPurchaseItems i
        WHERE i.GenericPurchaseId = p_genericpurchaseid
          AND COALESCE(i.TaxAmount, 0) > 0;

        IF v_distinct_modes <= 1 THEN
            -- All items have the same classification
            SELECT COALESCE(i.Recoverability, 'FullyRecoverable')
            INTO v_actual_recoverability
            FROM GenericPurchaseItems i
            WHERE i.GenericPurchaseId = p_genericpurchaseid
              AND COALESCE(i.TaxAmount, 0) > 0
            LIMIT 1;
        ELSE
            -- Mixed: items have different recoverability
            v_actual_recoverability := 'PartiallyRecoverable';
        END IF;

        -- Default if no taxable items found
        v_actual_recoverability := COALESCE(v_actual_recoverability, 'FullyRecoverable');
    ELSE
        v_actual_recoverability := 'FullyRecoverable';
    END IF;

    v_pretax_amount := v_totalamount - COALESCE(v_taxamount, 0);

    -- Resolve expense category for this company
    v_catid := fngeneric_purchaseexpensecategory(p_farmid);

    -- 704: lock the stocked products in a fixed order (no deadlock with a concurrent sale)
    PERFORM 1 FROM genericproducts p
    WHERE p.farmid = p_farmid AND p.genericproductid IN (SELECT i.genericproductid FROM genericpurchaseitems i WHERE i.genericpurchaseid = p_genericpurchaseid)
    ORDER BY p.genericproductid FOR UPDATE;
    -- the method each line was received under, kept with the line
    UPDATE genericpurchaseitems i SET trackingmethod = p.trackingmethod
    FROM genericproducts p
    WHERE p.genericproductid = i.genericproductid AND p.farmid = p_farmid AND i.genericpurchaseid = p_genericpurchaseid;

    -- Mark approved
    UPDATE genericpurchases pu SET status = 'Approved', approvedby = p_approvedby,
           approvedat = (now() AT TIME ZONE 'utc'), updatedat = (now() AT TIME ZONE 'utc')
    WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid;

    -- Inventory: stock in with TAX-ADJUSTED unit cost
    IF v_autotax THEN
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat, sourcelineid, trackingdetail)
        SELECT p_farmid, i.genericproductid, v_purchasedate, 'PurchaseIn',
               i.quantity * i.unitfactor,
               (i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0)) / NULLIF(i.quantity * i.unitfactor, 0),
               i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0),
               'Purchase', p_genericpurchaseid,
               'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text)
                   || CASE WHEN i.purchaseunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.purchaseunit || ')' ELSE '' END,
               p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'),
               i.genericpurchaseitemid,
               public.fngenericpurchase_linetracking(p_farmid, i.genericpurchaseitemid, i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0), p_approvedby)   -- 704
        FROM genericpurchaseitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericpurchaseid = p_genericpurchaseid AND p.trackinventory = TRUE
        ORDER BY i.genericpurchaseitemid;
    ELSE
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat, sourcelineid, trackingdetail)
        SELECT p_farmid, i.genericproductid, v_purchasedate, 'PurchaseIn',
               i.quantity * i.unitfactor, i.unitcost / i.unitfactor, i.unitcost * i.quantity,
               'Purchase', p_genericpurchaseid,
               'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text)
                   || CASE WHEN i.purchaseunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.purchaseunit || ')' ELSE '' END,
               p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'),
               i.genericpurchaseitemid,
               public.fngenericpurchase_linetracking(p_farmid, i.genericpurchaseitemid, i.unitcost * i.quantity, p_approvedby)   -- 704
        FROM genericpurchaseitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericpurchaseid = p_genericpurchaseid AND p.trackinventory = TRUE
        ORDER BY i.genericpurchaseitemid;
    END IF;

    UPDATE genericproducts p SET currentstock = p.currentstock + x.qty, updatedat = (now() AT TIME ZONE 'utc')
    FROM (SELECT i.genericproductid, SUM(i.quantity * i.unitfactor) AS qty
          FROM genericpurchaseitems i WHERE i.genericpurchaseid = p_genericpurchaseid AND i.farmid = p_farmid GROUP BY i.genericproductid) x
    WHERE x.genericproductid = p.genericproductid AND p.trackinventory = TRUE AND p.farmid = p_farmid;

    -- Cash out
    IF (v_amountpaid > 0) THEN
        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_cashaccountid, v_purchasedate, 'CashOut', 'Purchase', p_genericpurchaseid, -v_amountpaid, v_cashnewbalance, 'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'));
        UPDATE genericcashaccounts ca SET currentbalance = v_cashnewbalance, updatedat = (now() AT TIME ZONE 'utc') WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid;
    END IF;

    -- Supplier ledger
    IF (v_balance > 0 AND v_supplierid IS NOT NULL) THEN
        SELECT s.currentbalance + v_balance INTO v_suppliernewbalance FROM genericsuppliers s WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid LIMIT 1;
        INSERT INTO genericsupplierledger (farmid, genericsupplierid, transactiondate, transactiontype, purchaseid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_supplierid, v_purchasedate, 'PurchaseCredit', p_genericpurchaseid, 0, v_balance, v_suppliernewbalance, 'Credit on purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby);
        UPDATE genericsuppliers s SET currentbalance = v_suppliernewbalance, updatedat = (now() AT TIME ZONE 'utc') WHERE s.genericsupplierid = v_supplierid AND s.farmid = p_farmid;
    END IF;

    -- Auto-create expense (681: use actual recoverability, not hardcoded)
    IF v_autotax AND (v_total_recoverable > 0 OR v_total_nonrecoverable > 0) THEN
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, pretaxamount, taxamount, taxrate, taxmode,
            recoverability, recoverableamount, nonrecoverableamount,
            amountpaid, balance, paymentmethod, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate, v_catid,
                v_pretax_amount + v_total_nonrecoverable,
                v_pretax_amount,
                COALESCE(v_taxamount, 0), NULL, 'Auto',
                v_actual_recoverability,  -- 681 FIX: actual classification, not hardcoded
                v_total_recoverable, v_total_nonrecoverable,
                v_amountpaid, v_balance,
                CASE WHEN v_amountpaid > 0 THEN 'Cash' ELSE 'Credit' END,
                v_cashaccountid, v_supplierid,
                'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE(' — ' || v_suppliername, ''),
                'Auto-created from purchase approval', 'Approved', 'Purchase', p_genericpurchaseid,
                p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'))
        RETURNING genericexpenseid INTO v_expenseid;
    ELSE
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, amount, amountpaid, balance, paymentmethod, genericcashaccountid, genericsupplierid, description, notes, status, sourcetype, sourceid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_purchasedate, v_catid, COALESCE(v_totalamount, v_amountpaid + v_balance),
                v_amountpaid, v_balance,
                CASE WHEN v_amountpaid > 0 THEN 'Cash' ELSE 'Credit' END,
                v_cashaccountid, v_supplierid,
                'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text) || COALESCE(' — ' || v_suppliername, ''),
                'Auto-created from purchase approval', 'Approved', 'Purchase', p_genericpurchaseid,
                p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'))
        RETURNING genericexpenseid INTO v_expenseid;
    END IF;

    UPDATE genericpurchases pu SET genericexpenseid = v_expenseid WHERE pu.genericpurchaseid = p_genericpurchaseid AND pu.farmid = p_farmid;

    -- Supplier payment
    IF (v_amountpaid > 0 AND v_supplierid IS NOT NULL) THEN
        INSERT INTO genericsupplierpayments (farmid, genericsupplierid, paymentdate, amount, paymentmethod, genericcashaccountid, referenceno, notes, status, linkedpurchaseid, linkedexpenseid, createdby, approvedby, approvedat, createdat, updatedat)
        VALUES (p_farmid, v_supplierid, v_purchasedate, v_amountpaid, 'Cash', v_cashaccountid, v_invoicenumber, 'Auto-created from purchase #' || p_genericpurchaseid::text, 'Approved', p_genericpurchaseid, v_expenseid, p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'), (now() AT TIME ZONE 'utc'));
    END IF;

    -- Tax financial recognition (630)
    IF v_autotax AND COALESCE(v_taxamount, 0) > 0 THEN
        -- Input tax entry
        INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
        VALUES (p_farmid, v_purchasedate, 'InputTax', 'Purchase', p_genericpurchaseid, NULL, COALESCE(v_taxamount, 0), 0,
                'Purchase tax on ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, (now() AT TIME ZONE 'utc'));

        IF v_total_recoverable > 0 THEN
            INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, taxauthorityid, debitamount, creditamount, description, createdby, createdat)
            VALUES (p_farmid, v_purchasedate, 'InputTaxCredit', 'Purchase', p_genericpurchaseid, NULL, v_total_recoverable, 0,
                    'Recoverable tax on ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text), p_approvedby, (now() AT TIME ZONE 'utc'));
        END IF;
    END IF;

END;
$function$;

-- ─── the lines read back with their breakdown ─────────────────────────────
DROP FUNCTION IF EXISTS public.spgenericpurchase_getbyid_rs2(integer, text);
CREATE OR REPLACE FUNCTION public.spgenericpurchase_getbyid_rs2(p_genericpurchaseid integer, p_farmid text)
 RETURNS TABLE(genericpurchaseitemid integer, genericpurchaseid integer, farmid text, genericproductid integer, description text, quantity numeric, unitcost numeric, discountamount numeric, linetotal numeric, notes text, purchaseunit text, unitfactor numeric, taxmode text, taxprofileid integer, taxrate numeric, taxamount numeric, taxinclusive boolean, recoverability text, recoverypercent numeric, recoverableamount numeric, nonrecoverableamount numeric, trackingdraft jsonb, trackingmethod text)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    SELECT i.genericpurchaseitemid, i.genericpurchaseid, i.farmid::text, i.genericproductid,
           i.description::text, i.quantity, i.unitcost, i.discountamount, i.linetotal, i.notes::text,
           i.purchaseunit::text, i.unitfactor,
           i.taxmode::text, i.taxprofileid, i.taxrate, i.taxamount, i.taxinclusive,
           i.recoverability::text, i.recoverypercent, i.recoverableamount, i.nonrecoverableamount,
           i.trackingdraft, COALESCE(i.trackingmethod, p.trackingmethod, 'Quantity')::text
    FROM   genericpurchaseitems i
    LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = i.farmid
    WHERE  i.genericpurchaseid = p_genericpurchaseid AND i.farmid = p_farmid
    ORDER  BY i.genericpurchaseitemid;
END
$function$;

-- ─── pharmacy batch picker fills the breakdown ──────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericpurchase_setbatches(p_farmid text, p_purchaseid integer, p_lines jsonb)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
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
            SELECT b.expirydate INTO v_exp FROM genericinventorybatches b   -- 704: the tracking batches
            WHERE b.farmid = p_farmid AND b.genericproductid = v_r.genericproductid
              AND lower(trim(b.lotnumber)) = lower(v_bn) AND b.expirydate IS NOT NULL
            ORDER BY b.genericinventorybatchid LIMIT 1;
        END IF;

        IF v_exp IS NOT NULL AND v_exp < public.fncompany_businessdate(p_farmid::text) THEN
            RAISE EXCEPTION '%: the expiry date % has already passed. Expired stock cannot be bought in; check the date on the pack.',
                COALESCE(v_r.productname, 'A line'), to_char(v_exp, 'YYYY-MM-DD');
        END IF;

        v_why := fngenericbatch_conflict(p_farmid, v_r.genericproductid, v_bn, v_exp, NULL);
        IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why; END IF;

        UPDATE genericpurchaseitems gi
        SET batchnumber = v_bn, expirydate = v_exp,
            -- 704: a Batch item's breakdown is this one batch for the whole line
            trackingdraft = CASE WHEN public.fngenericinventory_method(p_farmid, gi.genericproductid) = 'Batch'
                                      AND (v_bn IS NOT NULL OR v_exp IS NOT NULL)
                                 THEN jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('lotNumber', v_bn, 'expiryDate', v_exp,
                                          'quantity', gi.quantity * COALESCE(NULLIF(gi.unitfactor, 0), 1))))
                                 ELSE gi.trackingdraft END
        WHERE gi.genericpurchaseitemid = v_r.genericpurchaseitemid;
    END LOOP;
END
$function$;
