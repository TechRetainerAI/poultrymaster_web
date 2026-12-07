using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    // 574: Stock Movements page. IAM: route prefix generic-company/stock-movements
    // -> generic.stock (GET = view, POST = create, .../reverse = reverse,
    // PUT layers/{id}/scope = edit: 587 correcting who stock belongs to).
    // Quantities, costs, sources, dependencies and the preview fingerprint are
    // all checked in the database (spgenericstockmove_*), never only here.
    [ApiController]
    [Route("api/generic-company/{farmId}/stock-movements")]
    [RequireCompanyType("Generic")]
    public class GenericStockMovementsController : ControllerBase
    {
        private readonly IGenericStockMovementService _svc;
        public GenericStockMovementsController(IGenericStockMovementService svc) => _svc = svc;

        private string? Caller => User?.FindFirst(ClaimTypes.Name)?.Value
                                  ?? User?.FindFirst(ClaimTypes.Email)?.Value
                                  ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private ContentResult Json(string json) => Content(json, "application/json");

        private async Task<IActionResult> Run(Func<Task<string>> call)
        {
            try
            {
                var json = await call();
                return json == "null" ? NotFound(new { message = "Not found for this company." }) : Json(json);
            }
            catch (SaleRuleException ex)
            {
                // "StockChanged: ..." / "ImpactChanged: ..." / "NoDifference: ..." carry a code for the UI.
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        [HttpGet]
        public Task<IActionResult> List(string farmId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
            => Run(() => _svc.ListAsync(farmId, fromDate, toDate));

        [HttpGet("{movementId:int}")]
        public Task<IActionResult> Detail(string farmId, int movementId) => Run(() => _svc.DetailAsync(farmId, movementId));

        [HttpGet("sources/{productId:int}")]
        public Task<IActionResult> Sources(string farmId, int productId) => Run(() => _svc.SourcesAsync(farmId, productId));

        [HttpGet("purchase-usage/{purchaseId:int}")]
        public Task<IActionResult> PurchaseUsage(string farmId, int purchaseId) => Run(() => _svc.PurchaseUsageAsync(farmId, purchaseId));

        [HttpPost("preview")]
        public Task<IActionResult> Preview(string farmId, [FromBody] JsonElement input)
            => Run(() => _svc.PostAsync(farmId, input, Caller, preview: true));

        [HttpPost]
        public Task<IActionResult> Post(string farmId, [FromBody] JsonElement input)
            => Run(() => _svc.PostAsync(farmId, input, Caller, preview: false));

        [HttpGet("{movementId:int}/reversal")]
        public Task<IActionResult> ReversalState(string farmId, int movementId) => Run(() => _svc.ReversalStateAsync(farmId, movementId));

        public class ReverseRequest
        {
            public string? Reason { get; set; }
            public bool Preview { get; set; }
            public string? ExpectedFingerprint { get; set; }
        }

        [HttpPost("{movementId:int}/reverse")]
        public Task<IActionResult> Reverse(string farmId, int movementId, [FromBody] ReverseRequest req)
        {
            if (!req.Preview && string.IsNullOrWhiteSpace(req.Reason))
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Give a reason for the reversal." }));
            return Run(() => _svc.ReverseAsync(farmId, movementId, req.Reason, Caller, req.Preview, req.ExpectedFingerprint));
        }

        // 587: what each project / General / Unassigned holds (all items, or one with its layers)
        [HttpGet("by-scope")]
        public Task<IActionResult> ByScope(string farmId, [FromQuery] int? productId) => Run(() => _svc.ByScopeAsync(farmId, productId));

        public class ReassignRequest
        {
            public string? Kind { get; set; }
            public int? ProjectId { get; set; }
            public string? Reason { get; set; }
        }

        // 587: a recording correction (Unassigned stock, or an untouched layer
        // entered under the wrong scope) -- not a transfer.
        [HttpPut("layers/{layerId:int}/scope")]
        public Task<IActionResult> ReassignLayer(string farmId, int layerId, [FromBody] ReassignRequest req)
        {
            if (string.IsNullOrWhiteSpace(req.Kind))
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Choose General or a project." }));
            return Run(() => _svc.ReassignLayerAsync(farmId, layerId, req.Kind!, req.ProjectId, req.Reason, Caller));
        }
    }
}
