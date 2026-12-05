using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    // 565: cost recognition adjustments -- change an approved purchase's
    // remaining stock between Expense at purchase and Deferred without
    // reversing it. IAM: route prefix generic-company/costing/recognition-adjustments
    // -> generic.cost-recognition (GET = view, POST = create, .../reverse =
    // reverse). Also updating the products' default needs
    // generic.inventory-costing.edit (checked here). Everything else (amounts,
    // dates, locks, invariants) is enforced in the database functions.
    [ApiController]
    [Route("api/generic-company/costing/recognition-adjustments")]
    [RequireCompanyType("Generic")]
    public class GenericCostRecognitionController : ControllerBase
    {
        private readonly IGenericCostingService _svc;
        public GenericCostRecognitionController(IGenericCostingService svc) => _svc = svc;

        private string? Caller => User?.FindFirst(ClaimTypes.Name)?.Value
                                  ?? User?.FindFirst(ClaimTypes.Email)?.Value
                                  ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private static readonly HashSet<string> Policies = new(StringComparer.OrdinalIgnoreCase) { "EXPENSE_AT_PURCHASE", "DEFERRED" };

        private ContentResult Json(string json) => Content(json, "application/json");

        [HttpGet("preview")]
        public async Task<IActionResult> Preview([FromQuery] string farmId, [FromQuery] int purchaseId, [FromQuery] string toPolicy)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (string.IsNullOrWhiteSpace(toPolicy) || !Policies.Contains(toPolicy))
                return BadRequest(new { message = "Choose Expense at purchase or Deferred." });
            var json = await _svc.GetRecognitionPreviewAsync(farmId, purchaseId, toPolicy.ToUpperInvariant());
            return json == "null" ? NotFound(new { message = "Purchase not found for this company." }) : Json(json);
        }

        [HttpGet]
        public async Task<IActionResult> List([FromQuery] string farmId, [FromQuery] int? purchaseId = null,
            [FromQuery] DateTime? from = null, [FromQuery] DateTime? to = null, [FromQuery] int? productId = null, [FromQuery] string? status = null)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest("Company ID is required.")
               : Json(await _svc.ListRecognitionAdjustmentsAsync(farmId, purchaseId, from, to, productId,
                                                                 string.IsNullOrWhiteSpace(status) || status == "All" ? null : status));

        [HttpGet("{adjustmentId:int}")]
        public async Task<IActionResult> Get(int adjustmentId, [FromQuery] string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            var json = await _svc.GetRecognitionAdjustmentAsync(farmId, adjustmentId);
            return json == "null" ? NotFound(new { message = "Adjustment not found." }) : Json(json);
        }

        [HttpPost]
        public async Task<IActionResult> Create([FromQuery] string farmId, [FromBody] GenericRecognitionAdjustmentRequest req,
            [FromServices] IIamService iam)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (req is null || req.PurchaseId <= 0) return BadRequest(new { message = "Choose a purchase." });
            if (string.IsNullOrWhiteSpace(req.ToPolicy) || !Policies.Contains(req.ToPolicy))
                return BadRequest(new { message = "Choose Expense at purchase or Deferred." });
            if (string.IsNullOrWhiteSpace(req.Reason)) return BadRequest(new { message = "A reason is required." });
            if (req.EffectiveDate == default) return BadRequest(new { message = "Choose the date the adjustment takes effect." });
            if (req.UpdateProductDefault && !string.Equals(User.FindFirst("FarmId")?.Value, farmId, StringComparison.OrdinalIgnoreCase))
            {
                var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                if (userId is null || !await iam.HasPermissionAsync(userId, farmId, "generic.inventory-costing.edit"))
                    return StatusCode(403, new { message = "Changing a product's default cost recognition needs the Inventory Costing edit permission." });
            }
            try { return Json(await _svc.PostRecognitionAdjustmentAsync(farmId, req, Caller)); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
        }

        public class ReverseRequest { public string? Reason { get; set; } }

        [HttpPost("{adjustmentId:int}/reverse")]
        public async Task<IActionResult> Reverse(int adjustmentId, [FromQuery] string farmId, [FromBody] ReverseRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (string.IsNullOrWhiteSpace(req?.Reason)) return BadRequest(new { message = "A reason is required." });
            try { return Json(await _svc.ReverseRecognitionAdjustmentAsync(farmId, adjustmentId, req!.Reason!, Caller)); }
            catch (SaleRuleException ex) { return BadRequest(new { message = ex.Message }); }
        }
    }
}
