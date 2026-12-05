// Generic Grocery / mini-mart (migration 557). Thin JSONB pass-through service.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericGroceryService
    {
        Task<string> GetExpiryBatchesAsync(string farmId);
        Task<int> SaveExpiryBatchAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteExpiryBatchAsync(string farmId, int id);
        Task<string> GetPromotionsAsync(string farmId);
        Task<int> SavePromotionAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeletePromotionAsync(string farmId, int id);
        Task<string> GetStockTakesAsync(string farmId);
        Task<int> SaveStockTakeAsync(string farmId, int? id, JsonElement data, string? by);
        Task<int> AddStockTakeItemAsync(string farmId, int takeId, JsonElement data);
        Task DeleteStockTakeAsync(string farmId, int id);
        Task<string> GetShrinkageAsync(string farmId);
        Task<int> SaveShrinkageAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteShrinkageAsync(string farmId, int id);
        Task<string> GetReorderTemplatesAsync(string farmId);
        Task<int> SaveReorderTemplateAsync(string farmId, int? id, JsonElement data);
        Task<int> AddReorderItemAsync(string farmId, int templateId, JsonElement data);
        Task DeleteReorderTemplateAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericGroceryService : IGenericGroceryService
    {
        private readonly string _cs;
        public GenericGroceryService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string name, object value, NpgsqlDbType? type)[] ps)
        { await using var c = new NpgsqlConnection(_cs); await using var cmd = new NpgsqlCommand(sql, c); foreach (var (name, value, type) in ps) { if (type.HasValue) cmd.Parameters.Add(new NpgsqlParameter(name, type.Value) { Value = value }); else cmd.Parameters.AddWithValue(name, value); } await c.OpenAsync(); return await cmd.ExecuteScalarAsync(); }
        private async Task<string> JsonAsync(string sql, params (string, object, NpgsqlDbType?)[] ps)
        { var v = await ScalarAsync(sql, ps); return v is null || v is DBNull ? "[]" : v.ToString()!; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, Db(v), t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement v) => (n, v.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetExpiryBatchesAsync(string farmId) => JsonAsync("SELECT spgrocery_expiry_list(@f::text)", P("f", farmId));
        public async Task<int> SaveExpiryBatchAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_expiry_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteExpiryBatchAsync(string farmId, int id) => await ScalarAsync("SELECT spgrocery_expiry_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetPromotionsAsync(string farmId) => JsonAsync("SELECT spgrocery_promo_list(@f::text)", P("f", farmId));
        public async Task<int> SavePromotionAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_promo_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeletePromotionAsync(string farmId, int id) => await ScalarAsync("SELECT spgrocery_promo_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetStockTakesAsync(string farmId) => JsonAsync("SELECT spgrocery_stocktake_list(@f::text)", P("f", farmId));
        public async Task<int> SaveStockTakeAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_stocktake_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task<int> AddStockTakeItemAsync(string farmId, int takeId, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_stocktake_item_add(@f::text, @t::int, @d)", P("f", farmId), P("t", takeId), J("d", data)));
        public async Task DeleteStockTakeAsync(string farmId, int id) => await ScalarAsync("SELECT spgrocery_stocktake_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetShrinkageAsync(string farmId) => JsonAsync("SELECT spgrocery_shrinkage_list(@f::text)", P("f", farmId));
        public async Task<int> SaveShrinkageAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_shrinkage_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteShrinkageAsync(string farmId, int id) => await ScalarAsync("SELECT spgrocery_shrinkage_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetReorderTemplatesAsync(string farmId) => JsonAsync("SELECT spgrocery_reorder_list(@f::text)", P("f", farmId));
        public async Task<int> SaveReorderTemplateAsync(string farmId, int? id, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_reorder_save(@f::text, @i::int, @d)", P("f", farmId), P("i", id), J("d", data)));
        public async Task<int> AddReorderItemAsync(string farmId, int templateId, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spgrocery_reorder_item_add(@f::text, @t::int, @d)", P("f", farmId), P("t", templateId), J("d", data)));
        public async Task DeleteReorderTemplateAsync(string farmId, int id) => await ScalarAsync("SELECT spgrocery_reorder_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetDashboardAsync(string farmId) => JsonAsync("SELECT spgrocery_dashboard(@f::text)", P("f", farmId));
        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) => JsonAsync("SELECT spgrocery_report(@f::text, @a::date, @z::date)", P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));
    }
}
