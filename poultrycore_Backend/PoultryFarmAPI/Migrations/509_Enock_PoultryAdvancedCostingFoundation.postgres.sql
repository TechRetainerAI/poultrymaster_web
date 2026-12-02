-- =============================================================================
-- 509_Enock_PoultryAdvancedCostingFoundation
-- Advanced Flock Costing & Profitability -- Phase 1 (foundation).
--
-- An OPTIONAL, ANALYTICAL layer. It is OFF for every company until an owner /
-- admin turns it on, and even when on it never writes to expense, sale,
-- saleline, stock, cash, payables, payroll or any P&L / Cash Flow function.
-- The Standard P&L stays the authoritative accounting view; this layer only
-- re-organises costs that the existing records already hold.
--
-- What this migration adds
--   1. poultryadvcostsettings      one row per company (enabled, allocation
--                                  mode, batch participation scope, mortality
--                                  policy, amortisation method).
--   2. poultryadvcostbatches       per-batch participation override.
--   3. poultryadvcostflocklaying   stated commercial-laying start per flock
--                                  (actual or estimated). Without one, the
--                                  first record with eggs is used -- the same
--                                  rule as the Egg Cost Analyzer (481).
--   4. poultryadvcostdecisions +   THE ALLOCATION LEDGER. One decision per
--      poultryadvcostallocationlines  source cost (allocate / exclude / leave
--                                  unallocated) with its batch/flock lines.
--                                  Append-only in spirit: an approved decision
--                                  is never edited; a correction supersedes it.
--   5. poultryadvcostaudit         who changed what.
--   6. fnpoultryadvcost_sources    every ELIGIBLE source cost in a period, with
--                                  its direct (recorded) Batch/Flock attribution
--                                  and its allocation status. The one reader
--                                  every later phase builds on.
--   7. IAM keys poultry.advanced-costing.{view,create,edit,approve}.
--
-- Cost basis (identical to 481, so the two can never disagree):
--   * Feed / medication = what birds CONSUMED: productionrecords.totalfeedcost
--     / totalmedicationcost, valued by the existing purchase-lot draws. Feed
--     purchases and consumption-recognition expenses are the SAME feed, so they
--     are never sources here (purchase != consumption).
--   * Bird acquisition = mainflockbatch.totalcost (the accrual cost). The
--     MainFlockBatch expense rows follow cash paid, so they are not sources.
--   * Other costs = expense rows classified by the P&L's own classifier
--     (fnpoultrypl_expenselines -> fnpoultryeggcost_component). Capital,
--     financing, internal use, owner money and loans are not production cost.
--   * Historical (pre-VisibilityCore) costs = 481's historical-cost entries.
--
-- Referential integrity: batches (507 reversal) and expenses (manual delete)
-- can be HARD-deleted by the existing modules, so the ledger keeps no foreign
-- keys to them. Instead every reader re-checks: a decision whose source has
-- gone, whose source amount has changed, or whose batch/flock no longer exists
-- is reported as "needs review" and its lines stop counting.
-- =============================================================================

BEGIN;

-- ------------------------------------------------------------------ 1. settings
CREATE TABLE IF NOT EXISTS public.poultryadvcostsettings (
    farmid                text PRIMARY KEY,
    enabled               boolean NOT NULL DEFAULT false,
    -- Manual: only the farmer allocates. Assisted: the system suggests, a person
    -- approves. Automatic: approved rules post without a review step.
    allocationmode        text    NOT NULL DEFAULT 'Assisted'
                          CHECK (allocationmode IN ('Manual', 'Assisted', 'Automatic')),
    -- AllBatches: every batch takes part unless switched off.
    -- SelectedBatches: only batches switched on (plus, when newbatchesdefault,
    -- batches started on/after the feature was enabled).
    participationscope    text    NOT NULL DEFAULT 'AllBatches'
                          CHECK (participationscope IN ('AllBatches', 'SelectedBatches')),
    newbatchesdefault     boolean NOT NULL DEFAULT true,
    -- Deaths up to the batch's expected mortality are absorbed by survivors;
    -- deaths above it write off their share (user decision 2026-11-27).
    mortalitypolicy       text    NOT NULL DEFAULT 'AbsorbNormalWriteOffExcess'
                          CHECK (mortalitypolicy IN ('AbsorbNormalWriteOffExcess', 'WriteOffAll', 'AbsorbAll')),
    amortisationmethod    text    NOT NULL DEFAULT 'StraightLine'
                          CHECK (amortisationmethod IN ('StraightLine', 'Production')),
    enabledat             timestamp,
    enabledby             text,
    version               integer NOT NULL DEFAULT 1,
    updatedby             text,
    updatedat             timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc')
);
COMMENT ON TABLE public.poultryadvcostsettings IS
  '509 Advanced Flock Costing: per-company switch and policies. No row = OFF. Analytical only.';

-- ------------------------------------------------------------------ 2. batch participation
CREATE TABLE IF NOT EXISTS public.poultryadvcostbatches (
    farmid        text    NOT NULL,
    batchid       integer NOT NULL,
    participates  boolean NOT NULL,
    notes         text,
    updatedby     text,
    updatedat     timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    PRIMARY KEY (farmid, batchid)
);

-- ------------------------------------------------------------------ 3. laying start
CREATE TABLE IF NOT EXISTS public.poultryadvcostflocklaying (
    farmid            text    NOT NULL,
    flockid           integer NOT NULL,
    layingstartdate   date    NOT NULL,
    isestimated       boolean NOT NULL DEFAULT false,
    reason            text,
    updatedby         text,
    updatedat         timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    PRIMARY KEY (farmid, flockid)
);

-- ------------------------------------------------------------------ 4. the allocation ledger
CREATE TABLE IF NOT EXISTS public.poultryadvcostdecisions (
    decisionid        serial PRIMARY KEY,
    farmid            text    NOT NULL,
    -- the source cost: see fnpoultryadvcost_sources for the kinds
    sourcetype        text    NOT NULL,
    sourceid          integer NOT NULL,
    sourcelineid      integer NOT NULL DEFAULT 0,
    -- the source as it was when decided: a later change makes the decision stale
    sourceamount      numeric(14,2) NOT NULL,
    sourcedate        date    NOT NULL,
    costcategory      text    NOT NULL,
    decision          text    NOT NULL CHECK (decision IN ('Allocate', 'Exclude', 'LeaveUnallocated')),
    method            text    NOT NULL DEFAULT 'Manual'
                      CHECK (method IN ('Manual', 'Percentage', 'Amount', 'Quantity', 'BirdDays', 'WeightedBirdDays',
                                        'TreatedBirds', 'SaleableEggs', 'StaffAssignment', 'Rule', 'SingleEligibleBatch')),
    attribution       text    NOT NULL DEFAULT 'UserDefined'
                      CHECK (attribution IN ('UserDefined', 'SystemEstimated')),
    status            text    NOT NULL DEFAULT 'Suggested'
                      CHECK (status IN ('Suggested', 'Approved', 'Superseded', 'Rejected')),
    basis             jsonb,                    -- the measurements behind a suggestion
    reason            text,                     -- required for Exclude
    ruleid            integer,
    ruleversion       integer,
    calcversion       text    NOT NULL DEFAULT '509.1',
    createdby         text,
    createdat         timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    approvedby        text,
    approvedat        timestamp,
    supersededby      text,
    supersededat      timestamp,
    supersededbyid    integer,
    CHECK (decision <> 'Exclude' OR btrim(COALESCE(reason, '')) <> '')
);
-- At most one live (approved) and one pending (suggested) decision per source.
CREATE UNIQUE INDEX IF NOT EXISTS ux_poultryadvcostdecisions_approved
    ON public.poultryadvcostdecisions (farmid, sourcetype, sourceid, sourcelineid) WHERE status = 'Approved';
CREATE UNIQUE INDEX IF NOT EXISTS ux_poultryadvcostdecisions_suggested
    ON public.poultryadvcostdecisions (farmid, sourcetype, sourceid, sourcelineid) WHERE status = 'Suggested';
CREATE INDEX IF NOT EXISTS ix_poultryadvcostdecisions_farm ON public.poultryadvcostdecisions (farmid, status, sourcedate);

CREATE TABLE IF NOT EXISTS public.poultryadvcostallocationlines (
    allocationlineid  serial PRIMARY KEY,
    decisionid        integer NOT NULL REFERENCES public.poultryadvcostdecisions (decisionid) ON DELETE CASCADE,
    farmid            text    NOT NULL,
    batchid           integer NOT NULL,
    flockid           integer,
    amount            numeric(14,2) NOT NULL CHECK (amount <> 0),
    pct               numeric(9,6),
    quantity          numeric(14,3),
    unit              text,
    measure           numeric(18,3),            -- e.g. this target's bird-days
    UNIQUE (decisionid, batchid, flockid)
);
CREATE INDEX IF NOT EXISTS ix_poultryadvcostlines_batch ON public.poultryadvcostallocationlines (farmid, batchid);

-- Integrity of one decision, checked when the transaction commits:
--   * lines only on an Allocate decision, and an Allocate decision has lines
--   * every line on a batch of this company; a flock must belong to that batch
--   * lines carry the source's sign and never add up to more than the source
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_checkdecision(p_decisionid integer)
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE
    d    record;
    v_n  integer;
    v_sum numeric;
    v_bad integer;
BEGIN
    SELECT * INTO d FROM public.poultryadvcostdecisions WHERE decisionid = p_decisionid;
    IF NOT FOUND THEN RETURN; END IF;
    SELECT COUNT(*), COALESCE(SUM(amount), 0) INTO v_n, v_sum
    FROM   public.poultryadvcostallocationlines WHERE decisionid = p_decisionid;

    IF d.decision <> 'Allocate' AND v_n > 0 THEN
        RAISE EXCEPTION 'Only an allocation can have batch lines.';
    END IF;
    IF d.decision = 'Allocate' AND v_n = 0 THEN
        RAISE EXCEPTION 'An allocation needs at least one batch line.';
    END IF;
    IF v_n = 0 THEN RETURN; END IF;

    SELECT COUNT(*) INTO v_bad FROM public.poultryadvcostallocationlines l
    WHERE  l.decisionid = p_decisionid AND (l.farmid <> d.farmid OR sign(l.amount) <> sign(d.sourceamount));
    IF v_bad > 0 THEN RAISE EXCEPTION 'Every allocated amount must have the same sign as the source cost.'; END IF;

    IF abs(v_sum) > abs(d.sourceamount) + 0.005 THEN
        RAISE EXCEPTION 'The allocations (%) add up to more than the source cost (%).', v_sum, d.sourceamount;
    END IF;

    -- Batch / flock checks apply when the decision is written. Later deletions
    -- of a batch by the existing modules are caught by the readers instead.
    IF d.status IN ('Suggested', 'Approved') THEN
        SELECT COUNT(*) INTO v_bad
        FROM   public.poultryadvcostallocationlines l
        LEFT   JOIN public.mainflockbatch b ON b.batchid = l.batchid AND b.farmid = d.farmid
        LEFT   JOIN public.flock f ON f.flockid = l.flockid AND f.farmid = d.farmid
        WHERE  l.decisionid = p_decisionid
          AND  (b.batchid IS NULL OR (l.flockid IS NOT NULL AND (f.flockid IS NULL OR f.batchid <> l.batchid)));
        IF v_bad > 0 THEN
            RAISE EXCEPTION 'An allocation targets a batch or flock that is not part of this company (or a flock outside the chosen batch).';
        END IF;
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.trgpoultryadvcost_check()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
    IF TG_TABLE_NAME = 'poultryadvcostallocationlines' THEN
        PERFORM public.fnpoultryadvcost_checkdecision(COALESCE(NEW.decisionid, OLD.decisionid));
    ELSE
        PERFORM public.fnpoultryadvcost_checkdecision(NEW.decisionid);
    END IF;
    RETURN NULL;
END;
$function$;

DROP TRIGGER IF EXISTS trg_poultryadvcostlines_check ON public.poultryadvcostallocationlines;
CREATE CONSTRAINT TRIGGER trg_poultryadvcostlines_check
    AFTER INSERT OR UPDATE OR DELETE ON public.poultryadvcostallocationlines
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trgpoultryadvcost_check();
DROP TRIGGER IF EXISTS trg_poultryadvcostdecisions_check ON public.poultryadvcostdecisions;
CREATE CONSTRAINT TRIGGER trg_poultryadvcostdecisions_check
    AFTER INSERT OR UPDATE ON public.poultryadvcostdecisions
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.trgpoultryadvcost_check();

-- An approved decision is a record of what was agreed: its figures never
-- change. The only change allowed is to supersede it (status + who/when).
CREATE OR REPLACE FUNCTION public.trgpoultryadvcost_freeze()
RETURNS trigger LANGUAGE plpgsql AS $function$
BEGIN
    IF TG_TABLE_NAME = 'poultryadvcostdecisions' THEN
        IF TG_OP = 'DELETE' THEN
            IF OLD.status IN ('Approved', 'Superseded') THEN
                RAISE EXCEPTION 'An approved allocation cannot be deleted. Supersede it with a correction.';
            END IF;
            RETURN OLD;
        END IF;
        IF OLD.status IN ('Superseded', 'Rejected') THEN
            RAISE EXCEPTION 'This allocation is closed and cannot change.';
        END IF;
        IF OLD.status = 'Approved' AND (
               NEW.status NOT IN ('Approved', 'Superseded')
            OR NEW.sourceamount IS DISTINCT FROM OLD.sourceamount OR NEW.decision IS DISTINCT FROM OLD.decision
            OR NEW.method IS DISTINCT FROM OLD.method OR NEW.sourcetype IS DISTINCT FROM OLD.sourcetype
            OR NEW.sourceid IS DISTINCT FROM OLD.sourceid OR NEW.sourcelineid IS DISTINCT FROM OLD.sourcelineid
            OR NEW.basis IS DISTINCT FROM OLD.basis OR NEW.reason IS DISTINCT FROM OLD.reason) THEN
            RAISE EXCEPTION 'An approved allocation cannot be edited. Supersede it with a correction.';
        END IF;
        RETURN NEW;
    END IF;
    -- lines
    IF EXISTS (SELECT 1 FROM public.poultryadvcostdecisions d
               WHERE d.decisionid = COALESCE(OLD.decisionid, NEW.decisionid) AND d.status IN ('Approved', 'Superseded', 'Rejected')) THEN
        RAISE EXCEPTION 'The lines of an approved or closed allocation cannot change.';
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$function$;

DROP TRIGGER IF EXISTS trg_poultryadvcostdecisions_freeze ON public.poultryadvcostdecisions;
CREATE TRIGGER trg_poultryadvcostdecisions_freeze
    BEFORE UPDATE OR DELETE ON public.poultryadvcostdecisions
    FOR EACH ROW EXECUTE FUNCTION public.trgpoultryadvcost_freeze();
DROP TRIGGER IF EXISTS trg_poultryadvcostlines_freeze ON public.poultryadvcostallocationlines;
CREATE TRIGGER trg_poultryadvcostlines_freeze
    BEFORE UPDATE OR DELETE ON public.poultryadvcostallocationlines
    FOR EACH ROW EXECUTE FUNCTION public.trgpoultryadvcost_freeze();

-- ------------------------------------------------------------------ 5. audit
CREATE TABLE IF NOT EXISTS public.poultryadvcostaudit (
    auditid     serial PRIMARY KEY,
    farmid      text NOT NULL,
    kind        text NOT NULL,            -- Settings | Batch | LayingStart | Decision
    refid       integer,
    action      text NOT NULL,            -- Save | Clear | Suggest | Approve | Reject | Supersede
    changedby   text,
    changedat   timestamp NOT NULL DEFAULT (now() AT TIME ZONE 'utc'),
    reason      text,
    beforejson  jsonb,
    afterjson   jsonb
);
CREATE INDEX IF NOT EXISTS ix_poultryadvcostaudit_farm ON public.poultryadvcostaudit (farmid, changedat DESC);

-- =============================================================================
-- Readers
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_settingsjson(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'enabled',            COALESCE(s.enabled, false),
        'allocationMode',     COALESCE(s.allocationmode, 'Assisted'),
        'participationScope', COALESCE(s.participationscope, 'AllBatches'),
        'newBatchesDefault',  COALESCE(s.newbatchesdefault, true),
        'mortalityPolicy',    COALESCE(s.mortalitypolicy, 'AbsorbNormalWriteOffExcess'),
        'amortisationMethod', COALESCE(s.amortisationmethod, 'StraightLine'),
        'enabledAt',          s.enabledat,
        'enabledBy',          s.enabledby,
        'version',            COALESCE(s.version, 0),
        'updatedBy',          s.updatedby,
        'updatedAt',          s.updatedat,
        'isDefault',          s.farmid IS NULL)
    FROM (SELECT 1) one
    LEFT JOIN public.poultryadvcostsettings s ON s.farmid = p_farmid;
$$;

CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_isenabled(p_farmid text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT COALESCE((SELECT s.enabled FROM public.poultryadvcostsettings s WHERE s.farmid = p_farmid), false);
$$;

-- Which batches take part, and why. Every batch of the company, once.
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_batchparticipation(p_farmid text)
RETURNS TABLE (batchid integer, participates boolean, basis text)
LANGUAGE sql STABLE AS $$
    SELECT b.batchid,
           CASE WHEN o.batchid IS NOT NULL THEN o.participates
                WHEN COALESCE(s.participationscope, 'AllBatches') = 'AllBatches' THEN true
                WHEN COALESCE(s.newbatchesdefault, true) AND s.enabledat IS NOT NULL
                     AND b.startdate >= s.enabledat::date THEN true
                ELSE false END,
           CASE WHEN o.batchid IS NOT NULL THEN CASE WHEN o.participates THEN 'Switched on' ELSE 'Switched off' END
                WHEN COALESCE(s.participationscope, 'AllBatches') = 'AllBatches' THEN 'All batches'
                WHEN COALESCE(s.newbatchesdefault, true) AND s.enabledat IS NOT NULL
                     AND b.startdate >= s.enabledat::date THEN 'New batch (default)'
                ELSE 'Not selected' END
    FROM   public.mainflockbatch b
    LEFT   JOIN public.poultryadvcostsettings s ON s.farmid = p_farmid
    LEFT   JOIN public.poultryadvcostbatches o ON o.farmid = p_farmid AND o.batchid = b.batchid
    WHERE  b.farmid = p_farmid;
$$;

-- Commercial-laying start per flock. A stated date wins; otherwise the first
-- production record with eggs (481's rule). Broilers never lay.
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_layingstart(p_farmid text)
RETURNS TABLE (flockid integer, batchid integer, flocktype text, firsteggdate date,
               layingstartdate date, basis text, isestimated boolean)
LANGUAGE sql STABLE AS $$
    WITH fe AS (
        SELECT r.flockid, MIN(r.date)::date AS firsteggdate
        FROM   public.productionrecords r
        WHERE  r.farmid = p_farmid AND COALESCE(r.totalproduction, 0) > 0
        GROUP  BY r.flockid
    )
    SELECT f.flockid, f.batchid, COALESCE(f.flocktype, 'Layer'), fe.firsteggdate,
           CASE WHEN COALESCE(f.flocktype, 'Layer') = 'Broiler' THEN NULL
                ELSE COALESCE(l.layingstartdate, fe.firsteggdate) END,
           CASE WHEN COALESCE(f.flocktype, 'Layer') = 'Broiler' THEN 'NotApplicable'
                WHEN l.flockid IS NOT NULL AND l.isestimated THEN 'StatedEstimate'
                WHEN l.flockid IS NOT NULL THEN 'Stated'
                WHEN fe.firsteggdate IS NOT NULL THEN 'FirstEggRecord'
                ELSE 'Unknown' END,
           COALESCE(l.isestimated, false)
    FROM   public.flock f
    LEFT   JOIN public.poultryadvcostflocklaying l ON l.farmid = p_farmid AND l.flockid = f.flockid
    LEFT   JOIN fe ON fe.flockid = f.flockid
    WHERE  f.farmid = p_farmid AND NOT COALESCE(f.isdeleted, false);
$$;

-- -----------------------------------------------------------------------------
-- THE SOURCE COSTS. Every eligible cost in [start, end] once, with
--   * its direct attribution (Priority 1: the record names a flock -> its
--     batch; or names the batch), classified 'Actual';
--   * otherwise its live decision (Priority 2-4), or 'Unallocated'.
-- Not-eligible expense rows are returned too (eligible = false, with the
-- reason) so the reconciliation can show where every expense went.
--
-- sourcetype values:
--   ProductionFeed        productionrecords.id, feed consumed (cost layers)
--   ProductionMedication  productionrecords.id, medication consumed
--   BirdAcquisition       mainflockbatch.batchid, totalcost at the batch start
--   HistoricalCost        poultryeggcosthistoricalcosts.historicalcostid (481)
--   Expense               expense.expenseid
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_sources(p_farmid text, p_startdate date, p_enddate date)
RETURNS TABLE (
    sourcetype text, sourceid integer, sourcelineid integer, sourcedate date,
    costcategory text, description text, amount numeric,
    eligible boolean, exclusionreason text,
    directbatchid integer, directflockid integer,
    attributionstatus text,      -- Direct | Allocated | PartlyAllocated | Suggested | Excluded | LeftUnallocated | Unallocated | NeedsReview | NotEligible
    attribution text,            -- Actual | UserDefined | SystemEstimated | NULL
    decisionid integer, pendingdecisionid integer,
    allocatedamount numeric, unallocatedamount numeric,
    reviewreason text)
LANGUAGE sql STABLE AS $function$
    WITH
    fl AS (
        SELECT f.flockid, f.batchid FROM public.flock f WHERE f.farmid = p_farmid
    ),
    raw AS (
        -- feed and medication consumed, per production record
        SELECT 'ProductionFeed'::text AS sourcetype, r.id AS sourceid, 0 AS sourcelineid, r.date::date AS sourcedate,
               'Feed'::text AS costcategory, 'Feed consumed (production record)'::text AS description,
               ROUND(COALESCE(r.totalfeedcost, 0), 2) AS amount, true AS eligible, NULL::text AS exclusionreason,
               fl.batchid AS directbatchid, r.flockid AS directflockid
        FROM   public.productionrecords r JOIN fl ON fl.flockid = r.flockid
        WHERE  r.farmid = p_farmid AND r.date >= p_startdate AND r.date < p_enddate + 1
          AND  COALESCE(r.totalfeedcost, 0) <> 0
        UNION ALL
        SELECT 'ProductionMedication', r.id, 0, r.date::date, 'Medication', 'Medication consumed (production record)',
               ROUND(COALESCE(r.totalmedicationcost, 0), 2), true, NULL, fl.batchid, r.flockid
        FROM   public.productionrecords r JOIN fl ON fl.flockid = r.flockid
        WHERE  r.farmid = p_farmid AND r.date >= p_startdate AND r.date < p_enddate + 1
          AND  COALESCE(r.totalmedicationcost, 0) <> 0
        UNION ALL
        -- bird acquisition: the batch's cost, on its start date
        SELECT 'BirdAcquisition', b.batchid, 0, b.startdate,
               'BirdAcquisition',
               format('Birds bought: batch %s (%s birds)', b.batchcode, b.numberofbirds)
                 || CASE WHEN b.ishistorical THEN ' -- bought before tracking' ELSE '' END,
               ROUND(b.totalcost, 2), true, NULL, b.batchid, NULL::integer
        FROM   public.mainflockbatch b
        WHERE  b.farmid = p_farmid AND COALESCE(b.totalcost, 0) > 0
          AND  b.startdate >= p_startdate AND b.startdate <= p_enddate
        UNION ALL
        -- historical (pre-VisibilityCore) cost entries, 481
        SELECT 'HistoricalCost', h.historicalcostid, 0, COALESCE(h.periodto, h.periodfrom, h.enteredat::date),
               CASE h.category WHEN 'BirdPurchase' THEN 'BirdAcquisition' WHEN 'Labour' THEN 'Labour' ELSE h.category END,
               'Historical cost: ' || h.reason || CASE WHEN h.isestimate THEN ' (estimate)' ELSE '' END,
               h.amount, true, NULL, COALESCE(hf.batchid, h.batchid), h.flockid
        FROM   public.poultryeggcosthistoricalcosts h
        LEFT   JOIN fl hf ON hf.flockid = h.flockid
        WHERE  h.farmid = p_farmid AND h.status = 'Active'
          AND  COALESCE(h.periodto, h.periodfrom, h.enteredat::date) BETWEEN p_startdate AND p_enddate
        UNION ALL
        -- expense rows, classified exactly as the P&L and the Egg Cost Analyzer classify them
        SELECT 'Expense', x.expenseid, 0, x.expensedate::date,
               x.cat, COALESCE(NULLIF(btrim(x.description), ''), x.category, 'Expense'),
               x.amount, x.cat NOT LIKE 'Excluded%',
               CASE x.cat
                   WHEN 'ExcludedStockFeed'       THEN 'Feed purchase / consumption entry: feed is costed from what birds ate'
                   WHEN 'ExcludedStockMedication' THEN 'Medication purchase / consumption entry: costed from what was used'
                   WHEN 'ExcludedBirdPurchase'    THEN 'Bird purchase payment: birds are costed from the batch'
                   WHEN 'ExcludedCapital'         THEN 'Capital asset acquisition: only depreciation is a running cost'
                   WHEN 'ExcludedFinancing'       THEN 'Loan interest / financing: not a production cost'
                   WHEN 'ExcludedInternalUse'     THEN 'Internal use: eggs or birds given away'
               END,
               CASE WHEN x.cat NOT LIKE 'Excluded%' THEN fl.batchid END,
               CASE WHEN x.cat NOT LIKE 'Excluded%' THEN x.flockid END
        FROM (
            SELECT l.expenseid, l.expensedate, l.description, l.category, l.amount, e.flockid,
                   CASE public.fnpoultryeggcost_component(l.plline, l.plsection, l.sourcetype)
                        WHEN 'DirectFeedExpense' THEN 'FeedExpense'
                        ELSE public.fnpoultryeggcost_component(l.plline, l.plsection, l.sourcetype) END AS cat
            FROM   public.fnpoultrypl_expenselines(p_farmid, p_startdate, p_enddate) l
            JOIN   public.expense e ON e.expenseid = l.expenseid
        ) x
        LEFT JOIN fl ON fl.flockid = x.flockid
        WHERE x.amount <> 0
    ),
    -- the live (approved) and pending (suggested) decision of each source
    dec AS (
        SELECT d.*,
               (SELECT COALESCE(SUM(al.amount), 0) FROM public.poultryadvcostallocationlines al
                WHERE al.decisionid = d.decisionid) AS linesum,
               (SELECT COUNT(*) FROM public.poultryadvcostallocationlines al
                LEFT JOIN public.mainflockbatch b ON b.batchid = al.batchid AND b.farmid = d.farmid
                LEFT JOIN public.flock f ON f.flockid = al.flockid AND f.farmid = d.farmid
                WHERE al.decisionid = d.decisionid
                  AND (b.batchid IS NULL OR (al.flockid IS NOT NULL AND (f.flockid IS NULL OR f.batchid <> al.batchid)))) AS badlines
        FROM   public.poultryadvcostdecisions d
        WHERE  d.farmid = p_farmid AND d.status IN ('Approved', 'Suggested')
    )
    SELECT raw.sourcetype, raw.sourceid, raw.sourcelineid, raw.sourcedate,
           raw.costcategory, raw.description, raw.amount, raw.eligible, raw.exclusionreason,
           raw.directbatchid, raw.directflockid,
           s.status, s.attribution, s.decisionid, s.pendingid,
           s.allocated, ROUND(CASE WHEN raw.eligible THEN raw.amount - s.allocated - s.excluded ELSE 0 END, 2),
           s.review
    FROM raw
    LEFT JOIN dec ap ON ap.status = 'Approved' AND ap.sourcetype = raw.sourcetype
                    AND ap.sourceid = raw.sourceid AND ap.sourcelineid = raw.sourcelineid
    LEFT JOIN dec sg ON sg.status = 'Suggested' AND sg.sourcetype = raw.sourcetype
                    AND sg.sourceid = raw.sourceid AND sg.sourcelineid = raw.sourcelineid
    CROSS JOIN LATERAL (
        SELECT
            CASE
                WHEN NOT raw.eligible                                         THEN 'NotEligible'
                WHEN ap.decisionid IS NOT NULL AND ap.sourceamount <> raw.amount THEN 'NeedsReview'
                WHEN ap.decisionid IS NOT NULL AND ap.badlines > 0            THEN 'NeedsReview'
                WHEN ap.decision = 'Exclude'                                  THEN 'Excluded'
                WHEN ap.decision = 'LeaveUnallocated'                         THEN 'LeftUnallocated'
                WHEN ap.decision = 'Allocate' AND abs(ap.linesum) + 0.005 >= abs(raw.amount) THEN 'Allocated'
                WHEN ap.decision = 'Allocate'                                 THEN 'PartlyAllocated'
                WHEN raw.directbatchid IS NOT NULL                            THEN 'Direct'
                WHEN sg.decisionid IS NOT NULL                                THEN 'Suggested'
                ELSE 'Unallocated'
            END AS status,
            CASE
                WHEN NOT raw.eligible THEN NULL
                WHEN ap.decisionid IS NOT NULL AND ap.sourceamount = raw.amount AND ap.badlines = 0 AND ap.decision = 'Allocate'
                     THEN ap.attribution
                WHEN ap.decisionid IS NULL AND raw.directbatchid IS NOT NULL THEN 'Actual'
            END AS attribution,
            ap.decisionid,
            sg.decisionid AS pendingid,
            ROUND(CASE
                WHEN NOT raw.eligible THEN 0
                WHEN ap.decisionid IS NOT NULL AND (ap.sourceamount <> raw.amount OR ap.badlines > 0) THEN 0
                WHEN ap.decision = 'Allocate' THEN ap.linesum
                WHEN ap.decisionid IS NULL AND raw.directbatchid IS NOT NULL THEN raw.amount
                ELSE 0 END, 2) AS allocated,
            CASE WHEN raw.eligible AND ap.decision = 'Exclude' AND ap.sourceamount = raw.amount THEN raw.amount ELSE 0 END AS excluded,
            CASE
                WHEN ap.decisionid IS NOT NULL AND ap.sourceamount <> raw.amount
                     THEN format('The source cost changed from %s to %s after it was allocated.', ap.sourceamount, raw.amount)
                WHEN ap.decisionid IS NOT NULL AND ap.badlines > 0
                     THEN 'A batch or flock this cost was allocated to no longer exists (reversed or deleted).'
            END AS review
    ) s;
$function$;

COMMENT ON FUNCTION public.fnpoultryadvcost_sources(text, date, date) IS
  '509 Advanced Flock Costing: every eligible source cost in a period with its direct attribution and '
  'allocation status. Reads only; the base every Advanced Flock Costing figure is built on.';

-- One source cost, looked up by its key: its own date is found first so only
-- that day is read (the full reader scans a whole period).
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_source(p_farmid text, p_sourcetype text, p_sourceid integer, p_sourcelineid integer)
RETURNS TABLE (
    sourcetype text, sourceid integer, sourcelineid integer, sourcedate date,
    costcategory text, description text, amount numeric,
    eligible boolean, exclusionreason text,
    directbatchid integer, directflockid integer,
    attributionstatus text, attribution text,
    decisionid integer, pendingdecisionid integer,
    allocatedamount numeric, unallocatedamount numeric,
    reviewreason text)
LANGUAGE plpgsql STABLE AS $function$
#variable_conflict use_column
DECLARE
    v_date date;
BEGIN
    v_date := CASE p_sourcetype
        WHEN 'Expense'              THEN (SELECT e.expensedate::date FROM public.expense e
                                          WHERE e.expenseid = p_sourceid AND lower(e.farmid::text) = lower(p_farmid))
        WHEN 'ProductionFeed'       THEN (SELECT r.date::date FROM public.productionrecords r WHERE r.id = p_sourceid AND r.farmid = p_farmid)
        WHEN 'ProductionMedication' THEN (SELECT r.date::date FROM public.productionrecords r WHERE r.id = p_sourceid AND r.farmid = p_farmid)
        WHEN 'BirdAcquisition'      THEN (SELECT b.startdate FROM public.mainflockbatch b WHERE b.batchid = p_sourceid AND b.farmid = p_farmid)
        WHEN 'HistoricalCost'       THEN (SELECT COALESCE(h.periodto, h.periodfrom, h.enteredat::date)
                                          FROM public.poultryeggcosthistoricalcosts h
                                          WHERE h.historicalcostid = p_sourceid AND h.farmid = p_farmid)
    END;
    IF v_date IS NULL THEN RETURN; END IF;
    RETURN QUERY
        SELECT s.* FROM public.fnpoultryadvcost_sources(p_farmid, v_date, v_date) s
        WHERE  s.sourcetype = p_sourcetype AND s.sourceid = p_sourceid AND s.sourcelineid = p_sourcelineid;
END;
$function$;

-- Approved decisions whose source no longer exists at all (deleted expense,
-- reversed batch, removed production record). Their lines must not count.
CREATE OR REPLACE FUNCTION public.fnpoultryadvcost_orphandecisions(p_farmid text)
RETURNS TABLE (decisionid integer, sourcetype text, sourceid integer, sourceamount numeric, sourcedate date, costcategory text)
LANGUAGE sql STABLE AS $$
    SELECT d.decisionid, d.sourcetype, d.sourceid, d.sourceamount, d.sourcedate, d.costcategory
    FROM   public.poultryadvcostdecisions d
    WHERE  d.farmid = p_farmid AND d.status = 'Approved'
      AND  CASE d.sourcetype
               WHEN 'Expense'              THEN NOT EXISTS (SELECT 1 FROM public.expense e WHERE e.expenseid = d.sourceid AND lower(e.farmid::text) = lower(p_farmid))
               WHEN 'ProductionFeed'       THEN NOT EXISTS (SELECT 1 FROM public.productionrecords r WHERE r.id = d.sourceid AND r.farmid = p_farmid)
               WHEN 'ProductionMedication' THEN NOT EXISTS (SELECT 1 FROM public.productionrecords r WHERE r.id = d.sourceid AND r.farmid = p_farmid)
               WHEN 'BirdAcquisition'      THEN NOT EXISTS (SELECT 1 FROM public.mainflockbatch b WHERE b.batchid = d.sourceid AND b.farmid = p_farmid)
               WHEN 'HistoricalCost'       THEN NOT EXISTS (SELECT 1 FROM public.poultryeggcosthistoricalcosts h WHERE h.historicalcostid = d.sourceid AND h.farmid = p_farmid AND h.status = 'Active')
               ELSE false
           END;
$$;

-- =============================================================================
-- JSON endpoints (the API passes these through untouched)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_sourcesjson(p_farmid text, p_startdate date, p_enddate date)
RETURNS jsonb LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v jsonb;
BEGIN
    IF p_startdate IS NULL OR p_enddate IS NULL OR p_enddate < p_startdate THEN
        RAISE EXCEPTION 'Choose a period whose end is on or after its start.';
    END IF;
    IF p_enddate - p_startdate > 3660 THEN
        RAISE EXCEPTION 'Choose a period of ten years or less.';
    END IF;

    WITH s AS (SELECT * FROM public.fnpoultryadvcost_sources(p_farmid, p_startdate, p_enddate)),
    part AS (SELECT * FROM public.fnpoultryadvcost_batchparticipation(p_farmid))
    SELECT jsonb_build_object(
        'farmId', p_farmid, 'startDate', p_startdate, 'endDate', p_enddate,
        'settings', public.fnpoultryadvcost_settingsjson(p_farmid),
        'rows', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'sourceType', s.sourcetype, 'sourceId', s.sourceid, 'sourceLineId', s.sourcelineid,
                       'date', s.sourcedate, 'category', s.costcategory, 'description', s.description,
                       'amount', s.amount, 'eligible', s.eligible, 'exclusionReason', s.exclusionreason,
                       'batchId', s.directbatchid, 'batchCode', b.batchcode, 'flockId', s.directflockid, 'flockName', f.name,
                       'batchParticipates', p.participates,
                       'status', s.attributionstatus, 'attribution', s.attribution,
                       'decisionId', s.decisionid, 'pendingDecisionId', s.pendingdecisionid,
                       'allocated', s.allocatedamount, 'unallocated', s.unallocatedamount,
                       'reviewReason', s.reviewreason)
                   ORDER BY s.sourcedate, s.sourcetype, s.sourceid)
            FROM s
            LEFT JOIN public.mainflockbatch b ON b.batchid = s.directbatchid AND b.farmid = p_farmid
            LEFT JOIN public.flock f ON f.flockid = s.directflockid AND f.farmid = p_farmid
            LEFT JOIN part p ON p.batchid = s.directbatchid), '[]'::jsonb),
        'summary', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'category', g.costcategory, 'eligible', g.eligible,
                       'count', g.n, 'amount', g.amount, 'direct', g.direct, 'allocated', g.allocated,
                       'excluded', g.excluded, 'unallocated', g.unallocated, 'needsReview', g.review)
                   ORDER BY g.eligible DESC, g.costcategory)
            FROM (
                SELECT s.costcategory, s.eligible, COUNT(*) AS n, SUM(s.amount) AS amount,
                       SUM(CASE WHEN s.attributionstatus = 'Direct' THEN s.allocatedamount ELSE 0 END) AS direct,
                       SUM(CASE WHEN s.attributionstatus IN ('Allocated', 'PartlyAllocated') THEN s.allocatedamount ELSE 0 END) AS allocated,
                       SUM(CASE WHEN s.attributionstatus = 'Excluded' THEN s.amount ELSE 0 END) AS excluded,
                       SUM(s.unallocatedamount) AS unallocated,
                       COUNT(*) FILTER (WHERE s.attributionstatus = 'NeedsReview') AS review
                FROM s GROUP BY s.costcategory, s.eligible
            ) g), '[]'::jsonb),
        'orphans', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('decisionId', o.decisionid, 'sourceType', o.sourcetype, 'sourceId', o.sourceid,
                                                'amount', o.sourceamount, 'date', o.sourcedate, 'category', o.costcategory))
            FROM public.fnpoultryadvcost_orphandecisions(p_farmid) o), '[]'::jsonb),
        'generatedAt', now() AT TIME ZONE 'utc')
    INTO v;
    RETURN v;
END;
$function$;

-- Batches with their participation and flocks' laying start (the Batches tab).
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_batchesjson(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $function$
    WITH part AS (SELECT * FROM public.fnpoultryadvcost_batchparticipation(p_farmid)),
         lay AS (SELECT * FROM public.fnpoultryadvcost_layingstart(p_farmid))
    SELECT jsonb_build_object(
        'settings', public.fnpoultryadvcost_settingsjson(p_farmid),
        'batches', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                       'batchId', b.batchid, 'batchCode', b.batchcode, 'batchName', b.batchname,
                       'breed', b.breed, 'startDate', b.startdate, 'numberOfBirds', b.numberofbirds,
                       'totalCost', b.totalcost, 'isHistorical', b.ishistorical,
                       'participates', p.participates, 'participationBasis', p.basis,
                       'participationNotes', o.notes,
                       'flocks', COALESCE((
                           SELECT jsonb_agg(jsonb_build_object(
                                      'flockId', f.flockid, 'name', f.name, 'flockType', COALESCE(f.flocktype, 'Layer'),
                                      'startDate', f.startdate, 'closedDate', f.closeddate, 'active', f.active,
                                      'originallyPlaced', bp.originallyplaced, 'liveBirds', bp.currentlivebirds,
                                      'firstEggDate', l.firsteggdate, 'layingStartDate', l.layingstartdate,
                                      'layingBasis', l.basis, 'layingIsEstimated', l.isestimated,
                                      'layingReason', fl.reason)
                                  ORDER BY f.name)
                           FROM public.flock f
                           JOIN lay l ON l.flockid = f.flockid
                           LEFT JOIN public.poultryadvcostflocklaying fl ON fl.farmid = p_farmid AND fl.flockid = f.flockid
                           LEFT JOIN LATERAL public.fnflock_birdposition(p_farmid, f.flockid) bp ON true
                           WHERE f.farmid = p_farmid AND f.batchid = b.batchid AND NOT COALESCE(f.isdeleted, false)), '[]'::jsonb))
                   ORDER BY b.startdate DESC, b.batchid DESC)
            FROM public.mainflockbatch b
            JOIN part p ON p.batchid = b.batchid
            LEFT JOIN public.poultryadvcostbatches o ON o.farmid = p_farmid AND o.batchid = b.batchid
            WHERE b.farmid = p_farmid), '[]'::jsonb));
$function$;

-- =============================================================================
-- Writers (owner / admin at the API; every one audits)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_settingssave(p_farmid text, p_settings jsonb, p_by text)
RETURNS jsonb LANGUAGE plpgsql AS $function$
DECLARE
    v_before  jsonb := public.fnpoultryadvcost_settingsjson(p_farmid);
    v_after   jsonb;
    v_enabled boolean := COALESCE((p_settings ->> 'enabled')::boolean, (v_before ->> 'enabled')::boolean, false);
    v_mode    text := COALESCE(p_settings ->> 'allocationMode', v_before ->> 'allocationMode');
    v_scope   text := COALESCE(p_settings ->> 'participationScope', v_before ->> 'participationScope');
    v_mort    text := COALESCE(p_settings ->> 'mortalityPolicy', v_before ->> 'mortalityPolicy');
    v_amort   text := COALESCE(p_settings ->> 'amortisationMethod', v_before ->> 'amortisationMethod');
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.farms f WHERE f.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Company not found.';
    END IF;
    IF v_mode NOT IN ('Manual', 'Assisted', 'Automatic') THEN RAISE EXCEPTION 'Unknown allocation mode.'; END IF;
    IF v_scope NOT IN ('AllBatches', 'SelectedBatches') THEN RAISE EXCEPTION 'Unknown batch participation choice.'; END IF;
    IF v_mort NOT IN ('AbsorbNormalWriteOffExcess', 'WriteOffAll', 'AbsorbAll') THEN RAISE EXCEPTION 'Unknown mortality policy.'; END IF;
    IF v_amort NOT IN ('StraightLine', 'Production') THEN RAISE EXCEPTION 'Unknown flock-cost allocation method.'; END IF;

    INSERT INTO public.poultryadvcostsettings AS s (
        farmid, enabled, allocationmode, participationscope, newbatchesdefault, mortalitypolicy, amortisationmethod,
        enabledat, enabledby, version, updatedby, updatedat)
    VALUES (p_farmid, v_enabled, v_mode, v_scope,
            COALESCE((p_settings ->> 'newBatchesDefault')::boolean, (v_before ->> 'newBatchesDefault')::boolean, true),
            v_mort, v_amort,
            CASE WHEN v_enabled THEN now() AT TIME ZONE 'utc' END, CASE WHEN v_enabled THEN p_by END,
            1, p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid) DO UPDATE SET
        enabled = EXCLUDED.enabled, allocationmode = EXCLUDED.allocationmode,
        participationscope = EXCLUDED.participationscope, newbatchesdefault = EXCLUDED.newbatchesdefault,
        mortalitypolicy = EXCLUDED.mortalitypolicy, amortisationmethod = EXCLUDED.amortisationmethod,
        -- the first time it is switched on is kept: "new batches" are measured from it
        enabledat = COALESCE(s.enabledat, EXCLUDED.enabledat),
        enabledby = COALESCE(s.enabledby, EXCLUDED.enabledby),
        version = s.version + 1, updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;

    v_after := public.fnpoultryadvcost_settingsjson(p_farmid);
    INSERT INTO public.poultryadvcostaudit (farmid, kind, action, changedby, beforejson, afterjson)
    VALUES (p_farmid, 'Settings', 'Save', p_by, v_before, v_after);
    RETURN v_after;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_batchparticipationsave(
    p_farmid text, p_batchid integer, p_participates boolean, p_notes text, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE v_before jsonb;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.mainflockbatch b WHERE b.batchid = p_batchid AND b.farmid = p_farmid) THEN
        RAISE EXCEPTION 'Batch not found in this company.';
    END IF;
    SELECT to_jsonb(o) INTO v_before FROM public.poultryadvcostbatches o WHERE o.farmid = p_farmid AND o.batchid = p_batchid;
    IF p_participates IS NULL THEN
        -- back to the company default
        DELETE FROM public.poultryadvcostbatches WHERE farmid = p_farmid AND batchid = p_batchid;
        INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, beforejson)
        VALUES (p_farmid, 'Batch', p_batchid, 'Clear', p_by, v_before);
        RETURN;
    END IF;
    INSERT INTO public.poultryadvcostbatches AS o (farmid, batchid, participates, notes, updatedby, updatedat)
    VALUES (p_farmid, p_batchid, p_participates, NULLIF(btrim(COALESCE(p_notes, '')), ''), p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid, batchid) DO UPDATE SET
        participates = EXCLUDED.participates, notes = EXCLUDED.notes,
        updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, beforejson, afterjson)
    SELECT p_farmid, 'Batch', p_batchid, 'Save', p_by, v_before, to_jsonb(o)
    FROM   public.poultryadvcostbatches o WHERE o.farmid = p_farmid AND o.batchid = p_batchid;
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_layingstartsave(
    p_farmid text, p_flockid integer, p_date date, p_isestimated boolean, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
DECLARE
    f        record;
    v_before jsonb;
BEGIN
    SELECT * INTO f FROM public.flock x WHERE x.flockid = p_flockid AND x.farmid = p_farmid AND NOT COALESCE(x.isdeleted, false);
    IF NOT FOUND THEN RAISE EXCEPTION 'Flock not found in this company.'; END IF;
    SELECT to_jsonb(l) INTO v_before FROM public.poultryadvcostflocklaying l WHERE l.farmid = p_farmid AND l.flockid = p_flockid;

    IF p_date IS NULL THEN
        -- back to "first record with eggs"
        DELETE FROM public.poultryadvcostflocklaying WHERE farmid = p_farmid AND flockid = p_flockid;
        INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason, beforejson)
        VALUES (p_farmid, 'LayingStart', p_flockid, 'Clear', p_by, NULLIF(btrim(COALESCE(p_reason, '')), ''), v_before);
        RETURN;
    END IF;
    IF COALESCE(f.flocktype, 'Layer') = 'Broiler' THEN
        RAISE EXCEPTION 'This is a broiler flock: broilers have no laying period.';
    END IF;
    IF p_date < f.startdate THEN
        RAISE EXCEPTION 'Laying cannot start before the flock started (%).', f.startdate;
    END IF;
    IF f.closeddate IS NOT NULL AND p_date > f.closeddate THEN
        RAISE EXCEPTION 'Laying cannot start after the flock was closed (%).', f.closeddate;
    END IF;
    IF COALESCE(p_isestimated, false) AND btrim(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'Say what the estimated laying start is based on.';
    END IF;

    INSERT INTO public.poultryadvcostflocklaying AS l (farmid, flockid, layingstartdate, isestimated, reason, updatedby, updatedat)
    VALUES (p_farmid, p_flockid, p_date, COALESCE(p_isestimated, false), NULLIF(btrim(COALESCE(p_reason, '')), ''),
            p_by, now() AT TIME ZONE 'utc')
    ON CONFLICT (farmid, flockid) DO UPDATE SET
        layingstartdate = EXCLUDED.layingstartdate, isestimated = EXCLUDED.isestimated, reason = EXCLUDED.reason,
        updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason, beforejson, afterjson)
    SELECT p_farmid, 'LayingStart', p_flockid, 'Save', p_by, l.reason, v_before, to_jsonb(l)
    FROM   public.poultryadvcostflocklaying l WHERE l.farmid = p_farmid AND l.flockid = p_flockid;
END;
$function$;

-- -----------------------------------------------------------------------------
-- Record a decision for one source cost.
--   p_decision: Allocate | Exclude | LeaveUnallocated
--   p_lines:    [{batchId, flockId?, amount, pct?, quantity?, unit?, measure?}]
--   p_approve:  true  = record it as Approved now (a person deciding)
--               false = record it as a Suggestion awaiting review
-- The source is re-read here, so the amount and date can never be supplied by
-- the caller. An existing approved decision is superseded (kept, closed) and a
-- pending suggestion is replaced.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_decisionsave(
    p_farmid text, p_sourcetype text, p_sourceid integer, p_sourcelineid integer,
    p_decision text, p_method text, p_attribution text, p_lines jsonb, p_basis jsonb,
    p_reason text, p_approve boolean, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    src     record;
    v_id    integer;
    v_old   integer;
    v_now   timestamp := now() AT TIME ZONE 'utc';
    v_lines jsonb := COALESCE(p_lines, '[]'::jsonb);
BEGIN
    IF NOT public.fnpoultryadvcost_isenabled(p_farmid) THEN
        RAISE EXCEPTION 'Advanced Flock Costing is not switched on for this company.';
    END IF;
    IF p_decision NOT IN ('Allocate', 'Exclude', 'LeaveUnallocated') THEN RAISE EXCEPTION 'Unknown decision.'; END IF;
    IF p_decision = 'Exclude' AND btrim(COALESCE(p_reason, '')) = '' THEN
        RAISE EXCEPTION 'Give a reason for leaving this cost out of the analysis.';
    END IF;
    IF p_decision <> 'Allocate' AND jsonb_array_length(v_lines) > 0 THEN
        RAISE EXCEPTION 'Only an allocation can have batch lines.';
    END IF;

    -- the source, from the records
    SELECT s.* INTO src
    FROM   public.fnpoultryadvcost_source(p_farmid, p_sourcetype, p_sourceid, COALESCE(p_sourcelineid, 0)) s;
    IF NOT FOUND THEN RAISE EXCEPTION 'That cost was not found in this company.'; END IF;
    IF NOT src.eligible THEN
        RAISE EXCEPTION 'This cost is not part of production costing: %', src.exclusionreason;
    END IF;

    -- one pending suggestion at a time: a new one replaces it
    DELETE FROM public.poultryadvcostdecisions d
    WHERE  d.farmid = p_farmid AND d.status = 'Suggested'
      AND  d.sourcetype = p_sourcetype AND d.sourceid = p_sourceid AND d.sourcelineid = COALESCE(p_sourcelineid, 0);

    -- the new id is taken first so the superseded row can point at it in the
    -- same update that closes it (a closed row never changes again)
    v_id := nextval(pg_get_serial_sequence('public.poultryadvcostdecisions', 'decisionid'));

    IF COALESCE(p_approve, false) THEN
        SELECT d.decisionid INTO v_old FROM public.poultryadvcostdecisions d
        WHERE  d.farmid = p_farmid AND d.status = 'Approved'
          AND  d.sourcetype = p_sourcetype AND d.sourceid = p_sourceid AND d.sourcelineid = COALESCE(p_sourcelineid, 0);
        IF v_old IS NOT NULL THEN
            UPDATE public.poultryadvcostdecisions
            SET    status = 'Superseded', supersededby = p_by, supersededat = v_now, supersededbyid = v_id
            WHERE  decisionid = v_old;
        END IF;
    END IF;

    INSERT INTO public.poultryadvcostdecisions (
        decisionid, farmid, sourcetype, sourceid, sourcelineid, sourceamount, sourcedate, costcategory,
        decision, method, attribution, status, basis, reason, createdby, createdat, approvedby, approvedat)
    VALUES (v_id, p_farmid, p_sourcetype, p_sourceid, COALESCE(p_sourcelineid, 0), src.amount, src.sourcedate, src.costcategory,
            p_decision, COALESCE(NULLIF(p_method, ''), 'Manual'), COALESCE(NULLIF(p_attribution, ''), 'UserDefined'),
            CASE WHEN COALESCE(p_approve, false) THEN 'Approved' ELSE 'Suggested' END,
            p_basis, NULLIF(btrim(COALESCE(p_reason, '')), ''), p_by, v_now,
            CASE WHEN COALESCE(p_approve, false) THEN p_by END, CASE WHEN COALESCE(p_approve, false) THEN v_now END);

    INSERT INTO public.poultryadvcostallocationlines (decisionid, farmid, batchid, flockid, amount, pct, quantity, unit, measure)
    SELECT v_id, p_farmid, (x ->> 'batchId')::integer, NULLIF(x ->> 'flockId', '')::integer,
           ROUND((x ->> 'amount')::numeric, 2),
           NULLIF(x ->> 'pct', '')::numeric, NULLIF(x ->> 'quantity', '')::numeric,
           NULLIF(x ->> 'unit', ''), NULLIF(x ->> 'measure', '')::numeric
    FROM   jsonb_array_elements(v_lines) x
    WHERE  ROUND(COALESCE((x ->> 'amount')::numeric, 0), 2) <> 0;

    -- check now rather than at commit, so the caller gets the message
    PERFORM public.fnpoultryadvcost_checkdecision(v_id);

    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason, afterjson)
    SELECT p_farmid, 'Decision', v_id, CASE WHEN COALESCE(p_approve, false) THEN 'Approve' ELSE 'Suggest' END, p_by, d.reason,
           to_jsonb(d) || jsonb_build_object('lines', (SELECT jsonb_agg(to_jsonb(l)) FROM public.poultryadvcostallocationlines l WHERE l.decisionid = v_id),
                                             'supersedes', v_old)
    FROM   public.poultryadvcostdecisions d WHERE d.decisionid = v_id;
    RETURN v_id;
END;
$function$;

-- Approve or reject a pending suggestion as it stands.
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_decisionreview(
    p_farmid text, p_decisionid integer, p_approve boolean, p_reason text, p_by text)
RETURNS integer LANGUAGE plpgsql AS $function$
DECLARE
    d     record;
    src   record;
    v_old integer;
    v_now timestamp := now() AT TIME ZONE 'utc';
BEGIN
    SELECT * INTO d FROM public.poultryadvcostdecisions x WHERE x.decisionid = p_decisionid AND x.farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Suggestion not found.'; END IF;
    IF d.status <> 'Suggested' THEN RAISE EXCEPTION 'Only a pending suggestion can be approved or rejected.'; END IF;

    IF NOT COALESCE(p_approve, false) THEN
        UPDATE public.poultryadvcostdecisions SET status = 'Rejected', supersededby = p_by, supersededat = v_now,
               reason = COALESCE(NULLIF(btrim(COALESCE(p_reason, '')), ''), reason)
        WHERE  decisionid = p_decisionid;
        INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason)
        VALUES (p_farmid, 'Decision', p_decisionid, 'Reject', p_by, NULLIF(btrim(COALESCE(p_reason, '')), ''));
        RETURN p_decisionid;
    END IF;

    -- the source must still be what the suggestion was made for
    SELECT s.* INTO src FROM public.fnpoultryadvcost_source(p_farmid, d.sourcetype, d.sourceid, d.sourcelineid) s;
    IF NOT FOUND OR src.amount <> d.sourceamount THEN
        RAISE EXCEPTION 'The cost changed after this suggestion was made. Make a new suggestion.';
    END IF;

    SELECT x.decisionid INTO v_old FROM public.poultryadvcostdecisions x
    WHERE  x.farmid = p_farmid AND x.status = 'Approved'
      AND  x.sourcetype = d.sourcetype AND x.sourceid = d.sourceid AND x.sourcelineid = d.sourcelineid;
    IF v_old IS NOT NULL THEN
        UPDATE public.poultryadvcostdecisions SET status = 'Superseded', supersededby = p_by, supersededat = v_now,
               supersededbyid = p_decisionid
        WHERE  decisionid = v_old;
    END IF;

    UPDATE public.poultryadvcostdecisions SET status = 'Approved', approvedby = p_by, approvedat = v_now
    WHERE  decisionid = p_decisionid;
    PERFORM public.fnpoultryadvcost_checkdecision(p_decisionid);

    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason, afterjson)
    VALUES (p_farmid, 'Decision', p_decisionid, 'Approve', p_by, NULLIF(btrim(COALESCE(p_reason, '')), ''),
            jsonb_build_object('supersedes', v_old));
    RETURN p_decisionid;
END;
$function$;

-- Reopen: close an approved decision without a replacement; the cost goes back
-- to its direct attribution or to Unallocated.
CREATE OR REPLACE FUNCTION public.sppoultryadvcost_decisionreopen(p_farmid text, p_decisionid integer, p_reason text, p_by text)
RETURNS void LANGUAGE plpgsql AS $function$
BEGIN
    IF btrim(COALESCE(p_reason, '')) = '' THEN RAISE EXCEPTION 'Give a reason for reopening this allocation.'; END IF;
    UPDATE public.poultryadvcostdecisions SET status = 'Superseded', supersededby = p_by, supersededat = now() AT TIME ZONE 'utc'
    WHERE  decisionid = p_decisionid AND farmid = p_farmid AND status = 'Approved';
    IF NOT FOUND THEN RAISE EXCEPTION 'Approved allocation not found.'; END IF;
    INSERT INTO public.poultryadvcostaudit (farmid, kind, refid, action, changedby, reason)
    VALUES (p_farmid, 'Decision', p_decisionid, 'Reopen', p_by, btrim(p_reason));
END;
$function$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_decisionjson(p_farmid text, p_decisionid integer)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT to_jsonb(d) || jsonb_build_object(
        'lines', COALESCE((SELECT jsonb_agg(to_jsonb(l) || jsonb_build_object('batchCode', b.batchcode, 'flockName', f.name)
                                            ORDER BY l.allocationlineid)
                           FROM public.poultryadvcostallocationlines l
                           LEFT JOIN public.mainflockbatch b ON b.batchid = l.batchid AND b.farmid = p_farmid
                           LEFT JOIN public.flock f ON f.flockid = l.flockid AND f.farmid = p_farmid
                           WHERE l.decisionid = d.decisionid), '[]'::jsonb),
        'history', COALESCE((SELECT jsonb_agg(jsonb_build_object('decisionId', h.decisionid, 'status', h.status,
                                                                 'decision', h.decision, 'method', h.method,
                                                                 'createdBy', h.createdby, 'createdAt', h.createdat,
                                                                 'approvedBy', h.approvedby, 'approvedAt', h.approvedat,
                                                                 'supersededBy', h.supersededby, 'supersededAt', h.supersededat,
                                                                 'reason', h.reason) ORDER BY h.createdat DESC)
                             FROM public.poultryadvcostdecisions h
                             WHERE h.farmid = p_farmid AND h.sourcetype = d.sourcetype
                               AND h.sourceid = d.sourceid AND h.sourcelineid = d.sourcelineid), '[]'::jsonb))
    FROM public.poultryadvcostdecisions d
    WHERE d.farmid = p_farmid AND d.decisionid = p_decisionid;
$$;

CREATE OR REPLACE FUNCTION public.sppoultryadvcost_auditlist(p_farmid text)
RETURNS jsonb LANGUAGE sql STABLE AS $$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
               'auditId', a.auditid, 'kind', a.kind, 'refId', a.refid, 'action', a.action, 'reason', a.reason,
               'changedBy', a.changedby, 'changedAt', a.changedat, 'before', a.beforejson, 'after', a.afterjson)
           ORDER BY a.changedat DESC), '[]'::jsonb)
    FROM (SELECT * FROM public.poultryadvcostaudit WHERE farmid = p_farmid ORDER BY changedat DESC LIMIT 300) a;
$$;

-- =============================================================================
-- Permissions
--   view    <- poultry.reports.view            (who already reads the P&L)
--   create  <- poultry.financial-settings.edit (making allocations)
--   edit    <- poultry.financial-settings.edit
--   approve <- poultry.financial-settings.edit (approving / reopening)
-- Switching the feature on and changing its policies is also owner / admin
-- only at the API ([SetupAdminOnly]).
-- =============================================================================
DO $iam$
DECLARE
    v_keys integer := 0; v_roles integer := 0; v_users integer := 0;
BEGIN
    IF to_regclass('public.iampermissions') IS NULL THEN
        RAISE NOTICE '509: iampermissions not present, skipping catalog seed.';
        RETURN;
    END IF;

    INSERT INTO iampermissions (permissionkey, module, resource, action, permissiongroup, resourcelabel,
                                description, companytype, isdangerous, sortorder)
    SELECT 'poultry.advanced-costing.' || a.action, 'poultry', 'advanced-costing', a.action, 'Finance',
           'Advanced Flock Costing',
           'Management analysis of flock establishment cost, batch cost per egg / crate and batch profitability. '
           || 'Never changes the Profit & Loss, cash or stock. Approve covers approving and reopening allocations.',
           'Poultry', a.action = 'approve', 89
    FROM (VALUES ('view'), ('create'), ('edit'), ('approve')) AS a(action)
    ON CONFLICT (permissionkey) DO NOTHING;
    GET DIAGNOSTICS v_keys = ROW_COUNT;

    IF to_regclass('public.iamrolepermissions') IS NOT NULL THEN
        INSERT INTO iamrolepermissions (roleid, permissionkey)
        SELECT rp.roleid, m.new_key
        FROM   iamrolepermissions rp
        JOIN   (VALUES ('poultry.reports.view',            'poultry.advanced-costing.view'),
                       ('poultry.financial-settings.edit', 'poultry.advanced-costing.create'),
                       ('poultry.financial-settings.edit', 'poultry.advanced-costing.edit'),
                       ('poultry.financial-settings.edit', 'poultry.advanced-costing.approve')) AS m(old_key, new_key)
               ON m.old_key = rp.permissionkey
        WHERE  EXISTS (SELECT 1 FROM iampermissions p WHERE p.permissionkey = m.new_key)
        ON CONFLICT (roleid, permissionkey) DO NOTHING;
        GET DIAGNOSTICS v_roles = ROW_COUNT;
    END IF;

    IF to_regclass('public.iamuserpermissions') IS NOT NULL THEN
        INSERT INTO iamuserpermissions (userid, farmid, permissionkey, effect, reason, grantedby, grantedat)
        SELECT up.userid, up.farmid, m.new_key, up.effect,
               'Carried over from ' || up.permissionkey || ' by migration 509', up.grantedby, (now() at time zone 'utc')
        FROM   iamuserpermissions up
        JOIN   (VALUES ('poultry.reports.view',            'poultry.advanced-costing.view'),
                       ('poultry.financial-settings.edit', 'poultry.advanced-costing.create'),
                       ('poultry.financial-settings.edit', 'poultry.advanced-costing.edit'),
                       ('poultry.financial-settings.edit', 'poultry.advanced-costing.approve')) AS m(old_key, new_key)
               ON m.old_key = up.permissionkey
        WHERE  EXISTS (SELECT 1 FROM iampermissions p WHERE p.permissionkey = m.new_key)
          AND  (up.expiresat IS NULL OR up.expiresat > (now() at time zone 'utc'))
        ON CONFLICT (userid, farmid, permissionkey) DO NOTHING;
        GET DIAGNOSTICS v_users = ROW_COUNT;
    END IF;

    RAISE NOTICE '509: % catalog key(s), % role grant(s), % user grant(s) added.', v_keys, v_roles, v_users;
END
$iam$;

COMMIT;
