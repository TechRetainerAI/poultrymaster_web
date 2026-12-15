

using User.Management.Service.Models;

namespace User.Management.Service.Services
{
    public interface IEmailService
    {
        string SendEmail(Message message);

        /// <summary>
        /// Send with an idempotency key (the provider drops a repeat with the
        /// same key for 24 hours) and an explicit plain-text part. Returns the
        /// provider's message id: proof the provider ACCEPTED it, not that it
        /// reached an inbox. Throws <see cref="EmailSendException"/>.
        /// </summary>
        Task<string?> SendTrackedAsync(Message message, string idempotencyKey, string? plainText, CancellationToken ct);
    }

    public class EmailSendException : Exception
    {
        /// <summary>True when retrying cannot help (bad address, rejected content, not configured).</summary>
        public bool IsPermanent { get; }
        public EmailSendException(string message, bool isPermanent) : base(message) => IsPermanent = isPermanent;
    }
}
