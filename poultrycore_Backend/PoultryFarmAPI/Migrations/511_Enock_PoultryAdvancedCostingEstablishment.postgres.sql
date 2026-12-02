-- =============================================================================
-- 511_Enock_PoultryAdvancedCostingEstablishment
-- Advanced Flock Costing -- Phase 3: flock establishment cost and its
-- allocation over the productive life.  (requires 509, 510)
--
-- Management analysis only. Nothing here is an expense, a cash movement or a
-- P&L line: the Standard P&L keeps recognising bird purchases, feed and
-- medication exactly as the company's own settings say.
--
-- 1. fnpoultryadvcost_flocklines  every attributed cost on a FLOCK, with its
--    STAGE: Establishment (before that flock's laying start, in a category the
--    company's policy makes eligible), RearingNotEligible, or Production.
--    Batch-level costs are shared by the batch's flocks in proportion to birds
--    placed (481's rule). Broiler flocks never have an establishment stage.
-- 2. poultryadvcostassumptions    effective-dated assumptions per flock:
--    productive life (months), residual (stated / per bird / none), expected
--    mortality, expected lifetime eggs, or an OPENING POSITION for a flock that
--    was already laying when costing began. A revision applies from its date
--    only: past periods are never re-spread. Every save is mirrored into 481's
--    flock assumptions so the Egg Cost Analyzer reads the same numbers.
-- 3. fnpoultryadvcost_flockschedule  a deterministic day-by-day schedule from
--    the laying start:
--      charge   = (carrying value - residual) x (time or eggs today) / (time or
--                 eggs remaining). With nothing changing this IS straight-line:
--                 every full calendar month gets (cost - residual) / months.
--      deaths   = absorbed (survivors carry the cost) up to the expected
--                 mortality to date; deaths above it write off their share of
--                 carrying value as abnormal loss (company policy can instead
--                 write off every death, or none).
--      sales    = birds sold release their share of carrying value; proceeds
--                 minus that = analytical gain or loss on disposal. The sale
--                 itself stays the only revenue record.
--      closure  = whatever carrying value is left when the flock is closed is
--                 written off (culled, transferred out, unaccounted birds).
--    A write-off is never also re-spread: it leaves carrying value at once.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ policy: eligible establishment costs
ALTER TABLE public.poultryadvcostsettings
    ADD COLUMN IF NOT EXISTS establishmentcategories text[] NOT NULL
        DEFAULT ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities']::text[];

CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_establishmentcategories(p_farmid text)
RETURNS text[] LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.establishmentcategories FROM public.poultryadvcostsettings s WHERE s.farmid = p_farmid),
                    ARRAY['BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities']::text[]);
$$;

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
        'establishmentCategories', to_jsonb(public.fnpoultryadvcost_establishmentcategories(p_farmid)),
        'enabledAt',          s.enabledat,
        'enabledBy',          s.enabledby,
        'version',            COALESCE(s.version, 0),
        'updatedBy',          s.updatedby,
        'updatedAt',          s.updatedat,
        'isDefault',          s.farmid IS NULL)
    FROM (SELECT 1) one
    LEFT JOIN public.poultryadvcostsettings s ON s.farmid = p_farmid;
$$;

-- Saving the policy goes through its own writer (the main settings writer
-- keeps its signature).
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_establishmentpolicysave(p_farmid text, p_categories text[], p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_before jsonb := public.fnpoultryadvcost_settingsjson(p_farmid);
    v_bad    text;
BEGIN
    SELECT c INTO v_bad FROM unnest(COALESCE(p_categories, ARRAY[]::text[])) c
    WHERE  c NOT IN ('BirdAcquisition', 'Feed', 'Medication', 'Veterinary', 'FeedExpense', 'Labour', 'Utilities', 'Overhead', 'Depreciation', 'Packaging', 'Other')
    LIMIT 1;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown cost category: %', v_bad; END IF;
    INSERT INTO public.poultryadvcostsettings AS s (farmid, establishmentcategories, updatedby, updatedat)
    VALUES (p_farmid, COALESCE(p_categories, ARRAY[]::text[]), p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE SET establishmentcategories = EXCLUDED.establishmentcategories,
        version = s.version + 1, updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, action, changedby, beforejson, afterjson)
    VALUES (p_farmid, 'Settings', 'Save', p_by, v_before, public.fnpoultryadvcost_settingsjson(p_farmid));
    RETURN public.fnpoultryadvcost_settingsjson(p_farmid);
END;
$function$;

-- ------------------------------------------------------------------ 1. costs on flocks, by stage
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_flocklines(p_farmid text, p_startdate date, p_enddate date)
RETURNS TABLE (sourcetype text, sourceid integer, sourcelineid integer, sourcedate date, costcategory text,
               batchid integer, flockid integer, amount numeric, attribution text, isestimate boolean,
               splitbasis text, stage text, layingstartdate date)
LANGUAGE sql STABLE AS $function$
    WITH s AS (
        SELECT x.* FROM public.fnpoultryadvcost_sources(p_farmid, p_startdate, p_enddate) x
        WHERE  x.eligible AND x.attributionstatus IN ('Direct', 'Allocated', 'PartlyAllocated')
    ),
    -- what each source puts on a batch / flock
    tgt AS (
        SELECT s.sourcetype, s.sourceid, s.sourcelineid, s.sourcedate, s.costcategory,
               s.directbatchid AS batchid, s.directflockid AS flockid, s.amount, s.attribution,
               CASE WHEN s.directflockid IS NOT NULL THEN 'Recorded on the flock' ELSE 'Recorded on the batch' END AS basis
        FROM   s WHERE s.attributionstatus = 'Direct'
        UNION ALL
        SELECT s.sourcetype, s.sourceid, s.sourcelineid, s.sourcedate, s.costcategory,
               l.batchid, l.flockid, l.amount, s.attribution,
               CASE WHEN l.flockid IS NOT NULL THEN 'Allocated to the flock' ELSE 'Allocated to the batch' END
        FROM   s JOIN public.poultryadvcostallocationlines l ON l.decisionid = s.decisionid
        WHERE  s.attributionstatus IN ('Allocated', 'PartlyAllocated')
    ),
    pos AS (
        SELECT f.flockid, f.batchid, f.startdate, f.closeddate, COALESCE(bp.originallyplaced, f.quantity, 0) AS placed
        FROM   public.flock f
        LEFT   JOIN LATERAL public.fnflock_birdposition(p_farmid, f.flockid) bp ON true
        WHERE  f.farmid = p_farmid AND NOT COALESCE(f.isdeleted, false)
    ),
    -- batch-level amounts: shared by the batch's flocks pro rata to birds placed
    -- (bird cost: every flock of the batch; other costs: flocks alive that day,
    -- falling back to every flock of the batch)
    batchlevel AS (
        SELECT t.*, p.flockid AS toflock, p.placed,
               SUM(p.placed) OVER (PARTITION BY t.sourcetype, t.sourceid, t.sourcelineid, t.batchid) AS totalplaced,
               ROW_NUMBER() OVER (PARTITION BY t.sourcetype, t.sourceid, t.sourcelineid, t.batchid ORDER BY p.flockid DESC) AS rn
        FROM   tgt t
        JOIN   pos p ON p.batchid = t.batchid
        WHERE  t.flockid IS NULL
          AND  (t.sourcetype = 'BirdAcquisition'
                OR (p.startdate <= t.sourcedate AND (p.closeddate IS NULL OR p.closeddate >= t.sourcedate))
                OR NOT EXISTS (SELECT 1 FROM pos q WHERE q.batchid = t.batchid AND q.startdate <= t.sourcedate
                               AND (q.closeddate IS NULL OR q.closeddate >= t.sourcedate)))
          AND  p.placed > 0
    ),
    batchsplit AS (
        SELECT b.*, ROUND(b.amount * b.placed / NULLIF(b.totalplaced, 0), 2) AS rawshare FROM batchlevel b
    ),
    batchshares AS (
        SELECT b.sourcetype, b.sourceid, b.sourcelineid, b.sourcedate, b.costcategory, b.batchid, b.toflock AS flockid,
               CASE WHEN b.rn = 1 THEN b.amount - COALESCE(SUM(b.rawshare) OVER (PARTITION BY b.sourcetype, b.sourceid, b.sourcelineid, b.batchid) - b.rawshare, 0)
                    ELSE b.rawshare END AS amount,
               b.attribution, b.basis || ', shared by birds placed' AS basis
        FROM   batchsplit b
    ),
    onflocks AS (
        SELECT t.sourcetype, t.sourceid, t.sourcelineid, t.sourcedate, t.costcategory, t.batchid, t.flockid, t.amount, t.attribution, t.basis
        FROM   tgt t WHERE t.flockid IS NOT NULL
        UNION ALL
        SELECT * FROM batchshares
        UNION ALL
        -- a batch with no placed flock keeps the cost at batch level
        SELECT t.sourcetype, t.sourceid, t.sourcelineid, t.sourcedate, t.costcategory, t.batchid, NULL, t.amount, t.attribution,
               t.basis || ', no flock placed yet'
        FROM   tgt t
        WHERE  t.flockid IS NULL AND NOT EXISTS (SELECT 1 FROM pos p WHERE p.batchid = t.batchid AND p.placed > 0)
    ),
    hist AS (
        SELECT h.historicalcostid, h.isestimate FROM public.poultryeggcosthistoricalcosts h WHERE h.farmid = p_farmid
    )
    SELECT o.sourcetype, o.sourceid, o.sourcelineid, o.sourcedate, o.costcategory, o.batchid, o.flockid,
           ROUND(o.amount, 2), o.attribution,
           (o.attribution = 'SystemEstimated') OR COALESCE(h.isestimate, false),
           o.basis,
           CASE
               WHEN o.flockid IS NULL THEN 'Unplaced'
               WHEN ls.flocktype = 'Broiler' THEN 'Production'
               WHEN (ls.layingstartdate IS NULL OR o.sourcedate < ls.layingstartdate OR o.sourcetype = 'BirdAcquisition')
                    THEN CASE WHEN o.costcategory = ANY (public.fnpoultryadvcost_establishmentcategories(p_farmid))
                              THEN 'Establishment' ELSE 'RearingNotEligible' END
               ELSE 'Production'
           END,
           ls.layingstartdate
    FROM   onflocks o
    LEFT   JOIN public.fnpoultryadvcost_layingstart(p_farmid) ls ON ls.flockid = o.flockid
    LEFT   JOIN hist h ON o.sourcetype = 'HistoricalCost' AND h.historicalcostid = o.sourceid
    WHERE  o.amount <> 0;
$function$;

-- ------------------------------------------------------------------ 2. assumptions (effective-dated)
CREATE TABLE IF NOT EXISTS public.poultryadvcostassumptions (
    assumptionid          serial PRIMARY KEY,
    farmid                text    NOT NULL,
    flockid               integer NOT NULL,
    kind                  text    NOT NULL DEFAULT 'Assumption' CHECK (kind IN ('Assumption', 'OpeningPosition')),
    effectivefrom         date    NOT NULL,
    productivelifemonths  numeric(6,2) CHECK (productivelifemonths IS NULL OR (productivelifemonths > 0 AND productivelifemonths <= 120)),
    residualmethod        text    NOT NULL DEFAULT 'None' CHECK (residualmethod IN ('None', 'Stated', 'PerBird')),
    residualvalue         numeric(14,2) CHECK (residualvalue IS NULL OR residualvalue >= 0),
    residualperbird       numeric(14,4) CHECK (residualperbird IS NULL OR residualperbird >= 0),
    sellingcostpct        numeric(5,2)  CHECK (sellingcostpct IS NULL OR sellingcostpct BETWEEN 0 AND 100),
    expectedmortalitypct  numeric(5,2)  CHECK (expectedmortalitypct IS NULL OR expectedmortalitypct BETWEEN 0 AND 100),
    expectedlifetimeeggs  numeric(14,0) CHECK (expectedlifetimeeggs IS NULL OR expectedlifetimeeggs > 0),
    openingcarryingvalue  numeric(14,2) CHECK (openingcarryingvalue IS NULL OR openingcarryingvalue >= 0),
    isestimate            boolean NOT NULL DEFAULT true,
    reason                text,
    status                text    NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Withdrawn')),
    createdby             text,
    createdat             timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    withdrawnby           text,
    withdrawnat           timestamp,
    CHECK (kind <> 'OpeningPosition' OR openingcarryingvalue IS NOT NULL),
    CHECK (residualmethod <> 'Stated' OR residualvalue IS NOT NULL),
    CHECK (residualmethod <> 'PerBird' OR residualperbird IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_poultryadvcostassumptions_day
    ON public.poultryadvcostassumptions (farmid, flockid, effectivefrom) WHERE status = 'Active';

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_assumptionsave(p_farmid text, p_flockid integer, p_a jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    f      record;
    v_id   integer;
    v_from date := NULLIF(p_a ->> 'effectiveFrom', '')::date;
    v_kind text := COALESCE(NULLIF(p_a ->> 'kind', ''), 'Assumption');
    v_rm   text := COALESCE(NULLIF(p_a ->> 'residualMethod', ''), 'None');
    v_months numeric := NULLIF(p_a ->> 'productiveLifeMonths', '')::numeric;
    v_lay  date;
    v_old  jsonb;
BEGIN
    SELECT * INTO f FROM public.flock x WHERE x.flockid = p_flockid AND x.farmid = p_farmid AND NOT COALESCE(x.isdeleted, false);
    IF NOT FOUND THEN RAISE EXCEPTION 'Flock not found in this company.'; END IF;
    IF COALESCE(f.flocktype, 'Layer') = 'Broiler' THEN RAISE EXCEPTION 'Broiler flocks have no laying life to spread a cost over.'; END IF;
    SELECT l.layingstartdate INTO v_lay FROM public.fnpoultryadvcost_layingstart(p_farmid) l WHERE l.flockid = p_flockid;
    v_from := COALESCE(v_from, v_lay, f.startdate);
    IF v_from < f.startdate THEN RAISE EXCEPTION 'The assumption cannot start before the flock (%).', f.startdate; END IF;
    IF v_kind = 'Assumption' AND v_months IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.poultryadvcostassumptions a WHERE a.farmid = p_farmid AND a.flockid = p_flockid AND a.status = 'Active'
          AND a.effectivefrom < v_from AND a.productivelifemonths IS NOT NULL) THEN
        RAISE EXCEPTION 'Enter the expected productive (laying) life in months.';
    END IF;
    IF v_kind = 'OpeningPosition' THEN
        IF NULLIF(p_a ->> 'openingCarryingValue', '') IS NULL THEN RAISE EXCEPTION 'Enter the flock''s carrying value on the opening date.'; END IF;
        IF btrim(COALESCE(p_a ->> 'reason', '')) = '' THEN RAISE EXCEPTION 'Say how the opening value was worked out.'; END IF;
        IF v_lay IS NOT NULL AND v_from < v_lay THEN RAISE EXCEPTION 'An opening position is for a flock that is already laying: use a date on or after %.', v_lay; END IF;
    END IF;
    IF (p_a ->> 'productionBased')::boolean AND NULLIF(p_a ->> 'expectedLifetimeEggs', '') IS NULL THEN
        RAISE EXCEPTION 'Enter the expected lifetime saleable eggs.';
    END IF;

    -- one revision per flock per day: a second save the same day replaces it
    UPDATE public.poultryadvcostassumptions SET status = 'Withdrawn', withdrawnby = p_by, withdrawnat = now() AT TIME ZONE 'utc'
    WHERE  farmid = p_farmid AND flockid = p_flockid AND effectivefrom = v_from AND status = 'Active'
    RETURNING to_jsonb(poultryadvcostassumptions.*) INTO v_old;

    INSERT INTO public.poultryadvcostassumptions (
        farmid, flockid, kind, effectivefrom, productivelifemonths, residualmethod, residualvalue, residualperbird, sellingcostpct,
        expectedmortalitypct, expectedlifetimeeggs, openingcarryingvalue, isestimate, reason, createdby)
    VALUES (p_farmid, p_flockid, v_kind, v_from, v_months, v_rm,
            CASE WHEN v_rm = 'Stated' THEN NULLIF(p_a ->> 'residualValue', '')::numeric END,
            CASE WHEN v_rm = 'PerBird' THEN NULLIF(p_a ->> 'residualPerBird', '')::numeric END,
            CASE WHEN v_rm = 'PerBird' THEN NULLIF(p_a ->> 'sellingCostPct', '')::numeric END,
            NULLIF(p_a ->> 'expectedMortalityPct', '')::numeric,
            NULLIF(p_a ->> 'expectedLifetimeEggs', '')::numeric,
            CASE WHEN v_kind = 'OpeningPosition' THEN NULLIF(p_a ->> 'openingCarryingValue', '')::numeric END,
            COALESCE((p_a ->> 'isEstimate')::boolean, true), NULLIF(btrim(COALESCE(p_a ->> 'reason', '')), ''), p_by)
    RETURNING assumptionid INTO v_id;

    -- the Egg Cost Analyzer reads the same assumptions (one source, 481)
    IF v_months IS NOT NULL OR NULLIF(p_a ->> 'expectedLifetimeEggs', '') IS NOT NULL THEN
        INSERT INTO public.poultryeggcostflockassumptions AS a (
            farmid, flockid, expectedlifetimesaleableeggs, expectedlayingweeks, expectedmortalitypct,
            expectedresidualvalue, useresidualvalue, notes, updatedby, updatedat)
        VALUES (p_farmid, p_flockid, NULLIF(p_a ->> 'expectedLifetimeEggs', '')::numeric,
                CASE WHEN v_months IS NOT NULL THEN LEAST(GREATEST(ROUND(v_months * 30.4375 / 7), 1), 260)::integer END,
                NULLIF(p_a ->> 'expectedMortalityPct', '')::numeric,
                CASE WHEN v_rm = 'Stated' THEN NULLIF(p_a ->> 'residualValue', '')::numeric END,
                v_rm = 'Stated',
                'Set from Advanced Flock Costing', p_by, now() AT TIME ZONE 'utc')
        ON CONFLICT (farmid, flockid) DO UPDATE SET
            expectedlifetimesaleableeggs = COALESCE(EXCLUDED.expectedlifetimesaleableeggs, a.expectedlifetimesaleableeggs),
            expectedlayingweeks = COALESCE(EXCLUDED.expectedlayingweeks, a.expectedlayingweeks),
            expectedmortalitypct = COALESCE(EXCLUDED.expectedmortalitypct, a.expectedmortalitypct),
            expectedresidualvalue = CASE WHEN EXCLUDED.useresidualvalue THEN EXCLUDED.expectedresidualvalue ELSE a.expectedresidualvalue END,
            useresidualvalue = EXCLUDED.useresidualvalue OR (a.useresidualvalue AND v_rm <> 'None'),
            updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    END IF;

    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason, beforejson, afterjson)
    SELECT p_farmid, 'Assumption', v_id, 'Save', p_by, a.reason, v_old, to_jsonb(a)
    FROM   public.poultryadvcostassumptions a WHERE a.assumptionid = v_id;
    RETURN v_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_assumptionwithdraw(p_farmid text, p_assumptionid integer, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
BEGIN
    IF btrim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'Give a reason for withdrawing this assumption.'; END IF;
    UPDATE public.poultryadvcostassumptions SET status = 'Withdrawn', withdrawnby = p_by, withdrawnat = now() AT TIME ZONE 'utc'
    WHERE  assumptionid = p_assumptionid AND farmid = p_farmid AND status = 'Active';
    IF NOT FOUND THEN RAISE EXCEPTION 'Assumption not found.'; END IF;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason)
    VALUES (p_farmid, 'Assumption', p_assumptionid, 'Withdraw', p_by, btrim(p_reason));
END;
$function$;

-- ------------------------------------------------------------------ 3. the schedule
-- month position of a day: whole months since year 0, plus the fraction of
-- its month already gone (so a full calendar month is exactly 1)
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_monthpos(p_day date)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
    SELECT (extract(year FROM p_day) * 12 + extract(month FROM p_day) - 1)::numeric
         + (extract(day FROM p_day) - 1)::numeric
           / extract(day FROM (date_trunc('month', p_day) + interval '1 month - 1 day'))::numeric;
$$;

-- One flock, days [p_from, p_to] (flows outside the window still move the
-- carrying value, but are only reported inside it). One row per month
-- touched by the window, plus the opening figures in row 0 (month NULL).
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_flockschedule(p_farmid text, p_flockid integer, p_from date, p_to date, p_pool numeric DEFAULT NULL)
RETURNS TABLE (month date, charge numeric, normaldeaths integer, abnormalbirds integer, abnormalwriteoff numeric,
               disposedbirds integer, disposalcarrying numeric, disposalproceeds numeric, closurewriteoff numeric,
               saleableeggs numeric, cvopen numeric, cvclose numeric, residualclose numeric, birdsclose integer,
               status text, note text)
LANGUAGE plpgsql STABLE AS $function$
#variable_conflict use_variable
DECLARE
    f          record;
    v_ls       date;
    v_type     text;
    v_policy   text;
    v_method   text;
    v_pool     numeric := 0;
    v_cv       numeric;
    v_r        numeric := 0;
    v_birds    numeric;
    v_birds0   numeric;
    v_months   numeric;
    v_mort     numeric := 0;
    v_eggsexp  numeric;
    v_rm       text;
    v_rv       numeric;
    v_rpb      numeric;
    v_scp      numeric;
    v_lifeend  numeric;          -- month position the productive life ends at
    v_lspos    numeric;
    v_day      date;
    v_end      date;
    v_start    date;
    v_u        numeric;
    v_urem     numeric;
    v_chg      numeric;
    v_dim      numeric;
    v_deaths   numeric := 0;
    v_excessw  numeric := 0;
    v_allow    numeric;
    v_w        numeric;
    v_wo       numeric;
    v_n        numeric;
    v_dc       numeric;
    v_eggscum  numeric := 0;
    v_erem     numeric;
    v_open     boolean := false;
    v_status   text := 'Scheduled';
    v_note     text;
    a          record;
    ev         record;
    -- the month being accumulated
    m_month    date;
    m_charge   numeric := 0; m_nd integer := 0; m_ab integer := 0; m_wo numeric := 0;
    m_db integer := 0; m_dc numeric := 0; m_dp numeric := 0; m_cw numeric := 0; m_eggs numeric := 0; m_cvopen numeric;
    v_inwin    boolean;
    v_evmap    jsonb;
    v_salemap  jsonb;
    v_eggs     numeric;
    v_dead     numeric;
    v_sold     numeric;
    v_saleamt  numeric;
    v_opening  date;
BEGIN
    SELECT x.* INTO f FROM public.flock x WHERE x.flockid = p_flockid AND x.farmid = p_farmid;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT l.layingstartdate, l.flocktype INTO v_ls, v_type FROM public.fnpoultryadvcost_layingstart(p_farmid) l WHERE l.flockid = p_flockid;
    SELECT COALESCE(s.mortalitypolicy, 'AbsorbNormalWriteOffExcess'), COALESCE(s.amortisationmethod, 'StraightLine')
    INTO   v_policy, v_method FROM (SELECT 1) one LEFT JOIN public.poultryadvcostsettings s ON s.farmid = p_farmid;
    v_policy := COALESCE(v_policy, 'AbsorbNormalWriteOffExcess'); v_method := COALESCE(v_method, 'StraightLine');

    IF v_type = 'Broiler' THEN
        month := NULL; status := 'NotApplicable'; note := 'Broiler flock: no laying life.'; RETURN NEXT; RETURN;
    END IF;

    -- establishment pool: eligible costs dated before laying start (all of them while still rearing)
    IF p_pool IS NOT NULL THEN
        v_pool := p_pool;
    ELSE
        SELECT COALESCE(SUM(l.amount), 0) INTO v_pool
        FROM   public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', p_to) l
        WHERE  l.flockid = p_flockid AND l.stage = 'Establishment';
    END IF;

    IF v_ls IS NULL OR v_ls > p_to THEN
        month := NULL; cvopen := v_pool; cvclose := v_pool; status := 'Rearing';
        note := 'Not laying yet: establishment cost is still building up.'; RETURN NEXT; RETURN;
    END IF;

    -- first assumption in force at the laying start (or the first one after it)
    SELECT x.* INTO a FROM public.poultryadvcostassumptions x
    WHERE  x.farmid = p_farmid AND x.flockid = p_flockid AND x.status = 'Active'
    ORDER  BY (x.effectivefrom <= v_ls) DESC, CASE WHEN x.effectivefrom <= v_ls THEN x.effectivefrom END DESC NULLS LAST, x.effectivefrom
    LIMIT  1;
    IF NOT FOUND THEN
        month := NULL; cvopen := v_pool; cvclose := v_pool; status := 'NoAssumption';
        note := 'No productive life entered: the establishment cost is not being spread.'; RETURN NEXT; RETURN;
    END IF;

    v_start := GREATEST(v_ls, CASE WHEN a.effectivefrom > v_ls THEN a.effectivefrom ELSE v_ls END);
    SELECT MIN(x.effectivefrom) INTO v_opening FROM public.poultryadvcostassumptions x
    WHERE  x.farmid = p_farmid AND x.flockid = p_flockid AND x.status = 'Active' AND x.kind = 'OpeningPosition';
    IF v_opening IS NOT NULL AND v_opening > v_start THEN v_start := v_opening; END IF;
    v_end   := LEAST(p_to, COALESCE(f.closeddate, p_to));
    v_lspos := public.fnpoultryadvcost_monthpos(v_ls);
    SELECT GREATEST(COALESCE(bp.currentlivebirds, 0), 0) INTO v_birds0 FROM public.fnflock_birdpositionasof(p_farmid, p_flockid, v_ls) bp;
    v_birds := COALESCE(v_birds0, 0);
    v_cv := v_pool;
    -- every day's eggs, deaths and bird sales, read once
    SELECT jsonb_object_agg(x.d, jsonb_build_array(x.eggs, x.dead)) INTO v_evmap FROM (
        SELECT r.date::date::text AS d,
               SUM(GREATEST(COALESCE(r.totalproduction, 0) - COALESCE(r.brokeneggs, 0) - COALESCE(r.meatyeggs, 0)
                            - COALESCE(r.softeggs, 0) - COALESCE(r.losteggs, 0), 0)) AS eggs,
               SUM(COALESCE(r.mortality, 0)) AS dead
        FROM   public.productionrecords r
        WHERE  r.farmid = p_farmid AND r.flockid = p_flockid AND r.date >= v_start AND r.date <= v_end
        GROUP  BY r.date::date) x;
    SELECT jsonb_object_agg(x.d, jsonb_build_array(x.n, x.amt)) INTO v_salemap FROM (
        SELECT s.saledate::text AS d, SUM(s.quantity) AS n, SUM(s.totalamount) AS amt
        FROM   public.sale s
        WHERE  s.farmid = p_farmid AND s.flockid = p_flockid AND s.status = 'Posted'
          AND  s.saledate >= v_start AND s.saledate <= v_end AND public.fnpoultrysale_isbirdsale(s.product)
        GROUP  BY s.saledate) x;
    IF v_start > v_ls THEN
        v_note := format('The first assumption starts on %s; nothing was spread before it.', v_start);
    END IF;

    -- day loop
    v_day := v_start;
    m_month := date_trunc('month', v_day)::date;
    m_cvopen := v_cv;
    WHILE v_day <= v_end LOOP
        -- assumptions taking effect today (the first one included)
        FOR a IN SELECT x.* FROM public.poultryadvcostassumptions x
                 WHERE x.farmid = p_farmid AND x.flockid = p_flockid AND x.status = 'Active'
                   AND (x.effectivefrom = v_day OR (v_day = v_start AND x.effectivefrom <= v_start))
                 ORDER BY x.effectivefrom LOOP
            IF a.kind = 'OpeningPosition' THEN
                v_cv := a.openingcarryingvalue; v_open := true;
                v_note := format('Opening position of %s on %s (%s).', a.openingcarryingvalue, a.effectivefrom, COALESCE(a.reason, 'no reason given'));
            END IF;
            IF a.productivelifemonths IS NOT NULL THEN v_months := a.productivelifemonths; END IF;
            v_mort    := COALESCE(a.expectedmortalitypct, v_mort, 0);
            v_eggsexp := COALESCE(a.expectedlifetimeeggs, v_eggsexp);
            v_lifeend := v_lspos + COALESCE(v_months, 0);
            v_urem    := GREATEST(v_lifeend - public.fnpoultryadvcost_monthpos(v_day), 0);
            -- residual: stated total, or per surviving bird less selling costs
            v_r := CASE a.residualmethod
                       WHEN 'Stated'  THEN a.residualvalue
                       WHEN 'PerBird' THEN a.residualperbird * v_birds
                                           * (1 - v_mort / 100 * CASE WHEN v_months > 0 THEN v_urem / v_months ELSE 0 END)
                                           * (1 - COALESCE(a.sellingcostpct, 0) / 100)
                       ELSE 0 END;
        END LOOP;

        -- the first day's opening value is what the assumptions above left (an opening position replaces the pool)
        IF v_day = v_start THEN m_cvopen := v_cv; END IF;
        v_inwin := v_day >= p_from;
        -- month roll-over
        IF date_trunc('month', v_day)::date <> m_month THEN
            IF m_month >= date_trunc('month', p_from)::date THEN
                month := m_month; charge := ROUND(m_charge, 2); normaldeaths := m_nd; abnormalbirds := m_ab; abnormalwriteoff := ROUND(m_wo, 2);
                disposedbirds := m_db; disposalcarrying := ROUND(m_dc, 2); disposalproceeds := ROUND(m_dp, 2); closurewriteoff := ROUND(m_cw, 2);
                saleableeggs := m_eggs; cvopen := ROUND(m_cvopen, 2); cvclose := ROUND(v_cv, 2); residualclose := ROUND(v_r, 2);
                birdsclose := v_birds::integer; status := CASE WHEN v_open THEN 'OpeningPosition' ELSE 'Scheduled' END; note := v_note;
                RETURN NEXT;
            END IF;
            m_month := date_trunc('month', v_day)::date;
            m_charge := 0; m_nd := 0; m_ab := 0; m_wo := 0; m_db := 0; m_dc := 0; m_dp := 0; m_cw := 0; m_eggs := 0; m_cvopen := v_cv;
        END IF;

        -- today's eggs (for the production method and the report)
        v_eggs := COALESCE((v_evmap -> v_day::text ->> 0)::numeric, 0);
        v_dead := COALESCE((v_evmap -> v_day::text ->> 1)::numeric, 0);
        v_sold := COALESCE((v_salemap -> v_day::text ->> 0)::numeric, 0);
        v_saleamt := COALESCE((v_salemap -> v_day::text ->> 1)::numeric, 0);

        -- 1. the day's charge
        v_dim  := extract(day FROM (date_trunc('month', v_day) + interval '1 month - 1 day'));
        v_urem := v_lifeend - public.fnpoultryadvcost_monthpos(v_day);
        IF v_method = 'Production' AND v_eggsexp IS NULL AND v_note IS NULL THEN
            v_note := 'No expected lifetime eggs entered: spread over time instead of by eggs.';
        END IF;
        IF v_method = 'Production' AND v_eggsexp IS NOT NULL THEN
            v_erem := v_eggsexp - v_eggscum;
            v_chg := CASE WHEN v_erem > 0 AND v_eggs > 0 THEN (v_cv - v_r) * LEAST(v_eggs / v_erem, 1) ELSE 0 END;
        ELSE
            v_u := LEAST(1 / v_dim, GREATEST(v_urem, 0));
            v_chg := CASE WHEN v_urem > 0 THEN (v_cv - v_r) * v_u / v_urem ELSE 0 END;
        END IF;
        v_chg := GREATEST(v_chg, 0);
        v_cv := v_cv - v_chg;
        v_eggscum := v_eggscum + v_eggs;
        IF v_inwin THEN m_charge := m_charge + v_chg; m_eggs := m_eggs + v_eggs; END IF;

        -- 2. deaths
        IF v_dead > 0 AND v_birds > 0 THEN
            v_deaths := v_deaths + v_dead;
            v_w := CASE v_policy
                       WHEN 'AbsorbAll'   THEN 0
                       WHEN 'WriteOffAll' THEN v_dead
                       ELSE 0 END;
            IF v_policy = 'AbsorbNormalWriteOffExcess' THEN
                v_allow := v_birds0 * v_mort / 100
                           * CASE WHEN COALESCE(v_months, 0) > 0
                                  THEN LEAST(GREATEST(public.fnpoultryadvcost_monthpos(v_day) + 1 / v_dim - v_lspos, 0) / v_months, 1)
                                  ELSE 1 END;
                -- whole birds only: the allowance is a running fraction, deaths are not
                v_w := GREATEST(FLOOR(GREATEST(v_deaths - v_allow, 0)) - v_excessw, 0);
                v_excessw := v_excessw + v_w;
            END IF;
            v_w := LEAST(v_w, v_dead, v_birds);
            v_wo := CASE WHEN v_w > 0 THEN v_cv * v_w / v_birds ELSE 0 END;
            IF v_w > 0 THEN v_r := v_r - v_r * v_w / v_birds; END IF;
            v_cv := v_cv - v_wo;
            v_birds := GREATEST(v_birds - v_dead, 0);
            IF v_inwin THEN m_nd := m_nd + (v_dead - v_w)::integer; m_ab := m_ab + v_w::integer; m_wo := m_wo + v_wo; END IF;
        END IF;

        -- 3. birds sold (the sale is the revenue record; this only releases carrying value)
        IF v_sold > 0 THEN
            v_n := LEAST(v_sold, GREATEST(v_birds, 0));
            v_dc := CASE WHEN v_birds > 0 THEN v_cv * v_n / v_birds ELSE 0 END;
            IF v_birds > 0 THEN v_r := v_r - v_r * v_n / v_birds; END IF;
            v_cv := v_cv - v_dc;
            v_birds := GREATEST(v_birds - v_n, 0);
            IF v_inwin THEN m_db := m_db + v_sold::integer; m_dc := m_dc + v_dc; m_dp := m_dp + v_saleamt; END IF;
        END IF;

        -- 4. closure: whatever is left goes
        IF f.closeddate IS NOT NULL AND v_day = f.closeddate AND v_cv > 0.005 THEN
            IF v_inwin THEN m_cw := m_cw + v_cv; END IF;
            v_cv := 0; v_r := 0; v_birds := 0;
        END IF;

        v_day := v_day + 1;
    END LOOP;

    IF m_month >= date_trunc('month', p_from)::date THEN
        month := m_month; charge := ROUND(m_charge, 2); normaldeaths := m_nd; abnormalbirds := m_ab; abnormalwriteoff := ROUND(m_wo, 2);
        disposedbirds := m_db; disposalcarrying := ROUND(m_dc, 2); disposalproceeds := ROUND(m_dp, 2); closurewriteoff := ROUND(m_cw, 2);
        saleableeggs := m_eggs; cvopen := ROUND(m_cvopen, 2); cvclose := ROUND(v_cv, 2); residualclose := ROUND(v_r, 2);
        birdsclose := v_birds::integer;
        status := CASE WHEN f.closeddate IS NOT NULL AND f.closeddate <= p_to THEN 'Closed'
                       WHEN v_lifeend <= public.fnpoultryadvcost_monthpos(v_end) THEN 'BeyondProductiveLife'
                       WHEN v_open THEN 'OpeningPosition' ELSE 'Scheduled' END;
        note := v_note;
        RETURN NEXT;
    END IF;

    -- row 0: the establishment cost the schedule started from
    month := NULL; charge := NULL; normaldeaths := NULL; abnormalbirds := NULL; abnormalwriteoff := NULL;
    disposedbirds := NULL; disposalcarrying := NULL; disposalproceeds := NULL; closurewriteoff := NULL; saleableeggs := NULL;
    cvopen := ROUND(v_pool, 2); cvclose := ROUND(v_cv, 2); residualclose := ROUND(v_r, 2); birdsclose := v_birds0::integer;
    status := 'Pool'; note := format('Laying started %s with %s birds; %s months expected life.', v_ls, v_birds0, COALESCE(v_months::text, '?'));
    RETURN NEXT;
END;
$function$;

-- Every flock of a company over a window: the period's flock-cost figures.
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_flockperiod(p_farmid text, p_from date, p_to date)
RETURNS TABLE (flockid integer, batchid integer, pool numeric, charge numeric, abnormalwriteoff numeric,
               disposalcarrying numeric, disposalproceeds numeric, closurewriteoff numeric, saleableeggs numeric,
               cvclose numeric, residualclose numeric, birdsclose integer, status text, note text)
LANGUAGE sql STABLE AS $$
    WITH pools AS (
        SELECT l.flockid, SUM(l.amount) AS pool
        FROM   public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', p_to) l
        WHERE  l.stage = 'Establishment' AND l.flockid IS NOT NULL
        GROUP  BY l.flockid
    )
    SELECT f.flockid, f.batchid,
           MAX(s.cvopen) FILTER (WHERE s.month IS NULL),
           COALESCE(SUM(s.charge) FILTER (WHERE s.month IS NOT NULL), 0),
           COALESCE(SUM(s.abnormalwriteoff) FILTER (WHERE s.month IS NOT NULL), 0),
           COALESCE(SUM(s.disposalcarrying) FILTER (WHERE s.month IS NOT NULL), 0),
           COALESCE(SUM(s.disposalproceeds) FILTER (WHERE s.month IS NOT NULL), 0),
           COALESCE(SUM(s.closurewriteoff) FILTER (WHERE s.month IS NOT NULL), 0),
           COALESCE(SUM(s.saleableeggs) FILTER (WHERE s.month IS NOT NULL), 0),
           COALESCE((ARRAY_AGG(s.cvclose ORDER BY s.month DESC NULLS LAST) FILTER (WHERE s.month IS NOT NULL))[1],
                    MAX(s.cvclose) FILTER (WHERE s.month IS NULL)),
           (ARRAY_AGG(s.residualclose ORDER BY s.month DESC NULLS LAST) FILTER (WHERE s.month IS NOT NULL))[1],
           (ARRAY_AGG(s.birdsclose ORDER BY s.month DESC NULLS LAST) FILTER (WHERE s.month IS NOT NULL))[1],
           COALESCE((ARRAY_AGG(s.status ORDER BY s.month DESC NULLS LAST) FILTER (WHERE s.month IS NOT NULL))[1],
                    MAX(s.status) FILTER (WHERE s.status <> 'Pool')),
           MAX(s.note)
    FROM   public.flock f
    LEFT   JOIN pools pl ON pl.flockid = f.flockid
    CROSS  JOIN LATERAL public.fnpoultryadvcost_flockschedule(p_farmid, f.flockid, p_from, p_to, COALESCE(pl.pool, 0)) s
    WHERE  f.farmid = p_farmid AND NOT COALESCE(f.isdeleted, false) AND f.startdate <= p_to
    GROUP  BY f.flockid, f.batchid;
$$;

-- ------------------------------------------------------------------ JSON for one batch
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_establishmentjson(p_farmid text, p_batchid integer, p_asof date)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_out jsonb;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.mainflockbatch b WHERE b.batchid = p_batchid AND b.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Batch not found in this company.';
    END IF;
    WITH lines AS (
        SELECT * FROM public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', p_asof) WHERE batchid = p_batchid
    ),
    fl AS (
        SELECT f.flockid, f.name, f.startdate, f.closeddate, COALESCE(f.flocktype, 'Layer') AS flocktype, ls.layingstartdate, ls.basis
        FROM   public.flock f JOIN public.fnpoultryadvcost_layingstart(p_farmid) ls ON ls.flockid = f.flockid
        WHERE  f.farmid = p_farmid AND f.batchid = p_batchid AND NOT COALESCE(f.isdeleted, false)
    )
    SELECT jsonb_build_object(
        'batchId', p_batchid, 'asOf', p_asof,
        'settings', public.fnpoultryadvcost_settingsjson(p_farmid),
        'flocks', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'flockId', fl.flockid, 'name', fl.name, 'flockType', fl.flocktype, 'startDate', fl.startdate, 'closedDate', fl.closeddate,
                'layingStartDate', fl.layingstartdate, 'layingBasis', fl.basis,
                'establishment', COALESCE((
                    SELECT jsonb_agg(jsonb_build_object('category', g.costcategory, 'stage', g.stage, 'amount', g.amt, 'estimated', g.est, 'entries', g.n)
                                     ORDER BY g.stage, g.costcategory)
                    FROM (SELECT l.costcategory, l.stage, ROUND(SUM(l.amount), 2) AS amt,
                                 ROUND(SUM(l.amount) FILTER (WHERE l.isestimate), 2) AS est, COUNT(*) AS n
                          FROM lines l WHERE l.flockid = fl.flockid AND l.stage IN ('Establishment', 'RearingNotEligible')
                          GROUP BY l.costcategory, l.stage) g), '[]'::jsonb),
                'assumptions', COALESCE((
                    SELECT jsonb_agg(to_jsonb(a) ORDER BY a.effectivefrom DESC, a.assumptionid DESC)
                    FROM public.poultryadvcostassumptions a
                    WHERE a.farmid = p_farmid AND a.flockid = fl.flockid), '[]'::jsonb),
                'schedule', COALESCE((
                    SELECT jsonb_agg(to_jsonb(s) ORDER BY s.month NULLS FIRST)
                    FROM public.fnpoultryadvcost_flockschedule(p_farmid, fl.flockid, COALESCE(fl.layingstartdate, fl.startdate), p_asof,
                             (SELECT COALESCE(SUM(l.amount), 0) FROM lines l WHERE l.flockid = fl.flockid AND l.stage = 'Establishment')) s), '[]'::jsonb))
                ORDER BY fl.name)
            FROM fl), '[]'::jsonb),
        'unplaced', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM lines l WHERE l.flockid IS NULL), '[]'::jsonb))
    INTO v_out;
    RETURN v_out;
END;
$function$;

-- The source lines behind one flock's establishment cost (drill-down).
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_flocklinesjson(p_farmid text, p_flockid integer, p_stage text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(to_jsonb(l) ORDER BY l.sourcedate, l.sourcetype, l.sourceid), '[]'::jsonb)
    FROM   public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', DATE '2999-12-31') l
    WHERE  l.flockid = p_flockid AND (p_stage IS NULL OR l.stage = p_stage);
$$;

COMMIT;
