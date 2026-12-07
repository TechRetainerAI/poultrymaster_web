using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    // Generic inventory costing (migration 555, Phase 1). IAM: route prefix
    // generic-company/costing -> generic.inventory-costing (view = GET,
    // edit = PUT). Changing a costing method never touches posted cost.
    [ApiController]
    [Route("api/generic-company/costing")]
    [RequireCompanyType("Generic")]
    public class GenericCostingController : ControllerBase
    {
        private readonly IGenericCostingService _svc;
        public GenericCostingController(IGenericCostingService svc) => _svc = svc;

        private string? Caller => User?.FindFirst(ClaimTypes.Name)?.Value
                                  ?? User?.FindFirst(ClaimTypes.Email)?.Value
                                  ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private static readonly HashSet<string> Methods = new(StringComparer.OrdinalIgnoreCase) { "FIFO", "LIFO", "HIFO" };

        [HttpGet("settings")]
        public async Task<ActionResult<GenericCostingSettings>> GetSettings([FromQuery] string farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetSettingsAsync(farmId));

        [HttpPut("settings")]
        public async Task<IActionResult> SaveSettings([FromQuery] string farmId, [FromBody] GenericCostingMethodRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (string.IsNullOrWhiteSpace(req.CostingMethod) || !Methods.Contains(req.CostingMethod))
                return BadRequest(new { message = "Costing method must be FIFO, LIFO or HIFO." });
            try { await _svc.SaveSettingsAsync(farmId, req.CostingMethod.ToUpperInvariant(), Caller, req.Reason); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        [HttpGet("products/methods")]
        public async Task<ActionResult<List<GenericProductCostingMethod>>> GetProductMethods([FromQuery] string farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetProductMethodsAsync(farmId));

        [HttpPut("products/{productId:int}/method")]
        public async Task<IActionResult> SetProductMethod(int productId, [FromQuery] string farmId, [FromBody] GenericCostingMethodRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            var method = string.IsNullOrWhiteSpace(req.CostingMethod) || req.CostingMethod.Equals("DEFAULT", StringComparison.OrdinalIgnoreCase)
                ? null : req.CostingMethod.ToUpperInvariant();
            if (method is not null && !Methods.Contains(method))
                return BadRequest(new { message = "Costing method must be FIFO, LIFO, HIFO or the company default." });
            try { await _svc.SetProductMethodAsync(farmId, productId, method, Caller, req.Reason); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        [HttpGet("products/{productId:int}/layers")]
        public async Task<ActionResult<List<GenericCostLayer>>> GetLayers(int productId, [FromQuery] string farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetLayersAsync(farmId, productId));

        [HttpGet("products/{productId:int}/consumption")]
        public async Task<ActionResult<List<GenericCostConsumption>>> GetConsumption(int productId, [FromQuery] string farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetConsumptionAsync(farmId, productId));

        [HttpGet("movements/{movementId:int}")]
        public async Task<ActionResult<List<GenericCostMovementEffect>>> GetMovementEffects(int movementId, [FromQuery] string farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetMovementEffectsAsync(farmId, movementId));

        [HttpGet("reconciliation")]
        public async Task<ActionResult<List<GenericCostReconciliationRow>>> GetReconciliation([FromQuery] string farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetReconciliationAsync(farmId));

        private static readonly HashSet<string> Policies = new(StringComparer.OrdinalIgnoreCase) { "EXPENSE_AT_PURCHASE", "DEFERRED" };
        private static readonly HashSet<string> DocumentTypes = new(StringComparer.Ordinal)
            { "Purchase", "Sale", "GenericInternalUsage", "Adjustment", "GenericDelivery", "BaleOpening" };

        // 557: company default cost recognition + whether a purchase line may override it.
        [HttpPut("settings/recognition")]
        public async Task<IActionResult> SaveRecognition([FromQuery] string farmId, [FromBody] GenericRecognitionSettingsRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (string.IsNullOrWhiteSpace(req.RecognitionPolicy) || !Policies.Contains(req.RecognitionPolicy))
                return BadRequest(new { message = "Cost recognition must be Expense at purchase or Deferred." });
            try { await _svc.SaveRecognitionAsync(farmId, req.RecognitionPolicy.ToUpperInvariant(), req.AllowPurchaseOverride, Caller, req.Reason); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        [HttpPut("products/{productId:int}/recognition")]
        public async Task<IActionResult> SetProductRecognition(int productId, [FromQuery] string farmId, [FromBody] GenericRecognitionRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            var policy = string.IsNullOrWhiteSpace(req.RecognitionPolicy) || req.RecognitionPolicy.Equals("DEFAULT", StringComparison.OrdinalIgnoreCase)
                ? null : req.RecognitionPolicy.ToUpperInvariant();
            if (policy is not null && !Policies.Contains(policy))
                return BadRequest(new { message = "Cost recognition must be Expense at purchase, Deferred or the company default." });
            try { await _svc.SetProductRecognitionAsync(farmId, productId, policy, Caller, req.Reason); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        // A draft purchase line's own recognition (company must allow it). IAM:
        // generic.inventory-costing.edit -- entering a purchase is not enough.
        [HttpPut("purchases/{purchaseId:int}/items/{productId:int}/recognition")]
        public async Task<IActionResult> SetPurchaseLineRecognition(int purchaseId, int productId, [FromQuery] string farmId, [FromBody] GenericRecognitionRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            var policy = string.IsNullOrWhiteSpace(req.RecognitionPolicy) || req.RecognitionPolicy.Equals("DEFAULT", StringComparison.OrdinalIgnoreCase)
                ? null : req.RecognitionPolicy.ToUpperInvariant();
            if (policy is not null && !Policies.Contains(policy))
                return BadRequest(new { message = "Cost recognition must be Expense at purchase, Deferred or the item's own setting." });
            try { await _svc.SetPurchaseLineRecognitionAsync(farmId, purchaseId, productId, policy, Caller); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
            return NoContent();
        }

        // 558: Transaction Effects -- every cost effect of one document.
        [HttpGet("documents/{referenceType}/{referenceId:int}")]
        public async Task<ActionResult<List<GenericCostDocumentEffect>>> GetDocumentEffects(string referenceType, int referenceId, [FromQuery] string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (!DocumentTypes.Contains(referenceType)) return BadRequest(new { message = "Unknown document type." });
            return Ok(await _svc.GetDocumentEffectsAsync(farmId, referenceType, referenceId));
        }

        // 574: "Require approval for manual inventory adjustments" (default off).
        // IAM: generic.inventory-costing (GET view, PUT edit), like the other settings.
        public class AdjustmentApprovalRequest { public bool RequireApproval { get; set; } }

        [HttpGet("adjustment-approval")]
        public async Task<IActionResult> GetAdjustmentApproval([FromQuery] string farmId, [FromServices] IGenericStockMovementService moves)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.")
               : Content(await moves.GetSettingsAsync(farmId), "application/json");

        [HttpPut("adjustment-approval")]
        public async Task<IActionResult> SaveAdjustmentApproval([FromQuery] string farmId, [FromBody] AdjustmentApprovalRequest req,
                                                                [FromServices] IGenericStockMovementService moves)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.")
               : Content(await moves.SaveSettingsAsync(farmId, req.RequireApproval, Caller), "application/json");

        // 565: deferred inventory cost movement for a period (opening .. closing).
        [HttpGet("deferred-reconciliation")]
        public async Task<IActionResult> GetDeferredReconciliation([FromQuery] string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (from == default || to == default || from > to) return BadRequest(new { message = "Choose a valid period." });
            return Content(await _svc.GetDeferredReconciliationAsync(farmId, from, to), "application/json");
        }

        [HttpGet("policy-log")]
        public async Task<ActionResult<List<GenericCostingPolicyLogRow>>> GetPolicyLog([FromQuery] string farmId, [FromQuery] int? productId = null)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.") : Ok(await _svc.GetPolicyLogAsync(farmId, productId));
    }
}
