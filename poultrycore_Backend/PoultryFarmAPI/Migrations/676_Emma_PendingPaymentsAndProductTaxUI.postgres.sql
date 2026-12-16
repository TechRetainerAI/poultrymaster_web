-- =============================================================================
-- 676  Phase 2: Pending Tax Payments — individual outstanding tax obligations.
--
--      Shows each tax-generating transaction (sale/purchase) with its original
--      tax amount and how much of the total pool has been settled. Output tax
--      (from sales) is a payable obligation; input tax credits (from purchases)
--      reduce what is owed. Tax payments reduce the pool.
-- =============================================================================

CREATE OR REPLACE FUNCTION spgenerictax_pendingpayments(p_farmid TEXT)
RETURNS JSONB LANGUAGE plpgsql STABLE AS $$
DECLARE v_result JSONB;
BEGIN
    WITH
    -- All tax-generating entries: output tax from sales, opening liabilities
    obligations AS (
        SELECT l.generictaxledgerid, l.transactiondate, l.entrytype, l.sourcetype, l.sourceid,
               l.taxauthorityid,
               (SELECT a.authorityname FROM generictaxauthorities a WHERE a.generictaxauthorityid = l.taxauthorityid) AS authority_name,
               l.debitamount AS original_tax,
               l.description,
               CASE l.sourcetype
                   WHEN 'Sale' THEN 'Sale #' || l.sourceid
                   WHEN 'Purchase' THEN 'Purchase #' || l.sourceid
                   WHEN 'OpeningBalance' THEN 'Opening Balance'
                   ELSE COALESCE(l.sourcetype, '') || ' #' || COALESCE(l.sourceid::text, '')
               END AS reference,
               CASE
                   WHEN l.entrytype = 'OutputTax' THEN 'Output Tax (Sales)'
                   WHEN l.entrytype = 'OpeningLiability' THEN 'Opening Liability'
                   WHEN l.entrytype = 'InputTax' THEN 'Input Tax (Purchases)'
                   ELSE l.entrytype
               END AS tax_type
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype IN ('OutputTax', 'OpeningLiability')
          AND l.debitamount > 0
    ),
    -- Total payments and credits applied
    settlements AS (
        SELECT COALESCE(SUM(l.creditamount), 0) AS total_settled
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype IN ('TaxPayment')
          AND l.creditamount > 0
    ),
    -- Input tax credits (reduce what's owed)
    credits AS (
        SELECT COALESCE(SUM(l.creditamount), 0) AS total_credits
        FROM generictaxledger l
        WHERE l.farmid = p_farmid
          AND l.entrytype IN ('OpeningCredit', 'InputTaxCredit')
          AND l.creditamount > 0
    ),
    -- Total obligations
    totals AS (
        SELECT COALESCE(SUM(original_tax), 0) AS total_obligations FROM obligations
    )
    SELECT jsonb_build_object(
        'items', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'ledgerId', o.generictaxledgerid,
                'sourceType', o.sourcetype,
                'sourceId', o.sourceid,
                'transactionDate', o.transactiondate,
                'reference', o.reference,
                'taxType', o.tax_type,
                'entryType', o.entrytype,
                'authorityName', o.authority_name,
                'taxAuthorityId', o.taxauthorityid,
                'originalTax', o.original_tax,
                'description', o.description
            ) ORDER BY o.transactiondate, o.generictaxledgerid)
            FROM obligations o
        ), '[]'::jsonb),
        'summary', jsonb_build_object(
            'totalObligations', (SELECT total_obligations FROM totals),
            'totalSettled', (SELECT total_settled FROM settlements),
            'totalCredits', (SELECT total_credits FROM credits),
            'netOutstanding', GREATEST((SELECT total_obligations FROM totals) - (SELECT total_settled FROM settlements) - (SELECT total_credits FROM credits), 0),
            'pendingCount', (SELECT COUNT(*) FROM obligations)
        )
    ) INTO v_result;
    RETURN v_result;
END;
$$;
