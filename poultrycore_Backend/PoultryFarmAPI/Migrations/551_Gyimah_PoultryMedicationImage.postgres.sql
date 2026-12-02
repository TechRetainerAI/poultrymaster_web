-- =============================================================================
-- 551_Gyimah_PoultryMedicationImage.postgres.sql
--
-- A picture of a medicine (the box / bottle / label), uploaded when the
-- medicine is added on /poultry-medications -- the same idea as the Generic
-- product image (genericproducts.imageurl): a data URL in a text column,
-- JPG / PNG / WebP up to 2 MB, checked here as well as in the browser.
--
-- Stored on poultrymedicationproductsettings with the medicine's other label
-- facts (manufacturer, strength, ...). Its own setter, so saving product
-- details never clears the picture and vice versa. Read by its own function,
-- so the stock reader (sppoultrymedication_stock) is not changed.
-- Idempotent.
-- =============================================================================

BEGIN;

ALTER TABLE poultrymedicationproductsettings ADD COLUMN IF NOT EXISTS imageurl text NULL;

DO $c$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ck_poultrymedsettings_image') THEN
        ALTER TABLE poultrymedicationproductsettings ADD CONSTRAINT ck_poultrymedsettings_image CHECK (
            imageurl IS NULL
            OR (imageurl ~ '^data:image/(jpeg|png|webp);base64,' AND length(imageurl) <= 2900000));   -- ~2 MB file as base64
    END IF;
END
$c$;

-- Set or clear (p_imageurl NULL / '') a medicine's picture.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_setimage(p_farmid text, p_itemid integer, p_imageurl text, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_img text := NULLIF(btrim(p_imageurl), '');
BEGIN
    IF NOT EXISTS (SELECT 1 FROM poultryrawmaterialitems i
                   WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid
                     AND public.fnpoultry_ishealthstockcategory(i.category)) THEN
        RAISE EXCEPTION 'Medicine product not found for this company.' USING ERRCODE = 'P0001';
    END IF;
    IF v_img IS NOT NULL AND v_img !~ '^data:image/(jpeg|png|webp);base64,' THEN
        RAISE EXCEPTION 'The picture must be a JPG, PNG or WebP image.' USING ERRCODE = 'P0001';
    END IF;
    IF v_img IS NOT NULL AND length(v_img) > 2900000 THEN
        RAISE EXCEPTION 'The picture is larger than 2 MB.' USING ERRCODE = 'P0001';
    END IF;
    INSERT INTO poultrymedicationproductsettings AS t (farmid, poultryrawmaterialitemid, imageurl, updatedby, updatedatutc)
    VALUES (p_farmid, p_itemid, v_img, p_by, now())
    ON CONFLICT (farmid, poultryrawmaterialitemid) DO UPDATE
    SET imageurl = EXCLUDED.imageurl, updatedby = EXCLUDED.updatedby, updatedatutc = now();
END
$f$;

-- Pictures of this company's medicines (only those that have one).
CREATE OR REPLACE FUNCTION public.sppoultrymedication_images(p_farmid text)
 RETURNS TABLE(itemid integer, imageurl text) LANGUAGE sql STABLE AS $f$
    SELECT s.poultryrawmaterialitemid, s.imageurl
    FROM poultrymedicationproductsettings s
    JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = s.poultryrawmaterialitemid AND i.farmid = s.farmid
    WHERE s.farmid = p_farmid AND s.imageurl IS NOT NULL;
$f$;

COMMIT;
