-- =============================================================================
-- 593_Gyimah_LivestockSaleApproval.postgres.sql
--
-- Livestock sales get poultry's approval step (527, water 528): when the
-- company's switch "Sales by staff need approval" is on, a sale entered by
-- someone who is neither the owner nor holds livestock.sales.approve waits in
-- poultrypendingsales. Approving it runs splivestocksale_create (591/592) as
-- the person who entered it, so a waiting sale touches no stock, head, cash or
-- report until it is approved.
--
-- 527's objects are named "poultry..." but key only on farmid (528's note), so
-- this only widens what a waiting request may be: kind 'livestock' is the body
-- of POST api/Livestock/sales. Idempotent.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.poultrypendingsales') IS NULL THEN
    RAISE EXCEPTION '593 needs 527_Gyimah_PoultrySaleApproval first.';
  END IF;
END $$;

ALTER TABLE public.poultrypendingsales DROP CONSTRAINT IF EXISTS poultrypendingsales_kind_check;
ALTER TABLE public.poultrypendingsales
    ADD CONSTRAINT poultrypendingsales_kind_check CHECK (kind IN ('single', 'group', 'water', 'livestock'));

COMMENT ON TABLE public.poultrypendingsales IS
    'Sales waiting for approval (527 poultry, 528 water, 577 livestock): the request as sent, posted by the normal code on approval.';

COMMIT;
