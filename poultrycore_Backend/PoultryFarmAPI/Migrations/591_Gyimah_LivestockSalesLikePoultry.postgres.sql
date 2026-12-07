-- 591: Livestock Sales page like poultry's.
--
--   * A sale's payments carry their number and method (590), and the sale
--     reports the method it was paid by, its head/quantity and line summary,
--     so the list can show poultry's Quantity / Paid / Method columns.
--   * splivestocksale_create: records a sale (splivestocksale_post, unchanged)
--     and stamps the payment method on the money taken with it.
--   * splivestocksale_setnote: the note on a sale can be changed afterwards
--     (poultry's details dialog lets you edit it); nothing else about a sale is.
--
-- fnlivestock_salejson is the 462 body plus the new keys. Safe to re-run.

BEGIN;

CREATE OR REPLACE FUNCTION public.fnlivestock_salejson(p_id integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'saleId', s.saleid, 'customerId', s.customerid, 'customerName', c.name, 'customerPhone', c.contactphone,
        'date', s.saledate, 'reference', s.reference, 'dueDate', s.duedate, 'total', s.total, 'notes', s.notes,
        'withdrawalOverride', s.withdrawaloverride,
        'paid', fnlivestock_salepaid(s.saleid),
        'owed', CASE WHEN s.reversedat IS NULL THEN s.total - fnlivestock_salepaid(s.saleid) ELSE 0 END,
        'cost', (SELECT COALESCE(SUM(l.costtotal), 0) FROM livestocksalelines l WHERE l.saleid = s.saleid),
        'status', CASE WHEN s.reversedat IS NOT NULL THEN 'Reversed'
                       WHEN fnlivestock_salepaid(s.saleid) >= s.total THEN 'Paid'
                       WHEN fnlivestock_salepaid(s.saleid) > 0 THEN 'PartPaid' ELSE 'Unpaid' END,
        'overdue', s.reversedat IS NULL AND s.duedate IS NOT NULL AND s.duedate < (now() at time zone 'utc')::date
                   AND fnlivestock_salepaid(s.saleid) < s.total,
        -- 591: what the list shows in poultry's Quantity and Method columns.
        'quantity', (SELECT COALESCE(SUM(l.quantity), 0) FROM livestocksalelines l WHERE l.saleid = s.saleid),
        'paymentMethod', (SELECT p.method FROM livestockcustomerallocations al JOIN livestockcustomerpayments p ON p.paymentid = al.paymentid
                          WHERE al.saleid = s.saleid AND p.reversedat IS NULL AND p.method IS NOT NULL
                          ORDER BY p.paymentdate DESC, p.paymentid DESC LIMIT 1),
        'lines', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'lineId', l.lineid, 'lineType', l.linetype, 'groupId', l.groupid, 'groupName', g.name,
                    'animalId', l.animalid, 'tagNumber', a.tagnumber, 'itemId', l.itemid, 'itemName', i.name, 'unit', i.unit,
                    'speciesName', COALESCE(sp1.name, sp2.name), 'quantity', l.quantity, 'unitPrice', l.unitprice,
                    'lineTotal', l.linetotal, 'costTotal', l.costtotal, 'weightKg', l.weightkg) ORDER BY l.lineid), '[]'::jsonb)
                  FROM livestocksalelines l
                  LEFT JOIN livestockgroups g ON g.groupid = l.groupid
                  LEFT JOIN livestockanimals a ON a.animalid = l.animalid
                  LEFT JOIN livestockitems i ON i.itemid = l.itemid
                  LEFT JOIN livestockspecies sp1 ON sp1.speciescode = g.speciescode
                  LEFT JOIN livestockspecies sp2 ON sp2.speciescode = a.speciescode
                  WHERE l.saleid = s.saleid),
        'payments', (SELECT COALESCE(jsonb_agg(jsonb_build_object('paymentId', p.paymentid, 'paymentNumber', p.paymentnumber,
                        'date', p.paymentdate, 'amount', al.amount, 'accountName', COALESCE(ac.name, CASE p.kind WHEN 'CreditNote' THEN 'Credit note' WHEN 'OpeningCredit' THEN 'Opening credit' END), 'method', p.method, 'kind', p.kind,
                        'isUpfront', p.isupfront, 'reversedAt', p.reversedat)
                        ORDER BY p.paymentdate), '[]'::jsonb)
                     FROM livestockcustomerallocations al JOIN livestockcustomerpayments p ON p.paymentid = al.paymentid
                     -- LEFT: credit added by hand (592) has no cash account.
                     LEFT JOIN livestockcashaccounts ac ON ac.accountid = p.accountid WHERE al.saleid = s.saleid),
        'createdBy', s.createdby, 'createdAt', s.createdat, 'reversedAt', s.reversedat, 'reversedBy', s.reversedby,
        'reverseReason', s.reversereason)
    FROM livestocksales s LEFT JOIN customer c ON c.customerid = s.customerid
    WHERE s.saleid = p_id;
$f$;

-- Records a sale and stamps the method on the money taken with it.
-- p_s: the splivestocksale_post body plus paymentMethod.
CREATE OR REPLACE FUNCTION public.splivestocksale_create(p_farmid text, p_s jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE v_id integer;
BEGIN
    v_id := splivestocksale_post(p_farmid, p_s, p_by);
    IF NULLIF(btrim(p_s->>'paymentMethod'), '') IS NOT NULL THEN
        UPDATE livestockcustomerpayments p SET method = btrim(p_s->>'paymentMethod')
        FROM livestockcustomerallocations al
        WHERE al.paymentid = p.paymentid AND al.saleid = v_id AND p.isupfront;
    END IF;
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.splivestocksale_setnote(p_farmid text, p_id integer, p_notes text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
BEGIN
    UPDATE livestocksales SET notes = NULLIF(btrim(p_notes), '') WHERE saleid = p_id AND farmid = p_farmid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That sale was not found.' USING ERRCODE = 'P0001';
    END IF;
END
$f$;

COMMIT;
