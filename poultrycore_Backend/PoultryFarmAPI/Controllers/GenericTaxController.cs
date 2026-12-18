// Generic Tax Configuration Controller (migration 628).
//
//   GET/POST  api/generic-company/{farmId}/tax/authorities
//   GET/POST  api/generic-company/{farmId}/tax/registrations
//   GET/POST  api/generic-company/{farmId}/tax/profiles
//   DELETE     api/generic-company/{farmId}/tax/profiles/{id}
//   GET/POST  api/generic-company/{farmId}/tax/profiles/{id}/versions
//   GET/PUT   api/generic-company/{farmId}/tax/settings
//   GET       api/generic-company/{farmId}/tax/product-configs
//   GET/POST  api/generic-company/{farmId}/tax/product-configs/{productId}
//   POST      api/generic-company/{farmId}/tax/service-configs
//   POST      api/generic-company/{farmId}/tax/resolve

using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/tax")]
    [RequireCompanyType("Generic")]
    public class GenericTaxController : ControllerBase
    {
        private readonly IGenericTaxConfigService _tax;
        public GenericTaxController(IGenericTaxConfigService tax) => _tax = tax;

        private string? GetUser() => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        // =================================================================
        // Tax Authorities
        // =================================================================
        [HttpGet("authorities")]
        public async Task<ActionResult> GetAuthorities(string farmId)
            => Ok(await _tax.GetAuthoritiesAsync(farmId));

        [HttpPost("authorities")]
        public async Task<ActionResult> UpsertAuthority(string farmId, [FromBody] GenericTaxAuthorityModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var id = await _tax.UpsertAuthorityAsync(farmId, m, GetUser());
                return Ok(new { id });
            }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return Conflict(new { message = "A tax authority with this name already exists." });
            }
        }

        // =================================================================
        // Tax Registrations
        // =================================================================
        [HttpGet("registrations")]
        public async Task<ActionResult> GetRegistrations(string farmId)
            => Ok(await _tax.GetRegistrationsAsync(farmId));

        [HttpPost("registrations")]
        public async Task<ActionResult> UpsertRegistration(string farmId, [FromBody] GenericTaxRegistrationModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _tax.UpsertRegistrationAsync(farmId, m, GetUser());
            return Ok(new { id });
        }

        // =================================================================
        // Tax Profiles
        // =================================================================
        [HttpGet("profiles")]
        public async Task<ActionResult> GetProfiles(string farmId)
            => Ok(await _tax.GetProfilesAsync(farmId));

        [HttpPost("profiles")]
        public async Task<ActionResult> UpsertProfile(string farmId, [FromBody] GenericTaxProfileModel m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var id = await _tax.UpsertProfileAsync(farmId, m, GetUser());
                return Ok(new { id });
            }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return Conflict(new { message = "A tax profile with this name already exists." });
            }
        }

        [HttpDelete("profiles/{id:int}")]
        public async Task<ActionResult> DeleteProfile(string farmId, int id)
        {
            try
            {
                await _tax.DeleteProfileAsync(farmId, id);
                return Ok(new { deleted = true });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return Conflict(new { message = ex.MessageText });
            }
        }

        // =================================================================
        // Tax Profile Versions (effective-dated)
        // =================================================================
        [HttpGet("profiles/{id:int}/versions")]
        public async Task<ActionResult> GetProfileVersions(string farmId, int id)
            => Ok(await _tax.GetProfileVersionsAsync(farmId, id));

        [HttpPost("profiles/{id:int}/versions")]
        public async Task<ActionResult> SaveProfileVersion(string farmId, int id, [FromBody] GenericTaxProfileVersionModel m)
        {
            var vId = await _tax.SaveProfileVersionAsync(farmId, id, m.EffectiveFrom, m.EffectiveTo, m.RateSnapshot, GetUser(), m.ChangeReason);
            return Ok(new { id = vId });
        }

        // =================================================================
        // Company Tax Settings
        // =================================================================
        [HttpGet("settings")]
        public async Task<ActionResult> GetSettings(string farmId)
        {
            var s = await _tax.GetCompanySettingsAsync(farmId);
            return Ok(s ?? new GenericCompanyTaxSettingsModel { FarmId = farmId });
        }

        [HttpPut("settings")]
        public async Task<ActionResult> SaveSettings(string farmId, [FromBody] GenericCompanyTaxSettingsSaveRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            await _tax.SaveCompanySettingsAsync(farmId, req, GetUser());
            return Ok(await _tax.GetCompanySettingsAsync(farmId));
        }

        // =================================================================
        // Product Tax Configs
        // =================================================================
        [HttpGet("product-configs")]
        public async Task<ActionResult> GetProductTaxConfigs(string farmId)
            => Ok(await _tax.GetProductTaxConfigsAsync(farmId));

        [HttpGet("product-configs/{productId:int}")]
        public async Task<ActionResult> GetProductTaxConfig(string farmId, int productId)
        {
            var c = await _tax.GetProductTaxConfigAsync(farmId, productId);
            return Ok(c ?? new GenericProductTaxConfigModel { FarmId = farmId, GenericProductId = productId });
        }

        [HttpPost("product-configs")]
        public async Task<ActionResult> SaveProductTaxConfig(string farmId, [FromBody] GenericProductTaxConfigSaveRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _tax.SaveProductTaxConfigAsync(farmId, req, GetUser());
            return Ok(new { id });
        }

        // =================================================================
        // Service Tax Configs
        // =================================================================
        [HttpPost("service-configs")]
        public async Task<ActionResult> SaveServiceTaxConfig(string farmId, [FromBody] GenericServiceTaxConfigSaveRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _tax.SaveServiceTaxConfigAsync(farmId, req, GetUser());
            return Ok(new { id });
        }

        // =================================================================
        // Tax Resolver (for frontend previews)
        // =================================================================
        [HttpPost("resolve")]
        public async Task<ActionResult> Resolve(string farmId, [FromBody] TaxResolveRequest req)
        {
            var result = await _tax.ResolveTaxAsync(farmId, req.TransactionType, req.ItemType, req.ItemId,
                req.OverrideMode, req.OverrideRate, req.OverrideProfileId);
            return Ok(result);
        }

        // =================================================================
        // Tax Summary & Management (630-631)
        // =================================================================
        [HttpGet("summary")]
        public async Task<ActionResult> GetSummary(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? projectId)
        {
            var f = from ?? new DateTime(DateTime.UtcNow.Year, DateTime.UtcNow.Month, 1);
            var t = to ?? DateTime.UtcNow.Date;
            if (projectId.HasValue)
                return Ok(await _tax.GetTaxSummaryByProjectAsync(farmId, f, t, projectId));
            return Ok(await _tax.GetTaxSummaryAsync(farmId, f, t));
        }

        [HttpGet("by-project")]
        public async Task<ActionResult> GetTaxByProject(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var f = from ?? new DateTime(DateTime.UtcNow.Year, 1, 1);
            var t = to ?? DateTime.UtcNow.Date;
            return Content(await _tax.GetTaxByProjectAsync(farmId, f, t), "application/json");
        }

        [HttpGet("reserve")]
        public async Task<ActionResult> GetTaxReserve(string farmId)
            => Ok(new { reserve = await _tax.GetTaxReserveAsync(farmId) });

        [HttpGet("sales-register")]
        public async Task<ActionResult> GetSalesTaxRegister(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var f = from ?? new DateTime(DateTime.UtcNow.Year, 1, 1);
            var t = to ?? DateTime.UtcNow.Date;
            return Content(await _tax.GetSalesTaxRegisterAsync(farmId, f, t), "application/json");
        }

        [HttpGet("purchase-register")]
        public async Task<ActionResult> GetPurchaseTaxRegister(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var f = from ?? new DateTime(DateTime.UtcNow.Year, 1, 1);
            var t = to ?? DateTime.UtcNow.Date;
            return Content(await _tax.GetPurchaseTaxRegisterAsync(farmId, f, t), "application/json");
        }

        [HttpGet("liabilities")]
        public async Task<ActionResult> GetTaxLiabilities(string farmId)
            => Content(await _tax.GetTaxLiabilitiesAsync(farmId), "application/json");

        [HttpGet("credits")]
        public async Task<ActionResult> GetTaxCredits(string farmId)
            => Content(await _tax.GetTaxCreditsAsync(farmId), "application/json");

        [HttpGet("pending-payments")]
        public async Task<ActionResult> GetPendingPayments(string farmId)
            => Content(await _tax.GetPendingPaymentsAsync(farmId), "application/json");

        [HttpGet("payments")]
        public async Task<ActionResult> GetTaxPayments(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var f = from ?? new DateTime(DateTime.UtcNow.Year, 1, 1);
            var t = to ?? DateTime.UtcNow.Date;
            return Content(await _tax.GetTaxPaymentsAsync(farmId, f, t), "application/json");
        }

        [HttpGet("history")]
        public async Task<ActionResult> GetTaxHistory(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var f = from ?? new DateTime(DateTime.UtcNow.Year, 1, 1);
            var t = to ?? DateTime.UtcNow.Date;
            return Content(await _tax.GetTaxHistoryAsync(farmId, f, t), "application/json");
        }

        // =================================================================
        // Historical Reconciliation (634)
        // =================================================================
        [HttpGet("opening-balances")]
        public async Task<ActionResult> GetOpeningBalances(string farmId)
            => Content(await _tax.GetOpeningBalancesAsync(farmId), "application/json");

        [HttpPost("opening-balances")]
        public async Task<ActionResult> UpsertOpeningBalance(string farmId, [FromBody] GenericTaxOpeningBalanceRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _tax.UpsertOpeningBalanceAsync(farmId, req, GetUser());
            return Ok(new { id });
        }

        [HttpGet("historical-scan")]
        public async Task<ActionResult> ScanHistoricalTax(string farmId)
            => Content(await _tax.ScanHistoricalTaxAsync(farmId), "application/json");

        [HttpPost("classify")]
        public async Task<ActionResult> ClassifyHistoricalTax(string farmId, [FromBody] GenericTaxClassifyRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            await _tax.ClassifyHistoricalTaxAsync(farmId, req.SourceType, req.SourceId, req.Recoverability, req.RecoveryPercent, GetUser());
            return Ok(new { classified = true });
        }

        [HttpPost("link-payment/{expenseId:int}")]
        public async Task<ActionResult> LinkPaymentToTax(string farmId, int expenseId)
        {
            try
            {
                var id = await _tax.LinkPaymentToTaxAsync(farmId, expenseId, GetUser());
                return Ok(new { id });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // =================================================================
        // Tax Returns (632)
        // =================================================================
        [HttpGet("returns")]
        public async Task<ActionResult> GetTaxReturns(string farmId)
            => Content(await _tax.GetTaxReturnsAsync(farmId), "application/json");

        [HttpPost("returns")]
        public async Task<ActionResult> UpsertTaxReturn(string farmId, [FromBody] GenericTaxReturnRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var id = await _tax.UpsertTaxReturnAsync(farmId, req, GetUser());
                return Ok(new { id });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return Conflict(new { message = ex.MessageText });
            }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return Conflict(new { message = "A return for this period and registration already exists." });
            }
        }

        [HttpPost("returns/{id:int}/file")]
        public async Task<ActionResult> FileTaxReturn(string farmId, int id, [FromBody] GenericTaxReturnFileRequest req)
        {
            try
            {
                await _tax.FileTaxReturnAsync(farmId, id, req.FilingReference, GetUser());
                return Ok(new { filed = true });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return Conflict(new { message = ex.MessageText });
            }
        }

        [HttpPut("returns/{id:int}/status")]
        public async Task<ActionResult> UpdateTaxReturnStatus(string farmId, int id, [FromBody] GenericTaxReturnStatusRequest req)
        {
            await _tax.UpdateTaxReturnStatusAsync(farmId, id, req.FilingStatus, GetUser());
            return Ok(new { updated = true });
        }

        [HttpGet("returns/{id:int}/data")]
        public async Task<ActionResult> GetTaxReturnData(string farmId, int id)
            => Content(await _tax.GetTaxReturnDataAsync(farmId, id), "application/json");

        [HttpPost("payments")]
        public async Task<ActionResult> RecordTaxPayment(string farmId, [FromBody] GenericTaxPaymentRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                // Use allocated payment when allocations are provided (692)
                int id;
                if (req.Allocations != null && req.Allocations.Count > 0)
                    id = await _tax.RecordAllocatedPaymentAsync(farmId, req, GetUser());
                else
                    id = await _tax.RecordTaxPaymentAsync(farmId, req, GetUser());
                return Ok(new { id });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // 692: Reverse a tax payment
        [HttpPost("payments/{paymentId:int}/reverse")]
        public async Task<ActionResult> ReversePayment(string farmId, int paymentId, [FromBody] TaxPaymentReversalRequest req)
        {
            try
            {
                await _tax.ReversePaymentAsync(farmId, paymentId, req.Reason, GetUser());
                return Ok(new { reversed = true });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // 692: Get payment details with allocations
        [HttpGet("payments/{paymentId:int}")]
        public async Task<ActionResult> GetPaymentDetails(string farmId, int paymentId)
            => Content(await _tax.GetPaymentDetailsAsync(farmId, paymentId), "application/json");

        // 692: Get settlement history for an obligation
        [HttpGet("obligations/{ledgerId:long}/history")]
        public async Task<ActionResult> GetObligationHistory(string farmId, long ledgerId)
            => Content(await _tax.GetObligationHistoryAsync(farmId, ledgerId), "application/json");

        // 692: Get recovery history for a credit
        [HttpGet("credits/{sourceType}/{sourceId:int}/history")]
        public async Task<ActionResult> GetCreditHistory(string farmId, string sourceType, int sourceId)
            => Content(await _tax.GetCreditHistoryAsync(farmId, sourceType, sourceId), "application/json");

        // 692: Get compatible outstanding obligations for credit recovery
        [HttpGet("compatible-obligations")]
        public async Task<ActionResult> GetCompatibleObligations(string farmId, [FromQuery] int? taxAuthorityId)
            => Content(await _tax.GetCompatibleObligationsAsync(farmId, taxAuthorityId), "application/json");

        // 681: Enhanced purchase register with actual recoverability
        [HttpGet("purchase-register-v2")]
        public async Task<ActionResult> GetPurchaseRegisterV2(string farmId, [FromQuery] string? from, [FromQuery] string? to)
            => Content(await _tax.GetPurchaseRegisterV2Async(farmId, from, to), "application/json");

        // 681: Tax credits & refunds with utilization traceability
        [HttpGet("credits-and-refunds")]
        public async Task<ActionResult> GetCreditsAndRefunds(string farmId, [FromQuery] string? from, [FromQuery] string? to)
            => Content(await _tax.GetCreditsAndRefundsAsync(farmId, from, to), "application/json");

        // 681: Utilize a tax credit
        [HttpPost("utilize-credit")]
        public async Task<ActionResult> UtilizeCredit(string farmId, [FromBody] TaxCreditUtilizationRequest req)
        {
            try
            {
                var id = await _tax.UtilizeCreditAsync(farmId, req, GetUser());
                return Ok(new { id });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        // 681: Reverse a tax credit utilization
        [HttpPost("reverse-utilization/{id:long}")]
        public async Task<ActionResult> ReverseUtilization(string farmId, long id, [FromBody] TaxUtilizationReverseRequest req)
        {
            try
            {
                await _tax.ReverseUtilizationAsync(farmId, id, req.Reason, GetUser());
                return Ok(new { reversed = true });
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }
    }

    public class TaxResolveRequest
    {
        public string TransactionType { get; set; } = "Sale";
        public string ItemType { get; set; } = "Product";
        public int? ItemId { get; set; }
        public string? OverrideMode { get; set; }
        public decimal? OverrideRate { get; set; }
        public int? OverrideProfileId { get; set; }
    }

    // 681: Tax credit utilization request
    public class TaxCreditUtilizationRequest
    {
        public string SourceType { get; set; } = "Purchase";
        public int SourceId { get; set; }
        public string? TargetType { get; set; }
        public int? TargetId { get; set; }
        public decimal Amount { get; set; }
        public DateTime? EffectiveDate { get; set; }
        public int? TaxReturnId { get; set; }
        public string? SettlementReference { get; set; }
    }

    // 681: Tax credit utilization reversal request
    public class TaxUtilizationReverseRequest
    {
        public string? Reason { get; set; }
    }
}
