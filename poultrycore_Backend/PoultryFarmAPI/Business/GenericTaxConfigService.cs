// Generic Tax Configuration Service (migration 628).
// CRUD for tax authorities, registrations, profiles, company settings,
// product/service tax configs, and the centralized tax resolver.

using Npgsql;
using NpgsqlTypes;
using PoultryFarmAPIWeb.Controllers;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericTaxConfigService
    {
        // Authorities
        Task<List<GenericTaxAuthorityModel>> GetAuthoritiesAsync(string farmId);
        Task<int> UpsertAuthorityAsync(string farmId, GenericTaxAuthorityModel m, string? createdBy);

        // Registrations
        Task<List<GenericTaxRegistrationModel>> GetRegistrationsAsync(string farmId);
        Task<int> UpsertRegistrationAsync(string farmId, GenericTaxRegistrationModel m, string? createdBy);

        // Profiles
        Task<List<GenericTaxProfileModel>> GetProfilesAsync(string farmId);
        Task<int> UpsertProfileAsync(string farmId, GenericTaxProfileModel m, string? createdBy);
        Task DeleteProfileAsync(string farmId, int profileId);

        // Profile versions
        Task<List<GenericTaxProfileVersionModel>> GetProfileVersionsAsync(string farmId, int profileId);
        Task<int> SaveProfileVersionAsync(string farmId, int profileId, DateTime effectiveFrom, DateTime? effectiveTo, string rateSnapshot, string? changedBy, string? changeReason);

        // Company settings
        Task<GenericCompanyTaxSettingsModel?> GetCompanySettingsAsync(string farmId);
        Task SaveCompanySettingsAsync(string farmId, GenericCompanyTaxSettingsSaveRequest req, string? changedBy);

        // Product tax config
        Task<List<GenericProductTaxConfigModel>> GetProductTaxConfigsAsync(string farmId);
        Task<GenericProductTaxConfigModel?> GetProductTaxConfigAsync(string farmId, int productId);
        Task<int> SaveProductTaxConfigAsync(string farmId, GenericProductTaxConfigSaveRequest req, string? createdBy);

        // Service tax config
        Task<int> SaveServiceTaxConfigAsync(string farmId, GenericServiceTaxConfigSaveRequest req, string? createdBy);

        // Resolver
        Task<GenericResolvedTaxModel> ResolveTaxAsync(string farmId, string transactionType, string itemType, int? itemId, string? overrideMode = null, decimal? overrideRate = null, int? overrideProfileId = null);

        // Tax Summary & Management (630-631)
        Task<GenericTaxSummaryModel> GetTaxSummaryAsync(string farmId, DateTime from, DateTime to);
        Task<string> GetSalesTaxRegisterAsync(string farmId, DateTime from, DateTime to);
        Task<string> GetPurchaseTaxRegisterAsync(string farmId, DateTime from, DateTime to);
        Task<string> GetTaxLiabilitiesAsync(string farmId);
        Task<string> GetTaxCreditsAsync(string farmId);
        Task<string> GetPendingPaymentsAsync(string farmId);
        Task<string> GetTaxPaymentsAsync(string farmId, DateTime from, DateTime to);
        Task<string> GetTaxHistoryAsync(string farmId, DateTime from, DateTime to);
        Task<int> RecordTaxPaymentAsync(string farmId, GenericTaxPaymentRequest req, string? createdBy);

        // Tax Returns (632)
        Task<string> GetTaxReturnsAsync(string farmId);
        Task<int> UpsertTaxReturnAsync(string farmId, GenericTaxReturnRequest req, string? createdBy);
        Task FileTaxReturnAsync(string farmId, int id, string? filingReference, string? filedBy);
        Task UpdateTaxReturnStatusAsync(string farmId, int id, string status, string? by);
        Task<string> GetTaxReturnDataAsync(string farmId, int id);

        // Historical Reconciliation (634)
        Task<string> GetOpeningBalancesAsync(string farmId);
        Task<int> UpsertOpeningBalanceAsync(string farmId, GenericTaxOpeningBalanceRequest req, string? createdBy);
        Task<string> ScanHistoricalTaxAsync(string farmId);
        Task ClassifyHistoricalTaxAsync(string farmId, string sourceType, int sourceId, string recoverability, decimal recoveryPercent, string? by);
        Task<int> LinkPaymentToTaxAsync(string farmId, int expenseId, string? by);

        // Project & Partnership (633)
        Task<GenericTaxSummaryModel> GetTaxSummaryByProjectAsync(string farmId, DateTime from, DateTime to, int? projectId);
        Task<string> GetTaxByProjectAsync(string farmId, DateTime from, DateTime to);
        Task<decimal> GetTaxReserveAsync(string farmId);

        // 681: Tax Credit Utilization & Enhanced Registers
        Task<string> GetPurchaseRegisterV2Async(string farmId, string? from, string? to);
        Task<string> GetCreditsAndRefundsAsync(string farmId, string? from, string? to);
        Task<long> UtilizeCreditAsync(string farmId, TaxCreditUtilizationRequest req, string? by);
        Task ReverseUtilizationAsync(string farmId, long utilizationId, string? reason, string? by);

        // 692: Payment Allocation & Credit Recovery
        Task<int> RecordAllocatedPaymentAsync(string farmId, GenericTaxPaymentRequest req, string? createdBy);
        Task ReversePaymentAsync(string farmId, int paymentId, string? reason, string? by);
        Task<string> GetPaymentDetailsAsync(string farmId, int paymentId);
        Task<string> GetObligationHistoryAsync(string farmId, long ledgerId);
        Task<string> GetCreditHistoryAsync(string farmId, string sourceType, int sourceId);
        Task<string> GetCompatibleObligationsAsync(string farmId, int? taxAuthorityId);
    }

    public class GenericTaxConfigService : IGenericTaxConfigService
    {
        private readonly string _cs;
        public GenericTaxConfigService(string cs) => _cs = cs;

        // ====================================================================
        // Tax Authorities
        // ====================================================================
        public async Task<List<GenericTaxAuthorityModel>> GetAuthoritiesAsync(string farmId)
        {
            var list = new List<GenericTaxAuthorityModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenerictaxauthority_getall(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericTaxAuthorityModel
                {
                    GenericTaxAuthorityId = r.GetInt32(r.GetOrdinal("generictaxauthorityid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    AuthorityName = r.GetString(r.GetOrdinal("authorityname")),
                    Country = r.IsDBNull(r.GetOrdinal("country")) ? null : r.GetString(r.GetOrdinal("country")),
                    Jurisdiction = r.IsDBNull(r.GetOrdinal("jurisdiction")) ? null : r.GetString(r.GetOrdinal("jurisdiction")),
                    ContactInfo = r.IsDBNull(r.GetOrdinal("contactinfo")) ? null : r.GetString(r.GetOrdinal("contactinfo")),
                    ReferenceInfo = r.IsDBNull(r.GetOrdinal("referenceinfo")) ? null : r.GetString(r.GetOrdinal("referenceinfo")),
                    IsActive = r.GetBoolean(r.GetOrdinal("isactive")),
                    CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
                    CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                    UpdatedAt = r.IsDBNull(r.GetOrdinal("updatedat")) ? null : r.GetDateTime(r.GetOrdinal("updatedat")),
                });
            }
            return list;
        }

        public async Task<int> UpsertAuthorityAsync(string farmId, GenericTaxAuthorityModel m, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxauthority_upsert(p_farmid => @F::text, p_id => @Id::int, p_authorityname => @Name::varchar, " +
                "p_country => @Country::varchar, p_jurisdiction => @Jur::varchar, p_contactinfo => @Contact::varchar, " +
                "p_referenceinfo => @Ref::varchar, p_isactive => @Active::boolean, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", m.GenericTaxAuthorityId > 0 ? m.GenericTaxAuthorityId : (object)DBNull.Value);
            cmd.Parameters.AddWithValue("@Name", m.AuthorityName);
            cmd.Parameters.AddWithValue("@Country", (object?)m.Country ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Jur", (object?)m.Jurisdiction ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Contact", (object?)m.ContactInfo ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Ref", (object?)m.ReferenceInfo ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Active", m.IsActive);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Tax Registrations
        // ====================================================================
        public async Task<List<GenericTaxRegistrationModel>> GetRegistrationsAsync(string farmId)
        {
            var list = new List<GenericTaxRegistrationModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenerictaxregistration_getall(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericTaxRegistrationModel
                {
                    GenericTaxRegistrationId = r.GetInt32(r.GetOrdinal("generictaxregistrationid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    GenericTaxAuthorityId = r.GetInt32(r.GetOrdinal("generictaxauthorityid")),
                    AuthorityName = r.IsDBNull(r.GetOrdinal("authorityname")) ? null : r.GetString(r.GetOrdinal("authorityname")),
                    RegistrationNumber = r.GetString(r.GetOrdinal("registrationnumber")),
                    TaxTypes = r.IsDBNull(r.GetOrdinal("taxtypes")) ? null : r.GetString(r.GetOrdinal("taxtypes")),
                    ReportingCurrency = r.IsDBNull(r.GetOrdinal("reportingcurrency")) ? null : r.GetString(r.GetOrdinal("reportingcurrency")),
                    ReportingFrequency = r.IsDBNull(r.GetOrdinal("reportingfrequency")) ? "Monthly" : r.GetString(r.GetOrdinal("reportingfrequency")),
                    IsActive = r.GetBoolean(r.GetOrdinal("isactive")),
                    EffectiveFrom = r.IsDBNull(r.GetOrdinal("effectivefrom")) ? null : r.GetDateTime(r.GetOrdinal("effectivefrom")),
                    EffectiveTo = r.IsDBNull(r.GetOrdinal("effectiveto")) ? null : r.GetDateTime(r.GetOrdinal("effectiveto")),
                    ContactInfo = r.IsDBNull(r.GetOrdinal("contactinfo")) ? null : r.GetString(r.GetOrdinal("contactinfo")),
                    Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                    CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
                    CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                    UpdatedAt = r.IsDBNull(r.GetOrdinal("updatedat")) ? null : r.GetDateTime(r.GetOrdinal("updatedat")),
                });
            }
            return list;
        }

        public async Task<int> UpsertRegistrationAsync(string farmId, GenericTaxRegistrationModel m, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxregistration_upsert(p_farmid => @F::text, p_id => @Id::int, " +
                "p_generictaxauthorityid => @AuthId::int, p_registrationnumber => @Num::varchar, " +
                "p_taxtypes => @Types::varchar, p_reportingcurrency => @Curr::varchar, " +
                "p_reportingfrequency => @Freq::varchar, p_isactive => @Active::boolean, " +
                "p_effectivefrom => @From::date, p_effectiveto => @To::date, " +
                "p_contactinfo => @Contact::varchar, p_notes => @Notes::varchar, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", m.GenericTaxRegistrationId > 0 ? m.GenericTaxRegistrationId : (object)DBNull.Value);
            cmd.Parameters.AddWithValue("@AuthId", m.GenericTaxAuthorityId);
            cmd.Parameters.AddWithValue("@Num", m.RegistrationNumber);
            cmd.Parameters.AddWithValue("@Types", (object?)m.TaxTypes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Curr", (object?)m.ReportingCurrency ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Freq", (object?)m.ReportingFrequency ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Active", m.IsActive);
            cmd.Parameters.AddWithValue("@From", (object?)m.EffectiveFrom ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@To", (object?)m.EffectiveTo ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Contact", (object?)m.ContactInfo ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Notes", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Tax Profiles
        // ====================================================================
        public async Task<List<GenericTaxProfileModel>> GetProfilesAsync(string farmId)
        {
            var list = new List<GenericTaxProfileModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenerictaxprofile_getall(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                var profile = new GenericTaxProfileModel
                {
                    GenericTaxProfileId = r.GetInt32(r.GetOrdinal("generictaxprofileid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    ProfileName = r.GetString(r.GetOrdinal("profilename")),
                    ProfileType = r.GetString(r.GetOrdinal("profiletype")),
                    TaxInclusive = r.GetBoolean(r.GetOrdinal("taxinclusive")),
                    SalesApplicable = r.GetBoolean(r.GetOrdinal("salesapplicable")),
                    PurchaseApplicable = r.GetBoolean(r.GetOrdinal("purchaseapplicable")),
                    ExpenseApplicable = r.GetBoolean(r.GetOrdinal("expenseapplicable")),
                    DefaultRecoverability = r.GetString(r.GetOrdinal("defaultrecoverability")),
                    DefaultRecoveryPercent = r.GetDecimal(r.GetOrdinal("defaultrecoverypercent")),
                    GenericTaxAuthorityId = r.IsDBNull(r.GetOrdinal("generictaxauthorityid")) ? null : r.GetInt32(r.GetOrdinal("generictaxauthorityid")),
                    AuthorityName = r.IsDBNull(r.GetOrdinal("authorityname")) ? null : r.GetString(r.GetOrdinal("authorityname")),
                    GenericTaxRegistrationId = r.IsDBNull(r.GetOrdinal("generictaxregistrationid")) ? null : r.GetInt32(r.GetOrdinal("generictaxregistrationid")),
                    RegistrationNumber = r.IsDBNull(r.GetOrdinal("registrationnumber")) ? null : r.GetString(r.GetOrdinal("registrationnumber")),
                    TaxClassification = r.IsDBNull(r.GetOrdinal("taxclassification")) ? null : r.GetString(r.GetOrdinal("taxclassification")),
                    IsActive = r.GetBoolean(r.GetOrdinal("isactive")),
                    Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                    CreatedBy = r.IsDBNull(r.GetOrdinal("createdby")) ? null : r.GetString(r.GetOrdinal("createdby")),
                    CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                    UpdatedAt = r.IsDBNull(r.GetOrdinal("updatedat")) ? null : r.GetDateTime(r.GetOrdinal("updatedat")),
                };

                // Parse components from JSONB
                var compJson = r.IsDBNull(r.GetOrdinal("components")) ? "[]" : r.GetString(r.GetOrdinal("components"));
                try
                {
                    profile.Components = System.Text.Json.JsonSerializer.Deserialize<List<GenericTaxProfileComponentModel>>(compJson,
                        new System.Text.Json.JsonSerializerOptions { PropertyNameCaseInsensitive = true }) ?? new();
                }
                catch { profile.Components = new(); }

                list.Add(profile);
            }
            return list;
        }

        public async Task<int> UpsertProfileAsync(string farmId, GenericTaxProfileModel m, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            var componentsJson = System.Text.Json.JsonSerializer.Serialize(m.Components.Select(comp => new
            {
                componentName = comp.ComponentName,
                taxRate = comp.TaxRate,
                calculationOrder = comp.CalculationOrder,
                calculationBasis = comp.CalculationBasis,
                isActive = comp.IsActive,
            }));
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxprofile_upsert(p_farmid => @F::text, p_id => @Id::int, p_profilename => @Name::varchar, " +
                "p_profiletype => @Type::varchar, p_taxinclusive => @Incl::boolean, p_salesapplicable => @Sales::boolean, " +
                "p_purchaseapplicable => @Purch::boolean, p_expenseapplicable => @Exp::boolean, " +
                "p_defaultrecoverability => @Recov::varchar, p_defaultrecoverypercent => @RecovPct::decimal, " +
                "p_generictaxauthorityid => @AuthId::int, p_generictaxregistrationid => @RegId::int, " +
                "p_taxclassification => @Class::varchar, p_isactive => @Active::boolean, p_notes => @Notes::varchar, " +
                "p_createdby => @By::text, p_components => @Comp::jsonb)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", m.GenericTaxProfileId > 0 ? m.GenericTaxProfileId : (object)DBNull.Value);
            cmd.Parameters.AddWithValue("@Name", m.ProfileName);
            cmd.Parameters.AddWithValue("@Type", m.ProfileType ?? "Standard");
            cmd.Parameters.AddWithValue("@Incl", m.TaxInclusive);
            cmd.Parameters.AddWithValue("@Sales", m.SalesApplicable);
            cmd.Parameters.AddWithValue("@Purch", m.PurchaseApplicable);
            cmd.Parameters.AddWithValue("@Exp", m.ExpenseApplicable);
            cmd.Parameters.AddWithValue("@Recov", m.DefaultRecoverability ?? "FullyRecoverable");
            cmd.Parameters.AddWithValue("@RecovPct", m.DefaultRecoveryPercent);
            cmd.Parameters.AddWithValue("@AuthId", (object?)m.GenericTaxAuthorityId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RegId", (object?)m.GenericTaxRegistrationId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Class", (object?)m.TaxClassification ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Active", m.IsActive);
            cmd.Parameters.AddWithValue("@Notes", (object?)m.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Comp", NpgsqlDbType.Jsonb) { Value = componentsJson });
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task DeleteProfileAsync(string farmId, int profileId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenerictaxprofile_delete(p_farmid => @F::text, p_id => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", profileId);
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Profile Versions
        // ====================================================================
        public async Task<List<GenericTaxProfileVersionModel>> GetProfileVersionsAsync(string farmId, int profileId)
        {
            var list = new List<GenericTaxProfileVersionModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenerictaxprofileversion_getall(p_farmid => @F::text, p_profileid => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", profileId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericTaxProfileVersionModel
                {
                    GenericTaxProfileVersionId = r.GetInt32(r.GetOrdinal("generictaxprofileversionid")),
                    GenericTaxProfileId = r.GetInt32(r.GetOrdinal("generictaxprofileid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    EffectiveFrom = r.GetDateTime(r.GetOrdinal("effectivefrom")),
                    EffectiveTo = r.IsDBNull(r.GetOrdinal("effectiveto")) ? null : r.GetDateTime(r.GetOrdinal("effectiveto")),
                    RateSnapshot = r.IsDBNull(r.GetOrdinal("ratesnapshot")) ? "[]" : r.GetString(r.GetOrdinal("ratesnapshot")),
                    ChangedBy = r.IsDBNull(r.GetOrdinal("changedby")) ? null : r.GetString(r.GetOrdinal("changedby")),
                    ChangeReason = r.IsDBNull(r.GetOrdinal("changereason")) ? null : r.GetString(r.GetOrdinal("changereason")),
                    CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                });
            }
            return list;
        }

        public async Task<int> SaveProfileVersionAsync(string farmId, int profileId, DateTime effectiveFrom, DateTime? effectiveTo, string rateSnapshot, string? changedBy, string? changeReason)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxprofileversion_save(p_farmid => @F::text, p_profileid => @Id::int, " +
                "p_effectivefrom => @From::date, p_effectiveto => @To::date, p_ratesnapshot => @Snap::jsonb, " +
                "p_changedby => @By::text, p_changereason => @Reason::varchar)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", profileId);
            cmd.Parameters.AddWithValue("@From", effectiveFrom);
            cmd.Parameters.AddWithValue("@To", (object?)effectiveTo ?? DBNull.Value);
            cmd.Parameters.Add(new NpgsqlParameter("@Snap", NpgsqlDbType.Jsonb) { Value = rateSnapshot });
            cmd.Parameters.AddWithValue("@By", (object?)changedBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Reason", (object?)changeReason ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Company Tax Settings
        // ====================================================================
        public async Task<GenericCompanyTaxSettingsModel?> GetCompanySettingsAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericcompanytaxsettings_get(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;
            return new GenericCompanyTaxSettingsModel
            {
                GenericCompanyTaxSettingsId = r.GetInt32(r.GetOrdinal("genericcompanytaxsettingsid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                TaxEnabled = r.GetBoolean(r.GetOrdinal("taxenabled")),
                TaxRegime = r.GetString(r.GetOrdinal("taxregime")),
                TaxRegistered = r.GetBoolean(r.GetOrdinal("taxregistered")),
                DefaultSalesTaxProfileId = r.IsDBNull(r.GetOrdinal("defaultsalestaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("defaultsalestaxprofileid")),
                SalesProfileName = r.IsDBNull(r.GetOrdinal("salesprofilename")) ? null : r.GetString(r.GetOrdinal("salesprofilename")),
                DefaultPurchaseTaxProfileId = r.IsDBNull(r.GetOrdinal("defaultpurchasetaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("defaultpurchasetaxprofileid")),
                PurchaseProfileName = r.IsDBNull(r.GetOrdinal("purchaseprofilename")) ? null : r.GetString(r.GetOrdinal("purchaseprofilename")),
                DefaultExpenseTaxProfileId = r.IsDBNull(r.GetOrdinal("defaultexpensetaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("defaultexpensetaxprofileid")),
                ExpenseProfileName = r.IsDBNull(r.GetOrdinal("expenseprofilename")) ? null : r.GetString(r.GetOrdinal("expenseprofilename")),
                DefaultPricingMethod = r.GetString(r.GetOrdinal("defaultpricingmethod")),
                DefaultRecoverability = r.GetString(r.GetOrdinal("defaultrecoverability")),
                DefaultRecoveryPercent = r.GetDecimal(r.GetOrdinal("defaultrecoverypercent")),
                TaxReportingBasis = r.GetString(r.GetOrdinal("taxreportingbasis")),
                ReportingFrequency = r.GetString(r.GetOrdinal("reportingfrequency")),
                FilingDeadlineDays = r.GetInt32(r.GetOrdinal("filingdeadlinedays")),
                PaymentDeadlineDays = r.GetInt32(r.GetOrdinal("paymentdeadlinedays")),
                TaxRoundingRule = r.GetString(r.GetOrdinal("taxroundingrule")),
                TaxRoundingLevel = r.GetString(r.GetOrdinal("taxroundinglevel")),
                Notes = r.IsDBNull(r.GetOrdinal("notes")) ? null : r.GetString(r.GetOrdinal("notes")),
                ChangedBy = r.IsDBNull(r.GetOrdinal("changedby")) ? null : r.GetString(r.GetOrdinal("changedby")),
                CreatedAt = r.GetDateTime(r.GetOrdinal("createdat")),
                UpdatedAt = r.IsDBNull(r.GetOrdinal("updatedat")) ? null : r.GetDateTime(r.GetOrdinal("updatedat")),
            };
        }

        public async Task SaveCompanySettingsAsync(string farmId, GenericCompanyTaxSettingsSaveRequest req, string? changedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericcompanytaxsettings_save(p_farmid => @F::text, p_taxenabled => @Enabled::boolean, " +
                "p_taxregime => @Regime::varchar, p_taxregistered => @Registered::boolean, " +
                "p_defaultsalestaxprofileid => @SalesId::int, p_defaultpurchasetaxprofileid => @PurchId::int, " +
                "p_defaultexpensetaxprofileid => @ExpId::int, p_defaultpricingmethod => @Pricing::varchar, " +
                "p_defaultrecoverability => @Recov::varchar, p_defaultrecoverypercent => @RecovPct::decimal, " +
                "p_taxreportingbasis => @Basis::varchar, p_reportingfrequency => @Freq::varchar, " +
                "p_filingdeadlinedays => @FileDays::int, p_paymentdeadlinedays => @PayDays::int, " +
                "p_taxroundingrule => @RoundRule::varchar, p_taxroundinglevel => @RoundLevel::varchar, " +
                "p_notes => @Notes::varchar, p_changedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Enabled", req.TaxEnabled);
            cmd.Parameters.AddWithValue("@Regime", req.TaxRegime ?? "None");
            cmd.Parameters.AddWithValue("@Registered", req.TaxRegistered);
            cmd.Parameters.AddWithValue("@SalesId", (object?)req.DefaultSalesTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PurchId", (object?)req.DefaultPurchaseTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@ExpId", (object?)req.DefaultExpenseTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Pricing", req.DefaultPricingMethod ?? "TaxExclusive");
            cmd.Parameters.AddWithValue("@Recov", req.DefaultRecoverability ?? "FullyRecoverable");
            cmd.Parameters.AddWithValue("@RecovPct", req.DefaultRecoveryPercent);
            cmd.Parameters.AddWithValue("@Basis", req.TaxReportingBasis ?? "Invoice");
            cmd.Parameters.AddWithValue("@Freq", req.ReportingFrequency ?? "Monthly");
            cmd.Parameters.AddWithValue("@FileDays", req.FilingDeadlineDays);
            cmd.Parameters.AddWithValue("@PayDays", req.PaymentDeadlineDays);
            cmd.Parameters.AddWithValue("@RoundRule", req.TaxRoundingRule ?? "HalfUp");
            cmd.Parameters.AddWithValue("@RoundLevel", req.TaxRoundingLevel ?? "PerLine");
            cmd.Parameters.AddWithValue("@Notes", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)changedBy ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // Product Tax Config
        // ====================================================================
        public async Task<List<GenericProductTaxConfigModel>> GetProductTaxConfigsAsync(string farmId)
        {
            var list = new List<GenericProductTaxConfigModel>();
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproducttaxconfig_getall(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            await using var r = await cmd.ExecuteReaderAsync();
            while (await r.ReadAsync())
            {
                list.Add(new GenericProductTaxConfigModel
                {
                    GenericProductTaxConfigId = r.GetInt32(r.GetOrdinal("genericproducttaxconfigid")),
                    FarmId = r.GetString(r.GetOrdinal("farmid")),
                    GenericProductId = r.GetInt32(r.GetOrdinal("genericproductid")),
                    ProductName = r.IsDBNull(r.GetOrdinal("productname")) ? null : r.GetString(r.GetOrdinal("productname")),
                    SalesTaxMode = r.GetString(r.GetOrdinal("salestaxmode")),
                    SalesTaxProfileId = r.IsDBNull(r.GetOrdinal("salestaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("salestaxprofileid")),
                    SalesProfileName = r.IsDBNull(r.GetOrdinal("salesprofilename")) ? null : r.GetString(r.GetOrdinal("salesprofilename")),
                    SalesCustomRate = r.IsDBNull(r.GetOrdinal("salescustomrate")) ? null : r.GetDecimal(r.GetOrdinal("salescustomrate")),
                    PurchaseTaxMode = r.GetString(r.GetOrdinal("purchasetaxmode")),
                    PurchaseTaxProfileId = r.IsDBNull(r.GetOrdinal("purchasetaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("purchasetaxprofileid")),
                    PurchaseProfileName = r.IsDBNull(r.GetOrdinal("purchaseprofilename")) ? null : r.GetString(r.GetOrdinal("purchaseprofilename")),
                    PurchaseCustomRate = r.IsDBNull(r.GetOrdinal("purchasecustomrate")) ? null : r.GetDecimal(r.GetOrdinal("purchasecustomrate")),
                    RecoverabilityMode = r.GetString(r.GetOrdinal("recoverabilitymode")),
                    RecoveryPercent = r.IsDBNull(r.GetOrdinal("recoverypercent")) ? null : r.GetDecimal(r.GetOrdinal("recoverypercent")),
                });
            }
            return list;
        }

        public async Task<GenericProductTaxConfigModel?> GetProductTaxConfigAsync(string farmId, int productId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM spgenericproducttaxconfig_get(p_farmid => @F::text, p_productid => @Id::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", productId);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return null;
            return new GenericProductTaxConfigModel
            {
                GenericProductTaxConfigId = r.GetInt32(r.GetOrdinal("genericproducttaxconfigid")),
                FarmId = r.GetString(r.GetOrdinal("farmid")),
                GenericProductId = r.GetInt32(r.GetOrdinal("genericproductid")),
                SalesTaxMode = r.GetString(r.GetOrdinal("salestaxmode")),
                SalesTaxProfileId = r.IsDBNull(r.GetOrdinal("salestaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("salestaxprofileid")),
                SalesProfileName = r.IsDBNull(r.GetOrdinal("salesprofilename")) ? null : r.GetString(r.GetOrdinal("salesprofilename")),
                SalesCustomRate = r.IsDBNull(r.GetOrdinal("salescustomrate")) ? null : r.GetDecimal(r.GetOrdinal("salescustomrate")),
                SalesTaxClassification = r.IsDBNull(r.GetOrdinal("salestaxclassification")) ? null : r.GetString(r.GetOrdinal("salestaxclassification")),
                PurchaseTaxMode = r.GetString(r.GetOrdinal("purchasetaxmode")),
                PurchaseTaxProfileId = r.IsDBNull(r.GetOrdinal("purchasetaxprofileid")) ? null : r.GetInt32(r.GetOrdinal("purchasetaxprofileid")),
                PurchaseProfileName = r.IsDBNull(r.GetOrdinal("purchaseprofilename")) ? null : r.GetString(r.GetOrdinal("purchaseprofilename")),
                PurchaseCustomRate = r.IsDBNull(r.GetOrdinal("purchasecustomrate")) ? null : r.GetDecimal(r.GetOrdinal("purchasecustomrate")),
                RecoverabilityMode = r.GetString(r.GetOrdinal("recoverabilitymode")),
                RecoveryPercent = r.IsDBNull(r.GetOrdinal("recoverypercent")) ? null : r.GetDecimal(r.GetOrdinal("recoverypercent")),
            };
        }

        public async Task<int> SaveProductTaxConfigAsync(string farmId, GenericProductTaxConfigSaveRequest req, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericproducttaxconfig_save(p_farmid => @F::text, p_productid => @ProdId::int, " +
                "p_salestaxmode => @SM::varchar, p_salestaxprofileid => @SP::int, p_salescustomrate => @SR::decimal, " +
                "p_salestaxclassification => @SC::varchar, p_purchasetaxmode => @PM::varchar, " +
                "p_purchasetaxprofileid => @PP::int, p_purchasecustomrate => @PR::decimal, " +
                "p_recoverabilitymode => @RM::varchar, p_recoverypercent => @RP::decimal, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@ProdId", req.GenericProductId);
            cmd.Parameters.AddWithValue("@SM", req.SalesTaxMode ?? "CompanyDefault");
            cmd.Parameters.AddWithValue("@SP", (object?)req.SalesTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SR", (object?)req.SalesCustomRate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SC", (object?)req.SalesTaxClassification ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PM", req.PurchaseTaxMode ?? "CompanyDefault");
            cmd.Parameters.AddWithValue("@PP", (object?)req.PurchaseTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PR", (object?)req.PurchaseCustomRate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RM", req.RecoverabilityMode ?? "CompanyDefault");
            cmd.Parameters.AddWithValue("@RP", (object?)req.RecoveryPercent ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Service Tax Config
        // ====================================================================
        public async Task<int> SaveServiceTaxConfigAsync(string farmId, GenericServiceTaxConfigSaveRequest req, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenericservicetaxconfig_save(p_farmid => @F::text, p_serviceid => @SvcId::int, " +
                "p_salestaxmode => @SM::varchar, p_salestaxprofileid => @SP::int, p_salescustomrate => @SR::decimal, " +
                "p_salestaxclassification => @SC::varchar, p_purchasetaxmode => @PM::varchar, " +
                "p_purchasetaxprofileid => @PP::int, p_purchasecustomrate => @PR::decimal, " +
                "p_recoverabilitymode => @RM::varchar, p_recoverypercent => @RP::decimal, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@SvcId", req.GenericServiceId);
            cmd.Parameters.AddWithValue("@SM", req.SalesTaxMode ?? "CompanyDefault");
            cmd.Parameters.AddWithValue("@SP", (object?)req.SalesTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SR", (object?)req.SalesCustomRate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SC", (object?)req.SalesTaxClassification ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PM", req.PurchaseTaxMode ?? "CompanyDefault");
            cmd.Parameters.AddWithValue("@PP", (object?)req.PurchaseTaxProfileId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PR", (object?)req.PurchaseCustomRate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RM", req.RecoverabilityMode ?? "CompanyDefault");
            cmd.Parameters.AddWithValue("@RP", (object?)req.RecoveryPercent ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Tax Resolver
        // ====================================================================
        public async Task<GenericResolvedTaxModel> ResolveTaxAsync(string farmId, string transactionType, string itemType, int? itemId,
            string? overrideMode = null, decimal? overrideRate = null, int? overrideProfileId = null)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT * FROM fngeneric_resolvetax(p_farmid => @F::text, p_transactiontype => @TT::varchar, " +
                "p_itemtype => @IT::varchar, p_itemid => @IId::int, p_overridemode => @OM::varchar, " +
                "p_overriderate => @OR::decimal, p_overrideprofileid => @OP::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@TT", transactionType);
            cmd.Parameters.AddWithValue("@IT", itemType ?? "");
            cmd.Parameters.AddWithValue("@IId", (object?)itemId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OM", (object?)overrideMode ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OR", (object?)overrideRate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@OP", (object?)overrideProfileId ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync())
                return new GenericResolvedTaxModel();
            return new GenericResolvedTaxModel
            {
                ResolvedMode = r.GetString(r.GetOrdinal("resolved_mode")),
                ResolvedProfileId = r.IsDBNull(r.GetOrdinal("resolved_profile_id")) ? null : r.GetInt32(r.GetOrdinal("resolved_profile_id")),
                ResolvedRate = r.GetDecimal(r.GetOrdinal("resolved_rate")),
                TaxInclusive = r.GetBoolean(r.GetOrdinal("tax_inclusive")),
                Recoverability = r.GetString(r.GetOrdinal("recoverability")),
                RecoveryPercent = r.GetDecimal(r.GetOrdinal("recovery_percent")),
                ProfileName = r.IsDBNull(r.GetOrdinal("profile_name")) ? null : r.GetString(r.GetOrdinal("profile_name")),
                ProfileType = r.IsDBNull(r.GetOrdinal("profile_type")) ? null : r.GetString(r.GetOrdinal("profile_type")),
                Components = r.IsDBNull(r.GetOrdinal("components")) ? "[]" : r.GetString(r.GetOrdinal("components")),
            };
        }

        // ====================================================================
        // JSON query helpers (631) — return raw JSON for the frontend
        // ====================================================================
        private async Task<string> JsonQueryAsync(string sql, params (string name, object? value)[] parms)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value) in parms)
                cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            var rows = new System.Text.StringBuilder("[");
            var first = true;
            while (await r.ReadAsync())
            {
                if (!first) rows.Append(',');
                first = false;
                rows.Append('{');
                for (int i = 0; i < r.FieldCount; i++)
                {
                    if (i > 0) rows.Append(',');
                    var n = r.GetName(i);
                    rows.Append('"').Append(n).Append("\":");
                    if (r.IsDBNull(i)) rows.Append("null");
                    else if (r.GetFieldType(i) == typeof(bool)) rows.Append(r.GetBoolean(i) ? "true" : "false");
                    else if (r.GetFieldType(i) == typeof(decimal) || r.GetFieldType(i) == typeof(int) || r.GetFieldType(i) == typeof(long))
                        rows.Append(r.GetValue(i));
                    else rows.Append('"').Append(r.GetValue(i)?.ToString()?.Replace("\"", "\\\"") ?? "").Append('"');
                }
                rows.Append('}');
            }
            rows.Append(']');
            return rows.ToString();
        }

        public async Task<string> GetSalesTaxRegisterAsync(string farmId, DateTime from, DateTime to)
            => await JsonQueryAsync("SELECT * FROM fngeneric_salestaxregister(p_farmid => @F::text, p_from => @A::date, p_to => @B::date)",
                ("@F", farmId), ("@A", from), ("@B", to));

        public async Task<string> GetPurchaseTaxRegisterAsync(string farmId, DateTime from, DateTime to)
            => await JsonQueryAsync("SELECT * FROM fngeneric_purchasetaxregister(p_farmid => @F::text, p_from => @A::date, p_to => @B::date)",
                ("@F", farmId), ("@A", from), ("@B", to));

        public async Task<string> GetTaxLiabilitiesAsync(string farmId)
            => await JsonQueryAsync("SELECT * FROM fngeneric_taxliabilities(p_farmid => @F::text)", ("@F", farmId));

        public async Task<string> GetTaxCreditsAsync(string farmId)
            => await JsonQueryAsync("SELECT * FROM fngeneric_taxcredits(p_farmid => @F::text)", ("@F", farmId));

        public async Task<string> GetPendingPaymentsAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenerictax_pendingpayments(p_farmid => @F::text)::text", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            var result = await cmd.ExecuteScalarAsync();
            return result is string s ? s : "{}";
        }

        public async Task<string> GetTaxPaymentsAsync(string farmId, DateTime from, DateTime to)
            => await JsonQueryAsync("SELECT * FROM fngeneric_taxpayments(p_farmid => @F::text, p_from => @A::date, p_to => @B::date)",
                ("@F", farmId), ("@A", from), ("@B", to));

        public async Task<string> GetTaxHistoryAsync(string farmId, DateTime from, DateTime to)
            => await JsonQueryAsync("SELECT * FROM fngeneric_taxhistory(p_farmid => @F::text, p_from => @A::date, p_to => @B::date)",
                ("@F", farmId), ("@A", from), ("@B", to));

        public async Task<int> RecordTaxPaymentAsync(string farmId, GenericTaxPaymentRequest req, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxpayment_record(p_farmid => @F::text, p_paymenttype => @PT::varchar, " +
                "p_taxauthorityid => @Aid::int, p_taxregistrationid => @Rid::int, " +
                "p_periodstart => @PS::date, p_periodend => @PE::date, p_paymentamount => @Amt::decimal, " +
                "p_paymentdate => @PD::date, p_paymentmethod => @PM::varchar, p_genericcashaccountid => @CA::int, " +
                "p_governmentreference => @Ref::varchar, p_notes => @N::varchar, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@PT", req.PaymentType ?? "Payment");
            cmd.Parameters.AddWithValue("@Aid", (object?)req.TaxAuthorityId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Rid", (object?)req.TaxRegistrationId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PS", (object?)req.ReportingPeriodStart ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PE", (object?)req.ReportingPeriodEnd ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Amt", req.PaymentAmount);
            cmd.Parameters.AddWithValue("@PD", req.PaymentDate);
            cmd.Parameters.AddWithValue("@PM", (object?)req.PaymentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CA", (object?)req.GenericCashAccountId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Ref", (object?)req.GovernmentReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Tax Returns (632)
        // ====================================================================
        public async Task<string> GetTaxReturnsAsync(string farmId)
            => await JsonQueryAsync("SELECT * FROM spgenerictaxreturn_getall(p_farmid => @F::text)", ("@F", farmId));

        public async Task<int> UpsertTaxReturnAsync(string farmId, GenericTaxReturnRequest req, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxreturn_upsert(p_farmid => @F::text, p_id => @Id::int, " +
                "p_taxauthorityid => @Aid::int, p_taxregistrationid => @Rid::int, p_taxtype => @TT::varchar, " +
                "p_periodstart => @PS::date, p_periodend => @PE::date, p_filingdeadline => @FD::date, " +
                "p_paymentdeadline => @PD::date, p_adjustments => @Adj::decimal, p_openingcredits => @OC::decimal, " +
                "p_notes => @N::varchar, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", req.GenericTaxReturnId > 0 ? req.GenericTaxReturnId : (object)DBNull.Value);
            cmd.Parameters.AddWithValue("@Aid", (object?)req.TaxAuthorityId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Rid", (object?)req.TaxRegistrationId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TT", (object?)req.TaxType ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PS", req.PeriodStart);
            cmd.Parameters.AddWithValue("@PE", req.PeriodEnd);
            cmd.Parameters.AddWithValue("@FD", (object?)req.FilingDeadline ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PD", (object?)req.PaymentDeadline ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Adj", req.Adjustments);
            cmd.Parameters.AddWithValue("@OC", req.OpeningCredits);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task FileTaxReturnAsync(string farmId, int id, string? filingReference, string? filedBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenerictaxreturn_file(p_farmid => @F::text, p_id => @Id::int, p_filingreference => @Ref::varchar, p_filedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@Ref", (object?)filingReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)filedBy ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task UpdateTaxReturnStatusAsync(string farmId, int id, string status, string? by)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenerictaxreturn_updatestatus(p_farmid => @F::text, p_id => @Id::int, p_filingstatus => @S::varchar, p_by => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", id);
            cmd.Parameters.AddWithValue("@S", status);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<string> GetTaxReturnDataAsync(string farmId, int id)
            => await JsonQueryAsync("SELECT * FROM spgenerictaxreturn_getdata(p_farmid => @F::text, p_id => @Id::int)", ("@F", farmId), ("@Id", id));

        // ====================================================================
        // Historical Reconciliation (634)
        // ====================================================================
        public async Task<string> GetOpeningBalancesAsync(string farmId)
            => await JsonQueryAsync("SELECT * FROM spgenerictaxopeningbalance_getall(p_farmid => @F::text)", ("@F", farmId));

        public async Task<int> UpsertOpeningBalanceAsync(string farmId, GenericTaxOpeningBalanceRequest req, string? createdBy)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxopeningbalance_upsert(p_farmid => @F::text, p_id => @Id::int, " +
                "p_balancetype => @BT::varchar, p_amount => @Amt::decimal, p_effectivedate => @ED::date, " +
                "p_description => @D::varchar, p_supportingdocument => @SD::varchar, " +
                "p_reconciliationnotes => @RN::varchar, p_taxauthorityid => @Aid::int, " +
                "p_taxregistrationid => @Rid::int, p_createdby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", req.Id > 0 ? req.Id : (object)DBNull.Value);
            cmd.Parameters.AddWithValue("@BT", req.BalanceType ?? "Liability");
            cmd.Parameters.AddWithValue("@Amt", req.Amount);
            cmd.Parameters.AddWithValue("@ED", req.EffectiveDate);
            cmd.Parameters.AddWithValue("@D", (object?)req.Description ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SD", (object?)req.SupportingDocument ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@RN", (object?)req.ReconciliationNotes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Aid", (object?)req.TaxAuthorityId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Rid", (object?)req.TaxRegistrationId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task<string> ScanHistoricalTaxAsync(string farmId)
            => await JsonQueryAsync("SELECT * FROM fngeneric_historicaltaxscan(p_farmid => @F::text)", ("@F", farmId));

        public async Task ClassifyHistoricalTaxAsync(string farmId, string sourceType, int sourceId, string recoverability, decimal recoveryPercent, string? by)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictax_classifyhistorical(p_farmid => @F::text, p_sourcetype => @ST::varchar, " +
                "p_sourceid => @SId::int, p_recoverability => @R::varchar, p_recoverypercent => @RP::decimal, " +
                "p_classifiedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@ST", sourceType);
            cmd.Parameters.AddWithValue("@SId", sourceId);
            cmd.Parameters.AddWithValue("@R", recoverability);
            cmd.Parameters.AddWithValue("@RP", recoveryPercent);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<int> LinkPaymentToTaxAsync(string farmId, int expenseId, string? by)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT spgenerictax_linkpayment(p_farmid => @F::text, p_expenseid => @Id::int, p_linkedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", expenseId);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        // ====================================================================
        // Project & Partnership (633)
        // ====================================================================
        public async Task<GenericTaxSummaryModel> GetTaxSummaryByProjectAsync(string farmId, DateTime from, DateTime to, int? projectId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM fngeneric_taxsummary_project(p_farmid => @F::text, p_from => @A::date, p_to => @B::date, p_projectid => @P::int)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@A", from);
            cmd.Parameters.AddWithValue("@B", to);
            cmd.Parameters.AddWithValue("@P", (object?)projectId ?? DBNull.Value);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return new GenericTaxSummaryModel();
            return new GenericTaxSummaryModel
            {
                OutputTaxCharged = r.GetDecimal(0), OutputTaxCollected = r.GetDecimal(1),
                PurchaseTaxIncurred = r.GetDecimal(2), PurchaseTaxPaid = r.GetDecimal(3),
                RecoverableTax = r.GetDecimal(4), NonRecoverableTax = r.GetDecimal(5),
                TaxPaymentsMade = r.GetDecimal(6), OutstandingPayable = r.GetDecimal(7),
                AvailableCredits = r.GetDecimal(8),
            };
        }

        public async Task<string> GetTaxByProjectAsync(string farmId, DateTime from, DateTime to)
            => await JsonQueryAsync("SELECT * FROM fngeneric_taxbyproject(p_farmid => @F::text, p_from => @A::date, p_to => @B::date)",
                ("@F", farmId), ("@A", from), ("@B", to));

        public async Task<decimal> GetTaxReserveAsync(string farmId)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT fngeneric_taxreserve(p_farmid => @F::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            var result = await cmd.ExecuteScalarAsync();
            return result is null || result is DBNull ? 0m : Convert.ToDecimal(result);
        }

        // ====================================================================
        // Tax Summary (630)
        // ====================================================================
        public async Task<GenericTaxSummaryModel> GetTaxSummaryAsync(string farmId, DateTime from, DateTime to)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT * FROM fngeneric_taxsummary(p_farmid => @F::text, p_from => @From::date, p_to => @To::date)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@From", from);
            cmd.Parameters.AddWithValue("@To", to);
            await using var r = await cmd.ExecuteReaderAsync();
            if (!await r.ReadAsync()) return new GenericTaxSummaryModel();
            return new GenericTaxSummaryModel
            {
                OutputTaxCharged = r.GetDecimal(0),
                OutputTaxCollected = r.GetDecimal(1),
                PurchaseTaxIncurred = r.GetDecimal(2),
                PurchaseTaxPaid = r.GetDecimal(3),
                RecoverableTax = r.GetDecimal(4),
                NonRecoverableTax = r.GetDecimal(5),
                TaxPaymentsMade = r.GetDecimal(6),
                OutstandingPayable = r.GetDecimal(7),
                AvailableCredits = r.GetDecimal(8),
            };
        }

        // ====================================================================
        // 681: Tax Credit Utilization & Enhanced Registers
        // ====================================================================
        public async Task<string> GetPurchaseRegisterV2Async(string farmId, string? from, string? to)
        {
            var fromDate = string.IsNullOrEmpty(from) ? (object)DBNull.Value : DateTime.Parse(from);
            var toDate = string.IsNullOrEmpty(to) ? (object)DBNull.Value : DateTime.Parse(to);
            return await JsonQueryAsync(
                "SELECT * FROM spgenerictax_purchaseregister_v2(p_farmid => @F::text, p_from => @From::date, p_to => @To::date)",
                ("@F", farmId), ("@From", fromDate), ("@To", toDate));
        }

        public async Task<string> GetCreditsAndRefundsAsync(string farmId, string? from, string? to)
        {
            var fromDate = string.IsNullOrEmpty(from) ? (object)DBNull.Value : DateTime.Parse(from);
            var toDate = string.IsNullOrEmpty(to) ? (object)DBNull.Value : DateTime.Parse(to);
            return await JsonQueryAsync(
                "SELECT * FROM spgenerictax_getcreditsandrefunds(p_farmid => @F::text, p_from => @From::date, p_to => @To::date)",
                ("@F", farmId), ("@From", fromDate), ("@To", toDate));
        }

        public async Task<long> UtilizeCreditAsync(string farmId, TaxCreditUtilizationRequest req, string? by)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictax_utilizecredit(p_farmid => @F::text, p_sourcetype => @ST::text, p_sourceid => @SI::int, " +
                "p_targettype => @TT::text, p_targetid => @TI::int, p_amount => @A::numeric, " +
                "p_effectivedate => @ED::timestamp, p_taxreturnid => @TR::int, p_settlementref => @SR::text, p_by => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@ST", req.SourceType);
            cmd.Parameters.AddWithValue("@SI", req.SourceId);
            cmd.Parameters.AddWithValue("@TT", (object?)req.TargetType ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TI", (object?)req.TargetId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@A", req.Amount);
            cmd.Parameters.AddWithValue("@ED", (object?)req.EffectiveDate ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@TR", (object?)req.TaxReturnId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@SR", (object?)req.SettlementReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            return Convert.ToInt64(await cmd.ExecuteScalarAsync());
        }

        public async Task ReverseUtilizationAsync(string farmId, long utilizationId, string? reason, string? by)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictax_reverseutilization(p_farmid => @F::text, p_utilizationid => @Id::bigint, p_reason => @R::text, p_by => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", utilizationId);
            cmd.Parameters.AddWithValue("@R", (object?)reason ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        // ====================================================================
        // 692: Payment Allocation & Credit Recovery
        // ====================================================================
        public async Task<int> RecordAllocatedPaymentAsync(string farmId, GenericTaxPaymentRequest req, string? createdBy)
        {
            // Convert allocations to JSONB
            string? allocJson = null;
            if (req.Allocations != null && req.Allocations.Count > 0)
            {
                allocJson = System.Text.Json.JsonSerializer.Serialize(
                    req.Allocations.Select(a => new { ledgerId = a.LedgerId, amount = a.Amount }));
            }

            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxpayment_record_allocated(" +
                "p_farmid => @F::text, p_paymenttype => @PT::varchar, " +
                "p_taxauthorityid => @Aid::int, p_taxregistrationid => @Rid::int, " +
                "p_periodstart => @PS::date, p_periodend => @PE::date, p_paymentamount => @Amt::decimal, " +
                "p_paymentdate => @PD::date, p_paymentmethod => @PM::varchar, p_genericcashaccountid => @CA::int, " +
                "p_governmentreference => @Ref::varchar, p_notes => @N::varchar, p_createdby => @By::text, " +
                "p_allocations => @Alloc::jsonb, p_creditamount => @CreditAmt::decimal)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@PT", req.PaymentType ?? "Payment");
            cmd.Parameters.AddWithValue("@Aid", (object?)req.TaxAuthorityId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Rid", (object?)req.TaxRegistrationId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PS", (object?)req.ReportingPeriodStart ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@PE", (object?)req.ReportingPeriodEnd ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Amt", req.PaymentAmount);
            cmd.Parameters.AddWithValue("@PD", req.PaymentDate);
            cmd.Parameters.AddWithValue("@PM", (object?)req.PaymentMethod ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CA", (object?)req.GenericCashAccountId ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Ref", (object?)req.GovernmentReference ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@N", (object?)req.Notes ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)createdBy ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@Alloc", (object?)allocJson ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@CreditAmt", req.CreditAmount);
            return Convert.ToInt32(await cmd.ExecuteScalarAsync());
        }

        public async Task ReversePaymentAsync(string farmId, int paymentId, string? reason, string? by)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(
                "SELECT spgenerictaxpayment_reverse(p_farmid => @F::text, p_paymentid => @Id::int, " +
                "p_reason => @R::text, p_reversedby => @By::text)", c);
            cmd.Parameters.AddWithValue("@F", farmId);
            cmd.Parameters.AddWithValue("@Id", paymentId);
            cmd.Parameters.AddWithValue("@R", (object?)reason ?? DBNull.Value);
            cmd.Parameters.AddWithValue("@By", (object?)by ?? DBNull.Value);
            await cmd.ExecuteNonQueryAsync();
        }

        public async Task<string> GetPaymentDetailsAsync(string farmId, int paymentId)
            => await JsonbScalarAsync(
                "SELECT spgenerictax_getpaymentdetails(p_farmid => @F::text, p_paymentid => @Id::int)",
                ("@F", farmId), ("@Id", paymentId));

        public async Task<string> GetObligationHistoryAsync(string farmId, long ledgerId)
            => await JsonbScalarAsync(
                "SELECT spgenerictax_obligationhistory(p_farmid => @F::text, p_ledger_id => @Id::bigint)",
                ("@F", farmId), ("@Id", ledgerId));

        public async Task<string> GetCreditHistoryAsync(string farmId, string sourceType, int sourceId)
            => await JsonbScalarAsync(
                "SELECT spgenerictax_credithistory(p_farmid => @F::text, p_source_type => @ST::text, p_source_id => @SI::int)",
                ("@F", farmId), ("@ST", sourceType), ("@SI", sourceId));

        public async Task<string> GetCompatibleObligationsAsync(string farmId, int? taxAuthorityId)
            => await JsonbScalarAsync(
                "SELECT spgenerictax_getcompatibleobligations(p_farmid => @F::text, p_taxauthorityid => @Aid::int)",
                ("@F", farmId), ("@Aid", (object?)taxAuthorityId ?? DBNull.Value));

        // Helper: execute a query that returns a single JSONB scalar value
        private async Task<string> JsonbScalarAsync(string sql, params (string name, object? value)[] parms)
        {
            await using var c = new NpgsqlConnection(_cs);
            await c.OpenAsync();
            await using var cmd = new NpgsqlCommand(sql, c);
            foreach (var (name, value) in parms)
                cmd.Parameters.AddWithValue(name, value ?? DBNull.Value);
            var result = await cmd.ExecuteScalarAsync();
            return result?.ToString() ?? "{}";
        }
    }
}
