-- Migration 685: Add Tax Method, Taxable, and Total columns to Purchase & Expense Tax Register
-- Mirrors the Sales Tax Register columns added in migration 683.

DROP FUNCTION IF EXISTS fngeneric_purchasetaxregister(TEXT, DATE, DATE);

CREATE OR REPLACE FUNCTION fngeneric_purchasetaxregister(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    source_type VARCHAR, source_id INT, transaction_date DATE,
    reference VARCHAR, supplier_name VARCHAR,
    product_or_expense VARCHAR,
    tax_calc_method VARCHAR, tax_rate DECIMAL, taxable_amount DECIMAL,
    tax_amount DECIMAL, total_amount DECIMAL,
    tax_inclusive BOOLEAN,
    recoverable_amount DECIMAL, nonrecoverable_amount DECIMAL,
    recoverability VARCHAR, status VARCHAR
) LANGUAGE sql STABLE AS $$
    -- Purchase items with tax
    SELECT 'Purchase'::VARCHAR, p.genericpurchaseid, p.purchasedate::date,
           p.invoicenumber,
           COALESCE(sp.suppliername, ''),
           COALESCE(i.description, ''),
           CASE WHEN COALESCE(i.taxinclusive, FALSE) THEN 'Inclusive'::VARCHAR ELSE 'Exclusive'::VARCHAR END,
           COALESCE(i.taxrate, 0),
           -- Taxable (P&L amount): if inclusive, strip tax; if exclusive, full line total
           CASE WHEN COALESCE(i.taxinclusive, FALSE)
                THEN i.linetotal - COALESCE(i.taxamount, 0)
                ELSE i.linetotal
           END,
           COALESCE(i.taxamount, 0),
           -- Total (what was paid): if inclusive it's linetotal; if exclusive add tax
           CASE WHEN COALESCE(i.taxinclusive, FALSE)
                THEN i.linetotal
                ELSE i.linetotal + COALESCE(i.taxamount, 0)
           END,
           COALESCE(i.taxinclusive, FALSE),
           COALESCE(i.recoverableamount, 0),
           COALESCE(i.nonrecoverableamount, 0),
           COALESCE(i.recoverability, 'FullyRecoverable'),
           p.status
    FROM genericpurchases p
    JOIN genericpurchaseitems i ON i.genericpurchaseid = p.genericpurchaseid
    LEFT JOIN genericsuppliers sp ON sp.genericsupplierid = p.genericsupplierid
    WHERE lower(p.farmid) = lower(p_farmid)
      AND p.status = 'Approved'
      AND COALESCE(i.taxamount, 0) > 0
      AND p.purchasedate::date BETWEEN p_from AND p_to

    UNION ALL

    -- Direct expenses with tax
    SELECT 'Expense'::VARCHAR, e.genericexpenseid, e.expensedate::date,
           NULL,
           COALESCE(sp.suppliername, ''),
           COALESCE(e.description, ''),
           CASE WHEN COALESCE(e.taxinclusive, FALSE) THEN 'Inclusive'::VARCHAR ELSE 'Exclusive'::VARCHAR END,
           COALESCE(e.taxrate, 0),
           CASE WHEN COALESCE(e.taxinclusive, FALSE)
                THEN COALESCE(e.pretaxamount, e.amount - COALESCE(e.taxamount, 0))
                ELSE COALESCE(e.pretaxamount, e.amount)
           END,
           COALESCE(e.taxamount, 0),
           CASE WHEN COALESCE(e.taxinclusive, FALSE)
                THEN e.amount
                ELSE e.amount + COALESCE(e.taxamount, 0)
           END,
           COALESCE(e.taxinclusive, FALSE),
           COALESCE(e.recoverableamount, 0),
           COALESCE(e.nonrecoverableamount, 0),
           COALESCE(e.recoverability, 'NonRecoverable'),
           e.status
    FROM genericexpenses e
    LEFT JOIN genericsuppliers sp ON sp.genericsupplierid = e.genericsupplierid
    WHERE lower(e.farmid) = lower(p_farmid)
      AND e.status = 'Approved'
      AND COALESCE(e.taxamount, 0) > 0
      AND e.sourcetype IS NULL
      AND e.expensedate::date BETWEEN p_from AND p_to

    ORDER BY 3 DESC, 2 DESC;
$$;
