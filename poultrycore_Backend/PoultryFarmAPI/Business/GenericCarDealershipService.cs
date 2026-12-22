using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    // Phase 4 (724-727): the car dealership on the Generic engine. Every rule, lock, amount and
    // posting lives in the database (spgenericcar_* call the Generic purchase / sale / payment /
    // stock / cost functions); this class only passes JSON through, like the tracking service.
    // A rule refusal (SQLSTATE P0001) becomes a SaleRuleException (400 with the message); a preview
    // (SQLSTATE GPRVW) returns the result carried in DETAIL; a unique clash (23505) is explained.
    public interface IGenericCarDealershipService
    {
        Task<string> CallAsync(string sql, Action<NpgsqlParameterCollection> bind);
    }

    public class GenericCarDealershipService : IGenericCarDealershipService
    {
        private readonly string _cs;
        // A preview returns its result in the error DETAIL (SQLSTATE GPRVW). Npgsql hides DETAIL unless the
        // connection asks for it, so these calls ask for it; only the GPRVW detail is ever passed on.
        public GenericCarDealershipService(string connectionString) =>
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
                throw new SaleRuleException("CarDuplicate: Someone else just recorded the same car, reservation or sale. Refresh and check.", ex);
            }
            catch (PostgresException ex) when (ex.SqlState == "40P01" || ex.SqlState == "55P03")
            {
                throw new SaleRuleException("CarBusy: Someone else is working on the same car right now. Try again.", ex);
            }
        }

        public static NpgsqlParameter Text(string name, string? v) => new(name, NpgsqlDbType.Text) { Value = (object?)v ?? DBNull.Value };
        public static NpgsqlParameter Int(string name, int? v) => new(name, NpgsqlDbType.Integer) { Value = (object?)v ?? DBNull.Value };
        public static NpgsqlParameter Bool(string name, bool v) => new(name, NpgsqlDbType.Boolean) { Value = v };
        public static NpgsqlParameter Date(string name, DateTime v) => new(name, NpgsqlDbType.Date) { Value = v.Date };
        public static NpgsqlParameter Json(string name, JsonElement? v) =>
            new(name, NpgsqlDbType.Jsonb) { Value = v is null || v.Value.ValueKind is JsonValueKind.Undefined or JsonValueKind.Null ? "{}" : v.Value.GetRawText() };
    }
}
