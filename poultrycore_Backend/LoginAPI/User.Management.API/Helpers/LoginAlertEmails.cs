// Login alert and recipient-confirmation emails (migration 639).
//
// Every value that came from a person (names, company, device text) is
// HTML-encoded. A field that was not recorded is left out, never guessed:
// no location from an IP, no company when the sign-in had none.

using System.Globalization;
using System.Net;
using System.Text;
using User.Management.Data;

namespace User.Management.API.Helpers
{
    public static class LoginAlertEmails
    {
        public sealed record Rendered(string Subject, string Html, string Text);

        /// <summary>"Monday, 14 December 2026 — 8:15 AM (Africa/Accra, UTC+00:00)"; UTC when the zone is unknown.</summary>
        public static string FormatWhen(DateTime utc, string? timeZoneId)
        {
            utc = DateTime.SpecifyKind(utc, DateTimeKind.Utc);
            TimeZoneInfo tz = TimeZoneInfo.Utc;
            if (!string.IsNullOrWhiteSpace(timeZoneId) && TimeZoneInfo.TryFindSystemTimeZoneById(timeZoneId, out var found))
                tz = found;
            var local = TimeZoneInfo.ConvertTimeFromUtc(utc, tz);
            var offset = tz.GetUtcOffset(utc);
            var sign = offset < TimeSpan.Zero ? "-" : "+";
            var zoneLabel = tz == TimeZoneInfo.Utc ? "UTC" : $"{timeZoneId}, UTC{sign}{offset:hh\\:mm}";
            var c = CultureInfo.GetCultureInfo("en-GB");
            return $"{local.ToString("dddd, d MMMM yyyy", c)} — {local.ToString("h:mm tt", CultureInfo.InvariantCulture)} ({zoneLabel})";
        }

        public static Rendered LoginAlert(LoginAlertPayload p, string frontendBaseUrl, Guid eventId)
        {
            var who = string.IsNullOrWhiteSpace(p.DisplayName) ? p.UserName ?? "A user" : p.DisplayName!;
            var isAccess = p.EventType == "COMPANY_ACCESS_STARTED";
            var subject = isAccess
                ? $"VisibilityCore Login Alert — {p.UserName ?? who} opened {p.CompanyName ?? "your company"}"
                : $"VisibilityCore Login Alert — {p.UserName ?? who} Signed In";
            var link = $"{frontendBaseUrl.TrimEnd('/')}/audit-logs?event={eventId}";

            var rows = new List<(string Label, string Value)>
            {
                ("User", who),
            };
            if (!string.IsNullOrWhiteSpace(p.UserName)) rows.Add(("Username", p.UserName!));
            if (!string.IsNullOrWhiteSpace(p.OrganizationName)) rows.Add(("Organization", p.OrganizationName!));
            if (!string.IsNullOrWhiteSpace(p.CompanyName)) rows.Add(("Company", p.CompanyName!));
            rows.Add(("When", FormatWhen(p.OccurredAtUtc, p.TimeZoneId)));
            if (!string.IsNullOrWhiteSpace(p.Device)) rows.Add(("Device / browser", p.Device!));
            if (p.IncludeIp && !string.IsNullOrWhiteSpace(p.IpAddress)) rows.Add(("IP address", p.IpAddress!));
            if (p.AuthMethod == "password+email-code") rows.Add(("Sign-in method", "Password and email code"));
            rows.Add(("Event", isAccess ? "Opened a company after signing in elsewhere" : "Successful sign-in"));

            var intro = isAccess
                ? "Someone who signed in to VisibilityCore has opened a company in your organization."
                : "A user has successfully signed in to your business system.";

            var html = Shell("Login Activity Notification", $@"
<p style=""margin:0 0 16px;font-size:15px;color:#0f172a"">{E(intro)}</p>
<table role=""presentation"" cellpadding=""0"" cellspacing=""0"" style=""width:100%;border-collapse:collapse;font-size:14px"">
{string.Join("\n", rows.Select(r => $@"<tr><td style=""padding:6px 12px 6px 0;color:#64748b;white-space:nowrap;vertical-align:top"">{E(r.Label)}</td><td style=""padding:6px 0;color:#0f172a;font-weight:600"">{E(r.Value)}</td></tr>"))}
</table>
<p style=""margin:24px 0""><a href=""{E(link)}"" style=""background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;display:inline-block"">Review Login Activity</a></p>
<p style=""margin:0;font-size:13px;color:#475569"">You will be asked to sign in, and you will only see the event if your account is allowed to view login activity.</p>
<p style=""margin:16px 0 0;font-size:13px;color:#475569"">If you do not recognize this activity, review the account and contact your authorized administrator.</p>");

            var text = new StringBuilder();
            text.AppendLine("VisibilityCore — Login Activity Notification");
            text.AppendLine();
            text.AppendLine(intro);
            text.AppendLine();
            foreach (var (label, value) in rows) text.AppendLine($"{label}: {value}");
            text.AppendLine();
            text.AppendLine($"Review login activity: {link}");
            text.AppendLine();
            text.AppendLine("If you do not recognize this activity, review the account and contact your authorized administrator.");
            text.AppendLine();
            text.AppendLine("You get these emails because login alerts are turned on in Business Office → Access Management → Security.");
            return new Rendered(subject, html, text.ToString());
        }

        public static Rendered ConfirmRecipient(string organization, string link)
        {
            var subject = "Confirm VisibilityCore login alerts";
            var html = Shell("Confirm login alerts", $@"
<p style=""margin:0 0 16px;font-size:15px;color:#0f172a"">An administrator of <strong>{E(organization)}</strong> asked to send VisibilityCore login alerts to this address.</p>
<p style=""margin:0 0 16px;font-size:14px;color:#334155"">Nothing will be sent here until you confirm. The link works for 3 days.</p>
<p style=""margin:24px 0""><a href=""{E(link)}"" style=""background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;display:inline-block"">Confirm this address</a></p>
<p style=""margin:0;font-size:13px;color:#475569"">If you did not expect this, ignore this email and you will receive nothing.</p>");
            var text = $"VisibilityCore — Confirm login alerts\n\nAn administrator of {organization} asked to send VisibilityCore login alerts to this address.\n" +
                       $"Nothing will be sent here until you confirm. The link works for 3 days.\n\nConfirm: {link}\n\n" +
                       "If you did not expect this, ignore this email and you will receive nothing.\n";
            return new Rendered(subject, html, text);
        }

        private static string E(string? s) => WebUtility.HtmlEncode(s ?? "");

        private static string Shell(string heading, string body) => $@"<!DOCTYPE html>
<html><head><meta charset=""utf-8""><meta name=""viewport"" content=""width=device-width,initial-scale=1""><title>{E(heading)}</title></head>
<body style=""margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif"">
<table role=""presentation"" width=""100%"" cellpadding=""0"" cellspacing=""0"" style=""background:#f1f5f9;padding:24px 12px"">
<tr><td align=""center"">
<table role=""presentation"" cellpadding=""0"" cellspacing=""0"" style=""width:100%;max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e2e8f0"">
<tr><td style=""padding:20px 24px;border-bottom:1px solid #e2e8f0"">
<div style=""font-size:13px;font-weight:700;letter-spacing:.04em;color:#2563eb;text-transform:uppercase"">VisibilityCore</div>
<div style=""font-size:18px;font-weight:700;color:#0f172a;margin-top:4px"">{E(heading)}</div>
</td></tr>
<tr><td style=""padding:24px"">{body}</td></tr>
<tr><td style=""padding:16px 24px;border-top:1px solid #e2e8f0;font-size:12px;color:#94a3b8"">VisibilityCore security notification. This message never contains passwords or sign-in codes.</td></tr>
</table>
</td></tr></table>
</body></html>";
    }
}
