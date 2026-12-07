using PoultryFarmAPIWeb.Helpers;
using System.Text.Json; using Microsoft.AspNetCore.Mvc; using PoultryFarmAPIWeb.Business; using PoultryFarmAPIWeb.Filters;
namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/tailor"), RequireCompanyType("Generic")]
    public class GenericTailorController : ControllerBase
    {
        private readonly IGenericTailorService _svc; private readonly IGenericCompanyService _co;
        public GenericTailorController(IGenericTailorService s, IGenericCompanyService c) { _svc=s; _co=c; }
        private string? Caller() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string j) => Content(j,"application/json");
        private Task<ActionResult?> Guard(string f) => GenericFarmGuard.EnsureAsync(_co,f,this);

        [HttpGet("orders")] public async Task<ActionResult> GetOrders(string farmId) => await Guard(farmId) ?? Json(await _svc.GetOrdersAsync(farmId));
        [HttpPost("orders")] public async Task<ActionResult> CreateOrder(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveOrderAsync(farmId,null,b,Caller())}); }
        [HttpPut("orders/{id:int}")] public async Task<ActionResult> UpdateOrder(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveOrderAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("orders/{id:int}")] public async Task<ActionResult> DeleteOrder(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteOrderAsync(farmId,id); return NoContent(); }
        [HttpGet("measurements")] public async Task<ActionResult> GetMeasurements(string farmId) => await Guard(farmId) ?? Json(await _svc.GetMeasurementsAsync(farmId));
        [HttpPost("measurements")] public async Task<ActionResult> CreateMeasurement(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveMeasurementAsync(farmId,null,b,Caller())}); }
        [HttpPut("measurements/{id:int}")] public async Task<ActionResult> UpdateMeasurement(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveMeasurementAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("measurements/{id:int}")] public async Task<ActionResult> DeleteMeasurement(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteMeasurementAsync(farmId,id); return NoContent(); }
        [HttpGet("dashboard")] public async Task<ActionResult> Dashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> Report(string farmId,[FromQuery] DateTime? from,[FromQuery] DateTime? to) { var g=await Guard(farmId); if(g is not null) return g; var z=(to??(await this.CompanyTodayAsync(farmId))).Date; return Json(await _svc.GetReportAsync(farmId,(from??z.AddDays(-30)).Date,z)); }
    }
}
