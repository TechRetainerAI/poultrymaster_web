-- =============================================================================
-- 552_Gyimah_PoultryMedicationImages.postgres.sql
--
-- Up to THREE pictures per medicine (was one, 551). Each picture is a row in
-- poultrymedicationimages with its position 1..3; position 1 is the main
-- picture shown beside the name on Medicine Stock. Same rules as 551: a data
-- URL, JPG / PNG / WebP, at most 2 MB each, only on this company's medicine
-- items.
--
-- The single 551 column is copied into position 1 and then dropped (dev had
-- no picture saved yet; anywhere else, nothing is lost). The 551 functions
-- are replaced: sppoultrymedication_setimages saves the whole set at once.
-- Idempotent.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS poultrymedicationimages (
    poultrymedicationimageid serial PRIMARY KEY,
    farmid                   text      NOT NULL,
    poultryrawmaterialitemid integer   NOT NULL,
    position                 smallint  NOT NULL CHECK (position BETWEEN 1 AND 3),
    imageurl                 text      NOT NULL CHECK (imageurl ~ '^data:image/(jpeg|png|webp);base64,' AND length(imageurl) <= 2900000),
    createdby                text      NULL,
    createdat                timestamptz NOT NULL DEFAULT now(),
    UNIQUE (farmid, poultryrawmaterialitemid, position)
);

-- Carry over a 551 picture, then retire that column.
DO $m$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_name = 'poultrymedicationproductsettings' AND column_name = 'imageurl') THEN
        INSERT INTO poultrymedicationimages (farmid, poultryrawmaterialitemid, position, imageurl, createdby)
        SELECT farmid, poultryrawmaterialitemid, 1, imageurl, updatedby
        FROM poultrymedicationproductsettings WHERE imageurl IS NOT NULL
        ON CONFLICT (farmid, poultryrawmaterialitemid, position) DO NOTHING;
        ALTER TABLE poultrymedicationproductsettings DROP CONSTRAINT IF EXISTS ck_poultrymedsettings_image;
        ALTER TABLE poultrymedicationproductsettings DROP COLUMN imageurl;
    END IF;
END
$m$;

DROP FUNCTION IF EXISTS public.sppoultrymedication_setimage(text, integer, text, text);
DROP FUNCTION IF EXISTS public.sppoultrymedication_images(text);

-- Replace a medicine's pictures with p_images (a JSON array of 0..3 data
-- URLs, in display order). An empty array removes them all.
CREATE OR REPLACE FUNCTION public.sppoultrymedication_setimages(p_farmid text, p_itemid integer, p_images jsonb, p_by text)
 RETURNS void LANGUAGE plpgsql AS $f$
DECLARE v_img text; v_pos int := 0;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM poultryrawmaterialitems i
                   WHERE i.poultryrawmaterialitemid = p_itemid AND i.farmid = p_farmid
                     AND public.fnpoultry_ishealthstockcategory(i.category)) THEN
        RAISE EXCEPTION 'Medicine product not found for this company.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_typeof(COALESCE(p_images, '[]'::jsonb)) <> 'array' THEN
        RAISE EXCEPTION 'Pictures must be sent as a list.' USING ERRCODE = 'P0001';
    END IF;
    IF jsonb_array_length(COALESCE(p_images, '[]'::jsonb)) > 3 THEN
        RAISE EXCEPTION 'A medicine can have at most 3 pictures.' USING ERRCODE = 'P0001';
    END IF;
    -- One save at a time per medicine.
    PERFORM pg_advisory_xact_lock(hashtext('poultrymedimages:' || p_farmid || ':' || p_itemid));
    DELETE FROM poultrymedicationimages WHERE farmid = p_farmid AND poultryrawmaterialitemid = p_itemid;
    FOR v_img IN SELECT NULLIF(btrim(x), '') FROM jsonb_array_elements_text(COALESCE(p_images, '[]'::jsonb)) x LOOP
        CONTINUE WHEN v_img IS NULL;
        IF v_img !~ '^data:image/(jpeg|png|webp);base64,' THEN
            RAISE EXCEPTION 'Each picture must be a JPG, PNG or WebP image.' USING ERRCODE = 'P0001';
        END IF;
        IF length(v_img) > 2900000 THEN
            RAISE EXCEPTION 'Each picture must be 2 MB or smaller.' USING ERRCODE = 'P0001';
        END IF;
        v_pos := v_pos + 1;
        INSERT INTO poultrymedicationimages (farmid, poultryrawmaterialitemid, position, imageurl, createdby)
        VALUES (p_farmid, p_itemid, v_pos, v_img, p_by);
    END LOOP;
END
$f$;

-- Pictures of this company's medicines, in display order (position 1 = main).
CREATE OR REPLACE FUNCTION public.sppoultrymedication_images(p_farmid text)
 RETURNS TABLE(itemid integer, sortorder smallint, imageurl text) LANGUAGE sql STABLE AS $f$
    SELECT m.poultryrawmaterialitemid, m.position, m.imageurl
    FROM poultrymedicationimages m
    JOIN poultryrawmaterialitems i ON i.poultryrawmaterialitemid = m.poultryrawmaterialitemid AND i.farmid = m.farmid
    WHERE m.farmid = p_farmid
    ORDER BY m.poultryrawmaterialitemid, m.position;
$f$;

COMMIT;
