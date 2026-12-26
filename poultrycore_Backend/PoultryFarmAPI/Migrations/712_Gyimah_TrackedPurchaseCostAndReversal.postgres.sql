-- 712: found by the Phase 1 acceptance tests (Tests/712_AcceptanceTests_SelfTest.sql).
--  1. A batch or serial line's stock cost now takes off the line discount, its share of the
--     header discount, and the tax inside a tax-inclusive price (non-recoverable tax still added),
--     so the cost of the items matches what is owed for them. Quantity lines are unchanged.
--  2. A purchase cannot be reversed while one of its items is reserved for a customer order.
-- Redefined from the live definitions (681/704 approve, 574 reversal state).

CREATE OR REPLACE FUNCTION public.fngenericpurchase_trackedlinecost(p_itemid integer, p_withtax boolean)
RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT round(
             (i.quantity * i.unitcost - COALESCE(i.discountamount, 0)
              - CASE WHEN p_withtax AND COALESCE(i.taxinclusive, false) THEN COALESCE(i.taxamount, 0) ELSE 0 END)
             * CASE WHEN COALESCE(pu.subtotalamount, 0) > 0 AND COALESCE(pu.discountamount, 0) > 0
                    THEN 1 - pu.discountamount / pu.subtotalamount ELSE 1 END
             + CASE WHEN p_withtax THEN COALESCE(i.nonrecoverableamount, 0) ELSE 0 END, 2)
    FROM genericpurchaseitems i JOIN genericpurchases pu ON pu.genericpurchaseid = i.genericpurchaseid
    WHERE i.genericpurchaseitemid = p_itemid;
$f$;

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
               (CASE WHEN COALESCE(p.trackingmethod, 'Quantity') <> 'Quantity' THEN public.fngenericpurchase_trackedlinecost(i.genericpurchaseitemid, TRUE) ELSE i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0) END) / NULLIF(i.quantity * i.unitfactor, 0),
               CASE WHEN COALESCE(p.trackingmethod, 'Quantity') <> 'Quantity' THEN public.fngenericpurchase_trackedlinecost(i.genericpurchaseitemid, TRUE) ELSE i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0) END,
               'Purchase', p_genericpurchaseid,
               'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text)
                   || CASE WHEN i.purchaseunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.purchaseunit || ')' ELSE '' END,
               p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'),
               i.genericpurchaseitemid,
               public.fngenericpurchase_linetracking(p_farmid, i.genericpurchaseitemid, CASE WHEN COALESCE(p.trackingmethod, 'Quantity') <> 'Quantity' THEN public.fngenericpurchase_trackedlinecost(i.genericpurchaseitemid, TRUE) ELSE i.unitcost * i.quantity + COALESCE(i.NonRecoverableAmount, 0) END, p_approvedby)   -- 704
        FROM genericpurchaseitems i
        INNER JOIN genericproducts p ON p.genericproductid = i.genericproductid AND p.farmid = p_farmid
        WHERE i.genericpurchaseid = p_genericpurchaseid AND p.trackinventory = TRUE
        ORDER BY i.genericpurchaseitemid;
    ELSE
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat, sourcelineid, trackingdetail)
        SELECT p_farmid, i.genericproductid, v_purchasedate, 'PurchaseIn',
               i.quantity * i.unitfactor, (CASE WHEN COALESCE(p.trackingmethod, 'Quantity') <> 'Quantity' THEN public.fngenericpurchase_trackedlinecost(i.genericpurchaseitemid, FALSE) ELSE i.unitcost * i.quantity END) / NULLIF(i.quantity * i.unitfactor, 0), CASE WHEN COALESCE(p.trackingmethod, 'Quantity') <> 'Quantity' THEN public.fngenericpurchase_trackedlinecost(i.genericpurchaseitemid, FALSE) ELSE i.unitcost * i.quantity END,
               'Purchase', p_genericpurchaseid,
               'Purchase ' || COALESCE(v_invoicenumber, p_genericpurchaseid::text)
                   || CASE WHEN i.purchaseunit IS NOT NULL AND i.unitfactor <> 1 THEN ' (' || trim(to_char(i.quantity, 'FM999999999990.###')) || ' ' || i.purchaseunit || ')' ELSE '' END,
               p_approvedby, p_approvedby, (now() AT TIME ZONE 'utc'),
               i.genericpurchaseitemid,
               public.fngenericpurchase_linetracking(p_farmid, i.genericpurchaseitemid, CASE WHEN COALESCE(p.trackingmethod, 'Quantity') <> 'Quantity' THEN public.fngenericpurchase_trackedlinecost(i.genericpurchaseitemid, FALSE) ELSE i.unitcost * i.quantity END, p_approvedby)   -- 704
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
