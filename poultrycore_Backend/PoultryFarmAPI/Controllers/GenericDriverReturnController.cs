// Generic Driver Return Controller (migration 637).
using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/generic-company/{farmId}/driver-returns")]
    [RequireCompanyType("Generic")]
    public class GenericDriverReturnController : ControllerBase
    {
        private readonly IGenericDriverReturnService _svc;
        public GenericDriverReturnController(IGenericDriverReturnService svc) => _svc = svc;
        private string? GetUser() => User.FindFirst(ClaimTypes.Name)?.Value ?? User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        [HttpGet]
        public async Task<ActionResult> GetAll(string farmId, [FromQuery] string? status, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Ok(await _svc.GetAllAsync(farmId, status, from, to));

        [HttpGet("{id:int}/items")]
        public async Task<ActionResult> GetItems(string farmId, int id)
            => Ok(await _svc.GetItemsAsync(farmId, id));

        [HttpGet("{id:int}/customer-sales")]
        public async Task<ActionResult> GetCustomerSales(string farmId, int id)
            => Ok(await _svc.GetCustomerSalesAsync(farmId, id));

        [HttpGet("{id:int}/expenses")]
        public async Task<ActionResult> GetExpenses(string farmId, int id)
            => Ok(await _svc.GetExpensesAsync(farmId, id));

        [HttpGet("expenses")]
        public async Task<ActionResult> ListAllExpenses(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Ok(await _svc.ListAllExpensesAsync(farmId, from, to));

        [HttpPost]
        public async Task<ActionResult> Create(string farmId, [FromBody] GenericDriverReturnCreateRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            var id = await _svc.CreateAsync(farmId, req, GetUser());
            return Ok(new { id });
        }

        [HttpPost("{id:int}/approve-reconcile")]
        public async Task<ActionResult> ApproveReconcile(string farmId, int id)
        {
            try
            {
                await _svc.ApproveReconcileAsync(farmId, id, GetUser());
                return Ok(new { approved = true });
            }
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

        [HttpPost("{id:int}/reverse")]
        public async Task<ActionResult> Reverse(string farmId, int id, [FromBody] GenericDriverReturnReverseRequest? req)
        {
            try
            {
                await _svc.ReverseAsync(farmId, id, GetUser(), req?.Reason);
                return Ok(new { reversed = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        // =================================================================
        // Uncancel / Delete / PostingMode (643)
        // =================================================================
        [HttpPost("{id:int}/uncancel")]
        public async Task<ActionResult> Uncancel(string farmId, int id)
        {
            try
            {
                await _svc.UncancelAsync(farmId, id);
                return Ok(new { uncancelled = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpDelete("{id:int}")]
        public async Task<ActionResult> Delete(string farmId, int id)
        {
            try
            {
                await _svc.DeleteAsync(farmId, id);
                return Ok(new { deleted = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        [HttpPost("{id:int}/posting-mode")]
        public async Task<ActionResult> UpdatePostingMode(string farmId, int id, [FromBody] GenericDriverReturnPostingModeRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            try
            {
                await _svc.UpdatePostingModeAsync(farmId, id, req.SalesPostingMode, req.PrimaryCustomerId);
                return Ok(new { updated = true });
            }
            catch (SaleRuleException ex) { return Conflict(new { message = ex.Message }); }
        }

        // =================================================================
        // Driver Shortages (638)
        // =================================================================
        [HttpGet("shortages")]
        public async Task<ActionResult> GetShortages(string farmId, [FromQuery] string? status)
            => Ok(await _svc.GetShortagesAsync(farmId, status));

        [HttpPost("shortages/{id:int}/resolve")]
        public async Task<ActionResult> ResolveShortage(string farmId, int id, [FromBody] GenericDriverShortageResolveRequest req)
        {
            if (!ModelState.IsValid) return BadRequest(ModelState);
            await _svc.ResolveShortageAsync(farmId, id, req.Status, req.Reason, GetUser());
            return Ok(new { resolved = true });
        }

        // =================================================================
        // Reports (639)
        // =================================================================
        [HttpGet("reports/delivery-runs")]
        public async Task<ActionResult> DeliveryRunReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Content(await _svc.DeliveryRunReportAsync(farmId, from, to), "application/json");

        [HttpGet("reports/driver-accountability")]
        public async Task<ActionResult> DriverAccountabilityReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Content(await _svc.DriverAccountabilityReportAsync(farmId, from, to), "application/json");

        [HttpGet("reports/driver-collection")]
        public async Task<ActionResult> DriverCollectionReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Content(await _svc.DriverCollectionReportAsync(farmId, from, to), "application/json");

        [HttpGet("reports/vehicle-usage")]
        public async Task<ActionResult> VehicleUsageReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Content(await _svc.VehicleUsageReportAsync(farmId, from, to), "application/json");
    }
}
