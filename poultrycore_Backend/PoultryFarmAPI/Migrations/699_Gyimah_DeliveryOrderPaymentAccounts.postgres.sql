-- =============================================================================
-- 699_Gyimah_DeliveryOrderPaymentAccounts
-- Customer orders on a delivery run: the person recording what each customer
-- paid can now pick which cash account the money goes into (one per method:
-- cash, MoMo, bank). Before this, approval always used the first account of a
-- matching type (fngenericdelivery_cashaccount), so with two MoMo wallets the
-- oldest always got it, and with no MoMo/bank account it fell into the cash box.
--
--   * genericdeliveryassignments: cashaccountid / momoaccountid / bankaccountid
--   * spgenericdeliveryassignment_setpaymentaccounts: stores the choice
--     (the API calls it in the same transaction as the outcome / driver return)
--   * fngenericdelivery_postnormalsale: uses the chosen account, else the
--     default for the method as before (copied from 694, only that changed)
--   * spgenericdeliveryassignment_getbyloading: returns the three ids
-- Idempotent. Needs a Farm API rebuild.
-- =============================================================================

ALTER TABLE genericdeliveryassignments
    ADD COLUMN IF NOT EXISTS cashaccountid INT NULL,
    ADD COLUMN IF NOT EXISTS momoaccountid INT NULL,
    ADD COLUMN IF NOT EXISTS bankaccountid INT NULL;

CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_setpaymentaccounts(
    p_farmid TEXT, p_assignmentid INT, p_cashaccountid INT, p_momoaccountid INT, p_bankaccountid INT
) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_a RECORD; v_bad INT;
BEGIN
    SELECT * INTO v_a FROM genericdeliveryassignments
    WHERE genericdeliveryassignmentid = p_assignmentid AND lower(farmid) = lower(p_farmid) FOR UPDATE;
    IF v_a IS NULL THEN RAISE EXCEPTION 'Assignment not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.postedat IS NOT NULL THEN
        RAISE EXCEPTION 'This delivery is already reconciled. Reverse the driver return to change it.' USING ERRCODE = 'P0001';
    END IF;
    SELECT x.id INTO v_bad
    FROM unnest(ARRAY[p_cashaccountid, p_momoaccountid, p_bankaccountid]) AS x(id)
    WHERE x.id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM genericcashaccounts ca
        WHERE ca.genericcashaccountid = x.id AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive)
    LIMIT 1;
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'That account (#%) is not an active account of this company.', v_bad USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericdeliveryassignments
    SET cashaccountid = p_cashaccountid, momoaccountid = p_momoaccountid, bankaccountid = p_bankaccountid
    WHERE genericdeliveryassignmentid = p_assignmentid;
END $$;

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
    v_pcash INT; v_pmomo INT; v_pbank INT;   -- 699: accounts picked on the order stop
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

    -- 699: the accounts chosen on the order stop (only if still active in this company)
    IF p_assignmentid IS NOT NULL THEN
        SELECT (SELECT ca.genericcashaccountid FROM genericcashaccounts ca WHERE ca.genericcashaccountid = da.cashaccountid
                   AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive),
               (SELECT ca.genericcashaccountid FROM genericcashaccounts ca WHERE ca.genericcashaccountid = da.momoaccountid
                   AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive),
               (SELECT ca.genericcashaccountid FROM genericcashaccounts ca WHERE ca.genericcashaccountid = da.bankaccountid
                   AND lower(ca.farmid) = lower(p_farmid) AND ca.isactive)
        INTO v_pcash, v_pmomo, v_pbank
        FROM genericdeliveryassignments da WHERE da.genericdeliveryassignmentid = p_assignmentid;
    END IF;

    FOR m IN SELECT * FROM (VALUES (1, 'Cash', COALESCE(p_cash, 0)), (2, 'MoMo', COALESCE(p_momo, 0)), (3, 'Bank', COALESCE(p_bank, 0))) v(o, method, amount)
             WHERE v.amount > 0 ORDER BY v.o LOOP
        v_acc := COALESCE(CASE m.method WHEN 'Cash' THEN v_pcash WHEN 'MoMo' THEN v_pmomo ELSE v_pbank END,
                          fngenericdelivery_cashaccount(p_farmid, m.method));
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

DROP FUNCTION IF EXISTS spgenericdeliveryassignment_getbyloading(text, integer);
CREATE OR REPLACE FUNCTION spgenericdeliveryassignment_getbyloading(p_farmid TEXT, p_loadingid INT)
RETURNS TABLE(genericdeliveryassignmentid INT, farmid TEXT, genericvehicleloadingid INT, genericcustomerorderid INT,
    deliverysequence INT, deliveryaddress VARCHAR, contactperson VARCHAR, contactphone VARCHAR, deliveryinstructions VARCHAR,
    assignmentstatus VARCHAR, deliveryoutcome VARCHAR, failurereason VARCHAR, plannedordervalue NUMERIC, actualdeliveredvalue NUMERIC,
    customerpaymentamount NUMERIC, paymentmethod VARCHAR, generatedsaleid INT, customername VARCHAR, orderreference VARCHAR,
    assignedby TEXT, assignedat TIMESTAMPTZ, itemcount BIGINT, totalassignedquantity NUMERIC,
    genericcustomerid INT, cashpaid NUMERIC, momopaid NUMERIC, bankpaid NUMERIC, recipientname VARCHAR, recipientcontact VARCHAR,
    drivernotes VARCHAR, actualdeliverydate TIMESTAMPTZ, outcomerecordedat TIMESTAMPTZ, outcomerecordedby TEXT, postedat TIMESTAMPTZ,
    genericdriverreturnid INT, depositavailable NUMERIC, specialinstructions VARCHAR, requesteddeliverydate DATE,
    cashaccountid INT, momoaccountid INT, bankaccountid INT)
LANGUAGE sql STABLE AS $$
    SELECT da.genericdeliveryassignmentid, da.farmid, da.genericvehicleloadingid, da.genericcustomerorderid, da.deliverysequence,
           da.deliveryaddress, da.contactperson, da.contactphone, da.deliveryinstructions, da.assignmentstatus, da.deliveryoutcome,
           da.failurereason, da.plannedordervalue, COALESCE(da.actualdeliveredvalue, 0), COALESCE(da.customerpaymentamount, 0),
           da.paymentmethod, da.generatedsaleid, COALESCE(o.customername, c.customername), o.orderreference, da.assignedby, da.assignedat,
           (SELECT COUNT(*) FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = da.genericdeliveryassignmentid),
           (SELECT COALESCE(SUM(i.assignedquantity), 0) FROM genericdeliveryassignmentitems i WHERE i.genericdeliveryassignmentid = da.genericdeliveryassignmentid),
           o.genericcustomerid, da.cashpaid, da.momopaid, da.bankpaid, da.recipientname, da.recipientcontact, da.drivernotes,
           da.actualdeliverydate, da.outcomerecordedat, da.outcomerecordedby, da.postedat, da.genericdriverreturnid,
           fngenericorder_depositavailable(da.farmid, da.genericcustomerorderid), o.specialinstructions, o.requesteddeliverydate,
           da.cashaccountid, da.momoaccountid, da.bankaccountid
    FROM genericdeliveryassignments da
    JOIN genericcustomerorders o ON o.genericcustomerorderid = da.genericcustomerorderid
    LEFT JOIN genericcustomers c ON c.genericcustomerid = o.genericcustomerid AND lower(c.farmid) = lower(o.farmid)
    WHERE da.genericvehicleloadingid = p_loadingid AND lower(da.farmid) = lower(p_farmid)
    ORDER BY da.deliverysequence, da.genericdeliveryassignmentid;
$$;
