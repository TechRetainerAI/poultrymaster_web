// Partnership & Capital (545-549): permission checks that depend on the
// request body, not just the route -- "save AND approve in one click", and
// reversing a partner's Owner Money row from the Owner Money page.
//
// Route-level keys are still enforced by IamEnforcementFilter (IamPermissionMap).
// These checks follow the same rules: owners are never restricted, everyone
// else needs the key, and while Iam:Enforced is false (shadow mode) a missing
// key is logged and allowed, exactly like the route filter.

using System.Security.Claims;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericPartnerAccess
    {
        /// <summary>True when the caller may use <paramref name="key"/> in this company.</summary>
        Task<bool> CanAsync(ClaimsPrincipal user, string farmId, string key);
    }

    public class GenericPartnerAccess : IGenericPartnerAccess
    {
        private readonly IIamService _iam;
        private readonly ILogger<GenericPartnerAccess> _log;
        private readonly bool _enforced;

        public GenericPartnerAccess(IIamService iam, ILogger<GenericPartnerAccess> log, IConfiguration config)
        {
            _iam = iam;
            _log = log;
            _enforced = config.GetValue("Iam:Enforced", false);
        }

        public async Task<bool> CanAsync(ClaimsPrincipal user, string farmId, string key)
        {
            var userId = user.FindFirst(ClaimTypes.NameIdentifier)?.Value;
            if (string.IsNullOrWhiteSpace(userId)) return false;
            if (await _iam.GetMembershipAsync(userId, farmId) == "owner") return true;
            if (await _iam.HasPermissionAsync(userId, farmId, key)) return true;
            _log.LogWarning("IAM {Mode}: {User} on {Farm} lacks {Key} (partnership action).",
                _enforced ? "DENY" : "SHADOW", userId, farmId, key);
            return !_enforced;
        }
    }
}
