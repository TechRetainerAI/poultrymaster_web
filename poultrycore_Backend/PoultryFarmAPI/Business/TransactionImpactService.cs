// =============================================================================
// Transaction Impact Explorer (656-662) -- the ONE engine behind "View Impact"
// (the drawer) and the full Explorer page. Both call GetAsync, so they cannot
// disagree.
//
// What this class does, and deliberately does not do:
//   * It never posts, repairs or caches anything. It runs the company type's
//     read-only adapter (fnti_<type>_impact) and returns its rows.
//   * It enforces company isolation itself -- an active membership of the farm
//     named in the request is required even while IAM runs in shadow mode,
//     because this view joins records from many pages.
//   * It enforces the source record's own view right (water.sales.view ...),
//     then strips what the caller may not see: cost figures (needs
//     <m>.profit-loss.view), cash account names (<m>.cash.view), payroll
//     (<m>.payroll.view), and any related record whose page they cannot open.
//     The stripped values are blanked in the payload, not hidden by the UI.
//   * It removes duplicate effects reached through two paths, and derives the
//     one figure no adapter posts: gross profit = revenue - COGS, only when
//     both are verified and visible, and labelled "derived".
// =============================================================================

using System.Collections.Concurrent;
using System.Security.Claims;
using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface ITransactionImpactService
    {
        Task<TransactionImpactOutcome<List<TransactionImpactType>>> GetTypesAsync(ClaimsPrincipal user, string farmId);
        Task<TransactionImpactOutcome<TransactionImpactResult>> GetAsync(ClaimsPrincipal user, string farmId, string type, string id, DateTime? asOf);
        Task<TransactionImpactOutcome<TransactionImpactSearchResult>> SearchAsync(ClaimsPrincipal user, string farmId, TransactionImpactSearchQuery q);
    }

    public class TransactionImpactSearchQuery
    {
        public string? Q { get; set; }
        public string? Type { get; set; }
        public DateTime? From { get; set; }
        public DateTime? To { get; set; }
        public string? Status { get; set; }
        public int Page { get; set; } = 1;
        public int PageSize { get; set; } = 25;
    }

    /// <summary>Result or an HTTP-shaped refusal (403 / 404 / 400) with a message for the user.</summary>
    public class TransactionImpactOutcome<T>
    {
        public T? Value { get; init; }
        public int Status { get; init; } = 200;
        public string? Message { get; init; }
        public static TransactionImpactOutcome<T> Ok(T v) => new() { Value = v };
        public static TransactionImpactOutcome<T> Fail(int status, string message) => new() { Status = status, Message = message };
    }

    public class TransactionImpactService : ITransactionImpactService
    {
        /// <summary>Company types with an adapter (migrations 657-662).</summary>
        public static readonly IReadOnlySet<string> Families =
            new HashSet<string>(StringComparer.OrdinalIgnoreCase) { "poultry", "water", "generic", "hotel", "restaurant", "livestock" };

        /// <summary>
        /// Record types whose headline amount is itself sensitive: a cost-only
        /// record's total IS a cost, a payroll record's total IS pay. The header
        /// and search amount are hidden from a caller without that permission,
        /// just as the effect rows are. Same codes in every company type.
        /// </summary>
        private static readonly Dictionary<string, string> HeadlineSensitivity = new(StringComparer.OrdinalIgnoreCase)
        {
            ["internal-use"] = "cost", ["production-batch"] = "cost", ["production-record"] = "cost",
            ["feed-usage"] = "cost", ["medication"] = "cost", ["feed-production"] = "cost", ["waste"] = "cost",
            ["treatment-day"] = "cost", ["stock-adjustment"] = "cost", ["stock-movement"] = "cost",
            ["payroll"] = "payroll", ["employee-loan"] = "payroll", ["staff-loan"] = "payroll",
        };

        private static readonly ConcurrentDictionary<string, List<TransactionImpactType>> TypeCache = new(StringComparer.OrdinalIgnoreCase);

        private readonly string _connectionString;
        private readonly IIamService _iam;
        private readonly IIamDataGuard _guard;

        public TransactionImpactService(string connectionString, IIamService iam, IIamDataGuard guard)
        {
            _connectionString = connectionString;
            _iam = iam;
            _guard = guard;
        }

        // ---------------------------------------------------------------------
        // Access context: membership (always enforced), module, and a memoised
        // permission check that treats owners as unrestricted.
        // ---------------------------------------------------------------------
        private sealed class Access
        {
            public string Module = "";
            public bool IsOwner;
            public Dictionary<string, bool> Decided = new(StringComparer.OrdinalIgnoreCase);
        }

        private async Task<(Access? access, int status, string? message)> ResolveAsync(ClaimsPrincipal user, string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return (null, 400, "Company ID is required.");
            var userId = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrWhiteSpace(userId)) return (null, 401, "Authentication required.");

            var membership = await _iam.GetMembershipAsync(userId, farmId);
            if (membership is null or "suspended" or "terminated")
                return (null, 403, "You do not have access to this company.");

            var module = await _iam.GetModuleForFarmAsync(farmId);
            if (module is null || !Families.Contains(module))
                return (null, 400, "Transaction impact is not available for this company type.");

            return (new Access { Module = module.ToLowerInvariant(), IsOwner = membership == "owner" }, 200, null);
        }

        private async Task<bool> AllowsAsync(Access a, ClaimsPrincipal user, string farmId, string resource)
        {
            if (a.IsOwner) return true;
            var key = $"{a.Module}.{resource}.view";
            if (a.Decided.TryGetValue(key, out var ok)) return ok;
            ok = await _guard.AllowsAsync(user, farmId, key);
            a.Decided[key] = ok;
            return ok;
        }

        private async Task<List<TransactionImpactType>> LoadTypesAsync(NpgsqlConnection conn, string module)
        {
            if (TypeCache.TryGetValue(module, out var cached)) return cached;
            var list = new List<TransactionImpactType>();
            using var cmd = new NpgsqlCommand($"SELECT * FROM fnti_{module}_types()", conn);
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new TransactionImpactType
                {
                    Type = Str(r, "type") ?? "",
                    Label = Str(r, "label") ?? "",
                    Resource = Str(r, "resource") ?? "",
                    Section = Str(r, "section") ?? "",
                });
            TypeCache[module] = list;
            return list;
        }

        // ---------------------------------------------------------------------
        public async Task<TransactionImpactOutcome<List<TransactionImpactType>>> GetTypesAsync(ClaimsPrincipal user, string farmId)
        {
            var (a, status, message) = await ResolveAsync(user, farmId);
            if (a is null) return TransactionImpactOutcome<List<TransactionImpactType>>.Fail(status, message!);
            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var visible = new List<TransactionImpactType>();
            foreach (var t in await LoadTypesAsync(conn, a.Module))
                if (await AllowsAsync(a, user, farmId, t.Resource)) visible.Add(t);
            return TransactionImpactOutcome<List<TransactionImpactType>>.Ok(visible);
        }

        // ---------------------------------------------------------------------
        public async Task<TransactionImpactOutcome<TransactionImpactResult>> GetAsync(
            ClaimsPrincipal user, string farmId, string type, string id, DateTime? asOf)
        {
            var (a, status, message) = await ResolveAsync(user, farmId);
            if (a is null) return TransactionImpactOutcome<TransactionImpactResult>.Fail(status, message!);
            if (string.IsNullOrWhiteSpace(type) || string.IsNullOrWhiteSpace(id))
                return TransactionImpactOutcome<TransactionImpactResult>.Fail(400, "Transaction type and id are required.");

            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var types = await LoadTypesAsync(conn, a.Module);
            var info = types.FirstOrDefault(t => string.Equals(t.Type, type, StringComparison.OrdinalIgnoreCase));
            if (info is null)
                return TransactionImpactOutcome<TransactionImpactResult>.Fail(400, $"\"{type}\" has no impact view for this company type.");
            if (!await AllowsAsync(a, user, farmId, info.Resource))
                return TransactionImpactOutcome<TransactionImpactResult>.Fail(403, "You do not have permission to view this record.");

            var rows = new List<TransactionImpactEffect>();
            using (var cmd = new NpgsqlCommand(
                $"SELECT * FROM fnti_{a.Module}_impact(p_farmid => @FarmId::text, p_type => @Type::text, " +
                "p_id => @Id::text, p_asof => @AsOf::date)", conn))
            {
                cmd.Parameters.AddWithValue("@FarmId", farmId);
                cmd.Parameters.AddWithValue("@Type", info.Type);
                cmd.Parameters.AddWithValue("@Id", id.Trim());
                cmd.Parameters.AddWithValue("@AsOf", (object?)asOf?.Date ?? DBNull.Value);
                using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync()) rows.Add(Map(r));
            }

            var header = rows.FirstOrDefault(x => x.Kind == "header");
            if (header is null)
                return TransactionImpactOutcome<TransactionImpactResult>.Fail(404, "This record was not found in the current company.");

            await ResolveActorNamesAsync(conn, rows);

            var typeCodes = new HashSet<string>(types.Select(t => t.Type), StringComparer.OrdinalIgnoreCase);
            var resourceOfType = types.ToDictionary(t => t.Type, t => t.Resource, StringComparer.OrdinalIgnoreCase);

            var result = new TransactionImpactResult
            {
                FarmId = farmId,
                AsOf = asOf?.Date,
                Transaction = new TransactionImpactHeader
                {
                    Family = a.Module,
                    Type = info.Type,
                    TypeLabel = info.Label,
                    Id = id.Trim(),
                    Reference = header.SourceRef ?? header.Label,
                    Description = header.Detail,
                    BusinessDate = header.EffectiveDate,
                    Amount = header.Amount,
                    Party = header.Party,
                    Status = header.Status,
                    CreatedBy = header.Actor,
                },
            };

            // ---- permissions: sensitive figures, then whole records ------------
            var canCost = await AllowsAsync(a, user, farmId, "profit-loss");
            var canBank = await AllowsAsync(a, user, farmId, "cash");
            var canPayroll = await AllowsAsync(a, user, farmId, "payroll");
            var restricted = new SortedSet<string>(StringComparer.Ordinal);
            if (HeadlineSensitivity.TryGetValue(info.Type, out var hs)
                && ((hs == "cost" && !canCost) || (hs == "payroll" && !canPayroll)))
            {
                result.Transaction.Amount = null;
                restricted.Add(hs);
            }
            var hiddenRecords = 0;
            var seen = new HashSet<string>(StringComparer.Ordinal);

            foreach (var e in rows.Where(x => x.Kind != "header").OrderBy(x => x.Seq))
            {
                // A related or source row that points at a record of another page
                // is kept only if the caller may open that page.
                var res = e.SourceType is not null && resourceOfType.TryGetValue(e.SourceType, out var rr) ? rr : null;
                if (e.Kind is "related" && res is not null && !await AllowsAsync(a, user, farmId, res))
                {
                    hiddenRecords++;
                    continue;
                }

                switch (e.Sensitivity)
                {
                    case "cost" when !canCost:
                        e.Amount = null; e.Restricted = true; restricted.Add("cost"); break;
                    case "bank" when !canBank:
                        e.Label = "Cash account"; restricted.Add("bank"); break;
                    case "payroll" when !canPayroll:
                        e.Amount = null; e.Label = null; e.Restricted = true; restricted.Add("payroll"); break;
                }

                // One effect reached through two paths (a payment linked to the
                // sale AND found in its Financial Activity event) is shown once.
                var dedupe = string.Join("|", e.Kind, e.Effect, e.Label, e.Amount, e.Quantity, e.Unit, e.Direction,
                                         e.SourceType, e.SourceId, e.EffectiveDate?.Date);
                if (!seen.Add(dedupe)) continue;

                e.CanOpenImpact = e.SourceType is not null && typeCodes.Contains(e.SourceType)
                                  && !(string.Equals(e.SourceType, info.Type, StringComparison.OrdinalIgnoreCase)
                                       && string.Equals(e.SourceId, id.Trim(), StringComparison.Ordinal))
                                  && (res is null || await AllowsAsync(a, user, farmId, res));

                switch (e.Kind)
                {
                    case "direct": result.Direct.Add(e); break;
                    case "projected": result.Projected.Add(e); break;
                    case "related": result.Related.Add(e); break;
                    case "position": result.Positions.Add(e); break;
                    case "audit": result.Audit.Add(e); break;
                    case "diagnostic": result.Diagnostics.Add(e); break;
                }
            }

            if (hiddenRecords > 0)
                result.Diagnostics.Add(new TransactionImpactEffect
                {
                    Kind = "diagnostic", Section = "administrative", Effect = "hidden_related",
                    Quantity = hiddenRecords, Verification = "partial", Restricted = true,
                    Detail = "Some linked records are on pages you do not have access to.",
                });

            // ---- derived: gross profit contribution ------------------------------
            var rev = result.Direct.Where(e => e.Effect == "revenue" && e.Amount.HasValue)
                .Sum(e => e.Direction == "decrease" ? -e.Amount!.Value : e.Amount!.Value);
            var cogsRows = result.Direct.Where(e => e.Effect == "cogs").ToList();
            if (rev != 0 && cogsRows.Count > 0 && cogsRows.All(c => c.Amount.HasValue && c.Verification == "verified"))
            {
                var cogs = cogsRows.Sum(e => e.Direction == "decrease" ? -e.Amount!.Value : e.Amount!.Value);
                result.Derived.Add(new TransactionImpactEffect
                {
                    Kind = "derived", Section = "financial", Effect = "gross_profit",
                    Amount = Math.Abs(rev - cogs), Direction = rev - cogs >= 0 ? "increase" : "decrease",
                    Verification = "derived", Sensitivity = "cost", EffectiveDate = header.EffectiveDate,
                    Detail = "Revenue minus cost of goods sold, both as posted. A calculation, not a posting.",
                });
            }

            result.RestrictedGroups = restricted.ToList();
            result.Transaction.IsProjection = result.Projected.Count > 0 && result.Direct.Count == 0;
            result.Verification =
                result.Transaction.IsProjection ? "projected"
                : result.Diagnostics.Any(d => d.Verification is "expected_missing") ? "partial"
                : result.Diagnostics.Any(d => d.Verification is "historical_gap") ? "historical_gap"
                : result.Diagnostics.Any(d => d.Verification is "unverifiable") ? "unverifiable"
                : result.Direct.Count == 0 ? "no_direct"
                : result.Direct.Any(d => d.Verification is "partial") ? "partial"
                : "verified";
            return TransactionImpactOutcome<TransactionImpactResult>.Ok(result);
        }

        // ---------------------------------------------------------------------
        public async Task<TransactionImpactOutcome<TransactionImpactSearchResult>> SearchAsync(
            ClaimsPrincipal user, string farmId, TransactionImpactSearchQuery q)
        {
            var (a, status, message) = await ResolveAsync(user, farmId);
            if (a is null) return TransactionImpactOutcome<TransactionImpactSearchResult>.Fail(status, message!);

            using var conn = new NpgsqlConnection(_connectionString);
            await conn.OpenAsync();
            var types = await LoadTypesAsync(conn, a.Module);
            var allowed = new List<string>();
            foreach (var t in types)
                if ((string.IsNullOrWhiteSpace(q.Type) || string.Equals(t.Type, q.Type, StringComparison.OrdinalIgnoreCase))
                    && await AllowsAsync(a, user, farmId, t.Resource))
                    allowed.Add(t.Type);

            var pageSize = Math.Clamp(q.PageSize, 1, 100);
            var page = Math.Max(1, q.Page);
            var result = new TransactionImpactSearchResult { Page = page, PageSize = pageSize };
            if (allowed.Count == 0) return TransactionImpactOutcome<TransactionImpactSearchResult>.Ok(result);

            var labels = types.ToDictionary(t => t.Type, t => t.Label, StringComparer.OrdinalIgnoreCase);
            var searchCost = await AllowsAsync(a, user, farmId, "profit-loss");
            var searchPayroll = await AllowsAsync(a, user, farmId, "payroll");
            bool HideAmount(string type) => HeadlineSensitivity.TryGetValue(type, out var hs)
                && ((hs == "cost" && !searchCost) || (hs == "payroll" && !searchPayroll));
            using var cmd = new NpgsqlCommand(
                $"SELECT * FROM fnti_{a.Module}_search(p_farmid => @FarmId::text, p_q => @Q::text, p_types => @Types::text[], " +
                "p_from => @From::date, p_to => @To::date, p_status => @Status::text, p_limit => @Limit::int, p_offset => @Offset::int)", conn);
            cmd.Parameters.AddWithValue("@FarmId", farmId);
            cmd.Parameters.AddWithValue("@Q", (object?)NullIfBlank(q.Q) ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Types", allowed.ToArray());
            cmd.Parameters.AddWithValue("@From", (object?)q.From?.Date ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)q.To?.Date ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Status", (object?)NullIfBlank(q.Status) ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Limit", pageSize);
            cmd.Parameters.AddWithValue("@Offset", (page - 1) * pageSize);
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                var t = Str(r, "type") ?? "";
                result.Total = r.IsDBNull(r.GetOrdinal("totalcount")) ? 0 : r.GetInt64(r.GetOrdinal("totalcount"));
                result.Rows.Add(new TransactionImpactSearchRow
                {
                    Type = t,
                    TypeLabel = labels.TryGetValue(t, out var l) ? l : t,
                    Id = Str(r, "id") ?? "",
                    Reference = Str(r, "reference"),
                    BusinessDate = DateN(r, "businessdate"),
                    Description = Str(r, "description"),
                    Party = Str(r, "party"),
                    Amount = HideAmount(t) ? null : DecN(r, "amount"),
                    Status = Str(r, "status"),
                });
            }
            return TransactionImpactOutcome<TransactionImpactSearchResult>.Ok(result);
        }

        // ---------------------------------------------------------------------
        private static TransactionImpactEffect Map(NpgsqlDataReader r) => new()
        {
            Kind = Str(r, "kind") ?? "",
            Section = Str(r, "section") ?? "",
            Effect = Str(r, "effect") ?? "",
            Label = Str(r, "label"),
            Amount = DecN(r, "amount"),
            Quantity = DecN(r, "quantity"),
            Unit = Str(r, "unit"),
            Direction = Str(r, "direction") ?? "none",
            EffectiveDate = DateN(r, "effectivedate"),
            SourceType = Str(r, "sourcetype"),
            SourceId = Str(r, "sourceid"),
            SourceRef = Str(r, "sourceref"),
            Relationship = Str(r, "relationship"),
            Verification = Str(r, "verification") ?? "verified",
            Sensitivity = Str(r, "sensitivity"),
            Detail = Str(r, "detail"),
            Party = Str(r, "party"),
            Status = Str(r, "status"),
            Actor = Str(r, "actor"),
            Seq = r.IsDBNull(r.GetOrdinal("seq")) ? 0 : r.GetInt32(r.GetOrdinal("seq")),
        };

        /// <summary>
        /// Most modules store "who" as the user's id. Show the person's name
        /// instead (Created/Approved by), falling back to the stored value.
        /// </summary>
        private static async Task ResolveActorNamesAsync(NpgsqlConnection conn, List<TransactionImpactEffect> rows)
        {
            var ids = rows.Select(x => x.Actor).Where(s => s is not null && Guid.TryParse(s, out _))
                          .Select(s => s!.ToLowerInvariant()).Distinct().ToArray();
            if (ids.Length == 0) return;
            var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            try
            {
                using var cmd = new NpgsqlCommand(
                    "SELECT lower(id), COALESCE(NULLIF(trim(COALESCE(firstname,'') || ' ' || COALESCE(lastname,'')), ''), username, email) " +
                    "FROM aspnetusers WHERE lower(id) = ANY(@Ids)", conn);
                cmd.Parameters.AddWithValue("@Ids", ids);
                using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync()) if (!r.IsDBNull(1)) names[r.GetString(0)] = r.GetString(1);
            }
            catch (PostgresException) { return; }   // names are a courtesy, never a failure
            foreach (var e in rows)
            {
                if (e.Actor is null || !names.TryGetValue(e.Actor, out var n)) continue;
                if (string.Equals(e.Label, e.Actor, StringComparison.OrdinalIgnoreCase)) e.Label = n;
                e.Actor = n;
            }
        }

        private static string? NullIfBlank(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim();
        private static string? Str(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : r.GetValue(i)?.ToString(); }
        private static decimal? DecN(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : r.GetDecimal(i); }
        private static DateTime? DateN(NpgsqlDataReader r, string c)
        { var i = r.GetOrdinal(c); return r.IsDBNull(i) ? null : r.GetDateTime(i); }
    }
}
