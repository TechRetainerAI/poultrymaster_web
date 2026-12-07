using PoultryFarmAPIWeb.Helpers;
// Generic Wholesaler / distributor (migration 555): price tiers, goods returns,
// sales reps, territories, load-outs / van sales, reorder rules, dashboard & reports.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/wholesaler")]
    [RequireCompanyType("Generic")]
    public class GenericWholesalerController : ControllerBase
    {
        private readonly IGenericWholesalerService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericWholesalerController(IGenericWholesalerService svc, IGenericCompanyService companies)
        { _svc = svc; _companies = companies; }

        private string? CallerId() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string json) => Content(json, "application/json");
        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        // ---- Price tiers ----
        [HttpGet("tiers")]
        public async Task<ActionResult> GetTiers(string farmId) => await Guard(farmId) ?? Json(await _svc.GetTiersAsync(farmId));

        [HttpPost("tiers")]
        [SetupAdminOnly]
        public async Task<ActionResult> CreateTier(string farmId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveTierAsync(farmId, null, body, CallerId()) }); }

        [HttpPut("tiers/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> UpdateTier(string farmId, int id, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveTierAsync(farmId, id, body, CallerId()); return NoContent(); }

        [HttpDelete("tiers/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteTier(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteTierAsync(farmId, id); return NoContent(); }

        [HttpPost("tiers/{tierId:int}/prices")]
        [SetupAdminOnly]
        public async Task<ActionResult> SaveTierPrice(string farmId, int tierId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveTierPriceAsync(farmId, tierId, body) }); }

        [HttpDelete("tier-prices/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteTierPrice(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteTierPriceAsync(farmId, id); return NoContent(); }

        [HttpGet("price")]
        public async Task<ActionResult> GetPrice(string farmId, [FromQuery] int tierId, [FromQuery] int productId, [FromQuery] int qty = 1)
        { var g = await Guard(farmId); if (g is not null) return g; return Json(await _svc.GetPriceAsync(farmId, tierId, productId, qty)); }

        // ---- Goods returns ----
        [HttpGet("returns")]
        public async Task<ActionResult> GetReturns(string farmId) => await Guard(farmId) ?? Json(await _svc.GetReturnsAsync(farmId));

        [HttpPost("returns")]
        public async Task<ActionResult> CreateReturn(string farmId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveReturnAsync(farmId, null, body, CallerId()) }); }

        [HttpPut("returns/{id:int}")]
        public async Task<ActionResult> UpdateReturn(string farmId, int id, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveReturnAsync(farmId, id, body, CallerId()); return NoContent(); }

        [HttpPost("returns/{returnId:int}/items")]
        public async Task<ActionResult> AddReturnItem(string farmId, int returnId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.AddReturnItemAsync(farmId, returnId, body) }); }

        [HttpDelete("returns/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteReturn(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteReturnAsync(farmId, id); return NoContent(); }

        // ---- Sales reps ----
        [HttpGet("reps")]
        public async Task<ActionResult> GetReps(string farmId) => await Guard(farmId) ?? Json(await _svc.GetRepsAsync(farmId));

        [HttpPost("reps")]
        [SetupAdminOnly]
        public async Task<ActionResult> CreateRep(string farmId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveRepAsync(farmId, null, body) }); }

        [HttpPut("reps/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> UpdateRep(string farmId, int id, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveRepAsync(farmId, id, body); return NoContent(); }

        [HttpDelete("reps/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteRep(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteRepAsync(farmId, id); return NoContent(); }

        // ---- Territories ----
        [HttpGet("territories")]
        public async Task<ActionResult> GetTerritories(string farmId) => await Guard(farmId) ?? Json(await _svc.GetTerritoriesAsync(farmId));

        [HttpPost("territories")]
        [SetupAdminOnly]
        public async Task<ActionResult> CreateTerritory(string farmId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveTerritoryAsync(farmId, null, body) }); }

        [HttpPut("territories/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> UpdateTerritory(string farmId, int id, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveTerritoryAsync(farmId, id, body); return NoContent(); }

        [HttpDelete("territories/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteTerritory(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteTerritoryAsync(farmId, id); return NoContent(); }

        // ---- Load-outs ----
        [HttpGet("loadouts")]
        public async Task<ActionResult> GetLoadouts(string farmId) => await Guard(farmId) ?? Json(await _svc.GetLoadoutsAsync(farmId));

        [HttpPost("loadouts")]
        public async Task<ActionResult> CreateLoadout(string farmId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveLoadoutAsync(farmId, null, body, CallerId()) }); }

        [HttpPut("loadouts/{id:int}")]
        public async Task<ActionResult> UpdateLoadout(string farmId, int id, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveLoadoutAsync(farmId, id, body, CallerId()); return NoContent(); }

        [HttpPost("loadouts/{loadoutId:int}/items")]
        public async Task<ActionResult> AddLoadoutItem(string farmId, int loadoutId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveLoadoutItemAsync(farmId, loadoutId, null, body) }); }

        [HttpPut("loadouts/{loadoutId:int}/items/{itemId:int}")]
        public async Task<ActionResult> UpdateLoadoutItem(string farmId, int loadoutId, int itemId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveLoadoutItemAsync(farmId, loadoutId, itemId, body); return NoContent(); }

        [HttpDelete("loadouts/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteLoadout(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteLoadoutAsync(farmId, id); return NoContent(); }

        // ---- Reorder rules ----
        [HttpGet("reorder")]
        public async Task<ActionResult> GetReorderRules(string farmId) => await Guard(farmId) ?? Json(await _svc.GetReorderRulesAsync(farmId));

        [HttpPost("reorder")]
        [SetupAdminOnly]
        public async Task<ActionResult> CreateReorderRule(string farmId, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveReorderRuleAsync(farmId, null, body) }); }

        [HttpPut("reorder/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> UpdateReorderRule(string farmId, int id, [FromBody] JsonElement body)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveReorderRuleAsync(farmId, id, body); return NoContent(); }

        [HttpDelete("reorder/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteReorderRule(string farmId, int id)
        { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteReorderRuleAsync(farmId, id); return NoContent(); }

        // ---- Dashboard, reports, customer history ----
        [HttpGet("dashboard")]
        public async Task<ActionResult> GetDashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));

        [HttpGet("report")]
        public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        { var g = await Guard(farmId); if (g is not null) return g; var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date; var a = (from ?? z.AddDays(-30)).Date; return Json(await _svc.GetReportAsync(farmId, a, z)); }

        [HttpGet("customer-history/{customerId:int}")]
        public async Task<ActionResult> GetCustomerHistory(string farmId, int customerId) => await Guard(farmId) ?? Json(await _svc.GetCustomerHistoryAsync(farmId, customerId));
    }
}
