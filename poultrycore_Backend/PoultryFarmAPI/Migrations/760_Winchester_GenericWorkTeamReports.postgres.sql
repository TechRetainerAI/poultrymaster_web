-- 760_Winchester: Generic Employee Management: the task report, and the team's tasks for the owner and the team leads.
--
-- Run it after any re-run of 757, 758 or 759: it replaces our own
--   spgenericwork_settings_get, spgenericwork_settings_save (759)
--   fngenericsoftware_taskrule, fngenericsoftware_itemjson, spgenericsoftware_task_move, spgenericsoftware_task_rights (758)
-- Everything else is new. Nothing of anybody else is changed.
--
-- Rules
--   * Who did a task hands it in with a report of a fixed shape: who, code changes, database changes, app settings changes.
--     Each is yes or no, and a yes needs words. Three times no needs a few words about what was done.
--   * A task that was sent back needs a new report. The earlier ones are kept.
--   * The owner and admins see and give every task. A team lead sees and gives only the tasks of the software they lead,
--     and needs no other permission for that. Everybody else is refused here, by the database.
--   * A team lead reads the daily reports of the people on their team, with only the tasks of their own software and
--     without working hours (those need the Attendance permission).

ALTER TABLE genericworksettings ADD COLUMN IF NOT EXISTS taskreport BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS genericsoftwaretaskreports (
    genericsoftwaretaskreportid SERIAL PRIMARY KEY,
    farmid          TEXT NOT NULL,
    genericsoftwareitemid INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    genericstaffid  INT NOT NULL REFERENCES genericstaff (genericstaffid),
    codechanged     BOOLEAN NOT NULL,
    codetext        TEXT,
    dbchanged       BOOLEAN NOT NULL,
    dbtext          TEXT,
    settingschanged BOOLEAN NOT NULL,
    settingstext    TEXT,
    note            TEXT,
    sentat          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretaskreports_item ON genericsoftwaretaskreports (genericsoftwareitemid);
CREATE INDEX IF NOT EXISTS ix_genericsoftwaretaskreports_sent ON genericsoftwaretaskreports (farmid, sentat);

CREATE OR REPLACE FUNCTION fngenericsoftware_taskreportjson(r genericsoftwaretaskreports)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('reportId', r.genericsoftwaretaskreportid, 'by', fngenericsoftware_staffname(r.farmid, r.genericstaffid), 'at', r.sentat,
        'codeChanged', r.codechanged, 'codeText', r.codetext, 'dbChanged', r.dbchanged, 'dbText', r.dbtext,
        'settingsChanged', r.settingschanged, 'settingsText', r.settingstext, 'note', r.note);
$$;

-- ---- Settings and rules (758, 759, with the task report) ----------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericwork_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('saved', s.farmid IS NOT NULL, 'isOn', COALESCE(s.ison, FALSE), 'preset', s.preset,
        'attendanceOn', COALESCE(s.attendanceon, TRUE), 'hoursMode', COALESCE(s.hoursmode, 'Flexible'),
        'workDays', to_jsonb(COALESCE(s.workdays, ARRAY[1,2,3,4,5])),
        'workStart', to_char(COALESCE(s.workstart, '08:00'::time), 'HH24:MI'), 'workEnd', to_char(COALESCE(s.workend, '17:00'::time), 'HH24:MI'),
        'lateAfter', COALESCE(s.lateafter, 10),
        'tasksOn', COALESCE(s.taskson, FALSE), 'selfTasks', COALESCE(s.selftasks, TRUE), 'approval', COALESCE(s.approval, TRUE),
        'codeLinks', COALESCE(s.codelinks, TRUE), 'proof', COALESCE(s.proof, TRUE), 'report', COALESCE(s.report, 'Off'), 'taskReport', COALESCE(s.taskreport, TRUE))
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
        report = COALESCE(p_data->>'report', report), taskreport = COALESCE((p_data->>'taskReport')::boolean, taskreport),
        reportsince = CASE WHEN COALESCE(p_data->>'report', report) = 'Off' THEN NULL WHEN report = 'Off' OR reportsince IS NULL THEN fncompany_businessdate(p_farmid) ELSE reportsince END
     WHERE farmid = p_farmid;
END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_taskrule(p_farmid TEXT, p_rule TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.ison AND s.taskson AND CASE p_rule WHEN 'tasks' THEN TRUE WHEN 'self' THEN s.selftasks WHEN 'approval' THEN s.approval WHEN 'links' THEN s.codelinks WHEN 'proof' THEN s.proof WHEN 'report' THEN s.taskreport ELSE FALSE END
                       FROM genericworksettings s WHERE s.farmid = p_farmid), FALSE);
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_task_rights(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('tasks', fngenericsoftware_taskrule(p_farmid, 'tasks'), 'self', fngenericsoftware_taskrule(p_farmid, 'self'), 'approval', fngenericsoftware_taskrule(p_farmid, 'approval'),
        'links', fngenericsoftware_taskrule(p_farmid, 'links'), 'proof', fngenericsoftware_taskrule(p_farmid, 'proof'), 'report', fngenericsoftware_taskrule(p_farmid, 'report'), 'isAdmin', COALESCE(p_admin, FALSE), 'staffId', me.id,
        'leadOf', (SELECT COALESCE(jsonb_agg(p.genericsoftwareproductid), '[]'::jsonb) FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.ownerstaffid = me.id))
      FROM (SELECT fngenericwork_me(p_farmid, p_userid) AS id) me;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_itemjson(i genericsoftwareitems)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'kind', i.kind, 'stage', i.stage, 'title', i.title,
        'productId', i.genericsoftwareproductid, 'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid),
        'sprintId', i.genericsoftwaresprintid, 'sprintName', (SELECT s.sprintname FROM genericsoftwaresprints s WHERE s.genericsoftwaresprintid = i.genericsoftwaresprintid),
        'releaseId', i.genericsoftwarereleaseid, 'releaseVersion', (SELECT r.version FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = i.genericsoftwarereleaseid),
        'releaseStage', (SELECT r.stage FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = i.genericsoftwarereleaseid),
        'changeId', i.genericsoftwarechangeid, 'changeNumber', (SELECT c.changenumber FROM genericsoftwarechanges c WHERE c.genericsoftwarechangeid = i.genericsoftwarechangeid),
        'priority', i.priority, 'size', i.size, 'severity', i.severity, 'staffId', i.assignedstaffid, 'staffName', fngenericsoftware_staffname(i.farmid, i.assignedstaffid),
        'dueDate', i.duedate, 'late', i.duedate IS NOT NULL AND i.stage <> 'Done' AND i.duedate < fncompany_businessdate(i.farmid),
        'labels', i.labels, 'checksDone', (SELECT count(*) FROM jsonb_array_elements(i.checklist) c WHERE (c->>'done')::boolean), 'checksTotal', jsonb_array_length(i.checklist),
        'decision', i.decision, 'blockedReason', i.blockedreason, 'doneAt', i.doneat,
        'votes', (SELECT count(*) FROM genericsoftwareitemvotes v WHERE v.genericsoftwareitemid = i.genericsoftwareitemid),
        'tickets', (SELECT count(*) FROM genericsoftwareitemtickets t WHERE t.genericsoftwareitemid = i.genericsoftwareitemid))
    || jsonb_build_object('origin', i.origin, 'approval', i.approvalstatus, 'sentBackNote', i.sentbacknote, 'blockedTag', CASE WHEN i.blockedreason IS NOT NULL THEN i.blockedtag END,
        'links', i.codelinks, 'proof', i.proof, 'codeUrl', (SELECT p.codeurl FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid),
        'report', (SELECT fngenericsoftware_taskreportjson(r) FROM genericsoftwaretaskreports r WHERE r.genericsoftwareitemid = i.genericsoftwareitemid ORDER BY r.genericsoftwaretaskreportid DESC LIMIT 1));
$$;

-- ---- Handing in -------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_task_move(p_farmid TEXT, p_id INT, p_stage TEXT, p_by TEXT, p_userid TEXT, p_admin BOOLEAN, p_own BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, p_own); v_why TEXT;
BEGIN
    IF i.stage IS DISTINCT FROM p_stage AND 'Done' IN (i.stage, COALESCE(p_stage, '')) AND i.approvalstatus <> 'Rejected' AND fngenericsoftware_taskrule(p_farmid, 'approval') THEN
        v_why := fngenericsoftware_taskwhynot(i, p_userid, p_admin);
        IF v_why IS NOT NULL THEN
            RAISE EXCEPTION '%', CASE WHEN p_stage = 'Done' AND i.stage NOT IN ('Review', 'Testing') THEN v_why || ' Put it in Review when it is ready to be looked at.' ELSE v_why END USING ERRCODE = 'P0001';
        END IF;
    END IF;
    -- 760: who did the work hands it in with a report. A manager who moves somebody else's task does not need one.
    IF p_stage IN ('Review', 'Testing', 'Done') AND i.stage NOT IN ('Review', 'Testing', 'Done') AND fngenericsoftware_taskrule(p_farmid, 'report')
       AND (i.assignedstaffid = fngenericwork_me(p_farmid, p_userid) OR NOT fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid))
       AND (i.sentbacknote IS NOT NULL OR NOT EXISTS (SELECT 1 FROM genericsoftwaretaskreports r WHERE r.genericsoftwareitemid = p_id)) THEN
        RAISE EXCEPTION '%', CASE WHEN i.assignedstaffid IS NOT DISTINCT FROM fngenericwork_me(p_farmid, p_userid) AND i.assignedstaffid IS NOT NULL
            THEN 'Write the task report first. Open ' || i.itemnumber || ' to do it.' ELSE 'The person who did the work sends the task report first.' END USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, p_stage, p_by);
END;
$$;

-- {codeChanged, codeText, dbChanged, dbText, settingsChanged, settingsText, note, done}: saves the report and hands the task in.
-- done = straight to Done, for who may do that. A task that is already being looked at stays where it is.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_report(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    i      genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, TRUE);
    v_code BOOLEAN := (p_data->>'codeChanged')::boolean;
    v_db   BOOLEAN := (p_data->>'dbChanged')::boolean;
    v_set  BOOLEAN := (p_data->>'settingsChanged')::boolean;
    t_code TEXT := CASE WHEN v_code THEN fngenericsoftware_txt(p_data, 'codeText') END;
    t_db   TEXT := CASE WHEN v_db THEN fngenericsoftware_txt(p_data, 'dbText') END;
    t_set  TEXT := CASE WHEN v_set THEN fngenericsoftware_txt(p_data, 'settingsText') END;
    v_note TEXT := fngenericsoftware_txt(p_data, 'note');
    v_done BOOLEAN := COALESCE((p_data->>'done')::boolean, FALSE);
    v_why  TEXT;
BEGIN
    IF NOT fngenericsoftware_taskrule(p_farmid, 'report') THEN RAISE EXCEPTION 'The task report is switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF i.stage = 'Done' THEN RAISE EXCEPTION '% is closed, so its report stays as it is.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF v_code IS NULL OR v_db IS NULL OR v_set IS NULL THEN RAISE EXCEPTION 'Answer all three questions with yes or no.' USING ERRCODE = 'P0001'; END IF;
    IF v_code AND t_code IS NULL THEN RAISE EXCEPTION 'Say what changed in the code.' USING ERRCODE = 'P0001'; END IF;
    IF v_db AND t_db IS NULL THEN RAISE EXCEPTION 'List the database changes.' USING ERRCODE = 'P0001'; END IF;
    IF v_set AND t_set IS NULL THEN RAISE EXCEPTION 'List the app settings changes.' USING ERRCODE = 'P0001'; END IF;
    IF NOT (v_code OR v_db OR v_set) AND v_note IS NULL THEN RAISE EXCEPTION 'Say in a few words what was done.' USING ERRCODE = 'P0001'; END IF;
    IF GREATEST(length(t_code), length(t_db), length(t_set), length(v_note)) > 4000 THEN RAISE EXCEPTION 'That is too long. Keep each part under 4,000 characters.' USING ERRCODE = 'P0001'; END IF;
    IF v_done AND fngenericsoftware_taskrule(p_farmid, 'approval') THEN
        v_why := fngenericsoftware_taskwhynot(i, p_userid, p_admin);
        IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why USING ERRCODE = 'P0001'; END IF;
    END IF;
    INSERT INTO genericsoftwaretaskreports (farmid, genericsoftwareitemid, genericstaffid, codechanged, codetext, dbchanged, dbtext, settingschanged, settingstext, note)
    VALUES (p_farmid, p_id, i.assignedstaffid, v_code, t_code, v_db, t_db, v_set, t_set, v_note);
    PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Task report sent', NULL, p_by);
    PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, CASE WHEN v_done THEN 'Done' WHEN i.stage IN ('Review', 'Testing') THEN i.stage ELSE 'Review' END, p_by);
END;
$$;

-- ---- The team's tasks, for the owner, admins and team leads --------------------------------------------------------
-- The software this person may look after: everything for an admin, otherwise what they lead.
CREATE OR REPLACE FUNCTION fngenericsoftware_teamleads(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT fngenericsoftware_taskrule(p_farmid, 'tasks') AND (COALESCE(p_admin, FALSE)
        OR EXISTS (SELECT 1 FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.ownerstaffid = fngenericwork_me(p_farmid, p_userid)));
$$;

-- Locks a task this person looks after, or refuses.
CREATE OR REPLACE FUNCTION fngenericsoftware_teamlock(p_farmid TEXT, p_id INT, p_userid TEXT, p_admin BOOLEAN)
RETURNS genericsoftwareitems LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, FALSE);
BEGIN
    IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN RAISE EXCEPTION 'Tasks are switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF NOT fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid) THEN
        RAISE EXCEPTION 'Only the owner, an admin, or the lead of this software can do that.' USING ERRCODE = 'P0001';
    END IF;
    RETURN i;
END;
$$;

-- Everything open, what was done in the last 14 days and what was rejected in them. NULL = this person looks after nobody.
CREATE OR REPLACE FUNCTION spgenericsoftware_team_work(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('rights', spgenericsoftware_task_rights(p_farmid, p_userid, p_admin),
        'products', (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname, 'leadId', p.ownerstaffid,
                        'staffIds', (SELECT COALESCE(jsonb_agg(t.genericstaffid ORDER BY t.genericstaffid), '[]'::jsonb) FROM genericsoftwareteam t WHERE t.genericsoftwareproductid = p.genericsoftwareproductid))
                        ORDER BY lower(p.productname)), '[]'::jsonb)
                      FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND NOT COALESCE(p.isarchived, FALSE) AND fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, p.genericsoftwareproductid)),
        'people', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'name', fngenericsoftware_staffname(p_farmid, st.genericstaffid), 'hasLogin', st.userid IS NOT NULL,
                        'isMe', COALESCE(st.userid = p_userid, FALSE)) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname)), st.genericstaffid), '[]'::jsonb)
                    FROM genericstaff st WHERE st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)),
        'tasks', (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
                   WHERE i.farmid = p_farmid AND fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid)
                     AND (i.stage <> 'Done' OR i.doneat > now() - interval '14 days' OR (i.approvalstatus = 'Rejected' AND i.updatedat > now() - interval '14 days'))))
     WHERE fngenericsoftware_teamleads(p_farmid, p_userid, p_admin);
$$;

-- One of them. Customers and tickets stay out: they need their own permission.
CREATE OR REPLACE FUNCTION spgenericsoftware_team_one(p_farmid TEXT, p_userid TEXT, p_id INT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT spgenericsoftware_item_get(p_farmid, p_id) - 'askedBy' - 'ticketList' - 'linked'
      FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.genericsoftwareitemid = p_id AND fngenericsoftware_taskrule(p_farmid, 'tasks')
       AND fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid);
$$;

-- New: {title, description, staffId, productId, dueDate, priority, files}. Change: any of title, description, staffId, dueDate, priority;
-- what is not sent stays as it is.
CREATE OR REPLACE FUNCTION spgenericsoftware_team_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_product INT := (p_data->>'productId')::int;
BEGIN
    IF p_id IS NOT NULL THEN
        PERFORM fngenericsoftware_teamlock(p_farmid, p_id, p_userid, p_admin);
        RETURN spgenericsoftware_task_save(p_farmid, p_id, spgenericsoftware_item_get(p_farmid, p_id)
            || (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(p_data) e WHERE e.key IN ('title', 'description', 'staffId', 'dueDate', 'priority')), p_by, p_userid, p_admin);
    END IF;
    IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN RAISE EXCEPTION 'Tasks are switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF NOT fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, v_product) THEN
        RAISE EXCEPTION '%', CASE WHEN v_product IS NULL AND fngenericsoftware_teamleads(p_farmid, p_userid, p_admin) THEN 'Choose the software this task is for.'
            ELSE 'Only the owner, an admin, or the lead of this software can give out tasks.' END USING ERRCODE = 'P0001';
    END IF;
    IF (p_data->>'staffId') IS NULL THEN RAISE EXCEPTION 'Choose who will do it.' USING ERRCODE = 'P0001'; END IF;
    RETURN spgenericsoftware_task_save(p_farmid, NULL, jsonb_build_object('kind', 'Task', 'stage', 'ToDo', 'title', p_data->'title', 'description', p_data->'description', 'productId', p_data->'productId',
        'staffId', p_data->'staffId', 'dueDate', p_data->'dueDate', 'priority', COALESCE(p_data->>'priority', 'Normal'), 'files', COALESCE(p_data->'files', '[]'::jsonb)), p_by, p_userid, p_admin);
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_team_decide(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_teamlock(p_farmid, p_id, p_userid, p_admin);
    PERFORM spgenericsoftware_task_decide(p_farmid, p_id, p_action, p_data, p_by, p_userid, p_admin);
END;
$$;
CREATE OR REPLACE FUNCTION spgenericsoftware_team_comment(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS INT LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_teamlock(p_farmid, p_id, p_userid, p_admin);
    RETURN spgenericsoftware_item_comment(p_farmid, p_id, p_data, p_by);
END;
$$;
CREATE OR REPLACE FUNCTION spgenericsoftware_team_delete(p_farmid TEXT, p_id INT, p_userid TEXT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_teamlock(p_farmid, p_id, p_userid, p_admin);
    PERFORM spgenericsoftware_task_delete(p_farmid, p_id, p_userid, p_admin);
END;
$$;

-- The task reports of the last days, newest first. latest = no newer one for the same task.
CREATE OR REPLACE FUNCTION spgenericsoftware_team_reports(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT (SELECT COALESCE(jsonb_agg(fngenericsoftware_taskreportjson(r) || jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title, 'stage', i.stage, 'approval', i.approvalstatus,
                    'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid), 'staffId', r.genericstaffid,
                    'latest', NOT EXISTS (SELECT 1 FROM genericsoftwaretaskreports n WHERE n.genericsoftwareitemid = r.genericsoftwareitemid AND n.genericsoftwaretaskreportid > r.genericsoftwaretaskreportid))
                    ORDER BY r.genericsoftwaretaskreportid DESC), '[]'::jsonb)
              FROM genericsoftwaretaskreports r JOIN genericsoftwareitems i ON i.genericsoftwareitemid = r.genericsoftwareitemid
             WHERE r.farmid = p_farmid AND fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid)
               AND r.sentat > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 365)))
     WHERE fngenericsoftware_teamleads(p_farmid, p_userid, p_admin);
$$;

-- ---- The daily reports a team lead may read --------------------------------------------------------------------------
-- NULL = leads nothing. The people on their teams; only the tasks of their software; no working hours.
CREATE OR REPLACE FUNCTION spgenericwork_report_lead(p_farmid TEXT, p_userid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH led AS (SELECT p.genericsoftwareproductid AS id FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.ownerstaffid = fngenericwork_me(p_farmid, p_userid)),
    team AS (SELECT DISTINCT t.genericstaffid AS id FROM genericsoftwareteam t WHERE t.genericsoftwareproductid IN (SELECT id FROM led)),
    items AS (SELECT i.genericsoftwareitemid AS id FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.genericsoftwareproductid IN (SELECT id FROM led)),
    d AS (SELECT spgenericwork_report_team(p_farmid, p_day) AS j)
    SELECT jsonb_build_object('mode', d.j->'mode', 'day', d.j->'day', 'partly', TRUE,
        'reports', (SELECT COALESCE(jsonb_agg(r || jsonb_build_object(
                        'carry', (SELECT COALESCE(jsonb_agg(c ORDER BY cn), '[]'::jsonb) FROM jsonb_array_elements(r->'carry') WITH ORDINALITY x(c, cn) WHERE (c->>'itemId')::int IN (SELECT id FROM items)),
                        'facts', jsonb_build_object('sessions', '[]'::jsonb, 'tasks',
                            (SELECT COALESCE(jsonb_agg(t ORDER BY tn), '[]'::jsonb) FROM jsonb_array_elements(r->'facts'->'tasks') WITH ORDINALITY y(t, tn) WHERE (t->>'itemId')::int IN (SELECT id FROM items)))) ORDER BY n), '[]'::jsonb)
                      FROM jsonb_array_elements(d.j->'reports') WITH ORDINALITY z(r, n) WHERE (r->>'staffId')::int IN (SELECT id FROM team)),
        'waiting', (SELECT COALESCE(jsonb_agg(w), '[]'::jsonb) FROM jsonb_array_elements_text(d.j->'waiting') w
                     WHERE w IN (SELECT btrim(concat_ws(' ', st.firstname, st.lastname)) FROM genericstaff st WHERE st.genericstaffid IN (SELECT id FROM team))))
      FROM d WHERE EXISTS (SELECT 1 FROM led) AND fngenericsoftware_taskrule(p_farmid, 'tasks');
$$;
