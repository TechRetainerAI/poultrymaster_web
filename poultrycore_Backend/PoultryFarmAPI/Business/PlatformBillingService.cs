// Platform billing engine (migrations 329 + 330).
//
// The pipeline (spec Part 28): account → market/currency → eligible companies
// → per-company profile → metric → tier → price → evaluation snapshot → lines
// → multi-company discount → tax → one consolidated Organization invoice →
// provider checkout → settlement. Every step reads configuration (never
// source-code prices) and writes an auditable record.
//
// Provider access goes through IPlatformPaymentProvider (Part 12): this file
// never mentions a Paystack URL. Enforcement stays behind
// platformbillingsettings.enforcementenabled — status transitions here are
// bookkeeping until that switch is deliberately turned on.

using Microsoft.Extensions.Logging;
using Npgsql;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IPlatformBillingService
    {
        Task<BillingSummaryModel> GetSummaryAsync(string userId);
        /// <summary>The org owner that a company belongs to, so billing enforcement
        /// can be applied org-wide (staff of a locked org are gated too), not just
        /// to the owner's own session. Null if the farm isn't on any billing account.</summary>
        Task<string?> ResolveOwnerForFarmAsync(string farmId);
        /// <summary>Scheduled pass: email all accounts that must subscribe and have not opted out.</summary>
        Task<int> SendDueRemindersAsync();
        Task<(bool Ok, string Message)> SetReminderOptOutAsync(string ownerUserId, bool optOut);
        string UnsubscribeToken(string ownerUserId);
        bool VerifyUnsubscribeToken(string ownerUserId, string token);
        Task<List<PlatformInvoiceModel>> GetInvoicesAsync(string userId);
        Task<List<PlatformPaymentModel>> GetPaymentsAsync(string userId);
        Task<PricingExplainModel?> ExplainAsync(string userId, string farmId);
        Task<StartCheckoutResponse> StartCheckoutAsync(StartCheckoutRequest req);
        Task<(bool Ok, string Message)> VerifyAndSettleAsync(string userId, string reference);
        Task<(bool Ok, string Message)> ProcessPaystackWebhookAsync(string payload, string signatureHeader);

        // Phase B
        Task<(bool Ok, string Message)> RequestMarketChangeAsync(string userId, string marketCode, string? reason);
        Task<(bool Ok, string Message)> CancelMarketChangeAsync(string userId);
        Task<MarketChangePreviewModel?> PreviewMarketAsync(string userId, string marketCode);
        Task<(bool Ok, string Message)> SetBillingCycleAsync(string userId, string cycle);
        Task<(bool Ok, string Message)> CancelAtPeriodEndAsync(string userId, string? reason);
        Task<(bool Ok, string Message)> ReactivateAsync(string userId);
        /// <summary>Turn auto-renew (off-session recurring charge of the saved card) on or off.</summary>
        Task<(bool Ok, string Message)> SetAutoRenewAsync(string userId, bool autoRenew);
        Task<PlanUsageModel?> GetPlanUsageAsync(string userId, string farmId);
        Task<CyclePreviewModel?> PreviewBillingCycleAsync(string userId, string cycle);
        Task<List<EntitlementModel>> GetEntitlementsAsync(string userId, string farmId);
        Task<string> RunDailyMaintenanceAsync(string actor);
        Task<bool> IsPlatformAdminAsync(string userId);
    }

    public partial class PlatformBillingService : IPlatformBillingService
    {
        private readonly string _cs;
        private readonly IPlatformPaymentProvider _provider;
        private readonly ILogger<PlatformBillingService> _log;
        private readonly IEmailService _email;
        private readonly Microsoft.Extensions.Configuration.IConfiguration _config;
        private readonly ICurrencyConverter _fx;

        public PlatformBillingService(string connectionString, IPlatformPaymentProvider provider,
            ILogger<PlatformBillingService> log, IEmailService email,
            Microsoft.Extensions.Configuration.IConfiguration config, ICurrencyConverter fx)
        {
            _cs = connectionString;
            _provider = provider;
            _log = log;
            _email = email;
            _config = config;
            _fx = fx;
        }

        // ------------------------------------------------------------------
        // Configuration
        // ------------------------------------------------------------------

        internal sealed record Config(
            Dictionary<string, (string Name, string Currency, string Provider, bool Active)> Markets,
            Dictionary<string, (string Name, int Rank)> Tiers,
            Dictionary<string, (string Name, string MetricType)> Profiles,
            List<TierRule> TierRules,
            List<PriceEntry> Entries,
            List<DiscountRule> Discounts,
            Dictionary<string, string> Settings)
        {
            public int IntSetting(string key, int fallback) =>
                Settings.TryGetValue(key, out var v) && int.TryParse(v, out var n) ? n : fallback;
            public decimal DecSetting(string key, decimal fallback) =>
                Settings.TryGetValue(key, out var v) && decimal.TryParse(v, out var n) ? n : fallback;
            public bool BoolSetting(string key) =>
                Settings.TryGetValue(key, out var v) && string.Equals(v, "true", StringComparison.OrdinalIgnoreCase);
        }

        private async Task<Config> LoadConfigAsync(NpgsqlConnection conn, string marketCode)
        {
            var markets = new Dictionary<string, (string, string, string, bool)>(StringComparer.OrdinalIgnoreCase);
            var tiers = new Dictionary<string, (string, int)>(StringComparer.OrdinalIgnoreCase);
            var profiles = new Dictionary<string, (string, string)>(StringComparer.OrdinalIgnoreCase);
            var rules = new List<TierRule>();
            var entries = new List<PriceEntry>();
            var discounts = new List<DiscountRule>();
            var settings = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

            using (var cmd = new NpgsqlCommand(@"
                SELECT code, name, currencycode, provider, active FROM billingmarkets;
                SELECT code, name, rank FROM platformtiers WHERE active;
                SELECT code, name, metrictype FROM billingprofiles WHERE active;
                SELECT profilecode, tiercode, minvalue, maxvalue FROM billingtierrules
                 WHERE active AND CURRENT_DATE >= effectivefrom AND (effectiveto IS NULL OR CURRENT_DATE <= effectiveto);
                SELECT e.id, e.tiercode, e.profilecode, e.currencycode, e.monthlyprice, e.annualprice, e.taxinclusive
                  FROM pricebookentries e JOIN pricebooks b ON b.id = e.pricebookid
                 WHERE b.marketcode = @Market AND b.active AND e.active
                   AND CURRENT_DATE >= b.effectivefrom AND (b.effectiveto IS NULL OR CURRENT_DATE <= b.effectiveto)
                   AND CURRENT_DATE >= e.effectivefrom AND (e.effectiveto IS NULL OR CURRENT_DATE <= e.effectiveto);
                SELECT mincompanies, percent, maxcompanies, name, stackable, priority
                  FROM multicompanydiscountrules
                 WHERE active AND CURRENT_DATE >= effectivefrom AND (effectiveto IS NULL OR CURRENT_DATE <= effectiveto);
                SELECT key, value FROM platformbillingsettings;", conn))
            {
                cmd.Parameters.AddWithValue("@Market", marketCode);
                using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync())
                    markets[r.GetString(0)] = (r.GetString(1), r.GetString(2), r.GetString(3), r.GetBoolean(4));
                await r.NextResultAsync();
                while (await r.ReadAsync()) tiers[r.GetString(0)] = (r.GetString(1), r.GetInt32(2));
                await r.NextResultAsync();
                while (await r.ReadAsync()) profiles[r.GetString(0)] = (r.GetString(1), r.GetString(2));
                await r.NextResultAsync();
                while (await r.ReadAsync())
                    rules.Add(new TierRule(r.GetString(0), r.GetString(1), r.GetDecimal(2),
                        r.IsDBNull(3) ? null : r.GetDecimal(3)));
                await r.NextResultAsync();
                while (await r.ReadAsync())
                    entries.Add(new PriceEntry(r.GetInt64(0), r.GetString(1),
                        r.IsDBNull(2) ? null : r.GetString(2), r.GetString(3), r.GetDecimal(4),
                        r.IsDBNull(5) ? null : r.GetDecimal(5), r.GetBoolean(6)));
                await r.NextResultAsync();
                while (await r.ReadAsync()) discounts.Add(new DiscountRule(r.GetInt32(0), r.GetDecimal(1),
                    r.IsDBNull(2) ? null : r.GetInt32(2), r.IsDBNull(3) ? null : r.GetString(3),
                    !r.IsDBNull(4) && r.GetBoolean(4), r.IsDBNull(5) ? 0 : r.GetInt32(5)));
                await r.NextResultAsync();
                while (await r.ReadAsync()) settings[r.GetString(0)] = r.GetString(1);
            }

            // Multi-currency (James, 2026-12-09): if this market has no price book of
            // its own, fall back to the GH/GHS base book and convert every price to
            // the market's currency at the live FX rate. So switching market
            // (GH→NG→US→…) reprices automatically, no per-country price book needed.
            if (entries.Count == 0 && !string.Equals(marketCode, "GH", StringComparison.OrdinalIgnoreCase)
                && markets.TryGetValue(marketCode, out var mkt))
            {
                var targetCcy = mkt.Item2;   // this market's currency code
                var baseEntries = new List<PriceEntry>();
                using (var bc = new NpgsqlCommand(@"
                    SELECT e.id, e.tiercode, e.profilecode, e.currencycode, e.monthlyprice, e.annualprice, e.taxinclusive
                      FROM pricebookentries e JOIN pricebooks b ON b.id = e.pricebookid
                     WHERE b.marketcode = 'GH' AND b.active AND e.active
                       AND CURRENT_DATE >= b.effectivefrom AND (b.effectiveto IS NULL OR CURRENT_DATE <= b.effectiveto)
                       AND CURRENT_DATE >= e.effectivefrom AND (e.effectiveto IS NULL OR CURRENT_DATE <= e.effectiveto)", conn))
                using (var br = await bc.ExecuteReaderAsync())
                {
                    while (await br.ReadAsync())
                        baseEntries.Add(new PriceEntry(br.GetInt64(0), br.GetString(1),
                            br.IsDBNull(2) ? null : br.GetString(2), br.GetString(3), br.GetDecimal(4),
                            br.IsDBNull(5) ? null : br.GetDecimal(5), br.GetBoolean(6)));
                }
                if (baseEntries.Count > 0)
                {
                    if (string.Equals(targetCcy, "GHS", StringComparison.OrdinalIgnoreCase))
                        entries = baseEntries;
                    else
                    {
                        var rate = await _fx.GetRateAsync("GHS", targetCcy);
                        if (rate > 0)
                            entries = baseEntries.Select(e => e with
                            {
                                CurrencyCode = targetCcy,
                                MonthlyPrice = PlatformBillingRules.Money(e.MonthlyPrice * rate),
                                AnnualPrice = e.AnnualPrice.HasValue
                                    ? PlatformBillingRules.Money(e.AnnualPrice.Value * rate)
                                    : (decimal?)null,
                            }).ToList();
                        // Rate unavailable → leave entries empty so those companies read
                        // PricingNotConfigured rather than show a wrong converted price.
                    }
                }
            }

            return new Config(markets, tiers, profiles, rules, entries, discounts, settings);
        }

        // ------------------------------------------------------------------
        // Account
        // ------------------------------------------------------------------

        private async Task<BillingAccountModel> EnsureAccountAsync(NpgsqlConnection conn, string userId)
        {
            var acct = await ReadAccountAsync(conn, userId);
            if (acct != null) return acct;

            string? officeCountry = null, orgCode = null, email = null, name = null;
            using (var u = new NpgsqlCommand(@"
                SELECT businessofficecountry, organizationcode, email,
                       COALESCE(NULLIF(TRIM(CONCAT(firstname,' ',lastname)), ''), username)
                  FROM aspnetusers WHERE id = @Id", conn))
            {
                u.Parameters.AddWithValue("@Id", userId);
                using var r = await u.ExecuteReaderAsync();
                if (await r.ReadAsync())
                {
                    officeCountry = r.IsDBNull(0) ? null : r.GetString(0);
                    orgCode = r.IsDBNull(1) ? null : r.GetString(1);
                    email = r.IsDBNull(2) ? null : r.GetString(2);
                    name = r.IsDBNull(3) ? null : r.GetString(3);
                }
            }

            // aspnetusers carries no creation date, so the trial anchors to the
            // oldest company this owner has — an EXISTING customer's trial is
            // measured from when they actually started, not from the day this
            // feature shipped (spec 10.2).
            var created = DateTime.UtcNow;
            using (var fc = new NpgsqlCommand(@"
                SELECT MIN(f.createdat) FROM userfarms uf JOIN farms f ON f.farmid = uf.farmid
                 WHERE uf.userid = @U", conn))
            {
                fc.Parameters.AddWithValue("@U", userId);
                if (await fc.ExecuteScalarAsync() is DateTime firstFarm) created = firstFarm;
            }

           
           
            // never geolocation (spec 3.4).
            var market = "GH";
            var c = (officeCountry ?? "").Trim().ToUpperInvariant();
            if (c is "NG" or "NIGERIA") market = "NG";
            else if (c is "US" or "USA" or "UNITED STATES") market = "US";
            using (var m = new NpgsqlCommand("SELECT active FROM billingmarkets WHERE code = @C", conn))
            {
                m.Parameters.AddWithValue("@C", market);
                if (await m.ExecuteScalarAsync() is not true) market = "GH";
            }

            var trialDays = 150;
            using (var s = new NpgsqlCommand("SELECT value FROM platformbillingsettings WHERE key='trialdays'", conn))
                if (await s.ExecuteScalarAsync() is string tv && int.TryParse(tv, out var td)) trialDays = td;

            using (var ins = new NpgsqlCommand(@"
                INSERT INTO organizationbillingaccounts
                       (owneruserid, orgcode, billingmarketcode, currencycode, billingemail,
                        billingcontactname, verificationstatus, verificationmethod,
                        trialstartutc, trialendutc, status)
                SELECT @U, @Org, @M, m.currencycode, @Email, @Name, 'AutoVerified', 'SelfDeclared',
                       @TrialStart, @TrialEnd, 'Trial'
                  FROM billingmarkets m WHERE m.code = @M
                ON CONFLICT (owneruserid) DO NOTHING", conn))
            {
                ins.Parameters.AddWithValue("@U", userId);
                ins.Parameters.AddWithValue("@Org", (object?)orgCode ?? DBNull.Value);
                ins.Parameters.AddWithValue("@M", market);
                ins.Parameters.AddWithValue("@Email", (object?)email ?? DBNull.Value);
                ins.Parameters.AddWithValue("@Name", (object?)name ?? DBNull.Value);
                ins.Parameters.AddWithValue("@TrialStart", created);
                ins.Parameters.AddWithValue("@TrialEnd", created.AddDays(trialDays));
                await ins.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, null, null, "AccountCreated", null, market, userId, "auto-provisioned from Business Office");
            _log.LogInformation("Billing account auto-provisioned for {UserId} in market {Market}", userId, market);
            return (await ReadAccountAsync(conn, userId))!;
        }

        private static async Task<BillingAccountModel?> ReadAccountAsync(NpgsqlConnection conn, string userId)
        {
            using var cmd = new NpgsqlCommand(@"
                SELECT id, owneruserid, orgcode, billingmarketcode, currencycode, billingemail,
                       billingcontactname, status, billingcycle, trialstartutc, trialendutc,
                       verificationstatus, currentperiodstart, currentperiodend, cancelatperiodend, provider,
                       pendingmarketcode, pendingmarketeffective, billingexempt, billingexemptreason,
                       autorenew, externalcustomerid, externalpaymentmethodid,
                       cardbrand, cardlast4, cardexpmonth, cardexpyear,
                       renewalattempts, nextretryutc, graceendsutc, lastrenewalerror
                  FROM organizationbillingaccounts WHERE owneruserid = @U", conn);
            cmd.Parameters.AddWithValue("@U", userId);
            using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;
            var a = new BillingAccountModel
            {
                Id = r.GetInt64(0),
                OwnerUserId = r.GetString(1),
                OrgCode = r.IsDBNull(2) ? null : r.GetString(2),
                MarketCode = r.GetString(3),
                CurrencyCode = r.GetString(4),
                BillingEmail = r.IsDBNull(5) ? null : r.GetString(5),
                BillingContactName = r.IsDBNull(6) ? null : r.GetString(6),
                Status = r.GetString(7),
                BillingCycle = r.GetString(8),
                TrialStartUtc = r.IsDBNull(9) ? null : r.GetDateTime(9),
                TrialEndUtc = r.IsDBNull(10) ? null : r.GetDateTime(10),
                VerificationStatus = r.GetString(11),
                CurrentPeriodStart = r.IsDBNull(12) ? null : r.GetDateTime(12),
                CurrentPeriodEnd = r.IsDBNull(13) ? null : r.GetDateTime(13),
                CancelAtPeriodEnd = r.GetBoolean(14),
                Provider = r.IsDBNull(15) ? null : r.GetString(15),
                PendingMarketCode = r.IsDBNull(16) ? null : r.GetString(16),
                PendingMarketEffective = r.IsDBNull(17) ? null : r.GetDateTime(17),
                BillingExempt = !r.IsDBNull(18) && r.GetBoolean(18),
                BillingExemptReason = r.IsDBNull(19) ? null : r.GetString(19),
                AutoRenew = r.IsDBNull(20) || r.GetBoolean(20),
                ExternalCustomerId = r.IsDBNull(21) ? null : r.GetString(21),
                ExternalPaymentMethodId = r.IsDBNull(22) ? null : r.GetString(22),
                CardBrand = r.IsDBNull(23) ? null : r.GetString(23),
                CardLast4 = r.IsDBNull(24) ? null : r.GetString(24),
                CardExpMonth = r.IsDBNull(25) ? null : r.GetInt32(25),
                CardExpYear = r.IsDBNull(26) ? null : r.GetInt32(26),
                RenewalAttempts = r.IsDBNull(27) ? 0 : r.GetInt32(27),
                NextRetryUtc = r.IsDBNull(28) ? null : r.GetDateTime(28),
                GraceEndsUtc = r.IsDBNull(29) ? null : r.GetDateTime(29),
                LastRenewalError = r.IsDBNull(30) ? null : r.GetString(30),
            };
            if (a.TrialEndUtc.HasValue)
                a.TrialDaysLeft = Math.Max(0, (int)Math.Ceiling((a.TrialEndUtc.Value - DateTime.UtcNow).TotalDays));
            return a;
        }

        // ------------------------------------------------------------------
        // Companies + evaluation
        // ------------------------------------------------------------------

        private sealed record CompanyRow(string FarmId, string Name, string Family, string? Template, string? TemplateDefaultProfile);

        /// <summary>
        /// The organization's companies — the platform's own
        /// spcompany_getbyuserid (the list the Companies screen shows),
        /// restricted to Admin: the owner role in this platform's Admin|Staff
        /// vocabulary. Ownership is the query itself (spec 31). The template's
        /// configured default profile rides along for the 4.6 resolution chain.
        /// </summary>
        private static async Task<List<CompanyRow>> LoadCompaniesAsync(NpgsqlConnection conn, string userId)
        {
            var list = new List<CompanyRow>();
            using var cmd = new NpgsqlCommand(@"
                SELECT c.farmid, c.name, c.type, g.genericbusinesstemplate, tp.defaultbillingprofile
                  FROM spcompany_getbyuserid(p_userid => @U::text) c
                  LEFT JOIN genericcompanyprofiles g ON g.farmid = c.farmid
                  LEFT JOIN businesstemplatebillingprofiles tp ON tp.templatecode = g.genericbusinesstemplate
                 WHERE LOWER(COALESCE(c.role, 'admin')) = 'admin'
                 ORDER BY c.name", conn);
            cmd.Parameters.AddWithValue("@U", userId);
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new CompanyRow(r.GetString(0), r.GetString(1),
                    r.IsDBNull(2) ? "Poultry" : r.GetString(2),
                    r.IsDBNull(3) ? null : r.GetString(3),
                    r.IsDBNull(4) ? null : r.GetString(4)));
            return list;
        }

        private sealed record CompanyState(string? ProfileOverride, string Participation,
            decimal? ManualScale, decimal? CustomPrice, decimal? GrandfatheredPrice, DateTime? EvaluationUntilUtc);

        private static async Task<CompanyState> EnsureCompanyStateAsync(NpgsqlConnection conn, long accountId, string farmId)
        {
            using (var ins = new NpgsqlCommand(@"
                INSERT INTO companybillingstates (farmid, accountid)
                VALUES (@F, @A) ON CONFLICT (farmid) DO NOTHING", conn))
            {
                ins.Parameters.AddWithValue("@F", farmId);
                ins.Parameters.AddWithValue("@A", accountId);
                await ins.ExecuteNonQueryAsync();
            }
            using var cmd = new NpgsqlCommand(@"
                SELECT billingprofilecode, participationstatus, manualscalevalue,
                       custommonthlyprice, grandfatheredmonthlyprice, evaluationtrialenduntilutc
                  FROM companybillingstates WHERE farmid = @F", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            using var r = await cmd.ExecuteReaderAsync();
            await r.ReadAsync();
            return new CompanyState(
                r.IsDBNull(0) ? null : r.GetString(0),
                r.GetString(1),
                r.IsDBNull(2) ? null : r.GetDecimal(2),
                r.IsDBNull(3) ? null : r.GetDecimal(3),
                r.IsDBNull(4) ? null : r.GetDecimal(4),
                r.IsDBNull(5) ? null : r.GetDateTime(5));
        }

        private static async Task<decimal> MetricValueAsync(NpgsqlConnection conn, string metricType, string farmId, CompanyState state)
        {
            if (string.Equals(metricType, "ActiveBirdCount", StringComparison.OrdinalIgnoreCase))
            {
                using var cmd = new NpgsqlCommand("SELECT spplatformbilling_activebirds(@F)", conn);
                cmd.Parameters.AddWithValue("@F", farmId);
                var v = await cmd.ExecuteScalarAsync();
                return v is decimal d ? d : Convert.ToDecimal(v ?? 0);
            }
            // Livestock bills by animals alive in its groups (migration 466) -- the
            // same head count its pages show. Every livestock tier is starter
            // until an admin sets real tiers, so this never invents a charge.
            if (string.Equals(metricType, "ActiveAnimalCount", StringComparison.OrdinalIgnoreCase))
            {
                using var cmd = new NpgsqlCommand("SELECT spplatformbilling_activeanimals(@F)", conn);
                cmd.Parameters.AddWithValue("@F", farmId);
                var v = await cmd.ExecuteScalarAsync();
                return v is decimal d ? d : Convert.ToDecimal(v ?? 0);
            }
            // Water bills by production lines the COMPANY records (admin-app
            // spec 5/7) - operational data, read-only to billing. Until a
            // company records lines, the configured manual scale still applies
            // so nothing regresses.
            if (string.Equals(metricType, "ActiveProductionLines", StringComparison.OrdinalIgnoreCase))
            {
                using var cmd = new NpgsqlCommand("SELECT spplatformbilling_activewaterlines(@F)", conn);
                cmd.Parameters.AddWithValue("@F", farmId);
                var v = await cmd.ExecuteScalarAsync();
                var lines = v is decimal d ? d : Convert.ToDecimal(v ?? 0);
                return lines > 0 ? lines : state.ManualScale ?? 0m;
            }
            return state.ManualScale ?? 0m;
        }

        private async Task<CompanyBillingRowModel> EvaluateCompanyAsync(
            NpgsqlConnection conn, Config cfg, BillingAccountModel acct, CompanyRow company,
            string reason, DateTime periodStart, DateTime periodEnd,
            bool persistEvaluation = true, NpgsqlTransaction? tx = null)
        {
            var state = await EnsureCompanyStateAsync(conn, acct.Id, company.FarmId);
            // Resolution chain (4.6): company override > template default > family map.
            var profileCode = PlatformBillingRules.ResolveProfileCode(
                company.Family, state.ProfileOverride ?? company.TemplateDefaultProfile);
            var (profileName, metricType) = cfg.Profiles.TryGetValue(profileCode, out var p)
                ? p : (profileCode, "ManualScale");

            var row = new CompanyBillingRowModel
            {
                FarmId = company.FarmId,
                CompanyName = company.Name,
                CompanyFamily = company.Family,
                BusinessType = string.IsNullOrWhiteSpace(company.Template) ? company.Family : company.Template!,
                BillingProfileCode = profileCode,
                BillingProfileName = profileName,
                MetricType = metricType,
                CurrencyCode = acct.CurrencyCode,
                ParticipationStatus = state.Participation,
            };

            if (!string.Equals(state.Participation, "Active", StringComparison.OrdinalIgnoreCase)
                && !string.Equals(state.Participation, "EnterpriseContract", StringComparison.OrdinalIgnoreCase))
            {
                row.PricingStatus = "Exempt";   // Archived / Exempt / Suspended contribute no line (9.1/9.2)
                return row;
            }

            // A company still inside its own evaluation window (10.3) is shown
            // but not billed, and does NOT block the rest of the invoice.
            if (state.EvaluationUntilUtc.HasValue && state.EvaluationUntilUtc.Value > DateTime.UtcNow)
            {
                row.PricingStatus = "Evaluation";
                row.EvaluationUntilUtc = state.EvaluationUntilUtc;
                row.MetricValue = await MetricValueAsync(conn, metricType, company.FarmId, state);
                return row;
            }

            row.MetricValue = await MetricValueAsync(conn, metricType, company.FarmId, state);

            // Water with no recorded production lines and no configured scale is
            // a SETUP state, never a Starter bill (customer-app spec 18/20):
            // pricing can be fully configured while the company's scale is not.
            // It neither bills nor blocks the rest of the organization's invoice.
            if (string.Equals(metricType, "ActiveProductionLines", StringComparison.OrdinalIgnoreCase)
                && row.MetricValue <= 0 && !state.ManualScale.HasValue)
            {
                row.PricingStatus = "ScaleSetupRequired";
                return row;
            }

            row.TierCode = PlatformBillingRules.QualifyTier(cfg.TierRules, profileCode, row.MetricValue);
            row.TierName = row.TierCode != null && cfg.Tiers.TryGetValue(row.TierCode, out var t) ? t.Name : row.TierCode;

            long? entryId = null;
            if (state.CustomPrice.HasValue)
            {
                row.MonthlyAmount = PlatformBillingRules.Money(state.CustomPrice.Value);
                row.PricingStatus = "CustomPrice";
            }
            else if (state.GrandfatheredPrice.HasValue)
            {
                row.MonthlyAmount = PlatformBillingRules.Money(state.GrandfatheredPrice.Value);
                row.PricingStatus = "Grandfathered";
            }
            else if (row.TierCode != null)
            {
                var entry = PlatformBillingRules.ResolvePrice(cfg.Entries, row.TierCode, profileCode);
                var cyclePrice = entry is null ? null : PlatformBillingRules.CyclePrice(entry, acct.BillingCycle);
                if (entry != null && cyclePrice.HasValue)
                {
                    entryId = entry.Id;
                    row.MonthlyAmount = PlatformBillingRules.Money(cyclePrice.Value);
                    row.PricingStatus = "Resolved";
                }
                else
                {
                    row.PricingStatus = "PricingNotConfigured";  // never zero, never a guess (39)
                }
            }
            else
            {
                row.PricingStatus = "PricingNotConfigured";
            }

            if (!persistEvaluation) return row;

            using var ins = new NpgsqlCommand(@"
                INSERT INTO companybillingevaluations
                       (accountid, farmid, billingprofilecode, metrictype, metricvalue, tiercode,
                        marketcode, currencycode, pricebookentryid, monthlyamount, pricingstatus,
                        evaluationreason, billingperiodstart, billingperiodend)
                VALUES (@A, @F, @P, @MT, @MV, @T, @MK, @C, @E, @Amt, @PS, @R, @S, @En)
                RETURNING id", conn, tx);
            ins.Parameters.AddWithValue("@A", acct.Id);
            ins.Parameters.AddWithValue("@F", company.FarmId);
            ins.Parameters.AddWithValue("@P", profileCode);
            ins.Parameters.AddWithValue("@MT", metricType);
            ins.Parameters.AddWithValue("@MV", row.MetricValue);
            ins.Parameters.AddWithValue("@T", (object?)row.TierCode ?? DBNull.Value);
            ins.Parameters.AddWithValue("@MK", acct.MarketCode);
            ins.Parameters.AddWithValue("@C", acct.CurrencyCode);
            ins.Parameters.AddWithValue("@E", (object?)entryId ?? DBNull.Value);
            ins.Parameters.AddWithValue("@Amt", (object?)row.MonthlyAmount ?? DBNull.Value);
            ins.Parameters.AddWithValue("@PS", row.PricingStatus);
            ins.Parameters.AddWithValue("@R", reason);
            ins.Parameters.AddWithValue("@S", periodStart.Date);
            ins.Parameters.AddWithValue("@En", periodEnd.Date);
            row.EvaluationId = (long)(await ins.ExecuteScalarAsync())!;
            _log.LogInformation(
                "Billing evaluation {EvaluationId} for {FarmId}: {MetricValue} {MetricType} -> {TierCode} {Amount} {Currency} ({PricingStatus}, {Reason})",
                row.EvaluationId, company.FarmId, row.MetricValue, metricType,
                row.TierCode ?? "-", row.MonthlyAmount ?? 0m, acct.CurrencyCode, row.PricingStatus, reason);
            return row;
        }

        /// <summary>Monthly = calendar month; annual = twelve months from the month start (11.3).</summary>
        private static (DateTime Start, DateTime End) CurrentPeriod(string billingCycle)
        {
            var today = DateTime.UtcNow.Date;
            var start = new DateTime(today.Year, today.Month, 1);
            return string.Equals(billingCycle, "annual", StringComparison.OrdinalIgnoreCase)
                ? (start, start.AddYears(1).AddDays(-1))
                : (start, start.AddMonths(1).AddDays(-1));
        }

        // ------------------------------------------------------------------
        // Summary / preview / pending changes
        // ------------------------------------------------------------------

        public async Task<BillingSummaryModel> GetSummaryAsync(string userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            var cfg = await LoadConfigAsync(conn, acct.MarketCode);
            var (ps, pe) = CurrentPeriod(acct.BillingCycle);

            var companies = new List<CompanyBillingRowModel>();
            foreach (var c in await LoadCompaniesAsync(conn, userId))
                companies.Add(await EvaluateCompanyAsync(conn, cfg, acct, c, "Preview", ps, pe));

            var summary = new BillingSummaryModel
            {
                Account = acct,
                Companies = companies,
                // A free (billing-exempt) account is never charged and never enforced,
                // whatever the master switch says (553_James).
                EnforcementEnabled = cfg.BoolSetting("enforcementenabled") && !acct.BillingExempt,
                Preview = acct.BillingExempt
                    ? FreeAccountPreview(acct, companies, ps, pe)
                    : await BuildPreviewAsync(conn, cfg, acct, companies, ps, pe),
                PendingTierChanges = await PendingTierChangesAsync(conn, cfg, acct, companies, ps),
            };
            summary.Savings = await CustomerSavingsAsync(conn, acct, summary.Preview);

            // Full-lock enforcement (James, 2026-12-08): once the trial has ended
            // (or the account is PastDue), lock the app to the pay screen until
            // they subscribe. Only when enforcement is on, every company is priced
            // (so checkout can actually complete — "Poultry-only for now" falls out
            // of this naturally) and a balance is owed. Exempt accounts never lock
            // (EnforcementEnabled already excludes them).
            var trialExpired =
                (acct.Status == "Trial" && acct.TrialEndUtc.HasValue && acct.TrialEndUtc.Value <= DateTime.UtcNow)
                || acct.Status == "PastDue"
                || acct.Status == "Suspended";   // suspended for non-payment stays locked while a balance is owed
            summary.MustSubscribe = summary.EnforcementEnabled
                && trialExpired
                && !summary.Preview.HasUnpricedCompanies
                && summary.Preview.EstimatedAmountDue > 0m;

            return summary;
        }

        public async Task<string?> ResolveOwnerForFarmAsync(string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return null;
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            using var q = new NpgsqlCommand(
                "SELECT a.owneruserid FROM companybillingstates c JOIN organizationbillingaccounts a ON a.id = c.accountid WHERE c.farmid = @F LIMIT 1", conn);
            q.Parameters.AddWithValue("@F", farmId);
            return await q.ExecuteScalarAsync() as string;
        }

        /// <summary>
        /// Email ONE account the "trial ended — subscribe" reminder, unless they
        /// opted out. Includes a login-free unsubscribe link. Best-effort: failures
        /// are logged, never thrown. Records the send time in mustsubscribenotifiedutc.
        /// </summary>
        private async Task<bool> SendReminderEmailAsync(NpgsqlConnection conn, BillingAccountModel acct, decimal amountDue)
        {
            try
            {
                bool optedOut;
                using (var chk = new NpgsqlCommand(
                    "SELECT COALESCE(reminderoptout,false) FROM organizationbillingaccounts WHERE id = @A", conn))
                {
                    chk.Parameters.AddWithValue("@A", acct.Id);
                    optedOut = (bool)(await chk.ExecuteScalarAsync() ?? false);
                }
                if (optedOut) return false;

                var to = acct.BillingEmail;
                if (string.IsNullOrWhiteSpace(to))
                {
                    using var oc = new NpgsqlCommand("SELECT email FROM aspnetusers WHERE id = @U", conn);
                    oc.Parameters.AddWithValue("@U", acct.OwnerUserId);
                    to = await oc.ExecuteScalarAsync() as string;
                }
                if (string.IsNullOrWhiteSpace(to)) return false;

                var frontend = (_config["FrontendApp:BaseUrl"] ?? "https://poultrymaster.com").TrimEnd('/');
                var billingUrl = frontend + "/business-office/billing";
                var apiBase = (_config["PUBLIC_API_BASE_URL"] ?? "https://poultrymaster-farm-api-git-t6tn7geswq-ew.a.run.app").TrimEnd('/');
                var unsubUrl = $"{apiBase}/api/PlatformBilling/unsubscribe?u={Uri.EscapeDataString(acct.OwnerUserId)}&t={UnsubscribeToken(acct.OwnerUserId)}";
                var hello = string.IsNullOrWhiteSpace(acct.BillingContactName)
                    ? "Hello,"
                    : $"Hello {System.Net.WebUtility.HtmlEncode(acct.BillingContactName)},";
                var subject = "Your VisibilityCore trial has ended — subscribe to continue";
                var body =
                    $"<p>{hello}</p>" +
                    "<p>Your free trial of VisibilityCore has ended. To keep using your account, please subscribe.</p>" +
                    $"<p><strong>Amount due: {acct.CurrencyCode} {amountDue:N2}</strong></p>" +
                    $"<p><a href=\"{billingUrl}\">Subscribe now</a></p>" +
                    "<p>Your data is safe and nothing has been deleted — your account unlocks the moment your payment is confirmed.</p>" +
                    "<p>— VisibilityCore</p>" +
                    $"<p style=\"font-size:12px;color:#888;margin-top:24px\">Don't want these reminders? <a href=\"{unsubUrl}\">Unsubscribe</a>.</p>";

                await _email.SendAsync(new[] { to }, subject, body, isHtml: true);
                using (var upd = new NpgsqlCommand(
                    "UPDATE organizationbillingaccounts SET mustsubscribenotifiedutc = now() WHERE id = @A", conn))
                {
                    upd.Parameters.AddWithValue("@A", acct.Id);
                    await upd.ExecuteNonQueryAsync();
                }
                _log.LogInformation("Subscribe reminder sent to {To} for account {Account}", to, acct.Id);
                return true;
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Subscribe reminder could not be sent for account {Account}", acct.Id);
                return false;
            }
        }

        /// <summary>
        /// Scheduled pass (Cloud Scheduler, twice daily): email every account that
        /// currently MustSubscribe and has not opted out. The cadence is set by how
        /// often the scheduler calls this (2×/day), so each call sends at most one
        /// email per account. Stops automatically once they pay (no longer
        /// MustSubscribe) or opt out. (James 2026-12-09.)
        /// </summary>
        public async Task<int> SendDueRemindersAsync()
        {
            var owners = new List<string>();
            using (var conn = new NpgsqlConnection(_cs))
            {
                await conn.OpenAsync();
                using var q = new NpgsqlCommand(@"
                    SELECT owneruserid FROM organizationbillingaccounts
                     WHERE COALESCE(billingexempt,false) = false
                       AND COALESCE(reminderoptout,false) = false
                       AND ((status = 'Trial' AND trialendutc IS NOT NULL AND trialendutc <= now())
                            OR status = 'PastDue')", conn);
                using var r = await q.ExecuteReaderAsync();
                while (await r.ReadAsync()) owners.Add(r.GetString(0));
            }

            int sent = 0;
            foreach (var owner in owners)
            {
                try
                {
                    var summary = await GetSummaryAsync(owner);   // read-only
                    if (!summary.MustSubscribe) continue;
                    using var conn = new NpgsqlConnection(_cs);
                    await conn.OpenAsync();
                    var acct = await ReadAccountAsync(conn, owner);
                    if (acct is null) continue;
                    if (await SendReminderEmailAsync(conn, acct, summary.Preview.EstimatedAmountDue)) sent++;
                }
                catch (Exception ex) { _log.LogWarning(ex, "Reminder pass failed for {Owner}", owner); }
            }
            _log.LogInformation("Subscribe-reminder pass sent {Count} emails", sent);
            return sent;
        }

        /// <summary>Opt an org in or out of the subscription reminder emails.</summary>
        public async Task<(bool Ok, string Message)> SetReminderOptOutAsync(string ownerUserId, bool optOut)
        {
            if (string.IsNullOrWhiteSpace(ownerUserId)) return (false, "Unknown account.");
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            using var cmd = new NpgsqlCommand(
                "UPDATE organizationbillingaccounts SET reminderoptout = @O WHERE owneruserid = @U", conn);
            cmd.Parameters.AddWithValue("@O", optOut);
            cmd.Parameters.AddWithValue("@U", ownerUserId);
            var n = await cmd.ExecuteNonQueryAsync();
            return n > 0
                ? (true, optOut ? "Unsubscribed from subscription reminder emails." : "Reminder emails re-enabled.")
                : (false, "Account not found.");
        }

        /// <summary>Login-free unsubscribe token: HMAC of the owner id with the JWT secret.</summary>
        public string UnsubscribeToken(string ownerUserId)
        {
            var secret = _config["JWT:Secret"] ?? _config["Jwt:Secret"] ?? "visibilitycore-reminder-optout";
            using var h = new System.Security.Cryptography.HMACSHA256(System.Text.Encoding.UTF8.GetBytes(secret));
            var mac = h.ComputeHash(System.Text.Encoding.UTF8.GetBytes("unsub:" + ownerUserId));
            return Convert.ToHexString(mac).ToLowerInvariant();
        }

        public bool VerifyUnsubscribeToken(string ownerUserId, string token)
            => !string.IsNullOrWhiteSpace(ownerUserId) && !string.IsNullOrWhiteSpace(token)
               && System.Security.Cryptography.CryptographicOperations.FixedTimeEquals(
                    System.Text.Encoding.UTF8.GetBytes(UnsubscribeToken(ownerUserId)),
                    System.Text.Encoding.UTF8.GetBytes(token.Trim().ToLowerInvariant()));

        private async Task<BillPreviewModel> BuildPreviewAsync(NpgsqlConnection conn, Config cfg, BillingAccountModel acct,
            List<CompanyBillingRowModel> companies, DateTime ps, DateTime pe)
        {
            var billable = companies.Where(x => x.PricingStatus is "Resolved" or "CustomPrice" or "Grandfathered").ToList();
            var charges = await ComputeChargesAsync(conn, acct, cfg, billable, null);
            var creditsAvailable = await CreditsAvailableAsync(conn, acct.Id, null);
            var estCredit = Math.Min(creditsAvailable, charges.Total);

            // Once THIS period's invoice is issued, its balance is the truth for
            // what is still owed — it already reflects applied credit and any
            // payment (manual/offline or online). The recomputed total is only
            // the recurring price, so without this a recorded payment never
            // reduced the displayed bill. (James, 2026-12-08.)
            decimal amountPaid = 0m;
            decimal? issuedBalance = null;
            using (var q = new NpgsqlCommand(
                "SELECT amountpaid, balance FROM platforminvoices WHERE accountid = @A AND periodstart = @S", conn))
            {
                q.Parameters.AddWithValue("@A", acct.Id);
                q.Parameters.AddWithValue("@S", ps);
                using var r = await q.ExecuteReaderAsync();
                if (await r.ReadAsync()) { amountPaid = r.GetDecimal(0); issuedBalance = r.GetDecimal(1); }
            }
            var amountDue = issuedBalance ?? Math.Max(0m, charges.Total - estCredit);

            return new BillPreviewModel
            {
                Subtotal = charges.Subtotal,
                EligibleCompanyCount = billable.Count,
                DiscountPercent = charges.AutoPercent,
                DiscountAmount = charges.DiscountTotal,
                TaxRate = charges.TaxRate,
                TaxAmount = charges.TaxAmount,
                Total = charges.Total,
                CurrencyCode = acct.CurrencyCode,
                HasUnpricedCompanies = companies.Any(x => x.PricingStatus == "PricingNotConfigured"),
                PeriodStart = ps,
                PeriodEnd = pe,
                DiscountBreakdown = charges.Breakdown.Select(b => new DiscountLineModel { Id = b.Id, Name = b.Name, Amount = b.Amount }).ToList(),
                CreditsAvailable = creditsAvailable,
                EstimatedCreditApplied = issuedBalance is null ? estCredit : 0m,
                AmountPaid = amountPaid,
                EstimatedAmountDue = amountDue,
            };
        }

        /// <summary>A free (billing-exempt) account owes nothing — a zero bill,
        /// so the Business Office shows "Free access" instead of a price (553_James).</summary>
        private static BillPreviewModel FreeAccountPreview(BillingAccountModel acct,
            List<CompanyBillingRowModel> companies, DateTime ps, DateTime pe) => new()
        {
            Subtotal = 0m,
            EligibleCompanyCount = companies.Count(x => x.PricingStatus is "Resolved" or "CustomPrice" or "Grandfathered"),
            DiscountPercent = 0m,
            DiscountAmount = 0m,
            TaxRate = 0m,
            TaxAmount = 0m,
            Total = 0m,
            CurrencyCode = acct.CurrencyCode,
            HasUnpricedCompanies = false,
            PeriodStart = ps,
            PeriodEnd = pe,
            DiscountBreakdown = new List<DiscountLineModel>(),
            CreditsAvailable = 0m,
            EstimatedCreditApplied = 0m,
            EstimatedAmountDue = 0m,
        };

        /// <summary>
        /// Customer-safe savings breakdown (customer-app spec 23-26): the auto
        /// multi-company rule explained, each special discount/promotion with
        /// its expiry and remaining periods, and the account credit — never
        /// internal notes, never who created what.
        /// </summary>
        private static async Task<List<SavingsDetailModel>> CustomerSavingsAsync(
            NpgsqlConnection conn, BillingAccountModel acct, BillPreviewModel preview)
        {
            var list = new List<SavingsDetailModel>();
            var byId = preview.DiscountBreakdown.ToDictionary(x => x.Id, x => x.Amount);

            if (byId.TryGetValue(0, out var autoAmt) && autoAmt > 0)
                list.Add(new SavingsDetailModel
                {
                    Kind = "MultiCompany",
                    Name = "Multi-company savings",
                    DiscountType = "Percentage",
                    Value = preview.DiscountPercent,
                    AmountThisPeriod = autoAmt,
                    Explanation = $"Applied because {preview.EligibleCompanyCount} eligible paid companies are included in your VisibilityCore subscription.",
                });

            using (var q = new NpgsqlCommand(@"
                SELECT d.id, d.name, d.discounttype, d.value, d.enddate, d.durationperiods, d.promotionid,
                       (SELECT COUNT(*) FROM platformdiscountapplications a WHERE a.discountid = d.id)
                  FROM platformdiscounts d
                 WHERE d.accountid = @A AND d.active AND d.revokedatutc IS NULL
                   AND d.startdate <= CURRENT_DATE
                   AND (d.enddate IS NULL OR d.enddate >= CURRENT_DATE)
                   AND (d.durationperiods IS NULL OR
                        (SELECT COUNT(*) FROM platformdiscountapplications a WHERE a.discountid = d.id) < d.durationperiods)
                 ORDER BY d.id", conn))
            {
                q.Parameters.AddWithValue("@A", acct.Id);
                using var r = await q.ExecuteReaderAsync();
                while (await r.ReadAsync())
                {
                    var id = r.GetInt64(0);
                    var duration = r.IsDBNull(5) ? (int?)null : r.GetInt32(5);
                    var applied = r.GetInt32(7);
                    list.Add(new SavingsDetailModel
                    {
                        Kind = r.IsDBNull(6) ? "Discount" : "Promotion",
                        Name = r.GetString(1),
                        DiscountType = r.GetString(2),
                        Value = r.GetDecimal(3),
                        AmountThisPeriod = byId.TryGetValue(id, out var amt) ? amt : 0m,
                        EndDate = r.IsDBNull(4) ? null : r.GetDateTime(4),
                        RemainingPeriods = duration.HasValue ? Math.Max(0, duration.Value - applied) : null,
                    });
                }
            }

            if ((preview.EstimatedCreditApplied) > 0)
                list.Add(new SavingsDetailModel
                {
                    Kind = "Credit",
                    Name = "Account credit",
                    AmountThisPeriod = preview.EstimatedCreditApplied,
                    Explanation = $"Remaining credit after this bill: {acct.CurrencyCode} {(preview.CreditsAvailable - preview.EstimatedCreditApplied):N2}.",
                });
            return list;
        }

        /// <summary>
        /// Monthly ↔ annual comparison, backend-computed (customer-app spec 8/9).
        /// Evaluates nothing persistently and changes nothing; the switch itself
        /// stays SetBillingCycleAsync, effective next billing period.
        /// </summary>
        public async Task<CyclePreviewModel?> PreviewBillingCycleAsync(string userId, string cycle)
        {
            cycle = string.Equals(cycle, "annual", StringComparison.OrdinalIgnoreCase) ? "annual" : "monthly";
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await ReadAccountAsync(conn, userId);
            if (acct is null) return null;
            var cfg = await LoadConfigAsync(conn, acct.MarketCode);

            var target = new BillingAccountModel
            {
                Id = acct.Id, OwnerUserId = acct.OwnerUserId, MarketCode = acct.MarketCode,
                CurrencyCode = acct.CurrencyCode, Status = acct.Status, BillingCycle = cycle,
            };

            var (cps, cpe) = CurrentPeriod(acct.BillingCycle);
            var (tps, tpe) = CurrentPeriod(cycle);
            var currentRows = new List<CompanyBillingRowModel>();
            var targetRows = new List<CompanyBillingRowModel>();
            foreach (var c in await LoadCompaniesAsync(conn, userId))
            {
                currentRows.Add(await EvaluateCompanyAsync(conn, cfg, acct, c, "CyclePreview", cps, cpe, persistEvaluation: false));
                targetRows.Add(await EvaluateCompanyAsync(conn, cfg, target, c, "CyclePreview", tps, tpe, persistEvaluation: false));
            }
            var missing = targetRows
                .Where(x => x.PricingStatus == "PricingNotConfigured")
                .Where(x => currentRows.FirstOrDefault(y => y.FarmId == x.FarmId)?.PricingStatus is "Resolved" or "CustomPrice" or "Grandfathered")
                .Select(x => x.CompanyName).ToList();

            return new CyclePreviewModel
            {
                CurrentCycle = acct.BillingCycle,
                TargetCycle = cycle,
                Current = await BuildPreviewAsync(conn, cfg, acct, currentRows, cps, cpe),
                Target = await BuildPreviewAsync(conn, cfg, target, targetRows, tps, tpe),
                MissingPrices = missing,
                EffectiveDate = cpe.AddDays(1),
            };
        }

        private sealed record ChargeResult(decimal Subtotal, decimal DiscountTotal, decimal TaxRate, decimal TaxAmount,
            decimal Total, decimal AutoPercent, string? AutoRuleText, List<AppliedDiscount> Breakdown);

        /// <summary>
        /// ONE discount pipeline for preview and invoice (admin-app spec 23/24):
        /// company/profile-scoped special discounts shape their own lines first,
        /// then the automatic multi-company rule and organization-scoped
        /// specials stack deterministically (PlatformBillingRules.ApplyDiscountStack),
        /// then tax. Every applied discount lands in the breakdown by name.
        /// </summary>
        private async Task<ChargeResult> ComputeChargesAsync(NpgsqlConnection conn, BillingAccountModel acct, Config cfg,
            List<CompanyBillingRowModel> billable, NpgsqlTransaction? tx,
            (string Name, string Type, decimal Value, string Scope, string? FarmId, string? ProfileCode, bool Stackable, int Priority)? proposed = null)
        {
            var sub = PlatformBillingRules.Money(billable.Sum(x => x.MonthlyAmount ?? 0m));
            var breakdown = new List<AppliedDiscount>();

            // Applicable special discounts: active, unrevoked, inside their
            // date window, with billing periods still remaining (spec 25).
            var specials = new List<(long Id, string Name, string Type, decimal Value, string Scope, string? FarmId, string? ProfileCode, bool Stackable, int Priority)>();
            using (var q = new NpgsqlCommand(@"
                SELECT d.id, d.name, d.discounttype, d.value, d.scope, d.farmid, d.profilecode, d.stackable, d.priority
                  FROM platformdiscounts d
                 WHERE d.accountid = @A AND d.active AND d.revokedatutc IS NULL
                   AND d.startdate <= CURRENT_DATE
                   AND (d.enddate IS NULL OR d.enddate >= CURRENT_DATE)
                   AND (d.durationperiods IS NULL OR
                        (SELECT COUNT(*) FROM platformdiscountapplications a WHERE a.discountid = d.id) < d.durationperiods)
                 ORDER BY d.priority, d.id", conn, tx))
            {
                q.Parameters.AddWithValue("@A", acct.Id);
                using var r = await q.ExecuteReaderAsync();
                while (await r.ReadAsync())
                    specials.Add((r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetDecimal(3), r.GetString(4),
                        r.IsDBNull(5) ? null : r.GetString(5), r.IsDBNull(6) ? null : r.GetString(6),
                        r.GetBoolean(7), r.GetInt32(8)));
            }

            // A PROPOSED discount (admin preview, spec 23) rides the same
            // pipeline under id -1 and is never persisted.
            if (proposed is { } pr)
                specials.Add((-1, pr.Name, pr.Type, pr.Value, pr.Scope, pr.FarmId, pr.ProfileCode, pr.Stackable, pr.Priority));

            // Company/profile-scoped: only the matching line is reduced (spec 22).
            var lineDiscount = 0m;
            foreach (var d in specials.Where(x => !string.Equals(x.Scope, "Organization", StringComparison.OrdinalIgnoreCase)))
            {
                var lines = billable.Where(b =>
                    (string.Equals(d.Scope, "Company", StringComparison.OrdinalIgnoreCase) && b.FarmId == d.FarmId) ||
                    (string.Equals(d.Scope, "Profile", StringComparison.OrdinalIgnoreCase)
                        && string.Equals(b.BillingProfileCode, d.ProfileCode, StringComparison.OrdinalIgnoreCase)))
                    .Sum(b => b.MonthlyAmount ?? 0m);
                if (lines <= 0) continue;
                var amt = d.Type.Equals("Fixed", StringComparison.OrdinalIgnoreCase)
                    ? Math.Min(PlatformBillingRules.Money(d.Value), lines)
                    : PlatformBillingRules.Money(lines * d.Value / 100m);
                if (amt <= 0) continue;
                breakdown.Add(new AppliedDiscount(d.Id, d.Name, amt));
                lineDiscount += amt;
            }

            // Organization level: automatic multi-company rule + org-scoped specials.
            var auto = PlatformBillingRules.PickDiscount(cfg.Discounts, billable.Count);
            var orgList = new List<SpecialDiscount>();
            if (auto is not null && auto.Percent > 0)
                orgList.Add(new SpecialDiscount(0, auto.Name ?? $"Multi-company discount ({auto.MinCompanies}+ companies)",
                    "Percentage", auto.Percent, auto.Stackable, auto.Priority));
            foreach (var d in specials.Where(x => string.Equals(x.Scope, "Organization", StringComparison.OrdinalIgnoreCase)))
                orgList.Add(new SpecialDiscount(d.Id, d.Name, d.Type, d.Value, d.Stackable, d.Priority));

            var adjusted = sub - lineDiscount;
            var orgApplied = PlatformBillingRules.ApplyDiscountStack(adjusted, orgList);
            breakdown.AddRange(orgApplied);

            var discountTotal = PlatformBillingRules.Money(lineDiscount + orgApplied.Sum(x => x.Amount));
            if (discountTotal > sub) discountTotal = sub;
            var taxRate = cfg.DecSetting("taxratepercent", 0m);
            var taxable = sub - discountTotal;
            var tax = PlatformBillingRules.Money(taxable * taxRate / 100m);
            var autoApplied = orgApplied.FirstOrDefault(x => x.Id == 0);
            return new ChargeResult(sub, discountTotal, taxRate, tax, PlatformBillingRules.Money(taxable + tax),
                autoApplied is not null ? auto!.Percent : 0m,
                auto is null ? null : $"min {auto.MinCompanies} companies -> {auto.Percent}%",
                breakdown);
        }

        /// <summary>Unused, unexpired account credit (admin-app spec 26/27).</summary>
        private static async Task<decimal> CreditsAvailableAsync(NpgsqlConnection conn, long accountId, NpgsqlTransaction? tx)
        {
            using var q = new NpgsqlCommand(@"
                SELECT COALESCE(SUM(c.amount - COALESCE(u.used, 0)), 0)
                  FROM platformaccountcredits c
                  LEFT JOIN (SELECT creditid, SUM(amount) AS used FROM platformcreditapplications GROUP BY creditid) u
                    ON u.creditid = c.id
                 WHERE c.accountid = @A AND c.revokedatutc IS NULL
                   AND (c.expiresatutc IS NULL OR c.expiresatutc > now() AT TIME ZONE 'utc')
                   AND c.amount > COALESCE(u.used, 0)", conn, tx);
            q.Parameters.AddWithValue("@A", accountId);
            var v = await q.ExecuteScalarAsync();
            return v is decimal d ? d : 0m;
        }

        /// <summary>
        /// "Your operation now qualifies for Growth…" (spec 5.3/30): a change
        /// is pending when the tier evaluated NOW differs from the tier this
        /// company was last INVOICED at. Recorded once per period as a
        /// TierChangeScheduled event so support can see when the customer was
        /// told.
        /// </summary>
        private async Task<List<PendingTierChangeModel>> PendingTierChangesAsync(
            NpgsqlConnection conn, Config cfg, BillingAccountModel acct,
            List<CompanyBillingRowModel> companies, DateTime periodStart)
        {
            var changes = new List<PendingTierChangeModel>();
            foreach (var c in companies.Where(x => x.TierCode != null && x.PricingStatus == "Resolved"))
            {
                string? invoicedTier = null;
                using (var q = new NpgsqlCommand(@"
                    SELECT tiercode FROM companybillingevaluations
                     WHERE farmid = @F AND evaluationreason = 'InvoiceGeneration' AND tiercode IS NOT NULL
                     ORDER BY evaluatedatutc DESC LIMIT 1", conn))
                {
                    q.Parameters.AddWithValue("@F", c.FarmId);
                    invoicedTier = await q.ExecuteScalarAsync() as string;
                }
                if (invoicedTier is null || string.Equals(invoicedTier, c.TierCode, StringComparison.OrdinalIgnoreCase))
                    continue;

                var effective = CurrentPeriod(acct.BillingCycle).Start >= periodStart
                    ? periodStart : CurrentPeriod(acct.BillingCycle).Start;
                changes.Add(new PendingTierChangeModel
                {
                    FarmId = c.FarmId,
                    CompanyName = c.CompanyName,
                    FromTierName = cfg.Tiers.TryGetValue(invoicedTier, out var ft) ? ft.Name : invoicedTier,
                    ToTierName = c.TierName ?? c.TierCode!,
                    EffectiveDate = effective,
                });

                var reference = $"{c.FarmId}:{periodStart:yyyyMM}";
                using var exists = new NpgsqlCommand(@"
                    SELECT 1 FROM billingevents
                     WHERE eventtype = 'TierChangeScheduled' AND reference = @R LIMIT 1", conn);
                exists.Parameters.AddWithValue("@R", reference);
                if (await exists.ExecuteScalarAsync() is null)
                    await LogEventAsync(conn, acct.Id, c.FarmId, "TierChangeScheduled",
                        invoicedTier, c.TierCode, "system", reference);
            }
            return changes;
        }

        public async Task<PricingExplainModel?> ExplainAsync(string userId, string farmId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            var cfg = await LoadConfigAsync(conn, acct.MarketCode);

            using var cmd = new NpgsqlCommand(@"
                SELECT e.billingprofilecode, e.metrictype, e.metricvalue, e.tiercode,
                       e.monthlyamount, e.currencycode, e.pricingstatus, e.evaluatedatutc, f.name
                  FROM companybillingevaluations e
                  JOIN farms f ON f.farmid = e.farmid
                 WHERE e.accountid = @A AND e.farmid = @F
                 ORDER BY e.evaluatedatutc DESC LIMIT 1", conn);
            cmd.Parameters.AddWithValue("@A", acct.Id);
            cmd.Parameters.AddWithValue("@F", farmId);
            using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;

            var profile = r.GetString(0);
            var tierCode = r.IsDBNull(3) ? null : r.GetString(3);
            var model = new PricingExplainModel
            {
                FarmId = farmId,
                CompanyName = r.GetString(8),
                BillingProfileName = cfg.Profiles.TryGetValue(profile, out var p) ? p.Name : profile,
                MetricType = r.GetString(1),
                MetricValue = r.GetDecimal(2),
                TierName = tierCode != null && cfg.Tiers.TryGetValue(tierCode, out var t) ? t.Name : tierCode,
                MonthlyAmount = r.IsDBNull(4) ? null : r.GetDecimal(4),
                CurrencyCode = r.GetString(5),
                PricingStatus = r.GetString(6),
                EvaluatedAtUtc = r.GetDateTime(7),
                MarketName = cfg.Markets.TryGetValue(acct.MarketCode, out var mk) ? mk.Name : acct.MarketCode,
            };

            var next = cfg.TierRules
                .Where(x => x.ProfileCode.Equals(profile, StringComparison.OrdinalIgnoreCase)
                            && x.MinValue > model.MetricValue)
                .OrderBy(x => x.MinValue).FirstOrDefault();
            if (next != null)
            {
                model.NextTierAtValue = next.MinValue;
                model.NextTierName = cfg.Tiers.TryGetValue(next.TierCode, out var nt) ? nt.Name : next.TierCode;
            }
            return model;
        }

        // ------------------------------------------------------------------
        // Invoices
        // ------------------------------------------------------------------

        public async Task<List<PlatformInvoiceModel>> GetInvoicesAsync(string userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);

            var list = new List<PlatformInvoiceModel>();
            using (var cmd = new NpgsqlCommand(@"
                SELECT id, invoicenumber, currencycode, periodstart, periodend, issuedate, duedate,
                       subtotal, discountamount, taxamount, totalamount, amountpaid, balance, status,
                       creditapplied, discountbreakdown
                  FROM platforminvoices WHERE accountid = @A ORDER BY periodstart DESC", conn))
            {
                cmd.Parameters.AddWithValue("@A", acct.Id);
                using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync())
                    list.Add(new PlatformInvoiceModel
                    {
                        Id = r.GetInt64(0),
                        InvoiceNumber = r.GetString(1),
                        CurrencyCode = r.GetString(2),
                        PeriodStart = r.GetDateTime(3),
                        PeriodEnd = r.GetDateTime(4),
                        IssueDate = r.GetDateTime(5),
                        DueDate = r.GetDateTime(6),
                        Subtotal = r.GetDecimal(7),
                        DiscountAmount = r.GetDecimal(8),
                        TaxAmount = r.GetDecimal(9),
                        TotalAmount = r.GetDecimal(10),
                        AmountPaid = r.GetDecimal(11),
                        Balance = r.GetDecimal(12),
                        Status = r.GetString(13),
                        CreditApplied = r.GetDecimal(14),
                        DiscountBreakdown = r.IsDBNull(15) ? null : r.GetString(15),
                    });
            }
            foreach (var inv in list)
            {
                using var lc = new NpgsqlCommand(@"
                    SELECT farmid, description, tiercode, metricvalue, metrictype, unitprice, lineamount
                      FROM platforminvoicelines WHERE invoiceid = @I ORDER BY id", conn);
                lc.Parameters.AddWithValue("@I", inv.Id);
                using var lr = await lc.ExecuteReaderAsync();
                while (await lr.ReadAsync())
                    inv.Lines.Add(new PlatformInvoiceLineModel
                    {
                        FarmId = lr.IsDBNull(0) ? null : lr.GetString(0),
                        Description = lr.GetString(1),
                        TierCode = lr.IsDBNull(2) ? null : lr.GetString(2),
                        MetricValue = lr.IsDBNull(3) ? null : lr.GetDecimal(3),
                        MetricType = lr.IsDBNull(4) ? null : lr.GetString(4),
                        UnitPrice = lr.GetDecimal(5),
                        LineAmount = lr.GetDecimal(6),
                    });
            }
            return list;
        }

        private async Task<(long Id, string Number, decimal Balance, string Status)> EnsureCurrentInvoiceAsync(
            NpgsqlConnection conn, BillingAccountModel acct, Config cfg)
        {
            var (ps, pe) = CurrentPeriod(acct.BillingCycle);

            async Task<(long, string, decimal, string)?> ReadExistingAsync()
            {
                using var q = new NpgsqlCommand(@"
                    SELECT id, invoicenumber, balance, status FROM platforminvoices
                     WHERE accountid = @A AND periodstart = @S", conn);
                q.Parameters.AddWithValue("@A", acct.Id);
                q.Parameters.AddWithValue("@S", ps);
                using var r = await q.ExecuteReaderAsync();
                if (await r.ReadAsync())
                    return (r.GetInt64(0), r.GetString(1), r.GetDecimal(2), r.GetString(3));
                return null;
            }

            if (await ReadExistingAsync() is { } existing) return existing;

            using var tx = await conn.BeginTransactionAsync();

            var companies = new List<CompanyBillingRowModel>();
            foreach (var c in await LoadCompaniesAsync(conn, acct.OwnerUserId))
                companies.Add(await EvaluateCompanyAsync(conn, cfg, acct, c, "InvoiceGeneration", ps, pe,
                    persistEvaluation: true, (NpgsqlTransaction)tx));

            var billable = companies.Where(x => x.PricingStatus is "Resolved" or "CustomPrice" or "Grandfathered").ToList();
            if (companies.Any(x => x.PricingStatus == "PricingNotConfigured"))
                throw new InvalidOperationException(
                    "Pricing for one of your business types is being finalized. Please contact VisibilityCore support.");
            if (billable.Count == 0)
                throw new InvalidOperationException("There are no billable companies on this account yet.");

            var charges = await ComputeChargesAsync(conn, acct, cfg, billable, (NpgsqlTransaction)tx);
            var (sub, disc, tax, total) = (charges.Subtotal, charges.DiscountTotal, charges.TaxAmount, charges.Total);
            var taxRate = charges.TaxRate;
            var breakdownText = charges.Breakdown.Count == 0 ? null
                : string.Join("; ", charges.Breakdown.Select(b => $"{b.Name}: -{b.Amount:0.00}"));
            var number = PlatformBillingRules.InvoiceNumber(acct.Id, ps);

            long invoiceId;
            using (var ins = new NpgsqlCommand(@"
                INSERT INTO platforminvoices
                       (invoicenumber, accountid, marketcode, currencycode, periodstart, periodend,
                        issuedate, duedate, subtotal, discountrulesnapshot, eligiblecompanycount,
                        discountpercent, discountamount, taxrate, taxamount, totalamount, amountpaid, balance, status,
                        discountbreakdown)
                VALUES (@N, @A, @MK, @C, @S, @E, CURRENT_DATE, CURRENT_DATE + 7, @Sub, @DR, @EC,
                        @DP, @DA, @TR, @TA, @Tot, 0, @Tot, 'Open', @DB)
                ON CONFLICT (accountid, periodstart) DO NOTHING
                RETURNING id", conn, (NpgsqlTransaction)tx))
            {
                ins.Parameters.AddWithValue("@N", number);
                ins.Parameters.AddWithValue("@A", acct.Id);
                ins.Parameters.AddWithValue("@MK", acct.MarketCode);
                ins.Parameters.AddWithValue("@C", acct.CurrencyCode);
                ins.Parameters.AddWithValue("@S", ps);
                ins.Parameters.AddWithValue("@E", pe);
                ins.Parameters.AddWithValue("@Sub", sub);
                ins.Parameters.AddWithValue("@DR", (object?)charges.AutoRuleText ?? DBNull.Value);
                ins.Parameters.AddWithValue("@EC", billable.Count);
                ins.Parameters.AddWithValue("@DP", charges.AutoPercent);
                ins.Parameters.AddWithValue("@DB", (object?)breakdownText ?? DBNull.Value);
                ins.Parameters.AddWithValue("@DA", disc);
                ins.Parameters.AddWithValue("@TR", taxRate);
                ins.Parameters.AddWithValue("@TA", tax);
                ins.Parameters.AddWithValue("@Tot", total);
                var idObj = await ins.ExecuteScalarAsync();
                if (idObj is null)
                {
                    await tx.RollbackAsync();
                    return (await ReadExistingAsync())!.Value;
                }
                invoiceId = (long)idObj;
            }

            foreach (var b in billable)
            {
                using var line = new NpgsqlCommand(@"
                    INSERT INTO platforminvoicelines
                           (invoiceid, farmid, description, billingprofilecode, metrictype,
                            metricvalue, tiercode, quantity, unitprice, lineamount, evaluationid)
                    VALUES (@I, @F, @D, @P, @MT, @MV, @T, 1, @U, @L, @E)", conn, (NpgsqlTransaction)tx);
                line.Parameters.AddWithValue("@I", invoiceId);
                line.Parameters.AddWithValue("@F", b.FarmId);
                line.Parameters.AddWithValue("@D", $"{b.CompanyName} — {b.TierName ?? "Custom"}");
                line.Parameters.AddWithValue("@P", b.BillingProfileCode);
                line.Parameters.AddWithValue("@MT", b.MetricType);
                line.Parameters.AddWithValue("@MV", b.MetricValue);
                line.Parameters.AddWithValue("@T", (object?)b.TierCode ?? DBNull.Value);
                line.Parameters.AddWithValue("@U", b.MonthlyAmount ?? 0m);
                line.Parameters.AddWithValue("@L", b.MonthlyAmount ?? 0m);
                line.Parameters.AddWithValue("@E", (object?)b.EvaluationId ?? DBNull.Value);
                await line.ExecuteNonQueryAsync();
            }

            // Which special discounts shaped THIS invoice — the audit trail
            // behind "invoices remaining" and spec 28's "invoices affected".
            foreach (var b in charges.Breakdown.Where(x => x.Id > 0))
            {
                using var app = new NpgsqlCommand(@"
                    INSERT INTO platformdiscountapplications (discountid, invoiceid, amount)
                    VALUES (@D, @I, @Amt) ON CONFLICT (discountid, invoiceid) DO NOTHING", conn, (NpgsqlTransaction)tx);
                app.Parameters.AddWithValue("@D", b.Id);
                app.Parameters.AddWithValue("@I", invoiceId);
                app.Parameters.AddWithValue("@Amt", b.Amount);
                await app.ExecuteNonQueryAsync();
            }

            // Account credits offset what the customer owes, oldest first
            // (admin-app spec 27). Consumed credits are never deleted — the
            // application rows are the ledger. A fully covered invoice is Paid
            // without a provider charge.
            var creditApplied = 0m;
            using (var cq = new NpgsqlCommand(@"
                SELECT c.id, c.amount - COALESCE(u.used, 0)
                  FROM platformaccountcredits c
                  LEFT JOIN (SELECT creditid, SUM(amount) AS used FROM platformcreditapplications GROUP BY creditid) u
                    ON u.creditid = c.id
                 WHERE c.accountid = @A AND c.revokedatutc IS NULL
                   AND (c.expiresatutc IS NULL OR c.expiresatutc > now() AT TIME ZONE 'utc')
                   AND c.amount > COALESCE(u.used, 0)
                 ORDER BY c.issuedatutc", conn, (NpgsqlTransaction)tx))
            {
                cq.Parameters.AddWithValue("@A", acct.Id);
                var available = new List<(long Id, decimal Remaining)>();
                using (var cr = await cq.ExecuteReaderAsync())
                    while (await cr.ReadAsync()) available.Add((cr.GetInt64(0), cr.GetDecimal(1)));

                foreach (var (cid, remaining) in available)
                {
                    if (creditApplied >= total) break;
                    var take = Math.Min(remaining, total - creditApplied);
                    if (take <= 0) continue;
                    using var capp = new NpgsqlCommand(@"
                        INSERT INTO platformcreditapplications (creditid, invoiceid, amount)
                        VALUES (@C, @I, @Amt)", conn, (NpgsqlTransaction)tx);
                    capp.Parameters.AddWithValue("@C", cid);
                    capp.Parameters.AddWithValue("@I", invoiceId);
                    capp.Parameters.AddWithValue("@Amt", take);
                    await capp.ExecuteNonQueryAsync();
                    creditApplied += take;
                }
            }
            var balanceAfterCredit = total - creditApplied;
            var statusAfterCredit = balanceAfterCredit <= 0m ? "Paid" : "Open";
            if (creditApplied > 0m)
            {
                using var up = new NpgsqlCommand(@"
                    UPDATE platforminvoices
                       SET creditapplied = @CA, balance = @B, status = @St
                     WHERE id = @I", conn, (NpgsqlTransaction)tx);
                up.Parameters.AddWithValue("@CA", creditApplied);
                up.Parameters.AddWithValue("@B", balanceAfterCredit);
                up.Parameters.AddWithValue("@St", statusAfterCredit);
                up.Parameters.AddWithValue("@I", invoiceId);
                await up.ExecuteNonQueryAsync();
                await LogEventAsync(conn, acct.Id, null, "CreditApplied", null,
                    $"{creditApplied:0.00} {acct.CurrencyCode} -> {number}", acct.OwnerUserId, null, (NpgsqlTransaction)tx);
            }

            await LogEventAsync(conn, acct.Id, null, "InvoiceGenerated", null, number, acct.OwnerUserId, null, (NpgsqlTransaction)tx);
            await tx.CommitAsync();
            _log.LogInformation("Invoice {Number} generated for account {AccountId}: {Total} {Currency} (credit {Credit})",
                number, acct.Id, total, acct.CurrencyCode, creditApplied);
            return (invoiceId, number, balanceAfterCredit, statusAfterCredit);
        }

        // ------------------------------------------------------------------
        // Checkout + settlement (through the provider seam)
        // ------------------------------------------------------------------

        public async Task<StartCheckoutResponse> StartCheckoutAsync(StartCheckoutRequest req)
        {
            if (string.IsNullOrWhiteSpace(req.UserId) || string.IsNullOrWhiteSpace(req.SuccessUrl)
                || string.IsNullOrWhiteSpace(req.FailureUrl))
                return new StartCheckoutResponse { Success = false, Message = "userId, successUrl and failureUrl are required." };

            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, req.UserId);

            // Free (billing-exempt) accounts owe nothing — nothing to pay for (553_James).
            if (acct.BillingExempt)
                return new StartCheckoutResponse { Success = false, Message = "This account has free access — there is nothing to pay." };

            var cfg = await LoadConfigAsync(conn, acct.MarketCode);

            if (!cfg.Markets.TryGetValue(acct.MarketCode, out var market) || !market.Active)
                return new StartCheckoutResponse { Success = false, Message = $"Billing market {acct.MarketCode} is not open yet." };
            if (!string.Equals(market.Provider, _provider.Name, StringComparison.OrdinalIgnoreCase))
                return new StartCheckoutResponse { Success = false, Message = "No payment provider is configured for this market yet." };
            if (!_provider.IsConfigured)
                return new StartCheckoutResponse { Success = false, Message = $"{_provider.Name} is not configured on this service (PAYSTACK_SECRET_KEY)." };

            (long Id, string Number, decimal Balance, string Status) invoice;
            try { invoice = await EnsureCurrentInvoiceAsync(conn, acct, cfg); }
            catch (InvalidOperationException ex)
            { return new StartCheckoutResponse { Success = false, Message = ex.Message }; }

            if (invoice.Balance <= 0m || invoice.Status == "Paid")
                return new StartCheckoutResponse { Success = false, Message = "This period's invoice is already settled." };

            var reference = $"{invoice.Number}-{Guid.NewGuid():N}"[..40];
            var checkout = await _provider.CreateCheckoutAsync(
                acct.BillingEmail ?? "billing@visibilitycore.com",
                PlatformBillingRules.ToMinorUnits(invoice.Balance, acct.CurrencyCode),
                acct.CurrencyCode, reference, req.SuccessUrl, req.FailureUrl, invoice.Number, acct.Id);
            if (!checkout.Ok)
                return new StartCheckoutResponse { Success = false, Message = checkout.Message };

            using (var upd = new NpgsqlCommand(
                "UPDATE platforminvoices SET externalreference = @R WHERE id = @I", conn))
            {
                upd.Parameters.AddWithValue("@R", reference);
                upd.Parameters.AddWithValue("@I", invoice.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, "CheckoutInitiated", null, reference, req.UserId, null);
            _log.LogInformation("Checkout {Reference} started for invoice {Number}", reference, invoice.Number);

            return new StartCheckoutResponse
            {
                Success = true,
                CheckoutUrl = checkout.CheckoutUrl,
                Reference = reference,
                InvoiceNumber = invoice.Number,
                Amount = invoice.Balance,
                CurrencyCode = acct.CurrencyCode,
            };
        }

        public async Task<(bool Ok, string Message)> VerifyAndSettleAsync(string userId, string reference)
        {
            if (!_provider.IsConfigured) return (false, "Payment provider is not configured on this service.");
            var charge = await _provider.VerifyAsync(reference);
            if (!charge.Ok) return (false, charge.Message ?? "Verification failed.");
            return await SettleAsync(charge.ExternalPaymentId, charge.Reference, charge.AmountMinor,
                charge.Currency, charge.PaidAtUtc, charge.MethodSummary,
                customerId: charge.CustomerId, paymentMethodId: charge.PaymentMethodId,
                cardBrand: charge.CardBrand, cardLast4: charge.CardLast4,
                cardExpMonth: charge.CardExpMonth, cardExpYear: charge.CardExpYear);
        }

        private async Task<(bool Ok, string Message)> SettleAsync(
            string? externalPaymentId, string reference, long amountMinor, string currency,
            DateTime paidAtUtc, string? methodSummary, string? providerOverride = null,
            string? customerId = null, string? paymentMethodId = null,
            string? cardBrand = null, string? cardLast4 = null, int? cardExpMonth = null, int? cardExpYear = null)
        {
            // providerOverride lets an admin post an OUT-OF-BAND payment (e.g. MoMo
            // received directly) as provider 'manual' while the account's own
            // configured provider is left untouched (553_James).
            var paymentProvider = providerOverride ?? _provider.Name;
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            using var tx = await conn.BeginTransactionAsync();

            // References are "<invoicenumber>-<guid>": the fallback match means a
            // payment settles even when a SECOND checkout attempt replaced the
            // invoice's stored reference (Part 60, duplicate checkout).
            var numberFromRef = PlatformBillingRules.InvoiceNumberFromReference(reference);

            long invoiceId; long accountId; string number; string curr; long paymentId;
            using (var q = new NpgsqlCommand(@"
                SELECT id, accountid, invoicenumber, currencycode
                  FROM platforminvoices
                 WHERE externalreference = @R OR invoicenumber = @N
                 ORDER BY (externalreference = @R) DESC
                 LIMIT 1
                 FOR UPDATE", conn, (NpgsqlTransaction)tx))
            {
                q.Parameters.AddWithValue("@R", reference);
                q.Parameters.AddWithValue("@N", numberFromRef);
                using var r = await q.ExecuteReaderAsync();
                if (!await r.ReadAsync()) return (false, $"No invoice matches reference {reference}.");
                invoiceId = r.GetInt64(0); accountId = r.GetInt64(1);
                number = r.GetString(2); curr = r.GetString(3);
            }

            var amount = PlatformBillingRules.Money(amountMinor / 100m);
            if (!string.Equals(curr, currency, StringComparison.OrdinalIgnoreCase))
                return (false, $"Payment currency {currency} does not match invoice currency {curr}.");

            using (var ins = new NpgsqlCommand(@"
                INSERT INTO platformpayments
                       (accountid, invoiceid, provider, externalpaymentid, externalreference,
                        amount, currencycode, status, paymentdateutc, methodsummary)
                VALUES (@A, @I, @Prov, @EP, @R, @Amt, @C, 'Succeeded', @Paid, @M)
                ON CONFLICT (provider, externalreference) WHERE externalreference IS NOT NULL DO NOTHING
                RETURNING id", conn, (NpgsqlTransaction)tx))
            {
                ins.Parameters.AddWithValue("@A", accountId);
                ins.Parameters.AddWithValue("@I", invoiceId);
                ins.Parameters.AddWithValue("@Prov", paymentProvider);
                ins.Parameters.AddWithValue("@EP", (object?)externalPaymentId ?? DBNull.Value);
                ins.Parameters.AddWithValue("@R", reference);
                ins.Parameters.AddWithValue("@Amt", amount);
                ins.Parameters.AddWithValue("@C", curr);
                ins.Parameters.AddWithValue("@Paid", paidAtUtc);
                ins.Parameters.AddWithValue("@M", (object?)methodSummary ?? DBNull.Value);
                var newPaymentId = await ins.ExecuteScalarAsync();
                if (newPaymentId is null)
                {
                    await tx.RollbackAsync();
                    return (true, "Payment already recorded.");   // duplicate delivery posts once (13.3)
                }
                paymentId = (long)newPaymentId;
            }

            using (var updInv = new NpgsqlCommand(@"
                UPDATE platforminvoices
                   SET amountpaid = amountpaid + @Amt,
                       balance = GREATEST(0, balance - @Amt),
                       status = CASE WHEN balance - @Amt <= 0 THEN 'Paid' ELSE status END
                 WHERE id = @I", conn, (NpgsqlTransaction)tx))
            {
                updInv.Parameters.AddWithValue("@Amt", amount);
                updInv.Parameters.AddWithValue("@I", invoiceId);
                await updInv.ExecuteNonQueryAsync();
            }

            using (var updAcct = new NpgsqlCommand(@"
                UPDATE organizationbillingaccounts
                   SET status = 'Active', provider = @Prov,
                       currentperiodstart = (SELECT periodstart FROM platforminvoices WHERE id = @I),
                       currentperiodend   = (SELECT periodend   FROM platforminvoices WHERE id = @I),
                       mustsubscribenotifiedutc = NULL,
                       -- Persist the saved card for renewals (only when the provider
                       -- supplied it; COALESCE keeps any existing card otherwise).
                       externalcustomerid      = COALESCE(@Cust, externalcustomerid),
                       externalpaymentmethodid = COALESCE(@Pm,   externalpaymentmethodid),
                       cardbrand    = COALESCE(@CB, cardbrand),
                       cardlast4    = COALESCE(@C4, cardlast4),
                       cardexpmonth = COALESCE(@CM, cardexpmonth),
                       cardexpyear  = COALESCE(@CY, cardexpyear),
                       -- A successful payment clears any dunning state.
                       renewalattempts  = 0,
                       nextretryutc     = NULL,
                       graceendsutc     = NULL,
                       lastrenewalerror = NULL,
                       updatedatutc = now() AT TIME ZONE 'utc'
                 WHERE id = @A", conn, (NpgsqlTransaction)tx))
            {
                updAcct.Parameters.AddWithValue("@Prov", _provider.Name);
                updAcct.Parameters.AddWithValue("@I", invoiceId);
                updAcct.Parameters.AddWithValue("@A", accountId);
                updAcct.Parameters.AddWithValue("@Cust", (object?)customerId ?? DBNull.Value);
                updAcct.Parameters.AddWithValue("@Pm", (object?)paymentMethodId ?? DBNull.Value);
                updAcct.Parameters.AddWithValue("@CB", (object?)cardBrand ?? DBNull.Value);
                updAcct.Parameters.AddWithValue("@C4", (object?)cardLast4 ?? DBNull.Value);
                updAcct.Parameters.AddWithValue("@CM", (object?)cardExpMonth ?? DBNull.Value);
                updAcct.Parameters.AddWithValue("@CY", (object?)cardExpYear ?? DBNull.Value);
                await updAcct.ExecuteNonQueryAsync();
            }

            await LogEventAsync(conn, accountId, null, "PaymentSucceeded", null,
                $"{number} {curr} {amount}", "system", reference, (NpgsqlTransaction)tx);
            await tx.CommitAsync();

            // PROMPT 1 (Platform Activity Foundation): emit the meaningful billing
            // activity AFTER the authoritative posting committed. The correlation id
            // makes a redelivered webhook a no-op even if the platformpayments
            // dedupe ever lets one through. Failure here never fails the payment.
            try
            {
                using var act = new NpgsqlCommand(@"
                    SELECT platform_activity_record(
                        p_companyid      => NULL,
                        p_userid         => (SELECT owneruserid FROM organizationbillingaccounts WHERE id = @A),
                        p_category       => 'BILLING',
                        p_type           => 'SubscriptionPaymentRecorded',
                        p_sourcemodule   => 'Billing',
                        p_sourcerecordid => @Pid,
                        p_ismeaningful   => true,
                        p_correlationid  => @Corr)", conn);
                act.Parameters.AddWithValue("@A", accountId);
                act.Parameters.AddWithValue("@Pid", paymentId.ToString());
                act.Parameters.AddWithValue("@Corr", $"pay:{_provider.Name}:{reference}");
                await act.ExecuteScalarAsync();
            }
            catch (Exception ex)
            {
                _log.LogWarning(ex, "Billing activity event dropped for payment {Reference}", reference);
            }

            _log.LogInformation("Payment {Reference} of {Amount} {Currency} settled invoice {Number}",
                reference, amount, curr, number);
            return (true, $"Payment of {curr} {amount} applied to {number}.");
        }

        // ------------------------------------------------------------------
        // Webhook
        // ------------------------------------------------------------------

        public async Task<(bool Ok, string Message)> ProcessPaystackWebhookAsync(string payload, string signatureHeader)
        {
            var ev = _provider.ParseWebhook(payload, signatureHeader);
            if (!ev.SignatureValid) return (false, "Invalid signature.");

            var hash = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(
                System.Text.Encoding.UTF8.GetBytes(payload))).ToLowerInvariant();

            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();

            using (var ins = new NpgsqlCommand(@"
                INSERT INTO billingwebhookevents (provider, externaleventid, eventtype, payloadhash)
                VALUES (@P, @E, @T, @H)
                ON CONFLICT (provider, payloadhash) DO NOTHING RETURNING id", conn))
            {
                ins.Parameters.AddWithValue("@P", _provider.Name);
                ins.Parameters.AddWithValue("@E", (object?)ev.ExternalPaymentId ?? DBNull.Value);
                ins.Parameters.AddWithValue("@T", ev.EventType);
                ins.Parameters.AddWithValue("@H", hash);
                if (await ins.ExecuteScalarAsync() is null)
                    return (true, "Duplicate delivery ignored.");
            }

            string resultMsg; string resultStatus;
            if (ev.EventType == "charge.success" && !string.IsNullOrWhiteSpace(ev.Reference))
            {
                var (ok, msg) = await SettleAsync(ev.ExternalPaymentId, ev.Reference!, ev.AmountMinor,
                    ev.Currency, ev.PaidAtUtc, ev.MethodSummary);
                resultMsg = msg; resultStatus = ok ? "Processed" : "Failed";
            }
            else if (ev.EventType == "charge.failed" && !string.IsNullOrWhiteSpace(ev.Reference))
            {
                var (ok, msg) = await RecordFailedPaymentAsync(conn, ev.ExternalPaymentId, ev.Reference!,
                    ev.AmountMinor, ev.Currency, ev.FailureMessage);
                resultMsg = msg; resultStatus = ok ? "Processed" : "Failed";
            }
            else
            {
                resultMsg = $"Event {ev.EventType} acknowledged."; resultStatus = "Ignored";
            }

            using (var upd = new NpgsqlCommand(@"
                UPDATE billingwebhookevents
                   SET processedatutc = now() AT TIME ZONE 'utc', processingstatus = @S, error = @Err
                 WHERE provider = @P AND payloadhash = @H", conn))
            {
                upd.Parameters.AddWithValue("@S", resultStatus);
                upd.Parameters.AddWithValue("@Err", resultStatus == "Failed" ? resultMsg : (object)DBNull.Value);
                upd.Parameters.AddWithValue("@P", _provider.Name);
                upd.Parameters.AddWithValue("@H", hash);
                await upd.ExecuteNonQueryAsync();
            }
            _log.LogInformation("Webhook {EventType} -> {Status}: {Message}", ev.EventType, resultStatus, resultMsg);
            return (true, resultMsg);
        }

        /// <summary>A failed attempt is a first-class record too (spec Part 14), idempotently.</summary>
        private async Task<(bool Ok, string Message)> RecordFailedPaymentAsync(
            NpgsqlConnection conn, string? externalPaymentId, string reference, long amountMinor,
            string currency, string? failureMessage)
        {
            var numberFromRef = PlatformBillingRules.InvoiceNumberFromReference(reference);
            long? accountId = null; long? invoiceId = null;
            using (var q = new NpgsqlCommand(@"
                SELECT id, accountid FROM platforminvoices
                 WHERE externalreference = @R OR invoicenumber = @N
                 ORDER BY (externalreference = @R) DESC LIMIT 1", conn))
            {
                q.Parameters.AddWithValue("@R", reference);
                q.Parameters.AddWithValue("@N", numberFromRef);
                using var r = await q.ExecuteReaderAsync();
                if (await r.ReadAsync()) { invoiceId = r.GetInt64(0); accountId = r.GetInt64(1); }
            }
            if (accountId is null) return (true, $"Failed charge {reference} matches no invoice; recorded as event only.");

            using (var ins = new NpgsqlCommand(@"
                INSERT INTO platformpayments
                       (accountid, invoiceid, provider, externalpaymentid, externalreference,
                        amount, currencycode, status, failuremessage)
                VALUES (@A, @I, @P, @EP, @R, @Amt, @C, 'Failed', @FM)
                ON CONFLICT (provider, externalreference) WHERE externalreference IS NOT NULL DO NOTHING", conn))
            {
                ins.Parameters.AddWithValue("@A", accountId.Value);
                ins.Parameters.AddWithValue("@I", (object?)invoiceId ?? DBNull.Value);
                ins.Parameters.AddWithValue("@P", _provider.Name);
                ins.Parameters.AddWithValue("@EP", (object?)externalPaymentId ?? DBNull.Value);
                ins.Parameters.AddWithValue("@R", reference);
                ins.Parameters.AddWithValue("@Amt", PlatformBillingRules.Money(amountMinor / 100m));
                ins.Parameters.AddWithValue("@C", currency);
                ins.Parameters.AddWithValue("@FM", (object?)failureMessage ?? DBNull.Value);
                await ins.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, accountId, null, "PaymentFailed", null, failureMessage, "system", reference);
            return (true, $"Failed charge recorded for {reference}.");
        }

        // ------------------------------------------------------------------
        // Market change (spec 3.7/46) — a controlled request, never a dropdown
        // ------------------------------------------------------------------

        public async Task<(bool Ok, string Message)> RequestMarketChangeAsync(string userId, string marketCode, string? reason)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            var code = (marketCode ?? "").Trim().ToUpperInvariant();
            if (string.Equals(code, acct.MarketCode, StringComparison.OrdinalIgnoreCase))
                return (false, "That is already your billing market.");

            using (var m = new NpgsqlCommand("SELECT active FROM billingmarkets WHERE code = @C", conn))
            {
                m.Parameters.AddWithValue("@C", code);
                var active = await m.ExecuteScalarAsync();
                if (active is null) return (false, $"Unknown billing market {code}.");
                if (active is not true) return (false, $"Billing market {code} is not open yet.");
            }

            // Effective next cycle: current invoices and the running period are
            // never touched (46 — historical invoices unchanged).
            var effective = CurrentPeriod(acct.BillingCycle).End.AddDays(1);
            using (var upd = new NpgsqlCommand(@"
                UPDATE organizationbillingaccounts
                   SET pendingmarketcode = @C, pendingmarketeffective = @E,
                       updatedatutc = now() AT TIME ZONE 'utc'
                 WHERE id = @A", conn))
            {
                upd.Parameters.AddWithValue("@C", code);
                upd.Parameters.AddWithValue("@E", effective.Date);
                upd.Parameters.AddWithValue("@A", acct.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, "BillingMarketChangeRequested",
                acct.MarketCode, code, userId, reason ?? "");
            return (true, $"Billing market change to {code} takes effect {effective:d}. Your current period is unchanged.");
        }

        public async Task<(bool Ok, string Message)> CancelMarketChangeAsync(string userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            if (acct.PendingMarketCode is null) return (false, "No market change is pending.");
            using (var upd = new NpgsqlCommand(@"
                UPDATE organizationbillingaccounts
                   SET pendingmarketcode = NULL, pendingmarketeffective = NULL,
                       updatedatutc = now() AT TIME ZONE 'utc'
                 WHERE id = @A", conn))
            {
                upd.Parameters.AddWithValue("@A", acct.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, "BillingMarketChangeCancelled", acct.PendingMarketCode, acct.MarketCode, userId, null);
            return (true, "Pending market change cancelled.");
        }

        /// <summary>The "show resulting price impact" half of 3.7 — same engine, target market's config, nothing persisted.</summary>
        public async Task<MarketChangePreviewModel?> PreviewMarketAsync(string userId, string marketCode)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            var code = (marketCode ?? "").Trim().ToUpperInvariant();
            var cfg = await LoadConfigAsync(conn, code);
            if (!cfg.Markets.TryGetValue(code, out var market)) return null;

            var previewAcct = new BillingAccountModel
            {
                Id = acct.Id,
                OwnerUserId = acct.OwnerUserId,
                MarketCode = code,
                CurrencyCode = market.Currency,
                BillingCycle = acct.BillingCycle,
            };
            var (ps, pe) = CurrentPeriod(acct.BillingCycle);
            var companies = new List<CompanyBillingRowModel>();
            foreach (var c in await LoadCompaniesAsync(conn, userId))
                companies.Add(await EvaluateCompanyAsync(conn, cfg, previewAcct, c, "Preview", ps, pe,
                    persistEvaluation: false));

            return new MarketChangePreviewModel
            {
                MarketCode = code,
                MarketName = market.Name,
                CurrencyCode = market.Currency,
                MarketActive = market.Active,
                Companies = companies,
                Preview = await BuildPreviewAsync(conn, cfg, previewAcct, companies, ps, pe),
            };
        }

        // ------------------------------------------------------------------
        // Cycle, cancellation
        // ------------------------------------------------------------------

        public async Task<(bool Ok, string Message)> SetBillingCycleAsync(string userId, string cycle)
        {
            var c = (cycle ?? "").Trim().ToLowerInvariant();
            if (c is not ("monthly" or "annual")) return (false, "Billing cycle must be monthly or annual.");
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            if (string.Equals(acct.BillingCycle, c, StringComparison.OrdinalIgnoreCase))
                return (false, $"Billing cycle is already {c}.");
            using (var upd = new NpgsqlCommand(@"
                UPDATE organizationbillingaccounts SET billingcycle = @C, updatedatutc = now() AT TIME ZONE 'utc'
                 WHERE id = @A", conn))
            {
                upd.Parameters.AddWithValue("@C", c);
                upd.Parameters.AddWithValue("@A", acct.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, "BillingCycleChanged", acct.BillingCycle, c, userId, null);
            return (true, $"Billing cycle set to {c}. It applies from your next invoice; the current period is unchanged.");
        }

        public async Task<(bool Ok, string Message)> CancelAtPeriodEndAsync(string userId, string? reason)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            if (acct.CancelAtPeriodEnd) return (false, "Cancellation is already scheduled.");
            using (var upd = new NpgsqlCommand(@"
                UPDATE organizationbillingaccounts SET cancelatperiodend = TRUE, updatedatutc = now() AT TIME ZONE 'utc'
                 WHERE id = @A", conn))
            {
                upd.Parameters.AddWithValue("@A", acct.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, "CancellationRequested", null,
                acct.CurrentPeriodEnd?.ToString("yyyy-MM-dd") ?? "period end", userId, reason);
            var paidThrough = acct.CurrentPeriodEnd?.ToString("d") ?? "the end of the current period";
            return (true, $"Your subscription will not renew. You keep full access through {paidThrough}.");
        }

        public async Task<(bool Ok, string Message)> ReactivateAsync(string userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            if (!acct.CancelAtPeriodEnd && acct.Status != "Cancelled")
                return (false, "The subscription is not cancelled.");
            using (var upd = new NpgsqlCommand(@"
                UPDATE organizationbillingaccounts
                   SET cancelatperiodend = FALSE,
                       status = CASE WHEN status = 'Cancelled' THEN 'Active' ELSE status END,
                       updatedatutc = now() AT TIME ZONE 'utc'
                 WHERE id = @A", conn))
            {
                upd.Parameters.AddWithValue("@A", acct.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, "SubscriptionReactivated", null, null, userId, null);
            return (true, "Welcome back — your subscription will continue.");   // no duplicate subscription (21)
        }

        // ------------------------------------------------------------------
        // Company Plan & Usage (spec 23) + entitlements (17)
        // ------------------------------------------------------------------

        public async Task<PlanUsageModel?> GetPlanUsageAsync(string userId, string farmId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();

            // The viewer must be a member of this company; anyone in the farm
            // may SEE the plan, only the Business Office manages it (57).
            using (var member = new NpgsqlCommand(
                "SELECT 1 FROM userfarms WHERE userid = @U AND farmid = @F", conn))
            {
                member.Parameters.AddWithValue("@U", userId);
                member.Parameters.AddWithValue("@F", farmId);
                if (await member.ExecuteScalarAsync() is null) return null;
            }

            using var cmd = new NpgsqlCommand(@"
                SELECT e.billingprofilecode, e.metrictype, e.metricvalue, e.tiercode, e.monthlyamount,
                       e.currencycode, e.pricingstatus, e.evaluatedatutc, f.name,
                       COALESCE(a.billingcontactname, a.orgcode, 'your Business Office')
                  FROM companybillingevaluations e
                  JOIN farms f ON f.farmid = e.farmid
                  JOIN organizationbillingaccounts a ON a.id = e.accountid
                 WHERE e.farmid = @F
                 ORDER BY e.evaluatedatutc DESC LIMIT 1", conn);
            cmd.Parameters.AddWithValue("@F", farmId);
            using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;

            return new PlanUsageModel
            {
                FarmId = farmId,
                CompanyName = r.GetString(8),
                BillingProfileCode = r.GetString(0),
                MetricType = r.GetString(1),
                MetricValue = r.GetDecimal(2),
                TierCode = r.IsDBNull(3) ? null : r.GetString(3),
                MonthlyAmount = r.IsDBNull(4) ? null : r.GetDecimal(4),
                CurrencyCode = r.GetString(5),
                PricingStatus = r.GetString(6),
                EvaluatedAtUtc = r.GetDateTime(7),
                ManagedBy = r.GetString(9),
            };
        }

        public async Task<List<EntitlementModel>> GetEntitlementsAsync(string userId, string farmId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var list = new List<EntitlementModel>();

            string? tierCode = null;
            using (var q = new NpgsqlCommand(@"
                SELECT e.tiercode FROM companybillingevaluations e
                 WHERE e.farmid = @F AND e.tiercode IS NOT NULL
                 ORDER BY e.evaluatedatutc DESC LIMIT 1", conn))
            {
                q.Parameters.AddWithValue("@F", farmId);
                tierCode = await q.ExecuteScalarAsync() as string;
            }
            if (tierCode is null) return list;   // no tier yet: nothing restricted, nothing listed

            using (var cmd = new NpgsqlCommand(@"
                SELECT capability, enabled, limitvalue FROM planentitlements WHERE tiercode = @T", conn))
            {
                cmd.Parameters.AddWithValue("@T", tierCode);
                using var r = await cmd.ExecuteReaderAsync();
                while (await r.ReadAsync())
                    list.Add(new EntitlementModel
                    {
                        TierCode = tierCode,
                        Capability = r.GetString(0),
                        Enabled = r.GetBoolean(1),
                        Limit = r.IsDBNull(2) ? null : r.GetDecimal(2),
                    });
            }

            // Spec 24: where a limit is configured AND the platform can measure
            // usage, say so — a clear upgrade notice, never a lockout, and
            // existing users are never corrupted. MAX_USERS is measurable today
            // (userfarms members of this company); others stay unmeasured.
            foreach (var e in list)
            {
                if (string.Equals(e.Capability, "MAX_USERS", StringComparison.OrdinalIgnoreCase))
                {
                    using var uc = new NpgsqlCommand(
                        "SELECT COUNT(*) FROM userfarms WHERE farmid = @F", conn);
                    uc.Parameters.AddWithValue("@F", farmId);
                    e.Usage = Convert.ToDecimal(await uc.ExecuteScalarAsync() ?? 0);
                }
                e.LimitReached = e.Enabled && e.Limit.HasValue && e.Usage.HasValue && e.Usage.Value >= e.Limit.Value;
            }
            return list;   // a capability with NO row is unlimited by convention (17)
        }

        // ------------------------------------------------------------------
        // Daily maintenance (spec 20/33) — deterministic, idempotent, lockable
        // ------------------------------------------------------------------

        public async Task<string> RunDailyMaintenanceAsync(string actor)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();

            // One runner at a time across every instance.
            using (var lk = new NpgsqlCommand("SELECT pg_try_advisory_lock(3290001)", conn))
                if (await lk.ExecuteScalarAsync() is not true)
                    return "Another maintenance run holds the lock; skipped.";

            var report = new List<string>();
            try
            {
                // 1. Apply due market changes at a period boundary (3.7).
                using (var due = new NpgsqlCommand(@"
                    SELECT id, owneruserid, billingmarketcode, pendingmarketcode FROM organizationbillingaccounts
                     WHERE pendingmarketcode IS NOT NULL AND pendingmarketeffective <= CURRENT_DATE", conn))
                using (var r = await due.ExecuteReaderAsync())
                {
                    var rows = new List<(long, string, string, string)>();
                    while (await r.ReadAsync()) rows.Add((r.GetInt64(0), r.GetString(1), r.GetString(2), r.GetString(3)));
                    r.Close();
                    foreach (var (id, owner, oldM, newM) in rows)
                    {
                        using var upd = new NpgsqlCommand(@"
                            UPDATE organizationbillingaccounts a
                               SET billingmarketcode = @N,
                                   currencycode = m.currencycode,
                                   pendingmarketcode = NULL, pendingmarketeffective = NULL,
                                   updatedatutc = now() AT TIME ZONE 'utc'
                              FROM billingmarkets m
                             WHERE a.id = @A AND m.code = @N AND m.active", conn);
                        upd.Parameters.AddWithValue("@N", newM);
                        upd.Parameters.AddWithValue("@A", id);
                        if (await upd.ExecuteNonQueryAsync() > 0)
                        {
                            await LogEventAsync(conn, id, null, "BillingMarketChanged", oldM, newM, actor, "scheduled");
                            report.Add($"market {oldM}->{newM} applied for account {id}");
                        }
                    }
                }

                // 2. Invoice past-due bookkeeping + account status ladder (20).
                using (var upd = new NpgsqlCommand(@"
                    UPDATE platforminvoices SET status = 'PastDue'
                     WHERE status = 'Open' AND duedate < CURRENT_DATE", conn))
                    report.Add($"{await upd.ExecuteNonQueryAsync()} invoices past due");

                var graceDays = 14; var suspendDays = 14;
                using (var s = new NpgsqlCommand(
                    "SELECT key, value FROM platformbillingsettings WHERE key IN ('gracedays','suspenddaysaftergrace')", conn))
                using (var r = await s.ExecuteReaderAsync())
                    while (await r.ReadAsync())
                    {
                        if (r.GetString(0) == "gracedays") int.TryParse(r.GetString(1), out graceDays);
                        else int.TryParse(r.GetString(1), out suspendDays);
                    }

                using (var q = new NpgsqlCommand(@"
                    SELECT a.id, a.status, MIN(i.duedate)
                      FROM organizationbillingaccounts a
                      JOIN platforminvoices i ON i.accountid = a.id AND i.status IN ('Open','PastDue') AND i.balance > 0
                     WHERE a.status IN ('Active','PastDue','GracePeriod','Suspended')
                     GROUP BY a.id, a.status", conn))
                using (var r = await q.ExecuteReaderAsync())
                {
                    var rows = new List<(long, string, DateTime)>();
                    while (await r.ReadAsync()) rows.Add((r.GetInt64(0), r.GetString(1), r.GetDateTime(2)));
                    r.Close();
                    foreach (var (id, current, oldestDue) in rows)
                    {
                        var target = PlatformBillingRules.AccountStatusFor(
                            oldestDue, DateTime.UtcNow.Date, graceDays, suspendDays);
                        if (target == current) continue;
                        using var upd = new NpgsqlCommand(
                            "UPDATE organizationbillingaccounts SET status = @S, updatedatutc = now() AT TIME ZONE 'utc' WHERE id = @A", conn);
                        upd.Parameters.AddWithValue("@S", target);
                        upd.Parameters.AddWithValue("@A", id);
                        await upd.ExecuteNonQueryAsync();
                        await LogEventAsync(conn, id, null, $"Account{target}", current, target, actor, "dunning");
                        _log.LogInformation("Subscription transition: account {AccountId} {From} -> {To} (dunning)", id, current, target);
                        report.Add($"account {id}: {current} -> {target}");
                    }
                }

                // 3. Complete scheduled cancellations at period end (21).
                using (var q = new NpgsqlCommand(@"
                    SELECT id, owneruserid FROM organizationbillingaccounts
                     WHERE cancelatperiodend AND currentperiodend IS NOT NULL AND currentperiodend < CURRENT_DATE
                       AND status <> 'Cancelled'", conn))
                using (var r = await q.ExecuteReaderAsync())
                {
                    var rows = new List<(long, string)>();
                    while (await r.ReadAsync()) rows.Add((r.GetInt64(0), r.GetString(1)));
                    r.Close();
                    foreach (var (id, owner) in rows)
                    {
                        using var upd = new NpgsqlCommand(
                            "UPDATE organizationbillingaccounts SET status = 'Cancelled', updatedatutc = now() AT TIME ZONE 'utc' WHERE id = @A", conn);
                        upd.Parameters.AddWithValue("@A", id);
                        await upd.ExecuteNonQueryAsync();
                        await LogEventAsync(conn, id, null, "SubscriptionCancelled", null, null, actor, "period end reached");
                        report.Add($"account {id} cancelled at period end");
                    }
                }

                // 4. Auto-generate the new period's invoice for Active accounts —
                //    only when deliberately enabled (33; ships off).
                var autoInvoice = false;
                using (var s = new NpgsqlCommand(
                    "SELECT value FROM platformbillingsettings WHERE key='autoinvoiceenabled'", conn))
                    autoInvoice = string.Equals(await s.ExecuteScalarAsync() as string, "true", StringComparison.OrdinalIgnoreCase);
                if (autoInvoice)
                {
                    using var q = new NpgsqlCommand(@"
                        SELECT owneruserid FROM organizationbillingaccounts a
                         WHERE a.status = 'Active' AND NOT a.cancelatperiodend
                           AND NOT EXISTS (SELECT 1 FROM platforminvoices i
                                            WHERE i.accountid = a.id AND i.periodstart = date_trunc('month', CURRENT_DATE)::date)", conn);
                    var owners = new List<string>();
                    using (var r = await q.ExecuteReaderAsync())
                        while (await r.ReadAsync()) owners.Add(r.GetString(0));
                    foreach (var owner in owners)
                    {
                        try
                        {
                            var acct = await EnsureAccountAsync(conn, owner);
                            var cfg = await LoadConfigAsync(conn, acct.MarketCode);
                            var inv = await EnsureCurrentInvoiceAsync(conn, acct, cfg);
                            report.Add($"invoice {inv.Number} auto-generated");
                        }
                        catch (InvalidOperationException ex)
                        {
                            // Unpriced companies block generation loudly, not silently (39).
                            _log.LogWarning("Auto-invoice skipped for {Owner}: {Reason}", owner, ex.Message);
                            report.Add($"auto-invoice skipped for account of {owner}: {ex.Message}");
                        }
                    }
                }

                // 5. Recurring billing (Option B, 697): auto-charge the saved card for
                //    due accounts. Self-contained dunning; master switch ships OFF.
                await RunRenewalsAsync(conn, actor, report);
            }
            finally
            {
                using var ul = new NpgsqlCommand("SELECT pg_advisory_unlock(3290001)", conn);
                await ul.ExecuteNonQueryAsync();
            }

            var text = report.Count == 0 ? "Nothing to do." : string.Join("; ", report);
            _log.LogInformation("Billing maintenance: {Report}", text);
            return text;
        }

        // ------------------------------------------------------------------
        // Recurring billing (Option B, 697): auto-renew preference + scheduler
        // ------------------------------------------------------------------

        public async Task<(bool Ok, string Message)> SetAutoRenewAsync(string userId, bool autoRenew)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            using (var upd = new NpgsqlCommand(
                "UPDATE organizationbillingaccounts SET autorenew = @R, updatedatutc = now() AT TIME ZONE 'utc' WHERE id = @A", conn))
            {
                upd.Parameters.AddWithValue("@R", autoRenew);
                upd.Parameters.AddWithValue("@A", acct.Id);
                await upd.ExecuteNonQueryAsync();
            }
            await LogEventAsync(conn, acct.Id, null, autoRenew ? "AutoRenewEnabled" : "AutoRenewDisabled", null, null, userId, null);
            return (true, autoRenew ? "Auto-renew is on." : "Auto-renew is off.");
        }

        /// <summary>
        /// Charge the saved card off-session for accounts whose period has lapsed and
        /// that have auto-renew on. Self-contained dunning: on a decline it records
        /// the attempt, schedules a retry, and once retries/grace are exhausted marks
        /// the account PastDue so the existing enforcement locks it — then the owner
        /// pays manually. Gated by platformbillingsettings.autorenewenabled (OFF by
        /// default). Called from the daily maintenance pass, inside its advisory lock.
        /// </summary>
        private async Task RunRenewalsAsync(NpgsqlConnection conn, string actor, List<string> report)
        {
            // Settings (all with safe defaults).
            bool enabled = false; int graceDays = 5, maxRetries = 3, backoffHours = 24;
            using (var s = new NpgsqlCommand(
                "SELECT key, value FROM platformbillingsettings WHERE key IN ('autorenewenabled','graceperioddays','maxrenewalretries','retrybackoffhours')", conn))
            using (var r = await s.ExecuteReaderAsync())
                while (await r.ReadAsync())
                {
                    var (k, v) = (r.GetString(0), r.GetString(1));
                    if (k == "autorenewenabled") enabled = string.Equals(v, "true", StringComparison.OrdinalIgnoreCase);
                    else if (k == "graceperioddays") int.TryParse(v, out graceDays);
                    else if (k == "maxrenewalretries") int.TryParse(v, out maxRetries);
                    else if (k == "retrybackoffhours") int.TryParse(v, out backoffHours);
                }
            if (!enabled) { report.Add("auto-renew disabled"); return; }
            if (!_provider.IsConfigured) { report.Add("auto-renew skipped: provider not configured"); return; }

            // Due accounts: auto-renew on, a saved card, period lapsed, not cancelling,
            // not exempt, and either never tried this cycle or past the retry time.
            var due = new List<string>();
            using (var q = new NpgsqlCommand(@"
                SELECT a.owneruserid
                  FROM organizationbillingaccounts a
                 WHERE a.autorenew = TRUE
                   AND NOT a.cancelatperiodend
                   AND COALESCE(a.billingexempt, FALSE) = FALSE
                   AND a.externalcustomerid IS NOT NULL
                   AND a.externalpaymentmethodid IS NOT NULL
                   AND a.status IN ('Active','PastDue','GracePeriod')
                   AND a.currentperiodend IS NOT NULL
                   AND a.currentperiodend < CURRENT_DATE
                   AND a.renewalattempts < @MaxR
                   AND (a.nextretryutc IS NULL OR a.nextretryutc <= now() AT TIME ZONE 'utc')", conn))
            {
                q.Parameters.AddWithValue("@MaxR", maxRetries);
                using var r = await q.ExecuteReaderAsync();
                while (await r.ReadAsync()) due.Add(r.GetString(0));
            }
            if (due.Count == 0) { report.Add("no renewals due"); return; }

            foreach (var owner in due)
            {
                try
                {
                    var acct = await EnsureAccountAsync(conn, owner);
                    if (!acct.HasSavedCard) continue;
                    var cfg = await LoadConfigAsync(conn, acct.MarketCode);

                    (long Id, string Number, decimal Balance, string Status) invoice;
                    try { invoice = await EnsureCurrentInvoiceAsync(conn, acct, cfg); }
                    catch (InvalidOperationException ex) { report.Add($"renewal skipped for {owner}: {ex.Message}"); continue; }

                    if (invoice.Balance <= 0m || invoice.Status == "Paid") continue;

                    var reference = $"{invoice.Number}-{Guid.NewGuid():N}"[..40];
                    using (var upd = new NpgsqlCommand(
                        "UPDATE platforminvoices SET externalreference = @R WHERE id = @I", conn))
                    {
                        upd.Parameters.AddWithValue("@R", reference);
                        upd.Parameters.AddWithValue("@I", invoice.Id);
                        await upd.ExecuteNonQueryAsync();
                    }

                    var charge = await _provider.ChargeSavedCardAsync(
                        acct.ExternalCustomerId!, acct.ExternalPaymentMethodId!,
                        PlatformBillingRules.ToMinorUnits(invoice.Balance, acct.CurrencyCode),
                        acct.CurrencyCode, reference, invoice.Number, acct.Id);

                    if (charge.Ok)
                    {
                        var (ok, msg) = await SettleAsync(charge.ExternalPaymentId, charge.Reference,
                            charge.AmountMinor, charge.Currency, charge.PaidAtUtc, charge.MethodSummary);
                        report.Add($"renewed account {acct.Id} ({invoice.Number}): {msg}");
                        await SafeRenewalEmailAsync(acct, true, invoice.Balance, null);
                    }
                    else
                    {
                        var attempts = acct.RenewalAttempts + 1;
                        var exhausted = attempts >= maxRetries
                            || (acct.GraceEndsUtc.HasValue && acct.GraceEndsUtc.Value <= DateTime.UtcNow);
                        using (var upd = new NpgsqlCommand(@"
                            UPDATE organizationbillingaccounts
                               SET renewalattempts     = @N,
                                   lastrenewalattemptutc = now() AT TIME ZONE 'utc',
                                   nextretryutc         = (now() AT TIME ZONE 'utc') + (@Hrs || ' hours')::interval,
                                   graceendsutc         = COALESCE(graceendsutc, (now() AT TIME ZONE 'utc') + (@Grace || ' days')::interval),
                                   lastrenewalerror     = @Err,
                                   status               = CASE WHEN @Exhausted THEN 'PastDue' ELSE status END,
                                   updatedatutc         = now() AT TIME ZONE 'utc'
                             WHERE id = @A", conn))
                        {
                            upd.Parameters.AddWithValue("@N", attempts);
                            upd.Parameters.AddWithValue("@Hrs", backoffHours.ToString());
                            upd.Parameters.AddWithValue("@Grace", graceDays.ToString());
                            upd.Parameters.AddWithValue("@Err", (object?)(charge.Message ?? "Renewal failed") ?? DBNull.Value);
                            upd.Parameters.AddWithValue("@Exhausted", exhausted);
                            upd.Parameters.AddWithValue("@A", acct.Id);
                            await upd.ExecuteNonQueryAsync();
                        }
                        await LogEventAsync(conn, acct.Id, null, "RenewalFailed", null, charge.Message, actor,
                            exhausted ? "grace/retries exhausted → PastDue" : $"attempt {attempts}");
                        report.Add($"renewal failed for account {acct.Id} (attempt {attempts}{(exhausted ? ", exhausted" : "")}): {charge.Message}");
                        await SafeRenewalEmailAsync(acct, false, invoice.Balance, charge.Message);
                    }
                }
                catch (Exception ex)
                {
                    _log.LogWarning(ex, "Renewal pass error for owner {Owner}", owner);
                    report.Add($"renewal error for {owner}: {ex.Message}");
                }
            }
        }

        /// <summary>Best-effort renewal email (success receipt or failure notice). Never throws.</summary>
        private async Task SafeRenewalEmailAsync(BillingAccountModel acct, bool ok, decimal amount, string? error)
        {
            try
            {
                var to = acct.BillingEmail;
                if (string.IsNullOrWhiteSpace(to)) return;
                string subject, body;
                var amt = $"{acct.CurrencyCode} {amount:N2}";
                if (ok)
                {
                    subject = "Your VisibilityCore subscription renewed";
                    body = $"<p>Your subscription renewed automatically — {amt} was charged to your card on file" +
                           (string.IsNullOrWhiteSpace(acct.CardLast4) ? "" : $" ({acct.CardBrand} ••{acct.CardLast4})") +
                           ".</p><p>No action is needed.</p>";
                }
                else
                {
                    subject = "Action needed: your VisibilityCore renewal didn't go through";
                    body = $"<p>We couldn't auto-renew your subscription ({amt}).</p>" +
                           (string.IsNullOrWhiteSpace(error) ? "" : $"<p>Reason: {error}</p>") +
                           "<p>We'll retry, but please sign in and pay this period's invoice (or update your card) to avoid interruption.</p>";
                }
                await _email.SendAsync(new[] { to }, subject, body, isHtml: true);
            }
            catch (Exception ex) { _log.LogWarning(ex, "Renewal email failed for account {Id}", acct.Id); }
        }

        // ------------------------------------------------------------------
        // Payments list, admin gate, audit
        // ------------------------------------------------------------------

        public async Task<List<PlatformPaymentModel>> GetPaymentsAsync(string userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            var acct = await EnsureAccountAsync(conn, userId);
            var list = new List<PlatformPaymentModel>();
            using var cmd = new NpgsqlCommand(@"
                SELECT p.id, p.provider, p.externalreference, p.amount, p.currencycode,
                       p.status, p.paymentdateutc, i.invoicenumber, p.methodsummary
                  FROM platformpayments p
                  LEFT JOIN platforminvoices i ON i.id = p.invoiceid
                 WHERE p.accountid = @A ORDER BY p.receivedatutc DESC", conn);
            cmd.Parameters.AddWithValue("@A", acct.Id);
            using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
                list.Add(new PlatformPaymentModel
                {
                    Id = r.GetInt64(0),
                    Provider = r.GetString(1),
                    ExternalReference = r.IsDBNull(2) ? null : r.GetString(2),
                    Amount = r.GetDecimal(3),
                    CurrencyCode = r.GetString(4),
                    Status = r.GetString(5),
                    PaymentDateUtc = r.IsDBNull(6) ? null : r.GetDateTime(6),
                    InvoiceNumber = r.IsDBNull(7) ? null : r.GetString(7),
                    MethodSummary = r.IsDBNull(8) ? null : r.GetString(8),
                });
            return list;
        }

        /// <summary>
        /// Platform pricing is edited only by SystemAdmin / PlatformOwner
        /// (spec 27.1) — the same roles DatabaseBootstrap seeds for the
        /// platform's own operators. Company owners never qualify.
        /// </summary>
        public async Task<bool> IsPlatformAdminAsync(string userId)
        {
            using var conn = new NpgsqlConnection(_cs);
            await conn.OpenAsync();
            using var cmd = new NpgsqlCommand(@"
                SELECT 1 FROM aspnetuserroles ur
                  JOIN aspnetroles r ON r.id = ur.roleid
                 WHERE ur.userid = @U AND r.name IN ('SystemAdmin','PlatformOwner') LIMIT 1", conn);
            cmd.Parameters.AddWithValue("@U", userId);
            return await cmd.ExecuteScalarAsync() is not null;
        }

        internal static async Task LogEventAsync(NpgsqlConnection conn, long? accountId, string? farmId,
            string eventType, string? oldValue, string? newValue, string? actor, string? reference,
            NpgsqlTransaction? tx = null)
        {
            using var cmd = new NpgsqlCommand(@"
                INSERT INTO billingevents (accountid, farmid, eventtype, oldvalue, newvalue, actoruserid, reference)
                VALUES (@A, @F, @T, @O, @N, @U, @R)", conn, tx);
            cmd.Parameters.AddWithValue("@A", (object?)accountId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@F", (object?)farmId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@T", eventType);
            cmd.Parameters.AddWithValue("@O", (object?)oldValue ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@N", (object?)newValue ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@U", (object?)actor ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@R", (object?)reference ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }
    }
}
