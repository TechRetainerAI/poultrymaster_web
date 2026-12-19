// Generic Delivery Assignment Controller (migration 644).
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/delivery-assignments")]
    [RequireCompanyType("Generic")]
    public class GenericDeliveryAssignmentController : ControllerBase
    {
        private readonly IGenericDeliveryAssignmentService _svc;
        public GenericDeliveryAssignmentController(IGenericDeliveryAssignmentService svc) => _svc = svc;
        private string? GetUser() => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        [HttpPost("assign")]
        public async Task<ActionResult> AssignOrders(string farmId, [FromBody] GenericAssignOrdersRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var count = await _svc.AssignOrdersAsync(farmId, req.GenericVehicleLoadingId, req.OrderIds, GetUser());
                return Ok(new { assigned = count });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("assign-partial")]
        public async Task<ActionResult> AssignPartial(string farmId, [FromBody] GenericAssignPartialRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var id = await _svc.AssignPartialAsync(farmId, req, GetUser());
                return Ok(new { genericDeliveryAssignmentId = id });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        // 696: changes to a run that is already out
        [HttpPost("add-to-loaded")]
        public async Task<ActionResult> AddToLoaded(string farmId, [FromBody] GenericAddToLoadedRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try { return Ok(new { genericDeliveryAssignmentId = await _svc.AddToLoadedAsync(farmId, req, GetUser()) }); }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/unload")]
        public async Task<ActionResult> Unload(string farmId, int id, [FromBody] GenericUnloadRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try { await _svc.UnloadAsync(farmId, id, req.Mode, GetUser()); return Ok(new { unloaded = true }); }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/reassign")]
        public async Task<ActionResult> Reassign(string farmId, int id, [FromBody] GenericReassignRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try { return Ok(new { genericDeliveryAssignmentId = await _svc.ReassignAsync(farmId, id, req, GetUser()) }); }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("sequence")]
        public async Task<ActionResult> SetSequence(string farmId, [FromBody] GenericSetSequenceRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try { await _svc.SetSequenceAsync(farmId, req); return Ok(new { saved = true }); }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/cancel")]
        public async Task<ActionResult> Cancel(string farmId, int id)
        {
            try
            {
                await _svc.CancelAsync(farmId, id, GetUser());
                return Ok(new { cancelled = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpGet("by-loading/{loadingId:int}")]
        public async Task<ActionResult> GetByLoading(string farmId, int loadingId)
            => Ok(await _svc.GetByLoadingAsync(farmId, loadingId));

        [HttpGet("{id:int}/items")]
        public async Task<ActionResult> GetItems(string farmId, int id)
            => Ok(await _svc.GetItemsAsync(farmId, id));

        [HttpGet("aggregate-stock/{loadingId:int}")]
        public async Task<ActionResult> AggregateStock(string farmId, int loadingId)
            => Ok(await _svc.AggregateOrderStockAsync(farmId, loadingId));

        [HttpGet("eligible-orders")]
        public async Task<ActionResult> EligibleOrders(string farmId)
            => Ok(await _svc.GetEligibleOrdersAsync(farmId));

        [HttpPost("{id:int}/fulfill")]
        public async Task<ActionResult> Fulfill(string farmId, int id, [FromBody] GenericFulfillAssignmentRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                await _svc.FulfillAsync(farmId, id, req, GetUser());
                return Ok(new { fulfilled = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }
    }
}
