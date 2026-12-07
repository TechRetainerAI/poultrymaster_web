using PoultryFarmAPIWeb.Helpers;
using System.Text.Json; using Microsoft.AspNetCore.Mvc; using PoultryFarmAPIWeb.Business; using PoultryFarmAPIWeb.Filters;
namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/freelancer"), RequireCompanyType("Generic")]
    public class GenericFreelancerController : ControllerBase
    {
        private readonly IGenericFreelancerService _svc; private readonly IGenericCompanyService _co;
        public GenericFreelancerController(IGenericFreelancerService s, IGenericCompanyService c) { _svc=s; _co=c; }
        private string? Caller() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string j) => Content(j,"application/json");
        private Task<ActionResult?> Guard(string f) => GenericFarmGuard.EnsureAsync(_co,f,this);

        [HttpGet("projects")] public async Task<ActionResult> GetProjects(string farmId) => await Guard(farmId) ?? Json(await _svc.GetProjectsAsync(farmId));
        [HttpPost("projects")] public async Task<ActionResult> CreateProject(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveProjectAsync(farmId,null,b,Caller())}); }
        [HttpPut("projects/{id:int}")] public async Task<ActionResult> UpdateProject(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveProjectAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("projects/{id:int}")] public async Task<ActionResult> DeleteProject(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteProjectAsync(farmId,id); return NoContent(); }
        [HttpGet("timelog")] public async Task<ActionResult> GetTimelogs(string farmId,[FromQuery] int? projectId) => await Guard(farmId) ?? Json(await _svc.GetTimelogsAsync(farmId,projectId));
        [HttpPost("timelog")] public async Task<ActionResult> CreateTimelog(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveTimelogAsync(farmId,null,b)}); }
        [HttpPut("timelog/{id:int}")] public async Task<ActionResult> UpdateTimelog(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveTimelogAsync(farmId,id,b); return NoContent(); }
        [HttpDelete("timelog/{id:int}")] public async Task<ActionResult> DeleteTimelog(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteTimelogAsync(farmId,id); return NoContent(); }
        [HttpGet("milestones")] public async Task<ActionResult> GetMilestones(string farmId,[FromQuery] int? projectId) => await Guard(farmId) ?? Json(await _svc.GetMilestonesAsync(farmId,projectId));
        [HttpPost("milestones")] public async Task<ActionResult> CreateMilestone(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveMilestoneAsync(farmId,null,b)}); }
        [HttpPut("milestones/{id:int}")] public async Task<ActionResult> UpdateMilestone(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveMilestoneAsync(farmId,id,b); return NoContent(); }
        [HttpDelete("milestones/{id:int}")] public async Task<ActionResult> DeleteMilestone(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteMilestoneAsync(farmId,id); return NoContent(); }
        [HttpGet("dashboard")] public async Task<ActionResult> Dashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> Report(string farmId,[FromQuery] DateTime? from,[FromQuery] DateTime? to) { var g=await Guard(farmId); if(g is not null) return g; var z=(to??(await this.CompanyTodayAsync(farmId))).Date; return Json(await _svc.GetReportAsync(farmId,(from??z.AddDays(-30)).Date,z)); }
    }
}
