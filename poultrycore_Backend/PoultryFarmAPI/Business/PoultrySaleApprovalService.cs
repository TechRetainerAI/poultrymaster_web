using System.Text.Json;
using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    /// <summary>
    /// Sale approval for Poultry (migration 527) and Water (528) companies.
    ///
    /// <para>
    /// A sale entered by someone who is neither the owner nor holds
    /// <c>poultry.sales.approve</c> is not posted: the request, exactly as the
    /// form sent it, waits in <c>poultrypendingsales</c>. Approving it runs the
    /// ordinary posting code (<see cref="ISaleService.Insert"/> /
    /// <see cref="ISaleService.CreateGroup"/>) as the person who entered it, so a
    /// waiting sale never touches stock, cash or any report until it is approved.
    /// </para>
    /// </summary>
    public interface IPoultrySaleApprovalService
    {
        /// <summary>Must a sale this person enters for this company wait for approval?</summary>
        Task<bool> MustWaitAsync(string userId, string farmId);
        Task<PoultrySaleApprovalInfo> GetInfoAsync(string userId, string farmId);
        Task<bool> IsApproverAsync(string userId, string farmId);
        Task<bool> IsOwnerAsync(string userId, string farmId);
        Task SetNeedApprovalAsync(string farmId, bool needApproval, string by);

        Task<int> SubmitSingleAsync(SaleModel model, string by);
        Task<int> SubmitGroupAsync(SaleGroupRequest request, string by);
        Task UpdateSingleAsync(int pendingSaleId, SaleModel model, string by);
        Task UpdateGroupAsync(int pendingSaleId, SaleGroupRequest request, string by);
        Task<int> SubmitWaterAsync(CreateWaterSaleRequest request, string by);
        Task UpdateWaterAsync(int pendingSaleId, CreateWaterSaleRequest request, string by);
        /// <summary>593: the raw body of POST api/Livestock/sales.</summary>
        Task<int> SubmitLivestockAsync(string farmId, string body, string by);
        Task UpdateLivestockAsync(int pendingSaleId, string farmId, string body, string by);

        Task<List<PoultryPendingSaleRow>> ListAsync(string farmId, string? status);
        Task<PoultryPendingSaleRow?> GetAsync(int pendingSaleId, string farmId);
        Task<PoultryPendingSaleApproved> ApproveAsync(int pendingSaleId, string farmId, string approverId);
        Task RejectAsync(int pendingSaleId, string farmId, string reason, string by);
        Task WithdrawAsync(int pendingSaleId, string farmId, string by);
    }

    public class PoultrySaleApprovalService : IPoultrySaleApprovalService
    {
        public const string ApproveKey = "poultry.sales.approve";
        /// <summary>The company types that have this step, and the key that approves their sales.</summary>
        private static string? ApproveKeyFor(string? module) => module?.ToLowerInvariant() switch
        {
            "poultry" => "poultry.sales.approve",
            "water" => "water.sales.approve",
            "livestock" => "livestock.sales.approve",
            _ => null,
        };

        private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

        private readonly string _connectionString;
        private readonly IIamService _iam;
        private readonly ISaleService _sales;
        private readonly IWaterSaleService _waterSales;
        private readonly IWaterPaymentService _waterPayments;
        private readonly ILivestockDb? _livestock;

        public PoultrySaleApprovalService(string connectionString, IIamService iam, ISaleService sales,
                                          IWaterSaleService waterSales, IWaterPaymentService waterPayments,
                                          ILivestockDb? livestock = null)
        {
            _livestock = livestock;
            _connectionString = connectionString;
            _iam = iam;
            _sales = sales;
            _waterSales = waterSales;
            _waterPayments = waterPayments;
        }

        // ------------------------------------------------------------ who ----

        public async Task<bool> IsOwnerAsync(string userId, string farmId) =>
            await _iam.GetMembershipAsync(userId, farmId) == "owner";

        public async Task<bool> IsApproverAsync(string userId, string farmId)
        {
            if (await IsOwnerAsync(userId, farmId)) return true;
            var key = ApproveKeyFor(await _iam.GetModuleForFarmAsync(farmId));
            return key is not null && await _iam.HasPermissionAsync(userId, farmId, key);
        }

        public async Task<bool> MustWaitAsync(string userId, string farmId)
        {
            if (string.IsNullOrWhiteSpace(userId) || string.IsNullOrWhiteSpace(farmId)) return false;
            // Poultry and Water only. The Sale controller is shared with other
            // types, which have no such step.
            if (ApproveKeyFor(await _iam.GetModuleForFarmAsync(farmId)) is null) return false;
            // Before per-company page access (506/507) nobody can be given the
            // approve right, so nobody would be able to approve: post as before.
            if (!await _iam.HasPageAccessModelAsync()) return false;
            if (!await NeedApprovalAsync(farmId)) return false;
            return !await IsApproverAsync(userId, farmId);
        }

        public async Task<PoultrySaleApprovalInfo> GetInfoAsync(string userId, string farmId)
        {
            var need = await NeedApprovalAsync(farmId);
            var owner = await IsOwnerAsync(userId, farmId);
            var approver = owner || await IsApproverAsync(userId, farmId);
            var live = await _iam.HasPageAccessModelAsync();
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var waiting = 0;
            if (await TableExistsAsync(conn))
            {
                await using var cmd = new NpgsqlCommand(
                    "SELECT count(*)::int FROM poultrypendingsales WHERE farmid = @F AND status IN ('Waiting','Approving')", conn);
                cmd.Parameters.AddWithValue("@F", farmId);
                waiting = (int)(await cmd.ExecuteScalarAsync() ?? 0);
            }
            return new PoultrySaleApprovalInfo
            {
                NeedApproval = need,
                Active = need && live,
                IsApprover = approver,
                IsOwner = owner,
                MySalesWait = need && live && !approver,
                WaitingCount = waiting,
            };
        }

        public async Task SetNeedApprovalAsync(string farmId, bool needApproval, string by)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT sppoultrysalessettings_set(@F, @N, @B)", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@N", needApproval);
            cmd.Parameters.AddWithValue("@B", by);
            await cmd.ExecuteScalarAsync();
        }

        private async Task<bool> NeedApprovalAsync(string farmId)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            // Deployed ahead of 527: no approval step.
            await using var probe = new NpgsqlCommand("SELECT to_regproc('public.fnpoultrysales_needapproval') IS NOT NULL", conn);
            if (await probe.ExecuteScalarAsync() is not true) return false;
            await using var cmd = new NpgsqlCommand("SELECT fnpoultrysales_needapproval(@F)", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            return await cmd.ExecuteScalarAsync() is true;
        }

        private static async Task<bool> TableExistsAsync(NpgsqlConnection conn)
        {
            await using var probe = new NpgsqlCommand("SELECT to_regclass('public.poultrypendingsales') IS NOT NULL", conn);
            return await probe.ExecuteScalarAsync() is true;
        }

        // ---------------------------------------------------- submit / edit ----

        private static (DateTime date, string? customer, string summary, decimal total, int lines) Describe(SaleModel m) =>
            (m.SaleDate, m.CustomerName, $"{m.Product} × {m.Quantity:0.##}", m.TotalAmount, 1);

        private static (DateTime date, string? customer, string summary, decimal total, int lines) Describe(SaleGroupRequest r) =>
            (r.SaleDate, r.CustomerName,
             string.Join(", ", r.Lines.Select(l => $"{l.Product} × {l.Quantity:0.##}")),
             r.Lines.Sum(l => l.TotalAmount), Math.Max(1, r.Lines.Count));

        public Task<int> SubmitSingleAsync(SaleModel model, string by) =>
            SubmitAsync(model.FarmId, "single", JsonSerializer.Serialize(model, Json), Describe(model), by);

        public Task<int> SubmitGroupAsync(SaleGroupRequest request, string by)
        {
            // The group path is idempotent on its request key; give every
            // waiting sale one so a repeated approval cannot post it twice.
            if (string.IsNullOrWhiteSpace(request.RequestKey)) request.RequestKey = Guid.NewGuid().ToString();
            return SubmitAsync(request.FarmId, "group", JsonSerializer.Serialize(request, Json), Describe(request), by);
        }

        // -------------------------------------------------------- livestock ----
        // 593: the body as the livestock new-sale page sends it (SaleInput).
        private async Task<(DateTime date, string? customer, string summary, decimal total, int lines)> DescribeLivestockAsync(string farmId, string body)
        {
            using var doc = JsonDocument.Parse(body);
            var root = doc.RootElement;
            var date = root.TryGetProperty("date", out var d) && DateTime.TryParse(d.GetString(), out var dt) ? dt.Date : DateTime.UtcNow.Date;
            string? customer = null;
            if (root.TryGetProperty("customerId", out var c) && c.ValueKind == JsonValueKind.Number)
            {
                await using var conn = new NpgsqlConnection(_connectionString);
                await conn.OpenAsync();
                await using var cmd = new NpgsqlCommand("SELECT name FROM customer WHERE customerid = @Id AND farmid = @F", conn);
                cmd.Parameters.AddWithValue("@Id", c.GetInt32());
                cmd.Parameters.AddWithValue("@F", farmId);
                customer = (await cmd.ExecuteScalarAsync()) as string;
            }
            decimal total = 0; var parts = new List<string>(); var n = 0;
            if (root.TryGetProperty("lines", out var lines) && lines.ValueKind == JsonValueKind.Array)
            {
                foreach (var l in lines.EnumerateArray())
                {
                    n++;
                    var kind = l.TryGetProperty("lineType", out var k) ? k.GetString() : "";
                    var qty = kind == "Tagged" ? 1m : (l.TryGetProperty("quantity", out var q) && q.ValueKind == JsonValueKind.Number ? q.GetDecimal() : 0m);
                    var price = l.TryGetProperty("unitPrice", out var pr) && pr.ValueKind == JsonValueKind.Number ? pr.GetDecimal() : 0m;
                    total += qty * price;
                    parts.Add(kind switch { "Tagged" => "Tagged animal", "Animals" => $"Animals × {qty:0.##}", _ => $"Stock × {qty:0.##}" });
                }
            }
            return (date, customer, string.Join(", ", parts), Math.Round(total, 2), Math.Max(1, n));
        }

        public async Task<int> SubmitLivestockAsync(string farmId, string body, string by) =>
            await SubmitAsync(farmId, "livestock", body, await DescribeLivestockAsync(farmId, body), by);

        public async Task UpdateLivestockAsync(int pendingSaleId, string farmId, string body, string by) =>
            await UpdateAsync(pendingSaleId, farmId, "livestock", body, await DescribeLivestockAsync(farmId, body), by);

        // ------------------------------------------------------------ water ----

        private async Task<(DateTime date, string? customer, string summary, decimal total, int lines)> DescribeAsync(CreateWaterSaleRequest r)
        {
            string? customer = null;
            var names = new Dictionary<int, string>();
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            if (r.WaterCustomerId is int cid)
            {
                await using var c = new NpgsqlCommand("SELECT name FROM watercustomers WHERE watercustomerid = @Id AND farmid = @F", conn);
                c.Parameters.AddWithValue("@Id", cid);
                c.Parameters.AddWithValue("@F", r.FarmId);
                customer = (await c.ExecuteScalarAsync()) as string;
            }
            var ids = r.Items.Select(i => i.WaterProductId).Distinct().ToArray();
            if (ids.Length > 0)
            {
                await using var pcmd = new NpgsqlCommand("SELECT waterproductid, name FROM waterproducts WHERE farmid = @F AND waterproductid = ANY(@Ids)", conn);
                pcmd.Parameters.AddWithValue("@F", r.FarmId);
                pcmd.Parameters.AddWithValue("@Ids", ids);
                await using var rd = await pcmd.ExecuteReaderAsync();
                while (await rd.ReadAsync()) names[rd.GetInt32(0)] = rd.IsDBNull(1) ? "" : rd.GetString(1);
            }
            var summary = string.Join(", ", r.Items.Select(i =>
                $"{(names.TryGetValue(i.WaterProductId, out var n) && n.Length > 0 ? n : i.ProductName ?? $"Product {i.WaterProductId}")} × {i.Quantity}"
                + (string.IsNullOrWhiteSpace(i.SellingUnit) ? "" : $" {i.SellingUnit}")));
            return (r.SaleDate ?? DateTime.UtcNow, customer, summary, r.Items.Sum(i => i.Quantity * i.UnitPrice), Math.Max(1, r.Items.Count));
        }

        public async Task<int> SubmitWaterAsync(CreateWaterSaleRequest request, string by) =>
            await SubmitAsync(request.FarmId, "water", JsonSerializer.Serialize(request, Json), await DescribeAsync(request), by);

        public async Task UpdateWaterAsync(int pendingSaleId, CreateWaterSaleRequest request, string by) =>
            await UpdateAsync(pendingSaleId, request.FarmId, "water", JsonSerializer.Serialize(request, Json), await DescribeAsync(request), by);

        private async Task<int> SubmitAsync(string farmId, string kind, string payload,
            (DateTime date, string? customer, string summary, decimal total, int lines) d, string by)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT sppoultrypendingsale_submit(@F, @K, @P::jsonb, @D, @C, @S, @T, @L, @B)", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@K", kind);
            cmd.Parameters.AddWithValue("@P", payload);
            cmd.Parameters.AddWithValue("@D", d.date);
            cmd.Parameters.AddWithValue("@C", (object?)d.customer ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@S", d.summary);
            cmd.Parameters.AddWithValue("@T", d.total);
            cmd.Parameters.AddWithValue("@L", d.lines);
            cmd.Parameters.AddWithValue("@B", by);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public Task UpdateSingleAsync(int pendingSaleId, SaleModel model, string by) =>
            UpdateAsync(pendingSaleId, model.FarmId, "single", JsonSerializer.Serialize(model, Json), Describe(model), by);

        public Task UpdateGroupAsync(int pendingSaleId, SaleGroupRequest request, string by)
        {
            if (string.IsNullOrWhiteSpace(request.RequestKey)) request.RequestKey = Guid.NewGuid().ToString();
            return UpdateAsync(pendingSaleId, request.FarmId, "group", JsonSerializer.Serialize(request, Json), Describe(request), by);
        }

        private async Task UpdateAsync(int id, string farmId, string kind, string payload,
            (DateTime date, string? customer, string summary, decimal total, int lines) d, string by)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT sppoultrypendingsale_update(@Id, @F, @K, @P::jsonb, @D, @C, @S, @T, @L, @B)", conn);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@K", kind);
            cmd.Parameters.AddWithValue("@P", payload);
            cmd.Parameters.AddWithValue("@D", d.date);
            cmd.Parameters.AddWithValue("@C", (object?)d.customer ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@S", d.summary);
            cmd.Parameters.AddWithValue("@T", d.total);
            cmd.Parameters.AddWithValue("@L", d.lines);
            cmd.Parameters.AddWithValue("@B", by);
            await cmd.ExecuteNonQueryAsync();
        }

        // ------------------------------------------------------------ read ----

        public async Task<List<PoultryPendingSaleRow>> ListAsync(string farmId, string? status)
        {
            var rows = new List<PoultryPendingSaleRow>();
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            if (!await TableExistsAsync(conn)) return rows;
            await using var cmd = new NpgsqlCommand("SELECT * FROM sppoultrypendingsale_list(@F, @S)", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@S", string.IsNullOrWhiteSpace(status) ? DBNull.Value : status);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync()) rows.Add(Read(r));
            return rows;
        }

        public async Task<PoultryPendingSaleRow?> GetAsync(int pendingSaleId, string farmId) =>
            (await ListAsync(farmId, null)).FirstOrDefault(x => x.PendingSaleId == pendingSaleId);

        private static PoultryPendingSaleRow Read(NpgsqlDataReader r)
        {
            string? S(string c) => r[c] is DBNull ? null : r[c].ToString();
            DateTime? D(string c) => r[c] is DBNull ? null : (DateTime)r[c];
            return new PoultryPendingSaleRow
            {
                PendingSaleId = (int)r["pendingsaleid"],
                Kind = S("kind") ?? "single",
                Payload = JsonDocument.Parse(S("payload") ?? "{}").RootElement.Clone(),
                SaleDate = D("saledate"),
                CustomerName = S("customername"),
                Summary = S("summary"),
                TotalAmount = r["totalamount"] is DBNull ? 0 : Convert.ToDecimal(r["totalamount"]),
                LineCount = (int)r["linecount"],
                Status = S("status") ?? "Waiting",
                SubmittedBy = S("submittedby") ?? "",
                SubmittedByName = S("submittedbyname"),
                SubmittedAt = (DateTime)r["submittedat"],
                UpdatedAt = D("updatedat"),
                DecidedBy = S("decidedby"),
                DecidedByName = S("decidedbyname"),
                DecidedAt = D("decidedat"),
                RejectionReason = S("rejectionreason"),
                LastError = S("lasterror"),
                PostedSaleId = r["postedsaleid"] is DBNull ? null : (int)r["postedsaleid"],
                PostedSaleLabel = S("postedsalelabel"),
            };
        }

        // --------------------------------------------------------- decide ----

        public async Task<PoultryPendingSaleApproved> ApproveAsync(int pendingSaleId, string farmId, string approverId)
        {
            string kind, payload, submittedBy;
            await using (var conn = new NpgsqlConnection(_connectionString))
            {
                await conn.OpenAsync();
                await using var cmd = new NpgsqlCommand("SELECT kind, payload::text, submittedby FROM sppoultrypendingsale_claim(@Id, @F, @B)", conn);
                cmd.Parameters.AddWithValue("@Id", pendingSaleId);
                cmd.Parameters.AddWithValue("@F", farmId);
                cmd.Parameters.AddWithValue("@B", approverId);
                try
                {
                    await using var r = await cmd.ExecuteReaderAsync();
                    if (!await r.ReadAsync()) throw new SaleRuleException("This sale is no longer waiting for approval.");
                    kind = r.GetString(0); payload = r.GetString(1); submittedBy = r.GetString(2);
                }
                catch (PostgresException ex) when (ex.SqlState == "P0001")
                {
                    throw new SaleRuleException(ex.MessageText, ex);
                }
            }

            try
            {
                int saleId; string label;
                string? warning = null;
                if (kind == "livestock")
                {
                    if (_livestock is null) throw new SaleRuleException("Livestock sales cannot be approved here.");
                    try
                    {
                        // Posted as the person who entered it, in the company it was entered for.
                        saleId = await _livestock.IntAsync("splivestocksale_create",
                            LivestockDb.Text("p_farmid", farmId), LivestockDb.Jsonb("p_s", payload), LivestockDb.Text("p_by", submittedBy));
                    }
                    catch (PostgresException ex) when (ex.SqlState is "P0001" or "LV003" or "LV004" or "LV005" or "LV006")
                    {
                        throw new SaleRuleException(ex.MessageText, ex);
                    }
                    var refJson = await _livestock.JsonAsync("splivestocksale_get", LivestockDb.Text("p_farmid", farmId), LivestockDb.Int("p_id", saleId));
                    using var saleDoc = JsonDocument.Parse(refJson);
                    label = saleDoc.RootElement.TryGetProperty("reference", out var rf) && rf.ValueKind == JsonValueKind.String
                        ? rf.GetString()! : $"#{saleId}";
                }
                else if (kind == "water")
                {
                    var req = JsonSerializer.Deserialize<CreateWaterSaleRequest>(payload, Json)
                              ?? throw new SaleRuleException("The waiting sale could not be read.");
                    req.CreatedBy = submittedBy;
                    req.FarmId = farmId;
                    try { saleId = await _waterSales.Create(req); }
                    catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
                    label = $"#{saleId}";
                    // "Paid now" on the form: the payment the browser records
                    // after an ordinary sale, recorded here for a waiting one.
                    var total = req.Items.Sum(i => i.Quantity * i.UnitPrice);
                    // A request carrying PaidAmount had its payment recorded by
                    // Create, in the sale's transaction. Only older waiting sales
                    // (PaidNow without PaidAmount) still get it recorded here.
                    var paid = total;
                    if (req.PaidNow == true && req.PaidAmount is null && total > 0)
                    {
                        try
                        {
                            await _waterPayments.Record(new WaterPaymentModel
                            {
                                FarmId = farmId, WaterSaleId = saleId, Amount = paid,
                                PaymentMethod = string.IsNullOrWhiteSpace(req.PaidMethod) ? "Cash" : req.PaidMethod,
                                PaymentDate = req.SaleDate ?? DateTime.UtcNow,
                                Note = "Paid at point of sale", CreatedBy = submittedBy,
                            });
                        }
                        catch (Exception)
                        {
                            // The sale is posted; only the payment is missing.
                            warning = "The sale was posted but its payment was not recorded. Record it with Mark as Paid.";
                        }
                    }
                }
                else if (kind == "group")
                {
                    var req = JsonSerializer.Deserialize<SaleGroupRequest>(payload, Json)
                              ?? throw new SaleRuleException("The waiting sale could not be read.");
                    // Posted as the person who entered it, in the company it was entered for.
                    req.UserId = submittedBy;
                    req.FarmId = farmId;
                    SaleGroupResult res;
                    try { res = await _sales.CreateGroup(req); }
                    catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
                    saleId = res.SaleId;
                    label = string.IsNullOrWhiteSpace(res.SaleGroupNo) ? $"S{saleId}" : res.SaleGroupNo;
                }
                else
                {
                    var model = JsonSerializer.Deserialize<SaleModel>(payload, Json)
                                ?? throw new SaleRuleException("The waiting sale could not be read.");
                    model.UserId = submittedBy;
                    model.FarmId = farmId;
                    model.SaleId = 0;
                    saleId = await _sales.Insert(model);
                    label = $"S{saleId}";
                }

                await using var conn = new NpgsqlConnection(_connectionString);
                await conn.OpenAsync();
                await using var mark = new NpgsqlCommand("SELECT sppoultrypendingsale_markapproved(@Id, @F, @S, @L, @B)", conn);
                mark.Parameters.AddWithValue("@Id", pendingSaleId);
                mark.Parameters.AddWithValue("@F", farmId);
                mark.Parameters.AddWithValue("@S", saleId);
                mark.Parameters.AddWithValue("@L", label);
                mark.Parameters.AddWithValue("@B", approverId);
                await mark.ExecuteNonQueryAsync();
                return new PoultryPendingSaleApproved { PendingSaleId = pendingSaleId, SaleId = saleId, SaleLabel = label, Warning = warning };
            }
            catch (Exception ex)
            {
                // Not posted: back to Waiting, with the reason on the row.
                var message = ex is SaleRuleException ? ex.Message : "The sale could not be posted. Try again.";
                await using var conn = new NpgsqlConnection(_connectionString);
                await conn.OpenAsync();
                await using var rel = new NpgsqlCommand("SELECT sppoultrypendingsale_release(@Id, @F, @E)", conn);
                rel.Parameters.AddWithValue("@Id", pendingSaleId);
                rel.Parameters.AddWithValue("@F", farmId);
                rel.Parameters.AddWithValue("@E", message);
                await rel.ExecuteNonQueryAsync();
                if (ex is SaleRuleException) throw;
                throw new Exception("Error approving the waiting sale.", ex);
            }
        }

        public Task RejectAsync(int pendingSaleId, string farmId, string reason, string by) =>
            RunAsync("SELECT sppoultrypendingsale_reject(@Id, @F, @R, @B)", pendingSaleId, farmId, by, reason);

        public Task WithdrawAsync(int pendingSaleId, string farmId, string by) =>
            RunAsync("SELECT sppoultrypendingsale_withdraw(@Id, @F, @B)", pendingSaleId, farmId, by, null);

        private async Task RunAsync(string sql, int id, string farmId, string by, string? reason)
        {
            await using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, conn);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@B", by);
            if (reason is not null) cmd.Parameters.AddWithValue("@R", reason);
            try { await cmd.ExecuteNonQueryAsync(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001") { throw new SaleRuleException(ex.MessageText, ex); }
        }
    }
}
