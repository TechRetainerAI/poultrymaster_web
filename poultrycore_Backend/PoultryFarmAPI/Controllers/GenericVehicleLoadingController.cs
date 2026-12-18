// Generic Vehicle + Vehicle Loading Controller (migration 636).
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/vehicles")]
    [RequireCompanyType("Generic")]
    public class GenericVehicleController : ControllerBase
    {
        private readonly IGenericVehicleService _svc;
        public GenericVehicleController(IGenericVehicleService svc) => _svc = svc;
        private string? GetUser() => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        [HttpGet]
        public async Task<ActionResult> GetAll(string farmId) => Ok(await _svc.ListAsync(farmId));

        [HttpPost]
        public async Task<ActionResult> Upsert(string farmId, [FromBody] GenericVehicleInput m)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _svc.UpsertAsync(farmId, m, GetUser());
            return Ok(new { id });
        }
    }

    [ApiController]
    [Route("api/generic-company/{farmId}/vehicle-loadings")]
    [RequireCompanyType("Generic")]
    public class GenericVehicleLoadingController : ControllerBase
    {
        private readonly IGenericVehicleLoadingService _svc;
        public GenericVehicleLoadingController(IGenericVehicleLoadingService svc) => _svc = svc;
        private string? GetUser() => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        [HttpGet]
        public async Task<ActionResult> GetAll(string farmId, [FromQuery] string? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Ok(await _svc.GetAllAsync(farmId, status, from, to));

        [HttpGet("{id:int}")]
        public async Task<ActionResult> GetById(string farmId, int id)
        {
            var l = await _svc.GetByIdAsync(farmId, id);
            return l is null ? NotFound() : Ok(l);
        }

        [HttpGet("{id:int}/items")]
        public async Task<ActionResult> GetItems(string farmId, int id)
            => Ok(await _svc.GetItemsAsync(farmId, id));

        [HttpPost]
        public async Task<ActionResult> Create(string farmId, [FromBody] GenericVehicleLoadingCreateRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _svc.CreateAsync(farmId, req, GetUser());
            return Ok(new { id });
        }

        /// <summary>694: direct stock and/or customer orders in one transaction (and loaded when Approve).</summary>
        [HttpPost("create-with-orders")]
        public async Task<ActionResult> CreateWithOrders(string farmId, [FromBody] GenericVehicleLoadingCreateWithOrdersRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var id = await _svc.CreateWithOrdersAsync(farmId, req, GetUser());
                return Ok(new { id });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/approve")]
        public async Task<ActionResult> Approve(string farmId, int id)
        {
            try
            {
                await _svc.ApproveAsync(farmId, id, GetUser());
                return Ok(new { approved = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/void")]
        public async Task<ActionResult> Void(string farmId, int id)
        {
            try
            {
                await _svc.VoidAsync(farmId, id, GetUser());
                return Ok(new { voided = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/reload")]
        public async Task<ActionResult> Reload(string farmId, int id, [FromBody] GenericVehicleLoadingReloadRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                await _svc.ReloadAsync(farmId, id, req, GetUser());
                return Ok(new { reloaded = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }
    }
}
