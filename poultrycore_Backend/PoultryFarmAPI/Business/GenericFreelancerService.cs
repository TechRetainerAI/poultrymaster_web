using System.Text.Json; using Npgsql; using NpgsqlTypes;
namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericFreelancerService
    {
        Task<string> GetProjectsAsync(string farmId); Task<int> SaveProjectAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteProjectAsync(string farmId, int id);
        Task<string> GetTimelogsAsync(string farmId, int? projectId); Task<int> SaveTimelogAsync(string farmId, int? id, JsonElement data); Task DeleteTimelogAsync(string farmId, int id);
        Task<string> GetMilestonesAsync(string farmId, int? projectId); Task<int> SaveMilestoneAsync(string farmId, int? id, JsonElement data); Task DeleteMilestoneAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId); Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }
    public class GenericFreelancerService : IGenericFreelancerService
    {
        private readonly string _cs; public GenericFreelancerService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { await using var cn = new NpgsqlConnection(_cs); await cn.OpenAsync(); await using var cmd = cn.CreateCommand(); cmd.CommandText = sql; foreach (var (n, v, t) in ps) { var p = cmd.Parameters.AddWithValue(n, Db(v)); if (t.HasValue) p.NpgsqlDbType = t.Value; } return await cmd.ExecuteScalarAsync(); }
        private async Task<string> JsonAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { var r = await ScalarAsync(sql, ps); return r?.ToString() ?? "[]"; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, v ?? DBNull.Value, t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement d) => (n, d.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetProjectsAsync(string f) => JsonAsync("SELECT spfreelancer_project_list(@f::text)", P("f",f));
        public async Task<int> SaveProjectAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spfreelancer_project_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteProjectAsync(string f, int id) => await ScalarAsync("SELECT spfreelancer_project_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetTimelogsAsync(string f, int? pid) => JsonAsync("SELECT spfreelancer_timelog_list(@f::text,@p::int)", P("f",f), P("p",pid));
        public async Task<int> SaveTimelogAsync(string f, int? id, JsonElement d) => Convert.ToInt32(await ScalarAsync("SELECT spfreelancer_timelog_save(@f::text,@i::int,@d)", P("f",f), P("i",id), J("d",d)));
        public async Task DeleteTimelogAsync(string f, int id) => await ScalarAsync("SELECT spfreelancer_timelog_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetMilestonesAsync(string f, int? pid) => JsonAsync("SELECT spfreelancer_milestone_list(@f::text,@p::int)", P("f",f), P("p",pid));
        public async Task<int> SaveMilestoneAsync(string f, int? id, JsonElement d) => Convert.ToInt32(await ScalarAsync("SELECT spfreelancer_milestone_save(@f::text,@i::int,@d)", P("f",f), P("i",id), J("d",d)));
        public async Task DeleteMilestoneAsync(string f, int id) => await ScalarAsync("SELECT spfreelancer_milestone_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetDashboardAsync(string f) => JsonAsync("SELECT spfreelancer_dashboard(@f::text)", P("f",f));
        public Task<string> GetReportAsync(string f, DateTime a, DateTime z) => JsonAsync("SELECT spfreelancer_report(@f::text,@a::date,@z::date)", P("f",f), ("a",a.Date,null), ("z",z.Date,null));
    }
}
