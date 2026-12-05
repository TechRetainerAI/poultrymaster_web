using System.Text.Json; using Npgsql; using NpgsqlTypes;
namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericLaundryService
    {
        Task<string> GetTicketsAsync(string farmId); Task<int> SaveTicketAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteTicketAsync(string farmId, int id);
        Task<string> GetPricingAsync(string farmId); Task<int> SavePricingAsync(string farmId, int? id, JsonElement data, string? by); Task DeletePricingAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId); Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }
    public class GenericLaundryService : IGenericLaundryService
    {
        private readonly string _cs; public GenericLaundryService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { await using var cn = new NpgsqlConnection(_cs); await cn.OpenAsync(); await using var cmd = cn.CreateCommand(); cmd.CommandText = sql; foreach (var (n, v, t) in ps) { var p = cmd.Parameters.AddWithValue(n, Db(v)); if (t.HasValue) p.NpgsqlDbType = t.Value; } return await cmd.ExecuteScalarAsync(); }
        private async Task<string> JsonAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { var r = await ScalarAsync(sql, ps); return r?.ToString() ?? "[]"; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, v ?? DBNull.Value, t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement d) => (n, d.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetTicketsAsync(string f) => JsonAsync("SELECT splaundry_ticket_list(@f::text)", P("f",f));
        public async Task<int> SaveTicketAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT splaundry_ticket_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteTicketAsync(string f, int id) => await ScalarAsync("SELECT splaundry_ticket_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetPricingAsync(string f) => JsonAsync("SELECT splaundry_pricing_list(@f::text)", P("f",f));
        public async Task<int> SavePricingAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT splaundry_pricing_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeletePricingAsync(string f, int id) => await ScalarAsync("SELECT splaundry_pricing_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetDashboardAsync(string f) => JsonAsync("SELECT splaundry_dashboard(@f::text)", P("f",f));
        public Task<string> GetReportAsync(string f, DateTime a, DateTime z) => JsonAsync("SELECT splaundry_report(@f::text,@a::date,@z::date)", P("f",f), ("a",a.Date,null), ("z",z.Date,null));
    }
}
