using System.Text.Json; using Npgsql; using NpgsqlTypes;
namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericProduceSellerService
    {
        Task<string> GetHarvestsAsync(string farmId); Task<int> SaveHarvestAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteHarvestAsync(string farmId, int id);
        Task<string> GetMarketPricesAsync(string farmId); Task<int> SaveMarketPriceAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteMarketPriceAsync(string farmId, int id);
        Task<string> GetSpoilageAsync(string farmId); Task<int> SaveSpoilageAsync(string farmId, int? id, JsonElement data, string? by); Task DeleteSpoilageAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId); Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }
    public class GenericProduceSellerService : IGenericProduceSellerService
    {
        private readonly string _cs; public GenericProduceSellerService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { await using var cn = new NpgsqlConnection(_cs); await cn.OpenAsync(); await using var cmd = cn.CreateCommand(); cmd.CommandText = sql; foreach (var (n, v, t) in ps) { var p = cmd.Parameters.AddWithValue(n, Db(v)); if (t.HasValue) p.NpgsqlDbType = t.Value; } return await cmd.ExecuteScalarAsync(); }
        private async Task<string> JsonAsync(string sql, params (string n, object v, NpgsqlDbType? t)[] ps) { var r = await ScalarAsync(sql, ps); return r?.ToString() ?? "[]"; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, v ?? DBNull.Value, t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement d) => (n, d.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetHarvestsAsync(string f) => JsonAsync("SELECT spproduce_harvest_list(@f::text)", P("f",f));
        public async Task<int> SaveHarvestAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spproduce_harvest_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteHarvestAsync(string f, int id) => await ScalarAsync("SELECT spproduce_harvest_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetMarketPricesAsync(string f) => JsonAsync("SELECT spproduce_marketprice_list(@f::text)", P("f",f));
        public async Task<int> SaveMarketPriceAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spproduce_marketprice_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteMarketPriceAsync(string f, int id) => await ScalarAsync("SELECT spproduce_marketprice_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetSpoilageAsync(string f) => JsonAsync("SELECT spproduce_spoilage_list(@f::text)", P("f",f));
        public async Task<int> SaveSpoilageAsync(string f, int? id, JsonElement d, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spproduce_spoilage_save(@f::text,@i::int,@d,@b::text)", P("f",f), P("i",id), J("d",d), P("b",by)));
        public async Task DeleteSpoilageAsync(string f, int id) => await ScalarAsync("SELECT spproduce_spoilage_delete(@f::text,@i::int)", P("f",f), P("i",id));
        public Task<string> GetDashboardAsync(string f) => JsonAsync("SELECT spproduce_dashboard(@f::text)", P("f",f));
        public Task<string> GetReportAsync(string f, DateTime a, DateTime z) => JsonAsync("SELECT spproduce_report(@f::text,@a::date,@z::date)", P("f",f), ("a",a.Date,null), ("z",z.Date,null));
    }
}
