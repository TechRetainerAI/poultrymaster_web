-- 761_Winchester: Generic Employee Management: tasks for a group, everybody sees only their own board, and the final report of the day.
--
-- Run it after any re-run of 757 to 760: it replaces our own
--   fngenericsoftware_taskwhynot, spgenericsoftware_task_decide, spgenericsoftware_task_mine, spgenericsoftware_task_mineone (758)
--   fngenericsoftware_tasklock, spgenericsoftware_task_save, fngenericwork_dayevents, fngenericwork_reportfacts,
--   fngenericwork_reportcarry, spgenericwork_report_get, spgenericwork_report_send, spgenericwork_report_team (759)
--   fngenericsoftware_itemjson, spgenericsoftware_task_move, spgenericsoftware_task_report, spgenericsoftware_team_save,
--   spgenericsoftware_team_reports, spgenericwork_report_lead (760)
-- Everything else is new. Nothing of anybody else is changed.
--
-- Rules
--   * A task has one person who leads it (assignedstaffid) and may have more people who work on it together.
--     Everybody of the group finds it on their board and may move it, comment on it and hand it in.
--   * While Tasks is on, a person sees their own tasks and those of their group. The lead of a software sees all its tasks,
--     the owner and admins see everything. The database decides that, for the board and for the reports.
--   * A task that is given to somebody is on the board at once, under To do.
--   * The final report of the day has the same fixed shape as the task report: code, database, app settings, each yes or no.
--     Only companies with tasks are asked. Who reads it: the owner and admins all, a team lead their people, others only their own.
--     The Attendance permission no longer opens other people's reports.
--   * Who sends the final report says which of their tasks are finished. Those go straight to Done, from any column, also where
--     a manager normally approves: the report tells the manager, who can still send a finished task back.

CREATE TABLE IF NOT EXISTS genericsoftwareitempeople (
    farmid                TEXT NOT NULL,
    genericsoftwareitemid INT NOT NULL REFERENCES genericsoftwareitems (genericsoftwareitemid) ON DELETE CASCADE,
    genericstaffid        INT NOT NULL REFERENCES genericstaff (genericstaffid),
    addedat               TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (genericsoftwareitemid, genericstaffid)
);
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitempeople_staff ON genericsoftwareitempeople (farmid, genericstaffid);

-- Null = sent before 761, or a company without tasks.
ALTER TABLE genericworkreports
    ADD COLUMN IF NOT EXISTS codechanged BOOLEAN, ADD COLUMN IF NOT EXISTS codetext TEXT,
    ADD COLUMN IF NOT EXISTS dbchanged BOOLEAN, ADD COLUMN IF NOT EXISTS dbtext TEXT,
    ADD COLUMN IF NOT EXISTS settingschanged BOOLEAN, ADD COLUMN IF NOT EXISTS settingstext TEXT;

-- ---- Who belongs to a task ------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericsoftware_taskmember(i genericsoftwareitems, p_staff INT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT p_staff IS NOT NULL AND (COALESCE(i.assignedstaffid = p_staff, FALSE)
        OR EXISTS (SELECT 1 FROM genericsoftwareitempeople x WHERE x.genericsoftwareitemid = i.genericsoftwareitemid AND x.genericstaffid = p_staff));
$$;

-- May this login see the task? What somebody wrote down themselves stays visible to them until it is given to someone.
CREATE OR REPLACE FUNCTION fngenericsoftware_taskseen(i genericsoftwareitems, p_userid TEXT, p_admin BOOLEAN)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN COALESCE(p_admin, FALSE) OR NOT fngenericsoftware_taskrule(i.farmid, 'tasks') THEN TRUE
        ELSE fngenericsoftware_taskmanager(i.farmid, p_userid, FALSE, i.genericsoftwareproductid) OR fngenericsoftware_taskmember(i, fngenericwork_me(i.farmid, p_userid))
          OR (i.assignedstaffid IS NULL AND EXISTS (SELECT 1 FROM genericsoftwareitemhistory h WHERE h.farmid = i.farmid AND h.recordkind = 'Item' AND h.recordid = i.genericsoftwareitemid AND h.action = 'Added' AND h.byuserid = p_userid)) END;
$$;

-- Refuses what this login may not see.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_seen(p_farmid TEXT, p_userid TEXT, p_id INT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems;
BEGIN
    SELECT * INTO i FROM genericsoftwareitems WHERE genericsoftwareitemid = p_id AND farmid = p_farmid;
    IF NOT FOUND OR NOT fngenericsoftware_taskseen(i, p_userid, p_admin) THEN RAISE EXCEPTION 'That is not one of your tasks.' USING ERRCODE = 'P0001'; END IF;
END;
$$;

-- people: the one who leads the task first, then the rest of the group.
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
        'report', (SELECT fngenericsoftware_taskreportjson(r) FROM genericsoftwaretaskreports r WHERE r.genericsoftwareitemid = i.genericsoftwareitemid ORDER BY r.genericsoftwaretaskreportid DESC LIMIT 1),
        'people', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', m.id, 'name', fngenericsoftware_staffname(i.farmid, m.id), 'lead', m.n = 0) ORDER BY m.n, fngenericsoftware_staffname(i.farmid, m.id)), '[]'::jsonb)
                     FROM (SELECT i.assignedstaffid AS id, 0 AS n WHERE i.assignedstaffid IS NOT NULL
                           UNION ALL SELECT x.genericstaffid, 1 FROM genericsoftwareitempeople x WHERE x.genericsoftwareitemid = i.genericsoftwareitemid AND x.genericstaffid IS DISTINCT FROM i.assignedstaffid) m));
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_taskwhynot(i genericsoftwareitems, p_userid TEXT, p_admin BOOLEAN)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN COALESCE(p_admin, FALSE) THEN NULL
        WHEN NOT fngenericsoftware_taskmanager(i.farmid, p_userid, FALSE, i.genericsoftwareproductid) THEN 'Only a manager can do that: the owner, an admin, or the lead of this software.'
        WHEN fngenericsoftware_taskmember(i, fngenericwork_me(i.farmid, p_userid)) THEN 'This is your own task, so somebody else has to approve it.' END;
$$;

CREATE OR REPLACE FUNCTION fngenericsoftware_tasklock(p_farmid TEXT, p_id INT, p_userid TEXT, p_own BOOLEAN)
RETURNS genericsoftwareitems LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems;
BEGIN
    PERFORM set_config('genericwork.userid', COALESCE(p_userid, ''), TRUE);   -- 759: the history remembers the login
    SELECT * INTO i FROM genericsoftwareitems WHERE genericsoftwareitemid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That task was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_own THEN
        IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN RAISE EXCEPTION 'Tasks are switched off for My day.' USING ERRCODE = 'P0001'; END IF;
        IF NOT fngenericsoftware_taskmember(i, fngenericwork_me(p_farmid, p_userid)) THEN RAISE EXCEPTION 'That is not one of your tasks.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN i;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_task_mine(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('rights', spgenericsoftware_task_rights(p_farmid, p_userid, p_admin),
        'products', CASE WHEN r.is_on THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname) ORDER BY lower(p.productname)), '[]'::jsonb)
                                              FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND NOT COALESCE(p.isarchived, FALSE)) ELSE '[]'::jsonb END,
        'tasks', CASE WHEN r.is_on THEN (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
            WHERE i.farmid = p_farmid AND fngenericsoftware_taskmember(i, r.me) AND (i.stage <> 'Done' OR i.doneat > now() - interval '7 days' OR (i.approvalstatus = 'Rejected' AND i.updatedat > now() - interval '14 days'))) ELSE '[]'::jsonb END)
      FROM (SELECT fngenericsoftware_taskrule(p_farmid, 'tasks') AS is_on, fngenericwork_me(p_farmid, p_userid) AS me) r;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_task_mineone(p_farmid TEXT, p_userid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT spgenericsoftware_item_get(p_farmid, p_id) - 'askedBy' - 'ticketList' - 'linked'
      FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.genericsoftwareitemid = p_id AND fngenericsoftware_taskmember(i, fngenericwork_me(p_farmid, p_userid)) AND fngenericsoftware_taskrule(p_farmid, 'tasks');
$$;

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
       AND (fngenericsoftware_taskmember(i, fngenericwork_me(p_farmid, p_userid)) OR NOT fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid))
       AND (i.sentbacknote IS NOT NULL OR NOT EXISTS (SELECT 1 FROM genericsoftwaretaskreports r WHERE r.genericsoftwareitemid = p_id)) THEN
        RAISE EXCEPTION '%', CASE WHEN fngenericsoftware_taskmember(i, fngenericwork_me(p_farmid, p_userid))
            THEN 'Write the task report first. Open ' || i.itemnumber || ' to do it.' ELSE 'The person who did the work sends the task report first.' END USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, p_stage, p_by);
END;
$$;

-- Whoever of the group hands it in signs the report.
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
    IF GREATEST(length(t_code), length(t_db), length(t_set), length(v_note)) > 20000 THEN RAISE EXCEPTION 'That is too long. Keep each part under 20,000 characters.' USING ERRCODE = 'P0001'; END IF;
    IF v_done AND fngenericsoftware_taskrule(p_farmid, 'approval') THEN
        v_why := fngenericsoftware_taskwhynot(i, p_userid, p_admin);
        IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why USING ERRCODE = 'P0001'; END IF;
    END IF;
    INSERT INTO genericsoftwaretaskreports (farmid, genericsoftwareitemid, genericstaffid, codechanged, codetext, dbchanged, dbtext, settingschanged, settingstext, note)
    VALUES (p_farmid, p_id, fngenericwork_me(p_farmid, p_userid), v_code, t_code, v_db, t_db, v_set, t_set, v_note);
    PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Task report sent', NULL, p_by);
    PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, CASE WHEN v_done THEN 'Done' WHEN i.stage IN ('Review', 'Testing') THEN i.stage ELSE 'Review' END, p_by);
END;
$$;

-- ---- Giving a task, also to a group ------------------------------------------------------------------------------------
-- p_people: [staffId, ...], the others of the group. Who leads the task is never in it twice.
CREATE OR REPLACE FUNCTION fngenericsoftware_taskpeople(p_farmid TEXT, p_id INT, p_people JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_lead INT; v_new INT[]; v_old INT[];
BEGIN
    SELECT i.assignedstaffid INTO v_lead FROM genericsoftwareitems i WHERE i.genericsoftwareitemid = p_id;
    IF p_people IS NOT NULL AND jsonb_typeof(p_people) = 'array' THEN
        v_new := ARRAY(SELECT DISTINCT e::int FROM jsonb_array_elements_text(p_people) e WHERE e::int IS DISTINCT FROM v_lead ORDER BY 1);
        v_old := ARRAY(SELECT x.genericstaffid FROM genericsoftwareitempeople x WHERE x.genericsoftwareitemid = p_id ORDER BY 1);
        IF cardinality(v_new) > 0 AND v_lead IS NULL THEN RAISE EXCEPTION 'Choose who leads this task.' USING ERRCODE = 'P0001'; END IF;
        IF cardinality(v_new) > 20 THEN RAISE EXCEPTION 'At most 20 people on one task.' USING ERRCODE = 'P0001'; END IF;
        IF EXISTS (SELECT 1 FROM unnest(v_new) n WHERE n <> ALL (v_old) AND NOT EXISTS (SELECT 1 FROM genericstaff st WHERE st.genericstaffid = n AND st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE)) THEN
            RAISE EXCEPTION 'One of these people is not on the Staff page of this company.' USING ERRCODE = 'P0001';
        END IF;
        DELETE FROM genericsoftwareitempeople WHERE genericsoftwareitemid = p_id AND genericstaffid <> ALL (v_new);
        INSERT INTO genericsoftwareitempeople (farmid, genericsoftwareitemid, genericstaffid) SELECT p_farmid, p_id, n FROM unnest(v_new) n ON CONFLICT DO NOTHING;
        IF v_new IS DISTINCT FROM v_old THEN
            PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Changed', 'Works on it too: ' || COALESCE((SELECT string_agg(fngenericsoftware_staffname(p_farmid, n), ', ') FROM unnest(v_new) n), 'nobody'), p_by);
        END IF;
    ELSE
        DELETE FROM genericsoftwareitempeople WHERE genericsoftwareitemid = p_id AND genericstaffid = v_lead;
    END IF;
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
        -- 761: what is given to somebody is on the board at once.
        IF p_id IS NULL AND v_staff IS NOT NULL AND NOT p_data ? 'stage' AND fngenericsoftware_taskrule(p_farmid, 'tasks') THEN p_data := p_data || '{"stage": "ToDo"}'::jsonb; END IF;
        v_id := spgenericsoftware_item_save(p_farmid, p_id, p_data, p_by);
        PERFORM fngenericsoftware_taskpeople(p_farmid, v_id, p_data->'people', p_by);
        IF o.stage = 'Backlog' AND o.assignedstaffid IS NULL AND v_staff IS NOT NULL AND fngenericsoftware_taskrule(p_farmid, 'tasks') AND COALESCE(p_data->>'decision', '') <> 'No' THEN
            PERFORM fngenericsoftware_taskdomove(p_farmid, v_id, 'ToDo', p_by);
        END IF;
        RETURN v_id;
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
    v_id := spgenericsoftware_item_save(p_farmid, NULL, p_data || CASE WHEN v_staff IS NOT NULL THEN '{"stage": "ToDo"}'::jsonb ELSE '{}'::jsonb END, p_by);
    IF v_staff IS NOT NULL THEN
        UPDATE genericsoftwareitems SET origin = 'Self', approvalstatus = CASE WHEN fngenericsoftware_taskrule(p_farmid, 'approval') THEN 'Pending' ELSE 'Approved' END WHERE genericsoftwareitemid = v_id;
    END IF;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_team_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_product INT := (p_data->>'productId')::int;
BEGIN
    IF p_id IS NOT NULL THEN
        PERFORM fngenericsoftware_teamlock(p_farmid, p_id, p_userid, p_admin);
        RETURN spgenericsoftware_task_save(p_farmid, p_id, (spgenericsoftware_item_get(p_farmid, p_id) - 'people')
            || (SELECT COALESCE(jsonb_object_agg(e.key, e.value), '{}'::jsonb) FROM jsonb_each(p_data) e WHERE e.key IN ('title', 'description', 'staffId', 'dueDate', 'priority', 'people')), p_by, p_userid, p_admin);
    END IF;
    IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN RAISE EXCEPTION 'Tasks are switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF NOT fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, v_product) THEN
        RAISE EXCEPTION '%', CASE WHEN v_product IS NULL AND fngenericsoftware_teamleads(p_farmid, p_userid, p_admin) THEN 'Choose the software this task is for.'
            ELSE 'Only the owner, an admin, or the lead of this software can give out tasks.' END USING ERRCODE = 'P0001';
    END IF;
    IF (p_data->>'staffId') IS NULL THEN RAISE EXCEPTION 'Choose who will do it.' USING ERRCODE = 'P0001'; END IF;
    RETURN spgenericsoftware_task_save(p_farmid, NULL, jsonb_build_object('kind', 'Task', 'stage', 'ToDo', 'title', p_data->'title', 'description', p_data->'description', 'productId', p_data->'productId',
        'staffId', p_data->'staffId', 'dueDate', p_data->'dueDate', 'priority', COALESCE(p_data->>'priority', 'Normal'), 'files', COALESCE(p_data->'files', '[]'::jsonb), 'people', COALESCE(p_data->'people', '[]'::jsonb)), p_by, p_userid, p_admin);
END;
$$;

-- Moving somebody's task on the board, for who looks after it.
CREATE OR REPLACE FUNCTION spgenericsoftware_team_move(p_farmid TEXT, p_id INT, p_stage TEXT, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_teamlock(p_farmid, p_id, p_userid, p_admin);
    PERFORM spgenericsoftware_task_move(p_farmid, p_id, p_stage, p_by, p_userid, p_admin, FALSE);
END;
$$;

-- 761: a task that came to Done with somebody's final report can be sent back too.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_decide(p_farmid TEXT, p_id INT, p_action TEXT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    i      genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, FALSE);
    v_why  TEXT := fngenericsoftware_taskwhynot(i, p_userid, p_admin);
    v_note TEXT := left(fngenericsoftware_txt(p_data, 'note'), 1000);
BEGIN
    IF v_why IS NOT NULL THEN RAISE EXCEPTION '%', v_why USING ERRCODE = 'P0001'; END IF;
    IF p_action IN ('back', 'reject') AND v_note IS NULL THEN RAISE EXCEPTION 'Say why in a few words, so the person knows what to do.' USING ERRCODE = 'P0001'; END IF;
    IF p_action = 'approve' THEN
        IF i.stage = 'Done' AND i.approvalstatus <> 'Rejected' THEN RAISE EXCEPTION '% is already done.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
        PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, 'Done', p_by);
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Approved', v_note, p_by);
    ELSIF p_action = 'accept' THEN
        IF i.approvalstatus = 'Approved' THEN RAISE EXCEPTION '% was already accepted.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareitems SET approvalstatus = 'Approved', stage = CASE WHEN i.approvalstatus = 'Rejected' THEN 'InProgress' ELSE stage END, updatedat = now() WHERE genericsoftwareitemid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, CASE WHEN i.approvalstatus = 'Rejected' THEN 'Taken back after it was rejected' ELSE 'Idea accepted' END, v_note, p_by);
    ELSIF p_action = 'back' THEN
        IF i.stage NOT IN ('Review', 'Testing', 'Done') OR i.approvalstatus = 'Rejected' THEN RAISE EXCEPTION 'Only a task that was handed in or finished can be sent back.' USING ERRCODE = 'P0001'; END IF;
        PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, 'InProgress', p_by);
        UPDATE genericsoftwareitems SET sentbacknote = v_note WHERE genericsoftwareitemid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Sent back', v_note, p_by);
    ELSIF p_action = 'reject' THEN
        IF i.origin <> 'Self' OR i.approvalstatus <> 'Pending' THEN RAISE EXCEPTION 'Only work that somebody started by themselves and that is not accepted yet can be rejected. Send this one back instead.' USING ERRCODE = 'P0001'; END IF;
        IF i.genericsoftwarechangeid IS NOT NULL OR fngenericsoftware_isreleased(i.genericsoftwarereleaseid) THEN RAISE EXCEPTION '% is part of paid or released work, so it cannot be rejected.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
        UPDATE genericsoftwareitems SET stage = 'Done', doneat = NULL, approvalstatus = 'Rejected', sentbacknote = v_note, blockedreason = NULL, blockedtag = NULL,
            genericsoftwaresprintid = NULL, genericsoftwarereleaseid = NULL, updatedat = now() WHERE genericsoftwareitemid = p_id;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Rejected', v_note, p_by);
        PERFORM fngenericsoftware_telltickets(p_farmid, p_id, i.itemnumber || ' "' || i.title || '" will not go on.', p_by);
    ELSE RAISE EXCEPTION 'Unknown action.' USING ERRCODE = 'P0001';
    END IF;
    -- The words and pictures stay readable under the task.
    IF p_action IN ('back', 'reject') THEN
        INSERT INTO genericsoftwareitemcomments (farmid, genericsoftwareitemid, body, files, createdby)
        VALUES (p_farmid, p_id, CASE p_action WHEN 'back' THEN 'Sent back: ' ELSE 'Rejected: ' END || v_note, fngenericsoftware_files(p_farmid, p_data->'files'), p_by);
    END IF;
END;
$$;

-- ---- The board ---------------------------------------------------------------------------------------------------------
-- The tasks this login may see: for the Tasks page (737) and for the lists its forms use.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_list(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
     WHERE i.farmid = p_farmid AND (i.stage <> 'Done'
        OR COALESCE(i.doneat, CASE WHEN i.approvalstatus = 'Rejected' THEN i.updatedat END) > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 730)))
       AND fngenericsoftware_taskseen(i, p_userid, p_admin);
$$;

CREATE OR REPLACE FUNCTION spgenericsoftware_task_worklookups(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT w.j || jsonb_build_object('items', (SELECT COALESCE(jsonb_agg(e ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(w.j->'items') WITH ORDINALITY t(e, n)
             JOIN genericsoftwareitems i ON i.genericsoftwareitemid = (e->>'itemId')::int WHERE fngenericsoftware_taskseen(i, p_userid, p_admin)))
      FROM (SELECT spgenericsoftware_work_lookups(p_farmid) AS j) w;
$$;

-- The task board of Employee Management. people: for who looks after tasks everybody, for others only who shares a task with them.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_board(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH t AS (SELECT CASE WHEN fngenericsoftware_taskrule(p_farmid, 'tasks') THEN spgenericsoftware_task_list(p_farmid, p_userid, p_admin, p_days) ELSE '[]'::jsonb END AS j)
    SELECT jsonb_build_object('rights', spgenericsoftware_task_rights(p_farmid, p_userid, p_admin), 'tasks', t.j,
        'people', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'name', fngenericsoftware_staffname(p_farmid, st.genericstaffid), 'hasLogin', st.userid IS NOT NULL,
                          'isMe', COALESCE(st.userid = p_userid, FALSE)) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname)), st.genericstaffid), '[]'::jsonb)
                     FROM genericstaff st WHERE st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE
                      AND ((COALESCE(st.isactive, TRUE) AND fngenericsoftware_teamleads(p_farmid, p_userid, p_admin))
                        OR st.genericstaffid IN (SELECT (p->>'staffId')::int FROM jsonb_array_elements(t.j) x, jsonb_array_elements(x->'people') p))))
      FROM t;
$$;

-- Everybody reads the reports of the tasks they may see, so a group reads each other's reports on the task they share.
CREATE OR REPLACE FUNCTION spgenericsoftware_team_reports(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_taskreportjson(r) || jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title, 'stage', i.stage, 'approval', i.approvalstatus,
                    'productName', (SELECT p.productname FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid), 'productId', i.genericsoftwareproductid, 'staffId', r.genericstaffid, 'people', fngenericsoftware_itemjson(i)->'people',
                    'latest', NOT EXISTS (SELECT 1 FROM genericsoftwaretaskreports n WHERE n.genericsoftwareitemid = r.genericsoftwareitemid AND n.genericsoftwaretaskreportid > r.genericsoftwaretaskreportid))
                    ORDER BY r.genericsoftwaretaskreportid DESC), '[]'::jsonb)
              FROM genericsoftwaretaskreports r JOIN genericsoftwareitems i ON i.genericsoftwareitemid = r.genericsoftwareitemid
             WHERE r.farmid = p_farmid AND fngenericsoftware_taskrule(p_farmid, 'tasks')
               AND (r.genericstaffid = fngenericwork_me(p_farmid, p_userid) OR fngenericsoftware_taskseen(i, p_userid, p_admin))
               AND r.sentat > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 365));
$$;

-- ---- The final report of the day -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngenericwork_dayevents(p_farmid TEXT, p_staff INT, p_day DATE)
RETURNS TABLE (itemid INT, histid BIGINT, action TEXT, note TEXT, at TIMESTAMPTZ, byme BOOLEAN) LANGUAGE sql STABLE AS $$
    SELECT h.recordid, h.genericsoftwareitemhistoryid::bigint, h.action, h.note, h.changedat, COALESCE(h.byuserid = st.userid, FALSE)
      FROM genericstaff st
      JOIN genericsoftwareitemhistory h ON h.farmid = p_farmid AND h.recordkind = 'Item'
       AND h.changedat >= p_day::timestamp AT TIME ZONE fncompany_timezone(p_farmid) AND h.changedat < (p_day + 2)::timestamp AT TIME ZONE fncompany_timezone(p_farmid)
      JOIN genericsoftwareitems i ON i.genericsoftwareitemid = h.recordid AND i.farmid = p_farmid
     WHERE st.genericstaffid = p_staff AND st.farmid = p_farmid
       AND (h.byuserid = st.userid OR (fngenericsoftware_taskmember(i, p_staff) AND (h.action IN ('Approved', 'Sent back', 'Rejected') OR (h.action = 'Moved' AND h.note LIKE '% to Done'))))
       AND fngenericwork_dayof(p_farmid, p_staff, h.changedat) = p_day;
$$;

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
                'mine', fngenericsoftware_taskmember(i, p_staff), 'who', fngenericsoftware_staffname(i.farmid, i.assignedstaffid), 'own', i.origin = 'Self',
                'added', t.added, 'from', t.movedfrom, 'to', t.movedto, 'approved', t.approved, 'sentBack', t.sentback, 'rejected', t.rejected, 'blocked', t.blocked,
                -- A link or picture and its line in the history are written in the same moment.
                'links', (SELECT COALESCE(jsonb_agg(l->>'url'), '[]'::jsonb) FROM jsonb_array_elements(i.codelinks) l WHERE (l->>'at')::timestamptz = ANY (t.mytimes)),
                'proof', (SELECT COALESCE(jsonb_agg(l->>'path'), '[]'::jsonb) FROM jsonb_array_elements(i.proof) l WHERE (l->>'at')::timestamptz = ANY (t.mytimes)))
                ORDER BY t.firstat, t.itemid), '[]'::jsonb)
             FROM t JOIN genericsoftwareitems i ON i.genericsoftwareitemid = t.itemid));
$$;

CREATE OR REPLACE FUNCTION fngenericwork_reportcarry(p_farmid TEXT, p_staff INT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN r.carry IS NOT NULL AND p_day <> fngenericwork_reportday(p_farmid, p_staff) THEN r.carry
        WHEN NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN '[]'::jsonb
        ELSE (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title,
                    'note', (SELECT c->>'note' FROM jsonb_array_elements(COALESCE(r.carry, '[]'::jsonb)) c WHERE (c->>'itemId')::int = i.genericsoftwareitemid)) ORDER BY i.itemseq), '[]'::jsonb)
                FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND fngenericsoftware_taskmember(i, p_staff) AND i.stage = 'InProgress') END
      FROM (SELECT 1) one LEFT JOIN genericworkreports r ON r.farmid = p_farmid AND r.genericstaffid = p_staff AND r.workday = p_day;
$$;

-- asks = the three questions. open = what the person can say is finished. handedIn = the task reports of that day, so nobody types them twice.
CREATE OR REPLACE FUNCTION spgenericwork_report_get(p_farmid TEXT, p_userid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('day', d.day, 'facts', fngenericwork_reportfacts(p_farmid, d.me, d.day, r.sentat IS NOT NULL OR fngenericsoftware_taskrule(p_farmid, 'tasks')),
        'carry', fngenericwork_reportcarry(p_farmid, d.me, d.day), 'note', r.note, 'sentAt', r.sentat, 'changedAt', r.changedat, 'asks', fngenericsoftware_taskrule(p_farmid, 'tasks'),
        'open', CASE WHEN fngenericsoftware_taskrule(p_farmid, 'tasks') THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object('itemId', i.genericsoftwareitemid, 'number', i.itemnumber, 'title', i.title, 'stage', i.stage, 'blocked', i.blockedreason IS NOT NULL) ORDER BY i.itemseq), '[]'::jsonb)
                       FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND fngenericsoftware_taskmember(i, d.me) AND i.stage <> 'Done' AND i.decision IS DISTINCT FROM 'No') ELSE '[]'::jsonb END,
        'codeChanged', r.codechanged, 'codeText', r.codetext, 'dbChanged', r.dbchanged, 'dbText', r.dbtext, 'settingsChanged', r.settingschanged, 'settingsText', r.settingstext,
        'handedIn', (SELECT COALESCE(jsonb_agg(fngenericsoftware_taskreportjson(x) || jsonb_build_object('number', i.itemnumber, 'title', i.title) ORDER BY x.genericsoftwaretaskreportid), '[]'::jsonb)
                       FROM genericsoftwaretaskreports x JOIN genericsoftwareitems i ON i.genericsoftwareitemid = x.genericsoftwareitemid
                      WHERE x.farmid = p_farmid AND x.genericstaffid = d.me AND x.sentat >= d.day::timestamp AT TIME ZONE fncompany_timezone(p_farmid) AND fngenericwork_dayof(p_farmid, d.me, x.sentat) = d.day
                        AND NOT EXISTS (SELECT 1 FROM genericsoftwaretaskreports n WHERE n.genericsoftwareitemid = x.genericsoftwareitemid AND n.genericstaffid = d.me AND n.genericsoftwaretaskreportid > x.genericsoftwaretaskreportid)))
      FROM (SELECT m.me, COALESCE(p_day, fngenericwork_reportday(p_farmid, m.me)) AS day FROM (SELECT fngenericwork_me(p_farmid, p_userid) AS me) m) d
      LEFT JOIN genericworkreports r ON r.farmid = p_farmid AND r.genericstaffid = d.me AND r.workday = d.day
     WHERE d.me IS NOT NULL;
$$;

-- {day, note, carry, finished: [itemId], codeChanged, codeText, dbChanged, dbText, settingsChanged, settingsText}
CREATE OR REPLACE FUNCTION spgenericwork_report_send(p_farmid TEXT, p_userid TEXT, p_data JSONB)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_me    INT := fngenericwork_me(p_farmid, p_userid);
    v_now   DATE := fngenericwork_reportday(p_farmid, v_me);
    v_day   DATE := COALESCE(NULLIF(p_data->>'day', '')::date, v_now);
    v_note  TEXT := NULLIF(btrim(p_data->>'note'), '');
    v_words JSONB := CASE WHEN jsonb_typeof(p_data->'carry') = 'array' THEN p_data->'carry' ELSE '[]'::jsonb END;
    v_carry JSONB;
    v_done  INT[] := ARRAY(SELECT DISTINCT e::int FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'finished') = 'array' THEN p_data->'finished' ELSE '[]'::jsonb END) e ORDER BY 1);
    v_by    TEXT := fngenericsoftware_staffname(p_farmid, v_me);
    v_id    INT;
    i       genericsoftwareitems;
    v_asks  BOOLEAN := fngenericsoftware_taskrule(p_farmid, 'tasks');
    v_code  BOOLEAN := CASE WHEN v_asks THEN (p_data->>'codeChanged')::boolean END;
    v_db    BOOLEAN := CASE WHEN v_asks THEN (p_data->>'dbChanged')::boolean END;
    v_set   BOOLEAN := CASE WHEN v_asks THEN (p_data->>'settingsChanged')::boolean END;
    t_code  TEXT := CASE WHEN v_code THEN fngenericsoftware_txt(p_data, 'codeText') END;
    t_db    TEXT := CASE WHEN v_db THEN fngenericsoftware_txt(p_data, 'dbText') END;
    t_set   TEXT := CASE WHEN v_set THEN fngenericsoftware_txt(p_data, 'settingsText') END;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericworksettings s WHERE s.farmid = p_farmid AND s.ison AND s.report <> 'Off') THEN RAISE EXCEPTION 'The final report is switched off for this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_me IS NULL THEN RAISE EXCEPTION 'Your login is not connected to a person on the Staff page yet, so your report cannot be sent.' USING ERRCODE = 'P0001'; END IF;
    IF v_day > v_now THEN RAISE EXCEPTION 'That day is still to come.' USING ERRCODE = 'P0001'; END IF;
    IF v_day < v_now - 6 THEN RAISE EXCEPTION 'That day is more than a week ago, so its report can no longer be changed.' USING ERRCODE = 'P0001'; END IF;
    IF v_asks THEN
        IF v_code IS NULL OR v_db IS NULL OR v_set IS NULL THEN RAISE EXCEPTION 'Answer all three questions with yes or no.' USING ERRCODE = 'P0001'; END IF;
        IF v_code AND t_code IS NULL THEN RAISE EXCEPTION 'Say what changed in the code.' USING ERRCODE = 'P0001'; END IF;
        IF v_db AND t_db IS NULL THEN RAISE EXCEPTION 'List the database changes.' USING ERRCODE = 'P0001'; END IF;
        IF v_set AND t_set IS NULL THEN RAISE EXCEPTION 'List the app settings changes.' USING ERRCODE = 'P0001'; END IF;
        IF NOT (v_code OR v_db OR v_set) AND v_note IS NULL THEN RAISE EXCEPTION 'Say in a few words what was done.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    IF GREATEST(length(v_note), length(t_code), length(t_db), length(t_set)) > 20000 OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_words) w WHERE length(w->>'note') > 500) THEN RAISE EXCEPTION 'That is too long. Keep it short.' USING ERRCODE = 'P0001'; END IF;
    IF v_note IS NULL AND NOT COALESCE(v_code OR v_db OR v_set, FALSE) AND NOT fngenericwork_active(p_farmid, v_me, v_day) THEN RAISE EXCEPTION 'There is nothing in this report yet. Write a few words first.' USING ERRCODE = 'P0001'; END IF;
    PERFORM 1 FROM genericstaff WHERE genericstaffid = v_me FOR UPDATE;
    -- Finished is finished: straight to Done, whatever column it is in.
    FOREACH v_id IN ARRAY v_done LOOP
        i := fngenericsoftware_tasklock(p_farmid, v_id, p_userid, TRUE);
        CONTINUE WHEN i.stage = 'Done';
        -- One finished task: the report of the day is its report. With more of them nobody can tell which line belongs to which.
        IF cardinality(v_done) = 1 AND fngenericsoftware_taskrule(p_farmid, 'report') AND (i.sentbacknote IS NOT NULL OR NOT EXISTS (SELECT 1 FROM genericsoftwaretaskreports x WHERE x.genericsoftwareitemid = v_id)) THEN
            INSERT INTO genericsoftwaretaskreports (farmid, genericsoftwareitemid, genericstaffid, codechanged, codetext, dbchanged, dbtext, settingschanged, settingstext, note)
            VALUES (p_farmid, v_id, v_me, v_code, t_code, v_db, t_db, v_set, t_set, v_note);
        END IF;
        UPDATE genericsoftwareitems SET blockedreason = NULL, blockedtag = NULL WHERE genericsoftwareitemid = v_id AND blockedreason IS NOT NULL;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', v_id, 'Finished with the final report', NULL, v_by);
        PERFORM fngenericsoftware_taskdomove(p_farmid, v_id, 'Done', v_by);
    END LOOP;
    SELECT COALESCE(jsonb_agg(c || jsonb_build_object('note', NULLIF(btrim((SELECT w->>'note' FROM jsonb_array_elements(v_words) w WHERE w->>'itemId' = c->>'itemId' LIMIT 1)), '')) ORDER BY n), '[]'::jsonb)
      INTO v_carry FROM jsonb_array_elements(fngenericwork_reportcarry(p_farmid, v_me, v_day)) WITH ORDINALITY t(c, n) WHERE (c->>'itemId')::int <> ALL (v_done);
    INSERT INTO genericworkreports (farmid, genericstaffid, workday, note, carry, codechanged, codetext, dbchanged, dbtext, settingschanged, settingstext)
    VALUES (p_farmid, v_me, v_day, v_note, v_carry, v_code, t_code, v_db, t_db, v_set, t_set)
    ON CONFLICT (farmid, genericstaffid, workday) DO UPDATE SET note = EXCLUDED.note, carry = EXCLUDED.carry, codechanged = EXCLUDED.codechanged, codetext = EXCLUDED.codetext,
        dbchanged = EXCLUDED.dbchanged, dbtext = EXCLUDED.dbtext, settingschanged = EXCLUDED.settingschanged, settingstext = EXCLUDED.settingstext, changedat = now();
END;
$$;

CREATE OR REPLACE FUNCTION spgenericwork_report_team(p_farmid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('mode', COALESCE(s.report, 'Off'), 'day', p_day,
        'reports', (SELECT COALESCE(jsonb_agg(jsonb_build_object('staffId', st.genericstaffid, 'name', btrim(concat_ws(' ', st.firstname, st.lastname)), 'note', r.note, 'carry', r.carry,
                        'codeChanged', r.codechanged, 'codeText', r.codetext, 'dbChanged', r.dbchanged, 'dbText', r.dbtext, 'settingsChanged', r.settingschanged, 'settingsText', r.settingstext,
                        'sentAt', r.sentat, 'changedAt', r.changedat, 'facts', fngenericwork_reportfacts(p_farmid, st.genericstaffid, p_day, TRUE)) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname)), st.genericstaffid), '[]'::jsonb)
                      FROM genericworkreports r JOIN genericstaff st ON st.genericstaffid = r.genericstaffid WHERE r.farmid = p_farmid AND r.workday = p_day),
        'waiting', CASE WHEN s.report = 'Required' AND p_day >= s.reportsince THEN (SELECT COALESCE(jsonb_agg(btrim(concat_ws(' ', st.firstname, st.lastname)) ORDER BY lower(concat_ws(' ', st.firstname, st.lastname))), '[]'::jsonb)
                      FROM genericstaff st WHERE st.farmid = p_farmid AND COALESCE(st.isdeleted, FALSE) = FALSE AND COALESCE(st.isactive, TRUE)
                       AND NOT EXISTS (SELECT 1 FROM genericworkreports r WHERE r.farmid = p_farmid AND r.genericstaffid = st.genericstaffid AND r.workday = p_day)
                       AND fngenericwork_active(p_farmid, st.genericstaffid, p_day)) ELSE '[]'::jsonb END)
      FROM (SELECT 1) one LEFT JOIN genericworksettings s ON s.farmid = p_farmid;
$$;

-- 761: the people of a lead are also who works on a task of their software now, or did in the last 30 days.
CREATE OR REPLACE FUNCTION spgenericwork_report_lead(p_farmid TEXT, p_userid TEXT, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH led AS (SELECT p.genericsoftwareproductid AS id FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.ownerstaffid = fngenericwork_me(p_farmid, p_userid)),
    team AS (SELECT DISTINCT t.genericstaffid AS id FROM genericsoftwareteam t WHERE t.genericsoftwareproductid IN (SELECT id FROM led)
             UNION SELECT (p->>'staffId')::int FROM genericsoftwareitems i, jsonb_array_elements(fngenericsoftware_itemjson(i)->'people') p
                    WHERE i.farmid = p_farmid AND i.genericsoftwareproductid IN (SELECT id FROM led) AND (i.stage <> 'Done' OR i.doneat > now() - interval '30 days')),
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

-- What this login may read of one day: admins everybody, a team lead their people (only the tasks of their software, no working
-- hours), everybody their own report. team = more than only one's own.
CREATE OR REPLACE FUNCTION spgenericwork_report_seen(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_day DATE)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    WITH all_of AS (SELECT spgenericwork_report_team(p_farmid, p_day) AS j),
    lead AS (SELECT CASE WHEN COALESCE(p_admin, FALSE) THEN NULL ELSE spgenericwork_report_lead(p_farmid, p_userid, p_day) END AS j),
    me AS (SELECT COALESCE(fngenericwork_me(p_farmid, p_userid), -1) AS id)
    SELECT CASE WHEN COALESCE(p_admin, FALSE) THEN a.j || '{"team": true}'::jsonb
        ELSE jsonb_build_object('mode', a.j->'mode', 'day', a.j->'day', 'team', l.j IS NOT NULL, 'partly', l.j IS NOT NULL, 'waiting', COALESCE(l.j->'waiting', '[]'::jsonb),
            'reports', (SELECT COALESCE(jsonb_agg(r ORDER BY lower(r->>'name')), '[]'::jsonb) FROM (
                SELECT x AS r FROM jsonb_array_elements(a.j->'reports') x WHERE (x->>'staffId')::int = me.id
                UNION ALL SELECT x FROM jsonb_array_elements(COALESCE(l.j->'reports', '[]'::jsonb)) x WHERE (x->>'staffId')::int <> me.id) q)) END
      FROM all_of a, lead l, me;
$$;
