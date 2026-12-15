-- =============================================================================
-- 660  Transaction Impact Explorer -- HOTEL adapter                (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Implements the 656 contract for Hotel companies:
--   fnti_hotel_types()                         record types with an impact view
--   fnti_hotel_impact(farm, type, id, asof)    SETOF ti_effect
--   fnti_hotel_search(...)                     Explorer page search
--   fnti_hotel_fa(...)                         internal: 656's fnti_fa_effects with
--                                              Hotel source types renamed to the
--                                              type codes above (so "View impact"
--                                              can chain from a related row)
--
-- Where each number comes from (never recomputed here):
--   money & profit   Hotel Financial Activity (fnhotelfa_events / _positions),
--                    i.e. sphotelcashflow_detail + the P&L selections. Its keys
--                    are <rowsource>:<sourcerowid>, and a record's revenue or
--                    expense leg shares the key of its cash leg:
--                      GuestPayment:N  GuestPaymentVoid:N  CustomerPayment:N
--                      CustomerPaymentReversal:N  RestaurantOrder:N
--                      RestaurantOrderReversal:N  DepositIn:N  DepositOut:N
--                      Expense:N  ExpenseReversal:N  SupplyPurchase:N
--                      SupplyPurchaseReversal:N  SupplierPayment:N
--                      SupplierPaymentReversal:N  Payroll:N  LoanDisbursed:N
--                      LoanReversed:N  LoanRepaid:<repaymentid>
--                      LoanRepayReversed:<repaymentid>  OwnerMoney:N
--                      OwnerMoneyReversal:N  FinancingLoan:N
--                      FinancingLoanCancelled:N  FinancingLoanPayment:N
--                      FinancingLoanPaymentReversal:N  CashTransfer:N
--                      SupplyUse:<drawtype>:<reference>:<drawdate>  (no id)
--   stock            hotelsupplypurchases (the lot), hotelsupplydraws (what
--                    was drawn from it), hotelinternalusagestock.
--   operations       the record itself (nights, stay charges, order lines ...).
--
-- Hotel facts the explanations must respect (found 2026-12-14):
--   * Room revenue is CASH BASIS: Hotel P&L counts a guest payment as Room
--     Revenue on its payment date. A booking, its stay charges and its invoice
--     post nothing to the P&L or cash. A booking's story therefore shows its
--     payments as related activity and says the booking itself posted nothing.
--   * A voided guest payment drops out of the P&L entirely (the revenue arm
--     reads Posted only) while its original cash-in stays on its day and a
--     GuestPaymentVoid cash-out is added: the original revenue is shown from
--     the record, flagged as a historical gap, never as a zero.
--   * A restaurant order is revenue only when it was settled for cash
--     (cashtransactionid). A Room Charge order goes onto the guest bill and
--     becomes revenue when the guest pays. No cost of goods is charged to an
--     order.
--   * An expense is in the P&L only while Approved/Paid; a Credit expense moves
--     no cash (the supplier is owed). Cancelling an approved expense removes
--     its P&L leg and books an ExpenseReversal cash-in.
--   * Payroll is in the P&L (gross) and cash (net) only once the run is PAID.
--   * Supplies bought EXPENSE_WHEN_PURCHASED are a P&L expense on purchase;
--     deferred supplies are stock value and are charged when drawn (SupplyUse).
--   * Cash transfers are not in Hotel Cash Flow; their legs are read from the
--     transfer record and net to zero.
--   * The shared payments page identifies a hotel payment by its payment GROUP
--     (uuid): one group can hold guest payments and account-customer payments.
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
          AND  p.proname IN ('fnti_hotel_types', 'fnti_hotel_impact', 'fnti_hotel_search', 'fnti_hotel_fa')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_hotel_types()
RETURNS TABLE(type text, label text, resource text, section text)
LANGUAGE sql IMMUTABLE AS $function$
    VALUES
        ('booking',           'Booking',                   'bookings',           'Sales'),
        ('guest-payment',     'Guest payment',             'payments',           'Sales'),
        ('customer-payment',  'Account customer payment',  'payments',           'Sales'),
        ('deposit',           'Guest deposit',             'bookings',           'Sales'),
        ('restaurant-order',  'Restaurant order',          'restaurant',         'Sales'),
        ('expense',           'Expense',                   'expenses',           'Expenses'),
        ('purchase',          'Supply purchase',           'inventory',          'Inventory'),
        ('supplier-payment',  'Supplier payment',          'supplier-payments',  'Expenses'),
        ('internal-use',      'Internal use',              'internal-use',       'Inventory'),
        ('payroll',           'Payroll run',               'payroll',            'Staff'),
        ('employee-loan',     'Staff advance',             'employee-loans',     'Staff'),
        ('owner-money',       'Owner money',               'owner-money',        'Money'),
        ('loan',              'Loan received',             'loans',              'Money'),
        ('loan-payment',      'Loan repayment',            'loans',              'Money'),
        ('cash-transfer',     'Cash transfer',             'cash-transfers',     'Money')
$function$;

-- -----------------------------------------------------------------------------
-- 656's financial legs for Hotel keys, with the Financial Activity source type
-- renamed to the impact type code. Rows whose source has no impact view of its
-- own (a staff repayment, a cash adjustment) keep the Financial Activity name.
CREATE FUNCTION public.fnti_hotel_fa(p_farmid text, p_from date, p_to date, p_keys text[],
                                     p_kind text DEFAULT 'direct', p_relationship text DEFAULT 'posting')
RETURNS SETOF public.ti_effect
LANGUAGE sql STABLE AS $function$
    SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction,
           (f).effectivedate,
           CASE
               WHEN (f).sourcetype IN ('GuestPayment', 'GuestPaymentVoid')                     THEN 'guest-payment'
               WHEN (f).sourcetype IN ('CustomerPayment', 'CustomerPaymentReversal')           THEN 'customer-payment'
               WHEN (f).sourcetype IN ('RestaurantOrder', 'RestaurantOrderReversal')           THEN 'restaurant-order'
               WHEN (f).sourcetype IN ('DepositIn', 'DepositOut')                              THEN 'deposit'
               WHEN (f).sourcetype IN ('Expense', 'ExpenseReversal')                           THEN 'expense'
               WHEN (f).sourcetype IN ('SupplyPurchase', 'SupplyPurchaseReversal')             THEN 'purchase'
               WHEN (f).sourcetype IN ('SupplierPayment', 'SupplierPaymentReversal')           THEN 'supplier-payment'
               WHEN (f).sourcetype = 'Payroll'                                                 THEN 'payroll'
               WHEN (f).sourcetype IN ('LoanDisbursed', 'LoanReversed')                        THEN 'employee-loan'
               WHEN (f).sourcetype IN ('OwnerMoney', 'OwnerMoneyReversal')                     THEN 'owner-money'
               WHEN (f).sourcetype IN ('FinancingLoan', 'FinancingLoanCancelled')              THEN 'loan'
               WHEN (f).sourcetype IN ('FinancingLoanPayment', 'FinancingLoanPaymentReversal') THEN 'loan-payment'
               WHEN (f).sourcetype = 'CashTransfer'                                            THEN 'cash-transfer'
               ELSE (f).sourcetype END,
           (f).sourceid, (f).sourceref, (f).relationship, (f).verification, (f).sensitivity, (f).resource,
           (f).detail, (f).party, (f).status, (f).actor, (f).seq
    FROM   public.fnti_fa_effects('hotel', p_farmid, p_from, p_to, p_keys, p_kind, p_relationship) f;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_hotel_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_id    int;
    v_grp   uuid;
    v_cut   timestamp := COALESCE((p_asof + 1)::timestamp, 'infinity'::timestamp);  -- events strictly before
    v_last  date      := COALESCE(p_asof, 'infinity'::date);
    r       record;
    x       record;
    v_d     date;
    v_d2    date;
    v_keys  text[];
    v_fx    public.ti_effect[];
    v_n     numeric;
    v_n2    numeric;
    v_txt   text;
    v_gp    int[];      -- guest payment ids (hotelpayments)
    v_cp    int[];      -- account customer payment ids (hotelcustomerpayments)
BEGIN
    IF p_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_grp := p_id::uuid;          -- a payment group (the shared payments page's id)
    ELSE
        BEGIN
            v_id := p_id::int;
        EXCEPTION WHEN others THEN
            RETURN;   -- not a Hotel id: the API answers 404
        END;
    END IF;
    IF v_grp IS NOT NULL AND p_type NOT IN ('guest-payment', 'customer-payment') THEN
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'booking' THEN
        SELECT b.*, NULLIF(btrim(COALESCE(g.firstname, '') || ' ' || COALESCE(g.lastname, '')), '') AS guestname,
               rm.roomnumber AS roomno
        INTO   r
        FROM   hotelbookings b
        LEFT   JOIN hotelguests g ON g.hotelguestid = b.hotelguestid
        LEFT   JOIN hotelrooms rm ON rm.hotelroomid = b.hotelroomid
        WHERE  b.hotelbookingid = v_id AND lower(b.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;

        RETURN NEXT public.fnti_effect('header', 'administrative', 'booking', 'Booking ' || COALESCE(btrim(r.bookingref), '#' || v_id),
            public.fnhotelbooking_billtotal(r.farmid, v_id), NULL, NULL, 'none', r.checkindate::timestamp, 'booking', v_id::text,
            COALESCE(btrim(r.bookingref), 'Booking #' || v_id), 'self', 'verified', NULL, NULL,
            COALESCE('Room ' || btrim(r.roomno) || ' · ', '') || r.checkindate || ' to ' || r.checkoutdate,
            r.guestname, btrim(r.status), r.createdby);

        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
            p_detail => 'A booking posts nothing to Profit & Loss. Hotel room revenue is counted when the guest PAYS: each guest payment '
                     || 'below is Room Revenue on its own payment date.');
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
            p_detail => 'Taking a booking moves no money. Cash comes in with the guest payments and deposits listed below.');

        -- What the guest is billed: the room, then the stay charges.
        RETURN NEXT public.fnti_effect('direct', 'operational', 'room_nights', 'Room charge',
            r.totalamount, GREATEST(r.checkoutdate - r.checkindate, 0), 'nights', 'increase', r.checkindate::timestamp,
            p_relationship => 'self', p_seq => 60,
            p_detail => 'Nightly rate ' || COALESCE(r.nightlyrate::text, '-') || '. Added to the guest bill, not to revenue.');
        FOR x IN
            SELECT * FROM hotelstaycharges sc
            WHERE  sc.hotelbookingid = v_id AND lower(sc.farmid) = lower(p_farmid) AND sc.chargedate < v_cut
            ORDER  BY sc.chargedate, sc.hotelstaychargeid
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational', 'stay_charge',
                COALESCE(NULLIF(btrim(x.description), ''), btrim(x.chargetype)), x.totalamount, x.quantity, NULL, 'increase',
                x.chargedate::timestamp, p_relationship => 'self', p_actor => x.postedby, p_seq => 61,
                p_detail => btrim(x.chargetype) || ' charge on the guest bill. Becomes revenue only when it is paid.');
        END LOOP;

        -- Money received against this booking (each payment's own posting).
        SELECT array_agg(k), MIN(dt), MAX(dt2) INTO v_keys, v_d, v_d2
        FROM (
            SELECT 'GuestPayment:' || hp.hotelpaymentid AS k, hp.paymentdate::date AS dt, hp.paymentdate::date AS dt2
            FROM   hotelpayments hp
            WHERE  hp.hotelbookingid = v_id AND lower(hp.farmid) = lower(p_farmid) AND hp.paymentdate < v_cut
            UNION ALL
            SELECT 'GuestPaymentVoid:' || hp.hotelpaymentid, hp.voidedat::date, hp.voidedat::date
            FROM   hotelpayments hp
            WHERE  hp.hotelbookingid = v_id AND lower(hp.farmid) = lower(p_farmid) AND hp.voidedat < v_cut
            UNION ALL
            SELECT 'DepositIn:' || d.hoteldepositid, d.createdat::date, d.createdat::date
            FROM   hoteldeposits d
            WHERE  d.hotelbookingid = v_id AND lower(d.farmid) = lower(p_farmid) AND d.deposittype = 'Collected' AND d.createdat < v_cut
            UNION ALL
            SELECT 'DepositOut:' || d.hoteldepositid, d.createdat::date, d.createdat::date
            FROM   hoteldeposits d
            WHERE  d.hotelbookingid = v_id AND lower(d.farmid) = lower(p_farmid) AND d.deposittype = 'Refunded' AND d.createdat < v_cut
        ) k;
        IF v_keys IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, v_d, v_d2, v_keys, 'related', 'payment');
        END IF;

        -- Restaurant orders raised for the stay.
        FOR x IN
            SELECT * FROM hotelrestaurantorders o
            WHERE  o.hotelbookingid = v_id AND lower(o.farmid) = lower(p_farmid) AND o.ordertime < v_cut
            ORDER  BY o.ordertime
        LOOP
            RETURN NEXT public.fnti_effect('related', 'operational', 'order', 'Restaurant order #' || x.hotelrestaurantorderid,
                x.totalamount, NULL, NULL, 'none', x.ordertime::timestamp, 'restaurant-order', x.hotelrestaurantorderid::text,
                'Restaurant order #' || x.hotelrestaurantorderid, 'later', 'verified', NULL, NULL,
                CASE WHEN x.settlement = 'RoomCharge' THEN 'Charged to the room: on the guest bill until paid.'
                     WHEN x.cashtransactionid IS NOT NULL THEN 'Paid at the table: revenue on its own.'
                     ELSE 'Not settled.' END,
                NULL, btrim(x.status), NULL, 230);
        END LOOP;

        -- Where the guest stands.
        SELECT COALESCE(SUM(sc.totalamount), 0) INTO v_n
        FROM   hotelstaycharges sc
        WHERE  sc.hotelbookingid = v_id AND lower(sc.farmid) = lower(p_farmid) AND sc.chargedate < v_cut;
        v_n := CASE WHEN p_asof IS NULL THEN public.fnhotelbooking_billtotal(r.farmid, v_id) ELSE COALESCE(r.totalamount, 0) + v_n END;
        SELECT COALESCE(SUM(hp.amount), 0) INTO v_n2
        FROM   hotelpayments hp
        WHERE  hp.hotelbookingid = v_id AND lower(hp.farmid) = lower(p_farmid) AND hp.paymentdate < v_cut
          AND  (hp.status = 'Posted' OR hp.voidedat IS NULL OR hp.voidedat >= v_cut);
        RETURN NEXT public.fnti_effect('position', 'financial', 'bill_total', 'Guest bill', v_n, p_seq => 299,
            p_detail => 'Room charge plus stay charges' || CASE WHEN p_asof IS NULL THEN '.' ELSE ' posted by ' || p_asof || '.' END);
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', 'Paid to date', v_n2, p_seq => 300);
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed', GREATEST(v_n - v_n2, 0), p_seq => 301,
            p_detail => CASE WHEN v_n2 > v_n THEN 'Paid ' || (v_n2 - v_n) || ' more than the bill.' END);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', btrim(r.status), p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    -- A guest payment, an account-customer payment, or a payment group holding
    -- both (the shared payments page's row).
    IF p_type IN ('guest-payment', 'customer-payment') THEN
        IF v_grp IS NOT NULL THEN
            SELECT array_agg(hp.hotelpaymentid ORDER BY hp.hotelpaymentid) INTO v_gp
            FROM   hotelpayments hp WHERE hp.paymentgroupid = v_grp AND lower(hp.farmid) = lower(p_farmid);
            SELECT array_agg(cp.hotelcustomerpaymentid ORDER BY cp.hotelcustomerpaymentid) INTO v_cp
            FROM   hotelcustomerpayments cp
            WHERE  cp.paymentgroupid = v_grp AND lower(cp.farmid) = lower(p_farmid) AND cp.appliedgroupid IS NULL;
        ELSIF p_type = 'guest-payment' THEN
            SELECT array_agg(hp.hotelpaymentid) INTO v_gp
            FROM   hotelpayments hp WHERE hp.hotelpaymentid = v_id AND lower(hp.farmid) = lower(p_farmid);
        ELSE
            SELECT array_agg(cp.hotelcustomerpaymentid) INTO v_cp
            FROM   hotelcustomerpayments cp WHERE cp.hotelcustomerpaymentid = v_id AND lower(cp.farmid) = lower(p_farmid);
        END IF;
        v_gp := COALESCE(v_gp, '{}'); v_cp := COALESCE(v_cp, '{}');
        IF cardinality(v_gp) = 0 AND cardinality(v_cp) = 0 THEN RETURN; END IF;

        SELECT MIN(dt) AS dt, SUM(amt) AS amt, MIN(cr) AS cr, MIN(by_) AS by_, MIN(party) AS party, MIN(ref) AS ref,
               BOOL_AND(rev) AS allrev, BOOL_OR(rev) AS anyrev, MIN(notes) AS notes
        INTO   r
        FROM (
            SELECT hp.paymentdate::timestamp AS dt, hp.amount AS amt, hp.createdat::timestamp AS cr, hp.receivedby AS by_,
                   COALESCE(c.customername, NULLIF(btrim(COALESCE(g.firstname, '') || ' ' || COALESCE(g.lastname, '')), '')) AS party,
                   NULLIF(btrim(hp.reference), '') AS ref, hp.status = 'Void' AS rev, hp.notes AS notes
            FROM   hotelpayments hp
            LEFT   JOIN hotelbookings b ON b.hotelbookingid = hp.hotelbookingid
            LEFT   JOIN hotelguests g ON g.hotelguestid = b.hotelguestid
            LEFT   JOIN hotelcustomers c ON c.hotelcustomerid = hp.hotelcustomerid
            WHERE  hp.hotelpaymentid = ANY(v_gp)
            UNION ALL
            SELECT cp.paymentdate::timestamp, cp.amount, cp.createdat::timestamp, COALESCE(cp.approvedby, cp.createdby), c.customername,
                   NULLIF(btrim(cp.reference), ''), cp.status = 'Reversed', cp.notes
            FROM   hotelcustomerpayments cp LEFT JOIN hotelcustomers c ON c.hotelcustomerid = cp.hotelcustomerid
            WHERE  cp.hotelcustomerpaymentid = ANY(v_cp)
        ) z;

        RETURN NEXT public.fnti_effect('header', 'administrative', p_type, COALESCE(r.ref, 'Payment ' || p_id), r.amt, NULL, NULL, 'none',
            r.dt, p_type, p_id, COALESCE(r.ref, 'Payment ' || p_id), 'self', 'verified', NULL, NULL,
            CASE WHEN cardinality(v_gp) + cardinality(v_cp) > 1
                 THEN 'One payment spread over ' || (cardinality(v_gp) + cardinality(v_cp)) || ' bills or accounts. ' ELSE '' END
                 || COALESCE(r.notes, ''),
            r.party, CASE WHEN r.allrev THEN 'Reversed' WHEN r.anyrev THEN 'Partly reversed' ELSE 'Posted' END, r.by_);

        SELECT array_agg(k), MIN(dt), MAX(dt) INTO v_keys, v_d, v_d2
        FROM (
            SELECT 'GuestPayment:' || hp.hotelpaymentid AS k, hp.paymentdate::date AS dt FROM hotelpayments hp
            WHERE  hp.hotelpaymentid = ANY(v_gp) AND hp.paymentdate < v_cut
            UNION ALL
            SELECT 'GuestPaymentVoid:' || hp.hotelpaymentid, hp.voidedat::date FROM hotelpayments hp
            WHERE  hp.hotelpaymentid = ANY(v_gp) AND hp.voidedat < v_cut
            UNION ALL
            SELECT 'CustomerPayment:' || cp.hotelcustomerpaymentid, cp.paymentdate::date FROM hotelcustomerpayments cp
            WHERE  cp.hotelcustomerpaymentid = ANY(v_cp) AND cp.paymentdate < v_cut
            UNION ALL
            SELECT 'CustomerPaymentReversal:' || cp.hotelcustomerpaymentid, cp.reversedat::date FROM hotelcustomerpayments cp
            WHERE  cp.hotelcustomerpaymentid = ANY(v_cp) AND cp.reversedat < v_cut
        ) k;
        IF v_keys IS NOT NULL THEN
            SELECT array_agg(f) INTO v_fx FROM public.fnti_hotel_fa(p_farmid, v_d, v_d2, v_keys) f;
            IF v_fx IS NOT NULL THEN
                RETURN QUERY SELECT * FROM unnest(v_fx);
            END IF;
        END IF;

        -- Voided guest payments left the P&L in every period.
        FOR x IN
            SELECT * FROM hotelpayments hp WHERE hp.hotelpaymentid = ANY(v_gp) AND hp.status = 'Void' AND hp.paymentdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'financial', 'revenue', 'Original room revenue', x.amount, NULL, NULL, 'increase',
                x.paymentdate::timestamp, 'guest-payment', x.hotelpaymentid::text, 'Guest payment #' || x.hotelpaymentid, 'self', 'partial',
                p_seq => 11, p_detail => 'From the payment record. The payment was voided, so Profit & Loss no longer counts it.');
            RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'revenue', 'Voided payment', p_verification => 'historical_gap',
                p_seq => 900, p_detail => 'Guest payment #' || x.hotelpaymentid || ' was voided' || COALESCE(' (' || x.voidreason || ')', '')
                    || '. Hotel Profit & Loss only counts posted payments, so its revenue is gone from every period; '
                    || 'its cash came in on the payment day and went back out on the void day.');
        END LOOP;
        IF cardinality(v_gp) = 0 AND NOT EXISTS (SELECT 1 FROM unnest(COALESCE(v_fx, '{}')) f WHERE f.effect = 'revenue') THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'An account customer''s payment settles what the account owes; it adds no revenue of its own.');
        END IF;

        -- The bookings the money paid for.
        FOR x IN
            SELECT b.hotelbookingid, b.bookingref, SUM(hp.amount) AS amt
            FROM   hotelpayments hp JOIN hotelbookings b ON b.hotelbookingid = hp.hotelbookingid
            WHERE  hp.hotelpaymentid = ANY(v_gp)
            GROUP  BY b.hotelbookingid, b.bookingref
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Booking ' || COALESCE(btrim(x.bookingref), '#' || x.hotelbookingid),
                x.amt, NULL, NULL, 'decrease', NULL, 'booking', x.hotelbookingid::text, COALESCE(btrim(x.bookingref), 'Booking #' || x.hotelbookingid),
                'allocation', 'verified', p_seq => 200, p_detail => 'Paid towards this booking''s bill.');
        END LOOP;
        -- Credit applied from this group to other bills (no cash).
        IF v_grp IS NOT NULL THEN
            FOR x IN
                SELECT cp.* FROM hotelcustomerpayments cp
                WHERE  cp.appliedgroupid = v_grp AND lower(cp.farmid) = lower(p_farmid) AND cp.paymentdate < v_cut
            LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'credit_applied', 'Account credit #' || x.hotelcustomerpaymentid,
                    x.amount, NULL, NULL, 'decrease', x.paymentdate::timestamp, 'customer-payment', x.hotelcustomerpaymentid::text,
                    COALESCE(NULLIF(btrim(x.reference), ''), 'Payment #' || x.hotelcustomerpaymentid), 'allocation', 'verified',
                    p_seq => 201, p_detail => 'Settled from the customer''s account; no cash moved for this part.');
            END LOOP;
        END IF;

        FOR x IN
            SELECT hp.voidedby AS by_, hp.voidedat::timestamp AS at_, hp.voidreason AS why FROM hotelpayments hp
            WHERE  hp.hotelpaymentid = ANY(v_gp) AND hp.voidedat < v_cut
            UNION ALL
            SELECT cp.reversedby, cp.reversedat::timestamp, cp.reversalreason FROM hotelcustomerpayments cp
            WHERE  cp.hotelcustomerpaymentid = ANY(v_cp) AND cp.reversedat < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', x.by_, p_date => x.at_, p_actor => x.by_, p_seq => 402,
                p_detail => x.why);
        END LOOP;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.by_, p_date => r.cr, p_actor => r.by_, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'deposit' THEN
        SELECT d.*, b.bookingref INTO r
        FROM   hoteldeposits d LEFT JOIN hotelbookings b ON b.hotelbookingid = d.hotelbookingid
        WHERE  d.hoteldepositid = v_id AND lower(d.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'deposit',
            CASE WHEN btrim(r.deposittype) = 'Refunded' THEN 'Deposit refund #' ELSE 'Deposit #' END || v_id, r.amount, NULL, NULL, 'none',
            r.createdat::timestamp, 'deposit', v_id::text, COALESCE(NULLIF(btrim(r.reference), ''), 'Deposit #' || v_id), 'self', 'verified',
            NULL, NULL, r.notes, NULL, btrim(r.deposittype), r.processedby);
        IF r.createdat::timestamp < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.createdat::date, r.createdat::date,
                ARRAY[CASE WHEN btrim(r.deposittype) = 'Refunded' THEN 'DepositOut:' ELSE 'DepositIn:' END || v_id]);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
            p_detail => 'A deposit is the guest''s money held against the stay, not revenue. Revenue comes with the guest payments.');
        IF r.hotelbookingid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'booking', 'Booking ' || COALESCE(btrim(r.bookingref), '#' || r.hotelbookingid),
                p_sourcetype => 'booking', p_sourceid => r.hotelbookingid::text, p_sourceref => COALESCE(btrim(r.bookingref), 'Booking #' || r.hotelbookingid),
                p_relationship => 'source', p_seq => 200);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', btrim(r.processedby), p_date => r.createdat::timestamp, p_actor => btrim(r.processedby), p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'restaurant-order' THEN
        SELECT o.*, b.bookingref INTO r
        FROM   hotelrestaurantorders o LEFT JOIN hotelbookings b ON b.hotelbookingid = o.hotelbookingid
        WHERE  o.hotelrestaurantorderid = v_id AND lower(o.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'restaurant-order', 'Restaurant order #' || v_id, r.totalamount,
            NULL, NULL, 'none', r.ordertime::timestamp, 'restaurant-order', v_id::text, 'Restaurant order #' || v_id, 'self', 'verified', NULL, NULL,
            COALESCE('Table ' || NULLIF(btrim(r.tablenumber), ''), '') || COALESCE(' · served by ' || NULLIF(btrim(r.servername), ''), ''),
            NULL, CASE WHEN r.reversalcashtransactionid IS NOT NULL OR r.cancelledat::timestamp IS NOT NULL THEN 'Reversed' ELSE btrim(r.status) END, NULL);

        FOR x IN
            SELECT * FROM hotelrestaurantorderitems i WHERE i.hotelrestaurantorderid = v_id ORDER BY i.hotelrestaurantorderitemid
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational', 'order_line', btrim(x.itemname), x.linetotal, x.quantity, NULL, 'none',
                r.ordertime::timestamp, p_seq => 60);
        END LOOP;

        IF r.cashtransactionid IS NOT NULL THEN
            v_keys := ARRAY['RestaurantOrder:' || v_id];
            v_d2 := r.ordertime::date;
            IF r.reversalcashtransactionid IS NOT NULL AND r.cancelledat::timestamp < v_cut THEN
                v_keys := v_keys || ('RestaurantOrderReversal:' || v_id);
                v_d2 := GREATEST(v_d2, r.cancelledat::date);
            END IF;
            IF r.ordertime::timestamp < v_cut THEN
                RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.ordertime::date, v_d2, v_keys);
            END IF;
            IF r.reversalcashtransactionid IS NOT NULL THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'revenue', 'Original order value', r.totalamount, NULL, NULL, 'increase',
                    r.ordertime::timestamp, 'restaurant-order', v_id::text, 'Restaurant order #' || v_id, 'self', 'partial', p_seq => 11,
                    p_detail => 'From the order record. The order was reversed, so Profit & Loss no longer counts it.');
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'revenue', 'Reversed order', p_verification => 'historical_gap',
                    p_seq => 900, p_detail => 'This order was reversed: its revenue is gone from every period; its cash came in on the order day '
                                           || 'and went back out on ' || COALESCE(r.cancelledat::date::text, 'the reversal day') || '.');
            END IF;
        ELSIF r.settlement = 'RoomCharge' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'Charged to the room: it went onto the guest bill. It becomes room revenue when the guest pays the bill.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'No money was taken at the table.');
        ELSIF btrim(r.status) NOT IN ('Cancelled', 'Void') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'revenue', 'Restaurant / F&B', r.totalamount, NULL, NULL, 'increase',
                r.ordertime::timestamp, p_verification => 'projected', p_seq => 10, p_detail => 'Counted when the order is paid.');
            RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'revenue', 'Not settled', p_verification => 'projected', p_seq => 902,
                p_detail => 'This order is neither paid nor charged to a room, so it has not reached Profit & Loss or cash.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of goods sold', p_verification => 'no_direct', p_seq => 25,
            p_detail => 'Hotel Profit & Loss charges no cost to each order: kitchen supplies are charged when bought or when drawn from stock.');
        IF r.hotelbookingid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'booking', 'Booking ' || COALESCE(btrim(r.bookingref), '#' || r.hotelbookingid),
                p_sourcetype => 'booking', p_sourceid => r.hotelbookingid::text, p_sourceref => COALESCE(btrim(r.bookingref), 'Booking #' || r.hotelbookingid),
                p_relationship => 'source', p_seq => 200);
        END IF;
        IF r.cancelledat::timestamp IS NOT NULL AND r.cancelledat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.cancelledby, p_date => r.cancelledat::timestamp, p_actor => r.cancelledby, p_seq => 402);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', NULL, p_date => r.createdat::timestamp, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'expense' THEN
        SELECT e.*, COALESCE(ec.name, btrim(e.category)) AS catname, s.suppliername INTO r
        FROM   hotelexpenses e
        LEFT   JOIN hotelexpensecategories ec ON ec.hotelexpensecategoryid = e.hotelexpensecategoryid
        LEFT   JOIN hotelsuppliers s ON s.hotelsupplierid = e.hotelsupplierid
        WHERE  e.hotelexpenseid = v_id AND lower(e.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        v_txt := btrim(r.status);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'expense', 'Expense #' || v_id, r.amount, NULL, NULL, 'none',
            r.expensedate::timestamp, 'expense', v_id::text, COALESCE(NULLIF(btrim(r.receiptref), ''), 'Expense #' || v_id), 'self', 'verified',
            NULL, NULL, COALESCE(r.catname || ': ', '') || COALESCE(btrim(r.description), ''),
            COALESCE(r.suppliername, NULLIF(btrim(r.paidto), ''), NULLIF(btrim(r.vendor), '')), v_txt, r.submittedby);

        IF v_txt IN ('Approved', 'Paid') OR r.cashtransactionid IS NOT NULL THEN
            v_keys := ARRAY['Expense:' || v_id];
            v_d2 := r.expensedate;
            IF r.reversalcashtransactionid IS NOT NULL AND r.cancelledat::timestamp < v_cut THEN
                v_keys := v_keys || ('ExpenseReversal:' || v_id);
                v_d2 := GREATEST(v_d2, r.cancelledat::date);
            END IF;
            IF r.expensedate <= v_last THEN
                RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.expensedate, v_d2, v_keys);
            END IF;
            IF COALESCE(btrim(r.paymentmethod), 'Cash') = 'Credit' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'Bought on credit: no money left when it was approved. The supplier is owed until a supplier payment settles it.');
            END IF;
            IF v_txt NOT IN ('Approved', 'Paid') THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'expense', 'Original expense', r.amount, NULL, NULL, 'increase',
                    r.expensedate::timestamp, 'expense', v_id::text, 'Expense #' || v_id, 'self', 'partial', p_seq => 21,
                    p_detail => 'From the expense record. It is ' || v_txt || ' now, so Profit & Loss no longer counts it.');
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Cancelled after approval', p_verification => 'historical_gap',
                    p_seq => 900, p_detail => 'Hotel Profit & Loss only counts Approved and Paid expenses, so this cost is gone from every period'
                        || COALESCE(' (' || r.cancelreason || ')', '') || '. Any cash paid came back on the cancel day.');
            END IF;
        ELSIF v_txt IN ('Draft', 'Submitted') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', COALESCE(r.catname, 'Expense'), r.amount, NULL, NULL, 'increase',
                r.expensedate::timestamp, p_verification => 'projected', p_seq => 20, p_detail => 'Counted in Profit & Loss when approved.');
            IF COALESCE(btrim(r.paymentmethod), 'Cash') <> 'Credit' THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.amount, NULL, NULL, 'decrease',
                    r.expensedate::timestamp, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31, p_detail => 'Paid out on approval.');
            END IF;
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Awaiting approval', p_verification => 'projected',
                p_seq => 902, p_detail => 'Nothing has posted yet: the figures above are what approval would post.');
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'This expense is ' || v_txt || ': it never reached Profit & Loss or cash.');
        END IF;

        -- Supplier payments that settled it.
        v_n2 := 0;
        FOR x IN
            SELECT a.*, sp.paymentdate, sp.reference FROM supplierpaymentallocation a
            JOIN   hotelsupplierpayments sp ON sp.hotelsupplierpaymentid = a.paymentid
            WHERE  a.module = 'hotel' AND lower(a.farmid) = lower(p_farmid) AND a.documenttype = 'Expense' AND a.documentid = v_id
              AND  a.createdat < v_cut
            ORDER  BY a.createdat
        LOOP
            IF x.status = 'Posted' OR x.reversedat::timestamp >= v_cut THEN v_n2 := v_n2 + x.amountapplied; END IF;
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                COALESCE(NULLIF(btrim(x.reference), ''), 'Supplier payment #' || x.paymentid), x.amountapplied, NULL, NULL, 'decrease',
                x.paymentdate::timestamp, 'supplier-payment', x.paymentid::text, 'Supplier payment #' || x.paymentid, 'payment', 'verified',
                p_status => x.status, p_actor => x.createdby, p_seq => 200,
                p_detail => CASE WHEN x.status = 'Posted' THEN 'Paid towards this expense; the cash left with that payment.'
                                 ELSE 'This allocation was reversed.' END);
        END LOOP;
        IF v_txt IN ('Approved', 'Paid') THEN
            v_n := CASE WHEN COALESCE(btrim(r.paymentmethod), 'Cash') = 'Credit' THEN 0 ELSE r.amount END + v_n2;
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', 'Paid to date', LEAST(v_n, r.amount), p_seq => 300);
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed', GREATEST(r.amount - v_n, 0), p_seq => 301);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', v_txt, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.submittedby, p_date => COALESCE(r.submittedat::timestamp, r.createdat::timestamp),
            p_actor => r.submittedby, p_seq => 400);
        IF r.approvedat::timestamp IS NOT NULL AND r.approvedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat::timestamp, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.cancelledat::timestamp IS NOT NULL AND r.cancelledat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.cancelledby, p_date => r.cancelledat::timestamp, p_actor => r.cancelledby,
                p_seq => 402, p_detail => r.cancelreason);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase' THEN
        SELECT p.*, btrim(i.name) AS itemname, COALESCE(s.suppliername, p.suppliername) AS supname INTO r
        FROM   hotelsupplypurchases p
        JOIN   hotelinventoryitems i ON i.hotelinventoryitemid = p.hotelinventoryitemid
        LEFT   JOIN hotelsuppliers s ON s.hotelsupplierid = p.hotelsupplierid
        WHERE  p.purchaseid = v_id AND lower(p.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase', 'PO-' || v_id, r.totalcost, r.quantity, r.unit, 'none',
            r.purchasedate::timestamp, 'purchase', v_id::text, 'PO-' || v_id, 'self', 'verified', 'cost', NULL,
            r.itemname || ' · ' || trim_scale(r.quantity) || COALESCE(' ' || r.unit, ''), r.supname, r.status, r.createdby);

        IF r.purchasedate <= v_last THEN
            v_keys := ARRAY['SupplyPurchase:' || v_id];
            v_d2 := r.purchasedate;
            IF r.reversalcashtransactionid IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
                v_keys := v_keys || ('SupplyPurchaseReversal:' || v_id);
                v_d2 := GREATEST(v_d2, r.reversedat::date);
            END IF;
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.purchasedate, v_d2, v_keys);

            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', r.itemname, NULL, r.quantity, r.unit, 'increase',
                r.purchasedate::timestamp, 'purchase', v_id::text, 'PO-' || v_id, 'stock', 'verified', p_seq => 50,
                p_detail => 'Supplies received into stock.');
            IF r.costmode = 'EXPENSE_WHEN_PURCHASED' THEN
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', 'Stock value', p_verification => 'no_direct', p_seq => 51,
                    p_sensitivity => 'cost', p_detail => 'Charged to Profit & Loss in full when bought, so it carries no stock value.');
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                    p_detail => 'Held as stock value: its cost reaches Profit & Loss bit by bit as the supplies are used (Supplies used).');
            END IF;
            IF COALESCE(r.amountpaid, 0) = 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'Nothing was paid when it was recorded; the supplier is owed.');
            END IF;
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'inventory', 'reversal', 'Purchase reversed', r.totalcost, r.quantity, r.unit, 'decrease',
                r.reversedat::timestamp, 'purchase', v_id::text, 'PO-' || v_id, 'reversal', 'verified', 'cost', p_actor => r.reversedby, p_seq => 220,
                p_detail => COALESCE(r.reversalreason, 'Reversed') || '. A reversed purchase leaves Profit & Loss and stock.');
        END IF;

        -- What was drawn from this lot.
        FOR x IN
            SELECT d.drawtype, d.sourceid, d.reference, MIN(d.drawdate) AS dt, SUM(d.quantity) AS q, SUM(d.deferredcost) AS c
            FROM   hotelsupplydraws d
            WHERE  d.purchaseid = v_id AND lower(d.farmid) = lower(p_farmid) AND d.drawdate <= v_last
            GROUP  BY d.drawtype, d.sourceid, d.reference
            ORDER  BY 4
        LOOP
            RETURN NEXT public.fnti_effect('related', 'inventory', 'material_consumed', COALESCE(x.reference, x.drawtype), x.c, x.q, r.unit,
                'decrease', x.dt::timestamp, CASE WHEN x.drawtype = 'InternalUse' THEN 'internal-use' END,
                CASE WHEN x.drawtype = 'InternalUse' THEN x.sourceid::text END, COALESCE(x.reference, x.drawtype), 'consumption', 'verified',
                'cost', p_seq => 230, p_detail => x.drawtype || ': taken from this purchase'
                    || CASE WHEN COALESCE(x.c, 0) <> 0 THEN '; its cost moved to Supplies used.' ELSE '.' END);
        END LOOP;

        -- Supplier payments that settled it, and where it stands.
        v_n2 := 0;
        FOR x IN
            SELECT a.*, sp.paymentdate FROM supplierpaymentallocation a
            JOIN   hotelsupplierpayments sp ON sp.hotelsupplierpaymentid = a.paymentid
            WHERE  a.module = 'hotel' AND lower(a.farmid) = lower(p_farmid) AND a.documenttype = 'Purchase' AND a.documentid = v_id
              AND  a.createdat < v_cut
        LOOP
            IF x.status = 'Posted' OR x.reversedat::timestamp >= v_cut THEN v_n2 := v_n2 + x.amountapplied; END IF;
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Supplier payment #' || x.paymentid, x.amountapplied,
                NULL, NULL, 'decrease', x.paymentdate::timestamp, 'supplier-payment', x.paymentid::text, 'Supplier payment #' || x.paymentid, 'payment',
                'verified', p_status => x.status, p_seq => 200);
        END LOOP;
        IF r.status = 'Posted' THEN
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', 'Paid to date', COALESCE(r.amountpaid, 0) + v_n2, p_seq => 300);
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed',
                GREATEST(r.totalcost - COALESCE(r.amountpaid, 0) - v_n2, 0), p_seq => 301);
            IF p_asof IS NULL THEN
                RETURN NEXT public.fnti_effect('position', 'inventory', 'stock_on_hand', 'Left from this purchase', NULL, r.remainingquantity,
                    r.unit, 'none', p_seq => 303, p_detail => 'Quantity of this lot not yet used.');
            END IF;
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'supplier-payment' THEN
        SELECT sp.*, s.suppliername INTO r
        FROM   hotelsupplierpayments sp LEFT JOIN hotelsuppliers s ON s.hotelsupplierid = sp.hotelsupplierid
        WHERE  sp.hotelsupplierpaymentid = v_id AND lower(sp.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'supplier-payment', COALESCE(NULLIF(btrim(r.reference), ''), 'Supplier payment #' || v_id),
            r.amount, NULL, NULL, 'none', r.paymentdate::timestamp, 'supplier-payment', v_id::text, 'Supplier payment #' || v_id, 'self', 'verified',
            NULL, NULL, r.notes, r.suppliername, r.status, r.createdby);
        IF r.status = 'Approved' OR r.cashtransactionid IS NOT NULL THEN
            v_keys := ARRAY['SupplierPayment:' || v_id];
            v_d2 := r.paymentdate::date;
            IF r.reversalcashtransactionid IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
                v_keys := v_keys || ('SupplierPaymentReversal:' || v_id);
                v_d2 := GREATEST(v_d2, r.reversedat::date);
            END IF;
            IF r.paymentdate::timestamp < v_cut THEN
                RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.paymentdate::date, v_d2, v_keys);
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'Paying a supplier settles what is owed. The cost was counted when the expense or purchase was recorded.');
        ELSIF r.status NOT IN ('Rejected', 'Cancelled', 'Reversed') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.amount, NULL, NULL, 'decrease', r.paymentdate::timestamp,
                p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31, p_detail => 'Paid out on approval.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Awaiting approval', p_verification => 'projected', p_seq => 902,
                p_detail => 'Nothing has posted yet.');
        END IF;
        FOR x IN
            SELECT a.* FROM supplierpaymentallocation a
            WHERE  a.module = 'hotel' AND lower(a.farmid) = lower(p_farmid) AND a.paymentid = v_id AND a.createdat < v_cut
            ORDER  BY a.allocationid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                CASE x.documenttype WHEN 'Expense' THEN 'Expense #' WHEN 'Purchase' THEN 'PO-' ELSE x.documenttype || ' #' END || x.documentid,
                x.amountapplied, NULL, NULL, 'decrease', x.createdat::timestamp,
                CASE x.documenttype WHEN 'Expense' THEN 'expense' WHEN 'Purchase' THEN 'purchase' END,
                CASE WHEN x.documenttype IN ('Expense', 'Purchase') THEN x.documentid::text END,
                x.documenttype || ' #' || x.documentid, 'allocation', 'verified', p_status => x.status, p_seq => 200,
                p_detail => 'Owed ' || COALESCE(x.documentbalancebefore::text, '-') || ' before, ' || COALESCE(x.documentbalanceafter::text, '-') || ' after.'
                    || CASE WHEN x.fromcredit THEN ' Paid from supplier credit, not cash.' ELSE '' END);
        END LOOP;
        IF r.linkedexpenseid IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM supplierpaymentallocation a WHERE a.module = 'hotel' AND lower(a.farmid) = lower(p_farmid) AND a.paymentid = v_id) THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'expense', 'Expense #' || r.linkedexpenseid,
                p_sourcetype => 'expense', p_sourceid => r.linkedexpenseid::text, p_sourceref => 'Expense #' || r.linkedexpenseid,
                p_relationship => 'source', p_seq => 201);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat::timestamp IS NOT NULL AND r.approvedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat::timestamp, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.reversedat::timestamp IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat::timestamp, p_actor => r.reversedby,
                p_seq => 402, p_detail => r.reversalreason);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'internal-use' THEN
        SELECT * INTO r FROM hotelinternalusage u WHERE u.internalusageid = v_id AND lower(u.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'internal-use', COALESCE(r.referenceno, 'Internal use #' || v_id),
            r.totalcostvalue, NULL, NULL, 'none', r.usagedate::timestamp, 'internal-use', v_id::text, COALESCE(r.referenceno, 'Internal use #' || v_id),
            'self', 'verified', 'cost', NULL, COALESCE(r.category || ': ', '') || COALESCE(r.reason, ''), r.recipientname, r.status, r.createdby);
        FOR x IN
            SELECT s.hotelinventoryitemid, btrim(i.name) AS nm, btrim(i.unit) AS u, SUM(s.quantity) AS q, SUM(s.deferredcost) AS c
            FROM   hotelinternalusagestock s JOIN hotelinventoryitems i ON i.hotelinventoryitemid = s.hotelinventoryitemid
            WHERE  s.internalusageid = v_id
            GROUP  BY s.hotelinventoryitemid, i.name, i.unit
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.nm, NULL, x.q, x.u, 'decrease', r.usagedate::timestamp,
                'internal-use', v_id::text, COALESCE(r.referenceno, 'Internal use #' || v_id), 'stock', 'verified', p_seq => 50,
                p_detail => 'Taken out of stock for the hotel''s own use.');
        END LOOP;
        IF r.status IN ('Posted', 'Reversed') THEN
            SELECT array_agg(DISTINCT 'SupplyUse:' || d.drawtype || ':' || COALESCE(d.reference, '') || ':' || d.drawdate), MIN(d.drawdate), MAX(d.drawdate)
            INTO   v_keys, v_d, v_d2
            FROM   hotelsupplydraws d
            WHERE  d.drawtype = 'InternalUse' AND d.sourceid = v_id AND lower(d.farmid) = lower(p_farmid) AND d.deferredcost <> 0
              AND  d.drawdate <= v_last;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, v_d, v_d2, v_keys);
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                    p_detail => 'These supplies were charged to Profit & Loss when they were bought, so using them changes no profit.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Using stock moves no money.');
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not posted', p_verification => 'projected', p_seq => 902,
                p_detail => 'Stock leaves only when this is posted.');
        END IF;
        IF r.reversedat::timestamp IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'inventory', 'reversal', 'Internal use reversed', r.totalcostvalue, NULL, NULL, 'increase',
                r.reversedat::timestamp, 'internal-use', v_id::text, COALESCE(r.referenceno, 'Internal use #' || v_id), 'reversal', 'verified', 'cost',
                p_actor => r.reversedby, p_seq => 220, p_detail => COALESCE(r.reversalreason, 'Reversed') || '. The supplies went back into stock.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        IF r.postedat::timestamp IS NOT NULL AND r.postedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat::timestamp, p_actor => r.postedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'payroll' THEN
        SELECT * INTO r FROM hotelpayrollruns pr WHERE pr.hotelpayrollrunid = v_id AND lower(pr.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        v_d := COALESCE(r.paidat::timestamp, r.paydate::timestamp, r.createdat::timestamp)::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'payroll', 'Payroll #' || v_id, r.totalgrosspay, NULL, NULL, 'none',
            COALESCE(r.paydate::timestamp, r.createdat::timestamp), 'payroll', v_id::text, 'Payroll #' || v_id, 'self', 'verified', 'payroll', NULL,
            r.periodstart || ' to ' || r.periodend, NULL, r.status, r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_gross', 'Gross pay', r.totalgrosspay, p_sensitivity => 'payroll', p_seq => 60);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_deductions', 'Deductions', r.totaldeductions, p_sensitivity => 'payroll', p_seq => 61);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_net', 'Net pay', r.totalnetpay, p_sensitivity => 'payroll', p_seq => 62);
        IF r.status = 'Paid' AND v_d <= v_last THEN
            RETURN QUERY SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction,
                                (f).effectivedate, (f).sourcetype, (f).sourceid, (f).sourceref, (f).relationship, (f).verification,
                                COALESCE((f).sensitivity, 'payroll'), (f).resource, (f).detail, (f).party, (f).status, (f).actor, (f).seq
                         FROM public.fnti_hotel_fa(p_farmid, v_d, v_d, ARRAY['Payroll:' || v_id]) f;
        ELSIF r.status IN ('Draft', 'Approved') OR (r.status = 'Paid' AND v_d > v_last) THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', 'Staff Wages', r.totalgrosspay, NULL, NULL, 'increase',
                COALESCE(r.paydate::timestamp, r.createdat::timestamp), p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 20,
                p_detail => 'Hotel Profit & Loss counts wages when the run is marked paid.');
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.totalnetpay, NULL, NULL, 'decrease',
                COALESCE(r.paydate::timestamp, r.createdat::timestamp), p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 31,
                p_detail => 'Net pay leaves cash when the run is marked paid.');
            IF r.status = 'Approved' THEN
                RETURN NEXT public.fnti_effect('position', 'financial', 'position:WagesPayable', 'Wages owed', r.totalnetpay, NULL, NULL, 'increase',
                    r.paydate::timestamp, p_sensitivity => 'payroll', p_seq => 40, p_verification => 'derived',
                    p_detail => 'Approved but not yet paid: staff are owed their net pay.');
            END IF;
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'This run is ' || r.status || ': it posted nothing.');
        END IF;
        -- Staff loan repayments deducted in this run.
        FOR x IN
            SELECT rp.*, l.staffname FROM hotelemployeeloanrepayments rp JOIN hotelemployeeloans l ON l.hotelemployeeloanid = rp.hotelemployeeloanid
            WHERE  rp.hotelpayrollrunid = v_id AND lower(rp.farmid) = lower(p_farmid) AND rp.repaymentdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Advance repayment · ' || COALESCE(x.staffname, ''),
                x.amount, NULL, NULL, 'decrease', x.repaymentdate::timestamp, 'employee-loan', x.hotelemployeeloanid::text,
                COALESCE(x.reference, 'Advance #' || x.hotelemployeeloanid), 'deduction', 'verified', 'payroll', p_status => x.status, p_seq => 210,
                p_detail => 'Deducted from wages to repay a staff advance.');
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat::timestamp IS NOT NULL AND r.approvedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat::timestamp, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.paidat::timestamp IS NOT NULL AND r.paidat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'paid', r.paidby, p_date => r.paidat::timestamp, p_actor => r.paidby, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'employee-loan' THEN
        SELECT * INTO r FROM hotelemployeeloans l WHERE l.hotelemployeeloanid = v_id AND lower(l.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'employee-loan', COALESCE(r.loannumber, 'Advance #' || v_id), r.principalamount,
            NULL, NULL, 'none', r.disbursementdate::timestamp, 'employee-loan', v_id::text, COALESCE(r.loannumber, 'Advance #' || v_id), 'self', 'verified',
            'payroll', NULL, r.loantype || COALESCE(' · ' || r.notes, ''), r.staffname, r.status, r.createdby);
        IF r.cashtransactionid IS NOT NULL AND r.disbursementdate::timestamp < v_cut THEN
            v_keys := ARRAY['LoanDisbursed:' || v_id];
            v_d2 := r.disbursementdate::date;
            IF r.reversalcashtransactionid IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
                v_keys := v_keys || ('LoanReversed:' || v_id);
                v_d2 := GREATEST(v_d2, r.reversedat::date);
            END IF;
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.disbursementdate::date, v_d2, v_keys);
        ELSIF r.cashtransactionid IS NULL THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'No cash was paid out for this advance.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
            p_detail => 'An advance is money the staff member owes back, not an expense. Only interest repaid is income.');
        -- Repayments (cash or payroll deduction), each with its own posting.
        SELECT array_agg(k), MIN(dt), MAX(dt) INTO v_keys, v_d, v_d2
        FROM (
            SELECT 'LoanRepaid:' || rp.hotelemployeeloanrepaymentid AS k, rp.repaymentdate::date AS dt FROM hotelemployeeloanrepayments rp
            WHERE  rp.hotelemployeeloanid = v_id AND rp.repaymentdate < v_cut
            UNION ALL
            SELECT 'LoanRepayReversed:' || rp.hotelemployeeloanrepaymentid, rp.reversedat::date FROM hotelemployeeloanrepayments rp
            WHERE  rp.hotelemployeeloanid = v_id AND rp.reversedat < v_cut
        ) k;
        IF v_keys IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, v_d, v_d2, v_keys, 'related', 'later');
        END IF;
        FOR x IN
            SELECT rp.* FROM hotelemployeeloanrepayments rp
            WHERE  rp.hotelemployeeloanid = v_id AND rp.repaymentdate < v_cut AND rp.hotelpayrollrunid IS NOT NULL
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'payroll', 'Payroll #' || x.hotelpayrollrunid, x.amount, NULL, NULL,
                'decrease', x.repaymentdate::timestamp, 'payroll', x.hotelpayrollrunid::text, 'Payroll #' || x.hotelpayrollrunid, 'later', 'verified',
                'payroll', p_status => x.status, p_seq => 211, p_detail => 'Repaid by deduction from wages.');
        END LOOP;
        SELECT COALESCE(SUM(rp.amount), 0) INTO v_n
        FROM   hotelemployeeloanrepayments rp
        WHERE  rp.hotelemployeeloanid = v_id AND rp.repaymentdate < v_cut AND (rp.status = 'Posted' OR rp.reversedat >= v_cut);
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', 'Repaid to date', v_n, p_seq => 300, p_sensitivity => 'payroll');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed',
            CASE WHEN p_asof IS NULL THEN r.outstandingbalance ELSE GREATEST(COALESCE(r.totalrepayable, r.principalamount) - v_n, 0) END,
            p_seq => 301, p_sensitivity => 'payroll');
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'owner-money' THEN
        SELECT * INTO r FROM hotelownermoney o WHERE o.hotelownermoneyid = v_id AND lower(o.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'owner-money', COALESCE(r.transactionnumber, 'Owner money #' || v_id), r.amount,
            NULL, NULL, 'none', r.transactiondate::timestamp, 'owner-money', v_id::text, COALESCE(r.transactionnumber, 'Owner money #' || v_id), 'self',
            'verified', NULL, NULL, r.transactiontype || COALESCE(' · ' || r.notes, ''), r.ownername, r.status, r.createdby);
        IF r.cashtransactionid IS NOT NULL AND r.transactiondate::timestamp < v_cut THEN
            v_keys := ARRAY['OwnerMoney:' || v_id];
            v_d2 := r.transactiondate::date;
            IF r.reversalcashtransactionid IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
                v_keys := v_keys || ('OwnerMoneyReversal:' || v_id);
                v_d2 := GREATEST(v_d2, r.reversedat::date);
            END IF;
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.transactiondate::date, v_d2, v_keys);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
            p_detail => 'Money the owner puts in or takes out is never income or expense.');
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat::timestamp IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat::timestamp, p_actor => r.reversedby,
                p_seq => 402, p_detail => r.reversalreason);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'loan' THEN
        SELECT * INTO r FROM hotelloans l WHERE l.hotelloanid = v_id AND lower(l.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan', COALESCE(r.loannumber, 'Loan #' || v_id), r.amountreceived, NULL, NULL,
            'none', r.loandate::timestamp, 'loan', v_id::text, COALESCE(r.loannumber, 'Loan #' || v_id), 'self', 'verified', NULL, NULL,
            r.notes, r.lendername, r.status, r.createdby);
        IF r.cashtransactionid IS NOT NULL AND r.loandate <= v_last THEN
            v_keys := ARRAY['FinancingLoan:' || v_id];
            v_d2 := r.loandate;
            IF r.reversalcashtransactionid IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
                v_keys := v_keys || ('FinancingLoanCancelled:' || v_id);
                v_d2 := GREATEST(v_d2, r.reversedat::date);
            END IF;
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.loandate, v_d2, v_keys);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
            p_detail => 'Borrowed money is a debt, not income. Only interest and fees on repayments are expenses.');
        v_n := 0;
        FOR x IN
            SELECT * FROM hotelloanpayments lp WHERE lp.hotelloanid = v_id AND lp.paymentdate < v_cut ORDER BY lp.paymentdate
        LOOP
            IF x.status = 'Posted' OR x.reversedat::timestamp >= v_cut THEN v_n := v_n + COALESCE(x.principalamount, 0); END IF;
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x.paymentnumber, 'Repayment #' || x.hotelloanpaymentid),
                x.totalamount, NULL, NULL, 'decrease', x.paymentdate::timestamp, 'loan-payment', x.hotelloanpaymentid::text,
                COALESCE(x.paymentnumber, 'Repayment #' || x.hotelloanpaymentid), 'later', 'verified', 'bank', p_status => x.status, p_seq => 200,
                p_detail => 'Principal ' || COALESCE(x.principalamount, 0) || ', interest ' || COALESCE(x.interestamount, 0)
                         || ', fees ' || COALESCE(x.feeamount, 0) || '.');
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Principal still owed',
            CASE WHEN p_asof IS NULL THEN r.outstandingprincipal ELSE GREATEST(r.originalprincipal - v_n, 0) END, p_seq => 301);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'loan-payment' THEN
        SELECT lp.*, l.lendername, l.loannumber INTO r
        FROM   hotelloanpayments lp JOIN hotelloans l ON l.hotelloanid = lp.hotelloanid
        WHERE  lp.hotelloanpaymentid = v_id AND lower(lp.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan-payment', COALESCE(r.paymentnumber, 'Repayment #' || v_id), r.totalamount,
            NULL, NULL, 'none', r.paymentdate::timestamp, 'loan-payment', v_id::text, COALESCE(r.paymentnumber, 'Repayment #' || v_id), 'self', 'verified',
            NULL, NULL, r.notes, r.lendername, r.status, r.createdby);
        IF r.cashtransactionid IS NOT NULL AND r.paymentdate::timestamp < v_cut THEN
            v_keys := ARRAY['FinancingLoanPayment:' || v_id];
            v_d2 := r.paymentdate::date;
            IF r.reversalcashtransactionid IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
                v_keys := v_keys || ('FinancingLoanPaymentReversal:' || v_id);
                v_d2 := GREATEST(v_d2, r.reversedat::date);
            END IF;
            RETURN QUERY SELECT * FROM public.fnti_hotel_fa(p_farmid, r.paymentdate::date, v_d2, v_keys);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'principal', 'Principal repaid', r.principalamount, NULL, NULL, 'decrease',
            r.paymentdate::timestamp, p_seq => 45, p_detail => 'Reduces the debt; not an expense.');
        RETURN NEXT public.fnti_effect('related', 'administrative', 'loan', COALESCE(r.loannumber, 'Loan #' || r.hotelloanid),
            p_sourcetype => 'loan', p_sourceid => r.hotelloanid::text, p_sourceref => COALESCE(r.loannumber, 'Loan #' || r.hotelloanid),
            p_relationship => 'source', p_seq => 200);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat::timestamp IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat::timestamp, p_actor => r.reversedby,
                p_seq => 402, p_detail => r.reversalreason);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'cash-transfer' THEN
        SELECT t.*, btrim(fa.accountname) AS fromname, btrim(ta.accountname) AS toname INTO r
        FROM   hotelcashtransfers t
        LEFT   JOIN hotelcashaccounts fa ON fa.hotelcashaccountid = t.fromhotelcashaccountid
        LEFT   JOIN hotelcashaccounts ta ON ta.hotelcashaccountid = t.tohotelcashaccountid
        WHERE  t.hotelcashtransferid = v_id AND lower(t.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'cash-transfer', COALESCE(r.transfernumber, 'Transfer #' || v_id), r.amount,
            NULL, NULL, 'none', r.transferdate::timestamp, 'cash-transfer', v_id::text, COALESCE(r.transfernumber, 'Transfer #' || v_id), 'self', 'verified',
            'bank', NULL, r.notes, NULL, r.status, r.createdby);
        IF r.outgoingcashtransactionid IS NOT NULL AND r.transferdate::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
                'decrease', r.transferdate::timestamp, p_sensitivity => 'bank', p_seq => 31, p_detail => 'From the transfer record.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
                'increase', r.transferdate::timestamp, p_sensitivity => 'bank', p_seq => 30, p_detail => 'From the transfer record.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Company cash', p_verification => 'no_direct', p_seq => 32,
                p_detail => 'Moving money between your own accounts changes no company total: net cash movement is zero and profit is unchanged.');
        ELSIF r.outgoingcashtransactionid IS NULL THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not posted', p_verification => 'projected', p_seq => 902,
                p_detail => 'No money has moved for this transfer yet.');
        END IF;
        IF r.reversedat::timestamp IS NOT NULL AND r.reversedat::timestamp < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Transfer reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat::timestamp, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat::timestamp, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    RETURN;   -- unknown type: no header, the API answers 404
END;
$function$;

-- -----------------------------------------------------------------------------
-- Search for the Explorer page. One row per record, newest first. Guest
-- payments are listed by payment group (the shared payments page's id).
CREATE FUNCTION public.fnti_hotel_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                         p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH allrows AS (
        SELECT 'booking'::text AS type, b.hotelbookingid::text AS id, COALESCE(btrim(b.bookingref), 'Booking #' || b.hotelbookingid) AS reference,
               b.checkindate::timestamp AS bd, (b.checkindate || ' to ' || b.checkoutdate)::text AS description,
               NULLIF(btrim(COALESCE(g.firstname, '') || ' ' || COALESCE(g.lastname, '')), '')::text AS party,
               b.totalamount AS amount, btrim(b.status)::text AS status
        FROM   hotelbookings b LEFT JOIN hotelguests g ON g.hotelguestid = b.hotelguestid
        WHERE  lower(b.farmid) = lower(p_farmid) AND 'booking' = ANY(p_types)
        UNION ALL
        SELECT 'guest-payment', COALESCE(hp.paymentgroupid::text, MIN(hp.hotelpaymentid)::text),
               COALESCE(MIN(NULLIF(btrim(hp.reference), '')), 'Guest payment #' || MIN(hp.hotelpaymentid)), MIN(hp.paymentdate)::timestamp,
               'Booking ' || string_agg(DISTINCT btrim(b.bookingref), ', '),
               MIN(NULLIF(btrim(COALESCE(g.firstname, '') || ' ' || COALESCE(g.lastname, '')), '')),
               SUM(hp.amount), CASE WHEN BOOL_AND(hp.status = 'Void') THEN 'Reversed'
                                     WHEN BOOL_OR(hp.status = 'Void') THEN 'Partly reversed' ELSE 'Posted' END
        FROM   hotelpayments hp
        LEFT   JOIN hotelbookings b ON b.hotelbookingid = hp.hotelbookingid
        LEFT   JOIN hotelguests g ON g.hotelguestid = b.hotelguestid
        WHERE  lower(hp.farmid) = lower(p_farmid) AND 'guest-payment' = ANY(p_types)
        GROUP  BY hp.paymentgroupid, CASE WHEN hp.paymentgroupid IS NULL THEN hp.hotelpaymentid END
        UNION ALL
        SELECT 'customer-payment', cp.hotelcustomerpaymentid::text, COALESCE(NULLIF(btrim(cp.reference), ''), 'Payment #' || cp.hotelcustomerpaymentid),
               cp.paymentdate::timestamp, cp.notes, c.customername, cp.amount, cp.status
        FROM   hotelcustomerpayments cp LEFT JOIN hotelcustomers c ON c.hotelcustomerid = cp.hotelcustomerid
        WHERE  lower(cp.farmid) = lower(p_farmid) AND cp.appliedgroupid IS NULL AND 'customer-payment' = ANY(p_types)
        UNION ALL
        SELECT 'deposit', d.hoteldepositid::text, COALESCE(NULLIF(btrim(d.reference), ''), 'Deposit #' || d.hoteldepositid), d.createdat::timestamp,
               btrim(d.deposittype) || COALESCE(' · Booking ' || btrim(b.bookingref), ''), NULL, d.amount, btrim(d.deposittype)
        FROM   hoteldeposits d LEFT JOIN hotelbookings b ON b.hotelbookingid = d.hotelbookingid
        WHERE  lower(d.farmid) = lower(p_farmid) AND 'deposit' = ANY(p_types)
        UNION ALL
        SELECT 'restaurant-order', o.hotelrestaurantorderid::text, 'Restaurant order #' || o.hotelrestaurantorderid, o.ordertime::timestamp,
               COALESCE(o.settlement, 'Unsettled') || COALESCE(' · Table ' || NULLIF(btrim(o.tablenumber), ''), ''), NULL, o.totalamount,
               CASE WHEN o.reversalcashtransactionid IS NOT NULL OR o.cancelledat IS NOT NULL THEN 'Reversed' ELSE btrim(o.status) END
        FROM   hotelrestaurantorders o WHERE lower(o.farmid) = lower(p_farmid) AND 'restaurant-order' = ANY(p_types)
        UNION ALL
        SELECT 'expense', e.hotelexpenseid::text, 'Expense #' || e.hotelexpenseid, e.expensedate::timestamp,
               COALESCE(btrim(e.category) || ': ', '') || COALESCE(btrim(e.description), ''),
               COALESCE(s.suppliername, NULLIF(btrim(e.paidto), ''), NULLIF(btrim(e.vendor), '')), e.amount, btrim(e.status)
        FROM   hotelexpenses e LEFT JOIN hotelsuppliers s ON s.hotelsupplierid = e.hotelsupplierid
        WHERE  lower(e.farmid) = lower(p_farmid) AND 'expense' = ANY(p_types)
        UNION ALL
        SELECT 'purchase', p.purchaseid::text, 'PO-' || p.purchaseid, p.purchasedate::timestamp,
               btrim(i.name) || ' · ' || trim_scale(p.quantity) || COALESCE(' ' || p.unit, ''), COALESCE(s.suppliername, p.suppliername),
               p.totalcost, p.status
        FROM   hotelsupplypurchases p
        JOIN   hotelinventoryitems i ON i.hotelinventoryitemid = p.hotelinventoryitemid
        LEFT   JOIN hotelsuppliers s ON s.hotelsupplierid = p.hotelsupplierid
        WHERE  lower(p.farmid) = lower(p_farmid) AND 'purchase' = ANY(p_types)
        UNION ALL
        SELECT 'supplier-payment', sp.hotelsupplierpaymentid::text, COALESCE(NULLIF(btrim(sp.reference), ''), 'Supplier payment #' || sp.hotelsupplierpaymentid),
               sp.paymentdate::timestamp, sp.notes, s.suppliername, sp.amount, sp.status
        FROM   hotelsupplierpayments sp LEFT JOIN hotelsuppliers s ON s.hotelsupplierid = sp.hotelsupplierid
        WHERE  lower(sp.farmid) = lower(p_farmid) AND 'supplier-payment' = ANY(p_types)
        UNION ALL
        SELECT 'internal-use', u.internalusageid::text, COALESCE(u.referenceno, 'Internal use #' || u.internalusageid), u.usagedate::timestamp,
               u.reason, u.recipientname, u.totalcostvalue, u.status
        FROM   hotelinternalusage u WHERE lower(u.farmid) = lower(p_farmid) AND 'internal-use' = ANY(p_types)
        UNION ALL
        SELECT 'payroll', pr.hotelpayrollrunid::text, 'Payroll #' || pr.hotelpayrollrunid, COALESCE(pr.paydate::timestamp, pr.createdat::timestamp),
               pr.periodstart || ' to ' || pr.periodend, NULL, pr.totalgrosspay, pr.status
        FROM   hotelpayrollruns pr WHERE lower(pr.farmid) = lower(p_farmid) AND 'payroll' = ANY(p_types)
        UNION ALL
        SELECT 'employee-loan', l.hotelemployeeloanid::text, COALESCE(l.loannumber, 'Advance #' || l.hotelemployeeloanid), l.disbursementdate::timestamp,
               l.loantype, l.staffname, l.principalamount, l.status
        FROM   hotelemployeeloans l WHERE lower(l.farmid) = lower(p_farmid) AND 'employee-loan' = ANY(p_types)
        UNION ALL
        SELECT 'owner-money', o.hotelownermoneyid::text, COALESCE(o.transactionnumber, 'Owner money #' || o.hotelownermoneyid), o.transactiondate::timestamp,
               o.transactiontype, o.ownername, o.amount, o.status
        FROM   hotelownermoney o WHERE lower(o.farmid) = lower(p_farmid) AND 'owner-money' = ANY(p_types)
        UNION ALL
        SELECT 'loan', l.hotelloanid::text, COALESCE(l.loannumber, 'Loan #' || l.hotelloanid), l.loandate::timestamp, l.notes, l.lendername,
               l.amountreceived, l.status
        FROM   hotelloans l WHERE lower(l.farmid) = lower(p_farmid) AND 'loan' = ANY(p_types)
        UNION ALL
        SELECT 'loan-payment', lp.hotelloanpaymentid::text, COALESCE(lp.paymentnumber, 'Repayment #' || lp.hotelloanpaymentid), lp.paymentdate::timestamp,
               lp.notes, l.lendername, lp.totalamount, lp.status
        FROM   hotelloanpayments lp JOIN hotelloans l ON l.hotelloanid = lp.hotelloanid
        WHERE  lower(lp.farmid) = lower(p_farmid) AND 'loan-payment' = ANY(p_types)
        UNION ALL
        SELECT 'cash-transfer', t.hotelcashtransferid::text, COALESCE(t.transfernumber, 'Transfer #' || t.hotelcashtransferid), t.transferdate::timestamp,
               t.notes, NULL, t.amount, t.status
        FROM   hotelcashtransfers t WHERE lower(t.farmid) = lower(p_farmid) AND 'cash-transfer' = ANY(p_types)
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

COMMENT ON FUNCTION public.fnti_hotel_impact(text, text, text, date) IS
    '660: Transaction Impact adapter for Hotel. Read-only; money and profit come from Hotel Financial Activity.';

COMMIT;
