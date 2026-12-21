using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using S = PoultryFarmAPIWeb.Business.GenericInventoryTrackingService;

namespace PoultryFarmAPIWeb.Controllers
{
    // 717: additional inventory costs (shipping, duty, clearing…) added to stock
    // already bought. IAM: generic-company/inventory-costs -> generic.deferred-costs
    // (posting = create, ".../reverse" = reverse). The lock date lives at
    // generic-company/books-lock -> generic.setup (reads for every member, so
    // forms can say why a date is refused). Every rule is in the database.
    [ApiController]
    [Route("api/generic-company/{farmId}")]
    [RequireCompanyType("Generic")]
    public class GenericInventoryCostController : ControllerBase
    {
        private readonly IGenericInventoryTrackingService _svc;
        public GenericInventoryCostController(IGenericInventoryTrackingService svc) => _svc = svc;

        private string? Caller => User?.FindFirst(ClaimTypes.Name)?.Value
                                  ?? User?.FindFirst(ClaimTypes.Email)?.Value
                                  ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private async Task<IActionResult> Run(Func<Task<string>> call)
        {
            try
            {
                var json = await call();
                return json == "null" ? NotFound(new { message = "Not found for this company." }) : Content(json, "application/json");
            }
            catch (SaleRuleException ex)
            {
                // "AllocationTotal: ..." / "PeriodLocked: ..." carry a code for the UI.
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        // ---- categories ------------------------------------------------------------
        [HttpGet("inventory-costs/categories")]
        public Task<IActionResult> Categories(string farmId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycostcategory_list(@F)::text", p => p.Add(S.Text("F", farmId))));

        public class CategoryRequest { public int? CategoryId { get; set; } public string? Name { get; set; } public string? Description { get; set; } public bool? IsActive { get; set; } }

        [HttpPost("inventory-costs/categories")]
        public Task<IActionResult> SaveCategory(string farmId, [FromBody] CategoryRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycostcategory_save(@F, @C, @N, @D, @A, @U)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("C", req.CategoryId)); p.Add(S.Text("N", req.Name)); p.Add(S.Text("D", req.Description));
                p.Add(new Npgsql.NpgsqlParameter("A", NpgsqlTypes.NpgsqlDbType.Boolean) { Value = req.IsActive ?? true }); p.Add(S.Text("U", Caller));
            }));

        // ---- costs -------------------------------------------------------------------
        [HttpGet("inventory-costs")]
        public Task<IActionResult> List(string farmId, [FromQuery] string? from, [FromQuery] string? to, [FromQuery] int? productId,
            [FromQuery] int? supplierId, [FromQuery] int? categoryId, [FromQuery] string? state, [FromQuery] int? unitId,
            [FromQuery] int? batchId, [FromQuery] int? purchaseId, [FromQuery] string? search, [FromQuery] string? payment,
            [FromQuery] string? projectId)
        {
            var filters = JsonSerializer.SerializeToElement(new Dictionary<string, object?>
            {
                ["from"] = from, ["to"] = to, ["productId"] = productId, ["supplierId"] = supplierId, ["categoryId"] = categoryId,
                ["state"] = state, ["unitId"] = unitId, ["batchId"] = batchId, ["purchaseId"] = purchaseId, ["search"] = search,
                ["payment"] = payment, ["projectId"] = projectId,
            });
            return Run(() => _svc.CallAsync("SELECT spgenericinventorycost_list(@F, @B)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("B", filters)); }));
        }

        // 718: what a cost can be attached to (products, then one product's acquisitions / batches / items)
        [HttpGet("inventory-costs/candidates")]
        public Task<IActionResult> Candidates(string farmId, [FromQuery] int? productId, [FromQuery] string? search)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_candidates(@F, @P, @S)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); p.Add(S.Text("S", search)); }));

        [HttpGet("inventory-costs/{costId:int}")]
        public Task<IActionResult> Get(string farmId, int costId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_get(@F, @C)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); }));

        // a read sent as POST: the dialog's live preview (nothing is written)
        [HttpPost("inventory-costs/preview")]
        public Task<IActionResult> Preview(string farmId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_preview(@F, @B)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("B", body)); }));

        [HttpPost("inventory-costs/draft")]
        public Task<IActionResult> SaveDraft(string farmId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_get(@F, spgenericinventorycost_save(@F, @B, @U))::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPost("inventory-costs")]
        public Task<IActionResult> Post(string farmId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_post(@F, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPost("inventory-costs/{costId:int}/record")]
        public Task<IActionResult> PostDraft(string farmId, int costId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_approve(@F, @C, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); p.Add(S.Text("U", Caller)); }));

        [HttpDelete("inventory-costs/{costId:int}")]
        public Task<IActionResult> DeleteDraft(string farmId, int costId)
            => Run(async () =>
            {
                await _svc.CallAsync("SELECT spgenericinventorycost_delete(@F, @C, @U)::text",
                    p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); p.Add(S.Text("U", Caller)); });
                return "{\"deleted\":true}";
            });

        [HttpPost("inventory-costs/{costId:int}/reverse")]
        public Task<IActionResult> Reverse(string farmId, int costId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_reverse(@F, @C, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPost("inventory-costs/{costId:int}/credit/preview")]
        public Task<IActionResult> CreditPreview(string farmId, int costId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_credit(@F, @C, @B, @U, true)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPost("inventory-costs/{costId:int}/credit")]
        public Task<IActionResult> Credit(string farmId, int costId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_credit(@F, @C, @B, @U, false)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPut("inventory-costs/{costId:int}/receipts")]
        public Task<IActionResult> Receipts(string farmId, int costId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_setreceipts(@F, @C, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("C", costId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        // ---- 720: report, related expenses, expense links ----------------------------
        [HttpGet("inventory-costs/report")]
        public Task<IActionResult> Report(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_reportlines(@F, @A, @B)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(new Npgsql.NpgsqlParameter("A", NpgsqlTypes.NpgsqlDbType.Date) { Value = from.HasValue ? from.Value.Date : DBNull.Value });
                p.Add(new Npgsql.NpgsqlParameter("B", NpgsqlTypes.NpgsqlDbType.Date) { Value = to.HasValue ? to.Value.Date : DBNull.Value });
            }));

        [HttpGet("inventory-costs/related-expenses")]
        public Task<IActionResult> RelatedExpenses(string farmId, [FromQuery] int productId, [FromQuery] int? batchId, [FromQuery] int? unitId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventory_relatedexpenses(@F, @P, @B, @U)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("P", productId)); p.Add(S.Int("B", batchId)); p.Add(S.Int("U", unitId));
            }));

        [HttpGet("inventory-costs/expense-links/{expenseId:int}")]
        public Task<IActionResult> ExpenseLinks(string farmId, int expenseId)
            => Run(() => _svc.CallAsync("SELECT spgenericexpense_inventorylinks_get(@F, @E)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("E", expenseId)); }));

        [HttpPut("inventory-costs/expense-links/{expenseId:int}")]
        public Task<IActionResult> SetExpenseLinks(string farmId, int expenseId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericexpense_inventorylinks_set(@F, @E, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("E", expenseId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        // ---- settings (719) ------------------------------------------------------------
        [HttpGet("inventory-costs/settings")]
        public Task<IActionResult> Settings(string farmId)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_settings(@F)::text", p => p.Add(S.Text("F", farmId))));

        public class SettingsRequest { public bool DeferExtraCosts { get; set; } }

        [HttpPut("inventory-costs/settings")]
        public Task<IActionResult> SetSettings(string farmId, [FromBody] SettingsRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericinventorycost_setsettings(@F, @D, @U)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(new Npgsql.NpgsqlParameter("D", NpgsqlTypes.NpgsqlDbType.Boolean) { Value = req.DeferExtraCosts });
                p.Add(S.Text("U", Caller));
            }));

        // ---- books lock ----------------------------------------------------------------
        [HttpGet("books-lock")]
        public Task<IActionResult> Lock(string farmId)
            => Run(() => _svc.CallAsync("SELECT spgenericbookslock_get(@F)::text", p => p.Add(S.Text("F", farmId))));

        public class LockRequest { public DateTime? LockedDate { get; set; } public string? Reason { get; set; } }

        [HttpPut("books-lock")]
        public Task<IActionResult> SetLock(string farmId, [FromBody] LockRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericbookslock_set(@F, @D, @R, @U)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(new Npgsql.NpgsqlParameter("D", NpgsqlTypes.NpgsqlDbType.Date) { Value = req.LockedDate.HasValue ? req.LockedDate.Value.Date : DBNull.Value });
                p.Add(S.Text("R", req.Reason)); p.Add(S.Text("U", Caller));
            }));
    }
}
