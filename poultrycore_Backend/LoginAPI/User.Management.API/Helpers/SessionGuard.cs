using System.Security.Claims;
using System.Text.Json;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.IdentityModel.Tokens;
using User.Management.Data;
using User.Management.Service.Helpers;

namespace User.Management.API.Helpers
{
    /// <summary>
    /// Server-side session enforcement for the Login API (migration 637).
    ///
    /// Every authenticated request asks the database whether its session is
    /// still alive (idle limit, sign out, password change, termination). The
    /// answer is cached per session for a few seconds so a busy page does not
    /// turn into a query per request; a revocation therefore lands within that
    /// window. Database trouble fails OPEN (logged): an outage must not sign out
    /// every user at once.
    /// </summary>
    public sealed class SessionGuard
    {
        public const string FailureItem = "vc.session.failure";
        public static readonly TimeSpan CacheFor = TimeSpan.FromSeconds(15);

        private readonly SessionDAL _sessions;
        private readonly IMemoryCache _cache;
        private readonly ILogger<SessionGuard> _logger;
        private readonly bool _enforced;

        public SessionGuard(SessionDAL sessions, IMemoryCache cache, ILogger<SessionGuard> logger, IConfiguration config)
        {
            _sessions = sessions;
            _cache = cache;
            _logger = logger;
            _enforced = config.GetValue("Session:Enforced", true);
        }

        /// <summary>Null when the request may go on; otherwise the reason (idle, revoked, ...).</summary>
        public async Task<string?> CheckAsync(ClaimsPrincipal user)
        {
            if (!_enforced) return null;
            var userId = user.FindFirstValue(ClaimTypes.NameIdentifier);
            if (string.IsNullOrEmpty(userId)) return null;
            var sid = user.FindFirst(SessionTokens.SessionClaim)?.Value;
            DateTime? iat = long.TryParse(user.FindFirst("iat")?.Value, out var s)
                ? DateTimeOffset.FromUnixTimeSeconds(s).UtcDateTime : null;

            var key = $"vcsess:{sid ?? "legacy:" + userId}:{iat}";
            if (_cache.TryGetValue(key, out string? cached)) return cached == "ok" ? null : cached;

            try
            {
                var st = await _sessions.GetStateAsync(sid, userId, iat, null);
                // company_ended is about one company; the Login API is not company-scoped.
                var verdict = st.State is "ok" or "company_ended" ? "ok" : st.State;
                _cache.Set(key, verdict, CacheFor);
                return verdict == "ok" ? null : verdict;
            }
            catch (Npgsql.PostgresException ex) when (SessionDAL.IsMissingSchema(ex))
            {
                _cache.Set(key, "ok", TimeSpan.FromMinutes(5));
                return null;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Session check failed for {User}; allowing the request.", userId);
                return null;
            }
        }

        /// <summary>JwtBearer events: run the check, and answer 401s with a code the web app understands.</summary>
        public static JwtBearerEvents Events() => new()
        {
            OnTokenValidated = async ctx =>
            {
                var guard = ctx.HttpContext.RequestServices.GetRequiredService<SessionGuard>();
                var reason = await guard.CheckAsync(ctx.Principal!);
                if (reason is not null)
                {
                    ctx.HttpContext.Items[FailureItem] = reason;
                    ctx.Fail("session_ended:" + reason);
                }
            },
            OnAuthenticationFailed = ctx =>
            {
                if (!ctx.HttpContext.Items.ContainsKey(FailureItem))
                    ctx.HttpContext.Items[FailureItem] = ctx.Exception is SecurityTokenExpiredException ? "token_expired" : "token_invalid";
                return Task.CompletedTask;
            },
            OnChallenge = async ctx =>
            {
                ctx.HandleResponse();
                ctx.Response.StatusCode = StatusCodes.Status401Unauthorized;
                ctx.Response.ContentType = "application/json";
                var failure = ctx.HttpContext.Items[FailureItem] as string;
                object body = failure switch
                {
                    "token_expired" => new { code = "token_expired", message = "Your sign-in token has expired." },
                    null or "token_invalid" => new { code = "authentication_required", message = "Please sign in." },
                    _ => new { code = "session_ended", reason = failure, message = SessionMessages.ForReason(failure) },
                };
                await ctx.Response.WriteAsync(JsonSerializer.Serialize(body));
            },
        };
    }

    public static class SessionMessages
    {
        public static string ForReason(string? reason) => reason switch
        {
            "idle" => "You were signed out because the session was inactive.",
            "expired" => "Your session reached its time limit. Please sign in again.",
            "no_access" => "Your access has ended. Please contact your company administrator.",
            _ => "Your session has ended. Please sign in again.",
        };
    }

    /// <summary>Per-address limits on the endpoints worth guessing at.</summary>
    public static class SessionRateLimits
    {
        public const string SignIn = "signin";
        public const string Refresh = "refresh";
        public const string Recovery = "recovery";
        public const string Activity = "activity";

        public static void Add(RateLimiterOptions o)
        {
            o.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
            o.OnRejected = async (ctx, ct) =>
            {
                ctx.HttpContext.Response.ContentType = "application/json";
                await ctx.HttpContext.Response.WriteAsync(
                    "{\"code\":\"rate_limited\",\"message\":\"Too many attempts. Please wait a minute and try again.\"}", ct);
            };
            // Generous: a whole office often shares one address. Per-account
            // limits (Identity lockout, 5 tries per recovery code) do the rest.
            o.AddPolicy(SignIn, ctx => Window(ctx, 30));
            o.AddPolicy(Refresh, ctx => Window(ctx, 300));
            o.AddPolicy(Recovery, ctx => Window(ctx, 10));
            o.AddPolicy(Activity, ctx => Window(ctx, 600));
        }

        private static RateLimitPartition<string> Window(HttpContext ctx, int perMinute) =>
            RateLimitPartition.GetFixedWindowLimiter(
                SessionTokens.IpOf(ctx) ?? "unknown",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = perMinute, Window = TimeSpan.FromMinutes(1), QueueLimit = 0 });
    }
}
