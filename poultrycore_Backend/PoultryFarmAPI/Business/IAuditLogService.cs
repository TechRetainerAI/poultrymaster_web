using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IAuditLogService
    {
        Task<List<AuditLogModel>> GetAllAsync(string? userId, string? farmId, string? status, DateTime? startDate, DateTime? endDate, int page, int pageSize);
        Task<List<AuditLogModel>> GetPlatformRecentAsync(int take);
        Task<AuditLogModel?> GetByIdAsync(string id);
        Task<string> InsertAsync(AuditLogModel log);
        Task<(string Database, int RowCount)> GetDebugInfoAsync();

        // ---- Login activity (migration 639) --------------------------------
        Task<List<AuditLogModel>> QueryAsync(AuditLogQuery query);
        /// <summary>The organisation (owner user id) a company belongs to.</summary>
        Task<string?> GetOrgOwnerAsync(string farmId);
        /// <summary>The first recorded sign-in for the organisation; null before any.</summary>
        Task<DateTime?> GetLoginRecordingSinceAsync(string orgOwnerId);
        /// <summary>The organisation a security row belongs to; null for ordinary rows.</summary>
        Task<string?> GetSecurityOrgOfAsync(string id);
    }
}


