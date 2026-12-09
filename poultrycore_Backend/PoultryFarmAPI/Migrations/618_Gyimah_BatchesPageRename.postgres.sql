-- =============================================================================
-- 618_Gyimah_BatchesPageRename.postgres.sql
--
-- Poultry /flock-batch is renamed again: "Bird Purchases & Batches" (616)
-- becomes "Batches (Bird Purchases)" (menus, page title,
-- lib/iam/page-catalog.ts). This brings the label Staff Page Access shows for
-- its permission keys in line. Labels only: keys, grants and batch data are
-- untouched. Safe to re-run.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    resourcelabel = 'Batches (Bird Purchases)'
WHERE  permissionkey LIKE 'poultry.flock-batches.%'
  AND  resourcelabel IS DISTINCT FROM 'Batches (Bird Purchases)';

COMMIT;
