-- =============================================================================
-- 588_Winchester_GenericBusinessDateInOwnFunctions.postgres.sql
--
-- Regional settings, part 2: "today" inside the Generic database functions WE
-- wrote (pharmacy 515/516/538/539/540, clothing 528, car dealership 553) becomes
-- the COMPANY's business date instead of the database server's date.
--
-- WHY
-- ---
-- CURRENT_DATE is the database session's day (UTC). For a company in Ghana that
-- is the same day, so nothing changes for them. For a company in New York it
-- is tomorrow from 7 pm onwards: a medicine expiring today would read "expired"
-- that evening, a sale saved without a date would land on tomorrow, a bale
-- opened "today" would be refused as future-dated. fncompany_businessdate(farm)
-- (migration 298) is the platform's one definition of a company's today.
--
-- HOW
-- ---
-- Each function's LIVE definition is read (pg_get_functiondef), CURRENT_DATE is
-- replaced by the company's business date, and the definition is re-executed.
-- Reading the live body (not a copy pasted here) guarantees nothing else in the
-- function changes. Running it twice is a no-op: the second pass finds no
-- CURRENT_DATE left.
--
-- WHOSE FUNCTIONS
-- ---------------
-- Only functions whose latest definition is in a Winchester migration. Not
-- touched (teammates' objects, reported instead): spgenericcar_dashboard and
-- spgenericpharmacy_dashboard (Emma, 560), and the ~23 other Generic functions
-- that still use CURRENT_DATE (billing runs, invoices, balances, recurring
-- expenses, subscriptions, loans, coupons, late fees, payroll mark-paid).
-- =============================================================================

DO $rewrite$
DECLARE
    r      record;
    v_def  text;
    v_new  text;
    v_expr text;
BEGIN
    FOR r IN
        SELECT p.oid, p.proname, t.expr
        FROM (VALUES
            -- functions with a p_farmid parameter
            ('fngenericcar_vehiclejson',        'public.fncompany_businessdate(p_farmid::text)'),
            ('fngenericproductbatch_consume',   'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericcar_cheque_add',         'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericcar_cheque_set',         'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericcar_cost_add',           'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericcar_dvla_save',          'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericcar_sale_save',          'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericcar_vehicle_save',       'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericclothingbale_open',      'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericmedicine_list',          'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericpharmacy_report',        'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericprescription_create',    'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericproductbatch_add',       'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericproductbatch_list',      'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericproductbatch_receive',   'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericproductbatch_writeoff',  'public.fncompany_businessdate(p_farmid::text)'),
            ('spgenericpurchase_setbatches',    'public.fncompany_businessdate(p_farmid::text)'),
            -- trigger functions: the row carries the company
            ('fngenericpurchase_batches_trg',      'public.fncompany_businessdate(NEW.farmid::text)'),
            ('fngenericstockmovement_batches_trg', 'public.fncompany_businessdate(NEW.farmid::text)')
        ) AS t(name, expr)
        JOIN pg_proc p ON p.proname = t.name
        JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
    LOOP
        v_def := pg_get_functiondef(r.oid);
        -- Only the body: split at the first dollar-quote so a DEFAULT in the
        -- signature (which may not reference another parameter) is never touched.
        v_new := substring(v_def FROM '^(.*?\$[a-zA-Z_]*\$)')
              || regexp_replace(substring(v_def FROM '^.*?\$[a-zA-Z_]*\$(.*)$'), '\mCURRENT_DATE\M', r.expr, 'gi');
        IF v_new IS NOT NULL AND v_new <> v_def THEN
            EXECUTE v_new;
            RAISE NOTICE 'Business date now used in %', r.proname;
        END IF;
    END LOOP;
END
$rewrite$;
