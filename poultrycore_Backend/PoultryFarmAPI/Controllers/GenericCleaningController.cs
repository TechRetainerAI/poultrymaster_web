// Generic Cleaning service (migration 678): bookings and jobs for cleaning companies.
// Clients' places (sites), the service menu's checklists, bookings (one-off or repeating,
// optionally under a Service Contract), crew, checklist, supplies used, deposits / payments,
// finishing the job (one Generic sale + one Internal Use record) and the reports.
// Used by Generic companies whose industry template is "CleaningService"; the web shows the
// pages only to those companies.
//
// A broken business rule in the database (RAISE EXCEPTION, SQLSTATE P0001) comes back as
// 400 { message } with the database's own plain sentence. Settings are saved by the owner / an admin only.

using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class GenericCleaningNoteRequest
    {
        public string? Note { get; set; }
    }

    public class GenericCleaningPayRequest
    {
        public decimal Amount { get; set; }
        public string? Method { get; set; }
        public DateTime? Date { get; set; }
        public int? CashAccountId { get; set; }
        public string? Reference { get; set; }
    }

    public class GenericCleaningTaskRequest
    {
        public string? Task { get; set; }
    }

    public class GenericCleaningDoneRequest
    {
        public bool Done { get; set; }
    }

    public class GenericCleaningSupplyRequest
    {
        public int ProductId { get; set; }
        public decimal Quantity { get; set; }
    }

    [Authorize]
    [ApiController]
    [Route("api/generic-company/{farmId}/cleaning")]
    [RequireCompanyType("Generic")]
    public class GenericCleaningController : ControllerBase
    {
        private readonly IGenericCleaningService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericCleaningController(IGenericCleaningService svc, IGenericCompanyService companies)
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

        // ---- Settings & service menu -----------------------------------------
        [HttpGet("settings")]
        public Task<ActionResult> GetSettings(string farmId) =>
            Run(farmId, async () => Json(await _svc.GetSettingsAsync(farmId)));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveSettings(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.SaveSettingsAsync(farmId, body, By()); return NoContent(); });

        [HttpGet("services")]
        public Task<ActionResult> Services(string farmId) =>
            Run(farmId, async () => Json(await _svc.GetServicesAsync(farmId)));

        [HttpPut("services/{serviceId:int}/tasks")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveTasks(string farmId, int serviceId, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.SaveTasksAsync(farmId, serviceId, body); return NoContent(); });

        // ---- Sites ----------------------------------------------------------------
        [HttpGet("sites")]
        public Task<ActionResult> Sites(string farmId) =>
            Run(farmId, async () => Json(await _svc.ListSitesAsync(farmId)));

        [HttpPost("sites")]
        public Task<ActionResult> SaveSite(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { siteId = await _svc.SaveSiteAsync(farmId, body, By()) }));

        [HttpDelete("sites/{id:int}")]
        public Task<ActionResult> DeleteSite(string farmId, int id) =>
            Run(farmId, async () => { await _svc.DeleteSiteAsync(farmId, id); return NoContent(); });

        // ---- Jobs -----------------------------------------------------------------
        [HttpGet("jobs")]
        public Task<ActionResult> Jobs(string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to) =>
            Run(farmId, async () =>
            {
                if (to < from) return BadRequest(new { message = "The end date is before the start date." });
                return Json(await _svc.ListJobsAsync(farmId, from, to));
            });

        [HttpGet("crew-day")]
        public Task<ActionResult> CrewDay(string farmId, [FromQuery] DateTime date) =>
            Run(farmId, async () => Json(await _svc.CrewDayAsync(farmId, date)));

        [HttpGet("jobs/{id:int}")]
        public Task<ActionResult> Job(string farmId, int id) =>
            Run(farmId, async () =>
            {
                var json = await _svc.GetJobAsync(farmId, id);
                return json == "null" ? NotFound(new { message = "Job not found." }) : Json(json);
            });

        [HttpPost("jobs")]
        public Task<ActionResult> CreateJob(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { jobId = await _svc.CreateJobAsync(farmId, body, By()) }));

        [HttpPut("jobs/{id:int}")]
        public Task<ActionResult> UpdateJob(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.UpdateJobAsync(farmId, id, body, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/start")]
        public Task<ActionResult> Start(string farmId, int id) =>
            Run(farmId, async () => { await _svc.StartJobAsync(farmId, id, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/cancel")]
        public Task<ActionResult> Cancel(string farmId, int id, [FromBody] GenericCleaningNoteRequest r) =>
            Run(farmId, async () => { await _svc.CancelJobAsync(farmId, id, r.Note, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/complete")]
        public Task<ActionResult> Complete(string farmId, int id, [FromBody] GenericCleaningNoteRequest r) =>
            Run(farmId, async () => Json(await _svc.CompleteJobAsync(farmId, id, r.Note, By())));

        [HttpPost("jobs/{id:int}/pay")]
        public Task<ActionResult> Pay(string farmId, int id, [FromBody] GenericCleaningPayRequest r) =>
            Run(farmId, async () => Ok(new
            {
                paymentId = await _svc.PayJobAsync(farmId, id, r.Amount, r.Method, r.Date, r.CashAccountId, r.Reference, By())
            }));

        // ---- Lines, checklist, supplies -------------------------------------------
        [HttpPost("jobs/{id:int}/lines")]
        public Task<ActionResult> AddLine(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { lineId = await _svc.AddLineAsync(farmId, id, body, By()) }));

        [HttpDelete("jobs/{id:int}/lines/{lineId:int}")]
        public Task<ActionResult> DeleteLine(string farmId, int id, int lineId) =>
            Run(farmId, async () => { await _svc.DeleteLineAsync(farmId, id, lineId, By()); return NoContent(); });

        [HttpPost("jobs/{id:int}/tasks")]
        public Task<ActionResult> AddTask(string farmId, int id, [FromBody] GenericCleaningTaskRequest r) =>
            Run(farmId, async () => Ok(new { taskId = await _svc.AddTaskAsync(farmId, id, r.Task) }));

        [HttpPost("jobs/{id:int}/tasks/{taskId:int}/done")]
        public Task<ActionResult> TaskDone(string farmId, int id, int taskId, [FromBody] GenericCleaningDoneRequest r) =>
            Run(farmId, async () => { await _svc.SetTaskDoneAsync(farmId, id, taskId, r.Done, By()); return NoContent(); });

        [HttpDelete("jobs/{id:int}/tasks/{taskId:int}")]
        public Task<ActionResult> DeleteTask(string farmId, int id, int taskId) =>
            Run(farmId, async () => { await _svc.DeleteTaskAsync(farmId, id, taskId); return NoContent(); });

        [HttpPost("jobs/{id:int}/supplies")]
        public Task<ActionResult> SaveSupply(string farmId, int id, [FromBody] GenericCleaningSupplyRequest r) =>
            Run(farmId, async () => { await _svc.SaveSupplyAsync(farmId, id, r.ProductId, r.Quantity, By()); return NoContent(); });

        [HttpDelete("jobs/{id:int}/supplies/{supplyId:int}")]
        public Task<ActionResult> DeleteSupply(string farmId, int id, int supplyId) =>
            Run(farmId, async () => { await _svc.DeleteSupplyAsync(farmId, id, supplyId); return NoContent(); });

        // ---- Reports ----------------------------------------------------------------
        [HttpGet("reports")]
        public Task<ActionResult> Reports(string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to) =>
            Run(farmId, async () =>
            {
                if (to < from) return BadRequest(new { message = "The end date is before the start date." });
                return Json(await _svc.ReportsAsync(farmId, from, to));
            });
    }
}
