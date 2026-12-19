// The payment-provider seam (spec Part 12). The billing domain speaks only in
// these neutral shapes — checkout URL, verified charge, webhook event — so a
// second provider is a new class and a billingmarkets.provider value, not a
// rewrite. Paystack is the first implementation, not the definition.

using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Stripe;
using Stripe.Checkout;

namespace PoultryFarmAPIWeb.Business
{
    public sealed record ProviderCheckout(bool Ok, string? CheckoutUrl, string? Message);

    public sealed record ProviderCharge(
        bool Ok, string? ExternalPaymentId, string Reference, long AmountMinor,
        string Currency, DateTime PaidAtUtc, string? MethodSummary, string? Message,
        // Saved-card details for recurring billing (Option B). Populated by Stripe
        // on a completed checkout / off-session charge; null for providers or
        // charges that do not expose a reusable card.
        string? CustomerId = null, string? PaymentMethodId = null,
        string? CardBrand = null, string? CardLast4 = null,
        int? CardExpMonth = null, int? CardExpYear = null);

    public sealed record ProviderWebhookEvent(
        bool SignatureValid, string EventType, string? Reference, string? ExternalPaymentId,
        long AmountMinor, string Currency, DateTime PaidAtUtc, string? MethodSummary, string? FailureMessage);

    public interface IPlatformPaymentProvider
    {
        /// <summary>billingmarkets.provider value this implementation serves.</summary>
        string Name { get; }
        bool IsConfigured { get; }

        Task<ProviderCheckout> CreateCheckoutAsync(
            string email, long amountMinor, string currency, string reference,
            string successUrl, string cancelUrl, string invoiceNumber, long accountId);

        /// <summary>
        /// Charge a previously-saved card off-session (recurring renewal, Option B).
        /// Returns Ok=false with a readable message when the provider does not
        /// support it, no card is saved, or the bank declines / needs authentication.
        /// </summary>
        Task<ProviderCharge> ChargeSavedCardAsync(
            string customerId, string paymentMethodId, long amountMinor, string currency,
            string reference, string invoiceNumber, long accountId);

        /// <summary>Authoritative verification of one charge by our reference.</summary>
        Task<ProviderCharge> VerifyAsync(string reference);

        /// <summary>Signature check + neutral parse of a raw webhook body.</summary>
        ProviderWebhookEvent ParseWebhook(string payload, string signatureHeader);
    }

    public sealed class PaystackPlatformProvider : IPlatformPaymentProvider
    {
        private readonly string _secret;
        private readonly IHttpClientFactory _httpFactory;

        public PaystackPlatformProvider(string secretKey, IHttpClientFactory httpFactory)
        {
            _secret = secretKey ?? "";
            _httpFactory = httpFactory;
        }

        public string Name => "paystack";
        public bool IsConfigured => !string.IsNullOrWhiteSpace(_secret);

        private HttpClient Client()
        {
            var http = _httpFactory.CreateClient();
            http.DefaultRequestHeaders.Authorization =
                new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", _secret);
            return http;
        }

        public async Task<ProviderCheckout> CreateCheckoutAsync(
            string email, long amountMinor, string currency, string reference,
            string successUrl, string cancelUrl, string invoiceNumber, long accountId)
        {
            var payload = JsonSerializer.Serialize(new
            {
                email,
                amount = amountMinor,
                currency = currency.ToUpperInvariant(),
                reference,
                callback_url = successUrl,
                metadata = new { invoiceNumber, accountId, cancelUrl },
            });
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            var resp = await Client().PostAsync("https://api.paystack.co/transaction/initialize", content);
            var text = await resp.Content.ReadAsStringAsync();
            if (!resp.IsSuccessStatusCode)
                return new ProviderCheckout(false, null, $"Paystack initialize failed: {text}");

            using var doc = JsonDocument.Parse(text);
            var url = doc.RootElement.TryGetProperty("data", out var data)
                      && data.TryGetProperty("authorization_url", out var au)
                ? au.GetString() : null;
            return string.IsNullOrWhiteSpace(url)
                ? new ProviderCheckout(false, null, "Paystack did not return a checkout URL.")
                : new ProviderCheckout(true, url, null);
        }

        public Task<ProviderCharge> ChargeSavedCardAsync(
            string customerId, string paymentMethodId, long amountMinor, string currency,
            string reference, string invoiceNumber, long accountId)
            => Task.FromResult(new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                "Off-session recurring charges are not implemented for Paystack."));

        public async Task<ProviderCharge> VerifyAsync(string reference)
        {
            var resp = await Client().GetAsync(
                $"https://api.paystack.co/transaction/verify/{Uri.EscapeDataString(reference)}");
            var text = await resp.Content.ReadAsStringAsync();
            if (!resp.IsSuccessStatusCode)
                return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                    $"Paystack verify failed: {text}");

            using var doc = JsonDocument.Parse(text);
            var data = doc.RootElement.GetProperty("data");
            var status = data.TryGetProperty("status", out var st) ? st.GetString() : null;
            if (!string.Equals(status, "success", StringComparison.OrdinalIgnoreCase))
                return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                    $"Payment is not successful yet (status: {status}).");

            return new ProviderCharge(
                true,
                data.TryGetProperty("id", out var pid) ? pid.GetRawText() : null,
                reference,
                data.TryGetProperty("amount", out var am) ? am.GetInt64() : 0,
                data.TryGetProperty("currency", out var cu) ? cu.GetString() ?? "" : "",
                data.TryGetProperty("paid_at", out var pa) && pa.ValueKind == JsonValueKind.String
                    && DateTime.TryParse(pa.GetString(), null,
                        System.Globalization.DateTimeStyles.AdjustToUniversal, out var dt) ? dt : DateTime.UtcNow,
                data.TryGetProperty("channel", out var ch) ? ch.GetString() : null,
                null);
        }

        public ProviderWebhookEvent ParseWebhook(string payload, string signatureHeader)
        {
            var computed = Convert.ToHexString(
                new HMACSHA512(Encoding.UTF8.GetBytes(_secret))
                    .ComputeHash(Encoding.UTF8.GetBytes(payload))).ToLowerInvariant();
            var valid = IsConfigured
                        && string.Equals(computed, signatureHeader?.Trim(), StringComparison.OrdinalIgnoreCase);

            string eventType = "unknown"; string? reference = null, extId = null, channel = null, failure = null;
            long amountMinor = 0; string currency = ""; var paidAt = DateTime.UtcNow;
            try
            {
                using var doc = JsonDocument.Parse(payload);
                eventType = doc.RootElement.TryGetProperty("event", out var ev)
                    ? ev.GetString() ?? "unknown" : "unknown";
                if (doc.RootElement.TryGetProperty("data", out var data))
                {
                    reference = data.TryGetProperty("reference", out var rf) ? rf.GetString() : null;
                    extId = data.TryGetProperty("id", out var idp) ? idp.GetRawText() : null;
                    amountMinor = data.TryGetProperty("amount", out var am) ? am.GetInt64() : 0;
                    currency = data.TryGetProperty("currency", out var cu) ? cu.GetString() ?? "" : "";
                    channel = data.TryGetProperty("channel", out var chp) ? chp.GetString() : null;
                    failure = data.TryGetProperty("gateway_response", out var gr) ? gr.GetString() : null;
                    if (data.TryGetProperty("paid_at", out var pa) && pa.ValueKind == JsonValueKind.String)
                        DateTime.TryParse(pa.GetString(), null,
                            System.Globalization.DateTimeStyles.AdjustToUniversal, out paidAt);
                }
            }
            catch { /* unparseable body: reported to the caller as-is, never a 500 at the provider */ }

            return new ProviderWebhookEvent(valid, eventType, reference, extId, amountMinor, currency, paidAt, channel, failure);
        }
    }

    /// <summary>
    /// Stripe behind the same seam. The consolidated invoice is priced in the
    /// account's own currency (e.g. GHS); Stripe cannot charge GHS, so this
    /// provider converts the invoice total to its charge currency (USD) at a
    /// configurable rate for the card charge ONLY, and reports the ORIGINAL
    /// invoice amount/currency back to settlement (carried in the session
    /// metadata) so the invoice is credited in full, in its own currency, by the
    /// unchanged settlement logic. GhsPerUsd = how many GHS make one USD.
    /// </summary>
    public sealed class StripePlatformProvider : IPlatformPaymentProvider
    {
        private readonly string _secret;
        private readonly string _webhookSecret;
        private readonly decimal _ghsPerUsd;
        private readonly string _chargeCurrency;   // lower-case, e.g. "usd"
        private readonly ICurrencyConverter? _fx;

        public StripePlatformProvider(string secretKey, string webhookSecret, decimal ghsPerUsd, string? chargeCurrency = "usd", ICurrencyConverter? fx = null)
        {
            _secret = secretKey ?? "";
            _webhookSecret = webhookSecret ?? "";
            _ghsPerUsd = ghsPerUsd > 0 ? ghsPerUsd : 12m;
            _chargeCurrency = string.IsNullOrWhiteSpace(chargeCurrency) ? "usd" : chargeCurrency.Trim().ToLowerInvariant();
            _fx = fx;
            if (!string.IsNullOrWhiteSpace(_secret)) StripeConfiguration.ApiKey = _secret;
        }

        public string Name => "stripe";
        public bool IsConfigured => !string.IsNullOrWhiteSpace(_secret);

        /// <summary>Invoice minor units -> charge-currency (USD) minor units. GHS keeps the
        /// deliberate fixed PLATFORM_GHS_PER_USD rate; any other currency converts at the
        /// live FX rate so a customer billed in NGN/EUR/… is charged the right USD amount.</summary>
        private async Task<long> ToChargeMinorAsync(long invoiceMinor, string invoiceCurrency)
        {
            if (string.Equals(invoiceCurrency, _chargeCurrency, StringComparison.OrdinalIgnoreCase))
                return invoiceMinor;                       // already the charge currency (USD)
            if (string.Equals(invoiceCurrency, "GHS", StringComparison.OrdinalIgnoreCase))
                return (long)Math.Round(invoiceMinor / _ghsPerUsd, MidpointRounding.AwayFromZero);
            if (_fx != null)
            {
                var rate = await _fx.GetRateAsync(invoiceCurrency, _chargeCurrency);   // USD per 1 unit
                if (rate > 0) return (long)Math.Round(invoiceMinor * rate, MidpointRounding.AwayFromZero);
            }
            return 0;   // no rate available -> caller surfaces "charge amount is zero" rather than guess
        }

        public async Task<ProviderCheckout> CreateCheckoutAsync(
            string email, long amountMinor, string currency, string reference,
            string successUrl, string cancelUrl, string invoiceNumber, long accountId)
        {
            try
            {
                var chargeMinor = await ToChargeMinorAsync(amountMinor, currency);
                if (chargeMinor <= 0) return new ProviderCheckout(false, null, "Converted charge amount is zero.");

                var meta = new Dictionary<string, string>
                {
                    ["reference"] = reference,
                    ["invoiceNumber"] = invoiceNumber,
                    ["accountId"] = accountId.ToString(),
                    ["origAmountMinor"] = amountMinor.ToString(),      // settle in the invoice's own currency
                    ["origCurrency"] = currency.ToUpperInvariant(),
                };
                var options = new SessionCreateOptions
                {
                    Mode = "payment",
                    ClientReferenceId = reference,
                    CustomerEmail = string.IsNullOrWhiteSpace(email) ? null : email,
                    // Recurring billing (Option B): create a Customer and keep the
                    // card for off-session renewal charges. The card is captured on
                    // verify and stored on the account.
                    CustomerCreation = "always",
                    SuccessUrl = successUrl,
                    CancelUrl = cancelUrl,
                    Metadata = meta,
                    LineItems = new List<SessionLineItemOptions>
                    {
                        new()
                        {
                            Quantity = 1,
                            PriceData = new SessionLineItemPriceDataOptions
                            {
                                Currency = _chargeCurrency,
                                UnitAmount = chargeMinor,
                                ProductData = new SessionLineItemPriceDataProductDataOptions
                                {
                                    Name = $"VisibilityCore subscription — invoice {invoiceNumber}",
                                    Description = $"Billed {currency.ToUpperInvariant()} {(amountMinor / 100m):N2}, charged in {_chargeCurrency.ToUpperInvariant()}.",
                                },
                            },
                        },
                    },
                    PaymentIntentData = new SessionPaymentIntentDataOptions
                    {
                        Metadata = meta,
                        SetupFutureUsage = "off_session",   // keep the card for renewals
                    },
                };
                var session = await new SessionService().CreateAsync(options);
                return string.IsNullOrWhiteSpace(session.Url)
                    ? new ProviderCheckout(false, null, "Stripe did not return a checkout URL.")
                    : new ProviderCheckout(true, session.Url, null);
            }
            catch (StripeException ex)
            {
                return new ProviderCheckout(false, null, $"Stripe checkout failed: {ex.StripeError?.Message ?? ex.Message}");
            }
        }

        public async Task<ProviderCharge> VerifyAsync(string reference)
        {
            try
            {
                // Stripe's list cannot filter by client_reference_id, so scan the
                // recent page and match. Platform billing is low volume.
                var list = await new SessionService().ListAsync(new SessionListOptions { Limit = 100 });
                var session = list.Data.FirstOrDefault(s => s.ClientReferenceId == reference);
                if (session is null)
                    return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                        "No Stripe checkout session for this reference yet.");
                if (!string.Equals(session.PaymentStatus, "paid", StringComparison.OrdinalIgnoreCase))
                    return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                        $"Payment is not completed yet (status: {session.PaymentStatus}).");

                var (minor, curr) = OrigFromMetadata(session.Metadata);
                // Capture the saved card so renewals can charge it off-session.
                var card = await ReadSavedCardAsync(session.CustomerId, session.PaymentIntentId);
                return new ProviderCharge(true, session.PaymentIntentId, reference, minor, curr,
                    DateTime.UtcNow, "card", null,
                    card.CustomerId, card.PaymentMethodId, card.Brand, card.Last4, card.ExpMonth, card.ExpYear);
            }
            catch (StripeException ex)
            {
                return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                    $"Stripe verify failed: {ex.StripeError?.Message ?? ex.Message}");
            }
        }

        /// <summary>Read the card saved by a completed checkout: customer id, the
        /// payment-method id to reuse, and its display brand/last4/expiry. Best-effort
        /// — any failure returns nulls (the payment still settles; renewal simply
        /// has no card to reuse until the next successful checkout).</summary>
        private static async Task<(string? CustomerId, string? PaymentMethodId, string? Brand, string? Last4, int? ExpMonth, int? ExpYear)>
            ReadSavedCardAsync(string? customerId, string? paymentIntentId)
        {
            try
            {
                if (string.IsNullOrWhiteSpace(paymentIntentId))
                    return (customerId, null, null, null, null, null);
                var pi = await new PaymentIntentService().GetAsync(
                    paymentIntentId,
                    new PaymentIntentGetOptions { Expand = new List<string> { "payment_method" } });
                var pm = pi.PaymentMethod;
                var cust = pi.CustomerId ?? customerId;
                if (pm?.Card == null)
                    return (cust, pi.PaymentMethodId, null, null, null, null);
                return (cust, pm.Id, pm.Card.Brand, pm.Card.Last4, (int?)pm.Card.ExpMonth, (int?)pm.Card.ExpYear);
            }
            catch
            {
                return (customerId, null, null, null, null, null);
            }
        }

        public async Task<ProviderCharge> ChargeSavedCardAsync(
            string customerId, string paymentMethodId, long amountMinor, string currency,
            string reference, string invoiceNumber, long accountId)
        {
            if (string.IsNullOrWhiteSpace(customerId) || string.IsNullOrWhiteSpace(paymentMethodId))
                return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                    "No saved card on file for this account.");
            try
            {
                var chargeMinor = await ToChargeMinorAsync(amountMinor, currency);
                if (chargeMinor <= 0)
                    return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null,
                        "Converted charge amount is zero.");

                var meta = new Dictionary<string, string>
                {
                    ["reference"] = reference,
                    ["invoiceNumber"] = invoiceNumber,
                    ["accountId"] = accountId.ToString(),
                    ["origAmountMinor"] = amountMinor.ToString(),
                    ["origCurrency"] = currency.ToUpperInvariant(),
                    ["renewal"] = "true",
                };
                var pi = await new PaymentIntentService().CreateAsync(new PaymentIntentCreateOptions
                {
                    Amount = chargeMinor,
                    Currency = _chargeCurrency,
                    Customer = customerId,
                    PaymentMethod = paymentMethodId,
                    Confirm = true,
                    OffSession = true,            // charging without the cardholder present
                    Description = $"VisibilityCore subscription renewal — invoice {invoiceNumber}",
                    Metadata = meta,
                });
                if (!string.Equals(pi.Status, "succeeded", StringComparison.OrdinalIgnoreCase))
                    return new ProviderCharge(false, pi.Id, reference, 0, "", DateTime.UtcNow, null,
                        $"Renewal charge not completed (status: {pi.Status}).");

                return new ProviderCharge(true, pi.Id, reference, amountMinor, currency.ToUpperInvariant(),
                    DateTime.UtcNow, "card", null,
                    customerId, paymentMethodId);
            }
            catch (StripeException ex)
            {
                // A declined / authentication-required card surfaces here; the caller
                // treats it as a dunning failure (retry, then grace-then-block).
                var code = ex.StripeError?.Code;
                var msg = code == "authentication_required"
                    ? "The saved card needs authentication — the owner must pay this invoice manually."
                    : ex.StripeError?.Message ?? ex.Message;
                return new ProviderCharge(false, null, reference, 0, "", DateTime.UtcNow, null, $"Renewal declined: {msg}");
            }
        }

        public ProviderWebhookEvent ParseWebhook(string payload, string signatureHeader)
        {
            try
            {
                var ev = EventUtility.ConstructEvent(payload, signatureHeader, _webhookSecret);
                // Our settlement trigger: a completed, paid checkout. Translate
                // Stripe's event type to the neutral "charge.success" the billing
                // settlement already handles, carrying the ORIGINAL invoice amount.
                if (ev.Type is "checkout.session.completed" or "checkout.session.async_payment_succeeded")
                {
                    if (ev.Data.Object is Session session
                        && string.Equals(session.PaymentStatus, "paid", StringComparison.OrdinalIgnoreCase))
                    {
                        var reference = session.ClientReferenceId
                            ?? (session.Metadata != null && session.Metadata.TryGetValue("reference", out var rf) ? rf : null);
                        var (minor, curr) = OrigFromMetadata(session.Metadata);
                        return new ProviderWebhookEvent(true, "charge.success", reference, session.PaymentIntentId,
                            minor, curr, DateTime.UtcNow, "card", null);
                    }
                    
                }
                // Signature valid, but not a settlement event: acknowledged, no-op.
                return new ProviderWebhookEvent(true, ev.Type, null, null, 0, "", DateTime.UtcNow, null, null);
            }
            catch (StripeException ex)
            {
                // Bad/forged signature — reject so the caller returns 400.
                return new ProviderWebhookEvent(false, "invalid", null, null, 0, "", DateTime.UtcNow, null, ex.Message);
            }
            catch (Exception ex)
            {
                // The signature was already verified (ConstructEvent checks it before
                // deserializing), so this is a real Stripe delivery we simply cannot
                // parse. Acknowledge it (200) rather than let Stripe retry a malformed
                // payload forever; it carries no settlement we could act on anyway.
                return new ProviderWebhookEvent(true, "unparseable", null, null, 0, "", DateTime.UtcNow, null, ex.Message);
            }
        }

        private static (long Minor, string Currency) OrigFromMetadata(IDictionary<string, string>? md)
        {
            long minor = 0; string curr = "";
            if (md != null)
            {
                if (md.TryGetValue("origAmountMinor", out var am)) long.TryParse(am, out minor);
                if (md.TryGetValue("origCurrency", out var cu)) curr = cu ?? "";
            }
            return (minor, curr);
        }
    }
}
