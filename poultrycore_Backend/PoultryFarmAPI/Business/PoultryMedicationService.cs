// Medications & Vaccinations (migrations 538 + 539). Orchestration only: every
// stock movement, lot draw, cost and consumption expense happens inside the
// database -- administrations become medication lines on production records
// (the one path stock leaves by), disposals go through the Stock Movements post.
// Reads come back as JSON built by Postgres (column names as the functions
// return them), so this file only passes parameters through.

using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    public interface IPoultryMedicationService
    {
        Task<string> SummaryAsync(string farmId);
        Task<string> StockAsync(string farmId);
        Task<string> LotsAsync(string farmId, int? itemId, bool includeEmpty);
        Task<string> UsableLotsAsync(string farmId, int itemId, DateTime date);
        Task<string> LotEventsAsync(string farmId, int lotId);
        Task SetLotDetailsAsync(string farmId, int lotId, string? lotNumber, DateTime? expiryDate, string? storageLocation, string by);
        Task SetLotStatusAsync(string farmId, int lotId, string status, string? reason, string by);
        Task<string> DisposeLotAsync(string farmId, int lotId, decimal quantity, string kind, string? note, DateTime? date, string? requestKey, string by);
        Task SaveSettingsAsync(string farmId, int expiryWarningDays, string by);
        Task SaveProductDetailsAsync(string farmId, int itemId, JsonElement details, string by);
        /// <summary>552: medicine pictures (up to 3 each, in order), and replacing a medicine's set.</summary>
        Task<string> ImagesAsync(string farmId);
        Task SetImagesAsync(string farmId, int itemId, string[] imageUrls, string by);
        Task<string> FlockOptionsAsync(string farmId, DateTime date);
        Task<int> PostAdministrationAsync(string farmId, JsonElement payload, string by);
        Task ReverseAdministrationAsync(string farmId, int id, string reason, string by);
        Task<string> AdministrationsAsync(string farmId, DateTime? from, DateTime? to, int? flockId, int? healthRecordId);
        Task<string> AdministrationDetailAsync(string farmId, int id);
        Task<string> VaccinationPlanAsync(string farmId);
        Task<string> VaccinationHistoryAsync(string farmId, DateTime? from, DateTime? to);
        Task SetMilestoneItemAsync(string farmId, int milestoneId, int? itemId);
        Task<string> WithdrawalStatusAsync(string farmId, DateTime? date);
        Task<string> EggWithdrawalAsync(string farmId, DateTime date);
        Task<string> CostByFlockAsync(string farmId, DateTime from, DateTime to);
        Task<string> CostSummaryAsync(string farmId, DateTime from, DateTime to);
        Task<string> UnallocatedAsync(string farmId, DateTime from, DateTime to);
        Task<string> FlockTimelineAsync(string farmId, int flockId, DateTime? from, DateTime? to);
    }

    public class PoultryMedicationService : IPoultryMedicationService
    {
        private readonly string _cs;
        public PoultryMedicationService(string cs) => _cs = cs;

        // ---- helpers ---------------------------------------------------------

        /// <summary>Runs "SELECT ... FROM fn(...)" and returns the rows as a JSON array.</summary>
        private async Task<string> Rows(string fromSql, params (string name, object? value, NpgsqlDbType type)[] ps)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand($"SELECT COALESCE(jsonb_agg(to_jsonb(x)), '[]'::jsonb)::text FROM {fromSql} x", c);
            foreach (var (name, value, type) in ps) cmd.Parameters.Add(new NpgsqlParameter(name, type) { Value = value ?? DBNull.Value });
            await c.OpenAsync();
            return (string)(await cmd.ExecuteScalarAsync() ?? "[]");
        }

        private async Task<string> Scalar(string sql, params (string name, object? value, NpgsqlDbType type)[] ps)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value, type) in ps) cmd.Parameters.Add(new NpgsqlParameter(name, type) { Value = value ?? DBNull.Value });
            await c.OpenAsync();
            var v = await cmd.ExecuteScalarAsync();
            return v is null or DBNull ? "null" : v.ToString()!;
        }

        private async Task Exec(string sql, params (string name, object? value, NpgsqlDbType type)[] ps)
        {
            using var c = new NpgsqlConnection(_cs);
            using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value, type) in ps) cmd.Parameters.Add(new NpgsqlParameter(name, type) { Value = value ?? DBNull.Value });
            await c.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        private static (string, object?, NpgsqlDbType) Farm(string farmId) => ("f", farmId, NpgsqlDbType.Text);
        private static (string, object?, NpgsqlDbType) D(string n, DateTime? d) => (n, d?.Date, NpgsqlDbType.Date);
        private static (string, object?, NpgsqlDbType) I(string n, int? v) => (n, v, NpgsqlDbType.Integer);
        private static (string, object?, NpgsqlDbType) T(string n, string? v) => (n, v, NpgsqlDbType.Text);

        // ---- stock -----------------------------------------------------------

        public Task<string> SummaryAsync(string farmId)
            => Scalar("SELECT sppoultrymedication_summary(@f)::text", Farm(farmId));

        public Task<string> StockAsync(string farmId)
            => Rows("sppoultrymedication_stock(@f)", Farm(farmId));

        public Task<string> LotsAsync(string farmId, int? itemId, bool includeEmpty)
            => Rows("sppoultrymedication_lots(@f, @i, @e)", Farm(farmId), I("i", itemId), ("e", includeEmpty, NpgsqlDbType.Boolean));

        public Task<string> UsableLotsAsync(string farmId, int itemId, DateTime date)
            => Rows("sppoultrymedication_usablelots(@f, @i, @d)", Farm(farmId), I("i", itemId), D("d", date));

        public Task<string> LotEventsAsync(string farmId, int lotId)
            => Rows("(SELECT e.eventtype, e.fromstatus, e.tostatus, e.detail, e.reason, e.actor, e.createdatutc FROM poultryrawmateriallotevents e WHERE e.farmid = @f AND e.poultryrawmaterialpurchaseid = @i ORDER BY e.createdatutc DESC)",
                    Farm(farmId), I("i", lotId));

        public Task SetLotDetailsAsync(string farmId, int lotId, string? lotNumber, DateTime? expiryDate, string? storageLocation, string by)
            => Exec("SELECT sppoultrymedication_setlotdetails(@f, @i, @n, @d, @l, @b)",
                    Farm(farmId), I("i", lotId), T("n", lotNumber), D("d", expiryDate), T("l", storageLocation), T("b", by));

        public Task SetLotStatusAsync(string farmId, int lotId, string status, string? reason, string by)
            => Exec("SELECT sppoultrymedication_setlotstatus(@f, @i, @s, @r, @b)",
                    Farm(farmId), I("i", lotId), T("s", status), T("r", reason), T("b", by));

        public Task<string> DisposeLotAsync(string farmId, int lotId, decimal quantity, string kind, string? note, DateTime? date, string? requestKey, string by)
            => Scalar("SELECT sppoultrymedication_disposelot(@f, @i, @q, @k, @n, @d, @rk, @b)::text",
                      Farm(farmId), I("i", lotId), ("q", quantity, NpgsqlDbType.Numeric), T("k", kind), T("n", note),
                      D("d", date), T("rk", requestKey), T("b", by));

        public Task SaveProductDetailsAsync(string farmId, int itemId, JsonElement details, string by)
            => Exec("SELECT sppoultrymedication_saveproductdetails(@f, @i, @d, @b)",
                    Farm(farmId), I("i", itemId), ("d", details.GetRawText(), NpgsqlDbType.Jsonb), T("b", by));

        public Task<string> ImagesAsync(string farmId)
            => Rows("sppoultrymedication_images(@f)", Farm(farmId));

        public Task SetImagesAsync(string farmId, int itemId, string[] imageUrls, string by)
            => Exec("SELECT sppoultrymedication_setimages(@f, @i, @u, @b)",
                    Farm(farmId), I("i", itemId), ("u", System.Text.Json.JsonSerializer.Serialize(imageUrls), NpgsqlDbType.Jsonb), T("b", by));

        public Task SaveSettingsAsync(string farmId, int expiryWarningDays, string by)
            => Exec("SELECT sppoultrymedication_savesettings(@f, @w, @b)", Farm(farmId), I("w", expiryWarningDays), T("b", by));

        // ---- administrations -------------------------------------------------

        public Task<string> FlockOptionsAsync(string farmId, DateTime date)
            => Rows("sppoultrymedadmin_flockoptions(@f, @d)", Farm(farmId), D("d", date));

        public async Task<int> PostAdministrationAsync(string farmId, JsonElement payload, string by)
        {
            var id = await Scalar("SELECT sppoultrymedadmin_post(@f, @p, @b)::text",
                                  Farm(farmId), ("p", payload.GetRawText(), NpgsqlDbType.Jsonb), T("b", by));
            return int.Parse(id);
        }

        public Task ReverseAdministrationAsync(string farmId, int id, string reason, string by)
            => Exec("SELECT sppoultrymedadmin_reverse(@f, @i, @r, @b)", Farm(farmId), I("i", id), T("r", reason), T("b", by));

        public Task<string> AdministrationsAsync(string farmId, DateTime? from, DateTime? to, int? flockId, int? healthRecordId)
            => Rows("sppoultrymedadmin_list(@f, @a, @z, @fl, @h)", Farm(farmId), D("a", from), D("z", to), I("fl", flockId), I("h", healthRecordId));

        public Task<string> AdministrationDetailAsync(string farmId, int id)
            => Scalar("SELECT sppoultrymedadmin_detail(@f, @i)::text", Farm(farmId), I("i", id));

        // ---- planner ---------------------------------------------------------

        public Task<string> VaccinationPlanAsync(string farmId)
            => Rows("sppoultrymedication_vaccinationplan(@f)", Farm(farmId));

        public Task<string> VaccinationHistoryAsync(string farmId, DateTime? from, DateTime? to)
            => Rows("sppoultrymedication_vaccinationhistory(@f, @a, @z)", Farm(farmId), D("a", from), D("z", to));

        public Task SetMilestoneItemAsync(string farmId, int milestoneId, int? itemId)
            => Exec("SELECT sppoultrymedication_setmilestoneitem(@f, @m, @i)", Farm(farmId), I("m", milestoneId), I("i", itemId));

        // ---- withdrawal and reports ------------------------------------------

        public Task<string> WithdrawalStatusAsync(string farmId, DateTime? date)
            => Rows("sppoultrymedication_withdrawalstatus(@f, @d)", Farm(farmId), D("d", date));

        public Task<string> EggWithdrawalAsync(string farmId, DateTime date)
            => Rows("fnpoultryflock_eggwithdrawal(@f, @d)", Farm(farmId), D("d", date));

        public Task<string> CostByFlockAsync(string farmId, DateTime from, DateTime to)
            => Rows("sppoultrymedication_costbyflock(@f, @a, @z)", Farm(farmId), D("a", from), D("z", to));

        public Task<string> CostSummaryAsync(string farmId, DateTime from, DateTime to)
            => Rows("sppoultrymedication_costsummary(@f, @a, @z)", Farm(farmId), D("a", from), D("z", to));

        public Task<string> UnallocatedAsync(string farmId, DateTime from, DateTime to)
            => Rows("sppoultrymedication_unallocated(@f, @a, @z)", Farm(farmId), D("a", from), D("z", to));

        public Task<string> FlockTimelineAsync(string farmId, int flockId, DateTime? from, DateTime? to)
            => Rows("sppoultrymedication_flocktimeline(@f, @fl, @a, @z)", Farm(farmId), I("fl", flockId), D("a", from), D("z", to));
    }
}
