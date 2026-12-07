using PoultryFarmAPIWeb.Helpers;
// Generic Car dealership (migration 553): vehicles (VIN-tracked stock), the landed-cost
// ledger, car sales (buyer KYC, trade-in, instalments, bank financing, commission,
// consignment payout, delivery), cheques, the DVLA checklist, documents and the report.
// Used by Generic companies whose industry template is "CarDealership"; the web only shows
// the pages to those companies.
//
// Cost and profit are shown only to the account owner or an admin (the same test as
// SetupAdminOnly); staff get the same JSON without them. Staff cannot sell below a car's
// floor price; the owner / admin can. Deleting a car and taking a cost line off are owner /
// admin only.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class GenericCarStatusRequest
    {
        public string? FarmId { get; set; }
        public string Status { get; set; } = "";
        public string? PaymentRef { get; set; }
        public string? Reason { get; set; }
    }

    [ApiController]
    [Route("api/generic-company/{farmId}/cars")]
    [RequireCompanyType("Generic")]
    public class GenericCarController : ControllerBase
    {
        private readonly IGenericCarService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericCarController(IGenericCarService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        private string? CallerId() =>
            User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;

        private ContentResult Json(string json) => Content(json, "application/json");

        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        /// <summary>Owner or admin: may see cost and profit, and sell below the floor price.</summary>
        private async Task<bool> IsAdminAsync()
        {
            var id = CallerId();
            return !string.IsNullOrWhiteSpace(id) && await SetupAdminOnlyAttribute.IsSetupAdminAsync(HttpContext, id);
        }

        // ---- Setup: adds the car expense categories when missing, returns name -> id ----
        [HttpGet("setup")]
        public async Task<ActionResult> Setup(string farmId)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var cats = await _svc.SetupAsync(farmId);
            var admin = await IsAdminAsync();
            return Json($"{{\"categories\":{cats},\"canSeeCost\":{(admin ? "true" : "false")}}}");
        }

        // ---- Settings (554): read by every member, saved by the owner / an admin (setup) ----
        [HttpGet("settings")]
        public async Task<ActionResult> GetSettings(string farmId)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            return Json(await _svc.GetSettingsAsync(farmId));
        }

        [HttpPut("settings")]
        [SetupAdminOnly]
        public async Task<ActionResult> SaveSettings(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveSettingsAsync(farmId, body, CallerId());
            return NoContent();
        }

        // ---- Vehicles -------------------------------------------------------
        [HttpGet("vehicles")]
        public async Task<ActionResult> List(string farmId)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            return Json(await _svc.ListVehiclesAsync(farmId, await IsAdminAsync()));
        }

        [HttpGet("vehicles/{id:int}")]
        public async Task<ActionResult> Get(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            return Json(await _svc.GetVehicleAsync(farmId, id, await IsAdminAsync()));
        }

        [HttpPost("vehicles")]
        public async Task<ActionResult> Create(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveVehicleAsync(farmId, null, body, CallerId());
            return Ok(new { genericCarVehicleId = id });
        }

        [HttpPut("vehicles/{id:int}")]
        public async Task<ActionResult> Update(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveVehicleAsync(farmId, id, body, CallerId());
            return Ok(new { genericCarVehicleId = id });
        }

        [HttpPost("vehicles/{id:int}/status")]
        public async Task<ActionResult> SetStatus(string farmId, int id, [FromBody] GenericCarStatusRequest r)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SetStatusAsync(farmId, id, r.Status, CallerId());
            return NoContent();
        }

        [HttpDelete("vehicles/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> Delete(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteVehicleAsync(farmId, id, CallerId());
            return NoContent();
        }

        [HttpPut("vehicles/{id:int}/dvla")]
        public async Task<ActionResult> SaveDvla(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var steps = body.ValueKind == JsonValueKind.Object && body.TryGetProperty("steps", out var s) ? s : body;
            await _svc.SaveDvlaAsync(farmId, id, steps, CallerId());
            return NoContent();
        }

        [HttpPost("vehicles/{id:int}/documents")]
        public async Task<ActionResult> AddDocument(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var docId = await _svc.AddDocumentAsync(farmId, id, body, CallerId());
            return Ok(new { genericCarDocumentId = docId });
        }

        [HttpDelete("vehicles/documents/{docId:int}")]
        public async Task<ActionResult> DeleteDocument(string farmId, int docId)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteDocumentAsync(farmId, docId);
            return NoContent();
        }

        // ---- Landed-cost ledger --------------------------------------------
        [HttpPost("costs")]
        public async Task<ActionResult> AddCost(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var n = await _svc.AddCostAsync(farmId, body, CallerId());
            return Ok(new { lines = n });
        }

        [HttpPost("costs/{id:int}/reverse")]
        [SetupAdminOnly]
        public async Task<ActionResult> ReverseCost(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.ReverseCostAsync(farmId, id, CallerId());
            return NoContent();
        }

        // ---- Sales -----------------------------------------------------------
        [HttpPost("sales")]
        public async Task<ActionResult> SaveSale(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveSaleAsync(farmId, body, CallerId(), await IsAdminAsync());
            return Ok(new { genericCarSaleId = id });
        }

        [HttpPut("sales/{id:int}")]
        public async Task<ActionResult> UpdateSale(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.UpdateSaleAsync(farmId, id, body, CallerId());
            return NoContent();
        }

        [HttpPost("sales/{id:int}/refresh")]
        public async Task<ActionResult> RefreshSale(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.RefreshSaleAsync(farmId, id, CallerId());
            return NoContent();
        }

        [HttpPost("sales/{id:int}/void")]
        public async Task<ActionResult> VoidSale(string farmId, int id, [FromBody] GenericCarStatusRequest r)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.VoidSaleAsync(farmId, id, r.Reason, CallerId());
            return NoContent();
        }

        // ---- Cheques ---------------------------------------------------------
        [HttpPost("cheques")]
        public async Task<ActionResult> AddCheque(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.AddChequeAsync(farmId, body, CallerId());
            return Ok(new { genericCarChequeId = id });
        }

        [HttpPost("cheques/{id:int}/status")]
        public async Task<ActionResult> SetCheque(string farmId, int id, [FromBody] GenericCarStatusRequest r)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SetChequeAsync(farmId, id, r.Status, r.PaymentRef, CallerId());
            return NoContent();
        }

        // ---- Report ----------------------------------------------------------
        [HttpGet("report")]
        public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date;
            var a = (from ?? new DateTime(z.Year, z.Month, 1)).Date;
            return Json(await _svc.GetReportAsync(farmId, a, z, await IsAdminAsync()));
        }

        // ---- Dashboard -------------------------------------------------------
        [HttpGet("dashboard")]
        public async Task<ActionResult> GetDashboard(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
    }
}
