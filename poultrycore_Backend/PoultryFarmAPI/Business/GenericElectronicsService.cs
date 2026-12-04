// Generic Electronics / phone shop (migration 553). Thin service: every rule lives
// in the SQL functions. List functions return JSONB built in SQL, passed straight
// through, so there is no row mapping to keep in step.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericElectronicsService
    {
        // Devices
        Task<string> GetDevicesAsync(string farmId);
        Task<string> GetDeviceAsync(string farmId, int id);
        Task<int> SaveDeviceAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteDeviceAsync(string farmId, int id);
        Task<string> SearchDevicesAsync(string farmId, string query);
        Task<string> QuickSellDeviceAsync(string farmId, int deviceId, decimal sellingPrice, string? customerName, string? customerPhone, string? paymentMethod, string? by);

        // Repairs
        Task<string> GetRepairsAsync(string farmId);
        Task<string> GetRepairAsync(string farmId, int id);
        Task<int> SaveRepairAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteRepairAsync(string farmId, int id);
        Task<int> SaveRepairPartAsync(string farmId, int repairId, JsonElement data, string? by);
        Task DeleteRepairPartAsync(string farmId, int partId);

        // Warranties
        Task<string> GetWarrantiesAsync(string farmId);
        Task<int> SaveWarrantyAsync(string farmId, int? id, JsonElement data, string? by);
        Task ClaimWarrantyAsync(string farmId, int id, string? by);
        Task DeleteWarrantyAsync(string farmId, int id);

        // Trade-ins
        Task<string> GetTradeInsAsync(string farmId);
        Task<int> SaveTradeInAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteTradeInAsync(string farmId, int id);

        // Installments
        Task<string> GetInstallmentsAsync(string farmId);
        Task<int> SaveInstallmentAsync(string farmId, int? id, JsonElement data, string? by);
        Task<int> RecordInstallmentPaymentAsync(string farmId, int installmentId, JsonElement data, string? by);
        Task DeleteInstallmentAsync(string farmId, int id);

        // Customer history
        Task<string> GetCustomerHistoryAsync(string farmId, int customerId);

        // Dashboard & reports
        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericElectronicsService : IGenericElectronicsService
    {
        private readonly string _cs;
        public GenericElectronicsService(string cs) => _cs = cs;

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

        // ---- Devices ----
        public Task<string> GetDevicesAsync(string farmId) =>
            JsonAsync("SELECT spelectronics_device_list(@f::text)", P("f", farmId));

        public Task<string> GetDeviceAsync(string farmId, int id) =>
            JsonAsync("SELECT spelectronics_device_get(@f::text, @i::int)", P("f", farmId), P("i", id));

        public async Task<int> SaveDeviceAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_device_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by)));

        public async Task DeleteDeviceAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spelectronics_device_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> SearchDevicesAsync(string farmId, string query) =>
            JsonAsync("SELECT spelectronics_device_search(@f::text, @q::text)", P("f", farmId), P("q", query));

        public Task<string> QuickSellDeviceAsync(string farmId, int deviceId, decimal sellingPrice, string? customerName, string? customerPhone, string? paymentMethod, string? by) =>
            JsonAsync("SELECT spelectronics_device_quick_sell(@f::text, @d::int, @p::numeric, @cn::text, @cp::text, @pm::text, @b::text)",
                P("f", farmId), P("d", deviceId), P("p", sellingPrice), P("cn", customerName), P("cp", customerPhone), P("pm", paymentMethod), P("b", by));

        // ---- Repairs ----
        public Task<string> GetRepairsAsync(string farmId) =>
            JsonAsync("SELECT spelectronics_repair_list(@f::text)", P("f", farmId));

        public Task<string> GetRepairAsync(string farmId, int id) =>
            JsonAsync("SELECT spelectronics_repair_get(@f::text, @i::int)", P("f", farmId), P("i", id));

        public async Task<int> SaveRepairAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_repair_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by)));

        public async Task DeleteRepairAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spelectronics_repair_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public async Task<int> SaveRepairPartAsync(string farmId, int repairId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_repair_part_save(@f::text, @r::int, @d, @b::text)",
                P("f", farmId), P("r", repairId), J("d", data), P("b", by)));

        public async Task DeleteRepairPartAsync(string farmId, int partId) =>
            await ScalarAsync("SELECT spelectronics_repair_part_delete(@f::text, @i::int)", P("f", farmId), P("i", partId));

        // ---- Warranties ----
        public Task<string> GetWarrantiesAsync(string farmId) =>
            JsonAsync("SELECT spelectronics_warranty_list(@f::text)", P("f", farmId));

        public async Task<int> SaveWarrantyAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_warranty_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by)));

        public async Task ClaimWarrantyAsync(string farmId, int id, string? by) =>
            await ScalarAsync("SELECT spelectronics_warranty_claim(@f::text, @i::int, @b::text)",
                P("f", farmId), P("i", id), P("b", by));

        public async Task DeleteWarrantyAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spelectronics_warranty_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Trade-ins ----
        public Task<string> GetTradeInsAsync(string farmId) =>
            JsonAsync("SELECT spelectronics_tradein_list(@f::text)", P("f", farmId));

        public async Task<int> SaveTradeInAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_tradein_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by)));

        public async Task DeleteTradeInAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spelectronics_tradein_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Installments ----
        public Task<string> GetInstallmentsAsync(string farmId) =>
            JsonAsync("SELECT spelectronics_installment_list(@f::text)", P("f", farmId));

        public async Task<int> SaveInstallmentAsync(string farmId, int? id, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_installment_save(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", id), J("d", data), P("b", by)));

        public async Task<int> RecordInstallmentPaymentAsync(string farmId, int installmentId, JsonElement data, string? by) =>
            Convert.ToInt32(await ScalarAsync("SELECT spelectronics_installment_payment(@f::text, @i::int, @d, @b::text)",
                P("f", farmId), P("i", installmentId), J("d", data), P("b", by)));

        public async Task DeleteInstallmentAsync(string farmId, int id) =>
            await ScalarAsync("SELECT spelectronics_installment_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        // ---- Customer history ----
        public Task<string> GetCustomerHistoryAsync(string farmId, int customerId) =>
            JsonAsync("SELECT spelectronics_customer_history(@f::text, @c::int)", P("f", farmId), P("c", customerId));

        // ---- Dashboard & reports ----
        public Task<string> GetDashboardAsync(string farmId) =>
            JsonAsync("SELECT spelectronics_dashboard(@f::text)", P("f", farmId));

        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) =>
            JsonAsync("SELECT spelectronics_report(@f::text, @a::date, @z::date)",
                P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));
    }
}
