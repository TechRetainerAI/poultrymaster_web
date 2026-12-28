// Generic SaaS / software company, Group 4 (migration 738): leads and demos, resellers and their
// commission, the win-back list and quotes. Same address, company check and error messages as
// GenericSoftwareController.cs. Who may use what is in Filters/IamPermissionMap.cs: all of it follows
// Customers, except paying commission (Expenses), making a project (Projects) and billing (Sales).

using System.Text.Json;
using Microsoft.AspNetCore.Mvc;

namespace PoultryFarmAPIWeb.Controllers
{
    public partial class GenericSoftwareController
    {
        // ---- Leads and demos ----------------------------------------------------------
        [HttpGet("sales-lookups")]
        public Task<ActionResult> SalesLookups(string farmId) => Read(farmId, () => _svc.SalesLookupsAsync(farmId));

        [HttpGet("leads")]
        public Task<ActionResult> Leads(string farmId, [FromQuery] int days = 90) => Read(farmId, () => _svc.ListLeadsAsync(farmId, days));

        [HttpGet("leads/{id:int}")]
        public Task<ActionResult> Lead(string farmId, int id) => Read(farmId, () => _svc.GetLeadAsync(farmId, id), "That lead was not found.");

        [HttpPost("leads")]
        public Task<ActionResult> AddLead(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveLeadAsync(farmId, null, body, By()));

        [HttpPut("leads/{id:int}")]
        public Task<ActionResult> ChangeLead(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveLeadAsync(farmId, id, body, By()));

        [HttpPost("leads/{id:int}/notes")]
        public Task<ActionResult> NoteLead(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.NoteLeadAsync(farmId, id, body, By()));

        [HttpPut("leads/{id:int}/demos")]
        public Task<ActionResult> SaveDemo(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveDemoAsync(farmId, id, body, By()));

        /// <summary>move, win, lose, reopen</summary>
        [HttpPut("leads/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnLead(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnLeadAsync(farmId, id, act, body, By()));

        [HttpDelete("leads/{id:int}")]
        public Task<ActionResult> DeleteLead(string farmId, int id) => Do(farmId, () => _svc.DeleteLeadAsync(farmId, id));

        // ---- Resellers and commission -------------------------------------------------
        [HttpGet("resellers")]
        public Task<ActionResult> Resellers(string farmId) => Read(farmId, () => _svc.ListResellersAsync(farmId));

        [HttpPost("resellers")]
        public Task<ActionResult> AddReseller(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveResellerAsync(farmId, null, body, By()));

        [HttpPut("resellers/{id:int}")]
        public Task<ActionResult> ChangeReseller(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveResellerAsync(farmId, id, body, By()));

        [HttpDelete("resellers/{id:int}")]
        public Task<ActionResult> DeleteReseller(string farmId, int id) => Do(farmId, () => _svc.DeleteResellerAsync(farmId, id));

        [HttpPost("commissions")]
        public Task<ActionResult> AddCommission(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveCommissionAsync(farmId, null, body, By()));

        [HttpPut("commissions/{id:int}")]
        public Task<ActionResult> ChangeCommission(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveCommissionAsync(farmId, id, body, By()));

        [HttpDelete("commissions/{id:int}")]
        public Task<ActionResult> DeleteCommission(string farmId, int id) => Do(farmId, () => _svc.DeleteCommissionAsync(farmId, id));

        /// <summary>One normal Generic expense.</summary>
        [HttpPost("commissions/{id:int}/pay")]
        public Task<ActionResult> PayCommission(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.PayCommissionAsync(farmId, id, body, By()));

        // ---- Win-back list ------------------------------------------------------------
        [HttpGet("win-back")]
        public Task<ActionResult> Leavers(string farmId) => Read(farmId, () => _svc.ListLeaversAsync(farmId));

        [HttpPost("win-back")]
        public Task<ActionResult> AddLeaver(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveLeaverAsync(farmId, null, body, By()));

        [HttpPut("win-back/{id:int}")]
        public Task<ActionResult> ChangeLeaver(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveLeaverAsync(farmId, id, body, By()));

        // ---- Quotes -------------------------------------------------------------------
        [HttpGet("quotes")]
        public Task<ActionResult> Quotes(string farmId) => Read(farmId, () => _svc.ListQuotesAsync(farmId));

        [HttpGet("quotes/{id:int}")]
        public Task<ActionResult> Quote(string farmId, int id) => Read(farmId, () => _svc.GetQuoteAsync(farmId, id), "That quote was not found.");

        [HttpPost("quotes")]
        public Task<ActionResult> AddQuote(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveQuoteAsync(farmId, null, body, By()));

        [HttpPut("quotes/{id:int}")]
        public Task<ActionResult> ChangeQuote(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveQuoteAsync(farmId, id, body, By()));

        /// <summary>send, draft, accept, decline, unaccept</summary>
        [HttpPut("quotes/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnQuote(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnQuoteAsync(farmId, id, act, body, By()));

        [HttpPost("quotes/{id:int}/version")]
        public Task<ActionResult> NewQuoteVersion(string farmId, int id) => Id(farmId, () => _svc.NewQuoteVersionAsync(farmId, id, By()));

        [HttpDelete("quotes/{id:int}")]
        public Task<ActionResult> DeleteQuote(string farmId, int id) => Do(farmId, () => _svc.DeleteQuoteAsync(farmId, id));

        /// <summary>A normal Generic project with the quote's figures filled in.</summary>
        [HttpPost("quotes/{id:int}/project")]
        public Task<ActionResult> QuoteProject(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.QuoteProjectAsync(farmId, id, body, By()));

        /// <summary>The one-off fees as one normal Generic sale on credit.</summary>
        [HttpPost("quotes/{id:int}/bill")]
        public Task<ActionResult> BillQuote(string farmId, int id) => Read(farmId, () => _svc.BillQuoteAsync(farmId, id, By()));

        [HttpGet("clients/{id:int}/sales")]
        public Task<ActionResult> ClientSales(string farmId, int id) => Read(farmId, () => _svc.ClientSalesAsync(farmId, id), "That customer was not found.");

        /// <summary>A demo of one software product for a customer (752).</summary>
        [HttpPut("clients/{id:int}/demos")]
        public Task<ActionResult> SaveClientDemo(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveClientDemoAsync(farmId, id, body, By()));
    }
}
