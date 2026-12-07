-- =============================================================================
-- 589_Winchester_GenericCurrencyChangeAllowed.postgres.sql
--
-- The user's decision (7 Dec), after testing 587: a Generic company's currency
-- must be pickable at any time, the way Poultry's is. 587 refused a base
-- currency change once the company had financial records.
--
-- Now the change is ALLOWED and RECORDED instead of refused:
--   * amounts are never converted: they keep their numbers, now read in the
--     new currency (the Setup page warns about this before saving);
--   * the history row (BaseCurrencyChange) carries which records existed, so
--     anyone can see later that the books were relabelled with data in them.
-- All other 587 rules stay: three-letter ISO code, no metals/test/fund codes,
-- no retired GHC, GHC -> GHS is a label correction.
--
-- HOW: the live definition of spgenericregional_save is read and only the
-- refusal is swapped for a note, so nothing else in the function changes.
-- Running it twice is a no-op.
-- =============================================================================

DO $patch$
DECLARE
    v_oid oid;
    v_def text;
    v_new text;
BEGIN
    SELECT p.oid INTO v_oid
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'spgenericregional_save';
    IF v_oid IS NULL THEN
        RAISE EXCEPTION 'spgenericregional_save not found: apply 587 first.';
    END IF;

    v_def := pg_get_functiondef(v_oid);
    v_new := regexp_replace(
        v_def,
        'RAISE EXCEPTION ''This company already contains financial records in %[^;]*;',
        'p_note := concat_ws('' · '', NULLIF(trim(p_note), ''''), ''Changed while records existed (amounts not converted): '' || v_records);',
        'g');
    IF v_new <> v_def THEN
        EXECUTE v_new;
        RAISE NOTICE 'spgenericregional_save: currency change with records now allowed and noted.';
    END IF;
END
$patch$;
