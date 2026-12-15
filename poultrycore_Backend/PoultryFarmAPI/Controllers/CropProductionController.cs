using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Models;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Helpers;
using System.Text.Json;

namespace PoultryFarmAPIWeb.Controllers
{
    // ================================================================
    // 668: Crop Production & Harvest Management — Controller
    // ================================================================

    [Authorize]
    [ApiController]
    [Route("api/generic-company/{farmId}/crop-production")]
    [RequireCompanyType("Generic")]
    public class CropProductionController : ControllerBase
    {
        private readonly ICropProductionService _service;
        private readonly IGenericCompanyService _companies;

        public CropProductionController(ICropProductionService service, IGenericCompanyService companies)
        {
            _service = service;
            _companies = companies;
        }

        // ---- Farms ----
        [HttpGet("farms")]
        public async Task<ActionResult<List<GenericFarmModel>>> GetFarms(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _service.GetFarmsAsync(farmId));
        }

        [HttpPost("farms")]
        public async Task<IActionResult> SaveFarm(string farmId, [FromBody] JsonElement data)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var id = data.TryGetProperty("genericFarmId", out var idProp) && idProp.ValueKind == JsonValueKind.Number ? idProp.GetInt32() : (int?)null;
            var newId = await _service.SaveFarmAsync(farmId, id, data, User.Identity?.Name);
            return Ok(new { id = newId });
        }

        [HttpDelete("farms/{id:int}")]
        public async Task<IActionResult> DeleteFarm(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            await _service.DeleteFarmAsync(farmId, id);
            return NoContent();
        }

        // ---- Fields ----
        [HttpGet("fields")]
        public async Task<ActionResult<List<GenericFieldModel>>> GetFields(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _service.GetFieldsAsync(farmId));
        }

        [HttpPost("fields")]
        public async Task<IActionResult> SaveField(string farmId, [FromBody] JsonElement data)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var id = data.TryGetProperty("genericFieldId", out var idProp) && idProp.ValueKind == JsonValueKind.Number ? idProp.GetInt32() : (int?)null;
            var newId = await _service.SaveFieldAsync(farmId, id, data, User.Identity?.Name);
            return Ok(new { id = newId });
        }

        // ---- Production Cycles ----
        [HttpGet("cycles")]
        public async Task<ActionResult<List<GenericProductionCycleModel>>> GetCycles(string farmId, [FromQuery] string? status)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _service.GetCyclesAsync(farmId, status));
        }

        [HttpGet("cycles/{id:int}")]
        public async Task<ActionResult<GenericProductionCycleModel>> GetCycle(string farmId, int id)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var cycle = await _service.GetCycleByIdAsync(farmId, id);
            return cycle is null ? NotFound() : Ok(cycle);
        }

        [HttpPost("cycles")]
        public async Task<IActionResult> SaveCycle(string farmId, [FromBody] JsonElement data)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var id = data.TryGetProperty("genericProductionCycleId", out var idProp) && idProp.ValueKind == JsonValueKind.Number ? idProp.GetInt32() : (int?)null;
            var newId = await _service.SaveCycleAsync(farmId, id, data, User.Identity?.Name);
            return Ok(new { id = newId });
        }

        [HttpPost("cycles/{id:int}/status")]
        public async Task<IActionResult> UpdateCycleStatus(string farmId, int id, [FromBody] JsonElement data)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var status = data.GetProperty("status").GetString()!;
            await _service.UpdateCycleStatusAsync(farmId, id, status, User.Identity?.Name);
            return NoContent();
        }

        // ---- Production Costs ----
        [HttpGet("cycles/{cycleId:int}/costs")]
        public async Task<ActionResult<List<GenericProductionCostModel>>> GetCosts(string farmId, int cycleId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _service.GetCostsAsync(farmId, cycleId));
        }

        [HttpPost("costs")]
        public async Task<IActionResult> SaveCost(string farmId, [FromBody] JsonElement data)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var id = data.TryGetProperty("genericProductionCostId", out var idProp) && idProp.ValueKind == JsonValueKind.Number ? idProp.GetInt32() : (int?)null;
            var newId = await _service.SaveCostAsync(farmId, id, data, User.Identity?.Name);
            return Ok(new { id = newId });
        }

        // ---- Production Materials ----
        [HttpGet("cycles/{cycleId:int}/materials")]
        public async Task<ActionResult<List<GenericProductionMaterialModel>>> GetMaterials(string farmId, int cycleId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Ok(await _service.GetMaterialsAsync(farmId, cycleId));
        }

        [HttpPost("materials")]
        public async Task<IActionResult> SaveMaterial(string farmId, [FromBody] JsonElement data)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var id = data.TryGetProperty("genericProductionMaterialId", out var idProp) && idProp.ValueKind == JsonValueKind.Number ? idProp.GetInt32() : (int?)null;
            var newId = await _service.SaveMaterialAsync(farmId, id, data, User.Identity?.Name);
            return Ok(new { id = newId });
        }

        // ---- Dashboard ----
        [HttpGet("dashboard")]
        public async Task<IActionResult> GetDashboard(string farmId)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var dash = await _service.GetDashboardAsync(farmId);
            return Ok(dash ?? new CropDashboardModel());
        }
    }
}
