using PoultryFarmAPIWeb.Helpers;
// Generic Grocery / mini-mart (migration 557): expiry batches, promotions, stock takes, shrinkage, reorder templates.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/grocery")]
    [RequireCompanyType("Generic")]
    public class GenericGroceryController : ControllerBase
    {
        private readonly IGenericGroceryService _svc;
        private readonly IGenericCompanyService _companies;
        public GenericGroceryController(IGenericGroceryService svc, IGenericCompanyService companies) { _svc = svc; _companies = companies; }
        private string? CallerId() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string json) => Content(json, "application/json");
        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        // Expiry batches
        [HttpGet("expiry")] public async Task<ActionResult> GetExpiry(string farmId) => await Guard(farmId) ?? Json(await _svc.GetExpiryBatchesAsync(farmId));
        [HttpPost("expiry")] public async Task<ActionResult> CreateExpiry(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveExpiryBatchAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("expiry/{id:int}")] public async Task<ActionResult> UpdateExpiry(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveExpiryBatchAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("expiry/{id:int}")] public async Task<ActionResult> DeleteExpiry(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteExpiryBatchAsync(farmId, id); return NoContent(); }

        // Promotions
        [HttpGet("promotions")] public async Task<ActionResult> GetPromos(string farmId) => await Guard(farmId) ?? Json(await _svc.GetPromotionsAsync(farmId));
        [HttpPost("promotions")][SetupAdminOnly] public async Task<ActionResult> CreatePromo(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SavePromotionAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("promotions/{id:int}")][SetupAdminOnly] public async Task<ActionResult> UpdatePromo(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SavePromotionAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("promotions/{id:int}")][SetupAdminOnly] public async Task<ActionResult> DeletePromo(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeletePromotionAsync(farmId, id); return NoContent(); }

        // Stock takes
        [HttpGet("stock-takes")] public async Task<ActionResult> GetStockTakes(string farmId) => await Guard(farmId) ?? Json(await _svc.GetStockTakesAsync(farmId));
        [HttpPost("stock-takes")] public async Task<ActionResult> CreateStockTake(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveStockTakeAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("stock-takes/{id:int}")] public async Task<ActionResult> UpdateStockTake(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveStockTakeAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpPost("stock-takes/{takeId:int}/items")] public async Task<ActionResult> AddStockTakeItem(string farmId, int takeId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.AddStockTakeItemAsync(farmId, takeId, body) }); }
        [HttpDelete("stock-takes/{id:int}")][SetupAdminOnly] public async Task<ActionResult> DeleteStockTake(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteStockTakeAsync(farmId, id); return NoContent(); }

        // Shrinkage
        [HttpGet("shrinkage")] public async Task<ActionResult> GetShrinkage(string farmId) => await Guard(farmId) ?? Json(await _svc.GetShrinkageAsync(farmId));
        [HttpPost("shrinkage")] public async Task<ActionResult> CreateShrinkage(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveShrinkageAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("shrinkage/{id:int}")] public async Task<ActionResult> UpdateShrinkage(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveShrinkageAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("shrinkage/{id:int}")] public async Task<ActionResult> DeleteShrinkage(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteShrinkageAsync(farmId, id); return NoContent(); }

        // Reorder templates
        [HttpGet("reorder-templates")] public async Task<ActionResult> GetReorders(string farmId) => await Guard(farmId) ?? Json(await _svc.GetReorderTemplatesAsync(farmId));
        [HttpPost("reorder-templates")][SetupAdminOnly] public async Task<ActionResult> CreateReorder(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveReorderTemplateAsync(farmId, null, body) }); }
        [HttpPut("reorder-templates/{id:int}")][SetupAdminOnly] public async Task<ActionResult> UpdateReorder(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveReorderTemplateAsync(farmId, id, body); return NoContent(); }
        [HttpPost("reorder-templates/{templateId:int}/items")] public async Task<ActionResult> AddReorderItem(string farmId, int templateId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.AddReorderItemAsync(farmId, templateId, body) }); }
        [HttpDelete("reorder-templates/{id:int}")][SetupAdminOnly] public async Task<ActionResult> DeleteReorder(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteReorderTemplateAsync(farmId, id); return NoContent(); }

        // Dashboard & reports
        [HttpGet("dashboard")] public async Task<ActionResult> GetDashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        { var g = await Guard(farmId); if (g is not null) return g; var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date; var a = (from ?? z.AddDays(-30)).Date; return Json(await _svc.GetReportAsync(farmId, a, z)); }
    }
}
