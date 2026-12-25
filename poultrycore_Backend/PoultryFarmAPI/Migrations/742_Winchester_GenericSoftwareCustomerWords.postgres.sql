-- 742 (winchester): the software company module says "customer", never "client", like the rest of the app.
--
-- Only words people read change: the messages, history lines and default checklist of our own functions from
-- 735-739. No table, column, function name, JSON key or stored row changes. A lone quoted word ('client',
-- 'clients', 'Client') is an internal key the site relies on, so it stays, and so does the lock name
-- 'genericsoftware-client:'.
--
-- It rewrites the functions as they are now, so it can run again safely. If 735-739 are ever run again, run this
-- after them.

DO $$
DECLARE
    f   RECORD;
    src TEXT;
BEGIN
    FOR f IN
        SELECT p.oid, pg_get_functiondef(p.oid) AS def
        FROM pg_proc p
        WHERE p.pronamespace = current_schema()::regnamespace AND p.prokind = 'f' AND p.proname ~ '^(sp|fn)genericsoftware_'
          AND p.prosrc ~ '\m[Cc]lients?\M'
    LOOP
        -- 1: the word inside a sentence. 2: the first word of a sentence, so right after the opening quote.
        src := regexp_replace(f.def, '(?<![''-])\mclient(s?)\M', 'customer\1', 'g');
        src := regexp_replace(src,   '(?<![''-])\mClient(s?)\M', 'Customer\1', 'g');
        src := regexp_replace(src,   '(?<='')Client(s?)\M(?!'')', 'Customer\1', 'g');
        -- 3: "That client was not found" is built from the key.
        src := replace(src, 'was not found in this company.'', p_kind USING', 'was not found in this company.'', replace(p_kind, ''client'', ''customer'') USING');
        IF src IS DISTINCT FROM f.def THEN EXECUTE src; END IF;
    END LOOP;
END;
$$;
