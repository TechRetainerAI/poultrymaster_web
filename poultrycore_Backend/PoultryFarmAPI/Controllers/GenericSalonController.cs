using PoultryFarmAPIWeb.Helpers;
// Generic Salon (migration 561): treatments, appointments, stylists, dashboard & reports.
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/salon"), RequireCompanyType("Generic")]
    public class GenericSalonController : ControllerBase
    {
        private readonly IGenericSalonService _svc;
        private readonly IGenericCompanyService _companies;
        public GenericSalonController(IGenericSalonService svc, IGenericCompanyService companies) { _svc = svc; _companies = companies; }
        private string? CallerId() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string json) => Content(json, "application/json");
        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        [HttpGet("treatments")] public async Task<ActionResult> GetTreatments(string farmId) => await Guard(farmId) ?? Json(await _svc.GetTreatmentsAsync(farmId));
        [HttpPost("treatments")] public async Task<ActionResult> CreateTreatment(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveTreatmentAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("treatments/{id:int}")] public async Task<ActionResult> UpdateTreatment(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveTreatmentAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("treatments/{id:int}")] public async Task<ActionResult> DeleteTreatment(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteTreatmentAsync(farmId, id); return NoContent(); }

        [HttpGet("appointments")] public async Task<ActionResult> GetAppointments(string farmId) => await Guard(farmId) ?? Json(await _svc.GetAppointmentsAsync(farmId));
        [HttpPost("appointments")] public async Task<ActionResult> CreateAppointment(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveAppointmentAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("appointments/{id:int}")] public async Task<ActionResult> UpdateAppointment(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveAppointmentAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("appointments/{id:int}")] public async Task<ActionResult> DeleteAppointment(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteAppointmentAsync(farmId, id); return NoContent(); }

        [HttpGet("stylists")] public async Task<ActionResult> GetStylists(string farmId) => await Guard(farmId) ?? Json(await _svc.GetStylistsAsync(farmId));
        [HttpPost("stylists")] public async Task<ActionResult> CreateStylist(string farmId, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; return Ok(new { id = await _svc.SaveStylistAsync(farmId, null, body, CallerId()) }); }
        [HttpPut("stylists/{id:int}")] public async Task<ActionResult> UpdateStylist(string farmId, int id, [FromBody] JsonElement body) { var g = await Guard(farmId); if (g is not null) return g; await _svc.SaveStylistAsync(farmId, id, body, CallerId()); return NoContent(); }
        [HttpDelete("stylists/{id:int}")] public async Task<ActionResult> DeleteStylist(string farmId, int id) { var g = await Guard(farmId); if (g is not null) return g; await _svc.DeleteStylistAsync(farmId, id); return NoContent(); }

        [HttpGet("dashboard")] public async Task<ActionResult> GetDashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        { var g = await Guard(farmId); if (g is not null) return g; var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date; var a = (from ?? z.AddDays(-30)).Date; return Json(await _svc.GetReportAsync(farmId, a, z)); }
    }
}
