// Livestock Payroll (Draft -> Approved -> Paid, templates), Employee Loans &
// Advances and Employee Credit -- migration 581.
// PERMISSIONS (IamPermissionMap): livestock/payrolls, livestock/pay-templates
// -> livestock.payroll; livestock/employee-loans; livestock/employee-credit.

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
    public class LivestockPayrollRunsController : LivestockControllerBase
    {
        public LivestockPayrollRunsController(ILivestockDb db) : base(db) { }

        // ---- Payroll ---------------------------------------------------------
        [HttpGet("payrolls")]
        public Task<IActionResult> List([FromQuery] string farmId, [FromQuery] string? status)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockpayroll_list", Text("p_farmid", farmId), Jsonb("p_filter", LsJson.Filter(new { status })))));

        [HttpGet("payrolls/{id:int}")]
        public Task<IActionResult> Get(int id, [FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockpayroll_get", Text("p_farmid", farmId), Int("p_id", id))));

        /// <summary>Body: { farmId, periodStart, periodEnd, accountId, notes, lines: [...] }. Creates a draft.</summary>
        [HttpPost("payrolls")]
        public Task<IActionResult> Create([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_save", Text("p_farmid", FarmOf(body)), Int("p_id", null),
                Jsonb("p_p", body.GetRawText()), Text("p_by", by))));

        [HttpPut("payrolls/{id:int}")]
        public Task<IActionResult> Update(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_save", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Jsonb("p_p", body.GetRawText()), Text("p_by", by))));

        [HttpDelete("payrolls/{id:int}")]
        public Task<IActionResult> Delete(int id, [FromQuery] string farmId)
            => Write(farmId, async by => { await Db.ExecAsync("splivestockpayroll_delete", Text("p_farmid", farmId), Int("p_id", id), Text("p_by", by)); return NoContent(); });

        [HttpPost("payrolls/{id:int}/approve")]
        public Task<IActionResult> Approve(int id, [FromBody] JsonElement body) => Status(id, "approve", body);

        [HttpPost("payrolls/{id:int}/unapprove")]
        public Task<IActionResult> Reopen(int id, [FromBody] JsonElement body) => Status(id, "reopen", body);

        [HttpPost("payrolls/{id:int}/cancel")]
        public Task<IActionResult> Cancel(int id, [FromBody] JsonElement body) => Status(id, "cancel", body);

        private static int? IntOrNull(JsonElement body, string name)
            => body.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : null;

        private Task<IActionResult> Status(int id, string action, JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_setstatus", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Text("p_action", action), Text("p_reason", Str(body, "reason")), Text("p_by", by))));

        /// <summary>Body: { farmId, payDate, accountId }.</summary>
        [HttpPost("payrolls/{id:int}/pay")]
        public Task<IActionResult> Pay(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_pay", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Jsonb("p_d", body.GetRawText()), Text("p_by", by))));

        /// <summary>623. Body: { farmId, payDate, accountId }. Approve and pay in one transaction.</summary>
        [HttpPost("payrolls/{id:int}/approve-and-pay")]
        public Task<IActionResult> ApproveAndPay(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_approveandpay", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Jsonb("p_d", body.GetRawText()), Text("p_by", by))));

        /// <summary>623. Body: { farmId, accountId }. Change the paid-from account before payment (null clears).</summary>
        [HttpPost("payrolls/{id:int}/account")]
        public Task<IActionResult> SetAccount(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_setaccount", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Int("p_accountid", IntOrNull(body, "accountId")), Text("p_by", by))));

        [HttpPost("payrolls/{id:int}/reverse")]
        public Task<IActionResult> Reverse(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_reverse", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Text("p_reason", Str(body, "reason")), Text("p_by", by))));

        // ---- Templates -------------------------------------------------------
        [HttpGet("pay-templates")]
        public Task<IActionResult> Templates([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockpaytemplate_list", Text("p_farmid", farmId))));

        [HttpPost("pay-templates")]
        public Task<IActionResult> AddTemplate([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new { templateId = await Db.IntAsync("splivestockpaytemplate_save", Text("p_farmid", FarmOf(body)), Int("p_id", null), Jsonb("p_t", body.GetRawText()), Text("p_by", by)) }));

        [HttpPut("pay-templates/{id:int}")]
        public Task<IActionResult> UpdateTemplate(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new { templateId = await Db.IntAsync("splivestockpaytemplate_save", Text("p_farmid", FarmOf(body)), Int("p_id", id), Jsonb("p_t", body.GetRawText()), Text("p_by", by)) }));

        [HttpDelete("pay-templates/{id:int}")]
        public Task<IActionResult> DeleteTemplate(int id, [FromQuery] string farmId)
            => Write(farmId, async by => { await Db.ExecAsync("splivestockpaytemplate_delete", Text("p_farmid", farmId), Int("p_id", id), Text("p_by", by)); return NoContent(); });

        /// <summary>Body: { farmId, periodStart, periodEnd }. A new draft payroll from the template.</summary>
        [HttpPost("pay-templates/{id:int}/create-run")]
        public Task<IActionResult> FromTemplate(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockpayroll_fromtemplate", Text("p_farmid", FarmOf(body)), Int("p_templateid", id),
                Date("p_start", DateOf(body, "periodStart")), Date("p_end", DateOf(body, "periodEnd")), Text("p_by", by))));

        // ---- Employee loans & advances ------------------------------------
        [HttpGet("employee-loans")]
        public Task<IActionResult> Loans([FromQuery] string farmId, [FromQuery] int? staffId, [FromQuery] string? status, [FromQuery] string? type, [FromQuery] string? search)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockemployeeloan_list", Text("p_farmid", farmId),
                Jsonb("p_filter", LsJson.Filter(new { staffId, status, type, search })))));

        [HttpGet("employee-loans/summary")]
        public Task<IActionResult> LoanSummary([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockemployeeloan_summary", Text("p_farmid", farmId))));

        [HttpPost("employee-loans")]
        public Task<IActionResult> AddLoan([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockemployeeloan_create", Text("p_farmid", FarmOf(body)), Jsonb("p_l", body.GetRawText()), Text("p_by", by))));

        [HttpPost("employee-loans/{id:int}/disburse")]
        public Task<IActionResult> Disburse(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockemployeeloan_disburse", Text("p_farmid", FarmOf(body)), Int("p_id", id), Jsonb("p_d", body.GetRawText()), Text("p_by", by))));

        [HttpPost("employee-loans/{id:int}/cancel")]
        public Task<IActionResult> CancelLoan(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestockemployeeloan_cancel", Text("p_farmid", FarmOf(body)), Int("p_id", id), Text("p_reason", Str(body, "reason")), Text("p_by", by)); return NoContent(); });

        /// <summary>Body: { farmId, loanId, amount, date, method, accountId, reference }.</summary>
        [HttpPost("employee-loans/repayments")]
        public Task<IActionResult> Repay([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new { repaymentId = await Db.IntAsync("splivestockemployeeloan_repay", Text("p_farmid", FarmOf(body)), Jsonb("p_r", body.GetRawText()), Text("p_by", by)) }));

        [HttpPost("employee-loans/{id:int}/reverse")]
        public Task<IActionResult> ReverseLoan(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestockstaffloan_reverse", Text("p_farmid", FarmOf(body)), Text("p_kind", "Loan"), Int("p_id", id), Text("p_reason", Str(body, "reason")), Text("p_by", by)); return NoContent(); });

        [HttpPost("employee-loans/repayments/{id:int}/reverse")]
        public Task<IActionResult> ReverseRepayment(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestockstaffloan_reverse", Text("p_farmid", FarmOf(body)), Text("p_kind", "Repayment"), Int("p_id", id), Text("p_reason", Str(body, "reason")), Text("p_by", by)); return NoContent(); });

        // ---- Employee credit ------------------------------------------------
        [HttpGet("employee-credit")]
        public Task<IActionResult> Credit([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockemployeecredit_summary", Text("p_farmid", farmId))));

        [HttpGet("employee-credit/entries")]
        public Task<IActionResult> CreditEntries([FromQuery] string farmId, [FromQuery] int? staffId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockemployeecredit_entries", Text("p_farmid", farmId), Int("p_staffid", staffId))));

        /// <summary>Body: { farmId, staffId, kind: WagesOwed|OpeningBalance|Deposit|Payout, amount, date, accountId, method, reference, note }.</summary>
        [HttpPost("employee-credit")]
        public Task<IActionResult> AddCredit([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new { entryId = await Db.IntAsync("splivestockemployeecredit_post", Text("p_farmid", FarmOf(body)), Jsonb("p_c", body.GetRawText()), Text("p_by", by)) }));

        [HttpPost("employee-credit/{id:int}/reverse")]
        public Task<IActionResult> ReverseCredit(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => { await Db.ExecAsync("splivestockemployeecredit_reverse", Text("p_farmid", FarmOf(body)), Int("p_id", id), Text("p_reason", Str(body, "reason")), Text("p_by", by)); return NoContent(); });
    }
}
