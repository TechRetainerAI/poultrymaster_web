// Generic regional settings (migration 587).
//
//   GET  api/generic-company/{farmId}/regional-settings          everyone in the company
//   PUT  api/generic-company/{farmId}/regional-settings          setup admins
//   GET  api/generic-company/{farmId}/regional-settings/history  everyone in the company
//
// GET is member-level (the "~" in IamPermissionMap) because every page formats
// money and dates with it. The PUT is setup-admin only, like the other setup saves.

using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    [SetupAdminOnly]
    [ApiController]
    [Route("api/generic-company/{farmId}/regional-settings")]
    [RequireCompanyType("Generic")]
    public class GenericRegionalSettingsController : ControllerBase
    {
        private readonly IGenericRegionalSettingsService _svc;
        public GenericRegionalSettingsController(IGenericRegionalSettingsService svc) => _svc = svc;

        [HttpGet]
        public async Task<ActionResult<GenericRegionalSettingsModel>> Get(string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            var m = await _svc.GetAsync(farmId);
            return m is null ? NotFound("Company not found.") : Ok(m);
        }

        [HttpPut]
        public async Task<ActionResult<GenericRegionalSettingsModel>> Save(string farmId, [FromBody] GenericRegionalSettingsSaveRequest body)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            if (body is null) return BadRequest("Nothing to save.");
            var by = User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            try
            {
                await _svc.SaveAsync(farmId, body, by);
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                // The SP's own wording: a blocked currency change (with the records
                // that block it), an unknown or fixed-offset zone, a bad code.
                return BadRequest(new { message = ex.MessageText });
            }
            return Ok(await _svc.GetAsync(farmId));
        }

        [HttpGet("history")]
        public async Task<ActionResult<IEnumerable<GenericRegionalHistoryItem>>> History(string farmId, [FromQuery] int take = 50)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest("Company ID is required.");
            return Ok(await _svc.GetHistoryAsync(farmId, take));
        }
    }
}
