-- =============================================================================
-- 547_Gyimah_GenericPartnerAllocations.postgres.sql
--
-- Partnership & Capital, part 3 of 5 (needs 545, 546): profit and loss
-- allocation.
--
-- WHAT IS SHARED. The result comes from the existing P&L engine, split by
-- project exactly as the project P&L does it: fngenericproject_pnl rows in
-- the revenue, direct, operating and other sections. One line is left out:
-- Direct "Inventory purchases". Since 525 the Generic P&L counts stock both
-- when bought (that line) and when sold (Cost of goods sold); sharing that
-- figure would share the stock cost twice. Owner's decision 2026-12-02: share
-- revenue - COGS - other costs; the company P&L page is not changed, and every
-- preview names the excluded line and its amount. Owner money, loans and
-- asset purchases never enter (not profit).
--
-- NO DOUBLE ALLOCATION. Profit is tracked per SLICE (each project, and
-- General) per DAY. An approved allocation writes cover rows: a project run
-- covers 'P:<id>' for its days; a company run covers 'ALL'. A day of a slice
-- already covered is never allocated again -- it is shown as "already
-- allocated" -- so a yearly run after a January run shares only Feb-Dec, and a
-- company run after a project run skips that project's days but still shares
-- General overhead and losses. A project run can't overlap a company run.
-- Later changes to covered days (a corrected sale, a reversed expense) are
-- never rewritten: fngenericpartner_drift shows the difference and an
-- Adjustment allocation posts it after approval.
--
-- AGREEMENT PER DAY. General -> company agreement in force that day.
-- Project -> its own agreement (mode Custom) or the company one (Inherit /
-- None). A run with no agreement for some day is refused. Ratios are frozen
-- on the group at approval.
--
-- ROUNDING. Each group's amount is split by units, rounded to the cent; the
-- remainder goes to the largest share (lowest partner id on a tie), so lines
-- always total the group exactly.
--
-- SAFETY. Approve takes a per-company advisory lock, recalculates inside it
-- and refuses if the figures differ from the reviewed preview (hash).
-- Approving twice is a no-op. Creation is idempotent by requestkey.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.fngenericpartner_allocationnumber(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartnerallocation_number:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(allocationnumber FROM '^ALC-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartnerallocations WHERE farmid = p_farmid;
    RETURN 'ALC-' || lpad(v_n::text, 4, '0');
END
$f$;

-- ---------------------------------------------------------------------------
-- 1. The shareable result
-- ---------------------------------------------------------------------------
-- P&L lines that make the shareable result, per slice and day. sign: +1
-- revenue, -1 cost, 0 excluded (shown, not counted).
CREATE OR REPLACE FUNCTION public.fngenericpartner_resultlines(p_farmid text, p_from date, p_to date)
 RETURNS TABLE(projectid integer, day date, section text, line text, amount numeric, sign integer)
 LANGUAGE sql STABLE AS $f$
    SELECT r.projectid, r.day, r.section, r.line, r.amount,
           CASE WHEN r.section = 'direct' AND r.line = 'Inventory purchases' THEN 0
                WHEN r.section = 'revenue' THEN 1 ELSE -1 END
    FROM fngenericproject_pnl(p_farmid, p_from, p_to) r
    WHERE r.section IN ('revenue', 'direct', 'operating', 'other');
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_dailyresult(p_farmid text, p_from date, p_to date)
 RETURNS TABLE(projectid integer, day date, amount numeric)
 LANGUAGE sql STABLE AS $f$
    SELECT projectid, day, sum(amount * sign) FROM fngenericpartner_resultlines(p_farmid, p_from, p_to)
    GROUP BY projectid, day HAVING sum(amount * sign) <> 0;
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_slicekey(p_projectid integer)
 RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE WHEN p_projectid IS NULL THEN 'G' ELSE 'P:' || p_projectid END;
$f$;

-- The approved allocation that owns a day of a slice (the earliest approved
-- one covering it), or NULL.
CREATE OR REPLACE FUNCTION public.fngenericpartner_dayowner(p_farmid text, p_projectid integer, p_day date)
 RETURNS integer LANGUAGE sql STABLE AS $f$
    SELECT c.genericpartnerallocationid
    FROM genericpartnerallocationcover c
    JOIN genericpartnerallocations a ON a.genericpartnerallocationid = c.genericpartnerallocationid
    WHERE c.farmid = p_farmid AND c.active AND a.status = 'Approved'
      AND (c.slice = 'ALL' OR c.slice = fngenericpartner_slicekey(p_projectid))
      AND p_day BETWEEN c.fromday AND c.today
    ORDER BY a.approvedat, a.genericpartnerallocationid
    LIMIT 1;
$f$;

-- Agreement for a slice on a day under the module rules.
CREATE OR REPLACE FUNCTION public.fngenericpartner_sliceagreement(p_farmid text, p_projectid integer, p_day date)
 RETURNS integer LANGUAGE sql STABLE AS $f$
    SELECT CASE
        WHEN p_projectid IS NOT NULL AND fngenericpartner_projectmode(p_farmid, p_projectid) = 'Custom'
            THEN fngenericpartner_agreementon(p_farmid, p_projectid, p_day)
        ELSE fngenericpartner_agreementon(p_farmid, NULL, p_day) END;
$f$;

-- Split an amount by units, cent-exact (remainder to the largest share).
CREATE OR REPLACE FUNCTION public.fngenericpartner_split(p_amount numeric, p_ratios jsonb)
 RETURNS TABLE(partnerid integer, share numeric, amount numeric)
 LANGUAGE sql IMMUTABLE AS $f$
    WITH r AS (
        SELECT (x->>'partnerId')::int AS pid, (x->>'units')::numeric AS units FROM jsonb_array_elements(p_ratios) x
        WHERE (x->>'units')::numeric > 0
    ), t AS (SELECT sum(units) tot FROM r),
    base AS (
        SELECT r.pid, r.units / t.tot AS share, round(p_amount * r.units / t.tot, 2) AS amt,
               row_number() OVER (ORDER BY r.units DESC, r.pid) AS rk
        FROM r, t
    )
    SELECT b.pid, round(b.share, 12),
           b.amt + CASE WHEN b.rk = 1 THEN p_amount - (SELECT sum(amt) FROM base) ELSE 0 END
    FROM base b;
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_ratios(p_agreementid integer, p_basis text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'partnerId', l.genericpartnerid,
        'units', CASE WHEN p_basis = 'Loss' THEN l.lossunits ELSE l.profitunits END,
        'share', round(CASE WHEN p_basis = 'Loss' THEN l.lossunits / NULLIF(t.lu, 0) ELSE l.profitunits / NULLIF(t.pu, 0) END, 12))
        ORDER BY l.genericpartnerid), '[]'::jsonb)
    FROM genericpartneragreementlines l,
         (SELECT sum(profitunits) pu, sum(lossunits) lu FROM genericpartneragreementlines WHERE genericpartneragreementid = p_agreementid) t
    WHERE l.genericpartneragreementid = p_agreementid;
$f$;

-- ---------------------------------------------------------------------------
-- 2. The calculation (used by preview, draft and approve)
-- p_groups (optional): pre-computed group results [{projectId, agreementId,
-- from, to, result}] -- used by Adjustment and RetainedRelease runs.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpartner_calc(
    p_farmid text, p_scope text, p_projectid integer, p_from date, p_to date, p_retained numeric,
    p_groups jsonb DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql VOLATILE AS $f$
DECLARE
    v_groups jsonb := '[]'::jsonb;
    v_g record;
    v_pos numeric := 0;
    v_ret numeric := round(COALESCE(p_retained, 0), 2);   -- fixed scale: the hash compares text
    v_retleft numeric;
    v_retg numeric;
    v_alloc numeric;
    v_basis text;
    v_ratios jsonb;
    v_lines jsonb;
    v_missing record;
    v_recognised numeric := 0;
    v_already numeric := 0;
    v_excluded numeric := 0;
    v_warn jsonb := '[]'::jsonb;
    v_company numeric;
    v_breakdown jsonb;
    v_i integer := 0;
    v_n integer;
BEGIN
    IF p_scope NOT IN ('Company', 'Project') THEN RAISE EXCEPTION 'Scope must be Company or Project.' USING ERRCODE = 'P0001'; END IF;
    IF p_from IS NULL OR p_to IS NULL OR p_to < p_from THEN
        RAISE EXCEPTION 'Choose a valid period.' USING ERRCODE = 'P0001';
    END IF;
    IF p_scope = 'Project' THEN
        PERFORM fngenericproject_require(p_farmid, p_projectid);
        IF p_groups IS NULL AND fngenericpartner_projectmode(p_farmid, p_projectid) = 'None' THEN
            RAISE EXCEPTION 'This project is set to "no separate project allocation". Its profit is shared in company runs.' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    IF v_ret < 0 THEN RAISE EXCEPTION 'Retained profit cannot be negative.' USING ERRCODE = 'P0001'; END IF;

    IF to_regclass('pg_temp._pa_rows') IS NULL THEN
        CREATE TEMP TABLE _pa_rows (projectid integer, day date, amount numeric, owner integer, agreementid integer) ON COMMIT DROP;
        CREATE TEMP TABLE _pa_groups (projectid integer, agreementid integer, fromday date, today date, result numeric) ON COMMIT DROP;
    END IF;
    TRUNCATE _pa_rows; TRUNCATE _pa_groups;

    IF p_groups IS NULL THEN
        INSERT INTO _pa_rows (projectid, day, amount)
        SELECT d.projectid, d.day, d.amount FROM fngenericpartner_dailyresult(p_farmid, p_from, p_to) d
        WHERE p_scope = 'Company' OR d.projectid = p_projectid;
        UPDATE _pa_rows SET owner = fngenericpartner_dayowner(p_farmid, projectid, day);
        -- A project run may not reach into days a company run already shared.
        SELECT COALESCE(sum(amount) FILTER (WHERE owner IS NOT NULL), 0),
               COALESCE(sum(amount) FILTER (WHERE owner IS NULL), 0)
          INTO v_already, v_recognised FROM _pa_rows;
        DELETE FROM _pa_rows WHERE owner IS NOT NULL;
        UPDATE _pa_rows SET agreementid = fngenericpartner_sliceagreement(p_farmid, projectid, day);
        SELECT r.projectid, r.day INTO v_missing FROM _pa_rows r WHERE r.agreementid IS NULL ORDER BY r.day LIMIT 1;
        IF FOUND THEN
            RAISE EXCEPTION 'No approved profit-sharing agreement covers % for %. Approve one that starts on or before that date.',
                to_char(v_missing.day, 'DD Mon YYYY'),
                COALESCE((SELECT 'project ' || projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = v_missing.projectid), 'general company activity')
                USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO _pa_groups
        SELECT r.projectid, r.agreementid,
               GREATEST(p_from, a.effectivefrom), LEAST(p_to, COALESCE(a.effectiveto, p_to)), sum(r.amount)
        FROM _pa_rows r JOIN genericpartneragreements a ON a.genericpartneragreementid = r.agreementid
        GROUP BY r.projectid, r.agreementid, a.effectivefrom, a.effectiveto;

        SELECT COALESCE(sum(l.amount), 0) INTO v_excluded FROM fngenericpartner_resultlines(p_farmid, p_from, p_to) l
        WHERE l.sign = 0 AND (p_scope = 'Company' OR l.projectid = p_projectid)
          AND fngenericpartner_dayowner(p_farmid, l.projectid, l.day) IS NULL;

        SELECT COALESCE(jsonb_agg(jsonb_build_object('section', section, 'line', line, 'amount', amt, 'counted', sign <> 0)
                                  ORDER BY CASE section WHEN 'revenue' THEN 1 WHEN 'direct' THEN 2 WHEN 'operating' THEN 3 ELSE 4 END, line), '[]'::jsonb)
          INTO v_breakdown
        FROM (SELECT l.section, l.line, l.sign, sum(l.amount) amt FROM fngenericpartner_resultlines(p_farmid, p_from, p_to) l
              WHERE (p_scope = 'Company' OR l.projectid = p_projectid)
                AND fngenericpartner_dayowner(p_farmid, l.projectid, l.day) IS NULL
              GROUP BY l.section, l.line, l.sign HAVING sum(l.amount) <> 0) b;
    ELSE
        INSERT INTO _pa_groups
        SELECT NULLIF(g->>'projectId', '')::int, (g->>'agreementId')::int, (g->>'from')::date, (g->>'to')::date, (g->>'result')::numeric
        FROM jsonb_array_elements(p_groups) g WHERE (g->>'result')::numeric <> 0;
        SELECT COALESCE(sum(result), 0) INTO v_recognised FROM _pa_groups;
        v_breakdown := '[]'::jsonb;
    END IF;

    SELECT COALESCE(sum(result) FILTER (WHERE result > 0), 0), count(*) INTO v_pos, v_n FROM _pa_groups;
    IF v_ret > v_pos THEN
        RAISE EXCEPTION 'You can retain at most % (the profit available in this run).', to_char(v_pos, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    v_retleft := v_ret;

    FOR v_g IN SELECT g.*, row_number() OVER (ORDER BY g.result DESC, g.projectid NULLS FIRST, g.agreementid) AS rk,
                      count(*) FILTER (WHERE g.result > 0) OVER () AS npos
               FROM _pa_groups g ORDER BY g.result DESC, g.projectid NULLS FIRST, g.agreementid LOOP
        v_i := v_i + 1;
        IF v_g.result > 0 AND v_ret > 0 THEN
            v_retg := CASE WHEN v_g.rk = v_g.npos THEN v_retleft ELSE round(v_ret * v_g.result / v_pos, 2) END;
            v_retleft := v_retleft - v_retg;
        ELSE
            v_retg := 0;
        END IF;
        v_alloc := v_g.result - v_retg;
        v_basis := CASE WHEN v_g.result >= 0 THEN 'Profit' ELSE 'Loss' END;
        v_ratios := fngenericpartner_ratios(v_g.agreementid, v_basis);
        SELECT COALESCE(jsonb_agg(jsonb_build_object('partnerId', s.partnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
                        'share', s.share, 'amount', s.amount) ORDER BY p.partnercode), '[]'::jsonb)
          INTO v_lines
        FROM fngenericpartner_split(v_alloc, v_ratios) s JOIN genericpartners p ON p.genericpartnerid = s.partnerid;
        v_groups := v_groups || jsonb_build_object(
            'projectId', v_g.projectid,
            'projectLabel', COALESCE((SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = v_g.projectid), 'General company activity'),
            'agreementId', v_g.agreementid,
            'agreementNumber', (SELECT agreementnumber || ' ' || name FROM genericpartneragreements WHERE genericpartneragreementid = v_g.agreementid),
            'from', v_g.fromday, 'to', v_g.today, 'result', v_g.result, 'retained', v_retg, 'allocated', v_alloc,
            'basis', v_basis, 'ratios', v_ratios, 'lines', v_lines);
    END LOOP;

    IF p_groups IS NULL AND p_scope = 'Project' THEN
        SELECT COALESCE(sum(amount), 0) INTO v_company FROM fngenericpartner_dailyresult(p_farmid, p_from, p_to);
        IF v_company < 0 AND v_recognised > 0 THEN
            v_warn := v_warn || jsonb_build_object('code', 'company-loss', 'message',
                format('The company as a whole made a loss of %s in this period, while this project made a profit. Sharing the project profit now does not cover company overhead or losses.',
                       to_char(-v_company, 'FM999,999,999,990.00')));
        END IF;
    END IF;
    IF v_already <> 0 THEN
        v_warn := v_warn || jsonb_build_object('code', 'already-allocated', 'message',
            format('%s of this period''s result was already shared in earlier allocations and is left out.', to_char(v_already, 'FM999,999,999,990.00')));
    END IF;
    IF v_n = 0 THEN
        v_warn := v_warn || jsonb_build_object('code', 'nothing', 'message', 'There is no unshared profit or loss in this period.');
    END IF;
    IF EXISTS (SELECT 1 FROM genericpartnerallocations a WHERE a.farmid = p_farmid AND a.status = 'Draft'
               AND a.kind = 'Period' AND a.periodfrom <= p_to AND a.periodto >= p_from
               AND (p_scope = 'Company' OR a.scope = 'Company' OR a.genericprojectid = p_projectid)) THEN
        v_warn := v_warn || jsonb_build_object('code', 'overlapping-draft', 'message',
            'Another draft allocation covers some of these days. Only one of them can be approved.');
    END IF;

    RETURN jsonb_build_object(
        'scope', p_scope, 'projectId', p_projectid, 'from', p_from, 'to', p_to,
        'recognised', v_recognised, 'alreadyAllocated', v_already, 'retained', v_ret,
        'allocated', v_recognised - v_ret, 'excludedInventoryPurchases', v_excluded,
        'breakdown', v_breakdown, 'groups', v_groups,
        'partners', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('partnerId', pid, 'partnerName', nm, 'partnerCode', cd,
                       'profit', COALESCE(pr, 0), 'loss', COALESCE(lo, 0), 'net', net) ORDER BY cd)
            FROM (SELECT (l->>'partnerId')::int pid, max(l->>'partnerName') nm, max(l->>'partnerCode') cd,
                         sum((l->>'amount')::numeric) FILTER (WHERE (l->>'amount')::numeric > 0) pr,
                         -sum((l->>'amount')::numeric) FILTER (WHERE (l->>'amount')::numeric < 0) lo,
                         sum((l->>'amount')::numeric) net
                  FROM jsonb_array_elements(v_groups) g, jsonb_array_elements(g->'lines') l
                  GROUP BY (l->>'partnerId')::int) x), '[]'::jsonb),
        'warnings', v_warn,
        'hash', md5(v_groups::text || round(v_ret, 2)::text));
END
$f$;

-- ---------------------------------------------------------------------------
-- 3. Draft, approve, cancel, reverse
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpartner_writelines(p_farmid text, p_allocationid integer, p_calc jsonb)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE g jsonb; v_gid integer;
BEGIN
    DELETE FROM genericpartnerallocationlines WHERE genericpartnerallocationid = p_allocationid;
    DELETE FROM genericpartnerallocationgroups WHERE genericpartnerallocationid = p_allocationid;
    FOR g IN SELECT * FROM jsonb_array_elements(p_calc->'groups') LOOP
        INSERT INTO genericpartnerallocationgroups (farmid, genericpartnerallocationid, genericprojectid, genericpartneragreementid,
            fromday, today, result, retained, allocated, basis, ratios)
        VALUES (p_farmid, p_allocationid, NULLIF(g->>'projectId', '')::int, (g->>'agreementId')::int,
            (g->>'from')::date, (g->>'to')::date, (g->>'result')::numeric, (g->>'retained')::numeric,
            (g->>'allocated')::numeric, g->>'basis', g->'ratios')
        RETURNING genericpartnerallocationgroupid INTO v_gid;
        INSERT INTO genericpartnerallocationlines (farmid, genericpartnerallocationid, genericpartnerallocationgroupid,
            genericpartnerid, genericprojectid, share, amount)
        SELECT p_farmid, p_allocationid, v_gid, (l->>'partnerId')::int, NULLIF(g->>'projectId', '')::int,
               (l->>'share')::numeric, (l->>'amount')::numeric
        FROM jsonb_array_elements(g->'lines') l;
    END LOOP;
END
$f$;

-- Preview without saving.
CREATE OR REPLACE FUNCTION public.spgenericpartner_previewallocation(p_farmid text, p_data jsonb)
 RETURNS jsonb LANGUAGE sql VOLATILE AS $f$
    SELECT fngenericpartner_calc(p_farmid, COALESCE(p_data->>'scope', 'Company'), NULLIF(p_data->>'projectId', '')::int,
        (p_data->>'from')::date, (p_data->>'to')::date, COALESCE(NULLIF(p_data->>'retained', '')::numeric, 0));
$f$;

-- Save a Period allocation as a Draft (lines show as pending on statements).
-- p_data: {scope, projectId, from, to, retained, notes, requestKey}
CREATE OR REPLACE FUNCTION public.spgenericpartner_createallocation(p_farmid text, p_data jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_calc jsonb; v_key text := NULLIF(btrim(p_data->>'requestKey'), '');
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF v_key IS NOT NULL THEN
        SELECT genericpartnerallocationid INTO v_id FROM genericpartnerallocations WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN RETURN v_id; END IF;
    END IF;
    v_calc := spgenericpartner_previewallocation(p_farmid, p_data);
    IF jsonb_array_length(v_calc->'groups') = 0 THEN
        RAISE EXCEPTION 'There is no unshared profit or loss in this period.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartnerallocations (farmid, allocationnumber, kind, scope, genericprojectid, periodfrom, periodto,
        recognised, alreadyallocated, retained, allocated, previewhash, calc, requestkey, notes, createdby)
    VALUES (p_farmid, fngenericpartner_allocationnumber(p_farmid), 'Period', v_calc->>'scope', NULLIF(v_calc->>'projectId', '')::int,
        (v_calc->>'from')::date, (v_calc->>'to')::date, (v_calc->>'recognised')::numeric, (v_calc->>'alreadyAllocated')::numeric,
        (v_calc->>'retained')::numeric, (v_calc->>'allocated')::numeric, v_calc->>'hash', v_calc, v_key,
        NULLIF(btrim(p_data->>'notes'), ''), p_by)
    RETURNING genericpartnerallocationid INTO v_id;
    PERFORM fngenericpartner_writelines(p_farmid, v_id, v_calc);
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationCalculated', 'Allocation', v_id, NULL, NULLIF(v_calc->>'projectId', '')::int,
        NULL, v_calc - 'breakdown', NULL, p_by);
    RETURN v_id;
END
$f$;

-- Recalculate a draft (figures changed since it was saved).
CREATE OR REPLACE FUNCTION public.spgenericpartner_recalcallocation(p_farmid text, p_allocationid integer, p_retained numeric, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE a genericpartnerallocations; v_calc jsonb;
BEGIN
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Allocation not found.' USING ERRCODE = 'P0001'; END IF;
    IF a.status <> 'Draft' OR a.kind <> 'Period' THEN RAISE EXCEPTION 'Only a draft period allocation can be recalculated.' USING ERRCODE = 'P0001'; END IF;
    v_calc := fngenericpartner_calc(p_farmid, a.scope, a.genericprojectid, a.periodfrom, a.periodto, COALESCE(p_retained, a.retained));
    UPDATE genericpartnerallocations SET recognised = (v_calc->>'recognised')::numeric, alreadyallocated = (v_calc->>'alreadyAllocated')::numeric,
        retained = (v_calc->>'retained')::numeric, allocated = (v_calc->>'allocated')::numeric, previewhash = v_calc->>'hash', calc = v_calc
    WHERE genericpartnerallocationid = p_allocationid;
    PERFORM fngenericpartner_writelines(p_farmid, p_allocationid, v_calc);
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationRecalculated', 'Allocation', p_allocationid, NULL, a.genericprojectid,
        jsonb_build_object('hash', a.previewhash, 'allocated', a.allocated), jsonb_build_object('hash', v_calc->>'hash', 'allocated', v_calc->'allocated'), NULL, p_by);
    RETURN v_calc;
END
$f$;

-- Approve. p_hash is the preview the approver reviewed.
CREATE OR REPLACE FUNCTION public.spgenericpartner_approveallocation(p_farmid text, p_allocationid integer, p_hash text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE a genericpartnerallocations; v_calc jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_allocate:' || p_farmid));
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Allocation not found.' USING ERRCODE = 'P0001'; END IF;
    IF a.status = 'Approved' THEN RETURN a.calc; END IF;
    IF a.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft allocation can be approved (this one is %).', a.status USING ERRCODE = 'P0001'; END IF;

    IF a.kind = 'Period' THEN
        v_calc := fngenericpartner_calc(p_farmid, a.scope, a.genericprojectid, a.periodfrom, a.periodto, a.retained);
    ELSE
        v_calc := a.calc;                         -- Adjustment / RetainedRelease: re-checked below
        IF a.kind = 'Adjustment' AND md5((fngenericpartner_drift(p_farmid, a.adjustsid)->'groups')::text)
               IS DISTINCT FROM (a.calc->>'driftHash') THEN
            RAISE EXCEPTION 'The figures changed again since this correction was calculated. Cancel it and calculate a new one.' USING ERRCODE = 'P0001';
        END IF;
        IF a.kind = 'RetainedRelease' AND a.allocated > fngenericpartner_retainedavailable(p_farmid, a.genericprojectid, a.scope) THEN
            RAISE EXCEPTION 'Less retained profit is available now than this release needs.' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    IF (v_calc->>'hash') IS DISTINCT FROM a.previewhash OR (p_hash IS NOT NULL AND p_hash IS DISTINCT FROM a.previewhash) THEN
        RAISE EXCEPTION 'The figures changed since this allocation was previewed (another allocation was approved or transactions changed). Recalculate and review it again.' USING ERRCODE = 'P0001';
    END IF;

    UPDATE genericpartnerallocations SET status = 'Approved', approvedby = p_by, approvedat = clock_timestamp() AT TIME ZONE 'utc'
    WHERE genericpartnerallocationid = p_allocationid;
    IF a.kind = 'Period' THEN
        INSERT INTO genericpartnerallocationcover (farmid, genericpartnerallocationid, slice, fromday, today)
        VALUES (p_farmid, p_allocationid, CASE WHEN a.scope = 'Company' THEN 'ALL' ELSE 'P:' || a.genericprojectid END,
                a.periodfrom, a.periodto);
    END IF;
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationApproved', 'Allocation', p_allocationid, NULL, a.genericprojectid,
        jsonb_build_object('status', 'Draft'),
        jsonb_build_object('status', 'Approved', 'allocated', a.allocated, 'retained', a.retained, 'hash', a.previewhash,
                           'partners', a.calc->'partners'), NULL, p_by);
    RETURN a.calc;
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_cancelallocation(p_farmid text, p_allocationid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE a genericpartnerallocations;
BEGIN
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Allocation not found.' USING ERRCODE = 'P0001'; END IF;
    IF a.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft can be cancelled; an approved allocation is reversed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericpartnerallocations SET status = 'Cancelled', reversedby = p_by, reversedat = (now() at time zone 'utc'),
        reversalreason = NULLIF(btrim(p_reason), '') WHERE genericpartnerallocationid = p_allocationid;
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationCancelled', 'Allocation', p_allocationid, NULL, a.genericprojectid, NULL, NULL, p_reason, p_by);
END
$f$;

-- What reversing would affect: corrections built on it, distributions paid
-- from it, and partners whose undistributed profit would go negative.
CREATE OR REPLACE FUNCTION public.spgenericpartner_reversalcheck(p_farmid text, p_allocationid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    RETURN (
    WITH a AS (SELECT * FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid),
    lines AS (SELECT genericpartnerid, sum(amount) amt FROM genericpartnerallocationlines WHERE genericpartnerallocationid = p_allocationid GROUP BY 1),
    pos AS (SELECT * FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL))
    SELECT jsonb_build_object(
        'corrections', COALESCE((SELECT jsonb_agg(allocationnumber) FROM genericpartnerallocations x
                                 WHERE x.farmid = p_farmid AND x.adjustsid = p_allocationid AND x.status IN ('Draft', 'Approved')), '[]'::jsonb),
        'distributions', COALESCE((SELECT jsonb_agg(DISTINCT d.distributionnumber) FROM genericpartnerdistributions d
                                   WHERE d.farmid = p_farmid AND d.genericpartnerallocationid = p_allocationid
                                     AND d.status IN ('Approved', 'Paid', 'PartPaid')), '[]'::jsonb),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object('partnerId', l.genericpartnerid, 'partnerName', p.name,
                        'allocated', l.amt, 'currentBalance', pos.currentbalance, 'after', pos.currentbalance - l.amt))
                     FROM lines l JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
                     JOIN pos ON pos.partnerid = l.genericpartnerid), '[]'::jsonb)));
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_reverseallocation(p_farmid text, p_allocationid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE a genericpartnerallocations; v_chk jsonb;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_allocate:' || p_farmid));
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Allocation not found.' USING ERRCODE = 'P0001'; END IF;
    IF a.status <> 'Approved' THEN RAISE EXCEPTION 'Only an approved allocation can be reversed.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required to reverse an allocation.' USING ERRCODE = 'P0001'; END IF;
    v_chk := spgenericpartner_reversalcheck(p_farmid, p_allocationid);
    IF jsonb_array_length(v_chk->'corrections') > 0 THEN
        RAISE EXCEPTION 'Reverse or cancel its corrections first: %.', (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v_chk->'corrections') x)
            USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_array_length(v_chk->'distributions') > 0 THEN
        RAISE EXCEPTION 'Profit from this allocation was paid out in % . Paid money is not taken back automatically: reverse those distribution payments first, or post a correction instead of reversing.',
            (SELECT string_agg(x, ', ') FROM jsonb_array_elements_text(v_chk->'distributions') x) USING ERRCODE = 'P0001';
    END IF;
    IF a.kind = 'RetainedRelease' THEN NULL;
    ELSIF EXISTS (SELECT 1 FROM genericpartnerallocations r WHERE r.farmid = p_farmid AND r.kind = 'RetainedRelease'
                  AND r.status = 'Approved' AND a.retained > 0
                  AND fngenericpartner_retainedavailable(p_farmid, a.genericprojectid, a.scope) < a.retained) THEN
        RAISE EXCEPTION 'Part of the profit retained by this allocation has since been released to partners. Reverse that release first.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartnerallocations SET status = 'Reversed', reversedby = p_by, reversedat = (now() at time zone 'utc'), reversalreason = p_reason
    WHERE genericpartnerallocationid = p_allocationid;
    UPDATE genericpartnerallocationcover SET active = FALSE WHERE genericpartnerallocationid = p_allocationid;
    PERFORM fngenericpartner_audit(p_farmid, 'AllocationReversed', 'Allocation', p_allocationid, NULL, a.genericprojectid,
        jsonb_build_object('status', 'Approved', 'allocated', a.allocated), jsonb_build_object('status', 'Reversed', 'check', v_chk), p_reason, p_by);
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Drift and corrections
-- ---------------------------------------------------------------------------
-- How the result of the days an approved Period allocation owns has changed
-- since it was approved (net of corrections already posted). Grouped like
-- the original (slice + frozen agreement).
CREATE OR REPLACE FUNCTION public.fngenericpartner_drift(p_farmid text, p_allocationid integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE a genericpartnerallocations; v_groups jsonb;
BEGIN
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid;
    IF NOT FOUND OR a.status <> 'Approved' OR a.kind <> 'Period' THEN
        RETURN jsonb_build_object('allocationId', p_allocationid, 'groups', '[]'::jsonb, 'total', 0);
    END IF;
    WITH nowrows AS (
        SELECT d.projectid, d.day, d.amount FROM fngenericpartner_dailyresult(p_farmid, a.periodfrom, a.periodto) d
        WHERE (a.scope = 'Company' OR d.projectid = a.genericprojectid)
          AND fngenericpartner_dayowner(p_farmid, d.projectid, d.day) = p_allocationid
    ), tagged AS (
        SELECT r.projectid, r.amount,
               COALESCE((SELECT g.genericpartneragreementid FROM genericpartnerallocationgroups g
                         WHERE g.genericpartnerallocationid = p_allocationid AND g.genericprojectid IS NOT DISTINCT FROM r.projectid
                           AND r.day BETWEEN g.fromday AND g.today LIMIT 1),
                        fngenericpartner_sliceagreement(p_farmid, r.projectid, r.day)) AS agreementid
        FROM nowrows r
    ), nowg AS (
        SELECT projectid, agreementid, sum(amount) amt FROM tagged GROUP BY 1, 2
    ), thengs AS (
        SELECT g.genericprojectid AS projectid, g.genericpartneragreementid AS agreementid, sum(g.result) amt
        FROM genericpartnerallocationgroups g JOIN genericpartnerallocations x ON x.genericpartnerallocationid = g.genericpartnerallocationid
        WHERE x.farmid = p_farmid AND x.status = 'Approved'
          AND (x.genericpartnerallocationid = p_allocationid OR (x.kind = 'Adjustment' AND x.adjustsid = p_allocationid))
        GROUP BY 1, 2
    ), d AS (
        SELECT COALESCE(n.projectid, t.projectid) projectid, COALESCE(n.agreementid, t.agreementid) agreementid,
               COALESCE(n.amt, 0) - COALESCE(t.amt, 0) delta, COALESCE(t.amt, 0) was, COALESCE(n.amt, 0) now
        FROM nowg n FULL JOIN thengs t ON t.projectid IS NOT DISTINCT FROM n.projectid AND t.agreementid = n.agreementid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('projectId', d.projectid, 'agreementId', d.agreementid,
                'from', a.periodfrom, 'to', a.periodto, 'result', d.delta, 'was', d.was, 'now', d.now)
                ORDER BY d.projectid NULLS FIRST, d.agreementid), '[]'::jsonb)
      INTO v_groups FROM d WHERE d.delta <> 0 AND d.agreementid IS NOT NULL;
    RETURN jsonb_build_object('allocationId', p_allocationid, 'allocationNumber', a.allocationnumber,
        'from', a.periodfrom, 'to', a.periodto, 'groups', v_groups,
        'total', COALESCE((SELECT sum((g->>'result')::numeric) FROM jsonb_array_elements(v_groups) g), 0));
END
$f$;

-- Every approved Period allocation whose figures have moved.
CREATE OR REPLACE FUNCTION public.spgenericpartner_driftlist(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(d ORDER BY (d->>'from')), '[]'::jsonb) FROM (
        SELECT fngenericpartner_drift(p_farmid, a.genericpartnerallocationid) AS d
        FROM genericpartnerallocations a WHERE a.farmid = p_farmid AND a.status = 'Approved' AND a.kind = 'Period'
    ) z WHERE (d->>'total')::numeric <> 0 OR jsonb_array_length(d->'groups') > 0;
$f$;

-- Draft correction for the drift of one allocation.
CREATE OR REPLACE FUNCTION public.spgenericpartner_createcorrection(p_farmid text, p_allocationid integer, p_notes text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE a genericpartnerallocations; v_drift jsonb; v_calc jsonb; v_id integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO a FROM genericpartnerallocations WHERE genericpartnerallocationid = p_allocationid AND farmid = p_farmid;
    IF NOT FOUND OR a.status <> 'Approved' OR a.kind <> 'Period' THEN
        RAISE EXCEPTION 'Corrections are made against an approved period allocation.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericpartnerallocations WHERE farmid = p_farmid AND adjustsid = p_allocationid AND status = 'Draft') THEN
        RAISE EXCEPTION 'A draft correction for this allocation already exists.' USING ERRCODE = 'P0001';
    END IF;
    v_drift := fngenericpartner_drift(p_farmid, p_allocationid);
    IF jsonb_array_length(v_drift->'groups') = 0 THEN
        RAISE EXCEPTION 'Nothing has changed since this allocation was approved.' USING ERRCODE = 'P0001';
    END IF;
    v_calc := fngenericpartner_calc(p_farmid, a.scope, a.genericprojectid, a.periodfrom, a.periodto, 0, v_drift->'groups')
              || jsonb_build_object('driftHash', md5((v_drift->'groups')::text), 'drift', v_drift);
    INSERT INTO genericpartnerallocations (farmid, allocationnumber, kind, scope, genericprojectid, periodfrom, periodto, adjustsid,
        recognised, alreadyallocated, retained, allocated, previewhash, calc, notes, createdby)
    VALUES (p_farmid, fngenericpartner_allocationnumber(p_farmid), 'Adjustment', a.scope, a.genericprojectid, a.periodfrom, a.periodto,
        p_allocationid, (v_calc->>'recognised')::numeric, 0, 0, (v_calc->>'allocated')::numeric, v_calc->>'hash', v_calc,
        NULLIF(btrim(p_notes), ''), p_by)
    RETURNING genericpartnerallocationid INTO v_id;
    PERFORM fngenericpartner_writelines(p_farmid, v_id, v_calc);
    PERFORM fngenericpartner_audit(p_farmid, 'CorrectionCalculated', 'Allocation', v_id, NULL, a.genericprojectid,
        NULL, v_drift, p_notes, p_by, 'Allocation:' || p_allocationid);
    RETURN v_id;
END
$f$;

-- ---------------------------------------------------------------------------
-- 5. Retained profit
-- ---------------------------------------------------------------------------
-- Retained but not yet released. Project scope = that project's slices;
-- Company scope = everything.
CREATE OR REPLACE FUNCTION public.fngenericpartner_retainedavailable(p_farmid text, p_projectid integer, p_scope text)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(sum(CASE WHEN a.kind = 'RetainedRelease' THEN -g.result ELSE g.retained END), 0)
    FROM genericpartnerallocationgroups g JOIN genericpartnerallocations a ON a.genericpartnerallocationid = g.genericpartnerallocationid
    WHERE a.farmid = p_farmid AND a.status = 'Approved'
      AND (p_scope = 'Company' OR g.genericprojectid = p_projectid);
$f$;

-- Release retained profit to partners (agreement in force on the date).
-- p_data: {scope, projectId, amount, date, notes}
CREATE OR REPLACE FUNCTION public.spgenericpartner_createrelease(p_farmid text, p_data jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_scope text := COALESCE(p_data->>'scope', 'Company');
    v_project integer := NULLIF(p_data->>'projectId', '')::int;
    v_amount numeric := NULLIF(p_data->>'amount', '')::numeric;
    v_day date := COALESCE(NULLIF(p_data->>'date', '')::date, (now() at time zone 'utc')::date);
    v_avail numeric; v_ag integer; v_calc jsonb; v_id integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF v_scope = 'Company' THEN v_project := NULL; END IF;
    v_avail := fngenericpartner_retainedavailable(p_farmid, v_project, v_scope);
    IF COALESCE(v_amount, 0) <= 0 THEN RAISE EXCEPTION 'Enter the amount to release.' USING ERRCODE = 'P0001'; END IF;
    IF v_amount > v_avail THEN
        RAISE EXCEPTION 'Only % of retained profit is available to release.', to_char(v_avail, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
    END IF;
    v_ag := fngenericpartner_sliceagreement(p_farmid, v_project, v_day);
    IF v_ag IS NULL THEN RAISE EXCEPTION 'No approved agreement is in force on %.', to_char(v_day, 'DD Mon YYYY') USING ERRCODE = 'P0001'; END IF;
    v_calc := fngenericpartner_calc(p_farmid, v_scope, v_project, v_day, v_day, 0,
        jsonb_build_array(jsonb_build_object('projectId', v_project, 'agreementId', v_ag, 'from', v_day, 'to', v_day, 'result', v_amount)));
    INSERT INTO genericpartnerallocations (farmid, allocationnumber, kind, scope, genericprojectid, periodfrom, periodto,
        recognised, alreadyallocated, retained, allocated, previewhash, calc, notes, createdby)
    VALUES (p_farmid, fngenericpartner_allocationnumber(p_farmid), 'RetainedRelease', v_scope, v_project, v_day, v_day,
        v_amount, 0, 0, v_amount, v_calc->>'hash', v_calc, NULLIF(btrim(p_data->>'notes'), ''), p_by)
    RETURNING genericpartnerallocationid INTO v_id;
    PERFORM fngenericpartner_writelines(p_farmid, v_id, v_calc);
    PERFORM fngenericpartner_audit(p_farmid, 'RetainedReleaseCalculated', 'Allocation', v_id, NULL, v_project, NULL,
        jsonb_build_object('amount', v_amount, 'date', v_day), p_data->>'notes', p_by);
    RETURN v_id;
END
$f$;

-- ---------------------------------------------------------------------------
-- 6. Readers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericpartner_allocations(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'allocationId', a.genericpartnerallocationid, 'allocationNumber', a.allocationnumber, 'kind', a.kind,
        'scope', a.scope, 'projectId', a.genericprojectid,
        'projectLabel', (SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = a.genericprojectid),
        'from', a.periodfrom, 'to', a.periodto, 'adjustsId', a.adjustsid,
        'adjustsNumber', (SELECT allocationnumber FROM genericpartnerallocations x WHERE x.genericpartnerallocationid = a.adjustsid),
        'recognised', a.recognised, 'alreadyAllocated', a.alreadyallocated, 'retained', a.retained, 'allocated', a.allocated,
        'status', a.status, 'hash', a.previewhash, 'notes', a.notes,
        'createdBy', a.createdby, 'createdAt', a.createdat, 'approvedBy', a.approvedby, 'approvedAt', a.approvedat,
        'reversedBy', a.reversedby, 'reversedAt', a.reversedat, 'reversalReason', a.reversalreason,
        -- In a project filter, show only that project's part of each run.
        'scopeAmount', (SELECT COALESCE(sum(l.amount), 0) FROM genericpartnerallocationlines l
                        WHERE l.genericpartnerallocationid = a.genericpartnerallocationid
                          AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, l.genericprojectid)),
        'partners', COALESCE((SELECT jsonb_agg(jsonb_build_object('partnerId', l.genericpartnerid, 'partnerName', p.name,
                        'amount', l.amt) ORDER BY p.partnercode)
                     FROM (SELECT genericpartnerid, sum(amount) amt FROM genericpartnerallocationlines
                           WHERE genericpartnerallocationid = a.genericpartnerallocationid
                             AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, genericprojectid)
                           GROUP BY 1) l JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid), '[]'::jsonb))
        ORDER BY a.periodto DESC, a.genericpartnerallocationid DESC), '[]'::jsonb)
    FROM genericpartnerallocations a
    WHERE a.farmid = p_farmid
      AND (COALESCE(p_scope, 'all') = 'all'
           OR EXISTS (SELECT 1 FROM genericpartnerallocationgroups g WHERE g.genericpartnerallocationid = a.genericpartnerallocationid
                      AND fngenericpartner_inscope(p_scope, p_projectid, g.genericprojectid)));
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_allocation(p_farmid text, p_allocationid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT (SELECT x FROM jsonb_array_elements(spgenericpartner_allocations(p_farmid)) x
            WHERE (x->>'allocationId')::int = p_allocationid)
           || jsonb_build_object('calc', a.calc,
                                 'drift', CASE WHEN a.status = 'Approved' AND a.kind = 'Period' THEN fngenericpartner_drift(p_farmid, a.genericpartnerallocationid) END,
                                 'reversalCheck', CASE WHEN a.status = 'Approved' THEN spgenericpartner_reversalcheck(p_farmid, a.genericpartnerallocationid) END)
    FROM genericpartnerallocations a WHERE a.genericpartnerallocationid = p_allocationid AND a.farmid = p_farmid;
$f$;

-- Consolidated reconciliation for a period: recognised result per slice,
-- what is already shared (owned days), what is still unshared, retained and
-- released totals, so company and project allocation can be checked against
-- each other.
CREATE OR REPLACE FUNCTION public.spgenericpartner_reconciliation(p_farmid text, p_from date, p_to date)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH r AS (
        SELECT d.projectid, d.amount, fngenericpartner_dayowner(p_farmid, d.projectid, d.day) AS owner
        FROM fngenericpartner_dailyresult(p_farmid, p_from, p_to) d
    ), s AS (
        SELECT r.projectid, sum(r.amount) result,
               COALESCE(sum(r.amount) FILTER (WHERE o.scope = 'Project'), 0) projectshared,
               COALESCE(sum(r.amount) FILTER (WHERE o.scope = 'Company'), 0) companyshared,
               COALESCE(sum(r.amount) FILTER (WHERE r.owner IS NULL), 0) unshared
        FROM r LEFT JOIN genericpartnerallocations o ON o.genericpartnerallocationid = r.owner
        GROUP BY r.projectid
    ), g AS (
        SELECT gg.genericprojectid projectid,
               sum(CASE WHEN a.kind = 'RetainedRelease' THEN 0 ELSE gg.retained END) retained,
               sum(CASE WHEN a.kind = 'RetainedRelease' THEN gg.result ELSE 0 END) released,
               sum(CASE WHEN a.kind = 'Adjustment' THEN gg.result ELSE 0 END) corrections,
               sum(gg.allocated) allocated
        FROM genericpartnerallocationgroups gg JOIN genericpartnerallocations a ON a.genericpartnerallocationid = gg.genericpartnerallocationid
        WHERE a.farmid = p_farmid AND a.status = 'Approved' AND a.periodfrom >= p_from AND a.periodto <= p_to
        GROUP BY 1
    ), slices AS (SELECT projectid FROM s UNION SELECT projectid FROM g)
    SELECT jsonb_build_object('from', p_from, 'to', p_to,
        'rows', COALESCE(jsonb_agg(jsonb_build_object(
            'projectId', sl.projectid,
            'label', COALESCE((SELECT projectnumber || ' — ' || name FROM genericprojects WHERE genericprojectid = sl.projectid), 'General company activity'),
            'result', COALESCE(s.result, 0), 'sharedInProjectRuns', COALESCE(s.projectshared, 0),
            'sharedInCompanyRuns', COALESCE(s.companyshared, 0), 'unshared', COALESCE(s.unshared, 0),
            'allocatedToPartners', COALESCE(g.allocated, 0), 'retained', COALESCE(g.retained, 0),
            'released', COALESCE(g.released, 0), 'corrections', COALESCE(g.corrections, 0))
            ORDER BY sl.projectid NULLS FIRST), '[]'::jsonb),
        'totals', jsonb_build_object(
            'result', COALESCE((SELECT sum(result) FROM s), 0),
            'projectResult', COALESCE((SELECT sum(result) FROM s WHERE projectid IS NOT NULL), 0),
            'generalResult', COALESCE((SELECT sum(result) FROM s WHERE projectid IS NULL), 0),
            'sharedInProjectRuns', COALESCE((SELECT sum(projectshared) FROM s), 0),
            'sharedInCompanyRuns', COALESCE((SELECT sum(companyshared) FROM s), 0),
            'unshared', COALESCE((SELECT sum(unshared) FROM s), 0),
            'allocatedToPartners', COALESCE((SELECT sum(allocated) FROM g), 0),
            'retained', COALESCE((SELECT sum(retained) FROM g), 0),
            'released', COALESCE((SELECT sum(released) FROM g), 0),
            'retainedAvailable', fngenericpartner_retainedavailable(p_farmid, NULL, 'Company'),
            'excludedInventoryPurchases', COALESCE((SELECT sum(amount) FROM fngenericpartner_resultlines(p_farmid, p_from, p_to) WHERE sign = 0), 0)))
    FROM slices sl LEFT JOIN s ON s.projectid IS NOT DISTINCT FROM sl.projectid
    LEFT JOIN g ON g.projectid IS NOT DISTINCT FROM sl.projectid;
$f$;

COMMIT;
