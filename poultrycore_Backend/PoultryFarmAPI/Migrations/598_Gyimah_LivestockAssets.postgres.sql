-- 598: Livestock Capital Investments / Assets, like poultry's (270-273, 313).
--
--   * Each asset gets a number (CI-0001), any category (the 463 list is the
--     default, no longer the only choice), a location, serial number,
--     description, supplier and in-service date, and can be EDITED.
--   * Bought partly or wholly on credit: what is not paid now becomes a
--     SUPPLIER DEBT (594) -- a capital purchase owed is a liability, never an
--     expense -- so it shows and is paid on Supplier Balances.
--   * Added costs (livestockassetcosts): delivery, installation, an upgrade.
--     Capitalised: they raise what is depreciated. Reversible.
--   * Correct original cost: change what it cost, with a reason; the cash
--     moves with it when it was paid in full at purchase.
--   * Depreciation stays worked out straight-line by day (463) -- now on
--     cost + added costs -- and the history shows it month by month.
-- Safe to re-run.

BEGIN;

ALTER TABLE livestockassets DROP CONSTRAINT IF EXISTS livestockassets_category_check;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS assetnumber text;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS serialnumber text;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS description text;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS supplierid integer REFERENCES supplier(supplierid);
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS inservicedate date;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS paidnow numeric(14,2);
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS debtid integer REFERENCES livestocksupplierdebts(debtid);
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS updatedat timestamp;
ALTER TABLE livestockassets ADD COLUMN IF NOT EXISTS updatedby text;

UPDATE livestockassets a SET assetnumber = 'CI-' || lpad(x.n::text, 4, '0')
FROM (SELECT assetid, row_number() OVER (PARTITION BY farmid ORDER BY acquireddate, assetid) AS n FROM livestockassets) x
WHERE x.assetid = a.assetid AND a.assetnumber IS NULL;
UPDATE livestockassets SET paidnow = CASE WHEN accountid IS NULL THEN 0 ELSE cost END WHERE paidnow IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockassets_number ON livestockassets (farmid, assetnumber);

CREATE TABLE IF NOT EXISTS livestockassetcosts (
    costid        serial PRIMARY KEY,
    assetid       integer NOT NULL REFERENCES livestockassets(assetid),
    farmid        text NOT NULL,
    costdate      date NOT NULL,
    description   text NOT NULL,
    costcategory  text,
    amount        numeric(14,2) NOT NULL CHECK (amount > 0),
    supplierid    integer REFERENCES supplier(supplierid),
    paidnow       numeric(14,2) NOT NULL DEFAULT 0 CHECK (paidnow >= 0),
    accountid     integer REFERENCES livestockcashaccounts(accountid),
    method        text,
    debtid        integer REFERENCES livestocksupplierdebts(debtid),
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text,
    CHECK (paidnow <= amount)
);
CREATE INDEX IF NOT EXISTS ixlivestockassetcosts_asset ON livestockassetcosts (assetid) WHERE reversedat IS NULL;

CREATE TABLE IF NOT EXISTS livestockassetcorrections (
    correctionid serial PRIMARY KEY,
    assetid      integer NOT NULL REFERENCES livestockassets(assetid),
    oldcost      numeric(14,2) NOT NULL,
    newcost      numeric(14,2) NOT NULL,
    reason       text NOT NULL,
    createdat    timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby    text
);

CREATE OR REPLACE FUNCTION public.fnlivestock_assetaddedcost(p_assetid integer)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(amount), 0) FROM livestockassetcosts WHERE assetid = p_assetid AND reversedat IS NULL;
$f$;

-- Depreciation between two dates (replaces 463's): straight line by day on
-- cost + added costs, from the in-service date (or the purchase date).
CREATE OR REPLACE FUNCTION public.fnlivestock_depreciation(p_assetid integer, p_from date, p_to date)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT CASE WHEN a.usefulmonths IS NULL OR a.reversedat IS NOT NULL THEN 0 ELSE
        round(GREATEST(0, (LEAST(p_to, COALESCE(a.disposeddate, p_to),
                                 (COALESCE(a.inservicedate, a.acquireddate) + make_interval(months => a.usefulmonths))::date - 1)
                          - GREATEST(p_from, COALESCE(a.inservicedate, a.acquireddate)) + 1))
              * GREATEST(a.cost + fnlivestock_assetaddedcost(a.assetid) - a.salvagevalue, 0)
              / NULLIF(((COALESCE(a.inservicedate, a.acquireddate) + make_interval(months => a.usefulmonths))::date
                        - COALESCE(a.inservicedate, a.acquireddate)), 0), 2) END
    FROM livestockassets a WHERE a.assetid = p_assetid;
$f$;

CREATE OR REPLACE FUNCTION public.fnlivestock_bookvalue(p_assetid integer, p_date date)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT a.cost + fnlivestock_assetaddedcost(a.assetid) - fnlivestock_depreciation(a.assetid, a.acquireddate, p_date)
    FROM livestockassets a WHERE a.assetid = p_assetid;
$f$;

-- One asset, in the shape of poultry's register row + details view.
CREATE OR REPLACE FUNCTION public.fnlivestock_assetjson(p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH a AS (SELECT * FROM livestockassets WHERE assetid = p_id),
         t AS (SELECT COALESCE(a.disposeddate, (now() at time zone 'utc')::date) AS asof FROM a)
    SELECT jsonb_build_object(
        'assetId', a.assetid, 'assetNumber', a.assetnumber, 'name', a.name, 'category', a.category,
        'description', a.description, 'location', a.location, 'serialNumber', a.serialnumber, 'notes', a.notes,
        'supplierId', a.supplierid, 'supplierName', s.name, 'acquiredDate', a.acquireddate, 'inServiceDate', a.inservicedate,
        'cost', a.cost, 'addedCost', fnlivestock_assetaddedcost(a.assetid), 'totalCost', a.cost + fnlivestock_assetaddedcost(a.assetid),
        'salvageValue', a.salvagevalue, 'usefulMonths', a.usefulmonths,
        'monthlyDepreciation', CASE WHEN a.usefulmonths IS NULL THEN 0
                                    ELSE round(GREATEST(a.cost + fnlivestock_assetaddedcost(a.assetid) - a.salvagevalue, 0) / a.usefulmonths, 2) END,
        'depreciationToDate', fnlivestock_depreciation(a.assetid, a.acquireddate, t.asof),
        'bookValue', fnlivestock_bookvalue(a.assetid, t.asof),
        'paidNow', a.paidnow, 'accountId', a.accountid, 'accountName', ac.name, 'debtId', a.debtid,
        'owedToSupplier', CASE WHEN a.debtid IS NULL THEN 0 ELSE (SELECT amount - fnlivestock_supplierdebtpaid(debtid) FROM livestocksupplierdebts WHERE debtid = a.debtid AND reversedat IS NULL) END,
        'disposedDate', a.disposeddate, 'disposalAmount', a.disposalamount,
        'gainOnDisposal', CASE WHEN a.disposeddate IS NOT NULL THEN a.disposalamount - fnlivestock_bookvalue(a.assetid, a.disposeddate) END,
        'status', CASE WHEN a.reversedat IS NOT NULL THEN 'Reversed' WHEN a.disposeddate IS NOT NULL THEN 'Disposed'
                       WHEN a.usefulmonths IS NOT NULL AND fnlivestock_bookvalue(a.assetid, t.asof) <= a.salvagevalue THEN 'FullyDepreciated'
                       ELSE 'Active' END,
        'createdBy', a.createdby, 'createdAt', a.createdat, 'updatedAt', a.updatedat,
        'reversedAt', a.reversedat, 'reverseReason', a.reversereason,
        'costs', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', c.costid, 'costDate', c.costdate, 'description', c.description, 'costCategory', c.costcategory, 'amount', c.amount,
                'supplierName', cs.name, 'amountPaid', c.paidnow,
                'balance', CASE WHEN c.debtid IS NULL THEN 0 ELSE (SELECT amount - fnlivestock_supplierdebtpaid(debtid) FROM livestocksupplierdebts WHERE debtid = c.debtid) END,
                'paymentStatus', CASE WHEN c.paidnow >= c.amount THEN 'Paid' WHEN c.paidnow > 0 THEN 'Partial' ELSE 'Unpaid' END,
                'paymentMethod', c.method, 'cashAccountName', ca.name,
                'status', CASE WHEN c.reversedat IS NULL THEN 'Posted' ELSE 'Reversed' END,
                'createdBy', c.createdby, 'createdAt', c.createdat, 'reversedBy', c.reversedby, 'reversedAt', c.reversedat,
                'reversalReason', c.reversereason) ORDER BY c.costdate, c.costid), '[]'::jsonb)
            FROM livestockassetcosts c LEFT JOIN supplier cs ON cs.supplierid = c.supplierid
            LEFT JOIN livestockcashaccounts ca ON ca.accountid = c.accountid WHERE c.assetid = a.assetid),
        -- Month by month, as poultry's posted depreciation reads.
        'depreciation', CASE WHEN a.usefulmonths IS NULL OR a.reversedat IS NOT NULL THEN '[]'::jsonb ELSE (
            SELECT COALESCE(jsonb_agg(jsonb_build_object(
                'id', extract(year FROM m)::int * 100 + extract(month FROM m)::int,
                'periodStart', GREATEST(m::date, COALESCE(a.inservicedate, a.acquireddate)),
                'periodEnd', LEAST((m + interval '1 month - 1 day')::date, t.asof),
                'amount', fnlivestock_depreciation(a.assetid, m::date, LEAST((m + interval '1 month - 1 day')::date, t.asof)),
                'depreciationMethod', 'StraightLine', 'status', 'Posted', 'sourceType', 'Worked out',
                'accumulatedAfter', fnlivestock_depreciation(a.assetid, a.acquireddate, LEAST((m + interval '1 month - 1 day')::date, t.asof)),
                'bookValueAfter', fnlivestock_bookvalue(a.assetid, LEAST((m + interval '1 month - 1 day')::date, t.asof)))
                ORDER BY m), '[]'::jsonb)
            FROM generate_series(date_trunc('month', COALESCE(a.inservicedate, a.acquireddate)), date_trunc('month', t.asof), interval '1 month') m
            WHERE fnlivestock_depreciation(a.assetid, m::date, LEAST((m + interval '1 month - 1 day')::date, t.asof)) > 0) END)
    FROM a CROSS JOIN t
    LEFT JOIN supplier s ON s.supplierid = a.supplierid
    LEFT JOIN livestockcashaccounts ac ON ac.accountid = a.accountid;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockasset_list(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(fnlivestock_assetjson(a.assetid) - 'costs' - 'depreciation'
        ORDER BY (a.reversedat IS NULL AND a.disposeddate IS NULL) DESC, a.acquireddate DESC, a.assetid DESC), '[]'::jsonb)
    FROM livestockassets a WHERE a.farmid = p_farmid;
$f$;

CREATE OR REPLACE FUNCTION public.splivestockasset_get(p_farmid text, p_id integer)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM livestockassets WHERE assetid = p_id AND farmid = p_farmid) THEN
        RAISE EXCEPTION 'That asset was not found.' USING ERRCODE = 'P0001';
    END IF;
    RETURN fnlivestock_assetjson(p_id);
END
$f$;

-- What is owed for an asset or an added cost: a supplier debt.
CREATE OR REPLACE FUNCTION public.fnlivestock_assetdebt(p_farmid text, p_supplierid integer, p_amount numeric, p_date date, p_what text, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
    IF p_supplierid IS NULL THEN
        RAISE EXCEPTION 'Choose the supplier who is owed the rest.' USING ERRCODE = 'P0001';
    END IF;
    RETURN (splivestockdebt_post(p_farmid, 'supplier', jsonb_build_object('supplierId', p_supplierid, 'amount', p_amount,
        'debtDate', p_date, 'entryType', 'Other', 'description', p_what), p_by)->>'debtId')::int;
END
$f$;

-- New asset. p_a: {name, category, description, location, serialNumber, acquiredDate, inServiceDate, cost,
-- salvageValue, usefulMonths, supplierId, amountPaid (default: all of it when an account is given), accountId, notes}
CREATE OR REPLACE FUNCTION public.splivestockasset_create(p_farmid text, p_a jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v_id integer; v_cost numeric := round(NULLIF(p_a->>'cost', '')::numeric, 2); v_acc integer := NULLIF(p_a->>'accountId', '')::int;
    v_paid numeric; v_date date := NULLIF(p_a->>'acquiredDate', '')::date; v_cat text := NULLIF(btrim(p_a->>'category'), '');
    v_sup integer := NULLIF(p_a->>'supplierId', '')::int; v_debt integer;
BEGIN
    IF btrim(COALESCE(p_a->>'name', '')) = '' THEN RAISE EXCEPTION 'Name the asset.' USING ERRCODE = 'P0001'; END IF;
    IF v_cat IS NULL THEN RAISE EXCEPTION 'Choose the kind of asset.' USING ERRCODE = 'P0001'; END IF;
    IF v_cost IS NULL OR v_cost < 0 THEN RAISE EXCEPTION 'Enter what it cost.' USING ERRCODE = 'P0001'; END IF;
    IF v_date IS NULL THEN RAISE EXCEPTION 'Enter when it was bought.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(NULLIF(p_a->>'salvageValue', '')::numeric, 0) > v_cost THEN
        RAISE EXCEPTION 'What it will be worth at the end cannot be more than it cost.' USING ERRCODE = 'P0001';
    END IF;
    IF v_cat <> 'Land' AND NULLIF(p_a->>'usefulMonths', '') IS NULL THEN
        RAISE EXCEPTION 'Enter how many months it will be useful for.' USING ERRCODE = 'P0001';
    END IF;
    v_paid := round(COALESCE(NULLIF(p_a->>'amountPaid', '')::numeric, CASE WHEN v_acc IS NULL THEN 0 ELSE v_cost END), 2);
    IF v_paid < 0 OR v_paid > v_cost THEN RAISE EXCEPTION 'What is paid now must be between 0 and what it cost.' USING ERRCODE = 'P0001'; END IF;
    IF v_paid > 0 AND v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account it was paid from.' USING ERRCODE = 'P0001'; END IF;
    -- Nothing paid and no supplier: owned before the farm used the system (463's "already owned").
    IF v_paid < v_cost AND (v_sup IS NOT NULL OR v_paid > 0) THEN
        v_debt := fnlivestock_assetdebt(p_farmid, v_sup, v_cost - v_paid, v_date, 'Asset: ' || btrim(p_a->>'name'), p_by);
    END IF;
    INSERT INTO livestockassets (farmid, name, category, acquireddate, cost, salvagevalue, usefulmonths, accountid, notes, createdby,
                                 assetnumber, location, serialnumber, description, supplierid, inservicedate, paidnow, debtid)
    VALUES (p_farmid, btrim(p_a->>'name'), v_cat, v_date, v_cost, COALESCE(NULLIF(p_a->>'salvageValue', '')::numeric, 0),
            CASE WHEN v_cat = 'Land' THEN NULL ELSE NULLIF(p_a->>'usefulMonths', '')::int END,
            CASE WHEN v_paid > 0 THEN v_acc END, NULLIF(btrim(p_a->>'notes'), ''), p_by,
            fnlivestock_nextnumber('livestockassets', 'assetnumber', p_farmid, 'CI'),
            NULLIF(btrim(p_a->>'location'), ''), NULLIF(btrim(p_a->>'serialNumber'), ''), NULLIF(btrim(p_a->>'description'), ''),
            v_sup, NULLIF(p_a->>'inServiceDate', '')::date, v_paid, v_debt)
    RETURNING assetid INTO v_id;
    IF v_paid > 0 THEN
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, -v_paid, 'AssetPurchase', 'Bought ' || btrim(p_a->>'name'), p_by, 'Asset', v_id);
    END IF;
    RETURN fnlivestock_assetjson(v_id);
END
$f$;

-- 463's create keeps working (its accountId-or-nothing body).
CREATE OR REPLACE FUNCTION public.splivestockasset_post(p_farmid text, p_a jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
BEGIN
    RETURN (splivestockasset_create(p_farmid, p_a, p_by)->>'assetId')::int;
END
$f$;

-- Edit what does not move money. p_a: {name, category, description, location, serialNumber, inServiceDate, salvageValue, usefulMonths, notes}
CREATE OR REPLACE FUNCTION public.splivestockasset_update(p_farmid text, p_id integer, p_a jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_a livestockassets%ROWTYPE; v_cat text := NULLIF(btrim(p_a->>'category'), '');
BEGIN
    SELECT * INTO v_a FROM livestockassets WHERE assetid = p_id AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That asset was not found or is reversed.' USING ERRCODE = 'P0001'; END IF;
    IF btrim(COALESCE(p_a->>'name', '')) = '' THEN RAISE EXCEPTION 'Name the asset.' USING ERRCODE = 'P0001'; END IF;
    IF v_cat IS NULL THEN RAISE EXCEPTION 'Choose the kind of asset.' USING ERRCODE = 'P0001'; END IF;
    IF COALESCE(NULLIF(p_a->>'salvageValue', '')::numeric, 0) > v_a.cost + fnlivestock_assetaddedcost(p_id) THEN
        RAISE EXCEPTION 'What it will be worth at the end cannot be more than it cost.' USING ERRCODE = 'P0001';
    END IF;
    IF v_cat <> 'Land' AND NULLIF(p_a->>'usefulMonths', '') IS NULL THEN
        RAISE EXCEPTION 'Enter how many months it will be useful for.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE livestockassets SET name = btrim(p_a->>'name'), category = v_cat, description = NULLIF(btrim(p_a->>'description'), ''),
        location = NULLIF(btrim(p_a->>'location'), ''), serialnumber = NULLIF(btrim(p_a->>'serialNumber'), ''),
        inservicedate = NULLIF(p_a->>'inServiceDate', '')::date, salvagevalue = COALESCE(NULLIF(p_a->>'salvageValue', '')::numeric, 0),
        usefulmonths = CASE WHEN v_cat = 'Land' THEN NULL ELSE NULLIF(p_a->>'usefulMonths', '')::int END,
        notes = NULLIF(btrim(p_a->>'notes'), ''), updatedat = (now() at time zone 'utc'), updatedby = p_by
    WHERE assetid = p_id;
    RETURN fnlivestock_assetjson(p_id);
END
$f$;

-- An added (capitalised) cost. p_c: {costDate, description, costCategory, amount, supplierId, amountPaid, accountId, method}
CREATE OR REPLACE FUNCTION public.splivestockasset_addcost(p_farmid text, p_id integer, p_c jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE
    v_a livestockassets%ROWTYPE; v_amt numeric := round(NULLIF(p_c->>'amount', '')::numeric, 2);
    v_acc integer := NULLIF(p_c->>'accountId', '')::int; v_paid numeric; v_date date := COALESCE(NULLIF(p_c->>'costDate', '')::date, (now() at time zone 'utc')::date);
    v_cid integer; v_debt integer;
BEGIN
    SELECT * INTO v_a FROM livestockassets WHERE assetid = p_id AND farmid = p_farmid AND reversedat IS NULL AND disposeddate IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That asset was not found, is reversed or was sold.' USING ERRCODE = 'P0001'; END IF;
    IF v_amt IS NULL OR v_amt <= 0 THEN RAISE EXCEPTION 'Enter the amount.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_c->>'description'), '') IS NULL THEN RAISE EXCEPTION 'Say what the cost was for.' USING ERRCODE = 'P0001'; END IF;
    v_paid := round(COALESCE(NULLIF(p_c->>'amountPaid', '')::numeric, CASE WHEN v_acc IS NULL THEN 0 ELSE v_amt END), 2);
    IF v_paid < 0 OR v_paid > v_amt THEN RAISE EXCEPTION 'What is paid now must be between 0 and the amount.' USING ERRCODE = 'P0001'; END IF;
    IF v_paid > 0 AND v_acc IS NULL THEN RAISE EXCEPTION 'Choose the account it was paid from.' USING ERRCODE = 'P0001'; END IF;
    IF v_paid < v_amt THEN
        v_debt := fnlivestock_assetdebt(p_farmid, NULLIF(p_c->>'supplierId', '')::int, v_amt - v_paid, v_date,
            v_a.assetnumber || ': ' || btrim(p_c->>'description'), p_by);
    END IF;
    INSERT INTO livestockassetcosts (assetid, farmid, costdate, description, costcategory, amount, supplierid, paidnow, accountid, method, debtid, createdby)
    VALUES (p_id, p_farmid, v_date, btrim(p_c->>'description'), NULLIF(btrim(p_c->>'costCategory'), ''), v_amt,
            NULLIF(p_c->>'supplierId', '')::int, v_paid, CASE WHEN v_paid > 0 THEN v_acc END, NULLIF(btrim(p_c->>'method'), ''), v_debt, p_by)
    RETURNING costid INTO v_cid;
    IF v_paid > 0 THEN
        PERFORM splivestockcash_post(p_farmid, v_acc, v_date, -v_paid, 'AssetPurchase', v_a.assetnumber || ': ' || btrim(p_c->>'description'), p_by, 'AssetCost', v_cid);
    END IF;
    RETURN fnlivestock_assetjson(p_id);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockasset_reversecost(p_farmid text, p_costid integer, p_reason text, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_c livestockassetcosts%ROWTYPE;
BEGIN
    SELECT * INTO v_c FROM livestockassetcosts WHERE costid = p_costid AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That cost was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is reversed.' USING ERRCODE = 'P0001'; END IF;
    IF v_c.debtid IS NOT NULL THEN PERFORM splivestockdebt_reverse(p_farmid, 'supplier', v_c.debtid, p_reason, p_by); END IF;
    UPDATE livestockassetcosts SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE costid = p_costid;
    PERFORM fnlivestock_reversecash('AssetCost', p_costid, p_by, btrim(p_reason));
    RETURN fnlivestock_assetjson(v_c.assetid);
END
$f$;

-- Correct what it originally cost. The cash follows when it was paid in full
-- at purchase; with money still owed, the supplier debt is corrected instead
-- (refused once part of it is paid).
CREATE OR REPLACE FUNCTION public.splivestockasset_correctcost(p_farmid text, p_id integer, p_c jsonb, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_a livestockassets%ROWTYPE; v_new numeric := round(NULLIF(p_c->>'newAmount', '')::numeric, 2); v_reason text := NULLIF(btrim(p_c->>'reason'), '');
BEGIN
    SELECT * INTO v_a FROM livestockassets WHERE assetid = p_id AND farmid = p_farmid AND reversedat IS NULL AND disposeddate IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That asset was not found, is reversed or was sold.' USING ERRCODE = 'P0001'; END IF;
    IF v_new IS NULL OR v_new < 0 THEN RAISE EXCEPTION 'Enter the correct cost.' USING ERRCODE = 'P0001'; END IF;
    IF v_reason IS NULL THEN RAISE EXCEPTION 'Say why the cost is corrected.' USING ERRCODE = 'P0001'; END IF;
    IF v_new < v_a.salvagevalue THEN RAISE EXCEPTION 'It cannot cost less than what it will be worth at the end.' USING ERRCODE = 'P0001'; END IF;
    IF v_new = v_a.cost THEN RETURN fnlivestock_assetjson(p_id); END IF;
    IF v_a.debtid IS NULL AND v_a.paidnow = v_a.cost AND v_a.accountid IS NOT NULL THEN
        -- Paid in full: the payment moves to the corrected amount.
        PERFORM fnlivestock_reversecash('Asset', p_id, p_by, 'Cost corrected: ' || v_reason);
        IF v_new > 0 THEN
            PERFORM splivestockcash_post(p_farmid, v_a.accountid, v_a.acquireddate, -v_new, 'AssetPurchase', 'Bought ' || v_a.name, p_by, 'Asset', p_id);
        END IF;
        UPDATE livestockassets SET paidnow = v_new WHERE assetid = p_id;
    ELSIF v_a.debtid IS NOT NULL THEN
        IF fnlivestock_supplierdebtpaid(v_a.debtid) > 0 THEN
            RAISE EXCEPTION 'Part of what was owed for it has been paid. Reverse those payments first.' USING ERRCODE = 'P0001';
        END IF;
        IF v_new < v_a.paidnow THEN RAISE EXCEPTION 'It cannot cost less than was already paid for it.' USING ERRCODE = 'P0001'; END IF;
        UPDATE livestocksupplierdebts SET amount = v_new - v_a.paidnow WHERE debtid = v_a.debtid AND v_new - v_a.paidnow > 0;
        IF v_new = v_a.paidnow THEN PERFORM splivestockdebt_reverse(p_farmid, 'supplier', v_a.debtid, 'Cost corrected: ' || v_reason, p_by);
            UPDATE livestockassets SET debtid = NULL WHERE assetid = p_id; END IF;
    END IF;
    INSERT INTO livestockassetcorrections (assetid, oldcost, newcost, reason, createdby) VALUES (p_id, v_a.cost, v_new, v_reason, p_by);
    UPDATE livestockassets SET cost = v_new, updatedat = (now() at time zone 'utc'), updatedby = p_by WHERE assetid = p_id;
    RETURN fnlivestock_assetjson(p_id);
END
$f$;

-- Reversing an asset (463's) also reverses what is owed for it and its added costs.
CREATE OR REPLACE FUNCTION public.splivestockasset_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_a livestockassets%ROWTYPE; r record;
BEGIN
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is being reversed.' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_a FROM livestockassets WHERE assetid = p_id AND farmid = p_farmid AND reversedat IS NULL FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'That asset was not found or is already reversed.' USING ERRCODE = 'P0001'; END IF;
    IF v_a.disposeddate IS NOT NULL THEN
        UPDATE livestockassets SET disposeddate = NULL, disposalamount = NULL, disposalaccountid = NULL WHERE assetid = p_id;
        PERFORM fnlivestock_reversecash('AssetSale', p_id, p_by, btrim(p_reason));
        RETURN;
    END IF;
    FOR r IN SELECT costid FROM livestockassetcosts WHERE assetid = p_id AND reversedat IS NULL LOOP
        PERFORM splivestockasset_reversecost(p_farmid, r.costid, p_reason, p_by);
    END LOOP;
    IF v_a.debtid IS NOT NULL THEN PERFORM splivestockdebt_reverse(p_farmid, 'supplier', v_a.debtid, p_reason, p_by); END IF;
    UPDATE livestockassets SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason) WHERE assetid = p_id;
    PERFORM fnlivestock_reversecash('Asset', p_id, p_by, btrim(p_reason));
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockasset_categories(p_farmid text)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT to_jsonb(ARRAY(SELECT DISTINCT c FROM (
        SELECT unnest(ARRAY['Building', 'Equipment', 'Vehicle', 'Land', 'Machinery', 'Furniture', 'Water & power', 'Fencing', 'Other']) AS c
        UNION SELECT category FROM livestockassets WHERE farmid = p_farmid) x ORDER BY c));
$f$;

COMMIT;
