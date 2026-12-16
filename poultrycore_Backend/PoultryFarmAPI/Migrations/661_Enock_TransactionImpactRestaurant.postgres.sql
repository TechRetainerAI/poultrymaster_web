-- =============================================================================
-- 661  Transaction Impact Explorer -- RESTAURANT adapter           (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Implements the 656 contract for Restaurant companies:
--   fnti_restaurant_types()                         record types with an impact view
--   fnti_restaurant_impact(farm, type, id, asof)    SETOF ti_effect
--   fnti_restaurant_search(...)                     Explorer page search
-- and two private helpers:
--   fnti_restaurant_typecode(sourcetype)            FA source type -> impact type code
--   fnti_restaurant_fa(farm, keys, dates, ...)      FA legs of keys, one day at a time
--
-- Where each number comes from (never recomputed here):
--   money & profit   Restaurant Financial Activity (fnrestaurantfa_events /
--                    fnrestaurantfa_positions) through fnti_fa_effects. Keys:
--                      Order:<orderid>                 revenue (Completed only)
--                      OrderPayment:<orderpaymentid>   till cash (amount + tip)
--                      OrderRefund:<orderpaymentid>    refund: negative revenue + cash out
--                      OrderPaymentReversal:<orderpaymentid>
--                      CustomerPayment[Reversal]:<customerpaymentid>
--                      Expense:<id>, ExpenseEdit[Reversal]:<revisionid>
--                      StockPurchase[Reversal]:<purchaseid>
--                      StockUse:<drawtype>:<reference>:<drawdate>  (deferred cost drawn)
--                      Payroll:<runid>, OwnerContribution|OwnerDraw[Reversal]:<id>,
--                      LoanReceived[Reversal]:<loanid>, LoanRepayment[Reversal]:<id>,
--                      EmployeeLoanDisbursement|EmployeeLoanReversal:<staffloanid>,
--                      EmployeeLoanRepayment[Reversal]:<repaymentid>
--   stock            restaurantstockmovements / restaurantstockdraws.
--
-- Restaurant facts the explanations must respect (found 2026-12-14):
--   * The ledger's cash rows are dated the day they were POSTED (CURRENT_DATE
--     for till payments, refunds and most reversals), not the record's own
--     date. The FA window is therefore built from the ledger's txndate per key,
--     one day per call -- never a span from the record date to today.
--   * Order revenue excludes tax and tips (subtotal - discount + service charge
--     + delivery fee); the till cash includes them. Both are said explicitly.
--   * A pay-later order paid through a customer payment has an order payment
--     row WITHOUT a ledger row: the cash is on the CustomerPayment key.
--   * Recipe deduction is best-effort: an order with no OrderDeduction movement
--     is unverifiable, not an error. Cancel/refund never restores stock.
--   * Stock bought EXPENSE_WHEN_PURCHASED reached the P&L at purchase; using,
--     wasting or giving it away adds no P&L cost. Only deferred lots post a
--     StockUse cost.
--   * A waste entry's stock movement carries no reference; only its draws do
--     ('Waste #id'). Older waste rows have neither.
--   * fnrestaurantfa_positions books EVERY stock purchase as an Inventory
--     increase, even stock expensed when purchased (that would count its cost
--     twice); the purchase view drops that position for expense-mode lots.
--   * A purchase's / payable expense's amountpaid is only what was paid AT
--     ENTRY; later supplier payments are supplierpaymentallocation rows
--     (module 'restaurant', documenttype Purchase | Expense).
--   * Cash transfers are not in Cash Flow (FA shows them with zero money), so
--     the two legs are read from the transfer record.
--   * Payroll: P&L = gross, cash = net; the difference stayed in the business
--     (loan deductions, other deductions).
--
-- Idempotent. PostgreSQL.
-- =============================================================================

BEGIN;

DO $$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
        FROM   pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE  n.nspname = 'public'
          AND  p.proname IN ('fnti_restaurant_types', 'fnti_restaurant_impact', 'fnti_restaurant_search',
                             'fnti_restaurant_typecode', 'fnti_restaurant_fa')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_restaurant_types()
RETURNS TABLE(type text, label text, resource text, section text)
LANGUAGE sql IMMUTABLE AS $function$
    VALUES
        ('order',            'Order',              'pos',            'Sales'),
        ('customer-payment', 'Customer payment',   'payments',       'Sales'),
        ('expense',          'Expense',            'expenses',       'Expenses'),
        ('purchase',         'Stock purchase',     'inventory',      'Inventory'),
        ('waste',            'Waste entry',        'inventory',      'Inventory'),
        ('internal-use',     'Internal use',       'internal-use',   'Inventory'),
        ('payroll',          'Payroll run',        'payroll',        'Staff'),
        ('employee-loan',    'Staff loan',         'employee-loans', 'Staff'),
        ('supplier-payment', 'Supplier payment',   'supplier-payments', 'Expenses'),
        ('owner-money',      'Owner money',        'owner-money',    'Money'),
        ('loan',             'Loan received',      'loans',          'Money'),
        ('loan-payment',     'Loan repayment',     'loans',          'Money'),
        ('cash-transfer',    'Cash transfer',      'cash-transfers', 'Money')
$function$;

-- -----------------------------------------------------------------------------
-- FA source type -> impact type code, only where the FA source id IS that
-- record's id (OrderPayment's id is an order payment, not an order: kept raw).
CREATE FUNCTION public.fnti_restaurant_typecode(p_sourcetype text)
RETURNS text
LANGUAGE sql IMMUTABLE AS $function$
    SELECT CASE
        WHEN p_sourcetype = 'Order'                                              THEN 'order'
        WHEN p_sourcetype IN ('CustomerPayment', 'CustomerPaymentReversal')      THEN 'customer-payment'
        WHEN p_sourcetype IN ('Expense', 'ExpenseReversal')                      THEN 'expense'
        WHEN p_sourcetype IN ('StockPurchase', 'StockPurchaseReversal')          THEN 'purchase'
        WHEN p_sourcetype = 'Payroll'                                            THEN 'payroll'
        WHEN p_sourcetype IN ('SupplierPayment', 'SupplierPaymentReversal')      THEN 'supplier-payment'
        WHEN p_sourcetype IN ('OwnerContribution', 'OwnerDraw',
                              'OwnerContributionReversal', 'OwnerDrawReversal')  THEN 'owner-money'
        WHEN p_sourcetype IN ('LoanReceived', 'LoanReceivedReversal')            THEN 'loan'
        WHEN p_sourcetype IN ('LoanRepayment', 'LoanRepaymentReversal')          THEN 'loan-payment'
        WHEN p_sourcetype IN ('EmployeeLoanDisbursement', 'EmployeeLoanReversal') THEN 'employee-loan'
        WHEN p_sourcetype = 'CashTransfer'                                       THEN 'cash-transfer'
        ELSE p_sourcetype END
$function$;

-- -----------------------------------------------------------------------------
-- The FA legs of a set of keys. The days read are p_dates plus every day the
-- ledger posted one of the keys, each read alone (a day's report per day), and
-- only days before p_cut. p_cogs turns a StockUse cost into cost of goods sold
-- (an order's ingredients); otherwise it stays an expense.
CREATE FUNCTION public.fnti_restaurant_fa(p_farmid text, p_keys text[], p_dates date[], p_kind text DEFAULT 'direct',
                                          p_rel text DEFAULT 'posting', p_cut timestamp DEFAULT 'infinity',
                                          p_cogs boolean DEFAULT false)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    d date;
BEGIN
    p_keys := COALESCE(p_keys, '{}'::text[]);
    IF cardinality(p_keys) = 0 THEN RETURN; END IF;
    FOR d IN
        SELECT DISTINCT x.d FROM (
            SELECT unnest(COALESCE(p_dates, '{}'::date[])) AS d
            UNION
            SELECT t.txndate FROM restaurantcashtransactions t
            WHERE  t.farmid = p_farmid AND (t.sourcetype || ':' || t.sourceid) = ANY(p_keys)
        ) x
        WHERE x.d IS NOT NULL AND x.d::timestamp < p_cut
        ORDER BY 1
    LOOP
        RETURN QUERY
            SELECT (f).kind, (f).section,
                   CASE WHEN p_cogs AND (f).sourcetype = 'StockUse' AND (f).effect = 'expense' THEN 'cogs' ELSE (f).effect END,
                   (f).label, (f).amount, (f).quantity, (f).unit, (f).direction, (f).effectivedate,
                   public.fnti_restaurant_typecode((f).sourcetype),
                   (f).sourceid,
                   CASE WHEN (f).sourcetype = 'StockUse' THEN 'Stock used' ELSE (f).sourceref END,
                   (f).relationship, (f).verification,
                   CASE WHEN (f).sourcetype = 'StockUse' AND (f).effect = 'expense' THEN 'cost'
                        WHEN (f).sourcetype = 'Payroll' AND (f).effect = 'expense' THEN 'payroll'
                        ELSE (f).sensitivity END,
                   (f).resource, (f).detail, (f).party, (f).status, (f).actor, (f).seq
            FROM   public.fnti_fa_effects('restaurant', p_farmid, d, d, p_keys, p_kind, p_rel) f;
    END LOOP;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_restaurant_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_id    int;
    v_cut   timestamp := COALESCE((p_asof + 1)::timestamp, 'infinity'::timestamp);  -- events strictly before
    r       record;
    x       record;
    v_d     date;
    v_keys  text[];
    v_keys2 text[];
    v_dates date[];
    v_n     numeric;
    v_n2    numeric;
    v_party text;
    v_ref   text;
    v_cnt   int;
    v_mids  int[];
BEGIN
    BEGIN
        v_id := p_id::int;
    EXCEPTION WHEN others THEN
        RETURN;   -- not a Restaurant id: the API answers 404
    END;

    -- =========================================================================
    IF p_type = 'order' THEN
        SELECT o.*, c.name AS custname, (pl.orderid IS NOT NULL) AS ispaylater, pl.duedate AS payduedate
        INTO   r
        FROM   restaurantorders o
        LEFT   JOIN restaurantcustomers c ON c.customerid = o.customerid AND c.farmid = o.farmid
        LEFT   JOIN restaurantorderpaylater pl ON pl.orderid = o.orderid AND pl.farmid = o.farmid
        WHERE  o.orderid = v_id AND o.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.createdat::date;
        v_party := COALESCE(NULLIF(btrim(r.customername), ''), r.custname, 'Walk-in');
        v_ref := 'Order ' || COALESCE(r.ordernumber, '#' || v_id);
        -- revenue exactly as Restaurant FA / P&L counts it
        v_n := COALESCE(r.subtotal, 0) - COALESCE(r.discountamount, 0) + COALESCE(r.servicechargeamount, 0) + COALESCE(r.deliveryfee, 0);

        RETURN NEXT public.fnti_effect('header', 'administrative', 'order', v_ref, r.totalamount, NULL, NULL, 'none',
            r.createdat, 'order', v_id::text, r.ordernumber, 'self', 'verified', NULL, NULL,
            COALESCE(r.ordertype, 'Order') || COALESCE(' · Table ' || r.tablenumber, '')
              || CASE WHEN r.ispaylater THEN ' · Pay later' ELSE '' END
              || COALESCE(' · ' || NULLIF(btrim(COALESCE(r.cancelreason, r.refundreason)), ''), ''),
            v_party, r.status || COALESCE(' / ' || r.paymentstatus, ''), r.createdby);

        -- Money taken AT the order (till payments up to the day it completed);
        -- later till payments are related activity.
        SELECT array_agg('OrderPayment:' || p.orderpaymentid)
                   FILTER (WHERE p.createdat::date <= COALESCE(r.completedat, r.createdat)::date),
               array_agg('OrderPayment:' || p.orderpaymentid)
                   FILTER (WHERE p.createdat::date > COALESCE(r.completedat, r.createdat)::date)
        INTO   v_keys, v_keys2
        FROM   restaurantorderpayments p
        WHERE  p.orderid = v_id AND p.farmid = p_farmid AND p.amount > 0
          AND  EXISTS (SELECT 1 FROM restaurantcashtransactions t WHERE t.farmid = p_farmid
                         AND t.sourcetype = 'OrderPayment' AND t.sourceid = p.orderpaymentid);

        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['Order:' || v_id], ARRAY[v_d]);
        RETURN QUERY
            SELECT f.kind, f.section, f.effect, f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate,
                   f.sourcetype, f.sourceid, f.sourceref, 'payment', f.verification, f.sensitivity, f.resource,
                   'Paid at the till for this order. ' || COALESCE(f.detail, ''), f.party, f.status, f.actor, f.seq
            FROM   public.fnti_restaurant_fa(p_farmid, v_keys, NULL) f;

        IF r.status = 'Completed' THEN
            IF COALESCE(r.taxamount, 0) <> 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'tax_collected', 'Tax on the bill', r.taxamount, NULL, NULL,
                    'increase', r.createdat, 'order', v_id::text, v_ref, 'self', 'derived', p_seq => 12,
                    p_detail => 'Collected for the tax authority: part of what the customer paid, but not revenue, so it is not in Profit & Loss.');
            END IF;
            SELECT COALESCE(SUM(p.tipamount), 0) INTO v_n2 FROM restaurantorderpayments p
            WHERE  p.orderid = v_id AND p.farmid = p_farmid AND p.status = 'Completed' AND p.amount > 0;
            IF v_n2 <> 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'tips', 'Tips', v_n2, NULL, NULL,
                    'increase', r.createdat, 'order', v_id::text, v_ref, 'self', 'derived', p_seq => 13,
                    p_detail => 'Tips came in with the payment and are in the cash received, but they belong to staff and are not revenue.');
            END IF;
        ELSIF r.status IN ('Cancelled', 'Refunded') THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 11,
                p_detail => 'This order is ' || lower(r.status) || ', so Profit & Loss does not count it as revenue in any period.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', r.status,
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Original order value ' || v_n || ' (before tax) is shown from the order record only.'
                         || COALESCE(' Reason: ' || NULLIF(btrim(COALESCE(r.cancelreason, r.refundreason)), ''), ''));
        ELSE
            RETURN NEXT public.fnti_effect('projected', 'financial', 'revenue', 'Food & beverage sales', v_n, NULL, NULL,
                'increase', r.createdat, p_verification => 'projected', p_seq => 10,
                p_detail => 'Counted as revenue when the order is completed (subtotal less discount, plus service charge and delivery; tax excluded).');
        END IF;

        -- Payments that moved no cash account (gift card and similar).
        FOR x IN
            SELECT p.* FROM restaurantorderpayments p
            WHERE  p.orderid = v_id AND p.farmid = p_farmid AND p.amount > 0 AND p.status = 'Completed'
              AND  NOT EXISTS (SELECT 1 FROM restaurantcashtransactions t WHERE t.farmid = p_farmid
                                 AND t.sourcetype = 'OrderPayment' AND t.sourceid = p.orderpaymentid)
              AND  NOT EXISTS (SELECT 1 FROM restaurantcustomerpaymentlines l WHERE l.orderpaymentid = p.orderpaymentid)
              AND  p.createdat < v_cut
        LOOP
            RETURN NEXT public.fnti_effect(CASE WHEN x.createdat::date <= COALESCE(r.completedat, r.createdat)::date THEN 'direct' ELSE 'related' END,
                'financial', 'no_cash', 'Paid by ' || COALESCE(x.paymentmethod, 'other'), x.amount, NULL, NULL, 'none',
                x.createdat, 'OrderPayment', x.orderpaymentid::text, COALESCE(x.reference, 'Payment #' || x.orderpaymentid),
                CASE WHEN x.createdat::date <= COALESCE(r.completedat, r.createdat)::date THEN 'payment' ELSE 'later' END,
                'no_direct', p_actor => x.processedby, p_seq => 33,
                p_detail => 'Settled without moving a cash account (for example a gift card balance), so Cash Flow is unchanged.');
        END LOOP;

        -- Later till payments, refunds, voids, and customer payments that settled it.
        RETURN QUERY
            SELECT f.kind, f.section, f.effect, f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate,
                   f.sourcetype, f.sourceid, f.sourceref, f.relationship, f.verification, f.sensitivity, f.resource,
                   'Paid after the order was closed. ' || COALESCE(f.detail, ''), f.party, f.status, f.actor, 200
            FROM   public.fnti_restaurant_fa(p_farmid, v_keys2, NULL, 'related', 'later', v_cut) f;
        SELECT array_agg('OrderRefund:' || p.orderpaymentid) INTO v_keys
        FROM   restaurantorderpayments p WHERE p.orderid = v_id AND p.farmid = p_farmid AND p.amount < 0;
        RETURN QUERY
            SELECT f.kind, f.section, f.effect, f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate,
                   f.sourcetype, f.sourceid, f.sourceref, f.relationship, f.verification, f.sensitivity, f.resource,
                   'Refund on this order. ' || COALESCE(f.detail, ''), f.party, f.status, f.actor, 210
            FROM   public.fnti_restaurant_fa(p_farmid, v_keys,
                       (SELECT array_agg(p.createdat::date) FROM restaurantorderpayments p
                        WHERE p.orderid = v_id AND p.farmid = p_farmid AND p.amount < 0),
                       'related', 'refund', v_cut) f;
        SELECT array_agg('OrderPaymentReversal:' || p.orderpaymentid) INTO v_keys
        FROM   restaurantorderpayments p WHERE p.orderid = v_id AND p.farmid = p_farmid AND p.status = 'Voided';
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, v_keys, NULL, 'related', 'reversal', v_cut);
        FOR x IN
            SELECT p.*, v.reason AS vreason, v.reversedby AS vby, v.reversedat AS vat
            FROM   restaurantorderpayments p
            LEFT   JOIN restaurantorderpaymentreversals v ON v.orderpaymentid = p.orderpaymentid
            WHERE  p.orderid = v_id AND p.farmid = p_farmid AND p.status = 'Voided'
              AND  COALESCE(v.reversedat, p.createdat) < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Payment voided', x.amount, NULL, NULL, 'decrease',
                COALESCE(x.vat, x.createdat), 'OrderPayment', x.orderpaymentid::text, COALESCE(x.reference, 'Payment #' || x.orderpaymentid),
                'reversal', 'verified', p_actor => x.vby, p_seq => 220,
                p_detail => 'This payment was voided' || COALESCE(': ' || x.vreason, '') || '. The order owes it again.');
        END LOOP;
        FOR x IN
            SELECT cp.customerpaymentid, cp.paymentdate, cp.createdat AS cpat, cp.status AS cpstatus, op.amount, op.createdat
            FROM   restaurantorderpayments op
            JOIN   restaurantcustomerpaymentlines l ON l.orderpaymentid = op.orderpaymentid
            JOIN   restaurantcustomerpayments cp ON cp.customerpaymentid = l.paymentid AND cp.farmid = p_farmid
            WHERE  op.orderid = v_id AND op.farmid = p_farmid AND op.createdat < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Customer payment CP-' || x.customerpaymentid,
                x.amount, NULL, NULL, 'decrease', x.paymentdate::timestamp, 'customer-payment', x.customerpaymentid::text,
                'CP-' || x.customerpaymentid, 'payment', 'verified', p_status => x.cpstatus, p_seq => 205,
                p_detail => 'Part of a customer payment was applied to this pay-later order; the cash is on that payment.');
        END LOOP;

        -- Stock: ingredients deducted by the recipe (best effort, never restored).
        v_cnt := 0;
        FOR x IN
            SELECT m.ingredientid, i.name, i.unit, SUM(m.quantity) AS q, MIN(m.createdat) AS dt
            FROM   restaurantstockmovements m LEFT JOIN restaurantingredients i ON i.ingredientid = m.ingredientid
            WHERE  m.farmid = p_farmid AND m.movementtype = 'OrderDeduction' AND m.reference = 'Order #' || v_id
            GROUP  BY m.ingredientid, i.name, i.unit
        LOOP
            v_cnt := v_cnt + 1;
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(x.name, 'Ingredient #' || x.ingredientid),
                NULL, x.q, x.unit, CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, x.dt, 'order', v_id::text, v_ref,
                'stock', 'verified', p_detail => 'Recipe deduction (stock movement OrderDeduction).', p_seq => 50);
        END LOOP;
        SELECT array_agg(DISTINCT 'StockUse:OrderDeduction:' || COALESCE(d.reference, '') || ':' || d.drawdate),
               array_agg(DISTINCT d.drawdate)
        INTO   v_keys, v_dates
        FROM   restaurantstockdraws d
        WHERE  d.farmid = p_farmid AND d.drawtype = 'OrderDeduction' AND d.reference = 'Order #' || v_id AND d.deferredcost <> 0;
        IF v_keys IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, v_keys, v_dates, 'direct', 'stock', 'infinity', true);
        ELSIF v_cnt > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of ingredients', p_verification => 'no_direct', p_seq => 25,
                p_detail => 'The ingredients came from stock charged to Profit & Loss when it was purchased (expense when purchased), so this order adds no new cost.');
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of ingredients', p_verification => 'no_direct', p_seq => 25,
                p_detail => 'No ingredient cost is charged to this order: nothing was deducted from stock for it.');
        END IF;
        IF v_cnt = 0 AND EXISTS (SELECT 1 FROM restaurantorderitems i WHERE i.orderid = v_id AND i.farmid = p_farmid)
           AND r.status IN ('Completed', 'Served', 'Ready', 'Preparing') THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Recipe deduction',
                p_verification => 'unverifiable', p_seq => 901,
                p_detail => 'No ingredients were deducted for this order. Menu items without a recipe deduct nothing, and a recipe deduction that failed is not retried, so this cannot be checked.');
        END IF;
        IF v_cnt > 0 AND r.status IN ('Cancelled', 'Refunded') THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'no_stock', 'Stock not returned',
                p_verification => 'verified', p_seq => 902,
                p_detail => 'Cancelling or refunding an order does not put its ingredients back into stock.');
        END IF;

        -- Position now (or as of).
        SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'Completed'
                       OR (p.status = 'Voided' AND EXISTS (SELECT 1 FROM restaurantorderpaymentreversals v
                                                           WHERE v.orderpaymentid = p.orderpaymentid AND v.reversedat >= v_cut))), 0)
        INTO   v_n2
        FROM   restaurantorderpayments p
        WHERE  p.orderid = v_id AND p.farmid = p_farmid AND p.createdat < v_cut;
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, GREATEST(v_n2, 0),
            p_seq => 300, p_detail => 'Payments recorded against this order, less refunds (tips excluded).');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', v_party,
            CASE WHEN r.status IN ('Cancelled', 'Refunded') THEN 0 ELSE GREATEST(COALESCE(r.totalamount, 0) - v_n2, 0) END,
            p_direction => CASE WHEN r.status NOT IN ('Cancelled', 'Refunded') AND COALESCE(r.totalamount, 0) - v_n2 > 0 THEN 'increase' ELSE 'none' END,
            p_seq => 301,
            p_detail => CASE WHEN r.ispaylater THEN 'Pay later' || COALESCE(', due ' || r.payduedate, '') || '.' END);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302,
            p_detail => 'Payment status: ' || COALESCE(r.paymentstatus, 'unknown') || '.');

        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.completedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', COALESCE(r.servedby, r.createdby), p_date => r.completedat,
                p_actor => r.servedby, p_detail => 'Completed.', p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'customer-payment' THEN
        SELECT cp.*, c.name AS custname INTO r
        FROM   restaurantcustomerpayments cp LEFT JOIN restaurantcustomers c ON c.customerid = cp.customerid AND c.farmid = cp.farmid
        WHERE  cp.customerpaymentid = v_id AND cp.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'customer-payment', 'CP-' || v_id, r.totalamount, NULL, NULL, 'none',
            r.paymentdate::timestamp, 'customer-payment', v_id::text, COALESCE(r.referenceno, 'CP-' || v_id), 'self', 'verified', NULL, NULL,
            COALESCE(r.paymentmethod, '') || COALESCE(' · ' || r.notes, ''), r.custname, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['CustomerPayment:' || v_id], ARRAY[r.paymentdate]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Collecting what a customer owes is not new revenue: the revenue was counted when the order was completed.');
        FOR x IN
            SELECT op.orderid, op.amount, o.ordernumber, o.status AS ostatus
            FROM   restaurantcustomerpaymentlines l
            JOIN   restaurantorderpayments op ON op.orderpaymentid = l.orderpaymentid
            LEFT   JOIN restaurantorders o ON o.orderid = op.orderid
            WHERE  l.paymentid = v_id AND l.farmid = p_farmid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Order ' || COALESCE(x.ordernumber, '#' || x.orderid),
                x.amount, NULL, NULL, 'decrease', r.paymentdate::timestamp, 'order', x.orderid::text, COALESCE(x.ordernumber, 'Order #' || x.orderid),
                'payment', 'verified', p_status => x.ostatus, p_seq => 200,
                p_detail => 'Applied to this pay-later order, lowering what the customer owes on it.');
        END LOOP;
        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['CustomerPaymentReversal:' || v_id], NULL, 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Payment reversed', r.totalamount, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. The orders it paid are owed again.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'expense' THEN
        SELECT e.*, (p.expenseid IS NOT NULL) AS haspayable, p.amountpaid AS payablepaid, p.duedate AS payabledue INTO r
        FROM   restaurantexpenses e LEFT JOIN restaurantexpensepayables p ON p.expenseid = e.expenseid AND p.farmid = e.farmid
        WHERE  e.expenseid = v_id AND e.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'expense', 'Expense #' || v_id, r.amount, NULL, NULL, 'none',
            r.expensedate::timestamp, 'expense', v_id::text, COALESCE(r.receiptref, 'Expense #' || v_id), 'self', 'verified', NULL, NULL,
            COALESCE(r.categoryname, 'Uncategorised') || COALESCE(' · ' || r.description, ''), r.suppliername,
            COALESCE(r.status, 'Approved'), r.createdby);

        IF COALESCE(r.status, 'Approved') IN ('Draft', 'Pending', 'Submitted') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', COALESCE(r.categoryname, 'Expense'), r.amount, NULL, NULL,
                'increase', r.expensedate::timestamp, p_verification => 'projected', p_seq => 20, p_detail => 'Counted in Profit & Loss once approved.');
            IF COALESCE(r.paymentmethod, '') NOT IN ('Credit', 'NonCash', 'PayLater') THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', COALESCE(r.paymentmethod, 'Cash account'), r.amount, NULL, NULL,
                    'decrease', r.expensedate::timestamp, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31,
                    p_detail => 'Paid on approval, assuming the proposed payment goes through.');
            END IF;
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 15,
                p_detail => 'Rejected: not in Profit & Loss and no money moved.');
        ELSE
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['Expense:' || v_id], ARRAY[r.expensedate]);
            IF NOT EXISTS (SELECT 1 FROM restaurantcashtransactions t WHERE t.farmid = p_farmid AND t.sourcetype = 'Expense' AND t.sourceid = v_id) THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 32,
                    p_detail => 'Nothing was paid when it was recorded: it is owed to the supplier.');
            END IF;
        END IF;

        -- Edits: each one reverses the live payment and posts a new one.
        FOR x IN
            SELECT v.* FROM restaurantexpenserevisions v
            WHERE  v.expenseid = v_id AND v.farmid = p_farmid AND v.editedat < v_cut ORDER BY v.editedat
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Edit #' || x.revisionid,
                x.newamount, NULL, NULL, 'none', x.editedat, NULL, NULL, 'Edit #' || x.revisionid, 'correction', 'verified',
                p_actor => x.editedby, p_seq => 230,
                p_detail => 'Edited: amount ' || COALESCE(x.oldamount::text, '?') || ' → ' || COALESCE(x.newamount::text, '?')
                         || CASE WHEN x.oldexpensedate IS DISTINCT FROM x.newexpensedate THEN ', date ' || x.oldexpensedate || ' → ' || x.newexpensedate ELSE '' END
                         || CASE WHEN x.movedcash THEN '. The original payment was reversed and a new one posted.' ELSE '.' END);
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid,
                ARRAY['ExpenseEditReversal:' || x.revisionid, 'ExpenseEdit:' || x.revisionid], NULL, 'related', 'correction', v_cut);
        END LOOP;

        FOR x IN
            SELECT a.*, sp.paymentdate, sp.referenceno FROM supplierpaymentallocation a
            LEFT   JOIN restaurantsupplierpayments sp ON sp.supplierpaymentid = a.paymentid AND sp.farmid = a.farmid
            WHERE  a.farmid = p_farmid AND a.module = 'restaurant' AND a.documenttype = 'Expense' AND a.documentid = v_id
              AND  COALESCE(sp.paymentdate::timestamp, a.createdat) < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid),
                x.amountapplied, NULL, NULL, 'decrease', COALESCE(x.paymentdate::timestamp, x.createdat), 'SupplierPayment', x.paymentid::text,
                COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid), 'later', 'verified', p_status => x.status, p_seq => 205,
                p_detail => CASE WHEN x.status = 'Posted' THEN 'Paid against this expense; the cash is on the supplier payment.'
                                 ELSE 'Applied, then reversed' || COALESCE(': ' || x.reversalreason, '') || '.' END);
        END LOOP;
        IF r.haspayable AND COALESCE(r.status, 'Approved') NOT IN ('Draft', 'Pending', 'Submitted', 'Rejected') THEN
            SELECT COALESCE(SUM(a.amountapplied), 0) INTO v_n2 FROM supplierpaymentallocation a
            LEFT   JOIN restaurantsupplierpayments sp ON sp.supplierpaymentid = a.paymentid AND sp.farmid = a.farmid
            WHERE  a.farmid = p_farmid AND a.module = 'restaurant' AND a.documenttype = 'Expense' AND a.documentid = v_id
              AND  COALESCE(sp.paymentdate::timestamp, a.createdat) < v_cut
              AND  (a.status = 'Posted' OR a.reversedat >= v_cut);
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, COALESCE(r.payablepaid, 0) + v_n2, p_seq => 300);
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
                GREATEST(r.amount - COALESCE(r.payablepaid, 0) - v_n2, 0), p_seq => 301,
                p_direction => CASE WHEN r.amount - COALESCE(r.payablepaid, 0) - v_n2 > 0 THEN 'increase' ELSE 'none' END,
                p_detail => 'Paid at entry ' || COALESCE(r.payablepaid, 0) || ', by supplier payments ' || v_n2
                         || COALESCE('; due ' || r.payabledue, '') || '.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase' THEN
        SELECT p.*, i.name AS ingname, i.unit AS ingunit INTO r
        FROM   restaurantpurchases p LEFT JOIN restaurantingredients i ON i.ingredientid = p.ingredientid
        WHERE  p.purchaseid = v_id AND p.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase', 'Purchase #' || v_id, r.totalcost, NULL, NULL, 'none',
            r.purchasedate::timestamp, 'purchase', v_id::text, 'Purchase #' || v_id, 'self', 'verified', NULL, NULL,
            COALESCE(r.ingname, 'Stock') || ' · ' || trim_scale(r.quantity) || ' ' || COALESCE(r.unit, r.ingunit, '')
              || CASE WHEN r.costmode = 'EXPENSE_WHEN_PURCHASED' THEN ' · expense when purchased' ELSE ' · expense when used' END,
            r.suppliername, r.status, r.createdby);

        -- Restaurant FA's positions book every purchase as an Inventory increase,
        -- including stock already expensed when purchased; for those the cost is
        -- in the P&L, not held as inventory value, so that position is left out.
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['StockPurchase:' || v_id], ARRAY[r.purchasedate]) f
                     WHERE NOT (r.costmode = 'EXPENSE_WHEN_PURCHASED' AND f.effect = 'position:Inventory');
        IF r.costmode IS DISTINCT FROM 'EXPENSE_WHEN_PURCHASED' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'Held as inventory value: its cost reaches Profit & Loss only as the stock is used (see related activity).');
            -- Financial Activity books the Inventory position only when the purchase moved cash.
            IF COALESCE(r.amountpaid, 0) = 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.ingname, 'Stock'), r.totalcost, NULL, NULL,
                    'increase', r.purchasedate::timestamp, 'purchase', v_id::text, 'Purchase #' || v_id, 'stock', 'verified',
                    p_sensitivity => 'cost', p_seq => 52, p_detail => 'Deferred stock lot added at its cost.');
            END IF;
        END IF;
        IF COALESCE(r.amountpaid, 0) = 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 32,
                p_detail => 'Nothing was paid when it was recorded: the full cost is owed to the supplier.');
        END IF;

        SELECT SUM(m.quantity) INTO v_n FROM restaurantstockmovements m
        WHERE  m.farmid = p_farmid AND m.movementtype = 'PurchaseIn' AND m.reference = 'Purchase #' || v_id;
        RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.ingname, 'Stock'), NULL,
            COALESCE(v_n, r.quantity), COALESCE(r.unit, r.ingunit), 'increase', r.purchasedate::timestamp, 'purchase', v_id::text,
            'Purchase #' || v_id, 'stock', CASE WHEN v_n IS NULL THEN 'partial' ELSE 'verified' END, p_seq => 50,
            p_detail => CASE WHEN v_n IS NULL THEN 'From the purchase record: no PurchaseIn stock movement carries this purchase''s reference.'
                             ELSE 'Stock movement PurchaseIn.' END);

        -- What has been drawn from this lot since.
        FOR x IN
            SELECT d.drawtype, SUM(d.quantity) AS q, SUM(d.deferredcost) AS c, MAX(d.drawdate) AS dt, COUNT(*) AS n
            FROM   restaurantstockdraws d
            WHERE  d.farmid = p_farmid AND d.purchaseid = v_id AND d.drawdate::timestamp < v_cut
            GROUP  BY d.drawtype ORDER BY d.drawtype
        LOOP
            RETURN NEXT public.fnti_effect('related', 'inventory', 'material_consumed', x.drawtype, x.c, x.q, COALESCE(r.unit, r.ingunit),
                CASE WHEN x.q < 0 THEN 'increase' ELSE 'decrease' END, x.dt::timestamp, NULL, NULL, x.n || ' draw(s)', 'stock', 'verified',
                p_sensitivity => 'cost', p_seq => 240,
                p_detail => CASE WHEN r.costmode = 'EXPENSE_WHEN_PURCHASED' THEN 'Taken from this lot; its cost was already charged at purchase.'
                                 ELSE 'Taken from this lot; the cost moved from inventory into Profit & Loss when used.' END);
        END LOOP;

        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['StockPurchaseReversal:' || v_id],
                ARRAY[r.reversedat::date], 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Purchase reversed', r.totalcost, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. What was paid went back to the cash account.');
        END IF;

        SELECT COALESCE(SUM(d.quantity), 0) INTO v_n FROM restaurantstockdraws d
        WHERE  d.farmid = p_farmid AND d.purchaseid = v_id AND d.drawdate::timestamp < v_cut;
        RETURN NEXT public.fnti_effect('position', 'inventory', 'stock_on_hand', COALESCE(r.ingname, 'Stock'), NULL,
            CASE WHEN r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN 0
                 WHEN p_asof IS NULL THEN COALESCE(r.remainingquantity, GREATEST(r.quantity - v_n, 0))
                 ELSE GREATEST(r.quantity - v_n, 0) END,
            COALESCE(r.unit, r.ingunit), p_seq => 300, p_detail => 'Left in this purchase lot.');
        -- Supplier payments applied to it later (supplierpaymentallocation, module restaurant).
        FOR x IN
            SELECT a.*, sp.paymentdate, sp.referenceno FROM supplierpaymentallocation a
            LEFT   JOIN restaurantsupplierpayments sp ON sp.supplierpaymentid = a.paymentid AND sp.farmid = a.farmid
            WHERE  a.farmid = p_farmid AND a.module = 'restaurant' AND a.documenttype = 'Purchase' AND a.documentid = v_id
              AND  COALESCE(sp.paymentdate::timestamp, a.createdat) < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid),
                x.amountapplied, NULL, NULL, 'decrease', COALESCE(x.paymentdate::timestamp, x.createdat), 'SupplierPayment', x.paymentid::text,
                COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid), 'later', 'verified', p_status => x.status, p_seq => 205,
                p_detail => CASE WHEN x.status = 'Posted' THEN 'Paid against this purchase; the cash is on the supplier payment.'
                                 ELSE 'Applied, then reversed' || COALESCE(': ' || x.reversalreason, '') || '.' END);
        END LOOP;
        IF r.status IS DISTINCT FROM 'Reversed' THEN
            SELECT COALESCE(SUM(a.amountapplied), 0) INTO v_n2 FROM supplierpaymentallocation a
            LEFT   JOIN restaurantsupplierpayments sp ON sp.supplierpaymentid = a.paymentid AND sp.farmid = a.farmid
            WHERE  a.farmid = p_farmid AND a.module = 'restaurant' AND a.documenttype = 'Purchase' AND a.documentid = v_id
              AND  COALESCE(sp.paymentdate::timestamp, a.createdat) < v_cut
              AND  (a.status = 'Posted' OR a.reversedat >= v_cut);
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, COALESCE(r.amountpaid, 0) + v_n2, p_seq => 300);
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
                GREATEST(r.totalcost - COALESCE(r.amountpaid, 0) - v_n2, 0), p_seq => 301,
                p_direction => CASE WHEN r.totalcost - COALESCE(r.amountpaid, 0) - v_n2 > 0 THEN 'increase' ELSE 'none' END,
                p_detail => 'Paid at entry ' || COALESCE(r.amountpaid, 0) || ', by supplier payments ' || v_n2
                         || COALESCE('; due ' || r.duedate, '') || '.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversalreason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'waste' THEN
        SELECT w.*, i.name AS ingname, i.unit AS ingunit INTO r
        FROM   restaurantwastelog w LEFT JOIN restaurantingredients i ON i.ingredientid = w.ingredientid
        WHERE  w.wastelogid = v_id AND w.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := 'Waste #' || v_id;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'waste', v_ref, r.costamount, NULL, NULL, 'none',
            r.createdat, 'waste', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.ingname, r.ingredientname, 'Item') || ' · ' || COALESCE(r.reason, '') || COALESCE(' · ' || r.notes, ''),
            NULL, 'Logged', r.loggedby);

        SELECT SUM(d.quantity), COUNT(*) INTO v_n, v_cnt FROM restaurantstockdraws d
        WHERE  d.farmid = p_farmid AND d.drawtype = 'Waste' AND d.reference = v_ref;
        IF v_cnt > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.ingname, r.ingredientname, 'Stock'), NULL, v_n,
                COALESCE(r.unit, r.ingunit), 'decrease', r.createdat, 'waste', v_id::text, v_ref, 'stock', 'verified', p_seq => 50,
                p_detail => 'Drawn from stock lots as waste.');
        ELSIF r.ingredientid IS NOT NULL AND COALESCE(r.quantity, 0) > 0 THEN
            -- The WasteOut movement has no reference: match it by ingredient, quantity and time.
            SELECT COUNT(*) INTO v_cnt FROM restaurantstockmovements m
            WHERE  m.farmid = p_farmid AND m.movementtype = 'WasteOut' AND m.ingredientid = r.ingredientid
              AND  m.quantity = -r.quantity AND m.createdat BETWEEN r.createdat - interval '5 seconds' AND r.createdat + interval '5 seconds';
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.ingname, r.ingredientname, 'Stock'), NULL, r.quantity,
                COALESCE(r.unit, r.ingunit), 'decrease', r.createdat, 'waste', v_id::text, v_ref, 'stock',
                CASE WHEN v_cnt > 0 THEN 'verified' ELSE 'unverifiable' END, p_seq => 50,
                p_detail => CASE WHEN v_cnt > 0 THEN 'Stock movement WasteOut (matched by ingredient, quantity and time).'
                                 ELSE 'From the waste log. No stock movement can be matched to it: it was logged before waste reduced stock.' END);
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'no_stock', 'Stock', p_verification => 'no_direct', p_seq => 50,
                p_detail => 'Logged against a menu item, not a stock ingredient: no stock was reduced.');
        END IF;

        SELECT array_agg(DISTINCT 'StockUse:Waste:' || v_ref || ':' || d.drawdate), array_agg(DISTINCT d.drawdate)
        INTO   v_keys, v_dates
        FROM   restaurantstockdraws d
        WHERE  d.farmid = p_farmid AND d.drawtype = 'Waste' AND d.reference = v_ref AND d.deferredcost <> 0;
        IF v_keys IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, v_keys, v_dates, 'direct', 'stock');
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'No new cost: stock bought as expense-when-purchased was charged when it was bought. The logged cost of '
                         || COALESCE(r.costamount, 0) || ' is for waste reporting only.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 32,
            p_detail => 'Waste moves no money.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.loggedby, p_date => r.createdat, p_actor => r.loggedby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'internal-use' THEN
        SELECT u.* INTO r FROM restaurantinternalusage u WHERE u.internalusageid = v_id AND u.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.referenceno, 'IU #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'internal-use', v_ref, r.totalcostvalue, NULL, NULL, 'none',
            r.usagedate::timestamp, 'internal-use', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.category, '') || COALESCE(' · ' || r.reason, ''), r.recipientname, r.status, r.createdby);

        IF r.status IN ('Posted', 'Reversed') THEN
            FOR x IN
                SELECT s.ingredientid, i.name, i.unit, SUM(s.quantity) AS q
                FROM   restaurantinternalusagestock s LEFT JOIN restaurantingredients i ON i.ingredientid = s.ingredientid
                WHERE  s.internalusageid = v_id AND s.farmid = p_farmid
                GROUP  BY s.ingredientid, i.name, i.unit
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(x.name, 'Ingredient #' || x.ingredientid), NULL,
                    x.q, x.unit, 'decrease', r.usagedate::timestamp, 'internal-use', v_id::text, v_ref, 'stock', 'verified', p_seq => 50,
                    p_detail => 'Stock movement InternalUse.');
            END LOOP;
            SELECT array_agg(s.stockmovementid) INTO v_mids FROM restaurantinternalusagestock s
            WHERE  s.internalusageid = v_id AND s.farmid = p_farmid;
            SELECT array_agg(DISTINCT 'StockUse:InternalUse:' || COALESCE(d.reference, '') || ':' || d.drawdate), array_agg(DISTINCT d.drawdate)
            INTO   v_keys, v_dates
            FROM   restaurantstockdraws d
            WHERE  d.farmid = p_farmid AND d.drawtype = 'InternalUse' AND d.stockmovementid = ANY(COALESCE(v_mids, '{}'::int[])) AND d.deferredcost <> 0;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, v_keys, v_dates, 'direct', 'stock');
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                    p_detail => 'No new cost: the stock was charged to Profit & Loss when it was bought (expense when purchased). The cost value '
                             || COALESCE(r.totalcostvalue, 0) || ' is recorded for reporting only.');
            END IF;
        ELSIF r.status IN ('Draft', 'Pending', 'Submitted') THEN
            FOR x IN
                SELECT n.ingredientid, i.name, i.unit, SUM(n.qty) AS q
                FROM   public.fnrestaurant_internalusage_needs(v_id, p_farmid) n LEFT JOIN restaurantingredients i ON i.ingredientid = n.ingredientid
                WHERE  n.qty > 0
                GROUP  BY n.ingredientid, i.name, i.unit
            LOOP
                RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', COALESCE(x.name, 'Ingredient #' || x.ingredientid), NULL,
                    x.q, x.unit, 'decrease', r.usagedate::timestamp, p_verification => 'projected', p_seq => 50,
                    p_detail => 'Leaves stock when this record is posted.');
            END LOOP;
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 32,
            p_detail => 'Internal use moves no money.');

        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            SELECT array_agg(DISTINCT 'StockUse:InternalUseReversal:' || COALESCE(d.reference, '') || ':' || d.drawdate), array_agg(DISTINCT d.drawdate)
            INTO   v_keys, v_dates
            FROM   restaurantstockdraws d
            JOIN   restaurantinternalusagestock s ON s.reversalmovementid = d.stockmovementid
            WHERE  s.internalusageid = v_id AND d.farmid = p_farmid AND d.drawtype = 'InternalUseReversal' AND d.deferredcost <> 0;
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, v_keys, v_dates, 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Internal use reversed', r.totalcostvalue, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. The stock went back.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.postedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat, p_actor => r.postedby,
                p_detail => 'Posted.', p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'payroll' THEN
        SELECT pr.* INTO r FROM restaurantpayrollruns pr WHERE pr.payrollrunid = v_id AND pr.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'payroll', 'Payroll ' || COALESCE(r.runnumber, '#' || v_id), r.totalgross,
            NULL, NULL, 'none', r.paydate::timestamp, 'payroll', v_id::text, r.runnumber, 'self', 'verified', 'payroll', NULL,
            r.periodstart || ' to ' || r.periodend, NULL, r.status, r.createdby);
        IF r.status = 'Paid' THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['Payroll:' || v_id], ARRAY[r.paydate]);
            IF COALESCE(r.totalgross, 0) - COALESCE(r.totalnet, 0) <> 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'deductions', 'Kept back from pay', r.totalgross - r.totalnet, NULL, NULL,
                    'none', r.paydate::timestamp, 'payroll', v_id::text, r.runnumber, 'self', 'derived', 'payroll', p_seq => 33,
                    p_detail => 'Gross pay is the cost; only net pay left the cash account. The difference (staff loan repayments '
                             || COALESCE(r.totalloandeductions, 0) || ', other deductions) stayed in the business.');
            END IF;
        ELSIF r.status = 'Cancelled' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Staff wages', p_verification => 'no_direct', p_seq => 15,
                p_detail => 'Cancelled' || COALESCE(': ' || r.cancelreason, '') || '. Not in Profit & Loss; no money moved.');
        ELSE
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', 'Staff wages (payroll)', r.totalgross, NULL, NULL, 'increase',
                r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 20,
                p_detail => 'Counted in Profit & Loss (gross pay) when the run is paid.');
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.totalnet, NULL, NULL, 'decrease',
                r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31,
                p_detail => 'Net pay leaves the cash account when the run is marked paid.');
        END IF;
        FOR x IN
            SELECT sr.*, sl.loannumber, sl.staffname FROM restaurantstaffloanrepayments sr
            LEFT   JOIN restaurantstaffloans sl ON sl.staffloanid = sr.staffloanid
            WHERE  sr.payrollrunid = v_id AND sr.farmid = p_farmid AND sr.repaymentdate::timestamp < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                COALESCE(x.staffname, 'Staff') || ' · ' || COALESCE(x.loannumber, 'loan #' || x.staffloanid), x.amount, NULL, NULL, 'decrease',
                x.repaymentdate::timestamp, 'employee-loan', x.staffloanid::text, COALESCE(x.loannumber, 'Loan #' || x.staffloanid),
                'payment', 'verified', 'payroll', p_status => x.status, p_seq => 200,
                p_detail => 'Deducted from pay to repay a staff loan.');
        END LOOP;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat::timestamp, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.paidat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'paid', r.paidby, p_date => r.paidat::timestamp, p_actor => r.paidby, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'employee-loan' THEN
        SELECT sl.* INTO r FROM restaurantstaffloans sl WHERE sl.staffloanid = v_id AND sl.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'employee-loan', COALESCE(r.loannumber, 'Staff loan #' || v_id), r.principalamount,
            NULL, NULL, 'none', r.disbursementdate::timestamp, 'employee-loan', v_id::text, r.loannumber, 'self', 'verified', NULL, NULL,
            COALESCE(r.loantype, 'Loan') || ' · repaid by ' || COALESCE(r.repaymentmethod, '?'), r.staffname, r.status, r.createdby);
        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.principalamount, NULL, NULL, 'decrease',
                COALESCE(r.disbursementdate::timestamp, r.createdat::timestamp), p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31,
                p_detail => 'Paid out when the loan is disbursed (a payroll-advance loan may be paid through payroll instead).');
        ELSE
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['EmployeeLoanDisbursement:' || v_id], ARRAY[r.disbursementdate]);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Money lent to staff is owed back, so it is not a cost. Only interest charged on it reaches Profit & Loss (as income).');
        SELECT array_agg('EmployeeLoanRepayment:' || sr.repaymentid) INTO v_keys
        FROM   restaurantstaffloanrepayments sr WHERE sr.staffloanid = v_id AND sr.farmid = p_farmid;
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, v_keys,
            (SELECT array_agg(sr.repaymentdate) FROM restaurantstaffloanrepayments sr WHERE sr.staffloanid = v_id AND sr.farmid = p_farmid),
            'related', 'later', v_cut);
        FOR x IN
            SELECT sr.* FROM restaurantstaffloanrepayments sr
            WHERE  sr.staffloanid = v_id AND sr.farmid = p_farmid AND sr.payrollrunid IS NOT NULL AND sr.repaymentdate::timestamp < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Deducted from payroll', x.amount, NULL, NULL, 'decrease',
                x.repaymentdate::timestamp, 'payroll', x.payrollrunid::text, 'Payroll #' || x.payrollrunid, 'later', 'verified', 'payroll',
                p_status => x.status, p_seq => 201, p_detail => 'Repaid from wages: no cash moved, the payroll paid less net.');
        END LOOP;
        IF COALESCE(r.reversalcashtxnid, 0) <> 0 THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['EmployeeLoanReversal:' || v_id], NULL, 'related', 'reversal', v_cut);
        END IF;
        SELECT COALESCE(SUM(sr.amount), 0) INTO v_n FROM restaurantstaffloanrepayments sr
        WHERE  sr.staffloanid = v_id AND sr.farmid = p_farmid AND sr.status = 'Posted' AND sr.repaymentdate::timestamp < v_cut;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.staffname, 'Staff'),
            CASE WHEN p_asof IS NULL THEN COALESCE(r.outstandingbalance, 0) ELSE GREATEST(COALESCE(r.totalrepayable, r.principalamount) - v_n, 0) END,
            p_seq => 301, p_detail => 'Still owed by the staff member.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, v_n, p_seq => 300);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'supplier-payment' THEN
        -- A payment to a supplier settles bills already on the books: cash out
        -- only. Its profit effect belongs to the expense or purchase it paid.
        SELECT sp.*, s.name::text AS suppliername INTO r
        FROM   restaurantsupplierpayments sp LEFT JOIN restaurantsuppliers s ON s.restaurantsupplierid = sp.supplierid
        WHERE  sp.supplierpaymentid = v_id AND sp.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(NULLIF(btrim(r.referenceno), ''), 'Supplier payment #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'supplier-payment', v_ref, r.totalamount,
            NULL, NULL, 'none', r.paymentdate, 'supplier-payment', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.sourcetype, 'Payment') || COALESCE(' · ' || r.paymentmethod, ''), r.suppliername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['SupplierPayment:' || v_id], ARRAY[r.paymentdate::date]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Paying a supplier is not a new expense: the bill or purchase it settles already carries the cost.');
        FOR x IN
            SELECT a.* FROM supplierpaymentallocation a
            WHERE  a.module = 'restaurant' AND a.farmid = p_farmid AND a.paymentid = v_id
            ORDER  BY a.allocationid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial',
                CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'payment_allocation' END,
                x.documenttype || ' #' || x.documentid, x.amountapplied, NULL, NULL, 'none', x.createdat,
                CASE x.documenttype WHEN 'Purchase' THEN 'purchase' WHEN 'Expense' THEN 'expense' ELSE x.documenttype END,
                x.documentid::text, x.documenttype || ' #' || x.documentid, 'allocation', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'This much of the payment settled that bill.');
        END LOOP;
        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['SupplierPaymentReversal:' || v_id], NULL, 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.totalamount, NULL, NULL, 'decrease', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN 'Reversed' ELSE COALESCE(r.status, 'Posted') END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'owner-money' THEN
        SELECT o.* INTO r FROM restaurantownermoney o WHERE o.ownermoneyid = v_id AND o.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := CASE WHEN r.entrytype = 'Contribution' THEN 'OwnerContribution' ELSE 'OwnerDraw' END;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'owner-money', COALESCE(r.entrynumber, 'Owner money #' || v_id), r.amount,
            NULL, NULL, 'none', r.entrydate::timestamp, 'owner-money', v_id::text, r.entrynumber, 'self', 'verified', NULL, NULL,
            r.entrytype || COALESCE(' · ' || r.notes, ''), r.ownername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY[v_ref || ':' || v_id], ARRAY[r.entrydate]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue / expense', p_verification => 'no_direct', p_seq => 15,
            p_detail => CASE WHEN r.entrytype = 'Contribution' THEN 'Money the owner put in is owner''s capital, not sales revenue.'
                             ELSE 'An owner taking money out is a drawing, not an operating expense.' END);
        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY[v_ref || 'Reversal:' || v_id], NULL, 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.amount, NULL, NULL, 'decrease', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'loan' THEN
        SELECT l.* INTO r FROM restaurantloans l WHERE l.loanid = v_id AND l.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan', COALESCE(r.loannumber, 'Loan #' || v_id), r.amountreceived,
            NULL, NULL, 'none', r.loandate::timestamp, 'loan', v_id::text, r.loannumber, 'self', 'verified', NULL, NULL,
            'Principal ' || r.principal || COALESCE(' · due ' || r.duedate, ''), r.lendername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['LoanReceived:' || v_id], ARRAY[r.loandate]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Borrowed money must be paid back, so it is not revenue. Only interest and fees on repayments are costs.');
        FOR x IN
            SELECT lp.* FROM restaurantloanpayments lp
            WHERE  lp.loanid = v_id AND lp.farmid = p_farmid AND lp.paymentdate::timestamp < v_cut ORDER BY lp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', 'Repayment #' || x.loanpaymentid,
                COALESCE(x.principalamount, 0) + COALESCE(x.interestamount, 0) + COALESCE(x.feeamount, 0), NULL, NULL, 'decrease',
                x.paymentdate::timestamp, 'loan-payment', x.loanpaymentid::text, 'Repayment #' || x.loanpaymentid, 'later', 'verified',
                'bank', p_status => x.status, p_seq => 200,
                p_detail => 'Principal ' || COALESCE(x.principalamount, 0) || ', interest ' || COALESCE(x.interestamount, 0) || ', fees ' || COALESCE(x.feeamount, 0) || '.');
        END LOOP;
        IF r.cancelledat IS NOT NULL AND r.cancelledat < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['LoanReceivedReversal:' || v_id], NULL, 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Loan cancelled', r.amountreceived, NULL, NULL, 'decrease',
                r.cancelledat, p_relationship => 'reversal', p_actor => r.cancelledby, p_seq => 220, p_detail => r.cancelreason);
        END IF;
        SELECT COALESCE(SUM(lp.principalamount), 0) INTO v_n FROM restaurantloanpayments lp
        WHERE  lp.loanid = v_id AND lp.farmid = p_farmid AND lp.status = 'Posted' AND lp.paymentdate::timestamp < v_cut;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.lendername, 'Lender'),
            CASE WHEN r.cancelledat IS NOT NULL AND r.cancelledat < v_cut THEN 0
                 WHEN p_asof IS NULL THEN COALESCE(r.outstandingprincipal, GREATEST(r.principal - v_n, 0))
                 ELSE GREATEST(r.principal - v_n, 0) END,
            p_seq => 301, p_detail => 'Principal still owed.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'loan-payment' THEN
        SELECT lp.*, l.loannumber, l.lendername INTO r
        FROM   restaurantloanpayments lp JOIN restaurantloans l ON l.loanid = lp.loanid
        WHERE  lp.loanpaymentid = v_id AND lp.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan-payment', 'Repayment #' || v_id,
            COALESCE(r.principalamount, 0) + COALESCE(r.interestamount, 0) + COALESCE(r.feeamount, 0), NULL, NULL, 'none',
            r.paymentdate::timestamp, 'loan-payment', v_id::text, 'Repayment #' || v_id, 'self', 'verified', NULL, NULL,
            'On ' || COALESCE(r.loannumber, 'loan #' || r.loanid) || COALESCE(' · ' || r.notes, ''), r.lendername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['LoanRepayment:' || v_id], ARRAY[r.paymentdate]);
        IF COALESCE(r.principalamount, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Principal', r.principalamount, NULL, NULL, 'none',
                r.paymentdate::timestamp, p_verification => 'no_direct', p_seq => 22,
                p_detail => 'Paying back principal lowers the debt; it is not an expense. Only interest and fees are.');
        END IF;
        RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', COALESCE(r.loannumber, 'Loan #' || r.loanid),
            r.principalamount, NULL, NULL, 'decrease', r.paymentdate::timestamp, 'loan', r.loanid::text, r.loannumber, 'payment', 'verified',
            p_seq => 200, p_detail => 'The loan this repayment reduces.');
        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_restaurant_fa(p_farmid, ARRAY['LoanRepaymentReversal:' || v_id], NULL, 'related', 'reversal', v_cut);
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Repayment reversed',
                COALESCE(r.principalamount, 0) + COALESCE(r.interestamount, 0) + COALESCE(r.feeamount, 0), NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'cash-transfer' THEN
        SELECT t.*, fa.name AS fromname, ta.name AS toname INTO r
        FROM   restaurantcashtransfers t
        LEFT   JOIN restaurantcashaccounts fa ON fa.cashaccountid = t.fromaccountid
        LEFT   JOIN restaurantcashaccounts ta ON ta.cashaccountid = t.toaccountid
        WHERE  t.transferid = v_id AND t.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'cash-transfer', COALESCE(r.transfernumber, 'Transfer #' || v_id), r.amount,
            NULL, NULL, 'none', r.transferdate::timestamp, 'cash-transfer', v_id::text, r.transfernumber, 'self', 'verified', NULL, NULL,
            COALESCE(r.fromname, '?') || ' → ' || COALESCE(r.toname, '?') || COALESCE(' · ' || r.notes, ''), NULL, r.status, r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
            'decrease', r.transferdate::timestamp, p_sensitivity => 'bank', p_seq => 31, p_detail => 'From the transfer record.');
        RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
            'increase', r.transferdate::timestamp, p_sensitivity => 'bank', p_seq => 30, p_detail => 'From the transfer record.');
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Company cash', p_verification => 'no_direct', p_seq => 32,
            p_detail => 'Moving money between your own accounts changes no company total: net cash movement is zero and profit is unchanged.');
        IF r.status = 'Reversed' AND COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Transfer reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. The money went back from '
                         || COALESCE(r.toname, 'the receiving account') || ' to ' || COALESCE(r.fromname, 'the sending account') || '.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    RETURN;   -- unknown type: 404
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_restaurant_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                              p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH allrows AS (
        SELECT 'order'::text AS type, o.orderid::text AS id, COALESCE(o.ordernumber, 'Order #' || o.orderid)::text AS reference,
               o.createdat AS bd, (COALESCE(o.ordertype, '') || COALESCE(' · Table ' || o.tablenumber, ''))::text AS description,
               COALESCE(NULLIF(btrim(o.customername), ''), c.name)::text AS party, o.totalamount AS amount, o.status::text AS status
        FROM   restaurantorders o LEFT JOIN restaurantcustomers c ON c.customerid = o.customerid AND c.farmid = o.farmid
        WHERE  o.farmid = p_farmid AND 'order' = ANY(p_types)
        UNION ALL
        SELECT 'customer-payment', cp.customerpaymentid::text, COALESCE(cp.referenceno, 'CP-' || cp.customerpaymentid), cp.paymentdate::timestamp,
               cp.paymentmethod, c.name, cp.totalamount, cp.status
        FROM   restaurantcustomerpayments cp LEFT JOIN restaurantcustomers c ON c.customerid = cp.customerid AND c.farmid = cp.farmid
        WHERE  cp.farmid = p_farmid AND 'customer-payment' = ANY(p_types)
        UNION ALL
        SELECT 'expense', e.expenseid::text, 'Expense #' || e.expenseid, e.expensedate::timestamp,
               COALESCE(e.categoryname, '') || COALESCE(' · ' || e.description, ''), e.suppliername, e.amount, COALESCE(e.status, 'Approved')
        FROM   restaurantexpenses e WHERE e.farmid = p_farmid AND 'expense' = ANY(p_types)
        UNION ALL
        SELECT 'purchase', p.purchaseid::text, 'Purchase #' || p.purchaseid, p.purchasedate::timestamp,
               COALESCE(i.name, 'Stock') || ' · ' || trim_scale(p.quantity) || ' ' || COALESCE(p.unit, ''), p.suppliername, p.totalcost, p.status
        FROM   restaurantpurchases p LEFT JOIN restaurantingredients i ON i.ingredientid = p.ingredientid
        WHERE  p.farmid = p_farmid AND 'purchase' = ANY(p_types)
        UNION ALL
        SELECT 'waste', w.wastelogid::text, 'Waste #' || w.wastelogid, w.createdat,
               COALESCE(i.name, w.ingredientname, 'Item') || ' · ' || COALESCE(w.reason, ''), NULL, w.costamount, 'Logged'
        FROM   restaurantwastelog w LEFT JOIN restaurantingredients i ON i.ingredientid = w.ingredientid
        WHERE  w.farmid = p_farmid AND 'waste' = ANY(p_types)
        UNION ALL
        SELECT 'internal-use', u.internalusageid::text, COALESCE(u.referenceno, 'IU #' || u.internalusageid), u.usagedate::timestamp,
               COALESCE(u.category, '') || COALESCE(' · ' || u.reason, ''), u.recipientname, u.totalcostvalue, u.status
        FROM   restaurantinternalusage u WHERE u.farmid = p_farmid AND 'internal-use' = ANY(p_types)
        UNION ALL
        SELECT 'payroll', pr.payrollrunid::text, COALESCE(pr.runnumber, 'Payroll #' || pr.payrollrunid), pr.paydate::timestamp,
               pr.periodstart || ' to ' || pr.periodend, NULL, pr.totalgross, pr.status
        FROM   restaurantpayrollruns pr WHERE pr.farmid = p_farmid AND 'payroll' = ANY(p_types)
        UNION ALL
        SELECT 'employee-loan', sl.staffloanid::text, COALESCE(sl.loannumber, 'Staff loan #' || sl.staffloanid), sl.disbursementdate::timestamp,
               sl.loantype, sl.staffname, sl.principalamount, sl.status
        FROM   restaurantstaffloans sl WHERE sl.farmid = p_farmid AND 'employee-loan' = ANY(p_types)
        UNION ALL
        SELECT 'supplier-payment', sp.supplierpaymentid::text, COALESCE(NULLIF(btrim(sp.referenceno), ''), 'Supplier payment #' || sp.supplierpaymentid),
               sp.paymentdate, COALESCE(sp.sourcetype, 'Payment') || COALESCE(' · ' || sp.paymentmethod, ''), s.name::text, sp.totalamount,
               COALESCE(sp.status, 'Posted')
        FROM   restaurantsupplierpayments sp LEFT JOIN restaurantsuppliers s ON s.restaurantsupplierid = sp.supplierid
        WHERE  sp.farmid = p_farmid AND 'supplier-payment' = ANY(p_types)
        UNION ALL
        SELECT 'owner-money', o.ownermoneyid::text, COALESCE(o.entrynumber, 'Owner money #' || o.ownermoneyid), o.entrydate::timestamp,
               o.entrytype, o.ownername, o.amount, o.status
        FROM   restaurantownermoney o WHERE o.farmid = p_farmid AND 'owner-money' = ANY(p_types)
        UNION ALL
        SELECT 'loan', l.loanid::text, COALESCE(l.loannumber, 'Loan #' || l.loanid), l.loandate::timestamp, l.notes, l.lendername,
               l.amountreceived, l.status
        FROM   restaurantloans l WHERE l.farmid = p_farmid AND 'loan' = ANY(p_types)
        UNION ALL
        SELECT 'loan-payment', lp.loanpaymentid::text, 'Repayment #' || lp.loanpaymentid, lp.paymentdate::timestamp,
               'On ' || COALESCE(l.loannumber, 'loan #' || l.loanid), l.lendername,
               COALESCE(lp.principalamount, 0) + COALESCE(lp.interestamount, 0) + COALESCE(lp.feeamount, 0), lp.status
        FROM   restaurantloanpayments lp JOIN restaurantloans l ON l.loanid = lp.loanid
        WHERE  lp.farmid = p_farmid AND 'loan-payment' = ANY(p_types)
        UNION ALL
        SELECT 'cash-transfer', t.transferid::text, COALESCE(t.transfernumber, 'Transfer #' || t.transferid), t.transferdate::timestamp,
               t.notes, NULL, t.amount, t.status
        FROM   restaurantcashtransfers t WHERE t.farmid = p_farmid AND 'cash-transfer' = ANY(p_types)
    ), f AS (
        SELECT * FROM allrows a
        WHERE  (p_from IS NULL OR a.bd >= p_from::timestamp)
          AND  (p_to IS NULL OR a.bd < (p_to + 1)::timestamp)
          AND  (p_status IS NULL OR a.status ILIKE p_status || '%')
          AND  (p_q IS NULL OR a.reference ILIKE '%' || p_q || '%' OR a.description ILIKE '%' || p_q || '%'
                OR a.party ILIKE '%' || p_q || '%' OR a.id = p_q)
    )
    SELECT f.type, f.id, f.reference, f.bd, f.description, f.party, f.amount, f.status, COUNT(*) OVER ()
    FROM   f ORDER BY f.bd DESC NULLS LAST, f.type, f.id DESC
    LIMIT  GREATEST(p_limit, 1) OFFSET GREATEST(p_offset, 0);
$function$;

COMMENT ON FUNCTION public.fnti_restaurant_impact(text, text, text, date) IS
    '661: Transaction Impact adapter for Restaurant. Read-only; money and profit come from Restaurant Financial Activity.';

COMMIT;
