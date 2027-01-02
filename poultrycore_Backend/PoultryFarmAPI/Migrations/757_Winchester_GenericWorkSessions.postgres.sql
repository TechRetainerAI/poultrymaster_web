-- 757_Winchester: Generic Employee Management, phase 1: the main switch, presets and work sessions.
--
-- Adds only. Two new tables and new functions, all named genericwork*; nothing of anybody else is changed.
--   genericworksettings  one row per company that has ever saved it. No row = OFF.
--   genericworksessions  one row per "Start session" ... "End session". Several a day are normal.
--
-- Rules
--   * A person has at most one open session (unique index).
--   * A session belongs to the business day it STARTED (company time zone), also when it ends after midnight.
--   * Flexible hours never say "late". With fixed hours, the first session of a working day is late when it starts
--     more than the allowed minutes after the start time. It is written down at the start, so changing the
--     hours later does not change the past.
--   * After 16 hours a session counts as forgotten: it can only be ended by saying when the work really stopped.
--     An end time that was typed in is marked as corrected, with who did it.
--   * No location is stored. Sessions do not touch payroll or genericstaffattendance.

CREATE TABLE IF NOT EXISTS genericworksettings (
    farmid        TEXT PRIMARY KEY,
    ison          BOOLEAN NOT NULL DEFAULT FALSE,
    preset        TEXT,
    attendanceon  BOOLEAN NOT NULL DEFAULT TRUE,
    hoursmode     TEXT NOT NULL DEFAULT 'Flexible',
    workdays      INT[] NOT NULL DEFAULT ARRAY[1,2,3,4,5],   -- 1 = Monday ... 7 = Sunday
    workstart     TIME NOT NULL DEFAULT '08:00',
    workend       TIME NOT NULL DEFAULT '17:00',
    lateafter     INT NOT NULL DEFAULT 10,                   -- minutes after the start time that are still fine
    updatedby     TEXT,
    updatedat     TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericworksettings_preset CHECK (preset IS NULL OR preset IN ('SoftwareTeam', 'ServiceShop', 'RetailDesk')),
    CONSTRAINT ck_genericworksettings_mode   CHECK (hoursmode IN ('Flexible', 'Fixed')),
    CONSTRAINT ck_genericworksettings_hours  CHECK (workend > workstart),
    CONSTRAINT ck_genericworksettings_days   CHECK (cardinality(workdays) BETWEEN 1 AND 7 AND workdays <@ ARRAY[1,2,3,4,5,6,7]),
    CONSTRAINT ck_genericworksettings_late   CHECK (lateafter BETWEEN 0 AND 240)
);

CREATE TABLE IF NOT EXISTS genericworksessions (
    genericworksessionid SERIAL PRIMARY KEY,
    farmid         TEXT NOT NULL,
    genericstaffid INT NOT NULL REFERENCES genericstaff (genericstaffid),
    workday        DATE NOT NULL,
    startedat      TIMESTAMPTZ NOT NULL DEFAULT now(),
    endedat        TIMESTAMPTZ,
    lateminutes    INT,                                      -- NULL = not late, or flexible hours
    correctedby    TEXT,                                     -- filled when the end time was typed in
    correctedat    TIMESTAMPTZ,
    CONSTRAINT ck_genericworksessions_end CHECK (endedat IS NULL OR (endedat >= startedat AND endedat <= startedat + interval '24 hours'))
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericworksessions_open ON genericworksessions (farmid, genericstaffid) WHERE endedat IS NULL;
CREATE INDEX IF NOT EXISTS ix_genericworksessions_day ON genericworksessions (farmid, workday, genericstaffid);

-- ---- Settings ---------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericwork_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('saved', s.farmid IS NOT NULL, 'isOn', COALESCE(s.ison, FALSE), 'preset', s.preset,
        'attendanceOn', COALESCE(s.attendanceon, TRUE), 'hoursMode', COALESCE(s.hoursmode, 'Flexible'),
        'workDays', to_jsonb(COALESCE(s.workdays, ARRAY[1,2,3,4,5])),
        'workStart', to_char(COALESCE(s.workstart, '08:00'::time), 'HH24:MI'), 'workEnd', to_char(COALESCE(s.workend, '17:00'::time), 'HH24:MI'),
        'lateAfter', COALESCE(s.lateafter, 10))
      FROM (SELECT 1) one LEFT JOIN genericworksettings s ON s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericwork_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_days  INT[] := ARRAY(SELECT DISTINCT d::int FROM jsonb_array_elements_text(COALESCE(p_data->'workDays', '[1,2,3,4,5]'::jsonb)) d ORDER BY 1);
    v_start TIME  := COALESCE(NULLIF(p_data->>'workStart', ''), '08:00')::time;
    v_end   TIME  := COALESCE(NULLIF(p_data->>'workEnd', ''), '17:00')::time;
    v_late  INT   := COALESCE((p_data->>'lateAfter')::int, 10);
BEGIN
    IF cardinality(v_days) = 0 THEN RAISE EXCEPTION 'Choose at least one working day.' USING ERRCODE = 'P0001'; END IF;
    IF v_end <= v_start THEN RAISE EXCEPTION 'The end time must be after the start time.' USING ERRCODE = 'P0001'; END IF;
    IF v_late NOT BETWEEN 0 AND 240 THEN RAISE EXCEPTION 'The minutes allowed must be between 0 and 240.' USING ERRCODE = 'P0001'; END IF;
    INSERT INTO genericworksettings AS s (farmid, ison, preset, attendanceon, hoursmode, workdays, workstart, workend, lateafter, updatedby)
    VALUES (p_farmid, COALESCE((p_data->>'isOn')::boolean, FALSE), NULLIF(p_data->>'preset', ''), COALESCE((p_data->>'attendanceOn')::boolean, TRUE),
            COALESCE(NULLIF(p_data->>'hoursMode', ''), 'Flexible'), v_days, v_start, v_end, v_late, p_by)
    ON CONFLICT (farmid) DO UPDATE SET ison = EXCLUDED.ison, preset = EXCLUDED.preset, attendanceon = EXCLUDED.attendanceon, hoursmode = EXCLUDED.hoursmode,
        workdays = EXCLUDED.workdays, workstart = EXCLUDED.workstart, workend = EXCLUDED.workend, lateafter = EXCLUDED.lateafter,
        updatedby = EXCLUDED.updatedby, updatedat = now();
END;
$$;

-- ---- Helpers ----------------------------------------------------------------------------------------------
-- The person on the Staff page this login is connected to. NULL = not connected.
CREATE OR REPLACE FUNCTION fngenericwork_me(p_farmid TEXT, p_userid TEXT)
RETURNS INT LANGUAGE sql STABLE AS $$
    SELECT st.genericstaffid FROM genericstaff st
     WHERE st.farmid = p_farmid AND st.userid = p_userid AND COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)
     ORDER BY st.genericstaffid LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION fngenericwork_sessionjson(s genericworksessions)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('sessionId', s.genericworksessionid, 'day', s.workday, 'startedAt', s.startedat, 'endedAt', s.endedat,
        'minutes', GREATEST(0, floor(extract(epoch FROM COALESCE(s.endedat, now()) - s.startedat) / 60))::int,
        'lateMinutes', s.lateminutes, 'forgotten', s.endedat IS NULL AND now() - s.startedat > interval '16 hours',
        'correctedBy', s.correctedby);
$$;

-- Checks a typed end time ("2026-12-30T17:30", company time) for one session, and gives the moment it stands for.
CREATE OR REPLACE FUNCTION fngenericwork_typedend(s genericworksessions, p_endlocal TEXT)
RETURNS TIMESTAMPTZ LANGUAGE plpgsql STABLE AS $$
DECLARE v TIMESTAMPTZ := p_endlocal::timestamp AT TIME ZONE fncompany_timezone(s.farmid);
BEGIN
    -- The form knows minutes, not seconds: the minute the session started in is fine.
    IF v < s.startedat AND v >= date_trunc('minute', s.startedat) THEN v := s.startedat; END IF;
    IF v < s.startedat THEN RAISE EXCEPTION 'The end time is before the session started.' USING ERRCODE = 'P0001'; END IF;
    IF v > now() THEN RAISE EXCEPTION 'The end time is still to come.' USING ERRCODE = 'P0001'; END IF;
    IF v > s.startedat + interval '24 hours' THEN RAISE EXCEPTION 'One session cannot be longer than 24 hours.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericworksessions n WHERE n.farmid = s.farmid AND n.genericstaffid = s.genericstaffid
                AND n.genericworksessionid <> s.genericworksessionid AND n.startedat > s.startedat AND n.startedat < v) THEN
        RAISE EXCEPTION 'That end time is after the next session started.' USING ERRCODE = 'P0001';
    END IF;
    RETURN v;
END;
$$;

-- ---- My day -----------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericwork_myday(p_farmid TEXT, p_userid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH me AS (SELECT fngenericwork_me(p_farmid, p_userid) AS id)
    SELECT jsonb_build_object('settings', spgenericwork_settings_get(p_farmid), 'today', fncompany_businessdate(p_farmid),
        'staff', (SELECT jsonb_build_object('staffId', st.genericstaffid, 'name', btrim(concat_ws(' ', st.firstname, st.lastname))) FROM genericstaff st WHERE st.genericstaffid = me.id),
        'open', (SELECT fngenericwork_sessionjson(s) FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = me.id AND s.endedat IS NULL),
        'sessions', (SELECT COALESCE(jsonb_agg(fngenericwork_sessionjson(s) ORDER BY s.startedat DESC), '[]'::jsonb) FROM genericworksessions s
                      WHERE s.farmid = p_farmid AND s.genericstaffid = me.id AND (s.workday > fncompany_businessdate(p_farmid) - 14 OR s.endedat IS NULL)))
      FROM me;
$$;

CREATE OR REPLACE FUNCTION spgenericwork_start(p_farmid TEXT, p_userid TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    v_me   INT := fngenericwork_me(p_farmid, p_userid);
    v_set  genericworksettings;
    v_day  DATE := fncompany_businessdate(p_farmid);
    v_late INT;
    v_id   INT;
BEGIN
    SELECT * INTO v_set FROM genericworksettings WHERE farmid = p_farmid;
    IF v_set.farmid IS NULL OR NOT v_set.ison OR NOT v_set.attendanceon THEN RAISE EXCEPTION 'Work sessions are switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your login is not connected to a person on the Staff page yet, so your session cannot be written down.' USING ERRCODE = 'P0001'; END IF;
    PERFORM 1 FROM genericstaff WHERE genericstaffid = v_me FOR UPDATE;   -- two quick clicks wait for each other
    IF EXISTS (SELECT 1 FROM genericworksessions WHERE farmid = p_farmid AND genericstaffid = v_me AND endedat IS NULL) THEN
        RAISE EXCEPTION 'You already have a session running. End it first.' USING ERRCODE = 'P0001';
    END IF;
    IF v_set.hoursmode = 'Fixed' AND extract(isodow FROM v_day)::int = ANY (v_set.workdays)
       AND NOT EXISTS (SELECT 1 FROM genericworksessions WHERE farmid = p_farmid AND genericstaffid = v_me AND workday = v_day) THEN
        v_late := floor(extract(epoch FROM now() - ((v_day + v_set.workstart) AT TIME ZONE fncompany_timezone(p_farmid))) / 60)::int;
        IF v_late <= v_set.lateafter THEN v_late := NULL; END IF;
    END IF;
    INSERT INTO genericworksessions (farmid, genericstaffid, workday, lateminutes) VALUES (p_farmid, v_me, v_day, v_late) RETURNING genericworksessionid INTO v_id;
    RETURN v_id;
END;
$$;

-- p_endlocal NULL = now. Works with the switch off too, so nobody is left with a session that cannot be ended.
CREATE OR REPLACE FUNCTION spgenericwork_end(p_farmid TEXT, p_userid TEXT, p_endlocal TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE s genericworksessions; v_typed BOOLEAN := NULLIF(btrim(p_endlocal), '') IS NOT NULL;
BEGIN
    SELECT * INTO s FROM genericworksessions WHERE farmid = p_farmid AND genericstaffid = fngenericwork_me(p_farmid, p_userid) AND endedat IS NULL FOR UPDATE;
    IF s.genericworksessionid IS NULL THEN RAISE EXCEPTION 'You have no session running.' USING ERRCODE = 'P0001'; END IF;
    IF NOT v_typed AND now() - s.startedat > interval '16 hours' THEN RAISE EXCEPTION 'This session has been running very long. Say when you really finished.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericworksessions SET endedat = CASE WHEN v_typed THEN fngenericwork_typedend(s, p_endlocal) ELSE now() END,
        correctedby = CASE WHEN v_typed THEN p_by END, correctedat = CASE WHEN v_typed THEN now() END
     WHERE genericworksessionid = s.genericworksessionid;
END;
$$;

-- ---- The team, for managers -------------------------------------------------------------------------------
-- One day, plus everybody who is working right now (a session may have started the day before).
CREATE OR REPLACE FUNCTION spgenericwork_team(p_farmid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('settings', spgenericwork_settings_get(p_farmid), 'day', p_day,
        'people', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'name', btrim(concat_ws(' ', st.firstname, st.lastname)), 'role', st.role,
                'hasLogin', st.userid IS NOT NULL,
                'open', (SELECT fngenericwork_sessionjson(o) FROM genericworksessions o WHERE o.farmid = p_farmid AND o.genericstaffid = st.genericstaffid AND o.endedat IS NULL),
                'sessions', d.list) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname)), st.genericstaffid), '[]'::jsonb)
             FROM genericstaff st
             CROSS JOIN LATERAL (SELECT COALESCE(jsonb_agg(fngenericwork_sessionjson(s) ORDER BY s.startedat), '[]'::jsonb) AS list
                                   FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = st.genericstaffid AND s.workday = p_day) d
            WHERE st.farmid = p_farmid AND ((COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)) OR d.list <> '[]'::jsonb
                   OR EXISTS (SELECT 1 FROM genericworksessions o WHERE o.farmid = p_farmid AND o.genericstaffid = st.genericstaffid AND o.endedat IS NULL))));
$$;

-- A manager puts the end time of somebody's session right (forgotten, or typed wrongly).
CREATE OR REPLACE FUNCTION spgenericwork_fixend(p_farmid TEXT, p_id INT, p_endlocal TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE s genericworksessions;
BEGIN
    IF NULLIF(btrim(p_endlocal), '') IS NULL THEN RAISE EXCEPTION 'Say when the session ended.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO s FROM genericworksessions WHERE farmid = p_farmid AND genericworksessionid = p_id FOR UPDATE;
    IF s.genericworksessionid IS NULL THEN RAISE EXCEPTION 'That session was not found.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericworksessions SET endedat = fngenericwork_typedend(s, p_endlocal), correctedby = p_by, correctedat = now() WHERE genericworksessionid = p_id;
END;
$$;
