// Livestock endpoints from migration 462: sales, customer payments and
// balances, paid expenses (with bills on purchases listed alongside).
//
// Customers themselves are the shared api/Customer (the same list every
// company type uses; IamPermissionMap's *.customers resolves to
// livestock.customers on a Livestock farm).
//
// PERMISSIONS (IamPermissionMap): livestock/sales -> livestock.sales,
// livestock/customer-payments -> livestock.customer-payments,
// livestock/customer-balances -> livestock.customer-balances,
// livestock/expenses -> livestock.expenses. Reversals are POSTs to .../reversal.

using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Models;
using static PoultryFarmAPIWeb.Business.LivestockDb;

namespace PoultryFarmAPIWeb.Controllers
{
    [Authorize]
    [ApiController]
    [Route("api/Livestock/sales")]
    [RequireCompanyType("Livestock")]
    public class LivestockSaleController : LivestockControllerBase
    {
        // 593: poultry's sale approval step (poultrypendingsales).
        private readonly IPoultrySaleApprovalService _approval;
        public LivestockSaleController(ILivestockDb db, IPoultrySaleApprovalService approval) : base(db) { _approval = approval; }

        private string? CallerId => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;

        [HttpGet]
        public Task<IActionResult> List([FromQuery] string farmId, [FromQuery] int? customerId, [FromQuery] string? status,
                                        [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? groupId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksale_list", Text("p_farmid", farmId),
                Jsonb("p_filter", LsJson.Filter(new { customerId, status, groupId,
                    from = from?.ToString("yyyy-MM-dd"), to = to?.ToString("yyyy-MM-dd") })))));

        /// <summary>What can be sold now: groups, tagged animals, stock with stock.</summary>
        [HttpGet("options")]
        public Task<IActionResult> Options([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksale_options", Text("p_farmid", farmId))));

        [HttpGet("{id:int}")]
        public Task<IActionResult> Get(int id, [FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksale_get", Text("p_farmid", farmId), Int("p_id", id))));

        /// <summary>Body: { farmId, customerId, date, dueDate, notes, overrideWithdrawal, lines: [...], amountReceived, accountId, paymentMethod }.</summary>
        [HttpPost]
        public Task<IActionResult> Create([FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                // 593: a sale by someone who may not approve livestock sales waits.
                if (CallerId is string caller && await _approval.MustWaitAsync(caller, FarmOf(body)!))
                {
                    var pendingId = await _approval.SubmitLivestockAsync(FarmOf(body)!, body.GetRawText(), caller);
                    return Accepted(new PoultrySaleSubmitted { PendingSaleId = pendingId });
                }
                return Ok(new
                {
                    saleId = await Db.IntAsync("splivestocksale_create", Text("p_farmid", FarmOf(body)), Jsonb("p_s", body.GetRawText()), Text("p_by", by)),
                });
            });

        // ================================================================ 593
        // Livestock sales waiting for approval -- poultry's step (527), on the
        // same tables. Every decision is checked here as well as by IAM.

        [HttpGet("approval")]
        public async Task<IActionResult> GetApproval([FromQuery] string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest(new { message = "Company ID is required." });
            if (CallerId is not string me) return Unauthorized();
            return Ok(await _approval.GetInfoAsync(me, farmId));
        }

        [HttpPut("approval")]
        public async Task<IActionResult> SetApproval([FromBody] PoultrySaleApprovalSetting body)
        {
            if (body is null || string.IsNullOrWhiteSpace(body.FarmId)) return BadRequest(new { message = "Company ID is required." });
            if (CallerId is not string me) return Unauthorized();
            if (!await _approval.IsOwnerAsync(me, body.FarmId))
                return StatusCode(403, new { message = "Only the company owner can change whether sales need approval." });
            await _approval.SetNeedApprovalAsync(body.FarmId, body.NeedApproval, me);
            return Ok(await _approval.GetInfoAsync(me, body.FarmId));
        }

        [HttpGet("pending")]
        public async Task<IActionResult> ListPending([FromQuery] string farmId, [FromQuery] string? status)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest(new { message = "Company ID is required." });
            return Ok(await _approval.ListAsync(farmId, status));
        }

        private async Task<IActionResult?> MayChange(int id, string farmId, string me)
        {
            var row = await _approval.GetAsync(id, farmId);
            if (row is null) return NotFound(new { message = "This waiting sale was not found." });
            if (row.SubmittedBy != me && !await _approval.IsApproverAsync(me, farmId))
                return StatusCode(403, new { message = "Only the person who entered this sale, or someone who can approve sales, can change it." });
            return null;
        }

        /// <summary>PUT api/Livestock/sales/pending/5 -- body as POST api/Livestock/sales.</summary>
        [HttpPut("pending/{id:int}")]
        public async Task<IActionResult> UpdatePending(int id, [FromBody] JsonElement body)
        {
            var farmId = FarmOf(body);
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest(new { message = "Company ID is required." });
            if (CallerId is not string me) return Unauthorized();
            if (await MayChange(id, farmId, me) is IActionResult refused) return refused;
            try { await _approval.UpdateLivestockAsync(id, farmId, body.GetRawText(), me); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return Ok(new PoultrySaleSubmitted { PendingSaleId = id, Message = "Changes saved. The sale is waiting for approval." });
        }

        [HttpPost("pending/{id:int}/approve")]
        public async Task<IActionResult> ApprovePending(int id, [FromBody] PoultryPendingSaleDecision body)
        {
            if (body is null || string.IsNullOrWhiteSpace(body.FarmId)) return BadRequest(new { message = "Company ID is required." });
            if (CallerId is not string me) return Unauthorized();
            if (!await _approval.IsApproverAsync(me, body.FarmId))
                return StatusCode(403, new { code = "forbidden", message = "You do not have permission to approve sales.", requiredPermission = "livestock.sales.approve" });
            try { return Ok(await _approval.ApproveAsync(id, body.FarmId, me)); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
        }

        [HttpPost("pending/{id:int}/reject")]
        public async Task<IActionResult> RejectPending(int id, [FromBody] PoultryPendingSaleDecision body)
        {
            if (body is null || string.IsNullOrWhiteSpace(body.FarmId)) return BadRequest(new { message = "Company ID is required." });
            if (CallerId is not string me) return Unauthorized();
            if (!await _approval.IsApproverAsync(me, body.FarmId))
                return StatusCode(403, new { code = "forbidden", message = "You do not have permission to approve sales.", requiredPermission = "livestock.sales.approve" });
            try { await _approval.RejectAsync(id, body.FarmId, body.Reason ?? "", me); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        [HttpPost("pending/{id:int}/withdraw")]
        public async Task<IActionResult> WithdrawPending(int id, [FromBody] PoultryPendingSaleDecision body)
        {
            if (body is null || string.IsNullOrWhiteSpace(body.FarmId)) return BadRequest(new { message = "Company ID is required." });
            if (CallerId is not string me) return Unauthorized();
            if (await MayChange(id, body.FarmId, me) is IActionResult refused) return refused;
            try { await _approval.WithdrawAsync(id, body.FarmId, me); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        /// <summary>591: change the note on a sale. Body: { farmId, notes }.</summary>
        [HttpPut("{id:int}/note")]
        public Task<IActionResult> SetNote(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                await Db.ExecAsync("splivestocksale_setnote", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                    Text("p_notes", Str(body, "notes")), Text("p_by", by));
                return NoContent();
            });

        /// <summary>592: what reversing would do with each payment set against the sale.</summary>
        [HttpGet("{id:int}/reversal-preview")]
        public Task<IActionResult> ReversalPreview(int id, [FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksale_reversalpreview", Text("p_farmid", farmId), Int("p_id", id))));

        /// <summary>Body: { farmId, reason, paymentHandling: KeepAsCredit | ReversePayment (default) }. Returns { creditKept, paidBack }.</summary>
        [HttpPost("{id:int}/reversal")]
        public Task<IActionResult> Reverse(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestocksale_reverse2", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                Text("p_reason", Str(body, "reason")), Text("p_handling", Str(body, "paymentHandling") ?? "ReversePayment"), Text("p_by", by))));
    }

    [Authorize]
    [ApiController]
    [Route("api/Livestock/customer-payments")]
    [RequireCompanyType("Livestock")]
    public class LivestockCustomerPaymentController : LivestockControllerBase
    {
        public LivestockCustomerPaymentController(ILivestockDb db) : base(db) { }

        [HttpGet]
        public Task<IActionResult> List([FromQuery] string farmId, [FromQuery] int? customerId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcustomerpayment_list", Text("p_farmid", farmId),
                Int("p_customerid", customerId))));

        /// <summary>Body: { farmId, customerId, date, amount, accountId, reference, notes, saleId? }.</summary>
        [HttpPost]
        public Task<IActionResult> Receive([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                paymentId = await Db.IntAsync("splivestockcustomerpayment_post", Text("p_farmid", FarmOf(body)),
                    Jsonb("p_pay", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpPost("{id:int}/reversal")]
        public Task<IActionResult> Reverse(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                await Db.ExecAsync("splivestockcustomerpayment_reverse", Text("p_farmid", FarmOf(body)), Int("p_paymentid", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });

        // ---- 592: customer credit, poultry's routes (lib/api/customer-credit.ts) ----
        // The DTOs keep poultry's key names (poultryPaymentId, poultryCashAccountId);
        // here they carry livestock ids.

        [HttpGet("credit")]
        public Task<IActionResult> CreditSummary([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcredit_summary", Text("p_farmid", farmId))));

        [HttpGet("credit/{customerId:int}")]
        public Task<IActionResult> CreditRows(int customerId, [FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcredit_rows", Text("p_farmid", farmId), Int("p_customerid", customerId))));

        [HttpGet("credit/events")]
        public Task<IActionResult> CreditEvents([FromQuery] string farmId, [FromQuery] int? customerId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcredit_events", Text("p_farmid", farmId), Int("p_customerid", customerId))));

        /// <summary>Body: { farmId, customerId, saleId, amount }. An allocation only; no money moves.</summary>
        [HttpPost("apply-credit")]
        public Task<IActionResult> ApplyCredit([FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                var applied = await Db.JsonAsync("splivestockcredit_apply", Text("p_farmid", FarmOf(body)), Int("p_customerid", IntOf(body, "customerId")),
                    Int("p_saleid", IntOf(body, "saleId")), LsJson.Num("p_amount", LsJson.Dec(body, "amount")), Text("p_by", by));
                return JsonText($"{{\"applied\": {applied}}}");
            });

        [HttpGet("refunds")]
        public Task<IActionResult> Refunds([FromQuery] string farmId, [FromQuery] int? customerId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockrefund_list", Text("p_farmid", farmId), Int("p_customerid", customerId))));

        /// <summary>Body: { farmId, customerId, amount, poultryCashAccountId, paymentMethod, refundDate, reason, poultryPaymentId? }.</summary>
        [HttpPost("refunds")]
        public Task<IActionResult> Refund([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                refundId = await Db.IntAsync("splivestockrefund_post", Text("p_farmid", FarmOf(body)), Jsonb("p_r", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpPost("refunds/{refundId:int}/reverse")]
        public Task<IActionResult> ReverseRefund(int refundId, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                refundId = await Db.IntAsync("splivestockrefund_reverse", Text("p_farmid", FarmOf(body)), Int("p_refundid", refundId),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));

        [HttpGet("credit/manual")]
        public Task<IActionResult> ManualCredits([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcredit_manuallist", Text("p_farmid", farmId))));

        /// <summary>Body: { farmId, customerId, kind: OpeningCredit|Deposit|CreditNote, amount, creditDate, poultryCashAccountId, paymentMethod, reference, reason }.</summary>
        [HttpPost("credit/manual")]
        public Task<IActionResult> AddManualCredit([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockcredit_manualpost", Text("p_farmid", FarmOf(body)),
                Jsonb("p_c", body.GetRawText()), Text("p_by", by))));

        [HttpPost("credit/manual/{paymentId:int}/reverse")]
        public Task<IActionResult> ReverseManualCredit(int paymentId, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                reversed = await Db.IntAsync("splivestockcredit_manualreverse", Text("p_farmid", FarmOf(body)), Int("p_paymentid", paymentId),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));
    }

    [Authorize]
    [ApiController]
    [Route("api/Livestock/customer-balances")]
    [RequireCompanyType("Livestock")]
    public class LivestockCustomerBalanceController : LivestockControllerBase
    {
        public LivestockCustomerBalanceController(ILivestockDb db) : base(db) { }

        [HttpGet]
        public Task<IActionResult> List([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcustomer_balances", Text("p_farmid", farmId))));

        [HttpGet("{customerId:int}")]
        public Task<IActionResult> Statement(int customerId, [FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockcustomer_statement", Text("p_farmid", farmId),
                Int("p_customerid", customerId))));
    }

    [Authorize]
    [ApiController]
    [Route("api/Livestock/expenses")]
    [RequireCompanyType("Livestock")]
    public class LivestockExpenseController : LivestockControllerBase
    {
        public LivestockExpenseController(ILivestockDb db) : base(db) { }

        [HttpGet]
        public Task<IActionResult> List([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
                                        [FromQuery] string? category, [FromQuery] int? groupId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockexpense_listfull", Text("p_farmid", farmId),
                Jsonb("p_filter", LsJson.Filter(new { category, groupId,
                    from = from?.ToString("yyyy-MM-dd"), to = to?.ToString("yyyy-MM-dd") })))));

        /// <summary>Body: { farmId, date, category, description, amount, groupId, accountId, paidTo, reference, paymentMethod, receiptImage, supplierId }.</summary>
        [HttpPost]
        [RequestSizeLimit(8_000_000)]
        public Task<IActionResult> Create([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                expenseId = await Db.IntAsync("splivestockexpense_create", Text("p_farmid", FarmOf(body)), Jsonb("p_e", body.GetRawText()), Text("p_by", by)),
            }));

        /// <summary>595: edit a typed-in expense; its cash moves with it. receiptImage "" removes the photo.</summary>
        [HttpPut("{id:int}")]
        [RequestSizeLimit(8_000_000)]
        public Task<IActionResult> Update(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                await Db.ExecAsync("splivestockexpense_update", Text("p_farmid", FarmOf(body)), Int("p_id", id), Jsonb("p_e", body.GetRawText()), Text("p_by", by));
                return NoContent();
            });

        /// <summary>595: an expense not fully paid now -- a bill on credit (a purchase with one Expense line). Returns { purchaseId }.</summary>
        [HttpPost("bill")]
        public Task<IActionResult> Bill([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                purchaseId = await Db.IntAsync("splivestockexpense_bill", Text("p_farmid", FarmOf(body)), Jsonb("p_e", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpGet("{id:int}/receipt")]
        public Task<IActionResult> Receipt(int id, [FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockexpense_receipt", Text("p_farmid", farmId), Int("p_id", id))));

        [HttpPost("{id:int}/reversal")]
        public Task<IActionResult> Reverse(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                await Db.ExecAsync("splivestockexpense_reverse", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });
    }
}
