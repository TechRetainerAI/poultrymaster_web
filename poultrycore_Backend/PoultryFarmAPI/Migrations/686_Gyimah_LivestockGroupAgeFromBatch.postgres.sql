-- 686: a livestock group's age carries on from the age the animals had when
-- they were bought.
--
-- Before: Buy animals / Record intake keep "Age when bought" on the batch
-- (livestockbatches.ageatintake, text such as "5 months"), but dividing the
-- batch into groups never set the group's age at start
-- (livestockgroups.ageatstartdays), and the group's ageDays was only the days
-- since the group started. Rabbits bought at 5 months and grouped today showed
-- "0 days".
--
-- Now:
--   1. fnlivestock_agetextdays reads "8 weeks" / "5 months" / "1 year" into
--      days, the same way the web app does (lib/livestock/breeds.ts:
--      day 1, week 7, month 30, year 365; null for text like "Point of lay").
--   2. splivestockgroup_save: a new group made from a batch, with no age given,
--      starts at the batch's age when bought + the days from intake to the
--      group's start. An age typed on the form still wins.
--   3. fnlivestock_groupjson: ageDays = age at start + days since start (as
--      daily records already count it). A group with no known age at start
--      still shows days since it started.
--   4. Existing groups made from a batch with no age at start get it filled in
--      the same way.

BEGIN;

-- 1. "5 months" -> 150 days. NULL when the text is not a number and a unit.
CREATE OR REPLACE FUNCTION public.fnlivestock_agetextdays(p_text text)
 RETURNS integer LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE
    v_m text[];
    v_u text;
BEGIN
    v_m := regexp_match(lower(COALESCE(p_text, '')),
        '^\s*(\d+(?:\.\d+)?)\s*(d|day|days|w|wk|wks|week|weeks|m|mo|mos|month|months|y|yr|yrs|year|years)\s*$');
    IF v_m IS NULL THEN
        RETURN NULL;
    END IF;
    v_u := v_m[2];
    RETURN round(v_m[1]::numeric * CASE
        WHEN v_u LIKE 'd%' THEN 1
        WHEN v_u LIKE 'w%' THEN 7
        WHEN v_u LIKE 'y%' THEN 365
        ELSE 30 END)::int;
END
$f$;

-- 2. Group save: live definition (458), with the age at start defaulted from
--    the batch on create.
CREATE OR REPLACE FUNCTION public.splivestockgroup_save(p_farmid text, p_group jsonb, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_id      integer := NULLIF(p_group->>'groupId', '')::int;
    v_name    text    := btrim(COALESCE(p_group->>'name', ''));
    v_species text    := NULLIF(btrim(COALESCE(p_group->>'speciesCode', '')), '');
    v_penid   integer := NULLIF(p_group->>'penId', '')::int;
    v_start   date    := NULLIF(p_group->>'startDate', '')::date;
    v_purpose text    := COALESCE(NULLIF(p_group->>'purpose', ''), 'Meat');
    v_source  text    := COALESCE(NULLIF(p_group->>'source', ''), 'Empty');
    v_qty     integer := NULLIF(p_group->>'quantity', '')::int;
    v_batchid integer := NULLIF(p_group->>'batchId', '')::int;
    v_age     integer := NULLIF(p_group->>'ageAtStartDays', '')::int;
    v_batch   livestockbatches%ROWTYPE;
    v_pen     livestockpens%ROWTYPE;
    v_old     livestockgroups%ROWTYPE;
    v_free    integer;
    v_first   date;
BEGIN
    IF v_name = '' THEN
        RAISE EXCEPTION 'Give the group a name.' USING ERRCODE = 'P0001';
    END IF;
    IF v_start IS NULL THEN
        RAISE EXCEPTION 'Enter the start date.' USING ERRCODE = 'P0001';
    END IF;
    IF v_start > (now() at time zone 'utc')::date + 1 THEN
        RAISE EXCEPTION 'The start date cannot be in the future.' USING ERRCODE = 'P0001';
    END IF;
    IF v_age < 0 THEN
        RAISE EXCEPTION 'Age cannot be negative.' USING ERRCODE = 'P0001';
    END IF;
    IF v_purpose NOT IN ('Meat', 'Eggs', 'Milk', 'Breeding', 'Mixed') THEN
        RAISE EXCEPTION 'Unknown purpose "%".', v_purpose USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM livestockgroups WHERE farmid = p_farmid AND NOT isdeleted
               AND lower(btrim(name)) = lower(v_name) AND groupid IS DISTINCT FROM v_id) THEN
        RAISE EXCEPTION 'You already have a group called "%".', v_name USING ERRCODE = 'P0001';
    END IF;

    IF v_id IS NOT NULL THEN
        SELECT * INTO v_old FROM livestockgroups WHERE groupid = v_id AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That group was not found.' USING ERRCODE = 'P0001';
        END IF;
        v_species := v_old.speciescode;   -- a group never changes kind
    END IF;
    PERFORM fnlivestock_requirespecies(p_farmid, v_species);

    IF v_penid IS NOT NULL THEN
        SELECT * INTO v_pen FROM livestockpens WHERE penid = v_penid AND farmid = p_farmid AND NOT isdeleted;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That pen was not found.' USING ERRCODE = 'P0001';
        END IF;
        IF NOT v_pen.isactive THEN
            RAISE EXCEPTION '% is marked unused. Choose another pen or mark it in use.', v_pen.name USING ERRCODE = 'P0001';
        END IF;
        IF v_pen.speciescode IS NOT NULL AND v_pen.speciescode <> v_species THEN
            RAISE EXCEPTION '% is kept for %.', v_pen.name,
                (SELECT name FROM livestockspecies WHERE speciescode = v_pen.speciescode) USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF v_id IS NOT NULL THEN
        SELECT min(movementdate) INTO v_first FROM livestockheadmovements WHERE groupid = v_id AND reversedat IS NULL;
        IF v_first IS NOT NULL AND v_start > v_first THEN
            RAISE EXCEPTION 'This group has animals recorded from %, so it cannot start later than that.',
                to_char(v_first, 'DD Mon YYYY') USING ERRCODE = 'P0001';
        END IF;
        UPDATE livestockgroups SET
            name = v_name, penid = v_penid, breed = NULLIF(btrim(p_group->>'breed'), ''), purpose = v_purpose,
            startdate = v_start, ageatstartdays = v_age,
            notes = NULLIF(btrim(p_group->>'notes'), ''),
            updatedat = (now() at time zone 'utc'), updatedby = p_by
        WHERE groupid = v_id;
        RETURN v_id;
    END IF;

    -- Create.
    IF v_source NOT IN ('Batch', 'Opening', 'Empty') THEN
        RAISE EXCEPTION 'Unknown source "%".', v_source USING ERRCODE = 'P0001';
    END IF;
    IF v_source IN ('Batch', 'Opening') AND (v_qty IS NULL OR v_qty <= 0) THEN
        RAISE EXCEPTION 'Enter how many animals go into the group.' USING ERRCODE = 'P0001';
    END IF;
    IF v_source = 'Batch' THEN
        SELECT * INTO v_batch FROM livestockbatches WHERE batchid = v_batchid AND farmid = p_farmid AND NOT isdeleted FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Choose the batch the animals come from.' USING ERRCODE = 'P0001';
        END IF;
        IF v_batch.speciescode <> v_species THEN
            RAISE EXCEPTION 'Batch % is %, not %.', v_batch.batchcode,
                (SELECT lower(name) FROM livestockspecies WHERE speciescode = v_batch.speciescode),
                (SELECT lower(name) FROM livestockspecies WHERE speciescode = v_species) USING ERRCODE = 'P0001';
        END IF;
        IF v_start < v_batch.intakedate THEN
            RAISE EXCEPTION 'Batch % came in on %, so the group cannot start before that.', v_batch.batchcode,
                to_char(v_batch.intakedate, 'DD Mon YYYY') USING ERRCODE = 'P0001';
        END IF;
        v_free := v_batch.quantity - fnlivestock_batchallocated(v_batchid);
        IF v_qty > v_free THEN
            RAISE EXCEPTION 'Batch % has only % animal(s) not yet in a group.', v_batch.batchcode, v_free USING ERRCODE = 'P0001';
        END IF;
        -- 686: the animals keep ageing from the age they were bought at.
        IF v_age IS NULL THEN
            v_age := fnlivestock_agetextdays(v_batch.ageatintake) + (v_start - v_batch.intakedate);
        END IF;
    ELSE
        v_batchid := NULL;
    END IF;

    INSERT INTO livestockgroups (farmid, speciescode, name, penid, batchid, breed, purpose, startdate, ageatstartdays, notes, createdby)
    VALUES (p_farmid, v_species, v_name, v_penid, v_batchid,
            COALESCE(NULLIF(btrim(p_group->>'breed'), ''), v_batch.breed), v_purpose, v_start,
            v_age, NULLIF(btrim(p_group->>'notes'), ''), p_by)
    RETURNING groupid INTO v_id;

    IF v_source = 'Batch' THEN
        PERFORM splivestockhead_post(p_farmid, v_id, v_start, 'Intake', v_qty, p_by,
                                     'From batch ' || v_batch.batchcode, v_batchid);
    ELSIF v_source = 'Opening' THEN
        PERFORM splivestockhead_post(p_farmid, v_id, v_start, 'Opening', v_qty, p_by,
                                     'Already on the farm when recording started');
    END IF;
    RETURN v_id;
END
$function$;

-- 3. Group JSON: live definition, ageDays now includes the age at start.
CREATE OR REPLACE FUNCTION public.fnlivestock_groupjson(p_groupid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT jsonb_build_object(
        'groupId', g.groupid, 'name', g.name, 'speciesCode', g.speciescode, 'speciesName', s.name,
        'groupTerm', s.groupterm, 'penId', g.penid, 'penName', p.name, 'penCapacity', p.capacity,
        'batchId', g.batchid, 'batchCode', b.batchcode, 'breed', g.breed, 'purpose', g.purpose,
        'startDate', g.startdate, 'ageAtStartDays', g.ageatstartdays,
        'status', g.status, 'closedDate', g.closeddate, 'closeReason', g.closereason,
        'notes', g.notes,
        'head', fnlivestock_grouphead(g.groupid),
        'placed', (SELECT COALESCE(SUM(m.quantity), 0) FROM livestockheadmovements m
                   WHERE m.groupid = g.groupid AND m.reversedat IS NULL AND m.movementtype IN ('Opening', 'Intake')),
        'deaths', (SELECT COALESCE(-SUM(m.quantity), 0) FROM livestockheadmovements m
                   WHERE m.groupid = g.groupid AND m.reversedat IS NULL AND m.movementtype = 'Death'),
        'tagged', (SELECT count(*) FROM livestockanimals a WHERE a.groupid = g.groupid AND a.status = 'Active' AND NOT a.isdeleted),
        -- 686: how old the animals are, not how long the group has existed.
        'ageDays', COALESCE(g.ageatstartdays, 0) + ((now() at time zone 'utc')::date - g.startdate))
    FROM livestockgroups g
    JOIN livestockspecies s ON s.speciescode = g.speciescode
    LEFT JOIN livestockpens p ON p.penid = g.penid
    LEFT JOIN livestockbatches b ON b.batchid = g.batchid
    WHERE g.groupid = p_groupid;
$function$;

-- 4. Existing groups from a batch with no age at start.
UPDATE livestockgroups g
   SET ageatstartdays = fnlivestock_agetextdays(b.ageatintake) + GREATEST(g.startdate - b.intakedate, 0)
  FROM livestockbatches b
 WHERE b.batchid = g.batchid
   AND g.ageatstartdays IS NULL
   AND fnlivestock_agetextdays(b.ageatintake) IS NOT NULL;

COMMIT;
