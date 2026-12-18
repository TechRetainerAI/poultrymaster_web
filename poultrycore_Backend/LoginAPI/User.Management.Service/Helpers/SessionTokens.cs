using System;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Http;

namespace User.Management.Service.Helpers
{
    /// <summary>
    /// Small, dependency-free pieces of the session and recovery design
    /// (migrations 637/638): token hashing, recovery codes, client detection.
    /// </summary>
    public static class SessionTokens
    {
        /// <summary>The JWT claim carrying the session id.</summary>
        public const string SessionClaim = "vcsid";

        /// <summary>Header the web app sends on sign-in so its sessions get the idle limit.</summary>
        public const string ClientHeader = "X-VC-Client";

        public static string NewSessionId() => Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();

        public static string NewRefreshToken() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(64));

        /// <summary>Refresh tokens are 512 random bits, so a plain SHA-256 is enough to store them.</summary>
        public static string Hash(string token) =>
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token))).ToLowerInvariant();

        // No 0/O, 1/I/L: the code is read aloud or copied from a screen.
        private const string CodeAlphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

        /// <summary>An 8-character one-time recovery code (about 40 bits), shown as XXXX-XXXX.</summary>
        public static string NewRecoveryCode()
        {
            var chars = new char[8];
            for (var i = 0; i < chars.Length; i++)
                chars[i] = CodeAlphabet[RandomNumberGenerator.GetInt32(CodeAlphabet.Length)];
            return new string(chars, 0, 4) + "-" + new string(chars, 4, 4);
        }

        /// <summary>Case, spaces and the dash do not matter when the code is typed back.</summary>
        public static string NormalizeRecoveryCode(string? code)
        {
            if (string.IsNullOrWhiteSpace(code)) return "";
            var sb = new StringBuilder(8);
            foreach (var c in code.ToUpperInvariant())
                if (char.IsLetterOrDigit(c)) sb.Append(c);
            return sb.ToString();
        }

        /// <summary>
        /// Recovery codes are short, so they are stored as an HMAC keyed by a
        /// server secret and bound to the user: a copy of the table alone cannot
        /// be brute-forced, and a code is useless for anyone else.
        /// </summary>
        public static string HashRecoveryCode(string userId, string code, string secret)
        {
            using var hmac = new HMACSHA256(Encoding.UTF8.GetBytes("vc-recovery:" + secret));
            var bytes = hmac.ComputeHash(Encoding.UTF8.GetBytes(userId + ":" + NormalizeRecoveryCode(code)));
            return Convert.ToHexString(bytes).ToLowerInvariant();
        }

        /// <summary>"web" when the browser app says so; anything else is the mobile app or an API client.</summary>
        public static string ClientOf(HttpContext? ctx)
        {
            var v = ctx?.Request.Headers[ClientHeader].ToString();
            return string.Equals(v, "web", StringComparison.OrdinalIgnoreCase) ? "web" : "app";
        }

        /// <summary>
        /// The browser's address. Behind the web app's proxy every request comes
        /// from the proxy, which passes the real one in X-VC-Client-IP (and always
        /// overwrites it). Direct callers (the mobile app) use the connection.
        /// </summary>
        public static string? IpOf(HttpContext? ctx)
        {
            var forwarded = ctx?.Request.Headers["X-VC-Client-IP"].ToString();
            if (!string.IsNullOrWhiteSpace(forwarded) && forwarded.Length <= 64) return forwarded.Trim();
            return ctx?.Connection.RemoteIpAddress?.ToString();
        }

        public static string? UserAgentOf(HttpContext? ctx)
        {
            var ua = ctx?.Request.Headers.UserAgent.ToString();
            if (string.IsNullOrEmpty(ua)) return null;
            return ua.Length <= 400 ? ua : ua[..400];
        }

        /// <summary>A recognisable device name for the sessions list.</summary>
        public static string DescribeDevice(string? userAgent)
        {
            if (string.IsNullOrWhiteSpace(userAgent)) return "Unknown device";
            string Has(string s, string name) => userAgent.Contains(s, StringComparison.OrdinalIgnoreCase) ? name : "";
            var platform =
                Has("Android", "Android") is { Length: > 0 } a ? a :
                Has("iPhone", "iPhone") is { Length: > 0 } ip ? ip :
                Has("iPad", "iPad") is { Length: > 0 } pad ? pad :
                Has("Windows", "Windows") is { Length: > 0 } w ? w :
                Has("Mac OS", "Mac") is { Length: > 0 } m ? m :
                Has("Linux", "Linux") is { Length: > 0 } l ? l :
                Has("Dart", "VisibilityCore app") is { Length: > 0 } d ? d : "Unknown";
            var browser =
                userAgent.Contains("Edg/", StringComparison.OrdinalIgnoreCase) ? "Edge" :
                userAgent.Contains("OPR/", StringComparison.OrdinalIgnoreCase) ? "Opera" :
                userAgent.Contains("Firefox", StringComparison.OrdinalIgnoreCase) ? "Firefox" :
                userAgent.Contains("Chrome", StringComparison.OrdinalIgnoreCase) ? "Chrome" :
                userAgent.Contains("Safari", StringComparison.OrdinalIgnoreCase) ? "Safari" :
                userAgent.Contains("Dart", StringComparison.OrdinalIgnoreCase) ? "Mobile app" : "Browser";
            return $"{browser} on {platform}";
        }
    }
}
