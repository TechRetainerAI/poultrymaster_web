using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Helpers;
using S = PoultryFarmAPIWeb.Business.GenericCarDealershipService;

namespace PoultryFarmAPIWeb.Controllers
{
    // Phase 4 (migrations 724-727): the car dealership on the Generic engine. Each car is a serial unit
    // (VIN) of a model product; buying is a Generic purchase, selling a Generic sale, deposits customer
    // credits, consignment owner shares customer + supplier debts, trade-ins a non-cash settlement.
    // The older 553 routes (GenericCarController) stay for older one-car records.
    //
    // IAM (IamPermissionMap, "generic-company/cars/..."): buying, receiving, shipments, write-offs and
    // reports sit with Inventory; selling, reservations, quotations and trade-ins with Sales (release and
    // quotation confirm are approve actions); deposits with Customer Payments; owner settlements with
    // Supplier Payments; vehicle expenses with Expenses; overview / vehicle reads are member-level.
    // Sensitive extras checked here: cost, margin and profit need Inventory Costing view (or owner/admin);
    // selling below the floor price and overriding release rules need Sales approve (or owner/admin).
    // Every rule is enforced in the database too.
    [ApiController]
    [Route("api/generic-company/{farmId}/cars")]
    [RequireCompanyType("Generic")]
    public class GenericCarDealershipController : ControllerBase
    {
        private readonly IGenericCarDealershipService _svc;
        private readonly IGenericCompanyService _companies;
        private readonly IIamService _iam;

        public GenericCarDealershipController(IGenericCarDealershipService svc, IGenericCompanyService companies, IIamService iam)
        {
            _svc = svc; _companies = companies; _iam = iam;
        }

        private string? CallerId() => User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private async Task<bool> IsAdminAsync()
        {
            var id = CallerId();
            return !string.IsNullOrWhiteSpace(id) && await SetupAdminOnlyAttribute.IsSetupAdminAsync(HttpContext, id);
        }

        private async Task<bool> HasAsync(string farmId, string key)
        {
            if (await IsAdminAsync()) return true;
            var id = CallerId();
            return !string.IsNullOrWhiteSpace(id) && await _iam.HasPermissionAsync(id, farmId, key);
        }

        private Task<bool> SeeCostAsync(string farmId) => HasAsync(farmId, "generic.inventory-costing.view");
        private Task<bool> CanOverrideAsync(string farmId) => HasAsync(farmId, "generic.sales.approve");

        private async Task<IActionResult> Run(string farmId, Func<Task<string>> call)
        {
            var g = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (g is not null) return g;
            try
            {
                var json = await call();
                return json == "null" ? NotFound(new { message = "Not found for this company." }) : Content(json, "application/json");
            }
            catch (SaleRuleException ex)
            {
                // "CarReserved: ..." / "CarPrice: ..." carry a code for the UI.
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        private async Task<(DateTime from, DateTime to)> PeriodAsync(string farmId, DateTime? from, DateTime? to)
        {
            var z = (to ?? await this.CompanyTodayAsync(farmId)).Date;
            return ((from ?? new DateTime(z.Year, z.Month, 1)).Date, z);
        }

        // ---- module switch + reconciliation ----------------------------------------
        [HttpPut("enabled")]
        [SetupAdminOnly]
        public Task<IActionResult> SetEnabled(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_setenabled(@F, @E, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(S.Bool("E", body.TryGetProperty("enabled", out var e) && e.ValueKind == JsonValueKind.True));
                p.Add(S.Text("B", CallerId()));
            }));

        [HttpGet("reconcile")]
        public Task<IActionResult> Reconcile(string farmId)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_reconcile(@F)::text", p => p.Add(S.Text("F", farmId))));

        // ---- models (one product per model; each car a serial unit) -----------------
        [HttpGet("models")]
        public Task<IActionResult> Models(string farmId)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_model_list(@F)::text", p => p.Add(S.Text("F", farmId))));

        [HttpPost("models")]
        public Task<IActionResult> EnsureModel(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT jsonb_build_object('productId', spgenericcar_model_ensure(@F, @D, @B))::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        // ---- acquisition and receiving -------------------------------------------------
        [HttpPost("acquire")]
        public Task<IActionResult> Acquire(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_acquire(@F, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("receive")]
        public Task<IActionResult> Receive(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_receive(@F, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("vehicles/{id:int}/stage")]
        public Task<IActionResult> SetStage(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_setstage(@F, @I, @S, @D, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id));
                p.Add(S.Text("S", body.TryGetProperty("stage", out var s) ? s.GetString() : null));
                p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId()));
            }));

        [HttpGet("shipments")]
        public Task<IActionResult> Shipments(string farmId)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_shipment_list(@F)::text", p => p.Add(S.Text("F", farmId))));

        [HttpPost("shipments")]
        public Task<IActionResult> SaveShipment(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT jsonb_build_object('shipmentId', spgenericcar_shipment_save(@F, @I, @D, @B))::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(S.Int("I", body.TryGetProperty("shipmentId", out var i) && i.ValueKind == JsonValueKind.Number ? i.GetInt32() : null));
                p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId()));
            }));

        [HttpPost("shipments/{id:int}/stage")]
        public Task<IActionResult> ShipmentStage(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_shipment_setstage(@F, @I, @S, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id));
                p.Add(S.Text("S", body.TryGetProperty("stage", out var s) ? s.GetString() : null)); p.Add(S.Text("B", CallerId()));
            }));

        // ---- inspections + preparation ------------------------------------------------------
        [HttpPost("vehicles/{id:int}/inspections")]
        public Task<IActionResult> SaveInspection(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT jsonb_build_object('inspectionId', spgenericcar_inspection_save(@F, @V, @I, @D, @B))::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("V", id));
                p.Add(S.Int("I", body.TryGetProperty("inspectionId", out var i) && i.ValueKind == JsonValueKind.Number ? i.GetInt32() : null));
                p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId()));
            }));

        [HttpPost("vehicles/{id:int}/prep-tasks")]
        public Task<IActionResult> SavePrepTask(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT jsonb_build_object('taskId', spgenericcar_preptask_save(@F, @V, @I, @D, @B))::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("V", id));
                p.Add(S.Int("I", body.TryGetProperty("taskId", out var i) && i.ValueKind == JsonValueKind.Number ? i.GetInt32() : null));
                p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId()));
            }));

        // ---- older cars: connect them to Generic stock (owner confirms; preview changes nothing) ----
        [HttpGet("legacy")]
        public Task<IActionResult> Legacy(string farmId)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_legacy_list(@F)::text", p => p.Add(S.Text("F", farmId))));

        [HttpPost("legacy/{id:int}/connect")]
        [SetupAdminOnly]
        public Task<IActionResult> ConnectLegacy(string farmId, int id, [FromQuery] bool preview = false)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_legacy_connect(@F, @I, @B, @P)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Text("B", CallerId())); p.Add(S.Bool("P", preview)); }));

        // ---- reservations and deposits ------------------------------------------------------------
        [HttpGet("reservations")]
        public Task<IActionResult> Reservations(string farmId, [FromQuery] string? status)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_reservation_list(@F, @S)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Text("S", status)); }));

        [HttpPost("reservations")]
        public async Task<IActionResult> Reserve(string farmId, [FromBody] JsonElement body)
        {
            var ov = await CanOverrideAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_reserve(@F, @D, @B, @O)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); p.Add(S.Bool("O", ov)); }));
        }

        [HttpPost("reservations/expire")]
        public Task<IActionResult> ExpireReservations(string farmId)
            => Run(farmId, () => _svc.CallAsync("SELECT jsonb_build_object('expired', spgenericcar_reservation_expire(@F, @B))::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("reservations/{id:int}/deposit")]
        public Task<IActionResult> Deposit(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_reservation_deposit(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("reservations/{id:int}/cancel")]
        public Task<IActionResult> CancelReservation(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_reservation_cancel(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        // ---- Car Sales Counter --------------------------------------------------------------------
        [HttpPost("sell")]
        public async Task<IActionResult> Sell(string farmId, [FromBody] JsonElement body)
        {
            var ov = await CanOverrideAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_sell(@F, @D, @B, @O)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); p.Add(S.Bool("O", ov)); }));
        }

        // 731: open quotations for the Car Sales Counter (cost only for people allowed to see it)
        [HttpGet("quotes")]
        public async Task<IActionResult> Quotes(string farmId)
        {
            var see = await SeeCostAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_quotes(@F, @C)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Bool("C", see)); }));
        }

        [HttpPost("quotes/{saleId:int}/confirm")]
        public async Task<IActionResult> ConfirmQuote(string farmId, int saleId, [FromBody] JsonElement body)
        {
            var ov = await CanOverrideAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_quote_confirm(@F, @I, @D, @B, @O)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", saleId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); p.Add(S.Bool("O", ov)); }));
        }

        [HttpPost("quotes/{saleId:int}/cancel")]
        public Task<IActionResult> CancelQuote(string farmId, int saleId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT '{\"cancelled\":true}' FROM (SELECT spgenericcar_quote_cancel(@F, @I, @R, @B)) x", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", saleId));
                p.Add(S.Text("R", body.TryGetProperty("reason", out var r) ? r.GetString() : null)); p.Add(S.Text("B", CallerId()));
            }));

        [HttpPost("sales/{saleId:int}/trade-ins")]
        public Task<IActionResult> TradeIn(string farmId, int saleId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_tradein(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", saleId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("trade-ins/{id:int}/reverse")]
        public Task<IActionResult> ReverseTradeIn(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_tradein_reverse(@F, @I, @R, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id));
                p.Add(S.Text("R", body.TryGetProperty("reason", out var r) ? r.GetString() : null)); p.Add(S.Text("B", CallerId()));
            }));

        // ---- release ---------------------------------------------------------------------------------
        [HttpPost("vehicles/{id:int}/release")]
        public async Task<IActionResult> Release(string farmId, int id, [FromBody] JsonElement body)
        {
            var ov = await CanOverrideAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_release(@F, @I, @D, @B, @O)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); p.Add(S.Bool("O", ov)); }));
        }

        [HttpPost("vehicles/{id:int}/release/approve")]
        public Task<IActionResult> ApproveRelease(string farmId, int id)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_release_approve(@F, @I, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Text("B", CallerId())); }));

        // ---- consignment -----------------------------------------------------------------------------
        [HttpGet("consignments")]
        public Task<IActionResult> Consignments(string farmId, [FromQuery] string? status)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_consignment_list(@F, @S)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Text("S", status)); }));

        [HttpPost("consignments")]
        public Task<IActionResult> Consign(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_consignment_receive(@F, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("consignments/{id:int}/costs")]
        public Task<IActionResult> ConsignCost(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_consignment_addcost(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("consignments/{id:int}/sell")]
        public async Task<IActionResult> ConsignSell(string farmId, int id, [FromBody] JsonElement body)
        {
            var ov = await CanOverrideAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_consignment_sell(@F, @I, @D, @B, @O)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); p.Add(S.Bool("O", ov)); }));
        }

        [HttpPost("consignments/{id:int}/settle")]
        public Task<IActionResult> ConsignSettle(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_consignment_settle(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("consignments/{id:int}/return")]
        public Task<IActionResult> ConsignReturn(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_consignment_return(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        // ---- vehicle expenses, availability, write-off, return, project transfer ---------------------
        [HttpPost("expenses")]
        public Task<IActionResult> AddExpense(string farmId, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_expense_add(@F, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("vehicles/{id:int}/availability")]
        public Task<IActionResult> SetAvailability(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_setavailability(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("vehicles/{id:int}/write-off")]
        public Task<IActionResult> WriteOff(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_writeoff(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("vehicles/{id:int}/customer-return")]
        public Task<IActionResult> CustomerReturn(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_customerreturn(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        [HttpPost("vehicles/{id:int}/transfer-project")]
        public Task<IActionResult> TransferProject(string farmId, int id, [FromBody] JsonElement body)
            => Run(farmId, () => _svc.CallAsync("SELECT spgenericcar_transferproject(@F, @I, @D, @B)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Json("D", body)); p.Add(S.Text("B", CallerId())); }));

        // ---- overview, profitability, reports ----------------------------------------------------------
        [HttpGet("overview")]
        public async Task<IActionResult> Overview(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? projectId)
        {
            var (a, z) = await PeriodAsync(farmId, from, to);
            var see = await SeeCostAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT (spgenericcar_overview(@F, @A, @Z, @P, @C) || jsonb_build_object('canSeeCost', @C))::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Date("A", a)); p.Add(S.Date("Z", z)); p.Add(S.Int("P", projectId)); p.Add(S.Bool("C", see)); }));
        }

        [HttpGet("vehicles/{id:int}/profit")]
        public async Task<IActionResult> Profit(string farmId, int id)
        {
            var see = await SeeCostAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT fngenericcar_profit(@F, @I, @C)::text", p =>
            { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", id)); p.Add(S.Bool("C", see)); }));
        }

        [HttpGet("reports/{kind}")]
        public async Task<IActionResult> Report(string farmId, string kind, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? projectId)
        {
            var (a, z) = await PeriodAsync(farmId, from, to);
            var see = await SeeCostAsync(farmId);
            return await Run(farmId, () => _svc.CallAsync("SELECT (spgenericcar_reports(@F, @K, @A, @Z, @P, @C) || jsonb_build_object('canSeeCost', @C))::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Text("K", kind)); p.Add(S.Date("A", a)); p.Add(S.Date("Z", z));
                p.Add(S.Int("P", projectId)); p.Add(S.Bool("C", see));
            }));
        }

        [HttpGet("permissions")]
        public async Task<IActionResult> Permissions(string farmId)
        {
            var g = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (g is not null) return g;
            return Ok(new { canSeeCost = await SeeCostAsync(farmId), canOverride = await CanOverrideAsync(farmId), isAdmin = await IsAdminAsync() });
        }
    }
}
