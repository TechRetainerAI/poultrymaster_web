using System.Text.Json; using Npgsql; using NpgsqlTypes;
namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericHardwareShopService
    {
        Task<string> GetQuotesAsync(string farmId); Task<int> SaveQuoteAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteQuoteAsync(string farmId, int id);
        Task<string> GetRentalsAsync(string farmId); Task<int> SaveRentalAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteRentalAsync(string farmId, int id);
        Task<string> GetSpecialOrdersAsync(string farmId); Task<int> SaveSpecialOrderAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteSpecialOrderAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId); Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }
    public class GenericHardwareShopService : IGenericHardwareShopService
    {
        private readonly string _cs; public GenericHardwareShopService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { await using var cn = new NpgsqlConnection(_cs); await cn.OpenAsync(); await using var cmd = cn.CreateCommand(); cmd.CommandText = sql; foreach (var (n, v, t) in ps) { var p = cmd.Parameters.AddWithValue(n, Db(v)); if (t.HasValue) p.NpgsqlDbType = t.Value; } return await cmd.ExecuteScalarAsync(); }
        private async Task<string> JsonAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { var r = await ScalarAsync(sql, ps); return r?.ToString() ?? "[]"; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, v ?? DBNull.Value, t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement d) => (n, d.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetQuotesAsync(string f) => JsonAsync("SELECT sphardware_quote_list(@f::text)", P("f",f));
        public async Task<int> SaveQuoteAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT sphardware_quote_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteQuoteAsync(string f, int id) => await ScalarAsync("SELECT sphardware_quote_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetRentalsAsync(string f) => JsonAsync("SELECT sphardware_rental_list(@f::text)", P("f",f));
        public async Task<int> SaveRentalAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT sphardware_rental_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteRentalAsync(string f, int id) => await ScalarAsync("SELECT sphardware_rental_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetSpecialOrdersAsync(string f) => JsonAsync("SELECT sphardware_specialorder_list(@f::text)", P("f",f));
        public async Task<int> SaveSpecialOrderAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT sphardware_specialorder_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteSpecialOrderAsync(string f, int id) => await ScalarAsync("SELECT sphardware_specialorder_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetDashboardAsync(string f) => JsonAsync("SELECT sphardware_dashboard(@f::text)", P("f",f));
        public Task<string> GetReportAsync(string f, DateTime a, DateTime z) => JsonAsync("SELECT sphardware_report(@f::text,@a::date,@z::date)", P("f",f), ("a",a.Date,null), ("z",z.Date,null));
    }
}
