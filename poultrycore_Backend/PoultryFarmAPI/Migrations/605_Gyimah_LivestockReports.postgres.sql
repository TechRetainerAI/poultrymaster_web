-- 605: Livestock reports like poultry's (lib/reports/poultry-reports-config.ts).
-- Five read-only report functions; the other new reports are built from
-- endpoints that already exist. Nothing is stored. Safe to re-run.
--
--   splivestockrpt_daily        day x group: head, eggs, milk, deaths, culls,
--                               feed kg and cost; and per day for the farm:
--                               sales, costs, stock bought, cash in / out.
--                               (Daily Production, Per-Head Production, Daily
--                               Report, Daily Business Summary, Farm Summary.)
--   splivestockrpt_purchases    each animal purchase: bought, placed, waiting,
--                               and what became of its groups (Animal Purchase
--                               Reconciliation, like Batch Bird Reconciliation).
--   splivestockrpt_costoutput   per group and for the farm: feed and total cost
--                               per egg, per litre of milk, per kg gained.
--   splivestockrpt_expenses     every cost that is an expense, by category,
--                               group and month (Expense Summary).
--   splivestockrpt_monthly      month by month: revenue, expenses, profit, cash
--                               in / out, eggs, milk, deaths (Financial Dashboard).

BEGIN;

-- Head in a group at the end of a day.
CREATE OR REPLACE FUNCTION public.fnlivestockrpt_head(p_groupid integer, p_date date)
 RETURNS numeric LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(SUM(quantity), 0) FROM livestockheadmovements
    WHERE groupid = p_groupid AND reversedat IS NULL AND movementdate <= p_date;
$f$;

-- Feed used, in kg where the item says how many kg a unit holds.
CREATE OR REPLACE FUNCTION public.fnlivestockrpt_feedkg(p_qty numeric, p_unit text, p_kgperunit numeric)
 RETURNS numeric LANGUAGE sql IMMUTABLE AS $f$
    SELECT p_qty * CASE WHEN lower(btrim(p_unit)) = 'kg' THEN 1 ELSE COALESCE(p_kgperunit, 1) END;
$f$;

-- ---------------------------------------------------------------------------
-- 1. Day by day
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockrpt_daily(p_farmid text, p_from date, p_to date, p_groupid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH d AS (SELECT gs::date AS day FROM generate_series(p_from, p_to, interval '1 day') gs),
    g AS (
        SELECT gr.groupid, gr.name, gr.speciescode, sp.name AS species, sp.produceseggs, sp.producesmilk
        FROM livestockgroups gr LEFT JOIN livestockspecies sp ON sp.speciescode = gr.speciescode
        WHERE gr.farmid = p_farmid AND NOT gr.isdeleted AND (p_groupid IS NULL OR gr.groupid = p_groupid)
    ),
    prod AS (
        SELECT groupid, recorddate AS day, SUM(COALESCE(eggscollected, 0)) eggs, SUM(COALESCE(eggsbroken, 0)) broken,
               SUM(COALESCE(milklitres, 0)) milk, SUM(COALESCE(deaths, 0)) deaths, SUM(COALESCE(culls, 0)) culls
        FROM livestockproductionrecords
        WHERE farmid = p_farmid AND NOT isdeleted AND recorddate BETWEEN p_from AND p_to
        GROUP BY 1, 2
    ),
    feed AS (
        SELECT m.groupid, m.movementdate AS day, -SUM(fnlivestockrpt_feedkg(m.quantity, i.unit, i.kgperunit)) kg, -SUM(m.totalcost) cost
        FROM livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid
        WHERE m.farmid = p_farmid AND m.reversedat IS NULL AND m.movementtype = 'Usage' AND i.category = 'Feed'
          AND m.groupid IS NOT NULL AND m.movementdate BETWEEN p_from AND p_to
        GROUP BY 1, 2
    ),
    rows AS (
        SELECT d.day, g.groupid, g.name, g.species, g.produceseggs, g.producesmilk, fnlivestockrpt_head(g.groupid, d.day) AS head,
               COALESCE(p.eggs, 0) eggs, COALESCE(p.broken, 0) broken, COALESCE(p.milk, 0) milk,
               COALESCE(p.deaths, 0) deaths, COALESCE(p.culls, 0) culls, COALESCE(f.kg, 0) feedkg, COALESCE(f.cost, 0) feedcost
        FROM d CROSS JOIN g
        LEFT JOIN prod p ON p.groupid = g.groupid AND p.day = d.day
        LEFT JOIN feed f ON f.groupid = g.groupid AND f.day = d.day
    ),
    live AS (SELECT * FROM rows WHERE head > 0 OR eggs + broken + milk + deaths + culls + feedkg <> 0),
    money AS (
        SELECT d.day,
            CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(total) FROM livestocksales WHERE farmid = p_farmid AND reversedat IS NULL AND saledate = d.day), 0) ELSE 0 END AS sales,
            CASE WHEN p_groupid IS NULL THEN
                COALESCE((SELECT SUM(amount) FROM livestockexpenses WHERE farmid = p_farmid AND reversedat IS NULL AND expensedate = d.day), 0)
              + COALESCE((SELECT SUM(l.linetotal) FROM livestockpurchaselines l JOIN livestockpurchases pu ON pu.purchaseid = l.purchaseid
                          WHERE pu.farmid = p_farmid AND pu.reversedat IS NULL AND l.linetype = 'Expense' AND pu.purchasedate = d.day), 0)
              + COALESCE((SELECT SUM(pl.gross) FROM livestockpaylines pl JOIN livestockpayruns r ON r.runid = pl.runid
                          WHERE r.farmid = p_farmid AND r.reversedat IS NULL AND r.paydate = d.day), 0)
              ELSE 0 END AS costs,
            CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(total) FROM livestockpurchases WHERE farmid = p_farmid AND reversedat IS NULL AND purchasedate = d.day), 0) ELSE 0 END AS purchases,
            CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT SUM(amount) FILTER (WHERE amount > 0) FROM livestockcashtransactions
                     WHERE farmid = p_farmid AND reversedat IS NULL AND txdate = d.day AND COALESCE(sourcetype, '') <> 'Transfer'), 0) ELSE 0 END AS cashin,
            CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT -SUM(amount) FILTER (WHERE amount < 0) FROM livestockcashtransactions
                     WHERE farmid = p_farmid AND reversedat IS NULL AND txdate = d.day AND COALESCE(sourcetype, '') <> 'Transfer'), 0) ELSE 0 END AS cashout,
            CASE WHEN p_groupid IS NULL THEN COALESCE((SELECT -SUM(totalcost) FROM livestockstockmovements
                     WHERE farmid = p_farmid AND reversedat IS NULL AND movementtype = 'Loss' AND movementdate = d.day), 0) ELSE 0 END AS losses
        FROM d
    )
    SELECT jsonb_build_object(
        'from', p_from, 'to', p_to, 'groupId', p_groupid,
        'groups', (SELECT COALESCE(jsonb_agg(jsonb_build_object('groupId', groupid, 'name', name, 'species', species,
                        'producesEggs', COALESCE(produceseggs, FALSE), 'producesMilk', COALESCE(producesmilk, FALSE)) ORDER BY name), '[]'::jsonb) FROM g),
        'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'date', day, 'groupId', groupid, 'groupName', name, 'species', species, 'head', head,
                    'eggs', eggs, 'broken', broken, 'milk', milk, 'deaths', deaths, 'culls', culls,
                    'feedKg', round(feedkg, 2), 'feedCost', round(feedcost, 2),
                    'eggsPerHead', CASE WHEN head > 0 AND COALESCE(produceseggs, FALSE) THEN round(eggs / head * 100, 1) END,
                    'milkPerHead', CASE WHEN head > 0 AND COALESCE(producesmilk, FALSE) THEN round(milk / head, 2) END,
                    'feedPerHead', CASE WHEN head > 0 THEN round(feedkg / head, 3) END)
                 ORDER BY day DESC, name), '[]'::jsonb) FROM live),
        'byDay', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'date', m.day,
                    'head', COALESCE((SELECT SUM(head) FROM live WHERE live.day = m.day), 0),
                    'eggs', COALESCE((SELECT SUM(eggs) FROM live WHERE live.day = m.day), 0),
                    'broken', COALESCE((SELECT SUM(broken) FROM live WHERE live.day = m.day), 0),
                    'milk', COALESCE((SELECT SUM(milk) FROM live WHERE live.day = m.day), 0),
                    'deaths', COALESCE((SELECT SUM(deaths) FROM live WHERE live.day = m.day), 0),
                    'culls', COALESCE((SELECT SUM(culls) FROM live WHERE live.day = m.day), 0),
                    'feedKg', COALESCE((SELECT round(SUM(feedkg), 2) FROM live WHERE live.day = m.day), 0),
                    'feedCost', COALESCE((SELECT round(SUM(feedcost), 2) FROM live WHERE live.day = m.day), 0),
                    'sales', m.sales, 'costs', m.costs, 'purchases', m.purchases, 'cashIn', m.cashin, 'cashOut', m.cashout, 'losses', m.losses,
                    'net', m.sales - m.costs - COALESCE((SELECT SUM(feedcost) FROM live WHERE live.day = m.day), 0))
                 ORDER BY m.day DESC), '[]'::jsonb) FROM money m),
        'totals', jsonb_build_object(
            'eggs', COALESCE((SELECT SUM(eggs) FROM live), 0), 'broken', COALESCE((SELECT SUM(broken) FROM live), 0),
            'milk', COALESCE((SELECT SUM(milk) FROM live), 0), 'deaths', COALESCE((SELECT SUM(deaths) FROM live), 0),
            'culls', COALESCE((SELECT SUM(culls) FROM live), 0), 'feedKg', COALESCE((SELECT round(SUM(feedkg), 2) FROM live), 0),
            'feedCost', COALESCE((SELECT round(SUM(feedcost), 2) FROM live), 0),
            'headNow', COALESCE((SELECT SUM(head) FROM live WHERE day = p_to), 0),
            'sales', COALESCE((SELECT SUM(sales) FROM money), 0), 'costs', COALESCE((SELECT SUM(costs) FROM money), 0),
            'purchases', COALESCE((SELECT SUM(purchases) FROM money), 0), 'cashIn', COALESCE((SELECT SUM(cashin) FROM money), 0),
            'cashOut', COALESCE((SELECT SUM(cashout) FROM money), 0), 'losses', COALESCE((SELECT SUM(losses) FROM money), 0)));
$f$;

-- ---------------------------------------------------------------------------
-- 2. Animal purchases: what became of every animal bought
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockrpt_purchases(p_farmid text, p_from date DEFAULT NULL, p_to date DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH b AS (
        SELECT b.*, sp.name AS species, su.name AS supplier,
               COALESCE((SELECT SUM(m.quantity) FROM livestockheadmovements m WHERE m.batchid = b.batchid AND m.movementtype = 'Intake' AND m.reversedat IS NULL), 0) AS placed,
               ARRAY(SELECT DISTINCT gr.groupid FROM livestockgroups gr WHERE NOT gr.isdeleted AND (gr.batchid = b.batchid
                       OR gr.groupid IN (SELECT m.groupid FROM livestockheadmovements m WHERE m.batchid = b.batchid AND m.reversedat IS NULL))) AS groupids
        FROM livestockbatches b
        LEFT JOIN livestockspecies sp ON sp.speciescode = b.speciescode
        LEFT JOIN supplier su ON su.supplierid = b.supplierid
        WHERE b.farmid = p_farmid AND NOT b.isdeleted
          AND (p_from IS NULL OR b.intakedate >= p_from) AND (p_to IS NULL OR b.intakedate <= p_to)
    ),
    x AS (
        SELECT b.*,
            (SELECT string_agg(name, ', ' ORDER BY name) FROM livestockgroups WHERE groupid = ANY (b.groupids)) AS groupnames,
            COALESCE((SELECT -SUM(quantity) FROM livestockheadmovements WHERE groupid = ANY (b.groupids) AND reversedat IS NULL AND movementtype = 'Death'), 0) AS died,
            COALESCE((SELECT -SUM(quantity) FROM livestockheadmovements WHERE groupid = ANY (b.groupids) AND reversedat IS NULL AND movementtype = 'Cull'), 0) AS culled,
            COALESCE((SELECT -SUM(quantity) FROM livestockheadmovements WHERE groupid = ANY (b.groupids) AND reversedat IS NULL AND movementtype = 'Sale'), 0) AS sold,
            COALESCE((SELECT SUM(fnlivestockrpt_head(gid, (now() at time zone 'utc')::date)) FROM unnest(b.groupids) gid), 0) AS alive
        FROM b
    )
    SELECT jsonb_build_object(
        'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                    'batchId', batchid, 'batchCode', batchcode, 'species', species, 'breed', breed, 'intakeDate', intakedate,
                    'supplier', supplier, 'bought', quantity, 'costPerHead', costperhead, 'totalCost', totalcost,
                    'placed', placed, 'waiting', GREATEST(quantity - placed, 0), 'groups', groupnames,
                    'died', died, 'culled', culled, 'sold', sold, 'aliveInGroups', alive,
                    'sharedGroups', EXISTS (SELECT 1 FROM livestockheadmovements m WHERE m.groupid = ANY (x.groupids) AND m.movementtype = 'Intake'
                                            AND m.reversedat IS NULL AND m.batchid IS DISTINCT FROM x.batchid))
                 ORDER BY intakedate DESC, batchid DESC), '[]'::jsonb) FROM x),
        'totals', jsonb_build_object(
            'bought', COALESCE((SELECT SUM(quantity) FROM x), 0), 'placed', COALESCE((SELECT SUM(placed) FROM x), 0),
            'waiting', COALESCE((SELECT SUM(GREATEST(quantity - placed, 0)) FROM x), 0),
            'cost', COALESCE((SELECT SUM(totalcost) FROM x), 0)));
$f$;

-- ---------------------------------------------------------------------------
-- 3. Cost per output
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockrpt_costoutput(p_farmid text, p_from date, p_to date)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE v_rows jsonb := '[]'::jsonb; r record; pl jsonb; v_farm jsonb;
        v_eggs numeric; v_milk numeric; v_gain numeric; v_feedkg numeric; v_feedcost numeric; v_cost numeric; v_rev numeric;
        f_eggs numeric := 0; f_milk numeric := 0; f_gain numeric := 0; f_feedkg numeric := 0; f_feedcost numeric := 0;
BEGIN
    FOR r IN
        SELECT gr.groupid, gr.name, sp.name AS species, COALESCE(sp.produceseggs, FALSE) eggs, COALESCE(sp.producesmilk, FALSE) milk
        FROM livestockgroups gr LEFT JOIN livestockspecies sp ON sp.speciescode = gr.speciescode
        WHERE gr.farmid = p_farmid AND NOT gr.isdeleted AND gr.startdate <= p_to AND (gr.closeddate IS NULL OR gr.closeddate >= p_from)
        ORDER BY gr.name
    LOOP
        SELECT COALESCE(SUM(eggscollected), 0), COALESCE(SUM(milklitres), 0) INTO v_eggs, v_milk
        FROM livestockproductionrecords WHERE groupid = r.groupid AND NOT isdeleted AND recorddate BETWEEN p_from AND p_to;
        SELECT -COALESCE(SUM(fnlivestockrpt_feedkg(m.quantity, i.unit, i.kgperunit)), 0), -COALESCE(SUM(m.totalcost), 0) INTO v_feedkg, v_feedcost
        FROM livestockstockmovements m JOIN livestockitems i ON i.itemid = m.itemid
        WHERE m.groupid = r.groupid AND m.reversedat IS NULL AND m.movementtype = 'Usage' AND i.category = 'Feed' AND m.movementdate BETWEEN p_from AND p_to;
        -- Weight gained: (last average - first average) x head now, from the period's weigh-ins.
        SELECT CASE WHEN count(*) >= 2 THEN
                    ((array_agg(avgweightkg ORDER BY weighdate DESC, weighinid DESC))[1] - (array_agg(avgweightkg ORDER BY weighdate, weighinid))[1])
                    * fnlivestockrpt_head(r.groupid, p_to) END
          INTO v_gain
        FROM livestockweighins WHERE groupid = r.groupid AND animalid IS NULL AND NOT isdeleted AND weighdate BETWEEN p_from AND p_to;
        pl := splivestock_profitloss(p_farmid, p_from, p_to, r.groupid);
        v_cost := (pl->'costs'->>'total')::numeric; v_rev := (pl->'income'->>'total')::numeric;
        f_eggs := f_eggs + v_eggs; f_milk := f_milk + v_milk; f_gain := f_gain + GREATEST(COALESCE(v_gain, 0), 0);
        f_feedkg := f_feedkg + v_feedkg; f_feedcost := f_feedcost + v_feedcost;
        CONTINUE WHEN v_eggs = 0 AND v_milk = 0 AND v_feedkg = 0 AND v_cost = 0 AND v_rev = 0 AND v_gain IS NULL;
        v_rows := v_rows || jsonb_build_array(jsonb_build_object(
            'groupId', r.groupid, 'groupName', r.name, 'species', r.species, 'head', fnlivestockrpt_head(r.groupid, p_to),
            'eggs', v_eggs, 'milk', v_milk, 'kgGained', round(v_gain, 2), 'feedKg', round(v_feedkg, 2), 'feedCost', round(v_feedcost, 2),
            'groupCost', round(v_cost, 2), 'revenue', round(v_rev, 2), 'profit', round(v_rev - v_cost, 2),
            'feedCostPerEgg', CASE WHEN v_eggs > 0 THEN round(v_feedcost / v_eggs, 4) END,
            'costPerEgg', CASE WHEN v_eggs > 0 AND NOT r.milk THEN round(v_cost / v_eggs, 4) END,
            'feedCostPerLitre', CASE WHEN v_milk > 0 THEN round(v_feedcost / v_milk, 4) END,
            'costPerLitre', CASE WHEN v_milk > 0 AND NOT r.eggs THEN round(v_cost / v_milk, 4) END,
            'feedPerKgGain', CASE WHEN v_gain > 0 THEN round(v_feedkg / v_gain, 3) END,
            'costPerKgGain', CASE WHEN v_gain > 0 THEN round(v_cost / v_gain, 4) END));
    END LOOP;
    pl := splivestock_profitloss(p_farmid, p_from, p_to, NULL);
    v_cost := (pl->'costs'->>'total')::numeric;
    v_farm := jsonb_build_object(
        'eggs', f_eggs, 'milk', f_milk, 'kgGained', round(f_gain, 2), 'feedKg', round(f_feedkg, 2), 'feedCost', round(f_feedcost, 2),
        'totalCost', round(v_cost, 2), 'revenue', round((pl->'income'->>'total')::numeric, 2),
        'feedCostPerEgg', CASE WHEN f_eggs > 0 THEN round(f_feedcost / f_eggs, 4) END,
        'feedCostPerLitre', CASE WHEN f_milk > 0 THEN round(f_feedcost / f_milk, 4) END,
        'feedPerKgGain', CASE WHEN f_gain > 0 THEN round(f_feedkg / f_gain, 3) END);
    RETURN jsonb_build_object('from', p_from, 'to', p_to, 'groups', v_rows, 'farm', v_farm);
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Expense summary: every cost that is an expense
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockrpt_expenses(p_farmid text, p_from date, p_to date)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH e AS (
        SELECT x.expensedate AS d, x.category AS cat, COALESCE(x.description, x.category) AS descr, g.name AS grp, x.amount AS amt,
               'Expense' AS src, x.expenseid AS id
        FROM livestockexpenses x LEFT JOIN livestockgroups g ON g.groupid = x.groupid
        WHERE x.farmid = p_farmid AND x.reversedat IS NULL AND x.expensedate BETWEEN p_from AND p_to
        UNION ALL
        SELECT p.purchasedate, COALESCE(l.expensecategory, 'Other'), COALESCE(l.description, p.reference, 'Bill'), g.name, l.linetotal, 'Bill', p.purchaseid
        FROM livestockpurchaselines l JOIN livestockpurchases p ON p.purchaseid = l.purchaseid LEFT JOIN livestockgroups g ON g.groupid = l.groupid
        WHERE p.farmid = p_farmid AND p.reversedat IS NULL AND l.linetype = 'Expense' AND p.purchasedate BETWEEN p_from AND p_to
        UNION ALL
        SELECT r.paydate, 'Staff pay', 'Payroll ' || to_char(r.periodstart, 'DD Mon') || '–' || to_char(r.periodend, 'DD Mon YYYY'), NULL,
               (SELECT SUM(gross) FROM livestockpaylines WHERE runid = r.runid), 'Payroll', r.runid
        FROM livestockpayruns r WHERE r.farmid = p_farmid AND r.reversedat IS NULL AND r.paydate BETWEEN p_from AND p_to
        UNION ALL
        SELECT r.repaydate, 'Loan interest & fees', 'Loan repayment', NULL, r.interest + r.fees, 'Loan', r.repaymentid
        FROM livestockloanrepayments r JOIN livestockloans l ON l.loanid = r.loanid
        WHERE l.farmid = p_farmid AND r.reversedat IS NULL AND r.interest + r.fees <> 0 AND r.repaydate BETWEEN p_from AND p_to
    )
    SELECT jsonb_build_object(
        'from', p_from, 'to', p_to, 'total', COALESCE((SELECT SUM(amt) FROM e), 0), 'count', (SELECT count(*) FROM e),
        'byCategory', (SELECT COALESCE(jsonb_agg(jsonb_build_object('category', cat, 'amount', amt, 'count', n) ORDER BY amt DESC), '[]'::jsonb)
                       FROM (SELECT cat, SUM(amt) amt, count(*) n FROM e GROUP BY cat) z),
        'byGroup', (SELECT COALESCE(jsonb_agg(jsonb_build_object('group', COALESCE(grp, 'Whole farm'), 'amount', amt, 'count', n) ORDER BY amt DESC), '[]'::jsonb)
                    FROM (SELECT grp, SUM(amt) amt, count(*) n FROM e GROUP BY grp) z),
        'byMonth', (SELECT COALESCE(jsonb_agg(jsonb_build_object('month', m, 'amount', amt) ORDER BY m), '[]'::jsonb)
                    FROM (SELECT to_char(d, 'YYYY-MM') m, SUM(amt) amt FROM e GROUP BY 1) z),
        'rows', (SELECT COALESCE(jsonb_agg(jsonb_build_object('date', d, 'category', cat, 'description', descr, 'group', grp, 'amount', amt,
                    'source', src, 'sourceId', id) ORDER BY d DESC, id DESC), '[]'::jsonb) FROM e));
$f$;

-- ---------------------------------------------------------------------------
-- 5. Month by month
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.splivestockrpt_monthly(p_farmid text, p_from date, p_to date)
 RETURNS jsonb LANGUAGE plpgsql STABLE AS $f$
DECLARE v_out jsonb := '[]'::jsonb; m date; a date; b date; st jsonb;
BEGIN
    m := date_trunc('month', p_from)::date;
    WHILE m <= p_to LOOP
        a := GREATEST(m, p_from); b := LEAST((m + interval '1 month - 1 day')::date, p_to);
        st := splivestock_plstatement(p_farmid, a, b, NULL);
        v_out := v_out || jsonb_build_array(jsonb_build_object(
            'month', to_char(m, 'YYYY-MM'), 'from', a, 'to', b,
            'revenue', (st->>'totalRevenue')::numeric, 'expenses', (st->>'totalExpenses')::numeric, 'netProfit', (st->>'netProfit')::numeric,
            'cashIn', COALESCE((SELECT SUM(amount) FILTER (WHERE amount > 0) FROM livestockcashtransactions
                                WHERE farmid = p_farmid AND reversedat IS NULL AND txdate BETWEEN a AND b AND COALESCE(sourcetype, '') <> 'Transfer'), 0),
            'cashOut', COALESCE((SELECT -SUM(amount) FILTER (WHERE amount < 0) FROM livestockcashtransactions
                                 WHERE farmid = p_farmid AND reversedat IS NULL AND txdate BETWEEN a AND b AND COALESCE(sourcetype, '') <> 'Transfer'), 0),
            'eggs', COALESCE((SELECT SUM(eggscollected) FROM livestockproductionrecords WHERE farmid = p_farmid AND NOT isdeleted AND recorddate BETWEEN a AND b), 0),
            'milk', COALESCE((SELECT SUM(milklitres) FROM livestockproductionrecords WHERE farmid = p_farmid AND NOT isdeleted AND recorddate BETWEEN a AND b), 0),
            'deaths', COALESCE((SELECT SUM(deaths) FROM livestockproductionrecords WHERE farmid = p_farmid AND NOT isdeleted AND recorddate BETWEEN a AND b), 0)));
        m := (m + interval '1 month')::date;
    END LOOP;
    RETURN jsonb_build_object('from', p_from, 'to', p_to, 'months', v_out);
END
$f$;

COMMIT;
