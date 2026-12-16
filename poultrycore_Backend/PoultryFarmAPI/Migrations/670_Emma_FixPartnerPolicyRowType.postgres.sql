-- =============================================================================
-- 670  Fix: "cannot cast type record to genericpartnerdistributionpolicy"
--
--      Migration 633 added TaxReserveMode, TaxReserveAmount, TaxReservePercent
--      to the GenericPartnerDistributionPolicy table but did not update
--      fngenericpartner_policy, whose default-row literal still had 10 fields.
--      PostgreSQL's composite-type cast now fails because the table (and thus
--      the row type) has 13 columns.
--
--      Fix: rebuild the function with the three new columns in the fallback row.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.fngenericpartner_policy(p_farmid text)
RETURNS genericpartnerdistributionpolicy LANGUAGE sql STABLE AS $$
    SELECT COALESCE(
        (SELECT p FROM genericpartnerdistributionpolicy p WHERE p.farmid = p_farmid
         ORDER BY p.effectivefrom DESC, p.genericpartnerdistributionpolicyid DESC LIMIT 1),
        ROW(NULL, p_farmid, 'INDEPENDENT', 'NONE', 0, FALSE, NULL, NULL, NULL, NULL,
            'None', 0, 0)::genericpartnerdistributionpolicy);
$$;
