-- =============================================================================
-- 637_Gyimah_SessionManagement.postgres.sql
--
-- Real sign-in sessions, enforced by the server.
--
-- Before this, a sign-in was a 7-day JWT plus one refresh token stored in
-- plain text on aspnetusers (one slot per person, so a second device replaced
-- the first). iamsessions held rows the Farm API inferred from (user, browser,
-- IP); nothing read them back, so ending a session there changed nothing.
--
-- Now every sign-in creates an iamsessions row whose id travels in the JWT
-- (claim "vcsid"). Both APIs ask fnsession_state() about that session (cached
-- for a few seconds) on every authenticated request:
--
--   ok            carry on
--   idle          no deliberate activity for the session's idle limit
--   expired       older than the organisation's maximum session length
--   revoked       signed out, signed out everywhere, password changed,
--                 refresh token reused, or the session is unknown
--   no_access     a staff member with no company they can open now
--   company_ended the request's company has suspended / terminated them
--
-- Idle time moves ONLY through spsession_activity(), which the browser calls
-- for real keyboard / mouse / touch input. Background polling, dashboard
-- refreshes and token refreshes never extend a session.
--
-- Refresh tokens: one per session, stored as a SHA-256 hash, rotated on every
-- use. The previous token stays usable for 60 seconds (a response lost on a
-- flaky connection); presented later than that it is treated as stolen and
-- the session ends.
--
-- Tokens issued before this release have no vcsid. They keep working until
-- they expire (the user decided nobody is signed out by the release); the
-- existing tokensvalidfrom watermark and the company checks still apply.
--
-- Safe to re-run.
-- =============================================================================

BEGIN;

ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS client               varchar(20);
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS lastactivityat       timestamp;
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS idleminutes          integer NOT NULL DEFAULT 0;
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS maxhours             integer NOT NULL DEFAULT 0;
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS refreshtokenhash     varchar(100);
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS prevrefreshtokenhash varchar(100);
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS refreshrotatedat     timestamp;
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS refreshexpiresat     timestamp;
ALTER TABLE iamsessions ADD COLUMN IF NOT EXISTS endedreason          varchar(40);

CREATE UNIQUE INDEX IF NOT EXISTS ux_iamsessions_refresh
    ON iamsessions (refreshtokenhash) WHERE refreshtokenhash IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_iamsessions_prevrefresh
    ON iamsessions (prevrefreshtokenhash) WHERE prevrefreshtokenhash IS NOT NULL;

-- Security events carry an outcome and where they came from.
ALTER TABLE iamaccessaudit ADD COLUMN IF NOT EXISTS outcome   varchar(20);
ALTER TABLE iamaccessaudit ADD COLUMN IF NOT EXISTS ipaddress varchar(64);
ALTER TABLE iamaccessaudit ADD COLUMN IF NOT EXISTS sessionid varchar(100);

-- The audit trail is append-only.
CREATE OR REPLACE FUNCTION triamaccessaudit_appendonly_fn()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
    RAISE EXCEPTION 'The access audit trail cannot be changed or deleted.' USING ERRCODE = '42501';
END
$$;
DROP TRIGGER IF EXISTS triamaccessaudit_appendonly ON iamaccessaudit;
CREATE TRIGGER triamaccessaudit_appendonly
    BEFORE UPDATE OR DELETE ON iamaccessaudit
    FOR EACH ROW EXECUTE FUNCTION triamaccessaudit_appendonly_fn();

-- One place to write a security event.
CREATE OR REPLACE FUNCTION spsecurity_event(
    p_entity text, p_operation text, p_subjectid text, p_actorid text,
    p_farmid text DEFAULT NULL, p_detail text DEFAULT NULL, p_outcome text DEFAULT 'success',
    p_ipaddress text DEFAULT NULL, p_sessionid text DEFAULT NULL)
RETURNS void
LANGUAGE sql
AS $$
    INSERT INTO iamaccessaudit (entity, operation, subjectid, actorid, farmid, detail, outcome, ipaddress, sessionid)
    VALUES (left(p_entity, 40), left(p_operation, 10), p_subjectid, p_actorid, p_farmid,
            left(p_detail, 400), left(p_outcome, 20), left(p_ipaddress, 64), left(p_sessionid, 100));
$$;

-- The idle limit for a new session: the platform's, shortened (never
-- lengthened) by the organisation's own policy.
CREATE OR REPLACE FUNCTION fnsession_policy(p_userid text, p_platformidleminutes integer)
RETURNS TABLE(idleminutes integer, maxhours integer)
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
    v_org  text := fniam_orgowner(p_userid);
    v_idle integer := 0;
    v_max  integer := 0;
BEGIN
    IF to_regclass('public.iampolicies') IS NOT NULL THEN
        SELECT COALESCE(p.sessionidleminutes, 0), COALESCE(p.sessionmaxhours, 0) INTO v_idle, v_max
        FROM iampolicies p WHERE p.owneruserid = v_org;
    END IF;
    v_idle := COALESCE(v_idle, 0);
    v_max  := COALESCE(v_max, 0);
    IF COALESCE(p_platformidleminutes, 0) <= 0 THEN
        RETURN QUERY SELECT 0, v_max;      -- no idle limit for this client (the mobile app)
    ELSIF v_idle > 0 AND v_idle < p_platformidleminutes THEN
        RETURN QUERY SELECT v_idle, v_max;
    ELSE
        RETURN QUERY SELECT p_platformidleminutes, v_max;
    END IF;
END
$$;

CREATE OR REPLACE FUNCTION spsession_start(
    p_sessionid text, p_userid text, p_farmid text, p_client text,
    p_ipaddress text, p_useragent text, p_device text,
    p_refreshhash text, p_refreshexpiresat timestamp, p_platformidleminutes integer)
RETURNS TABLE(idleminutes integer, maxhours integer)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now  timestamp := (now() at time zone 'utc');
    v_idle integer;
    v_max  integer;
BEGIN
    SELECT p.idleminutes, p.maxhours INTO v_idle, v_max FROM fnsession_policy(p_userid, p_platformidleminutes) p;

    INSERT INTO iamsessions (sessionid, userid, farmid, ipaddress, useragent, device, createdat, lastseenat,
                             client, lastactivityat, idleminutes, maxhours, refreshtokenhash, refreshexpiresat)
    VALUES (p_sessionid, p_userid, NULLIF(p_farmid, ''), left(p_ipaddress, 64), left(p_useragent, 400), left(p_device, 120),
            v_now, v_now, left(p_client, 20), v_now, v_idle, v_max, p_refreshhash, p_refreshexpiresat);

    PERFORM spsecurity_event('Session', 'Login', p_userid, p_userid, NULLIF(p_farmid, ''),
                             'Signed in on ' || COALESCE(NULLIF(p_device, ''), 'a device'), 'success', p_ipaddress, p_sessionid);

    RETURN QUERY SELECT v_idle, v_max;
END
$$;

-- The state of one session for one request. Ends the session (idle /
-- expired / revoked by watermark) as a side effect, so the reason is kept.
-- p_sessionid NULL = a token from before 637: only the watermark and the
-- company checks apply.
CREATE OR REPLACE FUNCTION fnsession_state(
    p_sessionid text, p_userid text, p_issuedat timestamp, p_farmid text DEFAULT NULL)
RETURNS TABLE(state text, membership text, idleminutes integer, lastactivityat timestamp,
              idleexpiresat timestamp, hardexpiresat timestamp)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now  timestamp := (now() at time zone 'utc');
    v_s    iamsessions%ROWTYPE;
    v_tvf  timestamp;
    v_mem  text;
    v_idleexp timestamp;
    v_hardexp timestamp;
BEGIN
    IF p_userid IS NULL THEN
        RETURN QUERY SELECT 'revoked'::text, NULL::text, 0, NULL::timestamp, NULL::timestamp, NULL::timestamp;
        RETURN;
    END IF;

    IF to_regclass('public.iamusersecurity') IS NOT NULL THEN
        SELECT s.tokensvalidfrom INTO v_tvf FROM iamusersecurity s WHERE s.userid = p_userid;
    END IF;

    IF p_sessionid IS NOT NULL THEN
        SELECT * INTO v_s FROM iamsessions s WHERE s.sessionid = p_sessionid;
        IF NOT FOUND OR v_s.userid IS DISTINCT FROM p_userid THEN
            RETURN QUERY SELECT 'revoked'::text, NULL::text, 0, NULL::timestamp, NULL::timestamp, NULL::timestamp;
            RETURN;
        END IF;

        IF v_s.revokedat IS NULL AND v_tvf IS NOT NULL AND v_tvf > v_s.createdat THEN
            UPDATE iamsessions SET revokedat = v_now, endedreason = COALESCE(endedreason, 'signed_out_everywhere')
            WHERE sessionid = p_sessionid AND revokedat IS NULL;
            v_s.revokedat := v_now;
            v_s.endedreason := COALESCE(v_s.endedreason, 'signed_out_everywhere');
        END IF;

        IF v_s.idleminutes > 0 THEN
            v_idleexp := COALESCE(v_s.lastactivityat, v_s.createdat) + make_interval(mins => v_s.idleminutes);
        END IF;
        IF v_s.maxhours > 0 THEN
            v_hardexp := v_s.createdat + make_interval(hours => v_s.maxhours);
        END IF;

        IF v_s.revokedat IS NULL AND v_idleexp IS NOT NULL AND v_idleexp <= v_now THEN
            UPDATE iamsessions SET revokedat = v_now, endedreason = 'idle' WHERE sessionid = p_sessionid AND revokedat IS NULL;
            PERFORM spsecurity_event('Session', 'Idle', p_userid, 'system', v_s.farmid,
                                     'Signed out after ' || v_s.idleminutes || ' minutes without activity', 'success', NULL, p_sessionid);
            v_s.revokedat := v_now;
            v_s.endedreason := 'idle';
        END IF;
        IF v_s.revokedat IS NULL AND v_hardexp IS NOT NULL AND v_hardexp <= v_now THEN
            UPDATE iamsessions SET revokedat = v_now, endedreason = 'expired' WHERE sessionid = p_sessionid AND revokedat IS NULL;
            PERFORM spsecurity_event('Session', 'Expire', p_userid, 'system', v_s.farmid,
                                     'Session reached its maximum length', 'success', NULL, p_sessionid);
            v_s.revokedat := v_now;
            v_s.endedreason := 'expired';
        END IF;

        IF v_s.revokedat IS NOT NULL THEN
            RETURN QUERY SELECT CASE WHEN v_s.endedreason IN ('idle', 'expired') THEN v_s.endedreason::text ELSE 'revoked'::text END,
                                NULL::text, v_s.idleminutes, v_s.lastactivityat, v_idleexp, v_hardexp;
            RETURN;
        END IF;
    ELSIF v_tvf IS NOT NULL AND (p_issuedat IS NULL OR p_issuedat < v_tvf) THEN
        RETURN QUERY SELECT 'revoked'::text, NULL::text, 0, NULL::timestamp, NULL::timestamp, NULL::timestamp;
        RETURN;
    END IF;

    IF NOT fniam_hasusablemembership(p_userid) THEN
        RETURN QUERY SELECT 'no_access'::text, NULL::text, v_s.idleminutes, v_s.lastactivityat, v_idleexp, v_hardexp;
        RETURN;
    END IF;

    IF p_farmid IS NOT NULL AND p_farmid <> '' THEN
        v_mem := fniam_membership(p_userid, p_farmid);
        IF v_mem IN ('suspended', 'terminated') THEN
            RETURN QUERY SELECT 'company_ended'::text, v_mem, v_s.idleminutes, v_s.lastactivityat, v_idleexp, v_hardexp;
            RETURN;
        END IF;
    END IF;

    RETURN QUERY SELECT 'ok'::text, v_mem, COALESCE(v_s.idleminutes, 0), v_s.lastactivityat, v_idleexp, v_hardexp;
END
$$;

-- Deliberate activity: moves the idle clock, but only for a live session.
CREATE OR REPLACE FUNCTION spsession_activity(p_sessionid text, p_userid text)
RETURNS TABLE(state text, idleminutes integer, lastactivityat timestamp, idleexpiresat timestamp, hardexpiresat timestamp)
LANGUAGE plpgsql
AS $$
DECLARE
    v_state text;
BEGIN
    SELECT s.state INTO v_state FROM fnsession_state(p_sessionid, p_userid, NULL, NULL) s;
    IF v_state = 'ok' THEN
        UPDATE iamsessions SET lastactivityat = (now() at time zone 'utc'), lastseenat = (now() at time zone 'utc')
        WHERE sessionid = p_sessionid;
    END IF;
    RETURN QUERY SELECT s.state, s.idleminutes, s.lastactivityat, s.idleexpiresat, s.hardexpiresat
                 FROM fnsession_state(p_sessionid, p_userid, NULL, NULL) s;
END
$$;

-- Swap a refresh token for a new one. Returns the session it belongs to and
-- its state; the caller issues new tokens only when state = 'ok'.
CREATE OR REPLACE FUNCTION spsession_refresh(p_refreshhash text, p_newhash text, p_newexpiresat timestamp)
RETURNS TABLE(sessionid text, userid text, state text)
LANGUAGE plpgsql
AS $$
DECLARE
    v_now timestamp := (now() at time zone 'utc');
    v_s   iamsessions%ROWTYPE;
    v_state text;
BEGIN
    SELECT * INTO v_s FROM iamsessions s WHERE s.refreshtokenhash = p_refreshhash FOR UPDATE;
    IF NOT FOUND THEN
        SELECT * INTO v_s FROM iamsessions s WHERE s.prevrefreshtokenhash = p_refreshhash FOR UPDATE;
        IF NOT FOUND THEN
            RETURN;  -- not ours (or a token from before 637): caller tries the legacy path
        END IF;
        IF v_s.refreshrotatedat IS NULL OR v_s.refreshrotatedat < v_now - interval '60 seconds' THEN
            -- An old token used again long after it was replaced: assume it leaked.
            UPDATE iamsessions SET revokedat = COALESCE(revokedat, v_now), endedreason = COALESCE(endedreason, 'refresh_reuse')
            WHERE iamsessions.sessionid = v_s.sessionid;
            PERFORM spsecurity_event('Session', 'Revoke', v_s.userid, 'system', v_s.farmid,
                                     'An old sign-in token was reused, so the session was ended', 'blocked', NULL, v_s.sessionid);
            RETURN QUERY SELECT v_s.sessionid::text, v_s.userid::text, 'revoked'::text;
            RETURN;
        END IF;
    END IF;

    IF v_s.refreshexpiresat IS NOT NULL AND v_s.refreshexpiresat <= v_now THEN
        UPDATE iamsessions SET revokedat = COALESCE(revokedat, v_now), endedreason = COALESCE(endedreason, 'expired')
        WHERE iamsessions.sessionid = v_s.sessionid;
        RETURN QUERY SELECT v_s.sessionid::text, v_s.userid::text, 'expired'::text;
        RETURN;
    END IF;

    SELECT st.state INTO v_state FROM fnsession_state(v_s.sessionid, v_s.userid, NULL, NULL) st;
    IF v_state = 'ok' THEN
        UPDATE iamsessions
        SET    prevrefreshtokenhash = refreshtokenhash,
               refreshtokenhash     = p_newhash,
               refreshrotatedat     = v_now,
               refreshexpiresat     = COALESCE(p_newexpiresat, refreshexpiresat),
               lastseenat           = v_now
        WHERE  iamsessions.sessionid = v_s.sessionid;
    END IF;

    RETURN QUERY SELECT v_s.sessionid::text, v_s.userid::text, v_state;
END
$$;

-- Company switch keeps the same session and moves its company.
CREATE OR REPLACE FUNCTION spsession_rotate(p_sessionid text, p_userid text, p_farmid text,
                                            p_newhash text, p_newexpiresat timestamp)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    v_state text;
BEGIN
    SELECT s.state INTO v_state FROM fnsession_state(p_sessionid, p_userid, NULL, NULL) s;
    IF v_state = 'ok' THEN
        UPDATE iamsessions
        SET    prevrefreshtokenhash = refreshtokenhash, refreshtokenhash = p_newhash,
               refreshrotatedat = (now() at time zone 'utc'), refreshexpiresat = p_newexpiresat,
               farmid = COALESCE(NULLIF(p_farmid, ''), farmid)
        WHERE  sessionid = p_sessionid;
    END IF;
    RETURN v_state;
END
$$;

CREATE OR REPLACE FUNCTION spsession_end(p_sessionid text, p_userid text, p_reason text, p_actorid text DEFAULT NULL,
                                         p_ipaddress text DEFAULT NULL)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
    v_farm text;
BEGIN
    UPDATE iamsessions
    SET    revokedat = (now() at time zone 'utc'), revokedby = COALESCE(p_actorid, p_userid),
           endedreason = left(p_reason, 40), refreshtokenhash = NULL, prevrefreshtokenhash = NULL
    WHERE  sessionid = p_sessionid AND userid = p_userid AND revokedat IS NULL
    RETURNING farmid INTO v_farm;
    IF NOT FOUND THEN RETURN FALSE; END IF;
    PERFORM spsecurity_event('Session', CASE p_reason WHEN 'logout' THEN 'Logout' WHEN 'idle' THEN 'Idle' ELSE 'Revoke' END,
                             p_userid, COALESCE(p_actorid, p_userid), v_farm,
                             CASE p_reason WHEN 'logout' THEN 'Signed out'
                                           WHEN 'idle' THEN 'Signed out after a period without activity'
                                           ELSE 'Session ended (' || p_reason || ')' END,
                             'success', p_ipaddress, p_sessionid);
    RETURN TRUE;
END
$$;

-- "Sign out everywhere" (507 / 203) also clears refresh tokens on session rows.
CREATE OR REPLACE FUNCTION spiam_revokeallsessions(p_userid text, p_revokedby text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
    v_now timestamp := (now() at time zone 'utc');
    v_n   integer;
BEGIN
    UPDATE iamsessions
    SET    revokedat = v_now, revokedby = p_revokedby,
           endedreason = COALESCE(endedreason, 'signed_out_everywhere'),
           refreshtokenhash = NULL, prevrefreshtokenhash = NULL
    WHERE  userid = p_userid AND revokedat IS NULL;
    GET DIAGNOSTICS v_n = ROW_COUNT;

    INSERT INTO iamusersecurity (userid, tokensvalidfrom, updatedat, updatedby)
    VALUES (p_userid, v_now, v_now, p_revokedby)
    ON CONFLICT (userid) DO UPDATE SET tokensvalidfrom = v_now, updatedat = v_now, updatedby = p_revokedby;

    PERFORM spsecurity_event('Session', 'RevokeAll', p_userid, p_revokedby, NULL,
                             'Signed out everywhere (' || v_n || ' session(s))', 'success');
END;
$$;

-- Legacy single refresh token on aspnetusers (before 637): accepted once,
-- then cleared, so the person moves onto a real session.
CREATE OR REPLACE FUNCTION spsession_takelegacyrefresh(p_userid text, p_refreshtoken text)
RETURNS boolean
LANGUAGE plpgsql
AS $$
BEGIN
    UPDATE aspnetusers u
    SET    refreshtoken = NULL
    WHERE  u.id = p_userid AND u.refreshtoken IS NOT NULL AND u.refreshtoken = p_refreshtoken
      AND  (u.refreshtokenexpiry IS NULL OR u.refreshtokenexpiry > (now() at time zone 'utc'));
    RETURN FOUND;
END
$$;

-- Security history for one person, limited to what the caller may see:
-- events at companies of the caller's organisation the caller can open, and
-- company-less events (sign-ins, password changes) only if the caller may
-- manage this person.
CREATE OR REPLACE FUNCTION spsecurity_history(p_calleruserid text, p_userid text, p_limit integer DEFAULT 200)
RETURNS TABLE(occurredat timestamp, entity text, operation text, detail text, outcome text,
              farmid text, farmname text, actorname text)
LANGUAGE sql
STABLE
AS $$
    SELECT a.occurredat, a.entity::text, a.operation::text, a.detail::text, a.outcome::text,
           a.farmid::text, f.name::text,
           COALESCE(NULLIF(trim(COALESCE(u.firstname, '') || ' ' || COALESCE(u.lastname, '')), ''), u.username,
                    CASE WHEN a.actorid = 'system' THEN 'System' END)::text
    FROM   iamaccessaudit a
    LEFT   JOIN farms f ON f.id = a.farmid OR f.farmid = a.farmid
    LEFT   JOIN aspnetusers u ON u.id = a.actorid
    WHERE  a.subjectid = p_userid
      AND  a.entity IN ('Session', 'Recovery', 'Password', 'Employment', 'Membership', 'Login')
      AND (
            (a.farmid IS NOT NULL AND f.owneruserid = fniam_orgowner(p_calleruserid)
             AND (fniam_orgowner(p_calleruserid) = p_calleruserid
                  OR fniam_membership(p_calleruserid, f.id) IN ('owner', 'active')))
         OR (a.farmid IS NULL AND (p_calleruserid = p_userid OR fniam_maymanageemployee(p_calleruserid, p_userid)))
         OR (a.farmid IS NOT NULL AND p_calleruserid = p_userid)
      )
    ORDER BY a.occurredat DESC, a.id DESC
    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 200), 1000))
$$;

COMMIT;
