using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.Extensions.Caching.Memory;
using Npgsql;
using PoultryFarmAPIWeb.Business;

namespace PoultryFarmAPIWeb.Filters
{
    /// <summary>
    /// Server-side session enforcement for the Farm API (migrations 636/637).
    ///
    /// <para>
    /// Independent of IAM's shadow mode on purpose (the user chose a separate
    /// <c>Session:Enforced</c> switch, on by default): it only refuses requests
    /// whose sign-in is over or whose company access has ended. It never judges
    /// page permissions.
    /// </para>
    ///
    /// <list type="bullet">
    /// <item>A bearer token that failed validation (expired, tampered) is a 401
    /// <c>token_expired</c>/<c>authentication_required</c>, even on the many
    /// controllers without [Authorize]. Before this, an expired token silently
    /// became an anonymous request.</item>
    /// <item>A session that is idle, signed out, revoked by a password change or
    /// "sign out everywhere", or belongs to someone with no company left is a
    /// 401 <c>session_ended</c>.</item>
    /// <item>A company the person is suspended or terminated at is a 403
    /// <c>company_access_ended</c>; their other companies keep working.</item>
    /// </list>
    ///
    /// <para>
    /// Answers are cached per session and company for a few seconds, so a busy
    /// dashboard is one query per window, not per request. Database trouble fails
    /// OPEN (and is logged): an outage must not sign out every user at once.
    /// </para>
    /// </summary>
    public class SessionEnforcementFilter : IAsyncAuthorizationFilter
    {
        public const string FailureItem = "vc.session.failure";
        public const string SessionClaim = "vcsid";
        private static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(15);

        private readonly IEmployeeAccessService _access;
        private readonly IMemoryCache _cache;
        private readonly ILogger<SessionEnforcementFilter> _logger;
        private readonly bool _enforced;

        public SessionEnforcementFilter(IEmployeeAccessService access, IMemoryCache cache,
            ILogger<SessionEnforcementFilter> logger, IConfiguration config)
        {
            _access = access;
            _cache = cache;
            _logger = logger;
            _enforced = config.GetValue("Session:Enforced", true);
        }

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            if (!_enforced) return;
            if (context.ActionDescriptor.EndpointMetadata.OfType<IAllowAnonymous>().Any()) return;

            var http = context.HttpContext;
            var user = http.User;
            var auth = http.Request.Headers.Authorization.ToString();
            // "Bearer null" / "Bearer undefined" come from pages with no token: not a token.
            var hasBearer = auth.StartsWith("Bearer ", StringComparison.OrdinalIgnoreCase)
                            && auth[7..].Trim() is { Length: > 20 } t && t != "null" && t != "undefined";

            if (user?.Identity?.IsAuthenticated != true)
            {
                if (!hasBearer) return;   // anonymous as before; IAM decides about those
                var failure = http.Items[FailureItem] as string;
                context.Result = new UnauthorizedObjectResult(failure == "token_expired"
                    ? new { code = "token_expired", message = "Your sign-in token has expired." }
                    : new { code = "authentication_required", message = "Please sign in." });
                return;
            }

            var userId = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrWhiteSpace(userId)) return;
            var sid = user.FindFirst(SessionClaim)?.Value;
            DateTime? iat = long.TryParse(user.FindFirst("iat")?.Value, out var s)
                ? DateTimeOffset.FromUnixTimeSeconds(s).UtcDateTime : null;

            // The company this request is about: the one it names, else (for
            // company routes) the token's own. Office/platform routes are exempt
            // from the company check so someone who lost one company can still
            // reach the Business Office and switch to another.
            var requestFarm = http.Request.Query["farmId"].FirstOrDefault()
                              ?? context.RouteData.Values["farmId"]?.ToString();
            string? farmId = requestFarm;
            if (string.IsNullOrWhiteSpace(farmId) && !IamPermissionMap.IsExempt(IamPermissionMap.Normalize(Template(context))))
                farmId = user.FindFirst("FarmId")?.Value;

            var key = $"vcsess:{sid ?? "legacy:" + userId}:{iat:O}:{farmId}";
            if (!_cache.TryGetValue(key, out SessionStateResult? state) || state is null)
            {
                try
                {
                    state = await _access.GetSessionStateAsync(sid, userId, iat, farmId);
                    _cache.Set(key, state, CacheFor);
                }
                catch (PostgresException ex) when (EmployeeAccessService.IsMissingSchema(ex))
                {
                    _cache.Set(key, SessionStateResult.Ok, TimeSpan.FromMinutes(5));
                    return;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Session check failed for {User}; allowing the request.", userId);
                    return;
                }
            }

            switch (state.State)
            {
                case "ok":
                    return;
                case "company_ended":
                    _logger.LogInformation("SESSION company access ended for {User} at {Farm} ({Status})", userId, farmId, state.Membership);
                    context.Result = new ObjectResult(new
                    {
                        code = "company_access_ended",
                        status = state.Membership,
                        farmId,
                        message = "Your access to this company is no longer active. Please contact your company administrator if you believe this is an error.",
                    }) { StatusCode = StatusCodes.Status403Forbidden };
                    return;
                default:
                    _logger.LogInformation("SESSION ended for {User}: {State}", userId, state.State);
                    context.Result = new UnauthorizedObjectResult(new
                    {
                        code = "session_ended",
                        reason = state.State,
                        message = state.State switch
                        {
                            "idle" => "You were signed out because the session was inactive.",
                            "expired" => "Your session reached its time limit. Please sign in again.",
                            "no_access" => "Your access has ended. Please contact your company administrator.",
                            _ => "Your session has ended. Please sign in again.",
                        },
                    });
                    return;
            }
        }

        private static string? Template(AuthorizationFilterContext context)
        {
            var template = context.ActionDescriptor.AttributeRouteInfo?.Template;
            if (string.IsNullOrWhiteSpace(template) || !template.Contains('[')) return template;
            return context.ActionDescriptor is ControllerActionDescriptor cad
                ? template.Replace("[controller]", cad.ControllerName, StringComparison.OrdinalIgnoreCase)
                          .Replace("[action]", cad.ActionName, StringComparison.OrdinalIgnoreCase)
                : template;
        }
    }
}
