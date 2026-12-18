-- =============================================================================
-- 688_Gyimah_LivestockItemsPageRename.postgres.sql
--
-- Livestock "Feed & stock" (/livestock-items) is renamed "Inventory & Supply
-- Purchases", like poultry's /poultry-supply-purchases (menus, page title,
-- lib/iam/page-catalog.ts). This brings the label Staff Page Access shows for
-- its permission keys in line. Labels only: keys, grants and stock data are
-- untouched. Safe to re-run.
-- =============================================================================

BEGIN;

UPDATE iampermissions
SET    resourcelabel = 'Inventory & Supply Purchases'
WHERE  permissionkey LIKE 'livestock.items.%'
  AND  resourcelabel IS DISTINCT FROM 'Inventory & Supply Purchases';

COMMIT;
