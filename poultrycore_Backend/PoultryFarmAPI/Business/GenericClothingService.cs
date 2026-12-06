// Generic Clothing & shoe shop (migration 528). Thin, like GenericPharmacyService: every
// rule (allowed departments / grades / sources, one size+colour per style, bale stock,
// cost sharing, reversal limits) is in the SQL functions. List functions return JSON
// built in SQL, passed straight through, so there is no row mapping to keep in step.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericClothingService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, string stockMode, bool allowBelowCost, int slowDays, string? by);
        Task<string> GetItemsAsync(string farmId);
        Task SaveItemAsync(string farmId, int productId, JsonElement data, string? by);
        Task<string> GetStylesAsync(string farmId);
        Task<int> SaveStyleAsync(string farmId, int? styleId, JsonElement data, string? by);
        Task DeleteStyleAsync(string farmId, int styleId);
        Task<string> GetBalesAsync(string farmId);
        Task<int> OpenBaleAsync(string farmId, JsonElement data, string? by);
        Task ReverseBaleAsync(string farmId, int baleId, string? by);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
        Task<string> GetDashboardAsync(string farmId);
    }

    public class GenericClothingService : IGenericClothingService
    {
        private readonly string _cs;
        public GenericClothingService(string cs) => _cs = cs;

        private static object Db(object? v) => v ?? DBNull.Value;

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

        private async Task<string> JsonAsync(string sql, params (string, object, NpgsqlDbType?)[] ps)
        {
            var v = await ScalarAsync(sql, ps);
            return v is null || v is DBNull ? "[]" : v.ToString()!;
        }

        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, Db(v), t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement v) => (n, v.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetSettingsAsync(string farmId) =>
            JsonAsync("SELECT spgenericclothing_settings_get(@f::text)", P("f", farmId));

        public async Task SaveSettingsAsync(string farmId, string stockMode, bool allowBelowCost, int slowDays, string? by) =>
            await ScalarAsync("SELECT spgenericclothing_settings_save(@f::text, @m::text, @a::boolean, @d::int, @b::text)",
                P("f", farmId), P("m", stockMode), P("a", allowBelowCost), P("d", slowDays), P("b", by));

        public Task<string> GetItemsAsync(string farmId) =>
            JsonAsync("SELECT spgenericclothing_items_list(@f::text)", P("f", farmId));

        public async Task SaveItemAsync(string farmId, int productId, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericclothing_item_save(@f::text, @p::int, @d, @b::text)",
                P("f", farmId), P("p", productId), J("d", data), P("b", by));

        public Task<string> GetStylesAsync(string farmId) =>
            JsonAsync("SELECT spgenericclothing_style_list(@f::text)", P("f", farmId));

        public async Task<int> SaveStyleAsync(string farmId, int? styleId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericclothing_style_save(@f::text, @s::int, @d, @b::text)",
                P("f", farmId), P("s", styleId), J("d", data), P("b", by)));

        public async Task DeleteStyleAsync(string farmId, int styleId) =>
            await ScalarAsync("SELECT spgenericclothing_style_delete(@f::text, @s::int)", P("f", farmId), P("s", styleId));

        public Task<string> GetBalesAsync(string farmId) =>
            JsonAsync("SELECT spgenericclothingbale_list(@f::text)", P("f", farmId));

        public async Task<int> OpenBaleAsync(string farmId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericclothingbale_open(@f::text, @d, @b::text)",
                P("f", farmId), J("d", data), P("b", by)));

        public async Task ReverseBaleAsync(string farmId, int baleId, string? by) =>
            await ScalarAsync("SELECT spgenericclothingbale_reverse(@f::text, @i::int, @b::text)",
                P("f", farmId), P("i", baleId), P("b", by));

        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spgenericclothing_report(@f::text, @a::date, @z::date)",
                P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));

        public Task<string> GetDashboardAsync(string farmId) =>
            JsonAsync("SELECT spgenericclothing_dashboard(@f::text)", P("f", farmId));
    }
}
