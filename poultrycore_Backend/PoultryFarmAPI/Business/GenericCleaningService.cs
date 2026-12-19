// Generic Cleaning service (migration 678): bookings and jobs for cleaning companies.
// Every rule lives in the spgenericclean_* Postgres functions; this class only calls them
// and passes their JSON straight through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericCleaningService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, JsonElement data, string? by);
        Task<string> GetServicesAsync(string farmId);
        Task SaveTasksAsync(string farmId, int serviceId, JsonElement tasks);

        Task<string> ListSitesAsync(string farmId);
        Task<int> SaveSiteAsync(string farmId, JsonElement data, string? by);
        Task DeleteSiteAsync(string farmId, int id);

        Task<string> ListJobsAsync(string farmId, DateTime from, DateTime to);
        Task<string> CrewDayAsync(string farmId, DateTime date);
        Task<string> GetJobAsync(string farmId, int id);
        Task<int> CreateJobAsync(string farmId, JsonElement data, string? by);
        Task UpdateJobAsync(string farmId, int id, JsonElement data, string? by);
        Task StartJobAsync(string farmId, int id, string? by);
        Task CancelJobAsync(string farmId, int id, string? reason, string? by);
        Task<string> CompleteJobAsync(string farmId, int id, string? note, string? by);
        Task<int> PayJobAsync(string farmId, int id, decimal amount, string? method, DateTime? date, int? cashAccountId, string? reference, string? by);

        Task<int> AddLineAsync(string farmId, int jobId, JsonElement data, string? by);
        Task DeleteLineAsync(string farmId, int jobId, int lineId, string? by);
        Task<int> AddTaskAsync(string farmId, int jobId, string? task);
        Task SetTaskDoneAsync(string farmId, int jobId, int taskId, bool done, string? by);
        Task DeleteTaskAsync(string farmId, int jobId, int taskId);
        Task SaveSupplyAsync(string farmId, int jobId, int productId, decimal quantity, string? by);
        Task DeleteSupplyAsync(string farmId, int jobId, int supplyId);

        Task<string> ReportsAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericCleaningService : IGenericCleaningService
    {
        private readonly string _cs;
        public GenericCleaningService(string cs) => _cs = cs;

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
            JsonAsync("SELECT spgenericclean_settings_get(@f::text)", "{}", P("f", farmId));

        public async Task SaveSettingsAsync(string farmId, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericclean_settings_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public Task<string> GetServicesAsync(string farmId) =>
            JsonAsync("SELECT spgenericclean_services_get(@f::text)", "[]", P("f", farmId));

        public async Task SaveTasksAsync(string farmId, int serviceId, JsonElement tasks) =>
            await ScalarAsync("SELECT spgenericclean_tasks_save(@f::text, @s::int, @t)", P("f", farmId), P("s", serviceId), J("t", tasks));

        public Task<string> ListSitesAsync(string farmId) =>
            JsonAsync("SELECT spgenericclean_site_list(@f::text)", "[]", P("f", farmId));

        public Task<int> SaveSiteAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericclean_site_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public async Task DeleteSiteAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spgenericclean_site_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> ListJobsAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spgenericclean_job_list(@f::text, @a::date, @z::date)", "[]", P("f", farmId), P("a", from.Date), P("z", to.Date));

        public Task<string> CrewDayAsync(string farmId, DateTime date) =>
            JsonAsync("SELECT spgenericclean_crewday(@f::text, @d::date)", "[]", P("f", farmId), P("d", date.Date));

        public Task<string> GetJobAsync(string farmId, int id) =>
            JsonAsync("SELECT spgenericclean_job_get(@f::text, @i::int)", "null", P("f", farmId), P("i", id));

        public Task<int> CreateJobAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericclean_job_create(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public async Task UpdateJobAsync(string farmId, int id, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericclean_job_update(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by));

        public async Task StartJobAsync(string farmId, int id, string? by) =>
            await ScalarAsync("SELECT spgenericclean_job_start(@f::text, @i::int, @b::text)", P("f", farmId), P("i", id), P("b", by));

        public async Task CancelJobAsync(string farmId, int id, string? reason, string? by) =>
            await ScalarAsync("SELECT spgenericclean_job_cancel(@f::text, @i::int, @r::text, @b::text)", P("f", farmId), P("i", id), P("r", reason), P("b", by));

        public Task<string> CompleteJobAsync(string farmId, int id, string? note, string? by) =>
            JsonAsync("SELECT spgenericclean_job_complete(@f::text, @i::int, @n::text, @b::text)", "{}", P("f", farmId), P("i", id), P("n", note), P("b", by));

        public Task<int> PayJobAsync(string farmId, int id, decimal amount, string? method, DateTime? date, int? cashAccountId, string? reference, string? by) =>
            IntAsync("SELECT spgenericclean_job_pay(@f::text, @i::int, @a::numeric, @m::text, @d::date, @c::int, @r::text, @b::text)",
                P("f", farmId), P("i", id), P("a", amount), P("m", method), P("d", date?.Date), P("c", cashAccountId), P("r", reference), P("b", by));

        public Task<int> AddLineAsync(string farmId, int jobId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericclean_line_add(@f::text, @j::int, @d, @b::text)", P("f", farmId), P("j", jobId), J("d", data), P("b", by));

        public async Task DeleteLineAsync(string farmId, int jobId, int lineId, string? by) =>
            await ScalarAsync("SELECT spgenericclean_line_delete(@f::text, @j::int, @l::int, @b::text)", P("f", farmId), P("j", jobId), P("l", lineId), P("b", by));

        public Task<int> AddTaskAsync(string farmId, int jobId, string? task) =>
            IntAsync("SELECT spgenericclean_task_add(@f::text, @j::int, @t::text)", P("f", farmId), P("j", jobId), P("t", task));

        public async Task SetTaskDoneAsync(string farmId, int jobId, int taskId, bool done, string? by) =>
            await ScalarAsync("SELECT spgenericclean_task_done(@f::text, @j::int, @t::int, @d::boolean, @b::text)",
                P("f", farmId), P("j", jobId), P("t", taskId), P("d", done), P("b", by));

        public async Task DeleteTaskAsync(string farmId, int jobId, int taskId) =>
            await ScalarAsync("SELECT spgenericclean_task_delete(@f::text, @j::int, @t::int)", P("f", farmId), P("j", jobId), P("t", taskId));

        public async Task SaveSupplyAsync(string farmId, int jobId, int productId, decimal quantity, string? by) =>
            await ScalarAsync("SELECT spgenericclean_supply_save(@f::text, @j::int, @p::int, @q::numeric, @b::text)",
                P("f", farmId), P("j", jobId), P("p", productId), P("q", quantity), P("b", by));

        public async Task DeleteSupplyAsync(string farmId, int jobId, int supplyId) =>
            await ScalarAsync("SELECT spgenericclean_supply_delete(@f::text, @j::int, @s::int)", P("f", farmId), P("j", jobId), P("s", supplyId));

        public Task<string> ReportsAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spgenericclean_reports(@f::text, @a::date, @z::date)", "{}", P("f", farmId), P("a", from.Date), P("z", to.Date));
    }
}
