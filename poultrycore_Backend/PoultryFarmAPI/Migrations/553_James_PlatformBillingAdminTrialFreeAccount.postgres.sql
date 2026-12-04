-- =============================================================================
-- 553_James_PlatformBillingAdminTrialFreeAccount.postgres.sql
--
-- Admin controls for platform (Business Office) billing, 2026-12-04:
--   * End / extend a customer's free trial   -> acts on the existing
--     organizationbillingaccounts.trialendutc + status (no new column needed).
--   * Grant an org FREE ACCESS (billing-exempt) -> never invoiced, never
--     blocked. For the owner's own test account on production, and any comped
--     customer. One account-level flag, cleaner than exempting each company.
--
-- Discounts, credits, promotions and enterprise contracts already exist in the
-- admin service; this adds only the free-account flag. Every admin action is
-- gated on IsPlatformAdminAsync (platform admins get full rights), unchanged.
--
-- Idempotent. Additive only. No data is exempted here — the flag defaults off.
-- =============================================================================

BEGIN;

ALTER TABLE organizationbillingaccounts
    ADD COLUMN IF NOT EXISTS billingexempt       boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS billingexemptreason text,
    ADD COLUMN IF NOT EXISTS billingexemptbyuserid text,
    ADD COLUMN IF NOT EXISTS billingexemptatutc  timestamp;

COMMENT ON COLUMN organizationbillingaccounts.billingexempt IS
    'Free access: when true the organization is never invoiced and never blocked for billing (admin-granted). 553_James.';

COMMIT;
