-- =============================================================================
-- 539  Medications & Vaccinations, part 2: administrations, planner link,
--      egg withdrawal, reports.                              Needs 538 first.
-- =============================================================================
-- An ADMINISTRATION is what was actually given to birds on a day: one or more
-- products (lines), each split across one or more flocks (targets).
--
-- It is NOT a second stock ledger. Each target becomes a medication line on
-- that flock's production record for the day -- the same single path Treatment
-- Campaigns, Feed Usage and the production form already use -- so stock,
-- lot draws, cost and the consumption expense (only for deferred lots) all come
-- from the existing sync, exactly once. The administration keeps the WHY and
-- WHO (type, route, reason, health record, responsible person, vet, chosen lot,
-- withdrawal) and points at the production records it changed.
--
-- User decision (2026-12-01): a flock with no production record for the day
-- gets a NON-production record, using the Feed Usage mechanism
-- (productionrecords.sourcetype = 'FeedUsage'): it holds the medicine but does
-- NOT count as production filled; production entry later takes it over.
--
-- Correcting = reverse (reason required, append-only) and record again.
-- A repeated request key returns the first administration instead of posting
-- a second one.
-- Idempotent; safe to re-run.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS poultrymedadministrations (
    poultrymedadministrationid serial PRIMARY KEY,
    farmid              text    NOT NULL,
    adminno             text    NOT NULL,
    administereddate    date    NOT NULL,
    administeredtime    time,
    admintype           text    NOT NULL CHECK (admintype IN ('Vaccination', 'Medication', 'Vitamin/Supplement', 'Other')),
    route               text,
    reason              text,
    healthrecordid      integer,
    scope               text    NOT NULL CHECK (scope IN ('Flock', 'Batch', 'Flocks')),
    batchid             integer,
    batchname           text,
    splitbasis          text    CHECK (splitbasis IS NULL OR splitbasis IN ('ByBirds', 'Equally', 'Manual', 'Percent')),
    responsible         text,
    veterinarian        text,
    lifecycleflockid    integer,
    lifecyclemilestoneid integer,
    lifecycleoccurrence integer,
    notes               text,
    status              text    NOT NULL DEFAULT 'Posted' CHECK (status IN ('Posted', 'Reversed')),
    totalcost           numeric(14,2) NOT NULL DEFAULT 0,
    flockcount          integer NOT NULL DEFAULT 0,
    createdrecords      integer NOT NULL DEFAULT 0,
    requestkey          text,
    postedby            text    NOT NULL,
    postedatutc         timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    reversedby          text,
    reversedatutc       timestamp,
    reversalreason      text,
    CONSTRAINT uq_poultrymedadmin_no UNIQUE (farmid, adminno)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_poultrymedadmin_request ON poultrymedadministrations (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_poultrymedadmin_date ON poultrymedadministrations (farmid, administereddate);
CREATE INDEX IF NOT EXISTS ix_poultrymedadmin_health ON poultrymedadministrations (farmid, healthrecordid) WHERE healthrecordid IS NOT NULL;

CREATE TABLE IF NOT EXISTS poultrymedadministrationlines (
    poultrymedadministrationlineid serial PRIMARY KEY,
    poultrymedadministrationid integer NOT NULL REFERENCES poultrymedadministrations (poultrymedadministrationid),
    farmid              text    NOT NULL,
    poultryrawmaterialitemid integer NOT NULL,
    itemname            text    NOT NULL,
    unitofmeasure       text,
    lotid               integer,            -- the lot the farmer picked; NULL = the item's own order (FEFO)
    lotchoicereason     text,
    quantity            numeric(18,4) NOT NULL CHECK (quantity > 0),
    birdstreated        integer,
    doseinstructions    text,               -- as written on the label / by the vet; never generated
    eggwithdrawaldays   integer CHECK (eggwithdrawaldays IS NULL OR eggwithdrawaldays BETWEEN 0 AND 365),
    meatwithdrawaldays  integer CHECK (meatwithdrawaldays IS NULL OR meatwithdrawaldays BETWEEN 0 AND 365),
    withdrawalsource    text    NOT NULL DEFAULT 'Not verified',
    totalcost           numeric(14,2) NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_poultrymedadminlines_admin ON poultrymedadministrationlines (poultrymedadministrationid);
CREATE INDEX IF NOT EXISTS ix_poultrymedadminlines_item ON poultrymedadministrationlines (farmid, poultryrawmaterialitemid);

CREATE TABLE IF NOT EXISTS poultrymedadministrationtargets (
    poultrymedadministrationtargetid serial PRIMARY KEY,
    poultrymedadministrationid integer NOT NULL REFERENCES poultrymedadministrations (poultrymedadministrationid),
    poultrymedadministrationlineid integer NOT NULL REFERENCES poultrymedadministrationlines (poultrymedadministrationlineid),
    farmid              text    NOT NULL,
    flockid             integer NOT NULL,
    flockname           text,
    batchid             integer,
    productionrecordid  integer NOT NULL,
    createdrecord       boolean NOT NULL DEFAULT FALSE,
    quantity            numeric(18,4) NOT NULL CHECK (quantity > 0),
    birds               integer,
    unitcost            numeric(18,6),
    totalcost           numeric(14,2),
    reversalnote        text
);
CREATE INDEX IF NOT EXISTS ix_poultrymedadmintargets_admin ON poultrymedadministrationtargets (poultrymedadministrationid);
CREATE INDEX IF NOT EXISTS ix_poultrymedadmintargets_flock ON poultrymedadministrationtargets (farmid, flockid);

CREATE OR REPLACE FUNCTION public.fnpoultrymedadmin_nodelete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Administrations are never deleted. Reverse the administration instead.';
END $$;
DROP TRIGGER IF EXISTS trg_poultrymedadmin_nodelete ON poultrymedadministrations;
CREATE TRIGGER trg_poultrymedadmin_nodelete BEFORE DELETE ON poultrymedadministrations
    FOR EACH ROW EXECUTE FUNCTION public.fnpoultrymedadmin_nodelete();
DROP TRIGGER IF EXISTS trg_poultrymedadminlines_nodelete ON poultrymedadministrationlines;
CREATE TRIGGER trg_poultrymedadminlines_nodelete BEFORE DELETE ON poultrymedadministrationlines
    FOR EACH ROW EXECUTE FUNCTION public.fnpoultrymedadmin_nodelete();
DROP TRIGGER IF EXISTS trg_poultrymedadmintargets_nodelete ON poultrymedadministrationtargets;
CREATE TRIGGER trg_poultrymedadmintargets_nodelete BEFORE DELETE ON poultrymedadministrationtargets
    FOR EACH ROW EXECUTE FUNCTION public.fnpoultrymedadmin_nodelete();

-- The planner: a lifecycle milestone may name the vaccine it plans, and a task
-- remembers the administration that completed it.
ALTER TABLE poultrylifecyclemilestones ADD COLUMN IF NOT EXISTS poultryrawmaterialitemid integer;
ALTER TABLE poultrylifecycletasks      ADD COLUMN IF NOT EXISTS poultrymedadministrationid integer;

-- ---------------------------------------------------------------------------
-- 2. One medicine line onto a production record (campaign's 339 function,
--    plus an optional lot). The sync does the stock, lots and expense.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnpoultrymedadmin_changerecordmed(
    p_farmid text, p_recordid integer, p_itemid integer, p_delta numeric, p_lotid integer, p_by text,
    OUT addedunitcost numeric, OUT addedtotalcost numeric)
RETURNS record LANGUAGE plpgsql AS $function$
DECLARE
    r       productionrecords%ROWTYPE;
    v_feeds jsonb;
    v_meds  jsonb;
    v_have  numeric;
BEGIN
    SELECT * INTO r FROM productionrecords pr WHERE pr.id = p_recordid AND pr.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Production record % not found for this company.', p_recordid;
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', f.poultryrawmaterialitemid, 'qty', f.quantityconsumed)
                              ORDER BY f.productionrecordfeedid), '[]'::jsonb)
    INTO v_feeds FROM productionrecordfeeds f WHERE f.productionrecordid = p_recordid;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', m.poultryrawmaterialitemid, 'qty', m.quantityconsumed)
                              ORDER BY m.productionrecordmedicationid), '[]'::jsonb)
    INTO v_meds FROM productionrecordmedications m WHERE m.productionrecordid = p_recordid;

    IF p_delta > 0 THEN
        v_meds := v_meds || jsonb_build_object('itemId', p_itemid, 'qty', p_delta, 'lotId', p_lotid);
    ELSIF p_delta < 0 THEN
        SELECT COALESCE(sum((x->>'qty')::numeric), 0) INTO v_have
        FROM jsonb_array_elements(v_meds) x WHERE (x->>'itemId')::int = p_itemid;
        IF v_have + 0.00005 < -p_delta THEN
            RAISE EXCEPTION 'Record % now has only % of this medicine, less than the % being reversed. It was edited after the administration was recorded; adjust it on the record instead.',
                p_recordid, v_have, -p_delta USING ERRCODE = 'P0005';
        END IF;
        SELECT COALESCE(jsonb_agg(z.line ORDER BY z.ord), '[]'::jsonb) INTO v_meds
        FROM (
            SELECT w.ord,
                   CASE WHEN (w.line->>'itemId')::int <> p_itemid THEN w.line
                        ELSE jsonb_build_object('itemId', p_itemid,
                             'qty', (w.line->>'qty')::numeric - LEAST((w.line->>'qty')::numeric,
                                    GREATEST(-p_delta - COALESCE(w.takenafter, 0), 0)))
                   END AS line
            FROM (
                SELECT x.line, x.ord,
                       sum(CASE WHEN (x.line->>'itemId')::int = p_itemid THEN (x.line->>'qty')::numeric ELSE 0 END)
                           OVER (ORDER BY x.ord DESC ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS takenafter
                FROM jsonb_array_elements(v_meds) WITH ORDINALITY AS x(line, ord)
            ) w
        ) z
        WHERE (z.line->>'qty')::numeric > 0.00005;
    END IF;

    PERFORM public.spproductionrecord_update(
        p_recordid => r.id, p_updatedby => p_by,
        p_ageinweeks => r.ageinweeks, p_ageindays => r.ageindays, p_date => r.date,
        p_noofbirds => r.noofbirds, p_mortality => r.mortality, p_noofbirdsleft => r.noofbirdsleft,
        p_feedkg => r.feedkg, p_medication => r.medication,
        p_production9am => r.production9am, p_production12pm => r.production12pm, p_production4pm => r.production4pm,
        p_totalproduction => r.totalproduction, p_flockid => r.flockid, p_brokeneggs => r.brokeneggs,
        p_notes => r.notes, p_eggcount => r.eggcount, p_egggrade => r.egggrade,
        p_meatyeggs => r.meatyeggs, p_softeggs => r.softeggs, p_losteggs => r.losteggs,
        p_feedunitcost => r.feedunitcost, p_totalfeedcost => r.totalfeedcost,
        p_medicationunitcost => r.medicationunitcost, p_totalmedicationcost => r.totalmedicationcost,
        p_medicationsjson => v_meds::text,
        p_feedsjson => v_feeds::text);

    IF p_delta > 0 THEN
        SELECT m.unitcost, m.totalcost INTO addedunitcost, addedtotalcost
        FROM productionrecordmedications m
        WHERE m.productionrecordid = p_recordid AND m.poultryrawmaterialitemid = p_itemid
        ORDER BY m.productionrecordmedicationid DESC LIMIT 1;
    END IF;
END;
$function$;

-- Usable stock of an item on a date, in production units.
CREATE OR REPLACE FUNCTION public.fnpoultrymedication_usableqty(p_farmid text, p_itemid integer, p_date date)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(sum(l.availableqty), 0) FROM public.sppoultrymedication_usablelots(p_farmid, p_itemid, p_date) l;
$$;

-- ---------------------------------------------------------------------------
-- 3. Post.
-- ---------------------------------------------------------------------------
-- p_payload:
-- { "date": "2026-12-01", "time": "08:30", "type": "Vaccination", "route": "Drinking water",
--   "reason": "...", "healthRecordId": 12, "scope": "Flock|Batch|Flocks", "batchId": 3,
--   "splitBasis": "ByBirds|Equally|Manual|Percent", "responsible": "...", "veterinarian": "...",
--   "notes": "...", "requestKey": "uuid",
--   "lifecycle": {"flockId": 1, "milestoneId": 2, "occurrence": 0},
--   "lines": [ { "itemId": 11, "lotId": null, "lotReason": null, "birdsTreated": 4000,
--                "doseInstructions": "...", "eggWithdrawalDays": null, "meatWithdrawalDays": null,
--                "targets": [ {"flockId": 7, "quantity": 300, "birds": 2400}, ... ] } ] }
CREATE OR REPLACE FUNCTION public.sppoultrymedadmin_post(p_farmid text, p_payload jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
#variable_conflict use_column
DECLARE
    v_date     date;
    v_today    date := public.fncompany_businessdate(p_farmid);
    v_type     text;
    v_scope    text;
    v_batchid  integer;
    v_batchname text;
    v_key      text := NULLIF(btrim(COALESCE(p_payload->>'requestKey', '')), '');
    v_id       integer;
    v_no       text;
    v_problems text;
    v_item     record;
    v_avail    numeric;
    v_line     record;
    v_lineid   integer;
    v_t        record;
    v_recid    integer;
    v_created  boolean;
    v_cost     record;
    v_linecost numeric;
    v_total    numeric := 0;
    v_newrecs  integer := 0;
    v_lc       jsonb := p_payload->'lifecycle';
    v_task     integer;
    v_settings record;
    v_egg      integer;
    v_meat     integer;
    v_src      text;
    v_lot      record;
    v_hr       integer := NULLIF(p_payload->>'healthRecordId', '')::int;
BEGIN
    IF p_farmid IS NULL OR btrim(p_farmid) = '' THEN RAISE EXCEPTION 'Company ID is required.'; END IF;
    IF p_by IS NULL OR btrim(p_by) = '' THEN RAISE EXCEPTION 'The person recording is required.'; END IF;

    -- Same request again (double click, retry after a timeout): the first one stands.
    IF v_key IS NOT NULL THEN
        SELECT a.poultrymedadministrationid INTO v_id FROM poultrymedadministrations a
        WHERE a.farmid = p_farmid AND a.requestkey = v_key;
        IF v_id IS NOT NULL THEN RETURN v_id; END IF;
    END IF;

    v_date := NULLIF(p_payload->>'date', '')::date;
    IF v_date IS NULL THEN RAISE EXCEPTION 'Enter the date it was given.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > v_today THEN RAISE EXCEPTION 'You cannot record an administration for a future date.' USING ERRCODE = 'P0001'; END IF;
    v_type := COALESCE(NULLIF(p_payload->>'type', ''), 'Medication');
    IF v_type NOT IN ('Vaccination', 'Medication', 'Vitamin/Supplement', 'Other') THEN
        RAISE EXCEPTION 'Unknown administration type %.', v_type USING ERRCODE = 'P0001';
    END IF;
    v_scope := COALESCE(NULLIF(p_payload->>'scope', ''), 'Flock');
    IF v_scope NOT IN ('Flock', 'Batch', 'Flocks') THEN RAISE EXCEPTION 'Unknown scope %.', v_scope USING ERRCODE = 'P0001'; END IF;
    v_batchid := NULLIF(p_payload->>'batchId', '')::int;
    IF v_scope = 'Batch' THEN
        SELECT b.batchname INTO v_batchname FROM mainflockbatch b WHERE b.batchid = v_batchid AND b.farmid = p_farmid;
        IF v_batchname IS NULL THEN RAISE EXCEPTION 'Batch not found for this company.' USING ERRCODE = 'P0004'; END IF;
    END IF;
    IF v_hr IS NOT NULL AND NOT EXISTS (SELECT 1 FROM healthrecord h WHERE h.id = v_hr AND h.farmid::text = p_farmid) THEN
        RAISE EXCEPTION 'That health record does not belong to this company.' USING ERRCODE = 'P0001';
    END IF;

    DROP TABLE IF EXISTS tmp_medadmin_lines;
    CREATE TEMP TABLE tmp_medadmin_lines ON COMMIT DROP AS
    SELECT l.ord::int AS seq,
           (l.v->>'itemId')::int AS itemid,
           NULLIF(l.v->>'lotId', '')::int AS lotid,
           NULLIF(btrim(l.v->>'lotReason'), '') AS lotreason,
           NULLIF(l.v->>'birdsTreated', '')::int AS birdstreated,
           NULLIF(btrim(l.v->>'doseInstructions'), '') AS doseinstructions,
           NULLIF(l.v->>'eggWithdrawalDays', '')::int AS eggdays,
           NULLIF(l.v->>'meatWithdrawalDays', '')::int AS meatdays,
           l.v->'targets' AS targets
    FROM jsonb_array_elements(COALESCE(p_payload->'lines', '[]'::jsonb)) WITH ORDINALITY AS l(v, ord);

    DROP TABLE IF EXISTS tmp_medadmin_targets;
    CREATE TEMP TABLE tmp_medadmin_targets ON COMMIT DROP AS
    SELECT l.seq, l.itemid, (t.v->>'flockId')::int AS flockid,
           round((t.v->>'quantity')::numeric, 4) AS qty,
           NULLIF(t.v->>'birds', '')::int AS birds
    FROM tmp_medadmin_lines l
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(l.targets, '[]'::jsonb)) AS t(v)
    WHERE COALESCE((t.v->>'quantity')::numeric, 0) > 0;

    IF NOT EXISTS (SELECT 1 FROM tmp_medadmin_targets) THEN
        RAISE EXCEPTION 'Enter the quantity given to at least one flock.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_medadmin_lines l WHERE NOT EXISTS (SELECT 1 FROM tmp_medadmin_targets t WHERE t.seq = l.seq)) THEN
        RAISE EXCEPTION 'Every product line needs a quantity for at least one flock.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_medadmin_targets GROUP BY seq, flockid HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'A flock appears twice on one product line.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM tmp_medadmin_lines GROUP BY itemid HAVING count(*) > 1) THEN
        RAISE EXCEPTION 'The same product is on two lines. Put it on one line.' USING ERRCODE = 'P0001';
    END IF;
    IF v_scope = 'Flock' AND (SELECT count(DISTINCT flockid) FROM tmp_medadmin_targets) > 1 THEN
        RAISE EXCEPTION 'A single-flock administration can only cover one flock.' USING ERRCODE = 'P0001';
    END IF;

    -- Every flock must be one that is expected to report on the date
    -- (placed, open, not closed) -- the same rule Feed Usage uses.
    DROP TABLE IF EXISTS tmp_medadmin_cand;
    CREATE TEMP TABLE tmp_medadmin_cand ON COMMIT DROP AS
    SELECT c.* FROM public.sppoultryfeedusage_candidates(p_farmid, v_date) c;

    SELECT string_agg(DISTINCT
               CASE WHEN c.flockid IS NULL THEN format('flock #%s is not an active flock on %s', t.flockid, v_date)
                    WHEN c.recordstatus = 'Duplicate' THEN format('%s has more than one production record on this date -- fix the duplicate first', c.flockname)
                    WHEN v_scope = 'Batch' AND c.batchid IS DISTINCT FROM v_batchid THEN format('%s is not in this batch', c.flockname)
               END, '; ')
    INTO v_problems
    FROM tmp_medadmin_targets t LEFT JOIN tmp_medadmin_cand c ON c.flockid = t.flockid
    WHERE c.flockid IS NULL OR c.recordstatus = 'Duplicate'
       OR (v_scope = 'Batch' AND c.batchid IS DISTINCT FROM v_batchid);
    IF v_problems IS NOT NULL THEN
        RAISE EXCEPTION 'Cannot record: %.', v_problems USING ERRCODE = 'P0004';
    END IF;

    -- Each product: lock it against every other draw, hold its lots, and check
    -- what is usable ON THE DATE covers the total (expired, quarantined and
    -- recalled lots do not count).
    FOR v_item IN
        SELECT l.itemid, l.lotid, l.lotreason, sum(t.qty) AS qty,
               i.itemname, i.category, COALESCE(i.isactive, TRUE) AS isactive, i.poultryrawmaterialitemid AS found
        FROM tmp_medadmin_lines l
        JOIN tmp_medadmin_targets t ON t.seq = l.seq
        LEFT JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = l.itemid AND i.farmid = p_farmid
        GROUP BY l.itemid, l.lotid, l.lotreason, i.itemname, i.category, i.isactive, i.poultryrawmaterialitemid
        ORDER BY l.itemid
    LOOP
        IF v_item.found IS NULL THEN RAISE EXCEPTION 'Product #% not found for this company.', v_item.itemid USING ERRCODE = 'P0001'; END IF;
        IF NOT v_item.isactive THEN RAISE EXCEPTION '% is inactive.', v_item.itemname USING ERRCODE = 'P0001'; END IF;
        IF NOT public.fnpoultry_ismedicationcategory(v_item.category) THEN
            RAISE EXCEPTION '% is not a medicine, vaccine or supplement (category %).', v_item.itemname, v_item.category USING ERRCODE = 'P0001';
        END IF;
        PERFORM pg_advisory_xact_lock(hashtext('poultry-medication:' || p_farmid || ':' || v_item.itemid::text));
        PERFORM 1 FROM poultryrawmaterialpurchases p
        WHERE p.farmid = p_farmid AND p.poultryrawmaterialitemid = v_item.itemid FOR UPDATE;

        IF v_item.lotid IS NOT NULL THEN
            SELECT * INTO v_lot FROM public.sppoultrymedication_usablelots(p_farmid, v_item.itemid, v_date) u
            WHERE u.lotid = v_item.lotid;
            IF v_lot.lotid IS NULL THEN
                RAISE EXCEPTION 'The chosen lot of % cannot be used on % (it is expired, quarantined, recalled, used up or not this product).',
                    v_item.itemname, v_date USING ERRCODE = 'P0003';
            END IF;
            IF v_item.qty > v_lot.availableqty + 0.0005 THEN
                RAISE EXCEPTION 'The chosen lot of % has only % left; % entered.', v_item.itemname,
                    trim_scale(v_lot.availableqty), trim_scale(v_item.qty) USING ERRCODE = 'P0003';
            END IF;
            IF NOT v_lot.issuggested AND v_item.lotreason IS NULL THEN
                RAISE EXCEPTION 'Say why a different lot of % is used instead of the one expiring first.', v_item.itemname USING ERRCODE = 'P0001';
            END IF;
        END IF;

        v_avail := public.fnpoultrymedication_usableqty(p_farmid, v_item.itemid, v_date);
        IF v_item.qty > v_avail + 0.0005 THEN
            RAISE EXCEPTION 'Not enough usable % on %: % available, % entered. Expired, quarantined and recalled lots are not counted.',
                v_item.itemname, v_date, trim_scale(round(v_avail, 4)), trim_scale(v_item.qty) USING ERRCODE = 'P0003';
        END IF;
    END LOOP;

    -- Header.
    PERFORM pg_advisory_xact_lock(hashtext('poultry-medadmin-no:' || p_farmid));
    SELECT 'MA-' || lpad((COALESCE(MAX(substring(a.adminno FROM 4)::int), 0) + 1)::text, 5, '0') INTO v_no
    FROM poultrymedadministrations a WHERE a.farmid = p_farmid AND a.adminno ~ '^MA-[0-9]+$';

    INSERT INTO poultrymedadministrations (farmid, adminno, administereddate, administeredtime, admintype, route, reason,
        healthrecordid, scope, batchid, batchname, splitbasis, responsible, veterinarian,
        lifecycleflockid, lifecyclemilestoneid, lifecycleoccurrence, notes, requestkey, postedby, flockcount)
    VALUES (p_farmid, v_no, v_date, NULLIF(p_payload->>'time', '')::time, v_type,
            NULLIF(btrim(p_payload->>'route'), ''), NULLIF(btrim(p_payload->>'reason'), ''), v_hr,
            v_scope, CASE WHEN v_scope = 'Batch' THEN v_batchid END, v_batchname,
            CASE WHEN v_scope <> 'Flock' THEN COALESCE(NULLIF(p_payload->>'splitBasis', ''), 'Manual') END,
            NULLIF(btrim(p_payload->>'responsible'), ''), NULLIF(btrim(p_payload->>'veterinarian'), ''),
            NULLIF(v_lc->>'flockId', '')::int, NULLIF(v_lc->>'milestoneId', '')::int, NULLIF(v_lc->>'occurrence', '')::int,
            NULLIF(btrim(p_payload->>'notes'), ''), v_key, p_by,
            (SELECT count(DISTINCT flockid) FROM tmp_medadmin_targets))
    RETURNING poultrymedadministrationid INTO v_id;

    FOR v_line IN
        SELECT l.*, i.itemname, i.unitofmeasure
        FROM tmp_medadmin_lines l JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = l.itemid
        ORDER BY l.seq
    LOOP
        -- Withdrawal: what was entered, else the product's own saved figure,
        -- else NOT VERIFIED. Never assumed to be zero.
        SELECT s.eggwithdrawaldays, s.meatwithdrawaldays INTO v_settings
        FROM poultrymedicationproductsettings s WHERE s.farmid = p_farmid AND s.poultryrawmaterialitemid = v_line.itemid;
        v_egg  := COALESCE(v_line.eggdays, v_settings.eggwithdrawaldays);
        v_meat := COALESCE(v_line.meatdays, v_settings.meatwithdrawaldays);
        v_src  := CASE WHEN v_line.eggdays IS NOT NULL OR v_line.meatdays IS NOT NULL THEN 'Entered on administration'
                       WHEN v_egg IS NOT NULL OR v_meat IS NOT NULL THEN 'Product settings'
                       ELSE 'Not verified' END;

        INSERT INTO poultrymedadministrationlines (poultrymedadministrationid, farmid, poultryrawmaterialitemid, itemname,
            unitofmeasure, lotid, lotchoicereason, quantity, birdstreated, doseinstructions,
            eggwithdrawaldays, meatwithdrawaldays, withdrawalsource)
        VALUES (v_id, p_farmid, v_line.itemid, v_line.itemname, v_line.unitofmeasure, v_line.lotid, v_line.lotreason,
                (SELECT sum(t.qty) FROM tmp_medadmin_targets t WHERE t.seq = v_line.seq),
                COALESCE(v_line.birdstreated, (SELECT sum(t.birds) FROM tmp_medadmin_targets t WHERE t.seq = v_line.seq)),
                v_line.doseinstructions, v_egg, v_meat, v_src)
        RETURNING poultrymedadministrationlineid INTO v_lineid;

        v_linecost := 0;
        FOR v_t IN
            SELECT t.*, c.flockname, c.batchid, c.birds AS candbirds
            FROM tmp_medadmin_targets t JOIN tmp_medadmin_cand c ON c.flockid = t.flockid
            WHERE t.seq = v_line.seq
            ORDER BY c.batchname NULLS LAST, c.housename NULLS LAST, c.flockname, t.flockid
        LOOP
            SELECT pr.id INTO v_recid FROM productionrecords pr
            WHERE pr.farmid = p_farmid AND pr.flockid = v_t.flockid AND pr.date = v_date
            ORDER BY pr.id LIMIT 1;
            v_created := FALSE;
            IF v_recid IS NULL THEN
                -- User decision: a non-production record (Feed Usage's kind).
                v_recid := public.fnpoultryfeedusage_newrecord(p_farmid, v_t.flockid, v_date, p_by);
                UPDATE productionrecords pr
                SET notes = 'Medicine recorded from Medications & Vaccinations (' || v_no || '). Production not filled in yet.'
                WHERE pr.id = v_recid;
                v_created := TRUE;
                v_newrecs := v_newrecs + 1;
            END IF;

            SELECT * INTO v_cost FROM public.fnpoultrymedadmin_changerecordmed(
                p_farmid, v_recid, v_line.itemid, v_t.qty, v_line.lotid, p_by);

            INSERT INTO poultrymedadministrationtargets (poultrymedadministrationid, poultrymedadministrationlineid, farmid,
                flockid, flockname, batchid, productionrecordid, createdrecord, quantity, birds, unitcost, totalcost)
            VALUES (v_id, v_lineid, p_farmid, v_t.flockid, v_t.flockname, v_t.batchid, v_recid, v_created,
                    v_t.qty, COALESCE(v_t.birds, v_t.candbirds), v_cost.addedunitcost, v_cost.addedtotalcost);
            v_linecost := v_linecost + COALESCE(v_cost.addedtotalcost, 0);
        END LOOP;

        UPDATE poultrymedadministrationlines l SET totalcost = v_linecost
        WHERE l.poultrymedadministrationlineid = v_lineid;
        v_total := v_total + v_linecost;
    END LOOP;

    -- Completing a planned vaccination.
    IF v_lc IS NOT NULL AND jsonb_typeof(v_lc) = 'object' AND NULLIF(v_lc->>'milestoneId', '') IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM tmp_medadmin_targets t WHERE t.flockid = (v_lc->>'flockId')::int) THEN
            RAISE EXCEPTION 'The planned vaccination''s flock must be one of the flocks treated.' USING ERRCODE = 'P0001';
        END IF;
        v_task := public.sppoultrylifecycle_settaskstatus(
            p_farmid, (v_lc->>'flockId')::int, (v_lc->>'milestoneId')::int, 'Completed',
            'Given: ' || v_no, p_by, COALESCE(NULLIF(v_lc->>'occurrence', '')::int, 0));
        UPDATE poultrylifecycletasks t SET poultrymedadministrationid = v_id WHERE t.taskid = v_task;
    END IF;

    UPDATE poultrymedadministrations a
    SET totalcost = v_total, createdrecords = v_newrecs
    WHERE a.poultrymedadministrationid = v_id;
    RETURN v_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 4. Reverse.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultrymedadmin_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
#variable_conflict use_column
DECLARE
    v_a   record;
    v_t   record;
    v_rec integer;
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why this administration is being reversed.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_by), '') IS NULL THEN RAISE EXCEPTION 'The person reversing is required.'; END IF;

    SELECT * INTO v_a FROM poultrymedadministrations a
    WHERE a.poultrymedadministrationid = p_id AND a.farmid = p_farmid FOR UPDATE;
    IF v_a.poultrymedadministrationid IS NULL THEN RAISE EXCEPTION 'Administration not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.status <> 'Posted' THEN RAISE EXCEPTION '% is already reversed.', v_a.adminno USING ERRCODE = 'P0001'; END IF;

    FOR v_t IN
        SELECT t.*, l.poultryrawmaterialitemid AS itemid
        FROM poultrymedadministrationtargets t
        JOIN poultrymedadministrationlines l ON l.poultrymedadministrationlineid = t.poultrymedadministrationlineid
        WHERE t.poultrymedadministrationid = p_id
        ORDER BY t.poultrymedadministrationtargetid DESC
    LOOP
        PERFORM pg_advisory_xact_lock(hashtext('poultry-medication:' || p_farmid || ':' || v_t.itemid::text));
        IF NOT EXISTS (SELECT 1 FROM productionrecords pr WHERE pr.id = v_t.productionrecordid AND pr.farmid = p_farmid) THEN
            UPDATE poultrymedadministrationtargets x
            SET reversalnote = 'Production record was deleted after this administration; its stock had already been returned.'
            WHERE x.poultrymedadministrationtargetid = v_t.poultrymedadministrationtargetid;
            CONTINUE;
        END IF;
        PERFORM public.fnpoultrymedadmin_changerecordmed(
            p_farmid, v_t.productionrecordid, v_t.itemid, -v_t.quantity, NULL, p_by);
    END LOOP;

    -- A non-production record left holding nothing is removed, so the day
    -- reads as plainly missing again (Feed Usage does the same).
    FOR v_rec IN
        SELECT DISTINCT t.productionrecordid FROM poultrymedadministrationtargets t
        JOIN productionrecords pr ON pr.id = t.productionrecordid AND pr.farmid = p_farmid
        WHERE t.poultrymedadministrationid = p_id
          AND pr.sourcetype = 'FeedUsage'
          AND NOT EXISTS (SELECT 1 FROM productionrecordfeeds f WHERE f.productionrecordid = pr.id)
          AND NOT EXISTS (SELECT 1 FROM productionrecordmedications m WHERE m.productionrecordid = pr.id)
    LOOP
        PERFORM public.spproductionrecord_delete(v_rec, p_by, p_farmid);
    END LOOP;

    -- A planned vaccination this completed goes back to open.
    IF EXISTS (SELECT 1 FROM poultrylifecycletasks t
               WHERE t.farmid = p_farmid AND t.poultrymedadministrationid = p_id AND t.status = 'Completed') THEN
        BEGIN
            PERFORM public.sppoultrylifecycle_settaskstatus(
                p_farmid, t.flockid, t.milestoneid, 'Open', 'Administration ' || v_a.adminno || ' reversed: ' || btrim(p_reason),
                p_by, t.occurrence)
            FROM poultrylifecycletasks t
            WHERE t.farmid = p_farmid AND t.poultrymedadministrationid = p_id AND t.status = 'Completed';
        EXCEPTION WHEN OTHERS THEN
            NULL;   -- the flock may be closed or the plan unassigned since; the dose is still reversed
        END;
        UPDATE poultrylifecycletasks t SET poultrymedadministrationid = NULL
        WHERE t.farmid = p_farmid AND t.poultrymedadministrationid = p_id;
    END IF;

    UPDATE poultrymedadministrations a
    SET status = 'Reversed', reversedby = p_by, reversedatutc = (now() at time zone 'utc'), reversalreason = btrim(p_reason)
    WHERE a.poultrymedadministrationid = p_id;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 5. Reads.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultrymedadmin_list(p_farmid text, p_from date DEFAULT NULL, p_to date DEFAULT NULL, p_flockid integer DEFAULT NULL, p_healthrecordid integer DEFAULT NULL)
RETURNS TABLE (id integer, adminno text, administereddate date, administeredtime time, admintype text, route text, reason text,
               healthrecordid integer, scope text, batchid integer, batchname text, responsible text, veterinarian text,
               notes text, status text, totalcost numeric, flockcount integer, createdrecords integer,
               products text, flocks text, lifecyclemilestoneid integer, postedby text, postedatutc timestamp,
               reversedby text, reversedatutc timestamp, reversalreason text)
LANGUAGE sql STABLE AS $$
    SELECT a.poultrymedadministrationid, a.adminno, a.administereddate, a.administeredtime, a.admintype, a.route, a.reason,
           a.healthrecordid, a.scope, a.batchid, a.batchname, a.responsible, a.veterinarian, a.notes, a.status,
           a.totalcost, a.flockcount, a.createdrecords,
           (SELECT string_agg(l.itemname, ', ' ORDER BY l.poultrymedadministrationlineid) FROM poultrymedadministrationlines l
            WHERE l.poultrymedadministrationid = a.poultrymedadministrationid),
           (SELECT string_agg(DISTINCT t.flockname, ', ') FROM poultrymedadministrationtargets t
            WHERE t.poultrymedadministrationid = a.poultrymedadministrationid),
           a.lifecyclemilestoneid, a.postedby, a.postedatutc, a.reversedby, a.reversedatutc, a.reversalreason
    FROM poultrymedadministrations a
    WHERE a.farmid = p_farmid
      AND (p_from IS NULL OR a.administereddate >= p_from)
      AND (p_to IS NULL OR a.administereddate <= p_to)
      AND (p_healthrecordid IS NULL OR a.healthrecordid = p_healthrecordid)
      AND (p_flockid IS NULL OR EXISTS (SELECT 1 FROM poultrymedadministrationtargets t
                                        WHERE t.poultrymedadministrationid = a.poultrymedadministrationid AND t.flockid = p_flockid))
    ORDER BY a.administereddate DESC, a.poultrymedadministrationid DESC;
$$;

CREATE OR REPLACE FUNCTION public.sppoultrymedadmin_detail(p_farmid text, p_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'lineId', l.poultrymedadministrationlineid, 'itemId', l.poultryrawmaterialitemid, 'itemName', l.itemname,
                    'unit', l.unitofmeasure, 'lotId', l.lotid,
                    'lotNumber', (SELECT p.lotnumber FROM poultryrawmaterialpurchases p WHERE p.poultryrawmaterialpurchaseid = l.lotid),
                    'lotChoiceReason', l.lotchoicereason, 'quantity', l.quantity, 'birdsTreated', l.birdstreated,
                    'doseInstructions', l.doseinstructions, 'eggWithdrawalDays', l.eggwithdrawaldays,
                    'meatWithdrawalDays', l.meatwithdrawaldays, 'withdrawalSource', l.withdrawalsource, 'totalCost', l.totalcost,
                    'lotsDrawn', (SELECT COALESCE(jsonb_agg(DISTINCT COALESCE(p.lotnumber, 'Purchase #' || p.poultryrawmaterialpurchaseid::text)), '[]'::jsonb)
                                  FROM poultrymedadministrationtargets t
                                  JOIN poultryrawmaterialusage u ON u.productionrecordid = t.productionrecordid
                                       AND u.poultryrawmaterialitemid = l.poultryrawmaterialitemid AND NOT u.isreversed
                                  JOIN poultryrawmaterialusagebatch b ON b.poultryrawmaterialusageid = u.poultryrawmaterialusageid
                                  JOIN poultryrawmaterialpurchases p ON p.poultryrawmaterialpurchaseid = b.poultryrawmaterialpurchaseid
                                  WHERE t.poultrymedadministrationlineid = l.poultrymedadministrationlineid),
                    'targets', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                                    'flockId', t.flockid, 'flockName', t.flockname, 'batchId', t.batchid,
                                    'batchName', (SELECT b.batchname FROM mainflockbatch b WHERE b.batchid = t.batchid),
                                    'productionRecordId', t.productionrecordid, 'createdRecord', t.createdrecord,
                                    'quantity', t.quantity, 'birds', t.birds, 'unitCost', t.unitcost, 'totalCost', t.totalcost,
                                    'reversalNote', t.reversalnote) ORDER BY t.flockname), '[]'::jsonb)
                                FROM poultrymedadministrationtargets t
                                WHERE t.poultrymedadministrationlineid = l.poultrymedadministrationlineid))
                  ORDER BY l.poultrymedadministrationlineid)
                  FROM poultrymedadministrationlines l
                  JOIN poultrymedadministrations a ON a.poultrymedadministrationid = l.poultrymedadministrationid
                  WHERE l.poultrymedadministrationid = p_id AND a.farmid = p_farmid), '[]'::jsonb));
$$;

-- Flocks that can be treated on a date (the Feed Usage candidate list).
CREATE OR REPLACE FUNCTION public.sppoultrymedadmin_flockoptions(p_farmid text, p_date date)
RETURNS TABLE (flockid integer, flockname text, batchid integer, batchname text, housename text,
               recordstatus text, productionrecordid integer, birds integer)
LANGUAGE sql STABLE AS $$
    SELECT c.flockid, c.flockname, c.batchid, c.batchname, c.housename, c.recordstatus, c.productionrecordid, c.birds
    FROM public.sppoultryfeedusage_candidates(p_farmid, p_date) c
    ORDER BY c.batchname NULLS LAST, c.housename NULLS LAST, c.flockname;
$$;

-- ---------------------------------------------------------------------------
-- 6. Vaccination planner: the lifecycle schedule, vaccination rows only, with
--    the planned product and the administration that completed it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultrymedication_vaccinationplan(p_farmid text)
RETURNS TABLE (flockid integer, flockname text, batchid integer, batchcode text, templateid integer, templatename text,
               milestoneid integer, occurrence integer, title text, description text, category text,
               duedate date, duewindowend date, visiblefrom date, daysuntildue integer, currentagedays integer,
               agedays integer, status text, note text, actedby text, actedat timestamp, isestimated boolean,
               planneditemid integer, planneditemname text, planneditemavailable numeric, planneditemunit text,
               administrationid integer, administrationno text)
LANGUAGE sql STABLE AS $$
    SELECT s.flockid, s.flockname, s.batchid, s.batchcode, s.templateid, s.templatename,
           s.milestoneid, s.occurrence, s.title, s.description, s.category,
           s.duedate, s.duewindowend, s.visiblefrom, s.daysuntildue, s.currentagedays,
           s.agedays + s.occurrence * COALESCE(s.repeateverydays, 0), s.status, s.note, s.actedby, s.actedat, s.isestimated,
           m.poultryrawmaterialitemid, i.itemname::text,
           CASE WHEN i.poultryrawmaterialitemid IS NOT NULL
                THEN public.fnpoultrymedication_usableqty(p_farmid, i.poultryrawmaterialitemid, s.today) END,
           i.unitofmeasure::text,
           t.poultrymedadministrationid, a.adminno
    FROM public.fnpoultrylifecycle_schedule(p_farmid) s
    JOIN poultrylifecyclemilestones m ON m.milestoneid = s.milestoneid
    LEFT JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = m.poultryrawmaterialitemid AND i.farmid = p_farmid
    LEFT JOIN poultrylifecycletasks t ON t.flockid = s.flockid AND t.milestoneid = s.milestoneid AND t.occurrence = s.occurrence
    LEFT JOIN poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
    WHERE s.category ~* 'vaccin|medic|treat|deworm' OR s.actiontype = 'MedicationCampaign' OR m.poultryrawmaterialitemid IS NOT NULL
    ORDER BY s.duedate, s.flockname, s.title;
$$;

-- Completed vaccination tasks (history; the schedule above only carries the
-- current and next occurrence of each milestone).
CREATE OR REPLACE FUNCTION public.sppoultrymedication_vaccinationhistory(p_farmid text, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS TABLE (taskid integer, flockid integer, flockname text, batchid integer, milestoneid integer, occurrence integer,
               title text, duedate date, status text, note text, actedby text, actedat timestamp,
               administrationid integer, administrationno text, administereddate date)
LANGUAGE sql STABLE AS $$
    SELECT t.taskid, t.flockid, f.name::text, f.batchid, t.milestoneid, t.occurrence, t.title::text, t.duedate, t.status::text,
           t.note::text, t.actedby::text, t.actedat, t.poultrymedadministrationid, a.adminno, a.administereddate
    FROM poultrylifecycletasks t
    JOIN poultrylifecyclemilestones m ON m.milestoneid = t.milestoneid
    JOIN flock f ON f.flockid = t.flockid AND f.farmid = p_farmid
    LEFT JOIN poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
    WHERE t.farmid = p_farmid AND t.status IN ('Completed', 'Skipped')
      AND (m.category ~* 'vaccin|medic|treat|deworm' OR m.actiontype = 'MedicationCampaign' OR m.poultryrawmaterialitemid IS NOT NULL)
      AND (p_from IS NULL OR t.duedate >= p_from) AND (p_to IS NULL OR t.duedate <= p_to)
    ORDER BY t.duedate DESC, f.name;
$$;

-- Name (or clear) the product a milestone plans.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_setmilestoneitem(p_farmid text, p_milestoneid integer, p_itemid integer)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM poultrylifecyclemilestones m WHERE m.milestoneid = p_milestoneid AND m.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Schedule step not found for this company.' USING ERRCODE = 'P0001';
    END IF;
    IF p_itemid IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM poultryrawmaterialitems i
        WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid AND public.fnpoultry_ismedicationcategory(i.category)) THEN
        RAISE EXCEPTION 'Pick a medicine or vaccine of this company.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE poultrylifecyclemilestones m SET poultryrawmaterialitemid = p_itemid WHERE m.milestoneid = p_milestoneid;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Withdrawal. Egg withdrawal mirrors 401's meat function; it reads the
--    production-record medication lines (so administrations, campaigns and
--    the production form are all covered) at the product's saved figure, and
--    an administration line's own figure where one was entered.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnpoultryflock_eggwithdrawal(p_farmid text, p_date date)
RETURNS TABLE (flockid integer, flockname text, itemname text, lastdosedate date, withdrawaldays integer, withdrawaluntil date, source text)
LANGUAGE sql STABLE AS $$
    WITH doses AS (
        SELECT l.flockid, c.itemname::text AS itemname, p.businessdate AS dosedate,
               c.eggwithdrawaldays AS days, 'Treatment campaign'::text AS source
        FROM   poultrytreatmentcampaignpostlines l
        JOIN   poultrytreatmentcampaignposts p ON p.poultrytreatmentcampaignpostid = l.poultrytreatmentcampaignpostid
        JOIN   poultrytreatmentcampaigns c ON c.poultrytreatmentcampaignid = l.poultrytreatmentcampaignid
        WHERE  l.farmid = p_farmid AND p.status = 'Posted' AND c.eggwithdrawaldays IS NOT NULL
        UNION ALL
        SELECT t.flockid, l.itemname, a.administereddate, l.eggwithdrawaldays, 'Administration ' || a.adminno
        FROM   poultrymedadministrationtargets t
        JOIN   poultrymedadministrationlines l ON l.poultrymedadministrationlineid = t.poultrymedadministrationlineid
        JOIN   poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
        WHERE  a.farmid = p_farmid AND a.status = 'Posted' AND l.eggwithdrawaldays IS NOT NULL
        UNION ALL
        SELECT r.flockid, m.itemname::text, r.date::date, s.eggwithdrawaldays, 'Production record'::text
        FROM   productionrecordmedications m
        JOIN   productionrecords r ON r.id = m.productionrecordid AND r.farmid = m.farmid
        JOIN   poultrymedicationproductsettings s
               ON s.farmid = m.farmid AND s.poultryrawmaterialitemid = m.poultryrawmaterialitemid
        WHERE  m.farmid = p_farmid AND s.eggwithdrawaldays IS NOT NULL
          AND  COALESCE(m.quantityconsumed, 0) > 0 AND r.flockid IS NOT NULL
    ),
    live AS (
        SELECT d.*, d.dosedate + d.days AS until
        FROM   doses d
        WHERE  d.dosedate <= p_date AND d.dosedate + d.days >= p_date AND d.days > 0
    )
    SELECT DISTINCT ON (l.flockid, l.itemname)
           l.flockid, f.name::text, l.itemname, l.dosedate, l.days, l.until, l.source
    FROM   live l
    JOIN   flock f ON f.farmid = p_farmid AND f.flockid = l.flockid
    ORDER  BY l.flockid, l.itemname, l.until DESC, l.dosedate DESC;
$$;

-- Everything the page shows about withdrawal on a date: active restrictions
-- (egg or meat) AND recent doses whose withdrawal is NOT VERIFIED -- those are
-- shown as unknown, never as cleared.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_withdrawalstatus(p_farmid text, p_date date DEFAULT NULL, p_lookbackdays integer DEFAULT 30)
RETURNS TABLE (flockid integer, flockname text, batchid integer, itemname text, kind text,
               lastdosedate date, withdrawaldays integer, withdrawaluntil date, source text)
LANGUAGE sql STABLE AS $$
    WITH d AS (SELECT COALESCE(p_date, public.fncompany_businessdate(p_farmid)) AS today),
    act AS (
        SELECT e.flockid, e.flockname, e.itemname, 'Eggs'::text AS kind, e.lastdosedate, e.withdrawaldays, e.withdrawaluntil, e.source
        FROM d, public.fnpoultryflock_eggwithdrawal(p_farmid, d.today) e
        UNION ALL
        SELECT m.flockid, m.flockname, m.itemname, 'Meat', m.lastdosedate, m.withdrawaldays, m.withdrawaluntil, m.source
        FROM d, public.fnpoultryflock_meatwithdrawal(p_farmid, d.today) m
        WHERE m.withdrawaldays > 0
    ),
    unverified AS (
        -- Recent doses of a product with no egg AND no meat figure anywhere.
        SELECT DISTINCT ON (r.flockid, m.itemname)
               r.flockid, f.name::text AS flockname, m.itemname::text, 'Not verified'::text AS kind,
               r.date::date AS lastdosedate, NULL::int AS withdrawaldays, NULL::date AS withdrawaluntil,
               'No withdrawal recorded for this product'::text AS source
        FROM d
        JOIN productionrecords r ON r.farmid = p_farmid AND r.date BETWEEN d.today - p_lookbackdays AND d.today
        JOIN productionrecordmedications m ON m.productionrecordid = r.id AND COALESCE(m.quantityconsumed, 0) > 0
        JOIN flock f ON f.flockid = r.flockid AND f.farmid = p_farmid
        JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = m.poultryrawmaterialitemid
        LEFT JOIN poultrymedicationproductsettings s ON s.farmid = p_farmid AND s.poultryrawmaterialitemid = m.poultryrawmaterialitemid
        WHERE s.eggwithdrawaldays IS NULL AND s.meatwithdrawaldays IS NULL
          AND i.category !~* '(supplement|vitamin)'
          AND NOT EXISTS (
              SELECT 1 FROM poultrymedadministrationtargets t
              JOIN poultrymedadministrationlines l ON l.poultrymedadministrationlineid = t.poultrymedadministrationlineid
              JOIN poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
              WHERE t.productionrecordid = r.id AND l.poultryrawmaterialitemid = m.poultryrawmaterialitemid
                AND a.status = 'Posted' AND (l.eggwithdrawaldays IS NOT NULL OR l.meatwithdrawaldays IS NOT NULL))
        ORDER BY r.flockid, m.itemname, r.date DESC
    )
    SELECT x.flockid, x.flockname, f.batchid, x.itemname, x.kind, x.lastdosedate, x.withdrawaldays, x.withdrawaluntil, x.source
    FROM (SELECT * FROM act UNION ALL SELECT * FROM unverified) x
    JOIN flock f ON f.flockid = x.flockid AND f.farmid = p_farmid
    ORDER BY x.kind, x.withdrawaluntil NULLS LAST, x.flockname;
$$;

-- ---------------------------------------------------------------------------
-- 7b. Product details. The medicine's own facts, from its label or the vet:
--     none is required, none is generated. Kept on the product-settings row
--     339 made (dose + withdrawal), so there is one place per product.
-- ---------------------------------------------------------------------------
ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS manufacturer        text;
ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS productform         text;
ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS strength            text;
ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS storageinstructions text;
ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS labelreference      text;
-- Where the withdrawal figures came from (label, vet, farm instruction).
ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS withdrawalsource    text;

-- 339's setter deleted the whole row when dose and withdrawal were cleared;
-- with details on the row that would lose them. Same rules, but the row stays
-- while it still holds anything.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_setproductsettings(
    p_farmid text, p_itemid integer, p_dosequantity numeric, p_dosebasis text,
    p_eggwithdrawaldays integer, p_meatwithdrawaldays integer, p_withdrawalnotes text, p_updatedby text)
RETURNS void
LANGUAGE plpgsql
AS $function$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM poultryrawmaterialitems i
                   WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid
                     AND public.fnpoultry_ismedicationcategory(i.category)) THEN
        RAISE EXCEPTION 'Medication product not found for this company.';
    END IF;
    IF (p_dosequantity IS NULL) <> (NULLIF(p_dosebasis, '') IS NULL) THEN
        RAISE EXCEPTION 'A dose needs both an amount and what it is per (per bird, per 1,000 birds or per flock).';
    END IF;
    IF p_dosequantity IS NOT NULL AND p_dosequantity <= 0 THEN
        RAISE EXCEPTION 'A dose must be more than 0.';
    END IF;
    INSERT INTO poultrymedicationproductsettings AS t (farmid, poultryrawmaterialitemid, dosequantity, dosebasis,
        eggwithdrawaldays, meatwithdrawaldays, withdrawalnotes, updatedby, updatedatutc)
    VALUES (p_farmid, p_itemid, p_dosequantity, NULLIF(p_dosebasis, ''), p_eggwithdrawaldays, p_meatwithdrawaldays,
            NULLIF(btrim(p_withdrawalnotes), ''), p_updatedby, now())
    ON CONFLICT (farmid, poultryrawmaterialitemid) DO UPDATE
    SET dosequantity = EXCLUDED.dosequantity, dosebasis = EXCLUDED.dosebasis,
        eggwithdrawaldays = EXCLUDED.eggwithdrawaldays, meatwithdrawaldays = EXCLUDED.meatwithdrawaldays,
        withdrawalnotes = EXCLUDED.withdrawalnotes, updatedby = EXCLUDED.updatedby, updatedatutc = now();
    DELETE FROM poultrymedicationproductsettings s
    WHERE s.farmid = p_farmid AND s.poultryrawmaterialitemid = p_itemid
      AND s.dosequantity IS NULL AND s.eggwithdrawaldays IS NULL AND s.meatwithdrawaldays IS NULL
      AND s.withdrawalnotes IS NULL AND s.manufacturer IS NULL AND s.productform IS NULL AND s.strength IS NULL
      AND s.storageinstructions IS NULL AND s.labelreference IS NULL AND s.withdrawalsource IS NULL;
END;
$function$;

-- Details + withdrawal in one save. Dose is left exactly as it is (it has its
-- own rules on Treatment Campaigns).
CREATE OR REPLACE FUNCTION public.sppoultrymedication_saveproductdetails(p_farmid text, p_itemid integer, p_d jsonb, p_by text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    v_egg  integer := NULLIF(p_d->>'eggWithdrawalDays', '')::int;
    v_meat integer := NULLIF(p_d->>'meatWithdrawalDays', '')::int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM poultryrawmaterialitems i
                   WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid
                     AND public.fnpoultry_ishealthstockcategory(i.category)) THEN
        RAISE EXCEPTION 'Medicine product not found for this company.' USING ERRCODE = 'P0001';
    END IF;
    IF (v_egg IS NOT NULL AND v_egg NOT BETWEEN 0 AND 365) OR (v_meat IS NOT NULL AND v_meat NOT BETWEEN 0 AND 365) THEN
        RAISE EXCEPTION 'A withdrawal period must be between 0 and 365 days.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO poultrymedicationproductsettings AS t (farmid, poultryrawmaterialitemid, eggwithdrawaldays, meatwithdrawaldays,
        withdrawalnotes, withdrawalsource, manufacturer, productform, strength, storageinstructions, labelreference, updatedby, updatedatutc)
    VALUES (p_farmid, p_itemid, v_egg, v_meat,
            NULLIF(btrim(p_d->>'withdrawalNotes'), ''), NULLIF(btrim(p_d->>'withdrawalSource'), ''),
            NULLIF(btrim(p_d->>'manufacturer'), ''), NULLIF(btrim(p_d->>'productForm'), ''), NULLIF(btrim(p_d->>'strength'), ''),
            NULLIF(btrim(p_d->>'storageInstructions'), ''), NULLIF(btrim(p_d->>'labelReference'), ''), p_by, now())
    ON CONFLICT (farmid, poultryrawmaterialitemid) DO UPDATE
    SET eggwithdrawaldays = EXCLUDED.eggwithdrawaldays, meatwithdrawaldays = EXCLUDED.meatwithdrawaldays,
        withdrawalnotes = EXCLUDED.withdrawalnotes, withdrawalsource = EXCLUDED.withdrawalsource,
        manufacturer = EXCLUDED.manufacturer, productform = EXCLUDED.productform, strength = EXCLUDED.strength,
        storageinstructions = EXCLUDED.storageinstructions, labelreference = EXCLUDED.labelreference,
        updatedby = EXCLUDED.updatedby, updatedatutc = now();
END $$;

-- ---------------------------------------------------------------------------
-- 8. Stock view, summary and reports.
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.sppoultrymedication_stock(text);
CREATE OR REPLACE FUNCTION public.sppoultrymedication_stock(p_farmid text)
RETURNS TABLE (itemid integer, itemname text, category text, unitofmeasure text, purchaseunit text, usagemethod text,
               isactive boolean, minimumstockalert numeric, onhand numeric, usable numeric, lotqty numeric,
               stockvalue numeric, earliestexpiry date, lotcount integer, expiredqty numeric, expiringqty numeric,
               blockedqty numeric, noexpirylots integer, status text, isadministrable boolean,
               dosequantity numeric, dosebasis text, eggwithdrawaldays integer, meatwithdrawaldays integer, withdrawalnotes text,
               withdrawalsource text, manufacturer text, productform text, strength text, storageinstructions text, labelreference text)
LANGUAGE sql STABLE AS $$
    WITH ctx AS (SELECT public.fncompany_businessdate(p_farmid) AS today, public.fnpoultrymedication_warndays(p_farmid) AS warn),
    lots AS (
        SELECT p.poultryrawmaterialitemid AS itemid,
               p.remainingquantity * COALESCE(NULLIF(p.productionunitsperpurchaseunit, 0), 1) AS q,
               p.remainingquantity * p.unitcost AS v,
               public.fnpoultrymedication_lotstate(p.lotstatus, p.expirydate, p.remainingquantity, ctx.today, ctx.warn) AS st,
               p.expirydate
        FROM poultryrawmaterialpurchases p CROSS JOIN ctx
        WHERE p.farmid = p_farmid AND p.remainingquantity > 0.0005
    ),
    agg AS (
        SELECT l.itemid, sum(l.q) AS lotqty, sum(l.v) AS value,
               sum(l.q) FILTER (WHERE l.st IN ('Available', 'Expiring soon')) AS usable,
               min(l.expirydate) FILTER (WHERE l.st IN ('Available', 'Expiring soon', 'Expired')) AS earliest,
               count(*)::int AS lots,
               COALESCE(sum(l.q) FILTER (WHERE l.st = 'Expired'), 0) AS expired,
               COALESCE(sum(l.q) FILTER (WHERE l.st = 'Expiring soon'), 0) AS expiring,
               COALESCE(sum(l.q) FILTER (WHERE l.st IN ('Quarantined', 'Recalled')), 0) AS blocked,
               count(*) FILTER (WHERE l.expirydate IS NULL)::int AS noexpiry
        FROM lots l GROUP BY l.itemid
    )
    SELECT i.poultryrawmaterialitemid, i.itemname::text, i.category::text, i.unitofmeasure::text, i.purchaseunitofmeasure::text,
           COALESCE(i.usagemethod, 'FIFO')::text, COALESCE(i.isactive, TRUE), i.minimumstockalert, i.currentquantity,
           COALESCE(a.usable, 0)::numeric(18,4), COALESCE(a.lotqty, 0)::numeric(18,4), COALESCE(a.value, 0)::numeric(14,2),
           a.earliest, COALESCE(a.lots, 0), COALESCE(a.expired, 0)::numeric(18,4), COALESCE(a.expiring, 0)::numeric(18,4),
           COALESCE(a.blocked, 0)::numeric(18,4), COALESCE(a.noexpiry, 0),
           CASE WHEN COALESCE(a.lotqty, 0) <= 0.0005 THEN 'Out of stock'
                WHEN COALESCE(a.usable, 0) <= 0.0005 AND a.expired > 0 THEN 'Expired'
                WHEN COALESCE(a.usable, 0) <= 0.0005 THEN 'Quarantined'
                WHEN COALESCE(a.usable, 0) <= COALESCE(i.minimumstockalert, 0) THEN 'Low stock'
                WHEN COALESCE(a.expired, 0) > 0 THEN 'Has expired lots'
                WHEN COALESCE(a.expiring, 0) > 0 THEN 'Expiring soon'
                ELSE 'Available' END,
           public.fnpoultry_ismedicationcategory(i.category),
           s.dosequantity, s.dosebasis, s.eggwithdrawaldays, s.meatwithdrawaldays, s.withdrawalnotes,
           s.withdrawalsource, s.manufacturer, s.productform, s.strength, s.storageinstructions, s.labelreference
    FROM poultryrawmaterialitems i
    LEFT JOIN agg a ON a.itemid = i.poultryrawmaterialitemid
    LEFT JOIN poultrymedicationproductsettings s ON s.farmid = i.farmid AND s.poultryrawmaterialitemid = i.poultryrawmaterialitemid
    WHERE i.farmid = p_farmid AND public.fnpoultry_ishealthstockcategory(i.category)
    ORDER BY COALESCE(i.isactive, TRUE) DESC, i.itemname;
$$;

CREATE OR REPLACE FUNCTION public.sppoultrymedication_summary(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH ctx AS (SELECT public.fncompany_businessdate(p_farmid) AS today, public.fnpoultrymedication_warndays(p_farmid) AS warn),
    st AS (SELECT * FROM public.sppoultrymedication_stock(p_farmid)),
    lots AS (SELECT * FROM public.sppoultrymedication_lots(p_farmid)),
    plan AS (SELECT * FROM public.sppoultrymedication_vaccinationplan(p_farmid))
    SELECT jsonb_build_object(
        'today', ctx.today, 'expiryWarningDays', ctx.warn,
        'stockValue', COALESCE((SELECT sum(stockvalue) FROM st), 0),
        'products', (SELECT count(*) FROM st WHERE isactive),
        'lowStock', (SELECT count(*) FROM st WHERE isactive AND status IN ('Low stock', 'Out of stock', 'Expired', 'Quarantined') AND minimumstockalert > 0),
        'expiringLots', (SELECT count(*) FROM lots WHERE state = 'Expiring soon'),
        'expiredLots', (SELECT count(*) FROM lots WHERE state = 'Expired'),
        'blockedLots', (SELECT count(*) FROM lots WHERE state IN ('Quarantined', 'Recalled')),
        'lotsWithoutExpiry', (SELECT count(*) FROM lots WHERE expirydate IS NULL AND NOT isreversed),
        'vaccinationsDueToday', (SELECT count(*) FROM plan WHERE status = 'Due' AND duedate = ctx.today),
        'vaccinationsDue', (SELECT count(*) FROM plan WHERE status = 'Due'),
        'vaccinationsOverdue', (SELECT count(*) FROM plan WHERE status = 'Overdue'),
        'vaccinationsUpcoming', (SELECT count(*) FROM plan WHERE status IN ('Upcoming', 'Scheduled') AND duedate <= ctx.today + 14),
        'administrationsThisMonth', (SELECT count(*) FROM poultrymedadministrations a
                                     WHERE a.farmid = p_farmid AND a.status = 'Posted'
                                       AND a.administereddate >= date_trunc('month', ctx.today)::date),
        'consumedThisMonth', COALESCE((SELECT sum(m.totalcost) FROM productionrecordmedications m
                                        JOIN productionrecords r ON r.id = m.productionrecordid
                                        WHERE m.farmid = p_farmid AND r.date >= date_trunc('month', ctx.today)::date AND r.date <= ctx.today), 0),
        'activeWithdrawals', (SELECT count(DISTINCT flockid) FROM public.sppoultrymedication_withdrawalstatus(p_farmid, ctx.today) w WHERE w.kind <> 'Not verified'),
        'unverifiedWithdrawals', (SELECT count(DISTINCT flockid) FROM public.sppoultrymedication_withdrawalstatus(p_farmid, ctx.today) w WHERE w.kind = 'Not verified'))
    FROM ctx;
$$;

-- Cost of medicine by batch / flock for a period. Source: every production-
-- record medication line (administrations, campaigns, the production form) --
-- what was actually consumed, at the cost the lots were drawn at. Stage:
-- pre-lay = before the flock's first egg (the Egg Cost Analyzer's rule, 481);
-- Unknown when the flock has never laid (could be a broiler or still growing).
CREATE OR REPLACE FUNCTION public.sppoultrymedication_costbyflock(p_farmid text, p_from date, p_to date)
RETURNS TABLE (batchid integer, batchname text, flockid integer, flockname text, flocktype text, stage text,
               vaccinationcost numeric, treatmentcost numeric, othercost numeric, totalcost numeric,
               directcost numeric, sharedcost numeric, lines integer)
LANGUAGE sql STABLE AS $$
    WITH fe AS (
        SELECT r.flockid, min(r.date)::date AS firstegg
        FROM productionrecords r
        WHERE r.farmid = p_farmid AND COALESCE(r.totalproduction, 0) > 0 AND COALESCE(r.sourcetype, '') <> 'FeedUsage'
        GROUP BY r.flockid
    ),
    l AS (
        SELECT r.flockid, r.date::date AS d, m.poultryrawmaterialitemid AS itemid, m.totalcost, r.id AS recid
        FROM productionrecordmedications m
        JOIN productionrecords r ON r.id = m.productionrecordid AND r.farmid = m.farmid
        WHERE m.farmid = p_farmid AND r.date BETWEEN p_from AND p_to AND r.flockid IS NOT NULL
    ),
    k AS (
        -- How the line is classed: from its administration if there is one,
        -- else from the product category.
        SELECT l.*, i.category,
               (SELECT a.admintype FROM poultrymedadministrationtargets t
                JOIN poultrymedadministrationlines al ON al.poultrymedadministrationlineid = t.poultrymedadministrationlineid
                JOIN poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
                WHERE t.productionrecordid = l.recid AND al.poultryrawmaterialitemid = l.itemid AND a.status = 'Posted'
                LIMIT 1) AS admintype,
               (SELECT a.scope FROM poultrymedadministrationtargets t
                JOIN poultrymedadministrationlines al ON al.poultrymedadministrationlineid = t.poultrymedadministrationlineid
                JOIN poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
                WHERE t.productionrecordid = l.recid AND al.poultryrawmaterialitemid = l.itemid AND a.status = 'Posted'
                LIMIT 1) AS scope
        FROM l LEFT JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = l.itemid
    )
    SELECT f.batchid, b.batchname::text, k.flockid, f.name::text, f.flocktype::text,
           CASE WHEN fe.firstegg IS NULL THEN 'Not laying yet'
                WHEN k.d < fe.firstegg THEN 'Pre-lay' ELSE 'Laying' END,
           sum(k.totalcost) FILTER (WHERE COALESCE(k.admintype, CASE WHEN k.category ~* 'vaccin' THEN 'Vaccination' END) = 'Vaccination')::numeric(14,2),
           sum(k.totalcost) FILTER (WHERE COALESCE(k.admintype, 'Medication') = 'Medication' AND k.category !~* 'vaccin|supplement|vitamin')::numeric(14,2),
           sum(k.totalcost) FILTER (WHERE NOT (COALESCE(k.admintype, CASE WHEN k.category ~* 'vaccin' THEN 'Vaccination' END) IS NOT DISTINCT FROM 'Vaccination')
                                     AND NOT (COALESCE(k.admintype, 'Medication') = 'Medication' AND k.category !~* 'vaccin|supplement|vitamin'))::numeric(14,2),
           sum(k.totalcost)::numeric(14,2),
           sum(k.totalcost) FILTER (WHERE COALESCE(k.scope, 'Flock') = 'Flock')::numeric(14,2),
           sum(k.totalcost) FILTER (WHERE k.scope IN ('Batch', 'Flocks'))::numeric(14,2),
           count(*)::int
    FROM k
    JOIN flock f ON f.flockid = k.flockid AND f.farmid = p_farmid
    LEFT JOIN mainflockbatch b ON b.batchid = f.batchid AND b.farmid = p_farmid
    LEFT JOIN fe ON fe.flockid = k.flockid
    GROUP BY f.batchid, b.batchname, k.flockid, f.name, f.flocktype,
             CASE WHEN fe.firstegg IS NULL THEN 'Not laying yet' WHEN k.d < fe.firstegg THEN 'Pre-lay' ELSE 'Laying' END
    ORDER BY b.batchname NULLS LAST, f.name, 6;
$$;

-- Purchased / consumed / disposed / remaining for the period, per product.
-- Explains the four different numbers a farmer sees.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_costsummary(p_farmid text, p_from date, p_to date)
RETURNS TABLE (itemid integer, itemname text, category text, purchasedvalue numeric, consumedvalue numeric,
               disposedvalue numeric, stockvalue numeric, recognisedonconsumption numeric)
LANGUAGE sql STABLE AS $$
    SELECT i.poultryrawmaterialitemid, i.itemname::text, i.category::text,
           COALESCE((SELECT sum(p.totalcost) FROM poultryrawmaterialpurchases p
                     WHERE p.farmid = p_farmid AND p.poultryrawmaterialitemid = i.poultryrawmaterialitemid
                       AND p.reversedat IS NULL AND COALESCE(p.lotsource, '') <> 'OpeningBalance'
                       AND p.purchasedate::date BETWEEN p_from AND p_to), 0)::numeric(14,2),
           COALESCE((SELECT sum(m.totalcost) FROM productionrecordmedications m
                     JOIN productionrecords r ON r.id = m.productionrecordid
                     WHERE m.farmid = p_farmid AND m.poultryrawmaterialitemid = i.poultryrawmaterialitemid
                       AND r.date BETWEEN p_from AND p_to), 0)::numeric(14,2),
           COALESCE((SELECT sum(d.value) FROM poultrymedicationlotdisposals d
                     WHERE d.farmid = p_farmid AND d.poultryrawmaterialitemid = i.poultryrawmaterialitemid
                       AND d.reversedatutc IS NULL AND d.disposeddate BETWEEN p_from AND p_to), 0)::numeric(14,2),
           COALESCE((SELECT sum(p.remainingquantity * p.unitcost) FROM poultryrawmaterialpurchases p
                     WHERE p.farmid = p_farmid AND p.poultryrawmaterialitemid = i.poultryrawmaterialitemid
                       AND p.remainingquantity > 0), 0)::numeric(14,2),
           COALESCE((SELECT sum(b.deferredcostdrawn) FROM poultryrawmaterialusagebatch b
                     JOIN poultryrawmaterialusage u ON u.poultryrawmaterialusageid = b.poultryrawmaterialusageid
                     JOIN productionrecords r ON r.id = u.productionrecordid
                     WHERE u.farmid = p_farmid AND u.poultryrawmaterialitemid = i.poultryrawmaterialitemid
                       AND NOT u.isreversed AND r.date BETWEEN p_from AND p_to), 0)::numeric(14,2)
    FROM poultryrawmaterialitems i
    WHERE i.farmid = p_farmid AND public.fnpoultry_ishealthstockcategory(i.category)
    ORDER BY i.itemname;
$$;

-- Medicine use with no flock: Stock Movements decreases / write-offs. Kept
-- visible as UNALLOCATED; never spread over flocks.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_unallocated(p_farmid text, p_from date, p_to date)
RETURNS TABLE (movementid integer, movementno text, effectivedate date, itemname text, reason text, note text,
               quantity numeric, value numeric, islotdisposal boolean)
LANGUAGE sql STABLE AS $$
    SELECT m.movementid, m.movementno::text, m.effectivedate, m.itemname::text, m.reason::text, m.note::text,
           -m.quantity, (-m.quantity * COALESCE(m.unitcost, 0))::numeric(14,2),
           EXISTS (SELECT 1 FROM poultrymedicationlotdisposals d WHERE d.movementid = m.movementid)
    FROM poultrymanualstockmovements m
    JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = m.rawmaterialitemid
    WHERE m.farmid = p_farmid AND m.itemkind = 'RawMaterial' AND m.status = 'Posted' AND m.quantity < 0
      AND public.fnpoultry_ishealthstockcategory(i.category)
      AND m.effectivedate BETWEEN p_from AND p_to
    ORDER BY m.effectivedate DESC, m.movementid DESC;
$$;

-- One flock's health timeline: health records, administrations, other
-- medicine lines (campaigns / production form), vaccination tasks, mortality.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_flocktimeline(p_farmid text, p_flockid integer, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
RETURNS TABLE (eventdate date, kind text, title text, detail text, sourcetype text, sourceid integer, cost numeric)
LANGUAGE sql STABLE AS $$
    WITH rng AS (SELECT COALESCE(p_from, DATE '1900-01-01') AS f, COALESCE(p_to, DATE '2999-12-31') AS t)
    SELECT h.recorddate::date, 'Health record',
           COALESCE(substring(h.notes FROM '^\[Type:([^\]]+)\]'), 'Health record'),
           concat_ws(' - ', NULLIF(h.vaccination, ''), NULLIF(h.medication, ''),
                     NULLIF(btrim(regexp_replace(COALESCE(h.notes, ''), '^\[Type:[^\]]+\]\s*', '')), '')),
           'HealthRecord', h.id, NULL::numeric
    FROM healthrecord h, rng
    WHERE h.farmid::text = p_farmid AND h.flockid = p_flockid AND h.recorddate::date BETWEEN rng.f AND rng.t
    UNION ALL
    SELECT a.administereddate, CASE WHEN a.status = 'Reversed' THEN 'Administration (reversed)' ELSE a.admintype END,
           string_agg(l.itemname || ' ' || trim_scale(t.quantity)::text || COALESCE(' ' || l.unitofmeasure, ''), ', '),
           concat_ws(' - ', a.adminno, a.route, a.reason), 'Administration', a.poultrymedadministrationid,
           sum(t.totalcost)
    FROM poultrymedadministrations a
    JOIN poultrymedadministrationtargets t ON t.poultrymedadministrationid = a.poultrymedadministrationid AND t.flockid = p_flockid
    JOIN poultrymedadministrationlines l ON l.poultrymedadministrationlineid = t.poultrymedadministrationlineid
    CROSS JOIN rng
    WHERE a.farmid = p_farmid AND a.administereddate BETWEEN rng.f AND rng.t
    GROUP BY a.poultrymedadministrationid
    UNION ALL
    -- Medicine on production records not explained by an administration.
    SELECT r.date::date, 'Medicine on production record', m.itemname || ' ' || trim_scale(m.quantityconsumed)::text,
           'Production record #' || r.id::text, 'ProductionRecord', r.id, m.totalcost
    FROM productionrecordmedications m
    JOIN productionrecords r ON r.id = m.productionrecordid AND r.farmid = m.farmid
    CROSS JOIN rng
    WHERE m.farmid = p_farmid AND r.flockid = p_flockid AND r.date BETWEEN rng.f AND rng.t
      AND NOT EXISTS (SELECT 1 FROM poultrymedadministrationtargets t
                      JOIN poultrymedadministrationlines l ON l.poultrymedadministrationlineid = t.poultrymedadministrationlineid
                      JOIN poultrymedadministrations a ON a.poultrymedadministrationid = t.poultrymedadministrationid
                      WHERE t.productionrecordid = r.id AND l.poultryrawmaterialitemid = m.poultryrawmaterialitemid AND a.status = 'Posted')
    UNION ALL
    SELECT COALESCE(t.actedat::date, t.duedate), 'Vaccination ' || lower(t.status), t.title, t.note, 'LifecycleTask', t.taskid, NULL
    FROM poultrylifecycletasks t, rng
    WHERE t.farmid = p_farmid AND t.flockid = p_flockid AND t.status IN ('Completed', 'Skipped')
      AND COALESCE(t.actedat::date, t.duedate) BETWEEN rng.f AND rng.t
    UNION ALL
    SELECT r.date::date, 'Mortality', r.mortality::text || ' birds died', NULL, 'ProductionRecord', r.id, NULL
    FROM productionrecords r, rng
    WHERE r.farmid = p_farmid AND r.flockid = p_flockid AND COALESCE(r.mortality, 0) > 0 AND r.date BETWEEN rng.f AND rng.t
    ORDER BY 1 DESC, 2;
$$;

COMMIT;
