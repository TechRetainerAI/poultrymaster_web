using System.Collections.Concurrent;
using Npgsql;

namespace PoultryFarmAPIWeb.Business
{
    // =========================================================================
    // Read-only employee access, per company (migration 734_Enock).
    //
    // An administrator switches "Read only" on for one employee at one company.
    // The Farm API filter (IamEnforcementFilter) then refuses that person's
    // create / edit / delete / approve / reverse / export at that company. What
    // they can see is still their Staff Page Access ticks, which this never
    // touches.
    //
    // Who may switch it is decided in SQL (spemployee_setreadonly): the owner,
    // or an active member with office.employee-access.edit there; never
    // yourself, the owner, or an administrator unless you are the organisation
    // owner.
    // =========================================================================

    public sealed class ReadOnlyStateRow
    {
        public string UserId { get; set; } = "";
        public string FarmId { get; set; } = "";
        public string FarmName { get; set; } = "";
        public bool ReadOnly { get; set; }
        public DateTime? ChangedAt { get; set; }
        public string? ChangedBy { get; set; }
        public string? Reason { get; set; }
    }

    public sealed class ReadOnlyChangeRow
    {
        public string FarmId { get; set; } = "";
        public string? FarmName { get; set; }
        public bool? ReadOnly { get; set; }
        public bool Changed { get; set; }
        /// <summary>Set-for-all only: why this company was not changed.</summary>
        public string? Error { get; set; }
    }

    public interface IReadOnlyAccessService
    {
        /// <summary>
        /// Every company id (farms.id and farms.farmid) where this person is
        /// read-only. Cached per user for a few seconds; empty for almost
        /// everyone. Fails OPEN (empty) on a database without migration 734.
        /// </summary>
        Task<IReadOnlySet<string>> GetReadOnlyFarmsAsync(string userId);
        Task<List<ReadOnlyStateRow>> GetStatesAsync(string callerId);
        Task<ReadOnlyChangeRow> SetAsync(string callerId, string userId, string farmId, bool readOnly, string? reason);
        Task<List<ReadOnlyChangeRow>> SetAllAsync(string callerId, string userId, bool readOnly, string? reason);
    }

    public class ReadOnlyAccessService : IReadOnlyAccessService
    {
        /// <summary>
        /// How long one lookup is trusted. A switch made through this API
        /// instance clears the entry at once; on another instance it takes
        /// effect within this window.
        /// </summary>
        private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(10);
        private static readonly ConcurrentDictionary<string, (DateTime At, IReadOnlySet<string> Farms)> Cache = new();
        private static readonly IReadOnlySet<string> None = new HashSet<string>();

        private readonly string _cs;
        public ReadOnlyAccessService(string connectionString) => _cs = connectionString;

        public static void Forget(string userId) => Cache.TryRemove(userId, out _);

        private static object Db(object? v) => v ?? DBNull.Value;
        private static string? Str(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : r.GetValue(i).ToString();
        private static DateTime? Utc(NpgsqlDataReader r, int i) => r.IsDBNull(i) ? null : DateTime.SpecifyKind(r.GetDateTime(i), DateTimeKind.Utc);

        public async Task<IReadOnlySet<string>> GetReadOnlyFarmsAsync(string userId)
        {
            if (string.IsNullOrWhiteSpace(userId)) return None;
            if (Cache.TryGetValue(userId, out var hit) && DateTime.UtcNow - hit.At < CacheFor) return hit.Farms;

            IReadOnlySet<string> farms;
            try
            {
                await using var conn = new NpgsqlConnection(_cs);
                await using var cmd = new NpgsqlCommand("SELECT fniam_readonlyfarms(@User::text)", conn);
                cmd.Parameters.AddWithValue("@User", userId);
                await conn.OpenAsync();
                var result = await cmd.ExecuteScalarAsync();
                farms = result is string[] ids && ids.Length > 0
                    ? new HashSet<string>(ids, StringComparer.OrdinalIgnoreCase)
                    : None;
            }
            catch (PostgresException ex) when (EmployeeAccessService.IsMissingSchema(ex))
            {
                // A database without 734 has no read-only employees.
                farms = None;
            }

            Cache[userId] = (DateTime.UtcNow, farms);
            return farms;
        }

        public async Task<List<ReadOnlyStateRow>> GetStatesAsync(string callerId)
        {
            var rows = new List<ReadOnlyStateRow>();
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT userid, farmid, farmname, readonly, readonlychangedat, readonlychangedby, readonlyreason " +
                "FROM spemployee_readonlystates(p_calleruserid => @Caller::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                rows.Add(new ReadOnlyStateRow
                {
                    UserId = Str(r, 0) ?? "",
                    FarmId = Str(r, 1) ?? "",
                    FarmName = Str(r, 2) ?? "",
                    ReadOnly = !r.IsDBNull(3) && r.GetBoolean(3),
                    ChangedAt = Utc(r, 4),
                    ChangedBy = Str(r, 5),
                    Reason = Str(r, 6),
                });
            }
            return rows;
        }

        public async Task<ReadOnlyChangeRow> SetAsync(string callerId, string userId, string farmId, bool readOnly, string? reason)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT farmid, readonly, changed FROM spemployee_setreadonly(" +
                "p_calleruserid => @Caller::text, p_userid => @User::text, p_farmid => @Farm::text, " +
                "p_readonly => @ReadOnly::boolean, p_reason => @Reason::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@Farm", farmId);
            cmd.Parameters.AddWithValue("@ReadOnly", readOnly);
            cmd.Parameters.AddWithValue("@Reason", Db(reason));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            var row = new ReadOnlyChangeRow { FarmId = farmId, ReadOnly = readOnly };
            if (await r.ReadAsync())
            {
                row.FarmId = Str(r, 0) ?? farmId;
                row.ReadOnly = !r.IsDBNull(1) && r.GetBoolean(1);
                row.Changed = !r.IsDBNull(2) && r.GetBoolean(2);
            }
            Forget(userId);
            return row;
        }

        public async Task<List<ReadOnlyChangeRow>> SetAllAsync(string callerId, string userId, bool readOnly, string? reason)
        {
            var rows = new List<ReadOnlyChangeRow>();
            await using var conn = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(
                "SELECT farmid, farmname, readonly, changed, error FROM spemployee_setreadonlyall(" +
                "p_calleruserid => @Caller::text, p_userid => @User::text, p_readonly => @ReadOnly::boolean, p_reason => @Reason::text)", conn);
            cmd.Parameters.AddWithValue("@Caller", callerId);
            cmd.Parameters.AddWithValue("@User", userId);
            cmd.Parameters.AddWithValue("@ReadOnly", readOnly);
            cmd.Parameters.AddWithValue("@Reason", Db(reason));
            await conn.OpenAsync();
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                rows.Add(new ReadOnlyChangeRow
                {
                    FarmId = Str(r, 0) ?? "",
                    FarmName = Str(r, 1),
                    ReadOnly = r.IsDBNull(2) ? null : r.GetBoolean(2),
                    Changed = !r.IsDBNull(3) && r.GetBoolean(3),
                    Error = Str(r, 4),
                });
            }
            Forget(userId);
            return rows;
        }
    }
}
