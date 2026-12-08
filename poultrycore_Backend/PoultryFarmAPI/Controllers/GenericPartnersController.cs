using PoultryFarmAPIWeb.Helpers;
// Partnership & Capital for Generic companies (migrations 545-549).
//
// Every figure comes from the database (fngenericpartner_entries and friends);
// this controller checks the company and the actor, decides whether "approve
// now" is allowed, and passes JSON through. Partner money is Owner Money: a
// contribution recorded here is the same row the Owner Money page shows.
//
// Routes and their permission resources (IamPermissionMap):
//   partners               generic.partners               register, status, history
//   partner-balances       generic.partner-balances       dashboard, positions, lists, impact
//   partner-statements     generic.partner-statements     statements (+ /export)
//   partner-agreements     generic.partner-agreements     ownership / profit sharing
//   partner-capital        generic.partner-capital        money in/out, linking, openings, adjustments
//   partner-allocations    generic.partner-allocations    profit & loss allocation
//   partner-distributions  generic.partner-distributions  paying allocated profit
//   partner-loans          generic.partner-loans          loans both ways
//   partner-projects       generic.partner-projects       project participation
//   partnership-settings   generic.partnership-settings   switch on/off
//   partner-reports        generic.reports-partnership    report data (+ /export)
// Action words in the route follow the map: approve/post -> approve,
// reverse/void -> reverse, export -> export, otherwise the HTTP verb.

using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using static PoultryFarmAPIWeb.Business.GenericProjectDb;

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>Body of a partner money movement. "Projects" uses the shared project split shape.</summary>
    public class PartnerMovementRequest
    {
        public int PartnerId { get; set; }
        public string Movement { get; set; } = "Contribution";
        public decimal Amount { get; set; }
        public int? CashAccountId { get; set; }
        public DateTime? Date { get; set; }
        public string? PaymentMethod { get; set; }
        public string? Reference { get; set; }
        public string? Notes { get; set; }
        /// <summary>Post it now (needs generic.partner-capital.approve); otherwise it is saved as a draft.</summary>
        public bool Approve { get; set; } = true;
        public string? ExcessReason { get; set; }
        public JsonElement? Projects { get; set; }
    }

    [ApiController]
    [Route("api/generic-company/{farmId}")]
    [RequireCompanyType("Generic")]
    public class GenericPartnersController : ControllerBase
    {
        private readonly IGenericProjectDb _db;
        private readonly IGenericCompanyService _companies;
        private readonly IGenericPartnerAccess _access;

        public GenericPartnersController(IGenericProjectDb db, IGenericCompanyService companies, IGenericPartnerAccess access)
        {
            _db = db;
            _companies = companies;
            _access = access;
        }

        // ------------------------------------------------------------ plumbing

        private string? Actor()
            => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value
               ?? User.Identity?.Name;

        private ContentResult JsonText(string json) => Content(json, "application/json");

        private static string Raw(JsonElement body) =>
            body.ValueKind is JsonValueKind.Object or JsonValueKind.Array ? body.GetRawText() : "{}";

        private static string? Str(JsonElement body, string name)
            => body.ValueKind == JsonValueKind.Object && body.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String
                ? v.GetString() : null;

        private static int? IntOf(JsonElement body, string name)
        {
            if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty(name, out var v)) return null;
            if (v.ValueKind == JsonValueKind.Number && v.TryGetInt32(out var i)) return i;
            if (v.ValueKind == JsonValueKind.String && int.TryParse(v.GetString(), out var s)) return s;
            return null;
        }

        private static decimal? DecOf(JsonElement body, string name)
        {
            if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty(name, out var v)) return null;
            if (v.ValueKind == JsonValueKind.Number && v.TryGetDecimal(out var d)) return d;
            if (v.ValueKind == JsonValueKind.String && decimal.TryParse(v.GetString(), out var s)) return s;
            return null;
        }

        private static bool? BoolOf(JsonElement body, string name)
        {
            if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty(name, out var v)) return null;
            return v.ValueKind switch { JsonValueKind.True => true, JsonValueKind.False => false, _ => null };
        }

        private static DateTime? DateOf(JsonElement body, string name)
            => DateTime.TryParse(Str(body, name), out var d) ? d.Date : null;

        private static int[]? Ids(JsonElement body, string name)
        {
            if (body.ValueKind != JsonValueKind.Object || !body.TryGetProperty(name, out var v) || v.ValueKind != JsonValueKind.Array)
                return null;
            var list = new List<int>();
            foreach (var x in v.EnumerateArray())
                if (x.ValueKind == JsonValueKind.Number && x.TryGetInt32(out var i) && i > 0) list.Add(i);
            return list.Count == 0 ? null : list.Distinct().ToArray();
        }

        private static string[]? Kinds(string? csv)
            => string.IsNullOrWhiteSpace(csv) ? null
               : csv.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);

        private static PrjArg Texts(string name, string[]? v) => new(name, v, NpgsqlDbType.Array | NpgsqlDbType.Text);

        /// <summary>"all" (default) | "general" | a project id. Returns scope + id for the SQL readers.</summary>
        private static (string Scope, int? ProjectId) Scope(string? project)
        {
            if (string.IsNullOrWhiteSpace(project) || project.Equals("all", StringComparison.OrdinalIgnoreCase)) return ("all", null);
            if (project.Equals("general", StringComparison.OrdinalIgnoreCase)) return ("general", null);
            // 586: an unreadable project filter is refused, never read as "All projects"
            if (int.TryParse(project, out var id) && id > 0) return ("project", id);
            throw new ScopeException($"\"{project}\" is not a project filter. Use all, general or a project id.");
        }

        /// <summary>
        /// 586: the explicit financial scope, with a selected project checked to
        /// belong to this company (fngenericproject_require raises a readable error).
        /// </summary>
        private async Task<(string Scope, int? ProjectId)> ScopeAsync(string farmId, string? project)
        {
            var sc = Scope(project);
            if (sc.ProjectId.HasValue)
                await _db.ExecAsync("fngenericproject_require", Text("p_farmid", farmId), Int("p_projectid", sc.ProjectId));
            return sc;
        }

        private sealed class ScopeException : Exception
        {
            public ScopeException(string message) : base(message) { }
        }

        /// <summary>Company check, actor check, refusals as readable 400s.</summary>
        private async Task<IActionResult> Run(string farmId, bool write, Func<string, Task<IActionResult>> run)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var by = Actor();
            if (write && by is null) return Unauthorized(new { message = "Sign in again." });
            try
            {
                return await run(by ?? "system");
            }
            catch (PostgresException ex) when (ex.SqlState is "P0001" or "23514" or "23505")
            {
                return BadRequest(new { message = ex.MessageText });
            }
            catch (ScopeException ex)
            {
                return BadRequest(new { message = ex.Message });
            }
        }

        private Task<bool> Can(string farmId, string key) => _access.CanAsync(User, farmId, key);

        private ObjectResult Forbidden(string key, string message)
            => new(new { message, requiredPermission = key }) { StatusCode = 403 };

        // Money fields are removed from the partner list for someone who may
        // see the register but not the balances.
        private static readonly string[] MoneyFields =
        {
            "openingCapital", "openingCurrent", "contributed", "capitalWithdrawn", "netCapital", "profitAllocated",
            "lossAllocated", "distributed", "drawings", "settlements", "capitalAdjustments", "currentAdjustments",
            "currentBalance", "undistributedProfit", "drawnAhead", "balance", "loanFromPartner", "loanToPartner",
            "agreedSettlement",
        };

        private async Task<string> MaybeStripMoney(string farmId, string json)
        {
            if (await Can(farmId, "generic.partner-balances.view")) return json;
            var node = JsonNode.Parse(json);
            if (node?["partners"] is JsonArray arr)
                foreach (var p in arr.OfType<JsonObject>())
                    foreach (var f in MoneyFields) p.Remove(f);
            if (node is JsonObject o) o["balancesHidden"] = true;
            return node?.ToJsonString() ?? json;
        }

        // ============================================================ partners

        [HttpGet("partners")]
        public Task<IActionResult> List(string farmId, [FromQuery] string? project, [FromQuery] DateTime? asOf)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                var json = await _db.JsonAsync("spgenericpartner_list", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Date("p_asof", asOf));
                return JsonText(await MaybeStripMoney(farmId, json));
            });

        [HttpGet("partners/{id:int}")]
        public Task<IActionResult> Get(string farmId, int id, [FromQuery] string? project)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                var json = await MaybeStripMoney(farmId, await _db.JsonAsync("spgenericpartner_list",
                    Text("p_farmid", farmId), Text("p_scope", scope), Int("p_projectid", pid), Date("p_asof", null)));
                var node = JsonNode.Parse(json);
                var one = (node?["partners"] as JsonArray)?.OfType<JsonObject>()
                    .FirstOrDefault(p => (int?)p["partnerId"] == id);
                if (one is null) return NotFound(new { message = "That partner was not found in this company." });
                one["agreement"] = node?["agreement"]?.DeepClone();
                one["balancesHidden"] = node?["balancesHidden"]?.DeepClone();
                return JsonText(one.ToJsonString());
            });

        [HttpPost("partners")]
        public Task<IActionResult> Create(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                partnerId = await _db.IntAsync("spgenericpartner_save", Text("p_farmid", farmId), Int("p_partnerid", null),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPut("partners/{id:int}")]
        public Task<IActionResult> Update(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericpartner_save", Text("p_farmid", farmId), Int("p_partnerid", id),
                    Jsonb("p_data", Raw(body)), Text("p_by", by));
                return NoContent();
            });

        /// <summary>Active / Inactive / Retired / Exited (with exit date, agreed settlement, reason).</summary>
        [HttpPut("partners/{id:int}/status")]
        public Task<IActionResult> SetStatus(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_setstatus", Text("p_farmid", farmId), Int("p_partnerid", id),
                    Text("p_status", Str(body, "status")), Date("p_exitdate", DateOf(body, "exitDate")),
                    Text("p_exitnotes", Str(body, "exitNotes")), Num("p_agreedsettlement", DecOf(body, "agreedSettlement")),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        [HttpGet("partners/history")]
        public Task<IActionResult> History(string farmId, [FromQuery] int? partnerId, [FromQuery] string? entityType, [FromQuery] int? limit)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_history",
                Text("p_farmid", farmId), Int("p_partnerid", partnerId), Text("p_entitytype", entityType), Int("p_limit", limit ?? 500))));

        // ============================================================ balances & lists

        [HttpGet("partner-balances/dashboard")]
        public Task<IActionResult> Dashboard(string farmId, [FromQuery] string? project, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_dashboard", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Date("p_from", from), Date("p_to", to)));
            });

        // 567: the one profit-sharing calculation (estimated / approved / retained /
        // distributed / eligible) for the company or a project. Non-posting.
        [HttpGet("partner-balances/sharing")]
        public Task<IActionResult> Sharing(string farmId, [FromQuery] string? project, [FromQuery] DateTime? asOf)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_sharing", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Date("p_asof", asOf), Text("p_mode", null)));
            });

        // 586: one row per scope (General + each project): net P&L, partner shares,
        // approved, distributed, eligibility, restrictions; company totals under
        // both distribution bases and the reconciliation to the P&L. Non-posting.
        [HttpGet("partner-balances/scope-summary")]
        public Task<IActionResult> ScopeSummary(string farmId, [FromQuery] DateTime? asOf)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_scopesummary",
                Text("p_farmid", farmId), Date("p_asof", asOf))));

        [HttpGet("partner-balances/transactions")]
        public Task<IActionResult> Transactions(string farmId, [FromQuery] string? project, [FromQuery] DateTime? from,
            [FromQuery] DateTime? to, [FromQuery] int? partnerId, [FromQuery] string? kinds)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_transactions", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Date("p_from", from), Date("p_to", to), Int("p_partnerid", partnerId), Texts("p_kinds", Kinds(kinds))));
            });

        /// <summary>Partner Owner Money rows; direction "in" (contributions) or "out".</summary>
        [HttpGet("partner-balances/movements")]
        public Task<IActionResult> Movements(string farmId, [FromQuery] string? project, [FromQuery] DateTime? from,
            [FromQuery] DateTime? to, [FromQuery] string? direction)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_movements", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Date("p_from", from), Date("p_to", to), Text("p_direction", direction)));
            });

        [HttpGet("partner-balances/impact")]
        public Task<IActionResult> Impact(string farmId, [FromQuery] string sourceType, [FromQuery] int sourceId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_impact",
                Text("p_farmid", farmId), Text("p_sourcetype", sourceType), Int("p_sourceid", sourceId))));

        [HttpGet("partner-balances/liquidity")]
        public Task<IActionResult> Liquidity(string farmId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_liquidity", Text("p_farmid", farmId))));

        [HttpGet("partner-balances/performance")]
        public Task<IActionResult> Performance(string farmId, [FromQuery] string? project, [FromQuery] DateTime from, [FromQuery] DateTime to)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_performance", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Date("p_from", from), Date("p_to", to)));
            });

        [HttpGet("partner-balances/commitments")]
        public Task<IActionResult> Commitments(string farmId, [FromQuery] int? projectId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_commitments",
                Text("p_farmid", farmId), Int("p_projectid", projectId))));

        // ============================================================ statements

        [HttpGet("partner-statements/{partnerId:int}")]
        public Task<IActionResult> Statement(string farmId, int partnerId, [FromQuery] string? project,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? kinds)
            => StatementCore(farmId, partnerId, project, from, to, kinds);

        /// <summary>Same data; a separate route so the export permission is enforced by the server.</summary>
        [HttpGet("partner-statements/{partnerId:int}/export")]
        public Task<IActionResult> StatementExport(string farmId, int partnerId, [FromQuery] string? project,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? kinds)
            => StatementCore(farmId, partnerId, project, from, to, kinds);

        private Task<IActionResult> StatementCore(string farmId, int partnerId, string? project, DateTime? from, DateTime? to, string? kinds)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_statement", Text("p_farmid", farmId), Int("p_partnerid", partnerId),
                    Text("p_scope", scope), Int("p_projectid", pid), Date("p_from", from), Date("p_to", to), Texts("p_kinds", Kinds(kinds))));
            });

        // ============================================================ agreements

        [HttpGet("partner-agreements")]
        public Task<IActionResult> Agreements(string farmId, [FromQuery] string? scope, [FromQuery] int? projectId, [FromQuery] string? project)
            => Run(farmId, false, async _ =>
            {
                // 612: ?project=all|general|<id> -> only that filter's agreements (inherited company
                // versions marked, current first) plus the governing agreement and its source.
                if (!string.IsNullOrWhiteSpace(project))
                {
                    var (sc, pid) = await ScopeAsync(farmId, project);
                    return JsonText(await _db.JsonAsync("spgenericpartner_agreementsfor",
                        Text("p_farmid", farmId), Text("p_scope", sc), Int("p_projectid", pid)));
                }
                return JsonText(await _db.JsonAsync("spgenericpartner_agreements",
                    Text("p_farmid", farmId), Text("p_scope", scope), Int("p_projectid", projectId)));
            });

        [HttpPost("partner-agreements")]
        public Task<IActionResult> CreateAgreement(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                agreementId = await _db.IntAsync("spgenericpartner_saveagreement", Text("p_farmid", farmId),
                    Int("p_agreementid", null), Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPut("partner-agreements/{id:int}")]
        public Task<IActionResult> UpdateAgreement(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericpartner_saveagreement", Text("p_farmid", farmId), Int("p_agreementid", id),
                    Jsonb("p_data", Raw(body)), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("partner-agreements/{id:int}/approve")]
        public Task<IActionResult> ApproveAgreement(string farmId, int id)
            => Run(farmId, true, async by => JsonText(await _db.JsonAsync("spgenericpartner_approveagreement",
                Text("p_farmid", farmId), Int("p_agreementid", id), Text("p_by", by))));

        [HttpPost("partner-agreements/{id:int}/cancel")]
        public Task<IActionResult> CancelAgreement(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_cancelagreement", Text("p_farmid", farmId), Int("p_agreementid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        // ============================================================ capital

        /// <summary>
        /// Contribution / withdrawal / distribution / drawing / settlement. One
        /// Owner Money row, saved with its project split in the same statement.
        /// "approve" is honoured only for someone holding the approve key;
        /// anyone else's entry is kept as a draft.
        /// </summary>
        [HttpPost("partner-capital/movements")]
        public Task<IActionResult> RecordMovement(string farmId, [FromBody] PartnerMovementRequest r)
            => Run(farmId, true, async by =>
            {
                var approve = r.Approve && await Can(farmId, "generic.partner-capital.approve");
                const string call =
                    "spgenericpartner_recordmovement(p_farmid => @FarmId::text, p_partnerid => @Partner::int, " +
                    "p_movement => @Movement::text, p_amount => @Amount::numeric, p_cashaccountid => @Account::int, " +
                    "p_entrydate => @Date::timestamp, p_paymentmethod => @Method::text, p_reference => @Ref::text, " +
                    "p_notes => @Notes::text, p_approve => FALSE, p_excessreason => @Excess::text, p_by => @By::text)";
                // Record (and split) first, then approve, all in ONE transaction:
                // approval reads the row the split was written for.
                var id = await _db.InTransactionAsync(async (c, tx) =>
                {
                int entryId;
                await using (var cmd = new NpgsqlCommand("SELECT " + call, c, tx))
                {
                    cmd.Parameters.AddWithValue("@FarmId", farmId);
                    cmd.Parameters.AddWithValue("@Partner", r.PartnerId);
                    cmd.Parameters.AddWithValue("@Movement", r.Movement ?? "Contribution");
                    cmd.Parameters.AddWithValue("@Amount", r.Amount);
                    cmd.Parameters.Add(new NpgsqlParameter("@Account", NpgsqlDbType.Integer) { Value = (object?)r.CashAccountId ?? DBNull.Value });
                    cmd.Parameters.Add(new NpgsqlParameter("@Date", NpgsqlDbType.Timestamp) { Value = (object?)r.Date ?? DBNull.Value });
                    cmd.Parameters.Add(new NpgsqlParameter("@Method", NpgsqlDbType.Text) { Value = (object?)r.PaymentMethod ?? DBNull.Value });
                    cmd.Parameters.Add(new NpgsqlParameter("@Ref", NpgsqlDbType.Text) { Value = (object?)r.Reference ?? DBNull.Value });
                    cmd.Parameters.Add(new NpgsqlParameter("@Notes", NpgsqlDbType.Text) { Value = (object?)r.Notes ?? DBNull.Value });
                    cmd.Parameters.Add(new NpgsqlParameter("@Excess", NpgsqlDbType.Text) { Value = (object?)r.ExcessReason ?? DBNull.Value });
                    cmd.Parameters.AddWithValue("@By", by);
                    entryId = Convert.ToInt32(await cmd.ExecuteScalarAsync());
                }
                if (GenericProjectAttach.Has(r.Projects))
                {
                    // The same project split the Owner Money form uses (keytype OwnerEntry).
                    await using var p = new NpgsqlCommand(
                        "SELECT spgenericproject_attach(@F::text, 'OwnerEntry', @Id::int, @J::jsonb, @B::text)", c, tx);
                    p.Parameters.AddWithValue("@F", farmId); p.Parameters.AddWithValue("@Id", entryId);
                    p.Parameters.Add(new NpgsqlParameter("@J", NpgsqlDbType.Jsonb) { Value = r.Projects!.Value.GetRawText() });
                    p.Parameters.AddWithValue("@B", by);
                    await p.ExecuteNonQueryAsync();
                }
                if (approve)
                {
                    await using var a = new NpgsqlCommand(
                        "SELECT spgenericpartner_approvemovement(@F::text, @Id::int, @Excess::text, @B::text)", c, tx);
                    a.Parameters.AddWithValue("@F", farmId); a.Parameters.AddWithValue("@Id", entryId);
                    a.Parameters.Add(new NpgsqlParameter("@Excess", NpgsqlDbType.Text) { Value = (object?)r.ExcessReason ?? DBNull.Value });
                    a.Parameters.AddWithValue("@B", by);
                    await a.ExecuteNonQueryAsync();
                }
                return entryId;
                });
                return Ok(new { entryId = id, status = approve ? "Posted" : "Draft" });
            });

        [HttpPost("partner-capital/check")]
        public Task<IActionResult> CheckMovement(string farmId, [FromBody] JsonElement body)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_checkmovement",
                Text("p_farmid", farmId), Int("p_partnerid", IntOf(body, "partnerId")), Text("p_movement", Str(body, "movement")),
                Num("p_amount", DecOf(body, "amount") ?? 0), Int("p_cashaccountid", IntOf(body, "cashAccountId")),
                Int("p_excludeentryid", IntOf(body, "entryId")))));

        [HttpPost("partner-capital/movements/{id:int}/update")]
        public Task<IActionResult> UpdateMovement(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_updatemovement", Text("p_farmid", farmId), Int("p_entryid", id),
                    Num("p_amount", DecOf(body, "amount")), Int("p_cashaccountid", IntOf(body, "cashAccountId")),
                    new PrjArg("p_entrydate", DateOf(body, "date"), NpgsqlDbType.Timestamp),
                    Text("p_paymentmethod", Str(body, "paymentMethod")), Text("p_reference", Str(body, "reference")),
                    Text("p_notes", Str(body, "notes")), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("partner-capital/movements/{id:int}/approve")]
        public Task<IActionResult> ApproveMovement(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericpartner_approvemovement", Text("p_farmid", farmId), Int("p_entryid", id),
                    Text("p_excessreason", Str(body, "excessReason")), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("partner-capital/movements/{id:int}/cancel")]
        public Task<IActionResult> CancelMovement(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_cancelmovement", Text("p_farmid", farmId), Int("p_entryid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        /// <summary>Reverses the Owner Money row: its cash and the partner account move back exactly once.</summary>
        [HttpPost("partner-capital/movements/{id:int}/reverse")]
        public Task<IActionResult> ReverseMovement(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericownerentry_reverse", Text("p_farmid", farmId), Int("p_entryid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_reversedby", by));
                return NoContent();
            });

        [HttpGet("partner-capital/link-candidates")]
        public Task<IActionResult> LinkCandidates(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
            [FromQuery] string? entryType, [FromQuery] string? linked)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_linkcandidates",
                Text("p_farmid", farmId), Date("p_from", from), Date("p_to", to), Text("p_entrytype", entryType), Text("p_linked", linked))));

        /// <summary>Assign older Owner Money rows to a partner (no cash is reposted). partnerId null = unassign.</summary>
        [HttpPost("partner-capital/link")]
        public Task<IActionResult> Link(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                changed = await _db.IntAsync("spgenericpartner_linkentries", Text("p_farmid", farmId),
                    Ints("p_entryids", Ids(body, "entryIds")), Int("p_partnerid", IntOf(body, "partnerId")),
                    Text("p_drawmovement", Str(body, "drawMovement")), Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));

        [HttpGet("partner-capital/openings")]
        public Task<IActionResult> Openings(string farmId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_openings", Text("p_farmid", farmId))));

        /// <summary>Opening balances are verified figures, so entering one is an approval.</summary>
        [HttpPost("partner-capital/openings/approve")]
        public Task<IActionResult> SaveOpening(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                id = await _db.IntAsync("spgenericpartner_saveopening", Text("p_farmid", farmId), Int("p_partnerid", IntOf(body, "partnerId")),
                    Int("p_projectid", IntOf(body, "projectId")), Date("p_cutoff", DateOf(body, "cutoffDate")),
                    Num("p_capital", DecOf(body, "capital")), Num("p_current", DecOf(body, "current")),
                    Text("p_notes", Str(body, "notes")), Text("p_by", by)),
            }));

        [HttpPost("partner-capital/openings/{id:int}/reverse")]
        public Task<IActionResult> ReverseOpening(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_reverseopening", Text("p_farmid", farmId), Int("p_id", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        [HttpGet("partner-capital/adjustments")]
        public Task<IActionResult> Adjustments(string farmId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_adjustments", Text("p_farmid", farmId))));

        [HttpPost("partner-capital/adjustments")]
        public Task<IActionResult> CreateAdjustment(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                var approve = (BoolOf(body, "approve") ?? false) && await Can(farmId, "generic.partner-capital.approve");
                var id = await _db.IntAsync("spgenericpartner_saveadjustment", Text("p_farmid", farmId), Jsonb("p_data", Raw(body)),
                    Bool("p_approve", approve), Text("p_by", by));
                return Ok(new { id, status = approve ? "Approved" : "Draft" });
            });

        [HttpPost("partner-capital/adjustments/{id:int}/approve")]
        public Task<IActionResult> ApproveAdjustment(string farmId, int id)
            => SetAdjustment(farmId, id, "Approved", null);

        [HttpPost("partner-capital/adjustments/{id:int}/cancel")]
        public Task<IActionResult> CancelAdjustment(string farmId, int id, [FromBody] JsonElement body)
            => SetAdjustment(farmId, id, "Cancelled", Str(body, "reason"));

        [HttpPost("partner-capital/adjustments/{id:int}/reverse")]
        public Task<IActionResult> ReverseAdjustment(string farmId, int id, [FromBody] JsonElement body)
            => SetAdjustment(farmId, id, "Reversed", Str(body, "reason"));

        private Task<IActionResult> SetAdjustment(string farmId, int id, string status, string? reason)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_setadjustment", Text("p_farmid", farmId), Int("p_id", id),
                    Text("p_status", status), Text("p_reason", reason), Text("p_by", by));
                return NoContent();
            });

        // ============================================================ allocations

        [HttpGet("partner-allocations")]
        public Task<IActionResult> Allocations(string farmId, [FromQuery] string? project)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_allocations", Text("p_farmid", farmId),
                    Text("p_scope", scope), Int("p_projectid", pid)));
            });

        [HttpGet("partner-allocations/{id:int}")]
        public Task<IActionResult> Allocation(string farmId, int id)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_allocation",
                Text("p_farmid", farmId), Int("p_allocationid", id))));

        [HttpGet("partner-allocations/drift")]
        public Task<IActionResult> Drift(string farmId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_driftlist", Text("p_farmid", farmId))));

        [HttpGet("partner-allocations/reconciliation")]
        public Task<IActionResult> Reconciliation(string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_reconciliation",
                Text("p_farmid", farmId), Date("p_from", from), Date("p_to", to))));

        /// <summary>Calculate without saving (POST because it is a calculation request, not a read of stored data).</summary>
        [HttpPost("partner-allocations/preview")]
        public Task<IActionResult> Preview(string farmId, [FromBody] JsonElement body)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_previewallocation",
                Text("p_farmid", farmId), Jsonb("p_data", Raw(body)))));

        [HttpPost("partner-allocations")]
        public Task<IActionResult> CreateAllocation(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                allocationId = await _db.IntAsync("spgenericpartner_createallocation", Text("p_farmid", farmId),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPost("partner-allocations/{id:int}/recalculate")]
        public Task<IActionResult> Recalculate(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by => JsonText(await _db.JsonAsync("spgenericpartner_recalcallocation",
                Text("p_farmid", farmId), Int("p_allocationid", id), Num("p_retained", DecOf(body, "retained")), Text("p_by", by))));

        [HttpPost("partner-allocations/{id:int}/approve")]
        public Task<IActionResult> ApproveAllocation(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by => JsonText(await _db.JsonAsync("spgenericpartner_approveallocation",
                Text("p_farmid", farmId), Int("p_allocationid", id), Text("p_hash", Str(body, "hash")), Text("p_by", by))));

        [HttpPost("partner-allocations/{id:int}/cancel")]
        public Task<IActionResult> CancelAllocation(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_cancelallocation", Text("p_farmid", farmId), Int("p_allocationid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("partner-allocations/{id:int}/reverse")]
        public Task<IActionResult> ReverseAllocation(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_reverseallocation", Text("p_farmid", farmId), Int("p_allocationid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("partner-allocations/{id:int}/correction")]
        public Task<IActionResult> Correction(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                allocationId = await _db.IntAsync("spgenericpartner_createcorrection", Text("p_farmid", farmId),
                    Int("p_allocationid", id), Text("p_notes", Str(body, "notes")), Text("p_by", by)),
            }));

        [HttpPost("partner-allocations/release")]
        public Task<IActionResult> Release(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                allocationId = await _db.IntAsync("spgenericpartner_createrelease", Text("p_farmid", farmId),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        // ============================================================ distributions

        [HttpGet("partner-distributions")]
        public Task<IActionResult> Distributions(string farmId, [FromQuery] string? project)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_distributions", Text("p_farmid", farmId),
                    Text("p_scope", scope), Int("p_projectid", pid)));
            });

        [HttpGet("partner-distributions/{id:int}")]
        public Task<IActionResult> Distribution(string farmId, int id)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_distribution",
                Text("p_farmid", farmId), Int("p_id", id))));

        [HttpGet("partner-distributions/{id:int}/check")]
        public Task<IActionResult> DistributionCheck(string farmId, int id)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_distributioncheck",
                Text("p_farmid", farmId), Int("p_id", id))));

        [HttpPost("partner-distributions")]
        public Task<IActionResult> CreateDistribution(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                distributionId = await _db.IntAsync("spgenericpartner_createdistribution", Text("p_farmid", farmId),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        /// <summary>Declare. With payNow the money is paid in the same call.</summary>
        [HttpPost("partner-distributions/{id:int}/approve")]
        public Task<IActionResult> ApproveDistribution(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                var reasons = Prop(body, "excessReasons") is { ValueKind: JsonValueKind.Object } r ? r.GetRawText() : "{}";
                await _db.ExecAsync("spgenericpartner_approvedistribution", Text("p_farmid", farmId), Int("p_id", id),
                    Jsonb("p_excessreasons", reasons), Text("p_by", by));
                var paid = 0;
                if (BoolOf(body, "payNow") == true)
                    paid = await _db.IntAsync("spgenericpartner_paydistribution", Text("p_farmid", farmId), Int("p_id", id),
                        Ints("p_lineids", null), Date("p_paydate", DateOf(body, "payDate")), Text("p_by", by));
                return Ok(new { paid });
            });

        /// <summary>Pay approved lines ("post" = approve permission: this moves cash).</summary>
        [HttpPost("partner-distributions/{id:int}/post")]
        public Task<IActionResult> PayDistribution(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                paid = await _db.IntAsync("spgenericpartner_paydistribution", Text("p_farmid", farmId), Int("p_id", id),
                    Ints("p_lineids", Ids(body, "lineIds")), Date("p_paydate", DateOf(body, "payDate")), Text("p_by", by)),
            }));

        /// <summary>Cancel a draft, or the unpaid lines of an approved one.</summary>
        [HttpPost("partner-distributions/{id:int}/void")]
        public Task<IActionResult> VoidDistribution(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_canceldistribution", Text("p_farmid", farmId), Int("p_id", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        private static JsonElement? Prop(JsonElement body, string name)
            => body.ValueKind == JsonValueKind.Object && body.TryGetProperty(name, out var v) ? v : null;

        // ============================================================ loans

        [HttpGet("partner-loans")]
        public Task<IActionResult> Loans(string farmId, [FromQuery] int? partnerId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_loans",
                Text("p_farmid", farmId), Int("p_partnerid", partnerId))));

        /// <summary>Money the company lends a partner. Approve pays it out (needs the approve key).</summary>
        [HttpPost("partner-loans")]
        public Task<IActionResult> CreateLoan(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                var approve = (BoolOf(body, "approve") ?? false) && await Can(farmId, "generic.partner-loans.approve");
                var id = await _db.IntAsync("spgenericpartner_createloan", Text("p_farmid", farmId), Jsonb("p_data", Raw(body)),
                    Bool("p_approve", approve), Text("p_by", by));
                return Ok(new { loanId = id, status = approve ? "Active" : "Draft" });
            });

        [HttpPost("partner-loans/{id:int}/approve")]
        public Task<IActionResult> ApproveLoan(string farmId, int id)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_approveloan", Text("p_farmid", farmId), Int("p_loanid", id), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("partner-loans/{id:int}/repay")]
        public Task<IActionResult> RepayLoan(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                entryId = await _db.IntAsync("spgenericpartner_repayloan", Text("p_farmid", farmId), Int("p_loanid", id),
                    Num("p_amount", DecOf(body, "amount")), Int("p_cashaccountid", IntOf(body, "cashAccountId")),
                    Date("p_date", DateOf(body, "date")), Text("p_paymentmethod", Str(body, "paymentMethod")),
                    Text("p_reference", Str(body, "reference")), Text("p_notes", Str(body, "notes")), Text("p_by", by)),
            }));

        /// <summary>Cancel a draft or reverse an un-repaid loan.</summary>
        [HttpPost("partner-loans/{id:int}/reverse")]
        public Task<IActionResult> ReverseLoan(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_cancelloan", Text("p_farmid", farmId), Int("p_loanid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        /// <summary>Mark an existing Loans-module loan as borrowed from a partner (or clear it).</summary>
        [HttpPut("partner-loans/from-loans/{loanId:int}")]
        public Task<IActionResult> SetLoanPartner(string farmId, int loanId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericpartner_setloanpartner", Text("p_farmid", farmId), Int("p_loanid", loanId),
                    Int("p_partnerid", IntOf(body, "partnerId")), Text("p_by", by));
                return NoContent();
            });

        // ============================================================ projects

        [HttpGet("partner-projects/{projectId:int}")]
        public Task<IActionResult> Project(string farmId, int projectId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_projectsummary",
                Text("p_farmid", farmId), Int("p_projectid", projectId))));

        [HttpPut("partner-projects/{projectId:int}")]
        public Task<IActionResult> SaveProject(string farmId, int projectId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_saveproject", Text("p_farmid", farmId), Int("p_projectid", projectId),
                    Jsonb("p_data", Raw(body)), Text("p_by", by));
                return NoContent();
            });

        [HttpGet("partner-projects/{projectId:int}/forecast")]
        public Task<IActionResult> Forecast(string farmId, int projectId, [FromQuery] decimal? revenue, [FromQuery] decimal? cost)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_forecast",
                Text("p_farmid", farmId), Int("p_projectid", projectId), Num("p_revenue", revenue), Num("p_cost", cost))));

        // ============================================================ settings

        // 567: profit-sharing mode (Automatic / Formal) -- read, preview a switch, switch.
        [HttpGet("partnership-settings/sharing-mode")]
        public Task<IActionResult> SharingMode(string farmId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_sharingmodes", Text("p_farmid", farmId))));

        [HttpGet("partnership-settings/sharing-mode/preview")]
        public Task<IActionResult> SharingModePreview(string farmId, [FromQuery] string? mode)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_sharingmodepreview",
                Text("p_farmid", farmId), Text("p_mode", (mode ?? "").ToUpperInvariant()))));

        [HttpPut("partnership-settings/sharing-mode")]
        public Task<IActionResult> SetSharingMode(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                var mode = (Str(body, "mode") ?? "").ToUpperInvariant();
                if (mode is not ("AUTOMATIC" or "FORMAL"))
                    return BadRequest(new { message = "Choose Automatic profit sharing or Formal profit allocation." });
                return JsonText(await _db.JsonAsync("spgenericpartner_setsharingmode", Text("p_farmid", farmId), Text("p_mode", mode),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by)));
            });

        [HttpGet("partnership-settings")]
        public Task<IActionResult> Settings(string farmId)
            => Run(farmId, false, async _ =>
            {
                var check = await _db.JsonAsync("spgenericpartnership_disablecheck", Text("p_farmid", farmId));
                // A boolean comes back as "True"/"False" from .NET; JSON needs lower case.
                var on = (await _db.JsonAsync("fngenericpartner_enabled", Text("p_farmid", farmId))).ToLowerInvariant();
                return JsonText($"{{\"enabled\":{on},\"disableCheck\":{check}}}");
            });

        /// <summary>
        /// Switch on/off. Switching off is refused while draft money, draft
        /// allocations or approved-but-unpaid distributions are open; history is
        /// never deleted and switching back on restores everything.
        /// </summary>
        [HttpPut("partnership-settings")]
        public Task<IActionResult> SaveSettings(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                var enabled = BoolOf(body, "enabled");
                if (enabled is null) return BadRequest(new { message = "Say whether the module is on or off." });
                if (enabled == false)
                {
                    var check = JsonNode.Parse(await _db.JsonAsync("spgenericpartnership_disablecheck", Text("p_farmid", farmId)));
                    if (((int?)check?["blocking"] ?? 0) > 0)
                        return BadRequest(new
                        {
                            message = "Finish or cancel the open partnership work first (draft money, draft allocations, approved distributions not yet paid).",
                            disableCheck = check,
                        });
                }
                await _db.JsonAsync("spgenericpartnership_setenabled", Text("p_farmid", farmId), Bool("p_enabled", enabled),
                    Text("p_by", by), Text("p_reason", Str(body, "reason")));
                return NoContent();
            });

        // ============================================================ recovery (580-585)
        // All routes sit under existing prefixes, so they need no new IAM keys:
        // GET = view, POST = create, PUT = edit, .../post|authorize|approve = approve
        // (moves cash / makes an obligation binding), .../reverse|void|unwind = reverse.

        /// <summary>Per-partner, per-scope overdistribution / reserve / obligation picture + alerts.</summary>
        [HttpGet("partner-distributions/recovery")]
        public Task<IActionResult> Recovery(string farmId, [FromQuery] string? project, [FromQuery] int? partnerId)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_recovery", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Int("p_partnerid", partnerId)));
            });

        /// <summary>Every distribution received, with repayments and requests against it.</summary>
        [HttpGet("partner-distributions/history")]
        public Task<IActionResult> DistributionHistory(string farmId, [FromQuery] int? partnerId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_distributionhistory",
                Text("p_farmid", farmId), Int("p_partnerid", partnerId))));

        /// <summary>Interim / Final on a draft run (Final needs the scope's financial review before approval).</summary>
        [HttpPost("partner-distributions/{id:int}/classification")]
        public Task<IActionResult> SetDistributionClass(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_setdistributionclass", Text("p_farmid", farmId), Int("p_id", id),
                    Text("p_class", Str(body, "classification")), Text("p_by", by));
                return NoContent();
            });

        [HttpGet("partner-distributions/repayments")]
        public Task<IActionResult> Repayments(string farmId, [FromQuery] string? project, [FromQuery] int? partnerId)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_repayments", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Int("p_partnerid", partnerId)));
            });

        /// <summary>Impact preview and validation; the post runs exactly this.</summary>
        [HttpPost("partner-distributions/repayments/preview")]
        public Task<IActionResult> RepaymentPreview(string farmId, [FromBody] JsonElement body)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_repaymentpreview",
                Text("p_farmid", farmId), Jsonb("p_data", Raw(body)))));

        /// <summary>Record a repayment: real cash in, posted at once ("post" = approve permission).</summary>
        [HttpPost("partner-distributions/repayments/post")]
        public Task<IActionResult> RecordRepayment(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                entryId = await _db.IntAsync("spgenericpartner_recordrepayment", Text("p_farmid", farmId),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPost("partner-distributions/repayments/{id:int}/reverse")]
        public Task<IActionResult> ReverseRepayment(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericpartner_reverserepayment", Text("p_farmid", farmId), Int("p_entryid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        [HttpGet("partner-distributions/requests")]
        public Task<IActionResult> RecoveryRequests(string farmId, [FromQuery] string? project, [FromQuery] int? partnerId)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                return JsonText(await _db.JsonAsync("spgenericpartner_recoveryrequests", Text("p_farmid", farmId), Text("p_scope", scope),
                    Int("p_projectid", pid), Int("p_partnerid", partnerId)));
            });

        [HttpPost("partner-distributions/requests")]
        public Task<IActionResult> CreateRecoveryRequest(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                requestId = await _db.IntAsync("spgenericpartner_saverecoveryrequest", Text("p_farmid", farmId), Int("p_id", null),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPost("partner-distributions/requests/{id:int}/update")]
        public Task<IActionResult> EditRecoveryRequest(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                requestId = await _db.IntAsync("spgenericpartner_saverecoveryrequest", Text("p_farmid", farmId), Int("p_id", id),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        /// <summary>Partner's answer: Requested (send a draft) / Acknowledged / Disputed.</summary>
        [HttpPost("partner-distributions/requests/{id:int}/status")]
        public Task<IActionResult> RecoveryRequestStatus(string farmId, int id, [FromBody] JsonElement body)
        {
            var status = Str(body, "status");
            if (status is not ("Requested" or "Acknowledged" or "Disputed"))
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Choose Requested, Acknowledged or Disputed." }));
            return SetRequestStatus(farmId, id, status, body);
        }

        /// <summary>Make it a binding obligation (Authorized), or close it by an authorised alternative (Resolved).</summary>
        [HttpPost("partner-distributions/requests/{id:int}/authorize")]
        public Task<IActionResult> AuthorizeRecoveryRequest(string farmId, int id, [FromBody] JsonElement body)
        {
            var status = Str(body, "status") ?? "Authorized";
            if (status is not ("Authorized" or "Resolved"))
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Choose Authorize or Resolve." }));
            return SetRequestStatus(farmId, id, status, body);
        }

        [HttpPost("partner-distributions/requests/{id:int}/void")]
        public Task<IActionResult> CancelRecoveryRequest(string farmId, int id, [FromBody] JsonElement body)
            => SetRequestStatus(farmId, id, "Cancelled", body);

        private Task<IActionResult> SetRequestStatus(string farmId, int id, string status, JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_setrequeststatus", Text("p_farmid", farmId), Int("p_id", id), Text("p_status", status),
                    Text("p_reason", Str(body, "reason")), Text("p_authref", Str(body, "authorizationRef")), Text("p_by", by));
                return NoContent();
            });

        [HttpGet("partner-distributions/offsets")]
        public Task<IActionResult> Offsets(string farmId, [FromQuery] int? partnerId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_offsets",
                Text("p_farmid", farmId), Int("p_partnerid", partnerId))));

        [HttpPost("partner-distributions/offsets/preview")]
        public Task<IActionResult> OffsetPreview(string farmId, [FromBody] JsonElement body)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_offsetpreview",
                Text("p_farmid", farmId), Jsonb("p_data", Raw(body)))));

        [HttpPost("partner-distributions/offsets/post")]
        public Task<IActionResult> RecordOffset(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                offsetId = await _db.IntAsync("spgenericpartner_recordoffset", Text("p_farmid", farmId),
                    Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPost("partner-distributions/offsets/{id:int}/reverse")]
        public Task<IActionResult> ReverseOffset(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_reverseoffset", Text("p_farmid", farmId), Int("p_id", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        /// <summary>Partner Contribution Summary (the dialog); exports go through partner-reports/contributions/export.</summary>
        [HttpGet("partner-balances/contribution-summary")]
        public Task<IActionResult> ContributionSummary(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
            [FromQuery] int? partnerId, [FromQuery] string? project, [FromQuery] bool? includeOpening)
            => Run(farmId, false, async _ => JsonText(await ContributionSummaryJson(farmId, from, to, partnerId, project, includeOpening)));

        private async Task<string> ContributionSummaryJson(string farmId, DateTime? from, DateTime? to, int? partnerId, string? project, bool? includeOpening)
        {
            var (scope, pid) = await ScopeAsync(farmId, project);
            return await _db.JsonAsync("spgenericpartner_contributionsummary", Text("p_farmid", farmId), Date("p_from", from), Date("p_to", to),
                Int("p_partnerid", partnerId), Text("p_scope", scope), Int("p_projectid", pid), Bool("p_includeopening", includeOpening ?? true));
        }

        // ---- policy, reserves, review

        [HttpGet("partnership-settings/distribution-policy")]
        public Task<IActionResult> DistributionPolicy(string farmId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_policyhistory", Text("p_farmid", farmId))));

        [HttpPut("partnership-settings/distribution-policy")]
        public Task<IActionResult> SetDistributionPolicy(string farmId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.IntAsync("spgenericpartner_setpolicy", Text("p_farmid", farmId), Jsonb("p_data", Raw(body)), Text("p_by", by));
                return JsonText(await _db.JsonAsync("spgenericpartner_policyhistory", Text("p_farmid", farmId)));
            });

        /// <summary>Project reserve: NONE / PERCENT / COMPLETION, or INHERIT (null).</summary>
        [HttpPut("partner-projects/{projectId:int}/reserve")]
        public Task<IActionResult> SetProjectReserve(string farmId, int projectId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_setprojectreserve", Text("p_farmid", farmId), Int("p_projectid", projectId),
                    Text("p_mode", Str(body, "reserveMode")), Num("p_pct", DecOf(body, "reservePct")), Text("p_reason", Str(body, "reason")),
                    Text("p_by", by));
                return NoContent();
            });

        /// <summary>Reserve / offset terms of a DRAFT agreement.</summary>
        [HttpPut("partner-agreements/{id:int}/terms")]
        public Task<IActionResult> SetAgreementTerms(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_setagreementterms", Text("p_farmid", farmId), Int("p_agreementid", id),
                    Jsonb("p_data", Raw(body)), Text("p_by", by));
                return NoContent();
            });

        // projectId 0 = General company activities
        [HttpGet("partner-projects/{projectId:int}/review")]
        public Task<IActionResult> ReviewPreview(string farmId, int projectId)
            => Run(farmId, false, async _ => JsonText(await _db.JsonAsync("spgenericpartner_reviewpreview",
                Text("p_farmid", farmId), Int("p_projectid", projectId == 0 ? null : projectId))));

        /// <summary>Settle the scope's result ("confirm" = approve permission).</summary>
        [HttpPost("partner-projects/{projectId:int}/review/confirm")]
        public Task<IActionResult> ReviewScope(string farmId, int projectId, [FromBody] JsonElement body)
            => Run(farmId, true, async by => Ok(new
            {
                reviewId = await _db.IntAsync("spgenericpartner_reviewscope", Text("p_farmid", farmId),
                    Int("p_projectid", projectId == 0 ? null : projectId), Jsonb("p_data", Raw(body)), Text("p_by", by)),
            }));

        [HttpPost("partner-projects/{projectId:int}/review/unwind")]
        public Task<IActionResult> ReopenReview(string farmId, int projectId, [FromBody] JsonElement body)
            => Run(farmId, true, async by =>
            {
                await _db.ExecAsync("spgenericpartner_reopenreview", Text("p_farmid", farmId),
                    Int("p_projectid", projectId == 0 ? null : projectId), Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        // ============================================================ reports

        /// <summary>Report data under the Partnership Reports permission. /export is the same data for exports.</summary>
        [HttpGet("partner-reports/{name}")]
        public Task<IActionResult> Report(string farmId, string name, [FromQuery] string? project, [FromQuery] DateTime? from,
            [FromQuery] DateTime? to, [FromQuery] int? partnerId, [FromQuery] string? kinds)
            => ReportCore(farmId, name, project, from, to, partnerId, kinds);

        [HttpGet("partner-reports/{name}/export")]
        public Task<IActionResult> ReportExport(string farmId, string name, [FromQuery] string? project, [FromQuery] DateTime? from,
            [FromQuery] DateTime? to, [FromQuery] int? partnerId, [FromQuery] string? kinds)
            => ReportCore(farmId, name, project, from, to, partnerId, kinds);

        private Task<IActionResult> ReportCore(string farmId, string name, string? project, DateTime? from, DateTime? to,
            int? partnerId, string? kinds)
            => Run(farmId, false, async _ =>
            {
                var (scope, pid) = await ScopeAsync(farmId, project);
                var f = Text("p_farmid", farmId);
                var companyToday = await this.CompanyTodayAsync(farmId);
                var start = from ?? new DateTime(companyToday.Year, 1, 1);
                var end = to ?? companyToday;
                string json = name switch
                {
                    "positions" => await _db.JsonAsync("spgenericpartner_list", f, Text("p_scope", scope), Int("p_projectid", pid), Date("p_asof", to)),
                    "transactions" => await _db.JsonAsync("spgenericpartner_transactions", f, Text("p_scope", scope), Int("p_projectid", pid),
                        Date("p_from", from), Date("p_to", to), Int("p_partnerid", partnerId), Texts("p_kinds", Kinds(kinds))),
                    "statement" when partnerId.HasValue => await _db.JsonAsync("spgenericpartner_statement", f, Int("p_partnerid", partnerId),
                        Text("p_scope", scope), Int("p_projectid", pid), Date("p_from", from), Date("p_to", to), Texts("p_kinds", Kinds(kinds))),
                    "allocations" => await _db.JsonAsync("spgenericpartner_allocations", f, Text("p_scope", scope), Int("p_projectid", pid)),
                    "distributions" => await _db.JsonAsync("spgenericpartner_distributions", f, Text("p_scope", scope), Int("p_projectid", pid)),
                    "loans" => await _db.JsonAsync("spgenericpartner_loans", f, Int("p_partnerid", partnerId)),
                    "commitments" => await _db.JsonAsync("spgenericpartner_commitments", f, Int("p_projectid", pid)),
                    // 612: the same agreements the Profit Agreements tab shows for this filter
                    "agreements" => AgreementsOnly(await _db.JsonAsync("spgenericpartner_agreementsfor", f, Text("p_scope", scope), Int("p_projectid", pid))),
                    "reconciliation" => await _db.JsonAsync("spgenericpartner_reconciliation", f, Date("p_from", start), Date("p_to", end)),
                    "performance" => await _db.JsonAsync("spgenericpartner_performance", f, Text("p_scope", scope), Int("p_projectid", pid),
                        Date("p_from", start), Date("p_to", end)),
                    "dashboard" => await _db.JsonAsync("spgenericpartner_dashboard", f, Text("p_scope", scope), Int("p_projectid", pid),
                        Date("p_from", from), Date("p_to", to)),
                    "contributions" => await ContributionSummaryJson(farmId, from, to, partnerId, project, true),
                    _ => "",
                };
                return json == "" ? NotFound(new { message = "Unknown report." }) : JsonText(json);
            });

        /// <summary>612: the agreement array of spgenericpartner_agreementsfor (reports keep their array shape).</summary>
        private static string AgreementsOnly(string json)
        {
            using var doc = JsonDocument.Parse(string.IsNullOrWhiteSpace(json) ? "{}" : json);
            return doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("agreements", out var a)
                ? a.GetRawText() : "[]";
        }
    }
}
