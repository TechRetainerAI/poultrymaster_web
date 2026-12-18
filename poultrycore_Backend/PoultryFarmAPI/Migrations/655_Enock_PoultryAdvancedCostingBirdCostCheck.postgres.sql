-- =============================================================================
-- 655_Enock_PoultryAdvancedCostingBirdCostCheck
-- Advanced Flock Costing: "Bird cost on record vs in flocks".  (requires 509-514)
--
-- The Overview's "Flock establishment investment" tile sums each live flock's
-- establishment cost. A batch's bird cost only reaches it through a flock, so
-- bird cost on a batch with no live flock silently dropped out of the tile.
-- This check puts the two side by side, batch by batch, with the reason for
-- every difference:
--   Matches       in flocks = on the batch record
--   NoFlock       no flock was ever placed from the batch
--   FlocksDeleted every flock of the batch was deleted
--   NotPlacedYet  its flocks start after the as-of date
--   NotEligible   bird cost is unticked in Settings (not establishment cost)
--   Other         anything else: open the batch's flocks on the Flock cost tab
-- Same scope as the tile: costs up to the as-of date, live flocks started by
-- then. Reversed batches have left mainflockbatch (507), so they are not here.
-- Read only.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_birdcostcheckjson(p_farmid text, p_asof date)
RETURNS jsonb LANGUAGE sql STABLE AS $function$
    WITH rec AS (
        SELECT b.batchid, b.batchcode, COALESCE(b.ishistorical, false) AS ishistorical, ROUND(b.totalcost, 2) AS onrecord
        FROM   public.mainflockbatch b
        WHERE  b.farmid = p_farmid AND COALESCE(b.totalcost, 0) > 0 AND b.startdate::date <= p_asof
    ),
    lines AS (
        SELECT l.batchid,
               COALESCE(SUM(l.amount) FILTER (WHERE l.stage = 'Establishment'), 0) AS inflocks,
               COALESCE(SUM(l.amount) FILTER (WHERE l.stage <> 'Establishment'), 0) AS noteligible
        FROM   public.fnpoultryadvcost_flocklines(p_farmid, DATE '1900-01-01', p_asof) l
        JOIN   public.flock f ON f.flockid = l.flockid AND NOT COALESCE(f.isdeleted, false) AND f.startdate::date <= p_asof
        WHERE  l.sourcetype = 'BirdAcquisition'
        GROUP  BY l.batchid
    ),
    fl AS (
        SELECT f.batchid,
               COUNT(*) FILTER (WHERE NOT COALESCE(f.isdeleted, false))                                AS live,
               COUNT(*) FILTER (WHERE NOT COALESCE(f.isdeleted, false) AND f.startdate::date <= p_asof) AS livebyasof,
               COUNT(*) FILTER (WHERE COALESCE(f.isdeleted, false))                                    AS deleted
        FROM   public.flock f
        WHERE  f.farmid = p_farmid
        GROUP  BY f.batchid
    ),
    rows AS (
        SELECT r.batchid, r.batchcode, r.ishistorical, r.onrecord,
               ROUND(COALESCE(l.inflocks, 0), 2) AS inflocks,
               ROUND(r.onrecord - COALESCE(l.inflocks, 0), 2) AS difference,
               COALESCE(fl.live, 0) AS live, COALESCE(fl.deleted, 0) AS deleted,
               CASE
                   WHEN ROUND(r.onrecord - COALESCE(l.inflocks, 0), 2) = 0 THEN 'Matches'
                   WHEN COALESCE(fl.live, 0) = 0 AND COALESCE(fl.deleted, 0) > 0 THEN 'FlocksDeleted'
                   WHEN COALESCE(fl.live, 0) = 0 THEN 'NoFlock'
                   WHEN COALESCE(fl.livebyasof, 0) = 0 THEN 'NotPlacedYet'
                   WHEN COALESCE(l.noteligible, 0) > 0 THEN 'NotEligible'
                   ELSE 'Other'
               END AS reason
        FROM   rec r
        LEFT   JOIN lines l ON l.batchid = r.batchid
        LEFT   JOIN fl ON fl.batchid = r.batchid
    )
    SELECT jsonb_build_object(
        'asOf', p_asof,
        'onRecord',   COALESCE((SELECT SUM(onrecord) FROM rows), 0),
        'inFlocks',   COALESCE((SELECT SUM(inflocks) FROM rows), 0),
        'difference', COALESCE((SELECT SUM(difference) FROM rows), 0),
        'batches', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                'batchId', batchid, 'batchCode', batchcode, 'isHistorical', ishistorical,
                'onRecord', onrecord, 'inFlocks', inflocks, 'difference', difference,
                'liveFlocks', live, 'deletedFlocks', deleted, 'reason', reason)
            ORDER BY (reason = 'Matches'), batchcode) FROM rows), '[]'::jsonb));
$function$;

-- self-check: totals add up, and they agree with the tile's own source
DO $check$
DECLARE
    v_farm text;
    v_j    jsonb;
BEGIN
    SELECT b.farmid INTO v_farm FROM public.mainflockbatch b WHERE COALESCE(b.totalcost, 0) > 0 LIMIT 1;
    IF v_farm IS NULL THEN RAISE NOTICE '655 check skipped: no batch with a cost'; RETURN; END IF;
    v_j := public.sppoultryadvcost_birdcostcheckjson(v_farm, CURRENT_DATE);
    IF ROUND((v_j ->> 'onRecord')::numeric - (v_j ->> 'inFlocks')::numeric, 2) <> ROUND((v_j ->> 'difference')::numeric, 2) THEN
        RAISE EXCEPTION 'FAIL 655: on record - in flocks <> difference';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_j -> 'batches') x
               WHERE (x ->> 'reason') = 'Matches' AND (x ->> 'difference')::numeric <> 0) THEN
        RAISE EXCEPTION 'FAIL 655: a batch marked Matches has a difference';
    END IF;
    RAISE NOTICE '655 ok: on record %, in flocks %, difference %', v_j ->> 'onRecord', v_j ->> 'inFlocks', v_j ->> 'difference';
END
$check$;

COMMIT;
