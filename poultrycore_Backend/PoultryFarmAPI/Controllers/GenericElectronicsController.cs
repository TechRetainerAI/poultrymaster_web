using PoultryFarmAPIWeb.Helpers;
// Generic Electronics / phone shop (migration 553): devices (IMEI tracking), repairs,
// warranties, trade-ins, installments, customer device history, dashboard & reports.
// Used by Generic companies whose industry template is "ElectronicsShop".

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class QuickSellRequest
    {
        public decimal SellingPrice { get; set; }
        public string? CustomerName { get; set; }
        public string? CustomerPhone { get; set; }
        public string? PaymentMethod { get; set; } = "Cash";
    }

    [ApiController]
    [Route("api/generic-company/{farmId}/electronics")]
    [RequireCompanyType("Generic")]
    public class GenericElectronicsController : ControllerBase
    {
        private readonly IGenericElectronicsService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericElectronicsController(IGenericElectronicsService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        private string? CallerId() =>
            User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;

        private ContentResult Json(string json) => Content(json, "application/json");

        private Task<ActionResult?> Guard(string farmId) => GenericFarmGuard.EnsureAsync(_companies, farmId, this);

        // ================================================================
        // DEVICES
        // ================================================================

        [HttpGet("devices")]
        public async Task<ActionResult> GetDevices(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetDevicesAsync(farmId));

        [HttpGet("devices/{id:int}")]
        public async Task<ActionResult> GetDevice(string farmId, int id)
            => await Guard(farmId) ?? Json(await _svc.GetDeviceAsync(farmId, id));

        [HttpGet("devices/search")]
        public async Task<ActionResult> SearchDevices(string farmId, [FromQuery] string q = "")
            => await Guard(farmId) ?? Json(await _svc.SearchDevicesAsync(farmId, q));

        [HttpPost("devices")]
        public async Task<ActionResult> CreateDevice(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveDeviceAsync(farmId, null, body, CallerId());
            return Ok(new { genericelectronicsdeviceid = id });
        }

        [HttpPut("devices/{id:int}")]
        public async Task<ActionResult> UpdateDevice(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveDeviceAsync(farmId, id, body, CallerId());
            return NoContent();
        }

        [HttpDelete("devices/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteDevice(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteDeviceAsync(farmId, id);
            return NoContent();
        }

        [HttpPost("devices/{id:int}/quick-sell")]
        public async Task<ActionResult> QuickSellDevice(string farmId, int id, [FromBody] QuickSellRequest req)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            return Json(await _svc.QuickSellDeviceAsync(farmId, id, req.SellingPrice,
                req.CustomerName, req.CustomerPhone, req.PaymentMethod, CallerId()));
        }

        // ================================================================
        // REPAIRS
        // ================================================================

        [HttpGet("repairs")]
        public async Task<ActionResult> GetRepairs(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetRepairsAsync(farmId));

        [HttpGet("repairs/{id:int}")]
        public async Task<ActionResult> GetRepair(string farmId, int id)
            => await Guard(farmId) ?? Json(await _svc.GetRepairAsync(farmId, id));

        [HttpPost("repairs")]
        public async Task<ActionResult> CreateRepair(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveRepairAsync(farmId, null, body, CallerId());
            return Ok(new { genericelectronicsrepairid = id });
        }

        [HttpPut("repairs/{id:int}")]
        public async Task<ActionResult> UpdateRepair(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveRepairAsync(farmId, id, body, CallerId());
            return NoContent();
        }

        [HttpDelete("repairs/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteRepair(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteRepairAsync(farmId, id);
            return NoContent();
        }

        [HttpPost("repairs/{repairId:int}/parts")]
        public async Task<ActionResult> AddRepairPart(string farmId, int repairId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveRepairPartAsync(farmId, repairId, body, CallerId());
            return Ok(new { genericelectronicsrepairpartid = id });
        }

        [HttpDelete("repairs/parts/{partId:int}")]
        public async Task<ActionResult> DeleteRepairPart(string farmId, int partId)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteRepairPartAsync(farmId, partId);
            return NoContent();
        }

        // ================================================================
        // WARRANTIES
        // ================================================================

        [HttpGet("warranties")]
        public async Task<ActionResult> GetWarranties(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetWarrantiesAsync(farmId));

        [HttpPost("warranties")]
        public async Task<ActionResult> CreateWarranty(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveWarrantyAsync(farmId, null, body, CallerId());
            return Ok(new { genericelectronicswarrantyid = id });
        }

        [HttpPut("warranties/{id:int}")]
        public async Task<ActionResult> UpdateWarranty(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveWarrantyAsync(farmId, id, body, CallerId());
            return NoContent();
        }

        [HttpPost("warranties/{id:int}/claim")]
        public async Task<ActionResult> ClaimWarranty(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.ClaimWarrantyAsync(farmId, id, CallerId());
            return NoContent();
        }

        [HttpDelete("warranties/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteWarranty(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteWarrantyAsync(farmId, id);
            return NoContent();
        }

        // ================================================================
        // TRADE-INS
        // ================================================================

        [HttpGet("trade-ins")]
        public async Task<ActionResult> GetTradeIns(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetTradeInsAsync(farmId));

        [HttpPost("trade-ins")]
        public async Task<ActionResult> CreateTradeIn(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveTradeInAsync(farmId, null, body, CallerId());
            return Ok(new { genericelectronicstradeinid = id });
        }

        [HttpPut("trade-ins/{id:int}")]
        public async Task<ActionResult> UpdateTradeIn(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveTradeInAsync(farmId, id, body, CallerId());
            return NoContent();
        }

        [HttpDelete("trade-ins/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteTradeIn(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteTradeInAsync(farmId, id);
            return NoContent();
        }

        // ================================================================
        // INSTALLMENTS
        // ================================================================

        [HttpGet("installments")]
        public async Task<ActionResult> GetInstallments(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetInstallmentsAsync(farmId));

        [HttpPost("installments")]
        public async Task<ActionResult> CreateInstallment(string farmId, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var id = await _svc.SaveInstallmentAsync(farmId, null, body, CallerId());
            return Ok(new { genericelectronicsinstallmentid = id });
        }

        [HttpPut("installments/{id:int}")]
        public async Task<ActionResult> UpdateInstallment(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.SaveInstallmentAsync(farmId, id, body, CallerId());
            return NoContent();
        }

        [HttpPost("installments/{id:int}/payments")]
        public async Task<ActionResult> RecordPayment(string farmId, int id, [FromBody] JsonElement body)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var pid = await _svc.RecordInstallmentPaymentAsync(farmId, id, body, CallerId());
            return Ok(new { genericelectronicsinstallmentpaymentid = pid });
        }

        [HttpDelete("installments/{id:int}")]
        [SetupAdminOnly]
        public async Task<ActionResult> DeleteInstallment(string farmId, int id)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            await _svc.DeleteInstallmentAsync(farmId, id);
            return NoContent();
        }

        // ================================================================
        // CUSTOMER HISTORY
        // ================================================================

        [HttpGet("customer-history/{customerId:int}")]
        public async Task<ActionResult> GetCustomerHistory(string farmId, int customerId)
            => await Guard(farmId) ?? Json(await _svc.GetCustomerHistoryAsync(farmId, customerId));

        // ================================================================
        // DASHBOARD & REPORTS
        // ================================================================

        [HttpGet("dashboard")]
        public async Task<ActionResult> GetDashboard(string farmId)
            => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));

        [HttpGet("report")]
        public async Task<ActionResult> GetReport(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
        {
            var g = await Guard(farmId); if (g is not null) return g;
            var z = (to ?? (await this.CompanyTodayAsync(farmId))).Date;
            var a = (from ?? z.AddDays(-30)).Date;
            return Json(await _svc.GetReportAsync(farmId, a, z));
        }
    }
}
