-- 714: Return chosen goods to the supplier (Generic), for Quantity, Batch and Serial items.
--  * A return names a purchase, its lines, the quantity and (batch / serial) exactly which batches or items go back.
--  * Stock leaves with a 'SupplierReturnOut' movement referenced to the purchase: the cost engine RETIRES that purchase's
--    own layers (no cost of sales is recognized; the deferred part simply leaves inventory).
--  * Money: the return's value (the line's share of the purchase total, tax included) first reduces what is still owed
--    on the purchase; anything already paid becomes supplier credit, or is refunded into a cash account through the
--    existing supplier refund (credit first, then refund from it), so every report that shows supplier credit / refunds
--    shows it without change.
--  * The purchase's expense row (the part expensed at purchase) drops by the expensed share of what went back.
--  * A return can be reversed: the same batches / items come back at the same cost layers (exact restore).
-- Also in 714:
--  * A reserved item can no longer be written off, transferred or sent back while reserved (only its own order may take it).
--  * Two people selling the same item: the second is told which item is gone, not "Insufficient stock".
--  * A purchase with goods returned cannot be fully reversed until those returns are reversed.
-- Known limit: Tax Management reads input tax from purchase lines and is not reduced by a part return.

CREATE TABLE IF NOT EXISTS genericsupplierreturns (
    supplierreturnid     serial PRIMARY KEY,
    farmid               text NOT NULL,
    returnnumber         text NOT NULL,
    genericpurchaseid    integer NOT NULL REFERENCES genericpurchases (genericpurchaseid),
    genericsupplierid    integer,
    returndate           timestamp NOT NULL,
    reason               text NOT NULL,
    handling             text NOT NULL CHECK (handling IN ('KeepAsCredit', 'Refund')),
    genericcashaccountid integer,
    returnamount         numeric(14,2) NOT NULL DEFAULT 0,
    taxamount            numeric(14,2) NOT NULL DEFAULT 0,
    costamount           numeric(14,2) NOT NULL DEFAULT 0,
    balancereduced       numeric(14,2) NOT NULL DEFAULT 0,
    creditcreated        numeric(14,2) NOT NULL DEFAULT 0,
    refunded             numeric(14,2) NOT NULL DEFAULT 0,
    creditpaymentid      integer,
    refundid             integer,
    status               text NOT NULL DEFAULT 'Posted' CHECK (status IN ('Posted', 'Reversed')),
    requestkey           text,
    createdby            text,
    createdat            timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reversedby           text,
    reversedat           timestamp,
    reversalreason       text
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsupplierreturns_number ON genericsupplierreturns (farmid, returnnumber);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsupplierreturns_key ON genericsupplierreturns (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericsupplierreturns_purchase ON genericsupplierreturns (farmid, genericpurchaseid);

CREATE TABLE IF NOT EXISTS genericsupplierreturnlines (
    supplierreturnlineid  serial PRIMARY KEY,
    supplierreturnid      integer NOT NULL REFERENCES genericsupplierreturns (supplierreturnid) ON DELETE CASCADE,
    farmid                text NOT NULL,
    genericpurchaseitemid integer NOT NULL,
    genericproductid      integer NOT NULL,
    quantity              numeric NOT NULL CHECK (quantity > 0),   -- base units
    amount                numeric(14,2) NOT NULL DEFAULT 0,
    taxamount             numeric(14,2) NOT NULL DEFAULT 0,
    costamount            numeric(14,2) NOT NULL DEFAULT 0,
    tracking              jsonb,
    movementid            integer,
    reversalmovementid    integer
);
CREATE INDEX IF NOT EXISTS ix_genericsupplierreturnlines_return ON genericsupplierreturnlines (supplierreturnid);
CREATE INDEX IF NOT EXISTS ix_genericsupplierreturnlines_movement ON genericsupplierreturnlines (movementid);

-- ─── the money a line stands for: its share of the purchase total (discounts and tax included) ──
CREATE OR REPLACE FUNCTION public.fngenericpurchase_linepayable(p_itemid integer)
RETURNS numeric LANGUAGE sql STABLE AS $f$
    WITH pu AS (
        SELECT p.* FROM genericpurchases p JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
        WHERE i.genericpurchaseitemid = p_itemid
    ), raw AS (
        SELECT i.genericpurchaseitemid,
               (i.quantity * i.unitcost - COALESCE(i.discountamount, 0))
               * CASE WHEN COALESCE(pu.subtotalamount, 0) > 0 THEN 1 - COALESCE(pu.discountamount, 0) / pu.subtotalamount ELSE 1 END
               + CASE WHEN COALESCE(i.taxinclusive, false) THEN 0 ELSE COALESCE(i.taxamount, 0) END AS amt
        FROM genericpurchaseitems i, pu WHERE i.genericpurchaseid = pu.genericpurchaseid
    )
    SELECT CASE WHEN (SELECT SUM(amt) FROM raw) > 0 AND (SELECT totalamount FROM pu) IS NOT NULL
                THEN (SELECT amt FROM raw WHERE genericpurchaseitemid = p_itemid) * (SELECT totalamount FROM pu) / (SELECT SUM(amt) FROM raw)
                ELSE (SELECT amt FROM raw WHERE genericpurchaseitemid = p_itemid) END;
$f$;

-- ─── what of a purchase can still go back ────────────────────────────────────
CREATE OR REPLACE FUNCTION public.fngenericpurchase_returnable(p_farmid text, p_purchaseid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH pu AS (SELECT * FROM genericpurchases WHERE genericpurchaseid = p_purchaseid AND farmid = p_farmid AND NOT isdeleted),
    items AS (
        SELECT i.*, p.productname, COALESCE(i.trackingmethod, p.trackingmethod, 'Quantity') AS method, p.trackinventory,
               i.quantity * i.unitfactor AS baseqty, public.fngenericpurchase_linepayable(i.genericpurchaseitemid) AS payable,
               COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS uom
        FROM genericpurchaseitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid
        WHERE i.genericpurchaseid = p_purchaseid AND i.farmid = p_farmid
    ), lay AS (
        SELECT it.genericpurchaseitemid, l.genericcostlayerid, l.genericbatchid, l.genericunitid, l.remainingquantity
        FROM items it
        JOIN genericcostlayers l ON l.farmid = p_farmid AND l.genericproductid = it.genericproductid
             AND l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid AND l.remainingquantity > 0
        JOIN genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid AND sm.quantity > 0
        WHERE sm.sourcelineid = it.genericpurchaseitemid OR sm.sourcelineid IS NULL
    ), ret AS (
        SELECT rl.genericpurchaseitemid, SUM(rl.quantity) AS q
        FROM genericsupplierreturnlines rl JOIN genericsupplierreturns r ON r.supplierreturnid = rl.supplierreturnid AND r.status = 'Posted'
        WHERE r.farmid = p_farmid AND r.genericpurchaseid = p_purchaseid GROUP BY 1
    )
    SELECT jsonb_build_object(
        'purchaseId', pu.genericpurchaseid, 'invoiceNumber', pu.invoicenumber, 'purchaseDate', pu.purchasedate,
        'supplierId', pu.genericsupplierid,
        'supplierName', (SELECT s.suppliername FROM genericsuppliers s WHERE s.genericsupplierid = pu.genericsupplierid),
        'status', pu.status, 'owed', COALESCE(pu.balance, 0), 'cashAccountId', pu.genericcashaccountid,
        'canReturn', pu.status = 'Approved' AND pu.purchasereversalid IS NULL,
        'returns', COALESCE((SELECT jsonb_agg(jsonb_build_object('returnId', r.supplierreturnid, 'number', r.returnnumber,
                        'date', r.returndate, 'amount', r.returnamount, 'status', r.status) ORDER BY r.supplierreturnid)
                    FROM genericsupplierreturns r WHERE r.farmid = p_farmid AND r.genericpurchaseid = p_purchaseid), '[]'::jsonb),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'itemId', it.genericpurchaseitemid, 'productId', it.genericproductid,
            'name', COALESCE(NULLIF(btrim(it.description), ''), it.productname), 'unit', it.uom,
            'method', it.method, 'quantity', it.baseqty, 'returned', COALESCE(ret.q, 0),
            'available', COALESCE((SELECT SUM(x.remainingquantity) FROM lay x
                                   WHERE x.genericpurchaseitemid = it.genericpurchaseitemid
                                     AND (x.genericunitid IS NULL OR EXISTS (SELECT 1 FROM genericinventoryunits u
                                          WHERE u.genericinventoryunitid = x.genericunitid AND u.ownership = 'Owned' AND u.physical = 'InStock'))), 0),
            'unitAmount', CASE WHEN it.baseqty > 0 THEN round(it.payable / it.baseqty, 6) ELSE 0 END,
            'unitTax', CASE WHEN it.baseqty > 0 THEN round(COALESCE(it.taxamount, 0) / it.baseqty, 6) ELSE 0 END,
            'batches', CASE WHEN it.method = 'Batch' THEN (
                SELECT jsonb_agg(jsonb_build_object('batchId', b.genericinventorybatchid, 'label', COALESCE(b.lotnumber, b.internalref),
                                 'expiryDate', b.expirydate, 'status', b.status, 'available', q.qty)
                                 ORDER BY b.expirydate NULLS LAST, b.genericinventorybatchid)
                FROM (SELECT x.genericbatchid, SUM(x.remainingquantity) AS qty FROM lay x
                      WHERE x.genericpurchaseitemid = it.genericpurchaseitemid GROUP BY 1) q
                JOIN genericinventorybatches b ON b.genericinventorybatchid = q.genericbatchid) END,
            'units', CASE WHEN it.method = 'Serial' THEN (
                SELECT jsonb_agg(jsonb_build_object('unitId', u.genericinventoryunitid, 'label', u.identifiervalue,
                                 'reserved', u.availability = 'Reserved') ORDER BY u.identifiervalue)
                FROM lay x JOIN genericinventoryunits u ON u.genericinventoryunitid = x.genericunitid
                WHERE x.genericpurchaseitemid = it.genericpurchaseitemid AND u.ownership = 'Owned' AND u.physical = 'InStock') END
          ) ORDER BY it.genericpurchaseitemid)
          FROM items it LEFT JOIN ret ON ret.genericpurchaseitemid = it.genericpurchaseitemid
          WHERE it.trackinventory), '[]'::jsonb))
    FROM pu;
$f$;

-- ─── one return, read back ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericsupplierreturn_get(p_farmid text, p_returnid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'returnId', r.supplierreturnid, 'number', r.returnnumber, 'purchaseId', r.genericpurchaseid,
        'invoiceNumber', pu.invoicenumber, 'supplierId', r.genericsupplierid, 'supplierName', s.suppliername,
        'date', r.returndate, 'reason', r.reason, 'handling', r.handling, 'cashAccountId', r.genericcashaccountid,
        'amount', r.returnamount, 'tax', r.taxamount, 'balanceReduced', r.balancereduced,
        'credit', r.creditcreated, 'refund', r.refunded, 'refundId', r.refundid, 'creditPaymentId', r.creditpaymentid,
        'status', r.status, 'createdBy', r.createdby, 'createdAt', r.createdat,
        'reversedBy', r.reversedby, 'reversedAt', r.reversedat, 'reversalReason', r.reversalreason,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'itemId', rl.genericpurchaseitemid, 'productId', rl.genericproductid,
                    'name', COALESCE(NULLIF(btrim(pi.description), ''), p.productname),
                    'quantity', rl.quantity, 'amount', rl.amount, 'tax', rl.taxamount,
                    'tracking', (SELECT jsonb_agg(jsonb_build_object(
                                     'kind', CASE WHEN x->>'unitId' IS NOT NULL THEN 'unit' ELSE 'batch' END,
                                     'label', COALESCE(u.identifiervalue, b.lotnumber, b.internalref),
                                     'quantity', (x->>'quantity')::numeric, 'expiryDate', b.expirydate))
                                 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(rl.tracking) = 'array' THEN rl.tracking ELSE '[]'::jsonb END) x
                                 LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = NULLIF(x->>'unitId', '')::int
                                 LEFT JOIN genericinventorybatches b ON b.genericinventorybatchid = NULLIF(x->>'batchId', '')::int))
                  ORDER BY rl.supplierreturnlineid)
                  FROM genericsupplierreturnlines rl
                  JOIN genericproducts p ON p.genericproductid = rl.genericproductid
                  LEFT JOIN genericpurchaseitems pi ON pi.genericpurchaseitemid = rl.genericpurchaseitemid
                  WHERE rl.supplierreturnid = r.supplierreturnid), '[]'::jsonb))
    FROM genericsupplierreturns r
    JOIN genericpurchases pu ON pu.genericpurchaseid = r.genericpurchaseid
    LEFT JOIN genericsuppliers s ON s.genericsupplierid = r.genericsupplierid
    WHERE r.farmid = p_farmid AND r.supplierreturnid = p_returnid;
$f$;

CREATE OR REPLACE FUNCTION public.spgenericsupplierreturn_list(p_farmid text, p_filter jsonb)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(public.spgenericsupplierreturn_get(p_farmid, r.supplierreturnid) ORDER BY r.returndate DESC, r.supplierreturnid DESC), '[]'::jsonb)
    FROM genericsupplierreturns r
    WHERE r.farmid = p_farmid
      AND (NULLIF(p_filter->>'purchaseId', '') IS NULL OR r.genericpurchaseid = (p_filter->>'purchaseId')::int)
      AND (NULLIF(p_filter->>'supplierId', '') IS NULL OR r.genericsupplierid = (p_filter->>'supplierId')::int)
      AND (NULLIF(p_filter->>'from', '') IS NULL OR r.returndate::date >= (p_filter->>'from')::date)
      AND (NULLIF(p_filter->>'to', '') IS NULL OR r.returndate::date <= (p_filter->>'to')::date);
$f$;

-- ─── post a return ────────────────────────────────────────────────────────────
-- p_input: {reason, handling: KeepAsCredit|Refund, cashAccountId?, requestKey?, lines:[{itemId, quantity, tracking?:[{batchId,quantity}|{unitId}]}]}
CREATE OR REPLACE FUNCTION public.spgenericpurchase_return(p_farmid text, p_purchaseid integer, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    pu         genericpurchases%ROWTYPE;
    v_now      timestamp := (now() AT TIME ZONE 'utc');
    v_reason   text := NULLIF(btrim(COALESCE(p_input->>'reason', '')), '');
    v_handling text := COALESCE(NULLIF(p_input->>'handling', ''), 'KeepAsCredit');
    v_account  integer := NULLIF(p_input->>'cashAccountId', '')::int;
    v_key      text := NULLIF(btrim(COALESCE(p_input->>'requestKey', '')), '');
    v_avail    jsonb;
    v_ln       jsonb;
    v_in       jsonb;
    v_lines    jsonb := '[]'::jsonb;
    v_rows     jsonb;
    v_qty      numeric;
    v_amt      numeric;
    v_tax      numeric;
    v_total    numeric := 0;
    v_taxtotal numeric := 0;
    v_costall  numeric := 0;
    v_reduce   numeric;
    v_rest     numeric;
    v_id       integer;
    v_existing integer;
    v_number   text;
    v_label    text;
    v_mid      integer;
    v_cost     numeric;
    v_got      numeric;
    v_payid    integer;
    v_refund   integer;
    v_bal      numeric;
    v_name     text;
    v_method   text;
    v_cnt      integer;
    v_bad      text;
BEGIN
    IF v_key IS NOT NULL THEN
        SELECT r.supplierreturnid INTO v_existing FROM genericsupplierreturns r WHERE r.farmid = p_farmid AND r.requestkey = v_key;
        IF FOUND THEN RETURN public.spgenericsupplierreturn_get(p_farmid, v_existing); END IF;
    END IF;
    SELECT * INTO pu FROM genericpurchases p WHERE p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid AND NOT p.isdeleted FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: Purchase not found.' USING ERRCODE = 'P0001'; END IF;
    IF pu.status <> 'Approved' OR pu.purchasereversalid IS NOT NULL THEN
        RAISE EXCEPTION 'NotApproved: Goods can only be returned from an approved purchase that has not been reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'ReasonRequired: Say why the goods are going back to the supplier.' USING ERRCODE = 'P0001'; END IF;
    IF v_handling NOT IN ('KeepAsCredit', 'Refund') THEN
        RAISE EXCEPTION 'InvalidHandling: Choose whether money already paid stays as supplier credit or is refunded.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(p_input->'lines') IS DISTINCT FROM 'array' OR jsonb_array_length(p_input->'lines') = 0 THEN
        RAISE EXCEPTION 'NothingToReturn: Choose what goes back.' USING ERRCODE = 'P0001';
    END IF;

    -- the purchase's products, in a fixed order (no deadlock with a sale or another return)
    PERFORM 1 FROM genericproducts p
    WHERE p.farmid = p_farmid AND p.genericproductid IN (SELECT i.genericproductid FROM genericpurchaseitems i WHERE i.genericpurchaseid = p_purchaseid)
    ORDER BY p.genericproductid FOR UPDATE;
    v_avail := public.fngenericpurchase_returnable(p_farmid, p_purchaseid);

    FOR v_in IN SELECT * FROM jsonb_array_elements(p_input->'lines') LOOP
        SELECT x INTO v_ln FROM jsonb_array_elements(v_avail->'lines') x WHERE (x->>'itemId')::int = NULLIF(v_in->>'itemId', '')::int;
        IF v_ln IS NULL THEN
            RAISE EXCEPTION 'InvalidLine: Line % is not a stock line of this purchase.', COALESCE(v_in->>'itemId', '?') USING ERRCODE = 'P0001';
        END IF;
        v_name := v_ln->>'name'; v_method := v_ln->>'method';
        v_qty := NULLIF(v_in->>'quantity', '')::numeric;
        IF v_method = 'Serial' AND v_qty IS NULL AND jsonb_typeof(v_in->'tracking') = 'array' THEN
            v_qty := jsonb_array_length(v_in->'tracking');
        END IF;
        CONTINUE WHEN COALESCE(v_qty, 0) = 0;
        IF v_qty < 0 THEN RAISE EXCEPTION 'InvalidQuantity: % — enter a positive quantity.', v_name USING ERRCODE = 'P0001'; END IF;
        IF v_qty > (v_ln->>'available')::numeric + 0.0000005 THEN
            RAISE EXCEPTION 'ReturnShort: % — only % of what this purchase brought in is still in stock.',
                v_name, trim(to_char((v_ln->>'available')::numeric, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;

        v_rows := NULL;
        IF v_method = 'Serial' THEN
            IF v_qty <> trunc(v_qty) THEN RAISE EXCEPTION 'InvalidQuantity: % — items go back whole.', v_name USING ERRCODE = 'P0001'; END IF;
            IF jsonb_typeof(v_in->'tracking') IS DISTINCT FROM 'array' OR jsonb_array_length(v_in->'tracking') <> v_qty THEN
                RAISE EXCEPTION 'TrackingIncomplete: % — choose exactly % item(s) to send back.', v_name, v_qty::int USING ERRCODE = 'P0001';
            END IF;
            SELECT jsonb_agg(jsonb_build_object('unitId', (t->>'unitId')::int, 'quantity', 1) ORDER BY (t->>'unitId')::int),
                   COUNT(DISTINCT (t->>'unitId')::int)
            INTO v_rows, v_cnt FROM jsonb_array_elements(v_in->'tracking') t;
            IF v_cnt <> v_qty THEN RAISE EXCEPTION 'TrackingInvalid: % — each item can be chosen once.', v_name USING ERRCODE = 'P0001'; END IF;
            SELECT string_agg(COALESCE(public.fngenericinventory_unitlabel((t->>'unitId')::int), '#' || (t->>'unitId')), ', ') INTO v_bad
            FROM jsonb_array_elements(v_rows) t
            WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(v_ln->'units', '[]'::jsonb)) u WHERE (u->>'unitId')::int = (t->>'unitId')::int);
            IF v_bad IS NOT NULL THEN
                RAISE EXCEPTION 'TrackingInvalid: % — % did not come in on this purchase line or is no longer in stock.', v_name, v_bad USING ERRCODE = 'P0001';
            END IF;
        ELSIF v_method = 'Batch' THEN
            IF jsonb_typeof(v_in->'tracking') = 'array' AND jsonb_array_length(v_in->'tracking') > 0 THEN
                SELECT jsonb_agg(jsonb_build_object('batchId', b, 'quantity', q) ORDER BY b) INTO v_rows
                FROM (SELECT (t->>'batchId')::int AS b, SUM((t->>'quantity')::numeric) AS q
                      FROM jsonb_array_elements(v_in->'tracking') t GROUP BY 1) g WHERE q > 0;
            ELSIF jsonb_array_length(COALESCE(v_ln->'batches', '[]'::jsonb)) = 1 THEN
                v_rows := jsonb_build_array(jsonb_build_object('batchId', (v_ln->'batches'->0->>'batchId')::int, 'quantity', v_qty));
            ELSE
                RAISE EXCEPTION 'TrackingRequired: % — say which batches go back.', v_name USING ERRCODE = 'P0001';
            END IF;
            IF ABS(COALESCE((SELECT SUM((t->>'quantity')::numeric) FROM jsonb_array_elements(v_rows) t), 0) - v_qty) > 0.0005 THEN
                RAISE EXCEPTION 'TrackingIncomplete: % — the batches chosen add up to %, not %.', v_name,
                    trim(to_char(COALESCE((SELECT SUM((t->>'quantity')::numeric) FROM jsonb_array_elements(v_rows) t), 0), 'FM999999990.###')),
                    trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
            END IF;
            SELECT string_agg(COALESCE(public.fngenericinventory_batchlabel((t->>'batchId')::int), '#' || (t->>'batchId')), ', ') INTO v_bad
            FROM jsonb_array_elements(v_rows) t
            WHERE (t->>'quantity')::numeric > COALESCE((SELECT (b->>'available')::numeric FROM jsonb_array_elements(COALESCE(v_ln->'batches', '[]'::jsonb)) b
                                                        WHERE (b->>'batchId')::int = (t->>'batchId')::int), 0) + 0.0000005;
            IF v_bad IS NOT NULL THEN
                RAISE EXCEPTION 'ReturnShort: % — not that much of % from this purchase is still in stock.', v_name, v_bad USING ERRCODE = 'P0001';
            END IF;
        END IF;

        v_amt := round((v_ln->>'unitAmount')::numeric * v_qty, 2);
        v_tax := round((v_ln->>'unitTax')::numeric * v_qty, 2);
        v_lines := v_lines || jsonb_build_object('itemId', (v_ln->>'itemId')::int, 'productId', (v_ln->>'productId')::int,
                       'name', v_name, 'method', v_method, 'quantity', v_qty, 'amount', v_amt, 'tax', v_tax, 'tracking', v_rows);
        v_total := v_total + v_amt;
        v_taxtotal := v_taxtotal + v_tax;
    END LOOP;
    IF jsonb_array_length(v_lines) = 0 THEN RAISE EXCEPTION 'NothingToReturn: Choose what goes back.' USING ERRCODE = 'P0001'; END IF;

    v_reduce := LEAST(GREATEST(COALESCE(pu.balance, 0), 0), v_total);
    v_rest   := v_total - v_reduce;
    IF v_rest > 0 AND pu.genericsupplierid IS NULL THEN
        RAISE EXCEPTION 'NoSupplier: This purchase has no supplier, so money already paid cannot be held as credit or refunded through one.' USING ERRCODE = 'P0001';
    END IF;
    IF v_rest > 0 AND v_handling = 'Refund' THEN
        v_account := COALESCE(v_account, pu.genericcashaccountid);
        IF v_account IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts a WHERE a.genericcashaccountid = v_account AND a.farmid = p_farmid) THEN
            RAISE EXCEPTION 'CashAccountRequired: Choose the account the refund comes into.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF p_preview THEN
        RETURN jsonb_build_object('preview', true, 'purchaseId', p_purchaseid, 'lines', v_lines,
            'amount', v_total, 'tax', v_taxtotal, 'balanceReduced', v_reduce,
            'credit', CASE WHEN v_handling = 'KeepAsCredit' THEN v_rest ELSE 0 END,
            'refund', CASE WHEN v_handling = 'Refund' THEN v_rest ELSE 0 END,
            'cashAccountId', CASE WHEN v_handling = 'Refund' AND v_rest > 0 THEN v_account END);
    END IF;

    -- 1. the record
    PERFORM pg_advisory_xact_lock(hashtext('generic-supplierreturn-no:' || p_farmid));
    SELECT 'GSR-' || lpad((COALESCE(MAX(NULLIF(regexp_replace(r.returnnumber, '\D', '', 'g'), '')::int), 0) + 1)::text, 5, '0')
    INTO v_number FROM genericsupplierreturns r WHERE r.farmid = p_farmid;
    v_label := 'Returned to supplier ' || v_number || ' (purchase ' || COALESCE(NULLIF(pu.invoicenumber, ''), '#' || p_purchaseid) || ')';
    INSERT INTO genericsupplierreturns (farmid, returnnumber, genericpurchaseid, genericsupplierid, returndate, reason, handling,
                                        genericcashaccountid, returnamount, taxamount, requestkey, createdby, createdat)
    VALUES (p_farmid, v_number, p_purchaseid, pu.genericsupplierid, v_now, v_reason, v_handling,
            CASE WHEN v_handling = 'Refund' THEN v_account END, v_total, v_taxtotal, v_key, p_by, v_now)
    RETURNING supplierreturnid INTO v_id;

    -- 2. stock: each line retires this purchase's own layers (exact batches / items)
    FOR v_ln IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
        v_qty := (v_ln->>'quantity')::numeric;
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat, sourcelineid, trackingdetail)
        SELECT p_farmid, (v_ln->>'productId')::int, v_now, 'SupplierReturnOut', -v_qty,
               i.unitcost / NULLIF(i.unitfactor, 0), round(i.unitcost / NULLIF(i.unitfactor, 0) * v_qty, 2),
               'Purchase', p_purchaseid, v_label, p_by, p_by, v_now, i.genericpurchaseitemid,
               CASE WHEN jsonb_typeof(v_ln->'tracking') = 'array' THEN v_ln->'tracking' END
        FROM genericpurchaseitems i WHERE i.genericpurchaseitemid = (v_ln->>'itemId')::int
        RETURNING genericstockmovementid INTO v_mid;
        SELECT COALESCE(SUM(a.quantity), 0), COALESCE(SUM(a.cost), 0) INTO v_got, v_cost
        FROM genericcostallocations a WHERE a.consumermovementid = v_mid AND a.kind = 'Retire';
        IF ABS(v_got - v_qty) > 0.0005 THEN
            RAISE EXCEPTION 'ReturnShort: % — only % of this purchase''s stock could be taken back.', v_ln->>'name',
                trim(to_char(v_got, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericproducts p SET currentstock = p.currentstock - v_qty, updatedat = v_now
        WHERE p.genericproductid = (v_ln->>'productId')::int AND p.farmid = p_farmid AND p.trackinventory;
        INSERT INTO genericsupplierreturnlines (supplierreturnid, farmid, genericpurchaseitemid, genericproductid, quantity, amount,
                                                taxamount, costamount, tracking, movementid)
        VALUES (v_id, p_farmid, (v_ln->>'itemId')::int, (v_ln->>'productId')::int, v_qty, (v_ln->>'amount')::numeric,
                (v_ln->>'tax')::numeric, v_cost, CASE WHEN jsonb_typeof(v_ln->'tracking') = 'array' THEN v_ln->'tracking' END, v_mid);
        v_costall := v_costall + v_cost;
    END LOOP;

    -- 3. money: first off what is still owed on the purchase
    IF v_reduce > 0 THEN
        UPDATE genericpurchases p
        SET    balance = p.balance - v_reduce,
               paymentstatus = CASE WHEN p.balance - v_reduce <= 0.005 THEN 'Paid'
                                    WHEN COALESCE(p.amountpaid, 0) > 0 THEN 'Partial' ELSE p.paymentstatus END,
               updatedat = v_now
        WHERE  p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid;
        IF pu.genericsupplierid IS NOT NULL THEN
            SELECT COALESCE(s.currentbalance, 0) INTO v_bal FROM genericsuppliers s
            WHERE s.genericsupplierid = pu.genericsupplierid AND s.farmid = p_farmid FOR UPDATE;
            INSERT INTO genericsupplierledger (farmid, genericsupplierid, transactiondate, transactiontype, purchaseid,
                                               debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, pu.genericsupplierid, v_now, 'SupplierReturn', p_purchaseid, v_reduce, 0, GREATEST(v_bal - v_reduce, 0),
                    v_label || ': ' || v_reason, p_by);
            UPDATE genericsuppliers SET currentbalance = GREATEST(v_bal - v_reduce, 0), updatedat = v_now
            WHERE genericsupplierid = pu.genericsupplierid AND farmid = p_farmid;
        END IF;
    END IF;
    -- 4. what was already paid: supplier credit (a no-cash credit row, as a purchase reversal makes), refunded from it if chosen
    IF v_rest > 0 THEN
        INSERT INTO genericsupplierpayments (farmid, genericsupplierid, paymentdate, amount, paymentmethod, genericcashaccountid, status,
                                             notes, referenceno, sourcetype, createdby, approvedby, approvedat, createdat)
        VALUES (p_farmid, pu.genericsupplierid, v_now, v_rest, 'Credit', NULL, 'Approved',
                v_label || ': paid for, kept as credit', v_number, 'PurchaseReversalCredit', p_by, p_by, v_now, v_now)
        RETURNING genericsupplierpaymentid INTO v_payid;
        IF v_handling = 'Refund' THEN
            v_refund := public.spgenericsupplierrefund_record(p_farmid, v_payid, v_rest, v_account, 'Cash', v_now::date,
                                                              v_label || ': ' || v_reason, p_by);
        END IF;
    END IF;
    UPDATE genericsupplierreturns r
    SET    costamount = v_costall, balancereduced = v_reduce,
           creditcreated = CASE WHEN v_handling = 'KeepAsCredit' THEN v_rest ELSE 0 END,
           refunded = CASE WHEN v_handling = 'Refund' THEN v_rest ELSE 0 END,
           creditpaymentid = v_payid, refundid = v_refund
    WHERE  r.supplierreturnid = v_id;

    -- 5. the purchase's expense: what went back is no longer an expense
    PERFORM public.spgenericcost_syncpurchaseexpense(p_purchaseid);
    RETURN public.spgenericsupplierreturn_get(p_farmid, v_id);
END $f$;

-- ─── reverse a return: the same goods come back, the money goes back the way it came ──
CREATE OR REPLACE FUNCTION public.spgenericsupplierreturn_reverse(p_farmid text, p_returnid integer, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    r        genericsupplierreturns%ROWTYPE;
    pu       genericpurchases%ROWTYPE;
    v_now    timestamp := (now() AT TIME ZONE 'utc');
    v_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
    v_l      genericsupplierreturnlines%ROWTYPE;
    v_mid    integer;
    v_got    numeric;
    v_bal    numeric;
    v_label  text;
    v_bad    text;
BEGIN
    IF v_reason IS NULL THEN RAISE EXCEPTION 'ReasonRequired: Say why this return is being undone.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO r FROM genericsupplierreturns x WHERE x.supplierreturnid = p_returnid AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: Return not found.' USING ERRCODE = 'P0001'; END IF;
    IF r.status = 'Reversed' THEN RETURN public.spgenericsupplierreturn_get(p_farmid, p_returnid); END IF;
    SELECT * INTO pu FROM genericpurchases p WHERE p.genericpurchaseid = r.genericpurchaseid AND p.farmid = p_farmid FOR UPDATE;
    IF pu.purchasereversalid IS NOT NULL THEN
        RAISE EXCEPTION 'PurchaseReversed: The purchase has been reversed; this return cannot be undone.' USING ERRCODE = 'P0001';
    END IF;
    -- an item sent back and since bought again is already in stock
    SELECT string_agg(public.fngenericinventory_unitlabel(u.genericinventoryunitid), ', ') INTO v_bad
    FROM genericsupplierreturnlines rl
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(rl.tracking) = 'array' THEN rl.tracking ELSE '[]'::jsonb END) t
    JOIN genericinventoryunits u ON u.genericinventoryunitid = NULLIF(t->>'unitId', '')::int
    WHERE rl.supplierreturnid = p_returnid AND (u.ownership = 'Owned' OR u.physical <> 'Gone');
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'AlreadyBack: % is in stock again, so this return cannot be undone.', v_bad USING ERRCODE = 'P0001';
    END IF;
    v_label := 'Return ' || r.returnnumber || ' undone';

    -- 1. money back the way it came: refund, then credit, then what was owed
    IF r.refundid IS NOT NULL THEN
        PERFORM public.spgenericsupplierrefund_reverse(p_farmid, r.refundid, v_label || ': ' || v_reason, p_by);
    END IF;
    IF r.creditpaymentid IS NOT NULL THEN
        IF public.fngenericsupplierpayment_unapplied(p_farmid, r.creditpaymentid) <
           (SELECT sp.amount FROM genericsupplierpayments sp WHERE sp.genericsupplierpaymentid = r.creditpaymentid) - 0.005 THEN
            RAISE EXCEPTION 'CreditUsed: The supplier credit from this return has already been used. Undo that first.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericsupplierpayments SET status = 'Cancelled', updatedat = v_now
        WHERE genericsupplierpaymentid = r.creditpaymentid AND farmid = p_farmid;
    END IF;
    IF r.balancereduced > 0 THEN
        UPDATE genericpurchases p
        SET    balance = p.balance + r.balancereduced,
               paymentstatus = CASE WHEN COALESCE(p.amountpaid, 0) > 0 THEN 'Partial' ELSE 'Unpaid' END,
               updatedat = v_now
        WHERE  p.genericpurchaseid = r.genericpurchaseid AND p.farmid = p_farmid;
        IF r.genericsupplierid IS NOT NULL THEN
            SELECT COALESCE(s.currentbalance, 0) INTO v_bal FROM genericsuppliers s
            WHERE s.genericsupplierid = r.genericsupplierid AND s.farmid = p_farmid FOR UPDATE;
            INSERT INTO genericsupplierledger (farmid, genericsupplierid, transactiondate, transactiontype, purchaseid,
                                               debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, r.genericsupplierid, v_now, 'SupplierReturnReversal', r.genericpurchaseid, 0, r.balancereduced,
                    v_bal + r.balancereduced, v_label || ': ' || v_reason, p_by);
            UPDATE genericsuppliers SET currentbalance = v_bal + r.balancereduced, updatedat = v_now
            WHERE genericsupplierid = r.genericsupplierid AND farmid = p_farmid;
        END IF;
    END IF;

    -- 2. the same goods back, onto the same cost layers
    PERFORM 1 FROM genericproducts p
    WHERE p.farmid = p_farmid AND p.genericproductid IN (SELECT x.genericproductid FROM genericsupplierreturnlines x WHERE x.supplierreturnid = p_returnid)
    ORDER BY p.genericproductid FOR UPDATE;
    FOR v_l IN SELECT * FROM genericsupplierreturnlines x WHERE x.supplierreturnid = p_returnid ORDER BY x.supplierreturnlineid LOOP
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, createdby, approvedby, approvedat, sourcelineid,
                                           restoresmovementid, trackingdetail)
        VALUES (p_farmid, v_l.genericproductid, v_now, 'SupplierReturnReversal', v_l.quantity,
                v_l.costamount / NULLIF(v_l.quantity, 0), v_l.costamount, 'Purchase', r.genericpurchaseid, v_label, p_by, p_by, v_now,
                v_l.genericpurchaseitemid, v_l.movementid, v_l.tracking)
        RETURNING genericstockmovementid INTO v_mid;
        SELECT COALESCE(SUM(x.quantity), 0) INTO v_got FROM genericcostrestorations x WHERE x.restoringmovementid = v_mid;
        IF ABS(v_got - v_l.quantity) > 0.0005 THEN
            RAISE EXCEPTION 'NotExact: The goods from this return cannot be put back exactly where they came from.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericproducts p SET currentstock = p.currentstock + v_l.quantity, updatedat = v_now
        WHERE p.genericproductid = v_l.genericproductid AND p.farmid = p_farmid AND p.trackinventory;
        UPDATE genericsupplierreturnlines SET reversalmovementid = v_mid WHERE supplierreturnlineid = v_l.supplierreturnlineid;
    END LOOP;

    UPDATE genericsupplierreturns x SET status = 'Reversed', reversedby = p_by, reversedat = v_now, reversalreason = v_reason
    WHERE x.supplierreturnid = p_returnid;
    PERFORM public.spgenericcost_syncpurchaseexpense(r.genericpurchaseid);
    RETURN public.spgenericsupplierreturn_get(p_farmid, p_returnid);
END $f$;

-- ─── tracked retire: the named batch / item, from this purchase's own layers ────────────
CREATE OR REPLACE FUNCTION public.fngenericcost_retiretracked(p_m genericstockmovements, p_qty numeric, p_batchid integer, p_unitid integer)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_left numeric := p_qty;
    v_l    genericcostlayers%ROWTYPE;
    v_take numeric;
    v_cost numeric;
    v_def  numeric;
BEGIN
    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  l.referencetype = p_m.referencetype AND l.referenceid = p_m.referenceid
          AND  ((p_unitid IS NOT NULL AND l.genericunitid = p_unitid) OR (p_unitid IS NULL AND l.genericbatchid = p_batchid))
        ORDER  BY (p_m.sourcelineid IS NOT NULL AND sm.sourcelineid = p_m.sourcelineid) DESC, l.genericcostlayerid
        FOR UPDATE OF l
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_l.remainingquantity);
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost ELSE ROUND(v_take * v_l.unitcost, 2) END;
        v_def  := public.fngenericcost_deferredshare(v_l, v_take);
        UPDATE genericcostlayers l
        SET    remainingquantity     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost         = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END,
               deferredremainingcost = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.deferredremainingcost - v_def END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Retire', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, 0, NULL, true);
        v_left := v_left - v_take;
    END LOOP;
    IF v_left > 0.0000005 THEN
        RAISE EXCEPTION 'ReturnShort: % did not come in on purchase #% (or is no longer in stock).',
            COALESCE(public.fngenericinventory_unitlabel(p_unitid), public.fngenericinventory_batchlabel(p_batchid)), p_m.referenceid
            USING ERRCODE = 'P0001';
    END IF;
END $f$;

CREATE OR REPLACE FUNCTION public.fngenericcost_consumptioncategory(p_movementtype text, p_referencetype text)
 RETURNS text LANGUAGE sql IMMUTABLE
AS $function$
    SELECT CASE
        WHEN p_movementtype IN ('PurchaseReversal', 'SupplierReturnOut') THEN 'PurchaseReversal'   -- 714: goods back to the supplier
        WHEN p_referencetype IN ('Sale', 'GenericDelivery')      THEN 'Sold'
        WHEN p_referencetype = 'Adjustment'                      THEN 'Adjustment'
        WHEN p_referencetype = 'GenericInternalUsage'            THEN 'InternalUse'
        WHEN p_movementtype IN ('Reversal', 'Production', 'ProductionOut') THEN 'Production'
        WHEN p_referencetype = 'BaleOpening'                     THEN 'Converted'
        ELSE 'Other' END;
$function$;

CREATE OR REPLACE FUNCTION public.fngenericcost_label(p_movementtype text, p_referencetype text, p_referenceid integer, p_reason text)
 RETURNS text LANGUAGE sql IMMUTABLE
AS $function$
    SELECT CASE
        WHEN p_referencetype = 'Purchase' AND p_movementtype = 'PurchaseReversal' THEN 'Purchase #' || p_referenceid || ' reversed'
        WHEN p_referencetype = 'Purchase' AND p_movementtype = 'SupplierReturnOut' THEN COALESCE(p_reason, 'Purchase #' || p_referenceid || ' returned to supplier')   -- 714
        WHEN p_referencetype = 'Purchase' AND p_movementtype = 'SupplierReturnReversal' THEN COALESCE(p_reason, 'Purchase #' || p_referenceid || ' return undone')
        WHEN p_referencetype = 'Purchase'             THEN 'Purchase #' || p_referenceid
        WHEN p_referencetype = 'Sale' AND p_movementtype = 'ReturnIn' THEN 'Sale #' || p_referenceid || ' returned'
        WHEN p_referencetype = 'Sale'                 THEN 'Sale #' || p_referenceid
        WHEN p_referencetype = 'GenericInternalUsage' THEN 'Internal use #' || p_referenceid
        WHEN p_referencetype = 'GenericDelivery'      THEN 'Delivery #' || p_referenceid
        WHEN p_referencetype = 'Adjustment'           THEN 'Stock adjustment #' || p_referenceid
        WHEN p_referencetype = 'BaleOpening'          THEN 'Bale opening #' || p_referenceid
        WHEN p_movementtype  = 'OpeningStock'         THEN 'Opening stock'
        WHEN p_movementtype IN ('Production', 'Reversal') THEN COALESCE(p_reason, p_movementtype)
        ELSE COALESCE(p_referencetype || ' #' || p_referenceid, p_reason, p_movementtype)
    END;
$function$;

CREATE OR REPLACE FUNCTION public.fngenericinventory_movementlabel(m genericstockmovements)
 RETURNS text LANGUAGE sql STABLE
AS $function$
    SELECT CASE
        WHEN m.referencetype = 'Sale' THEN COALESCE('Sale ' || (SELECT NULLIF(s.receiptnumber, '') FROM genericsales s WHERE s.genericsaleid = m.referenceid), 'Sale #' || m.referenceid)
        WHEN m.referencetype = 'Purchase' AND m.movementtype IN ('SupplierReturnOut', 'SupplierReturnReversal') THEN COALESCE(m.reason, 'Purchase #' || m.referenceid)   -- 714
        WHEN m.referencetype = 'Purchase' THEN 'Purchase #' || m.referenceid
        WHEN m.referencetype = 'Adjustment' THEN public.fngenericstockadj_reference(m.referenceid)
        WHEN m.referencetype = 'StockTransfer' THEN public.fngenericstocktransfer_reference(m.referenceid)
        WHEN m.referencetype = 'VehicleLoading' THEN 'Delivery run #' || m.referenceid
        WHEN m.referencetype = 'GenericInternalUsage' THEN 'Internal use #' || m.referenceid
        ELSE COALESCE(m.reason, m.movementtype) END;
$function$;

CREATE OR REPLACE FUNCTION public.fngenericcost_retire(p_m genericstockmovements, p_qty numeric, p_productionno integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_left numeric := p_qty;
    v_l    genericcostlayers%ROWTYPE;
    v_take numeric;
    v_cost numeric;
    v_def  numeric;
    v_refs text;
BEGIN
    -- 589/613: part of this stock was transferred to another scope by a user
    WITH RECURSIVE root AS (
        SELECT s.genericcostlayerid
        FROM   genericcostlayers s
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = s.sourcemovementid
        WHERE  s.farmid = p_m.farmid AND s.genericproductid = p_m.genericproductid AND sm.quantity > 0
          AND  s.splitfromlayerid IS NULL
          AND  ((p_productionno IS NOT NULL AND sm.movementtype = 'Production' AND sm.reason = 'Production record #' || p_productionno)
             OR (p_productionno IS NULL AND s.referencetype = p_m.referencetype AND s.referenceid = p_m.referenceid))
    ), tree AS (
        SELECT genericcostlayerid FROM root
        UNION ALL
        SELECT c.genericcostlayerid FROM genericcostlayers c JOIN tree t ON c.splitfromlayerid = t.genericcostlayerid
    )
    SELECT string_agg(DISTINCT public.fngenericstocktransfer_reference(tr.genericstocktransferid) || ' ('
                      || public.fngenericscope_label(tr.farmid, tr.toscopekind, tr.toprojectid) || ')', ', ')
    INTO   v_refs
    FROM   tree JOIN genericcostlayers x ON x.genericcostlayerid = tree.genericcostlayerid
    JOIN   genericstocktransfers tr ON tr.genericstocktransferid = x.transferid AND tr.status = 'Active' AND tr.kind = 'Transfer';
    IF v_refs IS NOT NULL THEN
        RAISE EXCEPTION 'TransferredStock: Part of this stock was transferred to another project by %. Reverse that transfer first.', v_refs
            USING ERRCODE = 'P0001';
    END IF;

    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  (sm.quantity > 0
                OR EXISTS (SELECT 1 FROM genericstocktransfers tr
                           WHERE tr.genericstocktransferid = l.transferid AND tr.kind = 'PurchaseReassign'))   -- 613: reassigned piece
          AND  ((p_productionno IS NOT NULL AND sm.movementtype = 'Production'
                 AND sm.reason = 'Production record #' || p_productionno)
             OR (p_productionno IS NULL AND l.referencetype = p_m.referencetype AND l.referenceid = p_m.referenceid))
        ORDER  BY (p_m.sourcelineid IS NOT NULL AND sm.sourcelineid = p_m.sourcelineid) DESC, l.genericcostlayerid   -- 714: the line's own layers first
        FOR UPDATE OF l
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_l.remainingquantity);
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost
                       ELSE ROUND(v_take * v_l.unitcost, 2) END;
        v_def  := public.fngenericcost_deferredshare(v_l, v_take);
        UPDATE genericcostlayers l
        SET    remainingquantity     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost         = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END,
               deferredremainingcost = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.deferredremainingcost - v_def END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Retire', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, 0, NULL, true);
        v_left := v_left - v_take;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $function$;

CREATE OR REPLACE FUNCTION public.spgenericcost_processmovement(p_movementid integer, p_backfill boolean DEFAULT false)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    m        genericstockmovements%ROWTYPE;
    v_left   numeric;
    v_action text := 'None';
    v_prodno integer;
BEGIN
    SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = p_movementid;
    IF NOT FOUND THEN RETURN 'Missing'; END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || m.farmid || ':' || m.genericproductid));
    IF EXISTS (SELECT 1 FROM genericcostmovementlog g WHERE g.genericstockmovementid = p_movementid) THEN
        RETURN 'AlreadyProcessed';
    END IF;

    -- 701: batch / serial tracked items
    IF COALESCE(m.trackingmethod, public.fngenericinventory_method(m.farmid, m.genericproductid)) <> 'Quantity' THEN
        v_action := public.fngenericcost_processtracked(m, p_backfill);
        INSERT INTO genericcostmovementlog (genericstockmovementid, farmid, action, isbackfill)
        VALUES (p_movementid, m.farmid, v_action, p_backfill);
        RETURN v_action;
    END IF;
    IF jsonb_typeof(m.trackingdetail) = 'array' AND jsonb_array_length(m.trackingdetail) > 0 THEN
        RAISE EXCEPTION 'TrackingInvalid: This item is tracked by quantity; batches or individual items cannot be given.'
            USING ERRCODE = 'P0001';
    END IF;

    IF COALESCE(m.quantity, 0) > 0 THEN
        v_left := m.quantity;
        IF m.referencetype IS NOT NULL AND m.referenceid IS NOT NULL THEN
            v_left := public.fngenericcost_restore(m, v_left);
            IF v_left < m.quantity THEN v_action := 'Restore'; END IF;
        END IF;
        IF v_left > 0.0000005 THEN
            IF m.reversesmovementid IS NOT NULL AND NOT p_backfill THEN
                RAISE EXCEPTION 'This reversal cannot put the stock back exactly where it came from (% not traceable).',
                    trim(to_char(v_left, 'FM999999990.###')) USING ERRCODE = 'P0001';
            END IF;
            PERFORM public.fngenericcost_addlayer(m, v_left, p_backfill);
            v_action := CASE WHEN v_action = 'Restore' THEN 'Restore+Layer' ELSE 'Layer' END;
        END IF;

    ELSIF m.quantity < 0 THEN
        v_left := -m.quantity;
        IF m.movementtype = 'Reversal' AND m.reason ~ '^Reversal of production #[0-9]+' THEN
            v_prodno := substring(m.reason FROM '#([0-9]+)')::integer;
            v_left   := public.fngenericcost_retire(m, v_left, v_prodno);
            IF v_left < -m.quantity THEN v_action := 'Retire'; END IF;
        ELSIF m.referencetype IS NOT NULL AND m.referenceid IS NOT NULL THEN
            v_left := public.fngenericcost_retire(m, v_left, NULL);
            IF v_left < -m.quantity THEN v_action := 'Retire'; END IF;
        END IF;
        IF v_left > 0.0000005 THEN
            IF m.movementtype IN ('PurchaseReversal', 'SupplierReturnOut') AND NOT p_backfill THEN   -- 714
                RAISE EXCEPTION 'Some of the stock from purchase #% is no longer available (sold, adjusted or used), so it cannot be reversed.',
                    m.referenceid USING ERRCODE = 'P0001';
            END IF;
            IF m.reversesmovementid IS NOT NULL AND NOT p_backfill THEN
                RAISE EXCEPTION 'Part of the stock this movement added has already been used (% units), so it cannot be reversed exactly.',
                    trim(to_char(v_left, 'FM999999990.###')) USING ERRCODE = 'P0001';
            END IF;
            IF m.referencetype = 'Adjustment' AND m.reversesmovementid IS NULL
               AND EXISTS (SELECT 1 FROM genericstockadjustments a
                           WHERE a.genericstockadjustmentid = m.referenceid AND a.farmid = m.farmid AND a.sourcelayers IS NOT NULL) THEN
                PERFORM public.fngenericcost_drawlayers(m, v_left);
            ELSE
                PERFORM public.fngenericcost_draw(m, v_left);
            END IF;
            v_action := CASE WHEN v_action = 'Retire' THEN 'Retire+Draw' ELSE 'Draw' END;
        END IF;
    END IF;

    INSERT INTO genericcostmovementlog (genericstockmovementid, farmid, action, isbackfill)
    VALUES (p_movementid, m.farmid, v_action, p_backfill);
    RETURN v_action;
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericcost_processtracked(p_m genericstockmovements, p_backfill boolean)
 RETURNS text
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_method text := COALESCE(p_m.trackingmethod, public.fngenericinventory_method(p_m.farmid, p_m.genericproductid));
    v_rows   jsonb := CASE WHEN jsonb_typeof(p_m.trackingdetail) = 'array' AND jsonb_array_length(p_m.trackingdetail) > 0
                           THEN p_m.trackingdetail END;
    v_left   numeric;
    v_sum    numeric;
    v_row    record;
    v_action text := 'None';
    v_n      integer := 0;
    v_prodno integer;
    v_name   text;
BEGIN
    SELECT productname INTO v_name FROM genericproducts WHERE genericproductid = p_m.genericproductid;

    IF v_rows IS NOT NULL THEN
        SELECT COALESCE(SUM((x->>'quantity')::numeric), 0) INTO v_sum FROM jsonb_array_elements(v_rows) x;
        IF ABS(v_sum - ABS(p_m.quantity)) > 0.0005 THEN
            RAISE EXCEPTION 'TrackingIncomplete: % — the batches / items given add up to %, but the movement is %.',
                v_name, trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(ABS(p_m.quantity), 'FM999999990.###'))
                USING ERRCODE = 'P0001';
        END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) x
                   WHERE (x->>'quantity')::numeric <= 0
                      OR (v_method = 'Serial' AND NULLIF(x->>'unitId', '') IS NULL)
                      OR (v_method = 'Batch'  AND NULLIF(x->>'batchId', '') IS NULL)) THEN
            RAISE EXCEPTION 'TrackingInvalid: % is tracked by %; every line needs a % and a positive quantity.',
                v_name, lower(v_method), CASE v_method WHEN 'Serial' THEN 'specific item' ELSE 'batch' END USING ERRCODE = 'P0001';
        END IF;
        IF v_method = 'Serial' AND EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) x
                                           GROUP BY x->>'unitId' HAVING COUNT(*) > 1 OR SUM((x->>'quantity')::numeric) <> 1) THEN
            RAISE EXCEPTION 'TrackingInvalid: % — each item can appear once, with quantity 1.', v_name USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF p_m.quantity > 0 THEN
        IF v_rows IS NOT NULL AND p_m.restoresmovementid IS NOT NULL THEN
            -- 705: a return names the batches / items coming back: exactly those are restored
            FOR v_row IN
                SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                       SUM((x->>'quantity')::numeric) AS q
                FROM jsonb_array_elements(v_rows) x GROUP BY 1, 2 ORDER BY 1, 2
            LOOP
                v_left := public.fngenericcost_restoretracked(p_m, v_row.q, v_row.bid, v_row.uid);
                IF v_left > 0.0000005 THEN
                    RAISE EXCEPTION 'TrackingInvalid: % — % did not leave in the movement being returned (or is already back).',
                        v_name, COALESCE(public.fngenericinventory_unitlabel(v_row.uid), public.fngenericinventory_batchlabel(v_row.bid))
                        USING ERRCODE = 'P0001';
                END IF;
            END LOOP;
            v_action := 'Restore';
        ELSIF v_rows IS NOT NULL THEN
            FOR v_row IN
                SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                       (x->>'quantity')::numeric AS q, NULLIF(x->>'cost', '')::numeric AS c, ord
                FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS t(x, ord) ORDER BY ord
            LOOP
                IF v_row.uid IS NOT NULL THEN
                    PERFORM 1 FROM genericinventoryunits u
                    WHERE u.genericinventoryunitid = v_row.uid AND u.farmid = p_m.farmid AND u.genericproductid = p_m.genericproductid
                    FOR UPDATE;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'TrackingInvalid: Item #% does not belong to %.', v_row.uid, v_name USING ERRCODE = 'P0001';
                    END IF;
                    IF EXISTS (SELECT 1 FROM genericcostlayers l WHERE l.genericunitid = v_row.uid AND l.remainingquantity > 0)
                       OR EXISTS (SELECT 1 FROM genericinventoryunits u WHERE u.genericinventoryunitid = v_row.uid AND u.physical = 'Loaded') THEN
                        RAISE EXCEPTION 'DuplicateUnit: % is already in stock. The same item cannot be in stock twice.',
                            public.fngenericinventory_unitlabel(v_row.uid) USING ERRCODE = 'P0001';
                    END IF;
                ELSE
                    PERFORM 1 FROM genericinventorybatches b
                    WHERE b.genericinventorybatchid = v_row.bid AND b.farmid = p_m.farmid AND b.genericproductid = p_m.genericproductid;
                    IF NOT FOUND THEN
                        RAISE EXCEPTION 'TrackingInvalid: Batch #% does not belong to %.', v_row.bid, v_name USING ERRCODE = 'P0001';
                    END IF;
                END IF;
                v_n := v_n + 1;
                PERFORM public.fngenericcost_addlayertracked(p_m, v_row.q, v_row.c, v_row.bid, v_row.uid, v_n, p_backfill);
            END LOOP;
            v_action := 'Layer';
        ELSE
            v_left := p_m.quantity;
            IF p_m.referencetype IS NOT NULL AND p_m.referenceid IS NOT NULL THEN
                v_left := public.fngenericcost_restore(p_m, v_left);
                IF v_left < p_m.quantity THEN v_action := 'Restore'; END IF;
            END IF;
            IF v_left > 0.0000005 THEN
                RAISE EXCEPTION 'TrackingRequired: % is tracked by %. This movement adds % without saying which %.',
                    v_name, lower(v_method), trim(to_char(v_left, 'FM999999990.###')),
                    CASE v_method WHEN 'Serial' THEN 'items' ELSE 'batch' END USING ERRCODE = 'P0001';
            END IF;
            PERFORM public.fngenericinventory_adoptrestored(p_m);   -- 702
        END IF;

    ELSIF p_m.quantity < 0 THEN
        IF v_rows IS NOT NULL THEN
            FOR v_row IN
                SELECT NULLIF(x->>'batchId', '')::integer AS bid, NULLIF(x->>'unitId', '')::integer AS uid,
                       SUM((x->>'quantity')::numeric) AS q
                FROM jsonb_array_elements(v_rows) x GROUP BY 1, 2 ORDER BY 1, 2
            LOOP
                PERFORM public.fngenericinventory_checkout(p_m, v_row.bid, v_row.uid, v_row.q);
                IF p_m.movementtype = 'SupplierReturnOut' THEN   -- 714: back to the supplier: retire, never cost of sales
                    PERFORM public.fngenericcost_retiretracked(p_m, v_row.q, v_row.bid, v_row.uid);
                ELSE
                    PERFORM public.fngenericcost_drawtracked(p_m, v_row.q, v_row.bid, v_row.uid);
                END IF;
            END LOOP;
            v_action := CASE WHEN p_m.movementtype = 'SupplierReturnOut' THEN 'Retire' ELSE 'Draw' END;
        ELSE
            v_left := -p_m.quantity;
            IF p_m.movementtype = 'Reversal' AND p_m.reason ~ '^Reversal of production #[0-9]+' THEN
                v_prodno := substring(p_m.reason FROM '#([0-9]+)')::integer;
                v_left   := public.fngenericcost_retire(p_m, v_left, v_prodno);
            ELSIF p_m.referencetype IS NOT NULL AND p_m.referenceid IS NOT NULL THEN
                v_left := public.fngenericcost_retire(p_m, v_left, NULL);
            END IF;
            IF v_left < -p_m.quantity THEN v_action := 'Retire'; END IF;
            IF v_left > 0.0000005 THEN
                IF p_m.movementtype IN ('PurchaseReversal', 'SupplierReturnOut') THEN
                    RAISE EXCEPTION 'Some of the stock from purchase #% is no longer available (sold, adjusted or used), so it cannot be reversed.',
                        p_m.referenceid USING ERRCODE = 'P0001';
                END IF;
                IF p_m.reversesmovementid IS NOT NULL THEN
                    RAISE EXCEPTION 'Part of the stock this movement added has already been used (% units), so it cannot be reversed exactly.',
                        trim(to_char(v_left, 'FM999999990.###')) USING ERRCODE = 'P0001';
                END IF;
                RAISE EXCEPTION 'TrackingRequired: % is tracked by %. This movement removes % without saying which %.',
                    v_name, lower(v_method), trim(to_char(v_left, 'FM999999990.###')),
                    CASE v_method WHEN 'Serial' THEN 'items' ELSE 'batch' END USING ERRCODE = 'P0001';
            END IF;
        END IF;
    END IF;

    PERFORM public.fngenericinventory_recordtracking(p_m);
    RETURN v_action;
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericcost_restore(p_m genericstockmovements, p_qty numeric)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_left   numeric := p_qty;
    v_a      record;
    v_s      record;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_rec    numeric;
    v_open   numeric;
    v_unset  numeric;
    v_restc  numeric;
    v_restd  numeric;
    v_restr  numeric;
BEGIN
    FOR v_a IN
        SELECT a.* FROM genericcostallocations a
        WHERE  a.farmid = p_m.farmid AND a.genericproductid = p_m.genericproductid
          AND  a.referencetype = p_m.referencetype AND a.referenceid = p_m.referenceid
          AND  (a.kind IN ('Draw', 'Provisional') OR (a.kind = 'Retire' AND p_m.movementtype = 'SupplierReturnReversal'))   -- 714
          AND  (p_m.restoresmovementid IS NULL OR a.consumermovementid = p_m.restoresmovementid)   -- 609
        ORDER  BY a.genericcostallocationid DESC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_open := public.fngenericcost_allocopen(v_a.genericcostallocationid);
        CONTINUE WHEN v_open <= 0.0000005;

        IF v_a.kind IN ('Draw', 'Retire') THEN   -- 714: a retired (returned) layer comes back the same way
            v_take := LEAST(v_left, v_open);
            SELECT COALESCE(SUM(r.cost), 0), COALESCE(SUM(r.deferredcost), 0), COALESCE(SUM(r.recognizedcost), 0)
            INTO v_restc, v_restd, v_restr
            FROM genericcostrestorations r WHERE r.genericcostallocationid = v_a.genericcostallocationid;
            IF v_take >= v_open - 0.0000005 THEN
                v_cost := v_a.cost - v_restc;
                v_def  := v_a.deferredcost - v_restd;
                v_rec  := v_a.recognizedcost - v_restr;
            ELSE
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                v_def  := ROUND(v_a.deferredcost * v_take / NULLIF(v_a.quantity, 0), 2);
                v_rec  := ROUND(v_a.recognizedcost * v_take / NULLIF(v_a.quantity, 0), 2);
            END IF;
            UPDATE genericcostlayers l
            SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                   remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                   deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
            WHERE  l.genericcostlayerid = v_a.genericcostlayerid;
            INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                 deferredcost, recognizedcost, recognitionstamped)
            VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_a.genericcostlayerid, v_take, v_cost,
                    v_def, COALESCE(v_rec, v_def), true);
            v_left := v_left - v_take;
        ELSE
            v_unset := LEAST(public.fngenericcost_provisionalopen(v_a.genericcostallocationid), v_open);
            IF v_unset > 0.0000005 THEN
                v_take := LEAST(v_left, v_unset);
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                     deferredcost, recognizedcost, recognitionstamped)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, NULL, v_take, v_cost, 0, v_cost, true);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END IF;
            FOR v_s IN
                SELECT s.* FROM genericcostallocations s
                WHERE s.settlesallocationid = v_a.genericcostallocationid AND s.kind = 'Settle'
                ORDER BY s.genericcostallocationid DESC
            LOOP
                EXIT WHEN v_left <= 0.0000005 OR v_open <= 0.0000005;
                v_take := v_s.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                                   WHERE r.genericcostallocationid = v_a.genericcostallocationid
                                                     AND r.genericcostlayerid = v_s.genericcostlayerid), 0);
                CONTINUE WHEN v_take <= 0.0000005;
                v_take := LEAST(v_take, v_left, v_open);
                v_cost := ROUND(v_take * v_s.unitcost, 2);
                v_def  := ROUND(v_s.deferredcost * v_take / NULLIF(v_s.quantity, 0), 2);
                UPDATE genericcostlayers l
                SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                       remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                       deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
                WHERE  l.genericcostlayerid = v_s.genericcostlayerid;
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                     deferredcost, recognizedcost, recognitionstamped)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_s.genericcostlayerid, v_take, v_cost,
                        v_def, v_def, true);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END LOOP;
        END IF;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericcost_restoretracked(p_m genericstockmovements, p_qty numeric, p_batchid integer, p_unitid integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_left   numeric := p_qty;
    v_a      record;
    v_s      record;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_rec    numeric;
    v_open   numeric;
    v_unset  numeric;
    v_restc  numeric;
    v_restd  numeric;
    v_restr  numeric;
BEGIN
    FOR v_a IN
        SELECT a.* FROM genericcostallocations a
        WHERE  a.farmid = p_m.farmid AND a.genericproductid = p_m.genericproductid
          AND  a.referencetype = p_m.referencetype AND a.referenceid = p_m.referenceid
          AND  (a.kind IN ('Draw', 'Provisional') OR (a.kind = 'Retire' AND p_m.movementtype = 'SupplierReturnReversal'))   -- 714
          AND  (p_m.restoresmovementid IS NULL OR a.consumermovementid = p_m.restoresmovementid)   -- 609
          AND  (a.kind = 'Draw' OR (a.kind = 'Retire' AND p_m.movementtype = 'SupplierReturnReversal'))   -- 705/714
          AND  EXISTS (SELECT 1 FROM genericcostlayers tl WHERE tl.genericcostlayerid = a.genericcostlayerid
                       AND (p_unitid IS NULL OR tl.genericunitid = p_unitid)
                       AND (p_batchid IS NULL OR tl.genericbatchid = p_batchid))
        ORDER  BY a.genericcostallocationid DESC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_open := public.fngenericcost_allocopen(v_a.genericcostallocationid);
        CONTINUE WHEN v_open <= 0.0000005;

        IF v_a.kind IN ('Draw', 'Retire') THEN   -- 714: a retired (returned) layer comes back the same way
            v_take := LEAST(v_left, v_open);
            SELECT COALESCE(SUM(r.cost), 0), COALESCE(SUM(r.deferredcost), 0), COALESCE(SUM(r.recognizedcost), 0)
            INTO v_restc, v_restd, v_restr
            FROM genericcostrestorations r WHERE r.genericcostallocationid = v_a.genericcostallocationid;
            IF v_take >= v_open - 0.0000005 THEN
                v_cost := v_a.cost - v_restc;
                v_def  := v_a.deferredcost - v_restd;
                v_rec  := v_a.recognizedcost - v_restr;
            ELSE
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                v_def  := ROUND(v_a.deferredcost * v_take / NULLIF(v_a.quantity, 0), 2);
                v_rec  := ROUND(v_a.recognizedcost * v_take / NULLIF(v_a.quantity, 0), 2);
            END IF;
            UPDATE genericcostlayers l
            SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                   remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                   deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
            WHERE  l.genericcostlayerid = v_a.genericcostlayerid;
            INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                 deferredcost, recognizedcost, recognitionstamped)
            VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_a.genericcostlayerid, v_take, v_cost,
                    v_def, COALESCE(v_rec, v_def), true);
            v_left := v_left - v_take;
        ELSE
            v_unset := LEAST(public.fngenericcost_provisionalopen(v_a.genericcostallocationid), v_open);
            IF v_unset > 0.0000005 THEN
                v_take := LEAST(v_left, v_unset);
                v_cost := ROUND(v_take * v_a.unitcost, 2);
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                     deferredcost, recognizedcost, recognitionstamped)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, NULL, v_take, v_cost, 0, v_cost, true);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END IF;
            FOR v_s IN
                SELECT s.* FROM genericcostallocations s
                WHERE s.settlesallocationid = v_a.genericcostallocationid AND s.kind = 'Settle'
                ORDER BY s.genericcostallocationid DESC
            LOOP
                EXIT WHEN v_left <= 0.0000005 OR v_open <= 0.0000005;
                v_take := v_s.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                                   WHERE r.genericcostallocationid = v_a.genericcostallocationid
                                                     AND r.genericcostlayerid = v_s.genericcostlayerid), 0);
                CONTINUE WHEN v_take <= 0.0000005;
                v_take := LEAST(v_take, v_left, v_open);
                v_cost := ROUND(v_take * v_s.unitcost, 2);
                v_def  := ROUND(v_s.deferredcost * v_take / NULLIF(v_s.quantity, 0), 2);
                UPDATE genericcostlayers l
                SET    remainingquantity     = LEAST(l.remainingquantity + v_take, l.originalquantity),
                       remainingcost         = LEAST(l.remainingcost + v_cost, l.totalcost),
                       deferredremainingcost = LEAST(l.deferredremainingcost + v_def, l.deferredtotalcost)
                WHERE  l.genericcostlayerid = v_s.genericcostlayerid;
                INSERT INTO genericcostrestorations (farmid, genericcostallocationid, restoringmovementid, genericcostlayerid, quantity, cost,
                                                     deferredcost, recognizedcost, recognitionstamped)
                VALUES (p_m.farmid, v_a.genericcostallocationid, p_m.genericstockmovementid, v_s.genericcostlayerid, v_take, v_cost,
                        v_def, v_def, true);
                v_left := v_left - v_take;
                v_open := v_open - v_take;
            END LOOP;
        END IF;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericinventory_checkout(p_m genericstockmovements, p_batchid integer, p_unitid integer, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    b   genericinventorybatches%ROWTYPE;
    u   genericinventoryunits%ROWTYPE;
    s   genericproducttracking;
    v_today date;
BEGIN
    IF p_unitid IS NOT NULL THEN
        SELECT * INTO u FROM genericinventoryunits x
        WHERE x.genericinventoryunitid = p_unitid AND x.farmid = p_m.farmid AND x.genericproductid = p_m.genericproductid
        FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'TrackingInvalid: Item #% does not belong to this product.', p_unitid USING ERRCODE = 'P0001';
        END IF;
        IF ABS(p_qty - 1) > 0.0000005 THEN
            RAISE EXCEPTION 'TrackingInvalid: An individually tracked item moves one at a time (% was given for %).',
                trim(to_char(p_qty, 'FM999999990.###')), public.fngenericinventory_unitlabel(p_unitid) USING ERRCODE = 'P0001';
        END IF;
        IF u.ownership <> 'Owned' OR u.physical <> 'InStock' THEN
            RAISE EXCEPTION 'TrackingShort: % is not in stock (%).', public.fngenericinventory_unitlabel(p_unitid),
                CASE WHEN u.physical = 'Loaded' THEN 'loaded for delivery' ELSE lower(COALESCE(NULLIF(u.disposition, 'None'), 'not owned')) END
                USING ERRCODE = 'P0001';
        END IF;
        IF public.fngenericinventory_isrelease(p_m) THEN
            IF u.availability = 'Unavailable' THEN
                RAISE EXCEPTION 'TrackingBlocked: % is marked unavailable (%).', public.fngenericinventory_unitlabel(p_unitid),
                    COALESCE(u.unavailablereason, 'not saleable') USING ERRCODE = 'P0001';
            END IF;
        END IF;
        -- 714: a reserved item leaves only for its own order; a write-off, transfer or return to the supplier waits
        IF u.availability = 'Reserved' AND p_m.reversesmovementid IS NULL
           AND NOT public.fngenericinventory_reservationallows(p_m, p_unitid) THEN
            RAISE EXCEPTION 'TrackingReserved: % is reserved for customer order %. Take it off the order first.',
                public.fngenericinventory_unitlabel(p_unitid),
                COALESCE((SELECT string_agg('#' || r.genericcustomerorderid, ', ') FROM genericinventoryreservations r
                          WHERE r.genericunitid = p_unitid AND r.status = 'Active'), '(another order)')
                USING ERRCODE = 'P0001';
        END IF;
        RETURN;
    END IF;

    SELECT * INTO b FROM genericinventorybatches x
    WHERE x.genericinventorybatchid = p_batchid AND x.farmid = p_m.farmid AND x.genericproductid = p_m.genericproductid
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'TrackingInvalid: Batch #% does not belong to this item.', p_batchid USING ERRCODE = 'P0001';
    END IF;
    IF public.fngenericinventory_isrelease(p_m) THEN
        IF b.status = 'Blocked' THEN
            RAISE EXCEPTION 'TrackingBlocked: % is blocked (%). Release it before selling or using it.',
                initcap(public.fngenericinventory_batchlabel(p_batchid)), COALESCE(b.blockreason, 'no reason given') USING ERRCODE = 'P0001';
        END IF;
        s := public.fngenericinventory_settings(p_m.farmid, p_m.genericproductid);
        v_today := public.fncompany_businessdate(p_m.farmid::text);
        IF s.blockexpiredsales AND b.expirydate IS NOT NULL AND b.expirydate < v_today THEN
            RAISE EXCEPTION 'TrackingExpired: % expired on %. Expired stock cannot be sold or used; write it off or return it to the supplier.',
                initcap(public.fngenericinventory_batchlabel(p_batchid)), to_char(b.expirydate, 'DD Mon YYYY') USING ERRCODE = 'P0001';
        END IF;
    END IF;
END $function$;

CREATE OR REPLACE FUNCTION public.spgenericsale_approve(p_genericsaleid integer, p_farmid text, p_approvedby text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_status TEXT;
    v_customerid INT;
    v_cashaccountid INT;
    v_amountpaid NUMERIC;
    v_balance NUMERIC;
    v_totalamount NUMERIC;
    v_taxamount NUMERIC;
    v_saledate TIMESTAMP;
    v_receiptnumber TEXT;
    v_paymentmethod TEXT;
    v_applycreditamount NUMERIC;
    v_cashnewbalance NUMERIC := NULL;
    v_cashallowneg BOOLEAN;
    v_cashcurrent NUMERIC;
    v_customernewbalance NUMERIC;
    v_customerbalance NUMERIC;
    v_paymentid INT;
    v_now TIMESTAMP := (now() AT TIME ZONE 'utc');
    v_autotax BOOLEAN := FALSE;
BEGIN
    -- Idempotent
    IF EXISTS (SELECT 1 FROM genericsales s WHERE s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid AND s.status = 'Approved') THEN
        RETURN;
    END IF;

    SELECT s.status, s.genericcustomerid, s.genericcashaccountid,
           s.amountpaid, s.balance, s.totalamount, s.taxamount, s.saledate,
           s.receiptnumber, s.paymentmethod, COALESCE(s.applycreditamount, 0)
    INTO   v_status, v_customerid, v_cashaccountid,
           v_amountpaid, v_balance, v_totalamount, v_taxamount, v_saledate,
           v_receiptnumber, v_paymentmethod, v_applycreditamount
    FROM   genericsales s
    WHERE  s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid AND s.isdeleted = FALSE
    FOR UPDATE;   -- 705: one approval at a time

    IF v_status IS NULL THEN RAISE EXCEPTION 'Sale % not found.', p_genericsaleid; END IF;
    IF v_status = 'Approved' THEN RETURN; END IF;   -- 705: approved by a concurrent call while we waited
    IF v_status <> 'Draft' THEN RAISE EXCEPTION 'Sale cannot be approved from status %.', v_status; END IF;
    IF (v_amountpaid > 0 AND v_cashaccountid IS NULL) THEN RAISE EXCEPTION 'AmountPaid > 0 but no cash account set.'; END IF;

    v_balance := GREATEST(v_totalamount - v_amountpaid - v_applycreditamount, 0);
    IF (v_balance > 0 AND v_customerid IS NULL) THEN RAISE EXCEPTION 'Unpaid balance but no customer attached.'; END IF;

    -- Check auto-tax enabled
    SELECT TaxEnabled INTO v_autotax FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);
    v_autotax := COALESCE(v_autotax, FALSE);

    -- Credit pre-flight
    IF (v_applycreditamount > 0) THEN
        IF v_customerid IS NULL THEN RAISE EXCEPTION 'Cannot apply credit without a customer.'; END IF;
        SELECT c.currentbalance INTO v_customerbalance
        FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid FOR UPDATE;
        IF v_customerbalance IS NULL THEN RAISE EXCEPTION 'Customer not found.'; END IF;
        IF v_customerbalance >= 0 THEN RAISE EXCEPTION 'Customer has no credit (balance: %).', v_customerbalance; END IF;
        IF v_applycreditamount > ABS(v_customerbalance) THEN RAISE EXCEPTION 'Credit requested (%) exceeds available (%).', v_applycreditamount, ABS(v_customerbalance); END IF;
    END IF;

    -- 705: lock the stocked products in a fixed order (no oversell between two approvals)
    PERFORM 1 FROM genericproducts p
    WHERE p.farmid = p_farmid AND p.genericproductid IN (SELECT i.genericproductid FROM genericsaleitems i
                                                         WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product')
    ORDER BY p.genericproductid FOR UPDATE;
    UPDATE genericsaleitems i SET trackingmethod = p.trackingmethod
    FROM genericproducts p
    WHERE p.genericproductid = i.genericproductid AND p.farmid = p_farmid AND i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product';

    -- 714: an item named on this sale that has just left stock (another sale got it first) is named
    IF EXISTS (SELECT 1 FROM genericsaleitems i
               CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(i.trackingdraft) = 'array' THEN i.trackingdraft ELSE '[]'::jsonb END) t
               JOIN genericinventoryunits u ON u.genericinventoryunitid = NULLIF(t->>'unitId', '')::int
               WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND (u.ownership <> 'Owned' OR u.physical <> 'InStock')) THEN
        RAISE EXCEPTION 'TrackingShort: No longer in stock: %. It was sold or used by another entry; choose another item.',
            (SELECT string_agg(DISTINCT public.fngenericinventory_unitlabel(u.genericinventoryunitid), ', ')
             FROM genericsaleitems i
             CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(i.trackingdraft) = 'array' THEN i.trackingdraft ELSE '[]'::jsonb END) t
             JOIN genericinventoryunits u ON u.genericinventoryunitid = NULLIF(t->>'unitId', '')::int
             WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND (u.ownership <> 'Owned' OR u.physical <> 'InStock'))
            USING ERRCODE = 'P0001';
    END IF;

    -- Stock pre-flight
    IF EXISTS (
        SELECT 1 FROM genericsaleitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND p.trackinventory = TRUE
          AND p.currentstock - (i.quantity * i.unitfactor) < 0
    ) THEN RAISE EXCEPTION 'Insufficient stock for one or more products.'; END IF;

    -- 608/678: every stock line sells its own project's stock (all lines together).
    PERFORM public.fngenericsale_scopecheck(p_farmid, p_genericsaleid);

    -- Cash pre-flight
    IF (v_amountpaid > 0) THEN
        SELECT ca.allownegativebalance, ca.currentbalance INTO v_cashallowneg, v_cashcurrent
        FROM genericcashaccounts ca WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid LIMIT 1;
        IF v_cashcurrent IS NULL THEN RAISE EXCEPTION 'Cash account not found.'; END IF;
        v_cashnewbalance := v_cashcurrent + v_amountpaid;
    END IF;

    -- ===================== TRANSACTION BODY =====================

    -- 1. Mark approved
    UPDATE genericsales s SET status = 'Approved', approvedby = p_approvedby, approvedat = v_now, updatedat = v_now,
           balance = v_balance,
           paymentstatus = CASE WHEN (v_amountpaid + v_applycreditamount) >= v_totalamount THEN 'Paid'
                                WHEN (v_amountpaid + v_applycreditamount) > 0 THEN 'Partial' ELSE 'Unpaid' END
    WHERE s.genericsaleid = p_genericsaleid AND s.farmid = p_farmid;

    -- 2. Stock out (base units)
    INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, unitsellingprice, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat,
        consumescopekind, consumeprojectid, consumefallback, genericsaleitemid, trackingdetail)
    SELECT p_farmid, i.genericproductid, v_saledate, 'SaleOut',
           -(i.quantity * i.unitfactor), p.costprice, i.unitprice / i.unitfactor, p.costprice * i.quantity * i.unitfactor,
           'Sale', p_genericsaleid,
           'Sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text)
               || CASE WHEN i.saleunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.saleunit || ')' ELSE '' END,
           p_approvedby, p_approvedby, v_now,
           sc.scopekind, sc.projectid, COALESCE(sc.fallback, false), i.genericsaleitemid,
           public.fngenericsale_linetracking(p_farmid, i.genericsaleitemid, sc.scopekind, sc.projectid, COALESCE(sc.fallback, false))   -- 705
    FROM genericsaleitems i
    CROSS JOIN LATERAL public.fngenericsale_linescope(p_farmid, p_genericsaleid, i.genericsaleitemid) sc
    INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
    WHERE i.genericsaleid = p_genericsaleid AND i.itemtype = 'Product' AND p.trackinventory = TRUE
    ORDER BY i.genericsaleitemid;

    UPDATE genericproducts p SET currentstock = p.currentstock - x.qty, updatedat = v_now
    FROM (SELECT i.genericproductid, SUM(i.quantity * i.unitfactor) AS qty
          FROM genericsaleitems i WHERE i.genericsaleid = p_genericsaleid AND i.farmid = p_farmid AND i.itemtype = 'Product' GROUP BY i.genericproductid) x
    WHERE x.genericproductid = p.genericproductid AND p.trackinventory = TRUE AND p.farmid = p_farmid;

    -- 3. Customer ledger: SaleDebit for GROSS invoice (including tax — customer owes full amount)
    IF (v_customerid IS NOT NULL AND v_totalamount > 0) THEN
        SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        v_customernewbalance := v_customerbalance + v_totalamount;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_customerid, v_saledate, 'SaleDebit', p_genericsaleid, v_totalamount, 0, v_customernewbalance, 'Sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
        UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
    END IF;

    -- 4. Customer payment
    IF (v_amountpaid > 0) THEN
        INSERT INTO genericcustomerpayments (farmid, genericcustomerid, paymentdate, amount, paymentmethod, genericcashaccountid, linkedsaleid, status, notes, createdby, paymentgroupid)
        VALUES (p_farmid, v_customerid, v_saledate, v_amountpaid, COALESCE(v_paymentmethod, 'Cash'), v_cashaccountid, p_genericsaleid, 'Approved', 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby, gen_random_uuid())
        RETURNING genericcustomerpaymentid INTO v_paymentid;

        IF (v_customerid IS NOT NULL) THEN
            SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
            v_customernewbalance := v_customerbalance - v_amountpaid;
            INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, paymentid, debitamount, creditamount, balanceaftertransaction, description, createdby)
            VALUES (p_farmid, v_customerid, v_saledate, 'PaymentCredit', v_paymentid, 0, v_amountpaid, v_customernewbalance, 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
            UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        END IF;

        INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid, amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_cashaccountid, v_saledate, 'CashIn', 'CustomerPayment', v_paymentid, v_amountpaid, v_cashnewbalance, 'Payment on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby, p_approvedby, v_now);
        UPDATE genericcashaccounts ca SET currentbalance = v_cashnewbalance, updatedat = v_now WHERE ca.genericcashaccountid = v_cashaccountid AND ca.farmid = p_farmid;
    END IF;

    -- 5. Credit application
    IF (v_applycreditamount > 0 AND v_customerid IS NOT NULL) THEN
        -- 489/688: credit left by customer payments is used up, oldest first.
        PERFORM public.fngenericcustomercredit_consume(p_farmid, v_customerid, v_applycreditamount);
        SELECT c.currentbalance INTO v_customerbalance FROM genericcustomers c WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        v_customernewbalance := v_customerbalance + v_applycreditamount;
        INSERT INTO genericcustomerledger (farmid, genericcustomerid, transactiondate, transactiontype, saleid, debitamount, creditamount, balanceaftertransaction, description, createdby)
        VALUES (p_farmid, v_customerid, v_saledate, 'CreditApplied', p_genericsaleid, v_applycreditamount, 0, v_customernewbalance, 'Credit applied to sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
        UPDATE genericcustomers c SET currentbalance = v_customernewbalance, updatedat = v_now WHERE c.genericcustomerid = v_customerid AND c.farmid = p_farmid;
        INSERT INTO genericcustomercreditapplications (farmid, genericcustomerid, genericsaleid, amountapplied, applicationdate, description, createdby)
        VALUES (p_farmid, v_customerid, p_genericsaleid, v_applycreditamount, v_saledate, 'Credit applied to sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
    END IF;

    -- ===================== TAX RECOGNITION (new for 630) =====================
    -- Persist output tax into the tax ledger when auto-tax is enabled
    IF v_autotax AND COALESCE(v_taxamount, 0) > 0 THEN
        -- Per-line tax components
        INSERT INTO GenericTransactionTaxComponents (
            FarmId, SourceType, SourceId, SourceLineId, GenericTaxProfileId,
            ComponentName, TaxRate, TaxableAmount, TaxAmount, TaxInclusive,
            Recoverability, RecoveryPercent, RecoverableAmount, NonRecoverableAmount,
            TransactionDate, Status
        )
        SELECT p_farmid, 'Sale', p_genericsaleid, i.GenericSaleItemId, i.TaxProfileId,
               COALESCE(i.TaxMode, 'Auto'), COALESCE(i.TaxRate, 0),
               i.LineTotal, COALESCE(i.TaxAmount, 0), COALESCE(i.TaxInclusive, FALSE),
               'NotApplicable', 0, 0, 0,
               v_saledate::date, 'Active'
        FROM GenericSaleItems i
        WHERE i.GenericSaleId = p_genericsaleid AND COALESCE(i.TaxAmount, 0) > 0;

        -- Tax ledger: output tax liability
        INSERT INTO GenericTaxLedger (FarmId, TransactionDate, EntryType, SourceType, SourceId, DebitAmount, CreditAmount, TaxRate, Description, CreatedBy)
        VALUES (p_farmid, v_saledate::date, 'OutputTax', 'Sale', p_genericsaleid,
                v_taxamount, 0, NULL,
                'Output tax on sale ' || COALESCE(v_receiptnumber, p_genericsaleid::text), p_approvedby);
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericcost_syncpurchaseexpense(p_purchaseid integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    pu       genericpurchases%ROWTYPE;
    v_e      genericexpenses%ROWTYPE;
    v_full   numeric;
    v_def    numeric;
    v_lines  numeric;
    v_amount numeric;
    v_paid   numeric;
    v_prev   text;
    v_ret    numeric;
    v_retdef numeric;
BEGIN
    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = p_purchaseid;
    IF NOT FOUND OR pu.genericexpenseid IS NULL OR pu.status <> 'Approved' THEN RETURN NULL; END IF;
    SELECT * INTO v_e FROM genericexpenses WHERE genericexpenseid = pu.genericexpenseid;
    IF NOT FOUND OR v_e.isdeleted OR v_e.status <> 'Approved' OR v_e.expensereversalid IS NOT NULL
       OR v_e.expensedate::date < public.fngenericcost_cutover(pu.farmid) THEN
        RETURN NULL;   -- before the cutover the purchase stays expensed in full
    END IF;

    v_full := COALESCE(pu.totalamount, COALESCE(pu.amountpaid, 0) + COALESCE(pu.balance, 0));
    SELECT COALESCE(SUM(COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost)) /* 565: as acquired */, 0) INTO v_def FROM genericcostlayers l
    WHERE  l.farmid = pu.farmid AND l.purchaseid = pu.genericpurchaseid AND l.sourcetype = 'PurchaseIn';
    SELECT SUM(i.unitcost * i.quantity) INTO v_lines FROM genericpurchaseitems i WHERE i.genericpurchaseid = pu.genericpurchaseid;
    v_amount := GREATEST(v_full - COALESCE(ROUND(v_full * v_def / NULLIF(v_lines, 0), 2), 0), 0);
    -- 714: goods returned to the supplier are no longer an expense (their deferred part never was)
    SELECT COALESCE(SUM(r.returnamount), 0) INTO v_ret FROM genericsupplierreturns r
    WHERE  r.farmid = pu.farmid AND r.genericpurchaseid = pu.genericpurchaseid AND r.status = 'Posted';
    IF v_ret > 0 THEN
        SELECT COALESCE(SUM(a.deferredcost), 0) INTO v_retdef
        FROM   genericsupplierreturns r
        JOIN   genericsupplierreturnlines rl ON rl.supplierreturnid = r.supplierreturnid
        JOIN   genericcostallocations a ON a.consumermovementid = rl.movementid AND a.kind = 'Retire'
        WHERE  r.farmid = pu.farmid AND r.genericpurchaseid = pu.genericpurchaseid AND r.status = 'Posted';
        v_amount := GREATEST(v_amount - (v_ret - COALESCE(ROUND(v_full * v_retdef / NULLIF(v_lines, 0), 2), 0)), 0);
    END IF;
    v_paid   := CASE WHEN COALESCE(pu.amountpaid, 0) > 0 AND v_full <> 0
                     THEN LEAST(ROUND(pu.amountpaid * v_amount / v_full, 2), v_amount)
                     ELSE v_e.amountpaid END;

    IF v_e.amount IS DISTINCT FROM v_amount OR v_e.amountpaid IS DISTINCT FROM v_paid THEN
        -- the copy row is locked against hand edits (521); this is the system
        v_prev := current_setting('generic.purchase_system', true);
        PERFORM set_config('generic.purchase_system', 'on', true);
        UPDATE genericexpenses
        SET    amount = v_amount, amountpaid = v_paid, updatedat = (now() at time zone 'utc'),
               notes = CASE WHEN v_amount < v_full AND COALESCE(notes, '') NOT LIKE '%[deferred:%'
                            THEN COALESCE(notes || ' ', '') || '[deferred: ' || to_char(v_full - v_amount, 'FM999,999,999,990.00')
                                 || ' reaches the P&L when the stock is sold or used]'
                            ELSE notes END
        WHERE  genericexpenseid = v_e.genericexpenseid;
        PERFORM set_config('generic.purchase_system', COALESCE(v_prev, ''), true);
    END IF;
    RETURN v_amount;
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericpurchase_reversalstate(p_farmid text, p_purchaseid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    pu          record;
    v_supplier  text;
    v_acctname  text;
    v_blockers  jsonb := '[]'::jsonb;
    v_lines     jsonb := '[]'::jsonb;
    v_pays      jsonb := '[]'::jsonb;
    v_alloc     numeric(14,2);
    v_fromcred  numeric(14,2);
    v_upfront   numeric(14,2);
    v_stock     numeric := 0;
    v_r         record;
    v_ok        boolean;
    v_why       text;
    v_allowed   jsonb;
    v_names     text;
    v_count     integer;
    v_fp        text;
    v_usage     jsonb;   -- 574
    v_use       jsonb;
BEGIN
    SELECT p.* INTO pu FROM genericpurchases p
    WHERE  p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid AND NOT COALESCE(p.isdeleted, false);
    IF NOT FOUND THEN
        RETURN jsonb_build_object('found', false, 'purchaseId', p_purchaseid, 'blockers',
            jsonb_build_array(jsonb_build_object('code', 'NotFound', 'message', 'Purchase not found for this company.')),
            'payments', '[]'::jsonb, 'lines', '[]'::jsonb, 'fingerprint', '');
    END IF;

    v_usage := public.fngenericpurchase_usage(p_farmid, p_purchaseid);   -- 574

    IF pu.genericsupplierid IS NOT NULL THEN
        SELECT s.suppliername INTO v_supplier FROM genericsuppliers s
        WHERE  s.genericsupplierid = pu.genericsupplierid AND s.farmid = p_farmid;
    END IF;
    IF pu.genericcashaccountid IS NOT NULL THEN
        SELECT a.accountname INTO v_acctname FROM genericcashaccounts a
        WHERE  a.genericcashaccountid = pu.genericcashaccountid AND a.farmid = p_farmid;
    END IF;

    -- ---- blockers: the purchase itself
    IF pu.purchasereversalid IS NOT NULL THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'AlreadyReversed', 'message', 'This purchase has already been reversed.');
    ELSIF pu.status = 'Draft' THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'Draft', 'message', 'This purchase is still a draft: nothing was posted. Cancel the draft instead.');
    ELSIF pu.status <> 'Approved' THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'NotApproved', 'message', format('Only an approved purchase can be reversed (this one is %s).', pu.status));
    END IF;
    -- 565: its cost recognition was adjusted; that adjustment goes first.
    IF EXISTS (SELECT 1 FROM genericcostrecognitionadjustments ad
               WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid AND ad.status = 'Posted') THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'RecognitionAdjusted', 'message',
            'This purchase''s cost recognition was adjusted (' ||
            (SELECT string_agg(ad.reference, ', ' ORDER BY ad.genericcostrecognitionadjustmentid) FROM genericcostrecognitionadjustments ad
             WHERE ad.farmid = p_farmid AND ad.purchaseid = p_purchaseid AND ad.status = 'Posted') ||
            '). Reverse the adjustment first (Recognition adjustment history).');
    END IF;

    -- ---- stock: what the purchase put in, per product, and whether any is used
    FOR v_r IN
        WITH mine AS (
            SELECT m.genericproductid, SUM(m.quantity) AS qty
            FROM   genericstockmovements m
            WHERE  m.farmid = p_farmid AND m.referencetype = 'Purchase' AND m.referenceid = p_purchaseid
              AND  m.movementtype IN ('PurchaseIn', 'PurchaseReversal')
            GROUP  BY m.genericproductid
            HAVING SUM(m.quantity) > 0
        ), lot AS (
            SELECT l.genericproductid, MIN(l.lotstart) AS lotstart
            FROM   fngenericdeferred_lots(p_farmid) l
            WHERE  l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid
            GROUP  BY l.genericproductid
        ), drawn AS (
            SELECT d.genericproductid, SUM(d.quantity) AS qty
            FROM   fngenericdeferred_draws(p_farmid) d
            WHERE  d.genericproductid IN (SELECT genericproductid FROM mine)
            GROUP  BY d.genericproductid
        )
        SELECT mine.genericproductid, mine.qty, p.productname, p.currentstock,
               COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit,
               lot.lotstart, COALESCE(drawn.qty, 0) AS drawn
        FROM   mine
        JOIN   genericproducts p ON p.genericproductid = mine.genericproductid AND p.farmid = p_farmid
        LEFT   JOIN lot   ON lot.genericproductid   = mine.genericproductid
        LEFT   JOIN drawn ON drawn.genericproductid = mine.genericproductid
        ORDER  BY p.productname
    LOOP
        v_lines := v_lines || jsonb_build_object(
            'productId', v_r.genericproductid, 'name', v_r.productname, 'quantity', v_r.qty,
            'unit', v_r.unit, 'inStock', COALESCE(v_r.currentstock, 0));
        v_stock := v_stock + v_r.qty;
        -- 574: the purchase's own cost layer says what happened to ITS stock,
        -- per consuming document. Depleted is not sold: a manual adjustment,
        -- internal use or production is named as such.
        SELECT u INTO v_use FROM jsonb_array_elements(v_usage) u WHERE (u->>'productId')::int = v_r.genericproductid;
        IF v_use IS NOT NULL THEN
            IF pu.purchasereversalid IS NULL AND (v_use->>'remaining')::numeric < (v_use->>'purchased')::numeric - 0.0005 THEN
                v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid,
                    'message', public.fngenericpurchase_usagemessage(v_use), 'usage', v_use);
            END IF;
        -- no stored layer (should not happen after 555's backfill): the old checks.
        ELSIF COALESCE(v_r.currentstock, 0) < v_r.qty - 0.0005
           OR COALESCE(public.fngenericcost_sourceused(p_farmid, 'Purchase', p_purchaseid, v_r.genericproductid),
                       v_r.lotstart IS NOT NULL AND v_r.drawn > v_r.lotstart + 0.0005) THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'StockUsed:' || v_r.genericproductid, 'message',
                format('%s: some of the stock from this purchase is no longer available (sold, adjusted or used).',
                       v_r.productname));
        END IF;
    END LOOP;

    -- 714: goods already sent back to the supplier: undo those returns first
    IF pu.purchasereversalid IS NULL THEN
        SELECT string_agg(r.returnnumber, ', ' ORDER BY r.supplierreturnid) INTO v_names
        FROM   genericsupplierreturns r
        WHERE  r.farmid = p_farmid AND r.genericpurchaseid = p_purchaseid AND r.status = 'Posted';
        IF v_names IS NOT NULL THEN
            v_blockers := jsonb_build_array(jsonb_build_object('code', 'SupplierReturned', 'message',
                format('Goods from this purchase were returned to the supplier (%s). Undo those returns first.', v_names))) || v_blockers;
        END IF;
        v_names := NULL;
    END IF;

    -- 712: an item from this purchase that is held for a customer order cannot be taken back
    IF pu.purchasereversalid IS NULL THEN
        SELECT string_agg(format('%s (order #%s)', u.identifiervalue, r.genericcustomerorderid), ', ' ORDER BY u.identifiervalue) INTO v_names
        FROM   genericinventoryunits u
        JOIN   genericcostlayers l ON l.genericcostlayerid = u.currentlayerid
        JOIN   genericinventoryreservations r ON r.genericunitid = u.genericinventoryunitid AND r.status = 'Active'
        WHERE  u.farmid = p_farmid AND u.ownership = 'Owned' AND l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid;
        IF v_names IS NOT NULL THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'Reserved', 'message',
                format('Some items from this purchase are reserved for customer orders: %s. Take them off the order first.', v_names));
        END IF;
        v_names := NULL;
    END IF;

    -- ---- old Draft/Approve supplier payments linked to the purchase (no allocation rows)
    SELECT string_agg('#' || sp.genericsupplierpaymentid, ', ' ORDER BY sp.genericsupplierpaymentid) INTO v_names
    FROM   genericsupplierpayments sp
    WHERE  sp.farmid = p_farmid AND sp.linkedpurchaseid = p_purchaseid
      AND  sp.status = 'Approved' AND sp.sourcetype IS NULL
      AND  NOT public.fngenericpurchase_ismirrorpayment(sp.linkedpurchaseid, sp.linkedexpenseid);   -- 519: approve's own copy
    IF v_names IS NOT NULL THEN
        v_blockers := v_blockers || jsonb_build_object('code', 'LegacyPayment', 'message',
            format('Supplier payment %s was made against this purchase the old way. Reverse it on Supplier Payments first.', v_names));
    END IF;

    -- ---- money: Supplier Payments applied here (not credit), one line per payment
    FOR v_r IN
        SELECT sp.genericsupplierpaymentid AS id, sp.amount, sp.paymentdate, sp.paymentmethod, sp.genericcashaccountid,
               a.accountname, COALESCE(NULLIF(btrim(sp.referenceno), ''), 'Supplier payment #' || sp.genericsupplierpaymentid) AS num,
               SUM(sa.amountapplied) AS applied,
               (SELECT COALESCE(SUM(o.amountapplied), 0) FROM supplierpaymentallocation o
                WHERE  o.farmid = p_farmid AND o.module = 'generic' AND o.paymentid = sp.genericsupplierpaymentid
                  AND  o.status = 'Posted' AND NOT (o.documenttype = 'Purchase' AND o.documentid = p_purchaseid AND NOT o.fromcredit)) AS elsewhere,
               EXISTS (SELECT 1 FROM genericsupplierrefundlines rl JOIN genericsupplierrefunds rf ON rf.refundid = rl.refundid
                       WHERE rl.farmid = p_farmid AND rl.genericsupplierpaymentid = sp.genericsupplierpaymentid AND rf.status = 'Posted') AS refunded
        FROM   supplierpaymentallocation sa
        JOIN   genericsupplierpayments sp ON sp.genericsupplierpaymentid = sa.paymentid AND sp.farmid = p_farmid
        LEFT   JOIN genericcashaccounts a ON a.genericcashaccountid = sp.genericcashaccountid
        WHERE  sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'Purchase'
          AND  sa.documentid = p_purchaseid AND sa.status = 'Posted' AND NOT sa.fromcredit
        GROUP  BY sp.genericsupplierpaymentid, sp.amount, sp.paymentdate, sp.paymentmethod, sp.genericcashaccountid, a.accountname, sp.referenceno
        ORDER  BY sp.genericsupplierpaymentid
    LOOP
        v_why := CASE
            WHEN v_r.elsewhere > 0 OR v_r.applied < v_r.amount - 0.005 THEN
                'This payment also paid other bills or left credit, so its share here becomes supplier credit. To get money back, reverse the payment itself on Supplier Payments.'
            WHEN v_r.refunded THEN
                'Part of this payment was already refunded, so its share here can only become supplier credit.'
            WHEN v_r.genericcashaccountid IS NULL THEN
                'This payment did not go through a cash account, so there is nothing to put back; it becomes supplier credit.'
            END;
        v_pays := v_pays || jsonb_build_object(
            'key', 'sp:' || v_r.id, 'source', 'SupplierPayment', 'paymentId', v_r.id, 'paymentNumbers', v_r.num,
            'allocated', v_r.applied, 'paymentDate', v_r.paymentdate, 'paymentMethod', v_r.paymentmethod,
            'cashAccountId', v_r.genericcashaccountid, 'cashAccountName', v_r.accountname,
            'allowed', CASE WHEN v_why IS NULL THEN '["KeepAsCredit","Refund"]'::jsonb ELSE '["KeepAsCredit"]'::jsonb END,
            'default', 'KeepAsCredit',
            'keepUnavailableReason', NULL, 'refundUnavailableReason', v_why, 'noCashNote', NULL);
    END LOOP;

    -- ---- money: paid when the purchase was entered (approval took it out of the account)
    SELECT COALESCE(SUM(sa.amountapplied) FILTER (WHERE NOT sa.fromcredit), 0),
           COALESCE(SUM(sa.amountapplied) FILTER (WHERE sa.fromcredit), 0)
    INTO   v_alloc, v_fromcred
    FROM   supplierpaymentallocation sa
    WHERE  sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'Purchase'
      AND  sa.documentid = p_purchaseid AND sa.status = 'Posted';
    v_upfront := GREATEST(ROUND(COALESCE(pu.amountpaid, 0) - v_alloc - v_fromcred, 2), 0);

    IF v_upfront > 0.004 AND pu.status = 'Approved' THEN
        v_allowed := CASE
            WHEN pu.genericsupplierid IS NULL THEN '["Refund"]'::jsonb
            WHEN pu.genericcashaccountid IS NULL THEN '["KeepAsCredit"]'::jsonb
            ELSE '["KeepAsCredit","Refund"]'::jsonb END;
        v_pays := jsonb_build_array(jsonb_build_object(
            'key', 'entry', 'source', 'PaidAtEntry', 'paymentId', NULL, 'paymentNumbers', 'Paid when the purchase was entered',
            'allocated', v_upfront, 'paymentDate', pu.purchasedate, 'paymentMethod', pu.paymentmethod,
            'cashAccountId', pu.genericcashaccountid, 'cashAccountName', v_acctname,
            'allowed', v_allowed,
            'default', CASE WHEN pu.genericsupplierid IS NULL THEN 'Refund' ELSE 'KeepAsCredit' END,
            'keepUnavailableReason', CASE WHEN pu.genericsupplierid IS NULL THEN 'This purchase has no supplier to hold the money as credit.' END,
            'refundUnavailableReason', CASE WHEN pu.genericcashaccountid IS NULL THEN 'This money did not go through a cash account.' END,
            'noCashNote', NULL)) || v_pays;
        IF pu.genericsupplierid IS NULL AND pu.genericcashaccountid IS NULL THEN
            v_blockers := v_blockers || jsonb_build_object('code', 'NoCashAccount', 'message',
                'Money was paid on this purchase but it has neither a supplier to hold it as credit nor a cash account to refund it to.');
        END IF;
    END IF;

    SELECT count(*) INTO v_count FROM jsonb_array_elements(v_lines);
    v_fp := md5(concat_ws('|', pu.status, pu.amountpaid, pu.balance, pu.totalamount, pu.updatedat, pu.purchasereversalid,
                (SELECT string_agg(sa.allocationid || ':' || sa.status || ':' || sa.amountapplied, ',' ORDER BY sa.allocationid)
                 FROM supplierpaymentallocation sa WHERE sa.farmid = p_farmid AND sa.module = 'generic'
                   AND sa.documenttype = 'Purchase' AND sa.documentid = p_purchaseid),
                (SELECT string_agg((x->>'productId') || ':' || (x->>'inStock'), ',') FROM jsonb_array_elements(v_lines) x)));

    RETURN jsonb_build_object(
        'found', true, 'purchaseId', p_purchaseid, 'purchaseDate', pu.purchasedate,
        'itemName', CASE WHEN v_count = 0 THEN 'No stocked items'
                         WHEN v_count = 1 THEN v_lines->0->>'name'
                         ELSE v_count || ' items' END,
        'unit', CASE WHEN v_count = 1 THEN v_lines->0->>'unit' END,
        'quantity', v_stock, 'stockToRemove', v_stock, 'lines', v_lines,
        'supplierId', pu.genericsupplierid, 'supplierName', COALESCE(v_supplier, 'No supplier'),
        'total', COALESCE(pu.totalamount, 0), 'paid', COALESCE(pu.amountpaid, 0),
        'creditApplied', v_fromcred,
        'outstanding', GREATEST(COALESCE(pu.totalamount, 0) - COALESCE(pu.amountpaid, 0), 0),
        'deferred', false, 'costOnPl', false,
        'payments', v_pays,
        'supplierCreditNow', COALESCE((SELECT SUM(fngenericsupplierpayment_unapplied(p_farmid, sp.genericsupplierpaymentid))
                                       FROM genericsupplierpayments sp
                                       WHERE sp.farmid = p_farmid AND sp.genericsupplierid = pu.genericsupplierid), 0),
        'usage', v_usage,
        'blockers', v_blockers, 'fingerprint', v_fp);
END $function$;

CREATE OR REPLACE FUNCTION public.fngenericdeferred_draws(p_farmid text)
 RETURNS TABLE(movementid integer, genericproductid integer, drawdate timestamp without time zone, movementtype text, referencetype text, referenceid integer, quantity numeric, cstart numeric, cend numeric)
 LANGUAGE sql
 STABLE
AS $function$
    WITH d AS (
        SELECT m.genericstockmovementid, m.genericproductid, m.movementdate, m.movementtype::text,
               m.referencetype::text, m.referenceid, (-m.quantity)::numeric AS qty
        FROM   genericstockmovements m
        WHERE  m.farmid = p_farmid
          AND  (m.quantity < 0 OR (m.quantity > 0 AND m.movementtype IN ('Delivery Return', 'Delivery Cancel', 'ReturnIn')))
          AND  m.movementtype NOT IN ('PurchaseReversal', 'SupplierReturnOut', 'SupplierReturnReversal')   -- 500/714
    )
    SELECT d.genericstockmovementid, d.genericproductid, d.movementdate, d.movementtype, d.referencetype,
           d.referenceid, d.qty,
           SUM(d.qty) OVER w - d.qty, SUM(d.qty) OVER w
    FROM   d
    WINDOW w AS (PARTITION BY d.genericproductid ORDER BY d.movementdate, d.genericstockmovementid
                 ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW);
$function$;
