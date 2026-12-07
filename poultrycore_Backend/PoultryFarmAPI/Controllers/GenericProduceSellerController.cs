using PoultryFarmAPIWeb.Helpers;
using System.Text.Json; using Microsoft.AspNetCore.Mvc; using PoultryFarmAPIWeb.Business; using PoultryFarmAPIWeb.Filters;
namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/produce"), RequireCompanyType("Generic")]
    public class GenericProduceSellerController : ControllerBase
    {
        private readonly IGenericProduceSellerService _svc; private readonly IGenericCompanyService _co;
        public GenericProduceSellerController(IGenericProduceSellerService s, IGenericCompanyService c) { _svc=s; _co=c; }
        private string? Caller() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string j) => Content(j,"application/json");
        private Task<ActionResult?> Guard(string f) => GenericFarmGuard.EnsureAsync(_co,f,this);

        [HttpGet("harvest")] public async Task<ActionResult> GetHarvests(string farmId) => await Guard(farmId) ?? Json(await _svc.GetHarvestsAsync(farmId));
        [HttpPost("harvest")] public async Task<ActionResult> CreateHarvest(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveHarvestAsync(farmId,null,b,Caller())}); }
        [HttpPut("harvest/{id:int}")] public async Task<ActionResult> UpdateHarvest(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveHarvestAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("harvest/{id:int}")] public async Task<ActionResult> DeleteHarvest(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteHarvestAsync(farmId,id); return NoContent(); }
        [HttpGet("marketprices")] public async Task<ActionResult> GetMarketPrices(string farmId) => await Guard(farmId) ?? Json(await _svc.GetMarketPricesAsync(farmId));
        [HttpPost("marketprices")] public async Task<ActionResult> CreateMarketPrice(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveMarketPriceAsync(farmId,null,b,Caller())}); }
        [HttpPut("marketprices/{id:int}")] public async Task<ActionResult> UpdateMarketPrice(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveMarketPriceAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("marketprices/{id:int}")] public async Task<ActionResult> DeleteMarketPrice(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteMarketPriceAsync(farmId,id); return NoContent(); }
        [HttpGet("spoilage")] public async Task<ActionResult> GetSpoilage(string farmId) => await Guard(farmId) ?? Json(await _svc.GetSpoilageAsync(farmId));
        [HttpPost("spoilage")] public async Task<ActionResult> CreateSpoilage(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveSpoilageAsync(farmId,null,b,Caller())}); }
        [HttpPut("spoilage/{id:int}")] public async Task<ActionResult> UpdateSpoilage(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveSpoilageAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("spoilage/{id:int}")] public async Task<ActionResult> DeleteSpoilage(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteSpoilageAsync(farmId,id); return NoContent(); }
        [HttpGet("dashboard")] public async Task<ActionResult> Dashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> Report(string farmId,[FromQuery] DateTime? from,[FromQuery] DateTime? to) { var g=await Guard(farmId); if(g is not null) return g; var z=(to??(await this.CompanyTodayAsync(farmId))).Date; return Json(await _svc.GetReportAsync(farmId,(from??z.AddDays(-30)).Date,z)); }
    }
}
