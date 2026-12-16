-- Migration 683: Fix Sales Tax Register for tax-inclusive pricing
-- When tax is inclusive, taxable_amount should be linetotal - taxamount (P&L amount),
-- and total_amount should be linetotal (tax already included, not added again).
-- Also adds tax_calc_method column for display.

DROP FUNCTION IF EXISTS fngeneric_salestaxregister(TEXT, DATE, DATE);

CREATE OR REPLACE FUNCTION fngeneric_salestaxregister(p_farmid TEXT, p_from DATE, p_to DATE)
RETURNS TABLE(
    sale_id INT, sale_date DATE, receipt_number VARCHAR,
    customer_name VARCHAR, product_or_service VARCHAR,
    item_type VARCHAR, tax_rate DECIMAL, taxable_amount DECIMAL,
    tax_amount DECIMAL, tax_inclusive BOOLEAN, tax_calc_method VARCHAR,
    total_amount DECIMAL, payment_status VARCHAR, status VARCHAR
) LANGUAGE sql STABLE AS $$
    SELECT s.genericsaleid, s.saledate::date, s.receiptnumber,
           COALESCE(c.customername, 'Walk-in'),
           COALESCE(i.description, ''),
           i.itemtype,
           COALESCE(i.taxrate, 0),
           -- Taxable = P&L amount: if inclusive, strip out the tax; if exclusive, full line total
           CASE WHEN COALESCE(i.taxinclusive, FALSE)
                THEN i.linetotal - COALESCE(i.taxamount, 0)
                ELSE i.linetotal
           END,
           COALESCE(i.taxamount, 0),
           COALESCE(i.taxinclusive, FALSE),
           CASE WHEN COALESCE(i.taxinclusive, FALSE) THEN 'Inclusive'::VARCHAR ELSE 'Exclusive'::VARCHAR END,
           -- Total = what customer pays: if inclusive it's already linetotal; if exclusive add tax
           CASE WHEN COALESCE(i.taxinclusive, FALSE)
                THEN i.linetotal
                ELSE i.linetotal + COALESCE(i.taxamount, 0)
           END,
           s.paymentstatus, s.status
    FROM genericsales s
    JOIN genericsaleitems i ON i.genericsaleid = s.genericsaleid
    LEFT JOIN genericcustomers c ON c.genericcustomerid = s.genericcustomerid
    WHERE lower(s.farmid) = lower(p_farmid)
      AND s.status = 'Approved'
      AND COALESCE(i.taxamount, 0) > 0
      AND s.saledate::date BETWEEN p_from AND p_to
    ORDER BY s.saledate DESC, s.genericsaleid DESC, i.genericsaleitemid;
$$;
