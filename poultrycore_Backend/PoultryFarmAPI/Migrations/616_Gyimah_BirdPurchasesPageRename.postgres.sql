-- =============================================================================
-- 616_Gyimah_BirdPurchasesPageRename.postgres.sql
--
-- Poultry "Flock Purchases (Batches)" (/flock-batch) is renamed
-- "Bird Purchases & Batches" (menus, page title, lib/iam/page-catalog.ts).
-- This brings the label Staff Page Access shows for its permission keys in
-- line. Labels only: keys, grants and batch data are untouched. Safe to re-run.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    resourcelabel = 'Bird Purchases & Batches'
WHERE  permissionkey LIKE 'poultry.flock-batches.%'
  AND  resourcelabel IS DISTINCT FROM 'Bird Purchases & Batches';

COMMIT;
