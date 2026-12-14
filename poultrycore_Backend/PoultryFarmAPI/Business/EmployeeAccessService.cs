using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    // =========================================================================
    // Sessions, employment and security history (migrations 636-638).
    //
    // Authorization for every change lives in the SQL functions (owner, or
    // office.employee-status.edit at that company; never yourself, the owner,
    // or an administrator unless you are the organisation owner), so the API
    // and any future caller cannot disagree about who may do what.
    // =========================================================================

    public sealed class SessionStateResult
    {
        /// <summary>ok | idle | expired | revoked | no_access | company_ended</summary>
        public string State { get; init; } = "ok";
        public string? Membership { get; init; }
        public static readonly SessionStateResult Ok = new();
    }

    public sealed class EmployeeStatusRow
    {
        public string UserId { get; set; } = "";
        public string FarmId { get; set; } = "";
        public string FarmName { get; set; } = "";
        public string Status { get; set; } = "active";
        public DateTime? AccessEndsAt { get; set; }
        public string? AccessEndStatus { get; set; }
        public DateTime? SuspendedUntil { get; set; }
        public string? StatusReason { get; set; }
        public DateTime? StatusChangedAt { get; set; }
        public DateTime? LastLoginAt { get; set; }
    }

    public sealed class EmploymentPeriodRow
    {
        public long Id { get; set; }
        public string FarmId { get; set; } = "";
        public string FarmName { get; set; } = "";
        public DateTime StartedOn { get; set; }
        public DateTime? EndedOn { get; set; }
        public DateTime? EndsAt { get; set; }
        public string? EndReason { get; set; }
        public string? EndNotes { get; set; }
        public DateTime? AccessRevokedAt { get; set; }
        public DateTime? EndRecordedAt { get; set; }
    }

    public sealed class OutstandingRow
    {
        public string Kind { get; set; } = "";
        public int ItemCount { get; set; }
        public decimal Balance { get; set; }
    }

    public sealed class SecurityEventRow
    {
        public DateTime OccurredAt { get; set; }
        public string Entity { get; set; } = "";
        public string Operation { get; set; } = "";
        public string? Detail { get; set; }
        public string? Outcome { get; set; }
        public string? FarmId { get; set; }
        public string? FarmName { get; set; }
        public string? ActorName { get; set; }
    }

    public sealed class EmploymentChangeResult
    {
        public string Status { get; set; } = "";
        public DateTime? AccessEndsAt { get; set; }
        public DateTime? SuspendedUntil { get; set; }
        public bool SessionsEnded { get; set; }
        public int GrantsCleared { get; set; }
    }

    public interface IEmployeeAccessService
    {
        Task<SessionStateResult> GetSessionStateAsync(string? sessionId, string userId, DateTime? issuedAtUtc, string? farmId);
        Task<List<EmployeeStatusRow>> GetStatusesAsync(string callerId);
        Task<List<EmploymentPeriodRow>> GetPeriodsAsync(string callerId, string userId);
        Task<List<OutstandingRow>> GetOutstandingAsync(string userId, string farmId);
        Task<List<SecurityEventRow>> GetHistoryAsync(string callerId, string userId, int limit);
        Task<EmploymentChangeResult> SuspendAsync(string callerId, string userId, string farmId, DateTime? startsAtUtc, DateTime? untilUtc, string? reason);
        Task<EmploymentChangeResult> ReactivateAsync(string callerId, string userId, string farmId, string? reason);
        Task<EmploymentChangeResult> TerminateAsync(string callerId, string userId, string farmId, DateTime effectiveAtUtc, bool revokeNow, string? reason, string? notes);
        Task<EmploymentChangeResult> RehireAsync(string callerId, string userId, string farmId, DateTime? startedOn, string? notes);
        Task<int> ApplyScheduledAsync();
    }

    public class EmployeeAccessService : IEmployeeAccessService
    {
        private readonly string _cs;
        public EmployeeAccessService(string connectionString) => _cs = connectionString;

        public static bool IsMissingSchema(PostgresException ex) => ex.SqlState is "42883" or "42P01" or "42703";

        private static object Db(object? v) => v ?? DBNull.Value;
        private static object Ts(DateTime? v) => v is { } d ? DateTime.SpecifyKind(d.Kind == DateTimeKind.Local ? d.ToUniversalTime() : d, DateTimeKind.Unspecified) : DBNull.Value;
        private static DateTime? Utc(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : DateTime.SpecifyKind(r.GetDateTime(i), DateTimeKind.Utc);
        private static string? Str(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetValue(i).ToString();

        public async Task<SessionStateResult> GetSessionStateAsync(string? sessionId, string userId, DateTime? issuedAtUtc, string? farmId)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT state, membership FROM fnsession_state(@Sid::text, @User::text, @Iat::timestamp, @Farm::text)", conn);
            cmd.Parameters.AddWithValue("@Sid", Db(sessionId));
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Iat", Ts(issuedAtUtc));
            cmd.Parameters.AddWithValue("@Farm", Db(string.IsNullOrWhiteSpace(farmId) ? null : farmId));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return SessionStateResult.Ok;
            return new SessionStateResult { State = Str(r, 0) ?? "ok", Membership = Str(r, 1) };
        }

        public async Task<List<EmployeeStatusRow>> GetStatusesAsync(string callerId)
        {
            var list = new List<EmployeeStatusRow>();
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spemployee_statuses(@Caller::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new EmployeeStatusRow
                {
                    UserId = Str(r, 0) ?? "", FarmId = Str(r, 1) ?? "", FarmName = Str(r, 2) ?? "",
                    Status = Str(r, 3) ?? "active", AccessEndsAt = Utc(r, 4), AccessEndStatus = Str(r, 5),
                    SuspendedUntil = Utc(r, 6), StatusReason = Str(r, 7), StatusChangedAt = Utc(r, 8), LastLoginAt = Utc(r, 9),
                });
            return list;
        }

        public async Task<List<EmploymentPeriodRow>> GetPeriodsAsync(string callerId, string userId)
        {
            var list = new List<EmploymentPeriodRow>();
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spemployee_periods(@Caller::text, @User::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new EmploymentPeriodRow
                {
                    Id = r.GetInt64(0), FarmId = Str(r, 1) ?? "", FarmName = Str(r, 2) ?? "",
                    StartedOn = r.GetDateTime(3), EndedOn = r.IsDBNull(4) ? null : r.GetDateTime(4), EndsAt = Utc(r, 5),
                    EndReason = Str(r, 6), EndNotes = Str(r, 7), AccessRevokedAt = Utc(r, 8), EndRecordedAt = Utc(r, 9),
                });
            return list;
        }

        public async Task<List<OutstandingRow>> GetOutstandingAsync(string userId, string farmId)
        {
            var list = new List<OutstandingRow>();
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spemployee_outstanding(@User::text, @Farm::text)", conn);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", farmId);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new OutstandingRow { Kind = Str(r, 0) ?? "", ItemCount = r.GetInt32(1), Balance = r.IsDBNull(2) ? 0 : r.GetDecimal(2) });
            return list;
        }

        public async Task<List<SecurityEventRow>> GetHistoryAsync(string callerId, string userId, int limit)
        {
            var list = new List<SecurityEventRow>();
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand("SELECT * FROM spsecurity_history(@Caller::text, @User::text, @Limit::int)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Limit", limit);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new SecurityEventRow
                {
                    OccurredAt = DateTime.SpecifyKind(r.GetDateTime(0), DateTimeKind.Utc), Entity = Str(r, 1) ?? "",
                    Operation = Str(r, 2) ?? "", Detail = Str(r, 3), Outcome = Str(r, 4),
                    FarmId = Str(r, 5), FarmName = Str(r, 6), ActorName = Str(r, 7),
                });
            return list;
        }

        public async Task<EmploymentChangeResult> SuspendAsync(string callerId, string userId, string farmId, DateTime? startsAtUtc, DateTime? untilUtc, string? reason)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM spemployee_suspend(@Caller::text, @User::text, @Farm::text, @Start::timestamp, @Until::timestamp, @Reason::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", farmId);
            cmd.Parameters.AddWithValue("@Start", Ts(startsAtUtc));
            cmd.Parameters.AddWithValue("@Until", Ts(untilUtc));
            cmd.Parameters.AddWithValue("@Reason", Db(reason));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            await r.ReadAsync();
            return new EmploymentChangeResult
            {
                Status = Str(r, 0) ?? "", AccessEndsAt = Utc(r, 1), SuspendedUntil = Utc(r, 2), SessionsEnded = !r.IsDBNull(3) && r.GetBoolean(3),
            };
        }

        public async Task<EmploymentChangeResult> ReactivateAsync(string callerId, string userId, string farmId, string? reason)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM spemployee_reactivate(@Caller::text, @User::text, @Farm::text, @Reason::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", farmId);
            cmd.Parameters.AddWithValue("@Reason", Db(reason));
            await conn.OpenAsync();
            return new EmploymentChangeResult { Status = (await cmd.ExecuteScalarAsync())?.ToString() ?? "" };
        }

        public async Task<EmploymentChangeResult> TerminateAsync(string callerId, string userId, string farmId, DateTime effectiveAtUtc, bool revokeNow, string? reason, string? notes)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM spemployee_terminate(@Caller::text, @User::text, @Farm::text, @Eff::timestamp, @Now::boolean, @Reason::text, @Notes::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", farmId);
            cmd.Parameters.AddWithValue("@Eff", Ts(effectiveAtUtc));
            cmd.Parameters.AddWithValue("@Now", revokeNow);
            cmd.Parameters.AddWithValue("@Reason", Db(reason));
            cmd.Parameters.AddWithValue("@Notes", Db(notes));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            await r.ReadAsync();
            return new EmploymentChangeResult { Status = Str(r, 0) ?? "", AccessEndsAt = Utc(r, 1), SessionsEnded = !r.IsDBNull(2) && r.GetBoolean(2) };
        }

        public async Task<EmploymentChangeResult> RehireAsync(string callerId, string userId, string farmId, DateTime? startedOn, string? notes)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM spemployee_rehire(@Caller::text, @User::text, @Farm::text, @Start::date, @Notes::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", farmId);
            cmd.Parameters.AddWithValue("@Start", startedOn is { } d ? d.Date : DBNull.Value);
            cmd.Parameters.AddWithValue("@Notes", Db(notes));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            await r.ReadAsync();
            return new EmploymentChangeResult { Status = Str(r, 0) ?? "", GrantsCleared = r.IsDBNull(2) ? 0 : r.GetInt32(2) };
        }

        public async Task<int> ApplyScheduledAsync()
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var tx = await conn.BeginTransactionAsync();
            // One instance at a time; the others skip this pass.
            await using (var lockCmd = new NpgsqlCommand("SELECT pg_try_advisory_xact_lock(hashtext('spemployee_applyscheduled'))", conn, tx))
            {
                if (await lockCmd.ExecuteScalarAsync() is not true) return 0;
            }
            await using var cmd = new NpgsqlCommand("SELECT spemployee_applyscheduled()", conn, tx);
            var n = await cmd.ExecuteScalarAsync();
            await tx.CommitAsync();
            return n is int i ? i : 0;
        }
    }

    /// <summary>
    /// Writes due scheduled terminations / suspensions into the stored status
    /// (and deactivates the linked payroll staff record). Access itself never
    /// waits for this: fniam_membership applies the dates on every request.
    /// </summary>
    public sealed class EmploymentScheduleWorker : BackgroundService
    {
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<EmploymentScheduleWorker> _log;

        public EmploymentScheduleWorker(IServiceScopeFactory scopes, ILogger<EmploymentScheduleWorker> log)
        {
            _scopes = scopes;
            _log = log;
        }

        protected override async Task ExecuteAsync(CancellationToken stoppingToken)
        {
            try { await Task.Delay(TimeSpan.FromMinutes(1), stoppingToken); }
            catch (TaskCanceledException) { return; }

            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    using var scope = _scopes.CreateScope();
                    var n = await scope.ServiceProvider.GetRequiredService<IEmployeeAccessService>().ApplyScheduledAsync();
                    if (n > 0) _log.LogInformation("Employment schedule: {Count} scheduled change(s) applied.", n);
                }
                catch (PostgresException ex) when (EmployeeAccessService.IsMissingSchema(ex))
                {
                    // Migration 636 not applied yet: nothing to do.
                }
                catch (Exception ex)
                {
                    _log.LogError(ex, "Employment schedule pass failed");
                }

                try { await Task.Delay(TimeSpan.FromMinutes(5), stoppingToken); }
                catch (TaskCanceledException) { return; }
            }
        }
    }
}
