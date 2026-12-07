// Livestock Customer/Supplier Balances and Payments on the SHARED contract
// (migration 590) -- the same endpoint shapes PoultryBalancesController and
// HotelBalancesController answer (lib/api/balances.ts, module "livestock"), so
// components/balances and components/payments work unchanged.
//
//   /api/Livestock/balances/customer-balances[/summary|/{id}/open-sales]
//   /api/Livestock/balances/supplier-balances[/summary|/{id}/open-purchases]
//   /api/Livestock/balances/customer-payments[/{id}[/reverse]]
//   /api/Livestock/balances/supplier-payments[/{id}[/reverse]]
//   /api/Livestock/balances/{customers|suppliers}/{id}/statement
//   /api/Livestock/balances/audit
//
// Under /balances because api/Livestock/customer-payments etc. already exist
// with livestock's own shapes. PERMISSIONS (IamPermissionMap): livestock/balances/*.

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
    [Route("api/Livestock/balances")]
    [RequireCompanyType("Livestock")]
    public class LivestockBalancesController : LivestockControllerBase
    {
        public LivestockBalancesController(ILivestockDb db) : base(db) { }

        private static string? D(DateTime? d) => d?.ToString("yyyy-MM-dd");

        // ---- Balances ------------------------------------------------------
        [HttpGet("customer-balances")]
        public Task<IActionResult> CustomerBalances([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
            [FromQuery] int? customerId, [FromQuery] string? status, [FromQuery] decimal? minBalance, [FromQuery] string? search)
            => Parties("customer", farmId, from, to, customerId, status, minBalance, search);

        [HttpGet("supplier-balances")]
        public Task<IActionResult> SupplierBalances([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
            [FromQuery] int? supplierId, [FromQuery] string? status, [FromQuery] decimal? minBalance, [FromQuery] string? search)
            => Parties("supplier", farmId, from, to, supplierId, status, minBalance, search);

        private Task<IActionResult> Parties(string side, string farmId, DateTime? from, DateTime? to, int? partyId,
            string? status, decimal? minBalance, string? search)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_parties", Text("p_farmid", farmId), Text("p_side", side),
                Jsonb("p_filter", LsJson.Filter(new { from = D(from), to = D(to), partyId, status, minBalance, search })))));

        [HttpGet("customer-balances/summary")]
        public Task<IActionResult> CustomerSummary([FromQuery] string farmId) => Summary("customer", farmId);

        [HttpGet("supplier-balances/summary")]
        public Task<IActionResult> SupplierSummary([FromQuery] string farmId) => Summary("supplier", farmId);

        private Task<IActionResult> Summary(string side, string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_summary", Text("p_farmid", farmId), Text("p_side", side))));

        [HttpGet("customer-balances/{partyId:int}/open-sales")]
        public Task<IActionResult> OpenSales(int partyId, [FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? status)
            => OpenDocs("customer", partyId, farmId, from, to, status);

        [HttpGet("supplier-balances/{partyId:int}/open-purchases")]
        public Task<IActionResult> OpenPurchases(int partyId, [FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? status)
            => OpenDocs("supplier", partyId, farmId, from, to, status);

        private Task<IActionResult> OpenDocs(string side, int partyId, string farmId, DateTime? from, DateTime? to, string? status)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_opendocs", Text("p_farmid", farmId), Text("p_side", side),
                Int("p_partyid", partyId), Jsonb("p_filter", LsJson.Filter(new { from = D(from), to = D(to), status })))));

        // ---- Payments --------------------------------------------------------
        [HttpGet("customer-payments")]
        public Task<IActionResult> CustomerPayments([FromQuery] string farmId, [FromQuery] int? customerId, [FromQuery] int? saleId,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Payments("customer", farmId, customerId, saleId == null ? null : "Sale", saleId, from, to);

        [HttpGet("supplier-payments")]
        public Task<IActionResult> SupplierPayments([FromQuery] string farmId, [FromQuery] int? supplierId, [FromQuery] string? documentType,
            [FromQuery] int? documentId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Payments("supplier", farmId, supplierId, documentType, documentId, from, to);

        private Task<IActionResult> Payments(string side, string farmId, int? partyId, string? documentType, int? documentId, DateTime? from, DateTime? to)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_paymentlist", Text("p_farmid", farmId), Text("p_side", side),
                Jsonb("p_filter", LsJson.Filter(new { partyId, documentType, documentId, from = D(from), to = D(to) })))));

        [HttpGet("customer-payments/{paymentId:int}")]
        public Task<IActionResult> CustomerPayment(int paymentId, [FromQuery] string farmId) => Payment("customer", paymentId, farmId);

        [HttpGet("supplier-payments/{paymentId:int}")]
        public Task<IActionResult> SupplierPayment(int paymentId, [FromQuery] string farmId) => Payment("supplier", paymentId, farmId);

        private Task<IActionResult> Payment(string side, int paymentId, string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_paymentget", Text("p_farmid", farmId), Text("p_side", side),
                Int("p_paymentid", paymentId))));

        /// <summary>Body: RecordPaymentRequest {farmId, partyId, amount, paymentDate, paymentMethod, cashAccountId, reference, notes, allocations[]}.</summary>
        [HttpPost("customer-payments")]
        public Task<IActionResult> RecordCustomer([FromBody] JsonElement body) => Record("customer", body);

        [HttpPost("supplier-payments")]
        public Task<IActionResult> RecordSupplier([FromBody] JsonElement body) => Record("supplier", body);

        private Task<IActionResult> Record(string side, JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                paymentId = (await Db.IntAsync("splivestockbal_recordwithearlier", Text("p_farmid", FarmOf(body)), Text("p_side", side),
                    Jsonb("p_r", body.GetRawText()), Text("p_by", by))).ToString(),
            }));

        /// <summary>Body: {farmId, reason}. The money goes back through the cash ledger; a reason is required.</summary>
        [HttpPost("customer-payments/{paymentId:int}/reverse")]
        public Task<IActionResult> ReverseCustomer(int paymentId, [FromBody] JsonElement body) => Reverse("customer", paymentId, body);

        [HttpPost("supplier-payments/{paymentId:int}/reverse")]
        public Task<IActionResult> ReverseSupplier(int paymentId, [FromBody] JsonElement body) => Reverse("supplier", paymentId, body);

        private Task<IActionResult> Reverse(string side, int paymentId, JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                reversedAllocations = await Db.IntAsync("splivestockbal_reverse", Text("p_farmid", FarmOf(body)), Text("p_side", side),
                    Int("p_paymentid", paymentId), Text("p_reason", Str(body, "reason")), Text("p_by", by)),
            }));

        // ---- Statements & audit ---------------------------------------------
        [HttpGet("customers/{partyId:int}/statement")]
        public Task<IActionResult> CustomerStatement(int partyId, [FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Statement("customer", partyId, farmId, from, to);

        [HttpGet("suppliers/{partyId:int}/statement")]
        public Task<IActionResult> SupplierStatement(int partyId, [FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Statement("supplier", partyId, farmId, from, to);

        private Task<IActionResult> Statement(string side, int partyId, string farmId, DateTime? from, DateTime? to)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_statement", Text("p_farmid", farmId), Text("p_side", side),
                Int("p_partyid", partyId), Date("p_from", from), Date("p_to", to))));

        [HttpGet("audit")]
        public Task<IActionResult> Audit([FromQuery] string farmId)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockbal_audit", Text("p_farmid", farmId))));
    }
}
