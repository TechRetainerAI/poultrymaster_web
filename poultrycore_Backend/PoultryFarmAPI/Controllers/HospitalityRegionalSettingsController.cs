// Hotel and Restaurant regional settings (migration 615).
//
//   GET  api/hotel/setup/regional-settings?farmId=           (or api/restaurant/setup/...)
//   PUT  api/hotel/setup/regional-settings?farmId=           setup admins
//   GET  api/hotel/setup/regional-settings/history?farmId=
//
// Under the existing "hotel/setup" / "restaurant/setup" permission keys
// (IamPermissionMap), which are member-level for reads: every page formats
// money and dates with these settings. Refused for any other company type.
// [Authorize] + VerifyFarmOwnership on every action, like HotelSetupController:
// without them an anonymous caller could read any company's settings and its
// record counts (found by the 9 Dec cross-check).

using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Helpers;

namespace PoultryFarmAPIWeb.Controllers
{
    [SetupAdminOnly]
    [Authorize]
    [ApiController]
    [Route("api/hotel/setup/regional-settings")]
    [Route("api/restaurant/setup/regional-settings")]
    [RequireCompanyType("Hotel", "Restaurant")]
    public class HospitalityRegionalSettingsController : ControllerBase
    {
        private readonly IHospitalityRegionalSettingsService _svc;
        public HospitalityRegionalSettingsController(IHospitalityRegionalSettingsService svc) => _svc = svc;

        [HttpGet]
        public async Task<ActionResult<GenericRegionalSettingsModel>> Get([FromQuery] string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (HotelAuthHelper.VerifyFarmOwnership(User, farmId) is ObjectResult deny) return deny;
            var m = await _svc.GetAsync(farmId);
            return m is null ? NotFound("Company not found.") : Ok(m);
        }

        [HttpPut]
        public async Task<ActionResult<GenericRegionalSettingsModel>> Save([FromQuery] string farmId, [FromBody] GenericRegionalSettingsSaveRequest body)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (HotelAuthHelper.VerifyFarmOwnership(User, farmId) is ObjectResult deny) return deny;
            if (body is null) return BadRequest("Nothing to save.");
            var by = User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            try
            {
                await _svc.SaveAsync(farmId, body, by);
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
            return Ok(await _svc.GetAsync(farmId));
        }

        [HttpGet("history")]
        public async Task<ActionResult<IEnumerable<GenericRegionalHistoryItem>>> History([FromQuery] string farmId, [FromQuery] int take = 50)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (HotelAuthHelper.VerifyFarmOwnership(User, farmId) is ObjectResult deny) return deny;
            return Ok(await _svc.GetHistoryAsync(farmId, take));
        }
    }
}
