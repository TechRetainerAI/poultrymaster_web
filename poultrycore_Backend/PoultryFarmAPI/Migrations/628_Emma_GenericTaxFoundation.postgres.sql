-- =============================================================================
-- 628  Generic Tax Configuration Foundation
--
-- Tables:
--   GenericTaxAuthorities        – government tax bodies
--   GenericTaxRegistrations      – company registrations with authorities
--   GenericTaxProfiles           – reusable tax profiles
--   GenericTaxProfileComponents  – individual tax components within a profile
--   GenericTaxProfileVersions    – effective-dated rate versions
--   GenericCompanyTaxSettings    – company-level tax defaults
--   GenericProductTaxConfigs     – per-product tax overrides
--   GenericServiceTaxConfigs     – per-service tax overrides
--
-- Stored procedures:
--   spgenerictaxauthority_*      – CRUD for tax authorities
--   spgenerictaxregistration_*   – CRUD for tax registrations
--   spgenerictaxprofile_*        – CRUD for tax profiles + components
--   spgenericcompanytaxsettings_*– company tax settings
--   spgenericproducttaxconfig_*  – product tax config
--   spgenericservicetaxconfig_*  – service tax config
--   fngeneric_resolvetax         – centralized tax resolver
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. GenericTaxAuthorities
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxAuthorities (
    GenericTaxAuthorityId   SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    AuthorityName           VARCHAR(200) NOT NULL,
    Country                 VARCHAR(100),
    Jurisdiction            VARCHAR(200),
    ContactInfo             VARCHAR(500),
    ReferenceInfo           VARCHAR(500),
    IsActive                BOOLEAN NOT NULL DEFAULT TRUE,
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ,
    UNIQUE(FarmId, AuthorityName)
);
CREATE INDEX IF NOT EXISTS ix_generictaxauthorities_farm ON GenericTaxAuthorities(FarmId);

-- ---------------------------------------------------------------------------
-- 2. GenericTaxRegistrations
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxRegistrations (
    GenericTaxRegistrationId SERIAL PRIMARY KEY,
    FarmId                   TEXT NOT NULL,
    GenericTaxAuthorityId    INT NOT NULL REFERENCES GenericTaxAuthorities(GenericTaxAuthorityId),
    RegistrationNumber       VARCHAR(100) NOT NULL,
    TaxTypes                 VARCHAR(200),          -- comma-separated: VAT,GST,SalesTax
    ReportingCurrency        VARCHAR(10),
    ReportingFrequency       VARCHAR(30) DEFAULT 'Monthly',  -- Monthly,Quarterly,Annual,Custom
    IsActive                 BOOLEAN NOT NULL DEFAULT TRUE,
    EffectiveFrom            DATE,
    EffectiveTo              DATE,
    ContactInfo              VARCHAR(500),
    Notes                    VARCHAR(1000),
    CreatedBy                TEXT,
    CreatedAt                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt                TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_generictaxregistrations_farm ON GenericTaxRegistrations(FarmId);

-- ---------------------------------------------------------------------------
-- 3. GenericTaxProfiles  (reusable tax configurations)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxProfiles (
    GenericTaxProfileId     SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    ProfileName             VARCHAR(200) NOT NULL,
    ProfileType             VARCHAR(30) NOT NULL DEFAULT 'Standard',  -- Standard,ZeroRated,Exempt,OutsideScope,Manual
    TaxInclusive            BOOLEAN NOT NULL DEFAULT FALSE,
    SalesApplicable         BOOLEAN NOT NULL DEFAULT TRUE,
    PurchaseApplicable      BOOLEAN NOT NULL DEFAULT TRUE,
    ExpenseApplicable       BOOLEAN NOT NULL DEFAULT TRUE,
    DefaultRecoverability   VARCHAR(30) DEFAULT 'FullyRecoverable',  -- FullyRecoverable,NonRecoverable,PartiallyRecoverable,RequiresReview
    DefaultRecoveryPercent  DECIMAL(5,2) DEFAULT 100.00,
    GenericTaxAuthorityId   INT REFERENCES GenericTaxAuthorities(GenericTaxAuthorityId),
    GenericTaxRegistrationId INT REFERENCES GenericTaxRegistrations(GenericTaxRegistrationId),
    TaxClassification       VARCHAR(60),
    IsActive                BOOLEAN NOT NULL DEFAULT TRUE,
    Notes                   VARCHAR(1000),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ,
    UNIQUE(FarmId, ProfileName)
);
CREATE INDEX IF NOT EXISTS ix_generictaxprofiles_farm ON GenericTaxProfiles(FarmId);

-- ---------------------------------------------------------------------------
-- 4. GenericTaxProfileComponents  (individual tax lines within a profile)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxProfileComponents (
    GenericTaxProfileComponentId SERIAL PRIMARY KEY,
    GenericTaxProfileId     INT NOT NULL REFERENCES GenericTaxProfiles(GenericTaxProfileId) ON DELETE CASCADE,
    FarmId                  TEXT NOT NULL,
    ComponentName           VARCHAR(100) NOT NULL,
    TaxRate                 DECIMAL(8,4) NOT NULL DEFAULT 0,
    CalculationOrder        INT NOT NULL DEFAULT 1,
    CalculationBasis        VARCHAR(30) NOT NULL DEFAULT 'Independent',  -- Independent,Compounded,CustomBase
    IsActive                BOOLEAN NOT NULL DEFAULT TRUE,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_generictaxprofilecomponents_profile ON GenericTaxProfileComponents(GenericTaxProfileId);

-- ---------------------------------------------------------------------------
-- 5. GenericTaxProfileVersions  (effective-dated rate changes)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericTaxProfileVersions (
    GenericTaxProfileVersionId SERIAL PRIMARY KEY,
    GenericTaxProfileId     INT NOT NULL REFERENCES GenericTaxProfiles(GenericTaxProfileId) ON DELETE CASCADE,
    FarmId                  TEXT NOT NULL,
    EffectiveFrom           DATE NOT NULL,
    EffectiveTo             DATE,
    RateSnapshot            JSONB NOT NULL,          -- [{componentName, taxRate, calculationOrder, calculationBasis}]
    ChangedBy               TEXT,
    ChangeReason            VARCHAR(500),
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS ix_generictaxprofileversions_profile ON GenericTaxProfileVersions(GenericTaxProfileId);
CREATE INDEX IF NOT EXISTS ix_generictaxprofileversions_effective ON GenericTaxProfileVersions(FarmId, EffectiveFrom);

-- ---------------------------------------------------------------------------
-- 6. GenericCompanyTaxSettings
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericCompanyTaxSettings (
    GenericCompanyTaxSettingsId SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL UNIQUE,
    TaxEnabled              BOOLEAN NOT NULL DEFAULT FALSE,
    TaxRegime               VARCHAR(60) DEFAULT 'None',   -- None,VAT,GST,SalesTax,Multiple,Custom
    TaxRegistered           BOOLEAN NOT NULL DEFAULT FALSE,
    DefaultSalesTaxProfileId   INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    DefaultPurchaseTaxProfileId INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    DefaultExpenseTaxProfileId  INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    DefaultPricingMethod    VARCHAR(20) DEFAULT 'TaxExclusive',  -- TaxExclusive,TaxInclusive
    DefaultRecoverability   VARCHAR(30) DEFAULT 'FullyRecoverable',
    DefaultRecoveryPercent  DECIMAL(5,2) DEFAULT 100.00,
    TaxReportingBasis       VARCHAR(20) DEFAULT 'Invoice',  -- Invoice,Cash
    ReportingFrequency      VARCHAR(30) DEFAULT 'Monthly',
    FilingDeadlineDays      INT DEFAULT 30,
    PaymentDeadlineDays     INT DEFAULT 30,
    TaxRoundingRule         VARCHAR(20) DEFAULT 'HalfUp',  -- HalfUp,HalfDown,HalfEven,Up,Down
    TaxRoundingLevel        VARCHAR(20) DEFAULT 'PerLine',  -- PerLine,PerComponent,PerInvoice
    Notes                   VARCHAR(1000),
    ChangedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ
);

-- ---------------------------------------------------------------------------
-- 7. GenericProductTaxConfigs  (per-product overrides)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericProductTaxConfigs (
    GenericProductTaxConfigId SERIAL PRIMARY KEY,
    FarmId                  TEXT NOT NULL,
    GenericProductId        INT NOT NULL,
    SalesTaxMode            VARCHAR(30) DEFAULT 'CompanyDefault',  -- CompanyDefault,Profile,CustomRate,ZeroRated,Exempt,OutsideScope,Manual,NotConfigured
    SalesTaxProfileId       INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    SalesCustomRate         DECIMAL(8,4),
    SalesTaxClassification  VARCHAR(60),
    PurchaseTaxMode         VARCHAR(30) DEFAULT 'CompanyDefault',
    PurchaseTaxProfileId    INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    PurchaseCustomRate      DECIMAL(8,4),
    RecoverabilityMode      VARCHAR(30) DEFAULT 'CompanyDefault',  -- CompanyDefault,FullyRecoverable,NonRecoverable,PartiallyRecoverable,RequiresReview
    RecoveryPercent         DECIMAL(5,2),
    CreatedBy               TEXT,
    CreatedAt               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt               TIMESTAMPTZ,
    UNIQUE(FarmId, GenericProductId)
);

-- ---------------------------------------------------------------------------
-- 8. GenericServiceTaxConfigs  (per-service overrides)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS GenericServiceTaxConfigs (
    GenericServiceTaxConfigId SERIAL PRIMARY KEY,
    FarmId                   TEXT NOT NULL,
    GenericServiceId         INT NOT NULL,
    SalesTaxMode             VARCHAR(30) DEFAULT 'CompanyDefault',
    SalesTaxProfileId        INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    SalesCustomRate          DECIMAL(8,4),
    SalesTaxClassification   VARCHAR(60),
    PurchaseTaxMode          VARCHAR(30) DEFAULT 'CompanyDefault',
    PurchaseTaxProfileId     INT REFERENCES GenericTaxProfiles(GenericTaxProfileId),
    PurchaseCustomRate       DECIMAL(8,4),
    RecoverabilityMode       VARCHAR(30) DEFAULT 'CompanyDefault',
    RecoveryPercent          DECIMAL(5,2),
    CreatedBy                TEXT,
    CreatedAt                TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UpdatedAt                TIMESTAMPTZ,
    UNIQUE(FarmId, GenericServiceId)
);

-- =============================================================================
-- STORED PROCEDURES
-- =============================================================================

-- ---------------------------------------------------------------------------
-- Tax Authorities CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxauthority_getall(p_farmid TEXT)
RETURNS TABLE(
    GenericTaxAuthorityId INT, FarmId TEXT, AuthorityName VARCHAR, Country VARCHAR,
    Jurisdiction VARCHAR, ContactInfo VARCHAR, ReferenceInfo VARCHAR,
    IsActive BOOLEAN, CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT GenericTaxAuthorityId, FarmId, AuthorityName, Country, Jurisdiction,
           ContactInfo, ReferenceInfo, IsActive, CreatedBy, CreatedAt, UpdatedAt
    FROM GenericTaxAuthorities
    WHERE lower(FarmId) = lower(p_farmid)
    ORDER BY AuthorityName;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxauthority_upsert(
    p_farmid TEXT, p_id INT, p_authorityname VARCHAR, p_country VARCHAR,
    p_jurisdiction VARCHAR, p_contactinfo VARCHAR, p_referenceinfo VARCHAR,
    p_isactive BOOLEAN, p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericTaxAuthorities SET
            AuthorityName = p_authorityname, Country = p_country,
            Jurisdiction = p_jurisdiction, ContactInfo = p_contactinfo,
            ReferenceInfo = p_referenceinfo, IsActive = p_isactive,
            UpdatedAt = NOW()
        WHERE GenericTaxAuthorityId = p_id AND lower(FarmId) = lower(p_farmid);
        RETURN p_id;
    ELSE
        INSERT INTO GenericTaxAuthorities (FarmId, AuthorityName, Country, Jurisdiction, ContactInfo, ReferenceInfo, IsActive, CreatedBy)
        VALUES (p_farmid, p_authorityname, p_country, p_jurisdiction, p_contactinfo, p_referenceinfo, p_isactive, p_createdby)
        RETURNING GenericTaxAuthorityId INTO v_id;
        RETURN v_id;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Tax Registrations CRUD
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxregistration_getall(p_farmid TEXT)
RETURNS TABLE(
    GenericTaxRegistrationId INT, FarmId TEXT, GenericTaxAuthorityId INT,
    AuthorityName VARCHAR, RegistrationNumber VARCHAR, TaxTypes VARCHAR,
    ReportingCurrency VARCHAR, ReportingFrequency VARCHAR, IsActive BOOLEAN,
    EffectiveFrom DATE, EffectiveTo DATE, ContactInfo VARCHAR, Notes VARCHAR,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT r.GenericTaxRegistrationId, r.FarmId, r.GenericTaxAuthorityId,
           a.AuthorityName, r.RegistrationNumber, r.TaxTypes,
           r.ReportingCurrency, r.ReportingFrequency, r.IsActive,
           r.EffectiveFrom, r.EffectiveTo, r.ContactInfo, r.Notes,
           r.CreatedBy, r.CreatedAt, r.UpdatedAt
    FROM GenericTaxRegistrations r
    JOIN GenericTaxAuthorities a USING (GenericTaxAuthorityId)
    WHERE lower(r.FarmId) = lower(p_farmid)
    ORDER BY r.RegistrationNumber;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxregistration_upsert(
    p_farmid TEXT, p_id INT, p_generictaxauthorityid INT, p_registrationnumber VARCHAR,
    p_taxtypes VARCHAR, p_reportingcurrency VARCHAR, p_reportingfrequency VARCHAR,
    p_isactive BOOLEAN, p_effectivefrom DATE, p_effectiveto DATE,
    p_contactinfo VARCHAR, p_notes VARCHAR, p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericTaxRegistrations SET
            GenericTaxAuthorityId = p_generictaxauthorityid,
            RegistrationNumber = p_registrationnumber, TaxTypes = p_taxtypes,
            ReportingCurrency = p_reportingcurrency, ReportingFrequency = p_reportingfrequency,
            IsActive = p_isactive, EffectiveFrom = p_effectivefrom, EffectiveTo = p_effectiveto,
            ContactInfo = p_contactinfo, Notes = p_notes, UpdatedAt = NOW()
        WHERE GenericTaxRegistrationId = p_id AND lower(FarmId) = lower(p_farmid);
        RETURN p_id;
    ELSE
        INSERT INTO GenericTaxRegistrations (FarmId, GenericTaxAuthorityId, RegistrationNumber, TaxTypes, ReportingCurrency, ReportingFrequency, IsActive, EffectiveFrom, EffectiveTo, ContactInfo, Notes, CreatedBy)
        VALUES (p_farmid, p_generictaxauthorityid, p_registrationnumber, p_taxtypes, p_reportingcurrency, p_reportingfrequency, p_isactive, p_effectivefrom, p_effectiveto, p_contactinfo, p_notes, p_createdby)
        RETURNING GenericTaxRegistrationId INTO v_id;
        RETURN v_id;
    END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- Tax Profiles CRUD (with components)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxprofile_getall(p_farmid TEXT)
RETURNS TABLE(
    GenericTaxProfileId INT, FarmId TEXT, ProfileName VARCHAR, ProfileType VARCHAR,
    TaxInclusive BOOLEAN, SalesApplicable BOOLEAN, PurchaseApplicable BOOLEAN,
    ExpenseApplicable BOOLEAN, DefaultRecoverability VARCHAR, DefaultRecoveryPercent DECIMAL,
    GenericTaxAuthorityId INT, AuthorityName VARCHAR,
    GenericTaxRegistrationId INT, RegistrationNumber VARCHAR,
    TaxClassification VARCHAR, IsActive BOOLEAN, Notes VARCHAR,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ,
    Components JSONB
) LANGUAGE sql STABLE AS $$
    SELECT p.GenericTaxProfileId, p.FarmId, p.ProfileName, p.ProfileType,
           p.TaxInclusive, p.SalesApplicable, p.PurchaseApplicable,
           p.ExpenseApplicable, p.DefaultRecoverability, p.DefaultRecoveryPercent,
           p.GenericTaxAuthorityId, a.AuthorityName,
           p.GenericTaxRegistrationId, r.RegistrationNumber,
           p.TaxClassification, p.IsActive, p.Notes,
           p.CreatedBy, p.CreatedAt, p.UpdatedAt,
           COALESCE((
               SELECT jsonb_agg(jsonb_build_object(
                   'genericTaxProfileComponentId', c.GenericTaxProfileComponentId,
                   'componentName', c.ComponentName,
                   'taxRate', c.TaxRate,
                   'calculationOrder', c.CalculationOrder,
                   'calculationBasis', c.CalculationBasis,
                   'isActive', c.IsActive
               ) ORDER BY c.CalculationOrder)
               FROM GenericTaxProfileComponents c
               WHERE c.GenericTaxProfileId = p.GenericTaxProfileId
           ), '[]'::jsonb) AS Components
    FROM GenericTaxProfiles p
    LEFT JOIN GenericTaxAuthorities a USING (GenericTaxAuthorityId)
    LEFT JOIN GenericTaxRegistrations r USING (GenericTaxRegistrationId)
    WHERE lower(p.FarmId) = lower(p_farmid)
    ORDER BY p.ProfileName;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxprofile_upsert(
    p_farmid TEXT, p_id INT, p_profilename VARCHAR, p_profiletype VARCHAR,
    p_taxinclusive BOOLEAN, p_salesapplicable BOOLEAN, p_purchaseapplicable BOOLEAN,
    p_expenseapplicable BOOLEAN, p_defaultrecoverability VARCHAR, p_defaultrecoverypercent DECIMAL,
    p_generictaxauthorityid INT, p_generictaxregistrationid INT,
    p_taxclassification VARCHAR, p_isactive BOOLEAN, p_notes VARCHAR,
    p_createdby TEXT, p_components JSONB
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT; v_comp RECORD;
BEGIN
    IF p_id IS NOT NULL AND p_id > 0 THEN
        UPDATE GenericTaxProfiles SET
            ProfileName = p_profilename, ProfileType = p_profiletype,
            TaxInclusive = p_taxinclusive, SalesApplicable = p_salesapplicable,
            PurchaseApplicable = p_purchaseapplicable, ExpenseApplicable = p_expenseapplicable,
            DefaultRecoverability = p_defaultrecoverability, DefaultRecoveryPercent = p_defaultrecoverypercent,
            GenericTaxAuthorityId = p_generictaxauthorityid, GenericTaxRegistrationId = p_generictaxregistrationid,
            TaxClassification = p_taxclassification, IsActive = p_isactive, Notes = p_notes,
            UpdatedAt = NOW()
        WHERE GenericTaxProfileId = p_id AND lower(FarmId) = lower(p_farmid);
        v_id := p_id;
        -- Replace components
        DELETE FROM GenericTaxProfileComponents WHERE GenericTaxProfileId = v_id;
    ELSE
        INSERT INTO GenericTaxProfiles (FarmId, ProfileName, ProfileType, TaxInclusive, SalesApplicable, PurchaseApplicable, ExpenseApplicable, DefaultRecoverability, DefaultRecoveryPercent, GenericTaxAuthorityId, GenericTaxRegistrationId, TaxClassification, IsActive, Notes, CreatedBy)
        VALUES (p_farmid, p_profilename, p_profiletype, p_taxinclusive, p_salesapplicable, p_purchaseapplicable, p_expenseapplicable, p_defaultrecoverability, p_defaultrecoverypercent, p_generictaxauthorityid, p_generictaxregistrationid, p_taxclassification, p_isactive, p_notes, p_createdby)
        RETURNING GenericTaxProfileId INTO v_id;
    END IF;

    -- Insert components
    IF p_components IS NOT NULL AND jsonb_array_length(p_components) > 0 THEN
        FOR v_comp IN SELECT * FROM jsonb_to_recordset(p_components) AS x(
            "componentName" VARCHAR, "taxRate" DECIMAL, "calculationOrder" INT, "calculationBasis" VARCHAR, "isActive" BOOLEAN
        ) LOOP
            INSERT INTO GenericTaxProfileComponents (GenericTaxProfileId, FarmId, ComponentName, TaxRate, CalculationOrder, CalculationBasis, IsActive)
            VALUES (v_id, p_farmid, v_comp."componentName", v_comp."taxRate", COALESCE(v_comp."calculationOrder", 1), COALESCE(v_comp."calculationBasis", 'Independent'), COALESCE(v_comp."isActive", TRUE));
        END LOOP;
    END IF;

    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxprofile_delete(p_farmid TEXT, p_id INT)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    -- Check if used by company settings or product/service configs
    IF EXISTS (SELECT 1 FROM GenericCompanyTaxSettings WHERE FarmId = p_farmid AND (DefaultSalesTaxProfileId = p_id OR DefaultPurchaseTaxProfileId = p_id OR DefaultExpenseTaxProfileId = p_id)) THEN
        RAISE EXCEPTION 'Cannot delete: profile is used as a company default.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM GenericProductTaxConfigs WHERE FarmId = p_farmid AND (SalesTaxProfileId = p_id OR PurchaseTaxProfileId = p_id)) THEN
        RAISE EXCEPTION 'Cannot delete: profile is used by one or more products.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM GenericServiceTaxConfigs WHERE FarmId = p_farmid AND (SalesTaxProfileId = p_id OR PurchaseTaxProfileId = p_id)) THEN
        RAISE EXCEPTION 'Cannot delete: profile is used by one or more services.' USING ERRCODE = 'P0001';
    END IF;
    -- Components cascade
    DELETE FROM GenericTaxProfiles WHERE GenericTaxProfileId = p_id AND lower(FarmId) = lower(p_farmid);
END;
$$;

-- ---------------------------------------------------------------------------
-- Tax Profile Versions (effective-dated)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenerictaxprofileversion_save(
    p_farmid TEXT, p_profileid INT, p_effectivefrom DATE, p_effectiveto DATE,
    p_ratesnapshot JSONB, p_changedby TEXT, p_changereason VARCHAR
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    INSERT INTO GenericTaxProfileVersions (GenericTaxProfileId, FarmId, EffectiveFrom, EffectiveTo, RateSnapshot, ChangedBy, ChangeReason)
    VALUES (p_profileid, p_farmid, p_effectivefrom, p_effectiveto, p_ratesnapshot, p_changedby, p_changereason)
    RETURNING GenericTaxProfileVersionId INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION spgenerictaxprofileversion_getall(p_farmid TEXT, p_profileid INT)
RETURNS TABLE(
    GenericTaxProfileVersionId INT, GenericTaxProfileId INT, FarmId TEXT,
    EffectiveFrom DATE, EffectiveTo DATE, RateSnapshot JSONB,
    ChangedBy TEXT, ChangeReason VARCHAR, CreatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT GenericTaxProfileVersionId, GenericTaxProfileId, FarmId,
           EffectiveFrom, EffectiveTo, RateSnapshot,
           ChangedBy, ChangeReason, CreatedAt
    FROM GenericTaxProfileVersions
    WHERE lower(FarmId) = lower(p_farmid) AND GenericTaxProfileId = p_profileid
    ORDER BY EffectiveFrom DESC;
$$;

-- ---------------------------------------------------------------------------
-- Company Tax Settings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericcompanytaxsettings_get(p_farmid TEXT)
RETURNS TABLE(
    GenericCompanyTaxSettingsId INT, FarmId TEXT, TaxEnabled BOOLEAN,
    TaxRegime VARCHAR, TaxRegistered BOOLEAN,
    DefaultSalesTaxProfileId INT, SalesProfileName VARCHAR,
    DefaultPurchaseTaxProfileId INT, PurchaseProfileName VARCHAR,
    DefaultExpenseTaxProfileId INT, ExpenseProfileName VARCHAR,
    DefaultPricingMethod VARCHAR, DefaultRecoverability VARCHAR,
    DefaultRecoveryPercent DECIMAL, TaxReportingBasis VARCHAR,
    ReportingFrequency VARCHAR, FilingDeadlineDays INT, PaymentDeadlineDays INT,
    TaxRoundingRule VARCHAR, TaxRoundingLevel VARCHAR,
    Notes VARCHAR, ChangedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT s.GenericCompanyTaxSettingsId, s.FarmId, s.TaxEnabled,
           s.TaxRegime, s.TaxRegistered,
           s.DefaultSalesTaxProfileId, sp.ProfileName AS SalesProfileName,
           s.DefaultPurchaseTaxProfileId, pp.ProfileName AS PurchaseProfileName,
           s.DefaultExpenseTaxProfileId, ep.ProfileName AS ExpenseProfileName,
           s.DefaultPricingMethod, s.DefaultRecoverability,
           s.DefaultRecoveryPercent, s.TaxReportingBasis,
           s.ReportingFrequency, s.FilingDeadlineDays, s.PaymentDeadlineDays,
           s.TaxRoundingRule, s.TaxRoundingLevel,
           s.Notes, s.ChangedBy, s.CreatedAt, s.UpdatedAt
    FROM GenericCompanyTaxSettings s
    LEFT JOIN GenericTaxProfiles sp ON sp.GenericTaxProfileId = s.DefaultSalesTaxProfileId
    LEFT JOIN GenericTaxProfiles pp ON pp.GenericTaxProfileId = s.DefaultPurchaseTaxProfileId
    LEFT JOIN GenericTaxProfiles ep ON ep.GenericTaxProfileId = s.DefaultExpenseTaxProfileId
    WHERE lower(s.FarmId) = lower(p_farmid);
$$;

CREATE OR REPLACE FUNCTION spgenericcompanytaxsettings_save(
    p_farmid TEXT, p_taxenabled BOOLEAN, p_taxregime VARCHAR, p_taxregistered BOOLEAN,
    p_defaultsalestaxprofileid INT, p_defaultpurchasetaxprofileid INT, p_defaultexpensetaxprofileid INT,
    p_defaultpricingmethod VARCHAR, p_defaultrecoverability VARCHAR, p_defaultrecoverypercent DECIMAL,
    p_taxreportingbasis VARCHAR, p_reportingfrequency VARCHAR,
    p_filingdeadlinedays INT, p_paymentdeadlinedays INT,
    p_taxroundingrule VARCHAR, p_taxroundinglevel VARCHAR,
    p_notes VARCHAR, p_changedby TEXT
) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO GenericCompanyTaxSettings (
        FarmId, TaxEnabled, TaxRegime, TaxRegistered,
        DefaultSalesTaxProfileId, DefaultPurchaseTaxProfileId, DefaultExpenseTaxProfileId,
        DefaultPricingMethod, DefaultRecoverability, DefaultRecoveryPercent,
        TaxReportingBasis, ReportingFrequency, FilingDeadlineDays, PaymentDeadlineDays,
        TaxRoundingRule, TaxRoundingLevel, Notes, ChangedBy
    ) VALUES (
        p_farmid, p_taxenabled, p_taxregime, p_taxregistered,
        p_defaultsalestaxprofileid, p_defaultpurchasetaxprofileid, p_defaultexpensetaxprofileid,
        p_defaultpricingmethod, p_defaultrecoverability, p_defaultrecoverypercent,
        p_taxreportingbasis, p_reportingfrequency, p_filingdeadlinedays, p_paymentdeadlinedays,
        p_taxroundingrule, p_taxroundinglevel, p_notes, p_changedby
    )
    ON CONFLICT (FarmId) DO UPDATE SET
        TaxEnabled = EXCLUDED.TaxEnabled, TaxRegime = EXCLUDED.TaxRegime,
        TaxRegistered = EXCLUDED.TaxRegistered,
        DefaultSalesTaxProfileId = EXCLUDED.DefaultSalesTaxProfileId,
        DefaultPurchaseTaxProfileId = EXCLUDED.DefaultPurchaseTaxProfileId,
        DefaultExpenseTaxProfileId = EXCLUDED.DefaultExpenseTaxProfileId,
        DefaultPricingMethod = EXCLUDED.DefaultPricingMethod,
        DefaultRecoverability = EXCLUDED.DefaultRecoverability,
        DefaultRecoveryPercent = EXCLUDED.DefaultRecoveryPercent,
        TaxReportingBasis = EXCLUDED.TaxReportingBasis,
        ReportingFrequency = EXCLUDED.ReportingFrequency,
        FilingDeadlineDays = EXCLUDED.FilingDeadlineDays,
        PaymentDeadlineDays = EXCLUDED.PaymentDeadlineDays,
        TaxRoundingRule = EXCLUDED.TaxRoundingRule,
        TaxRoundingLevel = EXCLUDED.TaxRoundingLevel,
        Notes = EXCLUDED.Notes, ChangedBy = EXCLUDED.ChangedBy,
        UpdatedAt = NOW();
END;
$$;

-- ---------------------------------------------------------------------------
-- Product Tax Config
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericproducttaxconfig_get(p_farmid TEXT, p_productid INT)
RETURNS TABLE(
    GenericProductTaxConfigId INT, FarmId TEXT, GenericProductId INT,
    SalesTaxMode VARCHAR, SalesTaxProfileId INT, SalesProfileName VARCHAR, SalesCustomRate DECIMAL, SalesTaxClassification VARCHAR,
    PurchaseTaxMode VARCHAR, PurchaseTaxProfileId INT, PurchaseProfileName VARCHAR, PurchaseCustomRate DECIMAL,
    RecoverabilityMode VARCHAR, RecoveryPercent DECIMAL,
    CreatedBy TEXT, CreatedAt TIMESTAMPTZ, UpdatedAt TIMESTAMPTZ
) LANGUAGE sql STABLE AS $$
    SELECT c.GenericProductTaxConfigId, c.FarmId, c.GenericProductId,
           c.SalesTaxMode, c.SalesTaxProfileId, sp.ProfileName, c.SalesCustomRate, c.SalesTaxClassification,
           c.PurchaseTaxMode, c.PurchaseTaxProfileId, pp.ProfileName, c.PurchaseCustomRate,
           c.RecoverabilityMode, c.RecoveryPercent,
           c.CreatedBy, c.CreatedAt, c.UpdatedAt
    FROM GenericProductTaxConfigs c
    LEFT JOIN GenericTaxProfiles sp ON sp.GenericTaxProfileId = c.SalesTaxProfileId
    LEFT JOIN GenericTaxProfiles pp ON pp.GenericTaxProfileId = c.PurchaseTaxProfileId
    WHERE lower(c.FarmId) = lower(p_farmid) AND c.GenericProductId = p_productid;
$$;

CREATE OR REPLACE FUNCTION spgenericproducttaxconfig_getall(p_farmid TEXT)
RETURNS TABLE(
    GenericProductTaxConfigId INT, FarmId TEXT, GenericProductId INT, ProductName VARCHAR,
    SalesTaxMode VARCHAR, SalesTaxProfileId INT, SalesProfileName VARCHAR, SalesCustomRate DECIMAL,
    PurchaseTaxMode VARCHAR, PurchaseTaxProfileId INT, PurchaseProfileName VARCHAR, PurchaseCustomRate DECIMAL,
    RecoverabilityMode VARCHAR, RecoveryPercent DECIMAL
) LANGUAGE sql STABLE AS $$
    SELECT c.GenericProductTaxConfigId, c.FarmId, c.GenericProductId, p.ProductName,
           c.SalesTaxMode, c.SalesTaxProfileId, sp.ProfileName, c.SalesCustomRate,
           c.PurchaseTaxMode, c.PurchaseTaxProfileId, pp.ProfileName, c.PurchaseCustomRate,
           c.RecoverabilityMode, c.RecoveryPercent
    FROM GenericProductTaxConfigs c
    JOIN GenericProducts p ON p.GenericProductId = c.GenericProductId AND lower(p.FarmId) = lower(c.FarmId)
    LEFT JOIN GenericTaxProfiles sp ON sp.GenericTaxProfileId = c.SalesTaxProfileId
    LEFT JOIN GenericTaxProfiles pp ON pp.GenericTaxProfileId = c.PurchaseTaxProfileId
    WHERE lower(c.FarmId) = lower(p_farmid)
    ORDER BY p.ProductName;
$$;

CREATE OR REPLACE FUNCTION spgenericproducttaxconfig_save(
    p_farmid TEXT, p_productid INT,
    p_salestaxmode VARCHAR, p_salestaxprofileid INT, p_salescustomrate DECIMAL, p_salestaxclassification VARCHAR,
    p_purchasetaxmode VARCHAR, p_purchasetaxprofileid INT, p_purchasecustomrate DECIMAL,
    p_recoverabilitymode VARCHAR, p_recoverypercent DECIMAL,
    p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    INSERT INTO GenericProductTaxConfigs (
        FarmId, GenericProductId, SalesTaxMode, SalesTaxProfileId, SalesCustomRate, SalesTaxClassification,
        PurchaseTaxMode, PurchaseTaxProfileId, PurchaseCustomRate, RecoverabilityMode, RecoveryPercent, CreatedBy
    ) VALUES (
        p_farmid, p_productid, p_salestaxmode, p_salestaxprofileid, p_salescustomrate, p_salestaxclassification,
        p_purchasetaxmode, p_purchasetaxprofileid, p_purchasecustomrate, p_recoverabilitymode, p_recoverypercent, p_createdby
    )
    ON CONFLICT (FarmId, GenericProductId) DO UPDATE SET
        SalesTaxMode = EXCLUDED.SalesTaxMode, SalesTaxProfileId = EXCLUDED.SalesTaxProfileId,
        SalesCustomRate = EXCLUDED.SalesCustomRate, SalesTaxClassification = EXCLUDED.SalesTaxClassification,
        PurchaseTaxMode = EXCLUDED.PurchaseTaxMode, PurchaseTaxProfileId = EXCLUDED.PurchaseTaxProfileId,
        PurchaseCustomRate = EXCLUDED.PurchaseCustomRate,
        RecoverabilityMode = EXCLUDED.RecoverabilityMode, RecoveryPercent = EXCLUDED.RecoveryPercent,
        UpdatedAt = NOW()
    RETURNING GenericProductTaxConfigId INTO v_id;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Service Tax Config (same shape as product)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION spgenericservicetaxconfig_save(
    p_farmid TEXT, p_serviceid INT,
    p_salestaxmode VARCHAR, p_salestaxprofileid INT, p_salescustomrate DECIMAL, p_salestaxclassification VARCHAR,
    p_purchasetaxmode VARCHAR, p_purchasetaxprofileid INT, p_purchasecustomrate DECIMAL,
    p_recoverabilitymode VARCHAR, p_recoverypercent DECIMAL,
    p_createdby TEXT
) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE v_id INT;
BEGIN
    INSERT INTO GenericServiceTaxConfigs (
        FarmId, GenericServiceId, SalesTaxMode, SalesTaxProfileId, SalesCustomRate, SalesTaxClassification,
        PurchaseTaxMode, PurchaseTaxProfileId, PurchaseCustomRate, RecoverabilityMode, RecoveryPercent, CreatedBy
    ) VALUES (
        p_farmid, p_serviceid, p_salestaxmode, p_salestaxprofileid, p_salescustomrate, p_salestaxclassification,
        p_purchasetaxmode, p_purchasetaxprofileid, p_purchasecustomrate, p_recoverabilitymode, p_recoverypercent, p_createdby
    )
    ON CONFLICT (FarmId, GenericServiceId) DO UPDATE SET
        SalesTaxMode = EXCLUDED.SalesTaxMode, SalesTaxProfileId = EXCLUDED.SalesTaxProfileId,
        SalesCustomRate = EXCLUDED.SalesCustomRate, SalesTaxClassification = EXCLUDED.SalesTaxClassification,
        PurchaseTaxMode = EXCLUDED.PurchaseTaxMode, PurchaseTaxProfileId = EXCLUDED.PurchaseTaxProfileId,
        PurchaseCustomRate = EXCLUDED.PurchaseCustomRate,
        RecoverabilityMode = EXCLUDED.RecoverabilityMode, RecoveryPercent = EXCLUDED.RecoveryPercent,
        UpdatedAt = NOW()
    RETURNING GenericServiceTaxConfigId INTO v_id;
    RETURN v_id;
END;
$$;

-- ---------------------------------------------------------------------------
-- Centralized Tax Resolver
-- Given a transaction type, product/service id, and optional override,
-- returns the effective tax configuration using the 3-level hierarchy:
-- Transaction Override -> Product/Service Config -> Company Default
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION fngeneric_resolvetax(
    p_farmid TEXT,
    p_transactiontype VARCHAR,  -- 'Sale','Purchase','Expense'
    p_itemtype VARCHAR,          -- 'Product','Service'
    p_itemid INT,
    p_overridemode VARCHAR DEFAULT NULL,
    p_overriderate DECIMAL DEFAULT NULL,
    p_overrideprofileid INT DEFAULT NULL
) RETURNS TABLE(
    resolved_mode VARCHAR,
    resolved_profile_id INT,
    resolved_rate DECIMAL,
    tax_inclusive BOOLEAN,
    recoverability VARCHAR,
    recovery_percent DECIMAL,
    profile_name VARCHAR,
    profile_type VARCHAR,
    components JSONB
) LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_settings RECORD;
    v_itemconfig RECORD;
    v_mode VARCHAR;
    v_profileid INT;
    v_rate DECIMAL;
    v_inclusive BOOLEAN := FALSE;
    v_recoverability VARCHAR := 'FullyRecoverable';
    v_recovery DECIMAL := 100;
    v_profilename VARCHAR;
    v_profiletype VARCHAR;
    v_components JSONB := '[]'::jsonb;
BEGIN
    -- 1. Get company settings
    SELECT * INTO v_settings FROM GenericCompanyTaxSettings WHERE lower(FarmId) = lower(p_farmid);

    -- If tax not enabled, return empty
    IF v_settings IS NULL OR NOT v_settings.TaxEnabled THEN
        RETURN QUERY SELECT 'NotConfigured'::VARCHAR, NULL::INT, 0::DECIMAL, FALSE, 'NotApplicable'::VARCHAR, 0::DECIMAL, NULL::VARCHAR, NULL::VARCHAR, '[]'::JSONB;
        RETURN;
    END IF;

    -- 2. Check for transaction-level override
    IF p_overridemode IS NOT NULL AND p_overridemode NOT IN ('', 'CompanyDefault') THEN
        v_mode := p_overridemode;
        v_profileid := p_overrideprofileid;
        v_rate := p_overriderate;
    ELSE
        -- 3. Check item-level config
        IF p_itemtype = 'Product' AND p_itemid IS NOT NULL THEN
            SELECT * INTO v_itemconfig FROM GenericProductTaxConfigs WHERE lower(FarmId) = lower(p_farmid) AND GenericProductId = p_itemid;
        ELSIF p_itemtype = 'Service' AND p_itemid IS NOT NULL THEN
            SELECT stc.SalesTaxMode, stc.SalesTaxProfileId, stc.SalesCustomRate, stc.SalesTaxClassification,
                   stc.PurchaseTaxMode, stc.PurchaseTaxProfileId, stc.PurchaseCustomRate,
                   stc.RecoverabilityMode, stc.RecoveryPercent
            INTO v_itemconfig
            FROM GenericServiceTaxConfigs stc WHERE lower(stc.FarmId) = lower(p_farmid) AND stc.GenericServiceId = p_itemid;
        END IF;

        IF v_itemconfig IS NOT NULL THEN
            IF p_transactiontype = 'Sale' THEN
                v_mode := v_itemconfig.SalesTaxMode;
                v_profileid := v_itemconfig.SalesTaxProfileId;
                v_rate := v_itemconfig.SalesCustomRate;
            ELSE
                v_mode := v_itemconfig.PurchaseTaxMode;
                v_profileid := v_itemconfig.PurchaseTaxProfileId;
                v_rate := v_itemconfig.PurchaseCustomRate;
            END IF;
            IF v_itemconfig.RecoverabilityMode IS NOT NULL AND v_itemconfig.RecoverabilityMode != 'CompanyDefault' THEN
                v_recoverability := v_itemconfig.RecoverabilityMode;
                v_recovery := COALESCE(v_itemconfig.RecoveryPercent, 100);
            END IF;
        END IF;

        -- 4. Fall through to company default
        IF v_mode IS NULL OR v_mode = 'CompanyDefault' THEN
            IF p_transactiontype = 'Sale' THEN
                v_profileid := v_settings.DefaultSalesTaxProfileId;
            ELSIF p_transactiontype = 'Expense' THEN
                v_profileid := v_settings.DefaultExpenseTaxProfileId;
            ELSE
                v_profileid := v_settings.DefaultPurchaseTaxProfileId;
            END IF;
            v_mode := CASE WHEN v_profileid IS NOT NULL THEN 'Profile' ELSE 'NotConfigured' END;
            IF v_recoverability = 'FullyRecoverable' OR v_itemconfig IS NULL THEN
                v_recoverability := v_settings.DefaultRecoverability;
                v_recovery := v_settings.DefaultRecoveryPercent;
            END IF;
        END IF;
    END IF;

    -- Resolve profile details
    IF v_mode IN ('ZeroRated','Exempt','OutsideScope') THEN
        v_rate := 0;
        v_inclusive := FALSE;
    ELSIF v_mode = 'CustomRate' THEN
        v_rate := COALESCE(v_rate, 0);
        v_inclusive := COALESCE(v_settings.DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive';
    ELSIF v_mode = 'Profile' AND v_profileid IS NOT NULL THEN
        SELECT p.ProfileName, p.ProfileType, p.TaxInclusive,
               COALESCE((SELECT jsonb_agg(jsonb_build_object('componentName', c.ComponentName, 'taxRate', c.TaxRate, 'calculationOrder', c.CalculationOrder, 'calculationBasis', c.CalculationBasis) ORDER BY c.CalculationOrder) FROM GenericTaxProfileComponents c WHERE c.GenericTaxProfileId = p.GenericTaxProfileId AND c.IsActive), '[]'::jsonb)
        INTO v_profilename, v_profiletype, v_inclusive, v_components
        FROM GenericTaxProfiles p WHERE p.GenericTaxProfileId = v_profileid;
        -- Sum independent rates as the effective rate
        SELECT COALESCE(SUM(c.TaxRate), 0) INTO v_rate
        FROM GenericTaxProfileComponents c
        WHERE c.GenericTaxProfileId = v_profileid AND c.IsActive AND c.CalculationBasis = 'Independent';
    ELSE
        v_rate := COALESCE(v_rate, 0);
    END IF;

    v_inclusive := COALESCE(v_inclusive, COALESCE(v_settings.DefaultPricingMethod, 'TaxExclusive') = 'TaxInclusive');

    RETURN QUERY SELECT v_mode, v_profileid, COALESCE(v_rate, 0::DECIMAL), v_inclusive,
                        v_recoverability, COALESCE(v_recovery, 100::DECIMAL),
                        v_profilename, v_profiletype, v_components;
END;
$$;
