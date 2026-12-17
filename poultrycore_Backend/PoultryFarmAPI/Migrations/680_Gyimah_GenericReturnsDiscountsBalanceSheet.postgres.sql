-- =============================================================================
-- 680 (Gyimah): Generic reports: Sales returns, Discounts & coupons, Balance sheet.
--
-- Three read-only jsonb functions for the Generic reports redesign (Part B).
-- Nothing is written; every function is CREATE OR REPLACE (idempotent).
--
-- 1. spgenericreport_salereturns(farm, from, to)
--    Goods coming back and sales undone, kept apart:
--      'Return'        genericsalereturns (609): part of a sale brought back,
--                      refunded or credited, line by line, with condition.
--      'Sale reversed' genericsalereversals: a whole sale undone, with the
--                      reason given (most on dev are "Entered by mistake",
--                      i.e. corrections, not customers bringing goods back).
--
-- 2. spgenericreport_discounts(farm, from, to)
--    Approved sales in the period: every line discount (linetotal is already
--    quantity x price less the discount), every whole-sale discount
--    (genericsales.discountamount), and subscription coupon uses
--    (genericcouponusages). Gross sales before discount come back too, so the
--    page can show the share given away.
--
-- 3. spgenericreport_balancesheet(farm)
--    AS OF TODAY. Each line comes from the same function its own page reads,
--    so the balance sheet agrees with them:
--      cash            spgenericcashaccount_getall      (Cash accounts)
--      stock           spgenericreport_inventoryvalue_rs1 (Inventory value)
--      customers       spgenericcustomerbalances        (Customer balance)
--      suppliers       spgenericsupplierbalances        (Supplier balance)
--      staff loans     spgenericemployeeloan_summary    (Employee loans)
--      staff credits   spgenericemployeecredit_balances (money held for staff)
--      fixed assets    spgenericcapitalasset_summary    (Capital assets)
--      loans           "GenericLoans" outstanding       (Loans)
--      tax             spgenerictax_pendingpayments     (Tax)
--      unpaid payroll  approved, not yet paid runs
--      lent to partners  Owner Money rows LoanToPartner less LoanRepayment
--    Equity is worked out on its own from what the records say funded the
--    business, so the two sides are a real check, not a plug:
--      owner money in less out (genericownercontributiondraws, partner loans excluded)
--      profit to date (fngenericpnl_entries, net profit exactly as the P&L page)
--      balances brought in (cash opening entries, opening stock, customer and
--        supplier earlier debts, tax opening balances). The opening balance
--        typed on a customer / supplier record is not in the balance functions
--        (so not on the Customer / Supplier balance pages); it is left out on
--        both sides and returned as partyOpeningsNotCounted.
--      cash adjustments (cash book Adjustment / ReconciliationAdjustment rows)
--    'unexplained' = net assets less that equity. The P&L is cash-basis for
--    stock bought under "expense at purchase", so stock still on the shelf can
--    show up here as unexplained; the page says so.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Sales returns
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericreport_salereturns(p_farmid text, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $function$
    WITH ret AS (
        SELECT 'Return'::text                               AS kind,
               r.salereturnid                               AS id,
               ('RET-' || lpad(r.salereturnid::text, 4, '0')) AS number,
               r.returndate::date                           AS day,
               r.genericsaleid                              AS saleid,
               s.receiptnumber                              AS receipt,
               c.customername                               AS customer,
               coalesce(nullif(r.reason, ''), 'No reason given') AS reason,
               r.revenueamount + r.taxamount                AS amount,
               CASE WHEN r.handling = 'Refund' THEN r.revenueamount + r.taxamount ELSE 0 END AS refunded,
               CASE WHEN r.handling = 'Credit' THEN coalesce(nullif(r.creditamount, 0), r.revenueamount + r.taxamount) ELSE 0 END AS credited,
               r.createdby                                  AS by,
               coalesce((
                   SELECT jsonb_agg(jsonb_build_object(
                              'productId', i.genericproductid,
                              'name', coalesce(p.productname, i.description, 'Item'),
                              'qty', l.quantity,
                              'amount', l.revenueamount + l.taxamount,
                              'damaged', l.condition = 'Damaged'))
                   FROM genericsalereturnlines l
                   JOIN genericsaleitems i ON i.genericsaleitemid = l.genericsaleitemid
                   LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
                   WHERE l.salereturnid = r.salereturnid), '[]'::jsonb) AS items
        FROM genericsalereturns r
        JOIN genericsales s ON s.genericsaleid = r.genericsaleid
        LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
        WHERE r.farmid = p_farmid
          AND r.returndate::date BETWEEN coalesce(p_from, DATE '1900-01-01') AND coalesce(p_to, DATE '2999-12-31')
    ),
    rev AS (
        SELECT 'Sale reversed'::text                        AS kind,
               v.salereversalid                             AS id,
               coalesce(v.reversalnumber, 'REV-' || v.salereversalid) AS number,
               coalesce(v.businessdate, v.occurredat::date) AS day,
               v.genericsaleid                              AS saleid,
               s.receiptnumber                              AS receipt,
               coalesce(v.customername, c.customername)     AS customer,
               coalesce(nullif(v.reasoncode, ''), 'Other') ||
                   CASE WHEN coalesce(v.reason, '') NOT IN ('', v.reasoncode) THEN ': ' || v.reason ELSE '' END AS reason,
               v.totalamount                                AS amount,
               coalesce(v.cashreversed, 0)                  AS refunded,
               coalesce(v.creditcreated, 0)                 AS credited,
               v.reversedby                                 AS by,
               coalesce((
                   SELECT jsonb_agg(jsonb_build_object(
                              'productId', i.genericproductid,
                              'name', coalesce(p.productname, i.description, 'Item'),
                              'qty', i.quantity,
                              'amount', i.linetotal,
                              'damaged', false))
                   FROM genericsaleitems i
                   LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
                   WHERE i.genericsaleid = v.genericsaleid), '[]'::jsonb) AS items
        FROM genericsalereversals v
        LEFT JOIN genericsales s ON s.genericsaleid = v.genericsaleid
        LEFT JOIN genericcustomers c ON c.genericcustomerid = coalesce(v.genericcustomerid, s.genericcustomerid)
        WHERE v.farmid = p_farmid
          AND coalesce(v.businessdate, v.occurredat::date) BETWEEN coalesce(p_from, DATE '1900-01-01') AND coalesce(p_to, DATE '2999-12-31')
    ),
    allrows AS (SELECT * FROM ret UNION ALL SELECT * FROM rev)
    SELECT jsonb_build_object(
        'rows', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'kind', kind, 'id', id, 'number', number, 'date', day, 'saleId', saleid,
                    'receipt', receipt, 'customer', coalesce(customer, 'Walk-in customer'),
                    'reason', reason, 'amount', amount, 'refunded', refunded, 'credited', credited,
                    'by', by, 'items', items) ORDER BY day DESC, id DESC) FROM allrows), '[]'::jsonb),
        'grossSales', coalesce((SELECT sum(totalamount) FROM genericsales
                                WHERE farmid = p_farmid AND status = 'Approved' AND NOT coalesce(isdeleted, false)
                                  AND saledate::date BETWEEN coalesce(p_from, DATE '1900-01-01') AND coalesce(p_to, DATE '2999-12-31')), 0)
    );
$function$;

-- ---------------------------------------------------------------------------
-- 2. Discounts & coupons
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericreport_discounts(p_farmid text, p_from date, p_to date)
RETURNS jsonb
LANGUAGE sql
STABLE
AS $function$
    WITH s AS (
        SELECT s.*
        FROM genericsales s
        WHERE s.farmid = p_farmid AND s.status = 'Approved' AND NOT coalesce(s.isdeleted, false)
          AND s.saledate::date BETWEEN coalesce(p_from, DATE '1900-01-01') AND coalesce(p_to, DATE '2999-12-31')
    ),
    who AS (
        SELECT s.genericsaleid, c.customername,
               nullif(trim(coalesce(st.firstname, '') || ' ' || coalesce(st.lastname, '')), '') AS seller
        FROM s
        LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
        LEFT JOIN genericstaff st ON st.genericstaffid = s.salespersonstaffid
    ),
    lines AS (
        SELECT 'Line discount'::text AS kind, i.genericsaleitemid AS id, s.saledate::date AS day,
               s.genericsaleid AS saleid, s.receiptnumber AS receipt, w.customername AS customer, w.seller,
               i.genericproductid AS productid, coalesce(p.productname, i.description, 'Item') AS product,
               i.quantity AS qty, i.quantity * i.unitprice AS gross, i.discountamount AS discount,
               coalesce(s.approvedby, s.createdby) AS by
        FROM s
        JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
        JOIN who w ON w.genericsaleid = s.genericsaleid
        LEFT JOIN genericproducts p ON p.genericproductid = i.genericproductid
        WHERE i.discountamount > 0
        UNION ALL
        SELECT 'Whole-sale discount', s.genericsaleid, s.saledate::date, s.genericsaleid, s.receiptnumber,
               w.customername, w.seller, NULL, 'Whole sale', NULL, s.subtotalamount, s.discountamount,
               coalesce(s.approvedby, s.createdby)
        FROM s JOIN who w ON w.genericsaleid = s.genericsaleid
        WHERE s.discountamount > 0
    ),
    coupons AS (
        SELECT u.genericcouponusageid AS id, u.usedat::date AS day, k.code, k.description,
               k.discounttype, k.discountvalue, c.customername AS customer, u.discountapplied AS discount
        FROM genericcouponusages u
        JOIN genericcoupons k ON k.genericcouponid = u.genericcouponid
        LEFT JOIN genericcustomers c ON c.genericcustomerid = u.genericcustomerid
        WHERE u.farmid = p_farmid
          AND u.usedat::date BETWEEN coalesce(p_from, DATE '1900-01-01') AND coalesce(p_to, DATE '2999-12-31')
    )
    SELECT jsonb_build_object(
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'kind', kind, 'id', id, 'date', day, 'saleId', saleid, 'receipt', receipt,
                    'customer', coalesce(customer, 'Walk-in customer'), 'seller', seller,
                    'productId', productid, 'product', product, 'qty', qty, 'gross', gross,
                    'discount', discount, 'by', by) ORDER BY day DESC, id DESC) FROM lines), '[]'::jsonb),
        'coupons', coalesce((SELECT jsonb_agg(jsonb_build_object(
                    'id', id, 'date', day, 'code', code, 'description', description,
                    'discountType', discounttype, 'discountValue', discountvalue,
                    'customer', coalesce(customer, 'Customer'), 'discount', discount) ORDER BY day DESC, id DESC) FROM coupons), '[]'::jsonb),
        -- before any discount: every approved line at full price
        'grossSales', coalesce((SELECT sum(i.quantity * i.unitprice) FROM s JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid), 0),
        'salesCount', (SELECT count(*) FROM s)
    );
$function$;

-- ---------------------------------------------------------------------------
-- 3. Balance sheet (as of today)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.spgenericreport_balancesheet(p_farmid text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
AS $function$
DECLARE
    v_cash        jsonb;
    v_cash_total  numeric;
    v_stock       numeric;
    v_cust_owe    numeric;
    v_cust_credit numeric;
    v_supp_owed   numeric;
    v_supp_adv    numeric;
    v_staff_loans numeric;
    v_staff_cred  numeric;
    v_assets      numeric;
    v_loans       numeric;
    v_tax         numeric;
    v_payroll     numeric;
    v_partner_lent numeric;
    v_owner_in    numeric;
    v_owner_out   numeric;
    v_revenue     numeric;
    v_costs       numeric;
    v_open_cash   numeric;
    v_open_stock  numeric;
    v_open_cust   numeric;
    v_open_supp   numeric;
    v_open_tax    numeric;
    v_cash_adj    numeric;
    v_total_assets numeric;
    v_total_liab  numeric;
    v_equity      numeric;
    v_party_cust  numeric;
    v_party_supp  numeric;
BEGIN
    -- ---------- what the business has ----------
    SELECT coalesce(jsonb_agg(jsonb_build_object('label', accountname, 'amount', currentbalance) ORDER BY currentbalance DESC), '[]'::jsonb),
           coalesce(sum(currentbalance), 0)
    INTO v_cash, v_cash_total
    FROM spgenericcashaccount_getall(p_farmid)
    WHERE isactive OR currentbalance <> 0;

    SELECT coalesce(sum(totalcostvalue), 0) INTO v_stock FROM spgenericreport_inventoryvalue_rs1(p_farmid);

    SELECT coalesce(sum(totalbalance) FILTER (WHERE totalbalance > 0), 0),
           coalesce(-sum(totalbalance) FILTER (WHERE totalbalance < 0), 0)
    INTO v_cust_owe, v_cust_credit
    FROM spgenericcustomerbalances(p_farmid);

    SELECT coalesce(sum(totalbalance) FILTER (WHERE totalbalance > 0), 0),
           coalesce(-sum(totalbalance) FILTER (WHERE totalbalance < 0), 0)
    INTO v_supp_owed, v_supp_adv
    FROM spgenericsupplierbalances(p_farmid);

    SELECT coalesce(outstandingtotal, 0) INTO v_staff_loans FROM spgenericemployeeloan_summary(p_farmid);
    SELECT coalesce(sum(balance) FILTER (WHERE balance > 0), 0) INTO v_staff_cred FROM spgenericemployeecredit_balances(p_farmid);
    SELECT coalesce(currentbookvalue, 0) INTO v_assets FROM spgenericcapitalasset_summary(p_farmid);

    SELECT coalesce(sum(CASE WHEN entrytype = 'Draw' AND partnermovement = 'LoanToPartner' THEN amount
                             WHEN entrytype = 'Contribution' AND partnermovement = 'LoanRepayment' THEN -amount ELSE 0 END), 0)
    INTO v_partner_lent
    FROM genericownercontributiondraws WHERE farmid = p_farmid AND status = 'Posted';

    -- ---------- what the business owes ----------
    SELECT coalesce(sum("OutstandingBalance"), 0) INTO v_loans
    FROM "GenericLoans" WHERE "FarmId" = p_farmid AND "Status" IN ('Active', 'Overdue');

    SELECT coalesce((spgenerictax_pendingpayments(p_farmid) -> 'summary' ->> 'netOutstanding')::numeric, 0) INTO v_tax;

    SELECT coalesce(sum(totalnetpay), 0) INTO v_payroll
    FROM genericpayrollruns WHERE farmid = p_farmid AND status = 'Approved' AND NOT coalesce(isdeleted, false);

    -- ---------- how it was funded (worked out on its own) ----------
    SELECT coalesce(sum(amount) FILTER (WHERE entrytype = 'Contribution' AND coalesce(partnermovement, 'Contribution') <> 'LoanRepayment'), 0),
           coalesce(sum(amount) FILTER (WHERE entrytype = 'Draw' AND coalesce(partnermovement, 'Drawing') <> 'LoanToPartner'), 0)
    INTO v_owner_in, v_owner_out
    FROM genericownercontributiondraws WHERE farmid = p_farmid AND status = 'Posted';

    -- net profit exactly as the Profit & Loss page: revenue - direct - operating - other
    SELECT coalesce(sum(amount) FILTER (WHERE section = 'revenue'), 0),
           coalesce(sum(amount) FILTER (WHERE section IN ('direct', 'operating', 'other')), 0)
    INTO v_revenue, v_costs
    FROM fngenericpnl_entries(p_farmid, DATE '1900-01-01', current_date);

    SELECT coalesce(sum(amount) FILTER (WHERE sourcetype = 'OpeningBalance'), 0),
           coalesce(sum(amount) FILTER (WHERE sourcetype IN ('Adjustment', 'ReconciliationAdjustment')), 0)
    INTO v_open_cash, v_cash_adj
    FROM genericcashtransactions WHERE farmid = p_farmid AND coalesce(status, 'Approved') NOT IN ('Cancelled', 'Draft');

    SELECT coalesce(sum(abs(totalcostvalue)) FILTER (WHERE movementtype = 'OpeningStock'
                                                      OR (movementtype = 'AdjustmentIn' AND reason ILIKE 'opening%')), 0)
    INTO v_open_stock
    FROM genericstockmovements WHERE farmid = p_farmid;

    -- Earlier debts are documents the balance functions include. The opening
    -- balance typed on a customer / supplier record is NOT in those functions
    -- (nor on the Customer / Supplier balance pages), so it is left out here
    -- too and reported separately as 'partyOpeningsNotCounted'.
    SELECT coalesce(sum(amount), 0) INTO v_open_cust
    FROM genericcustomerdebts WHERE farmid = p_farmid AND coalesce(status, '') NOT IN ('Reversed', 'Cancelled');
    SELECT coalesce(sum(amount), 0) INTO v_open_supp
    FROM genericsupplierdebts WHERE farmid = p_farmid AND coalesce(status, '') NOT IN ('Reversed', 'Cancelled');
    SELECT coalesce((SELECT sum(openingbalance) FROM genericcustomers WHERE farmid = p_farmid), 0),
           coalesce((SELECT sum(openingbalance) FROM genericsuppliers WHERE farmid = p_farmid), 0)
    INTO v_party_cust, v_party_supp;
    SELECT coalesce(sum(CASE WHEN balancetype ILIKE '%receiv%' OR balancetype ILIKE '%credit%' OR balancetype ILIKE '%refund%' THEN amount ELSE -amount END), 0)
    INTO v_open_tax
    FROM generictaxopeningbalances WHERE farmid = p_farmid AND coalesce(status, '') NOT IN ('Reversed', 'Cancelled', 'Draft');

    v_total_assets := v_cash_total + v_stock + v_cust_owe + v_supp_adv + v_staff_loans + v_partner_lent + v_assets;
    v_total_liab   := v_supp_owed + v_cust_credit + v_loans + v_staff_cred + v_payroll + v_tax;
    v_equity       := (v_owner_in - v_owner_out) + (v_revenue - v_costs)
                      + v_open_cash + v_open_stock + v_open_cust - v_open_supp + v_open_tax + v_cash_adj;

    RETURN jsonb_build_object(
        'asOf', current_date,
        'assets', jsonb_build_array(
            jsonb_build_object('key', 'cash', 'label', 'Cash & bank', 'amount', v_cash_total, 'detail', v_cash, 'href', '/generic-reports/cash-accounts'),
            jsonb_build_object('key', 'stock', 'label', 'Stock (at cost)', 'amount', v_stock, 'href', '/generic-reports/inventory-value'),
            jsonb_build_object('key', 'customers', 'label', 'Customers owe you', 'amount', v_cust_owe, 'href', '/generic-reports/customer-balance'),
            jsonb_build_object('key', 'supplierAdvances', 'label', 'Paid to suppliers in advance', 'amount', v_supp_adv, 'href', '/generic-reports/supplier-balance'),
            jsonb_build_object('key', 'staffLoans', 'label', 'Staff loans & advances', 'amount', v_staff_loans, 'href', '/generic-reports/employee-loans'),
            jsonb_build_object('key', 'partnerLoans', 'label', 'Lent to partners', 'amount', v_partner_lent, 'href', '/generic-reports/partnership'),
            jsonb_build_object('key', 'fixedAssets', 'label', 'Equipment & fixed assets', 'amount', v_assets, 'href', '/generic-reports/asset-register')),
        'liabilities', jsonb_build_array(
            jsonb_build_object('key', 'suppliers', 'label', 'Owed to suppliers', 'amount', v_supp_owed, 'href', '/generic-reports/supplier-balance'),
            jsonb_build_object('key', 'customerCredits', 'label', 'Held for customers (credits & advances)', 'amount', v_cust_credit, 'href', '/generic-reports/customer-balance'),
            jsonb_build_object('key', 'loans', 'label', 'Loans', 'amount', v_loans, 'href', '/generic-reports/loans'),
            jsonb_build_object('key', 'staffCredits', 'label', 'Held for staff', 'amount', v_staff_cred, 'href', '/generic-employee-credit'),
            jsonb_build_object('key', 'payroll', 'label', 'Payroll approved, not paid', 'amount', v_payroll, 'href', '/generic-reports/payroll-summary'),
            jsonb_build_object('key', 'tax', 'label', 'Tax owed', 'amount', v_tax, 'href', '/generic-reports/tax-collected')),
        'equity', jsonb_build_array(
            jsonb_build_object('key', 'ownerIn', 'label', 'Owner money put in', 'amount', v_owner_in),
            jsonb_build_object('key', 'ownerOut', 'label', 'Owner money taken out', 'amount', -v_owner_out),
            jsonb_build_object('key', 'profit', 'label', 'Profit to date (as on Profit & loss)', 'amount', v_revenue - v_costs, 'href', '/generic-reports/period-pnl'),
            jsonb_build_object('key', 'openings', 'label', 'Balances brought in when you started', 'amount',
                               v_open_cash + v_open_stock + v_open_cust - v_open_supp + v_open_tax,
                               'detail', jsonb_build_array(
                                   jsonb_build_object('label', 'Opening cash', 'amount', v_open_cash),
                                   jsonb_build_object('label', 'Opening stock', 'amount', v_open_stock),
                                   jsonb_build_object('label', 'Earlier customer debts', 'amount', v_open_cust),
                                   jsonb_build_object('label', 'Earlier supplier debts', 'amount', -v_open_supp),
                                   jsonb_build_object('label', 'Tax brought in', 'amount', v_open_tax))),
            jsonb_build_object('key', 'cashAdjustments', 'label', 'Cash count adjustments', 'amount', v_cash_adj)),
        'totalAssets', v_total_assets,
        'totalLiabilities', v_total_liab,
        'netAssets', v_total_assets - v_total_liab,
        'equityExplained', v_equity,
        'partyOpeningsNotCounted', jsonb_build_object('customers', v_party_cust, 'suppliers', v_party_supp),
        'unexplained', round((v_total_assets - v_total_liab) - v_equity, 2)
    );
END
$function$;
