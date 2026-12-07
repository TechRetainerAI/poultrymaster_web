using PoultryFarmAPIWeb.Helpers;
using System.Text.Json; using Microsoft.AspNetCore.Mvc; using PoultryFarmAPIWeb.Business; using PoultryFarmAPIWeb.Filters;
namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/autorepair"), RequireCompanyType("Generic")]
    public class GenericAutoRepairController : ControllerBase
    {
        private readonly IGenericAutoRepairService _svc; private readonly IGenericCompanyService _co;
        public GenericAutoRepairController(IGenericAutoRepairService s, IGenericCompanyService c) { _svc=s; _co=c; }
        private string? Caller() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string j) => Content(j,"application/json");
        private Task<ActionResult?> Guard(string f) => GenericFarmGuard.EnsureAsync(_co,f,this);

        [HttpGet("jobs")] public async Task<ActionResult> GetJobs(string farmId) => await Guard(farmId) ?? Json(await _svc.GetJobsAsync(farmId));
        [HttpPost("jobs")] public async Task<ActionResult> CreateJob(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveJobAsync(farmId,null,b,Caller())}); }
        [HttpPut("jobs/{id:int}")] public async Task<ActionResult> UpdateJob(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveJobAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("jobs/{id:int}")] public async Task<ActionResult> DeleteJob(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteJobAsync(farmId,id); return NoContent(); }
        [HttpPost("parts")] public async Task<ActionResult> CreatePart(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SavePartAsync(farmId,null,b)}); }
        [HttpPut("parts/{id:int}")] public async Task<ActionResult> UpdatePart(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SavePartAsync(farmId,id,b); return NoContent(); }
        [HttpDelete("parts/{id:int}")] public async Task<ActionResult> DeletePart(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeletePartAsync(farmId,id); return NoContent(); }
        [HttpGet("dashboard")] public async Task<ActionResult> Dashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> Report(string farmId,[FromQuery] DateTime? from,[FromQuery] DateTime? to) { var g=await Guard(farmId); if(g is not null) return g; var z=(to??(await this.CompanyTodayAsync(farmId))).Date; return Json(await _svc.GetReportAsync(farmId,(from??z.AddDays(-30)).Date,z)); }
    }
}
