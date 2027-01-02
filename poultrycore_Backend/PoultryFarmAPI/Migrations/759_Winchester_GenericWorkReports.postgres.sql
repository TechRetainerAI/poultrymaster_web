-- 759_Winchester: Generic Employee Management, phase 3: the daily report.
--
-- Run it after any re-run of 757 or 758: it replaces our own
--   spgenericwork_myday (757)
--   spgenericwork_settings_get, spgenericwork_settings_save, fngenericsoftware_tasklock,
--   spgenericsoftware_task_save, spgenericsoftware_task_start (758)
-- Nothing of anybody else is changed.
--
-- Rules
--   * The report fills itself in: sessions, tasks moved, links and pictures are READ from what was written down, never
--     typed or copied. So it always agrees with the day, also when somebody works on after sending it or an end time is
--     corrected later. Only the person's own words, and the list of what is still to finish, are stored.
--   * Work after midnight counts for the day its session started (757).
--   * Off, Optional or Required. Required only reminds. It never stops a session from ending.
--   * One report per person and day; sending again changes it. Today and the six days before can still be sent.
--   * A manager reads a report only after it was sent.

ALTER TABLE genericworksettings
    ADD COLUMN IF NOT EXISTS report      TEXT NOT NULL DEFAULT 'Off',
    ADD COLUMN IF NOT EXISTS reportsince DATE;      -- nobody is reminded of days before it was switched on
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericworksettings_report') THEN
        ALTER TABLE genericworksettings ADD CONSTRAINT ck_genericworksettings_report CHECK (report IN ('Off', 'Optional', 'Required'));
    END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS genericworkreports (
    genericworkreportid SERIAL PRIMARY KEY,
    farmid         TEXT NOT NULL,
    genericstaffid INT NOT NULL REFERENCES genericstaff (genericstaffid),
    workday        DATE NOT NULL,
    note           TEXT,
    carry          JSONB NOT NULL DEFAULT '[]'::jsonb,       -- still to finish: [{itemId, number, title, note}]
    sentat         TIMESTAMPTZ NOT NULL DEFAULT now(),
    changedat      TIMESTAMPTZ,
    CONSTRAINT ux_genericworkreports_day UNIQUE (farmid, genericstaffid, workday)
);
CREATE INDEX IF NOT EXISTS ix_genericworkreports_day ON genericworkreports (farmid, workday);

-- Which login did it. The task functions say who is asking; every line of the history then keeps it by itself.
ALTER TABLE genericsoftwareitemhistory ADD COLUMN IF NOT EXISTS byuserid TEXT;
ALTER TABLE genericsoftwareitemhistory ALTER COLUMN byuserid SET DEFAULT NULLIF(current_setting('genericwork.userid', TRUE), '');
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitemhistory_day ON genericsoftwareitemhistory (farmid, changedat);

-- ---- Settings (757, 758, with the report) ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericwork_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('saved', s.farmid IS NOT NULL, 'isOn', COALESCE(s.ison, FALSE), 'preset', s.preset,
        'attendanceOn', COALESCE(s.attendanceon, TRUE), 'hoursMode', COALESCE(s.hoursmode, 'Flexible'),
        'workDays', to_jsonb(COALESCE(s.workdays, ARRAY[1,2,3,4,5])),
        'workStart', to_char(COALESCE(s.workstart, '08:00'::time), 'HH24:MI'), 'workEnd', to_char(COALESCE(s.workend, '17:00'::time), 'HH24:MI'),
        'lateAfter', COALESCE(s.lateafter, 10),
        'tasksOn', COALESCE(s.taskson, FALSE), 'selfTasks', COALESCE(s.selftasks, TRUE), 'approval', COALESCE(s.approval, TRUE),
        'codeLinks', COALESCE(s.codelinks, TRUE), 'proof', COALESCE(s.proof, TRUE), 'report', COALESCE(s.report, 'Off'))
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
    IF COALESCE(p_data->>'report', 'Off') NOT IN ('Off', 'Optional', 'Required') THEN RAISE EXCEPTION 'Choose if the daily report is off, optional or required.' USING ERRCODE = 'P0001'; END IF;
    -- A page that does not know these switches yet leaves them as they are.
    UPDATE genericworksettings SET taskson = COALESCE((p_data->>'tasksOn')::boolean, taskson), selftasks = COALESCE((p_data->>'selfTasks')::boolean, selftasks),
        approval = COALESCE((p_data->>'approval')::boolean, approval), codelinks = COALESCE((p_data->>'codeLinks')::boolean, codelinks), proof = COALESCE((p_data->>'proof')::boolean, proof),
        report = COALESCE(p_data->>'report', report),
        reportsince = CASE WHEN COALESCE(p_data->>'report', report) = 'Off' THEN NULL WHEN report = 'Off' OR reportsince IS NULL THEN fncompany_businessdate(p_farmid) ELSE reportsince END
     WHERE farmid = p_farmid;
END;
$$;

-- ---- Who is asking (758, with one new line each) -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_tasklock(p_farmid TEXT, p_id INT, p_userid TEXT, p_own BOOLEAN)
RETURNS genericsoftwareitems LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems;
BEGIN
    PERFORM set_config('genericwork.userid', COALESCE(p_userid, ''), TRUE);   -- 759: the history remembers the login
    SELECT * INTO i FROM genericsoftwareitems WHERE genericsoftwareitemid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That task was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_own THEN
        IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN RAISE EXCEPTION 'Tasks are switched off for My day.' USING ERRCODE = 'P0001'; END IF;
        IF i.assignedstaffid IS NULL OR i.assignedstaffid IS DISTINCT FROM fngenericwork_me(p_farmid, p_userid) THEN RAISE EXCEPTION 'That is not one of your tasks.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN i;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_task_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    o       genericsoftwareitems;
    v_me    INT := fngenericwork_me(p_farmid, p_userid);
    v_staff INT := (p_data->>'staffId')::int;
    v_id    INT;
BEGIN
    PERFORM set_config('genericwork.userid', COALESCE(p_userid, ''), TRUE);   -- 759: the history remembers the login
    IF p_id IS NOT NULL THEN
        o := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, FALSE);
        IF o.approvalstatus = 'Rejected' THEN RAISE EXCEPTION '% was rejected. A manager can take it back first.', o.itemnumber USING ERRCODE = 'P0001'; END IF;
    END IF;
    IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks')
       OR fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, CASE WHEN p_id IS NULL THEN (p_data->>'productId')::int ELSE o.genericsoftwareproductid END) THEN
        RETURN spgenericsoftware_item_save(p_farmid, p_id, p_data, p_by);
    END IF;
    IF p_id IS NOT NULL THEN
        IF v_staff IS DISTINCT FROM o.assignedstaffid AND NOT (o.assignedstaffid IS NULL AND v_staff = COALESCE(v_me, -1)) THEN
            RAISE EXCEPTION 'Only a manager can give this task to somebody else.' USING ERRCODE = 'P0001';
        END IF;
        IF COALESCE(fngenericsoftware_txt(p_data, 'priority'), 'Normal') <> o.priority THEN RAISE EXCEPTION 'Only a manager can change the priority.' USING ERRCODE = 'P0001'; END IF;
        RETURN spgenericsoftware_item_save(p_farmid, p_id, p_data, p_by);
    END IF;
    IF v_staff IS NOT NULL AND v_staff IS DISTINCT FROM v_me THEN RAISE EXCEPTION 'Only a manager can give a task to somebody else. Leave "Who" empty.' USING ERRCODE = 'P0001'; END IF;
    IF v_staff IS NOT NULL AND NOT fngenericsoftware_taskrule(p_farmid, 'self') THEN RAISE EXCEPTION 'Starting your own tasks is switched off for this company. Leave "Who" empty.' USING ERRCODE = 'P0001'; END IF;
    v_id := spgenericsoftware_item_save(p_farmid, NULL, p_data, p_by);
    IF v_staff IS NOT NULL THEN
        UPDATE genericsoftwareitems SET origin = 'Self', approvalstatus = CASE WHEN fngenericsoftware_taskrule(p_farmid, 'approval') THEN 'Pending' ELSE 'Approved' END WHERE genericsoftwareitemid = v_id;
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_task_start(p_farmid TEXT, p_userid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_me INT := fngenericwork_me(p_farmid, p_userid); v_id INT; v_why TEXT := fngenericsoftware_txt(p_data, 'why'); v_result TEXT := fngenericsoftware_txt(p_data, 'result');
BEGIN
    PERFORM set_config('genericwork.userid', COALESCE(p_userid, ''), TRUE);   -- 759: the history remembers the login
    IF NOT fngenericsoftware_taskrule(p_farmid, 'self') THEN RAISE EXCEPTION 'Starting your own tasks is switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your login is not connected to a person on the Staff page yet.' USING ERRCODE = 'P0001'; END IF;
    IF v_why IS NULL OR v_result IS NULL THEN RAISE EXCEPTION 'Say why you do it and what will be ready at the end.' USING ERRCODE = 'P0001'; END IF;
    v_id := spgenericsoftware_item_save(p_farmid, NULL, jsonb_build_object('kind', 'Task', 'title', p_data->>'what', 'productId', p_data->'productId', 'staffId', v_me,
        'description', 'Why: ' || v_why || E'\n\nExpected result: ' || v_result), p_by);
    UPDATE genericsoftwareitems SET origin = 'Self', approvalstatus = CASE WHEN fngenericsoftware_taskrule(p_farmid, 'approval') THEN 'Pending' ELSE 'Approved' END WHERE genericsoftwareitemid = v_id;
    PERFORM fngenericsoftware_taskdomove(p_farmid, v_id, 'InProgress', p_by);
    RETURN v_id;
END;
$$;

-- ---- The day ---------------------------------------------------------------------------------------------------
-- The day a person is working on: the one their running session started, otherwise today.
CREATE OR REPLACE FUNCTION fngenericwork_reportday(p_farmid TEXT, p_staff INT)
RETURNS DATE LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.workday FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = p_staff AND s.endedat IS NULL AND now() - s.startedat <= interval '16 hours'),
                    fncompany_businessdate(p_farmid));
$$;

-- The day a moment belongs to: the day of the session it happened in, otherwise the day on the company's clock.
CREATE OR REPLACE FUNCTION fngenericwork_dayof(p_farmid TEXT, p_staff INT, p_at TIMESTAMPTZ)
RETURNS DATE LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.workday FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = p_staff AND s.startedat <= p_at
                        AND p_at <= COALESCE(s.endedat, s.startedat + interval '16 hours') ORDER BY s.startedat DESC LIMIT 1),
                    (p_at AT TIME ZONE fncompany_timezone(p_farmid))::date);
$$;

-- What one person did on the task board on one day: their own steps, and what a manager decided about their tasks.
CREATE OR REPLACE FUNCTION fngenericwork_dayevents(p_farmid TEXT, p_staff INT, p_day DATE)
RETURNS TABLE (itemid INT, histid BIGINT, action TEXT, note TEXT, at TIMESTAMPTZ, byme BOOLEAN) LANGUAGE sql STABLE AS $$
    SELECT h.recordid, h.genericsoftwareitemhistoryid::bigint, h.action, h.note, h.changedat, COALESCE(h.byuserid = st.userid, FALSE)
      FROM genericstaff st
      JOIN genericsoftwareitemhistory h ON h.farmid = p_farmid AND h.recordkind = 'Item'
       AND h.changedat >= p_day::timestamp AT TIME ZONE fncompany_timezone(p_farmid) AND h.changedat < (p_day + 2)::timestamp AT TIME ZONE fncompany_timezone(p_farmid)
      JOIN genericsoftwareitems i ON i.genericsoftwareitemid = h.recordid AND i.farmid = p_farmid
     WHERE st.genericstaffid = p_staff AND st.farmid = p_farmid
       AND (h.byuserid = st.userid OR (i.assignedstaffid = p_staff AND (h.action IN ('Approved', 'Sent back', 'Rejected') OR (h.action = 'Moved' AND h.note LIKE '% to Done'))))
       AND fngenericwork_dayof(p_farmid, p_staff, h.changedat) = p_day;
$$;

-- Everything that fills itself in. p_tasks FALSE = the company does not use tasks.
CREATE OR REPLACE FUNCTION fngenericwork_reportfacts(p_farmid TEXT, p_staff INT, p_day DATE, p_tasks BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH ses AS (SELECT s FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = p_staff AND s.workday = p_day),
    ev AS (SELECT * FROM fngenericwork_dayevents(p_farmid, p_staff, p_day) WHERE p_tasks),
    t AS (
        SELECT e.itemid, min(e.at) AS firstat,
            bool_or(e.action = 'Added') AS added, bool_or(e.action = 'Approved') AS approved, bool_or(e.action = 'Sent back') AS sentback, bool_or(e.action = 'Rejected') AS rejected,
            (array_agg(split_part(e.note, ' to ', 1) ORDER BY e.histid) FILTER (WHERE e.action = 'Moved'))[1] AS movedfrom,
            (array_agg(split_part(e.note, ' to ', 2) ORDER BY e.histid DESC) FILTER (WHERE e.action = 'Moved'))[1] AS movedto,
            (array_agg(CASE WHEN e.action = 'Blocked' THEN e.note END ORDER BY e.histid DESC) FILTER (WHERE e.action IN ('Blocked', 'Block taken off')))[1] AS blocked,
            array_agg(e.at) FILTER (WHERE e.byme) AS mytimes
          FROM ev e GROUP BY e.itemid)
    SELECT jsonb_build_object(
        'sessions', (SELECT COALESCE(jsonb_agg(fngenericwork_sessionjson(s) ORDER BY (s).startedat), '[]'::jsonb) FROM ses),
        'tasks', (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title,
                'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid),
                'mine', COALESCE(i.assignedstaffid = p_staff, FALSE), 'who', fngenericsoftware_staffname(i.farmid, i.assignedstaffid), 'own', i.origin = 'Self',
                'added', t.added, 'from', t.movedfrom, 'to', t.movedto, 'approved', t.approved, 'sentBack', t.sentback, 'rejected', t.rejected, 'blocked', t.blocked,
                -- A link or picture and its line in the history are written in the same moment.
                'links', (SELECT COALESCE(jsonb_agg(l->>'url'), '[]'::jsonb) FROM jsonb_array_elements(i.codelinks) l WHERE (l->>'at')::timestamptz = ANY (t.mytimes)),
                'proof', (SELECT COALESCE(jsonb_agg(l->>'path'), '[]'::jsonb) FROM jsonb_array_elements(i.proof) l WHERE (l->>'at')::timestamptz = ANY (t.mytimes)))
                ORDER BY t.firstat, t.itemid), '[]'::jsonb)
             FROM t JOIN genericsoftwareitems i ON i.genericsoftwareitemid = t.itemid));
$$;

-- Did this person work that day? What a manager decided does not count.
CREATE OR REPLACE FUNCTION fngenericwork_active(p_farmid TEXT, p_staff INT, p_day DATE)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = p_staff AND s.workday = p_day)
        OR (fngenericsoftware_taskrule(p_farmid, 'tasks') AND EXISTS (SELECT 1 FROM fngenericwork_dayevents(p_farmid, p_staff, p_day) e WHERE e.byme));
$$;

-- Still to finish. A report of an earlier day keeps the list it was sent with; otherwise it is what is in progress now,
-- with the words that were already written.
CREATE OR REPLACE FUNCTION fngenericwork_reportcarry(p_farmid TEXT, p_staff INT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN r.carry IS NOT NULL AND p_day <> fngenericwork_reportday(p_farmid, p_staff) THEN r.carry
        WHEN NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN '[]'::jsonb
        ELSE (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title,
                    'note', (SELECT c->>'note' FROM jsonb_array_elements(COALESCE(r.carry, '[]'::jsonb)) c WHERE (c->>'itemId')::int = i.genericsoftwareitemid)) ORDER BY i.itemseq), '[]'::jsonb)
                FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.assignedstaffid = p_staff AND i.stage = 'InProgress') END
      FROM (SELECT 1) one LEFT JOIN genericworkreports r ON r.farmid = p_farmid AND r.genericstaffid = p_staff AND r.workday = p_day;
$$;

-- For My day: is there a report to write, which earlier days have none, and the last words left on a task.
CREATE OR REPLACE FUNCTION fngenericwork_reportstate(p_farmid TEXT, p_staff INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN p_staff IS NULL OR s.farmid IS NULL OR NOT s.ison OR s.report = 'Off' THEN NULL ELSE jsonb_build_object('mode', s.report, 'day', d.day,
        'active', fngenericwork_active(p_farmid, p_staff, d.day),
        'sentAt', (SELECT r.sentat FROM genericworkreports r WHERE r.farmid = p_farmid AND r.genericstaffid = p_staff AND r.workday = d.day),
        'missing', (SELECT COALESCE(jsonb_agg(x::date ORDER BY x DESC), '[]'::jsonb) FROM generate_series(d.day - 6, d.day - 1, interval '1 day') x
                     WHERE x::date >= s.reportsince AND NOT EXISTS (SELECT 1 FROM genericworkreports r WHERE r.farmid = p_farmid AND r.genericstaffid = p_staff AND r.workday = x::date)
                       AND fngenericwork_active(p_farmid, p_staff, x::date)),
        'left', (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', c->'itemId', 'note', c->>'note', 'day', l.workday)), '[]'::jsonb)
                   FROM (SELECT r.carry, r.workday FROM genericworkreports r WHERE r.farmid = p_farmid AND r.genericstaffid = p_staff ORDER BY r.workday DESC LIMIT 1) l,
                        jsonb_array_elements(l.carry) c WHERE c->>'note' IS NOT NULL)) END
      FROM (SELECT fngenericwork_reportday(p_farmid, p_staff) AS day) d LEFT JOIN genericworksettings s ON s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION spgenericwork_myday(p_farmid TEXT, p_userid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH me AS (SELECT fngenericwork_me(p_farmid, p_userid) AS id)
    SELECT jsonb_build_object('settings', spgenericwork_settings_get(p_farmid), 'today', fncompany_businessdate(p_farmid),
        'staff', (SELECT jsonb_build_object('staffId', st.genericstaffid, 'name', btrim(concat_ws(' ', st.firstname, st.lastname))) FROM genericstaff st WHERE st.genericstaffid = me.id),
        'open', (SELECT fngenericwork_sessionjson(s) FROM genericworksessions s WHERE s.farmid = p_farmid AND s.genericstaffid = me.id AND s.endedat IS NULL),
        'sessions', (SELECT COALESCE(jsonb_agg(fngenericwork_sessionjson(s) ORDER BY s.startedat DESC), '[]'::jsonb) FROM genericworksessions s
                      WHERE s.farmid = p_farmid AND s.genericstaffid = me.id AND (s.workday > fncompany_businessdate(p_farmid) - 14 OR s.endedat IS NULL)),
        'report', fngenericwork_reportstate(p_farmid, me.id))
      FROM me;
$$;

-- ---- My report ---------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericwork_report_get(p_farmid TEXT, p_userid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('day', d.day, 'facts', fngenericwork_reportfacts(p_farmid, d.me, d.day, r.sentat IS NOT NULL OR fngenericsoftware_taskrule(p_farmid, 'tasks')),
        'carry', fngenericwork_reportcarry(p_farmid, d.me, d.day), 'note', r.note, 'sentAt', r.sentat, 'changedAt', r.changedat)
      FROM (SELECT m.me, COALESCE(p_day, fngenericwork_reportday(p_farmid, m.me)) AS day FROM (SELECT fngenericwork_me(p_farmid, p_userid) AS me) m) d
      LEFT JOIN genericworkreports r ON r.farmid = p_farmid AND r.genericstaffid = d.me AND r.workday = d.day
     WHERE d.me IS NOT NULL;
$$;

-- {day, note, carry: [{itemId, note}]}. Only the words are taken from the page.
CREATE OR REPLACE FUNCTION spgenericwork_report_send(p_farmid TEXT, p_userid TEXT, p_data JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_me    INT := fngenericwork_me(p_farmid, p_userid);
    v_now   DATE := fngenericwork_reportday(p_farmid, v_me);
    v_day   DATE := COALESCE(NULLIF(p_data->>'day', '')::date, v_now);
    v_note  TEXT := NULLIF(btrim(p_data->>'note'), '');
    v_words JSONB := CASE WHEN jsonb_typeof(p_data->'carry') = 'array' THEN p_data->'carry' ELSE '[]'::jsonb END;
    v_carry JSONB;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericworksettings s WHERE s.farmid = p_farmid AND s.ison AND s.report <> 'Off') THEN RAISE EXCEPTION 'The daily report is switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your login is not connected to a person on the Staff page yet, so your report cannot be sent.' USING ERRCODE = 'P0001'; END IF;
    IF v_day > v_now THEN RAISE EXCEPTION 'That day is still to come.' USING ERRCODE = 'P0001'; END IF;
    IF v_day < v_now - 6 THEN RAISE EXCEPTION 'That day is more than a week ago, so its report can no longer be changed.' USING ERRCODE = 'P0001'; END IF;
    IF length(v_note) > 4000 OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_words) w WHERE length(w->>'note') > 500) THEN RAISE EXCEPTION 'That is too long. Keep it short.' USING ERRCODE = 'P0001'; END IF;
    IF v_note IS NULL AND NOT fngenericwork_active(p_farmid, v_me, v_day) THEN RAISE EXCEPTION 'There is nothing in this report yet. Write a few words first.' USING ERRCODE = 'P0001'; END IF;
    PERFORM 1 FROM genericstaff WHERE genericstaffid = v_me FOR UPDATE;
    SELECT COALESCE(jsonb_agg(c || jsonb_build_object('note', NULLIF(btrim((SELECT w->>'note' FROM jsonb_array_elements(v_words) w WHERE w->>'itemId' = c->>'itemId' LIMIT 1)), '')) ORDER BY n), '[]'::jsonb)
      INTO v_carry FROM jsonb_array_elements(fngenericwork_reportcarry(p_farmid, v_me, v_day)) WITH ORDINALITY t(c, n);
    INSERT INTO genericworkreports (farmid, genericstaffid, workday, note, carry) VALUES (p_farmid, v_me, v_day, v_note, v_carry)
    ON CONFLICT (farmid, genericstaffid, workday) DO UPDATE SET note = EXCLUDED.note, carry = EXCLUDED.carry, changedat = now();
END;
$$;

-- ---- The team's reports of one day, for managers --------------------------------------------------------------------
-- waiting = who worked that day and has not sent a report. Only a required report is waited for.
CREATE OR REPLACE FUNCTION spgenericwork_report_team(p_farmid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('mode', COALESCE(s.report, 'Off'), 'day', p_day,
        'reports', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'name', btrim(concat_ws(' ', st.firstname, st.lastname)), 'note', r.note, 'carry', r.carry,
                        'sentAt', r.sentat, 'changedAt', r.changedat, 'facts', fngenericwork_reportfacts(p_farmid, st.genericstaffid, p_day, TRUE)) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname)), st.genericstaffid), '[]'::jsonb)
                      FROM genericworkreports r JOIN genericstaff st ON st.genericstaffid = r.genericstaffid WHERE r.farmid = p_farmid AND r.workday = p_day),
        'waiting', CASE WHEN s.report = 'Required' AND p_day >= s.reportsince THEN (SELECT COALESCE(jsonb_agg(btrim(concat_ws(' ', st.firstname, st.lastname)) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname))), '[]'::jsonb)
                      FROM genericstaff st WHERE st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)
                       AND NOT EXISTS (SELECT 1 FROM genericworkreports r WHERE r.farmid = p_farmid AND r.genericstaffid = st.genericstaffid AND r.workday = p_day)
                       AND fngenericwork_active(p_farmid, st.genericstaffid, p_day)) ELSE '[]'::jsonb END)
      FROM (SELECT 1) one LEFT JOIN genericworksettings s ON s.farmid = p_farmid;
$$;
