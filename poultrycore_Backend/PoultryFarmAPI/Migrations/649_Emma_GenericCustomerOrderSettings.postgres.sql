-- =============================================================================
-- 649  Customer Order Settings on GenericBusinessSettings
--
-- §124: Company-level settings for Customer Orders module
-- =============================================================================

DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericbusinesssettings' AND column_name = 'enablecustomerorders') THEN
        ALTER TABLE GenericBusinessSettings
            ADD COLUMN EnableCustomerOrders BOOLEAN DEFAULT TRUE,
            ADD COLUMN ReserveInventoryOnConfirm BOOLEAN DEFAULT TRUE,
            ADD COLUMN AllowBackorders BOOLEAN DEFAULT TRUE,
            ADD COLUMN AllowPartialFulfillment BOOLEAN DEFAULT TRUE,
            ADD COLUMN AllowMultiRunAssignment BOOLEAN DEFAULT TRUE,
            ADD COLUMN DefaultDeliveryType VARCHAR(20) DEFAULT 'DirectSales',
            ADD COLUMN AllowCreditSalesDuringDelivery BOOLEAN DEFAULT TRUE,
            ADD COLUMN RequireDeliveryConfirmation BOOLEAN DEFAULT FALSE,
            ADD COLUMN RequireApprovalForStockRelease BOOLEAN DEFAULT FALSE,
            ADD COLUMN RequireApprovalForPriceOverride BOOLEAN DEFAULT FALSE,
            ADD COLUMN DefaultFulfillmentMethod VARCHAR(40) DEFAULT 'CompanyDelivery';
    END IF;
END $$;
