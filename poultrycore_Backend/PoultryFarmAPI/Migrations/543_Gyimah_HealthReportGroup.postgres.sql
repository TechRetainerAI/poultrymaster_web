-- =============================================================================
-- 543  Flock Health & Medicine Report: file it under Reports in Access
--      Management.
-- =============================================================================
-- 541 created poultry.health-report.* in the "Analytics" group (it first sat in
-- Reports -> Trackers). The page has since moved to Reports -> Feed, Birds &
-- Health. The page-catalog upsert deliberately never changes an existing key's
-- group, so this moves just these two keys. Nothing else changes; grants stay.
-- Idempotent.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    permissiongroup = 'Reports'
WHERE  permissionkey IN ('poultry.health-report.view', 'poultry.health-report.export')
  AND  permissiongroup IS DISTINCT FROM 'Reports';

COMMIT;
