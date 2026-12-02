-- =============================================================================
-- 545_Gyimah_GenericPartnershipFoundation.postgres.sql
--
-- Partnership & Capital Management for Generic companies, part 1 of 5:
--   1. Module switch genericmodulesettings.enablepartnerships (own get/set,
--      so spgenericmodulesettings_get -- rewritten in place by 487 -- is not
--      touched; switching on/off is audited).
--   2. genericpartnerauditlog + fngenericpartner_audit: every partnership
--      function writes who / when / partner / project / old / new / reason.
--   3. genericpartners register (PTR-0001), save / list / get / status.
--      A partner is a financial party only: no login, employee or access is
--      created; linkeduserid is an optional association.
--   4. Agreements: genericpartneragreements + lines. Shares are stored as
--      UNITS (percent for Fixed, ratio numbers for Ratio, capital for
--      Contribution) so 1:1:1 is exact. Approved agreements are never edited:
--      a change is a new version with a later effective date.
--   5. Project participation: per-project mode (Inherit / Custom / None) and
--      participants with committed capital (commitments never post anything).
--
-- Nothing here moves cash or changes any existing function.
-- Idempotent: IF NOT EXISTS / CREATE OR REPLACE.
-- =============================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Module switch
-- ---------------------------------------------------------------------------
ALTER TABLE genericmodulesettings
    ADD COLUMN IF NOT EXISTS enablepartnerships boolean NOT NULL DEFAULT FALSE;
COMMENT ON COLUMN genericmodulesettings.enablepartnerships IS
    '545: Partnership & Capital module. Off = no new partnership activity; history and statements stay readable.';

CREATE OR REPLACE FUNCTION public.fngenericpartner_enabled(p_farmid text)
 RETURNS boolean LANGUAGE sql STABLE AS $f$
    SELECT COALESCE((SELECT enablepartnerships FROM genericmodulesettings WHERE farmid = p_farmid), FALSE);
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_assertenabled(p_farmid text)
 RETURNS void LANGUAGE plpgsql STABLE AS $f$
BEGIN
    IF NOT fngenericpartner_enabled(p_farmid) THEN
        RAISE EXCEPTION 'Partnership & Capital is switched off for this company. Turn it on in Business Features to record new partnership activity.'
            USING ERRCODE = 'P0001';
    END IF;
END
$f$;

-- ---------------------------------------------------------------------------
-- 2. Audit log
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartnerauditlog (
    genericpartnerauditlogid bigserial PRIMARY KEY,
    farmid           text      NOT NULL,
    action           text      NOT NULL,      -- e.g. PartnerCreated, AgreementApproved
    entitytype       text      NOT NULL,      -- Partner, Agreement, Movement, Allocation ...
    entityid         integer   NULL,
    partnerid        integer   NULL,
    projectid        integer   NULL,
    oldvalues        jsonb     NULL,
    newvalues        jsonb     NULL,
    reason           text      NULL,
    sourceref        text      NULL,          -- e.g. 'OwnerEntry:123'
    actedby          text      NULL,
    actedat          timestamp NOT NULL DEFAULT (now() at time zone 'utc')
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerauditlog_farm ON genericpartnerauditlog (farmid, actedat DESC);
CREATE INDEX IF NOT EXISTS ix_genericpartnerauditlog_partner ON genericpartnerauditlog (farmid, partnerid, actedat DESC);

CREATE OR REPLACE FUNCTION public.fngenericpartner_audit(
    p_farmid text, p_action text, p_entitytype text, p_entityid integer,
    p_partnerid integer, p_projectid integer, p_old jsonb, p_new jsonb,
    p_reason text, p_by text, p_sourceref text DEFAULT NULL)
 RETURNS void LANGUAGE sql AS $f$
    INSERT INTO genericpartnerauditlog (farmid, action, entitytype, entityid, partnerid, projectid,
                                        oldvalues, newvalues, reason, sourceref, actedby)
    VALUES (p_farmid, p_action, p_entitytype, p_entityid, p_partnerid, p_projectid,
            p_old, p_new, NULLIF(btrim(p_reason), ''), p_sourceref, p_by);
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartnership_setenabled(
    p_farmid text, p_enabled boolean, p_by text, p_reason text DEFAULT NULL)
 RETURNS boolean LANGUAGE plpgsql AS $f$
DECLARE v_old boolean := fngenericpartner_enabled(p_farmid); v_check jsonb;
BEGIN
    IF p_enabled IS NULL OR p_enabled = v_old THEN RETURN v_old; END IF;
    -- Switching off: open drafts and approved-but-unpaid distributions must be
    -- finished or cancelled first (spgenericpartnership_disablecheck, 549).
    IF NOT p_enabled AND to_regprocedure('spgenericpartnership_disablecheck(text)') IS NOT NULL THEN
        v_check := spgenericpartnership_disablecheck(p_farmid);
        IF (v_check->>'blocking')::int > 0 THEN
            RAISE EXCEPTION 'Partnership & Capital can''t be switched off yet: % draft allocation(s), % approved distribution(s) not fully paid and % draft partner payment(s) are open. Finish or cancel them first.',
                v_check->>'draftAllocations',
                (SELECT count(*) FROM genericpartnerdistributions WHERE farmid = p_farmid AND status IN ('Approved', 'PartPaid')),
                v_check->>'draftMovements' USING ERRCODE = 'P0001';
        END IF;
    END IF;
    INSERT INTO genericmodulesettings (farmid, enableproducts, enableinventory, enablestockadjustments,
        enableinternaluse, enablepurchases, enablesubscriptions, enableinvoices, enablecustomerbalances,
        enablestaffpayments, enablecashaccounts, enablerecurringexpenses, enablesupplierbalances,
        enablepartnerships, updatedat)
    SELECT p_farmid, d.enableproducts, d.enableinventory, d.enablestockadjustments, d.enableinternaluse,
           d.enablepurchases, d.enablesubscriptions, d.enableinvoices, d.enablecustomerbalances,
           d.enablestaffpayments, d.enablecashaccounts, d.enablerecurringexpenses, d.enablesupplierbalances,
           p_enabled, (now() at time zone 'utc')
    FROM spgenericmodulesettings_get(p_farmid) d
    ON CONFLICT (farmid) DO UPDATE SET enablepartnerships = EXCLUDED.enablepartnerships,
                                       updatedat = EXCLUDED.updatedat;
    PERFORM fngenericpartner_audit(p_farmid, CASE WHEN p_enabled THEN 'ModuleEnabled' ELSE 'ModuleDisabled' END,
        'Module', NULL, NULL, NULL, jsonb_build_object('enabled', v_old), jsonb_build_object('enabled', p_enabled),
        p_reason, p_by);
    RETURN p_enabled;
END
$f$;

-- ---------------------------------------------------------------------------
-- 3. Partners
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartners (
    genericpartnerid  serial PRIMARY KEY,
    farmid            text          NOT NULL,
    partnercode       text          NOT NULL,                 -- PTR-0001
    name              text          NOT NULL,
    kind              text          NOT NULL DEFAULT 'Individual'
                                    CHECK (kind IN ('Individual', 'Organization')),
    email             text          NULL,
    phone             text          NULL,
    address           text          NULL,
    joineddate        date          NULL,
    role              text          NULL,                     -- e.g. Managing partner, Investor
    status            text          NOT NULL DEFAULT 'Active'
                                    CHECK (status IN ('Active', 'Inactive', 'Retired', 'Exited')),
    projectonly       boolean       NOT NULL DEFAULT FALSE,   -- takes part in projects, owns no share of the company
    agreementref      text          NULL,
    documentref       text          NULL,
    notes             text          NULL,
    linkeduserid      text          NULL,                     -- association only; grants nothing
    exitdate          date          NULL,
    exitnotes         text          NULL,
    agreedsettlement  numeric(18,2) NULL CHECK (agreedsettlement IS NULL OR agreedsettlement >= 0),
    createdby         text          NULL,
    createdat         timestamp     NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedby         text          NULL,
    updatedat         timestamp     NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartners_code ON genericpartners (farmid, lower(partnercode));
CREATE INDEX IF NOT EXISTS ix_genericpartners_farm ON genericpartners (farmid, status);

CREATE OR REPLACE FUNCTION public.fngenericpartner_require(p_farmid text, p_partnerid integer)
 RETURNS genericpartners LANGUAGE plpgsql STABLE AS $f$
DECLARE r genericpartners;
BEGIN
    SELECT * INTO r FROM genericpartners WHERE genericpartnerid = p_partnerid AND farmid = p_farmid;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That partner was not found in this company.' USING ERRCODE = 'P0001';
    END IF;
    RETURN r;
END
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_nextcode(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartner_code:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(partnercode FROM '^PTR-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartners WHERE farmid = p_farmid;
    RETURN 'PTR-' || lpad(v_n::text, 4, '0');
END
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_json(p genericpartners)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'partnerId', p.genericpartnerid, 'partnerCode', p.partnercode, 'name', p.name, 'kind', p.kind,
        'email', p.email, 'phone', p.phone, 'address', p.address, 'joinedDate', p.joineddate,
        'role', p.role, 'status', p.status, 'projectOnly', p.projectonly, 'agreementRef', p.agreementref,
        'documentRef', p.documentref, 'notes', p.notes, 'linkedUserId', p.linkeduserid,
        'exitDate', p.exitdate, 'exitNotes', p.exitnotes, 'agreedSettlement', p.agreedsettlement,
        'createdBy', p.createdby, 'createdAt', p.createdat, 'updatedBy', p.updatedby, 'updatedAt', p.updatedat);
$f$;

-- Create (p_partnerid NULL) or update. Status changes go through setstatus.
CREATE OR REPLACE FUNCTION public.spgenericpartner_save(p_farmid text, p_partnerid integer, p_data jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_old genericpartners;
    v_id  integer;
    v_name text := NULLIF(btrim(p_data->>'name'), '');
    v_kind text := COALESCE(NULLIF(p_data->>'kind', ''), 'Individual');
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF v_name IS NULL THEN RAISE EXCEPTION 'Partner name is required.' USING ERRCODE = 'P0001'; END IF;
    IF v_kind NOT IN ('Individual', 'Organization') THEN
        RAISE EXCEPTION 'Partner type must be Individual or Organization.' USING ERRCODE = 'P0001';
    END IF;
    IF EXISTS (SELECT 1 FROM genericpartners WHERE farmid = p_farmid AND lower(btrim(name)) = lower(v_name)
               AND genericpartnerid IS DISTINCT FROM p_partnerid AND status <> 'Exited') THEN
        RAISE EXCEPTION 'A partner called "%" already exists.', v_name USING ERRCODE = 'P0001';
    END IF;

    IF p_partnerid IS NULL THEN
        INSERT INTO genericpartners (farmid, partnercode, name, kind, email, phone, address, joineddate, role,
                                     projectonly, agreementref, documentref, notes, linkeduserid, createdby)
        VALUES (p_farmid, fngenericpartner_nextcode(p_farmid), v_name, v_kind,
                NULLIF(btrim(p_data->>'email'), ''), NULLIF(btrim(p_data->>'phone'), ''),
                NULLIF(btrim(p_data->>'address'), ''), NULLIF(p_data->>'joinedDate', '')::date,
                NULLIF(btrim(p_data->>'role'), ''), COALESCE((p_data->>'projectOnly')::boolean, FALSE),
                NULLIF(btrim(p_data->>'agreementRef'), ''), NULLIF(btrim(p_data->>'documentRef'), ''),
                NULLIF(btrim(p_data->>'notes'), ''), NULLIF(btrim(p_data->>'linkedUserId'), ''), p_by)
        RETURNING genericpartnerid INTO v_id;
        PERFORM fngenericpartner_audit(p_farmid, 'PartnerCreated', 'Partner', v_id, v_id, NULL, NULL,
            (SELECT fngenericpartner_json(p) FROM genericpartners p WHERE p.genericpartnerid = v_id), NULL, p_by);
        RETURN v_id;
    END IF;

    v_old := fngenericpartner_require(p_farmid, p_partnerid);
    UPDATE genericpartners SET
        name = v_name, kind = v_kind,
        email = NULLIF(btrim(p_data->>'email'), ''), phone = NULLIF(btrim(p_data->>'phone'), ''),
        address = NULLIF(btrim(p_data->>'address'), ''), joineddate = NULLIF(p_data->>'joinedDate', '')::date,
        role = NULLIF(btrim(p_data->>'role'), ''), projectonly = COALESCE((p_data->>'projectOnly')::boolean, projectonly),
        agreementref = NULLIF(btrim(p_data->>'agreementRef'), ''), documentref = NULLIF(btrim(p_data->>'documentRef'), ''),
        notes = NULLIF(btrim(p_data->>'notes'), ''), linkeduserid = NULLIF(btrim(p_data->>'linkedUserId'), ''),
        updatedby = p_by, updatedat = (now() at time zone 'utc')
    WHERE genericpartnerid = p_partnerid AND farmid = p_farmid;
    PERFORM fngenericpartner_audit(p_farmid, 'PartnerUpdated', 'Partner', p_partnerid, p_partnerid, NULL,
        fngenericpartner_json(v_old),
        (SELECT fngenericpartner_json(p) FROM genericpartners p WHERE p.genericpartnerid = p_partnerid),
        p_data->>'reason', p_by);
    RETURN p_partnerid;
END
$f$;

-- Active / Inactive / Retired / Exited. Exit details are recorded here; the
-- financial settlement itself is a normal Settlement movement (546).
CREATE OR REPLACE FUNCTION public.spgenericpartner_setstatus(
    p_farmid text, p_partnerid integer, p_status text, p_exitdate date, p_exitnotes text,
    p_agreedsettlement numeric, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_old genericpartners;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    v_old := fngenericpartner_require(p_farmid, p_partnerid);
    IF p_status NOT IN ('Active', 'Inactive', 'Retired', 'Exited') THEN
        RAISE EXCEPTION 'Status must be Active, Inactive, Retired or Exited.' USING ERRCODE = 'P0001';
    END IF;
    IF p_status IN ('Retired', 'Exited') AND p_exitdate IS NULL THEN
        RAISE EXCEPTION 'An exit date is required.' USING ERRCODE = 'P0001';
    END IF;
    IF COALESCE(btrim(p_reason), '') = '' AND p_status <> v_old.status THEN
        RAISE EXCEPTION 'Please give a reason for the status change.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartners SET status = p_status,
        exitdate = CASE WHEN p_status IN ('Retired', 'Exited') THEN p_exitdate ELSE NULL END,
        exitnotes = CASE WHEN p_status IN ('Retired', 'Exited') THEN NULLIF(btrim(p_exitnotes), '') ELSE exitnotes END,
        agreedsettlement = CASE WHEN p_status IN ('Retired', 'Exited') THEN p_agreedsettlement ELSE agreedsettlement END,
        updatedby = p_by, updatedat = (now() at time zone 'utc')
    WHERE genericpartnerid = p_partnerid AND farmid = p_farmid;
    PERFORM fngenericpartner_audit(p_farmid, 'PartnerStatusChanged', 'Partner', p_partnerid, p_partnerid, NULL,
        jsonb_build_object('status', v_old.status, 'exitDate', v_old.exitdate, 'agreedSettlement', v_old.agreedsettlement),
        jsonb_build_object('status', p_status, 'exitDate', p_exitdate, 'agreedSettlement', p_agreedsettlement),
        p_reason, p_by);
END
$f$;

-- ---------------------------------------------------------------------------
-- 4. Agreements
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartneragreements (
    genericpartneragreementid serial PRIMARY KEY,
    farmid             text      NOT NULL,
    agreementnumber    text      NOT NULL,                  -- AGR-0001
    name               text      NOT NULL,
    scope              text      NOT NULL CHECK (scope IN ('Company', 'Project')),
    genericprojectid   integer   NULL REFERENCES genericprojects (genericprojectid),
    method             text      NOT NULL DEFAULT 'Fixed' CHECK (method IN ('Fixed', 'Ratio', 'Contribution')),
    contributionbasis  text      NULL CHECK (contributionbasis IS NULL OR contributionbasis IN
                                   ('AgreedCapital', 'TotalContributions', 'NetCapital', 'CapitalAtDate')),
    basiscutoff        date      NULL,
    effectivefrom      date      NOT NULL,
    effectiveto        date      NULL,
    status             text      NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Approved', 'Cancelled')),
    version            integer   NOT NULL DEFAULT 1,
    supersedesid       integer   NULL REFERENCES genericpartneragreements (genericpartneragreementid),
    documentref        text      NULL,
    notes              text      NULL,
    createdby          text      NULL,
    createdat          timestamp NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedby          text      NULL,
    updatedat          timestamp NULL,
    approvedby         text      NULL,
    approvedat         timestamp NULL,
    cancelledby        text      NULL,
    cancelledat        timestamp NULL,
    cancelreason       text      NULL,
    CHECK ((scope = 'Project') = (genericprojectid IS NOT NULL)),
    CHECK (effectiveto IS NULL OR effectiveto >= effectivefrom)
);
CREATE UNIQUE INDEX IF NOT EXISTS ux_genericpartneragreements_number ON genericpartneragreements (farmid, lower(agreementnumber));
CREATE INDEX IF NOT EXISTS ix_genericpartneragreements_scope ON genericpartneragreements (farmid, scope, genericprojectid, status);

CREATE TABLE IF NOT EXISTS genericpartneragreementlines (
    genericpartneragreementlineid serial PRIMARY KEY,
    farmid                    text          NOT NULL,
    genericpartneragreementid integer       NOT NULL REFERENCES genericpartneragreements (genericpartneragreementid),
    genericpartnerid          integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    ownershippct              numeric(9,4)  NULL CHECK (ownershippct IS NULL OR (ownershippct >= 0 AND ownershippct <= 100)),
    profitunits               numeric(18,6) NOT NULL DEFAULT 0 CHECK (profitunits >= 0),
    lossunits                 numeric(18,6) NOT NULL DEFAULT 0 CHECK (lossunits >= 0),
    agreedcapital             numeric(18,2) NULL CHECK (agreedcapital IS NULL OR agreedcapital >= 0),
    basisamount               numeric(18,2) NULL,          -- Contribution method: the frozen capital figure used
    note                      text          NULL,
    UNIQUE (genericpartneragreementid, genericpartnerid)
);

CREATE OR REPLACE FUNCTION public.fngenericpartner_agreementnumber(p_farmid text)
 RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_n integer;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('genericpartneragreement_number:' || p_farmid));
    SELECT COALESCE(MAX(NULLIF(substring(agreementnumber FROM '^AGR-(\d+)$'), '')::int), 0) + 1
      INTO v_n FROM genericpartneragreements WHERE farmid = p_farmid;
    RETURN 'AGR-' || lpad(v_n::text, 4, '0');
END
$f$;

CREATE OR REPLACE FUNCTION public.fngenericpartner_agreementjson(p_agreementid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'agreementId', a.genericpartneragreementid, 'agreementNumber', a.agreementnumber, 'name', a.name,
        'scope', a.scope, 'projectId', a.genericprojectid,
        'projectLabel', (SELECT pr.projectnumber || ' — ' || pr.name FROM genericprojects pr WHERE pr.genericprojectid = a.genericprojectid),
        'method', a.method, 'contributionBasis', a.contributionbasis, 'basisCutoff', a.basiscutoff,
        'effectiveFrom', a.effectivefrom, 'effectiveTo', a.effectiveto, 'status', a.status, 'version', a.version,
        'supersedesId', a.supersedesid, 'documentRef', a.documentref, 'notes', a.notes,
        'createdBy', a.createdby, 'createdAt', a.createdat, 'approvedBy', a.approvedby, 'approvedAt', a.approvedat,
        'cancelledBy', a.cancelledby, 'cancelledAt', a.cancelledat, 'cancelReason', a.cancelreason,
        'lines', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'partnerId', l.genericpartnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
                'ownershipPct', l.ownershippct, 'profitUnits', l.profitunits, 'lossUnits', l.lossunits,
                'profitPct', CASE WHEN t.pu > 0 THEN round(l.profitunits * 100 / t.pu, 4) END,
                'lossPct', CASE WHEN t.lu > 0 THEN round(l.lossunits * 100 / t.lu, 4) END,
                'agreedCapital', l.agreedcapital, 'basisAmount', l.basisamount, 'note', l.note)
                ORDER BY p.partnercode)
            FROM genericpartneragreementlines l
            JOIN genericpartners p ON p.genericpartnerid = l.genericpartnerid
            CROSS JOIN (SELECT sum(profitunits) pu, sum(lossunits) lu FROM genericpartneragreementlines
                        WHERE genericpartneragreementid = a.genericpartneragreementid) t
            WHERE l.genericpartneragreementid = a.genericpartneragreementid), '[]'::jsonb))
    FROM genericpartneragreements a WHERE a.genericpartneragreementid = p_agreementid;
$f$;

-- Save a DRAFT agreement (new or existing draft). Approval (546) validates,
-- freezes Contribution ratios and closes the previous version.
-- p_data: {name, scope, projectId, method, contributionBasis, basisCutoff,
--          effectiveFrom, effectiveTo, supersedesId, documentRef, notes,
--          lines:[{partnerId, ownershipPct, profitUnits, lossUnits, agreedCapital, note}]}
CREATE OR REPLACE FUNCTION public.spgenericpartner_saveagreement(p_farmid text, p_agreementid integer, p_data jsonb, p_by text)
 RETURNS integer LANGUAGE plpgsql AS $f$
DECLARE
    v_id      integer := p_agreementid;
    v_scope   text := COALESCE(NULLIF(p_data->>'scope', ''), 'Company');
    v_project integer := NULLIF(p_data->>'projectId', '')::int;
    v_method  text := COALESCE(NULLIF(p_data->>'method', ''), 'Fixed');
    v_basis   text := NULLIF(p_data->>'contributionBasis', '');
    v_from    date := NULLIF(p_data->>'effectiveFrom', '')::date;
    v_super   integer := NULLIF(p_data->>'supersedesId', '')::int;
    v_status  text;
    v_version integer := 1;
    v_line    jsonb;
    v_old     jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    IF NULLIF(btrim(p_data->>'name'), '') IS NULL THEN
        RAISE EXCEPTION 'Agreement name is required.' USING ERRCODE = 'P0001';
    END IF;
    IF v_from IS NULL THEN RAISE EXCEPTION 'An effective start date is required.' USING ERRCODE = 'P0001'; END IF;
    IF v_scope NOT IN ('Company', 'Project') THEN RAISE EXCEPTION 'Scope must be Company or Project.' USING ERRCODE = 'P0001'; END IF;
    IF v_scope = 'Project' THEN
        IF v_project IS NULL THEN RAISE EXCEPTION 'Choose the project for a project agreement.' USING ERRCODE = 'P0001'; END IF;
        PERFORM fngenericproject_require(p_farmid, v_project);
    ELSE
        v_project := NULL;
    END IF;
    IF v_method NOT IN ('Fixed', 'Ratio', 'Contribution') THEN
        RAISE EXCEPTION 'Method must be Fixed, Ratio or Contribution.' USING ERRCODE = 'P0001';
    END IF;
    IF v_method = 'Contribution' AND v_basis IS NULL THEN
        RAISE EXCEPTION 'Choose what the contribution-based ratio is calculated from.' USING ERRCODE = 'P0001';
    END IF;
    IF v_method = 'Contribution' AND v_basis = 'CapitalAtDate' AND NULLIF(p_data->>'basisCutoff', '') IS NULL THEN
        RAISE EXCEPTION 'Choose the cutoff date for capital at a date.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_array_length(COALESCE(p_data->'lines', '[]'::jsonb)) = 0 THEN
        RAISE EXCEPTION 'Add at least one partner to the agreement.' USING ERRCODE = 'P0001';
    END IF;

    IF v_super IS NOT NULL THEN
        SELECT version + 1 INTO v_version FROM genericpartneragreements
        WHERE genericpartneragreementid = v_super AND farmid = p_farmid AND status = 'Approved'
          AND scope = v_scope AND genericprojectid IS NOT DISTINCT FROM v_project;
        IF v_version IS NULL THEN
            RAISE EXCEPTION 'The agreement being replaced was not found, is not approved, or has a different scope.' USING ERRCODE = 'P0001';
        END IF;
    END IF;

    IF v_id IS NULL THEN
        INSERT INTO genericpartneragreements (farmid, agreementnumber, name, scope, genericprojectid, method,
            contributionbasis, basiscutoff, effectivefrom, effectiveto, version, supersedesid, documentref, notes, createdby)
        VALUES (p_farmid, fngenericpartner_agreementnumber(p_farmid), btrim(p_data->>'name'), v_scope, v_project, v_method,
            CASE WHEN v_method = 'Contribution' THEN v_basis END,
            CASE WHEN v_method = 'Contribution' THEN NULLIF(p_data->>'basisCutoff', '')::date END,
            v_from, NULLIF(p_data->>'effectiveTo', '')::date, v_version, v_super,
            NULLIF(btrim(p_data->>'documentRef'), ''), NULLIF(btrim(p_data->>'notes'), ''), p_by)
        RETURNING genericpartneragreementid INTO v_id;
    ELSE
        SELECT status INTO v_status FROM genericpartneragreements WHERE genericpartneragreementid = v_id AND farmid = p_farmid FOR UPDATE;
        IF v_status IS NULL THEN RAISE EXCEPTION 'Agreement not found in this company.' USING ERRCODE = 'P0001'; END IF;
        IF v_status <> 'Draft' THEN
            RAISE EXCEPTION 'An approved agreement cannot be changed. Create a new version with a later effective date.' USING ERRCODE = 'P0001';
        END IF;
        v_old := fngenericpartner_agreementjson(v_id);
        UPDATE genericpartneragreements SET name = btrim(p_data->>'name'), scope = v_scope, genericprojectid = v_project,
            method = v_method, contributionbasis = CASE WHEN v_method = 'Contribution' THEN v_basis END,
            basiscutoff = CASE WHEN v_method = 'Contribution' THEN NULLIF(p_data->>'basisCutoff', '')::date END,
            effectivefrom = v_from, effectiveto = NULLIF(p_data->>'effectiveTo', '')::date,
            version = v_version, supersedesid = v_super,
            documentref = NULLIF(btrim(p_data->>'documentRef'), ''), notes = NULLIF(btrim(p_data->>'notes'), ''),
            updatedby = p_by, updatedat = (now() at time zone 'utc')
        WHERE genericpartneragreementid = v_id;
        DELETE FROM genericpartneragreementlines WHERE genericpartneragreementid = v_id;
    END IF;

    FOR v_line IN SELECT * FROM jsonb_array_elements(p_data->'lines') LOOP
        PERFORM fngenericpartner_require(p_farmid, (v_line->>'partnerId')::int);
        INSERT INTO genericpartneragreementlines (farmid, genericpartneragreementid, genericpartnerid, ownershippct,
            profitunits, lossunits, agreedcapital, note)
        VALUES (p_farmid, v_id, (v_line->>'partnerId')::int,
            NULLIF(v_line->>'ownershipPct', '')::numeric,
            COALESCE(NULLIF(v_line->>'profitUnits', '')::numeric, 0),
            COALESCE(NULLIF(v_line->>'lossUnits', '')::numeric, NULLIF(v_line->>'profitUnits', '')::numeric, 0),
            NULLIF(v_line->>'agreedCapital', '')::numeric, NULLIF(btrim(v_line->>'note'), ''))
        ON CONFLICT (genericpartneragreementid, genericpartnerid) DO NOTHING;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'A partner appears twice in the agreement.' USING ERRCODE = 'P0001';
        END IF;
    END LOOP;

    PERFORM fngenericpartner_audit(p_farmid, CASE WHEN p_agreementid IS NULL THEN 'AgreementDrafted' ELSE 'AgreementDraftChanged' END,
        'Agreement', v_id, NULL, v_project, v_old, fngenericpartner_agreementjson(v_id), p_data->>'reason', p_by);
    RETURN v_id;
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_cancelagreement(p_farmid text, p_agreementid integer, p_reason text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_status text; v_project integer;
BEGIN
    SELECT status, genericprojectid INTO v_status, v_project FROM genericpartneragreements
    WHERE genericpartneragreementid = p_agreementid AND farmid = p_farmid FOR UPDATE;
    IF v_status IS NULL THEN RAISE EXCEPTION 'Agreement not found in this company.' USING ERRCODE = 'P0001'; END IF;
    IF v_status <> 'Draft' THEN
        RAISE EXCEPTION 'Only a draft agreement can be cancelled. An approved one is ended by approving a new version.' USING ERRCODE = 'P0001';
    END IF;
    UPDATE genericpartneragreements SET status = 'Cancelled', cancelledby = p_by,
        cancelledat = (now() at time zone 'utc'), cancelreason = NULLIF(btrim(p_reason), '')
    WHERE genericpartneragreementid = p_agreementid;
    PERFORM fngenericpartner_audit(p_farmid, 'AgreementCancelled', 'Agreement', p_agreementid, NULL, v_project,
        NULL, NULL, p_reason, p_by);
END
$f$;

CREATE OR REPLACE FUNCTION public.spgenericpartner_agreements(p_farmid text, p_scope text DEFAULT NULL, p_projectid integer DEFAULT NULL)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT COALESCE(jsonb_agg(fngenericpartner_agreementjson(a.genericpartneragreementid)
                    ORDER BY a.scope, a.genericprojectid NULLS FIRST, a.effectivefrom DESC, a.genericpartneragreementid DESC), '[]'::jsonb)
    FROM genericpartneragreements a
    WHERE a.farmid = p_farmid
      AND (p_scope IS NULL OR a.scope = p_scope)
      AND (p_projectid IS NULL OR a.genericprojectid = p_projectid);
$f$;

-- The approved agreement in force on a day for a scope (NULL project = company).
CREATE OR REPLACE FUNCTION public.fngenericpartner_agreementon(p_farmid text, p_projectid integer, p_day date)
 RETURNS integer LANGUAGE sql STABLE AS $f$
    SELECT a.genericpartneragreementid FROM genericpartneragreements a
    WHERE a.farmid = p_farmid AND a.status = 'Approved'
      AND a.genericprojectid IS NOT DISTINCT FROM p_projectid
      AND a.effectivefrom <= p_day AND (a.effectiveto IS NULL OR a.effectiveto >= p_day)
    ORDER BY a.effectivefrom DESC LIMIT 1;
$f$;

-- ---------------------------------------------------------------------------
-- 5. Project participation
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS genericpartnerprojectsettings (
    genericprojectid integer   PRIMARY KEY REFERENCES genericprojects (genericprojectid),
    farmid           text      NOT NULL,
    -- Inherit: the company agreement shares this project's profit (a project-only run is allowed)
    -- Custom:  this project's own approved agreement shares it
    -- None:    no separate project allocation; profit is shared only in company runs
    mode             text      NOT NULL DEFAULT 'Inherit' CHECK (mode IN ('Inherit', 'Custom', 'None')),
    notes            text      NULL,
    updatedby        text      NULL,
    updatedat        timestamp NULL
);

CREATE TABLE IF NOT EXISTS genericpartnerprojectparticipants (
    genericpartnerprojectparticipantid serial PRIMARY KEY,
    farmid            text          NOT NULL,
    genericprojectid  integer       NOT NULL REFERENCES genericprojects (genericprojectid),
    genericpartnerid  integer       NOT NULL REFERENCES genericpartners (genericpartnerid),
    role              text          NULL,
    committedcapital  numeric(18,2) NOT NULL DEFAULT 0 CHECK (committedcapital >= 0),   -- a promise; posts nothing
    commitmentdate    date          NULL,
    status            text          NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Withdrawn')),
    notes             text          NULL,
    createdby         text          NULL,
    createdat         timestamp     NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedby         text          NULL,
    updatedat         timestamp     NULL,
    UNIQUE (genericprojectid, genericpartnerid)
);
CREATE INDEX IF NOT EXISTS ix_genericpartnerprojectparticipants_farm ON genericpartnerprojectparticipants (farmid, genericpartnerid);

CREATE OR REPLACE FUNCTION public.fngenericpartner_projectmode(p_farmid text, p_projectid integer)
 RETURNS text LANGUAGE sql STABLE AS $f$
    SELECT COALESCE((SELECT mode FROM genericpartnerprojectsettings
                     WHERE genericprojectid = p_projectid AND farmid = p_farmid), 'Inherit');
$f$;

-- p_data: {mode, notes, participants:[{partnerId, role, committedCapital, commitmentDate, status, notes}]}
-- Participants not in the list are marked Withdrawn (never deleted).
CREATE OR REPLACE FUNCTION public.spgenericpartner_saveproject(p_farmid text, p_projectid integer, p_data jsonb, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE
    v_mode text := COALESCE(NULLIF(p_data->>'mode', ''), 'Inherit');
    v_old  jsonb;
    v_p    jsonb;
BEGIN
    PERFORM fngenericpartner_assertenabled(p_farmid);
    PERFORM fngenericproject_require(p_farmid, p_projectid);
    IF v_mode NOT IN ('Inherit', 'Custom', 'None') THEN
        RAISE EXCEPTION 'Project sharing mode must be Inherit, Custom or None.' USING ERRCODE = 'P0001';
    END IF;
    v_old := spgenericpartner_project(p_farmid, p_projectid) - 'agreements' - 'currentAgreementId';

    INSERT INTO genericpartnerprojectsettings (genericprojectid, farmid, mode, notes, updatedby, updatedat)
    VALUES (p_projectid, p_farmid, v_mode, NULLIF(btrim(p_data->>'notes'), ''), p_by, (now() at time zone 'utc'))
    ON CONFLICT (genericprojectid) DO UPDATE SET mode = EXCLUDED.mode, notes = EXCLUDED.notes,
        updatedby = EXCLUDED.updatedby, updatedat = EXCLUDED.updatedat;

    IF p_data ? 'participants' THEN
        UPDATE genericpartnerprojectparticipants pp SET status = 'Withdrawn', updatedby = p_by, updatedat = (now() at time zone 'utc')
        WHERE pp.farmid = p_farmid AND pp.genericprojectid = p_projectid AND pp.status = 'Active'
          AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p_data->'participants') x
                          WHERE (x->>'partnerId')::int = pp.genericpartnerid);
        FOR v_p IN SELECT * FROM jsonb_array_elements(p_data->'participants') LOOP
            PERFORM fngenericpartner_require(p_farmid, (v_p->>'partnerId')::int);
            IF COALESCE(NULLIF(v_p->>'committedCapital', '')::numeric, 0) < 0 THEN
                RAISE EXCEPTION 'Committed capital cannot be negative.' USING ERRCODE = 'P0001';
            END IF;
            INSERT INTO genericpartnerprojectparticipants (farmid, genericprojectid, genericpartnerid, role,
                committedcapital, commitmentdate, status, notes, createdby)
            VALUES (p_farmid, p_projectid, (v_p->>'partnerId')::int, NULLIF(btrim(v_p->>'role'), ''),
                COALESCE(NULLIF(v_p->>'committedCapital', '')::numeric, 0), NULLIF(v_p->>'commitmentDate', '')::date,
                COALESCE(NULLIF(v_p->>'status', ''), 'Active'), NULLIF(btrim(v_p->>'notes'), ''), p_by)
            ON CONFLICT (genericprojectid, genericpartnerid) DO UPDATE SET
                role = EXCLUDED.role, committedcapital = EXCLUDED.committedcapital,
                commitmentdate = EXCLUDED.commitmentdate, status = EXCLUDED.status, notes = EXCLUDED.notes,
                updatedby = p_by, updatedat = (now() at time zone 'utc');
        END LOOP;
    END IF;

    PERFORM fngenericpartner_audit(p_farmid, 'ProjectParticipationChanged', 'Project', p_projectid, NULL, p_projectid,
        v_old, spgenericpartner_project(p_farmid, p_projectid) - 'agreements' - 'currentAgreementId', p_data->>'reason', p_by);
END
$f$;

-- Project partnership set-up (financial figures come from the 546/547 readers).
CREATE OR REPLACE FUNCTION public.spgenericpartner_project(p_farmid text, p_projectid integer)
 RETURNS jsonb LANGUAGE sql STABLE AS $f$
    SELECT jsonb_build_object(
        'projectId', p_projectid,
        'mode', fngenericpartner_projectmode(p_farmid, p_projectid),
        'notes', (SELECT notes FROM genericpartnerprojectsettings WHERE genericprojectid = p_projectid AND farmid = p_farmid),
        'participants', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'partnerId', pp.genericpartnerid, 'partnerName', p.name, 'partnerCode', p.partnercode,
                'role', pp.role, 'committedCapital', pp.committedcapital, 'commitmentDate', pp.commitmentdate,
                'status', pp.status, 'notes', pp.notes) ORDER BY p.partnercode)
            FROM genericpartnerprojectparticipants pp JOIN genericpartners p ON p.genericpartnerid = pp.genericpartnerid
            WHERE pp.farmid = p_farmid AND pp.genericprojectid = p_projectid), '[]'::jsonb),
        'currentAgreementId', fngenericpartner_agreementon(p_farmid, p_projectid, (now() at time zone 'utc')::date),
        'agreements', spgenericpartner_agreements(p_farmid, 'Project', p_projectid));
$f$;

COMMIT;
