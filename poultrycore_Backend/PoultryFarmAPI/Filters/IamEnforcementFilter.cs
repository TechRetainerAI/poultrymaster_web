using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Filters;
using PoultryFarmAPIWeb.Business;
using System.Collections.Concurrent;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;

namespace PoultryFarmAPIWeb.Filters
{
    /// <summary>
    /// Global permission enforcement for the Farm API (IAM phase 3).
    ///
    /// <para>
    /// <b>Shadow mode is the default and that is deliberate.</b> With
    /// <c>Iam:Enforced</c> false, this filter decides what it WOULD have blocked
    /// and logs it, then lets the request through untouched. Turning enforcement
    /// on across ~600 endpoints that have never had a permission check is not
    /// something to do blind: run it in shadow for a while, read the
    /// "IAM SHADOW" lines, fix the map or the roles they expose, and only then
    /// set <c>Iam:Enforced</c> to true.
    /// </para>
    ///
    /// <para>
    /// Endpoints carrying an explicit <see cref="RequirePermissionAttribute"/>
    /// are skipped — that attribute is the override for cases the route
    /// convention cannot express, and it enforces immediately regardless of this
    /// filter's mode.
    /// </para>
    /// </summary>
    public class IamEnforcementFilter : IAsyncAuthorizationFilter
    {
        private readonly IIamService _iam;
        private readonly IReadOnlyAccessService _readOnly;
        private readonly ILogger<IamEnforcementFilter> _logger;
        private readonly bool _enforced;
        private readonly bool _denyUnmapped;
        private readonly bool _enforceWrites;
        private readonly HashSet<string> _protectedModules;

        public IamEnforcementFilter(IIamService iam, IReadOnlyAccessService readOnly, ILogger<IamEnforcementFilter> logger, IConfiguration config)
        {
            _iam = iam;
            _readOnly = readOnly;
            _logger = logger;
            _enforced = config.GetValue("Iam:Enforced", false);
            // An unmapped route is a hole in IamPermissionMap, not necessarily an
            // attack. Defaulting this to false means adding a controller cannot
            // accidentally take the API down; the log line is how it gets noticed.
            _denyUnmapped = config.GetValue("Iam:DenyUnmapped", false);
            // Writes only: a staff member missing the create / edit / delete /
            // approve / reverse key is refused, while reads stay in shadow. The
            // shadow logs show reads still need map work (pages pull lookup lists
            // they have no page key for); writes are what "view only" and "enter
            // but not approve" are about, and they map cleanly. Enforced=true
            // covers this too.
            _enforceWrites = config.GetValue("Iam:EnforceWrites", false);
            // The company boundary, module by module ("generic, water"): see
            // DenyOutsider. Every module not named here stays exactly as it was.
            _protectedModules = (config["Iam:ProtectedModules"] ?? "")
                .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
                .ToHashSet(StringComparer.OrdinalIgnoreCase);
        }

        public async Task OnAuthorizationAsync(AuthorizationFilterContext context)
        {
            var route = IamPermissionMap.Normalize(ResolveTemplate(context));
            var method = context.HttpContext.Request.Method;
            var user = context.HttpContext.User;
            var userId = user?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

            // Read-only employees (734_Enock). Runs before every other rule, the
            // exempt list and RequirePermission included, and ALWAYS enforces:
            // it is an administrator's explicit instruction, not something to
            // shadow-test. It only ever takes a change away.
            if (!string.IsNullOrWhiteSpace(userId) && await DenyIfReadOnly(context, route, method, userId))
                return;

            // Protected modules: sign-in and membership, reads included.
            if (_protectedModules.Count > 0 && await DenyOutsider(context, route, method, userId))
                return;

            // Explicitly annotated endpoints police themselves.
            if (context.ActionDescriptor.EndpointMetadata.OfType<RequirePermissionAttribute>().Any())
                return;

            if (IamPermissionMap.IsExempt(route)) return;

            if (string.IsNullOrWhiteSpace(userId))
            {
                // Most controllers in this API carry no [Authorize] at all, so an
                // anonymous request currently succeeds. Enforcement closes that,
                // but only once it is switched on.
                Report(context, route, method, null, "anonymous request", deny: _enforced,
                    result: new UnauthorizedObjectResult(new { message = "Authentication required." }));
                return;
            }

            // The company the request names. The JWT's FarmId is only a fallback
            // for permission lookups: it can lag behind a company switch, so the
            // membership check below runs only on a farmId the request itself sent.
            var requestFarmId = context.HttpContext.Request.Query["farmId"].FirstOrDefault()
                                ?? context.RouteData.Values["farmId"]?.ToString();
            var farmId = requestFarmId ?? user!.FindFirst("FarmId")?.Value;

            // Phase 4: "sign out everywhere" stamps a watermark, and any token
            // issued before it stops working — including tokens already in the
            // wild that have no session row. Gated on the same switch as the rest
            // of enforcement so there is one story about when IAM starts biting.
            if (await IsTokenRevoked(user!, userId))
            {
                Report(context, route, method, userId, "token issued before the user was signed out everywhere",
                    deny: _enforced,
                    result: new UnauthorizedObjectResult(new { message = "Your session has been ended. Please sign in again." }));
                if (context.Result is not null) return;
            }

            await RecordSession(context, userId, farmId);

            // Page access upgrade: a company-scoped request first needs an active
            // membership of THAT company. This is what stops a valid token from
            // reading another organisation's data by passing its farmId, and what
            // makes suspension/termination bite whatever is still ticked.
            if (!string.IsNullOrWhiteSpace(requestFarmId))
            {
                var membership = await _iam.GetMembershipAsync(userId, requestFarmId);
                if (membership is null or "suspended" or "terminated")
                {
                    Report(context, route, method, userId,
                        membership is null ? $"not a member of company {farmId}" : $"membership is {membership}",
                        deny: _enforced,
                        result: Forbidden(membership is null
                            ? "You do not have access to this company."
                            : "Your access to this company has been suspended. Please contact your company administrator.", null));
                    if (context.Result is not null) return;
                }
                // Owners are never restricted.
                if (membership == "owner") return;
            }
            else if (!string.IsNullOrWhiteSpace(farmId)
                     && await _iam.GetMembershipAsync(userId, farmId) == "owner")
            {
                // Most poultry routes carry the farm in the BODY, not the query or
                // route, so the check above never ran for them and an owner fell
                // through to the grant lookup -- which owners do not have rows in.
                // The shadow logs had every poultry write by an owner as "would
                // block". The token's farm is the owner's own company here; an
                // owner of it is unrestricted in it.
                return;
            }

            // Only the shared controllers need the farm's type; skip the lookup
            // for the ~80% of routes that name their module in the path.
            string? module = null;
            var resource = IamPermissionMap.ResourceOf(route);
            if (resource is not null && resource.StartsWith("*.", StringComparison.Ordinal))
                module = await _iam.GetModuleForFarmAsync(farmId);

            var requirement = IamPermissionMap.Resolve(route, method, module);
            if (requirement is { MemberOnly: true }) return;

            var key = requirement?.Key is null ? null : await ExistingKey(requirement.Key);
            if (key is null)
            {
                Report(context, route, method, userId,
                    requirement is null ? "route is not in IamPermissionMap"
                    : requirement.Key is null ? "company type could not be resolved"
                    : $"no catalog key for {requirement.Key}",
                    deny: _enforced && _denyUnmapped,
                    result: Forbidden("This action has no permission mapping.", null));
                return;
            }

            if (!await _iam.HasPermissionAsync(userId, farmId, key) && !await HoldsAlternative(userId, farmId, key))
            {
                Report(context, route, method, userId, $"missing {key}", deny: _enforced || (_enforceWrites && IsWrite(method)),
                    result: Forbidden("You do not have permission to do this.", key));
                return;
            }

            // An export is a copy of the page: it needs the page itself too.
            if (key.EndsWith(".export", StringComparison.Ordinal))
            {
                var view = key[..^".export".Length] + ".view";
                if (!await _iam.HasPermissionAsync(userId, farmId, view))
                {
                    Report(context, route, method, userId, $"export without {view}", deny: _enforced,
                        result: Forbidden("You do not have permission to do this.", view));
                }
            }
        }

        /// <summary>
        /// Refuse a change by a read-only employee at the company the request is
        /// for. True when it refused.
        ///
        /// The company comes from the query or route, else the JSON or form body
        /// (most poultry routes carry it there). The token's FarmId is NOT used:
        /// switching company issues no new token, so it can name a different
        /// company from the one being changed. When no company can be found the
        /// request is refused if the person is read-only anywhere -- the safe
        /// side for a restriction. The body is only read for the rare person who
        /// is read-only somewhere and is attempting a change.
        /// </summary>
        private async Task<bool> DenyIfReadOnly(AuthorizationFilterContext context, string route, string method, string userId)
        {
            if (!IamPermissionMap.IsReadOnlyChange(route, method)) return false;

            IReadOnlySet<string> farms;
            try
            {
                farms = await _readOnly.GetReadOnlyFarmsAsync(userId);
            }
            catch (Exception ex)
            {
                // A database outage must not lock every employee out of writing;
                // the request will fail on its own if the database is really gone.
                _logger.LogWarning(ex, "IAM: could not read read-only companies for {User}.", userId);
                return false;
            }
            if (farms.Count == 0) return false;

            var request = context.HttpContext.Request;
            var farmId = request.Query["farmId"].FirstOrDefault()
                         ?? context.RouteData.Values["farmId"]?.ToString()
                         ?? await FarmIdFromBody(request);

            var deny = string.IsNullOrWhiteSpace(farmId) || farms.Contains(farmId.Trim());
            if (!deny) return false;

            _logger.LogWarning("IAM DENIED {Method} /{Route} for {User}: read-only at {Farm}", method, route, userId, farmId ?? "(company not named)");
            context.Result = new ObjectResult(new
            {
                code = "read_only",
                message = string.IsNullOrWhiteSpace(farmId)
                    ? "You have read-only access. Ask your administrator if you need to make changes."
                    : "You have read-only access in this company. Ask your administrator if you need to make changes.",
                requiredPermission = (string?)null,
            })
            { StatusCode = StatusCodes.Status403Forbidden };
            return true;
        }

        /// <summary>
        /// Iam:ProtectedModules. For a company of a protected module: no sign-in
        /// is a 401, and a person who is not an active member is a 403, reads
        /// included. True when it refused. Page permissions are not its business.
        ///
        /// A request belongs to a protected module when it uses the module's own
        /// routes, or names a company of that type on a shared route. EVERY
        /// company it names is checked (query, route, and the body of a save on
        /// the module's own routes): checking one and saving to another would be
        /// a way around it.
        /// </summary>
        private async Task<bool> DenyOutsider(AuthorizationFilterContext context, string route, string method, string? userId)
        {
            if (IamPermissionMap.IsExempt(route)) return false;
            if (context.ActionDescriptor.EndpointMetadata.OfType<Microsoft.AspNetCore.Authorization.IAllowAnonymous>().Any()) return false;

            var request = context.HttpContext.Request;
            var ownRoute = _protectedModules.Contains("generic") && IsGenericRoute(route);
            var named = request.Query["farmId"].Append(context.RouteData.Values["farmId"]?.ToString()).ToList();
            if (ownRoute && IsWrite(method)) named.Add(await FarmIdFromBody(request));
            var farms = named.Where(f => !string.IsNullOrWhiteSpace(f)).Select(f => f!.Trim()).Distinct().ToList();

            if (!ownRoute)
            {
                var inScope = new List<string>();
                foreach (var f in farms)
                    if (await _iam.GetModuleForFarmAsync(f) is { } module && _protectedModules.Contains(module)) inScope.Add(f);
                if (inScope.Count == 0) return false;
                farms = inScope;
            }

            if (string.IsNullOrWhiteSpace(userId))
            {
                Report(context, route, method, null, "anonymous request to a protected module", deny: true,
                    result: new UnauthorizedObjectResult(new { code = "authentication_required", message = "Please sign in." }));
                return true;
            }

            // A save that names no company cannot be checked.
            if (farms.Count == 0 && IsWrite(method))
            {
                Report(context, route, method, userId, "a save that names no company", deny: true,
                    result: Forbidden("The request does not say which company it is for.", null));
                return true;
            }

            foreach (var f in farms)
            {
                var membership = await _iam.GetMembershipAsync(userId, f);
                if (membership is "owner" or "active") continue;
                Report(context, route, method, userId,
                    membership is null ? $"not a member of company {f}" : $"membership is {membership}", deny: true,
                    result: Forbidden(membership is null
                        ? "You do not have access to this company."
                        : "Your access to this company has been suspended. Please contact your company administrator.", null));
                return true;
            }
            return false;
        }

        private static bool IsGenericRoute(string route) =>
            route.StartsWith("generic-company/", StringComparison.OrdinalIgnoreCase)
            || route.Equals("generic-company", StringComparison.OrdinalIgnoreCase)
            || route.StartsWith("generic/", StringComparison.OrdinalIgnoreCase);

        private const int MaxBodyBytesToInspect = 1024 * 1024;

        /// <summary>
        /// A top-level farmId / FarmId in a JSON body, or a farmId form field.
        /// The body is buffered and rewound, so model binding still reads it.
        /// </summary>
        internal static async Task<string?> FarmIdFromBody(HttpRequest request)
        {
            try
            {
                if (request.HasFormContentType)
                {
                    var form = await request.ReadFormAsync();
                    var value = form.FirstOrDefault(kv => string.Equals(kv.Key, "farmId", StringComparison.OrdinalIgnoreCase)).Value.FirstOrDefault();
                    return string.IsNullOrWhiteSpace(value) ? null : value;
                }

                if (request.ContentType is null || !request.ContentType.Contains("json", StringComparison.OrdinalIgnoreCase)) return null;
                if (request.ContentLength is > MaxBodyBytesToInspect) return null;

                request.EnableBuffering();
                request.Body.Position = 0;
                using var doc = await System.Text.Json.JsonDocument.ParseAsync(request.Body);
                request.Body.Position = 0;

                var root = doc.RootElement;
                // A batch save posts a list; its rows name the company.
                if (root.ValueKind == System.Text.Json.JsonValueKind.Array && root.GetArrayLength() > 0) root = root[0];
                if (root.ValueKind != System.Text.Json.JsonValueKind.Object) return null;
                foreach (var p in root.EnumerateObject())
                {
                    if (!string.Equals(p.Name, "farmId", StringComparison.OrdinalIgnoreCase)) continue;
                    return p.Value.ValueKind switch
                    {
                        System.Text.Json.JsonValueKind.String => p.Value.GetString(),
                        System.Text.Json.JsonValueKind.Number => p.Value.GetRawText(),
                        _ => null,
                    };
                }
                return null;
            }
            catch (Exception)
            {
                // Unreadable body: no company found, which refuses (see caller).
                if (request.Body.CanSeek) request.Body.Position = 0;
                return null;
            }
        }

        /// <summary>A shared action ticked on the other page that offers it (see IamPermissionMap.AlsoAllowedBy).</summary>
        private async Task<bool> HoldsAlternative(string userId, string? farmId, string key)
        {
            foreach (var alt in IamPermissionMap.AlsoAllowedBy(key))
                if (await _iam.HasPermissionAsync(userId, farmId, alt)) return true;
            return false;
        }

        /// <summary>
        /// The key to check: the resolved one when the catalog has it, else the
        /// next equal-or-stronger action on the same page (never a weaker one).
        /// </summary>
        private async Task<string?> ExistingKey(string key)
        {
            var catalog = await _iam.GetCatalogKeysAsync();
            if (catalog.Count == 0 || catalog.Contains(key)) return key;

            var dot = key.LastIndexOf('.');
            var stem = key[..dot];
            var action = key[(dot + 1)..];
            if (IamPermissionMap.FallbackActions.TryGetValue(action, out var fallbacks))
            {
                foreach (var f in fallbacks)
                    if (catalog.Contains($"{stem}.{f}")) return $"{stem}.{f}";
            }
            return null;
        }

        /// <summary>
        /// 403 for a signed-in person who may not do this. Never 401: an access
        /// denial must not look like an expired session and log the person out.
        /// </summary>
        private static ObjectResult Forbidden(string message, string? requiredPermission) =>
            new(new { code = "forbidden", message, requiredPermission }) { StatusCode = StatusCodes.Status403Forbidden };

        /// <summary>
        /// Was this token issued before the user was signed out everywhere?
        ///
        /// Compares the JWT's <c>iat</c> to IamUserSecurity.TokensValidFrom. Both
        /// missing pieces fail OPEN: a token with no <c>iat</c>, or a database
        /// without migration 203, means "not revoked". Failing shut here would
        /// sign out every user at once, which is a far worse failure than a
        /// revocation taking effect a little later than intended.
        /// </summary>
        private async Task<bool> IsTokenRevoked(ClaimsPrincipal user, string userId)
        {
            var iatClaim = user.FindFirst("iat")?.Value;
            if (!long.TryParse(iatClaim, out var iatSeconds)) return false;

            var validFrom = await _iam.GetTokensValidFromAsync(userId);
            if (validFrom is null) return false;

            var issuedAt = DateTimeOffset.FromUnixTimeSeconds(iatSeconds).UtcDateTime;
            return issuedAt < validFrom.Value;
        }

        /// <summary>
        /// Keep the session row fresh, at most once every few minutes per session.
        ///
        /// Without the throttle this would add a write to every single request.
        /// LastSeenAt only needs to be accurate enough to answer "is this person
        /// still using the system", so a few minutes of lag costs nothing.
        /// </summary>
        private async Task RecordSession(AuthorizationFilterContext context, string userId, string? farmId)
        {
            try
            {
                var request = context.HttpContext.Request;
                var userAgent = request.Headers.UserAgent.ToString();
                var ip = context.HttpContext.Connection.RemoteIpAddress?.ToString();

                // The JWT carries no session id, so derive a stable one per
                // (user, device, address). That groups a person's requests from
                // one browser into a single row an admin can recognise and end.
                // Since 637 the token carries its real session id; older tokens
                // still get the derived one.
                var sessionId = context.HttpContext.User.FindFirst(SessionEnforcementFilter.SessionClaim)?.Value
                                ?? StableSessionId(userId, userAgent, ip);

                var now = DateTime.UtcNow;
                if (LastTouched.TryGetValue(sessionId, out var previous) && now - previous < TouchInterval) return;
                LastTouched[sessionId] = now;

                await _iam.TouchSessionAsync(sessionId, userId, farmId, ip, Truncate(userAgent, 400), DescribeDevice(userAgent));
            }
            catch (Exception ex)
            {
                // Session bookkeeping must never break a request.
                _logger.LogDebug(ex, "IAM: could not record session for {User}.", userId);
            }
        }

        private static readonly ConcurrentDictionary<string, DateTime> LastTouched = new();
        private static readonly TimeSpan TouchInterval = TimeSpan.FromMinutes(5);

        private static string StableSessionId(string userId, string? userAgent, string? ip)
        {
            var raw = $"{userId}|{userAgent}|{ip}";
            var hash = SHA256.HashData(Encoding.UTF8.GetBytes(raw));
            return Convert.ToHexString(hash)[..32];
        }

        /// <summary>A recognisable name for a device, so an admin can tell their sessions apart.</summary>
        private static string DescribeDevice(string? userAgent)
        {
            if (string.IsNullOrWhiteSpace(userAgent)) return "Unknown device";

            var platform =
                userAgent.Contains("Android", StringComparison.OrdinalIgnoreCase) ? "Android" :
                userAgent.Contains("iPhone", StringComparison.OrdinalIgnoreCase) ? "iPhone" :
                userAgent.Contains("iPad", StringComparison.OrdinalIgnoreCase) ? "iPad" :
                userAgent.Contains("Windows", StringComparison.OrdinalIgnoreCase) ? "Windows" :
                userAgent.Contains("Mac OS", StringComparison.OrdinalIgnoreCase) ? "Mac" :
                userAgent.Contains("Linux", StringComparison.OrdinalIgnoreCase) ? "Linux" : "Unknown";

            // Order matters: Edge and Chrome both claim "Chrome", Safari claims both.
            var browser =
                userAgent.Contains("Edg/", StringComparison.OrdinalIgnoreCase) ? "Edge" :
                userAgent.Contains("OPR/", StringComparison.OrdinalIgnoreCase) ? "Opera" :
                userAgent.Contains("Firefox", StringComparison.OrdinalIgnoreCase) ? "Firefox" :
                userAgent.Contains("Chrome", StringComparison.OrdinalIgnoreCase) ? "Chrome" :
                userAgent.Contains("Safari", StringComparison.OrdinalIgnoreCase) ? "Safari" : "Browser";

            return $"{browser} on {platform}";
        }

        private static string? Truncate(string? value, int max)
            => string.IsNullOrEmpty(value) ? value : value.Length <= max ? value : value[..max];

        /// <summary>
        /// The route template with its tokens resolved.
        ///
        /// ASP.NET normally substitutes <c>[controller]</c> before the descriptor
        /// is built, but relying on that would be a poor bet here: an unsubstituted
        /// token would match nothing in the map, and an unmapped route is not
        /// enforced. Substituting it explicitly means the map is consulted for the
        /// real route either way.
        /// </summary>
        private static string? ResolveTemplate(AuthorizationFilterContext context)
        {
            var template = context.ActionDescriptor.AttributeRouteInfo?.Template;
            if (string.IsNullOrWhiteSpace(template)) return template;
            if (!template.Contains('[')) return template;

            if (context.ActionDescriptor is ControllerActionDescriptor cad)
            {
                template = template
                    .Replace("[controller]", cad.ControllerName, StringComparison.OrdinalIgnoreCase)
                    .Replace("[action]", cad.ActionName, StringComparison.OrdinalIgnoreCase);
            }

            return template;
        }

        private static bool IsWrite(string method) =>
            !(HttpMethods.IsGet(method) || HttpMethods.IsHead(method) || HttpMethods.IsOptions(method));

        /// <summary>
        /// One place that decides whether a finding blocks the request or is only
        /// written down, so shadow and enforced mode can never drift apart.
        /// </summary>
        private void Report(
            AuthorizationFilterContext context,
            string route, string method, string? userId, string reason,
            bool deny, IActionResult result)
        {
            if (deny)
            {
                _logger.LogWarning("IAM DENIED {Method} /{Route} for {User}: {Reason}", method, route, userId ?? "anonymous", reason);
                context.Result = result;
                return;
            }

            _logger.LogInformation("IAM SHADOW would block {Method} /{Route} for {User}: {Reason}", method, route, userId ?? "anonymous", reason);
        }
    }
}
