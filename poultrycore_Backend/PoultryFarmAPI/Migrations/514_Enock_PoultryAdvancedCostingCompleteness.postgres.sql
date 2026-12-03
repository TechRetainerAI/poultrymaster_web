-- =============================================================================
-- 514_Enock_PoultryAdvancedCostingCompleteness
-- Advanced Flock Costing -- Phase 6: Data Completeness and Allocation Review
-- (spec Part M).  (requires 509-513)
--
-- For each batch and period, every input the advanced figures need, with how
-- it is known:  Actual | UserAllocated | Estimated | Missing | NotApplicable,
-- and the share of eligible source cost that is attributed. No overall
-- "accuracy %" is invented: the page shows what is known, per input.
-- Read only.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_completenessjson(p_farmid text, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_out jsonb;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a period whose end is on or after its start.'; END IF;
    IF p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose a period of three years or less.'; END IF;

    WITH
    part AS (SELECT * FROM public.fnpoultryadvcost_batchparticipation(p_farmid)),
    fl AS (
        SELECT f.flockid, f.batchid, COALESCE(f.flocktype, 'Layer') AS flocktype, f.startdate, f.closeddate,
               l.layingstartdate, l.basis AS layingbasis
        FROM   public.flock f JOIN public.fnpoultryadvcost_layingstart(p_farmid) l ON l.flockid = f.flockid
        WHERE  f.farmid = p_farmid AND NOT COALESCE(f.isdeleted, false)
          AND  f.startdate <= p_to AND (f.closeddate IS NULL OR f.closeddate >= p_from)
    ),
    -- all-time lines up to the period end (establishment needs history), and the period's own
    life AS (SELECT * FROM public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', p_to)),
    per  AS (SELECT * FROM life WHERE sourcedate >= p_from),
    asm  AS (
        SELECT DISTINCT ON (a.flockid) a.flockid, a.residualmethod, a.isestimate, a.kind
        FROM   public.poultryadvcostassumptions a
        WHERE  a.farmid = p_farmid AND a.status = 'Active' AND a.effectivefrom <= p_to
        ORDER  BY a.flockid, a.effectivefrom DESC
    ),
    recs AS (
        SELECT r.flockid, COUNT(DISTINCT r.date) AS days
        FROM   public.productionrecords r WHERE r.farmid = p_farmid AND r.date BETWEEN p_from AND p_to GROUP BY r.flockid
    ),
    attr AS (
        SELECT a.batchid, SUM(a.eggs) FILTER (WHERE a.attribution LIKE 'Actual%') AS actual, SUM(a.eggs) FILTER (WHERE a.attribution = 'EstimatedFIFO') AS est
        FROM   public.fnpoultryadvcost_eggattribution(p_farmid, p_from, p_to) a GROUP BY a.batchid
    ),
    disp AS (
        SELECT f.batchid, COUNT(*) AS n
        FROM   public.sale s JOIN public.flock f ON f.flockid = s.flockid AND f.farmid = p_farmid
        WHERE  s.farmid = p_farmid AND s.status = 'Posted' AND s.saledate BETWEEN p_from AND p_to
          AND  public.fnpoultrysale_isbirdsale(s.product) AND COALESCE(f.flocktype, 'Layer') = 'Layer'
        GROUP  BY f.batchid
    ),
    -- one status per batch per input
    b AS (
        SELECT mb.batchid, mb.batchcode, p.participates,
               COUNT(fl.flockid) AS flocks,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer') AS layers,
               COALESCE(mb.totalcost, 0) > 0 AS hasbirdcost, mb.ishistorical,
               EXISTS (SELECT 1 FROM life l WHERE l.batchid = mb.batchid AND l.stage = 'Establishment' AND l.sourcetype = 'ProductionFeed') AS prefeed,
               EXISTS (SELECT 1 FROM life l WHERE l.batchid = mb.batchid AND l.stage = 'Establishment' AND l.sourcetype = 'ProductionMedication') AS premed,
               EXISTS (SELECT 1 FROM life l WHERE l.batchid = mb.batchid AND l.sourcetype = 'HistoricalCost' AND l.stage = 'Establishment' AND l.costcategory IN ('Feed', 'Medication')) AS prehist,
               (SELECT string_agg(DISTINCT l.attribution, ',') FROM per l WHERE l.batchid = mb.batchid AND l.costcategory = 'Labour') AS labourattr,
               (SELECT string_agg(DISTINCT l.attribution, ',') FROM per l WHERE l.batchid = mb.batchid AND l.costcategory IN ('Utilities', 'Overhead', 'Depreciation')) AS overheadattr,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer' AND fl.layingstartdate IS NULL) AS nolaying,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer' AND fl.layingbasis = 'StatedEstimate') AS estlaying,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer' AND fl.layingstartdate IS NOT NULL AND fl.layingstartdate <= p_to AND a.flockid IS NULL) AS noassumption,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer' AND a.flockid IS NOT NULL AND a.isestimate) AS estassumption,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer' AND a.flockid IS NOT NULL AND a.residualmethod = 'None') AS noresidual,
               COUNT(fl.flockid) FILTER (WHERE fl.flocktype = 'Layer' AND fl.layingstartdate IS NOT NULL AND fl.layingstartdate <= p_to) AS laying,
               COALESCE(SUM(GREATEST(LEAST(p_to, COALESCE(fl.closeddate, p_to)) - GREATEST(p_from, fl.layingstartdate) + 1, 0))
                        FILTER (WHERE fl.layingstartdate IS NOT NULL AND fl.layingstartdate <= p_to), 0) AS layingdays,
               COALESCE(SUM(LEAST(rc.days, GREATEST(LEAST(p_to, COALESCE(fl.closeddate, p_to)) - GREATEST(p_from, fl.layingstartdate) + 1, 0)))
                        FILTER (WHERE fl.layingstartdate IS NOT NULL AND fl.layingstartdate <= p_to), 0) AS recorddays,
               EXISTS (SELECT 1 FROM per l WHERE l.batchid = mb.batchid AND l.stage = 'Production') AS prodcost,
               COALESCE(at.actual, 0) AS soldactual, COALESCE(at.est, 0) AS soldest,
               COUNT(fl.flockid) FILTER (WHERE fl.closeddate BETWEEN p_from AND p_to) AS closed,
               COALESCE(MAX(d.n), 0) AS disposals
        FROM   public.mainflockbatch mb
        JOIN   part p ON p.batchid = mb.batchid
        LEFT   JOIN fl ON fl.batchid = mb.batchid
        LEFT   JOIN asm a ON a.flockid = fl.flockid
        LEFT   JOIN recs rc ON rc.flockid = fl.flockid
        LEFT   JOIN attr at ON at.batchid = mb.batchid
        LEFT   JOIN disp d ON d.batchid = mb.batchid
        WHERE  mb.farmid = p_farmid
        GROUP  BY mb.batchid, mb.batchcode, p.participates, mb.totalcost, mb.ishistorical, at.actual, at.est
        HAVING COUNT(fl.flockid) > 0
    ),
    s AS (SELECT * FROM public.fnpoultryadvcost_sources(p_farmid, p_from, p_to) WHERE eligible)
    SELECT jsonb_build_object(
        'startDate', p_from, 'endDate', p_to,
        'farm', jsonb_build_object(
            'eligibleCost', COALESCE((SELECT SUM(s.amount) FROM s), 0),
            'direct', COALESCE((SELECT SUM(s.allocatedamount) FROM s WHERE s.attributionstatus = 'Direct'), 0),
            'allocatedUser', COALESCE((SELECT SUM(s.allocatedamount) FROM s WHERE s.attributionstatus IN ('Allocated', 'PartlyAllocated') AND s.attribution = 'UserDefined'), 0),
            'allocatedEstimated', COALESCE((SELECT SUM(s.allocatedamount) FROM s WHERE s.attributionstatus IN ('Allocated', 'PartlyAllocated') AND s.attribution = 'SystemEstimated'), 0),
            'excluded', COALESCE((SELECT SUM(s.amount) FROM s WHERE s.attributionstatus = 'Excluded'), 0),
            'unallocated', COALESCE((SELECT SUM(s.unallocatedamount) FROM s), 0),
            'pendingSuggestions', (SELECT COUNT(*) FROM s WHERE s.pendingdecisionid IS NOT NULL),
            'needsReview', (SELECT COUNT(*) FROM s WHERE s.attributionstatus = 'NeedsReview'),
            'orphans', (SELECT COUNT(*) FROM public.fnpoultryadvcost_orphandecisions(p_farmid))),
        'batches', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'batchId', b.batchid, 'batchCode', b.batchcode, 'participates', b.participates, 'flocks', b.flocks,
            'items', jsonb_build_array(
                jsonb_build_object('key', 'BirdAcquisition', 'label', 'Bird acquisition cost',
                    'status', CASE WHEN b.hasbirdcost THEN 'Actual' ELSE 'Missing' END,
                    'note', CASE WHEN NOT b.hasbirdcost THEN 'No cost on the batch. Correct the batch, or add a historical cost entry.' WHEN b.ishistorical THEN 'Bought before tracking' END),
                jsonb_build_object('key', 'PreLayFeed', 'label', 'Pre-laying feed eaten',
                    'status', CASE WHEN b.layers = 0 THEN 'NotApplicable' WHEN b.prefeed THEN 'Actual' WHEN b.prehist THEN 'Estimated' ELSE 'Missing' END,
                    'note', CASE WHEN b.layers > 0 AND NOT b.prefeed AND NOT b.prehist THEN 'No feed recorded before laying (fine for point-of-lay birds).' END),
                jsonb_build_object('key', 'PreLayMedication', 'label', 'Pre-laying medication',
                    'status', CASE WHEN b.layers = 0 THEN 'NotApplicable' WHEN b.premed THEN 'Actual' WHEN b.prehist THEN 'Estimated' ELSE 'Missing' END),
                jsonb_build_object('key', 'Labour', 'label', 'Labour',
                    'status', CASE WHEN b.labourattr IS NULL THEN 'Missing' WHEN b.labourattr LIKE '%SystemEstimated%' THEN 'Estimated'
                                   WHEN b.labourattr LIKE '%UserDefined%' THEN 'UserAllocated' ELSE 'Actual' END,
                    'note', CASE WHEN b.labourattr IS NULL THEN 'No labour reached this batch in the period. Assign staff to batches or allocate payroll.' END),
                jsonb_build_object('key', 'Overhead', 'label', 'Utilities and overhead',
                    'status', CASE WHEN b.overheadattr IS NULL THEN 'Missing' WHEN b.overheadattr LIKE '%SystemEstimated%' THEN 'Estimated'
                                   WHEN b.overheadattr LIKE '%UserDefined%' THEN 'UserAllocated' ELSE 'Actual' END),
                jsonb_build_object('key', 'LayingStart', 'label', 'Laying start dates',
                    'status', CASE WHEN b.layers = 0 THEN 'NotApplicable' WHEN b.nolaying = b.layers THEN 'Missing'
                                   WHEN b.estlaying > 0 THEN 'Estimated' ELSE 'Actual' END,
                    'note', CASE WHEN b.layers > 0 AND b.nolaying > 0 THEN format('%s of %s layer flock(s) not laying yet', b.nolaying, b.layers) END),
                jsonb_build_object('key', 'ProductiveLife', 'label', 'Productive-life assumptions',
                    'status', CASE WHEN b.laying = 0 THEN 'NotApplicable' WHEN b.noassumption > 0 THEN 'Missing'
                                   WHEN b.estassumption > 0 THEN 'Estimated' ELSE 'Actual' END,
                    'note', CASE WHEN b.noassumption > 0 THEN format('%s laying flock(s) without one: their establishment cost is not being charged', b.noassumption) END),
                jsonb_build_object('key', 'Residual', 'label', 'Residual (spent-layer) value',
                    'status', CASE WHEN b.laying = 0 OR b.laying = b.noassumption THEN 'NotApplicable' WHEN b.noresidual > 0 THEN 'Missing' ELSE 'Estimated' END,
                    'note', CASE WHEN b.noresidual > 0 THEN 'No residual entered: the whole cost is charged to the laying life.' END),
                jsonb_build_object('key', 'EggRecords', 'label', 'Egg production records',
                    'status', CASE WHEN b.layingdays = 0 THEN 'NotApplicable' WHEN b.recorddays >= b.layingdays THEN 'Actual'
                                   WHEN b.recorddays = 0 THEN 'Missing' ELSE 'Estimated' END,
                    'note', CASE WHEN b.layingdays > 0 AND b.recorddays < b.layingdays THEN format('Records on %s of %s laying flock-days', b.recorddays, b.layingdays) END),
                jsonb_build_object('key', 'ProductionCost', 'label', 'Production costs attributed',
                    'status', CASE WHEN b.laying = 0 THEN 'NotApplicable' WHEN b.prodcost THEN 'Actual' ELSE 'Missing' END),
                jsonb_build_object('key', 'EggSales', 'label', 'Egg-sale attribution',
                    'status', CASE WHEN b.soldactual + b.soldest = 0 THEN 'NotApplicable' WHEN b.soldest > 0 THEN 'Estimated' ELSE 'Actual' END,
                    'note', CASE WHEN b.soldest > 0 THEN format('%s eggs from the pooled store (oldest first); %s named on the sale', b.soldest, b.soldactual) END),
                jsonb_build_object('key', 'SpentLayers', 'label', 'Spent-layer sales',
                    'status', CASE WHEN b.disposals > 0 THEN 'Actual' WHEN b.closed > 0 THEN 'Missing' ELSE 'NotApplicable' END,
                    'note', CASE WHEN b.closed > 0 AND b.disposals = 0 THEN 'A flock closed in the period with no bird sale against it.' END)))
            ORDER BY b.batchcode) FROM b), '[]'::jsonb))
    INTO v_out;
    RETURN v_out;
END;
$function$;

COMMIT;
