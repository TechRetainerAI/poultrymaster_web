using PoultryFarmAPIWeb.Models;

namespace PoultryFarmAPIWeb.Business
{
    public interface IGenericSaleService
    {
        Task<List<GenericSaleModel>> GetAllAsync(string farmId, string? status);
        Task<GenericSaleModel?> GetByIdAsync(int id, string farmId);
        // 697: receipts / pictures on a sale (evidence only, any status)
        Task<string> GetReceiptsAsync(int id, string farmId);
        Task<string> SetReceiptsAsync(int id, string farmId, string receiptsJson, string? by);
        Task<int> InsertAsync(string farmId, GenericSaleCreateRequest req, string? createdBy);

        // 530: edit a Draft (lines replaced, project kept) and reopen a cancelled draft.
        Task UpdateAsync(int id, string farmId, GenericSaleCreateRequest req, string? updatedBy);
        Task<string> ReopenAsync(int id, string farmId, string? by);

        Task ApproveAsync(int id, string farmId, string? approvedBy);
        Task CancelAsync(int id, string farmId, string? cancelledBy, string? reason);
        Task RefundAsync(int id, string farmId, string? refundedBy, string? reason);
        // 483: the sale reversal model (Poultry 351 / Water 458)
        Task<string> GetReversalPreviewAsync(int id, string farmId);
        Task<string?> GetReversalAsync(int id, string farmId);
        Task<int> ReverseAsync(int id, string farmId, SaleReverseRequest req, string? reversedBy);
    }
}
