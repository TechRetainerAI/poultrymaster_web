// Generic Car dealership (migration 553). Thin, like GenericClothingService: every rule
// (unique chassis number, stages, floor price, instalments adding up, voiding only after the
// Generic sale is reversed) is in the SQL functions. Reads return JSON built in SQL.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericCarService
    {
        Task<string> SetupAsync(string farmId);
        Task<string> GetSettingsAsync(string farmId);            // 554
        Task SaveSettingsAsync(string farmId, JsonElement data, string? by);
        Task<string> ListVehiclesAsync(string farmId, bool seeCost);
        Task<string> GetVehicleAsync(string farmId, int id, bool seeCost);
        Task<int> SaveVehicleAsync(string farmId, int? id, JsonElement data, string? by);
        Task SetStatusAsync(string farmId, int id, string status, string? by);
        Task DeleteVehicleAsync(string farmId, int id, string? by);
        Task<int> AddCostAsync(string farmId, JsonElement data, string? by);
        Task ReverseCostAsync(string farmId, int costId, string? by);
        Task<int> SaveSaleAsync(string farmId, JsonElement data, string? by, bool isAdmin);
        Task UpdateSaleAsync(string farmId, int id, JsonElement data, string? by);
        Task RefreshSaleAsync(string farmId, int id, string? by);
        Task VoidSaleAsync(string farmId, int id, string? reason, string? by);
        Task<int> AddChequeAsync(string farmId, JsonElement data, string? by);
        Task SetChequeAsync(string farmId, int id, string status, string? paymentRef, string? by);
        Task SaveDvlaAsync(string farmId, int vehicleId, JsonElement steps, string? by);
        Task<int> AddDocumentAsync(string farmId, int vehicleId, JsonElement data, string? by);
        Task DeleteDocumentAsync(string farmId, int id);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to, bool seeCost);
        Task<string> GetDashboardAsync(string farmId);
    }

    public class GenericCarService : IGenericCarService
    {
        private readonly string _cs;
        public GenericCarService(string cs) => _cs = cs;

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

        private async Task<string> JsonAsync(string sql, string empty, params (string, object, NpgsqlDbType?)[] ps)
        {
            var v = await ScalarAsync(sql, ps);
            return v is null || v is DBNull ? empty : v.ToString()!;
        }

        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, Db(v), t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement v) => (n, v.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> SetupAsync(string farmId) =>
            JsonAsync("SELECT spgenericcar_setup(@f::text)", "{}", P("f", farmId));

        // 554: the dealership's settings (kinds of car, import currency, deposit, commission...)
        public Task<string> GetSettingsAsync(string farmId) =>
            JsonAsync("SELECT spgenericcar_settings_get(@f::text)", "{}", P("f", farmId));

        public async Task SaveSettingsAsync(string farmId, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericcar_settings_save(@f::text, @d, @b::text)",
                P("f", farmId), J("d", data), P("b", by));

        public Task<string> ListVehiclesAsync(string farmId, bool seeCost) =>
            JsonAsync("SELECT spgenericcar_vehicle_list(@f::text, @c::boolean)", "[]", P("f", farmId), P("c", seeCost));

        public Task<string> GetVehicleAsync(string farmId, int id, bool seeCost) =>
            JsonAsync("SELECT spgenericcar_vehicle_get(@f::text, @i::int, @c::boolean)", "null",
                P("f", farmId), P("i", id), P("c", seeCost));

        public async Task<int> SaveVehicleAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericcar_vehicle_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by)));

        public async Task SetStatusAsync(string farmId, int id, string status, string? by) =>
            await ScalarAsync("SELECT spgenericcar_vehicle_setstatus(@f::text, @i::int, @s::text, @b::text)",
                P("f", farmId), P("i", id), P("s", status), P("b", by));

        public async Task DeleteVehicleAsync(string farmId, int id, string? by) =>
            await ScalarAsync("SELECT spgenericcar_vehicle_delete(@f::text, @i::int, @b::text)",
                P("f", farmId), P("i", id), P("b", by));

        public async Task<int> AddCostAsync(string farmId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericcar_cost_add(@f::text, @d, @b::text)",
                P("f", farmId), J("d", data), P("b", by)));

        public async Task ReverseCostAsync(string farmId, int costId, string? by) =>
            await ScalarAsync("SELECT spgenericcar_cost_reverse(@f::text, @i::int, @b::text)",
                P("f", farmId), P("i", costId), P("b", by));

        public async Task<int> SaveSaleAsync(string farmId, JsonElement data, string? by, bool isAdmin) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericcar_sale_save(@f::text, @d, @b::text, @a::boolean)",
                P("f", farmId), J("d", data), P("b", by), P("a", isAdmin)));

        public async Task UpdateSaleAsync(string farmId, int id, JsonElement data, string? by) =>
            await ScalarAsync("SELECT spgenericcar_sale_update(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by));

        public async Task RefreshSaleAsync(string farmId, int id, string? by) =>
            await ScalarAsync("SELECT spgenericcar_sale_refresh(@f::text, @i::int, @b::text)",
                P("f", farmId), P("i", id), P("b", by));

        public async Task VoidSaleAsync(string farmId, int id, string? reason, string? by) =>
            await ScalarAsync("SELECT spgenericcar_sale_void(@f::text, @i::int, @r::text, @b::text)",
                P("f", farmId), P("i", id), P("r", reason), P("b", by));

        public async Task<int> AddChequeAsync(string farmId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericcar_cheque_add(@f::text, @d, @b::text)",
                P("f", farmId), J("d", data), P("b", by)));

        public async Task SetChequeAsync(string farmId, int id, string status, string? paymentRef, string? by) =>
            await ScalarAsync("SELECT spgenericcar_cheque_set(@f::text, @i::int, @s::text, @p::text, @b::text)",
                P("f", farmId), P("i", id), P("s", status), P("p", paymentRef), P("b", by));

        public async Task SaveDvlaAsync(string farmId, int vehicleId, JsonElement steps, string? by) =>
            await ScalarAsync("SELECT spgenericcar_dvla_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", vehicleId), J("d", steps), P("b", by));

        public async Task<int> AddDocumentAsync(string farmId, int vehicleId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spgenericcar_document_add(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", vehicleId), J("d", data), P("b", by)));

        public async Task DeleteDocumentAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spgenericcar_document_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to, bool seeCost) =>
            JsonAsync("SELECT spgenericcar_report(@f::text, @a::date, @z::date, @c::boolean)", "{}",
                P("f", farmId), ("a", from.Date, null), ("z", to.Date, null), P("c", seeCost));

        public Task<string> GetDashboardAsync(string farmId) =>
            JsonAsync("SELECT spgenericcar_dashboard(@f::text)", "{}", P("f", farmId));
    }
}
