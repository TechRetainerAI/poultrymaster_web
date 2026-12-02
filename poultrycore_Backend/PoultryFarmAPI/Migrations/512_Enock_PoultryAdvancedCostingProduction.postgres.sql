-- =============================================================================
-- 512_Enock_PoultryAdvancedCostingProduction
-- Advanced Flock Costing -- Phase 4: production cost per egg / crate by batch,
-- pooled egg-sale attribution and batch profitability.  (requires 509-511)
--
-- Two levels, never confused (spec Part J):
--   Level 1 -- PRODUCTION COSTING: what a batch's eggs cost to produce in a
--     month = its production-stage costs (feed and medication eaten while
--     laying, labour, overhead allocated to it ...) + the establishment charge
--     of its laying flocks, over its saleable eggs. Needs no sales at all.
--   Level 2 -- REALISED PROFITABILITY: which batch the eggs SOLD came from.
--       * a sale tagged to a flock / batch                     -> Actual
--       * an untagged sale from the pooled egg store           -> Estimated,
--         first-in-first-out through the pool of saleable eggs in production-
--         date order: eggs sold today may have been laid weeks ago, so this
--         week's production mix is NOT used to split this week's sales.
--       * more eggs sold than were ever recorded laid           -> Unattributed
--     The sale stays the only revenue record: attribution only labels it.
--
-- Advanced batch profit for a period (management view):
--     egg revenue attributed to the batch
--   - cost of those eggs (FIFO layer x that batch-month's unit cost)
--   + other sales tagged to the batch (broiler birds, manure ...)
--   + spent-layer disposal result (proceeds - carrying value released)
--   - production-stage costs that are not egg cost (broilers, rearing costs
--     the policy leaves out)
--   - abnormal mortality and closure write-offs
-- Eggs produced but not sold stay in the batch's egg inventory at cost.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ the egg-sale rule (481's)
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_iseggsale(p_product text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT COALESCE(p_product, '') ILIKE '%egg%' AND public.fnpoultrysale_byproductrole(p_product) IS NULL;
$$;

-- ------------------------------------------------------------------ Level 1: batch x month production cost
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_batchmonths(p_farmid text, p_from date, p_to date)
RETURNS TABLE (batchid integer, month date, grosseggs numeric, brokeneggs numeric, saleableeggs numeric,
               eggcost numeric, establishmentcharge numeric, othercost numeric, costbycategory jsonb,
               abnormalwriteoff numeric, closurewriteoff numeric, disposalcarrying numeric, disposalproceeds numeric,
               estimatedshare numeric, unitcost numeric)
LANGUAGE sql STABLE AS $function$
    WITH fl AS (
        SELECT f.flockid, f.batchid, COALESCE(f.flocktype, 'Layer') AS flocktype
        FROM   public.flock f WHERE f.farmid = p_farmid AND NOT COALESCE(f.isdeleted, false)
    ),
    lay AS (SELECT l.flockid, l.layingstartdate FROM public.fnpoultryadvcost_layingstart(p_farmid) l),
    eggs AS (
        SELECT fl.batchid, date_trunc('month', r.date)::date AS month,
               SUM(COALESCE(r.totalproduction, 0)) AS gross, SUM(COALESCE(r.brokeneggs, 0)) AS broken,
               SUM(GREATEST(COALESCE(r.totalproduction, 0) - COALESCE(r.brokeneggs, 0) - COALESCE(r.meatyeggs, 0)
                            - COALESCE(r.softeggs, 0) - COALESCE(r.losteggs, 0), 0)) AS saleable
        FROM   public.productionrecords r JOIN fl ON fl.flockid = r.flockid
        WHERE  r.farmid = p_farmid AND r.date >= p_from AND r.date < p_to + 1
        GROUP  BY 1, 2
    ),
    lines AS (
        SELECT l.batchid, date_trunc('month', l.sourcedate)::date AS month, l.costcategory, l.stage, l.isestimate,
               l.amount, fl.flocktype,
               -- egg cost = production-stage costs of laying flocks
               (l.stage = 'Production' AND fl.flocktype = 'Layer' AND ly.layingstartdate IS NOT NULL) AS isegg
        FROM   public.fnpoultryadvcost_flocklines(p_farmid, p_from, p_to) l
        JOIN   fl ON fl.flockid = l.flockid
        LEFT   JOIN lay ly ON ly.flockid = l.flockid
        WHERE  l.stage IN ('Production', 'RearingNotEligible')
    ),
    cost AS (
        SELECT lines.batchid, lines.month,
               SUM(lines.amount) FILTER (WHERE lines.isegg) AS eggcost,
               SUM(lines.amount) FILTER (WHERE NOT lines.isegg) AS othercost,
               SUM(lines.amount) FILTER (WHERE lines.isegg AND lines.isestimate) AS estimated,
               jsonb_object_agg(lines.costcategory || CASE WHEN lines.isegg THEN '' ELSE ':other' END, lines.total) AS bycat
        FROM (SELECT x.batchid, x.month, x.costcategory, x.isegg, bool_or(x.isestimate) AS isestimate,
                     SUM(x.amount) AS amount, SUM(x.amount) AS total
              FROM lines x GROUP BY 1, 2, 3, 4) lines
        GROUP  BY 1, 2
    ),
    pools AS (
        SELECT l.flockid, SUM(l.amount) AS pool
        FROM   public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', p_to) l
        WHERE  l.stage = 'Establishment' AND l.flockid IS NOT NULL GROUP BY 1
    ),
    sched AS (
        SELECT fl.batchid, s.month,
               SUM(s.charge) AS charge, SUM(s.abnormalwriteoff) AS wo, SUM(s.closurewriteoff) AS cw,
               SUM(s.disposalcarrying) AS dc, SUM(s.disposalproceeds) AS dp
        FROM   fl
        LEFT   JOIN pools p ON p.flockid = fl.flockid
        CROSS  JOIN LATERAL public.fnpoultryadvcost_flockschedule(p_farmid, fl.flockid, p_from, p_to, COALESCE(p.pool, 0)) s
        WHERE  fl.flocktype = 'Layer' AND s.month IS NOT NULL
        GROUP  BY 1, 2
    ),
    keys AS (SELECT batchid, month FROM eggs UNION SELECT batchid, month FROM cost UNION SELECT batchid, month FROM sched)
    SELECT k.batchid, k.month,
           COALESCE(e.gross, 0), COALESCE(e.broken, 0), COALESCE(e.saleable, 0),
           ROUND(COALESCE(c.eggcost, 0), 2), ROUND(COALESCE(sc.charge, 0), 2), ROUND(COALESCE(c.othercost, 0), 2),
           COALESCE(c.bycat, '{}'::jsonb),
           ROUND(COALESCE(sc.wo, 0), 2), ROUND(COALESCE(sc.cw, 0), 2), ROUND(COALESCE(sc.dc, 0), 2), ROUND(COALESCE(sc.dp, 0), 2),
           ROUND(COALESCE(c.estimated, 0), 2),
           CASE WHEN COALESCE(e.saleable, 0) > 0
                THEN (COALESCE(c.eggcost, 0) + COALESCE(sc.charge, 0)) / e.saleable END
    FROM   keys k
    LEFT   JOIN eggs e ON e.batchid = k.batchid AND e.month = k.month
    LEFT   JOIN cost c ON c.batchid = k.batchid AND c.month = k.month
    LEFT   JOIN sched sc ON sc.batchid = k.batchid AND sc.month = k.month;
$function$;

-- ------------------------------------------------------------------ Level 2: which batch the eggs sold came from
-- FIFO through the pool of saleable eggs, from the first record ever, so the
-- opening stock of the period is right. Tagged sales take their own batch's
-- oldest eggs first. Returns the attribution of every egg sale line in
-- [p_from, p_to].
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_eggattribution(p_farmid text, p_from date, p_to date)
RETURNS TABLE (saleid integer, salelineid integer, saledate date, product text, linequantity numeric, lineamount numeric,
               batchid integer, layermonth date, eggs numeric, revenue numeric, attribution text)
LANGUAGE plpgsql STABLE AS $function$
#variable_conflict use_variable
DECLARE
    l_batch  integer[];
    l_date   date[];
    l_rem    numeric[];
    v_n      integer;
    v_gp     integer := 1;          -- first layer that may still hold eggs
    v_bp     jsonb := '{}'::jsonb;  -- per-batch first layer that may still hold eggs
    s        record;
    v_need   numeric;
    v_take   numeric;
    v_i      integer;
    v_tag    integer;
BEGIN
    -- layers: saleable eggs per batch per production day
    SELECT array_agg(x.batchid ORDER BY x.d, x.batchid), array_agg(x.d ORDER BY x.d, x.batchid), array_agg(x.eggs ORDER BY x.d, x.batchid)
    INTO   l_batch, l_date, l_rem
    FROM (
        SELECT f.batchid, r.date::date AS d,
               SUM(GREATEST(COALESCE(r.totalproduction, 0) - COALESCE(r.brokeneggs, 0) - COALESCE(r.meatyeggs, 0)
                            - COALESCE(r.softeggs, 0) - COALESCE(r.losteggs, 0), 0)) AS eggs
        FROM   public.productionrecords r JOIN public.flock f ON f.flockid = r.flockid AND f.farmid = p_farmid
        WHERE  r.farmid = p_farmid AND r.date <= p_to
        GROUP  BY f.batchid, r.date::date
        HAVING SUM(GREATEST(COALESCE(r.totalproduction, 0) - COALESCE(r.brokeneggs, 0) - COALESCE(r.meatyeggs, 0)
                            - COALESCE(r.softeggs, 0) - COALESCE(r.losteggs, 0), 0)) > 0
    ) x;
    v_n := COALESCE(array_length(l_batch, 1), 0);

    FOR s IN
        SELECT sa.saleid, sl.salelineid, sa.saledate::date AS saledate, sl.product, sl.quantity, sl.totalamount,
               COALESCE(sa.batchid, fb.batchid) AS tagbatch
        FROM   public.sale sa
        JOIN   public.saleline sl ON sl.saleid = sa.saleid
        LEFT   JOIN public.flock fb ON fb.flockid = sa.flockid AND fb.farmid = p_farmid
        WHERE  sa.farmid = p_farmid AND sa.status = 'Posted' AND sa.saledate <= p_to
          AND  public.fnpoultryadvcost_iseggsale(sl.product) AND COALESCE(sl.quantity, 0) > 0
        ORDER  BY sa.saledate, sa.saleid, sl.salelineid
    LOOP
        v_need := s.quantity;
        v_tag := s.tagbatch;
        IF v_tag IS NOT NULL THEN
            -- the tagged batch's own oldest eggs (actual)
            v_i := COALESCE((v_bp ->> v_tag::text)::integer, 1);
            WHILE v_need > 0 AND v_i <= v_n AND l_date[v_i] <= s.saledate LOOP
                IF l_batch[v_i] = v_tag AND l_rem[v_i] > 0 THEN
                    v_take := LEAST(l_rem[v_i], v_need);
                    l_rem[v_i] := l_rem[v_i] - v_take;
                    v_need := v_need - v_take;
                    IF s.saledate >= p_from THEN
                        saleid := s.saleid; salelineid := s.salelineid; saledate := s.saledate; product := s.product;
                        linequantity := s.quantity; lineamount := s.totalamount; batchid := v_tag;
                        layermonth := date_trunc('month', l_date[v_i])::date; eggs := v_take;
                        revenue := ROUND(s.totalamount * v_take / s.quantity, 2); attribution := 'Actual';
                        RETURN NEXT;
                    END IF;
                END IF;
                EXIT WHEN v_need <= 0;
                v_i := v_i + 1;
            END LOOP;
            v_bp := v_bp || jsonb_build_object(v_tag::text, v_i);
            IF v_need > 0 AND s.saledate >= p_from THEN
                -- sold more than the batch is recorded to have laid: still that batch's sale, cost unknown
                saleid := s.saleid; salelineid := s.salelineid; saledate := s.saledate; product := s.product;
                linequantity := s.quantity; lineamount := s.totalamount; batchid := v_tag; layermonth := NULL;
                eggs := v_need; revenue := ROUND(s.totalamount * v_need / s.quantity, 2); attribution := 'ActualNoProduction';
                RETURN NEXT;
            END IF;
            CONTINUE;
        END IF;

        -- untagged: first in, first out through the whole pool (estimated)
        WHILE v_gp <= v_n AND l_rem[v_gp] <= 0 LOOP v_gp := v_gp + 1; END LOOP;
        v_i := v_gp;
        WHILE v_need > 0 AND v_i <= v_n AND l_date[v_i] <= s.saledate LOOP
            IF l_rem[v_i] > 0 THEN
                v_take := LEAST(l_rem[v_i], v_need);
                l_rem[v_i] := l_rem[v_i] - v_take;
                v_need := v_need - v_take;
                IF s.saledate >= p_from THEN
                    saleid := s.saleid; salelineid := s.salelineid; saledate := s.saledate; product := s.product;
                    linequantity := s.quantity; lineamount := s.totalamount; batchid := l_batch[v_i];
                    layermonth := date_trunc('month', l_date[v_i])::date; eggs := v_take;
                    revenue := ROUND(s.totalamount * v_take / s.quantity, 2); attribution := 'EstimatedFIFO';
                    RETURN NEXT;
                END IF;
            END IF;
            v_i := v_i + 1;
        END LOOP;
        IF v_need > 0 AND s.saledate >= p_from THEN
            saleid := s.saleid; salelineid := s.salelineid; saledate := s.saledate; product := s.product;
            linequantity := s.quantity; lineamount := s.totalamount; batchid := NULL; layermonth := NULL;
            eggs := v_need; revenue := ROUND(s.totalamount * v_need / s.quantity, 2); attribution := 'Unattributed';
            RETURN NEXT;
        END IF;
    END LOOP;
END;
$function$;

-- Eggs still in the pool at a date, by batch (closing egg inventory).
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_egginventory(p_farmid text, p_asof date)
RETURNS TABLE (batchid integer, eggs numeric)
LANGUAGE sql STABLE AS $$
    WITH produced AS (
        SELECT f.batchid, SUM(GREATEST(COALESCE(r.totalproduction, 0) - COALESCE(r.brokeneggs, 0) - COALESCE(r.meatyeggs, 0)
                                       - COALESCE(r.softeggs, 0) - COALESCE(r.losteggs, 0), 0)) AS eggs
        FROM   public.productionrecords r JOIN public.flock f ON f.flockid = r.flockid AND f.farmid = p_farmid
        WHERE  r.farmid = p_farmid AND r.date <= p_asof GROUP BY f.batchid
    ),
    sold AS (
        SELECT a.batchid, SUM(a.eggs) AS eggs FROM public.fnpoultryadvcost_eggattribution(p_farmid, DATE '1900-01-01', p_asof) a
        WHERE a.batchid IS NOT NULL AND a.layermonth IS NOT NULL GROUP BY a.batchid
    )
    SELECT p.batchid, GREATEST(p.eggs - COALESCE(s.eggs, 0), 0) FROM produced p LEFT JOIN sold s ON s.batchid = p.batchid;
$$;

-- ------------------------------------------------------------------ batch profitability for a period
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_batchprofitjson(p_farmid text, p_from date, p_to date)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_out    jsonb;
    v_first  date;
    v_epc    numeric := COALESCE(public.fnpoultry_eggspercrate(p_farmid), 30);
    v_attr   jsonb;
BEGIN
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN RAISE EXCEPTION 'Choose a period whose end is on or after its start.'; END IF;
    IF p_to - p_from > 1100 THEN RAISE EXCEPTION 'Choose a period of three years or less.'; END IF;

    -- the attribution once; the earliest month any sold egg was laid in
    SELECT COALESCE(jsonb_agg(to_jsonb(a)), '[]'::jsonb), LEAST(date_trunc('month', p_from)::date, MIN(a.layermonth))
    INTO   v_attr, v_first
    FROM   public.fnpoultryadvcost_eggattribution(p_farmid, p_from, p_to) a;
    v_first := COALESCE(v_first, date_trunc('month', p_from)::date);

    WITH
    attr AS (
        SELECT (x ->> 'batchid')::integer AS batchid, (x ->> 'layermonth')::date AS layermonth, (x ->> 'eggs')::numeric AS eggs,
               (x ->> 'revenue')::numeric AS revenue, x ->> 'attribution' AS attribution
        FROM   jsonb_array_elements(v_attr) x
    ),
    -- unit costs by whole calendar month (the layers sold may predate the period)
    unit AS (SELECT u.batchid, u.month, u.unitcost FROM public.fnpoultryadvcost_batchmonths(p_farmid, v_first, p_to) u),
    -- the period's own production figures
    bm AS (SELECT * FROM public.fnpoultryadvcost_batchmonths(p_farmid, p_from, p_to)),
    prod AS (
        SELECT bm.batchid,
               SUM(bm.grosseggs) AS gross, SUM(bm.brokeneggs) AS broken, SUM(bm.saleableeggs) AS saleable,
               SUM(bm.eggcost) AS eggcost, SUM(bm.establishmentcharge) AS charge, SUM(bm.othercost) AS othercost,
               SUM(bm.abnormalwriteoff) AS abnormal, SUM(bm.closurewriteoff) AS closure,
               SUM(bm.disposalcarrying) AS dc, SUM(bm.disposalproceeds) AS dp, SUM(bm.estimatedshare) AS estimated
        FROM bm GROUP BY bm.batchid
    ),
    cats AS (
        SELECT y.batchid, jsonb_object_agg(y.k, y.v) AS bycat FROM (
            SELECT bm.batchid, e.key AS k, SUM(e.value::numeric) AS v
            FROM bm CROSS JOIN LATERAL jsonb_each_text(bm.costbycategory) e GROUP BY 1, 2) y
        GROUP BY y.batchid
    ),
    sold AS (
        SELECT a.batchid,
               SUM(a.eggs) FILTER (WHERE a.attribution IN ('Actual', 'ActualNoProduction')) AS eggsactual,
               SUM(a.eggs) FILTER (WHERE a.attribution = 'EstimatedFIFO') AS eggsestimated,
               SUM(a.revenue) FILTER (WHERE a.attribution IN ('Actual', 'ActualNoProduction')) AS revactual,
               SUM(a.revenue) FILTER (WHERE a.attribution = 'EstimatedFIFO') AS revestimated,
               SUM(a.eggs * u.unitcost) FILTER (WHERE u.unitcost IS NOT NULL) AS cogs,
               SUM(a.eggs) FILTER (WHERE u.unitcost IS NULL) AS cogsunknowneggs
        FROM   attr a LEFT JOIN unit u ON u.batchid = a.batchid AND u.month = a.layermonth
        WHERE  a.batchid IS NOT NULL
        GROUP  BY a.batchid
    ),
    -- other sales tagged to the batch: everything except eggs and layers' bird sales
    -- (a layer bird sale is the disposal, already in the flock schedule)
    other AS (
        SELECT COALESCE(sa.batchid, f.batchid) AS batchid, SUM(sa.totalamount) AS revenue
        FROM   public.sale sa
        LEFT   JOIN public.flock f ON f.flockid = sa.flockid AND f.farmid = p_farmid
        WHERE  sa.farmid = p_farmid AND sa.status = 'Posted' AND sa.saledate BETWEEN p_from AND p_to
          AND  COALESCE(sa.batchid, f.batchid) IS NOT NULL
          AND  NOT public.fnpoultryadvcost_iseggsale(sa.product)
          AND  NOT (public.fnpoultrysale_isbirdsale(sa.product) AND COALESCE(f.flocktype, 'Layer') = 'Layer' AND sa.flockid IS NOT NULL)
        GROUP  BY 1
    ),
    inv AS (SELECT * FROM public.fnpoultryadvcost_egginventory(p_farmid, p_to)),
    part AS (SELECT * FROM public.fnpoultryadvcost_batchparticipation(p_farmid)),
    rws AS (
        SELECT b.batchid, b.batchcode, b.batchname, p.participates,
               COALESCE(pr.gross, 0) AS gross, COALESCE(pr.broken, 0) AS broken, COALESCE(pr.saleable, 0) AS saleable,
               COALESCE(pr.eggcost, 0) AS eggcost, COALESCE(pr.charge, 0) AS charge, COALESCE(pr.othercost, 0) AS othercost,
               COALESCE(pr.abnormal, 0) AS abnormal, COALESCE(pr.closure, 0) AS closure,
               COALESCE(pr.dc, 0) AS dc, COALESCE(pr.dp, 0) AS dp, COALESCE(pr.estimated, 0) AS estimated,
               COALESCE(c.bycat, '{}'::jsonb) AS bycat,
               COALESCE(s.eggsactual, 0) AS eggsactual, COALESCE(s.eggsestimated, 0) AS eggsestimated,
               COALESCE(s.revactual, 0) AS revactual, COALESCE(s.revestimated, 0) AS revestimated,
               COALESCE(s.cogs, 0) AS cogs, COALESCE(s.cogsunknowneggs, 0) AS cogsunknown,
               COALESCE(o.revenue, 0) AS otherrevenue, COALESCE(i.eggs, 0) AS closingeggs
        FROM   public.mainflockbatch b
        JOIN   part p ON p.batchid = b.batchid
        LEFT   JOIN prod pr ON pr.batchid = b.batchid
        LEFT   JOIN cats c ON c.batchid = b.batchid
        LEFT   JOIN sold s ON s.batchid = b.batchid
        LEFT   JOIN other o ON o.batchid = b.batchid
        LEFT   JOIN inv i ON i.batchid = b.batchid
        WHERE  b.farmid = p_farmid
          AND  (pr.batchid IS NOT NULL OR s.batchid IS NOT NULL OR o.batchid IS NOT NULL OR COALESCE(i.eggs, 0) > 0)
    )
    SELECT jsonb_build_object(
        'startDate', p_from, 'endDate', p_to, 'eggsPerCrate', v_epc,
        'coverage', jsonb_build_object(
            'batches', (SELECT COUNT(*) FROM part), 'analysed', (SELECT COUNT(*) FROM part WHERE part.participates),
            'notAnalysed', COALESCE((SELECT jsonb_agg(b.batchcode ORDER BY b.batchcode) FROM part JOIN public.mainflockbatch b ON b.batchid = part.batchid
                                     WHERE NOT part.participates), '[]'::jsonb)),
        'batches', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'batchId', r.batchid, 'batchCode', r.batchcode, 'batchName', r.batchname, 'participates', r.participates,
            'grossEggs', r.gross, 'brokenEggs', r.broken, 'saleableEggs', r.saleable,
            'eggCost', ROUND(r.eggcost, 2), 'establishmentCharge', ROUND(r.charge, 2),
            'productionCost', ROUND(r.eggcost + r.charge, 2),
            'costPerEgg', CASE WHEN r.saleable > 0 THEN ROUND((r.eggcost + r.charge) / r.saleable, 4) END,
            'costPerCrate', CASE WHEN r.saleable > 0 THEN ROUND((r.eggcost + r.charge) / r.saleable * v_epc, 2) END,
            'estimatedCost', ROUND(r.estimated, 2),
            'costByCategory', r.bycat,
            'eggsSoldActual', r.eggsactual, 'eggsSoldEstimated', r.eggsestimated,
            'eggRevenueActual', ROUND(r.revactual, 2), 'eggRevenueEstimated', ROUND(r.revestimated, 2),
            'costOfEggsSold', ROUND(r.cogs, 2), 'eggsSoldCostUnknown', r.cogsunknown,
            'otherRevenue', ROUND(r.otherrevenue, 2),
            'disposalProceeds', ROUND(r.dp, 2), 'disposalCarrying', ROUND(r.dc, 2), 'disposalResult', ROUND(r.dp - r.dc, 2),
            'otherCost', ROUND(r.othercost, 2), 'abnormalMortality', ROUND(r.abnormal, 2), 'closureWriteOff', ROUND(r.closure, 2),
            'closingEggInventory', r.closingeggs,
            'profit', ROUND(r.revactual + r.revestimated - r.cogs + r.otherrevenue + (r.dp - r.dc) - r.othercost - r.abnormal - r.closure, 2),
            'productionCostStatus', CASE WHEN r.saleable <= 0 THEN 'NotAvailable' WHEN r.estimated > 0 THEN 'Estimated' ELSE 'Available' END,
            'profitStatus', CASE
                WHEN r.eggsactual + r.eggsestimated = 0 AND r.otherrevenue = 0 AND r.dp = 0 THEN 'NotYetAvailable'
                WHEN r.cogsunknown > 0 THEN 'Partial'
                WHEN r.eggsestimated > 0 OR r.estimated > 0 THEN 'Estimated'
                ELSE 'Actual' END)
            ORDER BY r.batchcode) FROM rws r), '[]'::jsonb),
        'unattributedEggSales', (SELECT jsonb_build_object('eggs', COALESCE(SUM(a.eggs), 0), 'revenue', COALESCE(SUM(a.revenue), 0))
                                 FROM attr a WHERE a.batchid IS NULL),
        'eggSalesTotal', (SELECT jsonb_build_object('eggs', COALESCE(SUM(a.eggs), 0), 'revenue', COALESCE(SUM(a.revenue), 0)) FROM attr a))
    INTO v_out;
    RETURN v_out;
END;
$function$;

-- The attribution of each egg sale in a period (drill-down).
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_eggattributionjson(p_farmid text, p_from date, p_to date)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(to_jsonb(a) || jsonb_build_object('batchCode', b.batchcode) ORDER BY a.saledate, a.saleid, a.salelineid, a.layermonth),
                    '[]'::jsonb)
    FROM   public.fnpoultryadvcost_eggattribution(p_farmid, p_from, p_to) a
    LEFT   JOIN public.mainflockbatch b ON b.batchid = a.batchid AND b.farmid = p_farmid;
$$;

COMMIT;
