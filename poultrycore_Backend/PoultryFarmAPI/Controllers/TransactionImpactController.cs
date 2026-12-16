// Transaction Impact Explorer (656-662).
//   GET api/transaction-impact/types?farmId=
//   GET api/transaction-impact/search?farmId=&q=&type=&from=&to=&status=&page=&pageSize=
//   GET api/transaction-impact/{type}/{id}?farmId=&asOf=
// Read-only. The drawer and the full Explorer page both call the {type}/{id}
// endpoint, so they always show the same figures.

using Microsoft.AspNetCore.Mvc;
using PoultryFarmAPIWeb.Business;

namespace PoultryFarmAPIWeb.Controllers
{
    [ApiController]
    [Route("api/transaction-impact")]
    public class TransactionImpactController : ControllerBase
    {
        private readonly ITransactionImpactService _svc;
        public TransactionImpactController(ITransactionImpactService svc) => _svc = svc;

        [HttpGet("types")]
        public async Task<IActionResult> Types([FromQuery] string farmId)
            => Reply(await _svc.GetTypesAsync(User, farmId));

        [HttpGet("search")]
        public async Task<IActionResult> Search([FromQuery] string farmId, [FromQuery] string? q, [FromQuery] string? type,
            [FromQuery] DateTime? from, [FromQuery] DateTime? to, [FromQuery] string? status,
            [FromQuery] int page = 1, [FromQuery] int pageSize = 25)
            => Reply(await _svc.SearchAsync(User, farmId, new TransactionImpactSearchQuery
            {
                Q = q, Type = type, From = from, To = to, Status = status, Page = page, PageSize = pageSize,
            }));

        [HttpGet("{type}/{id}")]
        public async Task<IActionResult> Get(string type, string id, [FromQuery] string farmId, [FromQuery] DateTime? asOf)
            => Reply(await _svc.GetAsync(User, farmId, type, id, asOf));

        private IActionResult Reply<T>(TransactionImpactOutcome<T> o) => o.Status switch
        {
            200 => Ok(o.Value),
            _ => StatusCode(o.Status, new { message = o.Message }),
        };
    }
}
