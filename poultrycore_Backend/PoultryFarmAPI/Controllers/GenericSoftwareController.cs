// Generic SaaS / software company, Group 1 (migration 735): software products, client
// accounts (the normal Generic customers plus contacts, products used, notes and a health
// mark) and the support desk. Existing plans, subscriptions and bills are only read.
//
// A broken business rule in the database (RAISE EXCEPTION, SQLSTATE P0001) comes back as
// 400 { message } with the database's own plain sentence. Settings are saved by the owner / an admin only.

using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class GenericSoftwareArchiveRequest { public bool Archived { get; set; } }

    public class GenericSoftwareHealthRequest
    {
        /// <summary>Good, Watch or AtRisk; empty = follow the suggestion again.</summary>
        public string? Mark { get; set; }
        public string? Note { get; set; }
    }

    public class GenericSoftwareMoveRequest
    {
        public string? Stage { get; set; }
        public string? Note { get; set; }
    }

    public class GenericSoftwareRateRequest
    {
        public int Rating { get; set; }
        public string? Note { get; set; }
    }

    public class GenericSoftwareLinkRequest
    {
        public int OtherId { get; set; }
        public bool Linked { get; set; } = true;
    }

    public class GenericSoftwareMergeRequest { public int IntoId { get; set; } }
    public class GenericSoftwareOptionRequest { public string? List { get; set; } public string? Name { get; set; } }

    [Authorize]
    [ApiController]
    [Route("api/generic-company/{farmId}/software")]
    [RequireCompanyType("Generic")]
    public partial class GenericSoftwareController : ControllerBase
    {
        private readonly IGenericSoftwareService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericSoftwareController(IGenericSoftwareService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        private string? UserId() => User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        /// <summary>Who did it, as shown in the history: the person's name, else their id.</summary>
        private string? By() =>
            User?.FindFirst(ClaimTypes.Name)?.Value
            ?? User?.FindFirst("name")?.Value
            ?? User?.FindFirst(ClaimTypes.Email)?.Value
            ?? UserId();

        /// <summary>Company check, then the action; a database rule message becomes a 400.</summary>
        private async Task<ActionResult> Run(string farmId, Func<Task<ActionResult>> action)
        {
            var g = await GenericFarmGuard.EnsureAsync(_companies, farmId, this);
            if (g is not null) return g;
            try { return await action(); }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
            // A value the form should not have sent (a word for a number, an unknown choice, a bad date).
            catch (PostgresException ex) when (ex.SqlState is "22P02" or "22007" or "22008" or "22003" or "23514")
            {
                return BadRequest(new { message = "One of the values is not valid. Check the form and try again." });
            }
            // The line to the database broke. After a save nobody can tell whether it went through, so say that.
            catch (NpgsqlException ex) when (ex is not PostgresException)
            {
                HttpContext.RequestServices.GetRequiredService<ILogger<GenericSoftwareController>>()
                    .LogError(ex, "Database connection lost on {Method} {Path}", Request.Method, Request.Path);
                return StatusCode(503, new { message = HttpMethods.IsGet(Request.Method)
                    ? "The database did not answer. Wait a moment and try again."
                    : "The database did not answer. Look whether it was saved before you try again." });
            }
        }

        private Task<ActionResult> Read(string farmId, Func<Task<string>> get, string missing = "Not found.") =>
            Run(farmId, async () =>
            {
                var json = await get();
                return json == "null" ? NotFound(new { message = missing }) : Content(json, "application/json");
            });

        private Task<ActionResult> Do(string farmId, Func<Task> action) =>
            Run(farmId, async () => { await action(); return NoContent(); });

        private Task<ActionResult> Id(string farmId, Func<Task<int>> action) =>
            Run(farmId, async () => Ok(new { id = await action() }));

        // ---- Settings and lists -----------------------------------------------------
        [HttpGet("settings")]
        public Task<ActionResult> GetSettings(string farmId) => Read(farmId, () => _svc.GetSettingsAsync(farmId));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveSettings(string farmId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SaveSettingsAsync(farmId, body, By()));

        /// <summary>One more word in a list of the settings (751). A POST under lookups, so whoever may add customers may do it.</summary>
        [HttpPost("lookups/options")]
        public Task<ActionResult> AddOption(string farmId, [FromBody] GenericSoftwareOptionRequest r) => Do(farmId, () => _svc.AddOptionAsync(farmId, r.List, r.Name, By()));

        [HttpGet("lookups")]
        public Task<ActionResult> Lookups(string farmId) => Read(farmId, () => _svc.LookupsAsync(farmId, UserId()));

        // ---- Software products --------------------------------------------------------
        [HttpGet("products")]
        public Task<ActionResult> Products(string farmId) => Read(farmId, () => _svc.ListProductsAsync(farmId));

        [HttpGet("products/{id:int}")]
        public Task<ActionResult> Product(string farmId, int id) => Read(farmId, () => _svc.GetProductAsync(farmId, id), "Product not found.");

        [HttpPost("products")]
        public Task<ActionResult> SaveProduct(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveProductAsync(farmId, body, By()));

        /// <summary>The employees who take care of a software, and who leads them (753).</summary>
        [HttpPut("products/{id:int}/team")]
        public Task<ActionResult> SaveProductTeam(string farmId, int id, [FromBody] JsonElement body) => Do(farmId, () => _svc.SaveProductTeamAsync(farmId, id, body, By()));

        /// <summary>What the software sold (needs Invoices), and what was bought for it (needs Expenses).</summary>
        [HttpGet("products/{id:int}/sales")]
        public Task<ActionResult> ProductSales(string farmId, int id) => Read(farmId, () => _svc.ProductSalesAsync(farmId, id), "That software was not found.");

        [HttpGet("products/{id:int}/costs")]
        public Task<ActionResult> ProductCosts(string farmId, int id) => Read(farmId, () => _svc.ProductCostsAsync(farmId, id), "That software was not found.");

        [HttpGet("products/sales")]
        public Task<ActionResult> AllProductSales(string farmId) => Read(farmId, () => _svc.ProductSalesAsync(farmId, null));

        [HttpGet("products/costs")]
        public Task<ActionResult> AllProductCosts(string farmId) => Read(farmId, () => _svc.ProductCostsAsync(farmId, null));

        [HttpPut("products/{id:int}/archived")]
        public Task<ActionResult> ArchiveProduct(string farmId, int id, [FromBody] GenericSoftwareArchiveRequest r) => Do(farmId, () => _svc.ArchiveProductAsync(farmId, id, r.Archived));

        [HttpDelete("products/{id:int}")]
        public Task<ActionResult> DeleteProduct(string farmId, int id) => Do(farmId, () => _svc.DeleteProductAsync(farmId, id));

        [HttpPost("products/{id:int}/modules")]
        public Task<ActionResult> SaveModule(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SavePartAsync(farmId, id, "module", body));

        [HttpDelete("products/{id:int}/modules/{partId:int}")]
        public Task<ActionResult> DeleteModule(string farmId, int id, int partId) => Do(farmId, () => _svc.DeletePartAsync(farmId, id, "module", partId));

        [HttpPost("products/{id:int}/features")]
        public Task<ActionResult> SaveFeature(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SavePartAsync(farmId, id, "feature", body));

        [HttpDelete("products/{id:int}/features/{partId:int}")]
        public Task<ActionResult> DeleteFeature(string farmId, int id, int partId) => Do(farmId, () => _svc.DeletePartAsync(farmId, id, "feature", partId));

        /// <summary>What an existing plan includes for this product. The plan's own name, price and billing are not touched.</summary>
        [HttpPut("products/{id:int}/plans/{serviceId:int}")]
        public Task<ActionResult> SavePlan(string farmId, int id, int serviceId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SavePlanAsync(farmId, id, serviceId, body));

        [HttpDelete("products/{id:int}/plans/{serviceId:int}")]
        public Task<ActionResult> RemovePlan(string farmId, int id, int serviceId) => Do(farmId, () => _svc.RemovePlanAsync(farmId, id, serviceId));

        // ---- Client accounts ------------------------------------------------------------
        [HttpGet("clients")]
        public Task<ActionResult> Clients(string farmId) => Read(farmId, () => _svc.ListClientsAsync(farmId));

        [HttpGet("clients/{id:int}")]
        public Task<ActionResult> Client(string farmId, int id) => Read(farmId, () => _svc.GetClientAsync(farmId, id), "Customer not found.");

        /// <summary>Subscriptions, bills, payments and balance, read only.</summary>
        [HttpGet("clients/{id:int}/money")]
        public Task<ActionResult> ClientMoney(string farmId, int id) => Read(farmId, () => _svc.ClientMoneyAsync(farmId, id), "Customer not found.");

        [HttpPost("clients")]
        public Task<ActionResult> SaveClient(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveClientAsync(farmId, body, By()));

        [HttpPut("clients/{id:int}/health")]
        public Task<ActionResult> Health(string farmId, int id, [FromBody] GenericSoftwareHealthRequest r) => Do(farmId, () => _svc.SetHealthAsync(farmId, id, r.Mark, r.Note, By()));

        [HttpPost("clients/{id:int}/contacts")]
        public Task<ActionResult> SaveContact(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveContactAsync(farmId, id, body));

        [HttpDelete("clients/{id:int}/contacts/{contactId:int}")]
        public Task<ActionResult> DeleteContact(string farmId, int id, int contactId) => Do(farmId, () => _svc.DeleteContactAsync(farmId, id, contactId));

        [HttpPut("clients/{id:int}/products/{productId:int}")]
        public Task<ActionResult> SaveClientProduct(string farmId, int id, int productId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SaveClientProductAsync(farmId, id, productId, body));

        /// <summary>Bills the price they agreed to as one normal Generic sale on credit (753). Needs Sales.</summary>
        [HttpPost("clients/{id:int}/products/{productId:int}/bill")]
        public Task<ActionResult> BillClientProduct(string farmId, int id, int productId, [FromBody] JsonElement body) => Id(farmId, () => _svc.BillClientProductAsync(farmId, id, productId, body, By()));

        [HttpDelete("clients/{id:int}/products/{productId:int}")]
        public Task<ActionResult> DeleteClientProduct(string farmId, int id, int productId) => Do(farmId, () => _svc.DeleteClientProductAsync(farmId, id, productId));

        [HttpPost("clients/{id:int}/notes")]
        public Task<ActionResult> AddNote(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.AddNoteAsync(farmId, id, body, By()));

        [HttpDelete("clients/{id:int}/notes/{noteId:int}")]
        public Task<ActionResult> DeleteNote(string farmId, int id, int noteId) => Do(farmId, () => _svc.DeleteNoteAsync(farmId, id, noteId));

        // ---- Support desk -----------------------------------------------------------------
        [HttpGet("tickets")]
        public Task<ActionResult> Tickets(string farmId, [FromQuery] int days = 30) => Read(farmId, () => _svc.ListTicketsAsync(farmId, days));

        [HttpGet("tickets/{id:int}")]
        public Task<ActionResult> Ticket(string farmId, int id) => Read(farmId, () => _svc.GetTicketAsync(farmId, id), "Ticket not found.");

        [HttpPost("tickets")]
        public Task<ActionResult> CreateTicket(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTicketAsync(farmId, null, body, By()));

        [HttpPut("tickets/{id:int}")]
        public Task<ActionResult> UpdateTicket(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTicketAsync(farmId, id, body, By()));

        [HttpPut("tickets/{id:int}/stage")]
        public Task<ActionResult> MoveTicket(string farmId, int id, [FromBody] GenericSoftwareMoveRequest r) => Do(farmId, () => _svc.MoveTicketAsync(farmId, id, r.Stage, r.Note, By()));

        [HttpPost("tickets/{id:int}/messages")]
        public Task<ActionResult> AddMessage(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.AddMessageAsync(farmId, id, body, By()));

        [HttpPut("tickets/{id:int}/rating")]
        public Task<ActionResult> Rate(string farmId, int id, [FromBody] GenericSoftwareRateRequest r) => Do(farmId, () => _svc.RateTicketAsync(farmId, id, r.Rating, r.Note, By()));

        [HttpPut("tickets/{id:int}/links")]
        public Task<ActionResult> Link(string farmId, int id, [FromBody] GenericSoftwareLinkRequest r) => Do(farmId, () => _svc.LinkTicketAsync(farmId, id, r.OtherId, r.Linked, By()));

        [HttpPut("tickets/{id:int}/merge")]
        public Task<ActionResult> Merge(string farmId, int id, [FromBody] GenericSoftwareMergeRequest r) => Do(farmId, () => _svc.MergeTicketAsync(farmId, id, r.IntoId, By()));

        [HttpPost("answers")]
        public Task<ActionResult> SaveAnswer(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveAnswerAsync(farmId, body));

        [HttpDelete("answers/{id:int}")]
        public Task<ActionResult> DeleteAnswer(string farmId, int id) => Do(farmId, () => _svc.DeleteAnswerAsync(farmId, id));

        [HttpGet("articles")]
        public Task<ActionResult> Articles(string farmId) => Read(farmId, () => _svc.ListArticlesAsync(farmId));

        [HttpPost("articles")]
        public Task<ActionResult> SaveArticle(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveArticleAsync(farmId, body, By()));

        [HttpDelete("articles/{id:int}")]
        public Task<ActionResult> DeleteArticle(string farmId, int id) => Do(farmId, () => _svc.DeleteArticleAsync(farmId, id));

        // ======== Onboarding, licences and agreements (736) ========

        [HttpGet("settings/numbers")]
        public Task<ActionResult> GetNumbers(string farmId) => Read(farmId, () => _svc.GetNumbersAsync(farmId));

        [HttpPut("settings/numbers")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveNumbers(string farmId, [FromBody] JsonElement body) => Do(farmId, () => _svc.SaveNumbersAsync(farmId, body, By()));

        [HttpGet("clients/{id:int}/lifecycle")]
        public Task<ActionResult> ClientLifecycle(string farmId, int id) => Read(farmId, () => _svc.ClientLifecycleAsync(farmId, id), "That customer was not found.");

        // ---- Onboarding ----

        [HttpGet("checklists")]
        public Task<ActionResult> Checklists(string farmId) => Read(farmId, () => _svc.ListChecklistsAsync(farmId));

        [HttpPost("checklists")]
        public Task<ActionResult> SaveChecklist(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveChecklistAsync(farmId, body, By()));

        [HttpDelete("checklists/{id:int}")]
        public Task<ActionResult> DeleteChecklist(string farmId, int id) => Do(farmId, () => _svc.DeleteChecklistAsync(farmId, id));

        [HttpGet("onboardings")]
        public Task<ActionResult> Onboardings(string farmId) => Read(farmId, () => _svc.ListOnboardingsAsync(farmId));

        [HttpGet("onboardings/{id:int}")]
        public Task<ActionResult> Onboarding(string farmId, int id) => Read(farmId, () => _svc.GetOnboardingAsync(farmId, id), "That onboarding was not found.");

        [HttpPost("onboardings")]
        public Task<ActionResult> StartOnboarding(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveOnboardingAsync(farmId, null, body, By()));

        [HttpPut("onboardings/{id:int}")]
        public Task<ActionResult> ChangeOnboarding(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveOnboardingAsync(farmId, id, body, By()));

        [HttpPut("onboardings/{id:int}/steps")]
        public Task<ActionResult> SaveOnboardingStep(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveOnboardingStepAsync(farmId, id, body, By()));

        [HttpDelete("onboardings/{id:int}/steps/{stepId:int}")]
        public Task<ActionResult> DeleteOnboardingStep(string farmId, int id, int stepId) => Do(farmId, () => _svc.DeleteOnboardingStepAsync(farmId, id, stepId, By()));

        [HttpPut("onboardings/{id:int}/trainings")]
        public Task<ActionResult> SaveTraining(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTrainingAsync(farmId, id, body, By()));

        [HttpDelete("onboardings/{id:int}/trainings/{trainingId:int}")]
        public Task<ActionResult> DeleteTraining(string farmId, int id, int trainingId) => Do(farmId, () => _svc.DeleteTrainingAsync(farmId, id, trainingId));

        [HttpPut("onboardings/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnOnboarding(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnOnboardingAsync(farmId, id, act, body, By()));

        // ---- Licences ----

        [HttpGet("licences")]
        public Task<ActionResult> Licences(string farmId) => Read(farmId, () => _svc.ListLicencesAsync(farmId));

        [HttpGet("licences/{id:int}")]
        public Task<ActionResult> Licence(string farmId, int id) => Read(farmId, () => _svc.GetLicenceAsync(farmId, id), "That licence was not found.");

        [HttpPost("licences")]
        public Task<ActionResult> AddLicence(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveLicenceAsync(farmId, null, body, By()));

        [HttpPut("licences/{id:int}")]
        public Task<ActionResult> ChangeLicence(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveLicenceAsync(farmId, id, body, By()));

        [HttpPut("licences/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnLicence(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnLicenceAsync(farmId, id, act, body, By()));

        [HttpPut("licences/{id:int}/devices")]
        public Task<ActionResult> AddLicenceDevice(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.AddLicenceDeviceAsync(farmId, id, body, By()));

        [HttpPut("licences/{id:int}/devices/{deviceId:int}/removed")]
        public Task<ActionResult> RemoveLicenceDevice(string farmId, int id, int deviceId) => Do(farmId, () => _svc.RemoveLicenceDeviceAsync(farmId, id, deviceId, By()));

        // ---- Agreements with clients and other parties ----

        [HttpGet("agreements/templates")]
        public Task<ActionResult> Templates(string farmId) => Read(farmId, () => _svc.ListTemplatesAsync(farmId, false));

        [HttpPost("agreements/templates")]
        public Task<ActionResult> SaveTemplate(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTemplateAsync(farmId, false, body, By()));

        [HttpDelete("agreements/templates/{id:int}")]
        public Task<ActionResult> DeleteTemplate(string farmId, int id) => Do(farmId, () => _svc.DeleteTemplateAsync(farmId, false, id));

        [HttpGet("agreements")]
        public Task<ActionResult> Agreements(string farmId) => Read(farmId, () => _svc.ListAgreementsAsync(farmId, false));

        [HttpGet("agreements/{id:int}")]
        public Task<ActionResult> Agreement(string farmId, int id) => Read(farmId, () => _svc.GetAgreementAsync(farmId, false, id), "That agreement was not found.");

        [HttpPost("agreements")]
        public Task<ActionResult> AddAgreement(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveAgreementAsync(farmId, false, null, body, By()));

        [HttpPut("agreements/{id:int}")]
        public Task<ActionResult> ChangeAgreement(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveAgreementAsync(farmId, false, id, body, By()));

        [HttpPut("agreements/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnAgreement(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnAgreementAsync(farmId, false, id, act, body, By()));

        [HttpDelete("agreements/{id:int}")]
        public Task<ActionResult> DeleteAgreement(string farmId, int id) => Do(farmId, () => _svc.DeleteAgreementAsync(farmId, false, id));

        // ---- Agreements with staff and contractors: the Staff permission ----

        [HttpGet("staff-agreements/templates")]
        public Task<ActionResult> StaffTemplates(string farmId) => Read(farmId, () => _svc.ListTemplatesAsync(farmId, true));

        [HttpPost("staff-agreements/templates")]
        public Task<ActionResult> SaveStaffTemplate(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveTemplateAsync(farmId, true, body, By()));

        [HttpDelete("staff-agreements/templates/{id:int}")]
        public Task<ActionResult> DeleteStaffTemplate(string farmId, int id) => Do(farmId, () => _svc.DeleteTemplateAsync(farmId, true, id));

        [HttpGet("staff-agreements")]
        public Task<ActionResult> StaffAgreements(string farmId) => Read(farmId, () => _svc.ListAgreementsAsync(farmId, true));

        [HttpGet("staff-agreements/{id:int}")]
        public Task<ActionResult> StaffAgreement(string farmId, int id) => Read(farmId, () => _svc.GetAgreementAsync(farmId, true, id), "That agreement was not found.");

        [HttpPost("staff-agreements")]
        public Task<ActionResult> AddStaffAgreement(string farmId, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveAgreementAsync(farmId, true, null, body, By()));

        [HttpPut("staff-agreements/{id:int}")]
        public Task<ActionResult> ChangeStaffAgreement(string farmId, int id, [FromBody] JsonElement body) => Id(farmId, () => _svc.SaveAgreementAsync(farmId, true, id, body, By()));

        [HttpPut("staff-agreements/{id:int}/do/{act}")]
        public Task<ActionResult> ActOnStaffAgreement(string farmId, int id, string act, [FromBody] JsonElement body) => Do(farmId, () => _svc.ActOnAgreementAsync(farmId, true, id, act, body, By()));

        [HttpDelete("staff-agreements/{id:int}")]
        public Task<ActionResult> DeleteStaffAgreement(string farmId, int id) => Do(farmId, () => _svc.DeleteAgreementAsync(farmId, true, id));
    }
}
