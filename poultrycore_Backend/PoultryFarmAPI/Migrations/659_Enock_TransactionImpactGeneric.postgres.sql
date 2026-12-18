-- =============================================================================
-- 659  Transaction Impact Explorer -- GENERIC adapter              (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Implements the 656 contract for Generic companies:
--   fnti_generic_types()                         record types with an impact view
--   fnti_generic_impact(farm, type, id, asof)    SETOF ti_effect
--   fnti_generic_search(...)                     Explorer page search
--   fnti_generic_fa(...)                         internal: fnti_fa_effects with the
--                                                FA source names mapped to impact
--                                                types, so links open the record
--
-- Where each number comes from (never recomputed here):
--   money & profit   Generic Financial Activity (fngenericfa_events), keys:
--                      Receipt:<customerpaymentid>  ReceiptReversal:<id>
--                      SaleResidual:<saleid>        SaleRevenue:<saleid> (revenue
--                        + the sale's own GenericSaleCost when not split by project)
--                      StockCost:<expenseid>        CostRecognitionAdjustment:<expenseid>
--                      Expense:<expenseid>          (P&L leg + cash paid at entry)
--                      PurchasePayment:<purchaseid> (cash at entry + expensed part)
--                      SupplierPayment:<id>         OwnerContribution:<id> / OwnerDraw:<id>
--                      LoanReceived:<loanid>        LoanRepayment:<paymentid> (cash +
--                        interest/fees)             Payroll:<runid>
--                      EmployeeLoan:<cashtxid>      SaleRefund / PurchaseRefund /
--                      ExpenseRefund / SupplierPaymentRefund:<cashtransactionid>
--   stock            genericstockmovements (referencetype + referenceid), the
--                    adjustment's movementid, internal-use items, cost layers.
--
-- Generic facts the explanations must respect (found 2026-12-14):
--   * Reversed records are status 'Cancelled' + *reversalid. A reversed sale
--     leaves FA's revenue (SaleRevenue needs Approved) but its cash stays on
--     its day; the reversal / refund is its own row.
--   * FA revenue is the sale TOTAL, tax included.
--   * FA's expense leg has NO status filter: a Draft or Cancelled expense is
--     still listed by Financial Activity. Surfaced as a 'partial' diagnostic,
--     never hidden, never "fixed" here.
--   * Non-cash expense rows are NOT in FA's expense leg. Payroll runs write
--     their wage expense as such a row (sourcetype GenericPayrollRun), so the
--     wage expense is read from that expense record and marked 'partial'.
--   * An expense paid with a supplier on entry (ExpenseEntry) has its cash on
--     SupplierPayment:<genericexpenses.paidonentrypaymentid>.
--   * A purchase's mirror expense / payment (519) are the purchase itself:
--     shown once, on the purchase.
--   * Cost of goods sold exists only for stock held as deferred inventory:
--     the automatic GenericSaleCost rows. Cash-basis stock was expensed when
--     bought, so its sale carries no COGS -- said, not shown as zero.
--   * Loans / loan payments live in quoted PascalCase tables keyed by an
--     exact "FarmId"; everything else compares lower(farmid).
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
        WHERE  n.nspname = 'public' AND p.proname IN ('fnti_generic_types', 'fnti_generic_impact', 'fnti_generic_search', 'fnti_generic_fa')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_generic_types()
RETURNS TABLE(type text, label text, resource text, section text)
LANGUAGE sql IMMUTABLE AS $function$
    VALUES
        ('sale',              'Sale',                 'sales',             'Sales'),
        ('customer-payment',  'Customer payment',     'payments',          'Sales'),
        ('subscription',      'Subscription',         'subscriptions',     'Sales'),
        ('expense',           'Expense',              'expenses',          'Expenses'),
        ('supplier-payment',  'Supplier payment',     'supplier-payments', 'Expenses'),
        ('purchase',          'Purchase',             'inventory',         'Inventory'),
        ('stock-adjustment',  'Stock adjustment',     'inventory',         'Inventory'),
        ('stock-movement',    'Stock movement',       'stock',             'Inventory'),
        ('internal-use',      'Internal use',         'internal-use',      'Inventory'),
        ('owner-money',       'Owner money',          'owner-money',       'Money'),
        ('loan',              'Loan received',        'loans',             'Money'),
        ('loan-payment',      'Loan repayment',       'loans',             'Money'),
        ('cash-transfer',     'Cash transfer',        'cash-transfers',    'Money'),
        ('payroll',           'Payroll run',          'payroll',           'Staff'),
        ('employee-loan',     'Staff advance',        'employee-loans',    'Staff')
$function$;

-- -----------------------------------------------------------------------------
-- FA effects with FA's source names turned into impact types, so a row such as
-- "Cash Flow: Receipt #12" links to customer payment 12.
CREATE FUNCTION public.fnti_generic_fa(p_farmid text, p_from date, p_to date, p_keys text[],
                                       p_kind text DEFAULT 'direct', p_relationship text DEFAULT 'posting')
RETURNS SETOF public.ti_effect
LANGUAGE sql STABLE AS $function$
    SELECT f.kind, f.section,
           -- A stock loss or internal-use cost is an expense, not cost of goods sold.
           CASE WHEN f.effect = 'cogs' AND f.sourcetype = 'StockCost' AND f.label NOT ILIKE '%cost of goods%' THEN 'expense' ELSE f.effect END,
           f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate,
           CASE f.sourcetype
               WHEN 'Receipt'           THEN 'customer-payment'
               WHEN 'ReceiptReversal'   THEN 'customer-payment'
               WHEN 'SaleResidual'      THEN 'sale'
               WHEN 'SaleRevenue'       THEN 'sale'
               WHEN 'Expense'           THEN 'expense'
               WHEN 'StockCost'         THEN 'expense'
               WHEN 'PurchasePayment'   THEN 'purchase'
               WHEN 'SupplierPayment'   THEN 'supplier-payment'
               WHEN 'OwnerContribution' THEN 'owner-money'
               WHEN 'OwnerDraw'         THEN 'owner-money'
               WHEN 'LoanReceived'      THEN 'loan'
               WHEN 'LoanRepayment'     THEN 'loan-payment'
               WHEN 'Payroll'           THEN 'payroll'
               WHEN 'CashTransfer'      THEN 'cash-transfer'
               ELSE f.sourcetype END,
           f.sourceid, f.sourceref, f.relationship, f.verification, f.sensitivity, f.resource, f.detail,
           f.party, f.status, f.actor, f.seq
    FROM   public.fnti_fa_effects('generic', p_farmid, p_from, p_to, p_keys, p_kind, p_relationship) f;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_generic_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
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
    v_n     numeric;
    v_n2    numeric;
    v_n3    numeric;
    v_d3    date;
    v_b     boolean;
BEGIN
    BEGIN
        v_id := p_id::int;
    EXCEPTION WHEN others THEN
        RETURN;   -- not a Generic id: the API answers 404
    END;

    -- =========================================================================
    IF p_type = 'sale' THEN
        SELECT s.*, c.customername INTO r
        FROM   genericsales s LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
        WHERE  s.genericsaleid = v_id AND lower(s.farmid::text) = lower(p_farmid) AND COALESCE(s.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.saledate::date;

        RETURN NEXT public.fnti_effect('header', 'administrative', 'sale', COALESCE(NULLIF(btrim(r.receiptnumber), ''), 'Sale #' || v_id),
            r.totalamount, NULL, NULL, 'none', r.saledate, 'sale', v_id::text, COALESCE(NULLIF(btrim(r.receiptnumber), ''), 'Sale #' || v_id),
            'self', 'verified', NULL, NULL,
            COALESCE(r.salestype, 'Sale') || COALESCE(' · ' || NULLIF(btrim(r.notes), ''), '')
                || CASE WHEN r.genericsubscriptionid IS NOT NULL THEN ' · invoice of subscription #' || r.genericsubscriptionid ELSE '' END,
            COALESCE(r.customername, 'Walk-in'),
            CASE WHEN r.salereversalid IS NOT NULL THEN 'Reversed' ELSE r.status END, r.createdby);

        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'revenue', 'Sales Revenue', r.totalamount, NULL, NULL,
                'increase', r.saledate, p_verification => 'projected', p_seq => 10, p_detail => 'Expected when the sale is approved.');
            FOR x IN
                SELECT COALESCE(p.productname, i.description, 'Item') AS name,
                       SUM(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1)) AS q, MAX(COALESCE(p.unitofmeasure, 'units')) AS u
                FROM   genericsaleitems i LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
                WHERE  i.genericsaleid = v_id AND i.genericproductid IS NOT NULL AND COALESCE(p.trackinventory, TRUE)
                GROUP  BY 1
            LOOP
                RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.u, 'decrease',
                    r.saledate, p_verification => 'projected', p_seq => 50, p_detail => 'Leaves stock when the sale is approved.');
            END LOOP;
            v_n := LEAST(COALESCE(r.amountpaid, 0), r.totalamount);
            IF v_n > 0 THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_in', 'Cash account', v_n, NULL, NULL, 'increase',
                    r.saledate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 30,
                    p_detail => 'Payment entered with the sale; received when it is approved.');
            END IF;
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected',
                p_seq => 900, p_detail => 'This sale is a draft: nothing reaches revenue, stock or cash until it is approved.');
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
            RETURN;
        END IF;

        IF r.status = 'Cancelled' AND r.salereversalid IS NULL AND r.approvedat IS NULL THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Cancelled before approval', p_verification => 'no_direct',
                p_seq => 900, p_detail => 'Cancelled while still a draft: nothing was posted.');
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
            RETURN;
        END IF;

        -- More paid against the sale than it was worth: the cash is real, the
        -- excess is not revenue. Say so rather than leave it unexplained.
        IF COALESCE(r.amountpaid, 0) > COALESCE(r.totalamount, 0) + 0.005 THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'overpaid', 'Paid more than the sale',
                r.amountpaid - r.totalamount, NULL, NULL, 'none', p_verification => 'partial', p_seq => 906,
                p_detail => 'Payments linked to this sale total ' || r.amountpaid || ' against a sale of ' || r.totalamount
                         || '. The cash received is shown in full; the extra ' || (r.amountpaid - r.totalamount)
                         || ' is not revenue (an overpayment, or a payment meant for more than this sale).');
        END IF;

        -- Money & profit as posted: revenue (+ its merged cost), the counter
        -- residual and the payments taken WITH the sale (linked, same day).
        SELECT array_agg('Receipt:' || p.genericcustomerpaymentid) INTO v_keys
        FROM   genericcustomerpayments p
        WHERE  p.linkedsaleid = v_id AND lower(p.farmid::text) = lower(p_farmid)
          AND  p.paymentdate::date = v_d AND p.sourcetype IS NULL;
        v_keys := ARRAY['SaleRevenue:' || v_id, 'SaleResidual:' || v_id] || COALESCE(v_keys, '{}');
        RETURN QUERY
            SELECT f.kind, f.section, f.effect,
                   CASE WHEN f.effect = 'cogs' THEN 'Cost of goods sold' ELSE f.label END,
                   f.amount, f.quantity, f.unit, f.direction, f.effectivedate,
                   f.sourcetype, f.sourceid, f.sourceref,
                   CASE WHEN f.sourcetype = 'customer-payment' THEN 'payment' ELSE f.relationship END,
                   f.verification, f.sensitivity, f.resource,
                   CASE WHEN f.sourcetype = 'customer-payment' AND f.effect LIKE 'cash_%'
                        THEN 'Recorded as its own customer payment (' || f.sourceref || ') with the sale. ' || COALESCE(f.detail, '')
                        ELSE f.detail END,
                   f.party, f.status, f.actor, f.seq
            FROM   public.fnti_generic_fa(p_farmid, v_d, v_d, v_keys) f;

        -- Cost of goods sold split by project (StockCost:<expenseid>), or
        -- recognised on a later day (merged onto SaleRevenue:<saleid> there).
        SELECT array_agg('StockCost:' || e.genericexpenseid), MIN(e.expensedate::date), MAX(e.expensedate::date)
        INTO   v_keys, v_d2, v_d3
        FROM   genericexpenses e
        WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = v_id
          AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE
          AND  public.fngenericsalecost_projectsplit(e.farmid, e.sourceid);
        IF v_keys IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d2, v_d3, v_keys);
        END IF;
        SELECT MAX(e.expensedate::date) INTO v_d3
        FROM   genericexpenses e
        WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = v_id
          AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE
          AND  e.expensedate::date > v_d AND NOT public.fngenericsalecost_projectsplit(e.farmid, e.sourceid);
        IF v_d3 IS NOT NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d + 1, v_d3, ARRAY['SaleRevenue:' || v_id]) f WHERE f.effect = 'cogs';
        END IF;

        SELECT COUNT(*) INTO v_n FROM genericexpenses e
        WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourcetype = 'GenericSaleCost' AND e.sourceid = v_id
          AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE;
        SELECT COALESCE(SUM(a.deferredcost), 0), COALESCE(SUM(a.cost), 0) INTO v_n2, v_n3
        FROM   genericcostallocations a
        WHERE  lower(a.farmid) = lower(p_farmid) AND a.referencetype = 'Sale' AND a.referenceid = v_id;
        IF v_n = 0 AND EXISTS (SELECT 1 FROM genericsaleitems i WHERE i.genericsaleid = v_id AND i.genericproductid IS NOT NULL) THEN
            IF v_n2 > 0 THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'cogs', 'Cost of goods sold', v_n2, p_verification => 'expected_missing',
                    p_sensitivity => 'cost', p_seq => 901,
                    p_detail => 'Stock held as deferred inventory left with this sale, but no cost-of-goods-sold row was found for it.');
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of goods sold', p_verification => 'no_direct', p_seq => 25,
                    p_detail => 'The stock sold was charged to profit when it was bought (cash-basis recognition), so this sale carries no separate cost of goods sold.');
            END IF;
        END IF;
        IF NOT EXISTS (SELECT 1 FROM genericsaleitems i WHERE i.genericsaleid = v_id AND i.genericproductid IS NOT NULL) THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'no_stock', 'Stock', p_verification => 'no_direct', p_seq => 51,
                p_detail => 'Service lines only: no stock moved.');
        END IF;
        IF COALESCE(r.taxamount, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'revenue', 'Tax inside revenue', r.taxamount, p_verification => 'partial',
                p_seq => 902, p_detail => 'Financial Activity counts the sale total, including ' || r.taxamount
                    || ' of tax, as revenue. Tax collected is owed onward, so true revenue is ' || (r.totalamount - r.taxamount) || '.');
        END IF;
        IF COALESCE(r.applycreditamount, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'credit_applied', 'Customer credit used', r.applycreditamount, NULL, NULL,
                'decrease', r.saledate, p_seq => 35, p_detail => 'Paid from the customer''s credit: no new cash came in for this part.');
        END IF;

        -- Stock: what left with this sale, per product.
        FOR x IN
            SELECT m.genericproductid, p.productname, SUM(m.quantity) AS q, MAX(COALESCE(p.unitofmeasure, 'units')) AS u,
                   SUM(ABS(COALESCE(m.totalcostvalue, 0))) AS val, MIN(m.movementdate) AS dt
            FROM   genericstockmovements m LEFT JOIN genericproducts p ON p.genericproductid = m.genericproductid
            WHERE  lower(m.farmid::text) = lower(p_farmid) AND m.referencetype = 'Sale' AND m.referenceid = v_id AND m.movementtype = 'SaleOut'
            GROUP  BY m.genericproductid, p.productname
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(x.productname, 'Product'), NULL, x.q, x.u,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, x.dt, 'sale', v_id::text, NULL, 'stock', 'verified',
                p_detail => 'Stock ledger: SaleOut', p_seq => 50);
            IF x.val > 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(x.productname, 'Product'), x.val, NULL, NULL,
                    'decrease', x.dt, 'sale', v_id::text, NULL, 'stock', 'verified', 'cost', p_seq => 51,
                    p_detail => 'Cost of the stock that left, at the costing method''s value.');
            END IF;
        END LOOP;
        IF NOT FOUND AND EXISTS (SELECT 1 FROM genericsaleitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid
                                 WHERE i.genericsaleid = v_id AND COALESCE(p.trackinventory, TRUE)) THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement', p_verification => 'expected_missing',
                p_seq => 903, p_detail => 'This sale has stocked product lines but no SaleOut row in the stock ledger.');
        END IF;

        -- Project attribution of the lines.
        FOR x IN
            SELECT pr.genericprojectid, pr.name, pr.projectnumber, SUM(i.linetotal * a.share) AS amt
            FROM   genericprojectallocations a
            JOIN   genericsaleitems i ON i.genericsaleitemid = a.sourcelineid
            JOIN   genericprojects pr ON pr.genericprojectid = a.genericprojectid
            WHERE  lower(a.farmid) = lower(p_farmid) AND a.sourcetype = 'SaleLine' AND a.sourceid = v_id AND a.status = 'Active'
            GROUP  BY pr.genericprojectid, pr.name, pr.projectnumber
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'attribution', COALESCE(x.projectnumber || ' · ', '') || x.name,
                x.amt, NULL, NULL, 'none', r.saledate, NULL, x.genericprojectid::text, x.projectnumber, 'attribution', 'verified',
                p_seq => 180, p_detail => 'Share of this sale''s lines credited to the project.');
        END LOOP;

        -- Related: later payments (linked or allocated), payment reversals,
        -- returns and the sale reversal.
        FOR x IN
            SELECT p.genericcustomerpaymentid AS pid, COALESCE(a.amountapplied, p.amount) AS amt, p.paymentdate, p.status, p.createdby, p.referenceno
            FROM   genericcustomerpayments p
            LEFT   JOIN customerpaymentallocation a ON a.module = 'generic' AND a.paymentid = p.genericcustomerpaymentid AND a.saleid = v_id AND a.status = 'Posted'
            WHERE  lower(p.farmid::text) = lower(p_farmid)
              AND  (p.linkedsaleid = v_id OR a.allocationid IS NOT NULL)
              AND  NOT (p.linkedsaleid = v_id AND p.paymentdate::date = r.saledate::date AND p.sourcetype IS NULL)
              AND  p.paymentdate < v_cut
            ORDER  BY p.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_in', 'Payment #' || x.pid, x.amt, NULL, NULL, 'increase',
                x.paymentdate, 'customer-payment', x.pid::text, COALESCE(x.referenceno, 'Payment #' || x.pid), 'later', 'verified',
                p_status => x.status, p_actor => x.createdby, p_seq => 200,
                p_detail => 'Paid on its own date; reduced what the customer owed on this sale.');
        END LOOP;
        FOR x IN
            SELECT p.* FROM genericcustomerpayments p
            WHERE  lower(p.farmid::text) = lower(p_farmid) AND p.status = 'Reversed' AND p.reversedat < v_cut
              AND  (p.linkedsaleid = v_id OR EXISTS (SELECT 1 FROM customerpaymentallocation a WHERE a.module = 'generic'
                                                       AND a.paymentid = p.genericcustomerpaymentid AND a.saleid = v_id))
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', 'Payment #' || x.genericcustomerpaymentid, x.amount, NULL, NULL,
                'decrease', x.reversedat, 'customer-payment', x.genericcustomerpaymentid::text, 'Payment #' || x.genericcustomerpaymentid,
                'reversal', 'verified', p_actor => x.reversedby, p_seq => 210,
                p_detail => 'This payment was reversed' || COALESCE(': ' || x.reversalreason, '') || '. The money went back out on the day of the reversal.');
        END LOOP;
        FOR x IN
            SELECT r2.*, (SELECT SUM(l.quantity) FROM genericsalereturnlines l WHERE l.salereturnid = r2.salereturnid) AS q
            FROM   genericsalereturns r2 WHERE r2.genericsaleid = v_id AND lower(r2.farmid) = lower(p_farmid) AND r2.returndate < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', public.fngenericsalereturn_reference(x.salereturnid),
                x.creditamount, x.q, 'units', 'decrease', x.returndate, NULL, x.salereturnid::text,
                public.fngenericsalereturn_reference(x.salereturnid), 'reversal', 'verified', p_actor => x.createdby, p_seq => 215,
                p_detail => 'Goods returned (' || COALESCE(x.handling, 'credit') || '): revenue taken back '
                         || COALESCE(x.revenueamount, 0) || CASE WHEN x.cashtransactionid IS NOT NULL THEN '; refunded in cash.' ELSE '.' END);
        END LOOP;
        FOR x IN
            SELECT * FROM genericsalereversals v WHERE v.genericsaleid = v_id AND lower(v.farmid) = lower(p_farmid) AND v.occurredat < v_cut
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalamount, NULL, NULL,
                'decrease', COALESCE(x.businessdate::timestamp, x.occurredat), 'sale', v_id::text, x.reversalnumber, 'reversal', 'verified',
                p_actor => x.reversedby, p_seq => 220,
                p_detail => 'Sale reversed' || COALESCE(' (' || x.reason || ')', '') || '. Payments: ' || COALESCE(x.paymenthandling, 'none')
                         || CASE WHEN COALESCE(x.creditcreated, 0) > 0 THEN '; kept as customer credit ' || x.creditcreated ELSE '' END
                         || CASE WHEN COALESCE(x.cashreversed, 0) > 0 THEN '; refunded ' || x.cashreversed ELSE '' END || '.');
        END LOOP;
        FOR x IN
            SELECT m.genericproductid, p.productname, SUM(m.quantity) AS q, MAX(COALESCE(p.unitofmeasure, 'units')) AS u, MIN(m.movementdate) AS dt
            FROM   genericstockmovements m LEFT JOIN genericproducts p ON p.genericproductid = m.genericproductid
            WHERE  lower(m.farmid::text) = lower(p_farmid) AND m.referencetype = 'Sale' AND m.referenceid = v_id
              AND  m.movementtype <> 'SaleOut' AND m.movementdate < v_cut
            GROUP  BY m.genericproductid, p.productname
        LOOP
            RETURN NEXT public.fnti_effect('related', 'inventory', 'inventory_qty', COALESCE(x.productname, 'Product'), NULL, x.q, x.u,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, x.dt, NULL, NULL, NULL, 'reversal', 'verified',
                p_seq => 225, p_detail => 'Stock that came back (return or reversal).');
        END LOOP;
        IF r.correctssaleid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Sale #' || r.correctssaleid,
                p_sourcetype => 'sale', p_sourceid => r.correctssaleid::text, p_sourceref => 'Sale #' || r.correctssaleid,
                p_relationship => 'reversal', p_seq => 222, p_detail => 'This sale corrects (replaces) an earlier, reversed sale.');
        END IF;
        FOR x IN SELECT s2.genericsaleid FROM genericsales s2 WHERE s2.correctssaleid = v_id AND lower(s2.farmid) = lower(p_farmid) LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Sale #' || x.genericsaleid,
                p_sourcetype => 'sale', p_sourceid => x.genericsaleid::text, p_sourceref => 'Sale #' || x.genericsaleid,
                p_relationship => 'later', p_seq => 221, p_detail => 'The corrected sale that replaced this one.');
        END LOOP;
        IF r.genericsubscriptionid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', 'Subscription #' || r.genericsubscriptionid,
                p_sourcetype => 'subscription', p_sourceid => r.genericsubscriptionid::text, p_relationship => 'posting', p_seq => 190,
                p_detail => 'Invoice for ' || COALESCE(r.billingperiodstart::text, '?') || ' to ' || COALESCE(r.billingperiodend::text, '?') || '.');
        END IF;

        IF r.status = 'Cancelled' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 904,
                p_detail => 'This sale is reversed, so Profit & Loss and Financial Activity no longer count its revenue. '
                         || 'The original value is shown from the sale record; money it took stays on its own day, the refund is its own row.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'revenue', 'Original sale value', r.totalamount, NULL, NULL,
                'increase', r.saledate, 'sale', v_id::text, NULL, 'self', 'partial',
                p_detail => 'From the sale record. Reversed later; see related activity.', p_seq => 10);
        END IF;

        -- Position now (or as of).
        IF p_asof IS NULL THEN
            v_n := COALESCE(r.amountpaid, 0);
        ELSE
            SELECT COALESCE(SUM(COALESCE(a.amountapplied, p.amount)) FILTER (WHERE p.status <> 'Reversed' OR p.reversedat >= v_cut), 0)
            INTO   v_n
            FROM   genericcustomerpayments p
            LEFT   JOIN customerpaymentallocation a ON a.module = 'generic' AND a.paymentid = p.genericcustomerpaymentid AND a.saleid = v_id AND a.status = 'Posted'
            WHERE  lower(p.farmid::text) = lower(p_farmid) AND (p.linkedsaleid = v_id OR a.allocationid IS NOT NULL) AND p.paymentdate < v_cut;
        END IF;
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, LEAST(v_n + COALESCE(r.applycreditamount, 0), r.totalamount),
            p_seq => 300, p_detail => 'Payments and credit recorded against this sale.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.customername, 'Customer'),
            CASE WHEN r.status = 'Cancelled' THEN 0
                 ELSE GREATEST(r.totalamount - v_n - COALESCE(r.applycreditamount, 0), 0) END,
            p_direction => CASE WHEN r.status <> 'Cancelled' AND r.totalamount - v_n - COALESCE(r.applycreditamount, 0) > 0 THEN 'increase' ELSE 'none' END,
            p_seq => 301);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.salereversalid IS NOT NULL THEN 'Reversed' ELSE r.status END, p_seq => 302);

        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversalreason, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'customer-payment' THEN
        SELECT p.*, c.customername INTO r
        FROM   genericcustomerpayments p LEFT JOIN genericcustomers c ON c.genericcustomerid = p.genericcustomerid
        WHERE  p.genericcustomerpaymentid = v_id AND lower(p.farmid::text) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.paymentdate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'customer-payment', COALESCE(NULLIF(btrim(r.referenceno), ''), 'Payment #' || v_id),
            r.amount, NULL, NULL, 'none', r.paymentdate, 'customer-payment', v_id::text, COALESCE(NULLIF(btrim(r.referenceno), ''), 'Payment #' || v_id),
            'self', 'verified', NULL, NULL,
            COALESCE(r.paymentmethod, 'Payment') || COALESCE(' · ' || r.sourcetype, '') || COALESCE(' · ' || NULLIF(btrim(r.notes), ''), ''),
            r.customername, r.status, r.createdby);

        RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['Receipt:' || v_id]);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Collecting money for a sale is not new revenue: the revenue was counted when the sale was approved.');

        v_n := 0;
        FOR x IN
            SELECT a.saleid, a.amountapplied, a.status FROM customerpaymentallocation a
            WHERE  a.module = 'generic' AND a.paymentid = v_id AND lower(a.farmid) = lower(p_farmid)
            UNION
            SELECT r.linkedsaleid, r.amount, 'Posted' WHERE r.linkedsaleid IS NOT NULL
              AND NOT EXISTS (SELECT 1 FROM customerpaymentallocation a WHERE a.module = 'generic' AND a.paymentid = v_id)
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Sale #' || x.saleid, x.amountapplied, NULL, NULL,
                'decrease', r.paymentdate, 'sale', x.saleid::text, 'Sale #' || x.saleid, 'allocation', 'verified', p_status => x.status,
                p_seq => 190, p_detail => 'Applied to this sale: reduced what the customer owes on it.');
            IF x.status = 'Posted' THEN v_n := v_n + x.amountapplied; END IF;
        END LOOP;
        IF r.amount - v_n > 0.005 AND r.status <> 'Reversed' THEN
            RETURN NEXT public.fnti_effect('position', 'financial', 'credit_applied', COALESCE(r.customername, 'Customer'), r.amount - v_n,
                p_seq => 302, p_detail => 'Not applied to any sale: held on the customer''s account (old balance or credit).');
        END IF;

        IF r.status = 'Reversed' THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, r.reversedat::date, r.reversedat::date,
                ARRAY['ReceiptReversal:' || v_id], 'related', 'reversal')
                WHERE r.reversedat < v_cut;
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Payment reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. The receipt stays on its day; the money going back out is its own row.');
        END IF;
        FOR x IN
            SELECT a.genericprojectid, pr.name, pr.projectnumber, a.share FROM genericprojectallocations a
            JOIN genericprojects pr ON pr.genericprojectid = a.genericprojectid
            WHERE lower(a.farmid) = lower(p_farmid) AND a.sourcetype = 'CustomerPayment' AND a.sourceid = v_id AND a.status = 'Active'
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'attribution', COALESCE(x.projectnumber || ' · ', '') || x.name,
                r.amount * x.share, p_relationship => 'attribution', p_sourceid => x.genericprojectid::text, p_seq => 180);
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 303);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'expense' THEN
        SELECT e.*, s.suppliername, ec.name AS categoryname INTO r
        FROM   genericexpenses e
        LEFT   JOIN genericsuppliers s ON s.genericsupplierid = e.genericsupplierid
        LEFT   JOIN genericexpensecategories ec ON ec.genericexpensecategoryid = e.genericexpensecategoryid
        WHERE  e.genericexpenseid = v_id AND lower(e.farmid::text) = lower(p_farmid) AND COALESCE(e.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.expensedate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'expense', 'Expense #' || v_id, r.amount, NULL, NULL, 'none',
            r.expensedate, 'expense', v_id::text, 'Expense #' || v_id, 'self', 'verified', NULL, NULL,
            COALESCE(r.description, '') || COALESCE(' · ' || r.categoryname, '')
                || CASE WHEN r.sourcetype IS NOT NULL THEN ' (from ' || r.sourcetype || ')' ELSE '' END,
            COALESCE(r.suppliername, r.paidto), r.status, r.createdby);

        v_b := public.fngenericpurchase_ismirrorexpense(v_id);
        IF r.status IN ('Draft', 'Submitted') THEN
            v_n := CASE WHEN r.paymentmethod IN ('Credit', 'NonCash') THEN 0 ELSE LEAST(COALESCE(r.amountpaid, r.amount), r.amount) END;
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', COALESCE(r.categoryname, 'Expense'), r.amount, NULL, NULL,
                'increase', r.expensedate, p_verification => 'projected', p_seq => 20, p_detail => 'Expected on approval.');
            IF v_n > 0 THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', v_n, NULL, NULL, 'decrease',
                    r.expensedate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31,
                    p_detail => 'Paid on approval, assuming the proposed payment goes through.');
            END IF;
            IF r.amount - v_n > 0 AND r.paymentmethod <> 'NonCash' THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'position:SupplierPayable', COALESCE(r.suppliername, r.paidto, 'Supplier'),
                    r.amount - v_n, NULL, NULL, 'increase', r.expensedate, p_verification => 'projected', p_seq => 40,
                    p_detail => 'Left to pay after approval.');
            END IF;
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected',
                p_seq => 900, p_detail => 'This expense is ' || r.status || ': nothing reaches cash or profit until it is approved.');
            IF COALESCE(r.paymentmethod, '') <> 'NonCash' AND NOT v_b AND r.amount > 0 THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Financial Activity lists this draft', r.amount,
                    p_verification => 'partial', p_seq => 905,
                    p_detail => 'Generic Financial Activity reads expenses without checking their status, so it already shows this '
                             || lower(r.status) || ' expense. Profit & Loss counts approved expenses only.');
            END IF;
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Rejected', p_verification => 'no_direct',
                p_seq => 900, p_detail => 'Rejected: nothing was posted.');
        ELSIF v_b THEN
            -- 519 mirror row of a purchase: the purchase carries it.
            SELECT pu.genericpurchaseid INTO v_n FROM genericpurchases pu WHERE pu.genericexpenseid = v_id LIMIT 1;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit and cash', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'This is the purchase''s own expense record. Its profit and cash effects are shown once, on the purchase.');
            IF r.status = 'Cancelled' THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Purchase cost reversed here', r.amount,
                    p_verification => 'historical_gap', p_seq => 906,
                    p_detail => 'This purchase''s own expense record was reversed on its own while the purchase stayed approved, '
                             || 'so the purchase''s cost is no longer in Profit & Loss.');
            END IF;
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', 'Purchase #' || v_n,
                p_sourcetype => 'purchase', p_sourceid => v_n::text, p_sourceref => 'Purchase #' || v_n, p_relationship => 'posting',
                p_seq => 190, p_detail => 'Written by this purchase.');
        ELSIF public.fngenericcost_iscostrow(r.sourcetype) AND r.sourcetype = 'GenericSaleCost'
              AND NOT public.fngenericsalecost_projectsplit(r.farmid, r.sourceid) THEN
            -- Merged into the sale's own FA row: read the cost from the record.
            IF r.status = 'Approved' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'cogs', 'Cost of goods sold', r.amount, NULL, NULL,
                    CASE WHEN r.amount >= 0 THEN 'increase' ELSE 'decrease' END, r.expensedate, 'sale', r.sourceid::text,
                    'Sale #' || r.sourceid, 'posting', 'verified', 'cost', p_seq => 20,
                    p_detail => 'Financial Activity shows this cost on Sale #' || r.sourceid || '''s row, beside its revenue.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Stock that was already paid for left inventory: no money moved.');
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', 'Sale #' || r.sourceid,
                p_sourcetype => 'sale', p_sourceid => r.sourceid::text, p_sourceref => 'Sale #' || r.sourceid, p_relationship => 'posting', p_seq => 190);
        ELSIF public.fngenericcost_iscostrow(r.sourcetype) THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['StockCost:' || v_id]);
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Cost of stock already paid for: no money moved.');
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', r.sourcetype || ' #' || r.sourceid,
                p_sourcetype => CASE WHEN r.sourcetype IN ('GenericStockLossCost', 'GenericStockLossCostReversal') THEN 'stock-adjustment'
                                     WHEN r.sourcetype = 'GenericInternalUsageCost' THEN 'internal-use'
                                     WHEN r.sourcetype = 'GenericSaleCost' THEN 'sale' END,
                p_sourceid => r.sourceid::text, p_sourceref => r.sourcetype || ' #' || r.sourceid, p_relationship => 'posting', p_seq => 190,
                p_detail => 'This cost was written by that record.');
        ELSIF r.sourcetype = 'GenericCostRecognitionAdjustment' THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['CostRecognitionAdjustment:' || v_id]);
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'A change of how stock cost is recognised: no money moved.');
        ELSIF r.paymentmethod = 'NonCash' THEN
            -- Not in FA's expense leg (non-cash rows are skipped there).
            IF r.status = 'Approved' THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'expense', COALESCE(r.categoryname, r.sourcetype, 'Expense'), r.amount, NULL, NULL,
                    'increase', r.expensedate, 'expense', v_id::text, 'Expense #' || v_id, 'posting', 'partial',
                    CASE WHEN r.sourcetype = 'GenericPayrollRun' THEN 'payroll' END, p_seq => 20,
                    p_detail => 'From the expense record: Financial Activity does not list non-cash expense rows.');
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Not in Financial Activity', r.amount,
                    p_verification => 'partial', p_seq => 905,
                    p_detail => 'This approved non-cash expense is not listed by Generic Financial Activity, so the profit figure there may not include it.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => CASE WHEN r.sourcetype = 'GenericPayrollRun' THEN 'The wage cost of a payroll run; the cash leaves when the run is marked paid.'
                                 ELSE 'A non-cash cost: no money moved.' END);
            IF r.sourcetype = 'GenericPayrollRun' THEN
                RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', 'Payroll #' || r.sourceid,
                    p_sourcetype => 'payroll', p_sourceid => r.sourceid::text, p_sourceref => 'Payroll #' || r.sourceid, p_relationship => 'posting', p_seq => 190);
            END IF;
        ELSE
            -- Approved, or reversed after approval: FA's own row (+ the
            -- supplier payment that paid it on entry).
            v_keys := ARRAY['Expense:' || v_id]
                   || CASE WHEN r.paidonentrypaymentid IS NOT NULL THEN ARRAY['SupplierPayment:' || r.paidonentrypaymentid] ELSE '{}' END;
            RETURN QUERY
                SELECT f.kind, f.section, f.effect, f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate,
                       f.sourcetype, f.sourceid, f.sourceref,
                       CASE WHEN f.sourcetype = 'supplier-payment' THEN 'payment' ELSE f.relationship END,
                       f.verification, f.sensitivity, f.resource,
                       CASE WHEN f.sourcetype = 'supplier-payment' THEN 'Paid on entry through supplier payment #' || f.sourceid || '. ' || COALESCE(f.detail, '')
                            ELSE f.detail END,
                       f.party, f.status, f.actor, f.seq
                FROM   public.fnti_generic_fa(p_farmid, v_d, v_d, v_keys) f;
            IF r.sourcetype IS NOT NULL THEN
                RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', r.sourcetype || ' #' || r.sourceid,
                    p_sourcetype => CASE r.sourcetype WHEN 'GenericInternalUsage' THEN 'internal-use' WHEN 'Purchase' THEN 'purchase' END,
                    p_sourceid => r.sourceid::text, p_sourceref => r.sourcetype || ' #' || r.sourceid, p_relationship => 'posting',
                    p_seq => 190, p_detail => 'This expense was written by that record.');
            END IF;
            IF r.status = 'Cancelled' THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Reversed, still listed', r.amount, p_verification => 'partial',
                    p_seq => 905, p_detail => 'This expense is reversed. Profit & Loss counts approved expenses only, but Generic Financial Activity '
                             || 'reads expenses without checking their status and still lists it.');
            END IF;
        END IF;

        -- Reversal, refund, later supplier payments.
        IF r.expensereversalid IS NOT NULL OR r.reversedat IS NOT NULL THEN
            FOR x IN SELECT * FROM genericexpensereversals v WHERE v.genericexpenseid = v_id AND lower(v.farmid) = lower(p_farmid) AND v.occurredat < v_cut LOOP
                RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalamount, NULL, NULL, 'decrease',
                    COALESCE(x.businessdate::timestamp, x.occurredat), 'expense', v_id::text, x.reversalnumber, 'reversal', 'verified',
                    p_actor => x.reversedby, p_seq => 220,
                    p_detail => 'Expense reversed' || COALESCE(' (' || x.reason || ')', '') || '. Payments: ' || COALESCE(x.paymenthandling, 'none')
                             || CASE WHEN COALESCE(x.refunded, 0) > 0 THEN '; refunded ' || x.refunded ELSE '' END
                             || CASE WHEN COALESCE(x.creditcreated, 0) > 0 THEN '; kept as supplier credit ' || x.creditcreated ELSE '' END || '.');
            END LOOP;
            FOR x IN SELECT t.* FROM genericcashtransactions t WHERE lower(t.farmid) = lower(p_farmid) AND t.sourcetype = 'ExpenseReversal'
                       AND t.sourceid = v_id AND t.transactiontype = 'CashIn' AND t.transactiondate < v_cut LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'cash_in', 'Refund', ABS(x.amount), NULL, NULL, 'increase', x.transactiondate,
                    NULL, x.genericcashtransactionid::text, 'ExpenseRefund #' || x.genericcashtransactionid, 'reversal', 'verified', 'bank',
                    p_seq => 221, p_detail => 'Money paid back by the supplier when the expense was reversed.');
            END LOOP;
        END IF;
        FOR x IN
            SELECT a.amountapplied, a.fromcredit, a.status, sp.genericsupplierpaymentid, sp.paymentdate
            FROM   supplierpaymentallocation a JOIN genericsupplierpayments sp ON sp.genericsupplierpaymentid = a.paymentid
            WHERE  a.module = 'generic' AND a.documenttype = 'Expense' AND a.documentid = v_id AND lower(sp.farmid) = lower(p_farmid)
              AND  sp.genericsupplierpaymentid IS DISTINCT FROM r.paidonentrypaymentid AND sp.paymentdate < v_cut
            ORDER  BY sp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'cash_out' END,
                'Supplier payment #' || x.genericsupplierpaymentid, x.amountapplied, NULL, NULL, 'decrease', x.paymentdate,
                'supplier-payment', x.genericsupplierpaymentid::text, 'Supplier payment #' || x.genericsupplierpaymentid, 'later', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'Paid later against this expense; reduced what is owed.');
        END LOOP;
        FOR x IN
            SELECT a.genericprojectid, pr.name, pr.projectnumber, a.share FROM genericprojectallocations a
            JOIN genericprojects pr ON pr.genericprojectid = a.genericprojectid
            WHERE lower(a.farmid) = lower(p_farmid) AND a.sourcetype = 'Expense' AND a.sourceid = v_id AND a.status = 'Active'
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'attribution', COALESCE(x.projectnumber || ' · ', '') || x.name,
                r.amount * x.share, p_relationship => 'attribution', p_sourceid => x.genericprojectid::text, p_seq => 180,
                p_detail => 'Share of this expense charged to the project.');
        END LOOP;
        IF r.correctsexpenseid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'correction', 'Expense #' || r.correctsexpenseid,
                p_sourcetype => 'expense', p_sourceid => r.correctsexpenseid::text, p_relationship => 'reversal', p_seq => 222,
                p_detail => 'This expense replaces an earlier, reversed one.');
        END IF;

        IF r.status NOT IN ('Draft', 'Submitted', 'Rejected') AND COALESCE(r.paymentmethod, '') <> 'NonCash' AND NOT v_b
           AND NOT public.fngenericcost_iscostrow(r.sourcetype) THEN
            v_n := CASE WHEN p_asof IS NULL THEN LEAST(COALESCE(r.amountpaid, 0), r.amount) ELSE NULL END;
            IF v_n IS NULL THEN
                SELECT COALESCE(SUM(a.amountapplied), 0) INTO v_n
                FROM   supplierpaymentallocation a JOIN genericsupplierpayments sp ON sp.genericsupplierpaymentid = a.paymentid
                WHERE  a.module = 'generic' AND a.documenttype = 'Expense' AND a.documentid = v_id AND a.status = 'Posted' AND sp.paymentdate < v_cut;
                v_n := LEAST(v_n + CASE WHEN r.paymentmethod = 'Credit' THEN 0 ELSE GREATEST(COALESCE(r.amountpaid, r.amount) - v_n, 0) END, r.amount);
            END IF;
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, v_n, p_seq => 300);
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, r.paidto, 'Supplier'),
                CASE WHEN r.status = 'Cancelled' THEN 0 ELSE GREATEST(r.amount - v_n, 0) END,
                p_direction => CASE WHEN r.amount - v_n > 0 AND r.status <> 'Cancelled' THEN 'increase' ELSE 'none' END, p_seq => 301);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat, p_actor => r.reversedby,
                p_detail => r.reversalreason, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase' THEN
        SELECT pu.*, s.suppliername INTO r
        FROM   genericpurchases pu LEFT JOIN genericsuppliers s ON s.genericsupplierid = pu.genericsupplierid
        WHERE  pu.genericpurchaseid = v_id AND lower(pu.farmid::text) = lower(p_farmid) AND COALESCE(pu.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.purchasedate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase',
            COALESCE(NULLIF(btrim(r.invoicenumber), ''), 'Purchase #' || v_id), r.totalamount, NULL, NULL, 'none', r.purchasedate,
            'purchase', v_id::text, COALESCE(NULLIF(btrim(r.invoicenumber), ''), 'Purchase #' || v_id), 'self', 'verified', NULL, NULL,
            r.notes, r.suppliername, CASE WHEN r.purchasereversalid IS NOT NULL THEN 'Reversed' ELSE r.status END, r.createdby);

        IF r.status = 'Draft' THEN
            FOR x IN
                SELECT COALESCE(p.productname, i.description, 'Item') AS name, SUM(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1)) AS q,
                       MAX(COALESCE(p.unitofmeasure, 'units')) AS u, SUM(i.linetotal) AS v
                FROM   genericpurchaseitems i LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
                WHERE  i.genericpurchaseid = v_id GROUP BY 1
            LOOP
                RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.u, 'increase', r.purchasedate,
                    p_verification => 'projected', p_seq => 50, p_detail => 'Received into stock when the purchase is approved.');
                RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_value', x.name, x.v, NULL, NULL, 'increase', r.purchasedate,
                    p_verification => 'projected', p_sensitivity => 'cost', p_seq => 51);
            END LOOP;
            v_n := LEAST(COALESCE(r.amountpaid, 0), r.totalamount);
            IF v_n > 0 THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', v_n, NULL, NULL, 'decrease', r.purchasedate,
                    p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31, p_detail => 'Paid on approval.');
            END IF;
            IF r.totalamount - v_n > 0 THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'position:SupplierPayable', COALESCE(r.suppliername, 'Supplier'),
                    r.totalamount - v_n, NULL, NULL, 'increase', r.purchasedate, p_verification => 'projected', p_seq => 40,
                    p_detail => 'Owed to the supplier after approval.');
            END IF;
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'This purchase is a draft: no stock, cash or cost moves until it is approved. How much is expensed at once depends on each item''s recognition policy.');
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
            RETURN;
        END IF;

        IF r.status = 'Cancelled' AND r.purchasereversalid IS NULL AND r.approvedat IS NULL THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Cancelled before approval', p_verification => 'no_direct',
                p_seq => 900, p_detail => 'Cancelled while still a draft: nothing was posted.');
            RETURN;
        END IF;

        -- Cash at entry + the part expensed at purchase (merged by FA, 523/559).
        RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['PurchasePayment:' || v_id]);

        -- Stock received, per product, and what of its cost is held in inventory.
        FOR x IN
            SELECT m.genericproductid, p.productname, SUM(m.quantity) AS q, MAX(COALESCE(p.unitofmeasure, 'units')) AS u, MIN(m.movementdate) AS dt
            FROM   genericstockmovements m LEFT JOIN genericproducts p ON p.genericproductid = m.genericproductid
            WHERE  lower(m.farmid::text) = lower(p_farmid) AND m.referencetype = 'Purchase' AND m.referenceid = v_id AND m.movementtype = 'PurchaseIn'
            GROUP  BY m.genericproductid, p.productname
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(x.productname, 'Product'), NULL, x.q, x.u, 'increase',
                x.dt, 'purchase', v_id::text, NULL, 'stock', 'verified', p_detail => 'Stock ledger: PurchaseIn', p_seq => 50);
        END LOOP;
        IF NOT FOUND AND EXISTS (SELECT 1 FROM genericpurchaseitems i JOIN genericproducts p ON p.genericproductid = i.genericproductid
                                 WHERE i.genericpurchaseid = v_id AND COALESCE(p.trackinventory, TRUE)) THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement', p_verification => 'expected_missing',
                p_seq => 903, p_detail => 'This purchase has stocked product lines but no PurchaseIn row in the stock ledger.');
        END IF;
        SELECT COALESCE(SUM(l.deferredtotalcost), 0), COALESCE(SUM(l.totalcost), 0), COALESCE(SUM(l.deferredremainingcost), 0)
        INTO   v_n, v_n2, v_n3
        FROM   genericcostlayers l WHERE lower(l.farmid) = lower(p_farmid) AND l.purchaseid = v_id AND l.splitfromlayerid IS NULL;
        IF v_n > 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', 'Held as deferred inventory', v_n, NULL, NULL, 'increase',
                r.purchasedate, 'purchase', v_id::text, NULL, 'stock', 'verified', 'cost', p_seq => 52,
                p_detail => 'Not charged to profit yet: it becomes cost of goods sold (or a loss) as the stock leaves.');
        END IF;
        IF v_n2 > 0 AND v_n2 - v_n > 0.005 THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', 'Expensed at purchase', v_n2 - v_n, NULL, NULL, 'none',
                r.purchasedate, 'purchase', v_id::text, NULL, 'stock', 'verified', 'cost', p_seq => 53,
                p_detail => 'Items on the cash-basis policy: their cost went to profit on the purchase date (see the expense above).');
            IF r.status = 'Approved' AND NOT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.genericexpenseid = r.genericexpenseid
                                                       AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE AND e.amount > 0) THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Expensed part not posted', v_n2 - v_n,
                    p_verification => 'expected_missing', p_sensitivity => 'cost', p_seq => 906,
                    p_detail => 'The cost layers say ' || (v_n2 - v_n) || ' of this purchase was expensed at purchase, but the purchase''s own expense record '
                             || COALESCE('(#' || r.genericexpenseid || ', ' || (SELECT lower(e.status) FROM genericexpenses e WHERE e.genericexpenseid = r.genericexpenseid) || ')', '(none)')
                             || ' is not approved, so Profit & Loss and Financial Activity show no cost for it.');
            END IF;
        END IF;

        -- Later supplier payments, reversal, refund.
        FOR x IN
            SELECT a.amountapplied, a.fromcredit, a.status, sp.genericsupplierpaymentid, sp.paymentdate
            FROM   supplierpaymentallocation a JOIN genericsupplierpayments sp ON sp.genericsupplierpaymentid = a.paymentid
            WHERE  a.module = 'generic' AND a.documenttype = 'Purchase' AND a.documentid = v_id AND lower(sp.farmid) = lower(p_farmid)
              AND  NOT public.fngenericpurchase_ismirrorpayment(sp.linkedpurchaseid, sp.linkedexpenseid) AND sp.paymentdate < v_cut
            ORDER  BY sp.paymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'cash_out' END,
                'Supplier payment #' || x.genericsupplierpaymentid, x.amountapplied, NULL, NULL, 'decrease', x.paymentdate,
                'supplier-payment', x.genericsupplierpaymentid::text, 'Supplier payment #' || x.genericsupplierpaymentid, 'later', 'verified',
                p_status => x.status, p_seq => 200, p_detail => 'Paid later against this purchase; reduced what is owed.');
        END LOOP;
        FOR x IN SELECT * FROM genericpurchasereversals v WHERE v.genericpurchaseid = v_id AND lower(v.farmid) = lower(p_farmid) AND v.occurredat < v_cut LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', x.reversalnumber, x.totalamount, x.stockremoved, NULL, 'decrease',
                COALESCE(x.businessdate::timestamp, x.occurredat), 'purchase', v_id::text, x.reversalnumber, 'reversal', 'verified',
                p_actor => x.reversedby, p_seq => 220,
                p_detail => 'Purchase reversed' || COALESCE(' (' || x.reason || ')', '') || '. Payments: ' || COALESCE(x.paymenthandling, 'none')
                         || CASE WHEN COALESCE(x.refunded, 0) > 0 THEN '; refunded ' || x.refunded ELSE '' END
                         || CASE WHEN COALESCE(x.creditcreated, 0) > 0 THEN '; kept as supplier credit ' || x.creditcreated ELSE '' END || '.');
        END LOOP;
        FOR x IN SELECT t.* FROM genericcashtransactions t WHERE lower(t.farmid) = lower(p_farmid) AND t.sourcetype = 'PurchaseReversal'
                   AND t.sourceid = v_id AND t.transactiontype = 'CashIn' AND t.transactiondate < v_cut LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_in', 'Refund', ABS(x.amount), NULL, NULL, 'increase', x.transactiondate,
                NULL, x.genericcashtransactionid::text, 'PurchaseRefund #' || x.genericcashtransactionid, 'reversal', 'verified', 'bank',
                p_seq => 221, p_detail => 'Money the supplier paid back when the purchase was reversed.');
        END LOOP;
        IF r.status = 'Cancelled' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 904,
                p_detail => 'A reversed purchase leaves Profit & Loss; the cash it paid on entry stays on its day and the refund (if any) is its own row.');
        END IF;
        FOR x IN
            SELECT pr.genericprojectid, pr.name, pr.projectnumber, SUM(i.linetotal * a.share) AS amt
            FROM   genericprojectallocations a
            JOIN   genericpurchaseitems i ON i.genericpurchaseitemid = a.sourcelineid
            JOIN   genericprojects pr ON pr.genericprojectid = a.genericprojectid
            WHERE  lower(a.farmid) = lower(p_farmid) AND a.sourcetype = 'PurchaseLine' AND a.sourceid = v_id AND a.status = 'Active'
            GROUP  BY pr.genericprojectid, pr.name, pr.projectnumber
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'attribution', COALESCE(x.projectnumber || ' · ', '') || x.name,
                x.amt, p_relationship => 'attribution', p_sourceid => x.genericprojectid::text, p_seq => 180,
                p_detail => 'Share of this purchase''s lines held for the project.');
        END LOOP;
        IF r.genericexpenseid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'posted_as', 'Expense #' || r.genericexpenseid,
                p_sourcetype => 'expense', p_sourceid => r.genericexpenseid::text, p_relationship => 'posting', p_seq => 191,
                p_detail => 'The purchase''s own expense record (already counted above, not again).');
        END IF;

        IF r.status = 'Approved' THEN
            v_n := LEAST(COALESCE(r.amountpaid, 0), r.totalamount);
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, v_n, p_seq => 300);
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
                GREATEST(r.totalamount - v_n, 0),
                p_direction => CASE WHEN r.totalamount - v_n > 0 THEN 'increase' ELSE 'none' END, p_seq => 301);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.purchasereversalid IS NOT NULL THEN 'Reversed' ELSE r.status END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat, p_actor => r.reversedby,
                p_detail => r.reversalreason, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'supplier-payment' THEN
        SELECT sp.*, s.suppliername INTO r
        FROM   genericsupplierpayments sp LEFT JOIN genericsuppliers s ON s.genericsupplierid = sp.genericsupplierid
        WHERE  sp.genericsupplierpaymentid = v_id AND lower(sp.farmid::text) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.paymentdate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'supplier-payment', COALESCE(NULLIF(btrim(r.referenceno), ''), 'Supplier payment #' || v_id),
            r.amount, NULL, NULL, 'none', r.paymentdate, 'supplier-payment', v_id::text, COALESCE(NULLIF(btrim(r.referenceno), ''), 'Supplier payment #' || v_id),
            'self', 'verified', NULL, NULL,
            COALESCE(r.paymentmethod, 'Payment') || COALESCE(' · ' || r.sourcetype, '') || COALESCE(' · ' || NULLIF(btrim(r.notes), ''), ''),
            r.suppliername, r.status, r.createdby);

        v_b := public.fngenericpurchase_ismirrorpayment(r.linkedpurchaseid, r.linkedexpenseid);
        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.amount, NULL, NULL, 'decrease', r.paymentdate,
                p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31, p_detail => 'Paid when approved.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'This payment is a draft: no money has left yet.');
        ELSIF v_b THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Recorded automatically with purchase #' || COALESCE(r.linkedpurchaseid::text, '?') || '. The cash is counted once, on the purchase.');
        ELSIF public.fngenericsupplier_iscreditkind(r.sourcetype) OR r.sourcetype IN ('PurchaseReversalCredit', 'ExpenseReversalCredit') THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'A supplier credit (' || r.sourcetype || '): it changes what you owe, no money moved.');
        ELSE
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['SupplierPayment:' || v_id]);
        END IF;
        IF r.status <> 'Draft' THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Expense', p_verification => 'no_direct', p_seq => 15,
                p_detail => 'Paying a supplier settles a cost already recorded on the purchase or expense; it is not a new expense.');
        END IF;
        FOR x IN
            SELECT a.documenttype, a.documentid, a.amountapplied, a.status, a.fromcredit FROM supplierpaymentallocation a
            WHERE  a.module = 'generic' AND a.paymentid = v_id AND lower(a.farmid) = lower(p_farmid)
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', x.documenttype || ' #' || x.documentid, x.amountapplied,
                NULL, NULL, 'decrease', r.paymentdate, CASE x.documenttype WHEN 'Purchase' THEN 'purchase' WHEN 'Expense' THEN 'expense' END,
                x.documentid::text, x.documenttype || ' #' || x.documentid, 'allocation', 'verified', p_status => x.status, p_seq => 190,
                p_detail => 'Applied to this ' || lower(x.documenttype) || CASE WHEN x.fromcredit THEN ' from supplier credit' ELSE '' END || '.');
        END LOOP;
        IF NOT FOUND AND r.linkedexpenseid IS NULL AND r.sourcetype = 'ExpenseEntry' THEN
            FOR x IN SELECT e.genericexpenseid FROM genericexpenses e WHERE e.paidonentrypaymentid = v_id AND lower(e.farmid) = lower(p_farmid) LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', 'Expense #' || x.genericexpenseid,
                    p_sourcetype => 'expense', p_sourceid => x.genericexpenseid::text, p_relationship => 'allocation', p_seq => 190,
                    p_detail => 'Paid that expense when it was entered.');
            END LOOP;
        END IF;
        IF r.status = 'Reversed' THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Payment reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220,
                p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. The payment stays on its day; money coming back is its own row.');
            FOR x IN SELECT t.* FROM genericcashtransactions t WHERE lower(t.farmid) = lower(p_farmid) AND t.sourcetype = 'SupplierPayment'
                       AND t.sourceid = v_id AND t.transactiontype = 'CashIn' AND t.transactiondate < v_cut LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'cash_in', 'Money returned', ABS(x.amount), NULL, NULL, 'increase',
                    x.transactiondate, NULL, x.genericcashtransactionid::text, 'SupplierPaymentRefund #' || x.genericcashtransactionid,
                    'reversal', 'verified', 'bank', p_seq => 221);
            END LOOP;
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'stock-adjustment' THEN
        SELECT a.*, p.productname, p.unitofmeasure INTO r
        FROM   genericstockadjustments a LEFT JOIN genericproducts p ON p.genericproductid = a.genericproductid
        WHERE  a.genericstockadjustmentid = v_id AND lower(a.farmid::text) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r.adjustmentdate::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'stock-adjustment', 'Adjustment #' || v_id, NULL, r.quantity,
            COALESCE(r.unitofmeasure, 'units'), 'none', r.adjustmentdate, 'stock-adjustment', v_id::text, 'Adjustment #' || v_id, 'self',
            'verified', NULL, NULL,
            COALESCE(r.adjustmenttype, '') || COALESCE(' · ' || r.reasoncode, '') || COALESCE(' · ' || NULLIF(btrim(r.reason), ''), ''),
            r.productname, CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE r.status END, r.requestedby);

        IF r.status IN ('Draft', 'Submitted') THEN
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', COALESCE(r.productname, 'Product'), NULL, r.quantity,
                COALESCE(r.unitofmeasure, 'units'), CASE WHEN r.adjustmenttype ILIKE '%out%' OR r.adjustmenttype ILIKE '%decrease%' OR r.quantity < 0 THEN 'decrease' ELSE 'increase' END,
                r.adjustmentdate, p_verification => 'projected', p_seq => 50, p_detail => 'Applied to stock when approved.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'This adjustment is ' || r.status || ': stock and costs change only when it is approved.');
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Rejected', p_verification => 'no_direct', p_seq => 900,
                p_detail => 'Rejected: nothing was posted.');
        ELSE
            FOR x IN
                SELECT m.*, p.unitofmeasure FROM genericstockmovements m LEFT JOIN genericproducts p ON p.genericproductid = m.genericproductid
                WHERE  m.genericstockmovementid = r.movementid
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.productname, 'Product'), NULL, x.quantity,
                    COALESCE(x.unitofmeasure, 'units'), CASE WHEN x.quantity < 0 THEN 'decrease' ELSE 'increase' END, x.movementdate,
                    'stock-movement', x.genericstockmovementid::text, 'Movement #' || x.genericstockmovementid, 'stock', 'verified',
                    p_seq => 50, p_detail => 'Stock ledger: ' || x.movementtype);
                IF COALESCE(x.totalcostvalue, 0) <> 0 THEN
                    RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.productname, 'Product'), x.totalcostvalue,
                        NULL, NULL, CASE WHEN x.quantity < 0 THEN 'decrease' ELSE 'increase' END, x.movementdate, 'stock-movement',
                        x.genericstockmovementid::text, NULL, 'stock', 'verified', 'cost', p_seq => 51);
                END IF;
            END LOOP;
            IF NOT FOUND THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement', p_verification => 'expected_missing',
                    p_seq => 903, p_detail => 'An approved adjustment should point at its stock movement; none was found.');
            END IF;
            SELECT array_agg('StockCost:' || e.genericexpenseid), MIN(e.expensedate::date), MAX(e.expensedate::date) INTO v_keys, v_d, v_d2
            FROM   genericexpenses e
            WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourceid = v_id AND e.sourcetype = 'GenericStockLossCost'
              AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d2, v_keys);
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 20,
                    p_detail => 'No loss was charged: the stock was cash-basis (already expensed when bought) or this adjustment added stock.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Correcting a stock count moves no money.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Adjustment reversed', NULL, r.quantity,
                COALESCE(r.unitofmeasure, 'units'), 'none', r.reversedat, 'stock-movement', r.reversalmovementid::text, NULL, 'reversal', 'verified',
                p_actor => r.reversedby, p_seq => 220, p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. Stock (and any loss) put back.');
            SELECT array_agg('StockCost:' || e.genericexpenseid), MIN(e.expensedate::date), MAX(e.expensedate::date) INTO v_keys, v_d, v_d2
            FROM   genericexpenses e
            WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourceid = v_id AND e.sourcetype = 'GenericStockLossCostReversal'
              AND  e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d2, v_keys, 'related', 'reversal');
            END IF;
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE r.status END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.requestedby, p_date => r.createdat, p_actor => r.requestedby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'stock-movement' THEN
        SELECT m.*, p.productname, p.unitofmeasure INTO r
        FROM   genericstockmovements m LEFT JOIN genericproducts p ON p.genericproductid = m.genericproductid
        WHERE  m.genericstockmovementid = v_id AND lower(m.farmid::text) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'stock-movement', 'Movement #' || v_id, NULL, r.quantity,
            COALESCE(r.unitofmeasure, 'units'), 'none', r.movementdate, 'stock-movement', v_id::text, 'Movement #' || v_id, 'self', 'verified',
            NULL, NULL, r.movementtype || COALESCE(' · ' || NULLIF(btrim(r.reason), ''), ''), r.productname, 'Posted', r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.productname, 'Product'), NULL, r.quantity,
            COALESCE(r.unitofmeasure, 'units'), CASE WHEN r.quantity < 0 THEN 'decrease' WHEN r.quantity > 0 THEN 'increase' ELSE 'none' END,
            r.movementdate, p_seq => 50, p_detail => 'Stock ledger: ' || r.movementtype);
        IF COALESCE(r.totalcostvalue, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.productname, 'Product'), r.totalcostvalue, NULL, NULL,
                CASE WHEN r.quantity < 0 THEN 'decrease' ELSE 'increase' END, r.movementdate, p_sensitivity => 'cost', p_seq => 51);
        END IF;
        IF r.movementtype = 'ProjectTransfer' THEN
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'no_stock', 'Company stock', p_verification => 'no_direct', p_seq => 52,
                p_detail => 'Moved between project scopes: the company''s total stock did not change.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
            p_detail => 'A stock movement moves no money itself; any money or profit effect is on the record that caused it.');
        IF r.referencetype IS NOT NULL AND r.referenceid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'source_record', r.referencetype || ' #' || r.referenceid,
                p_sourcetype => CASE r.referencetype WHEN 'Sale' THEN 'sale' WHEN 'Purchase' THEN 'purchase'
                                    WHEN 'Adjustment' THEN 'stock-adjustment' WHEN 'GenericInternalUsage' THEN 'internal-use' END,
                p_sourceid => r.referenceid::text, p_sourceref => r.referencetype || ' #' || r.referenceid, p_relationship => 'posting', p_seq => 190,
                p_detail => 'Written by that record.');
        END IF;
        IF r.reversesmovementid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Movement #' || r.reversesmovementid,
                p_sourcetype => 'stock-movement', p_sourceid => r.reversesmovementid::text, p_relationship => 'reversal', p_seq => 220,
                p_detail => 'This movement reverses that one.');
        END IF;
        FOR x IN SELECT m2.genericstockmovementid, m2.movementdate FROM genericstockmovements m2
                 WHERE (m2.reversesmovementid = v_id OR m2.restoresmovementid = v_id) AND lower(m2.farmid) = lower(p_farmid) AND m2.movementdate < v_cut LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Movement #' || x.genericstockmovementid,
                p_date => x.movementdate, p_sourcetype => 'stock-movement', p_sourceid => x.genericstockmovementid::text,
                p_relationship => 'reversal', p_seq => 221, p_detail => 'Reversed or restored by this later movement.');
        END LOOP;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'internal-use' THEN
        SELECT * INTO r FROM genericinternalusage u WHERE u.genericinternalusageid = v_id AND lower(u.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'internal-use', COALESCE(r.referenceno, 'Internal use #' || v_id), r.totalcostvalue,
            NULL, NULL, 'none', r.usagedate, 'internal-use', v_id::text, r.referenceno, 'self', 'verified', 'cost', NULL,
            COALESCE(r.category, '') || COALESCE(' · ' || r.reason, ''), r.recipientname,
            CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE r.status END, r.createdby);
        FOR x IN
            SELECT p.productname, SUM(i.stockquantity) AS q, MAX(COALESCE(p.unitofmeasure, 'units')) AS u, SUM(i.totalcost) AS v
            FROM   genericinternalusageitems i LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
            WHERE  i.genericinternalusageid = v_id GROUP BY p.productname
        LOOP
            RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'direct' END, 'inventory', 'inventory_qty',
                COALESCE(x.productname, 'Product'), NULL, x.q, x.u, 'decrease', r.usagedate,
                p_verification => CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'verified' END, p_seq => 50);
            RETURN NEXT public.fnti_effect(CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'direct' END, 'inventory', 'inventory_value',
                COALESCE(x.productname, 'Product'), x.v, NULL, NULL, 'decrease', r.usagedate,
                p_verification => CASE WHEN r.status = 'Draft' THEN 'projected' ELSE 'verified' END, p_sensitivity => 'cost', p_seq => 51);
        END LOOP;
        IF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'Draft: stock and costs change when it is posted.');
        ELSE
            SELECT array_agg(CASE WHEN public.fngenericcost_iscostrow(e.sourcetype) THEN 'StockCost:' ELSE 'Expense:' END || e.genericexpenseid),
                   MIN(e.expensedate::date), MAX(e.expensedate::date)
            INTO   v_keys, v_d, v_d2
            FROM   genericexpenses e
            WHERE  lower(e.farmid::text) = lower(p_farmid) AND e.sourceid = v_id
              AND  e.sourcetype IN ('GenericInternalUsage', 'GenericInternalUsageCost') AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE;
            IF v_keys IS NOT NULL THEN
                RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d2, v_keys);
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit', p_verification => 'no_direct', p_seq => 20,
                    p_detail => 'No cost was charged now: the stock used was cash-basis, already expensed when it was bought.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Using your own stock moves no money.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.totalcostvalue, NULL, NULL, 'increase', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => 'Reversed' || COALESCE(': ' || r.reversalreason, '') || '. Stock put back.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.postedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat, p_actor => r.postedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'owner-money' THEN
        SELECT * INTO r FROM genericownercontributiondraws o WHERE o.genericownerentryid = v_id AND lower(o.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'owner-money', COALESCE(NULLIF(btrim(r.referenceno), ''), 'Owner entry #' || v_id),
            r.amount, NULL, NULL, 'none', r.entrydate, 'owner-money', v_id::text, r.referenceno, 'self', 'verified', NULL, NULL,
            r.entrytype || COALESCE(' · ' || r.partnermovement, '') || COALESCE(' · ' || NULLIF(btrim(r.notes), ''), ''), r.ownername, r.status, r.createdby);
        IF r.status = 'Posted' THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, r.entrydate::date, r.entrydate::date,
                ARRAY[CASE WHEN r.entrytype = 'Draw' THEN 'OwnerDraw:' ELSE 'OwnerContribution:' END || v_id]);
        ELSIF r.status IN ('Draft', 'Pending') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', CASE WHEN r.entrytype = 'Draw' THEN 'cash_out' ELSE 'cash_in' END, 'Cash account',
                r.amount, NULL, NULL, CASE WHEN r.entrytype = 'Draw' THEN 'decrease' ELSE 'increase' END, r.entrydate,
                p_verification => 'projected', p_sensitivity => 'bank', p_seq => 30);
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', r.status, p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Only posted owner entries are in Cash Flow; this one is ' || lower(r.status) || '.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue / expense', p_verification => 'no_direct', p_seq => 15,
            p_detail => CASE WHEN r.entrytype = 'Draw' THEN 'An owner taking money out is a drawing, not an operating expense.'
                             ELSE 'Money the owner put in is capital, not sales revenue.' END);
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Reversed', r.amount, NULL, NULL, 'decrease', r.reversedat,
                p_relationship => 'reversal', p_actor => r.reversedby, p_seq => 220, p_detail => r.reversalreason);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'loan' THEN
        SELECT * INTO r FROM "GenericLoans" l WHERE l."GenericLoanId" = v_id AND l."FarmId" = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := COALESCE(r."LoanDate", r."CreatedAt")::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan', COALESCE(r."LoanNumber", 'Loan #' || v_id), r."AmountReceived",
            NULL, NULL, 'none', COALESCE(r."LoanDate", r."CreatedAt"), 'loan', v_id::text, r."LoanNumber", 'self', 'verified', NULL, NULL,
            'Principal ' || r."OriginalPrincipal" || COALESCE(' · ' || r."LenderType", ''), r."LenderName", r."Status", r."CreatedBy");
        IF r."Status" IN ('Active', 'Paid') THEN
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['LoanReceived:' || v_id]);
        ELSIF r."Status" = 'Cancelled' THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Cancelled', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Cancelled loans are left out of Cash Flow in every period, so the money originally received is not shown there any more.');
        ELSE
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_in', 'Cash account', r."AmountReceived", NULL, NULL, 'increase',
                COALESCE(r."LoanDate", r."CreatedAt"), p_verification => 'projected', p_sensitivity => 'bank', p_seq => 30);
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'Borrowed money must be paid back, so it is not revenue.');
        IF COALESCE(r."OriginalPrincipal", 0) > COALESCE(r."AmountReceived", 0) THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'position:LoanLiability', 'Owed above cash received',
                r."OriginalPrincipal" - r."AmountReceived", p_seq => 42,
                p_detail => 'Principal owed is more than the cash received (fees taken up front).');
        END IF;
        FOR x IN SELECT * FROM "GenericLoanPayments" lp WHERE lp."GenericLoanId" = v_id AND lp."FarmId" = p_farmid AND lp."PaymentDate" < v_cut
                 ORDER BY lp."PaymentDate" LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x."PaymentNumber", 'Repayment #' || x."GenericLoanPaymentId"),
                x."TotalPayment", NULL, NULL, 'decrease', x."PaymentDate", 'loan-payment', x."GenericLoanPaymentId"::text,
                COALESCE(x."PaymentNumber", 'Repayment #' || x."GenericLoanPaymentId"), 'later', 'verified',
                p_status => CASE WHEN x."IsReversed" THEN 'Reversed' ELSE 'Posted' END, p_seq => 200,
                p_detail => 'Principal ' || COALESCE(x."PrincipalAmount", 0) || ', interest ' || COALESCE(x."InterestAmount", 0)
                         || ', fees ' || COALESCE(x."FeeAmount", 0) || '.');
        END LOOP;
        SELECT COALESCE(SUM(lp."PrincipalAmount"), 0) INTO v_n FROM "GenericLoanPayments" lp
        WHERE  lp."GenericLoanId" = v_id AND lp."FarmId" = p_farmid AND COALESCE(lp."IsReversed", FALSE) = FALSE AND lp."PaymentDate" < v_cut;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r."LenderName", 'Lender'),
            CASE WHEN r."Status" = 'Cancelled' THEN 0 ELSE GREATEST(COALESCE(r."OriginalPrincipal", 0) - v_n, 0) END, p_seq => 301,
            p_detail => 'Principal still owed.');
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r."Status", p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r."CreatedBy", p_date => r."CreatedAt", p_actor => r."CreatedBy", p_seq => 400);
        IF r."ApprovedAt" IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r."ApprovedBy", p_date => r."ApprovedAt", p_actor => r."ApprovedBy", p_seq => 401);
        END IF;
        RETURN;
    END IF;

    IF p_type = 'loan-payment' THEN
        SELECT lp.*, l."LenderName" AS lendername, l."LoanNumber" AS loannumber INTO r
        FROM   "GenericLoanPayments" lp JOIN "GenericLoans" l ON l."GenericLoanId" = lp."GenericLoanId"
        WHERE  lp."GenericLoanPaymentId" = v_id AND lp."FarmId" = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_d := r."PaymentDate"::date;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'loan-payment', COALESCE(r."PaymentNumber", 'Repayment #' || v_id),
            r."TotalPayment", NULL, NULL, 'none', r."PaymentDate", 'loan-payment', v_id::text, r."PaymentNumber", 'self', 'verified', NULL, NULL,
            'Loan ' || COALESCE(r.loannumber, '#' || r."GenericLoanId"), r.lendername,
            CASE WHEN r."IsReversed" THEN 'Reversed' ELSE 'Posted' END, r."CreatedBy");
        IF COALESCE(r."IsReversed", FALSE) THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed repayments are left out of Cash Flow and Profit & Loss in every period.');
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Repayment reversed', r."TotalPayment", NULL, NULL, 'decrease',
                r."ReversedAt", p_relationship => 'reversal', p_actor => r."ReversedBy", p_detail => r."ReversalReason", p_seq => 220);
        ELSE
            RETURN QUERY SELECT * FROM public.fnti_generic_fa(p_farmid, v_d, v_d, ARRAY['LoanRepayment:' || v_id]);
            IF COALESCE(r."PrincipalAmount", 0) > 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'principal_repaid', 'Principal', r."PrincipalAmount", NULL, NULL, 'decrease',
                    r."PaymentDate", p_seq => 42, p_detail => 'Repaying principal lowers the debt; it is not an expense.');
            END IF;
        END IF;
        RETURN NEXT public.fnti_effect('related', 'financial', 'loan', 'Loan ' || COALESCE(r.loannumber, '#' || r."GenericLoanId"),
            p_sourcetype => 'loan', p_sourceid => r."GenericLoanId"::text, p_sourceref => r.loannumber, p_relationship => 'allocation', p_seq => 190);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r."CreatedBy", p_date => r."CreatedAt", p_actor => r."CreatedBy", p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'cash-transfer' THEN
        SELECT t.*, fa.accountname AS fromname, ta.accountname AS toname INTO r
        FROM   genericcashtransfers t
        LEFT   JOIN genericcashaccounts fa ON fa.genericcashaccountid = t.fromgenericcashaccountid
        LEFT   JOIN genericcashaccounts ta ON ta.genericcashaccountid = t.togenericcashaccountid
        WHERE  t.genericcashtransferid = v_id AND lower(t.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'cash-transfer', COALESCE(r.transfernumber, 'Transfer #' || v_id), r.amount,
            NULL, NULL, 'none', r.transferdate, 'cash-transfer', v_id::text, r.transfernumber, 'self', 'verified', NULL, NULL, r.notes,
            NULL, CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE r.status END, r.createdby);
        IF r.status = 'Approved' OR r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
                'decrease', r.transferdate, p_sensitivity => 'bank', p_seq => 31, p_detail => 'From the transfer record.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
                'increase', r.transferdate, p_sensitivity => 'bank', p_seq => 30, p_detail => 'From the transfer record.');
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Company cash', p_verification => 'no_direct', p_seq => 32,
                p_detail => 'Moving money between your own accounts changes no company total: net cash movement is zero and profit is unchanged.');
        ELSIF r.status IN ('Draft', 'Pending', 'Submitted') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
                'decrease', r.transferdate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31);
            RETURN NEXT public.fnti_effect('projected', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
                'increase', r.transferdate, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 30);
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', r.status, p_verification => 'no_direct', p_seq => 900,
                p_detail => 'This transfer is ' || lower(r.status) || ': no money moved.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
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
        SELECT * INTO r FROM genericpayrollruns pr WHERE pr.genericpayrollrunid = v_id AND lower(pr.farmid) = lower(p_farmid) AND COALESCE(pr.isdeleted, FALSE) = FALSE;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'payroll', 'Payroll #' || v_id, r.totalgrosspay, NULL, NULL, 'none',
            COALESCE(r.paydate::timestamp, r.createdat), 'payroll', v_id::text, 'Payroll #' || v_id, 'self', 'verified', 'payroll', NULL,
            r.periodstart || ' to ' || r.periodend, NULL, r.status, r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_gross', 'Gross pay', r.totalgrosspay, p_sensitivity => 'payroll', p_seq => 60);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_deductions', 'Deductions', r.totaldeductions, p_sensitivity => 'payroll', p_seq => 61);
        RETURN NEXT public.fnti_effect('direct', 'operational', 'payroll_net', 'Net pay', r.totalnetpay, p_sensitivity => 'payroll', p_seq => 62);
        IF r.status IN ('Approved', 'Paid') THEN
            -- Wage expense: a non-cash expense row, not listed by FA.
            v_b := FALSE;
            FOR x IN SELECT e.* FROM genericexpenses e
                     WHERE lower(e.farmid) = lower(p_farmid) AND e.sourcetype = 'GenericPayrollRun' AND e.sourceid = v_id
                       AND e.status = 'Approved' AND COALESCE(e.isdeleted, FALSE) = FALSE LOOP
                v_b := TRUE;
                RETURN NEXT public.fnti_effect('direct', 'financial', 'expense', 'Wages', x.amount, NULL, NULL, 'increase', x.expensedate,
                    'expense', x.genericexpenseid::text, 'Expense #' || x.genericexpenseid, 'posting', 'partial', 'payroll', p_seq => 20,
                    p_detail => 'From the wage expense record: Financial Activity does not list non-cash expense rows.');
            END LOOP;
            IF NOT v_b THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Payroll expense', p_verification => 'expected_missing',
                    p_seq => 901, p_detail => 'An approved payroll run should have written its wage expense; none was found.');
            ELSE
                RETURN NEXT public.fnti_effect('diagnostic', 'financial', 'expense', 'Wages not in Financial Activity', r.totalgrosspay,
                    p_verification => 'partial', p_sensitivity => 'payroll', p_seq => 905,
                    p_detail => 'Generic Financial Activity skips non-cash expense rows, so this wage expense does not appear there.');
            END IF;
            IF r.status = 'Paid' THEN
                RETURN QUERY
                    SELECT f.kind, f.section, f.effect, f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate, f.sourcetype, f.sourceid,
                           f.sourceref, f.relationship, f.verification, COALESCE(f.sensitivity, 'payroll'), f.resource, f.detail, f.party, f.status, f.actor, f.seq
                    FROM   public.fnti_generic_fa(p_farmid, COALESCE(r.paydate, r.paidat::date, r.createdat::date),
                                                  COALESCE(r.paydate, r.paidat::date, r.createdat::date), ARRAY['Payroll:' || v_id]) f;
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'financial', 'position:WagesPayable', 'Wages owed', r.totalnetpay, NULL, NULL, 'increase',
                    r.paydate::timestamp, p_sensitivity => 'payroll', p_seq => 40, p_detail => 'Approved but not yet paid: staff are owed their net pay.');
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.totalnetpay, NULL, NULL, 'decrease',
                    r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 31, p_detail => 'Paid when marked paid.');
            END IF;
        ELSE
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', 'Wages', r.totalgrosspay, NULL, NULL, 'increase',
                r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 20, p_detail => 'Expected on approval.');
            RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash account', r.totalnetpay, NULL, NULL, 'decrease',
                r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 31, p_detail => 'Paid when marked paid.');
        END IF;
        FOR x IN
            SELECT a.genericprojectid, pr.name, pr.projectnumber, a.share FROM genericprojectallocations a
            JOIN genericprojects pr ON pr.genericprojectid = a.genericprojectid
            WHERE lower(a.farmid) = lower(p_farmid) AND a.sourcetype = 'PayrollRun' AND a.sourceid = v_id AND a.status = 'Active'
        LOOP
            RETURN NEXT public.fnti_effect('related', 'administrative', 'attribution', COALESCE(x.projectnumber || ' · ', '') || x.name,
                r.totalgrosspay * x.share, p_relationship => 'attribution', p_sourceid => x.genericprojectid::text,
                p_sensitivity => 'payroll', p_seq => 180);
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

    -- =========================================================================
    IF p_type = 'employee-loan' THEN
        SELECT l.* INTO r
        FROM   genericemployeeloans l
        WHERE  l.genericemployeeloanid = v_id AND lower(l.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'employee-loan', COALESCE(r.loannumber, 'Advance #' || v_id),
            r.principalamount, NULL, NULL, 'none', r.disbursementdate::timestamp, 'employee-loan', v_id::text, r.loannumber, 'self',
            'verified', 'payroll', NULL, COALESCE(r.loantype, 'Advance') || COALESCE(' · ' || r.purpose, ''), NULL, r.status, r.createdby);
        IF r.genericcashtransactionid IS NOT NULL THEN
            RETURN QUERY
                SELECT f.kind, f.section, f.effect, f.label, f.amount, f.quantity, f.unit, f.direction, f.effectivedate, f.sourcetype, f.sourceid,
                       f.sourceref, f.relationship, f.verification, COALESCE(f.sensitivity, 'payroll'), f.resource, f.detail, f.party, f.status, f.actor, f.seq
                FROM   public.fnti_generic_fa(p_farmid, r.disbursementdate::date, r.disbursementdate::date,
                                              ARRAY['EmployeeLoan:' || r.genericcashtransactionid]) f;
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Wages', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'An advance is owed back by the staff member; it is not a wage expense.');
        FOR x IN SELECT * FROM genericemployeeloanrepayments rp WHERE rp.genericemployeeloanid = v_id AND rp.repaymentdate < v_cut ORDER BY rp.repaymentdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', CASE WHEN x.genericpayrollrunid IS NOT NULL THEN 'payroll_deductions' ELSE 'cash_in' END,
                COALESCE(x.repaymentnumber, 'Repayment'), x.amount, NULL, NULL, 'increase', x.repaymentdate::timestamp,
                CASE WHEN x.genericpayrollrunid IS NOT NULL THEN 'payroll' END, x.genericpayrollrunid::text, NULL, 'later', 'verified', 'payroll',
                p_status => x.status, p_seq => 200,
                p_detail => CASE WHEN x.genericpayrollrunid IS NOT NULL THEN 'Deducted from pay (no cash moved).' ELSE 'Repaid in cash.' END);
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', 'Still owed by staff', r.outstandingbalance, p_sensitivity => 'payroll', p_seq => 301);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'subscription' THEN
        SELECT sb.*, c.customername, sv.servicename INTO r
        FROM   genericsubscriptions sb
        LEFT   JOIN genericcustomers c ON c.genericcustomerid = sb.genericcustomerid
        LEFT   JOIN genericservices sv ON sv.genericserviceid = sb.genericserviceid
        WHERE  sb.genericsubscriptionid = v_id AND lower(sb.farmid) = lower(p_farmid);
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'subscription', COALESCE(r.subscriptionnumber, 'Subscription #' || v_id),
            r.billingamount, NULL, NULL, 'none', r.startdate::timestamp, 'subscription', v_id::text, r.subscriptionnumber, 'self', 'verified',
            NULL, NULL, COALESCE(r.servicename, 'Service') || ' · ' || COALESCE(r.billingfrequency, ''), r.customername, r.status, r.createdby);
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Revenue', p_verification => 'no_direct', p_seq => 15,
            p_detail => 'A subscription posts nothing by itself: each invoice it generates is a sale, with its own revenue and payments.');
        FOR x IN SELECT s.genericsaleid, s.saledate, s.totalamount, s.status, s.salereversalid FROM genericsales s
                 WHERE s.genericsubscriptionid = v_id AND lower(s.farmid) = lower(p_farmid) AND COALESCE(s.isdeleted, FALSE) = FALSE AND s.saledate < v_cut
                 ORDER BY s.saledate LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'revenue', 'Invoice · Sale #' || x.genericsaleid, x.totalamount, NULL, NULL,
                'increase', x.saledate, 'sale', x.genericsaleid::text, 'Sale #' || x.genericsaleid, 'later', 'verified',
                p_status => CASE WHEN x.salereversalid IS NOT NULL THEN 'Reversed' ELSE x.status END, p_seq => 200,
                p_detail => CASE WHEN x.status = 'Approved' THEN 'Invoice generated by this subscription.' ELSE 'Invoice not counted as revenue (' || x.status || ').' END);
        END LOOP;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302,
            p_detail => CASE WHEN r.nextbillingdate IS NOT NULL THEN 'Next invoice ' || r.nextbillingdate END);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    RETURN;   -- unknown type: no header, the API answers 404
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_generic_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                           p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH allrows AS (
        SELECT 'sale'::text AS type, s.genericsaleid::text AS id,
               COALESCE(NULLIF(btrim(s.receiptnumber), ''), 'Sale #' || s.genericsaleid)::text AS reference, s.saledate AS bd,
               COALESCE(s.salestype, s.notes)::text AS description, c.customername::text AS party, s.totalamount AS amount,
               CASE WHEN s.salereversalid IS NOT NULL THEN 'Reversed' ELSE s.status END::text AS status
        FROM   genericsales s LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
        WHERE  lower(s.farmid) = lower(p_farmid) AND COALESCE(s.isdeleted, FALSE) = FALSE AND 'sale' = ANY(p_types)
        UNION ALL
        SELECT 'customer-payment', p.genericcustomerpaymentid::text, COALESCE(NULLIF(btrim(p.referenceno), ''), 'Payment #' || p.genericcustomerpaymentid),
               p.paymentdate, COALESCE(p.paymentmethod, '') || COALESCE(' · Sale #' || p.linkedsaleid, ''), c.customername, p.amount, p.status
        FROM   genericcustomerpayments p LEFT JOIN genericcustomers c ON c.genericcustomerid = p.genericcustomerid
        WHERE  lower(p.farmid) = lower(p_farmid) AND 'customer-payment' = ANY(p_types)
        UNION ALL
        SELECT 'subscription', sb.genericsubscriptionid::text, COALESCE(sb.subscriptionnumber, 'Subscription #' || sb.genericsubscriptionid),
               sb.startdate::timestamp, sb.billingfrequency, c.customername, sb.billingamount, sb.status
        FROM   genericsubscriptions sb LEFT JOIN genericcustomers c ON c.genericcustomerid = sb.genericcustomerid
        WHERE  lower(sb.farmid) = lower(p_farmid) AND 'subscription' = ANY(p_types)
        UNION ALL
        SELECT 'expense', e.genericexpenseid::text, 'Expense #' || e.genericexpenseid, e.expensedate, e.description,
               COALESCE(s.suppliername, e.paidto), e.amount, e.status
        FROM   genericexpenses e LEFT JOIN genericsuppliers s ON s.genericsupplierid = e.genericsupplierid
        WHERE  lower(e.farmid) = lower(p_farmid) AND COALESCE(e.isdeleted, FALSE) = FALSE AND 'expense' = ANY(p_types)
        UNION ALL
        SELECT 'supplier-payment', sp.genericsupplierpaymentid::text, COALESCE(NULLIF(btrim(sp.referenceno), ''), 'Supplier payment #' || sp.genericsupplierpaymentid),
               sp.paymentdate, COALESCE(sp.sourcetype, sp.paymentmethod), s.suppliername, sp.amount, sp.status
        FROM   genericsupplierpayments sp LEFT JOIN genericsuppliers s ON s.genericsupplierid = sp.genericsupplierid
        WHERE  lower(sp.farmid) = lower(p_farmid) AND 'supplier-payment' = ANY(p_types)
        UNION ALL
        SELECT 'purchase', pu.genericpurchaseid::text, COALESCE(NULLIF(btrim(pu.invoicenumber), ''), 'Purchase #' || pu.genericpurchaseid),
               pu.purchasedate, pu.notes, s.suppliername, pu.totalamount,
               CASE WHEN pu.purchasereversalid IS NOT NULL THEN 'Reversed' ELSE pu.status END
        FROM   genericpurchases pu LEFT JOIN genericsuppliers s ON s.genericsupplierid = pu.genericsupplierid
        WHERE  lower(pu.farmid) = lower(p_farmid) AND COALESCE(pu.isdeleted, FALSE) = FALSE AND 'purchase' = ANY(p_types)
        UNION ALL
        SELECT 'stock-adjustment', a.genericstockadjustmentid::text, 'Adjustment #' || a.genericstockadjustmentid, a.adjustmentdate,
               COALESCE(a.adjustmenttype, '') || ' ' || a.quantity, p.productname, NULL::numeric,
               CASE WHEN a.reversedat IS NOT NULL THEN 'Reversed' ELSE a.status END
        FROM   genericstockadjustments a LEFT JOIN genericproducts p ON p.genericproductid = a.genericproductid
        WHERE  lower(a.farmid) = lower(p_farmid) AND 'stock-adjustment' = ANY(p_types)
        UNION ALL
        SELECT 'stock-movement', m.genericstockmovementid::text, 'Movement #' || m.genericstockmovementid, m.movementdate,
               m.movementtype || ' ' || m.quantity, p.productname, m.totalcostvalue, 'Posted'
        FROM   genericstockmovements m LEFT JOIN genericproducts p ON p.genericproductid = m.genericproductid
        WHERE  lower(m.farmid) = lower(p_farmid) AND 'stock-movement' = ANY(p_types)
        UNION ALL
        SELECT 'internal-use', u.genericinternalusageid::text, COALESCE(u.referenceno, 'Internal use #' || u.genericinternalusageid), u.usagedate,
               u.reason, u.recipientname, u.totalcostvalue, CASE WHEN u.reversedat IS NOT NULL THEN 'Reversed' ELSE u.status END
        FROM   genericinternalusage u WHERE lower(u.farmid) = lower(p_farmid) AND 'internal-use' = ANY(p_types)
        UNION ALL
        SELECT 'owner-money', o.genericownerentryid::text, COALESCE(NULLIF(btrim(o.referenceno), ''), 'Owner entry #' || o.genericownerentryid),
               o.entrydate, o.entrytype, o.ownername, o.amount, o.status
        FROM   genericownercontributiondraws o WHERE lower(o.farmid) = lower(p_farmid) AND 'owner-money' = ANY(p_types)
        UNION ALL
        SELECT 'loan', l."GenericLoanId"::text, COALESCE(l."LoanNumber", 'Loan #' || l."GenericLoanId"), COALESCE(l."LoanDate", l."CreatedAt"),
               l."Notes", l."LenderName", l."AmountReceived", l."Status"::text
        FROM   "GenericLoans" l WHERE l."FarmId" = p_farmid AND 'loan' = ANY(p_types)
        UNION ALL
        SELECT 'loan-payment', lp."GenericLoanPaymentId"::text, COALESCE(lp."PaymentNumber", 'Repayment #' || lp."GenericLoanPaymentId"), lp."PaymentDate",
               lp."Notes", l."LenderName", lp."TotalPayment", CASE WHEN lp."IsReversed" THEN 'Reversed' ELSE 'Posted' END
        FROM   "GenericLoanPayments" lp JOIN "GenericLoans" l ON l."GenericLoanId" = lp."GenericLoanId"
        WHERE  lp."FarmId" = p_farmid AND 'loan-payment' = ANY(p_types)
        UNION ALL
        SELECT 'cash-transfer', t.genericcashtransferid::text, COALESCE(t.transfernumber, 'Transfer #' || t.genericcashtransferid), t.transferdate,
               t.notes, NULL, t.amount, CASE WHEN t.reversedat IS NOT NULL THEN 'Reversed' ELSE t.status END
        FROM   genericcashtransfers t WHERE lower(t.farmid) = lower(p_farmid) AND 'cash-transfer' = ANY(p_types)
        UNION ALL
        SELECT 'payroll', pr.genericpayrollrunid::text, 'Payroll #' || pr.genericpayrollrunid, COALESCE(pr.paydate::timestamp, pr.createdat),
               pr.periodstart || ' to ' || pr.periodend, NULL, pr.totalgrosspay, pr.status
        FROM   genericpayrollruns pr WHERE lower(pr.farmid) = lower(p_farmid) AND COALESCE(pr.isdeleted, FALSE) = FALSE AND 'payroll' = ANY(p_types)
        UNION ALL
        SELECT 'employee-loan', el.genericemployeeloanid::text, COALESCE(el.loannumber, 'Advance #' || el.genericemployeeloanid),
               el.disbursementdate::timestamp, el.purpose, NULL, el.principalamount, el.status
        FROM   genericemployeeloans el WHERE lower(el.farmid) = lower(p_farmid) AND 'employee-loan' = ANY(p_types)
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

COMMENT ON FUNCTION public.fnti_generic_impact(text, text, text, date) IS
    '659: Transaction Impact adapter for Generic. Read-only; money and profit come from Generic Financial Activity.';

COMMIT;
