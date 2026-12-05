// Generic Bakery (migration 556). Thin service: JSONB pass-through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericBakeryService
    {
        Task<string> GetRecipesAsync(string farmId);
        Task<int> SaveRecipeAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteRecipeAsync(string farmId, int id);
        Task<int> SaveIngredientAsync(string farmId, int recipeId, JsonElement data);
        Task DeleteIngredientAsync(string farmId, int id);

        Task<string> GetProductionAsync(string farmId);
        Task<int> SaveProductionAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteProductionAsync(string farmId, int id);

        Task<string> GetOrdersAsync(string farmId);
        Task<int> SaveOrderAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteOrderAsync(string farmId, int id);

        Task<string> GetWasteAsync(string farmId);
        Task<int> SaveWasteAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteWasteAsync(string farmId, int id);

        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericBakeryService : IGenericBakeryService
    {
        private readonly string _cs;
        public GenericBakeryService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string name, object value, NpgsqlDbType? type)[] ps)
        {
            await using var c = new NpgsqlConnection(_cs);
            await using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value, type) in ps)
            { if (type.HasValue) cmd.Parameters.Add(new NpgsqlParameter(name, type.Value) { Value = value }); else cmd.Parameters.AddWithValue(name, value); }
            await c.OpenAsync(); return await cmd.ExecuteScalarAsync();
        }
        private async Task<string> JsonAsync(string sql, params (string, object, NpgsqlDbType?)[] ps)
        { var v = await ScalarAsync(sql, ps); return v is null || v is DBNull ? "[]" : v.ToString()!; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, Db(v), t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement v) => (n, v.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetRecipesAsync(string farmId) => JsonAsync("SELECT spbakery_recipe_list(@f::text)", P("f", farmId));
        public async Task<int> SaveRecipeAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbakery_recipe_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteRecipeAsync(string farmId, int id) => await ScalarAsync("SELECT spbakery_recipe_delete(@f::text, @i::int)", P("f", farmId), P("i", id));
        public async Task<int> SaveIngredientAsync(string farmId, int recipeId, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spbakery_ingredient_save(@f::text, @r::int, @d)", P("f", farmId), P("r", recipeId), J("d", data)));
        public async Task DeleteIngredientAsync(string farmId, int id) => await ScalarAsync("SELECT spbakery_ingredient_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetProductionAsync(string farmId) => JsonAsync("SELECT spbakery_production_list(@f::text)", P("f", farmId));
        public async Task<int> SaveProductionAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbakery_production_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteProductionAsync(string farmId, int id) => await ScalarAsync("SELECT spbakery_production_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetOrdersAsync(string farmId) => JsonAsync("SELECT spbakery_order_list(@f::text)", P("f", farmId));
        public async Task<int> SaveOrderAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbakery_order_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteOrderAsync(string farmId, int id) => await ScalarAsync("SELECT spbakery_order_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetWasteAsync(string farmId) => JsonAsync("SELECT spbakery_waste_list(@f::text)", P("f", farmId));
        public async Task<int> SaveWasteAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbakery_waste_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteWasteAsync(string farmId, int id) => await ScalarAsync("SELECT spbakery_waste_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetDashboardAsync(string farmId) => JsonAsync("SELECT spbakery_dashboard(@f::text)", P("f", farmId));
        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) => JsonAsync("SELECT spbakery_report(@f::text, @a::date, @z::date)", P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));
    }
}
