-- 514: Advanced Flock Costing -- data completeness.
-- Self-contained: BEGIN ... ROLLBACK.
BEGIN;
DO $$
DECLARE
    v_farm text;
    v_c    jsonb;
    v_n    bigint;
    v_x    numeric;
BEGIN
    -- the company with the most activity in the period, so the split is tested on real costs
    SELECT p.farmid INTO v_farm FROM productionrecords p WHERE p.date >= current_date - 120
    GROUP BY p.farmid ORDER BY count(*) DESC LIMIT 1;
    v_c := sppoultryadvcost_completenessjson(v_farm, current_date - 120, current_date);

    -- 1. every input has one of the five statuses
    SELECT count(*) INTO v_n FROM jsonb_array_elements(v_c -> 'batches') b CROSS JOIN LATERAL jsonb_array_elements(b -> 'items') i
    WHERE i ->> 'status' NOT IN ('Actual', 'UserAllocated', 'Estimated', 'Missing', 'NotApplicable');
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 514.1: % item(s) with an unknown status', v_n; END IF;
    SELECT count(*) INTO v_n FROM jsonb_array_elements(v_c -> 'batches') b WHERE jsonb_array_length(b -> 'items') <> 12;
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 514.1: % batch(es) missing inputs', v_n; END IF;
    RAISE NOTICE 'ok 514.1 % batch(es), 12 inputs each, every one Actual / UserAllocated / Estimated / Missing / NotApplicable', jsonb_array_length(v_c -> 'batches');

    -- 2. eligible cost = direct + allocated (user / estimated) + excluded + unallocated, to the cent
    SELECT (v_c -> 'farm' ->> 'eligibleCost')::numeric
         - (v_c -> 'farm' ->> 'direct')::numeric - (v_c -> 'farm' ->> 'allocatedUser')::numeric
         - (v_c -> 'farm' ->> 'allocatedEstimated')::numeric - (v_c -> 'farm' ->> 'excluded')::numeric
         - (v_c -> 'farm' ->> 'unallocated')::numeric INTO v_x;
    IF (v_c -> 'farm' ->> 'eligibleCost')::numeric = 0 THEN RAISE EXCEPTION 'FAIL 514.2: no eligible cost to test the split on'; END IF;
    IF abs(v_x) > 0.01 THEN RAISE EXCEPTION 'FAIL 514.2: eligible cost does not split exactly (off by %): %', v_x, v_c -> 'farm'; END IF;
    RAISE NOTICE 'ok 514.2 eligible cost splits exactly into direct / allocated / excluded / unallocated: %', v_c -> 'farm';

    -- 3. no assumption yet -> the productive-life input says Missing wherever flocks are laying
    SELECT count(*) INTO v_n FROM jsonb_array_elements(v_c -> 'batches') b CROSS JOIN LATERAL jsonb_array_elements(b -> 'items') i
    WHERE i ->> 'key' = 'ProductiveLife' AND i ->> 'status' = 'Actual'
      AND NOT EXISTS (SELECT 1 FROM poultryadvcostassumptions a WHERE a.farmid = v_farm AND a.status = 'Active');
    IF v_n > 0 THEN RAISE EXCEPTION 'FAIL 514.3: productive life reported as known with no assumption entered'; END IF;
    RAISE NOTICE 'ok 514.3 a missing assumption is reported as Missing, never as known';

    RAISE NOTICE 'poultry 514: all checks passed';
END
$$;
ROLLBACK;
