-- 758_Winchester: Generic Employee Management, phase 2: tasks of a software company.
--
-- Builds on the task board of 737. Run it after any re-run of 737, 742, 756 or 757: it replaces our own
--   fngenericsoftware_itemjson, spgenericsoftware_item_list, spgenericsoftware_item_move (737)
--   spgenericwork_settings_get, spgenericwork_settings_save (757)
-- Everything else is new and named *_task_* / *_task*. Nothing of anybody else is changed.
--
-- Rules (all only while Employee Management AND its Tasks switch are on; otherwise the board works as before)
--   * A manager = the owner or an admin of the company, or the lead of the software the task is about.
--   * Approval on: only a manager brings a task to Done or out of Done. A lead cannot approve a task that is
--     their own; the owner or an admin can, so somebody who works alone is not stuck.
--   * Only a manager gives a task to somebody else, changes how urgent it is, or deletes it.
--     Anybody who may change tasks can pick up one that nobody has.
--   * A task somebody starts by themselves is a normal task with origin Self. It is In progress at once and
--     waits for a yes (approvalstatus Pending) while approval is on.
--   * Rejected = stage Done WITHOUT a done date, and out of its sprint and version. So no list, count or report
--     sees it as open work or as finished work, and the task with its hours, links and pictures stays.

ALTER TABLE genericworksettings
    ADD COLUMN IF NOT EXISTS taskson   BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS selftasks BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS approval  BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS codelinks BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN IF NOT EXISTS proof     BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE genericsoftwareitems
    ADD COLUMN IF NOT EXISTS origin         TEXT  NOT NULL DEFAULT 'Assigned',
    ADD COLUMN IF NOT EXISTS approvalstatus TEXT  NOT NULL DEFAULT 'Approved',
    ADD COLUMN IF NOT EXISTS sentbacknote   TEXT,
    ADD COLUMN IF NOT EXISTS blockedtag     TEXT,
    ADD COLUMN IF NOT EXISTS codelinks      JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{url, by, at}]
    ADD COLUMN IF NOT EXISTS proof          JSONB NOT NULL DEFAULT '[]'::jsonb;   -- [{path, by, at}]
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericsoftwareitems_origin') THEN
        ALTER TABLE genericsoftwareitems ADD CONSTRAINT ck_genericsoftwareitems_origin CHECK (origin IN ('Assigned', 'Self'));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericsoftwareitems_approval') THEN
        ALTER TABLE genericsoftwareitems ADD CONSTRAINT ck_genericsoftwareitems_approval
            CHECK (approvalstatus IN ('Approved', 'Pending') OR (approvalstatus = 'Rejected' AND stage = 'Done' AND doneat IS NULL));
    END IF;
END;
$$;
CREATE INDEX IF NOT EXISTS ix_genericsoftwareitems_staff ON genericsoftwareitems (farmid, assignedstaffid);

-- ---- Settings (757, with the task switches) -----------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericwork_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('saved', s.farmid IS NOT NULL, 'isOn', COALESCE(s.ison, FALSE), 'preset', s.preset,
        'attendanceOn', COALESCE(s.attendanceon, TRUE), 'hoursMode', COALESCE(s.hoursmode, 'Flexible'),
        'workDays', to_jsonb(COALESCE(s.workdays, ARRAY[1,2,3,4,5])),
        'workStart', to_char(COALESCE(s.workstart, '08:00'::time), 'HH24:MI'), 'workEnd', to_char(COALESCE(s.workend, '17:00'::time), 'HH24:MI'),
        'lateAfter', COALESCE(s.lateafter, 10),
        'tasksOn', COALESCE(s.taskson, FALSE), 'selfTasks', COALESCE(s.selftasks, TRUE), 'approval', COALESCE(s.approval, TRUE),
        'codeLinks', COALESCE(s.codelinks, TRUE), 'proof', COALESCE(s.proof, TRUE))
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
    -- A page that does not know the task switches yet leaves them as they are.
    UPDATE genericworksettings SET taskson = COALESCE((p_data->>'tasksOn')::boolean, taskson), selftasks = COALESCE((p_data->>'selfTasks')::boolean, selftasks),
        approval = COALESCE((p_data->>'approval')::boolean, approval), codelinks = COALESCE((p_data->>'codeLinks')::boolean, codelinks), proof = COALESCE((p_data->>'proof')::boolean, proof)
     WHERE farmid = p_farmid;
END;
$$;

-- Is a task rule in force? tasks, self, approval, links, proof
CREATE OR REPLACE FUNCTION fngenericsoftware_taskrule(p_farmid TEXT, p_rule TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.ison AND s.taskson AND CASE p_rule WHEN 'tasks' THEN TRUE WHEN 'self' THEN s.selftasks WHEN 'approval' THEN s.approval WHEN 'links' THEN s.codelinks WHEN 'proof' THEN s.proof ELSE FALSE END
                       FROM genericworksettings s WHERE s.farmid = p_farmid), FALSE);
$$;

-- p_admin comes from the server (owner or admin), never from the page.
CREATE OR REPLACE FUNCTION fngenericsoftware_taskmanager(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN, p_productid INT)
RETURNS BOOLEAN LANGUAGE sql STABLE AS $$
    SELECT COALESCE(p_admin, FALSE) OR EXISTS (SELECT 1 FROM genericsoftwareproducts p
        WHERE p.farmid = p_farmid AND p.genericsoftwareproductid = p_productid AND p.ownerstaffid = fngenericwork_me(p_farmid, p_userid));
$$;

-- NULL = may decide about this task; otherwise why not.
CREATE OR REPLACE FUNCTION fngenericsoftware_taskwhynot(i genericsoftwareitems, p_userid TEXT, p_admin BOOLEAN)
RETURNS TEXT LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN COALESCE(p_admin, FALSE) THEN NULL
        WHEN NOT fngenericsoftware_taskmanager(i.farmid, p_userid, FALSE, i.genericsoftwareproductid) THEN 'Only a manager can do that: the owner, an admin, or the lead of this software.'
        WHEN i.assignedstaffid = fngenericwork_me(i.farmid, p_userid) THEN 'This is your own task, so somebody else has to approve it.' END;
$$;

-- Locks a task. p_own: asked from My day, where a person only reaches their own tasks.
CREATE OR REPLACE FUNCTION fngenericsoftware_tasklock(p_farmid TEXT, p_id INT, p_userid TEXT, p_own BOOLEAN)
RETURNS genericsoftwareitems LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems;
BEGIN
    SELECT * INTO i FROM genericsoftwareitems WHERE genericsoftwareitemid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That task was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF p_own THEN
        IF NOT fngenericsoftware_taskrule(p_farmid, 'tasks') THEN RAISE EXCEPTION 'Tasks are switched off for My day.' USING ERRCODE = 'P0001'; END IF;
        IF i.assignedstaffid IS NULL OR i.assignedstaffid IS DISTINCT FROM fngenericwork_me(p_farmid, p_userid) THEN RAISE EXCEPTION 'That is not one of your tasks.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN i;
END;
$$;

-- ---- What a task looks like (737, with the new facts) ---------------------------------------------------------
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
        'links', i.codelinks, 'proof', i.proof, 'codeUrl', (SELECT p.codeurl FROM genericsoftwareproducts p WHERE p.genericsoftwareproductid = i.genericsoftwareproductid));
$$;

-- Rejected tasks come along for the same number of days, so a manager can find them again.
CREATE OR REPLACE FUNCTION spgenericsoftware_item_list(p_farmid TEXT, p_days INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
    WHERE i.farmid = p_farmid AND (i.stage <> 'Done'
        OR COALESCE(i.doneat, CASE WHEN i.approvalstatus = 'Rejected' THEN i.updatedat END) > now() - make_interval(days => LEAST(GREATEST(COALESCE(p_days, 30), 1), 730)));
$$;

-- ---- Moving -------------------------------------------------------------------------------------------------
-- The move itself, as in 737. Called only by the functions below, after they have checked who is asking.
CREATE OR REPLACE FUNCTION fngenericsoftware_taskdomove(p_farmid TEXT, p_id INT, p_stage TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id); v_version TEXT;
BEGIN
    IF i.approvalstatus = 'Rejected' THEN RAISE EXCEPTION '% was rejected. A manager can take it back first.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF i.stage = p_stage THEN RETURN; END IF;
    IF COALESCE(p_stage, '') NOT IN ('Backlog', 'ToDo', 'InProgress', 'Review', 'Testing', 'Done') THEN RAISE EXCEPTION 'Unknown column.' USING ERRCODE = 'P0001'; END IF;
    IF fngenericsoftware_isreleased(i.genericsoftwarereleaseid) THEN RAISE EXCEPTION '% is already released. If it came back, make a new item.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF i.decision = 'No' THEN RAISE EXCEPTION 'The decision on % is no. Change the decision first.', i.itemnumber USING ERRCODE = 'P0001'; END IF;
    IF p_stage = 'Done' AND i.blockedreason IS NOT NULL THEN RAISE EXCEPTION '% is blocked: %. Take the block off first.', i.itemnumber, i.blockedreason USING ERRCODE = 'P0001'; END IF;
    IF i.stage = 'Done' AND EXISTS (SELECT 1 FROM genericsoftwarechanges c WHERE c.genericsoftwarechangeid = i.genericsoftwarechangeid AND c.stage IN ('Delivered', 'Billed')) THEN
        RAISE EXCEPTION 'The change request for % is already delivered.', i.itemnumber USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericsoftwareitems SET stage = p_stage, doneat = CASE WHEN p_stage = 'Done' THEN now() END, updatedat = now(),
        sentbacknote = CASE WHEN p_stage IN ('Review', 'Testing', 'Done') THEN NULL ELSE sentbacknote END,
        approvalstatus = CASE WHEN p_stage = 'Done' THEN 'Approved' ELSE approvalstatus END
     WHERE genericsoftwareitemid = p_id;
    PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Moved', fngenericsoftware_itemstagelabel(i.stage) || ' to ' || fngenericsoftware_itemstagelabel(p_stage), p_by);
    -- Work on an approved change request has begun.
    IF p_stage NOT IN ('Backlog', 'ToDo') THEN
        UPDATE genericsoftwarechanges SET stage = 'InProgress', updatedat = now() WHERE genericsoftwarechangeid = i.genericsoftwarechangeid AND farmid = p_farmid AND stage = 'Approved';
        IF FOUND THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Change', i.genericsoftwarechangeid, 'Work started', i.itemnumber, p_by); END IF;
    END IF;
    IF p_stage = 'Done' THEN
        SELECT r.version INTO v_version FROM genericsoftwarereleases r WHERE r.genericsoftwarereleaseid = i.genericsoftwarereleaseid;
        PERFORM fngenericsoftware_telltickets(p_farmid, p_id, i.itemnumber || ' "' || i.title || '" is done.' || COALESCE(' It goes out with version ' || v_version || '.', ' It is not in a release yet.'), p_by);
    ELSIF i.stage = 'Done' THEN
        PERFORM fngenericsoftware_telltickets(p_farmid, p_id, i.itemnumber || ' "' || i.title || '" is being worked on again.', p_by);
    END IF;
END;
$$;

-- The old door (737) does not say who is asking, so with approval on it never leads to Done.
CREATE OR REPLACE FUNCTION spgenericsoftware_item_move(p_farmid TEXT, p_id INT, p_stage TEXT, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_lockitem(p_farmid, p_id);
BEGIN
    IF i.stage IS DISTINCT FROM p_stage AND 'Done' IN (i.stage, COALESCE(p_stage, '')) AND fngenericsoftware_taskrule(p_farmid, 'approval') THEN
        RAISE EXCEPTION 'A manager has to approve this task.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, p_stage, p_by);
END;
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
    PERFORM fngenericsoftware_taskdomove(p_farmid, p_id, p_stage, p_by);
END;
$$;

-- approve {note}: Done.  accept {note}: yes to the idea, the work goes on (also brings a rejected one back).
-- back {note, files}: In progress again.  reject {note, files}: only something a person started by themselves.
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
        IF i.stage NOT IN ('Review', 'Testing') THEN RAISE EXCEPTION 'Only a task in Review or Testing can be sent back.' USING ERRCODE = 'P0001'; END IF;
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

-- ---- Blocked: a tag and a few words ---------------------------------------------------------------------------
-- lib/generic/tasks.ts keeps the same list; a test compares the two.
CREATE OR REPLACE FUNCTION fngenericsoftware_blocklabel(p TEXT)
RETURNS TEXT LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p
        WHEN 'Customer'  THEN 'Waiting for the customer'
        WHEN 'Access'    THEN 'Waiting for access'
        WHEN 'Decision'  THEN 'Waiting for a decision'
        WHEN 'Colleague' THEN 'Waiting for a colleague'
        WHEN 'Technical' THEN 'Technical problem'
        WHEN 'Other'     THEN 'Other' END;
$$;

-- No tag and no words = take the block off.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_block(p_farmid TEXT, p_id INT, p_tag TEXT, p_note TEXT, p_by TEXT, p_userid TEXT, p_own BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, p_own); v_tag TEXT := NULLIF(btrim(p_tag), ''); v_note TEXT := NULLIF(btrim(p_note), '');
BEGIN
    IF v_tag IS NOT NULL AND fngenericsoftware_blocklabel(v_tag) IS NULL THEN RAISE EXCEPTION 'Choose what it is waiting for.' USING ERRCODE = 'P0001'; END IF;
    IF v_tag = 'Other' AND v_note IS NULL THEN RAISE EXCEPTION 'Say what it is waiting for.' USING ERRCODE = 'P0001'; END IF;
    PERFORM spgenericsoftware_item_block(p_farmid, p_id, CASE WHEN v_tag IS NULL OR v_tag = 'Other' THEN v_note ELSE concat_ws(': ', fngenericsoftware_blocklabel(v_tag), v_note) END, p_by);
    UPDATE genericsoftwareitems SET blockedtag = v_tag WHERE genericsoftwareitemid = p_id;
END;
$$;

-- ---- Code links and pictures of the work ------------------------------------------------------------------------
-- kind link: {add: ["github.com/..."]} or {remove: url}. kind proof: {add: ["/receipt-uploads/..."]} or {remove: path}.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_attach(p_farmid TEXT, p_id INT, p_kind TEXT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN, p_own BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    i      genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, p_own);
    v_link BOOLEAN := p_kind = 'link';
    v_key  TEXT := CASE WHEN p_kind = 'link' THEN 'url' ELSE 'path' END;
    v_list JSONB := CASE WHEN p_kind = 'link' THEN i.codelinks ELSE i.proof END;
    v_gone TEXT := NULLIF(p_data->>'remove', '');
    v_n    INT := 0;
    x      TEXT;
BEGIN
    IF COALESCE(p_kind, '') NOT IN ('link', 'proof') THEN RAISE EXCEPTION 'Unknown kind.' USING ERRCODE = 'P0001'; END IF;
    IF i.stage = 'Done' AND fngenericsoftware_taskrule(p_farmid, 'approval') AND fngenericsoftware_taskwhynot(i, p_userid, p_admin) IS NOT NULL THEN
        RAISE EXCEPTION '% is closed, so its links and pictures stay as they are.', i.itemnumber USING ERRCODE = 'P0001';
    END IF;
    IF v_gone IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list) e WHERE e->>v_key = v_gone) THEN RETURN; END IF;
        SELECT COALESCE(jsonb_agg(e ORDER BY n), '[]'::jsonb) INTO v_list FROM jsonb_array_elements(v_list) WITH ORDINALITY t(e, n) WHERE e->>v_key <> v_gone;
        PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, CASE WHEN v_link THEN 'Link taken off' ELSE 'Picture taken off' END, CASE WHEN v_link THEN v_gone END, p_by);
    ELSE
        IF NOT fngenericsoftware_taskrule(p_farmid, CASE WHEN v_link THEN 'links' ELSE 'proof' END) THEN
            RAISE EXCEPTION '%', CASE WHEN v_link THEN 'Code links are switched off for this company.' ELSE 'Pictures of the work are switched off for this company.' END USING ERRCODE = 'P0001';
        END IF;
        IF NOT v_link THEN PERFORM fngenericsoftware_files(p_farmid, p_data->'add'); END IF;
        FOR x IN SELECT jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_data->'add') = 'array' THEN p_data->'add' ELSE '[]'::jsonb END) LOOP
            IF v_link THEN
                x := left(fngenericsoftware_url(x), 500);
                IF x IS NULL OR x !~* '^https?://[^/\s]+\.[^/\s]+(/\S*)?$' THEN RAISE EXCEPTION 'That is not a web address. Copy the link from your browser.' USING ERRCODE = 'P0001'; END IF;
            END IF;
            IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_list) e WHERE e->>v_key = x) THEN
                v_list := v_list || jsonb_build_object(v_key, x, 'by', p_by, 'at', now()); v_n := v_n + 1;
                IF v_link THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Link added', x, p_by); END IF;
            END IF;
        END LOOP;
        IF v_n = 0 THEN RETURN; END IF;
        IF jsonb_array_length(v_list) > 20 THEN RAISE EXCEPTION 'At most 20 on one task.' USING ERRCODE = 'P0001'; END IF;
        IF NOT v_link THEN PERFORM fngenericsoftware_worklog(p_farmid, 'Item', p_id, 'Picture of the work added', CASE WHEN v_n > 1 THEN v_n || ' pictures' END, p_by); END IF;
    END IF;
    IF v_link THEN UPDATE genericsoftwareitems SET codelinks = v_list, updatedat = now() WHERE genericsoftwareitemid = p_id;
    ELSE UPDATE genericsoftwareitems SET proof = v_list, updatedat = now() WHERE genericsoftwareitemid = p_id; END IF;
END;
$$;

-- ---- The board's own form and delete button, with who is asking ---------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericsoftware_task_save(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
    o       genericsoftwareitems;
    v_me    INT := fngenericwork_me(p_farmid, p_userid);
    v_staff INT := (p_data->>'staffId')::int;
    v_id    INT;
BEGIN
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

CREATE OR REPLACE FUNCTION spgenericsoftware_task_delete(p_farmid TEXT, p_id INT, p_userid TEXT, p_admin BOOLEAN)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE i genericsoftwareitems := fngenericsoftware_tasklock(p_farmid, p_id, p_userid, FALSE);
BEGIN
    IF fngenericsoftware_taskrule(p_farmid, 'tasks') AND NOT fngenericsoftware_taskmanager(p_farmid, p_userid, p_admin, i.genericsoftwareproductid) THEN
        RAISE EXCEPTION 'Only a manager can delete a task.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM spgenericsoftware_item_delete(p_farmid, p_id);
END;
$$;

-- ---- My day --------------------------------------------------------------------------------------------------
-- What this person may do. leadOf = the software they lead.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_rights(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('tasks', fngenericsoftware_taskrule(p_farmid, 'tasks'), 'self', fngenericsoftware_taskrule(p_farmid, 'self'), 'approval', fngenericsoftware_taskrule(p_farmid, 'approval'),
        'links', fngenericsoftware_taskrule(p_farmid, 'links'), 'proof', fngenericsoftware_taskrule(p_farmid, 'proof'), 'isAdmin', COALESCE(p_admin, FALSE), 'staffId', me.id,
        'leadOf', (SELECT COALESCE(jsonb_agg(p.genericsoftwareproductid), '[]'::jsonb) FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND p.ownerstaffid = me.id))
      FROM (SELECT fngenericwork_me(p_farmid, p_userid) AS id) me;
$$;

-- Everything open that is mine, what was done in the last 7 days and what was rejected in the last 14.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_mine(p_farmid TEXT, p_userid TEXT, p_admin BOOLEAN)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('rights', spgenericsoftware_task_rights(p_farmid, p_userid, p_admin),
        'products', CASE WHEN r.is_on THEN (SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', p.genericsoftwareproductid, 'name', p.productname) ORDER BY lower(p.productname)), '[]'::jsonb)
                                              FROM genericsoftwareproducts p WHERE p.farmid = p_farmid AND NOT COALESCE(p.isarchived, FALSE)) ELSE '[]'::jsonb END,
        'tasks', CASE WHEN r.is_on THEN (SELECT COALESCE(jsonb_agg(fngenericsoftware_itemjson(i) ORDER BY i.itemseq DESC), '[]'::jsonb) FROM genericsoftwareitems i
            WHERE i.farmid = p_farmid AND i.assignedstaffid = r.me AND (i.stage <> 'Done' OR i.doneat > now() - interval '7 days' OR (i.approvalstatus = 'Rejected' AND i.updatedat > now() - interval '14 days'))) ELSE '[]'::jsonb END)
      FROM (SELECT fngenericsoftware_taskrule(p_farmid, 'tasks') AS is_on, fngenericwork_me(p_farmid, p_userid) AS me) r;
$$;

-- One of my tasks. Customers and tickets stay out: they need their own permission.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_mineone(p_farmid TEXT, p_userid TEXT, p_id INT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT spgenericsoftware_item_get(p_farmid, p_id) - 'askedBy' - 'ticketList' - 'linked'
      FROM genericsoftwareitems i WHERE i.farmid = p_farmid AND i.genericsoftwareitemid = p_id AND i.assignedstaffid = fngenericwork_me(p_farmid, p_userid) AND fngenericsoftware_taskrule(p_farmid, 'tasks');
$$;

-- {what, why, result, productId}: starts at once.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_start(p_farmid TEXT, p_userid TEXT, p_data JSONB, p_by TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_me INT := fngenericwork_me(p_farmid, p_userid); v_id INT; v_why TEXT := fngenericsoftware_txt(p_data, 'why'); v_result TEXT := fngenericsoftware_txt(p_data, 'result');
BEGIN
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

-- A tick or a comment on one of my own tasks.
CREATE OR REPLACE FUNCTION spgenericsoftware_task_minetick(p_farmid TEXT, p_id INT, p_line INT, p_done BOOLEAN, p_userid TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_tasklock(p_farmid, p_id, p_userid, TRUE);
    PERFORM spgenericsoftware_item_tick(p_farmid, p_id, p_line, p_done);
END;
$$;
CREATE OR REPLACE FUNCTION spgenericsoftware_task_minecomment(p_farmid TEXT, p_id INT, p_data JSONB, p_by TEXT, p_userid TEXT)
RETURNS INT LANGUAGE plpgsql AS $$
BEGIN
    PERFORM fngenericsoftware_tasklock(p_farmid, p_id, p_userid, TRUE);
    RETURN spgenericsoftware_item_comment(p_farmid, p_id, p_data, p_by);
END;
$$;
