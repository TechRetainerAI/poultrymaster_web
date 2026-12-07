using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    // 574: Generic Stock Movements -- manual movements (add / remove / physical
    // count / opening inventory), their financial preview, exact reversal and
    // purchase inventory usage. Every rule, amount and lock is in the database
    // functions (spgenericstockmove_*); this class only passes JSON through.
    // A preview runs the real posting and rolls it back, so it cannot disagree
    // with the post. Independent of every other company type.
    public interface IGenericStockMovementService
    {
        Task<string> ListAsync(string farmId, DateTime? from, DateTime? to);
        Task<string> DetailAsync(string farmId, int movementId);
        Task<string> SourcesAsync(string farmId, int productId);
        Task<string> PostAsync(string farmId, JsonElement input, string? by, bool preview);
        Task<string> ReversalStateAsync(string farmId, int movementId);
        Task<string> ReverseAsync(string farmId, int movementId, string? reason, string? by, bool preview, string? expectedFingerprint);
        Task<string> PurchaseUsageAsync(string farmId, int purchaseId);
        Task<string> GetSettingsAsync(string farmId);
        Task<string> SaveSettingsAsync(string farmId, bool requireApproval, string? by);
    }

    public class GenericStockMovementService : IGenericStockMovementService
    {
        private readonly string _cs;
        public GenericStockMovementService(string connectionString) => _cs = connectionString;

        private async Task<string> JsonAsync(string sql, Action<NpgsqlParameterCollection> bind)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd.Parameters);
            try { return (await cmd.ExecuteScalarAsync())?.ToString() ?? "null"; }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        private static NpgsqlParameter Text(string name, string? v) => new(name, NpgsqlDbType.Text) { Value = (object?)v ?? DBNull.Value };

        public Task<string> ListAsync(string farmId, DateTime? from, DateTime? to)
            => JsonAsync("SELECT spgenericstockmove_list(@F, @FR, @TO)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.Add(new NpgsqlParameter("FR", NpgsqlDbType.Timestamp) { Value = (object?)from ?? DBNull.Value });
                p.Add(new NpgsqlParameter("TO", NpgsqlDbType.Timestamp) { Value = (object?)to ?? DBNull.Value });
            });

        public Task<string> DetailAsync(string farmId, int movementId)
            => JsonAsync("SELECT spgenericstockmove_detail(@F, @M)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("M", movementId); });

        public Task<string> SourcesAsync(string farmId, int productId)
            => JsonAsync("SELECT spgenericstockmove_sources(@F, @P)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("P", productId); });

        public Task<string> PostAsync(string farmId, JsonElement input, string? by, bool preview)
            => JsonAsync("SELECT spgenericstockmove_post(@F, @I, @B, @V)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.Add(new NpgsqlParameter("I", NpgsqlDbType.Jsonb) { Value = input.GetRawText() });
                p.Add(Text("B", by));
                p.AddWithValue("V", preview);
            });

        public Task<string> ReversalStateAsync(string farmId, int movementId)
            => JsonAsync("SELECT fngenericstockmove_reversalstate(@F, @M)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("M", movementId); });

        public Task<string> ReverseAsync(string farmId, int movementId, string? reason, string? by, bool preview, string? expectedFingerprint)
            => JsonAsync("SELECT spgenericstockmove_reverse(@F, @M, @R, @B, @V, @X)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.AddWithValue("M", movementId);
                p.Add(Text("R", reason));
                p.Add(Text("B", by));
                p.AddWithValue("V", preview);
                p.Add(Text("X", expectedFingerprint));
            });

        public Task<string> PurchaseUsageAsync(string farmId, int purchaseId)
            => JsonAsync("SELECT fngenericpurchase_usage(@F, @P)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("P", purchaseId); });

        public Task<string> GetSettingsAsync(string farmId)
            => JsonAsync("SELECT spgenericstockmove_settings_get(@F)::text", p => p.AddWithValue("F", farmId));

        public Task<string> SaveSettingsAsync(string farmId, bool requireApproval, string? by)
            => JsonAsync("SELECT spgenericstockmove_settings_save(@F, @R, @B)::text", p =>
            {
                p.AddWithValue("F", farmId); p.AddWithValue("R", requireApproval); p.Add(Text("B", by));
            });
    }
}
