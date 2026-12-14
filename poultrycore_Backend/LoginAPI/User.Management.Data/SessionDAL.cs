using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Npgsql;

namespace User.Management.Data
{
    /// <summary>State of one sign-in session, as fnsession_state (migration 637) reports it.</summary>
    public sealed class SessionState
    {
        /// <summary>ok | idle | expired | revoked | no_access | company_ended</summary>
        public string State { get; init; } = "ok";
        public string? Membership { get; init; }
        public int IdleMinutes { get; init; }
        public DateTime? LastActivityAt { get; init; }
        public DateTime? IdleExpiresAt { get; init; }
        public DateTime? HardExpiresAt { get; init; }

        public bool IsOk => State == "ok";
        public static readonly SessionState Ok = new();
    }

    public sealed class SessionRefreshResult
    {
        public string SessionId { get; init; } = "";
        public string UserId { get; init; } = "";
        public string State { get; init; } = "revoked";
    }

    /// <summary>
    /// Sessions, password recovery and security events (migrations 636-638).
    /// Every method that only matters once those migrations exist treats a
    /// missing function as "not there yet" rather than breaking sign-in.
    /// </summary>
    public class SessionDAL
    {
        private readonly string _connectionString;
        public SessionDAL(string connectionString) => _connectionString = connectionString;

        public static bool IsMissingSchema(PostgresException ex) =>
            ex.SqlState is "42883" /* undefined_function */ or "42P01" /* undefined_table */ or "42703" /* undefined_column */;

        private static object Db(object? v) => v ?? DBNull.Value;

        public async Task<(int IdleMinutes, int MaxHours)> StartAsync(
            string sessionId, string userId, string? farmId, string client, string? ip, string? userAgent,
            string? device, string refreshHash, DateTime refreshExpiresAt, int platformIdleMinutes,
            bool isSignIn = true, string authMethod = "password")
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            // Migration 639 added the last two parameters (records the sign-in in
            // the Activity Log, same transaction). Before 639 the 10-argument
            // shape is the only one, so fall back to it.
            await using var cmd = new NpgsqlCommand(
                @"SELECT * FROM spsession_start(@Sid::text, @User::text, @Farm::text, @Client::text, @Ip::text, @Ua::text,
                                                @Device::text, @Hash::text, @Exp::timestamp, @Idle::int, @IsLogin::boolean, @Method::text)", conn);
            cmd.Parameters.AddWithValue("@IsLogin", isSignIn);
            cmd.Parameters.AddWithValue("@Method", authMethod);
            cmd.Parameters.AddWithValue("@Sid", sessionId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", Db(farmId));
            cmd.Parameters.AddWithValue("@Client", client);
            cmd.Parameters.AddWithValue("@Ip", Db(ip));
            cmd.Parameters.AddWithValue("@Ua", Db(userAgent));
            cmd.Parameters.AddWithValue("@Device", Db(device));
            cmd.Parameters.AddWithValue("@Hash", refreshHash);
            cmd.Parameters.AddWithValue("@Exp", DateTime.SpecifyKind(refreshExpiresAt, DateTimeKind.Unspecified));
            cmd.Parameters.AddWithValue("@Idle", platformIdleMinutes);
            await conn.OpenAsync();
            try
            {
                await using var r = await cmd.ExecuteReaderAsync();
                if (await r.ReadAsync()) return (r.GetInt32(0), r.GetInt32(1));
                return (platformIdleMinutes, 0);
            }
            catch (PostgresException ex) when (ex.SqlState == "42883")
            {
                // 637 without 639: start the session the old way.
                await using var old = new NpgsqlCommand(
                    @"SELECT * FROM spsession_start(@Sid::text, @User::text, @Farm::text, @Client::text, @Ip::text, @Ua::text,
                                                    @Device::text, @Hash::text, @Exp::timestamp, @Idle::int)", conn);
                foreach (NpgsqlParameter p in cmd.Parameters)
                    if (p.ParameterName is not ("@IsLogin" or "IsLogin" or "@Method" or "Method"))
                        old.Parameters.AddWithValue(p.ParameterName, p.Value ?? DBNull.Value);
                await using var r = await old.ExecuteReaderAsync();
                if (await r.ReadAsync()) return (r.GetInt32(0), r.GetInt32(1));
                return (platformIdleMinutes, 0);
            }
        }

        /// <summary>ok | already | expired | invalid for a login-alert confirmation token hash (639).</summary>
        public async Task<(string Result, string? Email, string? Organization)> ConfirmLoginAlertRecipientAsync(string tokenHash)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT * FROM sploginalerts_confirm(@H::text)", conn);
            cmd.Parameters.AddWithValue("@H", tokenHash);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return ("invalid", null, null);
            return (r.GetString(0), r.IsDBNull(1) ? null : r.GetString(1), r.IsDBNull(2) ? null : r.GetString(2));
        }

        /// <summary>
        /// A refused sign-in for an account that exists, in the Activity Log
        /// (migration 639). Best effort; never emailed; never the password.
        /// </summary>
        public async Task TryRecordLoginFailureAsync(string userId, string reason, string? ip, string? userAgent)
        {
            try
            {
                await using var conn = new NpgsqlConnection(_connectionString);
                await using var cmd = new NpgsqlCommand(
                    "SELECT splogin_record_failure(@User::text, @Reason::text, @Ip::text, @Ua::text)", conn);
                cmd.Parameters.AddWithValue("@User", userId);
                cmd.Parameters.AddWithValue("@Reason", reason);
                cmd.Parameters.AddWithValue("@Ip", Db(ip));
                cmd.Parameters.AddWithValue("@Ua", Db(userAgent));
                await conn.OpenAsync();
                await cmd.ExecuteNonQueryAsync();
            }
            catch
            {
                // The refusal has already been decided; the log row is best effort.
            }
        }

        public async Task<SessionState> GetStateAsync(string? sessionId, string userId, DateTime? issuedAtUtc, string? farmId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM fnsession_state(@Sid::text, @User::text, @Iat::timestamp, @Farm::text)", conn);
            cmd.Parameters.AddWithValue("@Sid", Db(sessionId));
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Iat", issuedAtUtc is { } i ? DateTime.SpecifyKind(i, DateTimeKind.Unspecified) : DBNull.Value);
            cmd.Parameters.AddWithValue("@Farm", Db(string.IsNullOrWhiteSpace(farmId) ? null : farmId));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            return await r.ReadAsync() ? ReadState(r) : SessionState.Ok;
        }

        public async Task<SessionState> RecordActivityAsync(string sessionId, string userId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spsession_activity(@Sid::text, @User::text)", conn);
            cmd.Parameters.AddWithValue("@Sid", sessionId);
            cmd.Parameters.AddWithValue("@User", userId);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return new SessionState { State = "revoked" };
            return new SessionState
            {
                State = r.GetString(0),
                IdleMinutes = r.IsDBNull(1) ? 0 : r.GetInt32(1),
                LastActivityAt = r.IsDBNull(2) ? null : Utc(r.GetDateTime(2)),
                IdleExpiresAt = r.IsDBNull(3) ? null : Utc(r.GetDateTime(3)),
                HardExpiresAt = r.IsDBNull(4) ? null : Utc(r.GetDateTime(4)),
            };
        }

        /// <summary>Null when the token is not a session refresh token (try the legacy path).</summary>
        public async Task<SessionRefreshResult?> RefreshAsync(string refreshHash, string newHash, DateTime newExpiresAt)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spsession_refresh(@H::text, @N::text, @E::timestamp)", conn);
            cmd.Parameters.AddWithValue("@H", refreshHash);
            cmd.Parameters.AddWithValue("@N", newHash);
            cmd.Parameters.AddWithValue("@E", DateTime.SpecifyKind(newExpiresAt, DateTimeKind.Unspecified));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;
            return new SessionRefreshResult { SessionId = r.GetString(0), UserId = r.GetString(1), State = r.IsDBNull(2) ? "revoked" : r.GetString(2) };
        }

        public async Task<string> RotateAsync(string sessionId, string userId, string? farmId, string newHash, DateTime newExpiresAt)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT spsession_rotate(@Sid::text, @User::text, @Farm::text, @N::text, @E::timestamp)", conn);
            cmd.Parameters.AddWithValue("@Sid", sessionId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", Db(farmId));
            cmd.Parameters.AddWithValue("@N", newHash);
            cmd.Parameters.AddWithValue("@E", DateTime.SpecifyKind(newExpiresAt, DateTimeKind.Unspecified));
            await conn.OpenAsync();
            return (await cmd.ExecuteScalarAsync())?.ToString() ?? "revoked";
        }

        public async Task<bool> EndAsync(string sessionId, string userId, string reason, string? actorId, string? ip)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT spsession_end(@Sid::text, @User::text, @Reason::text, @Actor::text, @Ip::text)", conn);
            cmd.Parameters.AddWithValue("@Sid", sessionId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Reason", reason);
            cmd.Parameters.AddWithValue("@Actor", Db(actorId));
            cmd.Parameters.AddWithValue("@Ip", Db(ip));
            await conn.OpenAsync();
            return await cmd.ExecuteScalarAsync() is bool b && b;
        }

        /// <summary>The session a refresh token belongs to (current token only).</summary>
        public async Task<(string SessionId, string UserId)?> FindByRefreshAsync(string refreshHash)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT sessionid, userid FROM iamsessions WHERE refreshtokenhash = @H AND revokedat IS NULL", conn);
            cmd.Parameters.AddWithValue("@H", refreshHash);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            if (await r.ReadAsync()) return (r.GetString(0), r.GetString(1));
            return null;
        }

        public async Task<bool> TakeLegacyRefreshAsync(string userId, string refreshToken)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT spsession_takelegacyrefresh(@User::text, @Token::text)", conn);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Token", refreshToken);
            await conn.OpenAsync();
            return await cmd.ExecuteScalarAsync() is bool b && b;
        }

        public async Task<bool> HasUsableMembershipAsync(string userId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT fniam_hasusablemembership(@User::text)", conn);
            cmd.Parameters.AddWithValue("@User", userId);
            await conn.OpenAsync();
            return await cmd.ExecuteScalarAsync() is not bool b || b;
        }

        public async Task PasswordChangedAsync(string userId, string? actorId, string method, string? ip)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT spiam_passwordchanged(@User::text, @Actor::text, @Method::text, @Ip::text)", conn);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Actor", Db(actorId));
            cmd.Parameters.AddWithValue("@Method", method);
            cmd.Parameters.AddWithValue("@Ip", Db(ip));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<string?> MayRecoverAsync(string callerId, string userId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT fniam_mayrecover(@Caller::text, @User::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            await conn.OpenAsync();
            var v = await cmd.ExecuteScalarAsync();
            return v is null or DBNull ? null : v.ToString();
        }

        /// <summary>Throws PostgresException 42501 (refused) or P0001 (rate limit) with a readable message.</summary>
        public async Task IssueRecoveryCodeAsync(string callerId, string userId, string? farmId, string codeHash, DateTime expiresAt, string? ip)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM spiam_recovery_issue(@Caller::text, @User::text, @Farm::text, @Hash::text, @Exp::timestamp, @Ip::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", Db(farmId));
            cmd.Parameters.AddWithValue("@Hash", codeHash);
            cmd.Parameters.AddWithValue("@Exp", DateTime.SpecifyKind(expiresAt, DateTimeKind.Unspecified));
            cmd.Parameters.AddWithValue("@Ip", Db(ip));
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        /// <summary>ok | invalid | expired | locked, and the code row (to release if the password is rejected).</summary>
        public async Task<(string Result, long? CodeId)> ConsumeRecoveryCodeAsync(string? userId, string codeHash, string? ip)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spiam_recovery_consume(@User::text, @Hash::text, @Ip::text)", conn);
            cmd.Parameters.AddWithValue("@User", Db(userId));
            cmd.Parameters.AddWithValue("@Hash", codeHash);
            cmd.Parameters.AddWithValue("@Ip", Db(ip));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return ("invalid", null);
            return (r.GetString(0), r.IsDBNull(1) ? null : r.GetInt64(1));
        }

        public async Task ReleaseRecoveryCodeAsync(long codeId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT spiam_recovery_release(@Id::bigint)", conn);
            cmd.Parameters.AddWithValue("@Id", codeId);
            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        /// <summary>
        /// Why this employee's login must not be deleted outright (null = it may):
        /// anyone who has ever signed in or done anything is terminated instead,
        /// so their records keep a real person behind them.
        /// </summary>
        public async Task<string?> DeleteBlockerAsync(string callerId, string userId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(@"
                SELECT CASE
                    WHEN u.lastloginatutc IS NOT NULL OR COALESCE(u.logincount, 0) > 0
                        THEN 'has signed in'
                    WHEN EXISTS (SELECT 1 FROM auditlogs a WHERE a.userid = u.id)
                        THEN 'has recorded activity'
                    WHEN to_regclass('public.iamsessions') IS NOT NULL
                         AND EXISTS (SELECT 1 FROM iamsessions s WHERE s.userid = u.id)
                        THEN 'has signed in'
                    WHEN EXISTS (SELECT 1 FROM userfarms uf JOIN farms f ON (f.id = uf.farmid OR f.farmid = uf.farmid)
                                 WHERE uf.userid = u.id AND f.owneruserid IS DISTINCT FROM fniam_orgowner(@Caller))
                        THEN 'also works for another organisation'
                    ELSE NULL END
                FROM aspnetusers u WHERE u.id = @User", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            await conn.OpenAsync();
            var v = await cmd.ExecuteScalarAsync();
            return v is null or DBNull ? null : v.ToString();
        }

        /// <summary>Best effort: a security event must never break the request that caused it.</summary>
        public async Task TryRecordEventAsync(string entity, string operation, string? subjectId, string? actorId,
            string? farmId, string detail, string outcome, string? ip, string? sessionId = null)
        {
            try
            {
                await using var conn = new NpgsqlConnection(_connectionString);
                await using var cmd = new NpgsqlCommand(
                    @"SELECT spsecurity_event(@E::text, @O::text, @S::text, @A::text, @F::text, @D::text, @Out::text, @Ip::text, @Sid::text)", conn);
                cmd.Parameters.AddWithValue("@E", entity);
                cmd.Parameters.AddWithValue("@O", operation);
                cmd.Parameters.AddWithValue("@S", Db(subjectId));
                cmd.Parameters.AddWithValue("@A", Db(actorId));
                cmd.Parameters.AddWithValue("@F", Db(farmId));
                cmd.Parameters.AddWithValue("@D", detail);
                cmd.Parameters.AddWithValue("@Out", outcome);
                cmd.Parameters.AddWithValue("@Ip", Db(ip));
                cmd.Parameters.AddWithValue("@Sid", Db(sessionId));
                await conn.OpenAsync();
                await cmd.ExecuteNonQueryAsync();
            }
            catch
            {
                // Audit is best effort here; the caller has already decided the outcome.
            }
        }

        private static SessionState ReadState(NpgsqlDataReader r) => new()
        {
            State = r.IsDBNull(0) ? "ok" : r.GetString(0),
            Membership = r.IsDBNull(1) ? null : r.GetString(1),
            IdleMinutes = r.IsDBNull(2) ? 0 : r.GetInt32(2),
            LastActivityAt = r.IsDBNull(3) ? null : Utc(r.GetDateTime(3)),
            IdleExpiresAt = r.IsDBNull(4) ? null : Utc(r.GetDateTime(4)),
            HardExpiresAt = r.IsDBNull(5) ? null : Utc(r.GetDateTime(5)),
        };

        private static DateTime Utc(DateTime d) => DateTime.SpecifyKind(d, DateTimeKind.Utc);
    }
}
