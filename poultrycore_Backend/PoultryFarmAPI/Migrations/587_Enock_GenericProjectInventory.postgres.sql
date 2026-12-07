-- =============================================================================
-- 587: Generic project-aware inventory (round 1: inventory + losses).
--
-- Root cause: a cost layer (555) had no project, so a product's stock was one
-- company-wide pool. FIFO/LIFO/HIFO could take Contract 2's laptops for a
-- Contract 1 loss, and every stock-loss expense row (559/574) was General in
-- the project P&L (560 says so explicitly).
--
-- Now every cost layer carries its FINANCIAL SCOPE:
--   General     -- intentionally company stock
--   Project     -- belongs to genericprojectid
--   Unassigned  -- history whose owner is not known: never silently General
-- plus the ORIGINAL acquisition scope (kept when a later correction changes the
-- current one). A product stays ONE catalog row; only stock carries a scope.
--
--   * a purchase layer takes its purchase LINE's project (483 allocation, share
--     1 = that project, no allocation = General, a split line = Unassigned);
--     the movement now records which line made it (sourcelineid), and a
--     project attached after approval (same request) re-stamps the untouched
--     layer;
--   * opening inventory / Add inventory say who the stock belongs to (or a
--     split into several scopes, one movement per scope);
--   * other stock-ins: General when the company has no projects, else
--     Unassigned;
--   * every allocation (draw) snapshots the scope it consumed, so history is
--     never re-derived from today's layers;
--   * Remove inventory takes stock from: All projects (costing method across
--     every scope), General, one project, or Unassigned. A scope short of its
--     own stock is REFUSED (user decision 2026-12-07); sales and internal use
--     are not scoped yet (next round) and take company-wide stock as before.
--
-- Loss expenses: ONE expense row per affected scope (genericexpenses.
-- costscopekey 'G' / 'U' / 'P:<id>'), never one combined row, never one per
-- layer. A project row carries that project in the project P&L, Expenses
-- labels and filters. Reversal offsets are per scope too. A legacy single row
-- whose stock turns out to span scopes is superseded (cancelled with a note)
-- by per-scope rows: the company total does not change.
--
-- Correction: spgenericcostlayer_reassign moves a layer's REMAINING stock to
-- the right scope (Unassigned -> General/project, or an untouched layer
-- entered under the wrong scope). History in genericcostlayerscopechanges.
-- It is not a transfer (next round): it never moves stock between scopes that
-- were both right.
--
-- Generic only. No cash, purchase, sale, supplier or customer figure changes.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------
ALTER TABLE genericcostlayers
    ADD COLUMN IF NOT EXISTS scopekind         text,
    ADD COLUMN IF NOT EXISTS genericprojectid  integer,
    ADD COLUMN IF NOT EXISTS originalscopekind text,
    ADD COLUMN IF NOT EXISTS originalprojectid integer,
    ADD COLUMN IF NOT EXISTS scopesource       text;

ALTER TABLE genericcostallocations
    ADD COLUMN IF NOT EXISTS scopekind        text,
    ADD COLUMN IF NOT EXISTS genericprojectid integer;

ALTER TABLE genericstockmovements
    ADD COLUMN IF NOT EXISTS sourcelineid     integer,
    ADD COLUMN IF NOT EXISTS consumescopekind text,
    ADD COLUMN IF NOT EXISTS consumeprojectid integer;

ALTER TABLE genericstockadjustments
    ADD COLUMN IF NOT EXISTS scopekind        text,
    ADD COLUMN IF NOT EXISTS genericprojectid integer,
    ADD COLUMN IF NOT EXISTS splitgroupkey    text;

ALTER TABLE genericexpenses
    ADD COLUMN IF NOT EXISTS costscopekey text;

CREATE TABLE IF NOT EXISTS genericcostlayerscopechanges (
    genericcostlayerscopechangeid serial PRIMARY KEY,
    farmid           text    NOT NULL,
    genericcostlayerid integer NOT NULL REFERENCES genericcostlayers (genericcostlayerid),
    fromscopekind    text    NOT NULL,
    fromprojectid    integer,
    toscopekind      text    NOT NULL,
    toprojectid      integer,
    quantity         numeric(18,6) NOT NULL,
    value            numeric(14,2) NOT NULL,
    reason           text    NOT NULL,
    changedby        text,
    changedat        timestamp NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericcostlayerscopechanges_layer ON genericcostlayerscopechanges (genericcostlayerid);

CREATE INDEX IF NOT EXISTS ix_genericcostlayers_scope
    ON genericcostlayers (farmid, genericproductid, scopekind, genericprojectid) WHERE remainingquantity > 0;

-- one automatic row per (source, scope), not per source
DROP INDEX IF EXISTS ux_genericexpenses_farmsource_active;
CREATE UNIQUE INDEX ux_genericexpenses_farmsource_active
    ON genericexpenses (farmid, sourcetype, sourceid, COALESCE(costscopekey, ''))
    WHERE sourcetype IS NOT NULL AND isdeleted = FALSE;

-- ---------------------------------------------------------------------------
-- 2. Scope helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericscope_key(p_kind text, p_projectid integer)
 RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE p_kind WHEN 'Project' THEN 'P:' || p_projectid WHEN 'General' THEN 'G' WHEN 'Unassigned' THEN 'U' END;
$$;

CREATE OR REPLACE FUNCTION public.fngenericscope_label(p_farmid text, p_kind text, p_projectid integer)
 RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE p_kind
        WHEN 'General' THEN 'General'
        WHEN 'Unassigned' THEN 'Unassigned'
        WHEN 'Project' THEN COALESCE((SELECT p.name FROM genericprojects p
                                      WHERE p.genericprojectid = p_projectid AND p.farmid = p_farmid),
                                     'Project #' || p_projectid)
        ELSE 'All projects' END;
$$;

-- The default scope of stock nobody attributed: General for a company without
-- projects, Unassigned for one that has them (never guessed as General).
CREATE OR REPLACE FUNCTION public.fngenericscope_default(p_farmid text)
 RETURNS text LANGUAGE sql STABLE AS $$
    SELECT CASE WHEN public.fngenericproject_enabled(p_farmid)
                  OR EXISTS (SELECT 1 FROM genericprojects p WHERE p.farmid = p_farmid)
                THEN 'Unassigned' ELSE 'General' END;
$$;

-- A purchase line's scope: no project = General (483: the unallocated share
-- is General company activity), one project for the whole line = that
-- project, anything else (a split line) = Unassigned.
CREATE OR REPLACE FUNCTION public.fngenericcost_purchaselinescope(p_farmid text, p_purchaseid integer, p_itemid integer,
                                                                 OUT scopekind text, OUT projectid integer)
 LANGUAGE plpgsql STABLE AS $$
DECLARE v_n integer; v_p integer; v_share numeric;
BEGIN
    SELECT count(*), min(a.genericprojectid), sum(a.share) INTO v_n, v_p, v_share
    FROM   genericprojectallocations a
    WHERE  a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = 'PurchaseLine'
      AND  a.sourceid = p_purchaseid AND a.sourcelineid = p_itemid;
    IF v_n = 0 THEN scopekind := 'General'; projectid := NULL;
    ELSIF v_n = 1 AND v_share >= 0.999999 THEN scopekind := 'Project'; projectid := v_p;
    ELSE scopekind := 'Unassigned'; projectid := NULL;
    END IF;
END $$;

-- The scope a NEW layer gets from the movement that creates it.
CREATE OR REPLACE FUNCTION public.fngenericcost_layerscope(p_m genericstockmovements,
                                                          OUT scopekind text, OUT projectid integer, OUT scopesource text)
 LANGUAGE plpgsql STABLE AS $$
DECLARE v_s record; v_n integer;
BEGIN
    IF p_m.referencetype = 'Purchase' AND p_m.referenceid IS NOT NULL THEN
        scopesource := 'Purchase';
        IF p_m.sourcelineid IS NOT NULL THEN
            SELECT * INTO v_s FROM public.fngenericcost_purchaselinescope(p_m.farmid, p_m.referenceid, p_m.sourcelineid);
            scopekind := v_s.scopekind; projectid := v_s.projectid; RETURN;
        END IF;
        -- older movement (before 587): every line of this product must agree.
        SELECT count(DISTINCT public.fngenericscope_key(s.scopekind, s.projectid)), min(s.scopekind), min(s.projectid)
        INTO   v_n, scopekind, projectid
        FROM   genericpurchaseitems i
        CROSS  JOIN LATERAL public.fngenericcost_purchaselinescope(p_m.farmid, i.genericpurchaseid, i.genericpurchaseitemid) s
        WHERE  i.genericpurchaseid = p_m.referenceid AND i.genericproductid = p_m.genericproductid;
        IF v_n = 1 THEN RETURN; END IF;
        scopekind := 'Unassigned'; projectid := NULL; RETURN;
    END IF;

    IF p_m.referencetype = 'Adjustment' AND p_m.referenceid IS NOT NULL THEN
        SELECT a.scopekind, a.genericprojectid INTO v_s FROM genericstockadjustments a
        WHERE  a.genericstockadjustmentid = p_m.referenceid AND a.farmid = p_m.farmid;
        IF v_s.scopekind IN ('General', 'Project', 'Unassigned') THEN
            scopekind := v_s.scopekind; projectid := v_s.genericprojectid; scopesource := 'Adjustment'; RETURN;
        END IF;
    END IF;

    scopekind := public.fngenericscope_default(p_m.farmid); projectid := NULL; scopesource := 'Default';
END $$;

-- ---------------------------------------------------------------------------
-- 3. Triggers: every new layer and every new allocation carries a scope
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcostlayer_scope_trg()
 RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE m genericstockmovements%ROWTYPE; v_s record;
BEGIN
    IF NEW.scopekind IS NULL THEN
        SELECT * INTO m FROM genericstockmovements WHERE genericstockmovementid = NEW.sourcemovementid;
        IF FOUND THEN
            SELECT * INTO v_s FROM public.fngenericcost_layerscope(m);
            NEW.scopekind := v_s.scopekind; NEW.genericprojectid := v_s.projectid; NEW.scopesource := v_s.scopesource;
        ELSE
            NEW.scopekind := public.fngenericscope_default(NEW.farmid); NEW.scopesource := 'Default';
        END IF;
    END IF;
    NEW.originalscopekind := COALESCE(NEW.originalscopekind, NEW.scopekind);
    NEW.originalprojectid := COALESCE(NEW.originalprojectid, NEW.genericprojectid);
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_genericcostlayers_scope ON genericcostlayers;
CREATE TRIGGER trg_genericcostlayers_scope BEFORE INSERT ON genericcostlayers
    FOR EACH ROW EXECUTE FUNCTION public.fngenericcostlayer_scope_trg();

CREATE OR REPLACE FUNCTION public.fngenericcostalloc_scope_trg()
 RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_k text; v_p integer;
BEGIN
    IF NEW.scopekind IS NULL THEN
        IF NEW.genericcostlayerid IS NOT NULL THEN
            SELECT l.scopekind, l.genericprojectid INTO v_k, v_p FROM genericcostlayers l
            WHERE  l.genericcostlayerid = NEW.genericcostlayerid;
        ELSE
            SELECT m.consumescopekind, m.consumeprojectid INTO v_k, v_p FROM genericstockmovements m
            WHERE  m.genericstockmovementid = NEW.consumermovementid;
        END IF;
        NEW.scopekind := COALESCE(v_k, public.fngenericscope_default(NEW.farmid));
        NEW.genericprojectid := CASE WHEN NEW.scopekind = 'Project' THEN v_p END;
    END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_genericcostallocations_scope ON genericcostallocations;
CREATE TRIGGER trg_genericcostallocations_scope BEFORE INSERT ON genericcostallocations
    FOR EACH ROW EXECUTE FUNCTION public.fngenericcostalloc_scope_trg();

-- A purchase's projects are attached in the same request right after the
-- insert (GenericProjectAttach.WrapInsert), possibly after an immediate
-- approval: re-stamp that purchase's layers that nothing has touched yet.
CREATE OR REPLACE FUNCTION public.fngenericcost_restamppurchase(p_farmid text, p_purchaseid integer)
 RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_l record; v_s record; v_n integer := 0;
BEGIN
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

CREATE OR REPLACE FUNCTION public.fngenericprojectalloc_restamp_trg()
 RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.sourcetype = 'PurchaseLine' THEN
        PERFORM public.fngenericcost_restamppurchase(NEW.farmid, NEW.sourceid);
    END IF;
    RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS trg_genericprojectallocations_restamp ON genericprojectallocations;
CREATE TRIGGER trg_genericprojectallocations_restamp AFTER INSERT OR UPDATE OF status ON genericprojectallocations
    FOR EACH ROW EXECUTE FUNCTION public.fngenericprojectalloc_restamp_trg();

-- ---------------------------------------------------------------------------
-- 4. Purchase approval records which LINE made each stock-in (sourcelineid).
--    Patched in the live body (spgenericpurchase_approve is not ours to
--    rewrite); asserted, so a changed body fails loudly instead of silently.
-- ---------------------------------------------------------------------------
DO $patch$
DECLARE v_def text; v_new text;
BEGIN
    v_def := pg_get_functiondef('public.spgenericpurchase_approve'::regproc);
    IF position('sourcelineid' IN v_def) > 0 THEN RETURN; END IF;   -- already patched
    v_new := replace(v_def,
        'farmid, genericproductid, movementdate, movementtype, quantity,',
        'farmid, sourcelineid, genericproductid, movementdate, movementtype, quantity,');
    v_new := replace(v_new,
        'SELECT p_farmid, i.genericproductid, v_purchasedate, ''PurchaseIn''',
        'SELECT p_farmid, i.genericpurchaseitemid, i.genericproductid, v_purchasedate, ''PurchaseIn''');
    IF v_new = v_def OR (length(v_new) - length(v_def)) <> length('sourcelineid, ') + length('i.genericpurchaseitemid, ') THEN
        RAISE EXCEPTION '587: spgenericpurchase_approve no longer has the expected stock-in INSERT; patch by hand.';
    END IF;
    EXECUTE v_new;
END $patch$;

-- ---------------------------------------------------------------------------
-- 5. Draw within the requested scope (live 555/574 body + scope filter).
--    consumescopekind NULL = any scope (sales, internal use: unchanged).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericcost_draw(p_m genericstockmovements, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_method text := public.fngenericcost_method(p_m.farmid, p_m.genericproductid);
    v_left   numeric := p_qty;
    v_l      genericcostlayers%ROWTYPE;
    v_take   numeric;
    v_cost   numeric;
    v_def    numeric;
    v_price  numeric;
BEGIN
    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  (p_m.consumescopekind IS NULL
                OR (l.scopekind = p_m.consumescopekind AND l.genericprojectid IS NOT DISTINCT FROM p_m.consumeprojectid))
        ORDER  BY (l.acquisitiondate > p_m.movementdate) ASC,
                  CASE WHEN v_method = 'FIFO' THEN l.acquisitiondate END ASC,
                  CASE WHEN v_method = 'LIFO' THEN l.acquisitiondate END DESC,
                  CASE WHEN v_method = 'HIFO' THEN l.unitcost END DESC,
                  CASE WHEN v_method = 'LIFO' THEN l.genericcostlayerid END DESC,
                  l.genericcostlayerid ASC
        FOR UPDATE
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
                'Draw', v_l.genericcostlayerid, v_take, v_l.unitcost, v_cost, v_def, v_def, v_method, true);
        v_left := v_left - v_take;
    END LOOP;

    IF v_left > 0.0000005 AND p_m.consumescopekind IS NOT NULL THEN
        -- 587: a scope never borrows another scope's stock.
        RAISE EXCEPTION 'ScopeShort: % has only % of this item; % more would have to come from another project. Choose "All projects", or the scope that holds the stock.',
            public.fngenericscope_label(p_m.farmid, p_m.consumescopekind, p_m.consumeprojectid),
            trim(to_char(p_qty - v_left, 'FM999999990.###')), trim(to_char(v_left, 'FM999999990.###'))
            USING ERRCODE = 'P0001';
    END IF;

    IF v_left > 0.0000005 THEN
        SELECT COALESCE(p.costprice, 0) INTO v_price FROM genericproducts p
        WHERE p.genericproductid = p_m.genericproductid AND p.farmid = p_m.farmid;
        -- no layer at all: recognised at the provisional cost now, trued up by
        -- the layer that later settles it.
        INSERT INTO genericcostallocations (farmid, genericproductid, consumermovementid, movementtype, referencetype, referenceid,
                                            kind, genericcostlayerid, quantity, unitcost, cost, deferredcost, recognizedcost,
                                            costingmethod, recognitionstamped)
        VALUES (p_m.farmid, p_m.genericproductid, p_m.genericstockmovementid, p_m.movementtype, p_m.referencetype, p_m.referenceid,
                'Provisional', NULL, v_left, COALESCE(v_price, 0), ROUND(v_left * COALESCE(v_price, 0), 2), 0,
                ROUND(v_left * COALESCE(v_price, 0), 2), v_method, true);
    END IF;
END $function$;

-- Stock on layers, per scope, for one product.
CREATE OR REPLACE FUNCTION public.fngenericstock_scopeqty(p_farmid text, p_productid integer, p_kind text, p_projectid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(l.remainingquantity), 0) FROM genericcostlayers l
    WHERE  l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0
      AND  l.scopekind = p_kind AND l.genericprojectid IS NOT DISTINCT FROM p_projectid;
$$;

-- Where the stock is, as one sentence ("Contract 1: 6, General: 2").
CREATE OR REPLACE FUNCTION public.fngenericstock_scopesummary(p_farmid text, p_productid integer)
 RETURNS text LANGUAGE sql STABLE AS $$
    SELECT string_agg(x.label || ': ' || trim(to_char(x.q, 'FM999999990.###')), ', ' ORDER BY x.ord, x.label)
    FROM (SELECT public.fngenericscope_label(p_farmid, l.scopekind, l.genericprojectid) AS label,
                 CASE l.scopekind WHEN 'Project' THEN 1 WHEN 'General' THEN 2 ELSE 3 END AS ord,
                 SUM(l.remainingquantity) AS q
          FROM genericcostlayers l
          WHERE l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0.0000005
          GROUP BY l.scopekind, l.genericprojectid) x;
$$;

-- ---------------------------------------------------------------------------
-- 6. Loss expenses: one row per scope
-- ---------------------------------------------------------------------------
-- What one manual removal put on the P&L, per consumed scope: the amount kept
-- (the original loss rows never shrink when the movement is reversed -- 574)
-- and the part reversed (the offset rows, dated on the reversal).
CREATE OR REPLACE FUNCTION public.fngenericcost_lossscopes(p_farmid text, p_adjid integer)
 RETURNS TABLE (scopekey text, scopekind text, projectid integer, kept numeric, reversed numeric,
                origindate timestamp, reversedon timestamp)
 LANGUAGE sql STABLE AS $$
    WITH cut AS (SELECT public.fngenericcost_cutover(p_farmid) AS d),
    al AS (
        SELECT a.genericcostallocationid AS id, a.scopekind, a.genericprojectid, a.recognizedcost, om.movementdate AS origindate
        FROM   genericcostallocations a
        JOIN   genericcostallocations o ON o.genericcostallocationid = CASE WHEN a.kind = 'Settle' THEN a.settlesallocationid
                                                                            ELSE a.genericcostallocationid END
        JOIN   genericstockmovements om ON om.genericstockmovementid = o.consumermovementid
        WHERE  a.farmid = p_farmid AND a.kind IN ('Draw', 'Provisional', 'Settle')
          AND  a.referencetype = 'Adjustment' AND a.referenceid = p_adjid
          AND  om.movementdate::date >= (SELECT d FROM cut)
    ), rs AS (
        SELECT al.scopekind, al.genericprojectid,
               SUM(r.recognizedcost) FILTER (WHERE rm.reversesmovementid IS NULL) AS returned,
               SUM(r.recognizedcost) FILTER (WHERE rm.reversesmovementid IS NOT NULL) AS reversed,
               MAX(rm.movementdate) FILTER (WHERE rm.reversesmovementid IS NOT NULL) AS reversedon
        FROM   genericcostrestorations r
        JOIN   al ON al.id = r.genericcostallocationid
        JOIN   genericstockmovements rm ON rm.genericstockmovementid = r.restoringmovementid
        GROUP  BY 1, 2
    ), g AS (
        SELECT al.scopekind, al.genericprojectid, SUM(al.recognizedcost) AS rec, MIN(al.origindate) AS origindate
        FROM al GROUP BY 1, 2
    )
    SELECT public.fngenericscope_key(g.scopekind, g.genericprojectid), g.scopekind, g.genericprojectid,
           ROUND(g.rec - COALESCE(rs.returned, 0) - COALESCE(rs.reversed, 0), 2), ROUND(COALESCE(rs.reversed, 0), 2), g.origindate, rs.reversedon
    FROM   g LEFT JOIN rs ON rs.scopekind = g.scopekind AND rs.genericprojectid IS NOT DISTINCT FROM g.genericprojectid;
$$;

-- Bring one adjustment's loss rows (and their reversal offsets) in line with
-- its allocations: one row per scope. A legacy row without a scope is stamped
-- when the stock was one scope, superseded (cancelled, kept for audit) when it
-- spanned several -- the company total is unchanged either way.
CREATE OR REPLACE FUNCTION public.spgenericcost_synclossexpenses(p_farmid text, p_adjid integer, p_by text DEFAULT NULL)
 RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE
    v_kind   text;
    v_s      record;
    v_e      genericexpenses%ROWTYPE;
    v_cat    integer;
    v_label  text;
    v_amt    numeric;
    v_date   timestamp;
    v_total  numeric := 0;
    v_n      integer;
    v_one    text;
BEGIN
    IF p_adjid IS NULL THEN RETURN 0; END IF;
    v_label := public.fngenericcost_label(NULL, 'Adjustment', p_adjid, NULL);

    FOREACH v_kind IN ARRAY ARRAY['GenericStockLossCost', 'GenericStockLossCostReversal'] LOOP
        -- legacy unscoped row (559 / 574): stamp or supersede
        SELECT count(*), min(x.scopekey) INTO v_n, v_one
        FROM public.fngenericcost_lossscopes(p_farmid, p_adjid) x
        WHERE (CASE WHEN v_kind = 'GenericStockLossCost' THEN x.kept + x.reversed ELSE x.reversed END) <> 0;
        FOR v_e IN SELECT * FROM genericexpenses e
                   WHERE e.farmid = p_farmid AND e.sourcetype = v_kind AND e.sourceid = p_adjid
                     AND e.isdeleted = FALSE AND e.costscopekey IS NULL FOR UPDATE
        LOOP
            IF v_n <= 1 AND NOT EXISTS (SELECT 1 FROM genericexpenses o WHERE o.farmid = p_farmid AND o.sourcetype = v_kind
                                         AND o.sourceid = p_adjid AND o.isdeleted = FALSE
                                         AND o.costscopekey = COALESCE(v_one, 'G')) THEN
                UPDATE genericexpenses SET costscopekey = COALESCE(v_one, 'G') WHERE genericexpenseid = v_e.genericexpenseid;
            ELSE
                UPDATE genericexpenses
                SET    isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc'),
                       notes = COALESCE(notes, '') || ' [superseded by one row per project (587)]'
                WHERE  genericexpenseid = v_e.genericexpenseid;
            END IF;
        END LOOP;

        FOR v_s IN
            SELECT x.*, true AS live FROM public.fngenericcost_lossscopes(p_farmid, p_adjid) x
            UNION ALL
            SELECT e.costscopekey, NULL, NULL, 0, 0, NULL, NULL, false FROM genericexpenses e
            WHERE  e.farmid = p_farmid AND e.sourcetype = v_kind AND e.sourceid = p_adjid AND e.isdeleted = FALSE
              AND  e.costscopekey IS NOT NULL
              AND  e.costscopekey NOT IN (SELECT y.scopekey FROM public.fngenericcost_lossscopes(p_farmid, p_adjid) y)
        LOOP
            v_amt  := CASE WHEN v_kind = 'GenericStockLossCost' THEN v_s.kept + v_s.reversed ELSE -v_s.reversed END;
            v_date := CASE WHEN v_kind = 'GenericStockLossCost' THEN v_s.origindate ELSE v_s.reversedon END;
            IF v_kind = 'GenericStockLossCost' THEN v_total := v_total + v_s.kept; END IF;

            SELECT * INTO v_e FROM genericexpenses e
            WHERE  e.farmid = p_farmid AND e.sourcetype = v_kind AND e.sourceid = p_adjid AND e.isdeleted = FALSE
              AND  e.costscopekey = v_s.scopekey
            FOR UPDATE;
            IF v_e.genericexpenseid IS NOT NULL THEN
                IF v_amt = 0 THEN
                    UPDATE genericexpenses SET isdeleted = TRUE, status = 'Cancelled', updatedat = (now() at time zone 'utc'),
                           notes = COALESCE(notes, '') || ' [no cost left]'
                    WHERE genericexpenseid = v_e.genericexpenseid;
                ELSIF v_e.amount IS DISTINCT FROM v_amt THEN
                    UPDATE genericexpenses SET amount = v_amt, amountpaid = v_amt, updatedat = (now() at time zone 'utc')
                    WHERE genericexpenseid = v_e.genericexpenseid;
                END IF;
                CONTINUE;
            END IF;
            CONTINUE WHEN v_amt = 0 OR NOT v_s.live;

            v_cat := public.spgenericexpensecategory_ensurenamed(p_farmid, 'Stock Losses & Adjustments',
                     'Automatic: cost of stock lost, damaged or written off (deferred inventory).');
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                         genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                         sourcetype, sourceid, amountpaid, costscopekey)
            VALUES (p_farmid, v_date, v_cat,
                    left(CASE WHEN v_kind = 'GenericStockLossCost' THEN 'Stock lost / adjusted: ' ELSE 'Stock loss reversed: ' END
                         || COALESCE(v_label, 'stock') || ' -- ' || public.fngenericscope_label(p_farmid, v_s.scopekind, v_s.projectid), 500),
                    v_amt, 'NonCash', NULL, 'Approved',
                    CASE WHEN v_kind = 'GenericStockLossCost'
                         THEN 'Non-cash: cost of deferred stock lost or written off, for the stock of this project / scope. Made automatically from the stock movement.'
                         ELSE 'Non-cash: the manual stock movement was reversed and its stock put back into the layers it came from.' END,
                    COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
                    v_kind, p_adjid, v_amt, v_s.scopekey);
        END LOOP;
    END LOOP;
    RETURN v_total;
END $$;

-- Route the two loss source types through the per-scope sync. The rest of
-- 559's syncexpense (sale, delivery, internal use, stock used) is unchanged.
DO $patch$
DECLARE v_def text; v_new text;
BEGIN
    v_def := pg_get_functiondef('public.spgenericcost_syncexpense'::regproc);
    IF position('spgenericcost_synclossexpenses' IN v_def) > 0 THEN RETURN; END IF;
    v_new := replace(v_def,
        '    IF p_sourcetype IS NULL OR p_sourceid IS NULL THEN RETURN 0; END IF;',
        '    IF p_sourcetype IS NULL OR p_sourceid IS NULL THEN RETURN 0; END IF;
    -- 587: stock-loss rows are one per project / scope.
    IF p_sourcetype = ''GenericStockLossCost'' THEN
        RETURN public.spgenericcost_synclossexpenses(p_farmid, p_sourceid, p_by);
    END IF;');
    IF v_new = v_def THEN RAISE EXCEPTION '587: spgenericcost_syncexpense changed; patch by hand.'; END IF;
    EXECUTE v_new;
END $patch$;

CREATE OR REPLACE FUNCTION public.spgenericcost_syncadjreversalexpense(p_farmid text, p_adjid integer, p_by text DEFAULT NULL::text)
 RETURNS numeric LANGUAGE plpgsql AS $$
BEGIN
    PERFORM public.spgenericcost_synclossexpenses(p_farmid, p_adjid, p_by);
    RETURN COALESCE((SELECT SUM(x.reversed) FROM public.fngenericcost_lossscopes(p_farmid, p_adjid) x), 0);
END $$;

-- ---------------------------------------------------------------------------
-- 7. Project P&L, Expenses labels and filters follow the loss row's scope.
--    Inserted into the live bodies (owned by the Projects module), asserted.
-- ---------------------------------------------------------------------------
DO $patch$
DECLARE v_def text; v_new text;
BEGIN
    v_def := pg_get_functiondef('public.fngenericproject_keyshares'::regproc);
    IF position('587: a stock-loss row' IN v_def) = 0 THEN
        v_new := replace(v_def, '    ), linked_pay AS (',
'        UNION ALL
        -- 587: a stock-loss row (and its reversal offset) belongs to the
        -- project whose stock was lost, one row per project.
        SELECT ''Expense'', e.genericexpenseid, substr(e.costscopekey, 3)::integer, 1.0::numeric, ''Direct''
        FROM genericexpenses e
        WHERE e.farmid = p_farmid AND e.sourcetype IN (''GenericStockLossCost'', ''GenericStockLossCostReversal'')
          AND e.costscopekey LIKE ''P:%''
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = ''Expense'' AND a.sourceid = e.genericexpenseid)
    ), linked_pay AS (');
        IF v_new = v_def THEN RAISE EXCEPTION '587: fngenericproject_keyshares changed; patch by hand.'; END IF;
        EXECUTE v_new;
    END IF;

    v_def := pg_get_functiondef('public.spgenericproject_labels'::regproc);
    IF position('587: a stock-loss row' IN v_def) = 0 THEN
        -- single-line anchor: the stored body may use CRLF line ends
        v_new := replace(v_def, '        -- Payments: what they paid follows the documents, the rest the advance.',
'        -- 587: a stock-loss row belongs to the project whose stock was lost.
        SELECT e.genericexpenseid, substr(e.costscopekey, 3)::integer, 1.0::numeric
        FROM genericexpenses e
        WHERE p_sourcetype = ''Expense'' AND e.farmid = p_farmid
          AND e.sourcetype IN (''GenericStockLossCost'', ''GenericStockLossCostReversal'')
          AND e.costscopekey LIKE ''P:%''
          AND (p_ids IS NULL OR e.genericexpenseid = ANY (p_ids))
          AND NOT EXISTS (SELECT 1 FROM genericprojectallocations o
                          WHERE o.farmid = e.farmid AND o.status = ''Active''
                            AND o.sourcetype = ''Expense'' AND o.sourceid = e.genericexpenseid)
        UNION ALL
        -- 587: a deferred-cost lot that is not a purchase (opening stock, Add
        -- inventory) belongs to the project its layer was given.
        SELECT m.genericstockmovementid, l.genericprojectid, NULL::numeric
        FROM genericstockmovements m
        JOIN genericcostlayers l ON l.sourcemovementid = m.genericstockmovementid
        WHERE p_sourcetype = ''DeferredLot'' AND m.farmid = p_farmid AND m.referencetype IS DISTINCT FROM ''Purchase''
          AND l.scopekind = ''Project''
          AND (p_ids IS NULL OR m.genericstockmovementid = ANY (p_ids))
        UNION ALL
        -- Payments: what they paid follows the documents, the rest the advance.');
        IF v_new = v_def THEN RAISE EXCEPTION '587: spgenericproject_labels changed; patch by hand.'; END IF;
        EXECUTE v_new;
    END IF;
END $patch$;

-- ---------------------------------------------------------------------------
-- 8. Manual movements carry a scope (574 bodies + scope)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericstockadj_apply(p_farmid text, p_adjid integer, p_by text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    a        genericstockadjustments%ROWTYPE;
    v_stock  numeric;
    v_track  boolean;
    v_signed numeric;
    v_type   text;
    v_mid    integer;
    v_cost   numeric;
    v_have   numeric;
    v_ckind  text;
    v_cproj  integer;
BEGIN
    SELECT * INTO a FROM genericstockadjustments
    WHERE  genericstockadjustmentid = p_adjid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stock movement % not found.', p_adjid USING ERRCODE = 'P0001'; END IF;
    IF a.status NOT IN ('Draft', 'Submitted') THEN
        RAISE EXCEPTION 'This movement is already %.', lower(a.status) USING ERRCODE = 'P0001';
    END IF;

    SELECT COALESCE(p.currentstock, 0), p.trackinventory INTO v_stock, v_track FROM genericproducts p
    WHERE  p.genericproductid = a.genericproductid AND p.farmid = p_farmid FOR UPDATE;
    IF v_track = FALSE THEN
        RAISE EXCEPTION 'This item does not track stock.' USING ERRCODE = 'P0001';
    END IF;

    IF a.operation = 'Count' THEN
        -- re-measured NOW: approving an older count uses today's recorded stock.
        v_signed := a.countedquantity - v_stock;
        IF ABS(v_signed) < 0.0005 THEN
            RAISE EXCEPTION 'NoDifference: The counted quantity (%) now equals the recorded stock. No movement is needed.',
                trim(to_char(a.countedquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        IF sign(v_signed) <> public.fngenericstockadj_reasondirection(a.reasoncode) THEN
            RAISE EXCEPTION 'StockChanged: The recorded stock changed since this count was entered (now %, counted %). Enter the count again.',
                trim(to_char(v_stock, 'FM999999990.###')), trim(to_char(a.countedquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
    ELSE
        v_signed := CASE WHEN a.adjustmenttype = 'Increase' THEN a.quantity ELSE -a.quantity END;
    END IF;
    IF v_signed < 0 AND -v_signed > v_stock + 0.0005 THEN
        RAISE EXCEPTION 'Only % in stock; cannot remove %.',
            trim(to_char(v_stock, 'FM999999990.###')), trim(to_char(-v_signed, 'FM999999990.###')) USING ERRCODE = 'P0001';
    END IF;

    -- 587: a removal from one scope only takes that scope's stock.
    IF v_signed < 0 AND a.sourcelayers IS NULL AND a.scopekind IN ('General', 'Project', 'Unassigned') THEN
        v_ckind := a.scopekind; v_cproj := a.genericprojectid;
        v_have := public.fngenericstock_scopeqty(p_farmid, a.genericproductid, v_ckind, v_cproj);
        IF -v_signed > v_have + 0.0005 THEN
            RAISE EXCEPTION 'ScopeShort: % has only % of this item, so % cannot be removed from it. Stock by scope: %.',
                public.fngenericscope_label(p_farmid, v_ckind, v_cproj), trim(to_char(v_have, 'FM999999990.###')),
                trim(to_char(-v_signed, 'FM999999990.###')),
                COALESCE(public.fngenericstock_scopesummary(p_farmid, a.genericproductid), 'none on record')
                USING ERRCODE = 'P0001';
        END IF;
    END IF;

    v_type := CASE WHEN a.operation = 'Opening' THEN 'OpeningStock'
                   WHEN v_signed > 0 THEN 'AdjustmentIn' ELSE 'AdjustmentOut' END;

    -- movement first, product stock after (the batch trigger reads stock-before).
    INSERT INTO genericstockmovements (farmid, genericproductid, inventorylocationid, movementdate, movementtype,
                                       quantity, unitcost, totalcostvalue, referencetype, referenceid, reason, notes,
                                       createdby, approvedby, approvedat, consumescopekind, consumeprojectid)
    VALUES (p_farmid, a.genericproductid, a.inventorylocationid, a.adjustmentdate, v_type,
            v_signed, CASE WHEN v_signed > 0 THEN COALESCE(a.unitcost, 0) END,
            CASE WHEN v_signed > 0 THEN ROUND(COALESCE(a.unitcost, 0) * v_signed, 2) END,
            'Adjustment', a.genericstockadjustmentid, a.reason, a.notes,
            COALESCE(a.requestedby, p_by), p_by, (now() at time zone 'utc'), v_ckind, v_cproj)
    RETURNING genericstockmovementid INTO v_mid;

    IF v_signed < 0 THEN
        -- the value removed is what the layers gave up, never the product price.
        SELECT COALESCE(SUM(x.cost), 0) INTO v_cost FROM genericcostallocations x WHERE x.consumermovementid = v_mid;
        UPDATE genericstockmovements SET totalcostvalue = v_cost, unitcost = ROUND(v_cost / -v_signed, 4)
        WHERE  genericstockmovementid = v_mid;
    ELSE
        UPDATE genericcostlayers l
        SET    costsource = a.costsource, needsvaluation = (a.costsource = 'Unknown'),
               recognitionstatus = COALESCE(a.recognitionstatus, 'NotRecognized')
        WHERE  l.sourcemovementid = v_mid;
    END IF;

    UPDATE genericproducts SET currentstock = COALESCE(currentstock, 0) + v_signed, updatedat = (now() at time zone 'utc')
    WHERE  genericproductid = a.genericproductid AND farmid = p_farmid;

    UPDATE genericstockadjustments
    SET    status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc'), updatedat = (now() at time zone 'utc'),
           movementid = v_mid, systemquantity = v_stock,
           quantity = ABS(v_signed), adjustmenttype = CASE WHEN v_signed > 0 THEN 'Increase' ELSE 'Decrease' END
    WHERE  genericstockadjustmentid = p_adjid;
    RETURN v_mid;
END $function$;

-- Effects (574) + the scope of every layer touched and a per-scope summary:
-- what each project / General / Unassigned gains or loses, and how many loss
-- expense rows that makes.
CREATE OR REPLACE FUNCTION public.fngenericstockmove_effects(p_farmid text, p_movementid integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
AS $function$
DECLARE
    m        record;
    v_rows   jsonb;
    v_tot    jsonb;
    v_scopes jsonb;
    v_all    jsonb;
    v_before numeric;
BEGIN
    SELECT sm.*, p.productname, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   m
    FROM   genericstockmovements sm JOIN genericproducts p ON p.genericproductid = sm.genericproductid
    WHERE  sm.genericstockmovementid = p_movementid AND sm.farmid = p_farmid;
    IF NOT FOUND THEN RETURN NULL; END IF;

    SELECT COALESCE(SUM(x.quantity), 0) INTO v_before FROM genericstockmovements x
    WHERE  x.farmid = p_farmid AND x.genericproductid = m.genericproductid
      AND  (x.movementdate, x.genericstockmovementid) < (m.movementdate, m.genericstockmovementid);

    SELECT COALESCE(jsonb_agg(to_jsonb(u)), '[]'::jsonb) INTO v_all FROM (
        SELECT 1 AS ord, 'NewLayer'::text AS effect, l.genericcostlayerid AS layerid,
               public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) AS source,
               l.originalquantity AS qty, l.unitcost, l.totalcost AS cost, l.deferredtotalcost AS deferred,
               0::numeric AS recognized, COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy) AS policy,
               l.costsource, l.recognitionstatus, l.needsvaluation, l.acquisitiondate,
               l.originalscopekind AS scopekind, l.originalprojectid AS projectid
        FROM   genericcostlayers l WHERE l.farmid = p_farmid AND l.sourcemovementid = p_movementid
        UNION ALL
        SELECT 2, a.kind, a.genericcostlayerid,
               CASE WHEN a.genericcostlayerid IS NULL THEN 'No stock layer (provisional cost)'
                    ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
               a.quantity, a.unitcost, a.cost, a.deferredcost, a.recognizedcost,
               COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy), l.costsource, l.recognitionstatus,
               COALESCE(l.needsvaluation, false), l.acquisitiondate, a.scopekind, a.genericprojectid
        FROM   genericcostallocations a LEFT JOIN genericcostlayers l ON l.genericcostlayerid = a.genericcostlayerid
        WHERE  a.farmid = p_farmid AND a.consumermovementid = p_movementid
        UNION ALL
        SELECT 3, 'Restore', r.genericcostlayerid,
               CASE WHEN r.genericcostlayerid IS NULL THEN 'Provisional shortfall reduced'
                    ELSE public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) END,
               r.quantity, CASE WHEN r.quantity > 0 THEN ROUND(r.cost / r.quantity, 4) END, r.cost, r.deferredcost,
               -r.recognizedcost, COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy), l.costsource, l.recognitionstatus,
               COALESCE(l.needsvaluation, false), l.acquisitiondate, oa.scopekind, oa.genericprojectid
        FROM   genericcostrestorations r
        LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = r.genericcostlayerid
        LEFT   JOIN genericcostallocations oa ON oa.genericcostallocationid = r.genericcostallocationid
        WHERE  r.farmid = p_farmid AND r.restoringmovementid = p_movementid) u;

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'effect', e.effect, 'layerId', e.layerid, 'source', e.source, 'quantity', e.qty, 'unitCost', e.unitcost,
               'cost', e.cost, 'deferredCost', e.deferred, 'recognizedCost', e.recognized,
               'previouslyRecognized', CASE WHEN e.effect = 'NewLayer' THEN 0 ELSE GREATEST(e.cost - e.deferred, 0) END,
               'policy', e.policy, 'costSource', e.costsource, 'recognitionStatus', e.recognitionstatus,
               'needsValuation', e.needsvaluation, 'acquired', e.acquisitiondate,
               'scopeKind', e.scopekind, 'projectId', e.projectid,
               'scope', public.fngenericscope_label(p_farmid, e.scopekind, e.projectid))
               ORDER BY e.ord, e.acquisitiondate, e.layerid), '[]'::jsonb),
           jsonb_build_object(
               'acquisitionValue', COALESCE(SUM(e.cost) FILTER (WHERE e.effect <> 'Settle'), 0),
               'newlyRecognized',  COALESCE(SUM(e.recognized), 0),
               'previouslyRecognized', COALESCE(SUM(GREATEST(e.cost - e.deferred, 0)) FILTER (WHERE e.effect IN ('Draw', 'Retire', 'Restore')), 0),
               'deferredChange',   COALESCE(SUM(CASE WHEN e.effect IN ('NewLayer', 'Restore') THEN e.deferred
                                                     WHEN e.effect IN ('Draw', 'Retire') THEN -e.deferred ELSE 0 END), 0),
               'removedWithoutExpense', COALESCE(SUM(e.deferred - e.recognized) FILTER (WHERE e.effect = 'Draw'), 0),
               'unknownCost',  COALESCE(bool_or(e.needsvaluation OR e.costsource = 'Unknown'), false),
               'estimatedCost', COALESCE(bool_or(e.costsource IN ('Estimated', 'ProductDefault')), false),
               'provisional',  COALESCE(bool_or(e.effect = 'Provisional'), false))
    INTO   v_rows, v_tot
    FROM   jsonb_to_recordset(v_all) AS e(ord int, effect text, layerid int, source text, qty numeric, unitcost numeric,
             cost numeric, deferred numeric, recognized numeric, policy text, costsource text, recognitionstatus text,
             needsvaluation boolean, acquisitiondate timestamp, scopekind text, projectid int);

    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'scopeKind', s.scopekind, 'projectId', s.projectid,
               'scope', public.fngenericscope_label(p_farmid, s.scopekind, s.projectid),
               'quantity', s.qty, 'acquisitionValue', s.cost, 'newlyRecognized', s.rec,
               'previouslyRecognized', s.prev, 'createsExpense', s.rec <> 0)
               ORDER BY CASE s.scopekind WHEN 'Project' THEN 1 WHEN 'General' THEN 2 ELSE 3 END, s.projectid), '[]'::jsonb)
    INTO   v_scopes
    FROM  (SELECT e.scopekind, e.projectid,
                  SUM(CASE WHEN e.effect IN ('Draw', 'Retire', 'Provisional') THEN -e.qty ELSE e.qty END) FILTER (WHERE e.effect <> 'Settle') AS qty,
                  SUM(e.cost) FILTER (WHERE e.effect <> 'Settle') AS cost,
                  SUM(e.recognized) AS rec,
                  COALESCE(SUM(GREATEST(e.cost - e.deferred, 0)) FILTER (WHERE e.effect IN ('Draw', 'Retire', 'Restore')), 0) AS prev
           FROM jsonb_to_recordset(v_all) AS e(ord int, effect text, layerid int, source text, qty numeric, unitcost numeric,
             cost numeric, deferred numeric, recognized numeric, policy text, costsource text, recognitionstatus text,
             needsvaluation boolean, acquisitiondate timestamp, scopekind text, projectid int) GROUP BY 1, 2) s;

    RETURN jsonb_build_object(
        'movementId', m.genericstockmovementid, 'productId', m.genericproductid, 'productName', m.productname,
        'unit', m.unit, 'movementType', m.movementtype, 'quantity', m.quantity, 'movementDate', m.movementdate,
        'referenceType', m.referencetype, 'referenceId', m.referenceid, 'reversesMovementId', m.reversesmovementid,
        'balanceBefore', v_before, 'balanceAfter', v_before + m.quantity,
        'layers', v_rows,
        'byScope', v_scopes,
        'expenseEntries', (SELECT count(*) FROM jsonb_array_elements(v_scopes) x WHERE (x->>'createsExpense')::boolean),
        'plImpact', -(v_tot->>'newlyRecognized')::numeric,
        'cashImpact', 0, 'revenueImpact', 0,
        'fingerprint', md5(concat_ws('|', m.genericproductid, m.quantity, v_before,
                       (SELECT string_agg(concat_ws(':', x->>'effect', CASE WHEN x->>'effect' = 'NewLayer' THEN 'new' ELSE x->>'layerId' END,
                                                    x->>'quantity', x->>'cost', x->>'recognizedCost', x->>'scopeKind', x->>'projectId'), ',')
                        FROM jsonb_array_elements(v_rows) x))))
        || v_tot;
END $function$;

-- 574 body + 587 scope / split
CREATE OR REPLACE FUNCTION public.spgenericstockmove_post(p_farmid text, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_prod     integer := NULLIF(p_input->>'productId', '')::integer;
    v_op       text    := NULLIF(btrim(p_input->>'operation'), '');
    v_qty      numeric := NULLIF(p_input->>'quantity', '')::numeric;
    v_counted  numeric := NULLIF(p_input->>'countedQuantity', '')::numeric;
    v_expected numeric := NULLIF(p_input->>'expectedStock', '')::numeric;
    v_code     text    := NULLIF(btrim(p_input->>'reasonCode'), '');
    v_why      text    := NULLIF(btrim(p_input->>'reason'), '');
    v_notes    text    := NULLIF(btrim(p_input->>'notes'), '');
    v_dateraw  text    := NULLIF(btrim(p_input->>'date'), '');
    v_uc       numeric := NULLIF(p_input->>'unitCost', '')::numeric;
    v_csrc     text    := NULLIF(btrim(p_input->>'costSource'), '');
    v_recog    text    := NULLIF(btrim(p_input->>'recognitionStatus'), '');
    v_key      text    := NULLIF(btrim(p_input->>'requestKey'), '');
    v_fp       text    := NULLIF(btrim(p_input->>'expectedFingerprint'), '');
    v_sources  jsonb;
    v_date     timestamp;
    pr         record;
    v_dir      integer;
    v_corr     boolean := false;
    v_first    timestamp;
    v_approval boolean;
    v_adj      integer;
    v_mid      integer;
    v_res      jsonb;
    v_ex       genericstockadjustments%ROWTYPE;
    v_s        record;
    v_reason   text;
    -- 587: scope
    v_enabled  boolean := public.fngenericproject_enabled(p_farmid);
    v_skind    text    := NULLIF(btrim(p_input->'scope'->>'kind'), '');
    v_sproj    integer := NULLIF(p_input->'scope'->>'projectId', '')::integer;
    v_parts    jsonb;
    v_part     jsonb;
    v_n        integer := 0;
    v_pres     jsonb;
    v_refs     jsonb := '[]'::jsonb;
    v_group    text;
    v_pq       numeric;
BEGIN
    -- the same request twice (double click, retried call): the same answer.
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT * INTO v_ex FROM genericstockadjustments WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN
            RETURN COALESCE(public.fngenericstockmove_effects(p_farmid, v_ex.movementid), '{}'::jsonb)
                   || jsonb_build_object('adjustmentId', v_ex.genericstockadjustmentid,
                                         'reference', public.fngenericstockadj_reference(v_ex.genericstockadjustmentid),
                                         'pending', v_ex.status = 'Submitted', 'duplicate', true, 'preview', false);
        END IF;
    END IF;

    IF v_prod IS NULL THEN RAISE EXCEPTION 'Choose an item.' USING ERRCODE = 'P0001'; END IF;
    SELECT p.genericproductid, p.productname, COALESCE(p.currentstock, 0) AS stock, p.trackinventory, p.costprice,
           COALESCE(p.isdeleted, false) AS isdeleted, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   pr
    FROM   genericproducts p WHERE p.genericproductid = v_prod AND p.farmid = p_farmid
    FOR UPDATE;
    IF NOT FOUND OR pr.isdeleted THEN RAISE EXCEPTION 'Item not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF pr.trackinventory = FALSE THEN RAISE EXCEPTION '% does not track stock.', pr.productname USING ERRCODE = 'P0001'; END IF;

    IF v_op IS NULL OR v_op NOT IN ('Add', 'Remove', 'Count', 'Opening') THEN
        RAISE EXCEPTION 'Choose Add inventory, Remove inventory, Set physical stock or Opening inventory.' USING ERRCODE = 'P0001';
    END IF;

    IF v_dateraw IS NOT NULL AND v_dateraw::date > (now() at time zone 'utc')::date + 1 THEN
        RAISE EXCEPTION 'A stock movement cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    -- business date: today = now (keeps the entry time); an earlier day = that day.
    v_date := CASE WHEN v_dateraw IS NULL OR v_dateraw::date >= (now() at time zone 'utc')::date
                   THEN (now() at time zone 'utc') ELSE v_dateraw::date::timestamp END;

    IF v_op = 'Count' THEN
        IF v_counted IS NULL OR v_counted < 0 THEN
            RAISE EXCEPTION 'Enter the quantity you counted (0 or more).' USING ERRCODE = 'P0001';
        END IF;
        IF v_expected IS NOT NULL AND ABS(v_expected - pr.stock) > 0.0005 THEN
            RAISE EXCEPTION 'StockChanged: The recorded stock of % changed from % to % while you were counting. Check the count against the new figure.',
                pr.productname, trim(to_char(v_expected, 'FM999999990.###')), trim(to_char(pr.stock, 'FM999999990.###'))
                USING ERRCODE = 'P0001';
        END IF;
        v_qty := v_counted - pr.stock;
        IF ABS(v_qty) < 0.0005 THEN
            RAISE EXCEPTION 'NoDifference: The count matches the recorded stock (%). No movement is needed.',
                trim(to_char(pr.stock, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_dir  := sign(v_qty)::integer;
        v_qty  := ABS(v_qty);
        v_code := COALESCE(v_code, CASE WHEN v_dir < 0 THEN 'CountShortage' ELSE 'CountSurplus' END);
    ELSE
        IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity greater than zero.' USING ERRCODE = 'P0001'; END IF;
        v_dir := CASE WHEN v_op = 'Remove' THEN -1 ELSE 1 END;
        IF v_op = 'Opening' THEN v_code := 'OpeningInventory'; END IF;
    END IF;

    IF v_code IS NULL THEN RAISE EXCEPTION 'Choose a reason for this movement.' USING ERRCODE = 'P0001'; END IF;
    IF public.fngenericstockadj_reasondirection(v_code) <> v_dir
       OR (v_code = 'OpeningInventory' AND v_op <> 'Opening') THEN
        RAISE EXCEPTION '"%" is not a reason for % stock.', public.fngenericstockadj_reasonlabel(v_code),
            CASE WHEN v_dir < 0 THEN 'removing' ELSE 'adding' END USING ERRCODE = 'P0001';
    END IF;
    IF v_code IN ('OtherCorrection', 'OtherAddition') AND (v_why IS NULL OR length(v_why) < 5) THEN
        RAISE EXCEPTION 'Explain this movement: "%" needs a written explanation.', public.fngenericstockadj_reasonlabel(v_code)
            USING ERRCODE = 'P0001';
    END IF;

    IF v_dir < 0 THEN
        IF v_qty > pr.stock + 0.0005 THEN
            RAISE EXCEPTION 'Only % % of % in stock; cannot remove %.', trim(to_char(pr.stock, 'FM999999990.###')), pr.unit,
                pr.productname, trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        v_corr := v_code IN ('IncorrectOpening', 'RecordingError');
        IF jsonb_typeof(p_input->'sourceLayers') = 'array' AND jsonb_array_length(p_input->'sourceLayers') > 0 THEN
            SELECT jsonb_agg(jsonb_build_object('layerId', (x->>'layerId')::int, 'quantity', (x->>'quantity')::numeric))
            INTO   v_sources
            FROM   jsonb_array_elements(p_input->'sourceLayers') x
            WHERE  COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) > 0;
        END IF;
        IF v_sources IS NOT NULL AND NOT v_corr THEN
            RAISE EXCEPTION 'Choosing the stock source is only for corrections (Incorrect opening inventory, Recording error). Other removals follow the costing method.'
                USING ERRCODE = 'P0001';
        END IF;
        IF v_corr AND v_sources IS NULL THEN
            RAISE EXCEPTION 'A correction must say which entry was wrong: choose the opening or manual stock it corrects.'
                USING ERRCODE = 'P0001';
        END IF;
        IF v_corr THEN
            FOR v_s IN
                SELECT (x->>'layerId')::int AS lid, (x->>'quantity')::numeric AS q, l.sourcetype, l.remainingquantity,
                       public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL) AS label
                FROM   jsonb_array_elements(v_sources) x
                LEFT   JOIN genericcostlayers l ON l.genericcostlayerid = (x->>'layerId')::int
                                               AND l.farmid = p_farmid AND l.genericproductid = v_prod
            LOOP
                IF v_s.sourcetype IS NULL THEN
                    RAISE EXCEPTION 'Stock source #% does not belong to this item.', v_s.lid USING ERRCODE = 'P0001';
                END IF;
                IF v_s.sourcetype NOT IN ('OpeningStock', 'AdjustmentIn')
                   OR (v_code = 'IncorrectOpening' AND v_s.sourcetype <> 'OpeningStock') THEN
                    RAISE EXCEPTION '% cannot be corrected here: %. A purchase is corrected by reversing the purchase, a sale by reversing the sale.',
                        v_s.label, CASE WHEN v_code = 'IncorrectOpening' THEN 'only opening inventory can be an incorrect opening'
                                        ELSE 'only opening or manually added stock can be a recording error' END
                        USING ERRCODE = 'P0001';
                END IF;
                IF v_s.q > v_s.remainingquantity + 0.0005 THEN
                    RAISE EXCEPTION '% has only % left. If the rest was already sold or used, that later activity must be corrected first.',
                        v_s.label, trim(to_char(v_s.remainingquantity, 'FM999999990.###')) USING ERRCODE = 'P0001';
                END IF;
            END LOOP;
        END IF;
        v_uc := NULL; v_csrc := NULL; v_recog := NULL;
    ELSE
        -- valuation of the new stock: actual > estimate > product default > unknown.
        IF v_csrc IN ('Zero', 'Unknown') THEN
            v_uc := 0;
        ELSIF v_uc IS NOT NULL AND v_uc < 0 THEN
            RAISE EXCEPTION 'A unit cost cannot be negative.' USING ERRCODE = 'P0001';
        ELSIF v_uc IS NOT NULL AND v_uc > 0 THEN
            v_csrc := CASE WHEN v_csrc IN ('Actual', 'Estimated') THEN v_csrc ELSE 'Actual' END;
        ELSIF COALESCE(pr.costprice, 0) > 0 THEN
            v_uc := pr.costprice; v_csrc := 'ProductDefault';
        ELSE
            v_uc := 0; v_csrc := 'Unknown';
        END IF;
        IF v_op = 'Opening' THEN
            v_recog := COALESCE(v_recog, 'NotRecognized');
            IF v_recog NOT IN ('NotRecognized', 'AlreadyRecognized', 'Unknown') THEN
                RAISE EXCEPTION 'Choose whether this opening stock''s cost was already expensed.' USING ERRCODE = 'P0001';
            END IF;
            SELECT MIN(m.movementdate) INTO v_first FROM genericstockmovements m
            WHERE  m.farmid = p_farmid AND m.genericproductid = v_prod
              AND  m.movementtype <> 'OpeningStock' AND m.quantity <> 0;
            IF v_first IS NOT NULL AND v_date::date > v_first::date THEN
                RAISE EXCEPTION 'Opening inventory must be dated on or before %''s first activity (%). Stock found later is "Add inventory".',
                    pr.productname, to_char(v_first, 'DD Mon YYYY') USING ERRCODE = 'P0001';
            END IF;
        ELSE
            v_recog := 'NotRecognized';
        END IF;
    END IF;

    -- 587: who the stock belongs to (additions) / which stock is taken (removals).
    IF v_skind IS NOT NULL AND v_skind NOT IN ('All', 'General', 'Project', 'Unassigned') THEN
        RAISE EXCEPTION 'Unknown stock scope "%".', v_skind USING ERRCODE = 'P0001';
    END IF;
    IF v_skind = 'Project' THEN
        IF v_sproj IS NULL THEN RAISE EXCEPTION 'Choose the project or contract.' USING ERRCODE = 'P0001'; END IF;
        PERFORM public.fngenericproject_require(p_farmid, v_sproj);
    ELSE
        v_sproj := NULL;
    END IF;
    IF v_dir < 0 THEN
        IF NOT v_enabled OR v_corr OR v_skind = 'All' THEN v_skind := NULL; END IF;
        v_parts := jsonb_build_array(jsonb_build_object('kind', v_skind, 'projectId', v_sproj, 'quantity', v_qty));
    ELSIF jsonb_typeof(p_input->'splits') = 'array' AND jsonb_array_length(p_input->'splits') > 0 AND v_enabled THEN
        IF v_op = 'Count' THEN
            RAISE EXCEPTION 'A physical count surplus goes to one scope. Record it, then correct the split with Add / Remove.' USING ERRCODE = 'P0001';
        END IF;
        SELECT jsonb_agg(jsonb_build_object('kind', NULLIF(btrim(x->>'kind'), ''),
                                            'projectId', CASE WHEN x->>'kind' = 'Project' THEN NULLIF(x->>'projectId', '')::integer END,
                                            'quantity', NULLIF(x->>'quantity', '')::numeric)),
               SUM(NULLIF(x->>'quantity', '')::numeric)
        INTO   v_parts, v_pq
        FROM   jsonb_array_elements(p_input->'splits') x
        WHERE  COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) > 0;
        IF v_parts IS NULL OR ABS(COALESCE(v_pq, 0) - v_qty) > 0.0005 THEN
            RAISE EXCEPTION 'The split (%) must add up to the quantity (%).',
                trim(to_char(COALESCE(v_pq, 0), 'FM999999990.###')), trim(to_char(v_qty, 'FM999999990.###')) USING ERRCODE = 'P0001';
        END IF;
        FOR v_part IN SELECT * FROM jsonb_array_elements(v_parts) LOOP
            IF v_part->>'kind' IS NULL OR v_part->>'kind' NOT IN ('General', 'Project') THEN
                RAISE EXCEPTION 'Each part of the split belongs to General or to a project.' USING ERRCODE = 'P0001';
            END IF;
            IF v_part->>'kind' = 'Project' THEN
                IF v_part->>'projectId' IS NULL THEN RAISE EXCEPTION 'Choose the project for each part of the split.' USING ERRCODE = 'P0001'; END IF;
                PERFORM public.fngenericproject_require(p_farmid, (v_part->>'projectId')::integer);
            END IF;
        END LOOP;
        IF (SELECT count(DISTINCT COALESCE(x->>'kind', '') || COALESCE(x->>'projectId', '')) FROM jsonb_array_elements(v_parts) x)
           < jsonb_array_length(v_parts) THEN
            RAISE EXCEPTION 'The same scope appears twice in the split.' USING ERRCODE = 'P0001';
        END IF;
    ELSE
        IF NOT v_enabled THEN
            v_skind := 'General';
        ELSIF v_skind IS NULL OR v_skind = 'All' THEN
            RAISE EXCEPTION 'Choose who this stock belongs to: General company inventory or a project (or split it).' USING ERRCODE = 'P0001';
        END IF;
        v_parts := jsonb_build_array(jsonb_build_object('kind', v_skind, 'projectId', v_sproj, 'quantity', v_qty));
    END IF;
    v_group := CASE WHEN jsonb_array_length(v_parts) > 1 THEN COALESCE(v_key, md5(random()::text || clock_timestamp()::text)) END;

    v_reason   := left(public.fngenericstockadj_reasonlabel(v_code) || COALESCE(': ' || v_why, ''), 400);
    v_approval := NOT p_preview AND COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s WHERE s.farmid = p_farmid), false);

    BEGIN
        FOR v_part IN SELECT * FROM jsonb_array_elements(v_parts) LOOP
            v_n  := v_n + 1;
            v_pq := (v_part->>'quantity')::numeric;
            INSERT INTO genericstockadjustments (farmid, genericproductid, adjustmentdate, adjustmenttype, quantity, reason, status,
                                                 requestedby, notes, operation, reasoncode, countedquantity, systemquantity,
                                                 unitcost, costsource, recognitionstatus, sourcelayers, iscorrection, requestkey,
                                                 scopekind, genericprojectid, splitgroupkey)
            VALUES (p_farmid, v_prod, v_date, CASE WHEN v_dir > 0 THEN 'Increase' ELSE 'Decrease' END, v_pq, v_reason, 'Draft',
                    p_by, v_notes, v_op, v_code, v_counted, pr.stock, v_uc, v_csrc, v_recog, v_sources, v_corr,
                    CASE WHEN p_preview OR v_key IS NULL THEN NULL WHEN v_n = 1 THEN v_key ELSE v_key || '#' || v_n END,
                    v_part->>'kind', (v_part->>'projectId')::integer, v_group)
            RETURNING genericstockadjustmentid INTO v_adj;
            v_refs := v_refs || jsonb_build_array(public.fngenericstockadj_reference(v_adj));

            IF v_approval THEN
                UPDATE genericstockadjustments SET status = 'Submitted' WHERE genericstockadjustmentid = v_adj;
                v_pres := jsonb_build_object('pending', true, 'adjustmentId', v_adj, 'reference', public.fngenericstockadj_reference(v_adj),
                                             'productId', v_prod, 'productName', pr.productname, 'unit', pr.unit,
                                             'quantity', v_dir * v_qty, 'currentStock', pr.stock);
            ELSE
                v_mid  := public.fngenericstockadj_apply(p_farmid, v_adj, p_by);
                v_pres := public.fngenericstockmove_effects(p_farmid, v_mid)
                         || jsonb_build_object('pending', false, 'adjustmentId', v_adj, 'reference', public.fngenericstockadj_reference(v_adj),
                                               'currentStock', pr.stock, 'resultingStock', pr.stock + v_dir * v_qty,
                                               'reasonCode', v_code, 'reasonLabel', public.fngenericstockadj_reasonlabel(v_code),
                                               'isCorrection', v_corr, 'costSource', v_csrc, 'recognitionStatus', v_recog,
                                               'unitCostUsed', v_uc);
            END IF;
            IF v_res IS NULL THEN
                v_res := v_pres;
            ELSIF NOT v_approval THEN
                -- a split addition: one result for the whole operation
                v_res := v_res || jsonb_build_object(
                    'quantity', (v_res->>'quantity')::numeric + (v_pres->>'quantity')::numeric,
                    'balanceAfter', v_pres->'balanceAfter',
                    'acquisitionValue', (v_res->>'acquisitionValue')::numeric + (v_pres->>'acquisitionValue')::numeric,
                    'newlyRecognized', (v_res->>'newlyRecognized')::numeric + (v_pres->>'newlyRecognized')::numeric,
                    'deferredChange', (v_res->>'deferredChange')::numeric + (v_pres->>'deferredChange')::numeric,
                    'plImpact', (v_res->>'plImpact')::numeric + (v_pres->>'plImpact')::numeric,
                    'unknownCost', (v_res->>'unknownCost')::boolean OR (v_pres->>'unknownCost')::boolean,
                    'estimatedCost', (v_res->>'estimatedCost')::boolean OR (v_pres->>'estimatedCost')::boolean,
                    'layers', (v_res->'layers') || (v_pres->'layers'),
                    'byScope', (v_res->'byScope') || (v_pres->'byScope'),
                    'expenseEntries', (v_res->>'expenseEntries')::integer + (v_pres->>'expenseEntries')::integer,
                    'fingerprint', md5((v_res->>'fingerprint') || (v_pres->>'fingerprint')));
            END IF;
        END LOOP;
        v_res := v_res || jsonb_build_object('references', v_refs, 'parts', jsonb_array_length(v_parts));
        IF p_preview THEN
            RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW';
        END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'adjustmentId', NULL, 'reference', NULL, 'movementId', NULL,
                                           'approvalRequired', COALESCE((SELECT s.requireadjustmentapproval FROM genericcostingsettings s
                                                                         WHERE s.farmid = p_farmid), false));
    END;

    IF v_fp IS NOT NULL AND NOT v_approval AND v_fp IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The stock or its costs changed since the preview. Review the new impact and post again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $function$;

-- 574 list + 587 scopes
CREATE OR REPLACE FUNCTION public.spgenericstockmove_list(p_farmid text, p_fromdate timestamp without time zone DEFAULT NULL::timestamp without time zone, p_todate timestamp without time zone DEFAULT NULL::timestamp without time zone)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH mv AS (
        SELECT m.*, SUM(m.quantity) OVER (PARTITION BY m.genericproductid ORDER BY m.movementdate, m.genericstockmovementid) AS running
        FROM   genericstockmovements m WHERE m.farmid = p_farmid
    ), f AS (
        SELECT mv.* FROM mv
        WHERE (p_fromdate IS NULL OR mv.movementdate >= p_fromdate)
          AND (p_todate IS NULL OR mv.movementdate <= p_todate
               OR (p_todate = date_trunc('day', p_todate) AND mv.movementdate < p_todate + interval '1 day'))
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'genericStockMovementId', f.genericstockmovementid, 'genericProductId', f.genericproductid,
        'productName', p.productname, 'unitOfMeasure', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
        'movementDate', f.movementdate, 'createdAt', f.createdat, 'movementType', f.movementtype,
        'quantity', f.quantity, 'unitCost', f.unitcost, 'totalCostValue', f.totalcostvalue,
        'referenceType', f.referencetype, 'referenceId', f.referenceid,
        'reason', f.reason, 'notes', f.notes,
        'createdBy', COALESCE(public.fngeneric_username(f.createdby), f.createdby),
        'approvedBy', COALESCE(public.fngeneric_username(f.approvedby), f.approvedby),
        'runningBalance', f.running,
        'isManual', a.genericstockadjustmentid IS NOT NULL,
        'adjustmentId', a.genericstockadjustmentid,
        'reference', CASE WHEN a.genericstockadjustmentid IS NOT NULL THEN public.fngenericstockadj_reference(a.genericstockadjustmentid) END,
        'operation', a.operation, 'reasonCode', a.reasoncode,
        'reasonLabel', CASE WHEN a.reasoncode IS NOT NULL THEN public.fngenericstockadj_reasonlabel(a.reasoncode) END,
        'isCorrection', COALESCE(a.iscorrection, false),
        'reversesMovementId', f.reversesmovementid,
        'reversedByMovementId', rv.genericstockmovementid,
        'reversalReason', a.reversalreason,
        'status', CASE WHEN f.reversesmovementid IS NOT NULL THEN 'Reversal'
                       WHEN rv.genericstockmovementid IS NOT NULL THEN 'Reversed'
                       WHEN a.genericstockadjustmentid IS NOT NULL THEN 'Active' END,
        'acquisitionValue', COALESCE(al.cost, ly.totalcost, rs.cost),
        'recognizedExpense', COALESCE(al.rec, 0) - COALESCE(rs.rec, 0),
        'costSource', COALESCE(ly.costsource, al.costsource),
        'needsValuation', COALESCE(ly.needsvaluation, al.unknown, false),
        'recognitionStatus', ly.recognitionstatus,
        'scopes', COALESCE(sc.scopes, '[]'::jsonb))
        ORDER BY f.movementdate DESC, f.genericstockmovementid DESC), '[]'::jsonb)
    FROM   f
    JOIN   genericproducts p ON p.genericproductid = f.genericproductid
    LEFT   JOIN genericstockadjustments a ON f.referencetype = 'Adjustment' AND a.genericstockadjustmentid = f.referenceid AND a.farmid = p_farmid
    LEFT   JOIN genericstockmovements rv ON rv.reversesmovementid = f.genericstockmovementid
    LEFT   JOIN genericcostlayers ly ON ly.sourcemovementid = f.genericstockmovementid
    LEFT   JOIN LATERAL (SELECT SUM(x.cost) AS cost, SUM(x.recognizedcost) AS rec,
                                MIN(xl.costsource) AS costsource, bool_or(xl.needsvaluation) AS unknown
                         FROM genericcostallocations x LEFT JOIN genericcostlayers xl ON xl.genericcostlayerid = x.genericcostlayerid
                         WHERE x.consumermovementid = f.genericstockmovementid AND x.kind IN ('Draw', 'Provisional', 'Retire')) al ON TRUE
    LEFT   JOIN LATERAL (SELECT SUM(r.cost) AS cost, SUM(r.recognizedcost) AS rec
                         FROM genericcostrestorations r WHERE r.restoringmovementid = f.genericstockmovementid) rs ON TRUE
    -- 587: which scopes this movement changed, and by how much (a movement
    -- touching three projects is one row with three parts, never three rows).
    LEFT   JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object('scopeKind', z.k, 'projectId', z.p,
                                            'scope', public.fngenericscope_label(p_farmid, z.k, z.p),
                                            'quantity', z.q, 'value', z.v, 'recognized', z.r)
                         ORDER BY CASE z.k WHEN 'Project' THEN 1 WHEN 'General' THEN 2 ELSE 3 END, z.p) AS scopes
        FROM (SELECT y.k, y.p, SUM(y.q) AS q, SUM(y.v) AS v, SUM(y.r) AS r FROM (
                  SELECT l.originalscopekind AS k, l.originalprojectid AS p, l.originalquantity AS q, l.totalcost AS v, 0::numeric AS r
                  FROM genericcostlayers l WHERE l.sourcemovementid = f.genericstockmovementid
                  UNION ALL
                  SELECT x.scopekind, x.genericprojectid, -x.quantity, -x.cost, x.recognizedcost
                  FROM genericcostallocations x
                  WHERE x.consumermovementid = f.genericstockmovementid AND x.kind IN ('Draw', 'Provisional', 'Retire')
                  UNION ALL
                  SELECT oa.scopekind, oa.genericprojectid, r.quantity, r.cost, -r.recognizedcost
                  FROM genericcostrestorations r JOIN genericcostallocations oa ON oa.genericcostallocationid = r.genericcostallocationid
                  WHERE r.restoringmovementid = f.genericstockmovementid) y
              WHERE y.k IS NOT NULL
              GROUP BY 1, 2) z) sc ON TRUE;
$function$;

-- 574 sources + 587 scope
CREATE OR REPLACE FUNCTION public.spgenericstockmove_sources(p_farmid text, p_productid integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'layerId', l.genericcostlayerid,
        'source', public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, sm.reason),
        'sourceType', l.sourcetype, 'referenceType', l.referencetype, 'referenceId', l.referenceid,
        'acquired', l.acquisitiondate, 'original', l.originalquantity, 'remaining', l.remainingquantity,
        'unitCost', l.unitcost, 'remainingCost', l.remainingcost, 'deferredRemaining', l.deferredremainingcost,
        'costSource', l.costsource, 'needsValuation', l.needsvaluation,
        'policy', COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy), 'recognitionStatus', l.recognitionstatus,
        'correctableAsOpening', l.sourcetype = 'OpeningStock',
        'correctableAsRecordingError', l.sourcetype IN ('OpeningStock', 'AdjustmentIn'),
        'scopeKind', l.scopekind, 'projectId', l.genericprojectid,
        'scope', public.fngenericscope_label(p_farmid, l.scopekind, l.genericprojectid),
        'originalScope', public.fngenericscope_label(p_farmid, l.originalscopekind, l.originalprojectid),
        'untouched', l.remainingquantity >= l.originalquantity - 0.0000005
                     AND NOT EXISTS (SELECT 1 FROM genericcostallocations a WHERE a.genericcostlayerid = l.genericcostlayerid))
        ORDER BY l.acquisitiondate, l.genericcostlayerid), '[]'::jsonb)
    FROM   genericcostlayers l
    LEFT   JOIN genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
    WHERE  l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0.0000005;
$function$;

-- ---------------------------------------------------------------------------
-- 9. Stock by scope (Inventory "View stock by project", Stock Movements)
-- ---------------------------------------------------------------------------
-- One entry per product (or the one asked for): company stock, and what each
-- scope holds on its layers. notOnLayers = recorded stock no layer explains
-- (negative-stock shortfalls, history before 555): shown, never guessed.
CREATE OR REPLACE FUNCTION public.spgenericstock_byscope(p_farmid text, p_productid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'productId', p.genericproductid, 'productName', p.productname,
        'unit', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
        'companyStock', COALESCE(p.currentstock, 0),
        'onLayers', COALESCE(t.q, 0),
        'notOnLayers', COALESCE(p.currentstock, 0) - COALESCE(t.q, 0),
        'acquisitionValue', COALESCE(t.v, 0), 'deferredValue', COALESCE(t.d, 0),
        'unassigned', COALESCE(t.u, 0),
        'scopes', COALESCE(t.scopes, '[]'::jsonb),
        'layers', CASE WHEN p_productid IS NOT NULL THEN COALESCE(lay.layers, '[]'::jsonb) END)
        ORDER BY p.productname), '[]'::jsonb)
    FROM genericproducts p
    LEFT JOIN LATERAL (
        SELECT SUM(s.q) AS q, SUM(s.v) AS v, SUM(s.d) AS d, SUM(s.q) FILTER (WHERE s.k = 'Unassigned') AS u,
               jsonb_agg(jsonb_build_object('scopeKind', s.k, 'projectId', s.p,
                                            'scope', public.fngenericscope_label(p_farmid, s.k, s.p),
                                            'quantity', s.q, 'acquisitionValue', s.v, 'deferredValue', s.d,
                                            'alreadyExpensed', s.v - s.d, 'layers', s.n)
                         ORDER BY CASE s.k WHEN 'Project' THEN 1 WHEN 'General' THEN 2 ELSE 3 END,
                                  public.fngenericscope_label(p_farmid, s.k, s.p)) AS scopes
        FROM (SELECT l.scopekind AS k, l.genericprojectid AS p, SUM(l.remainingquantity) AS q,
                     SUM(l.remainingcost) AS v, SUM(l.deferredremainingcost) AS d, count(*) AS n
              FROM genericcostlayers l
              WHERE l.farmid = p_farmid AND l.genericproductid = p.genericproductid AND l.remainingquantity > 0.0000005
              GROUP BY 1, 2) s) t ON TRUE
    LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
                   'layerId', l.genericcostlayerid,
                   'source', public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL),
                   'referenceType', l.referencetype,
                   'acquired', l.acquisitiondate, 'remaining', l.remainingquantity, 'original', l.originalquantity,
                   'unitCost', l.unitcost, 'remainingCost', l.remainingcost,
                   'scopeKind', l.scopekind, 'projectId', l.genericprojectid,
                   'scope', public.fngenericscope_label(p_farmid, l.scopekind, l.genericprojectid),
                   'originalScope', public.fngenericscope_label(p_farmid, l.originalscopekind, l.originalprojectid),
                   'untouched', l.remainingquantity >= l.originalquantity - 0.0000005
                                AND NOT EXISTS (SELECT 1 FROM genericcostallocations a WHERE a.genericcostlayerid = l.genericcostlayerid))
                   ORDER BY l.acquisitiondate, l.genericcostlayerid) AS layers
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.genericproductid = p.genericproductid AND l.remainingquantity > 0.0000005) lay ON TRUE
    WHERE p.farmid = p_farmid AND COALESCE(p.isdeleted, false) = false AND p.trackinventory IS DISTINCT FROM false
      AND (p_productid IS NULL OR p.genericproductid = p_productid)
      AND (p_productid IS NOT NULL OR t.q IS NOT NULL OR COALESCE(p.currentstock, 0) <> 0);
$$;

-- ---------------------------------------------------------------------------
-- 10. Correcting who stock belongs to (NOT a transfer)
-- ---------------------------------------------------------------------------
-- Allowed: an Unassigned layer's remaining stock gets its owner; or a layer
-- nothing has touched yet was entered under the wrong scope. Stock already
-- consumed keeps the scope it was consumed under (history is not rewritten).
-- Moving stock that was rightly a project's to another project is a
-- transfer (next round), refused here.
CREATE OR REPLACE FUNCTION public.spgenericcostlayer_reassign(p_farmid text, p_layerid integer, p_tokind text,
                                                             p_toprojectid integer, p_reason text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE l genericcostlayers%ROWTYPE; v_untouched boolean;
BEGIN
    IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN
        RAISE EXCEPTION 'Give a reason for the correction.' USING ERRCODE = 'P0001';
    END IF;
    IF p_tokind NOT IN ('General', 'Project') THEN
        RAISE EXCEPTION 'Stock can be given to General or to a project.' USING ERRCODE = 'P0001';
    END IF;
    IF p_tokind = 'Project' THEN
        PERFORM public.fngenericproject_require(p_farmid, p_toprojectid);
    ELSE
        p_toprojectid := NULL;
    END IF;
    SELECT * INTO l FROM genericcostlayers WHERE genericcostlayerid = p_layerid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Stock source not found for this company.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || l.farmid || ':' || l.genericproductid));
    IF l.remainingquantity <= 0.0000005 THEN
        RAISE EXCEPTION 'Nothing of this stock is left to correct.' USING ERRCODE = 'P0001';
    END IF;
    IF l.scopekind = p_tokind AND l.genericprojectid IS NOT DISTINCT FROM p_toprojectid THEN
        RAISE EXCEPTION 'This stock already belongs to %.', public.fngenericscope_label(p_farmid, p_tokind, p_toprojectid)
            USING ERRCODE = 'P0001';
    END IF;
    v_untouched := l.remainingquantity >= l.originalquantity - 0.0000005
                   AND NOT EXISTS (SELECT 1 FROM genericcostallocations a WHERE a.genericcostlayerid = l.genericcostlayerid);
    IF l.scopekind <> 'Unassigned' AND NOT v_untouched THEN
        RAISE EXCEPTION 'This stock belongs to % and part of it has already been used, so it is not a recording error. Moving it to another project is a stock transfer.',
            public.fngenericscope_label(p_farmid, l.scopekind, l.genericprojectid) USING ERRCODE = 'P0001';
    END IF;
    IF l.referencetype = 'Purchase' AND l.scopekind <> 'Unassigned' THEN
        RAISE EXCEPTION 'Purchased stock follows its purchase line: change the purchase line''s project instead.' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO genericcostlayerscopechanges (farmid, genericcostlayerid, fromscopekind, fromprojectid, toscopekind, toprojectid,
                                              quantity, value, reason, changedby)
    VALUES (p_farmid, p_layerid, l.scopekind, l.genericprojectid, p_tokind, p_toprojectid,
            l.remainingquantity, l.remainingcost, btrim(p_reason), p_by);
    UPDATE genericcostlayers
    SET    scopekind = p_tokind, genericprojectid = p_toprojectid, scopesource = 'Correction',
           -- an untouched layer was simply entered wrong: its original scope is corrected too
           originalscopekind = CASE WHEN v_untouched THEN p_tokind ELSE originalscopekind END,
           originalprojectid = CASE WHEN v_untouched THEN p_toprojectid ELSE originalprojectid END
    WHERE  genericcostlayerid = p_layerid;
    -- an untouched manual addition: its adjustment says the same
    IF v_untouched AND l.referencetype = 'Adjustment' THEN
        UPDATE genericstockadjustments SET scopekind = p_tokind, genericprojectid = p_toprojectid
        WHERE  genericstockadjustmentid = l.referenceid AND farmid = p_farmid;
    END IF;
    RETURN public.spgenericstock_byscope(p_farmid, l.genericproductid);
END $$;

-- ---------------------------------------------------------------------------
-- 11. Backfill: existing movements, layers, allocations, loss rows
-- ---------------------------------------------------------------------------
-- purchase stock-ins -> their line, where exactly one line fits
UPDATE genericstockmovements m
SET    sourcelineid = x.itemid
FROM  (SELECT m2.genericstockmovementid AS mid, min(i.genericpurchaseitemid) AS itemid
       FROM genericstockmovements m2
       JOIN genericpurchaseitems i ON i.genericpurchaseid = m2.referenceid AND i.genericproductid = m2.genericproductid
                                  AND ABS(i.quantity * COALESCE(NULLIF(i.unitfactor, 0), 1) - m2.quantity) < 0.0000005
       WHERE m2.referencetype = 'Purchase' AND m2.quantity > 0 AND m2.sourcelineid IS NULL
       GROUP BY 1 HAVING count(*) = 1) x
WHERE  m.genericstockmovementid = x.mid;

-- layers -> the scope their movement gives (Backfill)
UPDATE genericcostlayers l
SET    scopekind = s.scopekind, genericprojectid = s.projectid,
       originalscopekind = s.scopekind, originalprojectid = s.projectid,
       scopesource = 'Backfill:' || COALESCE(s.scopesource, 'Default')
FROM   genericstockmovements m
CROSS  JOIN LATERAL public.fngenericcost_layerscope(m) s
WHERE  m.genericstockmovementid = l.sourcemovementid AND l.scopekind IS NULL;
UPDATE genericcostlayers l
SET    scopekind = public.fngenericscope_default(l.farmid), originalscopekind = public.fngenericscope_default(l.farmid),
       scopesource = 'Backfill:Default'
WHERE  l.scopekind IS NULL;

-- allocations -> the scope of the layer they drew (the best evidence there is)
UPDATE genericcostallocations a
SET    scopekind = l.scopekind, genericprojectid = l.genericprojectid
FROM   genericcostlayers l
WHERE  l.genericcostlayerid = a.genericcostlayerid AND a.scopekind IS NULL;
UPDATE genericcostallocations a
SET    scopekind = public.fngenericscope_default(a.farmid)
WHERE  a.scopekind IS NULL;

ALTER TABLE genericcostlayers ALTER COLUMN scopekind SET NOT NULL;
ALTER TABLE genericcostallocations ALTER COLUMN scopekind SET NOT NULL;
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericcostlayers_scope') THEN
        ALTER TABLE genericcostlayers ADD CONSTRAINT ck_genericcostlayers_scope
            CHECK (scopekind IN ('General', 'Project', 'Unassigned') AND (scopekind = 'Project') = (genericprojectid IS NOT NULL));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericcostallocations_scope') THEN
        ALTER TABLE genericcostallocations ADD CONSTRAINT ck_genericcostallocations_scope
            CHECK (scopekind IN ('General', 'Project', 'Unassigned') AND (scopekind = 'Project') = (genericprojectid IS NOT NULL));
    END IF;
END $$;

-- existing loss rows -> one per scope (stamped, or superseded when they span scopes)
DO $$
DECLARE v record;
BEGIN
    FOR v IN SELECT DISTINCT e.farmid, e.sourceid FROM genericexpenses e
             WHERE e.sourcetype IN ('GenericStockLossCost', 'GenericStockLossCostReversal') AND e.isdeleted = FALSE
    LOOP
        PERFORM public.spgenericcost_synclossexpenses(v.farmid, v.sourceid, 'system (587)');
    END LOOP;
END $$;
