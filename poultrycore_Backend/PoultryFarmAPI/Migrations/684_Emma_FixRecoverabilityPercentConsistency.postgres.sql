-- Migration 684: Fix recoverability percent consistency
--
-- Bug: fngeneric_resolvetax uses COALESCE(RecoveryPercent, 100) when a product
-- is configured as NonRecoverable. If RecoveryPercent is NULL (common — the UI
-- only requires the mode), the percent defaults to 100, putting all tax into
-- the Recoverable column despite the NonRecoverable label.
--
-- Fix: Derive recovery percent from recoverability mode when not explicitly set.
-- Also backfill any existing purchase items with inconsistent data.

-- 1. Fix the resolver function
CREATE OR REPLACE FUNCTION fngeneric_resolvetax(
    p_farmid TEXT,
    p_transactiontype VARCHAR,
    p_itemtype VARCHAR,
    p_itemid INT,
    p_overridemode VARCHAR DEFAULT NULL,
    p_overriderate DECIMAL DEFAULT NULL,
    p_overrideprofileid INT DEFAULT NULL
) RETURNS TABLE(
    resolved_mode VARCHAR,
    resolved_profile_id INT,
    resolved_rate DECIMAL,
    tax_inclusive BOOLEAN,
    recoverability VARCHAR,
    recovery_percent DECIMAL,
    profile_name VARCHAR,
    profile_type VARCHAR,
    components JSONB
) LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_settings RECORD;
    v_itemconfig RECORD;
    v_item_found BOOLEAN := FALSE;
    v_mode VARCHAR;
    v_profileid INT;
    v_rate DECIMAL;
    v_inclusive BOOLEAN := FALSE;
    v_recoverability VARCHAR := 'FullyRecoverable';
    v_recovery DECIMAL := 100;
    v_profilename VARCHAR;
    v_profiletype VARCHAR;
    v_components JSONB := '[]'::jsonb;
BEGIN
    -- 1. Get company settings
    SELECT * INTO v_settings FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);

    IF v_settings IS NULL OR NOT v_settings.TaxEnabled THEN
        RETURN QUERY SELECT 'NotConfigured'::VARCHAR, NULL::INT, 0::DECIMAL, FALSE, 'NotApplicable'::VARCHAR, 0::DECIMAL, NULL::VARCHAR, NULL::VARCHAR, '[]'::JSONB;
        RETURN;
    END IF;

    -- 2. Check for transaction-level override
    IF p_overridemode IS NOT NULL AND p_overridemode NOT IN ('', 'CompanyDefault') THEN
        v_mode := p_overridemode;
        v_profileid := p_overrideprofileid;
        v_rate := p_overriderate;
    ELSE
        -- 3. Check item-level config
        IF p_itemtype = 'Product' AND p_itemid IS NOT NULL THEN
            SELECT * INTO v_itemconfig FROM GenericProductTaxConfigs WHERE lower(FarmId) = lower(p_farmid) AND GenericProductId = p_itemid;
            v_item_found := FOUND;
        ELSIF p_itemtype = 'Service' AND p_itemid IS NOT NULL THEN
            SELECT stc.SalesTaxMode, stc.SalesTaxProfileId, stc.SalesCustomRate, stc.SalesTaxClassification,
                   stc.PurchaseTaxMode, stc.PurchaseTaxProfileId, stc.PurchaseCustomRate,
                   stc.RecoverabilityMode, stc.RecoveryPercent
            INTO v_itemconfig
            FROM GenericServiceTaxConfigs stc WHERE lower(stc.FarmId) = lower(p_farmid) AND stc.GenericServiceId = p_itemid;
            v_item_found := FOUND;
        END IF;

        IF v_item_found THEN
            IF p_transactiontype = 'Sale' THEN
                v_mode := v_itemconfig.SalesTaxMode;
                v_profileid := v_itemconfig.SalesTaxProfileId;
                v_rate := v_itemconfig.SalesCustomRate;
            ELSE
                v_mode := v_itemconfig.PurchaseTaxMode;
                v_profileid := v_itemconfig.PurchaseTaxProfileId;
                v_rate := v_itemconfig.PurchaseCustomRate;
            END IF;
            IF v_itemconfig.RecoverabilityMode IS NOT NULL AND v_itemconfig.RecoverabilityMode != 'CompanyDefault' THEN
                v_recoverability := v_itemconfig.RecoverabilityMode;
                -- 684 FIX: derive percent from mode when not explicitly set
                v_recovery := CASE
                    WHEN v_itemconfig.RecoveryPercent IS NOT NULL THEN v_itemconfig.RecoveryPercent
                    WHEN v_itemconfig.RecoverabilityMode = 'NonRecoverable' THEN 0
                    WHEN v_itemconfig.RecoverabilityMode = 'FullyRecoverable' THEN 100
                    ELSE COALESCE(v_itemconfig.RecoveryPercent, 50)
                END;
            END IF;
        END IF;

        -- 4. Fall through to company default
        IF v_mode IS NULL OR v_mode = 'CompanyDefault' THEN
            IF p_transactiontype = 'Sale' THEN
                v_profileid := v_settings.DefaultSalesTaxProfileId;
            ELSIF p_transactiontype = 'Expense' THEN
                v_profileid := v_settings.DefaultExpenseTaxProfileId;
            ELSE
                v_profileid := v_settings.DefaultPurchaseTaxProfileId;
            END IF;
            v_mode := CASE WHEN v_profileid IS NOT NULL THEN 'Profile' ELSE 'NotConfigured' END;
            IF v_recoverability = 'FullyRecoverable' OR NOT v_item_found THEN
                v_recoverability := v_settings.DefaultRecoverability;
                -- 684 FIX: same consistency for company defaults
                v_recovery := CASE
                    WHEN v_settings.DefaultRecoveryPercent IS NOT NULL THEN v_settings.DefaultRecoveryPercent
                    WHEN v_settings.DefaultRecoverability = 'NonRecoverable' THEN 0
                    WHEN v_settings.DefaultRecoverability = 'FullyRecoverable' THEN 100
                    ELSE COALESCE(v_settings.DefaultRecoveryPercent, 50)
                END;
            END IF;
        END IF;
    END IF;

    -- Resolve profile details
    IF v_mode IN ('ZeroRated','Exempt','OutsideScope') THEN
        v_rate := 0;
        v_inclusive := FALSE;
    ELSIF v_mode = 'CustomRate' THEN
        v_rate := COALESCE(v_rate, 0);
        v_inclusive := COALESCE(v_settings.DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive';
    ELSIF v_mode = 'Profile' AND v_profileid IS NOT NULL THEN
        SELECT p.ProfileName, p.ProfileType, p.TaxInclusive,
               COALESCE((SELECT jsonb_agg(jsonb_build_object('componentName', c.ComponentName, 'taxRate', c.TaxRate, 'calculationOrder', c.CalculationOrder, 'calculationBasis', c.CalculationBasis) ORDER BY c.CalculationOrder) FROM GenericTaxProfileComponents c WHERE c.GenericTaxProfileId = p.GenericTaxProfileId AND c.IsActive), '[]'::jsonb)
        INTO v_profilename, v_profiletype, v_inclusive, v_components
        FROM GenericTaxProfiles p WHERE p.GenericTaxProfileId = v_profileid;
        SELECT COALESCE(SUM(c.TaxRate), 0) INTO v_rate
        FROM GenericTaxProfileComponents c
        WHERE c.GenericTaxProfileId = v_profileid AND c.IsActive AND c.CalculationBasis = 'Independent';
    ELSE
        v_rate := COALESCE(v_rate, 0);
    END IF;

    v_inclusive := COALESCE(v_inclusive, COALESCE(v_settings.DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive');

    RETURN QUERY SELECT v_mode, v_profileid, COALESCE(v_rate, 0::DECIMAL), v_inclusive,
                        v_recoverability, COALESCE(v_recovery, 100::DECIMAL),
                        v_profilename, v_profiletype, v_components;
END;
$$;

-- 2. Backfill existing purchase items where recoverability label and amounts are inconsistent
UPDATE genericpurchaseitems
SET recoverypercent = 0,
    recoverableamount = 0,
    nonrecoverableamount = COALESCE(taxamount, 0)
WHERE recoverability = 'NonRecoverable'
  AND (recoverypercent != 0 OR recoverableamount != 0);

UPDATE genericpurchaseitems
SET recoverypercent = 100,
    recoverableamount = COALESCE(taxamount, 0),
    nonrecoverableamount = 0
WHERE recoverability = 'FullyRecoverable'
  AND COALESCE(taxamount, 0) > 0
  AND recoverableamount = 0 AND nonrecoverableamount = 0;
