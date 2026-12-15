using System.Security.Claims;
using Npgsql;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/[controller]")]
    public class AuditLogsController : ControllerBase
    {
        private readonly IAuditLogService _service;
        private readonly IIamService _iam;
        private readonly ILogger<AuditLogsController> _logger;

        /// <summary>Who may see sign-ins, sign-outs and failed sign-ins (migration 640).</summary>
        public const string LoginActivityPermission = "office.login-activity.view";
        public const string LoginAlertsEditPermission = "office.login-alerts.edit";

        private static readonly HashSet<string> SecurityEventTypes = new(StringComparer.Ordinal)
        {
            "USER_LOGIN_SUCCESS", "USER_LOGIN_FAILURE", "USER_LOGOUT", "SESSION_EXPIRED",
            "SESSION_REVOKED", "COMPANY_ACCESS_STARTED", "LOGIN_ALERTS_CHANGED",
        };

        public AuditLogsController(IAuditLogService service, IIamService iam, ILogger<AuditLogsController> logger)
        {
            _service = service;
            _iam = iam;
            _logger = logger;
        }

        /// <summary>
        /// The organisation whose login activity the caller may see from this
        /// company, or null. The organisation owner always may; anyone else needs
        /// office.login-activity.view at this company (which also requires being
        /// an active member of it). Decided here, never by the browser.
        /// </summary>
        private async Task<string?> LoginActivityOrgForCallerAsync(string farmId)
        {
            var callerId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrWhiteSpace(callerId)) return null;
            var org = await _service.GetOrgOwnerAsync(farmId);
            if (org is null) return null;
            if (org == callerId) return org;
            return await _iam.HasPermissionAsync(callerId, farmId, LoginActivityPermission) ? org : null;
        }

        [HttpGet]
        public async Task<ActionResult<IEnumerable<AuditLogModel>>> GetAll(
            [FromQuery] string? userId,
            [FromQuery] string? farmId,
            [FromQuery] string? status,
            [FromQuery] DateTime? startDate,
            [FromQuery] DateTime? endDate,
            [FromQuery] string? eventType,
            [FromQuery] int page = 1,
            [FromQuery] int pageSize = 200)
        {
            // Require farmId to ensure farm-scoped filtering
            if (string.IsNullOrEmpty(farmId))
            {
                return BadRequest("FarmId is required to retrieve farm-scoped audit logs.");
            }
            if (eventType is not null && eventType is not ("activity" or "security") && !SecurityEventTypes.Contains(eventType))
                return BadRequest(new { message = "Unknown event type." });

            try
            {
                var org = await LoginActivityOrgForCallerAsync(farmId);
                if (org is null && eventType is not null && eventType != "activity")
                    return StatusCode(StatusCodes.Status403Forbidden, new { message = "You do not have permission to view login activity." });

                var logs = await _service.QueryAsync(new AuditLogQuery
                {
                    FarmId = farmId,
                    UserId = string.IsNullOrWhiteSpace(userId) ? null : userId,
                    Status = string.IsNullOrWhiteSpace(status) ? null : status,
                    StartUtc = startDate,
                    EndUtc = endDate,
                    EventType = eventType,
                    SecurityOrgOwnerId = org,
                    Page = Math.Max(1, page),
                    PageSize = pageSize,
                });
                return Ok(logs);
            }
            catch (PostgresException ex) when (ex.SqlState == "42703" && eventType is null or "activity")
            {
                // Migration 639 not applied and the columns could not be added at
                // runtime: the Activity Log keeps working exactly as before.
                _logger.LogWarning("AuditLogs: login activity columns missing (apply migration 639); serving ordinary activity only.");
                return Ok(await _service.GetAllAsync(userId, farmId, status, startDate, endDate, page, pageSize));
            }
            catch (PostgresException ex)
            {
                _logger.LogError(ex, "AuditLogs GetAll failed (SQL {SqlState})", ex.SqlState);
                return StatusCode(500, new
                {
                    message = "Audit log query failed. Ensure dbo.AuditLogs exists with FarmId (run Migrations/007_AddAuditLogsFarmId.sql). On case-sensitive SQL Server, run 008_RenameLegacyAuditlogsToAuditLogs.sql if needed.",
                    sqlState = ex.SqlState,
                    sqlMessage = ex.Message,
                });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogError(ex, "AuditLogs GetAll failed (configuration)");
                return StatusCode(500, new { message = ex.Message });
            }
        }

        /// <summary>
        /// What this caller may do with login activity from this company, and the
        /// date login recording began for the organisation (no earlier sign-ins
        /// exist, and none are invented).
        /// </summary>
        [HttpGet("capabilities")]
        public async Task<ActionResult<object>> Capabilities([FromQuery] string? farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest(new { message = "farmId is required." });
            try
            {
                var callerId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                var org = await LoginActivityOrgForCallerAsync(farmId);
                var canManage = org is not null && callerId is not null
                    && (org == callerId || await _iam.HasPermissionAsync(callerId, farmId, LoginAlertsEditPermission));
                DateTime? since = org is null ? null : await _service.GetLoginRecordingSinceAsync(org);
                return Ok(new { canViewLoginActivity = org is not null, canManageLoginAlerts = canManage, loginRecordingSince = since });
            }
            catch (PostgresException ex)
            {
                _logger.LogError(ex, "AuditLogs capabilities failed (SQL {SqlState})", ex.SqlState);
                return Ok(new { canViewLoginActivity = false, canManageLoginAlerts = false, loginRecordingSince = (DateTime?)null });
            }
        }

        /// <summary>
        /// Cross-farm recent activity from PoultryMaster (dbo.AuditLogs). Same roles as Login API <c>api/System/farms</c>.
        /// Must be registered before the <c>{id}</c> route so <c>platform</c> is not treated as an id.
        /// </summary>
        [HttpGet("platform")]
        [Authorize(Roles = "SystemAdmin,PlatformOwner")]
        public async Task<ActionResult<IEnumerable<AuditLogModel>>> GetPlatform([FromQuery] int take = 400)
        {
            try
            {
                var logs = await _service.GetPlatformRecentAsync(take);
                return Ok(logs);
            }
            catch (PostgresException ex)
            {
                _logger.LogError(ex, "AuditLogs GetPlatform failed (SQL {SqlState})", ex.SqlState);
                return StatusCode(500, new
                {
                    message = "Platform audit query failed.",
                    sqlState = ex.SqlState,
                    sqlMessage = ex.Message,
                });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogError(ex, "AuditLogs GetPlatform failed (configuration)");
                return StatusCode(500, new { message = ex.Message });
            }
        }

        [HttpGet("{id}")]
        public async Task<ActionResult<AuditLogModel>> GetById(string id)
        {
            try
            {
                // A security row is only for its own organisation's permitted viewers.
                var secOrg = await _service.GetSecurityOrgOfAsync(id);
                if (secOrg is not null)
                {
                    var callerId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                    var farmScope = User.FindFirst("FarmId")?.Value;
                    var allowed = callerId is not null && (callerId == secOrg
                        || (!string.IsNullOrWhiteSpace(farmScope)
                            && await _service.GetOrgOwnerAsync(farmScope) == secOrg
                            && await _iam.HasPermissionAsync(callerId, farmScope, LoginActivityPermission)));
                    if (!allowed) return NotFound();
                }
                var log = await _service.GetByIdAsync(id);
                if (log == null) return NotFound();
                return Ok(log);
            }
            catch (PostgresException ex)
            {
                _logger.LogError(ex, "AuditLogs GetById failed (SQL {SqlState})", ex.SqlState);
                return StatusCode(500, new { message = "Audit log query failed.", sqlState = ex.SqlState, sqlMessage = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogError(ex, "AuditLogs GetById failed (configuration)");
                return StatusCode(500, new { message = ex.Message });
            }
        }

        [HttpPost]
        public async Task<ActionResult<AuditLogModel>> Create([FromBody] AuditLogModel model)
        {
            if (!ModelState.IsValid)
                return BadRequest(ModelState);

            if (string.IsNullOrEmpty(model.UserId) || string.IsNullOrEmpty(model.FarmId))
                return BadRequest("UserId and FarmId are required.");

            model.Timestamp = model.Timestamp == default ? DateTime.UtcNow : model.Timestamp;
            model.Status = string.IsNullOrEmpty(model.Status) ? "Success" : model.Status;

            try
            {
                var id = await _service.InsertAsync(model);
                var createdLog = await _service.GetByIdAsync(id);

                if (createdLog == null)
                    return StatusCode(500, "Log was created but could not be retrieved.");

                return CreatedAtAction(nameof(GetById), new { id }, createdLog);
            }
            catch (PostgresException ex)
            {
                _logger.LogError(ex, "AuditLogs Create failed (SQL {SqlState})", ex.SqlState);
                return StatusCode(500, new { message = "Audit log insert failed.", sqlState = ex.SqlState, sqlMessage = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                _logger.LogError(ex, "AuditLogs Create failed (configuration)");
                return StatusCode(500, new { message = ex.Message });
            }
        }

        // Debug endpoint to verify DB connection and rows
        [HttpGet("debug/info")]
        public async Task<ActionResult<object>> DebugInfo()
        {
            try
            {
                var (db, count) = await _service.GetDebugInfoAsync();
                return Ok(new { database = db, rowCount = count });
            }
            catch (PostgresException ex)
            {
                _logger.LogError(ex, "AuditLogs debug failed (SQL {SqlState})", ex.SqlState);
                return StatusCode(500, new { message = "Audit log debug query failed.", sqlState = ex.SqlState, sqlMessage = ex.Message });
            }
            catch (InvalidOperationException ex)
            {
                return StatusCode(500, new { message = ex.Message });
            }
        }
    }
}


