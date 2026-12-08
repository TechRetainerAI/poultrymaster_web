using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    // 613 inventory visibility + approved purchase project change. IAM by route prefix:
    //   inventory/scope-stock, inventory/products/{id}/details    generic.inventory (view)
    //   project-allocations/purchases/{id}                        generic.project-allocations
    //     GET view; PUT .../preview and PUT = edit (same as changing any project allocation)
    // Read-only figures come straight from the cost layers; the change is checked,
    // previewed and posted in one database transaction.
    [ApiController]
    [Route("api/generic-company/{farmId}")]
    [RequireCompanyType("Generic")]
    public class GenericInventoryVisibilityController : ControllerBase
    {
        private readonly IGenericInventoryVisibilityService _svc;
        public GenericInventoryVisibilityController(IGenericInventoryVisibilityService svc) => _svc = svc;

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
                // "ImpactChanged: ..." / "ScopeShort: ..." carry a code for the UI.
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        [HttpGet("inventory/scope-stock")]
        public Task<IActionResult> ScopeStock(string farmId) => Run(() => _svc.ScopeStockAsync(farmId));

        [HttpGet("inventory/products/{productId:int}/details")]
        public Task<IActionResult> Details(string farmId, int productId) => Run(() => _svc.InventoryDetailsAsync(farmId, productId));

        [HttpGet("project-allocations/purchases/{purchaseId:int}")]
        public Task<IActionResult> PurchaseProjects(string farmId, int purchaseId) => Run(() => _svc.PurchaseProjectsAsync(farmId, purchaseId));

        [HttpPut("project-allocations/purchases/{purchaseId:int}/preview")]
        public Task<IActionResult> PreviewChange(string farmId, int purchaseId, [FromBody] JsonElement input)
            => Run(() => _svc.PurchaseProjectChangeAsync(farmId, purchaseId, input, Caller, preview: true));

        [HttpPut("project-allocations/purchases/{purchaseId:int}")]
        public Task<IActionResult> Change(string farmId, int purchaseId, [FromBody] JsonElement input)
            => Run(() => _svc.PurchaseProjectChangeAsync(farmId, purchaseId, input, Caller, preview: false));
    }
}
