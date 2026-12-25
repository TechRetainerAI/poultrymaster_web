-- 739: Products with variants can be purchased, sold and adjusted again.
-- Every stock change on a variant runs trg_genericproduct_variantoverride, which reads the variant's values through
-- fngenericvariant_fieldvalue. That function kept the tax settings in an untyped record and only filled it for tax
-- fields, so for any other field (costing, unit, cost price...) it stopped with: record "t" is not assigned yet.
-- It only worked when the same connection had read a tax field first. The record now has the table's own type, which
-- is simply empty until filled. Nothing else in the function changes. Idempotent.
CREATE OR REPLACE FUNCTION public.fngenericvariant_fieldvalue(p_productid integer, p_field text) RETURNS jsonb
LANGUAGE plpgsql STABLE AS $$
DECLARE p genericproducts%ROWTYPE; t genericproducttaxconfigs%ROWTYPE;   -- 739: was "record"
BEGIN
    SELECT * INTO p FROM genericproducts WHERE genericproductid = p_productid;
    IF p_field IN ('salesTax', 'purchaseTax', 'recoverability') THEN
        SELECT * INTO t FROM genericproducttaxconfigs c WHERE c.genericproductid = p_productid AND lower(c.farmid) = lower(p.farmid);
    END IF;
    RETURN CASE p_field
        WHEN 'name'         THEN to_jsonb(p.productname)
        WHEN 'category'     THEN to_jsonb(p.genericproductcategoryid)
        WHEN 'description'  THEN to_jsonb(p.description)
        WHEN 'image'        THEN to_jsonb(p.imageurl)
        WHEN 'costPrice'    THEN to_jsonb(p.costprice)
        WHEN 'sellingPrice' THEN to_jsonb(p.sellingprice)
        WHEN 'reorderLevel' THEN to_jsonb(p.minimumstockalert)
        WHEN 'unit'         THEN to_jsonb(p.unitofmeasure)
        WHEN 'tracking'     THEN to_jsonb(COALESCE(p.trackingmethod, 'Quantity'))
        WHEN 'costing'      THEN to_jsonb(COALESCE(p.costingmethod, 'DEFAULT'))
        WHEN 'recognition'  THEN to_jsonb(COALESCE(p.recognitionpolicy, 'DEFAULT'))
        WHEN 'salesTax'     THEN CASE WHEN t IS NULL THEN jsonb_build_object('mode', 'CompanyDefault')
                                      ELSE jsonb_strip_nulls(jsonb_build_object('mode', COALESCE(t.salestaxmode, 'CompanyDefault'),
                                           'profileId', t.salestaxprofileid, 'rate', t.salescustomrate)) END
        WHEN 'purchaseTax'  THEN CASE WHEN t IS NULL THEN jsonb_build_object('mode', 'CompanyDefault')
                                      ELSE jsonb_strip_nulls(jsonb_build_object('mode', COALESCE(t.purchasetaxmode, 'CompanyDefault'),
                                           'profileId', t.purchasetaxprofileid, 'rate', t.purchasecustomrate)) END
        WHEN 'recoverability' THEN CASE WHEN t IS NULL THEN jsonb_build_object('mode', 'CompanyDefault')
                                      ELSE jsonb_strip_nulls(jsonb_build_object('mode', COALESCE(t.recoverabilitymode, 'CompanyDefault'),
                                           'percent', t.recoverypercent)) END
    END;
END $$;
