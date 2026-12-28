// Generic SaaS / software company, Group 5 (migration 739): hosting and domains, the outage log,
// reports and the overview. Same address, company check and error messages as
// GenericSoftwareController.cs. Who may use what is in Filters/IamPermissionMap.cs: hosting follows
// Expenses, outages Customers, and each report the pages it reads.

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace PoultryFarmAPIWeb.Controllers
{
    public partial class GenericSoftwareController
    {
        // ---- Hosting and domains ------------------------------------------------------
        [HttpGet("hosting")]
        public Task<ActionResult> Hosting(string farmId) => Read(farmId, () => _svc.ListHostingAsync(farmId));

        [HttpGet("hosting/{id:int}")]
        public Task<ActionResult> HostingItem(string farmId, int id) => Read(farmId, () => _svc.GetHostingAsync(farmId, id), "That service was not found.");

        [HttpPost("hosting")]
        public Task<ActionResult> AddHosting(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveHostingAsync(farmId, null, body, By()));

        [HttpPut("hosting/{id:int}")]
        public Task<ActionResult> ChangeHosting(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveHostingAsync(farmId, id, body, By()));

        /// <summary>end, resume</summary>
        [HttpPut("hosting/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnHosting(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnHostingAsync(farmId, id, act, body, By()));

        [HttpDelete("hosting/{id:int}")]
        public Task<ActionResult> DeleteHosting(string farmId, int id) => Do(farmId, () => _svc.DeleteHostingAsync(farmId, id));

        /// <summary>One normal Generic expense.</summary>
        [HttpPost("hosting/{id:int}/pay")]
        public Task<ActionResult> PayHosting(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.PayHostingAsync(farmId, id, body, By()));

        /// <summary>Something already bought is chosen for a software (754).</summary>
        [HttpPut("hosting/{id:int}/link")]
        public Task<ActionResult> LinkHosting(string farmId, int id, [FromBody] JsonElement body) => Do(farmId, () => _svc.LinkHostingAsync(farmId, id, body, By()));

        /// <summary>Sold to a customer: one normal Generic sale on credit (754). Needs Sales.</summary>
        [HttpPost("hosting/{id:int}/sell")]
        public Task<ActionResult> SellHosting(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SellHostingAsync(farmId, id, body, By()));

        [HttpGet("hosting/{id:int}/sales")]
        public Task<ActionResult> HostingSales(string farmId, int id) => Read(farmId, () => _svc.HostingSalesAsync(farmId, id));

        [HttpGet("hosting/sales")]
        public Task<ActionResult> AllHostingSales(string farmId) => Read(farmId, () => _svc.HostingSalesAsync(farmId, null));

        [HttpPut("hosting/{id:int}/checks")]
        public Task<ActionResult> CheckBackup(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.CheckBackupAsync(farmId, id, body, By()));

        // ---- Outage log ---------------------------------------------------------------
        [HttpGet("outages")]
        public Task<ActionResult> Outages(string farmId, [FromQuery] int days = 365) => Read(farmId, () => _svc.ListOutagesAsync(farmId, days));

        /// <summary>Servers and other services by name, without prices.</summary>
        [HttpGet("outages/lookups")]
        public Task<ActionResult> OutageLookups(string farmId) => Read(farmId, () => _svc.OutageLookupsAsync(farmId));

        [HttpGet("outages/{id:int}")]
        public Task<ActionResult> Outage(string farmId, int id) => Read(farmId, () => _svc.GetOutageAsync(farmId, id), "That outage was not found.");

        [HttpPost("outages")]
        public Task<ActionResult> AddOutage(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveOutageAsync(farmId, null, body, By()));

        [HttpPut("outages/{id:int}")]
        public Task<ActionResult> ChangeOutage(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveOutageAsync(farmId, id, body, By()));

        [HttpPut("outages/{id:int}/updates")]
        public Task<ActionResult> UpdateOutage(string farmId, int id, [FromBody] JsonElement body) => Do(farmId, () => _svc.UpdateOutageAsync(farmId, id, body, By()));

        [HttpPut("outages/{id:int}/tickets/{ticketId:int}/{linked:bool}")]
        public Task<ActionResult> LinkOutageTicket(string farmId, int id, int ticketId, bool linked) => Do(farmId, () => _svc.LinkOutageTicketAsync(farmId, id, ticketId, linked));

        [HttpDelete("outages/{id:int}")]
        public Task<ActionResult> DeleteOutage(string farmId, int id) => Do(farmId, () => _svc.DeleteOutageAsync(farmId, id));

        /// <summary>kind: product, client, ticket. Outages, uptime and services, without prices.</summary>
        [HttpGet("outages/about/{kind}/{id:int}")]
        public Task<ActionResult> Running(string farmId, string kind, int id) => Read(farmId, () => _svc.RunningAsync(farmId, kind, id), "Nothing was found.");

        // ---- Reports: one address for each, because each has its own permission --------
        [HttpGet("reports/support")]
        public Task<ActionResult> SupportReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "support", from, to);

        [HttpGet("reports/customers")]
        public Task<ActionResult> CustomersReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "customers", from, to);

        [HttpGet("reports/sales")]
        public Task<ActionResult> SalesReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "sales", from, to);

        [HttpGet("reports/onboarding")]
        public Task<ActionResult> OnboardingReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "onboarding", from, to);

        [HttpGet("reports/development")]
        public Task<ActionResult> DevelopmentReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "development", from, to);

        [HttpGet("reports/time")]
        public Task<ActionResult> TimeReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "time", from, to);

        [HttpGet("reports/products")]
        public Task<ActionResult> ProductsReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "products", from, to);

        [HttpGet("reports/uptime")]
        public Task<ActionResult> UptimeReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "uptime", from, to);

        [HttpGet("reports/hosting")]
        public Task<ActionResult> HostingReport(string farmId, [FromQuery] DateOnly from, [FromQuery] DateOnly to) => Report(farmId, "hosting", from, to);

        private Task<ActionResult> Report(string farmId, string name, DateOnly from, DateOnly to) => Read(farmId, () => _svc.ReportAsync(farmId, name, from, to));

        // ---- Overview -----------------------------------------------------------------
        [HttpGet("overview")]
        public Task<ActionResult> Overview(string farmId) => Read(farmId, () => _svc.OverviewAsync(farmId));

        [HttpGet("overview/work")]
        public Task<ActionResult> OverviewWork(string farmId) => Read(farmId, () => _svc.OverviewWorkAsync(farmId));

        [HttpGet("overview/hosting")]
        public Task<ActionResult> OverviewHosting(string farmId) => Read(farmId, () => _svc.OverviewHostingAsync(farmId));
    }
}
