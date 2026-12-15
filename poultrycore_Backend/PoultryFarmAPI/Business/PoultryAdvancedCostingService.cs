using Npgsql;
using NpgsqlTypes;
using System;
using System.Threading.Tasks;

namespace PoultryFarmAPIWeb.Business
{
    /// <summary>
    /// Advanced Flock Costing &amp; Profitability (migrations 509+). A thin
    /// wrapper over the sppoultryadvcost_* functions: JSON passes through
    /// untouched. It only READS business records; the only rows it writes are
    /// the feature's own settings, batch participation, laying starts and
    /// allocation decisions. Refusals (RAISE EXCEPTION) come back as
    /// <see cref="AdvancedCostingRuleException"/>.
    /// </summary>
    public interface IPoultryAdvancedCostingService
    {
        Task<string> GetSettingsAsync(string farmId);
        Task<string> SaveSettingsAsync(string farmId, string settingsJson, string? by);
        Task<string> GetBatchesAsync(string farmId);
        Task SaveBatchParticipationAsync(string farmId, int batchId, bool? participates, string? notes, string? by);
        Task SaveLayingStartAsync(string farmId, int flockId, DateTime? date, bool isEstimated, string? reason, string? by);
        Task<string> GetSourcesAsync(string farmId, DateTime start, DateTime end);
        Task<int> SaveDecisionAsync(string farmId, AdvancedCostingDecisionInput input, string? by);
        Task<int> ReviewDecisionAsync(string farmId, int decisionId, bool approve, string? reason, string? by);
        Task ReopenDecisionAsync(string farmId, int decisionId, string reason, string? by);
        Task<string?> GetDecisionAsync(string farmId, int decisionId);
        Task<string> ListAuditAsync(string farmId);
        // 510: allocation engine
        Task<string> SuggestAsync(string farmId, string sourceType, int sourceId, int sourceLineId);
        Task<string> GenerateAsync(string farmId, DateTime start, DateTime end, string? by);
        Task<string> ApproveManyAsync(string farmId, int[] decisionIds, string? by);
        Task<string> GetStaffAsync(string farmId);
        Task<int> AssignStaffAsync(string farmId, AdvancedCostingStaffAssignmentInput input, string? by);
        Task EndStaffAssignmentAsync(string farmId, int assignmentId, DateTime to, string? by);
        Task<string> GetRulesAsync(string farmId);
        Task<int> SaveRuleAsync(string farmId, string ruleJson, string? by);
        Task RetireRuleAsync(string farmId, int ruleId, string? by);
        // 511: establishment cost and productive-life schedule
        Task<string> SaveEstablishmentPolicyAsync(string farmId, string[] categories, string? by);
        Task<string> GetEstablishmentAsync(string farmId, int batchId, DateTime asOf);
        Task<string> GetFlockCostLinesAsync(string farmId, int flockId, string? stage);
        Task<int> SaveAssumptionAsync(string farmId, int flockId, string assumptionJson, string? by);
        Task WithdrawAssumptionAsync(string farmId, int assumptionId, string reason, string? by);
        Task<string> GetFlockPeriodAsync(string farmId, DateTime start, DateTime end);
        // 512: production cost, egg attribution, batch profitability
        Task<string> GetBatchProfitAsync(string farmId, DateTime start, DateTime end);
        Task<string> GetEggAttributionAsync(string farmId, DateTime start, DateTime end);
        /// <summary>Each laying flock's establishment charge by calendar month (for the Egg Cost Analyzer).</summary>
        Task<string> GetFlockMonthsAsync(string farmId, DateTime start, DateTime end);
        // 513: Standard vs Advanced, closed months
        Task<string> GetCompareAsync(string farmId, DateTime start, DateTime end);
        Task<string> GetPeriodsAsync(string farmId);
        Task<string?> GetPeriodSnapshotAsync(string farmId, int periodId);
        Task<int> CloseMonthAsync(string farmId, DateTime month, string? by);
        Task ReopenMonthAsync(string farmId, DateTime month, string reason, string? by);
        // 514: data completeness
        Task<string> GetCompletenessAsync(string farmId, DateTime start, DateTime end);

        // 655: bird cost on the batch records vs in flocks
        Task<string> GetBirdCostCheckAsync(string farmId, DateTime asOf);
    }

    public class AdvancedCostingStaffAssignmentInput
    {
        public int StaffId { get; set; }
        public int BatchId { get; set; }
        public int? FlockId { get; set; }
        public decimal Pct { get; set; }
        public DateTime EffectiveFrom { get; set; }
        public DateTime? EffectiveTo { get; set; }
        public string? Notes { get; set; }
    }

    public class AdvancedCostingRuleException : Exception
    {
        public AdvancedCostingRuleException(string message, Exception inner) : base(message, inner) { }
    }

    public class AdvancedCostingDecisionInput
    {
        public string SourceType { get; set; } = string.Empty;
        public int SourceId { get; set; }
        public int SourceLineId { get; set; }
        /// <summary>Allocate | Exclude | LeaveUnallocated</summary>
        public string Decision { get; set; } = "Allocate";
        public string? Method { get; set; }
        /// <summary>UserDefined | SystemEstimated</summary>
        public string? Attribution { get; set; }
        public System.Text.Json.JsonElement Lines { get; set; }
        public System.Text.Json.JsonElement Basis { get; set; }
        public string? Reason { get; set; }
        /// <summary>true = record as approved now; false = a suggestion awaiting review.</summary>
        public bool Approve { get; set; } = true;
    }

    public class PoultryAdvancedCostingService : IPoultryAdvancedCostingService
    {
        private readonly string _cs;
        public PoultryAdvancedCostingService(string cs) => _cs = cs;

        private async Task<T> RunAsync<T>(string sql, Action<NpgsqlParameterCollection> bind, Func<object?, T> read)
        {
            try
            {
                await using var conn = new NpgsqlConnection(_cs);
                await conn.OpenAsync();
                await using var cmd = new NpgsqlCommand(sql, conn);
                bind(cmd.Parameters);
                return read(await cmd.ExecuteScalarAsync());
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                throw new AdvancedCostingRuleException(ex.MessageText, ex);
            }
        }

        private static string Json(object? o) => o is null || o is DBNull ? "null" : (string)o;
        private static object Db(object? v) => v ?? DBNull.Value;
        private static string RawOrNull(System.Text.Json.JsonElement e) =>
            e.ValueKind is System.Text.Json.JsonValueKind.Undefined or System.Text.Json.JsonValueKind.Null ? "null" : e.GetRawText();

        public Task<string> GetSettingsAsync(string farmId) =>
            RunAsync("SELECT fnpoultryadvcost_settingsjson(p_farmid => @FarmId::text)::text",
                p => p.AddWithValue("@FarmId", farmId), Json);

        public Task<string> SaveSettingsAsync(string farmId, string settingsJson, string? by) =>
            RunAsync("SELECT sppoultryadvcost_settingssave(p_farmid => @FarmId::text, p_settings => @S::jsonb, p_by => @By::text)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@S", settingsJson); p.AddWithValue("@By", Db(by)); }, Json);

        public Task<string> GetBatchesAsync(string farmId) =>
            RunAsync("SELECT sppoultryadvcost_batchesjson(p_farmid => @FarmId::text)::text",
                p => p.AddWithValue("@FarmId", farmId), Json);

        public Task SaveBatchParticipationAsync(string farmId, int batchId, bool? participates, string? notes, string? by) =>
            RunAsync("SELECT sppoultryadvcost_batchparticipationsave(p_farmid => @FarmId::text, p_batchid => @Batch::int, " +
                     "p_participates => @P::boolean, p_notes => @Notes::text, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Batch", batchId);
                    p.Add(new NpgsqlParameter("@P", NpgsqlDbType.Boolean) { Value = Db(participates) });
                    p.AddWithValue("@Notes", Db(notes));
                    p.AddWithValue("@By", Db(by));
                }, _ => 0);

        public Task SaveLayingStartAsync(string farmId, int flockId, DateTime? date, bool isEstimated, string? reason, string? by) =>
            RunAsync("SELECT sppoultryadvcost_layingstartsave(p_farmid => @FarmId::text, p_flockid => @Flock::int, p_date => @D::date, " +
                     "p_isestimated => @Est::boolean, p_reason => @Reason::text, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Flock", flockId);
                    p.Add(new NpgsqlParameter("@D", NpgsqlDbType.Date) { Value = Db(date?.Date) });
                    p.AddWithValue("@Est", isEstimated);
                    p.AddWithValue("@Reason", Db(reason));
                    p.AddWithValue("@By", Db(by));
                }, _ => 0);

        public Task<string> GetSourcesAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync("SELECT sppoultryadvcost_sourcesjson(p_farmid => @FarmId::text, p_startdate => @Start::date, p_enddate => @End::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        public Task<int> SaveDecisionAsync(string farmId, AdvancedCostingDecisionInput i, string? by) =>
            RunAsync("SELECT sppoultryadvcost_decisionsave(p_farmid => @FarmId::text, p_sourcetype => @Type::text, p_sourceid => @Id::int, " +
                     "p_sourcelineid => @Line::int, p_decision => @Dec::text, p_method => @Method::text, p_attribution => @Attr::text, " +
                     "p_lines => @Lines::jsonb, p_basis => @Basis::jsonb, p_reason => @Reason::text, p_approve => @Approve::boolean, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Type", i.SourceType ?? string.Empty);
                    p.AddWithValue("@Id", i.SourceId);
                    p.AddWithValue("@Line", i.SourceLineId);
                    p.AddWithValue("@Dec", i.Decision ?? "Allocate");
                    p.AddWithValue("@Method", Db(i.Method));
                    p.AddWithValue("@Attr", Db(i.Attribution));
                    var lines = RawOrNull(i.Lines);
                    p.AddWithValue("@Lines", lines == "null" ? "[]" : lines);
                    var basis = RawOrNull(i.Basis);
                    p.Add(new NpgsqlParameter("@Basis", NpgsqlDbType.Text) { Value = basis == "null" ? DBNull.Value : basis });
                    p.AddWithValue("@Reason", Db(i.Reason));
                    p.AddWithValue("@Approve", i.Approve);
                    p.AddWithValue("@By", Db(by));
                }, o => Convert.ToInt32(o));

        public Task<int> ReviewDecisionAsync(string farmId, int decisionId, bool approve, string? reason, string? by) =>
            RunAsync("SELECT sppoultryadvcost_decisionreview(p_farmid => @FarmId::text, p_decisionid => @Id::int, " +
                     "p_approve => @Approve::boolean, p_reason => @Reason::text, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Id", decisionId);
                    p.AddWithValue("@Approve", approve);
                    p.AddWithValue("@Reason", Db(reason));
                    p.AddWithValue("@By", Db(by));
                }, o => Convert.ToInt32(o));

        public Task ReopenDecisionAsync(string farmId, int decisionId, string reason, string? by) =>
            RunAsync("SELECT sppoultryadvcost_decisionreopen(p_farmid => @FarmId::text, p_decisionid => @Id::int, p_reason => @Reason::text, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Id", decisionId);
                    p.AddWithValue("@Reason", reason ?? string.Empty);
                    p.AddWithValue("@By", Db(by));
                }, _ => 0);

        public async Task<string?> GetDecisionAsync(string farmId, int decisionId)
        {
            var json = await RunAsync("SELECT sppoultryadvcost_decisionjson(p_farmid => @FarmId::text, p_decisionid => @Id::int)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Id", decisionId); }, Json);
            return json == "null" ? null : json;
        }

        public Task<string> ListAuditAsync(string farmId) =>
            RunAsync("SELECT sppoultryadvcost_auditlist(p_farmid => @FarmId::text)::text", p => p.AddWithValue("@FarmId", farmId), Json);

        // ---------------------------------------------------------------- 510
        public Task<string> SuggestAsync(string farmId, string sourceType, int sourceId, int sourceLineId) =>
            RunAsync("SELECT fnpoultryadvcost_suggest(p_farmid => @FarmId::text, p_sourcetype => @Type::text, p_sourceid => @Id::int, p_sourcelineid => @Line::int)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Type", sourceType ?? string.Empty); p.AddWithValue("@Id", sourceId); p.AddWithValue("@Line", sourceLineId); }, Json);

        public Task<string> GenerateAsync(string farmId, DateTime start, DateTime end, string? by) =>
            RunAsync("SELECT sppoultryadvcost_generate(p_farmid => @FarmId::text, p_startdate => @Start::date, p_enddate => @End::date, p_by => @By::text)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); p.AddWithValue("@By", Db(by)); }, Json);

        public Task<string> ApproveManyAsync(string farmId, int[] decisionIds, string? by) =>
            RunAsync("SELECT sppoultryadvcost_approvemany(p_farmid => @FarmId::text, p_decisionids => @Ids::int[], p_by => @By::text)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Ids", decisionIds ?? Array.Empty<int>()); p.AddWithValue("@By", Db(by)); }, Json);

        public Task<string> GetStaffAsync(string farmId) =>
            RunAsync("SELECT sppoultryadvcost_staffjson(p_farmid => @FarmId::text)::text", p => p.AddWithValue("@FarmId", farmId), Json);

        public Task<int> AssignStaffAsync(string farmId, AdvancedCostingStaffAssignmentInput i, string? by) =>
            RunAsync("SELECT sppoultryadvcost_staffassign(p_farmid => @FarmId::text, p_staffid => @Staff::int, p_batchid => @Batch::int, " +
                     "p_flockid => @Flock::int, p_pct => @Pct::numeric, p_from => @From::date, p_to => @To::date, p_notes => @Notes::text, p_by => @By::text)",
                p =>
                {
                    p.AddWithValue("@FarmId", farmId);
                    p.AddWithValue("@Staff", i.StaffId);
                    p.AddWithValue("@Batch", i.BatchId);
                    p.Add(new NpgsqlParameter("@Flock", NpgsqlDbType.Integer) { Value = Db(i.FlockId) });
                    p.AddWithValue("@Pct", i.Pct);
                    p.AddWithValue("@From", i.EffectiveFrom.Date);
                    p.Add(new NpgsqlParameter("@To", NpgsqlDbType.Date) { Value = Db(i.EffectiveTo?.Date) });
                    p.AddWithValue("@Notes", Db(i.Notes));
                    p.AddWithValue("@By", Db(by));
                }, o => Convert.ToInt32(o));

        public Task EndStaffAssignmentAsync(string farmId, int assignmentId, DateTime to, string? by) =>
            RunAsync("SELECT sppoultryadvcost_staffassignend(p_farmid => @FarmId::text, p_assignmentid => @Id::int, p_to => @To::date, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Id", assignmentId); p.AddWithValue("@To", to.Date); p.AddWithValue("@By", Db(by)); }, _ => 0);

        public Task<string> GetRulesAsync(string farmId) =>
            RunAsync("SELECT sppoultryadvcost_rulesjson(p_farmid => @FarmId::text)::text", p => p.AddWithValue("@FarmId", farmId), Json);

        public Task<int> SaveRuleAsync(string farmId, string ruleJson, string? by) =>
            RunAsync("SELECT sppoultryadvcost_rulesave(p_farmid => @FarmId::text, p_rule => @R::jsonb, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@R", ruleJson); p.AddWithValue("@By", Db(by)); }, o => Convert.ToInt32(o));

        public Task RetireRuleAsync(string farmId, int ruleId, string? by) =>
            RunAsync("SELECT sppoultryadvcost_ruleretire(p_farmid => @FarmId::text, p_ruleid => @Id::int, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Id", ruleId); p.AddWithValue("@By", Db(by)); }, _ => 0);

        // ---------------------------------------------------------------- 511
        public Task<string> SaveEstablishmentPolicyAsync(string farmId, string[] categories, string? by) =>
            RunAsync("SELECT sppoultryadvcost_establishmentpolicysave(p_farmid => @FarmId::text, p_categories => @Cats::text[], p_by => @By::text)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Cats", categories ?? Array.Empty<string>()); p.AddWithValue("@By", Db(by)); }, Json);

        public Task<string> GetEstablishmentAsync(string farmId, int batchId, DateTime asOf) =>
            RunAsync("SELECT sppoultryadvcost_establishmentjson(p_farmid => @FarmId::text, p_batchid => @Batch::int, p_asof => @AsOf::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Batch", batchId); p.AddWithValue("@AsOf", asOf.Date); }, Json);

        public Task<string> GetFlockCostLinesAsync(string farmId, int flockId, string? stage) =>
            RunAsync("SELECT sppoultryadvcost_flocklinesjson(p_farmid => @FarmId::text, p_flockid => @Flock::int, p_stage => @Stage::text)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Flock", flockId); p.AddWithValue("@Stage", Db(stage)); }, Json);

        public Task<int> SaveAssumptionAsync(string farmId, int flockId, string assumptionJson, string? by) =>
            RunAsync("SELECT sppoultryadvcost_assumptionsave(p_farmid => @FarmId::text, p_flockid => @Flock::int, p_a => @A::jsonb, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Flock", flockId); p.AddWithValue("@A", assumptionJson); p.AddWithValue("@By", Db(by)); },
                o => Convert.ToInt32(o));

        public Task WithdrawAssumptionAsync(string farmId, int assumptionId, string reason, string? by) =>
            RunAsync("SELECT sppoultryadvcost_assumptionwithdraw(p_farmid => @FarmId::text, p_assumptionid => @Id::int, p_reason => @Reason::text, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Id", assumptionId); p.AddWithValue("@Reason", reason ?? string.Empty); p.AddWithValue("@By", Db(by)); },
                _ => 0);

        public Task<string> GetFlockPeriodAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync("SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.batchid, x.flockid), '[]'::jsonb)::text " +
                     "FROM fnpoultryadvcost_flockperiod(p_farmid => @FarmId::text, p_from => @Start::date, p_to => @End::date) x",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        // ---------------------------------------------------------------- 512
        public Task<string> GetBatchProfitAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync("SELECT sppoultryadvcost_batchprofitjson(p_farmid => @FarmId::text, p_from => @Start::date, p_to => @End::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        public Task<string> GetEggAttributionAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync("SELECT sppoultryadvcost_eggattributionjson(p_farmid => @FarmId::text, p_from => @Start::date, p_to => @End::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        public Task<string> GetFlockMonthsAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync(
                "WITH pools AS (SELECT l.flockid, SUM(l.amount) AS pool " +
                "               FROM fnpoultryadvcost_flocklines(@FarmId::text, DATE '1900-01-01', @End::date) l " +
                "               WHERE l.stage = 'Establishment' AND l.flockid IS NOT NULL GROUP BY l.flockid) " +
                "SELECT COALESCE(jsonb_agg(jsonb_build_object('flockId', f.flockid, 'month', s.month, 'charge', s.charge, " +
                "                                             'abnormalWriteOff', s.abnormalwriteoff) ORDER BY f.flockid, s.month), '[]'::jsonb)::text " +
                "FROM flock f LEFT JOIN pools p ON p.flockid = f.flockid " +
                "CROSS JOIN LATERAL fnpoultryadvcost_flockschedule(@FarmId::text, f.flockid, date_trunc('month', @Start::date)::date, @End::date, COALESCE(p.pool, 0)) s " +
                "WHERE f.farmid = @FarmId::text AND NOT COALESCE(f.isdeleted, false) AND COALESCE(f.flocktype, 'Layer') = 'Layer' " +
                "  AND s.month IS NOT NULL AND (s.charge <> 0 OR s.abnormalwriteoff <> 0)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        // ---------------------------------------------------------------- 513
        public Task<string> GetCompareAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync("SELECT sppoultryadvcost_comparejson(p_farmid => @FarmId::text, p_from => @Start::date, p_to => @End::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        public Task<string> GetPeriodsAsync(string farmId) =>
            RunAsync("SELECT sppoultryadvcost_periodsjson(p_farmid => @FarmId::text)::text", p => p.AddWithValue("@FarmId", farmId), Json);

        public async Task<string?> GetPeriodSnapshotAsync(string farmId, int periodId)
        {
            var json = await RunAsync("SELECT sppoultryadvcost_periodsnapshot(p_farmid => @FarmId::text, p_periodid => @Id::int)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Id", periodId); }, Json);
            return json == "null" ? null : json;
        }

        public Task<int> CloseMonthAsync(string farmId, DateTime month, string? by) =>
            RunAsync("SELECT sppoultryadvcost_closemonth(p_farmid => @FarmId::text, p_month => @M::date, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@M", month.Date); p.AddWithValue("@By", Db(by)); }, o => Convert.ToInt32(o));

        public Task ReopenMonthAsync(string farmId, DateTime month, string reason, string? by) =>
            RunAsync("SELECT sppoultryadvcost_reopenmonth(p_farmid => @FarmId::text, p_month => @M::date, p_reason => @Reason::text, p_by => @By::text)",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@M", month.Date); p.AddWithValue("@Reason", reason ?? string.Empty); p.AddWithValue("@By", Db(by)); }, _ => 0);

        // ---------------------------------------------------------------- 514
        public Task<string> GetCompletenessAsync(string farmId, DateTime start, DateTime end) =>
            RunAsync("SELECT sppoultryadvcost_completenessjson(p_farmid => @FarmId::text, p_from => @Start::date, p_to => @End::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@Start", start.Date); p.AddWithValue("@End", end.Date); }, Json);

        // ---------------------------------------------------------------- 655
        public Task<string> GetBirdCostCheckAsync(string farmId, DateTime asOf) =>
            RunAsync("SELECT sppoultryadvcost_birdcostcheckjson(p_farmid => @FarmId::text, p_asof => @AsOf::date)::text",
                p => { p.AddWithValue("@FarmId", farmId); p.AddWithValue("@AsOf", asOf.Date); }, Json);
    }
}
