using PoultryFarmAPIWeb.Helpers;
// Generic Clothing & shoe shop (migration 528): settings, clothing details on products,
// styles (size x colour variants), bales (open / reverse) and the clothing report.
// Used by Generic companies whose industry template is "Clothing"; the web only shows the
// pages to those companies. Settings and styles are setup (owner/admin, SetupAdminOnly), like
// the rest of Setup; opening a bale is daily work, open to staff who can open the page.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class GenericClothingSettingsRequest
    {
        public string? FarmId { get; set; }
        public string StockMode { get; set; } = "Both";
        public bool AllowBelowCost { get; set; }
        public int SlowDays { get; set; } = 60;
    }

    [ApiController]
    [Route("api/generic-company/{farmId}/clothing")]
    [RequireCompanyType("Generic")]
    public class GenericClothingController : ControllerBase
    {
        private readonly IGenericClothingService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericClothingController(IGenericClothingService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        private string? CallerId() =>
            User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;

        private ContentResult Json(string json) => Content(json, "application/json");

        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        // ---- Settings -------------------------------------------------------
        [HttpGet("settings")]
        public async Task<ActionResult> GetSettings(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetSettingsAsync(farmId));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public async Task<ActionResult> SaveSettings(string farmId, [FromBody] GenericClothingSettingsRequest r)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveSettingsAsync(farmId, r.StockMode, r.AllowBelowCost, r.SlowDays, CallerId());
            return NoContent();
        }

        // ---- Items (every sellable product + clothing details) -------------
        [HttpGet("items")]
        public async Task<ActionResult> GetItems(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetItemsAsync(farmId));

        [HttpPut("items/{productId:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> SaveItem(string farmId, int productId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveItemAsync(farmId, productId, body, CallerId());
            return NoContent();
        }

        // ---- Styles ---------------------------------------------------------
        [HttpGet("styles")]
        public async Task<ActionResult> GetStyles(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetStylesAsync(farmId));

        [HttpPost("styles")]
        [SetupAdminOnly]
        public async Task<ActionResult> CreateStyle(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveStyleAsync(farmId, null, body, CallerId());
            return Ok(new { genericClothingStyleId = id });
        }

        [HttpPut("styles/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> UpdateStyle(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveStyleAsync(farmId, id, body, CallerId());
            return Ok(new { genericClothingStyleId = id });
        }

        [HttpDelete("styles/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteStyle(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteStyleAsync(farmId, id);
            return NoContent();
        }

        // ---- Bales ----------------------------------------------------------
        [HttpGet("bales")]
        public async Task<ActionResult> GetBales(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetBalesAsync(farmId));

        [HttpPost("bales/open")]
        public async Task<ActionResult> OpenBale(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.OpenBaleAsync(farmId, body, CallerId());
            return Ok(new { genericClothingBaleId = id });
        }

        [HttpPost("bales/{id:int}/reverse")]
        public async Task<ActionResult> ReverseBale(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.ReverseBaleAsync(farmId, id, CallerId());
            return NoContent();
        }

        // ---- Report ---------------------------------------------------------
        [HttpGet("report")]
        public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date;
            var a = (from ?? z.AddDays(-30)).Date;
            return Json(await _svc.GetReportAsync(farmId, a, z));
        }

        // ---- Dashboard ------------------------------------------------------
        [HttpGet("dashboard")]
        public async Task<ActionResult> GetDashboard(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
    }
}
