-- =============================================================================
-- 573 Enock: Inventory & Supply Purchases -- the right cost recognition per
--            purchase, a product filter by id, and a full details read.
--
-- 572 (Emma) added productnames + recognitionpolicy to spgenericpurchase_getall,
-- but recognitionpolicy was the FIRST LINE's override only: NULL ("Company
-- default") for nearly every purchase, and blind to a 565 recognition
-- adjustment. A purchase deferred by an adjustment still read as the default.
--
-- What a purchase line is recognised as, in the order the engine decides it:
--   1. it has a cost layer (approved): the layer's CURRENT policy
--      (565 currentrecognitionpolicy, else the policy stamped at approval)
--   2. not approved yet: what approval WOULD stamp -- line override >
--      product > company default (fngenericcost_layerpolicy / _recognition)
-- A purchase whose lines differ reads 'MIXED'.
--
-- New:
--   fngenericpurchase_linepolicy(...)   -> (policy, source) for one line
--   spgenericpurchase_getall            -> + productids int[], productnamelist
--                                          text[] (aligned, for the filter);
--                                          recognitionpolicy fixed
--   spgenericpurchase_details(...)      -> jsonb: everything captured on the
--                                          purchase, its lines, payments,
--                                          recognition adjustments, reversal
-- Read-only: no table or money changes.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fngenericpurchase_linepolicy(
    p_farmid text, p_purchaseid integer, p_productid integer, p_lineoverride text,
    OUT policy text, OUT source text)
LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_n int;
BEGIN
    SELECT COUNT(DISTINCT COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy)),
           MIN(COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy)),
           CASE WHEN bool_or(l.lastrecognitionadjustmentid IS NOT NULL) THEN 'Adjustment' ELSE 'Stock layer' END
    INTO   v_n, policy, source
    FROM   genericcostlayers l
    WHERE  l.farmid = p_farmid AND l.purchaseid = p_purchaseid
       AND l.genericproductid = p_productid AND l.sourcetype = 'PurchaseIn';
    IF v_n > 1 THEN policy := 'MIXED'; RETURN; END IF;
    IF v_n = 1 THEN RETURN; END IF;

    IF p_lineoverride IS NOT NULL THEN
        policy := p_lineoverride; source := 'Purchase line';
    ELSIF EXISTS (SELECT 1 FROM genericproducts pr WHERE pr.genericproductid = p_productid
                  AND pr.farmid = p_farmid AND pr.recognitionpolicy IS NOT NULL) THEN
        policy := public.fngenericcost_recognition(p_farmid, p_productid); source := 'Product';
    ELSE
        policy := public.fngenericcost_recognition(p_farmid, p_productid); source := 'Company default';
    END IF;
END $$;

-- ---- list: same columns as 572 plus the two arrays --------------------------
DROP FUNCTION IF EXISTS public.spgenericpurchase_getall(text, text);

CREATE FUNCTION public.spgenericpurchase_getall(p_farmid text, p_status text DEFAULT NULL)
RETURNS TABLE(
    genericpurchaseid integer, farmid text, genericsupplierid integer, suppliername text,
    purchasedate timestamp, branchid integer,
    subtotalamount numeric, discountamount numeric, taxamount numeric, totalamount numeric,
    amountpaid numeric, balance numeric, paymentstatus text, paymentmethod text,
    genericcashaccountid integer, invoicenumber text, receipturl text, receivedbystaffid integer,
    status text, notes text, createdby text, approvedby text, approvedat timestamp,
    cancelledby text, cancelledat timestamp, cancellationreason text,
    createdat timestamp, updatedat timestamp,
    purchasereversalid integer, reversalnumber text,
    correctspurchaseid integer, correctedbypurchaseid integer,
    productnames text, recognitionpolicy text,
    productids integer[], productnamelist text[]
)
LANGUAGE plpgsql STABLE AS $$
BEGIN
    RETURN QUERY
    SELECT p.genericpurchaseid, p.farmid::text, p.genericsupplierid, s.suppliername::text,
           p.purchasedate, p.branchid,
           p.subtotalamount, p.discountamount, p.taxamount, p.totalamount,
           p.amountpaid, p.balance, p.paymentstatus::text, p.paymentmethod::text,
           p.genericcashaccountid, p.invoicenumber::text, p.receipturl::text, p.receivedbystaffid,
           p.status::text, p.notes::text, p.createdby::text, p.approvedby::text, p.approvedat,
           p.cancelledby::text, p.cancelledat, p.cancellationreason::text,
           p.createdat, p.updatedat,
           p.purchasereversalid, r.reversalnumber,
           p.correctspurchaseid,
           CASE WHEN p.purchasereversalid IS NOT NULL THEN fngenericpurchase_correctedby(p.farmid, p.genericpurchaseid) END,
           pl.names,
           pl.policy,
           pl.ids,
           pl.namelist
    FROM   genericpurchases p
    LEFT   JOIN genericsuppliers s ON s.genericsupplierid = p.genericsupplierid
    LEFT   JOIN genericpurchasereversals r ON r.purchasereversalid = p.purchasereversalid
    LEFT   JOIN LATERAL (
               SELECT string_agg(x.pname, ', ' ORDER BY x.pname, x.pid)          AS names,
                      array_agg(x.pid ORDER BY x.pname, x.pid)                   AS ids,
                      array_agg(x.pname ORDER BY x.pname, x.pid)                 AS namelist,
                      CASE WHEN COUNT(DISTINCT x.policy) > 1 OR bool_or(x.policy = 'MIXED') THEN 'MIXED'
                           ELSE MIN(x.policy) END                                AS policy
               FROM (
                   SELECT i.genericproductid AS pid,
                          COALESCE(MIN(pr.productname), MIN(i.description), 'Item')::text AS pname,
                          (public.fngenericpurchase_linepolicy(p.farmid::text, p.genericpurchaseid,
                               i.genericproductid, MIN(i.recognitionpolicy))).policy AS policy
                   FROM   genericpurchaseitems i
                   LEFT   JOIN genericproducts pr ON pr.genericproductid = i.genericproductid AND pr.farmid = p.farmid
                   WHERE  i.genericpurchaseid = p.genericpurchaseid
                   GROUP  BY i.genericproductid
               ) x
           ) pl ON true
    WHERE  p.farmid = p_farmid AND p.isdeleted = FALSE
       AND (p_status IS NULL OR p.status = p_status)
    ORDER  BY p.purchasedate DESC, p.genericpurchaseid DESC;
END;
$$;

-- ---- details ----------------------------------------------------------------
-- A user column may hold an AspNetUsers id or a typed name: show the name.
CREATE OR REPLACE FUNCTION public.fngeneric_username(p_value text)
RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN p_value IS NULL OR btrim(p_value) = '' THEN NULL ELSE COALESCE(
        (SELECT COALESCE(NULLIF(btrim(COALESCE(u.firstname, '') || ' ' || COALESCE(u.lastname, '')), ''), u.username, u.email)
         FROM aspnetusers u WHERE u.id = p_value LIMIT 1),
        p_value) END;
$$;

CREATE OR REPLACE FUNCTION public.spgenericpurchase_details(p_farmid text, p_purchaseid integer)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE
    p genericpurchases%ROWTYPE;
    v jsonb;
BEGIN
    SELECT * INTO p FROM genericpurchases
    WHERE  genericpurchaseid = p_purchaseid AND farmid = p_farmid AND isdeleted = FALSE;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT jsonb_build_object(
        'genericPurchaseId',    p.genericpurchaseid,
        'purchaseDate',         p.purchasedate,
        'invoiceNumber',        p.invoicenumber,
        'status',               p.status,
        'notes',                p.notes,
        'receiptUrl',           p.receipturl,
        'branchId',             p.branchid,
        'supplier', (SELECT jsonb_build_object(
                         'id', s.genericsupplierid, 'name', s.suppliername, 'type', s.suppliertype,
                         'phone', s.phonenumber, 'email', s.email, 'location', s.location,
                         'address', s.address, 'paymentTermsDays', s.paymenttermsdays)
                     FROM genericsuppliers s WHERE s.genericsupplierid = p.genericsupplierid),
        'subtotalAmount',       p.subtotalamount,
        'discountAmount',       p.discountamount,
        'taxAmount',            p.taxamount,
        'totalAmount',          p.totalamount,
        'amountPaid',           p.amountpaid,
        'balance',              p.balance,
        'paymentStatus',        p.paymentstatus,
        'paymentMethod',        p.paymentmethod,
        'cashAccount', (SELECT jsonb_build_object('id', a.genericcashaccountid, 'name', a.accountname, 'type', a.accounttype)
                        FROM genericcashaccounts a WHERE a.genericcashaccountid = p.genericcashaccountid),
        'receivedBy',  (SELECT jsonb_build_object('id', st.genericstaffid,
                                   'name', btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, '')), 'role', st.role)
                        FROM genericstaff st WHERE st.genericstaffid = p.receivedbystaffid),
        'createdBy',            public.fngeneric_username(p.createdby),
        'createdAt',            p.createdat,
        'updatedAt',            p.updatedat,
        'approvedBy',           public.fngeneric_username(p.approvedby),
        'approvedAt',           p.approvedat,
        'cancelledBy',          public.fngeneric_username(p.cancelledby),
        'cancelledAt',          p.cancelledat,
        'cancellationReason',   p.cancellationreason,
        'expenseId',            p.genericexpenseid,
        'correctsPurchaseId',   p.correctspurchaseid,
        'correctedByPurchaseId', CASE WHEN p.purchasereversalid IS NOT NULL
                                      THEN fngenericpurchase_correctedby(p.farmid, p.genericpurchaseid) END,
        'reversal', (SELECT jsonb_build_object(
                         'id', r.purchasereversalid, 'number', r.reversalnumber, 'businessDate', r.businessdate,
                         'occurredAt', r.occurredat, 'reasonCode', r.reasoncode, 'reason', r.reason,
                         'reversedBy', public.fngeneric_username(r.reversedby),
                         'refunded', r.refunded, 'creditCreated', r.creditcreated, 'stockRemoved', r.stockremoved)
                     FROM genericpurchasereversals r WHERE r.purchasereversalid = p.purchasereversalid),
        'lines', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'genericPurchaseItemId', i.genericpurchaseitemid,
                       'genericProductId',      i.genericproductid,
                       'productName',           pr.productname,
                       'sku',                   pr.sku,
                       'baseUnit',              pr.unitofmeasure,
                       'description',           i.description,
                       'quantity',              i.quantity,
                       'purchaseUnit',          i.purchaseunit,
                       'unitFactor',            i.unitfactor,
                       'baseQuantity',          i.quantity * COALESCE(i.unitfactor, 1),
                       'unitCost',              i.unitcost,
                       'discountAmount',        i.discountamount,
                       'lineTotal',             i.linetotal,
                       'batchNumber',           i.batchnumber,
                       'expiryDate',            i.expirydate,
                       'notes',                 i.notes,
                       'recognitionOverride',   i.recognitionpolicy,
                       'recognitionPolicy',     lp.policy,
                       'recognitionSource',     lp.source,
                       'originalPolicy',        ly.originalpolicy,
                       'deferredCost',          ly.deferredtotal,
                       'remainingQuantity',     ly.remainingqty
                   ) ORDER BY i.genericpurchaseitemid)
            FROM   genericpurchaseitems i
            LEFT   JOIN genericproducts pr ON pr.genericproductid = i.genericproductid AND pr.farmid = p.farmid
            CROSS  JOIN LATERAL public.fngenericpurchase_linepolicy(p.farmid::text, p.genericpurchaseid,
                                    i.genericproductid, i.recognitionpolicy) lp
            LEFT   JOIN LATERAL (
                       SELECT MIN(l.recognitionpolicy) AS originalpolicy,
                              SUM(l.deferredtotalcost) AS deferredtotal,
                              SUM(l.remainingquantity) AS remainingqty
                       FROM   genericcostlayers l
                       WHERE  l.farmid = p.farmid AND l.purchaseid = p.genericpurchaseid
                          AND l.genericproductid = i.genericproductid AND l.sourcetype = 'PurchaseIn'
                       HAVING COUNT(*) > 0
                   ) ly ON true
            WHERE  i.genericpurchaseid = p.genericpurchaseid), '[]'::jsonb),
        'payments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', sp.genericsupplierpaymentid, 'date', sp.paymentdate, 'amount', sp.amount,
                       'method', sp.paymentmethod, 'cashAccount', a.accountname, 'status', sp.status,
                       'referenceNo', sp.referenceno, 'sourceType', sp.sourcetype, 'notes', sp.notes,
                       'reversedAt', sp.reversedat)
                   ORDER BY sp.paymentdate, sp.genericsupplierpaymentid)
            FROM   genericsupplierpayments sp
            LEFT   JOIN genericcashaccounts a ON a.genericcashaccountid = sp.genericcashaccountid
            WHERE  sp.farmid = p.farmid AND sp.linkedpurchaseid = p.genericpurchaseid), '[]'::jsonb),
        'recognitionAdjustments', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'id', ra.genericcostrecognitionadjustmentid, 'reference', ra.reference,
                       'fromPolicy', ra.frompolicy, 'toPolicy', ra.topolicy, 'approach', ra.approach,
                       'effectiveDate', ra.effectivedate, 'amount', ra.amount, 'status', ra.status,
                       'reason', ra.reason, 'createdBy', public.fngeneric_username(ra.createdby),
                       'createdAt', ra.createdat, 'reversedAt', ra.reversedat, 'reversalReason', ra.reversalreason)
                   ORDER BY ra.createdat)
            FROM   genericcostrecognitionadjustments ra
            WHERE  ra.farmid = p.farmid AND ra.purchaseid = p.genericpurchaseid), '[]'::jsonb)
    ) INTO v;
    RETURN v;
END $$;
