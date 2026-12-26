// Company logo (743). Everyone in the company reads it (their receipts print it);
// owners and admins change it. Not under api/Companies: the web proxy sends that
// name to the Login API (see CompanyTimeController).

using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;
using Npgsql;
using PoultryFarmAPIWeb.Business;
using PoultryFarmAPIWeb.Filters;

namespace PoultryFarmAPIWeb.Controllers
{
    public class CompanyLogoModel
    {
        /// <summary>PNG or JPEG data URL; null = no logo.</summary>
        public string? ImageUrl { get; set; }
    }

    [ApiController]
    [Route("api/CompanyLogo")]
    [SetupAdminOnly]   // lets reads through
    public class CompanyLogoController : ControllerBase
    {
        private readonly ICompanyLogoService _svc;
        private readonly IIamService _iam;
        public CompanyLogoController(ICompanyLogoService svc, IIamService iam) { _svc = svc; _iam = iam; }

        [HttpGet]
        public async Task<ActionResult<CompanyLogoModel>> Get([FromQuery] string farmId)
            => await Refuse(farmId) ?? Ok(new CompanyLogoModel { ImageUrl = await _svc.GetAsync(farmId) });

        [HttpPut]
        public async Task<ActionResult<CompanyLogoModel>> Set([FromQuery] string farmId, [FromBody] CompanyLogoModel body)
        {
            if (await Refuse(farmId) is { } refused) return refused;
            if (CompanyLogoService.Problem(body?.ImageUrl) is { } problem) return BadRequest(new { message = problem });
            try
            {
                await _svc.SetAsync(farmId, body!.ImageUrl!, UserId);
                return Ok(body);
            }
            catch (PostgresException ex) when (ex.SqlState == "P0001")
            {
                return BadRequest(new { message = ex.MessageText });
            }
        }

        [HttpDelete]
        public async Task<ActionResult<CompanyLogoModel>> Remove([FromQuery] string farmId)
        {
            if (await Refuse(farmId) is { } refused) return refused;
            await _svc.RemoveAsync(farmId);
            return Ok(new CompanyLogoModel());
        }

        private string? UserId => User.FindFirst(ClaimTypes.NameIdentifier)?.Value;

        /// <summary>
        /// The IAM filter also checks membership, but only blocks when enforcement is
        /// switched on. A logo goes on another business's paperwork, so always check.
        /// </summary>
        private async Task<ActionResult?> Refuse(string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId)) return BadRequest(new { message = "Company ID is required." });
            if (UserId is not { Length: > 0 } user) return Unauthorized(new { message = "Please sign in." });
            return await _iam.GetMembershipAsync(user, farmId) is null or "suspended" or "terminated"
                ? StatusCode(403, new { message = "You do not have access to this company." })
                : null;
        }
    }
}
