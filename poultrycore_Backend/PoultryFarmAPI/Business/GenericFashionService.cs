// Generic Fashion studio (migration 693): fabric by the yard and sewing orders for
// "Tailor / fashion designer" companies. Every rule lives in the spgenericfashion_*
// Postgres functions; this class only calls them and passes their JSON straight through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericFashionService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task SaveSettingsAsync(string farmId, JsonElement data, string? by);
        Task<string> CatalogAsync(string farmId);
        Task<int> SaveFabricAsync(string farmId, JsonElement data, string? by);

        Task<string> ClientsAsync(string farmId);
        Task<string> MeasurementsAsync(string farmId, int customerId);
        Task<int> SaveMeasurementAsync(string farmId, JsonElement data, string? by);

        Task<string> ListOrdersAsync(string farmId, int days);
        Task<string> GetOrderAsync(string farmId, int id);
        Task<int> CreateOrderAsync(string farmId, JsonElement data, string? by);
        Task UpdateOrderAsync(string farmId, int id, JsonElement data, string? by);
        Task MoveOrderAsync(string farmId, int id, string? stage, string? note, string? by);
        Task<int> AddExtrasAsync(string farmId, int id, JsonElement data, string? by);
        Task<int> PayOrderAsync(string farmId, int id, decimal amount, string? method, DateTime? date, int? cashAccountId, string? reference, string? by);
        Task DeliverOrderAsync(string farmId, int id, string? note, bool letOwe, string? by);
        Task CancelOrderAsync(string farmId, int id, string? reason, bool refund, string? by);

        Task<string> ReportsAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericFashionService : IGenericFashionService
    {
        private readonly string _cs;
        public GenericFashionService(string cs) => _cs = cs;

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
            JsonAsync("SELECT spgenericfashion_settings_get(@f::text)", "{}", P("f", farmId));

        public async Task SaveSettingsAsync(string farmId, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericfashion_settings_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public Task<string> CatalogAsync(string farmId) =>
            JsonAsync("SELECT spgenericfashion_catalog(@f::text)", "{}", P("f", farmId));

        public Task<int> SaveFabricAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericfashion_fabric_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public Task<string> ClientsAsync(string farmId) =>
            JsonAsync("SELECT spgenericfashion_clients(@f::text)", "[]", P("f", farmId));

        public Task<string> MeasurementsAsync(string farmId, int customerId) =>
            JsonAsync("SELECT spgenericfashion_measure_list(@f::text, @c::int)", "[]", P("f", farmId), P("c", customerId));

        public Task<int> SaveMeasurementAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericfashion_measure_save(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public Task<string> ListOrdersAsync(string farmId, int days) =>
            JsonAsync("SELECT spgenericfashion_order_list(@f::text, @d::int)", "[]", P("f", farmId), P("d", days));

        public Task<string> GetOrderAsync(string farmId, int id) =>
            JsonAsync("SELECT spgenericfashion_order_get(@f::text, @i::int)", "null", P("f", farmId), P("i", id));

        public Task<int> CreateOrderAsync(string farmId, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericfashion_order_create(@f::text, @d, @b::text)", P("f", farmId), J("d", data), P("b", by));

        public async Task UpdateOrderAsync(string farmId, int id, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericfashion_order_update(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by));

        public async Task MoveOrderAsync(string farmId, int id, string? stage, string? note, string? by) =>
            await ScalarAsync("SELECT spgenericfashion_order_move(@f::text, @i::int, @s::text, @n::text, @b::text)",
                P("f", farmId), P("i", id), P("s", stage), P("n", note), P("b", by));

        public Task<int> AddExtrasAsync(string farmId, int id, JsonElement data, string? by) =>
            IntAsync("SELECT spgenericfashion_order_extras(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by));

        public Task<int> PayOrderAsync(string farmId, int id, decimal amount, string? method, DateTime? date, int? cashAccountId, string? reference, string? by) =>
            IntAsync("SELECT spgenericfashion_order_pay(@f::text, @i::int, @a::numeric, @m::text, @d::date, @c::int, @r::text, @b::text)",
                P("f", farmId), P("i", id), P("a", amount), P("m", method), P("d", date?.Date), P("c", cashAccountId), P("r", reference), P("b", by));

        public async Task DeliverOrderAsync(string farmId, int id, string? note, bool letOwe, string? by) =>
            await ScalarAsync("SELECT spgenericfashion_order_deliver(@f::text, @i::int, @n::text, @o::boolean, @b::text)",
                P("f", farmId), P("i", id), P("n", note), P("o", letOwe), P("b", by));

        public async Task CancelOrderAsync(string farmId, int id, string? reason, bool refund, string? by) =>
            await ScalarAsync("SELECT spgenericfashion_order_cancel(@f::text, @i::int, @r::text, @x::boolean, @b::text)",
                P("f", farmId), P("i", id), P("r", reason), P("x", refund), P("b", by));

        public Task<string> ReportsAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spgenericfashion_reports(@f::text, @a::date, @z::date)", "{}", P("f", farmId), P("a", from.Date), P("z", to.Date));
    }
}
