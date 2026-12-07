// Livestock cash like poultry (migration 601): account list with counts and
// clearing, adjustments, transfer Draft -> Approve, reconciliation
// Draft -> Post -> Reverse, and the Cash Flow rows.
// PERMISSIONS (IamPermissionMap): livestock/cash-accounts -> livestock.cash,
// livestock/cash-transfers, livestock/cash-reconciliation, livestock/cash-flow.

using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using static PoultryFarmAPIWeb.Business.LivestockDb;

namespace PoultryFarmAPIWeb.Controllers
{
    [Authorize]
    [ApiController]
    [Route("api/Livestock")]
    [RequireCompanyType("Livestock")]
    public class LivestockCashLikePoultryController : LivestockControllerBase
    {
        public LivestockCashLikePoultryController(ILivestockDb db) : base(db) { }

        // ---- Accounts --------------------------------------------------------
        [HttpGet("cash-accounts/full")]
        public Task<IActionResult> Accounts([FromQuery] string farmId, [FromQuery] bool includeInactive = false)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcashaccount_listfull", Text("p_farmid", farmId), Bool("p_includeinactive", includeInactive))));

        [HttpDelete("cash-accounts/{id:int}")]
        public Task<IActionResult> DeleteAccount(int id, [FromQuery] string farmId)
            => Write(farmId, async by => { await Db.ExecAsync("splivestockcashaccount_delete", Text("p_farmid", farmId), Int("p_id", id), Text("p_by", by)); return NoContent(); });

        [HttpGet("cash-accounts/{id:int}/uncleared")]
        public Task<IActionResult> Uncleared(int id, [FromQuery] string farmId, [FromQuery] DateTime? to)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcash_uncleared", Text("p_farmid", farmId), Int("p_accountid", id), Date("p_to", to))));

        /// <summary>Body: { farmId, cleared }.</summary>
        [HttpPost("cash-accounts/transactions/{txId:int}/cleared")]
        public Task<IActionResult> Cleared(int txId, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                var cleared = body.TryGetProperty("cleared", out var c) && c.ValueKind == JsonValueKind.True;
                await Db.ExecAsync("splivestockcash_setcleared", Text("p_farmid", FarmOf(body)), Int("p_txid", txId), Bool("p_cleared", cleared), Text("p_by", by));
                return NoContent();
            });

        /// <summary>Body: { farmId, accountId, date, kind: OpeningBalance|Correction, amount (signed), reason }.</summary>
        [HttpPost("cash-accounts/adjustments")]
        public Task<IActionResult> Adjust([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new { adjustmentId = await Db.IntAsync("splivestockcash_adjust", Text("p_farmid", FarmOf(body)), Jsonb("p_a", body.GetRawText()), Text("p_by", by)) }));

        [HttpPost("cash-accounts/adjustments/{id:int}/reverse")]
        public Task<IActionResult> ReverseAdjust(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestockcash_adjustreverse", Text("p_farmid", FarmOf(body)), Int("p_id", id), Text("p_reason", Str(body, "reason")), Text("p_by", by)); return NoContent(); });

        // ---- Transfers -------------------------------------------------------
        [HttpPost("cash-transfers/{id:int}/approve")]
        public Task<IActionResult> ApproveTransfer(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestocktransfer_approve", Text("p_farmid", FarmOf(body)), Int("p_id", id), Text("p_by", by)); return NoContent(); });

        // ---- Reconciliation --------------------------------------------------
        /// <summary>Body: { farmId, accountId, date, counted, reason, notes, clearedTxIds }. Saves (or replaces) the account's draft.</summary>
        [HttpPost("cash-reconciliation/drafts")]
        public Task<IActionResult> SaveDraft([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockreconcile_savedraft", Text("p_farmid", FarmOf(body)), Jsonb("p_r", body.GetRawText()), Text("p_by", by))));

        [HttpPost("cash-reconciliation/{id:int}/post")]
        public Task<IActionResult> PostDraft(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockreconcile_postdraft", Text("p_farmid", FarmOf(body)), Int("p_id", id), Text("p_by", by))));

        [HttpDelete("cash-reconciliation/{id:int}")]
        public Task<IActionResult> DeleteDraft(int id, [FromQuery] string farmId)
            => Write(farmId, async by => { await Db.ExecAsync("splivestockreconcile_deletedraft", Text("p_farmid", farmId), Int("p_id", id), Text("p_by", by)); return NoContent(); });

        [HttpPost("cash-reconciliation/{id:int}/reverse")]
        public Task<IActionResult> ReverseRecon(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestockreconcile_reverse", Text("p_farmid", FarmOf(body)), Int("p_id", id), Text("p_reason", Str(body, "reason")), Text("p_by", by)); return NoContent(); });

        // ---- Cash flow ---------------------------------------------------------
        [HttpGet("reports/cash-flow-rows")]
        public Task<IActionResult> CashFlowRows([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? accountId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestock_cashflowrows", Text("p_farmid", farmId),
                Jsonb("p_filter", LsJson.Filter(new { from = from?.ToString("yyyy-MM-dd"), to = to?.ToString("yyyy-MM-dd"), accountId })))));
    }
}
