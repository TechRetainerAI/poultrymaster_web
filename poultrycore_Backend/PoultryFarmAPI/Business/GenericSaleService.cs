using System.Data;
using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public class GenericSaleService : IGenericSaleService
    {
        private readonly string _connectionString;
        public GenericSaleService(string connectionString) => _connectionString = connectionString;

        // 697: receipts. Evidence only (no money moves), so any status.
        public async Task<string> GetReceiptsAsync(int id, string farmId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenericsale_getreceipts(p_farmid => @FarmId::text, p_saleid => @Id::int)::text", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            var o = await cmd.ExecuteScalarAsync();
            return o is null || o is DBNull ? "[]" : (string)o;
        }

        public async Task<string> SetReceiptsAsync(int id, string farmId, string receiptsJson, string? by)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericsale_setreceipts(p_farmid => @FarmId::text, p_saleid => @Id::int, p_receipts => @Receipts::jsonb, p_by => @By::text)::text", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Receipts", receiptsJson);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            var o = await cmd.ExecuteScalarAsync();
            return o is null || o is DBNull ? "[]" : (string)o;
        }

        // ====================================================================
        // Reads
        // ====================================================================
        public async Task<List<GenericSaleModel>> GetAllAsync(string farmId, string? status)
        {
            var list = new List<GenericSaleModel>();
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericsale_getall(p_farmid => @FarmId::text, p_status => @Status::text)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Status", (object?)status ?? DBNull.Value);

            await conn.OpenAsync();
            using var reader = await cmd.ExecuteReaderAsync();
            while (await reader.ReadAsync()) list.Add(ReadSaleHeader(reader));
            return list;
        }

        public async Task<GenericSaleModel?> GetByIdAsync(int id, string farmId)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericsale_getbyid_rs1(p_genericsaleid => @GenericSaleId::int, p_farmid => @FarmId::text); SELECT * FROM spgenericsale_getbyid_rs2(p_genericsaleid => @GenericSaleId::int, p_farmid => @FarmId::text)", conn);
            cmd.Parameters.AddWithValue("@GenericSaleId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);

            await conn.OpenAsync();
            using var reader = await cmd.ExecuteReaderAsync();

            GenericSaleModel? sale = null;
            if (await reader.ReadAsync()) sale = ReadSaleHeader(reader);
            if (sale is null) return null;

            // Result set 2: items
            if (await reader.NextResultAsync())
            {
                while (await reader.ReadAsync()) sale.Items.Add(ReadSaleItem(reader));
            }
            await reader.CloseAsync();
            // 530: the credit applied on the sale (not in getbyid_rs1), so editing a Draft keeps it.
            using var credit = new NpgsqlCommand("SELECT COALESCE(applycreditamount, 0) FROM genericsales WHERE genericsaleid = @Id AND farmid = @FarmId", conn);
            credit.Parameters.AddWithValue("@Id", id);
            credit.Parameters.AddWithValue("@FarmId", farmId);
            sale.ApplyCreditAmount = Convert.ToDecimal(await credit.ExecuteScalarAsync() ?? 0m);
            return sale;
        }

        // ====================================================================
        // Insert (Draft) with items via TVP
        // ====================================================================
        public async Task<int> InsertAsync(string farmId, GenericSaleCreateRequest req, string? createdBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            var projectCall = "spgenericsale_insert(p_farmid => @FarmId::text, p_saledate => @SaleDate::timestamp, p_genericcustomerid => @GenericCustomerId::int, p_branchid => @BranchId::int, p_salestype => @SalesType::text, p_saleschannel => @SalesChannel::text, p_salespersonstaffid => @SalespersonStaffId::int, p_headerdiscountamount => @HeaderDiscountAmount::numeric, p_taxamount => @TaxAmount::numeric, p_amountpaid => @AmountPaid::numeric, p_paymentmethod => @PaymentMethod::text, p_genericcashaccountid => @GenericCashAccountId::int, p_receiptnumber => @ReceiptNumber::text, p_notes => @Notes::text, p_createdby => @CreatedBy::text, p_items => @Items::jsonb, p_applycreditamount => @ApplyCreditAmount::numeric, p_taxinclusive => @TaxInclusive::boolean)";
            using var cmd = new NpgsqlCommand(GenericProjectAttach.Has(req.Projects)
                ? GenericProjectAttach.WrapInsert(projectCall, "Sale")
                : "SELECT * FROM " + projectCall, conn);
            if (GenericProjectAttach.Has(req.Projects)) GenericProjectAttach.AddParams(cmd, farmId, req.Projects, createdBy);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@SaleDate", (object?)req.SaleDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@GenericCustomerId", (object?)req.GenericCustomerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@BranchId", (object?)req.BranchId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SalesType", req.SalesType);
            cmd.Parameters.AddWithValue("@SalesChannel", (object?)req.SalesChannel ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SalespersonStaffId", (object?)req.SalespersonStaffId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@HeaderDiscountAmount", req.HeaderDiscountAmount);
            cmd.Parameters.AddWithValue("@TaxAmount", req.TaxAmount);
            cmd.Parameters.AddWithValue("@AmountPaid", req.AmountPaid);
            cmd.Parameters.AddWithValue("@PaymentMethod", (object?)req.PaymentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@GenericCashAccountId", (object?)req.GenericCashAccountId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ReceiptNumber", (object?)req.ReceiptNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Notes", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CreatedBy", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ApplyCreditAmount", req.ApplyCreditAmount);
            cmd.Parameters.AddWithValue("@TaxInclusive", (object?)req.TaxInclusive ?? DBNull.Value);

            // Items: the SQL Server TVP (dbo.GenericSaleItemTvp) became a jsonb
            // array read with jsonb_to_recordset, so keys must be lowercase.
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlTypes.NpgsqlDbType.Jsonb)
            {
                Value = BuildItemsJson(req.Items),
            });

            await conn.OpenAsync();
            // 485: a correcting sale is saved and linked to the reversed sale in
            // ONE transaction -- a refused link leaves no orphan draft behind.
            await using var tx = await conn.BeginTransactionAsync();
            cmd.Transaction = tx;
            var newId = Convert.ToInt32(await cmd.ExecuteScalarAsync());
            if (req.CorrectsSaleId is int corrects && corrects > 0)
            {
                try
                {
                    await using var link = new NpgsqlCommand(
                        "SELECT spgenericsale_linkcorrection(p_farmid => @FarmId::text, p_newsaleid => @New::int, p_correctssaleid => @Old::int, p_by => @By::text)", conn, tx);
                    link.Parameters.AddWithValue("@FarmId", farmId);
                    link.Parameters.AddWithValue("@New", newId);
                    link.Parameters.AddWithValue("@Old", corrects);
                    link.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
                    await link.ExecuteNonQueryAsync();
                }
                catch (PostgresException ex) when (ex.SqlState == "P0001")
                {
                    throw new SaleRuleException(ex.MessageText, ex);
                }
            }
            await tx.CommitAsync();
            return newId;
        }

        // 530: edit a Draft sale. Always wrapped with spgenericproject_attach --
        // even with no project sent -- so the project on the replaced lines is
        // carried over to the new ones instead of being dropped.
        public async Task UpdateAsync(int id, string farmId, GenericSaleCreateRequest req, string? updatedBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            var call = "spgenericsale_update(p_genericsaleid => @Id::int, p_farmid => @FarmId::text, p_saledate => @SaleDate::timestamp, p_genericcustomerid => @GenericCustomerId::int, p_branchid => @BranchId::int, p_salestype => @SalesType::text, p_saleschannel => @SalesChannel::text, p_salespersonstaffid => @SalespersonStaffId::int, p_headerdiscountamount => @HeaderDiscountAmount::numeric, p_taxamount => @TaxAmount::numeric, p_amountpaid => @AmountPaid::numeric, p_paymentmethod => @PaymentMethod::text, p_genericcashaccountid => @GenericCashAccountId::int, p_receiptnumber => @ReceiptNumber::text, p_notes => @Notes::text, p_updatedby => @UpdatedBy::text, p_items => @Items::jsonb, p_applycreditamount => @ApplyCreditAmount::numeric, p_taxinclusive => @TaxInclusive::boolean)";
            using var cmd = new NpgsqlCommand(GenericProjectAttach.WrapUpdate(call, "Sale"), conn);
            GenericProjectAttach.AddParams(cmd, farmId, req.Projects, updatedBy, id);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@SaleDate", (object?)req.SaleDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@GenericCustomerId", (object?)req.GenericCustomerId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@BranchId", (object?)req.BranchId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SalesType", req.SalesType);
            cmd.Parameters.AddWithValue("@SalesChannel", (object?)req.SalesChannel ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SalespersonStaffId", (object?)req.SalespersonStaffId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@HeaderDiscountAmount", req.HeaderDiscountAmount);
            cmd.Parameters.AddWithValue("@TaxAmount", req.TaxAmount);
            cmd.Parameters.AddWithValue("@AmountPaid", req.AmountPaid);
            cmd.Parameters.AddWithValue("@PaymentMethod", (object?)req.PaymentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@GenericCashAccountId", (object?)req.GenericCashAccountId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ReceiptNumber", (object?)req.ReceiptNumber ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Notes", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@UpdatedBy", (object?)updatedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ApplyCreditAmount", req.ApplyCreditAmount);
            cmd.Parameters.AddWithValue("@TaxInclusive", (object?)req.TaxInclusive ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Items", NpgsqlTypes.NpgsqlDbType.Jsonb) { Value = BuildItemsJson(req.Items) });

            await conn.OpenAsync();
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        // 530: Cancelled draft -> Draft. Returns {saleId, unlinkedFrom, correctedBy}.
        public async Task<string> ReopenAsync(int id, string farmId, string? by)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT spgenericsale_reopen(p_farmid => @FarmId::text, p_saleid => @Id::int, p_by => @By::text)::text", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            await conn.OpenAsync();
            try { return (string)(await cmd.ExecuteScalarAsync())!; }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }

        // Keys must match the jsonb_to_recordset column list in spgenericsale_insert.
        private static string BuildItemsJson(IEnumerable<GenericSaleItemModel> items)
            => System.Text.Json.JsonSerializer.Serialize(items.Select(i => new
            {
                itemtype         = i.ItemType,
                genericproductid = i.GenericProductId,
                genericserviceid = i.GenericServiceId,
                description      = i.Description,
                quantity         = i.Quantity,
                unitprice        = i.UnitPrice,
                discountamount   = i.DiscountAmount,
                costamount       = i.CostAmount,
                notes            = i.Notes,
                saleunit         = i.SaleUnit,
                unitfactor       = i.UnitFactor,
                taxmode          = i.TaxMode,
                taxrate          = i.TaxRate,
                taxamount        = i.TaxAmount,
                taxinclusive     = i.TaxInclusive,
                // 705: the batches / items this line sells (null for quantity items)
                tracking         = i.Tracking is { ValueKind: System.Text.Json.JsonValueKind.Array } t ? (object)t : null,
            }));

        // ====================================================================
        // Workflow
        // ====================================================================
        public async Task ApproveAsync(int id, string farmId, string? approvedBy)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericsale_approve(p_genericsaleid => @GenericSaleId::int, p_farmid => @FarmId::text, p_approvedby => @ApprovedBy::text)", conn);
            cmd.Parameters.AddWithValue("@GenericSaleId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@ApprovedBy", (object?)approvedBy ?? DBNull.Value);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task CancelAsync(int id, string farmId, string? cancelledBy, string? reason)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericsale_cancel(p_genericsaleid => @GenericSaleId::int, p_farmid => @FarmId::text, p_cancelledby => @CancelledBy::text, p_reason => @Reason::text)", conn);
            cmd.Parameters.AddWithValue("@GenericSaleId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@CancelledBy", (object?)cancelledBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task RefundAsync(int id, string farmId, string? refundedBy, string? reason)
        {
            using var conn = new NpgsqlConnection(_connectionString);
            using var cmd = new NpgsqlCommand("SELECT * FROM spgenericsale_refund(p_genericsaleid => @GenericSaleId::int, p_farmid => @FarmId::text, p_refundedby => @RefundedBy::text, p_reason => @Reason::text)", conn);
            cmd.Parameters.AddWithValue("@GenericSaleId", id);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@RefundedBy", (object?)refundedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Reason", (object?)reason ?? DBNull.Value);

            await conn.OpenAsync();
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // 483: reversal (preview -> reverse -> record), same JSON shape as
        // Poultry / Water so the shared Reverse Sale dialog serves Generic too.
        // ====================================================================
        public Task<string> GetReversalPreviewAsync(int id, string farmId)
            => ScalarJsonAsync("SELECT spgenericsale_reversalpreview(p_farmid => @FarmId::text, p_saleid => @Id::int)::text", farmId, id);

        public async Task<string?> GetReversalAsync(int id, string farmId)
        {
            var json = await ScalarJsonAsync("SELECT spgenericsale_reversalget(p_farmid => @FarmId::text, p_saleid => @Id::int)::text", farmId, id);
            return string.IsNullOrEmpty(json) || json == "null" ? null : json;
        }

        public async Task<int> ReverseAsync(int id, string farmId, SaleReverseRequest req, string? reversedBy)
        {
            try
            {
                await using var conn = new NpgsqlConnection(_connectionString);
                await conn.OpenAsync();
                await using var cmd = new NpgsqlCommand(
                    "SELECT spgenericsale_reverse(p_farmid => @FarmId::text, p_saleid => @Id::int, p_reasoncode => @Code::text, " +
                    "p_reason => @Reason::text, p_handling => @Handling::jsonb, p_expectedfingerprint => @Fp::text, " +
                    "p_idempotencykey => @Key::text, p_reversedby => @By::text)", conn);
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@Id", id);
                cmd.Parameters.AddWithValue("@Code", (object?)req.ReasonCode ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@Reason", req.Reason ?? string.Empty);
                cmd.Parameters.AddWithValue("@Handling",
                    System.Text.Json.JsonSerializer.Serialize(req.PaymentHandling ?? new Dictionary<string, string>()));
                cmd.Parameters.AddWithValue("@Fp", (object?)req.ExpectedFingerprint ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@Key", (object?)req.IdempotencyKey ?? DBNull.Value);
                cmd.Parameters.AddWithValue("@By", (object?)reversedBy ?? DBNull.Value);
                return Convert.ToInt32(await cmd.ExecuteScalarAsync());
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                throw new SaleRuleException(ex.MessageText, ex) { Stale = ex.Hint == "stale-preview" };
            }
        }

        private async Task<string> ScalarJsonAsync(string sql, string farmId, int id)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            var o = await cmd.ExecuteScalarAsync();
            return o is null || o is DBNull ? "null" : (string)o;
        }

        // ====================================================================
        // Helpers
        // ====================================================================
        private static GenericSaleModel ReadSaleHeader(NpgsqlDataReader r) => new()
        {
            GenericSaleId         = r.GetInt32(r.GetOrdinal("GenericSaleId")),
            FarmId                = r.GetString(r.GetOrdinal("FarmId")),
            SaleDate              = r.GetDateTime(r.GetOrdinal("SaleDate")),
            GenericCustomerId     = r.IsDBNull(r.GetOrdinal("GenericCustomerId")) ? null : r.GetInt32(r.GetOrdinal("GenericCustomerId")),
            CustomerName          = r.IsDBNull(r.GetOrdinal("CustomerName")) ? null : r.GetString(r.GetOrdinal("CustomerName")),
            BranchId              = r.IsDBNull(r.GetOrdinal("BranchId")) ? null : r.GetInt32(r.GetOrdinal("BranchId")),
            SalesType             = r.GetString(r.GetOrdinal("SalesType")),
            SalesChannel          = r.IsDBNull(r.GetOrdinal("SalesChannel")) ? null : r.GetString(r.GetOrdinal("SalesChannel")),
            SalespersonStaffId    = r.IsDBNull(r.GetOrdinal("SalespersonStaffId")) ? null : r.GetInt32(r.GetOrdinal("SalespersonStaffId")),
            SubtotalAmount        = r.GetDecimal(r.GetOrdinal("SubtotalAmount")),
            DiscountAmount        = r.GetDecimal(r.GetOrdinal("DiscountAmount")),
            TaxAmount             = r.GetDecimal(r.GetOrdinal("TaxAmount")),
            TotalAmount           = r.GetDecimal(r.GetOrdinal("TotalAmount")),
            AmountPaid            = r.GetDecimal(r.GetOrdinal("AmountPaid")),
            Balance               = r.GetDecimal(r.GetOrdinal("Balance")),
            PaymentStatus         = r.GetString(r.GetOrdinal("PaymentStatus")),
            PaymentMethod         = r.IsDBNull(r.GetOrdinal("PaymentMethod")) ? null : r.GetString(r.GetOrdinal("PaymentMethod")),
            GenericCashAccountId  = r.IsDBNull(r.GetOrdinal("GenericCashAccountId")) ? null : r.GetInt32(r.GetOrdinal("GenericCashAccountId")),
            ReceiptNumber         = r.IsDBNull(r.GetOrdinal("ReceiptNumber")) ? null : r.GetString(r.GetOrdinal("ReceiptNumber")),
            Status                = r.GetString(r.GetOrdinal("Status")),
            Notes                 = r.IsDBNull(r.GetOrdinal("Notes")) ? null : r.GetString(r.GetOrdinal("Notes")),
            CreatedBy             = r.IsDBNull(r.GetOrdinal("CreatedBy")) ? null : r.GetString(r.GetOrdinal("CreatedBy")),
            ApprovedBy            = r.IsDBNull(r.GetOrdinal("ApprovedBy")) ? null : r.GetString(r.GetOrdinal("ApprovedBy")),
            ApprovedAt            = r.IsDBNull(r.GetOrdinal("ApprovedAt")) ? null : r.GetDateTime(r.GetOrdinal("ApprovedAt")),
            CancelledBy           = r.IsDBNull(r.GetOrdinal("CancelledBy")) ? null : r.GetString(r.GetOrdinal("CancelledBy")),
            CancelledAt           = r.IsDBNull(r.GetOrdinal("CancelledAt")) ? null : r.GetDateTime(r.GetOrdinal("CancelledAt")),
            CancellationReason    = r.IsDBNull(r.GetOrdinal("CancellationReason")) ? null : r.GetString(r.GetOrdinal("CancellationReason")),
            CreatedAt             = r.GetDateTime(r.GetOrdinal("CreatedAt")),
            UpdatedAt             = r.IsDBNull(r.GetOrdinal("UpdatedAt")) ? null : r.GetDateTime(r.GetOrdinal("UpdatedAt")),
            // 484: only the list returns it, so read it only when the column is there.
            SaleReversalId        = OptionalInt(r, "SaleReversalId"),
            // 485: list only, read when present.
            CorrectsSaleId        = OptionalInt(r, "CorrectsSaleId"),
            CorrectedBySaleId     = OptionalInt(r, "CorrectedBySaleId"),
            ReceiptCount          = OptionalInt(r, "ReceiptCount"),
        };

        private static int? OptionalInt(NpgsqlDataReader r, string name)
        {
            for (var i = 0; i < r.FieldCount; i++)
                if (string.Equals(r.GetName(i), name, StringComparison.OrdinalIgnoreCase))
                    return r.IsDBNull(i) ? null : r.GetInt32(i);
            return null;
        }

        private static int? OptionalIntItem(NpgsqlDataReader r, string name)
        {
            try { var o = r.GetOrdinal(name); return r.IsDBNull(o) ? null : r.GetInt32(o); } catch { return null; }
        }
        private static string? OptionalString(NpgsqlDataReader r, string name)
        {
            try { var o = r.GetOrdinal(name); return r.IsDBNull(o) ? null : r.GetString(o); } catch { return null; }
        }
        private static decimal OptionalDecimal(NpgsqlDataReader r, string name)
        {
            try { var o = r.GetOrdinal(name); return r.IsDBNull(o) ? 0m : r.GetDecimal(o); } catch { return 0m; }
        }
        private static bool OptionalBool(NpgsqlDataReader r, string name)
        {
            try { var o = r.GetOrdinal(name); return !r.IsDBNull(o) && r.GetBoolean(o); } catch { return false; }
        }

        private static GenericSaleItemModel ReadSaleItem(NpgsqlDataReader r) => new()
        {
            GenericSaleItemId = r.GetInt32(r.GetOrdinal("GenericSaleItemId")),
            GenericSaleId     = r.GetInt32(r.GetOrdinal("GenericSaleId")),
            FarmId            = r.GetString(r.GetOrdinal("FarmId")),
            ItemType          = r.GetString(r.GetOrdinal("ItemType")),
            GenericProductId  = r.IsDBNull(r.GetOrdinal("GenericProductId")) ? null : r.GetInt32(r.GetOrdinal("GenericProductId")),
            GenericServiceId  = r.IsDBNull(r.GetOrdinal("GenericServiceId")) ? null : r.GetInt32(r.GetOrdinal("GenericServiceId")),
            Description       = r.IsDBNull(r.GetOrdinal("Description")) ? null : r.GetString(r.GetOrdinal("Description")),
            Quantity          = r.GetDecimal(r.GetOrdinal("Quantity")),
            UnitPrice         = r.GetDecimal(r.GetOrdinal("UnitPrice")),
            DiscountAmount    = r.GetDecimal(r.GetOrdinal("DiscountAmount")),
            LineTotal         = r.GetDecimal(r.GetOrdinal("LineTotal")),
            CostAmount        = r.IsDBNull(r.GetOrdinal("CostAmount")) ? null : r.GetDecimal(r.GetOrdinal("CostAmount")),
            Notes             = r.IsDBNull(r.GetOrdinal("Notes")) ? null : r.GetString(r.GetOrdinal("Notes")),
            SaleUnit          = r.IsDBNull(r.GetOrdinal("SaleUnit")) ? null : r.GetString(r.GetOrdinal("SaleUnit")),
            UnitFactor        = r.GetDecimal(r.GetOrdinal("UnitFactor")),
            TaxMode           = OptionalString(r, "TaxMode"),
            TaxProfileId      = OptionalIntItem(r, "TaxProfileId"),
            TaxRate           = OptionalDecimal(r, "TaxRate"),
            TaxAmount         = OptionalDecimal(r, "TaxAmount"),
            TaxInclusive      = OptionalBool(r, "TaxInclusive"),
            Tracking          = OptionalJson(r, "TrackingDraft"),
            TrackingMethod    = OptionalString(r, "TrackingMethod"),
            TrackingLabels    = OptionalJson(r, "TrackingLabels"),   // 713
        };

        private static System.Text.Json.JsonElement? OptionalJson(NpgsqlDataReader r, string name)
        {
            try
            {
                var o = r.GetOrdinal(name);
                if (r.IsDBNull(o)) return null;
                using var doc = System.Text.Json.JsonDocument.Parse(r.GetString(o));
                return doc.RootElement.Clone();
            }
            catch { return null; }
        }
    }
}
