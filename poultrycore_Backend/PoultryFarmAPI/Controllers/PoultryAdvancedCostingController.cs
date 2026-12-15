using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using System;
using System.Security.Claims;
using System.Text.Json;
using System.Threading.Tasks;

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>
    /// Advanced Flock Costing &amp; Profitability (migrations 509+), Poultry
    /// companies only. An analytical layer: nothing here posts an expense,
    /// sale, cash, stock or payroll row, and the Standard P&amp;L never reads it.
    ///
    /// <para>
    /// Permissions come from IamPermissionMap's "poultry/advanced-costing" entry
    /// (poultry.advanced-costing): GET = view, POST = create, PUT = edit, and any
    /// route with an /approve or /reverse segment = approve. Switching the feature
    /// on, its policies and batch participation are also owner / admin only
    /// ([SetupAdminOnly]). Company isolation is the IAM filter's (the farmId must
    /// be one the caller belongs to) and every database function re-checks that
    /// each batch, flock and source belongs to that company.
    /// </para>
    /// </summary>
    [ApiController]
    [Route("api/poultry/advanced-costing")]
    [RequireCompanyType("Poultry")]
    public class PoultryAdvancedCostingController : ControllerBase
    {
        private readonly IPoultryAdvancedCostingService _svc;
        public PoultryAdvancedCostingController(IPoultryAdvancedCostingService svc) => _svc = svc;

        private string? Caller => User?.FindFirst(ClaimTypes.Name)?.Value ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private async Task<IActionResult> Guard(string farmId, Func<Task<IActionResult>> run)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest(new { message = "Company ID is required." });
            try { return await run(); }
            catch (AdvancedCostingRuleException ex) { return BadRequest(new { message = ex.Message }); }
        }

        // ---------------------------------------------------------------- settings
        [HttpGet("settings")]
        public Task<IActionResult> Settings([FromQuery] string farmId) =>
            Guard(farmId, async () => Content(await _svc.GetSettingsAsync(farmId), "application/json"));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public Task<IActionResult> SaveSettings([FromQuery] string farmId, [FromBody] JsonElement settings) =>
            Guard(farmId, async () => Content(await _svc.SaveSettingsAsync(farmId, settings.GetRawText(), Caller), "application/json"));

        // ---------------------------------------------------------------- batches & flocks
        [HttpGet("batches")]
        public Task<IActionResult> Batches([FromQuery] string farmId) =>
            Guard(farmId, async () => Content(await _svc.GetBatchesAsync(farmId), "application/json"));

        public class ParticipationBody
        {
            /// <summary>true / false, or null to return to the company default.</summary>
            public bool? Participates { get; set; }
            public string? Notes { get; set; }
        }

        [HttpPut("batches/{batchId:int}/participation")]
        [SetupAdminOnly]
        public Task<IActionResult> SaveParticipation(int batchId, [FromQuery] string farmId, [FromBody] ParticipationBody body) =>
            Guard(farmId, async () =>
            {
                await _svc.SaveBatchParticipationAsync(farmId, batchId, body?.Participates, body?.Notes, Caller);
                return NoContent();
            });

        public class LayingStartBody
        {
            /// <summary>The commercial-laying start, or null to use the first record with eggs.</summary>
            public DateTime? LayingStartDate { get; set; }
            public bool IsEstimated { get; set; }
            public string? Reason { get; set; }
        }

        [HttpPut("flocks/{flockId:int}/laying-start")]
        public Task<IActionResult> SaveLayingStart(int flockId, [FromQuery] string farmId, [FromBody] LayingStartBody body) =>
            Guard(farmId, async () =>
            {
                await _svc.SaveLayingStartAsync(farmId, flockId, body?.LayingStartDate, body?.IsEstimated ?? false, body?.Reason, Caller);
                return NoContent();
            });

        // ---------------------------------------------------------------- source costs
        // GET sources?farmId=&startDate=&endDate=
        [HttpGet("sources")]
        public Task<IActionResult> Sources([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetSourcesAsync(farmId, startDate, endDate), "application/json"));

        // ---------------------------------------------------------------- allocation decisions
        /// <summary>Record a SUGGESTION (create right). It counts only once approved.</summary>
        [HttpPost("decisions")]
        public Task<IActionResult> Suggest([FromQuery] string farmId, [FromBody] AdvancedCostingDecisionInput input) =>
            Guard(farmId, async () =>
            {
                if (input is null) return BadRequest(new { message = "Nothing to save." });
                input.Approve = false;
                return Ok(new { decisionId = await _svc.SaveDecisionAsync(farmId, input, Caller) });
            });

        /// <summary>Record a decision that takes effect now (approve right).</summary>
        [HttpPost("decisions/approve")]
        public Task<IActionResult> Decide([FromQuery] string farmId, [FromBody] AdvancedCostingDecisionInput input) =>
            Guard(farmId, async () =>
            {
                if (input is null) return BadRequest(new { message = "Nothing to save." });
                input.Approve = true;
                return Ok(new { decisionId = await _svc.SaveDecisionAsync(farmId, input, Caller) });
            });

        public class ReviewBody
        {
            public bool Approve { get; set; } = true;
            public string? Reason { get; set; }
        }

        /// <summary>Approve (or, with approve=false, reject) a pending suggestion (approve right).</summary>
        [HttpPost("decisions/{decisionId:int}/approve")]
        public Task<IActionResult> Review(int decisionId, [FromQuery] string farmId, [FromBody] ReviewBody body) =>
            Guard(farmId, async () =>
                Ok(new { decisionId = await _svc.ReviewDecisionAsync(farmId, decisionId, body?.Approve ?? true, body?.Reason, Caller) }));

        public class ReasonBody { public string Reason { get; set; } = string.Empty; }

        /// <summary>Reopen an approved allocation: the cost returns to Unallocated (approve right).</summary>
        [HttpPost("decisions/{decisionId:int}/reverse")]
        public Task<IActionResult> Reopen(int decisionId, [FromQuery] string farmId, [FromBody] ReasonBody body) =>
            Guard(farmId, async () =>
            {
                await _svc.ReopenDecisionAsync(farmId, decisionId, body?.Reason ?? string.Empty, Caller);
                return NoContent();
            });

        [HttpGet("decisions/{decisionId:int}")]
        public Task<IActionResult> Decision(int decisionId, [FromQuery] string farmId) =>
            Guard(farmId, async () =>
            {
                var json = await _svc.GetDecisionAsync(farmId, decisionId);
                return json is null ? NotFound(new { message = "Allocation not found." }) : Content(json, "application/json");
            });

        [HttpGet("audit")]
        public Task<IActionResult> Audit([FromQuery] string farmId) =>
            Guard(farmId, async () => Content(await _svc.ListAuditAsync(farmId), "application/json"));

        // ---------------------------------------------------------------- 510: suggestions
        /// <summary>An explainable suggestion for one cost. Reads only; nothing is saved.</summary>
        [HttpGet("sources/{sourceType}/{sourceId:int}/suggestion")]
        public Task<IActionResult> Suggestion(string sourceType, int sourceId, [FromQuery] string farmId, [FromQuery] int sourceLineId = 0) =>
            Guard(farmId, async () => Content(await _svc.SuggestAsync(farmId, sourceType, sourceId, sourceLineId), "application/json"));

        /// <summary>
        /// Suggestions for every unallocated cost in the period (create right). In
        /// Automatic mode an owner-approved auto-apply rule records approved
        /// allocations; nothing else is ever approved without a person.
        /// </summary>
        [HttpPost("generate")]
        public Task<IActionResult> Generate([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GenerateAsync(farmId, startDate, endDate, Caller), "application/json"));

        public class ApproveManyBody { public int[] DecisionIds { get; set; } = Array.Empty<int>(); }

        /// <summary>Approve several pending suggestions (approve right); each is re-checked.</summary>
        [HttpPost("decisions/bulk/approve")]
        public Task<IActionResult> ApproveMany([FromQuery] string farmId, [FromBody] ApproveManyBody body) =>
            Guard(farmId, async () => Content(await _svc.ApproveManyAsync(farmId, body?.DecisionIds ?? Array.Empty<int>(), Caller), "application/json"));

        // ---------------------------------------------------------------- 510: staff assignments
        [HttpGet("staff")]
        public Task<IActionResult> Staff([FromQuery] string farmId) =>
            Guard(farmId, async () => Content(await _svc.GetStaffAsync(farmId), "application/json"));

        [HttpPost("staff-assignments")]
        public Task<IActionResult> AssignStaff([FromQuery] string farmId, [FromBody] AdvancedCostingStaffAssignmentInput input) =>
            Guard(farmId, async () =>
            {
                if (input is null) return BadRequest(new { message = "Nothing to save." });
                return Ok(new { assignmentId = await _svc.AssignStaffAsync(farmId, input, Caller) });
            });

        public class EndBody { public DateTime EffectiveTo { get; set; } }

        [HttpPut("staff-assignments/{assignmentId:int}/end")]
        public Task<IActionResult> EndAssignment(int assignmentId, [FromQuery] string farmId, [FromBody] EndBody body) =>
            Guard(farmId, async () =>
            {
                if (body is null || body.EffectiveTo == default) return BadRequest(new { message = "Choose the last day of the assignment." });
                await _svc.EndStaffAssignmentAsync(farmId, assignmentId, body.EffectiveTo, Caller);
                return NoContent();
            });

        // ---------------------------------------------------------------- 510: rules (owner / admin)
        [HttpGet("rules")]
        public Task<IActionResult> Rules([FromQuery] string farmId) =>
            Guard(farmId, async () => Content(await _svc.GetRulesAsync(farmId), "application/json"));

        [HttpPost("rules")]
        [SetupAdminOnly]
        public Task<IActionResult> SaveRule([FromQuery] string farmId, [FromBody] JsonElement rule) =>
            Guard(farmId, async () => Ok(new { ruleId = await _svc.SaveRuleAsync(farmId, rule.GetRawText(), Caller) }));

        [HttpPut("rules/{ruleId:int}/retire")]
        [SetupAdminOnly]
        public Task<IActionResult> RetireRule(int ruleId, [FromQuery] string farmId) =>
            Guard(farmId, async () =>
            {
                await _svc.RetireRuleAsync(farmId, ruleId, Caller);
                return NoContent();
            });

        // ---------------------------------------------------------------- 511: establishment & productive life
        public class PolicyBody { public string[] Categories { get; set; } = Array.Empty<string>(); }

        /// <summary>Which cost categories count as flock establishment cost (owner / admin).</summary>
        [HttpPut("settings/establishment-policy")]
        [SetupAdminOnly]
        public Task<IActionResult> SaveEstablishmentPolicy([FromQuery] string farmId, [FromBody] PolicyBody body) =>
            Guard(farmId, async () => Content(await _svc.SaveEstablishmentPolicyAsync(farmId, body?.Categories ?? Array.Empty<string>(), Caller), "application/json"));

        /// <summary>One batch: each flock's establishment cost, assumptions and month-by-month schedule.</summary>
        [HttpGet("batches/{batchId:int}/establishment")]
        public Task<IActionResult> Establishment(int batchId, [FromQuery] string farmId, [FromQuery] DateTime? asOf) =>
            Guard(farmId, async () => Content(await _svc.GetEstablishmentAsync(farmId, batchId, asOf ?? DateTime.UtcNow.Date), "application/json"));

        /// <summary>The source costs behind a flock's figures (drill-down). stage = Establishment | RearingNotEligible | Production.</summary>
        [HttpGet("flocks/{flockId:int}/cost-lines")]
        public Task<IActionResult> FlockCostLines(int flockId, [FromQuery] string farmId, [FromQuery] string? stage) =>
            Guard(farmId, async () => Content(await _svc.GetFlockCostLinesAsync(farmId, flockId, stage), "application/json"));

        /// <summary>Record an effective-dated productive-life assumption or an opening position (owner / admin).</summary>
        [HttpPost("flocks/{flockId:int}/assumptions")]
        [SetupAdminOnly]
        public Task<IActionResult> SaveAssumption(int flockId, [FromQuery] string farmId, [FromBody] JsonElement assumption) =>
            Guard(farmId, async () => Ok(new { assumptionId = await _svc.SaveAssumptionAsync(farmId, flockId, assumption.GetRawText(), Caller) }));

        [HttpPut("assumptions/{assumptionId:int}/withdraw")]
        [SetupAdminOnly]
        public Task<IActionResult> WithdrawAssumption(int assumptionId, [FromQuery] string farmId, [FromBody] ReasonBody body) =>
            Guard(farmId, async () =>
            {
                await _svc.WithdrawAssumptionAsync(farmId, assumptionId, body?.Reason ?? string.Empty, Caller);
                return NoContent();
            });

        /// <summary>Every flock's establishment charge, write-offs and disposals for a period.</summary>
        [HttpGet("flock-period")]
        public Task<IActionResult> FlockPeriod([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetFlockPeriodAsync(farmId, startDate, endDate), "application/json"));

        // ---------------------------------------------------------------- 512: production cost & batch profitability
        /// <summary>Per batch: cost per egg / crate, eggs sold (actual / estimated), cost of eggs sold, disposal result, profit.</summary>
        [HttpGet("batch-profit")]
        public Task<IActionResult> BatchProfit([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetBatchProfitAsync(farmId, startDate, endDate), "application/json"));

        /// <summary>Which batch each egg sale line came from, and how that is known.</summary>
        [HttpGet("egg-attribution")]
        public Task<IActionResult> EggAttribution([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetEggAttributionAsync(farmId, startDate, endDate), "application/json"));

        /// <summary>Each laying flock's establishment charge by month: the Egg Cost Analyzer's pre-laying cost when the feature is on.</summary>
        [HttpGet("flock-months")]
        public Task<IActionResult> FlockMonths([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetFlockMonthsAsync(farmId, startDate, endDate), "application/json"));

        // ---------------------------------------------------------------- 513: Standard vs Advanced, closed months
        /// <summary>Standard P&amp;L and Advanced Farm Profitability for the same period, and the reconciliation between them.</summary>
        [HttpGet("compare")]
        public Task<IActionResult> Compare([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetCompareAsync(farmId, startDate, endDate), "application/json"));

        [HttpGet("periods")]
        public Task<IActionResult> Periods([FromQuery] string farmId) =>
            Guard(farmId, async () => Content(await _svc.GetPeriodsAsync(farmId), "application/json"));

        [HttpGet("periods/{periodId:int}")]
        public Task<IActionResult> PeriodSnapshot(int periodId, [FromQuery] string farmId) =>
            Guard(farmId, async () =>
            {
                var json = await _svc.GetPeriodSnapshotAsync(farmId, periodId);
                return json is null ? NotFound(new { message = "Closed month not found." }) : Content(json, "application/json");
            });

        /// <summary>Close an analysis month (approve right): its figures are kept and changes dated in it are refused.</summary>
        [HttpPost("periods/{month:datetime}/confirm")]
        public Task<IActionResult> CloseMonth(DateTime month, [FromQuery] string farmId) =>
            Guard(farmId, async () => Ok(new { periodId = await _svc.CloseMonthAsync(farmId, month, Caller) }));

        /// <summary>Reopen a closed analysis month (approve right, reason required).</summary>
        [HttpPost("periods/{month:datetime}/reverse")]
        public Task<IActionResult> ReopenMonth(DateTime month, [FromQuery] string farmId, [FromBody] ReasonBody body) =>
            Guard(farmId, async () =>
            {
                await _svc.ReopenMonthAsync(farmId, month, body?.Reason ?? string.Empty, Caller);
                return NoContent();
            });

        // ---------------------------------------------------------------- 514: data completeness
        /// <summary>Per batch, every input the advanced figures need and how it is known; the farm's attributed / unallocated split.</summary>
        [HttpGet("completeness")]
        public Task<IActionResult> Completeness([FromQuery] string farmId, [FromQuery] DateTime startDate, [FromQuery] DateTime endDate) =>
            Guard(farmId, async () => Content(await _svc.GetCompletenessAsync(farmId, startDate, endDate), "application/json"));

        // ---------------------------------------------------------------- 655: bird cost check
        /// <summary>Per batch, the bird cost on the batch record against what reached its flocks (the establishment tile), with the reason for each difference.</summary>
        [HttpGet("bird-cost-check")]
        public Task<IActionResult> BirdCostCheck([FromQuery] string farmId, [FromQuery] DateTime? asOf) =>
            Guard(farmId, async () => Content(await _svc.GetBirdCostCheckAsync(farmId, asOf ?? DateTime.UtcNow.Date), "application/json"));
    }
}
