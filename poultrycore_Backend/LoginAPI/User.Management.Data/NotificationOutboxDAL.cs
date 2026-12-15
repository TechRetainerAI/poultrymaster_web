using System;
using System.Collections.Generic;
using System.Threading;
using System.Threading.Tasks;
using Npgsql;

namespace User.Management.Data
{
    /// <summary>One queued email (notificationoutbox, migration 639).</summary>
    public sealed class OutboxItem
    {
        public long Id { get; init; }
        /// <summary>login_alert | recipient_verify</summary>
        public string Kind { get; init; } = "";
        public string IdempotencyKey { get; init; } = "";
        public string Recipient { get; init; } = "";
        public int Attempts { get; init; }
        public long? RecipientId { get; init; }
        public Guid? AuditLogId { get; init; }
        public string OwnerUserId { get; init; } = "";
    }

    /// <summary>What a login alert email says, read from the Activity Log row.</summary>
    public sealed class LoginAlertPayload
    {
        public string EventType { get; init; } = "";
        public string? UserName { get; init; }
        public string? DisplayName { get; init; }
        public bool IsStaff { get; init; }
        public DateTime OccurredAtUtc { get; init; }
        public string? CompanyName { get; init; }
        public string? OrganizationName { get; init; }
        public string? TimeZoneId { get; init; }
        public string? Device { get; init; }
        public string? IpAddress { get; init; }
        public bool IncludeIp { get; init; }
        public string? AuthMethod { get; init; }
    }

    /// <summary>The Login API worker's view of the email outbox.</summary>
    public class NotificationOutboxDAL
    {
        private readonly string _connectionString;
        public NotificationOutboxDAL(string connectionString) => _connectionString = connectionString;

        public async Task<List<OutboxItem>> ClaimAsync(int batch, int lockSeconds, CancellationToken ct)
        {
            var list = new List<OutboxItem>();
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spnotification_claim(@B::int, @L::int)", conn);
            cmd.Parameters.AddWithValue("@B", batch);
            cmd.Parameters.AddWithValue("@L", lockSeconds);
            await conn.OpenAsync(ct);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            while (await r.ReadAsync(ct))
            {
                list.Add(new OutboxItem
                {
                    Id = r.GetInt64(0),
                    Kind = r.GetString(1),
                    IdempotencyKey = r.GetString(2),
                    Recipient = r.GetString(3),
                    Attempts = r.GetInt32(4),
                    RecipientId = r.IsDBNull(5) ? null : r.GetInt64(5),
                    AuditLogId = r.IsDBNull(6) ? null : r.GetGuid(6),
                    OwnerUserId = r.IsDBNull(7) ? "" : r.GetString(7),
                });
            }
            return list;
        }

        public async Task<LoginAlertPayload?> GetLoginAlertAsync(Guid auditLogId, CancellationToken ct)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand("SELECT * FROM fnloginalert_payload(@Id::uuid)", conn);
            cmd.Parameters.AddWithValue("@Id", auditLogId);
            await conn.OpenAsync(ct);
            await using var r = await cmd.ExecuteReaderAsync(ct);
            if (!await r.ReadAsync(ct)) return null;
            string? S(int i) => r.IsDBNull(i) ? null : r.GetString(i);
            return new LoginAlertPayload
            {
                EventType = S(0) ?? "",
                UserName = S(1),
                DisplayName = S(2),
                IsStaff = !r.IsDBNull(3) && r.GetBoolean(3),
                OccurredAtUtc = DateTime.SpecifyKind(r.GetDateTime(4), DateTimeKind.Utc),
                CompanyName = S(5),
                OrganizationName = S(6),
                TimeZoneId = S(7),
                Device = S(8),
                IpAddress = S(9),
                IncludeIp = !r.IsDBNull(10) && r.GetBoolean(10),
                AuthMethod = S(11),
            };
        }

        /// <summary>Stores the hash of a fresh confirmation token. Null when the address no longer needs one.</summary>
        public async Task<string?> SetVerifyTokenAsync(long recipientId, string tokenHash, DateTime expiresAtUtc, CancellationToken ct)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT sploginalerts_setverifytoken(@Id::bigint, @H::text, @E::timestamp)", conn);
            cmd.Parameters.AddWithValue("@Id", recipientId);
            cmd.Parameters.AddWithValue("@H", tokenHash);
            cmd.Parameters.AddWithValue("@E", DateTime.SpecifyKind(expiresAtUtc, DateTimeKind.Unspecified));
            await conn.OpenAsync(ct);
            var v = await cmd.ExecuteScalarAsync(ct);
            return v is null or DBNull ? null : v.ToString();
        }

        public async Task MarkAsync(long id, bool ok, string? providerId, string? error, bool permanent, CancellationToken ct)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await using var cmd = new NpgsqlCommand(
                "SELECT spnotification_mark(@Id::bigint, @Ok::boolean, @P::text, @E::text, @Perm::boolean)", conn);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Ok", ok);
            cmd.Parameters.AddWithValue("@P", (object?)providerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@E", (object?)error ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Perm", permanent);
            await conn.OpenAsync(ct);
            await cmd.ExecuteNonQueryAsync(ct);
        }
    }
}
