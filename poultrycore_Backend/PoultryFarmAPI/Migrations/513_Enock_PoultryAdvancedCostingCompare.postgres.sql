-- =============================================================================
-- 513_Enock_PoultryAdvancedCostingCompare
-- Advanced Flock Costing -- Phase 5: Standard P&L | Advanced Farm Profitability
-- | Compare, and closing analysis months.  (requires 509-512)
--
-- 1. sppoultryadvcost_comparejson  both views for the SAME period, and the
--    reconciliation between them. The Standard figures are read from the
--    P&L's own function (sppoultryreport_pllines) -- never recomputed -- and
--    every reconciling line is computed from records. There is no balancing
--    line: if the two did not reconcile, the check file would fail.
--
--      Advanced management profit =
--          Standard profit
--        + bird purchases the Standard P&L expensed           (birds are an establishment cost instead)
--        + feed / medication purchase or consumption entries   (the advanced view costs what was EATEN)
--        - feed and medication eaten in the period             (production-record cost layers)
--        + rearing costs capitalised into flock establishment  (eligible costs before laying)
--        - pre-VisibilityCore entries that are period costs     (481 historical costs dated after laying)
--        - flock establishment charge for the period
--        - abnormal mortality and flock-closure write-offs
--        - carrying value of spent layers sold                 (the sale itself is already revenue)
--        + increase in egg inventory at cost                   (eggs produced but not yet sold)
--
-- 2. Closing an analysis month: a snapshot of that month's comparison is kept,
--    and allocation decisions / assumptions dated in a closed month are
--    refused until an authorised person reopens it (with a reason).
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ 1. the comparison
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_comparejson(p_farmid text, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_rev      numeric; v_exp numeric; v_std numeric;
    v_bird     numeric; v_stock numeric; v_eaten numeric; v_capital numeric;
    v_charge   numeric; v_wo numeric; v_carry numeric; v_hist numeric;
    v_produced numeric; v_sold numeric; v_invmove numeric;
    v_adv      numeric;
    v_bp       jsonb;
    v_lines    jsonb;
    v_limits   jsonb := '[]'::jsonb;
    v_part     record;
    v_noassume integer; v_rearing integer; v_unalloc numeric; v_unknownegg numeric; v_unattr numeric;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a period whose end is on or after its start.'; END IF;
    IF p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose a period of three years or less.'; END IF;

    -- Standard P&L, exactly as that report states it
    SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.sortorder, l.linekey), '[]'::jsonb),
           COALESCE(SUM(l.amount) FILTER (WHERE l.section = 'Revenue' AND NOT l.isinformational), 0),
           COALESCE(SUM(l.amount) FILTER (WHERE l.section <> 'Revenue' AND NOT l.isinformational), 0)
    INTO   v_lines, v_rev, v_exp
    FROM   public.sppoultryreport_pllines(p_farmid, p_from, p_to) l;
    v_std := v_rev - v_exp;

    -- expense lines the Standard P&L counts, by what the advanced view does with them
    SELECT COALESCE(SUM(x.amount) FILTER (WHERE x.comp = 'ExcludedBirdPurchase'), 0),
           COALESCE(SUM(x.amount) FILTER (WHERE x.comp IN ('ExcludedStockFeed', 'ExcludedStockMedication')), 0)
    INTO   v_bird, v_stock
    FROM  (SELECT l.amount, public.fnpoultryeggcost_component(l.plline, l.plsection, l.sourcetype) AS comp
           FROM public.fnpoultrypl_expenselines(p_farmid, p_from, p_to) l WHERE l.plsection <> 'Excluded') x;

    -- feed and medication eaten (cost layers on production records)
    SELECT COALESCE(SUM(s.amount), 0) INTO v_eaten
    FROM   public.fnpoultryadvcost_sources(p_farmid, p_from, p_to) s
    WHERE  s.sourcetype IN ('ProductionFeed', 'ProductionMedication');

    -- rearing costs capitalised (birds and pre-VisibilityCore entries were never period costs)
    SELECT COALESCE(SUM(l.amount), 0) INTO v_capital
    FROM   public.fnpoultryadvcost_flocklines(p_farmid, p_from, p_to) l
    WHERE  l.stage = 'Establishment' AND l.sourcetype NOT IN ('BirdAcquisition', 'HistoricalCost');

    -- pre-VisibilityCore entries dated in the period that are period costs here (never in the Standard P&L)
    SELECT COALESCE(SUM(l.amount), 0) INTO v_hist
    FROM   public.fnpoultryadvcost_flocklines(p_farmid, p_from, p_to) l
    WHERE  l.sourcetype = 'HistoricalCost' AND l.stage <> 'Establishment';

    SELECT COALESCE(SUM(f.charge), 0), COALESCE(SUM(f.abnormalwriteoff + f.closurewriteoff), 0), COALESCE(SUM(f.disposalcarrying), 0),
           COUNT(*) FILTER (WHERE f.status = 'NoAssumption'), COUNT(*) FILTER (WHERE f.status = 'Rearing')
    INTO   v_charge, v_wo, v_carry, v_noassume, v_rearing
    FROM   public.fnpoultryadvcost_flockperiod(p_farmid, p_from, p_to) f;

    -- egg inventory movement at cost: eggs produced (their full production cost) less eggs sold (cost of eggs sold)
    v_bp := public.sppoultryadvcost_batchprofitjson(p_farmid, p_from, p_to);
    SELECT COALESCE(SUM((b ->> 'costOfEggsSold')::numeric), 0), COALESCE(SUM((b ->> 'eggsSoldCostUnknown')::numeric), 0)
    INTO   v_sold, v_unknownegg
    FROM   jsonb_array_elements(v_bp -> 'batches') b;
    -- only months that laid eggs put cost into eggs; a month with no eggs has nothing to carry it
    SELECT COALESCE(SUM(m.eggcost + m.establishmentcharge), 0) INTO v_produced
    FROM   public.fnpoultryadvcost_batchmonths(p_farmid, p_from, p_to) m WHERE m.saleableeggs > 0;
    v_invmove := v_produced - v_sold;
    v_unattr := ((v_bp -> 'unattributedEggSales') ->> 'eggs')::numeric;

    v_adv := v_std + v_bird + v_stock - v_eaten + v_capital - v_hist - v_charge - v_wo - v_carry + v_invmove;

    -- what the figures cannot know (never balanced away)
    SELECT COALESCE(SUM(s.unallocatedamount), 0) INTO v_unalloc
    FROM   public.fnpoultryadvcost_sources(p_farmid, p_from, p_to) s WHERE s.eligible;
    SELECT COUNT(*) FILTER (WHERE participates) AS analysed, COUNT(*) AS total INTO v_part FROM public.fnpoultryadvcost_batchparticipation(p_farmid);
    IF v_part.analysed < v_part.total THEN
        v_limits := v_limits || jsonb_build_array(jsonb_build_object('code', 'PartialCoverage', 'severity', 'warning',
            'message', format('%s of %s batches are analysed. The farm-wide advanced figure applies the same method to all batches, '
                              'so treat it as indicative until every batch is analysed.', v_part.analysed, v_part.total)));
    END IF;
    IF v_noassume > 0 THEN
        v_limits := v_limits || jsonb_build_array(jsonb_build_object('code', 'NoAssumption', 'severity', 'warning',
            'message', format('%s laying flock(s) have no productive life entered: their establishment cost is not being charged.', v_noassume)));
    END IF;
    IF v_unalloc <> 0 THEN
        v_limits := v_limits || jsonb_build_array(jsonb_build_object('code', 'Unallocated', 'severity', 'info',
            'message', format('%s of shared cost is not allocated to a batch. It is in both views as a farm-level cost; it only affects batch figures.', ROUND(v_unalloc, 2))));
    END IF;
    IF v_unknownegg > 0 OR v_unattr > 0 THEN
        v_limits := v_limits || jsonb_build_array(jsonb_build_object('code', 'EggCostUnknown', 'severity', 'warning',
            'message', format('%s eggs sold have no recorded production cost (sold beyond recorded production). The egg inventory line counts them at no cost.',
                              v_unknownegg + v_unattr)));
    END IF;

    RETURN jsonb_build_object(
        'startDate', p_from, 'endDate', p_to,
        'standard', jsonb_build_object('revenue', ROUND(v_rev, 2), 'expenses', ROUND(v_exp, 2), 'profit', ROUND(v_std, 2), 'lines', v_lines,
                                       'basis', 'Standard P&L: revenue and expenses as recorded, under your cost-recognition settings.'),
        'advanced', jsonb_build_object(
            'basis', 'Advanced Farm Profitability: management analysis. Birds and eligible rearing costs are capitalised as flock establishment cost and charged over the productive life; feed and medication are costed when eaten; eggs carry their cost until sold.',
            'revenue', ROUND(v_rev, 2),
            'lines', jsonb_build_array(
                jsonb_build_object('key', 'Revenue', 'label', 'Revenue (as recorded)', 'amount', ROUND(v_rev, 2)),
                jsonb_build_object('key', 'Expenses', 'label', 'Expenses, without bird purchases and feed / medication stock entries', 'amount', ROUND(-(v_exp - v_bird - v_stock), 2)),
                jsonb_build_object('key', 'Eaten', 'label', 'Feed and medication eaten', 'amount', ROUND(-v_eaten, 2)),
                jsonb_build_object('key', 'Capitalised', 'label', 'Rearing costs capitalised into flock establishment', 'amount', ROUND(v_capital, 2)),
                jsonb_build_object('key', 'Historical', 'label', 'Costs from before VisibilityCore, entered for the analysis', 'amount', ROUND(-v_hist, 2)),
                jsonb_build_object('key', 'Charge', 'label', 'Flock establishment charge', 'amount', ROUND(-v_charge, 2)),
                jsonb_build_object('key', 'WriteOffs', 'label', 'Abnormal mortality and flock-closure write-offs', 'amount', ROUND(-v_wo, 2)),
                jsonb_build_object('key', 'Carrying', 'label', 'Carrying value of spent layers sold', 'amount', ROUND(-v_carry, 2)),
                jsonb_build_object('key', 'EggInventory', 'label', 'Increase in egg inventory at cost', 'amount', ROUND(v_invmove, 2))),
            'profit', ROUND(v_adv, 2)),
        'reconciliation', jsonb_build_array(
            jsonb_build_object('key', 'StandardProfit', 'label', 'Standard P&L profit', 'amount', ROUND(v_std, 2)),
            jsonb_build_object('key', 'BirdPurchases', 'label', 'Add back bird purchases expensed (birds are an establishment cost instead)', 'amount', ROUND(v_bird, 2)),
            jsonb_build_object('key', 'StockEntries', 'label', 'Add back feed / medication purchase or consumption entries', 'amount', ROUND(v_stock, 2)),
            jsonb_build_object('key', 'Eaten', 'label', 'Less feed and medication actually eaten', 'amount', ROUND(-v_eaten, 2)),
            jsonb_build_object('key', 'Capitalised', 'label', 'Add back rearing costs capitalised into flock establishment', 'amount', ROUND(v_capital, 2)),
            jsonb_build_object('key', 'Historical', 'label', 'Less costs from before VisibilityCore entered for this period (not in the Standard P&L)', 'amount', ROUND(-v_hist, 2)),
            jsonb_build_object('key', 'Charge', 'label', 'Less flock establishment charge', 'amount', ROUND(-v_charge, 2)),
            jsonb_build_object('key', 'WriteOffs', 'label', 'Less abnormal mortality and closure write-offs', 'amount', ROUND(-v_wo, 2)),
            jsonb_build_object('key', 'Carrying', 'label', 'Less carrying value of spent layers sold', 'amount', ROUND(-v_carry, 2)),
            jsonb_build_object('key', 'EggInventory', 'label', 'Add increase in egg inventory at cost', 'amount', ROUND(v_invmove, 2)),
            jsonb_build_object('key', 'AdvancedProfit', 'label', 'Advanced management profit', 'amount', ROUND(v_adv, 2))),
        'coverage', jsonb_build_object('analysed', v_part.analysed, 'batches', v_part.total),
        'rearingFlocks', v_rearing,
        'limitations', v_limits,
        'disclaimer', 'Management analysis only. It does not change the Standard P&L, cash or stock, and does not claim compliance with IFRS, IFRS for SMEs or US GAAP.');
END;
$function$;

-- ------------------------------------------------------------------ 2. closing analysis months
CREATE TABLE IF NOT EXISTS public.poultryadvcostperiods (
    periodid     serial PRIMARY KEY,
    farmid       text    NOT NULL,
    month        date    NOT NULL CHECK (month = date_trunc('month', month)::date),
    status       text    NOT NULL DEFAULT 'Closed' CHECK (status IN ('Closed', 'Reopened')),
    snapshot     jsonb   NOT NULL,                -- the comparison as it stood when closed
    closedby     text,
    closedat     timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reopenedby   text,
    reopenedat   timestamp,
    reopenreason text
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_poultryadvcostperiods_closed ON public.poultryadvcostperiods (farmid, month) WHERE status = 'Closed';

CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_isclosed(p_farmid text, p_day date)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM public.poultryadvcostperiods p
                   WHERE p.farmid = p_farmid AND p.status = 'Closed' AND p.month = date_trunc('month', p_day)::date);
$$;

-- Guard: no allocation decision and no assumption may be made, approved,
-- superseded or withdrawn for a closed month.
CREATE OR REPLACE FUNCTION public.trgpoultryadvcost_closedguard()
RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE
    v_row jsonb;
    v_day date;
BEGIN
    -- one function for both tables: read the row as JSON (decisions carry sourcedate, assumptions effectivefrom)
    v_row := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
    v_day := COALESCE(v_row ->> 'sourcedate', v_row ->> 'effectivefrom')::date;
    IF public.fnpoultryadvcost_isclosed(v_row ->> 'farmid', v_day) THEN
        RAISE EXCEPTION 'The analysis for % is closed. Reopen that month first (with a reason) to change it.', to_char(v_day, 'Mon YYYY');
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_poultryadvcostdecisions_closed ON public.poultryadvcostdecisions;
CREATE TRIGGER trg_poultryadvcostdecisions_closed BEFORE INSERT OR UPDATE OR DELETE ON public.poultryadvcostdecisions
    FOR EACH ROW EXECUTE FUNCTION public.trgpoultryadvcost_closedguard();
DROP TRIGGER IF EXISTS trg_poultryadvcostassumptions_closed ON public.poultryadvcostassumptions;
CREATE TRIGGER trg_poultryadvcostassumptions_closed BEFORE INSERT OR UPDATE OR DELETE ON public.poultryadvcostassumptions
    FOR EACH ROW EXECUTE FUNCTION public.trgpoultryadvcost_closedguard();

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_closemonth(p_farmid text, p_month date, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    v_m    date := date_trunc('month', p_month)::date;
    v_end  date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
    v_id   integer;
    v_open integer;
BEGIN
    IF NOT public.fnpoultryadvcost_isenabled(p_farmid) THEN RAISE EXCEPTION 'Advanced Flock Costing is not switched on for this company.'; END IF;
    IF v_end >= public.fncompany_businessdate(p_farmid) THEN RAISE EXCEPTION 'Only a month that has ended can be closed.'; END IF;
    IF public.fnpoultryadvcost_isclosed(p_farmid, v_m) THEN RAISE EXCEPTION 'That month is already closed.'; END IF;
    SELECT COUNT(*) INTO v_open FROM public.poultryadvcostdecisions d
    WHERE  d.farmid = p_farmid AND d.status = 'Suggested' AND d.sourcedate BETWEEN v_m AND v_end;
    IF v_open > 0 THEN
        RAISE EXCEPTION '% suggestion(s) for that month are still waiting for review. Approve or reject them first.', v_open;
    END IF;
    INSERT INTO public.poultryadvcostperiods (farmid, month, snapshot, closedby)
    VALUES (p_farmid, v_m, public.sppoultryadvcost_comparejson(p_farmid, v_m, v_end)
                           || jsonb_build_object('batchProfit', public.sppoultryadvcost_batchprofitjson(p_farmid, v_m, v_end)), p_by)
    RETURNING periodid INTO v_id;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby)
    VALUES (p_farmid, 'Period', v_id, 'Close', p_by);
    RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_reopenmonth(p_farmid text, p_month date, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE v_id integer;
BEGIN
    IF btrim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'Give a reason for reopening a closed month.'; END IF;
    UPDATE public.poultryadvcostperiods SET status = 'Reopened', reopenedby = p_by, reopenedat = now() AT TIME ZONE 'utc', reopenreason = btrim(p_reason)
    WHERE  farmid = p_farmid AND month = date_trunc('month', p_month)::date AND status = 'Closed'
    RETURNING periodid INTO v_id;
    IF v_id IS NULL THEN RAISE EXCEPTION 'That month is not closed.'; END IF;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason)
    VALUES (p_farmid, 'Period', v_id, 'Reopen', p_by, btrim(p_reason));
END;
$function$;

-- Closed months with the figures as closed, and whether today's records still give the same profit.
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_periodsjson(p_farmid text)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE v jsonb;
BEGIN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'periodId', p.periodid, 'month', p.month, 'status', p.status,
               'closedBy', p.closedby, 'closedAt', p.closedat, 'reopenedBy', p.reopenedby, 'reopenedAt', p.reopenedat, 'reopenReason', p.reopenreason,
               'standardProfit', p.snapshot -> 'standard' -> 'profit', 'advancedProfit', p.snapshot -> 'advanced' -> 'profit',
               'currentAdvancedProfit', CASE WHEN p.status = 'Closed'
                    THEN public.sppoultryadvcost_comparejson(p_farmid, p.month, (p.month + interval '1 month - 1 day')::date) -> 'advanced' -> 'profit' END)
           ORDER BY p.month DESC, p.periodid DESC), '[]'::jsonb)
    INTO v
    FROM (SELECT * FROM public.poultryadvcostperiods x WHERE x.farmid = p_farmid ORDER BY x.month DESC LIMIT 24) p;
    RETURN v;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_periodsnapshot(p_farmid text, p_periodid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT p.snapshot || jsonb_build_object('periodId', p.periodid, 'month', p.month, 'status', p.status, 'closedBy', p.closedby, 'closedAt', p.closedat)
    FROM   public.poultryadvcostperiods p WHERE p.farmid = p_farmid AND p.periodid = p_periodid;
$$;

COMMIT;
