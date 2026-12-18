// Generic Customer Order Controller (migration 642).
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/customer-orders")]
    [RequireCompanyType("Generic")]
    public class GenericCustomerOrderController : ControllerBase
    {
        private readonly IGenericCustomerOrderService _svc;
        public GenericCustomerOrderController(IGenericCustomerOrderService svc) => _svc = svc;
        private string? GetUser() => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        [HttpGet]
        public async Task<ActionResult> GetAll(string farmId,
            [FromQuery] string? status, [FromQuery] int? customerId,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Ok(await _svc.GetAllAsync(farmId, status, customerId, from, to));

        [HttpGet("alerts")]
        public async Task<ActionResult> GetAlerts(string farmId)
            => Ok(await _svc.GetAlertsAsync(farmId));

        // 696: order & delivery settings
        [HttpGet("settings")]
        public async Task<ActionResult> GetSettings(string farmId)
            => Ok(await _svc.GetSettingsAsync(farmId));

        [HttpPut("settings")]
        public async Task<ActionResult> SaveSettings(string farmId, [FromBody] GenericOrderDeliverySettings s)
        {
            try { await _svc.SaveSettingsAsync(farmId, s); return Ok(await _svc.GetSettingsAsync(farmId)); }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpGet("summary")]
        public async Task<ActionResult> GetSummary(string farmId)
            => Ok(await _svc.GetSummaryAsync(farmId));

        [HttpGet("{id:int}")]
        public async Task<ActionResult> GetById(string farmId, int id)
        {
            var order = await _svc.GetByIdAsync(farmId, id);
            return order != null ? Ok(order) : NotFound();
        }

        [HttpGet("{id:int}/activity")]
        public async Task<ActionResult> GetActivity(string farmId, int id)
            => Ok(await _svc.GetActivityLogAsync(farmId, id));

        [HttpGet("{id:int}/notes")]
        public async Task<ActionResult> GetNotes(string farmId, int id)
            => Ok(await _svc.GetNotesAsync(farmId, id));

        [HttpPost("{id:int}/notes")]
        public async Task<ActionResult> AddNote(string farmId, int id, [FromBody] GenericOrderNoteRequest req)
        {
            var noteId = await _svc.AddNoteAsync(farmId, id, req.Text, GetUser());
            return Ok(new { id = noteId });
        }

        [HttpGet("aging")]
        public async Task<ActionResult> AgingReport(string farmId)
            => Ok(await _svc.GetAgingReportAsync(farmId));

        [HttpGet("customer-history/{customerId:int}")]
        public async Task<ActionResult> CustomerHistory(string farmId, int customerId)
            => Ok(await _svc.GetCustomerHistoryAsync(farmId, customerId));

        [HttpGet("{id:int}/delivery-tracking")]
        public async Task<ActionResult> GetDeliveryTracking(string farmId, int id)
            => Ok(await _svc.GetDeliveryTrackingAsync(farmId, id));

        [HttpGet("{id:int}/items")]
        public async Task<ActionResult> GetItems(string farmId, int id)
            => Ok(await _svc.GetItemsAsync(farmId, id));

        [HttpPost]
        public async Task<ActionResult> Create(string farmId, [FromBody] GenericCustomerOrderCreateRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var id = await _svc.CreateAsync(farmId, req, GetUser());
                return Ok(new { id });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPut("{id:int}")]
        public async Task<ActionResult> Update(string farmId, int id, [FromBody] GenericCustomerOrderCreateRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                await _svc.UpdateAsync(farmId, id, req, GetUser());
                return Ok(new { updated = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/confirm")]
        public async Task<ActionResult> Confirm(string farmId, int id)
        {
            try
            {
                await _svc.ConfirmAsync(farmId, id, GetUser());
                return Ok(new { confirmed = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/cancel")]
        public async Task<ActionResult> Cancel(string farmId, int id, [FromBody] GenericCustomerOrderCancelRequest req)
        {
            try
            {
                await _svc.CancelAsync(farmId, id, req.Reason, GetUser());
                return Ok(new { cancelled = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/advance")]
        public async Task<ActionResult> RecordAdvance(string farmId, int id, [FromBody] GenericCustomerOrderAdvanceRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                var paymentId = await _svc.RecordAdvanceAsync(farmId, id, req, GetUser());
                return Ok(new { recorded = true, genericCustomerPaymentId = paymentId });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/assign")]
        public async Task<ActionResult> Assign(string farmId, int id, [FromBody] GenericCustomerOrderAssignRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            await _svc.AssignToLoadingAsync(farmId, id, req.GenericVehicleLoadingId);
            return Ok(new { assigned = true });
        }
    }
}
