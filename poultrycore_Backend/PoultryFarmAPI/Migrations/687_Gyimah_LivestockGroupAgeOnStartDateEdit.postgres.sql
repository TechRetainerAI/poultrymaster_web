-- 687: editing a livestock group's start date keeps the animals' age right.
--
-- livestockgroups.ageatstartdays is the animals' age on the group's start
-- date (686). The edit form sends the stored age back unchanged, so moving the
-- start date (GC1 Group 1: 17 Dec -> 26 Sep) kept 232 days -- the age on
-- 17 Dec -- and the group read about 10 months instead of about 7.
--
-- Now splivestockgroup_save (686 body) shifts the age by the same number of
-- days as the start date when the age itself was not changed on the form. An
-- age typed on the form still wins. Groups already moved this way are repaired
-- from their batch: age when bought + days from intake to start.

BEGIN;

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
        -- 687: the age at start is the animals' age ON the start date. Moving the
        -- start date without touching the age moves the age with it, so the
        -- animals' age today stays the same (GC1: start 17 Dec -> 26 Sep,
        -- 232 days -> 150 days).
        IF v_start <> v_old.startdate AND v_age IS NOT DISTINCT FROM v_old.ageatstartdays AND v_age IS NOT NULL THEN
            v_age := GREATEST(v_age + (v_start - v_old.startdate), 0);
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

-- Repair: groups from a batch whose start date was moved after 686 set the age.
UPDATE livestockgroups g
   SET ageatstartdays = fnlivestock_agetextdays(b.ageatintake) + (g.startdate - b.intakedate)
  FROM livestockbatches b
 WHERE b.batchid = g.batchid
   AND NOT g.isdeleted
   AND g.updatedat IS NOT NULL
   AND fnlivestock_agetextdays(b.ageatintake) IS NOT NULL
   AND g.startdate >= b.intakedate
   AND g.ageatstartdays IS DISTINCT FROM fnlivestock_agetextdays(b.ageatintake) + (g.startdate - b.intakedate);

COMMIT;
