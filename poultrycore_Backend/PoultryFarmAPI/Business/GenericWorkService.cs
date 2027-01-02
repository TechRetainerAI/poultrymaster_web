// Generic Employee Management, phases 1 and 3 (migrations 757, 759): the main switch, work sessions and the daily report. Every rule lives in the
// spgenericwork_* Postgres functions; this class only calls them and passes their JSON straight through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericWorkService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, JsonElement data, string? by);
        Task<string> MyDayAsync(string farmId, string? userId);
        Task<int> StartAsync(string farmId, string? userId);
        Task EndAsync(string farmId, string? userId, string? endLocal, string? by);
        Task<string> TeamAsync(string farmId, DateOnly day);
        Task FixEndAsync(string farmId, int id, string? endLocal, string? by);
        Task<string> MyReportAsync(string farmId, string? userId, DateOnly? day);
        Task SendReportAsync(string farmId, string? userId, JsonElement data);
        /// <summary>761: the final reports of one day this login may read: admins all, a team lead their people, others their own.</summary>
        Task<string> ReportsSeenAsync(string farmId, string? userId, bool admin, DateOnly day);
    }

    public class GenericWorkService : IGenericWorkService
    {
        private readonly string _cs;
        public GenericWorkService(string cs) => _cs = cs;

        private static NpgsqlParameter T(string n, string? v) => new(n, NpgsqlDbType.Text) { Value = (object?)v ?? DBNull.Value };

        /// <summary>SELECT spgenericwork_fn(@farm, ...) with the parameters in order.</summary>
        private async Task<object?> CallAsync(string fn, string farmId, params NpgsqlParameter[] ps)
        {
            await using var c = new NpgsqlConnection(_cs);
            var args = string.Concat(ps.Select(p => ", @" + p.ParameterName));
            await using var cmd = new NpgsqlCommand($"SELECT spgenericwork_{fn}(@farm{args})", c);
            cmd.Parameters.Add(T("farm", farmId));
            cmd.Parameters.AddRange(ps);
            await c.OpenAsync();
            return await cmd.ExecuteScalarAsync();
        }

        private async Task<string> JsonAsync(string fn, string farmId, params NpgsqlParameter[] ps) =>
            await CallAsync(fn, farmId, ps) as string ?? "null";

        public Task<string> GetSettingsAsync(string farmId) => JsonAsync("settings_get", farmId);
        public Task SaveSettingsAsync(string farmId, JsonElement data, string? by) =>
            CallAsync("settings_save", farmId, new NpgsqlParameter("d", NpgsqlDbType.Jsonb) { Value = data.GetRawText() }, T("b", by));
        public Task<string> MyDayAsync(string farmId, string? userId) => JsonAsync("myday", farmId, T("u", userId));
        public async Task<int> StartAsync(string farmId, string? userId) => Convert.ToInt32(await CallAsync("start", farmId, T("u", userId)));
        public Task EndAsync(string farmId, string? userId, string? endLocal, string? by) => CallAsync("end", farmId, T("u", userId), T("e", endLocal), T("b", by));
        public Task<string> TeamAsync(string farmId, DateOnly day) => JsonAsync("team", farmId, new NpgsqlParameter("d", NpgsqlDbType.Date) { Value = day });
        public Task FixEndAsync(string farmId, int id, string? endLocal, string? by) =>
            CallAsync("fixend", farmId, new NpgsqlParameter("i", NpgsqlDbType.Integer) { Value = id }, T("e", endLocal), T("b", by));
        public Task<string> MyReportAsync(string farmId, string? userId, DateOnly? day) =>
            JsonAsync("report_get", farmId, T("u", userId), new NpgsqlParameter("d", NpgsqlDbType.Date) { Value = (object?)day ?? DBNull.Value });
        public Task SendReportAsync(string farmId, string? userId, JsonElement data) =>
            CallAsync("report_send", farmId, T("u", userId), new NpgsqlParameter("d", NpgsqlDbType.Jsonb) { Value = data.GetRawText() });
        public Task<string> ReportsSeenAsync(string farmId, string? userId, bool admin, DateOnly day) =>
            JsonAsync("report_seen", farmId, T("u", userId), new NpgsqlParameter("a", NpgsqlDbType.Boolean) { Value = admin }, new NpgsqlParameter("d", NpgsqlDbType.Date) { Value = day });
    }
}
