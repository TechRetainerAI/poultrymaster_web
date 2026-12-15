-- =============================================================================
-- 658  Transaction Impact Explorer -- POULTRY adapter              (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Implements the 656 contract for Poultry companies:
--   fnti_poultry_types()                         record types with an impact view
--   fnti_poultry_impact(farm, type, id, asof)    SETOF ti_effect
--   fnti_poultry_search(...)                     Explorer page search
--
-- Where each number comes from (never recomputed here):
--   money & profit   Poultry Financial Activity (sppoultryfinancialactivity_get,
--                    i.e. sppoultrycashflow_rows + the 272 P&L lines) through
--                    fnti_fa_effects. Keys as the FA builds them:
--                      Sale:<saleid>                 revenue + walk-in residual cash
--                      CustomerPayment:<id>          cash keyed by the MIN id of a
--                                                    payment group; positions keyed
--                                                    by EVERY id of the group
--                      Expense:<expenseid>           P&L expense merged with its cash
--                      SupplierPayment:<allocationid>   payment against an expense
--                      Cash:InventoryPurchase:<purchaseid>
--                      Cash:InventoryPurchasePayment:<allocationid>
--                      Cash:SupplierDebtPayment:<allocationid>
--                      Cash:SupplierAdvance:<paymentid>, Cash:SupplierPayment:<paymentid>
--                      Cash:BatchPurchase:<poultrycashtransactionid>
--                      Cash:CustomerRefund:<refundid>, Cash:EmployeeLoan:<loanid>
--                      OwnerMoney:N, Loan:N, LoanPayment:N, CashTransfer:N
--   stock            poultrystocktransactions (Sale/Bird Sale by relatedid or
--                    salelineid, Production/Mortality by production record,
--                    InternalUse by usage id, manual movements by manualmovementid)
--   birds            fnflock_birdpositionasof (flock + production is the authority)
--
-- Poultry facts the explanations must respect (found 2026-12-14):
--   * Poultry's P&L charges no cost to each sale: feed and medication are
--     charged when consumed (or bought, for EXPENSE_WHEN_PURCHASED items) and
--     birds when the batch is bought. A sale shows NO COGS, said explicitly.
--   * Revenue is retroactive: a reversed sale leaves every period, so its
--     original value is shown from the record, marked partial.
--   * The FA books a sale's receivable as only the UNPAID part, but its payment
--     rows also reduce the receivable. A payment taken at the sale therefore
--     contributes its cash here but NOT its receivable leg (it would count the
--     same money twice).
--   * Feed production payments are not read by Poultry Cash Flow: any amount
--     recorded as paid on a feed production batch is flagged, never shown as cash.
--   * Feed / medication consumption is ONE expense row per production record,
--     so a feed-usage entry or medication round that touched a record that also
--     carries other consumption is reported as a partial trace.
--   * Cost-only records (production, feed usage, medication, internal use, feed
--     production) and payroll keep their header amount NULL: the header is not
--     filtered by sensitivity, the effects are.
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
        WHERE  n.nspname = 'public' AND p.proname IN ('fnti_poultry_types', 'fnti_poultry_impact', 'fnti_poultry_search', 'fnti_poultry_fa')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_poultry_types()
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
        ('bird-batch',        'Bird batch',              'flock-batches',      'Birds'),
        ('production-record', 'Production record',       'production-records', 'Production'),
        ('feed-usage',        'Feed usage',              'feed-usage',         'Production'),
        ('medication',        'Medication given',        'medication',         'Production'),
        ('feed-production',   'Feed production batch',   'feed-production',    'Production'),
        ('bird-adjustment',   'Bird adjustment',         'stock',              'Birds'),
        ('internal-use',      'Internal use',            'internal-use',       'Inventory'),
        ('stock-movement',    'Stock movement',          'stock',              'Inventory'),
        ('owner-money',       'Owner money',             'owner-money',        'Money'),
        ('loan',              'Loan received',           'loans',              'Money'),
        ('loan-payment',      'Loan repayment',          'loans',              'Money'),
        ('cash-transfer',     'Cash transfer',           'cash-transfers',     'Money'),
        ('payroll',           'Payroll run',             'payroll',            'Staff'),
        ('employee-loan',     'Staff advance',           'employee-loans',     'Staff')
$function$;

-- -----------------------------------------------------------------------------
-- Financial Activity effects for a set of keys, read one business date at a
-- time (the FA costs ~150 ms a day, so a wide window is never used), and
-- attributed to the record that is being explained.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_poultry_fa(p_farmid text, p_dates date[], p_keys text[], p_type text, p_id text, p_ref text,
                                       p_kind text DEFAULT 'direct', p_rel text DEFAULT 'posting',
                                       p_positions boolean DEFAULT TRUE, p_sens text DEFAULT NULL)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    d date;
BEGIN
    IF p_keys IS NULL OR cardinality(p_keys) = 0 THEN RETURN; END IF;
    FOR d IN SELECT DISTINCT x FROM unnest(p_dates) x WHERE x IS NOT NULL ORDER BY 1
    LOOP
        RETURN QUERY
            SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction,
                   (f).effectivedate,
                   CASE WHEN m.isexp THEN 'expense' ELSE p_type END,
                   CASE WHEN m.isexp THEN (f).sourceid ELSE p_id END,
                   CASE WHEN m.isexp THEN 'Expense #' || (f).sourceid ELSE COALESCE(p_ref, (f).sourceref) END,
                   (f).relationship, (f).verification,
                   COALESCE((f).sensitivity, p_sens), (f).resource, (f).detail, (f).party, (f).status, (f).actor, (f).seq
            FROM   public.fnti_fa_effects('poultry', p_farmid, d, d, p_keys, p_kind, p_rel) f
            -- An automatic expense row (consumption, purchase, bird cost, payroll ...)
            -- keeps its own expense id: one record can own several of them
            -- (posted, reversed, re-posted), and each opens as an Expense.
            CROSS  JOIN LATERAL (SELECT p_type <> 'expense'
                                        AND (f).sourcetype IN ('Expense', 'PoultryFeedConsumption', 'PoultryMedicationConsumption',
                                                               'PoultryRawMaterialPurchase', 'MainFlockBatch', 'Payroll',
                                                               'PayrollEmployeeLoan', 'PayrollEmployeeCredit', 'PoultryInternalUsage',
                                                               'CapitalAsset', 'AssetDepreciation', 'LoanPaymentReversal') AS isexp) m
            WHERE  p_positions OR (f).effect NOT LIKE 'position:%';
    END LOOP;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_poultry_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_farm  text;
    v_id    int;
    v_cut   timestamp := COALESCE((p_asof + 1)::timestamp, 'infinity'::timestamp);  -- events strictly before
    v_asof  date := COALESCE(p_asof, CURRENT_DATE);
    r       record;
    x       record;
    v_d     date;
    v_keys  text[];
    v_dates date[];
    v_n     numeric;
    v_n2    numeric;
    v_grp   uuid;
    v_ids   int[];
    v_ref   text;
    v_found boolean;
BEGIN
    SELECT f.farmid::text INTO v_farm FROM farms f WHERE lower(f.farmid::text) = lower(p_farmid) LIMIT 1;
    v_farm := COALESCE(v_farm, p_farmid);

    IF p_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        v_grp := p_id::uuid;          -- a payment group (the payments page's id)
    ELSE
        BEGIN
            v_id := p_id::int;
        EXCEPTION WHEN others THEN
            RETURN;   -- not a Poultry id: the API answers 404
        END;
    END IF;
    IF v_grp IS NOT NULL AND p_type <> 'customer-payment' THEN RETURN; END IF;

    -- =========================================================================
    IF p_type = 'sale' THEN
        SELECT s.*, COALESCE(NULLIF(btrim(s.customername), ''), c.name::text) AS party
        INTO   r
        FROM   sale s LEFT JOIN customer c ON c.customerid = s.customerid
        WHERE  s.saleid = v_id AND lower(s.farmid::text) = lower(v_farm);
        IF NOT FOUND THEN RETURN; END IF;
        v_d   := r.saledate;
        v_ref := 'Sale #' || v_id;

        RETURN NEXT public.fnti_effect('header', 'administrative', 'sale', v_ref, r.totalamount,
            NULL, NULL, 'none', r.saledate::timestamp, 'sale', v_id::text, v_ref, 'self', 'verified',
            NULL, NULL, COALESCE(NULLIF(btrim(r.saledescription), ''), r.product), COALESCE(r.party, 'Walk-in'),
            COALESCE(r.status, 'Posted'), COALESCE(r.createdby, r.userid));

        -- Revenue and the walk-in residual cash, as posted. NOT the receivable:
        -- 290 books a sale's receivable as what is unpaid TODAY (current
        -- amountpaid) while every later payment still reduces it, so a sale paid
        -- later shows nothing owed at the sale. What was owed right after the
        -- sale is the total less the payments taken with it (below).
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[v_d], ARRAY['Sale:' || v_id], 'sale', v_id::text, v_ref) f
            WHERE (f).effect <> 'position:CustomerReceivable';
        IF COALESCE(r.status, 'Posted') = 'Posted' THEN
            SELECT COALESCE(SUM(p.amount), 0) INTO v_n
            FROM   poultrypayments p
            WHERE  p.saleid = v_id AND lower(p.farmid::text) = lower(v_farm)
              AND  p.paymentdate::date = v_d AND COALESCE(p.sourcetype, 'SaleEntry') = 'SaleEntry'
              AND  COALESCE(p.status, 'Posted') IN ('Posted', 'Reversed');
            v_n := CASE WHEN COALESCE(r.paid, false) AND NOT EXISTS (SELECT 1 FROM poultrypayments p WHERE p.saleid = v_id)
                        THEN 0 ELSE GREATEST(COALESCE(r.totalamount, 0) - v_n, 0) END;
            IF v_n > 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'position:CustomerReceivable', COALESCE(r.party, 'Customer'),
                    v_n, NULL, NULL, 'increase', r.saledate::timestamp, 'sale', v_id::text, v_ref, 'posting', 'verified',
                    p_detail => 'What the customer owed right after the sale: the total less what was paid with it.', p_seq => 40);
            END IF;
            SELECT COALESCE(SUM((f).amount), 0) INTO v_n2
            FROM   public.fnti_poultry_fa(v_farm, ARRAY[v_d], ARRAY['Sale:' || v_id], 'sale', v_id::text, v_ref) f
            WHERE  (f).effect = 'position:CustomerReceivable';
            IF v_n2 <> v_n THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'position:CustomerReceivable', 'Financial Activity receivable',
                    v_n2, p_verification => 'partial', p_seq => 905,
                    p_detail => 'Financial Activity shows ' || v_n2 || ' owed on this sale because it uses what is unpaid today, '
                             || 'while later payments still reduce the receivable. What was owed at the sale is shown above.');
            END IF;
        END IF;

        -- Payments taken WITH the sale (same day, entered at the sale). Cash
        -- only: the FA's sale receivable is already net of them.
        FOR x IN
            SELECT COALESCE(p.paymentgroupid::text, p.poultrypaymentid::text) AS gid,
                   MIN(p.poultrypaymentid) AS minid, SUM(p.amount) AS amt, MIN(p.paymentdate) AS pd,
                   MIN(COALESCE(p.paymentnumber, 'Payment #' || p.poultrypaymentid)) AS ref
            FROM   poultrypayments p
            WHERE  p.saleid = v_id AND lower(p.farmid::text) = lower(v_farm)
              AND  p.paymentdate::date = v_d
              AND  COALESCE(p.sourcetype, 'SaleEntry') = 'SaleEntry'
              AND  COALESCE(p.status, 'Posted') IN ('Posted', 'Reversed')
            GROUP  BY COALESCE(p.paymentgroupid::text, p.poultrypaymentid::text)
        LOOP
            IF NOT EXISTS (SELECT 1 FROM poultrypayments q
                           WHERE q.paymentgroupid::text = x.gid AND q.saleid IS DISTINCT FROM v_id) THEN
                RETURN QUERY
                    SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction,
                           (f).effectivedate, (f).sourcetype, (f).sourceid, (f).sourceref, 'payment', (f).verification,
                           (f).sensitivity, (f).resource,
                           'Recorded as its own payment (' || x.ref || ') at the time of the sale. ' || COALESCE((f).detail, ''),
                           (f).party, (f).status, (f).actor, (f).seq
                    FROM   public.fnti_poultry_fa(v_farm, ARRAY[x.pd::date], ARRAY['CustomerPayment:' || x.minid],
                                                  'customer-payment', x.gid, x.ref, 'direct', 'payment', FALSE) f;
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'cash_in', 'Payment taken at the sale', x.amt, NULL, NULL,
                    'increase', x.pd, 'customer-payment', x.gid, x.ref, 'payment', 'partial', 'bank', NULL,
                    'This sale''s share of one payment split over several sales; the cash account movement is the whole payment.',
                    p_seq => 30);
            END IF;
        END LOOP;

        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed',
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'This sale is reversed, so Profit & Loss no longer counts its revenue in any period. '
                         || 'Its original revenue is shown from the sale record, not from the P&L.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'revenue', 'Original sale value', r.totalamount, NULL, NULL,
                'increase', r.saledate::timestamp, 'sale', v_id::text, v_ref, 'self', 'partial',
                p_detail => 'From the sale record. Reversed later; see related activity.', p_seq => 10);
        END IF;

        -- Stock that left with this sale (eggs, birds, byproducts), per product.
        v_found := FALSE;
        FOR x IN
            SELECT st.poultryproductid, COALESCE(pp.name, 'Product') AS name, COALESCE(pp.unit, 'units') AS unit,
                   bool_or(st.txntype = 'Bird Sale') AS birds, SUM(st.quantity) AS q
            FROM   poultrystocktransactions st
            LEFT   JOIN poultryproducts pp ON pp.poultryproductid = st.poultryproductid
            WHERE  st.farmid = v_farm AND st.txntype IN ('Sale', 'Bird Sale')
              AND  (st.relatedid = v_id OR st.salelineid IN (SELECT l.salelineid FROM saleline l WHERE l.saleid = v_id))
            GROUP  BY st.poultryproductid, pp.name, pp.unit
        LOOP
            v_found := TRUE;
            RETURN NEXT public.fnti_effect('direct', 'inventory', CASE WHEN x.birds THEN 'bird_qty' ELSE 'inventory_qty' END,
                x.name, NULL, x.q, x.unit, CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.saledate::timestamp,
                'sale', v_id::text, v_ref, 'stock', 'verified', p_detail => 'Stock ledger: Sale', p_seq => 50);
        END LOOP;
        IF NOT v_found AND COALESCE(r.status, 'Posted') = 'Posted'
           AND EXISTS (SELECT 1 FROM saleline l JOIN poultryproducts pp ON pp.poultryproductid = l.poultryproductid
                       WHERE l.saleid = v_id AND (pp.israweggproduct OR pp.isbirdproduct)) THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement',
                p_verification => 'expected_missing', p_seq => 901,
                p_detail => 'This sale has egg or bird lines but no Sale row in the stock ledger.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of goods sold', p_verification => 'no_direct', p_seq => 25,
            p_detail => 'Poultry''s Profit & Loss does not charge a cost to each sale: feed and medication are charged when used '
                     || '(or bought), and birds when the batch is bought.');

        -- Related: later payments, credit applied, payment reversals, the sale reversal.
        FOR x IN
            SELECT p.* FROM poultrypayments p
            WHERE  p.saleid = v_id AND lower(p.farmid::text) = lower(v_farm)
              AND  NOT (p.paymentdate::date = v_d AND COALESCE(p.sourcetype, 'SaleEntry') = 'SaleEntry')
              AND  p.paymentdate < v_cut
            ORDER  BY p.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial',
                CASE WHEN x.sourcetype IN ('OpeningCredit', 'CreditNote') THEN 'credit_applied' ELSE 'cash_in' END,
                COALESCE(x.paymentnumber, 'Payment #' || x.poultrypaymentid), x.amount, NULL, NULL, 'increase',
                x.paymentdate, 'customer-payment', COALESCE(x.paymentgroupid::text, x.poultrypaymentid::text),
                COALESCE(x.paymentnumber, 'Payment #' || x.poultrypaymentid),
                'later', 'verified', NULL, NULL, 'Paid on its own date; reduced what the customer owed on this sale.',
                NULL, COALESCE(x.status, 'Posted'), x.createdby, 200);
        END LOOP;
        FOR x IN
            SELECT a.*, p.paymentnumber, p.paymentgroupid FROM customerpaymentallocation a
            LEFT   JOIN poultrypayments p ON p.poultrypaymentid = a.paymentid
            WHERE  a.saleid = v_id AND a.module = 'poultry' AND a.farmid = v_farm AND a.createdat < v_cut
              AND  p.saleid IS DISTINCT FROM v_id   -- a payment made ON this sale is already listed above
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                COALESCE(x.paymentnumber, 'Payment #' || x.paymentid), x.amountapplied, NULL, NULL, 'decrease', x.createdat,
                'customer-payment', COALESCE(x.paymentgroupid::text, x.paymentid::text), x.paymentnumber, 'allocation', 'verified',
                p_status => x.status, p_seq => 205, p_detail => 'Customer credit applied to this sale.');
        END LOOP;
        FOR x IN
            SELECT p.* FROM poultrypayments p
            WHERE  p.saleid = v_id AND lower(p.farmid::text) = lower(v_farm) AND p.status = 'Reversed' AND p.reversedat < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', COALESCE(x.paymentnumber, 'Payment #' || x.poultrypaymentid),
                x.amount, NULL, NULL, 'decrease', x.reversedat, 'customer-payment', COALESCE(x.paymentgroupid::text, x.poultrypaymentid::text),
                COALESCE(x.paymentnumber, 'Payment #' || x.poultrypaymentid), 'reversal', 'verified',
                p_detail => 'This payment was reversed' || COALESCE(': ' || x.reversalreason, '') || '. The customer owes it again unless it was kept as credit.',
                p_actor => x.reversedby, p_seq => 210);
        END LOOP;
        FOR x IN
            SELECT * FROM poultrysalereversals v WHERE v_id = ANY(v.saleids) AND v.farmid = v_farm AND v.businessdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalamount, NULL, NULL,
                'decrease', x.businessdate::timestamp, 'sale', v_id::text, x.reversalnumber, 'reversal', 'verified',
                p_detail => 'Sale reversed' || COALESCE(' (' || x.reason || ')', '') || '. Payments: ' || COALESCE(x.paymenthandling, 'none')
                         || CASE WHEN x.creditcreated > 0 THEN '; kept as customer credit ' || x.creditcreated ELSE '' END
                         || CASE WHEN x.cashreversed > 0 THEN '; cash handed back ' || x.cashreversed ELSE '' END
                         || CASE WHEN x.correctionsaleid IS NOT NULL THEN '; replaced by sale #' || x.correctionsaleid ELSE '' END || '.',
                p_actor => x.reversedby, p_seq => 220);
            IF x.correctionsaleid IS NOT NULL THEN
                RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Sale #' || x.correctionsaleid,
                    p_date => x.businessdate::timestamp, p_sourcetype => 'sale', p_sourceid => x.correctionsaleid::text,
                    p_sourceref => 'Sale #' || x.correctionsaleid, p_relationship => 'later', p_seq => 221,
                    p_detail => 'The corrected sale that replaced this one.');
            END IF;
        END LOOP;
        FOR x IN
            SELECT COALESCE(pp.name, 'Product') AS name, COALESCE(pp.unit, 'units') AS unit, SUM(st.quantity) AS q, MIN(st.createddate) AS dt
            FROM   poultrystocktransactions st LEFT JOIN poultryproducts pp ON pp.poultryproductid = st.poultryproductid
            WHERE  st.farmid = v_farm AND st.txntype = 'Sale Reversal' AND st.createddate < v_cut
              AND  (st.relatedid = v_id OR st.salelineid IN (SELECT l.salelineid FROM saleline l WHERE l.saleid = v_id))
            GROUP  BY pp.name, pp.unit
        LOOP
            RETURN NEXT public.fnti_effect('related', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.unit, 'increase', x.dt,
                'sale', v_id::text, v_ref, 'reversal', 'verified', p_detail => 'Stock returned by the sale reversal.', p_seq => 225);
        END LOOP;
        IF r.correctssaleid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Sale #' || r.correctssaleid,
                p_sourcetype => 'sale', p_sourceid => r.correctssaleid::text, p_sourceref => 'Sale #' || r.correctssaleid,
                p_relationship => 'reversal', p_seq => 222, p_detail => 'This sale corrects (replaces) an earlier, reversed sale.');
        END IF;
        IF r.flockid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'operational', 'flock',
                COALESCE((SELECT f.name FROM flock f WHERE f.flockid = r.flockid), 'Flock #' || r.flockid),
                p_relationship => 'attribution', p_seq => 230, p_detail => 'The flock this sale is attributed to.');
        END IF;

        -- Position now (or as of): what has been paid against it and what is left.
        IF p_asof IS NULL THEN
            v_n2 := CASE WHEN COALESCE(r.paid, FALSE) THEN r.totalamount ELSE LEAST(GREATEST(COALESCE(r.amountpaid, 0), 0), r.totalamount) END;
        ELSE
            SELECT COALESCE(SUM(p.amount) FILTER (WHERE p.status IS DISTINCT FROM 'Reversed' OR p.reversedat >= v_cut), 0)
            INTO   v_n
            FROM   poultrypayments p
            WHERE  p.saleid = v_id AND lower(p.farmid::text) = lower(v_farm) AND p.paymentdate < v_cut;
            SELECT v_n + COALESCE(SUM(a.amountapplied) FILTER (WHERE a.status = 'Posted' OR a.reversedat >= v_cut), 0)
            INTO   v_n2
            FROM   customerpaymentallocation a
            LEFT   JOIN poultrypayments p ON p.poultrypaymentid = a.paymentid
            WHERE  a.saleid = v_id AND a.module = 'poultry' AND a.farmid = v_farm AND a.createdat < v_cut
              AND  p.saleid IS DISTINCT FROM v_id;
            v_n2 := LEAST(v_n2, r.totalamount);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, v_n2,
            p_direction => 'none', p_seq => 300, p_detail => 'Payments recorded against this sale.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.party, 'Customer'),
            CASE WHEN r.status = 'Reversed' AND (p_asof IS NULL OR r.reversedat < v_cut) THEN 0
                 ELSE GREATEST(r.totalamount - v_n2, 0) END,
            p_direction => CASE WHEN r.totalamount - v_n2 > 0 THEN 'increase' ELSE 'none' END, p_seq => 301);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', COALESCE(r.status, 'Posted'), p_seq => 302);

        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', COALESCE(r.createdby, r.userid),
            p_date => COALESCE(r.createddate, r.datecreated), p_actor => COALESCE(r.createdby, r.userid), p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversalreason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'pending-sale' THEN
        SELECT * INTO r FROM poultrypendingsales ps
        WHERE  ps.pendingsaleid = v_id AND ps.farmid = v_farm AND ps.kind IN ('single', 'group');
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'pending-sale', 'Pending sale #' || r.pendingsaleid, r.totalamount,
            NULL, NULL, 'none', r.saledate, 'pending-sale', v_id::text, 'Pending sale #' || r.pendingsaleid, 'self', 'verified',
            NULL, NULL, r.summary, r.customername, r.status, r.submittedby);
        IF r.status IN ('Waiting', 'Approving', 'Pending', 'Failed') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'revenue', 'Sales', r.totalamount, NULL, NULL,
                'increase', r.saledate, p_verification => 'projected', p_seq => 10,
                p_detail => 'Expected on approval. The payment taken, if any, is recorded when it is approved.');
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', COALESCE(r.linecount, 0) || ' product line(s)',
                p_direction => 'decrease', p_date => r.saledate, p_verification => 'projected', p_seq => 50,
                p_detail => 'Eggs or birds leave stock on approval, in the quantities on the sale lines.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted',
                p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted: no revenue, stock or cash moves until this sale is approved.'
                         || CASE WHEN r.lasterror IS NOT NULL THEN ' Last approval attempt failed: ' || r.lasterror ELSE '' END);
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'rejected', r.decidedby, p_date => r.decidedat,
                p_actor => r.decidedby, p_detail => 'Rejected' || COALESCE(': ' || r.rejectionreason, '') || '. Nothing was posted.', p_seq => 401);
        ELSIF r.postedsaleid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'posted_as', 'Sale #' || r.postedsaleid,
                p_date => r.decidedat, p_sourcetype => 'sale', p_sourceid => r.postedsaleid::text,
                p_sourceref => COALESCE(r.postedsalelabel, 'Sale #' || r.postedsaleid), p_relationship => 'later', p_seq => 200,
                p_detail => 'Approved and posted as this sale. Its actual effects are on the sale.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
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
        -- A payment split over several sales is one row per sale under one
        -- paymentgroupid. Both the group uuid and any member id open the group.
        SELECT array_agg(p.poultrypaymentid ORDER BY p.poultrypaymentid) INTO v_ids
        FROM   poultrypayments p
        WHERE  lower(p.farmid::text) = lower(v_farm)
          AND  (p.paymentgroupid = v_grp
                OR (v_grp IS NULL AND (p.poultrypaymentid = v_id
                    OR p.paymentgroupid = (SELECT q.paymentgroupid FROM poultrypayments q
                                           WHERE q.poultrypaymentid = v_id AND lower(q.farmid::text) = lower(v_farm)))));
        IF v_ids IS NULL THEN RETURN; END IF;
        SELECT p.*, c.name::text AS customername INTO r
        FROM   poultrypayments p LEFT JOIN customer c ON c.customerid = p.customerid
        WHERE  p.poultrypaymentid = v_ids[1];
        SELECT SUM(p.amount) INTO v_n FROM poultrypayments p WHERE p.poultrypaymentid = ANY(v_ids);
        IF r.customername IS NULL THEN
            SELECT NULLIF(btrim(s.customername), '') INTO r.customername FROM sale s WHERE s.saleid = r.saleid;
        END IF;
        v_d   := r.paymentdate::date;
        v_ref := COALESCE(r.paymentnumber, 'Payment #' || r.poultrypaymentid);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'customer-payment', v_ref, v_n, NULL, NULL, 'none', r.paymentdate,
            'customer-payment', p_id, v_ref, 'self', 'verified',
            NULL, NULL, COALESCE(r.sourcetype, 'Payment') || COALESCE(' · ' || r.paymentmethod, '')
                        || CASE WHEN cardinality(v_ids) > 1 THEN ' · split over ' || cardinality(v_ids) || ' sales' ELSE '' END,
            r.customername, COALESCE(r.status, 'Posted'), r.createdby);

        IF r.sourcetype IN ('OpeningCredit', 'CreditNote') THEN
            -- Credit recorded without money changing hands.
            RETURN NEXT public.fnti_effect('direct', 'financial', 'position:CustomerCredit', COALESCE(r.customername, 'Customer'),
                v_n, NULL, NULL, 'increase', r.paymentdate, 'customer-payment', p_id, v_ref, 'self', 'verified',
                p_detail => 'Credit the customer can use against future sales.', p_seq => 40);
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'An ' || CASE WHEN r.sourcetype = 'OpeningCredit' THEN 'opening credit' ELSE 'credit note' END
                         || ' records credit without any money changing hands.');
            IF r.sourcetype = 'CreditNote' THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Credit note on Profit & Loss',
                    p_verification => 'partial', p_seq => 902,
                    p_detail => 'Profit & Loss shows credit notes on their own line, but Financial Activity does not carry them, '
                             || 'so no profit effect is shown here. Check the P&L credit notes line for this date.');
            END IF;
        ELSE
            SELECT array_agg('CustomerPayment:' || i) INTO v_keys FROM unnest(v_ids) i;
            RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[v_d], v_keys, 'customer-payment', p_id, v_ref);
            IF NOT EXISTS (SELECT 1 FROM poultrypayments p WHERE p.poultrypaymentid = ANY(v_ids) AND p.saleid IS NOT NULL) THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
                    p_detail => CASE WHEN r.sourcetype = 'Deposit' THEN 'Money paid in advance is held as customer credit, not revenue, until it is used on a sale.'
                                     WHEN r.debtid IS NOT NULL THEN 'A payment against an old debt: whether it counts on Profit & Loss follows the debt payment''s own setting.'
                                     ELSE 'Revenue was recognised when the sale happened, not when it was paid.' END);
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
                    p_detail => 'Revenue was recognised when the sale happened; this payment only settles what the customer owed.');
            END IF;
        END IF;

        -- Which sales it paid.
        FOR x IN
            SELECT p.saleid, SUM(p.amount) AS amt FROM poultrypayments p
            WHERE  p.poultrypaymentid = ANY(v_ids) AND p.saleid IS NOT NULL GROUP BY p.saleid ORDER BY p.saleid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Sale #' || x.saleid, x.amt, NULL, NULL,
                'decrease', r.paymentdate, 'sale', x.saleid::text, 'Sale #' || x.saleid, 'allocation', 'verified',
                p_detail => 'Applied to this sale.', p_seq => 190);
        END LOOP;
        FOR x IN
            SELECT a.* FROM customerpaymentallocation a
            WHERE  a.paymentid = ANY(v_ids) AND a.module = 'poultry' AND a.farmid = v_farm AND a.createdat < v_cut
              AND  NOT EXISTS (SELECT 1 FROM poultrypayments q WHERE q.poultrypaymentid = ANY(v_ids) AND q.saleid = a.saleid)
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'credit_applied', 'Sale #' || x.saleid, x.amountapplied, NULL, NULL,
                'decrease', x.createdat, 'sale', x.saleid::text, 'Sale #' || x.saleid, 'allocation', 'verified',
                p_status => x.status, p_seq => 195, p_detail => 'Credit from this payment used on a later sale.');
        END LOOP;
        FOR x IN
            SELECT f.*, l.amount AS lineamount FROM poultrycustomerrefundlines l JOIN poultrycustomerrefunds f ON f.refundid = l.refundid
            WHERE  l.poultrypaymentid = ANY(v_ids) AND f.refunddate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x.refundnumber, 'Refund #' || x.refundid),
                x.lineamount, NULL, NULL, 'decrease', x.refunddate::timestamp, 'customer-refund', x.refundid::text, x.refundnumber,
                'later', 'verified', p_status => x.status, p_seq => 200, p_detail => 'Part of this credit was handed back to the customer.');
        END LOOP;
        IF r.status = 'Reversed' AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Payment reversed', v_n, NULL, NULL, 'decrease',
                r.reversedat, 'customer-payment', p_id, v_ref, 'reversal', 'verified', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. Cash Flow shows the money going back out on the reversal date.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', COALESCE(r.status, 'Posted'), p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createddate, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'customer-refund' THEN
        SELECT f.*, c.name::text AS customername INTO r
        FROM   poultrycustomerrefunds f LEFT JOIN customer c ON c.customerid = f.customerid
        WHERE  f.refundid = v_id AND f.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.refundnumber, 'Refund #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'customer-refund', v_ref, r.amount, NULL, NULL, 'none',
            r.refunddate::timestamp, 'customer-refund', v_id::text, v_ref, 'self', 'verified', NULL, NULL, r.reason,
            r.customername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.refunddate::date], ARRAY['Cash:CustomerRefund:' || v_id],
                                                          'customer-refund', v_id::text, v_ref);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'position:CustomerCredit', COALESCE(r.customername, 'Customer'),
            r.amount, NULL, NULL, 'decrease', r.refunddate::timestamp, p_seq => 41, p_detail => 'Credit the customer held is used up by the refund.');
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Handing back money the customer paid in advance does not change revenue.');
        FOR x IN
            SELECT l.*, p.paymentnumber, p.paymentgroupid FROM poultrycustomerrefundlines l
            LEFT JOIN poultrypayments p ON p.poultrypaymentid = l.poultrypaymentid
            WHERE l.refundid = v_id
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                COALESCE(x.paymentnumber, 'Payment #' || x.poultrypaymentid), x.amount, NULL, NULL, 'decrease', r.refunddate::timestamp,
                'customer-payment', COALESCE(x.paymentgroupid::text, x.poultrypaymentid::text), x.paymentnumber, 'allocation', 'verified',
                p_seq => 190, p_detail => 'The credit this refund came out of.');
        END LOOP;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Refund reversed', r.amount, NULL, NULL, 'increase',
                r.reversedat, 'customer-refund', v_id::text, v_ref, 'reversal', 'verified', p_actor => r.reversedby, p_seq => 220,
                p_detail => COALESCE(r.reversalreason, 'Reversed') || '. The money is back and the customer holds the credit again.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'expense' THEN
        SELECT e.*, s.name::text AS suppliername INTO r
        FROM   expense e LEFT JOIN supplier s ON s.supplierid = e.supplierid
        WHERE  e.expenseid = v_id AND lower(e.farmid::text) = lower(v_farm);
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := 'Expense #' || v_id;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'expense', v_ref, r.amount, NULL, NULL, 'none', r.expensedate,
            'expense', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(NULLIF(btrim(r.description), ''), r.category), COALESCE(r.suppliername, NULLIF(btrim(r.supplier), '')),
            COALESCE(r.paymentstatus, CASE WHEN r.amountpaid IS NULL OR r.amountpaid >= r.amount THEN 'Paid'
                                           WHEN r.amountpaid > 0 THEN 'Partly paid' ELSE 'Unpaid' END),
            r.userid);
        v_keys := ARRAY[CASE WHEN r.sourcetype = 'LoanPayment' THEN 'LoanPayment:' || r.sourceid ELSE 'Expense:' || v_id END];
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.expensedate::date], v_keys, 'expense', v_id::text, v_ref,
                                                          p_sens => CASE WHEN r.sourcetype LIKE 'Payroll%' THEN 'payroll' END) f
            -- A loan repayment's interest/fee expense shares the repayment's FA
            -- event: only its expense belongs to this record; the repayment's
            -- cash and principal are on the loan repayment (linked below).
            WHERE NOT (r.sourcetype = 'LoanPayment' AND (f).effect NOT IN ('expense', 'cogs'))
              AND NOT ((f).effect = 'position:Inventory' AND r.sourcetype = 'PoultryRawMaterialPurchase' AND EXISTS (SELECT 1 FROM poultryrawmaterialpurchases pp WHERE pp.poultryrawmaterialpurchaseid = r.sourceid AND pp.costrecognitionmethod = 'EXPENSE_WHEN_PURCHASED'));
        -- 290's positions list an Inventory increase for every purchase, even
        -- one charged to profit when bought; with the expense above that would
        -- count the cost twice. Under EXPENSE_WHEN_PURCHASED the stock is not
        -- carried at value, so that line is left out and said so.
        IF r.sourcetype = 'PoultryRawMaterialPurchase' AND EXISTS (SELECT 1 FROM poultryrawmaterialpurchases pp WHERE pp.poultryrawmaterialpurchaseid = r.sourceid AND pp.costrecognitionmethod = 'EXPENSE_WHEN_PURCHASED') THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'position:Inventory', 'Inventory value',
                p_verification => 'partial', p_seq => 90,
                p_detail => 'Financial Activity also lists an inventory increase for this purchase. Its item is charged to profit when bought, so the stock is not carried at value and that line is not shown here (it would count the cost twice).');
        END IF;
        IF r.sourcetype = 'LoanPayment' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'This cost was paid as part of loan repayment #' || r.sourceid || '; the cash that left (principal and this cost together) is shown on that repayment.');
        END IF;
        IF r.financialcosttype = 'CapitalAsset' OR r.sourcetype = 'CapitalAsset' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'A capital asset is not an expense when bought; its cost is charged over time as depreciation.');
        ELSIF r.sourcetype = 'PoultryRawMaterialPurchase' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'cost_basis', 'Charged when bought', p_verification => 'verified', p_seq => 22,
                p_detail => 'This item is set to be expensed when purchased, so its cost reached Profit & Loss with the purchase.');
        END IF;

        -- Where an automatic expense came from.
        IF r.sourcetype IS NOT NULL AND r.sourceid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source',
                CASE r.sourcetype WHEN 'PoultryRawMaterialPurchase' THEN 'Purchase #' WHEN 'MainFlockBatch' THEN 'Bird batch #'
                                  WHEN 'PoultryFeedConsumption' THEN 'Production record #' WHEN 'PoultryMedicationConsumption' THEN 'Production record #'
                                  WHEN 'PoultryInternalUsage' THEN 'Internal use #' WHEN 'Payroll' THEN 'Payroll #'
                                  WHEN 'PayrollEmployeeLoan' THEN 'Payroll #' WHEN 'PayrollEmployeeCredit' THEN 'Payroll #'
                                  WHEN 'LoanPayment' THEN 'Loan repayment #' ELSE r.sourcetype || ' #' END || r.sourceid,
                p_sourcetype => CASE r.sourcetype WHEN 'PoultryRawMaterialPurchase' THEN 'purchase' WHEN 'MainFlockBatch' THEN 'bird-batch'
                                  WHEN 'PoultryFeedConsumption' THEN 'production-record' WHEN 'PoultryMedicationConsumption' THEN 'production-record'
                                  WHEN 'PoultryInternalUsage' THEN 'internal-use' WHEN 'Payroll' THEN 'payroll'
                                  WHEN 'PayrollEmployeeLoan' THEN 'payroll' WHEN 'PayrollEmployeeCredit' THEN 'payroll'
                                  WHEN 'LoanPayment' THEN 'loan-payment' END,
                p_sourceid => r.sourceid::text, p_relationship => 'production', p_seq => 180,
                p_detail => 'Written automatically by this record; change it there, not here.');
        END IF;

        -- Later supplier payments against this bill.
        FOR x IN
            SELECT a.*, sp.paymentdate, sp.referenceno FROM supplierpaymentallocation a
            JOIN   poultrysupplierpayments sp ON sp.poultrysupplierpaymentid = a.paymentid
            WHERE  a.module = 'poultry' AND a.farmid = v_farm AND a.documenttype = 'Expense' AND a.documentid = v_id
              AND  sp.paymentdate < v_cut
            ORDER  BY sp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'cash_out' END,
                COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid), x.amountapplied, NULL, NULL, 'decrease', x.paymentdate,
                'supplier-payment', x.paymentid::text, COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid), 'later', 'verified',
                p_status => x.status, p_seq => 200,
                p_detail => CASE WHEN x.status = 'Reversed' THEN 'Paid, then reversed.' ELSE 'Reduced what is owed on this bill.' END);
        END LOOP;
        SELECT COALESCE(SUM(a.amountapplied), 0) INTO v_n
        FROM   supplierpaymentallocation a JOIN poultrysupplierpayments sp ON sp.poultrysupplierpaymentid = a.paymentid
        WHERE  a.module = 'poultry' AND a.farmid = v_farm AND a.documenttype = 'Expense' AND a.documentid = v_id
          AND  a.status = 'Posted' AND sp.paymentdate >= v_cut;
        v_n2 := GREATEST(r.amount - COALESCE(r.amountpaid, r.amount) + v_n, 0);
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, NULLIF(btrim(r.supplier), ''), 'Supplier'),
            v_n2, p_direction => CASE WHEN v_n2 > 0 THEN 'increase' ELSE 'none' END, p_seq => 301,
            p_detail => 'Still owed on this bill.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.userid, p_date => r.createddate, p_actor => r.userid, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase' THEN
        SELECT pu.*, i.itemname::text AS itemname, i.unitofmeasure::text AS itemunit, i.category::text AS itemcategory INTO r
        FROM   poultryrawmaterialpurchases pu LEFT JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = pu.poultryrawmaterialitemid
        WHERE  pu.poultryrawmaterialpurchaseid = v_id AND pu.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.lotnumber, 'Purchase #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase', v_ref, r.totalcost, NULL, NULL, 'none', r.purchasedate,
            'purchase', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.itemname, 'Item') || ' · ' || r.quantity || COALESCE(' ' || r.itemunit, ''),
            r.suppliername, CASE WHEN r.purchasereversalid IS NOT NULL OR r.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(r.lotstatus, 'Posted') END,
            r.createdby);

        IF r.sourcefeedproductionbatchid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'This lot is the output of feed production: no money was paid for it.');
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source',
                COALESCE((SELECT b.batchnumber FROM poultryfeedproductionbatches b WHERE b.poultryfeedproductionbatchid = r.sourcefeedproductionbatchid),
                         'Feed production #' || r.sourcefeedproductionbatchid),
                p_sourcetype => 'feed-production', p_sourceid => r.sourcefeedproductionbatchid::text, p_relationship => 'production', p_seq => 180);
        ELSE
            SELECT array_agg('Expense:' || e.expenseid), array_agg(e.expensedate::date) INTO v_keys, v_dates
            FROM   expense e
            WHERE  lower(e.farmid::text) = lower(v_farm) AND e.sourcetype = 'PoultryRawMaterialPurchase' AND e.sourceid = v_id;
            v_found := v_keys IS NOT NULL;
            v_keys  := COALESCE(v_keys, '{}') || ARRAY['Cash:InventoryPurchase:' || v_id];
            v_dates := COALESCE(v_dates, '{}') || ARRAY[r.purchasedate::date];
            RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, 'purchase', v_id::text, v_ref) f
                WHERE NOT ((f).effect = 'position:Inventory' AND r.costrecognitionmethod = 'EXPENSE_WHEN_PURCHASED' AND v_found);
            -- 290's positions list an Inventory increase for every purchase, even
            -- one charged to profit when bought; with the expense above that would
            -- count the cost twice. Under EXPENSE_WHEN_PURCHASED the stock is not
            -- carried at value, so that line is left out and said so.
            IF r.costrecognitionmethod = 'EXPENSE_WHEN_PURCHASED' AND v_found THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'position:Inventory', 'Inventory value',
                    p_verification => 'partial', p_seq => 90,
                    p_detail => 'Financial Activity also lists an inventory increase for this purchase. Its item is charged to profit when bought, so the stock is not carried at value and that line is not shown here (it would count the cost twice).');
            END IF;
            IF NOT v_found THEN
                IF r.costrecognitionmethod = 'EXPENSE_WHEN_CONSUMED' THEN
                    RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                        p_detail => 'This item''s cost is held in stock and charged to Profit & Loss only as it is used.');
                    RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.itemname, 'Inventory'),
                        COALESCE(r.deferredtotalcost, r.totalcost), NULL, NULL, 'increase', r.purchasedate, 'purchase', v_id::text, v_ref,
                        'stock', 'verified', 'cost', p_detail => 'Cost held in stock until used.', p_seq => 52);
                ELSIF r.purchasereversalid IS NULL AND COALESCE(r.totalcost, 0) > 0 THEN
                    RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Purchase expense', p_verification => 'expected_missing',
                        p_seq => 901, p_detail => 'This item is expensed when purchased, but no expense row was found for this purchase.');
                END IF;
            END IF;
        END IF;
        IF r.purchasereversalid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'This purchase is reversed: Profit & Loss and Cash Flow read it as it stands now, so the effects shown may already exclude it.');
        END IF;

        RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.itemname, 'Item'), NULL,
            r.quantity * COALESCE(NULLIF(r.productionunitsperpurchaseunit, 0), 1),
            COALESCE(NULLIF(btrim(r.productionunit), ''), r.itemunit, 'units'), 'increase', r.purchasedate, 'purchase', v_id::text, v_ref,
            'stock', 'verified', p_detail => 'Lot received into stock.', p_seq => 50);

        -- Later supplier payments against it.
        FOR x IN
            SELECT a.*, sp.paymentdate, sp.referenceno FROM supplierpaymentallocation a
            JOIN   poultrysupplierpayments sp ON sp.poultrysupplierpaymentid = a.paymentid
            WHERE  a.module = 'poultry' AND a.farmid = v_farm AND a.documenttype = 'RawMaterialPurchase' AND a.documentid = v_id
              AND  sp.paymentdate < v_cut
            ORDER  BY sp.paymentdate
        LOOP
            -- When the purchase is expensed as it is paid, each payment wrote an
            -- expense of this purchase (shown above with its cash): the payment
            -- is then the link, not a second cash out.
            RETURN NEXT public.fnti_effect('related', 'financial',
                CASE WHEN x.fromcredit THEN 'credit_applied'
                     WHEN EXISTS (SELECT 1 FROM expense e WHERE lower(e.farmid::text) = lower(v_farm)
                                    AND e.sourcetype = 'PoultryRawMaterialPurchase' AND e.sourceid = v_id) THEN 'payment_allocation'
                     ELSE 'cash_out' END,
                COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid), x.amountapplied, NULL, NULL, 'decrease', x.paymentdate,
                'supplier-payment', x.paymentid::text, COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid), 'later', 'verified',
                p_status => x.status, p_seq => 200,
                p_detail => CASE WHEN EXISTS (SELECT 1 FROM expense e WHERE lower(e.farmid::text) = lower(v_farm)
                                    AND e.sourcetype = 'PoultryRawMaterialPurchase' AND e.sourceid = v_id)
                                 THEN 'Paid against this purchase; its cash is the expense row above.'
                                 ELSE 'Paid against this purchase.' END);
        END LOOP;
        -- Where the lot went (first 25 draws).
        FOR x IN
            SELECT SUM(ub.quantitydrawn) AS quantitydrawn, SUM(ub.quantitydrawn * COALESCE(ub.unitcostatdraw, 0)) AS cost,
                   u.useddate::date AS useddate, u.productionrecordid, u.poultryfeedproductionbatchid, COALESCE(u.isreversed, FALSE) AS isreversed,
                   count(*) AS draws
            FROM   poultryrawmaterialusagebatch ub JOIN poultryrawmaterialusage u ON u.poultryrawmaterialusageid = ub.poultryrawmaterialusageid
            WHERE  ub.poultryrawmaterialpurchaseid = v_id AND u.useddate < v_cut
            GROUP  BY u.useddate::date, u.productionrecordid, u.poultryfeedproductionbatchid, COALESCE(u.isreversed, FALSE)
            ORDER  BY 3 LIMIT 25
        LOOP
            RETURN NEXT public.fnti_effect('related', 'inventory', 'material_consumed', COALESCE(r.itemname, 'Item'),
                x.cost, x.quantitydrawn, COALESCE(NULLIF(btrim(r.productionunit), ''), r.itemunit),
                'decrease', x.useddate::timestamp,
                CASE WHEN x.productionrecordid IS NOT NULL THEN 'production-record' WHEN x.poultryfeedproductionbatchid IS NOT NULL THEN 'feed-production' END,
                COALESCE(x.productionrecordid, x.poultryfeedproductionbatchid)::text, NULL, 'later',
                CASE WHEN x.isreversed THEN 'partial' ELSE 'verified' END, 'cost',
                p_detail => CASE WHEN x.isreversed THEN 'Drawn, then reversed.' ELSE 'Drawn from this lot.' END
                         || CASE WHEN x.draws > 1 THEN ' (' || x.draws || ' draws that day)' ELSE '' END, p_seq => 210);
        END LOOP;
        FOR x IN SELECT * FROM poultrypurchasereversals v WHERE v.purchasereversalid = r.purchasereversalid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalcost, NULL, NULL, 'decrease',
                x.businessdate::timestamp, 'purchase', v_id::text, x.reversalnumber, 'reversal', 'verified', p_actor => x.reversedby, p_seq => 220,
                p_detail => 'Purchase reversed' || COALESCE(' (' || x.reason || ')', '') || '. Stock removed ' || COALESCE(x.stockremoved, 0)
                         || '; payments: ' || COALESCE(x.paymenthandling, 'none') || '.');
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'inventory', 'stock_on_hand', COALESCE(r.itemname, 'Item'), NULL,
            COALESCE(r.remainingquantity, 0), COALESCE(NULLIF(btrim(r.productionunit), ''), r.itemunit), p_seq => 300,
            p_detail => 'Still left in this lot today.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
            GREATEST(COALESCE(r.totalcost, 0) - COALESCE(r.amountpaid, 0), 0), p_seq => 301, p_detail => 'Still owed for this purchase today.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversalreason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase-receipt' THEN
        SELECT * INTO r FROM poultrypurchasereceipts pr WHERE pr.poultrypurchasereceiptid = v_id AND pr.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.receiptnumber, 'Receipt #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase-receipt', v_ref, r.totalcost, NULL, NULL, 'none',
            r.purchasedate, 'purchase-receipt', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.referenceno, r.notes), r.suppliername, r.status, r.createdby);
        SELECT array_agg(k), array_agg(dd) INTO v_keys, v_dates FROM (
            SELECT 'Expense:' || e.expenseid AS k, e.expensedate::date AS dd
            FROM   poultrypurchasereceiptlines l JOIN expense e ON e.sourcetype = 'PoultryRawMaterialPurchase' AND e.sourceid = l.poultryrawmaterialpurchaseid
            WHERE  l.poultrypurchasereceiptid = v_id AND lower(e.farmid::text) = lower(v_farm)
            UNION ALL
            SELECT 'Cash:InventoryPurchase:' || l.poultryrawmaterialpurchaseid, r.purchasedate::date
            FROM   poultrypurchasereceiptlines l WHERE l.poultrypurchasereceiptid = v_id AND l.poultryrawmaterialpurchaseid IS NOT NULL
            UNION ALL
            SELECT 'Cash:InventoryPurchasePayment:' || a.allocationid, r.purchasedate::date
            FROM   supplierpaymentallocation a
            WHERE  a.module = 'poultry' AND a.farmid = v_farm AND a.paymentid = r.poultrysupplierpaymentid
              AND  a.documenttype = 'RawMaterialPurchase') z;
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, 'purchase-receipt', v_id::text, v_ref);
        FOR x IN
            SELECT l.*, i.itemname::text AS itemname, i.unitofmeasure::text AS unit, pu.costrecognitionmethod
            FROM   poultrypurchasereceiptlines l
            LEFT   JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = l.poultryrawmaterialitemid
            LEFT   JOIN poultryrawmaterialpurchases pu ON pu.poultryrawmaterialpurchaseid = l.poultryrawmaterialpurchaseid
            WHERE  l.poultrypurchasereceiptid = v_id ORDER BY l.lineno
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(x.itemname, 'Item'), NULL,
                x.quantity * COALESCE(NULLIF(x.productionunitsperpurchaseunit, 0), 1), COALESCE(NULLIF(btrim(x.productionunit), ''), x.unit, 'units'),
                'increase', r.purchasedate, 'purchase', x.poultryrawmaterialpurchaseid::text, 'Purchase #' || x.poultryrawmaterialpurchaseid,
                'line', 'verified', p_seq => 50 + COALESCE(x.lineno, 0),
                p_detail => CASE WHEN x.costrecognitionmethod = 'EXPENSE_WHEN_CONSUMED' THEN 'Cost held in stock until used.'
                                 ELSE 'Cost charged to Profit & Loss with the purchase.' END);
        END LOOP;
        IF r.poultrysupplierpaymentid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment', 'Supplier payment #' || r.poultrysupplierpaymentid, r.amountpaidatreceipt,
                p_direction => 'decrease', p_date => r.purchasedate, p_sourcetype => 'supplier-payment', p_sourceid => r.poultrysupplierpaymentid::text,
                p_relationship => 'payment', p_seq => 190, p_detail => 'The one supplier payment recorded with this receipt.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversalreason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'supplier-payment' THEN
        SELECT sp.*, s.name::text AS suppliername INTO r
        FROM   poultrysupplierpayments sp LEFT JOIN supplier s ON s.supplierid = sp.supplierid
        WHERE  sp.poultrysupplierpaymentid = v_id AND sp.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.referenceno, 'Supplier payment #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'supplier-payment', v_ref, r.totalamount, NULL, NULL, 'none',
            r.paymentdate, 'supplier-payment', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.sourcetype, 'Payment') || COALESCE(' · ' || r.paymentmethod, ''), r.suppliername, r.status, r.createdby);
        SELECT array_agg(CASE a.documenttype WHEN 'Expense' THEN 'SupplierPayment:' WHEN 'RawMaterialPurchase' THEN 'Cash:InventoryPurchasePayment:'
                                             WHEN 'SupplierDebt' THEN 'Cash:SupplierDebtPayment:' ELSE 'Cash:SupplierAllocation:' END || a.allocationid)
        INTO   v_keys
        FROM   supplierpaymentallocation a WHERE a.module = 'poultry' AND a.farmid = v_farm AND a.paymentid = v_id;
        v_keys := COALESCE(v_keys, '{}') || ARRAY['Cash:SupplierAdvance:' || v_id, 'Cash:SupplierPayment:' || v_id];
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.paymentdate::date], v_keys, 'supplier-payment', v_id::text, v_ref);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
            p_detail => CASE WHEN COALESCE(r.excludefrompl, FALSE) THEN 'Settles what was owed; the cost was charged on the bill or purchase.'
                             ELSE 'Settles what was owed: the cost was charged when the bill or purchase was recorded, not again now.' END);
        FOR x IN
            SELECT a.* FROM supplierpaymentallocation a WHERE a.module = 'poultry' AND a.farmid = v_farm AND a.paymentid = v_id ORDER BY a.allocationid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'payment_allocation' END,
                x.documenttype || ' #' || x.documentid, x.amountapplied, NULL, NULL, 'decrease', r.paymentdate,
                CASE x.documenttype WHEN 'Expense' THEN 'expense' WHEN 'RawMaterialPurchase' THEN 'purchase' WHEN 'FlockBatch' THEN 'bird-batch' END,
                x.documentid::text, x.documenttype || ' #' || x.documentid, 'allocation', 'verified', p_status => x.status, p_seq => 190,
                p_detail => 'Owed before ' || COALESCE(x.documentbalancebefore::text, '?') || ', after ' || COALESCE(x.documentbalanceafter::text, '?') || '.');
        END LOOP;
        FOR x IN
            SELECT f.*, l.amount AS lineamount FROM poultrysupplierrefundlines l JOIN poultrysupplierrefunds f ON f.refundid = l.refundid
            WHERE  l.poultrysupplierpaymentid = v_id AND f.refunddate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_in', COALESCE(x.refundnumber, 'Supplier refund #' || x.refundid),
                x.lineamount, NULL, NULL, 'increase', x.refunddate::timestamp, NULL, NULL, x.refundnumber, 'later', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'The supplier handed part of this back.');
        END LOOP;
        IF r.status = 'Reversed' AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Payment reversed', r.totalamount, NULL, NULL, 'increase',
                r.reversedat, 'supplier-payment', v_id::text, v_ref, 'reversal', 'verified', p_actor => r.reversedby, p_seq => 220,
                p_detail => COALESCE(r.reversalreason, 'Reversed') || '. Cash Flow keeps the payment and shows the money coming back on the reversal date.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'bird-batch' THEN
        SELECT b.*, s.name::text AS suppliername INTO r
        FROM   mainflockbatch b LEFT JOIN supplier s ON s.supplierid = b.supplierid
        WHERE  b.batchid = v_id AND b.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(NULLIF(btrim(r.batchcode), ''), 'Batch #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'bird-batch', v_ref, r.totalcost, NULL, NULL, 'none',
            r.startdate::timestamp, 'bird-batch', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.batchname, '') || ' · ' || r.numberofbirds || ' birds' || COALESCE(' · ' || r.breed, ''),
            r.suppliername, r.status, r.userid);
        SELECT array_agg(k), array_agg(dd) INTO v_keys, v_dates FROM (
            SELECT 'Expense:' || e.expenseid AS k, e.expensedate::date AS dd FROM expense e
            WHERE  lower(e.farmid::text) = lower(v_farm) AND e.sourcetype = 'MainFlockBatch' AND e.sourceid = v_id
            UNION ALL
            SELECT 'Cash:BatchPurchase:' || t.poultrycashtransactionid, t.transactiondate::date FROM poultrycashtransactions t
            WHERE  t.farmid = v_farm AND t.sourcetype = 'FlockBatchPurchase' AND t.sourceid = v_id) z;
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, 'bird-batch', v_id::text, v_ref);
        IF COALESCE(r.ishistorical, FALSE) THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Bird cost', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'Historical batch: bought before the farm started recording, so its cost is not charged again. Any amount still owed is kept.');
        ELSIF NOT EXISTS (SELECT 1 FROM expense e WHERE lower(e.farmid::text) = lower(v_farm) AND e.sourcetype = 'MainFlockBatch' AND e.sourceid = v_id)
              AND COALESCE(r.totalcost, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Bird purchase cost', p_verification => 'expected_missing', p_seq => 901,
                p_detail => 'This batch has a cost but no bird purchase expense was found.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'operational', 'bird_qty', 'Birds bought', NULL, r.numberofbirds, 'birds', 'increase',
            r.startdate::timestamp, 'bird-batch', v_id::text, v_ref, 'self', 'verified', p_seq => 60);
        FOR x IN
            SELECT COALESCE(pp.name, 'Birds') AS name, SUM(st.quantity) AS q FROM poultrystocktransactions st
            LEFT JOIN poultryproducts pp ON pp.poultryproductid = st.poultryproductid
            WHERE st.farmid = v_farm AND st.txntype = 'Bird Batch Purchase' AND st.relatedid = v_id GROUP BY pp.name
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, 'birds',
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.startdate::timestamp, 'bird-batch', v_id::text, v_ref,
                'stock', 'verified', p_detail => 'Stock ledger: Bird Batch Purchase', p_seq => 50);
        END LOOP;
        FOR x IN
            SELECT a.*, sp.paymentdate, sp.referenceno FROM supplierpaymentallocation a
            JOIN   poultrysupplierpayments sp ON sp.poultrysupplierpaymentid = a.paymentid
            WHERE  a.module = 'poultry' AND a.farmid = v_farm AND a.documenttype = 'FlockBatch' AND a.documentid = v_id AND sp.paymentdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x.referenceno, 'Supplier payment #' || x.paymentid),
                x.amountapplied, NULL, NULL, 'decrease', x.paymentdate, 'supplier-payment', x.paymentid::text, x.referenceno, 'later', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'Paid against this batch.');
        END LOOP;
        v_n := 0;
        FOR x IN
            SELECT f.flockid, f.name, f.isdeleted, bp.currentlivebirds
            FROM   flock f LEFT JOIN LATERAL public.fnflock_birdpositionasof(v_farm, f.flockid, v_asof) bp ON TRUE
            WHERE  f.batchid = v_id AND f.farmid = v_farm ORDER BY f.flockid
        LOOP
            v_n := v_n + CASE WHEN COALESCE(x.isdeleted, FALSE) THEN 0 ELSE COALESCE(x.currentlivebirds, 0) END;
            RETURN NEXT public.fnti_effect('related', 'operational', 'flock', x.name, NULL, x.currentlivebirds, 'birds', 'none',
                p_relationship => 'allocation', p_seq => 230,
                p_detail => CASE WHEN x.isdeleted THEN 'Flock deleted.' ELSE 'Birds placed in this flock; figure is live birds now.' END);
        END LOOP;
        FOR x IN SELECT * FROM poultrybatchreversals v WHERE v.batchid = v_id AND v.farmid = v_farm AND v.businessdate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalcost, NULL, NULL, 'decrease',
                x.businessdate::timestamp, 'bird-batch', v_id::text, x.reversalnumber, 'reversal', 'verified', p_actor => x.reversedby, p_seq => 220,
                p_detail => 'Batch reversed' || COALESCE(' (' || x.reason || ')', '') || '. Payments: ' || COALESCE(x.paymenthandling, 'none')
                         || CASE WHEN x.refunded > 0 THEN '; refunded ' || x.refunded ELSE '' END
                         || CASE WHEN x.creditkept > 0 THEN '; kept as supplier credit ' || x.creditkept ELSE '' END || '.');
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'operational', 'bird_qty', 'Live birds in this batch', NULL, v_n, 'birds', p_seq => 300,
            p_detail => 'From each flock''s bird position (placement, mortality, sales, culls and transfers).');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
            GREATEST(COALESCE(r.totalcost, 0) - COALESCE(r.amountpaid, 0), 0), p_seq => 301, p_detail => 'Still owed for this batch today.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.userid, p_date => r.createddate, p_actor => r.userid, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'production-record' THEN
        SELECT pr.*, f.name::text AS flockname, f.batchid AS flockbatchid INTO r
        FROM   productionrecords pr LEFT JOIN flock f ON f.flockid = pr.flockid
        WHERE  pr.id = v_id AND pr.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := 'Production ' || to_char(r.date, 'YYYY-MM-DD') || COALESCE(' · ' || r.flockname, '');
        RETURN NEXT public.fnti_effect('header', 'administrative', 'production-record', v_ref, NULL, NULL, NULL, 'none',
            r.date::timestamp, 'production-record', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.totalproduction, 0) || ' eggs · ' || COALESCE(r.mortality, 0) || ' mortality'
                || CASE WHEN r.sourcetype IS NOT NULL THEN ' · from ' || r.sourcetype ELSE '' END,
            r.flockname, 'Posted', COALESCE(r.createdby, r.userid));
        IF COALESCE(r.totalproduction, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'production_output', 'Eggs collected', NULL, r.totalproduction, 'eggs',
                'increase', r.date::timestamp, p_seq => 60);
        END IF;
        IF COALESCE(r.mortality, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'mortality', COALESCE(r.flockname, 'Flock'), NULL, r.mortality, 'birds',
                'decrease', r.date::timestamp, p_seq => 61,
                p_detail => COALESCE('Disposition: ' || r.mortalitydisposition, 'Birds died.'));
        END IF;
        IF COALESCE(r.brokeneggs, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'production_output', 'Broken eggs', NULL, r.brokeneggs, 'eggs',
                'none', r.date::timestamp, p_seq => 62, p_detail => COALESCE('Disposition: ' || r.brokeneggdisposition, NULL));
        END IF;
        FOR x IN
            SELECT COALESCE(pp.name, 'Product') AS name, COALESCE(pp.unit, 'units') AS unit, SUM(st.quantity) AS q
            FROM   poultrystocktransactions st LEFT JOIN poultryproducts pp ON pp.poultryproductid = st.poultryproductid
            WHERE  st.farmid = v_farm AND st.relatedid = v_id
              AND  st.txntype IN ('Production', 'Broken Egg Prod', 'Mortality', 'Mortality In', 'Mortality Disposal', 'Broken Egg Disposal')
            GROUP  BY pp.name, pp.unit HAVING SUM(st.quantity) <> 0
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.unit,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.date::timestamp, 'production-record', v_id::text, v_ref,
                'stock', 'verified', p_detail => 'Stock ledger, net of any reversal.', p_seq => 50);
        END LOOP;
        FOR x IN
            SELECT z.kind, z.itemname, SUM(z.quantityconsumed) AS quantityconsumed, SUM(z.totalcost) AS totalcost FROM (
                SELECT 'Feed' AS kind, itemname::text AS itemname, quantityconsumed, totalcost FROM productionrecordfeeds WHERE productionrecordid = v_id
                UNION ALL
                SELECT 'Medication', itemname::text, quantityconsumed, totalcost FROM productionrecordmedications WHERE productionrecordid = v_id) z
            GROUP  BY z.kind, z.itemname
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'material_consumed', x.itemname, x.totalcost, x.quantityconsumed, NULL,
                'decrease', r.date::timestamp, p_sensitivity => 'cost', p_seq => 55, p_detail => x.kind || ' used from stock.');
        END LOOP;
        SELECT array_agg('Expense:' || e.expenseid), array_agg(e.expensedate::date) INTO v_keys, v_dates
        FROM   expense e
        WHERE  lower(e.farmid::text) = lower(v_farm) AND e.sourcetype IN ('PoultryFeedConsumption', 'PoultryMedicationConsumption') AND e.sourceid = v_id;
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, 'production-record', v_id::text, v_ref, p_sens => 'cost');
        IF v_keys IS NULL THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                p_detail => CASE WHEN COALESCE(r.totalcostofproduction, 0) > 0
                                 THEN 'Feed or medication here was charged when it was bought (expensed at purchase), so this record adds no expense.'
                                 ELSE 'No feed or medication cost was recorded on this record.' END);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
            p_detail => 'Recording production moves no money.');
        FOR x IN
            SELECT DISTINCT u.poultryfeedusageentryid AS eid FROM poultryfeedusagelines u WHERE u.productionrecordid = v_id
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source', 'Feed usage #' || x.eid, p_sourcetype => 'feed-usage',
                p_sourceid => x.eid::text, p_relationship => 'production', p_seq => 180, p_detail => 'Feed on this record came from this feed usage entry.');
        END LOOP;
        FOR x IN
            SELECT DISTINCT t.poultrymedadministrationid AS mid, m.adminno FROM poultrymedadministrationtargets t
            JOIN poultrymedadministrations m ON m.poultrymedadministrationid = t.poultrymedadministrationid WHERE t.productionrecordid = v_id
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source', COALESCE(x.adminno, 'Medication #' || x.mid), p_sourcetype => 'medication',
                p_sourceid => x.mid::text, p_relationship => 'production', p_seq => 181, p_detail => 'Medication on this record came from this round.');
        END LOOP;
        IF r.flockid IS NOT NULL THEN
            SELECT bp.currentlivebirds INTO v_n FROM public.fnflock_birdpositionasof(v_farm, r.flockid, v_asof) bp;
            RETURN NEXT public.fnti_effect('position', 'operational', 'bird_qty', COALESCE(r.flockname, 'Flock'), NULL, v_n, 'birds', p_seq => 300,
                p_detail => 'Live birds in this flock ' || CASE WHEN p_asof IS NULL THEN 'today.' ELSE 'as of ' || p_asof || '.' END);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', COALESCE(r.createdby, r.userid), p_date => r.createdat,
            p_actor => COALESCE(r.createdby, r.userid), p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type IN ('feed-usage', 'medication') THEN
        IF p_type = 'feed-usage' THEN
            SELECT u.poultryfeedusageentryid AS rid, u.businessdate AS bd, 'Feed usage #' || u.poultryfeedusageentryid AS ref,
                   u.totalkg || ' kg over ' || COALESCE(u.flockcount, 0) || ' flock(s)' || COALESCE(' · ' || u.batchname, '') AS descr,
                   u.totalcost, u.status, u.postedby AS actor, (u.postedatutc AT TIME ZONE 'UTC') AS createdat, u.reversedby, (u.reversedatutc AT TIME ZONE 'UTC') AS reversedat, u.reversalreason
            INTO   r FROM poultryfeedusageentries u WHERE u.poultryfeedusageentryid = v_id AND u.farmid = v_farm;
        ELSE
            SELECT m.poultrymedadministrationid AS rid, m.administereddate AS bd, COALESCE(m.adminno, 'Medication #' || m.poultrymedadministrationid) AS ref,
                   COALESCE(m.admintype, 'Medication') || COALESCE(' · ' || m.reason, '') || ' · ' || COALESCE(m.flockcount, 0) || ' flock(s)' AS descr,
                   m.totalcost, m.status, m.postedby AS actor, m.postedatutc AS createdat, m.reversedby, m.reversedatutc AS reversedat, m.reversalreason
            INTO   r FROM poultrymedadministrations m WHERE m.poultrymedadministrationid = v_id AND m.farmid = v_farm;
        END IF;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := r.ref;
        RETURN NEXT public.fnti_effect('header', 'administrative', p_type, v_ref, NULL, NULL, NULL, 'none', r.bd::timestamp,
            p_type, v_id::text, v_ref, 'self', 'verified', NULL, NULL, r.descr, NULL, r.status, r.actor);
        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'material_consumed', 'Stock to be used', r.totalcost,
                p_direction => 'decrease', p_date => r.bd::timestamp, p_verification => 'projected', p_sensitivity => 'cost', p_seq => 55,
                p_detail => 'Stock is used and its cost charged when this entry is posted.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted yet.');
        ELSE
            FOR x IN
                SELECT z.itemname, z.flockname, SUM(z.q) AS q, z.unit, SUM(z.totalcost) AS totalcost, z.productionrecordid FROM (
                    SELECT l.itemname::text AS itemname, l.flockname::text AS flockname, l.quantitykg AS q, 'kg'::text AS unit, l.totalcost, l.productionrecordid
                    FROM   poultryfeedusagelines l WHERE p_type = 'feed-usage' AND l.poultryfeedusageentryid = v_id
                    UNION ALL
                    SELECT ml.itemname::text, t.flockname::text, t.quantity, ml.unitofmeasure::text, t.totalcost, t.productionrecordid
                    FROM   poultrymedadministrationtargets t JOIN poultrymedadministrationlines ml ON ml.poultrymedadministrationlineid = t.poultrymedadministrationlineid
                    WHERE  p_type = 'medication' AND t.poultrymedadministrationid = v_id) z
                GROUP  BY z.itemname, z.flockname, z.unit, z.productionrecordid
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'material_consumed', x.itemname || COALESCE(' → ' || x.flockname, ''),
                    x.totalcost, x.q, x.unit, 'decrease', r.bd::timestamp, 'production-record', x.productionrecordid::text, NULL,
                    'line', 'verified', 'cost', p_seq => 55, p_detail => 'Used from stock and recorded on the flock''s production record.');
            END LOOP;
            SELECT array_agg('Expense:' || e.expenseid), array_agg(e.expensedate::date), SUM(e.amount) INTO v_keys, v_dates, v_n
            FROM   expense e
            WHERE  lower(e.farmid::text) = lower(v_farm)
              AND  e.sourcetype = CASE WHEN p_type = 'feed-usage' THEN 'PoultryFeedConsumption' ELSE 'PoultryMedicationConsumption' END
              AND  e.sourceid IN (SELECT l.productionrecordid FROM poultryfeedusagelines l WHERE p_type = 'feed-usage' AND l.poultryfeedusageentryid = v_id
                                  UNION SELECT t.productionrecordid FROM poultrymedadministrationtargets t WHERE p_type = 'medication' AND t.poultrymedadministrationid = v_id);
            RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, p_type, v_id::text, v_ref, p_sens => 'cost');
            IF v_keys IS NULL AND r.status = 'Posted' AND COALESCE(r.totalcost, 0) > 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 21,
                    p_detail => 'This stock was charged to Profit & Loss when it was bought (expensed at purchase), so using it adds no expense.');
            ELSIF v_keys IS NOT NULL AND r.status = 'Posted' AND abs(COALESCE(v_n, 0) - COALESCE(r.totalcost, 0)) > 0.01 THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Consumption expense', p_verification => 'partial', p_seq => 902,
                    p_detail => 'Consumption cost is posted once per production record. The records this entry touched also carry other '
                             || CASE WHEN p_type = 'feed-usage' THEN 'feed' ELSE 'medication' END
                             || ' (or part of this entry was expensed at purchase), so the expense shown is the records'' total, not this entry alone.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Using stock moves no money; it was paid for when bought.');
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', p_date => r.reversedat, p_relationship => 'reversal',
                p_actor => r.reversedby, p_seq => 220, p_detail => COALESCE(r.reversalreason, 'Reversed') || '. Stock went back and the cost came off the production records.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed entries are read as they stand now: the expense shown is what the production records carry today.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.actor, p_date => r.createdat, p_actor => r.actor, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'feed-production' THEN
        SELECT b.*, i.itemname::text AS itemname INTO r
        FROM   poultryfeedproductionbatches b LEFT JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = b.finishedfeeditemid
        WHERE  b.poultryfeedproductionbatchid = v_id AND b.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.batchnumber, 'Feed production #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'feed-production', v_ref, NULL, NULL, NULL, 'none', r.productiondate,
            'feed-production', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            r.quantityproduced || ' ' || COALESCE(r.outputunit, '') || ' of ' || COALESCE(r.itemname, 'feed'), NULL, r.status, r.createdby);
        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'production_output', COALESCE(r.itemname, 'Feed'), r.totalproductioncost,
                r.quantityproduced, r.outputunit, 'increase', r.productiondate, p_verification => 'projected', p_sensitivity => 'cost', p_seq => 60,
                p_detail => 'Finished feed is added to stock, and ingredients taken out, when the batch is posted.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted yet.');
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'operational', 'production_output', COALESCE(r.itemname, 'Feed'), NULL, r.quantityproduced,
                r.outputunit, 'increase', r.productiondate, p_seq => 60);
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.itemname, 'Finished feed'), r.totalproductioncost,
                r.quantityproduced, r.outputunit, 'increase', r.productiondate, p_sensitivity => 'cost', p_seq => 52,
                p_detail => 'Ingredients ' || COALESCE(r.totalingredientcost, 0) || ' + additional costs ' || COALESCE(r.totaladditionalcost, 0) || '.');
            FOR x IN
                SELECT i.itemname::text AS itemname, l.unitofmeasure, SUM(l.totalcost) AS totalcost, SUM(l.quantityused) AS quantityused,
                       SUM(l.inventoryquantityused) AS inventoryquantityused, SUM(l.purchasedquantityused) AS purchasedquantityused
                FROM   poultryfeedproductionbatchlines l
                LEFT   JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = l.ingredientitemid
                WHERE  l.poultryfeedproductionbatchid = v_id
                GROUP  BY l.ingredientitemid, i.itemname, l.unitofmeasure ORDER BY MIN(l.sortorder)
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'material_consumed', COALESCE(x.itemname, 'Ingredient'), x.totalcost,
                    COALESCE(x.quantityused, 0), x.unitofmeasure, 'decrease', r.productiondate, p_sensitivity => 'cost', p_seq => 55,
                    p_detail => CASE WHEN COALESCE(x.purchasedquantityused, 0) > 0
                                     THEN 'From stock ' || COALESCE(x.inventoryquantityused, 0) || ', bought for this batch ' || x.purchasedquantityused || '.'
                                     ELSE 'Taken from stock.' END);
            END LOOP;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'Making feed moves cost from ingredients into finished feed. Profit is charged when the feed is used, or was charged when the ingredients were bought.');
            SELECT COALESCE((SELECT SUM(l.amountpaid) FROM poultryfeedproductionbatchlines l WHERE l.poultryfeedproductionbatchid = v_id), 0)
                 + COALESCE((SELECT SUM(a.amountpaid) FROM poultryfeedproductionadditionalcosts a WHERE a.poultryfeedproductionbatchid = v_id), 0)
            INTO v_n;
            IF v_n > 0 THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'cash_out', 'Paid on the batch', v_n, p_verification => 'partial', p_seq => 902,
                    p_sensitivity => 'bank',
                    p_detail => 'Recorded as paid on this batch (purchased ingredients / additional costs), but Poultry Cash Flow does not read '
                             || 'feed production payments, so no cash movement is shown for it.');
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'No money was recorded as paid on this batch.');
            END IF;
            FOR x IN SELECT pu.poultryrawmaterialpurchaseid AS pid FROM poultryrawmaterialpurchases pu WHERE pu.sourcefeedproductionbatchid = v_id
            LOOP
                RETURN NEXT public.fnti_effect('related', 'inventory', 'output_lot', 'Finished feed lot #' || x.pid, p_sourcetype => 'purchase',
                    p_sourceid => x.pid::text, p_relationship => 'production', p_seq => 190, p_detail => 'The stock lot this batch produced; its draws show where the feed went.');
            END LOOP;
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', p_date => r.reversedat, p_relationship => 'reversal',
                p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.postedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat, p_actor => r.postedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'bird-adjustment' THEN
        SELECT a.*, f.name::text AS flockname INTO r
        FROM   poultrybirdadjustments a LEFT JOIN flock f ON f.flockid = a.flockid
        WHERE  a.birdadjustmentid = v_id AND a.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := 'Bird adjustment #' || v_id;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'bird-adjustment', v_ref, NULL, NULL, NULL, 'none', r.adjustmentdate::timestamp,
            'bird-adjustment', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.movementtype, 'Adjustment') || ' · ' || r.quantity || ' birds' || COALESCE(' · ' || r.reason, ''),
            r.flockname, CASE WHEN r.reversedbyid IS NOT NULL THEN 'Reversed' WHEN r.reversesid IS NOT NULL THEN 'Reversal' ELSE 'Posted' END,
            r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'bird_qty', COALESCE(r.flockname, 'Unplaced birds'), NULL, abs(r.quantity), 'birds',
            CASE WHEN COALESCE(r.birdsafter, 0) < COALESCE(r.birdsbefore, 0) OR r.quantity < 0 THEN 'decrease' ELSE 'increase' END,
            r.adjustmentdate::timestamp, p_seq => 60,
            p_detail => CASE WHEN r.birdsbefore IS NOT NULL THEN 'Birds before ' || r.birdsbefore || ', after ' || COALESCE(r.birdsafter::text, '?') || '.' END);
        FOR x IN
            SELECT COALESCE(pp.name, 'Birds') AS name, SUM(st.quantity) AS q FROM poultrystocktransactions st
            LEFT JOIN poultryproducts pp ON pp.poultryproductid = st.poultryproductid
            WHERE st.farmid = v_farm AND st.txntype = 'Bird Adjustment' AND st.relatedid = v_id GROUP BY pp.name
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, 'birds',
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.adjustmentdate::timestamp, 'bird-adjustment', v_id::text, v_ref,
                'stock', 'verified', p_detail => 'Stock ledger: Bird Adjustment', p_seq => 50);
        END LOOP;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
            p_detail => 'Correcting a bird count changes no money and no profit.');
        IF r.productionrecordid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source', 'Production record #' || r.productionrecordid,
                p_sourcetype => 'production-record', p_sourceid => r.productionrecordid::text, p_relationship => 'allocation', p_seq => 180,
                p_detail => 'The production record whose bird count this adjusted.');
        END IF;
        IF r.manualmovementid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source', 'Stock movement #' || r.manualmovementid,
                p_sourcetype => 'stock-movement', p_sourceid => r.manualmovementid::text, p_relationship => 'production', p_seq => 181);
        END IF;
        IF r.reversesid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Bird adjustment #' || r.reversesid,
                p_sourcetype => 'bird-adjustment', p_sourceid => r.reversesid::text, p_relationship => 'reversal', p_seq => 220,
                p_detail => 'This entry reverses that adjustment.');
        END IF;
        IF r.reversedbyid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Bird adjustment #' || r.reversedbyid,
                p_sourcetype => 'bird-adjustment', p_sourceid => r.reversedbyid::text, p_relationship => 'reversal', p_seq => 221,
                p_detail => 'Reversed later by that entry.');
        END IF;
        IF r.flockid IS NOT NULL THEN
            SELECT bp.currentlivebirds INTO v_n FROM public.fnflock_birdpositionasof(v_farm, r.flockid, v_asof) bp;
            RETURN NEXT public.fnti_effect('position', 'operational', 'bird_qty', COALESCE(r.flockname, 'Flock'), NULL, v_n, 'birds', p_seq => 300,
                p_detail => 'Live birds in this flock ' || CASE WHEN p_asof IS NULL THEN 'today.' ELSE 'as of ' || p_asof || '.' END);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'stock-movement' THEN
        SELECT * INTO r FROM poultrymanualstockmovements m WHERE m.movementid = v_id AND m.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.movementno, 'Stock movement #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'stock-movement', v_ref, NULL, NULL, NULL, 'none', r.effectivedate::timestamp,
            'stock-movement', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.itemname, 'Item') || ' · ' || COALESCE(r.movementtype, '') || ' · ' || r.quantity || COALESCE(' · ' || r.reason, ''),
            NULL, r.status, r.createdby);
        v_found := FALSE;
        FOR x IN
            SELECT COALESCE(pp.name, r.itemname, 'Product') AS name, COALESCE(pp.unit, 'units') AS unit, SUM(st.quantity) AS q
            FROM   poultrystocktransactions st LEFT JOIN poultryproducts pp ON pp.poultryproductid = st.poultryproductid
            WHERE  st.farmid = v_farm AND st.manualmovementid = v_id AND NOT COALESCE(st.manualreversal, FALSE)
            GROUP  BY pp.name, pp.unit
        LOOP
            v_found := TRUE;
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.unit,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.effectivedate::timestamp, 'stock-movement', v_id::text, v_ref,
                'stock', 'verified', p_detail => 'Stock ledger.', p_seq => 50);
        END LOOP;
        FOR x IN
            SELECT COALESCE(i.itemname::text, r.itemname, 'Item') AS name, i.unitofmeasure::text AS unit, SUM(a.quantity) AS q
            FROM   poultryrawmaterialadjustments a LEFT JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = a.poultryrawmaterialitemid
            WHERE  a.farmid = v_farm AND (a.manualmovementid = v_id OR a.poultryrawmaterialadjustmentid = r.rawadjustmentid)
              AND  a.poultryrawmaterialadjustmentid IS DISTINCT FROM r.reversalrawadjustmentid
            GROUP  BY i.itemname, i.unitofmeasure
        LOOP
            v_found := TRUE;
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.unit,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.effectivedate::timestamp, 'stock-movement', v_id::text, v_ref,
                'stock', 'verified', p_detail => 'Raw material adjustment.', p_seq => 51);
        END LOOP;
        IF NOT v_found AND r.birdadjustmentid IS NULL THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement', p_verification => 'expected_missing', p_seq => 901,
                p_detail => 'No stock ledger row was found for this movement.');
        END IF;
        IF COALESCE(r.unitcost, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.itemname, 'Item'), r.quantity * r.unitcost, NULL, NULL,
                CASE WHEN r.quantity < 0 OR r.movementtype ILIKE ANY (ARRAY['%out%', '%loss%', '%dispos%', '%decrease%', '%damage%']) THEN 'decrease' ELSE 'increase' END,
                r.effectivedate::timestamp, p_sensitivity => 'cost', p_seq => 52, p_detail => 'Quantity × unit cost on the movement.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
            p_detail => 'A manual stock movement posts no expense and moves no money.');
        IF r.birdadjustmentid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'operational', 'bird_qty', 'Bird adjustment #' || r.birdadjustmentid,
                p_sourcetype => 'bird-adjustment', p_sourceid => r.birdadjustmentid::text, p_relationship => 'production', p_seq => 180,
                p_detail => 'The bird count change this movement made.');
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', p_date => r.reversedat, p_relationship => 'reversal',
                p_actor => r.reversedby, p_seq => 220, p_detail => COALESCE(r.reversalreason, 'Reversed') || '. The stock went back.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'internal-use' THEN
        SELECT * INTO r FROM poultryinternalusage u WHERE u.poultryinternalusageid = v_id AND u.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.referenceno, 'Internal use #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'internal-use', v_ref, NULL, NULL, NULL, 'none', r.usagedate,
            'internal-use', v_id::text, v_ref, 'self', 'verified', NULL, NULL, COALESCE(r.category, '') || COALESCE(' · ' || r.reason, ''),
            r.recipientname, r.status, r.createdby);
        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_value', 'Stock to be taken', r.totalcostvalue,
                p_direction => 'decrease', p_date => r.usagedate, p_verification => 'projected', p_sensitivity => 'cost', p_seq => 52);
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted yet.');
        ELSE
            FOR x IN
                SELECT pp.name::text AS name, pp.unit::text AS unit, SUM(it.totalcost) AS totalcost, SUM(it.stockquantity) AS stockquantity
                FROM   poultryinternalusageitems it
                LEFT   JOIN poultryproducts pp ON pp.poultryproductid = it.poultryproductid WHERE it.poultryinternalusageid = v_id
                GROUP  BY it.poultryproductid, pp.name, pp.unit
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(x.name, 'Product'), x.totalcost,
                    x.stockquantity, COALESCE(x.unit, 'units'), 'decrease', r.usagedate, p_sensitivity => 'cost', p_seq => 50,
                    p_detail => 'Taken from stock for the farm''s own use.');
            END LOOP;
            IF NOT EXISTS (SELECT 1 FROM poultrystocktransactions st WHERE st.farmid = v_farm AND st.txntype = 'InternalUse' AND st.relatedid = v_id) THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement', p_verification => 'expected_missing', p_seq => 901,
                    p_detail => 'This internal use is posted but has no InternalUse row in the stock ledger.');
            END IF;
            SELECT array_agg('Expense:' || e.expenseid), array_agg(e.expensedate::date) INTO v_keys, v_dates
            FROM   expense e WHERE lower(e.farmid::text) = lower(v_farm) AND e.sourcetype = 'PoultryInternalUsage' AND e.sourceid = v_id;
            RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, 'internal-use', v_id::text, v_ref, p_sens => 'cost');
            IF v_keys IS NULL AND COALESCE(r.totalcostvalue, 0) > 0 AND r.status = 'Posted' THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Internal use expense', p_verification => 'expected_missing',
                    p_seq => 902, p_detail => 'A posted internal use with a cost should have written an expense; none was found.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Taking stock for the farm''s own use moves no money.');
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', p_date => r.reversedat, p_relationship => 'reversal',
                p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.postedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat, p_actor => r.postedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'owner-money' THEN
        SELECT * INTO r FROM poultryownermoney o WHERE o.poultryownermoneyid = v_id AND o.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.transactionnumber, 'Owner money #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'owner-money', v_ref, r.amount, NULL, NULL, 'none', r.transactiondate,
            'owner-money', v_id::text, v_ref, 'self', 'verified', NULL, NULL, r.transactiontype || COALESCE(' · ' || r.notes, ''),
            r.ownername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.transactiondate::date], ARRAY['OwnerMoney:' || v_id], 'owner-money', v_id::text, v_ref);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue / expense', p_verification => 'no_direct', p_seq => 15,
            p_detail => CASE WHEN r.transactiontype = 'Contribution' THEN 'Money the owner put in is financing, not sales revenue.'
                             ELSE 'An owner taking money out is a drawing, not an operating expense.' END);
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.amount, NULL, NULL, 'decrease', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. Reversed owner money is removed from Cash Flow entirely.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    IF p_type = 'loan' THEN
        SELECT * INTO r FROM poultryloans l WHERE l.poultryloanid = v_id AND l.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.loannumber, 'Loan #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan', v_ref, r.amountreceived, NULL, NULL, 'none', r.loandate::timestamp,
            'loan', v_id::text, v_ref, 'self', 'verified', NULL, NULL, 'Principal ' || r.originalprincipal, r.lendername, r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.loandate], ARRAY['Loan:' || v_id], 'loan', v_id::text, v_ref);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Borrowed money must be paid back, so it is not revenue.');
        FOR x IN SELECT * FROM poultryloanpayments lp WHERE lp.poultryloanid = v_id AND lp.farmid = v_farm AND lp.paymentdate < v_cut ORDER BY lp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x.paymentnumber, 'Repayment #' || x.poultryloanpaymentid),
                x.totalamount, NULL, NULL, 'decrease', x.paymentdate, 'loan-payment', x.poultryloanpaymentid::text,
                COALESCE(x.paymentnumber, 'Repayment #' || x.poultryloanpaymentid), 'later', 'verified', p_status => x.status, p_seq => 200,
                p_detail => 'Principal ' || COALESCE(x.principalamount, 0) || ', interest ' || COALESCE(x.interestamount, 0) || ', fees ' || COALESCE(x.feeamount, 0) || '.');
        END LOOP;
        SELECT COALESCE(SUM(lp.principalamount), 0) INTO v_n FROM poultryloanpayments lp
        WHERE  lp.poultryloanid = v_id AND lp.farmid = v_farm AND lp.status IS DISTINCT FROM 'Reversed' AND lp.paymentdate < v_cut;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.lendername, 'Lender'),
            CASE WHEN r.status IN ('Cancelled', 'Reversed') THEN 0 ELSE GREATEST(r.originalprincipal - v_n, 0) END, p_seq => 301,
            p_detail => 'Principal still owed.');
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    IF p_type = 'loan-payment' THEN
        SELECT lp.*, l.lendername, l.loannumber INTO r
        FROM   poultryloanpayments lp JOIN poultryloans l ON l.poultryloanid = lp.poultryloanid
        WHERE  lp.poultryloanpaymentid = v_id AND lp.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.paymentnumber, 'Repayment #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan-payment', v_ref, r.totalamount, NULL, NULL, 'none', r.paymentdate,
            'loan-payment', v_id::text, v_ref, 'self', 'verified', NULL, NULL, 'Loan ' || COALESCE(r.loannumber, '#' || r.poultryloanid),
            r.lendername, r.status, r.createdby);
        v_keys := ARRAY['LoanPayment:' || v_id]
               || CASE WHEN r.interestexpenseid IS NOT NULL THEN ARRAY['Expense:' || r.interestexpenseid] ELSE '{}' END
               || CASE WHEN r.feeexpenseid IS NOT NULL THEN ARRAY['Expense:' || r.feeexpenseid] ELSE '{}' END;
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.paymentdate::date], v_keys, 'loan-payment', v_id::text, v_ref);
        IF COALESCE(r.principalamount, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'principal_repaid', 'Principal', r.principalamount, NULL, NULL, 'decrease',
                r.paymentdate, p_seq => 42, p_detail => 'Repaying principal lowers the debt; it is not an expense.');
        END IF;
        RETURN NEXT public.fnti_effect('related', 'financial', 'loan', 'Loan ' || COALESCE(r.loannumber, '#' || r.poultryloanid),
            p_sourcetype => 'loan', p_sourceid => r.poultryloanid::text, p_sourceref => r.loannumber, p_relationship => 'allocation', p_seq => 190);
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.totalamount, NULL, NULL, 'increase', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    IF p_type = 'employee-loan' THEN
        SELECT l.*, btrim(COALESCE(s.firstname, '') || ' ' || COALESCE(s.lastname, '')) AS staffname INTO r
        FROM   poultryemployeeloans l LEFT JOIN poultrystaff s ON s.poultrystaffid = l.poultrystaffid
        WHERE  l.poultryemployeeloanid = v_id AND l.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.loannumber, 'Advance #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'employee-loan', v_ref, r.principalamount, NULL, NULL, 'none',
            r.disbursementdate::timestamp, 'employee-loan', v_id::text, v_ref, 'self', 'verified', 'payroll', NULL,
            COALESCE(r.loantype, 'Advance') || COALESCE(' · ' || r.purpose, ''), NULLIF(r.staffname, ''), r.status, r.createdby);
        RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, ARRAY[r.disbursementdate], ARRAY['Cash:EmployeeLoan:' || v_id],
                                                          'employee-loan', v_id::text, v_ref, p_sens => 'payroll');
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Wages', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'An advance is owed back by the staff member; it is not a wage expense.');
        IF r.status = 'Reversed' THEN
            -- 290 drops a reversed advance from Cash Flow entirely: the money that
            -- left and came back is read from the record, and said so.
            RETURN NEXT public.fnti_effect('direct', 'financial', 'cash_out', 'Advance paid out', r.principalamount, NULL, NULL,
                'decrease', r.disbursementdate::timestamp, 'employee-loan', v_id::text, v_ref, 'self', 'partial', 'payroll',
                p_detail => 'From the advance record: Cash Flow no longer shows a reversed advance.', p_seq => 31);
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed',
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'This advance was reversed, so Cash Flow no longer lists it or its return. Both are shown from the record.');
            IF COALESCE(r.reversedat, 'infinity'::timestamp) < v_cut THEN
                RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Advance reversed', r.principalamount, NULL, NULL,
                    'increase', r.reversedat, p_sensitivity => 'payroll', p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                    p_detail => 'The advance was cancelled and its money returned' || COALESCE(': ' || r.reversalreason, '') || '.');
            END IF;
        END IF;
        FOR x IN SELECT * FROM poultryemployeeloanrepayments rp WHERE rp.poultryemployeeloanid = v_id AND rp.repaymentdate < v_cut ORDER BY rp.repaymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.poultrypayrollrunid IS NOT NULL THEN 'payroll_deduction' ELSE 'cash_in' END,
                COALESCE(x.repaymentnumber, 'Repayment'), x.amount, NULL, NULL, 'increase', x.repaymentdate,
                CASE WHEN x.poultrypayrollrunid IS NOT NULL THEN 'payroll' END, x.poultrypayrollrunid::text, NULL, 'later', 'verified', 'payroll',
                p_status => x.status, p_seq => 200,
                p_detail => CASE WHEN x.poultrypayrollrunid IS NOT NULL THEN 'Deducted from pay (no cash moved).' ELSE 'Repaid in cash.' END);
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed by staff', r.outstandingbalance, p_sensitivity => 'payroll', p_seq => 301);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'cash-transfer' THEN
        SELECT t.*, fa.accountname::text AS fromname, ta.accountname::text AS toname INTO r
        FROM   poultrycashtransfers t
        LEFT   JOIN poultrycashaccounts fa ON fa.poultrycashaccountid = t.frompoultrycashaccountid
        LEFT   JOIN poultrycashaccounts ta ON ta.poultrycashaccountid = t.topoultrycashaccountid
        WHERE  t.poultrycashtransferid = v_id AND t.farmid = v_farm;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.transfernumber, 'Transfer #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'cash-transfer', v_ref, r.amount, NULL, NULL, 'none', r.transferdate,
            'cash-transfer', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.fromname, '?') || ' → ' || COALESCE(r.toname, '?') || COALESCE(' · ' || r.notes, ''), NULL, r.status, r.createdby);
        IF r.status IN ('Approved', 'Reversed') THEN
            -- Both legs from the record: the FA carries an approved transfer only
            -- while it stays approved, and a transfer nets to zero either way.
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
        SELECT * INTO r FROM poultrypayrollruns pr WHERE pr.poultrypayrollrunid = v_id AND pr.farmid = v_farm AND COALESCE(pr.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := 'Payroll #' || v_id;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'payroll', v_ref, NULL, NULL, NULL, 'none',
            r.paydate::timestamp, 'payroll', v_id::text, v_ref, 'self', 'verified', 'payroll', NULL,
            r.periodstart || ' to ' || r.periodend, NULL, r.status, r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_gross', 'Gross pay', r.totalgrosspay, p_sensitivity => 'payroll', p_seq => 60);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_deductions', 'Deductions', r.totaldeductions, p_sensitivity => 'payroll', p_seq => 61);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_net', 'Net pay', r.totalnetpay, p_sensitivity => 'payroll', p_seq => 62);
        IF r.status IN ('Approved', 'Paid') THEN
            SELECT array_agg('Expense:' || e.expenseid), array_agg(e.expensedate::date) INTO v_keys, v_dates
            FROM   expense e
            WHERE  lower(e.farmid::text) = lower(v_farm) AND e.sourcetype IN ('Payroll', 'PayrollEmployeeLoan', 'PayrollEmployeeCredit') AND e.sourceid = v_id;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT * FROM public.fnti_poultry_fa(v_farm, v_dates, v_keys, 'payroll', v_id::text, v_ref, p_sens => 'payroll');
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
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => CASE WHEN r.status = 'Reopened' THEN 'Reopened: its expense was taken back and is posted again on re-approval.'
                                 ELSE 'Nothing is posted until this run is approved.' END);
        END IF;
        FOR x IN
            SELECT rp.poultryemployeeloanid, SUM(rp.amount) AS amt FROM poultryemployeeloanrepayments rp
            WHERE  rp.poultrypayrollrunid = v_id AND rp.farmid = v_farm GROUP BY rp.poultryemployeeloanid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payroll_deduction', 'Staff advance #' || x.poultryemployeeloanid, x.amt,
                p_direction => 'decrease', p_sourcetype => 'employee-loan', p_sourceid => x.poultryemployeeloanid::text,
                p_relationship => 'allocation', p_sensitivity => 'payroll', p_seq => 190, p_detail => 'Advance repaid out of this pay.');
        END LOOP;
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
-- Search for the Explorer page. One row per record, newest first. Cost-only
-- records (production, feed usage, medication, internal use, feed production)
-- and payroll carry no amount here: the list is not filtered by sensitivity.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_poultry_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                           p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH fm AS (
        SELECT COALESCE((SELECT f.farmid::text FROM farms f WHERE lower(f.farmid::text) = lower(p_farmid) LIMIT 1), p_farmid) AS farm
    ), allrows AS (
        SELECT 'sale'::text AS type, s.saleid::text AS id, 'Sale #' || s.saleid AS reference, s.saledate::timestamp AS bd,
               COALESCE(NULLIF(btrim(s.saledescription), ''), s.product)::text AS description,
               COALESCE(NULLIF(btrim(s.customername), ''), c.name)::text AS party, s.totalamount AS amount,
               COALESCE(s.status, 'Posted')::text AS status
        FROM   sale s CROSS JOIN fm LEFT JOIN customer c ON c.customerid = s.customerid
        WHERE  lower(s.farmid::text) = lower(fm.farm) AND 'sale' = ANY(p_types)
        UNION ALL
        SELECT 'pending-sale', ps.pendingsaleid::text, 'Pending sale #' || ps.pendingsaleid, ps.saledate, ps.summary, ps.customername,
               ps.totalamount, ps.status
        FROM   poultrypendingsales ps CROSS JOIN fm
        WHERE  ps.farmid = fm.farm AND ps.kind IN ('single', 'group') AND 'pending-sale' = ANY(p_types)
        UNION ALL
        SELECT 'customer-payment', COALESCE(MIN(p.paymentgroupid::text), MIN(p.poultrypaymentid)::text),
               COALESCE(MIN(p.paymentnumber), 'Payment #' || MIN(p.poultrypaymentid)), MIN(p.paymentdate),
               MIN(COALESCE(p.sourcetype, 'Payment')) || COALESCE(' · ' || string_agg('Sale #' || p.saleid, ', ' ORDER BY p.saleid), ''),
               MIN(COALESCE(c.name, s.customername))::text, SUM(p.amount), MIN(COALESCE(p.status, 'Posted'))
        FROM   poultrypayments p CROSS JOIN fm
        LEFT   JOIN customer c ON c.customerid = p.customerid
        LEFT   JOIN sale s ON s.saleid = p.saleid
        WHERE  lower(p.farmid::text) = lower(fm.farm) AND 'customer-payment' = ANY(p_types)
        GROUP  BY COALESCE(p.paymentgroupid::text, 'row:' || p.poultrypaymentid)
        UNION ALL
        SELECT 'customer-refund', f.refundid::text, COALESCE(f.refundnumber, 'Refund #' || f.refundid), f.refunddate::timestamp, f.reason,
               c.name::text, f.amount, f.status
        FROM   poultrycustomerrefunds f CROSS JOIN fm LEFT JOIN customer c ON c.customerid = f.customerid
        WHERE  f.farmid = fm.farm AND 'customer-refund' = ANY(p_types)
        UNION ALL
        SELECT 'expense', e.expenseid::text, 'Expense #' || e.expenseid, e.expensedate,
               COALESCE(NULLIF(btrim(e.description), ''), e.category)::text, COALESCE(sp.name, e.supplier)::text, e.amount,
               COALESCE(e.paymentstatus, CASE WHEN e.amountpaid IS NULL OR e.amountpaid >= e.amount THEN 'Paid'
                                              WHEN e.amountpaid > 0 THEN 'Partly paid' ELSE 'Unpaid' END)
        FROM   expense e CROSS JOIN fm LEFT JOIN supplier sp ON sp.supplierid = e.supplierid
        WHERE  lower(e.farmid::text) = lower(fm.farm) AND 'expense' = ANY(p_types)
        UNION ALL
        SELECT 'purchase', l.poultryrawmaterialpurchaseid::text, COALESCE(l.lotnumber, 'Purchase #' || l.poultryrawmaterialpurchaseid), l.purchasedate,
               i.itemname || ' · ' || l.quantity, l.suppliername::text, l.totalcost,
               CASE WHEN l.purchasereversalid IS NOT NULL OR l.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(l.lotstatus, 'Posted') END
        FROM   poultryrawmaterialpurchases l CROSS JOIN fm
        LEFT   JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = l.poultryrawmaterialitemid
        WHERE  l.farmid = fm.farm AND 'purchase' = ANY(p_types)
        UNION ALL
        SELECT 'purchase-receipt', pr.poultrypurchasereceiptid::text, COALESCE(pr.receiptnumber, 'Receipt #' || pr.poultrypurchasereceiptid),
               pr.purchasedate, COALESCE(pr.referenceno, pr.notes), pr.suppliername, pr.totalcost, pr.status
        FROM   poultrypurchasereceipts pr CROSS JOIN fm WHERE pr.farmid = fm.farm AND 'purchase-receipt' = ANY(p_types)
        UNION ALL
        SELECT 'supplier-payment', sp.poultrysupplierpaymentid::text, COALESCE(sp.referenceno, 'Supplier payment #' || sp.poultrysupplierpaymentid),
               sp.paymentdate, sp.sourcetype, s.name::text, sp.totalamount, sp.status
        FROM   poultrysupplierpayments sp CROSS JOIN fm LEFT JOIN supplier s ON s.supplierid = sp.supplierid
        WHERE  sp.farmid = fm.farm AND 'supplier-payment' = ANY(p_types)
        UNION ALL
        SELECT 'bird-batch', b.batchid::text, COALESCE(NULLIF(btrim(b.batchcode), ''), 'Batch #' || b.batchid), b.startdate::timestamp,
               COALESCE(b.batchname, '') || ' · ' || b.numberofbirds || ' birds', s.name::text, b.totalcost, b.status::text
        FROM   mainflockbatch b CROSS JOIN fm LEFT JOIN supplier s ON s.supplierid = b.supplierid
        WHERE  b.farmid = fm.farm AND 'bird-batch' = ANY(p_types)
        UNION ALL
        SELECT 'production-record', pr.id::text, 'Production ' || to_char(pr.date, 'YYYY-MM-DD') || COALESCE(' · ' || f.name, ''), pr.date::timestamp,
               COALESCE(pr.totalproduction, 0) || ' eggs · ' || COALESCE(pr.mortality, 0) || ' mortality', f.name::text, NULL::numeric, 'Posted'
        FROM   productionrecords pr CROSS JOIN fm LEFT JOIN flock f ON f.flockid = pr.flockid
        WHERE  pr.farmid = fm.farm AND 'production-record' = ANY(p_types)
        UNION ALL
        SELECT 'feed-usage', u.poultryfeedusageentryid::text, 'Feed usage #' || u.poultryfeedusageentryid, u.businessdate::timestamp,
               u.totalkg || ' kg · ' || COALESCE(u.flockcount, 0) || ' flock(s)', u.batchname, NULL::numeric, u.status
        FROM   poultryfeedusageentries u CROSS JOIN fm WHERE u.farmid = fm.farm AND 'feed-usage' = ANY(p_types)
        UNION ALL
        SELECT 'medication', m.poultrymedadministrationid::text, COALESCE(m.adminno, 'Medication #' || m.poultrymedadministrationid),
               m.administereddate::timestamp, COALESCE(m.admintype, 'Medication') || COALESCE(' · ' || m.reason, ''), m.batchname, NULL::numeric, m.status
        FROM   poultrymedadministrations m CROSS JOIN fm WHERE m.farmid = fm.farm AND 'medication' = ANY(p_types)
        UNION ALL
        SELECT 'feed-production', b.poultryfeedproductionbatchid::text, COALESCE(b.batchnumber, 'Feed production #' || b.poultryfeedproductionbatchid),
               b.productiondate, b.quantityproduced || ' ' || COALESCE(b.outputunit, ''), NULL, NULL::numeric, b.status::text
        FROM   poultryfeedproductionbatches b CROSS JOIN fm WHERE b.farmid = fm.farm AND 'feed-production' = ANY(p_types)
        UNION ALL
        SELECT 'bird-adjustment', a.birdadjustmentid::text, 'Bird adjustment #' || a.birdadjustmentid, a.adjustmentdate::timestamp,
               COALESCE(a.movementtype, 'Adjustment') || ' · ' || a.quantity || ' birds', f.name::text, NULL::numeric,
               CASE WHEN a.reversedbyid IS NOT NULL THEN 'Reversed' WHEN a.reversesid IS NOT NULL THEN 'Reversal' ELSE 'Posted' END
        FROM   poultrybirdadjustments a CROSS JOIN fm LEFT JOIN flock f ON f.flockid = a.flockid
        WHERE  a.farmid = fm.farm AND 'bird-adjustment' = ANY(p_types)
        UNION ALL
        SELECT 'stock-movement', m.movementid::text, COALESCE(m.movementno, 'Stock movement #' || m.movementid), m.effectivedate::timestamp,
               COALESCE(m.itemname, '') || ' · ' || COALESCE(m.movementtype, '') || ' · ' || m.quantity, NULL, NULL::numeric, m.status
        FROM   poultrymanualstockmovements m CROSS JOIN fm WHERE m.farmid = fm.farm AND 'stock-movement' = ANY(p_types)
        UNION ALL
        SELECT 'internal-use', u.poultryinternalusageid::text, COALESCE(u.referenceno, 'Internal use #' || u.poultryinternalusageid), u.usagedate,
               COALESCE(u.category, '') || COALESCE(' · ' || u.reason, ''), u.recipientname, NULL::numeric, u.status
        FROM   poultryinternalusage u CROSS JOIN fm WHERE u.farmid = fm.farm AND 'internal-use' = ANY(p_types)
        UNION ALL
        SELECT 'owner-money', o.poultryownermoneyid::text, COALESCE(o.transactionnumber, 'Owner money #' || o.poultryownermoneyid), o.transactiondate,
               o.transactiontype, o.ownername, o.amount, o.status
        FROM   poultryownermoney o CROSS JOIN fm WHERE o.farmid = fm.farm AND 'owner-money' = ANY(p_types)
        UNION ALL
        SELECT 'loan', l.poultryloanid::text, COALESCE(l.loannumber, 'Loan #' || l.poultryloanid), l.loandate::timestamp, l.notes, l.lendername,
               l.amountreceived, l.status
        FROM   poultryloans l CROSS JOIN fm WHERE l.farmid = fm.farm AND 'loan' = ANY(p_types)
        UNION ALL
        SELECT 'loan-payment', lp.poultryloanpaymentid::text, COALESCE(lp.paymentnumber, 'Repayment #' || lp.poultryloanpaymentid), lp.paymentdate,
               lp.notes, l.lendername, lp.totalamount, lp.status
        FROM   poultryloanpayments lp CROSS JOIN fm JOIN poultryloans l ON l.poultryloanid = lp.poultryloanid
        WHERE  lp.farmid = fm.farm AND 'loan-payment' = ANY(p_types)
        UNION ALL
        SELECT 'cash-transfer', t.poultrycashtransferid::text, COALESCE(t.transfernumber, 'Transfer #' || t.poultrycashtransferid), t.transferdate,
               t.notes::text, NULL, t.amount, t.status::text
        FROM   poultrycashtransfers t CROSS JOIN fm WHERE t.farmid = fm.farm AND 'cash-transfer' = ANY(p_types)
        UNION ALL
        SELECT 'payroll', pr.poultrypayrollrunid::text, 'Payroll #' || pr.poultrypayrollrunid, pr.paydate::timestamp,
               pr.periodstart || ' to ' || pr.periodend, NULL, NULL::numeric, pr.status::text
        FROM   poultrypayrollruns pr CROSS JOIN fm
        WHERE  pr.farmid = fm.farm AND COALESCE(pr.isdeleted, FALSE) = FALSE AND 'payroll' = ANY(p_types)
        UNION ALL
        SELECT 'employee-loan', el.poultryemployeeloanid::text, COALESCE(el.loannumber, 'Advance #' || el.poultryemployeeloanid),
               el.disbursementdate::timestamp, el.purpose, NULL, el.principalamount, el.status
        FROM   poultryemployeeloans el CROSS JOIN fm WHERE el.farmid = fm.farm AND 'employee-loan' = ANY(p_types)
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

COMMENT ON FUNCTION public.fnti_poultry_impact(text, text, text, date) IS
    '658: Transaction Impact adapter for Poultry. Read-only; money and profit come from Poultry Financial Activity.';

COMMIT;
