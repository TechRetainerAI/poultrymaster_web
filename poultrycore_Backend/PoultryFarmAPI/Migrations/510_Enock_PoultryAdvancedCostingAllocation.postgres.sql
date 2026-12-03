-- =============================================================================
-- 510_Enock_PoultryAdvancedCostingAllocation
-- Advanced Flock Costing -- Phase 2: intelligent shared-cost allocation.
-- (requires 509)
--
-- Adds, all analytical (nothing here writes a business row):
--   1. Stage weights on the settings: how much a rearing bird-day counts
--      against a laying bird-day when shared costs are split by bird-days.
--      FARMER-DEFINED, default 1 : 1 -- the app ships no feed-requirement
--      tables (no hardcoded poultry advice), so a mixed-age split by equal
--      bird-days is labelled as such and the farmer can weight it.
--   2. poultryadvcoststaffassignments  effective-dated "this person works X% on
--      batch B (flock F)". Payroll is split by it as user-defined attribution.
--   3. poultryadvcostrules  per-category allocation rules (method, optional
--      fixed split, auto-apply). Used by Automatic mode, and to change the
--      default suggestion method in Assisted mode.
--   4. fnpoultryadvcost_birddays      live bird-days per flock in a window,
--      split into rearing and laying days.
--   5. fnpoultryadvcost_suggest       an explainable, deterministic suggestion
--      for ONE source cost (never a guess: no evidence = no suggestion).
--   6. sppoultryadvcost_generate      suggestions (or, under an auto-apply
--      rule in Automatic mode, approved allocations) for every unallocated
--      cost in a period. Idempotent: a cost that already has a pending or a
--      live decision is skipped.
--
-- Allocation evidence by category (spec Part F; most specific evidence first):
--   FeedExpense (feed bought straight to expense)  -> feed kg recorded on each
--                       batch's production records in the window (actual use).
--                       No feed kg recorded -> no suggestion (Test 8).
--   Veterinary       -> birds in the flocks that were actually treated in the
--                       window (campaign doses, medication lines, health
--                       records). Nobody treated -> no suggestion.
--   Labour (payroll) -> each person's gross pay on the run x their batch
--                       assignment %. Unassigned pay stays unallocated.
--   Labour (other), Utilities, Overhead, Depreciation
--                    -> weighted live bird-days in the window.
--   Packaging        -> saleable eggs per batch in the window.
-- The window is the calendar month the cost is dated in.
--
-- Shares are worked out over EVERY batch that benefited, and only the
-- participating batches receive a line: a non-participating batch's share is
-- left unallocated at farm level instead of being loaded onto the others.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ 1. settings: stage weights
ALTER TABLE public.poultryadvcostsettings
    ADD COLUMN IF NOT EXISTS rearingweight numeric(6,3) NOT NULL DEFAULT 1 CHECK (rearingweight >= 0),
    ADD COLUMN IF NOT EXISTS layingweight  numeric(6,3) NOT NULL DEFAULT 1 CHECK (layingweight  >= 0);

CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_settingsjson(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'enabled',            COALESCE(s.enabled, false),
        'allocationMode',     COALESCE(s.allocationmode, 'Assisted'),
        'participationScope', COALESCE(s.participationscope, 'AllBatches'),
        'newBatchesDefault',  COALESCE(s.newbatchesdefault, true),
        'mortalityPolicy',    COALESCE(s.mortalitypolicy, 'AbsorbNormalWriteOffExcess'),
        'amortisationMethod', COALESCE(s.amortisationmethod, 'StraightLine'),
        'rearingWeight',      COALESCE(s.rearingweight, 1),
        'layingWeight',       COALESCE(s.layingweight, 1),
        'enabledAt',          s.enabledat,
        'enabledBy',          s.enabledby,
        'version',            COALESCE(s.version, 0),
        'updatedBy',          s.updatedby,
        'updatedAt',          s.updatedat,
        'isDefault',          s.farmid IS NULL)
    FROM (SELECT 1) one
    LEFT JOIN public.poultryadvcostsettings s ON s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_settingssave(p_farmid text, p_settings jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_before  jsonb := public.fnpoultryadvcost_settingsjson(p_farmid);
    v_after   jsonb;
    v_enabled boolean := COALESCE((p_settings ->> 'enabled')::boolean, (v_before ->> 'enabled')::boolean, false);
    v_mode    text := COALESCE(p_settings ->> 'allocationMode', v_before ->> 'allocationMode');
    v_scope   text := COALESCE(p_settings ->> 'participationScope', v_before ->> 'participationScope');
    v_mort    text := COALESCE(p_settings ->> 'mortalityPolicy', v_before ->> 'mortalityPolicy');
    v_amort   text := COALESCE(p_settings ->> 'amortisationMethod', v_before ->> 'amortisationMethod');
    v_rw      numeric := COALESCE(NULLIF(p_settings ->> 'rearingWeight', '')::numeric, (v_before ->> 'rearingWeight')::numeric, 1);
    v_lw      numeric := COALESCE(NULLIF(p_settings ->> 'layingWeight', '')::numeric, (v_before ->> 'layingWeight')::numeric, 1);
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.farms f WHERE f.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Company not found.';
    END IF;
    IF v_mode NOT IN ('Manual', 'Assisted', 'Automatic') THEN RAISE EXCEPTION 'Unknown allocation mode.'; END IF;
    IF v_scope NOT IN ('AllBatches', 'SelectedBatches') THEN RAISE EXCEPTION 'Unknown batch participation choice.'; END IF;
    IF v_mort NOT IN ('AbsorbNormalWriteOffExcess', 'WriteOffAll', 'AbsorbAll') THEN RAISE EXCEPTION 'Unknown mortality policy.'; END IF;
    IF v_amort NOT IN ('StraightLine', 'Production') THEN RAISE EXCEPTION 'Unknown flock-cost allocation method.'; END IF;
    IF v_rw < 0 OR v_lw < 0 OR v_rw > 100 OR v_lw > 100 THEN RAISE EXCEPTION 'Stage weights must be between 0 and 100.'; END IF;
    IF v_rw = 0 AND v_lw = 0 THEN RAISE EXCEPTION 'At least one stage weight must be above zero.'; END IF;

    INSERT INTO public.poultryadvcostsettings AS s (
        farmid, enabled, allocationmode, participationscope, newbatchesdefault, mortalitypolicy, amortisationmethod,
        rearingweight, layingweight, enabledat, enabledby, version, updatedby, updatedat)
    VALUES (p_farmid, v_enabled, v_mode, v_scope,
            COALESCE((p_settings ->> 'newBatchesDefault')::boolean, (v_before ->> 'newBatchesDefault')::boolean, true),
            v_mort, v_amort, v_rw, v_lw,
            CASE WHEN v_enabled THEN now() AT TIME ZONE 'utc' END, CASE WHEN v_enabled THEN p_by END,
            1, p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE SET
        enabled = EXCLUDED.enabled, allocationmode = EXCLUDED.allocationmode,
        participationscope = EXCLUDED.participationscope, newbatchesdefault = EXCLUDED.newbatchesdefault,
        mortalitypolicy = EXCLUDED.mortalitypolicy, amortisationmethod = EXCLUDED.amortisationmethod,
        rearingweight = EXCLUDED.rearingweight, layingweight = EXCLUDED.layingweight,
        enabledat = COALESCE(s.enabledat, EXCLUDED.enabledat),
        enabledby = COALESCE(s.enabledby, EXCLUDED.enabledby),
        version = s.version + 1, updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;

    v_after := public.fnpoultryadvcost_settingsjson(p_farmid);
    INSERT INTO public.poultryadvcostaudit (farmid, kind, action, changedby, beforejson, afterjson)
    VALUES (p_farmid, 'Settings', 'Save', p_by, v_before, v_after);
    RETURN v_after;
END;
$function$;

-- decisions may now also record these methods
ALTER TABLE public.poultryadvcostdecisions DROP CONSTRAINT IF EXISTS poultryadvcostdecisions_method_check;
ALTER TABLE public.poultryadvcostdecisions ADD CONSTRAINT poultryadvcostdecisions_method_check
    CHECK (method IN ('Manual', 'Percentage', 'Amount', 'Quantity', 'BirdDays', 'WeightedBirdDays', 'FeedKg',
                      'TreatedBirds', 'SaleableEggs', 'StaffAssignment', 'FixedPercent', 'Rule', 'SingleEligibleBatch'));

-- ------------------------------------------------------------------ 2. staff assignments
CREATE TABLE IF NOT EXISTS public.poultryadvcoststaffassignments (
    assignmentid    serial PRIMARY KEY,
    farmid          text    NOT NULL,
    poultrystaffid  integer NOT NULL,
    batchid         integer NOT NULL,
    flockid         integer,
    pct             numeric(6,2) NOT NULL CHECK (pct > 0 AND pct <= 100),
    effectivefrom   date    NOT NULL,
    effectiveto     date,
    notes           text,
    createdby       text,
    createdat       timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    endedby         text,
    endedat         timestamp,
    CHECK (effectiveto IS NULL OR effectiveto >= effectivefrom)
);
CREATE INDEX IF NOT EXISTS ix_poultryadvcoststaff_farm ON public.poultryadvcoststaffassignments (farmid, poultrystaffid, effectivefrom);

-- ------------------------------------------------------------------ 3. rules
CREATE TABLE IF NOT EXISTS public.poultryadvcostrules (
    ruleid          serial PRIMARY KEY,
    farmid          text    NOT NULL,
    name            text    NOT NULL,
    costcategory    text    NOT NULL CHECK (costcategory IN ('Labour', 'Utilities', 'Overhead', 'Veterinary', 'FeedExpense', 'Packaging', 'Depreciation')),
    method          text    NOT NULL CHECK (method IN ('BirdDays', 'WeightedBirdDays', 'FeedKg', 'TreatedBirds', 'SaleableEggs', 'StaffAssignment', 'FixedPercent')),
    fixedsplit      jsonb,                       -- FixedPercent: [{batchId, pct}]
    autoapply       boolean NOT NULL DEFAULT false,
    effectivefrom   date    NOT NULL,
    effectiveto     date,
    status          text    NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Retired')),
    version         integer NOT NULL DEFAULT 1,
    notes           text,
    createdby       text,
    createdat       timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    retiredby       text,
    retiredat       timestamp,
    CHECK (effectiveto IS NULL OR effectiveto >= effectivefrom),
    CHECK (method <> 'FixedPercent' OR jsonb_typeof(fixedsplit) = 'array')
);
CREATE INDEX IF NOT EXISTS ix_poultryadvcostrules_farm ON public.poultryadvcostrules (farmid, costcategory, status);

-- The active rule for a category on a date (latest start wins).
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_rulefor(p_farmid text, p_category text, p_date date)
RETURNS public.poultryadvcostrules LANGUAGE sql STABLE AS $$
    SELECT r.* FROM public.poultryadvcostrules r
    WHERE  r.farmid = p_farmid AND r.status = 'Active' AND r.costcategory = p_category
      AND  r.effectivefrom <= p_date AND (r.effectiveto IS NULL OR r.effectiveto >= p_date)
    ORDER  BY r.effectivefrom DESC, r.ruleid DESC LIMIT 1;
$$;

-- ------------------------------------------------------------------ 4. bird-days
-- Per flock in [from, to]: days alive in the window, split at the laying
-- start, times the average of the live birds at the two ends of its time in
-- the window (fnflock_birdpositionasof: mortality, sales, culls and
-- adjustments all move it). Flocks not yet arrived or deleted have none.
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_birddays(p_farmid text, p_from date, p_to date)
RETURNS TABLE (flockid integer, batchid integer, daysinwindow integer, rearingdays integer, layingdays integer,
               birdsatstart integer, birdsatend integer, avgbirds numeric, rearingbirddays numeric, layingbirddays numeric)
LANGUAGE sql STABLE AS $$
    WITH fl AS (
        SELECT f.flockid, f.batchid,
               GREATEST(p_from, f.startdate) AS s,
               LEAST(p_to, COALESCE(f.closeddate, p_to)) AS e,
               l.layingstartdate AS ls
        FROM   public.flock f
        JOIN   public.fnpoultryadvcost_layingstart(p_farmid) l ON l.flockid = f.flockid
        WHERE  f.farmid = p_farmid AND NOT COALESCE(f.isdeleted, false) AND COALESCE(f.hasarrived, true)
          AND  f.startdate <= p_to AND (f.closeddate IS NULL OR f.closeddate >= p_from)
    ),
    d AS (
        SELECT fl.*, (fl.e - fl.s + 1) AS days,
               CASE WHEN fl.ls IS NULL OR fl.ls > fl.e THEN 0
                    ELSE fl.e - GREATEST(fl.s, fl.ls) + 1 END AS lay,
               a.currentlivebirds AS b0, z.currentlivebirds AS b1
        FROM   fl
        LEFT   JOIN LATERAL public.fnflock_birdpositionasof(p_farmid, fl.flockid, fl.s) a ON true
        LEFT   JOIN LATERAL public.fnflock_birdpositionasof(p_farmid, fl.flockid, fl.e) z ON true
        WHERE  fl.e >= fl.s
    )
    SELECT d.flockid, d.batchid, d.days, d.days - d.lay, d.lay,
           GREATEST(COALESCE(d.b0, 0), 0), GREATEST(COALESCE(d.b1, 0), 0),
           (GREATEST(COALESCE(d.b0, 0), 0) + GREATEST(COALESCE(d.b1, 0), 0)) / 2.0,
           (GREATEST(COALESCE(d.b0, 0), 0) + GREATEST(COALESCE(d.b1, 0), 0)) / 2.0 * (d.days - d.lay),
           (GREATEST(COALESCE(d.b0, 0), 0) + GREATEST(COALESCE(d.b1, 0), 0)) / 2.0 * d.lay
    FROM d;
$$;

-- ------------------------------------------------------------------ 5. one suggestion
-- Returns {method, attribution, ruleId, window, basisLabel, explanation,
--          measures:[{batchId, batchCode, measure, share, participates}],
--          lines:[{batchId, amount, pct, measure}], unallocated, noBasisReason}
-- or {noBasisReason} when there is no defensible evidence.
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_suggest(p_farmid text, p_sourcetype text, p_sourceid integer, p_sourcelineid integer)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    src        record;
    s          record;
    rule       public.poultryadvcostrules;
    v_from     date;
    v_to       date;
    v_method   text;
    v_attr     text := 'SystemEstimated';
    v_unit     text;
    v_label    text;
    v_measures jsonb;
    v_total    numeric;
    v_given    numeric := 0;
    v_lines    jsonb := '[]'::jsonb;
    v_out      jsonb := '[]'::jsonb;
    v_share    numeric;
    v_n        integer;
    v_i        integer := 0;
    v_mixed    boolean := false;
    m          jsonb;
    v_payroll  boolean := false;
    v_amount   numeric;
BEGIN
    SELECT x.* INTO src FROM public.fnpoultryadvcost_source(p_farmid, p_sourcetype, p_sourceid, COALESCE(p_sourcelineid, 0)) x;
    IF NOT FOUND THEN RETURN jsonb_build_object('noBasisReason', 'That cost was not found in this company.'); END IF;
    IF NOT src.eligible THEN RETURN jsonb_build_object('noBasisReason', src.exclusionreason); END IF;
    IF src.directbatchid IS NOT NULL THEN
        RETURN jsonb_build_object('noBasisReason', 'This cost is already recorded against a batch; it needs no allocation.');
    END IF;
    v_amount := src.amount;

    SELECT * INTO s FROM public.poultryadvcostsettings WHERE farmid = p_farmid;
    v_from := date_trunc('month', src.sourcedate)::date;
    v_to   := (date_trunc('month', src.sourcedate) + interval '1 month - 1 day')::date;
    rule   := public.fnpoultryadvcost_rulefor(p_farmid, src.costcategory, src.sourcedate);
    v_payroll := p_sourcetype = 'Expense' AND EXISTS (
        SELECT 1 FROM public.expense e WHERE e.expenseid = p_sourceid AND e.sourcetype = 'Payroll');

    v_method := COALESCE(rule.method, CASE
        WHEN src.costcategory = 'FeedExpense' THEN 'FeedKg'
        WHEN src.costcategory = 'Veterinary'  THEN 'TreatedBirds'
        WHEN src.costcategory = 'Packaging'   THEN 'SaleableEggs'
        WHEN src.costcategory = 'Labour' AND v_payroll THEN 'StaffAssignment'
        ELSE 'WeightedBirdDays' END);
    IF rule.method = 'FixedPercent' OR v_method = 'StaffAssignment' THEN v_attr := 'UserDefined'; END IF;

    -- ---- the measure of each batch over the window
    IF v_method IN ('BirdDays', 'WeightedBirdDays') THEN
        v_unit := 'bird-days';
        SELECT jsonb_agg(jsonb_build_object('batchId', x.batchid, 'measure', x.m,
                                            'rearing', x.r, 'laying', x.l) ORDER BY x.batchid),
               bool_or(x.r > 0) AND bool_or(x.l > 0)
        INTO   v_measures, v_mixed
        FROM (
            SELECT bd.batchid,
                   ROUND(SUM(CASE WHEN v_method = 'BirdDays' THEN bd.rearingbirddays + bd.layingbirddays
                                  ELSE bd.rearingbirddays * COALESCE(s.rearingweight, 1) + bd.layingbirddays * COALESCE(s.layingweight, 1) END), 3) AS m,
                   ROUND(SUM(bd.rearingbirddays), 1) AS r, ROUND(SUM(bd.layingbirddays), 1) AS l
            FROM   public.fnpoultryadvcost_birddays(p_farmid, v_from, v_to) bd
            GROUP  BY bd.batchid
        ) x WHERE x.m > 0;
        v_label := CASE WHEN v_method = 'BirdDays' THEN 'live bird-days' ELSE 'weighted live bird-days' END;
    ELSIF v_method = 'FeedKg' THEN
        v_unit := 'kg of feed';
        SELECT jsonb_agg(jsonb_build_object('batchId', x.batchid, 'measure', x.m) ORDER BY x.batchid) INTO v_measures
        FROM (SELECT f.batchid, ROUND(SUM(COALESCE(r.feedkg, 0)), 3) AS m
              FROM public.productionrecords r JOIN public.flock f ON f.flockid = r.flockid AND f.farmid = p_farmid
              WHERE r.farmid = p_farmid AND r.date >= v_from AND r.date < v_to + 1
              GROUP BY f.batchid) x WHERE x.m > 0;
        v_label := 'feed recorded as eaten (kg)';
    ELSIF v_method = 'TreatedBirds' THEN
        v_unit := 'treated birds';
        SELECT jsonb_agg(jsonb_build_object('batchId', x.batchid, 'measure', x.m) ORDER BY x.batchid) INTO v_measures
        FROM (
            SELECT t.batchid, SUM(t.birds) AS m FROM (
                -- one treatment event per flock and day, whatever recorded it
                SELECT DISTINCT ON (ev.flockid, ev.d) f.batchid, ev.flockid, ev.d,
                       COALESCE(NULLIF(ev.birds, 0), p.currentlivebirds, 0) AS birds
                FROM (
                    SELECT pl.flockid, r.date::date AS d, pl.birds
                    FROM   public.poultrytreatmentcampaignpostlines pl
                    JOIN   public.productionrecords r ON r.id = pl.productionrecordid
                    WHERE  pl.farmid = p_farmid AND r.date >= v_from AND r.date < v_to + 1
                    UNION ALL
                    SELECT r.flockid, r.date::date, r.noofbirdsleft
                    FROM   public.productionrecordmedications m JOIN public.productionrecords r ON r.id = m.productionrecordid
                    WHERE  r.farmid = p_farmid AND r.date >= v_from AND r.date < v_to + 1
                    UNION ALL
                    SELECT h.flockid, h.recorddate::date, NULL::integer
                    FROM   public.healthrecord h
                    WHERE  h.farmid = p_farmid AND h.flockid IS NOT NULL AND h.recorddate >= v_from AND h.recorddate < v_to + 1
                      AND  (btrim(COALESCE(h.vaccination, '')) <> '' OR btrim(COALESCE(h.medication, '')) <> '')
                ) ev
                JOIN public.flock f ON f.flockid = ev.flockid AND f.farmid = p_farmid
                LEFT JOIN LATERAL public.fnflock_birdpositionasof(p_farmid, ev.flockid, ev.d) p ON ev.birds IS NULL OR ev.birds = 0
                ORDER BY ev.flockid, ev.d, ev.birds DESC NULLS LAST
            ) t GROUP BY t.batchid
        ) x WHERE x.m > 0;
        v_label := 'birds in the flocks treated';
    ELSIF v_method = 'SaleableEggs' THEN
        v_unit := 'saleable eggs';
        SELECT jsonb_agg(jsonb_build_object('batchId', x.batchid, 'measure', x.m) ORDER BY x.batchid) INTO v_measures
        FROM (SELECT f.batchid, SUM(GREATEST(COALESCE(r.totalproduction, 0) - COALESCE(r.brokeneggs, 0) - COALESCE(r.meatyeggs, 0)
                                         - COALESCE(r.softeggs, 0) - COALESCE(r.losteggs, 0), 0)) AS m
              FROM public.productionrecords r JOIN public.flock f ON f.flockid = r.flockid AND f.farmid = p_farmid
              WHERE r.farmid = p_farmid AND r.date >= v_from AND r.date < v_to + 1
              GROUP BY f.batchid) x WHERE x.m > 0;
        v_label := 'saleable eggs produced';
    ELSIF v_method = 'StaffAssignment' THEN
        v_unit := 'assigned pay';
        IF NOT v_payroll THEN
            RETURN jsonb_build_object('noBasisReason', 'Staff assignments split payroll runs only; this is not a payroll cost.');
        END IF;
        -- each person's gross share of the run, times their assignment % on
        -- the run's end date; what is not assigned stays unallocated
        SELECT jsonb_agg(jsonb_build_object('batchId', x.batchid, 'measure', x.m) ORDER BY x.batchid) INTO v_measures
        FROM (
            SELECT a.batchid, ROUND(SUM(g.gross * a.pct / 100.0), 2) AS m
            FROM   public.expense e
            JOIN   public.poultrypayrollruns pr ON pr.poultrypayrollrunid = e.sourceid AND pr.farmid = p_farmid
            JOIN   LATERAL (SELECT i.poultrystaffid,
                                   COALESCE(i.basicpay, 0) + COALESCE(i.dailywage, 0) + COALESCE(i.commission, 0) + COALESCE(i.bonus, 0) AS gross
                            FROM public.poultrypayrollitems i WHERE i.poultrypayrollrunid = pr.poultrypayrollrunid) g ON true
            JOIN   public.poultryadvcoststaffassignments a
                   ON a.farmid = p_farmid AND a.poultrystaffid = g.poultrystaffid
                  AND a.effectivefrom <= COALESCE(pr.periodend, pr.paydate) AND (a.effectiveto IS NULL OR a.effectiveto >= COALESCE(pr.periodend, pr.paydate))
            WHERE  e.expenseid = p_sourceid
            GROUP  BY a.batchid
        ) x WHERE x.m > 0;
        -- the total is the whole run's gross, so unassigned pay is left over
        SELECT SUM(COALESCE(i.basicpay, 0) + COALESCE(i.dailywage, 0) + COALESCE(i.commission, 0) + COALESCE(i.bonus, 0)) INTO v_total
        FROM   public.expense e
        JOIN   public.poultrypayrollitems i ON i.poultrypayrollrunid = e.sourceid
        WHERE  e.expenseid = p_sourceid;
        v_label := 'staff pay x batch assignment %';
    ELSIF v_method = 'FixedPercent' THEN
        v_unit := '%';
        SELECT jsonb_agg(jsonb_build_object('batchId', (x ->> 'batchId')::integer, 'measure', (x ->> 'pct')::numeric) ORDER BY (x ->> 'batchId')::integer)
        INTO   v_measures
        FROM   jsonb_array_elements(rule.fixedsplit) x
        JOIN   public.mainflockbatch b ON b.batchid = (x ->> 'batchId')::integer AND b.farmid = p_farmid
        WHERE  COALESCE((x ->> 'pct')::numeric, 0) > 0;
        v_total := 100;
        v_label := format('fixed split from rule "%s"', rule.name);
    END IF;

    IF v_measures IS NULL OR jsonb_array_length(v_measures) = 0 THEN
        RETURN jsonb_build_object('method', v_method, 'window', jsonb_build_object('from', v_from, 'to', v_to),
            'noBasisReason', CASE v_method
                WHEN 'FeedKg'          THEN 'No feed was recorded as eaten by any batch that month, so there is no evidence of who used this feed. Allocate it by hand or keep it at farm level.'
                WHEN 'TreatedBirds'    THEN 'No flock has a treatment, medication or vaccination record that month, so it is not known who received this. Allocate it by hand or keep it at farm level.'
                WHEN 'SaleableEggs'    THEN 'No eggs were recorded that month.'
                WHEN 'StaffAssignment' THEN 'None of the people on this payroll run are assigned to a batch. Add staff assignments, or allocate by hand.'
                WHEN 'FixedPercent'    THEN 'The rule''s split names no batch of this company.'
                ELSE 'No live birds were on the farm that month.' END);
    END IF;

    IF v_total IS NULL THEN
        SELECT SUM((x ->> 'measure')::numeric) INTO v_total FROM jsonb_array_elements(v_measures) x;
    END IF;
    IF v_total <= 0 THEN RETURN jsonb_build_object('noBasisReason', 'Nothing to split by.'); END IF;

    -- ---- shares: exact to the cent, the last batch takes the rounding (only
    -- when everything is shared out); non-participating batches get no line
    v_n := jsonb_array_length(v_measures);
    FOR m IN SELECT x FROM jsonb_array_elements(v_measures) x LOOP
        v_i := v_i + 1;
        IF v_i = v_n AND v_total = (SELECT SUM((y ->> 'measure')::numeric) FROM jsonb_array_elements(v_measures) y) THEN
            v_share := ROUND(v_amount - v_given, 2);
        ELSE
            v_share := ROUND(v_amount * (m ->> 'measure')::numeric / v_total, 2);
        END IF;
        v_given := v_given + v_share;
        v_out := v_out || jsonb_build_array(m || jsonb_build_object(
            'batchCode', (SELECT b.batchcode FROM public.mainflockbatch b WHERE b.batchid = (m ->> 'batchId')::integer),
            'share', v_share,
            'pct', ROUND((m ->> 'measure')::numeric * 100 / v_total, 4),
            'participates', (SELECT p.participates FROM public.fnpoultryadvcost_batchparticipation(p_farmid) p WHERE p.batchid = (m ->> 'batchId')::integer)));
    END LOOP;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('batchId', (x ->> 'batchId')::integer, 'amount', (x ->> 'share')::numeric,
                                                 'pct', (x ->> 'pct')::numeric, 'measure', (x ->> 'measure')::numeric, 'unit', v_unit)), '[]'::jsonb)
    INTO   v_lines
    FROM   jsonb_array_elements(v_out) x
    WHERE  COALESCE((x ->> 'participates')::boolean, false) AND (x ->> 'share')::numeric <> 0;

    RETURN jsonb_build_object(
        'method', v_method, 'attribution', v_attr, 'ruleId', rule.ruleid, 'ruleVersion', rule.version, 'autoApply', COALESCE(rule.autoapply, false),
        'window', jsonb_build_object('from', v_from, 'to', v_to),
        'unit', v_unit, 'basisLabel', v_label, 'total', v_total, 'measures', v_out, 'lines', v_lines,
        'allocated', (SELECT COALESCE(SUM((l ->> 'amount')::numeric), 0) FROM jsonb_array_elements(v_lines) l),
        'unallocated', v_amount - (SELECT COALESCE(SUM((l ->> 'amount')::numeric), 0) FROM jsonb_array_elements(v_lines) l),
        'warnings', to_jsonb(ARRAY_REMOVE(ARRAY[
            CASE WHEN v_mixed AND COALESCE(s.rearingweight, 1) = COALESCE(s.layingweight, 1)
                 THEN 'Rearing and laying birds are counted equally here. If they use this resource differently, set stage weights in Settings or adjust the split.' END,
            CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x WHERE (x ->> 'participates')::boolean IS FALSE)
                 THEN 'Part of this cost belongs to batches that are not analysed; that part stays unallocated at farm level.' END,
            CASE WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(v_out) x WHERE x ->> 'participates' IS NULL)
                 THEN 'Part of this cost belongs to flocks whose batch no longer exists (reversed or deleted); that part stays unallocated at farm level.' END,
            CASE WHEN v_method = 'StaffAssignment' AND v_given < v_amount - 0.005
                 THEN 'Pay of people with no batch assignment stays unallocated.' END,
            CASE WHEN jsonb_array_length(v_out) = 1 AND v_method NOT IN ('FixedPercent', 'StaffAssignment')
                 THEN 'Only one batch had activity that month. Check that this cost really was for it.' END
        ], NULL)),
        'explanation', format('%s of %s split by %s from %s to %s.', 'The cost', v_amount, v_label, v_from, v_to));
END;
$function$;

-- ------------------------------------------------------------------ 6. generate for a period
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_generate(p_farmid text, p_startdate date, p_enddate date, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_mode     text;
    r          record;
    v_sug      jsonb;
    v_auto     boolean;
    v_suggested integer := 0;
    v_approved  integer := 0;
    v_nobasis   integer := 0;
    v_skipped   integer := 0;
BEGIN
    IF NOT public.fnpoultryadvcost_isenabled(p_farmid) THEN
        RAISE EXCEPTION 'Advanced Flock Costing is not switched on for this company.';
    END IF;
    SELECT allocationmode INTO v_mode FROM public.poultryadvcostsettings WHERE farmid = p_farmid;
    IF v_mode = 'Manual' THEN
        RAISE EXCEPTION 'Allocation is set to Manual: the system makes no suggestions. Change it in Settings, or allocate by hand.';
    END IF;
    IF p_enddate - p_startdate > 400 THEN RAISE EXCEPTION 'Generate suggestions for a year or less at a time.'; END IF;

    FOR r IN
        SELECT s.* FROM public.fnpoultryadvcost_sources(p_farmid, p_startdate, p_enddate) s
        WHERE  s.eligible AND s.attributionstatus IN ('Unallocated', 'NeedsReview') AND s.pendingdecisionid IS NULL
        ORDER  BY s.sourcedate, s.sourcetype, s.sourceid
    LOOP
        v_sug := public.fnpoultryadvcost_suggest(p_farmid, r.sourcetype, r.sourceid, r.sourcelineid);
        IF v_sug ? 'noBasisReason' OR jsonb_array_length(COALESCE(v_sug -> 'lines', '[]'::jsonb)) = 0 THEN
            v_nobasis := v_nobasis + 1;
            CONTINUE;
        END IF;
        -- an approved split is never replaced silently: a changed source asks a person
        v_auto := v_mode = 'Automatic' AND COALESCE((v_sug ->> 'autoApply')::boolean, false) AND r.attributionstatus <> 'NeedsReview';
        PERFORM public.sppoultryadvcost_decisionsave(
            p_farmid, r.sourcetype, r.sourceid, r.sourcelineid, 'Allocate',
            v_sug ->> 'method',
            v_sug ->> 'attribution', v_sug -> 'lines', v_sug - 'lines', NULL, v_auto, p_by);
        IF v_auto THEN v_approved := v_approved + 1; ELSE v_suggested := v_suggested + 1; END IF;
    END LOOP;

    INSERT INTO public.poultryadvcostaudit (farmid, kind, action, changedby, afterjson)
    VALUES (p_farmid, 'Generate', 'Run', p_by, jsonb_build_object('from', p_startdate, 'to', p_enddate,
            'suggested', v_suggested, 'autoApproved', v_approved, 'noBasis', v_nobasis));
    RETURN jsonb_build_object('suggested', v_suggested, 'autoApproved', v_approved, 'noBasis', v_nobasis);
END;
$function$;

-- Approve several pending suggestions at once (each re-checked).
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_approvemany(p_farmid text, p_decisionids integer[], p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_id integer;
    v_ok integer := 0;
    v_failed jsonb := '[]'::jsonb;
BEGIN
    FOREACH v_id IN ARRAY COALESCE(p_decisionids, ARRAY[]::integer[]) LOOP
        BEGIN
            PERFORM public.sppoultryadvcost_decisionreview(p_farmid, v_id, true, NULL, p_by);
            v_ok := v_ok + 1;
        EXCEPTION WHEN raise_exception THEN
            v_failed := v_failed || jsonb_build_array(jsonb_build_object('decisionId', v_id, 'message', SQLERRM));
        END;
    END LOOP;
    RETURN jsonb_build_object('approved', v_ok, 'failed', v_failed);
END;
$function$;

-- ------------------------------------------------------------------ staff assignment writers / readers
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_staffassign(
    p_farmid text, p_staffid integer, p_batchid integer, p_flockid integer, p_pct numeric,
    p_from date, p_to date, p_notes text, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    v_id    integer;
    v_total numeric;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.poultrystaff st WHERE st.poultrystaffid = p_staffid AND st.farmid = p_farmid AND NOT COALESCE(st.isdeleted, false)) THEN
        RAISE EXCEPTION 'Staff member not found in this company.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.mainflockbatch b WHERE b.batchid = p_batchid AND b.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Batch not found in this company.';
    END IF;
    IF p_flockid IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.flock f WHERE f.flockid = p_flockid AND f.farmid = p_farmid AND f.batchid = p_batchid) THEN
        RAISE EXCEPTION 'That flock is not part of the chosen batch.';
    END IF;
    IF COALESCE(p_pct, 0) <= 0 OR p_pct > 100 THEN RAISE EXCEPTION 'Enter a share between 0 and 100%%.'; END IF;
    IF p_from IS NULL THEN RAISE EXCEPTION 'Choose the date the assignment starts.'; END IF;
    IF p_to IS NOT NULL AND p_to < p_from THEN RAISE EXCEPTION 'The assignment must end on or after it starts.'; END IF;

    -- no day may carry more than 100% of one person
    SELECT COALESCE(MAX(t.total), 0) INTO v_total FROM (
        SELECT d.day, SUM(a.pct) AS total
        FROM   generate_series(p_from, COALESCE(p_to, p_from + 3650), interval '1 day') d(day)
        JOIN   public.poultryadvcoststaffassignments a
               ON a.farmid = p_farmid AND a.poultrystaffid = p_staffid
              AND a.effectivefrom <= d.day AND (a.effectiveto IS NULL OR a.effectiveto >= d.day)
        GROUP  BY d.day) t;
    IF v_total + p_pct > 100.0001 THEN
        RAISE EXCEPTION 'This person would be assigned more than 100%% on some days (already % %%). End or reduce an existing assignment first.', v_total;
    END IF;

    INSERT INTO public.poultryadvcoststaffassignments (farmid, poultrystaffid, batchid, flockid, pct, effectivefrom, effectiveto, notes, createdby)
    VALUES (p_farmid, p_staffid, p_batchid, p_flockid, p_pct, p_from, p_to, NULLIF(btrim(COALESCE(p_notes, '')), ''), p_by)
    RETURNING assignmentid INTO v_id;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, afterjson)
    SELECT p_farmid, 'StaffAssignment', v_id, 'Save', p_by, to_jsonb(a) FROM public.poultryadvcoststaffassignments a WHERE a.assignmentid = v_id;
    RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_staffassignend(p_farmid text, p_assignmentid integer, p_to date, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE a record;
BEGIN
    SELECT * INTO a FROM public.poultryadvcoststaffassignments x WHERE x.assignmentid = p_assignmentid AND x.farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'Assignment not found.'; END IF;
    IF p_to IS NULL THEN RAISE EXCEPTION 'Choose the last day of the assignment.'; END IF;
    IF a.effectiveto IS NOT NULL AND p_to > a.effectiveto THEN RAISE EXCEPTION 'Start a new assignment instead of extending an ended one.'; END IF;

    IF p_to < a.effectivefrom THEN
        -- withdrawn before it began (entered by mistake): removed, unless an
        -- approved payroll split already relied on it
        IF EXISTS (SELECT 1 FROM public.poultryadvcostdecisions d
                   WHERE d.farmid = p_farmid AND d.method = 'StaffAssignment' AND d.status IN ('Approved', 'Superseded')
                     AND d.sourcedate >= a.effectivefrom) THEN
            RAISE EXCEPTION 'Approved payroll splits already used this assignment. End it on a date on or after it started.';
        END IF;
        DELETE FROM public.poultryadvcoststaffassignments WHERE assignmentid = p_assignmentid;
        INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, beforejson)
        VALUES (p_farmid, 'StaffAssignment', p_assignmentid, 'Withdraw', p_by, to_jsonb(a));
        RETURN;
    END IF;

    UPDATE public.poultryadvcoststaffassignments
    SET    effectiveto = p_to, endedby = p_by, endedat = now() AT TIME ZONE 'utc'
    WHERE  assignmentid = p_assignmentid;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, beforejson, afterjson)
    VALUES (p_farmid, 'StaffAssignment', p_assignmentid, 'End', p_by, to_jsonb(a),
            (SELECT to_jsonb(x) FROM public.poultryadvcoststaffassignments x WHERE x.assignmentid = p_assignmentid));
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_staffjson(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'staff', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'staffId', st.poultrystaffid, 'name', btrim(COALESCE(st.firstname, '') || ' ' || COALESCE(st.lastname, '')),
                       'role', st.role, 'isActive', COALESCE(st.isactive, true),
                       'assignments', COALESCE((
                           SELECT jsonb_agg(jsonb_build_object(
                                      'assignmentId', a.assignmentid, 'batchId', a.batchid, 'batchCode', b.batchcode,
                                      'flockId', a.flockid, 'flockName', f.name, 'pct', a.pct,
                                      'effectiveFrom', a.effectivefrom, 'effectiveTo', a.effectiveto, 'notes', a.notes,
                                      'createdBy', a.createdby, 'createdAt', a.createdat) ORDER BY a.effectivefrom DESC, a.assignmentid DESC)
                           FROM public.poultryadvcoststaffassignments a
                           LEFT JOIN public.mainflockbatch b ON b.batchid = a.batchid AND b.farmid = p_farmid
                           LEFT JOIN public.flock f ON f.flockid = a.flockid AND f.farmid = p_farmid
                           WHERE a.farmid = p_farmid AND a.poultrystaffid = st.poultrystaffid), '[]'::jsonb))
                   ORDER BY COALESCE(st.isactive, true) DESC, st.firstname, st.lastname)
            FROM public.poultrystaff st
            WHERE st.farmid = p_farmid AND NOT COALESCE(st.isdeleted, false)), '[]'::jsonb));
$$;

-- ------------------------------------------------------------------ rules writers / readers
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_rulesave(p_farmid text, p_rule jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    v_id     integer;
    v_cat    text := p_rule ->> 'costCategory';
    v_method text := p_rule ->> 'method';
    v_split  jsonb := p_rule -> 'fixedSplit';
    v_sum    numeric;
    v_from   date := COALESCE(NULLIF(p_rule ->> 'effectiveFrom', '')::date, current_date);
BEGIN
    IF btrim(COALESCE(p_rule ->> 'name', '')) = '' THEN RAISE EXCEPTION 'Give the rule a name.'; END IF;
    IF v_cat NOT IN ('Labour', 'Utilities', 'Overhead', 'Veterinary', 'FeedExpense', 'Packaging', 'Depreciation') THEN
        RAISE EXCEPTION 'Choose the kind of cost this rule allocates.';
    END IF;
    IF v_method NOT IN ('BirdDays', 'WeightedBirdDays', 'FeedKg', 'TreatedBirds', 'SaleableEggs', 'StaffAssignment', 'FixedPercent') THEN
        RAISE EXCEPTION 'Choose how this rule allocates.';
    END IF;
    IF v_method = 'StaffAssignment' AND v_cat <> 'Labour' THEN RAISE EXCEPTION 'Staff assignments can only split labour.'; END IF;
    IF v_method = 'FixedPercent' THEN
        IF jsonb_typeof(v_split) <> 'array' OR jsonb_array_length(v_split) = 0 THEN RAISE EXCEPTION 'A fixed split needs at least one batch.'; END IF;
        SELECT SUM((x ->> 'pct')::numeric) INTO v_sum FROM jsonb_array_elements(v_split) x;
        IF v_sum > 100.0001 OR v_sum <= 0 THEN RAISE EXCEPTION 'The fixed split must add up to more than 0%% and no more than 100%%.'; END IF;
        IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_split) x
                   WHERE NOT EXISTS (SELECT 1 FROM public.mainflockbatch b WHERE b.batchid = (x ->> 'batchId')::integer AND b.farmid = p_farmid)) THEN
            RAISE EXCEPTION 'A fixed split names a batch that is not part of this company.';
        END IF;
    ELSE
        v_split := NULL;
    END IF;

    -- a rule for the same category from the same day replaces the active one
    UPDATE public.poultryadvcostrules
    SET    effectiveto = v_from - 1
    WHERE  farmid = p_farmid AND costcategory = v_cat AND status = 'Active'
      AND  effectivefrom < v_from AND (effectiveto IS NULL OR effectiveto >= v_from);
    UPDATE public.poultryadvcostrules
    SET    status = 'Retired', retiredby = p_by, retiredat = now() AT TIME ZONE 'utc'
    WHERE  farmid = p_farmid AND costcategory = v_cat AND status = 'Active' AND effectivefrom >= v_from;

    INSERT INTO public.poultryadvcostrules (farmid, name, costcategory, method, fixedsplit, autoapply, effectivefrom, notes, createdby, version)
    VALUES (p_farmid, btrim(p_rule ->> 'name'), v_cat, v_method, v_split, COALESCE((p_rule ->> 'autoApply')::boolean, false),
            v_from, NULLIF(btrim(COALESCE(p_rule ->> 'notes', '')), ''), p_by,
            COALESCE((SELECT MAX(version) FROM public.poultryadvcostrules WHERE farmid = p_farmid AND costcategory = v_cat), 0) + 1)
    RETURNING ruleid INTO v_id;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, afterjson)
    SELECT p_farmid, 'Rule', v_id, 'Save', p_by, to_jsonb(r) FROM public.poultryadvcostrules r WHERE r.ruleid = v_id;
    RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_ruleretire(p_farmid text, p_ruleid integer, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
BEGIN
    UPDATE public.poultryadvcostrules SET status = 'Retired', retiredby = p_by, retiredat = now() AT TIME ZONE 'utc'
    WHERE  ruleid = p_ruleid AND farmid = p_farmid AND status = 'Active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Active rule not found.'; END IF;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby)
    VALUES (p_farmid, 'Rule', p_ruleid, 'Retire', p_by);
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_rulesjson(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'ruleId', r.ruleid, 'name', r.name, 'costCategory', r.costcategory, 'method', r.method,
               'fixedSplit', (SELECT jsonb_agg(x || jsonb_build_object('batchCode', b.batchcode))
                              FROM jsonb_array_elements(r.fixedsplit) x
                              LEFT JOIN public.mainflockbatch b ON b.batchid = (x ->> 'batchId')::integer AND b.farmid = p_farmid),
               'autoApply', r.autoapply, 'effectiveFrom', r.effectivefrom, 'effectiveTo', r.effectiveto,
               'status', r.status, 'version', r.version, 'notes', r.notes,
               'createdBy', r.createdby, 'createdAt', r.createdat, 'retiredBy', r.retiredby, 'retiredAt', r.retiredat)
           ORDER BY (r.status = 'Active') DESC, r.costcategory, r.effectivefrom DESC), '[]'::jsonb)
    FROM public.poultryadvcostrules r WHERE r.farmid = p_farmid;
$$;

COMMIT;
