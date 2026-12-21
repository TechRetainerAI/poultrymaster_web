-- ============================================================================
-- 717: Generic additional inventory costs (landed cost), Phase 2 of the
-- advanced inventory roadmap.
--
-- A shipping / duty / clearing / preparation invoice is allocated to the exact
-- acquisition cost layers it belongs to (a purchase line, a batch, an item, or
-- several of them). The existing cost engine does the rest:
--   * the part on stock still owned is ADDED to those layers (cost and, when the
--     stock is deferred, deferred cost), so the sale that later draws it
--     recognises purchase + additional cost together;
--   * the part on stock already gone (sold, used, lost, returned) is recognised
--     now as an adjustment row, on the cost's own date, by what happened to it;
--   * stock that was expensed at purchase gets its additional cost expensed at
--     once (the user's rule: the extra cost follows the stock), unless the
--     company allows deferring it.
-- A reversal or a supplier credit runs the same arithmetic with a negative
-- amount. Nothing here changes a quantity.
--
-- Also: a "books locked up to" date for Generic companies. Nothing posts on or
-- before it.
-- ============================================================================

-- ─── 1. lock date ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS genericbookslock (
    farmid      text PRIMARY KEY,
    lockeddate  date,
    reason      text,
    updatedby   text,
    updatedat   timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE TABLE IF NOT EXISTS genericbookslockhistory (
    historyid   serial PRIMARY KEY,
    farmid      text NOT NULL,
    oldlocked   date,
    newlocked   date,
    reason      text,
    changedby   text,
    changedat   timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericbookslockhistory_farm ON genericbookslockhistory (farmid, changedat DESC);

CREATE OR REPLACE FUNCTION public.fngeneric_lockdate(p_farmid text)
RETURNS date LANGUAGE sql STABLE AS $f$
    SELECT b.lockeddate FROM genericbookslock b WHERE b.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.fngeneric_assertopen(p_farmid text, p_date date, p_what text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql STABLE AS $f$
DECLARE v_lock date := public.fngeneric_lockdate(p_farmid);
BEGIN
    IF v_lock IS NOT NULL AND p_date IS NOT NULL AND p_date <= v_lock
       AND COALESCE(current_setting('generic.lock_bypass', true), '') <> 'on' THEN
        RAISE EXCEPTION 'PeriodLocked: The books are locked up to %. % is dated %. Use a later date, or move the lock date in Settings first.',
            to_char(v_lock, 'DD Mon YYYY'), COALESCE(p_what, 'This entry'), to_char(p_date, 'DD Mon YYYY')
            USING ERRCODE = 'P0001';
    END IF;
END $f$;

-- one trigger function for every ledger table; TG_ARGV[0] = the date column,
-- TG_ARGV[1] = what to call the row in the message
CREATE OR REPLACE FUNCTION public.fngeneric_locktrg()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE
    v_col  text := TG_ARGV[0];
    v_what text := COALESCE(TG_ARGV[1], 'This entry');
    v_new  jsonb;
    v_old  jsonb;
    v_farm text;
    v_nd   date;
    v_od   date;
BEGIN
    v_new  := to_jsonb(NEW);
    v_farm := v_new->>'farmid';
    IF v_farm IS NULL OR public.fngeneric_lockdate(v_farm) IS NULL THEN RETURN NEW; END IF;
    v_nd := left(v_new->>v_col, 10)::date;
    IF TG_OP = 'INSERT' THEN
        PERFORM public.fngeneric_assertopen(v_farm, v_nd, v_what);
        RETURN NEW;
    END IF;
    v_old := to_jsonb(OLD);
    v_od  := left(v_old->>v_col, 10)::date;
    -- only a change that alters the money or the date counts; paying an old bill
    -- today (amountpaid), notes, receipts and the like stay allowed
    IF (v_new->'amount')       IS DISTINCT FROM (v_old->'amount')
       OR (v_new->'totalamount') IS DISTINCT FROM (v_old->'totalamount')
       OR (v_new->'status')      IS DISTINCT FROM (v_old->'status')
       OR (v_new->'isdeleted')   IS DISTINCT FROM (v_old->'isdeleted')
       OR v_nd IS DISTINCT FROM v_od THEN
        PERFORM public.fngeneric_assertopen(v_farm, LEAST(v_nd, v_od), v_what);
    END IF;
    RETURN NEW;
END $f$;

DO $d$
DECLARE r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
        ('genericexpenses',              'expensedate',     'This expense',         true),
        ('genericcashtransactions',      'transactiondate', 'This cash movement',   false),
        ('genericstockmovements',        'movementdate',    'This stock movement',  false),
        ('generictaxledger',             'transactiondate', 'This tax entry',       false),
        ('genericsales',                 'saledate',        'This sale',            true),
        ('genericpurchases',             'purchasedate',    'This purchase',        true),
        ('genericsupplierpayments',      'paymentdate',     'This supplier payment', false),
        ('genericownercontributiondraws','entrydate',       'This owner entry',     false)
    ) v(t, c, w, upd)
    LOOP
        IF to_regclass('public.' || r.t) IS NULL THEN CONTINUE; END IF;
        EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_lock ON %I', r.t, r.t);
        EXECUTE format('CREATE TRIGGER trg_%s_lock BEFORE INSERT%s ON %I FOR EACH ROW EXECUTE FUNCTION fngeneric_locktrg(%L, %L)',
                       r.t, CASE WHEN r.upd THEN ' OR UPDATE' ELSE '' END, r.t, r.c, r.w);
    END LOOP;
END $d$;

CREATE OR REPLACE FUNCTION public.spgenericbookslock_get(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'lockedDate', (SELECT b.lockeddate FROM genericbookslock b WHERE b.farmid = p_farmid),
        'reason',     (SELECT b.reason FROM genericbookslock b WHERE b.farmid = p_farmid),
        'updatedBy',  (SELECT b.updatedby FROM genericbookslock b WHERE b.farmid = p_farmid),
        'updatedAt',  (SELECT b.updatedat FROM genericbookslock b WHERE b.farmid = p_farmid),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('from', h.oldlocked, 'to', h.newlocked, 'reason', h.reason,
                                                                 'by', h.changedby, 'at', h.changedat) ORDER BY h.changedat DESC)
                             FROM (SELECT * FROM genericbookslockhistory WHERE farmid = p_farmid ORDER BY changedat DESC LIMIT 20) h), '[]'::jsonb));
$f$;

CREATE OR REPLACE FUNCTION public.spgenericbookslock_set(p_farmid text, p_lockeddate date, p_reason text, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_old date := public.fngeneric_lockdate(p_farmid);
        v_today date := COALESCE(public.fncompany_businessdate(p_farmid), (now() AT TIME ZONE 'utc')::date);
BEGIN
    IF p_lockeddate IS NOT NULL AND p_lockeddate >= v_today THEN
        RAISE EXCEPTION 'LockFuture: The lock date must be before today (%).', to_char(v_today, 'DD Mon YYYY') USING ERRCODE = 'P0001';
    END IF;
    IF p_lockeddate IS DISTINCT FROM v_old AND NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'LockReason: Say why the lock date is changing.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericbookslock (farmid, lockeddate, reason, updatedby, updatedat)
    VALUES (p_farmid, p_lockeddate, NULLIF(btrim(p_reason), ''), p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE SET lockeddate = EXCLUDED.lockeddate, reason = EXCLUDED.reason,
                                       updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    IF p_lockeddate IS DISTINCT FROM v_old THEN
        INSERT INTO genericbookslockhistory (farmid, oldlocked, newlocked, reason, changedby)
        VALUES (p_farmid, v_old, p_lockeddate, NULLIF(btrim(p_reason), ''), p_by);
    END IF;
    RETURN public.spgenericbookslock_get(p_farmid);
END $f$;

-- ─── 2. settings + categories ─────────────────────────────────────────────
ALTER TABLE genericcostingsettings ADD COLUMN IF NOT EXISTS deferextracosts boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS genericinventorycostcategories (
    categoryid   serial PRIMARY KEY,
    farmid       text NOT NULL,
    name         text NOT NULL,
    description  text,
    isactive     boolean NOT NULL DEFAULT true,
    issystem     boolean NOT NULL DEFAULT false,
    sortorder    integer NOT NULL DEFAULT 100,
    createdby    text,
    createdat    timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventorycostcategories_name ON genericinventorycostcategories (farmid, lower(name));

CREATE OR REPLACE FUNCTION public.spgenericinventorycostcategory_ensure(p_farmid text)
RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    INSERT INTO genericinventorycostcategories (farmid, name, description, issystem, sortorder)
    SELECT p_farmid, v.n, v.d, true, v.o
    FROM (VALUES ('Shipping & Freight', 'Sea, air or road freight to bring the goods in', 10),
                 ('Customs Duties', 'Import duty and levies charged on the goods', 20),
                 ('Clearing Charges', 'Clearing agent fees', 30),
                 ('Port & Terminal Charges', 'Port, terminal and demurrage charges', 40),
                 ('Transportation', 'Local haulage to your premises', 50),
                 ('Cargo Insurance', 'Insurance while the goods are in transit', 60),
                 ('Handling', 'Loading, offloading and handling', 70),
                 ('Assembly', 'Assembly needed before the goods can be sold', 80),
                 ('Preparation', 'Preparation needed before the goods can be sold', 90),
                 ('Repairs Before Sale', 'Repairs needed before the goods can be sold', 100),
                 ('Inspection', 'Inspection or testing of the goods', 110),
                 ('Other Acquisition Costs', 'Any other cost of getting the goods ready to sell', 120)) v(n, d, o)
    WHERE NOT EXISTS (SELECT 1 FROM genericinventorycostcategories c WHERE c.farmid = p_farmid AND lower(c.name) = lower(v.n));
END $f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycostcategory_list(p_farmid text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
    PERFORM public.spgenericinventorycostcategory_ensure(p_farmid);
    RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('categoryId', c.categoryid, 'name', c.name, 'description', c.description,
                                                         'isActive', c.isactive, 'isSystem', c.issystem) ORDER BY c.sortorder, c.name)
                     FROM genericinventorycostcategories c WHERE c.farmid = p_farmid), '[]'::jsonb);
END $f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycostcategory_save(p_farmid text, p_categoryid integer, p_name text, p_description text,
                                                                      p_isactive boolean, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_name text := NULLIF(btrim(COALESCE(p_name, '')), '');
BEGIN
    IF v_name IS NULL THEN RAISE EXCEPTION 'CategoryName: Give the category a name.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericinventorycostcategories c WHERE c.farmid = p_farmid AND lower(c.name) = lower(v_name)
               AND c.categoryid IS DISTINCT FROM p_categoryid) THEN
        RAISE EXCEPTION 'CategoryName: There is already a category called %.', v_name USING ERRCODE = 'P0001';
    END IF;
    IF p_categoryid IS NULL THEN
        INSERT INTO genericinventorycostcategories (farmid, name, description, isactive, createdby)
        VALUES (p_farmid, v_name, NULLIF(btrim(p_description), ''), COALESCE(p_isactive, true), p_by);
    ELSE
        UPDATE genericinventorycostcategories SET name = v_name, description = NULLIF(btrim(p_description), ''),
               isactive = COALESCE(p_isactive, isactive)
        WHERE categoryid = p_categoryid AND farmid = p_farmid;
        IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That category does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN public.spgenericinventorycostcategory_list(p_farmid);
END $f$;

-- ─── 3. the records ───────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS genericinventorycosts (
    inventorycostid     serial PRIMARY KEY,
    farmid              text NOT NULL,
    costnumber          text,
    kind                text NOT NULL DEFAULT 'Cost' CHECK (kind IN ('Cost', 'Credit')),
    parentcostid        integer REFERENCES genericinventorycosts (inventorycostid),
    costdate            date NOT NULL,
    categoryid          integer REFERENCES genericinventorycostcategories (categoryid),
    supplierid          integer,
    reference           text,
    description         text,
    netamount           numeric(14,2) NOT NULL DEFAULT 0,
    taxamount           numeric(14,2) NOT NULL DEFAULT 0,
    taxrate             numeric(8,4),
    taxinclusive        boolean NOT NULL DEFAULT false,
    recoverability      text NOT NULL DEFAULT 'NoTax'
                        CHECK (recoverability IN ('NoTax', 'FullyRecoverable', 'PartiallyRecoverable', 'NonRecoverable')),
    recoverypercent     numeric(7,4),
    recoverableamount   numeric(14,2) NOT NULL DEFAULT 0,
    nonrecoverableamount numeric(14,2) NOT NULL DEFAULT 0,
    capitalamount       numeric(14,2) NOT NULL DEFAULT 0,   -- net + non-recoverable tax: what goes to stock
    totalamount         numeric(14,2) NOT NULL DEFAULT 0,   -- net + tax: what the supplier is owed
    amountpaid          numeric(14,2) NOT NULL DEFAULT 0,
    paymentmethod       text,
    cashaccountid       integer,
    duedate             date,
    allocationmethod    text NOT NULL DEFAULT 'ByQuantity'
                        CHECK (allocationmethod IN ('EqualPerItem', 'EqualPerTarget', 'ByQuantity', 'ByValue', 'ByWeight',
                                                    'ByVolume', 'ManualAmount', 'ManualPercent')),
    sourcekind          text NOT NULL DEFAULT 'New' CHECK (sourcekind IN ('New', 'ExistingExpense')),
    sourceexpenseid     integer,
    billexpenseid       integer,
    creditpaymentid     integer,
    refundid            integer,
    refundaccountid     integer,
    credithandling      text,
    status              text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Reversed')),
    notes               text,
    requestkey          text,
    createdby           text,
    createdat           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    updatedat           timestamp,
    approvedby          text,
    approvedat          timestamp,
    reversedby          text,
    reversedat          timestamp,
    reversaldate        date,
    reversalreason      text
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventorycosts_number ON genericinventorycosts (farmid, costnumber) WHERE costnumber IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventorycosts_request ON genericinventorycosts (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericinventorycosts_farm ON genericinventorycosts (farmid, costdate DESC);
CREATE INDEX IF NOT EXISTS ix_genericinventorycosts_sourceexpense ON genericinventorycosts (sourceexpenseid) WHERE sourceexpenseid IS NOT NULL;

-- one row per acquisition layer the cost reaches (a target may expand to several)
CREATE TABLE IF NOT EXISTS genericinventorycostlines (
    lineid              serial PRIMARY KEY,
    inventorycostid     integer NOT NULL REFERENCES genericinventorycosts (inventorycostid),
    farmid              text NOT NULL,
    linenumber          integer NOT NULL,
    targetgroup         integer NOT NULL,           -- the target the user picked
    targettype          text NOT NULL CHECK (targettype IN ('Unit', 'Batch', 'PurchaseLine', 'Layer', 'Product')),
    targetlabel         text,
    genericcostlayerid  integer NOT NULL,            -- the top layer: the acquisition
    genericproductid    integer NOT NULL,
    genericbatchid      integer,
    genericunitid       integer,
    genericpurchaseid   integer,
    genericpurchaseitemid integer,
    basisvalue          numeric(18,6),               -- quantity / value / weight / volume / entered
    manualamount        numeric(14,2),
    manualpercent       numeric(9,4),
    sharepercent        numeric(9,4),
    amount              numeric(14,2) NOT NULL DEFAULT 0,
    populationqty       numeric(18,6),               -- at approval: owned + already gone
    onhandqty           numeric(18,6),
    disposedqty         numeric(18,6),
    deferredamount      numeric(14,2),
    recognizedamount    numeric(14,2),
    onhandexpensed      numeric(14,2)
);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostlines_cost ON genericinventorycostlines (inventorycostid);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostlines_layer ON genericinventorycostlines (genericcostlayerid);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostlines_unit ON genericinventorycostlines (genericunitid) WHERE genericunitid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericinventorycostlines_batch ON genericinventorycostlines (genericbatchid) WHERE genericbatchid IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericinventorycostevents (
    eventid             serial PRIMARY KEY,
    farmid              text NOT NULL,
    inventorycostid     integer NOT NULL REFERENCES genericinventorycosts (inventorycostid),
    eventtype           text NOT NULL CHECK (eventtype IN ('Approve', 'Reverse', 'Restore', 'Retire')),
    eventdate           date NOT NULL,
    movementid          integer,
    createdby           text,
    createdat           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostevents_cost ON genericinventorycostevents (inventorycostid);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericinventorycostevents_move ON genericinventorycostevents (inventorycostid, eventtype, movementid) WHERE movementid IS NOT NULL;

CREATE TABLE IF NOT EXISTS genericinventorycostpostings (
    postingid           serial PRIMARY KEY,
    farmid              text NOT NULL,
    inventorycostid     integer NOT NULL,
    lineid              integer NOT NULL REFERENCES genericinventorycostlines (lineid),
    eventid             integer NOT NULL REFERENCES genericinventorycostevents (eventid),
    kind                text NOT NULL CHECK (kind IN ('OnHand', 'Disposed', 'Restored')),
    genericcostlayerid  integer,                     -- the layer piece changed (OnHand / Restored) or drawn (Disposed)
    genericcostallocationid integer,                 -- Disposed / Restored: the draw it follows
    genericcostrestorationid integer,                -- Restored: the restoration that brought it back
    parentpostingid     integer,                     -- Restored: the Disposed row it undoes
    quantity            numeric(18,6) NOT NULL DEFAULT 0,
    restorebaseline     integer,                     -- Disposed: restorations up to this id were already netted
    amount              numeric(14,2) NOT NULL,      -- this row's share of the line
    layeradded          numeric(14,2) NOT NULL DEFAULT 0,
    deferredadded       numeric(14,2) NOT NULL DEFAULT 0,
    recognized          numeric(14,2) NOT NULL DEFAULT 0,
    class               text NOT NULL,               -- Deferred / Immediate / Sale / Delivery / Usage / Loss / Other
    scopekind           text,
    genericprojectid    integer,
    purchaseid          integer,
    countsinmirror      boolean NOT NULL DEFAULT false,
    referencetype       text,
    referenceid         integer,
    createdat           timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostpostings_cost ON genericinventorycostpostings (inventorycostid);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostpostings_layer ON genericinventorycostpostings (genericcostlayerid);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostpostings_alloc ON genericinventorycostpostings (genericcostallocationid) WHERE genericcostallocationid IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericinventorycostpostings_purchase ON genericinventorycostpostings (purchaseid) WHERE countsinmirror;
CREATE INDEX IF NOT EXISTS ix_genericinventorycostpostings_event ON genericinventorycostpostings (eventid);

-- ─── 4. layer helpers ─────────────────────────────────────────────────────
-- a layer and every piece split off it (transfers, conversions, re-batching)
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_tree(p_layerid integer)
RETURNS TABLE(layerid integer) LANGUAGE sql STABLE AS $f$
    WITH RECURSIVE t AS (
        SELECT p_layerid AS id
        UNION ALL
        SELECT c.genericcostlayerid FROM genericcostlayers c JOIN t ON c.splitfromlayerid = t.id
    ) SELECT id FROM t;
$f$;

-- the top of the chain a piece came from
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_ancestors(p_layerid integer)
RETURNS TABLE(layerid integer) LANGUAGE sql STABLE AS $f$
    WITH RECURSIVE t AS (
        SELECT l.genericcostlayerid AS id, l.splitfromlayerid AS up FROM genericcostlayers l WHERE l.genericcostlayerid = p_layerid
        UNION ALL
        SELECT l.genericcostlayerid, l.splitfromlayerid FROM genericcostlayers l JOIN t ON l.genericcostlayerid = t.up
    ) SELECT id FROM t;
$f$;

-- draws (and retirements) still out of a layer: quantity drawn less given back
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_open(p_allocationid integer, p_layerid integer)
RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT a.quantity - COALESCE((SELECT SUM(r.quantity) FROM genericcostrestorations r
                                  WHERE r.genericcostallocationid = a.genericcostallocationid
                                    AND r.genericcostlayerid IS NOT DISTINCT FROM p_layerid), 0)
    FROM genericcostallocations a WHERE a.genericcostallocationid = p_allocationid;
$f$;

-- what a draw's leaving counts as, for the late part of an additional cost
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_class(p_allocationid integer)
RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT CASE
        WHEN a.kind = 'Retire' THEN 'Other'
        ELSE CASE public.fngenericcost_expensesource(o.referencetype, o.referenceid)
                 WHEN 'GenericSaleCost'          THEN 'Sale'
                 WHEN 'GenericDeliveryCost'      THEN 'Delivery'
                 WHEN 'GenericInternalUsageCost' THEN 'Usage'
                 WHEN 'GenericStockLossCost'     THEN 'Loss'
                 ELSE 'Other' END END
    FROM genericcostallocations a
    JOIN genericcostallocations o ON o.genericcostallocationid = CASE WHEN a.kind = 'Settle' THEN a.settlesallocationid ELSE a.genericcostallocationid END
    WHERE a.genericcostallocationid = p_allocationid;
$f$;

CREATE OR REPLACE FUNCTION public.fngenericlandedcost_isdeferred(l genericcostlayers)
RETURNS boolean LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(l.currentrecognitionpolicy, l.recognitionpolicy) = 'DEFERRED' OR COALESCE(l.deferredtotalcost, 0) > 0
        OR COALESCE((SELECT s.deferextracosts FROM genericcostingsettings s WHERE s.farmid = l.farmid), false);
$f$;

-- the expense row type for a class of recognised additional cost
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_sourcetype(p_class text)
RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE p_class
        WHEN 'Immediate' THEN 'GenericLandedCost'
        WHEN 'Sale'      THEN 'GenericLandedSaleCost'
        WHEN 'Delivery'  THEN 'GenericLandedSaleCost'
        WHEN 'Usage'     THEN 'GenericLandedUsageCost'
        WHEN 'Loss'      THEN 'GenericLandedLossCost'
        WHEN 'Other'     THEN 'GenericLandedOtherCost' END;
$f$;

CREATE OR REPLACE FUNCTION public.fngenericlandedcost_iscostrow(p_sourcetype text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
    SELECT COALESCE(p_sourcetype, '') IN ('GenericLandedCost', 'GenericLandedSaleCost', 'GenericLandedUsageCost',
                                          'GenericLandedLossCost', 'GenericLandedOtherCost');
$f$;

-- ─── 5. the plan: who gets what share of one line's amount ────────────────
-- No writes. Pieces still holding stock share by what they hold; draws still
-- out share by what they took. The last row takes the rounding, so the rows
-- add up to the amount exactly.
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_plan(p_layerid integer, p_amount numeric)
RETURNS TABLE(kind text, layerid integer, allocationid integer, quantity numeric, amount numeric, population numeric,
              isdeferred boolean, class text, scopekind text, projectid integer, purchaseid integer, sourcetype text,
              origdeferred numeric, referencetype text, referenceid integer, baseline integer)
LANGUAGE sql STABLE AS $f$
    WITH tree AS (
        SELECT l.* FROM public.fngenericlandedcost_tree(p_layerid) t JOIN genericcostlayers l ON l.genericcostlayerid = t.layerid
    ), items AS (
        SELECT 0 AS grp, l.genericcostlayerid AS ord, 'OnHand'::text AS kind, l.genericcostlayerid AS layerid, NULL::int AS allocationid,
               l.remainingquantity AS quantity, public.fngenericlandedcost_isdeferred(l) AS isdeferred,
               CASE WHEN public.fngenericlandedcost_isdeferred(l) THEN 'Deferred' ELSE 'Immediate' END AS class,
               l.scopekind, l.genericprojectid AS projectid, l.purchaseid, l.sourcetype, l.originaldeferredtotalcost AS origdeferred,
               NULL::text AS referencetype, NULL::int AS referenceid, NULL::int AS baseline
        FROM tree l WHERE l.remainingquantity > 0.0000005
        UNION ALL
        SELECT 1, a.genericcostallocationid, 'Disposed', l.genericcostlayerid, a.genericcostallocationid, x.q,
               public.fngenericlandedcost_isdeferred(l),
               CASE WHEN public.fngenericlandedcost_isdeferred(l) THEN public.fngenericlandedcost_class(a.genericcostallocationid) ELSE 'Immediate' END,
               a.scopekind, a.genericprojectid, l.purchaseid, l.sourcetype, l.originaldeferredtotalcost, a.referencetype, a.referenceid,
               (SELECT MAX(rr.genericcostrestorationid) FROM genericcostrestorations rr WHERE rr.genericcostallocationid = a.genericcostallocationid)
        FROM tree l
        JOIN genericcostallocations a ON a.genericcostlayerid = l.genericcostlayerid AND a.kind IN ('Draw', 'Retire', 'Settle')
        CROSS JOIN LATERAL (SELECT public.fngenericlandedcost_open(a.genericcostallocationid, l.genericcostlayerid) AS q) x
        WHERE x.q > 0.0000005
    ), n AS (
        SELECT i.*, SUM(i.quantity) OVER () AS pop, COUNT(*) OVER () AS cnt,
               row_number() OVER (ORDER BY i.grp, i.ord) AS rn
        FROM items i
    ), r AS (
        SELECT n.*, round(p_amount * n.quantity / NULLIF(n.pop, 0), 2) AS share FROM n WHERE n.pop > 0.0000005
    )
    SELECT r.kind, r.layerid, r.allocationid, r.quantity,
           CASE WHEN r.rn = r.cnt
                THEN round(p_amount, 2) - COALESCE(SUM(r.share) OVER (ORDER BY r.rn ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING), 0)
                ELSE r.share END,
           r.pop, r.isdeferred, r.class, r.scopekind, r.projectid, r.purchaseid, r.sourcetype, r.origdeferred,
           r.referencetype, r.referenceid, r.baseline
    FROM r ORDER BY r.rn;
$f$;

-- ─── 6. apply one line's share to the layers (positive: a cost; negative: a reversal or credit) ──
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_apply(p_lineid integer, p_amount numeric, p_eventid integer)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    ln       genericinventorycostlines%ROWTYPE;
    p        record;
    v_onq    numeric := 0;
    v_dq     numeric := 0;
    v_def    numeric := 0;
    v_rec    numeric := 0;
    v_imm    numeric := 0;
    v_pop    numeric;
    v_mirror boolean;
BEGIN
    SELECT * INTO ln FROM genericinventorycostlines WHERE lineid = p_lineid;
    FOR p IN SELECT * FROM public.fngenericlandedcost_plan(ln.genericcostlayerid, p_amount) LOOP
        v_pop := p.population;
        v_mirror := p.purchaseid IS NOT NULL AND p.sourcetype = 'PurchaseIn' AND p.origdeferred IS NULL;
        IF p.kind = 'OnHand' THEN
            UPDATE genericcostlayers l
            SET    totalcost             = l.totalcost + p.amount,
                   remainingcost         = l.remainingcost + p.amount,
                   unitcost              = round((l.remainingcost + p.amount) / NULLIF(l.remainingquantity, 0), 6),
                   deferredtotalcost     = l.deferredtotalcost + CASE WHEN p.isdeferred THEN p.amount ELSE 0 END,
                   deferredremainingcost = l.deferredremainingcost + CASE WHEN p.isdeferred THEN p.amount ELSE 0 END
            WHERE  l.genericcostlayerid = p.layerid;
            INSERT INTO genericinventorycostpostings (farmid, inventorycostid, lineid, eventid, kind, genericcostlayerid, quantity, amount,
                                                      layeradded, deferredadded, recognized, class, scopekind, genericprojectid,
                                                      purchaseid, countsinmirror)
            VALUES (ln.farmid, ln.inventorycostid, ln.lineid, p_eventid, 'OnHand', p.layerid, p.quantity, p.amount,
                    p.amount, CASE WHEN p.isdeferred THEN p.amount ELSE 0 END, CASE WHEN p.isdeferred THEN 0 ELSE p.amount END,
                    p.class, p.scopekind, p.projectid, p.purchaseid, v_mirror AND p.isdeferred);
            v_onq := v_onq + p.quantity;
            IF p.isdeferred THEN v_def := v_def + p.amount; ELSE v_imm := v_imm + p.amount; END IF;
        ELSE
            INSERT INTO genericinventorycostpostings (farmid, inventorycostid, lineid, eventid, kind, genericcostlayerid,
                                                      genericcostallocationid, quantity, restorebaseline, amount, recognized, class,
                                                      scopekind, genericprojectid, purchaseid, referencetype, referenceid)
            VALUES (ln.farmid, ln.inventorycostid, ln.lineid, p_eventid, 'Disposed', p.layerid, p.allocationid, p.quantity, p.baseline,
                    p.amount, p.amount, p.class, p.scopekind, p.projectid, p.purchaseid, p.referencetype, p.referenceid);
            v_dq := v_dq + p.quantity;
            v_rec := v_rec + p.amount;
        END IF;
    END LOOP;
    IF v_pop IS NULL THEN
        RAISE EXCEPTION 'NoStock: % has no stock from this acquisition, owned or gone, to carry the cost.', COALESCE(ln.targetlabel, 'This item')
            USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object('population', v_pop, 'onHand', v_onq, 'disposed', v_dq, 'deferred', v_def, 'recognized', v_rec, 'immediate', v_imm);
END $f$;

-- ─── 7. expense rows for what was recognised, one per event / kind / project ──
CREATE OR REPLACE FUNCTION public.spgenericlandedcost_syncevent(p_eventid integer, p_by text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    ev    genericinventorycostevents%ROWTYPE;
    c     genericinventorycosts%ROWTYPE;
    g     record;
    v_e   genericexpenses%ROWTYPE;
    v_cat integer;
    v_cn  text;
    v_st  text;
BEGIN
    SELECT * INTO ev FROM genericinventorycostevents WHERE eventid = p_eventid;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = ev.inventorycostid;
    SELECT name INTO v_cn FROM genericinventorycostcategories WHERE categoryid = c.categoryid;
    -- rows already there for this event that no longer have anything behind them go
    FOR v_e IN SELECT * FROM genericexpenses e WHERE e.farmid = ev.farmid AND e.sourceid = p_eventid AND NOT e.isdeleted
                 AND public.fngenericlandedcost_iscostrow(e.sourcetype) FOR UPDATE LOOP
        IF NOT EXISTS (SELECT 1 FROM genericinventorycostpostings x WHERE x.eventid = p_eventid
                       AND public.fngenericlandedcost_sourcetype(x.class) = v_e.sourcetype
                       AND public.fngenericscope_key(COALESCE(x.scopekind, 'General'), x.genericprojectid) IS NOT DISTINCT FROM v_e.costscopekey
                       GROUP BY 1 HAVING round(SUM(x.recognized), 2) <> 0) THEN
            UPDATE genericexpenses SET isdeleted = TRUE, status = 'Cancelled', updatedat = (now() AT TIME ZONE 'utc')
            WHERE genericexpenseid = v_e.genericexpenseid;
        END IF;
    END LOOP;
    FOR g IN
        SELECT public.fngenericlandedcost_sourcetype(x.class) AS st, public.fngenericscope_key(COALESCE(x.scopekind, 'General'), x.genericprojectid) AS sk,
               round(SUM(x.recognized), 2) AS amt
        FROM   genericinventorycostpostings x
        WHERE  x.eventid = p_eventid AND x.class <> 'Deferred'
        GROUP  BY 1, 2 HAVING round(SUM(x.recognized), 2) <> 0
    LOOP
        v_st := g.st;
        SELECT * INTO v_e FROM genericexpenses e
        WHERE e.farmid = ev.farmid AND e.sourcetype = v_st AND e.sourceid = p_eventid AND e.costscopekey IS NOT DISTINCT FROM g.sk AND NOT e.isdeleted
        FOR UPDATE;
        IF v_e.genericexpenseid IS NOT NULL THEN
            IF v_e.amount IS DISTINCT FROM g.amt THEN
                UPDATE genericexpenses SET amount = g.amt, amountpaid = g.amt, updatedat = (now() AT TIME ZONE 'utc')
                WHERE genericexpenseid = v_e.genericexpenseid;
            END IF;
            CONTINUE;
        END IF;
        v_cat := CASE v_st
            WHEN 'GenericLandedSaleCost'  THEN public.spgenericexpensecategory_ensurenamed(ev.farmid, 'Cost of Goods Sold',
                                                'Automatic: cost of the stock sold or delivered (deferred inventory).')
            WHEN 'GenericLandedUsageCost' THEN public.spgenericexpensecategory_ensureinternaluse(ev.farmid)
            WHEN 'GenericLandedLossCost'  THEN public.spgenericexpensecategory_ensurenamed(ev.farmid, 'Stock Losses & Adjustments',
                                                'Automatic: cost of stock lost, damaged or written off (deferred inventory).')
            WHEN 'GenericLandedOtherCost' THEN public.spgenericexpensecategory_ensurenamed(ev.farmid, 'Stock Used',
                                                'Automatic: cost of stock used (deferred inventory).')
            ELSE public.spgenericexpensecategory_ensurenamed(ev.farmid, 'Additional Inventory Costs',
                                                'Automatic: additional costs (shipping, duty, clearing) on stock expensed when bought.') END;
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, genericcashaccountid,
                                     status, notes, createdby, approvedby, approvedat, sourcetype, sourceid, costscopekey, amountpaid,
                                     genericsupplierid)
        VALUES (ev.farmid, ev.eventdate, v_cat,
                left(CASE ev.eventtype WHEN 'Reverse' THEN 'Reversed: ' WHEN 'Restore' THEN 'Given back: ' ELSE '' END
                     || CASE c.kind WHEN 'Credit' THEN 'Supplier credit on ' ELSE '' END
                     || COALESCE(v_cn, 'Additional cost') || ' ' || COALESCE(c.costnumber, '#' || c.inventorycostid)
                     || CASE v_st WHEN 'GenericLandedSaleCost'  THEN ' on stock already sold'
                                  WHEN 'GenericLandedUsageCost' THEN ' on stock already used'
                                  WHEN 'GenericLandedLossCost'  THEN ' on stock lost or written off'
                                  WHEN 'GenericLandedOtherCost' THEN ' on stock returned or used'
                                  ELSE ' (stock expensed when bought)' END, 500),
                g.amt, 'NonCash', NULL, 'Approved',
                'Non-cash: additional inventory cost reaching the P&L. Made automatically from ' || COALESCE(c.costnumber, 'an inventory cost') || '.',
                COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() AT TIME ZONE 'utc'), v_st, p_eventid, g.sk, g.amt,
                c.supplierid);
    END LOOP;
END $f$;

-- ─── 8. a draw coming back brings its late additional cost back too ───────
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_restore_trg()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE
    d       genericinventorycostpostings%ROWTYPE;
    v_q     numeric;
    v_target numeric;
    v_prior numeric;
    v_delta numeric;
    v_ev    integer;
    v_mdate date;
    v_l     genericcostlayers%ROWTYPE;
    v_evs   integer[] := ARRAY[]::integer[];
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericinventorycostpostings x WHERE x.genericcostallocationid = NEW.genericcostallocationid AND x.kind = 'Disposed') THEN
        RETURN NEW;
    END IF;
    SELECT movementdate::date INTO v_mdate FROM genericstockmovements WHERE genericstockmovementid = NEW.restoringmovementid;
    FOR d IN SELECT * FROM genericinventorycostpostings x
             WHERE x.genericcostallocationid = NEW.genericcostallocationid AND x.kind = 'Disposed' ORDER BY x.postingid LOOP
        SELECT COALESCE(SUM(r.quantity), 0) INTO v_q FROM genericcostrestorations r
        WHERE r.genericcostallocationid = NEW.genericcostallocationid AND r.genericcostrestorationid > COALESCE(d.restorebaseline, 0);
        v_target := round(d.amount * LEAST(v_q, d.quantity) / NULLIF(d.quantity, 0), 2);
        SELECT COALESCE(SUM(x.amount), 0) INTO v_prior FROM genericinventorycostpostings x WHERE x.parentpostingid = d.postingid;
        v_delta := COALESCE(v_target, 0) - v_prior;
        CONTINUE WHEN v_delta = 0;
        SELECT * INTO v_l FROM genericcostlayers WHERE genericcostlayerid = COALESCE(NEW.genericcostlayerid, d.genericcostlayerid) FOR UPDATE;
        UPDATE genericcostlayers l
        SET    totalcost             = l.totalcost + v_delta,
               remainingcost         = l.remainingcost + v_delta,
               unitcost              = CASE WHEN l.remainingquantity > 0 THEN round((l.remainingcost + v_delta) / l.remainingquantity, 6) ELSE l.unitcost END,
               deferredtotalcost     = l.deferredtotalcost + CASE WHEN d.class <> 'Immediate' THEN v_delta ELSE 0 END,
               deferredremainingcost = l.deferredremainingcost + CASE WHEN d.class <> 'Immediate' THEN v_delta ELSE 0 END
        WHERE  l.genericcostlayerid = v_l.genericcostlayerid;
        INSERT INTO genericinventorycostevents (farmid, inventorycostid, eventtype, eventdate, movementid, createdby)
        VALUES (d.farmid, d.inventorycostid, 'Restore', COALESCE(v_mdate, (now() AT TIME ZONE 'utc')::date), NEW.restoringmovementid, 'system')
        ON CONFLICT (inventorycostid, eventtype, movementid) WHERE movementid IS NOT NULL DO NOTHING;
        SELECT eventid INTO v_ev FROM genericinventorycostevents
        WHERE inventorycostid = d.inventorycostid AND eventtype = 'Restore' AND movementid = NEW.restoringmovementid;
        INSERT INTO genericinventorycostpostings (farmid, inventorycostid, lineid, eventid, kind, genericcostlayerid, genericcostallocationid,
                                                  genericcostrestorationid, parentpostingid, quantity, amount, layeradded, deferredadded,
                                                  recognized, class, scopekind, genericprojectid, purchaseid, countsinmirror,
                                                  referencetype, referenceid)
        VALUES (d.farmid, d.inventorycostid, d.lineid, v_ev, 'Restored', v_l.genericcostlayerid, d.genericcostallocationid,
                NEW.genericcostrestorationid, d.postingid, NEW.quantity, v_delta, v_delta,
                CASE WHEN d.class <> 'Immediate' THEN v_delta ELSE 0 END,
                CASE WHEN d.class <> 'Immediate' THEN -v_delta ELSE 0 END,
                d.class, d.scopekind, d.genericprojectid, v_l.purchaseid,
                v_l.purchaseid IS NOT NULL AND v_l.sourcetype = 'PurchaseIn' AND v_l.originaldeferredtotalcost IS NULL AND d.class <> 'Immediate',
                d.referencetype, d.referenceid);
        IF NOT v_ev = ANY (v_evs) THEN v_evs := array_append(v_evs, v_ev); END IF;
    END LOOP;
    FOREACH v_ev IN ARRAY v_evs LOOP PERFORM public.spgenericlandedcost_syncevent(v_ev, 'system'); END LOOP;
    RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_genericcostrestorations_landed ON genericcostrestorations;
CREATE TRIGGER trg_genericcostrestorations_landed AFTER INSERT ON genericcostrestorations
FOR EACH ROW EXECUTE FUNCTION fngenericlandedcost_restore_trg();

-- ─── 9. stock-in undone (purchase reversed, returned to the supplier, adjustment
-- reversed): the additional cost on what left is recognised, not lost ──────
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_retire_trg()
RETURNS trigger LANGUAGE plpgsql AS $f$
DECLARE
    ln     record;
    v_l    genericcostlayers%ROWTYPE;
    v_ev   integer;
    v_amt  numeric;
    v_date date;
    v_evs  integer[] := ARRAY[]::integer[];
BEGIN
    IF NEW.kind <> 'Retire' OR NEW.genericcostlayerid IS NULL THEN RETURN NEW; END IF;
    SELECT * INTO v_l FROM genericcostlayers WHERE genericcostlayerid = NEW.genericcostlayerid;
    SELECT movementdate::date INTO v_date FROM genericstockmovements WHERE genericstockmovementid = NEW.consumermovementid;
    -- every approved line on this piece's chain, at its per-unit share
    FOR ln IN
        SELECT x.lineid, x.inventorycostid, SUM(x.amount) AS amount, MAX(x.populationqty) AS pop
        FROM (SELECT l.lineid, l.inventorycostid, pp.amount, l.populationqty
              FROM genericinventorycostlines l
              JOIN genericinventorycostpostings pp ON pp.lineid = l.lineid AND pp.kind IN ('OnHand', 'Disposed')
              JOIN genericinventorycostevents e ON e.eventid = pp.eventid AND e.eventtype IN ('Approve', 'Reverse')
              WHERE l.genericcostlayerid IN (SELECT layerid FROM public.fngenericlandedcost_ancestors(NEW.genericcostlayerid))) x
        GROUP BY x.lineid, x.inventorycostid
    LOOP
        v_amt := round(ln.amount * NEW.quantity / NULLIF(ln.pop, 0), 2);
        CONTINUE WHEN COALESCE(v_amt, 0) = 0;
        INSERT INTO genericinventorycostevents (farmid, inventorycostid, eventtype, eventdate, movementid, createdby)
        VALUES (NEW.farmid, ln.inventorycostid, 'Retire', COALESCE(v_date, (now() AT TIME ZONE 'utc')::date), NEW.consumermovementid, 'system')
        ON CONFLICT (inventorycostid, eventtype, movementid) WHERE movementid IS NOT NULL DO NOTHING;
        SELECT eventid INTO v_ev FROM genericinventorycostevents
        WHERE inventorycostid = ln.inventorycostid AND eventtype = 'Retire' AND movementid = NEW.consumermovementid;
        INSERT INTO genericinventorycostpostings (farmid, inventorycostid, lineid, eventid, kind, genericcostlayerid, genericcostallocationid,
                                                  quantity, restorebaseline, amount, recognized, class, scopekind, genericprojectid,
                                                  purchaseid, referencetype, referenceid)
        VALUES (NEW.farmid, ln.inventorycostid, ln.lineid, v_ev, 'Disposed', NEW.genericcostlayerid, NEW.genericcostallocationid,
                NEW.quantity, NULL, v_amt,
                CASE WHEN public.fngenericlandedcost_isdeferred(v_l) THEN v_amt ELSE 0 END,
                CASE WHEN public.fngenericlandedcost_isdeferred(v_l) THEN 'Other' ELSE 'Immediate' END,
                NEW.scopekind, NEW.genericprojectid, v_l.purchaseid, NEW.referencetype, NEW.referenceid);
        IF NOT v_ev = ANY (v_evs) THEN v_evs := array_append(v_evs, v_ev); END IF;
    END LOOP;
    FOREACH v_ev IN ARRAY v_evs LOOP PERFORM public.spgenericlandedcost_syncevent(v_ev, 'system'); END LOOP;
    RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS trg_genericcostallocations_landedretire ON genericcostallocations;
CREATE TRIGGER trg_genericcostallocations_landedretire AFTER INSERT ON genericcostallocations
FOR EACH ROW WHEN (NEW.kind = 'Retire') EXECUTE FUNCTION fngenericlandedcost_retire_trg();

-- ─── 10. what a target means: the acquisition layers it reaches ───────────
-- Unit -> the item's own acquisition piece (the current ownership if it was
-- bought back); Batch -> each delivery into the batch (optionally one purchase);
-- PurchaseLine -> the layers that line made; Layer -> itself; Product -> every
-- acquisition of the product that still has stock.
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_targets(p_farmid text, p_targets jsonb)
RETURNS TABLE(targetgroup integer, targettype text, targetlabel text, layerid integer, productid integer, batchid integer,
              unitid integer, purchaseid integer, purchaseitemid integer, enteredweight numeric, enteredvolume numeric,
              manualamount numeric, manualpercent numeric)
LANGUAGE sql STABLE AS $f$
    WITH t AS (
        SELECT (row_number() OVER ())::int AS grp, x.value AS v, x.value->>'type' AS ty
        FROM jsonb_array_elements(COALESCE(p_targets, '[]'::jsonb)) x
    ), r AS (
        -- an individual item
        SELECT t.grp, t.ty, t.v, l.genericcostlayerid AS lid
        FROM t CROSS JOIN LATERAL (
            SELECT l.genericcostlayerid FROM genericcostlayers l
            WHERE l.farmid = p_farmid AND l.genericunitid = NULLIF(t.v->>'unitId', '')::int
            ORDER BY (l.remainingquantity > 0) DESC, l.genericcostlayerid DESC LIMIT 1) l
        WHERE t.ty = 'Unit'
        UNION ALL
        -- each delivery into a batch
        SELECT t.grp, t.ty, t.v, l.genericcostlayerid
        FROM t JOIN genericcostlayers l ON l.farmid = p_farmid AND l.genericbatchid = NULLIF(t.v->>'batchId', '')::int
        LEFT JOIN genericcostlayers up ON up.genericcostlayerid = l.splitfromlayerid
        WHERE t.ty = 'Batch' AND (up.genericcostlayerid IS NULL OR up.genericbatchid IS DISTINCT FROM l.genericbatchid)
          AND (NULLIF(t.v->>'purchaseId', '') IS NULL OR l.purchaseid = (t.v->>'purchaseId')::int)
        UNION ALL
        -- the layers a purchase line made
        SELECT t.grp, t.ty, t.v, l.genericcostlayerid
        FROM t JOIN genericpurchaseitems i ON i.genericpurchaseitemid = NULLIF(t.v->>'purchaseItemId', '')::int AND i.farmid = p_farmid
        JOIN genericcostlayers l ON l.farmid = p_farmid AND l.purchaseid = i.genericpurchaseid AND l.genericproductid = i.genericproductid
                                AND l.splitfromlayerid IS NULL AND l.sourcetype = 'PurchaseIn'
        LEFT JOIN genericstockmovements sm ON sm.genericstockmovementid = l.sourcemovementid
        WHERE t.ty = 'PurchaseLine' AND (sm.sourcelineid IS NULL OR sm.sourcelineid = i.genericpurchaseitemid)
        UNION ALL
        SELECT t.grp, t.ty, t.v, l.genericcostlayerid
        FROM t JOIN genericcostlayers l ON l.farmid = p_farmid AND l.genericcostlayerid = NULLIF(t.v->>'layerId', '')::int
        WHERE t.ty = 'Layer'
        UNION ALL
        SELECT t.grp, t.ty, t.v, l.genericcostlayerid
        FROM t JOIN genericcostlayers l ON l.farmid = p_farmid AND l.genericproductid = NULLIF(t.v->>'productId', '')::int
                                       AND l.splitfromlayerid IS NULL
        WHERE t.ty = 'Product'
          AND EXISTS (SELECT 1 FROM public.fngenericlandedcost_tree(l.genericcostlayerid) tt
                      JOIN genericcostlayers x ON x.genericcostlayerid = tt.layerid WHERE x.remainingquantity > 0)
    )
    SELECT r.grp, r.ty,
           COALESCE(NULLIF(r.v->>'label', ''),
                    p.productname || CASE WHEN u.genericinventoryunitid IS NOT NULL THEN ' · ' || u.identifiervalue
                                          WHEN b.genericinventorybatchid IS NOT NULL THEN ' · Batch ' || COALESCE(b.lotnumber, b.internalref)
                                          ELSE '' END
                                  || CASE WHEN l.purchaseid IS NOT NULL THEN ' · Purchase ' || COALESCE(NULLIF(pu.invoicenumber, ''), '#' || l.purchaseid)
                                          ELSE '' END),
           l.genericcostlayerid, l.genericproductid, l.genericbatchid, l.genericunitid, l.purchaseid,
           NULLIF(r.v->>'purchaseItemId', '')::int,
           NULLIF(r.v->>'weight', '')::numeric, NULLIF(r.v->>'volume', '')::numeric,
           NULLIF(r.v->>'manualAmount', '')::numeric, NULLIF(r.v->>'manualPercent', '')::numeric
    FROM r JOIN genericcostlayers l ON l.genericcostlayerid = r.lid
    JOIN genericproducts p ON p.genericproductid = l.genericproductid
    LEFT JOIN genericinventoryunits u ON u.genericinventoryunitid = l.genericunitid
    LEFT JOIN genericinventorybatches b ON b.genericinventorybatchid = l.genericbatchid
    LEFT JOIN genericpurchases pu ON pu.genericpurchaseid = l.purchaseid
    ORDER BY r.grp, l.genericcostlayerid;
$f$;

-- quantity owned + gone, and what was paid for it before any additional cost
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_basis(p_layerid integer)
RETURNS TABLE(population numeric, onhand numeric, basevalue numeric, unitname text)
LANGUAGE sql STABLE AS $f$
    WITH tree AS (SELECT l.* FROM public.fngenericlandedcost_tree(p_layerid) t JOIN genericcostlayers l ON l.genericcostlayerid = t.layerid)
    SELECT COALESCE((SELECT SUM(remainingquantity) FROM tree), 0)
           + COALESCE((SELECT SUM(GREATEST(public.fngenericlandedcost_open(a.genericcostallocationid, a.genericcostlayerid), 0))
                       FROM genericcostallocations a WHERE a.genericcostlayerid IN (SELECT genericcostlayerid FROM tree)
                         AND a.kind IN ('Draw', 'Retire', 'Settle')), 0),
           COALESCE((SELECT SUM(remainingquantity) FROM tree), 0),
           COALESCE((SELECT SUM(totalcost) FROM tree), 0)
           - COALESCE((SELECT SUM(pp.layeradded) FROM genericinventorycostpostings pp WHERE pp.genericcostlayerid IN (SELECT genericcostlayerid FROM tree)), 0),
           (SELECT COALESCE(NULLIF(p.unitofmeasure, ''), 'unit') FROM genericcostlayers l JOIN genericproducts p ON p.genericproductid = l.genericproductid
            WHERE l.genericcostlayerid = p_layerid);
$f$;

-- split an amount over the resolved layers by the chosen method. No writes.
-- Rounding: each share to the cent, the last row takes what is left, first
-- across the targets the user picked, then across each target's layers.
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_allocate(p_farmid text, p_targets jsonb, p_method text, p_amount numeric)
RETURNS TABLE(linenumber integer, targetgroup integer, targettype text, targetlabel text, layerid integer, productid integer,
              batchid integer, unitid integer, purchaseid integer, purchaseitemid integer, basisvalue numeric,
              manualamount numeric, manualpercent numeric, sharepercent numeric, amount numeric,
              population numeric, onhand numeric, basevalue numeric, unitname text)
LANGUAGE plpgsql VOLATILE AS $f$
#variable_conflict use_column
DECLARE
    v_rows   jsonb;
    v_groups jsonb;
    v_total  numeric;
    v_bad    text;
    v_units  integer;
    v_amount numeric := round(COALESCE(p_amount, 0), 2);
    g        record;
    x        record;
    v_gamt   numeric;
    v_gdone  numeric := 0;
    v_gi     integer := 0;
    v_gn     integer;
    v_ldone  numeric;
    v_li     integer;
    v_ln     integer;
    v_lamt   numeric;
    v_lb     numeric;
    v_no     integer := 0;
BEGIN
    IF p_method NOT IN ('EqualPerItem', 'EqualPerTarget', 'ByQuantity', 'ByValue', 'ByWeight', 'ByVolume', 'ManualAmount', 'ManualPercent') THEN
        RAISE EXCEPTION 'AllocationMethod: Choose how to share the cost.' USING ERRCODE = 'P0001';
    END IF;
    SELECT COALESCE(jsonb_agg(to_jsonb(z) ORDER BY z.targetgroup, z.layerid), '[]'::jsonb) INTO v_rows
    FROM (SELECT t.*, b.population, b.onhand, b.basevalue, b.unitname
          FROM public.fngenericlandedcost_targets(p_farmid, p_targets) t
          CROSS JOIN LATERAL public.fngenericlandedcost_basis(t.layerid) b) z;
    IF jsonb_array_length(v_rows) = 0 THEN
        RAISE EXCEPTION 'AllocationTargets: Choose the stock this cost belongs to.' USING ERRCODE = 'P0001';
    END IF;
    -- each target must reach at least one acquisition
    SELECT string_agg(DISTINCT (t.ord)::text, ', ') INTO v_bad
    FROM jsonb_array_elements(p_targets) WITH ORDINALITY t(v, ord)
    WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_rows) r WHERE (r->>'targetgroup')::int = t.ord);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'AllocationTargets: Choice % has no stock from an acquisition to carry the cost.', v_bad USING ERRCODE = 'P0001';
    END IF;
    -- no acquisition twice, and no piece inside another chosen one
    SELECT string_agg(DISTINCT a->>'targetlabel', ' and ') INTO v_bad
    FROM jsonb_array_elements(v_rows) a, jsonb_array_elements(v_rows) b
    WHERE (a->>'layerid')::int <> (b->>'layerid')::int
      AND (a->>'layerid')::int IN (SELECT layerid FROM public.fngenericlandedcost_tree((b->>'layerid')::int))
       OR ((a->>'layerid') = (b->>'layerid') AND (a->>'targetgroup') <> (b->>'targetgroup'));
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'AllocationOverlap: % overlap. Choose each item, batch or purchase once.', v_bad USING ERRCODE = 'P0001';
    END IF;
    IF p_method IN ('ByQuantity', 'EqualPerItem') THEN
        SELECT COUNT(DISTINCT lower(r->>'unitname')) INTO v_units FROM jsonb_array_elements(v_rows) r;
        IF v_units > 1 THEN
            RAISE EXCEPTION 'AllocationUnits: These items are counted in different units (%), so their quantities cannot be compared. Share by purchase value, equally per choice, or by hand.',
                (SELECT string_agg(DISTINCT r->>'unitname', ', ') FROM jsonb_array_elements(v_rows) r) USING ERRCODE = 'P0001';
        END IF;
    END IF;

    -- per target (group) figures
    CREATE TEMP TABLE IF NOT EXISTS _lc_groups (grp integer PRIMARY KEY, basis numeric, manual numeric, pct numeric, amount numeric) ON COMMIT DROP;
    TRUNCATE _lc_groups;
    INSERT INTO _lc_groups (grp, basis, manual, pct)
    SELECT (r->>'targetgroup')::int,
           CASE p_method
               WHEN 'ByQuantity'     THEN SUM((r->>'population')::numeric)
               WHEN 'EqualPerItem'   THEN SUM((r->>'population')::numeric)
               WHEN 'ByValue'        THEN SUM((r->>'basevalue')::numeric)
               WHEN 'ByWeight'       THEN MAX((r->>'enteredweight')::numeric)
               WHEN 'ByVolume'       THEN MAX((r->>'enteredvolume')::numeric)
               ELSE 1 END,
           MAX((r->>'manualamount')::numeric), MAX((r->>'manualpercent')::numeric)
    FROM jsonb_array_elements(v_rows) r GROUP BY 1;

    IF p_method IN ('ByQuantity', 'EqualPerItem', 'ByValue', 'ByWeight', 'ByVolume') THEN
        IF EXISTS (SELECT 1 FROM _lc_groups WHERE COALESCE(basis, 0) <= 0) THEN
            RAISE EXCEPTION 'AllocationBasis: % is missing for some of the choices, so the cost cannot be shared that way. Enter it for each, or share equally or by hand.',
                CASE p_method WHEN 'ByWeight' THEN 'The weight' WHEN 'ByVolume' THEN 'The volume' WHEN 'ByValue' THEN 'A purchase value'
                              ELSE 'A quantity' END USING ERRCODE = 'P0001';
        END IF;
    ELSIF p_method = 'ManualAmount' THEN
        SELECT round(SUM(COALESCE(manual, 0)), 2) INTO v_total FROM _lc_groups;
        IF EXISTS (SELECT 1 FROM _lc_groups WHERE manual IS NULL OR manual < 0) THEN
            RAISE EXCEPTION 'AllocationManual: Enter an amount for every choice.' USING ERRCODE = 'P0001';
        END IF;
        IF v_total <> v_amount THEN
            RAISE EXCEPTION 'AllocationTotal: The amounts add up to %, but % is to be shared. % left to share.',
                to_char(v_total, 'FM999,999,999,990.00'), to_char(v_amount, 'FM999,999,999,990.00'),
                to_char(v_amount - v_total, 'FM999,999,999,990.00') USING ERRCODE = 'P0001';
        END IF;
    ELSIF p_method = 'ManualPercent' THEN
        SELECT round(SUM(COALESCE(pct, 0)), 4) INTO v_total FROM _lc_groups;
        IF EXISTS (SELECT 1 FROM _lc_groups WHERE pct IS NULL OR pct < 0) THEN
            RAISE EXCEPTION 'AllocationManual: Enter a percentage for every choice.' USING ERRCODE = 'P0001';
        END IF;
        IF v_total <> 100 THEN
            RAISE EXCEPTION 'AllocationTotal: The percentages add up to %%%, not 100%%.', trim(to_char(v_total, 'FM990.####')) USING ERRCODE = 'P0001';
        END IF;
    END IF;

    SELECT COUNT(*), SUM(basis) INTO v_gn, v_total FROM _lc_groups;
    FOR g IN SELECT * FROM _lc_groups ORDER BY grp LOOP
        v_gi := v_gi + 1;
        v_gamt := CASE
            WHEN p_method = 'ManualAmount' THEN round(g.manual, 2)
            WHEN v_gi = v_gn THEN v_amount - v_gdone
            WHEN p_method = 'ManualPercent' THEN round(v_amount * g.pct / 100, 2)
            WHEN p_method = 'EqualPerTarget' THEN round(v_amount / v_gn, 2)
            ELSE round(v_amount * g.basis / v_total, 2) END;
        v_gdone := v_gdone + v_gamt;
        UPDATE _lc_groups SET amount = v_gamt WHERE grp = g.grp;
    END LOOP;

    -- inside each target: by quantity (or value when sharing by value)
    FOR g IN SELECT * FROM _lc_groups ORDER BY grp LOOP
        SELECT COUNT(*), SUM(CASE WHEN p_method = 'ByValue' THEN (r->>'basevalue')::numeric ELSE (r->>'population')::numeric END)
        INTO v_ln, v_lb FROM jsonb_array_elements(v_rows) r WHERE (r->>'targetgroup')::int = g.grp;
        v_li := 0; v_ldone := 0;
        FOR x IN SELECT r FROM jsonb_array_elements(v_rows) r WHERE (r->>'targetgroup')::int = g.grp ORDER BY (r->>'layerid')::int LOOP
            v_li := v_li + 1; v_no := v_no + 1;
            v_lamt := CASE WHEN v_li = v_ln THEN g.amount - v_ldone
                           ELSE round(g.amount * (CASE WHEN p_method = 'ByValue' THEN (x.r->>'basevalue')::numeric ELSE (x.r->>'population')::numeric END)
                                      / NULLIF(v_lb, 0), 2) END;
            v_ldone := v_ldone + COALESCE(v_lamt, 0);
            linenumber := v_no; targetgroup := g.grp; targettype := x.r->>'targettype'; targetlabel := x.r->>'targetlabel';
            layerid := (x.r->>'layerid')::int; productid := (x.r->>'productid')::int; batchid := (x.r->>'batchid')::int;
            unitid := (x.r->>'unitid')::int; purchaseid := (x.r->>'purchaseid')::int; purchaseitemid := (x.r->>'purchaseitemid')::int;
            basisvalue := CASE p_method WHEN 'ByValue' THEN (x.r->>'basevalue')::numeric WHEN 'ByWeight' THEN (x.r->>'enteredweight')::numeric
                                        WHEN 'ByVolume' THEN (x.r->>'enteredvolume')::numeric ELSE (x.r->>'population')::numeric END;
            manualamount := (x.r->>'manualamount')::numeric; manualpercent := (x.r->>'manualpercent')::numeric;
            sharepercent := CASE WHEN v_amount <> 0 THEN round(COALESCE(v_lamt, 0) * 100 / v_amount, 4) END;
            amount := COALESCE(v_lamt, 0);
            population := (x.r->>'population')::numeric; onhand := (x.r->>'onhand')::numeric;
            basevalue := (x.r->>'basevalue')::numeric; unitname := x.r->>'unitname';
            RETURN NEXT;
        END LOOP;
    END LOOP;
END $f$;

ALTER TABLE genericinventorycosts ADD COLUMN IF NOT EXISTS targets jsonb;
ALTER TABLE genericinventorycosts ADD COLUMN IF NOT EXISTS paidnow numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE genericinventorycosts ADD COLUMN IF NOT EXISTS approveeventid integer;
ALTER TABLE genericinventorycosts ADD COLUMN IF NOT EXISTS reverseeventid integer;

CREATE TABLE IF NOT EXISTS genericinventorycostreceipts (
    receiptid        serial PRIMARY KEY,
    farmid           text NOT NULL,
    inventorycostid  integer NOT NULL REFERENCES genericinventorycosts (inventorycostid),
    receipturl       text NOT NULL,
    filename         text,
    sortorder        integer NOT NULL DEFAULT 0,
    createdby        text,
    createdat        timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericinventorycostreceipts_cost ON genericinventorycostreceipts (inventorycostid);

-- ─── 11. money: net, tax, recoverable, what goes to stock, what is owed ───
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_money(p jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $f$
DECLARE
    v_amt   numeric := round(COALESCE(NULLIF(p->>'amount', '')::numeric, 0), 2);
    v_tax   numeric := round(COALESCE(NULLIF(p->>'taxAmount', '')::numeric, 0), 2);
    v_rate  numeric := NULLIF(p->>'taxRate', '')::numeric;
    v_incl  boolean := COALESCE((p->>'taxInclusive')::boolean, false);
    v_recov text := COALESCE(NULLIF(p->>'recoverability', ''), 'NoTax');
    v_pct   numeric := NULLIF(p->>'recoveryPercent', '')::numeric;
    v_net   numeric;
    v_rec   numeric;
BEGIN
    IF v_tax = 0 AND v_rate IS NOT NULL AND v_rate > 0 THEN
        v_tax := CASE WHEN v_incl THEN round(v_amt * v_rate / (100 + v_rate), 2) ELSE round(v_amt * v_rate / 100, 2) END;
    END IF;
    IF v_tax < 0 THEN RAISE EXCEPTION 'TaxAmount: Tax cannot be negative.' USING ERRCODE = 'P0001'; END IF;
    v_net := CASE WHEN v_incl THEN v_amt - v_tax ELSE v_amt END;
    IF v_tax = 0 THEN v_recov := 'NoTax'; ELSIF v_recov = 'NoTax' THEN v_recov := 'NonRecoverable'; END IF;
    IF v_recov = 'PartiallyRecoverable' AND (v_pct IS NULL OR v_pct < 0 OR v_pct > 100) THEN
        RAISE EXCEPTION 'RecoveryPercent: Enter what percentage of the tax can be claimed back (0 to 100).' USING ERRCODE = 'P0001';
    END IF;
    v_rec := CASE v_recov WHEN 'FullyRecoverable' THEN v_tax WHEN 'PartiallyRecoverable' THEN round(v_tax * v_pct / 100, 2) ELSE 0 END;
    RETURN jsonb_build_object('net', v_net, 'tax', v_tax, 'taxRate', v_rate, 'taxInclusive', v_incl, 'recoverability', v_recov,
                              'recoveryPercent', CASE WHEN v_recov = 'PartiallyRecoverable' THEN v_pct END,
                              'recoverable', v_rec, 'nonRecoverable', v_tax - v_rec,
                              'capital', v_net + (v_tax - v_rec), 'total', v_net + v_tax);
END $f$;

-- what an existing expense still has free to move into stock
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_expensefree(p_farmid text, p_expenseid integer, p_except integer DEFAULT NULL)
RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(e.pretaxamount, e.amount - COALESCE(e.taxamount, 0)) + COALESCE(e.nonrecoverableamount, 0)
           - COALESCE((SELECT SUM(c.capitalamount) FROM genericinventorycosts c
                       WHERE c.farmid = p_farmid AND c.sourceexpenseid = p_expenseid AND c.status = 'Approved'
                         AND c.inventorycostid IS DISTINCT FROM p_except), 0)
    FROM genericexpenses e WHERE e.genericexpenseid = p_expenseid AND e.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.fngenericlandedcost_check(p_farmid text, p jsonb, p_except integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    m        jsonb := public.fngenericlandedcost_money(p);
    v_src    text := COALESCE(NULLIF(p->>'sourceKind', ''), 'New');
    v_date   date := NULLIF(p->>'costDate', '')::date;
    v_sup    integer := NULLIF(p->>'supplierId', '')::int;
    v_paid   numeric := round(COALESCE(NULLIF(p->>'amountPaid', '')::numeric, 0), 2);
    v_acct   integer := NULLIF(p->>'cashAccountId', '')::int;
    v_exp    genericexpenses%ROWTYPE;
    v_free   numeric;
    v_today  date := COALESCE(public.fncompany_businessdate(p_farmid), (now() AT TIME ZONE 'utc')::date);
BEGIN
    IF v_date IS NULL THEN RAISE EXCEPTION 'CostDate: Enter the date of the cost (the invoice date).' USING ERRCODE = 'P0001'; END IF;
    IF v_date > v_today THEN RAISE EXCEPTION 'CostDate: The cost date cannot be in the future.' USING ERRCODE = 'P0001'; END IF;
    IF (m->>'capital')::numeric <= 0 THEN RAISE EXCEPTION 'Amount: Enter the cost amount.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(p->>'categoryId', '') IS NULL OR NOT EXISTS (
        SELECT 1 FROM genericinventorycostcategories c WHERE c.categoryid = (p->>'categoryId')::int AND c.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Category: Choose what kind of cost this is (shipping, duty, clearing…).' USING ERRCODE = 'P0001';
    END IF;
    IF v_src = 'ExistingExpense' THEN
        SELECT * INTO v_exp FROM genericexpenses e WHERE e.genericexpenseid = NULLIF(p->>'sourceExpenseId', '')::int AND e.farmid = p_farmid;
        IF NOT FOUND OR v_exp.isdeleted OR v_exp.status <> 'Approved' OR v_exp.sourcetype IS NOT NULL OR v_exp.expensereversalid IS NOT NULL
           OR public.fngenericpurchase_ismirrorexpense(v_exp.genericexpenseid) THEN
            RAISE EXCEPTION 'SourceExpense: Choose an approved expense you recorded yourself (not reversed, not made by a purchase).' USING ERRCODE = 'P0001';
        END IF;
        v_free := public.fngenericlandedcost_expensefree(p_farmid, v_exp.genericexpenseid, p_except);
        IF (m->>'capital')::numeric > v_free + 0.004 THEN
            RAISE EXCEPTION 'SourceExpenseFree: Only % of that expense is still free to move into stock.', to_char(v_free, 'FM999,999,999,990.00')
                USING ERRCODE = 'P0001';
        END IF;
        RETURN m || jsonb_build_object('sourceKind', v_src, 'expense', v_exp.genericexpenseid);
    END IF;
    IF v_sup IS NULL OR NOT EXISTS (SELECT 1 FROM genericsuppliers s WHERE s.genericsupplierid = v_sup AND s.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Supplier: Choose who charged this cost (the shipping company, clearing agent…). For duty, add the customs office as a supplier.'
            USING ERRCODE = 'P0001';
    END IF;
    IF v_paid < 0 OR v_paid > (m->>'total')::numeric + 0.004 THEN
        RAISE EXCEPTION 'AmountPaid: The amount paid now must be between 0 and %.', to_char((m->>'total')::numeric, 'FM999,999,999,990.00')
            USING ERRCODE = 'P0001';
    END IF;
    IF v_paid > 0 AND (v_acct IS NULL OR NOT EXISTS (SELECT 1 FROM genericcashaccounts a WHERE a.genericcashaccountid = v_acct AND a.farmid = p_farmid)) THEN
        RAISE EXCEPTION 'CashAccount: Choose the account the payment came from.' USING ERRCODE = 'P0001';
    END IF;
    RETURN m || jsonb_build_object('sourceKind', v_src, 'paid', v_paid);
END $f$;

-- ─── 12. preview: everything the dialog shows, nothing written ────────────
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_preview(p_farmid text, p_input jsonb)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    m      jsonb := public.fngenericlandedcost_check(p_farmid, p_input, NULLIF(p_input->>'costId', '')::int);
    v_lines jsonb;
    v_tot  jsonb;
BEGIN
    WITH a AS (
        SELECT * FROM public.fngenericlandedcost_allocate(p_farmid, p_input->'targets', COALESCE(p_input->>'allocationMethod', 'ByQuantity'),
                                                          (m->>'capital')::numeric)
    ), pl AS (
        SELECT a.linenumber, SUM(CASE WHEN x.kind = 'OnHand' AND x.isdeferred THEN x.amount ELSE 0 END) AS deferred,
               SUM(CASE WHEN x.kind = 'Disposed' AND x.class <> 'Immediate' THEN x.amount ELSE 0 END) AS late,
               SUM(CASE WHEN x.class = 'Immediate' THEN x.amount ELSE 0 END) AS immediate,
               SUM(CASE WHEN x.kind = 'Disposed' THEN x.quantity ELSE 0 END) AS gone
        FROM a CROSS JOIN LATERAL public.fngenericlandedcost_plan(a.layerid, a.amount) x
        GROUP BY a.linenumber
    )
    SELECT jsonb_agg(jsonb_build_object(
               'lineNumber', a.linenumber, 'targetGroup', a.targetgroup, 'targetType', a.targettype, 'label', a.targetlabel,
               'layerId', a.layerid, 'productId', a.productid, 'batchId', a.batchid, 'unitId', a.unitid, 'purchaseId', a.purchaseid,
               'basis', a.basisvalue, 'sharePercent', a.sharepercent, 'amount', a.amount, 'unit', a.unitname,
               'quantity', a.population, 'onHand', a.onhand, 'gone', COALESCE(pl.gone, 0),
               'purchaseCost', a.basevalue,
               'costBefore', (SELECT COALESCE(SUM(l.totalcost), 0) FROM public.fngenericlandedcost_tree(a.layerid) t
                              JOIN genericcostlayers l ON l.genericcostlayerid = t.layerid),
               'deferredNow', COALESCE(pl.deferred, 0), 'recognizedNow', COALESCE(pl.late, 0) + COALESCE(pl.immediate, 0),
               'lateRecognized', COALESCE(pl.late, 0), 'immediate', COALESCE(pl.immediate, 0))
           ORDER BY a.linenumber),
           jsonb_build_object('allocated', COALESCE(SUM(a.amount), 0), 'deferredNow', COALESCE(SUM(pl.deferred), 0),
                              'lateRecognized', COALESCE(SUM(pl.late), 0), 'immediate', COALESCE(SUM(pl.immediate), 0))
    INTO v_lines, v_tot
    FROM a LEFT JOIN pl USING (linenumber);
    RETURN jsonb_build_object(
        'money', m, 'lines', COALESCE(v_lines, '[]'::jsonb), 'totals', v_tot,
        'unallocated', (m->>'capital')::numeric - COALESCE((v_tot->>'allocated')::numeric, 0),
        'impact', jsonb_build_object(
            'inventoryIncrease', COALESCE((v_tot->>'deferredNow')::numeric, 0),
            'recognizedNow', COALESCE((v_tot->>'lateRecognized')::numeric, 0) + COALESCE((v_tot->>'immediate')::numeric, 0),
            'cashOut', CASE WHEN m->>'sourceKind' = 'ExistingExpense' THEN 0 ELSE COALESCE((m->>'paid')::numeric, 0) END,
            'supplierBalance', CASE WHEN m->>'sourceKind' = 'ExistingExpense' THEN 0
                                    ELSE (m->>'total')::numeric - COALESCE((m->>'paid')::numeric, 0) END,
            'taxCredit', (m->>'recoverable')::numeric,
            'lockedUpTo', public.fngeneric_lockdate(p_farmid)));
END $f$;

-- ─── 13. save a draft ─────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_save(p_farmid text, p_input jsonb, p_by text)
RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_id   integer := NULLIF(p_input->>'costId', '')::int;
    m      jsonb;
    v_key  text := NULLIF(btrim(COALESCE(p_input->>'requestKey', '')), '');
    c      genericinventorycosts%ROWTYPE;
BEGIN
    PERFORM public.spgenericinventorycostcategory_ensure(p_farmid);
    IF v_id IS NULL AND v_key IS NOT NULL THEN
        SELECT inventorycostid INTO v_id FROM genericinventorycosts WHERE farmid = p_farmid AND requestkey = v_key;
        IF v_id IS NOT NULL THEN RETURN v_id; END IF;   -- the same request again: nothing new
    END IF;
    IF v_id IS NOT NULL THEN
        SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = v_id AND farmid = p_farmid FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
        IF c.status <> 'Draft' THEN
            RAISE EXCEPTION 'NotDraft: % is %. Only a draft can be changed; reverse it to correct it.', c.costnumber, lower(c.status) USING ERRCODE = 'P0001';
        END IF;
    END IF;
    m := public.fngenericlandedcost_check(p_farmid, p_input, v_id);
    IF v_id IS NULL THEN
        INSERT INTO genericinventorycosts (farmid, costdate, requestkey, createdby) VALUES (p_farmid, (p_input->>'costDate')::date, v_key, p_by)
        RETURNING inventorycostid INTO v_id;
    END IF;
    UPDATE genericinventorycosts SET
        costdate = (p_input->>'costDate')::date, categoryid = NULLIF(p_input->>'categoryId', '')::int,
        supplierid = CASE WHEN m->>'sourceKind' = 'ExistingExpense' THEN (SELECT e.genericsupplierid FROM genericexpenses e WHERE e.genericexpenseid = (m->>'expense')::int)
                          ELSE NULLIF(p_input->>'supplierId', '')::int END,
        reference = NULLIF(btrim(COALESCE(p_input->>'reference', '')), ''), description = NULLIF(btrim(COALESCE(p_input->>'description', '')), ''),
        netamount = (m->>'net')::numeric, taxamount = (m->>'tax')::numeric, taxrate = NULLIF(m->>'taxRate', '')::numeric,
        taxinclusive = (m->>'taxInclusive')::boolean, recoverability = m->>'recoverability',
        recoverypercent = NULLIF(m->>'recoveryPercent', '')::numeric, recoverableamount = (m->>'recoverable')::numeric,
        nonrecoverableamount = (m->>'nonRecoverable')::numeric, capitalamount = (m->>'capital')::numeric,
        totalamount = (m->>'total')::numeric,
        amountpaid = 0,
        paymentmethod = NULLIF(p_input->>'paymentMethod', ''), cashaccountid = NULLIF(p_input->>'cashAccountId', '')::int,
        duedate = NULLIF(p_input->>'dueDate', '')::date,
        allocationmethod = COALESCE(NULLIF(p_input->>'allocationMethod', ''), 'ByQuantity'),
        sourcekind = m->>'sourceKind', sourceexpenseid = NULLIF(m->>'expense', '')::int,
        notes = NULLIF(btrim(COALESCE(p_input->>'notes', '')), ''),
        targets = p_input->'targets',
        updatedat = (now() AT TIME ZONE 'utc')
    WHERE inventorycostid = v_id;
    UPDATE genericinventorycosts SET paidnow = COALESCE((m->>'paid')::numeric, 0) WHERE inventorycostid = v_id;
    PERFORM public.fngenericlandedcost_writelines(v_id);
    RETURN v_id;
END $f$;

CREATE OR REPLACE FUNCTION public.fngenericlandedcost_writelines(p_costid integer)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE c genericinventorycosts%ROWTYPE;
BEGIN
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid;
    DELETE FROM genericinventorycostlines l WHERE l.inventorycostid = p_costid
       AND NOT EXISTS (SELECT 1 FROM genericinventorycostpostings x WHERE x.lineid = l.lineid);
    INSERT INTO genericinventorycostlines (inventorycostid, farmid, linenumber, targetgroup, targettype, targetlabel, genericcostlayerid,
                                           genericproductid, genericbatchid, genericunitid, genericpurchaseid, genericpurchaseitemid,
                                           basisvalue, manualamount, manualpercent, sharepercent, amount, populationqty, onhandqty)
    SELECT p_costid, c.farmid, a.linenumber, a.targetgroup, a.targettype, a.targetlabel, a.layerid, a.productid, a.batchid, a.unitid,
           a.purchaseid, a.purchaseitemid, a.basisvalue, a.manualamount, a.manualpercent, a.sharepercent, a.amount, a.population, a.onhand
    FROM public.fngenericlandedcost_allocate(c.farmid, c.targets, c.allocationmethod, c.capitalamount) a;
END $f$;

-- ─── 14. approve: the cost reaches the stock, the supplier, the tax and the P&L ──
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_lockproducts(p_costid integer)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE r record;
BEGIN
    -- the same lock the cost engine takes for a stock movement: a sale of the
    -- same item waits, or this waits for the sale (Test 27)
    FOR r IN SELECT DISTINCT l.farmid, l.genericproductid FROM genericinventorycostlines l WHERE l.inventorycostid = p_costid
             ORDER BY l.genericproductid LOOP
        PERFORM pg_advisory_xact_lock(hashtext('genericcost:' || r.farmid || ':' || r.genericproductid));
    END LOOP;
END $f$;

CREATE OR REPLACE FUNCTION public.fngenericlandedcost_assert(p_eventid integer)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_bad text;
BEGIN
    SELECT string_agg(DISTINCT '#' || l.genericcostlayerid, ', ') INTO v_bad
    FROM genericinventorycostpostings x JOIN genericcostlayers l ON l.genericcostlayerid = x.genericcostlayerid
    WHERE x.eventid = p_eventid AND x.kind IN ('OnHand', 'Restored')
      AND (l.remainingcost < -0.005 OR l.deferredremainingcost < -0.005 OR l.deferredremainingcost > l.remainingcost + 0.01
           OR l.deferredremainingcost > l.deferredtotalcost + 0.01 OR l.remainingcost > l.totalcost + 0.01);
    IF v_bad IS NOT NULL THEN
        RAISE EXCEPTION 'CostCheck: The stock cost would go out of range on layer(s) %. Nothing was posted.', v_bad USING ERRCODE = 'P0001';
    END IF;
END $f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_approve(p_farmid text, p_costid integer, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    c       genericinventorycosts%ROWTYPE;
    ln      genericinventorycostlines%ROWTYPE;
    v_ev    integer;
    v_res   jsonb;
    v_label text;
    v_cn    text;
    v_tax   boolean;
    v_splits jsonb;
    v_e     genericexpenses%ROWTYPE;
    v_rid   integer;
BEGIN
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
    IF c.status = 'Approved' THEN RETURN public.spgenericinventorycost_get(p_farmid, p_costid); END IF;   -- a retry: nothing again
    IF c.status <> 'Draft' THEN RAISE EXCEPTION 'NotDraft: This cost is %.', lower(c.status) USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngeneric_assertopen(p_farmid, c.costdate, 'This inventory cost');
    IF c.kind = 'Cost' THEN
        PERFORM public.fngenericlandedcost_check(p_farmid,
            jsonb_build_object('costDate', c.costdate, 'categoryId', c.categoryid, 'supplierId', c.supplierid, 'amount', c.netamount + c.taxamount,
                               'taxAmount', c.taxamount, 'taxInclusive', true, 'recoverability', c.recoverability,
                               'recoveryPercent', c.recoverypercent, 'amountPaid', c.paidnow, 'cashAccountId', c.cashaccountid,
                               'sourceKind', c.sourcekind, 'sourceExpenseId', c.sourceexpenseid), p_costid);
    END IF;
    PERFORM public.fngenericlandedcost_lockproducts(p_costid);
    -- the shares are worked out again now, under the lock, from the stock as it is
    IF c.kind = 'Cost' THEN PERFORM public.fngenericlandedcost_writelines(p_costid); PERFORM public.fngenericlandedcost_lockproducts(p_costid); END IF;

    PERFORM pg_advisory_xact_lock(hashtext('generic-inventorycostno:' || p_farmid));
    IF c.costnumber IS NULL THEN
        SELECT CASE c.kind WHEN 'Credit' THEN 'ICN-' ELSE 'IC-' END
               || lpad((COALESCE(MAX(NULLIF(regexp_replace(x.costnumber, '\D', '', 'g'), '')::int), 0) + 1)::text, 5, '0')
        INTO c.costnumber FROM genericinventorycosts x WHERE x.farmid = p_farmid AND x.kind = c.kind AND x.costnumber IS NOT NULL;
    END IF;
    SELECT name INTO v_cn FROM genericinventorycostcategories WHERE categoryid = c.categoryid;
    v_label := c.costnumber || ' ' || COALESCE(v_cn, 'Additional cost') || COALESCE(': ' || c.description, '');

    INSERT INTO genericinventorycostevents (farmid, inventorycostid, eventtype, eventdate, createdby)
    VALUES (p_farmid, p_costid, 'Approve', c.costdate, p_by) RETURNING eventid INTO v_ev;

    FOR ln IN SELECT * FROM genericinventorycostlines WHERE inventorycostid = p_costid ORDER BY linenumber LOOP
        v_res := public.fngenericlandedcost_apply(ln.lineid, ln.amount, v_ev);
        UPDATE genericinventorycostlines SET populationqty = (v_res->>'population')::numeric, onhandqty = (v_res->>'onHand')::numeric,
               disposedqty = (v_res->>'disposed')::numeric, deferredamount = (v_res->>'deferred')::numeric,
               recognizedamount = (v_res->>'recognized')::numeric, onhandexpensed = (v_res->>'immediate')::numeric
        WHERE lineid = ln.lineid;
    END LOOP;
    PERFORM public.fngenericlandedcost_assert(v_ev);
    UPDATE genericinventorycosts SET status = 'Approved', costnumber = c.costnumber, approvedby = p_by,
           approvedat = (now() AT TIME ZONE 'utc'), approveeventid = v_ev, updatedat = (now() AT TIME ZONE 'utc')
    WHERE inventorycostid = p_costid;
    PERFORM public.spgenericlandedcost_syncevent(v_ev, p_by);

    IF c.kind = 'Cost' AND c.sourcekind = 'New' THEN
        -- the supplier is owed the whole invoice; what was paid now is a normal supplier payment
        PERFORM public.fngenericsupplier_ledgermove(p_farmid, c.supplierid, c.totalamount, 'InventoryCost', v_label, p_by);
        IF c.paidnow > 0 THEN
            PERFORM public.spgenericsupplierpayment_record(
                p_farmid, c.supplierid, c.paidnow,
                jsonb_build_array(jsonb_build_object('documenttype', 'InventoryCost', 'documentid', p_costid, 'amount', c.paidnow)),
                COALESCE(NULLIF(c.paymentmethod, ''), 'Cash'), c.costdate::timestamp, c.cashaccountid, c.reference,
                v_label || ' (paid with the cost)', 'InventoryCostEntry', p_by);
        END IF;
        -- tax: the same ledger rows a purchase writes
        SELECT taxenabled INTO v_tax FROM genericcompanytaxsettings WHERE lower(farmid) = lower(p_farmid);
        IF COALESCE(v_tax, false) AND c.taxamount > 0 THEN
            INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, debitamount, creditamount, taxrate, description, createdby)
            VALUES (p_farmid, c.costdate, 'InputTax', 'InventoryCost', p_costid, c.taxamount, 0, c.taxrate, 'Tax on ' || v_label, p_by);
            IF c.recoverableamount > 0 THEN
                INSERT INTO generictaxledger (farmid, transactiondate, entrytype, sourcetype, sourceid, debitamount, creditamount, taxrate, description, createdby)
                VALUES (p_farmid, c.costdate, 'InputTaxCredit', 'InventoryCost', p_costid, c.recoverableamount, 0, c.taxrate,
                        'Recoverable tax on ' || v_label, p_by);
            END IF;
        END IF;
    ELSIF c.kind = 'Cost' AND c.sourcekind = 'ExistingExpense' THEN
        -- the expense is already on the P&L as a running cost: move this much of it
        -- out, on the cost's own date (the old month is not rewritten)
        SELECT * INTO v_e FROM genericexpenses WHERE genericexpenseid = c.sourceexpenseid;
        INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, notes,
                                     createdby, approvedby, approvedat, sourcetype, sourceid, amountpaid, genericsupplierid, correctsexpenseid)
        VALUES (p_farmid, c.costdate, v_e.genericexpensecategoryid,
                left('Moved into stock: ' || COALESCE(NULLIF(btrim(v_e.description), ''), 'Expense #' || v_e.genericexpenseid) || ' (' || c.costnumber || ')', 500),
                -c.capitalamount, 'NonCash', 'Approved',
                'Non-cash: this part of expense #' || v_e.genericexpenseid || ' is an inventory cost (' || c.costnumber || ').',
                p_by, p_by, (now() AT TIME ZONE 'utc'), 'GenericLandedReclass', v_ev, -c.capitalamount, v_e.genericsupplierid, v_e.genericexpenseid)
        RETURNING genericexpenseid INTO v_rid;
        SELECT jsonb_agg(jsonb_build_object('projectId', a.genericprojectid, 'share', a.share, 'costClass', a.costclass)) INTO v_splits
        FROM genericprojectallocations a WHERE a.farmid = p_farmid AND a.sourcetype = 'Expense' AND a.sourceid = v_e.genericexpenseid AND a.status = 'Active';
        IF v_splits IS NOT NULL THEN
            PERFORM public.spgenericproject_attach(p_farmid, 'Expense', v_rid, jsonb_build_object('splits', v_splits), p_by);
        END IF;
    END IF;
    RETURN public.spgenericinventorycost_get(p_farmid, p_costid);
END $f$;

-- save + approve in one step (the dialog's "Record cost"). A repeated request
-- (double-click, network retry) finds the first one and returns it.
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_post(p_farmid text, p_input jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_id integer;
BEGIN
    IF NULLIF(btrim(COALESCE(p_input->>'requestKey', '')), '') IS NOT NULL THEN
        PERFORM pg_advisory_xact_lock(hashtext('generic-inventorycostreq:' || p_farmid || ':' || (p_input->>'requestKey')));
    END IF;
    v_id := public.spgenericinventorycost_save(p_farmid, p_input, p_by);
    RETURN public.spgenericinventorycost_approve(p_farmid, v_id, p_by);
END $f$;

-- ─── 15. reverse: the same arithmetic, the other way, on the reversal date ──
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_reverse(p_farmid text, p_costid integer, p_input jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    c        genericinventorycosts%ROWTYPE;
    ln       genericinventorycostlines%ROWTYPE;
    v_reason text := NULLIF(btrim(COALESCE(p_input->>'reason', '')), '');
    v_date   date := COALESCE(NULLIF(p_input->>'date', '')::date, public.fncompany_businessdate(p_farmid), (now() AT TIME ZONE 'utc')::date);
    v_mode   text := COALESCE(NULLIF(p_input->>'handling', ''), 'KeepAsCredit');
    v_acct   integer := NULLIF(p_input->>'refundAccountId', '')::int;
    v_ev     integer;
    v_label  text;
    a        record;
    v_amt    numeric;
    v_owed   numeric;
    v_e      genericexpenses%ROWTYPE;
    v_pay    integer;
BEGIN
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Reason: Say why this cost is being reversed.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
    IF c.status = 'Reversed' THEN RETURN public.spgenericinventorycost_get(p_farmid, p_costid); END IF;
    IF c.status <> 'Approved' THEN RAISE EXCEPTION 'NotApproved: Only an approved cost can be reversed. A draft can simply be deleted.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericinventorycosts x WHERE x.parentcostid = p_costid AND x.status = 'Approved') THEN
        RAISE EXCEPTION 'HasCredits: Reverse the supplier credit(s) on % first: %.', c.costnumber,
            (SELECT string_agg(x.costnumber, ', ') FROM genericinventorycosts x WHERE x.parentcostid = p_costid AND x.status = 'Approved')
            USING ERRCODE = 'P0001';
    END IF;
    IF v_mode NOT IN ('KeepAsCredit', 'Refund') THEN RAISE EXCEPTION 'Handling: Choose credit or refund.' USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngeneric_assertopen(p_farmid, v_date, 'This reversal');
    PERFORM public.fngenericlandedcost_lockproducts(p_costid);
    v_label := c.costnumber || ' reversed';

    INSERT INTO genericinventorycostevents (farmid, inventorycostid, eventtype, eventdate, createdby)
    VALUES (p_farmid, p_costid, 'Reverse', v_date, p_by) RETURNING eventid INTO v_ev;
    FOR ln IN SELECT * FROM genericinventorycostlines WHERE inventorycostid = p_costid ORDER BY linenumber LOOP
        PERFORM public.fngenericlandedcost_apply(ln.lineid, -ln.amount, v_ev);
    END LOOP;
    PERFORM public.fngenericlandedcost_assert(v_ev);
    PERFORM public.spgenericlandedcost_syncevent(v_ev, p_by);

    IF c.kind = 'Cost' AND c.sourcekind = 'New' THEN
        -- payments on it become supplier credit (or come back as a refund); nothing is owed any more
        FOR a IN SELECT sa.allocationid, sa.paymentid, sa.amountapplied FROM supplierpaymentallocation sa
                 WHERE sa.farmid = p_farmid AND sa.module = 'generic' AND sa.documenttype = 'InventoryCost'
                   AND sa.documentid = p_costid AND sa.status = 'Posted' LOOP
            v_amt := public.fngenericpurchase_releaseallocation(p_farmid, a.allocationid, v_label || ': ' || v_reason, p_by);
            IF v_mode = 'Refund' AND v_amt > 0 THEN
                IF v_acct IS NULL THEN RAISE EXCEPTION 'RefundAccount: Choose the account the refund came into.' USING ERRCODE = 'P0001'; END IF;
                PERFORM public.spgenericsupplierrefund_record(p_farmid, a.paymentid, v_amt, v_acct, 'Cash', v_date, v_label || ': ' || v_reason, p_by);
            END IF;
        END LOOP;
        PERFORM public.fngenericsupplier_ledgermove(p_farmid, c.supplierid, -c.totalamount, 'InventoryCostReversal',
                                                   c.costnumber || ' reversed: ' || v_reason, p_by);
        UPDATE generictaxledger SET status = 'Reversed' WHERE farmid = p_farmid AND sourcetype = 'InventoryCost' AND sourceid = p_costid;
    ELSIF c.kind = 'Cost' AND c.sourcekind = 'ExistingExpense' THEN
        SELECT * INTO v_e FROM genericexpenses WHERE farmid = p_farmid AND sourcetype = 'GenericLandedReclass' AND sourceid = c.approveeventid AND NOT isdeleted;
        IF v_e.genericexpenseid IS NOT NULL THEN
            INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod, status, notes,
                                         createdby, approvedby, approvedat, sourcetype, sourceid, amountpaid, genericsupplierid, correctsexpenseid)
            VALUES (p_farmid, v_date, v_e.genericexpensecategoryid, left('Back to a running cost: ' || v_e.description, 500), -v_e.amount, 'NonCash', 'Approved',
                    'Non-cash: ' || c.costnumber || ' was reversed.', p_by, p_by, (now() AT TIME ZONE 'utc'), 'GenericLandedReclass', v_ev, -v_e.amount,
                    v_e.genericsupplierid, v_e.correctsexpenseid);
        END IF;
    ELSIF c.kind = 'Credit' THEN
        -- undo the credit: take back what it paid off, then cancel it
        SELECT creditpaymentid INTO v_pay FROM genericinventorycosts WHERE inventorycostid = p_costid;
        IF c.refundid IS NOT NULL THEN
            PERFORM public.spgenericsupplierrefund_reverse(p_farmid, c.refundid, v_label || ': ' || v_reason, p_by);
        END IF;
        IF v_pay IS NOT NULL THEN
            -- what the credit paid off is owed again
            FOR a IN SELECT sa.allocationid FROM supplierpaymentallocation sa
                     WHERE sa.farmid = p_farmid AND sa.paymentid = v_pay AND sa.status = 'Posted' LOOP
                PERFORM public.fngenericpurchase_releaseallocation(p_farmid, a.allocationid, v_label || ': ' || v_reason, p_by);
            END LOOP;
            PERFORM public.spgenericsuppliercredit_reverse(p_farmid, v_pay, v_label || ': ' || v_reason, p_by);
        END IF;
    END IF;
    UPDATE genericinventorycosts SET status = 'Reversed', reversedby = p_by, reversedat = (now() AT TIME ZONE 'utc'), reversaldate = v_date,
           reversalreason = v_reason, reverseeventid = v_ev, credithandling = CASE WHEN c.kind = 'Cost' THEN v_mode ELSE credithandling END,
           refundaccountid = CASE WHEN c.kind = 'Cost' AND v_mode = 'Refund' THEN v_acct ELSE refundaccountid END,
           updatedat = (now() AT TIME ZONE 'utc')
    WHERE inventorycostid = p_costid;
    RETURN public.spgenericinventorycost_get(p_farmid, p_costid);
END $f$;

-- ─── 16. supplier credit on an approved cost ──────────────────────────────
-- Shared over the cost's own allocation, so every item it reached gives back
-- the same share; on stock already gone the credit reduces what was
-- recognised. The money: first off what is still owed on the cost, the rest
-- stays as supplier credit or comes back as a refund.
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_credit(p_farmid text, p_costid integer, p_input jsonb, p_by text, p_preview boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    pc       genericinventorycosts%ROWTYPE;
    v_amt    numeric := round(COALESCE(NULLIF(p_input->>'amount', '')::numeric, 0), 2);
    v_date   date := COALESCE(NULLIF(p_input->>'date', '')::date, public.fncompany_businessdate(p_farmid), (now() AT TIME ZONE 'utc')::date);
    v_reason text := NULLIF(btrim(COALESCE(p_input->>'reason', '')), '');
    v_mode   text := COALESCE(NULLIF(p_input->>'handling', ''), 'KeepAsCredit');
    v_acct   integer := NULLIF(p_input->>'refundAccountId', '')::int;
    v_key    text := NULLIF(btrim(COALESCE(p_input->>'requestKey', '')), '');
    v_free   numeric;
    v_owed   numeric;
    v_off    numeric;
    v_id     integer;
    v_pay    integer;
    v_ref    integer;
    v_n      integer;
    v_i      integer := 0;
    v_done   numeric := 0;
    v_share  numeric;
    ln       genericinventorycostlines%ROWTYPE;
    v_prev   jsonb;
BEGIN
    SELECT * INTO pc FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR pc.kind <> 'Cost' OR pc.status <> 'Approved' THEN
        RAISE EXCEPTION 'NotApproved: A credit can only be given on an approved inventory cost.' USING ERRCODE = 'P0001';
    END IF;
    IF pc.sourcekind <> 'New' THEN
        RAISE EXCEPTION 'CreditSource: This cost came from an existing expense; correct that expense instead.' USING ERRCODE = 'P0001';
    END IF;
    IF v_key IS NOT NULL THEN
        SELECT inventorycostid INTO v_id FROM genericinventorycosts WHERE farmid = p_farmid AND requestkey = v_key;
        IF v_id IS NOT NULL THEN RETURN public.spgenericinventorycost_get(p_farmid, v_id); END IF;
    END IF;
    v_free := pc.capitalamount - COALESCE((SELECT SUM(x.capitalamount) FROM genericinventorycosts x
                                           WHERE x.parentcostid = p_costid AND x.status = 'Approved'), 0);
    IF v_amt <= 0 OR v_amt > v_free + 0.004 THEN
        RAISE EXCEPTION 'CreditAmount: The credit must be more than 0 and at most % (what is left of the cost).', to_char(v_free, 'FM999,999,999,990.00')
            USING ERRCODE = 'P0001';
    END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Reason: Say what the credit is for.' USING ERRCODE = 'P0001'; END IF;
    IF v_mode = 'Refund' AND v_acct IS NULL THEN RAISE EXCEPTION 'RefundAccount: Choose the account the refund came into.' USING ERRCODE = 'P0001'; END IF;
    PERFORM public.fngeneric_assertopen(p_farmid, v_date, 'This credit');
    v_owed := GREATEST(pc.totalamount - pc.amountpaid, 0);
    v_off  := LEAST(v_amt, v_owed);

    IF p_preview THEN
        SELECT jsonb_agg(jsonb_build_object('label', l.targetlabel, 'amount', -round(v_amt * l.amount / NULLIF(pc.capitalamount, 0), 2),
                                            'deferredNow', (SELECT COALESCE(SUM(x.amount), 0) FROM public.fngenericlandedcost_plan(l.genericcostlayerid,
                                                             -round(v_amt * l.amount / NULLIF(pc.capitalamount, 0), 2)) x WHERE x.kind = 'OnHand' AND x.isdeferred),
                                            'recognizedNow', (SELECT COALESCE(SUM(x.amount), 0) FROM public.fngenericlandedcost_plan(l.genericcostlayerid,
                                                             -round(v_amt * l.amount / NULLIF(pc.capitalamount, 0), 2)) x WHERE x.kind = 'Disposed' OR x.class = 'Immediate'))
                         ORDER BY l.linenumber)
        INTO v_prev FROM genericinventorycostlines l WHERE l.inventorycostid = p_costid;
        RETURN jsonb_build_object('amount', v_amt, 'offOwed', v_off, 'credit', CASE WHEN v_mode = 'KeepAsCredit' THEN v_amt - v_off ELSE 0 END,
                                  'refund', CASE WHEN v_mode = 'Refund' THEN v_amt - v_off ELSE 0 END, 'lines', v_prev, 'free', v_free);
    END IF;

    INSERT INTO genericinventorycosts (farmid, kind, parentcostid, costdate, categoryid, supplierid, reference, description, netamount,
                                       capitalamount, totalamount, allocationmethod, status, notes, requestkey, createdby, credithandling,
                                       refundaccountid, targets, sourcekind)
    VALUES (p_farmid, 'Credit', p_costid, v_date, pc.categoryid, pc.supplierid, NULLIF(btrim(COALESCE(p_input->>'reference', '')), ''),
            v_reason, v_amt, v_amt, v_amt, 'ManualAmount', 'Draft', NULL, v_key, p_by, v_mode, v_acct, pc.targets, 'New')
    RETURNING inventorycostid INTO v_id;
    SELECT COUNT(*) INTO v_n FROM genericinventorycostlines WHERE inventorycostid = p_costid;
    FOR ln IN SELECT * FROM genericinventorycostlines WHERE inventorycostid = p_costid ORDER BY linenumber LOOP
        v_i := v_i + 1;
        v_share := CASE WHEN v_i = v_n THEN v_amt - v_done ELSE round(v_amt * ln.amount / NULLIF(pc.capitalamount, 0), 2) END;
        v_done := v_done + v_share;
        INSERT INTO genericinventorycostlines (inventorycostid, farmid, linenumber, targetgroup, targettype, targetlabel, genericcostlayerid,
                                               genericproductid, genericbatchid, genericunitid, genericpurchaseid, genericpurchaseitemid,
                                               basisvalue, manualamount, sharepercent, amount)
        VALUES (v_id, p_farmid, ln.linenumber, ln.targetgroup, ln.targettype, ln.targetlabel, ln.genericcostlayerid, ln.genericproductid,
                ln.genericbatchid, ln.genericunitid, ln.genericpurchaseid, ln.genericpurchaseitemid, ln.basisvalue, -v_share, ln.sharepercent, -v_share);
    END LOOP;
    PERFORM public.spgenericinventorycost_approve(p_farmid, v_id, p_by);

    -- money
    v_pay := public.spgenericsuppliercredit_createmanual(p_farmid, pc.supplierid, 'SupplierCreditNote', v_amt, v_date::timestamp,
                                                         NULLIF(btrim(COALESCE(p_input->>'reference', '')), ''),
                                                         'Credit on ' || pc.costnumber || ': ' || v_reason, p_by);
    IF v_off > 0 THEN
        PERFORM public.spgenericsuppliercredit_apply(p_farmid, v_pay, 'InventoryCost', p_costid, v_off, p_by);
    END IF;
    IF v_mode = 'Refund' AND v_amt - v_off > 0 THEN
        v_ref := public.spgenericsupplierrefund_record(p_farmid, v_pay, v_amt - v_off, v_acct, 'Cash', v_date,
                                                       'Refund of credit on ' || pc.costnumber || ': ' || v_reason, p_by);
    END IF;
    UPDATE genericinventorycosts SET creditpaymentid = v_pay, refundid = v_ref, amountpaid = v_amt WHERE inventorycostid = v_id;
    RETURN public.spgenericinventorycost_get(p_farmid, v_id);
END $f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_delete(p_farmid text, p_costid integer, p_by text)
RETURNS void LANGUAGE plpgsql AS $f$
DECLARE c genericinventorycosts%ROWTYPE;
BEGIN
    SELECT * INTO c FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001'; END IF;
    IF c.status <> 'Draft' THEN RAISE EXCEPTION 'NotDraft: Only a draft can be deleted. Reverse an approved cost instead.' USING ERRCODE = 'P0001'; END IF;
    DELETE FROM genericinventorycostreceipts WHERE inventorycostid = p_costid;
    DELETE FROM genericinventorycostlines WHERE inventorycostid = p_costid;
    DELETE FROM genericinventorycosts WHERE inventorycostid = p_costid;
END $f$;

-- ─── 17. reads ────────────────────────────────────────────────────────────
-- what is left of one line on the stock still owned (deferred), by its per-unit share
CREATE OR REPLACE FUNCTION public.fngenericlandedcost_linestate(p_lineid integer)
RETURNS TABLE(remainingdeferred numeric, onhandqty numeric, onhandvalue numeric)
LANGUAGE sql STABLE AS $f$
    SELECT round(COALESCE(SUM(CASE WHEN public.fngenericlandedcost_isdeferred(l) THEN l.remainingquantity END), 0) * ln.amount / NULLIF(ln.populationqty, 0), 2),
           COALESCE(SUM(l.remainingquantity), 0),
           round(COALESCE(SUM(l.remainingquantity), 0) * ln.amount / NULLIF(ln.populationqty, 0), 2)
    FROM genericinventorycostlines ln
    LEFT JOIN LATERAL public.fngenericlandedcost_tree(ln.genericcostlayerid) t ON true
    LEFT JOIN genericcostlayers l ON l.genericcostlayerid = t.layerid
    WHERE ln.lineid = p_lineid
    GROUP BY ln.amount, ln.populationqty;
$f$;

CREATE OR REPLACE FUNCTION public.fngenericlandedcost_coststate(p_costid integer)
RETURNS TABLE(allocated numeric, remainingdeferred numeric, recognized numeric, status text)
LANGUAGE sql STABLE AS $f$
    WITH c AS (SELECT * FROM genericinventorycosts WHERE inventorycostid = p_costid),
    s AS (SELECT COALESCE(SUM(ln.amount), 0) AS alloc, COALESCE(SUM(st.remainingdeferred), 0) AS rem
          FROM genericinventorycostlines ln CROSS JOIN LATERAL public.fngenericlandedcost_linestate(ln.lineid) st
          WHERE ln.inventorycostid = p_costid)
    SELECT s.alloc,
           CASE WHEN c.status = 'Approved' THEN s.rem ELSE 0 END,
           CASE WHEN c.status = 'Approved' THEN s.alloc - s.rem ELSE 0 END,
           CASE WHEN c.status = 'Draft' THEN 'Draft'
                WHEN c.status = 'Reversed' THEN 'Reversed'
                WHEN c.kind = 'Credit' THEN 'Credit'
                WHEN EXISTS (SELECT 1 FROM genericinventorycosts x WHERE x.parentcostid = c.inventorycostid AND x.status = 'Approved') THEN 'Adjusted'
                WHEN abs(s.rem) < 0.005 THEN 'FullyRecognized'
                WHEN abs(s.alloc - s.rem) < 0.005 THEN 'Deferred'
                ELSE 'PartiallyRecognized' END
    FROM c, s;
$f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_get(p_farmid text, p_costid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'costId', c.inventorycostid, 'number', c.costnumber, 'kind', c.kind, 'parentCostId', c.parentcostid,
        'parentNumber', (SELECT x.costnumber FROM genericinventorycosts x WHERE x.inventorycostid = c.parentcostid),
        'costDate', c.costdate, 'categoryId', c.categoryid, 'category', cat.name, 'supplierId', c.supplierid, 'supplier', s.suppliername,
        'reference', c.reference, 'description', c.description,
        'net', c.netamount, 'tax', c.taxamount, 'taxRate', c.taxrate, 'taxInclusive', c.taxinclusive, 'recoverability', c.recoverability,
        'recoveryPercent', c.recoverypercent, 'recoverable', c.recoverableamount, 'nonRecoverable', c.nonrecoverableamount,
        'capital', c.capitalamount, 'total', c.totalamount, 'paidNow', c.paidnow,
        'amountPaid', CASE WHEN c.kind = 'Cost' THEN c.amountpaid END,
        'balance', CASE WHEN c.kind = 'Cost' AND c.sourcekind = 'New' AND c.status = 'Approved' THEN GREATEST(c.totalamount - c.amountpaid, 0) ELSE 0 END,
        'paymentMethod', c.paymentmethod) || jsonb_build_object('cashAccountId', c.cashaccountid, 'dueDate', c.duedate,
        'allocationMethod', c.allocationmethod, 'sourceKind', c.sourcekind, 'sourceExpenseId', c.sourceexpenseid,
        'status', c.status, 'state', st.status, 'allocated', st.allocated, 'remainingDeferred', st.remainingdeferred, 'recognized', st.recognized,
        'notes', c.notes, 'targets', c.targets, 'createdBy', c.createdby, 'createdAt', c.createdat,
        'approvedBy', c.approvedby, 'approvedAt', c.approvedat, 'reversedBy', c.reversedby, 'reversedAt', c.reversedat,
        'reversalDate', c.reversaldate, 'reversalReason', c.reversalreason, 'creditHandling', c.credithandling,
        'creditHandlingSet', c.credithandling IS NOT NULL) || jsonb_build_object(
        'lines', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'lineId', l.lineid, 'lineNumber', l.linenumber, 'targetGroup', l.targetgroup, 'targetType', l.targettype,
                    'label', l.targetlabel, 'layerId', l.genericcostlayerid, 'productId', l.genericproductid,
                    'product', (SELECT p.productname FROM genericproducts p WHERE p.genericproductid = l.genericproductid),
                    'batchId', l.genericbatchid, 'unitId', l.genericunitid, 'purchaseId', l.genericpurchaseid,
                    'basis', l.basisvalue, 'sharePercent', l.sharepercent, 'amount', l.amount,
                    'quantity', l.populationqty, 'onHandAtApproval', l.onhandqty, 'goneAtApproval', l.disposedqty,
                    'deferredAtApproval', l.deferredamount, 'recognizedAtApproval', COALESCE(l.recognizedamount, 0) + COALESCE(l.onhandexpensed, 0),
                    'remainingDeferred', ls.remainingdeferred, 'onHandNow', ls.onhandqty) ORDER BY l.linenumber)
                    FROM genericinventorycostlines l CROSS JOIN LATERAL public.fngenericlandedcost_linestate(l.lineid) ls
                    WHERE l.inventorycostid = c.inventorycostid), '[]'::jsonb),
        'events', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'eventId', e.eventid, 'type', e.eventtype, 'date', e.eventdate, 'by', e.createdby, 'at', e.createdat,
                    'deferred', (SELECT COALESCE(SUM(x.deferredadded), 0) FROM genericinventorycostpostings x WHERE x.eventid = e.eventid),
                    'recognized', (SELECT COALESCE(SUM(x.recognized), 0) FROM genericinventorycostpostings x WHERE x.eventid = e.eventid),
                    'expenses', COALESCE((SELECT jsonb_agg(jsonb_build_object('expenseId', x.genericexpenseid, 'amount', x.amount,
                                                                              'description', x.description, 'type', x.sourcetype))
                                          FROM genericexpenses x WHERE x.farmid = c.farmid AND x.sourceid = e.eventid AND NOT x.isdeleted
                                            AND (public.fngenericlandedcost_iscostrow(x.sourcetype) OR x.sourcetype = 'GenericLandedReclass')), '[]'::jsonb))
                    ORDER BY e.eventid) FROM genericinventorycostevents e WHERE e.inventorycostid = c.inventorycostid), '[]'::jsonb),
        'payments', COALESCE((SELECT jsonb_agg(jsonb_build_object('paymentId', sa.paymentid, 'amount', sa.amountapplied, 'status', sa.status,
                                                                  'date', sp.paymentdate, 'method', sp.paymentmethod, 'fromCredit', sa.fromcredit,
                                                                  'reference', sp.referenceno) ORDER BY sa.allocationid)
                              FROM supplierpaymentallocation sa JOIN genericsupplierpayments sp ON sp.genericsupplierpaymentid = sa.paymentid
                              WHERE sa.farmid = c.farmid AND sa.module = 'generic' AND sa.documenttype = 'InventoryCost' AND sa.documentid = c.inventorycostid), '[]'::jsonb),
        'credits', COALESCE((SELECT jsonb_agg(jsonb_build_object('costId', x.inventorycostid, 'number', x.costnumber, 'amount', x.capitalamount,
                                                                 'date', x.costdate, 'status', x.status, 'reason', x.description) ORDER BY x.inventorycostid)
                             FROM genericinventorycosts x WHERE x.parentcostid = c.inventorycostid), '[]'::jsonb),
        'receipts', COALESCE((SELECT jsonb_agg(jsonb_build_object('url', r.receipturl, 'fileName', r.filename) ORDER BY r.sortorder, r.receiptid)
                              FROM genericinventorycostreceipts r WHERE r.inventorycostid = c.inventorycostid), '[]'::jsonb),
        'taxEntries', COALESCE((SELECT jsonb_agg(jsonb_build_object('type', t.entrytype, 'amount', t.debitamount, 'status', t.status))
                                FROM generictaxledger t WHERE t.farmid = c.farmid AND t.sourcetype = 'InventoryCost' AND t.sourceid = c.inventorycostid), '[]'::jsonb))
    FROM genericinventorycosts c
    LEFT JOIN genericinventorycostcategories cat ON cat.categoryid = c.categoryid
    LEFT JOIN genericsuppliers s ON s.genericsupplierid = c.supplierid
    CROSS JOIN LATERAL public.fngenericlandedcost_coststate(c.inventorycostid) st
    WHERE c.inventorycostid = p_costid AND c.farmid = p_farmid;
$f$;

-- the list on Deferred Inventory Costing (Additional costs tab) and anywhere else
CREATE OR REPLACE FUNCTION public.spgenericinventorycost_list(p_farmid text, p_filters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH f AS (
        SELECT NULLIF(p_filters->>'from', '')::date AS dfrom, NULLIF(p_filters->>'to', '')::date AS dto,
               NULLIF(p_filters->>'productId', '')::int AS prod, NULLIF(p_filters->>'supplierId', '')::int AS sup,
               NULLIF(p_filters->>'categoryId', '')::int AS cat, NULLIF(p_filters->>'state', '') AS state,
               NULLIF(p_filters->>'unitId', '')::int AS unit, NULLIF(p_filters->>'batchId', '')::int AS batch,
               NULLIF(p_filters->>'purchaseId', '')::int AS pur, NULLIF(p_filters->>'search', '') AS q,
               NULLIF(p_filters->>'payment', '') AS pay, NULLIF(p_filters->>'projectId', '') AS proj
    ), rows AS (
        SELECT c.*, st.allocated, st.remainingdeferred, st.recognized, st.status AS state, cat.name AS category, s.suppliername,
               (SELECT string_agg(DISTINCT p.productname, ', ') FROM genericinventorycostlines l JOIN genericproducts p ON p.genericproductid = l.genericproductid
                WHERE l.inventorycostid = c.inventorycostid) AS products,
               (SELECT COUNT(*) FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid) AS linecount,
               (SELECT string_agg(DISTINCT l.targetlabel, '; ') FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid) AS targetsummary
        FROM genericinventorycosts c
        LEFT JOIN genericinventorycostcategories cat ON cat.categoryid = c.categoryid
        LEFT JOIN genericsuppliers s ON s.genericsupplierid = c.supplierid
        CROSS JOIN LATERAL public.fngenericlandedcost_coststate(c.inventorycostid) st, f
        WHERE c.farmid = p_farmid
          AND (f.dfrom IS NULL OR c.costdate >= f.dfrom) AND (f.dto IS NULL OR c.costdate <= f.dto)
          AND (f.sup IS NULL OR c.supplierid = f.sup) AND (f.cat IS NULL OR c.categoryid = f.cat)
          AND (f.state IS NULL OR st.status = f.state OR (f.state = 'Open' AND st.status IN ('Deferred', 'PartiallyRecognized', 'Adjusted')))
          AND (f.prod IS NULL OR EXISTS (SELECT 1 FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid AND l.genericproductid = f.prod))
          AND (f.unit IS NULL OR EXISTS (SELECT 1 FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid AND l.genericunitid = f.unit))
          AND (f.batch IS NULL OR EXISTS (SELECT 1 FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid AND l.genericbatchid = f.batch))
          AND (f.pur IS NULL OR EXISTS (SELECT 1 FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid AND l.genericpurchaseid = f.pur))
          AND (f.pay IS NULL OR (f.pay = 'Unpaid' AND c.kind = 'Cost' AND c.sourcekind = 'New' AND c.status = 'Approved' AND c.amountpaid < c.totalamount - 0.004)
                             OR (f.pay = 'Paid' AND NOT (c.kind = 'Cost' AND c.sourcekind = 'New' AND c.status = 'Approved' AND c.amountpaid < c.totalamount - 0.004)))
          AND (f.proj IS NULL OR EXISTS (
                SELECT 1 FROM genericinventorycostpostings x WHERE x.inventorycostid = c.inventorycostid
                  AND ((f.proj = 'general' AND x.scopekind IS DISTINCT FROM 'Project') OR x.genericprojectid::text = f.proj)))
          AND (f.q IS NULL OR c.costnumber ILIKE '%' || f.q || '%' OR c.reference ILIKE '%' || f.q || '%' OR c.description ILIKE '%' || f.q || '%'
               OR s.suppliername ILIKE '%' || f.q || '%'
               OR EXISTS (SELECT 1 FROM genericinventorycostlines l WHERE l.inventorycostid = c.inventorycostid AND l.targetlabel ILIKE '%' || f.q || '%'))
    )
    SELECT jsonb_build_object(
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'costId', r.inventorycostid, 'number', r.costnumber, 'kind', r.kind, 'parentCostId', r.parentcostid,
                    'costDate', r.costdate, 'category', r.category, 'categoryId', r.categoryid, 'supplier', r.suppliername,
                    'reference', r.reference, 'description', r.description, 'products', r.products, 'targets', r.targetsummary,
                    'lineCount', r.linecount, 'capital', CASE WHEN r.kind = 'Credit' THEN -r.capitalamount ELSE r.capitalamount END,
                    'total', r.totalamount, 'tax', r.taxamount, 'recoverable', r.recoverableamount,
                    'amountPaid', r.amountpaid, 'balance', CASE WHEN r.kind = 'Cost' AND r.sourcekind = 'New' AND r.status = 'Approved'
                                                                  THEN GREATEST(r.totalamount - r.amountpaid, 0) ELSE 0 END,
                    'allocated', r.allocated, 'remainingDeferred', r.remainingdeferred, 'recognized', r.recognized,
                    'status', r.status, 'state', r.state, 'sourceKind', r.sourcekind, 'allocationMethod', r.allocationmethod)
                    ORDER BY r.costdate DESC, r.inventorycostid DESC) FROM rows r), '[]'::jsonb),
        'summary', jsonb_build_object(
            'count', (SELECT COUNT(*) FROM rows),
            'allocated', COALESCE((SELECT SUM(allocated) FROM rows WHERE status = 'Approved'), 0),
            'remainingDeferred', COALESCE((SELECT SUM(remainingdeferred) FROM rows WHERE status = 'Approved'), 0),
            'recognized', COALESCE((SELECT SUM(recognized) FROM rows WHERE status = 'Approved'), 0),
            'unpaid', COALESCE((SELECT SUM(GREATEST(totalamount - amountpaid, 0)) FROM rows
                                WHERE status = 'Approved' AND kind = 'Cost' AND sourcekind = 'New'), 0)));
$f$;

CREATE OR REPLACE FUNCTION public.spgenericinventorycost_setreceipts(p_farmid text, p_costid integer, p_receipts jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $f$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM genericinventorycosts WHERE inventorycostid = p_costid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'NotFound: That inventory cost does not belong to this company.' USING ERRCODE = 'P0001';
    END IF;
    -- documents only: nothing is posted again
    DELETE FROM genericinventorycostreceipts WHERE inventorycostid = p_costid;
    INSERT INTO genericinventorycostreceipts (farmid, inventorycostid, receipturl, filename, sortorder, createdby)
    SELECT p_farmid, p_costid, x.value->>'url', x.value->>'fileName', x.ordinality::int, p_by
    FROM jsonb_array_elements(COALESCE(p_receipts, '[]'::jsonb)) WITH ORDINALITY x
    WHERE NULLIF(x.value->>'url', '') IS NOT NULL;
    RETURN COALESCE((SELECT jsonb_agg(jsonb_build_object('url', r.receipturl, 'fileName', r.filename) ORDER BY r.sortorder)
                     FROM genericinventorycostreceipts r WHERE r.inventorycostid = p_costid), '[]'::jsonb);
END $f$;


-- ─── 18. patches to the existing engine (from the live definitions) ──────

-- 717: additional-cost rows are cost rows
CREATE OR REPLACE FUNCTION public.fngenericcost_iscostrow(p_sourcetype text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
AS $function$

    SELECT COALESCE(p_sourcetype, '') IN ('GenericSaleCost', 'GenericDeliveryCost', 'GenericInternalUsageCost',

                                          'GenericStockLossCost', 'GenericStockLossCostReversal', 'GenericStockCost',
                                          -- 717: additional inventory costs reaching the P&L
                                          'GenericLandedCost', 'GenericLandedSaleCost', 'GenericLandedUsageCost', 'GenericLandedLossCost', 'GenericLandedOtherCost');

$function$;

-- 717: additional-cost rows on their P&L lines
CREATE OR REPLACE FUNCTION public.fngenericpnl_lines(p_farmid text, p_start date, p_finish date)
 RETURNS TABLE(section text, line text, day date, ref text, description text, amount numeric, keytype text, keyid integer, productid integer, rowid integer)
 LANGUAGE sql
 STABLE
AS $function$
    WITH cut AS (
        -- 558: the cost-recognition rules apply from the company's cutover
        -- date; earlier days keep the 525 figures exactly.
        SELECT public.fngenericcost_cutover(p_farmid) AS d
    ), sales AS (
        SELECT s.genericsaleid, s.saledate::date AS day, s.genericsubscriptionid,
               coalesce(nullif(s.receiptnumber, ''), 'Sale #' || s.genericsaleid) AS ref,
               coalesce(c.customername, s.notes, 'Walk-in sale') AS description,
               s.totalamount - coalesce(s.taxamount, 0) AS revenue
        FROM genericsales s
        LEFT JOIN genericcustomers c ON c.farmid = s.farmid AND c.genericcustomerid = s.genericcustomerid
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND NOT coalesce(s.isdeleted, false)
          AND s.saledate >= p_start AND s.saledate < p_finish + 1
    ), movement_cost AS (
        SELECT m.referenceid, m.genericproductid, sum(abs(coalesce(m.totalcostvalue, m.unitcost * m.quantity))) AS cost
        FROM genericstockmovements m JOIN sales s ON s.genericsaleid = m.referenceid
        WHERE m.farmid = p_farmid AND m.referencetype = 'Sale' AND m.movementtype = 'SaleOut'
        GROUP BY m.referenceid, m.genericproductid
    ), item_cost AS (
        SELECT i.genericsaleid, i.genericproductid, sum(i.costamount * i.quantity) AS cost
        FROM genericsaleitems i JOIN sales s USING (genericsaleid)
        WHERE i.farmid = p_farmid AND i.itemtype = 'Product'
        GROUP BY i.genericsaleid, i.genericproductid
    ), costs AS (
        SELECT coalesce(m.referenceid, i.genericsaleid) AS id,
               coalesce(m.genericproductid, i.genericproductid) AS productid,
               coalesce(m.cost, i.cost, 0) AS cost
        FROM movement_cost m FULL JOIN item_cost i ON m.referenceid = i.genericsaleid AND m.genericproductid = i.genericproductid
    ), loans AS (
        SELECT * FROM spgenericloan_list(p_farmid) WHERE "Status" NOT IN ('Cancelled', 'Reversed')
    )
    SELECT 'revenue', CASE WHEN genericsubscriptionid IS NULL THEN 'Sales' ELSE 'Subscription income' END,
           day, ref, description, revenue, 'Sale', genericsaleid, NULL::int, NULL::int FROM sales
    UNION ALL
    -- 609: items returned from an approved sale take their revenue back, per line
    SELECT 'revenue', 'Sales returns', r.returndate::date, public.fngenericsalereturn_reference(r.salereturnid),
           'Returned from ' || coalesce(nullif(s.receiptnumber, ''), 'Sale #' || s.genericsaleid), -rl.revenueamount,
           'SaleReturnLine', rl.salereturnlineid, NULL::int, NULL::int
    FROM genericsalereturnlines rl JOIN genericsalereturns r ON r.salereturnid = rl.salereturnid
    JOIN genericsales s ON s.genericsaleid = r.genericsaleid AND s.farmid = r.farmid
    WHERE r.farmid = p_farmid AND s.status = 'Approved' AND NOT coalesce(s.isdeleted, false)
      AND r.returndate >= p_start AND r.returndate < p_finish + 1 AND rl.revenueamount <> 0
    UNION ALL
    -- 525: Cost of Goods Sold is a COUNTED Direct line (owner's choice), summed
    -- into Total Direct Production Costs alongside Inventory purchases.
    SELECT 'direct', 'Cost of goods sold', s.day, s.ref, s.description, c.cost, 'SaleProduct', s.genericsaleid, c.productid, NULL
    FROM costs c JOIN sales s ON s.genericsaleid = c.id
    WHERE s.day < (SELECT d FROM cut)
    UNION ALL
    -- 559: from the cutover, cost of goods sold and every other stock cost are
    -- the automatic NonCash rows on the Expenses page (Poultry 266's model).
    SELECT CASE WHEN e.sourcetype IN ('GenericSaleCost', 'GenericDeliveryCost', 'GenericLandedSaleCost', 'GenericLandedCost') THEN 'direct' ELSE 'operating' END,
           CASE e.sourcetype WHEN 'GenericSaleCost'          THEN 'Cost of goods sold'
                             WHEN 'GenericLandedSaleCost'    THEN 'Cost of goods sold'          -- 717: late additional cost on stock sold
                             WHEN 'GenericLandedCost'        THEN 'Inventory purchases'         -- 717: additional cost on stock expensed when bought
                             WHEN 'GenericLandedUsageCost'   THEN 'Internal use (stock cost)'
                             WHEN 'GenericLandedLossCost'    THEN 'Stock losses & adjustments'
                             WHEN 'GenericDeliveryCost'      THEN 'Cost of goods sold'
                             WHEN 'GenericInternalUsageCost' THEN 'Internal use (stock cost)'
                             WHEN 'GenericStockLossCost'     THEN 'Stock losses & adjustments' WHEN 'GenericStockLossCostReversal' THEN 'Stock losses & adjustments'
                             ELSE 'Stock used (other)' END,
           e.expensedate::date,
           CASE WHEN e.sourcetype = 'GenericSaleCost'
                THEN coalesce(nullif(gs.receiptnumber, ''), 'Sale #' || e.sourceid) ELSE 'Expense #' || e.genericexpenseid END,
           coalesce(e.description, 'Inventory cost recognised'), e.amount,
           CASE WHEN e.sourcetype = 'GenericSaleCost' AND e.costscopekey IS NULL THEN 'Sale' WHEN e.sourcetype = 'GenericDeliveryCost' THEN 'General' ELSE 'Expense' END,   -- 608
           CASE WHEN e.sourcetype = 'GenericSaleCost' AND e.costscopekey IS NULL THEN e.sourceid WHEN e.sourcetype = 'GenericDeliveryCost' THEN NULL::int ELSE e.genericexpenseid END,
           NULL::int, e.genericexpenseid
    FROM genericexpenses e
    LEFT JOIN genericsales gs ON e.sourcetype = 'GenericSaleCost' AND gs.genericsaleid = e.sourceid AND gs.farmid = e.farmid
    WHERE e.farmid = p_farmid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND public.fngenericcost_iscostrow(e.sourcetype)
      AND e.expensedate >= GREATEST(p_start, (SELECT d FROM cut)) AND e.expensedate < p_finish + 1
    UNION ALL
    -- Inventory purchases: the APPROVED purchase joined to its auto-created
    -- expense (same shape as Financial Activity 523).
    -- 559: from the cutover the row itself carries only the part EXPENSED AT
    -- PURCHASE (spgenericcost_syncpurchaseexpense); deferred lines reach the
    -- P&L through the cost rows above when the stock is sold or used.
    SELECT 'direct', 'Inventory purchases', e.expensedate::date,
           'Expense #' || e.genericexpenseid, coalesce(e.description, e.paidto, 'Purchase'),
           e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericpurchases pu
    JOIN genericexpenses e ON e.genericexpenseid = pu.genericexpenseid AND e.farmid = pu.farmid
    WHERE e.amount <> 0 AND pu.farmid = p_farmid AND pu.status = 'Approved' AND NOT coalesce(pu.isdeleted, false)
      AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    -- 565: cost recognition adjustments (and their reversals) net against the
    -- purchase expense they correct, on their own effective date.
    SELECT 'direct', 'Inventory purchases', e.expensedate::date,
           'Expense #' || e.genericexpenseid, coalesce(e.description, 'Cost recognition adjustment'),
           e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericexpenses e
    WHERE e.farmid = p_farmid AND public.fngenericcost_isadjustmentrow(e.sourcetype) AND e.amount <> 0
      AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    -- Operating expenses: every approved expense EXCEPT purchase mirrors (Direct,
    -- above), supplier payments and internal stock usage.
    SELECT CASE WHEN e.sourcetype = 'AssetDepreciation' OR lower(c.name) = 'depreciation' THEN 'other' ELSE 'operating' END,
           CASE WHEN e.sourcetype = 'AssetDepreciation' THEN 'Depreciation' ELSE coalesce(c.name, 'Uncategorised expenses') END,
           e.expensedate::date, 'Expense #' || e.genericexpenseid, coalesce(e.description, e.paidto, 'Expense'), e.amount,
           'Expense', e.genericexpenseid, NULL, e.genericexpenseid
    FROM genericexpenses e LEFT JOIN genericexpensecategories c ON c.farmid = e.farmid AND c.genericexpensecategoryid = e.genericexpensecategoryid
    WHERE e.farmid = p_farmid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false)
      AND NOT public.fngenericpurchase_ismirrorexpense(e.genericexpenseid)
      AND NOT public.fngenericcost_iscostrow(e.sourcetype)   -- 559: their own lines above
      AND NOT public.fngenericcost_isadjustmentrow(e.sourcetype)   -- 565: in Inventory purchases
      AND coalesce(e.sourcetype, '') NOT IN ('GenericSupplierPayment', 'SupplierPayment',
                                             'GenericInternalUsage', 'InternalUsage')
      AND e.expensedate >= p_start AND e.expensedate < p_finish + 1
    UNION ALL
    SELECT 'operating', 'Payroll', coalesce(p.paydate, p.paidat)::date, 'Payroll #' || p.genericpayrollrunid,
           concat('Pay period ', p.periodstart::date, ' to ', p.periodend::date), p.totalgrosspay,
           'PayrollRun', p.genericpayrollrunid, NULL, p.genericpayrollrunid
    FROM genericpayrollruns p
    WHERE p.farmid = p_farmid AND p.status = 'Paid' AND NOT coalesce(p.isdeleted, false)
      AND coalesce(p.paydate, p.paidat) >= p_start AND coalesce(p.paydate, p.paidat) < p_finish + 1
      AND NOT EXISTS (SELECT 1 FROM genericexpenses e WHERE e.farmid = p.farmid AND e.sourcetype = 'GenericPayrollRun'
                      AND e.sourceid = p.genericpayrollrunid AND e.status = 'Approved' AND NOT coalesce(e.isdeleted, false))
    UNION ALL
    SELECT 'owner', CASE WHEN entrytype = 'Contribution' THEN 'Owner contributions' ELSE 'Owner draws' END,
           entrydate::date, coalesce(referenceno, 'Owner entry #' || genericownerentryid), coalesce(ownername, notes, 'Owner'),
           CASE WHEN entrytype = 'Contribution' THEN amount ELSE -amount END,
           'OwnerEntry', genericownerentryid, NULL, genericownerentryid
    FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND status = 'Posted' AND entrydate >= p_start AND entrydate < p_finish + 1
    UNION ALL
    SELECT 'borrowing', 'Loan proceeds', "LoanDate"::date, 'Loan #' || "GenericLoanId", "LenderName", "AmountReceived",
           'Loan', "GenericLoanId", NULL, "GenericLoanId"
    FROM loans WHERE "LoanDate" >= p_start AND "LoanDate" < p_finish + 1
    UNION ALL
    SELECT v.section, v.line, p."PaymentDate"::date, 'Payment #' || p."GenericLoanPaymentId", l."LenderName", v.amount,
           'Loan', l."GenericLoanId", NULL, p."GenericLoanPaymentId"
    FROM loans l CROSS JOIN LATERAL spgenericloan_payments(l."GenericLoanId", p_farmid) p
    CROSS JOIN LATERAL (VALUES ('borrowing', 'Principal repaid', -p."PrincipalAmount"),
                               ('other', 'Loan interest', p."InterestAmount"),
                               ('other', 'Loan fees', p."FeeAmount"),
                               ('other', 'Loan other charges', p."OtherAmount")) v(section, line, amount)
    WHERE NOT p."IsReversed" AND p."PaymentDate" >= p_start AND p."PaymentDate" < p_finish + 1
    UNION ALL
    SELECT 'capital', 'Asset purchases', c.costdate, 'Asset ' || a.assetnumber, a.assetname, c.amount,
           'CapitalAsset', a.genericcapitalassetid, NULL, c.genericcapitalassetcostid
    FROM genericcapitalassetcosts c JOIN genericcapitalassets a ON a.genericcapitalassetid = c.genericcapitalassetid
    WHERE c.farmid = p_farmid AND c.status = 'Posted' AND c.costdate >= p_start AND c.costdate < p_finish + 1;
$function$;

-- 717: additional-cost rows belong to the project whose stock carried them
CREATE OR REPLACE FUNCTION public.fngenericproject_keyshares(p_farmid text)
 RETURNS TABLE(keytype text, keyid integer, productid integer, projectid integer, share numeric, costclass text)
 LANGUAGE sql
 STABLE
AS $function$
    WITH a AS (
        SELECT * FROM genericprojectallocations WHERE farmid = p_farmid AND status = 'Active'
    ), sale_lines AS (
        SELECT i.genericsaleid, i.genericsaleitemid, i.genericproductid, i.linetotal, i.quantity,
               sum(i.linetotal) OVER w AS saletotal, sum(i.quantity) OVER w AS saleqty,
               sum(i.quantity) OVER (PARTITION BY i.genericsaleid, i.genericproductid) AS prodqty
        FROM genericsaleitems i
        WHERE i.farmid = p_farmid AND i.genericsaleid IN (SELECT sourceid FROM a WHERE sourcetype = 'SaleLine')
        WINDOW w AS (PARTITION BY i.genericsaleid)
    ), sale_share AS (
        SELECT l.genericsaleid AS keyid, a.genericprojectid AS projectid,
               sum(a.share * CASE WHEN l.saletotal <> 0 THEN l.linetotal / l.saletotal
                                  WHEN l.saleqty <> 0 THEN l.quantity / l.saleqty ELSE 0 END) AS share
        FROM sale_lines l JOIN a ON a.sourcetype = 'SaleLine' AND a.sourceid = l.genericsaleid
                                AND a.sourcelineid = l.genericsaleitemid
        GROUP BY 1, 2
    ), saleprod_share AS (
        SELECT l.genericsaleid AS keyid, l.genericproductid AS productid, a.genericprojectid AS projectid,
               sum(a.share * CASE WHEN l.prodqty <> 0 THEN l.quantity / l.prodqty ELSE 0 END) AS share
        FROM sale_lines l JOIN a ON a.sourcetype = 'SaleLine' AND a.sourceid = l.genericsaleid
                                AND a.sourcelineid = l.genericsaleitemid
        WHERE l.genericproductid IS NOT NULL
        GROUP BY 1, 2, 3
    ), purchase_share AS (
        SELECT i.genericpurchaseid AS keyid, a.genericprojectid AS projectid,
               sum(a.share * CASE WHEN t.total <> 0 THEN i.linetotal / t.total
                                  WHEN t.qty <> 0 THEN i.quantity / t.qty ELSE 0 END) AS share
        FROM genericpurchaseitems i
        JOIN (SELECT genericpurchaseid, sum(linetotal) AS total, sum(quantity) AS qty
              FROM genericpurchaseitems WHERE farmid = p_farmid GROUP BY 1) t USING (genericpurchaseid)
        JOIN a ON a.sourcetype = 'PurchaseLine' AND a.sourceid = i.genericpurchaseid AND a.sourcelineid = i.genericpurchaseitemid
        GROUP BY 1, 2
    ), adj_share AS (
        -- 565: a cost recognition adjustment follows the projects of the purchase
        -- lines it moved, weighted by each line's amount.
        SELECT al.adjustmentid AS keyid, a.genericprojectid AS projectid,
               sum(a.share * (al.amount / NULLIF(t.tot, 0))
                   * CASE WHEN pt.tot <> 0 THEN i.linetotal / pt.tot ELSE 1.0 / pt.cnt END) AS share
        FROM genericcostrecognitionadjustmentlines al
        JOIN (SELECT adjustmentid, sum(amount) AS tot FROM genericcostrecognitionadjustmentlines
              WHERE farmid = p_farmid GROUP BY 1) t ON t.adjustmentid = al.adjustmentid
        JOIN genericpurchaseitems i ON i.genericpurchaseid = al.purchaseid AND i.genericproductid = al.genericproductid
        JOIN (SELECT genericpurchaseid, genericproductid, sum(linetotal) AS tot, count(*) AS cnt
              FROM genericpurchaseitems WHERE farmid = p_farmid GROUP BY 1, 2) pt
          ON pt.genericpurchaseid = i.genericpurchaseid AND pt.genericproductid = i.genericproductid
        JOIN a ON a.sourcetype = 'PurchaseLine' AND a.sourceid = i.genericpurchaseid AND a.sourcelineid = i.genericpurchaseitemid
        WHERE al.farmid = p_farmid
        GROUP BY 1, 2
    ), direct AS (
        SELECT a.sourcetype AS keytype, a.sourceid AS keyid, a.genericprojectid AS projectid, a.share, a.costclass
        FROM a WHERE a.sourcetype IN ('Expense', 'OwnerEntry', 'Loan', 'PayrollRun', 'CapitalAsset',
                                      'CustomerPayment', 'SupplierPayment',
                                      -- 501: cash only (no P&L line exists for an employee loan).
                                      'EmployeeLoan')
    ), expense_derived AS (
        -- Depreciation follows its asset; a payroll expense follows its run --
        -- unless the expense was given its own split, which wins.
        SELECT 'Expense'::text AS keytype, e.genericexpenseid AS keyid, d.projectid, d.share, d.costclass
        FROM genericexpenses e
        JOIN genericassetdepreciation ad ON ad.farmid = e.farmid AND ad.genericexpenseid = e.genericexpenseid
        JOIN direct d ON d.keytype = 'CapitalAsset' AND d.keyid = ad.genericcapitalassetid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'AssetDepreciation'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        SELECT 'Expense', e.genericexpenseid, d.projectid, d.share, d.costclass
        FROM genericexpenses e
        JOIN direct d ON d.keytype = 'PayrollRun' AND d.keyid = e.sourceid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'GenericPayrollRun'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        -- 501: the non-cash expense an internal use posts follows its usage.
        SELECT 'Expense', e.genericexpenseid, iu.genericprojectid, iu.share, iu.costclass
        FROM genericexpenses e
        JOIN a iu ON iu.sourcetype = 'InternalUsage' AND iu.sourceid = e.sourceid
        WHERE e.farmid = p_farmid AND e.sourcetype IN ('GenericInternalUsage', 'GenericInternalUsageCost')   -- 559
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        -- 533: the Expenses row a recorded purchase makes ("Inventory purchases"
        -- on the P&L) follows the purchase's lines.
        SELECT 'Expense', e.genericexpenseid, ps.projectid, ps.share, 'Direct'
        FROM genericexpenses e
        JOIN purchase_share ps ON ps.keyid = e.sourceid
        WHERE e.farmid = p_farmid AND e.sourcetype = 'Purchase'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        -- 565: an adjustment row (and its reversal) follows its adjusted lines.
        SELECT 'Expense', e.genericexpenseid, s.projectid, s.share, 'Direct'
        FROM genericexpenses e
        JOIN adj_share s ON s.keyid = e.sourceid
        WHERE e.farmid = p_farmid AND public.fngenericcost_isadjustmentrow(e.sourcetype)
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
        UNION ALL
        -- 587: a stock-loss row (and its reversal offset) belongs to the
        -- project whose stock was lost, one row per project.
        SELECT 'Expense', e.genericexpenseid, substr(e.costscopekey, 3)::integer, 1.0::numeric, 'Direct'
        FROM genericexpenses e
        WHERE e.farmid = p_farmid AND e.sourcetype IN ('GenericStockLossCost', 'GenericStockLossCostReversal', 'GenericStockTransferCost', 'GenericStockTransferCostReversal', 'GenericSaleCost',
                                                     'GenericLandedCost', 'GenericLandedSaleCost', 'GenericLandedUsageCost', 'GenericLandedLossCost', 'GenericLandedOtherCost')
          AND e.costscopekey LIKE 'P:%'
          AND NOT EXISTS (SELECT 1 FROM a WHERE a.sourcetype = 'Expense' AND a.sourceid = e.genericexpenseid)
    ), linked_pay AS (
        -- 531: payments made on approval: linked to their sale, never allocated.
        SELECT p.genericcustomerpaymentid AS paymentid, p.linkedsaleid AS saleid,
               least(p.amount, greatest(s.totalamount, 0)) AS applied
        FROM genericcustomerpayments p
        JOIN genericsales s ON s.genericsaleid = p.linkedsaleid AND s.farmid = p.farmid
        WHERE p.farmid = p_farmid AND p.linkedsaleid IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM customerpaymentallocation ca
                          WHERE ca.module = 'generic' AND ca.farmid = p_farmid
                            AND ca.paymentid = p.genericcustomerpaymentid)
    ), customer_payment AS (
        -- What a payment paid follows the sales it paid; the rest follows its
        -- designated advance split (if any).
        SELECT p.genericcustomerpaymentid AS keyid, x.projectid,
               sum(x.amount) / greatest(p.amount, sum(sum(x.amount)) OVER (PARTITION BY p.genericcustomerpaymentid), 0.01) AS share
        FROM genericcustomerpayments p
        JOIN LATERAL (
            SELECT ss.projectid, ca.amountapplied * ss.share AS amount
            FROM customerpaymentallocation ca JOIN sale_share ss ON ss.keyid = ca.saleid
            WHERE ca.module = 'generic' AND ca.farmid = p_farmid AND ca.paymentid = p.genericcustomerpaymentid
              AND ca.status IN ('Posted', 'Reversed')
              AND NOT EXISTS (SELECT 1 FROM genericpaymentprojectsplits sp WHERE sp.farmid = p_farmid AND sp.side = 'Customer'
                              AND sp.paymentid = ca.paymentid AND sp.documenttype = 'Sale' AND sp.documentid = ca.saleid)   -- 610
            UNION ALL
            -- 610: the payment paid named projects of this sale
            SELECT sp.genericprojectid, sp.amount
            FROM genericpaymentprojectsplits sp
            WHERE sp.farmid = p_farmid AND sp.side = 'Customer' AND sp.paymentid = p.genericcustomerpaymentid
              AND sp.genericprojectid IS NOT NULL
              AND EXISTS (SELECT 1 FROM customerpaymentallocation ca WHERE ca.module = 'generic' AND ca.farmid = p_farmid
                          AND ca.paymentid = sp.paymentid AND ca.saleid = sp.documentid AND ca.status IN ('Posted', 'Reversed'))
            UNION ALL
            -- 531: money paid when the sale was approved ("Payment on sale ...") is
            -- linked by linkedsaleid and has no allocation rows; it follows that
            -- sale, up to the sale total (an overpayment is customer credit).
            SELECT ss.projectid, lp.applied * ss.share
            FROM linked_pay lp JOIN sale_share ss ON ss.keyid = lp.saleid
            WHERE lp.paymentid = p.genericcustomerpaymentid
            UNION ALL
            SELECT d.projectid, d.share * greatest(p.amount - COALESCE((
                       SELECT sum(ca2.amountapplied) FROM customerpaymentallocation ca2
                       WHERE ca2.module = 'generic' AND ca2.farmid = p_farmid
                         AND ca2.paymentid = p.genericcustomerpaymentid AND ca2.status IN ('Posted', 'Reversed')), 0)
                     - COALESCE((SELECT lp2.applied FROM linked_pay lp2 WHERE lp2.paymentid = p.genericcustomerpaymentid), 0), 0)
            FROM direct d WHERE d.keytype = 'CustomerPayment' AND d.keyid = p.genericcustomerpaymentid
        ) x ON TRUE
        WHERE p.farmid = p_farmid AND p.amount <> 0
        GROUP BY p.genericcustomerpaymentid, p.amount, x.projectid
    ), linked_supplier_pay AS (
        -- 532: payments made when a purchase was recorded: linked to it, never allocated.
        SELECT p.genericsupplierpaymentid AS paymentid, p.linkedpurchaseid AS purchaseid,
               least(p.amount, greatest(pu.totalamount, 0)) AS applied
        FROM genericsupplierpayments p
        JOIN genericpurchases pu ON pu.genericpurchaseid = p.linkedpurchaseid AND pu.farmid = p.farmid
        WHERE p.farmid = p_farmid AND p.linkedpurchaseid IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM supplierpaymentallocation sa
                          WHERE sa.module = 'generic' AND sa.farmid = p_farmid
                            AND sa.paymentid = p.genericsupplierpaymentid)
    ), supplier_payment AS (
        SELECT p.genericsupplierpaymentid AS keyid, x.projectid,
               sum(x.amount) / greatest(p.amount, sum(sum(x.amount)) OVER (PARTITION BY p.genericsupplierpaymentid), 0.01) AS share
        FROM genericsupplierpayments p
        JOIN LATERAL (
            SELECT ps.projectid, sa.amountapplied * ps.share AS amount
            FROM supplierpaymentallocation sa JOIN purchase_share ps ON ps.keyid = sa.documentid
            WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid
              AND sa.documenttype = 'Purchase' AND sa.status IN ('Posted', 'Reversed')
              AND NOT EXISTS (SELECT 1 FROM genericpaymentprojectsplits sp WHERE sp.farmid = p_farmid AND sp.side = 'Supplier'
                              AND sp.paymentid = sa.paymentid AND sp.documenttype = 'Purchase' AND sp.documentid = sa.documentid)   -- 610
            UNION ALL
            SELECT sp.genericprojectid, sp.amount
            FROM genericpaymentprojectsplits sp
            WHERE sp.farmid = p_farmid AND sp.side = 'Supplier' AND sp.paymentid = p.genericsupplierpaymentid
              AND sp.genericprojectid IS NOT NULL
              AND EXISTS (SELECT 1 FROM supplierpaymentallocation sa WHERE sa.module = 'generic' AND sa.farmid = p_farmid
                          AND sa.paymentid = sp.paymentid AND sa.documenttype = 'Purchase' AND sa.documentid = sp.documentid
                          AND sa.status IN ('Posted', 'Reversed'))
            UNION ALL
            SELECT es.projectid, sa.amountapplied * es.share
            FROM supplierpaymentallocation sa
            JOIN (SELECT keyid, projectid, share FROM direct WHERE keytype = 'Expense'
                  UNION ALL SELECT keyid, projectid, share FROM expense_derived) es ON es.keyid = sa.documentid
            WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid
              AND sa.documenttype = 'Expense' AND sa.status IN ('Posted', 'Reversed')
            UNION ALL
            SELECT d.projectid, sa.amountapplied * d.share
            FROM supplierpaymentallocation sa
            JOIN genericcapitalassetcosts cc ON cc.genericcapitalassetcostid = sa.documentid
            JOIN direct d ON d.keytype = 'CapitalAsset' AND d.keyid = cc.genericcapitalassetid
            WHERE sa.module = 'generic' AND sa.farmid = p_farmid AND sa.paymentid = p.genericsupplierpaymentid
              AND sa.documenttype = 'CapitalAsset' AND sa.status IN ('Posted', 'Reversed')
            UNION ALL
            -- 532: money paid when a purchase was recorded ("From recorded purchase
            -- ...") is linked by linkedpurchaseid and has no allocation rows; it
            -- follows that purchase's lines, up to the purchase total.
            SELECT ps.projectid, ls.applied * ps.share
            FROM linked_supplier_pay ls JOIN purchase_share ps ON ps.keyid = ls.purchaseid
            WHERE ls.paymentid = p.genericsupplierpaymentid
            UNION ALL
            SELECT d.projectid, d.share * greatest(p.amount - COALESCE((
                       SELECT sum(sa2.amountapplied) FROM supplierpaymentallocation sa2
                       WHERE sa2.module = 'generic' AND sa2.farmid = p_farmid
                         AND sa2.paymentid = p.genericsupplierpaymentid AND sa2.status IN ('Posted', 'Reversed')), 0)
                     - COALESCE((SELECT ls2.applied FROM linked_supplier_pay ls2 WHERE ls2.paymentid = p.genericsupplierpaymentid), 0), 0)
            FROM direct d WHERE d.keytype = 'SupplierPayment' AND d.keyid = p.genericsupplierpaymentid
        ) x ON TRUE
        WHERE p.farmid = p_farmid AND p.amount <> 0
        GROUP BY p.genericsupplierpaymentid, p.amount, x.projectid
    )
    SELECT 'Sale', keyid, NULL::int, projectid, share, 'Direct' FROM sale_share
    -- 609: a returned line follows that line's own project split
    UNION ALL SELECT 'SaleReturnLine', rl.salereturnlineid, NULL::int, a.genericprojectid, a.share, 'Direct'
              FROM genericsalereturnlines rl JOIN a ON a.sourcetype = 'SaleLine' AND a.sourceid = rl.genericsaleid
                                                  AND a.sourcelineid = rl.genericsaleitemid
              WHERE rl.farmid = p_farmid
    UNION ALL SELECT 'SaleProduct', keyid, productid, projectid, share, 'Direct' FROM saleprod_share
    UNION ALL SELECT 'Purchase', keyid, NULL, projectid, share, 'Direct' FROM purchase_share
    UNION ALL SELECT keytype, keyid, NULL, projectid, share, costclass FROM direct
              WHERE keytype NOT IN ('CustomerPayment', 'SupplierPayment')
    UNION ALL SELECT keytype, keyid, NULL, projectid, share, costclass FROM expense_derived
    UNION ALL SELECT 'CustomerPaymentCash', keyid, NULL, projectid, share, 'Direct' FROM customer_payment
    UNION ALL SELECT 'SupplierPaymentCash', keyid, NULL, projectid, share, 'Direct' FROM supplier_payment
    -- 501: a refund of supplier credit returns unapplied money, so it follows the
    -- payment's designated advance split. Its own keytype name: the balances
    -- function reads 'SupplierPaymentAdvance' from the allocations directly.
    UNION ALL SELECT 'SupplierCreditRefund', keyid, NULL, projectid, share, costclass FROM direct
              WHERE keytype = 'SupplierPayment';
$function$;

-- 717: the purchase expense ignores additional costs added to its layers
CREATE OR REPLACE FUNCTION public.spgenericcost_syncpurchaseexpense(p_purchaseid integer)
 RETURNS numeric
 LANGUAGE plpgsql
AS $function$

DECLARE

    pu       genericpurchases%ROWTYPE;

    v_e      genericexpenses%ROWTYPE;

    v_full   numeric;

    v_def    numeric;

    v_lines  numeric;

    v_amount numeric;

    v_paid   numeric;

    v_prev   text;

    v_ret    numeric;

    v_retdef numeric;

BEGIN

    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = p_purchaseid;

    IF NOT FOUND OR pu.genericexpenseid IS NULL OR pu.status <> 'Approved' THEN RETURN NULL; END IF;

    SELECT * INTO v_e FROM genericexpenses WHERE genericexpenseid = pu.genericexpenseid;

    IF NOT FOUND OR v_e.isdeleted OR v_e.status <> 'Approved' OR v_e.expensereversalid IS NOT NULL

       OR v_e.expensedate::date < public.fngenericcost_cutover(pu.farmid) THEN

        RETURN NULL;   -- before the cutover the purchase stays expensed in full

    END IF;



    v_full := COALESCE(pu.totalamount, COALESCE(pu.amountpaid, 0) + COALESCE(pu.balance, 0));

    SELECT COALESCE(SUM(COALESCE(l.originaldeferredtotalcost, l.deferredtotalcost)) /* 565: as acquired */, 0) INTO v_def FROM genericcostlayers l

    WHERE  l.farmid = pu.farmid AND l.purchaseid = pu.genericpurchaseid AND l.sourcetype = 'PurchaseIn';
    -- 717: additional costs deferred on these layers are not part of the purchase
    v_def := v_def - COALESCE((SELECT SUM(x.deferredadded) FROM genericinventorycostpostings x
                               WHERE x.purchaseid = pu.genericpurchaseid AND x.countsinmirror), 0);

    SELECT SUM(i.unitcost * i.quantity) INTO v_lines FROM genericpurchaseitems i WHERE i.genericpurchaseid = pu.genericpurchaseid;

    v_amount := GREATEST(v_full - COALESCE(ROUND(v_full * v_def / NULLIF(v_lines, 0), 2), 0), 0);

    -- 714: goods returned to the supplier are no longer an expense (their deferred part never was)

    SELECT COALESCE(SUM(r.returnamount), 0) INTO v_ret FROM genericsupplierreturns r

    WHERE  r.farmid = pu.farmid AND r.genericpurchaseid = pu.genericpurchaseid AND r.status = 'Posted';

    IF v_ret > 0 THEN

        SELECT COALESCE(SUM(a.deferredcost), 0) INTO v_retdef

        FROM   genericsupplierreturns r

        JOIN   genericsupplierreturnlines rl ON rl.supplierreturnid = r.supplierreturnid

        JOIN   genericcostallocations a ON a.consumermovementid = rl.movementid AND a.kind = 'Retire'

        WHERE  r.farmid = pu.farmid AND r.genericpurchaseid = pu.genericpurchaseid AND r.status = 'Posted';

        v_amount := GREATEST(v_amount - (v_ret - COALESCE(ROUND(v_full * v_retdef / NULLIF(v_lines, 0), 2), 0)), 0);

    END IF;

    v_paid   := CASE WHEN COALESCE(pu.amountpaid, 0) > 0 AND v_full <> 0

                     THEN LEAST(ROUND(pu.amountpaid * v_amount / v_full, 2), v_amount)

                     ELSE v_e.amountpaid END;



    IF v_e.amount IS DISTINCT FROM v_amount OR v_e.amountpaid IS DISTINCT FROM v_paid THEN

        -- the copy row is locked against hand edits (521); this is the system

        v_prev := current_setting('generic.purchase_system', true);

        PERFORM set_config('generic.purchase_system', 'on', true);

        UPDATE genericexpenses

        SET    amount = v_amount, amountpaid = v_paid, updatedat = (now() at time zone 'utc'),

               notes = CASE WHEN v_amount < v_full AND COALESCE(notes, '') NOT LIKE '%[deferred:%'

                            THEN COALESCE(notes || ' ', '') || '[deferred: ' || to_char(v_full - v_amount, 'FM999,999,999,990.00')

                                 || ' reaches the P&L when the stock is sold or used]'

                            ELSE notes END

        WHERE  genericexpenseid = v_e.genericexpenseid;

        PERFORM set_config('generic.purchase_system', COALESCE(v_prev, ''), true);

    END IF;

    RETURN v_amount;

END $function$;

-- 717: inventory costs are bills you can pay
CREATE OR REPLACE FUNCTION public.fngenericpayables(p_farmid text)
 RETURNS TABLE(documenttype text, documentid integer, supplierid integer, docdate date, label text, reference text, totalcost numeric, amountpaid numeric, balance numeric, cashaccountid integer, duedate date)
 LANGUAGE sql
 STABLE
AS $function$
    SELECT 'Purchase'::text, p.genericpurchaseid, p.genericsupplierid,
           p.purchasedate::date,
           COALESCE(NULLIF(btrim(p.notes), ''), 'Purchase')::text,
           ('P' || p.genericpurchaseid::text)::text,
           COALESCE(p.totalamount, 0)::numeric(14,2),
           COALESCE(p.amountpaid, 0)::numeric(14,2),
           GREATEST(COALESCE(p.totalamount, 0) - COALESCE(p.amountpaid, 0), 0)::numeric(14,2),
           p.genericcashaccountid,
           NULL::date
    FROM   genericpurchases p
    WHERE  p.farmid = p_farmid
      AND  COALESCE(p.isdeleted, FALSE) = FALSE
      AND  p.genericsupplierid IS NOT NULL
      AND  COALESCE(p.status, '') <> 'Cancelled'

    UNION ALL

    SELECT 'Expense'::text, e.genericexpenseid, e.genericsupplierid,
           e.expensedate::date,
           COALESCE(NULLIF(btrim(e.description), ''), 'Expense')::text,
           ('E' || e.genericexpenseid::text)::text,
           COALESCE(e.amount, 0)::numeric(14,2),
           COALESCE(e.amountpaid, e.amount)::numeric(14,2),
           GREATEST(COALESCE(e.amount, 0) - COALESCE(e.amountpaid, e.amount), 0)::numeric(14,2),
           e.genericcashaccountid,
           e.duedate
    FROM   genericexpenses e
    WHERE  e.farmid = p_farmid
      AND  COALESCE(e.isdeleted, FALSE) = FALSE
      AND  e.genericsupplierid IS NOT NULL
      AND  e.sourcetype IS NULL
      AND  COALESCE(e.paymentmethod, '') <> 'NonCash'
      AND  e.status = 'Approved'

    UNION ALL

    -- 449: debts recorded by hand (owed without a purchase here).
    SELECT 'SupplierDebt'::text, d.debtid, d.supplierid, d.debtdate,
           d.description::text, d.debtnumber::text,
           d.amount, d.amountpaid, GREATEST(d.amount - d.amountpaid, 0)::numeric(14,2),
           NULL::integer, NULL::date
    FROM   genericsupplierdebts d
    WHERE  d.farmid = p_farmid AND d.status = 'Posted'

    UNION ALL

    -- 453: a capital asset bought (partly) on credit. The cost line is the bill;
    -- what is owed is its amount plus its corrections, less what was paid.
    SELECT 'CapitalAsset'::text, c.genericcapitalassetcostid, c.supplierid, c.costdate,
           (a.assetname || CASE WHEN c.sourcetype = 'AdditionalCost'
                                THEN ' - ' || COALESCE(NULLIF(btrim(c.description), ''), 'added cost')
                                ELSE '' END)::text,
           a.assetnumber::text,
           b.total, c.amountpaid, GREATEST(b.total - c.amountpaid, 0)::numeric(14,2),
           c.genericcashaccountid, c.duedate
    FROM   genericcapitalassetcosts c
    JOIN   genericcapitalassets a ON a.genericcapitalassetid = c.genericcapitalassetid
    CROSS  JOIN LATERAL (SELECT fngenericcapitalassetcost_billtotal(c.genericcapitalassetcostid) AS total) b
    WHERE  c.farmid = p_farmid AND c.status = 'Posted' AND c.supplierid IS NOT NULL
      AND  c.sourcetype IN ('Acquisition', 'AdditionalCost')
      AND  COALESCE(c.paymentmethod, '') <> 'Migrated'

    UNION ALL

    -- 717: an additional inventory cost (shipping, duty, clearing) owed to its supplier
    SELECT 'InventoryCost'::text, ic.inventorycostid, ic.supplierid, ic.costdate,
           (COALESCE(cat.name, 'Inventory cost') || COALESCE(' - ' || NULLIF(btrim(ic.description), ''), ''))::text,
           ic.costnumber::text,
           ic.totalamount, ic.amountpaid, GREATEST(ic.totalamount - ic.amountpaid, 0)::numeric(14,2),
           ic.cashaccountid, ic.duedate
    FROM   genericinventorycosts ic
    LEFT   JOIN genericinventorycostcategories cat ON cat.categoryid = ic.categoryid
    WHERE  ic.farmid = p_farmid AND ic.status = 'Approved' AND ic.kind = 'Cost' AND ic.sourcekind = 'New'
      AND  ic.supplierid IS NOT NULL;
$function$;

-- 717: paying an inventory cost bill
CREATE OR REPLACE FUNCTION public.fngenericpayable_addpaid(p_farmid text, p_documenttype text, p_documentid integer, p_delta numeric)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    IF p_documenttype = 'Expense' THEN
        UPDATE genericexpenses
        SET    amountpaid = LEAST(GREATEST(COALESCE(amountpaid, amount) + p_delta, 0), amount),
               updatedat  = (now() AT TIME ZONE 'utc')
        WHERE  genericexpenseid = p_documentid AND farmid = p_farmid;
    ELSIF p_documenttype = 'SupplierDebt' THEN
        UPDATE genericsupplierdebts SET amountpaid = LEAST(GREATEST(amountpaid + p_delta, 0), amount)
        WHERE  debtid = p_documentid AND farmid = p_farmid;
    ELSIF p_documenttype = 'Purchase' THEN
        UPDATE genericpurchases
        SET    amountpaid    = LEAST(GREATEST(COALESCE(amountpaid, 0) + p_delta, 0), totalamount),
               balance       = GREATEST(totalamount - LEAST(GREATEST(COALESCE(amountpaid, 0) + p_delta, 0), totalamount), 0),
               paymentstatus = CASE WHEN COALESCE(amountpaid, 0) + p_delta >= totalamount THEN 'Paid'
                                    WHEN COALESCE(amountpaid, 0) + p_delta <= 0 THEN 'Unpaid'
                                    ELSE 'PartiallyPaid' END,
               updatedat     = (now() AT TIME ZONE 'utc')
        WHERE  genericpurchaseid = p_documentid AND farmid = p_farmid;
    ELSIF p_documenttype = 'CapitalAsset' THEN
        -- 453: a capital asset bill (the cost line).
        UPDATE genericcapitalassetcosts c
        SET    amountpaid = LEAST(GREATEST(c.amountpaid + p_delta, 0),
                                  fngenericcapitalassetcost_billtotal(c.genericcapitalassetcostid))
        WHERE  c.genericcapitalassetcostid = p_documentid AND c.farmid = p_farmid;
    ELSIF p_documenttype = 'InventoryCost' THEN
        -- 717: an additional inventory cost bill
        UPDATE genericinventorycosts
        SET    amountpaid = LEAST(GREATEST(amountpaid + p_delta, 0), totalamount), updatedat = (now() AT TIME ZONE 'utc')
        WHERE  inventorycostid = p_documentid AND farmid = p_farmid;
    ELSE
        RAISE EXCEPTION 'Unknown payable type "%".', p_documenttype USING ERRCODE = 'P0001';
    END IF;
END
$function$;

-- 717: no recognition conversion on a purchase carrying additional costs
CREATE OR REPLACE FUNCTION public.spgenericcost_recognitionadjust(p_farmid text, p_purchaseid integer, p_layerids integer[], p_topolicy text, p_approach text, p_effectivedate date, p_reason text, p_requestkey text, p_expectedamount numeric, p_updateproductdefault boolean, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
DECLARE
    pu        genericpurchases%ROWTYPE;
    v_exp     genericexpenses%ROWTYPE;
    v_id      integer;
    v_ref     text;
    v_today   date := public.fncompany_businessdate(p_farmid);
    v_earliest date;
    v_total   numeric := 0;
    v_from    text;
    v_cat     integer;
    v_eid     integer;
    v_pv      record;
    v_l       genericcostlayers%ROWTYPE;
    v_after   numeric;
    v_amt     numeric;
    v_n       integer := 0;
    v_prev    text;
    v_prod    record;
BEGIN
    -- 717: the purchase-expense arithmetic cannot tell a converted layer's own cost
    -- from an additional cost added to it, so the two are not mixed
    IF EXISTS (SELECT 1 FROM genericinventorycostpostings x WHERE x.purchaseid = p_purchaseid
               GROUP BY x.purchaseid HAVING SUM(x.amount) <> 0) THEN
        RAISE EXCEPTION 'HasAdditionalCosts: This purchase carries additional inventory costs. Reverse them before changing how the purchase is expensed.'
            USING ERRCODE = 'P0001';
    END IF;
    IF p_topolicy NOT IN ('EXPENSE_AT_PURCHASE', 'DEFERRED') THEN
        RAISE EXCEPTION 'Choose Expense at purchase or Deferred.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_approach, 'REMAINING') <> 'REMAINING' THEN
        RAISE EXCEPTION 'Recalculate historical recognition is not available yet. Use "Adjust remaining inventory only".' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(COALESCE(p_reason, '')), '') IS NULL THEN
        RAISE EXCEPTION 'A reason is required for a cost recognition adjustment.' USING ERRCODE = 'P0001';
    END IF;
    IF p_effectivedate IS NULL THEN
        RAISE EXCEPTION 'Choose the date the adjustment takes effect.' USING ERRCODE = 'P0001';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtext('genericcostrecadj:' || p_farmid));

    -- the same request twice (double click, retry): the first result, nothing new
    IF NULLIF(btrim(COALESCE(p_requestkey, '')), '') IS NOT NULL THEN
        SELECT genericcostrecognitionadjustmentid INTO v_id FROM genericcostrecognitionadjustments
        WHERE farmid = p_farmid AND requestkey = p_requestkey;
        IF v_id IS NOT NULL THEN
            RETURN public.spgenericcost_recognitionadjustment_get(p_farmid, v_id) || jsonb_build_object('duplicate', true);
        END IF;
    END IF;

    SELECT * INTO pu FROM genericpurchases WHERE genericpurchaseid = p_purchaseid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Purchase not found for this company.' USING ERRCODE = 'P0001'; END IF;

    -- lock every layer of the purchase (same order as a draw) so no sale can
    -- take stock at the old treatment while this runs
    PERFORM 1 FROM genericcostlayers l WHERE l.farmid = p_farmid AND l.purchaseid = p_purchaseid
    ORDER BY l.genericcostlayerid FOR UPDATE;

    IF to_regclass('pg_temp._cra_pv') IS NULL THEN
        CREATE TEMP TABLE _cra_pv ON COMMIT DROP AS
            SELECT * FROM public.fngenericcost_recognitionpreview(p_farmid, p_purchaseid, p_topolicy) LIMIT 0;
    ELSE
        TRUNCATE _cra_pv;
    END IF;
    INSERT INTO _cra_pv SELECT * FROM public.fngenericcost_recognitionpreview(p_farmid, p_purchaseid, p_topolicy);
    DELETE FROM _cra_pv WHERE p_layerids IS NOT NULL AND NOT (genericcostlayerid = ANY (p_layerids));

    IF p_layerids IS NOT NULL AND (SELECT COUNT(*) FROM _cra_pv) < cardinality(p_layerids) THEN
        RAISE EXCEPTION 'Some selected lines do not belong to this purchase.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0) THEN
        RAISE EXCEPTION '%', COALESCE((SELECT string_agg(DISTINCT message, ' ') FROM _cra_pv WHERE message IS NOT NULL),
                                      'Nothing on this purchase can be adjusted.') USING ERRCODE = 'P0001';
    END IF;

    SELECT MAX(earliestdate) INTO v_earliest FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0;
    IF p_effectivedate > v_today THEN
        RAISE EXCEPTION 'The adjustment cannot be dated in the future (today is %).', v_today USING ERRCODE = 'P0001';
    END IF;
    IF p_effectivedate < v_earliest THEN
        RAISE EXCEPTION 'The adjustment cannot be dated before % -- the last time this stock moved (or the purchase / recognition start date).', v_earliest
            USING ERRCODE = 'P0001';
    END IF;

    SELECT ROUND(SUM(eligibleamount), 2) INTO v_total FROM _cra_pv WHERE status = 'Eligible';
    IF p_expectedamount IS NOT NULL AND ABS(v_total - p_expectedamount) > 0.004 THEN
        RAISE EXCEPTION 'The figures changed since the preview (now %, preview %): stock was sold or used meanwhile. Refresh the preview and try again.',
            v_total, p_expectedamount USING ERRCODE = 'P0001';
    END IF;

    SELECT CASE WHEN COUNT(DISTINCT currentpolicy) = 1 THEN MIN(currentpolicy) ELSE 'MIXED' END INTO v_from
    FROM _cra_pv WHERE status = 'Eligible';

    IF pu.genericexpenseid IS NOT NULL THEN
        SELECT * INTO v_exp FROM genericexpenses WHERE genericexpenseid = pu.genericexpenseid;
    END IF;
    v_cat := COALESCE(v_exp.genericexpensecategoryid,
                      public.spgenericexpensecategory_ensurenamed(p_farmid, 'Inventory Purchases',
                          'Stock bought for resale or use (expensed at purchase).'));

    SELECT 'CRA-' || lpad((COUNT(*) + 1)::text, 6, '0') INTO v_ref
    FROM genericcostrecognitionadjustments WHERE farmid = p_farmid;

    INSERT INTO genericcostrecognitionadjustments (farmid, reference, purchaseid, approach, frompolicy, topolicy, effectivedate,
                                                   reason, amount, deferredchange, originalexpenseid, status, requestkey,
                                                   productdefaultsupdated, createdby)
    VALUES (p_farmid, v_ref, p_purchaseid, 'REMAINING', v_from, p_topolicy, p_effectivedate, btrim(p_reason),
            CASE WHEN p_topolicy = 'DEFERRED' THEN -v_total ELSE v_total END,
            CASE WHEN p_topolicy = 'DEFERRED' THEN v_total ELSE -v_total END,
            pu.genericexpenseid, 'Posted', NULLIF(btrim(COALESCE(p_requestkey, '')), ''),
            COALESCE(p_updateproductdefault, false), p_by)
    RETURNING genericcostrecognitionadjustmentid INTO v_id;

    FOR v_pv IN SELECT * FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0 ORDER BY genericcostlayerid LOOP
        SELECT * INTO v_l FROM genericcostlayers WHERE genericcostlayerid = v_pv.genericcostlayerid;
        v_amt := v_pv.eligibleamount;
        IF p_topolicy = 'DEFERRED' THEN
            v_after := v_l.deferredremainingcost + v_amt;
            UPDATE genericcostlayers
            SET    originaldeferredtotalcost = COALESCE(originaldeferredtotalcost, deferredtotalcost),
                   deferredtotalcost         = deferredtotalcost + v_amt,
                   deferredremainingcost     = v_after,
                   currentrecognitionpolicy  = 'DEFERRED',
                   lastrecognitionadjustmentid = v_id
            WHERE  genericcostlayerid = v_l.genericcostlayerid;
        ELSE
            v_after := 0;
            UPDATE genericcostlayers
            SET    originaldeferredtotalcost = COALESCE(originaldeferredtotalcost, deferredtotalcost),
                   deferredtotalcost         = GREATEST(deferredtotalcost - v_amt, 0),
                   deferredremainingcost     = 0,
                   currentrecognitionpolicy  = 'EXPENSE_AT_PURCHASE',
                   lastrecognitionadjustmentid = v_id
            WHERE  genericcostlayerid = v_l.genericcostlayerid;
        END IF;
        INSERT INTO genericcostrecognitionadjustmentlines (adjustmentid, farmid, purchaseid, genericcostlayerid, genericproductid,
                                                           frompolicy, topolicy, originalquantity, remainingquantity, totalcost,
                                                           remainingcost, deferredbefore, deferredafter, amount)
        VALUES (v_id, p_farmid, p_purchaseid, v_l.genericcostlayerid, v_l.genericproductid, v_pv.currentpolicy, p_topolicy,
                v_l.originalquantity, v_l.remainingquantity, v_l.totalcost, v_l.remainingcost,
                v_l.deferredremainingcost, v_after, CASE WHEN p_topolicy = 'DEFERRED' THEN -v_amt ELSE v_amt END);
        v_n := v_n + 1;
    END LOOP;

    -- the linked non-cash expense row (never cash: NonCash, no cash account)
    INSERT INTO genericexpenses (farmid, expensedate, genericexpensecategoryid, description, amount, paymentmethod,
                                 genericcashaccountid, status, notes, createdby, approvedby, approvedat,
                                 sourcetype, sourceid, amountpaid, genericsupplierid, branchid)
    VALUES (p_farmid, p_effectivedate::timestamp, v_cat,
            left(format('Cost recognition adjustment %s: %s %s', v_ref,
                        COALESCE(NULLIF(btrim(pu.invoicenumber), ''), 'Purchase #' || pu.genericpurchaseid),
                        CASE WHEN p_topolicy = 'DEFERRED' THEN '-> deferred until sold or used' ELSE '-> expensed now' END), 500),
            CASE WHEN p_topolicy = 'DEFERRED' THEN -v_total ELSE v_total END,
            'NonCash', NULL, 'Approved',
            'Non-cash cost recognition adjustment. No cash, supplier or stock change. Reason: ' || btrim(p_reason),
            COALESCE(p_by, 'system'), COALESCE(p_by, 'system'), (now() AT TIME ZONE 'utc'),
            'GenericCostRecognitionAdjustment', v_id, CASE WHEN p_topolicy = 'DEFERRED' THEN -v_total ELSE v_total END,
            pu.genericsupplierid, v_exp.branchid)
    RETURNING genericexpenseid INTO v_eid;
    UPDATE genericcostrecognitionadjustments SET genericexpenseid = v_eid WHERE genericcostrecognitionadjustmentid = v_id;

    -- optional: the products' default for FUTURE purchases (history untouched)
    IF COALESCE(p_updateproductdefault, false) THEN
        FOR v_prod IN SELECT DISTINCT genericproductid FROM _cra_pv WHERE status = 'Eligible' AND eligibleamount > 0 LOOP
            SELECT recognitionpolicy INTO v_prev FROM genericproducts WHERE genericproductid = v_prod.genericproductid AND farmid = p_farmid;
            IF v_prev IS DISTINCT FROM p_topolicy THEN
                UPDATE genericproducts SET recognitionpolicy = p_topolicy
                WHERE genericproductid = v_prod.genericproductid AND farmid = p_farmid;
                INSERT INTO genericcostingpolicylog (farmid, scope, genericproductid, oldmethod, newmethod, changedby, reason, field)
                VALUES (p_farmid, 'Product', v_prod.genericproductid, v_prev, p_topolicy, p_by,
                        'With cost recognition adjustment ' || v_ref || ': ' || btrim(p_reason), 'Recognition');
            END IF;
        END LOOP;
    END IF;

    PERFORM public.fngenericcost_assertlayers(p_farmid, p_purchaseid);
    RETURN public.spgenericcost_recognitionadjustment_get(p_farmid, v_id);
END $function$;
