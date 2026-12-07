using PoultryFarmAPIWeb.Helpers;
using System.Text.Json; using Microsoft.AspNetCore.Mvc; using PoultryFarmAPIWeb.Business; using PoultryFarmAPIWeb.Filters;
namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/laundry"), RequireCompanyType("Generic")]
    public class GenericLaundryController : ControllerBase
    {
        private readonly IGenericLaundryService _svc; private readonly IGenericCompanyService _co;
        public GenericLaundryController(IGenericLaundryService s, IGenericCompanyService c) { _svc=s; _co=c; }
        private string? Caller() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string j) => Content(j,"application/json");
        private Task<ActionResult?> Guard(string f) => GenericFarmGuard.EnsureAsync(_co,f,this);

        [HttpGet("tickets")] public async Task<ActionResult> GetTickets(string farmId) => await Guard(farmId) ?? Json(await _svc.GetTicketsAsync(farmId));
        [HttpPost("tickets")] public async Task<ActionResult> CreateTicket(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveTicketAsync(farmId,null,b,Caller())}); }
        [HttpPut("tickets/{id:int}")] public async Task<ActionResult> UpdateTicket(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveTicketAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("tickets/{id:int}")] public async Task<ActionResult> DeleteTicket(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteTicketAsync(farmId,id); return NoContent(); }
        [HttpGet("pricing")] public async Task<ActionResult> GetPricing(string farmId) => await Guard(farmId) ?? Json(await _svc.GetPricingAsync(farmId));
        [HttpPost("pricing")] public async Task<ActionResult> CreatePricing(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SavePricingAsync(farmId,null,b,Caller())}); }
        [HttpPut("pricing/{id:int}")] public async Task<ActionResult> UpdatePricing(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SavePricingAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("pricing/{id:int}")] public async Task<ActionResult> DeletePricing(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeletePricingAsync(farmId,id); return NoContent(); }
        [HttpGet("dashboard")] public async Task<ActionResult> Dashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> Report(string farmId,[FromQuery] DateTime? from,[FromQuery] DateTime? to) { var g=await Guard(farmId); if(g is not null) return g; var z=(to??(await this.CompanyTodayAsync(farmId))).Date; return Json(await _svc.GetReportAsync(farmId,(from??z.AddDays(-30)).Date,z)); }
    }
}
