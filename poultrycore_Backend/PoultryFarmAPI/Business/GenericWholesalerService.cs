// Generic Wholesaler / distributor (migration 555). Thin service: every rule lives
// in the SQL functions. List functions return JSONB built in SQL, passed straight through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericWholesalerService
    {
        // Price tiers
        Task<string> GetTiersAsync(string farmId);
        Task<int> SaveTierAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteTierAsync(string farmId, int id);
        Task<int> SaveTierPriceAsync(string farmId, int tierId, JsonElement data);
        Task DeleteTierPriceAsync(string farmId, int id);
        Task<string> GetPriceAsync(string farmId, int tierId, int productId, int qty);

        // Goods returns
        Task<string> GetReturnsAsync(string farmId);
        Task<int> SaveReturnAsync(string farmId, int? id, JsonElement data, string? by);
        Task<int> AddReturnItemAsync(string farmId, int returnId, JsonElement data);
        Task DeleteReturnAsync(string farmId, int id);

        // Sales reps
        Task<string> GetRepsAsync(string farmId);
        Task<int> SaveRepAsync(string farmId, int? id, JsonElement data);
        Task DeleteRepAsync(string farmId, int id);

        // Territories
        Task<string> GetTerritoriesAsync(string farmId);
        Task<int> SaveTerritoryAsync(string farmId, int? id, JsonElement data);
        Task DeleteTerritoryAsync(string farmId, int id);

        // Load-outs
        Task<string> GetLoadoutsAsync(string farmId);
        Task<int> SaveLoadoutAsync(string farmId, int? id, JsonElement data, string? by);
        Task<int> SaveLoadoutItemAsync(string farmId, int loadoutId, int? itemId, JsonElement data);
        Task DeleteLoadoutAsync(string farmId, int id);

        // Reorder rules
        Task<string> GetReorderRulesAsync(string farmId);
        Task<int> SaveReorderRuleAsync(string farmId, int? id, JsonElement data);
        Task DeleteReorderRuleAsync(string farmId, int id);

        // Dashboard, reports, customer history
        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
        Task<string> GetCustomerHistoryAsync(string farmId, int customerId);
    }

    public class GenericWholesalerService : IGenericWholesalerService
    {
        private readonly string _cs;
        public GenericWholesalerService(string cs) => _cs = cs;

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

        // ---- Price tiers ----
        public Task<string> GetTiersAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_tier_list(@f::text)", P("f", farmId));
        public async Task<int> SaveTierAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_tier_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteTierAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_tier_delete(@f::text, @i::int)", P("f", farmId), P("i", id));
        public async Task<int> SaveTierPriceAsync(string farmId, int tierId, JsonElement data) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_tierprice_save(@f::text, @t::int, @d)", P("f", farmId), P("t", tierId), J("d", data)));
        public async Task DeleteTierPriceAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_tierprice_delete(@f::text, @i::int)", P("f", farmId), P("i", id));
        public Task<string> GetPriceAsync(string farmId, int tierId, int productId, int qty) =>
            JsonAsync("SELECT spwholesaler_get_price(@f::text, @t::int, @p::int, @q::int)", P("f", farmId), P("t", tierId), P("p", productId), P("q", qty));

        // ---- Goods returns ----
        public Task<string> GetReturnsAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_return_list(@f::text)", P("f", farmId));
        public async Task<int> SaveReturnAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_return_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task<int> AddReturnItemAsync(string farmId, int returnId, JsonElement data) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_return_item_add(@f::text, @r::int, @d)", P("f", farmId), P("r", returnId), J("d", data)));
        public async Task DeleteReturnAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_return_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Sales reps ----
        public Task<string> GetRepsAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_rep_list(@f::text)", P("f", farmId));
        public async Task<int> SaveRepAsync(string farmId, int? id, JsonElement data) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_rep_save(@f::text, @i::int, @d)", P("f", farmId), P("i", id), J("d", data)));
        public async Task DeleteRepAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_rep_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Territories ----
        public Task<string> GetTerritoriesAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_territory_list(@f::text)", P("f", farmId));
        public async Task<int> SaveTerritoryAsync(string farmId, int? id, JsonElement data) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_territory_save(@f::text, @i::int, @d)", P("f", farmId), P("i", id), J("d", data)));
        public async Task DeleteTerritoryAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_territory_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Load-outs ----
        public Task<string> GetLoadoutsAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_loadout_list(@f::text)", P("f", farmId));
        public async Task<int> SaveLoadoutAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_loadout_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task<int> SaveLoadoutItemAsync(string farmId, int loadoutId, int? itemId, JsonElement data) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_loadout_item_save(@f::text, @l::int, @i::int, @d)", P("f", farmId), P("l", loadoutId), P("i", itemId), J("d", data)));
        public async Task DeleteLoadoutAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_loadout_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Reorder rules ----
        public Task<string> GetReorderRulesAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_reorder_list(@f::text)", P("f", farmId));
        public async Task<int> SaveReorderRuleAsync(string farmId, int? id, JsonElement data) =>
            Convert.ToInt32(await ScalarAsync("SELECT spwholesaler_reorder_save(@f::text, @i::int, @d)", P("f", farmId), P("i", id), J("d", data)));
        public async Task DeleteReorderRuleAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spwholesaler_reorder_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Dashboard, reports, customer history ----
        public Task<string> GetDashboardAsync(string farmId) =>
            JsonAsync("SELECT spwholesaler_dashboard(@f::text)", P("f", farmId));
        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spwholesaler_report(@f::text, @a::date, @z::date)", P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));
        public Task<string> GetCustomerHistoryAsync(string farmId, int customerId) =>
            JsonAsync("SELECT spwholesaler_customer_history(@f::text, @c::int)", P("f", farmId), P("c", customerId));
    }
}
