-- =============================================================================
-- 617_Gyimah_FlockPageRename.postgres.sql
--
-- Poultry "Flock Groups" (/flocks) is renamed "Flock" (menu, page title,
-- lib/iam/page-catalog.ts). This brings the label Staff Page Access shows for
-- its permission keys in line. Labels only: keys, grants and flock data are
-- untouched. Safe to re-run.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    resourcelabel = 'Flock'
WHERE  permissionkey LIKE 'poultry.flocks.%'
  AND  resourcelabel IS DISTINCT FROM 'Flock';

COMMIT;
