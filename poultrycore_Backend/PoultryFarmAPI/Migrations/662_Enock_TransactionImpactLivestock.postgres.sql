-- =============================================================================
-- 662  Transaction Impact Explorer -- LIVESTOCK adapter            (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Implements the 656 contract for Livestock companies:
--   fnti_livestock_types()                         record types with an impact view
--   fnti_livestock_impact(farm, type, id, asof)    SETOF ti_effect
--   fnti_livestock_search(...)                     Explorer page search
--   fnti_livestock_fa(...)                         (helper) money & profit legs
--
-- MONEY SOURCE: Livestock Financial Activity itself.
--   Livestock's Financial Activity (splivestock_financialactivity, 604) is a
--   JSON report, not the shared fn<type>fa_events shape, so 656's
--   fnti_fa_effects cannot read it. fnti_livestock_fa calls
--   splivestock_financialactivity(farm, {from,to}) for the record's own date
--   window and picks ITS rows by key, so every revenue / expense / cash /
--   position figure here is the figure Financial Activity shows. Keys:
--     Sale:N  Purchase:N  Expense:N  CustomerPayment:N  SupplierPayment:N
--     Stock:ProductionRecord-N  Stock:TreatmentDay-N  InternalUse:N
--     Intake:<headmovementid>  PayRun:<runid>  OwnerMoney:N  Loan:N
--     LoanRepayment:N  Transfer:N  StaffLoan:N  StaffLoanRepayment:N
--     Asset:N  AssetCost:N  AssetSale:N  EmployeeCredit:N
--   The only figures NOT from Financial Activity:
--     * an UPFRONT customer/supplier payment viewed on its own: FA folds its
--       cash into Sale:<min saleid> / Purchase:<min purchaseid>, so the
--       payment's own cash leg is read from livestockcashtransactions (the
--       same row FA reads) and labelled as shown inside the sale/purchase.
--     * a reversed record: FA drops reversed rows from every period, so the
--       original value is shown from the record (verification 'partial').
--   Stock and head counts come from livestockstockmovements /
--   livestockheadmovements (by sourcetype/sourceid), operations from the
--   record itself.
--
-- Livestock facts the explanations respect (verified on dev 2026-12-14):
--   * Sales cost = SUM(salelines.costtotal) (FIFO cost of products; animals'
--     cost) -> shown as cost of goods sold, cost-sensitive.
--   * Purchases: only Expense lines are expenses; Item lines are stock;
--     Animals lines become a cost when the animals join a group (Intake,
--     shown on the batch).
--   * Most tables have no status: reversed = reversedat IS NOT NULL.
--     Production records are deleted (isdeleted), not reversed.
--   * Payroll is keyed PayRun:<runid> in FA; the page's id is payrollid.
--   * Cash transfers are in FA as Transfer:N (both legs, net zero); the fee
--     is its own Expense:N.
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
          AND  p.proname IN ('fnti_livestock_types', 'fnti_livestock_impact', 'fnti_livestock_search',
                             'fnti_livestock_fa', 'fnti_livestock_keyref')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_livestock_types()
RETURNS TABLE(type text, label text, resource text, section text)
LANGUAGE sql IMMUTABLE AS $function$
    VALUES
        ('sale',              'Sale',                    'sales',              'Sales'),
        ('pending-sale',      'Sale awaiting approval',  'sales',              'Sales'),
        ('customer-payment',  'Customer payment',        'payments',           'Sales'),
        ('purchase',          'Purchase',                'purchases',          'Inventory'),
        ('supplier-payment',  'Supplier payment',        'supplier-payments',  'Expenses'),
        ('expense',           'Expense',                 'expenses',           'Expenses'),
        ('production-record', 'Daily record',            'production-records', 'Production'),
        ('treatment-day',     'Treatment day',           'treatments',         'Production'),
        ('internal-use',      'Internal use',            'internal-use',       'Inventory'),
        ('batch',             'Animal batch',            'batches',            'Production'),
        ('owner-money',       'Owner money',             'owner-money',        'Money'),
        ('loan',              'Loan received',           'loans',              'Money'),
        ('loan-repayment',    'Loan repayment',          'loans',              'Money'),
        ('cash-transfer',     'Cash transfer',           'cash-transfers',     'Money'),
        ('payroll',           'Payroll run',             'payroll',            'Staff'),
        ('staff-loan',        'Staff advance',           'employee-loans',     'Staff'),
        ('asset',             'Asset',                   'assets',             'Money')
$function$;

-- -----------------------------------------------------------------------------
-- Financial Activity key -> the impact record it belongs to (type, id).
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_livestock_keyref(p_farmid text, p_key text, OUT rtype text, OUT rid text)
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_t text := split_part(p_key, ':', 1);
    v_s text := split_part(p_key, ':', 2);
    v_n int;
BEGIN
    IF v_t = 'Stock' THEN
        IF v_s LIKE 'ProductionRecord-%' THEN rtype := 'production-record'; rid := substr(v_s, 18); END IF;
        IF v_s LIKE 'TreatmentDay-%' THEN rtype := 'treatment-day'; rid := substr(v_s, 14); END IF;
        RETURN;
    END IF;
    BEGIN v_n := v_s::int; EXCEPTION WHEN others THEN RETURN; END;
    rid := v_n::text;
    rtype := CASE v_t
        WHEN 'Sale' THEN 'sale' WHEN 'Purchase' THEN 'purchase' WHEN 'Expense' THEN 'expense'
        WHEN 'CustomerPayment' THEN 'customer-payment' WHEN 'SupplierPayment' THEN 'supplier-payment'
        WHEN 'InternalUse' THEN 'internal-use' WHEN 'OwnerMoney' THEN 'owner-money' WHEN 'Loan' THEN 'loan'
        WHEN 'LoanRepayment' THEN 'loan-repayment' WHEN 'Transfer' THEN 'cash-transfer'
        WHEN 'StaffLoan' THEN 'staff-loan' WHEN 'Asset' THEN 'asset' WHEN 'AssetSale' THEN 'asset'
        WHEN 'Depreciation' THEN 'asset' END;
    IF v_t = 'AssetCost' THEN
        rtype := 'asset';
        SELECT c.assetid::text INTO rid FROM livestockassetcosts c WHERE c.costid = v_n AND c.farmid = p_farmid;
    ELSIF v_t = 'PayRun' THEN
        rtype := 'payroll';
        SELECT pr.payrollid::text INTO rid FROM livestockpayrolls pr WHERE pr.runid = v_n AND pr.farmid = p_farmid;
    ELSIF v_t = 'Intake' THEN
        rtype := 'batch';
        SELECT m.batchid::text INTO rid FROM livestockheadmovements m WHERE m.movementid = v_n AND m.farmid = p_farmid;
    ELSIF v_t = 'StaffLoanRepayment' THEN
        rtype := 'staff-loan';
        SELECT r.loanid::text INTO rid FROM livestockstaffloanrepayments r WHERE r.repaymentid = v_n AND r.farmid = p_farmid;
    END IF;
    IF rid IS NULL THEN rtype := NULL; END IF;
END;
$function$;

-- -----------------------------------------------------------------------------
-- The financial legs of Livestock Financial Activity rows, picked by key.
-- Emits revenue / expense (or cogs on a sale) / cash_in / cash_out (or
-- transfer legs) and every position change, with Financial Activity's amounts.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_livestock_fa(p_farmid text, p_from date, p_to date, p_keys text[],
                                         p_kind text DEFAULT 'direct', p_relationship text DEFAULT 'posting')
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    e      jsonb;
    p      jsonb;
    v_key  text;
    v_t    text;
    v_ref  record;
    v_acct text;
    v_dt   timestamp;
    v_rev  numeric; v_exp numeric; v_in numeric; v_out numeric; v_chg numeric;
    v_pos  text;
    v_sfx  text;
BEGIN
    IF p_keys IS NULL OR cardinality(p_keys) = 0 OR p_from IS NULL THEN RETURN; END IF;

    FOR e IN
        SELECT x FROM jsonb_array_elements(
            public.splivestock_financialactivity(p_farmid, jsonb_build_object('from', p_from, 'to', COALESCE(p_to, p_from)))->'rows') x
        WHERE x->>'key' = ANY(p_keys)
    LOOP
        v_key := e->>'key';
        v_t   := split_part(v_key, ':', 1);
        v_dt  := (e->>'date')::date::timestamp;
        v_ref := public.fnti_livestock_keyref(p_farmid, v_key);
        v_rev := COALESCE((e->>'revenue')::numeric, 0);
        v_exp := COALESCE((e->>'expense')::numeric, 0);
        v_in  := COALESCE((e->>'moneyIn')::numeric, 0);
        v_out := COALESCE((e->>'moneyOut')::numeric, 0);
        -- Several rows of one record (a batch joining five groups): name the group.
        v_sfx := CASE WHEN v_t = 'Intake' THEN (SELECT ' · ' || g.name FROM livestockheadmovements m
                          JOIN livestockgroups g ON g.groupid = m.groupid
                          WHERE m.farmid = p_farmid AND m.movementid = NULLIF(split_part(v_key, ':', 2), '')::int) END;

        IF v_rev <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial', 'revenue', COALESCE(e->>'category', 'Revenue'),
                v_rev, NULL, NULL, CASE WHEN v_rev > 0 THEN 'increase' ELSE 'decrease' END,
                v_dt, v_ref.rtype, v_ref.rid, e->>'description', p_relationship, 'verified',
                NULL, NULL, 'Financial Activity: ' || COALESCE(e->>'category', v_t), NULL, NULL, NULL, 10);
        END IF;

        IF v_exp <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial',
                CASE WHEN v_t = 'Sale' THEN 'cogs' ELSE 'expense' END,
                CASE WHEN v_t = 'Sale' THEN 'Cost of what was sold' ELSE COALESCE(e->>'category', 'Expense') || COALESCE(v_sfx, '') END,
                v_exp, NULL, NULL, CASE WHEN v_exp > 0 THEN 'increase' ELSE 'decrease' END,
                v_dt, v_ref.rtype, v_ref.rid, e->>'description', p_relationship, 'verified',
                CASE WHEN v_t IN ('Sale', 'Stock', 'InternalUse', 'Intake') THEN 'cost'
                     WHEN v_t IN ('PayRun', 'EmployeeCredit') THEN 'payroll' END,
                NULL, 'Financial Activity: ' || COALESCE(e->>'category', v_t)
                      || CASE WHEN v_t = 'Sale' THEN ' (stock at its FIFO cost, animals at their cost)' ELSE '' END,
                NULL, NULL, NULL, 20);
        END IF;

        IF v_in <> 0 OR v_out <> 0 THEN
            -- The account(s): the cash rows Financial Activity read for this key.
            SELECT string_agg(DISTINCT a.name, ', ')
            INTO   v_acct
            FROM   livestockcashtransactions t
            JOIN   livestockcashaccounts a ON a.accountid = t.accountid
            LEFT   JOIN livestockcustomerpayments cp ON t.sourcetype = 'CustomerPayment' AND cp.paymentid = t.sourceid
            LEFT   JOIN livestocksupplierpayments sp ON t.sourcetype = 'SupplierPayment' AND sp.paymentid = t.sourceid
            WHERE  t.farmid = p_farmid AND t.reversedat IS NULL AND t.txdate BETWEEN p_from AND COALESCE(p_to, p_from)
              AND  CASE WHEN cp.isupfront THEN 'Sale:' || (SELECT min(al.saleid) FROM livestockcustomerallocations al WHERE al.paymentid = cp.paymentid)
                        WHEN sp.isupfront THEN 'Purchase:' || (SELECT min(al.purchaseid) FROM livestocksupplierallocations al WHERE al.paymentid = sp.paymentid)
                        ELSE COALESCE(t.sourcetype, 'Cash') || ':' || COALESCE(t.sourceid, t.txid) END = v_key;
        END IF;

        IF v_in <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial',
                CASE WHEN v_t = 'Transfer' THEN 'transfer_in' ELSE 'cash_in' END,
                COALESCE(v_acct, 'Cash'), v_in, NULL, NULL, 'increase',
                v_dt, v_ref.rtype, v_ref.rid, e->>'description', p_relationship, 'verified',
                'bank', NULL, 'Financial Activity money in: ' || COALESCE(e->>'category', v_t)
                      || CASE WHEN v_t IN ('Sale', 'Purchase') THEN ' (includes money paid with it)' ELSE '' END,
                NULL, NULL, NULL, 30);
        END IF;
        IF v_out <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial',
                CASE WHEN v_t = 'Transfer' THEN 'transfer_out' ELSE 'cash_out' END,
                COALESCE(v_acct, 'Cash'), v_out, NULL, NULL, 'decrease',
                v_dt, v_ref.rtype, v_ref.rid, e->>'description', p_relationship, 'verified',
                'bank', NULL, 'Financial Activity money out: ' || COALESCE(e->>'category', v_t)
                      || CASE WHEN v_t IN ('Sale', 'Purchase') THEN ' (includes money paid with it)' ELSE '' END,
                NULL, NULL, NULL, 31);
        END IF;

        FOR p IN SELECT y FROM jsonb_array_elements(COALESCE(e->'positionChanges', '[]'::jsonb)) y
        LOOP
            v_pos := CASE p->>'position'
                WHEN 'Customer balances' THEN 'CustomerReceivable' WHEN 'Supplier balances' THEN 'SupplierPayable'
                WHEN 'Loans owed' THEN 'LoanLiability'          WHEN 'Owner funding' THEN 'OwnerCapital'
                WHEN 'Staff advances' THEN 'EmployeeAdvance'    WHEN 'Employee credit' THEN 'EmployeeCreditLiability'
                WHEN 'Customer credit' THEN 'CustomerCredit'    WHEN 'Supplier credit' THEN 'SupplierCredit'
                WHEN 'Stock' THEN 'Stock' WHEN 'Animals' THEN 'Animals' WHEN 'Assets' THEN 'Asset'
                ELSE replace(p->>'position', ' ', '') END;
            v_chg := COALESCE((p->>'increase')::numeric, 0) - COALESCE((p->>'decrease')::numeric, 0);
            CONTINUE WHEN v_chg = 0;
            RETURN NEXT public.fnti_effect(p_kind, 'financial', 'position:' || v_pos, (p->>'position') || COALESCE(v_sfx, ''),
                v_chg, NULL, NULL, CASE WHEN v_chg > 0 THEN 'increase' ELSE 'decrease' END,
                v_dt, v_ref.rtype, v_ref.rid, e->>'description', p_relationship, 'verified',
                CASE WHEN v_pos IN ('Stock', 'Animals') THEN 'cost' END, NULL, p->>'explanation',
                NULL, NULL, NULL, CASE WHEN v_chg > 0 THEN 40 ELSE 41 END);
        END LOOP;
    END LOOP;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_livestock_impact(p_farmid text, p_type text, p_id text, p_asof date DEFAULT NULL)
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
    v_ref   text;
    v_party text;
    v_acct  text;
BEGIN
    BEGIN
        v_id := p_id::int;
    EXCEPTION WHEN others THEN
        RETURN;   -- not a Livestock id: the API answers 404
    END;

    -- =========================================================================
    IF p_type = 'sale' THEN
        SELECT s.*, c.name AS customername INTO r
        FROM   livestocksales s LEFT JOIN customer c ON c.customerid = s.customerid
        WHERE  s.saleid = v_id AND s.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.reference, 'Sale #' || v_id);
        v_d := r.saledate;
        -- Money paid WITH the sale is folded into the sale's row in FA.
        SELECT GREATEST(v_d, MAX(cp.paymentdate)) INTO v_d2
        FROM   livestockcustomerallocations al JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid
        WHERE  al.saleid = v_id AND cp.isupfront AND cp.farmid = p_farmid;
        v_d2 := COALESCE(v_d2, v_d);

        RETURN NEXT public.fnti_effect('header', 'administrative', 'sale', v_ref, r.total, NULL, NULL, 'none',
            r.saledate::timestamp, 'sale', v_id::text, v_ref, 'self', 'verified', NULL, NULL, r.notes,
            COALESCE(r.customername, 'Walk-in'), CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, r.createdby);

        IF r.reversedat IS NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, v_d, v_d2, ARRAY['Sale:' || v_id]);
            IF COALESCE((SELECT SUM(l.costtotal) FROM livestocksalelines l WHERE l.saleid = v_id), 0) = 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cogs', 'Cost of goods sold', p_verification => 'no_direct', p_seq => 25,
                    p_detail => 'No cost is charged to this sale: animals became a cost when they joined their group, and no product stock with a cost was sold.');
            END IF;
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'revenue', 'Original sale value',
                (SELECT SUM(l.linetotal) FROM livestocksalelines l WHERE l.saleid = v_id), NULL, NULL,
                'increase', r.saledate::timestamp, 'sale', v_id::text, v_ref, 'self', 'partial', p_seq => 10,
                p_detail => 'From the sale lines. The sale was reversed, so Financial Activity and Profit & Loss no longer count it.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed',
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed sales are left out of every Financial Activity period; the original value is shown from the record.');
        END IF;

        -- Sale lines (operational detail) and what left stock / the herd.
        FOR x IN
            SELECT l.*, COALESCE(i.name, g.name, a.tagnumber, l.linetype) AS what, i.unit
            FROM   livestocksalelines l
            LEFT   JOIN livestockitems i ON i.itemid = l.itemid
            LEFT   JOIN livestockgroups g ON g.groupid = l.groupid
            LEFT   JOIN livestockanimals a ON a.animalid = l.animalid
            WHERE  l.saleid = v_id ORDER BY l.lineid
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational', 'line', x.linetype || ': ' || x.what, x.linetotal, x.quantity,
                COALESCE(x.unit, CASE WHEN x.linetype = 'Product' THEN 'units' ELSE 'head' END), 'none', r.saledate::timestamp,
                'sale', v_id::text, v_ref, 'line', 'verified', p_seq => 5,
                p_detail => 'At ' || x.unitprice || ' each' || CASE WHEN x.weightkg IS NOT NULL THEN ' · ' || x.weightkg || ' kg' ELSE '' END);
        END LOOP;
        FOR x IN
            SELECT i.name, i.unit, SUM(m.quantity) AS q, SUM(m.totalcost) AS c
            FROM   livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid
            WHERE  m.farmid = p_farmid AND m.sourcetype = 'Sale' AND m.sourceid = v_id AND m.reversedat IS NULL
            GROUP  BY i.name, i.unit
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.unit,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.saledate::timestamp, 'sale', v_id::text, v_ref,
                'stock', 'verified', p_seq => 50, p_detail => 'Stock ledger: sold');
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', x.name, x.c, NULL, NULL,
                CASE WHEN x.c < 0 THEN 'decrease' ELSE 'increase' END, r.saledate::timestamp, 'sale', v_id::text, v_ref,
                'stock', 'verified', 'cost', p_seq => 51, p_detail => 'At FIFO cost from the stock ledger');
        END LOOP;
        IF NOT FOUND AND r.reversedat IS NULL
           AND EXISTS (SELECT 1 FROM livestocksalelines l WHERE l.saleid = v_id AND l.linetype = 'Product') THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement',
                p_verification => 'expected_missing', p_seq => 901,
                p_detail => 'This sale has product lines but no stock movement in the ledger.');
        END IF;
        FOR x IN
            SELECT g.name, SUM(m.quantity) AS q
            FROM   livestockheadmovements m LEFT JOIN livestockgroups g ON g.groupid = m.groupid
            WHERE  m.farmid = p_farmid AND m.sourcetype = 'Sale' AND m.sourceid = v_id AND m.reversedat IS NULL
            GROUP  BY g.name
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational', 'animal_qty', COALESCE(x.name, 'Group'), NULL, x.q, 'head',
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.saledate::timestamp, 'sale', v_id::text, v_ref,
                'stock', 'verified', p_seq => 52, p_detail => 'Head count: sold out of the group');
        END LOOP;

        -- Payments: upfront ones are already in the sale's cash above; later
        -- ones are their own records.
        FOR x IN
            SELECT cp.*, al.amount AS allocated, al.fromcredit
            FROM   livestockcustomerallocations al JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid
            WHERE  al.saleid = v_id AND cp.farmid = p_farmid AND cp.paymentdate < v_cut
            ORDER  BY cp.paymentdate, cp.paymentid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial',
                CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'payment_allocation' END,
                COALESCE(x.paymentnumber, 'Payment #' || x.paymentid), x.allocated, NULL, NULL, 'decrease',
                x.paymentdate::timestamp, 'customer-payment', x.paymentid::text, COALESCE(x.paymentnumber, 'Payment #' || x.paymentid),
                CASE WHEN x.isupfront THEN 'payment' ELSE 'later' END, 'verified', p_resource => 'payments', p_seq => 200,
                p_detail => CASE WHEN x.isupfront THEN 'Paid with the sale; its cash is shown above.'
                                 WHEN x.fromcredit THEN 'Paid from the customer''s credit.'
                                 ELSE 'Paid on its own date; reduced what the customer owed on this sale.' END,
                p_actor => x.createdby);
            IF x.reversedat IS NOT NULL AND x.reversedat < v_cut THEN
                RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', COALESCE(x.paymentnumber, 'Payment #' || x.paymentid),
                    x.allocated, NULL, NULL, 'increase', x.reversedat, 'customer-payment', x.paymentid::text,
                    COALESCE(x.paymentnumber, 'Payment #' || x.paymentid), 'reversal', 'verified', p_resource => 'payments',
                    p_detail => 'Payment reversed' || COALESCE(': ' || x.reversereason, '') || '. The customer owes it again.',
                    p_actor => x.reversedby, p_seq => 210);
            END IF;
        END LOOP;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Sale reversed', r.total, NULL, NULL, 'decrease',
                r.reversedat, 'sale', v_id::text, v_ref, 'reversal', 'verified',
                p_detail => COALESCE(r.reversereason, 'Reversed') || '. Revenue, cost, stock and head counts are put back.',
                p_actor => r.reversedby, p_seq => 220);
        END IF;

        SELECT COALESCE(SUM(al.amount), 0) INTO v_n
        FROM   livestockcustomerallocations al JOIN livestockcustomerpayments cp ON cp.paymentid = al.paymentid
        WHERE  al.saleid = v_id AND cp.paymentdate < v_cut AND (cp.reversedat IS NULL OR cp.reversedat >= v_cut);
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, LEAST(v_n, r.total), p_seq => 300,
            p_detail => 'Payments and credit applied to this sale.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.customername, 'Customer'),
            CASE WHEN r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN 0 ELSE GREATEST(r.total - v_n, 0) END,
            p_direction => CASE WHEN r.reversedat IS NULL AND r.total - v_n > 0 THEN 'increase' ELSE 'none' END, p_seq => 301);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN 'Reversed' ELSE 'Posted' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'pending-sale' THEN
        SELECT * INTO r FROM poultrypendingsales ps WHERE ps.pendingsaleid = v_id AND ps.farmid = p_farmid AND ps.kind = 'livestock';
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'pending-sale', 'Pending sale #' || v_id, r.totalamount,
            NULL, NULL, 'none', r.saledate::timestamp, 'pending-sale', v_id::text, 'Pending sale #' || v_id, 'self', 'verified',
            NULL, NULL, r.summary, r.customername, r.status, r.submittedby);
        IF r.status IN ('Waiting', 'Approving') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'revenue', 'Sales', r.totalamount, NULL, NULL,
                'increase', r.saledate::timestamp, p_verification => 'projected', p_seq => 10,
                p_detail => 'Expected on approval, with the cost of what is sold.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted',
                p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted: no revenue, stock, head count or cash moves until this sale is approved.');
        ELSIF r.status = 'Rejected' THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'rejected', r.decidedby, p_date => r.decidedat,
                p_actor => r.decidedby, p_detail => 'Rejected' || COALESCE(': ' || r.rejectionreason, '') || '. Nothing was posted.', p_seq => 401);
        ELSIF r.postedsaleid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'posted_as', COALESCE(r.postedsalelabel, 'Sale #' || r.postedsaleid),
                p_date => r.decidedat, p_sourcetype => 'sale', p_sourceid => r.postedsaleid::text,
                p_sourceref => COALESCE(r.postedsalelabel, 'Sale #' || r.postedsaleid), p_relationship => 'later', p_seq => 200,
                p_detail => 'Approved and posted as this sale. Its actual effects are on the sale.');
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.submittedby, p_date => r.submittedat, p_actor => r.submittedby, p_seq => 400);
        IF r.decidedat IS NOT NULL AND r.status <> 'Rejected' THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.decidedby, p_date => r.decidedat, p_actor => r.decidedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type IN ('customer-payment', 'supplier-payment') THEN
        IF p_type = 'customer-payment' THEN
            SELECT cp.paymentid AS pid, cp.paymentdate, cp.amount, cp.accountid, cp.reference, cp.notes, cp.isupfront,
                   cp.createdat, cp.createdby, cp.reversedat, cp.reversedby, cp.reversereason, cp.paymentnumber, cp.method,
                   COALESCE(cp.kind, 'Payment') AS kind, c.name AS partyname
            INTO   r
            FROM   livestockcustomerpayments cp LEFT JOIN customer c ON c.customerid = cp.customerid
            WHERE  cp.paymentid = v_id AND cp.farmid = p_farmid;
        ELSE
            SELECT sp.paymentid AS pid, sp.paymentdate, sp.amount, sp.accountid, sp.reference, sp.notes, sp.isupfront,
                   sp.createdat, sp.createdby, sp.reversedat, sp.reversedby, sp.reversereason, sp.paymentnumber, sp.method,
                   COALESCE(sp.kind, 'Payment') AS kind, s.name AS partyname
            INTO   r
            FROM   livestocksupplierpayments sp LEFT JOIN supplier s ON s.supplierid = sp.supplierid
            WHERE  sp.paymentid = v_id AND sp.farmid = p_farmid;
        END IF;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.paymentnumber, r.reference, 'Payment #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', p_type, v_ref, r.amount, NULL, NULL, 'none',
            r.paymentdate::timestamp, p_type, v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            r.kind || COALESCE(' · ' || r.method, '') || CASE WHEN r.isupfront THEN ' · paid with the ' ||
                CASE WHEN p_type = 'customer-payment' THEN 'sale' ELSE 'purchase' END ELSE '' END || COALESCE(' · ' || r.notes, ''),
            r.partyname, CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, r.createdby);

        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('direct', 'financial',
                CASE WHEN p_type = 'customer-payment' THEN 'cash_in' ELSE 'cash_out' END,
                COALESCE((SELECT a.name FROM livestockcashaccounts a WHERE a.accountid = r.accountid), 'Cash'), r.amount, NULL, NULL,
                CASE WHEN p_type = 'customer-payment' THEN 'increase' ELSE 'decrease' END, r.paymentdate::timestamp,
                p_type, v_id::text, v_ref, 'self', 'partial', 'bank', p_seq => 30,
                p_detail => 'Original amount from the payment record. Reversed, so Financial Activity no longer shows it.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed',
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed payments are left out of Financial Activity; the original amount is shown from the record.');
        ELSIF r.isupfront THEN
            -- FA folds this cash into the sale/purchase row; read the same cash row.
            FOR x IN
                SELECT t.amount, t.txdate, a.name
                FROM   livestockcashtransactions t LEFT JOIN livestockcashaccounts a ON a.accountid = t.accountid
                WHERE  t.farmid = p_farmid AND t.reversedat IS NULL AND t.sourceid = v_id
                  AND  t.sourcetype = CASE WHEN p_type = 'customer-payment' THEN 'CustomerPayment' ELSE 'SupplierPayment' END
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'financial', CASE WHEN x.amount > 0 THEN 'cash_in' ELSE 'cash_out' END,
                    COALESCE(x.name, 'Cash'), x.amount, NULL, NULL, CASE WHEN x.amount > 0 THEN 'increase' ELSE 'decrease' END,
                    x.txdate::timestamp, p_type, v_id::text, v_ref, 'self', 'verified', 'bank', p_seq => 30,
                    p_detail => 'Cash book row of this payment. Financial Activity shows it inside the '
                             || CASE WHEN p_type = 'customer-payment' THEN 'sale' ELSE 'purchase' END || ' it was paid with.');
            END LOOP;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 20,
                p_detail => 'Paying at the time of the ' || CASE WHEN p_type = 'customer-payment' THEN 'sale' ELSE 'purchase' END
                         || ' only settles it; the profit effect is on the ' || CASE WHEN p_type = 'customer-payment' THEN 'sale.' ELSE 'purchase.' END);
        ELSE
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.paymentdate, r.paymentdate,
                ARRAY[CASE WHEN p_type = 'customer-payment' THEN 'CustomerPayment:' ELSE 'SupplierPayment:' END || v_id]);
            IF r.kind IN ('OpeningCredit', 'CreditNote', 'SupplierCreditNote')
               OR NOT EXISTS (SELECT 1 FROM livestockcashtransactions t WHERE t.farmid = p_farmid AND t.sourceid = v_id
                              AND t.sourcetype = CASE WHEN p_type = 'customer-payment' THEN 'CustomerPayment' ELSE 'SupplierPayment' END) THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'A ' || r.kind || ' records credit or a balance without money changing hands.');
            END IF;
        END IF;

        -- What it paid.
        IF p_type = 'customer-payment' THEN
            FOR x IN
                SELECT al.amount, al.fromcredit, al.debtid, s.saleid, s.reference, s.saledate
                FROM   livestockcustomerallocations al LEFT JOIN livestocksales s ON s.saleid = al.saleid
                WHERE  al.paymentid = v_id
            LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                    COALESCE(x.reference, CASE WHEN x.saleid IS NOT NULL THEN 'Sale #' || x.saleid ELSE 'Older debt' END), x.amount, NULL, NULL,
                    'decrease', x.saledate::timestamp, CASE WHEN x.saleid IS NOT NULL THEN 'sale' END, x.saleid::text,
                    COALESCE(x.reference, 'Sale #' || x.saleid), 'allocation', 'verified', p_resource => 'sales', p_seq => 100,
                    p_detail => CASE WHEN x.fromcredit THEN 'Paid from credit the customer already had.' ELSE 'Applied to this sale.' END);
            END LOOP;
        ELSE
            FOR x IN
                SELECT al.amount, al.fromcredit, al.debtid, p.purchaseid, p.reference, p.purchasedate
                FROM   livestocksupplierallocations al LEFT JOIN livestockpurchases p ON p.purchaseid = al.purchaseid
                WHERE  al.paymentid = v_id
            LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation',
                    COALESCE(x.reference, CASE WHEN x.purchaseid IS NOT NULL THEN 'Purchase #' || x.purchaseid ELSE 'Older debt' END), x.amount, NULL, NULL,
                    'decrease', x.purchasedate::timestamp, CASE WHEN x.purchaseid IS NOT NULL THEN 'purchase' END, x.purchaseid::text,
                    COALESCE(x.reference, 'Purchase #' || x.purchaseid), 'allocation', 'verified', p_resource => 'purchases', p_seq => 100,
                    p_detail => CASE WHEN x.fromcredit THEN 'Paid from credit the farm already had with the supplier.' ELSE 'Applied to this purchase.' END);
            END LOOP;
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Payment reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, p_type, v_id::text, v_ref, 'reversal', 'verified', p_detail => r.reversereason, p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN 'Reversed' ELSE 'Posted' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'purchase' THEN
        SELECT pu.*, s.name AS suppliername INTO r
        FROM   livestockpurchases pu LEFT JOIN supplier s ON s.supplierid = pu.supplierid
        WHERE  pu.purchaseid = v_id AND pu.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.reference, 'Purchase #' || v_id);
        v_d := r.purchasedate;
        SELECT GREATEST(v_d, MAX(sp.paymentdate)) INTO v_d2
        FROM   livestocksupplierallocations al JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid
        WHERE  al.purchaseid = v_id AND sp.isupfront AND sp.farmid = p_farmid;
        v_d2 := COALESCE(v_d2, v_d);

        RETURN NEXT public.fnti_effect('header', 'administrative', 'purchase', v_ref, r.total, NULL, NULL, 'none',
            r.purchasedate::timestamp, 'purchase', v_id::text, v_ref, 'self', 'verified', NULL, NULL, r.notes,
            r.suppliername, CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, r.createdby);

        IF r.reversedat IS NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, v_d, v_d2, ARRAY['Purchase:' || v_id]);
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed',
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed purchases are left out of every Financial Activity period; lines are shown from the record.');
        END IF;
        IF NOT EXISTS (SELECT 1 FROM livestockpurchaselines l WHERE l.purchaseid = v_id AND l.linetype = 'Expense') THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'Stock and animals bought are not an expense when bought: stock is a cost when it is used or sold, animals when they join a group.');
        END IF;

        FOR x IN
            SELECT l.*, COALESCE(i.name, l.expensecategory, l.description, l.linetype) AS what, i.unit, b.batchcode
            FROM   livestockpurchaselines l
            LEFT   JOIN livestockitems i ON i.itemid = l.itemid
            LEFT   JOIN livestockbatches b ON b.batchid = l.batchid
            WHERE  l.purchaseid = v_id ORDER BY l.lineid
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational', 'line', x.linetype || ': ' || COALESCE(x.batchcode, x.what), x.linetotal,
                x.quantity, COALESCE(x.unit, CASE WHEN x.linetype = 'Animals' THEN 'head' END), 'none', r.purchasedate::timestamp,
                'purchase', v_id::text, v_ref, 'line', 'verified', p_seq => 5,
                p_detail => CASE x.linetype WHEN 'Item' THEN 'Goes into stock'
                                            WHEN 'Animals' THEN 'A cost when the animals join a group (see the batch)'
                                            ELSE 'An expense now' END);
        END LOOP;
        FOR x IN
            SELECT i.name, i.unit, SUM(m.quantity) AS q, SUM(m.totalcost) AS c
            FROM   livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid
            WHERE  m.farmid = p_farmid AND m.sourcetype = 'Purchase' AND m.sourceid = v_id AND m.reversedat IS NULL
            GROUP  BY i.name, i.unit
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', x.name, NULL, x.q, x.unit,
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.purchasedate::timestamp, 'purchase', v_id::text, v_ref,
                'stock', 'verified', p_seq => 50, p_detail => 'Stock ledger: bought');
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', x.name, x.c, NULL, NULL,
                CASE WHEN x.c < 0 THEN 'decrease' ELSE 'increase' END, r.purchasedate::timestamp, 'purchase', v_id::text, v_ref,
                'stock', 'verified', 'cost', p_seq => 51, p_detail => 'Stock ledger value at purchase cost');
        END LOOP;
        IF NOT FOUND AND r.reversedat IS NULL
           AND EXISTS (SELECT 1 FROM livestockpurchaselines l WHERE l.purchaseid = v_id AND l.linetype = 'Item') THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement',
                p_verification => 'expected_missing', p_seq => 901,
                p_detail => 'This purchase has stock lines but no stock movement in the ledger.');
        END IF;
        FOR x IN
            SELECT b.batchid, b.batchcode, b.quantity, b.totalcost, b.intakedate
            FROM   livestockbatches b WHERE b.purchaseid = v_id AND b.farmid = p_farmid AND NOT COALESCE(b.isdeleted, FALSE)
        LOOP
            RETURN NEXT public.fnti_effect('related', 'operational', 'animal_qty', COALESCE(x.batchcode, 'Batch #' || x.batchid), x.totalcost,
                x.quantity, 'head', 'increase', x.intakedate::timestamp, 'batch', x.batchid::text, x.batchcode, 'stock', 'verified',
                'cost', 'batches', 'The animals bought; their cost is an expense as they join a group.', p_seq => 150);
        END LOOP;

        FOR x IN
            SELECT sp.*, al.amount AS allocated, al.fromcredit
            FROM   livestocksupplierallocations al JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid
            WHERE  al.purchaseid = v_id AND sp.farmid = p_farmid AND sp.paymentdate < v_cut
            ORDER  BY sp.paymentdate, sp.paymentid
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial',
                CASE WHEN x.fromcredit THEN 'credit_applied' ELSE 'payment_allocation' END,
                COALESCE(x.paymentnumber, 'Payment #' || x.paymentid), x.allocated, NULL, NULL, 'decrease',
                x.paymentdate::timestamp, 'supplier-payment', x.paymentid::text, COALESCE(x.paymentnumber, 'Payment #' || x.paymentid),
                CASE WHEN x.isupfront THEN 'payment' ELSE 'later' END, 'verified', p_resource => 'supplier-payments', p_seq => 200,
                p_detail => CASE WHEN x.isupfront THEN 'Paid with the purchase; its cash is shown above.'
                                 WHEN x.fromcredit THEN 'Paid from credit the farm had with the supplier.'
                                 ELSE 'Paid on its own date; reduced what the farm owed on this purchase.' END,
                p_actor => x.createdby);
            IF x.reversedat IS NOT NULL AND x.reversedat < v_cut THEN
                RETURN NEXT public.fnti_effect('related', 'financial', 'reversal', COALESCE(x.paymentnumber, 'Payment #' || x.paymentid),
                    x.allocated, NULL, NULL, 'increase', x.reversedat, 'supplier-payment', x.paymentid::text,
                    COALESCE(x.paymentnumber, 'Payment #' || x.paymentid), 'reversal', 'verified', p_resource => 'supplier-payments',
                    p_detail => 'Payment reversed' || COALESCE(': ' || x.reversereason, '') || '. The farm owes it again.',
                    p_actor => x.reversedby, p_seq => 210);
            END IF;
        END LOOP;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Purchase reversed', r.total, NULL, NULL, 'decrease',
                r.reversedat, 'purchase', v_id::text, v_ref, 'reversal', 'verified',
                p_detail => r.reversereason, p_actor => r.reversedby, p_seq => 220);
        END IF;

        SELECT COALESCE(SUM(al.amount), 0) INTO v_n
        FROM   livestocksupplierallocations al JOIN livestocksupplierpayments sp ON sp.paymentid = al.paymentid
        WHERE  al.purchaseid = v_id AND sp.paymentdate < v_cut AND (sp.reversedat IS NULL OR sp.reversedat >= v_cut);
        RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, LEAST(v_n, r.total), p_seq => 300,
            p_detail => 'Payments and credit applied to this purchase.');
        RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', COALESCE(r.suppliername, 'Supplier'),
            CASE WHEN r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN 0 ELSE GREATEST(r.total - v_n, 0) END,
            p_direction => CASE WHEN r.reversedat IS NULL AND r.total - v_n > 0 THEN 'increase' ELSE 'none' END, p_seq => 301);
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN 'Reversed' ELSE 'Posted' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'expense' THEN
        SELECT e.*, g.name AS groupname, s.name AS suppliername INTO r
        FROM   livestockexpenses e
        LEFT   JOIN livestockgroups g ON g.groupid = e.groupid
        LEFT   JOIN supplier s ON s.supplierid = e.supplierid
        WHERE  e.expenseid = v_id AND e.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.reference, 'Expense #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'expense', v_ref, r.amount, NULL, NULL, 'none',
            r.expensedate::timestamp, 'expense', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            r.category || COALESCE(': ' || r.description, '') || COALESCE(' · ' || r.groupname, ''),
            COALESCE(r.suppliername, r.paidto), CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, r.createdby);
        IF r.reversedat IS NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.expensedate, r.expensedate, ARRAY['Expense:' || v_id]);
            IF NOT EXISTS (SELECT 1 FROM livestockcashtransactions t WHERE t.farmid = p_farmid AND t.sourcetype = 'Expense'
                           AND t.sourceid = v_id AND t.reversedat IS NULL) THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'No cash account was paid from: the expense is in Profit & Loss only.');
            END IF;
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'expense', r.category, r.amount, NULL, NULL, 'increase',
                r.expensedate::timestamp, 'expense', v_id::text, v_ref, 'self', 'partial', p_seq => 20,
                p_detail => 'Original amount from the expense record. Reversed, so Financial Activity no longer shows it.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed expenses are left out of every Financial Activity period.');
        END IF;
        IF r.groupname IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('direct', 'operational', 'attribution', r.groupname, r.amount, p_seq => 60,
                p_detail => 'Charged to this group.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Expense reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, 'expense', v_id::text, v_ref, 'reversal', 'verified', p_detail => r.reversereason, p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN 'Reversed' ELSE 'Posted' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type IN ('production-record', 'treatment-day') THEN
        IF p_type = 'production-record' THEN
            SELECT pr.recordid AS rid, pr.recorddate AS d, pr.deaths, pr.deathcause, pr.culls, pr.eggscollected, pr.eggsbroken,
                   pr.milklitres, pr.notes, COALESCE(pr.isdeleted, FALSE) AS gone, pr.createdat, pr.createdby,
                   pr.updatedat AS goneat, pr.updatedby AS goneby, NULL::text AS gonereason, g.name AS what
            INTO   r
            FROM   livestockproductionrecords pr LEFT JOIN livestockgroups g ON g.groupid = pr.groupid
            WHERE  pr.recordid = v_id AND pr.farmid = p_farmid;
            v_ref := 'Daily record #' || v_id;
            v_party := 'ProductionRecord';
        ELSE
            SELECT d.dayid AS rid, d.treatdate AS d, 0 AS deaths, NULL::text AS deathcause, 0 AS culls, 0 AS eggscollected,
                   0 AS eggsbroken, 0::numeric AS milklitres, d.notes, d.reversedat IS NOT NULL AS gone, d.postedat AS createdat,
                   d.postedby AS createdby, d.reversedat AS goneat, d.reversedby AS goneby, d.reversereason AS gonereason,
                   t.name AS what
            INTO   r
            FROM   livestocktreatmentdays d JOIN livestocktreatments t ON t.treatmentid = d.treatmentid
            WHERE  d.dayid = v_id AND t.farmid = p_farmid;
            v_ref := 'Treatment day #' || v_id;
            v_party := 'TreatmentDay';
        END IF;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', p_type, v_ref,
            (SELECT SUM(-m.totalcost) FROM livestockstockmovements m WHERE m.farmid = p_farmid AND m.sourcetype = v_party
               AND m.sourceid = v_id AND m.movementtype = 'Usage' AND m.reversedat IS NULL),
            NULL, NULL, 'none', r.d::timestamp, p_type, v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.what, '') || COALESCE(' · ' || r.notes, ''), r.what,
            CASE WHEN r.gone THEN CASE WHEN p_type = 'production-record' THEN 'Deleted' ELSE 'Reversed' END ELSE 'Posted' END, r.createdby);

        IF NOT r.gone THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.d, r.d, ARRAY['Stock:' || v_party || '-' || v_id]);
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', CASE WHEN p_type = 'production-record' THEN 'Deleted' ELSE 'Reversed' END,
                p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Its stock movements were put back, so Financial Activity no longer shows a cost for it.');
        END IF;

        FOR x IN
            SELECT i.name, i.unit, m.movementtype, SUM(m.quantity) AS q, SUM(m.totalcost) AS c
            FROM   livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid
            WHERE  m.farmid = p_farmid AND m.sourcetype = v_party AND m.sourceid = v_id AND m.reversedat IS NULL
            GROUP  BY i.name, i.unit, m.movementtype
        LOOP
            IF x.movementtype = 'Produced' THEN
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'production_output', x.name, NULL, x.q, x.unit, 'increase',
                    r.d::timestamp, p_type, v_id::text, v_ref, 'production', 'verified', p_seq => 55,
                    p_detail => 'Into stock (no cost is put on produce).');
            ELSE
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'material_consumed', x.name, NULL, x.q, x.unit,
                    CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.d::timestamp, p_type, v_id::text, v_ref,
                    'stock', 'verified', p_seq => 50, p_detail => 'Stock ledger: ' || lower(x.movementtype));
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', x.name, x.c, NULL, NULL,
                    CASE WHEN x.c < 0 THEN 'decrease' ELSE 'increase' END, r.d::timestamp, p_type, v_id::text, v_ref,
                    'stock', 'verified', 'cost', p_seq => 51, p_detail => 'At FIFO cost from the stock ledger');
            END IF;
        END LOOP;
        FOR x IN
            SELECT g.name, m.movementtype, SUM(m.quantity) AS q
            FROM   livestockheadmovements m LEFT JOIN livestockgroups g ON g.groupid = m.groupid
            WHERE  m.farmid = p_farmid AND m.sourcetype = v_party AND m.sourceid = v_id AND m.reversedat IS NULL
            GROUP  BY g.name, m.movementtype
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational',
                CASE WHEN x.movementtype IN ('Death', 'Cull') THEN 'mortality' ELSE 'animal_qty' END,
                COALESCE(x.name, 'Group') || ' · ' || x.movementtype, NULL, x.q, 'head',
                CASE WHEN x.q < 0 THEN 'decrease' ELSE 'increase' END, r.d::timestamp, p_type, v_id::text, v_ref,
                'production', 'verified', p_seq => 56,
                p_detail => 'Head count' || CASE WHEN x.movementtype = 'Death' THEN COALESCE(': ' || r.deathcause, '') ELSE '' END);
        END LOOP;
        IF NOT r.gone AND COALESCE(r.deaths, 0) + COALESCE(r.culls, 0) > 0
           AND NOT EXISTS (SELECT 1 FROM livestockheadmovements m WHERE m.farmid = p_farmid AND m.sourcetype = v_party
                           AND m.sourceid = v_id AND m.reversedat IS NULL) THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'operational', 'mortality', 'Head count',
                p_verification => 'expected_missing', p_seq => 902,
                p_detail => 'The record has ' || COALESCE(r.deaths, 0) || ' death(s) and ' || COALESCE(r.culls, 0)
                         || ' cull(s) but no head movement was found for it.');
        END IF;
        IF p_type = 'production-record' AND NOT EXISTS (SELECT 1 FROM livestockstockmovements m WHERE m.farmid = p_farmid
                AND m.sourcetype = v_party AND m.sourceid = v_id AND m.movementtype = 'Usage' AND m.reversedat IS NULL) THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'No feed or medication was taken from stock on this record, so it has no cost.');
        END IF;
        RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
            p_detail => 'Using stock moves no money; the stock was paid for when it was bought.');
        IF r.gone AND r.goneat IS NOT NULL AND r.goneat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal',
                CASE WHEN p_type = 'production-record' THEN 'Record deleted' ELSE 'Day reversed' END, p_date => r.goneat,
                p_relationship => 'reversal', p_actor => r.goneby, p_detail => r.gonereason, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.gone THEN CASE WHEN p_type = 'production-record' THEN 'Deleted' ELSE 'Reversed' END ELSE 'Posted' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'internal-use' THEN
        SELECT u.*, i.name AS itemname, i.unit INTO r
        FROM   livestockinternaluse u LEFT JOIN livestockitems i ON i.itemid = u.itemid
        WHERE  u.internaluseid = v_id AND u.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.usenumber, 'Internal use #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'internal-use', v_ref, r.totalcost, NULL, NULL, 'none',
            r.usedate::timestamp, 'internal-use', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            r.category || COALESCE(' · ' || r.itemname, '') || COALESCE(' · ' || r.detail, ''), r.recipient, r.status, r.createdby);
        IF r.status = 'Posted' THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.usedate, r.usedate, ARRAY['InternalUse:' || v_id]);
            FOR x IN
                SELECT SUM(m.quantity) AS q, SUM(m.totalcost) AS c FROM livestockstockmovements m
                WHERE  m.farmid = p_farmid AND m.sourcetype = 'InternalUse' AND m.sourceid = v_id AND m.reversedat IS NULL
                HAVING COUNT(*) > 0
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.itemname, 'Item'), NULL, x.q, r.unit,
                    'decrease', r.usedate::timestamp, 'internal-use', v_id::text, v_ref, 'stock', 'verified', p_seq => 50,
                    p_detail => 'Stock ledger: internal use');
                RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_value', COALESCE(r.itemname, 'Item'), x.c, NULL, NULL,
                    'decrease', r.usedate::timestamp, 'internal-use', v_id::text, v_ref, 'stock', 'verified', 'cost', p_seq => 51,
                    p_detail => 'At FIFO cost from the stock ledger');
            END LOOP;
            IF NOT FOUND THEN
                RETURN NEXT public.fnti_effect('diagnostic', 'inventory', 'inventory_qty', 'Stock movement',
                    p_verification => 'expected_missing', p_seq => 901, p_detail => 'Posted, but no stock movement was found for it.');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Using stock moves no money.');
        ELSIF r.status = 'Draft' THEN
            RETURN NEXT public.fnti_effect('projected', 'inventory', 'inventory_qty', COALESCE(r.itemname, 'Item'), NULL, r.quantity, r.unit,
                'decrease', r.usedate::timestamp, p_verification => 'projected', p_seq => 50,
                p_detail => 'Leaves stock, at its FIFO cost, when posted.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'A draft: nothing has moved until it is posted.');
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'inventory', 'inventory_qty', COALESCE(r.itemname, 'Item'), NULL, r.quantity, r.unit,
                'decrease', r.usedate::timestamp, 'internal-use', v_id::text, v_ref, 'stock', 'partial', p_seq => 50,
                p_detail => 'Original quantity from the record; reversed and put back into stock.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed internal use is left out of Financial Activity.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Internal use reversed', r.totalcost, NULL, NULL, 'decrease',
                r.reversedat, 'internal-use', v_id::text, v_ref, 'reversal', 'verified', 'cost', p_detail => r.reversereason,
                p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.postedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.postedby, p_date => r.postedat, p_actor => r.postedby,
                p_detail => 'Posted', p_seq => 401);
        END IF;
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'batch' THEN
        SELECT b.*, s.name AS suppliername, pu.reference AS purchaseref INTO r
        FROM   livestockbatches b
        LEFT   JOIN supplier s ON s.supplierid = b.supplierid
        LEFT   JOIN livestockpurchases pu ON pu.purchaseid = b.purchaseid
        WHERE  b.batchid = v_id AND b.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.batchcode, 'Batch #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'batch', v_ref, r.totalcost, r.quantity, 'head', 'none',
            r.intakedate::timestamp, 'batch', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.speciescode, '') || COALESCE(' · ' || r.breed, '') || COALESCE(' · ' || r.source, ''),
            r.suppliername, CASE WHEN r.isdeleted THEN 'Deleted' ELSE 'Active' END, r.createdby);

        SELECT array_agg('Intake:' || m.movementid), MIN(m.movementdate), MAX(m.movementdate)
        INTO   v_keys, v_d, v_d2
        FROM   livestockheadmovements m
        WHERE  m.farmid = p_farmid AND m.batchid = v_id AND m.movementtype = 'Intake' AND m.reversedat IS NULL;
        RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, v_d, v_d2, v_keys);

        FOR x IN
            SELECT g.name, MIN(m.movementdate) AS d, SUM(m.quantity) AS q
            FROM   livestockheadmovements m LEFT JOIN livestockgroups g ON g.groupid = m.groupid
            WHERE  m.farmid = p_farmid AND m.batchid = v_id AND m.movementtype = 'Intake' AND m.reversedat IS NULL
            GROUP  BY g.name
        LOOP
            RETURN NEXT public.fnti_effect('direct', 'operational', 'animal_qty', COALESCE(x.name, 'Group'), NULL, x.q, 'head',
                'increase', x.d::timestamp, 'batch', v_id::text, v_ref, 'stock', 'verified', p_seq => 52,
                p_detail => 'Head count: joined the group');
        END LOOP;
        IF NOT FOUND AND NOT COALESCE(r.isdeleted, FALSE) AND COALESCE(r.quantity, 0) > 0 THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'operational', 'animal_qty', 'Not placed',
                p_verification => 'no_direct', p_seq => 903,
                p_detail => 'No animal from this batch has joined a group yet, so its cost is not an expense yet.');
        END IF;
        IF COALESCE(r.costperhead, 0) = 0 THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'The batch has no cost per head, so joining a group puts no cost on Profit & Loss.');
        END IF;
        IF r.purchaseid IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('related', 'financial', 'no_cash', COALESCE(r.purchaseref, 'Purchase #' || r.purchaseid),
                p_date => r.intakedate::timestamp, p_sourcetype => 'purchase', p_sourceid => r.purchaseid::text,
                p_sourceref => COALESCE(r.purchaseref, 'Purchase #' || r.purchaseid), p_relationship => 'allocation',
                p_resource => 'purchases', p_seq => 150,
                p_detail => 'Bought on this purchase: the payment and what is owed to the supplier are there.');
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                p_detail => 'Recording a batch moves no money; a bought batch is paid through its purchase.');
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', CASE WHEN r.isdeleted THEN 'Deleted' ELSE 'Active' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type IN ('owner-money', 'loan', 'loan-repayment', 'staff-loan') THEN
        IF p_type = 'owner-money' THEN
            SELECT o.entrydate AS d, o.amount AS total, COALESCE(o.entrynumber, 'Owner money #' || o.entryid) AS ref,
                   CASE WHEN o.direction = 'In' THEN 'Owner contribution' ELSE 'Owner draw' END || COALESCE(' · ' || o.notes, '') AS descr,
                   o.ownername AS party, o.createdat, o.createdby, o.reversedat, o.reversedby, o.reversereason,
                   CASE WHEN o.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END AS status,
                   o.direction = 'In' AS isin, ARRAY['OwnerMoney:' || o.entryid] AS keys, o.entrydate AS d2
            INTO   r FROM livestockownermoney o WHERE o.entryid = v_id AND o.farmid = p_farmid;
        ELSIF p_type = 'loan' THEN
            SELECT l.receiveddate AS d, COALESCE(l.amountreceived, l.amount) AS total, COALESCE(l.loannumber, 'Loan #' || l.loanid) AS ref,
                   COALESCE(l.interestnote, l.notes) AS descr, l.lender AS party, l.createdat, l.createdby,
                   COALESCE(l.reversedat, l.cancelledat) AS reversedat, COALESCE(l.reversedby, l.cancelledby) AS reversedby,
                   COALESCE(l.reversereason, l.cancelreason) AS reversereason,
                   CASE WHEN l.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(l.status, 'Active') END AS status,
                   TRUE AS isin, ARRAY['Loan:' || l.loanid] AS keys, l.receiveddate AS d2, l.amount AS face
            INTO   r FROM livestockloans l WHERE l.loanid = v_id AND l.farmid = p_farmid;
        ELSIF p_type = 'loan-repayment' THEN
            SELECT p.repaydate AS d, p.principal + p.interest + COALESCE(p.fees, 0) AS total,
                   COALESCE(p.paymentnumber, 'Repayment #' || p.repaymentid) AS ref,
                   'Principal ' || p.principal || ' · interest ' || p.interest || ' · fees ' || COALESCE(p.fees, 0) AS descr,
                   l.lender AS party, p.createdat, p.createdby, p.reversedat, p.reversedby, p.reversereason,
                   CASE WHEN p.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END AS status,
                   FALSE AS isin, ARRAY['LoanRepayment:' || p.repaymentid] AS keys, p.repaydate AS d2, p.loanid, l.loannumber
            INTO   r FROM livestockloanrepayments p JOIN livestockloans l ON l.loanid = p.loanid
            WHERE  p.repaymentid = v_id AND l.farmid = p_farmid;
        ELSE
            SELECT sl.loandate AS d, sl.amount AS total, COALESCE(sl.loannumber, 'Advance #' || sl.loanid) AS ref,
                   COALESCE(sl.loantype, 'Advance') || COALESCE(' · ' || sl.reason, '') AS descr, st.name AS party,
                   sl.createdat, sl.createdby, COALESCE(sl.reversedat, sl.cancelledat) AS reversedat,
                   COALESCE(sl.reversedby, sl.cancelledby) AS reversedby, COALESCE(sl.reversereason, sl.cancelreason) AS reversereason,
                   CASE WHEN sl.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(sl.status, 'Active') END AS status,
                   FALSE AS isin, ARRAY['StaffLoan:' || sl.loanid] AS keys,
                   GREATEST(sl.loandate, COALESCE(sl.disbursedat::date, sl.loandate)) AS d2, sl.disbursedat
            INTO   r FROM livestockstaffloans sl LEFT JOIN livestockstaff st ON st.staffid = sl.staffid
            WHERE  sl.loanid = v_id AND sl.farmid = p_farmid;
        END IF;
        IF NOT FOUND THEN RETURN; END IF;
        RETURN NEXT public.fnti_effect('header', 'administrative', p_type, r.ref, r.total, NULL, NULL, 'none',
            r.d::timestamp, p_type, v_id::text, r.ref, 'self', 'verified', NULL, NULL, r.descr, r.party, r.status, r.createdby);

        IF r.reversedat IS NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.d, r.d2, r.keys);
        ELSE
            RETURN NEXT public.fnti_effect('direct', 'financial', CASE WHEN r.isin THEN 'cash_in' ELSE 'cash_out' END, 'Cash', r.total,
                NULL, NULL, CASE WHEN r.isin THEN 'increase' ELSE 'decrease' END, r.d::timestamp, p_type, v_id::text, r.ref, 'self',
                'partial', 'bank', p_seq => 30, p_detail => 'Original amount from the record. Reversed or cancelled, so Financial Activity no longer shows it.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', r.status, p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed or cancelled records are left out of Financial Activity.');
        END IF;
        IF p_type IN ('owner-money', 'loan', 'staff-loan') THEN
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
                p_detail => CASE p_type WHEN 'owner-money' THEN 'Money the owner puts in or takes out is not income or an expense.'
                                        WHEN 'loan' THEN 'Borrowed money is a debt, not income.'
                                        ELSE 'An advance is money the staff member owes back, not an expense.' END);
        END IF;
        IF p_type = 'staff-loan' THEN   -- nested: r has disbursedat only for staff loans
            IF r.reversedat IS NULL AND r.disbursedat IS NULL
               AND NOT EXISTS (SELECT 1 FROM livestockcashtransactions t WHERE t.farmid = p_farmid AND t.sourcetype = 'StaffLoan' AND t.sourceid = v_id) THEN
                RETURN NEXT public.fnti_effect('projected', 'financial', 'cash_out', 'Cash', r.total, NULL, NULL, 'decrease', r.d::timestamp,
                    p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31, p_detail => 'Paid out when the advance is disbursed.');
            END IF;
        END IF;

        -- Later activity on loans / advances.
        IF p_type = 'loan' THEN
            FOR x IN
                SELECT p.* FROM livestockloanrepayments p
                WHERE  p.loanid = v_id AND p.repaydate < v_cut ORDER BY p.repaydate, p.repaymentid
            LOOP
                RETURN NEXT public.fnti_effect('related', 'financial', 'cash_out', COALESCE(x.paymentnumber, 'Repayment #' || x.repaymentid),
                    x.principal + x.interest + COALESCE(x.fees, 0), NULL, NULL, 'decrease', x.repaydate::timestamp, 'loan-repayment',
                    x.repaymentid::text, COALESCE(x.paymentnumber, 'Repayment #' || x.repaymentid), 'later', 'verified',
                    p_detail => 'Principal ' || x.principal || ', interest ' || x.interest || ', fees ' || COALESCE(x.fees, 0)
                             || CASE WHEN x.reversedat IS NOT NULL THEN ' · reversed' ELSE '' END,
                    p_status => CASE WHEN x.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, p_actor => x.createdby, p_seq => 200);
            END LOOP;
            SELECT COALESCE(SUM(p.principal), 0) INTO v_n FROM livestockloanrepayments p
            WHERE  p.loanid = v_id AND p.repaydate < v_cut AND (p.reversedat IS NULL OR p.reversedat >= v_cut);
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, v_n, p_seq => 300, p_detail => 'Principal repaid.');
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', r.party,
                CASE WHEN r.reversedat IS NOT NULL THEN 0 ELSE GREATEST(r.face - v_n, 0) END,
                p_direction => CASE WHEN r.reversedat IS NULL AND r.face - v_n > 0 THEN 'increase' ELSE 'none' END, p_seq => 301,
                p_detail => 'Principal still owed.');
        ELSIF p_type = 'loan-repayment' THEN
            RETURN NEXT public.fnti_effect('related', 'financial', 'payment_allocation', COALESCE(r.loannumber, 'Loan #' || r.loanid),
                p_date => r.d::timestamp, p_sourcetype => 'loan', p_sourceid => r.loanid::text,
                p_sourceref => COALESCE(r.loannumber, 'Loan #' || r.loanid), p_relationship => 'allocation', p_seq => 100,
                p_detail => 'The loan this repays.');
        ELSIF p_type = 'staff-loan' THEN
            FOR x IN
                SELECT p.* FROM livestockstaffloanrepayments p
                WHERE  p.loanid = v_id AND p.farmid = p_farmid AND p.repaydate < v_cut ORDER BY p.repaydate, p.repaymentid
            LOOP
                RETURN NEXT public.fnti_effect('related', 'financial',
                    CASE WHEN x.accountid IS NULL THEN 'payment_allocation' ELSE 'cash_in' END,
                    COALESCE(x.reference, 'Repayment #' || x.repaymentid), x.amount, NULL, NULL, 'decrease', x.repaydate::timestamp,
                    NULL, NULL, COALESCE(x.reference, 'Repayment #' || x.repaymentid), 'later', 'verified',
                    p_detail => CASE WHEN x.accountid IS NULL THEN 'Taken from pay' ELSE 'Repaid in cash' END
                             || CASE WHEN x.reversedat IS NOT NULL THEN ' · reversed' ELSE '' END,
                    p_status => CASE WHEN x.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, p_actor => x.createdby, p_seq => 200);
            END LOOP;
            SELECT COALESCE(SUM(p.amount), 0) INTO v_n FROM livestockstaffloanrepayments p
            WHERE  p.loanid = v_id AND p.farmid = p_farmid AND p.repaydate < v_cut AND (p.reversedat IS NULL OR p.reversedat >= v_cut);
            RETURN NEXT public.fnti_effect('position', 'financial', 'paid_to_date', NULL, v_n, p_seq => 300, p_detail => 'Repaid so far.');
            RETURN NEXT public.fnti_effect('position', 'financial', 'outstanding', r.party,
                CASE WHEN r.reversedat IS NOT NULL THEN 0 ELSE GREATEST(r.total - v_n, 0) END,
                p_direction => CASE WHEN r.reversedat IS NULL AND r.total - v_n > 0 THEN 'increase' ELSE 'none' END, p_seq => 301,
                p_detail => 'Still owed by the staff member.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', r.status, r.total, NULL, NULL, 'decrease',
                r.reversedat, p_type, v_id::text, r.ref, 'reversal', 'verified', p_detail => r.reversereason, p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'cash-transfer' THEN
        SELECT t.*, fa.name AS fromname, ta.name AS toname INTO r
        FROM   livestockcashtransfers t
        LEFT   JOIN livestockcashaccounts fa ON fa.accountid = t.fromaccountid
        LEFT   JOIN livestockcashaccounts ta ON ta.accountid = t.toaccountid
        WHERE  t.transferid = v_id AND t.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.transfernumber, 'Transfer #' || v_id);
        RETURN NEXT public.fnti_effect('header', 'administrative', 'cash-transfer', v_ref, r.amount, NULL, NULL, 'none',
            r.transferdate::timestamp, 'cash-transfer', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            COALESCE(r.fromname, '?') || ' → ' || COALESCE(r.toname, '?') || COALESCE(' · ' || r.notes, ''), NULL,
            CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(r.status, 'Approved') END, r.createdby);
        IF r.reversedat IS NULL AND COALESCE(r.status, 'Approved') = 'Approved' THEN
            v_keys := ARRAY['Transfer:' || v_id];
            IF r.feeexpenseid IS NOT NULL THEN v_keys := v_keys || ('Expense:' || r.feeexpenseid); END IF;
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.transferdate, r.transferdate, v_keys);
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Company cash', p_verification => 'no_direct', p_seq => 32,
                p_detail => 'Moving money between your own accounts changes no company total: the two legs net to zero'
                         || CASE WHEN COALESCE(r.fee, 0) > 0 THEN '. Only the fee is an expense.' ELSE ' and profit is unchanged.' END);
        ELSIF r.reversedat IS NULL THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'transfer_out', COALESCE(r.fromname, 'From account'), r.amount, NULL, NULL,
                'decrease', r.transferdate::timestamp, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 31);
            RETURN NEXT public.fnti_effect('projected', 'financial', 'transfer_in', COALESCE(r.toname, 'To account'), r.amount, NULL, NULL,
                'increase', r.transferdate::timestamp, p_verification => 'projected', p_sensitivity => 'bank', p_seq => 30);
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'Money moves when the transfer is approved.');
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed transfers are left out of Financial Activity; both legs were undone.');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Transfer reversed', r.amount, NULL, NULL, 'decrease',
                r.reversedat, 'cash-transfer', v_id::text, v_ref, 'reversal', 'verified', p_detail => r.reversereason,
                p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'payroll' THEN
        SELECT pr.*, ru.reversedat AS runreversedat, ru.paydate AS runpaydate INTO r
        FROM   livestockpayrolls pr LEFT JOIN livestockpayruns ru ON ru.runid = pr.runid
        WHERE  pr.payrollid = v_id AND pr.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.runnumber, 'Payroll #' || v_id);
        SELECT SUM(l.gross), SUM(l.net) INTO v_n, v_n2 FROM livestockpaylines l WHERE l.runid = r.runid;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'payroll', v_ref, v_n, NULL, NULL, 'none',
            COALESCE(r.runpaydate, r.paydate, r.periodend)::timestamp, 'payroll', v_id::text, v_ref, 'self', 'verified', NULL, NULL,
            to_char(r.periodstart, 'DD Mon') || ' – ' || to_char(r.periodend, 'DD Mon YYYY') || COALESCE(' · ' || r.notes, ''),
            NULL, r.status, r.createdby);
        IF r.runid IS NOT NULL AND r.runreversedat IS NULL THEN
            RETURN QUERY
                SELECT (f).kind, (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction, (f).effectivedate,
                       (f).sourcetype, (f).sourceid, (f).sourceref, (f).relationship, (f).verification,
                       COALESCE((f).sensitivity, 'payroll'), (f).resource, (f).detail, (f).party, (f).status, (f).actor, (f).seq
                FROM   public.fnti_livestock_fa(p_farmid, r.runpaydate, r.runpaydate, ARRAY['PayRun:' || r.runid]) f;
            IF COALESCE(v_n2, 0) = 0 THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'no_cash', 'Cash', p_verification => 'no_direct', p_seq => 30,
                    p_detail => 'Nothing was paid out in cash: the whole pay was deducted or kept as credit.');
            END IF;
        ELSIF r.runid IS NULL AND r.status IN ('Draft', 'Approved') THEN
            RETURN NEXT public.fnti_effect('projected', 'financial', 'expense', 'Staff pay', p_direction => 'increase',
                p_date => r.paydate::timestamp, p_verification => 'projected', p_sensitivity => 'payroll', p_seq => 20,
                p_detail => 'Gross pay becomes a cost, and net pay leaves the cash account, when the run is marked paid.');
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Not yet posted', p_verification => 'projected', p_seq => 900,
                p_detail => 'Nothing has been posted until the payroll is marked paid.');
        ELSIF r.runreversedat IS NOT NULL OR r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed payroll is left out of Financial Activity; its pay lines are kept for the record.');
        END IF;
        IF r.runid IS NOT NULL THEN
            FOR x IN
                SELECT l.*, s.name FROM livestockpaylines l LEFT JOIN livestockstaff s ON s.staffid = l.staffid
                WHERE  l.runid = r.runid ORDER BY s.name
            LOOP
                RETURN NEXT public.fnti_effect('direct', 'operational', 'line', COALESCE(x.name, 'Staff #' || x.staffid), x.net, NULL, NULL,
                    'none', r.runpaydate::timestamp, 'payroll', v_id::text, v_ref, 'line', 'verified', 'payroll', p_seq => 5,
                    p_detail => 'Gross ' || x.gross || ' · deductions ' || COALESCE(x.deductions, 0)
                             || CASE WHEN COALESCE(x.loanrepayment, 0) > 0 THEN ' · advance repaid ' || x.loanrepayment ELSE '' END
                             || CASE WHEN COALESCE(x.keepcredit, 0) > 0 THEN ' · kept as credit ' || x.keepcredit ELSE '' END
                             || ' · net ' || x.net);
            END LOOP;
        END IF;
        IF COALESCE(r.reversedat, r.runreversedat) IS NOT NULL AND COALESCE(r.reversedat, r.runreversedat) < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Payroll reversed', v_n, NULL, NULL, 'decrease',
                COALESCE(r.reversedat, r.runreversedat), 'payroll', v_id::text, v_ref, 'reversal', 'verified', 'payroll',
                p_detail => r.reversereason, p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status', r.status, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.approvedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.approvedby, p_date => r.approvedat, p_actor => r.approvedby, p_seq => 401);
        END IF;
        IF r.paidat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'approved', r.paidby, p_date => r.paidat, p_actor => r.paidby,
                p_detail => 'Marked paid', p_seq => 402);
        END IF;
        RETURN;
    END IF;

    -- =========================================================================
    IF p_type = 'asset' THEN
        SELECT a.*, s.name AS suppliername INTO r
        FROM   livestockassets a LEFT JOIN supplier s ON s.supplierid = a.supplierid
        WHERE  a.assetid = v_id AND a.farmid = p_farmid;
        IF NOT FOUND THEN RETURN; END IF;
        v_ref := COALESCE(r.assetnumber, 'Asset #' || v_id) || ' · ' || r.name;
        RETURN NEXT public.fnti_effect('header', 'administrative', 'asset', v_ref, r.cost, NULL, NULL, 'none',
            r.acquireddate::timestamp, 'asset', v_id::text, COALESCE(r.assetnumber, 'Asset #' || v_id), 'self', 'verified', NULL, NULL,
            COALESCE(r.category, '') || COALESCE(' · ' || r.description, ''), r.suppliername,
            CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' WHEN r.disposeddate IS NOT NULL THEN 'Disposed' ELSE 'In use' END, r.createdby);
        IF r.reversedat IS NULL THEN
            RETURN QUERY SELECT * FROM public.fnti_livestock_fa(p_farmid, r.acquireddate, r.acquireddate, ARRAY['Asset:' || v_id]);
            IF COALESCE(r.paidnow, r.cost) < r.cost THEN
                RETURN NEXT public.fnti_effect('direct', 'financial', 'position:SupplierPayable', COALESCE(r.suppliername, 'Supplier'),
                    r.cost - COALESCE(r.paidnow, 0), NULL, NULL, 'increase', r.acquireddate::timestamp, 'asset', v_id::text,
                    COALESCE(r.assetnumber, 'Asset #' || v_id), 'self', 'partial', p_seq => 42,
                    p_detail => 'Bought on credit: from the asset record (paid now ' || COALESCE(r.paidnow, 0) || ' of ' || r.cost || ').');
            END IF;
            RETURN NEXT public.fnti_effect('direct', 'financial', 'no_pl', 'Profit & Loss', p_verification => 'no_direct', p_seq => 21,
                p_detail => 'Buying an asset is not an expense; it is charged to profit through depreciation over its useful life.');
        ELSE
            RETURN NEXT public.fnti_effect('diagnostic', 'administrative', 'status', 'Reversed', p_verification => 'historical_gap', p_seq => 900,
                p_detail => 'Reversed assets are left out of Financial Activity.');
        END IF;
        FOR x IN
            SELECT c.* FROM livestockassetcosts c WHERE c.assetid = v_id AND c.farmid = p_farmid AND c.costdate < v_cut ORDER BY c.costdate
        LOOP
            RETURN NEXT public.fnti_effect('related', 'financial', 'position:Asset', COALESCE(x.description, x.costcategory, 'Added cost'),
                x.amount, NULL, NULL, CASE WHEN x.amount >= 0 THEN 'increase' ELSE 'decrease' END, x.costdate::timestamp,
                NULL, NULL, 'Cost #' || x.costid, 'later', 'verified',
                p_detail => 'Added to the asset''s cost' || CASE WHEN x.reversedat IS NOT NULL THEN ' · reversed' ELSE '' END,
                p_status => CASE WHEN x.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END, p_actor => x.createdby, p_seq => 200);
        END LOOP;
        IF r.reversedat IS NULL THEN
            v_d := LEAST(COALESCE(p_asof, (now() at time zone 'utc')::date), COALESCE(r.disposeddate, 'infinity'::date));
            v_n := public.fnlivestock_depreciation(v_id, r.acquireddate, v_d);
            IF COALESCE(v_n, 0) <> 0 THEN
                RETURN NEXT public.fnti_effect('related', 'financial', 'expense', 'Depreciation to date', v_n, NULL, NULL, 'increase',
                    v_d::timestamp, 'asset', v_id::text, COALESCE(r.assetnumber, 'Asset #' || v_id), 'later', 'derived', 'cost',
                    p_detail => 'Charged to profit month by month (Financial Activity shows it per period).', p_seq => 210);
            END IF;
            IF r.disposeddate IS NOT NULL AND r.disposeddate < v_cut THEN
                RETURN QUERY
                    SELECT 'related', (f).section, (f).effect, (f).label, (f).amount, (f).quantity, (f).unit, (f).direction, (f).effectivedate,
                           (f).sourcetype, (f).sourceid, (f).sourceref, 'later', (f).verification, (f).sensitivity, (f).resource,
                           (f).detail, (f).party, (f).status, (f).actor, (f).seq + 200
                    FROM   public.fnti_livestock_fa(p_farmid, r.disposeddate, r.disposeddate, ARRAY['AssetSale:' || v_id]) f;
            END IF;
            RETURN NEXT public.fnti_effect('position', 'financial', 'position:Asset', 'Book value',
                public.fnlivestock_bookvalue(v_id, v_d), p_seq => 300, p_detail => 'Cost less depreciation.', p_sensitivity => 'cost');
        END IF;
        IF r.reversedat IS NOT NULL AND r.reversedat < v_cut THEN
            RETURN NEXT public.fnti_effect('related', 'administrative', 'reversal', 'Asset reversed', r.cost, NULL, NULL, 'decrease',
                r.reversedat, 'asset', v_id::text, COALESCE(r.assetnumber, 'Asset #' || v_id), 'reversal', 'verified',
                p_detail => r.reversereason, p_actor => r.reversedby, p_seq => 220);
        END IF;
        RETURN NEXT public.fnti_effect('position', 'administrative', 'status',
            CASE WHEN r.reversedat IS NOT NULL THEN 'Reversed' WHEN r.disposeddate IS NOT NULL THEN 'Disposed' ELSE 'In use' END, p_seq => 302);
        RETURN NEXT public.fnti_effect('audit', 'administrative', 'created', r.createdby, p_date => r.createdat, p_actor => r.createdby, p_seq => 400);
        IF r.reversedat IS NOT NULL THEN
            RETURN NEXT public.fnti_effect('audit', 'administrative', 'reversal', r.reversedby, p_date => r.reversedat,
                p_actor => r.reversedby, p_detail => r.reversereason, p_seq => 401);
        END IF;
        RETURN;
    END IF;

    RETURN;
END;
$function$;

-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_livestock_search(p_farmid text, p_q text, p_types text[], p_from date, p_to date,
                                             p_status text, p_limit int, p_offset int)
RETURNS TABLE(type text, id text, reference text, businessdate timestamp, description text, party text, amount numeric,
              status text, totalcount bigint)
LANGUAGE sql STABLE AS $function$
    WITH allrows AS (
        SELECT 'sale'::text AS type, s.saleid::text AS id, COALESCE(s.reference, 'Sale #' || s.saleid)::text AS reference,
               s.saledate::timestamp AS bd, s.notes::text AS description, c.name::text AS party, s.total AS amount,
               CASE WHEN s.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END::text AS status
        FROM   livestocksales s LEFT JOIN customer c ON c.customerid = s.customerid
        WHERE  s.farmid = p_farmid AND 'sale' = ANY(p_types)
        UNION ALL
        SELECT 'pending-sale', ps.pendingsaleid::text, 'Pending sale #' || ps.pendingsaleid, ps.saledate::timestamp, ps.summary,
               ps.customername, ps.totalamount, ps.status
        FROM   poultrypendingsales ps WHERE ps.farmid = p_farmid AND ps.kind = 'livestock' AND 'pending-sale' = ANY(p_types)
        UNION ALL
        SELECT 'customer-payment', cp.paymentid::text, COALESCE(cp.paymentnumber, cp.reference, 'Payment #' || cp.paymentid),
               cp.paymentdate::timestamp, COALESCE(cp.kind, 'Payment') || COALESCE(' · ' || cp.method, ''), c.name, cp.amount,
               CASE WHEN cp.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestockcustomerpayments cp LEFT JOIN customer c ON c.customerid = cp.customerid
        WHERE  cp.farmid = p_farmid AND 'customer-payment' = ANY(p_types)
        UNION ALL
        SELECT 'purchase', pu.purchaseid::text, COALESCE(pu.reference, 'Purchase #' || pu.purchaseid), pu.purchasedate::timestamp,
               pu.notes, s.name, pu.total, CASE WHEN pu.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestockpurchases pu LEFT JOIN supplier s ON s.supplierid = pu.supplierid
        WHERE  pu.farmid = p_farmid AND 'purchase' = ANY(p_types)
        UNION ALL
        SELECT 'supplier-payment', sp.paymentid::text, COALESCE(sp.paymentnumber, sp.reference, 'Payment #' || sp.paymentid),
               sp.paymentdate::timestamp, COALESCE(sp.kind, 'Payment') || COALESCE(' · ' || sp.method, ''), s.name, sp.amount,
               CASE WHEN sp.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestocksupplierpayments sp LEFT JOIN supplier s ON s.supplierid = sp.supplierid
        WHERE  sp.farmid = p_farmid AND 'supplier-payment' = ANY(p_types)
        UNION ALL
        SELECT 'expense', e.expenseid::text, COALESCE(e.reference, 'Expense #' || e.expenseid), e.expensedate::timestamp,
               e.category || COALESCE(': ' || e.description, ''), e.paidto, e.amount,
               CASE WHEN e.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestockexpenses e WHERE e.farmid = p_farmid AND 'expense' = ANY(p_types)
        UNION ALL
        SELECT 'production-record', pr.recordid::text, 'Daily record #' || pr.recordid, pr.recorddate::timestamp,
               g.name || COALESCE(' · ' || pr.notes, ''), g.name,
               (SELECT SUM(-m.totalcost) FROM livestockstockmovements m WHERE m.farmid = p_farmid AND m.sourcetype = 'ProductionRecord'
                  AND m.sourceid = pr.recordid AND m.movementtype = 'Usage' AND m.reversedat IS NULL),
               CASE WHEN pr.isdeleted THEN 'Deleted' ELSE 'Posted' END
        FROM   livestockproductionrecords pr LEFT JOIN livestockgroups g ON g.groupid = pr.groupid
        WHERE  pr.farmid = p_farmid AND 'production-record' = ANY(p_types)
        UNION ALL
        SELECT 'treatment-day', d.dayid::text, 'Treatment day #' || d.dayid, d.treatdate::timestamp, t.name || COALESCE(' · ' || d.notes, ''),
               t.name,
               (SELECT SUM(-m.totalcost) FROM livestockstockmovements m WHERE m.farmid = p_farmid AND m.sourcetype = 'TreatmentDay'
                  AND m.sourceid = d.dayid AND m.reversedat IS NULL),
               CASE WHEN d.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestocktreatmentdays d JOIN livestocktreatments t ON t.treatmentid = d.treatmentid
        WHERE  t.farmid = p_farmid AND 'treatment-day' = ANY(p_types)
        UNION ALL
        SELECT 'internal-use', u.internaluseid::text, COALESCE(u.usenumber, 'Internal use #' || u.internaluseid), u.usedate::timestamp,
               u.category || COALESCE(' · ' || u.detail, ''), u.recipient, u.totalcost, u.status
        FROM   livestockinternaluse u WHERE u.farmid = p_farmid AND 'internal-use' = ANY(p_types)
        UNION ALL
        SELECT 'batch', b.batchid::text, COALESCE(b.batchcode, 'Batch #' || b.batchid), b.intakedate::timestamp,
               b.quantity || ' head' || COALESCE(' · ' || b.speciescode, '') || COALESCE(' · ' || b.breed, ''), s.name, b.totalcost,
               CASE WHEN b.isdeleted THEN 'Deleted' ELSE 'Active' END
        FROM   livestockbatches b LEFT JOIN supplier s ON s.supplierid = b.supplierid
        WHERE  b.farmid = p_farmid AND 'batch' = ANY(p_types)
        UNION ALL
        SELECT 'owner-money', o.entryid::text, COALESCE(o.entrynumber, 'Owner money #' || o.entryid), o.entrydate::timestamp,
               CASE WHEN o.direction = 'In' THEN 'Owner contribution' ELSE 'Owner draw' END, o.ownername, o.amount,
               CASE WHEN o.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestockownermoney o WHERE o.farmid = p_farmid AND 'owner-money' = ANY(p_types)
        UNION ALL
        SELECT 'loan', l.loanid::text, COALESCE(l.loannumber, 'Loan #' || l.loanid), l.receiveddate::timestamp, l.notes, l.lender,
               COALESCE(l.amountreceived, l.amount), CASE WHEN l.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(l.status, 'Active') END
        FROM   livestockloans l WHERE l.farmid = p_farmid AND 'loan' = ANY(p_types)
        UNION ALL
        SELECT 'loan-repayment', p.repaymentid::text, COALESCE(p.paymentnumber, 'Repayment #' || p.repaymentid), p.repaydate::timestamp,
               COALESCE(l.loannumber, 'Loan #' || l.loanid), l.lender, p.principal + p.interest + COALESCE(p.fees, 0),
               CASE WHEN p.reversedat IS NOT NULL THEN 'Reversed' ELSE 'Posted' END
        FROM   livestockloanrepayments p JOIN livestockloans l ON l.loanid = p.loanid
        WHERE  l.farmid = p_farmid AND 'loan-repayment' = ANY(p_types)
        UNION ALL
        SELECT 'cash-transfer', t.transferid::text, COALESCE(t.transfernumber, 'Transfer #' || t.transferid), t.transferdate::timestamp,
               t.notes, NULL, t.amount, CASE WHEN t.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(t.status, 'Approved') END
        FROM   livestockcashtransfers t WHERE t.farmid = p_farmid AND 'cash-transfer' = ANY(p_types)
        UNION ALL
        SELECT 'payroll', pr.payrollid::text, COALESCE(pr.runnumber, 'Payroll #' || pr.payrollid), COALESCE(pr.paydate, pr.periodend)::timestamp,
               to_char(pr.periodstart, 'DD Mon') || ' – ' || to_char(pr.periodend, 'DD Mon YYYY'), NULL,
               (SELECT SUM(l.gross) FROM livestockpaylines l WHERE l.runid = pr.runid), pr.status
        FROM   livestockpayrolls pr WHERE pr.farmid = p_farmid AND 'payroll' = ANY(p_types)
        UNION ALL
        SELECT 'staff-loan', sl.loanid::text, COALESCE(sl.loannumber, 'Advance #' || sl.loanid), sl.loandate::timestamp,
               COALESCE(sl.loantype, 'Advance') || COALESCE(' · ' || sl.reason, ''), st.name, sl.amount,
               CASE WHEN sl.reversedat IS NOT NULL THEN 'Reversed' ELSE COALESCE(sl.status, 'Active') END
        FROM   livestockstaffloans sl LEFT JOIN livestockstaff st ON st.staffid = sl.staffid
        WHERE  sl.farmid = p_farmid AND 'staff-loan' = ANY(p_types)
        UNION ALL
        SELECT 'asset', a.assetid::text, COALESCE(a.assetnumber, 'Asset #' || a.assetid), a.acquireddate::timestamp, a.name, NULL, a.cost,
               CASE WHEN a.reversedat IS NOT NULL THEN 'Reversed' WHEN a.disposeddate IS NOT NULL THEN 'Disposed' ELSE 'In use' END
        FROM   livestockassets a WHERE a.farmid = p_farmid AND 'asset' = ANY(p_types)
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

COMMENT ON FUNCTION public.fnti_livestock_impact(text, text, text, date) IS
    '662: Transaction Impact adapter for Livestock. Read-only; money and profit come from Livestock Financial Activity (splivestock_financialactivity).';
COMMENT ON FUNCTION public.fnti_livestock_fa(text, date, date, text[], text, text) IS
    '662: financial legs of the given Livestock Financial Activity keys (amounts as Financial Activity shows them). Read-only.';

COMMIT;
