using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    // Named "ExpenseRecord" to avoid colliding with the legacy poultry
    // IExpenseService that already exists in this project.
    public interface IGenericExpenseRecordService
    {
        Task<List<GenericExpenseModel>> GetAllAsync(string farmId, string? status, DateTime? fromDate, DateTime? toDate);
        Task<GenericExpenseModel?> GetByIdAsync(int id, string farmId);
        Task<int> InsertAsync(GenericExpenseModel m);
        Task ApproveAsync(int id, string farmId, string? approvedBy);
        Task RejectAsync(int id, string farmId, string rejectionReason, string? approvedBy);
        Task UpdateAsync(int id, GenericExpenseModel m, string? updatedBy);
        Task DeleteAsync(int id, string farmId, string? reason, string? deletedBy);

        // 504: reversal (preview -> reverse -> record)
        Task<string> GetReversalPreviewAsync(int id, string farmId);
        // 614: the purchase and products behind an expense made by a purchase ("null" otherwise)
        Task<string> GetPurchaseProductsAsync(int id, string farmId);
        Task<string?> GetReversalAsync(int id, string farmId);
        Task<int> ReverseAsync(int id, string farmId, GenericPurchaseReverseRequest req, string? reversedBy);

        // 686: any number of receipts per expense (JSON array of {id,url,fileName,sortOrder,createdBy,createdAt})
        Task<string> GetReceiptsAsync(int id, string farmId);
        Task<string> SetReceiptsAsync(int id, string farmId, string receiptsJson, string? by);
    }
}
