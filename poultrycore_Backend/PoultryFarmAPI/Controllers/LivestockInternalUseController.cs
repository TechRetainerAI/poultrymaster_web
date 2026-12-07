// Livestock Internal Use (migration 596): stock the farm uses itself.
// Draft -> Posted -> Reversed. PERMISSIONS (IamPermissionMap): livestock/internal-use.

using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;
using static PoultryFarmAPIWeb.Business.LivestockDb;

namespace PoultryFarmAPIWeb.Controllers
{
    [Authorize]
    [ApiController]
    [Route("api/Livestock/internal-use")]
    [RequireCompanyType("Livestock")]
    public class LivestockInternalUseController : LivestockControllerBase
    {
        public LivestockInternalUseController(ILivestockDb db) : base(db) { }

        [HttpGet]
        public Task<IActionResult> List([FromQuery] string farmId, [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? status)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestockinternaluse_list", Text("p_farmid", farmId),
                Jsonb("p_filter", LsJson.Filter(new { from = from?.ToString("yyyy-MM-dd"), to = to?.ToString("yyyy-MM-dd"), status })))));

        /// <summary>Body: { farmId, date, category, recipient, detail, itemId, quantity, staffCount, quantityEach, notes }. Saves a draft.</summary>
        [HttpPost]
        public Task<IActionResult> Create([FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                internalUseId = await Db.IntAsync("splivestockinternaluse_save", Text("p_farmid", FarmOf(body)), Int("p_id", null),
                    Jsonb("p_u", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpPut("{id:int}")]
        public Task<IActionResult> Update(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => Ok(new
            {
                internalUseId = await Db.IntAsync("splivestockinternaluse_save", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                    Jsonb("p_u", body.GetRawText()), Text("p_by", by)),
            }));

        [HttpDelete("{id:int}")]
        public Task<IActionResult> Delete(int id, [FromQuery] string farmId)
            => Write(farmId, async by =>
            {
                await Db.ExecAsync("splivestockinternaluse_delete", Text("p_farmid", farmId), Int("p_id", id), Text("p_by", by));
                return NoContent();
            });

        [HttpPost("{id:int}/post")]
        public Task<IActionResult> Post(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by => JsonText(await Db.JsonAsync("splivestockinternaluse_post", Text("p_farmid", FarmOf(body)),
                Int("p_id", id), Text("p_by", by))));

        [HttpPost("{id:int}/reverse")]
        public Task<IActionResult> Reverse(int id, [FromBody] JsonElement body)
            => Write(FarmOf(body), async by =>
            {
                await Db.ExecAsync("splivestockinternaluse_reverse", Text("p_farmid", FarmOf(body)), Int("p_id", id),
                    Text("p_reason", Str(body, "reason")), Text("p_by", by));
                return NoContent();
            });
    }
}

namespace PoultryFarmAPIWeb.Controllers
{
    /// <summary>599: Deferred inventory cost -- stock bought and not yet an expense, per lot (FIFO).</summary>
    [Microsoft.AspNetCore.Authorization.Authorize]
    [Microsoft.AspNetCore.Mvc.ApiController]
    [Microsoft.AspNetCore.Mvc.Route("api/Livestock/deferred-costs")]
    [PoultryFarmAPIWeb.Filters.RequireCompanyType("Livestock")]
    public class LivestockDeferredCostController : LivestockControllerBase
    {
        public LivestockDeferredCostController(PoultryFarmAPIWeb.Business.ILivestockDb db) : base(db) { }

        [Microsoft.AspNetCore.Mvc.HttpGet]
        public Task<Microsoft.AspNetCore.Mvc.IActionResult> List([Microsoft.AspNetCore.Mvc.FromQuery] string farmId,
            [Microsoft.AspNetCore.Mvc.FromQuery] string? scope, [Microsoft.AspNetCore.Mvc.FromQuery] string? category,
            [Microsoft.AspNetCore.Mvc.FromQuery] int? supplierId, [Microsoft.AspNetCore.Mvc.FromQuery] string? search,
            [Microsoft.AspNetCore.Mvc.FromQuery] DateTime? from, [Microsoft.AspNetCore.Mvc.FromQuery] DateTime? to,
            [Microsoft.AspNetCore.Mvc.FromQuery] bool? purchasesOnly)
            => Read(farmId, async () => JsonText(await Db.JsonAsync("splivestock_deferredcost",
                PoultryFarmAPIWeb.Business.LivestockDb.Text("p_farmid", farmId),
                PoultryFarmAPIWeb.Business.LivestockDb.Jsonb("p_filter", LsJson.Filter(new { scope, category, supplierId, search,
                    from = from?.ToString("yyyy-MM-dd"), to = to?.ToString("yyyy-MM-dd"), purchasesOnly })))));
    }
}
