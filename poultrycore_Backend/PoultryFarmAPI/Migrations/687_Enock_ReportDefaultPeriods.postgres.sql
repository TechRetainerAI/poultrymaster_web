-- 687_Enock_ReportDefaultPeriods
--
-- Each company chooses the period its reports open on.
--
-- Two settings, because the two kinds of report answer different questions:
--   * SUMMARY reports (Profit & Loss, cash flow statements, totals by category,
--     product, customer, group ...) answer "how is the business doing?" and
--     default to ALL TIME. A P&L that opens on the last 30 days hides most of
--     the business from anyone who has not thought to change the period.
--   * LIST reports (every sale, every payment, every stock movement ...) list
--     individual entries and would be unreadably long on all time, so they keep
--     each page's own default (mostly Last 30 Days) unless the company picks one.
--
-- NULL means "the built-in default": All Time for summary reports, the page's
-- own default for list reports. So adding the columns changes nothing for any
-- company until the web app ships, and a company that never opens the setting
-- gets the new All Time summary default.
--
-- Which page is a summary and which a list is decided in the web app
-- (lib/reports/report-period-kinds.ts), not here: it is a property of the page.
--
-- Purely additive: two nullable columns and two functions. No existing function
-- changes and no money moves.

ALTER TABLE farms ADD COLUMN IF NOT EXISTS reportsummaryperiod text;
ALTER TABLE farms ADD COLUMN IF NOT EXISTS reportlistperiod    text;

COMMENT ON COLUMN farms.reportsummaryperiod IS
    '687: period summary reports (P&L, totals) open on. NULL = allTime. '
    'A period key from the web app''s lib/date-ranges.ts, never "custom".';
COMMENT ON COLUMN farms.reportlistperiod IS
    '687: period list reports (individual entries) open on. NULL = each page''s '
    'own default. A period key from lib/date-ranges.ts, never "custom".';

-- The allowed keys, in one place for both setters and the check.
CREATE OR REPLACE FUNCTION public.fncompany_isvalidreportperiod(p_period text)
RETURNS boolean
LANGUAGE sql IMMUTABLE
AS $function$
    SELECT p_period IN (
        'today', 'yesterday',
        'thisWeek', 'lastWeek', 'last7',
        'thisMonth', 'lastMonth', 'last30',
        'thisQuarter', 'lastQuarter',
        'thisYear', 'lastYear', 'ytd',
        'allTime');
$function$;

DO $chk$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_farms_reportsummaryperiod') THEN
        ALTER TABLE farms ADD CONSTRAINT ck_farms_reportsummaryperiod
            CHECK (reportsummaryperiod IS NULL OR public.fncompany_isvalidreportperiod(reportsummaryperiod));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_farms_reportlistperiod') THEN
        ALTER TABLE farms ADD CONSTRAINT ck_farms_reportlistperiod
            CHECK (reportlistperiod IS NULL OR public.fncompany_isvalidreportperiod(reportlistperiod));
    END IF;
END
$chk$;

-- Read. An unknown company answers NULL/NULL (the built-in defaults) rather than
-- no rows: "not set" is a state the UI renders, not an error.
CREATE OR REPLACE FUNCTION public.spcompany_reportdefaults(p_farmid text)
RETURNS TABLE(summaryperiod text, listperiod text)
LANGUAGE sql STABLE
AS $function$
    SELECT (SELECT f.reportsummaryperiod FROM farms f WHERE lower(f.farmid::text) = lower(p_farmid) LIMIT 1),
           (SELECT f.reportlistperiod    FROM farms f WHERE lower(f.farmid::text) = lower(p_farmid) LIMIT 1);
$function$;

-- Write both at once. Blank or NULL clears a setting back to the built-in default.
CREATE OR REPLACE FUNCTION public.spcompany_setreportdefaults(
    p_farmid        text,
    p_summaryperiod text,
    p_listperiod    text,
    p_updatedby     text DEFAULT NULL
) RETURNS TABLE(summaryperiod text, listperiod text)
LANGUAGE plpgsql
AS $function$
DECLARE
    v_summary text := NULLIF(btrim(COALESCE(p_summaryperiod, '')), '');
    v_list    text := NULLIF(btrim(COALESCE(p_listperiod, '')), '');
BEGIN
    IF v_summary IS NOT NULL AND NOT public.fncompany_isvalidreportperiod(v_summary) THEN
        RAISE EXCEPTION 'Not a report period: "%". Choose one of the listed periods, or leave it on the default.', v_summary;
    END IF;
    IF v_list IS NOT NULL AND NOT public.fncompany_isvalidreportperiod(v_list) THEN
        RAISE EXCEPTION 'Not a report period: "%". Choose one of the listed periods, or leave it on the default.', v_list;
    END IF;

    UPDATE farms f
    SET    reportsummaryperiod = v_summary,
           reportlistperiod    = v_list,
           updatedby           = COALESCE(p_updatedby, f.updatedby),
           updatedat           = (now() at time zone 'utc')
    WHERE  lower(f.farmid::text) = lower(p_farmid);

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Company % not found.', p_farmid;
    END IF;

    RETURN QUERY SELECT v_summary, v_list;
END
$function$;

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT EXECUTE ON FUNCTION public.fncompany_isvalidreportperiod(text)            TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spcompany_reportdefaults(text)                 TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spcompany_setreportdefaults(text, text, text, text) TO poultryapp;
    END IF;
END
$grants$;
