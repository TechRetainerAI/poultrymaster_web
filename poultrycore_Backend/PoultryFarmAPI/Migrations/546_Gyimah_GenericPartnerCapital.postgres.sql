-- =============================================================================
-- 546_Gyimah_GenericPartnerCapital.postgres.sql
--
-- Partnership & Capital, part 2 of 5 (needs 545).
--
-- ONE FINANCIAL RECORD. A partner's money in or out IS an Owner Money row
-- (genericownercontributiondraws) carrying partnerid + partnermovement:
--     Contribution        entrytype Contribution  -> capital  +
--     CapitalWithdrawal   entrytype Draw          -> capital  -
--     ProfitDistribution  entrytype Draw          -> current  -   (pays allocated profit)
--     Drawing             entrytype Draw          -> current  -   (advance against future profit)
--     Settlement          entrytype Draw          -> capital  -   (exit / retirement pay-out)
--     LoanToPartner       entrytype Draw          -> loan     +   (company lends the partner; NOT capital)
--     LoanRepayment       entrytype Contribution  -> loan     -   (partner repays that loan)
-- (548 adds the loan register; the loan account never mixes with capital.)
-- entrytype stays Contribution / Draw, so Cash Flow, Financial Activity, P&L
-- (owner section, excluded from profit) and project cash read these rows
-- exactly as before. Nothing is copied.
--
-- Partner money is Draft -> Approved. A Draft has status 'Draft' and NO cash
-- row; every existing reader filters status = 'Posted' (checked on dev
-- 2026-12-02: fngenericpnl_lines, spgenericcashflow_rows), so a draft moves
-- nothing. Approving posts the cash through fngenericcash_move with the
-- overdraft check, under the same sourcetype (GenericOwner<entrytype>) as
-- spgenericownerentry_record. Owner Money WITHOUT a partner is unchanged:
-- spgenericownerentry_record is not touched.
--
-- Also: opening balances (non-cash, with a cutoff that stops double counting),
-- authorised adjustments and partner-to-partner transfers (non-cash),
-- historical linking of old Owner Money rows (no repost), the derived partner
-- ledger fngenericpartner_entries, balances, statement, and agreement approval
-- (Contribution ratios frozen at approval).
--
-- Allocation tables are created here (functions in 547) so the ledger
-- function can read them.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Owner Money carries the partner
-- ---------------------------------------------------------------------------
ALTER TABLE genericownercontributiondraws
    ADD COLUMN IF NOT EXISTS partnerid          integer   NULL REFERENCES genericpartners (genericpartnerid),
    ADD COLUMN IF NOT EXISTS partnermovement    text      NULL,
    ADD COLUMN IF NOT EXISTS distributionlineid integer   NULL,
    ADD COLUMN IF NOT EXISTS approvedby         text      NULL,
    ADD COLUMN IF NOT EXISTS approvedat         timestamp NULL,
    ADD COLUMN IF NOT EXISTS cancelledby        text      NULL,
    ADD COLUMN IF NOT EXISTS cancelledat        timestamp NULL,
    ADD COLUMN IF NOT EXISTS cancelreason       text      NULL,
    ADD COLUMN IF NOT EXISTS excessreason       text      NULL,
    ADD COLUMN IF NOT EXISTS partnerloanid      integer   NULL;

DO $c$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericownerentry_partnermovement') THEN
        ALTER TABLE genericownercontributiondraws ADD CONSTRAINT ck_genericownerentry_partnermovement CHECK (
            partnermovement IS NULL
            OR (entrytype = 'Contribution' AND partnermovement IN ('Contribution', 'LoanRepayment'))
            OR (entrytype = 'Draw' AND partnermovement IN ('CapitalWithdrawal', 'ProfitDistribution', 'Drawing', 'Settlement', 'LoanToPartner')));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_genericownerentry_partnerpair') THEN
        ALTER TABLE genericownercontributiondraws ADD CONSTRAINT ck_genericownerentry_partnerpair
            CHECK ((partnerid IS NULL) = (partnermovement IS NULL));
    END IF;
END
$c$;
CREATE INDEX IF NOT EXISTS ix_genericownerentries_partner
    ON genericownercontributiondraws (farmid, partnerid) WHERE partnerid IS NOT NULL;

-- Lists show the partner and the draft/cancel state. Same columns as 301 plus
-- the partner ones at the end (C# reads by name).
DROP FUNCTION IF EXISTS public.spgenericownerentry_getall(text, text, date, date);
CREATE FUNCTION public.spgenericownerentry_getall(p_farmid text, p_entrytype text DEFAULT NULL, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
 RETURNS TABLE(genericownerentryid integer, entrydate timestamp, entrytype text, amount numeric,
               genericcashaccountid integer, cashaccountname text, paymentmethod text, ownername text,
               referenceno text, notes text, status text, createdby text, reversedby text,
               reversedat timestamp, reversalreason text, createdat timestamp,
               partnerid integer, partnername text, partnercode text, partnermovement text,
               approvedby text, approvedat timestamp, distributionlineid integer)
 LANGUAGE sql STABLE AS $function$
    SELECT o.genericownerentryid, o.entrydate, o.entrytype, o.amount,
           o.genericcashaccountid, a.accountname::text, o.paymentmethod,
           o.ownername, o.referenceno, o.notes, o.status, o.createdby,
           o.reversedby, o.reversedat, o.reversalreason, o.createdat,
           o.partnerid, p.name, p.partnercode, o.partnermovement, o.approvedby, o.approvedat, o.distributionlineid
    FROM   genericownercontributiondraws o
    LEFT   JOIN genericcashaccounts a ON a.genericcashaccountid = o.genericcashaccountid
    LEFT   JOIN genericpartners p ON p.genericpartnerid = o.partnerid
    WHERE  o.farmid = p_farmid
      AND  (p_entrytype IS NULL OR p_entrytype = 'All' OR o.entrytype = p_entrytype)
      AND  (p_from IS NULL OR o.entrydate::date >= p_from)
      AND  (p_to   IS NULL OR o.entrydate::date <= p_to)
    ORDER  BY o.entrydate DESC, o.genericownerentryid DESC;
$function$;

-- Reverse: the live 249 body plus (a) a Draft/Cancelled entry is refused --
-- it never moved cash -- and (b) a partner entry is written to the partner
-- audit log. Cash effect identical to before.
CREATE OR REPLACE FUNCTION public.spgenericownerentry_reverse(p_farmid text, p_entryid integer, p_reason text DEFAULT NULL::text, p_reversedby text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_now     timestamp := (now() at time zone 'utc');
    v_status  text;
    v_type    text;
    v_amount  numeric(14,2);
    v_account integer;
    v_cashbal numeric(14,2);
    v_signed  numeric(14,2);
    v_partner integer;
    v_move    text;
BEGIN
    SELECT o.status, o.entrytype, o.amount, o.genericcashaccountid, o.partnerid, o.partnermovement
      INTO v_status, v_type, v_amount, v_account, v_partner, v_move
    FROM   genericownercontributiondraws o
    WHERE  o.genericownerentryid = p_entryid AND o.farmid = p_farmid
    FOR UPDATE;

    IF v_amount IS NULL THEN
        RAISE EXCEPTION 'Entry not found for this company.';
    END IF;
    IF COALESCE(v_status, '') <> 'Posted' THEN
        RAISE EXCEPTION 'Only a posted entry can be reversed (this one is %).%', v_status,
            CASE WHEN v_status = 'Draft' THEN ' A draft never moved money -- cancel it instead.' ELSE '' END;
    END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN
        RAISE EXCEPTION 'A reason is required to reverse an entry.';
    END IF;

    v_signed := CASE WHEN v_type = 'Contribution' THEN -v_amount ELSE v_amount END;

    IF v_account IS NOT NULL THEN
        SELECT COALESCE(currentbalance, 0) INTO v_cashbal
        FROM   genericcashaccounts
        WHERE  genericcashaccountid = v_account AND farmid = p_farmid;

        INSERT INTO genericcashtransactions
            (farmid, genericcashaccountid, transactiondate, transactiontype,
             sourcetype, sourceid, amount, balanceaftertransaction, description,
             createdby, approvedby, approvedat)
        VALUES
            (p_farmid, v_account, v_now,
             CASE WHEN v_type = 'Contribution' THEN 'CashOut' ELSE 'CashIn' END,
             'GenericOwner' || v_type, p_entryid, v_signed, v_cashbal + v_signed,
             'Reversal of owner ' || lower(v_type) || ' #' || p_entryid::text,
             p_reversedby, p_reversedby, v_now);

        UPDATE genericcashaccounts
        SET    currentbalance = v_cashbal + v_signed, updatedat = v_now
        WHERE  genericcashaccountid = v_account AND farmid = p_farmid;
    END IF;

    UPDATE genericownercontributiondraws
    SET    status = 'Reversed', reversedby = p_reversedby, reversedat = v_now,
           reversalreason = p_reason
    WHERE  genericownerentryid = p_entryid AND farmid = p_farmid;

    IF v_partner IS NOT NULL THEN
        PERFORM fngenericpartner_audit(p_farmid, 'MovementReversed', 'Movement', p_entryid, v_partner, NULL,
            jsonb_build_object('status', 'Posted', 'movement', v_move, 'amount', v_amount),
            jsonb_build_object('status', 'Reversed'), p_reason, p_reversedby, 'OwnerEntry:' || p_entryid);
    END IF;

    RETURN p_entryid;
END;
$function$;

-- ---------------------------------------------------------------------------
-- 2. Opening balances, adjustments, link history (non-cash)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartneropeningbalances (
    genericpartneropeningbalanceid serial PRIMARY KEY,
    farmid           text          NOT NULL,
    genericpartnerid integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    genericprojectid integer       NULL REFERENCES genericprojects (genericprojectid),   -- NULL = General
    cutoffdate       date          NOT NULL,
    capitalamount    numeric(18,2) NOT NULL DEFAULT 0,        -- net capital at the cutoff
    currentamount    numeric(18,2) NOT NULL DEFAULT 0,        -- undistributed profit (negative = drawn ahead)
    notes            text          NULL,
    status           text          NOT NULL DEFAULT 'Approved' CHECK (status IN ('Approved', 'Reversed')),
    createdby        text          NULL,
    createdat        timestamp     NOT NULL DEFAULT (now() at time zone 'utc'),
    reversedby       text          NULL,
    reversedat       timestamp     NULL,
    reversalreason   text          NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartneropening_active
    ON genericpartneropeningbalances (farmid, genericpartnerid, COALESCE(genericprojectid, 0)) WHERE status = 'Approved';

CREATE TABLE IF NOT EXISTS genericpartneradjustments (
    genericpartneradjustmentid serial PRIMARY KEY,
    farmid           text          NOT NULL,
    kind             text          NOT NULL CHECK (kind IN ('Adjustment', 'Transfer')),
    account          text          NOT NULL DEFAULT 'Capital' CHECK (account IN ('Capital', 'Current')),
    genericpartnerid integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    topartnerid      integer       NULL REFERENCES genericpartners (genericpartnerid),   -- Transfer only
    genericprojectid integer       NULL REFERENCES genericprojects (genericprojectid),
    amount           numeric(18,2) NOT NULL,                  -- Adjustment: signed. Transfer: > 0, moves from partner to topartner
    adjdate          date          NOT NULL,
    reason           text          NOT NULL,
    status           text          NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Reversed', 'Cancelled')),
    createdby        text          NULL,
    createdat        timestamp     NOT NULL DEFAULT (now() at time zone 'utc'),
    approvedby       text          NULL,
    approvedat       timestamp     NULL,
    reversedby       text          NULL,
    reversedat       timestamp     NULL,
    reversalreason   text          NULL,
    CHECK (amount <> 0),
    CHECK ((kind = 'Transfer') = (topartnerid IS NOT NULL)),
    CHECK (kind <> 'Transfer' OR (amount > 0 AND topartnerid <> genericpartnerid))
);
CREATE INDEX IF NOT EXISTS ix_genericpartneradjustments_farm ON genericpartneradjustments (farmid, status);

CREATE TABLE IF NOT EXISTS genericpartnerlinkhistory (
    genericpartnerlinkhistoryid serial PRIMARY KEY,
    farmid          text      NOT NULL,
    ownerentryid    integer   NOT NULL,
    oldpartnerid    integer   NULL,
    newpartnerid    integer   NULL,
    oldmovement     text      NULL,
    newmovement     text      NULL,
    reason          text      NULL,
    linkedby        text      NULL,
    linkedat        timestamp NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerlinkhistory_entry ON genericpartnerlinkhistory (farmid, ownerentryid);

-- ---------------------------------------------------------------------------
-- 3. Allocation tables (functions in 547)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartnerallocations (
    genericpartnerallocationid serial PRIMARY KEY,
    farmid           text          NOT NULL,
    allocationnumber text          NOT NULL,                -- ALC-0001
    kind             text          NOT NULL DEFAULT 'Period'
                                   CHECK (kind IN ('Period', 'Adjustment', 'RetainedRelease')),
    scope            text          NOT NULL CHECK (scope IN ('Company', 'Project')),
    genericprojectid integer       NULL REFERENCES genericprojects (genericprojectid),
    periodfrom       date          NOT NULL,
    periodto         date          NOT NULL,
    adjustsid        integer       NULL REFERENCES genericpartnerallocations (genericpartnerallocationid),
    recognised       numeric(18,2) NOT NULL DEFAULT 0,      -- result of the days NOT already allocated
    alreadyallocated numeric(18,2) NOT NULL DEFAULT 0,      -- result of days in the range already covered (shown, not allocated)
    retained         numeric(18,2) NOT NULL DEFAULT 0,      -- kept in the company, unallocated
    allocated        numeric(18,2) NOT NULL DEFAULT 0,      -- net to partners (profit - loss)
    previewhash      text          NULL,
    calc             jsonb         NULL,                    -- full working, frozen at approval
    requestkey       text          NULL,                    -- idempotency key from the browser
    status           text          NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Reversed', 'Cancelled')),
    notes            text          NULL,
    createdby        text          NULL,
    createdat        timestamp     NOT NULL DEFAULT (now() at time zone 'utc'),
    approvedby       text          NULL,
    approvedat       timestamp     NULL,
    reversedby       text          NULL,
    reversedat       timestamp     NULL,
    reversalreason   text          NULL,
    CHECK ((scope = 'Project') = (genericprojectid IS NOT NULL)),
    CHECK (periodto >= periodfrom),
    CHECK (retained >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerallocations_number ON genericpartnerallocations (farmid, lower(allocationnumber));
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartnerallocations_request ON genericpartnerallocations (farmid, requestkey) WHERE requestkey IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_genericpartnerallocations_farm ON genericpartnerallocations (farmid, status, periodfrom, periodto);

-- One group = one slice (a project, or General) under one agreement.
CREATE TABLE IF NOT EXISTS genericpartnerallocationgroups (
    genericpartnerallocationgroupid serial PRIMARY KEY,
    farmid                     text          NOT NULL,
    genericpartnerallocationid integer       NOT NULL REFERENCES genericpartnerallocations (genericpartnerallocationid),
    genericprojectid           integer       NULL,          -- NULL = General
    genericpartneragreementid  integer       NULL REFERENCES genericpartneragreements (genericpartneragreementid),
    fromday                    date          NOT NULL,
    today                      date          NOT NULL,
    result                     numeric(18,2) NOT NULL,      -- profit (+) or loss (-) of the slice for those days
    retained                   numeric(18,2) NOT NULL DEFAULT 0,
    allocated                  numeric(18,2) NOT NULL,      -- result - retained
    basis                      text          NOT NULL CHECK (basis IN ('Profit', 'Loss')),
    ratios                     jsonb         NOT NULL       -- frozen [{partnerId, units, share}]
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerallocationgroups_alloc ON genericpartnerallocationgroups (genericpartnerallocationid);

CREATE TABLE IF NOT EXISTS genericpartnerallocationlines (
    genericpartnerallocationlineid  serial PRIMARY KEY,
    farmid                          text          NOT NULL,
    genericpartnerallocationid      integer       NOT NULL REFERENCES genericpartnerallocations (genericpartnerallocationid),
    genericpartnerallocationgroupid integer       NOT NULL REFERENCES genericpartnerallocationgroups (genericpartnerallocationgroupid),
    genericpartnerid                integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    genericprojectid                integer       NULL,
    share                           numeric(20,12) NOT NULL,
    amount                          numeric(18,2) NOT NULL,   -- + profit, - loss
    UNIQUE (genericpartnerallocationgroupid, genericpartnerid)
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerallocationlines_partner ON genericpartnerallocationlines (farmid, genericpartnerid);

-- Which days of which slice an approved allocation has used up. slice:
-- 'ALL' (company run: every slice not already covered), 'G' (General),
-- 'P:<id>' (one project).
CREATE TABLE IF NOT EXISTS genericpartnerallocationcover (
    genericpartnerallocationcoverid serial PRIMARY KEY,
    farmid                     text    NOT NULL,
    genericpartnerallocationid integer NOT NULL REFERENCES genericpartnerallocations (genericpartnerallocationid),
    slice                      text    NOT NULL,
    fromday                    date    NOT NULL,
    today                      date    NOT NULL,
    active                     boolean NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerallocationcover_farm ON genericpartnerallocationcover (farmid, slice) WHERE active;

-- ---------------------------------------------------------------------------
-- 4. Helpers
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpartner_movementaccount(p_movement text)
 RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE WHEN p_movement IN ('ProfitDistribution', 'Drawing') THEN 'Current'
                WHEN p_movement IN ('LoanToPartner', 'LoanRepayment') THEN 'Loan' ELSE 'Capital' END;
$f$;

-- The partner an Owner Money row belongs to (NULL = ordinary owner money).
-- The Owner Money API asks this before a reversal, so reversing a partner's
-- money also needs the partner-capital reverse permission.
CREATE OR REPLACE FUNCTION public.fngenericpartner_ownerentrypartner(p_farmid text, p_entryid integer)
 RETURNS integer LANGUAGE sql STABLE AS $f$
    SELECT partnerid FROM genericownercontributiondraws WHERE genericownerentryid = p_entryid AND farmid = p_farmid;
$f$;

-- Latest opening-balance cutoff for a partner. Owner Money on or before it is
-- already inside the opening balance, so it may not also be linked/recorded.
CREATE OR REPLACE FUNCTION public.fngenericpartner_cutoff(p_farmid text, p_partnerid integer)
 RETURNS date LANGUAGE sql STABLE AS $f$
    SELECT max(cutoffdate) FROM genericpartneropeningbalances
    WHERE farmid = p_farmid AND genericpartnerid = p_partnerid AND status = 'Approved';
$f$;

-- ---------------------------------------------------------------------------
-- 5. The partner ledger: every row that changes a partner account, derived.
--    amount: + increases the account, - decreases it.
--    projectid NULL = General company activity. Owner Money rows are split by
--    their project shares (same keyshares + cent rounding as the project
--    engine 484; General takes the remainder). status: Posted rows count;
--    Pending rows (drafts) are returned for display only.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fngenericpartner_entries(p_farmid text)
 RETURNS TABLE(partnerid integer, projectid integer, day date, kind text, account text,
               sourcetype text, sourceid integer, ref text, description text, amount numeric,
               posted boolean, createdat timestamp)
 LANGUAGE sql STABLE AS $f$
    WITH oe AS (
        SELECT o.* FROM genericownercontributiondraws o
        WHERE o.farmid = p_farmid AND o.partnerid IS NOT NULL AND o.status IN ('Posted', 'Draft')
    ), ks AS (
        SELECT k.keyid, k.projectid, k.share FROM fngenericproject_keyshares(p_farmid) k
        WHERE k.keytype = 'OwnerEntry' AND k.keyid IN (SELECT genericownerentryid FROM oe)
    ), oe_signed AS (
        SELECT o.*, CASE WHEN o.entrytype = 'Contribution' THEN o.amount ELSE -o.amount END AS signed
        FROM oe o
    ), oe_parts AS (
        SELECT o.genericownerentryid, k.projectid, round(o.signed * k.share, 2) AS amount
        FROM oe_signed o JOIN ks k ON k.keyid = o.genericownerentryid
    ), oe_split AS (
        SELECT p.genericownerentryid, p.projectid, p.amount FROM oe_parts p WHERE p.amount <> 0
        UNION ALL
        SELECT o.genericownerentryid, NULL::int,
               o.signed - COALESCE((SELECT sum(p.amount) FROM oe_parts p WHERE p.genericownerentryid = o.genericownerentryid), 0)
        FROM oe_signed o
    )
    SELECT o.partnerid, s.projectid, o.entrydate::date, o.partnermovement,
           fngenericpartner_movementaccount(o.partnermovement),
           'OwnerEntry', o.genericownerentryid,
           COALESCE(NULLIF(o.referenceno, ''), 'OM-' || o.genericownerentryid),
           COALESCE(NULLIF(o.notes, ''), CASE o.partnermovement
                WHEN 'Contribution' THEN 'Capital contribution' WHEN 'CapitalWithdrawal' THEN 'Capital withdrawal'
                WHEN 'ProfitDistribution' THEN 'Profit distribution' WHEN 'Drawing' THEN 'Drawing (advance)'
                WHEN 'LoanToPartner' THEN 'Loan to partner' WHEN 'LoanRepayment' THEN 'Loan repaid by partner'
                ELSE 'Settlement payment' END),
           -- Loan rows: + = partner owes the company more (receivable), - = repaid.
           CASE WHEN o.partnermovement IN ('LoanToPartner', 'LoanRepayment') THEN -s.amount ELSE s.amount END,
           o.status = 'Posted', o.createdat
    FROM oe_split s JOIN oe o ON o.genericownerentryid = s.genericownerentryid
    WHERE s.amount <> 0
    UNION ALL
    SELECT b.genericpartnerid, b.genericprojectid, b.cutoffdate, 'Opening', v.account,
           'OpeningBalance', b.genericpartneropeningbalanceid, 'OPEN-' || b.genericpartneropeningbalanceid,
           COALESCE(b.notes, 'Opening balance at ' || to_char(b.cutoffdate, 'DD Mon YYYY')) || ' (' || lower(v.account) || ')',
           v.amount, TRUE, b.createdat
    FROM genericpartneropeningbalances b
    CROSS JOIN LATERAL (VALUES ('Capital', b.capitalamount), ('Current', b.currentamount)) v(account, amount)
    WHERE b.farmid = p_farmid AND b.status = 'Approved' AND v.amount <> 0
    UNION ALL
    SELECT l.genericpartnerid, l.genericprojectid, a.periodto,
           CASE WHEN l.amount >= 0 THEN 'ProfitAllocation' ELSE 'LossAllocation' END, 'Current',
           'Allocation', a.genericpartnerallocationid, a.allocationnumber,
           CASE a.kind WHEN 'Adjustment' THEN 'Allocation correction' WHEN 'RetainedRelease' THEN 'Retained profit released'
                ELSE CASE WHEN l.amount >= 0 THEN 'Approved profit allocation' ELSE 'Approved loss allocation' END END
             || ' ' || to_char(a.periodfrom, 'DD Mon YYYY') || ' – ' || to_char(a.periodto, 'DD Mon YYYY'),
           l.amount, a.status = 'Approved', a.createdat
    FROM genericpartnerallocationlines l
    JOIN genericpartnerallocations a ON a.genericpartnerallocationid = l.genericpartnerallocationid
    WHERE a.farmid = p_farmid AND a.status IN ('Approved', 'Draft') AND l.amount <> 0
    UNION ALL
    SELECT x.genericpartnerid, x.genericprojectid, x.adjdate, x.kind, x.account,
           'Adjustment', x.genericpartneradjustmentid, 'ADJ-' || x.genericpartneradjustmentid,
           CASE WHEN x.kind = 'Transfer' THEN 'Transfer to ' || tp.name || ': ' ELSE 'Adjustment: ' END || x.reason,
           CASE WHEN x.kind = 'Transfer' THEN -x.amount ELSE x.amount END, x.status = 'Approved', x.createdat
    FROM genericpartneradjustments x LEFT JOIN genericpartners tp ON tp.genericpartnerid = x.topartnerid
    WHERE x.farmid = p_farmid AND x.status IN ('Approved', 'Draft')
    UNION ALL
    SELECT x.topartnerid, x.genericprojectid, x.adjdate, 'Transfer', x.account,
           'Adjustment', x.genericpartneradjustmentid, 'ADJ-' || x.genericpartneradjustmentid,
           'Transfer from ' || fp.name || ': ' || x.reason, x.amount, x.status = 'Approved', x.createdat
    FROM genericpartneradjustments x JOIN genericpartners fp ON fp.genericpartnerid = x.genericpartnerid
    WHERE x.farmid = p_farmid AND x.kind = 'Transfer' AND x.status IN ('Approved', 'Draft');
$f$;

-- Scope filter used by every reader: 'all' | 'general' | 'project' (+ id).
CREATE OR REPLACE FUNCTION public.fngenericpartner_inscope(p_scope text, p_projectid integer, p_rowproject integer)
 RETURNS boolean LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE COALESCE(p_scope, 'all')
        WHEN 'all' THEN TRUE
        WHEN 'general' THEN p_rowproject IS NULL
        WHEN 'project' THEN p_rowproject = p_projectid
        ELSE FALSE END;
$f$;

-- Per-partner position (posted rows only) as at p_asof, in a scope.
CREATE OR REPLACE FUNCTION public.fngenericpartner_positions(p_farmid text, p_scope text, p_projectid integer, p_asof date)
 RETURNS TABLE(partnerid integer, openingcapital numeric, openingcurrent numeric, contributed numeric,
               capitalwithdrawn numeric, profitallocated numeric, lossallocated numeric, distributed numeric,
               drawings numeric, settlements numeric, capitaladjust numeric, currentadjust numeric,
               capitalbalance numeric, currentbalance numeric, balance numeric)
 LANGUAGE sql STABLE AS $f$
    WITH e AS (
        SELECT * FROM fngenericpartner_entries(p_farmid) e
        WHERE e.posted AND (p_asof IS NULL OR e.day <= p_asof)
          AND fngenericpartner_inscope(p_scope, p_projectid, e.projectid)
    )
    SELECT p.genericpartnerid,
        COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Opening' AND e.account = 'Capital'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Opening' AND e.account = 'Current'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'Contribution'), 0),
        COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'CapitalWithdrawal'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.kind = 'ProfitAllocation'), 0),
        COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'LossAllocation'), 0),
        COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'ProfitDistribution'), 0),
        COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'Drawing'), 0),
        COALESCE(-sum(e.amount) FILTER (WHERE e.kind = 'Settlement'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.kind IN ('Adjustment', 'Transfer') AND e.account = 'Capital'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.kind IN ('Adjustment', 'Transfer') AND e.account = 'Current'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.account = 'Capital'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.account = 'Current'), 0),
        COALESCE(sum(e.amount) FILTER (WHERE e.account IN ('Capital', 'Current')), 0)
    FROM genericpartners p LEFT JOIN e ON e.partnerid = p.genericpartnerid
    WHERE p.farmid = p_farmid
    GROUP BY p.genericpartnerid;
$f$;

-- ---------------------------------------------------------------------------
-- 6. Recording partner money (Draft -> Approved)
-- ---------------------------------------------------------------------------
-- What the movement would do, for the form's warnings. Never refuses.
CREATE OR REPLACE FUNCTION public.spgenericpartner_checkmovement(
    p_farmid text, p_partnerid integer, p_movement text, p_amount numeric, p_cashaccountid integer,
    p_excludeentryid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE
    v_pos record;
    v_cash numeric; v_neg boolean;
    v_pending numeric;
    v_limit numeric;
    v_warn jsonb := '[]'::jsonb;
    v_excess boolean := FALSE;
BEGIN
    SELECT * INTO v_pos FROM fngenericpartner_positions(p_farmid, 'all', NULL, NULL) WHERE partnerid = p_partnerid;
    SELECT currentbalance, allownegativebalance INTO v_cash, v_neg FROM genericcashaccounts
    WHERE genericcashaccountid = p_cashaccountid AND farmid = p_farmid;
    SELECT COALESCE(sum(amount), 0) INTO v_pending FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND partnerid = p_partnerid AND status = 'Draft' AND entrytype = 'Draw'
      AND genericownerentryid IS DISTINCT FROM p_excludeentryid;

    v_limit := CASE p_movement
        WHEN 'CapitalWithdrawal' THEN COALESCE(v_pos.capitalbalance, 0)
        WHEN 'ProfitDistribution' THEN COALESCE(v_pos.currentbalance, 0)
        WHEN 'Drawing' THEN COALESCE(v_pos.currentbalance, 0)
        WHEN 'Settlement' THEN COALESCE(v_pos.balance, 0)
        ELSE NULL END;

    IF v_limit IS NOT NULL AND p_amount > v_limit THEN
        v_excess := TRUE;
        v_warn := v_warn || jsonb_build_object('code', 'exceeds-entitlement', 'message',
            format('This is %s more than the partner''s %s (%s). It needs approval with a reason, and the account will show a negative balance.',
                   to_char(p_amount - GREATEST(v_limit, 0), 'FM999,999,999,990.00'),
                   CASE p_movement WHEN 'CapitalWithdrawal' THEN 'capital balance'
                                   WHEN 'Settlement' THEN 'account balance' ELSE 'undistributed profit' END,
                   to_char(v_limit, 'FM999,999,999,990.00')));
    END IF;
    IF p_movement <> 'Contribution' AND v_cash IS NOT NULL AND v_cash - p_amount < 0 THEN
        v_warn := v_warn || jsonb_build_object('code', CASE WHEN v_neg THEN 'cash-negative' ELSE 'cash-short' END,
            'message', CASE WHEN v_neg THEN 'The cash account will go below zero (allowed for this account).'
                            ELSE format('The cash account only has %s. Approval will be refused.', to_char(v_cash, 'FM999,999,999,990.00')) END);
    END IF;
    IF v_pending > 0 AND p_movement <> 'Contribution' THEN
        v_warn := v_warn || jsonb_build_object('code', 'pending', 'message',
            format('%s of draft payments to this partner are waiting for approval.', to_char(v_pending, 'FM999,999,999,990.00')));
    END IF;

    RETURN jsonb_build_object('excess', v_excess, 'limit', v_limit, 'cashBalance', v_cash,
        'allowNegative', v_neg, 'pendingOut', v_pending,
        'capitalBalance', COALESCE(v_pos.capitalbalance, 0), 'currentBalance', COALESCE(v_pos.currentbalance, 0),
        'balance', COALESCE(v_pos.balance, 0), 'warnings', v_warn);
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_approvemovement(
    p_farmid text, p_entryid integer, p_excessreason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    o genericownercontributiondraws;
    v_chk jsonb;
    v_signed numeric;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    SELECT * INTO o FROM genericownercontributiondraws
    WHERE genericownerentryid = p_entryid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR o.partnerid IS NULL THEN
        RAISE EXCEPTION 'Partner movement not found in this company.' USING ERRCODE = 'P0001';
    END IF;
    IF o.status = 'Posted' THEN RETURN p_entryid; END IF;          -- already approved: a retry is harmless
    IF o.status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a draft can be approved (this one is %).', o.status USING ERRCODE = 'P0001';
    END IF;
    -- One approval at a time per partner so two drafts can't both pass the balance check.
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_money:' || p_farmid || ':' || o.partnerid));

    v_chk := spgenericpartner_checkmovement(p_farmid, o.partnerid, o.partnermovement, o.amount,
                                            o.genericcashaccountid, o.genericownerentryid);
    IF (v_chk->>'excess')::boolean AND COALESCE(btrim(COALESCE(p_excessreason, o.excessreason)), '') = '' THEN
        RAISE EXCEPTION '%', (v_chk->'warnings'->0->>'message') USING ERRCODE = 'P0001';
    END IF;

    v_signed := CASE WHEN o.entrytype = 'Contribution' THEN o.amount ELSE -o.amount END;
    IF o.partnermovement IN ('LoanToPartner', 'LoanRepayment') AND current_setting('generic.partner_loan', TRUE) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Partner loan payments are approved on the Partner Loans tab.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM fngenericcash_move(p_farmid, o.genericcashaccountid, v_signed, o.entrydate,
        'GenericOwner' || o.entrytype, o.genericownerentryid,
        COALESCE(o.notes, (SELECT name FROM genericpartners WHERE genericpartnerid = o.partnerid) || ' — ' ||
            CASE o.partnermovement WHEN 'Contribution' THEN 'capital contribution' WHEN 'CapitalWithdrawal' THEN 'capital withdrawal'
                 WHEN 'ProfitDistribution' THEN 'profit distribution' WHEN 'Drawing' THEN 'drawing'
                 WHEN 'LoanToPartner' THEN 'loan to partner' WHEN 'LoanRepayment' THEN 'loan repayment' ELSE 'settlement' END),
        p_by, v_signed < 0);

    UPDATE genericownercontributiondraws SET status = 'Posted', approvedby = p_by,
        approvedat = (now() at time zone 'utc'),
        excessreason = CASE WHEN (v_chk->>'excess')::boolean THEN COALESCE(NULLIF(btrim(p_excessreason), ''), excessreason) END
    WHERE genericownerentryid = p_entryid;

    PERFORM fngenericpartner_audit(p_farmid, 'MovementApproved', 'Movement', p_entryid, o.partnerid, NULL,
        jsonb_build_object('status', 'Draft'),
        jsonb_build_object('status', 'Posted', 'movement', o.partnermovement, 'amount', o.amount,
                           'cashAccountId', o.genericcashaccountid, 'exceeded', (v_chk->>'excess')::boolean),
        p_excessreason, p_by, 'OwnerEntry:' || p_entryid);
    RETURN p_entryid;
END
$f$;

-- Records a partner contribution / withdrawal / distribution / drawing /
-- settlement as ONE Owner Money row. p_approve posts it at once (the caller
-- has already checked the approve permission); otherwise it stays a Draft.
CREATE OR REPLACE FUNCTION public.spgenericpartner_recordmovement(
    p_farmid text, p_partnerid integer, p_movement text, p_amount numeric, p_cashaccountid integer,
    p_entrydate timestamp, p_paymentmethod text, p_reference text, p_notes text,
    p_approve boolean, p_excessreason text, p_by text, p_distributionlineid integer DEFAULT NULL)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_partner genericpartners;
    v_type text;
    v_id integer;
    v_date timestamp := COALESCE(p_entrydate, (now() at time zone 'utc'));
    v_cutoff date;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    v_partner := fngenericpartner_require(p_farmid, p_partnerid);
    IF p_movement NOT IN ('Contribution', 'CapitalWithdrawal', 'ProfitDistribution', 'Drawing', 'Settlement', 'LoanToPartner', 'LoanRepayment') THEN
        RAISE EXCEPTION 'Unknown partner movement %.', p_movement USING ERRCODE = 'P0001';
    END IF;
    IF v_partner.status = 'Exited' AND p_movement <> 'Settlement' THEN
        RAISE EXCEPTION '% has exited the partnership; only settlement payments can be recorded.', v_partner.name USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'Amount must be greater than 0.' USING ERRCODE = 'P0001'; END IF;
    IF p_cashaccountid IS NULL THEN
        RAISE EXCEPTION 'Choose the cash account the money moves through.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM genericcashaccounts WHERE genericcashaccountid = p_cashaccountid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Cash account does not belong to this company.' USING ERRCODE = 'P0001';
    END IF;
    v_cutoff := fngenericpartner_cutoff(p_farmid, p_partnerid);
    IF v_cutoff IS NOT NULL AND v_date::date <= v_cutoff THEN
        RAISE EXCEPTION '%''s opening balance already covers everything up to %. Date this after the cutoff.',
            v_partner.name, to_char(v_cutoff, 'DD Mon YYYY') USING ERRCODE = 'P0001';
    END IF;

    IF p_movement IN ('LoanToPartner', 'LoanRepayment') AND current_setting('generic.partner_loan', TRUE) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Loans to partners are recorded on the Partner Loans tab.' USING ERRCODE = 'P0001';
    END IF;
    v_type := CASE WHEN p_movement IN ('Contribution', 'LoanRepayment') THEN 'Contribution' ELSE 'Draw' END;
    INSERT INTO genericownercontributiondraws (farmid, entrydate, entrytype, amount, genericcashaccountid,
        paymentmethod, ownername, referenceno, notes, status, createdby, partnerid, partnermovement,
        distributionlineid, excessreason)
    VALUES (p_farmid, v_date, v_type, p_amount, p_cashaccountid, NULLIF(btrim(p_paymentmethod), ''),
        v_partner.name, NULLIF(btrim(p_reference), ''), NULLIF(btrim(p_notes), ''), 'Draft', p_by,
        p_partnerid, p_movement, p_distributionlineid, NULLIF(btrim(p_excessreason), ''))
    RETURNING genericownerentryid INTO v_id;

    PERFORM fngenericpartner_audit(p_farmid, 'MovementRecorded', 'Movement', v_id, p_partnerid, NULL, NULL,
        jsonb_build_object('movement', p_movement, 'amount', p_amount, 'date', v_date, 'cashAccountId', p_cashaccountid),
        NULL, p_by, 'OwnerEntry:' || v_id);

    IF COALESCE(p_approve, FALSE) THEN
        PERFORM spgenericpartner_approvemovement(p_farmid, v_id, p_excessreason, p_by);
    END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_cancelmovement(p_farmid text, p_entryid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE o genericownercontributiondraws;
BEGIN
    SELECT * INTO o FROM genericownercontributiondraws WHERE genericownerentryid = p_entryid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR o.partnerid IS NULL THEN RAISE EXCEPTION 'Partner movement not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF o.status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a draft can be cancelled. A posted movement is reversed instead.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericownercontributiondraws SET status = 'Cancelled', cancelledby = p_by,
        cancelledat = (now() at time zone 'utc'), cancelreason = NULLIF(btrim(p_reason), '')
    WHERE genericownerentryid = p_entryid;
    PERFORM fngenericpartner_audit(p_farmid, 'MovementCancelled', 'Movement', p_entryid, o.partnerid, NULL,
        NULL, NULL, p_reason, p_by, 'OwnerEntry:' || p_entryid);
END
$f$;

-- Draft details can be corrected before approval (amount, date, account, notes).
CREATE OR REPLACE FUNCTION public.spgenericpartner_updatemovement(
    p_farmid text, p_entryid integer, p_amount numeric, p_cashaccountid integer, p_entrydate timestamp,
    p_paymentmethod text, p_reference text, p_notes text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE o genericownercontributiondraws;
BEGIN
    SELECT * INTO o FROM genericownercontributiondraws WHERE genericownerentryid = p_entryid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR o.partnerid IS NULL THEN RAISE EXCEPTION 'Partner movement not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF o.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft can be changed.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(p_amount, 0) <= 0 THEN RAISE EXCEPTION 'Amount must be greater than 0.' USING ERRCODE = 'P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM genericcashaccounts WHERE genericcashaccountid = p_cashaccountid AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Cash account does not belong to this company.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericownercontributiondraws SET amount = p_amount, genericcashaccountid = p_cashaccountid,
        entrydate = COALESCE(p_entrydate, entrydate), paymentmethod = NULLIF(btrim(p_paymentmethod), ''),
        referenceno = NULLIF(btrim(p_reference), ''), notes = NULLIF(btrim(p_notes), ''),
        updatedat = (now() at time zone 'utc')
    WHERE genericownerentryid = p_entryid;
    PERFORM fngenericpartner_audit(p_farmid, 'MovementDraftChanged', 'Movement', p_entryid, o.partnerid, NULL,
        jsonb_build_object('amount', o.amount, 'cashAccountId', o.genericcashaccountid, 'date', o.entrydate),
        jsonb_build_object('amount', p_amount, 'cashAccountId', p_cashaccountid, 'date', p_entrydate),
        NULL, p_by, 'OwnerEntry:' || p_entryid);
END
$f$;

-- ---------------------------------------------------------------------------
-- 7. Historical Owner Money -> partner (no repost, no cash change)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericpartner_linkcandidates(
    p_farmid text, p_from date, p_to date, p_entrytype text, p_linked text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'entryId', o.genericownerentryid, 'date', o.entrydate::date, 'entryType', o.entrytype, 'amount', o.amount,
        'ownerName', o.ownername, 'reference', o.referenceno, 'notes', o.notes, 'cashAccount', a.accountname,
        'partnerId', o.partnerid, 'partnerName', p.name, 'movement', o.partnermovement,
        'inDistribution', o.distributionlineid IS NOT NULL,
        'projects', COALESCE((SELECT jsonb_agg(jsonb_build_object('projectId', k.projectid,
                        'label', pr.projectnumber || ' — ' || pr.name, 'share', k.share))
                      FROM fngenericproject_keyshares(p_farmid) k JOIN genericprojects pr ON pr.genericprojectid = k.projectid
                      WHERE k.keytype = 'OwnerEntry' AND k.keyid = o.genericownerentryid), '[]'::jsonb))
        ORDER BY o.entrydate, o.genericownerentryid), '[]'::jsonb)
    FROM genericownercontributiondraws o
    LEFT JOIN genericcashaccounts a ON a.genericcashaccountid = o.genericcashaccountid
    LEFT JOIN genericpartners p ON p.genericpartnerid = o.partnerid
    WHERE o.farmid = p_farmid AND o.status = 'Posted'
      AND (p_from IS NULL OR o.entrydate::date >= p_from)
      AND (p_to IS NULL OR o.entrydate::date <= p_to)
      AND (p_entrytype IS NULL OR p_entrytype = 'All' OR o.entrytype = p_entrytype)
      AND (COALESCE(p_linked, 'all') = 'all' OR (p_linked = 'unlinked' AND o.partnerid IS NULL)
           OR (p_linked = 'linked' AND o.partnerid IS NOT NULL));
$f$;

-- Assign (or unassign, p_partnerid NULL) posted Owner Money rows. Contributions
-- become 'Contribution'; draws take p_drawmovement. Re-assigning a row that
-- already belongs to a partner needs a reason. Returns how many changed.
CREATE OR REPLACE FUNCTION public.spgenericpartner_linkentries(
    p_farmid text, p_entryids integer[], p_partnerid integer, p_drawmovement text, p_reason text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    o genericownercontributiondraws;
    v_partner genericpartners;
    v_move text;
    v_cutoff date;
    v_n integer := 0;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF p_partnerid IS NOT NULL THEN
        v_partner := fngenericpartner_require(p_farmid, p_partnerid);
        v_cutoff := fngenericpartner_cutoff(p_farmid, p_partnerid);
    END IF;
    IF COALESCE(p_drawmovement, 'CapitalWithdrawal') NOT IN ('CapitalWithdrawal', 'ProfitDistribution', 'Drawing', 'Settlement') THEN
        RAISE EXCEPTION 'Money taken out must be a capital withdrawal, profit distribution, drawing or settlement.' USING ERRCODE = 'P0001';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_link:' || p_farmid));

    FOR o IN SELECT * FROM genericownercontributiondraws
             WHERE farmid = p_farmid AND genericownerentryid = ANY(p_entryids)
             ORDER BY genericownerentryid FOR UPDATE LOOP
        IF o.status <> 'Posted' THEN
            RAISE EXCEPTION 'Owner entry #% is % -- only posted entries can be linked.', o.genericownerentryid, o.status USING ERRCODE = 'P0001';
        END IF;
        IF o.partnerloanid IS NOT NULL THEN
            RAISE EXCEPTION 'Owner entry #% belongs to partner loan and stays with it.', o.genericownerentryid USING ERRCODE = 'P0001';
        END IF;
        IF o.distributionlineid IS NOT NULL THEN
            RAISE EXCEPTION 'Owner entry #% was paid by a profit distribution and stays with its partner.', o.genericownerentryid USING ERRCODE = 'P0001';
        END IF;
        v_move := CASE WHEN p_partnerid IS NULL THEN NULL
                       WHEN o.entrytype = 'Contribution' THEN 'Contribution'
                       ELSE COALESCE(p_drawmovement, 'CapitalWithdrawal') END;
        IF o.partnerid IS NOT DISTINCT FROM p_partnerid AND o.partnermovement IS NOT DISTINCT FROM v_move THEN
            CONTINUE;                                               -- already like that: retry-safe
        END IF;
        IF o.partnerid IS NOT NULL AND COALESCE(btrim(p_reason), '') = '' THEN
            RAISE EXCEPTION 'Owner entry #% already belongs to a partner. Give a reason to move it.', o.genericownerentryid USING ERRCODE = 'P0001';
        END IF;
        IF v_cutoff IS NOT NULL AND o.entrydate::date <= v_cutoff THEN
            RAISE EXCEPTION 'Owner entry #% (%) is on or before %''s opening-balance cutoff (%), so it is already counted in that balance.',
                o.genericownerentryid, to_char(o.entrydate, 'DD Mon YYYY'), v_partner.name, to_char(v_cutoff, 'DD Mon YYYY') USING ERRCODE = 'P0001';
        END IF;

        UPDATE genericownercontributiondraws SET partnerid = p_partnerid, partnermovement = v_move,
            ownername = COALESCE(v_partner.name, ownername), updatedat = (now() at time zone 'utc')
        WHERE genericownerentryid = o.genericownerentryid;
        INSERT INTO genericpartnerlinkhistory (farmid, ownerentryid, oldpartnerid, newpartnerid, oldmovement, newmovement, reason, linkedby)
        VALUES (p_farmid, o.genericownerentryid, o.partnerid, p_partnerid, o.partnermovement, v_move, NULLIF(btrim(p_reason), ''), p_by);
        PERFORM fngenericpartner_audit(p_farmid, CASE WHEN p_partnerid IS NULL THEN 'HistoricalUnlinked' ELSE 'HistoricalLinked' END,
            'Movement', o.genericownerentryid, COALESCE(p_partnerid, o.partnerid), NULL,
            jsonb_build_object('partnerId', o.partnerid, 'movement', o.partnermovement),
            jsonb_build_object('partnerId', p_partnerid, 'movement', v_move), p_reason, p_by, 'OwnerEntry:' || o.genericownerentryid);
        v_n := v_n + 1;
    END LOOP;
    RETURN v_n;
END
$f$;

-- ---------------------------------------------------------------------------
-- 8. Opening balances and adjustments
-- ---------------------------------------------------------------------------
-- Opening balance = verified figures at a cutoff, entered once per partner and
-- slice. Refused when posted partner Owner Money on/before the cutoff exists
-- for that partner (it would be counted twice) -- unlink it first.
CREATE OR REPLACE FUNCTION public.spgenericpartner_saveopening(
    p_farmid text, p_partnerid integer, p_projectid integer, p_cutoff date, p_capital numeric, p_current numeric,
    p_notes text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_clash integer;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM fngenericpartner_require(p_farmid, p_partnerid);
    IF p_projectid IS NOT NULL THEN PERFORM fngenericproject_require(p_farmid, p_projectid); END IF;
    IF p_cutoff IS NULL THEN RAISE EXCEPTION 'A cutoff date is required.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(p_capital, 0) = 0 AND COALESCE(p_current, 0) = 0 THEN
        RAISE EXCEPTION 'Enter the capital or undistributed profit at the cutoff.' USING ERRCODE = 'P0001';
    END IF;
    SELECT count(*) INTO v_clash FROM genericownercontributiondraws
    WHERE farmid = p_farmid AND partnerid = p_partnerid AND status IN ('Posted', 'Draft') AND entrydate::date <= p_cutoff;
    IF v_clash > 0 THEN
        RAISE EXCEPTION '% on or before % already belong% to this partner. An opening balance would count %, so unlink % or move the cutoff before %.',
            CASE WHEN v_clash = 1 THEN '1 Owner Money entry' ELSE v_clash || ' Owner Money entries' END, to_char(p_cutoff, 'DD Mon YYYY'),
            CASE WHEN v_clash = 1 THEN 's' ELSE '' END, CASE WHEN v_clash = 1 THEN 'it twice' ELSE 'them twice' END,
            CASE WHEN v_clash = 1 THEN 'it' ELSE 'them' END, CASE WHEN v_clash = 1 THEN 'it' ELSE 'them' END USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericpartnerallocationlines l JOIN genericpartnerallocations a USING (genericpartnerallocationid)
               WHERE a.farmid = p_farmid AND a.status = 'Approved' AND l.genericpartnerid = p_partnerid AND a.periodfrom <= p_cutoff) THEN
        RAISE EXCEPTION 'Profit has already been allocated to this partner for a period starting on or before %.', to_char(p_cutoff, 'DD Mon YYYY') USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO genericpartneropeningbalances (farmid, genericpartnerid, genericprojectid, cutoffdate, capitalamount, currentamount, notes, createdby)
    VALUES (p_farmid, p_partnerid, p_projectid, p_cutoff, COALESCE(p_capital, 0), COALESCE(p_current, 0), NULLIF(btrim(p_notes), ''), p_by)
    RETURNING genericpartneropeningbalanceid INTO v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'OpeningBalanceEntered', 'OpeningBalance', v_id, p_partnerid, p_projectid, NULL,
        jsonb_build_object('cutoff', p_cutoff, 'capital', p_capital, 'current', p_current), p_notes, p_by);
    RETURN v_id;
EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'This partner already has an opening balance for that project. Reverse it first to enter a new one.' USING ERRCODE = 'P0001';
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_reverseopening(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE b genericpartneropeningbalances;
BEGIN
    SELECT * INTO b FROM genericpartneropeningbalances WHERE genericpartneropeningbalanceid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Opening balance not found.' USING ERRCODE = 'P0001'; END IF;
    IF b.status <> 'Approved' THEN RAISE EXCEPTION 'This opening balance is already reversed.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(btrim(p_reason), '') = '' THEN RAISE EXCEPTION 'A reason is required.' USING ERRCODE = 'P0001'; END IF;
    UPDATE genericpartneropeningbalances SET status = 'Reversed', reversedby = p_by,
        reversedat = (now() at time zone 'utc'), reversalreason = p_reason WHERE genericpartneropeningbalanceid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'OpeningBalanceReversed', 'OpeningBalance', p_id, b.genericpartnerid,
        b.genericprojectid, jsonb_build_object('capital', b.capitalamount, 'current', b.currentamount), NULL, p_reason, p_by);
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_openings(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', b.genericpartneropeningbalanceid, 'partnerId', b.genericpartnerid, 'partnerName', p.name,
        'projectId', b.genericprojectid, 'projectLabel', pr.projectnumber || ' — ' || pr.name,
        'cutoffDate', b.cutoffdate, 'capital', b.capitalamount, 'current', b.currentamount, 'notes', b.notes,
        'status', b.status, 'createdBy', b.createdby, 'createdAt', b.createdat,
        'reversedBy', b.reversedby, 'reversedAt', b.reversedat, 'reversalReason', b.reversalreason)
        ORDER BY p.partnercode, b.createdat), '[]'::jsonb)
    FROM genericpartneropeningbalances b JOIN genericpartners p ON p.genericpartnerid = b.genericpartnerid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = b.genericprojectid
    WHERE b.farmid = p_farmid;
$f$;

-- p_data: {kind: Adjustment|Transfer, account, partnerId, toPartnerId, projectId, amount, date, reason}
CREATE OR REPLACE FUNCTION public.spgenericpartner_saveadjustment(p_farmid text, p_data jsonb, p_approve boolean, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_id integer;
    v_kind text := COALESCE(NULLIF(p_data->>'kind', ''), 'Adjustment');
    v_partner integer := (p_data->>'partnerId')::int;
    v_to integer := NULLIF(p_data->>'toPartnerId', '')::int;
    v_project integer := NULLIF(p_data->>'projectId', '')::int;
    v_amount numeric := NULLIF(p_data->>'amount', '')::numeric;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM fngenericpartner_require(p_farmid, v_partner);
    IF v_kind = 'Transfer' THEN PERFORM fngenericpartner_require(p_farmid, v_to); ELSE v_to := NULL; END IF;
    IF v_project IS NOT NULL THEN PERFORM fngenericproject_require(p_farmid, v_project); END IF;
    IF COALESCE(v_amount, 0) = 0 THEN RAISE EXCEPTION 'Enter an amount.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind = 'Transfer' AND v_amount < 0 THEN RAISE EXCEPTION 'A transfer amount must be positive.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(btrim(p_data->>'reason'), '') = '' THEN
        RAISE EXCEPTION 'A reason is required for every adjustment.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO genericpartneradjustments (farmid, kind, account, genericpartnerid, topartnerid, genericprojectid, amount, adjdate, reason, createdby)
    VALUES (p_farmid, v_kind, COALESCE(NULLIF(p_data->>'account', ''), 'Capital'), v_partner, v_to, v_project, v_amount,
            COALESCE(NULLIF(p_data->>'date', '')::date, (now() at time zone 'utc')::date), btrim(p_data->>'reason'), p_by)
    RETURNING genericpartneradjustmentid INTO v_id;
    PERFORM fngenericpartner_audit(p_farmid, 'AdjustmentRecorded', 'Adjustment', v_id, v_partner, v_project, NULL, p_data, p_data->>'reason', p_by);
    IF COALESCE(p_approve, FALSE) THEN PERFORM spgenericpartner_setadjustment(p_farmid, v_id, 'Approved', NULL, p_by); END IF;
    RETURN v_id;
END
$f$;

-- Draft -> Approved | Cancelled, Approved -> Reversed (reason).
CREATE OR REPLACE FUNCTION public.spgenericpartner_setadjustment(p_farmid text, p_id integer, p_status text, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE x genericpartneradjustments;
BEGIN
    SELECT * INTO x FROM genericpartneradjustments WHERE genericpartneradjustmentid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Adjustment not found.' USING ERRCODE = 'P0001'; END IF;
    IF x.status = p_status THEN RETURN; END IF;
    IF NOT ((x.status = 'Draft' AND p_status IN ('Approved', 'Cancelled')) OR (x.status = 'Approved' AND p_status = 'Reversed')) THEN
        RAISE EXCEPTION 'An adjustment that is % cannot become %.', x.status, p_status USING ERRCODE = 'P0001';
    END IF;
    IF p_status = 'Reversed' AND COALESCE(btrim(p_reason), '') = '' THEN
        RAISE EXCEPTION 'A reason is required to reverse.' USING ERRCODE = 'P0001';
    END IF;
    IF p_status = 'Approved' THEN PERFORM fngenericpartner_assertenabled(p_farmid); END IF;
    UPDATE genericpartneradjustments SET status = p_status,
        approvedby = CASE WHEN p_status = 'Approved' THEN p_by ELSE approvedby END,
        approvedat = CASE WHEN p_status = 'Approved' THEN (now() at time zone 'utc') ELSE approvedat END,
        reversedby = CASE WHEN p_status = 'Reversed' THEN p_by ELSE reversedby END,
        reversedat = CASE WHEN p_status = 'Reversed' THEN (now() at time zone 'utc') ELSE reversedat END,
        reversalreason = CASE WHEN p_status IN ('Reversed', 'Cancelled') THEN NULLIF(btrim(p_reason), '') ELSE reversalreason END
    WHERE genericpartneradjustmentid = p_id;
    PERFORM fngenericpartner_audit(p_farmid, 'Adjustment' || p_status, 'Adjustment', p_id, x.genericpartnerid, x.genericprojectid,
        jsonb_build_object('status', x.status), jsonb_build_object('status', p_status), p_reason, p_by);
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_adjustments(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id', x.genericpartneradjustmentid, 'kind', x.kind, 'account', x.account,
        'partnerId', x.genericpartnerid, 'partnerName', p.name, 'toPartnerId', x.topartnerid, 'toPartnerName', t.name,
        'projectId', x.genericprojectid, 'projectLabel', pr.projectnumber || ' — ' || pr.name,
        'amount', x.amount, 'date', x.adjdate, 'reason', x.reason, 'status', x.status,
        'createdBy', x.createdby, 'createdAt', x.createdat, 'approvedBy', x.approvedby, 'approvedAt', x.approvedat,
        'reversedBy', x.reversedby, 'reversedAt', x.reversedat, 'reversalReason', x.reversalreason)
        ORDER BY x.adjdate DESC, x.genericpartneradjustmentid DESC), '[]'::jsonb)
    FROM genericpartneradjustments x JOIN genericpartners p ON p.genericpartnerid = x.genericpartnerid
    LEFT JOIN genericpartners t ON t.genericpartnerid = x.topartnerid
    LEFT JOIN genericprojects pr ON pr.genericprojectid = x.genericprojectid
    WHERE x.farmid = p_farmid;
$f$;

-- ---------------------------------------------------------------------------
-- 9. Agreement approval (Contribution ratios frozen here)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericpartner_approveagreement(p_farmid text, p_agreementid integer, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    a genericpartneragreements;
    v_pu numeric; v_lu numeric; v_own numeric; v_ownn integer; v_n integer;
    v_scope text; v_asof date;
    x record;
    v_ended jsonb := '[]'::jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_agreement:' || p_farmid));
    SELECT * INTO a FROM genericpartneragreements WHERE genericpartneragreementid = p_agreementid AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Agreement not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF a.status = 'Approved' THEN RETURN fngenericpartner_agreementjson(p_agreementid); END IF;
    IF a.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft agreement can be approved.' USING ERRCODE = 'P0001'; END IF;
    IF EXISTS (SELECT 1 FROM genericpartneragreementlines l JOIN genericpartners p USING (genericpartnerid)
               WHERE l.genericpartneragreementid = p_agreementid AND p.status = 'Exited' AND (p.exitdate IS NULL OR p.exitdate < a.effectivefrom)) THEN
        RAISE EXCEPTION 'The agreement includes a partner who has exited before it starts.' USING ERRCODE = 'P0001';
    END IF;

    -- Contribution method: freeze each partner's capital figure as their units.
    IF a.method = 'Contribution' THEN
        v_scope := CASE WHEN a.scope = 'Project' THEN 'project' ELSE 'all' END;
        v_asof := CASE WHEN a.contributionbasis = 'CapitalAtDate' THEN a.basiscutoff ELSE NULL END;
        FOR x IN SELECT l.genericpartneragreementlineid, l.genericpartnerid, l.agreedcapital FROM genericpartneragreementlines l
                 WHERE l.genericpartneragreementid = p_agreementid LOOP
            UPDATE genericpartneragreementlines SET basisamount = b.amt, profitunits = GREATEST(b.amt, 0), lossunits = GREATEST(b.amt, 0)
            FROM (SELECT CASE a.contributionbasis
                    WHEN 'AgreedCapital' THEN x.agreedcapital
                    WHEN 'TotalContributions' THEN (SELECT pos.openingcapital + pos.contributed FROM fngenericpartner_positions(p_farmid, v_scope, a.genericprojectid, NULL) pos WHERE pos.partnerid = x.genericpartnerid)
                    ELSE (SELECT pos.capitalbalance FROM fngenericpartner_positions(p_farmid, v_scope, a.genericprojectid, v_asof) pos WHERE pos.partnerid = x.genericpartnerid)
                  END AS amt) b
            WHERE genericpartneragreementlineid = x.genericpartneragreementlineid;
            IF a.contributionbasis = 'AgreedCapital' AND x.agreedcapital IS NULL THEN
                RAISE EXCEPTION 'Enter the agreed capital for every partner.' USING ERRCODE = 'P0001';
            END IF;
        END LOOP;
    END IF;

    SELECT sum(profitunits), sum(lossunits), sum(ownershippct), count(ownershippct), count(*)
      INTO v_pu, v_lu, v_own, v_ownn, v_n
    FROM genericpartneragreementlines WHERE genericpartneragreementid = p_agreementid;
    IF v_n = 0 THEN RAISE EXCEPTION 'The agreement has no partners.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(v_pu, 0) <= 0 THEN
        RAISE EXCEPTION '%', CASE WHEN a.method = 'Contribution' THEN 'No partner has capital on the chosen basis, so no ratio can be worked out.'
                                  ELSE 'Profit shares are all zero.' END USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(v_lu, 0) <= 0 THEN RAISE EXCEPTION 'Loss shares are all zero.' USING ERRCODE = 'P0001'; END IF;
    IF a.method = 'Fixed' AND (abs(v_pu - 100) > 0.0001 OR abs(v_lu - 100) > 0.0001) THEN
        RAISE EXCEPTION 'Profit shares add up to % and loss shares to %. Both must be exactly 100%%.',
            round(v_pu, 4) || '%', round(v_lu, 4) || '%' USING ERRCODE = 'P0001';
    END IF;
    IF a.scope = 'Company' AND v_ownn > 0 AND abs(v_own - 100) > 0.0001 THEN
        RAISE EXCEPTION 'Ownership adds up to %. It must be exactly 100%% (or left blank).', round(v_own, 4) || '%' USING ERRCODE = 'P0001';
    END IF;

    -- Close the earlier agreement(s) for this scope; refuse a real overlap.
    FOR x IN SELECT * FROM genericpartneragreements o
             WHERE o.farmid = p_farmid AND o.status = 'Approved' AND o.genericpartneragreementid <> p_agreementid
               AND o.scope = a.scope AND o.genericprojectid IS NOT DISTINCT FROM a.genericprojectid
               AND o.effectivefrom <= COALESCE(a.effectiveto, 'infinity'::date)
               AND COALESCE(o.effectiveto, 'infinity'::date) >= a.effectivefrom LOOP
        IF x.effectivefrom >= a.effectivefrom THEN
            RAISE EXCEPTION 'Agreement % already applies from % -- this one must start after it.',
                x.agreementnumber, to_char(x.effectivefrom, 'DD Mon YYYY') USING ERRCODE = 'P0001';
        END IF;
        IF a.effectiveto IS NOT NULL AND COALESCE(x.effectiveto, 'infinity'::date) > a.effectiveto THEN
            RAISE EXCEPTION 'This agreement would sit inside agreement %. Give it no end date, or end it when % ends.',
                x.agreementnumber, x.agreementnumber USING ERRCODE = 'P0001';
        END IF;
        UPDATE genericpartneragreements SET effectiveto = a.effectivefrom - 1, updatedby = p_by, updatedat = (now() at time zone 'utc')
        WHERE genericpartneragreementid = x.genericpartneragreementid;
        PERFORM fngenericpartner_audit(p_farmid, 'AgreementEnded', 'Agreement', x.genericpartneragreementid, NULL, x.genericprojectid,
            jsonb_build_object('effectiveTo', x.effectiveto), jsonb_build_object('effectiveTo', a.effectivefrom - 1),
            'Replaced by ' || a.agreementnumber, p_by);
        v_ended := v_ended || to_jsonb(x.agreementnumber);
    END LOOP;

    UPDATE genericpartneragreements SET status = 'Approved', approvedby = p_by, approvedat = (now() at time zone 'utc')
    WHERE genericpartneragreementid = p_agreementid;
    PERFORM fngenericpartner_audit(p_farmid, 'AgreementApproved', 'Agreement', p_agreementid, NULL, a.genericprojectid,
        NULL, fngenericpartner_agreementjson(p_agreementid), NULL, p_by);
    RETURN fngenericpartner_agreementjson(p_agreementid) || jsonb_build_object('ended', v_ended);
END
$f$;

-- ---------------------------------------------------------------------------
-- 10. Readers
-- ---------------------------------------------------------------------------
-- Placeholder until 548 adds partner loans; redefined there.
CREATE OR REPLACE FUNCTION public.fngenericpartner_loanbalances(p_farmid text)
 RETURNS TABLE(partnerid integer, owedtopartner numeric, owedbypartner numeric)
 LANGUAGE sql STABLE AS $f$ SELECT NULL::int, 0::numeric, 0::numeric WHERE FALSE; $f$;

-- Partner register with live positions and current agreement shares.
-- p_scope/p_projectid filter the money; shares come from the agreement in
-- force today (the project's own agreement when a project is selected and it
-- has one, else the company agreement).
CREATE OR REPLACE FUNCTION public.spgenericpartner_list(p_farmid text, p_scope text DEFAULT 'all', p_projectid integer DEFAULT NULL, p_asof date DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH ag AS (
        SELECT COALESCE(
            CASE WHEN p_scope = 'project' AND fngenericpartner_projectmode(p_farmid, p_projectid) = 'Custom'
                 THEN fngenericpartner_agreementon(p_farmid, p_projectid, COALESCE(p_asof, (now() at time zone 'utc')::date)) END,
            fngenericpartner_agreementon(p_farmid, NULL, COALESCE(p_asof, (now() at time zone 'utc')::date))) AS id
    ), sh AS (
        SELECT l.genericpartnerid, l.ownershippct,
               l.profitunits * 100 / NULLIF(sum(l.profitunits) OVER (), 0) AS profitpct,
               l.lossunits * 100 / NULLIF(sum(l.lossunits) OVER (), 0) AS losspct
        FROM genericpartneragreementlines l, ag WHERE l.genericpartneragreementid = ag.id
    ), loans AS (
        SELECT * FROM fngenericpartner_loanbalances(p_farmid)
    )
    SELECT jsonb_build_object(
        'agreementId', (SELECT id FROM ag),
        'agreement', (SELECT fngenericpartner_agreementjson(id) - 'lines' FROM ag),
        'partners', COALESCE(jsonb_agg(fngenericpartner_json(p) || jsonb_build_object(
            'ownershipPct', sh.ownershippct, 'profitPct', round(sh.profitpct, 4), 'lossPct', round(sh.losspct, 4),
            'openingCapital', pos.openingcapital, 'openingCurrent', pos.openingcurrent,
            'contributed', pos.contributed, 'capitalWithdrawn', pos.capitalwithdrawn,
            'netCapital', pos.capitalbalance, 'profitAllocated', pos.profitallocated, 'lossAllocated', pos.lossallocated,
            'distributed', pos.distributed, 'drawings', pos.drawings, 'settlements', pos.settlements,
            'capitalAdjustments', pos.capitaladjust, 'currentAdjustments', pos.currentadjust,
            'currentBalance', pos.currentbalance,
            'undistributedProfit', GREATEST(pos.currentbalance, 0), 'drawnAhead', GREATEST(-pos.currentbalance, 0),
            'balance', pos.balance,
            'loanFromPartner', COALESCE(ln.owedtopartner, 0), 'loanToPartner', COALESCE(ln.owedbypartner, 0))
            ORDER BY p.partnercode), '[]'::jsonb))
    FROM genericpartners p
    JOIN fngenericpartner_positions(p_farmid, COALESCE(p_scope, 'all'), p_projectid, p_asof) pos ON pos.partnerid = p.genericpartnerid
    LEFT JOIN sh ON sh.genericpartnerid = p.genericpartnerid
    LEFT JOIN loans ln ON ln.partnerid = p.genericpartnerid
    WHERE p.farmid = p_farmid;
$f$;

-- Statement: opening (posted rows before p_from), posted rows in the range with
-- a running balance, closing, and pending (draft) rows listed apart.
CREATE OR REPLACE FUNCTION public.spgenericpartner_statement(
    p_farmid text, p_partnerid integer, p_scope text, p_projectid integer, p_from date, p_to date, p_kinds text[] DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH e AS (
        SELECT * FROM fngenericpartner_entries(p_farmid) e
        WHERE e.partnerid = p_partnerid AND fngenericpartner_inscope(COALESCE(p_scope, 'all'), p_projectid, e.projectid)
    ), opening AS (
        SELECT COALESCE(sum(amount), 0) AS amt FROM e WHERE posted AND p_from IS NOT NULL AND day < p_from
    ), rows AS (
        SELECT e.*, pr.projectnumber || ' — ' || pr.name AS projectlabel
        FROM e LEFT JOIN genericprojects pr ON pr.genericprojectid = e.projectid
        WHERE e.posted AND (p_from IS NULL OR e.day >= p_from) AND (p_to IS NULL OR e.day <= p_to)
          AND (p_kinds IS NULL OR e.kind = ANY(p_kinds))
    ), ordered AS (
        SELECT r.*, (SELECT amt FROM opening) + sum(r.amount) OVER (ORDER BY r.day, r.createdat, r.sourcetype, r.sourceid, r.projectid NULLS FIRST
                                                                     ROWS UNBOUNDED PRECEDING) AS running
        FROM rows r
    )
    SELECT jsonb_build_object(
        'partner', (SELECT fngenericpartner_json(p) FROM genericpartners p WHERE p.genericpartnerid = p_partnerid AND p.farmid = p_farmid),
        'company', (SELECT jsonb_build_object('farmId', p_farmid)),
        'from', p_from, 'to', p_to, 'scope', COALESCE(p_scope, 'all'), 'projectId', p_projectid,
        'kindsFiltered', p_kinds IS NOT NULL,
        'opening', (SELECT amt FROM opening),
        'rows', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'date', o.day, 'kind', o.kind, 'account', o.account, 'description', o.description,
                    'sourceType', o.sourcetype, 'sourceId', o.sourceid, 'reference', o.ref,
                    'projectId', o.projectid, 'projectLabel', o.projectlabel,
                    'increase', GREATEST(o.amount, 0), 'decrease', GREATEST(-o.amount, 0), 'balance', o.running)
                  ORDER BY o.day, o.createdat, o.sourcetype, o.sourceid, o.projectid NULLS FIRST) FROM ordered o), '[]'::jsonb),
        'closing', (SELECT amt FROM opening) + COALESCE((SELECT sum(amount) FROM rows), 0),
        'pending', COALESCE((SELECT jsonb_agg(jsonb_build_object(
                    'date', e.day, 'kind', e.kind, 'description', e.description, 'sourceType', e.sourcetype,
                    'sourceId', e.sourceid, 'reference', e.ref, 'amount', e.amount) ORDER BY e.day)
                  FROM e WHERE NOT e.posted), '[]'::jsonb));
$f$;

COMMIT;
