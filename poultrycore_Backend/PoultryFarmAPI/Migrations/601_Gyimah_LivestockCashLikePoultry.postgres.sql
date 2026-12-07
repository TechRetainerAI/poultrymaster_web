-- 601: Livestock cash accounts, transfers, reconciliation and cash flow like
-- poultry's (235/252/253/254 and the Cash Flow page).
--
--   * CLEARING: every cash entry can be ticked as cleared (it showed on the
--     bank / MoMo statement). A cost-only change like this is not locked by a
--     closed day (464), the same as 599 did for stock.
--   * ADJUSTMENTS (ADJ-0001): an opening balance or a correction typed in,
--     reversible. A correction counts like a count difference on P&L.
--   * TRANSFERS: numbered (TR-0001) with a reference; can wait as a Draft and
--     be Approved (the money moves then). The fee stays (livestock extra).
--   * RECONCILIATION: Draft -> Posted -> Reversed, numbered (REC-0001), with a
--     reason; posting writes the difference (463) and ticks the entries the
--     count found as cleared.
--   * CASH ACCOUNTS: the list shows calculated balance, last count and entry
--     count; an account with no entries can be deleted.
--   * CASH FLOW: every cash entry in a period with a running balance and its
--     flow group (operating, owner, financing, investing, transfer), and
--     poultry's totals (opening, in, out, closing, cash at hand, customer and
--     supplier balances).
-- Safe to re-run.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Clearing
-- ---------------------------------------------------------------------------
ALTER TABLE livestockcashtransactions ADD COLUMN IF NOT EXISTS cleared boolean NOT NULL DEFAULT FALSE;
ALTER TABLE livestockcashtransactions ADD COLUMN IF NOT EXISTS clearedat timestamp;
ALTER TABLE livestockcashtransactions ADD COLUMN IF NOT EXISTS clearedby text;

DROP TRIGGER IF EXISTS trglivestockcashtransactions_closedday ON livestockcashtransactions;
CREATE TRIGGER trglivestockcashtransactions_closedday
    BEFORE INSERT OR UPDATE OF txdate, amount, accountid, category, reversedat, sourcetype, sourceid, farmid
    ON livestockcashtransactions FOR EACH ROW EXECUTE FUNCTION trglivestock_closedday('txdate');

CREATE OR REPLACE FUNCTION public.splivestockcash_setcleared(p_farmid text, p_txid integer, p_cleared boolean, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    UPDATE livestockcashtransactions SET cleared = COALESCE(p_cleared, FALSE),
        clearedat = CASE WHEN p_cleared THEN (now() at time zone 'utc') END, clearedby = CASE WHEN p_cleared THEN p_by END
    WHERE txid = p_txid AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'That entry was not found.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- ---------------------------------------------------------------------------
-- 2. Cash adjustments
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS livestockcashadjustments (
    adjustmentid  serial PRIMARY KEY,
    farmid        text NOT NULL,
    adjnumber     text NOT NULL,
    accountid     integer NOT NULL REFERENCES livestockcashaccounts(accountid),
    adjdate       date NOT NULL,
    kind          text NOT NULL CHECK (kind IN ('OpeningBalance', 'Correction')),
    amount        numeric(14,2) NOT NULL CHECK (amount <> 0),          -- + in, - out
    reason        text NOT NULL,
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcashadjustments_number ON livestockcashadjustments (farmid, adjnumber);

-- p_a: {accountId, date, kind, amount (signed), reason}
CREATE OR REPLACE FUNCTION public.splivestockcash_adjust(p_farmid text, p_a jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer; v_amt numeric := round(NULLIF(p_a->>'amount', '')::numeric, 2); v_kind text := COALESCE(NULLIF(p_a->>'kind', ''), 'Correction');
        v_date date := COALESCE(NULLIF(p_a->>'date', '')::date, (now() at time zone 'utc')::date);
BEGIN
    IF v_kind NOT IN ('OpeningBalance', 'Correction') THEN RAISE EXCEPTION 'Choose what kind of adjustment this is.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt = 0 THEN RAISE EXCEPTION 'Enter the amount (minus when money goes out).' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_a->>'reason'), '') IS NULL THEN RAISE EXCEPTION 'Say what happened.' USING ERRCODE = 'P0001'; END IF;
    IF NOT EXISTS (SELECT 1 FROM livestockcashaccounts WHERE accountid = NULLIF(p_a->>'accountId', '')::int AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'Choose the cash account.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO livestockcashadjustments (farmid, adjnumber, accountid, adjdate, kind, amount, reason, createdby)
    VALUES (p_farmid, fnlivestock_nextnumber('livestockcashadjustments', 'adjnumber', p_farmid, 'ADJ'), (p_a->>'accountId')::int, v_date, v_kind, v_amt,
            btrim(p_a->>'reason'), p_by)
    RETURNING adjustmentid INTO v_id;
    -- A correction may take the account below zero: it is what is there (as a count does).
    INSERT INTO livestockcashtransactions (farmid, accountid, txdate, amount, category, description, sourcetype, sourceid, createdby)
    VALUES (p_farmid, (p_a->>'accountId')::int, v_date, v_amt, CASE v_kind WHEN 'Correction' THEN 'CashDifference' ELSE 'OpeningBalance' END,
            CASE v_kind WHEN 'Correction' THEN 'Correction: ' ELSE 'Opening balance: ' END || btrim(p_a->>'reason'), 'CashAdjustment', v_id, p_by);
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockcash_adjustreverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is reversed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockcashadjustments SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE adjustmentid = p_id AND farmid = p_farmid AND reversedat IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'That adjustment was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fnlivestock_reversecash('CashAdjustment', p_id, p_by, btrim(p_reason));
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Transfers: number, reference, Draft -> Approved
-- ---------------------------------------------------------------------------
ALTER TABLE livestockcashtransfers ADD COLUMN IF NOT EXISTS transfernumber text;
ALTER TABLE livestockcashtransfers ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE livestockcashtransfers ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Approved';
ALTER TABLE livestockcashtransfers ADD COLUMN IF NOT EXISTS approvedat timestamp;
ALTER TABLE livestockcashtransfers ADD COLUMN IF NOT EXISTS approvedby text;
ALTER TABLE livestockcashtransfers DROP CONSTRAINT IF EXISTS livestockcashtransfers_status_check;
ALTER TABLE livestockcashtransfers ADD CONSTRAINT livestockcashtransfers_status_check CHECK (status IN ('Draft', 'Approved', 'Cancelled'));
UPDATE livestockcashtransfers t SET transfernumber = 'TR-' || lpad(x.n::text, 4, '0')
FROM (SELECT transferid, row_number() OVER (PARTITION BY farmid ORDER BY transferdate, transferid) AS n FROM livestockcashtransfers) x
WHERE x.transferid = t.transferid AND t.transfernumber IS NULL;
UPDATE livestockcashtransfers SET approvedat = createdat, approvedby = createdby WHERE approvedat IS NULL AND status = 'Approved';
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcashtransfers_number ON livestockcashtransfers (farmid, transfernumber);

-- Moves the money of a transfer row (463's posting, from a row).
CREATE OR REPLACE FUNCTION public.fnlivestock_transfermove(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_t livestockcashtransfers%ROWTYPE; v_fn text; v_tn text;
BEGIN
    SELECT * INTO v_t FROM livestockcashtransfers WHERE transferid = p_id;
    SELECT name INTO v_fn FROM livestockcashaccounts WHERE accountid = v_t.fromaccountid;
    SELECT name INTO v_tn FROM livestockcashaccounts WHERE accountid = v_t.toaccountid;
    PERFORM splivestockcash_post(p_farmid, v_t.fromaccountid, v_t.transferdate, -v_t.amount, 'Transfer', v_t.transfernumber || ': moved to ' || v_tn, p_by, 'Transfer', p_id);
    PERFORM splivestockcash_post(p_farmid, v_t.toaccountid, v_t.transferdate, v_t.amount, 'Transfer', v_t.transfernumber || ': moved from ' || v_fn, p_by, 'Transfer', p_id);
    IF v_t.fee > 0 THEN
        UPDATE livestockcashtransfers SET feeexpenseid = splivestockexpense_post(p_farmid, jsonb_build_object(
            'date', v_t.transferdate, 'category', 'Fees', 'description', 'Transfer fee: ' || v_fn || ' to ' || v_tn,
            'amount', v_t.fee, 'accountId', v_t.fromaccountid), p_by)
        WHERE transferid = p_id;
    END IF;
END
$f$;

-- p_t: {fromAccountId, toAccountId, amount, fee, date, reference, notes, asDraft}
CREATE OR REPLACE FUNCTION public.splivestocktransfer_post(p_farmid text, p_t jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_from integer := NULLIF(p_t->>'fromAccountId', '')::int; v_to integer := NULLIF(p_t->>'toAccountId', '')::int;
    v_amt numeric := round(NULLIF(p_t->>'amount', '')::numeric, 2); v_fee numeric := round(COALESCE(NULLIF(p_t->>'fee', '')::numeric, 0), 2);
    v_date date := COALESCE(NULLIF(p_t->>'date', '')::date, (now() at time zone 'utc')::date);
    v_draft boolean := COALESCE((p_t->>'asDraft')::boolean, FALSE); v_id integer;
BEGIN
    IF v_from IS NULL OR v_to IS NULL OR v_from = v_to THEN RAISE EXCEPTION 'Choose two different accounts.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount moved.' USING ERRCODE = 'P0001'; END IF;
    IF v_fee < 0 THEN RAISE EXCEPTION 'The fee cannot be negative.' USING ERRCODE = 'P0001'; END IF;
    IF (SELECT count(*) FROM livestockcashaccounts WHERE accountid IN (v_from, v_to) AND farmid = p_farmid) <> 2 THEN
        RAISE EXCEPTION 'That account was not found.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO livestockcashtransfers (farmid, transferdate, fromaccountid, toaccountid, amount, fee, notes, createdby, transfernumber, reference, status,
                                        approvedat, approvedby)
    VALUES (p_farmid, v_date, v_from, v_to, v_amt, v_fee, NULLIF(btrim(p_t->>'notes'), ''), p_by,
            fnlivestock_nextnumber('livestockcashtransfers', 'transfernumber', p_farmid, 'TR'), NULLIF(btrim(p_t->>'reference'), ''),
            CASE WHEN v_draft THEN 'Draft' ELSE 'Approved' END,
            CASE WHEN v_draft THEN NULL ELSE (now() at time zone 'utc') END, CASE WHEN v_draft THEN NULL ELSE p_by END)
    RETURNING transferid INTO v_id;
    IF NOT v_draft THEN PERFORM fnlivestock_transfermove(p_farmid, v_id, p_by); END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestocktransfer_approve(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    UPDATE livestockcashtransfers SET status = 'Approved', approvedat = (now() at time zone 'utc'), approvedby = p_by
    WHERE transferid = p_id AND farmid = p_farmid AND status = 'Draft' AND reversedat IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft transfer can be approved.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fnlivestock_transfermove(p_farmid, p_id, p_by);
END
$f$;

-- Reversing (463's) a draft just cancels it.
CREATE OR REPLACE FUNCTION public.splivestocktransfer_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_t livestockcashtransfers%ROWTYPE;
BEGIN
    SELECT * INTO v_t FROM livestockcashtransfers WHERE transferid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_t.reversedat IS NOT NULL OR v_t.status = 'Cancelled' THEN
        RAISE EXCEPTION 'That transfer was not found or is already reversed.' USING ERRCODE = 'P0001';
    END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is being reversed.' USING ERRCODE = 'P0001'; END IF;
    IF v_t.status = 'Draft' THEN
        UPDATE livestockcashtransfers SET status = 'Cancelled', reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE transferid = p_id;
        RETURN;
    END IF;
    IF fnlivestock_cashbalance(v_t.toaccountid) < v_t.amount
       AND NOT (SELECT allownegative FROM livestockcashaccounts WHERE accountid = v_t.toaccountid) THEN
        RAISE EXCEPTION 'The receiving account no longer holds this money.' USING ERRCODE = 'LV004';
    END IF;
    UPDATE livestockcashtransfers SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE transferid = p_id;
    PERFORM fnlivestock_reversecash('Transfer', p_id, p_by, btrim(p_reason));
    IF v_t.feeexpenseid IS NOT NULL THEN PERFORM splivestockexpense_reverse(p_farmid, v_t.feeexpenseid, btrim(p_reason), p_by); END IF;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestocktransfer_list(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'transferId', t.transferid, 'transferNumber', t.transfernumber, 'date', t.transferdate, 'fromAccountId', t.fromaccountid, 'fromName', fa.name,
        'toAccountId', t.toaccountid, 'toName', ta.name, 'amount', t.amount, 'fee', t.fee, 'reference', t.reference, 'notes', t.notes,
        'status', CASE WHEN t.status = 'Approved' AND t.reversedat IS NOT NULL THEN 'Reversed' ELSE t.status END,
        'createdBy', t.createdby, 'createdAt', t.createdat, 'approvedBy', t.approvedby, 'approvedAt', t.approvedat,
        'reversedAt', t.reversedat, 'reverseReason', t.reversereason)
        ORDER BY t.transferdate DESC, t.transferid DESC), '[]'::jsonb)
    FROM livestockcashtransfers t
    JOIN livestockcashaccounts fa ON fa.accountid = t.fromaccountid
    JOIN livestockcashaccounts ta ON ta.accountid = t.toaccountid
    WHERE t.farmid = p_farmid;
$f$;

-- ---------------------------------------------------------------------------
-- 5. Reconciliation: Draft -> Posted -> Reversed
-- ---------------------------------------------------------------------------
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS reference text;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS reason text;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'Posted';
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS clearedtxids integer[] NOT NULL DEFAULT '{}';
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS postedat timestamp;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS postedby text;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS updatedat timestamp;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS reversedat timestamp;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS reversedby text;
ALTER TABLE livestockcashreconciliations ADD COLUMN IF NOT EXISTS reversereason text;
ALTER TABLE livestockcashreconciliations DROP CONSTRAINT IF EXISTS livestockcashreconciliations_status_check;
ALTER TABLE livestockcashreconciliations ADD CONSTRAINT livestockcashreconciliations_status_check CHECK (status IN ('Draft', 'Posted', 'Reversed'));
UPDATE livestockcashreconciliations r SET reference = 'REC-' || lpad(x.n::text, 4, '0')
FROM (SELECT reconid, row_number() OVER (PARTITION BY farmid ORDER BY recondate, reconid) AS n FROM livestockcashreconciliations) x
WHERE x.reconid = r.reconid AND r.reference IS NULL;
UPDATE livestockcashreconciliations SET postedat = createdat, postedby = createdby WHERE postedat IS NULL AND status = 'Posted';
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcashrecon_reference ON livestockcashreconciliations (farmid, reference);
-- One open draft per account.
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockcashrecon_draft ON livestockcashreconciliations (accountid) WHERE status = 'Draft';

-- Saves (or replaces) the account's draft count. p_r: {accountId, date, counted, reason, notes, clearedTxIds}
CREATE OR REPLACE FUNCTION public.splivestockreconcile_savedraft(p_farmid text, p_r jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_acc integer := NULLIF(p_r->>'accountId', '')::int; v_date date := COALESCE(NULLIF(p_r->>'date', '')::date, (now() at time zone 'utc')::date);
        v_counted numeric := round(NULLIF(p_r->>'counted', '')::numeric, 2); v_a livestockcashaccounts%ROWTYPE; v_book numeric; v_id integer;
        v_ids integer[] := ARRAY(SELECT (x)::int FROM jsonb_array_elements_text(COALESCE(p_r->'clearedTxIds', '[]'::jsonb)) x);
BEGIN
    SELECT * INTO v_a FROM livestockcashaccounts WHERE accountid = v_acc AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'That account was not found.' USING ERRCODE = 'P0001'; END IF;
    IF v_counted IS NULL THEN RAISE EXCEPTION 'Enter what you counted.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > (now() at time zone 'utc')::date OR v_date < v_a.openingdate THEN
        RAISE EXCEPTION 'Enter a date between the account''s opening and today.' USING ERRCODE = 'P0001';
    END IF;
    v_book := fnlivestock_cashbalanceasof(v_acc, v_date);
    SELECT reconid INTO v_id FROM livestockcashreconciliations WHERE accountid = v_acc AND status = 'Draft' FOR UPDATE;
    IF v_id IS NULL THEN
        INSERT INTO livestockcashreconciliations (farmid, accountid, recondate, booked, counted, difference, notes, createdby, reference, reason, status, clearedtxids)
        VALUES (p_farmid, v_acc, v_date, v_book, v_counted, round(v_counted - v_book, 2), NULLIF(btrim(p_r->>'notes'), ''), p_by,
                fnlivestock_nextnumber('livestockcashreconciliations', 'reference', p_farmid, 'REC'), NULLIF(btrim(p_r->>'reason'), ''), 'Draft', v_ids)
        RETURNING reconid INTO v_id;
    ELSE
        UPDATE livestockcashreconciliations SET recondate = v_date, booked = v_book, counted = v_counted, difference = round(v_counted - v_book, 2),
            notes = NULLIF(btrim(p_r->>'notes'), ''), reason = NULLIF(btrim(p_r->>'reason'), ''), clearedtxids = v_ids,
            updatedat = (now() at time zone 'utc')
        WHERE reconid = v_id;
    END IF;
    RETURN jsonb_build_object('reconId', v_id, 'booked', v_book, 'counted', v_counted, 'difference', round(v_counted - v_book, 2));
END
$f$;

-- Posts a draft: the difference (worked out again on today's books) is written and the ticked entries cleared.
CREATE OR REPLACE FUNCTION public.splivestockreconcile_postdraft(p_farmid text, p_id integer, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_r livestockcashreconciliations%ROWTYPE; v_book numeric; v_diff numeric;
BEGIN
    SELECT * INTO v_r FROM livestockcashreconciliations WHERE reconid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_r.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft count can be posted.' USING ERRCODE = 'P0001'; END IF;
    v_book := fnlivestock_cashbalanceasof(v_r.accountid, v_r.recondate);
    v_diff := round(v_r.counted - v_book, 2);
    IF v_diff <> 0 AND COALESCE(NULLIF(btrim(v_r.reason), ''), NULLIF(btrim(v_r.notes), '')) IS NULL THEN
        RAISE EXCEPTION 'The count is % % than the books. Say why.', to_char(abs(v_diff), 'FM999,999,999,990.00'),
            CASE WHEN v_diff < 0 THEN 'less' ELSE 'more' END USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestockcashreconciliations SET status = 'Posted', booked = v_book, difference = v_diff, postedat = (now() at time zone 'utc'), postedby = p_by
    WHERE reconid = p_id;
    IF v_diff <> 0 THEN
        INSERT INTO livestockcashtransactions (farmid, accountid, txdate, amount, category, description, sourcetype, sourceid, createdby, cleared, clearedat, clearedby)
        VALUES (p_farmid, v_r.accountid, v_r.recondate, v_diff, 'CashDifference',
                CASE WHEN v_diff < 0 THEN 'Short at count' ELSE 'Over at count' END || ' (' || v_r.reference || '): ' || COALESCE(v_r.reason, v_r.notes, ''),
                'Reconciliation', p_id, p_by, TRUE, (now() at time zone 'utc'), p_by);
    END IF;
    UPDATE livestockcashtransactions SET cleared = TRUE, clearedat = (now() at time zone 'utc'), clearedby = p_by
    WHERE txid = ANY (v_r.clearedtxids) AND accountid = v_r.accountid AND NOT cleared;
    RETURN jsonb_build_object('reconId', p_id, 'booked', v_book, 'counted', v_r.counted, 'difference', v_diff, 'balance', fnlivestock_cashbalance(v_r.accountid));
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockreconcile_deletedraft(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    DELETE FROM livestockcashreconciliations WHERE reconid = p_id AND farmid = p_farmid AND status = 'Draft';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft count can be deleted.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockreconcile_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is reversed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockcashreconciliations SET status = 'Reversed', reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE reconid = p_id AND farmid = p_farmid AND status = 'Posted';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a posted count can be reversed.' USING ERRCODE = 'P0001'; END IF;
    PERFORM fnlivestock_reversecash('Reconciliation', p_id, p_by, btrim(p_reason));
END
$f$;

-- 463's one-step count still works: a draft posted at once.
CREATE OR REPLACE FUNCTION public.splivestockreconcile_post(p_farmid text, p_accountid integer, p_date date, p_counted numeric,
    p_notes text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_d jsonb;
BEGIN
    v_d := splivestockreconcile_savedraft(p_farmid, jsonb_build_object('accountId', p_accountid, 'date', p_date, 'counted', p_counted, 'notes', p_notes), p_by);
    RETURN splivestockreconcile_postdraft(p_farmid, (v_d->>'reconId')::int, p_by);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockreconcile_list(p_farmid text, p_accountid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('reconId', r.reconid, 'reference', r.reference, 'accountId', r.accountid, 'accountName', a.name,
        'date', r.recondate, 'booked', r.booked, 'counted', r.counted, 'difference', r.difference, 'reason', r.reason, 'notes', r.notes,
        'status', r.status, 'clearedTxIds', to_jsonb(r.clearedtxids), 'createdBy', r.createdby, 'createdAt', r.createdat,
        'postedBy', r.postedby, 'postedAt', r.postedat, 'reversedAt', r.reversedat, 'reverseReason', r.reversereason)
        ORDER BY (r.status = 'Draft') DESC, r.recondate DESC, r.reconid DESC), '[]'::jsonb)
    FROM livestockcashreconciliations r JOIN livestockcashaccounts a ON a.accountid = r.accountid
    WHERE r.farmid = p_farmid AND (p_accountid IS NULL OR r.accountid = p_accountid);
$f$;

-- Entries not yet cleared on an account up to a date (what a count ticks).
CREATE OR REPLACE FUNCTION public.splivestockcash_uncleared(p_farmid text, p_accountid integer, p_to date DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object('txId', t.txid, 'date', t.txdate, 'amount', t.amount, 'category', t.category,
        'description', t.description) ORDER BY t.txdate, t.txid), '[]'::jsonb)
    FROM livestockcashtransactions t
    WHERE t.farmid = p_farmid AND t.accountid = p_accountid AND t.reversedat IS NULL AND NOT t.cleared
      AND (p_to IS NULL OR t.txdate <= p_to);
$f$;

-- ---------------------------------------------------------------------------
-- 3. Cash accounts
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockcashaccount_listfull(p_farmid text, p_includeinactive boolean DEFAULT FALSE)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'accountId', a.accountid, 'name', a.name, 'accountType', a.accounttype, 'openingBalance', a.openingbalance, 'openingDate', a.openingdate,
        'allowNegative', a.allownegative, 'isDefault', a.isdefault, 'isActive', a.isactive, 'notes', a.notes,
        'balance', fnlivestock_cashbalance(a.accountid),
        'clearedBalance', a.openingbalance + COALESCE((SELECT SUM(t.amount) FROM livestockcashtransactions t WHERE t.accountid = a.accountid AND t.reversedat IS NULL AND t.cleared), 0),
        'unclearedCount', (SELECT count(*) FROM livestockcashtransactions t WHERE t.accountid = a.accountid AND t.reversedat IS NULL AND NOT t.cleared),
        'transactionCount', (SELECT count(*) FROM livestockcashtransactions t WHERE t.accountid = a.accountid),
        'hasTransactions', EXISTS (SELECT 1 FROM livestockcashtransactions t WHERE t.accountid = a.accountid),
        'lastReconciled', (SELECT jsonb_build_object('date', r.recondate, 'counted', r.counted, 'difference', r.difference)
                           FROM livestockcashreconciliations r WHERE r.accountid = a.accountid AND r.status = 'Posted'
                           ORDER BY r.recondate DESC, r.reconid DESC LIMIT 1)
        ) ORDER BY a.isactive DESC, a.isdefault DESC, lower(a.name)), '[]'::jsonb)
    FROM livestockcashaccounts a WHERE a.farmid = p_farmid AND (p_includeinactive OR a.isactive);
$f$;

CREATE OR REPLACE FUNCTION public.splivestockcashaccount_delete(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    IF EXISTS (SELECT 1 FROM livestockcashtransactions WHERE accountid = p_id) THEN
        RAISE EXCEPTION 'Money has moved through this account. Close it instead, so its history stays.' USING ERRCODE = 'P0001';
    END IF;
    DELETE FROM livestockcashaccounts WHERE accountid = p_id AND farmid = p_farmid;
    IF NOT FOUND THEN RAISE EXCEPTION 'That account was not found.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- ---------------------------------------------------------------------------
-- 6. Cash flow: every entry with a running balance, and poultry's totals
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fnlivestock_flowgroup(p_category text, p_amount numeric)
 RETURNS text LANGUAGE sql IMMUTABLE AS $f$
    SELECT CASE
        WHEN p_category = 'Transfer' THEN 'Transfer'
        WHEN p_category = 'OwnerIn' THEN 'CapitalIn'
        WHEN p_category = 'OwnerOut' THEN 'CapitalOut'
        WHEN p_category IN ('LoanIn', 'LoanRepayment') THEN CASE WHEN p_amount > 0 THEN 'FinancingIn' ELSE 'FinancingOut' END
        WHEN p_category IN ('AssetPurchase', 'AssetSale') THEN CASE WHEN p_amount > 0 THEN 'InvestingIn' ELSE 'InvestingOut' END
        WHEN p_category IN ('StaffLoan', 'StaffLoanRepayment', 'EmployeeCredit', 'CustomerAdvance', 'CustomerRefund', 'SupplierRefund', 'OpeningBalance')
             THEN CASE WHEN p_amount > 0 THEN 'OtherIn' ELSE 'OtherOut' END
        ELSE CASE WHEN p_amount > 0 THEN 'OperatingIn' ELSE 'OperatingOut' END END;
$f$;

-- p_filter: {from, to, accountId}
CREATE OR REPLACE FUNCTION public.splivestock_cashflowrows(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH p AS (SELECT COALESCE(NULLIF(p_filter->>'from', '')::date, '1900-01-01'::date) AS d1,
                      COALESCE(NULLIF(p_filter->>'to', '')::date, (now() at time zone 'utc')::date) AS d2,
                      NULLIF(p_filter->>'accountId', '')::int AS acc),
         a AS (SELECT * FROM livestockcashaccounts x, p WHERE x.farmid = p_farmid AND (p.acc IS NULL OR x.accountid = p.acc)),
         opening AS (SELECT COALESCE(SUM(CASE WHEN a.openingdate < a.d1 THEN fnlivestock_cashbalanceasof(a.accountid, a.d1 - 1)
                                              WHEN a.openingdate <= a.d2 THEN a.openingbalance ELSE 0 END), 0) AS v FROM a),
         t AS (SELECT t.*, ac.name AS accountname, fnlivestock_flowgroup(t.category, t.amount) AS grp
               FROM livestockcashtransactions t JOIN a ac ON ac.accountid = t.accountid, p
               WHERE t.reversedat IS NULL AND t.txdate BETWEEN p.d1 AND p.d2)
    SELECT jsonb_build_object(
        'summary', jsonb_build_object(
            'opening', (SELECT v FROM opening),
            'moneyIn', COALESCE((SELECT SUM(amount) FROM t WHERE amount > 0 AND grp <> 'Transfer'), 0),
            'moneyOut', COALESCE((SELECT -SUM(amount) FROM t WHERE amount < 0 AND grp <> 'Transfer'), 0),
            'operatingIn', COALESCE((SELECT SUM(amount) FROM t WHERE grp = 'OperatingIn'), 0),
            'operatingOut', COALESCE((SELECT -SUM(amount) FROM t WHERE grp = 'OperatingOut'), 0),
            'financingIn', COALESCE((SELECT SUM(amount) FROM t WHERE grp IN ('FinancingIn', 'CapitalIn')), 0),
            'financingOut', COALESCE((SELECT -SUM(amount) FROM t WHERE grp IN ('FinancingOut', 'CapitalOut')), 0),
            'investingIn', COALESCE((SELECT SUM(amount) FROM t WHERE grp = 'InvestingIn'), 0),
            'investingOut', COALESCE((SELECT -SUM(amount) FROM t WHERE grp = 'InvestingOut'), 0),
            'transferVolume', COALESCE((SELECT SUM(amount) FROM t WHERE grp = 'Transfer' AND amount > 0), 0),
            'closing', (SELECT v FROM opening) + COALESCE((SELECT SUM(amount) FROM t), 0),
            'cashAtHand', (SELECT COALESCE(SUM(fnlivestock_cashbalance(accountid)), 0) FROM a),
            'customerBalances', COALESCE((SELECT SUM(balance) FROM fnlivestockbal_docs(p_farmid, 'customer') WHERE balance > 0), 0),
            'supplierBalances', COALESCE((SELECT SUM(balance) FROM fnlivestockbal_docs(p_farmid, 'supplier') WHERE balance > 0), 0)),
        'inByCategory', (SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'amount', s) ORDER BY s DESC), '[]'::jsonb)
                         FROM (SELECT category, SUM(amount) AS s FROM t WHERE amount > 0 AND grp <> 'Transfer' GROUP BY category) x),
        'outByCategory', (SELECT COALESCE(jsonb_agg(jsonb_build_object('category', category, 'amount', s) ORDER BY s DESC), '[]'::jsonb)
                          FROM (SELECT category, -SUM(amount) AS s FROM t WHERE amount < 0 AND grp <> 'Transfer' GROUP BY category) x),
        'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'txId', y.txid, 'date', y.txdate, 'createdAt', y.createdat, 'accountId', y.accountid, 'accountName', y.accountname,
                    'category', y.category, 'flowGroup', y.grp, 'description', y.description, 'moneyIn', GREATEST(y.amount, 0),
                    'moneyOut', GREATEST(-y.amount, 0), 'running', y.running, 'sourceType', y.sourcetype, 'sourceId', y.sourceid,
                    'cleared', y.cleared) ORDER BY y.txdate DESC, y.txid DESC), '[]'::jsonb)
                 FROM (SELECT t.*, (SELECT v FROM opening) + SUM(t.amount) OVER (ORDER BY t.txdate, t.txid) AS running FROM t) y));
$f$;

COMMIT;
