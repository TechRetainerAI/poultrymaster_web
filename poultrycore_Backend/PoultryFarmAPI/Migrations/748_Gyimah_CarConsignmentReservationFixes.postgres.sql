-- 748: Car dealership fixes from the tester's report on Sections 11 and 12 (consignment, cancelled reservations).
--  A  Consignment list: what the owner owes us (costs charged to them, before and after the car goes back) and the bill
--  B  The bill to the owner names each cost (one line per cost) instead of "Costs of CNS-0003"
--  C  Reservation list: how a deposit was split (refunded, from which account; retained, on which sale)
--  D  Customer credits: a reservation deposit is listed as "Deposit" with its reservation, not as "Advance"
--  E  The bill to the owner and a retained deposit ask for 0% tax, but that was ignored when the company's tax is on:
--     tax was added on top (the owner was billed more than the cost; retaining a deposit was refused)
-- No money is moved and no saved record is changed. Idempotent. Stops if a function body is not the expected one.

CREATE OR REPLACE FUNCTION pg_temp.patch748(p_fn text, p_old text, p_new text, p_done text) RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v text; o text := replace(p_old, E'\r', ''); n text := replace(p_new, E'\r', '');
BEGIN
    SELECT replace(pg_get_functiondef(p.oid), E'\r', '') INTO v FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = p_fn;
    IF v IS NULL THEN RAISE EXCEPTION '748: % not found', p_fn; END IF;
    IF position(p_done IN v) > 0 THEN RETURN; END IF;
    IF position(o IN v) = 0 THEN RAISE EXCEPTION '748: anchor not found in %: %', p_fn, left(o, 80); END IF;
    EXECUTE replace(v, o, n);
END $f$;

-- ============================================================ A. what the owner owes us
SELECT pg_temp.patch748('spgenericcar_consignment_list',
$o$        'costs', COALESCE((SELECT jsonb_agg($o$,
$n$        -- 748: costs charged to the owner and not yet recovered from a sale or billed
        'ownerCostsDue', COALESCE((SELECT sum(k.amount) FROM genericcarconsignmentcosts k WHERE k.consignmentid = c.consignmentid AND k.chargetoowner AND NOT k.recovered), 0),
        'ownerBill', (SELECT jsonb_build_object('saleId', b.genericsaleid, 'receiptNumber', b.receiptnumber, 'total', b.totalamount, 'balance', COALESCE(b.balance, 0))
                      FROM genericsales b WHERE b.genericsaleid = c.returnchargesaleid AND b.farmid = c.farmid AND b.status = 'Approved' AND NOT COALESCE(b.isdeleted, false)),
        'costs', COALESCE((SELECT jsonb_agg($n$, '''ownerCostsDue''');

-- ============================================================ B + E. the bill to the owner
SELECT pg_temp.patch748('spgenericcar_consignment_return',
$o$            p_notes => 'Costs of consignment ' || c.consignmentnumber || ' charged to the owner on return', p_createdby => p_by,
            p_items => jsonb_build_array(jsonb_build_object('itemtype', 'Service', 'genericserviceid', fngenericcar_service(p_farmid, 'Recovered consignment costs', p_by),
                'description', 'Costs of ' || c.consignmentnumber || ' charged to the owner', 'quantity', 1, 'unitprice', v_rec, 'discountamount', 0, 'unitfactor', 1, 'taxrate', 0)),$o$,
$n$            -- 748: every cost by name, one line each
            p_notes => 'Consignment ' || c.consignmentnumber || ' returned to the owner. Costs charged to them: '
                || (SELECT string_agg(replace(e.description, ' — ' || c.consignmentnumber, ''), ', ' ORDER BY k.consignmentcostid)
                    FROM genericcarconsignmentcosts k JOIN genericexpenses e ON e.genericexpenseid = k.genericexpenseid
                    WHERE k.consignmentid = p_id AND k.chargetoowner AND NOT k.recovered), p_createdby => p_by,
            p_items => (SELECT jsonb_agg(jsonb_build_object('itemtype', 'Service', 'genericserviceid', v_svc,
                    'description', left(replace(e.description, ' — ' || c.consignmentnumber, ''), 200) || ' (' || c.consignmentnumber || ')',
                    'quantity', 1, 'unitprice', k.amount, 'discountamount', 0, 'unitfactor', 1, 'taxmode', 'OverrideRate', 'taxrate', 0) ORDER BY k.consignmentcostid)
                FROM genericcarconsignmentcosts k JOIN genericexpenses e ON e.genericexpenseid = k.genericexpenseid
                WHERE k.consignmentid = p_id AND k.chargetoowner AND NOT k.recovered),$n$, '748: every cost by name');
SELECT pg_temp.patch748('spgenericcar_consignment_return',
$o$v_cust integer; v_sale integer;$o$, $n$v_cust integer; v_sale integer; v_svc integer;$n$, 'v_svc integer');
SELECT pg_temp.patch748('spgenericcar_consignment_return',
$o$        v_sale := spgenericsale_insert($o$,
$n$        v_svc := fngenericcar_service(p_farmid, 'Recovered consignment costs', p_by);
        v_sale := spgenericsale_insert($n$, 'v_svc := fngenericcar_service');
SELECT pg_temp.patch748('spgenericcar_consignment_return',
$o$'saleId', v_sale);$o$,
$n$'saleId', v_sale,
        'receiptNumber', (SELECT receiptnumber FROM genericsales WHERE genericsaleid = v_sale));$n$, '''receiptNumber''');

-- ============================================================ E. a retained deposit
SELECT pg_temp.patch748('spgenericcar_reservation_cancel',
$o$'unitprice', v_retain, 'discountamount', 0, 'unitfactor', 1, 'taxrate', 0)$o$,
$n$'unitprice', v_retain, 'discountamount', 0, 'unitfactor', 1, 'taxmode', 'OverrideRate', 'taxrate', 0)$n$, '''taxmode'', ''OverrideRate''');

-- ============================================================ C. how the deposit was split
SELECT pg_temp.patch748('spgenericcar_reservation_list',
$o$'retainedSaleId', r.retainedsaleid,$o$,
$n$'retainedSaleId', r.retainedsaleid,
        -- 748: the split
        'refundedAmount', COALESCE((SELECT x.amount FROM genericcustomercreditrefunds x WHERE x.genericcustomercreditrefundid = r.refundid AND x.farmid = r.farmid), 0),
        'refundAccount', (SELECT a.accountname FROM genericcustomercreditrefunds x JOIN genericcashaccounts a ON a.genericcashaccountid = x.genericcashaccountid
                          WHERE x.genericcustomercreditrefundid = r.refundid AND x.farmid = r.farmid),
        'retainedAmount', COALESCE((SELECT s.totalamount FROM genericsales s WHERE s.genericsaleid = r.retainedsaleid AND s.farmid = r.farmid AND s.status = 'Approved'), 0),
        'retainedReceipt', (SELECT s.receiptnumber FROM genericsales s WHERE s.genericsaleid = r.retainedsaleid AND s.farmid = r.farmid),$n$, '''refundedAmount''');

-- ============================================================ D. a deposit is called a deposit
-- only how the list reads it: the credit itself is unchanged and is used and refunded as before
SELECT pg_temp.patch748('spgenericcustomercredit_list',
$o$            c."CreditType"::varchar AS ctype,$o$,
$n$            CASE WHEN dep.status IS NOT NULL THEN 'Deposit' ELSE c."CreditType" END::varchar AS ctype,$n$, 'dep.status');
SELECT pg_temp.patch748('spgenericcustomercredit_list',
$o$c."Notes"::text AS notes,$o$,
$n$(c."Notes" || CASE WHEN dep.status = 'Cancelled' AND c."RemainingBalance" > 0 THEN ' · left after ' || dep.reservationnumber || ' was cancelled' ELSE '' END)::text AS notes,$n$, 'was cancelled');
SELECT pg_temp.patch748('spgenericcustomercredit_list',
$o$        LEFT JOIN genericcustomers cust ON cust.genericcustomerid = c."GenericCustomerId"
$o$,
$n$        LEFT JOIN genericcustomers cust ON cust.genericcustomerid = c."GenericCustomerId"
        LEFT JOIN LATERAL (SELECT r.status, r.reservationnumber FROM genericcarreservationpayments rp JOIN genericcarreservations r ON r.reservationid = rp.reservationid
                           WHERE c."ReferenceType" = 'CustomerPayment' AND rp.genericcustomerpaymentid = c."ReferenceId" AND r.farmid = p_farmid LIMIT 1) dep ON true
$n$, 'LATERAL (SELECT r.status');
