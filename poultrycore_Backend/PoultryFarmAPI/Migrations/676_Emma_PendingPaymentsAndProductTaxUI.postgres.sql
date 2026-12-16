-- =============================================================================
-- 676  Phase 2: Pending Tax Payments query
--      Phase 3: Product/service tax config already exists (628).
--              This migration adds the SP for the pending payments view.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Pending tax payments: individual outstanding tax obligations derived from
-- the tax ledger. A fully settled obligation (net = 0) is excluded.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictax_pendingpayments(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    WITH ledger AS (
        -- Each tax ledger entry with its source info
        SELECT l.generictaxledgerid, l.entrydate, l.entrytype, l.sourcetype, l.sourceid,
               l.taxauthorityid, a.authorityname,
               l.debitamount, l.creditamount,
               (l.debitamount - l.creditamount) AS net_amount,
               l.notes, l.createdby, l.createdat,
               -- Source reference
               CASE
                   WHEN l.sourcetype = 'Sale' THEN 'Sale #' || l.sourceid
                   WHEN l.sourcetype = 'Purchase' THEN 'Purchase #' || l.sourceid
                   WHEN l.sourcetype = 'Expense' THEN 'Expense #' || l.sourceid
                   WHEN l.sourcetype = 'TaxPayment' THEN 'Payment #' || l.sourceid
                   WHEN l.sourcetype = 'TaxRefund' THEN 'Refund #' || l.sourceid
                   ELSE COALESCE(l.sourcetype, '') || ' #' || COALESCE(l.sourceid::text, '')
               END AS reference
        FROM generictaxledger l
        LEFT JOIN generictaxauthorities a ON a.generictaxauthorityid = l.taxauthorityid
        WHERE l.farmid = p_farmid
    ),
    -- Group by source to get net outstanding per source transaction
    by_source AS (
        SELECT sourcetype, sourceid,
               MIN(entrydate) AS transaction_date,
               MAX(reference) AS reference,
               MAX(authorityname) AS authority_name,
               MAX(taxauthorityid) AS tax_authority_id,
               -- Original tax = output/input entries only
               SUM(CASE WHEN entrytype IN ('OutputTax', 'InputTax', 'InputTaxCredit') THEN (debitamount - creditamount) ELSE 0 END) AS original_tax,
               -- Settlements = payment/refund entries
               SUM(CASE WHEN entrytype IN ('TaxPayment', 'TaxRefund') THEN (debitamount - creditamount) ELSE 0 END) AS settled,
               -- Net outstanding
               SUM(debitamount - creditamount) AS outstanding,
               -- Entry type classification
               MAX(CASE WHEN entrytype IN ('OutputTax') THEN 'Output Tax'
                        WHEN entrytype IN ('InputTax', 'InputTaxCredit') THEN 'Input Tax'
                        ELSE entrytype END) AS tax_type
        FROM ledger
        GROUP BY sourcetype, sourceid
        HAVING ABS(SUM(debitamount - creditamount)) > 0.005  -- exclude fully settled
    )
    SELECT jsonb_build_object(
        'items', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'sourceType', b.sourcetype,
                'sourceId', b.sourceid,
                'transactionDate', b.transaction_date,
                'reference', b.reference,
                'taxType', b.tax_type,
                'authorityName', b.authority_name,
                'taxAuthorityId', b.tax_authority_id,
                'originalTax', ABS(b.original_tax),
                'settled', ABS(COALESCE(b.settled, 0)),
                'outstanding', ABS(b.outstanding),
                'status', CASE WHEN ABS(COALESCE(b.settled, 0)) > 0.005 THEN 'PartiallySettled' ELSE 'Unpaid' END
            ) ORDER BY b.transaction_date DESC)
            FROM by_source b
            WHERE b.outstanding > 0.005  -- only show payable obligations
        ), '[]'::jsonb),
        'summary', jsonb_build_object(
            'totalOutstanding', COALESCE((SELECT SUM(ABS(outstanding)) FROM by_source WHERE outstanding > 0.005), 0),
            'totalCredits', COALESCE((SELECT SUM(ABS(outstanding)) FROM by_source WHERE outstanding < -0.005), 0),
            'netLiability', COALESCE((SELECT SUM(outstanding) FROM by_source), 0),
            'pendingCount', COALESCE((SELECT COUNT(*) FROM by_source WHERE outstanding > 0.005), 0)
        )
    ) INTO v_result;
    RETURN v_result;
END;
$$;
