-- =============================================================================
-- 609_Enock_GenericSaleReturns
-- Spec Part 17: return items against the ACTUAL sale line.
--  * "Return items" on an approved sale: pick lines and quantities. Each line's
--    stock goes back into the very layers (and so the project) that line's own
--    SaleOut drew -- a laptop sold from Contract 2 never lands in Contract 1.
--  * money from the sale's own stored figures, never today's prices: the line
--    amount (after its line discount) less its share of the header discount
--    is the revenue taken back; plus its share of the tax is what the customer
--    is owed. Shares are by line amount, the same basis the P&L used.
--  * the customer is credited (sale balance first, any excess is customer
--    credit), or the money is refunded from a cash account (walk-in sales),
--    never both: a refund is recorded once.
--  * cost of goods sold shrinks per project automatically (the restore feeds
--    the 608 per-scope rows). "Damaged" returns come back and are written off
--    at once as a loss of that line's project.
--  * P&L: a 'Sales returns' revenue line per returned line, on its project.
--  * a sale with returns is not reversed whole or reopened: return the rest.
-- =============================================================================

CREATE OR REPLACE FUNCTION pg_temp.p609_patch(p_fn regprocedure, p_pairs text[])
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
            RAISE EXCEPTION '609 patch of %: anchor % found % times: %', p_fn, i, v_n, left(v_old, 120);
        END IF;
        v_src := replace(v_src, v_old, v_new);
    END LOOP;
    EXECUTE v_src;
END $$;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS genericsalereturns (
    salereturnid     serial PRIMARY KEY,
    farmid           text NOT NULL,
    genericsaleid    integer NOT NULL REFERENCES genericsales (genericsaleid),
    returndate       timestamp NOT NULL,
    handling         text NOT NULL CHECK (handling IN ('Credit', 'Refund')),
    genericcashaccountid integer,
    revenueamount    numeric(14,2) NOT NULL,     -- revenue taken back (excl. tax)
    taxamount        numeric(14,2) NOT NULL,
    creditamount     numeric(14,2) NOT NULL,     -- revenue + tax: what the customer is owed
    reason           text NOT NULL,
    notes            text,
    cashtransactionid integer,
    requestkey       text,
    createdby        text,
    createdat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericsalereturns_requestkey ON genericsalereturns (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericsalereturns_sale ON genericsalereturns (farmid, genericsaleid);

CREATE TABLE IF NOT EXISTS genericsalereturnlines (
    salereturnlineid serial PRIMARY KEY,
    salereturnid     integer NOT NULL REFERENCES genericsalereturns (salereturnid),
    farmid           text NOT NULL,
    genericsaleid    integer NOT NULL,
    genericsaleitemid integer NOT NULL REFERENCES genericsaleitems (genericsaleitemid),
    quantity         numeric(18,6) NOT NULL CHECK (quantity > 0),   -- in the line's sale unit
    condition        text NOT NULL DEFAULT 'Resaleable' CHECK (condition IN ('Resaleable', 'Damaged')),
    lineamount       numeric(14,2) NOT NULL,     -- line total share (after line discount)
    headerdiscount   numeric(14,2) NOT NULL,
    revenueamount    numeric(14,2) NOT NULL,
    taxamount        numeric(14,2) NOT NULL,
    creditamount     numeric(14,2) NOT NULL,
    movementid       integer,
    lossmovementids  integer[]
);
CREATE INDEX IF NOT EXISTS ix_genericsalereturnlines_item ON genericsalereturnlines (genericsaleitemid);

-- which sale line a SaleOut / ReturnIn belongs to; which SaleOut a return restores
ALTER TABLE genericstockmovements ADD COLUMN IF NOT EXISTS genericsaleitemid integer;
ALTER TABLE genericstockmovements ADD COLUMN IF NOT EXISTS restoresmovementid integer;

-- history: pair each sale's SaleOut rows with its lines (same product, same base
-- quantity, in order) -- the approval wrote one per line, in line order.
WITH m AS (
    SELECT m.genericstockmovementid, m.referenceid, m.genericproductid, -m.quantity AS q,
           row_number() OVER (PARTITION BY m.referenceid, m.genericproductid, -m.quantity ORDER BY m.genericstockmovementid) AS rn
    FROM genericstockmovements m
    WHERE m.referencetype = 'Sale' AND m.movementtype = 'SaleOut' AND m.genericsaleitemid IS NULL
), i AS (
    SELECT i.genericsaleitemid, i.genericsaleid, i.genericproductid, i.quantity * COALESCE(i.unitfactor, 1) AS q,
           row_number() OVER (PARTITION BY i.genericsaleid, i.genericproductid, i.quantity * COALESCE(i.unitfactor, 1) ORDER BY i.genericsaleitemid) AS rn
    FROM genericsaleitems i WHERE i.itemtype = 'Product'
)
UPDATE genericstockmovements x SET genericsaleitemid = i.genericsaleitemid
FROM m JOIN i ON i.genericsaleid = m.referenceid AND i.genericproductid = m.genericproductid AND i.q = m.q AND i.rn = m.rn
WHERE x.genericstockmovementid = m.genericstockmovementid;

DO $$
BEGIN
    -- the approval stamps each SaleOut with its line
    PERFORM pg_temp.p609_patch('public.spgenericsale_approve(integer, text, text)'::regprocedure, ARRAY[
        E'        consumescopekind, consumeprojectid, consumefallback\n    )',
        E'        consumescopekind, consumeprojectid, consumefallback, genericsaleitemid\n    )',
        E'           sc.scopekind, sc.projectid, COALESCE(sc.fallback, false)\n',
        E'           sc.scopekind, sc.projectid, COALESCE(sc.fallback, false), i.genericsaleitemid\n'
    ]);
    -- a line return restores only what THAT line drew
    PERFORM pg_temp.p609_patch('public.fngenericcost_restore(genericstockmovements, numeric)'::regprocedure, ARRAY[
        E'          AND  a.kind IN (''Draw'', ''Provisional'')\n',
        E'          AND  a.kind IN (''Draw'', ''Provisional'')\n          AND  (p_m.restoresmovementid IS NULL OR a.consumermovementid = p_m.restoresmovementid)   -- 609\n'
    ]);
END $$;

CREATE OR REPLACE FUNCTION public.fngenericsale_hasreturns(p_farmid text, p_saleid integer)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM genericsalereturns r WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid);
$$;

CREATE OR REPLACE FUNCTION public.fngenericsalereturn_reference(p_id integer) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT 'RTN-' || lpad(p_id::text, 5, '0');
$$;

CREATE OR REPLACE FUNCTION public.fngenericsalereturn_detail(p_farmid text, p_id integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'returnId', r.salereturnid, 'reference', public.fngenericsalereturn_reference(r.salereturnid),
        'saleId', r.genericsaleid, 'date', r.returndate, 'handling', r.handling, 'cashAccountId', r.genericcashaccountid,
        'revenueAmount', r.revenueamount, 'taxAmount', r.taxamount, 'creditAmount', r.creditamount,
        'reason', r.reason, 'notes', r.notes, 'createdBy', r.createdby, 'createdAt', r.createdat,
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'saleItemId', rl.genericsaleitemid,
            'description', COALESCE(NULLIF(i.description, ''), p.productname, sv.servicename),
            'quantity', rl.quantity, 'condition', rl.condition, 'lineAmount', rl.lineamount,
            'headerDiscount', rl.headerdiscount, 'revenueAmount', rl.revenueamount, 'taxAmount', rl.taxamount,
            'creditAmount', rl.creditamount,
            'scopes', (SELECT jsonb_agg(DISTINCT public.fngenericscope_label(p_farmid, a.scopekind, a.genericprojectid))
                       FROM genericcostrestorations cr JOIN genericcostallocations a ON a.genericcostallocationid = cr.genericcostallocationid
                       WHERE cr.restoringmovementid = rl.movementid),
            'cost', (SELECT COALESCE(SUM(cr.cost), 0) FROM genericcostrestorations cr WHERE cr.restoringmovementid = rl.movementid))
            ORDER BY rl.salereturnlineid)
            FROM genericsalereturnlines rl JOIN genericsaleitems i ON i.genericsaleitemid = rl.genericsaleitemid
            LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
            LEFT JOIN genericservices sv ON sv.genericserviceid = i.genericserviceid
            WHERE rl.salereturnid = r.salereturnid), '[]'::jsonb))
    FROM genericsalereturns r WHERE r.salereturnid = p_id AND r.farmid = p_farmid;
$$;

-- What each line of a sale can still return, with its money per unit.
CREATE OR REPLACE FUNCTION public.fngenericsale_returnable(p_farmid text, p_saleid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    WITH s AS (
        SELECT * FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid AND NOT COALESCE(isdeleted, false)
    ), l AS (
        SELECT i.*, s.subtotalamount, s.discountamount AS hdisc, s.taxamount AS htax,
               COALESCE((SELECT SUM(rl.quantity) FROM genericsalereturnlines rl WHERE rl.genericsaleitemid = i.genericsaleitemid), 0) AS returned
        FROM genericsaleitems i JOIN s ON s.genericsaleid = i.genericsaleid
    )
    SELECT jsonb_build_object(
        'saleId', p_saleid,
        'status', (SELECT status FROM s),
        'customerId', (SELECT genericcustomerid FROM s),
        'hasCustomer', (SELECT genericcustomerid IS NOT NULL FROM s),
        'paid', (SELECT GREATEST(totalamount - COALESCE(balance, 0), 0) FROM s),
        'refunded', COALESCE((SELECT SUM(r.creditamount) FROM genericsalereturns r WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid AND r.handling = 'Refund'), 0),
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
            'saleItemId', l.genericsaleitemid, 'itemType', l.itemtype, 'productId', l.genericproductid,
            'description', COALESCE(NULLIF(l.description, ''), p.productname, sv.servicename),
            'unit', COALESCE(l.saleunit, p.unitofmeasure, 'units'),
            'quantity', l.quantity, 'returned', l.returned, 'returnable', GREATEST(l.quantity - l.returned, 0),
            'unitPrice', l.unitprice, 'lineTotal', l.linetotal,
            'project', (SELECT string_agg(pr.name, ', ') FROM genericprojectallocations a JOIN genericprojects pr ON pr.genericprojectid = a.genericprojectid
                        WHERE a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = 'SaleLine' AND a.sourceid = p_saleid
                          AND a.sourcelineid = l.genericsaleitemid),
            -- per unit, from the sale's own figures
            'creditPerUnit', CASE WHEN l.quantity > 0 AND l.subtotalamount <> 0 THEN
                round((l.linetotal - l.hdisc * l.linetotal / l.subtotalamount + COALESCE(l.htax, 0) * l.linetotal / l.subtotalamount) / l.quantity, 6)
                WHEN l.quantity > 0 THEN round(l.linetotal / l.quantity, 6) ELSE 0 END)
            ORDER BY l.genericsaleitemid)
            FROM l LEFT JOIN genericproducts p ON p.genericproductid = l.genericproductid
                   LEFT JOIN genericservices sv ON sv.genericserviceid = l.genericserviceid), '[]'::jsonb),
        'returns', COALESCE((SELECT jsonb_agg(public.fngenericsalereturn_detail(p_farmid, r.salereturnid) ORDER BY r.salereturnid)
                             FROM genericsalereturns r WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid), '[]'::jsonb));
$$;

-- input: {lines: [{saleItemId, quantity, condition}], handling: Credit|Refund,
--         cashAccountId, reason, notes, date, requestKey}
CREATE OR REPLACE FUNCTION public.spgenericsale_return(p_farmid text, p_saleid integer, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE
    s        genericsales%ROWTYPE;
    v_id     integer;
    v_ln     record;
    v_i      genericsaleitems%ROWTYPE;
    v_qty    numeric;
    v_frac   numeric;
    v_la     numeric; v_hd numeric; v_rev numeric; v_tax numeric; v_cr numeric;
    v_trev   numeric := 0; v_ttax numeric := 0; v_tcr numeric := 0;
    v_handling text := COALESCE(NULLIF(p_input->>'handling', ''), 'Credit');
    v_acct   integer := NULLIF(p_input->>'cashAccountId', '')::int;
    v_reason text := btrim(COALESCE(p_input->>'reason', ''));
    v_date   timestamp := COALESCE(NULLIF(p_input->>'date', '')::timestamp, (now() AT TIME ZONE 'utc'));
    v_now    timestamp := (now() AT TIME ZONE 'utc');
    v_key    text := NULLIF(p_input->>'requestKey', '');
    v_out    integer; v_mv integer; v_bal numeric; v_paid numeric; v_tx integer;
    v_sc     record; v_loss integer[]; v_ref text; v_res jsonb; v_cust integer;
    v_mvrow  genericstockmovements%ROWTYPE;
BEGIN
    IF v_key IS NOT NULL THEN
        SELECT salereturnid INTO v_id FROM genericsalereturns WHERE farmid = p_farmid AND requestkey = v_key;
        IF v_id IS NOT NULL THEN RETURN public.fngenericsalereturn_detail(p_farmid, v_id) || '{"duplicate": true}'::jsonb; END IF;
    END IF;
    SELECT * INTO s FROM genericsales WHERE genericsaleid = p_saleid AND farmid = p_farmid AND NOT COALESCE(isdeleted, false) FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That sale was not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF s.status <> 'Approved' THEN
        RAISE EXCEPTION 'Only an approved sale can take a return (this one is %).', s.status USING ERRCODE = 'P0001';
    END IF;
    IF length(v_reason) < 3 THEN RAISE EXCEPTION 'Give a reason for the return.' USING ERRCODE = 'P0001'; END IF;
    IF v_date::date > (now() AT TIME ZONE 'utc')::date THEN RAISE EXCEPTION 'A return cannot be dated in the future.' USING ERRCODE = 'P0001'; END IF;
    IF v_date::date < s.saledate::date THEN RAISE EXCEPTION 'A return cannot be dated before the sale.' USING ERRCODE = 'P0001'; END IF;
    IF v_handling NOT IN ('Credit', 'Refund') THEN RAISE EXCEPTION 'Choose Credit the customer or Refund the money.' USING ERRCODE = 'P0001'; END IF;
    IF v_handling = 'Credit' AND s.genericcustomerid IS NULL THEN
        RAISE EXCEPTION 'A walk-in sale has no customer account to credit: refund the money instead.' USING ERRCODE = 'P0001';
    END IF;
    IF v_handling = 'Refund' AND v_acct IS NULL THEN RAISE EXCEPTION 'Choose the cash account the refund is paid from.' USING ERRCODE = 'P0001'; END IF;
    IF jsonb_typeof(p_input->'lines') <> 'array' OR jsonb_array_length(p_input->'lines') = 0 THEN
        RAISE EXCEPTION 'Choose at least one item to return.' USING ERRCODE = 'P0001';
    END IF;

    BEGIN
        INSERT INTO genericsalereturns (farmid, genericsaleid, returndate, handling, genericcashaccountid, revenueamount, taxamount,
                                        creditamount, reason, notes, requestkey, createdby)
        VALUES (p_farmid, p_saleid, v_date, v_handling, CASE WHEN v_handling = 'Refund' THEN v_acct END, 0, 0, 0,
                v_reason, NULLIF(btrim(p_input->>'notes'), ''), v_key, p_by)
        RETURNING salereturnid INTO v_id;
        v_ref := public.fngenericsalereturn_reference(v_id);

        FOR v_ln IN SELECT (x->>'saleItemId')::int AS itemid, (x->>'quantity')::numeric AS qty,
                           COALESCE(NULLIF(x->>'condition', ''), 'Resaleable') AS cond
                    FROM jsonb_array_elements(p_input->'lines') x
        LOOP
            CONTINUE WHEN COALESCE(v_ln.qty, 0) = 0;
            IF v_ln.qty < 0 THEN RAISE EXCEPTION 'A returned quantity cannot be negative.' USING ERRCODE = 'P0001'; END IF;
            SELECT * INTO v_i FROM genericsaleitems WHERE genericsaleitemid = v_ln.itemid AND genericsaleid = p_saleid;
            IF NOT FOUND THEN RAISE EXCEPTION 'That line is not on this sale.' USING ERRCODE = 'P0001'; END IF;
            SELECT v_i.quantity - COALESCE(SUM(rl.quantity), 0) INTO v_qty FROM genericsalereturnlines rl WHERE rl.genericsaleitemid = v_ln.itemid;
            IF v_ln.qty > v_qty + 0.0000005 THEN
                RAISE EXCEPTION 'ReturnTooMuch: only % of "%" can still be returned.', trim(to_char(v_qty, 'FM999999990.###')),
                    COALESCE(NULLIF(v_i.description, ''), 'this line') USING ERRCODE = 'P0001';
            END IF;
            IF v_ln.cond NOT IN ('Resaleable', 'Damaged') THEN RAISE EXCEPTION 'Condition must be Resaleable or Damaged.' USING ERRCODE = 'P0001'; END IF;

            -- money: the sale's own figures, shares by line amount
            v_frac := v_ln.qty / v_i.quantity;
            v_la   := round(v_i.linetotal * v_frac, 2);
            v_hd   := CASE WHEN s.subtotalamount <> 0 THEN round(COALESCE(s.discountamount, 0) * v_i.linetotal / s.subtotalamount * v_frac, 2) ELSE 0 END;
            v_tax  := CASE WHEN s.subtotalamount <> 0 THEN round(COALESCE(s.taxamount, 0) * v_i.linetotal / s.subtotalamount * v_frac, 2) ELSE 0 END;
            v_rev  := v_la - v_hd;
            v_cr   := v_rev + v_tax;
            v_trev := v_trev + v_rev; v_ttax := v_ttax + v_tax; v_tcr := v_tcr + v_cr;

            v_mv := NULL; v_loss := NULL;
            IF v_i.itemtype = 'Product' AND EXISTS (SELECT 1 FROM genericproducts p WHERE p.genericproductid = v_i.genericproductid AND p.trackinventory) THEN
                SELECT genericstockmovementid INTO v_out FROM genericstockmovements
                WHERE referencetype = 'Sale' AND referenceid = p_saleid AND movementtype = 'SaleOut' AND genericsaleitemid = v_ln.itemid
                ORDER BY genericstockmovementid LIMIT 1;
                INSERT INTO genericstockmovements (farmid, genericproductid, movementdate, movementtype, quantity, unitcost, unitsellingprice,
                                                   totalcostvalue, referencetype, referenceid, reason, createdby, approvedby, approvedat,
                                                   genericsaleitemid, restoresmovementid)
                SELECT p_farmid, v_i.genericproductid, v_date, 'ReturnIn', v_ln.qty * COALESCE(v_i.unitfactor, 1),
                       o.unitcost, o.unitsellingprice, abs(COALESCE(o.totalcostvalue, 0)) * v_frac,
                       'Sale', p_saleid, v_ref || ': returned from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid),
                       p_by, p_by, v_now, v_ln.itemid, v_out
                FROM (SELECT v_out AS id) x LEFT JOIN genericstockmovements o ON o.genericstockmovementid = x.id
                RETURNING genericstockmovementid INTO v_mv;
                UPDATE genericproducts SET currentstock = currentstock + v_ln.qty * COALESCE(v_i.unitfactor, 1), updatedat = v_now
                WHERE genericproductid = v_i.genericproductid AND farmid = p_farmid;

                IF v_ln.cond = 'Damaged' THEN
                    -- back into its own project, then written off there
                    FOR v_sc IN
                        SELECT a.scopekind, a.genericprojectid, SUM(cr.quantity) AS q
                        FROM genericcostrestorations cr JOIN genericcostallocations a ON a.genericcostallocationid = cr.genericcostallocationid
                        WHERE cr.restoringmovementid = v_mv GROUP BY 1, 2
                    LOOP
                        v_res := public.spgenericstockmove_post(p_farmid, jsonb_build_object(
                                     'productId', v_i.genericproductid, 'operation', 'Remove', 'quantity', v_sc.q,
                                     'reasonCode', 'Damaged', 'date', v_date,
                                     'reason', v_ref || ': returned damaged',
                                     'notes', v_ref || ': returned damaged from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid),
                                     'scope', jsonb_build_object('kind', v_sc.scopekind, 'projectId', v_sc.genericprojectid)), p_by, false);
                        v_loss := array_append(v_loss, (v_res->>'movementId')::int);
                    END LOOP;
                END IF;
            END IF;

            INSERT INTO genericsalereturnlines (salereturnid, farmid, genericsaleid, genericsaleitemid, quantity, condition,
                                                lineamount, headerdiscount, revenueamount, taxamount, creditamount, movementid, lossmovementids)
            VALUES (v_id, p_farmid, p_saleid, v_ln.itemid, v_ln.qty, v_ln.cond, v_la, v_hd, v_rev, v_tax, v_cr, v_mv, v_loss);
        END LOOP;
        IF v_tcr = 0 AND NOT EXISTS (SELECT 1 FROM genericsalereturnlines WHERE salereturnid = v_id) THEN
            RAISE EXCEPTION 'Choose at least one item to return.' USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericsalereturns SET revenueamount = v_trev, taxamount = v_ttax, creditamount = v_tcr WHERE salereturnid = v_id;

        v_cust := s.genericcustomerid;
        IF v_handling = 'Credit' THEN
            -- the sale's open balance first; the rest is customer credit (ledger below)
            UPDATE genericsales SET balance = GREATEST(COALESCE(balance, 0) - v_tcr, 0),
                   paymentstatus = CASE WHEN GREATEST(COALESCE(balance, 0) - v_tcr, 0) = 0 THEN 'Paid' ELSE paymentstatus END,
                   updatedat = v_now
            WHERE genericsaleid = p_saleid;
            PERFORM fngenericcustomer_postledger(p_farmid, v_cust, 'SaleReturn', p_saleid, NULL, 0, v_tcr,
                v_ref || ': items returned from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid) || ' -- ' || v_reason, p_by);
        ELSE
            v_paid := GREATEST(s.totalamount - COALESCE(s.balance, 0), 0)
                    - COALESCE((SELECT SUM(r.creditamount) FROM genericsalereturns r
                                WHERE r.farmid = p_farmid AND r.genericsaleid = p_saleid AND r.handling = 'Refund' AND r.salereturnid <> v_id), 0);
            IF v_tcr > v_paid + 0.005 THEN
                RAISE EXCEPTION 'Only % was paid on this sale and not yet refunded; credit the customer for the rest.',
                    trim(to_char(GREATEST(v_paid, 0), 'FM999999990.00')) USING ERRCODE = 'P0001';
            END IF;
            SELECT a.currentbalance - v_tcr INTO v_bal FROM genericcashaccounts a
            WHERE a.genericcashaccountid = v_acct AND a.farmid = p_farmid FOR UPDATE;
            IF v_bal IS NULL THEN RAISE EXCEPTION 'That cash account was not found in this company.' USING ERRCODE = 'P0001'; END IF;
            -- same cash path as a sale reversal's money paid back
            INSERT INTO genericcashtransactions (farmid, genericcashaccountid, transactiondate, transactiontype, sourcetype, sourceid,
                                                 amount, balanceaftertransaction, description, createdby, approvedby, approvedat)
            VALUES (p_farmid, v_acct, v_date, 'CashOut', 'SaleReversal', p_saleid, -v_tcr, v_bal,
                    v_ref || ': refund for items returned from sale ' || COALESCE(s.receiptnumber, '#' || p_saleid), p_by, p_by, v_now)
            RETURNING genericcashtransactionid INTO v_tx;
            UPDATE genericcashaccounts SET currentbalance = v_bal, updatedat = v_now WHERE genericcashaccountid = v_acct AND farmid = p_farmid;
            UPDATE genericsalereturns SET cashtransactionid = v_tx WHERE salereturnid = v_id;
            -- the customer's account (if any) sees the return and the refund: net zero
            PERFORM fngenericcustomer_postledger(p_farmid, v_cust, 'SaleReturn', p_saleid, NULL, 0, v_tcr,
                v_ref || ': items returned -- ' || v_reason, p_by);
            PERFORM fngenericcustomer_postledger(p_farmid, v_cust, 'SaleReturnRefund', p_saleid, NULL, v_tcr, 0,
                v_ref || ': money refunded', p_by);
        END IF;

        v_res := public.fngenericsalereturn_detail(p_farmid, v_id);
        IF p_preview THEN RAISE EXCEPTION 'preview' USING ERRCODE = 'GPRVW'; END IF;
    EXCEPTION WHEN SQLSTATE 'GPRVW' THEN
        RETURN v_res || jsonb_build_object('preview', true, 'returnId', NULL, 'reference', NULL);
    END;
    RETURN v_res || jsonb_build_object('preview', false);
END $$;

CREATE OR REPLACE FUNCTION public.fngenericsale_returnguard_trg() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status IS DISTINCT FROM OLD.status AND OLD.status = 'Approved'
       AND public.fngenericsale_hasreturns(OLD.farmid, OLD.genericsaleid) THEN
        RAISE EXCEPTION 'SaleHasReturns: items were already returned from this sale, so it cannot be reversed or reopened as a whole. Return the remaining items instead.'
            USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_genericsale_returnguard ON genericsales;
CREATE TRIGGER trg_genericsale_returnguard BEFORE UPDATE OF status ON genericsales
    FOR EACH ROW EXECUTE FUNCTION public.fngenericsale_returnguard_trg();

-- ---------------------------------------------------------------- P&L and projects
DO $$
BEGIN
    -- 'Sales returns': one revenue line per returned line, on the line's project
    PERFORM pg_temp.p609_patch('public.fngenericpnl_lines(text, date, date)'::regprocedure, ARRAY[
        E'           day, ref, description, revenue, ''Sale'', genericsaleid, NULL::int, NULL::int FROM sales\n    UNION ALL\n',
        E'           day, ref, description, revenue, ''Sale'', genericsaleid, NULL::int, NULL::int FROM sales\n    UNION ALL\n'
        || E'    -- 609: items returned from an approved sale take their revenue back, per line\n'
        || E'    SELECT ''revenue'', ''Sales returns'', r.returndate::date, public.fngenericsalereturn_reference(r.salereturnid),\n'
        || E'           ''Returned from '' || coalesce(nullif(s.receiptnumber, ''''), ''Sale #'' || s.genericsaleid), -rl.revenueamount,\n'
        || E'           ''SaleReturnLine'', rl.salereturnlineid, NULL::int, NULL::int\n'
        || E'    FROM genericsalereturnlines rl JOIN genericsalereturns r ON r.salereturnid = rl.salereturnid\n'
        || E'    JOIN genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid\n'
        || E'    WHERE r.farmid = p_farmid AND s.status = ''Approved'' AND NOT coalesce(s.isdeleted, false)\n'
        || E'      AND r.returndate >= p_start AND r.returndate < p_finish + 1 AND rl.revenueamount <> 0\n'
        || E'    UNION ALL\n'
    ]);
    PERFORM pg_temp.p609_patch('public.fngenericproject_keyshares(text)'::regprocedure, ARRAY[
        E'    SELECT ''Sale'', keyid, NULL::int, projectid, share, ''Direct'' FROM sale_share\n',
        E'    SELECT ''Sale'', keyid, NULL::int, projectid, share, ''Direct'' FROM sale_share\n'
        || E'    -- 609: a returned line follows that line''s own project split\n'
        || E'    UNION ALL SELECT ''SaleReturnLine'', rl.salereturnlineid, NULL::int, a.genericprojectid, a.share, ''Direct''\n'
        || E'              FROM genericsalereturnlines rl JOIN a ON a.sourcetype = ''SaleLine'' AND a.sourceid = rl.genericsaleid\n'
        || E'                                                  AND a.sourcelineid = rl.genericsaleitemid\n'
        || E'              WHERE rl.farmid = p_farmid\n'
    ]);
END $$;

-- list for the Sales page / sale details
CREATE OR REPLACE FUNCTION public.spgenericsale_returns(p_farmid text, p_saleid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT public.fngenericsale_returnable(p_farmid, p_saleid);
$$;
