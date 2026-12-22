using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    // 701+: Generic Advanced Inventory Tracking (Quantity / Batch / Serial).
    // Every rule, lock and amount lives in the database (fngenericinventory_*,
    // spgenericinventory_*, spgenericproduct_settracking / _converttracking);
    // this class only passes JSON through. A preview runs the real posting and
    // rolls it back (SQLSTATE GPRVW carries the result in DETAIL).
    public interface IGenericInventoryTrackingService
    {
        Task<string> CallAsync(string sql, Action<NpgsqlParameterCollection> bind);
    }

    public class GenericInventoryTrackingService : IGenericInventoryTrackingService
    {
        private readonly string _cs;
        // A preview returns its result in the error DETAIL (SQLSTATE GPRVW). Npgsql hides DETAIL unless the
        // connection asks for it, so these calls ask for it; only the GPRVW detail is ever passed on.
        public GenericInventoryTrackingService(string connectionString) =>
            _cs = new NpgsqlConnectionStringBuilder(connectionString) { IncludeErrorDetail = true }.ConnectionString;

        public async Task<string> CallAsync(string sql, Action<NpgsqlParameterCollection> bind)
        {
            await using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            bind(cmd.Parameters);
            try { return (await cmd.ExecuteScalarAsync())?.ToString() ?? "null"; }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
            catch (PostgresException ex) when (ex.SqlState == "GPRVW") { return string.IsNullOrEmpty(ex.Detail) ? "{}" : ex.Detail!; }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                throw new SaleRuleException("DuplicateUnit: That identifier is already recorded.", ex);
            }
        }

        public static NpgsqlParameter Text(string name, string? v) => new(name, NpgsqlDbType.Text) { Value = (object?)v ?? DBNull.Value };
        public static NpgsqlParameter Int(string name, int? v) => new(name, NpgsqlDbType.Integer) { Value = (object?)v ?? DBNull.Value };
        public static NpgsqlParameter Bool(string name, bool v) => new(name, NpgsqlDbType.Boolean) { Value = v };
        public static NpgsqlParameter Json(string name, JsonElement? v) =>
            new(name, NpgsqlDbType.Jsonb) { Value = v is null || v.Value.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null ? DBNull.Value : v.Value.GetRawText() };
    }
}
