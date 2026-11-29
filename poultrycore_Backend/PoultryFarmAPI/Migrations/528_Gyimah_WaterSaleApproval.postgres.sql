-- =============================================================================
-- 528_Gyimah_WaterSaleApproval.postgres.sql
--
-- Water sales get the same approval step as poultry (527), decided 2026-11-28.
--
-- 527 named its objects "poultry…" but nothing in them is poultry-specific:
--   * poultrysalessettings   one row per company (farmid): the switch
--                            "Sales by staff need approval" -- a company is one
--                            type, so the same row serves a Water company
--   * poultrypendingsales    the request exactly as sent; its functions all key
--                            on farmid
-- So this only widens what a waiting request may be: kind 'water' is the body
-- of POST api/Water/sales (CreateWaterSaleRequest). Approving it runs
-- WaterSaleService.Create as the person who entered it, and records the
-- "Paid now" payment the form asked for.
--
-- Idempotent.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.poultrypendingsales') IS NULL THEN
    RAISE EXCEPTION '528 needs 527_Gyimah_PoultrySaleApproval first.';
  END IF;
END $$;

ALTER TABLE public.poultrypendingsales DROP CONSTRAINT IF EXISTS poultrypendingsales_kind_check;
ALTER TABLE public.poultrypendingsales
    ADD CONSTRAINT poultrypendingsales_kind_check CHECK (kind IN ('single', 'group', 'water'));

COMMENT ON TABLE public.poultrypendingsales IS
    'Sales waiting for approval (527 poultry, 528 water): the request as sent, posted by the normal code on approval.';
COMMENT ON TABLE public.poultrysalessettings IS
    'Per company (any type): needapproval = "Sales by staff need approval" (527, 528).';

COMMIT;
