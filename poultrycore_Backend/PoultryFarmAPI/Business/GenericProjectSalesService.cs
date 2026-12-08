using System.Text.Json;
using Npgsql;
using NpgsqlTypes;

namespace PoultryFarmAPIWeb.Business
{
    // 608-611: project-aware sales and downstream. Sale returns against the
    // actual line (609), paying one project's part of a sale / purchase (610),
    // stock flow by scope (610) and the project dashboard (611). Every rule,
    // amount and scope check is in the database; this class passes JSON through.
    public interface IGenericProjectSalesService
    {
        Task<string> SaleReturnsAsync(string farmId, int saleId);
        Task<string> SaleReturnAsync(string farmId, int saleId, JsonElement input, string? by, bool preview);
        Task<string> PaymentSplitsAsync(string farmId, string side, int paymentId);
        Task<string> SetPaymentSplitAsync(string farmId, string side, int paymentId, int documentId, JsonElement splits, string? by);
        Task<string> ScopeFlowsAsync(string farmId, int productId);
        Task<string> ProjectDashboardAsync(string farmId, int? projectId, DateTime from, DateTime to);
    }

    public class GenericProjectSalesService : IGenericProjectSalesService
    {
        private readonly string _cs;
        public GenericProjectSalesService(string connectionString) => _cs = connectionString;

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
        private static NpgsqlParameter Jsonb(string name, JsonElement v) => new(name, NpgsqlDbType.Jsonb) { Value = v.GetRawText() };

        public Task<string> SaleReturnsAsync(string farmId, int saleId)
            => JsonAsync("SELECT spgenericsale_returns(@F, @S)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("S", saleId); });

        public Task<string> SaleReturnAsync(string farmId, int saleId, JsonElement input, string? by, bool preview)
            => JsonAsync("SELECT spgenericsale_return(@F, @S, @I, @B, @V)::text", p =>
            {
                p.AddWithValue("F", farmId); p.AddWithValue("S", saleId); p.Add(Jsonb("I", input));
                p.Add(Text("B", by)); p.AddWithValue("V", preview);
            });

        public Task<string> PaymentSplitsAsync(string farmId, string side, int paymentId)
            => JsonAsync("SELECT fngenericpayment_projectsplits(@F, @D, @P)::text", p =>
            {
                p.AddWithValue("F", farmId); p.Add(Text("D", side)); p.AddWithValue("P", paymentId);
            });

        public Task<string> SetPaymentSplitAsync(string farmId, string side, int paymentId, int documentId, JsonElement splits, string? by)
            => JsonAsync("SELECT spgenericpayment_setprojectsplit(@F, @D, @P, @C, @S, @B)::text", p =>
            {
                p.AddWithValue("F", farmId); p.Add(Text("D", side)); p.AddWithValue("P", paymentId);
                p.AddWithValue("C", documentId); p.Add(Jsonb("S", splits)); p.Add(Text("B", by));
            });

        public Task<string> ScopeFlowsAsync(string farmId, int productId)
            => JsonAsync("SELECT spgenericstock_scopeflows(@F, @P)::text", p => { p.AddWithValue("F", farmId); p.AddWithValue("P", productId); });

        public Task<string> ProjectDashboardAsync(string farmId, int? projectId, DateTime from, DateTime to)
            => JsonAsync("SELECT spgenericproject_dashboard(@F, @P, @A, @Z)::text", p =>
            {
                p.AddWithValue("F", farmId);
                p.Add(new NpgsqlParameter("P", NpgsqlDbType.Integer) { Value = (object?)projectId ?? DBNull.Value });
                p.Add(new NpgsqlParameter("A", NpgsqlDbType.Date) { Value = from.Date });
                p.Add(new NpgsqlParameter("Z", NpgsqlDbType.Date) { Value = to.Date });
            });
    }
}
