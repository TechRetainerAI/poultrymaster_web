-- =============================================================================
-- 627_Gyimah_FlocksPageRename.postgres.sql
--
-- Poultry /flocks is renamed again, "Flock" (617) -> "Flocks" (menu, page
-- title, Farm Setup tab, lib/iam/page-catalog.ts). This brings the label Staff
-- Page Access shows for its permission keys in line. Labels only: keys,
-- grants and flock data are untouched. Supersedes 617's label. Safe to re-run.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    resourcelabel = 'Flocks'
WHERE  permissionkey LIKE 'poultry.flocks.%'
  AND  resourcelabel IS DISTINCT FROM 'Flocks';

COMMIT;
