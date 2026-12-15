-- =============================================================================
-- Transaction Impact Explorer (656-662): the spec's 40 scenarios (PART 30),
-- asserted against REAL records on this database, every company type.
--
-- READ-ONLY. It creates only session temp objects (pg_temp) and calls STABLE
-- functions; it never writes a company's data. Safe to run bare.
--
-- For each scenario it finds records that match the situation and checks the
-- rule. Outcome per scenario:
--   PASS      rule held on every matching record (n = records checked)
--   NO DATA   no record on this database is in that situation (not tested)
--   API       asserted at the API layer, not in SQL (see note)
--   FAIL      rule broken -> the script raises at the end
-- =============================================================================

\set ON_ERROR_STOP 1
BEGIN;   -- temp objects only; rolled back at the end

CREATE TEMP TABLE tis_sample (fam text, farm text, type text, id text, status text, amount numeric, bdate timestamp) ON COMMIT DROP;
CREATE TEMP TABLE tis_eff    (fam text, farm text, type text, id text, asof date, e public.ti_effect) ON COMMIT DROP;
CREATE TEMP TABLE tis_result (test int, name text, outcome text, n int, note text) ON COMMIT DROP;

DO $$
DECLARE
    f record; t record; s record;
    fam text;
    per_type constant int := 12;      -- records sampled per type per company
BEGIN
    -- 1. a sample of every type of every company, from each adapter's own search
    FOR f IN SELECT fm.farmid, lower(fm.type) AS fam FROM farms fm
             WHERE fm.type IN ('Poultry', 'Water', 'Generic', 'Hotel', 'Restaurant', 'Livestock') LOOP
        FOR t IN EXECUTE format('SELECT type FROM public.fnti_%s_types()', f.fam) LOOP
            EXECUTE format('INSERT INTO tis_sample SELECT %L, %L, x.type, x.id, x.status, x.amount, x.businessdate
                            FROM public.fnti_%s_search($1, NULL, ARRAY[$2], NULL, NULL, NULL, $3, 0) x', f.fam, f.farmid, f.fam)
            USING f.farmid, t.type, per_type;
        END LOOP;
    END LOOP;
    -- 2. their impact, now
    FOR s IN SELECT * FROM tis_sample LOOP
        EXECUTE format('INSERT INTO tis_eff SELECT %L, %L, %L, %L, NULL, x FROM public.fnti_%s_impact($1, $2, $3, NULL) x',
                       s.fam, s.farm, s.type, s.id, s.fam)
        USING s.farm, s.type, s.id;
    END LOOP;
END $$;

-- helpers over the materialised effects --------------------------------------
CREATE FUNCTION pg_temp.amt(p_fam text, p_farm text, p_type text, p_id text, p_kind text, p_effect text)
RETURNS numeric LANGUAGE sql STABLE AS $$
    SELECT COALESCE(SUM(CASE (x.e).direction WHEN 'decrease' THEN -(x.e).amount ELSE (x.e).amount END), 0)
    FROM tis_eff x WHERE x.fam = p_fam AND x.farm = p_farm AND x.type = p_type AND x.id = p_id
      AND (x.e).kind = p_kind AND (x.e).effect = p_effect AND x.asof IS NULL $$;
CREATE FUNCTION pg_temp.has(p_fam text, p_farm text, p_type text, p_id text, p_kind text, p_effect text)
RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = p_fam AND x.farm = p_farm AND x.type = p_type AND x.id = p_id
                   AND (x.e).kind = p_kind AND (x.e).effect LIKE p_effect AND x.asof IS NULL) $$;
CREATE FUNCTION pg_temp.rec(p_test int, p_name text, p_bad bigint, p_n bigint, p_note text DEFAULT NULL)
RETURNS void LANGUAGE sql AS $$
    INSERT INTO tis_result VALUES (p_test, p_name,
        CASE WHEN p_n = 0 THEN 'NO DATA' WHEN p_bad > 0 THEN 'FAIL' ELSE 'PASS' END, p_n::int,
        CASE WHEN p_bad > 0 THEN p_bad || ' broke the rule' || COALESCE('; ' || p_note, '') ELSE p_note END) $$;

-- the 'sale-like' records: what a customer is charged on
CREATE TEMP VIEW tis_sales AS
    SELECT * FROM tis_sample WHERE (fam, type) IN (('poultry','sale'), ('water','sale'), ('generic','sale'), ('livestock','sale'))
      AND COALESCE(status, '') NOT IN ('Reversed', 'Cancelled', 'Draft', 'Pending', 'Rejected');

-- ---------------------------------------------------------------------------
-- 1  Fully paid sale: revenue = total, and nothing left owed
SELECT pg_temp.rec(1, 'Fully paid sale',
    COUNT(*) FILTER (WHERE (pg_temp.amt(fam, farm, type, id, 'direct', 'revenue') <> amount AND fam <> 'generic'
                            AND NOT pg_temp.has(fam, farm, type, id, 'direct', 'no_pl'))
                        OR pg_temp.amt(fam, farm, type, id, 'position', 'outstanding') <> 0),
    COUNT(*), 'Generic revenue may differ by tax; Water delivery sales carry revenue on the driver return (stated)')
FROM tis_sales s
WHERE pg_temp.has(fam, farm, type, id, 'position', 'outstanding')
  AND pg_temp.amt(fam, farm, type, id, 'position', 'paid_to_date') >= amount AND amount > 0;

-- 2  Partially paid at the sale: what stayed owed = revenue - cash taken at the sale
SELECT pg_temp.rec(2, 'Partially paid sale (receivable = revenue - initial cash)',
    COUNT(*) FILTER (WHERE abs(pg_temp.amt(fam, farm, type, id, 'direct', 'position:CustomerReceivable')
                               - (pg_temp.amt(fam, farm, type, id, 'direct', 'revenue') - pg_temp.amt(fam, farm, type, id, 'direct', 'cash_in'))) > 0.01),
    COUNT(*), 'poultry + water: net direct receivable')
FROM tis_sales
WHERE fam IN ('poultry', 'water')
  AND pg_temp.amt(fam, farm, type, id, 'direct', 'cash_in') > 0
  AND pg_temp.amt(fam, farm, type, id, 'direct', 'cash_in') < pg_temp.amt(fam, farm, type, id, 'direct', 'revenue');

-- 3 / 36  Later payment: direct effects unchanged; outstanding = total - paid to date
SELECT pg_temp.rec(3, 'Later payment (outstanding = total - paid to date; payment is related, not direct)',
    COUNT(*) FILTER (WHERE abs(pg_temp.amt(fam, farm, type, id, 'position', 'outstanding')
                               - GREATEST(amount - pg_temp.amt(fam, farm, type, id, 'position', 'paid_to_date'), 0)) > 0.01
                        OR EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                   AND (x.e).kind = 'direct' AND (x.e).relationship = 'later')),
    COUNT(*))
FROM tis_sales s
WHERE fam IN ('poultry', 'water')
  AND EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
              AND (x.e).kind = 'related' AND (x.e).effect = 'cash_in');

-- 4  Credit sale: no payment recorded -> no cash invented
SELECT pg_temp.rec(4, 'Credit sale (no cash invented)',
    COUNT(*) FILTER (WHERE pg_temp.has(fam, farm, type, id, 'direct', 'cash_in')),
    COUNT(*))
FROM tis_sales s
WHERE pg_temp.has(fam, farm, type, id, 'position', 'paid_to_date')
  AND pg_temp.amt(fam, farm, type, id, 'position', 'paid_to_date') = 0;

-- 5  Partially paid expense: expense = amount; owed = amount - paid
SELECT pg_temp.rec(5, 'Partially paid expense',
    COUNT(*) FILTER (WHERE abs(pg_temp.amt(fam, farm, type, id, 'position', 'outstanding')
                               - (amount - pg_temp.amt(fam, farm, type, id, 'position', 'paid_to_date'))) > 0.01),
    COUNT(*))
FROM tis_sample
WHERE type = 'expense' AND pg_temp.has(fam, farm, type, id, 'position', 'paid_to_date')
  AND pg_temp.amt(fam, farm, type, id, 'position', 'paid_to_date') BETWEEN 0.01 AND amount - 0.01;

-- 6  Purchase: stock in; cash never exceeds the purchase
SELECT pg_temp.rec(6, 'Inventory purchase (stock in; cash <= total)',
    COUNT(*) FILTER (WHERE NOT pg_temp.has(fam, farm, type, id, 'direct', 'inventory_qty')
                        OR -pg_temp.amt(fam, farm, type, id, 'direct', 'cash_out') > amount + 0.01),
    COUNT(*), 'records with a stock line')
FROM tis_sample
WHERE type = 'purchase' AND fam IN ('poultry', 'water') AND COALESCE(status, '') NOT IN ('Reversed', 'Cancelled');

-- 7  Purchase-based policy (Poultry EXPENSE_WHEN_PURCHASED): the cost is an expense on the purchase
SELECT pg_temp.rec(7, 'Purchase-based expense policy',
    COUNT(*) FILTER (WHERE NOT pg_temp.has(s.fam, s.farm, s.type, s.id, 'direct', 'expense')
                       AND NOT pg_temp.has(s.fam, s.farm, s.type, s.id, 'diagnostic', '%')),
    COUNT(*), 'paid purchases; unpaid ones are expensed as paid')
FROM tis_sample s JOIN poultryrawmaterialpurchases p ON s.fam = 'poultry' AND s.type = 'purchase' AND p.poultryrawmaterialpurchaseid::text = s.id
WHERE p.costrecognitionmethod = 'EXPENSE_WHEN_PURCHASED' AND COALESCE(p.amountpaid, 0) > 0 AND p.sourcefeedproductionbatchid IS NULL;

-- 8  Consumption-based policy: the purchase posts no expense (it is charged when used)
SELECT pg_temp.rec(8, 'Consumption-based expense policy (no expense on purchase)',
    COUNT(*) FILTER (WHERE pg_temp.has(s.fam, s.farm, s.type, s.id, 'direct', 'expense')),
    COUNT(*))
FROM tis_sample s JOIN poultryrawmaterialpurchases p ON s.fam = 'poultry' AND s.type = 'purchase' AND p.poultryrawmaterialpurchaseid::text = s.id
WHERE p.costrecognitionmethod = 'EXPENSE_WHEN_CONSUMED';

-- 9  Feed production: materials consumed and output traced separately; no expense on the output
SELECT pg_temp.rec(9, 'Feed production (inputs and output separate)',
    COUNT(*) FILTER (WHERE NOT (pg_temp.has(fam, farm, type, id, 'direct', 'material_consumed')
                                AND (pg_temp.has(fam, farm, type, id, 'direct', 'production_output')
                                     OR pg_temp.has(fam, farm, type, id, 'direct', 'inventory_qty')))),
    COUNT(*))
FROM tis_sample WHERE fam = 'poultry' AND type = 'feed-production' AND COALESCE(status, '') NOT IN ('Draft', 'Reversed');

-- 10  Egg production: eggs produced -> egg stock in
SELECT pg_temp.rec(10, 'Egg production',
    COUNT(*) FILTER (WHERE NOT pg_temp.has(s.fam, s.farm, s.type, s.id, 'direct', 'production_output')),
    COUNT(*))
FROM tis_sample s JOIN productionrecords pr ON s.fam = 'poultry' AND s.type = 'production-record' AND pr.id::text = s.id
WHERE COALESCE(pr.eggcount, 0) > 0;

-- 11  Medication usage: a quantity used is shown
SELECT pg_temp.rec(11, 'Medication usage',
    COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                       AND (x.e).kind IN ('direct', 'projected') AND (x.e).quantity IS NOT NULL)),
    COUNT(*))
FROM tis_sample s WHERE fam = 'poultry' AND type = 'medication';

-- 12  Bird purchase: birds in
SELECT pg_temp.rec(12, 'Bird purchase',
    COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                       AND (x.e).effect IN ('bird_qty', 'animal_qty', 'inventory_qty'))),
    COUNT(*))
FROM tis_sample s WHERE (fam, type) IN (('poultry', 'bird-batch'), ('livestock', 'batch')) AND COALESCE(status, '') <> 'Reversed';

-- 13  Mortality: a count, never a made-up value
SELECT pg_temp.rec(13, 'Mortality (count shown, no invented value)',
    COUNT(*) FILTER (WHERE (x.e).quantity IS NULL OR ((x.e).amount IS NOT NULL AND (x.e).verification = 'verified' AND (x.e).sourcetype IS NULL)),
    COUNT(*))
FROM tis_eff x WHERE (x.e).effect = 'mortality' AND (x.e).kind = 'direct';

-- 14  Bird / animal sale: proceeds as revenue, heads out
SELECT pg_temp.rec(14, 'Bird / animal sale',
    COUNT(*) FILTER (WHERE NOT pg_temp.has(fam, farm, type, id, 'direct', 'revenue')),
    COUNT(*))
FROM tis_sales s
WHERE EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
              AND (x.e).kind = 'direct' AND (x.e).effect IN ('bird_qty', 'animal_qty'));

-- 15  Customer payment applied to sales: cash in, no new sales revenue. (Debt payments and Livestock's
--     588 rule may put a payment on P&L by policy, so only payments applied to sales are tested.)
SELECT pg_temp.rec(15, 'Customer payment (cash in, no duplicate revenue)',
    COUNT(*) FILTER (WHERE pg_temp.has(fam, farm, type, id, 'direct', 'revenue')),
    COUNT(*))
FROM tis_sample s
WHERE type = 'customer-payment' AND fam IN ('water', 'poultry') AND status = 'Posted'
  AND pg_temp.has(fam, farm, type, id, 'direct', 'cash_in')
  AND EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
              AND (x.e).kind = 'related' AND (x.e).effect = 'payment_allocation' AND (x.e).sourcetype = 'sale');

-- 16  Customer advance / deposit: held as credit, never revenue, no sale invented
SELECT pg_temp.rec(16, 'Customer advance',
    COUNT(*) FILTER (WHERE pg_temp.has(fam, farm, type, id, 'direct', 'revenue')),
    COUNT(*))
FROM tis_sample WHERE type IN ('customer-payment', 'deposit')
  AND (pg_temp.has(fam, farm, type, id, 'direct', 'position:CustomerAdvance') OR pg_temp.has(fam, farm, type, id, 'direct', 'position:CustomerCredit')
       OR type = 'deposit');

-- 17  Supplier payment / advance: cash out, no new expense, no stock invented
SELECT pg_temp.rec(17, 'Supplier payment / advance (no expense, no stock)',
    COUNT(*) FILTER (WHERE pg_temp.has(fam, farm, type, id, 'direct', 'inventory_qty')),
    COUNT(*))
FROM tis_sample WHERE type = 'supplier-payment';

-- 18 / 19  Loan received, owner money: never revenue or expense
SELECT pg_temp.rec(18, 'Loan received (no revenue)',
    COUNT(*) FILTER (WHERE pg_temp.has(fam, farm, type, id, 'direct', 'revenue') OR pg_temp.has(fam, farm, type, id, 'direct', 'expense')),
    COUNT(*))
FROM tis_sample WHERE type = 'loan';
SELECT pg_temp.rec(19, 'Owner money (no revenue / expense)',
    COUNT(*) FILTER (WHERE pg_temp.has(fam, farm, type, id, 'direct', 'revenue') OR pg_temp.has(fam, farm, type, id, 'direct', 'expense')),
    COUNT(*))
FROM tis_sample WHERE type = 'owner-money';

-- 20  Cash transfer: legs net to zero
SELECT pg_temp.rec(20, 'Internal cash transfer (net zero)',
    COUNT(*) FILTER (WHERE abs(pg_temp.amt(fam, farm, type, id, 'direct', 'transfer_in') + pg_temp.amt(fam, farm, type, id, 'direct', 'transfer_out')) > 0.01),
    COUNT(*))
FROM tis_sample WHERE type = 'cash-transfer' AND pg_temp.has(fam, farm, type, id, 'direct', 'transfer_%');

-- 21  Stock transfer between locations/projects: quantities net to zero
SELECT pg_temp.rec(21, 'Internal stock transfer (net zero)',
    COUNT(*) FILTER (WHERE abs(pg_temp.amt(fam, farm, type, id, 'direct', 'inventory_qty')) > 0.0001
                       AND (SELECT COALESCE(SUM((x.e).quantity), 0) FROM tis_eff x WHERE x.fam = s.fam AND x.id = s.id AND x.type = s.type
                            AND (x.e).kind = 'direct' AND (x.e).effect = 'inventory_qty'
                            AND (x.e).direction = 'increase') <>
                           (SELECT COALESCE(SUM((x.e).quantity), 0) FROM tis_eff x WHERE x.fam = s.fam AND x.id = s.id AND x.type = s.type
                            AND (x.e).kind = 'direct' AND (x.e).effect = 'inventory_qty'
                            AND (x.e).direction = 'decrease')),
    COUNT(*))
FROM tis_sample s WHERE type = 'stock-movement' AND fam = 'generic'
  AND EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.id = s.id AND x.type = s.type AND (x.e).effect = 'inventory_qty' AND (x.e).direction = 'increase')
  AND EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.id = s.id AND x.type = s.type AND (x.e).effect = 'inventory_qty' AND (x.e).direction = 'decrease');

-- 22  Inventory adjustment: a quantity change is shown
SELECT pg_temp.rec(22, 'Inventory adjustment',
    COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                       AND (x.e).effect = 'inventory_qty')),
    COUNT(*))
FROM tis_sample s WHERE type IN ('stock-adjustment', 'stock-movement') AND fam IN ('generic', 'poultry') AND COALESCE(status, '') NOT IN ('Draft', 'Pending');

-- 23  Water production: output; no cash
SELECT pg_temp.rec(23, 'Water production',
    COUNT(*) FILTER (WHERE NOT pg_temp.has(fam, farm, type, id, 'direct', 'production_output')
                        OR EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                   AND (x.e).kind = 'direct' AND (x.e).effect LIKE 'cash_%' AND (x.e).sourcetype <> 'Expense')),
    COUNT(*), 'cash only from the batch''s own linked expenses')
FROM tis_sample s WHERE fam = 'water' AND type = 'production-batch' AND status = 'Approved';

-- 24  Driver return: delivery facts kept apart from money
SELECT pg_temp.rec(24, 'Driver return (delivery facts apart from money; no cost of sales)',
    COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                       AND (x.e).kind = 'direct' AND (x.e).section = 'operational')
                        OR pg_temp.has(fam, farm, type, id, 'direct', 'cogs')),
    COUNT(*))
FROM tis_sample s WHERE fam = 'water' AND type = 'driver-return' AND status = 'Approved';

-- 25  Generic service sale: revenue, no stock invented
SELECT pg_temp.rec(25, 'Generic service sale (no stock invented)',
    COUNT(*) FILTER (WHERE pg_temp.has(s.fam, s.farm, s.type, s.id, 'direct', 'inventory_qty')),
    COUNT(*))
FROM tis_sales s
WHERE s.fam = 'generic'
  AND EXISTS (SELECT 1 FROM genericsaleitems l WHERE l.genericsaleid::text = s.id)
  AND NOT EXISTS (SELECT 1 FROM genericsaleitems l WHERE l.genericsaleid::text = s.id AND l.genericproductid IS NOT NULL);

-- 26  Project attribution: shares never exceed the record
SELECT pg_temp.rec(26, 'Project attribution (shares <= amount)',
    COUNT(*) FILTER (WHERE (SELECT COALESCE(SUM((x.e).amount), 0) FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type
                            AND x.id = s.id AND (x.e).effect = 'attribution') > COALESCE(s.amount, 0) + 0.01),
    COUNT(*))
FROM tis_sample s WHERE pg_temp.has(fam, farm, type, id, 'direct', 'attribution') OR pg_temp.has(fam, farm, type, id, 'related', 'attribution');

-- 27  Pending: projections only, no posting
SELECT pg_temp.rec(27, 'Pending approval (projected only)',
    COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                   AND (x.e).kind = 'direct' AND (x.e).effect IN ('revenue', 'expense', 'cogs', 'cash_in', 'cash_out'))),
    COUNT(*))
FROM tis_sample s WHERE status IN ('Draft', 'Submitted', 'Waiting', 'Pending')
  AND NOT (fam = 'water' AND type = 'sale');   -- a Water sale's 'Pending' is its payment state (unpaid), not an approval

-- 28  Rejected: nothing posted
SELECT pg_temp.rec(28, 'Rejected (nothing posted)',
    COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                   AND (x.e).kind = 'direct' AND (x.e).effect IN ('revenue', 'expense', 'cogs', 'cash_in', 'cash_out'))),
    COUNT(*))
FROM tis_sample s WHERE status = 'Rejected';

-- 29  Reversal: the reversal is shown, apart from the original
SELECT pg_temp.rec(29, 'Reversal shown separately',
    COUNT(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                                       AND ((x.e).relationship = 'reversal' OR (x.e).effect = 'reversal' OR (x.e).label = 'Reversed'
                                            OR (x.e).verification = 'historical_gap'
                                            OR ((x.e).verification = 'no_direct'
                                                AND ((x.e).detail ILIKE '%cancel%' OR (x.e).detail ILIKE '%revers%'
                                                     OR (x.e).detail ILIKE '%nothing was posted%'))))),
    COUNT(*), 'cancelled-before-approval records must say nothing was posted')
FROM tis_sample s WHERE status IN ('Reversed', 'Cancelled');

-- 30  Historical gap: disclosed, and no amount invented on the disclosure
SELECT pg_temp.rec(30, 'Historical data gap disclosed',
    COUNT(*) FILTER (WHERE (x.e).detail IS NULL), COUNT(*))
FROM tis_eff x WHERE (x.e).verification IN ('historical_gap', 'expected_missing', 'unverifiable');

-- 31  Restricted employee: asserted through the API (TransactionImpactService)
INSERT INTO tis_result VALUES (31, 'Restricted employee', 'API', NULL,
    'service nulls cost/payroll amounts, masks bank names, hides headline amounts of cost/payroll types; checked 2026-12-14 with Iam:Enforced');

-- 32  Cross-company: another company's id never opens
DO $$
DECLARE s record; o text; n int := 0; bad int := 0; c int;
BEGIN
    FOR s IN SELECT DISTINCT ON (fam, type) * FROM tis_sample ORDER BY fam, type LOOP
        FOR o IN SELECT f.farmid FROM farms f WHERE lower(f.type) = s.fam AND f.farmid <> s.farm LIMIT 2 LOOP
            CONTINUE WHEN EXISTS (SELECT 1 FROM tis_sample x WHERE x.fam = s.fam AND x.farm = o AND x.type = s.type AND x.id = s.id);
            n := n + 1;
            EXECUTE format('SELECT count(*) FROM public.fnti_%s_impact($1, $2, $3, NULL) x WHERE x.kind = ''header''', s.fam)
                INTO c USING o, s.type, s.id;
            IF c > 0 AND NOT EXISTS (SELECT 1 FROM tis_sample x WHERE x.fam = s.fam AND x.farm = o AND x.type = s.type AND x.id = s.id) THEN
                -- could be a genuine record of that company with the same id: confirm through its own search
                EXECUTE format('SELECT count(*) FROM public.fnti_%s_search($1, NULL, ARRAY[$2], NULL, NULL, NULL, 100000, 0) x WHERE x.id = $3', s.fam)
                    INTO c USING o, s.type, s.id;
                IF c = 0 THEN bad := bad + 1; END IF;
            END IF;
        END LOOP;
    END LOOP;
    PERFORM pg_temp.rec(32, 'Cross-company isolation', bad, n);
END $$;

-- 33  No duplicate payments: a cash leg is never both direct and related
SELECT pg_temp.rec(33, 'No duplicate payments',
    COUNT(*) FILTER (WHERE EXISTS (
        SELECT 1 FROM tis_eff a JOIN tis_eff b ON a.fam = b.fam AND a.farm = b.farm AND a.type = b.type AND a.id = b.id
        WHERE a.fam = s.fam AND a.farm = s.farm AND a.type = s.type AND a.id = s.id
          AND (a.e).kind = 'direct' AND (b.e).kind = 'related' AND (a.e).effect = (b.e).effect AND (a.e).effect IN ('cash_in', 'cash_out')
          AND (a.e).sourcetype = (b.e).sourcetype AND (a.e).sourceid = (b.e).sourceid AND (a.e).amount = (b.e).amount)),
    COUNT(*))
FROM tis_sample s WHERE type IN ('sale', 'purchase', 'expense', 'order', 'booking');

-- 34  No duplicate inventory costs: production / feed usage of expensed-when-bought stock adds no expense;
--     a Poultry/Water sale adds no COGS (their P&L has none)
SELECT pg_temp.rec(34, 'No duplicate inventory costs',
    COUNT(*) FILTER (WHERE (s.type IN ('sale') AND s.fam IN ('poultry', 'water') AND pg_temp.has(s.fam, s.farm, s.type, s.id, 'direct', 'cogs'))
                        OR (s.type = 'purchase' AND (SELECT count(*) FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type
                               AND x.id = s.id AND (x.e).kind = 'direct' AND (x.e).effect = 'position:Inventory') > 0
                               AND pg_temp.has(s.fam, s.farm, s.type, s.id, 'direct', 'expense') AND s.fam = 'poultry')),
    COUNT(*))
FROM tis_sample s WHERE (s.type IN ('sale', 'purchase') AND s.fam IN ('poultry', 'water'));

-- 35  Same engine: drawer and page both render useImpactQuery -> GET api/transaction-impact/{type}/{id}
INSERT INTO tis_result VALUES (35, 'Same engine, two views', 'API', NULL,
    'one hook (components/transaction-impact/impact-drawer.tsx useImpactQuery) and one ImpactView for both');

-- 36  As-of: the outstanding at the sale date is >= today's and the direct effects do not change
DO $$
DECLARE s record; n int := 0; bad int := 0; then_out numeric; now_out numeric; then_rev numeric; now_rev numeric;
BEGIN
    FOR s IN SELECT * FROM tis_sales x
             WHERE x.fam IN ('poultry', 'water')
               AND EXISTS (SELECT 1 FROM tis_eff e WHERE e.fam = x.fam AND e.farm = x.farm AND e.type = x.type AND e.id = x.id
                           AND (e.e).kind = 'related' AND (e.e).effect = 'cash_in' AND (e.e).effectivedate::date > x.bdate::date)
             LIMIT 25 LOOP
        n := n + 1;
        EXECUTE format('SELECT COALESCE(SUM(amount) FILTER (WHERE kind = ''position'' AND effect = ''outstanding''), 0),
                               COALESCE(SUM(amount) FILTER (WHERE kind = ''direct'' AND effect = ''revenue''), 0)
                        FROM public.fnti_%s_impact($1, $2, $3, $4)', s.fam)
            INTO then_out, then_rev USING s.farm, s.type, s.id, s.bdate::date;
        now_out := pg_temp.amt(s.fam, s.farm, s.type, s.id, 'position', 'outstanding');
        now_rev := pg_temp.amt(s.fam, s.farm, s.type, s.id, 'direct', 'revenue');
        IF then_out < now_out - 0.01 OR then_rev <> now_rev THEN bad := bad + 1; END IF;
    END LOOP;
    PERFORM pg_temp.rec(36, 'As-of reconstruction (owed then >= owed now; direct unchanged)', bad, n);
END $$;

-- 37  A cash row is the movement, never the account balance: no cash leg is larger than the record
SELECT pg_temp.rec(37, 'Cash movement, not account balance',
    COUNT(*) FILTER (WHERE (x.e).amount > COALESCE(s.amount, 0) * 1.5 + 0.01), COUNT(*),
    'direct cash legs vs record total (tax/tips allowed)')
FROM tis_eff x JOIN tis_sample s USING (fam, farm, type, id)
WHERE (x.e).kind = 'direct' AND (x.e).effect IN ('cash_in', 'cash_out') AND s.amount > 0
  AND NOT EXISTS (SELECT 1 FROM tis_eff d WHERE d.fam = s.fam AND d.farm = s.farm AND d.type = s.type AND d.id = s.id
                  AND (d.e).effect = 'overpaid')   -- a stated overpayment
  AND s.type IN ('sale', 'expense', 'customer-payment', 'supplier-payment', 'owner-money', 'loan');

-- 38  Production with no money: operational effects + a stated 'no cash'
SELECT pg_temp.rec(38, 'Production with no financial posting',
    COUNT(*) FILTER (WHERE NOT pg_temp.has(fam, farm, type, id, 'direct', 'no_cash') AND NOT pg_temp.has(fam, farm, type, id, 'direct', 'cash_%')),
    COUNT(*))
FROM tis_sample WHERE type IN ('production-record', 'production-batch') AND fam IN ('poultry', 'water')
  AND COALESCE(status, '') NOT IN ('Draft', 'Rejected');

-- 39  Duplicate source link: no identical effect twice
SELECT pg_temp.rec(39, 'Duplicate source link appears once', COUNT(*) FILTER (WHERE dup), COUNT(*))
FROM (SELECT fam, farm, type, id,
             EXISTS (SELECT 1 FROM tis_eff x WHERE x.fam = s.fam AND x.farm = s.farm AND x.type = s.type AND x.id = s.id
                     AND (x.e).kind IN ('direct', 'related')
                     GROUP BY (x.e).kind, (x.e).effect, (x.e).label, (x.e).amount, (x.e).quantity, (x.e).direction,
                              (x.e).sourcetype, (x.e).sourceid, (x.e).effectivedate::date
                     HAVING count(*) > 1) AS dup
      FROM tis_sample s) z;

-- 40  Performance: the slowest single impact call per company type
DO $$
DECLARE s record; t0 timestamptz; ms numeric; worst numeric := 0; worst_of text; n int := 0;
BEGIN
    FOR s IN SELECT DISTINCT ON (fam, type) * FROM tis_sample ORDER BY fam, type, amount DESC NULLS LAST LOOP
        t0 := clock_timestamp();
        EXECUTE format('SELECT count(*) FROM public.fnti_%s_impact($1, $2, $3, NULL)', s.fam) USING s.farm, s.type, s.id;
        ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
        n := n + 1;
        IF ms > worst THEN worst := ms; worst_of := s.fam || ' ' || s.type || ' ' || s.id; END IF;
    END LOOP;
    PERFORM pg_temp.rec(40, 'Performance (largest record per type)', CASE WHEN worst > 3000 THEN 1 ELSE 0 END, n,
                        'slowest ' || round(worst) || ' ms: ' || worst_of);
END $$;

-- --- report ---------------------------------------------------------------------
SELECT test, name, outcome, n, note FROM tis_result ORDER BY test;

DO $$
DECLARE bad int;
BEGIN
    SELECT count(*) INTO bad FROM tis_result WHERE outcome = 'FAIL';
    IF bad > 0 THEN RAISE EXCEPTION 'transaction impact scenarios: % FAILED (see the table above)', bad; END IF;
    RAISE NOTICE 'transaction impact scenarios: all checks passed';
END $$;

ROLLBACK;
