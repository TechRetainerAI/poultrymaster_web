// Sends queued login alert and recipient-confirmation emails
// (notificationoutbox, migration 639).
//
// Sign-in only writes the outbox row (same transaction as the session), so a
// slow or broken email provider can never slow down or block a sign-in.
// This worker claims due rows (SKIP LOCKED, so several instances can run),
// sends each with the row's idempotency key, and records the outcome:
// 'sent' = the provider accepted it (not proof of inbox delivery); failures
// retry with back-off and stop after 6 attempts (spnotification_mark).

using System.Security.Cryptography;
using Npgsql;
using User.Management.Data;
using User.Management.Service.Helpers;
using User.Management.Service.Models;
using User.Management.Service.Services;

namespace User.Management.API.Helpers
{
    public sealed class LoginAlertWorker : BackgroundService
    {
        private readonly NotificationOutboxDAL _outbox;
        private readonly IServiceScopeFactory _scopes;
        private readonly ILogger<LoginAlertWorker> _logger;
        private readonly string _frontendBaseUrl;
        private readonly TimeSpan _poll;
        private readonly TimeSpan _spacing;
        private readonly bool _enabled;

        public LoginAlertWorker(NotificationOutboxDAL outbox, IServiceScopeFactory scopes, IConfiguration config, ILogger<LoginAlertWorker> logger)
        {
            _outbox = outbox;
            _scopes = scopes;
            _logger = logger;
            _frontendBaseUrl = config["FrontendApp:BaseUrl"] ?? "http://localhost:3000";
            _poll = TimeSpan.FromSeconds(Math.Clamp(int.TryParse(config["LoginAlerts:PollSeconds"], out var p) ? p : 10, 2, 300));
            // Resend's default limit is 2 requests a second; stay under it.
            _spacing = TimeSpan.FromMilliseconds(Math.Clamp(int.TryParse(config["LoginAlerts:SendSpacingMs"], out var s) ? s : 600, 0, 10000));
            _enabled = !string.Equals(config["LoginAlerts:WorkerEnabled"], "false", StringComparison.OrdinalIgnoreCase);
        }

        protected override async Task ExecuteAsync(CancellationToken ct)
        {
            if (!_enabled)
            {
                _logger.LogInformation("Login alert worker is off (LoginAlerts:WorkerEnabled=false).");
                return;
            }

            var missingSchemaLogged = false;
            while (!ct.IsCancellationRequested)
            {
                var delay = _poll;
                try
                {
                    var batch = await _outbox.ClaimAsync(20, 120, ct);
                    missingSchemaLogged = false;
                    foreach (var item in batch)
                    {
                        if (ct.IsCancellationRequested) break;
                        await ProcessAsync(item, ct);
                        if (_spacing > TimeSpan.Zero) await Task.Delay(_spacing, ct);
                    }
                    // A full batch means more may be waiting: go again straight away.
                    if (batch.Count == 20) delay = TimeSpan.Zero;
                }
                catch (PostgresException ex) when (SessionDAL.IsMissingSchema(ex))
                {
                    if (!missingSchemaLogged)
                        _logger.LogInformation("Login alert worker idle: migration 639 is not applied yet.");
                    missingSchemaLogged = true;
                    delay = TimeSpan.FromMinutes(5);
                }
                catch (OperationCanceledException) when (ct.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception ex)
                {
                    _logger.LogWarning(ex, "Login alert worker: could not read the outbox; will retry.");
                    delay = TimeSpan.FromSeconds(30);
                }

                if (delay > TimeSpan.Zero)
                {
                    try { await Task.Delay(delay, ct); }
                    catch (OperationCanceledException) { break; }
                }
            }
        }

        private async Task ProcessAsync(OutboxItem item, CancellationToken ct)
        {
            try
            {
                LoginAlertEmails.Rendered? mail = item.Kind switch
                {
                    "login_alert" => await RenderLoginAlertAsync(item, ct),
                    "recipient_verify" => await RenderVerifyAsync(item, ct),
                    _ => null,
                };
                if (mail is null)
                {
                    await _outbox.MarkAsync(item.Id, false, null, "Nothing to send (event or recipient no longer exists)", true, ct);
                    return;
                }

                using var scope = _scopes.CreateScope();
                var email = scope.ServiceProvider.GetRequiredService<IEmailService>();
                var providerId = await email.SendTrackedAsync(
                    new Message(new[] { item.Recipient }, mail.Subject, mail.Html), item.IdempotencyKey, mail.Text, ct);
                await _outbox.MarkAsync(item.Id, true, providerId, null, false, ct);
            }
            catch (EmailSendException ex)
            {
                _logger.LogWarning("Login alert {Id} ({Kind}) not sent, attempt {Attempt}: {Error}", item.Id, item.Kind, item.Attempts, ex.Message);
                await TryMarkFailedAsync(item, ex.Message, ex.IsPermanent, ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                // Shutting down: the row's lock runs out and it is picked up again.
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Login alert {Id} ({Kind}) failed, attempt {Attempt}", item.Id, item.Kind, item.Attempts);
                await TryMarkFailedAsync(item, ex.Message, false, ct);
            }
        }

        private async Task TryMarkFailedAsync(OutboxItem item, string error, bool permanent, CancellationToken ct)
        {
            try { await _outbox.MarkAsync(item.Id, false, null, error, permanent, ct); }
            catch (Exception ex) { _logger.LogWarning(ex, "Login alert {Id}: could not record the failure", item.Id); }
        }

        private async Task<LoginAlertEmails.Rendered?> RenderLoginAlertAsync(OutboxItem item, CancellationToken ct)
        {
            if (item.AuditLogId is not { } id) return null;
            var payload = await _outbox.GetLoginAlertAsync(id, ct);
            return payload is null ? null : LoginAlertEmails.LoginAlert(payload, _frontendBaseUrl, id);
        }

        private async Task<LoginAlertEmails.Rendered?> RenderVerifyAsync(OutboxItem item, CancellationToken ct)
        {
            if (item.RecipientId is not { } rid) return null;
            // A fresh token per send: only its hash is stored, so the outbox
            // never holds a usable link. Sending again replaces the old one.
            var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32)).TrimEnd('=').Replace('+', '-').Replace('/', '_');
            var org = await _outbox.SetVerifyTokenAsync(rid, SessionTokens.Hash(token), DateTime.UtcNow.AddDays(3), ct);
            if (org is null) return null;  // removed or already confirmed
            var link = $"{_frontendBaseUrl.TrimEnd('/')}/confirm-login-alerts?token={Uri.EscapeDataString(token)}";
            return LoginAlertEmails.ConfirmRecipient(org, link);
        }
    }
}
