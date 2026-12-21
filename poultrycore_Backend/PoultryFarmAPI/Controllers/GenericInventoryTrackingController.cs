using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using S = PoultryFarmAPIWeb.Business.GenericInventoryTrackingService;

namespace PoultryFarmAPIWeb.Controllers
{
    // 701+: Advanced Inventory Tracking — batches / lots and individually
    // identified items for Generic products. IAM: route prefix
    // generic-company/inventory-tracking -> generic.inventory (reads for every
    // member, writes need inventory rights; ".../approve" routes need approve);
    // generic-company/inventory-tracking/costs -> generic.inventory-costing
    // (acquisition costs and profit are only served there).
    // Every rule is enforced in the database, never only here.
    [ApiController]
    [Route("api/generic-company/{farmId}/inventory-tracking")]
    [RequireCompanyType("Generic")]
    public class GenericInventoryTrackingController : ControllerBase
    {
        private readonly IGenericInventoryTrackingService _svc;
        public GenericInventoryTrackingController(IGenericInventoryTrackingService svc) => _svc = svc;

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
                // "TrackingShort: ..." / "DuplicateUnit: ..." carry a code for the UI.
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        // ---- product configuration -------------------------------------------------
        [HttpGet("products")]
        public Task<IActionResult> AllProducts(string farmId)
            => Run(() => _svc.CallAsync(
                "SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', productid, 'method', method, 'settings', settings)), '[]')::text FROM spgenericproduct_trackingall(@F)",
                p => p.Add(S.Text("F", farmId))));

        [HttpGet("products/{productId:int}")]
        public Task<IActionResult> Product(string farmId, int productId)
            => Run(() => _svc.CallAsync("SELECT fngenericproduct_tracking(@F, @P)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); }));

        public class TrackingRequest
        {
            public string? Method { get; set; }
            public JsonElement? Settings { get; set; }
            public string? Reason { get; set; }
        }

        [HttpPut("products/{productId:int}")]
        public Task<IActionResult> SaveProduct(string farmId, int productId, [FromBody] TrackingRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericproduct_settracking(@F, @P, @M, @S, @B, @R)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); p.Add(S.Text("M", req.Method));
                p.Add(S.Json("S", req.Settings)); p.Add(S.Text("B", Caller)); p.Add(S.Text("R", req.Reason));
            }));

        public class ConvertRequest
        {
            public string? Method { get; set; }
            public JsonElement? Assignments { get; set; }
            public string? Reason { get; set; }
        }

        [HttpPost("products/{productId:int}/convert/preview")]
        public Task<IActionResult> ConvertPreview(string farmId, int productId, [FromBody] ConvertRequest req)
            => Convert(farmId, productId, req, preview: true);

        // "approve" in the route: converting stock on hand needs approval rights
        [HttpPost("products/{productId:int}/convert/approve")]
        public Task<IActionResult> ConvertApprove(string farmId, int productId, [FromBody] ConvertRequest req)
        {
            if (string.IsNullOrWhiteSpace(req.Reason))
                return Task.FromResult<IActionResult>(BadRequest(new { message = "Give a reason for the conversion." }));
            return Convert(farmId, productId, req, preview: false);
        }

        private Task<IActionResult> Convert(string farmId, int productId, ConvertRequest req, bool preview)
            => Run(() => _svc.CallAsync("SELECT spgenericproduct_converttracking(@F, @P, @M, @A, @B, @R, @V)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); p.Add(S.Text("M", req.Method));
                p.Add(S.Json("A", req.Assignments)); p.Add(S.Text("B", Caller)); p.Add(S.Text("R", req.Reason));
                p.Add(S.Bool("V", preview));
            }));

        // ---- batches + items (705) -------------------------------------------------------
        [HttpGet("products/{productId:int}/batches")]
        public Task<IActionResult> Batches(string farmId, int productId, [FromQuery] bool includeEmpty = false)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_batches(@F, @P, @E)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); p.Add(S.Bool("E", includeEmpty)); }));

        // which batches a quantity would come from (earliest expiry / earliest received first)
        [HttpGet("products/{productId:int}/batch-pick")]
        public Task<IActionResult> BatchPick(string farmId, int productId, [FromQuery] decimal quantity,
                                             [FromQuery] string? scopeKind, [FromQuery] int? projectId, [FromQuery] bool fallback = false)
            => Run(() => _svc.CallAsync("SELECT fngenericinventory_batchpick(@F, @P, @Q, @K, @J, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); p.Add(new Npgsql.NpgsqlParameter("Q", quantity));
                p.Add(S.Text("K", scopeKind)); p.Add(S.Int("J", projectId)); p.Add(S.Bool("B", fallback));
            }));

        // paged item search (no costs here)
        [HttpGet("units")]
        public Task<IActionResult> Units(string farmId, [FromQuery] int? productId, [FromQuery] string? search,
                                         [FromQuery] bool available = false, [FromQuery] bool owned = false,
                                         [FromQuery] string? scopeKind = null, [FromQuery] int? projectId = null,
                                         [FromQuery] int page = 0, [FromQuery] int pageSize = 25)
        {
            var filter = JsonSerializer.SerializeToElement(new { productId, search, available, owned, scopeKind, projectId, page, pageSize });
            return Run(() => _svc.CallAsync("SELECT spgenericinventory_units(@F, @Q)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("Q", filter)); }));
        }

        // ---- purchases (704) ------------------------------------------------------------
        // "8 of 10 entered" for every tracked line of a purchase
        [HttpGet("purchases/{purchaseId:int}/status")]
        public Task<IActionResult> PurchaseStatus(string farmId, int purchaseId)
            => Run(() => _svc.CallAsync("SELECT spgenericpurchase_trackingstatus(@F, @P)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("P", purchaseId)); }));

        public class IdentifierCheckRequest
        {
            public int ProductId { get; set; }
            public JsonElement? Values { get; set; }
        }

        // which identifiers are already recorded (a read, so POST only to carry a long list)
        [HttpPost("identifiers/check")]
        public Task<IActionResult> IdentifierCheck(string farmId, [FromBody] IdentifierCheckRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_identifiercheck(@F, @P, @V)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", req.ProductId)); p.Add(S.Json("V", req.Values));
            }));

        // ---- 707: batches / items named on order, loading and internal-use lines ------
        public class LineTrackingRequest
        {
            public JsonElement? Tracking { get; set; }
        }

        // kind: order | loading | internal-use
        [HttpGet("lines/{kind}/{parentId:int}")]
        public Task<IActionResult> Lines(string farmId, string kind, int parentId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_linetracking(@F, @K, @P)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Text("K", kind)); p.Add(S.Int("P", parentId));
            }));

        // an order line's chosen items are reserved for that order
        [HttpPut("order-lines/{itemId:int}")]
        public Task<IActionResult> OrderLine(string farmId, int itemId, [FromBody] LineTrackingRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericorder_setlinetracking(@F, @I, @T, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", itemId)); p.Add(S.Json("T", req.Tracking)); p.Add(S.Text("B", Caller));
            }));

        [HttpPut("loading-lines/{itemId:int}")]
        public Task<IActionResult> LoadingLine(string farmId, int itemId, [FromBody] LineTrackingRequest req)
            => Run(() => _svc.CallAsync("WITH s AS (SELECT spgenericvehicleloading_setlinetracking(@F, @I, @T)) SELECT '{\"ok\":true}' FROM s", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", itemId)); p.Add(S.Json("T", req.Tracking));
            }));

        [HttpPut("internal-use-lines/{itemId:int}")]
        public Task<IActionResult> InternalUseLine(string farmId, int itemId, [FromBody] LineTrackingRequest req)
            => Run(() => _svc.CallAsync("WITH s AS (SELECT spgenericinternalusage_setlinetracking(@F, @I, @T)) SELECT '{\"ok\":true}' FROM s", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", itemId)); p.Add(S.Json("T", req.Tracking));
            }));

        // ---- 709: views, traceability, block / release ------------------------------
        [HttpGet("batches")]
        public Task<IActionResult> AllBatches(string farmId, [FromQuery] string? view, [FromQuery] string? search,
                                              [FromQuery] int? productId, [FromQuery] bool includeEmpty = false)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_batchesall(@F, @Q)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(new Npgsql.NpgsqlParameter("Q", NpgsqlTypes.NpgsqlDbType.Jsonb)
                {
                    Value = JsonSerializer.Serialize(new { view, search, productId, includeEmpty })
                });
            }));

        [HttpGet("batches/{batchId:int}")]
        public Task<IActionResult> BatchDetail(string farmId, int batchId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_batchdetail(@F, @B)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("B", batchId)); }));

        public class BatchStatusRequest
        {
            public string? Action { get; set; }   // Block | Release
            public string? Reason { get; set; }
        }

        // ".../approve": blocking and releasing stock needs inventory approve rights
        [HttpPost("batches/{batchId:int}/status/approve")]
        public Task<IActionResult> BatchStatus(string farmId, int batchId, [FromBody] BatchStatusRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_batchstatus(@F, @B, @A, @R, @U)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("B", batchId)); p.Add(S.Text("A", req.Action));
                p.Add(S.Text("R", req.Reason)); p.Add(S.Text("U", Caller));
            }));

        [HttpGet("units/{unitId:int}")]
        public Task<IActionResult> UnitDetail(string farmId, int unitId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_unitdetail(@F, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("U", unitId)); }));

        // ---- 711: correcting a mistyped identifier (approve rights, kept in the item's history) ----
        public class IdentifierCorrectionRequest
        {
            public string? Key { get; set; }
            public string? NewValue { get; set; }
            public string? Reason { get; set; }
        }

        [HttpPost("units/{unitId:int}/identifier/approve")]
        public Task<IActionResult> CorrectIdentifier(string farmId, int unitId, [FromBody] IdentifierCorrectionRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_correctidentifier(@F, @U, @K, @V, @R, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("U", unitId)); p.Add(S.Text("K", req.Key));
                p.Add(S.Text("V", req.NewValue)); p.Add(S.Text("R", req.Reason)); p.Add(S.Text("B", Caller));
            }));

        // costs and profit: only under ".../costs" (generic.inventory-costing)
        [HttpGet("costs/units/{unitId:int}")]
        public Task<IActionResult> UnitCosts(string farmId, int unitId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_trackedcosts(@F, 'unit', @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("U", unitId)); }));

        [HttpGet("costs/batches/{batchId:int}")]
        public Task<IActionResult> BatchCosts(string farmId, int batchId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_trackedcosts(@F, 'batch', @B)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("B", batchId)); }));

        // ---- 710: bulk opening inventory (all rows or none) ---------------------------
        public class OpeningImportRequest
        {
            public JsonElement? Rows { get; set; }
            public bool Preview { get; set; } = true;
        }

        [HttpPost("opening-import")]
        public Task<IActionResult> OpeningImport(string farmId, [FromBody] OpeningImportRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_openingimport(@F, @R, @B, @P)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Json("R", req.Rows)); p.Add(S.Text("B", Caller)); p.Add(S.Bool("P", req.Preview));
            }));

        // ---- 715: driver returns -- which items / batches came back off the vehicle ------
        [HttpGet("deliveries/{loadingId:int}/on-vehicle/{productId:int}")]
        public Task<IActionResult> OnVehicle(string farmId, int loadingId, int productId)
            => Run(() => _svc.CallAsync("SELECT fngenericdelivery_onvehicle(@F, @L, @P)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("L", loadingId)); p.Add(S.Int("P", productId)); }));

        [HttpPut("return-lines/{itemId:int}")]
        public Task<IActionResult> SetReturnLine(string farmId, int itemId, [FromBody] LineTrackingRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericdriverreturn_setlinetracking(@F, @I, @T)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", itemId)); p.Add(S.Json("T", req.Tracking)); }));

        // ---- 714: return chosen goods to the supplier ------------------------------------
        // Reads for members; preview needs inventory write rights; posting / undoing a
        // return moves money, so those routes end in ".../approve" (approve rights).
        [HttpGet("supplier-returns/purchases/{purchaseId:int}/returnable")]
        public Task<IActionResult> Returnable(string farmId, int purchaseId)
            => Run(() => _svc.CallAsync("SELECT fngenericpurchase_returnable(@F, @P)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("P", purchaseId)); }));

        [HttpPost("supplier-returns/purchases/{purchaseId:int}/preview")]
        public Task<IActionResult> PreviewReturn(string farmId, int purchaseId, [FromBody] JsonElement input)
            => Run(() => _svc.CallAsync("SELECT spgenericpurchase_return(@F, @P, @I, @B, true)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", purchaseId)); p.Add(S.Json("I", input)); p.Add(S.Text("B", Caller));
            }));

        [HttpPost("supplier-returns/purchases/{purchaseId:int}/approve")]
        public Task<IActionResult> PostReturn(string farmId, int purchaseId, [FromBody] JsonElement input)
            => Run(() => _svc.CallAsync("SELECT spgenericpurchase_return(@F, @P, @I, @B, false)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", purchaseId)); p.Add(S.Json("I", input)); p.Add(S.Text("B", Caller));
            }));

        [HttpGet("supplier-returns")]
        public Task<IActionResult> ListReturns(string farmId, [FromQuery] int? purchaseId, [FromQuery] int? supplierId,
                                               [FromQuery] string? from, [FromQuery] string? to)
            => Run(() => _svc.CallAsync("SELECT spgenericsupplierreturn_list(@F, @Q)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(S.Json("Q", JsonSerializer.SerializeToElement(new { purchaseId, supplierId, from, to })));
            }));

        [HttpGet("supplier-returns/{returnId:int}")]
        public Task<IActionResult> GetReturn(string farmId, int returnId)
            => Run(() => _svc.CallAsync("SELECT spgenericsupplierreturn_get(@F, @R)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("R", returnId)); }));

        public class ReturnReverseRequest { public string? Reason { get; set; } }

        [HttpPost("supplier-returns/{returnId:int}/reverse/approve")]
        public Task<IActionResult> ReverseReturn(string farmId, int returnId, [FromBody] ReturnReverseRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericsupplierreturn_reverse(@F, @R, @W, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("R", returnId)); p.Add(S.Text("W", req.Reason)); p.Add(S.Text("B", Caller));
            }));

        // ---- reconciliation ---------------------------------------------------------
        [HttpGet("check")]
        public Task<IActionResult> Check(string farmId)
            => Run(() => _svc.CallAsync(
                "SELECT COALESCE(jsonb_agg(jsonb_build_object('productId', productid, 'code', code, 'detail', detail)), '[]')::text FROM fngenericinventory_trackingcheck(@F)",
                p => p.Add(S.Text("F", farmId))));
    }
}
