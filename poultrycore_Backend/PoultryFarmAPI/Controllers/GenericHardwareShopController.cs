using PoultryFarmAPIWeb.Helpers;
using System.Text.Json; using Microsoft.AspNetCore.Mvc; using PoultryFarmAPIWeb.Business; using PoultryFarmAPIWeb.Filters;
namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController, Route("api/generic-company/{farmId}/hardware"), RequireCompanyType("Generic")]
    public class GenericHardwareShopController : ControllerBase
    {
        private readonly IGenericHardwareShopService _svc; private readonly IGenericCompanyService _co;
        public GenericHardwareShopController(IGenericHardwareShopService s, IGenericCompanyService c) { _svc=s; _co=c; }
        private string? Caller() => User?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
        private ContentResult Json(string j) => Content(j,"application/json");
        private Task<ActionResult?> Guard(string f) => GenericFarmGuard.EnsureAsync(_co,f,this);

        [HttpGet("quotes")] public async Task<ActionResult> GetQuotes(string farmId) => await Guard(farmId) ?? Json(await _svc.GetQuotesAsync(farmId));
        [HttpPost("quotes")] public async Task<ActionResult> CreateQuote(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveQuoteAsync(farmId,null,b,Caller())}); }
        [HttpPut("quotes/{id:int}")] public async Task<ActionResult> UpdateQuote(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveQuoteAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("quotes/{id:int}")] public async Task<ActionResult> DeleteQuote(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteQuoteAsync(farmId,id); return NoContent(); }
        [HttpGet("rentals")] public async Task<ActionResult> GetRentals(string farmId) => await Guard(farmId) ?? Json(await _svc.GetRentalsAsync(farmId));
        [HttpPost("rentals")] public async Task<ActionResult> CreateRental(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveRentalAsync(farmId,null,b,Caller())}); }
        [HttpPut("rentals/{id:int}")] public async Task<ActionResult> UpdateRental(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveRentalAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("rentals/{id:int}")] public async Task<ActionResult> DeleteRental(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteRentalAsync(farmId,id); return NoContent(); }
        [HttpGet("specialorders")] public async Task<ActionResult> GetSpecialOrders(string farmId) => await Guard(farmId) ?? Json(await _svc.GetSpecialOrdersAsync(farmId));
        [HttpPost("specialorders")] public async Task<ActionResult> CreateSpecialOrder(string farmId,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; return Ok(new{id=await _svc.SaveSpecialOrderAsync(farmId,null,b,Caller())}); }
        [HttpPut("specialorders/{id:int}")] public async Task<ActionResult> UpdateSpecialOrder(string farmId,int id,[FromBody] JsonElement b) { var g=await Guard(farmId); if(g is not null) return g; await _svc.SaveSpecialOrderAsync(farmId,id,b,Caller()); return NoContent(); }
        [HttpDelete("specialorders/{id:int}")] public async Task<ActionResult> DeleteSpecialOrder(string farmId,int id) { var g=await Guard(farmId); if(g is not null) return g; await _svc.DeleteSpecialOrderAsync(farmId,id); return NoContent(); }
        [HttpGet("dashboard")] public async Task<ActionResult> Dashboard(string farmId) => await Guard(farmId) ?? Json(await _svc.GetDashboardAsync(farmId));
        [HttpGet("report")] public async Task<ActionResult> Report(string farmId,[FromQuery] DateTime? from,[FromQuery] DateTime? to) { var g=await Guard(farmId); if(g is not null) return g; var z=(to??(await this.CompanyTodayAsync(farmId))).Date; return Json(await _svc.GetReportAsync(farmId,(from??z.AddDays(-30)).Date,z)); }
    }
}
