// Generic Auto repair garage (migration 616): job cards for cars and motorbikes.
// Every rule lives in the spgenericgarage_* Postgres functions; this class only calls them
// and passes their JSON straight through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericGarageService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, JsonElement data, string? by);
        Task<string> SetupAsync(string farmId);

        Task<string> ListVehiclesAsync(string farmId);
        Task<string> GetVehicleAsync(string farmId, int id);
        Task<int> SaveVehicleAsync(string farmId, JsonElement data, string? by);
        Task DeleteVehicleAsync(string farmId, int id);

        Task<string> ListJobsAsync(string farmId, bool openOnly);
        Task<string> GetJobAsync(string farmId, int id);
        Task<int> CreateJobAsync(string farmId, JsonElement data, string? by);
        Task UpdateJobAsync(string farmId, int id, JsonElement data, string? by);
        Task MoveJobAsync(string farmId, int id, string to, string? note, string? by);
        Task ApproveExtrasAsync(string farmId, int id, string? note, string? by);
        Task<string> BillJobAsync(string farmId, int id, string? by);
        Task<int> PayJobAsync(string farmId, int id, decimal amount, string? method, DateTime? date, int? cashAccountId, string? reference, string? by);
        Task DeliverJobAsync(string farmId, int id, JsonElement data, string? by);

        Task<int> SaveLineAsync(string farmId, int jobId, JsonElement data, string? by);
        Task DeleteLineAsync(string farmId, int jobId, int lineId, string? by);
        Task SetLineDoneAsync(string farmId, int jobId, int lineId, bool done);

        Task<string> ReportsAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericGarageService : IGenericGarageService
    {
        private readonly string _cs;
        public GenericGarageService(string cs) => _cs = cs;

        private static object Db(object? v) => v ?? DBNull.Value;
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, Db(v), t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement v) => (n, v.GetRawText(), NpgsqlDbType.Jsonb);

        private async Task<object?> ScalarAsync(string sql, params (string name, object value, NpgsqlDbType? type)[] ps)
        {
            await using var c = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value, type) in ps)
            {
                if (type.HasValue) cmd.Parameters.Add(new NpgsqlParameter(name, type.Value) { Value = value });
                else cmd.Parameters.AddWithValue(name, value);
            }
            await c.OpenAsync();
            return await cmd.ExecuteScalarAsync();
        }

        private async Task<string> JsonAsync(string sql, string empty, params (string, object, NpgsqlDbType?)[] ps)
        {
            var v = await ScalarAsync(sql, ps);
            return v is null || v is DBNull ? empty : v.ToString()!;
        }

        private async Task<int> IntAsync(string sql, params (string, object, NpgsqlDbType?)[] ps) =>
            Convert.ToInt32(await ScalarAsync(sql, ps));

        public Task<string> GetSettingsAsync(string farmId) =>
            JsonAsync("SELECT spgenericgarage_settings_get(@f::text)", "{}", P("f", farmId));

        public async Task SaveSettingsAsync(string farmId, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericgarage_settings_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public Task<string> SetupAsync(string farmId) =>
            JsonAsync("SELECT spgenericgarage_setup(@f::text)", "{}", P("f", farmId));

        public Task<string> ListVehiclesAsync(string farmId) =>
            JsonAsync("SELECT spgenericgarage_vehicle_list(@f::text)", "[]", P("f", farmId));

        public Task<string> GetVehicleAsync(string farmId, int id) =>
            JsonAsync("SELECT spgenericgarage_vehicle_get(@f::text, @i::int)", "null", P("f", farmId), P("i", id));

        public Task<int> SaveVehicleAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericgarage_vehicle_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public async Task DeleteVehicleAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spgenericgarage_vehicle_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> ListJobsAsync(string farmId, bool openOnly) =>
            JsonAsync("SELECT spgenericgarage_job_list(@f::text, @o::boolean)", "[]", P("f", farmId), P("o", openOnly));

        public Task<string> GetJobAsync(string farmId, int id) =>
            JsonAsync("SELECT spgenericgarage_job_get(@f::text, @i::int)", "null", P("f", farmId), P("i", id));

        public Task<int> CreateJobAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericgarage_job_create(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public async Task UpdateJobAsync(string farmId, int id, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericgarage_job_update(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by));

        public async Task MoveJobAsync(string farmId, int id, string to, string? note, string? by) =>
            await ScalarAsync("SELECT spgenericgarage_job_status(@f::text, @i::int, @t::text, @n::text, @b::text)",
                P("f", farmId), P("i", id), P("t", to), P("n", note), P("b", by));

        public async Task ApproveExtrasAsync(string farmId, int id, string? note, string? by) =>
            await ScalarAsync("SELECT spgenericgarage_job_approveextras(@f::text, @i::int, @n::text, @b::text)",
                P("f", farmId), P("i", id), P("n", note), P("b", by));

        public Task<string> BillJobAsync(string farmId, int id, string? by) =>
            JsonAsync("SELECT spgenericgarage_job_bill(@f::text, @i::int, @b::text)", "{}", P("f", farmId), P("i", id), P("b", by));

        public Task<int> PayJobAsync(string farmId, int id, decimal amount, string? method, DateTime? date, int? cashAccountId, string? reference, string? by) =>
            IntAsync("SELECT spgenericgarage_job_pay(@f::text, @i::int, @a::numeric, @m::text, @d::date, @c::int, @r::text, @b::text)",
                P("f", farmId), P("i", id), P("a", amount), P("m", method), P("d", date?.Date), P("c", cashAccountId), P("r", reference), P("b", by));

        public async Task DeliverJobAsync(string farmId, int id, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericgarage_job_deliver(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by));

        public Task<int> SaveLineAsync(string farmId, int jobId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericgarage_line_save(@f::text, @j::int, @d, @b::text)", P("f", farmId), P("j", jobId), J("d", data), P("b", by));

        public async Task DeleteLineAsync(string farmId, int jobId, int lineId, string? by) =>
            await ScalarAsync("SELECT spgenericgarage_line_delete(@f::text, @j::int, @l::int, @b::text)", P("f", farmId), P("j", jobId), P("l", lineId), P("b", by));

        public async Task SetLineDoneAsync(string farmId, int jobId, int lineId, bool done) =>
            await ScalarAsync("SELECT spgenericgarage_line_done(@f::text, @j::int, @l::int, @d::boolean)", P("f", farmId), P("j", jobId), P("l", lineId), P("d", done));

        public Task<string> ReportsAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spgenericgarage_reports(@f::text, @a::date, @z::date)", "{}", P("f", farmId), P("a", from.Date), P("z", to.Date));
    }
}
