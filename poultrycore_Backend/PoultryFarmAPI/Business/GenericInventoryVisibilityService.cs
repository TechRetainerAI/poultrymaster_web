using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    // 613: project-aware inventory visibility (read-only) and the change of an
    // approved purchase's project that also moves the line's eligible stock.
    // Every rule, quantity and money figure is in the database; this class
    // passes JSON through.
    public interface IGenericInventoryVisibilityService
    {
        Task<string> ScopeStockAsync(string farmId);
        Task<string> InventoryDetailsAsync(string farmId, int productId);
        Task<string> PurchaseProjectsAsync(string farmId, int purchaseId);
        Task<string> PurchaseProjectChangeAsync(string farmId, int purchaseId, JsonElement input, string? by, bool preview);
    }

    public class GenericInventoryVisibilityService : IGenericInventoryVisibilityService
    {
        private readonly string _cs;
        public GenericInventoryVisibilityService(string connectionString) => _cs = connectionString;

        private async Task<string> JsonAsync(string sql, Action<NpgsqlParameterCollection> bind)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd.Parameters);
            try { return (await cmd.ExecuteScalarAsync())?.ToString() ?? "null"; }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        public Task<string> ScopeStockAsync(string farmId)
            => JsonAsync("SELECT spgenericstock_byscope(@F, NULL)::text", p => p.AddWithValue("F", farmId));

        public Task<string> InventoryDetailsAsync(string farmId, int productId)
            => JsonAsync("SELECT spgenericstock_inventorydetails(@F, @P)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("P", productId); });

        public Task<string> PurchaseProjectsAsync(string farmId, int purchaseId)
            => JsonAsync("SELECT spgenericpurchase_reassignments(@F, @P)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("P", purchaseId); });

        public Task<string> PurchaseProjectChangeAsync(string farmId, int purchaseId, JsonElement input, string? by, bool preview)
            => JsonAsync("SELECT spgenericpurchase_projectchange(@F, @P, @I, @B, @V)::text", p =>
            {
                p.AddWithValue("F", farmId); p.AddWithValue("P", purchaseId);
                p.Add(new NpgsqlParameter("I", NpgsqlDbType.Jsonb) { Value = input.GetRawText() });
                p.Add(new NpgsqlParameter("B", NpgsqlDbType.Text) { Value = (object?)by ?? DBNull.Value });
                p.AddWithValue("V", preview);
            });
    }
}
