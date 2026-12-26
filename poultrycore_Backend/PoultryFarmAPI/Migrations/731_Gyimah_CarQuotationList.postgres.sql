-- 731: Car quotations list.
-- 725 lets the Car Sales Counter save a quotation (a Draft Generic sale, VQ- number, car sale rows with
-- status 'Quote') and confirm or cancel it, but nothing listed the open quotations, so a saved quotation could
-- never be turned into a sale from the pages. This read returns them for the Car Sales Counter.
-- Read only; posts nothing. Idempotent (CREATE OR REPLACE).

CREATE OR REPLACE FUNCTION spgenericcar_quotes(p_farmid text, p_canseecost boolean DEFAULT false)
RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(q ORDER BY (q->>'saleId')::int DESC), '[]'::jsonb) FROM (
        SELECT jsonb_build_object(
            'saleId', s.genericsaleid, 'quoteNumber', s.receiptnumber, 'customerId', s.genericcustomerid,
            'customerName', COALESCE((SELECT customername FROM genericcustomers WHERE genericcustomerid = s.genericcustomerid), min(cs.buyername)),
            'quoteDate', min(cs.saledate), 'expiryDate', min(cs.quoteexpiry),
            'expired', COALESCE(min(cs.quoteexpiry) < fncompany_businessdate(p_farmid), false),
            'total', s.totalamount, 'taxAmount', s.taxamount,
            'vehicles', jsonb_agg(jsonb_build_object('vehicleId', v.genericcarvehicleid, 'stockNumber', v.stocknumber, 'vin', v.vin,
                            'vehicle', concat_ws(' ', v.yearmade, v.make, v.model, v.trimlevel), 'price', cs.saletotal, 'status', v.status,
                            'stillSellable', v.status IN ('Available', 'Reserved'),
                            'cost', CASE WHEN p_canseecost THEN cs.landedcostatsale END) ORDER BY v.stocknumber)) AS q
        FROM genericsales s
        JOIN genericcarsales cs ON cs.genericsaleid = s.genericsaleid AND cs.status = 'Quote'
        JOIN genericcarvehicles v ON v.genericcarvehicleid = cs.genericcarvehicleid
        WHERE s.farmid = p_farmid AND s.status = 'Draft'
        GROUP BY s.genericsaleid) z;
$f$;
