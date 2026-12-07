// Livestock debts recorded by hand and supplier credit (migration 594), on
// poultry's routes so the shared pages work unchanged:
//   api/Livestock/customer-debts       lib/api/customer-debt.ts
//   api/Livestock/supplier-debts       lib/api/supplier-credit.ts (debts)
//   api/Livestock/supplier-credits/*   lib/api/supplier-credit.ts
// The DTOs keep poultry's key names (poultrySupplierPaymentId,
// poultryCashAccountId); they carry livestock ids here.
// PERMISSIONS (IamPermissionMap): livestock/customer-debts, livestock/supplier-debts,
// livestock/supplier-credits.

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
    public class LivestockCreditDebtController : LivestockControllerBase
    {
        public LivestockCreditDebtController(ILivestockDb db) : base(db) { }

        // ---- Debts recorded by hand ---------------------------------------
        [HttpGet("customer-debts")]
        public Task<IActionResult> CustomerDebts([FromQuery] string farmId, [FromQuery] int? customerId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockdebt_list", Text("p_farmid", farmId), Text("p_side", "customer"), Int("p_partyid", customerId))));

        [HttpGet("supplier-debts")]
        public Task<IActionResult> SupplierDebts([FromQuery] string farmId, [FromQuery] int? supplierId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockdebt_list", Text("p_farmid", farmId), Text("p_side", "supplier"), Int("p_partyid", supplierId))));

        /// <summary>Body: { farmId, customerId, amount, debtDate, entryType, description, reference, notes }.</summary>
        [HttpPost("customer-debts")]
        public Task<IActionResult> AddCustomerDebt([FromBody] JsonElement body) => AddDebt("customer", body);

        /// <summary>Body: { farmId, supplierId, amount, debtDate, entryType, description, reference, notes }.</summary>
        [HttpPost("supplier-debts")]
        public Task<IActionResult> AddSupplierDebt([FromBody] JsonElement body) => AddDebt("supplier", body);

        private Task<IActionResult> AddDebt(string side, JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockdebt_post", Text("p_farmid", FarmOf(body)),
                Text("p_side", side), Jsonb("p_d", body.GetRawText()), Text("p_by", by))));

        [HttpPost("customer-debts/{debtId:int}/reverse")]
        public Task<IActionResult> ReverseCustomerDebt(int debtId, [FromBody] JsonElement body) => ReverseDebt("customer", debtId, body);

        [HttpPost("supplier-debts/{debtId:int}/reverse")]
        public Task<IActionResult> ReverseSupplierDebt(int debtId, [FromBody] JsonElement body) => ReverseDebt("supplier", debtId, body);

        private Task<IActionResult> ReverseDebt(string side, int debtId, JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                debtId = await Db.IntAsync("splivestockdebt_reverse", Text("p_farmid", FarmOf(body)), Text("p_side", side),
                    Int("p_debtid", debtId), Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));

        // ---- Supplier credit -------------------------------------------------
        [HttpGet("supplier-credits")]
        public Task<IActionResult> Summary([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksuppliercredit_summary", Text("p_farmid", farmId))));

        [HttpGet("supplier-credits/events")]
        public Task<IActionResult> Events([FromQuery] string farmId, [FromQuery] int? supplierId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksuppliercredit_events", Text("p_farmid", farmId), Int("p_supplierid", supplierId))));

        [HttpGet("supplier-credits/applications")]
        public Task<IActionResult> Applications([FromQuery] string farmId, [FromQuery] int? supplierId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksuppliercredit_applications", Text("p_farmid", farmId), Int("p_supplierid", supplierId))));

        [HttpGet("supplier-credits/refunds")]
        public Task<IActionResult> Refunds([FromQuery] string farmId, [FromQuery] int? supplierId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestocksupplierrefund_list", Text("p_farmid", farmId), Int("p_supplierid", supplierId))));

        /// <summary>Body: { farmId, supplierId, kind, amount, creditDate, reference, reason }.</summary>
        [HttpPost("supplier-credits/manual")]
        public Task<IActionResult> AddCredit([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                paymentId = await Db.IntAsync("splivestocksuppliercredit_manualpost", Text("p_farmid", FarmOf(body)), Jsonb("p_c", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpPost("supplier-credits/{paymentId:int}/reverse")]
        public Task<IActionResult> ReverseCredit(int paymentId, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                reversed = await Db.IntAsync("splivestocksuppliercredit_reverse", Text("p_farmid", FarmOf(body)), Int("p_paymentid", paymentId),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));

        /// <summary>Body: { farmId, poultrySupplierPaymentId, documentType, documentId, amount }.</summary>
        [HttpPost("supplier-credits/apply")]
        public Task<IActionResult> Apply([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                allocationId = await Db.IntAsync("splivestocksuppliercredit_apply", Text("p_farmid", FarmOf(body)), Jsonb("p_a", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpPost("supplier-credits/applications/{allocationId:int}/reverse")]
        public Task<IActionResult> Unapply(int allocationId, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                allocationId = await Db.IntAsync("splivestocksuppliercredit_unapply", Text("p_farmid", FarmOf(body)), Int("p_allocationid", allocationId),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));

        /// <summary>Body: { farmId, poultrySupplierPaymentId, amount, poultryCashAccountId, paymentMethod, refundDate, reason }.</summary>
        [HttpPost("supplier-credits/refunds")]
        public Task<IActionResult> Refund([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                refundId = await Db.IntAsync("splivestocksupplierrefund_post", Text("p_farmid", FarmOf(body)), Jsonb("p_r", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpPost("supplier-credits/refunds/{refundId:int}/reverse")]
        public Task<IActionResult> ReverseRefund(int refundId, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                refundId = await Db.IntAsync("splivestocksupplierrefund_reverse", Text("p_farmid", FarmOf(body)), Int("p_refundid", refundId),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));
    }
}
