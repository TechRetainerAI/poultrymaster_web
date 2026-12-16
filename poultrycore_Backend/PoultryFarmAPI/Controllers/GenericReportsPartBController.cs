using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using static PoultryFarmAPIWeb.Business.GenericProjectDb;

namespace PoultryFarmAPIWeb.Controllers
{
    // =========================================================================
    // Generic reports that read one jsonb function each (reports redesign,
    // Part B). Same route prefix as GenericReportController, so the IAM map's
    // "generic-company/reports" -> generic.reports covers them; the functions
    // return camelCase jsonb for the web app.
    // =========================================================================
    [ApiController]
    [Route("api/generic-company/{farmId}/reports")]
    [RequireCompanyType("Generic")]
    public class GenericReportsPartBController : ControllerBase
    {
        private readonly IGenericProjectDb _db;
        private readonly IGenericCompanyService _companies;

        public GenericReportsPartBController(IGenericProjectDb db, IGenericCompanyService companies)
        {
            _db = db;
            _companies = companies;
        }

        /// <summary>679: every movement of money to or from suppliers, from the cash book.</summary>
        [HttpGet("supplier-payments")]
        public async Task<IActionResult> SupplierPayments(string farmId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            var json = await _db.JsonAsync("spgenericreport_supplierpayments",
                Text("p_farmid", farmId), Date("p_from", fromDate), Date("p_to", toDate));
            return Content(json, "application/json");
        }

        /// <summary>680: returns (part of a sale brought back) and whole sales reversed.</summary>
        [HttpGet("sale-returns")]
        public Task<IActionResult> SaleReturns(string farmId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
            => Json(farmId, "spgenericreport_salereturns", Text("p_farmid", farmId), Date("p_from", fromDate), Date("p_to", toDate));

        /// <summary>680: line and whole-sale discounts on approved sales, and coupon uses.</summary>
        [HttpGet("discounts")]
        public Task<IActionResult> Discounts(string farmId, [FromQuery] DateTime? fromDate, [FromQuery] DateTime? toDate)
            => Json(farmId, "spgenericreport_discounts", Text("p_farmid", farmId), Date("p_from", fromDate), Date("p_to", toDate));

        /// <summary>680: balance sheet as of today, with equity worked out on its own as a check.</summary>
        [HttpGet("balance-sheet")]
        public Task<IActionResult> BalanceSheet(string farmId)
            => Json(farmId, "spgenericreport_balancesheet", Text("p_farmid", farmId));

        private async Task<IActionResult> Json(string farmId, string function, params PrjArg[] args)
        {
            var guard = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (guard is not null) return guard;
            return Content(await _db.JsonAsync(function, args), "application/json");
        }
    }
}
