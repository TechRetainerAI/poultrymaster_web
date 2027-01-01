using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    // 608-611 project-aware sales and downstream. IAM by route prefix:
    //   sales/{id}/returns                  generic.sales (GET view, POST create)
    //   customer-payments/{id}/project-split generic.payments
    //   supplier-payments/{id}/project-split generic.supplier-payments
    //   stock-movements/scope-flows/{id}     generic.stock
    //   projects/financials/dashboard        generic.project-financials
    // Quantities, money, scopes and the project parts are all checked in the database.
    [ApiController]
    [Route("api/generic-company/{farmId}")]
    [RequireCompanyType("Generic")]
    public class GenericProjectSalesController : ControllerBase
    {
        private readonly IGenericProjectSalesService _svc;
        private readonly IIamDataGuard _guard;
        public GenericProjectSalesController(IGenericProjectSalesService svc, IIamDataGuard guard)
        {
            _svc = svc;
            _guard = guard;
        }

        private string? Caller => User?.FindFirst(ClaimTypes.Name)?.Value
                                  ?? User?.FindFirst(ClaimTypes.Email)?.Value
                                  ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private async Task<IActionResult> Run(Func<Task<string>> call)
        {
            try
            {
                var json = await call();
                return json == "null" ? NotFound(new { message = "Not found for this company." }) : Content(json, "application/json");
            }
            catch (SaleRuleException ex)
            {
                // "ScopeShort: ..." / "ReturnTooMuch: ..." carry a code for the UI.
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        // ---- 609 sale returns
        [HttpGet("sales/{saleId:int}/returns")]
        public Task<IActionResult> SaleReturns(string farmId, int saleId) => Run(() => _svc.SaleReturnsAsync(farmId, saleId));

        [HttpPost("sales/{saleId:int}/returns/preview")]
        public Task<IActionResult> SaleReturnPreview(string farmId, int saleId, [FromBody] JsonElement input)
            => Run(() => _svc.SaleReturnAsync(farmId, saleId, input, Caller, preview: true));

        [HttpPost("sales/{saleId:int}/returns")]
        public Task<IActionResult> SaleReturn(string farmId, int saleId, [FromBody] JsonElement input)
            => Run(() => _svc.SaleReturnAsync(farmId, saleId, input, Caller, preview: false));

        // ---- 610 paying one project's part
        public class SplitRequest
        {
            public int DocumentId { get; set; }
            public JsonElement Splits { get; set; }
        }

        [HttpGet("customer-payments/{paymentId:int}/project-split")]
        public Task<IActionResult> CustomerSplits(string farmId, int paymentId) => Run(() => _svc.PaymentSplitsAsync(farmId, "Customer", paymentId));

        [HttpPut("customer-payments/{paymentId:int}/project-split")]
        public Task<IActionResult> SetCustomerSplit(string farmId, int paymentId, [FromBody] SplitRequest req)
            => Run(() => _svc.SetPaymentSplitAsync(farmId, "Customer", paymentId, req.DocumentId, req.Splits, Caller));

        [HttpGet("supplier-payments/{paymentId:int}/project-split")]
        public Task<IActionResult> SupplierSplits(string farmId, int paymentId) => Run(() => _svc.PaymentSplitsAsync(farmId, "Supplier", paymentId));

        [HttpPut("supplier-payments/{paymentId:int}/project-split")]
        public Task<IActionResult> SetSupplierSplit(string farmId, int paymentId, [FromBody] SplitRequest req)
            => Run(() => _svc.SetPaymentSplitAsync(farmId, "Supplier", paymentId, req.DocumentId, req.Splits, Caller));

        // ---- 610 stock flow by scope, 611 project dashboard
        [HttpGet("stock-movements/scope-flows/{productId:int}")]
        public Task<IActionResult> ScopeFlows(string farmId, int productId) => Run(() => _svc.ScopeFlowsAsync(farmId, productId));

        // The dashboard's project card: money figures, so it needs "Dashboard money figures" like the cards above it.
        [HttpGet("projects/financials/dashboard")]
        public async Task<IActionResult> Dashboard(string farmId, [FromQuery] int? projectId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            if (!await _guard.AllowsAsync(User, farmId, "generic.dashboard-financials.view")) return Forbid();
            var t = to ?? DateTime.UtcNow.Date;
            var f = from ?? new DateTime(t.Year, t.Month, 1);
            return await Run(() => _svc.ProjectDashboardAsync(farmId, projectId, f, t));
        }
    }
}
