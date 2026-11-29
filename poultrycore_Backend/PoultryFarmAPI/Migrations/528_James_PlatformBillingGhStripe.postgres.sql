-- =============================================================================
-- 528_James_PlatformBillingGhStripe.postgres.sql
--
-- Switch the consolidated (Business Office) billing for the Ghana market from
-- Paystack to Stripe. The market decides the provider (billingmarkets.provider);
-- the farm-api now injects StripePlatformProvider behind IPlatformPaymentProvider.
--
-- The invoice stays priced in GHS; Stripe cannot charge GHS, so the provider
-- converts the GHS total to USD for the card charge (rate PLATFORM_GHS_PER_USD)
-- and reports the original GHS amount back to settlement, so the invoice is
-- credited in full in GHS. Only the GH market is active, so this is the only
-- live provider switch.
--
-- Idempotent.
-- =============================================================================

BEGIN;

UPDATE billingmarkets SET provider = 'stripe' WHERE code = 'GH';

COMMIT;
