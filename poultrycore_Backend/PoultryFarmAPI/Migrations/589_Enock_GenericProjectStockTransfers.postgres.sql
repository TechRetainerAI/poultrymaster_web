-- =============================================================================
-- 589_Enock_GenericProjectStockTransfers
--
-- Generic engine only. Round 2 of project-aware inventory: transferring stock
-- between General, projects / contracts and (as a source) Unassigned.
--
-- A transfer is NOT a sale, purchase, loss or adjustment pair. Company stock,
-- company acquisition value, cash, payables, receivables, revenue and expense
-- are all unchanged. What changes is who owns the stock:
--
--   * the source cost layer is SPLIT: the transferred part becomes a new layer
--     in the destination scope with the SAME purchase, supplier, acquisition
--     date, unit cost, recognition policy and deferred share; the source layer
--     shrinks by exactly that much (original and remaining alike). Every
--     per-purchase total (usage, expense sync, deferred reconciliation, lots)
--     is a sum over the pieces, so none of them moves.
--   * a layer moved WHOLE (nothing taken from it yet, all of it transferred)
--     simply changes scope.
--   * the new layer's sourcemovementid is the transfer's own zero-quantity
--     'ProjectTransfer' movement, so joins on sourcemovementid never see two
--     layers for one purchase movement; that keeps the running balance intact
--     and gives the Stock Movements page one row per transfer.
--   * stock that was already expensed stays expensed where it was, unless the
--     user explicitly moves that cost too: then two non-cash rows (-X source,
--     +X destination, same category) move it, company total unchanged.
--   * reversal merges every piece back, only while the destination has not
--     used any of it (sold, lost, used, transferred on); otherwise it lists
--     what used it. History is kept: transfer, lines, both movements.
--   * purchase / manual-addition reversal refuses while part of that stock
--     sits in another scope through an active transfer.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericstocktransfers (
    genericstocktransferid serial PRIMARY KEY,
    farmid             text NOT NULL,
    genericproductid   integer NOT NULL,
    fromscopekind      text NOT NULL,
    fromprojectid      integer,
    toscopekind        text NOT NULL,
    toprojectid        integer,
    quantity           numeric(18,6) NOT NULL CHECK (quantity > 0),
    acquisitionvalue   numeric(14,2) NOT NULL DEFAULT 0,
    deferredvalue      numeric(14,2) NOT NULL DEFAULT 0,
    expensedvalue      numeric(14,2) NOT NULL DEFAULT 0,
    moveexpensedcost   boolean NOT NULL DEFAULT false,
    method             text NOT NULL DEFAULT 'Costing',
    transferdate       timestamp NOT NULL,
    reason             text NOT NULL,
    notes              text,
    status             text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Reversed')),
    movementid         integer,
    reversalmovementid integer,
    reversedat         timestamp,
    reversedby         text,
    reversalreason     text,
    requestkey         text,
    createdby          text,
    createdat          timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    CONSTRAINT ck_genericstocktransfers_from CHECK (fromscopekind IN ('General', 'Project', 'Unassigned')
                                                   AND (fromscopekind = 'Project') = (fromprojectid IS NOT NULL)),
    CONSTRAINT ck_genericstocktransfers_to CHECK (toscopekind IN ('General', 'Project')
                                                 AND (toscopekind = 'Project') = (toprojectid IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_genericstocktransfers_farm ON genericstocktransfers (farmid, genericproductid, transferdate);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericstocktransfers_requestkey ON genericstocktransfers (farmid, requestkey) WHERE requestkey IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericstocktransferlines (
    genericstocktransferlineid serial PRIMARY KEY,
    genericstocktransferid integer NOT NULL REFERENCES genericstocktransfers (genericstocktransferid),
    farmid          text NOT NULL,
    sourcelayerid   integer NOT NULL,
    newlayerid      integer NOT NULL,      -- = sourcelayerid when the whole layer moved
    wholelayer      boolean NOT NULL DEFAULT false,
    quantity        numeric(18,6) NOT NULL CHECK (quantity > 0),
    unitcost        numeric(18,6) NOT NULL,
    cost            numeric(14,2) NOT NULL,
    deferredcost    numeric(14,2) NOT NULL,
    expensedcost    numeric(14,2) NOT NULL,
    acquisitiondate timestamp,
    source          text
);
CREATE INDEX IF NOT EXISTS ix_genericstocktransferlines_transfer ON genericstocktransferlines (genericstocktransferid);
CREATE INDEX IF NOT EXISTS ix_genericstocktransferlines_layers ON genericstocktransferlines (sourcelayerid, newlayerid);

ALTER TABLE genericcostlayers ADD COLUMN IF NOT EXISTS splitfromlayerid integer;
ALTER TABLE genericcostlayers ADD COLUMN IF NOT EXISTS transferid integer;

-- one layer per stock-in movement still holds for every ORIGINAL layer; the
-- pieces a transfer splits off share the transfer's movement.
ALTER TABLE genericcostlayers DROP CONSTRAINT IF EXISTS genericcostlayers_sourcemovementid_key;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericcostlayers_sourcemovement ON genericcostlayers (sourcemovementid) WHERE splitfromlayerid IS NULL;
CREATE INDEX IF NOT EXISTS ix_genericcostlayers_sourcemovement_all ON genericcostlayers (sourcemovementid);

CREATE OR REPLACE FUNCTION public.fngenericstocktransfer_reference(p_id integer)
 RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT 'TRF-' || lpad(p_id::text, 5, '0') $$;

-- ---------------------------------------------------------------------------
-- 2. Which layers a transfer takes (preview and post share this)
-- ---------------------------------------------------------------------------
-- Costing order inside the source scope (the product's FIFO / LIFO / HIFO), or
-- the layers the user picked. Only stock acquired by the transfer date.
CREATE OR REPLACE FUNCTION public.fngenericstocktransfer_pick(p_farmid text, p_productid integer, p_kind text, p_projectid integer,
                                                              p_qty numeric, p_date timestamp, p_layers jsonb)
 RETURNS TABLE (layerid integer, take numeric)
 LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_method text := public.fngenericcost_method(p_farmid, p_productid);
    v_left   numeric := p_qty;
    v_l      record;
    v_want   numeric;
BEGIN
    IF p_layers IS NOT NULL AND jsonb_typeof(p_layers) = 'array' AND jsonb_array_length(p_layers) > 0 THEN
        FOR v_l IN
            SELECT l.genericcostlayerid, l.remainingquantity, l.scopekind, l.genericprojectid, l.acquisitiondate,
                   SUM(NULLIF(x->>'quantity', '')::numeric) AS want
            FROM   jsonb_array_elements(p_layers) x
            JOIN   genericcostlayers l ON l.genericcostlayerid = NULLIF(x->>'layerId', '')::integer
                                       AND l.farmid = p_farmid AND l.genericproductid = p_productid
            WHERE  COALESCE(NULLIF(x->>'quantity', '')::numeric, 0) > 0
            GROUP  BY 1, 2, 3, 4, 5
        LOOP
            IF v_l.scopekind <> p_kind OR v_l.genericprojectid IS DISTINCT FROM p_projectid THEN
                RAISE EXCEPTION 'A chosen stock source does not belong to %.', public.fngenericscope_label(p_farmid, p_kind, p_projectid)
                    USING ERRCODE = 'P0001';
            END IF;
            IF v_l.want > v_l.remainingquantity + 0.0000005 THEN
                RAISE EXCEPTION 'A chosen stock source has only % left.', trim(to_char(v_l.remainingquantity, 'FM999999990.###'))
                    USING ERRCODE = 'P0001';
            END IF;
            IF v_l.acquisitiondate::date > p_date::date THEN
                RAISE EXCEPTION 'A chosen stock source was acquired after the transfer date.' USING ERRCODE = 'P0001';
            END IF;
            layerid := v_l.genericcostlayerid; take := v_l.want; RETURN NEXT;
            v_left := v_left - v_l.want;
        END LOOP;
        IF ABS(v_left) > 0.0005 THEN
            RAISE EXCEPTION 'The quantities chosen from each source must add up to the quantity transferred.' USING ERRCODE = 'P0001';
        END IF;
        RETURN;
    END IF;

    FOR v_l IN
        SELECT l.genericcostlayerid, l.remainingquantity FROM genericcostlayers l
        WHERE  l.farmid = p_farmid AND l.genericproductid = p_productid AND l.remainingquantity > 0
          AND  l.scopekind = p_kind AND l.genericprojectid IS NOT DISTINCT FROM p_projectid
          AND  l.acquisitiondate::date <= p_date::date
        ORDER  BY CASE WHEN v_method = 'FIFO' THEN l.acquisitiondate END ASC,
                  CASE WHEN v_method = 'LIFO' THEN l.acquisitiondate END DESC,
                  CASE WHEN v_method = 'HIFO' THEN l.unitcost END DESC,
                  CASE WHEN v_method = 'LIFO' THEN l.genericcostlayerid END DESC,
                  l.genericcostlayerid ASC
    LOOP
        EXIT WHEN v_left <= 0.0000005;
        v_want := LEAST(v_left, v_l.remainingquantity);
        layerid := v_l.genericcostlayerid; take := v_want; RETURN NEXT;
        v_left := v_left - v_want;
    END LOOP;
    IF v_left > 0.0000005 THEN
        RAISE EXCEPTION 'ScopeShort: % has only % of this item on hand by that date, so % cannot be transferred. Stock by scope: %.',
            public.fngenericscope_label(p_farmid, p_kind, p_projectid), trim(to_char(p_qty - v_left, 'FM999999990.###')),
            trim(to_char(p_qty, 'FM999999990.###')),
            COALESCE(public.fngenericstock_scopesummary(p_farmid, p_productid), 'none on record')
            USING ERRCODE = 'P0001';
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Detail of one transfer (also the post / preview / reversal result)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericstocktransfer_detail(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'transferId', t.genericstocktransferid,
        'reference', public.fngenericstocktransfer_reference(t.genericstocktransferid),
        'productId', t.genericproductid, 'productName', p.productname,
        'unit', COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units'),
        'fromScopeKind', t.fromscopekind, 'fromProjectId', t.fromprojectid,
        'fromScope', public.fngenericscope_label(t.farmid, t.fromscopekind, t.fromprojectid),
        'toScopeKind', t.toscopekind, 'toProjectId', t.toprojectid,
        'toScope', public.fngenericscope_label(t.farmid, t.toscopekind, t.toprojectid),
        'quantity', t.quantity, 'acquisitionValue', t.acquisitionvalue, 'deferredValue', t.deferredvalue,
        'alreadyExpensed', t.expensedvalue, 'moveExpensedCost', t.moveexpensedcost,
        'expenseMoved', CASE WHEN t.moveexpensedcost THEN t.expensedvalue ELSE 0 END,
        'method', t.method, 'transferDate', t.transferdate, 'reason', t.reason, 'notes', t.notes,
        'status', t.status, 'movementId', t.movementid, 'reversalMovementId', t.reversalmovementid,
        'reversedAt', t.reversedat, 'reversedBy', COALESCE(public.fngeneric_username(t.reversedby), t.reversedby),
        'reversalReason', t.reversalreason,
        'createdBy', COALESCE(public.fngeneric_username(t.createdby), t.createdby), 'createdAt', t.createdat,
        'cashImpact', 0, 'revenueImpact', 0, 'expenseImpact', 0, 'payableImpact', 0, 'receivableImpact', 0,
        'companyStockChange', 0,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                     'sourceLayerId', x.sourcelayerid, 'newLayerId', x.newlayerid, 'wholeLayer', x.wholelayer,
                     'source', x.source, 'acquired', x.acquisitiondate, 'quantity', x.quantity, 'unitCost', x.unitcost,
                     'cost', x.cost, 'deferredCost', x.deferredcost, 'alreadyExpensed', x.expensedcost)
                     ORDER BY x.genericstocktransferlineid)
                   FROM genericstocktransferlines x WHERE x.genericstocktransferid = t.genericstocktransferid), '[]'::jsonb),
        'fingerprint', md5(concat_ws('|', t.genericproductid, t.fromscopekind, t.fromprojectid, t.toscopekind, t.toprojectid, t.quantity,
                       (SELECT string_agg(concat_ws(':', x.sourcelayerid, x.quantity, x.cost, x.deferredcost), ',' ORDER BY x.genericstocktransferlineid)
                        FROM genericstocktransferlines x WHERE x.genericstocktransferid = t.genericstocktransferid))))
    FROM genericstocktransfers t JOIN genericproducts p ON p.genericproductid = t.genericproductid
    WHERE t.farmid = p_farmid AND t.genericstocktransferid = p_id;
$$;

-- ---------------------------------------------------------------------------
-- 4. Post (or preview) a transfer
-- ---------------------------------------------------------------------------
-- input: productId, from {kind, projectId}, to {kind, projectId}, quantity,
--        date, reason, notes, sourceLayers [{layerId, quantity}] (optional),
--        moveExpensedCost (bool), requestKey, expectedFingerprint
CREATE OR REPLACE FUNCTION public.spgenericstocktransfer_post(p_farmid text, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_prod    integer := NULLIF(p_input->>'productId', '')::integer;
    v_fk      text    := NULLIF(btrim(p_input->'from'->>'kind'), '');
    v_fp      integer := NULLIF(p_input->'from'->>'projectId', '')::integer;
    v_tk      text    := NULLIF(btrim(p_input->'to'->>'kind'), '');
    v_tp      integer := NULLIF(p_input->'to'->>'projectId', '')::integer;
    v_qty     numeric := NULLIF(p_input->>'quantity', '')::numeric;
    v_why     text    := NULLIF(btrim(p_input->>'reason'), '');
    v_notes   text    := NULLIF(btrim(p_input->>'notes'), '');
    v_dateraw text    := NULLIF(btrim(p_input->>'date'), '');
    v_layers  jsonb   := p_input->'sourceLayers';
    v_moveexp boolean := COALESCE((p_input->>'moveExpensedCost')::boolean, false);
    v_key     text    := NULLIF(btrim(p_input->>'requestKey'), '');
    v_expfp   text    := NULLIF(btrim(p_input->>'expectedFingerprint'), '');
    pr        record;
    v_date    timestamp;
    v_id      integer;
    v_mid     integer;
    v_pick    record;
    l         genericcostlayers%ROWTYPE;
    v_cost    numeric;
    v_def     numeric;
    v_odt     numeric;
    v_newid   integer;
    v_whole   boolean;
    v_tot     numeric := 0;
    v_totdef  numeric := 0;
    v_totexp  numeric := 0;
    v_res     jsonb;
    v_status  text;
    v_cat     integer;
    v_ex      genericstocktransfers%ROWTYPE;
BEGIN
    IF v_key IS NOT NULL AND NOT p_preview THEN
        SELECT * INTO v_ex FROM genericstocktransfers WHERE farmid = p_farmid AND requestkey = v_key;
        IF FOUND THEN
            RETURN public.fngenericstocktransfer_detail(p_farmid, v_ex.genericstocktransferid)
                   || jsonb_build_object('duplicate', true, 'preview', false);
        END IF;
    END IF;

    IF NOT public.fngenericproject_enabled(p_farmid) THEN
        RAISE EXCEPTION 'Projects & Contracts is switched off for this company, so stock has no project to move between.' USING ERRCODE = 'P0001';
    END IF;
    IF v_prod IS NULL THEN RAISE EXCEPTION 'Choose an item.' USING ERRCODE = 'P0001'; END IF;
    SELECT p.genericproductid, p.productname, COALESCE(p.currentstock, 0) AS stock, p.trackinventory,
           COALESCE(p.isdeleted, false) AS isdeleted, COALESCE(NULLIF(btrim(p.unitofmeasure), ''), 'units') AS unit
    INTO   pr FROM genericproducts p WHERE p.genericproductid = v_prod AND p.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR pr.isdeleted THEN RAISE EXCEPTION 'Item not found for this company.' USING ERRCODE = 'P0001'; END IF;
    IF pr.trackinventory = FALSE THEN RAISE EXCEPTION '% does not track stock.', pr.productname USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || p_farmid || ':' || v_prod));

    IF v_fk IS NULL OR v_fk NOT IN ('General', 'Project', 'Unassigned') THEN
        RAISE EXCEPTION 'Choose where the stock comes from: General, Unassigned or a project.' USING ERRCODE = 'P0001';
    END IF;
    IF v_tk IS NULL OR v_tk NOT IN ('General', 'Project') THEN
        RAISE EXCEPTION 'Choose where the stock goes: General company inventory or a project.' USING ERRCODE = 'P0001';
    END IF;
    IF v_fk = 'Project' THEN
        IF v_fp IS NULL THEN RAISE EXCEPTION 'Choose the project the stock comes from.' USING ERRCODE = 'P0001'; END IF;
        PERFORM public.fngenericproject_require(p_farmid, v_fp);
    ELSE v_fp := NULL; END IF;
    IF v_tk = 'Project' THEN
        IF v_tp IS NULL THEN RAISE EXCEPTION 'Choose the project the stock goes to.' USING ERRCODE = 'P0001'; END IF;
        SELECT status INTO v_status FROM public.fngenericproject_require(p_farmid, v_tp);
        IF v_status IN ('Completed', 'Cancelled', 'Closed') THEN
            RAISE EXCEPTION '% is %: stock cannot be transferred into it.',
                public.fngenericscope_label(p_farmid, 'Project', v_tp), lower(v_status) USING ERRCODE = 'P0001';
        END IF;
    ELSE v_tp := NULL; END IF;
    IF v_fk = v_tk AND v_fp IS NOT DISTINCT FROM v_tp THEN
        RAISE EXCEPTION 'The stock already belongs to %. Choose a different destination.',
            public.fngenericscope_label(p_farmid, v_tk, v_tp) USING ERRCODE = 'P0001';
    END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Enter a quantity greater than zero.' USING ERRCODE = 'P0001'; END IF;
    IF v_why IS NULL OR length(v_why) < 3 THEN RAISE EXCEPTION 'Give a reason for the transfer.' USING ERRCODE = 'P0001'; END IF;
    IF v_dateraw IS NOT NULL AND v_dateraw::date > (now() at time zone 'utc')::date + 1 THEN
        RAISE EXCEPTION 'A transfer cannot be dated in the future.' USING ERRCODE = 'P0001';
    END IF;
    v_date := CASE WHEN v_dateraw IS NULL OR v_dateraw::date >= (now() at time zone 'utc')::date
                   THEN (now() at time zone 'utc') ELSE v_dateraw::date::timestamp END;

    BEGIN
        INSERT INTO genericstocktransfers (farmid, genericproductid, fromscopekind, fromprojectid, toscopekind, toprojectid, quantity,
                                           moveexpensedcost, method, transferdate, reason, notes, requestkey, createdby)
        VALUES (p_farmid, v_prod, v_fk, v_fp, v_tk, v_tp, v_qty, v_moveexp,
                CASE WHEN jsonb_typeof(v_layers) = 'array' AND jsonb_array_length(v_layers) > 0 THEN 'Chosen'
                     ELSE public.fngenericcost_method(p_farmid, v_prod) END,
                v_date, v_why, v_notes, CASE WHEN p_preview THEN NULL ELSE v_key END, p_by)
        RETURNING genericstocktransferid INTO v_id;

        -- the movement: zero quantity, the company total does not change
        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, notes, createdby, approvedby, approvedat)
        VALUES (p_farmid, v_prod, v_date, 'ProjectTransfer', 0, NULL, 0, 'StockTransfer', v_id,
                left('Transfer ' || public.fngenericscope_label(p_farmid, v_fk, v_fp) || ' -> '
                     || public.fngenericscope_label(p_farmid, v_tk, v_tp) || ': ' || v_why, 400),
                v_notes, p_by, p_by, (now() at time zone 'utc'))
        RETURNING genericstockmovementid INTO v_mid;
        UPDATE genericstocktransfers SET movementid = v_mid WHERE genericstocktransferid = v_id;

        FOR v_pick IN SELECT * FROM public.fngenericstocktransfer_pick(p_farmid, v_prod, v_fk, v_fp, v_qty, v_date, v_layers) LOOP
            SELECT * INTO l FROM genericcostlayers WHERE genericcostlayerid = v_pick.layerid FOR UPDATE;
            v_whole := v_pick.take >= l.originalquantity - 0.0000005;
            v_cost  := CASE WHEN v_pick.take >= l.remainingquantity - 0.0000005 THEN l.remainingcost ELSE ROUND(v_pick.take * l.unitcost, 2) END;
            v_def   := public.fngenericcost_deferredshare(l, v_pick.take);

            IF v_whole THEN
                -- nothing taken from this layer yet and all of it moves: it changes owner
                UPDATE genericcostlayers SET scopekind = v_tk, genericprojectid = v_tp, scopesource = 'Transfer', transferid = v_id
                WHERE genericcostlayerid = l.genericcostlayerid;
                v_newid := l.genericcostlayerid;
            ELSE
                v_odt := CASE WHEN l.originaldeferredtotalcost IS NULL THEN NULL
                              ELSE ROUND(l.originaldeferredtotalcost * v_pick.take / l.originalquantity, 2) END;
                UPDATE genericcostlayers
                SET    originalquantity      = originalquantity - v_pick.take,
                       remainingquantity     = CASE WHEN v_pick.take >= remainingquantity - 0.0000005 THEN 0 ELSE remainingquantity - v_pick.take END,
                       totalcost             = totalcost - v_cost,
                       remainingcost         = CASE WHEN v_pick.take >= remainingquantity - 0.0000005 THEN 0 ELSE remainingcost - v_cost END,
                       deferredtotalcost     = deferredtotalcost - v_def,
                       deferredremainingcost = CASE WHEN v_pick.take >= remainingquantity - 0.0000005 THEN 0 ELSE deferredremainingcost - v_def END,
                       originaldeferredtotalcost = CASE WHEN v_odt IS NULL THEN originaldeferredtotalcost ELSE originaldeferredtotalcost - v_odt END
                WHERE  genericcostlayerid = l.genericcostlayerid;
                INSERT INTO genericcostlayers (farmid, genericproductid, sourcemovementid, sourcetype, referencetype, referenceid, purchaseid,
                                               supplierid, acquisitiondate, originalquantity, remainingquantity, unitcost, totalcost,
                                               remainingcost, costbasis, recognitionpolicy, deferredtotalcost, deferredremainingcost,
                                               isbackfilled, recognitionstamped, originaldeferredtotalcost, currentrecognitionpolicy,
                                               lastrecognitionadjustmentid, costsource, needsvaluation, recognitionstatus,
                                               scopekind, genericprojectid, originalscopekind, originalprojectid, scopesource,
                                               splitfromlayerid, transferid)
                VALUES (l.farmid, l.genericproductid, v_mid, l.sourcetype, l.referencetype, l.referenceid, l.purchaseid,
                        l.supplierid, l.acquisitiondate, v_pick.take, v_pick.take, l.unitcost, v_cost,
                        v_cost, l.costbasis, l.recognitionpolicy, v_def, v_def,
                        l.isbackfilled, l.recognitionstamped, v_odt, l.currentrecognitionpolicy,
                        l.lastrecognitionadjustmentid, l.costsource, l.needsvaluation, l.recognitionstatus,
                        v_tk, v_tp, v_tk, v_tp, 'Transfer', l.genericcostlayerid, v_id)
                RETURNING genericcostlayerid INTO v_newid;
                -- the scope trigger fills a NULL original project from the current one
                UPDATE genericcostlayers SET originalprojectid = v_tp WHERE genericcostlayerid = v_newid;
            END IF;

            INSERT INTO genericstocktransferlines (genericstocktransferid, farmid, sourcelayerid, newlayerid, wholelayer, quantity, unitcost,
                                                   cost, deferredcost, expensedcost, acquisitiondate, source)
            VALUES (v_id, p_farmid, l.genericcostlayerid, v_newid, v_whole, v_pick.take, l.unitcost, v_cost, v_def,
                    GREATEST(v_cost - v_def, 0), l.acquisitiondate,
                    public.fngenericcost_label(l.sourcetype, l.referencetype, l.referenceid, NULL));
            v_tot := v_tot + v_cost; v_totdef := v_totdef + v_def; v_totexp := v_totexp + GREATEST(v_cost - v_def, 0);
        END LOOP;

        UPDATE genericstocktransfers SET acquisitionvalue = v_tot, deferredvalue = v_totdef, expensedvalue = v_totexp,
                                         moveexpensedcost = v_moveexp AND v_totexp > 0
        WHERE genericstocktransferid = v_id;
        UPDATE genericstockmovements SET totalcostvalue = 0 WHERE genericstockmovementid = v_mid;

        -- optional: the already-expensed part follows the stock (non-cash, nets to 0)
        IF v_moveexp AND v_totexp > 0 THEN
            v_cat := public.spgenericexpensecategory_ensurenamed(p_farmid, 'Project Cost Reallocations',
                     'Automatic: cost already expensed, moved between projects with transferred stock. Nets to zero for the company.');
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                         genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                         sourcetype, sourceid, amountpaid, costscopekey)
            SELECT p_farmid, v_date, v_cat,
                   left(x.label || ': ' || pr.productname || ' (' || public.fngenericstocktransfer_reference(v_id) || ')', 500),
                   x.amt, 'NonCash', NULL, 'Approved',
                   'Non-cash: cost of transferred stock that was already expensed, moved with the stock. The company total does not change.',
                   COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() at time zone 'utc'),
                   'GenericStockTransferCost', v_id, x.amt, x.k
            FROM (VALUES ('Expensed stock cost moved to ' || public.fngenericscope_label(p_farmid, v_tk, v_tp), -v_totexp,
                          public.fngenericscope_key(v_fk, v_fp)),
                         ('Expensed stock cost moved from ' || public.fngenericscope_label(p_farmid, v_fk, v_fp), v_totexp,
                          public.fngenericscope_key(v_tk, v_tp))) x(label, amt, k);
        END IF;

        v_res := public.fngenericstocktransfer_detail(p_farmid, v_id);
        IF p_preview THEN
            RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW';
        END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'transferId', NULL, 'reference', NULL, 'movementId', NULL,
                                           'fromAvailable', public.fngenericstock_scopeqty(p_farmid, v_prod, v_fk, v_fp));
    END;

    IF v_expfp IS NOT NULL AND v_expfp IS DISTINCT FROM v_res->>'fingerprint' THEN
        RAISE EXCEPTION 'ImpactChanged: The stock or its costs changed since the preview. Review the new impact and transfer again.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN v_res || jsonb_build_object('preview', false);
END $$;

-- ---------------------------------------------------------------------------
-- 5. Can a transfer be reversed? (only while the destination has not used it)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericstocktransfer_reversalstate(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH t AS (SELECT * FROM genericstocktransfers WHERE farmid = p_farmid AND genericstocktransferid = p_id),
    ln AS (
        SELECT x.*, l.genericcostlayerid AS lid, l.remainingquantity, l.originalquantity, l.transferid AS ltransfer,
               l.currentrecognitionpolicy AS lpolicy, pl.currentrecognitionpolicy AS ppolicy
        FROM genericstocktransferlines x
        JOIN t ON t.genericstocktransferid = x.genericstocktransferid
        LEFT JOIN genericcostlayers l ON l.genericcostlayerid = x.newlayerid
        LEFT JOIN genericcostlayers pl ON pl.genericcostlayerid = x.sourcelayerid AND NOT x.wholelayer
    ),
    used AS (       -- what the destination did with it since
        -- net of what came back (a reversed loss, a customer return): only stock
        -- still used counts. A whole layer moves only while untouched, so every
        -- allocation on it is later than the transfer.
        SELECT a.consumermovementid, m.movementdate, m.movementtype, m.referencetype, m.referenceid,
               SUM(a.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                          WHERE r.genericcostallocationid = a.genericcostallocationid), 0)) AS qty
        FROM ln JOIN genericcostallocations a ON a.genericcostlayerid = ln.newlayerid AND a.kind IN ('Draw', 'Retire', 'Provisional')
        JOIN genericstockmovements m ON m.genericstockmovementid = a.consumermovementid
        GROUP BY 1, 2, 3, 4, 5
        HAVING SUM(a.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                          WHERE r.genericcostallocationid = a.genericcostallocationid), 0)) > 0.0000005
    ),
    onward AS (     -- transferred on to somewhere else
        SELECT DISTINCT tr.genericstocktransferid, tr.transferdate, tr.quantity,
               public.fngenericscope_label(tr.farmid, tr.toscopekind, tr.toprojectid) AS dest
        FROM ln JOIN genericcostlayers c ON c.splitfromlayerid = ln.newlayerid OR (c.genericcostlayerid = ln.newlayerid AND c.transferid <> p_id)
        JOIN genericstocktransfers tr ON tr.genericstocktransferid = c.transferid AND tr.status = 'Active'
    ),
    deps AS (
        SELECT jsonb_build_object('category', CASE u.referencetype WHEN 'Sale' THEN 'Sold' WHEN 'Adjustment' THEN 'Adjustment'
                                                                  WHEN 'InternalUse' THEN 'InternalUse' ELSE 'Other' END,
                                  'label', CASE u.referencetype WHEN 'Sale' THEN 'Sale #' || u.referenceid
                                                                WHEN 'Adjustment' THEN public.fngenericstockadj_reference(u.referenceid)
                                                                WHEN 'InternalUse' THEN 'Internal use #' || u.referenceid
                                                                ELSE COALESCE(u.referencetype, u.movementtype) || COALESCE(' #' || u.referenceid, '') END,
                                  'movementId', u.consumermovementid, 'date', u.movementdate,
                                  'referenceType', u.referencetype, 'referenceId', u.referenceid, 'quantity', u.qty) AS d,
               u.movementdate AS ord
        FROM used u
        UNION ALL
        SELECT jsonb_build_object('category', 'Transferred', 'label', public.fngenericstocktransfer_reference(o.genericstocktransferid) || ' to ' || o.dest,
                                  'movementId', NULL, 'date', o.transferdate, 'referenceType', 'StockTransfer',
                                  'referenceId', o.genericstocktransferid, 'quantity', o.quantity), o.transferdate
        FROM onward o
    ),
    bl AS (
        SELECT jsonb_build_object('code', 'AlreadyReversed', 'message', 'This transfer has already been reversed.') AS b
        FROM t WHERE t.status = 'Reversed'
        UNION ALL
        SELECT jsonb_build_object('code', 'Used', 'message',
               'Part of the transferred stock has since been used by ' || public.fngenericscope_label(t.farmid, t.toscopekind, t.toprojectid)
               || ' (sold, lost, used or transferred on), so it cannot all be moved back. Reverse those first, or transfer the remaining stock back as a new transfer.')
        FROM t WHERE t.status = 'Active' AND (EXISTS (SELECT 1 FROM deps)
                OR EXISTS (SELECT 1 FROM ln WHERE ln.lid IS NULL OR ln.remainingquantity < ln.quantity - 0.0000005
                                               OR ln.originalquantity < ln.quantity - 0.0000005))
        UNION ALL
        SELECT jsonb_build_object('code', 'RecognitionChanged', 'message',
               'The expense treatment of this stock was changed after the transfer (recognition adjustment), so its pieces no longer match. Move it back with a new transfer instead.')
        FROM t WHERE t.status = 'Active' AND EXISTS (
            SELECT 1 FROM ln WHERE ln.ppolicy IS DISTINCT FROM ln.lpolicy AND NOT ln.wholelayer
            UNION ALL
            SELECT 1 FROM ln JOIN genericcostrecognitionadjustmentlines al ON al.genericcostlayerid = ln.newlayerid AND NOT ln.wholelayer)
    )
    SELECT jsonb_build_object(
        'found', EXISTS (SELECT 1 FROM t),
        'eligible', EXISTS (SELECT 1 FROM t) AND NOT EXISTS (SELECT 1 FROM bl),
        'blockers', COALESCE((SELECT jsonb_agg(b) FROM bl), '[]'::jsonb),
        'dependencies', COALESCE((SELECT jsonb_agg(d ORDER BY ord) FROM deps), '[]'::jsonb));
$$;

-- ---------------------------------------------------------------------------
-- 6. Reverse a transfer: every piece goes back into the layer it came from
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericstocktransfer_reverse(p_farmid text, p_id integer, p_reason text, p_by text,
                                                                 p_preview boolean DEFAULT false)
 RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    t       genericstocktransfers%ROWTYPE;
    v_state jsonb;
    x       genericstocktransferlines%ROWTYPE;
    c       genericcostlayers%ROWTYPE;
    v_mid   integer;
    v_res   jsonb;
    v_now   timestamp := (now() at time zone 'utc');
BEGIN
    SELECT * INTO t FROM genericstocktransfers WHERE farmid = p_farmid AND genericstocktransferid = p_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Transfer not found for this company.' USING ERRCODE = 'P0001'; END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || p_farmid || ':' || t.genericproductid));
    v_state := public.fngenericstocktransfer_reversalstate(p_farmid, p_id);
    IF NOT (v_state->>'eligible')::boolean THEN
        IF p_preview THEN
            RETURN public.fngenericstocktransfer_detail(p_farmid, p_id) || jsonb_build_object('preview', true, 'state', v_state);
        END IF;
        RAISE EXCEPTION '%', v_state->'blockers'->0->>'message' USING ERRCODE = 'P0001';
    END IF;
    IF NOT p_preview AND (p_reason IS NULL OR length(btrim(p_reason)) < 3) THEN
        RAISE EXCEPTION 'Give a reason for the reversal.' USING ERRCODE = 'P0001';
    END IF;

    BEGIN
        FOR x IN SELECT * FROM genericstocktransferlines WHERE genericstocktransferid = p_id ORDER BY genericstocktransferlineid DESC LOOP
            IF x.wholelayer THEN
                UPDATE genericcostlayers SET scopekind = t.fromscopekind, genericprojectid = t.fromprojectid,
                                             scopesource = 'TransferReversed', transferid = NULL
                WHERE genericcostlayerid = x.newlayerid;
            ELSE
                SELECT * INTO c FROM genericcostlayers WHERE genericcostlayerid = x.newlayerid FOR UPDATE;
                UPDATE genericcostlayers
                SET    originalquantity      = originalquantity + c.originalquantity,
                       remainingquantity     = remainingquantity + c.remainingquantity,
                       totalcost             = totalcost + c.totalcost,
                       remainingcost         = remainingcost + c.remainingcost,
                       deferredtotalcost     = deferredtotalcost + c.deferredtotalcost,
                       deferredremainingcost = deferredremainingcost + c.deferredremainingcost,
                       originaldeferredtotalcost = CASE WHEN originaldeferredtotalcost IS NULL AND c.originaldeferredtotalcost IS NULL THEN NULL
                                                        ELSE COALESCE(originaldeferredtotalcost, deferredtotalcost)
                                                             + COALESCE(c.originaldeferredtotalcost, c.deferredtotalcost) END
                WHERE  genericcostlayerid = x.sourcelayerid;
                -- the piece's own history (a loss later reversed, a customer return)
                -- now reads against the layer it merges into; every allocation keeps
                -- its own scope snapshot, so the project it happened in is not lost.
                UPDATE genericcostallocations  SET genericcostlayerid = x.sourcelayerid WHERE genericcostlayerid = c.genericcostlayerid;
                UPDATE genericcostrestorations SET genericcostlayerid = x.sourcelayerid WHERE genericcostlayerid = c.genericcostlayerid;
                DELETE FROM genericcostlayers WHERE genericcostlayerid = c.genericcostlayerid;
            END IF;
        END LOOP;

        INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, totalcostvalue,
                                           referencetype, referenceid, reason, notes, createdby, approvedby, approvedat)
        VALUES (p_farmid, t.genericproductid, v_now, 'ProjectTransferReversal', 0, NULL, 0, 'StockTransfer', p_id,
                left('Transfer ' || public.fngenericstocktransfer_reference(p_id) || ' reversed: ' || COALESCE(btrim(p_reason), ''), 400),
                NULL, p_by, p_by, v_now)
        RETURNING genericstockmovementid INTO v_mid;

        -- the moved expensed cost goes back too (append-only, dated today)
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                     genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                     sourcetype, sourceid, amountpaid, costscopekey)
        SELECT e.farmid, v_now, e.genericexpensecategoryid,
               left('Reversed: ' || e.description, 500), -e.amount, 'NonCash', NULL, 'Approved',
               'Non-cash: the stock transfer was reversed, so the expensed cost it moved goes back.',
               COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), v_now,
               'GenericStockTransferCostReversal', p_id, -e.amount, e.costscopekey
        FROM genericexpenses e
        WHERE e.farmid = p_farmid AND e.sourcetype = 'GenericStockTransferCost' AND e.sourceid = p_id AND e.isdeleted = FALSE;

        UPDATE genericstocktransfers
        SET status = 'Reversed', reversalmovementid = v_mid, reversedat = v_now, reversedby = p_by, reversalreason = btrim(p_reason)
        WHERE genericstocktransferid = p_id;

        v_res := public.fngenericstocktransfer_detail(p_farmid, p_id);
        IF p_preview THEN RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW'; END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'status', 'Active', 'state', v_state);
    END;
    RETURN v_res || jsonb_build_object('preview', false, 'state', v_state);
END $$;

-- list of transfers (Stock by project page, Stock Movements detail)
CREATE OR REPLACE FUNCTION public.spgenericstocktransfer_list(p_farmid text, p_productid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(public.fngenericstocktransfer_detail(p_farmid, t.genericstocktransferid)
                              ORDER BY t.transferdate DESC, t.genericstocktransferid DESC), '[]'::jsonb)
    FROM genericstocktransfers t
    WHERE t.farmid = p_farmid AND (p_productid IS NULL OR t.genericproductid = p_productid);
$$;

-- ---------------------------------------------------------------------------
-- 7. Reversing the SOURCE (purchase / manual addition / production) waits for
--    the transfer: the stock now sits in another project. (555 retire + guard)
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
    -- 589: part of this stock was transferred to another scope
    SELECT string_agg(DISTINCT public.fngenericstocktransfer_reference(tr.genericstocktransferid) || ' ('
                      || public.fngenericscope_label(tr.farmid, tr.toscopekind, tr.toprojectid) || ')', ', ')
    INTO   v_refs
    FROM   genericcostlayers s
    JOIN   genericstockmovements sm ON sm.genericstockmovementid = s.sourcemovementid
    JOIN   genericcostlayers x ON x.genericcostlayerid = s.genericcostlayerid OR x.splitfromlayerid = s.genericcostlayerid
    JOIN   genericstocktransfers tr ON tr.genericstocktransferid = x.transferid AND tr.status = 'Active'
    WHERE  s.farmid = p_m.farmid AND s.genericproductid = p_m.genericproductid AND sm.quantity > 0
      AND  ((p_productionno IS NOT NULL AND sm.movementtype = 'Production' AND sm.reason = 'Production record #' || p_productionno)
         OR (p_productionno IS NULL AND s.referencetype = p_m.referencetype AND s.referenceid = p_m.referenceid));
    IF v_refs IS NOT NULL THEN
        RAISE EXCEPTION 'TransferredStock: Part of this stock was transferred to another project by %. Reverse that transfer first.', v_refs
            USING ERRCODE = 'P0001';
    END IF;

    FOR v_l IN
        SELECT l.* FROM genericcostlayers l
        JOIN   genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
        WHERE  l.farmid = p_m.farmid AND l.genericproductid = p_m.genericproductid AND l.remainingquantity > 0
          AND  sm.quantity > 0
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
        -- a source reversed at source (purchase / bale / production) is not a
        -- P&L event: recognizedcost 0.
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
-- 8. Moved expensed cost follows its project in the project P&L / labels,
--    and the short-scope messages point to a transfer.
-- ---------------------------------------------------------------------------
DO $patch$
DECLARE v_def text; v_new text; f text;
BEGIN
    FOREACH f IN ARRAY ARRAY['public.fngenericproject_keyshares', 'public.spgenericproject_labels'] LOOP
        v_def := pg_get_functiondef(f::regproc);
        CONTINUE WHEN position('GenericStockTransferCost' IN v_def) > 0;
        v_new := replace(v_def, 'IN (''GenericStockLossCost'', ''GenericStockLossCostReversal'')',
                         'IN (''GenericStockLossCost'', ''GenericStockLossCostReversal'', ''GenericStockTransferCost'', ''GenericStockTransferCostReversal'')');
        IF v_new = v_def THEN RAISE EXCEPTION '589: % changed; patch by hand.', f; END IF;
        EXECUTE v_new;
    END LOOP;

    v_def := pg_get_functiondef('public.fngenericcost_draw'::regproc);
    IF position('transfer stock to it first' IN v_def) = 0 THEN
        v_new := replace(v_def, 'Choose "All projects", or the scope that holds the stock.',
                                'Choose "All projects" or the scope that holds the stock, or transfer stock to it first.');
        IF v_new = v_def THEN RAISE EXCEPTION '589: fngenericcost_draw changed; patch by hand.'; END IF;
        EXECUTE v_new;
    END IF;
    v_def := pg_get_functiondef('public.fngenericstockadj_apply'::regproc);
    IF position('Transfer stock to it first' IN v_def) = 0 THEN
        v_new := replace(v_def, 'so % cannot be removed from it. Stock by scope: %.',
                                'so % cannot be removed from it. Stock by scope: %. Transfer stock to it first, or remove from "All projects".');
        IF v_new = v_def THEN RAISE EXCEPTION '589: fngenericstockadj_apply changed; patch by hand.'; END IF;
        EXECUTE v_new;
    END IF;
END $patch$;

-- ---------------------------------------------------------------------------
-- 9. Stock Movements list: a transfer is one row (scopes -q / +q), with its
--    TRF reference and Active / Reversed / Reversal status. (587 list + 589)
-- ---------------------------------------------------------------------------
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
        -- 589: a transfer between projects (zero quantity: company stock unchanged)
        'isTransfer', tr.genericstocktransferid IS NOT NULL,
        'transferId', tr.genericstocktransferid,
        'transferFrom', CASE WHEN tr.genericstocktransferid IS NOT NULL THEN public.fngenericscope_label(p_farmid, tr.fromscopekind, tr.fromprojectid) END,
        'transferTo', CASE WHEN tr.genericstocktransferid IS NOT NULL THEN public.fngenericscope_label(p_farmid, tr.toscopekind, tr.toprojectid) END,
        'transferQuantity', tr.quantity,
        'adjustmentId', a.genericstockadjustmentid,
        'reference', CASE WHEN a.genericstockadjustmentid IS NOT NULL THEN public.fngenericstockadj_reference(a.genericstockadjustmentid)
                          WHEN tr.genericstocktransferid IS NOT NULL THEN public.fngenericstocktransfer_reference(tr.genericstocktransferid) END,
        'operation', a.operation, 'reasonCode', a.reasoncode,
        'reasonLabel', CASE WHEN a.reasoncode IS NOT NULL THEN public.fngenericstockadj_reasonlabel(a.reasoncode)
                            WHEN f.movementtype = 'ProjectTransfer' THEN 'Transfer between projects'
                            WHEN f.movementtype = 'ProjectTransferReversal' THEN 'Transfer reversed' END,
        'isCorrection', COALESCE(a.iscorrection, false),
        'reversesMovementId', f.reversesmovementid,
        'reversedByMovementId', rv.genericstockmovementid,
        'reversalReason', COALESCE(a.reversalreason, CASE WHEN f.movementtype = 'ProjectTransfer' THEN tr.reversalreason END),
        'status', CASE WHEN f.movementtype = 'ProjectTransferReversal' THEN 'Reversal'
                       WHEN f.movementtype = 'ProjectTransfer' THEN CASE WHEN tr.status = 'Reversed' THEN 'Reversed' ELSE 'Active' END
                       WHEN f.reversesmovementid IS NOT NULL THEN 'Reversal'
                       WHEN rv.genericstockmovementid IS NOT NULL THEN 'Reversed'
                       WHEN a.genericstockadjustmentid IS NOT NULL THEN 'Active' END,
        'acquisitionValue', COALESCE(tr.acquisitionvalue, al.cost, ly.totalcost, rs.cost),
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
    LEFT   JOIN genericstocktransfers tr ON f.referencetype = 'StockTransfer' AND tr.genericstocktransferid = f.referenceid AND tr.farmid = p_farmid
    -- 589: the movement's own layer (a transfer's split-off pieces share its movement)
    LEFT   JOIN LATERAL (SELECT l1.* FROM genericcostlayers l1
                         WHERE l1.sourcemovementid = f.genericstockmovementid AND l1.splitfromlayerid IS NULL
                         LIMIT 1) ly ON f.movementtype NOT IN ('ProjectTransfer', 'ProjectTransferReversal')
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
                  FROM genericcostlayers l WHERE l.sourcemovementid = f.genericstockmovementid AND l.splitfromlayerid IS NULL
                    AND f.movementtype NOT IN ('ProjectTransfer', 'ProjectTransferReversal')
                  UNION ALL
                  -- 589: a transfer takes from one scope and gives to another
                  SELECT CASE WHEN g.sgn < 0 THEN tr.fromscopekind ELSE tr.toscopekind END,
                         CASE WHEN g.sgn < 0 THEN tr.fromprojectid ELSE tr.toprojectid END,
                         g.sgn * tr.quantity, g.sgn * tr.acquisitionvalue, 0
                  FROM (VALUES (-1), (1)) g(sgn)
                  WHERE tr.genericstocktransferid IS NOT NULL AND f.movementtype = 'ProjectTransfer'
                  UNION ALL
                  SELECT CASE WHEN g.sgn < 0 THEN tr.toscopekind ELSE tr.fromscopekind END,
                         CASE WHEN g.sgn < 0 THEN tr.toprojectid ELSE tr.fromprojectid END,
                         g.sgn * tr.quantity, g.sgn * tr.acquisitionvalue, 0
                  FROM (VALUES (-1), (1)) g(sgn)
                  WHERE tr.genericstocktransferid IS NOT NULL AND f.movementtype = 'ProjectTransferReversal'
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

-- ---------------------------------------------------------------------------
-- 10. Stock by project shows transferred-in stock; a transferred layer is not
--     "corrected", it is transferred back (587 functions + 589)
-- ---------------------------------------------------------------------------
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
                                AND NOT EXISTS (SELECT 1 FROM genericcostallocations a WHERE a.genericcostlayerid = l.genericcostlayerid),
                   -- 589: stock that arrived by transfer
                   'transferId', l.transferid,
                   'transferReference', CASE WHEN l.transferid IS NOT NULL THEN public.fngenericstocktransfer_reference(l.transferid) END,
                   'transferredFrom', (SELECT public.fngenericscope_label(p_farmid, t.fromscopekind, t.fromprojectid)
                                       FROM genericstocktransfers t WHERE t.genericstocktransferid = l.transferid))
                   ORDER BY l.acquisitiondate, l.genericcostlayerid) AS layers
        FROM genericcostlayers l
        WHERE l.farmid = p_farmid AND l.genericproductid = p.genericproductid AND l.remainingquantity > 0.0000005) lay ON TRUE
    WHERE p.farmid = p_farmid AND COALESCE(p.isdeleted, false) = false AND p.trackinventory IS DISTINCT FROM false
      AND (p_productid IS NULL OR p.genericproductid = p_productid)
      AND (p_productid IS NOT NULL OR t.q IS NOT NULL OR COALESCE(p.currentstock, 0) <> 0);
$$;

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
    -- 589: stock that came by transfer goes back by reversing (or transferring) it
    IF l.transferid IS NOT NULL THEN
        RAISE EXCEPTION 'This stock was moved here by transfer %. Reverse that transfer, or transfer the stock on.',
            public.fngenericstocktransfer_reference(l.transferid) USING ERRCODE = 'P0001';
    END IF;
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
        RAISE EXCEPTION 'This stock belongs to % and part of it has already been used, so it is not a recording error. Use Transfer stock to move it to another project.',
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
