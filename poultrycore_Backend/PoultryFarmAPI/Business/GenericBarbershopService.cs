// Generic Barbershop (migration 561). Thin service: JSONB pass-through.
using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericBarbershopService
    {
        Task<string> GetServicesAsync(string farmId);
        Task<int> SaveServiceAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteServiceAsync(string farmId, int id);
        Task<string> GetAppointmentsAsync(string farmId);
        Task<int> SaveAppointmentAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteAppointmentAsync(string farmId, int id);
        Task<string> GetWalkinsAsync(string farmId);
        Task<int> SaveWalkinAsync(string farmId, int? id, JsonElement data, string? by);
        Task DeleteWalkinAsync(string farmId, int id);
        Task<string> GetDashboardAsync(string farmId);
        Task<string> GetReportAsync(string farmId, DateTime from, DateTime to);
        // 745: Loyalty
        Task<string> GetLoyaltyAsync(string farmId, int customerId);
        Task<string> IncrementLoyaltyAsync(string farmId, int customerId);
        Task RedeemLoyaltyAsync(string farmId, int customerId);
        Task<string> GetLoyaltySettingsAsync(string farmId);
        Task<int> SaveLoyaltySettingsAsync(string farmId, JsonElement data);
        Task<string> GetLoyaltyListAsync(string farmId);
        // 746: Memberships
        Task<string> GetMembershipPlansAsync(string farmId);
        Task<int> SaveMembershipPlanAsync(string farmId, int? id, JsonElement data);
        Task DeleteMembershipPlanAsync(string farmId, int id);
        Task<string> GetMembershipsAsync(string farmId);
        Task<int> SaveMembershipAsync(string farmId, int? id, JsonElement data);
        Task<string> CheckMembershipAsync(string farmId, int customerId);
        Task UseMembershipVisitAsync(string farmId, int membershipId);
    }

    public class GenericBarbershopService : IGenericBarbershopService
    {
        private readonly string _cs;
        public GenericBarbershopService(string cs) => _cs = cs;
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

        public Task<string> GetServicesAsync(string farmId) => JsonAsync("SELECT spbarbershop_service_list(@f::text)", P("f", farmId));
        public async Task<int> SaveServiceAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbarbershop_service_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteServiceAsync(string farmId, int id) => await ScalarAsync("SELECT spbarbershop_service_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetAppointmentsAsync(string farmId) => JsonAsync("SELECT spbarbershop_appointment_list(@f::text)", P("f", farmId));
        public async Task<int> SaveAppointmentAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbarbershop_appointment_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteAppointmentAsync(string farmId, int id) => await ScalarAsync("SELECT spbarbershop_appointment_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetWalkinsAsync(string farmId) => JsonAsync("SELECT spbarbershop_walkin_list(@f::text)", P("f", farmId));
        public async Task<int> SaveWalkinAsync(string farmId, int? id, JsonElement data, string? by) => Convert.ToInt32(await ScalarAsync("SELECT spbarbershop_walkin_save(@f::text, @i::int, @d, @b::text)", P("f", farmId), P("i", id), J("d", data), P("b", by)));
        public async Task DeleteWalkinAsync(string farmId, int id) => await ScalarAsync("SELECT spbarbershop_walkin_delete(@f::text, @i::int)", P("f", farmId), P("i", id));

        public Task<string> GetDashboardAsync(string farmId) => JsonAsync("SELECT spbarbershop_dashboard(@f::text)", P("f", farmId));
        public Task<string> GetReportAsync(string farmId, DateTime from, DateTime to) => JsonAsync("SELECT spbarbershop_report(@f::text, @a::date, @z::date)", P("f", farmId), ("a", from.Date, null), ("z", to.Date, null));

        // 745: Loyalty
        public Task<string> GetLoyaltyAsync(string farmId, int customerId) => JsonAsync("SELECT spbarbershop_loyalty_get(@f::text, @c::int)", P("f", farmId), P("c", customerId));
        public Task<string> IncrementLoyaltyAsync(string farmId, int customerId) => JsonAsync("SELECT spbarbershop_loyalty_increment(@f::text, @c::int)", P("f", farmId), P("c", customerId));
        public async Task RedeemLoyaltyAsync(string farmId, int customerId) => await ScalarAsync("SELECT spbarbershop_loyalty_redeem(@f::text, @c::int)", P("f", farmId), P("c", customerId));
        public Task<string> GetLoyaltySettingsAsync(string farmId) => JsonAsync("SELECT spbarbershop_loyalty_settings_get(@f::text)", P("f", farmId));
        public async Task<int> SaveLoyaltySettingsAsync(string farmId, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spbarbershop_loyalty_settings_save(@f::text, @d)", P("f", farmId), J("d", data)));
        public Task<string> GetLoyaltyListAsync(string farmId) => JsonAsync("SELECT spbarbershop_loyalty_list(@f::text)", P("f", farmId));

        // 746: Memberships
        public Task<string> GetMembershipPlansAsync(string farmId) => JsonAsync("SELECT spbarbershop_membership_plan_list(@f::text)", P("f", farmId));
        public async Task<int> SaveMembershipPlanAsync(string farmId, int? id, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spbarbershop_membership_plan_save(@f::text, @i::int, @d)", P("f", farmId), P("i", id), J("d", data)));
        public async Task DeleteMembershipPlanAsync(string farmId, int id) => await ScalarAsync("SELECT spbarbershop_membership_plan_delete(@f::text, @i::int)", P("f", farmId), P("i", id));
        public Task<string> GetMembershipsAsync(string farmId) => JsonAsync("SELECT spbarbershop_membership_list(@f::text)", P("f", farmId));
        public async Task<int> SaveMembershipAsync(string farmId, int? id, JsonElement data) => Convert.ToInt32(await ScalarAsync("SELECT spbarbershop_membership_save(@f::text, @i::int, @d)", P("f", farmId), P("i", id), J("d", data)));
        public Task<string> CheckMembershipAsync(string farmId, int customerId) => JsonAsync("SELECT spbarbershop_membership_check(@f::text, @c::int)", P("f", farmId), P("c", customerId));
        public async Task UseMembershipVisitAsync(string farmId, int membershipId) => await ScalarAsync("SELECT spbarbershop_membership_use_visit(@f::text, @m::int)", P("f", farmId), P("m", membershipId));
    }
}
