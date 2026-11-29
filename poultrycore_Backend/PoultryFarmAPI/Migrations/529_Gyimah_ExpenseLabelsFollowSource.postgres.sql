-- 529: records made by another record show THAT record's project.
--
-- Part 1 -- Expenses list (spgenericproject_labels):
--
-- A recorded purchase, a payroll run and an internal-use entry each write a
-- matching row on Expenses (genericexpenses.sourcetype = 'Purchase' /
-- 'GenericPayrollRun' / 'GenericInternalUsage', sourceid = that record). The
-- project is saved on the source (PurchaseLine / PayrollRun / InternalUsage),
-- never on the expense row, so the Expenses list's Project / contract column
-- and filter showed them as General.
--
-- Labels only. Cash & Accounts, Financial Activity and the project P&L already
-- read the source's project and are unchanged. An expense row that somehow has
-- its own tag keeps it (the source is not added on top).
--
-- Part 2 -- Cash & Accounts / Reconciliation (spgenericproject_cashshares):
-- the cash-ledger rows of a loan (LoanReceived, and LoanCancelled when it is
-- reversed to Draft) showed General although the loan has a project. The
-- project cash flow (496) takes loans from the loan tables and skips these
-- ledger rows so nothing is counted twice, and cashshares only labelled rows
-- the project cash flow uses. They now take the loan's project share. Labels
-- only: no total, balance or project cash flow changes.
--
-- Idempotent: CREATE OR REPLACE of spgenericproject_labels (last: 501) and
-- spgenericproject_cashshares (last: 501). Same signatures; no API rebuild.

CREATE OR REPLACE FUNCTION public.spgenericproject_labels(p_farmid text, p_sourcetype text, p_ids integer[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE
AS $function$
    WITH a AS (
        -- Stored tags (unchanged from 483) for every type except payments.
        SELECT a.sourceid, a.genericprojectid,
               CASE WHEN a.sourcetype IN ('SaleLine', 'PurchaseLine') THEN NULL ELSE a.share END AS share
        FROM genericprojectallocations a
        WHERE p_sourcetype NOT IN ('CustomerPayment', 'SupplierPayment', 'DeferredLot')
          AND a.farmid = p_farmid AND a.status = 'Active'
          AND a.sourcetype = CASE p_sourcetype WHEN 'Sale' THEN 'SaleLine' WHEN 'Purchase' THEN 'PurchaseLine' ELSE p_sourcetype END
          AND (p_ids IS NULL OR a.sourceid = ANY (p_ids))
        UNION ALL
        -- 529: expense rows made by a purchase, payroll run or internal use
        -- follow the project of the record that made them.
        SELECT e.genericexpenseid, s.genericprojectid,
               CASE WHEN s.sourcetype = 'PurchaseLine' THEN NULL ELSE s.share END
        FROM genericexpenses e
        JOIN genericprojectallocations s
          ON s.farmid = e.farmid AND s.status = 'Active' AND s.sourceid = e.sourceid
         AND s.sourcetype = CASE e.sourcetype WHEN 'Purchase' THEN 'PurchaseLine'
                                              WHEN 'GenericPayrollRun' THEN 'PayrollRun'
                                              WHEN 'GenericInternalUsage' THEN 'InternalUsage' END
        WHERE p_sourcetype = 'Expense' AND e.farmid = p_farmid AND e.sourcetype IS NOT NULL
          AND (p_ids IS NULL OR e.genericexpenseid = ANY (p_ids))
          AND NOT EXISTS (SELECT 1 FROM genericprojectallocations o
                          WHERE o.farmid = e.farmid AND o.status = 'Active'
                            AND o.sourcetype = 'Expense' AND o.sourceid = e.genericexpenseid)
        UNION ALL
        -- Payments: what they paid follows the documents, the rest the advance.
        SELECT k.keyid, k.projectid, k.share
        FROM fngenericproject_keyshares(p_farmid) k
        WHERE p_sourcetype IN ('CustomerPayment', 'SupplierPayment')
          AND k.keytype = p_sourcetype || 'Cash'
          AND k.share > 0
          AND (p_ids IS NULL OR k.keyid = ANY (p_ids))
        UNION ALL
        -- 501: a deferred-cost lot is a stock-in movement; a purchase lot belongs
        -- to the projects of its purchase's lines for that product. Other lots
        -- (opening stock, adjustments, production) are General.
        SELECT m.genericstockmovementid, a.genericprojectid, NULL::numeric
        FROM genericstockmovements m
        JOIN genericpurchaseitems i ON i.genericpurchaseid = m.referenceid AND i.genericproductid = m.genericproductid
        JOIN genericprojectallocations a ON a.farmid = p_farmid AND a.status = 'Active' AND a.sourcetype = 'PurchaseLine'
             AND a.sourceid = i.genericpurchaseid AND a.sourcelineid = i.genericpurchaseitemid
        WHERE p_sourcetype = 'DeferredLot' AND m.farmid = p_farmid AND m.referencetype = 'Purchase'
          AND (p_ids IS NULL OR m.genericstockmovementid = ANY (p_ids))
    ), per AS (
        -- One entry per (record, project). A share is only given when every row
        -- behind it has one.
        SELECT a.sourceid, a.genericprojectid,
               CASE WHEN bool_or(a.share IS NULL) THEN NULL ELSE round(sum(a.share), 15) END AS share
        FROM a GROUP BY a.sourceid, a.genericprojectid
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('sourceId', x.sourceid, 'projects', x.projects)), '[]'::jsonb)
    FROM (SELECT per.sourceid,
                 jsonb_agg(jsonb_build_object('projectId', per.genericprojectid,
                                              'label', p.projectnumber || ' — ' || p.name,
                                              'share', per.share)
                           ORDER BY p.projectnumber) AS projects
          FROM per JOIN genericprojects p ON p.genericprojectid = per.genericprojectid
          GROUP BY per.sourceid) x;
$function$;

CREATE OR REPLACE FUNCTION public.spgenericproject_cashshares(
    p_farmid text, p_accountid integer, p_from date, p_to date)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    WITH c AS (
        SELECT c.cashtransactionid AS id, c.projectid, c.share
        FROM fngenericproject_cash(p_farmid, COALESCE(p_from, DATE '2000-01-01'), COALESCE(p_to, DATE '2100-01-01')) c
        WHERE c.projectid IS NOT NULL AND c.share > 0
        UNION ALL
        -- 529: a loan's own ledger rows follow the loan (see the header).
        SELECT t.genericcashtransactionid, k.projectid, sum(k.share)
        FROM genericcashtransactions t
        JOIN fngenericproject_keyshares(p_farmid) k
          ON k.keytype = 'Loan' AND k.keyid = t.sourceid AND k.productid IS NULL
        WHERE t.farmid = p_farmid AND t.sourcetype IN ('LoanReceived', 'LoanCancelled')
          AND t.transactiondate::date BETWEEN COALESCE(p_from, DATE '2000-01-01') AND COALESCE(p_to, DATE '2100-01-01')
        GROUP BY t.genericcashtransactionid, k.projectid
        HAVING sum(k.share) > 0
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('cashTransactionId', x.id, 'projects', x.projects)), '[]'::jsonb)
    FROM (
        SELECT c.id,
               jsonb_agg(jsonb_build_object('projectId', c.projectid, 'share', round(c.share, 15),
                                            'label', p.projectnumber || ' — ' || p.name)
                         ORDER BY c.projectid) AS projects
        FROM c
        JOIN genericcashtransactions t ON t.genericcashtransactionid = c.id AND t.farmid = p_farmid
        JOIN genericprojects p ON p.genericprojectid = c.projectid
        WHERE (p_accountid IS NULL OR t.genericcashaccountid = p_accountid)
        GROUP BY c.id
    ) x;
$f$;
