-- =============================================================================
-- 656  Transaction Impact Explorer -- shared core                 (Enock branch)
-- =============================================================================
--
-- READ-ONLY. Functions and one composite type; no tables, no data, no postings.
--
-- "View Impact" explains what ONE transaction changed. It is an explanation
-- layer over the records that already exist; it never posts anything and never
-- keeps a ledger of its own. The pieces:
--
--   ti_effect                      the one row shape every adapter returns, so
--                                  the drawer, the full Explorer page and the
--                                  API all read one contract.
--   fnti_fa_effects(...)           the FINANCIAL side of an impact, taken from
--                                  the company type's own Financial Activity
--                                  (fn<type>fa_events / _positions), which is
--                                  itself built over Cash Flow and the P&L. So a
--                                  revenue / expense / cash figure shown here is
--                                  the same figure those reports show, not a
--                                  second calculation of it.
--   fnti_<type>_impact(...)        one adapter per company type (657-662): reads
--                                  the transaction's own rows (lines, payments,
--                                  stock movements, production, reversals) and
--                                  calls fnti_fa_effects for the P&L/cash legs.
--   fnti_<type>_search(...)        the Explorer page's transaction search.
--
-- ti_effect.kind
--   header      the transaction itself (one row): reference, total, party,
--               status, created by.
--   direct      what THIS transaction posted or changed.
--   projected   what a pending transaction is EXPECTED to post on approval.
--               Never written anywhere; labelled "not yet posted" in the UI.
--   related     separately recorded events linked to it (later payments,
--               reversals, follow-up adjustments). Never counted as direct.
--   position    the CURRENT state (outstanding balance, stock on hand ...),
--               or the state as of p_asof.
--   audit       created / approved / reversed by and when.
--   diagnostic  a verification finding (see verification below).
--
-- ti_effect.verification
--   verified | partial | no_direct | expected_missing | unverifiable |
--   historical_gap | projected | derived
--
-- ti_effect.sensitivity -- what the API strips for a user without the right:
--   cost   (unit cost, COGS, inventory value, margins)  needs <m>.profit-loss.view
--   bank   (cash account names)                         needs <m>.cash.view
--   payroll                                             needs <m>.payroll.view
--
-- ti_effect.resource -- the IAM resource of the record a row points at
-- ("sales", "expenses" ...). The API drops a related/source row whose record
-- the user may not open, so a drill-down never shows what the page would not.
--
-- Idempotent. PostgreSQL.
-- =============================================================================

BEGIN;

DO $$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT p.oid::regprocedure AS sig
        FROM   pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE  n.nspname = 'public' AND p.proname IN ('fnti_fa_effects', 'fnti_effect')
    LOOP
        EXECUTE 'DROP FUNCTION IF EXISTS ' || r.sig;
    END LOOP;
END $$;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
                   WHERE n.nspname = 'public' AND t.typname = 'ti_effect') THEN
        CREATE TYPE public.ti_effect AS (
            kind          text,       -- header | direct | projected | related | position | audit | diagnostic
            section       text,       -- financial | inventory | operational | administrative
            effect        text,       -- canonical effect code, see TransactionImpactExplainer.cs
            label         text,       -- what was affected: account, item, party, flock ...
            amount        numeric,    -- money, always >= 0; direction carries the sign
            quantity      numeric,    -- units, always >= 0; direction carries the sign
            unit          text,
            direction     text,       -- increase | decrease | none
            effectivedate timestamp,  -- business date of THIS effect (a later payment keeps its own)
            sourcetype    text,       -- the record that carries the effect
            sourceid      text,
            sourceref     text,       -- human reference: "Sale #12", "Receipt #4"
            relationship  text,       -- self | line | payment | stock | posting | reversal | later | allocation | production
            verification  text,
            sensitivity   text,       -- NULL | cost | bank | payroll
            resource      text,       -- IAM resource of sourcetype ("sales"), NULL = same as the transaction
            detail        text,       -- supporting fact shown under the effect
            party         text,
            status        text,
            actor         text,
            seq           int
        );
    END IF;
END $$;

-- -----------------------------------------------------------------------------
-- Small constructor so adapters stay readable. Positional, all optional after
-- the first four.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_effect(
    p_kind text, p_section text, p_effect text, p_label text,
    p_amount numeric DEFAULT NULL, p_quantity numeric DEFAULT NULL, p_unit text DEFAULT NULL,
    p_direction text DEFAULT 'none', p_date timestamp DEFAULT NULL,
    p_sourcetype text DEFAULT NULL, p_sourceid text DEFAULT NULL, p_sourceref text DEFAULT NULL,
    p_relationship text DEFAULT 'self', p_verification text DEFAULT 'verified',
    p_sensitivity text DEFAULT NULL, p_resource text DEFAULT NULL, p_detail text DEFAULT NULL,
    p_party text DEFAULT NULL, p_status text DEFAULT NULL, p_actor text DEFAULT NULL, p_seq int DEFAULT 0)
RETURNS public.ti_effect
LANGUAGE sql IMMUTABLE AS $function$
    SELECT ROW(p_kind, p_section, p_effect, p_label,
               CASE WHEN p_amount IS NULL THEN NULL ELSE ROUND(ABS(p_amount), 2) END,
               CASE WHEN p_quantity IS NULL THEN NULL ELSE ABS(p_quantity) END,
               p_unit, p_direction, p_date, p_sourcetype, p_sourceid, p_sourceref, p_relationship,
               p_verification, p_sensitivity, p_resource, p_detail, p_party, p_status, p_actor, p_seq)::public.ti_effect;
$function$;

-- -----------------------------------------------------------------------------
-- The financial legs of a set of Financial Activity events.
--
-- p_family  poultry | water | generic | hotel | restaurant (the five that share
--           the fn<type>fa_events / sp<type>financialactivity_get shape).
-- p_keys    the event keys that belong to the transaction ("Sale:12",
--           "Receipt:40" ...). The adapter decides which keys are its own; this
--           function only reads what Financial Activity already says about them.
-- p_patterns LIKE patterns for event keys that carry a timestamp the adapter
--           cannot rebuild ("PL:RawMaterials:Purchase #12:%"). Exact keys go in
--           p_keys; a pattern is only for those.
-- p_kind    'direct' or 'related' -- a later payment is read through here too,
--           but it is related activity, not something the original posted.
--
-- Emits, per event:  revenue, expense (P&L cost), cash_in / cash_out (with the
-- account), and every non-cash position change (receivable, payable, loan,
-- owner capital ...). Nothing is recomputed: the amounts are Financial
-- Activity's, which are Cash Flow's and the P&L's.
--
-- The window is the business dates of the events only, so this costs a day's
-- report, not the company's history.
-- -----------------------------------------------------------------------------
CREATE FUNCTION public.fnti_fa_effects(p_family text, p_farmid text, p_from date, p_to date, p_keys text[],
                                       p_kind text DEFAULT 'direct', p_relationship text DEFAULT 'posting',
                                       p_patterns text[] DEFAULT '{}'::text[])
RETURNS SETOF public.ti_effect
LANGUAGE plpgsql STABLE AS $function$
DECLARE
    v_fam text := lower(btrim(p_family));
    e record;
    p record;
    v_rel text;
BEGIN
    IF v_fam NOT IN ('poultry', 'water', 'generic', 'hotel', 'restaurant') THEN
        RAISE EXCEPTION 'fnti_fa_effects: unsupported company type %', p_family;
    END IF;
    p_keys := COALESCE(p_keys, '{}'::text[]);
    p_patterns := COALESCE(p_patterns, '{}'::text[]);
    IF (cardinality(p_keys) = 0 AND cardinality(p_patterns) = 0) OR p_from IS NULL THEN
        RETURN;
    END IF;

    FOR e IN EXECUTE format(
        'SELECT g.* FROM public.sp%sfinancialactivity_get($1, $2, $3) g
         WHERE g.eventkey = ANY($4) OR g.eventkey LIKE ANY($5)', v_fam)
        USING p_farmid, p_from, COALESCE(p_to, p_from), p_keys, p_patterns
    LOOP
        v_rel := p_relationship;

        IF COALESCE(e.revenue, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial', 'revenue', COALESCE(e.plline, e.category, 'Revenue'),
                e.revenue, NULL, NULL, CASE WHEN e.revenue > 0 THEN 'increase' ELSE 'decrease' END,
                e.businessdate::timestamp, e.sourcetype, e.sourceid::text, e.sourcenumber, v_rel, 'verified',
                NULL, NULL, 'Profit & Loss line: ' || COALESCE(e.plline, e.category, 'Revenue'),
                e.partyname, e.status, NULL, 10);
        END IF;

        -- An expense leg is cost of goods sold only when it rides on a SALE
        -- event (the merged sale + its cost, as Poultry/Generic post it) or the
        -- P&L line says so. A 'DirectCost' that is not a sale's cost (Water's
        -- raw materials, production cost) is an expense, but a sensitive one.
        IF COALESCE(e.expense, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial',
                CASE WHEN e.sourcetype IN ('Sale', 'SaleRevenue', 'StockCost', 'Cogs', 'COGS', 'SaleCost')
                       OR COALESCE(e.plline, '') ILIKE '%cost of%' THEN 'cogs' ELSE 'expense' END,
                COALESCE(e.plline, e.category, 'Expense'),
                e.expense, NULL, NULL, CASE WHEN e.expense > 0 THEN 'increase' ELSE 'decrease' END,
                e.businessdate::timestamp, e.sourcetype, e.sourceid::text, e.sourcenumber, v_rel, 'verified',
                CASE WHEN e.sourcetype IN ('Sale', 'SaleRevenue', 'StockCost', 'Cogs', 'COGS', 'SaleCost', 'DirectCost')
                       OR COALESCE(e.plline, '') ILIKE '%cost of%' THEN 'cost' END,
                NULL, 'Profit & Loss line: ' || COALESCE(e.plline, e.category, 'Expense'),
                e.partyname, e.status, NULL, 20);
        END IF;

        IF COALESCE(e.moneyin, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial',
                CASE WHEN e.istransfer THEN 'transfer_in' ELSE 'cash_in' END,
                COALESCE(e.cashaccountname, 'Cash'), e.moneyin, NULL, NULL, 'increase',
                e.businessdate::timestamp, e.sourcetype, e.sourceid::text, e.sourcenumber, v_rel, 'verified',
                'bank', NULL, 'Cash Flow: ' || COALESCE(e.category, e.type), e.partyname, e.status, NULL, 30);
        END IF;

        IF COALESCE(e.moneyout, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial',
                CASE WHEN e.istransfer THEN 'transfer_out' ELSE 'cash_out' END,
                COALESCE(e.cashaccountname, 'Cash'), e.moneyout, NULL, NULL, 'decrease',
                e.businessdate::timestamp, e.sourcetype, e.sourceid::text, e.sourcenumber, v_rel, 'verified',
                'bank', NULL, 'Cash Flow: ' || COALESCE(e.category, e.type), e.partyname, e.status, NULL, 31);
        END IF;
    END LOOP;

    -- Position changes other than cash (cash is emitted above, with its account).
    FOR p IN EXECUTE format(
        'SELECT x.*, g.businessdate, g.sourcetype, g.sourceid, g.sourcenumber, g.partyname, g.status
         FROM   public.fn%sfa_positions($1, $2, $3) x
         JOIN   public.sp%sfinancialactivity_get($1, $2, $3) g ON g.eventkey = x.eventkey
         WHERE  (x.eventkey = ANY($4) OR x.eventkey LIKE ANY($5)) AND x.positiontype <> ''Cash''', v_fam, v_fam)
        USING p_farmid, p_from, COALESCE(p_to, p_from), p_keys, p_patterns
    LOOP
        IF COALESCE(p.increaseamount, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial', 'position:' || p.positiontype, p.positionname,
                p.increaseamount, NULL, NULL,
                -- a negative amount (a reversed posting) turns the direction round
                CASE WHEN p.increaseamount > 0 THEN 'increase' ELSE 'decrease' END, p.businessdate::timestamp, p.sourcetype, p.sourceid::text,
                p.sourcenumber, p_relationship, 'verified', NULL, NULL, p.explanation, p.partyname, p.status, NULL, 40);
        END IF;
        IF COALESCE(p.decreaseamount, 0) <> 0 THEN
            RETURN NEXT public.fnti_effect(p_kind, 'financial', 'position:' || p.positiontype, p.positionname,
                p.decreaseamount, NULL, NULL,
                CASE WHEN p.decreaseamount > 0 THEN 'decrease' ELSE 'increase' END, p.businessdate::timestamp, p.sourcetype, p.sourceid::text,
                p.sourcenumber, p_relationship, 'verified', NULL, NULL, p.explanation, p.partyname, p.status, NULL, 41);
        END IF;
    END LOOP;
END;
$function$;

COMMENT ON TYPE public.ti_effect IS
    '656 Transaction Impact Explorer: one explained effect of one transaction. Read-only contract; never stored.';
COMMENT ON FUNCTION public.fnti_fa_effects(text, text, date, date, text[], text, text, text[]) IS
    '656: financial legs of the given Financial Activity event keys (= Cash Flow + P&L amounts). Read-only.';

COMMIT;
