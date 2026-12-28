-- 743_Gyimah_CompanyLogo
--
-- One logo per company, printed on its receipts and invoices. Every company type.
--
-- The picture itself is kept here (a PNG or JPEG data URL), not as an uploaded
-- file: it survives redeploys, and it is ready the moment a print window opens.
-- The web app shrinks it to at most 600 x 300 px before sending it.
--
-- Its own table, not a column on farms: farms is read on nearly every request
-- and must not carry a picture around.
--
-- Purely additive: one table and three functions. Nothing existing changes.

CREATE TABLE IF NOT EXISTS public.companylogos (
    farmid    character varying(450) PRIMARY KEY,
    imageurl  text NOT NULL,
    updatedat timestamp without time zone NOT NULL DEFAULT (now() at time zone 'utc'),
    updatedby character varying(450),
    CONSTRAINT ck_companylogos_imageurl
        CHECK (imageurl ~ '^data:image/(png|jpeg);base64,' AND length(imageurl) <= 700000)
);

COMMENT ON TABLE public.companylogos IS
    '743: the logo printed on a company''s receipts and invoices. No row = no logo.';

-- Read. No logo answers no rows.
CREATE OR REPLACE FUNCTION public.spcompany_logo(p_farmid text)
RETURNS TABLE(imageurl text)
LANGUAGE sql STABLE
AS $function$
    SELECT l.imageurl FROM companylogos l WHERE lower(l.farmid) = lower(p_farmid) LIMIT 1;
$function$;

-- Add or replace.
CREATE OR REPLACE FUNCTION public.spcompany_setlogo(p_farmid text, p_imageurl text, p_updatedby text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
AS $function$
DECLARE
    v_farmid text;
BEGIN
    -- The id as farms spells it, so one company can never have two rows.
    SELECT f.farmid INTO v_farmid FROM farms f
     WHERE lower(f.farmid) = lower(p_farmid) AND NOT COALESCE(f.isdeleted, false) LIMIT 1;
    IF v_farmid IS NULL THEN
        RAISE EXCEPTION 'Company not found.';
    END IF;

    INSERT INTO companylogos AS l (farmid, imageurl, updatedby)
    VALUES (v_farmid, p_imageurl, p_updatedby)
    ON CONFLICT (farmid) DO UPDATE
        SET imageurl = EXCLUDED.imageurl, updatedby = EXCLUDED.updatedby,
            updatedat = (now() at time zone 'utc');
END
$function$;

CREATE OR REPLACE FUNCTION public.spcompany_removelogo(p_farmid text)
RETURNS void
LANGUAGE sql
AS $function$
    DELETE FROM companylogos l WHERE lower(l.farmid) = lower(p_farmid);
$function$;

DO $grants$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'poultryapp') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON public.companylogos TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spcompany_logo(text)                TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spcompany_setlogo(text, text, text) TO poultryapp;
        GRANT EXECUTE ON FUNCTION public.spcompany_removelogo(text)          TO poultryapp;
    END IF;
END
$grants$;
