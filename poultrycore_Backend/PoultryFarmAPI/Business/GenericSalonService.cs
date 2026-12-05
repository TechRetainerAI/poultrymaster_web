// Generic Salon (migration 561). Thin service: JSONB pass-through.
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericSalonService
    {
        Task<string> GetTreatmentsAsync(string farmId);
        Task<int> SaveTreatmentAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteTreatmentAsync(string farmId, int id);
        Task<string> GetAppointmentsAsync(string farmId);
        Task<int> SaveAppointmentAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteAppointmentAsync(string farmId, int id);
        Task<string> GetStylistsAsync(string farmId);
        Task<int> SaveStylistAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteStylistAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
    }

    public class GenericSalonService : IGenericSalonService
    {
        private readonly string _cs;
        public GenericSalonService(string cs) => _cs = cs;
        private static object Db(object? v) => v ?? DBNull.Value;
        private async Task<object?> ScalarAsync(string sql, params (string name, object value, NpgsqlDbType? type)[] ps)
        {
            await using var cn = new NpgsqlConnection(_cs); await cn.OpenAsync();
            await using var cmd = cn.CreateCommand(); cmd.CommandText = sql;
            foreach (var (n, v, t) in ps) { var p = cmd.Parameters.AddWithValue(n, Db(v)); if (t.HasValue) p.NpgsqlDbType = t.Value; }
            return await cmd.ExecuteScalarAsync();
        }
        private async Task<string> JsonAsync(string sql, params (string name, object value, NpgsqlDbType? type)[] ps)
        { var r = await ScalarAsync(sql, ps); return r?.ToString() ?? "[]"; }
        private static (string, object, NpgsqlDbType?) P(string n, object? v, NpgsqlDbType? t = null) => (n, v ?? DBNull.Value, t);
        private static (string, object, NpgsqlDbType?) J(string n, JsonElement d) => (n, d.GetRawText(), NpgsqlDbType.Jsonb);

        public Task<string> GetTreatmentsAsync(string farmId) => JsonAsync("SELECT spsalon_treatment_list(@f::text)", P("f", farmId));
        public async Task<int> SaveTreatmentAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spsalon_treatment_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteTreatmentAsync(string farmId, int id) => await ScalarAsync("SELECT spsalon_treatment_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetAppointmentsAsync(string farmId) => JsonAsync("SELECT spsalon_appointment_list(@f::text)", P("f", farmId));
        public async Task<int> SaveAppointmentAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spsalon_appointment_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteAppointmentAsync(string farmId, int id) => await ScalarAsync("SELECT spsalon_appointment_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetStylistsAsync(string farmId) => JsonAsync("SELECT spsalon_stylist_list(@f::text)", P("f", farmId));
        public async Task<int> SaveStylistAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spsalon_stylist_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteStylistAsync(string farmId, int id) => await ScalarAsync("SELECT spsalon_stylist_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetDashboardAsync(string farmId) => JsonAsync("SELECT spsalon_dashboard(@f::text)", P("f", farmId));
        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) => JsonAsync("SELECT spsalon_report(@f::text, @a::date, @z::date)", P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));
    }
}
