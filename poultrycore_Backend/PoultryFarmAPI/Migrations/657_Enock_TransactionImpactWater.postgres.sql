-- =============================================================================
-- 657  Transaction Impact Explorer -- WATER adapter                (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Implements the 656 contract for Water companies:
--   fnti_water_types()                         record types with an impact view
--   fnti_water_impact(farm, type, id, asof)    SETOF ti_effect
--   fnti_water_search(...)                     Explorer page search
--
-- Where each number comes from (never recomputed here):
--   money & profit   Water Financial Activity (461) through fnti_fa_effects,
--                    i.e. spwatercashflow_detail + the 316 P&L detail. The
--                    keys are the ones 461 builds:
--                      Sale:N, Return:N, Expense:N          (P&L, merged with cash)
--                      Receipt:<waterpaymentid>, SaleResidual:<saleid>,
--                      ReceiptReversal:<id>, ExpensePayment:<allocationid>,
--                      SupplierPurchasePayment:<paymentid>, SupplierAdvanceOrDebt:<paymentid>,
--                      OwnerMoney:N, Loan:N, LoanPayment:N, EmployeeLoan:N ...
--                      PL:<line>:<reference>:<timestamp>    (matched by pattern)
--   stock            waterstocktransactions (Sale / Return by relatedsaleid,
--                    InternalUse by relatedid, Restock by its note), lots
--                    (waterrawmaterialpurchases) and their draws
--                    (waterrawmaterialusage / usagebatch).
--   operations       the record itself (bags produced, bags returned ...).
--
-- Water facts the explanations must respect (found 2026-12-14):
--   * A sale's money is a SEPARATE record (waterpayments, keyed Receipt:N);
--     461's positions book the full sale as owed and each receipt as paid, so
--     the two together give the true balance. Both are shown in the sale's
--     story with the payment named as the source of the cash.
--   * Water's P&L charges no cost of goods to a sale; raw materials are
--     recognised as they are paid (cash basis) or when consumed in production
--     (deferred lots). A sale therefore shows NO COGS -- said explicitly, never
--     shown as a zero cost.
--   * Internal use writes a costing expense row that 431 keeps out of the P&L
--     and Cash Flow: stock moves, profit and cash do not.
--   * Cash transfers are not in Water Cash Flow; their two legs are read from
--     the transfer record and net to zero.
--   * Deposit / Overpayment credits are cash receipts that create a customer
--     credit, not a receivable payment (461 positions file them as the latter).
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
        WHERE  n.nspname = 'public' AND p.proname IN ('fnti_water_types', 'fnti_water_impact', 'fnti_water_search')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_water_types()
RETURNS TABLE(type text, label text, resource text, section text)
LANGUAGE sql IMMUTABLE AS $function$
    VALUES
        ('sale',              'Sale',                    'sales',              'Sales'),
        ('pending-sale',      'Sale awaiting approval',  'sales',              'Sales'),
        ('customer-payment',  'Customer payment',        'payments',           'Sales'),
        ('customer-refund',   'Customer refund',         'payments',           'Sales'),
        ('expense',           'Expense',                 'expenses',           'Expenses'),
        ('purchase',          'Supply purchase',         'supply-purchases',   'Inventory'),
        ('purchase-receipt',  'Purchase receipt',        'purchase-receipts',  'Inventory'),
        ('supplier-payment',  'Supplier payment',        'supplier-payments',  'Expenses'),
        ('production-batch',  'Production batch',        'production-batches', 'Production'),
        ('driver-return',     'Delivery return',         'driver-returns',     'Delivery'),
        ('internal-use',      'Internal use',            'internal-use',       'Inventory'),
        ('owner-money',       'Owner money',             'owner-money',        'Money'),
        ('loan',              'Loan received',           'loans',              'Money'),
        ('loan-payment',      'Loan repayment',          'loans',              'Money'),
        ('cash-transfer',     'Cash transfer',           'cash-transfers',     'Money'),
        ('payroll',           'Payroll run',             'payroll',            'Staff'),
        ('employee-loan',     'Staff advance',           'employee-loans',     'Staff')
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_water_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_id    int;
    v_cut   timestamp := COALESCE((p_asof + 1)::timestamp, 'infinity'::timestamp);  -- events strictly before
    r       record;
    x       record;
    v_d     date;
    v_d2    date;
    v_keys  text[];
    v_pats  text[];
    v_n     numeric;
    v_n2    numeric;
    v_party text;
    v_grp   uuid;
    v_ids   int[];
BEGIN
    IF p_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_grp := p_id::uuid;          -- a payment group (the payments page's id)
    ELSE
        BEGIN
            v_id := p_id::int;
        EXCEPTION WHEN others THEN
            RETURN;   -- not a Water id: the API answers 404
        END;
    END IF;

    -- =========================================================================
    IF p_type = 'sale' THEN
        SELECT s.*, c.name AS customername
        INTO   r
        FROM   watersales s LEFT JOIN watercustomers c ON c.watercustomerid = s.watercustomerid
        WHERE  s.watersaleid = v_id AND s.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.saledate::date;

        RETURN NEXT public.fnti_effect('header', 'administrative', 'sale', 'Sale #' || r.watersaleid, r.totalamount,
            NULL, NULL, 'none', r.saledate, 'sale', r.watersaleid::text, 'Sale #' || r.watersaleid, 'self', 'verified',
            NULL, NULL, CASE WHEN r.sourcetype = 'DeliveryRun' THEN 'Created by delivery return #' || r.sourceid ELSE r.notes END,
            COALESCE(r.customername, 'Walk-in'),
            CASE WHEN r.salereversalid IS NOT NULL THEN 'Reversed' ELSE r.status END, r.createdby);

        -- Money & profit as posted: the sale (revenue, receivable) and the
        -- payments taken WITH it (same day, entered at the sale).
        SELECT array_agg('Receipt:' || p.waterpaymentid)
        INTO   v_keys
        FROM   waterpayments p
        WHERE  p.watersaleid = v_id AND p.farmid = p_farmid
          AND  p.paymentdate::date = v_d
          AND  COALESCE(p.sourcetype, 'SaleEntry') IN ('SaleEntry', 'DeliveryRun');
        v_keys := ARRAY['Sale:' || v_id, 'SaleResidual:' || v_id] || COALESCE(v_keys, '{}');

        RETURN QUERY
            SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction,
                   (f).effectivedate,
                   CASE WHEN (f).sourcetype = 'Receipt' THEN 'customer-payment' ELSE (f).sourcetype END,
                   (f).sourceid, (f).sourceref,
                   CASE WHEN (f).sourcetype = 'Receipt' THEN 'payment' ELSE (f).relationship END,
                   (f).verification, (f).sensitivity, (f).resource,
                   CASE WHEN (f).sourcetype = 'Receipt' AND (f).effect LIKE 'cash_%'
                        THEN 'Recorded as its own payment (' || (f).sourceref || ') at the time of the sale. ' || COALESCE((f).detail, '')
                        ELSE (f).detail END,
                   (f).party, (f).status, (f).actor, (f).seq
            FROM   public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys) f;

        -- A reversed sale has left the P&L (461 reads Cancelled out of every
        -- period), so its revenue is no longer in Financial Activity.
        IF r.status = 'Cancelled' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed or cancelled',
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'This sale is cancelled, so Profit & Loss no longer counts its revenue in any period. '
                         || 'Its original revenue is shown from the sale record, not from the P&L.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'revenue', 'Original sale value', r.totalamount, NULL, NULL,
                'increase', r.saledate, 'sale', v_id::text, 'Sale #' || v_id, 'self', 'partial',
                p_detail => 'From the sale record. Reversed later; see related activity.', p_seq => 10);
        END IF;

        -- Stock: what left with this sale, per product, in the unit it was counted in.
        FOR x IN
            SELECT st.waterproductid, p.name, SUM(COALESCE(st.basequantity, st.quantity)) AS q,
                   MAX(CASE WHEN st.basequantity IS NOT NULL THEN COALESCE(p.baseunit, 'units') ELSE COALESCE(p.packagingunit, p.unit, 'units') END) AS u,
                   MIN(st.createddate) AS dt
            FROM   waterstocktransactions st LEFT JOIN waterproducts p ON p.waterproductid = st.waterproductid
            WHERE  st.relatedsaleid = v_id AND st.farmid = p_farmid AND st.txntype = 'Sale'
            GROUP  BY st.waterproductid, p.name
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.u,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.saledate, 'sale', v_id::text, 'Sale #' || v_id,
                'stock', 'verified', p_detail => 'Stock ledger: Sale', p_seq => 50);
        END LOOP;
        IF NOT FOUND AND r.sourcetype IS DISTINCT FROM 'DeliveryRun' AND EXISTS (SELECT 1 FROM watersaleitems i WHERE i.watersaleid = v_id) THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement',
                p_verification => 'expected_missing', p_seq => 901,
                p_detail => 'This sale has product lines but no Sale row in the stock ledger.');
        END IF;
        IF r.sourcetype = 'DeliveryRun' THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'no_stock', 'Stock', p_verification => 'no_direct', p_seq => 51,
                p_detail => 'Delivered stock left the warehouse when the vehicle was loaded; this sale records what the driver sold.');
            -- Water's P&L takes delivery income from the driver return (Return:N),
            -- not from the sales it creates: say so rather than show no revenue.
            IF NOT EXISTS (SELECT 1 FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, ARRAY['Sale:' || v_id], 'direct') q
                           WHERE (q).effect = 'revenue') THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 9,
                    p_detail => 'This sale was created by a driver return. Its revenue is recognised on that driver return, not again here.');
            END IF;
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', 'Delivery return #' || r.sourceid,
                p_sourcetype => 'driver-return', p_sourceid => r.sourceid::text, p_sourceref => 'Delivery return #' || r.sourceid,
                p_relationship => 'source', p_seq => 180,
                p_detail => 'The driver return that recorded this sale (and carries its revenue).');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of goods sold', p_verification => 'no_direct', p_seq => 25,
            p_detail => 'Water''s Profit & Loss does not charge a cost to each sale: materials are charged when paid for, or when used in production for deferred stock.');

        -- Related: later payments, reversals of payments, the sale reversal.
        FOR x IN
            SELECT p.* FROM waterpayments p
            WHERE  p.watersaleid = v_id AND p.farmid = p_farmid
              AND  NOT (p.paymentdate::date = v_d AND COALESCE(p.sourcetype, 'SaleEntry') IN ('SaleEntry', 'DeliveryRun'))
              AND  p.paymentdate < v_cut
            ORDER  BY p.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial',
                CASE WHEN public.fnwater_isnocashcredit(x.sourcetype) THEN 'credit_applied' ELSE 'cash_in' END,
                'Payment ' || COALESCE(x.paymentnumber, '#' || x.waterpaymentid), x.amount, NULL, NULL, 'increase',
                x.paymentdate, 'customer-payment', x.waterpaymentid::text, COALESCE(x.paymentnumber, 'Payment #' || x.waterpaymentid),
                'later', 'verified', NULL, NULL, 'Paid on its own date; reduced what the customer owed on this sale.',
                NULL, x.status, x.createdby, 200);
        END LOOP;
        FOR x IN
            SELECT p.* FROM waterpayments p
            WHERE  p.watersaleid = v_id AND p.farmid = p_farmid AND p.status = 'Reversed' AND p.reversedat < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Payment ' || COALESCE(x.paymentnumber, '#' || x.waterpaymentid),
                x.amount, NULL, NULL, 'decrease', x.reversedat, 'customer-payment', x.waterpaymentid::text,
                COALESCE(x.paymentnumber, 'Payment #' || x.waterpaymentid), 'reversal', 'verified',
                p_detail => 'This payment was reversed' || COALESCE(': ' || x.reversalreason, '') || '. The customer owes it again unless it was kept as credit.',
                p_actor => x.reversedby, p_seq => 210);
        END LOOP;
        FOR x IN
            SELECT * FROM watersalereversals v WHERE v.watersaleid = v_id AND v.farmid = p_farmid AND v.businessdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalamount, NULL, NULL,
                'decrease', x.businessdate::timestamp, 'sale', v_id::text, x.reversalnumber, 'reversal', 'verified',
                p_detail => 'Sale reversed' || COALESCE(' (' || x.reason || ')', '') || '. Payments: ' || COALESCE(x.paymenthandling, 'none')
                         || CASE WHEN x.creditcreated > 0 THEN '; kept as customer credit ' || x.creditcreated ELSE '' END
                         || CASE WHEN x.correctionsaleid IS NOT NULL THEN '; replaced by sale #' || x.correctionsaleid ELSE '' END || '.',
                p_actor => x.reversedby, p_seq => 220);
            IF x.correctionsaleid IS NOT NULL THEN
                RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Sale #' || x.correctionsaleid,
                    p_date => x.businessdate::timestamp, p_sourcetype => 'sale', p_sourceid => x.correctionsaleid::text,
                    p_sourceref => 'Sale #' || x.correctionsaleid, p_relationship => 'later', p_seq => 221,
                    p_detail => 'The corrected sale that replaced this one.');
            END IF;
        END LOOP;
        IF r.correctssaleid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Sale #' || r.correctssaleid,
                p_sourcetype => 'sale', p_sourceid => r.correctssaleid::text, p_sourceref => 'Sale #' || r.correctssaleid,
                p_relationship => 'reversal', p_seq => 222, p_detail => 'This sale corrects (replaces) an earlier, reversed sale.');
        END IF;

        -- Position now (or as of): what has been paid against it and what is left.
        SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.status IS DISTINCT FROM 'Reversed' OR p.reversedat >= v_cut), 0)
        INTO   v_n
        FROM   waterpayments p
        WHERE  p.watersaleid = v_id AND p.farmid = p_farmid AND p.paymentdate < v_cut;
        -- Walk-in money taken at the sale with no payment row behind it
        -- (SaleResidual) is only in watersales.amountpaid.
        v_n2 := CASE WHEN p_asof IS NULL THEN GREATEST(COALESCE(r.amountpaid, 0), v_n) ELSE v_n END;
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, LEAST(v_n2, r.totalamount),
            p_direction => 'none', p_seq => 300, p_detail => 'Payments recorded against this sale.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.customername, 'Customer'),
            CASE WHEN r.status = 'Cancelled' AND (r.salereversalid IS NOT NULL OR r.reversedat < v_cut) THEN 0
                 ELSE GREATEST(r.totalamount - v_n2, 0) END,
            p_direction => CASE WHEN r.totalamount - v_n2 > 0 THEN 'increase' ELSE 'none' END, p_seq => 301);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.salereversalid IS NOT NULL THEN 'Reversed' ELSE r.status END, p_seq => 302);

        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createddate,
            p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversalreason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'pending-sale' THEN
        SELECT * INTO r FROM poultrypendingsales ps WHERE ps.pendingsaleid = v_id AND ps.farmid = p_farmid AND ps.kind = 'water';
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'pending-sale', 'Pending sale #' || r.pendingsaleid, r.totalamount,
            NULL, NULL, 'none', r.saledate, 'pending-sale', v_id::text, 'Pending sale #' || r.pendingsaleid, 'self', 'verified',
            NULL, NULL, r.summary, r.customername, r.status, r.submittedby);
        IF r.status IN ('Waiting', 'Approving') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'revenue', 'Storefront sales', r.totalamount, NULL, NULL,
                'increase', r.saledate, p_verification => 'projected', p_seq => 10,
                p_detail => 'Expected on approval. The payment taken, if any, is recorded when it is approved.');
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', COALESCE(r.linecount, 0) || ' product line(s)',
                p_direction => 'decrease', p_date => r.saledate, p_verification => 'projected', p_seq => 50,
                p_detail => 'Stock leaves on approval, in the quantities on the sale lines.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted',
                p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted: no revenue, stock or cash moves until this sale is approved.');
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'rejected', r.decidedby, p_date => r.decidedat,
                p_actor => r.decidedby, p_detail => 'Rejected' || COALESCE(': ' || r.rejectionreason, '') || '. Nothing was posted.', p_seq => 401);
        ELSIF r.postedsaleid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'posted_as', 'Sale #' || r.postedsaleid,
                p_date => r.decidedat, p_sourcetype => 'sale', p_sourceid => r.postedsaleid::text,
                p_sourceref => COALESCE(r.postedsalelabel, 'Sale #' || r.postedsaleid), p_relationship => 'later', p_seq => 200,
                p_detail => 'Approved and posted as this sale. Its actual effects are on the sale.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.submittedby, p_date => r.submittedat,
            p_actor => r.submittedby, p_seq => 400);
        IF r.decidedat IS NOT NULL AND r.status <> 'Rejected' THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.decidedby, p_date => r.decidedat,
                p_actor => r.decidedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'customer-payment' THEN
        -- One customer payment may be split over several sales: Water stores a
        -- row per sale under one paymentgroupid, and the payments page lists
        -- the GROUP (its id is the group's uuid). A plain waterpaymentid opens
        -- its whole group too, so both entry points explain the same payment.
        SELECT array_agg(p.waterpaymentid ORDER BY p.waterpaymentid) INTO v_ids
        FROM   waterpayments p
        WHERE  p.farmid = p_farmid
          AND  (p.paymentgroupid = v_grp
                OR (v_grp IS NULL AND (p.waterpaymentid = v_id
                    OR p.paymentgroupid = (SELECT q.paymentgroupid FROM waterpayments q WHERE q.waterpaymentid = v_id AND q.farmid = p_farmid))));
        IF v_ids IS NULL THEN RETURN; END IF;
        SELECT p.*, c.name AS customername INTO r
        FROM   waterpayments p LEFT JOIN watercustomers c ON c.watercustomerid = p.watercustomerid
        WHERE  p.waterpaymentid = v_ids[1];
        SELECT SUM(p.amount) INTO v_n FROM waterpayments p WHERE p.waterpaymentid = ANY(v_ids);
        v_d := r.paymentdate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'customer-payment',
            COALESCE(r.paymentnumber, 'Payment #' || r.waterpaymentid), v_n, NULL, NULL, 'none', r.paymentdate,
            'customer-payment', p_id, COALESCE(r.paymentnumber, 'Payment #' || r.waterpaymentid), 'self', 'verified',
            NULL, NULL, COALESCE(r.sourcetype, 'Payment') || COALESCE(' · ' || r.paymentmethod, '')
                        || CASE WHEN cardinality(v_ids) > 1 THEN ' · split over ' || cardinality(v_ids) || ' sales' ELSE '' END,
            r.customername, r.status, r.createdby);

        IF r.watersaleid IS NULL AND public.fnwater_isnocashcredit(r.sourcetype) THEN
            -- Opening credit / credit note / kept-as-credit: no money moved.
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d,
                '{}'::text[], 'direct', 'posting',
                ARRAY['PL:CreditNotes:' || COALESCE(r.paymentnumber, '#') || ':%']);
            RETURN NEXT public.fnti_effect('direct', 'financial', 'position:CustomerCredit', COALESCE(r.customername, 'Customer'),
                v_n, NULL, NULL, 'increase', r.paymentdate, 'customer-payment', p_id, r.paymentnumber, 'self', 'verified',
                p_detail => 'Credit the customer can use against future sales.', p_seq => 40);
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'A ' || COALESCE(r.sourcetype, 'credit') || ' records credit without any money changing hands.');
        ELSE
            SELECT array_agg('Receipt:' || u.pid) INTO v_keys FROM unnest(v_ids) AS u(pid);
            RETURN QUERY
                SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys, 'direct', 'posting',
                    ARRAY['PL:DebtCollections:' || COALESCE(r.paymentnumber, '#') || ':%']) f
                -- A deposit / overpayment with no sale is a customer credit, not a
                -- receivable payment (461's positions file it as the latter).
                WHERE NOT (r.watersaleid IS NULL AND r.waterdebtid IS NULL AND (f).effect = 'position:CustomerReceivable');
            IF r.watersaleid IS NULL AND r.waterdebtid IS NULL THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'position:CustomerAdvance', COALESCE(r.customername, 'Customer'),
                    v_n, NULL, NULL, 'increase', r.paymentdate, 'customer-payment', p_id, r.paymentnumber, 'self', 'verified',
                    p_detail => 'Money received ahead of any sale: held as the customer''s credit, not revenue.', p_seq => 40);
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
                p_detail => CASE WHEN r.waterdebtid IS NOT NULL THEN 'A payment of an older debt; any P&L line it reaches is shown above.'
                                 ELSE 'Collecting a payment is not new revenue: the sale already recognised it.' END);
        END IF;
        FOR x IN SELECT p.* FROM waterpayments p WHERE p.waterpaymentid = ANY(v_ids) AND p.watersaleid IS NOT NULL ORDER BY p.waterpaymentid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Sale #' || x.watersaleid, x.amount,
                NULL, NULL, 'none', x.paymentdate, 'sale', x.watersaleid::text, 'Sale #' || x.watersaleid, 'allocation', 'verified',
                p_detail => 'This much of the payment was applied to that sale.', p_seq => 200);
        END LOOP;
        FOR x IN SELECT p.* FROM waterpayments p WHERE p.waterpaymentid = ANY(v_ids) AND p.status = 'Reversed' AND p.reversedat < v_cut
        LOOP
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, x.reversedat::date, x.reversedat::date,
                ARRAY['ReceiptReversal:' || x.waterpaymentid], 'related', 'reversal');
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Payment reversed', x.amount, NULL, NULL,
                'decrease', x.reversedat, p_relationship => 'reversal', p_actor => x.reversedby, p_seq => 210,
                p_detail => 'Reversed' || COALESCE(': ' || x.reversalreason, '') || '.');
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.status = 'Reversed' AND r.reversedat < v_cut THEN 'Reversed' ELSE COALESCE(r.status, 'Posted') END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createddate, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'customer-refund' THEN
        SELECT f.*, c.name AS customername INTO r
        FROM   watercustomerrefunds f LEFT JOIN watercustomers c ON c.watercustomerid = f.watercustomerid
        WHERE  f.refundid = v_id AND f.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'customer-refund', COALESCE(r.refundnumber, 'Refund #' || v_id),
            r.amount, NULL, NULL, 'none', r.refunddate::timestamp, 'customer-refund', v_id::text, r.refundnumber, 'self', 'verified',
            NULL, NULL, NULL, r.customername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, r.refunddate::date, r.refunddate::date,
            ARRAY['CustomerRefund:' || v_id]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'position:CustomerCredit', COALESCE(r.customername, 'Customer'), r.amount,
            NULL, NULL, 'decrease', r.refunddate::timestamp, p_seq => 40, p_detail => 'Customer credit paid back in money.');
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Refunding a customer''s credit is not an expense.');
        IF r.status = 'Reversed' AND r.reversedat < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, r.reversedat::date, r.reversedat::date,
                ARRAY['CustomerRefundReversal:' || v_id], 'related', 'reversal');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'expense' THEN
        SELECT e.*, s.suppliername INTO r
        FROM   waterexpenses e LEFT JOIN watersuppliers s ON s.watersupplierid = e.supplierid
        WHERE  e.waterexpenseid = v_id AND e.farmid = p_farmid AND COALESCE(e.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.expensedate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'expense', 'Expense #' || v_id, r.amount, NULL, NULL, 'none',
            r.expensedate, 'expense', v_id::text, 'Expense #' || v_id, 'self', 'verified', NULL, NULL,
            r.description || CASE WHEN r.sourcetype IS NOT NULL THEN ' (from ' || r.sourcetype || ')' ELSE '' END,
            COALESCE(r.suppliername, r.paidto), r.status, r.createdby);

        IF r.status IN ('Draft', 'Submitted') THEN
            v_n := CASE WHEN r.paymentmethod IN ('Credit', 'NonCash') THEN 0 ELSE COALESCE(r.amountpaid, r.amount) END;
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', 'Expense', r.amount, NULL, NULL, 'increase',
                r.expensedate, p_verification => 'projected', p_seq => 20, p_detail => 'Expected on approval.');
            IF v_n > 0 THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', v_n, NULL, NULL, 'decrease',
                    r.expensedate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31,
                    p_detail => 'Paid on approval, assuming the proposed payment goes through.');
            END IF;
            IF r.amount - v_n > 0 THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'position:SupplierPayable', COALESCE(r.suppliername, r.paidto, 'Supplier'),
                    r.amount - v_n, NULL, NULL, 'increase', r.expensedate, p_verification => 'projected', p_seq => 40,
                    p_detail => 'Left to pay after approval.');
            END IF;
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected',
                p_seq => 900, p_detail => 'This expense is ' || r.status || ': nothing reaches cash or profit until it is approved.');
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Rejected', p_verification => 'no_direct',
                p_seq => 900, p_detail => 'Rejected: nothing was posted.');
        ELSE
            -- Approved (or cancelled after approval): what 461 says about Expense:N
            -- on its date. A cancelled expense is read out of Cash Flow and the
            -- P&L for every period (430), so it is explained, not shown as zero.
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, ARRAY['Expense:' || v_id]);
            IF r.status = 'Cancelled' THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Cancelled', p_verification => 'historical_gap',
                    p_seq => 900, p_detail => 'Cancelled expenses are removed from Cash Flow and Profit & Loss in every period, so the original posting is not visible there any more.');
            ELSIF r.sourcetype = 'RawMaterialPurchase' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 20,
                    p_detail => 'This is the payment record of a supply purchase. Its profit effect is on the purchase (Raw materials line), not counted again here.');
            ELSIF r.sourcetype = 'WaterInternalUsage' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 20,
                    p_detail => 'A costing row of internal use: kept out of Profit & Loss and Cash Flow.');
            ELSIF r.paymentmethod = 'NonCash' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'A non-cash cost (stock used, depreciation or interest booked elsewhere): no money moved.');
            END IF;
            IF r.sourcetype IS NOT NULL THEN
                RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', r.sourcetype || ' #' || r.sourceid,
                    p_sourcetype => CASE r.sourcetype WHEN 'RawMaterialPurchase' THEN 'purchase' WHEN 'Payroll' THEN 'payroll' ELSE NULL END,
                    p_sourceid => r.sourceid::text, p_sourceref => r.sourcetype || ' #' || r.sourceid, p_relationship => 'posting',
                    p_seq => 190, p_detail => 'This expense was written by that record.');
            END IF;
        END IF;

        -- Later supplier payments against it.
        FOR x IN
            SELECT a.allocationid, a.amountapplied, a.fromcredit, sp.watersupplierpaymentid, sp.paymentdate, sp.status
            FROM   supplierpaymentallocation a JOIN watersupplierpayments sp ON sp.watersupplierpaymentid = a.paymentid
            WHERE  a.module = 'water' AND a.documenttype = 'Expense' AND a.documentid = v_id AND sp.farmid = p_farmid
              AND  sp.paymentdate < v_cut
            ORDER  BY sp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'cash_out' END,
                'Supplier payment #' || x.watersupplierpaymentid, x.amountapplied, NULL, NULL, 'decrease', x.paymentdate,
                'supplier-payment', x.watersupplierpaymentid::text, 'Supplier payment #' || x.watersupplierpaymentid, 'later', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'Paid later against this expense; reduced what is owed.');
        END LOOP;

        IF r.status NOT IN ('Draft', 'Submitted', 'Rejected') THEN
            SELECT COALESCE(SUM(a.amountapplied), 0) INTO v_n
            FROM   supplierpaymentallocation a JOIN watersupplierpayments sp ON sp.watersupplierpaymentid = a.paymentid
            WHERE  a.module = 'water' AND a.documenttype = 'Expense' AND a.documentid = v_id AND sp.farmid = p_farmid
              AND  COALESCE(a.status, 'Posted') <> 'Reversed' AND sp.paymentdate < v_cut;
            v_n2 := CASE WHEN r.paymentmethod IN ('Credit', 'NonCash') THEN 0 ELSE COALESCE(r.amountpaid, r.amount) END;
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, LEAST(v_n + v_n2, r.amount), p_seq => 300);
            IF r.paymentmethod <> 'NonCash' THEN
                RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, r.paidto, 'Supplier'),
                    CASE WHEN r.status = 'Cancelled' THEN 0 ELSE GREATEST(r.amount - v_n - v_n2, 0) END,
                    p_direction => CASE WHEN r.amount - v_n - v_n2 > 0 AND r.status <> 'Cancelled' THEN 'increase' ELSE 'none' END, p_seq => 301);
            END IF;
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase' THEN
        SELECT l.*, i.itemname, COALESCE(i.purchaseunitofmeasure, i.unitofmeasure) AS uom
        INTO   r
        FROM   waterrawmaterialpurchases l LEFT JOIN waterrawmaterialitems i ON i.waterrawmaterialitemid = l.waterrawmaterialitemid
        WHERE  l.waterrawmaterialpurchaseid = v_id AND l.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.purchasedate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase', 'Purchase #' || v_id, r.totalcost, NULL, NULL, 'none',
            r.purchasedate, 'purchase', v_id::text, 'Purchase #' || v_id, 'self', 'verified', NULL, NULL,
            r.itemname || ' · ' || r.quantity || ' ' || COALESCE(r.uom, ''), r.suppliername,
            CASE WHEN r.purchasereversalid IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, r.createdby);

        RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', r.itemname, NULL, r.quantity, r.uom, 'increase',
            r.purchasedate, 'purchase', v_id::text, 'Purchase #' || v_id, 'stock', 'verified', p_seq => 50,
            p_detail => 'A new stock lot of this item.');
        RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', r.itemname, r.totalcost, NULL, NULL, 'increase',
            r.purchasedate, 'purchase', v_id::text, 'Purchase #' || v_id, 'stock', 'verified', 'cost', p_seq => 51,
            p_detail => CASE WHEN COALESCE(r.deferredtotalcost, 0) > 0
                             THEN 'Held as stock (deferred cost ' || r.deferredtotalcost || '): charged to profit when it is used in production.'
                             ELSE 'Charged to profit as it is paid (Water raw materials are expensed when paid).' END);

        -- Money and profit on the purchase day: the paid-at-entry expense row
        -- (cash) and the raw-materials P&L line for this lot.
        v_keys := CASE WHEN r.linkedwaterexpenseid IS NOT NULL THEN ARRAY['Expense:' || r.linkedwaterexpenseid] ELSE '{}' END;
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys, 'direct', 'posting',
            ARRAY['PL:RawMaterials:Purchase #' || v_id || ':%']);
        IF COALESCE(r.deferredtotalcost, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'Buying deferred stock is not an expense: its cost reaches profit when the material is used.');
        END IF;
        IF r.totalcost - COALESCE(r.amountpaid, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'position:SupplierPayable', COALESCE(r.suppliername, 'Supplier'),
                r.totalcost - COALESCE(r.amountpaid, 0), NULL, NULL, 'increase', r.purchasedate, 'purchase', v_id::text,
                'Purchase #' || v_id, 'self', 'verified', p_seq => 40, p_detail => 'Not paid at the time of the purchase.');
        END IF;

        -- Related: supplier payments, use in production, reversal.
        FOR x IN
            SELECT a.amountapplied, a.fromcredit, sp.watersupplierpaymentid, sp.paymentdate, sp.status
            FROM   supplierpaymentallocation a JOIN watersupplierpayments sp ON sp.watersupplierpaymentid = a.paymentid
            WHERE  a.module = 'water' AND a.documenttype = 'RawMaterialPurchase' AND a.documentid = v_id AND sp.farmid = p_farmid
              AND  sp.paymentdate < v_cut ORDER BY sp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'cash_out' END,
                'Supplier payment #' || x.watersupplierpaymentid, x.amountapplied, NULL, NULL, 'decrease', x.paymentdate,
                'supplier-payment', x.watersupplierpaymentid::text, 'Supplier payment #' || x.watersupplierpaymentid, 'later', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'Paid later against this purchase.');
        END LOOP;
        FOR x IN
            SELECT u.waterproductionbatchid, b.batchnumber, MIN(u.useddate) AS dt, SUM(ub.quantitydrawn) AS q,
                   SUM(ub.quantitydrawn * COALESCE(ub.unitcostatdraw, 0)) AS cost
            FROM   waterrawmaterialusagebatch ub JOIN waterrawmaterialusage u ON u.waterrawmaterialusageid = ub.waterrawmaterialusageid
            LEFT   JOIN waterproductionbatches b ON b.waterproductionbatchid = u.waterproductionbatchid
            WHERE  ub.waterrawmaterialpurchaseid = v_id AND u.farmid = p_farmid AND COALESCE(u.isreversed, FALSE) = FALSE
              AND  u.useddate < v_cut
            GROUP  BY u.waterproductionbatchid, b.batchnumber ORDER BY MIN(u.useddate) LIMIT 200
        LOOP
            RETURN NEXT public.fnti_effect('related', 'inventory', 'material_consumed', COALESCE(x.batchnumber, 'Production'),
                x.cost, x.q, r.uom, 'decrease', x.dt, 'production-batch', x.waterproductionbatchid::text,
                COALESCE(x.batchnumber, 'Batch #' || x.waterproductionbatchid), 'later', 'verified', 'cost', p_seq => 210,
                p_detail => 'Drawn from this lot by a production batch.');
        END LOOP;
        FOR x IN SELECT * FROM waterpurchasereversals v WHERE v.waterrawmaterialpurchaseid = v_id AND v.farmid = p_farmid AND v.businessdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalcost, x.stockremoved, r.uom,
                'decrease', x.businessdate::timestamp, 'purchase', v_id::text, x.reversalnumber, 'reversal', 'verified',
                p_actor => x.reversedby, p_seq => 220,
                p_detail => 'Purchase reversed' || COALESCE(' (' || x.reason || ')', '') || '; payments: ' || COALESCE(x.paymenthandling, 'none')
                         || '. Profit & Loss drops a reversed purchase from every period.');
        END LOOP;

        SELECT COALESCE(SUM(a.amountapplied), 0) INTO v_n
        FROM   supplierpaymentallocation a JOIN watersupplierpayments sp ON sp.watersupplierpaymentid = a.paymentid
        WHERE  a.module = 'water' AND a.documenttype = 'RawMaterialPurchase' AND a.documentid = v_id
          AND  COALESCE(a.status, 'Posted') <> 'Reversed' AND sp.paymentdate < v_cut AND sp.farmid = p_farmid;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
            CASE WHEN r.purchasereversalid IS NOT NULL THEN 0 ELSE GREATEST(r.totalcost - COALESCE(r.amountpaid, 0) - v_n, 0) END,
            p_seq => 301, p_direction => 'none');
        IF p_asof IS NULL THEN
            RETURN NEXT public.fnti_effect('position', 'inventory', 'stock_on_hand', r.itemname || ' (this lot)',
                CASE WHEN r.remainingquantity IS NULL OR r.quantity = 0 THEN NULL ELSE r.remainingquantity * r.totalcost / r.quantity END,
                r.remainingquantity, r.uom, p_sensitivity => 'cost', p_seq => 303);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase-receipt' THEN
        SELECT * INTO r FROM waterpurchasereceipts pr WHERE pr.waterpurchasereceiptid = v_id AND pr.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.purchasedate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase-receipt', r.receiptnumber, r.totalcost, NULL, NULL, 'none',
            r.purchasedate, 'purchase-receipt', v_id::text, r.receiptnumber, 'self', 'verified', NULL, NULL, r.notes,
            r.suppliername, r.status, r.createdby);
        SELECT array_agg('PL:RawMaterials:Purchase #' || l.waterrawmaterialpurchaseid || ':%') INTO v_pats
        FROM   waterpurchasereceiptlines l WHERE l.waterpurchasereceiptid = v_id;
        FOR x IN
            SELECT l.waterrawmaterialpurchaseid, l.quantity, l.linetotal, i.itemname, COALESCE(i.purchaseunitofmeasure, i.unitofmeasure) AS uom
            FROM   waterpurchasereceiptlines l
            JOIN   waterrawmaterialpurchases p ON p.waterrawmaterialpurchaseid = l.waterrawmaterialpurchaseid
            LEFT   JOIN waterrawmaterialitems i ON i.waterrawmaterialitemid = p.waterrawmaterialitemid
            WHERE  l.waterpurchasereceiptid = v_id
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.itemname, NULL, x.quantity, x.uom, 'increase',
                r.purchasedate, 'purchase', x.waterrawmaterialpurchaseid::text, 'Purchase #' || x.waterrawmaterialpurchaseid,
                'line', 'verified', p_seq => 50);
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', x.itemname, x.linetotal, NULL, NULL, 'increase',
                r.purchasedate, 'purchase', x.waterrawmaterialpurchaseid::text, 'Purchase #' || x.waterrawmaterialpurchaseid,
                'line', 'verified', 'cost', p_seq => 51);
        END LOOP;
        v_keys := CASE WHEN r.watersupplierpaymentid IS NOT NULL
                       THEN ARRAY['SupplierPurchasePayment:' || r.watersupplierpaymentid, 'SupplierAdvanceOrDebt:' || r.watersupplierpaymentid]
                       ELSE '{}' END;
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys, 'direct', 'payment', COALESCE(v_pats, '{}'));
        IF r.totalcost - COALESCE(r.amountpaidatreceipt, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'position:SupplierPayable', COALESCE(r.suppliername, 'Supplier'),
                r.totalcost - COALESCE(r.amountpaidatreceipt, 0), NULL, NULL, 'increase', r.purchasedate, p_seq => 40,
                p_detail => 'Not paid at receipt.');
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Receipt reversed', r.totalcost, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'supplier-payment' THEN
        SELECT sp.*, s.suppliername INTO r
        FROM   watersupplierpayments sp LEFT JOIN watersuppliers s ON s.watersupplierid = sp.supplierid
        WHERE  sp.watersupplierpaymentid = v_id AND sp.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.paymentdate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'supplier-payment', 'Supplier payment #' || v_id, r.totalamount,
            NULL, NULL, 'none', r.paymentdate, 'supplier-payment', v_id::text, COALESCE(r.referenceno, 'Supplier payment #' || v_id),
            'self', 'verified', NULL, NULL, COALESCE(r.sourcetype, 'Payment') || COALESCE(' · ' || r.paymentmethod, ''),
            r.suppliername, r.status, r.createdby);
        SELECT array_agg('ExpensePayment:' || a.allocationid) INTO v_keys
        FROM   supplierpaymentallocation a WHERE a.module = 'water' AND a.paymentid = v_id AND a.documenttype = 'Expense';
        SELECT array_agg('PL:RawMaterials:Purchase #' || a.documentid || ':%') INTO v_pats
        FROM   supplierpaymentallocation a WHERE a.module = 'water' AND a.paymentid = v_id AND a.documenttype = 'RawMaterialPurchase';
        v_keys := ARRAY['SupplierPurchasePayment:' || v_id, 'SupplierAdvanceOrDebt:' || v_id] || COALESCE(v_keys, '{}');
        v_pats := COALESCE(v_pats, '{}') || ARRAY['PL:SupplierDebtPayments:%'];
        RETURN QUERY
            SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys, 'direct', 'posting', v_pats) f
            -- the debt-payments pattern is shared by every payment that day: keep only this one's
            WHERE NOT ((f).sourceref IS NOT NULL AND (f).effect IN ('expense') AND (f).detail LIKE '%SupplierDebtPayments%'
                       AND NOT EXISTS (SELECT 1 FROM supplierpaymentallocation a
                                       WHERE a.module = 'water' AND a.paymentid = v_id AND a.documenttype = 'SupplierDebt'));
        FOR x IN
            SELECT a.documenttype, a.documentid, a.amountapplied, a.fromcredit FROM supplierpaymentallocation a
            WHERE  a.module = 'water' AND a.paymentid = v_id ORDER BY a.allocationid
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'financial', 'payment_allocation', x.documenttype || ' #' || x.documentid,
                x.amountapplied, NULL, NULL, 'none', r.paymentdate,
                CASE x.documenttype WHEN 'Expense' THEN 'expense' WHEN 'RawMaterialPurchase' THEN 'purchase' ELSE NULL END,
                x.documentid::text, x.documenttype || ' #' || x.documentid, 'allocation', 'verified', p_seq => 45,
                p_detail => 'Applied to this document; it lowered what is owed on it.');
        END LOOP;
        IF r.status = 'Reversed' AND r.reversedat < v_cut THEN
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, r.reversedat::date, r.reversedat::date,
                ARRAY['SupplierPaymentReversal:' || v_id], 'related', 'reversal');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'production-batch' THEN
        SELECT b.*, p.name AS productname, COALESCE(p.packagingunit, 'bags') AS unitname INTO r
        FROM   waterproductionbatches b LEFT JOIN waterproducts p ON p.waterproductid = b.waterproductid
        WHERE  b.waterproductionbatchid = v_id AND b.farmid = p_farmid AND COALESCE(b.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.productiondate;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'production-batch', r.batchnumber, r.totalproductioncost, NULL, NULL,
            'none', r.productiondate::timestamp, 'production-batch', v_id::text, r.batchnumber, 'self', 'verified', 'cost', NULL,
            r.productname || ' · ' || r.bagsproduced || ' ' || r.unitname || ' produced', NULL, r.status, r.createdby);

        -- Output (operational record) and the stock it actually put on the shelf.
        SELECT COALESCE(SUM(st.quantity), 0), COUNT(*) INTO v_n, v_n2
        FROM   waterstocktransactions st
        WHERE  st.farmid = p_farmid AND st.txntype = 'Restock' AND st.note = 'Production batch ' || r.batchnumber;
        RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Approved' THEN 'direct' ELSE 'projected' END, 'operational',
            'production_output', r.productname, NULL, GREATEST(COALESCE(r.bagsproduced, 0) - COALESCE(r.damagedbags, 0), 0), r.unitname,
            'increase', r.productiondate::timestamp, p_verification => CASE WHEN r.status = 'Approved' THEN 'verified' ELSE 'projected' END,
            p_seq => 60, p_detail => r.bagsproduced || ' produced, ' || COALESCE(r.damagedbags, 0) || ' damaged (damaged bags never enter stock).');
        IF r.status = 'Approved' THEN
            IF v_n2 > 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', r.productname, NULL, v_n, r.unitname,
                    'increase', r.productiondate::timestamp, 'production-batch', v_id::text, r.batchnumber, 'stock', 'verified',
                    p_seq => 50, p_detail => 'Stock ledger: Restock "Production batch ' || r.batchnumber || '"');
            ELSE
                RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Finished stock',
                    p_verification => 'expected_missing', p_seq => 901,
                    p_detail => 'An approved batch should put its good bags into stock; no matching Restock row was found.');
            END IF;
        END IF;

        -- Materials drawn for this batch (their cost is the lot's cost, not a new one).
        FOR x IN
            SELECT i.itemname, COALESCE(i.unitofmeasure, '') AS uom, SUM(u.quantityused) AS q, SUM(u.totalcost) AS cost, MIN(u.useddate) AS dt
            FROM   waterrawmaterialusage u LEFT JOIN waterrawmaterialitems i ON i.waterrawmaterialitemid = u.waterrawmaterialitemid
            WHERE  u.waterproductionbatchid = v_id AND u.farmid = p_farmid AND COALESCE(u.isreversed, FALSE) = FALSE
            GROUP  BY i.itemname, i.unitofmeasure
        LOOP
            RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Approved' THEN 'direct' ELSE 'projected' END, 'inventory',
                'material_consumed', x.itemname, x.cost, x.q, x.uom, 'decrease', COALESCE(x.dt, r.productiondate::timestamp),
                'production-batch', v_id::text, r.batchnumber, 'production',
                CASE WHEN r.status = 'Approved' THEN 'verified' ELSE 'projected' END, 'cost', p_seq => 55,
                p_detail => 'Raw material drawn from stock lots for this batch.');
        END LOOP;

        IF r.status = 'Approved' THEN
            SELECT array_agg('Expense:' || e.waterexpenseid) INTO v_keys
            FROM   waterexpenses e
            WHERE  e.farmid = p_farmid AND COALESCE(e.isdeleted, FALSE) = FALSE
              AND  (e.linkedwaterproductionbatchid = v_id
                    OR (e.sourcetype IN ('WaterPackagingConsumption', 'WaterTreatmentConsumption') AND e.sourceid = v_id));
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, COALESCE(v_keys, '{}'), 'direct', 'posting',
                ARRAY['PL:ProductionCost:' || r.batchnumber || ':%']);
            IF COALESCE(array_length(v_keys, 1), 0) > 0
               AND NOT EXISTS (SELECT 1 FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys, 'direct') q
                               WHERE (q).effect IN ('cash_out', 'cash_in')) THEN
                -- Linked costs, but none paid in cash on the batch date.
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'No money moved on the batch date: the costs linked above were on credit or are paid separately.');
            END IF;
            IF COALESCE(array_length(v_keys, 1), 0) = 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'Producing water did not move money by itself; materials were paid for when they were bought.');
            END IF;
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'This batch is ' || COALESCE(r.status, 'Draft') || ': stock and costs post when it is approved.');
        END IF;

        FOR x IN
            SELECT * FROM waterproductionlosses l
            WHERE  l.farmid = p_farmid AND l.sourcetype = 'ProductionBatch' AND l.sourceid = v_id AND COALESCE(l.isdeleted, FALSE) = FALSE
              AND  l.lossdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'operational', 'production_loss', 'Loss #' || x.waterproductionlossid, x.totalvalue,
                x.bagslost, 'bags', 'decrease', x.lossdate::timestamp, NULL, x.waterproductionlossid::text,
                'Loss #' || x.waterproductionlossid, 'later', 'verified', 'cost', p_seq => 210,
                p_detail => 'A production loss recorded against this batch (counted on the P&L as Production Losses; it does not move stock).');
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'driver-return' THEN
        SELECT d.* INTO r FROM waterdriverreturns d WHERE d.waterdriverreturnid = v_id AND d.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.returndate::date;
        v_d2 := GREATEST(v_d, COALESCE(r.approvedat::date, v_d));
        RETURN NEXT public.fnti_effect('header', 'administrative', 'driver-return', 'Delivery return #' || v_id,
            COALESCE(r.cashcollected, 0) + COALESCE(r.momocollected, 0) + COALESCE(r.bankcollected, 0) + COALESCE(r.creditsalesamount, 0),
            NULL, NULL, 'none', r.returndate, 'driver-return', v_id::text, 'Return #' || v_id, 'self', 'verified', NULL, NULL,
            'Loading #' || r.watervehicleloadingid, NULL, r.status, r.createdby);

        -- Driver accountability (operational facts from the return itself).
        RETURN NEXT public.fnti_effect('direct', 'operational', 'delivered_sold', 'Bags sold', NULL, r.bagssold, 'bags', 'none', r.returndate, p_seq => 60);
        IF COALESCE(r.bagsreturned, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', 'Returned to warehouse', NULL, r.bagsreturned, 'bags',
                'increase', r.returndate, p_seq => 50, p_detail => 'Unsold bags back from the vehicle (the vehicle''s stock was already counted out at loading).');
        END IF;
        IF COALESCE(r.bagsdamaged, 0) + COALESCE(r.missingbags, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'delivery_loss', 'Damaged / missing', NULL,
                COALESCE(r.bagsdamaged, 0) + COALESCE(r.missingbags, 0), 'bags', 'decrease', r.returndate, p_seq => 61);
        END IF;
        IF COALESCE(r.shortageamount, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'driver_shortage', 'Driver shortage', r.shortageamount, NULL, NULL,
                'increase', r.returndate, p_seq => 62, p_detail => 'Money the driver did not account for.');
        END IF;
        IF COALESCE(r.overageamount, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'driver_overage', 'Driver overage', r.overageamount, NULL, NULL,
                'increase', r.returndate, p_seq => 63);
        END IF;

        IF r.status = 'Approved' THEN
            SELECT array_agg('Receipt:' || p.waterpaymentid) INTO v_keys
            FROM   waterpayments p JOIN watersales s ON s.watersaleid = p.watersaleid
            WHERE  s.farmid = p_farmid AND s.sourcetype = 'DeliveryRun' AND s.sourceid = v_id;
            v_keys := ARRAY['Return:' || v_id] || COALESCE(v_keys, '{}');
            RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, LEAST(v_d, v_d2), v_d2, v_keys, 'direct', 'posting',
                ARRAY['PL:DeliveryExpenses:%']) f
                WHERE (f).detail NOT LIKE '%DeliveryExpenses%' OR EXISTS (SELECT 1 FROM waterdeliveryexpenses de WHERE de.waterdriverreturnid = v_id);
            FOR x IN SELECT s.watersaleid, s.totalamount, s.saledate FROM watersales s
                     WHERE s.farmid = p_farmid AND s.sourcetype = 'DeliveryRun' AND s.sourceid = v_id
            LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'posted_as', 'Sale #' || x.watersaleid, x.totalamount, NULL, NULL,
                    'none', x.saledate, 'sale', x.watersaleid::text, 'Sale #' || x.watersaleid, 'posting', 'verified', p_seq => 190,
                    p_detail => 'Customer sale created when this return was approved. Its revenue is the return''s collections above, not extra income.');
            END LOOP;
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', COALESCE(r.status, 'Draft'),
                p_verification => CASE WHEN r.status = 'Cancelled' THEN 'no_direct' ELSE 'projected' END, p_seq => 900,
                p_detail => CASE WHEN r.status = 'Cancelled' THEN 'Cancelled: no sales or payments are posted for it.'
                                 ELSE 'Not approved yet: its sales and payments are created on approval. Note: Water''s Profit & Loss already counts a draft return''s collections.' END);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'internal-use' THEN
        SELECT * INTO r FROM waterinternalusage u WHERE u.waterinternalusageid = v_id AND u.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'internal-use', COALESCE(r.referenceno, 'Internal use #' || v_id),
            r.totalcostvalue, NULL, NULL, 'none', r.usagedate, 'internal-use', v_id::text, r.referenceno, 'self', 'verified', 'cost', NULL,
            COALESCE(r.category, '') || COALESCE(' · ' || r.reason, ''), r.recipientname, r.status, r.createdby);
        FOR x IN
            SELECT p.name, COALESCE(p.baseunit, 'units') AS u, i.stockquantity, i.totalcost
            FROM   waterinternalusageitems i LEFT JOIN waterproducts p ON p.waterproductid = i.waterproductid
            WHERE  i.waterinternalusageid = v_id
        LOOP
            RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'direct' END, 'inventory', 'inventory_qty',
                x.name, NULL, x.stockquantity, x.u, 'decrease', r.usagedate,
                p_verification => CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'verified' END, p_seq => 50);
            RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'direct' END, 'inventory', 'inventory_value',
                x.name, x.totalcost, NULL, NULL, 'decrease', r.usagedate,
                p_verification => CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'verified' END, p_sensitivity => 'cost', p_seq => 51);
        END LOOP;
        IF r.status <> 'Draft' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'Water''s Profit & Loss does not charge internal use: the stock leaves, profit does not change.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Using your own stock moves no money.');
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Internal use reversed', r.totalcostvalue, NULL, NULL,
                'decrease', r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_sensitivity => 'cost', p_seq => 220,
                p_detail => 'Stock returned' || COALESCE(' (' || r.reversalreason || ')', '') || '.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.postedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat, p_actor => r.postedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    -- Money modules: owner money, loans, loan payments, staff advances.
    -- =========================================================================
    IF p_type = 'owner-money' THEN
        SELECT * INTO r FROM waterownermoney o WHERE o.waterownermoneyid = v_id AND o.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'owner-money', COALESCE(r.transactionnumber, 'Owner money #' || v_id),
            r.amount, NULL, NULL, 'none', r.transactiondate, 'owner-money', v_id::text, r.transactionnumber, 'self', 'verified', NULL, NULL,
            r.transactiontype || COALESCE(' · ' || r.notes, ''), r.ownername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, r.transactiondate::date, r.transactiondate::date, ARRAY['OwnerMoney:' || v_id]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue / expense', p_verification => 'no_direct', p_seq => 15,
            p_detail => CASE WHEN r.transactiontype = 'Draw' THEN 'An owner taking money out is a drawing, not an operating expense.'
                             ELSE 'Money the owner put in is financing, not sales revenue.' END);
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.amount, NULL, NULL, 'decrease', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. Reversed owner money is removed from Cash Flow entirely.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    IF p_type = 'loan' THEN
        SELECT * INTO r FROM waterloans l WHERE l.waterloanid = v_id AND l.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan', COALESCE(r.loannumber, 'Loan #' || v_id), r.amountreceived,
            NULL, NULL, 'none', r.loandate::timestamp, 'loan', v_id::text, r.loannumber, 'self', 'verified', NULL, NULL,
            'Principal ' || r.originalprincipal, r.lendername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, r.loandate, r.loandate, ARRAY['Loan:' || v_id]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Borrowed money must be paid back, so it is not revenue.');
        FOR x IN SELECT * FROM waterloanpayments lp WHERE lp.waterloanid = v_id AND lp.farmid = p_farmid AND lp.paymentdate < v_cut ORDER BY lp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x.paymentnumber, 'Repayment #' || x.waterloanpaymentid),
                x.totalamount, NULL, NULL, 'decrease', x.paymentdate, 'loan-payment', x.waterloanpaymentid::text,
                COALESCE(x.paymentnumber, 'Repayment #' || x.waterloanpaymentid), 'later', 'verified', p_status => x.status, p_seq => 200,
                p_detail => 'Principal ' || COALESCE(x.principalamount, 0) || ', interest ' || COALESCE(x.interestamount, 0) || ', fees ' || COALESCE(x.feeamount, 0) || '.');
        END LOOP;
        SELECT COALESCE(SUM(lp.principalamount), 0) INTO v_n FROM waterloanpayments lp
        WHERE  lp.waterloanid = v_id AND lp.farmid = p_farmid AND lp.status IS DISTINCT FROM 'Reversed' AND lp.paymentdate < v_cut;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.lendername, 'Lender'),
            CASE WHEN r.status IN ('Cancelled', 'Reversed') THEN 0 ELSE GREATEST(r.originalprincipal - v_n, 0) END, p_seq => 301,
            p_detail => 'Principal still owed.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    IF p_type = 'loan-payment' THEN
        SELECT lp.*, l.lendername, l.loannumber INTO r
        FROM   waterloanpayments lp JOIN waterloans l ON l.waterloanid = lp.waterloanid
        WHERE  lp.waterloanpaymentid = v_id AND lp.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.paymentdate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan-payment', COALESCE(r.paymentnumber, 'Repayment #' || v_id),
            r.totalamount, NULL, NULL, 'none', r.paymentdate, 'loan-payment', v_id::text, r.paymentnumber, 'self', 'verified', NULL, NULL,
            'Loan ' || COALESCE(r.loannumber, '#' || r.waterloanid), r.lendername, r.status, r.createdby);
        v_keys := ARRAY['LoanPayment:' || v_id]
               || CASE WHEN r.interestexpenseid IS NOT NULL THEN ARRAY['Expense:' || r.interestexpenseid] ELSE '{}' END
               || CASE WHEN r.feeexpenseid IS NOT NULL THEN ARRAY['Expense:' || r.feeexpenseid] ELSE '{}' END;
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d, v_keys);
        IF COALESCE(r.principalamount, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'principal_repaid', 'Principal', r.principalamount, NULL, NULL, 'decrease',
                r.paymentdate, p_seq => 42, p_detail => 'Repaying principal lowers the debt; it is not an expense.');
        END IF;
        RETURN NEXT public.fnti_effect('related', 'financial', 'loan', 'Loan ' || COALESCE(r.loannumber, '#' || r.waterloanid),
            p_sourcetype => 'loan', p_sourceid => r.waterloanid::text, p_sourceref => r.loannumber, p_relationship => 'allocation', p_seq => 190);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    IF p_type = 'employee-loan' THEN
        SELECT * INTO r FROM wateremployeeloans l WHERE l.wateremployeeloanid = v_id AND l.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'employee-loan', COALESCE(r.loannumber, 'Advance #' || v_id),
            r.principalamount, NULL, NULL, 'none', r.disbursementdate::timestamp, 'employee-loan', v_id::text, r.loannumber, 'self',
            'verified', 'payroll', NULL, r.loantype || COALESCE(' · ' || r.purpose, ''), NULL, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_fa_effects('water', p_farmid, r.disbursementdate, r.disbursementdate, ARRAY['EmployeeLoan:' || v_id]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Wages', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'An advance is owed back by the staff member; it is not a wage expense.');
        FOR x IN SELECT * FROM wateremployeeloanrepayments rp WHERE rp.wateremployeeloanid = v_id AND rp.repaymentdate < v_cut ORDER BY rp.repaymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.sourcetype = 'Payroll' THEN 'payroll_deduction' ELSE 'cash_in' END,
                'Repayment', x.amount, NULL, NULL, 'increase', x.repaymentdate::timestamp, NULL, NULL, NULL, 'later', 'verified', 'payroll',
                p_status => x.status, p_seq => 200,
                p_detail => CASE WHEN x.sourcetype = 'Payroll' THEN 'Deducted from pay (no cash moved).' ELSE 'Repaid in cash.' END);
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed by staff', r.outstandingbalance, p_sensitivity => 'payroll', p_seq => 301);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'cash-transfer' THEN
        SELECT t.*, fa.accountname AS fromname, ta.accountname AS toname INTO r
        FROM   watercashtransfers t
        LEFT   JOIN watercashaccounts fa ON fa.watercashaccountid = t.fromwatercashaccountid
        LEFT   JOIN watercashaccounts ta ON ta.watercashaccountid = t.towatercashaccountid
        WHERE  t.watercashtransferid = v_id AND t.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'cash-transfer', COALESCE(r.transfernumber, 'Transfer #' || v_id), r.amount,
            NULL, NULL, 'none', r.transferdate, 'cash-transfer', v_id::text, r.transfernumber, 'self', 'verified', NULL, NULL, r.notes,
            NULL, r.status, r.createdby);
        IF r.status IN ('Approved', 'Reversed') THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
                'decrease', r.transferdate, p_sensitivity => 'bank', p_seq => 31, p_detail => 'From the transfer record.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
                'increase', r.transferdate, p_sensitivity => 'bank', p_seq => 30, p_detail => 'From the transfer record.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Company cash', p_verification => 'no_direct', p_seq => 32,
                p_detail => 'Moving money between your own accounts changes no company total: net cash movement is zero and profit is unchanged.');
        ELSE
            RETURN NEXT public.fnti_effect('projected', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
                'decrease', r.transferdate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31);
            RETURN NEXT public.fnti_effect('projected', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
                'increase', r.transferdate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 30);
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Transfer reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'payroll' THEN
        SELECT * INTO r FROM waterpayrollruns pr WHERE pr.waterpayrollrunid = v_id AND pr.farmid = p_farmid AND COALESCE(pr.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'payroll', 'Payroll #' || v_id, r.totalgrosspay, NULL, NULL, 'none',
            r.paydate::timestamp, 'payroll', v_id::text, 'Payroll #' || v_id, 'self', 'verified', 'payroll', NULL,
            r.periodstart || ' to ' || r.periodend, NULL, r.status, r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_gross', 'Gross pay', r.totalgrosspay, p_sensitivity => 'payroll', p_seq => 60);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_deductions', 'Deductions', r.totaldeductions, p_sensitivity => 'payroll', p_seq => 61);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_net', 'Net pay', r.totalnetpay, p_sensitivity => 'payroll', p_seq => 62);
        IF r.status IN ('Approved', 'Paid') THEN
            SELECT array_agg('Expense:' || e.waterexpenseid), MIN(e.expensedate::date), MAX(e.expensedate::date) INTO v_keys, v_d, v_d2
            FROM   waterexpenses e
            WHERE  e.farmid = p_farmid AND e.sourcetype IN ('Payroll', 'PayrollEmployeeLoan') AND e.sourceid = v_id AND COALESCE(e.isdeleted, FALSE) = FALSE;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction,
                                    (f).effectivedate, (f).sourcetype, (f).sourceid, (f).sourceref, (f).relationship, (f).verification,
                                    COALESCE((f).sensitivity, 'payroll'), (f).resource, (f).detail, (f).party, (f).status, (f).actor, (f).seq
                             FROM public.fnti_fa_effects('water', p_farmid, v_d, v_d2, v_keys) f;
            ELSE
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Payroll expense', p_verification => 'expected_missing',
                    p_seq => 901, p_detail => 'An approved payroll run should have written its wage expense; none was found.');
            END IF;
            IF r.status = 'Approved' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'position:WagesPayable', 'Wages owed', r.totalnetpay, NULL, NULL, 'increase',
                    r.paydate::timestamp, p_sensitivity => 'payroll', p_seq => 40, p_detail => 'Approved but not yet paid: staff are owed their net pay.');
            END IF;
        ELSE
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', 'Wages', r.totalgrosspay, NULL, NULL, 'increase',
                r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 20, p_detail => 'Expected on approval.');
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.totalnetpay, NULL, NULL, 'decrease',
                r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 31, p_detail => 'Paid when marked paid.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.paidat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'paid', r.paidby, p_date => r.paidat, p_actor => r.paidby, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    RETURN;   -- unknown type: no header, the API answers 404
END;
$function$;

-- -----------------------------------------------------------------------------
-- Search for the Explorer page. One row per record, newest first.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_water_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                         p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH allrows AS (
        SELECT 'sale'::text AS type, s.watersaleid::text AS id, 'Sale #' || s.watersaleid AS reference, s.saledate AS bd,
               s.notes::text AS description, c.name::text AS party, s.totalamount AS amount,
               CASE WHEN s.salereversalid IS NOT NULL THEN 'Reversed' ELSE s.status END::text AS status
        FROM   watersales s LEFT JOIN watercustomers c ON c.watercustomerid = s.watercustomerid
        WHERE  s.farmid = p_farmid AND 'sale' = ANY(p_types)
        UNION ALL
        SELECT 'pending-sale', ps.pendingsaleid::text, 'Pending sale #' || ps.pendingsaleid, ps.saledate, ps.summary, ps.customername,
               ps.totalamount, ps.status
        FROM   poultrypendingsales ps WHERE ps.farmid = p_farmid AND ps.kind = 'water' AND 'pending-sale' = ANY(p_types)
        UNION ALL
        -- One row per PAYMENT (a group split over several sales is one payment).
        SELECT 'customer-payment', COALESCE(p.paymentgroupid::text, MIN(p.waterpaymentid)::text),
               COALESCE(MIN(p.paymentnumber), 'Payment #' || MIN(p.waterpaymentid)), MIN(p.paymentdate),
               MIN(COALESCE(p.sourcetype, 'Payment')) || CASE WHEN COUNT(*) > 1 THEN ' · ' || COUNT(*) || ' sales'
                                                            ELSE COALESCE(' · Sale #' || MIN(p.watersaleid), '') END,
               MIN(c.name), SUM(p.amount), MIN(COALESCE(p.status, 'Posted'))
        FROM   waterpayments p LEFT JOIN watercustomers c ON c.watercustomerid = p.watercustomerid
        WHERE  p.farmid = p_farmid AND 'customer-payment' = ANY(p_types)
        GROUP  BY COALESCE(p.paymentgroupid::text, p.waterpaymentid::text), p.paymentgroupid
        UNION ALL
        SELECT 'customer-refund', f.refundid::text, COALESCE(f.refundnumber, 'Refund #' || f.refundid), f.refunddate::timestamp, f.reason,
               c.name, f.amount, f.status
        FROM   watercustomerrefunds f LEFT JOIN watercustomers c ON c.watercustomerid = f.watercustomerid
        WHERE  f.farmid = p_farmid AND 'customer-refund' = ANY(p_types)
        UNION ALL
        SELECT 'expense', e.waterexpenseid::text, 'Expense #' || e.waterexpenseid, e.expensedate, e.description, e.paidto, e.amount, e.status
        FROM   waterexpenses e WHERE e.farmid = p_farmid AND COALESCE(e.isdeleted, FALSE) = FALSE AND 'expense' = ANY(p_types)
        UNION ALL
        SELECT 'purchase', l.waterrawmaterialpurchaseid::text, 'Purchase #' || l.waterrawmaterialpurchaseid, l.purchasedate,
               i.itemname || ' · ' || l.quantity, l.suppliername, l.totalcost,
               CASE WHEN l.purchasereversalid IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   waterrawmaterialpurchases l LEFT JOIN waterrawmaterialitems i ON i.waterrawmaterialitemid = l.waterrawmaterialitemid
        WHERE  l.farmid = p_farmid AND 'purchase' = ANY(p_types)
        UNION ALL
        SELECT 'purchase-receipt', pr.waterpurchasereceiptid::text, pr.receiptnumber, pr.purchasedate, pr.notes, pr.suppliername,
               pr.totalcost, pr.status
        FROM   waterpurchasereceipts pr WHERE pr.farmid = p_farmid AND 'purchase-receipt' = ANY(p_types)
        UNION ALL
        SELECT 'supplier-payment', sp.watersupplierpaymentid::text, COALESCE(sp.referenceno, 'Supplier payment #' || sp.watersupplierpaymentid),
               sp.paymentdate, sp.sourcetype, s.suppliername, sp.totalamount, sp.status
        FROM   watersupplierpayments sp LEFT JOIN watersuppliers s ON s.watersupplierid = sp.supplierid
        WHERE  sp.farmid = p_farmid AND 'supplier-payment' = ANY(p_types)
        UNION ALL
        SELECT 'production-batch', b.waterproductionbatchid::text, b.batchnumber, b.productiondate::timestamp,
               b.bagsproduced || ' produced', NULL, b.totalproductioncost, b.status
        FROM   waterproductionbatches b WHERE b.farmid = p_farmid AND COALESCE(b.isdeleted, FALSE) = FALSE AND 'production-batch' = ANY(p_types)
        UNION ALL
        SELECT 'driver-return', d.waterdriverreturnid::text, 'Delivery return #' || d.waterdriverreturnid, d.returndate,
               'Loading #' || d.watervehicleloadingid, NULL,
               COALESCE(d.cashcollected, 0) + COALESCE(d.momocollected, 0) + COALESCE(d.bankcollected, 0) + COALESCE(d.creditsalesamount, 0), d.status
        FROM   waterdriverreturns d WHERE d.farmid = p_farmid AND 'driver-return' = ANY(p_types)
        UNION ALL
        SELECT 'internal-use', u.waterinternalusageid::text, COALESCE(u.referenceno, 'Internal use #' || u.waterinternalusageid), u.usagedate,
               u.reason, u.recipientname, u.totalcostvalue, u.status
        FROM   waterinternalusage u WHERE u.farmid = p_farmid AND 'internal-use' = ANY(p_types)
        UNION ALL
        SELECT 'owner-money', o.waterownermoneyid::text, COALESCE(o.transactionnumber, 'Owner money #' || o.waterownermoneyid), o.transactiondate,
               o.transactiontype, o.ownername, o.amount, o.status
        FROM   waterownermoney o WHERE o.farmid = p_farmid AND 'owner-money' = ANY(p_types)
        UNION ALL
        SELECT 'loan', l.waterloanid::text, COALESCE(l.loannumber, 'Loan #' || l.waterloanid), l.loandate::timestamp, l.notes, l.lendername,
               l.amountreceived, l.status
        FROM   waterloans l WHERE l.farmid = p_farmid AND 'loan' = ANY(p_types)
        UNION ALL
        SELECT 'loan-payment', lp.waterloanpaymentid::text, COALESCE(lp.paymentnumber, 'Repayment #' || lp.waterloanpaymentid), lp.paymentdate,
               lp.notes, l.lendername, lp.totalamount, lp.status
        FROM   waterloanpayments lp JOIN waterloans l ON l.waterloanid = lp.waterloanid
        WHERE  lp.farmid = p_farmid AND 'loan-payment' = ANY(p_types)
        UNION ALL
        SELECT 'cash-transfer', t.watercashtransferid::text, COALESCE(t.transfernumber, 'Transfer #' || t.watercashtransferid), t.transferdate,
               t.notes, NULL, t.amount, t.status
        FROM   watercashtransfers t WHERE t.farmid = p_farmid AND 'cash-transfer' = ANY(p_types)
        UNION ALL
        SELECT 'payroll', pr.waterpayrollrunid::text, 'Payroll #' || pr.waterpayrollrunid, pr.paydate::timestamp,
               pr.periodstart || ' to ' || pr.periodend, NULL, pr.totalgrosspay, pr.status
        FROM   waterpayrollruns pr WHERE pr.farmid = p_farmid AND COALESCE(pr.isdeleted, FALSE) = FALSE AND 'payroll' = ANY(p_types)
        UNION ALL
        SELECT 'employee-loan', el.wateremployeeloanid::text, COALESCE(el.loannumber, 'Advance #' || el.wateremployeeloanid),
               el.disbursementdate::timestamp, el.purpose, NULL, el.principalamount, el.status
        FROM   wateremployeeloans el WHERE el.farmid = p_farmid AND 'employee-loan' = ANY(p_types)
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

COMMENT ON FUNCTION public.fnti_water_impact(text, text, text, date) IS
    '657: Transaction Impact adapter for Water. Read-only; money and profit come from Water Financial Activity (461).';

COMMIT;
