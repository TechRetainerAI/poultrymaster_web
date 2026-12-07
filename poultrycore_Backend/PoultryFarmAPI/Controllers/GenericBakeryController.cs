using PoultryFarmAPIWeb.Helpers;
// Generic Bakery (migration 556): recipes, production, custom orders, waste, dashboard & reports.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/bakery")]
    [RequireCompanyType("Generic")]
    public class GenericBakeryController : ControllerBase
    {
        private readonly IGenericBakeryService _svc;
        private readonly IGenericCompanyService _companies;
        public GenericBakeryController(IGenericBakeryService svc, IGenericCompanyService companies) { _svc = svc; _companies = companies; }
        private string? CallerId() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string json) => Content(json, "application/json");
        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        // Recipes
        [HttpGet("recipes")] public async Task<ActionResult> GetRecipes(string farmId) => await Guard(farmId) ?? Json(await _svc.GetRecipesAsync(farmId));
        [HttpPost("recipes")][SetupAdminOnly] public async Task<ActionResult> CreateRecipe(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveRecipeAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("recipes/{id:int}")][SetupAdminOnly] public async Task<ActionResult> UpdateRecipe(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveRecipeAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("recipes/{id:int}")][SetupAdminOnly] public async Task<ActionResult> DeleteRecipe(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteRecipeAsync(farmId, id); return NoContent(); }
        [HttpPost("recipes/{recipeId:int}/ingredients")] public async Task<ActionResult> AddIngredient(string farmId, int recipeId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveIngredientAsync(farmId, recipeId, body) }); }
        [HttpDelete("ingredients/{id:int}")] public async Task<ActionResult> DeleteIngredient(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteIngredientAsync(farmId, id); return NoContent(); }

        // Production
        [HttpGet("production")] public async Task<ActionResult> GetProduction(string farmId) => await Guard(farmId) ?? Json(await _svc.GetProductionAsync(farmId));
        [HttpPost("production")] public async Task<ActionResult> CreateBatch(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveProductionAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("production/{id:int}")] public async Task<ActionResult> UpdateBatch(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveProductionAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("production/{id:int}")][SetupAdminOnly] public async Task<ActionResult> DeleteBatch(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteProductionAsync(farmId, id); return NoContent(); }

        // Custom orders
        [HttpGet("orders")] public async Task<ActionResult> GetOrders(string farmId) => await Guard(farmId) ?? Json(await _svc.GetOrdersAsync(farmId));
        [HttpPost("orders")] public async Task<ActionResult> CreateOrder(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveOrderAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("orders/{id:int}")] public async Task<ActionResult> UpdateOrder(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveOrderAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("orders/{id:int}")][SetupAdminOnly] public async Task<ActionResult> DeleteOrder(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteOrderAsync(farmId, id); return NoContent(); }

        // Waste
        [HttpGet("waste")] public async Task<ActionResult> GetWaste(string farmId) => await Guard(farmId) ?? Json(await _svc.GetWasteAsync(farmId));
        [HttpPost("waste")] public async Task<ActionResult> CreateWaste(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveWasteAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("waste/{id:int}")] public async Task<ActionResult> UpdateWaste(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveWasteAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("waste/{id:int}")] public async Task<ActionResult> DeleteWaste(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteWasteAsync(farmId, id); return NoContent(); }

        // Dashboard & reports
        [HttpGet("dashboard")] public async Task<ActionResult> GetDashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        { var g = await Guard(farmId); if (g is not null) return g; var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date; var a = (from ?? z.AddDays(-30)).Date; return Json(await _svc.GetReportAsync(farmId, a, z)); }
    }
}
