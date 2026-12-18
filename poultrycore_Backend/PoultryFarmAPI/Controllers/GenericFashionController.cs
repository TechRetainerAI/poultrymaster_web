// Generic Fashion studio (migration 693): fabric sold by the yard / piece and sewing
// orders (measure, cut, sew, fit, alter, hand over) for "Tailor / fashion designer"
// companies. Placing an order, extras, payments and cancelling go through the normal
// Generic sales and customer payments. Built beside the older /generic-tailor-* pages.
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
    public class GenericFashionMoveRequest
    {
        public string? Stage { get; set; }
        public string? Note { get; set; }
    }

    public class GenericFashionPayRequest
    {
        public decimal Amount { get; set; }
        public string? Method { get; set; }
        public DateTime? Date { get; set; }
        public int? CashAccountId { get; set; }
        public string? Reference { get; set; }
    }

    public class GenericFashionDeliverRequest
    {
        public string? Note { get; set; }
        public bool LetOwe { get; set; }
    }

    public class GenericFashionCancelRequest
    {
        public string? Reason { get; set; }
        public bool Refund { get; set; }
    }

    [Authorize]
    [ApiController]
    [Route("api/generic-company/{farmId}/fashion")]
    [RequireCompanyType("Generic")]
    public class GenericFashionController : ControllerBase
    {
        private readonly IGenericFashionService _svc;
        private readonly IGenericCompanyService _companies;

        public GenericFashionController(IGenericFashionService svc, IGenericCompanyService companies)
        {
            _svc = svc;
            _companies = companies;
        }

        /// <summary>Who did it, as shown in the order history: the person's name, else their id.</summary>
        private string? By() =>
            User?.FindFirst(ClaimTypes.Name)?.Value
            ?? User?.FindFirst("name")?.Value
            ?? User?.FindFirst(ClaimTypes.Email)?.Value
            ?? User?.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        private ContentResult Json(string json) => Content(json, "application/json");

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
        }

        // ---- Settings, catalog, fabrics ------------------------------------------
        [HttpGet("settings")]
        public Task<ActionResult> GetSettings(string farmId) =>
            Run(farmId, async () => Json(await _svc.GetSettingsAsync(farmId)));

        [HttpPut("settings")]
        [SetupAdminOnly]
        public Task<ActionResult> SaveSettings(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.SaveSettingsAsync(farmId, body, By()); return NoContent(); });

        [HttpGet("catalog")]
        public Task<ActionResult> Catalog(string farmId) =>
            Run(farmId, async () => Json(await _svc.CatalogAsync(farmId)));

        [HttpPost("fabrics")]
        public Task<ActionResult> SaveFabric(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { productId = await _svc.SaveFabricAsync(farmId, body, By()) }));

        // ---- Clients & measurements ------------------------------------------------
        [HttpGet("clients")]
        public Task<ActionResult> Clients(string farmId) =>
            Run(farmId, async () => Json(await _svc.ClientsAsync(farmId)));

        [HttpGet("clients/{customerId:int}/measurements")]
        public Task<ActionResult> Measurements(string farmId, int customerId) =>
            Run(farmId, async () => Json(await _svc.MeasurementsAsync(farmId, customerId)));

        [HttpPost("measurements")]
        public Task<ActionResult> SaveMeasurement(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { measurementId = await _svc.SaveMeasurementAsync(farmId, body, By()) }));

        // ---- Orders -----------------------------------------------------------------
        [HttpGet("orders")]
        public Task<ActionResult> Orders(string farmId, [FromQuery] int days = 30) =>
            Run(farmId, async () => Json(await _svc.ListOrdersAsync(farmId, days)));

        [HttpGet("orders/{id:int}")]
        public Task<ActionResult> Order(string farmId, int id) =>
            Run(farmId, async () =>
            {
                var json = await _svc.GetOrderAsync(farmId, id);
                return json == "null" ? NotFound(new { message = "Order not found." }) : Json(json);
            });

        [HttpPost("orders")]
        public Task<ActionResult> CreateOrder(string farmId, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { orderId = await _svc.CreateOrderAsync(farmId, body, By()) }));

        [HttpPut("orders/{id:int}")]
        public Task<ActionResult> UpdateOrder(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => { await _svc.UpdateOrderAsync(farmId, id, body, By()); return NoContent(); });

        [HttpPost("orders/{id:int}/move")]
        public Task<ActionResult> Move(string farmId, int id, [FromBody] GenericFashionMoveRequest r) =>
            Run(farmId, async () => { await _svc.MoveOrderAsync(farmId, id, r.Stage, r.Note, By()); return NoContent(); });

        [HttpPost("orders/{id:int}/extras")]
        public Task<ActionResult> Extras(string farmId, int id, [FromBody] JsonElement body) =>
            Run(farmId, async () => Ok(new { saleId = await _svc.AddExtrasAsync(farmId, id, body, By()) }));

        [HttpPost("orders/{id:int}/pay")]
        public Task<ActionResult> Pay(string farmId, int id, [FromBody] GenericFashionPayRequest r) =>
            Run(farmId, async () => Ok(new
            {
                paymentId = await _svc.PayOrderAsync(farmId, id, r.Amount, r.Method, r.Date, r.CashAccountId, r.Reference, By())
            }));

        [HttpPost("orders/{id:int}/deliver")]
        public Task<ActionResult> Deliver(string farmId, int id, [FromBody] GenericFashionDeliverRequest r) =>
            Run(farmId, async () => { await _svc.DeliverOrderAsync(farmId, id, r.Note, r.LetOwe, By()); return NoContent(); });

        [HttpPost("orders/{id:int}/cancel")]
        public Task<ActionResult> Cancel(string farmId, int id, [FromBody] GenericFashionCancelRequest r) =>
            Run(farmId, async () => { await _svc.CancelOrderAsync(farmId, id, r.Reason, r.Refund, By()); return NoContent(); });

        // ---- Reports ----------------------------------------------------------------
        [HttpGet("reports")]
        public Task<ActionResult> Reports(string farmId, [FromQuery] DateTime from, [FromQuery] DateTime to) =>
            Run(farmId, async () =>
            {
                if (to < from) return BadRequest(new { message = "The end date is before the start date." });
                return Json(await _svc.ReportsAsync(farmId, from, to));
            });
    }
}
