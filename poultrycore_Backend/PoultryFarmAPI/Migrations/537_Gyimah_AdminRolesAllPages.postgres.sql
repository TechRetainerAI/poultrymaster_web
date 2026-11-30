-- =============================================================================
-- 537_Gyimah_AdminRolesAllPages.postgres.sql                     (requires 506)
--
-- User, 2026-11-30: a staff member "with every permission" was refused on
-- Internal Use (Save draft) and on Customer Balances (record a payment).
--
-- The built-in roles say "Company Admin -- everything inside the companies they
-- are assigned to" and "Organization Admin -- everything across every company,
-- including users and access", but they were filled once (migration 200) and
-- never given the pages added later: Internal Use, Cash Reconciliation,
-- Customer/Supplier Balances view, Customer Payments create, statements,
-- generic invoices/subscriptions/billing runs ... (poultry 18, water 18,
-- generic 45, livestock 10 keys each). Since Iam:EnforceWrites went live
-- (28 Nov) staff holding those roles are refused on those pages.
--
-- Fix: the two roles hold every live catalog key, as their descriptions say.
--   Organization Admin -> every key.
--   Company Admin      -> every key except the organisation-wide office.*
--                         ones (unchanged: it never had them).
-- Additive only; nothing is removed. Can run twice. No BEGIN/COMMIT.
-- =============================================================================

INSERT INTO iamrolepermissions (roleid, permissionkey)
SELECT r.roleid, p.permissionkey
FROM   iamroles r
JOIN   iampermissions p ON NOT COALESCE(p.isdeprecated, FALSE)
WHERE  r.issystem
  AND  (r.name = 'Organization Admin'
        OR (r.name = 'Company Admin' AND p.module <> 'office'))
  AND  NOT EXISTS (SELECT 1 FROM iamrolepermissions x
                   WHERE x.roleid = r.roleid AND x.permissionkey = p.permissionkey);
