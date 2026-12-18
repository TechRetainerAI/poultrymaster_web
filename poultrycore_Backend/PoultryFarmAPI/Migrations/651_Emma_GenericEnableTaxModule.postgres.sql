-- =============================================================================
-- 651  Add enableTax toggle to GenericModuleSettings
-- =============================================================================
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'genericmodulesettings' AND column_name = 'enabletax') THEN
        ALTER TABLE GenericModuleSettings ADD COLUMN EnableTax BOOLEAN DEFAULT FALSE;
    END IF;
END $$;
