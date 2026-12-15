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
