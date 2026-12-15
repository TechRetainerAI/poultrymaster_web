using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.AspNetCore.Identity;
using User.Management.Data;
using User.Management.Data.Models;
using User.Management.Service.Models;
using User.Management.Service.Models.Authentication.User;

namespace User.Management.Service.Services
{
    public class CompanyService : ICompanyService
    {
        private readonly ICompanyDAL _dal;
        private readonly IUserManagement _userManagement;
        private readonly UserManager<ApplicationUser> _userManager;

        public CompanyService(
            ICompanyDAL dal,
            IUserManagement userManagement,
            UserManager<ApplicationUser> userManager)
        {
            _dal = dal;
            _userManagement = userManagement;
            _userManager = userManager;
        }

        public async Task<ApiResponse<List<CompanyResponse>>> GetMineAsync(string userId)
        {
            var all = await _dal.GetByUserIdAsync(userId);
            // Page access upgrade: a company where this person is suspended or
            // terminated is not offered in the company list (Business Office).
            var list = new List<CompanyResponse>();
            foreach (var c in all)
                if (await _dal.GetMembershipStatusAsync(userId, c.FarmId) is null or "owner" or "active") list.Add(c);
            return new ApiResponse<List<CompanyResponse>>
            {
                IsSuccess = true,
                StatusCode = 200,
                Response = list,
                Message = $"Found {list.Count} companies",
            };
        }

        public async Task<ApiResponse<CompanyResponse>> CreateAsync(string userId, CreateCompanyRequest req)
        {
            if (string.IsNullOrWhiteSpace(req.Name))
            {
                return new ApiResponse<CompanyResponse>
                {
                    IsSuccess = false,
                    StatusCode = 400,
                    Message = "Company name is required.",
                };
            }

            // Only an account owner creates companies. An employee (IsStaff, even
            // one flagged admin) would become the new company's OWNER, so it
            // would sit outside the real owner's account, invisible to them.
            // IsStaff alone is not trusted to mean "employee": some older owner
            // accounts carry it, so anyone who already owns a company may.
            var caller = await _userManager.FindByIdAsync(userId);
            var ownsACompany = caller != null
                && (await _dal.GetByUserIdAsync(userId)).Any(c => c.OwnerUserId == userId);
            if (caller == null || (caller.IsStaff && !ownsACompany))
            {
                return new ApiResponse<CompanyResponse>
                {
                    IsSuccess = false,
                    StatusCode = 403,
                    Message = "Only the account owner can create companies.",
                };
            }

            var farmId = Guid.NewGuid().ToString();
            var company = await _dal.CreateAsync(farmId, req, userId);

            return new ApiResponse<CompanyResponse>
            {
                IsSuccess = true,
                StatusCode = 201,
                Response = company,
                Message = "Company created",
            };
        }

        public async Task<ApiResponse<CompanyResponse>> UpdateAsync(string userId, string farmId, CreateCompanyRequest req)
        {
            if (string.IsNullOrWhiteSpace(farmId))
            {
                return new ApiResponse<CompanyResponse> { IsSuccess = false, StatusCode = 400, Message = "Company id is required." };
            }
            if (string.IsNullOrWhiteSpace(req?.Name))
            {
                return new ApiResponse<CompanyResponse> { IsSuccess = false, StatusCode = 400, Message = "Company name is required." };
            }

            // Employees may not rename the company unless flagged admin -- the
            // same rule the Business Office uses to show the Edit button.
            var caller = await _userManager.FindByIdAsync(userId);
            if (caller == null || (caller.IsStaff && !caller.IsAdmin))
            {
                return new ApiResponse<CompanyResponse> { IsSuccess = false, StatusCode = 403, Message = "Only the account owner or an admin can edit a company." };
            }

            // Only a member of the company may edit it.
            if (!await _dal.IsMemberAsync(userId, farmId))
            {
                return new ApiResponse<CompanyResponse> { IsSuccess = false, StatusCode = 403, Message = "You do not have access to this company." };
            }

            await _dal.UpdateAsync(farmId, req);
            var updated = await _dal.GetByIdAsync(farmId, userId);

            return new ApiResponse<CompanyResponse>
            {
                IsSuccess = true,
                StatusCode = 200,
                Response = updated,
                Message = "Company updated",
            };
        }

        // Soft-delete a company. Only the OWNER may delete it (enforced again in
        // the SP). The company is flagged deleted and unlinked from all members.
        public async Task<ApiResponse<object>> DeleteAsync(string userId, string farmId)
        {
            if (string.IsNullOrWhiteSpace(farmId))
            {
                return new ApiResponse<object> { IsSuccess = false, StatusCode = 400, Message = "Company id is required." };
            }

            var deleted = await _dal.DeleteAsync(farmId, userId);
            if (!deleted)
            {
                return new ApiResponse<object> { IsSuccess = false, StatusCode = 403, Message = "Only the owner can delete this company." };
            }

            return new ApiResponse<object> { IsSuccess = true, StatusCode = 200, Message = "Company deleted" };
        }

        public async Task<ApiResponse<LoginResponse>> SwitchAsync(string userId, string targetFarmId)
        {
            if (string.IsNullOrWhiteSpace(targetFarmId))
            {
                return new ApiResponse<LoginResponse>
                {
                    IsSuccess = false,
                    StatusCode = 400,
                    Message = "FarmId is required.",
                };
            }

            var isMember = await _dal.IsMemberAsync(userId, targetFarmId)
                && await _dal.GetMembershipStatusAsync(userId, targetFarmId) is not ("suspended" or "terminated");
            if (!isMember)
            {
                return new ApiResponse<LoginResponse>
                {
                    IsSuccess = false,
                    StatusCode = 403,
                    Message = "You are not a member of the target company.",
                };
            }

            var company = await _dal.GetByIdAsync(targetFarmId, userId);
            if (company == null)
            {
                return new ApiResponse<LoginResponse>
                {
                    IsSuccess = false,
                    StatusCode = 404,
                    Message = "Company not found.",
                };
            }

            var user = await _userManager.FindByIdAsync(userId);
            if (user == null)
            {
                return new ApiResponse<LoginResponse>
                {
                    IsSuccess = false,
                    StatusCode = 404,
                    Message = "User not found.",
                };
            }

            // Persist the new active farm so future logins land on the same one.
            user.FarmId = company.FarmId;
            user.FarmName = company.Name;
            await _userManager.UpdateAsync(user);

            // Re-issue JWT with new FarmId / FarmName claims, inside the same
            // session (same idle clock and device), not a new sign-in.
            return await _userManagement.IssueForCurrentSessionAsync(user);
        }
    }
}
