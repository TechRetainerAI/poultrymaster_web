using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>
    /// Business Office → Access Management → Security → Login Alerts (migration 639).
    ///
    /// Every call names the active company (farmId); the organisation is that
    /// company's owner, so nobody can read or change another organisation's
    /// settings by passing its id. Reading needs office.login-activity.view,
    /// changing needs office.login-alerts.edit; the owner may always do both.
    /// </summary>
    [ApiController]
    [Route("api/[controller]")]
    public class LoginAlertsController : ControllerBase
    {
        private readonly ILoginAlertsService _service;
        private readonly IAuditLogService _audit;
        private readonly IIamService _iam;
        private readonly ILogger<LoginAlertsController> _logger;

        public LoginAlertsController(ILoginAlertsService service, IAuditLogService audit, IIamService iam, ILogger<LoginAlertsController> logger)
        {
            _service = service;
            _audit = audit;
            _iam = iam;
            _logger = logger;
        }

        private async Task<(string? CallerId, string? Org, ActionResult? Refusal)> AuthorizeAsync(string? farmId, string permission)
        {
            var callerId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrWhiteSpace(callerId))
                return (null, null, Unauthorized(new { message = "Sign in first." }));
            // Business Office with no company open: an owner manages their own
            // organisation. Staff fall back to the company on their token, so
            // the normal permission check still applies to them.
            if (string.IsNullOrWhiteSpace(farmId))
            {
                if (string.Equals(User.FindFirst("IsStaff")?.Value, "false", StringComparison.OrdinalIgnoreCase))
                    return (callerId, callerId, null);
                farmId = User.FindFirst("FarmId")?.Value;
                if (string.IsNullOrWhiteSpace(farmId))
                    return (callerId, null, BadRequest(new { message = "Open a company first." }));
            }
            var org = await _audit.GetOrgOwnerAsync(farmId);
            if (org is null)
                return (callerId, null, NotFound(new { message = "Company not found." }));
            if (org != callerId && !await _iam.HasPermissionAsync(callerId, farmId, permission))
                return (callerId, org, StatusCode(StatusCodes.Status403Forbidden,
                    new { message = "Only the owner or someone with Manage Login Alerts can do this." }));
            return (callerId, org, null);
        }

        [HttpGet]
        public async Task<ActionResult<LoginAlertSettingsModel>> Get([FromQuery] string? farmId)
        {
            try
            {
                var (caller, org, refusal) = await AuthorizeAsync(farmId, AuditLogsController.LoginActivityPermission);
                if (refusal is not null) return refusal;
                var model = await _service.GetAsync(org!);
                // Whether this person may change them (the same check Save makes).
                var scope = string.IsNullOrWhiteSpace(farmId) ? User.FindFirst("FarmId")?.Value : farmId;
                model.CanManage = caller == org
                    || (!string.IsNullOrWhiteSpace(scope) && await _iam.HasPermissionAsync(caller!, scope, AuditLogsController.LoginAlertsEditPermission));
                return Ok(model);
            }
            catch (PostgresException ex) { return Sql(ex, "read login alert settings"); }
        }

        [HttpPut]
        public async Task<ActionResult> Save([FromQuery] string? farmId, [FromBody] LoginAlertSettingsSaveRequest request)
        {
            try
            {
                var (caller, org, refusal) = await AuthorizeAsync(farmId, AuditLogsController.LoginAlertsEditPermission);
                if (refusal is not null) return refusal;
                await _service.SaveAsync(org!, caller!, request);
                _logger.LogInformation("Login alerts: {Caller} saved settings for organisation {Org} (enabled={Enabled}).", caller, org, request.Enabled);
                return Ok(new { saved = true });
            }
            catch (PostgresException ex) { return Sql(ex, "save login alert settings"); }
        }

        [HttpPost("recipients")]
        public async Task<ActionResult> AddRecipient([FromQuery] string? farmId, [FromBody] LoginAlertRecipientAddRequest request)
        {
            try
            {
                var (caller, org, refusal) = await AuthorizeAsync(farmId, AuditLogsController.LoginAlertsEditPermission);
                if (refusal is not null) return refusal;
                var id = await _service.AddRecipientAsync(org!, caller!, request?.Email ?? "");
                return Ok(new { id, pending = true });
            }
            catch (PostgresException ex) { return Sql(ex, "add a login alert recipient"); }
        }

        [HttpDelete("recipients/{id:long}")]
        public async Task<ActionResult> RemoveRecipient([FromQuery] string? farmId, long id)
        {
            try
            {
                var (caller, org, refusal) = await AuthorizeAsync(farmId, AuditLogsController.LoginAlertsEditPermission);
                if (refusal is not null) return refusal;
                await _service.RemoveRecipientAsync(org!, caller!, id);
                return Ok(new { removed = true });
            }
            catch (PostgresException ex) { return Sql(ex, "remove a login alert recipient"); }
        }

        [HttpPost("recipients/{id:long}/resend")]
        public async Task<ActionResult> Resend([FromQuery] string? farmId, long id)
        {
            try
            {
                var (caller, org, refusal) = await AuthorizeAsync(farmId, AuditLogsController.LoginAlertsEditPermission);
                if (refusal is not null) return refusal;
                await _service.ResendVerificationAsync(org!, caller!, id);
                return Ok(new { queued = true });
            }
            catch (PostgresException ex) { return Sql(ex, "resend a confirmation email"); }
        }

        private ActionResult Sql(PostgresException ex, string what)
        {
            if (ex.SqlState == "P0001")
                return BadRequest(new { message = ex.MessageText });
            if (ex.SqlState is "42883" or "42P01")
                return StatusCode(StatusCodes.Status503ServiceUnavailable,
                    new { message = "Login alerts are not set up on this server yet (migration 639)." });
            _logger.LogError(ex, "Login alerts: could not {What}", what);
            return StatusCode(500, new { message = $"Could not {what}." });
        }
    }
}
