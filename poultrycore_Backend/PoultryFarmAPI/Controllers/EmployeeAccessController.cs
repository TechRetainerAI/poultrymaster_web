using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>
    /// Employees → Account &amp; Access: suspend, reactivate, terminate, rehire,
    /// employment periods and security history (migrations 636-638).
    ///
    /// Under api/Iam so the proxy routes it here and IamPermissionMap treats it
    /// like the rest of IAM: authorization is decided by the SQL functions, which
    /// raise 42501 for "not allowed" and P0001 for a rule the person can fix.
    /// </summary>
    [ApiController]
    [Route("api/Iam/employees")]
    [Authorize]
    public class EmployeeAccessController : ControllerBase
    {
        private readonly IEmployeeAccessService _access;
        private readonly IIamService _iam;
        private readonly IReadOnlyAccessService _readOnly;
        private readonly ILogger<EmployeeAccessController> _logger;

        public EmployeeAccessController(IEmployeeAccessService access, IIamService iam, IReadOnlyAccessService readOnly,
            ILogger<EmployeeAccessController> logger)
        {
            _access = access;
            _iam = iam;
            _readOnly = readOnly;
            _logger = logger;
        }

        private string? CallerId => User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        /// <summary>Status of every employee at each company of the caller's organisation they can see.</summary>
        [HttpGet("statuses")]
        public Task<ActionResult> Statuses() => Run(async caller => Ok(await _access.GetStatusesAsync(caller)));

        /// <summary>Employment periods, open obligations at one company, and security history for one person.</summary>
        [HttpGet("{userId}/account")]
        public Task<ActionResult> Account(string userId, [FromQuery] string? farmId) => Run(async caller =>
        {
            var periods = await _access.GetPeriodsAsync(caller, userId);
            var outstanding = string.IsNullOrWhiteSpace(farmId) || !await MaySee(caller, farmId)
                ? new List<OutstandingRow>()
                : await _access.GetOutstandingAsync(userId, farmId);
            var mayHistory = await Holds(caller, farmId, "office.employee-security.view")
                             || await Holds(caller, farmId, "office.access.view")
                             || await Holds(caller, farmId, "office.employee-status.edit");
            var history = mayHistory ? await _access.GetHistoryAsync(caller, userId, 200) : new List<SecurityEventRow>();
            return Ok(new { periods, outstanding, history, historyVisible = mayHistory });
        });

        [HttpPost("{userId}/suspend")]
        public Task<ActionResult> Suspend(string userId, [FromBody] SuspendRequest req) => Run(async caller =>
        {
            if (string.IsNullOrWhiteSpace(req?.FarmId)) return BadRequest(new { message = "Choose the company." });
            var result = await _access.SuspendAsync(caller, userId, req.FarmId, req.StartsAt, req.Until, Clean(req.Reason));
            _logger.LogInformation("Employment: {Caller} suspended {User} at {Farm}.", caller, userId, req.FarmId);
            return Ok(result);
        });

        [HttpPost("{userId}/reactivate")]
        public Task<ActionResult> Reactivate(string userId, [FromBody] ReactivateRequest req) => Run(async caller =>
        {
            if (string.IsNullOrWhiteSpace(req?.FarmId)) return BadRequest(new { message = "Choose the company." });
            var result = await _access.ReactivateAsync(caller, userId, req.FarmId, Clean(req.Reason));
            _logger.LogInformation("Employment: {Caller} reactivated {User} at {Farm}.", caller, userId, req.FarmId);
            return Ok(result);
        });

        [HttpPost("{userId}/terminate")]
        public Task<ActionResult> Terminate(string userId, [FromBody] TerminateRequest req) => Run(async caller =>
        {
            if (string.IsNullOrWhiteSpace(req?.FarmId)) return BadRequest(new { message = "Choose the company." });
            if (req.EffectiveAt is null) return BadRequest(new { message = "Choose the date the employment ends." });
            var result = await _access.TerminateAsync(caller, userId, req.FarmId, req.EffectiveAt.Value,
                req.RevokeAccessNow, Clean(req.Reason), Clean(req.Notes));
            _logger.LogInformation("Employment: {Caller} terminated {User} at {Farm}.", caller, userId, req.FarmId);
            return Ok(result);
        });

        [HttpPost("{userId}/rehire")]
        public Task<ActionResult> Rehire(string userId, [FromBody] RehireRequest req) => Run(async caller =>
        {
            if (string.IsNullOrWhiteSpace(req?.FarmId)) return BadRequest(new { message = "Choose the company." });
            var result = await _access.RehireAsync(caller, userId, req.FarmId, req.StartedOn, Clean(req.Notes));
            _logger.LogInformation("Employment: {Caller} rehired {User} at {Farm}.", caller, userId, req.FarmId);
            return Ok(result);
        });

        /// <summary>
        /// Sign this employee out everywhere. Needs Suspend or Terminate Employee
        /// (or Manage Access) at a company they work at, and never the owner.
        /// </summary>
        [HttpPost("{userId}/revoke-sessions")]
        public Task<ActionResult> RevokeSessions(string userId, [FromBody] ReactivateRequest req) => Run(async caller =>
        {
            if (string.IsNullOrWhiteSpace(req?.FarmId)) return BadRequest(new { message = "Choose the company." });
            if (userId == caller) return BadRequest(new { message = "Use Sign out on your own account instead." });
            var target = await _iam.GetMembershipAsync(userId, req.FarmId);
            if (target is null) return BadRequest(new { message = "This person is not a member of this company." });
            if (target == "owner")
                return StatusCode(StatusCodes.Status403Forbidden, new { code = "forbidden", message = "The company owner's sessions can only be ended by the owner." });
            if (!await Holds(caller, req.FarmId, "office.employee-status.edit") && !await Holds(caller, req.FarmId, "office.access.edit"))
                return StatusCode(StatusCodes.Status403Forbidden, new { code = "forbidden", message = "You need Suspend or Terminate Employee to do this." });
            await _iam.RevokeAllSessionsAsync(userId, caller);
            _logger.LogInformation("Employment: {Caller} signed {User} out everywhere.", caller, userId);
            return Ok(new { message = "Signed out on every device." });
        });

        // ---- Read-only access (734_Enock) ---------------------------------

        /// <summary>The Read only switch of every employee at each company of the caller's organisation they can see.</summary>
        [HttpGet("read-only")]
        public Task<ActionResult> ReadOnlyStates() => Run(async caller => Ok(await _readOnly.GetStatesAsync(caller)));

        /// <summary>
        /// Switch read-only on or off for one employee at one company, or at
        /// every company of the organisation they belong to (AllCompanies).
        /// Who may is decided in SQL: the owner, or office.employee-access.edit.
        /// </summary>
        [HttpPost("{userId}/read-only")]
        public Task<ActionResult> SetReadOnly(string userId, [FromBody] ReadOnlyRequest req) => Run(async caller =>
        {
            if (req is null) return BadRequest(new { message = "Say whether read-only is on or off." });
            if (req.AllCompanies)
            {
                var rows = await _readOnly.SetAllAsync(caller, userId, req.ReadOnly, Clean(req.Reason));
                _logger.LogInformation("ReadOnly: {Caller} set {User} read-only={On} at all companies ({Count}).",
                    caller, userId, req.ReadOnly, rows.Count);
                return Ok(rows);
            }
            if (string.IsNullOrWhiteSpace(req.FarmId)) return BadRequest(new { message = "Choose the company." });
            var row = await _readOnly.SetAsync(caller, userId, req.FarmId.Trim(), req.ReadOnly, Clean(req.Reason));
            _logger.LogInformation("ReadOnly: {Caller} set {User} read-only={On} at {Farm}.", caller, userId, req.ReadOnly, row.FarmId);
            return Ok(row);
        });

        private async Task<bool> MaySee(string caller, string farmId) =>
            await _iam.GetMembershipAsync(caller, farmId) is "owner" or "active";

        private async Task<bool> Holds(string caller, string? farmId, string key)
        {
            var scope = string.IsNullOrWhiteSpace(farmId) ? User.FindFirst("FarmId")?.Value : farmId;
            return await _iam.HasPermissionAsync(caller, scope, key);
        }

        private static string? Clean(string? v) => string.IsNullOrWhiteSpace(v) ? null : v.Trim();

        private async Task<ActionResult> Run(Func<string, Task<ActionResult>> action)
        {
            var caller = CallerId;
            if (string.IsNullOrWhiteSpace(caller)) return Unauthorized(new { message = "No user id on the token." });
            try
            {
                return await action(caller);
            }
            catch (PostgresException ex) when (ex.SqlState == "42501")
            {
                return StatusCode(StatusCodes.Status403Forbidden, new { code = "forbidden", message = ex.MessageText });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return Conflict(new { code = "rule", message = ex.MessageText });
            }
            catch (PostgresException ex) when (EmployeeAccessService.IsMissingSchema(ex))
            {
                return StatusCode(StatusCodes.Status503ServiceUnavailable,
                    new { code = "unavailable", message = "This needs database update 628. Please contact support." });
            }
        }

        public sealed class SuspendRequest
        {
            public string FarmId { get; set; } = "";
            public DateTime? StartsAt { get; set; }
            public DateTime? Until { get; set; }
            public string? Reason { get; set; }
        }

        public sealed class ReactivateRequest
        {
            public string FarmId { get; set; } = "";
            public string? Reason { get; set; }
        }

        public sealed class TerminateRequest
        {
            public string FarmId { get; set; } = "";
            public DateTime? EffectiveAt { get; set; }
            public bool RevokeAccessNow { get; set; }
            public string? Reason { get; set; }
            public string? Notes { get; set; }
        }

        public sealed class ReadOnlyRequest
        {
            public string? FarmId { get; set; }
            public bool ReadOnly { get; set; }
            /// <summary>Every company of the organisation the person belongs to; FarmId is then ignored.</summary>
            public bool AllCompanies { get; set; }
            public string? Reason { get; set; }
        }

        public sealed class RehireRequest
        {
            public string FarmId { get; set; } = "";
            public DateTime? StartedOn { get; set; }
            public string? Notes { get; set; }
        }
    }
}
