using PoultryFarmAPIWeb.Helpers;
// Generic Barbershop (migration 561): services, appointments, walk-ins, dashboard & reports.
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/barbershop"), RequireCompanyType("Generic")]
    public class GenericBarbershopController : ControllerBase
    {
        private readonly IGenericBarbershopService _svc;
        private readonly IGenericCompanyService _companies;
        public GenericBarbershopController(IGenericBarbershopService svc, IGenericCompanyService companies) { _svc = svc; _companies = companies; }
        private string? CallerId() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string json) => Content(json, "application/json");
        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        [HttpGet("services")] public async Task<ActionResult> GetServices(string farmId) => await Guard(farmId) ?? Json(await _svc.GetServicesAsync(farmId));
        [HttpPost("services")] public async Task<ActionResult> CreateService(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveServiceAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("services/{id:int}")] public async Task<ActionResult> UpdateService(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveServiceAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("services/{id:int}")] public async Task<ActionResult> DeleteService(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteServiceAsync(farmId, id); return NoContent(); }

        [HttpGet("appointments")] public async Task<ActionResult> GetAppointments(string farmId) => await Guard(farmId) ?? Json(await _svc.GetAppointmentsAsync(farmId));
        [HttpPost("appointments")] public async Task<ActionResult> CreateAppointment(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveAppointmentAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("appointments/{id:int}")] public async Task<ActionResult> UpdateAppointment(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveAppointmentAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("appointments/{id:int}")] public async Task<ActionResult> DeleteAppointment(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteAppointmentAsync(farmId, id); return NoContent(); }

        [HttpGet("walkins")] public async Task<ActionResult> GetWalkins(string farmId) => await Guard(farmId) ?? Json(await _svc.GetWalkinsAsync(farmId));
        [HttpPost("walkins")] public async Task<ActionResult> CreateWalkin(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveWalkinAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("walkins/{id:int}")] public async Task<ActionResult> UpdateWalkin(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveWalkinAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("walkins/{id:int}")] public async Task<ActionResult> DeleteWalkin(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteWalkinAsync(farmId, id); return NoContent(); }

        [HttpGet("dashboard")] public async Task<ActionResult> GetDashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        { var g = await Guard(farmId); if (g is not null) return g; var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date; var a = (from ?? z.AddDays(-30)).Date; return Json(await _svc.GetReportAsync(farmId, a, z)); }
    }
}
