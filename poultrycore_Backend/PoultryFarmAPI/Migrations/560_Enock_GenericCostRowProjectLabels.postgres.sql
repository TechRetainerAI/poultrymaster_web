-- 560: automatic stock-cost expense rows show their document's project.
--
-- 559 writes a non-cash Expenses row when deferred stock cost reaches the P&L
-- (sourcetype 'GenericSaleCost' = a sale, 'GenericInternalUsageCost' = an
-- internal use). The project is saved on the sale's lines / the internal use,
-- never on the expense row, and spgenericproject_labels (529) only knew the
-- Purchase / PayrollRun / InternalUsage sources -- so the Expenses list's
-- Project / contract column showed these rows as General, while Sales and the
-- P&L showed the right project.
--
-- Now: a sale's cost row follows the projects of that sale's lines; an internal
-- use's cost row follows the internal use's project (the same attribution the
-- project P&L already uses via fngenericproject_keyshares, 559). Delivery,
-- stock-loss and other stock-cost rows stay General, as in the P&L.
--
-- Labels only: no amount, total or report figure changes.
-- Idempotent: CREATE OR REPLACE of spgenericproject_labels (last: 529, body
-- checked against dev before applying). Same signature; no API rebuild.

BEGIN;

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
               CASE WHEN s.sourcetype IN ('PurchaseLine', 'SaleLine') THEN NULL ELSE s.share END
        FROM genericexpenses e
        JOIN genericprojectallocations s
          ON s.farmid = e.farmid AND s.status = 'Active' AND s.sourceid = e.sourceid
         AND s.sourcetype = CASE e.sourcetype WHEN 'Purchase' THEN 'PurchaseLine'
                                              WHEN 'GenericPayrollRun' THEN 'PayrollRun'
                                              WHEN 'GenericInternalUsage' THEN 'InternalUsage'
                                              -- 560: 559's automatic stock-cost rows
                                              WHEN 'GenericSaleCost' THEN 'SaleLine'
                                              WHEN 'GenericInternalUsageCost' THEN 'InternalUsage' END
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

COMMIT;
