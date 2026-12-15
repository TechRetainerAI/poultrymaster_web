// Generic Auto repair garage (migration 616): the job card workshop for cars and motorbikes.
// Vehicle register, job cards moving CheckedIn -> ... -> Delivered with who/when history,
// estimate lines (labour, parts, owner's parts, outside work), extra-work approval,
// deposits / payments, the bill (one Generic sale) and the reports.
// Used by Generic companies whose industry template is "AutoRepair"; the web shows the
// pages only to those companies. The basic Auto repair pages (562) are not touched.
//
// A broken business rule in the database (RAISE EXCEPTION, SQLSTATE P0001) comes back as
// 400 { message } with the database's own plain sentence ("Take the payment first...").
// Settings are saved by the owner / an admin only.

using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class GenericGarageMoveRequest
    {
        public string Status { get; set; } = "";
        public string? Note { get; set; }
    }

    public class GenericGarageNoteRequest
    {
        public string? Note { get; set; }
    }

    public class GenericGaragePayRequest
    {
        public decimal Amount { get; set; }
        public string? Method { get; set; }
        public DateTime? Date { get; set; }
        public int? CashAccountId { get; set; }
        public string? Reference { get; set; }
    }

    public class GenericGarageDoneRequest
    {
        public bool Done { get; set; }
    }

    [Authorize]
    [ApiController]
    [Route("api/generic-company/{farmId}/garage")]
    [RequireCompanyType("Generic")]
    public class GenericGarageController : ControllerBase
    {
        private readonly IGenericGarageService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericGarageController(IGenericGarageService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        /// <summary>Who did it, as shown in the job history: the person's name, else their id.</summary>
        private string? By() =>
            User?.FindFirst(ClaimTypes.Name)?.Value
            ?? User?.FindFirst("name")?.Value
            ?? User?.FindFirst(ClaimTypes.Email)?.Value
            ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private ContentResult Json(string json) => Content(json, "application/json");

        /// <summary>Company check, then the action; a database rule message becomes a 400.</summary>
        private async Task<ActionResult> Run(string farmId, Func<Task<ActionResult>> action)
        {
            var g = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (g is not null) return g;
            try { return await action(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // ---- Settings & setup ----------------------------------------------
        [HttpGet("settings")]
        public Task<ActionResult> GetSettings(string farmId) =>
            Run(farmId, async () => Json(await _svc.GetSettingsAsync(farmId)));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveSettings(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.SaveSettingsAsync(farmId, body, By()); return NoContent(); });

        [HttpPost("setup")]
        public Task<ActionResult> Setup(string farmId) =>
            Run(farmId, async () => Json(await _svc.SetupAsync(farmId)));

        // ---- Vehicles ---------------------------------------------------------
        [HttpGet("vehicles")]
        public Task<ActionResult> Vehicles(string farmId) =>
            Run(farmId, async () => Json(await _svc.ListVehiclesAsync(farmId)));

        [HttpGet("vehicles/{id:int}")]
        public Task<ActionResult> Vehicle(string farmId, int id) =>
            Run(farmId, async () =>
            {
                var json = await _svc.GetVehicleAsync(farmId, id);
                return json == "null" ? NotFound(new { message = "Vehicle not found." }) : Json(json);
            });

        [HttpPost("vehicles")]
        public Task<ActionResult> SaveVehicle(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { vehicleId = await _svc.SaveVehicleAsync(farmId, body, By()) }));

        [HttpDelete("vehicles/{id:int}")]
        public Task<ActionResult> DeleteVehicle(string farmId, int id) =>
            Run(farmId, async () => { await _svc.DeleteVehicleAsync(farmId, id); return NoContent(); });

        // ---- Job cards ----------------------------------------------------------
        [HttpGet("jobs")]
        public Task<ActionResult> Jobs(string farmId, [FromQuery] bool openOnly = false) =>
            Run(farmId, async () => Json(await _svc.ListJobsAsync(farmId, openOnly)));

        [HttpGet("jobs/{id:int}")]
        public Task<ActionResult> Job(string farmId, int id) =>
            Run(farmId, async () =>
            {
                var json = await _svc.GetJobAsync(farmId, id);
                return json == "null" ? NotFound(new { message = "Job card not found." }) : Json(json);
            });

        [HttpPost("jobs")]
        public Task<ActionResult> CreateJob(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { jobId = await _svc.CreateJobAsync(farmId, body, By()) }));

        [HttpPut("jobs/{id:int}")]
        public Task<ActionResult> UpdateJob(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.UpdateJobAsync(farmId, id, body, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/move")]
        public Task<ActionResult> Move(string farmId, int id, [FromBody] GenericGarageMoveRequest r) =>
            Run(farmId, async () => { await _svc.MoveJobAsync(farmId, id, r.Status, r.Note, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/approve-extras")]
        public Task<ActionResult> ApproveExtras(string farmId, int id, [FromBody] GenericGarageNoteRequest r) =>
            Run(farmId, async () => { await _svc.ApproveExtrasAsync(farmId, id, r.Note, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/bill")]
        public Task<ActionResult> Bill(string farmId, int id) =>
            Run(farmId, async () => Json(await _svc.BillJobAsync(farmId, id, By())));

        [HttpPost("jobs/{id:int}/pay")]
        public Task<ActionResult> Pay(string farmId, int id, [FromBody] GenericGaragePayRequest r) =>
            Run(farmId, async () => Ok(new
            {
                paymentId = await _svc.PayJobAsync(farmId, id, r.Amount, r.Method, r.Date, r.CashAccountId, r.Reference, By())
            }));

        [HttpPost("jobs/{id:int}/deliver")]
        public Task<ActionResult> Deliver(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.DeliverJobAsync(farmId, id, body, By()); return NoContent(); });

        // ---- Lines --------------------------------------------------------------
        [HttpPost("jobs/{id:int}/lines")]
        public Task<ActionResult> SaveLine(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { lineId = await _svc.SaveLineAsync(farmId, id, body, By()) }));

        [HttpDelete("jobs/{id:int}/lines/{lineId:int}")]
        public Task<ActionResult> DeleteLine(string farmId, int id, int lineId) =>
            Run(farmId, async () => { await _svc.DeleteLineAsync(farmId, id, lineId, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/lines/{lineId:int}/done")]
        public Task<ActionResult> LineDone(string farmId, int id, int lineId, [FromBody] GenericGarageDoneRequest r) =>
            Run(farmId, async () => { await _svc.SetLineDoneAsync(farmId, id, lineId, r.Done); return NoContent(); });

        // ---- Reports ------------------------------------------------------------
        [HttpGet("reports")]
        public Task<ActionResult> Reports(string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to) =>
            Run(farmId, async () =>
            {
                if (to < from) return BadRequest(new { message = "The end date is before the start date." });
                return Json(await _svc.ReportsAsync(farmId, from, to));
            });
    }
}
