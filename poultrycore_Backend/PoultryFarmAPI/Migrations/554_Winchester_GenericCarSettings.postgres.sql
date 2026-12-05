-- 554_Winchester_GenericCarSettings.postgres.sql
-- Generic Car dealership (follows 553): the dealership's own settings, filled in once at setup
-- (like Clothing's genericclothingsettings in 528 and the Pharmacy shop type in 515).
--
--   genericcarsettings : one row per company (farmid)
--     dealsin          which kinds of car the dealer sells: BrandNew, ForeignUsed, GhanaUsed
--     acquisitions     how cars come in: Import, Distributor, LocalPurchase, TradeIn, Consignment
--     importcurrency   the currency imports are usually priced in (USD, EUR, GBP, JPY, AED, CNY...)
--     registrationby   who usually does the DVLA work: Dealer or Buyer
--     instalmentcount  the usual number of monthly instalments offered
--     mindepositpct    the smallest deposit (% of the price) staff may accept on instalments / bank loans
--     commissionpct    the usual agent commission (%); NULL = none
--     slowdays         a car in stock longer than this is flagged as slow
--     warrantytext     the dealer's own warranty / after-sales words, printed on the invoice
--     agreementterms   extra terms printed on every sale agreement
--
-- No row = not set up yet: spgenericcar_settings_get returns the defaults with saved = false,
-- and the web asks the owner to fill the form. Safe to run more than once. Changes no existing
-- object; every name starts with genericcar.

CREATE TABLE IF NOT EXISTS genericcarsettings (
    farmid           TEXT PRIMARY KEY,
    dealsin          JSONB   NOT NULL DEFAULT '["BrandNew","ForeignUsed","GhanaUsed"]'::jsonb,
    acquisitions     JSONB   NOT NULL DEFAULT '["Import","Distributor","LocalPurchase","TradeIn","Consignment"]'::jsonb,
    importcurrency   TEXT    NOT NULL DEFAULT 'USD',
    registrationby   TEXT    NOT NULL DEFAULT 'Dealer',
    instalmentcount  INT     NOT NULL DEFAULT 6,
    mindepositpct    NUMERIC(5,2) NOT NULL DEFAULT 0,
    commissionpct    NUMERIC(5,2),
    slowdays         INT     NOT NULL DEFAULT 90,
    warrantytext     TEXT,
    agreementterms   TEXT,
    updatedby        TEXT,
    updatedat        TIMESTAMP NOT NULL DEFAULT now(),
    CONSTRAINT ck_genericcarsettings_regby  CHECK (registrationby IN ('Dealer', 'Buyer')),
    CONSTRAINT ck_genericcarsettings_count  CHECK (instalmentcount BETWEEN 1 AND 120),
    CONSTRAINT ck_genericcarsettings_dep    CHECK (mindepositpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericcarsettings_comm   CHECK (commissionpct IS NULL OR commissionpct BETWEEN 0 AND 100),
    CONSTRAINT ck_genericcarsettings_slow   CHECK (slowdays BETWEEN 7 AND 730)
);

CREATE OR REPLACE FUNCTION spgenericcar_settings_get(p_farmid TEXT)
RETURNS JSONB LANGUAGE sql STABLE AS $$
    SELECT jsonb_build_object(
        'saved',           s.farmid IS NOT NULL,
        'dealsIn',         COALESCE(s.dealsin, '["BrandNew","ForeignUsed","GhanaUsed"]'::jsonb),
        'acquisitions',    COALESCE(s.acquisitions, '["Import","Distributor","LocalPurchase","TradeIn","Consignment"]'::jsonb),
        'importCurrency',  COALESCE(s.importcurrency, 'USD'),
        'registrationBy',  COALESCE(s.registrationby, 'Dealer'),
        'instalmentCount', COALESCE(s.instalmentcount, 6),
        'minDepositPct',   COALESCE(s.mindepositpct, 0),
        'commissionPct',   s.commissionpct,
        'slowDays',        COALESCE(s.slowdays, 90),
        'warrantyText',    s.warrantytext,
        'agreementTerms',  s.agreementterms)
    FROM (SELECT p_farmid AS f) x
    LEFT JOIN genericcarsettings s ON s.farmid = x.f;
$$;

CREATE OR REPLACE FUNCTION spgenericcar_settings_save(p_farmid TEXT, p_data JSONB, p_by TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    v_deals JSONB := COALESCE(p_data->'dealsIn', '[]'::jsonb);
    v_acq   JSONB := COALESCE(p_data->'acquisitions', '[]'::jsonb);
    v_bad   TEXT;
BEGIN
    IF p_farmid IS NULL OR btrim(p_farmid) = '' THEN RAISE EXCEPTION 'Company is required.'; END IF;
    IF jsonb_typeof(v_deals) <> 'array' OR jsonb_array_length(v_deals) = 0 THEN
        RAISE EXCEPTION 'Pick at least one kind of car you sell.';
    END IF;
    IF jsonb_typeof(v_acq) <> 'array' OR jsonb_array_length(v_acq) = 0 THEN
        RAISE EXCEPTION 'Pick at least one way cars come in.';
    END IF;
    SELECT e INTO v_bad FROM jsonb_array_elements_text(v_deals) e
     WHERE e NOT IN ('BrandNew', 'ForeignUsed', 'GhanaUsed') LIMIT 1;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown kind of car: %', v_bad; END IF;
    SELECT e INTO v_bad FROM jsonb_array_elements_text(v_acq) e
     WHERE e NOT IN ('Import', 'Distributor', 'LocalPurchase', 'TradeIn', 'Consignment') LIMIT 1;
    IF v_bad IS NOT NULL THEN RAISE EXCEPTION 'Unknown way a car comes in: %', v_bad; END IF;

    INSERT INTO genericcarsettings AS s (farmid, dealsin, acquisitions, importcurrency, registrationby,
        instalmentcount, mindepositpct, commissionpct, slowdays, warrantytext, agreementterms, updatedby, updatedat)
    VALUES (p_farmid, v_deals, v_acq,
        COALESCE(NULLIF(upper(btrim(p_data->>'importCurrency')), ''), 'USD'),
        COALESCE(NULLIF(p_data->>'registrationBy', ''), 'Dealer'),
        COALESCE(NULLIF(p_data->>'instalmentCount', '')::int, 6),
        COALESCE(NULLIF(p_data->>'minDepositPct', '')::numeric, 0),
        NULLIF(p_data->>'commissionPct', '')::numeric,
        COALESCE(NULLIF(p_data->>'slowDays', '')::int, 90),
        NULLIF(btrim(p_data->>'warrantyText'), ''),
        NULLIF(btrim(p_data->>'agreementTerms'), ''),
        p_by, now())
    ON CONFLICT (farmid) DO UPDATE SET
        dealsin = EXCLUDED.dealsin, acquisitions = EXCLUDED.acquisitions,
        importcurrency = EXCLUDED.importcurrency, registrationby = EXCLUDED.registrationby,
        instalmentcount = EXCLUDED.instalmentcount, mindepositpct = EXCLUDED.mindepositpct,
        commissionpct = EXCLUDED.commissionpct, slowdays = EXCLUDED.slowdays,
        warrantytext = EXCLUDED.warrantytext, agreementterms = EXCLUDED.agreementterms,
        updatedby = EXCLUDED.updatedby, updatedat = now();
END $$;
