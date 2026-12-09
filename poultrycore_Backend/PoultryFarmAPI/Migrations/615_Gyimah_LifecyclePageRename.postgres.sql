-- =============================================================================
-- 615_Gyimah_LifecyclePageRename.postgres.sql
--
-- Poultry "Flock Lifecycle" is renamed "Vaccination & Farm Activity Schedules"
-- (menus, page title, lib/iam/page-catalog.ts). This brings the label Staff
-- Page Access shows for its permission keys in line. Labels only: the keys,
-- grants and every lifecycle table are untouched. Safe to re-run.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    resourcelabel = 'Vaccination & Farm Activity Schedules'
WHERE  permissionkey LIKE 'poultry.lifecycle.%'
  AND  resourcelabel IS DISTINCT FROM 'Vaccination & Farm Activity Schedules';

COMMIT;
