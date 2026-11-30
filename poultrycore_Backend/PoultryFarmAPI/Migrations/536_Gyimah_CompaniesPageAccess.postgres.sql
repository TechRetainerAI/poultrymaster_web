-- =============================================================================
-- 536_Gyimah_CompaniesPageAccess.postgres.sql                    (requires 506)
--
-- User, 2026-11-30, Staff Page Access -> Companies:
--   * unticked by default for a new employee (a sensitive page);
--   * staff can never create or delete a company -- the Login API already
--     refuses both (CompanyService: create is owner-only, delete is owner-only),
--     so the Create / Delete ticks did nothing. They are retired from the
--     catalog (isdeprecated, so spiam_getcatalog no longer lists them).
--
-- Mirrors lib/iam/page-catalog.ts (companies: actions ["edit"], sensitive).
-- Existing employees keep what they have; nothing is revoked here.
-- Can run twice. No BEGIN/COMMIT (RunMigration wraps the file).
-- =============================================================================

UPDATE iampermissions
SET    defaultgrant = 'sensitive',
       isdangerous  = (action <> 'view')
WHERE  permissionkey IN ('office.companies.view', 'office.companies.edit');

UPDATE iampermissions
SET    isdeprecated = TRUE
WHERE  permissionkey IN ('office.companies.create', 'office.companies.delete');

UPDATE iampermissions
SET    description = 'The companies in the organization. Only the account owner can create or delete one.'
WHERE  permissionkey LIKE 'office.companies.%';
