// Generic Employee Management, phases 1 and 3 (migrations 757, 759).
//   settings  read by every member, changed by the owner / an admin only
//   me        a person's own sessions and daily report: open to every member, always about the login that asks
//   team      everybody's sessions: the Attendance permission; the final reports: see TeamReports
// The app-wide permission check only LOGS refused reads (Iam:Enforced = false), so this controller checks them itself:
// who does not belong to the company reads nothing, and the team needs the Attendance right.
// A broken rule in the database (SQLSTATE P0001) comes back as 400 { message }. No location is ever asked for or stored.

using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>EndedAt is company time without a zone ("2026-12-30T17:30"); empty = now.</summary>
    public class GenericWorkEndRequest { public string? EndedAt { get; set; } }

    [Authorize]
    [ApiController]
    [Route("api/generic-company/{farmId}/work")]
    [RequireCompanyType("Generic")]
    public class GenericWorkController : ControllerBase
    {
        private readonly IGenericWorkService _svc;
        private readonly IGenericCompanyService _companies;
        private readonly IIamService _iam;

        public GenericWorkController(IGenericWorkService svc, IGenericCompanyService companies, IIamService iam)
        {
            _svc = svc;
            _companies = companies;
            _iam = iam;
        }

        private string? UserId() => User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private string? By() =>
            User?.FindFirst(ClaimTypes.Name)?.Value
            ?? User?.FindFirst("name")?.Value
            ?? User?.FindFirst(ClaimTypes.Email)?.Value
            ?? UserId();

        private ObjectResult Refuse(string message) => StatusCode(StatusCodes.Status403Forbidden, new { message });

        private async Task<ActionResult> Run(string farmId, Func<Task<ActionResult>> action, bool team = false)
        {
            var g = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (g is not null) return g;
            var userId = UserId() ?? "";
            if (await _iam.GetMembershipAsync(userId, farmId) is not ("owner" or "active")) return Refuse("You do not have access to this company.");
            if (team && !await _iam.HasPermissionAsync(userId, farmId, "generic.attendance.view")) return Refuse("You need the Attendance permission to see the team.");
            try { return await action(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
            // 23505: two "Start" clicks at the very same moment.
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return BadRequest(new { message = "You already have a session running. End it first." });
            }
            catch (PostgresException ex) when (ex.SqlState is "22P02" or "22007" or "22008" or "22003" or "23514")
            {
                return BadRequest(new { message = "One of the values is not valid. Check the form and try again." });
            }
        }

        private Task<ActionResult> Read(string farmId, Func<Task<string>> get, bool team = false) =>
            Run(farmId, async () => Content(await get(), "application/json"), team);

        private Task<ActionResult> Do(string farmId, Func<Task> action) =>
            Run(farmId, async () => { await action(); return NoContent(); });

        [HttpGet("settings")]
        public Task<ActionResult> GetSettings(string farmId) => Read(farmId, () => _svc.GetSettingsAsync(farmId));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveSettings(string farmId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SaveSettingsAsync(farmId, body, By()));

        [HttpGet("me")]
        public Task<ActionResult> MyDay(string farmId) => Read(farmId, () => _svc.MyDayAsync(farmId, UserId()));

        [HttpPost("me/start")]
        public Task<ActionResult> Start(string farmId) => Run(farmId, async () => Ok(new { id = await _svc.StartAsync(farmId, UserId()) }));

        [HttpPost("me/end")]
        public Task<ActionResult> End(string farmId, [FromBody] GenericWorkEndRequest r) => Do(farmId, () => _svc.EndAsync(farmId, UserId(), r.EndedAt, By()));

        [HttpGet("team")]
        public Task<ActionResult> Team(string farmId, [FromQuery] DateOnly day) => Read(farmId, () => _svc.TeamAsync(farmId, day), team: true);

        [HttpPut("team/{id:int}/end")]
        public Task<ActionResult> FixEnd(string farmId, int id, [FromBody] GenericWorkEndRequest r) => Do(farmId, () => _svc.FixEndAsync(farmId, id, r.EndedAt, By()));

        /// <summary>No day = the day this person is working on.</summary>
        [HttpGet("me/report")]
        public Task<ActionResult> MyReport(string farmId, [FromQuery] DateOnly? day) => Read(farmId, () => _svc.MyReportAsync(farmId, UserId(), day));

        [HttpPut("me/report")]
        public Task<ActionResult> SendReport(string farmId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SendReportAsync(farmId, UserId(), body));

        /// <summary>761: the owner and admins read everybody's final report, a team lead their people, others only their own.</summary>
        [HttpGet("team/reports")]
        public Task<ActionResult> TeamReports(string farmId, [FromQuery] DateOnly day) => Read(farmId, async () =>
            await _svc.ReportsSeenAsync(farmId, UserId(), UserId() is { Length: > 0 } id && await SetupAdminOnlyAttribute.IsSetupAdminAsync(HttpContext, id), day));
    }
}
