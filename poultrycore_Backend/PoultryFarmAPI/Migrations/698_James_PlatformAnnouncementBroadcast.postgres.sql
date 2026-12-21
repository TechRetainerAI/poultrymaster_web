-- =============================================================================
-- 698  Platform-wide announcement broadcaster.
--
-- Announcements already support a platform-wide audience (orgowneruserid IS NULL
-- shows to EVERY user of EVERY org — see spannouncement_listforuser), but the
-- management + delete functions filtered with `orgowneruserid = p_orgowneruserid`,
-- which never matches NULL. So a platform admin could create a platform-wide
-- announcement but could not list or delete it.
--
-- Fix: compare with IS NOT DISTINCT FROM — identical to `=` for a real org id,
-- and TRUE for NULL = NULL, so the same functions now also manage the
-- platform-wide (NULL org) announcements. Signatures/return types unchanged, so
-- CREATE OR REPLACE is safe (no drop). Idempotent.
-- =============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.spannouncement_listmanage(p_orgowneruserid text)
 RETURNS TABLE(announcementid integer, orgowneruserid text, title text, message text, type text, priority integer, audiencerole text, targetfarmid text, startdate timestamp without time zone, enddate timestamp without time zone, isdismissible boolean, requiresack boolean, actionlabel text, actionurl text, createdby text, createdat timestamp without time zone, readat timestamp without time zone, dismissedat timestamp without time zone, acknowledgedat timestamp without time zone)
 LANGUAGE plpgsql
AS $function$
BEGIN
    RETURN QUERY
    SELECT a.announcementid, a.orgowneruserid::text, a.title::text, a.message::text, a.type::text, a.priority,
           a.audiencerole::text, a.targetfarmid::text, a.startdate, a.enddate, a.isdismissible,
           a.requiresack, a.actionlabel::text, a.actionurl::text, a.createdby::text, a.createdat,
           NULL::timestamp AS readat, NULL::timestamp AS dismissedat, NULL::timestamp AS acknowledgedat
    FROM   announcements a
    WHERE  a.isdeleted = FALSE AND a.orgowneruserid IS NOT DISTINCT FROM p_orgowneruserid
    ORDER  BY a.createdat DESC;
END;
$function$;

CREATE OR REPLACE FUNCTION public.spannouncement_delete(p_announcementid integer, p_orgowneruserid text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
    UPDATE announcements a SET isdeleted = TRUE
    WHERE a.announcementid = p_announcementid AND a.orgowneruserid IS NOT DISTINCT FROM p_orgowneruserid;
END;
$function$;

COMMIT;
