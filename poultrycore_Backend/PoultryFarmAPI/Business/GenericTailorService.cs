using System.Text.Json; using Npgsql; using NpgsqlTypes;
namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericTailorService
    {
        Task<string> GetOrdersAsync(string farmId);
        Task<int> SaveOrderAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteOrderAsync(string farmId, int id);
        Task<string> GetMeasurementsAsync(string farmId);
        Task<int> SaveMeasurementAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteMeasurementAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }
    public class GenericTailorService : IGenericTailorService
    {
        private readonly string _cs; public GenericTailorService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { await using var cn = new NpgsqlConnection(_cs); await cn.OpenAsync(); await using var cmd = cn.CreateCommand(); cmd.CommandText = sql; foreach (var (n, v, t) in ps) { var p = cmd.Parameters.AddWithValue(n, Db(v)); if (t.HasValue) p.NpgsqlDbType = t.Value; } return await cmd.ExecuteScalarAsync(); }
        private async Task<string> JsonAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { var r = await ScalarAsync(sql, ps); return r?.ToString() ?? "[]"; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, v ?? DBNull.Value, t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement d) => (n, d.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetOrdersAsync(string f) => JsonAsync("SELECT sptailor_order_list(@f::text)", P("f",f));
        public async Task<int> SaveOrderAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT sptailor_order_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteOrderAsync(string f, int id) => await ScalarAsync("SELECT sptailor_order_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetMeasurementsAsync(string f) => JsonAsync("SELECT sptailor_measurement_list(@f::text)", P("f",f));
        public async Task<int> SaveMeasurementAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT sptailor_measurement_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteMeasurementAsync(string f, int id) => await ScalarAsync("SELECT sptailor_measurement_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetDashboardAsync(string f) => JsonAsync("SELECT sptailor_dashboard(@f::text)", P("f",f));
        public Task<string> GetReportAsync(string f, DateTime a, DateTime z) => JsonAsync("SELECT sptailor_report(@f::text,@a::date,@z::date)", P("f",f), ("a",a.Date,null), ("z",z.Date,null));
    }
}
