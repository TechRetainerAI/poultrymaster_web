-- 596: Livestock Internal Use, like poultry's (216): stock the farm uses
-- itself -- eggs or milk given to staff, taken by the owner, samples,
-- donations, farm use. Draft -> Posted -> Reversed.
--
-- Posting takes the stock out with a new movement type 'InternalUse' (so it is
-- never mixed up with feed and medicine used on the animals), costed like any
-- stock going out (what it cost). That cost shows on Expenses as stock used
-- (no money moved; it was bought or produced already) and on Profit & Loss.
-- Reversing puts the stock back (the movement is reversed). Safe to re-run.

BEGIN;

ALTER TABLE livestockstockmovements DROP CONSTRAINT IF EXISTS livestockstockmovements_movementtype_check;
ALTER TABLE livestockstockmovements ADD CONSTRAINT livestockstockmovements_movementtype_check
    CHECK (movementtype IN ('Opening', 'StockIn', 'Purchase', 'Usage', 'Adjustment', 'Produced', 'Loss', 'Collected', 'InternalUse'));
ALTER TABLE livestockstockmovements DROP CONSTRAINT IF EXISTS livestockstockmovements_check;
ALTER TABLE livestockstockmovements ADD CONSTRAINT livestockstockmovements_check
    CHECK ((movementtype IN ('Opening', 'StockIn', 'Purchase', 'Produced', 'Collected') AND quantity > 0) OR
           (movementtype IN ('Usage', 'Loss', 'InternalUse') AND quantity < 0) OR movementtype = 'Adjustment');

CREATE TABLE IF NOT EXISTS livestockinternaluse (
    internaluseid serial PRIMARY KEY,
    farmid        text NOT NULL,
    usenumber     text NOT NULL,
    usedate       date NOT NULL,
    category      text NOT NULL CHECK (category IN ('StaffWelfare', 'OwnerUse', 'FarmUse', 'Sample', 'Donation',
                                                    'QualityTest', 'InternalConsumption', 'Other')),
    recipient     text,
    detail        text,
    itemid        integer NOT NULL REFERENCES livestockitems(itemid),
    quantity      numeric(14,3) NOT NULL CHECK (quantity > 0),
    staffcount    integer CHECK (staffcount IS NULL OR staffcount > 0),
    quantityeach  numeric(14,3),
    notes         text,
    status        text NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Posted', 'Reversed')),
    movementid    integer REFERENCES livestockstockmovements(movementid),
    totalcost     numeric(14,2),
    createdat     timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    createdby     text,
    updatedat     timestamp,
    updatedby     text,
    postedat      timestamp,
    postedby      text,
    reversedat    timestamp,
    reversedby    text,
    reversereason text
);
CREATE UNIQUE INDEX IF NOT EXISTS uxlivestockinternaluse_number ON livestockinternaluse (farmid, usenumber);
CREATE INDEX IF NOT EXISTS ixlivestockinternaluse_farm ON livestockinternaluse (farmid, usedate);

CREATE OR REPLACE FUNCTION public.fnlivestock_internalusejson(p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'internalUseId', u.internaluseid, 'useNumber', u.usenumber, 'date', u.usedate, 'category', u.category,
        'recipient', u.recipient, 'detail', u.detail, 'itemId', u.itemid, 'itemName', i.name, 'unit', i.unit,
        'itemCategory', i.category, 'quantity', u.quantity, 'staffCount', u.staffcount, 'quantityEach', u.quantityeach,
        'notes', u.notes, 'status', u.status,
        -- A draft shows what it would cost now; a posted one what it did cost.
        'unitCost', CASE WHEN u.status = 'Draft' THEN fnlivestock_itemavgcost(u.itemid)
                         ELSE round(u.totalcost / NULLIF(u.quantity, 0), 4) END,
        'totalCost', CASE WHEN u.status = 'Draft' THEN round(u.quantity * COALESCE(fnlivestock_itemavgcost(u.itemid), 0), 2)
                          ELSE u.totalcost END,
        'inStock', fnlivestock_itemstock(u.itemid),
        'createdAt', u.createdat, 'createdBy', u.createdby, 'updatedAt', u.updatedat, 'updatedBy', u.updatedby,
        'postedAt', u.postedat, 'postedBy', u.postedby, 'reversedAt', u.reversedat, 'reversedBy', u.reversedby,
        'reversalReason', u.reversereason)
    FROM livestockinternaluse u JOIN livestockitems i ON i.itemid = u.itemid
    WHERE u.internaluseid = p_id;
$f$;

-- p_filter: {from, to, status}
CREATE OR REPLACE FUNCTION public.splivestockinternaluse_list(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(fnlivestock_internalusejson(u.internaluseid) ORDER BY u.usedate DESC, u.internaluseid DESC), '[]'::jsonb)
    FROM livestockinternaluse u
    WHERE u.farmid = p_farmid
      AND (NULLIF(p_filter->>'from', '') IS NULL OR u.usedate >= (p_filter->>'from')::date)
      AND (NULLIF(p_filter->>'to', '') IS NULL OR u.usedate <= (p_filter->>'to')::date)
      AND (NULLIF(p_filter->>'status', '') IS NULL OR u.status = p_filter->>'status');
$f$;

-- Saves a draft (new, or an existing draft when p_id is given).
-- p_u: {date, category, recipient, detail, itemId, quantity, staffCount, quantityEach, notes}
CREATE OR REPLACE FUNCTION public.splivestockinternaluse_save(p_farmid text, p_id integer, p_u jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_date date := COALESCE(NULLIF(p_u->>'date', '')::date, (now() at time zone 'utc')::date);
    v_cat text := NULLIF(p_u->>'category', '');
    v_item integer := NULLIF(p_u->>'itemId', '')::int;
    v_staff integer := NULLIF(p_u->>'staffCount', '')::int;
    v_each numeric := NULLIF(p_u->>'quantityEach', '')::numeric;
    v_qty numeric := NULLIF(p_u->>'quantity', '')::numeric;
    v_id integer;
BEGIN
    IF v_cat IS NULL OR v_cat NOT IN ('StaffWelfare', 'OwnerUse', 'FarmUse', 'Sample', 'Donation', 'QualityTest', 'InternalConsumption', 'Other') THEN
        RAISE EXCEPTION 'Choose why it was used.' USING ERRCODE = 'P0001';
    END IF;
    IF v_cat = 'Other' AND NULLIF(btrim(p_u->>'detail'), '') IS NULL THEN
        RAISE EXCEPTION 'Say what it was used for.' USING ERRCODE = 'P0001';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM livestockitems WHERE itemid = v_item AND farmid = p_farmid AND NOT isdeleted) THEN
        RAISE EXCEPTION 'Choose what was used.' USING ERRCODE = 'P0001';
    END IF;
    -- Per staff member: staff x quantity each.
    IF v_staff IS NOT NULL AND v_each IS NOT NULL THEN v_qty := v_staff * v_each; END IF;
    IF v_qty IS NULL OR v_qty <= 0 THEN RAISE EXCEPTION 'Enter how much was used.' USING ERRCODE = 'P0001'; END IF;
    IF v_date > (now() at time zone 'utc')::date + 1 THEN RAISE EXCEPTION 'Enter a date that is not in the future.' USING ERRCODE = 'P0001'; END IF;

    IF p_id IS NULL THEN
        INSERT INTO livestockinternaluse (farmid, usenumber, usedate, category, recipient, detail, itemid, quantity, staffcount, quantityeach, notes, createdby)
        VALUES (p_farmid, fnlivestock_nextnumber('livestockinternaluse', 'usenumber', p_farmid, 'IU'), v_date, v_cat,
                NULLIF(btrim(p_u->>'recipient'), ''), NULLIF(btrim(p_u->>'detail'), ''), v_item, v_qty, v_staff, v_each,
                NULLIF(btrim(p_u->>'notes'), ''), p_by)
        RETURNING internaluseid INTO v_id;
    ELSE
        UPDATE livestockinternaluse SET usedate = v_date, category = v_cat, recipient = NULLIF(btrim(p_u->>'recipient'), ''),
            detail = NULLIF(btrim(p_u->>'detail'), ''), itemid = v_item, quantity = v_qty, staffcount = v_staff, quantityeach = v_each,
            notes = NULLIF(btrim(p_u->>'notes'), ''), updatedat = (now() at time zone 'utc'), updatedby = p_by
        WHERE internaluseid = p_id AND farmid = p_farmid AND status = 'Draft'
        RETURNING internaluseid INTO v_id;
        IF v_id IS NULL THEN RAISE EXCEPTION 'Only a draft can be changed.' USING ERRCODE = 'P0001'; END IF;
    END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockinternaluse_delete(p_farmid text, p_id integer, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    DELETE FROM livestockinternaluse WHERE internaluseid = p_id AND farmid = p_farmid AND status = 'Draft';
    IF NOT FOUND THEN RAISE EXCEPTION 'Only a draft can be deleted.' USING ERRCODE = 'P0001'; END IF;
END
$f$;

-- Posts a draft: the stock leaves (refused beyond what is there, LV003).
CREATE OR REPLACE FUNCTION public.splivestockinternaluse_post(p_farmid text, p_id integer, p_by text)
 RETURNS jsonb LANGUAGE plpgsql AS $f$
DECLARE v_u livestockinternaluse%ROWTYPE; v_mid integer; v_cost numeric;
BEGIN
    SELECT * INTO v_u FROM livestockinternaluse WHERE internaluseid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_u.status <> 'Draft' THEN RAISE EXCEPTION 'Only a draft can be posted.' USING ERRCODE = 'P0001'; END IF;
    v_mid := splivestockstock_post(p_farmid, v_u.itemid, v_u.usedate, 'InternalUse', -v_u.quantity, NULL, p_by,
        v_u.usenumber || COALESCE(' · ' || v_u.recipient, ''), 'InternalUse', p_id, NULL);
    SELECT -totalcost INTO v_cost FROM livestockstockmovements WHERE movementid = v_mid;
    UPDATE livestockinternaluse SET status = 'Posted', movementid = v_mid, totalcost = v_cost,
        postedat = (now() at time zone 'utc'), postedby = p_by
    WHERE internaluseid = p_id;
    RETURN fnlivestock_internalusejson(p_id);
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestockinternaluse_reverse(p_farmid text, p_id integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_u livestockinternaluse%ROWTYPE;
BEGIN
    SELECT * INTO v_u FROM livestockinternaluse WHERE internaluseid = p_id AND farmid = p_farmid FOR UPDATE;
    IF NOT FOUND OR v_u.status <> 'Posted' THEN RAISE EXCEPTION 'Only a posted internal use can be reversed.' USING ERRCODE = 'P0001'; END IF;
    IF NULLIF(btrim(p_reason), '') IS NULL THEN RAISE EXCEPTION 'Say why it is reversed.' USING ERRCODE = 'P0001'; END IF;
    UPDATE livestockstockmovements SET reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE movementid = v_u.movementid AND reversedat IS NULL;
    UPDATE livestockinternaluse SET status = 'Reversed', reversedat = (now() at time zone 'utc'), reversedby = p_by, reversereason = btrim(p_reason)
    WHERE internaluseid = p_id;
END
$f$;

-- Expenses: posted internal use is stock used (no money moved).
CREATE OR REPLACE FUNCTION public.splivestockexpense_listfull(p_farmid text, p_filter jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(r ORDER BY (r->>'date') DESC, r->>'source', (r->>'id')::int DESC), '[]'::jsonb) FROM (
        SELECT CASE WHEN e->>'source' = 'Paid' THEN e || jsonb_build_object(
                    'paymentMethod', x.method, 'hasReceipt', x.receiptimage IS NOT NULL, 'supplierId', x.supplierid,
                    'accountId', x.accountid, 'paidTo', x.paidto, 'updatedAt', x.updatedat)
                WHEN e->>'purchaseId' IS NOT NULL THEN e || jsonb_build_object(
                    'supplierId', (SELECT supplierid FROM livestockpurchases WHERE purchaseid = (e->>'purchaseId')::int))
                ELSE e END AS r
        FROM jsonb_array_elements(splivestockexpense_list(p_farmid, p_filter)) e
        LEFT JOIN livestockexpenses x ON e->>'source' = 'Paid' AND x.expenseid = (e->>'id')::int
        UNION ALL
        SELECT jsonb_build_object('source', 'InternalUse', 'costKind', 'Used', 'id', u.internaluseid, 'sourceId', u.internaluseid,
            'date', u.usedate, 'category', 'Internal use',
            'description', i.name || ' × ' || trim_scale(u.quantity) || ' ' || i.unit || COALESCE(' · ' || u.recipient, ''),
            'amount', u.totalcost, 'groupId', NULL, 'groupName', NULL, 'accountName', NULL, 'payee', u.recipient,
            'reference', u.usenumber, 'purchaseId', NULL, 'paid', NULL, 'owed', NULL, 'payStatus', NULL,
            'createdBy', u.postedby, 'reversedAt', u.reversedat, 'reverseReason', u.reversereason)
        FROM livestockinternaluse u JOIN livestockitems i ON i.itemid = u.itemid
        WHERE u.farmid = p_farmid AND u.status IN ('Posted', 'Reversed')
          AND (NULLIF(p_filter->>'from', '') IS NULL OR u.usedate >= (p_filter->>'from')::date)
          AND (NULLIF(p_filter->>'to', '') IS NULL OR u.usedate <= (p_filter->>'to')::date)
          AND (NULLIF(p_filter->>'category', '') IS NULL OR p_filter->>'category' = 'Internal use')
          AND NULLIF(p_filter->>'groupId', '') IS NULL
    ) z;
$f$;

DO $iam$
DECLARE v integer := 0;
BEGIN
    v := v + splivestock_iammirror('internal-use', 'internal-use', 'Finance', 'Internal Use',
            'Stock the farm uses itself: given to staff, taken by the owner, samples, donations.', 84);
    RAISE NOTICE '596: % livestock permission key(s) added.', v;
END
$iam$;

COMMIT;
