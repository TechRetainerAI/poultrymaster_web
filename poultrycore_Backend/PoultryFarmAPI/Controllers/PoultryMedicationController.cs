// Medications & Vaccinations (migrations 538 + 539).
//
// PERMISSIONS: the route maps to poultry.medication in IamPermissionMap, through
// the global IamEnforcementFilter (shadow mode logs, Iam:Enforced blocks).
// GET = view; POST record an administration / dispose = create; PUT lot
// details, lot status, settings, planned product = edit. Reversal is a POST to
// administrations/{id}/reversal -- not a "reverse" segment, which the map turns
// into .approve -- and under Iam:Enforced it is checked explicitly against
// poultry.medication.delete. Buying medicine stays on the existing purchase
// endpoints with their own permissions.

using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [Authorize]
    [ApiController]
    [Route("api/Poultry/medications")]
    [RequireCompanyType("Poultry")]
    public class PoultryMedicationController : ControllerBase
    {
        private readonly IPoultryMedicationService _svc;
        private readonly IIamService _iam;
        private readonly IConfiguration _config;

        public PoultryMedicationController(IPoultryMedicationService svc, IIamService iam, IConfiguration config)
        {
            _svc = svc;
            _iam = iam;
            _config = config;
        }

        public record LotDetailsRequest(string FarmId, string? LotNumber, DateTime? ExpiryDate, string? StorageLocation);
        public record LotStatusRequest(string FarmId, string Status, string? Reason);
        public record DisposeRequest(string FarmId, decimal Quantity, string Kind, string? Note, DateTime? Date, string? RequestKey);
        public record SettingsRequest(string FarmId, int ExpiryWarningDays);
        public record ReasonRequest(string FarmId, string Reason);
        public record MilestoneItemRequest(string FarmId, int? ItemId);
        public record ImagesRequest(string FarmId, string[]? ImageUrls);

        // ---- stock -----------------------------------------------------------

        [HttpGet("summary")]
        public async Task<IActionResult> Summary([FromQuery] string farmId)
            => Missing(farmId) ?? Json(await _svc.SummaryAsync(farmId));

        [HttpGet("stock")]
        public async Task<IActionResult> Stock([FromQuery] string farmId)
            => Missing(farmId) ?? Json(await _svc.StockAsync(farmId));

        [HttpGet("lots")]
        public async Task<IActionResult> Lots([FromQuery] string farmId, [FromQuery] int? itemId, [FromQuery] bool includeEmpty = false)
            => Missing(farmId) ?? Json(await _svc.LotsAsync(farmId, itemId, includeEmpty));

        [HttpGet("lots/usable")]
        public async Task<IActionResult> UsableLots([FromQuery] string farmId, [FromQuery] int itemId, [FromQuery] DateTime date)
            => Missing(farmId) ?? Json(await _svc.UsableLotsAsync(farmId, itemId, date));

        [HttpGet("lots/{lotId:int}/history")]
        public async Task<IActionResult> LotHistory(int lotId, [FromQuery] string farmId)
            => Missing(farmId) ?? Json(await _svc.LotEventsAsync(farmId, lotId));

        /// <summary>Lot number, expiry and storage place. Never changes quantity or value.</summary>
        [HttpPut("lots/{lotId:int}/details")]
        public async Task<IActionResult> LotDetails(int lotId, [FromBody] LotDetailsRequest req)
        {
            if (Missing(req.FarmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });
            return await Refusals(async () =>
            {
                await _svc.SetLotDetailsAsync(req.FarmId, lotId, req.LotNumber, req.ExpiryDate, req.StorageLocation, by);
                return NoContent();
            });
        }

        [HttpPut("lots/{lotId:int}/status")]
        public async Task<IActionResult> LotStatus(int lotId, [FromBody] LotStatusRequest req)
        {
            if (Missing(req.FarmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });
            return await Refusals(async () =>
            {
                await _svc.SetLotStatusAsync(req.FarmId, lotId, req.Status, req.Reason, by);
                return NoContent();
            });
        }

        /// <summary>Writes off part of a lot through the Stock Movements post.</summary>
        [HttpPost("lots/{lotId:int}/disposals")]
        public async Task<IActionResult> Dispose(int lotId, [FromBody] DisposeRequest req)
        {
            if (Missing(req.FarmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });
            return await Refusals(async () =>
                Json(await _svc.DisposeLotAsync(req.FarmId, lotId, req.Quantity, req.Kind, req.Note, req.Date, req.RequestKey, by)));
        }

        [HttpPut("settings")]
        public async Task<IActionResult> Settings([FromBody] SettingsRequest req)
        {
            if (Missing(req.FarmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });
            return await Refusals(async () => { await _svc.SaveSettingsAsync(req.FarmId, req.ExpiryWarningDays, by); return NoContent(); });
        }

        /// <summary>Product facts from the label or vet, and the withdrawal figures with their source. Dose is untouched.</summary>
        [HttpPut("products/{itemId:int}/details")]
        public async Task<IActionResult> ProductDetails(int itemId, [FromQuery] string farmId, [FromBody] JsonElement details)
        {
            if (Missing(farmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });
            return await Refusals(async () => { await _svc.SaveProductDetailsAsync(farmId, itemId, details, by); return NoContent(); });
        }

        /// <summary>552: pictures of the company's medicines ([{itemid, sortorder, imageurl}]), position 1 = main.</summary>
        [HttpGet("images")]
        public async Task<IActionResult> Images([FromQuery] string farmId)
            => Missing(farmId) ?? Json(await _svc.ImagesAsync(farmId));

        /// <summary>
        /// 552: replace a medicine's pictures with up to 3 (data URLs, JPG/PNG/WebP,
        /// max 2 MB each, in display order). POST so whoever may add a medicine may
        /// also give it its pictures.
        /// </summary>
        [HttpPost("products/{itemId:int}/images")]
        [RequestSizeLimit(12_000_000)]
        public async Task<IActionResult> SetImages(int itemId, [FromQuery] string farmId, [FromBody] ImagesRequest req)
        {
            if (Missing(farmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });
            var urls = req.ImageUrls ?? Array.Empty<string>();
            if (urls.Length > 3) return BadRequest(new { message = "A medicine can have at most 3 pictures." });
            return await Refusals(async () => { await _svc.SetImagesAsync(farmId, itemId, urls, by); return NoContent(); });
        }

        // ---- administrations -------------------------------------------------

        [HttpGet("flock-options")]
        public async Task<IActionResult> FlockOptions([FromQuery] string farmId, [FromQuery] DateTime date)
            => Missing(farmId) ?? Json(await _svc.FlockOptionsAsync(farmId, date));

        [HttpGet("administrations")]
        public async Task<IActionResult> Administrations([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to,
                                                         [FromQuery] int? flockId, [FromQuery] int? healthRecordId)
            => Missing(farmId) ?? Json(await _svc.AdministrationsAsync(farmId, from, to, flockId, healthRecordId));

        [HttpGet("administrations/{id:int}")]
        public async Task<IActionResult> AdministrationDetail(int id, [FromQuery] string farmId)
            => Missing(farmId) ?? Json(await _svc.AdministrationDetailAsync(farmId, id));

        /// <summary>
        /// Records what was given. All or nothing: 409 when usable stock does not
        /// cover it (re-checked under a lock), 400 for any other refusal. The
        /// same requestKey twice returns the first administration.
        /// </summary>
        [HttpPost("administrations")]
        public async Task<IActionResult> PostAdministration([FromQuery] string farmId, [FromBody] JsonElement payload)
        {
            if (Missing(farmId) is { } bad) return bad;
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again to record an administration." });
            return await Refusals(async () => Ok(new { administrationId = await _svc.PostAdministrationAsync(farmId, payload, by) }));
        }

        [HttpPost("administrations/{id:int}/reversal")]
        public async Task<IActionResult> Reverse(int id, [FromBody] ReasonRequest req)
        {
            if (Missing(req.FarmId) is { } bad) return bad;
            if (string.IsNullOrWhiteSpace(req.Reason)) return BadRequest(new { message = "Say why this administration is being reversed." });
            var by = Actor();
            if (by is null) return Unauthorized(new { message = "Sign in again." });

            if (_config.GetValue("Iam:Enforced", false))
            {
                var userId = User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
                if (string.IsNullOrWhiteSpace(userId) || !await _iam.HasPermissionAsync(userId, req.FarmId, "poultry.medication.delete"))
                    return StatusCode(403, new { message = "You do not have permission to reverse a recorded administration.", requiredPermission = "poultry.medication.delete" });
            }
            return await Refusals(async () => { await _svc.ReverseAdministrationAsync(req.FarmId, id, req.Reason.Trim(), by); return NoContent(); });
        }

        // ---- planner ---------------------------------------------------------

        [HttpGet("vaccination-plan")]
        public async Task<IActionResult> VaccinationPlan([FromQuery] string farmId)
            => Missing(farmId) ?? Json(await _svc.VaccinationPlanAsync(farmId));

        [HttpGet("vaccination-history")]
        public async Task<IActionResult> VaccinationHistory([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Missing(farmId) ?? Json(await _svc.VaccinationHistoryAsync(farmId, from, to));

        /// <summary>The product a schedule step plans (null clears it).</summary>
        [HttpPut("milestones/{milestoneId:int}/item")]
        public async Task<IActionResult> MilestoneItem(int milestoneId, [FromBody] MilestoneItemRequest req)
        {
            if (Missing(req.FarmId) is { } bad) return bad;
            return await Refusals(async () => { await _svc.SetMilestoneItemAsync(req.FarmId, milestoneId, req.ItemId); return NoContent(); });
        }

        // ---- withdrawal and reports ------------------------------------------

        [HttpGet("withdrawal")]
        public async Task<IActionResult> Withdrawal([FromQuery] string farmId, [FromQuery] DateTime? date)
            => Missing(farmId) ?? Json(await _svc.WithdrawalStatusAsync(farmId, date));

        [HttpGet("egg-withdrawal")]
        public async Task<IActionResult> EggWithdrawal([FromQuery] string farmId, [FromQuery] DateTime date)
            => Missing(farmId) ?? Json(await _svc.EggWithdrawalAsync(farmId, date));

        [HttpGet("reports/cost-by-flock")]
        public async Task<IActionResult> CostByFlock([FromQuery] string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to)
            => Missing(farmId) ?? Json(await _svc.CostByFlockAsync(farmId, from, to));

        [HttpGet("reports/cost-summary")]
        public async Task<IActionResult> CostSummary([FromQuery] string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to)
            => Missing(farmId) ?? Json(await _svc.CostSummaryAsync(farmId, from, to));

        [HttpGet("reports/unallocated")]
        public async Task<IActionResult> Unallocated([FromQuery] string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to)
            => Missing(farmId) ?? Json(await _svc.UnallocatedAsync(farmId, from, to));

        [HttpGet("flocks/{flockId:int}/timeline")]
        public async Task<IActionResult> Timeline(int flockId, [FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Missing(farmId) ?? Json(await _svc.FlockTimelineAsync(farmId, flockId, from, to));

        // ---------------------------------------------------------------------

        private IActionResult? Missing(string? farmId)
            => string.IsNullOrWhiteSpace(farmId) ? BadRequest(new { message = "Company ID is required." }) : null;

        private ContentResult Json(string json) => Content(json, "application/json");

        /// <summary>The database's refusals as readable 4xx answers.</summary>
        private async Task<IActionResult> Refusals(Func<Task<IActionResult>> run)
        {
            try
            {
                return await run();
            }
            catch (PostgresException ex) when (ex.SqlState == "P0003")
            {
                return Conflict(new { message = ex.MessageText, code = "InsufficientStock" });
            }
            catch (PostgresException ex) when (ex.SqlState == "23505")
            {
                return Conflict(new { message = "This was just recorded by someone else. Refresh to see it.", code = "AlreadyRecorded" });
            }
            catch (PostgresException ex) when (ex.SqlState is "P0001" or "P0004" or "P0005" or "23514" or "22P02" or "22007" or "22008")
            {
                return BadRequest(new { message = ex.MessageText });
            }
            catch (PostgresException ex) when (ex.SqlState is "P0002" || ex.SqlState.StartsWith("P0"))
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        private string? Actor()
            => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
    }
}
