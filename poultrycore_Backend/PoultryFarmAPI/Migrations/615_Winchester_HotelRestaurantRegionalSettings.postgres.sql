-- =============================================================================
-- 615_Winchester_HotelRestaurantRegionalSettings.postgres.sql
--
-- Hotel and Restaurant companies get the same "Money & time" settings Generic
-- got in 587 / 589: one place that owns the company's currency, display symbol,
-- business time zone and first day of week, with a change history.
--
-- WHAT THIS ADDS (Hotel and Restaurant only; Generic, Poultry, Water untouched)
-- ----------------
--   1. hospitalityregionalsettingshistory   Who changed currency / symbol / time zone /
--                                            first day of week, from what, to what, when.
--   2. fnhospitalitycompany_financialactivity(farm)
--                                            Which money records the company already has
--                                            ("records") and which setup amounts ("setup").
--   3. sphospitalityregional_get(farm)       Everything the page and the formatters need.
--   4. sphospitalityregional_save(...)       One save for all of it, in one transaction.
--   5. A label correction for Hotel and Restaurant companies only: "GHC" becomes
--      GHS / GH₵ on the company row and the module profile. Amounts are not touched.
--
-- Reuses from 587 (not changed here): farms.firstdayofweek, fncompany_timezone,
-- fncompany_businessdate, spcompany_settimezone.
--
-- THE RULES sphospitalityregional_save ENFORCES (the 589 behaviour, user 7 Dec)
-- ---------------------------------------------
--   * Display preference (symbol, show symbol)    always allowed.
--   * GHC -> GHS                                   a label correction, always allowed.
--   * Base-currency change                         allowed. When money is already
--                                                  recorded, the history note lists
--                                                  the records and says the amounts
--                                                  were not converted.
--   * Time zone / first day of week                always allowed; past dates kept.
--   * Codes that are not book currencies (metals, test and fund codes, GHC) refused.
--
-- Safe to run twice. No BEGIN/COMMIT (RunMigration wraps the file).
-- =============================================================================

-- 1. History ------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.hospitalityregionalsettingshistory (
    hospitalityregionalsettingshistoryid bigserial PRIMARY KEY,
    farmid        text        NOT NULL,
    changekind    text        NOT NULL,
    oldvalue      text,
    newvalue      text,
    note          text,
    changedby     text,
    changedatutc  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ck_hospitalityregionalhistory_kind CHECK (changekind IN (
        'BaseCurrencyChange', 'CurrencyIdentifierCorrection', 'CurrencyDisplay',
        'TimeZoneChange', 'TimeZoneConfirmed', 'FirstDayOfWeek', 'LegacyDataCorrection'))
);

CREATE INDEX IF NOT EXISTS ix_hospitalityregionalhistory_farm
    ON public.hospitalityregionalsettingshistory (farmid, changedatutc DESC);

-- 2. Financial activity --------------------------------------------------------
-- One list for both modules: a Hotel company has no restaurant* rows and the
-- other way round, so each probe only ever counts the company's own module.
-- A probe whose table or column is missing (an older dev copy) is skipped.
CREATE OR REPLACE FUNCTION public.fnhospitalitycompany_financialactivity(p_farmid text)
RETURNS TABLE(category text, source text, records bigint)
LANGUAGE plpgsql STABLE
AS $function$
DECLARE
    v_probe record;
    v_n     bigint;
BEGIN
    FOR v_probe IN
        SELECT * FROM (VALUES
            -- Hotel
            ('records', 'Bookings',                    'hotelbookings',              'true'),
            ('records', 'Guest payments',              'hotelpayments',              'true'),
            ('records', 'Deposits',                    'hoteldeposits',              'true'),
            ('records', 'Stay charges',                'hotelstaycharges',           'true'),
            ('records', 'Invoices',                    'hotelinvoices',              'true'),
            ('records', 'Customer payments',           'hotelcustomerpayments',      'true'),
            ('records', 'Expenses',                    'hotelexpenses',              'true'),
            ('records', 'Supplier payments',           'hotelsupplierpayments',      'true'),
            ('records', 'Supply purchases',            'hotelsupplypurchases',       'true'),
            ('records', 'Cash account movements',      'hotelcashtransactions',      'true'),
            ('records', 'Payroll runs',                'hotelpayrollruns',           'true'),
            ('records', 'Employee loans',              'hotelemployeeloans',         'true'),
            ('records', 'Loans',                       'hotelloans',                 'true'),
            ('records', 'Owner money in / out',        'hotelownermoney',            'true'),
            ('records', 'Asset costs',                 'hotelcapitalassetcosts',     'true'),
            ('setup',   'Room rates',                  'hotelroomrates',             'true'),
            ('setup',   'Cash account opening balances','hotelcashaccounts',         'coalesce(openingbalance,0) <> 0'),
            -- Restaurant
            ('records', 'Orders',                      'restaurantorders',           'true'),
            ('records', 'Order payments',              'restaurantorderpayments',    'true'),
            ('records', 'Customer payments',           'restaurantcustomerpayments', 'true'),
            ('records', 'Expenses',                    'restaurantexpenses',         'true'),
            ('records', 'Purchases',                   'restaurantpurchases',        'true'),
            ('records', 'Supplier payments',           'restaurantsupplierpayments', 'true'),
            ('records', 'Cash account movements',      'restaurantcashtransactions', 'true'),
            ('records', 'Payroll runs',                'restaurantpayrollruns',      'true'),
            ('records', 'Staff loans',                 'restaurantstaffloans',       'true'),
            ('records', 'Loans',                       'restaurantloans',            'true'),
            ('records', 'Owner money in / out',        'restaurantownermoney',       'true'),
            ('records', 'Asset costs',                 'restaurantcapitalassetcosts','true'),
            ('records', 'Gift cards',                  'restaurantgiftcards',        'true'),
            ('setup',   'Menu prices',                 'restaurantmenuitems',        'true'),
            ('setup',   'Cash account opening balances','restaurantcashaccounts',    'coalesce(openingbalance,0) <> 0')
        ) AS t(cat, label, tbl, cond)
    LOOP
        IF to_regclass('public.' || v_probe.tbl) IS NULL THEN
            CONTINUE;
        END IF;
        BEGIN
            EXECUTE format(
                'SELECT count(*) FROM public.%I WHERE lower(farmid::text) = lower($1) AND (%s)',
                v_probe.tbl, v_probe.cond)
            INTO v_n USING p_farmid;
        EXCEPTION WHEN undefined_column THEN
            CONTINUE;
        END;
        IF v_n > 0 THEN
            category := v_probe.cat; source := v_probe.label; records := v_n;
            RETURN NEXT;
        END IF;
    END LOOP;
END;
$function$;

COMMENT ON FUNCTION public.fnhospitalitycompany_financialactivity(text) IS
    'Money already recorded by a Hotel or Restaurant company (migration 615). '
    'records = a currency change is noted in the history; setup = amounts typed in setup.';

-- 3. Read ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sphospitalityregional_get(p_farmid text)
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
           EXISTS (SELECT 1 FROM public.fnhospitalitycompany_financialactivity(p_farmid) a WHERE a.category = 'records'),
           EXISTS (SELECT 1 FROM public.fnhospitalitycompany_financialactivity(p_farmid) a WHERE a.category = 'setup')
    FROM public.farms f
    WHERE lower(f.farmid::text) = lower(p_farmid);
END;
$function$;

-- 4. Save --------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sphospitalityregional_save(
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
    v_type     text;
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
    v_type := lower(coalesce(v_farm.type, ''));
    IF v_type NOT IN ('hotel', 'restaurant') THEN
        RAISE EXCEPTION 'This company is not a Hotel or Restaurant company.';
    END IF;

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
            INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'CurrencyIdentifierCorrection', v_oldcode, v_code,
                    coalesce(p_note, 'Label corrected; amounts unchanged.'), p_changedby);
        ELSE
            SELECT string_agg(a.source || ' (' || a.records || ')', ', ' ORDER BY a.source)
              INTO v_records
              FROM public.fnhospitalitycompany_financialactivity(v_farm.farmid) a
             WHERE a.category = 'records';
            INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'BaseCurrencyChange', v_oldcode, v_code,
                    CASE WHEN v_records IS NULL THEN p_note
                         ELSE concat_ws(' ', nullif(btrim(coalesce(p_note, '')), ''),
                              'Changed while records existed (amounts not converted): ' || v_records || '.')
                    END,
                    p_changedby);
        END IF;
        v_changes := v_changes + 1;
    END IF;

    -- Display preference ---------------------------------------------------------
    IF v_symbol IS DISTINCT FROM v_farm.currencysymbol
       OR coalesce(p_showsymbol, true) IS DISTINCT FROM coalesce(v_farm.showcurrencysymbol, true) THEN
        INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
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

    -- The module profile keeps a copy of the code (hotel bills and restaurant
    -- receipts read it); keep it in step with the company row.
    IF v_type = 'hotel' AND to_regclass('public.hotelprofiles') IS NOT NULL THEN
        UPDATE public.hotelprofiles p
           SET defaultcurrency = v_code
         WHERE lower(p.farmid::text) = lower(v_farm.farmid::text)
           AND p.defaultcurrency IS DISTINCT FROM v_code;
    ELSIF v_type = 'restaurant' AND to_regclass('public.restaurantprofiles') IS NOT NULL THEN
        UPDATE public.restaurantprofiles p
           SET defaultcurrency = v_code
         WHERE lower(p.farmid::text) = lower(v_farm.farmid::text)
           AND p.defaultcurrency IS DISTINCT FROM v_code;
    END IF;

    -- Time zone (validated and confirmed by the shared setter) --------------------
    IF p_timezoneid IS NOT NULL AND btrim(p_timezoneid) <> '' THEN
        IF btrim(p_timezoneid) IS DISTINCT FROM v_farm.timezoneid THEN
            INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'TimeZoneChange', v_farm.timezoneid, btrim(p_timezoneid),
                    coalesce(p_note, 'Past business dates kept as recorded.'), p_changedby);
            v_changes := v_changes + 1;
        ELSIF NOT coalesce(v_farm.timezoneconfirmed, false) THEN
            INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
            VALUES (v_farm.farmid, 'TimeZoneConfirmed', v_farm.timezoneid, v_farm.timezoneid, p_note, p_changedby);
            v_changes := v_changes + 1;
        END IF;
        PERFORM public.spcompany_settimezone(v_farm.farmid::text, btrim(p_timezoneid), p_changedby);
    END IF;

    -- First day of week -------------------------------------------------------------
    IF p_firstdayofweek IS DISTINCT FROM v_farm.firstdayofweek
       AND NOT (p_firstdayofweek = 1 AND v_farm.firstdayofweek IS NULL) THEN
        INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
        VALUES (v_farm.farmid, 'FirstDayOfWeek', coalesce(v_farm.firstdayofweek, 1)::text,
                coalesce(p_firstdayofweek, 1)::text, p_note, p_changedby);
        UPDATE public.farms f SET firstdayofweek = p_firstdayofweek WHERE f.farmid = v_farm.farmid;
        v_changes := v_changes + 1;
    END IF;

    RETURN QUERY SELECT v_changes;
END;
$function$;

-- 5. Legacy label correction, HOTEL AND RESTAURANT ONLY ------------------------------------
-- The amounts were always modern cedis; only the label "GHC" (the platform default
-- symbol) was wrong. Poultry, Water and Generic rows are not touched.
INSERT INTO public.hospitalityregionalsettingshistory(farmid, changekind, oldvalue, newvalue, note, changedby)
SELECT f.farmid, 'LegacyDataCorrection',
       coalesce(f.currencycode, '') || ' / ' || coalesce(f.currencysymbol, ''),
       CASE WHEN upper(coalesce(f.currencycode, '')) IN ('', 'GHC') THEN 'GHS' ELSE upper(f.currencycode) END || ' / GH₵',
       'Migration 615: GHC label corrected to GHS / GH₵. Amounts unchanged.', 'migration-615'
FROM public.farms f
WHERE lower(coalesce(f.type, '')) IN ('hotel', 'restaurant')
  AND (upper(coalesce(f.currencycode, '')) IN ('', 'GHC')
       OR (upper(coalesce(f.currencycode, '')) = 'GHS' AND f.currencysymbol = 'GHC'))
  AND NOT EXISTS (SELECT 1 FROM public.hospitalityregionalsettingshistory h
                   WHERE h.farmid = f.farmid AND h.changekind = 'LegacyDataCorrection');

UPDATE public.farms f
   SET currencycode = 'GHS'
 WHERE lower(coalesce(f.type, '')) IN ('hotel', 'restaurant')
   AND upper(coalesce(f.currencycode, '')) IN ('', 'GHC');

UPDATE public.farms f
   SET currencysymbol = 'GH₵'
 WHERE lower(coalesce(f.type, '')) IN ('hotel', 'restaurant')
   AND upper(f.currencycode) = 'GHS'
   AND f.currencysymbol = 'GHC';

DO $profiles$
BEGIN
    IF to_regclass('public.hotelprofiles') IS NOT NULL THEN
        UPDATE public.hotelprofiles p
           SET defaultcurrency = 'GHS'
         WHERE upper(btrim(coalesce(p.defaultcurrency, ''))) IN ('GHC', '');
    END IF;
    IF to_regclass('public.restaurantprofiles') IS NOT NULL THEN
        UPDATE public.restaurantprofiles p
           SET defaultcurrency = 'GHS'
         WHERE upper(btrim(coalesce(p.defaultcurrency, ''))) IN ('GHC', '');
    END IF;
END
$profiles$;

-- Grants ------------------------------------------------------------------------------------
DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT SELECT, INSERT ON public.hospitalityregionalsettingshistory TO poultryapp;
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %s TO poultryapp',
            pg_get_serial_sequence('public.hospitalityregionalsettingshistory', 'hospitalityregionalsettingshistoryid'));
        GRANT EXECUTE ON FUNCTION public.fnhospitalitycompany_financialactivity(text) TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.sphospitalityregional_get(text) TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.sphospitalityregional_save(text, text, text, boolean, text, smallint, text, text) TO poultryapp;
    END IF;
END
$grants$;
