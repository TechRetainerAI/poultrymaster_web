-- 729 self-test: a cancelled and a converted reservation appear as real rows in the Reservations report,
-- each with its own customer. Run inside BEGIN ... ROLLBACK; raises 'RESULT ...' at the end.
DO $t$
DECLARE f text; r jsonb; n_null int; n int; bad int;
BEGIN
    SELECT farmid INTO f FROM genericcarreservations WHERE status <> 'Active' GROUP BY farmid ORDER BY count(*) DESC LIMIT 1;
    IF f IS NULL THEN RAISE EXCEPTION 'SKIP: no farm has a finished reservation'; END IF;
    r := spgenericcar_reports(f, 'reservations', '2000-01-01', '2100-12-31', NULL, true);
    SELECT count(*) FILTER (WHERE e = 'null'::jsonb), count(*) INTO n_null, n FROM jsonb_array_elements(r->'rows') e;
    IF n_null > 0 THEN RAISE EXCEPTION 'FAIL 1: % null rows of %', n_null, n; END IF;
    SELECT count(*) INTO bad FROM jsonb_array_elements(r->'rows') e JOIN genericcarreservations g ON g.reservationid = (e->>'reservationId')::int
     WHERE (e->>'customerId')::int <> g.genericcustomerid OR e->>'status' <> g.status;
    IF bad > 0 THEN RAISE EXCEPTION 'FAIL 2: % rows show another reservation''s customer or status', bad; END IF;
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') e WHERE e->>'status' <> 'Active') THEN RAISE EXCEPTION 'FAIL 3: no finished reservation listed'; END IF;
    r := spgenericcar_reports(f, 'deposits', '2000-01-01', '2100-12-31', NULL, true);
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(r->'rows') e WHERE e = 'null'::jsonb) THEN RAISE EXCEPTION 'FAIL 4: null rows in deposits'; END IF;
    RAISE EXCEPTION 'RESULT (rolled back): 4/4 passed, % reservation rows', n;
END
$t$;
