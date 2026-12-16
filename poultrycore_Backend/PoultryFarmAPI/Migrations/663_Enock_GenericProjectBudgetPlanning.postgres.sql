-- 663: Project budgets, phase 1 -- line items, spread over milestones or
--      months, and an approval step with a change reason.
--
-- 486 stored one planned amount per category per version, and every save was
-- final. This adds, without changing what 486 stored:
--
-- 1. genericprojectbudgetversions -- a header per version: status
--    (Draft / Submitted / Approved / Returned), how it is spread
--    (None / Milestone / Month), the reason for the change, and who prepared,
--    submitted, approved or returned it.
--    A version with NO header is one saved before 663 and counts as Approved,
--    so existing budgets keep working with no backfill.
-- 2. genericprojectbudgetitems -- line items under a category (description,
--    quantity, unit, unit price). A category with items totals its items; a
--    category without items keeps the single amount typed for it.
-- 3. genericprojectbudgetspread -- the category total split across the
--    project's milestones, or across calendar months. A spread may be partial
--    (the rest shows as "not spread yet") but never more than the total.
--
-- Rules (customer decisions, 2026-12-15):
--   * One open version at a time. Saving edits the open Draft / Returned
--     version in place; a Submitted version is locked until it is approved,
--     returned or withdrawn.
--   * A change to a project that already has an approved budget needs a reason.
--   * The approver is another user whose project-budget permissions are the
--     same as or above those of the person who prepared and submitted it. The
--     company owner may approve their own budget: nobody ranks above them, and
--     a one-person company must still be able to approve.
--   * Over budget stays a warning only (486); nothing here blocks spending.
--   * Budget vs actual compares with the latest APPROVED version. Until one is
--     approved it compares with the open version and says so.
--   * genericprojects.approvedbudget now moves on approval, not on save.
--
-- spgenericproject_savebudget (486) is left as it was so an API deployed before
-- this migration keeps working; versions it writes have no header and so
-- count as approved, exactly as before.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericprojectbudgetversions (
    genericprojectbudgetversionid serial PRIMARY KEY,
    farmid            text      NOT NULL,
    genericprojectid  integer   NOT NULL REFERENCES genericprojects (genericprojectid),
    version           integer   NOT NULL,
    status            text      NOT NULL DEFAULT 'Draft'
                                CHECK (status IN ('Draft', 'Submitted', 'Approved', 'Returned')),
    spreadby          text      NOT NULL DEFAULT 'None' CHECK (spreadby IN ('None', 'Milestone', 'Month')),
    changereason      text      NULL,
    createdby         text      NULL,
    createdbyuserid   text      NULL,
    createdat         timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedby         text      NULL,
    updatedat         timestamp NULL,
    submittedby       text      NULL,
    submittedbyuserid text      NULL,
    submittedat       timestamp NULL,
    approvedby        text      NULL,
    approvedbyuserid  text      NULL,
    approvedat        timestamp NULL,
    returnedby        text      NULL,
    returnedat        timestamp NULL,
    returnnote        text      NULL,
    UNIQUE (genericprojectid, version)
);
-- At most one open (not yet approved) version per project.
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericprojectbudgetversions_open
    ON genericprojectbudgetversions (genericprojectid) WHERE status <> 'Approved';

CREATE TABLE IF NOT EXISTS genericprojectbudgetitems (
    genericprojectbudgetitemid serial PRIMARY KEY,
    farmid            text          NOT NULL,
    genericprojectid  integer       NOT NULL REFERENCES genericprojects (genericprojectid),
    version           integer       NOT NULL,
    category          text          NOT NULL,
    description       text          NOT NULL,
    quantity          numeric(18,4) NULL CHECK (quantity IS NULL OR quantity >= 0),
    unit              text          NULL,
    unitprice         numeric(18,4) NULL CHECK (unitprice IS NULL OR unitprice >= 0),
    amount            numeric(18,2) NOT NULL CHECK (amount >= 0),
    sortorder         integer       NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS ix_genericprojectbudgetitems_version
    ON genericprojectbudgetitems (genericprojectid, version);

CREATE TABLE IF NOT EXISTS genericprojectbudgetspread (
    genericprojectbudgetspreadid serial PRIMARY KEY,
    farmid            text          NOT NULL,
    genericprojectid  integer       NOT NULL REFERENCES genericprojects (genericprojectid),
    version           integer       NOT NULL,
    category          text          NOT NULL,
    milestoneid       integer       NULL REFERENCES genericprojectmilestones (genericprojectmilestoneid),
    periodmonth       date          NULL,
    amount            numeric(18,2) NOT NULL CHECK (amount >= 0),
    CHECK ((milestoneid IS NULL) <> (periodmonth IS NULL)),
    CHECK (periodmonth IS NULL OR extract(day FROM periodmonth) = 1)
);
CREATE INDEX IF NOT EXISTS ix_genericprojectbudgetspread_version
    ON genericprojectbudgetspread (genericprojectid, version);

-- ---------------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------------

-- Status of a version: a version with no header predates 663 and is Approved.
CREATE OR REPLACE FUNCTION public.fngenericproject_budgetstatus(p_projectid integer, p_version integer)
RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT COALESCE((SELECT status FROM genericprojectbudgetversions
                     WHERE genericprojectid = p_projectid AND version = p_version), 'Approved');
$f$;

-- The version budget vs actual compares with: the latest approved one.
CREATE OR REPLACE FUNCTION public.fngenericproject_budgetapprovedversion(p_projectid integer)
RETURNS integer LANGUAGE sql STABLE AS $f$
    SELECT max(l.version) FROM (SELECT DISTINCT version FROM genericprojectbudgetlines WHERE genericprojectid = p_projectid) l
    WHERE fngenericproject_budgetstatus(p_projectid, l.version) = 'Approved';
$f$;

-- The open (Draft / Submitted / Returned) version, if any.
CREATE OR REPLACE FUNCTION public.fngenericproject_budgetopenversion(p_projectid integer)
RETURNS integer LANGUAGE sql STABLE AS $f$
    SELECT version FROM genericprojectbudgetversions WHERE genericprojectid = p_projectid AND status <> 'Approved';
$f$;

-- Why p_userid may NOT approve this version (NULL = may approve).
CREATE OR REPLACE FUNCTION public.fngenericproject_budgetapproveblock(
    p_farmid text, p_projectid integer, p_version integer, p_userid text)
RETURNS text LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v genericprojectbudgetversions;
    v_owner boolean;
    v_mine text[];
    v_theirs text[];
BEGIN
    SELECT * INTO v FROM genericprojectbudgetversions WHERE genericprojectid = p_projectid AND version = p_version;
    IF NOT FOUND OR v.status <> 'Submitted' THEN
        RETURN 'Only a budget waiting for approval can be approved.';
    END IF;
    IF p_userid IS NULL OR btrim(p_userid) = '' THEN
        RETURN 'Sign in again to approve.';
    END IF;
    v_owner := fniam_membership(p_userid, p_farmid) = 'owner';
    IF v_owner THEN
        RETURN NULL;
    END IF;
    IF p_userid IN (COALESCE(v.createdbyuserid, ''), COALESCE(v.submittedbyuserid, '')) THEN
        RETURN 'You prepared this budget, so someone else must approve it.';
    END IF;

    SELECT COALESCE(array_agg(DISTINCT e.permissionkey), '{}') INTO v_mine
      FROM spiam_geteffectivepermissions(p_userid, p_farmid) e WHERE e.permissionkey LIKE 'generic.project-budgets.%';
    IF NOT ('generic.project-budgets.edit' = ANY (v_mine)) THEN
        RETURN 'You need permission to change project budgets to approve one.';
    END IF;

    SELECT COALESCE(array_agg(DISTINCT e.permissionkey), '{}') INTO v_theirs
      FROM (SELECT DISTINCT u FROM unnest(ARRAY[v.createdbyuserid, v.submittedbyuserid]) u WHERE u IS NOT NULL) w
      CROSS JOIN LATERAL spiam_geteffectivepermissions(w.u, p_farmid) e
     WHERE e.permissionkey LIKE 'generic.project-budgets.%';
    IF NOT (v_theirs <@ v_mine) THEN
        RETURN 'Only someone with the same or more budget permissions than the person who prepared it can approve it.';
    END IF;
    RETURN NULL;
END
$f$;

-- ---------------------------------------------------------------------------
-- 3. Save the open version
-- ---------------------------------------------------------------------------
-- p_budget: {spreadBy: None|Milestone|Month, reason?,
--            lines: [{category, plannedAmount?, notes?,
--                     items?: [{description, quantity?, unit?, unitPrice?, amount?}],
--                     spread?: [{milestoneId? | month: 'YYYY-MM', amount}]}]}
CREATE OR REPLACE FUNCTION public.spgenericproject_savebudgetdraft(
    p_farmid text, p_projectid integer, p_budget jsonb, p_userid text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_prj     genericprojects;
    v_open    genericprojectbudgetversions;
    v_version integer;
    v_spread  text := COALESCE(NULLIF(p_budget->>'spreadBy', ''), 'None');
    v_reason  text := NULLIF(btrim(COALESCE(p_budget->>'reason', '')), '');
    v_lines   jsonb := COALESCE(p_budget->'lines', '[]'::jsonb);
    l         jsonb;
    it        jsonb;
    sp        jsonb;
    v_cat     text;
    v_total   numeric;
    v_amt     numeric;
    v_qty     numeric;
    v_price   numeric;
    v_ms      integer;
    v_month   date;
    v_n       integer;
    v_label   text;
BEGIN
    PERFORM fngenericproject_assertenabled(p_farmid);
    v_prj := fngenericproject_require(p_farmid, p_projectid);
    IF v_prj.status = 'Archived' THEN
        RAISE EXCEPTION 'This project is archived. Restore it before changing its budget.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(v_lines) <> 'array' THEN
        RAISE EXCEPTION 'Budget lines must be a list.' USING ERRCODE = 'P0001';
    END IF;
    IF v_spread NOT IN ('None', 'Milestone', 'Month') THEN
        RAISE EXCEPTION 'Spread the budget by milestone, by month, or not at all.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_lines) x
               WHERE x->>'category' IS NULL
                  OR x->>'category' NOT IN ('Revenue', 'Materials', 'Labor', 'Transport', 'OtherDirect', 'Overhead', 'Contingency')) THEN
        RAISE EXCEPTION 'Budget categories are Revenue, Materials, Labour, Transport, Other direct, Overhead and Contingency.'
            USING ERRCODE = 'P0001';
    END IF;
    IF (SELECT count(*) <> count(DISTINCT x->>'category') FROM jsonb_array_elements(v_lines) x) THEN
        RAISE EXCEPTION 'Each budget category can appear only once.' USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericproject_budget:' || p_projectid));

    IF fngenericproject_budgetapprovedversion(p_projectid) IS NOT NULL AND v_reason IS NULL THEN
        RAISE EXCEPTION 'Say why the budget is changing. The approved budget is kept for the record.' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_open FROM genericprojectbudgetversions WHERE genericprojectid = p_projectid AND status <> 'Approved';
    IF FOUND THEN
        IF v_open.status = 'Submitted' THEN
            RAISE EXCEPTION 'This budget is waiting for approval. Withdraw it first if it needs changes.' USING ERRCODE = 'P0001';
        END IF;
        v_version := v_open.version;
        DELETE FROM genericprojectbudgetspread WHERE genericprojectid = p_projectid AND version = v_version;
        DELETE FROM genericprojectbudgetitems  WHERE genericprojectid = p_projectid AND version = v_version;
        DELETE FROM genericprojectbudgetlines  WHERE genericprojectid = p_projectid AND version = v_version;
        UPDATE genericprojectbudgetversions
           SET spreadby = v_spread, changereason = v_reason, status = 'Draft',
               updatedby = p_by, updatedat = (now() at time zone 'utc')
         WHERE genericprojectbudgetversionid = v_open.genericprojectbudgetversionid;
    ELSE
        SELECT COALESCE(max(version), 0) + 1 INTO v_version FROM genericprojectbudgetlines WHERE genericprojectid = p_projectid;
        v_version := GREATEST(v_version,
            COALESCE((SELECT max(version) + 1 FROM genericprojectbudgetversions WHERE genericprojectid = p_projectid), 1));
        INSERT INTO genericprojectbudgetversions (farmid, genericprojectid, version, status, spreadby, changereason,
                                                  createdby, createdbyuserid)
        VALUES (p_farmid, p_projectid, v_version, 'Draft', v_spread, v_reason, p_by, NULLIF(btrim(p_userid), ''));
    END IF;

    FOR l IN SELECT * FROM jsonb_array_elements(v_lines) LOOP
        v_cat := l->>'category';
        v_label := CASE v_cat WHEN 'Revenue' THEN 'Expected contract revenue' WHEN 'Materials' THEN 'Materials'
                              WHEN 'Labor' THEN 'Labour' WHEN 'OtherDirect' THEN 'Other direct costs'
                              WHEN 'Overhead' THEN 'Shared overhead' ELSE v_cat END;
        v_total := 0;
        v_n := 0;

        -- Line items
        FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(l->'items', '[]'::jsonb)) LOOP
            v_n := v_n + 1;
            IF btrim(COALESCE(it->>'description', '')) = '' THEN
                RAISE EXCEPTION '%: every line item needs a description.', v_label USING ERRCODE = 'P0001';
            END IF;
            v_qty   := NULLIF(it->>'quantity', '')::numeric;
            v_price := NULLIF(it->>'unitPrice', '')::numeric;
            IF COALESCE(v_qty, 0) < 0 OR COALESCE(v_price, 0) < 0 THEN
                RAISE EXCEPTION '%: quantities and prices cannot be negative.', v_label USING ERRCODE = 'P0001';
            END IF;
            v_amt := CASE WHEN v_qty IS NOT NULL AND v_price IS NOT NULL THEN round(v_qty * v_price, 2)
                          ELSE round(COALESCE(NULLIF(it->>'amount', '')::numeric, 0), 2) END;
            IF v_amt < 0 THEN
                RAISE EXCEPTION '%: amounts cannot be negative.', v_label USING ERRCODE = 'P0001';
            END IF;
            INSERT INTO genericprojectbudgetitems (farmid, genericprojectid, version, category, description,
                                                   quantity, unit, unitprice, amount, sortorder)
            VALUES (p_farmid, p_projectid, v_version, v_cat, btrim(it->>'description'),
                    v_qty, NULLIF(btrim(COALESCE(it->>'unit', '')), ''), v_price, v_amt, v_n);
            v_total := v_total + v_amt;
        END LOOP;

        IF v_n = 0 THEN
            v_total := round(COALESCE(NULLIF(l->>'plannedAmount', '')::numeric, 0), 2);
        END IF;
        IF v_total < 0 THEN
            RAISE EXCEPTION 'Budget amounts cannot be negative.' USING ERRCODE = 'P0001';
        END IF;

        INSERT INTO genericprojectbudgetlines (farmid, genericprojectid, version, category, plannedamount, notes, createdby)
        VALUES (p_farmid, p_projectid, v_version, v_cat, v_total, NULLIF(btrim(COALESCE(l->>'notes', '')), ''), p_by);

        -- Spread
        IF v_spread <> 'None' THEN
            FOR sp IN SELECT * FROM jsonb_array_elements(COALESCE(l->'spread', '[]'::jsonb)) LOOP
                v_amt := round(COALESCE(NULLIF(sp->>'amount', '')::numeric, 0), 2);
                CONTINUE WHEN v_amt = 0;
                IF v_amt < 0 THEN
                    RAISE EXCEPTION '%: spread amounts cannot be negative.', v_label USING ERRCODE = 'P0001';
                END IF;
                v_ms := NULL; v_month := NULL;
                IF v_spread = 'Milestone' THEN
                    v_ms := NULLIF(sp->>'milestoneId', '')::int;
                    IF v_ms IS NULL OR NOT EXISTS (SELECT 1 FROM genericprojectmilestones
                                                   WHERE genericprojectmilestoneid = v_ms AND genericprojectid = p_projectid
                                                     AND farmid = p_farmid AND NOT isdeleted) THEN
                        RAISE EXCEPTION '%: that milestone is not part of this project.', v_label USING ERRCODE = 'P0001';
                    END IF;
                ELSE
                    BEGIN
                        v_month := to_date(sp->>'month' || '-01', 'YYYY-MM-DD');
                    EXCEPTION WHEN OTHERS THEN
                        RAISE EXCEPTION '%: give each month as YYYY-MM.', v_label USING ERRCODE = 'P0001';
                    END;
                    IF v_month IS NULL OR to_char(v_month, 'YYYY-MM') <> sp->>'month' THEN
                        RAISE EXCEPTION '%: give each month as YYYY-MM.', v_label USING ERRCODE = 'P0001';
                    END IF;
                END IF;
                INSERT INTO genericprojectbudgetspread (farmid, genericprojectid, version, category, milestoneid, periodmonth, amount)
                VALUES (p_farmid, p_projectid, v_version, v_cat, v_ms, v_month, v_amt);
            END LOOP;

            IF EXISTS (SELECT 1 FROM genericprojectbudgetspread WHERE genericprojectid = p_projectid AND version = v_version
                       AND category = v_cat GROUP BY milestoneid, periodmonth HAVING count(*) > 1) THEN
                RAISE EXCEPTION '%: each milestone or month can appear only once.', v_label USING ERRCODE = 'P0001';
            END IF;
            IF COALESCE((SELECT sum(amount) FROM genericprojectbudgetspread
                         WHERE genericprojectid = p_projectid AND version = v_version AND category = v_cat), 0) > v_total THEN
                RAISE EXCEPTION '%: the spread adds up to more than the budget of %.', v_label,
                    to_char(v_total, 'FM999G999G999G990D00') USING ERRCODE = 'P0001';
            END IF;
        END IF;
    END LOOP;

    RETURN v_version;
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Submit, withdraw, approve, return
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetsubmit(
    p_farmid text, p_projectid integer, p_version integer, p_userid text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v genericprojectbudgetversions;
BEGIN
    PERFORM fngenericproject_assertenabled(p_farmid);
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    PERFORM pg_advisory_xact_lock(hashtext('genericproject_budget:' || p_projectid));
    SELECT * INTO v FROM genericprojectbudgetversions
     WHERE genericprojectid = p_projectid AND version = p_version AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v.status NOT IN ('Draft', 'Returned') THEN
        RAISE EXCEPTION 'Only a draft budget can be sent for approval.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM genericprojectbudgetlines WHERE genericprojectid = p_projectid AND version = p_version
                   AND plannedamount > 0) THEN
        RAISE EXCEPTION 'Enter at least one amount before sending the budget for approval.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericprojectbudgetversions
       SET status = 'Submitted', submittedby = p_by, submittedbyuserid = NULLIF(btrim(p_userid), ''),
           submittedat = (now() at time zone 'utc')
     WHERE genericprojectbudgetversionid = v.genericprojectbudgetversionid;
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericproject_budgetwithdraw(
    p_farmid text, p_projectid integer, p_version integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    UPDATE genericprojectbudgetversions
       SET status = 'Draft', submittedby = NULL, submittedbyuserid = NULL, submittedat = NULL,
           updatedby = p_by, updatedat = (now() at time zone 'utc')
     WHERE genericprojectid = p_projectid AND version = p_version AND farmid = p_farmid AND status = 'Submitted';
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Only a budget waiting for approval can be withdrawn.' USING ERRCODE = 'P0001';
    END IF;
END
$f$;

-- p_decision: Approve | Return. A return needs a note.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetdecide(
    p_farmid text, p_projectid integer, p_version integer, p_decision text, p_note text, p_userid text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_block text; v_total numeric;
BEGIN
    PERFORM fngenericproject_assertenabled(p_farmid);
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    IF p_decision NOT IN ('Approve', 'Return') THEN
        RAISE EXCEPTION 'Approve the budget or return it for changes.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericproject_budget:' || p_projectid));
    v_block := fngenericproject_budgetapproveblock(p_farmid, p_projectid, p_version, p_userid);
    IF v_block IS NOT NULL THEN
        RAISE EXCEPTION '%', v_block USING ERRCODE = 'P0001';
    END IF;

    IF p_decision = 'Return' THEN
        IF NULLIF(btrim(COALESCE(p_note, '')), '') IS NULL THEN
            RAISE EXCEPTION 'Say what needs to change before returning the budget.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericprojectbudgetversions
           SET status = 'Returned', returnedby = p_by, returnedat = (now() at time zone 'utc'), returnnote = btrim(p_note)
         WHERE genericprojectid = p_projectid AND version = p_version;
        RETURN;
    END IF;

    UPDATE genericprojectbudgetversions
       SET status = 'Approved', approvedby = p_by, approvedbyuserid = NULLIF(btrim(p_userid), ''),
           approvedat = (now() at time zone 'utc')
     WHERE genericprojectid = p_projectid AND version = p_version;

    SELECT sum(plannedamount) INTO v_total FROM genericprojectbudgetlines
     WHERE genericprojectid = p_projectid AND version = p_version AND category <> 'Revenue';
    UPDATE genericprojects SET approvedbudget = v_total, updatedby = p_by, updatedat = (now() at time zone 'utc')
     WHERE genericprojectid = p_projectid;
END
$f$;

-- ---------------------------------------------------------------------------
-- 5. Readers
-- ---------------------------------------------------------------------------

-- One version in full: header, category totals with their items and spread.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetversion(p_farmid text, p_projectid integer, p_version integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE h genericprojectbudgetversions;
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    IF NOT EXISTS (SELECT 1 FROM genericprojectbudgetlines WHERE genericprojectid = p_projectid AND version = p_version)
       AND NOT EXISTS (SELECT 1 FROM genericprojectbudgetversions WHERE genericprojectid = p_projectid AND version = p_version) THEN
        RAISE EXCEPTION 'That budget version was not found.' USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO h FROM genericprojectbudgetversions WHERE genericprojectid = p_projectid AND version = p_version;

    RETURN jsonb_build_object(
        'version', p_version,
        'status', fngenericproject_budgetstatus(p_projectid, p_version),
        'spreadBy', COALESCE(h.spreadby, 'None'),
        'reason', h.changereason,
        'createdBy', COALESCE(h.createdby, (SELECT max(createdby) FROM genericprojectbudgetlines
                                            WHERE genericprojectid = p_projectid AND version = p_version)),
        'createdAt', COALESCE(h.createdat, (SELECT max(createdat) FROM genericprojectbudgetlines
                                            WHERE genericprojectid = p_projectid AND version = p_version)),
        'updatedBy', h.updatedby, 'updatedAt', h.updatedat,
        'submittedBy', h.submittedby, 'submittedAt', h.submittedat,
        'approvedBy', h.approvedby, 'approvedAt', h.approvedat,
        'returnedBy', h.returnedby, 'returnedAt', h.returnedat, 'returnNote', h.returnnote,
        'lines', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'category', c.category,
                'planned', b.plannedamount,
                'notes', b.notes,
                'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                              'itemId', i.genericprojectbudgetitemid, 'description', i.description,
                              'quantity', i.quantity, 'unit', i.unit, 'unitPrice', i.unitprice, 'amount', i.amount)
                              ORDER BY i.sortorder, i.genericprojectbudgetitemid)
                          FROM genericprojectbudgetitems i
                          WHERE i.genericprojectid = p_projectid AND i.version = p_version AND i.category = c.category), '[]'::jsonb),
                'spread', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                              'milestoneId', s.milestoneid, 'month', to_char(s.periodmonth, 'YYYY-MM'), 'amount', s.amount)
                              ORDER BY s.periodmonth NULLS LAST, s.milestoneid)
                          FROM genericprojectbudgetspread s
                          WHERE s.genericprojectid = p_projectid AND s.version = p_version AND s.category = c.category), '[]'::jsonb))
                ORDER BY c.sortorder)
            FROM (VALUES ('Revenue', 0), ('Materials', 1), ('Labor', 2), ('Transport', 3), ('OtherDirect', 4),
                         ('Overhead', 5), ('Contingency', 6)) c(category, sortorder)
            JOIN genericprojectbudgetlines b ON b.genericprojectid = p_projectid AND b.version = p_version AND b.category = c.category
        ), '[]'::jsonb));
END
$f$;

-- Budget vs actual (486) now compares with the latest APPROVED version, or the
-- open one until anything is approved. Shape unchanged, plus status fields.
CREATE OR REPLACE FUNCTION public.spgenericproject_budget(p_farmid text, p_projectid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE v_version integer; v_lines jsonb; v_alerts jsonb; v_approved integer;
BEGIN
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    v_approved := fngenericproject_budgetapprovedversion(p_projectid);
    v_version := COALESCE(v_approved, fngenericproject_budgetopenversion(p_projectid));

    WITH a AS (SELECT * FROM fngenericproject_budgetactuals(p_farmid, p_projectid)),
    b AS (SELECT category, plannedamount, notes FROM genericprojectbudgetlines
          WHERE genericprojectid = p_projectid AND version = v_version)
    SELECT jsonb_agg(jsonb_build_object(
               'category', a.category,
               'planned', b.plannedamount,
               'notes', b.notes,
               'committed', a.committed, 'cash', a.cash, 'recognised', a.recognised,
               'varianceCommitted', CASE WHEN b.plannedamount IS NULL THEN NULL
                                         WHEN a.category = 'Revenue' THEN a.committed - b.plannedamount
                                         ELSE b.plannedamount - a.committed END,
               'varianceCash', CASE WHEN b.plannedamount IS NULL OR a.category = 'Revenue' THEN NULL ELSE b.plannedamount - a.cash END,
               'varianceRecognised', CASE WHEN b.plannedamount IS NULL THEN NULL
                                          WHEN a.category = 'Revenue' THEN a.recognised - b.plannedamount
                                          ELSE b.plannedamount - a.recognised END)),
           COALESCE(jsonb_agg(jsonb_build_object('category', a.category,
               'overBy', a.committed - b.plannedamount,
               'message', CASE a.category WHEN 'OtherDirect' THEN 'Other direct costs' WHEN 'Labor' THEN 'Labour'
                                          ELSE a.category END
                          || ' spending has exceeded its approved budget by '
                          || to_char(a.committed - b.plannedamount, 'FM999G999G999G990D00') || '.')
               ) FILTER (WHERE a.category NOT IN ('Revenue', 'Contingency') AND b.plannedamount IS NOT NULL
                               AND a.committed > b.plannedamount AND v_approved IS NOT NULL), '[]'::jsonb)
      INTO v_lines, v_alerts
      FROM a LEFT JOIN b ON b.category = a.category;

    RETURN jsonb_build_object(
        'version', v_version,
        'status', CASE WHEN v_version IS NULL THEN NULL ELSE fngenericproject_budgetstatus(p_projectid, v_version) END,
        'isApproved', v_approved IS NOT NULL,
        'effectiveDate', (SELECT max(effectivedate) FROM genericprojectbudgetlines WHERE genericprojectid = p_projectid AND version = v_version),
        'lines', COALESCE(v_lines, '[]'::jsonb),
        'alerts', v_alerts,
        'totalPlannedCost', (SELECT sum(plannedamount) FROM genericprojectbudgetlines
                             WHERE genericprojectid = p_projectid AND version = v_version AND category <> 'Revenue'),
        'versions', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                        'version', v.version, 'status', fngenericproject_budgetstatus(p_projectid, v.version),
                                        'createdBy', COALESCE(h.createdby, v.createdby),
                                        'createdAt', COALESCE(h.createdat, v.createdat),
                                        'approvedBy', h.approvedby, 'approvedAt', h.approvedat,
                                        'reason', h.changereason,
                                        'total', v.total, 'revenue', v.revenue) ORDER BY v.version DESC)
                              FROM (SELECT version, max(createdby) AS createdby, max(createdat) AS createdat,
                                           sum(plannedamount) FILTER (WHERE category <> 'Revenue') AS total,
                                           sum(plannedamount) FILTER (WHERE category = 'Revenue') AS revenue
                                    FROM genericprojectbudgetlines WHERE genericprojectid = p_projectid GROUP BY version) v
                              LEFT JOIN genericprojectbudgetversions h ON h.genericprojectid = p_projectid AND h.version = v.version),
                             '[]'::jsonb));
END
$f$;

-- Everything the Budget tab needs in one call, for the signed-in user.
CREATE OR REPLACE FUNCTION public.spgenericproject_budgetoverview(p_farmid text, p_projectid integer, p_userid text)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_prj genericprojects; v_base jsonb; v_basis integer; v_open integer; v_block text;
BEGIN
    v_prj := fngenericproject_require(p_farmid, p_projectid);
    v_base := spgenericproject_budget(p_farmid, p_projectid);
    v_basis := NULLIF(v_base->>'version', '')::int;
    v_open := fngenericproject_budgetopenversion(p_projectid);
    -- An open version with no lines yet (all categories cleared) has no row in
    -- genericprojectbudgetlines; it is still the open version.
    IF v_open IS NOT NULL THEN
        v_block := fngenericproject_budgetapproveblock(p_farmid, p_projectid, v_open, p_userid);
    END IF;

    RETURN v_base || jsonb_build_object(
        'basis', CASE WHEN v_basis IS NULL THEN NULL ELSE spgenericproject_budgetversion(p_farmid, p_projectid, v_basis) END,
        'open', CASE WHEN v_open IS NULL THEN NULL ELSE spgenericproject_budgetversion(p_farmid, p_projectid, v_open) END,
        'canApprove', v_open IS NOT NULL AND v_block IS NULL,
        'approveBlockedReason', CASE WHEN v_open IS NOT NULL
                                      AND fngenericproject_budgetstatus(p_projectid, v_open) = 'Submitted' THEN v_block END,
        'project', jsonb_build_object('startDate', v_prj.startdate, 'expectedEndDate', v_prj.expectedenddate,
                                      'kind', v_prj.kind, 'awardValue', v_prj.awardvalue),
        'milestones', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                                    'milestoneId', m.genericprojectmilestoneid, 'name', m.name,
                                    'plannedDate', m.planneddate, 'status', m.status)
                                    ORDER BY m.sortorder, m.planneddate NULLS LAST, m.genericprojectmilestoneid)
                                FROM genericprojectmilestones m
                                WHERE m.genericprojectid = p_projectid AND m.farmid = p_farmid AND NOT m.isdeleted), '[]'::jsonb));
END
$f$;

-- ---------------------------------------------------------------------------
-- 6. Self-check (inside the transaction, undone by a savepoint)
-- ---------------------------------------------------------------------------
DO $check$
DECLARE
    v_prj integer; v_farm text; v_ver integer; v_j jsonb; v_ms integer; v_err text;
BEGIN
    SELECT genericprojectid, farmid INTO v_prj, v_farm FROM genericprojects WHERE status <> 'Archived'
     AND fngenericproject_budgetopenversion(genericprojectid) IS NULL ORDER BY genericprojectid LIMIT 1;
    IF v_prj IS NULL THEN RAISE NOTICE '663 check skipped: no project'; RETURN; END IF;

    BEGIN
        INSERT INTO genericprojectmilestones (farmid, genericprojectid, name) VALUES (v_farm, v_prj, '663 check')
        RETURNING genericprojectmilestoneid INTO v_ms;

        v_ver := spgenericproject_savebudgetdraft(v_farm, v_prj, jsonb_build_object(
            'spreadBy', 'Milestone', 'reason', '663 check',
            'lines', jsonb_build_array(
                jsonb_build_object('category', 'Revenue', 'plannedAmount', 1000),
                jsonb_build_object('category', 'Materials', 'items', jsonb_build_array(
                    jsonb_build_object('description', 'Cement', 'quantity', 10, 'unit', 'bag', 'unitPrice', 95),
                    jsonb_build_object('description', 'Sand', 'amount', 50)),
                    'spread', jsonb_build_array(jsonb_build_object('milestoneId', v_ms, 'amount', 600))))), 'u-663', 'check');
        v_j := spgenericproject_budgetversion(v_farm, v_prj, v_ver);
        IF (SELECT (x->>'planned')::numeric FROM jsonb_array_elements(v_j->'lines') x WHERE x->>'category' = 'Materials') <> 1000 THEN
            RAISE EXCEPTION 'FAIL 663: items did not total the category (want 1000) %', v_j;
        END IF;

        -- over-spread refused
        BEGIN
            PERFORM spgenericproject_savebudgetdraft(v_farm, v_prj, jsonb_build_object('spreadBy', 'Milestone', 'reason', 'x',
                'lines', jsonb_build_array(jsonb_build_object('category', 'Labor', 'plannedAmount', 10,
                    'spread', jsonb_build_array(jsonb_build_object('milestoneId', v_ms, 'amount', 11))))), 'u-663', 'check');
            RAISE EXCEPTION 'FAIL 663: over-spread accepted';
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        END;

        -- the preparer (not owner) cannot approve; submit then self-approve is refused
        PERFORM spgenericproject_budgetsubmit(v_farm, v_prj, v_ver, 'u-663', 'check');
        v_err := fngenericproject_budgetapproveblock(v_farm, v_prj, v_ver, 'u-663');
        IF v_err IS NULL THEN RAISE EXCEPTION 'FAIL 663: the preparer could approve'; END IF;

        -- a submitted version is locked
        BEGIN
            PERFORM spgenericproject_savebudgetdraft(v_farm, v_prj, '{"lines":[],"reason":"x"}', 'u-663', 'check');
            RAISE EXCEPTION 'FAIL 663: submitted version was editable';
        EXCEPTION WHEN raise_exception THEN
            IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
        END;

        -- not yet approved: compares with the open version, no alerts
        v_j := spgenericproject_budget(v_farm, v_prj);
        IF (v_j->>'isApproved')::boolean AND v_j->>'version' = v_ver::text THEN
            RAISE EXCEPTION 'FAIL 663: open version reported as approved';
        END IF;

        RAISE NOTICE '663 ok: project %, version %, block reason "%"', v_prj, v_ver, v_err;
        RAISE EXCEPTION 'ROLLBACK-663';
    EXCEPTION WHEN raise_exception THEN
        IF SQLERRM <> 'ROLLBACK-663' THEN RAISE; END IF;
    END;
END
$check$;

COMMIT;
