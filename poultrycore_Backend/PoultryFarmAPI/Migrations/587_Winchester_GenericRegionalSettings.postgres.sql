-- =============================================================================
-- 587_Winchester_GenericRegionalSettings.postgres.sql
--
-- Generic companies: one place that owns the company's money and time settings
-- (the "Money & time" card on the Generic Business profile page).
--
-- WHAT THIS ADDS
-- --------------
--   1. farms.firstdayofweek            NULL = platform default (Monday). 0 = Sunday,
--                                       1 = Monday ... 6 = Saturday. Nullable and
--                                       read only by Generic code, so Poultry, Water,
--                                       Hotel and Restaurant are unaffected.
--   2. genericregionalsettingshistory  Who changed currency / symbol / time zone /
--                                       first day of week, from what, to what, when.
--   3. fngenericcompany_financialactivity(farm)
--                                       Which money records the company already has.
--                                       "records" rows lock the base currency;
--                                       "setup" rows (prices, opening balances typed
--                                       in setup) only earn a warning.
--   4. spgenericregional_get(farm)      Everything the page and the formatters need.
--   5. spgenericregional_save(...)      One save for all of it, in one transaction.
--   6. fngenericcompany_daterangeutc(farm, from, to)
--                                       Half-open UTC bounds of an inclusive range of
--                                       the company's business days (DST-correct).
--   7. A data correction for GENERIC companies only: the profile label "GHC" and
--      the default display symbol "GHC" become GHS / GH₵. Amounts are not touched.
--
-- THE RULES spgenericregional_save ENFORCES
-- -----------------------------------------
--   * Display preference (symbol, show symbol)      always allowed.
--   * Identifier correction (GHC -> GHS)            always allowed: the amounts were
--                                                    already modern cedis, only the
--                                                    label was wrong.
--   * Genuine base-currency change                  refused once the company has
--                                                    financial records. Changing the
--                                                    label would make GH₵100,000 of
--                                                    sales read as $100,000. There is
--                                                    no conversion workflow, so it
--                                                    is blocked, with the reason.
--   * Time zone / first day of week                 always allowed; past business
--                                                    dates are never rewritten.
-- Every change writes one history row per thing that changed.
--
-- Safe to run twice. No BEGIN/COMMIT (RunMigration wraps the file).
-- =============================================================================

-- 1. First day of week on the company row --------------------------------------
ALTER TABLE public.farms ADD COLUMN IF NOT EXISTS firstdayofweek smallint;

DO $chk$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_farms_firstdayofweek') THEN
        ALTER TABLE public.farms
            ADD CONSTRAINT ck_farms_firstdayofweek
            CHECK (firstdayofweek IS NULL OR firstdayofweek BETWEEN 0 AND 6);
    END IF;
END
$chk$;

COMMENT ON COLUMN public.farms.firstdayofweek IS
    'First day of the business week, 0 = Sunday .. 6 = Saturday. NULL = platform '
    'default (Monday). Used by Generic date filters (This Week / Last Week).';

-- 2. History ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.genericregionalsettingshistory (
    genericregionalsettingshistoryid bigserial PRIMARY KEY,
    farmid        text        NOT NULL,
    changekind    text        NOT NULL,   -- see CHECK below
    oldvalue      text,
    newvalue      text,
    note          text,
    changedby     text,
    changedatutc  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericregionalhistory_kind CHECK (changekind IN (
        'BaseCurrencyChange', 'CurrencyIdentifierCorrection', 'CurrencyDisplay',
        'TimeZoneChange', 'TimeZoneConfirmed', 'FirstDayOfWeek', 'LegacyDataCorrection'))
);

CREATE INDEX IF NOT EXISTS ix_genericregionalhistory_farm
    ON public.genericregionalsettingshistory (farmid, changedatutc DESC);

-- 3. Financial activity --------------------------------------------------------
-- Each probe is guarded with to_regclass so a database missing one of the
-- engine tables (an older dev copy) still answers instead of failing.
CREATE OR REPLACE FUNCTION public.fngenericcompany_financialactivity(p_farmid text)
RETURNS TABLE(category text, source text, records bigint)
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v_probe record;
    v_n     bigint;
BEGIN
    FOR v_probe IN
        SELECT * FROM (VALUES
            -- category, label, table, extra condition
            ('records', 'Sales',                    'genericsales',                  'true'),
            ('records', 'Purchases',                'genericpurchases',              'true'),
            ('records', 'Expenses',                 'genericexpenses',               'true'),
            ('records', 'Cash account movements',   'genericcashtransactions',       'true'),
            ('records', 'Customer payments',        'genericcustomerpayments',       'true'),
            ('records', 'Supplier payments',        'genericsupplierpayments',       'true'),
            ('records', 'Customer debts',           'genericcustomerdebts',          'true'),
            ('records', 'Supplier debts',           'genericsupplierdebts',          'true'),
            ('records', 'Payroll runs',             'genericpayrollruns',            'true'),
            ('records', 'Staff payments',           'genericstaffpayments',          'true'),
            ('records', 'Employee loans',           'genericemployeeloans',          'true'),
            ('records', 'Owner money in / out',     'genericownercontributiondraws', 'true'),
            ('records', 'Partner opening capital',  'genericpartneropeningbalances', 'true'),
            ('records', 'Partner distributions',    'genericpartnerdistributionlines','true'),
            ('records', 'Asset costs',              'genericcapitalassetcosts',      'true'),
            ('records', 'Stock valued at cost',     'genericstockmovements',         'coalesce(totalcostvalue,0) <> 0'),
            ('records', 'Car sales',                'genericcarsales',               'true'),
            ('setup',   'Product prices',           'genericproducts',               'coalesce(sellingprice,0) <> 0 OR coalesce(costprice,0) <> 0'),
            ('setup',   'Cash account opening balances','genericcashaccounts',       'coalesce(openingbalance,0) <> 0'),
            ('setup',   'Customer opening balances','genericcustomers',              'coalesce(openingbalance,0) <> 0'),
            ('setup',   'Supplier opening balances','genericsuppliers',              'coalesce(openingbalance,0) <> 0'),
            ('setup',   'Opening cash',             'genericcompanyprofiles',        'coalesce(openingcashbalance,0) <> 0'),
            ('setup',   'Project budgets',          'genericprojects',               'coalesce(awardvalue,0) <> 0')
        ) AS t(cat, label, tbl, cond)
    LOOP
        IF to_regclass('public.' || v_probe.tbl) IS NULL THEN
            CONTINUE;
        END IF;
        EXECUTE format(
            'SELECT count(*) FROM public.%I WHERE lower(farmid::text) = lower($1) AND (%s)',
            v_probe.tbl, v_probe.cond)
        INTO v_n USING p_farmid;
        IF v_n > 0 THEN
            category := v_probe.cat; source := v_probe.label; records := v_n;
            RETURN NEXT;
        END IF;
    END LOOP;
END;
$function$;

COMMENT ON FUNCTION public.fngenericcompany_financialactivity(text) IS
    'Money already recorded by a Generic company. category = records locks the base '
    'currency; category = setup only warns (preliminary amounts kept as typed).';

-- 4. Read ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericregional_get(p_farmid text)
RETURNS TABLE(
    farmid             text,
    currencycode       text,
    currencysymbol     text,
    showcurrencysymbol boolean,
    timezoneid         text,
    timezoneconfirmed  boolean,
    firstdayofweek     smallint,
    businessdate       date,
    companylocalnow    timestamp,
    utcoffsetminutes   integer,
    currencylocked     boolean,
    hassetupamounts    boolean
)
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v_tz text := public.fncompany_timezone(p_farmid);
BEGIN
    RETURN QUERY
    SELECT f.farmid::text,
           upper(coalesce(nullif(btrim(f.currencycode), ''), 'GHS'))::text,
           coalesce(nullif(btrim(f.currencysymbol), ''), 'GH₵')::text,
           coalesce(f.showcurrencysymbol, true),
           v_tz,
           coalesce(f.timezoneconfirmed, false),
           coalesce(f.firstdayofweek, 1::smallint),
           public.fncompany_businessdate(p_farmid),
           (now() AT TIME ZONE v_tz),
           (extract(epoch FROM ((now() AT TIME ZONE v_tz) - (now() AT TIME ZONE 'UTC'))) / 60)::integer,
           EXISTS (SELECT 1 FROM public.fngenericcompany_financialactivity(p_farmid) a WHERE a.category = 'records'),
           EXISTS (SELECT 1 FROM public.fngenericcompany_financialactivity(p_farmid) a WHERE a.category = 'setup')
    FROM public.farms f
    WHERE lower(f.farmid::text) = lower(p_farmid);
END;
$function$;

-- 5. Save --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericregional_save(
    p_farmid          text,
    p_currencycode    text,
    p_currencysymbol  text,
    p_showsymbol      boolean,
    p_timezoneid      text,
    p_firstdayofweek  smallint,
    p_changedby       text DEFAULT NULL,
    p_note            text DEFAULT NULL
) RETURNS TABLE(changes integer)
LANGUAGE plpgsql
AS $function$
DECLARE
    v_farm     record;
    v_code     text := upper(btrim(coalesce(p_currencycode, '')));
    v_symbol   text := btrim(coalesce(p_currencysymbol, ''));
    v_oldcode  text;
    v_changes  integer := 0;
    v_records  text;
BEGIN
    SELECT f.* INTO v_farm FROM public.farms f WHERE lower(f.farmid::text) = lower(p_farmid);
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Company % not found.', p_farmid;
    END IF;
    IF lower(coalesce(v_farm.type, '')) <> 'generic' THEN
        RAISE EXCEPTION 'This company is not a Generic company.';
    END IF;

    -- Currency code: ISO 4217 shape, and not one of the codes that are not money
    -- a business keeps its books in (metals, fund units, test codes).
    IF v_code !~ '^[A-Z]{3}$' THEN
        RAISE EXCEPTION 'Pick a currency from the list (a three-letter ISO code such as GHS).';
    END IF;
    IF v_code IN ('XAU','XAG','XPT','XPD','XTS','XXX','XDR','XSU','XUA','XBA','XBB','XBC','XBD',
                  'BOV','CHE','CHW','CLF','COU','MXV','UYI','UYW','USN','USS','GHC') THEN
        RAISE EXCEPTION '% is not a currency a business can keep its books in. Pick a current currency.', v_code;
    END IF;
    IF v_symbol = '' THEN v_symbol := v_code; END IF;
    IF length(v_symbol) > 10 THEN
        RAISE EXCEPTION 'The symbol can be at most 10 characters.';
    END IF;
    IF p_firstdayofweek IS NOT NULL AND (p_firstdayofweek < 0 OR p_firstdayofweek > 6) THEN
        RAISE EXCEPTION 'First day of week must be 0 (Sunday) to 6 (Saturday).';
    END IF;

    v_oldcode := upper(coalesce(nullif(btrim(v_farm.currencycode), ''), 'GHS'));

    -- Currency code ------------------------------------------------------------
    IF v_code <> v_oldcode THEN
        IF v_oldcode = 'GHC' AND v_code = 'GHS' THEN
            INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'CurrencyIdentifierCorrection', v_oldcode, v_code,
                    coalesce(p_note, 'Label corrected; amounts unchanged.'), p_changedby);
        ELSE
            SELECT string_agg(a.source || ' (' || a.records || ')', ', ' ORDER BY a.source)
              INTO v_records
              FROM public.fngenericcompany_financialactivity(v_farm.farmid) a
             WHERE a.category = 'records';
            IF v_records IS NOT NULL THEN
                RAISE EXCEPTION 'This company already contains financial records in % (%). Changing the base currency without an authorised financial conversion would misrepresent historical amounts, so it is blocked.',
                    v_oldcode, v_records;
            END IF;
            INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'BaseCurrencyChange', v_oldcode, v_code, p_note, p_changedby);
        END IF;
        v_changes := v_changes + 1;
    END IF;

    -- Display preference ---------------------------------------------------------
    IF v_symbol IS DISTINCT FROM v_farm.currencysymbol
       OR coalesce(p_showsymbol, true) IS DISTINCT FROM coalesce(v_farm.showcurrencysymbol, true) THEN
        INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
        VALUES (v_farm.farmid, 'CurrencyDisplay',
                coalesce(v_farm.currencysymbol, '') || CASE WHEN coalesce(v_farm.showcurrencysymbol, true) THEN ' (shown)' ELSE ' (hidden)' END,
                v_symbol || CASE WHEN coalesce(p_showsymbol, true) THEN ' (shown)' ELSE ' (hidden)' END,
                p_note, p_changedby);
        v_changes := v_changes + 1;
    END IF;

    UPDATE public.farms f
       SET currencycode       = v_code,
           currencysymbol     = v_symbol,
           showcurrencysymbol = coalesce(p_showsymbol, true),
           updatedat          = (now() AT TIME ZONE 'utc')
     WHERE f.farmid = v_farm.farmid;

    -- The profile keeps a copy of the code; keep the two in step.
    IF to_regclass('public.genericcompanyprofiles') IS NOT NULL THEN
        UPDATE public.genericcompanyprofiles p
           SET defaultcurrency = v_code
         WHERE lower(p.farmid::text) = lower(v_farm.farmid::text)
           AND p.defaultcurrency IS DISTINCT FROM v_code;
    END IF;

    -- Time zone (validated and confirmed by the shared setter) --------------------
    IF p_timezoneid IS NOT NULL AND btrim(p_timezoneid) <> '' THEN
        IF btrim(p_timezoneid) IS DISTINCT FROM v_farm.timezoneid THEN
            INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'TimeZoneChange', v_farm.timezoneid, btrim(p_timezoneid),
                    coalesce(p_note, 'Past business dates kept as recorded.'), p_changedby);
            v_changes := v_changes + 1;
        ELSIF NOT coalesce(v_farm.timezoneconfirmed, false) THEN
            INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'TimeZoneConfirmed', v_farm.timezoneid, v_farm.timezoneid, p_note, p_changedby);
            v_changes := v_changes + 1;
        END IF;
        PERFORM public.spcompany_settimezone(v_farm.farmid::text, btrim(p_timezoneid), p_changedby);
    END IF;

    -- First day of week -------------------------------------------------------------
    IF p_firstdayofweek IS DISTINCT FROM v_farm.firstdayofweek
       AND NOT (p_firstdayofweek = 1 AND v_farm.firstdayofweek IS NULL) THEN
        INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
        VALUES (v_farm.farmid, 'FirstDayOfWeek', coalesce(v_farm.firstdayofweek, 1)::text,
                coalesce(p_firstdayofweek, 1)::text, p_note, p_changedby);
        UPDATE public.farms f SET firstdayofweek = p_firstdayofweek WHERE f.farmid = v_farm.farmid;
        v_changes := v_changes + 1;
    END IF;

    RETURN QUERY SELECT v_changes;
END;
$function$;

-- 6. Business-day range in UTC ---------------------------------------------------------
-- From and To are inclusive business dates; the result is half-open
-- [start of From, start of To + 1) in the company's zone, each bound converted
-- on its own, so a 23- or 25-hour daylight-saving day is handled correctly.
CREATE OR REPLACE FUNCTION public.fngenericcompany_daterangeutc(p_farmid text, p_from date, p_to date)
RETURNS TABLE(startutc timestamptz, endutc timestamptz)
LANGUAGE sql STABLE
AS $function$
    SELECT (p_from::timestamp       AT TIME ZONE public.fncompany_timezone(p_farmid)),
           ((p_to + 1)::timestamp   AT TIME ZONE public.fncompany_timezone(p_farmid));
$function$;

-- 7. Legacy label correction, GENERIC ONLY -----------------------------------------------
-- Generic's setup page never offered a symbol, so "GHC" on a Generic company row
-- is the platform default, not a choice. The amounts were always modern cedis.
INSERT INTO public.genericregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
SELECT f.farmid, 'LegacyDataCorrection',
       coalesce(f.currencycode, '') || ' / ' || coalesce(f.currencysymbol, ''),
       CASE WHEN upper(coalesce(f.currencycode, '')) IN ('', 'GHC') THEN 'GHS' ELSE upper(f.currencycode) END || ' / GH₵',
       'Migration 587: GHC label corrected to GHS / GH₵. Amounts unchanged.', 'migration-587'
FROM public.farms f
WHERE lower(coalesce(f.type, '')) = 'generic'
  AND (upper(coalesce(f.currencycode, '')) IN ('', 'GHC')
       OR (upper(coalesce(f.currencycode, '')) IN ('', 'GHC', 'GHS') AND f.currencysymbol = 'GHC'));

UPDATE public.farms f
   SET currencycode = 'GHS'
 WHERE lower(coalesce(f.type, '')) = 'generic'
   AND upper(coalesce(f.currencycode, '')) IN ('', 'GHC');

UPDATE public.farms f
   SET currencysymbol = 'GH₵'
 WHERE lower(coalesce(f.type, '')) = 'generic'
   AND upper(f.currencycode) = 'GHS'
   AND f.currencysymbol = 'GHC';

UPDATE public.genericcompanyprofiles p
   SET defaultcurrency = 'GHS'
 WHERE upper(btrim(coalesce(p.defaultcurrency, ''))) IN ('GHC', '');

-- Grants ------------------------------------------------------------------------------------
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT SELECT, INSERT ON public.genericregionalsettingshistory TO poultryapp;
        -- The serial's sequence name is cut to 63 characters, so look it up.
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO poultryapp',
            pg_get_serial_sequence('public.genericregionalsettingshistory', 'genericregionalsettingshistoryid'));
        GRANT EXECUTE ON FUNCTION public.fngenericcompany_financialactivity(text) TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spgenericregional_get(text) TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spgenericregional_save(text, text, text, boolean, text, smallint, text, text) TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.fngenericcompany_daterangeutc(text, date, date) TO poultryapp;
    END IF;
END
$grants$;
