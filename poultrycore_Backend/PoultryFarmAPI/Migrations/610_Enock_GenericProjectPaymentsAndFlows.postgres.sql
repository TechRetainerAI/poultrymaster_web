-- =============================================================================
-- 610_Enock_GenericProjectPaymentsAndFlows
-- Round 4 of project-aware inventory (spec Parts 14, 16, 18).
--  * paying ONE project's part of a sale or purchase (spec 61 / 72): a
--    payment's amount on a document may be split explicitly between that
--    document's projects (and General). Without a split nothing changes: the
--    payment follows the document's lines in proportion, as before (531/532).
--    Project receivables / payables and project cash follow the split.
--  * per-project stock flow (spec 80): what each scope acquired, received and
--    gave by transfer, sold, used, lost, got back, and holds now.
-- No stock, cost or money moves; with no splits every figure is identical.
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.p610_patch(p_fn regprocedure, p_pairs text[])
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_src text; i integer; v_n integer; v_old text; v_new text;
BEGIN
    v_src := replace(pg_get_functiondef(p_fn), E'\r\n', E'\n');
    -- the file may arrive with CRLF line ends (PowerShell apply script): normalise anchors too
    FOR i IN 1 .. array_length(p_pairs, 1) / 2 LOOP
        v_old := replace(p_pairs[2*i-1], E'\r\n', E'\n');
        v_new := replace(p_pairs[2*i], E'\r\n', E'\n');
        v_n := (length(v_src) - length(replace(v_src, v_old, ''))) / NULLIF(length(v_old), 0);
        IF v_n IS DISTINCT FROM 1 THEN
            RAISE EXCEPTION '610 patch of %: anchor % found % times: %', p_fn, i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;

-- ---------------------------------------------------------------- explicit project parts of a payment
CREATE TABLE IF NOT EXISTS genericpaymentprojectsplits (
    splitid          serial PRIMARY KEY,
    farmid           text NOT NULL,
    side             text NOT NULL CHECK (side IN ('Customer', 'Supplier')),
    paymentid        integer NOT NULL,
    documenttype     text NOT NULL CHECK (documenttype IN ('Sale', 'Purchase')),
    documentid       integer NOT NULL,
    genericprojectid integer REFERENCES genericprojects (genericprojectid),   -- NULL = General
    amount           numeric(14,2) NOT NULL CHECK (amount > 0),
    createdby        text,
    createdat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpaymentprojectsplits
    ON genericpaymentprojectsplits (farmid, side, paymentid, documenttype, documentid, COALESCE(genericprojectid, 0));
CREATE INDEX IF NOT EXISTS ix_genericpaymentprojectsplits_doc ON genericpaymentprojectsplits (farmid, documenttype, documentid);

-- Each project's (and General's) open part of a document right now.
CREATE OR REPLACE FUNCTION public.fngenericproject_documentparts(p_farmid text, p_documenttype text, p_documentid integer)
RETURNS TABLE(projectid integer, amount numeric) LANGUAGE sql STABLE AS $$
    SELECT b.projectid, SUM(b.amount)
    FROM public.fngenericproject_balances(p_farmid) b
    WHERE b.documenttype = p_documenttype AND b.documentid = p_documentid
      AND b.kind IN ('Receivable', 'Payable')
    GROUP BY 1;
$$;

-- Record which project(s) a payment's amount on one document paid.
-- p_splits: [{projectId | null (General), amount}], summing to what the payment
-- applied to that document. An empty list removes the split (back to proportional).
CREATE OR REPLACE FUNCTION public.spgenericpayment_setprojectsplit(p_farmid text, p_side text, p_paymentid integer,
    p_documentid integer, p_splits jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    v_doctype text := CASE p_side WHEN 'Customer' THEN 'Sale' WHEN 'Supplier' THEN 'Purchase' END;
    v_applied numeric;
    v_sum     numeric;
    v_x       record;
    v_open    numeric;
    v_share   numeric;
BEGIN
    IF v_doctype IS NULL THEN RAISE EXCEPTION 'Side must be Customer or Supplier.' USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngenericproject_assertenabled(p_farmid);
    IF p_side = 'Customer' THEN
        SELECT SUM(ca.amountapplied) INTO v_applied FROM customerpaymentallocation ca
        WHERE ca.module = 'generic' AND ca.farmid = p_farmid AND ca.paymentid = p_paymentid AND ca.saleid = p_documentid AND ca.status = 'Posted';
    ELSE
        SELECT SUM(sa.amountapplied) INTO v_applied FROM supplierpaymentallocation sa
        WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p_paymentid AND sa.documenttype = 'Purchase'
          AND sa.documentid = p_documentid AND sa.status = 'Posted';
    END IF;
    IF COALESCE(v_applied, 0) <= 0 THEN
        RAISE EXCEPTION 'This payment did not pay that % (or the payment was reversed).', lower(v_doctype) USING ERRCODE = 'P0001';
    END IF;

    DELETE FROM genericpaymentprojectsplits
    WHERE farmid = p_farmid AND side = p_side AND paymentid = p_paymentid AND documenttype = v_doctype AND documentid = p_documentid;
    IF p_splits IS NULL OR jsonb_typeof(p_splits) <> 'array' OR jsonb_array_length(p_splits) = 0 THEN
        RETURN jsonb_build_object('paymentId', p_paymentid, 'documentId', p_documentid, 'splits', '[]'::jsonb);
    END IF;

    SELECT SUM((x->>'amount')::numeric) INTO v_sum FROM jsonb_array_elements(p_splits) x;
    IF abs(COALESCE(v_sum, 0) - v_applied) > 0.005 THEN
        RAISE EXCEPTION 'The project parts add up to % but this payment paid % on the %.',
            trim(to_char(COALESCE(v_sum, 0), 'FM999999990.00')), trim(to_char(v_applied, 'FM999999990.00')), lower(v_doctype)
            USING ERRCODE = 'P0001';
    END IF;

    FOR v_x IN SELECT NULLIF(x->>'projectId', '')::int AS pid, (x->>'amount')::numeric AS amt FROM jsonb_array_elements(p_splits) x LOOP
        CONTINUE WHEN COALESCE(v_x.amt, 0) = 0;
        IF v_x.amt < 0 THEN RAISE EXCEPTION 'A project part cannot be negative.' USING ERRCODE = 'P0001'; END IF;
        -- the project must be on the document, and owe at least this much before this payment
        SELECT COALESCE(SUM(k.share), 0) INTO v_share FROM public.fngenericproject_keyshares(p_farmid) k
        WHERE k.keytype = v_doctype AND k.keyid = p_documentid AND k.productid IS NULL
          AND k.projectid IS NOT DISTINCT FROM v_x.pid;
        IF v_x.pid IS NULL THEN
            SELECT 1 - COALESCE(SUM(k.share), 0) INTO v_share FROM public.fngenericproject_keyshares(p_farmid) k
            WHERE k.keytype = v_doctype AND k.keyid = p_documentid AND k.productid IS NULL;
        END IF;
        IF v_share <= 0.0000001 THEN
            RAISE EXCEPTION '% has no part of this %.', public.fngenericscope_label(p_farmid, CASE WHEN v_x.pid IS NULL THEN 'General' ELSE 'Project' END, v_x.pid),
                lower(v_doctype) USING ERRCODE = 'P0001';
        END IF;
        SELECT COALESCE(SUM(dp.amount), 0) INTO v_open FROM public.fngenericproject_documentparts(p_farmid, v_doctype, p_documentid) dp
        WHERE dp.projectid IS NOT DISTINCT FROM v_x.pid;
        v_open := v_open + round(v_applied * v_share, 2);     -- what it owed before this payment
        IF v_x.amt > v_open + 0.005 THEN
            RAISE EXCEPTION '% owed only % on this % before this payment.',
                public.fngenericscope_label(p_farmid, CASE WHEN v_x.pid IS NULL THEN 'General' ELSE 'Project' END, v_x.pid),
                trim(to_char(v_open, 'FM999999990.00')), lower(v_doctype) USING ERRCODE = 'P0001';
        END IF;
        INSERT INTO genericpaymentprojectsplits (farmid, side, paymentid, documenttype, documentid, genericprojectid, amount, createdby)
        VALUES (p_farmid, p_side, p_paymentid, v_doctype, p_documentid, v_x.pid, v_x.amt, p_by);
    END LOOP;
    RETURN public.fngenericpayment_projectsplits(p_farmid, p_side, p_paymentid);
END $$;

CREATE OR REPLACE FUNCTION public.fngenericpayment_projectsplits(p_farmid text, p_side text, p_paymentid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object('paymentId', p_paymentid, 'side', p_side,
        'documents', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'documentType', d.documenttype, 'documentId', d.documentid, 'applied', d.applied, 'status', d.status,
                'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', k.projectid, 'share', round(k.share, 15),
                                                                          'label', public.fngenericscope_label(p_farmid, 'Project', k.projectid))
                                                       ORDER BY k.projectid)
                                      FROM (SELECT projectid, SUM(share) AS share FROM public.fngenericproject_keyshares(p_farmid)
                                            WHERE keytype = d.documenttype AND keyid = d.documentid AND productid IS NULL GROUP BY 1) k), '[]'::jsonb),
                'splits', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', s.genericprojectid, 'amount', s.amount,
                                         'label', public.fngenericscope_label(p_farmid, CASE WHEN s.genericprojectid IS NULL THEN 'General' ELSE 'Project' END, s.genericprojectid))
                                         ORDER BY s.genericprojectid NULLS FIRST)
                                    FROM genericpaymentprojectsplits s
                                    WHERE s.farmid = p_farmid AND s.side = p_side AND s.paymentid = p_paymentid
                                      AND s.documenttype = d.documenttype AND s.documentid = d.documentid), '[]'::jsonb))
                ORDER BY d.documentid)
            FROM (SELECT 'Sale'::text AS documenttype, ca.saleid AS documentid, SUM(ca.amountapplied) AS applied, min(ca.status) AS status
                  FROM customerpaymentallocation ca
                  WHERE p_side = 'Customer' AND ca.module = 'generic' AND ca.farmid = p_farmid AND ca.paymentid = p_paymentid
                  GROUP BY ca.saleid
                  UNION ALL
                  SELECT 'Purchase', sa.documentid, SUM(sa.amountapplied), min(sa.status)
                  FROM supplierpaymentallocation sa
                  WHERE p_side = 'Supplier' AND sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p_paymentid
                    AND sa.documenttype = 'Purchase'
                  GROUP BY sa.documentid) d), '[]'::jsonb));
$$;

DO $$
BEGIN
    -- project cash: an explicitly split payment follows its split
    PERFORM pg_temp.p610_patch('public.fngenericproject_keyshares(text)'::regprocedure, ARRAY[
        E'            SELECT ss.projectid, ca.amountapplied * ss.share AS amount\n            FROM customerpaymentallocation ca JOIN sale_share ss ON ss.keyid = ca.saleid\n            WHERE ca.module = ''generic'' AND ca.farmid = p_farmid AND ca.paymentid = p.genericcustomerpaymentid\n              AND ca.status IN (''Posted'', ''Reversed'')\n',
        E'            SELECT ss.projectid, ca.amountapplied * ss.share AS amount\n            FROM customerpaymentallocation ca JOIN sale_share ss ON ss.keyid = ca.saleid\n            WHERE ca.module = ''generic'' AND ca.farmid = p_farmid AND ca.paymentid = p.genericcustomerpaymentid\n              AND ca.status IN (''Posted'', ''Reversed'')\n'
        || E'              AND NOT EXISTS (SELECT 1 FROM genericpaymentprojectsplits sp WHERE sp.farmid = p_farmid AND sp.side = ''Customer''\n'
        || E'                              AND sp.paymentid = ca.paymentid AND sp.documenttype = ''Sale'' AND sp.documentid = ca.saleid)   -- 610\n'
        || E'            UNION ALL\n'
        || E'            -- 610: the payment paid named projects of this sale\n'
        || E'            SELECT sp.genericprojectid, sp.amount\n'
        || E'            FROM genericpaymentprojectsplits sp\n'
        || E'            WHERE sp.farmid = p_farmid AND sp.side = ''Customer'' AND sp.paymentid = p.genericcustomerpaymentid\n'
        || E'              AND sp.genericprojectid IS NOT NULL\n'
        || E'              AND EXISTS (SELECT 1 FROM customerpaymentallocation ca WHERE ca.module = ''generic'' AND ca.farmid = p_farmid\n'
        || E'                          AND ca.paymentid = sp.paymentid AND ca.saleid = sp.documentid AND ca.status IN (''Posted'', ''Reversed''))\n',
        E'            SELECT ps.projectid, sa.amountapplied * ps.share AS amount\n            FROM supplierpaymentallocation sa JOIN purchase_share ps ON ps.keyid = sa.documentid\n            WHERE sa.module = ''generic'' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid\n              AND sa.documenttype = ''Purchase'' AND sa.status IN (''Posted'', ''Reversed'')\n',
        E'            SELECT ps.projectid, sa.amountapplied * ps.share AS amount\n            FROM supplierpaymentallocation sa JOIN purchase_share ps ON ps.keyid = sa.documentid\n            WHERE sa.module = ''generic'' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid\n              AND sa.documenttype = ''Purchase'' AND sa.status IN (''Posted'', ''Reversed'')\n'
        || E'              AND NOT EXISTS (SELECT 1 FROM genericpaymentprojectsplits sp WHERE sp.farmid = p_farmid AND sp.side = ''Supplier''\n'
        || E'                              AND sp.paymentid = sa.paymentid AND sp.documenttype = ''Purchase'' AND sp.documentid = sa.documentid)   -- 610\n'
        || E'            UNION ALL\n'
        || E'            SELECT sp.genericprojectid, sp.amount\n'
        || E'            FROM genericpaymentprojectsplits sp\n'
        || E'            WHERE sp.farmid = p_farmid AND sp.side = ''Supplier'' AND sp.paymentid = p.genericsupplierpaymentid\n'
        || E'              AND sp.genericprojectid IS NOT NULL\n'
        || E'              AND EXISTS (SELECT 1 FROM supplierpaymentallocation sa WHERE sa.module = ''generic'' AND sa.farmid = p_farmid\n'
        || E'                          AND sa.paymentid = sp.paymentid AND sa.documenttype = ''Purchase'' AND sa.documentid = sp.documentid\n'
        || E'                          AND sa.status IN (''Posted'', ''Reversed''))\n'
    ]);

    -- project receivables / payables: a document's project parts move by the
    -- difference an explicit split made (zero without splits)
    PERFORM pg_temp.p610_patch('public.fngenericproject_balances(text)'::regprocedure, ARRAY[
        E'    ), parts AS (\n        SELECT d.rn, s.projectid, round(d.amount * s.share, 2) AS amount FROM d JOIN dshare s USING (rn)\n    )',
        E'    ), corr AS (\n'
        || E'        -- 610: per document and project, (paid by explicit split) - (what proportional would have said),\n'
        || E'        -- over the Posted allocations that carry a split\n'
        || E'        SELECT x.documenttype, x.documentid, x.projectid, SUM(x.delta) AS delta FROM (\n'
        || E'            SELECT al.documenttype, al.documentid, k.projectid,\n'
        || E'                   COALESCE((SELECT SUM(sp.amount) FROM genericpaymentprojectsplits sp\n'
        || E'                             WHERE sp.farmid = p_farmid AND sp.side = al.side AND sp.paymentid = al.paymentid\n'
        || E'                               AND sp.documenttype = al.documenttype AND sp.documentid = al.documentid\n'
        || E'                               AND sp.genericprojectid = k.projectid), 0) - al.applied * k.share AS delta\n'
        || E'            FROM (SELECT ''Customer''::text AS side, ca.paymentid, ''Sale''::text AS documenttype, ca.saleid AS documentid, SUM(ca.amountapplied) AS applied\n'
        || E'                  FROM customerpaymentallocation ca WHERE ca.module = ''generic'' AND ca.farmid = p_farmid AND ca.status = ''Posted''\n'
        || E'                  GROUP BY 1, 2, 3, 4\n'
        || E'                  UNION ALL\n'
        || E'                  SELECT ''Supplier'', sa.paymentid, ''Purchase'', sa.documentid, SUM(sa.amountapplied)\n'
        || E'                  FROM supplierpaymentallocation sa WHERE sa.module = ''generic'' AND sa.farmid = p_farmid AND sa.status = ''Posted''\n'
        || E'                    AND sa.documenttype = ''Purchase''\n'
        || E'                  GROUP BY 1, 2, 3, 4) al\n'
        || E'            JOIN ks k ON k.keytype = al.documenttype AND k.keyid = al.documentid\n'
        || E'            WHERE EXISTS (SELECT 1 FROM genericpaymentprojectsplits sp WHERE sp.farmid = p_farmid AND sp.side = al.side\n'
        || E'                          AND sp.paymentid = al.paymentid AND sp.documenttype = al.documenttype AND sp.documentid = al.documentid)\n'
        || E'        ) x GROUP BY 1, 2, 3\n'
        || E'    ), parts AS (\n'
        || E'        SELECT d.rn, s.projectid,\n'
        || E'               round(d.amount * s.share - COALESCE((SELECT c.delta FROM corr c WHERE c.documenttype = d.documenttype\n'
        || E'                                                     AND c.documentid = d.documentid AND c.projectid = s.projectid\n'
        || E'                                                     AND d.kind IN (''Receivable'', ''Payable'')), 0), 2) AS amount\n'
        || E'        FROM d JOIN dshare s USING (rn)\n'
        || E'    )'
    ]);

    -- Customer / Supplier Balances: each project's open amount, not only its share
    PERFORM pg_temp.p610_patch('public.spgenericproject_openbalances(text, text)'::regprocedure, ARRAY[
        E'                     AND ks.keyid = d.documentid), ''[]''::jsonb))\n',
        E'                     AND ks.keyid = d.documentid), ''[]''::jsonb),\n'
        || E'               -- 610: what each project still owes / is owed on it (explicit payment splits included)\n'
        || E'               ''projectAmounts'', COALESCE((\n'
        || E'                   SELECT jsonb_agg(jsonb_build_object(''projectId'', b.projectid, ''amount'', b.amount) ORDER BY b.projectid NULLS FIRST)\n'
        || E'                   FROM public.fngenericproject_documentparts(p_farmid, CASE d.documenttype WHEN ''Invoice'' THEN ''Sale'' ELSE d.documenttype END,\n'
        || E'                                                              d.documentid) b), ''[]''::jsonb))\n'
    ]);
END $$;

-- ---------------------------------------------------------------- per-scope stock flow
-- For one product: per scope, how stock came and went. "Acquired" is derived
-- (held + used + transferred out - transferred in), so the rows always add up.
CREATE OR REPLACE FUNCTION public.spgenericstock_scopeflows(p_farmid text, p_productid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH held AS (
        SELECT l.scopekind, l.genericprojectid, SUM(l.remainingquantity) AS qty, SUM(l.remainingcost) AS value,
               SUM(l.deferredremainingcost) AS deferred
        FROM genericcostlayers l WHERE l.farmid = p_farmid AND l.genericproductid = p_productid
        GROUP BY 1, 2
    ), used AS (
        SELECT a.scopekind, a.genericprojectid,
               public.fngenericcost_consumptioncategory(a.movementtype, a.referencetype) AS cat,
               SUM(a.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                          WHERE r.genericcostallocationid = a.genericcostallocationid), 0)) AS qty
        FROM genericcostallocations a
        WHERE a.farmid = p_farmid AND a.genericproductid = p_productid AND a.kind IN ('Draw', 'Retire', 'Provisional')
          AND a.scopekind IS NOT NULL
        GROUP BY 1, 2, 3
    ), tr AS (
        SELECT fromscopekind AS scopekind, fromprojectid AS projectid, 0::numeric AS qin, quantity AS qout
        FROM genericstocktransfers WHERE farmid = p_farmid AND genericproductid = p_productid AND status = 'Active'
        UNION ALL
        SELECT toscopekind, toprojectid, quantity, 0
        FROM genericstocktransfers WHERE farmid = p_farmid AND genericproductid = p_productid AND status = 'Active'
    ), keys AS (
        SELECT scopekind, genericprojectid AS projectid FROM held
        UNION SELECT scopekind, genericprojectid FROM used
        UNION SELECT scopekind, projectid FROM tr
    ), rows AS (
        SELECT k.scopekind, k.projectid,
               COALESCE((SELECT SUM(h.qty) FROM held h WHERE h.scopekind = k.scopekind AND h.genericprojectid IS NOT DISTINCT FROM k.projectid), 0) AS held,
               COALESCE((SELECT SUM(h.value) FROM held h WHERE h.scopekind = k.scopekind AND h.genericprojectid IS NOT DISTINCT FROM k.projectid), 0) AS value,
               COALESCE((SELECT SUM(h.deferred) FROM held h WHERE h.scopekind = k.scopekind AND h.genericprojectid IS NOT DISTINCT FROM k.projectid), 0) AS deferred,
               COALESCE((SELECT SUM(u.qty) FROM used u WHERE u.scopekind = k.scopekind AND u.genericprojectid IS NOT DISTINCT FROM k.projectid AND u.cat = 'Sold'), 0) AS sold,
               COALESCE((SELECT SUM(u.qty) FROM used u WHERE u.scopekind = k.scopekind AND u.genericprojectid IS NOT DISTINCT FROM k.projectid AND u.cat IN ('Adjustment', 'Lost')), 0) AS lost,
               COALESCE((SELECT SUM(u.qty) FROM used u WHERE u.scopekind = k.scopekind AND u.genericprojectid IS NOT DISTINCT FROM k.projectid AND u.cat NOT IN ('Sold', 'Adjustment', 'Lost', 'PurchaseReversal')), 0) AS consumed,
               COALESCE((SELECT SUM(u.qty) FROM used u WHERE u.scopekind = k.scopekind AND u.genericprojectid IS NOT DISTINCT FROM k.projectid AND u.cat = 'PurchaseReversal'), 0) AS rs,
               COALESCE((SELECT SUM(t.qin) FROM tr t WHERE t.scopekind = k.scopekind AND t.projectid IS NOT DISTINCT FROM k.projectid), 0) AS tin,
               COALESCE((SELECT SUM(t.qout) FROM tr t WHERE t.scopekind = k.scopekind AND t.projectid IS NOT DISTINCT FROM k.projectid), 0) AS tout
        FROM keys k
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'scopeKind', r.scopekind, 'projectId', r.projectid,
               'scope', public.fngenericscope_label(p_farmid, r.scopekind, r.projectid),
               'acquired', r.held + r.sold + r.lost + r.consumed + r.rs + r.tout - r.tin,
               'returnedToSupplier', r.rs,
               'transferredIn', r.tin, 'transferredOut', r.tout,
               'sold', r.sold, 'lost', r.lost, 'used', r.consumed,
               'held', r.held, 'acquisitionValue', r.value, 'deferredValue', r.deferred)
             ORDER BY CASE r.scopekind WHEN 'General' THEN 0 WHEN 'Project' THEN 1 ELSE 2 END, r.projectid), '[]'::jsonb)
    FROM rows r;
$$;
