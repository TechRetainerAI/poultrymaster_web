-- =============================================================================
-- 613_Enock_GenericInventoryVisibilityAndPurchaseReassign
--
-- Generic engine only. Spec "Project-Aware Inventory Visibility, Approved
-- Purchase Reassignment & Multi-Project Sales and Purchases", round 1
-- (Enhancements 1 and 2). Builds on 587 (scoped cost layers) and 589
-- (transfers). It may be applied after 608-612; it does not touch them.
--
-- 1. Inventory Details (read-only): spgenericstock_inventorydetails(product)
--    = what the company holds, per scope (qty, acquisition value, deferred
--    value) and per remaining source layer (purchase + line, acquisition
--    date, original and current scope, original / remaining qty, unit cost,
--    recognition policy, actual vs estimated cost, how it got here). It reads
--    the same cost layers as Adjust Stock / Transfer stock, so they reconcile.
--    Nothing is written.
--
-- 2. Changing the project of an APPROVED purchase line now also moves the
--    line's ELIGIBLE REMAINING stock (default on, can be switched off):
--      * root cause: the allocation change re-scoped only UNTOUCHED layers
--        (587 restamp); used / transferred stock stayed behind, and a split
--        line became Unassigned.
--      * eligible = the line's own layers and the pieces earlier reassignments
--        cut from them. Stock a user moved by an ordinary transfer (and
--        anything split from it) stays where it is. Sold / used stock is never
--        recreated. Other purchases' stock is never touched (source-specific,
--        no FIFO across the scope).
--      * the stock moves through the 589 transfer engine with the chosen
--        layers (one transfer per source -> destination scope), marked
--        kind = 'PurchaseReassign' and linked to the purchase line. Company
--        stock, value, cash, payables and expense are unchanged.
--      * the money side is the existing allocation (spgenericproject_allocate):
--        the purchase's recognised expense and its supplier payments /
--        balance already follow the line allocations. Nothing is re-posted.
--        Sale costs, losses and other downstream events keep their scope.
--      * a split line: quantities per project (basis Quantity). The remaining
--        stock is divided in whole units (largest remainder), or as the user
--        divides it; it must add up to what is left.
--      * a PurchaseReassign transfer is not reversed on its own: change the
--        purchase's project back (that moves what is still left).
--      * reversing the PURCHASE still works: its reassigned pieces are retired
--        with it; only ordinary transfers block it (now also deeper ones).
--    History: genericpurchasereassignments + lines (before / after allocation,
--    position, moves, transfers), reason, user, date.
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.p613_patch(p_fn regprocedure, p_pairs text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_src text; i integer; v_n integer; v_old text; v_new text;
BEGIN
    v_src := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
    FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
        v_old := replace(p_pairs[2*i-1], E'\r\n', E'\n');
        v_new := replace(p_pairs[2*i], E'\r\n', E'\n');
        IF position(v_new IN v_src) > 0 AND position(v_old IN v_new) = 0 THEN CONTINUE; END IF;  -- already patched
        v_n := (length(v_src) - length(replace(v_src, v_old, ''))) / NULLIF(length(v_old), 0);
        IF v_n IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION '613 patch of %: anchor % found % times: %', p_fn, i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------
ALTER TABLE genericstocktransfers ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'Transfer';
ALTER TABLE genericstocktransfers ADD COLUMN IF NOT EXISTS purchaseid integer;
ALTER TABLE genericstocktransfers ADD COLUMN IF NOT EXISTS purchaseitemid integer;
ALTER TABLE genericstocktransfers ADD COLUMN IF NOT EXISTS reassignmentid integer;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericstocktransfers_kind') THEN
        ALTER TABLE genericstocktransfers ADD CONSTRAINT ck_genericstocktransfers_kind CHECK (kind IN ('Transfer', 'PurchaseReassign'));
    END IF;
END $$;
CREATE INDEX IF NOT EXISTS ix_genericstocktransfers_purchase ON genericstocktransfers (farmid, purchaseid) WHERE purchaseid IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericpurchasereassignments (
    genericpurchasereassignmentid serial PRIMARY KEY,
    farmid        text    NOT NULL,
    purchaseid    integer NOT NULL,
    movestock     boolean NOT NULL,
    reason        text    NOT NULL,
    effectivedate timestamp NOT NULL,
    requestkey    text,
    createdby     text,
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericpurchasereassignments_purchase ON genericpurchasereassignments (farmid, purchaseid);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpurchasereassignments_key ON genericpurchasereassignments (farmid, requestkey) WHERE requestkey IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericpurchasereassignmentlines (
    genericpurchasereassignmentlineid serial PRIMARY KEY,
    genericpurchasereassignmentid integer NOT NULL REFERENCES genericpurchasereassignments (genericpurchasereassignmentid),
    farmid          text    NOT NULL,
    purchaseitemid  integer NOT NULL,
    productid       integer NOT NULL,
    fromallocation  jsonb   NOT NULL,     -- [{projectId|null, label, share}]
    toallocation    jsonb   NOT NULL,
    position        jsonb   NOT NULL,     -- the line's stock before the change
    moves           jsonb   NOT NULL DEFAULT '[]'::jsonb,
    movedquantity   numeric(18,6) NOT NULL DEFAULT 0,
    movedvalue      numeric(14,2) NOT NULL DEFAULT 0,
    moveddeferred   numeric(14,2) NOT NULL DEFAULT 0,
    note            text
);
CREATE INDEX IF NOT EXISTS ix_genericpurchasereassignmentlines_head ON genericpurchasereassignmentlines (genericpurchasereassignmentid);

-- ---------------------------------------------------------------------------
-- 2. The stock that came from one purchase line, and which of it may move
-- ---------------------------------------------------------------------------
-- Roots = the line's own stock-in layer(s). A movement from before 587 has no
-- line: it is the line only when the purchase has one line of that product.
-- Descendants = pieces split off later (splitfromlayerid). A layer (or piece)
-- moved by an ORDINARY transfer, and everything split from it, is not
-- eligible: that was a deliberate move by a user.
CREATE OR REPLACE FUNCTION public.fngenericpurchase_linelayers(p_farmid text, p_purchaseid integer, p_itemid integer)
 RETURNS TABLE (layerid integer, eligible boolean, transferid integer, transferkind text)
 LANGUAGE sql STABLE AS $$
    WITH RECURSIVE it AS (
        SELECT i.genericpurchaseitemid, i.genericproductid,
               (SELECT count(*) FROM genericpurchaseitems j
                WHERE j.genericpurchaseid = i.genericpurchaseid AND j.genericproductid = i.genericproductid) AS sameproduct
        FROM genericpurchaseitems i
        WHERE i.genericpurchaseid = p_purchaseid AND i.genericpurchaseitemid = p_itemid AND i.farmid = p_farmid
    ), root AS (
        SELECT l.genericcostlayerid, l.transferid
        FROM   genericcostlayers l
        JOIN   genericstockmovements m ON m.genericstockmovementid = l.sourcemovementid
        JOIN   it ON it.genericproductid = l.genericproductid
        WHERE  l.farmid = p_farmid AND l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid
          AND  l.splitfromlayerid IS NULL AND m.quantity > 0
          AND  (m.sourcelineid = p_itemid OR (m.sourcelineid IS NULL AND it.sameproduct = 1))
    ), tree (layerid, eligible, transferid) AS (
        SELECT r.genericcostlayerid,
               r.transferid IS NULL OR EXISTS (SELECT 1 FROM genericstocktransfers t
                                               WHERE t.genericstocktransferid = r.transferid AND t.kind = 'PurchaseReassign'),
               r.transferid
        FROM root r
        UNION ALL
        SELECT c.genericcostlayerid,
               tr.eligible AND (c.transferid IS NULL OR EXISTS (SELECT 1 FROM genericstocktransfers t
                                                                WHERE t.genericstocktransferid = c.transferid AND t.kind = 'PurchaseReassign')),
               c.transferid
        FROM genericcostlayers c JOIN tree tr ON c.splitfromlayerid = tr.layerid
    )
    SELECT tree.layerid, tree.eligible, tree.transferid, t.kind
    FROM tree LEFT JOIN genericstocktransfers t ON t.genericstocktransferid = tree.transferid;
$$;

-- The line's stock position: acquired, used (net of returns), still held
-- (eligible, per scope) and held elsewhere by ordinary transfers.
CREATE OR REPLACE FUNCTION public.fngenericpurchase_lineposition(p_farmid text, p_purchaseid integer, p_itemid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH ll AS (
        SELECT x.eligible, x.transferkind, l.* FROM public.fngenericpurchase_linelayers(p_farmid, p_purchaseid, p_itemid) x
        JOIN genericcostlayers l ON l.genericcostlayerid = x.layerid
    ), uses AS (
        SELECT u.* FROM ll CROSS JOIN LATERAL public.fngenericcost_layeruses(ll.genericcostlayerid) u
        WHERE u.category <> 'PurchaseReversal'
    ), byscope AS (
        SELECT ll.eligible, ll.scopekind, ll.genericprojectid, SUM(ll.remainingquantity) AS q, SUM(ll.remainingcost) AS v,
               SUM(ll.deferredremainingcost) AS d
        FROM ll WHERE ll.remainingquantity > 0.0000005 GROUP BY 1, 2, 3
    )
    SELECT jsonb_build_object(
        'traceable', EXISTS (SELECT 1 FROM ll),
        'acquired', COALESCE((SELECT SUM(originalquantity) FROM ll), 0),
        'acquiredValue', COALESCE((SELECT SUM(totalcost) FROM ll), 0),
        'used', COALESCE((SELECT SUM(u.quantity) FROM uses u), 0),
        'remaining', COALESCE((SELECT SUM(remainingquantity) FROM ll), 0),
        'eligible', COALESCE((SELECT SUM(q) FROM byscope WHERE eligible), 0),
        'eligibleValue', COALESCE((SELECT SUM(v) FROM byscope WHERE eligible), 0),
        'eligibleDeferred', COALESCE((SELECT SUM(d) FROM byscope WHERE eligible), 0),
        'heldElsewhere', COALESCE((SELECT SUM(q) FROM byscope WHERE NOT eligible), 0),
        'scopes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                       'eligible', b.eligible, 'scopeKind', b.scopekind, 'projectId', b.genericprojectid,
                       'scope', public.fngenericscope_label(p_farmid, b.scopekind, b.genericprojectid),
                       'quantity', b.q, 'acquisitionValue', b.v, 'deferredValue', b.d)
                       ORDER BY b.eligible DESC, public.fngenericscope_label(p_farmid, b.scopekind, b.genericprojectid))
                    FROM byscope b), '[]'::jsonb),
        'transfers', COALESCE((SELECT jsonb_agg(DISTINCT jsonb_build_object(
                       'transferId', t.genericstocktransferid, 'reference', public.fngenericstocktransfer_reference(t.genericstocktransferid),
                       'to', public.fngenericscope_label(t.farmid, t.toscopekind, t.toprojectid), 'quantity', t.quantity))
                    FROM ll JOIN genericstocktransfers t ON t.genericstocktransferid = ll.transferid
                    WHERE NOT ll.eligible AND t.kind = 'Transfer' AND t.status = 'Active'), '[]'::jsonb),
        'uses', COALESCE((SELECT jsonb_agg(jsonb_build_object('category', u.category, 'label', u.label, 'quantity', u.quantity))
                    FROM (SELECT u.category, u.label, SUM(u.quantity) AS quantity
                          FROM uses u GROUP BY 1, 2 HAVING SUM(u.quantity) > 0.0005) u), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- 3. Allocation changes made by the reassignment do not re-stamp layers on
--    their own (the reassignment moves exactly what is eligible, or nothing
--    when the user keeps the stock where it is). 587 body + one guard.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcost_restamppurchase(p_farmid text, p_purchaseid integer)
 RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_l record; v_s record; v_n integer := 0;
BEGIN
    IF COALESCE(current_setting('app.generic_purchase_reassign', true), '') = 'on' THEN RETURN 0; END IF;   -- 613
    FOR v_l IN
        SELECT l.genericcostlayerid, m AS mv
        FROM   genericcostlayers l
        JOIN   genericstockmovements m ON m.genericstockmovementid = l.sourcemovementid
        WHERE  l.farmid = p_farmid AND l.referencetype = 'Purchase' AND l.referenceid = p_purchaseid
          AND  l.remainingquantity >= l.originalquantity - 0.0000005
          AND  COALESCE(l.scopesource, 'Purchase') = 'Purchase'
          AND  NOT EXISTS (SELECT 1 FROM genericcostallocations a WHERE a.genericcostlayerid = l.genericcostlayerid)
        FOR UPDATE OF l
    LOOP
        SELECT * INTO v_s FROM public.fngenericcost_layerscope(v_l.mv);
        UPDATE genericcostlayers SET scopekind = v_s.scopekind, genericprojectid = v_s.projectid,
               originalscopekind = v_s.scopekind, originalprojectid = v_s.projectid, scopesource = 'Purchase'
        WHERE  genericcostlayerid = v_l.genericcostlayerid
          AND  (scopekind, genericprojectid) IS DISTINCT FROM (v_s.scopekind, v_s.projectid);
        IF FOUND THEN v_n := v_n + 1; END IF;
    END LOOP;
    RETURN v_n;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Helpers: a line's allocation as a list, and dividing stock by shares
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpurchase_lineallocation(p_farmid text, p_purchaseid integer, p_itemid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH a AS (
        SELECT a.genericprojectid, a.share, a.basis, a.enteredvalue FROM genericprojectallocations a
        WHERE a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = 'PurchaseLine'
          AND a.sourceid = p_purchaseid AND a.sourcelineid = p_itemid
    )
    SELECT COALESCE(jsonb_agg(x ORDER BY x->>'scope'), '[]'::jsonb) FROM (
        SELECT jsonb_build_object('scopeKind', 'Project', 'projectId', a.genericprojectid,
                                  'scope', public.fngenericscope_label(p_farmid, 'Project', a.genericprojectid),
                                  'share', a.share, 'quantity', CASE WHEN a.basis = 'Quantity' THEN a.enteredvalue END) AS x
        FROM a
        UNION ALL
        SELECT jsonb_build_object('scopeKind', 'General', 'projectId', NULL, 'scope', 'General',
                                  'share', 1 - COALESCE((SELECT SUM(share) FROM a), 0), 'quantity', NULL)
        WHERE 1 - COALESCE((SELECT SUM(share) FROM a), 0) > 0.000001) s;
$$;

CREATE OR REPLACE FUNCTION public.fngenericpurchase_allocationlabel(p_alloc jsonb)
 RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT COALESCE(string_agg(CASE WHEN (x->>'share')::numeric >= 0.999999 THEN x->>'scope'
                                    ELSE (x->>'scope') || ' (' || round((x->>'share')::numeric * 100, 1) || '%)' END, ', '), 'General')
    FROM jsonb_array_elements(p_alloc) x;
$$;

-- Divide p_qty between the targets in proportion to their share: whole units
-- when the quantity is whole (largest remainder), else to 0.001.
CREATE OR REPLACE FUNCTION public.fngenericpurchase_dividestock(p_qty numeric, p_targets jsonb)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_step numeric; v_res jsonb := '[]'::jsonb; v_left numeric; r record; v_tot numeric;
BEGIN
    v_step := CASE WHEN p_qty = trunc(p_qty) THEN 1 ELSE 0.001 END;
    SELECT SUM((x->>'share')::numeric) INTO v_tot FROM jsonb_array_elements(p_targets) x;
    IF COALESCE(v_tot, 0) <= 0 THEN RETURN '[]'::jsonb; END IF;
    IF to_regclass('pg_temp.t613_div') IS NULL THEN CREATE TEMP TABLE t613_div (ord integer, t jsonb, base numeric, frac numeric) ON COMMIT DROP; END IF;
    DELETE FROM t613_div;
    INSERT INTO t613_div
    SELECT o, x, floor(p_qty * (x->>'share')::numeric / v_tot / v_step) * v_step,
           p_qty * (x->>'share')::numeric / v_tot / v_step - floor(p_qty * (x->>'share')::numeric / v_tot / v_step)
    FROM jsonb_array_elements(p_targets) WITH ORDINALITY AS e(x, o);
    v_left := p_qty - (SELECT SUM(base) FROM t613_div);
    FOR r IN SELECT ord FROM t613_div ORDER BY frac DESC, ord LOOP
        EXIT WHEN v_left < v_step / 2;
        UPDATE t613_div SET base = base + v_step WHERE ord = r.ord;
        v_left := v_left - v_step;
    END LOOP;
    SELECT jsonb_agg(t || jsonb_build_object('quantity', base) ORDER BY ord) INTO v_res FROM t613_div WHERE base > 0;
    RETURN COALESCE(v_res, '[]'::jsonb);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Change the project of an approved purchase (preview or post)
-- ---------------------------------------------------------------------------
-- input: { lines: [{ lineId, splits: [{projectId, quantity|share}] (empty = General),
--                    stockSplit: [{projectId|null, quantity}] (optional) }],
--          moveStock (default true), reason, requestKey, expectedFingerprint }
CREATE OR REPLACE FUNCTION public.spgenericpurchase_projectchange(p_farmid text, p_purchaseid integer, p_input jsonb,
                                                                  p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_move   boolean := COALESCE((p_input->>'moveStock')::boolean, true);
    v_why    text    := NULLIF(btrim(p_input->>'reason'), '');
    v_key    text    := NULLIF(btrim(p_input->>'requestKey'), '');
    v_expfp  text    := NULLIF(btrim(p_input->>'expectedFingerprint'), '');
    pu       record;
    ln       jsonb;
    it       record;
    v_rid    integer;
    v_before jsonb;
    v_after  jsonb;
    v_pos    jsonb;
    v_tgt    jsonb;
    v_moves  jsonb;
    v_lines  jsonb := '[]'::jsonb;
    v_res    jsonb;
    v_elig   numeric;
    v_sum    numeric;
    v_src    record;
    v_dst    record;
    v_take   numeric;
    v_layers jsonb;
    v_need   numeric;
    v_l      record;
    v_t      jsonb;
    v_tid    integer;
    v_mq     numeric;
    v_mv     numeric;
    v_md     numeric;
    v_note   text;
    v_lineamt numeric;
    v_expensed numeric;
    v_ex     genericpurchasereassignments%ROWTYPE;
    v_seen   integer[] := '{}';
BEGIN
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT * INTO v_ex FROM genericpurchasereassignments WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN
            RETURN public.fngenericpurchase_reassignment(p_farmid, v_ex.genericpurchasereassignmentid)
                   || jsonb_build_object('duplicate', true, 'preview', false);
        END IF;
    END IF;

    SELECT p.* INTO pu FROM genericpurchases p
    WHERE p.genericpurchaseid = p_purchaseid AND p.farmid = p_farmid AND NOT COALESCE(p.isdeleted, false) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF pu.status <> 'Approved' OR pu.purchasereversalid IS NOT NULL THEN
        RAISE EXCEPTION 'Only an approved purchase that is not reversed can change project here (this one is %).',
            CASE WHEN pu.purchasereversalid IS NOT NULL THEN 'reversed' ELSE lower(pu.status) END USING ERRCODE = 'P0001';
    END IF;
    PERFORM public.fngenericproject_assertenabled(p_farmid);
    IF v_why IS NULL OR length(v_why) < 3 THEN RAISE EXCEPTION 'Give a reason for the change (kept in the history).' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_typeof(p_input->'lines') <> 'array' OR jsonb_array_length(p_input->'lines') = 0 THEN
        RAISE EXCEPTION 'Choose at least one purchase line to change.' USING ERRCODE = 'P0001';
    END IF;

    PERFORM set_config('app.generic_purchase_reassign', 'on', true);
    BEGIN
        INSERT INTO genericpurchasereassignments (farmid, purchaseid, movestock, reason, effectivedate, requestkey, createdby)
        VALUES (p_farmid, p_purchaseid, v_move, v_why, (now() at time zone 'utc'), CASE WHEN p_preview THEN NULL ELSE v_key END, p_by)
        RETURNING genericpurchasereassignmentid INTO v_rid;

        FOR ln IN SELECT * FROM jsonb_array_elements(p_input->'lines') LOOP
            SELECT i.*, pr.productname, COALESCE(pr.trackinventory, true) AS track,
                   COALESCE(NULLIF(btrim(pr.unitofmeasure), ''), 'units') AS unit
            INTO it FROM genericpurchaseitems i LEFT JOIN genericproducts pr ON pr.genericproductid = i.genericproductid
            WHERE i.genericpurchaseid = p_purchaseid AND i.genericpurchaseitemid = NULLIF(ln->>'lineId', '')::integer;
            IF NOT FOUND THEN RAISE EXCEPTION 'Line % is not on this purchase.', ln->>'lineId' USING ERRCODE = 'P0001'; END IF;
            IF it.genericpurchaseitemid = ANY (v_seen) THEN
                RAISE EXCEPTION 'The same purchase line is listed twice.' USING ERRCODE = 'P0001';
            END IF;
            v_seen := v_seen || it.genericpurchaseitemid;
            PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || p_farmid || ':' || it.genericproductid));

            v_before := public.fngenericpurchase_lineallocation(p_farmid, p_purchaseid, it.genericpurchaseitemid);
            v_pos    := public.fngenericpurchase_lineposition(p_farmid, p_purchaseid, it.genericpurchaseitemid);

            -- a quantity split must not claim more units than the line has
            SELECT SUM(NULLIF(s->>'quantity', '')::numeric) INTO v_sum FROM jsonb_array_elements(COALESCE(ln->'splits', '[]'::jsonb)) s;
            IF v_sum IS NOT NULL AND v_sum > it.quantity + 0.0005 THEN
                RAISE EXCEPTION '%: the projects'' quantities (%) are more than the line''s % %.', COALESCE(it.productname, it.description),
                    trim(to_char(v_sum, 'FM999999990.###')), trim(to_char(it.quantity, 'FM999999990.###')), it.unit USING ERRCODE = 'P0001';
            END IF;

            -- the money side: the existing allocation (history, expense and supplier attribution follow it)
            PERFORM public.spgenericproject_allocate(p_farmid, 'PurchaseLine', p_purchaseid, it.genericpurchaseitemid,
                                                     COALESCE(ln->'splits', '[]'::jsonb), v_why, p_by);
            v_after := public.fngenericpurchase_lineallocation(p_farmid, p_purchaseid, it.genericpurchaseitemid);

            v_moves := '[]'::jsonb; v_mq := 0; v_mv := 0; v_md := 0; v_note := NULL;
            v_elig := (v_pos->>'eligible')::numeric;
            IF NOT it.track OR it.genericproductid IS NULL THEN
                v_note := 'Not a stock item: only the project attribution changes.';
            ELSIF NOT (v_pos->>'traceable')::boolean THEN
                v_note := 'The stock from this line cannot be told apart from the purchase''s other lines of the same item, so it was not moved. Use Transfer stock if it should move.';
            ELSIF NOT v_move THEN
                v_note := 'Stock kept where it is (chosen): the purchase attribution changed, current stock ownership did not.';
            ELSIF v_elig <= 0.0000005 THEN
                v_note := 'Nothing from this line is left to move.';
            ELSE
                -- target quantity per destination scope
                IF jsonb_typeof(ln->'stockSplit') = 'array' AND jsonb_array_length(ln->'stockSplit') > 0 THEN
                    SELECT jsonb_agg(jsonb_build_object(
                               'scopeKind', CASE WHEN NULLIF(s->>'projectId', '') IS NULL THEN 'General' ELSE 'Project' END,
                               'projectId', NULLIF(s->>'projectId', '')::integer,
                               'quantity', COALESCE(NULLIF(s->>'quantity', '')::numeric, 0)))
                    INTO v_tgt FROM jsonb_array_elements(ln->'stockSplit') s WHERE COALESCE(NULLIF(s->>'quantity', '')::numeric, 0) > 0;
                    IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_tgt) t
                               WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_after) a
                                                 WHERE a->>'scopeKind' = t->>'scopeKind'
                                                   AND (a->>'projectId') IS NOT DISTINCT FROM (t->>'projectId'))) THEN
                        RAISE EXCEPTION '%: stock can only go to the projects (or General) the line now belongs to.',
                            COALESCE(it.productname, it.description) USING ERRCODE = 'P0001';
                    END IF;
                    SELECT COALESCE(SUM((t->>'quantity')::numeric), 0) INTO v_sum FROM jsonb_array_elements(v_tgt) t;
                    IF abs(v_sum - v_elig) > 0.0005 THEN
                        RAISE EXCEPTION '%: the stock divided between projects (%) must add up to what is left of this line (% %).',
                            COALESCE(it.productname, it.description), trim(to_char(v_sum, 'FM999999990.###')),
                            trim(to_char(v_elig, 'FM999999990.###')), it.unit USING ERRCODE = 'P0001';
                    END IF;
                ELSE
                    v_tgt := public.fngenericpurchase_dividestock(v_elig, v_after);
                END IF;

                -- move from every scope holding more than its target to those holding less,
                -- taking only this line's eligible layers
                IF to_regclass('pg_temp.t613_pos') IS NULL THEN CREATE TEMP TABLE t613_pos (scopekind text, projectid integer, have numeric, want numeric) ON COMMIT DROP; END IF;
                DELETE FROM t613_pos;
                INSERT INTO t613_pos
                SELECT (s->>'scopeKind'), NULLIF(s->>'projectId', '')::integer, (s->>'quantity')::numeric, 0
                FROM jsonb_array_elements(v_pos->'scopes') s WHERE (s->>'eligible')::boolean;
                FOR v_t IN SELECT * FROM jsonb_array_elements(v_tgt) LOOP
                    UPDATE t613_pos SET want = want + (v_t->>'quantity')::numeric
                    WHERE scopekind = v_t->>'scopeKind' AND projectid IS NOT DISTINCT FROM NULLIF(v_t->>'projectId', '')::integer;
                    IF NOT FOUND THEN
                        INSERT INTO t613_pos VALUES (v_t->>'scopeKind', NULLIF(v_t->>'projectId', '')::integer, 0, (v_t->>'quantity')::numeric);
                    END IF;
                END LOOP;

                FOR v_src IN SELECT * FROM t613_pos WHERE have > want + 0.0000005 ORDER BY scopekind, projectid LOOP
                    FOR v_dst IN SELECT * FROM t613_pos WHERE want > have + 0.0000005 ORDER BY scopekind, projectid LOOP
                        SELECT have - want INTO v_need FROM t613_pos
                        WHERE scopekind = v_src.scopekind AND projectid IS NOT DISTINCT FROM v_src.projectid;
                        EXIT WHEN v_need <= 0.0000005;
                        SELECT LEAST(v_need, want - have) INTO v_take FROM t613_pos
                        WHERE scopekind = v_dst.scopekind AND projectid IS NOT DISTINCT FROM v_dst.projectid;
                        CONTINUE WHEN v_take <= 0.0000005;

                        -- the exact layers: this line's eligible stock in the source scope
                        v_layers := '[]'::jsonb; v_need := v_take;
                        FOR v_l IN
                            SELECT l.genericcostlayerid, l.remainingquantity
                            FROM public.fngenericpurchase_linelayers(p_farmid, p_purchaseid, it.genericpurchaseitemid) x
                            JOIN genericcostlayers l ON l.genericcostlayerid = x.layerid
                            WHERE x.eligible AND l.remainingquantity > 0.0000005
                              AND l.scopekind = v_src.scopekind AND l.genericprojectid IS NOT DISTINCT FROM v_src.projectid
                            ORDER BY l.genericcostlayerid
                        LOOP
                            EXIT WHEN v_need <= 0.0000005;
                            v_layers := v_layers || jsonb_build_object('layerId', v_l.genericcostlayerid,
                                                                       'quantity', LEAST(v_need, v_l.remainingquantity));
                            v_need := v_need - LEAST(v_need, v_l.remainingquantity);
                        END LOOP;

                        v_res := public.spgenericstocktransfer_post(p_farmid, jsonb_build_object(
                                    'productId', it.genericproductid,
                                    'from', jsonb_build_object('kind', v_src.scopekind, 'projectId', v_src.projectid),
                                    'to', jsonb_build_object('kind', v_dst.scopekind, 'projectId', v_dst.projectid),
                                    'quantity', v_take - v_need, 'reason', v_why,
                                    'sourceLayers', v_layers, 'moveExpensedCost', false), p_by, false);
                        v_tid := (v_res->>'transferId')::integer;
                        UPDATE genericstocktransfers SET kind = 'PurchaseReassign', purchaseid = p_purchaseid,
                               purchaseitemid = it.genericpurchaseitemid, reassignmentid = v_rid
                        WHERE genericstocktransferid = v_tid;
                        UPDATE genericstockmovements
                        SET reason = left('Purchase project reassignment (Purchase #' || p_purchaseid || ', '
                                          || COALESCE(it.productname, it.description, 'line') || '): '
                                          || public.fngenericscope_label(p_farmid, v_src.scopekind, v_src.projectid) || ' -> '
                                          || public.fngenericscope_label(p_farmid, v_dst.scopekind, v_dst.projectid) || ': ' || v_why, 400)
                        WHERE genericstockmovementid = (v_res->>'movementId')::integer;
                        -- a piece keeps the purchase's ORIGINAL acquisition scope
                        UPDATE genericcostlayers c SET originalscopekind = p.originalscopekind, originalprojectid = p.originalprojectid,
                                                       scopesource = 'PurchaseReassign'
                        FROM genericstocktransferlines x JOIN genericcostlayers p ON p.genericcostlayerid = x.sourcelayerid
                        WHERE x.genericstocktransferid = v_tid AND NOT x.wholelayer AND c.genericcostlayerid = x.newlayerid;
                        UPDATE genericcostlayers c SET scopesource = 'PurchaseReassign'
                        FROM genericstocktransferlines x
                        WHERE x.genericstocktransferid = v_tid AND x.wholelayer AND c.genericcostlayerid = x.newlayerid;

                        v_res := public.fngenericstocktransfer_detail(p_farmid, v_tid);
                        v_moves := v_moves || jsonb_build_object(
                            'transferId', v_tid, 'reference', v_res->>'reference', 'movementId', (v_res->>'movementId')::integer,
                            'from', v_res->>'fromScope', 'to', v_res->>'toScope', 'quantity', (v_res->>'quantity')::numeric,
                            'acquisitionValue', (v_res->>'acquisitionValue')::numeric, 'deferredValue', (v_res->>'deferredValue')::numeric,
                            'alreadyExpensed', (v_res->>'alreadyExpensed')::numeric);
                        v_mq := v_mq + (v_res->>'quantity')::numeric;
                        v_mv := v_mv + (v_res->>'acquisitionValue')::numeric;
                        v_md := v_md + (v_res->>'deferredValue')::numeric;
                        UPDATE t613_pos SET have = have - (v_res->>'quantity')::numeric
                        WHERE scopekind = v_src.scopekind AND projectid IS NOT DISTINCT FROM v_src.projectid;
                        UPDATE t613_pos SET have = have + (v_res->>'quantity')::numeric
                        WHERE scopekind = v_dst.scopekind AND projectid IS NOT DISTINCT FROM v_dst.projectid;
                    END LOOP;
                END LOOP;
                IF v_mq <= 0.0000005 THEN v_note := 'The stock left from this line is already where the new attribution puts it.'; END IF;
            END IF;

            v_lineamt := COALESCE(it.linetotal, it.quantity * it.unitcost);
            -- what of this line the purchase already expensed (moves with the allocation, never twice)
            SELECT COALESCE(SUM(l.totalcost - COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost)), 0) INTO v_expensed
            FROM public.fngenericpurchase_linelayers(p_farmid, p_purchaseid, it.genericpurchaseitemid) x
            JOIN genericcostlayers l ON l.genericcostlayerid = x.layerid;

            INSERT INTO genericpurchasereassignmentlines (genericpurchasereassignmentid, farmid, purchaseitemid, productid, fromallocation,
                                                          toallocation, position, moves, movedquantity, movedvalue, moveddeferred, note)
            VALUES (v_rid, p_farmid, it.genericpurchaseitemid, COALESCE(it.genericproductid, 0), v_before, v_after, v_pos, v_moves,
                    v_mq, v_mv, v_md, v_note);
        END LOOP;

        v_res := public.fngenericpurchase_reassignment(p_farmid, v_rid);
        IF p_preview THEN RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW'; END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        PERFORM set_config('app.generic_purchase_reassign', '', true);
        RETURN v_res || jsonb_build_object('preview', true, 'reassignmentId', NULL);
    END;
    PERFORM set_config('app.generic_purchase_reassign', '', true);

    IF v_expfp IS NOT NULL AND v_expfp IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The purchase''s stock or projects changed since the preview. Review the new impact and save again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $$;

-- ---------------------------------------------------------------------------
-- 6. One reassignment: lines, before / after, stock moved, money that follows
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpurchase_reassignment(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'reassignmentId', r.genericpurchasereassignmentid, 'purchaseId', r.purchaseid,
        'moveStock', r.movestock, 'reason', r.reason, 'effectiveDate', r.effectivedate,
        'createdBy', COALESCE(public.fngeneric_username(r.createdby), r.createdby), 'createdAt', r.createdat,
        'purchaseTotal', pu.totalamount, 'purchasePaid', pu.amountpaid, 'purchaseBalance', pu.balance,
        'cashImpact', 0, 'companyStockChange', 0, 'companyValueChange', 0, 'companyExpenseChange', 0, 'supplierBalanceChange', 0,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'lineId', x.purchaseitemid, 'productId', x.productid,
                     'product', COALESCE(p.productname, i.description, 'Line #' || x.purchaseitemid),
                     'unit', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
                     'lineQuantity', i.quantity, 'purchaseUnit', i.purchaseunit,
                     'lineAmount', COALESCE(i.linetotal, i.quantity * i.unitcost),
                     -- the line's part of the supplier invoice, paid and owed (payments follow the lines)
                     'linePaid', CASE WHEN COALESCE(pu.totalamount, 0) = 0 THEN 0
                                      ELSE round(pu.amountpaid * COALESCE(i.linetotal, i.quantity * i.unitcost) / pu.totalamount, 2) END,
                     'lineOwed', CASE WHEN COALESCE(pu.totalamount, 0) = 0 THEN 0
                                      ELSE round(pu.balance * COALESCE(i.linetotal, i.quantity * i.unitcost) / pu.totalamount, 2) END,
                     'recognitionPolicy', (SELECT CASE WHEN count(DISTINCT COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy)) > 1 THEN 'MIXED'
                                                       ELSE min(COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy)) END
                                           FROM public.fngenericpurchase_linelayers(r.farmid, r.purchaseid, x.purchaseitemid) y
                                           JOIN genericcostlayers l ON l.genericcostlayerid = y.layerid),
                     'expensedAtPurchase', COALESCE((SELECT SUM(l.totalcost - COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost))
                                           FROM public.fngenericpurchase_linelayers(r.farmid, r.purchaseid, x.purchaseitemid) y
                                           JOIN genericcostlayers l ON l.genericcostlayerid = y.layerid), 0),
                     'from', x.fromallocation, 'to', x.toallocation,
                     'fromLabel', public.fngenericpurchase_allocationlabel(x.fromallocation),
                     'toLabel', public.fngenericpurchase_allocationlabel(x.toallocation),
                     'position', x.position, 'moves', x.moves,
                     'movedQuantity', x.movedquantity, 'movedValue', x.movedvalue, 'movedDeferred', x.moveddeferred,
                     'note', x.note)
                     ORDER BY x.genericpurchasereassignmentlineid)
                   FROM genericpurchasereassignmentlines x
                   LEFT JOIN genericpurchaseitems i ON i.genericpurchaseitemid = x.purchaseitemid
                   LEFT JOIN genericproducts p ON p.genericproductid = x.productid
                   WHERE x.genericpurchasereassignmentid = r.genericpurchasereassignmentid), '[]'::jsonb),
        'fingerprint', md5(COALESCE((SELECT string_agg(concat_ws('|', x.purchaseitemid, x.toallocation::text, x.movedquantity, x.movedvalue,
                                                                 x.moveddeferred, x.position->>'eligible', x.position->>'used'), ';'
                                                       ORDER BY x.genericpurchasereassignmentlineid)
                                     FROM genericpurchasereassignmentlines x
                                     WHERE x.genericpurchasereassignmentid = r.genericpurchasereassignmentid), '')))
    FROM genericpurchasereassignments r
    JOIN genericpurchases pu ON pu.genericpurchaseid = r.purchaseid
    WHERE r.farmid = p_farmid AND r.genericpurchasereassignmentid = p_id;
$$;

-- Every reassignment of a purchase (History) plus each line's current position.
CREATE OR REPLACE FUNCTION public.spgenericpurchase_reassignments(p_farmid text, p_purchaseid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'purchaseId', p_purchaseid,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'lineId', i.genericpurchaseitemid, 'productId', i.genericproductid,
                     'product', COALESCE(p.productname, i.description, 'Line #' || i.genericpurchaseitemid),
                     'unit', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
                     'quantity', i.quantity, 'purchaseUnit', i.purchaseunit,
                     'amount', COALESCE(i.linetotal, i.quantity * i.unitcost),
                     'tracksStock', i.genericproductid IS NOT NULL AND COALESCE(p.trackinventory, true),
                     'allocation', public.fngenericpurchase_lineallocation(p_farmid, p_purchaseid, i.genericpurchaseitemid),
                     'position', public.fngenericpurchase_lineposition(p_farmid, p_purchaseid, i.genericpurchaseitemid))
                     ORDER BY i.genericpurchaseitemid)
                   FROM genericpurchaseitems i LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
                   WHERE i.genericpurchaseid = p_purchaseid AND i.farmid = p_farmid), '[]'::jsonb),
        'history', COALESCE((SELECT jsonb_agg(public.fngenericpurchase_reassignment(p_farmid, r.genericpurchasereassignmentid)
                                              ORDER BY r.createdat DESC, r.genericpurchasereassignmentid DESC)
                             FROM genericpurchasereassignments r WHERE r.farmid = p_farmid AND r.purchaseid = p_purchaseid), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- 7. A reassignment transfer is undone by changing the purchase back, and the
--    transfer detail says what it was.
-- ---------------------------------------------------------------------------
SELECT pg_temp.p613_patch('public.fngenericstocktransfer_reversalstate(text, integer)'::regprocedure, ARRAY[
    'FROM t WHERE t.status = ''Reversed''',
    'FROM t WHERE t.status = ''Reversed''
        UNION ALL
        SELECT jsonb_build_object(''code'', ''PurchaseReassign'', ''message'',
               ''This stock moved because Purchase #'' || t.purchaseid || '' changed project. To move it back, change the purchase''''s project back (Inventory & Supply Purchases > Purchases > Project).'')
        FROM t WHERE t.kind = ''PurchaseReassign'' AND t.status = ''Active'''
]);

SELECT pg_temp.p613_patch('public.fngenericstocktransfer_detail(text, integer)'::regprocedure, ARRAY[
    '''status'', t.status,',
    '''status'', t.status, ''kind'', t.kind, ''purchaseId'', t.purchaseid, ''purchaseItemId'', t.purchaseitemid, ''reassignmentId'', t.reassignmentid,'
]);

-- ---------------------------------------------------------------------------
-- 8. Reversing the purchase: reassigned pieces are part of it (retired with
--    it); only ORDINARY transfers block, at any depth. (589 body + lineage)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcost_retire(p_m genericstockmovements, p_qty numeric, p_productionno integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_left numeric := p_qty;
    v_l    genericcostlayers%ROWTYPE;
    v_take numeric;
    v_cost numeric;
    v_def  numeric;
    v_refs text;
BEGIN
    -- 589/613: part of this stock was transferred to another scope by a user
    WITH RECURSIVE root AS (
        SELECT s.genericcostlayerid
        FROM   genericcostlayers s
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = s.sourcemovementid
        WHERE  s.farmid = p_m.farmid AND s.genericproductid = p_m.genericproductid AND sm.quantity > 0
          AND  s.splitfromlayerid IS NULL
          AND  ((p_productionno IS NOT NULL AND sm.movementtype = 'Production' AND sm.reason = 'Production record #' || p_productionno)
             OR (p_productionno IS NULL AND s.referencetype = p_m.referencetype AND s.referenceid = p_m.referenceid))
    ), tree AS (
        SELECT genericcostlayerid FROM root
        UNION ALL
        SELECT c.genericcostlayerid FROM genericcostlayers c JOIN tree t ON c.splitfromlayerid = t.genericcostlayerid
    )
    SELECT string_agg(DISTINCT public.fngenericstocktransfer_reference(tr.genericstocktransferid) || ' ('
                      || public.fngenericscope_label(tr.farmid, tr.toscopekind, tr.toprojectid) || ')', ', ')
    INTO   v_refs
    FROM   tree JOIN genericcostlayers x ON x.genericcostlayerid = tree.genericcostlayerid
    JOIN   genericstocktransfers tr ON tr.genericstocktransferid = x.transferid AND tr.status = 'Active' AND tr.kind = 'Transfer';
    IF v_refs IS NOT NULL THEN
        RAISE EXCEPTION 'TransferredStock: Part of this stock was transferred to another project by %. Reverse that transfer first.', v_refs
            USING ERRCODE = 'P0001';
    END IF;

    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  (sm.quantity > 0
                OR EXISTS (SELECT 1 FROM genericstocktransfers tr
                           WHERE tr.genericstocktransferid = l.transferid AND tr.kind = 'PurchaseReassign'))   -- 613: reassigned piece
          AND  ((p_productionno IS NOT NULL AND sm.movementtype = 'Production'
                 AND sm.reason = 'Production record #' || p_productionno)
             OR (p_productionno IS NULL AND l.referencetype = p_m.referencetype AND l.referenceid = p_m.referenceid))
        ORDER  BY l.genericcostlayerid
        FOR UPDATE OF l
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_take := LEAST(v_left, v_l.remainingquantity);
        v_cost := CASE WHEN v_take >= v_l.remainingquantity - 0.0000005 THEN v_l.remainingcost
                       ELSE ROUND(v_take * v_l.unitcost, 2) END;
        v_def  := public.fngenericcost_deferredshare(v_l, v_take);
        UPDATE genericcostlayers l
        SET    remainingquantity     = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingquantity - v_take END,
               remainingcost         = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.remainingcost - v_cost END,
               deferredremainingcost = CASE WHEN v_take >= l.remainingquantity - 0.0000005 THEN 0 ELSE l.deferredremainingcost - v_def END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Retire', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, 0, NULL, true);
        v_left := v_left - v_take;
    END LOOP;
    RETURN GREATEST(v_left, 0);
END $function$;

-- ---------------------------------------------------------------------------
-- 8b. 608 keeps a stock line in ONE scope. The approved-purchase project change
--     (user decision 2026-12-08) may split a purchase line by quantity: the
--     rule is skipped only inside spgenericpurchase_projectchange (same flag
--     as the restamp guard). Sale lines and new purchases keep the rule.
-- ---------------------------------------------------------------------------
DO $p$
BEGIN
    IF position('StockLineSplit' IN pg_get_functiondef('public.spgenericproject_allocate(text, text, integer, integer, jsonb, text, text)'::regprocedure)) > 0 THEN
        PERFORM pg_temp.p613_patch('public.spgenericproject_allocate(text, text, integer, integer, jsonb, text, text)'::regprocedure, ARRAY[
            'IF p_sourcetype IN (''SaleLine'', ''PurchaseLine'')
       AND (jsonb_array_length(v_new) > 1',
            'IF p_sourcetype IN (''SaleLine'', ''PurchaseLine'')
       AND NOT (p_sourcetype = ''PurchaseLine'' AND COALESCE(current_setting(''app.generic_purchase_reassign'', true), '''') = ''on'')   -- 613
       AND (jsonb_array_length(v_new) > 1'
        ]);
    END IF;
END $p$;

-- ---------------------------------------------------------------------------
-- 9. Inventory Details (read-only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericstock_inventorydetails(p_farmid text, p_productid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH p AS (
        SELECT * FROM genericproducts WHERE farmid = p_farmid AND genericproductid = p_productid AND NOT COALESCE(isdeleted, false)
    ), lay AS (
        SELECT l.*,
               -- the purchase line this stock came from (follow pieces to their root)
               (WITH RECURSIVE up AS (
                    SELECT l.genericcostlayerid AS id, l.splitfromlayerid AS parent, l.sourcemovementid AS mv
                    UNION ALL
                    SELECT u2.genericcostlayerid, u2.splitfromlayerid, u2.sourcemovementid
                    FROM genericcostlayers u2 JOIN up ON u2.genericcostlayerid = up.parent)
                SELECT m.sourcelineid FROM up JOIN genericstockmovements m ON m.genericstockmovementid = up.mv
                WHERE up.parent IS NULL LIMIT 1) AS purchaselineid
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0.0000005
    )
    SELECT jsonb_build_object(
        'productId', p.genericproductid, 'productName', p.productname, 'sku', p.sku,
        'unit', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
        'tracksStock', COALESCE(p.trackinventory, true),
        'minimumStockAlert', p.minimumstockalert,
        'costingMethod', public.fngenericcost_method(p_farmid, p.genericproductid),
        'companyStock', COALESCE(p.currentstock, 0),
        'onLayers', COALESCE((SELECT SUM(remainingquantity) FROM lay), 0),
        'notOnLayers', COALESCE(p.currentstock, 0) - COALESCE((SELECT SUM(remainingquantity) FROM lay), 0),
        'acquisitionValue', COALESCE((SELECT SUM(remainingcost) FROM lay), 0),
        'deferredValue', COALESCE((SELECT SUM(deferredremainingcost) FROM lay), 0),
        'projectsHolding', (SELECT count(DISTINCT genericprojectid) FROM lay WHERE scopekind = 'Project'),
        'general', COALESCE((SELECT SUM(remainingquantity) FROM lay WHERE scopekind = 'General'), 0),
        'unassigned', COALESCE((SELECT SUM(remainingquantity) FROM lay WHERE scopekind = 'Unassigned'), 0),
        'scopes', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'scopeKind', s.k, 'projectId', s.p, 'scope', public.fngenericscope_label(p_farmid, s.k, s.p),
                     'quantity', s.q, 'acquisitionValue', s.v, 'deferredValue', s.d, 'alreadyExpensed', s.v - s.d, 'sources', s.n)
                     ORDER BY CASE s.k WHEN 'Project' THEN 1 WHEN 'General' THEN 2 ELSE 3 END,
                              public.fngenericscope_label(p_farmid, s.k, s.p))
                   FROM (SELECT scopekind AS k, genericprojectid AS p, SUM(remainingquantity) AS q, SUM(remainingcost) AS v,
                                SUM(deferredremainingcost) AS d, count(*) AS n FROM lay GROUP BY 1, 2) s), '[]'::jsonb),
        'sources', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'layerId', l.genericcostlayerid,
                     'source', public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL),
                     'referenceType', l.referencetype, 'referenceId', l.referenceid,
                     'purchaseId', CASE WHEN l.referencetype = 'Purchase' THEN l.referenceid END,
                     'purchaseLineId', CASE WHEN l.referencetype = 'Purchase' THEN l.purchaselineid END,
                     'supplier', (SELECT s.suppliername FROM genericsuppliers s WHERE s.genericsupplierid = l.supplierid),
                     'acquired', l.acquisitiondate,
                     'scopeKind', l.scopekind, 'projectId', l.genericprojectid,
                     'scope', public.fngenericscope_label(p_farmid, l.scopekind, l.genericprojectid),
                     'originalScope', public.fngenericscope_label(p_farmid, l.originalscopekind, l.originalprojectid),
                     'original', l.originalquantity, 'remaining', l.remainingquantity,
                     'unitCost', l.unitcost, 'remainingCost', l.remainingcost, 'deferredRemaining', l.deferredremainingcost,
                     'recognitionPolicy', COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy),
                     'costStatus', CASE WHEN COALESCE(l.needsvaluation, false) THEN 'Estimated' ELSE 'Actual' END,
                     'costSource', l.costsource,
                     'arrivedBy', CASE WHEN t.kind = 'PurchaseReassign' THEN 'PurchaseReassign'
                                       WHEN t.genericstocktransferid IS NOT NULL THEN 'Transfer' END,
                     'transferId', l.transferid,
                     'transferReference', CASE WHEN l.transferid IS NOT NULL THEN public.fngenericstocktransfer_reference(l.transferid) END,
                     'transferredFrom', public.fngenericscope_label(p_farmid, t.fromscopekind, t.fromprojectid))
                     ORDER BY l.acquisitiondate, l.genericcostlayerid)
                   FROM lay l LEFT JOIN genericstocktransfers t ON t.genericstocktransferid = l.transferid), '[]'::jsonb))
    FROM p;
$$;
