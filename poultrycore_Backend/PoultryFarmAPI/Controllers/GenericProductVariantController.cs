using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using S = PoultryFarmAPIWeb.Business.GenericInventoryTrackingService;

namespace PoultryFarmAPIWeb.Controllers
{
    // 721/722: product families, reusable attributes and variants (Generic only).
    // A family is never a product: variants are ordinary Generic products, so every
    // purchase, sale and stock rule is unchanged. IAM: product-families, product-attributes,
    // product-variants and product-search -> generic.products (members read; changes need
    // generic.products create/edit/delete); variant-report -> generic.reports;
    // sales/{id}/exchange -> generic.sales (create). Every rule is in the database.
    [ApiController]
    [Route("api/generic-company/{farmId}")]
    [RequireCompanyType("Generic")]
    public class GenericProductVariantController : ControllerBase
    {
        private readonly IGenericInventoryTrackingService _svc;
        public GenericProductVariantController(IGenericInventoryTrackingService svc) => _svc = svc;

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
                var msg = ex.Message;
                var i = msg.IndexOf(": ", StringComparison.Ordinal);
                var code = i > 0 && !msg[..i].Contains(' ') ? msg[..i] : null;
                return BadRequest(new { message = code is null ? msg : msg[(i + 2)..], code });
            }
        }

        private static Npgsql.NpgsqlParameter Bool(string name, bool value)
            => new(name, NpgsqlTypes.NpgsqlDbType.Boolean) { Value = value };

        // ---- attributes ---------------------------------------------------------------
        [HttpGet("product-attributes")]
        public Task<IActionResult> Attributes(string farmId)
            => Run(() => _svc.CallAsync("SELECT spgenericattribute_list(@F)::text", p => p.Add(S.Text("F", farmId))));

        [HttpPost("product-attributes")]
        public Task<IActionResult> SaveAttribute(string farmId, [FromBody] JsonElement body)
        {
            int? id = body.TryGetProperty("attributeId", out var a) && a.ValueKind == JsonValueKind.Number ? a.GetInt32() : null;
            return Run(() => _svc.CallAsync("SELECT spgenericattribute_save(@F, @A, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("A", id)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));
        }

        // ---- families -----------------------------------------------------------------
        [HttpGet("product-families")]
        public Task<IActionResult> Families(string farmId, [FromQuery] string? search)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_list(@F, @S)::text", p => { p.Add(S.Text("F", farmId)); p.Add(S.Text("S", search)); }));

        [HttpGet("product-families/{familyId:int}")]
        public Task<IActionResult> Family(string farmId, int familyId)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_get(@F, @I)::text", p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", familyId)); }));

        [HttpPost("product-families")]
        public Task<IActionResult> CreateFamily(string farmId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_save(@F, NULL, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPut("product-families/{familyId:int}")]
        public Task<IActionResult> UpdateFamily(string farmId, int familyId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_save(@F, @I, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", familyId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpPut("product-families/{familyId:int}/defaults")]
        public Task<IActionResult> Defaults(string farmId, int familyId, [FromBody] JsonElement body, [FromQuery] bool preview = false)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_setdefaults(@F, @I, @B, @P, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", familyId)); p.Add(S.Json("B", body)); p.Add(Bool("P", preview)); p.Add(S.Text("U", Caller)); }));

        [HttpPost("product-families/{familyId:int}/variants")]
        public Task<IActionResult> Generate(string farmId, int familyId, [FromBody] JsonElement body, [FromQuery] bool preview = false)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_generate(@F, @I, @B, @P, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", familyId)); p.Add(S.Json("B", body)); p.Add(Bool("P", preview)); p.Add(S.Text("U", Caller)); }));

        [HttpPost("product-families/group")]
        public Task<IActionResult> Group(string farmId, [FromBody] JsonElement body, [FromQuery] bool preview = false)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_group(@F, @B, @P, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Json("B", body)); p.Add(Bool("P", preview)); p.Add(S.Text("U", Caller)); }));

        [HttpPut("product-families/{familyId:int}/status")]
        public Task<IActionResult> FamilyStatus(string farmId, int familyId, [FromBody] JsonElement body)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_setstatus(@F, @I, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", familyId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); }));

        [HttpDelete("product-families/{familyId:int}")]
        public Task<IActionResult> DeleteFamily(string farmId, int familyId)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_delete(@F, @I, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", familyId)); p.Add(S.Text("U", Caller)); }));

        // ---- one variant ----------------------------------------------------------------
        [HttpGet("product-variants/map")]
        public Task<IActionResult> Map(string farmId)
            => Run(() => _svc.CallAsync("SELECT spgenericproduct_variantmap(@F)::text", p => p.Add(S.Text("F", farmId))));

        public class FieldRequest { public string? Field { get; set; } public string? Mode { get; set; } public JsonElement? Value { get; set; } }

        [HttpPut("product-variants/{productId:int}/field")]
        public Task<IActionResult> SetField(string farmId, int productId, [FromBody] FieldRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericvariant_setfield(@F, @I, @K, @M, @V, @U)::text", p =>
            {
                p.Add(S.Text("F", farmId)); p.Add(S.Int("I", productId)); p.Add(S.Text("K", req.Field)); p.Add(S.Text("M", req.Mode));
                p.Add(req.Value is { } v && v.ValueKind != JsonValueKind.Undefined ? S.Json("V", v)
                      : new Npgsql.NpgsqlParameter("V", NpgsqlTypes.NpgsqlDbType.Jsonb) { Value = DBNull.Value });
                p.Add(S.Text("U", Caller));
            }));

        [HttpPut("product-variants/{productId:int}/values")]
        public Task<IActionResult> SetValues(string farmId, int productId, [FromBody] JsonElement values)
            => Run(() => _svc.CallAsync("SELECT spgenericvariant_setvalues(@F, @I, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", productId)); p.Add(S.Json("B", values)); p.Add(S.Text("U", Caller)); }));

        [HttpPut("product-variants/{productId:int}/status")]
        public Task<IActionResult> SetStatus(string farmId, int productId, [FromBody] JsonElement body, [FromQuery] bool preview = false)
            => Run(() => _svc.CallAsync("SELECT spgenericvariant_setstatus(@F, @I, @B, @P, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", productId)); p.Add(S.Json("B", body)); p.Add(Bool("P", preview)); p.Add(S.Text("U", Caller)); }));

        public class MoveRequest { public int FamilyId { get; set; } public JsonElement Values { get; set; } }

        [HttpPut("product-variants/{productId:int}/move")]
        public Task<IActionResult> Move(string farmId, int productId, [FromBody] MoveRequest req)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_move(@F, @I, @T, @B, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", productId)); p.Add(S.Int("T", req.FamilyId)); p.Add(S.Json("B", req.Values)); p.Add(S.Text("U", Caller)); }));

        [HttpPut("product-variants/{productId:int}/ungroup")]
        public Task<IActionResult> Ungroup(string farmId, int productId)
            => Run(() => _svc.CallAsync("SELECT spgenericfamily_ungroup(@F, @I, @U)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", productId)); p.Add(S.Text("U", Caller)); }));

        // ---- search (every product picker) --------------------------------------------------
        [HttpGet("product-search")]
        public Task<IActionResult> Search(string farmId, [FromQuery] string? q, [FromQuery(Name = "for")] string? purpose, [FromQuery] int? familyId,
            [FromQuery] bool includeInactive = false, [FromQuery] int? limit = null, [FromQuery] string? ids = null)
        {
            var opts = new Dictionary<string, object?> { ["for"] = purpose, ["familyId"] = familyId, ["includeInactive"] = includeInactive, ["limit"] = limit };
            if (!string.IsNullOrWhiteSpace(ids))
                opts["productIds"] = ids.Split(',', StringSplitOptions.RemoveEmptyEntries).Select(x => int.TryParse(x, out var n) ? n : 0).Where(n => n > 0).ToArray();
            var json = JsonSerializer.SerializeToElement(opts);
            return Run(() => _svc.CallAsync("SELECT spgenericproduct_search(@F, @Q, @O)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Text("Q", q)); p.Add(S.Json("O", json)); }));
        }

        // ---- reports ------------------------------------------------------------------------
        [HttpGet("variant-report")]
        public Task<IActionResult> Report(string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] int? projectId)
            => Run(() => _svc.CallAsync("SELECT spgenericvariant_performance(@F, @A, @B, @P)::text", p =>
            {
                p.Add(S.Text("F", farmId));
                p.Add(new Npgsql.NpgsqlParameter("A", NpgsqlTypes.NpgsqlDbType.Date) { Value = from.HasValue ? from.Value.Date : DBNull.Value });
                p.Add(new Npgsql.NpgsqlParameter("B", NpgsqlTypes.NpgsqlDbType.Date) { Value = to.HasValue ? to.Value.Date : DBNull.Value });
                p.Add(S.Int("P", projectId));
            }));

        // ---- exchange -----------------------------------------------------------------------
        [HttpGet("sales/{saleId:int}/exchanges")]
        public Task<IActionResult> Exchanges(string farmId, int saleId)
            => Run(() => _svc.CallAsync("SELECT spgenericsale_exchanges(@F, @I)::text", p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", saleId)); }));

        // 723: the batches / serial items each line sold that have not come back yet
        [HttpGet("sales/{saleId:int}/sold-tracking")]
        public Task<IActionResult> SoldTracking(string farmId, int saleId)
            => Run(() => _svc.CallAsync("SELECT spgenericsale_soldtracking(@F, @I)::text", p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", saleId)); }));

        [HttpPost("sales/{saleId:int}/exchange")]
        public Task<IActionResult> Exchange(string farmId, int saleId, [FromBody] JsonElement body, [FromQuery] bool preview = false)
            => Run(() => _svc.CallAsync("SELECT spgenericsale_exchange(@F, @I, @B, @U, @P)::text",
                p => { p.Add(S.Text("F", farmId)); p.Add(S.Int("I", saleId)); p.Add(S.Json("B", body)); p.Add(S.Text("U", Caller)); p.Add(Bool("P", preview)); }));
    }
}
